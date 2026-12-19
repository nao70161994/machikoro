'use strict';

const assert = require('assert');
const { registerRejoinSocketHandler } = require('../server/rejoinSocketHandler');
const { runTest } = require('./helpers/test-utils');

function makeFixture(overrides = {}) {
    const handlers = {};
    const events = [];
    const room = { started: true, lastTouchedAt: 0 };
    const socket = {
        id: 'new-socket',
        on(event, handler) { handlers[event] = handler; events.push(['on', event]); },
        join(roomId) { events.push(['join', roomId]); },
        emit(event, payload, acknowledge) {
            events.push(['socket.emit', event, payload]);
            if (typeof acknowledge === 'function') acknowledge();
        },
    };
    const dependencies = {
        requirePlainSocketPayload() { events.push(['plain']); return true; },
        isValidRoomId() { events.push(['room-id']); return true; },
        validateSocketCanEnterRoom() { events.push(['room-entry']); return { ok: true }; },
        emitAppError(_socket, message) { events.push(['error', message]); },
        rooms: { ROOM01: room },
        getExpectedReconnectTokenHash() { events.push(['expected-hash']); return 'hash'; },
        hashReconnectToken() { events.push(['hash-token']); return 'hash'; },
        admitRejoin() { events.push(['admit']); return { ok: true, message: '' }; },
        detachExistingPlayerSocket() { events.push(['detach']); },
        resolveRejoinPlayer() { events.push(['resolve']); return { index: 1, name: 'Bob' }; },
        buildRejoinDataPayload() { events.push(['payload']); return { state: 'canonical' }; },
        isRoomHostConnected() { return true; },
        setRoomHostPlayerIndex(_room, playerIndex) { _room.hostPlayerIndex = playerIndex; },
        emitRoomHostChanged() {},
        persistRoomCanonicalState() {},
        pruneExpiredWaitingReservations() {},
        isWaitingReservation(player) { return !!player && !player.id; },
        buildPlayerList(targetRoom) { return targetRoom.players.map(player => player.name); },
        buildLobbyState(targetRoom) {
            return {
                hostPlayerIndex: targetRoom.hostPlayerIndex,
                participants: targetRoom.players.map(player => ({
                    index: player.index,
                    name: player.name,
                    connected: !!player.id,
                })),
            };
        },
        checkGameStart() { events.push(['check-start']); },
        io: {
            to(roomId) {
                events.push(['io.to', roomId]);
                return { emit(event, ...payloads) { events.push(['io.emit', event, ...payloads]); } };
            },
        },
        now() { events.push(['now']); return 1234; },
        log(message) { events.push(['log', message]); },
        ...overrides,
    };
    registerRejoinSocketHandler(socket, dependencies);
    return { handlers, events, room, socket };
}

const validPayload = Object.freeze({
    roomId: 'ROOM01',
    playerIndex: 1,
    playerName: 'Bob',
    reconnectToken: 'token',
    clientVersion: 'v1',
    hostlessRestoreVersion: 1,
});

runTest('rejoin socket handler registers only the existing event', () => {
    const fixture = makeFixture();
    assert.deepStrictEqual(Object.keys(fixture.handlers), ['rejoinRoom']);
    assert.deepStrictEqual(fixture.events, [['on', 'rejoinRoom']]);
});

runTest('rejoin handler preserves validation, attach, emit, and log order', () => {
    const fixture = makeFixture();
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);

    assert.deepStrictEqual(fixture.events, [
        ['plain'],
        ['room-id'],
        ['room-entry'],
        ['expected-hash'],
        ['hash-token'],
        ['admit'],
        ['detach'],
        ['resolve'],
        ['join', 'ROOM01'],
        ['now'],
        ['payload'],
        ['socket.emit', 'rejoinData', { state: 'canonical' }],
        ['io.to', 'ROOM01'],
        ['io.emit', 'playerRejoined', { playerIndex: 1, playerName: 'Bob' }],
        ['log', '再接続: Bob (ルーム: ROOM01)'],
    ]);
    assert.strictEqual(fixture.socket.roomId, 'ROOM01');
    assert.strictEqual(fixture.socket.playerIndex, 1);
    assert.strictEqual(fixture.socket.clientVersion, 'v1');
    assert.strictEqual(fixture.socket.hostlessRestoreVersion, 1);
    assert.strictEqual(fixture.room.lastTouchedAt, 1234);
});

runTest('rejoin handler fails closed before detaching on token mismatch', () => {
    const fixture = makeFixture({ hashReconnectToken() { fixture.events.push(['hash-token']); return 'other'; } });
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);

    assert.deepStrictEqual(fixture.events, [
        ['plain'],
        ['room-id'],
        ['room-entry'],
        ['expected-hash'],
        ['hash-token'],
        ['error', 'INVALID_TOKEN'],
    ]);
    assert.strictEqual(fixture.socket.roomId, undefined);
});

