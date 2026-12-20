const assert = require('assert');
const { registerLobbySocketHandlers } = require('../server/lobbySocketHandlers');
const { runTest } = require('./helpers/test-utils');

function makeSocket(id, trace) {
    const handlers = {};
    return {
        id,
        handlers,
        on(name, handler) { handlers[name] = handler; trace.push(['on', name]); },
        join(roomId) { trace.push(['join', roomId]); },
        emit(name, payload) { trace.push(['socket-emit', name, payload]); },
    };
}

function makeRuntime() {
    const rooms = Object.create(null);
    const trace = [];
    const io = {
        to(roomId) {
            return { emit(name, payload) { trace.push(['room-emit', roomId, name, payload]); } };
        },
    };
    const dependencies = {
        requirePlainSocketPayload(socket, payload) {
            trace.push(['require-payload', socket.id]);
            return !!payload && typeof payload === 'object' && !Array.isArray(payload);
        },
        sanitizeName(name) { return typeof name === 'string' ? name.trim() : ''; },
        emitAppError(socket, message) { trace.push(['error', socket.id, message]); },
        hasInvalidOnlineRlModelSettings() { return false; },
        normalizePlayerSettings(settings) { return Array.isArray(settings) ? settings : []; },
        normalizeCpuSpeed(value) { return Number(value) || 1500; },
        validateCreateRoomLifecycle() { return { ok: true }; },
        rooms,
        generateRoomId() { return 'ROOM01'; },
        generateReconnectToken() { return 'token-' + (Object.keys(rooms).length + 1); },
        normalizeEnabledCards(cards) { return Array.isArray(cards) ? cards : ['麦畑']; },
        landmarkNames() { return ['駅', '港']; },
        markCreateRoomForSocket(socket, now) { trace.push(['mark-socket', socket.id, now]); },
        createRoomRateKeyForSocket(socket) { return 'rate:' + socket.id; },
        markCreateRoomForRateKey(key, now) { trace.push(['mark-rate', key, now]); },
        buildPlayerList(room) { return room.players.map(player => player.name); },
        buildLobbyState(room) {
            return {
                hostPlayerIndex: room.hostPlayerIndex,
                participants: room.players.map(player => ({
                    index: player.index,
                    name: player.name,
                    connected: !!player.id,
                    ready: player.ready !== false,
                })),
            };
        },
        io,
        checkGameStart(value, roomId) { assert.strictEqual(value, io); trace.push(['check-start', roomId]); },
        leaveWaitingRoom(socket, roomId, room) {
            trace.push(['leave-waiting-room', socket.id, roomId]);
            room.players = room.players.filter(player => player.id !== socket.id);
        },
        validateSocketCanEnterRoom() { return { ok: true }; },
        isValidRoomId(roomId) { return roomId === 'ROOM01'; },
        now() { return 1_700_000_000_000; },
        log(message) { trace.push(['log', message]); },
    };
    return { rooms, trace, dependencies };
}

runTest('期限切れhostだけの待機室へjoinした参加者が新hostになる', () => {
    const runtime = makeRuntime();
    const { makeWaitingReservationPruner } = require('../server/disconnectSocketHandler');
    const lifecycle = require('../server/roomLifecycle')({ limits: {}, defaultRooms: runtime.rooms });
    runtime.rooms.ROOM01 = {
        roomId: 'ROOM01', started: false, hostPlayerIndex: 1, hostEpoch: 0,
        maxPlayers: 2, playerSettings: [],
        players: [{ id: null, name: 'old-host', index: 1, reservedUntil: 1 }],
    };
    runtime.dependencies.pruneExpiredWaitingReservations = makeWaitingReservationPruner({
        getConnectedPlayers: room => room.players.filter(player => player.id),
        setRoomHostPlayerIndex: lifecycle.setRoomHostPlayerIndex,
        emitRoomHostChanged: room => runtime.trace.push(['host-changed', room.hostPlayerIndex]),
        emitPlayerList() {},
    });
    const guest = makeSocket('guest', runtime.trace);
    registerLobbySocketHandlers(guest, runtime.dependencies);
    guest.handlers.joinRoom({ roomId: 'ROOM01', playerName: 'guest' });
    assert.strictEqual(runtime.rooms.ROOM01.hostPlayerIndex, guest.playerIndex);
    assert.strictEqual(guest.playerIndex, 0);
    assert.ok(runtime.trace.some(entry => entry[0] === 'host-changed' && entry[1] === 0));
    const joined = runtime.trace.find(entry => entry[0] === 'socket-emit' && entry[1] === 'roomJoined');
    assert.strictEqual(joined[2].hostPlayerIndex, 0);
});

