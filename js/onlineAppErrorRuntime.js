'use strict';

function createOnlineAppErrorRuntime(dependencies = {}) {
    function handleAppError(message) {
        const session = dependencies.getSession();
        const description = message === 'CANONICAL_STATE_UNAVAILABLE'
            ? 'サーバーの対戦データを利用できません。' : message;
        dependencies.finishLobbyRequest();
        dependencies.setActionInFlight(false);
        dependencies.setCreateRoomPending(false);
        if (message === 'ROOM_NOT_FOUND' && session.isReconnectingOnline) {
            if (session.isRoomHost) {
                if (!dependencies.tryRestoreRoom()) dependencies.scheduleRejoinRetry();
            } else {
                dependencies.scheduleRejoinRetry();
            }
            return;
        }
        if (message === '無効な操作です' && session.isOnlineGame && session.socket && session.myRoomId &&
                session.myOriginalPlayerIndex >= 0 && session.myPlayerName && session.reconnectToken) {
            dependencies.clearPendingOutboundAction({ requireExplicitRoomId: true });
            dependencies.setReconnectFlag(true);
            dependencies.invalidateCpuSchedule();
            dependencies.setStatusText('⚠️ 操作がサーバーで拒否されました。状態を再同期しています...');
            dependencies.emitRejoinRequest();
            return;
        }
        const recreateErrorPlan = dependencies.createRecreateErrorPlan(message, {
            isReconnectingOnline: session.isReconnectingOnline,
            isRoomHost: session.isRoomHost,
            hostlessRestorePending: dependencies.isHostlessRestorePending(),
        });
        if (dependencies.isRetryableRecreateError(recreateErrorPlan)) {
            dependencies.runRetryableCleanup(recreateErrorPlan);
            dependencies.setStatusText(
                recreateErrorPlan.requiresCompatibleClient
                    ? '⚠️ この対戦に対応したアプリが必要です。復元データは保持されています。対応版で「続きから」を押してください。'
                    : `⚠️ ${description} 復元データは保持されています。時間をおいて「続きから」を押してください。`
            );
            return;
        }
        const cleanupSelection = dependencies.selectTerminalCleanup(session.isReconnectingOnline);
        if (cleanupSelection.cleanup) dependencies.runTerminalCleanup(cleanupSelection);
        if (!cleanupSelection.cleanup && session.myRoomId && !session.isOnlineGame && !session.isReconnectingOnline) {
            dependencies.setLobbyStatusText(`❌ ${description}`);
            return;
        }
        dependencies.setStatusText(`❌ ${description}`);
    }

    return Object.freeze({ handleAppError });
}

const OnlineAppErrorRuntime = Object.freeze({ create: createOnlineAppErrorRuntime });
if (typeof module !== 'undefined' && module.exports) module.exports = OnlineAppErrorRuntime;