runTest('rejoin handlerは直前世代の旧tokenを一度だけ新tokenへ更新する', () => {
    const fixture = makeFixture({
        getExpectedReconnectTokenHash() {
            fixture.events.push(['expected-hash']);
            return 'new-hash';
        },
        hashReconnectToken(token) {
            fixture.events.push(['hash-token', token]);
            return token === 'old-token' ? 'old-hash' : 'new-hash';
        },
        resolveRejoinPlayer(room, playerIndex, playerName, reconnectToken) {
            fixture.events.push(['resolve', reconnectToken]);
            const player = room.players.find(candidate =>
                candidate.index === playerIndex && candidate.name === playerName) || null;
            if (player) player.id = fixture.socket.id;
            return player;
        },
        persistRoomCanonicalState(roomId, room, reason) {
            fixture.events.push(['persist', roomId, room.gameGeneration, reason]);
        },
    });
    fixture.room.gameGeneration = 2;
    fixture.room.players = [{
        id: null,
        index: 1,
        name: 'Bob',
        reconnectToken: 'new-token',
        reconnectTokenHash: 'new-hash',
        previousReconnectTokenHash: 'old-hash',
        previousReconnectTokenGeneration: 1,
    }];
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom({
        ...validPayload,
        reconnectToken: 'old-token',
        gameGeneration: 1,
    });

    assert.strictEqual('previousReconnectTokenHash' in fixture.room.players[0], false);
    assert.strictEqual('previousReconnectTokenGeneration' in fixture.room.players[0], false);
    assert.ok(fixture.events.some(event => event[0] === 'resolve' && event[1] === 'new-token'));
    assert.ok(fixture.events.some(event => event[0] === 'persist' &&
        event[3] === 'rematch-reconnect-token-consumed'));
    assert.ok(fixture.events.some(event => event[0] === 'socket.emit' &&
        event[1] === 'onlineRematchIdentity' &&
        event[2].reconnectToken === 'new-token' && event[2].gameGeneration === 2));

    fixture.events.length = 0;
    fixture.handlers.rejoinRoom({
        ...validPayload,
        reconnectToken: 'old-token',
        gameGeneration: 1,
    });
    assert.ok(fixture.events.some(event => event[0] === 'error' && event[1] === 'INVALID_TOKEN'));
    assert.strictEqual(fixture.events.some(event => event[0] === 'detach'), false);
});

runTest('rejoin handlerは旧tokenの欠落・古過ぎる世代を拒否する', () => {
    for (const gameGeneration of [undefined, 0, -1, Number.MAX_VALUE]) {
        const fixture = makeFixture({
            getExpectedReconnectTokenHash() { return 'new-hash'; },
            hashReconnectToken() { return 'old-hash'; },
        });
        fixture.room.gameGeneration = 2;
        fixture.room.players = [{
            id: null, index: 1, name: 'Bob', reconnectToken: 'new-token',
            reconnectTokenHash: 'new-hash', previousReconnectTokenHash: 'old-hash',
            previousReconnectTokenGeneration: 1,
        }];
        fixture.events.length = 0;
        fixture.handlers.rejoinRoom({ ...validPayload, reconnectToken: 'old-token', gameGeneration });
        assert.ok(fixture.events.some(event => event[0] === 'error' && event[1] === 'INVALID_TOKEN'));
        assert.strictEqual(fixture.events.some(event => event[0] === 'detach'), false);
        assert.strictEqual(fixture.room.players[0].previousReconnectTokenHash, 'old-hash');
    }
});

runTest('rejoin handlerはgameStartだけ届いた旧tokenを現世代値でも救済する', () => {
    const fixture = makeFixture({
        getExpectedReconnectTokenHash() { return 'new-hash'; },
        hashReconnectToken(token) { return token === 'old-token' ? 'old-hash' : 'new-hash'; },
        resolveRejoinPlayer(room) { room.players[0].id = fixture.socket.id; return room.players[0]; },
        persistRoomCanonicalState(roomId, room, reason) {
            fixture.events.push(['persist', roomId, room.gameGeneration, reason]);
        },
    });
    fixture.room.gameGeneration = 2;
    fixture.room.players = [{
        id: null, index: 1, name: 'Bob', reconnectToken: 'new-token',
        reconnectTokenHash: 'new-hash', previousReconnectTokenHash: 'old-hash',
        previousReconnectTokenGeneration: 1,
    }];
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom({
        ...validPayload, reconnectToken: 'old-token', gameGeneration: 2,
    });
    assert.strictEqual(fixture.events.some(event => event[0] === 'error'), false);
    assert.ok(fixture.events.some(event => event[0] === 'socket.emit' &&
        event[1] === 'onlineRematchIdentity' && event[2].gameGeneration === 2));
    assert.strictEqual('previousReconnectTokenHash' in fixture.room.players[0], false);
});

