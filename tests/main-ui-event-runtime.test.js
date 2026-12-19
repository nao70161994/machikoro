'use strict';
const assert = require('assert');
const MainUiEventRuntime = require('../js/mainUiEventRuntime');
const PwaShell = require('../js/pwaShell');
const UiEventDelegation = require('../js/uiEventDelegation');
const UiTabView = require('../js/uiTabView');
const UiRangeControl = require('../js/uiRangeControl');
const { makeElement, runTest } = require('./helpers/test-utils');

function createHarness() {
    const calls = [];
    const handlers = {};
    const elements = Object.fromEntries(['diceChoose', 'pendingMenu', 'buildMenu', 'players', 'status', 'plazaPlayerInsightsBody', 'speedLabel', 'onlineSpeedLabel', 'pwaUpdateBanner', 'pwaInstallBanner', 'roomIdInput', 'onlineJoinSubmitButton'].map(id => [id, makeElement({ id, addEventListener: (name, fn) => { handlers[id + ':' + name] = fn; } })]));
    elements.pwaUpdateBanner.contains = element => element && element.parentElement === elements.pwaUpdateBanner;
    const document = {
        activeElement: null,
        body: makeElement(),
        addEventListener: (name, fn) => { handlers['document:' + name] = fn; },
        getElementById: id => elements[id] || null,
    };
    const effects = new Proxy({}, { get: (_, name) => (...args) => calls.push([name, ...args]) });
    const window = { location: { reload: () => calls.push(['reload']) } };
    const controller = PwaShell.createInstallController({
        document,
        window,
        ensureCurrentScreenFocus: () => calls.push(['ensureCurrentScreenFocus']),
    });
    const pwaEffects = {
        pwaApplyUpdate: null,
        shouldKeepPwaUpdateBannerVisible: () => false,
        setPwaBannerVisible: controller.setBannerVisible,
        maybeShowPwaInstallBanner: controller.maybeShowInstallBanner,
    };
    const runtime = MainUiEventRuntime.createRuntime({
        delegation: UiEventDelegation,
        document,
        formatCpuSpeedLabel: value => `speed:${value}`,
        getWindow: () => window,
        rangeControl: UiRangeControl,
        resolveEffect: name => Object.hasOwn(pwaEffects, name) ? pwaEffects[name] : effects[name],
        tabView: UiTabView,
    });
    const event = (dataset, extra = {}) => {
        const element = Object.assign(makeElement(), { dataset, disabled: false, closest: () => element }, extra);
        return { target: element, preventDefault: () => calls.push(['preventDefault']) };
    };
    return { calls, document, effects, elements, event, handlers, runtime };
}

runTest('main UI event runtimeはstatic/input/dice commandをdetached effectへ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'changeCount', delta: '2' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'startQuickCpuGame' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'startCpuTournament' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'cancelCpuTournament' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'replayCpuTournamentGame', historyIndex: '2', gameIndex: '3' }));
    h.runtime.handleStaticInput(h.event({ uiInput: 'cpuSpeed' }, { value: '500' }));
    h.runtime.handleDiceClick(h.event({ action: 'selectDiceCount', useTwo: 'true' }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['changeCount', 2],
        ['preventDefault'], ['startQuickCpuGame'],
        ['preventDefault'], ['startCpuTournament'],
        ['preventDefault'], ['cancelCpuTournament'],
        ['preventDefault'], ['replayCpuTournamentGame', '2', 3],
        ['preventDefault'], ['selectDiceCount', true],
    ]);
    assert.strictEqual(h.elements.speedLabel.textContent, 'speed:500');
});

runTest('main UI event runtimeは保存世代selectを数値で委譲する', () => {
    const h = createHarness();
    h.runtime.handleStaticChange(h.event({ uiChange: 'localSaveGeneration' }, { value: '2' }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['localSaveGeneration', 2],
    ]);
});