runTest('lobby socket handler は待機室管理を含む既存順序で登録する', () => {
    const runtime = makeRuntime();
    const socket = makeSocket('host', runtime.trace);
    registerLobbySocketHandlers(socket, runtime.dependencies);
    assert.deepStrictEqual(Object.keys(socket.handlers), ['createRoom', 'joinRoom', 'leaveWaitingRoom', 'removeWaitingPlayer', 'setWaitingReady', 'manageWaitingRoom']);
    assert.deepStrictEqual(runtime.trace.slice(0, 3), [
        ['on', 'createRoom'], ['on', 'joinRoom'], ['on', 'leaveWaitingRoom'],
    ]);
});

runTest('leaveWaitingRoomは割当済み本人だけ待機席を即時解放する', () => {
    const runtime = makeRuntime();
    runtime.rooms.ROOM01 = {
        roomId: 'ROOM01',
        players: [
            { id: 'host', name: 'Alice', index: 0 },
            { id: 'guest', name: 'Bob', index: 1 },
        ],
        started: false,
    };
    const guest = makeSocket('guest', runtime.trace);
    guest.roomId = 'ROOM01';
    guest.playerIndex = 1;
    registerLobbySocketHandlers(guest, runtime.dependencies);
    runtime.trace.length = 0;

    guest.handlers.leaveWaitingRoom({ roomId: 'ROOM01' });
    assert.deepStrictEqual(runtime.rooms.ROOM01.players.map(player => player.id), ['host']);
    assert.ok(runtime.trace.some(entry => entry[0] === 'leave-waiting-room' &&
        entry[1] === 'guest' && entry[2] === 'ROOM01'));

    runtime.trace.length = 0;
    guest.handlers.leaveWaitingRoom({ roomId: 'ROOM02' });
    guest.handlers.leaveWaitingRoom({ roomId: 'ROOM01' });
    assert.strictEqual(runtime.trace.some(entry => entry[0] === 'leave-waiting-room'), false);
    assert.deepStrictEqual(runtime.rooms.ROOM01.players.map(player => player.id), ['host']);
});

runTest('待機室hostは空席をCPU化して手動開始し末尾空き枠だけ変更できる', () => {
    const runtime = makeRuntime();
    runtime.rooms.ROOM01 = {
        roomId: 'ROOM01', players: [{ id: 'host', name: 'Alice', index: 0, ready: true }],
        playerSettings: [{ type: 'human' }, { type: 'human' }, { type: 'human' }],
        maxPlayers: 3, hostPlayerIndex: 0, started: false,
    };
    const host = makeSocket('host', runtime.trace);
    host.roomId = 'ROOM01';
    host.playerIndex = 0;
    registerLobbySocketHandlers(host, runtime.dependencies);
    runtime.trace.length = 0;

    host.handlers.manageWaitingRoom({ roomId: 'ROOM01', action: 'slots', delta: -1 });
    assert.strictEqual(runtime.rooms.ROOM01.maxPlayers, 2);
    assert.strictEqual(runtime.rooms.ROOM01.playerSettings.length, 2);
    host.handlers.manageWaitingRoom({ roomId: 'ROOM01', action: 'slots', delta: 1 });
    assert.strictEqual(runtime.rooms.ROOM01.maxPlayers, 3);

    host.handlers.manageWaitingRoom({ roomId: 'ROOM01', action: 'start' });
    assert.deepStrictEqual(runtime.rooms.ROOM01.playerSettings.map(setting => setting.type), ['human', 'cpu', 'cpu']);
    assert.ok(runtime.trace.some(entry => entry[0] === 'check-start'));
});

