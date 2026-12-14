'use strict';

const GameActionContract = require('../js/actionContract');
const { normalizeCounter, replayProgress, isNonnegativeSafeInteger } = require('../js/onlineRestoreMetadata');

function isRestoreRankAction(entry) {
    return GameActionContract.isKnownAction(entry?.action);
}

function restorePayloadRankDetails(gameStartPayload, stateSnapshot, actionLog) {
    const hostEpoch = normalizeCounter(gameStartPayload?.hostEpoch);
    const gameStartSeq = normalizeCounter(gameStartPayload?.actionSeq);
    const { snapshotSeq, replayedActionCount, logSeq } = replayProgress(stateSnapshot, actionLog, isRestoreRankAction);
    const source = replayedActionCount > 0 && logSeq > 0
        ? 'actionLog'
        : (snapshotSeq > 0 ? 'stateSnapshot' : 'none');
    return {
        hostEpoch,
        actionSeq: logSeq,
        gameStartSeq,
        snapshotSeq,
        logSeq,
        replayedActionSeq: logSeq,
        replayedActionCount,
        source,
    };
}

function restorePayloadRank(gameStartPayload, stateSnapshot, actionLog) {
    const details = restorePayloadRankDetails(gameStartPayload, stateSnapshot, actionLog);
    return { hostEpoch: details.hostEpoch, actionSeq: details.actionSeq };
}

function isIncomingRestoreNewer(room, gameStartPayload, stateSnapshot, actionLog) {
    // Only a server-side rematch can advance an existing room to another game.
    const generation = room.gameGeneration ?? room.gameStartPayload?.gameGeneration ?? 0;
    if ((gameStartPayload?.gameGeneration ?? 0) !== generation) return false;
    const currentRank = restorePayloadRank(room.gameStartPayload, room.stateSnapshot, room.actionLog);
    const current = {
        hostEpoch: isNonnegativeSafeInteger(room.hostEpoch)
            ? room.hostEpoch : currentRank.hostEpoch,
        actionSeq: isNonnegativeSafeInteger(room.actionSeq)
            ? room.actionSeq : currentRank.actionSeq,
    };
    const incoming = restorePayloadRank(gameStartPayload, stateSnapshot, actionLog);
    return incoming.hostEpoch > current.hostEpoch ||
        (incoming.hostEpoch === current.hostEpoch && incoming.actionSeq > current.actionSeq);
}

function canReplaceRestoredRoom(room, playerIndex, gameStartPayload, stateSnapshot, actionLog) {
    if (!room || room.restored !== true) return false;
    if (!Number.isInteger(playerIndex) || gameStartPayload?.hostPlayerIndex !== playerIndex) return false;
    const currentHostEpoch = isNonnegativeSafeInteger(room.hostEpoch)
        ? room.hostEpoch : normalizeCounter(room.gameStartPayload?.hostEpoch);
    if (Number.isInteger(room.hostPlayerIndex) &&
            room.hostPlayerIndex !== playerIndex &&
            normalizeCounter(gameStartPayload?.hostEpoch) <= currentHostEpoch) {
        return false;
    }
    return isIncomingRestoreNewer(room, gameStartPayload, stateSnapshot, actionLog);
}

module.exports = {
    restorePayloadRank,
    restorePayloadRankDetails,
    isRestoreRankAction,
    isIncomingRestoreNewer,
    canReplaceRestoredRoom,
};
