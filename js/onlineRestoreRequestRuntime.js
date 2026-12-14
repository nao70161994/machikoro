'use strict';

function createOnlineRestoreRequestRuntime(dependencies = {}) {
    function wireBundle(bundle) {
        const { restoreAudit, stateSnapshot } = bundle;
        const gameStartPayload = { ...bundle.gameStartPayload };
        // A log-only restore can become the base of a later signed snapshot.
        // Never copy the local storage version into the server's start data.
        delete gameStartPayload.schemaVersion;
        if (restoreAudit?.signed && stateSnapshot) {
            const seq = restoreAudit.signedStartSeq ?? stateSnapshot.actionSeq;
            if (Number.isSafeInteger(seq)) gameStartPayload.actionSeq = seq;
        }
        return { ...bundle, gameStartPayload };
    }

    const incompleteMessage = '❌ 完全な復元履歴を取得できないため、自動復元を停止しました';

    function readBundle() {
        if (dependencies.isRestoreBundleIncomplete()) return { error: incompleteMessage };
        const gameStartPayload = dependencies.readGameStartPayload();
        if (!gameStartPayload) return { error: '❌ 復元データが見つかりません' };
        if (gameStartPayload.schemaVersion !== dependencies.schemaVersion ||
                !Array.isArray(gameStartPayload.reconnectTokenHashes)) {
            return { error: '❌ 古い復元データのため再接続できません', obsolete: true };
        }
        const restoreAudit = dependencies.readRestoreAudit();
        const stateSnapshot = restoreAudit ? dependencies.readStateSnapshot() : null;
        const storedLog = dependencies.readActionLog();
        // gameStart.actionSeq may include an unacknowledged action. Only
        // inspect the replay sequence, never use this metadata as a target.
        const base = restoreAudit?.signed === true && Number.isSafeInteger(stateSnapshot?.actionSeq)
            ? stateSnapshot.actionSeq : 0;
        // Rank and send the same suffix that the server will replay.
        // With a signed base the server skips unnumbered legacy entries.
        const bundle = { gameStartPayload, stateSnapshot, actionLog: storedLog, restoreAudit };
        if (storedLog.every(entry => entry.seq === undefined)) {
            if (base > 0) bundle.actionLog = [];
            return { bundle };
        }
        const suffix = [];
        let through = base;
        for (const entry of storedLog) {
            if (base > 0 && Number.isSafeInteger(entry.seq) && entry.seq <= base) continue;
            if (!Number.isSafeInteger(entry.seq) || entry.seq !== through + 1) {
                dependencies.markRestoreBundleIncomplete(entry.seq, through);
                return { error: incompleteMessage };
            }
            through = entry.seq;
            suffix.push(entry);
        }
        bundle.actionLog = suffix;
        return { bundle };
    }

    function readLocalRestoreBundle() {
        try {
            return readBundle().bundle || null;
        } catch (_) {
            return null;
        }
    }

    function onlineHostlessRestoreIdentity() {
        const session = dependencies.getSession();
        return {
            roomId: session.myRoomId,
            playerIndex: session.myOriginalPlayerIndex,
            playerName: session.myPlayerName,
            reconnectToken: session.reconnectToken,
        };
    }

    function sendRecreateRoomFromBundle(bundle) {
        const session = dependencies.getSession();
        const payload = {
            roomId: session.myRoomId,
            gameStartPayload: wireBundle(bundle).gameStartPayload,
            stateSnapshot: bundle.stateSnapshot,
            actionLog: bundle.actionLog,
            restoreAudit: bundle.restoreAudit,
            playerIndex: session.myOriginalPlayerIndex,
            playerName: session.myPlayerName,
            reconnectToken: session.reconnectToken,
        };
        try {
            const encoded = dependencies.encodeRecreateRoomPayload(payload);
            if (!encoded.ok) {
                dependencies.setStatusText('❌ 復元payloadのschema変換に失敗しました');
                return false;
            }
            if (session.socket && session.socket.connected !== false &&
                    dependencies.recreateRoom(encoded.value) !== false) return true;
        } catch (_) {
            // The transport may go away between the connection check and emit.
        }
        dependencies.setStatusText('❌ 復元データを送信できませんでした');
        return false;
    }

    function tryRestoreRoom() {
        try {
            const result = readBundle();
            if (!result.bundle) {
                if (result.obsolete) dependencies.clearRestoreBundle();
                dependencies.setStatusText(result.error);
                return false;
            }
            const session = dependencies.getSession();
            if (result.bundle.gameStartPayload.hostPlayerIndex !== session.myOriginalPlayerIndex) return false;
            dependencies.setStatusText('♻️ サーバー再起動を検知。ゲームを復元中...');
            return sendRecreateRoomFromBundle(result.bundle);
        } catch (_) {
            dependencies.setStatusText('❌ 復元に失敗しました');
            return false;
        }
    }

    function requestHostlessRestore() {
        const session = dependencies.getSession();
        const currentSocket = session.socket;
        if (!currentSocket || currentSocket.connected === false || dependencies.isHostlessRestorePending()) {
            return false;
        }
        const bundle = readLocalRestoreBundle();
        const payload = dependencies.buildHostlessRestoreRequest(bundle, onlineHostlessRestoreIdentity());
        if (!payload || !dependencies.beginHostlessRestore()) return false;
        dependencies.setReconnectFlag(true);
        dependencies.requestHostlessRestore(payload, currentSocket);
        return true;
    }

    function submitHostlessRestoreCandidate(generation) {
        const session = dependencies.getSession();
        const currentSocket = session.socket;
        const bundle = readLocalRestoreBundle();
        if (!bundle || bundle.gameStartPayload.hostlessRestoreGeneration !== generation) return false;
        const payload = dependencies.buildHostlessRestoreCandidate(wireBundle(bundle), onlineHostlessRestoreIdentity());
        if (!payload || !currentSocket || currentSocket.connected === false) return false;
        dependencies.submitHostlessRestoreCandidate(payload, currentSocket);
        return true;
    }

    return Object.freeze({
        readLocalRestoreBundle,
        onlineHostlessRestoreIdentity,
        requestHostlessRestore,
        sendRecreateRoomFromBundle,
        submitHostlessRestoreCandidate,
        tryRestoreRoom,
    });
}

const OnlineRestoreRequestRuntime = Object.freeze({ create: createOnlineRestoreRequestRuntime });
if (typeof module !== 'undefined' && module.exports) module.exports = OnlineRestoreRequestRuntime;
