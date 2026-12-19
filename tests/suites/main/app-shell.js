const assert = require('assert');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadMainRuntime } = require('../../helpers/main-runtime');

runTest('main showCrashScreen はクラッシュ表示と保存データ復帰ボタンを出す', () => {
    const rt = loadMainRuntime();
    rt.localStorage.setItem('savedGame', '{"ok":true}');
    const beforeToken = rt.__test.getCpuScheduleToken();

    rt.showCrashScreen(new Error('boom'));

    assert.strictEqual(rt.__test.elements.crashScreen.style.display, 'flex');
    assert.ok(rt.__test.elements.crashMessage.textContent.includes('boom'));
    assert.strictEqual(rt.__test.elements.crashResumeBtn.style.display, 'block');
    assert.strictEqual(rt.__test.elements.crashResumeBtn.focused, true);
    assert.strictEqual(rt.__test.getCpuScheduleToken(), beforeToken + 1);
});

runTest('main showCrashScreen はオンラインロビー参加中にlocal save復帰を提示しない', () => {
    const rt = loadMainRuntime();
    rt.localStorage.setItem('savedGame', '{"ok":true}');
    rt.OnlineRuntimeState.runtime.acceptRoom({
        playerIndex: 0,
        roomId: 'ABC123',
        reconnectToken: 'token',
    });

    rt.showCrashScreen(new Error('lobby crash'));

    assert.strictEqual(rt.__test.elements.crashResumeBtn.style.display, 'none');
});

runTest('main showCrashScreen はオンライン接続要求中にlocal save復帰を提示しない', () => {
    const rt = loadMainRuntime();
    rt.localStorage.setItem('savedGame', '{"ok":true}');
    rt.window.onlineCreateRoomPending = true;

    rt.showCrashScreen(new Error('request crash'));

    assert.strictEqual(rt.__test.elements.crashResumeBtn.style.display, 'none');
});

runTest('main crash focus trapは末尾Tabを先頭へ循環させる', () => {
    const rt = loadMainRuntime();
    const resume = rt.__test.elements.crashResumeBtn;
    const reload = rt.__test.elements.crashReloadBtn;
    resume.offsetParent = {};
    reload.offsetParent = {};
    rt.__test.elements.crashScreen.querySelectorAll = () => [resume, reload];
    rt.showCrashScreen(new Error('boom'));
    resume.focused = false;
    rt.document.activeElement = reload;
    let prevented = false;

    rt.__test.eventHandlers['document:keydown']({
        key: 'Tab',
        shiftKey: false,
        preventDefault() { prevented = true; },
    });

    assert.strictEqual(prevented, true);
    assert.strictEqual(resume.focused, true);
});

runTest('appShell updateOnlineTabState はオフライン時にオンライン操作を無効化する', () => {
    const rt = loadMainRuntime();
    rt.navigator.onLine = false;
    rt.updateOnlineTabState();

    assert.strictEqual(rt.__test.elements.offlineNotice.style.display, 'block');
    assert.strictEqual(rt.__test.elements.tabOnline.style.opacity, '0.4');
    assert.strictEqual(rt.__test.elements.onlineCreateSubmitButton.disabled, true);
    assert.strictEqual(rt.__test.elements.onlineJoinSubmitButton.disabled, true);

    rt.navigator.onLine = true;
    rt.updateOnlineTabState();

    assert.strictEqual(rt.__test.elements.offlineNotice.style.display, 'none');
    assert.strictEqual(rt.__test.elements.tabOnline.style.opacity, '');
    assert.strictEqual(rt.__test.elements.onlineCreateSubmitButton.disabled, false);
    assert.strictEqual(rt.__test.elements.onlineJoinSubmitButton.disabled, false);
});

runTest('appShell bindPwaInstallHandlers は beforeinstallprompt を購読する', () => {
    const rt = loadMainRuntime();
    assert.ok(rt.__test.eventHandlers.beforeinstallprompt);
});

