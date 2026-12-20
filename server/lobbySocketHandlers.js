const { randomUUID } = require('node:crypto');
const { parseNumericSetting } = require('./gameSettings');
const { leaveRoomMembership } = require('./roomSocketRuntime');
const { planCreateRoomAdmission, planJoinRoomAdmission } = require('./lobbyAdmission');

// Public identity for this admission only. Reconnecting keeps it, leaving and rejoining replaces it.
function createWaitingPlayer(socket, name, index, reconnectToken) {
    return {
        id: socket.id, name, index, participantId: randomUUID(), reconnectToken, ready: false,
        gameSchemaCapabilities: socket.gameSchemaCapabilities,
    };
}

function registerLobbySocketHandlers(socket, dependencies) {
    const {
        requirePlainSocketPayload,
        sanitizeName,
        emitAppError,
        hasInvalidOnlineRlModelSettings,
        normalizePlayerSettings,
        normalizeCpuSpeed,
        validateCreateRoomLifecycle,
        rooms,
        generateRoomId,
        generateReconnectToken,
        normalizeEnabledCards,
        normalizeMarketRule,
        landmarkNames,
        markCreateRoomForSocket,
        createRoomRateKeyForSocket,
        markCreateRoomForRateKey,
        buildPlayerList,
        buildLobbyState,
        io,
        checkGameStart,
        leaveWaitingRoom: leaveWaitingRoomEffect,
        validateSocketCanEnterRoom,
        isValidRoomId,
        pruneExpiredWaitingReservations: pruneExpiredWaitingReservationsEffect = () => [],
    } = dependencies;
    const now = typeof dependencies.now === 'function' ? dependencies.now : Date.now;
    const normalizedMarketRule = typeof normalizeMarketRule === 'function'
        ? normalizeMarketRule
        : value => value === 'ten-type' ? 'ten-type' : 'standard';
    const log = typeof dependencies.log === 'function' ? dependencies.log : console.log;
    const resolveGameSchemaCapabilities = typeof dependencies.resolveClientGameSchemaCapabilities === 'function'
        ? dependencies.resolveClientGameSchemaCapabilities
        : (() => ({ ok: true, capabilities: null, reason: '' }));
    const negotiateSchemaCandidate = typeof dependencies.negotiateRoomGameSchemaCandidate === 'function'
        ? dependencies.negotiateRoomGameSchemaCandidate
        : (() => ({ ok: true, reason: '' }));

    socket.on('createRoom', payload => {
        if (!requirePlainSocketPayload(socket, payload)) return;
        let { playerName, playerCount, playerSettings, cpuSpeed, enabledCards, enabledLandmarks, marketRule, marketRuleVersion, clientVersion, hostlessRestoreVersion, gameSchemaCapabilities } = payload;
        const schemaResolution = resolveGameSchemaCapabilities(gameSchemaCapabilities);
        if (!schemaResolution.ok) { emitAppError(socket, 'SCHEMA_CAPABILITY_INVALID'); return; }
        socket.gameSchemaCapabilities = schemaResolution.capabilities;
        socket.clientVersion = clientVersion || 'unknown';
        socket.hostlessRestoreVersion = hostlessRestoreVersion === 1 ? 1 : 0;
        playerName = sanitizeName(playerName);
        if (!playerName) { emitAppError(socket, '名前が無効です'); return; }
        playerCount = parseNumericSetting(playerCount);
        if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 10) {
            emitAppError(socket, 'プレイヤー数が無効です');
            return;
        }
        if (hasInvalidOnlineRlModelSettings(playerSettings, playerCount)) {
            emitAppError(socket, 'RLモデルIDが無効です');
            return;
        }
        playerSettings = normalizePlayerSettings(playerSettings, playerCount);
        cpuSpeed = normalizeCpuSpeed(cpuSpeed);
        const createdAt = now();
        const roomLifecycle = validateCreateRoomLifecycle(socket, createdAt, rooms);
        if (!roomLifecycle.ok) {
            emitAppError(socket, roomLifecycle.message);
            return;
        }
        const roomId = generateRoomId();
        const reconnectToken = generateReconnectToken();
        const selectedCards = normalizeEnabledCards(enabledCards);
        if (normalizedMarketRule(marketRule) === 'ten-type' && marketRuleVersion !== 1) {
            emitAppError(socket, 'この市場ルールで遊ぶにはアプリを更新してください');
            return;
        }
        const admission = planCreateRoomAdmission({
            enabledLandmarks,
            allLandmarks: landmarkNames(),
            playerSettings,
        });
        if (!admission.ok) {
            emitAppError(socket, admission.message);
            return;
        }
        const { selectedLandmarks, hostIndex } = admission;
        markCreateRoomForSocket(socket, createdAt);
        markCreateRoomForRateKey(createRoomRateKeyForSocket(socket), createdAt);
        rooms[roomId] = {
            roomId,
            createdAt,
            lastTouchedAt: createdAt,
            enabledCards: selectedCards,
            enabledLandmarks: selectedLandmarks,
            marketRule: normalizedMarketRule(marketRule),
            players: [createWaitingPlayer(socket, playerName, hostIndex, reconnectToken)],
            hostPlayerIndex: hostIndex,
            hostEpoch: 0,
            actionSeq: 0,
            acceptedClientActions: {},
            maxPlayers: playerCount,
            playerSettings,
            cpuSpeed,
            started: false,
            gameGeneration: 0,
        };
        socket.join(roomId);
        socket.roomId = roomId;
        socket.playerIndex = hostIndex;
        socket.emit('roomCreated', {
            roomId, playerIndex: hostIndex, playerName, reconnectToken, hostPlayerIndex: hostIndex,
        });
        io.to(roomId).emit('playerList', buildPlayerList(rooms[roomId]), buildLobbyState(rooms[roomId]));
        checkGameStart(io, roomId);
        log('ルーム作成: ' + roomId + ' (' + playerCount + '人)');
    });

    socket.on('joinRoom', payload => {
        if (!requirePlainSocketPayload(socket, payload)) return;
        let { roomId, playerName, clientVersion, hostlessRestoreVersion, marketRuleVersion, gameSchemaCapabilities } = payload;
        const schemaResolution = resolveGameSchemaCapabilities(gameSchemaCapabilities);
        if (!schemaResolution.ok) { emitAppError(socket, 'SCHEMA_CAPABILITY_INVALID'); return; }
        socket.gameSchemaCapabilities = schemaResolution.capabilities;
        socket.clientVersion = clientVersion || 'unknown';
        socket.hostlessRestoreVersion = hostlessRestoreVersion === 1 ? 1 : 0;
        playerName = sanitizeName(playerName);
        if (!playerName) { emitAppError(socket, '名前が無効です'); return; }
        if (!isValidRoomId(roomId)) { emitAppError(socket, 'ルームが見つかりません'); return; }
        const room = rooms[roomId];
        if (!room) { emitAppError(socket, 'ルームが見つかりません'); return; }
        if (room.marketRule === 'ten-type' && marketRuleVersion !== 1) {
            emitAppError(socket, 'この市場ルールで遊ぶにはアプリを更新してください');
            return;
        }
        pruneExpiredWaitingReservationsEffect(room, now());
        const roomEntry = validateSocketCanEnterRoom(socket, roomId, rooms);
        if (!roomEntry.ok) { emitAppError(socket, roomEntry.message); return; }
        const admission = planJoinRoomAdmission({ room, socketId: socket.id, playerName });
        if (!admission.ok) { emitAppError(socket, admission.message); return; }
        const { playerIndex } = admission;
        const schemaCandidate = negotiateSchemaCandidate(room, playerIndex, schemaResolution.capabilities);
        if (!schemaCandidate.ok) { emitAppError(socket, 'SCHEMA_VERSION_UNSUPPORTED'); return; }
        const reconnectToken = generateReconnectToken();
        room.lastTouchedAt = now();
        room.players.push(createWaitingPlayer(socket, playerName, playerIndex, reconnectToken));
        socket.join(roomId);
        socket.roomId = roomId;
        socket.playerIndex = playerIndex;
        pruneExpiredWaitingReservationsEffect(room, now());
        socket.emit('roomJoined', {
            roomId, playerIndex, playerName, reconnectToken, hostPlayerIndex: room.hostPlayerIndex,
        });
        io.to(roomId).emit('playerList', buildPlayerList(room), buildLobbyState(room));
        checkGameStart(io, roomId);
    });

    // Keep one receipt per connection. A lost ACK should not strand a client
    // after we removed its seat, including when the final player left.
    let lastLeave = null;
    socket.on('leaveWaitingRoom', (payload, acknowledge) => {
        if (!requirePlainSocketPayload(socket, payload)) {
            if (typeof acknowledge === 'function') acknowledge(false);
            return;
        }
        const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
        const requestId = payload.requestId;
        const tracked = Number.isSafeInteger(requestId) && requestId > 0;
        if (tracked && lastLeave && requestId <= lastLeave.requestId) {
            const same = requestId === lastLeave.requestId && roomId === lastLeave.roomId;
            if (typeof acknowledge === 'function') acknowledge(same && !socket.roomId);
            return;
        }
        const room = rooms[roomId];
        if (!room || room.started || socket.roomId !== roomId ||
                !room.players.some(player => player && player.id === socket.id &&
                    player.index === socket.playerIndex) ||
                typeof leaveWaitingRoomEffect !== 'function') {
            if (typeof acknowledge === 'function') acknowledge(false);
            return;
        }
        leaveWaitingRoomEffect(socket, roomId, room);
        if (tracked) lastLeave = { roomId, requestId };
        if (typeof acknowledge === 'function') acknowledge(true);
    });

    socket.on('removeWaitingPlayer', payload => {
        if (!requirePlainSocketPayload(socket, payload)) return;
        const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
        const playerIndex = parseNumericSetting(payload.playerIndex);
        const room = rooms[roomId];
        if (!room || room.started || socket.roomId !== roomId ||
                socket.playerIndex !== room.hostPlayerIndex ||
                !room.players.some(player => player.index === room.hostPlayerIndex && player.id === socket.id) ||
                !Number.isInteger(playerIndex) || playerIndex < 0 ||
                playerIndex === room.hostPlayerIndex) {
            emitAppError(socket, '待機中の参加者を外せません');
            return;
        }
        const target = room.players.find(player => player.index === playerIndex);
        if (!target) {
            emitAppError(socket, '待機中の参加者が見つかりません');
            return;
        }
        if (typeof payload.participantId !== 'string' || !payload.participantId) {
            emitAppError(socket, '参加者を確認できません。アプリを更新してください。');
            return;
        }
        if (payload.participantId !== target.participantId) {
            emitAppError(socket, '待機室の参加者が変わりました。もう一度選んでください。');
            return;
        }
        room.players = room.players.filter(player => player !== target);
        room.lastTouchedAt = now();
        const targetSocket = target.id && io.sockets?.sockets?.get(target.id);
        if (targetSocket) {
            emitAppError(targetSocket, 'ホストが待機室から外しました');
            leaveRoomMembership(targetSocket, roomId);
            if (typeof targetSocket.disconnect === 'function') targetSocket.disconnect(true);
        }
        io.to(roomId).emit('playerList', buildPlayerList(room), buildLobbyState(room));
    });

    socket.on('setWaitingReady', payload => {
        if (!requirePlainSocketPayload(socket, payload)) return;
        const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
        const room = rooms[roomId];
        const player = room && room.players.find(candidate =>
            candidate.index === socket.playerIndex && candidate.id === socket.id
        );
        if (!room || room.started || socket.roomId !== roomId || !player ||
                typeof payload.ready !== 'boolean') {
            emitAppError(socket, '準備状態を変更できません');
            return;
        }
        player.ready = payload.ready;
        room.lastTouchedAt = now();
        io.to(roomId).emit('playerList', buildPlayerList(room), buildLobbyState(room));
        checkGameStart(io, roomId);
    });

    socket.on('manageWaitingRoom', payload => {
        if (!requirePlainSocketPayload(socket, payload)) return;
        const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
        const room = rooms[roomId];
        if (!room || room.started || socket.roomId !== roomId ||
                socket.playerIndex !== room.hostPlayerIndex) {
            emitAppError(socket, '待機室を管理できません');
            return;
        }
        if (payload.action === 'selection') {
            const activeHost = room.players.some(player =>
                player.index === socket.playerIndex && player.id === socket.id);
            const cards = payload.enabledCards;
            const landmarks = payload.enabledLandmarks;
            const allLandmarks = landmarkNames();
            if (!activeHost || !Array.isArray(cards) || cards.length < 1 || cards.length > 100 ||
                    cards.some(name => typeof name !== 'string') ||
                    !Array.isArray(landmarks) || landmarks.length < 1 ||
                    landmarks.length > allLandmarks.length ||
                    landmarks.some(name => !allLandmarks.includes(name))) {
                emitAppError(socket, '使用カードの設定が無効です');
                return;
            }
            const selectedCards = normalizeEnabledCards(cards);
            if (cards.some(name => !selectedCards.includes(name))) {
                emitAppError(socket, '使用カードの設定が無効です');
                return;
            }
            room.enabledCards = selectedCards;
            room.enabledLandmarks = [...new Set(landmarks)];
            // Everyone must review the changed rules before the room can start.
            room.players.forEach(player => { player.ready = false; });
            room.lastTouchedAt = now();
            io.to(roomId).emit('playerList', buildPlayerList(room), buildLobbyState(room));
            return;
        }
        if (payload.action === 'start') {
            if (room.players.some(player => !player.id) || room.players.length < 1) {
                emitAppError(socket, '再接続待ちの参加者がいるため開始できません');
                return;
            }
            if (room.players.some(player => player.ready === false)) {
                emitAppError(socket, '全員が準備完了になるまで開始できません');
                return;
            }
            if (room.playerSettings.length === 0) {
                room.maxPlayers = Math.max(2, room.players.length);
                room.playerSettings = Array.from({ length: room.maxPlayers }, (_, index) =>
                    room.players.some(player => player.index === index)
                        ? { type: 'human', name: '', difficulty: 'human' }
                        : { type: 'cpu', name: '', difficulty: 'normal' }
                );
            } else {
                room.playerSettings = room.playerSettings.map((setting, index) => {
                    if (setting.type !== 'human' || room.players.some(player => player.index === index)) return setting;
                    return { type: 'cpu', difficulty: 'normal' };
                });
            }
            checkGameStart(io, roomId);
            return;
        }
        if (payload.action === 'slots') {
            const delta = parseNumericSetting(payload.delta);
            if (delta !== 1 && delta !== -1) {
                emitAppError(socket, '参加枠の変更が無効です');
                return;
            }
            if (room.playerSettings.length === 0) {
                const next = room.maxPlayers + delta;
                if (next < 2 || next > 10 || (delta < 0 && room.players.some(player => player.index >= next))) {
                    emitAppError(socket, '参加枠を変更できません');
                    return;
                }
                room.maxPlayers = next;
            } else {
                const nextCount = room.playerSettings.length + delta;
                if (nextCount < 2 || nextCount > 10 ||
                        (delta < 0 && room.players.some(player => player.index >= nextCount))) {
                    emitAppError(socket, '参加枠を変更できません');
                    return;
                }
                const nextSettings = room.playerSettings.slice(0, nextCount);
                if (delta > 0) nextSettings.push({ type: 'human', name: '', difficulty: 'human' });
                if (hasInvalidOnlineRlModelSettings(nextSettings, nextCount)) {
                    emitAppError(socket, '選択中の深層学習AIは変更後の人数に対応していません。参加枠は変更されませんでした。');
                    return;
                }
                room.playerSettings = nextSettings;
                room.maxPlayers = nextCount;
            }
            io.to(roomId).emit('playerList', buildPlayerList(room), buildLobbyState(room));
            checkGameStart(io, roomId);
            return;
        }
        emitAppError(socket, '待機室の操作が無効です');
    });
}

module.exports = { registerLobbySocketHandlers };
