const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { makeElement, runTest, waitForTests } = require('./helpers/test-utils');

function inlinePwaSource() {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const marker = "if ('serviceWorker' in navigator)";
    const markerAt = html.indexOf(marker);
    assert.ok(markerAt >= 0, 'PWA inline script marker is required');
    const scriptStart = html.lastIndexOf('<script>', markerAt);
    const scriptEnd = html.indexOf('</script>', markerAt);
    assert.ok(scriptStart >= 0 && scriptEnd > markerAt, 'PWA inline script is required');
    const source = html.slice(scriptStart + '<script>'.length, scriptEnd);
    return source.replace(/\n\s*}\s*$/, `
        window.__pwaUpdateTest = {
          handleWaiting: _handleWaitingSW,
          refresh: refreshPwaUpdateState,
          snapshot: () => ({
            controllerReloadPending: _controllerReloadPending,
            hasWaitingWorker: !!_waitingSW,
            hadServiceWorkerController,
            refreshingByServiceWorker,
            updateRequestedByUser,
          }),
        };
      }
    `);
}

function createRuntime(options = {}) {
    const serviceWorkerListeners = {};
    const windowListeners = {};
    const dismiss = makeElement();
    const elements = {
        gameScreen: makeElement({ style: { display: options.inGame === false ? 'none' : 'block' } }),
        pwaInstallBanner: makeElement({ style: { display: 'none' } }),
        pwaUpdateBanner: makeElement({
            style: { display: 'none' },
            querySelector(selector) {
                return selector === '[data-ui-action="hidePwaUpdateBanner"]' ? dismiss : null;
            },
        }),
        pwaUpdateBtn: makeElement({ dataset: {} }),
        pwaUpdateMsg: makeElement(),
        onlineStatus: makeElement(),
    };
    let reloadCount = 0;
    let saveAttempts = 0;
    let saveResult = { saved: true };
    const serviceWorker = {
        controller: options.initialController === false ? null : { id: 'current-controller' },
        addEventListener(name, handler) { serviceWorkerListeners[name] = handler; },
        register() { return Promise.resolve({ waiting: null, addEventListener() {} }); },
        getRegistrations() { return Promise.resolve([]); },
    };
    const windowRef = {
        MACHIKORO_CLIENT_VERSION: 'test-version',
        onlineCreateRoomPending: options.createPending === true,
        onlineJoinRoomPending: options.joinPending === true,
        addEventListener(name, handler) { windowListeners[name] = handler; },
    };
    const context = vm.createContext({
        Promise,
        URL,
        caches: { keys: () => Promise.resolve([]), delete: () => Promise.resolve(true) },
        console: { log() {}, warn() {}, error() {} },
        document: {
            body: makeElement(),
            getElementById(id) { return elements[id] || null; },
        },
        fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
        PwaShell: require('../js/pwaShell'),
        saveGameState(options) {
            assert.strictEqual(options.verifyReadable, true);
            saveAttempts++;
            return saveResult;
        },
        location: {
            href: 'https://example.test/',
            origin: 'https://example.test',
            reload() { reloadCount++; },
        },
        navigator: { serviceWorker },
        window: windowRef,
    });
    context.setPwaBannerVisible = context.PwaShell.createInstallController({
        document: context.document,
        window: windowRef,
        ensureCurrentScreenFocus: options.ensureCurrentScreenFocus,
    }).setBannerVisible;
    windowRef.window = windowRef;
    windowRef.location = context.location;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js/onlineRuntimeState.js'), 'utf8'), context);
    const session = context.OnlineRuntimeState.runtime;
    session.setOnline(options.online === true);
    session.setReconnecting(options.reconnecting === true);
    if (options.roomId) session.acceptRoom({ roomId: options.roomId, playerIndex: 0 });
    vm.runInContext(inlinePwaSource(), context, { filename: 'index-inline-pwa.js' });
    return {
        context,
        dismiss,
        elements,
        serviceWorkerListeners,
        testApi: windowRef.__pwaUpdateTest,
        applyUpdate: windowRef.pwaApplyUpdate,
        setCreatePending(value) { windowRef.onlineCreateRoomPending = value === true; },
        reloadCount: () => reloadCount,
        saveAttempts: () => saveAttempts,
        setSaveResult(result) { saveResult = result; },
    };
}

