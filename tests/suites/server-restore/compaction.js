require('../../helpers/restore-test-env');
const assert = require('assert');
const { OnlinePayload } = require('../../../js/onlinePayload');
const {
    buildRejoinDataPayload,
    handleRecreateRoom,
    compactRoomActionLog,
    createRoomMirror,
    __rooms,
} = require('../../../server');
const { runTest, makeRoom, signedRestorePayload, makeSnapshot } = require('../../helpers/server-runtime');

runTest('handleRecreateRoom は復元データを canonical snapshot に畳み込んで返す', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };
    const reconnectToken = 'token-host';
    const stateSnapshot = makeSnapshot({
        players: [
            { name: 'Alice', coins: 3, cards: [], dormantIndices: [], landmarks: { 駅: false, ショッピングモール: false }, itVentureCoins: 0, hasYakusho: true },
            { name: 'Bob', coins: 3, cards: [], dormantIndices: [], landmarks: { 駅: false, ショッピングモール: false }, itVentureCoins: 0, hasYakusho: true },
        ],
        currentPlayerIndex: 0,
        phase: 'build',
        shopStock: { '麦畑': 5 },
    });
    const actionLog = [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 }];
    const payload = {
        roomId: 'REST02',
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            reconnectTokenHashes: [
                crypto.createHash('sha256').update(reconnectToken).digest('hex'),
                crypto.createHash('sha256').update('token-b').digest('hex'),
            ],
            enabledCards: ['麦畑'],
            enabledLandmarks: ['駅'],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            hostPlayerIndex: 0,
        },
        stateSnapshot,
        actionLog,
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };
    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));
        assert.deepStrictEqual(joined, ['REST02']);
        assert.notStrictEqual(__rooms.REST02.stateSnapshot, stateSnapshot);
        assert.strictEqual(__rooms.REST02.stateSnapshot.currentPlayerIndex, 1);
        assert.deepStrictEqual(__rooms.REST02.actionLog, []);
        delete emitted[0].payload.restoreAudit;
        assert.deepStrictEqual(emitted, [{
            name: 'rejoinData',
            payload: {
                gameStartPayload: payload.gameStartPayload,
                stateSnapshot: __rooms.REST02.stateSnapshot,
                actionLog: [],
                acceptedClientActions: [],
                playerIndex: 0,
                hostPlayerIndex: 0,
                hostEpoch: 0,
            },
        }]);
    } finally {
        delete __rooms.REST02;
    }
});

runTest('handleRecreateRoom はsnapshot圧縮後も受理済みclientActionIdを返す', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };
    const reconnectToken = 'token-host';
    const payload = {
        roomId: 'REST_ACCEPTED_IDS',
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            reconnectTokenHashes: [
                crypto.createHash('sha256').update(reconnectToken).digest('hex'),
                crypto.createHash('sha256').update('token-b').digest('hex'),
            ],
            enabledCards: ['麦畑'],
            enabledLandmarks: ['駅'],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            hostPlayerIndex: 0,
        },
        stateSnapshot: makeSnapshot({ currentPlayerIndex: 0, phase: 'build', shopStock: { '麦畑': 5 }, actionSeq: 4 }),
        actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 5, clientActionId: 'pending-next-seq' }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));

        assert.deepStrictEqual(joined, ['REST_ACCEPTED_IDS']);
        assert.deepStrictEqual(emitted[0].payload.actionLog, []);
        assert.deepStrictEqual(emitted[0].payload.acceptedClientActions, [{ playerIndex: 0, clientActionId: 'pending-next-seq', seq: 5 }]);
        assert.strictEqual(emitted[0].payload.stateSnapshot.actionSeq, 5);
    } finally {
        delete __rooms.REST_ACCEPTED_IDS;
    }
});

