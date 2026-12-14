'use strict';

const OnlineStorageClientStorageApi = typeof module !== 'undefined' && module.exports
    ? require('./clientStorage')
    : globalThis.ClientStorage;
const onlineStorageClientStorageFacade = OnlineStorageClientStorageApi.createFacade();

function maxRestoreActionSeq(gameStart, snapshot, actionLog, pendingAction) {
    const logSeq = Array.isArray(actionLog)
        ? actionLog.reduce((max, entry) => Number.isInteger(entry && entry.seq) ? Math.max(max, entry.seq) : max, 0)
        : 0;
    return Math.max(
        Number.isInteger(gameStart && gameStart.actionSeq) ? gameStart.actionSeq : 0,
        Number.isInteger(snapshot && snapshot.actionSeq) ? snapshot.actionSeq : 0,
        logSeq,
        Number.isInteger(pendingAction && pendingAction.seq) ? pendingAction.seq : 0
    );
}

function createOnlineStorageFacade(options = {}) {
    const storage = options.storage || onlineStorageClientStorageFacade.storage();
    const getCurrentRoomId = typeof options.getCurrentRoomId === 'function' ? options.getCurrentRoomId : () => '';
    const sessionKey = options.sessionKey || 'onlineSession';
    const storageKeys = options.storageKeys || Object.freeze({});
    const roomIndexKey = options.roomIndexKey || 'onlineRestoreRoomIndex';
    const roomIndexSchemaVersion = options.roomIndexSchemaVersion || 1;
    const roomKeySeparator = options.roomKeySeparator || ':room:';
    const restoreActionSeq = typeof options.maxRestoreActionSeq === 'function'
        ? options.maxRestoreActionSeq
        : maxRestoreActionSeq;
    const storageMissing = Symbol('onlineStorageMissing');
    const unsavedIncompleteRooms = new Set();

    function currentRoomId(roomId) {
        return typeof roomId === 'undefined' ? getCurrentRoomId() : roomId;
    }

    function normalizeRoomId(roomId) {
        return typeof roomId === 'string' ? roomId.trim().toUpperCase() : '';
    }

    function roomStorageKey(key, roomId = getCurrentRoomId()) {
        if (typeof key !== 'string' || key === '') return key;
        if (key.includes(roomKeySeparator)) return key;
        const normalizedRoomId = normalizeRoomId(roomId);
        if (!normalizedRoomId) return key;
        return `${key}${roomKeySeparator}${normalizedRoomId}`;
    }

    function commonBelongsToOtherRoom(roomId) {
        const current = normalizeRoomId(roomId);
        const owner = normalizeRoomId(readStorageJson(sessionKey)?.roomId);
        return !!current && !!owner && current !== owner;
    }

    function roomStorageKeys(key, roomId = getCurrentRoomId()) {
        const scopedKey = roomStorageKey(key, roomId);
        if (scopedKey === key) return [key];
        return commonBelongsToOtherRoom(roomId) ? [scopedKey] : [key, scopedKey];
    }

    function readStorageJson(key, fallback = null) {
        if (!storage) return fallback;
        try {
            const raw = storage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function writeStorageJson(key, value) {
        if (!storage) return;
        storage.setItem(key, JSON.stringify(value));
    }

    function removeStorageItem(key) {
        if (!storage) return;
        storage.removeItem(key);
    }

    function readRoomStorageJson(key, fallback = null, roomId = getCurrentRoomId()) {
        const scopedKey = roomStorageKey(key, roomId);
        if (scopedKey !== key) {
            const scopedValue = readStorageJson(scopedKey, storageMissing);
            if (scopedValue !== storageMissing) return scopedValue;
            if (commonBelongsToOtherRoom(roomId)) return fallback;
        }
        return readStorageJson(key, fallback);
    }

    function writeRoomStorageJson(key, value, roomId = getCurrentRoomId()) {
        const scopedKey = roomStorageKey(key, roomId);
        if (scopedKey !== key) writeStorageJson(scopedKey, value);
        refreshRestoreRoomIndex(roomId);
    }

    function removeRoomStorageItem(key, roomId = getCurrentRoomId()) {
        const scopedKey = roomStorageKey(key, roomId);
        if (scopedKey !== key) removeStorageItem(scopedKey);
        refreshRestoreRoomIndex(roomId);
    }

    function writeRestoreStorageJson(key, value, roomId = getCurrentRoomId()) {
        for (const storageKey of roomStorageKeys(key, roomId)) {
            writeStorageJson(storageKey, value);
        }
        refreshRestoreRoomIndex(roomId);
    }

    function removeRestoreStorageItem(key, roomId = getCurrentRoomId()) {
        for (const storageKey of roomStorageKeys(key, roomId)) {
            removeStorageItem(storageKey);
        }
        refreshRestoreRoomIndex(roomId);
    }

    function isRestoreBundleIncomplete(roomId = getCurrentRoomId()) {
        if (unsavedIncompleteRooms.has(normalizeRoomId(roomId))) return true;
        const status = readRoomStorageJson(storageKeys.restoreBundleStatus, null, roomId);
        return status?.schemaVersion === 1 && status.status === 'incomplete';
    }

    function incompleteStatus(observedSeq, completeThroughSeq) {
        return {
            schemaVersion: 1, status: 'incomplete',
            observedSeq: Number.isSafeInteger(observedSeq) ? observedSeq : 0,
            completeThroughSeq: Number.isSafeInteger(completeThroughSeq) ? completeThroughSeq : 0,
        };
    }

    function markRestoreBundleIncomplete(observedSeq, completeThroughSeq, roomId = getCurrentRoomId()) {
        const status = incompleteStatus(observedSeq, completeThroughSeq);
        // A quota failure may also prevent saving the marker. Stop appending
        // to this room even when neither durable copy can be updated.
        const id = normalizeRoomId(roomId);
        try {
            writeRestoreStorageJson(storageKeys.restoreBundleStatus, status, roomId);
        } catch (_) {
            unsavedIncompleteRooms.add(id);
        }
    }

    function clearRestoreBundleIncomplete(roomId = getCurrentRoomId()) {
        removeRestoreStorageItem(storageKeys.restoreBundleStatus, roomId);
        unsavedIncompleteRooms.delete(normalizeRoomId(roomId));
    }

    function readActionLogForRejoin(incoming, roomId = getCurrentRoomId()) {
        if (isRestoreBundleIncomplete(roomId)) return [];
        const stored = readRoomStorageJson(storageKeys.gameStart, null, roomId);
        if (!stored || (stored.gameGeneration ?? 0) !== (incoming.gameGeneration ?? 0)) return [];
        return readRoomStorageJson(storageKeys.actionLog, [], roomId);
    }

    function writeRestoreBundlePart(key, value, roomId = getCurrentRoomId()) {
        if (key === storageKeys.gameStart) {
            const previous = readRoomStorageJson(key, null, roomId);
            if (previous && (previous.gameGeneration ?? 0) !== (value.gameGeneration ?? 0)) {
                // A rematch reuses sequence numbers. Persist the marker before
                // replacing the start, even if the page closes between writes.
                writeRestoreStorageJson(storageKeys.restoreBundleStatus, incompleteStatus(value.actionSeq, 0), roomId);
            }
        }
        writeRestoreStorageJson(key, value, roomId);
    }

    function patchGameStart(patch, roomId = getCurrentRoomId()) {
        try {
            if (isRestoreBundleIncomplete(roomId)) return;
            const payload = readRoomStorageJson(storageKeys.gameStart, null, roomId);
            if (!payload) return;
            writeRestoreStorageJson(storageKeys.gameStart, Object.assign(payload, patch), roomId);
        } catch (_) {}
    }

    function clearRestoreBundle(clearPending, roomId = getCurrentRoomId()) {
        for (const key of [storageKeys.gameStart, storageKeys.actionLog, storageKeys.stateSnapshot, storageKeys.restoreAudit]) {
            removeRestoreStorageItem(key, roomId);
        }
        clearRestoreBundleIncomplete(roomId);
        clearPending(roomId);
        removeRestoreRoomIndexEntry(roomId);
    }

    function writeSessionStorageJson(value, roomId = getCurrentRoomId()) {
        const scopedKey = roomStorageKey(sessionKey, roomId);
        if (scopedKey !== sessionKey) writeStorageJson(scopedKey, value);
        const switching = commonBelongsToOtherRoom(roomId);
        if (switching) {
            // Older installations may have only the common keys. Finish the
            // migration before removing anything, even if storage is full.
            const owner = normalizeRoomId(readStorageJson(sessionKey)?.roomId);
            for (const key of [sessionKey, ...Object.values(storageKeys)]) {
                if (readScopedStorageJson(key, owner, storageMissing) !== storageMissing) continue;
                const legacy = readStorageJson(key, storageMissing);
                if (legacy !== storageMissing) writeStorageJson(roomStorageKey(key, owner), legacy);
            }
            refreshRestoreRoomIndex(owner);
            // Clear the old mirror before publishing its new owner. If a write
            // fails, remaining keys can only belong to the published session.
            for (const key of Object.values(storageKeys)) removeStorageItem(key);
        }
        writeStorageJson(sessionKey, value);
        if (switching) {
            for (const key of Object.values(storageKeys)) {
                const scoped = readScopedStorageJson(key, roomId, storageMissing);
                if (scoped !== storageMissing) writeStorageJson(key, scoped);
            }
        }
        refreshRestoreRoomIndex(roomId);
    }

    // Reissued reconnect hashes and host changes affect the signed start.
    // Publish neither half of an interrupted update as a restore candidate.
    function persistRestoreIdentity(notice, roomId = getCurrentRoomId(), host = null) {
        if (isRestoreBundleIncomplete(roomId)) return;
        const signed = notice.restoreAudit?.signed === true;
        const hashes = notice.reconnectTokenHashes;
        if (!host && !signed && !Array.isArray(hashes)) return;
        const start = host ? host.start : readRoomStorageJson(storageKeys.gameStart, null, roomId);
        if (!start || (notice.gameGeneration !== undefined &&
                notice.gameGeneration !== (start.gameGeneration ?? 0))) return;
        const snapshotSeq = notice.snapshotSeq;
        if (signed) {
            const snapshot = readRoomStorageJson(storageKeys.stateSnapshot, null, roomId);
            if (!Number.isSafeInteger(snapshotSeq) || snapshot?.actionSeq !== snapshotSeq) {
                markRestoreBundleIncomplete(snapshotSeq, 0, roomId);
                return;
            }
        } else if (readRoomStorageJson(storageKeys.restoreAudit, null, roomId)?.signed) {
            markRestoreBundleIncomplete(start.actionSeq, 0, roomId);
            return;
        }
        if (Array.isArray(hashes)) start.reconnectTokenHashes = hashes;
        const write = host && !host.mirror ? writeRoomStorageJson : writeRestoreStorageJson;
        try {
            if (signed) write(storageKeys.restoreBundleStatus, incompleteStatus(snapshotSeq, 0), roomId);
            write(storageKeys.gameStart, start, roomId);
            if (signed) {
                write(storageKeys.restoreAudit, notice.restoreAudit, roomId);
                clearRestoreBundleIncomplete(roomId);
            }
        } catch (_) {
            markRestoreBundleIncomplete(snapshotSeq ?? start.actionSeq, 0, roomId);
        }
    }

    function persistHostState(runtimeSession, hostPlayerIndex, hostEpoch, restoreMetadata, notice = {}) {
        const roomId = normalizeRoomId(runtimeSession.myRoomId);
        if (!roomId) return;
        const common = readStorageJson(sessionKey, null);
        const ownsCommon = normalizeRoomId(common?.roomId) === roomId;
        const read = key => readScopedStorageJson(key, roomId,
            ownsCommon ? readStorageJson(key, null) : null);
        const session = read(sessionKey);
        if (normalizeRoomId(session?.roomId) === roomId) {
            session.isRoomHost = runtimeSession.isRoomHost;
            session.reconnectToken = runtimeSession.reconnectToken || session.reconnectToken || '';
            try {
                if (ownsCommon) writeSessionStorageJson(session, roomId);
                else writeRoomStorageJson(sessionKey, session, roomId);
            } catch (_) {
                // Session/index quota errors must not prevent the independent epoch update.
            }
        }
        const start = read(storageKeys.gameStart);
        if (!start) return;
        const mirror = ownsCommon || (!common &&
            JSON.stringify(start) === JSON.stringify(readStorageJson(storageKeys.gameStart, null)));
        if (Number.isInteger(hostPlayerIndex)) start.hostPlayerIndex = hostPlayerIndex;
        start.hostEpoch = restoreMetadata.isNonnegativeSafeInteger(hostEpoch)
            ? hostEpoch : restoreMetadata.incrementEpoch(start.hostEpoch);
        persistRestoreIdentity(notice, roomId, { start, mirror });
    }

    function removeSessionStorageItem(roomId = getCurrentRoomId()) {
        if (!commonBelongsToOtherRoom(roomId)) removeStorageItem(sessionKey);
        const scopedKey = roomStorageKey(sessionKey, roomId);
        if (scopedKey !== sessionKey) removeStorageItem(scopedKey);
        refreshRestoreRoomIndex(roomId);
    }

    function normalizeRestoreRoomIndexEntry(entry) {
        if (!entry || typeof entry !== 'object') return null;
        const roomId = normalizeRoomId(entry.roomId);
        if (!roomId) return null;
        return {
            schemaVersion: roomIndexSchemaVersion,
            roomId,
            updatedAt: Number.isInteger(entry.updatedAt) ? entry.updatedAt : 0,
            playerName: typeof entry.playerName === 'string' ? entry.playerName : '',
            playerIndex: Number.isInteger(entry.playerIndex) ? entry.playerIndex : null,
            actionSeq: Number.isInteger(entry.actionSeq) ? entry.actionSeq : 0,
            hasGameStart: entry.hasGameStart === true,
            hasActionLog: entry.hasActionLog === true,
            hasStateSnapshot: entry.hasStateSnapshot === true,
            hasPendingAction: entry.hasPendingAction === true,
            hasRestoreAudit: entry.hasRestoreAudit === true,
        };
    }

    function readRestoreRoomIndex() {
        const raw = readStorageJson(roomIndexKey, []);
        const entries = Array.isArray(raw) ? raw : [];
        const byRoom = new Map();
        for (const entry of entries) {
            const normalized = normalizeRestoreRoomIndexEntry(entry);
            if (!normalized) continue;
            const previous = byRoom.get(normalized.roomId);
            if (!previous || normalized.updatedAt >= previous.updatedAt) byRoom.set(normalized.roomId, normalized);
        }
        return Array.from(byRoom.values()).sort((a, b) => b.updatedAt - a.updatedAt || a.roomId.localeCompare(b.roomId));
    }

    function writeRestoreRoomIndex(entries) {
        const normalizedEntries = (Array.isArray(entries) ? entries : [])
            .map(normalizeRestoreRoomIndexEntry)
            .filter(Boolean)
            .sort((a, b) => b.updatedAt - a.updatedAt || a.roomId.localeCompare(b.roomId));
        try {
            writeStorageJson(roomIndexKey, normalizedEntries);
        } catch (_) {
            // The derived room list is best effort. Preserve the underlying session and replay.
        }
    }

    function readScopedStorageJson(key, roomId, fallback = null) {
        const scopedKey = roomStorageKey(key, roomId);
        if (scopedKey === key) return fallback;
        return readStorageJson(scopedKey, fallback);
    }

    function buildRestoreRoomIndexEntry(roomId, now = Date.now()) {
        const normalizedRoomId = normalizeRoomId(roomId);
        if (!normalizedRoomId) return null;
        const session = readScopedStorageJson(sessionKey, normalizedRoomId, null);
        const gameStart = readScopedStorageJson(storageKeys.gameStart, normalizedRoomId, null);
        const actionLog = readScopedStorageJson(storageKeys.actionLog, normalizedRoomId, null);
        const stateSnapshot = readScopedStorageJson(storageKeys.stateSnapshot, normalizedRoomId, null);
        const pendingAction = readScopedStorageJson(storageKeys.pendingAction, normalizedRoomId, null);
        const restoreAudit = readScopedStorageJson(storageKeys.restoreAudit, normalizedRoomId, null);
        const hasGameStart = !!gameStart;
        const hasActionLog = Array.isArray(actionLog);
        const hasStateSnapshot = !!stateSnapshot;
        const hasPendingAction = !!pendingAction;
        const hasRestoreAudit = !!restoreAudit;
        if (!session && !hasGameStart && !hasActionLog && !hasStateSnapshot && !hasPendingAction && !hasRestoreAudit) return null;
        return {
            schemaVersion: roomIndexSchemaVersion,
            roomId: normalizedRoomId,
            updatedAt: Number.isInteger(now) ? now : Date.now(),
            playerName: typeof session?.playerName === 'string' ? session.playerName : '',
            playerIndex: Number.isInteger(session?.playerIndex) ? session.playerIndex : null,
            actionSeq: restoreActionSeq(gameStart, stateSnapshot, actionLog, pendingAction),
            hasGameStart,
            hasActionLog,
            hasStateSnapshot,
            hasPendingAction,
            hasRestoreAudit,
        };
    }

    function refreshRestoreRoomIndex(roomId = getCurrentRoomId(), now = Date.now()) {
        const normalizedRoomId = normalizeRoomId(roomId);
        if (!normalizedRoomId) return [];
        const entries = readRestoreRoomIndex().filter(entry => entry.roomId !== normalizedRoomId);
        const entry = buildRestoreRoomIndexEntry(normalizedRoomId, now);
        if (entry) entries.unshift(entry);
        writeRestoreRoomIndex(entries);
        return readRestoreRoomIndex();
    }

    function removeRestoreRoomIndexEntry(roomId = getCurrentRoomId()) {
        const normalizedRoomId = normalizeRoomId(roomId);
        if (!normalizedRoomId) return readRestoreRoomIndex();
        const entries = readRestoreRoomIndex().filter(entry => entry.roomId !== normalizedRoomId);
        writeRestoreRoomIndex(entries);
        return entries;
    }

    function pruneRestoreRoomIndex() {
        const entries = readRestoreRoomIndex().filter(entry => buildRestoreRoomIndexEntry(entry.roomId));
        writeRestoreRoomIndex(entries);
        return entries;
    }

    return {
        normalizeRoomId,
        roomStorageKey,
        roomStorageKeys,
        readStorageJson,
        writeStorageJson,
        removeStorageItem,
        readRoomStorageJson,
        writeRoomStorageJson,
        removeRoomStorageItem,
        writeRestoreStorageJson,
        removeRestoreStorageItem,
        isRestoreBundleIncomplete,
        markRestoreBundleIncomplete,
        clearRestoreBundleIncomplete,
        readActionLogForRejoin,
        writeRestoreBundlePart,
        patchGameStart,
        clearRestoreBundle,
        writeSessionStorageJson,
        persistHostState,
        persistRestoreIdentity,
        removeSessionStorageItem,
        normalizeRestoreRoomIndexEntry,
        readRestoreRoomIndex,
        writeRestoreRoomIndex,
        readScopedStorageJson,
        buildRestoreRoomIndexEntry,
        refreshRestoreRoomIndex,
        removeRestoreRoomIndexEntry,
        pruneRestoreRoomIndex,
    };
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createOnlineStorageFacade, maxRestoreActionSeq };
}
if (typeof window !== 'undefined') {
    window.createOnlineStorageFacade = createOnlineStorageFacade;
}
if (typeof globalThis !== 'undefined') {
    globalThis.createOnlineStorageFacade = createOnlineStorageFacade;
}
