'use strict';

const assert = require('assert');
const {
    ONLINE_REMATCH_TIMEOUT_MS,
    createOnlineRematchRuntime,
} = require('../server/onlineRematchRuntime');
const { runTest } = require('./helpers/test-utils');

function createHarness(options = {}) {
    const broadcasts = [];
    const appErrors = [];
    const timers = [];
    const sockets = new Map();
    const room = {
        roomId: 'ABC123',
        started: true,
        gameGeneration: 0,
        hostEpoch: 7,
        actionSeq: 42,
        acceptedClientActions: { old: {} },
        players: [
            { id: 's0', index: 0, reconnectToken: 'old-token-0' },
            { id: 's1', index: 1, reconnectToken: 'old-token-1' },
        ],
        canonicalMirror: { game: { checkWinner: () => ({ name: 'Alice' }) } },
    };
    const rooms = { ABC123: room };
    const io = {
        sockets: { sockets },
        to(roomId) {
            return { emit: (event, payload) => broadcasts.push({ roomId, event, payload }) };
        },
    };
    let tokenNumber = 0;
    const runtime = createOnlineRematchRuntime({
        rooms,
        io,
        emitAppError: (_socket, message) => appErrors.push(message),
        requirePlainSocketPayload: (_socket, payload) => !!payload &&
            typeof payload === 'object' && !Array.isArray(payload),
        isActiveRoomSocket: (targetRoom, socket) => targetRoom.players.some(player =>
            player.id === socket.id && player.index === socket.playerIndex),
        generateReconnectToken: () => `token-${++tokenNumber}`,
        hashReconnectToken: token => `hash:${token}`,
        buildGameStartPayload: options.buildGameStartPayload || ((_io, targetRoom) => ({
            playerNames: ['Alice', 'Bob'],
            gameGeneration: targetRoom.gameGeneration,
            hostEpoch: targetRoom.hostEpoch,
            actionSeq: targetRoom.actionSeq,
        })),
        markRoomGameStarted: options.markRoomGameStarted || ((targetRoom, payload, startedAt) => {
            targetRoom.started = true;
            targetRoom.gameStartPayload = payload;
            targetRoom.startedAt = startedAt;
            targetRoom.actionLog = [];
            targetRoom.fullActionLog = [];
            targetRoom.stateSnapshot = null;
            targetRoom.lastUndoState = null;
        }),
        now: () => 1234,
        setTimeoutFn(fn, ms) {
            const timer = { fn, ms, cleared: false, unref() {} };
            timers.push(timer);
            return timer;
        },
        clearTimeoutFn(timer) { if (timer) timer.cleared = true; },
        persistRoomCanonicalState: (...args) => {
            if (typeof options.persistRoomCanonicalState === 'function') {
                options.persistRoomCanonicalState(...args);
            }
        },
    });
    function socket(id, playerIndex) {
        const handlers = {};
        const privateEvents = [];
        const target = {
            id,
            roomId: 'ABC123',
            playerIndex,
            on: (event, handler) => { handlers[event] = handler; },
            emit: (event, payload) => privateEvents.push({ event, payload }),
        };
        sockets.set(id, target);
        return { target, handlers, privateEvents };
    }
    return { appErrors, broadcasts, room, runtime, socket, timers };
}

function reply(harness, approved = true) {
    const { proposalId } = harness.broadcasts.at(-1).payload;
    assert.strictEqual(typeof proposalId, 'string');
    return { approved, proposalId };
}

const previousRestore = {
    restored: true, provisionalRestore: true, hostlessRestoreGeneration: 3,
    hostlessRestoreCount: 2, hostlessRestoreCandidateCount: 2,
};