runTest('オンライン配信エラーの操作記録と送信内容にURLの検索とフラグメントを含めない', async () => {
    const { context } = createRuntime();
    const reports = [];
    context.location = new URL('https://example.test/play?query=private#fragment');
    context.markClientFlowCheckpoint = (_name, details) => reports.push(details);
    context.reportClientError = report => reports.push(report);
    context.ClientReporting = require('../js/clientReporting').ClientReporting;
    await context.window.__machikoroCheckOnlineDelivery();
    assert.strictEqual(reports.length, 2);
    assert.strictEqual(reports[0].href, 'https://example.test/play');
    assert.doesNotMatch(JSON.stringify(reports), /private|fragment/);
});

function createWorker() {
    const messages = [];
    return {
        messages,
        postMessage(message) { messages.push(message); },
    };
}

function plain(value) {
    return JSON.parse(JSON.stringify(value));
}

runTest('PWA inline更新は外部tabでactivate済みのworkerを再通知せず一度だけreloadする', () => {
    const runtime = createRuntime({ inGame: true });
    const oldWaiting = createWorker();
    runtime.testApi.handleWaiting(oldWaiting);

    runtime.serviceWorkerListeners.controllerchange();

    assert.deepStrictEqual(plain(runtime.testApi.snapshot()), {
        controllerReloadPending: true,
        hasWaitingWorker: false,
        hadServiceWorkerController: true,
        refreshingByServiceWorker: false,
        updateRequestedByUser: false,
    });
    assert.strictEqual(runtime.elements.pwaUpdateBanner.style.display, 'block');
    assert.strictEqual(runtime.reloadCount(), 0);

    runtime.applyUpdate();
    runtime.applyUpdate();
    runtime.serviceWorkerListeners.controllerchange();

    assert.strictEqual(runtime.reloadCount(), 1);
    assert.deepStrictEqual(oldWaiting.messages, []);
});

runTest('PWA inline更新は自tabのwaiting workerをactivateしてcontrollerchange後にreloadする', () => {
    const runtime = createRuntime({ inGame: true });
    const waiting = createWorker();
    runtime.testApi.handleWaiting(waiting);

    runtime.applyUpdate();
    assert.deepStrictEqual(plain(waiting.messages), [{ type: 'SKIP_WAITING' }]);
    assert.strictEqual(runtime.reloadCount(), 0);

    runtime.serviceWorkerListeners.controllerchange();
    runtime.serviceWorkerListeners.controllerchange();
    assert.strictEqual(runtime.reloadCount(), 1);
});

runTest('PWA inline更新は初回controllerをreloadせず外部更新だけをdeferredにする', () => {
    const runtime = createRuntime({ initialController: false, inGame: true });

    runtime.serviceWorkerListeners.controllerchange();
    assert.strictEqual(runtime.reloadCount(), 0);
    assert.strictEqual(runtime.testApi.snapshot().controllerReloadPending, false);

    runtime.serviceWorkerListeners.controllerchange();
    assert.strictEqual(runtime.reloadCount(), 0);
    assert.strictEqual(runtime.testApi.snapshot().controllerReloadPending, true);
});

runTest('PWA inline更新はdeferred中に来た新waiting workerを先にactivateする', () => {
    const runtime = createRuntime({ inGame: true });
    runtime.serviceWorkerListeners.controllerchange();
    const newerWaiting = createWorker();
    runtime.testApi.handleWaiting(newerWaiting);

    runtime.applyUpdate();
    assert.deepStrictEqual(plain(newerWaiting.messages), [{ type: 'SKIP_WAITING' }]);
    assert.strictEqual(runtime.reloadCount(), 0);

    runtime.serviceWorkerListeners.controllerchange();
    assert.strictEqual(runtime.reloadCount(), 1);
});