runTest('compactRoomActionLog は長いログを stateSnapshot に圧縮してミラー状態を維持する', () => {
    const room = {
        hostPlayerIndex: 0,
        started: true,
        restored: false,
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        gameStartPayload: {
            playerNames: ['A', 'B'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: ['麦畑'],
            enabledLandmarks: ['駅', 'ショッピングモール'],
        },
        actionLog: [],
        lastUndoState: null,
        stateSnapshot: null,
    };
    for (let i = 0; i < 201; i++) {
        const playerIndex = i % 2;
        room.actionLog.push({ action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, playerIndex });
        room.actionLog.push({ action: 'nextTurn', data: {}, playerIndex });
    }

    const before = createRoomMirror(room);
    compactRoomActionLog(room);
    const after = createRoomMirror(room);

    assert.ok(room.stateSnapshot);
    assert.strictEqual(room.actionLog.length, 0);
    assert.strictEqual(room.fullActionLog.length, 402);
    assert.strictEqual(after.game.currentPlayerIndex, before.game.currentPlayerIndex);
    assert.deepStrictEqual(after.game.players.map(p => p.coins), before.game.players.map(p => p.coins));
    assert.strictEqual(after.game.turnCount, before.game.turnCount);
});

runTest('署名なしrejoinはseq201圧縮境界を越えて完全logを再起動復元へ引き継ぐ', () => {
    const crypto = require('crypto');
    const previousRestoreSecret = process.env.RESTORE_AUDIT_SECRET;
    const previousMachikoroRestoreSecret = process.env.MACHIKORO_RESTORE_AUDIT_SECRET;
    const reconnectToken = 'boundary-host-token';
    const room = makeRoom();
    room.roomId = 'BOUNDARY_RESTORE';
    room.players = [{
        id: null,
        index: 0,
        name: 'A',
        reconnectTokenHash: crypto.createHash('sha256').update(reconnectToken).digest('hex'),
    }];
    room.gameStartPayload.reconnectTokenHashes = [
        room.players[0].reconnectTokenHash,
        crypto.createHash('sha256').update('boundary-b').digest('hex'),
    ];
    room.gameStartPayload.actionSeq = 203;
    room.actionLog = [];
    for (let turn = 0; turn < 100; turn++) {
        const playerIndex = turn % 2;
        room.actionLog.push({
            action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] },
            playerIndex, seq: turn * 2 + 1,
        });
        room.actionLog.push({ action: 'nextTurn', data: {}, playerIndex, seq: turn * 2 + 2 });
    }
    room.actionLog.push({
        action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] },
        playerIndex: 0, seq: 201,
    });
    room.actionSeq = 201;

    compactRoomActionLog(room);
    room.actionLog.push({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 202 });
    room.actionLog.push({
        action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] },
        playerIndex: 1, seq: 203,
    });
    room.actionSeq = 203;
    const rejoinPayload = buildRejoinDataPayload(room, 0, { restoreAudit: null });
    const storedBeforeDisconnect = rejoinPayload.fullActionLog.slice(0, 200);
    const persistencePlan = OnlinePayload.planRejoinActionLogPersistence(
        rejoinPayload.stateSnapshot,
        rejoinPayload.restoreAudit,
        storedBeforeDisconnect,
        rejoinPayload.actionLog,
        rejoinPayload.fullActionLog
    );
    assert.deepStrictEqual(persistencePlan.actionLog.map(entry => entry.seq),
        Array.from({ length: 203 }, (_, index) => index + 1));

    const emitted = [];
    const socket = {
        id: 'socket-boundary-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join() {},
    };
    try {
        delete process.env.RESTORE_AUDIT_SECRET;
        delete process.env.MACHIKORO_RESTORE_AUDIT_SECRET;
        handleRecreateRoom(socket, {
            roomId: room.roomId,
            gameStartPayload: room.gameStartPayload,
            stateSnapshot: null,
            actionLog: persistencePlan.actionLog,
            playerIndex: 0,
            playerName: 'A',
            reconnectToken,
        });
        assert.strictEqual(__rooms[room.roomId].stateSnapshot.actionSeq, 203);
        assert.deepStrictEqual(__rooms[room.roomId].fullActionLog.map(entry => entry.seq),
            Array.from({ length: 203 }, (_, index) => index + 1));
        assert.ok(emitted.some(entry => entry.name === 'rejoinData'));
    } finally {
        if (previousRestoreSecret === undefined) delete process.env.RESTORE_AUDIT_SECRET;
        else process.env.RESTORE_AUDIT_SECRET = previousRestoreSecret;
        if (previousMachikoroRestoreSecret === undefined) {
            delete process.env.MACHIKORO_RESTORE_AUDIT_SECRET;
        } else {
            process.env.MACHIKORO_RESTORE_AUDIT_SECRET = previousMachikoroRestoreSecret;
        }
    }
});
