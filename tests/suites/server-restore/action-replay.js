require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    APP_ERROR_EVENT,
    buildRestoreActionAudit,
    isVerifiedRestoreActionAudit,
    restoreSnapshotActionSeq,
    sanitizeRestoreActionLogEntry,
    sanitizeRestoreActionLog,
    handleRecreateRoom,
    serializeMirrorState,
    createRoomMirror,
    __rooms,
} = require('../../../server');
const { runTest, makeRoom, signedRestorePayload, makeSnapshot } = require('../../helpers/server-runtime');

runTest('restore action log はsnapshot境界後の未知actionをbatch全体で拒否する', () => {
    const snapshot = { actionSeq: 2 };
    assert.deepStrictEqual(sanitizeRestoreActionLog([
        { action: 'unknownAction', seq: 2 },
        { action: 'nextTurn', data: {}, seq: 3 },
    ], 'ROOM1', snapshot), [
        { action: 'nextTurn', data: {}, seq: 3 },
    ]);
    assert.strictEqual(sanitizeRestoreActionLog([
        { action: 'nextTurn', data: {}, seq: 3 },
        { action: 'unknownAction', seq: 4 },
    ], 'ROOM1', snapshot), null);
    assert.strictEqual(sanitizeRestoreActionLog([
        { action: 'unknownAction', seq: 3 },
    ], 'ROOM1', snapshot), null);
});

runTest('sanitizeRestoreActionLog helpers は snapshot seq と room gate を共有する', () => {
    assert.strictEqual(restoreSnapshotActionSeq({ actionSeq: 3 }), 3);
    assert.strictEqual(restoreSnapshotActionSeq({ actionSeq: -1 }), 0);
    assert.strictEqual(restoreSnapshotActionSeq(null), 0);

    const auditedEntry = { action: 'nextTurn', data: {}, seq: 4, playerIndex: 0, clientActionId: 'client-1' };
    auditedEntry.restoreActionAudit = buildRestoreActionAudit('ROOM1', auditedEntry, 1234567890);
    assert.deepStrictEqual(
        sanitizeRestoreActionLogEntry(auditedEntry, 'ROOM1', 3),
        { entry: { action: 'nextTurn', data: {}, playerIndex: 0, seq: 4, clientActionId: 'client-1', restoreActionAudit: auditedEntry.restoreActionAudit } }
    );
    assert.strictEqual(isVerifiedRestoreActionAudit('ROOM1', sanitizeRestoreActionLogEntry(auditedEntry, 'ROOM1', 3).entry), true);
    assert.deepStrictEqual(sanitizeRestoreActionLogEntry({ action: 'nextTurn', seq: 3 }, 'ROOM1', 3), { skip: true });
    assert.deepStrictEqual(sanitizeRestoreActionLogEntry({ action: 'nextTurn' }, 'ROOM1', 3), { skip: true });
    assert.deepStrictEqual(sanitizeRestoreActionLogEntry({ action: 'nextTurn', roomId: 'OTHER', seq: 4 }, 'ROOM1', 3), { invalid: true });
    assert.deepStrictEqual(sanitizeRestoreActionLogEntry({ action: 'unknownAction', seq: 4 }, 'ROOM1', 3), { invalid: true });
    assert.deepStrictEqual(sanitizeRestoreActionLogEntry({ action: 'unknownAction', seq: 3 }, 'ROOM1', 3), { skip: true });

    const sanitized = sanitizeRestoreActionLog([
        { action: 'nextTurn', data: {}, seq: 2, playerIndex: 0 },
        { action: 'buildCard', data: { cardName: '麦畑' }, seq: 4, playerIndex: 0, clientActionId: 'bad space' },
        { action: 'nextTurn', data: {}, seq: 5, playerIndex: 0, clientActionId: 'ok-5' },
    ], 'ROOM1', { actionSeq: 3 });
    assert.deepStrictEqual(sanitized, [
        { action: 'buildCard', data: { cardName: '麦畑' }, playerIndex: 0, seq: 4 },
        { action: 'nextTurn', data: {}, playerIndex: 0, seq: 5, clientActionId: 'ok-5' },
    ]);
    assert.strictEqual(sanitizeRestoreActionLog([{ action: 'nextTurn', roomId: 'OTHER', seq: 4 }], 'ROOM1', { actionSeq: 3 }), null);
    assert.strictEqual(sanitizeRestoreActionLog([
        { action: 'buildCard', data: { cardName: '麦畑' }, seq: 5, playerIndex: 0 },
        { action: 'nextTurn', data: {}, seq: 4, playerIndex: 0 },
    ], 'ROOM1', { actionSeq: 3 }), null);
    assert.strictEqual(sanitizeRestoreActionLog([
        { action: 'nextTurn', data: {}, seq: 4, playerIndex: 0 },
        { action: 'nextTurn', data: {}, seq: 6, playerIndex: 0 },
    ], 'ROOM1', { actionSeq: 3 }), null);
});

runTest('handleRecreateRoom は replay 不能な actionLog を持つ復元を拒否する', () => {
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
        roomId: 'REST_BROKEN_LOG',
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
        stateSnapshot: null,
        actionLog: [{ action: 'rollDice', data: null, playerIndex: 0 }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));
        assert.deepStrictEqual(joined, []);
        assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, payload: '復元データが壊れています' }]);
        assert.strictEqual(__rooms.REST_BROKEN_LOG, undefined);
    } finally {
        delete __rooms.REST_BROKEN_LOG;
    }
});

