require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    APP_ERROR_EVENT,
    validateRestoreAuditRecord,
    buildUnsignedRestoreAuditRecord,
    buildRestoreActionAudit,
    isVerifiedRestoreActionAudit,
    attachCompactedRestoreSnapshotToAction,
    sanitizeRestoreActionLog,
    roomHostChangedPayload,
    handleRecreateRoom,
    __rooms,
} = require('../../../server');
const {
    runTest,
    makeRoom,
    signRestoreActionLog,
    signedRestorePayload,
    makeSnapshot,
} = require('../../helpers/server-runtime');

runTest('handleRecreateRoom は署名secret未設定なら無署名full actionLogで復元できる', () => {
    const crypto = require('crypto');
    const previousRestoreSecret = process.env.RESTORE_AUDIT_SECRET;
    const previousMachikoroRestoreSecret = process.env.MACHIKORO_RESTORE_AUDIT_SECRET;
    const emitted = [];
    const joined = [];
    const reconnectToken = 'token-host';
    const socket = {
        id: 'socket-host-unsigned',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };
    const payload = {
        roomId: 'REST_UNSIGNED_LOG',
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
            actionSeq: 1,
        },
        stateSnapshot: null,
        actionLog: [{ action: 'rollDice', data: { forceDice: 1 }, playerIndex: 0, seq: 1 }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };

    try {
        delete process.env.RESTORE_AUDIT_SECRET;
        delete process.env.MACHIKORO_RESTORE_AUDIT_SECRET;

        handleRecreateRoom(socket, payload);

        assert.deepStrictEqual(joined, ['REST_UNSIGNED_LOG']);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.strictEqual(__rooms.REST_UNSIGNED_LOG.actionSeq, 1);
        assert.strictEqual(__rooms.REST_UNSIGNED_LOG.stateSnapshot.actionSeq, 1);
        assert.strictEqual(__rooms.REST_UNSIGNED_LOG.stateSnapshot.lastDiceResult, 1);
    } finally {
        if (typeof previousRestoreSecret === 'undefined') delete process.env.RESTORE_AUDIT_SECRET;
        else process.env.RESTORE_AUDIT_SECRET = previousRestoreSecret;
        if (typeof previousMachikoroRestoreSecret === 'undefined') delete process.env.MACHIKORO_RESTORE_AUDIT_SECRET;
        else process.env.MACHIKORO_RESTORE_AUDIT_SECRET = previousMachikoroRestoreSecret;
        delete __rooms.REST_UNSIGNED_LOG;
    }
});

runTest('restore audit schema はoptional署名メタデータを検証し未署名auditを許容する', () => {
    const unsigned = buildUnsignedRestoreAuditRecord(' room01 ', { now: 1700000000000, source: 'test' });
    assert.strictEqual(unsigned.roomId, 'ROOM01');
    assert.strictEqual(unsigned.signed, false);
    assert.strictEqual(validateRestoreAuditRecord(null, { roomId: 'ROOM01' }).ok, true);

    const validation = validateRestoreAuditRecord(unsigned, { roomId: 'ROOM01' });
    assert.strictEqual(validation.ok, true);
    assert.strictEqual(validation.record.roomId, 'ROOM01');
    assert.strictEqual(validation.record.algorithm, 'unsigned');

    assert.strictEqual(validateRestoreAuditRecord(Object.assign({}, unsigned, { roomId: 'ROOM02' }), { roomId: 'ROOM01' }).reason, 'room-mismatch');
    assert.strictEqual(validateRestoreAuditRecord(Object.assign({}, unsigned, { signed: true }), { roomId: 'ROOM01' }).reason, 'signed-unsigned');
    assert.strictEqual(validateRestoreAuditRecord(Object.assign({}, unsigned, { canonicalHash: 'bad-hash' }), { roomId: 'ROOM01' }).reason, 'canonical-hash');
});

runTest('handleRecreateRoom は不正な restore audit metadata を拒否する', () => {
    const emitted = [];
    const socket = {
        id: 'socket-host',
        emit(name, body) { emitted.push({ name, body }); },
        join() { throw new Error('join should not be called'); },
    };

    handleRecreateRoom(socket, {
        roomId: 'REST_AUDIT',
        gameStartPayload: { playerNames: ['Alice', 'Bob'] },
        actionLog: [],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken: 'token-host',
        restoreAudit: { schemaVersion: 1, roomId: 'OTHER', signed: false, algorithm: 'unsigned' },
    });

    assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, body: '復元署名メタデータが無効です' }]);
});

runTest('handleRecreateRoom は未署名 client snapshot を拒否する', () => {
    const crypto = require('crypto');
    const emitted = [];
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join() { throw new Error('join should not be called'); },
    };
    const reconnectToken = 'token-host';
    handleRecreateRoom(socket, {
        roomId: 'REST_UNSIGNED_SNAPSHOT',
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
        actionLog: [],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    });

    assert.strictEqual(__rooms.REST_UNSIGNED_SNAPSHOT, undefined);
    assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, payload: '復元データが壊れています' }]);
});

