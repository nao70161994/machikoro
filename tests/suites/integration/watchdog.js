const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');

runTest('integration: CPUターン終了後に人間ターンのUI lockを解除する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'normal' },
    ]);
    const cpuIndex = rt.__test.getCpuPlayers().findIndex(Boolean);
    assert.ok(cpuIndex >= 0);
    game.currentPlayerIndex = cpuIndex;
    game.phase = rt.GAME_PHASES.BUILD;
    game.builtThisTurn = true;
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.confirmModal.style.display = 'flex';
    rt.__test.elements.btnRoll.disabled = true;

    rt.scheduleCPU();
    rt.__test.flushTimeouts();

    const activeGame = rt.__test.getGame();
    assert.notStrictEqual(activeGame.currentPlayerIndex, cpuIndex);
    assert.strictEqual(activeGame.phase, rt.GAME_PHASES.ROLL);
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'none');
    assert.strictEqual(rt.__test.elements.btnRoll.disabled, false);
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'scheduleCPU-human-turn-unlock'));
});

runTest('integration: CPU build turn stall はwatchdogがCPU処理を再スケジュールする', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'normal' },
    ]);
    rt.__test.flushTimeouts();
    const game = rt.__test.getGame();
    game.currentPlayerIndex = 2;
    game.phase = rt.GAME_PHASES.BUILD;
    game.builtThisTurn = false;
    rt.__test.setCpuPlayers([null, null, {
        chooseTVTarget() { return 0; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() { return false; },
    }]);
    rt.__test.timeouts.length = 0;
    rt.__test.cancelCpuSchedule('test-cpu-stall-clear-schedule');

    const before = rt.collectUiLockSnapshot('cpu-build-turn-stalled');
    assert.strictEqual(before.isCpuTurn, true);
    assert.strictEqual(before.cpuStepScheduled, false);
    assert.strictEqual(rt.classifyLikelyFreeze(before), 'cpu-turn-stalled');

    assert.strictEqual(rt.recoverUiInteractability(before), true);
    const after = rt.collectUiLockSnapshot('cpu-build-turn-stalled-after-recovery');
    assert.strictEqual(after.cpuStepScheduled, true);
    assert.strictEqual(rt.classifyLikelyFreeze(after), '');
    assert.ok(rt.__test.timeouts.length > 0);
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'freeze-watchdog-cpu-reschedule'));
});

runTest('integration: Safari形のCPU build stallを5秒watchdogがrecovery successで再予約する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'normal' },
    ]);
    rt.__test.flushTimeouts();
    const game = rt.__test.getGame();
    game.currentPlayerIndex = 1;
    game.phase = rt.GAME_PHASES.BUILD;
    game.builtThisTurn = false;
    rt.__test.setCpuPlayers([null, {
        chooseTVTarget() { return 0; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() { return false; },
    }]);
    rt.__test.scheduleCpuTurn('test-safari-cpu-timer-lost');
    rt.__test.timeouts.length = 0;
    rt.__test.elements.pendingMenu.style.display = 'block';
    rt.__test.elements.pendingMenu.innerHTML = '';

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const saved = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(saved.freezeKind, 'cpu-turn-stalled');
    assert.deepStrictEqual(saved.recovery, { attempted: true, success: true });
    assert.strictEqual(saved.snapshot.ui.pendingMenu.display, 'block');
    assert.strictEqual(saved.snapshot.cpuSchedulerHealth.stepScheduled, false);
    assert.strictEqual(saved.snapshot.cpuSchedulerHealth.blockedReason, '');
    assert.ok(Number.isInteger(saved.snapshot.cpuSchedulerHealth.token));
    assert.ok(Number.isFinite(saved.snapshot.cpuSchedulerHealth.scheduledUntil));
    assert.strictEqual(rt.collectUiLockSnapshot('after-safari-watchdog').cpuStepScheduled, true);
    assert.ok(rt.__test.timeouts.length > 0);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.ok(report.message.includes('cpu-turn-stalled'));
    assert.ok(report.stack.includes('recovery=success'));
});