runTest('rejoin handlerは接続中playerを旧tokenで置換しない', () => {
    const fixture = makeFixture({
        getExpectedReconnectTokenHash() { return 'new-hash'; },
        hashReconnectToken() { return 'old-hash'; },
    });
    fixture.room.gameGeneration = 2;
    fixture.room.players = [{
        id: 'active-socket', index: 1, name: 'Bob', reconnectToken: 'new-token',
        reconnectTokenHash: 'new-hash', previousReconnectTokenHash: 'old-hash',
        previousReconnectTokenGeneration: 1,
    }];
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom({
        ...validPayload, reconnectToken: 'old-token', gameGeneration: 1,
    });
    assert.ok(fixture.events.some(event => event[0] === 'error' && event[1] === 'INVALID_TOKEN'));
    assert.strictEqual(fixture.events.some(event => event[0] === 'detach'), false);
    assert.strictEqual(fixture.room.players[0].id, 'active-socket');
    assert.strictEqual(fixture.room.players[0].previousReconnectTokenHash, 'old-hash');
});

runTest('rejoin handlerは旧tokenの新identity通知失敗時にgraceを消費しない', () => {
    const fixture = makeFixture({
        getExpectedReconnectTokenHash() { return 'new-hash'; },
        hashReconnectToken(token) { return token === 'old-token' ? 'old-hash' : 'new-hash'; },
        resolveRejoinPlayer(room) { room.players[0].id = fixture.socket.id; return room.players[0]; },
    });
    fixture.room.gameGeneration = 2;
    fixture.room.players = [{
        id: null, index: 1, name: 'Bob', reconnectToken: 'new-token',
        reconnectTokenHash: 'new-hash', previousReconnectTokenHash: 'old-hash',
        previousReconnectTokenGeneration: 1,
    }];
    fixture.socket.emit = event => {
        fixture.events.push(['socket.emit', event]);
        if (event === 'onlineRematchIdentity') throw new Error('delivery failed');
    };
    fixture.handlers.rejoinRoom({
        ...validPayload, reconnectToken: 'old-token', gameGeneration: 1,
    });
    assert.strictEqual(fixture.room.players[0].previousReconnectTokenHash, 'old-hash');
    assert.strictEqual(fixture.room.players[0].previousReconnectTokenGeneration, 1);
    assert.strictEqual(fixture.room.players[0].id, null);
    assert.strictEqual(fixture.socket.roomId, undefined);
    assert.strictEqual(fixture.events.some(event => event[0] === 'persist'), false);
    assert.ok(fixture.events.some(event => event[0] === 'error' &&
        event[1] === '再接続情報を更新できませんでした'));
});

runTest('rejoin handlerは旧tokenのidentity ACK前にgraceを消費しない', () => {
    let acknowledgeIdentity = null;
    const fixture = makeFixture({
        getExpectedReconnectTokenHash() { return 'new-hash'; },
        hashReconnectToken(token) { return token === 'old-token' ? 'old-hash' : 'new-hash'; },
        resolveRejoinPlayer(room) { room.players[0].id = fixture.socket.id; return room.players[0]; },
        persistRoomCanonicalState(roomId, room, reason) {
            fixture.events.push(['persist', roomId, room.gameGeneration, reason]);
        },
    });
    fixture.room.gameGeneration = 2;
    fixture.room.players = [{
        id: null, index: 1, name: 'Bob', reconnectToken: 'new-token',
        reconnectTokenHash: 'new-hash', previousReconnectTokenHash: 'old-hash',
        previousReconnectTokenGeneration: 1,
    }];
    fixture.socket.emit = (event, payload, acknowledge) => {
        fixture.events.push(['socket.emit', event, payload]);
        if (event === 'onlineRematchIdentity') acknowledgeIdentity = acknowledge;
    };
    fixture.handlers.rejoinRoom({
        ...validPayload, reconnectToken: 'old-token', gameGeneration: 1,
    });
    assert.strictEqual(typeof acknowledgeIdentity, 'function');
    assert.strictEqual(fixture.room.players[0].previousReconnectTokenHash, 'old-hash');
    assert.strictEqual(fixture.events.some(event => event[0] === 'persist'), false);

    acknowledgeIdentity();
    assert.strictEqual('previousReconnectTokenHash' in fixture.room.players[0], false);
    assert.ok(fixture.events.some(event => event[0] === 'persist' &&
        event[3] === 'rematch-reconnect-token-consumed'));
});

