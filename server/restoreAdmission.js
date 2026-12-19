'use strict';

const { isPreviousGenerationToken } = require('./rejoinSocketHandler');

function makeRestoreAdmission({
    isPlainObject,
    validateRestorePayloadLimits,
    isValidRoomId,
    hasOwnRoom,
    loadRoomCanonicalStateRecord,
    isCanonicalStateStoreAuthoritative = () => false,
    selectRestoreSource,
    validateRestoreAuditRecord,
    isVerifiedClientRestoreSnapshot,
    isValidGameStartPayload,
    hasInvalidOnlineRlModelSettings,
    normalizePlayerSettings,
    getExpectedReconnectTokenHash,
    hashReconnectToken,
    isValidRestoreReconnectTokenHashes,
    buildRestoredHumanPlayers,
    generateReconnectToken,
    sanitizeRestoreActionLog,
    restoreAuditSecret,
    canReplaceRestoredRoom,
    isIncomingRestoreNewer,
    decideExistingRoomRestore,
}) {
    const dependencies = {
        isPlainObject,
        validateRestorePayloadLimits,
        isValidRoomId,
        hasOwnRoom,
        loadRoomCanonicalStateRecord,
        isCanonicalStateStoreAuthoritative,
        selectRestoreSource,
        validateRestoreAuditRecord,
        isVerifiedClientRestoreSnapshot,
        isValidGameStartPayload,
        hasInvalidOnlineRlModelSettings,
        normalizePlayerSettings,
        getExpectedReconnectTokenHash,
        hashReconnectToken,
        isValidRestoreReconnectTokenHashes,
        buildRestoredHumanPlayers,
    };
    for (const [name, dependency] of Object.entries(dependencies)) {
        if (typeof dependency !== 'function') throw new TypeError(`${name} must be a function`);
    }

    function reject(errorMessage, result) {
        return Object.freeze({ ok: false, errorMessage, result });
    }

    function planRestoreAdmission(payload = {}, options = {}) {
        const approvedHostless = options.approvedHostless === true;
        if (!isPlainObject(payload)) return reject('復元データが不完全です');
        if (!validateRestorePayloadLimits(payload).ok) return reject('復元データが大きすぎます');
        const { roomId, playerIndex, playerName, reconnectToken } = payload;
        if (!roomId || !payload.gameStartPayload || !reconnectToken) return reject('復元データが不完全です');
        if (!isValidRoomId(roomId)) return reject('復元データが不完全です');
        if (approvedHostless && hasOwnRoom(roomId)) {
            return reject('同じルームIDが既に使用されています', { ok: false, reason: 'room-exists' });
        }

        const canonicalStoreAuthoritative = isCanonicalStateStoreAuthoritative();
        let loadedCanonicalRecord = null;
        if (!approvedHostless || canonicalStoreAuthoritative) {
            try {
                loadedCanonicalRecord = loadRoomCanonicalStateRecord(roomId);
            } catch (_) {
                return reject('サーバー側の復元状態を確認できません');
            }
            if (approvedHostless && loadedCanonicalRecord) {
                return reject('サーバー側に復元可能な正本があります');
            }
            if (canonicalStoreAuthoritative && !loadedCanonicalRecord) {
                if (!approvedHostless) return reject('サーバー側の復元状態が見つかりません');
            }
            if (canonicalStoreAuthoritative && loadedCanonicalRecord &&
                    !isPlainObject(loadedCanonicalRecord.gameStartPayload)) {
                return reject('サーバー側の復元状態が不完全です');
            }
        }
        const restoreSource = selectRestoreSource(payload, loadedCanonicalRecord, { approvedHostless });
        const { canonicalRecord, gameStartPayload, stateSnapshot, actionLog } = restoreSource;
        const restoreAuditValidation = approvedHostless
            ? { ok: true }
            : validateRestoreAuditRecord(payload.restoreAudit, { roomId });
        if (!restoreAuditValidation.ok) return reject('復元署名メタデータが無効です');
        const clientSnapshotTrusted = approvedHostless || !!canonicalRecord ||
            (stateSnapshot && isVerifiedClientRestoreSnapshot(roomId, gameStartPayload, stateSnapshot, payload.restoreAudit));

        return Object.freeze({
            ok: true,
            approvedHostless,
            roomId,
            playerIndex,
            playerName,
            reconnectToken,
            canonicalRecord,
            presentedGameGeneration: payload.gameStartPayload.gameGeneration ?? 0,
            gameStartPayload,
            stateSnapshot,
            actionLog,
            clientSnapshotTrusted,
            replayStateSnapshot: clientSnapshotTrusted ? stateSnapshot : null,
        });
    }

    function planRestoreGameStartAdmission(gameStartPayload) {
        if (!Array.isArray(gameStartPayload.playerNames)) return reject('復元データが不完全です');
        const playerNames = gameStartPayload.playerNames;
        if (!isValidGameStartPayload(gameStartPayload, playerNames.length)) {
            return reject('復元データが不完全です');
        }
        if (hasInvalidOnlineRlModelSettings(gameStartPayload.playerSettings, gameStartPayload.playerNames.length)) {
            return reject('RLモデルIDが無効です');
        }
        return Object.freeze({
            ok: true,
            playerNames,
            playerSettings: normalizePlayerSettings(gameStartPayload.playerSettings, playerNames.length),
        });
    }

    function planRestoreIdentityAdmission(input) {
        const {
            gameStartPayload,
            playerNames,
            playerIndex,
            playerName,
            reconnectToken,
            approvedHostless,
            socketId,
            canonicalRecord,
            presentedGameGeneration,
        } = input;
        if (!Number.isInteger(playerIndex) || playerIndex < 0 || playerIndex >= playerNames.length) {
            return reject('復元データが不完全です');
        }
        const expectedReconnectTokenHash = getExpectedReconnectTokenHash(
            { players: [], gameStartPayload },
            playerIndex,
            playerName
        );
        if (!expectedReconnectTokenHash) return reject('INVALID_TOKEN');
        const presentedHash = hashReconnectToken(reconnectToken);
        const previousTokens = Array.isArray(canonicalRecord?.previousReconnectTokens)
            ? canonicalRecord.previousReconnectTokens
            : [];
        function previousToken(index) {
            return previousTokens.find(entry =>
                entry?.playerIndex === index &&
                entry.generation === gameStartPayload.gameGeneration - 1 &&
                /^[a-f0-9]{64}$/i.test(entry.hash || '')
            );
        }
        const previous = previousToken(playerIndex);
        const usedPrevious = expectedReconnectTokenHash !== presentedHash && isPreviousGenerationToken(
            { started: true, gameGeneration: gameStartPayload.gameGeneration },
            previous && {
                previousReconnectTokenGeneration: previous.generation,
                previousReconnectTokenHash: previous.hash,
            },
            presentedGameGeneration,
            presentedHash
        );
        if (expectedReconnectTokenHash !== presentedHash && !usedPrevious) return reject('INVALID_TOKEN');
        if (!approvedHostless &&
            (!Number.isInteger(gameStartPayload.hostPlayerIndex) || gameStartPayload.hostPlayerIndex !== playerIndex)) {
            return reject('復元は元のホストのみ実行できます');
        }
        if (!isValidRestoreReconnectTokenHashes(gameStartPayload)) {
            return reject('復元データが不完全です');
        }
        const restoredPlayers = buildRestoredHumanPlayers(gameStartPayload, playerIndex, socketId);
        for (const player of restoredPlayers) {
            const grace = previousToken(player.index);
            if (!grace || (player.index === playerIndex && !usedPrevious)) continue;
            player.previousReconnectTokenGeneration = grace.generation;
            player.previousReconnectTokenHash = grace.hash;
        }
        if (usedPrevious) {
            const player = restoredPlayers.find(entry => entry.index === playerIndex);
            player.reconnectToken = generateReconnectToken();
            player.reconnectTokenHash = hashReconnectToken(player.reconnectToken);
            gameStartPayload.reconnectTokenHashes = gameStartPayload.reconnectTokenHashes.slice();
            gameStartPayload.reconnectTokenHashes[playerIndex] = player.reconnectTokenHash;
        }
        return Object.freeze({ ok: true, restoredPlayers, usedPrevious });
    }

    function planExistingRoomRestoreAdmission(input = {}) {
        const {
            room,
            roomId,
            playerIndex,
            playerName,
            reconnectToken,
            actionLog,
            replayStateSnapshot,
            canonicalRecord,
            gameStartPayload,
            clientSnapshotTrusted,
        } = input;
        if (room.canonicalStateUnavailable === true) {
            return reject('サーバー側の復元状態を利用できません');
        }
        if (!room.started) return reject('同じルームIDが既に使用されています');
        const existingReconnectTokenHash = getExpectedReconnectTokenHash(
            room,
            playerIndex,
            playerName
        );
        if (!Number.isInteger(playerIndex) || !existingReconnectTokenHash ||
                hashReconnectToken(reconnectToken) !== existingReconnectTokenHash) {
            return reject('INVALID_TOKEN');
        }
        const existingHostRestoreAuthenticated = room.hostPlayerIndex === playerIndex;
        const rawSanitizedActionLog = sanitizeRestoreActionLog(
            actionLog,
            roomId,
            replayStateSnapshot,
            { requireSignedActionAudit: !!restoreAuditSecret() && !canonicalRecord }
        );
        const sanitizedActionLog = rawSanitizedActionLog || [];
        const incomingRestoreLogValid = rawSanitizedActionLog !== null;
        const incomingCanReplace = incomingRestoreLogValid &&
            isValidGameStartPayload(
                gameStartPayload,
                Array.isArray(gameStartPayload.playerNames) ? gameStartPayload.playerNames.length : 0
            ) &&
            !hasInvalidOnlineRlModelSettings(gameStartPayload.playerSettings, gameStartPayload.playerNames.length) &&
            existingHostRestoreAuthenticated &&
            clientSnapshotTrusted &&
            canReplaceRestoredRoom(
                room,
                playerIndex,
                gameStartPayload,
                replayStateSnapshot,
                sanitizedActionLog
            );
        const incomingRestoreNewer = !incomingCanReplace && existingHostRestoreAuthenticated &&
            isIncomingRestoreNewer(
                room,
                gameStartPayload,
                replayStateSnapshot,
                sanitizedActionLog
            );
        const decision = decideExistingRoomRestore({
            incomingCanReplace,
            existingHostRestoreAuthenticated: !!existingHostRestoreAuthenticated,
            incomingRestoreNewer: !!incomingRestoreNewer,
        });
        if (decision.action === 'replace') {
            return Object.freeze({ ok: true, action: 'replace' });
        }
        if (decision.action === 'reject') {
            return reject('復元データが壊れています');
        }
        return Object.freeze({ ok: true, action: 'rejoin' });
    }

    return Object.freeze({
        planRestoreAdmission,
        planRestoreGameStartAdmission,
        planRestoreIdentityAdmission,
        planExistingRoomRestoreAdmission,
    });
}

module.exports = makeRestoreAdmission;
