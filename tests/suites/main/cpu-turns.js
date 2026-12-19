const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadMainRuntime } = require('../../helpers/main-runtime');

runTest('main local CPU actionはcanonical proposalを共有Game Engineへ適用する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    const calls = [];
    let fallbackCalls = 0;
    rt.GameEngine = {
        applyMutableAction(context) {
            calls.push(context);
            return true;
        },
    };

    rt.__test.cpuDo('nextTurn', {}, () => { fallbackCalls++; });

    assert.strictEqual(fallbackCalls, 0);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].game, game);
    assert.strictEqual(calls[0].action, 'nextTurn');
    assert.strictEqual(JSON.stringify(calls[0].data), '{}');
});

runTest('main local CPU build例外はcanonical nextTurn・render・human unlock経路で復旧する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    game.builtThisTurn = false;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        difficulty: 'strong',
        chooseBuildAction() { throw new Error('build decision failed'); },
        executeBuildAction() { throw new Error('must not execute'); },
    }, null]);
    const beforeRender = rt.__test.counters.render;

    rt.__test.scheduleCPU();
    rt.__test.flushTimeouts();

    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.ok(rt.__test.counters.render >= beforeRender + 1);
    assert.strictEqual(rt.__test.getCpuSchedulerHealth().blockedReason, 'human-turn');
});

runTest('main scheduleCPU は不正なTV targetを合法な相手へfallbackして解決する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingTV = 1;
    game.players[0].cards = [{ name: 'テレビ局', category: '大施設' }];
    game.players[1].cards = [{ name: '麦畑', category: '農園' }];
    game.resolveTV = (targetIndex) => {
        game.resolvedTV = targetIndex;
        game.pendingTV = 0;
        game.phase = rt.GAME_PHASES.BUILD;
        return true;
    };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseTVTarget() { return 0; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() {},
    }, null]);
    rt.isOnlineGame = false;

    rt.__test.scheduleCPU();
    rt.__test.flushTimeouts();

    assert.strictEqual(game.resolvedTV, 1);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main scheduleCPU は不正なcleaning targetを盤面上の合法カードへfallbackする', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingCleaning = 1;
    game.players[0].cards = [{ name: '清掃業', category: '大施設' }];
    game.players[1].cards = [{ name: '麦畑', category: '農園' }];
    game.players[1].isDormant = () => false;
    game.resolveCleaning = (cardName) => {
        game.resolvedCleaning = cardName;
        game.pendingCleaning = 0;
        game.phase = rt.GAME_PHASES.BUILD;
        return true;
    };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseTVTarget() { return null; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return '存在しない施設'; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() {},
    }, null]);

    rt.__test.scheduleCPU();
    rt.__test.flushTimeouts();

    assert.strictEqual(game.resolvedCleaning, '麦畑');
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main pending は共通helperで queue 先頭actionだけを見る', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'main.js'), 'utf8');
    assert.ok(source.includes('CPUPendingResolution.choosePendingAction(\n        mainGameRuntimeSnapshot().game,'));
    assert.ok(!source.includes('pendingResolution.apply()'));
    assert.ok(!source.includes('function fallbackCpuOpponentIndex()'));
    assert.ok(!source.includes('pendingActions.has(GAME_ACTIONS.RESOLVE_CLEANING)'));
});

runTest('main scheduleCPU はCPUターンの pendingIT をpending handlerで自動解決する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingIT = true;
    game.pendingBusiness = 1;
    game.players[0].coins = 3;
    game.players[0].cards = [{ name: 'ITベンチャー', effect: 'itstartup' }];
    game.resolveIT = (doSave) => {
        game.resolvedIT = doSave;
        game.pendingIT = false;
        game.currentPlayerIndex = 1;
        game.phase = rt.GAME_PHASES.ROLL;
        return true;
    };
    let chooseITInvestCalls = 0;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseTVTarget() { return 1; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { chooseITInvestCalls++; return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() { throw new Error('pendingIT should resolve before build'); },
    }, null]);
    rt.isOnlineGame = false;

    rt.__test.scheduleCPU();
    rt.__test.flushTimeouts();

    assert.strictEqual(chooseITInvestCalls, 1);
    assert.strictEqual(game.pendingIT, false);
    assert.strictEqual(game.resolvedIT, false);
    assert.strictEqual(game.pendingBusiness, 1);
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'scheduleCPU-pending-resolution' && entry.details.action === 'resolveIT'));
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main cpuTurnScheduler はCPU手番の予約状態をhealthで返す', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseTVTarget() { return 1; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() { return false; },
    }, null]);

    const health = rt.__test.scheduleCpuTurn('test-scheduler-health');

    assert.strictEqual(health.isCpuTurn, true);
    assert.strictEqual(health.blockedReason, '');
    assert.strictEqual(health.stepScheduled, true);
    assert.strictEqual(rt.__test.getTimeoutCount(), 1);
});