runTest('rejoin handlerは次の再戦後に届いた古いidentity ACKを無視する', () => {
    let acknowledgeIdentity = null;
    const fixture = makeFixture({
        getExpectedReconnectTokenHash() { return 'new-hash'; },
        hashReconnectToken(token) { return token === 'old-token' ? 'old-hash' : 'new-hash'; },
        resolveRejoinPlayer(room) { room.players[0].id = fixture.socket.id; return room.players[0]; },
        persistRoomCanonicalState(roomId, room, reason) {
            fixture.events.push(['persist', roomId, room.gameGeneration, reason]);
        },
    });
    fixture.room.gameGeneration = 2;
    fixture.room.players = [{
        id: null, index: 1, name: 'Bob', reconnectToken: 'new-token',
        reconnectTokenHash: 'new-hash', previousReconnectTokenHash: 'old-hash',
        previousReconnectTokenGeneration: 1,
    }];
    fixture.socket.emit = (event, _payload, acknowledge) => {
        if (event === 'onlineRematchIdentity') acknowledgeIdentity = acknowledge;
    };
    fixture.handlers.rejoinRoom({
        ...validPayload, reconnectToken: 'old-token', gameGeneration: 1,
    });
    fixture.room.gameGeneration = 3;
    fixture.room.players[0].previousReconnectTokenHash = 'newer-hash';
    fixture.room.players[0].previousReconnectTokenGeneration = 2;
    acknowledgeIdentity();
    assert.strictEqual(fixture.room.players[0].previousReconnectTokenHash, 'newer-hash');
    assert.strictEqual(fixture.room.players[0].previousReconnectTokenGeneration, 2);
    assert.strictEqual(fixture.events.some(event => event[0] === 'persist'), false);
});

runTest('rejoin handlerは現tokenならgameGeneration欠落の旧clientも維持する', () => {
    const fixture = makeFixture();
    fixture.room.gameGeneration = 3;
    fixture.room.players = [{
        id: 'old-socket', index: 1, name: 'Bob', reconnectToken: 'token',
        reconnectTokenHash: 'hash',
    }];
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);
    assert.strictEqual(fixture.events.some(event => event[0] === 'error'), false);
    assert.ok(fixture.events.some(event => event[0] === 'socket.emit' && event[1] === 'rejoinData'));
});

runTest('rejoin handler は別のactive roomからの再参加をidentity検証前に拒否する', () => {
    const fixture = makeFixture({
        validateSocketCanEnterRoom(_socket, roomId) {
            fixture.events.push(['room-entry', roomId]);
            return { ok: false, message: 'すでに別のルームに参加しています' };
        },
    });
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);

    assert.deepStrictEqual(fixture.events, [
        ['plain'],
        ['room-id'],
        ['room-entry', 'ROOM01'],
        ['error', 'すでに別のルームに参加しています'],
    ]);
    assert.strictEqual(fixture.socket.roomId, undefined);
    assert.strictEqual(fixture.room.lastTouchedAt, 0);
});

runTest('rejoin handler は認証済み連投をdetachとpayload生成前に拒否する', () => {
    const fixture = makeFixture({
        admitRejoin() {
            fixture.events.push(['admit']);
            return { ok: false, message: '再接続処理を続けて実行できません' };
        },
    });
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);

    assert.deepStrictEqual(fixture.events, [
        ['plain'], ['room-id'], ['room-entry'], ['expected-hash'], ['hash-token'],
        ['admit'], ['error', '再接続処理を続けて実行できません'],
    ]);
    assert.strictEqual(fixture.socket.roomId, undefined);
    assert.strictEqual(fixture.room.lastTouchedAt, 0);
});

runTest('rejoin handlerは期限内の待機席を同一tokenで復元して開始判定する', () => {
    const fixture = makeFixture();
    fixture.room.started = false;
    fixture.room.hostPlayerIndex = 0;
    fixture.room.players = [
        { id: 'host-socket', index: 0, name: 'Alice', reconnectToken: 'host-token' },
        { id: null, index: 1, name: 'Bob', reconnectToken: 'token', reservedUntil: 9999 },
    ];
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);
    assert.strictEqual(fixture.room.players[1].id, 'new-socket');
    assert.strictEqual('reservedUntil' in fixture.room.players[1], false);
    assert.deepStrictEqual(fixture.events, [
        ['plain'], ['room-id'], ['now'], ['room-entry'], ['expected-hash'], ['hash-token'],
        ['now'], ['admit'], ['join', 'ROOM01'], ['now'],
        ['socket.emit', 'roomJoined', {
            roomId: 'ROOM01', playerIndex: 1, reconnectToken: 'token', hostPlayerIndex: 0,
        }],
        ['io.to', 'ROOM01'], ['io.emit', 'playerList', ['Alice', 'Bob'], {
            hostPlayerIndex: 0,
            participants: [
                { index: 0, name: 'Alice', connected: true },
                { index: 1, name: 'Bob', connected: true },
            ],
        }],
        ['check-start'], ['log', '待機室へ再接続: Bob (ルーム: ROOM01)'],
    ]);
});

