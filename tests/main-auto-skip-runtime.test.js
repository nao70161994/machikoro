'use strict';

const assert = require('assert');
const AutoSkipPolicy = require('../js/autoSkipPolicy');
const MainAutoSkipRuntime = require('../js/mainAutoSkipRuntime');
const { runTest } = require('./helpers/test-utils');

function createHarness(overrides = {}) {
    const events = [];
    const timers = [];
    const game = {
        builtThisTurn: false,
        currentPlayerIndex: 0,
        pendingRenovation: 0,
        phase: 'build',
        checkWinner() {
            events.push('checkWinner');
            return false;
        },
        currentPlayer() {
            events.push('currentPlayer');
            return { coins: 0, landmarks: {}, countCardIncludingDormant: () => 0 };
        },
        nextTurn() {
            events.push('nextTurn');
            this.currentPlayerIndex++;
        },
    };
    const dependencies = {
        canRunLocalHumanAction(playerIndex) {
            events.push(`canRun:${playerIndex}`);
            return true;
        },
        cards: [],
        clearTimeout(timer) { events.push(`clearTimeout:${timer}`); },
        gamePhases: { BUILD: 'build' },
        getEnabledLandmarks() {
            events.push('getEnabledLandmarks');
            return new Set();
        },
        getGameState() {
            events.push('getGameState');
            return { game, cpuPlayers: [null, null] };
        },
        getOnlineState() {
            events.push('getOnlineState');
            return { isOnlineGame: false, myPlayerIndex: 0 };
        },
        getStockCount: () => 0,
        landmarkNames: { YAKUSHO: '役所' },
        player: { landmarkCost: () => 0 },
        policy: AutoSkipPolicy,
        runAction(action, data, fallback) {
            events.push(`runAction:${action}:${JSON.stringify(data)}`);
            fallback();
        },
        setTimeout(callback, delay) {
            events.push(`setTimeout:${delay}`);
            timers.push(callback);
            return 41;
        },
        shopStock: {},
        ...overrides,
    };
    return { events, game, runtime: MainAutoSkipRuntime.createRuntime(dependencies), timers };
}

runTest('main auto skip runtimeは実行時snapshot後に可否確認・action・fallbackを順序実行する', () => {
    const harness = createHarness();

    assert.strictEqual(harness.runtime.check(), true);
    assert.strictEqual(harness.runtime.controller.snapshot().pending, true);
    assert.deepStrictEqual(harness.events, [
        'getGameState',
        'checkWinner',
        'getOnlineState',
        'currentPlayer',
        'getEnabledLandmarks',
        'setTimeout:1500',
    ]);

    harness.timers[0]();

    assert.strictEqual(harness.runtime.controller.snapshot().pending, false);
    assert.deepStrictEqual(harness.events.slice(-4), [
        'getGameState',
        'canRun:0',
        'runAction:nextTurn:{}',
        'nextTurn',
    ]);
    assert.strictEqual(harness.game.currentPlayerIndex, 1);
});

runTest('main auto skip runtimeは予約時のplayerが実行時に無効ならactionを送らない', () => {
    const harness = createHarness({ canRunLocalHumanAction: () => false });

    harness.runtime.check();
    harness.timers[0]();

    assert.ok(!harness.events.some(event => event.startsWith('runAction:')));
    assert.strictEqual(harness.runtime.controller.snapshot().pending, false);
});

runTest('main auto skip runtimeのcancelはtimer解除後にpendingを解放する', () => {
    const harness = createHarness();
    harness.runtime.check();

    harness.runtime.cancel();

    assert.strictEqual(harness.events.at(-1), 'clearTimeout:41');
    assert.strictEqual(harness.runtime.controller.snapshot().pending, false);
});

runTest('見送り確認を開いた手番はキャンセル後の再描画でも自動終了しない', () => {
    const h = createHarness();
    h.game.turnCount = 3;
    assert.strictEqual(h.runtime.check(), true);
    h.runtime.holdForTurn();
    assert.strictEqual(h.runtime.controller.isPending(), false);
    h.timers[0]();
    assert.strictEqual(h.game.currentPlayerIndex, 0);
    assert.strictEqual(h.runtime.check(), false);
    h.game.turnCount += 1;
    assert.strictEqual(h.runtime.check(), true);
    h.timers[1]();
    assert.strictEqual(h.game.currentPlayerIndex, 1);
});

runTest('同じ席の次手番へ古い自動終了を適用しない', () => {
    const h = createHarness();
    h.game.turnCount = 2;
    h.runtime.check();
    h.game.turnCount = 4;
    h.timers[0]();
    assert.strictEqual(h.game.currentPlayerIndex, 0);
    assert.strictEqual(h.runtime.controller.isPending(), false);
});

runTest('遊園地で席と手番番号が変わらない再手番にも自動終了を戻す', () => {
    const h = createHarness();
    h.game.turnCount = 3;
    h.runtime.check();
    h.runtime.holdForTurn();
    assert.strictEqual(h.runtime.check(), false);
    h.game.phase = 'roll';
    assert.strictEqual(h.runtime.check(), false);
    h.game.phase = 'build';
    assert.strictEqual(h.runtime.check(), true);
    h.timers[1]();
    assert.strictEqual(h.game.currentPlayerIndex, 1);
});
