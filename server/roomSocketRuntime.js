'use strict';

// Only failed membership writes can be retried here. Unrelated canonical failures
// (including a rejected action write) must remain closed.
const pendingRejoinWrites = new WeakSet();

function blockRejoinWrite(room) {
    room.canonicalStateUnavailable = true;
    pendingRejoinWrites.add(room);
}

function hasPendingRejoinWrite(room) {
    return pendingRejoinWrites.has(room);
}

function clearPendingRejoinWrite(room) {
    pendingRejoinWrites.delete(room);
    delete room.canonicalStateUnavailable;
}

// Host changes affect both the epoch and the reconnect payload. Stage both
// until the store accepts the write, then preserve existing payload references.
function stageHostChange(room) {
    const candidate = { ...room };
    if (room.gameStartPayload) candidate.gameStartPayload = { ...room.gameStartPayload };
    return candidate;
}

function commitHostChange(room, candidate) {
    const { gameStartPayload, ...committed } = candidate;
    Object.assign(room, committed);
    if (gameStartPayload) Object.assign(room.gameStartPayload, gameStartPayload);
}

function leaveRoomMembership(socket, roomId) {
    if (typeof socket.leave === 'function') socket.leave(roomId);
    if (socket.roomId === roomId) {
        socket.roomId = null;
        socket.playerIndex = null;
    }
}

function makeRoomSocketRuntime({
    defaultIo,
    emitAppError,
    buildRoomHostChangedPayload,
    isRoomHostConnectedForSockets,
}) {
    if (!defaultIo || !defaultIo.sockets || !defaultIo.sockets.sockets ||
        typeof defaultIo.sockets.sockets.get !== 'function') {
        throw new TypeError('defaultIo socket map is required');
    }
    if (typeof emitAppError !== 'function') {
        throw new TypeError('emitAppError must be a function');
    }
    if (typeof buildRoomHostChangedPayload !== 'function') {
        throw new TypeError('buildRoomHostChangedPayload must be a function');
    }
    if (typeof isRoomHostConnectedForSockets !== 'function') {
        throw new TypeError('isRoomHostConnectedForSockets must be a function');
    }

    function roomHostChangedPayload(room) {
        return buildRoomHostChangedPayload(room);
    }

    function emitRoomHostChanged(roomId, room, ioInstance = defaultIo) {
        ioInstance.to(roomId).emit('hostChanged', roomHostChangedPayload(room));
    }

    function detachSocketFromRoom(socketId, roomId, message = 'INVALID_SESSION') {
        if (!socketId) return;
        const oldSocket = defaultIo.sockets.sockets.get(socketId);
        if (!oldSocket) return;
        emitAppError(oldSocket, message);
        leaveRoomMembership(oldSocket, roomId);
    }

    function detachExistingPlayerSocket(room, roomId, playerIndex, newSocketId) {
        const existing = room?.players?.find(player => player.index === playerIndex);
        if (!existing || !existing.id || existing.id === newSocketId) return;
        detachSocketFromRoom(existing.id, roomId, 'INVALID_SESSION');
    }

    function detachRoomSockets(roomId, room, message = 'ROOM_REPLACED') {
        if (!room || !Array.isArray(room.players)) return;
        for (const player of room.players) {
            detachSocketFromRoom(player.id, roomId, message);
            player.id = null;
        }
    }

    function isRoomHostConnected(room) {
        return isRoomHostConnectedForSockets(room, defaultIo.sockets.sockets);
    }

    return {
        roomHostChangedPayload,
        emitRoomHostChanged,
        detachSocketFromRoom,
        detachExistingPlayerSocket,
        detachRoomSockets,
        isRoomHostConnected,
    };
}

module.exports = makeRoomSocketRuntime;
module.exports.leaveRoomMembership = leaveRoomMembership;
module.exports.stageHostChange = stageHostChange;
module.exports.commitHostChange = commitHostChange;
module.exports.blockRejoinWrite = blockRejoinWrite;
module.exports.hasPendingRejoinWrite = hasPendingRejoinWrite;
module.exports.clearPendingRejoinWrite = clearPendingRejoinWrite;