runTest('host期限切れ後に予約参加者が再接続すると待機室hostを復元する', () => {
    const { makeWaitingReservationPruner } = require('../server/disconnectSocketHandler');
    const lifecycle = require('../server/roomLifecycle')({ limits: {}, defaultRooms: {} });
    const fixture = makeFixture({
        pruneExpiredWaitingReservations: makeWaitingReservationPruner({
            getConnectedPlayers: room => room.players.filter(player => player.id),
            setRoomHostPlayerIndex: lifecycle.setRoomHostPlayerIndex,
            emitRoomHostChanged: room => fixture.events.push(['host-changed', room.hostPlayerIndex]),
            emitPlayerList() {},
        }),
    });
    Object.assign(fixture.room, {
        started: false, hostPlayerIndex: 0, hostEpoch: 0,
        players: [
            { id: null, index: 0, name: 'Alice', reservedUntil: 1000 },
            { id: null, index: 1, name: 'Bob', reconnectToken: 'token', reservedUntil: 9999 },
        ],
    });
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);
    assert.strictEqual(fixture.room.hostPlayerIndex, 1);
    assert.strictEqual(fixture.room.hostEpoch, 1);
    const joined = fixture.events.find(entry => entry[0] === 'socket.emit' && entry[1] === 'roomJoined');
    assert.strictEqual(joined[2].hostPlayerIndex, 1);
});

runTest('rejoin handlerはhost予約席の復元後も移譲済みhostと参加者状態を同期する', () => {
    const fixture = makeFixture();
    fixture.room.started = false;
    fixture.room.hostPlayerIndex = 1;
    fixture.room.players = [
        { id: null, index: 0, name: 'Alice', reconnectToken: 'token', reservedUntil: 9999 },
        { id: 'guest-socket', index: 1, name: 'Bob', reconnectToken: 'guest-token' },
    ];
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom({ ...validPayload, playerIndex: 0, playerName: 'Alice' });

    const playerListEvent = fixture.events.find(entry => entry[0] === 'io.emit' && entry[1] === 'playerList');
    assert.deepStrictEqual(playerListEvent, ['io.emit', 'playerList', ['Alice', 'Bob'], {
        hostPlayerIndex: 1,
        participants: [
            { index: 0, name: 'Alice', connected: true },
            { index: 1, name: 'Bob', connected: true },
        ],
    }]);
    assert.strictEqual(fixture.room.players[0].id, 'new-socket');
});

runTest('rejoin handlerは期限切れ待機席を復元しない', () => {
    const fixture = makeFixture({
        pruneExpiredWaitingReservations(room) { room.players = []; },
        getExpectedReconnectTokenHash() { fixture.events.push(['expected-hash']); return ''; },
    });
    fixture.room.started = false;
    fixture.room.players = [{ id: null, index: 1, name: 'Bob', reservedUntil: 1 }];
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);
    assert.deepStrictEqual(fixture.events, [
        ['plain'], ['room-id'], ['now'], ['room-entry'], ['expected-hash'], ['error', 'INVALID_TOKEN'],
    ]);
    assert.strictEqual(fixture.socket.roomId, undefined);
});

runTest('rejoin handlerはhost不在時に先着playerをrejoinData前にhostへ再選出する', () => {
    const fixture = makeFixture({
        isRoomHostConnected() {
            fixture.events.push(['host-connected']);
            return false;
        },
        setRoomHostPlayerIndex(room, playerIndex) {
            fixture.events.push(['set-host', playerIndex]);
            room.hostPlayerIndex = playerIndex;
        },
        emitRoomHostChanged(roomId, room) {
            fixture.events.push(['host-changed', roomId, room.hostPlayerIndex]);
        },
        persistRoomCanonicalState(roomId, room, reason) {
            fixture.events.push(['persist', roomId, room.hostPlayerIndex, reason]);
        },
        buildRejoinDataPayload(room) {
            fixture.events.push(['payload', room.hostPlayerIndex]);
            return { hostPlayerIndex: room.hostPlayerIndex };
        },
    });
    fixture.room.hostPlayerIndex = 0;
    fixture.events.length = 0;

    fixture.handlers.rejoinRoom(validPayload);

    assert.strictEqual(fixture.room.hostPlayerIndex, 1);
    assert.deepStrictEqual(fixture.events, [
        ['plain'],
        ['room-id'],
        ['room-entry'],
        ['expected-hash'],
        ['hash-token'],
        ['admit'],
        ['detach'],
        ['resolve'],
        ['join', 'ROOM01'],
        ['host-connected'],
        ['set-host', 1],
        ['persist', 'ROOM01', 1, 'host-reselected'],
        ['host-changed', 'ROOM01', 1],
        ['log', 'ホスト再選出: ROOM01 → プレイヤー1'],
        ['now'],
        ['payload', 1],
        ['socket.emit', 'rejoinData', { hostPlayerIndex: 1 }],
        ['io.to', 'ROOM01'],
        ['io.emit', 'playerRejoined', { playerIndex: 1, playerName: 'Bob' }],
        ['log', '再接続: Bob (ルーム: ROOM01)'],
    ]);
});

