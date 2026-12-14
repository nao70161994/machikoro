process.env.RESTORE_AUDIT_SECRET = process.env.RESTORE_AUDIT_SECRET || 'test-restore-audit-secret';
const assert = require('assert');
const {
    OnlinePayload,
} = require('../js/onlinePayload');
const {
    APP_ERROR_EVENT,
    RESTORE_PAYLOAD_LIMITS,
    validateRestorePayloadLimits,
    validateRestoreAuditRecord,
    buildUnsignedRestoreAuditRecord,
    buildRestoreActionAudit,
    isVerifiedRestoreActionAudit,
    attachCompactedRestoreSnapshotToAction,
    restoreSnapshotActionSeq,
    sanitizeRestoreActionLogEntry,
    sanitizeRestoreActionLog,
    loadGameRuntime,
    buildRejoinDataPayload,
    buildRestoredHumanPlayers,
    roomHostChangedPayload,
    restorePayloadRank,
    restorePayloadRankDetails,
    isRestoreRankAction,
    handleRecreateRoom,
    hostlessRestoreRoomLogId,
    hostlessRestoreDiagnostic,
    serializeMirrorState,
    compactRoomActionLog,
    createRoomMirror,
    __rooms,
    __io,
} = require('../server');
const {
    makeSeqRankUsesMaxFieldsFixture,
} = require('./helpers/online-restore-fixtures');
const {
    runTest,
    makeRoom,
    signRestoreActionLog,
    signedRestorePayload,
    makeSnapshot,
} = require('./helpers/server-runtime');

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

runTest('handleRecreateRoom は正しい reconnectToken を要求し不正なら appError を返す', () => {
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
        roomId: 'REST01',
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
        stateSnapshot: { players: [], currentPlayerIndex: 1, shopStock: {} },
        actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0 }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken: 'forged-token',
    };
    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));
        assert.deepStrictEqual(joined, []);
        assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, payload: 'INVALID_TOKEN' }]);
        assert.strictEqual(__rooms.REST01, undefined);
    } finally {
        delete __rooms.REST01;
    }
});

runTest('handleRecreateRoom は playerNames 欠損payloadを例外にせず拒否する', () => {
    const emitted = [];
    const joined = [];
    const socket = {
        id: 'socket-host',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };
    try {
        handleRecreateRoom(socket, {
            roomId: 'REST_BAD_NAMES',
            gameStartPayload: {
                playerSettings: [{ type: 'human' }],
                reconnectTokenHashes: ['hash'],
            },
            playerIndex: 0,
            playerName: 'Alice',
            reconnectToken: 'token-host',
        });

        assert.deepStrictEqual(joined, []);
        assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, payload: '復元データが不完全です' }]);
        assert.strictEqual(__rooms.REST_BAD_NAMES, undefined);
    } finally {
        delete __rooms.REST_BAD_NAMES;
    }
});

runTest('handleRecreateRoom は payload 欠損を例外にせず拒否する', () => {
    const invalidPayloads = [null, undefined, [], 'x'];
    for (const payload of invalidPayloads) {
        const emitted = [];
        const socket = {
            id: 'socket-host',
            emit(name, body) { emitted.push({ name, body }); },
            join() { throw new Error('join should not be called'); },
        };

        handleRecreateRoom(socket, signedRestorePayload(payload));

        assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, body: '復元データが不完全です' }]);
    }
});

runTest('validateRestorePayloadLimits は復元payloadの件数とサイズ上限を検証する', () => {
    assert.strictEqual(validateRestorePayloadLimits({ roomId: 'A', actionLog: [] }).ok, true);
    assert.strictEqual(validateRestorePayloadLimits({
        roomId: 'A',
        actionLog: Array.from({ length: RESTORE_PAYLOAD_LIMITS.maxActionLogEntries + 1 }, () => ({ action: 'nextTurn' })),
    }).reason, 'action-log-length');
    assert.strictEqual(validateRestorePayloadLimits({ roomId: 'A', memo: 'x'.repeat(RESTORE_PAYLOAD_LIMITS.maxStringLength + 1) }).reason, 'content-size');
    assert.strictEqual(validateRestorePayloadLimits({
        roomId: 'A',
        stateSnapshot: {
            players: [{ cards: Array.from({ length: RESTORE_PAYLOAD_LIMITS.maxPlayerCardRefs + 1 }, () => '麦畑') }],
        },
    }).reason, 'content-size');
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
        const runtime = require('../js/onlineRestoreRequestRuntime').create({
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

runTest('handleRecreateRoom は過大な復元payloadを早期拒否する', () => {
    const emitted = [];
    const socket = {
        id: 'socket-host',
        emit(name, body) { emitted.push({ name, body }); },
        join() { throw new Error('join should not be called'); },
    };

    handleRecreateRoom(socket, {
        roomId: 'REST_BIG',
        gameStartPayload: { playerNames: ['Alice', 'Bob'] },
        reconnectToken: 'token',
        actionLog: Array.from({ length: RESTORE_PAYLOAD_LIMITS.maxActionLogEntries + 1 }, () => ({ action: 'nextTurn' })),
    });

    assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, body: '復元データが大きすぎます' }]);
    assert.strictEqual(__rooms.REST_BIG, undefined);
});

runTest('handleRecreateRoom は復元payloadでも2〜10人制限を守る', () => {
    const crypto = require('crypto');
    const reconnectToken = 'token-host';
    const tokenHash = crypto.createHash('sha256').update(reconnectToken).digest('hex');

    for (const playerNames of [['Alice'], Array.from({ length: 11 }, (_, index) => `P${index + 1}`)]) {
        const roomId = `REST_COUNT_${playerNames.length}`;
        const emitted = [];
        const joined = [];
        const socket = {
            id: `socket-${playerNames.length}`,
            emit(name, payload) { emitted.push({ name, payload }); },
            join(roomId) { joined.push(roomId); },
        };
        const reconnectTokenHashes = playerNames.map((_, index) => index === 0 ? tokenHash : crypto.createHash('sha256').update(`token-${index}`).digest('hex'));

        try {
            handleRecreateRoom(socket, {
                roomId,
                gameStartPayload: {
                    playerNames,
                    playerSettings: playerNames.map(() => ({ type: 'human' })),
                    reconnectTokenHashes,
                    enabledCards: ['麦畑'],
                    enabledLandmarks: ['駅'],
                    cpuSpeed: 1500,
                    playerOrder: playerNames.map((_, index) => index),
                    hostPlayerIndex: 0,
                },
                stateSnapshot: null,
                actionLog: [],
                acceptedClientActions: [],
                playerIndex: 0,
                playerName: 'Alice',
                reconnectToken,
            });

            assert.deepStrictEqual(joined, []);
            assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, payload: '復元データが不完全です' }]);
            assert.strictEqual(__rooms[roomId], undefined);
        } finally {
            delete __rooms[roomId];
        }
    }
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