runTest('integration: 勝利表示後のbuild phaseをwatchdogがfreeze扱いしない', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set([rt.LANDMARK_NAMES.STATION]);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);
    rt.startGame();
    const game = rt.__test.getGame();
    game.enabledLandmarks = new Set([rt.LANDMARK_NAMES.STATION]);
    game.players[game.currentPlayerIndex].landmarks[rt.LANDMARK_NAMES.STATION] = true;
    game.phase = rt.GAME_PHASES.BUILD;
    game.builtThisTurn = true;
    rt.render();

    const snapshot = rt.buildClientRuntimeSnapshot('winner-watchdog');
    assert.strictEqual(snapshot.hasWinner, true);
    assert.strictEqual(rt.classifyLikelyFreeze(snapshot), '');
    assert.strictEqual(rt.recoverUiInteractability(snapshot), false);
});

runTest('integration: 自分ターンで操作可能ボタンがなければwatchdogがUI lockを検知する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.ROLL;
    rt.render();
    rt.__test.elements.btnRoll.disabled = true;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const reportCall = rt.__test.fetchCalls.find(call => {
        if (call.url !== '/api/client-error') return false;
        const report = JSON.parse(call.options.body);
        return report.source === 'freeze-watchdog' && report.message.includes('human-turn-ui-locked');
    });
    assert.ok(reportCall);
    assert.strictEqual(rt.__test.elements.btnRoll.disabled, false);
    const snapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.ok(snapshot.snapshot.allowedActions.includes('rollDice'));
    assert.strictEqual(snapshot.freezeKind, 'human-turn-ui-locked');
});

runTest('integration: watchdogは重複通知を抑止しても同種UI lockを再復旧する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.ROLL;
    rt.render();
    rt.__test.elements.btnRoll.disabled = true;

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);
    assert.strictEqual(rt.__test.elements.btnRoll.disabled, false);
    const firstReports = rt.__test.fetchCalls.filter(call => call.url === '/api/client-error');
    assert.strictEqual(firstReports.length, 1);

    rt.__test.elements.btnRoll.disabled = true;
    rt.__test.advanceTime(1000);
    rt.__test.runIntervals(1);

    const reports = rt.__test.fetchCalls.filter(call => call.url === '/api/client-error');
    assert.strictEqual(reports.length, 1);
    assert.strictEqual(rt.__test.elements.btnRoll.disabled, false);
    assert.ok(rt.window.__machikoroClientCheckpoints.filter(entry => entry.event === 'freeze-watchdog-recovered').length >= 2);
});

runTest('integration: pending操作不能ならwatchdogが縮約通知してrender復旧する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingTV = 1;
    rt.render();
    assert.ok(rt.__test.elements.pendingMenu.innerHTML.includes('テレビ局'));
    rt.__test.elements.pendingModal.style.pointerEvents = 'none';
    rt.__test.elements.pendingMenu.style.pointerEvents = 'none';

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const reportCall = rt.__test.fetchCalls.find(call => {
        if (call.url !== '/api/client-error') return false;
        const report = JSON.parse(call.options.body);
        return report.source === 'freeze-watchdog' && report.message.includes('pending-ui-locked');
    });
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.ok(report.stack.includes('FREEZE_SUMMARY'));
    assert.ok(!report.stack.includes('FREEZE_SNAPSHOT'));
    assert.ok(!report.stack.includes('Alice'));
    assert.strictEqual(rt.__test.elements.pendingModal.style.pointerEvents, 'auto');
    assert.strictEqual(rt.__test.elements.pendingMenu.style.pointerEvents, 'auto');
    assert.ok(rt.__test.elements.pendingMenu.innerHTML.includes('テレビ局'));
    const snapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(snapshot.freezeKind, 'pending-ui-locked');
});

runTest('integration: watchdog recovery 発火時はbefore/after診断をtraceに残す', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true });
    rt.__test.hideAllModals();
    rt.render();
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.btnSkip.disabled = false;

    const before = rt.collectUiLockSnapshot('manual-recovery-trace');
    assert.strictEqual(rt.recoverUiInteractability(before), true);

    const trace = rt.window.__machikoroClientCheckpoints.find(entry => entry.event === 'ui-interactability-recovery-fired');
    assert.ok(trace);
    assert.ok(trace.details.before);
    assert.ok(trace.details.after);
    assert.ok(Array.isArray(trace.details.issues));
    assert.ok(trace.details.issues.some(issue => issue.target === 'gameScreen' || issue.target === 'btnSkip'));
    assert.ok(Array.isArray(trace.details.recentCheckpoints));
});