runTest('main UI event runtimeは待機中のroom IDをcopy effectへ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({
        uiAction: 'copyOnlineRoomId', roomId: 'ABC123',
    }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['copyOnlineRoomId', 'ABC123'],
    ]);
});

runTest('main UI event runtimeは待機室退出を既存command経路へ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'leaveOnlineLobby' }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['leaveOnlineLobby'],
    ]);
});

runTest('main UI event runtimeは待機室準備状態と結果共有を既存command経路へ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'setOnlineLobbyReady', ready: 'true' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'shareGameResult' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'shareGameResultImage' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'reviewGameSetup' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'checkOnlineReadiness' }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['setOnlineLobbyReady', true],
        ['preventDefault'], ['shareGameResult'],
        ['preventDefault'], ['shareGameResultImage'],
        ['preventDefault'], ['reviewGameSetup'],
        ['preventDefault'], ['checkOnlineReadiness'],
    ]);
});

runTest('main UI event runtimeは動作診断の更新とコピーを既存command経路へ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'refreshAppDiagnostics' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'copyAppDiagnostics' }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['refreshAppDiagnostics'],
        ['preventDefault'], ['copyAppDiagnostics'],
    ]);
});

runTest('main UI event runtimeはpreset・backup・QR・引き渡し操作をidentity付きで渡す', () => {
    const h = createHarness();
    const file = { name: 'backup.json' };
    h.runtime.handleStaticClick(h.event({ uiAction: 'applySetupPreset', presetId: 'preset-1' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'deleteSetupPreset', presetId: 'preset-1' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'toggleOnlineRoomQr', roomId: 'ABC123' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'acceptHotseatHandoff' }));
    h.runtime.handleStaticChange(h.event({ uiChange: 'importAppBackup' }, { files: [file] }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['applySetupPreset', 'preset-1'],
        ['preventDefault'], ['deleteSetupPreset', 'preset-1'],
        ['preventDefault'], ['toggleOnlineRoomQr', 'ABC123'],
        ['preventDefault'], ['acceptHotseatHandoff'],
        ['preventDefault'], ['importAppBackup', file],
    ]);
});

runTest('main UI event runtimeはroom IDのEnterを既存join effectへ一度だけ渡す', () => {
    const h = createHarness();
    const keyEvent = (extra = {}) => ({
        target: h.elements.roomIdInput,
        key: 'Enter',
        preventDefault: () => h.calls.push(['preventDefault']),
        ...extra,
    });

    assert.strictEqual(h.runtime.handleStaticKeydown(keyEvent()), true);
    assert.deepStrictEqual(h.calls, [['preventDefault'], ['joinRoom']]);

    h.calls.length = 0;
    for (const extra of [
        { key: ' ' },
        { key: 'Escape' },
        { isComposing: true },
        { shiftKey: true },
        { repeat: true },
    ]) {
        assert.strictEqual(h.runtime.handleStaticKeydown(keyEvent(extra)), false);
    }
    assert.deepStrictEqual(h.calls, []);

    h.elements.roomIdInput.disabled = true;
    assert.strictEqual(h.runtime.handleStaticKeydown(keyEvent()), false);
    h.elements.roomIdInput.disabled = false;
    h.elements.onlineJoinSubmitButton.disabled = true;
    assert.strictEqual(h.runtime.handleStaticKeydown(keyEvent()), false);
    assert.deepStrictEqual(h.calls, []);
});

runTest('main UI event runtimeは建設候補shortcutをfocus effectへ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'focusBuildMenu' }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['focusBuildMenu'],
    ]);
});

runTest('main UI event runtimeはlocal/online速度の表示とaria-valuetextを同期する', () => {
    const h = createHarness();
    const local = h.event({ uiInput: 'cpuSpeed' }, { value: '500' });
    const online = h.event({ uiInput: 'onlineCpuSpeed' }, { value: '100' });

    h.runtime.handleStaticInput(local);
    h.runtime.handleStaticInput(online);

    assert.strictEqual(h.elements.speedLabel.textContent, 'speed:500');
    assert.strictEqual(local.target.getAttribute('aria-valuetext'), 'speed:500');
    assert.strictEqual(h.elements.onlineSpeedLabel.textContent, 'speed:100');
    assert.strictEqual(online.target.getAttribute('aria-valuetext'), 'speed:100');
});

