'use strict';

function requireFunction(value, name) {
    if (typeof value !== 'function') throw new TypeError(name + ' must be a function');
    return value;
}

function makeRestoreAuditGateway(dependencies = {}) {
    const buildSignedRestoreAuditRecord = requireFunction(
        dependencies.buildSignedRestoreAuditRecord,
        'buildSignedRestoreAuditRecord'
    );
    const verifySignedRestoreAuditRecord = requireFunction(
        dependencies.verifySignedRestoreAuditRecord,
        'verifySignedRestoreAuditRecord'
    );
    const buildRestoreSnapshotAuditPayload = requireFunction(
        dependencies.buildRestoreSnapshotAuditPayload,
        'buildRestoreSnapshotAuditPayload'
    );
    const buildRestoreActionAuditPayload = requireFunction(
        dependencies.buildRestoreActionAuditPayload,
        'buildRestoreActionAuditPayload'
    );
    const restoreAuditBuildOptions = requireFunction(
        dependencies.restoreAuditBuildOptions,
        'restoreAuditBuildOptions'
    );
    const restoreAuditVerificationOptions = requireFunction(
        dependencies.restoreAuditVerificationOptions,
        'restoreAuditVerificationOptions'
    );

    function buildRestoreSnapshotAudit(roomId, gameStartPayload, stateSnapshot, now = Date.now()) {
        const record = buildSignedRestoreAuditRecord(
            roomId,
            buildRestoreSnapshotAuditPayload(gameStartPayload, stateSnapshot),
            restoreAuditBuildOptions(now)
        );
        // Rejoin can sign a snapshot after the room has already advanced.
        // This hint only reconstructs the original payload. Verification stays exact.
        return record?.signed && Number.isSafeInteger(gameStartPayload?.actionSeq)
            ? { ...record, signedStartSeq: gameStartPayload.actionSeq } : record;
    }

    function isVerifiedClientRestoreSnapshot(roomId, gameStartPayload, stateSnapshot, restoreAudit) {
        if (!stateSnapshot) return true;
        const payload = buildRestoreSnapshotAuditPayload(gameStartPayload, stateSnapshot);
        const options = restoreAuditVerificationOptions(roomId);
        const validation = verifySignedRestoreAuditRecord(restoreAudit, payload, options);
        if (validation.reason !== 'canonical-mismatch' || !payload) return validation.ok;

        // Legacy clients filled in a missing initial generation, or sent their
        // storage version during a log-only restore. Reconstruct only those
        // historical shapes and require the full original signature each time.
        const start = payload.gameStartPayload;
        const matches = candidate => verifySignedRestoreAuditRecord(
            restoreAudit, { ...payload, gameStartPayload: candidate }, options
        ).ok;
        if (start.gameGeneration === 0) {
            const initial = { ...start };
            delete initial.gameGeneration;
            if (matches(initial)) return true;
        }
        return start.schemaVersion === undefined && matches({ ...start, schemaVersion: 2 });
    }

    function buildRestoreActionAudit(roomId, actionEntry, now = Date.now()) {
        return buildSignedRestoreAuditRecord(
            roomId,
            buildRestoreActionAuditPayload(actionEntry),
            restoreAuditBuildOptions(now, 'server-action-log')
        );
    }

    function isVerifiedRestoreActionAudit(roomId, actionEntry) {
        const validation = verifySignedRestoreAuditRecord(
            actionEntry && actionEntry.restoreActionAudit,
            buildRestoreActionAuditPayload(actionEntry),
            restoreAuditVerificationOptions(roomId)
        );
        return validation.ok;
    }

    return Object.freeze({
        buildRestoreSnapshotAudit,
        isVerifiedClientRestoreSnapshot,
        buildRestoreActionAudit,
        isVerifiedRestoreActionAudit,
    });
}

module.exports = makeRestoreAuditGateway;