runTest('online rematchは全接続playerの明示同意後だけ世代とtokenを更新して新規開始する', () => {
    const h = createHarness();
    Object.assign(h.room, previousRestore);
    const first = h.socket('s0', 0);
    const second = h.socket('s1', 1);
    h.runtime.registerSocket(first.target);
    h.runtime.registerSocket(second.target);

    assert.strictEqual(first.handlers.requestOnlineRematch({ approved: true }), true);
    assert.strictEqual(h.room.gameGeneration, 0);
    assert.deepStrictEqual(h.broadcasts.at(-1).payload, { state: 'voting', proposalId: reply(h).proposalId, votes: 1, required: 2 });

    assert.strictEqual(second.handlers.requestOnlineRematch(reply(h)), true);
    assert.strictEqual(h.room.gameGeneration, 1);
    assert.strictEqual(h.room.hostEpoch, 0);
    assert.strictEqual(h.room.restored, false);
    assert.strictEqual(h.room.provisionalRestore, false);
    assert.strictEqual(h.room.hostlessRestoreGeneration, 0);
    assert.strictEqual(h.room.hostlessRestoreCount, 0);
    assert.strictEqual(h.room.hostlessRestoreCandidateCount, 0);
    assert.strictEqual(h.room.actionSeq, 0);
    assert.deepStrictEqual(h.room.acceptedClientActions, {});
    assert.deepStrictEqual(h.room.actionLog, []);
    assert.strictEqual(h.room.stateSnapshot, null);
    assert.strictEqual(first.privateEvents[0].event, 'onlineRematchIdentity');
    assert.strictEqual(first.privateEvents[0].payload.reconnectToken, 'token-1');
    assert.strictEqual(second.privateEvents[0].payload.reconnectToken, 'token-2');
    assert.strictEqual(h.room.players[0].previousReconnectTokenHash, 'hash:old-token-0');
    assert.strictEqual(h.room.players[0].previousReconnectTokenGeneration, 0);
    assert.strictEqual(h.broadcasts.at(-1).event, 'gameStart');
    assert.strictEqual(h.broadcasts.at(-1).payload.gameGeneration, 1);
    assert.strictEqual(h.broadcasts.at(-1).payload.hostEpoch, 0);
    assert.strictEqual(h.broadcasts.at(-1).payload.actionSeq, 0);
    assert.strictEqual(h.timers[0].cleared, true);
});

runTest('online rematchは公式オプション市場を維持して新しい共有seedで開始する', () => {
    const h = createHarness({
        buildGameStartPayload: (_io, room) => ({
            playerNames: ['Alice', 'Bob'],
            gameGeneration: room.gameGeneration,
            hostEpoch: room.hostEpoch,
            actionSeq: room.actionSeq,
            marketRule: room.marketRule,
            marketSeed: 1000 + room.gameGeneration,
        }),
    });
    h.room.marketRule = 'ten-type';
    const first = h.socket('s0', 0);
    const second = h.socket('s1', 1);
    h.runtime.registerSocket(first.target);
    h.runtime.registerSocket(second.target);

    first.handlers.requestOnlineRematch({ approved: true });
    second.handlers.requestOnlineRematch(reply(h));

    assert.strictEqual(h.room.marketRule, 'ten-type');
    assert.strictEqual(h.room.gameStartPayload.marketRule, 'ten-type');
    assert.strictEqual(h.room.gameStartPayload.marketSeed, 1001);
    assert.strictEqual(h.broadcasts.at(-1).payload.marketSeed, 1001);
});