runTest('main UI event runtimeはBusiness Center不使用を専用effectへ渡す', () => {
    const h = createHarness();
    h.runtime.handlePendingClick(h.event({ action: 'skipBusiness' }));
    assert.deepStrictEqual(h.calls, [['preventDefault'], ['skipBusiness']]);
});

runTest('main UI event runtimeは勝利結果のCTAを既存restart effectへ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'restartGame' }));
    assert.deepStrictEqual(h.calls, [['preventDefault'], ['restartGame']]);
});

runTest('main UI event runtimeはローカル再戦CTAを専用effectへ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'rematchLocalGame' }));
    assert.deepStrictEqual(h.calls, [['preventDefault'], ['rematchLocalGame']]);
});

runTest('main UI event runtimeはオンライン再戦CTAを専用effectへ渡す', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'requestOnlineRematch' }));
    h.runtime.handleStaticClick(h.event({ uiAction: 'declineOnlineRematch' }));
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['requestOnlineRematch'],
        ['preventDefault'], ['declineOnlineRematch'],
    ]);
});

runTest('main UI event runtimeはfilter identityとクリック元を同じeffectへ渡す', () => {
    const h = createHarness();
    const event = h.event({ action: 'setCardFilter', cardFilter: 'red' });

    h.runtime.handleBuildClick(event);

    assert.strictEqual(h.calls.length, 2);
    assert.deepStrictEqual(h.calls[0], ['preventDefault']);
    assert.strictEqual(h.calls[1][0], 'setCardFilter');
    assert.strictEqual(h.calls[1][1], 'red');
    assert.strictEqual(h.calls[1][2], event.target);
});

runTest('main UI event runtimeはstatic/delegated listenerを一度だけ所有する', () => {
    const h = createHarness();
    assert.strictEqual(h.runtime.bindDelegated(), true);
    assert.strictEqual(h.runtime.bindDelegated(), false);
    assert.deepStrictEqual(Object.keys(h.handlers).sort(), [
        'buildMenu:click', 'diceChoose:click', 'document:change', 'document:click',
        'document:input', 'document:keydown', 'pendingMenu:click', 'players:click',
        'plazaPlayerInsightsBody:click', 'status:click',
    ]);
});

runTest('main UI event runtimeはPWA apply effect不在時にreloadへfallbackする', () => {
    const h = createHarness();
    h.runtime.handleStaticClick(h.event({ uiAction: 'pwaApplyUpdate' }));
    assert.deepStrictEqual(h.calls, [['preventDefault'], ['reload']]);
});

runTest('main UI event runtimeはupdate banner内のfocusだけを閉鎖後に画面へ戻す', () => {
    const focused = createHarness();
    const dismiss = makeElement({ parentElement: focused.elements.pwaUpdateBanner });
    focused.document.activeElement = dismiss;
    focused.runtime.handleStaticClick(focused.event({ uiAction: 'hidePwaUpdateBanner' }));
    assert.strictEqual(focused.elements.pwaUpdateBanner.style.display, 'none');
    assert.strictEqual(
        focused.calls.filter(call => call[0] === 'ensureCurrentScreenFocus').length,
        1
    );

    const outside = createHarness();
    outside.document.activeElement = makeElement();
    outside.runtime.handleStaticClick(outside.event({ uiAction: 'hidePwaUpdateBanner' }));
    assert.strictEqual(
        outside.calls.filter(call => call[0] === 'ensureCurrentScreenFocus').length,
        0
    );
});