runTest('main cpuTurnScheduler はstale timeoutを予約中healthにしない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseTVTarget() { return 1; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() { throw new Error('stale timeout should not run'); },
    }, null]);

    rt.__test.scheduleCpuTurn('test-stale-schedule');
    rt.__test.cancelCpuSchedule('test-stale-cancel');
    rt.__test.flushOneTimeout();
    const health = rt.__test.getCpuSchedulerHealth();

    assert.strictEqual(health.stepScheduled, false);
    assert.strictEqual(rt.__test.getTimeoutCount(), 0);
});

runTest('main cpuTurnScheduler はCPU予約不可理由をhealthに返す', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);

    const humanHealth = rt.__test.scheduleCpuTurn('test-human-turn-blocked');
    assert.strictEqual(humanHealth.blockedReason, 'human-turn');
    assert.strictEqual(humanHealth.stepScheduled, false);

    rt.isOnlineGame = true;
    rt.isRoomHost = false;
    rt.__test.setCpuPlayers([{ build() {} }, null]);
    const nonHostHealth = rt.__test.scheduleCpuTurn('test-non-host-blocked');
    assert.strictEqual(nonHostHealth.blockedReason, 'non-host');
    assert.strictEqual(nonHostHealth.stepScheduled, false);
});

runTest('main online gateは共有reconnect state判定をCPU予約と人間操作へ使う', () => {
    const rt = loadMainRuntime({ onlineReconnectInputBlocked: true });
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{ build() {} }, null]);
    rt.isOnlineGame = true;
    rt.isRoomHost = true;
    rt.socket = { connected: true };
    rt.onlineActionInFlight = false;

    const health = rt.__test.scheduleCpuTurn('test-reconnect-state-blocked');

    assert.strictEqual(health.blockedReason, 'reconnecting');
    assert.strictEqual(health.stepScheduled, false);
    assert.strictEqual(rt.__test.canRunLocalHumanAction(), false);
    assert.ok(rt.__test.counters.onlineReconnectInputBlockedCalls >= 2);
});

runTest('main online gateは共有判定不在時にlegacy reconnect booleanへfallbackする', () => {
    const rt = loadMainRuntime();
    rt.isReconnectingOnline = true;

    assert.strictEqual(rt.__test.isMainOnlineReconnectInputBlocked(), true);
});

runTest('main cpuTurnScheduler は画面復帰時に未予約のローカルCPU手番を再開する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseTVTarget() { return 1; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() { return false; },
    }, null]);
    // This VM queues timers without running them. Advance its clock only at
    // the lease boundary and on page activation, independent of host load.
    let now = 1000000;
    rt.Date = class extends Date {
        static now() { return now; }
    };
    const initial = rt.__test.scheduleCpuTurn('test-page-resume-pending');
    assert.strictEqual(initial.stepScheduled, true);
    assert.ok(initial.scheduledUntil > now);
    const tokenBeforeResume = rt.__test.getCpuScheduleToken();
    now = initial.scheduledUntil;
    const expiredHealth = rt.__test.getCpuSchedulerHealth();
    assert.strictEqual(expiredHealth.stepScheduled, false);
    assert.ok(Number.isInteger(expiredHealth.token));
    rt.document.hidden = true;
    rt.__test.eventHandlers['document:visibilitychange']();
    const hiddenActivation = rt.window.__machikoroClientCheckpoints.find(entry => entry.event === 'page-activation-hidden');
    assert.ok(hiddenActivation);
    assert.strictEqual(hiddenActivation.details.cpuOutcome, 'page-hidden');
    assert.strictEqual(rt.__test.getCpuSchedulerHealth().stepScheduled, false);
    now += 198131;
    rt.document.hidden = false;

    rt.__test.eventHandlers['document:visibilitychange']();

    const health = rt.__test.getCpuSchedulerHealth();
    assert.strictEqual(health.stepScheduled, true);
    assert.strictEqual(rt.__test.getTimeoutCount(), 2);
    assert.ok(rt.__test.getCpuScheduleToken() > tokenBeforeResume);
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'scheduleCPU-enter' && entry.details.reason === 'visibility-resume'));
    const activation = rt.window.__machikoroClientCheckpoints.find(entry => entry.event === 'page-activation-resume');
    assert.ok(activation);
    assert.strictEqual(activation.details.reason, 'visibility-resume');
    assert.strictEqual(activation.details.cpuOutcome, 'rescheduled');
    assert.strictEqual(activation.details.cpuBefore.stepScheduled, false);
    assert.strictEqual(activation.details.cpuAfter.stepScheduled, true);
    assert.strictEqual(activation.details.hiddenForMs, 198131);
    assert.ok(health.scheduledUntil > now);
    now = health.scheduledUntil;
    assert.strictEqual(rt.__test.getCpuSchedulerHealth().stepScheduled, false);
});

