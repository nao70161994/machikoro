'use strict';

// Session notifications share one set of handlers between live delivery and restore replay.
const OnlineSessionNotices = (() => {
    function createRuntime({
        socket, getSession, getGame, queueDuringRestore, persistRestoreIdentity,
        applyHostChange, setRematchIdentity, saveSession, render, systemLog,
        receiveReaction, setRematchStatus,
    }) {
        function currentSession(notice) {
            const session = getSession();
            if (!notice || session.socket !== socket ||
                    (notice.roomId !== undefined && notice.roomId !== session.myRoomId)) return null;
            return session;
        }

        function playerRejoined(notice) {
            const session = currentSession(notice);
            if (!session || queueDuringRestore('playerRejoined', notice)) return;
            // Only token renewal carries a generation. Ordinary rejoins are log-only.
            if (notice.gameGeneration !== undefined) {
                if (notice.gameGeneration !== (session.gameGeneration ?? 0)) return;
                persistRestoreIdentity(notice);
            }
            if (notice.playerIndex !== session.myOriginalPlayerIndex) {
                systemLog(`🔌 ${notice.playerName}が再接続しました`);
            }
            render();
        }

        function hostChanged(notice) {
            const session = currentSession(notice);
            if (!session || queueDuringRestore('hostChanged', notice)) return;
            if (notice.gameGeneration !== undefined &&
                    notice.gameGeneration !== (session.gameGeneration ?? 0)) return;
            return applyHostChange(notice);
        }

        function playerDisconnected(notice) {
            if (!currentSession(notice) || queueDuringRestore('playerDisconnected', notice)) return;
            const name = notice.playerName || `プレイヤー${notice.playerIndex + 1}`;
            systemLog(`🔌 ${name}が切断しました`);
            render();
        }

        function tableReaction(payload) {
            const session = currentSession(payload);
            if (!session || !session.isOnlineGame || payload.roomId !== session.myRoomId ||
                    payload.generation !== (session.gameGeneration ?? 0) ||
                    !Number.isInteger(payload.seat)) return;
            const player = getGame()?.players[payload.seat];
            if (player) receiveReaction(payload.kind, payload.seat, player.name);
        }

        function rematchStatus(payload) {
            if (getSession().socket !== socket) return;
            if (payload?.state === 'voting') {
                setRematchStatus(`再戦の同意を待っています（${payload.votes}/${payload.required}）。提案から60秒以内に全員の同意が必要です。`, true, payload.proposalId);
                return;
            }
            const reasons = new Map([
                ['timeout', '時間切れです。もう一度再戦を提案できます。'],
                ['rejected', '今回の再戦は見送りになりました。'],
                ['player-disconnected', '参加者の接続が切れたため、再戦の提案は終了しました。'],
                ['start-failed', '再戦を開始できませんでした。もう一度お試しください。'],
            ]);
            setRematchStatus(reasons.get(payload?.reason) || 'オンライン再戦は成立しませんでした。', false);
        }

        function rematchIdentity(payload, acknowledge) {
            const session = currentSession(payload);
            if (!session || payload.roomId !== session.myRoomId ||
                    payload.playerIndex !== session.myOriginalPlayerIndex ||
                    !Number.isSafeInteger(payload.gameGeneration) ||
                    payload.gameGeneration < (session.gameGeneration ?? 0) ||
                    typeof payload.reconnectToken !== 'string' || !payload.reconnectToken) return;
            // A rejoin can deliver the same generation again until storage succeeds.
            setRematchIdentity(payload.reconnectToken, payload.gameGeneration);
            if (saveSession() && typeof acknowledge === 'function') acknowledge();
        }

        return Object.freeze({
            playerRejoined, playerDisconnected, hostChanged, tableReaction, rematchStatus, rematchIdentity,
        });
    }

    return Object.freeze({ createRuntime });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OnlineSessionNotices;
if (typeof window !== 'undefined') Object.assign(window, { OnlineSessionNotices });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { OnlineSessionNotices });