runTest('待機室hostだけが自分以外の参加者を外せる', () => {
    const runtime = makeRuntime();
    const guestTrace = [];
    const guest = makeSocket('guest', guestTrace);
    guest.roomId = 'ROOM01';
    guest.playerIndex = 1;
    guest.leave = roomId => guestTrace.push(['leave', roomId]);
    guest.disconnect = force => guestTrace.push(['disconnect', force]);
    runtime.dependencies.io.sockets = { sockets: new Map([['guest', guest]]) };
    runtime.rooms.ROOM01 = {
        roomId: 'ROOM01',
        players: [
            { id: 'host', name: 'Alice', index: 0, participantId: 'p1' },
            { id: 'guest', name: 'Bob', index: 1, participantId: 'p2' },
        ],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        maxPlayers: 2,
        hostPlayerIndex: 0,
        started: false,
    };
    const host = makeSocket('host', runtime.trace);
    host.roomId = 'ROOM01';
    host.playerIndex = 0;
    registerLobbySocketHandlers(host, runtime.dependencies);
    runtime.trace.length = 0;

    const request = { roomId: 'room01', playerIndex: 1, participantId: 'p2' };
    for (const participantId of [undefined, null, '', ['p2'], { id: 'p2' }, 'p1']) {
        host.handlers.removeWaitingPlayer({ ...request, participantId });
        assert.strictEqual(runtime.trace.at(-1)[0], 'error');
    }
    const room = runtime.rooms.ROOM01;
    room.players[0].id = 'new-host-socket';
    host.handlers.removeWaitingPlayer(request);
    assert.strictEqual(runtime.trace.at(-1)[0], 'error');
    assert.deepStrictEqual(guestTrace, []);
    assert.strictEqual(room.players.length, 2);
    assert.strictEqual(room.lastTouchedAt, undefined);
    room.players[0].id = host.id;
    runtime.trace.length = 0;
    host.handlers.removeWaitingPlayer(request);

    assert.deepStrictEqual(runtime.rooms.ROOM01.players.map(player => player.index), [0]);
    assert.deepStrictEqual(guestTrace, [['leave', 'ROOM01'], ['disconnect', true]]);
    assert.ok(runtime.trace.some(entry => entry[0] === 'error' && entry[1] === 'guest'));
    assert.ok(runtime.trace.some(entry => entry[0] === 'room-emit' && entry[2] === 'playerList'));

    runtime.trace.length = 0;
    host.handlers.removeWaitingPlayer({ roomId: 'ROOM01', playerIndex: 0, participantId: 'p1' });
    assert.ok(runtime.trace.some(entry => entry[0] === 'error'));
});

runTest('待機室参加者は本人の準備状態だけを変更し全員準備後に開始判定する', () => {
    const runtime = makeRuntime();
    runtime.rooms.ROOM01 = {
        roomId: 'ROOM01',
        players: [
            { id: 'host', name: 'Alice', index: 0, ready: true },
            { id: 'guest', name: 'Bob', index: 1, ready: false },
        ],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        maxPlayers: 2,
        hostPlayerIndex: 0,
        started: false,
    };
    const guest = makeSocket('guest', runtime.trace);
    guest.roomId = 'ROOM01';
    guest.playerIndex = 1;
    registerLobbySocketHandlers(guest, runtime.dependencies);
    runtime.trace.length = 0;

    guest.handlers.setWaitingReady({ roomId: 'room01', ready: true });

    assert.strictEqual(runtime.rooms.ROOM01.players[1].ready, true);
    assert.ok(runtime.trace.some(entry => entry[0] === 'room-emit' && entry[2] === 'playerList'));
    assert.ok(runtime.trace.some(entry => entry[0] === 'check-start'));

    runtime.trace.length = 0;
    guest.handlers.setWaitingReady({ roomId: 'ROOM01', ready: 'yes' });
    assert.ok(runtime.trace.some(entry => entry[0] === 'error'));
    assert.strictEqual(runtime.rooms.ROOM01.players[1].ready, true);
});

