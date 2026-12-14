const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');

runTest('integration: lifecycle通知はlocalStorage false時だけ送信しない', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
    rt.localStorage.setItem('machikoroLifecycleNotifyEnabled', 'false');
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'strong' },
    ]);

    const disabledState = rt.window.__machikoroLifecycleNotifyState();
    assert.strictEqual(disabledState.key, 'machikoroLifecycleNotifyEnabled');
    assert.strictEqual(disabledState.legacyKey, 'machikoroLifecycleNotificationsEnabled');
    assert.strictEqual(disabledState.value, 'false');
    assert.strictEqual(disabledState.enabled, false);
    assert.strictEqual(disabledState.defaultEnabled, false);
    rt.startGame();

    assert.strictEqual(rt.__test.fetchCalls.some(call => call.url === '/api/game-lifecycle'), false);
});

runTest('integration: lifecycle通知は開始と終了を短いpayloadで送る', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
    const defaultState = rt.window.__machikoroLifecycleNotifyState();
    assert.strictEqual(defaultState.key, 'machikoroLifecycleNotifyEnabled');
    assert.strictEqual(defaultState.legacyKey, 'machikoroLifecycleNotificationsEnabled');
    assert.strictEqual(defaultState.value, null);
    assert.strictEqual(defaultState.enabled, true);
    assert.strictEqual(defaultState.defaultEnabled, true);
    rt.changeCount(2);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: 'Alice' },
        { type: 'cpu', difficulty: 'strong', name: 'CPU Secret' },
        { type: 'cpu', difficulty: 'normal', name: 'CPU Other' },
        { type: 'cpu', difficulty: 'weak', name: 'CPU Third' },
    ]);

    rt.startGame();
    const game = rt.__test.getGame();
    game.turnCount = 14;
    const cpuPlayers = rt.__test.getCpuPlayers();
    const winnerIndex = cpuPlayers.findIndex(cpu => cpu && cpu.difficulty === 'strong');
    assert.ok(winnerIndex >= 0);
    const winner = game.players[winnerIndex];
    for (const landmark of rt.enabledLandmarks) winner.landmarks[landmark] = true;
    rt.render();

    const lifecycleCalls = rt.__test.fetchCalls.filter(call => call.url === '/api/game-lifecycle');
    assert.strictEqual(lifecycleCalls.length, 2);
    const startPayload = JSON.parse(lifecycleCalls[0].options.body);
    const finishPayload = JSON.parse(lifecycleCalls[1].options.body);
    assert.strictEqual(startPayload.event, 'play-start');
    assert.strictEqual(startPayload.mode, 'local');
    assert.strictEqual(startPayload.playerCount, 4);
    assert.strictEqual(startPayload.cpuCount, 3);
    assert.strictEqual(finishPayload.event, 'play-finish');
    assert.strictEqual(finishPayload.turn, 14);
    assert.strictEqual(finishPayload.winnerKind, 'cpu');
    assert.strictEqual(finishPayload.winnerCpuDifficulty, 'strong');
    assert.ok(!JSON.stringify(finishPayload).includes('Alice'));
    assert.ok(!JSON.stringify(finishPayload).includes('CPU Secret'));
    assert.ok(!JSON.stringify(finishPayload).includes('ROOM'));
});

runTest('integration: lifecycle通知は旧localStorage key falseもopt-outとして扱う', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
    rt.localStorage.setItem('machikoroLifecycleNotificationsEnabled', '0');
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'strong' },
    ]);

    assert.strictEqual(rt.window.__machikoroLifecycleNotifyState().enabled, false);
    rt.startGame();

    assert.strictEqual(rt.__test.fetchCalls.some(call => call.url === '/api/game-lifecycle'), false);
});

runTest('integration: lifecycle開始通知は同一sessionとreload連打を抑止する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'strong' },
    ]);
    rt.notifyGameLifecycleStart();

    const lifecycleCalls = rt.__test.fetchCalls.filter(call => call.url === '/api/game-lifecycle');
    assert.strictEqual(lifecycleCalls.length, 1);
    assert.strictEqual(JSON.parse(lifecycleCalls[0].options.body).event, 'play-start');
});

runTest('integration: client側debug error reportを手動送信できる', () => {
    const rt = loadIntegrationRuntime();
    assert.strictEqual(typeof rt.window.__machikoroSendTestErrorReport, 'function');

    const sent = rt.window.__machikoroSendTestErrorReport('debug ping');

    assert.strictEqual(sent, true);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.strictEqual(report.source, 'debug-client-test');
    assert.strictEqual(report.message, 'debug ping');
    const checkpoint = rt.window.__machikoroClientCheckpoints.find(entry => entry.event === 'client-error-fetch-start');
    assert.ok(checkpoint);
});
