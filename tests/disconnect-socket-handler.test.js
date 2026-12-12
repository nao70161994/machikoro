'use strict';

const assert = require('assert');
const { createDisconnectSocketHandler } = require('../server/disconnectSocketHandler');
const { runTest } = require('./helpers/test-utils');

function createSubject(overrides = {}) {
    const rooms = {};
    const handlers = {};
    const calls = [];
    const emitted = [];
    const io = {
        sockets: { sockets: new Map() },
        to(roomId) {
            return {
                emit(event, payload) {
                    emitted.push({ roomId, event, payload });
                },
            };
        },
    };
    const dependencies = Object.assign({
        io,
        rooms,
        buildPlayerList(room) {
            calls.push('build-player-list');
            return room.players.map(player => player.name);
        },
        buildLobbyState(room) {
            return {
                hostPlayerIndex: room.hostPlayerIndex,
                participants: room.players.map(player => ({
                    index: player.index,
                    name: player.name,
                    connected: !!player.id,
                })),
            };
        },
        getRemainingConnectedPlayers(room) {
            calls.push('remaining');
            return room.players.filter(player => player.id);
        },
        setRoomHostPlayerIndex(room, playerIndex) {
            calls.push('set-host');
            room.hostPlayerIndex = playerIndex;
        },
        emitRoomHostChanged() {
            calls.push('emit-host');
        },
        persistRoomCanonicalState() {
            calls.push('persist');
        },
        disconnectHostlessRestore() {
            calls.push('hostless');
        },
        log() {
            calls.push('log');
        },
        logError() {
            calls.push('error');
        },
        now: () => 4321,
        waitingReservationTtlMs: 60000,
    }, overrides);
    const subject = createDisconnectSocketHandler(dependencies);
    const socket = {
        id: 'socket-1',
        on(event, handler) {
            handlers[event] = handler;
        },
    };
    return { subject, rooms, handlers, calls, emitted, io, socket };
}

runTest('明示退出は購読解除後に元の席でhost移譲を判定し最後の退出で部屋を削除する', () => {
    const { subject, io, rooms, calls } = createSubject();
    const room = rooms.ROOM1 = {
        started: false,
        hostPlayerIndex: 0,
        players: [{ id: 'host', index: 0, name: 'Alice' }, { id: 'guest', index: 1, name: 'Bob' }],
    };
    for (const [playerIndex, id] of ['host', 'guest'].entries()) {
        const socket = { id, roomId: 'ROOM1', playerIndex, leave: roomId => calls.push('leave-' + roomId) };
        subject.removeWaitingRoomSocket(io, 'ROOM1', room, socket);
        assert.strictEqual(socket.roomId, null);
        assert.strictEqual(socket.playerIndex, null);
        assert.strictEqual(room.hostPlayerIndex, 1);
    }
    assert.deepStrictEqual(calls, ['leave-ROOM1', 'remaining', 'set-host', 'emit-host', 'build-player-list', 'leave-ROOM1']);
    assert.strictEqual(rooms.ROOM1, undefined);
});

runTest('namespace disconnectでも待機室identityを予約しhostを移譲する', () => {
    const subject = createSubject();
    subject.rooms.ROOM1 = {
        started: false,
        hostPlayerIndex: 0,
        players: [{ id: 'socket-1', index: 0, name: 'Alice' }, { id: 'socket-2', index: 1, name: 'Bob' }],
    };
    subject.socket.roomId = 'ROOM1';
    subject.socket.playerIndex = 0;
    subject.subject.registerSocket(subject.socket);

    subject.handlers.disconnect('client namespace disconnect');

    assert.deepStrictEqual(subject.calls, ['hostless', 'remaining', 'set-host', 'emit-host', 'build-player-list', 'log']);
    assert.strictEqual(subject.rooms.ROOM1.hostPlayerIndex, 1);
    assert.deepStrictEqual(subject.rooms.ROOM1.players, [
        { id: null, index: 0, name: 'Alice', reservedUntil: 64321 },
        { id: 'socket-2', index: 1, name: 'Bob' },
    ]);
    assert.deepStrictEqual(subject.emitted, [{
        roomId: 'ROOM1',
        event: 'playerList',
        payload: ['Alice', 'Bob'],
    }]);
});