runTest('PWA inline更新はonline context中の操作を引き続き保留する', () => {
    const runtime = createRuntime({ inGame: true, online: true });
    const waiting = createWorker();
    runtime.testApi.handleWaiting(waiting);

    runtime.applyUpdate();

    assert.strictEqual(runtime.reloadCount(), 0);
    assert.deepStrictEqual(waiting.messages, []);
    assert.strictEqual(runtime.elements.pwaUpdateBtn.disabled, true);
    assert.strictEqual(runtime.dismiss.style.display, 'none');
});

runTest('PWA inline更新はonline lobby timeout後の再評価でdeferred reloadを完了する', () => {
    const runtime = createRuntime({ inGame: false, createPending: true });

    runtime.serviceWorkerListeners.controllerchange();
    assert.strictEqual(runtime.elements.pwaUpdateBtn.disabled, true);
    assert.strictEqual(runtime.reloadCount(), 0);

    runtime.setCreatePending(false);
    assert.strictEqual(runtime.testApi.refresh(), true);

    assert.strictEqual(runtime.reloadCount(), 1);
});

runTest('更新操作後に部屋作成を開始した場合はcontrollerchangeでも再読み込みを保留する', () => {
    const runtime = createRuntime({ inGame: true });
    const waiting = createWorker();
    runtime.testApi.handleWaiting(waiting);
    runtime.applyUpdate();
    assert.deepStrictEqual(plain(waiting.messages), [{ type: 'SKIP_WAITING' }]);

    runtime.elements.gameScreen.style.display = 'none';
    runtime.setCreatePending(true);
    runtime.serviceWorkerListeners.controllerchange();
    assert.strictEqual(runtime.reloadCount(), 0);
    assert.strictEqual(runtime.elements.pwaUpdateBtn.disabled, true);
    assert.strictEqual(runtime.testApi.snapshot().controllerReloadPending, true);

    runtime.setCreatePending(false);
    runtime.testApi.refresh();
    runtime.testApi.refresh();
    assert.strictEqual(runtime.reloadCount(), 1);
});

runTest('待機室・参加要求・再接続中はタイトルでも更新を保留する', () => {
    for (const options of [{ roomId: 'ROOM01' }, { joinPending: true }, { reconnecting: true }]) {
        const runtime = createRuntime({ inGame: false, ...options });
        const waiting = createWorker();
        runtime.testApi.handleWaiting(waiting);
        runtime.applyUpdate();
        assert.deepStrictEqual(waiting.messages, []);
        assert.strictEqual(runtime.elements.pwaUpdateBtn.disabled, true);
        assert.strictEqual(runtime.dismiss.style.display, 'none');
        runtime.serviceWorkerListeners.controllerchange();
        assert.strictEqual(runtime.reloadCount(), 0);
    }
});

async function detectVersionMismatch(runtime) {
    runtime.context.fetch = async () => ({ ok: true, json: async () => ({ hash: 'new-version' }) });
    assert.strictEqual(await runtime.context.window.__machikoroCheckVersionMismatch(), true);
}

runTest('版不一致でinstall案内から更新へ切替時に隠れたfocusだけを画面へ戻す', async () => {
    for (const focusedInside of [true, false]) {
        let restored = 0;
        const runtime = createRuntime({ inGame: false, ensureCurrentScreenFocus: () => restored++ });
        const { context, elements } = runtime;
        context.setPwaBannerVisible('pwaInstallBanner', true);
        const installButton = makeElement();
        elements.pwaInstallBanner.contains = element => element === installButton;
        context.document.activeElement = focusedInside ? installButton : makeElement();
        await detectVersionMismatch(runtime);
        assert.strictEqual(elements.pwaInstallBanner.style.display, 'none');
        assert.strictEqual(elements.pwaUpdateBanner.style.display, 'block');
        assert.ok(context.document.body.classList.contains('pwa-banner-open'));
        assert.strictEqual(restored, focusedInside ? 1 : 0);
    }
});