runTest('appShell beforeinstallprompt は標準promptを止めてバナーから実行する', () => {
    const rt = loadMainRuntime();
    let prevented = false;
    let prompted = false;
    const event = {
        preventDefault() { prevented = true; },
        prompt() { prompted = true; },
        userChoice: { then(callback) { callback(); } },
    };

    rt.__test.eventHandlers.beforeinstallprompt(event);
    assert.strictEqual(prevented, true);
    assert.strictEqual(rt.__test.elements.pwaInstallBanner.style.display, 'block');
    assert.strictEqual(rt.document.body.classList.contains('pwa-banner-open'), true);

    rt.pwaInstallPrompt();
    assert.strictEqual(prompted, true);
    assert.strictEqual(rt.__test.elements.pwaInstallBanner.style.display, 'none');
    assert.strictEqual(rt.document.body.classList.contains('pwa-banner-open'), false);
});

runTest('appShell beforeinstallprompt は更新バナー表示中のinstallバナー重複を抑止する', () => {
    const rt = loadMainRuntime();
    let prevented = false;
    const event = {
        preventDefault() { prevented = true; },
        prompt() {},
        userChoice: { then() {} },
    };

    rt.__test.elements.pwaUpdateBanner.style.display = 'block';
    rt.__test.eventHandlers.beforeinstallprompt(event);

    assert.strictEqual(prevented, true);
    assert.notStrictEqual(rt.__test.elements.pwaInstallBanner.style.display, 'block');
    assert.strictEqual(rt.document.body.classList.contains('pwa-banner-open'), true);
});

runTest('main delegated handler は pwaApplyUpdate 不在でもreloadへfallbackする', () => {
    const rt = loadMainRuntime();
    rt.pwaApplyUpdate = undefined;

    rt.__test.eventHandlers['document:click']({
        target: {
            disabled: false,
            dataset: { uiAction: 'pwaApplyUpdate' },
            closest(selector) { return selector === '[data-ui-action]' ? this : null; },
        },
        preventDefault() {},
    });

    assert.strictEqual(rt.reloadCount, 1);
});

runTest('appShell hidePwaUpdateBanner は保留中のinstall promptを再表示する', () => {
    const rt = loadMainRuntime();
    let prompted = false;
    const event = {
        preventDefault() {},
        prompt() { prompted = true; },
        userChoice: { then(callback) { callback(); } },
    };

    rt.__test.elements.pwaUpdateBanner.style.display = 'block';
    rt.__test.eventHandlers.beforeinstallprompt(event);
    rt.__test.eventHandlers['document:click']({
        target: {
            disabled: false,
            dataset: { uiAction: 'hidePwaUpdateBanner' },
            closest(selector) { return selector === '[data-ui-action]' ? this : null; },
        },
        preventDefault() {},
    });

    assert.strictEqual(rt.__test.elements.pwaUpdateBanner.style.display, 'none');
    assert.strictEqual(rt.__test.elements.pwaInstallBanner.style.display, 'block');
    rt.pwaInstallPrompt();
    assert.strictEqual(prompted, true);
});

runTest('appShell bindPwaInstallHandlers は standalone では購読しない', () => {
    const standalone = loadMainRuntime({ standalone: true });
    assert.strictEqual(standalone.__test.eventHandlers.beforeinstallprompt, undefined);
});

runTest('appShell pwaInstallDismiss はバナーを閉じて localStorage に記録する', () => {
    const rt = loadMainRuntime();
    rt.__test.elements.pwaInstallBanner.style.display = 'block';

    rt.pwaInstallDismiss();

    assert.strictEqual(rt.__test.elements.pwaInstallBanner.style.display, 'none');
    assert.strictEqual(rt.localStorage.getItem('pwaInstallDismissed'), '1');
});