runTest('handleRecreateRoom は既に復元済みのルームなら再作成せず再参加させる', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const socket = {
        id: 'socket-host-2',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };
    const reconnectToken = 'token-host';
    const tokenHash = crypto.createHash('sha256').update(reconnectToken).digest('hex');
    const existingPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes: [tokenHash, crypto.createHash('sha256').update('token-b').digest('hex')],
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
    };
    const stateSnapshot = { players: [{ name: 'Alice' }], currentPlayerIndex: 0, shopStock: {} };
    const actionLog = [{ action: 'rollDice', data: { forceDice: 1 }, playerIndex: 0 }];
    __rooms.REST_EXISTS = {
        players: [{ id: null, index: 0, name: 'Alice', reconnectToken: '', reconnectTokenHash: tokenHash }],
        started: true,
        hostPlayerIndex: 0,
        gameStartPayload: existingPayload,
        stateSnapshot,
        actionLog,
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REST_EXISTS',
            gameStartPayload: existingPayload,
            stateSnapshot: null,
            actionLog: [],
            playerIndex: 0,
            playerName: 'Alice',
            reconnectToken,
        });

        assert.deepStrictEqual(joined, ['REST_EXISTS']);
        assert.strictEqual(__rooms.REST_EXISTS.players[0].id, 'socket-host-2');
        delete emitted[0].payload.restoreAudit;
        assert.deepStrictEqual(emitted, [{
            name: 'rejoinData',
            payload: {
                gameStartPayload: existingPayload,
                stateSnapshot,
                actionLog,
                acceptedClientActions: [],
                playerIndex: 0,
                hostPlayerIndex: 0,
                hostEpoch: 0,
            },
        }]);
    } finally {
        delete __rooms.REST_EXISTS;
    }
});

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

runTest('handleRecreateRoom はsnapshotもactionLogもない復元を拒否する', () => {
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
        roomId: 'REST_EMPTY_REWIND',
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
        actionLog: [],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));
        assert.deepStrictEqual(joined, []);
        assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, payload: '復元データが壊れています' }]);
        assert.strictEqual(__rooms.REST_EMPTY_REWIND, undefined);
    } finally {
        delete __rooms.REST_EMPTY_REWIND;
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

runTest('buildRestoredHumanPlayers はCPU席を除外し再接続者だけsocket idを持たせる', () => {
    const payload = {
        playerNames: ['Alice', 'CPU1', 'Bob', 'CPU2'],
        playerSettings: [
            { type: 'human' },
            { type: 'cpu', difficulty: 'normal' },
            { type: 'human' },
            { type: 'cpu', difficulty: 'rl' },
        ],
        reconnectTokenHashes: ['hash-a', '', 'hash-b', ''],
    };

    assert.deepStrictEqual(buildRestoredHumanPlayers(payload, 2, 'socket-bob'), [
        { id: null, index: 0, name: 'Alice', reconnectToken: '', reconnectTokenHash: 'hash-a' },
        { id: 'socket-bob', index: 2, name: 'Bob', reconnectToken: '', reconnectTokenHash: 'hash-b' },
    ]);
});

runTest('handleRecreateRoom は playerSettings 空配列の全員人間ルームを復元できる', () => {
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
        roomId: 'REST_EMPTY_SETTINGS',
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [],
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
        actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 }],
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken,
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload(payload));
        assert.deepStrictEqual(joined, ['REST_EMPTY_SETTINGS']);
        assert.strictEqual(__rooms.REST_EMPTY_SETTINGS.stateSnapshot.currentPlayerIndex, 1);
        assert.strictEqual(emitted[0].name, 'rejoinData');
    } finally {
        delete __rooms.REST_EMPTY_SETTINGS;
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

runTest('handleRecreateRoom は旧ホスト不在なら再接続者をホストに再選出する', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const reconnectToken = 'token-bob';
    const gameStartPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes: [
            crypto.createHash('sha256').update('token-alice').digest('hex'),
            crypto.createHash('sha256').update(reconnectToken).digest('hex'),
        ],
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
    };
    __rooms.REHOST01 = {
        started: true,
        hostPlayerIndex: 0,
        players: [
            { id: null, index: 0, name: 'Alice', reconnectTokenHash: gameStartPayload.reconnectTokenHashes[0] },
            { id: null, index: 1, name: 'Bob', reconnectTokenHash: gameStartPayload.reconnectTokenHashes[1] },
        ],
        gameStartPayload,
        stateSnapshot: makeSnapshot(),
        actionLog: [],
    };
    const socket = {
        id: 'socket-alice-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REHOST01',
            gameStartPayload,
            stateSnapshot: null,
            actionLog: [],
            playerIndex: 1,
            playerName: 'Bob',
            reconnectToken,
        });

        assert.deepStrictEqual(joined, ['REHOST01']);
        assert.strictEqual(__rooms.REHOST01.hostPlayerIndex, 1);
        assert.strictEqual(__rooms.REHOST01.gameStartPayload.hostPlayerIndex, 1);
        assert.strictEqual(emitted[0].payload.gameStartPayload.hostPlayerIndex, 1);
        assert.strictEqual(emitted[0].payload.hostPlayerIndex, 1);
    } finally {
        delete __rooms.REHOST01;
    }
});

