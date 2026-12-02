'use strict';

const assert = require('assert');
const makeGameStartCoordinator = require('../server/gameStartCoordinator');
const { runTest } = require('./helpers/test-utils');

runTest('game start coordinatorはready roomを初期化してemit後にlogする', () => {
    const calls = [];
    const room = { started: false, players: [{ id: 'a', ready: true }, { id: 'b', ready: true }] };
    const payload = { playerNames: ['Alice', 'Bob'] };
    const { checkGameStart } = makeGameStartCoordinator({
        rooms: { ROOM01: room },
        countRoomHumanSlots(candidate) { calls.push(['count', candidate]); return 2; },
        isSocketConnected() { return true; },
        buildGameStartPayload(io, candidate) { calls.push(['build', io, candidate]); return payload; },
        markRoomGameStarted(candidate, value) { calls.push(['mark', candidate, value]); candidate.started = true; },
        logGameStarted(roomId, value) { calls.push(['log', roomId, value]); },
    });
    const io = {
        to(roomId) {
            calls.push(['to', roomId]);
            return { emit(event, value) { calls.push(['emit', event, value]); } };
        },
    };

    assert.strictEqual(checkGameStart(io, 'ROOM01'), undefined);
    assert.deepStrictEqual(calls.map(call => call[0]), ['count', 'build', 'mark', 'to', 'emit', 'log']);
    assert.deepStrictEqual(calls[4], ['emit', 'gameStart', payload]);
    assert.deepStrictEqual(calls[5], ['log', 'ROOM01', payload]);
});

runTest('game start coordinatorはmissing、started、not-ready、payload拒否でeffectsを止める', () => {
    const calls = [];
    const rooms = {
        STARTED: { started: true, players: [{ id: 'a' }, { id: 'b' }] },
        WAITING: { started: false, players: [{}] },
        REJECTED: { started: false, players: [
            { id: 'a', ready: true }, { id: 'b', ready: true },
        ] },
    };
    const { checkGameStart } = makeGameStartCoordinator({
        rooms,
        countRoomHumanSlots() { calls.push('count'); return 2; },
        isSocketConnected() { return true; },
        buildGameStartPayload() { calls.push('build'); return null; },
        markRoomGameStarted() { calls.push('mark'); },
        logGameStarted() { calls.push('log'); },
    });
    const io = { to() { calls.push('to'); return { emit() { calls.push('emit'); } }; } };

    checkGameStart(io, 'MISSING');
    checkGameStart(io, 'STARTED');
    checkGameStart(io, 'WAITING');
    checkGameStart(io, 'REJECTED');
    assert.deepStrictEqual(calls, ['count', 'count', 'build']);
});

runTest('game start coordinatorは不正な依存をeffects前に拒否する', () => {
    assert.throws(() => makeGameStartCoordinator({}), /rooms must be an object/);
    assert.throws(() => makeGameStartCoordinator({ rooms: {} }), /countRoomHumanSlots must be a function/);
});

runTest('game start coordinatorはsocket mapにない待機者がいても開始しない', () => {
    const calls = [];
    const room = { started: false, players: [
        { id: 'a', ready: true }, { id: 'b', ready: true },
    ] };
    const { checkGameStart } = makeGameStartCoordinator({
        rooms: { ROOM01: room },
        countRoomHumanSlots: () => 2,
        isSocketConnected(io, socketId) {
            calls.push(['connected?', socketId]);
            return io.sockets.sockets.has(socketId);
        },
        buildGameStartPayload() { calls.push(['build']); return {}; },
        markRoomGameStarted() { calls.push(['mark']); },
        logGameStarted() { calls.push(['log']); },
    });
    const io = {
        sockets: { sockets: new Map([['a', { connected: true }]]) },
        to() { calls.push(['to']); return { emit() { calls.push(['emit']); } }; },
    };

    checkGameStart(io, 'ROOM01');
    assert.deepStrictEqual(calls, [['connected?', 'a'], ['connected?', 'b']]);
    assert.strictEqual(room.started, false);
});

runTest('game start coordinatorは保存失敗を通知し同じ部屋の開始を再試行できる', () => {
    const makeGameStartLifecycle = require('../server/gameStartLifecycle');
    const roomId = 'ROOM01';
    const room = { roomId, started: false, players: [{ id: 'a', ready: true }, { id: 'b', ready: true }] };
    const payload = { playerNames: ['Alice', 'Bob'] };
    const emitted = [];
    let rejectWrite = true;
    const { markRoomGameStarted } = makeGameStartLifecycle({
        resetRoomCanonicalMirror() {},
        persistRoomCanonicalState() {
            return rejectWrite ? { errorCode: 'CANONICAL_STATE_UNAVAILABLE' } : { ok: true };
        },
    });
    const { checkGameStart } = makeGameStartCoordinator({
        rooms: { [roomId]: room },
        countRoomHumanSlots: () => 2,
        isSocketConnected: () => true,
        buildGameStartPayload: () => payload,
        markRoomGameStarted,
        logGameStarted() {},
    });
    const io = { to: () => ({ emit: (...args) => emitted.push(args) }) };
    checkGameStart(io, roomId);
    assert.strictEqual(room.started, false);
    assert.deepStrictEqual(emitted, [['appError', 'CANONICAL_STATE_UNAVAILABLE']]);
    rejectWrite = false;
    checkGameStart(io, roomId);
    assert.strictEqual(room.started, true);
    assert.deepStrictEqual(emitted[1], ['gameStart', payload]);
});