runTest('rejoin handlerはcanonical state保存失敗時にhost変更を通知しない', () => {
    const fixture = makeFixture({
        isRoomHostConnected() { return false; },
        persistRoomCanonicalState() {
            return { ok: false, errorCode: 'CANONICAL_STATE_UNAVAILABLE' };
        },
        emitRoomHostChanged() { fixture.events.push(['host-changed']); },
    });
    fixture.room.hostPlayerIndex = 0;
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);
    assert.strictEqual(fixture.room.canonicalStateUnavailable, true);
    assert(fixture.events.some(event => event[0] === 'error' && event[1] === 'CANONICAL_STATE_UNAVAILABLE'));
    assert(!fixture.events.some(event => event[0] === 'host-changed'));
    assert(!fixture.events.some(event => event[0] === 'socket.emit' && event[1] === 'rejoinData'));
});

runTest('rejoin handler rejects malformed payload without session mutation', () => {
    const fixture = makeFixture({ requirePlainSocketPayload() { fixture.events.push(['plain']); return false; } });
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(null);
    assert.deepStrictEqual(fixture.events, [['plain']]);
    assert.strictEqual(fixture.socket.clientVersion, undefined);
});

runTest('rejoin handler は認証後にschema capabilityを検証し不正値ではdetachしない', () => {
    const fixture = makeFixture({
        resolveClientGameSchemaCapabilities() {
            fixture.events.push(['schema']);
            return { ok: false, capabilities: null, reason: 'invalid' };
        },
    });
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(Object.assign({}, validPayload, { gameSchemaCapabilities: {} }));
    assert.deepStrictEqual(fixture.events, [
        ['plain'], ['room-id'], ['room-entry'], ['expected-hash'], ['hash-token'],
        ['schema'], ['error', 'SCHEMA_CAPABILITY_INVALID'],
    ]);
});

runTest('rejoin handler はroom選択schema非対応clientをdetach前に拒否する', () => {
    const fixture = makeFixture({
        resolveClientGameSchemaCapabilities() { return { ok: true, capabilities: null, reason: '' }; },
        supportsSelectedGameSchema() { fixture.events.push(['supports-schema']); return false; },
    });
    fixture.room.gameStartPayload = { gameSchema: { actionVersion: 1, snapshotVersion: 1 } };
    fixture.events.length = 0;
    fixture.handlers.rejoinRoom(validPayload);
    assert.deepStrictEqual(fixture.events, [
        ['plain'], ['room-id'], ['room-entry'], ['expected-hash'], ['hash-token'],
        ['supports-schema'], ['error', 'SCHEMA_VERSION_UNSUPPORTED'],
    ]);
});

runTest('rejoin handlerは復元後に旧tokenで戻った席の新tokenを通知前に保存する', () => {
    const reasons = [];
    const fixture = makeFixture({
        getExpectedReconnectTokenHash() { return 'missed-hash'; },
        generateReconnectToken() { return 'replacement'; },
        buildRejoinDataPayload() { return { restoreAudit: { signed: true, signature: 'renewed' } }; },
        hashReconnectToken(token) { return token + '-hash'; },
        resolveRejoinPlayer(room, _index, _name, token, socketId) {
            assert.strictEqual(token, 'replacement');
            room.players[0].id = socketId;
            return room.players[0];
        },
        persistRoomCanonicalState(_roomId, room, reason) {
            assert.strictEqual(room.gameStartPayload.reconnectTokenHashes[1], 'replacement-hash');
            assert.strictEqual(room.players[0].previousReconnectTokenHash,
                reasons.length === 0 ? 'old-hash' : undefined);
            reasons.push(reason);
        },
    });
    fixture.room.gameGeneration = 2;
    fixture.room.stateSnapshot = { actionSeq: 42 };
    fixture.room.gameStartPayload = { reconnectTokenHashes: ['host-hash', 'missed-hash'] };
    fixture.room.players = [{
        id: null, index: 1, name: 'Bob', reconnectToken: '',
        reconnectTokenHash: 'missed-hash', previousReconnectTokenHash: 'old-hash',
        previousReconnectTokenGeneration: 1,
    }];
    fixture.handlers.rejoinRoom({ ...validPayload, reconnectToken: 'old', gameGeneration: 1 });
    assert.deepStrictEqual(reasons, ['rematch-reconnect-token-renewed', 'rematch-reconnect-token-consumed']);
    const notice = fixture.events.find(event => event[0] === 'io.emit' && event[1] === 'playerRejoined')[2];
    assert.deepStrictEqual(notice, {
        playerIndex: 1, playerName: 'Bob', gameGeneration: 2, snapshotSeq: 42,
        reconnectTokenHashes: ['host-hash', 'replacement-hash'],
        restoreAudit: { signed: true, signature: 'renewed' },
    });
    assert.ok(fixture.events.some(event => event[0] === 'socket.emit' &&
        event[1] === 'onlineRematchIdentity' && event[2].reconnectToken === 'replacement'));
});

