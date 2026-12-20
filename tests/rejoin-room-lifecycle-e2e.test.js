'use strict';

const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const {
    configureSocketE2EHeartbeat,
    onceSocketEvent: onceEvent,
} = require('./helpers/socket-e2e');

process.env.CANONICAL_STATE_STORE = 'noop';
process.env.GAME_SCHEMA_NEGOTIATION_ENABLED = '1';
const serverModule = require('../server');
const connectClient = require('socket.io-client');

function connect(origin) {
    return connectClient(origin, { transports: ['websocket'], forceNew: true, reconnection: false });
}

async function createStartedRoom(clients, names) {
    const starts = clients.map(socket => onceEvent(socket, 'gameStart'));
    const createdPromise = onceEvent(clients[0], 'roomCreated');
    clients[0].emit('createRoom', {
        playerName: names[0],
        playerCount: 2,
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        clientVersion: 'rejoin-room-lifecycle-e2e',
    });
    const created = await createdPromise;
    clients[0].emit('setWaitingReady', { roomId: created.roomId, ready: true });
    const joinedPromise = onceEvent(clients[1], 'roomJoined');
    clients[1].emit('joinRoom', {
        roomId: created.roomId,
        playerName: names[1],
        clientVersion: 'rejoin-room-lifecycle-e2e',
    });
    const joined = await joinedPromise;
    clients[1].emit('setWaitingReady', { roomId: created.roomId, ready: true });
    await Promise.all(starts);
    return { roomId: created.roomId, tokens: [created.reconnectToken, joined.reconnectToken] };
}

runTest('rejoin room lifecycle e2e: active socketは別roomへ再参加せず元roomの切断処理を維持する', async () => {
    const httpServer = serverModule.__io.httpServer;
    const restoreHeartbeat = configureSocketE2EHeartbeat(serverModule.__io);
    await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + httpServer.address().port;
    const roomAClients = [connect(origin), connect(origin)];
    const roomBClients = [connect(origin), connect(origin)];
    const clients = roomAClients.concat(roomBClients);

    try {
        await Promise.all(clients.map(socket => onceEvent(socket, 'connect')));
        const roomA = await createStartedRoom(roomAClients, ['Alice', 'Amy']);
        const roomB = await createStartedRoom(roomBClients, ['Bob', 'Ben']);
        const rejected = onceEvent(roomAClients[0], 'appError');

        roomAClients[0].emit('rejoinRoom', {
            roomId: roomB.roomId,
            playerIndex: 0,
            playerName: 'Bob',
            reconnectToken: roomB.tokens[0],
            clientVersion: 'rejoin-room-lifecycle-e2e',
        });

        assert.strictEqual(await rejected, 'すでに別のルームに参加しています');
        const serverSocket = serverModule.__io.sockets.sockets.get(roomAClients[0].id);
        assert.strictEqual(serverSocket.roomId, roomA.roomId);
        assert.strictEqual(serverSocket.playerIndex, 0);
        assert.strictEqual(serverSocket.rooms.has(roomA.roomId), true);
        assert.strictEqual(serverSocket.rooms.has(roomB.roomId), false);
        assert.strictEqual(serverModule.__rooms[roomA.roomId].players[0].id, roomAClients[0].id);
        assert.strictEqual(serverModule.__rooms[roomB.roomId].players[0].id, roomBClients[0].id);

        const disconnected = onceEvent(roomAClients[1], 'playerDisconnected');
        const hostChanged = onceEvent(roomAClients[1], 'hostChanged');
        roomAClients[0].close();
        assert.strictEqual((await disconnected).playerIndex, 0);
        assert.strictEqual((await hostChanged).newHostPlayerIndex, 1);
        assert.strictEqual(serverModule.__rooms[roomA.roomId].players[0].id, null);
        assert.strictEqual(serverModule.__rooms[roomA.roomId].hostPlayerIndex, 1);
    } finally {
        clients.forEach(socket => socket.close());
        await new Promise(resolve => serverModule.__io.close(resolve));
        restoreHeartbeat();
    }
});