runTest('appShell beforeinstallprompt はdismiss後の同一セッション再表示を抑止する', () => {
    const rt = loadMainRuntime();
    let prevented = false;
    const event = {
        preventDefault() { prevented = true; },
        prompt() {},
        userChoice: { then() {} },
    };

    rt.pwaInstallDismiss();
    rt.__test.eventHandlers.beforeinstallprompt(event);

    assert.strictEqual(prevented, true);
    assert.notStrictEqual(rt.__test.elements.pwaInstallBanner.style.display, 'block');
});

runTest('appShell beforeinstallprompt はdismiss済み起動でも標準promptを抑止する', () => {
    const rt = loadMainRuntime({ pwaInstallDismissed: true });
    let prevented = false;
    const event = {
        preventDefault() { prevented = true; },
        prompt() {},
        userChoice: { then() {} },
    };

    rt.__test.eventHandlers.beforeinstallprompt(event);

    assert.strictEqual(prevented, true);
    assert.notStrictEqual(rt.__test.elements.pwaInstallBanner.style.display, 'block');
});

runTest('SafariでlocalStorage取得が拒否されてもmain初期化とcrash handler登録を継続する', () => {
    const rt = loadMainRuntime({ throwStorageAccess: true });
    assert.strictEqual(rt.__test.counters.loadSettings, 1);
    assert.strictEqual(typeof rt.__test.eventHandlers.error, 'function');
    rt.showCrashScreen(new Error('startup failure'));
    assert.strictEqual(rt.__test.elements.crashScreen.style.display, 'flex');
    assert.strictEqual(rt.__test.elements.crashResumeBtn.style.display, 'none');
});

runTest('markClientFlowCheckpoint はsnapshot生成失敗を外へ伝播しない', () => {
    const rt = loadMainRuntime();
    vm.runInContext("buildClientRuntimeSnapshot = () => { throw new Error('snapshot failed'); };", rt);
    let checkpoint;
    assert.doesNotThrow(() => { checkpoint = rt.markClientFlowCheckpoint('snapshot-failure'); });
    assert.strictEqual(checkpoint.snapshot, null);
    assert.strictEqual(checkpoint.snapshotFailed, true);
});

runTest('CPU処理checkpointは通常と遅延記録でDOMを省き、エラー時と人間手番では詳細DOMを残す', () => {
    const rt = loadMainRuntime();
    const game = { currentPlayerIndex: 0 };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{ difficulty: 'weak' }]);
    vm.runInContext(`
        var checkpointSnapshotCalls = [];
        buildClientRuntimeSnapshot = (event, options) => {
            checkpointSnapshotCalls.push({ event, includeDom: options.includeDom });
            return { event, includeDom: options.includeDom };
        };
    `, rt);

    const progress = rt.markClientFlowCheckpoint('scheduleCPU-step-run');
    const slow = rt.markClientFlowCheckpoint('scheduleCPU-step-slow');
    const error = rt.markClientFlowCheckpoint('scheduleCPU-step-error');
    const deliveryFailure = rt.markClientFlowCheckpoint('client-error-fetch-failed');
    assert.strictEqual(progress.snapshot.includeDom, false);
    assert.strictEqual(slow.snapshot.includeDom, false);
    assert.strictEqual(error.snapshot.includeDom, true);
    assert.strictEqual(deliveryFailure.snapshot.includeDom, false);
    assert.deepStrictEqual(Array.from(rt.checkpointSnapshotCalls, item => ({ ...item })), [
        { event: 'scheduleCPU-step-run', includeDom: false },
        { event: 'scheduleCPU-step-slow', includeDom: false },
        { event: 'scheduleCPU-step-error', includeDom: true },
        { event: 'client-error-fetch-failed', includeDom: false },
    ]);

    rt.__test.setCpuPlayers([null]);
    const humanTurn = rt.markClientFlowCheckpoint('scheduleCPU-step-run');
    assert.strictEqual(humanTurn.snapshot.includeDom, true);
});

runTest('appShell crashResume はクラッシュ画面を閉じて resumeGame を呼ぶ', () => {
    const rt = loadMainRuntime();
    rt.showCrashScreen(new Error('boom'));

    rt.crashResume();

    assert.strictEqual(rt.__test.elements.crashScreen.style.display, 'none');
    assert.strictEqual(rt.__test.counters.resumeGame, 1);
});