runTest('版不一致では自アプリのcacheとルートの専用SW登録だけを削除する', async () => {
    const own = { scriptURL: 'https://example.test/sw.js' };
    const other = { scriptURL: 'https://example.test/other.js' };
    for (const [workers, shouldRemove] of [
        [{ active: own }, true],
        [{ waiting: own, installing: own }, true],
        [{ active: own, waiting: other }, false],
        [{ active: other }, false],
        [{}, false],
    ]) {
        const runtime = createRuntime({ inGame: false });
        const removed = [];
        runtime.context.caches = {
            keys: async () => ['foreign-cache', 'machikoro-v1'],
            delete: async name => removed.push(name),
        };
        runtime.context.navigator.serviceWorker.getRegistrations = async () => [
            { scope: 'https://example.test/sub/', active: own, unregister: () => removed.push('sub') },
            { scope: 'https://example.test/', ...workers, unregister: () => removed.push('root') },
        ];
        await detectVersionMismatch(runtime);
        runtime.applyUpdate();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepStrictEqual(removed.sort(), shouldRemove ? ['machikoro-v1', 'root'] : ['machikoro-v1']);
        assert.strictEqual(runtime.reloadCount(), 1);
    }
});

runTest('版不一致でcacheやSW操作が同期例外や拒否でも他の削除を試みて接続を再判定する', async () => {
    for (const failAt of ['keys', 'getRegistrations', 'delete', 'unregister']) {
        const runtime = createRuntime({ inGame: false });
        const calls = [];
        function attempt(method, result) {
            calls.push(method);
            if (method !== failAt) return Promise.resolve(result);
            if (method === 'unregister') return Promise.reject(new Error(method));
            throw new Error(method);
        }
        runtime.context.caches = {
            keys: () => attempt('keys', ['machikoro-v1', 'machikoro-v2']),
            delete: () => attempt('delete', true),
        };
        runtime.context.navigator.serviceWorker.getRegistrations = () => attempt('getRegistrations', [{
            scope: 'https://example.test/',
            active: { scriptURL: 'https://example.test/sw.js' },
            unregister: () => attempt('unregister', true),
        }]);
        await detectVersionMismatch(runtime);
        runtime.applyUpdate();
        runtime.setCreatePending(true);
        await new Promise(resolve => setImmediate(resolve));
        assert.strictEqual(calls.filter(name => name === 'delete').length, failAt === 'keys' ? 0 : 2);
        assert.strictEqual(calls.includes('unregister'), failAt !== 'getRegistrations');
        assert.strictEqual(runtime.reloadCount(), 0);
        assert.strictEqual(runtime.testApi.snapshot().refreshingByServiceWorker, false);
        assert.strictEqual(runtime.testApi.snapshot().controllerReloadPending, true);
        runtime.setCreatePending(false);
        runtime.testApi.refresh();
        assert.strictEqual(runtime.reloadCount(), 1);
    }
});

