require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    APP_ERROR_EVENT,
    RESTORE_PAYLOAD_LIMITS,
    validateRestorePayloadLimits,
    handleRecreateRoom,
    __rooms,
} = require('../../../server');
const { runTest, signedRestorePayload, makeSnapshot } = require('../../helpers/server-runtime');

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
