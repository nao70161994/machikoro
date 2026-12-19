require('../../helpers/restore-test-env');
const assert = require('assert');
const { handleRecreateRoom, hostlessRestoreRoomLogId, hostlessRestoreDiagnostic, __rooms } = require('../../../server');
const { runTest, signedRestorePayload, makeSnapshot } = require('../../helpers/server-runtime');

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