runTest('disconnect socket handlerはtransport切断した待機席を60秒予約しhostを移譲する', () => {
    const subject = createSubject();
    subject.io.sockets.sockets.set('socket-2', {});
    subject.rooms.ROOM1 = {
        started: false,
        hostPlayerIndex: 0,
        players: [
            { id: 'socket-1', index: 0, name: 'Alice' },
            { id: 'socket-2', index: 1, name: 'Bob' },
        ],
    };
    Object.assign(subject.socket, { roomId: 'ROOM1', playerIndex: 0 });
    subject.subject.registerSocket(subject.socket);

    subject.handlers.disconnect('transport close');

    assert.deepStrictEqual(subject.rooms.ROOM1.players[0], {
        id: null, index: 0, name: 'Alice', reservedUntil: 64321,
    });
    assert.strictEqual(subject.rooms.ROOM1.hostPlayerIndex, 1);
    assert.deepStrictEqual(subject.emitted.at(-1), {
        roomId: 'ROOM1', event: 'playerList', payload: ['Alice', 'Bob'],
    });
});

runTest('waiting reservation helperは期限境界で席を除去する', () => {
    const room = {
        started: false,
        players: [
            { id: null, index: 0, reservedUntil: 1000 },
            { id: null, index: 1, reservedUntil: 1001 },
            { id: 'live', index: 2 },
        ],
    };
    const removed = require('../server/disconnectSocketHandler')
        .pruneExpiredWaitingReservations(room, 1000);
    assert.deepStrictEqual(removed.map(player => player.index), [0]);
    assert.deepStrictEqual(room.players.map(player => player.index), [1, 2]);
});

runTest('disconnect socket handlerは開始済みhost切断時の通知と永続化順を維持する', () => {
    const subject = createSubject({
        getRemainingConnectedPlayers() {
            subject.calls.push('remaining');
            return [{ id: 'socket-2', index: 1, name: 'Bob' }];
        },
    });
    subject.rooms.ROOM1 = {
        started: true,
        hostPlayerIndex: 0,
        players: [
            { id: 'socket-1', index: 0, name: 'Alice' },
            { id: 'socket-2', index: 1, name: 'Bob' },
        ],
    };
    Object.assign(subject.socket, { roomId: 'ROOM1', playerIndex: 0 });
    subject.subject.registerSocket(subject.socket);

    subject.handlers.disconnect();

    assert.strictEqual(subject.rooms.ROOM1.players[0].id, null);
    assert.strictEqual(subject.rooms.ROOM1.lastTouchedAt, 4321);
    assert.strictEqual(subject.rooms.ROOM1.hostPlayerIndex, 1);
    assert.deepStrictEqual(subject.calls, [
        'hostless', 'remaining', 'set-host', 'persist', 'emit-host', 'log', 'log',
    ]);
    assert.deepStrictEqual(subject.emitted, [{
        roomId: 'ROOM1',
        event: 'playerDisconnected',
        payload: { playerIndex: 0, playerName: 'Alice' },
    }]);
});

runTest('disconnect socket handlerは開始済みroomの再接続TTLを最終切断から延長する', () => {
    const subject = createSubject();
    subject.rooms.ROOM1 = {
        started: true,
        lastTouchedAt: 1,
        hostPlayerIndex: 1,
        players: [{ id: 'socket-1', index: 0, name: 'Alice' }],
    };
    Object.assign(subject.socket, { roomId: 'ROOM1', playerIndex: 0 });

    subject.subject.handleSocketDisconnect(subject.io, subject.socket);

    assert.strictEqual(subject.rooms.ROOM1.lastTouchedAt, 4321);
    assert.strictEqual(subject.rooms.ROOM1.players[0].id, null);
});

runTest('disconnect socket handlerは古いsocketの遅延切断を無視する', () => {
    const subject = createSubject();
    subject.rooms.ROOM1 = {
        started: true,
        hostPlayerIndex: 0,
        players: [{ id: 'socket-new', index: 0, name: 'Alice' }],
    };
    Object.assign(subject.socket, { roomId: 'ROOM1', playerIndex: 0 });

    subject.subject.handleSocketDisconnect(subject.io, subject.socket);

    assert.strictEqual(subject.rooms.ROOM1.players[0].id, 'socket-new');
    assert.deepStrictEqual(subject.calls, []);
    assert.deepStrictEqual(subject.emitted, []);
});

runTest('正本の遮断中はホスト切断を記録しても移譲と上書きを行わない', () => {
    const { subject, io, calls, emitted } = createSubject();
    const room = { started: true, canonicalStateUnavailable: true, hostPlayerIndex: 0,
        players: [{ id: 'host', index: 0 }, { id: 'guest', index: 1 }] };
    subject.handleStartedRoomSocketDisconnect(io, 'ROOM1', room, { id: 'host', playerIndex: 0 });
    assert.strictEqual(room.players[0].id, null);
    assert.strictEqual(room.hostPlayerIndex, 0);
    assert.deepStrictEqual(calls, []);
    assert.deepStrictEqual(emitted.map(item => item.event), ['playerDisconnected']);
});
