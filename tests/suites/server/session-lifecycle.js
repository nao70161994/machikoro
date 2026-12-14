require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    isActiveRoomSocket,
    roomHostChangedPayload,
    emitRoomHostChanged,
    resolveRejoinPlayer,
    handleSocketDisconnect,
    getRemainingConnectedPlayers,
    validateGameAction,
    originalPlayerIndexForGamePosition,
    canSocketSubmitCurrentAction,
    removeWaitingRoomSocket,
    handleStartedRoomSocketDisconnect,
    __rooms,
} = require('../../../server');
const { runTest, makeRoom } = require('../../helpers/server-runtime');

runTest('isActiveRoomSocket は再接続後の古いsocketを拒否する', () => {
    const room = {
        players: [{ id: 'new-socket', index: 0, name: 'Alice' }],
    };
    assert.strictEqual(isActiveRoomSocket(room, { id: 'new-socket', playerIndex: 0 }), true);
    assert.strictEqual(isActiveRoomSocket(room, { id: 'old-socket', playerIndex: 0 }), false);
});

runTest('canSocketSubmitCurrentAction は playerOrder と CPUホスト代理を判定する', () => {
    const room = {
        hostPlayerIndex: 2,
        gameStartPayload: { playerOrder: [3, 2, 4, 0, 1] },
    };
    const humanTurnGame = { currentPlayerIndex: 1 };
    assert.strictEqual(originalPlayerIndexForGamePosition(room, 1), 2);
    assert.strictEqual(canSocketSubmitCurrentAction(room, { playerIndex: 2 }, humanTurnGame, []), true);
    assert.strictEqual(canSocketSubmitCurrentAction(room, { playerIndex: 1 }, humanTurnGame, []), false);

    const cpuTurnGame = { currentPlayerIndex: 0 };
    const cpuPlayers = [{ difficulty: 'normal' }];
    assert.strictEqual(canSocketSubmitCurrentAction(room, { playerIndex: 2 }, cpuTurnGame, cpuPlayers), true);
    assert.strictEqual(canSocketSubmitCurrentAction(room, { playerIndex: 3 }, cpuTurnGame, cpuPlayers), false);
});

runTest('validateGameAction はCPUターン中にホストのアクションを許可し非ホストを拒否する', () => {
    const room = makeRoom();
    // p0のターン（CPUに設定）
    room.playerSettings = [{ type: 'cpu', difficulty: 'normal' }, { type: 'human' }];
    room.gameStartPayload.playerSettings = room.playerSettings;
    room.hostPlayerIndex = 1; // p1がホスト

    // ホスト(p1)はp0のCPUターンを代理できる
    const allow = validateGameAction(room, { playerIndex: 1 }, 'rollDice', { forceDice: 3, tunaDice: [1, 1] });
    assert.strictEqual(allow.ok, true);

    // 非ホスト(p0自身)はCPUターンを操作できない
    const deny = validateGameAction(room, { playerIndex: 0 }, 'rollDice', { forceDice: 3, tunaDice: [1, 1] });
    assert.strictEqual(deny.ok, false);
});

runTest('validateGameAction は5人CPUターンをplayerOrder越しにホストだけ許可する', () => {
    const room = {
        hostPlayerIndex: 2,
        started: true,
        playerSettings: [
            { type: 'cpu', difficulty: 'normal' },
            { type: 'cpu', difficulty: 'strong' },
            { type: 'human', difficulty: 'normal' },
            { type: 'cpu', difficulty: 'expert' },
            { type: 'human', difficulty: 'normal' },
        ],
        gameStartPayload: {
            playerNames: ['CPU1（普）', 'CPU2（強）', 'Host', 'CPU3（最強）', 'Guest'],
            playerSettings: [
                { type: 'cpu', difficulty: 'normal' },
                { type: 'cpu', difficulty: 'strong' },
                { type: 'human', difficulty: 'normal' },
                { type: 'cpu', difficulty: 'expert' },
                { type: 'human', difficulty: 'normal' },
            ],
            cpuSpeed: 1500,
            playerOrder: [3, 2, 4, 0, 1],
            enabledCards: ['麦畑'],
            enabledLandmarks: ['駅'],
        },
        actionLog: [],
        lastUndoState: null,
    };

    const allowHost = validateGameAction(room, { playerIndex: 2 }, 'rollDice', { forceDice: 3, tunaDice: [1, 1] });
    assert.strictEqual(allowHost.ok, true);

    const denyGuest = validateGameAction(room, { playerIndex: 4 }, 'rollDice', { forceDice: 3, tunaDice: [1, 1] });
    assert.strictEqual(denyGuest.ok, false);
});

runTest('resolveRejoinPlayer は復元済みルームでも正しいトークン一致時のみ既存プレイヤーを再利用する', () => {
    const room = {
        restored: true,
        players: [{ id: null, index: 0, name: 'Alice', reconnectTokenHash: 'token-hash' }],
        gameStartPayload: { playerNames: ['Alice', 'Bob'], reconnectTokenHashes: ['token-hash', 'other-hash'] },
    };

    const originalCreateHash = require('crypto').createHash;
    require('crypto').createHash = () => ({ update: () => ({ digest: () => 'token-hash' }) });
    try {
        const player = resolveRejoinPlayer(room, 0, 'Alice', 'valid-token', 'socket-1');
        assert.ok(player);
        assert.strictEqual(room.players.length, 1);
        assert.strictEqual(room.players[0].id, 'socket-1');
    } finally {
        require('crypto').createHash = originalCreateHash;
    }
});