runTest('待機室の非host・開始済みroomは参加者管理を変更しない', () => {
    const runtime = makeRuntime();
    runtime.rooms.ROOM01 = {
        roomId: 'ROOM01',
        players: [
            { id: 'host', name: 'Alice', index: 0, participantId: 'p1' },
            { id: 'guest', name: 'Bob', index: 1, participantId: 'p2' },
        ],
        playerSettings: [], maxPlayers: 2, hostPlayerIndex: 0, started: false,
    };
    const guest = makeSocket('guest', runtime.trace);
    guest.roomId = 'ROOM01';
    guest.playerIndex = 1;
    registerLobbySocketHandlers(guest, runtime.dependencies);
    runtime.trace.length = 0;
    guest.handlers.removeWaitingPlayer({ roomId: 'ROOM01', playerIndex: 0, participantId: 'p1' });
    assert.strictEqual(runtime.rooms.ROOM01.players.length, 2);
    assert.ok(runtime.trace.some(entry => entry[0] === 'error'));

    runtime.rooms.ROOM01.started = true;
    runtime.trace.length = 0;
    guest.handlers.removeWaitingPlayer({ roomId: 'ROOM01', playerIndex: 0, participantId: 'p1' });
    assert.strictEqual(runtime.rooms.ROOM01.players.length, 2);
});

runTest('createRoom handler はroom作成からemit/start-checkまで既存順序を維持する', () => {
    const runtime = makeRuntime();
    const socket = makeSocket('host', runtime.trace);
    registerLobbySocketHandlers(socket, runtime.dependencies);
    runtime.trace.length = 0;
    socket.handlers.createRoom({
        playerName: ' Alice ',
        playerCount: 2,
        playerSettings: [],
        enabledCards: ['麦畑'],
        enabledLandmarks: ['駅'],
        clientVersion: 'v1',
        hostlessRestoreVersion: 1,
    });
    assert.strictEqual(socket.roomId, 'ROOM01');
    assert.strictEqual(socket.playerIndex, 0);
    assert.strictEqual(socket.clientVersion, 'v1');
    assert.strictEqual(socket.hostlessRestoreVersion, 1);
    assert.strictEqual(runtime.rooms.ROOM01.players[0].name, 'Alice');
    assert.strictEqual(runtime.rooms.ROOM01.players[0].ready, false);
    assert.deepStrictEqual(runtime.trace.map(entry => entry[0]), [
        'require-payload',
        'mark-socket',
        'mark-rate',
        'join',
        'socket-emit',
        'room-emit',
        'check-start',
        'log',
    ]);
    assert.deepStrictEqual(runtime.trace[4], [
        'socket-emit',
        'roomCreated',
        { roomId: 'ROOM01', playerIndex: 0, playerName: 'Alice', reconnectToken: 'token-1', hostPlayerIndex: 0 },
    ]);
});

runTest('joinRoom handler は空きhuman席へ追加して既存emit順序を維持する', () => {
    const runtime = makeRuntime();
    runtime.rooms.ROOM01 = {
        roomId: 'ROOM01',
        players: [{ id: 'host', name: 'Alice', index: 0 }],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        maxPlayers: 2,
        started: false,
    };
    const socket = makeSocket('guest', runtime.trace);
    registerLobbySocketHandlers(socket, runtime.dependencies);
    runtime.trace.length = 0;
    socket.handlers.joinRoom({ roomId: 'ROOM01', playerName: ' Bob ', clientVersion: 'v2' });
    assert.strictEqual(socket.playerIndex, 1);
    assert.strictEqual(runtime.rooms.ROOM01.players[1].name, 'Bob');
    assert.strictEqual(runtime.rooms.ROOM01.players[1].ready, false);
    assert.deepStrictEqual(runtime.trace.map(entry => entry[0]), [
        'require-payload',
        'join',
        'socket-emit',
        'room-emit',
        'check-start',
    ]);
    assert.strictEqual(runtime.trace[2][1], 'roomJoined');
    assert.strictEqual(runtime.trace[2][2].playerName, 'Bob');
});