runTest('handleRecreateRoom は空roomのhostless復元を拒否する', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const gameStartPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 2,
        actionSeq: 4,
    };
    const socket = {
        id: 'socket-bob-hostless',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload({
            roomId: 'HOSTLESS01',
            gameStartPayload,
            stateSnapshot: makeSnapshot({ actionSeq: 4 }),
            actionLog: [],
            restoreMode: 'hostless',
            playerIndex: 1,
            playerName: 'Bob',
            reconnectToken: tokenBob,
        }));

        assert.deepStrictEqual(joined, []);
        assert.strictEqual(__rooms.HOSTLESS01, undefined);
        assert.strictEqual(emitted[0].name, 'appError');
        assert.strictEqual(emitted[0].payload, '復元は元のホストのみ実行できます');
    } finally {
        delete __rooms.HOSTLESS01;
    }
});

runTest('handleRecreateRoom は内部承認済みhostless候補だけを暫定roomへ復元する', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const gameStartPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes: [
            crypto.createHash('sha256').update(tokenAlice).digest('hex'),
            crypto.createHash('sha256').update(tokenBob).digest('hex'),
        ],
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 2,
        actionSeq: 4,
        hostlessRestoreGeneration: 1,
        hostlessRestoreCount: 1,
    };
    const socket = {
        id: 'socket-bob-approved',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        const result = handleRecreateRoom(socket, {
            roomId: 'HOSTLESS_APPROVED',
            gameStartPayload,
            stateSnapshot: makeSnapshot({ actionSeq: 4 }),
            actionLog: [],
            playerIndex: 1,
            playerName: 'Bob',
            reconnectToken: tokenBob,
        }, {
            approvedHostless: true,
            candidateCount: 2,
        });

        assert.deepStrictEqual(result, {
            ok: true,
            roomId: 'HOSTLESS_APPROVED',
            provisionalRestore: true,
        });
        assert.deepStrictEqual(joined, ['HOSTLESS_APPROVED']);
        const room = __rooms.HOSTLESS_APPROVED;
        assert.strictEqual(room.hostPlayerIndex, 1);
        assert.strictEqual(room.hostEpoch, 3);
        assert.strictEqual(room.hostlessRestoreGeneration, 2);
        assert.strictEqual(room.hostlessRestoreCount, 2);
        assert.strictEqual(room.hostlessRestoreCandidateCount, 2);
        assert.strictEqual(room.provisionalRestore, true);
        assert.strictEqual(room.gameStartPayload.hostPlayerIndex, 1);
        assert.strictEqual(room.gameStartPayload.hostEpoch, 3);
        assert.strictEqual(room.gameStartPayload.hostlessRestoreGeneration, 2);
        assert.strictEqual(room.gameStartPayload.hostlessRestoreCount, 2);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.strictEqual(emitted[0].payload.provisionalRestore, true);
        assert.strictEqual(emitted[0].payload.hostlessRestoreGeneration, 2);
        assert.strictEqual(emitted[0].payload.hostlessRestoreCount, 2);
        assert.match(hostlessRestoreRoomLogId('HOSTLESS_APPROVED'), /^[a-f0-9]{12}$/);
        assert.notStrictEqual(hostlessRestoreRoomLogId('HOSTLESS_APPROVED'), 'HOSTLESS_APPROVED');
        assert.strictEqual(hostlessRestoreRoomLogId('HOSTLESS_APPROVED'), hostlessRestoreRoomLogId('HOSTLESS_APPROVED'));
    } finally {
        delete __rooms.HOSTLESS_APPROVED;
    }
});