runTest('main UI event runtimeはmainとonline tabを矢印・Home・Endでfocusしてactivateする', () => {
    const h = createHarness();
    function tab(dataset, list) {
        const value = makeElement({
            dataset,
            focus() { h.calls.push(['focus', dataset.tab || dataset.onlineTab]); },
        });
        value.setAttribute('role', 'tab');
        value.closest = selector => selector === '[role="tablist"]' ? list : value;
        return value;
    }
    const mainList = { querySelectorAll: () => mainTabs };
    const mainTabs = [
        tab({ uiAction: 'switchTab', tab: 'local' }, mainList),
        tab({ uiAction: 'switchTab', tab: 'online' }, mainList),
        tab({ uiAction: 'switchTab', tab: 'tournament' }, mainList),
        tab({ uiAction: 'switchTab', tab: 'stats' }, mainList),
    ];
    const onlineList = { querySelectorAll: () => onlineTabs };
    const onlineTabs = [
        tab({ uiAction: 'switchOnlineTab', onlineTab: 'create' }, onlineList),
        tab({ uiAction: 'switchOnlineTab', onlineTab: 'join' }, onlineList),
    ];
    const keyEvent = (target, key) => ({
        target,
        key,
        preventDefault() { h.calls.push(['preventDefault']); },
    });

    for (const [tab, key, modifier] of [
        [mainTabs[0], 'ArrowLeft', 'altKey'], [mainTabs[1], 'Home', 'ctrlKey'], [onlineTabs[0], 'End', 'metaKey'],
    ]) {
        assert.strictEqual(h.runtime.handleStaticKeydown({ ...keyEvent(tab, key), [modifier]: true }), false);
    }
    assert.deepStrictEqual(h.calls, []);
    assert.strictEqual(h.runtime.handleStaticKeydown(keyEvent(mainTabs[0], 'ArrowLeft')), true);
    assert.strictEqual(h.runtime.handleStaticKeydown(keyEvent(mainTabs[3], 'Home')), true);
    assert.strictEqual(h.runtime.handleStaticKeydown(keyEvent(onlineTabs[0], 'End')), true);
    assert.deepStrictEqual(h.calls, [
        ['preventDefault'], ['focus', 'stats'], ['switchTab', 'stats'],
        ['preventDefault'], ['focus', 'local'], ['switchTab', 'local'],
        ['preventDefault'], ['focus', 'join'], ['switchOnlineTab', 'join'],
    ]);
});

runTest('main UI event runtimeは必須依存欠落を初期化前に拒否する', () => {
    assert.throws(() => MainUiEventRuntime.createRuntime(), /dependencies are required/);
});

runTest('HUD施設詳細は既存カード詳細のplayer commandへ委譲する', () => {
    const h = createHarness();
    h.runtime.bindDelegated();
    assert.strictEqual(typeof h.handlers['plazaPlayerInsightsBody:click'], 'function');
    h.handlers['plazaPlayerInsightsBody:click'](h.event({ action: 'showCardDetail', cardName: '森林' }));
    assert.deepStrictEqual(h.calls, [['preventDefault'], ['showCardDetail', '森林']]);
});

runTest('HUDランドマーク詳細はlandmark属性とtrueを既存モーダルへ渡す', () => {
    const h = createHarness();
    h.runtime.bindDelegated();
    h.handlers['plazaPlayerInsightsBody:click'](h.event({ action: 'showLandmarkDetail', landmarkName: '駅' }));
    assert.deepStrictEqual(h.calls, [['preventDefault'], ['showCardDetail', '駅', true]]);
});

runTest('勝利画面のカード詳細は購入操作を実行せず既存詳細へ渡す', () => {
    const h = createHarness();
    h.runtime.bindDelegated();
    h.handlers['status:click'](h.event({ action: 'showCardDetail', cardName: '森林' }));
    h.handlers['status:click'](h.event({ action: 'showLandmarkDetail', landmarkName: '駅' }));
    h.handlers['status:click'](h.event({ action: 'buildCard', cardName: '森林' }));
    assert.deepStrictEqual(h.calls, [['preventDefault'], ['showCardDetail', '森林'],
        ['preventDefault'], ['showCardDetail', '駅', true], ['preventDefault']]);
});