runTest('予約席の再接続で共通スキーマがなければ予約を維持して互換クライアントを待つ', () => {
    const schema = require('../server/gameSchemaRuntime');
    const v1 = { actionVersions: [1], snapshotVersions: [1] };
    const fixture = makeFixture({
        resolveClientGameSchemaCapabilities: value => schema.resolveClientGameSchemaCapabilities(value, true),
        negotiateRoomGameSchemaCandidate: (room, index, candidate) =>
            schema.negotiateRoomGameSchemaCandidate(room, index, candidate, true),
    });
    fixture.room.started = false;
    fixture.room.hostPlayerIndex = 0;
    fixture.room.players = [
        { id: 'host', index: 0, name: 'Alice', gameSchemaCapabilities: v1 },
        { id: null, index: 1, name: 'Bob', reconnectToken: 'token', reservedUntil: 9999 },
    ];
    fixture.handlers.rejoinRoom({ ...validPayload, gameSchemaCapabilities: undefined });
    assert.deepStrictEqual(fixture.events.at(-1), ['error', 'SCHEMA_VERSION_UNSUPPORTED']);
    assert.strictEqual(fixture.room.players[1].id, null);
    assert.strictEqual(fixture.room.players[1].reservedUntil, 9999);
    assert.ok(!fixture.events.some(event => event[0] === 'admit'));
    fixture.handlers.rejoinRoom({ ...validPayload, gameSchemaCapabilities: v1 });
    assert.strictEqual(fixture.room.players[1].id, 'new-socket');
});

runTest('認証済みの再接続でのみホスト再選出と旧世代猶予削除の保存を再試行できる', () => {
    for (const reselect of [true, false]) {
        const player = { id: null, index: 1, name: 'Bob' };
        if (!reselect) Object.assign(player, { previousReconnectTokenGeneration: 0, previousReconnectTokenHash: 'old' });
        const attempts = [];
        let available = false;
        const fixture = makeFixture({
            isRoomHostConnected: () => !reselect,
            hashReconnectToken: value => value === 'token' ? 'hash' : 'invalid',
            resolveRejoinPlayer() { player.id = fixture.socket.id; return player; },
            persistRoomCanonicalState(_id, room, reason) {
                attempts.push(reason);
                if (available) return { ok: true };
                room.canonicalStateUnavailable = true;
                return { errorCode: 'CANONICAL_STATE_UNAVAILABLE' };
            },
        });
        Object.assign(fixture.room, { hostPlayerIndex: 0, players: [player] });
        const join = fixture.handlers.rejoinRoom;
        join(validPayload);
        assert.strictEqual(player.id, null);
        assert.strictEqual(fixture.socket.roomId, null);
        assert.strictEqual(fixture.room.hostPlayerIndex, 0);
        assert.strictEqual(fixture.room.canonicalStateUnavailable, true);
        assert.strictEqual('previousReconnectTokenHash' in player, false);
        join({ ...validPayload, reconnectToken: 'wrong' });
        assert.strictEqual(attempts.length, 1);
        join(validPayload);
        assert.strictEqual(attempts.length, 2);
        assert.strictEqual(fixture.room.canonicalStateUnavailable, true);
        assert(!fixture.events.some(event => event[1] === 'rejoinData'));
        available = true;
        join(validPayload);
        assert.strictEqual(fixture.room.hostPlayerIndex, reselect ? 1 : 0);
        assert.strictEqual(fixture.room.canonicalStateUnavailable, undefined);
        assert.strictEqual(player.id, fixture.socket.id);
        assert.strictEqual(fixture.events.filter(event => event[1] === 'rejoinData').length, 1);
    }
    const blocked = makeFixture({ persistRoomCanonicalState() { assert.fail('unrelated write failure'); } });
    blocked.room.canonicalStateUnavailable = true;
    blocked.handlers.rejoinRoom(validPayload);
    assert(!blocked.events.some(event => event[0] === 'join'));
});