runTest('lobby handler はinvalid payloadを副作用なしで拒否する', () => {
    const runtime = makeRuntime();
    const socket = makeSocket('host', runtime.trace);
    registerLobbySocketHandlers(socket, runtime.dependencies);
    runtime.trace.length = 0;
    socket.handlers.createRoom(null);
    socket.handlers.joinRoom([]);
    assert.deepStrictEqual(runtime.trace, [
        ['require-payload', 'host'],
        ['require-payload', 'host'],
    ]);
    assert.deepStrictEqual(Object.keys(runtime.rooms), []);
});

runTest('lobby handler は公式オプション市場を対応clientだけに許可する', () => {
    const runtime = makeRuntime();
    const host = makeSocket('host', runtime.trace);
    registerLobbySocketHandlers(host, runtime.dependencies);
    runtime.trace.length = 0;
    host.handlers.createRoom({
        playerName: 'Alice', playerCount: 2, playerSettings: [],
        enabledLandmarks: ['駅'], marketRule: 'ten-type',
    });
    assert.strictEqual(runtime.rooms.ROOM01, undefined);
    assert.ok(runtime.trace.some(entry => entry[0] === 'error'));

    runtime.trace.length = 0;
    host.handlers.createRoom({
        playerName: 'Alice', playerCount: 2, playerSettings: [],
        enabledLandmarks: ['駅'], marketRule: 'ten-type', marketRuleVersion: 1,
    });
    assert.strictEqual(runtime.rooms.ROOM01.marketRule, 'ten-type');

    const guest = makeSocket('guest', runtime.trace);
    registerLobbySocketHandlers(guest, runtime.dependencies);
    runtime.trace.length = 0;
    guest.handlers.joinRoom({ roomId: 'ROOM01', playerName: 'Bob' });
    assert.strictEqual(runtime.rooms.ROOM01.players.length, 1);
    assert.ok(runtime.trace.some(entry => entry[0] === 'error'));

    runtime.trace.length = 0;
    guest.handlers.joinRoom({
        roomId: 'ROOM01', playerName: 'Bob', marketRuleVersion: 1,
    });
    assert.strictEqual(runtime.rooms.ROOM01.players.length, 2);
});

runTest('lobby handler はschema capabilityをplayerへ保存し不正値を副作用前に拒否する', () => {
    const runtime = makeRuntime();
    runtime.dependencies.resolveClientGameSchemaCapabilities = value => value && value.valid
        ? { ok: true, capabilities: { actionVersions: [0, 1], snapshotVersions: [0, 1] } }
        : { ok: false, capabilities: null, reason: 'invalid' };
    const socket = makeSocket('host', runtime.trace);
    registerLobbySocketHandlers(socket, runtime.dependencies);
    runtime.trace.length = 0;
    socket.handlers.createRoom({ playerName: 'Alice', playerCount: 2, playerSettings: [], gameSchemaCapabilities: {} });
    assert.deepStrictEqual(runtime.trace, [
        ['require-payload', 'host'], ['error', 'host', 'SCHEMA_CAPABILITY_INVALID'],
    ]);
    assert.deepStrictEqual(Object.keys(runtime.rooms), []);

    runtime.trace.length = 0;
    socket.handlers.createRoom({
        playerName: 'Alice', playerCount: 2, playerSettings: [],
        enabledLandmarks: ['駅'], gameSchemaCapabilities: { valid: true },
    });
    assert.deepStrictEqual(runtime.rooms.ROOM01.players[0].gameSchemaCapabilities, {
        actionVersions: [0, 1], snapshotVersions: [0, 1],
    });
});

