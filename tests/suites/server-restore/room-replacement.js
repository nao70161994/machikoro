require('../../helpers/restore-test-env');
const assert = require('assert');
const { APP_ERROR_EVENT, handleRecreateRoom, __rooms, __io } = require('../../../server');
const { runTest, signedRestorePayload, makeSnapshot } = require('../../helpers/server-runtime');
const { RESTORE_TOKENS, hashToken } = require('../../helpers/online-restore-fixtures');

const [tokenAlice, tokenBob] = RESTORE_TOKENS;

function makeRoomStartPayload(reconnectTokenHashes, overrides = {}) {
    return {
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
        ...overrides,
    };
}

runTest('handleRecreateRoom はより新しい hostEpoch の復元payloadで古い復元済みroomを置き換える', () => {
    const emitted = [];
    const joined = [];
    const reconnectTokenHashes = RESTORE_TOKENS.map(hashToken);
    const oldPayload = makeRoomStartPayload(reconnectTokenHashes);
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
    const emitted = [];
    const joined = [];
    const reconnectTokenHashes = RESTORE_TOKENS.map(hashToken);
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
    const emitted = [];
    const joined = [];
    const reconnectTokenHashes = RESTORE_TOKENS.map(hashToken);
    const payload = makeRoomStartPayload(reconnectTokenHashes);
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
    const emitted = [];
    const joined = [];
    const reconnectTokenHashes = RESTORE_TOKENS.map(hashToken);
    const oldPayload = makeRoomStartPayload(reconnectTokenHashes);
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
    const emitted = [];
    const joined = [];
    const realTokenAlice = 'token-alice-real';
    const forgedTokenAlice = 'token-alice-forged';
    const realReconnectTokenHashes = [
        hashToken(realTokenAlice),
        hashToken('token-bob'),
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
            hashToken(forgedTokenAlice),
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
    const reconnectToken = 'token-alice';
    const reconnectTokenHashes = [
        hashToken(reconnectToken),
        hashToken('token-bob'),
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
    const emitted = [];
    const joined = [];
    const reconnectTokenHashes = [
        hashToken(tokenAlice),
        hashToken('token-bob'),
    ];
    const oldPayload = makeRoomStartPayload(reconnectTokenHashes, { actionSeq: 1 });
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

runTest('handleRecreateRoom は新しい復元payloadが壊れていれば既存roomを残す', () => {
    const emitted = [];
    const reconnectTokenHashes = RESTORE_TOKENS.map(hashToken);
    const oldPayload = makeRoomStartPayload(reconnectTokenHashes, { hostPlayerIndex: 1 });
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
    const emitted = [];
    const joined = [];
    const reconnectTokenHashes = RESTORE_TOKENS.map(hashToken);
    const payload = makeRoomStartPayload(reconnectTokenHashes);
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
    const emitted = [];
    const joined = [];
    const reconnectTokenHashes = RESTORE_TOKENS.map(hashToken);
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