runTest('hostless診断はroom hashと集計値だけを返しraw候補を除外する', () => {
    const diagnostic = hostlessRestoreDiagnostic({
        type: 'terminal',
        roomId: 'HOSTLESS_PRIVATE_ROOM',
        generation: 2,
        stage: 'collecting',
        candidateCount: 3,
        rank: { hostEpoch: 4, actionSeq: 18, secret: 'rank-secret' },
        reason: 'candidate-mismatch',
        canonicalHash: 'canonical-secret',
        payload: { stateSnapshot: { private: true } },
        reconnectToken: 'token-secret',
    });
    assert.deepStrictEqual(Object.keys(diagnostic), [
        'event', 'roomHash', 'generation', 'stage', 'candidateCount', 'rank', 'reason',
    ]);
    assert.match(diagnostic.roomHash, /^[a-f0-9]{12}$/);
    assert.deepStrictEqual(diagnostic.rank, { hostEpoch: 4, actionSeq: 18 });
    assert.strictEqual(JSON.stringify(diagnostic).includes('PRIVATE_ROOM'), false);
    assert.strictEqual(JSON.stringify(diagnostic).includes('secret'), false);
});

runTest('handleRecreateRoom はhostless payloadで復元済みroomを置き換えない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const oldPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 3,
    };
    const newPayload = Object.assign({}, oldPayload, { actionSeq: 8 });
    __rooms.HOSTLESS_REPLACE = {
        started: true,
        restored: true,
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 3,
        players: [
            { id: 'socket-alice-stale', index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
            { id: null, index: 1, name: 'Bob', reconnectTokenHash: reconnectTokenHashes[1] },
        ],
        playerSettings: oldPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: oldPayload,
        stateSnapshot: makeSnapshot({ actionSeq: 3 }),
        actionLog: [],
    };
    const socket = {
        id: 'socket-bob-newer',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload({
            roomId: 'HOSTLESS_REPLACE',
            gameStartPayload: newPayload,
            stateSnapshot: makeSnapshot({ actionSeq: 8 }),
            actionLog: [],
            restoreMode: 'hostless',
            playerIndex: 1,
            playerName: 'Bob',
            reconnectToken: tokenBob,
        }));

        assert.deepStrictEqual(joined, ['HOSTLESS_REPLACE']);
        assert.strictEqual(__rooms.HOSTLESS_REPLACE.hostPlayerIndex, 1);
        assert.strictEqual(__rooms.HOSTLESS_REPLACE.hostEpoch, 1);
        assert.strictEqual(__rooms.HOSTLESS_REPLACE.actionSeq, 3);
        assert.strictEqual(__rooms.HOSTLESS_REPLACE.stateSnapshot.actionSeq, 3);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.strictEqual(emitted[0].payload.hostPlayerIndex, 1);
        assert.strictEqual(emitted[0].payload.gameStartPayload.actionSeq, 3);
    } finally {
        delete __rooms.HOSTLESS_REPLACE;
    }
});

runTest('handleRecreateRoom はより新しい hostEpoch の復元payloadで古い復元済みroomを置き換える', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const oldPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
    };
    const newPayload = Object.assign({}, oldPayload, {
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 1,
    });
    __rooms.REPLACE01 = {
        started: true,
        restored: true,
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
        players: [
            { id: 'socket-alice-old', index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
        ],
        playerSettings: oldPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: oldPayload,
        stateSnapshot: makeSnapshot(),
        actionLog: [],
    };
    const socket = {
        id: 'socket-bob-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload({
            roomId: 'REPLACE01',
            gameStartPayload: newPayload,
            stateSnapshot: makeSnapshot({ currentPlayerIndex: 0, phase: 'build' }),
            actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 }],
            playerIndex: 0,
            playerName: 'Alice',
            reconnectToken: tokenAlice,
        }));

        assert.deepStrictEqual(joined, ['REPLACE01']);
        assert.strictEqual(__rooms.REPLACE01.roomId, 'REPLACE01');
        assert.strictEqual(__rooms.REPLACE01.hostPlayerIndex, 0);
        assert.strictEqual(__rooms.REPLACE01.hostEpoch, 1);
        assert.strictEqual(__rooms.REPLACE01.actionSeq, 1);
        assert.strictEqual(emitted[0].payload.hostPlayerIndex, 0);
        assert.strictEqual(emitted[0].payload.hostEpoch, 1);
        assert.strictEqual(emitted[0].payload.gameStartPayload.hostPlayerIndex, 0);
    } finally {
        delete __rooms.REPLACE01;
    }
});

runTest('handleRecreateRoom は signed-looking restore audit metadata で復元rankを上げない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const existingPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 5,
    };
    const incomingPayload = Object.assign({}, existingPayload, {
        hostEpoch: 1,
        actionSeq: 1,
    });
    __rooms.REST_SIGN = {
        started: true,
        restored: true,
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 5,
        players: [
            { id: 'socket-alice-old', index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
        ],
        playerSettings: existingPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: existingPayload,
        stateSnapshot: makeSnapshot({ actionSeq: 5 }),
        actionLog: [],
    };
    const socket = {
        id: 'socket-alice-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REST_SIGN',
            gameStartPayload: incomingPayload,
            stateSnapshot: makeSnapshot({ actionSeq: 1 }),
            actionLog: [],
            playerIndex: 0,
            playerName: 'Alice',
            reconnectToken: tokenAlice,
            restoreAudit: {
                schemaVersion: 1,
                roomId: 'REST_SIGN',
                signed: true,
                algorithm: 'hmac-sha256',
                keyId: 'test-key',
                signature: 'syntactic-signature-only',
                canonicalHash: 'aaaaaaaaaaaaaaaa',
                payloadHash: 'bbbbbbbbbbbbbbbb',
                createdAt: 999999999999,
            },
        });

        assert.deepStrictEqual(joined, ['REST_SIGN']);
        assert.strictEqual(__rooms.REST_SIGN.actionSeq, 5);
        assert.strictEqual(__rooms.REST_SIGN.hostEpoch, 1);
        assert.strictEqual(emitted.some(event => event.name === 'rejoinData'), true);
    } finally {
        delete __rooms.REST_SIGN;
    }
});

