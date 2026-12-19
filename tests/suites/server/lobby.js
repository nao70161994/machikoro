require('../../helpers/restore-test-env');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
    APP_ERROR_EVENT,
    sanitizeName,
    ALLOWED_RL_MODEL_IDS,
    ALLOWED_RL_MODEL_DIGESTS,
    normalizePlayerSettings,
    hasInvalidOnlineRlModelSettings,
    normalizeCpuSpeed,
    normalizeEnabledCards,
    countRoomHumanSlots,
    buildGameStartPlayerNames,
    shuffledPlayerOrder,
    roomClientVersions,
    roomHostlessRestoreCapabilities,
    buildGameStartPayload,
    markRoomGameStarted,
    handleRecreateRoom,
    buildPlayerList,
    checkGameStart,
    __rooms,
} = require('../../../server');
const { runTest, makeSnapshot } = require('../../helpers/server-runtime');

// ===== sanitizeName =====
runTest('sanitizeName がHTMLタグ・特殊文字を除去し20文字に制限する', () => {
    assert.strictEqual(sanitizeName('<b>name</b>'), 'bname/b');
    assert.strictEqual(sanitizeName('a'.repeat(25)), 'a'.repeat(20));
    assert.strictEqual(sanitizeName('  Alice  '), 'Alice');
    assert.strictEqual(sanitizeName(null), '');
    assert.strictEqual(sanitizeName('<>&"\'`'), '');
});

runTest('handleRecreateRoom は未sanitizeの復元playerNameを拒否する', () => {
    const crypto = require('crypto');
    const reconnectToken = 'token-host';
    const emitted = [];
    handleRecreateRoom({
        id: 'socket-host-name',
        emit(name, payload) { emitted.push({ name, payload }); },
        join() {},
    }, {
        roomId: 'REST_BAD_NAME',
        gameStartPayload: {
            playerNames: ['Alice<script>', 'Bob'],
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
        playerName: 'Alice<script>',
        reconnectToken,
    });

    assert.strictEqual(__rooms.REST_BAD_NAME, undefined);
    assert.strictEqual(emitted[0].name, APP_ERROR_EVENT);
});

runTest('normalizePlayerSettings は5人以上のrl CPUを維持する', () => {
    const settings = normalizePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'cpu', difficulty: 'weak' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'human', difficulty: 'normal' },
    ], 5);

    assert.deepStrictEqual(settings, [
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'cpu', difficulty: 'weak' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'human', difficulty: 'normal' },
    ]);
});

runTest('normalizePlayerSettings はrl model idを保持する', () => {
    const settings = normalizePlayerSettings([
        { type: 'cpu', difficulty: 'rl', rlModelId: 'self-only-4p-h256-lr1e5-5000-seed103' },
        { type: 'human' },
    ], 2);

    assert.strictEqual(settings[0].difficulty, 'rl');
    assert.strictEqual(settings[0].rlModelId, 'self-only-4p-h256-lr1e5-5000-seed103');
});

runTest('normalizePlayerSettings は不正なrl model idを保持しない', () => {
    const settings = normalizePlayerSettings([
        { type: 'cpu', difficulty: 'rl', rlModelId: 'unknown-model' },
    ], 1);

    assert.strictEqual(settings[0].difficulty, 'rl');
    assert.strictEqual(settings[0].rlModelId, undefined);
});

runTest('hasInvalidOnlineRlModelSettings はrl model id未指定を拒否対象にする', () => {
    assert.strictEqual(hasInvalidOnlineRlModelSettings([
        { type: 'cpu', difficulty: 'rl' },
        { type: 'human', difficulty: 'normal' },
    ]), true);
    assert.strictEqual(hasInvalidOnlineRlModelSettings([
        {
            type: 'cpu',
            difficulty: 'rl',
            rlModelId: 'self-only-4p-h256-lr1e5-5000-seed103',
            rlModelSha256: ALLOWED_RL_MODEL_DIGESTS.get('self-only-4p-h256-lr1e5-5000-seed103'),
        },
    ]), false);
});

runTest('server のRLモデル許可リストは portfolio と一致する', () => {
    const context = {};
    vm.createContext(context);
    vm.runInContext(`${fs.readFileSync(path.join(__dirname, '../../..', 'js', 'rlModelCatalog.js'), 'utf8')}\n${fs.readFileSync(path.join(__dirname, '../../..', 'js', 'RLModelPortfolio.js'), 'utf8')}\nthis.__portfolioIds = RLModelPortfolio.models.map(model => model.id);`, context);
    const portfolioIds = Array.from(context.__portfolioIds).sort();
    assert.deepStrictEqual([...ALLOWED_RL_MODEL_IDS].sort(), portfolioIds);
    assert.deepStrictEqual(
        [...ALLOWED_RL_MODEL_DIGESTS.entries()].sort(([left], [right]) => left.localeCompare(right)),
        Object.entries(context.RLModelCatalog.modelDigests).sort(([left], [right]) => left.localeCompare(right)),
    );
});