runTest('joinRoom handler はroom内peerと共通schemaがない候補を追加しない', () => {
    const runtime = makeRuntime();
    runtime.rooms.ROOM01 = {
        roomId: 'ROOM01', players: [{ id: 'host', name: 'Alice', index: 0 }],
        playerSettings: [{ type: 'human' }, { type: 'human' }], maxPlayers: 2, started: false,
    };
    runtime.dependencies.negotiateRoomGameSchemaCandidate = () => ({ ok: false, reason: 'no-common' });
    const socket = makeSocket('guest', runtime.trace);
    registerLobbySocketHandlers(socket, runtime.dependencies);
    runtime.trace.length = 0;
    socket.handlers.joinRoom({ roomId: 'ROOM01', playerName: 'Bob' });
    assert.deepStrictEqual(runtime.trace, [
        ['require-payload', 'guest'], ['error', 'guest', 'SCHEMA_VERSION_UNSUPPORTED'],
    ]);
    assert.strictEqual(runtime.rooms.ROOM01.players.length, 1);
});

runTest('待機室の使用カード変更は現hostだけを許可し全員の準備完了を解除する', () => {
    const runtime = makeRuntime();
    const room = runtime.rooms.ROOM01 = {
        roomId: 'ROOM01', hostPlayerIndex: 0, started: false,
        players: [{ id: 'host', index: 0, ready: true }, { id: 'guest', index: 1, ready: true }],
        enabledCards: ['麦畑', '牧場'], enabledLandmarks: ['駅', '港'],
    };
    const host = makeSocket('host', runtime.trace);
    Object.assign(host, { roomId: 'ROOM01', playerIndex: 0 });
    registerLobbySocketHandlers(host, runtime.dependencies);
    const selection = { roomId: 'ROOM01', action: 'selection', enabledCards: ['麦畑'], enabledLandmarks: ['駅'] };
    host.handlers.manageWaitingRoom(selection);
    assert.deepStrictEqual(room.enabledCards, ['麦畑']);
    assert.deepStrictEqual(room.enabledLandmarks, ['駅']);
    assert.ok(room.players.every(player => !player.ready));
    assert.ok(!runtime.trace.some(entry => entry[0] === 'check-start'));
    const before = JSON.stringify(room);
    for (const invalid of [
        { ...selection, enabledCards: [] },
        { ...selection, enabledLandmarks: [] },
        { ...selection, enabledLandmarks: ['invalid'] },
    ]) {
        host.handlers.manageWaitingRoom(invalid);
        assert.strictEqual(JSON.stringify(room), before);
    }
    for (const [id, index] of [['guest', 1], ['stale-host', 0]]) {
        const socket = makeSocket(id, runtime.trace);
        Object.assign(socket, { roomId: 'ROOM01', playerIndex: index });
        registerLobbySocketHandlers(socket, runtime.dependencies);
        socket.handlers.manageWaitingRoom({ ...selection, enabledCards: ['牧場'] });
        assert.strictEqual(JSON.stringify(room), before);
    }
    room.started = true;
    host.handlers.manageWaitingRoom({ ...selection, enabledCards: ['牧場'] });
    assert.deepStrictEqual(room.enabledCards, ['麦畑']);
});