runTest('handleRecreateRoom は切断中ホストがいても非ホストpayloadで復元置換しない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const payload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
    };
    __rooms.REPLACE_NON_HOST = {
        started: true,
        restored: true,
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
        players: [
            { id: null, index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
            { id: null, index: 1, name: 'Bob', reconnectTokenHash: reconnectTokenHashes[1] },
        ],
        playerSettings: payload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: payload,
        stateSnapshot: makeSnapshot(),
        actionLog: [],
    };
    const socket = {
        id: 'socket-bob-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REPLACE_NON_HOST',
            gameStartPayload: Object.assign({}, payload, { hostPlayerIndex: 1, hostEpoch: 2, actionSeq: 10 }),
            stateSnapshot: makeSnapshot({ currentPlayerIndex: 0, phase: 'build', actionSeq: 10 }),
            actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 10 }],
            playerIndex: 1,
            playerName: 'Bob',
            reconnectToken: tokenBob,
        });

        assert.deepStrictEqual(joined, ['REPLACE_NON_HOST']);
        assert.strictEqual(__rooms.REPLACE_NON_HOST.hostPlayerIndex, 1);
        assert.strictEqual(__rooms.REPLACE_NON_HOST.hostEpoch, 1);
        assert.notStrictEqual(__rooms.REPLACE_NON_HOST.actionSeq, 10);
        assert.notStrictEqual(__rooms.REPLACE_NON_HOST.stateSnapshot.actionSeq, 10);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.strictEqual(emitted[0].payload.gameStartPayload, payload);
    } finally {
        delete __rooms.REPLACE_NON_HOST;
    }
});

runTest('handleRecreateRoom は接続中ホストがいる復元済みroomを非ホストpayloadで置き換えない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const oldPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
    };
    const forgedPayload = Object.assign({}, oldPayload, {
        hostPlayerIndex: 1,
        hostEpoch: 999,
        actionSeq: 999,
    });
    __rooms.REPLACE02 = {
        started: true,
        restored: true,
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
        players: [
            { id: 'socket-alice-connected', index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
        ],
        playerSettings: oldPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: oldPayload,
        stateSnapshot: makeSnapshot(),
        actionLog: [],
    };
    const socket = {
        id: 'socket-bob-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };
    __io.sockets.sockets.set('socket-alice-connected', { id: 'socket-alice-connected' });

    try {
        handleRecreateRoom(socket, {
            roomId: 'REPLACE02',
            gameStartPayload: forgedPayload,
            stateSnapshot: makeSnapshot({ currentPlayerIndex: 0, phase: 'build' }),
            actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 999 }],
            playerIndex: 1,
            playerName: 'Bob',
            reconnectToken: tokenBob,
        });

        assert.deepStrictEqual(joined, ['REPLACE02']);
        assert.strictEqual(__rooms.REPLACE02.hostPlayerIndex, 0);
        assert.strictEqual(__rooms.REPLACE02.hostEpoch, 0);
        assert.strictEqual(__rooms.REPLACE02.actionSeq, 0);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.strictEqual(emitted[0].payload.hostPlayerIndex, 0);
        assert.strictEqual(emitted[0].payload.gameStartPayload.hostPlayerIndex, 0);
    } finally {
        __io.sockets.sockets.delete('socket-alice-connected');
        delete __rooms.REPLACE02;
    }
});

runTest('handleRecreateRoom は既存roomのtokenで復元置換を認証する', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const realTokenAlice = 'token-alice-real';
    const forgedTokenAlice = 'token-alice-forged';
    const realReconnectTokenHashes = [
        crypto.createHash('sha256').update(realTokenAlice).digest('hex'),
        crypto.createHash('sha256').update('token-bob').digest('hex'),
    ];
    const oldPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes: realReconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
    };
    const forgedPayload = Object.assign({}, oldPayload, {
        reconnectTokenHashes: [
            crypto.createHash('sha256').update(forgedTokenAlice).digest('hex'),
            realReconnectTokenHashes[1],
        ],
        hostEpoch: 99,
    });
    __rooms.REPLACE_TOKEN = {
        started: true,
        restored: true,
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
        players: [
            { id: 'socket-alice-old', index: 0, name: 'Alice', reconnectTokenHash: realReconnectTokenHashes[0] },
        ],
        playerSettings: oldPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: oldPayload,
        stateSnapshot: makeSnapshot(),
        actionLog: [],
    };
    const socket = {
        id: 'socket-alice-forged',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REPLACE_TOKEN',
            gameStartPayload: forgedPayload,
            stateSnapshot: makeSnapshot({ actionSeq: 2 }),
            actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 2 }],
            playerIndex: 0,
            playerName: 'Alice',
            reconnectToken: forgedTokenAlice,
        });

        assert.deepStrictEqual(joined, []);
        assert.strictEqual(__rooms.REPLACE_TOKEN.hostEpoch, 0);
        assert.strictEqual(emitted[0].name, APP_ERROR_EVENT);
        assert.strictEqual(emitted[0].payload, 'INVALID_TOKEN');
    } finally {
        delete __rooms.REPLACE_TOKEN;
    }
});