runTest('online rematchは開始commit前の失敗をrollbackし配送失敗後は新世代を維持する', () => {
    const buildFailed = createHarness({ buildGameStartPayload: () => null });
    const first = buildFailed.socket('s0', 0);
    const second = buildFailed.socket('s1', 1);
    const oldAccepted = buildFailed.room.acceptedClientActions;
    const oldMirror = buildFailed.room.canonicalMirror;
    buildFailed.room.gameStartPayload = { old: true };
    buildFailed.room.actionLog = [{ seq: 42 }];
    buildFailed.room.stateSnapshot = { actionSeq: 40 };
    buildFailed.room.lastUndoState = { old: true };
    buildFailed.runtime.request(first.target, { approved: true });
    assert.strictEqual(buildFailed.runtime.request(second.target, reply(buildFailed)), false);
    assert.strictEqual(buildFailed.room.gameGeneration, 0);
    assert.strictEqual(buildFailed.room.hostEpoch, 7);
    assert.strictEqual(buildFailed.room.actionSeq, 42);
    assert.strictEqual(buildFailed.room.acceptedClientActions, oldAccepted);
    assert.strictEqual(buildFailed.room.canonicalMirror, oldMirror);
    assert.strictEqual('reconnectTokenHash' in buildFailed.room.players[0], false);
    assert.strictEqual('reconnectTokenHash' in buildFailed.room.players[1], false);
    assert.strictEqual('previousReconnectTokenHash' in buildFailed.room.players[0], false);
    assert.strictEqual('previousReconnectTokenGeneration' in buildFailed.room.players[0], false);

    const emitFailed = createHarness();
    const emitFirst = emitFailed.socket('s0', 0);
    const emitSecond = emitFailed.socket('s1', 1);
    const previousAccepted = emitFailed.room.acceptedClientActions;
    const previousMirror = emitFailed.room.canonicalMirror;
    emitFailed.room.gameStartPayload = { old: true };
    emitFailed.room.actionLog = [{ seq: 42 }];
    emitFailed.room.stateSnapshot = { actionSeq: 40 };
    emitFailed.room.lastUndoState = { old: true };
    emitSecond.target.emit = () => { throw new Error('emit failed'); };
    emitFailed.runtime.request(emitFirst.target, { approved: true });
    assert.strictEqual(emitFailed.runtime.request(emitSecond.target, reply(emitFailed)), true);
    assert.strictEqual(emitFailed.room.gameGeneration, 1);
    assert.strictEqual(emitFailed.room.hostEpoch, 0);
    assert.strictEqual(emitFailed.room.actionSeq, 0);
    assert.notStrictEqual(emitFailed.room.acceptedClientActions, previousAccepted);
    assert.strictEqual(emitFailed.room.canonicalMirror, previousMirror);
    assert.strictEqual(emitFailed.room.gameStartPayload.gameGeneration, 1);
    assert.deepStrictEqual(emitFailed.room.actionLog, []);
    assert.strictEqual(emitFailed.room.stateSnapshot, null);
    assert.strictEqual(emitFailed.room.lastUndoState, null);
    assert.strictEqual(emitFailed.room.players[0].previousReconnectTokenHash, 'hash:old-token-0');
    assert.strictEqual(emitFailed.room.players[1].previousReconnectTokenHash, 'hash:old-token-1');
});

runTest('online rematchは正本保存拒否で旧世代を保持し開始を配信しない', () => {
    const h = createHarness({ markRoomGameStarted: () => false });
    Object.assign(h.room, previousRestore);
    const first = h.socket('s0', 0);
    const second = h.socket('s1', 1);
    h.runtime.request(first.target, { approved: true });
    assert.strictEqual(h.runtime.request(second.target, reply(h)), false);
    assert.strictEqual(h.room.gameGeneration, 0);
    for (const [key, value] of Object.entries(previousRestore)) assert.strictEqual(h.room[key], value);
    assert.strictEqual(h.room.players[0].reconnectToken, 'old-token-0');
    assert.strictEqual(h.room.actionSeq, 42);
    assert.strictEqual(h.broadcasts.some(event => event.event === 'gameStart'), false);
    assert.deepStrictEqual(first.privateEvents.concat(second.privateEvents), []);
    assert.strictEqual(h.broadcasts.at(-1).payload.reason, 'start-failed');
});

runTest('online rematchは拒否・timeout・欠席をfail closedにする', () => {
    const rejected = createHarness();
    const first = rejected.socket('s0', 0);
    rejected.socket('s1', 1);
    assert.strictEqual(rejected.runtime.request(first.target, { approved: true }), true);
    assert.strictEqual(rejected.runtime.request(first.target, reply(rejected, false)), true);
    assert.deepStrictEqual(rejected.broadcasts.at(-1).payload, { state: 'cancelled', reason: 'rejected' });
    assert.strictEqual(rejected.room.gameGeneration, 0);

    const timedOut = createHarness();
    const voter = timedOut.socket('s0', 0);
    timedOut.socket('s1', 1);
    timedOut.runtime.request(voter.target, { approved: true });
    assert.strictEqual(timedOut.timers[0].ms, ONLINE_REMATCH_TIMEOUT_MS);
    timedOut.timers[0].fn();
    assert.deepStrictEqual(timedOut.broadcasts.at(-1).payload, { state: 'cancelled', reason: 'timeout' });

    const missing = createHarness();
    const active = missing.socket('s0', 0);
    missing.room.players[1].id = null;
    assert.strictEqual(missing.runtime.request(active.target, { approved: true }), false);
    assert.deepStrictEqual(missing.appErrors, ['REMATCH_PLAYERS_MISSING']);
});

