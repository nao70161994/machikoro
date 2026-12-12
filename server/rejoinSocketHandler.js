'use strict';

const { leaveRoomMembership, stageHostChange, commitHostChange } = require('./roomSocketRuntime');

// Only failed rejoin writes can be retried here. Unrelated canonical failures
// (including a rejected action write) must remain closed.
const pendingRejoinWrites = new WeakSet();

function blockRejoinWrite(room) {
    room.canonicalStateUnavailable = true;
    pendingRejoinWrites.add(room);
}

function detachFailedRejoin(socket, roomId, player) {
    if (player.id === socket.id) player.id = null;
    leaveRoomMembership(socket, roomId);
}

const ONLINE_REMATCH_IDENTITY_EVENT = 'onlineRematchIdentity';

function isPreviousGenerationToken(room, player, payloadGeneration, presentedTokenHash) {
    if (!room?.started || !player || player.id ||
            !Number.isSafeInteger(payloadGeneration) || payloadGeneration < 0) {
        return false;
    }
    if (!Number.isSafeInteger(room.gameGeneration) || room.gameGeneration <= 0 ||
            (payloadGeneration !== room.gameGeneration - 1 &&
            payloadGeneration !== room.gameGeneration)) return false;
    return player.previousReconnectTokenGeneration === room.gameGeneration - 1 &&
        typeof player.previousReconnectTokenHash === 'string' &&
        player.previousReconnectTokenHash !== '' &&
        presentedTokenHash === player.previousReconnectTokenHash;
}

function consumePreviousGenerationToken(roomId, room, player, persistRoomCanonicalState) {
    const hadPreviousGenerationToken = Object.prototype.hasOwnProperty.call(
        player, 'previousReconnectTokenHash'
    ) || Object.prototype.hasOwnProperty.call(player, 'previousReconnectTokenGeneration');
    if (!hadPreviousGenerationToken) return false;
    delete player.previousReconnectTokenHash;
    delete player.previousReconnectTokenGeneration;
    const persistence = persistRoomCanonicalState(roomId, room, 'rematch-reconnect-token-consumed');
    if (persistence && persistence.errorCode === 'CANONICAL_STATE_UNAVAILABLE') {
        blockRejoinWrite(room);
        return false;
    }
    return true;
}

function deliverPreviousGenerationIdentity(socket, roomId, room, player, persistRoomCanonicalState, emitAppError) {
    const playerIndex = player.index;
    const identityGeneration = room.gameGeneration;
    const identityPreviousGeneration = player.previousReconnectTokenGeneration;
    const identityPreviousHash = player.previousReconnectTokenHash;
    try {
        socket.emit(ONLINE_REMATCH_IDENTITY_EVENT, {
            roomId,
            playerIndex,
            reconnectToken: player.reconnectToken,
            gameGeneration: room.gameGeneration,
        }, () => {
            if (player.id !== socket.id || socket.roomId !== roomId ||
                    socket.playerIndex !== playerIndex ||
                    room.gameGeneration !== identityGeneration ||
                    player.previousReconnectTokenGeneration !== identityPreviousGeneration ||
                    player.previousReconnectTokenHash !== identityPreviousHash) return;
            const consumed = consumePreviousGenerationToken(
                roomId, room, player, persistRoomCanonicalState
            );
            if (consumed === false && room.canonicalStateUnavailable === true) {
                detachFailedRejoin(socket, roomId, player);
                emitAppError(socket, 'CANONICAL_STATE_UNAVAILABLE');
            }
        });
        return true;
    } catch (_) {
        player.id = null;
        if (typeof socket.leave === 'function') socket.leave(roomId);
        if (socket.roomId === roomId) delete socket.roomId;
        if (socket.playerIndex === playerIndex) delete socket.playerIndex;
        emitAppError(socket, '再接続情報を更新できませんでした');
        return false;
    }
}