runTest('appShell bindCrashHandlers は error と rejection を crash 画面へ流し通知する', () => {
    const rt = loadMainRuntime();
    rt.__test.setGame({ phase: 'build' });

    rt.__test.eventHandlers.error({ message: 'sync boom', filename: 'js/ui.js', lineno: 12, colno: 3 });
    assert.strictEqual(rt.__test.elements.crashScreen.style.display, 'flex');
    assert.strictEqual(rt.__test.fetchCalls[0].url, '/api/client-error');
    const syncReport = JSON.parse(rt.__test.fetchCalls[0].options.body);
    assert.strictEqual(syncReport.message, 'sync boom');
    assert.strictEqual(syncReport.filename, 'js/ui.js');
    assert.strictEqual(syncReport.line, 12);
    assert.strictEqual(syncReport.column, 3);
    assert.strictEqual(syncReport.phase, 'build');
    assert.strictEqual(syncReport.appVersion, 'test-version');
    assert.strictEqual(syncReport.url, 'https://example.test/play');
    assert.ok(syncReport.userAgent.includes('iPhone'));

    rt.crashResume();
    rt.__test.eventHandlers.unhandledrejection({ reason: new Error('async boom') });
    assert.ok(rt.__test.elements.crashMessage.textContent.includes('async boom'));
    assert.strictEqual(rt.__test.fetchCalls.length, 2);
});

runTest('main CPU schedulerは遅いstepを完了後に詳細付きclient-errorへ送る', () => {
    const rt = loadMainRuntime();
    vm.runInContext(`cpuTurnSchedulerRuntime.reportSlowStep({
        step: 'pending',
        phase: 'pending',
        difficulty: 'strong',
        pendingAction: 'resolveBusiness',
        currentPlayerIndex: 1,
        stepExecutionId: 'slow:1'
    }, 1450, { outcome: 'completed' });`, rt);

    const report = JSON.parse(rt.__test.fetchCalls.at(-1).options.body);
    assert.strictEqual(report.source, 'cpu-step-slow');
    assert.strictEqual(report.message, 'slow CPU step pending strong pending resolveBusiness');
    assert.ok(report.stack.startsWith('CPU_STEP_SLOW '));
    assert.ok(report.stack.includes('"durationMs":1450'));
    assert.ok(report.stack.includes('"thresholdMs":1000'));
});

runTest('appShell console.error hook は最小限のクライアントエラー通知を送る', () => {
    const rt = loadMainRuntime();
    const before = rt.__test.fetchCalls.length;

    rt.console.error(new Error('logged boom'));

    assert.strictEqual(rt.__test.fetchCalls.length, before + 1);
    const report = JSON.parse(rt.__test.fetchCalls[before].options.body);
    assert.strictEqual(report.source, 'console.error');
    assert.strictEqual(report.message, 'logged boom');
    assert.ok(report.stack.includes('logged boom'));
});

runTest('appShell initMainView は shell 初期化をまとめて呼ぶ', () => {
    const rt = loadMainRuntime();
    const before = { ...rt.__test.counters };

    rt.initMainView();
    rt.initMainView();

    assert.ok(rt.__test.counters.loadSettings >= before.loadSettings + 2);
    assert.ok(rt.__test.counters.renderOnlinePlayerSettings >= before.renderOnlinePlayerSettings + 2);
    assert.ok(rt.__test.counters.updateResumeButton >= before.updateResumeButton + 2);
    assert.ok(rt.__test.eventHandlers.resize);
    assert.strictEqual(rt.__test.eventAddCounts['window:resize'], 1);
    assert.strictEqual(rt.__test.eventAddCounts['window:online'], 1);
    assert.strictEqual(rt.__test.eventAddCounts['window:offline'], 1);
    assert.strictEqual(rt.__test.eventAddCounts['window:beforeinstallprompt'], 1);
});