runTest('handleRecreateRoom はsanitize後に進捗しないactionLogで既存roomを置き換えない', () => {
    const crypto = require('crypto');
    const reconnectToken = 'token-alice';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(reconnectToken).digest('hex'),
        crypto.createHash('sha256').update('token-bob').digest('hex'),
    ];
    const gameStartPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 5,
    };
    __rooms.REPLACE_SANITIZED_STALE = {
        started: true,
        restored: true,
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 5,
        players: [
            { id: null, index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
            { id: null, index: 1, name: 'Bob', reconnectTokenHash: reconnectTokenHashes[1] },
        ],
        playerSettings: gameStartPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload,
        stateSnapshot: makeSnapshot({ actionSeq: 5 }),
        actionLog: [],
    };
    const emitted = [];
    const socket = {
        id: 'socket-alice-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join() {},
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REPLACE_SANITIZED_STALE',
            gameStartPayload: Object.assign({}, gameStartPayload),
            stateSnapshot: makeSnapshot({ actionSeq: 5 }),
            actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 5 }],
            playerIndex: 0,
            playerName: 'Alice',
            reconnectToken,
        });

        assert.strictEqual(__rooms.REPLACE_SANITIZED_STALE.players[0].id, 'socket-alice-new');
        assert.strictEqual(__rooms.REPLACE_SANITIZED_STALE.stateSnapshot.actionSeq, 5);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.deepStrictEqual(emitted[0].payload.actionLog, []);
    } finally {
        delete __rooms.REPLACE_SANITIZED_STALE;
    }
});

runTest('handleRecreateRoom は gameStartPayload.actionSeq だけ新しい復元payloadでは置き換えない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update('token-bob').digest('hex'),
    ];
    const oldPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 1,
    };
    const newPayload = Object.assign({}, oldPayload, { actionSeq: 5 });
    __rooms.REPLACE_SEQ = {
        started: true,
        restored: true,
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 1,
        players: [
            { id: 'socket-alice-old', index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
        ],
        playerSettings: oldPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: oldPayload,
        stateSnapshot: makeSnapshot({ actionSeq: 1 }),
        actionLog: [],
    };
    const socket = {
        id: 'socket-alice-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REPLACE_SEQ',
            gameStartPayload: newPayload,
            stateSnapshot: makeSnapshot({ actionSeq: 1 }),
            actionLog: [],
            playerIndex: 0,
            playerName: 'Alice',
            reconnectToken: tokenAlice,
        });

        assert.deepStrictEqual(joined, ['REPLACE_SEQ']);
        assert.strictEqual(__rooms.REPLACE_SEQ.actionSeq, 1);
        assert.strictEqual(__rooms.REPLACE_SEQ.gameStartPayload.actionSeq, 1);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.strictEqual(emitted[0].payload.gameStartPayload.actionSeq, 1);
    } finally {
        delete __rooms.REPLACE_SEQ;
    }
});

runTest('restorePayloadRank は共通fixtureの最大 actionSeq を復元rankに使う', () => {
    const fixture = makeSeqRankUsesMaxFieldsFixture();

    assert.deepStrictEqual(
        restorePayloadRank(
            Object.assign({}, fixture.gameStartPayload),
            makeSnapshot(fixture.stateSnapshotOverrides),
            fixture.actionLog
        ),
        fixture.expectedRank
    );
});

runTest('restorePayloadRankDetails はrankの内訳とreplay済みaction数を返す', () => {
    const details = restorePayloadRankDetails(
        { hostEpoch: 2, actionSeq: 8 },
        { actionSeq: 10 },
        [{ action: 'nextTurn', seq: 999 }, { action: 'nextTurn', seq: 12 }]
    );

    assert.deepStrictEqual(details, {
        hostEpoch: 2,
        actionSeq: 12,
        gameStartSeq: 8,
        snapshotSeq: 10,
        logSeq: 12,
        replayedActionSeq: 12,
        replayedActionCount: 2,
        source: 'actionLog',
    });
});

runTest('restorePayloadRank は actionLog の巨大seqではなくreplay可能件数でrankする', () => {
    assert.deepStrictEqual(
        restorePayloadRank(
            { hostEpoch: 2, actionSeq: 999999 },
            { actionSeq: 4 },
            [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 999999 }]
        ),
        { hostEpoch: 2, actionSeq: 5 }
    );
});

runTest('restorePayloadRank はunsafe・負数metadataをrankへ取り込まずsafe上限を保持する', () => {
    assert.deepStrictEqual(restorePayloadRank(
        { hostEpoch: Number.MAX_VALUE, actionSeq: Number.MAX_SAFE_INTEGER + 1 },
        { actionSeq: -1 },
        []
    ), { hostEpoch: 0, actionSeq: 0 });
    assert.deepStrictEqual(restorePayloadRank(
        { hostEpoch: Number.MAX_SAFE_INTEGER, actionSeq: Number.MAX_SAFE_INTEGER },
        { actionSeq: Number.MAX_SAFE_INTEGER },
        [{ action: 'nextTurn' }]
    ), { hostEpoch: Number.MAX_SAFE_INTEGER, actionSeq: Number.MAX_SAFE_INTEGER });
});