runTest('切断時のホスト移譲失敗は発表せず認証後に現在の接続から選び直す', () => {
    const { createDisconnectSocketHandler } = require('../server/disconnectSocketHandler');
    const attempts = [];
    const payload = { hostPlayerIndex: 0, hostEpoch: 4 };
    const guest = { id: 'guest', index: 1, name: 'Bob' };
    const fixture = makeFixture({
        isRoomHostConnected: () => false,
        hashReconnectToken: value => value === 'token' ? 'hash' : 'invalid',
        resolveRejoinPlayer() { guest.id = fixture.socket.id; return guest; },
        persistRoomCanonicalState(_id, room, reason) { attempts.push([reason, room.hostPlayerIndex]); },
    });
    const { room, handlers } = fixture;
    const host = { id: 'host', index: 0 };
    const candidate = { id: 'candidate', index: 2 };
    Object.assign(room, { players: [host, candidate, guest], gameStartPayload: payload, ...payload });
    const messages = [];
    const io = { sockets: { sockets: new Map() }, to() { return { emit: event => messages.push(event) }; } };
    const disconnect = createDisconnectSocketHandler({
        getRemainingConnectedPlayers: () => [candidate, guest],
        setRoomHostPlayerIndex(next, index) {
            next.hostPlayerIndex = next.gameStartPayload.hostPlayerIndex = index;
            next.hostEpoch = next.gameStartPayload.hostEpoch = 5;
        },
        persistRoomCanonicalState(_id, next, reason) {
            attempts.push([reason, next.hostPlayerIndex]);
            next.canonicalStateUnavailable = true;
            return { errorCode: 'CANONICAL_STATE_UNAVAILABLE' };
        },
        emitRoomHostChanged() { assert.fail('未確定の移譲'); },
    }).handleStartedRoomSocketDisconnect;
    const failed = disconnect(io, 'ROOM01', room, { id: 'host', playerIndex: 0 });
    assert.strictEqual(failed.hostChanged, false);
    assert.strictEqual(host.id, null);
    assert.strictEqual(room.hostPlayerIndex, 0);
    assert.strictEqual(room.hostEpoch, 4);
    assert.strictEqual(room.gameStartPayload, payload);
    assert.deepStrictEqual(payload, { hostPlayerIndex: 0, hostEpoch: 4 });
    assert.deepStrictEqual(messages, ['playerDisconnected', 'appError']);
    disconnect(io, 'ROOM01', room, { id: 'candidate', playerIndex: 2 });
    handlers.rejoinRoom({ ...validPayload, reconnectToken: 'invalid' });
    assert.deepStrictEqual(attempts, [['host-changed', 2]]);
    handlers.rejoinRoom(validPayload);
    assert.deepStrictEqual(attempts, [['host-changed', 2], ['rejoin-recovery', 0], ['host-reselected', 1]]);
    assert.strictEqual(room.canonicalStateUnavailable, undefined);
    assert.strictEqual(room.hostPlayerIndex, 1);
    assert.strictEqual(disconnect(io, 'ROOM01', room, { id: 'guest', playerIndex: 1 }).ignored, true);
    assert.strictEqual(guest.id, fixture.socket.id);
});

runTest('操作の保存失敗後に旧世代の受領通知が届いても再保存を許可しない', () => {
    let acknowledgeIdentity;
    const fixture = makeFixture({
        getExpectedReconnectTokenHash: () => 'new-hash',
        hashReconnectToken: token => token === 'old-token' ? 'old-hash' : 'new-hash',
        resolveRejoinPlayer(room) { room.players[0].id = fixture.socket.id; return room.players[0]; },
        persistRoomCanonicalState() { assert.fail('未承認の操作を書き込まない'); },
    });
    fixture.room.gameGeneration = 2;
    fixture.room.players = [{ id: null, index: 1, name: 'Bob', reconnectToken: 'new-token',
        reconnectTokenHash: 'new-hash', previousReconnectTokenHash: 'old-hash', previousReconnectTokenGeneration: 1 }];
    fixture.socket.emit = (event, _payload, ack) => {
        if (event === 'onlineRematchIdentity') acknowledgeIdentity = ack;
    };
    fixture.handlers.rejoinRoom({ ...validPayload, reconnectToken: 'old-token', gameGeneration: 1 });
    fixture.room.canonicalStateUnavailable = true;
    acknowledgeIdentity();
    assert.strictEqual(fixture.room.players[0].previousReconnectTokenHash, undefined);
    fixture.handlers.rejoinRoom(validPayload);
    assert.strictEqual(fixture.room.canonicalStateUnavailable, true);
    assert.deepStrictEqual(fixture.events.at(-1), ['error', 'CANONICAL_STATE_UNAVAILABLE']);
});
