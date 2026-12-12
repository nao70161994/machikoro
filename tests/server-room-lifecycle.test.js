'use strict';

const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const makeRoomLifecycle = require('../server/roomLifecycle');
const makeRoomProjection = require('../server/roomProjection');
const {
    ROOM_LIFECYCLE_LIMITS,
    isRoomExpired,
    cleanupExpiredRooms,
    canCreateRoomForSocket,
    markCreateRoomForSocket,
    createRoomRateKeyForSocket,
    canCreateRoomForRateKey,
    markCreateRoomForRateKey,
    isSocketInActiveRoom,
    validateSocketCanEnterRoom,
    validateCreateRoomLifecycle,
    generateRoomId,
    isValidRoomId,
} = require('../server');

runTest('generateRoomId は紛らわしい文字を含まない6文字IDを生成する', () => {
    for (let i = 0; i < 200; i++) {
        const roomId = generateRoomId();
        assert.match(roomId, /^[2-9A-HJ-NP-Z]{6}$/);
        assert(!/[01IO]/.test(roomId));
    }
});

runTest('isValidRoomId は prototype key と危険形式を拒否する', () => {
    assert.strictEqual(isValidRoomId('REST_EMPTY_SETTINGS'), true);
    assert.strictEqual(isValidRoomId('ABC-123_foo'), true);
    for (const roomId of ['__proto__', 'constructor', 'prototype', 'bad space', 'x'.repeat(65), '', null, {}]) {
        assert.strictEqual(isValidRoomId(roomId), false);
    }
});

runTest('cleanupExpiredRooms は未開始roomをTTLで削除し新しいroomを残す', () => {
    const now = ROOM_LIFECYCLE_LIMITS.pendingRoomTtlMs * 2;
    const targetRooms = {
        oldPending: { started: false, createdAt: now - ROOM_LIFECYCLE_LIMITS.pendingRoomTtlMs - 1, lastTouchedAt: now - ROOM_LIFECYCLE_LIMITS.pendingRoomTtlMs - 1 },
        freshPending: { started: false, createdAt: now - ROOM_LIFECYCLE_LIMITS.pendingRoomTtlMs + 1, lastTouchedAt: now - ROOM_LIFECYCLE_LIMITS.pendingRoomTtlMs + 1 },
    };

    assert.strictEqual(isRoomExpired(targetRooms.oldPending, now), true);
    assert.strictEqual(isRoomExpired(targetRooms.freshPending, now), false);
    assert.strictEqual(cleanupExpiredRooms(now, targetRooms), 1);
    assert.strictEqual(targetRooms.oldPending, undefined);
    assert.ok(targetRooms.freshPending);
});

runTest('cleanupExpiredRooms は開始済みroomの既存TTLを維持する', () => {
    const now = ROOM_LIFECYCLE_LIMITS.startedRoomTtlMs * 2;
    const targetRooms = {
        oldStarted: { started: true, lastTouchedAt: now - ROOM_LIFECYCLE_LIMITS.startedRoomTtlMs - 1 },
        freshStarted: { started: true, lastTouchedAt: now - ROOM_LIFECYCLE_LIMITS.startedRoomTtlMs + 1 },
    };

    assert.strictEqual(cleanupExpiredRooms(now, targetRooms), 1);
    assert.strictEqual(targetRooms.oldStarted, undefined);
    assert.ok(targetRooms.freshStarted);
});

runTest('validateCreateRoomLifecycle は期限切れroomを掃除してから上限を判定する', () => {
    const now = 3000000;
    const targetRooms = {};
    for (let i = 0; i < ROOM_LIFECYCLE_LIMITS.maxRooms - 1; i++) {
        targetRooms[`fresh${i}`] = { started: false, createdAt: now, lastTouchedAt: now };
    }
    targetRooms.expired = { started: false, createdAt: now - ROOM_LIFECYCLE_LIMITS.pendingRoomTtlMs - 1, lastTouchedAt: now - ROOM_LIFECYCLE_LIMITS.pendingRoomTtlMs - 1 };

    assert.deepStrictEqual(validateCreateRoomLifecycle({}, now, targetRooms), { ok: true });
    assert.strictEqual(targetRooms.expired, undefined);

    targetRooms.full = { started: false, createdAt: now, lastTouchedAt: now };
    assert.strictEqual(validateCreateRoomLifecycle({}, now, targetRooms).ok, false);
});

