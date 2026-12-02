'use strict';

function makeGameStartLifecycle(dependencies) {
    if (!dependencies || typeof dependencies.resetRoomCanonicalMirror !== 'function') {
        throw new TypeError('resetRoomCanonicalMirror must be a function');
    }
    if (typeof dependencies.persistRoomCanonicalState !== 'function') {
        throw new TypeError('persistRoomCanonicalState must be a function');
    }
    const { resetRoomCanonicalMirror, persistRoomCanonicalState } = dependencies;

    function markRoomGameStarted(room, gameStartPayload, now = Date.now()) {
        const startedRoom = {
            ...room,
            started: true,
            gameStartPayload,
            stateSnapshot: null,
            actionLog: [],
            lastUndoState: null,
        };
        delete startedRoom.canonicalStateUnavailable;
        resetRoomCanonicalMirror(startedRoom);
        startedRoom.lastTouchedAt = now;
        const persistence = persistRoomCanonicalState(room.roomId, startedRoom, 'game-start', now);
        if (persistence && persistence.errorCode === 'CANONICAL_STATE_UNAVAILABLE') return false;
        delete room.canonicalStateUnavailable;
        Object.assign(room, startedRoom);
    }

    return Object.freeze({ markRoomGameStarted });
}

module.exports = makeGameStartLifecycle;
