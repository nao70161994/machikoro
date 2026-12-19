require('../../helpers/restore-test-env');
const assert = require('assert');
const { buildRestoredHumanPlayers, handleRecreateRoom, __rooms } = require('../../../server');
const { runTest, signedRestorePayload, makeSnapshot } = require('../../helpers/server-runtime');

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
