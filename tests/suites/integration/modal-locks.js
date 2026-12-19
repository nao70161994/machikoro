const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');

runTest('integration: pending中の正当なmodal lockは人間ターンunlockで解除しない', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingTV = 1;
    rt.__test.elements.pendingModal.style.display = 'flex';
    rt.__test.elements.pendingMenu.innerHTML = '<button data-action="resolveTV">対象</button>';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');

    rt.scheduleCPU();

    assert.strictEqual(rt.__test.elements.pendingModal.style.display, 'flex');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), 'true');
});

runTest('integration: Business Center pending modal の pointer-events none をwatchdogが復旧する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    game.players[0].addCard(rt.createCardByName('パン屋'));
    game.players[1].addCard(rt.createCardByName('牧場'));
    rt.render();
    assert.ok(rt.__test.elements.pendingMenu.innerHTML.includes('ビジネスセンター'));
    assert.strictEqual(rt.__test.elements.pendingModal.style.pointerEvents, 'auto');

    rt.__test.elements.pendingModal.style.pointerEvents = 'none';
    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const reportCall = rt.__test.fetchCalls.find(call => {
        if (call.url !== '/api/client-error') return false;
        const report = JSON.parse(call.options.body);
        return report.source === 'freeze-watchdog' && report.message.includes('pending-ui-locked');
    });
    assert.ok(reportCall);
    assert.strictEqual(rt.__test.elements.pendingModal.style.pointerEvents, 'auto');
    assert.strictEqual(rt.__test.elements.pendingMenu.style.pointerEvents, 'auto');
});

runTest('integration: visible modal pointer-events none を共通UI invariantで検知して復旧する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase();
    rt.render();
    rt.__test.elements.rulesModal.style.display = 'flex';
    rt.__test.elements.rulesModal.style.pointerEvents = 'none';

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.ok(freezeSnapshot.freezeKind.startsWith('modal-ui-locked'));
    assert.strictEqual(rt.__test.elements.rulesModal.style.pointerEvents, 'auto');
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.ok(report.message.includes('modal-ui-locked'));
    assert.ok(report.stack.includes('visible-modal-pointer-events-none'));
});

runTest('integration: active modalなしでgameScreen.inertだけ残ったhuman-turn lockをwatchdogが復旧する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    const game = rt.__test.startBuildPhase();
    game.builtThisTurn = false;
    rt.__test.hideAllModals();
    rt.__test.setOnlineState({ isOnlineGame: false, myPlayerIndex: -1 });
    rt.render();
    rt.__test.hideAllModals();
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.btnSkip.disabled = false;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(freezeSnapshot.freezeKind, 'human-turn-ui-locked');
    assert.deepStrictEqual(freezeSnapshot.snapshot.visibleModals, []);
    assert.strictEqual(freezeSnapshot.snapshot.ui.confirmModal.display, 'none');
    assert.strictEqual(freezeSnapshot.snapshot.ui.gameScreen.inert, true);
    assert.strictEqual(freezeSnapshot.snapshot.ui.btnSkip.disabled, false);
    assert.strictEqual(freezeSnapshot.snapshot.ui.btnSkip.ancestorBlocked, true);
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    const summary = JSON.parse(report.stack.replace(/^FREEZE_SUMMARY /, ''));
    assert.deepStrictEqual(summary.visibleModals, []);
    assert.strictEqual(summary.confirmModal.display, 'none');
    assert.strictEqual(summary.confirmModal.awaitingChoice, false);
    assert.strictEqual(summary.gameScreen.inert, true);
});

runTest('integration: stale pendingModal が通常操作を塞いだらwatchdogが閉じて復旧する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.ROLL;
    rt.render();
    rt.__test.elements.pendingModal.style.display = 'flex';
    rt.__test.elements.pendingMenu.innerHTML = '';

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(freezeSnapshot.freezeKind, 'stale-modal-ui-locked');
    assert.strictEqual(rt.__test.elements.pendingModal.style.display, 'none');
    assert.strictEqual(rt.__test.elements.btnRoll.disabled, false);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.ok(report.message.includes('stale-modal-ui-locked'));
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'freeze-watchdog-recovered'));
});

runTest('integration: nested blocking modal はinteractability診断で検出する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });
    rt.render();
    rt.__test.hideAllModals();

    rt.__test.elements.confirmModal.style.display = 'flex';
    rt.window.__machikoroConfirmModalOpen = true;
    rt.__test.elements.cardDetailModal.style.display = 'flex';
    const snapshot = rt.collectUiLockSnapshot('nested-modal-test');
    const issues = rt.validateUiInteractability(snapshot);

    assert.ok(issues.some(issue => issue.kind === 'nested-blocking-modal-policy-violation'));
});

runTest('integration: active modal表示中はgameScreen display復旧を走らせない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true });
    rt.__test.hideAllModals();
    rt.render();
    rt.__test.hideAllModals();
    rt.__test.elements.cardDetailModal.style.display = 'flex';
    rt.__test.elements.gameScreen.style.display = 'none';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.btnSkip.disabled = false;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    assert.strictEqual(rt.__test.elements.cardDetailModal.style.display, 'flex');
    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'none');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), 'true');
    assert.strictEqual(rt.localStorage.getItem('machikoroFreezeSnapshot'), null);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.strictEqual(reportCall, undefined);
});

runTest('integration: 正当な別modal表示中はorphan inert復旧を走らせない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    const game = rt.__test.startBuildPhase();
    game.builtThisTurn = false;
    rt.__test.hideAllModals();
    rt.render();
    rt.__test.hideAllModals();
    rt.__test.elements.cardDetailModal.style.display = 'flex';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.btnSkip.disabled = false;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    assert.strictEqual(rt.__test.elements.cardDetailModal.style.display, 'flex');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), 'true');
    assert.strictEqual(rt.localStorage.getItem('machikoroFreezeSnapshot'), null);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.strictEqual(reportCall, undefined);
});

runTest('integration: reconnect中のstale confirmModalはwatchdogが解除しない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    const game = rt.__test.startBuildPhase({ builtThisTurn: true });
    rt.render();
    rt.__test.setOnlineState({
        socket: { connected: false },
        isOnlineGame: true,
        isReconnectingOnline: true,
        onlineActionInFlight: false,
        myPlayerIndex: game.currentPlayerIndex,
    });
    rt.window.__machikoroConfirmModalOpen = false;
    rt.__test.elements.confirmModal.style.display = 'flex';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.btnSkip.disabled = false;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'flex');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.localStorage.getItem('machikoroFreezeSnapshot'), null);
});

runTest('integration: 正当なconfirmModal表示中はwatchdogが閉じない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });

    rt.onBuildCard('麦畑');
    rt.doUndo();
    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'flex');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.window.__machikoroConfirmModalOpen, true);

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'flex');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.localStorage.getItem('machikoroFreezeSnapshot'), null);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.strictEqual(reportCall, undefined);
});