runTest('rejoin room lifecycle e2e: 待機席は切断中に開始せず同一token復帰後だけ開始する', async () => {
    const httpServer = serverModule.__io.httpServer;
    const restoreHeartbeat = configureSocketE2EHeartbeat(serverModule.__io);
    await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + httpServer.address().port;
    const host = connect(origin);
    const guest = connect(origin);
    let rejoined = null;
    try {
        await Promise.all([onceEvent(host, 'connect'), onceEvent(guest, 'connect')]);
        const createdPromise = onceEvent(host, 'roomCreated');
        host.emit('createRoom', {
            playerName: 'Alice',
            playerCount: 3,
            playerSettings: [{ type: 'human' }, { type: 'human' }, { type: 'human' }],
            clientVersion: 'waiting-rejoin-e2e',
        });
        const created = await createdPromise;
        const joinedPromise = onceEvent(guest, 'roomJoined');
        guest.emit('joinRoom', {
            roomId: created.roomId,
            playerName: 'Bob',
            clientVersion: 'waiting-rejoin-e2e',
        });
        const joined = await joinedPromise;
        const guestServerSocket = serverModule.__io.sockets.sockets.get(guest.id);
        guestServerSocket.conn.close();
        await new Promise(resolve => setTimeout(resolve, 30));
        const room = serverModule.__rooms[created.roomId];
        assert.strictEqual(room.started, false);
        assert.strictEqual(room.players.find(player => player.index === joined.playerIndex).id, null);
        assert.ok(room.players.find(player => player.index === joined.playerIndex).reservedUntil > Date.now());

        rejoined = connect(origin);
        await onceEvent(rejoined, 'connect');
        const roomJoinedPromise = onceEvent(rejoined, 'roomJoined');
        rejoined.emit('rejoinRoom', {
            roomId: created.roomId,
            playerIndex: joined.playerIndex,
            playerName: 'Bob',
            reconnectToken: joined.reconnectToken,
            clientVersion: 'waiting-rejoin-e2e',
        });
        const resumed = await roomJoinedPromise;
        assert.strictEqual(resumed.playerIndex, joined.playerIndex);
        assert.strictEqual(room.players.find(player => player.index === joined.playerIndex).id, rejoined.id);
        assert.strictEqual(room.started, false);
    } finally {
        host.close();
        guest.close();
        if (rejoined) rejoined.close();
        await new Promise(resolve => serverModule.__io.close(resolve));
        restoreHeartbeat();
    }
});

runTest('rejoin room lifecycle e2e: namespace disconnectは席を予約し明示退出だけ即時削除する', async () => {
    const httpServer = serverModule.__io.httpServer;
    const restoreHeartbeat = configureSocketE2EHeartbeat(serverModule.__io);
    await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + httpServer.address().port;
    const host = connect(origin);
    const guest = connect(origin);
    let rejoined = null;
    try {
        await Promise.all([onceEvent(host, 'connect'), onceEvent(guest, 'connect')]);
        const createdPromise = onceEvent(host, 'roomCreated');
        host.emit('createRoom', {
            playerName: 'Alice',
            playerCount: 3,
            playerSettings: [{ type: 'human' }, { type: 'human' }, { type: 'human' }],
            clientVersion: 'waiting-namespace-rejoin-e2e',
        });
        const created = await createdPromise;
        const rosters = [];
        host.on('playerList', (_, state) => rosters.push(state.participants));
        const joinedPromise = onceEvent(guest, 'roomJoined');
        const initialList = onceEvent(guest, 'playerList');
        guest.emit('joinRoom', {
            roomId: created.roomId,
            playerName: 'Bob',
            clientVersion: 'waiting-namespace-rejoin-e2e',
        });
        const joined = await joinedPromise;
        await initialList;
        guest.disconnect();
        const room = serverModule.__rooms[created.roomId];
        let reserved = room.players.find(player => player.index === joined.playerIndex);
        for (let attempt = 0; attempt < 50 && reserved && reserved.id !== null; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 10));
            reserved = room.players.find(player => player.index === joined.playerIndex);
        }
        assert.strictEqual(room.started, false);
        assert.strictEqual(reserved.id, null);
        assert.ok(reserved.reservedUntil > Date.now());

        rejoined = connect(origin);
        await onceEvent(rejoined, 'connect');
        const resumedPromise = onceEvent(rejoined, 'roomJoined');
        const rejoinedListPromise = onceEvent(host, 'playerList');
        rejoined.emit('rejoinRoom', {
            roomId: created.roomId,
            playerIndex: joined.playerIndex,
            playerName: 'Bob',
            reconnectToken: joined.reconnectToken,
            clientVersion: 'waiting-namespace-rejoin-e2e',
        });
        await resumedPromise;
        await rejoinedListPromise;
        assert.strictEqual(reserved.id, rejoined.id);
        const participantId = rosters.at(-1).find(player => player.index === joined.playerIndex).participantId;
        assert.ok(participantId && participantId !== joined.reconnectToken && participantId !== rejoined.id);
        const appearances = rosters.flat().filter(player => player.index === joined.playerIndex);
        assert.ok(appearances.some(player => !player.connected));
        assert.ok(appearances.every(player => player.participantId === participantId));
        assert.ok(!JSON.stringify(rosters).includes(joined.reconnectToken));

        const leftListPromise = onceEvent(host, 'playerList');
        const leaveAckPromise = new Promise(resolve => {
            rejoined.emit('leaveWaitingRoom', { roomId: created.roomId }, resolve);
        });
        assert.strictEqual(await leaveAckPromise, true);
        const departed = serverModule.__io.sockets.sockets.get(rejoined.id);
        assert.ok(departed.connected);
        assert.strictEqual(departed.rooms.has(created.roomId), false);
        assert.strictEqual(departed.roomId, null);
        assert.strictEqual(departed.playerIndex, null);
        assert.strictEqual((await leftListPromise).includes('Bob'), false);
        assert.strictEqual(room.players.some(player => player.index === joined.playerIndex), false);

        // Even the same connection, name and seat represent a new participant after an explicit leave.
        const newList = onceEvent(host, 'playerList');
        rejoined.emit('joinRoom', { roomId: created.roomId, playerName: 'Bob' });
        await newList;
        const replacement = rosters.at(-1).find(player => player.index === joined.playerIndex);
        assert.ok(replacement.participantId && replacement.participantId !== participantId);
        const stale = { roomId: created.roomId, playerIndex: joined.playerIndex, participantId };
        const rejected = onceEvent(host, 'appError');
        host.emit('removeWaitingPlayer', stale);
        assert.match(await rejected, /参加者が変わりました/);
        assert.ok(rejoined.connected);
        assert.strictEqual(room.players.length, 2);
        const removed = onceEvent(rejoined, 'appError');
        const updated = onceEvent(host, 'playerList');
        host.emit('removeWaitingPlayer', { ...stale, participantId: replacement.participantId });
        assert.match(await removed, /ホストが待機室から外しました/);
        assert.strictEqual((await updated).includes('Bob'), false);
        assert.strictEqual(room.players.length, 1);

        const expiry = onceEvent(host, 'appError');
        const hostSocket = serverModule.__io.sockets.sockets.get(host.id);
        serverModule.cleanupExpiredRooms(Date.now() + serverModule.ROOM_LIFECYCLE_LIMITS.pendingRoomTtlMs + 1);
        assert.match(await expiry, /待機室の有効期限/);
        assert.strictEqual(hostSocket.rooms.has(created.roomId), false);
        assert.strictEqual(hostSocket.roomId, null);
        assert.strictEqual(hostSocket.playerIndex, null);
        assert.strictEqual(serverModule.__rooms[created.roomId], undefined);
    } finally {
        host.close();
        guest.close();
        if (rejoined) rejoined.close();
        await new Promise(resolve => serverModule.__io.close(resolve));
        restoreHeartbeat();
    }
});