runTest('normalizePlayerSettings は4人以下ならrl CPUを維持する', () => {
    const settings = normalizePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
    ], 4);

    assert.strictEqual(settings[1].difficulty, 'rl');
    assert.strictEqual(settings.length, 4);
    assert.deepStrictEqual(settings[2], { type: 'human', difficulty: 'normal' });
    assert.deepStrictEqual(settings[3], { type: 'human', difficulty: 'normal' });
});

runTest('normalizePlayerSettings は不正difficultyをnormalへ倒す', () => {
    const settings = normalizePlayerSettings([
        { type: 'cpu', difficulty: 'evil' },
    ], 2);

    assert.deepStrictEqual(settings[0], { type: 'cpu', difficulty: 'normal' });
    assert.deepStrictEqual(settings[1], { type: 'human', difficulty: 'normal' });
});

runTest('normalizeCpuSpeed は非数値と極端値を安全範囲へ丸める', () => {
    assert.strictEqual(normalizeCpuSpeed('bad'), 1500);
    assert.strictEqual(normalizeCpuSpeed(-10), 0);
    assert.strictEqual(normalizeCpuSpeed(999999), 5000);
    assert.strictEqual(normalizeCpuSpeed(1234.9), 1234);
});

runTest('normalizeEnabledCards は既知カード名配列だけを採用する', () => {
    assert.deepStrictEqual(normalizeEnabledCards(['麦畑', '存在しないカード']), ['麦畑']);
    assert.ok(normalizeEnabledCards({}).includes('麦畑'));
    assert.ok(normalizeEnabledCards([]).includes('麦畑'));
});

runTest('buildPlayerList は CPU と待機中プレイヤーを設定に応じて表示する', () => {
    const room = {
        playerSettings: [
            { type: 'human' },
            { type: 'cpu', difficulty: 'normal' },
            { type: 'human' },
        ],
        players: [
            { index: 0, name: 'Alice' },
        ],
    };
    assert.deepStrictEqual(buildPlayerList(room), ['Alice', 'CPU（普）', '待機中...']);
});

runTest('buildPlayerList は rl と expert のCPU表示を区別する', () => {
    const room = {
        playerSettings: [
            { type: 'cpu', difficulty: 'rl' },
            { type: 'cpu', difficulty: 'expert' },
        ],
        players: [],
    };
    assert.deepStrictEqual(buildPlayerList(room), ['CPU（学）', 'CPU（最強）']);
});

runTest('buildPlayerList は設定がないルームで参加者名をそのまま返す', () => {
    const room = {
        playerSettings: [],
        players: [{ name: 'Alice' }, { name: 'Bob' }],
    };
    assert.deepStrictEqual(buildPlayerList(room), ['Alice', 'Bob']);
});

runTest('buildGameStartPayload は開始payloadの名前・順番・version・token hashを組み立てる', () => {
    const io = {
        sockets: {
            sockets: new Map([
                ['s1', { clientVersion: 'v-host', hostlessRestoreVersion: 1 }],
                ['s2', { clientVersion: '', hostlessRestoreVersion: 1 }],
            ]),
        },
    };
    const room = {
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        players: [
            { id: 's1', index: 1, name: 'Alice', reconnectToken: 'token-a' },
            { id: 's2', index: 2, name: 'Bob', reconnectToken: 'token-b' },
        ],
        hostPlayerIndex: 1,
        hostEpoch: 4,
        actionSeq: 8,
        maxPlayers: 3,
        playerSettings: [
            { type: 'cpu', difficulty: 'normal' },
            { type: 'human', difficulty: 'normal' },
            { type: 'human', difficulty: 'normal' },
        ],
        cpuSpeed: 1200,
    };

    assert.strictEqual(countRoomHumanSlots(room), 2);
    assert.deepStrictEqual(buildGameStartPlayerNames(room), ['CPU1（普）', 'Alice', 'Bob']);
    assert.deepStrictEqual(shuffledPlayerOrder(['A', 'B', 'C'], () => 0), [1, 2, 0]);
    assert.deepStrictEqual(roomClientVersions(io, room), ['v-host', 'unknown']);
    assert.deepStrictEqual(roomHostlessRestoreCapabilities(io, room, ['CPU1（普）', 'Alice', 'Bob']), [0, 1, 1]);

    const payload = buildGameStartPayload(io, room, () => 0);
    assert.deepStrictEqual(payload.playerNames, ['CPU1（普）', 'Alice', 'Bob']);
    assert.deepStrictEqual(payload.playerOrder, [1, 2, 0]);
    assert.deepStrictEqual(payload.versions, ['v-host', 'unknown']);
    assert.strictEqual(payload.reconnectTokenHashes[0], '');
    assert.ok(payload.reconnectTokenHashes[1]);
    assert.ok(payload.reconnectTokenHashes[2]);
    assert.strictEqual(payload.hostEpoch, 4);
    assert.strictEqual(payload.actionSeq, 8);
    assert.deepStrictEqual(payload.hostlessRestoreCapabilities, [0, 1, 1]);
    assert.strictEqual(payload.hostlessRestoreGeneration, 0);
    assert.strictEqual(payload.hostlessRestoreCount, 0);
});