runTest('server restart restore は署名済みcompact snapshotを完全actionLogなしで検証する', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const roomId = 'REST03';
    const reconnectToken = 'token-host';
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(value) { joined.push(value); },
    };
    const stateSnapshot = makeSnapshot({
        players: [
            { name: 'Alice', coins: 5, cards: [], dormantIndices: [], landmarks: { 駅: false, ショッピングモール: false }, itVentureCoins: 0, hasYakusho: true },
            { name: 'Bob', coins: 3, cards: [], dormantIndices: [], landmarks: { 駅: false, ショッピングモール: false }, itVentureCoins: 0, hasYakusho: true },
        ],
        currentPlayerIndex: 0,
        phase: 'build',
        actionSeq: 42,
        shopStock: { '麦畑': 5 },
    });
    const payload = {
        roomId,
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
        actionLog: [],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };
    delete __rooms[roomId];
    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));
        assert.deepStrictEqual(joined, [roomId]);
        assert.strictEqual(__rooms[roomId].stateSnapshot.actionSeq, 42);
        assert.strictEqual(__rooms[roomId].stateSnapshot.players[0].coins, 5);
        assert.deepStrictEqual(__rooms[roomId].actionLog, []);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.strictEqual(emitted[0].payload.restoreAudit.roomId, roomId);
        assert.strictEqual(emitted[0].payload.restoreAudit.signed, true);
        assert.strictEqual(typeof emitted[0].payload.restoreAudit.signature, 'string');

        // Persist the compact base, append a signed action and restart again.
        delete __rooms[roomId];
        payload.gameStartPayload.actionSeq = 42;
        payload.gameStartPayload.hostEpoch = 2;
        const changed = roomHostChangedPayload({ roomId, gameStartPayload: payload.gameStartPayload,
            hostPlayerIndex: 0, hostEpoch: 2, stateSnapshot });
        assert.strictEqual(changed.snapshotSeq, 42);
        assert.strictEqual(changed.restoreAudit.signed, true);
        assert.deepStrictEqual(changed.reconnectTokenHashes, payload.gameStartPayload.reconnectTokenHashes);
        assert.strictEqual(Object.hasOwn(changed, 'reconnectToken'), false);
        payload.restoreAudit = changed.restoreAudit;
        payload.gameStartPayload = { ...payload.gameStartPayload, actionSeq: 43, schemaVersion: 2 };
        payload.actionLog = signRestoreActionLog(roomId, [
            { action: 'nextTurn', playerIndex: 0, seq: 43, data: {} },
        ], stateSnapshot);
        const runtime = require('../../../js/onlineRestoreRequestRuntime').create({
            getSession: () => ({ myRoomId: roomId, myOriginalPlayerIndex: 0, myPlayerName: 'Alice',
                reconnectToken, socket: { connected: true } }),
            encodeRecreateRoomPayload: value => ({ ok: true, value }),
            recreateRoom: value => handleRecreateRoom({ emit: socket.emit, join: socket.join, id: 'socket-after-restart' }, value),
        });
        runtime.sendRecreateRoomFromBundle(payload);
        assert.strictEqual(payload.gameStartPayload.actionSeq, 43);
        assert.ok(__rooms[roomId], String(emitted.at(-1)?.payload));
        assert.strictEqual(__rooms[roomId].actionSeq, 43);
        assert.strictEqual(__rooms[roomId].canonicalMirror.game.currentPlayerIndex, 1);
    } finally {
        delete __rooms[roomId];
    }
});

runTest('attachCompactedRestoreSnapshotToAction は compact 済みsnapshotを署名付きでactionへ添付する', () => {
    const room = makeRoom();
    room.gameStartPayload.playerNames = ['A', 'B'];
    room.stateSnapshot = makeSnapshot({ actionSeq: 201 });
    room.actionLog = [];
    const actionEntry = { action: 'nextTurn', data: {}, playerIndex: 0, seq: 201 };

    const attached = attachCompactedRestoreSnapshotToAction('ROOM1', room, actionEntry, 201);

    assert.ok(attached);
    assert.strictEqual(actionEntry.stateSnapshot, room.stateSnapshot);
    assert.ok(actionEntry.restoreAudit && actionEntry.restoreAudit.signed);
    assert.strictEqual(actionEntry.restoreAudit.roomId, 'ROOM1');
    assert.strictEqual(attachCompactedRestoreSnapshotToAction('ROOM1', room, {}, 200), null);
});

runTest('restore action audit は live undoBuild payload と復元canonical dataを同じ署名対象にする', () => {
    const liveEntry = {
        action: 'undoBuild',
        data: { state: makeSnapshot({ actionSeq: 3 }) },
        seq: 4,
        playerIndex: 0,
        clientActionId: 'undo-live-1',
    };
    liveEntry.restoreActionAudit = buildRestoreActionAudit('ROOM1', liveEntry, 1234567890);

    const sanitized = sanitizeRestoreActionLog([liveEntry], 'ROOM1', { actionSeq: 3 }, { requireSignedActionAudit: true });

    assert.deepStrictEqual(sanitized, [{
        action: 'undoBuild',
        data: {},
        playerIndex: 0,
        seq: 4,
        clientActionId: 'undo-live-1',
        restoreActionAudit: liveEntry.restoreActionAudit,
    }]);
});

runTest('restore action audit は actionLog 改ざんを検出する', () => {
    const entry = { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, seq: 1, playerIndex: 0 };
    const signed = Object.assign({}, entry, { restoreActionAudit: buildRestoreActionAudit('ROOM1', entry, 1234567890) });
    assert.strictEqual(isVerifiedRestoreActionAudit('ROOM1', signed), true);
    const tampered = Object.assign({}, signed, { data: { forceDice: 6, tunaDice: [6, 6] } });
    assert.strictEqual(isVerifiedRestoreActionAudit('ROOM1', tampered), false);
    assert.strictEqual(sanitizeRestoreActionLog([tampered], 'ROOM1', null, { requireSignedActionAudit: true }), null);
});