runTest('online rematchは勝利前・不正vote・古いsocketを拒否する', () => {
    const h = createHarness();
    const first = h.socket('s0', 0);
    h.socket('s1', 1);
    h.room.canonicalMirror.game.checkWinner = () => null;
    assert.strictEqual(h.runtime.request(first.target, { approved: true }), false);
    h.room.canonicalMirror.game.checkWinner = () => ({ name: 'Alice' });
    assert.strictEqual(h.runtime.request(first.target, {}), false);
    first.target.id = 'stale';
    assert.strictEqual(h.runtime.request(first.target, { approved: true }), false);
    assert.deepStrictEqual(h.appErrors, [
        'REMATCH_UNAVAILABLE', 'REMATCH_INVALID_VOTE', 'REMATCH_UNAVAILABLE',
    ]);
});

if (process.exitCode) throw new Error('online rematch runtimeテストで失敗が発生しました');

runTest('正本の保存失敗で未確定の勝利から再戦に進めない', () => {
    const h = createHarness();
    h.room.canonicalStateUnavailable = true;
    assert.strictEqual(h.runtime.request(h.socket('s0', 0).target, { approved: true }), false);
    assert.deepStrictEqual(h.appErrors, ['REMATCH_UNAVAILABLE']);
    assert.strictEqual(h.timers.length, 0);
});

runTest('再提案には前回の同意・拒否・期限切れを適用せず、現行票だけを数える', () => {
    const h = createHarness();
    const first = h.socket('s0', 0);
    const second = h.socket('s1', 1);
    const propose = () => h.runtime.request(first.target, { approved: true });
    assert.strictEqual(propose(), true);
    const old = reply(h);
    assert.strictEqual(h.runtime.request(first.target, reply(h, false)), true);
    assert.strictEqual(h.runtime.request(second.target, old), false);
    assert.strictEqual(h.timers.length, 1);
    assert.strictEqual(propose(), true);
    const current = reply(h);
    assert.notStrictEqual(current.proposalId, old.proposalId);
    h.timers[0].fn();
    const status = h.broadcasts.at(-1).payload;
    assert.strictEqual(status.votes, 1);
    assert.strictEqual(h.runtime.request(second.target, { approved: true }), false);
    assert.strictEqual(h.appErrors.at(-1), 'REMATCH_INVALID_VOTE');
    for (const vote of [old, old, { ...old, approved: false }, { approved: true, proposalId: null }]) {
        assert.strictEqual(h.runtime.request(second.target, vote), false);
        assert.deepStrictEqual(second.privateEvents.at(-1), { event: 'onlineRematchStatus', payload: status });
        assert.strictEqual(h.room.gameGeneration, 0);
    }
    assert.strictEqual(h.runtime.request(first.target, current), true);
    assert.strictEqual(h.broadcasts.at(-1).payload.votes, 1);
    assert.strictEqual(h.runtime.request(second.target, current), true);
    assert.strictEqual(h.room.gameGeneration, 1);
});

runTest('再戦の個別応答は継続中の提案に受理された同意だけを返す', () => {
    const h = createHarness();
    const first = h.socket('s0', 0);
    const second = h.socket('s1', 1);
    h.runtime.registerSocket(first.target);
    h.runtime.registerSocket(second.target);
    const responses = [];
    const acknowledge = id => responses.push(id);
    first.handlers.requestOnlineRematch({ approved: true }, acknowledge);
    const current = reply(h);
    second.handlers.requestOnlineRematch({ approved: true, proposalId: 'expired' }, acknowledge);
    first.handlers.requestOnlineRematch(current, acknowledge);
    second.handlers.requestOnlineRematch(current, acknowledge);
    assert.deepStrictEqual(responses, [current.proposalId, null, current.proposalId, null]);
    assert.strictEqual(h.room.gameGeneration, 1);
});