runTest('handleRecreateRoom は playerIndex なし actionLog の復元を拒否する', () => {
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
        roomId: 'REST_LEGACY_LOG',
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
        stateSnapshot: makeSnapshot({
            currentPlayerIndex: 0,
            phase: 'build',
            shopStock: { '麦畑': 6 },
        }),
        actionLog: [{ action: 'nextTurn', data: {} }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));
        assert.deepStrictEqual(joined, []);
        assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, payload: '復元データが壊れています' }]);
        assert.strictEqual(__rooms.REST_LEGACY_LOG, undefined);
    } finally {
        delete __rooms.REST_LEGACY_LOG;
    }
});

runTest('handleRecreateRoom は client snapshot の valid undoState から undoBuild を復元する', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };
    const reconnectToken = 'token-host';
    const room = makeRoom();
    room.actionLog = [
        { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, playerIndex: 0 },
        { action: 'buildCard', data: { cardName: 'カフェ' }, playerIndex: 0 },
    ];
    const builtMirror = createRoomMirror(room);
    const stateSnapshot = serializeMirrorState(builtMirror.game, builtMirror.shopStock, builtMirror.lastUndoState);
    const gameStartPayload = Object.assign({}, room.gameStartPayload, {
        reconnectTokenHashes: [
            crypto.createHash('sha256').update(reconnectToken).digest('hex'),
            crypto.createHash('sha256').update('token-b').digest('hex'),
        ],
    });

    try {
        handleRecreateRoom(socket, signedRestorePayload({
            roomId: 'REST_UNDO',
            gameStartPayload,
            stateSnapshot,
            actionLog: [{ action: 'undoBuild', data: {}, playerIndex: 0, seq: (stateSnapshot.actionSeq || 0) + 1 }],
            playerIndex: 0,
            playerName: 'A',
            reconnectToken,
        }));

        assert.deepStrictEqual(joined, ['REST_UNDO']);
        assert.strictEqual(__rooms.REST_UNDO.stateSnapshot.players[0].coins, builtMirror.lastUndoState.playerCoins[0]);
        assert.strictEqual(__rooms.REST_UNDO.stateSnapshot.players[0].cards.filter(name => name === 'カフェ').length, 0);
        assert.strictEqual(__rooms.REST_UNDO.stateSnapshot.shopStock['カフェ'], builtMirror.lastUndoState.shopStock['カフェ']);
        assert.deepStrictEqual(__rooms.REST_UNDO.actionLog, []);
        assert.strictEqual(emitted[0].name, 'rejoinData');
    } finally {
        delete __rooms.REST_UNDO;
    }
});

runTest('handleRecreateRoom はsnapshot以前のactionLogを再適用しない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const reconnectToken = 'token-host';
    const payload = {
        roomId: 'REST_SKIP_OLD_LOG',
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
        stateSnapshot: makeSnapshot({ currentPlayerIndex: 0, phase: 'build', shopStock: { '麦畑': 5 }, actionSeq: 5 }),
        actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 5, clientActionId: 'old-compacted-action' }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));

        assert.deepStrictEqual(joined, ['REST_SKIP_OLD_LOG']);
        assert.deepStrictEqual(emitted[0].payload.acceptedClientActions, []);
        assert.strictEqual(emitted[0].payload.stateSnapshot.actionSeq, 5);
        assert.deepStrictEqual(__rooms.REST_SKIP_OLD_LOG.actionLog, []);
    } finally {
        delete __rooms.REST_SKIP_OLD_LOG;
    }
});

runTest('handleRecreateRoom はsnapshot圧縮後のseqなしactionLogを再適用しない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const reconnectToken = 'token-host';
    const payload = {
        roomId: 'REST_SKIP_LEGACY_LOG',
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
        stateSnapshot: makeSnapshot({ currentPlayerIndex: 0, phase: 'build', shopStock: { '麦畑': 5 }, actionSeq: 5 }),
        actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, clientActionId: 'legacy-compacted-action' }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));

        assert.deepStrictEqual(joined, ['REST_SKIP_LEGACY_LOG']);
        assert.deepStrictEqual(emitted[0].payload.acceptedClientActions, []);
        assert.strictEqual(emitted[0].payload.stateSnapshot.actionSeq, 5);
        assert.deepStrictEqual(__rooms.REST_SKIP_LEGACY_LOG.actionLog, []);
    } finally {
        delete __rooms.REST_SKIP_LEGACY_LOG;
    }
});

runTest('handleRecreateRoom は別roomId付きactionLogを拒否する', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const reconnectToken = 'token-host';
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    handleRecreateRoom(socket, {
        roomId: 'REST_ROOM_ID_GUARD',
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
        stateSnapshot: makeSnapshot({ actionSeq: 0 }),
        actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1, roomId: 'OTHER' }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    });

    assert.deepStrictEqual(joined, []);
    assert.strictEqual(__rooms.REST_ROOM_ID_GUARD, undefined);
    assert.strictEqual(emitted[0].name, APP_ERROR_EVENT);
});