runTest('resolveRejoinPlayer は復元済みルームでトークン不一致なら未登録プレイヤーを追加しない', () => {
    const room = {
        restored: true,
        players: [{ id: null, index: 0, name: 'Alice', reconnectTokenHash: 'token-hash' }],
        gameStartPayload: { playerNames: ['Alice', 'Bob'], reconnectTokenHashes: ['token-hash', 'bob-hash'] },
    };

    const player = resolveRejoinPlayer(room, 1, 'Bob', 'invalid-token', 'socket-2');
    assert.strictEqual(player, null);
    assert.strictEqual(room.players.length, 1);
});

runTest('roomHostChanged helper は hostChanged payload を一箇所で組み立てる', () => {
    const room = { hostPlayerIndex: 2, hostEpoch: 5 };
    assert.deepStrictEqual(roomHostChangedPayload(room), {
        newHostPlayerIndex: 2,
        hostEpoch: 5,
    });

    const emitted = [];
    const fakeIo = {
        to(roomId) {
            return {
                emit(event, payload) { emitted.push({ roomId, event, payload }); },
            };
        },
    };
    emitRoomHostChanged('ROOM01', room, fakeIo);
    assert.deepStrictEqual(emitted, [{
        roomId: 'ROOM01',
        event: 'hostChanged',
        payload: { newHostPlayerIndex: 2, hostEpoch: 5 },
    }]);
});

runTest('getRemainingConnectedPlayers は切断済み・幽霊プレイヤーをホスト候補から除外する', () => {
    const room = {
        players: [
            { id: null, index: 0, name: 'Host' },
            { id: 'socket-stale', index: 1, name: 'Ghost' },
            { id: 'socket-live', index: 2, name: 'Live' },
        ],
    };
    const sockets = new Map([
        ['socket-live', {}],
    ]);

    const remaining = getRemainingConnectedPlayers(room, sockets, 'socket-host');
    assert.deepStrictEqual(remaining.map(p => p.index), [2]);
});

runTest('disconnect lifecycle helpers は待機room削除と開始済みhost移譲を分離する', () => {
    const waitingRoomId = 'WAIT_HELPER';
    __rooms[waitingRoomId] = {
        started: false,
        playerSettings: [{ type: 'human' }],
        players: [{ id: 'socket-wait', index: 0, name: 'Alice' }],
    };
    const waitingIo = { to() { return { emit() {} }; } };
    const waitingResult = removeWaitingRoomSocket(waitingIo, waitingRoomId, __rooms[waitingRoomId], { id: 'socket-wait' });
    assert.deepStrictEqual(waitingResult, { removedRoom: true });
    assert.strictEqual(__rooms[waitingRoomId], undefined);

    const emitted = [];
    const room = {
        started: true,
        hostPlayerIndex: 0,
        hostEpoch: 1,
        players: [
            { id: 'socket-host', index: 0, name: 'Host' },
            { id: 'socket-next', index: 1, name: 'Next' },
        ],
    };
    const io = {
        sockets: { sockets: new Map([['socket-next', {}]]) },
        to(roomId) {
            return {
                emit(name, payload) { emitted.push({ roomId, name, payload }); },
            };
        },
    };

    const result = handleStartedRoomSocketDisconnect(io, 'STARTED_HELPER', room, { id: 'socket-host', playerIndex: 0 });

    assert.deepStrictEqual(result, { ignored: false, hostChanged: true, playerIndex: 0 });
    assert.strictEqual(room.players[0].id, null);
    assert.strictEqual(room.hostPlayerIndex, 1);
    assert.strictEqual(room.hostEpoch, 2);
    assert.deepStrictEqual(emitted, [
        { roomId: 'STARTED_HELPER', name: 'playerDisconnected', payload: { playerIndex: 0, playerName: 'Host' } },
        { roomId: 'STARTED_HELPER', name: 'hostChanged', payload: { newHostPlayerIndex: 1, hostEpoch: 2 } },
    ]);
});

runTest('handleSocketDisconnect は古いsocketの遅延disconnectで再接続済みplayerを消さない', () => {
    __rooms.RACE01 = {
        started: true,
        hostPlayerIndex: 0,
        players: [
            { id: 'socket-new', index: 0, name: 'Alice' },
            { id: 'socket-bob', index: 1, name: 'Bob' },
        ],
    };
    const emitted = [];
    const io = {
        sockets: { sockets: new Map([['socket-new', {}], ['socket-bob', {}]]) },
        to(roomId) {
            return {
                emit(name, payload) {
                    emitted.push({ roomId, name, payload });
                },
            };
        },
    };
    try {
        handleSocketDisconnect(io, { id: 'socket-old', roomId: 'RACE01', playerIndex: 0 });

        assert.strictEqual(__rooms.RACE01.players[0].id, 'socket-new');
        assert.strictEqual(__rooms.RACE01.hostPlayerIndex, 0);
        assert.deepStrictEqual(emitted, []);
    } finally {
        delete __rooms.RACE01;
    }
});