runTest('版不一致のキャッシュ更新中に開始した接続要求も再読み込み前に確認する', async () => {
    const runtime = createRuntime({ inGame: false });
    await detectVersionMismatch(runtime);
    runtime.applyUpdate();
    runtime.setCreatePending(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(runtime.reloadCount(), 0);
    assert.strictEqual(runtime.testApi.snapshot().controllerReloadPending, true);
    runtime.setCreatePending(false);
    runtime.testApi.refresh();
    assert.strictEqual(runtime.reloadCount(), 1);
});

waitForTests();

runTest('manual local PWA update retries a failed save before activating a waiting worker', () => {
    const runtime = createRuntime({ inGame: true });
    const waiting = createWorker();
    runtime.testApi.handleWaiting(waiting);
    runtime.setSaveResult({ saved: false });

    runtime.applyUpdate();

    assert.strictEqual(runtime.saveAttempts(), 1);
    assert.strictEqual(runtime.reloadCount(), 0);
    assert.deepStrictEqual(waiting.messages, []);
    assert.strictEqual(runtime.testApi.snapshot().updateRequestedByUser, false);
    assert.match(runtime.elements.pwaUpdateMsg.textContent, /保存/);
    assert.strictEqual(runtime.elements.pwaUpdateBtn.disabled, false);

    runtime.setSaveResult({ saved: true });
    runtime.applyUpdate();
    assert.deepStrictEqual(plain(waiting.messages), [{ type: 'SKIP_WAITING' }]);
    runtime.serviceWorkerListeners.controllerchange();
    assert.strictEqual(runtime.saveAttempts(), 3);
    assert.strictEqual(runtime.reloadCount(), 1);
});

runTest('manual local PWA update retains the game if the later pre-reload save fails', () => {
    const runtime = createRuntime({ inGame: true });
    const waiting = createWorker();
    runtime.testApi.handleWaiting(waiting);
    runtime.applyUpdate();
    assert.deepStrictEqual(plain(waiting.messages), [{ type: 'SKIP_WAITING' }]);

    runtime.setSaveResult({ saved: false });
    runtime.serviceWorkerListeners.controllerchange();
    assert.strictEqual(runtime.reloadCount(), 0);
    assert.strictEqual(runtime.testApi.snapshot().controllerReloadPending, true);
    assert.strictEqual(runtime.testApi.snapshot().updateRequestedByUser, false);

    runtime.applyUpdate();
    assert.strictEqual(runtime.reloadCount(), 0);
    assert.strictEqual(runtime.testApi.snapshot().controllerReloadPending, true);

    runtime.setSaveResult({ saved: true });
    runtime.applyUpdate();
    assert.strictEqual(runtime.reloadCount(), 1);
    assert.strictEqual(runtime.testApi.snapshot().controllerReloadPending, false);
    assert.deepStrictEqual(plain(waiting.messages), [{ type: 'SKIP_WAITING' }]);
});

runTest('version-mismatch cleanup cannot reload a local game with a late storage failure', async () => {
    const runtime = createRuntime({ inGame: true });
    runtime.context.fetch = async () => ({ ok: true, json: async () => ({ hash: 'next' }) });
    await runtime.context.window.__machikoroCheckVersionMismatch();
    let finishCleanup;
    let cleanupCalls = 0;
    runtime.context.caches.keys = () => {
        cleanupCalls++;
        return new Promise(resolve => { finishCleanup = resolve; });
    };
    runtime.setSaveResult({ saved: false });
    runtime.applyUpdate();
    assert.strictEqual(cleanupCalls, 0);

    runtime.setSaveResult({ saved: true });
    runtime.applyUpdate();
    assert.strictEqual(cleanupCalls, 1);
    runtime.setSaveResult({ saved: false });
    finishCleanup([]);
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(runtime.reloadCount(), 0);
    assert.strictEqual(runtime.testApi.snapshot().refreshingByServiceWorker, false);
    assert.match(runtime.elements.pwaUpdateMsg.textContent, /保存/);

    runtime.setSaveResult({ saved: true });
    runtime.applyUpdate();
    finishCleanup([]);
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(runtime.reloadCount(), 1);
});

runTest('title-screen manual PWA update does not require a local save', () => {
    const runtime = createRuntime({ inGame: false });
    runtime.setSaveResult({ saved: false });
    runtime.applyUpdate();
    assert.strictEqual(runtime.saveAttempts(), 0);
    assert.strictEqual(runtime.reloadCount(), 1);
});