runTest('rejoin room lifecycle e2e: 開始直後に切れた席は同一tokenで開始payloadから復帰する', async () => {
    const httpServer = serverModule.__io.httpServer;
    const restoreHeartbeat = configureSocketE2EHeartbeat(serverModule.__io);
    await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + httpServer.address().port;
    const host = connect(origin);
    const guest = connect(origin);
    let rejoined = null;
    try {
        await Promise.all([onceEvent(host, 'connect'), onceEvent(guest, 'connect')]);
        const hostStartPromise = onceEvent(host, 'gameStart');
        const createdPromise = onceEvent(host, 'roomCreated');
        host.emit('createRoom', {
            playerName: 'Alice',
            playerCount: 2,
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            clientVersion: 'game-start-rejoin-e2e',
        });
        const created = await createdPromise;
        host.emit('setWaitingReady', { roomId: created.roomId, ready: true });
        const joinedPromise = onceEvent(guest, 'roomJoined');
        guest.emit('joinRoom', {
            roomId: created.roomId,
            playerName: 'Bob',
            clientVersion: 'game-start-rejoin-e2e',
        });
        const joined = await joinedPromise;
        guest.emit('setWaitingReady', { roomId: created.roomId, ready: true });
        await hostStartPromise;
        const room = serverModule.__rooms[created.roomId];
        assert.strictEqual(room.started, true);

        const disconnected = onceEvent(host, 'playerDisconnected');
        guest.disconnect();
        assert.strictEqual((await disconnected).playerIndex, joined.playerIndex);
        assert.strictEqual(room.players.find(player => player.index === joined.playerIndex).id, null);

        rejoined = connect(origin);
        await onceEvent(rejoined, 'connect');
        const resumedPromise = onceEvent(rejoined, 'rejoinData');
        rejoined.emit('rejoinRoom', {
            roomId: created.roomId,
            playerIndex: joined.playerIndex,
            playerName: 'Bob',
            reconnectToken: joined.reconnectToken,
            clientVersion: 'game-start-rejoin-e2e',
        });
        const resumed = await resumedPromise;
        assert.deepStrictEqual(resumed.gameStartPayload.playerNames.slice().sort(), ['Alice', 'Bob']);
        assert.strictEqual(resumed.playerIndex, joined.playerIndex);
        assert.strictEqual(room.players.find(player => player.index === joined.playerIndex).id, rejoined.id);
    } finally {
        host.close();
        guest.close();
        if (rejoined) rejoined.close();
        await new Promise(resolve => serverModule.__io.close(resolve));
        restoreHeartbeat();
    }
});