runTest('main scheduleCPU はローカルCPU build failureをpass扱いでnextTurnへ進める', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    let buildCalls = 0;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseTVTarget() { return 1; },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { return false; },
        chooseReroll() { return false; },
        chooseHarbor() { return false; },
        build() { buildCalls++; return false; },
    }, null]);

    rt.__test.scheduleCPU();
    rt.__test.flushTimeouts();

    assert.strictEqual(buildCalls, 1);
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main scheduleCPU はlive CPU buildをcanonical proposal経由で一度だけ実行する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    const proposal = { action: 'buildCard', data: { cardName: '麦畑' } };
    const calls = [];
    let selectedShopStock = null;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseBuildAction(actualGame, actualShopStock) {
            calls.push('choose');
            assert.strictEqual(actualGame, game);
            selectedShopStock = actualShopStock;
            return proposal;
        },
        executeBuildAction(actualProposal, actualGame, actualShopStock) {
            calls.push('execute');
            assert.strictEqual(actualProposal, proposal);
            assert.strictEqual(actualGame, game);
            assert.strictEqual(actualShopStock, selectedShopStock);
            game.builtThisTurn = true;
            return true;
        },
        build() {
            throw new Error('legacy build should not run');
        },
    }, null]);

    rt.__test.scheduleCPU();
    rt.__test.flushTimeouts();

    assert.deepStrictEqual(calls, ['choose', 'execute']);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main scheduleCPU は未知CPUのBUILD例外でもローカル手番をpassする', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        build() { throw new Error('unknown cpu build failure'); },
    }, null]);

    rt.__test.scheduleCPU();
    rt.__test.flushTimeouts();

    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.strictEqual(game.builtThisTurn, false);
    assert.ok(rt.consoleErrors.some(args => args.includes('[cpu] phase step failed:')));
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'scheduleCPU-step-error' && entry.details.step === 'build'));
});

runTest('main scheduleCPU は診断checkpoint例外でもBUILD手番を完了する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    let buildCalls = 0;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        build() { buildCalls++; return false; },
    }, null]);
    vm.runInContext(`markClientFlowCheckpoint = () => { throw new Error('diagnostic storage failed'); };`, rt);

    rt.__test.scheduleCPU();
    rt.__test.flushTimeouts();

    assert.strictEqual(buildCalls, 1);
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.strictEqual(rt.__test.getCpuSchedulerHealth().stepScheduled, false);
});

runTest('main scheduleCPU は現在フェーズ以外のCPU手順で遅延しない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    let buildCalls = 0;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([{
        chooseTVTarget() { throw new Error('pending step should be skipped'); },
        chooseBusinessMove() { return null; },
        chooseCleaningTarget() { return null; },
        chooseMoverMove() { return null; },
        chooseRenovationTarget() { return null; },
        chooseITInvest() { return false; },
        chooseDiceCount() { throw new Error('selectDice step should be skipped'); },
        chooseReroll() { throw new Error('reroll step should be skipped'); },
        chooseHarbor() { throw new Error('harbor step should be skipped'); },
        build() { buildCalls++; return false; },
    }, null]);

    rt.__test.scheduleCPU();

    assert.strictEqual(rt.__test.getTimeoutCount(), 1);
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'scheduleCPU-step-skip-phase' && entry.details.step === 'roll'));
    assert.ok(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'scheduleCPU-step-skip-phase' && entry.details.step === 'pending'));

    rt.__test.flushOneTimeout();

    assert.strictEqual(buildCalls, 1);
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});