runTest('room projectionとlifecycleは開始payload投影とhost候補判定を分担する', () => {
    const lifecycle = makeRoomLifecycle({
        limits: ROOM_LIFECYCLE_LIMITS,
        defaultRooms: {},
    });
    const projection = makeRoomProjection({
        cpuDifficultyLabel: difficulty => ({ strong: '強', rl: '学' }[difficulty] || '普'),
        hashReconnectToken: token => 'hash:' + token,
    });
    const room = {
        maxPlayers: 4,
        playerSettings: [
            { type: 'cpu', difficulty: 'rl' },
            { type: 'human' },
            { type: 'cpu', difficulty: 'strong' },
            { type: 'human' },
        ],
        players: [
            { id: 'socket-a', index: 1, name: 'Alice', reconnectToken: 'ta' },
            { id: 'socket-b', index: 3, name: 'Bob', reconnectToken: 'tb' },
            { id: 'socket-stale', index: 9, name: 'Ghost' },
        ],
    };

    assert.deepStrictEqual(projection.buildPlayerList(room), ['CPU（学）', 'Alice', 'CPU（強）', 'Bob']);
    assert.strictEqual(projection.countRoomHumanSlots(room), 2);
    assert.deepStrictEqual(projection.buildGameStartPlayerNames(room), ['CPU1（学）', 'Alice', 'CPU2（強）', 'Bob']);
    assert.deepStrictEqual(projection.roomClientVersions(new Map([['socket-a', { clientVersion: 'v-a' }]]), room), ['v-a', 'unknown', 'unknown']);
    assert.deepStrictEqual(projection.roomReconnectTokenHashes(room, ['CPU1（学）', 'Alice', 'CPU2（強）', 'Bob']), ['', 'hash:ta', '', 'hash:tb']);
    assert.deepStrictEqual(
        lifecycle.getRemainingConnectedPlayers(room, new Map([['socket-b', {}]]), 'socket-a').map(player => player.index),
        [3]
    );
    assert.deepStrictEqual(projection.shuffledPlayerOrder(['A', 'B', 'C'], () => 0), [1, 2, 0]);
});

runTest('room lifecycle は同じsocketの別room入室を拒否する', () => {
    const rooms = {
        OLDROOM: { started: false, players: [{ id: 'socket-1', index: 0 }] },
        TARGET: { started: false, players: [] },
    };
    const socket = { id: 'socket-1', roomId: 'OLDROOM' };

    assert.strictEqual(isSocketInActiveRoom(socket, rooms), true);
    assert.deepStrictEqual(validateSocketCanEnterRoom(socket, 'TARGET', rooms), {
        ok: false,
        message: 'すでに別のルームに参加しています',
    });
    assert.deepStrictEqual(validateCreateRoomLifecycle(socket, 4000000, rooms), {
        ok: false,
        message: 'すでに別のルームに参加しています',
    });
    assert.deepStrictEqual(validateSocketCanEnterRoom(socket, 'OLDROOM', rooms), { ok: true });
    assert.deepStrictEqual(validateSocketCanEnterRoom({ id: 'socket-2', roomId: 'GONE' }, 'TARGET', rooms), { ok: true });
    assert.deepStrictEqual(validateSocketCanEnterRoom({ id: 'socket-2', roomId: 'OLDROOM' }, 'TARGET', rooms), { ok: true });
});

runTest('createRoom rate limit は同一socketの連続作成だけを拒否する', () => {
    const now = 4000000;
    const socket = {};

    assert.strictEqual(canCreateRoomForSocket(socket, now), true);
    markCreateRoomForSocket(socket, now);
    assert.strictEqual(canCreateRoomForSocket(socket, now + ROOM_LIFECYCLE_LIMITS.createRoomRateLimitMs - 1), false);
    assert.strictEqual(validateCreateRoomLifecycle(socket, now + ROOM_LIFECYCLE_LIMITS.createRoomRateLimitMs - 1, {}).ok, false);
    assert.strictEqual(canCreateRoomForSocket(socket, now + ROOM_LIFECYCLE_LIMITS.createRoomRateLimitMs), true);
    assert.strictEqual(validateCreateRoomLifecycle({}, now + 1, {}).ok, true);
});

runTest('createRoom rate limit は同一IPの再接続連投も抑止する', () => {
    const now = 5000000;
    const socket = { handshake: { address: '203.0.113.9' } };
    assert.strictEqual(createRoomRateKeyForSocket(socket), '203.0.113.9');
    for (let i = 0; i < ROOM_LIFECYCLE_LIMITS.createRoomIpRateLimitMax; i++) {
        assert.strictEqual(canCreateRoomForRateKey('203.0.113.9', now + i), true);
        markCreateRoomForRateKey('203.0.113.9', now + i);
    }
    assert.strictEqual(canCreateRoomForRateKey('203.0.113.9', now + ROOM_LIFECYCLE_LIMITS.createRoomIpRateLimitMax + 1), false);
    assert.strictEqual(validateCreateRoomLifecycle(socket, now + ROOM_LIFECYCLE_LIMITS.createRoomIpRateLimitMax + 1, {}).ok, false);
    assert.strictEqual(canCreateRoomForRateKey('203.0.113.9', now + ROOM_LIFECYCLE_LIMITS.createRoomIpRateLimitWindowMs + 1), true);
});