runTest('restorePayloadRank は未知actionをreplay可能件数に含めない', () => {
    const details = restorePayloadRankDetails(
        { hostEpoch: 1, actionSeq: 20 },
        { actionSeq: 4 },
        [
            { action: 'unknownAction', data: {}, playerIndex: 0, seq: 5 },
            { action: 'nextTurn', data: {}, playerIndex: 0, seq: 6 },
        ]
    );

    assert.strictEqual(details.replayedActionCount, 1);
    assert.strictEqual(details.actionSeq, 5);
});

runTest('restorePayloadRank action allowlist は GAME_ACTION_REGISTRY と同期する', () => {
    const runtime = loadGameRuntime();
    const actions = Object.keys(runtime.GAME_ACTION_REGISTRY || {});
    assert.ok(actions.length > 0);
    for (const action of actions) {
        assert.strictEqual(isRestoreRankAction({ action }), true, action);
    }
    assert.strictEqual(isRestoreRankAction({ action: 'unknownAction' }), false);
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

runTest('handleRecreateRoom はhuman reconnectTokenHash欠落を拒否しCPU空hashは許容する', () => {
    const crypto = require('crypto');
    const reconnectToken = 'token-host';
    const goodHostHash = crypto.createHash('sha256').update(reconnectToken).digest('hex');
    const badEmitted = [];
    handleRecreateRoom({
        id: 'socket-host-bad',
        emit(name, payload) { badEmitted.push({ name, payload }); },
        join() {},
    }, {
        roomId: 'REST_BAD_HASHES',
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            reconnectTokenHashes: [goodHostHash, ''],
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
    assert.strictEqual(__rooms.REST_BAD_HASHES, undefined);
    assert.strictEqual(badEmitted[0].name, APP_ERROR_EVENT);

    const goodEmitted = [];
    const joined = [];
    handleRecreateRoom({
        id: 'socket-host-good',
        emit(name, payload) { goodEmitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    }, signedRestorePayload({
        roomId: 'REST_CPU_EMPTY_HASH',
        gameStartPayload: {
            playerNames: ['Alice', 'CPU'],
            playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'normal' }],
            reconnectTokenHashes: [goodHostHash, ''],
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
    }));

    try {
        assert.deepStrictEqual(joined, ['REST_CPU_EMPTY_HASH']);
        assert.strictEqual(goodEmitted[0].name, 'rejoinData');
    } finally {
        delete __rooms.REST_CPU_EMPTY_HASH;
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

runTest('handleRecreateRoom は共通fixtureの最大 actionSeq を復元rankに使う', () => {
    const fixture = makeSeqRankUsesMaxFieldsFixture();
    const emitted = [];
    const joined = [];
    const oldPayload = Object.assign({}, fixture.gameStartPayload, {
        hostEpoch: fixture.expectedRank.hostEpoch,
        actionSeq: fixture.expectedRank.actionSeq - 1,
    });
    __rooms.RESTORE_SEQ_FIXTURE = {
        started: true,
        restored: true,
        hostPlayerIndex: fixture.playerIndex,
        hostEpoch: oldPayload.hostEpoch,
        actionSeq: oldPayload.actionSeq,
        players: [
            {
                id: 'socket-alice-old',
                index: fixture.playerIndex,
                name: fixture.playerName,
                reconnectTokenHash: fixture.gameStartPayload.reconnectTokenHashes[fixture.playerIndex],
            },
        ],
        playerSettings: oldPayload.playerSettings,
        maxPlayers: oldPayload.playerNames.length,
        gameStartPayload: oldPayload,
        stateSnapshot: makeSnapshot({ actionSeq: oldPayload.actionSeq }),
        actionLog: [],
    };
    const socket = {
        id: 'socket-alice-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload({
            roomId: 'RESTORE_SEQ_FIXTURE',
            gameStartPayload: Object.assign({}, fixture.gameStartPayload),
            stateSnapshot: makeSnapshot(fixture.stateSnapshotOverrides),
            actionLog: fixture.actionLog,
            playerIndex: fixture.playerIndex,
            playerName: fixture.playerName,
            reconnectToken: fixture.reconnectToken,
        }));

        assert.deepStrictEqual(joined, ['RESTORE_SEQ_FIXTURE']);
        assert.strictEqual(__rooms.RESTORE_SEQ_FIXTURE.hostEpoch, fixture.expectedRank.hostEpoch);
        assert.strictEqual(__rooms.RESTORE_SEQ_FIXTURE.actionSeq, fixture.expectedRank.actionSeq);
        assert.strictEqual(__rooms.RESTORE_SEQ_FIXTURE.stateSnapshot.actionSeq, fixture.expectedRank.actionSeq);
        assert.strictEqual(emitted[0].payload.gameStartPayload.actionSeq, fixture.expectedRank.actionSeq);
    } finally {
        delete __rooms.RESTORE_SEQ_FIXTURE;
    }
});

runTest('handleRecreateRoom は新しい復元payloadが壊れていれば既存roomを残す', () => {
    const crypto = require('crypto');
    const emitted = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const oldPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 1,
        hostEpoch: 0,
        actionSeq: 0,
    };
    const newPayload = Object.assign({}, oldPayload, {
        hostPlayerIndex: 1,
        hostEpoch: 1,
        actionSeq: 1,
    });
    const originalRoom = {
        started: true,
        restored: true,
        hostPlayerIndex: 1,
        hostEpoch: 0,
        actionSeq: 0,
        players: [
            { id: 'socket-bob-old', index: 1, name: 'Bob', reconnectTokenHash: reconnectTokenHashes[1] },
        ],
        playerSettings: oldPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: oldPayload,
        stateSnapshot: makeSnapshot(),
        actionLog: [],
    };
    __rooms.REPLACE_BAD = originalRoom;
    const socket = {
        id: 'socket-bob-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join() { throw new Error('壊れた復元payloadではjoinしない'); },
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REPLACE_BAD',
            gameStartPayload: newPayload,
            stateSnapshot: makeSnapshot(),
            actionLog: [{ action: 'unknownAction', data: {}, playerIndex: 0, seq: 1 }],
            playerIndex: 1,
            playerName: 'Bob',
            reconnectToken: tokenBob,
        });

        assert.strictEqual(__rooms.REPLACE_BAD, originalRoom);
        assert.ok(emitted.some(e => e.name === APP_ERROR_EVENT && e.payload === '復元データが壊れています'));
    } finally {
        delete __rooms.REPLACE_BAD;
    }
});

runTest('handleRecreateRoom は稼働中roomを新しい復元payloadで置き換えない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const payload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
    };
    __rooms.LIVE01 = {
        started: true,
        restored: false,
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
        players: [
            { id: 'socket-alice-live', index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
            { id: null, index: 1, name: 'Bob', reconnectTokenHash: reconnectTokenHashes[1] },
        ],
        playerSettings: payload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: payload,
        stateSnapshot: makeSnapshot(),
        actionLog: [],
    };
    const socket = {
        id: 'socket-bob-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'LIVE01',
            gameStartPayload: Object.assign({}, payload, { hostPlayerIndex: 1, hostEpoch: 10, actionSeq: 10 }),
            stateSnapshot: makeSnapshot({ currentPlayerIndex: 0, phase: 'build', actionSeq: 10 }),
            actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 10 }],
            playerIndex: 1,
            playerName: 'Bob',
            reconnectToken: tokenBob,
        });

        assert.deepStrictEqual(joined, ['LIVE01']);
        assert.strictEqual(__rooms.LIVE01.restored, false);
        assert.notStrictEqual(__rooms.LIVE01.gameStartPayload.hostEpoch, 10);
        assert.notStrictEqual(__rooms.LIVE01.stateSnapshot.actionSeq, 10);
        assert.strictEqual(emitted[0].payload.gameStartPayload, __rooms.LIVE01.gameStartPayload);
    } finally {
        delete __rooms.LIVE01;
    }
});

