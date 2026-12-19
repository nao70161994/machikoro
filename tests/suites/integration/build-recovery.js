const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');

runTest('integration: 購入後もrender step例外で操作不能にならない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });
    rt.renderPending = function renderPendingCrash() { throw new Error('pending render boom'); };

    rt.onBuildCard('麦畑');

    assert.strictEqual(rt.__test.getGame().builtThisTurn, true);
    assert.strictEqual(rt.__test.getGame().phase, rt.GAME_PHASES.BUILD);
    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'none');
    assert.notStrictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    assert.strictEqual(rt.__test.elements.btnSkip.textContent, '建設完了・ターン終了');
    assert.ok(rt.__test.elements.turnTimelineList.innerHTML.includes('data-turn-stage="finish"'));
    assert.ok(rt.__test.elements.turnTimelineList.innerHTML.includes('aria-label="手番終了、現在"'));
    assert.ok(rt.__test.elements.buildMenu.innerHTML.includes('施設一覧'));
    assert.notStrictEqual(rt.__test.elements.crashScreen.style.display, 'flex');
    assert.strictEqual(Array.isArray(rt.window.__machikoroFlowTrace), true);
    assert.ok(rt.window.__machikoroFlowTrace.some(entry => entry.event === 'build-card-rendered'));
    const renderErrorTrace = rt.window.__machikoroFlowTrace.find(entry => entry.event === 'render-step-error');
    assert.ok(renderErrorTrace);
    assert.strictEqual(renderErrorTrace.details.step, 'renderPending');
    assert.strictEqual(renderErrorTrace.details.recoverable, true);
    assert.ok(renderErrorTrace.details.stack.includes('pending render boom'));

    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.strictEqual(report.source, 'render-step');
    assert.strictEqual(report.phase, rt.GAME_PHASES.BUILD);
    assert.ok(report.message.includes('render renderPending'));
    assert.ok(report.stack.includes('pending render boom'));
    assert.ok(report.stack.includes('FLOW_TRACE'));
    assert.ok(report.stack.includes('render-step-error'));
});

runTest('integration: 購入後watchdogは操作可能な通常待機をfreeze扱いしない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });

    rt.onBuildCard('麦畑');
    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    assert.strictEqual(rt.__test.getCpuSchedulerHealth().stepScheduled, false);
    rt.__test.runIntervals(1);

    const freezeReports = rt.__test.fetchCalls
        .filter(call => call.url === '/api/client-error')
        .map(call => JSON.parse(call.options.body))
        .filter(report => report.source === 'freeze-watchdog');
    assert.strictEqual(freezeReports.length, 0);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
});

runTest('integration: 建設後にskip disabledが遅れて残ってもstabilizerがwatchdog前に復旧する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });

    rt.onBuildCard('麦畑');
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);

    rt.__test.elements.btnSkip.disabled = true;
    rt.__test.flushTimeouts();

    assert.strictEqual(rt.__test.getGame().builtThisTurn, true);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    assert.strictEqual(rt.__test.elements.btnSkip.textContent, '建設完了・ターン終了');
    const snapshot = rt.collectUiLockSnapshot('post-build-stabilized');
    assert.strictEqual(rt.validateUiInteractability(snapshot).find(issue => issue.action === 'nextTurn'), undefined);
    assert.strictEqual(rt.__test.fetchCalls.find(call => call.url === '/api/client-error'), undefined);
});

runTest('integration: 建設後unlockはrenderで再disabled化されたskipを即時復旧する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });
    const originalRender = rt.render;
    rt.render = () => {
        originalRender();
        const activeGame = rt.__test.getGame();
        if (activeGame.phase === rt.GAME_PHASES.BUILD && activeGame.builtThisTurn) {
            rt.__test.elements.btnSkip.disabled = true;
        }
    };

    rt.onBuildCard('麦畑');

    assert.strictEqual(rt.__test.getGame().builtThisTurn, true);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    const snapshot = rt.collectUiLockSnapshot('post-build-unlock-after-render-sync');
    assert.strictEqual(rt.classifyLikelyFreeze(snapshot), '');
    assert.strictEqual(rt.__test.fetchCalls.find(call => call.url === '/api/client-error'), undefined);
});