runTest('markRoomGameStarted は開始時の復元状態を初期化する', () => {
    const room = {
        started: false,
        gameStartPayload: null,
        stateSnapshot: { actionSeq: 4 },
        actionLog: [{ action: 'rollDice' }],
        lastUndoState: { state: {} },
        canonicalMirror: { stale: true },
        lastTouchedAt: 0,
    };
    const payload = { playerNames: ['Alice', 'CPU1'], actionSeq: 0 };

    markRoomGameStarted(room, payload, 12345);

    assert.strictEqual(room.started, true);
    assert.strictEqual(room.gameStartPayload, payload);
    assert.strictEqual(room.stateSnapshot, null);
    assert.deepStrictEqual(room.actionLog, []);
    assert.strictEqual(room.lastUndoState, null);
    assert.ok(room.canonicalMirror);
    assert.strictEqual(room.canonicalMirror.game.players.length, 2);
    assert.strictEqual(room.canonicalMirrorActionSeq, 0);
    assert.strictEqual(room.canonicalMirrorActionLogLength, 0);
    assert.strictEqual(room.lastTouchedAt, 12345);
});

runTest('checkGameStart は人間枠が揃うと gameStart を送る', () => {
    const roomId = 'ROOM01';
    const emitted = [];
    const io = {
        sockets: {
            sockets: new Map([
                ['s1', { clientVersion: 'v1' }],
            ]),
        },
        to(targetRoomId) {
            return {
                emit(name, payload) {
                    emitted.push({ targetRoomId, name, payload });
                },
            };
        },
    };
    const room = {
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        players: [{ id: 's1', index: 0, name: 'Alice' }],
        hostPlayerIndex: 0,
        maxPlayers: 2,
        playerSettings: [
            { type: 'human' },
            { type: 'cpu', difficulty: 'strong' },
        ],
        cpuSpeed: 1500,
        started: false,
    };
    const realNow = Date.now;
    const realRandom = Math.random;
    Date.now = () => 12345;
    Math.random = () => 0;
    try {
        __rooms[roomId] = room;
        checkGameStart(io, roomId);

        assert.strictEqual(room.started, true);
        assert.strictEqual(room.gameStartPayload.playerNames[0], 'Alice');
        assert.strictEqual(room.gameStartPayload.playerNames[1], 'CPU1（強）');
        assert.deepStrictEqual(room.gameStartPayload.playerOrder, [1, 0]);
        assert.deepStrictEqual(room.gameStartPayload.versions, ['v1']);
        assert.strictEqual(room.lastTouchedAt, 12345);
        assert.deepStrictEqual(emitted, [{
            targetRoomId: roomId,
            name: 'gameStart',
            payload: room.gameStartPayload,
        }]);
    } finally {
        delete __rooms[roomId];
        Math.random = realRandom;
        Date.now = realNow;
    }
});