function registerRejoinSocketHandler(socket, dependencies) {
    const {
        requirePlainSocketPayload,
        isValidRoomId,
        validateSocketCanEnterRoom,
        emitAppError,
        rooms,
        getExpectedReconnectTokenHash,
        hashReconnectToken,
        generateReconnectToken,
        admitRejoin,
        detachExistingPlayerSocket,
        resolveRejoinPlayer,
        buildRejoinDataPayload,
        isRoomHostConnected,
        setRoomHostPlayerIndex,
        emitRoomHostChanged,
        persistRoomCanonicalState,
        io,
        pruneExpiredWaitingReservations,
        isWaitingReservation,
        buildPlayerList,
        buildLobbyState,
        checkGameStart,
    } = dependencies;
    const now = typeof dependencies.now === 'function' ? dependencies.now : Date.now;
    const log = typeof dependencies.log === 'function' ? dependencies.log : console.log;
    const resolveGameSchemaCapabilities = typeof dependencies.resolveClientGameSchemaCapabilities === 'function'
        ? dependencies.resolveClientGameSchemaCapabilities
        : (() => ({ ok: true, capabilities: null, reason: '' }));
    const supportsSelectedSchema = typeof dependencies.supportsSelectedGameSchema === 'function'
        ? dependencies.supportsSelectedGameSchema
        : (() => true);

    socket.on('rejoinRoom', payload => {
        if (!requirePlainSocketPayload(socket, payload)) return;
        const {
            roomId, playerIndex, playerName, reconnectToken, gameGeneration,
            clientVersion, hostlessRestoreVersion, marketRuleVersion, gameSchemaCapabilities,
        } = payload;
        socket.clientVersion = clientVersion || 'unknown';
        socket.hostlessRestoreVersion = hostlessRestoreVersion === 1 ? 1 : 0;
        if (!isValidRoomId(roomId)) { emitAppError(socket, 'ROOM_NOT_FOUND'); return; }
        const room = rooms[roomId];
        if (!room) { emitAppError(socket, 'ROOM_NOT_FOUND'); return; }
        if (room.canonicalStateUnavailable === true && !pendingRejoinWrites.has(room)) {
            emitAppError(socket, 'CANONICAL_STATE_UNAVAILABLE');
            return;
        }
        if ((room.marketRule === 'ten-type' || room.gameStartPayload?.marketRule === 'ten-type') &&
                marketRuleVersion !== 1) {
            emitAppError(socket, 'この市場ルールで遊ぶにはアプリを更新してください');
            return;
        }
        if (!room.started) pruneExpiredWaitingReservations(room, now());
        const roomEntry = validateSocketCanEnterRoom(socket, roomId, rooms);
        if (!roomEntry.ok) { emitAppError(socket, roomEntry.message); return; }
        const expectedReconnectTokenHash = getExpectedReconnectTokenHash(room, playerIndex, playerName);
        if (!expectedReconnectTokenHash) {
            emitAppError(socket, 'INVALID_TOKEN');
            return;
        }
        const presentedReconnectTokenHash = hashReconnectToken(reconnectToken);
        const tokenPlayer = Array.isArray(room.players) ? room.players.find(player =>
            player.index === playerIndex && player.name === playerName) : null;
        const usesPreviousGenerationToken = expectedReconnectTokenHash !== presentedReconnectTokenHash &&
            isPreviousGenerationToken(room, tokenPlayer, gameGeneration, presentedReconnectTokenHash);
        if (presentedReconnectTokenHash !== expectedReconnectTokenHash && !usesPreviousGenerationToken) {
            emitAppError(socket, 'INVALID_TOKEN');
            return;
        }

        const schemaResolution = resolveGameSchemaCapabilities(gameSchemaCapabilities);
        if (!schemaResolution.ok) { emitAppError(socket, 'SCHEMA_CAPABILITY_INVALID'); return; }
        if (!room.started) {
            const reservedPlayer = room.players.find(player =>
                player.index === playerIndex && player.name === playerName);
            if (!isWaitingReservation(reservedPlayer, now())) {
                emitAppError(socket, 'WAITING_RESERVATION_EXPIRED');
                return;
            }
            const candidate = dependencies.negotiateRoomGameSchemaCandidate?.(
                room, playerIndex, schemaResolution.capabilities
            );
            if (candidate && !candidate.ok) {
                emitAppError(socket, 'SCHEMA_VERSION_UNSUPPORTED');
                return;
            }
            socket.gameSchemaCapabilities = schemaResolution.capabilities;
            const admission = admitRejoin(socket, roomId, playerIndex);
            if (!admission.ok) { emitAppError(socket, admission.message); return; }
            reservedPlayer.id = socket.id;
            delete reservedPlayer.reservedUntil;
            reservedPlayer.gameSchemaCapabilities = schemaResolution.capabilities;
            socket.join(roomId);
            socket.roomId = roomId;
            socket.playerIndex = playerIndex;
            room.lastTouchedAt = now();
            pruneExpiredWaitingReservations(room, room.lastTouchedAt);
            socket.emit('roomJoined', {
                roomId, playerIndex, reconnectToken, hostPlayerIndex: room.hostPlayerIndex,
            });
            io.to(roomId).emit('playerList', buildPlayerList(room), buildLobbyState(room));
            checkGameStart(io, roomId);
            log(`待機室へ再接続: ${playerName} (ルーム: ${roomId})`);
            return;
        }
        if (!supportsSelectedSchema(schemaResolution.capabilities, room.gameStartPayload && room.gameStartPayload.gameSchema)) {
            emitAppError(socket, 'SCHEMA_VERSION_UNSUPPORTED');
            return;
        }
        socket.gameSchemaCapabilities = schemaResolution.capabilities;
        const admission = admitRejoin(socket, roomId, playerIndex);
        if (!admission.ok) { emitAppError(socket, admission.message); return; }
        if (pendingRejoinWrites.has(room)) {
            // Re-save the last safe state after authentication and rate limits.
            // Never reinstate a consumed token or expose a tentative host.
            const recovered = { ...room };
            delete recovered.canonicalStateUnavailable;
            const retry = persistRoomCanonicalState(roomId, recovered, 'rejoin-recovery');
            if (retry?.errorCode === 'CANONICAL_STATE_UNAVAILABLE') {
                emitAppError(socket, retry.errorCode);
                return;
            }
            pendingRejoinWrites.delete(room);
            delete room.canonicalStateUnavailable;
        }
        const renewToken = usesPreviousGenerationToken && !tokenPlayer.reconnectToken;
        if (renewToken) {
            const previousHashes = room.gameStartPayload.reconnectTokenHashes;
            const previousCurrentHash = tokenPlayer.reconnectTokenHash;
            tokenPlayer.reconnectToken = generateReconnectToken();
            tokenPlayer.reconnectTokenHash = hashReconnectToken(tokenPlayer.reconnectToken);
            room.gameStartPayload.reconnectTokenHashes = previousHashes.slice();
            room.gameStartPayload.reconnectTokenHashes[playerIndex] = tokenPlayer.reconnectTokenHash;
            const persistence = persistRoomCanonicalState(roomId, room, 'rematch-reconnect-token-renewed');
            if (persistence?.errorCode === 'CANONICAL_STATE_UNAVAILABLE') {
                tokenPlayer.reconnectToken = '';
                tokenPlayer.reconnectTokenHash = previousCurrentHash;
                room.gameStartPayload.reconnectTokenHashes = previousHashes;
                delete room.canonicalStateUnavailable;
                emitAppError(socket, 'CANONICAL_STATE_UNAVAILABLE');
                return;
            }
        }
        detachExistingPlayerSocket(room, roomId, playerIndex, socket.id);
        const effectiveReconnectToken = usesPreviousGenerationToken
            ? tokenPlayer && tokenPlayer.reconnectToken
            : reconnectToken;
        const player = resolveRejoinPlayer(
            room, playerIndex, playerName, effectiveReconnectToken, socket.id
        );
        if (!player) { emitAppError(socket, '再接続情報が一致しません'); return; }
        player.gameSchemaCapabilities = schemaResolution.capabilities;

        socket.join(roomId);
        socket.roomId = roomId;
        socket.playerIndex = playerIndex;
        if (usesPreviousGenerationToken) {
            if (!deliverPreviousGenerationIdentity(
                socket, roomId, room, player, persistRoomCanonicalState, emitAppError
            ) || room.canonicalStateUnavailable === true) return;
        }
        if (!isRoomHostConnected(room)) {
            const candidate = stageHostChange(room);
            setRoomHostPlayerIndex(candidate, playerIndex);
            const persistence = persistRoomCanonicalState(roomId, candidate, 'host-reselected');
            if (persistence?.errorCode === 'CANONICAL_STATE_UNAVAILABLE') {
                blockRejoinWrite(room);
                detachFailedRejoin(socket, roomId, player);
                emitAppError(socket, persistence.errorCode);
                return;
            }
            commitHostChange(room, candidate);
            emitRoomHostChanged(roomId, room, io);
            log(`ホスト再選出: ${roomId} → プレイヤー${room.hostPlayerIndex}`);
        }
        room.lastTouchedAt = now();

        if (!usesPreviousGenerationToken) {
            const consumed = consumePreviousGenerationToken(roomId, room, player, persistRoomCanonicalState);
            if (consumed === false && room.canonicalStateUnavailable === true) {
                detachFailedRejoin(socket, roomId, player);
                emitAppError(socket, 'CANONICAL_STATE_UNAVAILABLE');
                return;
            }
        }
        const rejoinData = buildRejoinDataPayload(room, playerIndex);
        socket.emit('rejoinData', rejoinData);
        const notice = { playerIndex, playerName };
        if (renewToken) {
            notice.gameGeneration = room.gameGeneration ?? 0;
            notice.reconnectTokenHashes = room.gameStartPayload.reconnectTokenHashes;
            if (rejoinData.restoreAudit?.signed) {
                notice.restoreAudit = rejoinData.restoreAudit;
                notice.snapshotSeq = room.stateSnapshot?.actionSeq;
            }
        }
        io.to(roomId).emit('playerRejoined', notice);
        log(`再接続: ${playerName} (ルーム: ${roomId})`);
    });
}

module.exports = Object.freeze({
    ONLINE_REMATCH_IDENTITY_EVENT,
    consumePreviousGenerationToken,
    deliverPreviousGenerationIdentity,
    isPreviousGenerationToken,
    registerRejoinSocketHandler,
});