runTest('integration: 購入後操作不能をwatchdogが復旧できても通知して原因を残す', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });

    rt.onBuildCard('麦畑');
    rt.__test.elements.btnSkip.disabled = true;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(freezeSnapshot.freezeKind, 'post-build-ui-blocked');
    assert.deepStrictEqual(freezeSnapshot.recovery, { attempted: true, success: true });
    const reportCall = rt.__test.fetchCalls.find(call => {
        if (call.url !== '/api/client-error') return false;
        const report = JSON.parse(call.options.body);
        return report.source === 'freeze-watchdog';
    });
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.ok(report.stack.includes('recovery=success'));
    assert.ok(report.stack.includes('cpuSchedulerHealth'));
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    assert.strictEqual(rt.__test.elements.btnSkip.textContent, '建設完了・ターン終了');
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'freeze-watchdog-recovered'));

    const activity = rt.__test.elements.gameActivityStatus;
    assert.strictEqual(activity.style.display, 'flex');
    assert.strictEqual(activity.classList.contains('is-checking'), true);
    assert.strictEqual(rt.__test.elements.gameActivityStatusLabel.textContent, '停止を検知：自動復旧中');

    rt.__test.advanceTime(800);
    rt.updateGameActivityStatus();
    assert.strictEqual(activity.classList.contains('is-recovered'), true);
    assert.strictEqual(rt.__test.elements.gameActivityStatusLabel.textContent, '自動復旧しました');
    assert.strictEqual(rt.__test.elements.gameActivityStatusDetail.textContent, '操作を続けられます');

    rt.__test.advanceTime(5001);
    const resumedActivity = rt.updateGameActivityStatus();
    assert.notStrictEqual(resumedActivity.kind, 'recovered');
});

runTest('integration: post-build recovery はrender後に残ったskip disabledを成功判定前に直す', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true });
    rt.__test.hideAllModals();
    rt.render();

    rt.__test.elements.btnSkip.disabled = true;
    const originalRender = rt.render;
    rt.render = () => {
        originalRender();
        rt.__test.elements.btnSkip.disabled = true;
    };

    const before = rt.collectUiLockSnapshot('post-build-render-redisable-before');
    assert.strictEqual(rt.classifyLikelyFreeze(before), 'post-build-ui-blocked');
    assert.strictEqual(rt.recoverUiInteractability(before), true);

    const after = rt.collectUiLockSnapshot('post-build-render-redisable-after');
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    assert.strictEqual(rt.classifyLikelyFreeze(after), '');
});

runTest('integration: 建設後にUI lockが残っても自分ターン操作を復旧する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.confirmModal.style.display = 'flex';
    rt.__test.elements.btnSkip.disabled = true;

    rt.onBuildCard('麦畑');

    assert.strictEqual(rt.__test.getGame().builtThisTurn, true);
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'none');
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'scheduleCPU-human-turn-unlock'));
});

runTest('integration: stale confirmModal が post-build の親lockを残してもwatchdogが復旧する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });

    rt.onBuildCard('麦畑');
    assert.strictEqual(rt.__test.getGame().builtThisTurn, true);
    rt.__test.setOnlineState({ isOnlineGame: false, myPlayerIndex: -1 });

    rt.__test.elements.confirmModal.style.display = 'flex';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.btnSkip.disabled = false;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(freezeSnapshot.freezeKind, 'post-build-ui-blocked');
    assert.deepStrictEqual(freezeSnapshot.recovery, { attempted: true, success: true });
    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'none');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.ok(report.stack.includes('recovery=success'));
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'freeze-watchdog-recovered'));
});