runTest('rejoin room lifecycle e2e: gameStart配信直前の切断を旧schema clientが同一tokenで復帰する', async () => {
    const io = serverModule.__io;
    const httpServer = io.httpServer;
    const restoreHeartbeat = configureSocketE2EHeartbeat(io);
    await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + httpServer.address().port;
    const host = connect(origin);
    const guest = connect(origin);
    let rejoined = null;
    const originalTo = io.to;
    let interceptedStart = false;
    let guestReceivedGameStart = false;
    guest.on('gameStart', () => { guestReceivedGameStart = true; });
    try {
        await Promise.all([onceEvent(host, 'connect'), onceEvent(guest, 'connect')]);
        const createdPromise = onceEvent(host, 'roomCreated');
        host.emit('createRoom', {
            playerName: 'CurrentHost',
            playerCount: 2,
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            gameSchemaCapabilities: { actionVersions: [0, 1], snapshotVersions: [0, 1] },
            clientVersion: 'schema-race-current',
        });
        const created = await createdPromise;
        host.emit('setWaitingReady', { roomId: created.roomId, ready: true });
        const joinedPromise = onceEvent(guest, 'roomJoined');
        guest.emit('joinRoom', {
            roomId: created.roomId,
            playerName: 'LegacyGuest',
            clientVersion: 'schema-race-legacy',
        });
        const joined = await joinedPromise;

        io.to = function (targetRoomId, ...args) {
            const broadcaster = originalTo.call(this, targetRoomId, ...args);
            if (targetRoomId !== created.roomId) return broadcaster;
            return {
                emit(event, ...eventArgs) {
                    if (event === 'gameStart' && !interceptedStart) {
                        interceptedStart = true;
                        const room = serverModule.__rooms[created.roomId];
                        assert.strictEqual(room.started, true, 'start admission must commit before broadcast');
                        assert.deepStrictEqual(room.gameStartPayload.gameSchema, {
                            actionVersion: 0,
                            snapshotVersion: 0,
                        }, 'mixed current/legacy peers must negotiate the legacy wire schema');
                        const guestServerSocket = io.sockets.sockets.get(guest.id);
                        assert.ok(guestServerSocket, 'guest server socket must still exist at the broadcast boundary');
                        guestServerSocket.disconnect(true);
                    }
                    return broadcaster.emit(event, ...eventArgs);
                },
            };
        };

        const hostStartPromise = onceEvent(host, 'gameStart');
        const disconnectedPromise = onceEvent(host, 'playerDisconnected');
        guest.emit('setWaitingReady', { roomId: created.roomId, ready: true });
        const [gameStart, disconnected] = await Promise.all([hostStartPromise, disconnectedPromise]);
        assert.strictEqual(interceptedStart, true);
        assert.strictEqual(guestReceivedGameStart, false);
        assert.strictEqual(disconnected.playerIndex, joined.playerIndex);
        assert.deepStrictEqual(gameStart.gameSchema, { actionVersion: 0, snapshotVersion: 0 });
        const room = serverModule.__rooms[created.roomId];
        assert.strictEqual(room.players.find(player => player.index === joined.playerIndex).id, null);

        rejoined = connect(origin);
        await onceEvent(rejoined, 'connect');
        const rejoinDataPromise = onceEvent(rejoined, 'rejoinData');
        rejoined.emit('rejoinRoom', {
            roomId: created.roomId,
            playerIndex: joined.playerIndex,
            playerName: 'LegacyGuest',
            reconnectToken: joined.reconnectToken,
            clientVersion: 'schema-race-legacy',
        });
        const rejoinData = await rejoinDataPromise;
        assert.strictEqual(rejoinData.playerIndex, joined.playerIndex);
        assert.deepStrictEqual(rejoinData.gameStartPayload.gameSchema, {
            actionVersion: 0,
            snapshotVersion: 0,
        });
        assert.strictEqual(room.players.find(player => player.index === joined.playerIndex).id, rejoined.id);
    } finally {
        io.to = originalTo;
        host.close();
        guest.close();
        if (rejoined) rejoined.close();
        await new Promise(resolve => io.close(resolve));
        restoreHeartbeat();
    }
});
