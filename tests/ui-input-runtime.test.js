'use strict';

const assert = require('assert');
const UiInputRuntime = require('../js/uiInputRuntime');
const policy = require('../js/uiInputPolicy');
const { runTest } = require('./helpers/test-utils');

function createHarness() {
    const reads = { game: 0, online: 0, flight: 0, reconnect: 0, actions: 0 };
    const gameState = {
        game: {
            currentPlayerIndex: 1,
            allowedActions() {
                reads.actions++;
                return new Set(['rollDice']);
            },
        },
        cpuPlayers: [null, null],
    };
    const onlineState = {
        isOnlineGame: true, socket: { connected: true }, myPlayerIndex: 1,
        isReplaying: false, isReconnectingOnline: false, inFlight: false,
    };
    const runtime = UiInputRuntime.create({
        policy,
        getGameState() { reads.game++; return gameState; },
        getOnlineState() { reads.online++; return onlineState; },
        isActionInFlight() { reads.flight++; return onlineState.inFlight; },
        isReconnecting(online) { reads.reconnect++; return online.isReconnectingOnline; },
        allowedActionsFor: game => new Set(game.fallback),
    });
    return { runtime, reads, gameState, onlineState };
}

runTest('操作判定は同じ描画内で状態と許可操作を共有し、次の判定で最新の手番を読む', () => {
    const { runtime, reads, gameState, onlineState } = createHarness();
    const input = runtime.snapshot();
    assert.strictEqual(input.isHumanTurn, true);
    assert.strictEqual(input.focusEligible, true);
    assert.strictEqual(input.canShow('rollDice'), true);
    assert.strictEqual(input.canShow('nextTurn'), false);
    assert.strictEqual(input.allowedActions(), input.allowedActions());
    assert.deepStrictEqual(reads, { game: 1, online: 1, flight: 1, reconnect: 1, actions: 1 });
    gameState.game.currentPlayerIndex = 0;
    assert.strictEqual(runtime.snapshot().canShow('rollDice'), false);
    assert.strictEqual(reads.actions, 1);
    onlineState.myPlayerIndex = 0;
    const supplied = runtime.snapshot(gameState, onlineState);
    assert.strictEqual(supplied.canShow('rollDice'), true);
    assert.deepStrictEqual(reads, { game: 2, online: 2, flight: 3, reconnect: 3, actions: 2 });
});

runTest('通信待ちで操作とフォーカスを止めても本人の出目は読み上げる', () => {
    for (const state of [
        { inFlight: true }, { isReconnectingOnline: true }, { socket: null }, { socket: { connected: false } },
    ]) {
        const { runtime, reads, onlineState } = createHarness();
        Object.assign(onlineState, state);
        const input = runtime.snapshot();
        assert.strictEqual(input.inputBlocked, true);
        assert.strictEqual(input.focusEligible, false);
        assert.strictEqual(input.canShow('rollDice'), false);
        assert.strictEqual(runtime.canAnnounceDice(), true);
        assert.strictEqual(reads.actions, 0);
        assert.strictEqual(reads.reconnect, 1);
        assert.strictEqual(reads.flight, 1);
    }
});

runTest('リプレイ・CPU・他席・対局なしでは操作へフォーカスせず出目を読み上げない', () => {
    const { runtime, gameState, onlineState } = createHarness();
    function assertSilent() {
        assert.strictEqual(runtime.snapshot().focusEligible, false);
        assert.strictEqual(runtime.canAnnounceDice(), false);
    }
    onlineState.isReplaying = true;
    assertSilent();
    onlineState.isReplaying = false;
    onlineState.myPlayerIndex = 0;
    assertSilent();
    onlineState.isOnlineGame = false;
    onlineState.socket = null;
    assert.strictEqual(runtime.snapshot().focusEligible, true);
    assert.strictEqual(runtime.canAnnounceDice(), true);
    gameState.cpuPlayers[1] = {};
    assertSilent();
    gameState.game = null;
    assertSilent();
});

runTest('許可操作は対局側を優先し、旧形式は代替判定、例外時は操作を許可しない', () => {
    const { runtime, gameState } = createHarness();
    gameState.game.fallback = ['nextTurn'];
    assert.strictEqual(runtime.snapshot().canShow('nextTurn'), false);
    delete gameState.game.allowedActions;
    assert.strictEqual(runtime.snapshot().canShow('nextTurn'), true);
    gameState.game.allowedActions = () => { throw new Error('invalid state'); };
    assert.strictEqual(runtime.snapshot().canShow('nextTurn'), false);
    assert.deepStrictEqual(runtime.allowedActions(null), new Set());
});