runTest('待機室の数値欄は数値文字列を受理し配列やオブジェクトを変換せず拒否する', () => {
    const { rooms, trace, dependencies } = makeRuntime();
    const host = makeSocket('host', trace);
    registerLobbySocketHandlers(host, dependencies);
    const roomId = 'ROOM01';
    for (const playerCount of [[2], { toString: null }]) {
        host.handlers.createRoom({ playerName: 'host', playerCount });
        assert.strictEqual(trace.at(-1)[0], 'error');
        assert.strictEqual(rooms[roomId], undefined);
    }
    host.handlers.createRoom({ playerName: 'host', playerCount: '2' });
    const room = rooms[roomId];
    room.players.push({ id: 'guest', index: 1, name: 'guest', participantId: 'p2' });
    for (const value of [true, [1], null, ' ', { toString: null }]) {
        host.handlers.removeWaitingPlayer({ roomId, playerIndex: value, participantId: 'p2' });
        assert.strictEqual(trace.at(-1)[0], 'error');
        assert.strictEqual(room.players.length, 2);
        host.handlers.manageWaitingRoom({ roomId, action: 'slots', delta: value });
        assert.strictEqual(trace.at(-1)[0], 'error');
        assert.strictEqual(room.maxPlayers, 2);
    }
    host.handlers.removeWaitingPlayer({ roomId, playerIndex: '1', participantId: 'p2' });
    assert.strictEqual(room.players.length, 1);
    host.handlers.manageWaitingRoom({ roomId, action: 'slots', delta: '1' });
    assert.strictEqual(room.maxPlayers, 3);
});

runTest('待機室の増減枠は残る席のRLモデルに対応する人数のときだけ反映する', () => {
    const { RLModelPortfolio } = require('./helpers/rl-model-portfolio').loadPortfolio();
    require('./helpers/restore-test-env');
    const { hasInvalidOnlineRlModelSettings } = require('../server');
    for (const [id, count, delta, accepted] of [
        ['seed71', 2, 1, false], ['seed145', 4, -1, false], ['seed145', 4, 1, false],
        ['seed103', 3, -1, false], ['seed103', 3, 1, true],
    ]) {
        const runtime = makeRuntime();
        runtime.dependencies.hasInvalidOnlineRlModelSettings = hasInvalidOnlineRlModelSettings;
        const model = RLModelPortfolio.modelById(id, count);
        const settings = Array.from({ length: count }, () => ({ type: 'human' }));
        settings[1] = { type: 'cpu', difficulty: 'rl', rlModelId: model.id, rlModelSha256: model.sha256 };
        const room = runtime.rooms.ROOM01 = {
            roomId: 'ROOM01', players: [{ id: 'host', index: 0, ready: false }],
            playerSettings: settings, maxPlayers: count, hostPlayerIndex: 0, started: false,
        };
        const host = makeSocket('host', runtime.trace);
        host.roomId = 'ROOM01';
        host.playerIndex = 0;
        registerLobbySocketHandlers(host, runtime.dependencies);
        const before = JSON.stringify(room);
        host.handlers.manageWaitingRoom({ roomId: 'ROOM01', action: 'slots', delta });
        assert.strictEqual(room.maxPlayers, accepted ? count + delta : count);
        assert.strictEqual(runtime.trace.some(row => row[0] === 'check-start'), accepted);
        if (!accepted) {
            assert.strictEqual(JSON.stringify(room), before);
            assert.match(runtime.trace.find(row => row[0] === 'error')[2], /深層学習AI.*人数/);
        }
    }
});

runTest('退出の再送は部屋消滅後も成功を返し、再入室した席を解除しない', () => {
    const runtime = makeRuntime();
    const host = makeSocket('host', runtime.trace);
    const enter = () => {
        host.roomId = 'ROOM01';
        host.playerIndex = 0;
        runtime.rooms.ROOM01 = { players: [{ index: 0, id: host.id }], started: false };
    };
    let departures = 0;
    runtime.dependencies.leaveWaitingRoom = (socket, roomId) => {
        departures++;
        socket.roomId = null;
        socket.playerIndex = null;
        delete runtime.rooms[roomId];
    };
    registerLobbySocketHandlers(host, runtime.dependencies);
    const replies = [];
    const attempt = (requestId, roomId = 'ROOM01') =>
        host.handlers.leaveWaitingRoom({ roomId, requestId }, ok => replies.push(ok));
    enter();
    attempt(1);
    attempt(1);
    attempt(1, 'ROOM02');
    assert.strictEqual(departures, 1);
    enter();
    attempt(1);
    assert.ok(runtime.rooms.ROOM01);
    attempt(2);
    assert.strictEqual(departures, 2);
    assert.deepStrictEqual(replies, [true, true, false, false, true]);
});