runTest('checkGameStart は5人CPU混在でRLを維持したpayloadを開始する', () => {
    const roomId = 'ROOM05';
    const emitted = [];
    const io = {
        sockets: {
            sockets: new Map([
                ['s1', { clientVersion: 'v-host' }],
                ['s2', { clientVersion: 'v-guest' }],
            ]),
        },
        to(targetRoomId) {
            return {
                emit(name, payload) {
                    emitted.push({ targetRoomId, name, payload });
                },
            };
        },
    };
    const room = {
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        players: [
            { id: 's1', index: 2, name: 'Host', reconnectToken: 'token-host' },
            { id: 's2', index: 4, name: 'Guest', reconnectToken: 'token-guest' },
        ],
        hostPlayerIndex: 2,
        maxPlayers: 5,
        playerSettings: normalizePlayerSettings([
            { type: 'cpu', difficulty: 'rl' },
            { type: 'cpu', difficulty: 'strong' },
            { type: 'human', difficulty: 'normal' },
            { type: 'cpu', difficulty: 'rl' },
            { type: 'human', difficulty: 'normal' },
        ], 5),
        cpuSpeed: 1500,
        started: false,
    };
    const realRandom = Math.random;
    Math.random = () => 0;
    try {
        __rooms[roomId] = room;
        checkGameStart(io, roomId);

        assert.strictEqual(room.started, true);
        assert.deepStrictEqual(room.gameStartPayload.playerNames, [
            'CPU1（学）',
            'CPU2（強）',
            'Host',
            'CPU3（学）',
            'Guest',
        ]);
        assert.deepStrictEqual(room.gameStartPayload.playerSettings.map(s => s.difficulty), [
            'rl',
            'strong',
            'normal',
            'rl',
            'normal',
        ]);
        assert.deepStrictEqual(room.gameStartPayload.playerOrder, [1, 2, 3, 4, 0]);
        assert.deepStrictEqual(room.gameStartPayload.versions, ['v-host', 'v-guest']);
        assert.strictEqual(room.gameStartPayload.reconnectTokenHashes[0], '');
        assert.ok(room.gameStartPayload.reconnectTokenHashes[2]);
        assert.strictEqual(room.gameStartPayload.reconnectTokenHashes[3], '');
        assert.ok(room.gameStartPayload.reconnectTokenHashes[4]);
        assert.deepStrictEqual(emitted, [{
            targetRoomId: roomId,
            name: 'gameStart',
            payload: room.gameStartPayload,
        }]);
    } finally {
        delete __rooms[roomId];
        Math.random = realRandom;
    }
});

runTest('checkGameStart は人間枠が不足している間は開始しない', () => {
    const roomId = 'ROOM02';
    const emitted = [];
    const io = {
        sockets: { sockets: new Map() },
        to(targetRoomId) {
            return {
                emit(name, payload) {
                    emitted.push({ targetRoomId, name, payload });
                },
            };
        },
    };
    __rooms[roomId] = {
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        players: [{ id: 's1', index: 0, name: 'Alice' }],
        hostPlayerIndex: 0,
        maxPlayers: 3,
        playerSettings: [
            { type: 'human' },
            { type: 'human' },
            { type: 'cpu', difficulty: 'normal' },
        ],
        cpuSpeed: 1500,
        started: false,
    };
    try {
        checkGameStart(io, roomId);
        assert.strictEqual(__rooms[roomId].started, false);
        assert.deepStrictEqual(emitted, []);
        assert.strictEqual(__rooms[roomId].gameStartPayload, undefined);
    } finally {
        delete __rooms[roomId];
    }
});

runTest('buildGameStartPayload は明示flag時だけ全human共通schema metadataを加える', () => {
    const capabilities = { actionVersions: [0, 1], snapshotVersions: [0, 1] };
    const io = { sockets: { sockets: new Map() } };
    const room = {
        enabledCards: ['麦畑'], enabledLandmarks: ['駅'],
        players: [
            { id: 's1', index: 0, name: 'Alice', reconnectToken: 'a', gameSchemaCapabilities: capabilities },
            { id: 's2', index: 1, name: 'Bob', reconnectToken: 'b', gameSchemaCapabilities: capabilities },
        ],
        hostPlayerIndex: 0, maxPlayers: 2,
        playerSettings: [{ type: 'human' }, { type: 'human' }], cpuSpeed: 1500,
    };
    const disabled = buildGameStartPayload(io, room, () => 0, { gameSchemaNegotiationEnabled: false });
    const enabled = buildGameStartPayload(io, room, () => 0, { gameSchemaNegotiationEnabled: true });
    assert.strictEqual(Object.prototype.hasOwnProperty.call(disabled, 'gameSchema'), false);
    assert.deepStrictEqual(enabled.gameSchema, { actionVersion: 1, snapshotVersion: 1 });
    room.players[1].gameSchemaCapabilities = null;
    assert.deepStrictEqual(
        buildGameStartPayload(io, room, () => 0, { gameSchemaNegotiationEnabled: true }).gameSchema,
        { actionVersion: 0, snapshotVersion: 0 }
    );
});