runTest('handleRecreateRoom は同一hostEpochの別ホストpayloadで復元済みroomを置き換えない', () => {
    const crypto = require('crypto');
    const emitted = [];
    const joined = [];
    const tokenAlice = 'token-alice';
    const tokenBob = 'token-bob';
    const reconnectTokenHashes = [
        crypto.createHash('sha256').update(tokenAlice).digest('hex'),
        crypto.createHash('sha256').update(tokenBob).digest('hex'),
    ];
    const existingPayload = {
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        reconnectTokenHashes,
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        hostPlayerIndex: 1,
        hostEpoch: 2,
        actionSeq: 5,
    };
    __rooms.REST_SAME_EPOCH_HOST = {
        started: true,
        restored: true,
        hostPlayerIndex: 1,
        hostEpoch: 2,
        actionSeq: 5,
        players: [
            { id: null, index: 0, name: 'Alice', reconnectTokenHash: reconnectTokenHashes[0] },
            { id: 'socket-bob-live', index: 1, name: 'Bob', reconnectTokenHash: reconnectTokenHashes[1] },
        ],
        playerSettings: existingPayload.playerSettings,
        maxPlayers: 2,
        gameStartPayload: existingPayload,
        stateSnapshot: makeSnapshot({ actionSeq: 5 }),
        actionLog: [],
    };
    const socket = {
        id: 'socket-alice-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, {
            roomId: 'REST_SAME_EPOCH_HOST',
            gameStartPayload: Object.assign({}, existingPayload, {
                hostPlayerIndex: 0,
                hostEpoch: 2,
                actionSeq: 10,
            }),
            stateSnapshot: makeSnapshot({ currentPlayerIndex: 0, phase: 'build', actionSeq: 10 }),
            actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 10 }],
            playerIndex: 0,
            playerName: 'Alice',
            reconnectToken: tokenAlice,
        });

        assert.deepStrictEqual(joined, ['REST_SAME_EPOCH_HOST']);
        assert.notStrictEqual(__rooms.REST_SAME_EPOCH_HOST.actionSeq, 10);
        assert.notStrictEqual(__rooms.REST_SAME_EPOCH_HOST.stateSnapshot.actionSeq, 10);
        assert.strictEqual(emitted[0].name, 'rejoinData');
        assert.strictEqual(emitted[0].payload.gameStartPayload, __rooms.REST_SAME_EPOCH_HOST.gameStartPayload);
    } finally {
        delete __rooms.REST_SAME_EPOCH_HOST;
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