runTest('integration: gameScreen display none と inert が残ったpost-build lockをwatchdogが復旧する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true });
    rt.__test.hideAllModals();
    rt.__test.setOnlineState({ isOnlineGame: false, myPlayerIndex: -1 });
    rt.render();
    rt.__test.hideAllModals();
    rt.__test.elements.gameScreen.style.display = 'none';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.btnSkip.disabled = false;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(freezeSnapshot.freezeKind, 'post-build-ui-blocked');
    assert.deepStrictEqual(freezeSnapshot.recovery, { attempted: true, success: true });
    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'block');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.ok(report.stack.includes('recovery=success'));
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'freeze-watchdog-recovered'));
});

runTest('integration: build phase render はstale root/container lockをwatchdog前に同期する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true });
    rt.__test.hideAllModals();
    rt.render();

    rt.__test.elements.gameScreen.style.display = 'none';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.btnSkip.disabled = true;
    rt.__test.elements.btnSkip.inert = true;
    rt.__test.elements.btnSkip.style.pointerEvents = 'none';
    rt.__test.elements.buildMenu.style.pointerEvents = 'none';

    rt.render();

    const snapshot = rt.collectUiLockSnapshot('post-render-sync');
    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'block');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    assert.strictEqual(rt.__test.elements.btnSkip.inert, false);
    assert.notStrictEqual(rt.__test.elements.btnSkip.style.pointerEvents, 'none');
    assert.notStrictEqual(rt.__test.elements.buildMenu.style.pointerEvents, 'none');
    assert.strictEqual(rt.validateUiInteractability(snapshot).filter(issue => issue.freezeKind === 'human-turn-ui-locked').length, 0);
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'ui-render-interactability-sync'));
    assert.strictEqual(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'freeze-watchdog-recovered'), false);
    assert.strictEqual(rt.__test.fetchCalls.find(call => call.url === '/api/client-error'), undefined);
});

runTest('integration: ランドマーク購入後もskip操作へ進める', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 10 });

    rt.onBuildLandmark('駅');

    const activeGame = rt.__test.getGame();
    assert.strictEqual(activeGame.currentPlayer().landmarks['駅'], true);
    assert.strictEqual(activeGame.builtThisTurn, true);
    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'none');
    assert.notStrictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    assert.strictEqual(rt.__test.elements.btnSkip.textContent, '建設完了・ターン終了');
});

runTest('integration: render recovery中にplayerSettingsが短くてもrenderPlayersは再例外にしない', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'strong' },
    ]);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setPlayerSettings([]);
    rt.__test.setCpuPlayers([null]);

    rt.render();

    assert.ok(rt.__test.elements.players.innerHTML.includes('プレイヤー'));
    assert.ok(!rt.__test.fetchCalls.some(call => call.url === '/api/client-error'));
    const trace = rt.window.__machikoroFlowTrace.find(entry => entry.event === 'render-player-setting-fallback');
    assert.ok(trace);
    assert.strictEqual(trace.details.playerSettingsLength, 0);
});

runTest('integration: 人間の施設・ランドマーク建設はコイン表示を消す再描画をしない', () => {
    for (const landmark of [false, true]) {
        const rt = loadIntegrationRuntime();
        rt.__test.startLocalGame();
        rt.__test.hideAllModals();
        rt.__test.startBuildPhase({ coins: 10 });
        rt.render();
        const changes = [];
        let renderCount = 0;
        const panel = rt.__test.elements.players;
        let markup = panel.innerHTML;
        Object.defineProperty(panel, 'innerHTML', {
            get: () => markup,
            set: value => { renderCount++; markup = value; },
        });
        rt.showCoinAnimation = (index, diff) => changes.push({ index, diff });
        if (landmark) rt.onBuildLandmark('駅');
        else rt.onBuildCard('麦畑');
        assert.strictEqual(renderCount, 1, '購入後の再描画がコイン表示を消さない');
        assert.strictEqual(changes.length, 1);
        assert.ok(changes[0].diff < 0);
        assert.ok(rt.__test.elements.buildMenu.innerHTML.includes('undoBuild'));
        rt.doUndo();
        rt.__test.elements.confirmOkBtn.onclick();
        assert.strictEqual(rt.__test.getGame().currentPlayer().coins, 10);
        assert.strictEqual(rt.__test.getGame().builtThisTurn, false);
    }
});
