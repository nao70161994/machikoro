'use strict';

const OnlineConnectionLifecycleRuntime = (() => {
    /**
     * @param {{
     *   connectPolicy: typeof import('./onlineSocketConnect').OnlineSocketConnect,
     *   disconnectPolicy: typeof import('./onlineSocketDisconnect').OnlineSocketDisconnect,
     *   hostPolicy: typeof import('./onlineHostChanged').OnlineHostChanged,
     *   effectAuthority: typeof import('./onlineEffectAuthority').OnlineEffectAuthority,
     *   reconnect: Record<string, *>,
     *   reconnectState: typeof import('./onlineReconnectState'),
     *   diagnostics: Record<string, *>,
     *   flags: {connectPlan: () => boolean, connectEffects: () => boolean,
     *     disconnectPlan: () => boolean, disconnectEffects: () => boolean,
     *     hostPlan: () => boolean, hostEffects: () => boolean},
     *   getSession: () => Record<string, *>, isRestoring: () => boolean,
     *   isStatusWaiting: () => boolean, clearWaitingStatus: () => void,
     *   markReconnecting: () => void, requestRejoin: () => void,
     *   finishLobby: () => void, invalidateRestoreGeneration: () => void,
     *   finishRestore: () => void, quarantineRestore: () => void,
     *   clearRestoreQueue: () => void, clearActionFlight: () => void,
     *   observeReconnect: (event: string) => void,
     *   applyReconnectStatus: (event: string, message: string) => void,
     *   setHostState: (isHost: boolean) => void, addHostLog: () => void,
     *   render: () => void, scheduleCpu: () => void, invalidateCpuSchedule: () => void,
     *   persistHostState: (notice: *) => void
     * }} dependencies
     */
    function createRuntime(dependencies) {
        const { connectPolicy, disconnectPolicy, hostPolicy, reconnect, reconnectState,
            diagnostics, flags } = dependencies;

        function selectSocketPlan(policy, input, legacy, requested, needsConnecting) {
            const state = reconnect.authoritySelection(requested);
            const ready = state.source === 'event' &&
                (!needsConnecting || state.state === reconnectState.states.CONNECTING);
            const selected = policy.selectPlan(input, legacy, { authorityEnabled: requested && ready });
            if (!requested || ready) return selected;
            return Object.freeze({
                ...selected,
                source: 'legacy-fallback',
                fallbackReason: state.source === 'event'
                    ? 'socket-connect-state-not-connecting'
                    : (state.fallbackReason || 'state-authority-unavailable'),
            });
        }

        function selectEffects(policy, selection, enabled, planFallbackReason) {
            return dependencies.effectAuthority.selectExecutor({
                enabled,
                authoritativePlan: selection.source === 'pure-plan',
                executorAvailable: typeof policy.execute === 'function',
                planFallbackReason,
            });
        }

        const connectHandlers = {
            clearWaitingStatus: dependencies.clearWaitingStatus,
            markReconnecting: dependencies.markReconnecting,
            requestRejoin: dependencies.requestRejoin,
        };

        function connect() {
            const session = dependencies.getSession();
            const waitingStatus = dependencies.isStatusWaiting();
            const legacy = Object.freeze({
                clearWaitingStatus: waitingStatus,
                requestRejoin: !!(session.myRoomId && session.myOriginalPlayerIndex >= 0 &&
                    session.myPlayerName && session.reconnectToken),
            });
            const selection = selectSocketPlan(connectPolicy, {
                waitingStatus,
                onlineActive: session.isOnlineGame,
                reconnecting: session.isReconnectingOnline,
                restoreInProgress: dependencies.isRestoring(),
                hasRoomId: !!session.myRoomId,
                originalPlayerIndex: session.myOriginalPlayerIndex,
                hasPlayerName: !!session.myPlayerName,
                hasReconnectToken: !!session.reconnectToken,
            }, legacy, flags.connectPlan(), true);
            diagnostics.onlineSocketConnectPlanSelection = selection;
            const effects = selectEffects(connectPolicy, selection, flags.connectEffects(),
                'socket-connect-plan-not-authoritative');
            diagnostics.onlineSocketConnectEffectSelection = effects;
            const { plan } = selection;
            if (effects.source === 'executor') return connectPolicy.execute(plan, connectHandlers).result;
            if (plan.clearWaitingStatus) connectHandlers.clearWaitingStatus();
            if (plan.requestRejoin) {
                connectHandlers.markReconnecting();
                connectHandlers.requestRejoin();
            }
            return true;
        }

        const disconnected = reconnectState.events.SOCKET_DISCONNECTED;
        const disconnectHandlers = {
            finishLobby: dependencies.finishLobby,
            invalidateRestoreGeneration: dependencies.invalidateRestoreGeneration,
            finishRestore: dependencies.finishRestore,
            quarantineRestore: dependencies.quarantineRestore,
            clearRestoreQueue: dependencies.clearRestoreQueue,
            markReconnecting: dependencies.markReconnecting,
            clearActionFlight: dependencies.clearActionFlight,
            invalidateCpuSchedule: dependencies.invalidateCpuSchedule,
            observeDisconnect: () => dependencies.observeReconnect(disconnected),
            updateStatus() {
                const session = dependencies.getSession();
                const waitingRoom = !session.isOnlineGame && !!session.myRoomId;
                dependencies.applyReconnectStatus(disconnected, waitingRoom
                    ? '⏳ 待機室へ再接続中です。60秒間は席を保持します。'
                    : '⏳ 接続が切れました。再接続しています...');
            },
        };

        function disconnect() {
            reconnect.reconcile({ event: 'socket-disconnect-plan' });
            const session = dependencies.getSession();
            const restoring = dependencies.isRestoring();
            const legacy = Object.freeze({
                active: session.isOnlineGame || !!session.myRoomId || restoring,
                abortRestore: restoring,
            });
            const selection = selectSocketPlan(disconnectPolicy, {
                onlineActive: session.isOnlineGame,
                waitingRoomActive: !session.isOnlineGame && !!session.myRoomId,
                restoreInProgress: restoring,
            }, legacy, flags.disconnectPlan(), false);
            diagnostics.onlineSocketDisconnectPlanSelection = selection;
            const effects = selectEffects(disconnectPolicy, selection, flags.disconnectEffects(),
                'socket-disconnect-plan-not-authoritative');
            diagnostics.onlineSocketDisconnectEffectSelection = effects;
            const { plan } = selection;
            if (effects.source === 'executor') return disconnectPolicy.execute(plan, disconnectHandlers).result;
            disconnectHandlers.finishLobby();
            if (!plan.active) return false;
            if (plan.abortRestore) {
                disconnectHandlers.invalidateRestoreGeneration();
                disconnectHandlers.finishRestore();
                disconnectHandlers.quarantineRestore();
                disconnectHandlers.clearRestoreQueue();
            }
            disconnectHandlers.markReconnecting();
            disconnectHandlers.clearActionFlight();
            disconnectHandlers.invalidateCpuSchedule();
            disconnectHandlers.observeDisconnect();
            disconnectHandlers.updateStatus();
            return true;
        }

        function hostChanged(notice) {
            const { newHostPlayerIndex } = notice;
            const { myOriginalPlayerIndex } = dependencies.getSession();
            const legacy = Object.freeze({
                isHost: Number.isInteger(newHostPlayerIndex) && newHostPlayerIndex === myOriginalPlayerIndex,
            });
            const selection = hostPolicy.selectPlan({ newHostPlayerIndex, myOriginalPlayerIndex },
                legacy, { authorityEnabled: flags.hostPlan() });
            diagnostics.onlineHostChangedPlanSelection = selection;
            const effects = selectEffects(hostPolicy, selection, flags.hostEffects(),
                'host-changed-plan-not-authoritative');
            diagnostics.onlineHostChangedEffectSelection = effects;
            const handlers = {
                setHostState: dependencies.setHostState,
                addHostLog: dependencies.addHostLog,
                render: dependencies.render,
                scheduleCpu: dependencies.scheduleCpu,
                invalidateCpuSchedule: dependencies.invalidateCpuSchedule,
                persistHostState: () => dependencies.persistHostState(notice),
            };
            if (effects.source === 'executor') return hostPolicy.execute(selection.plan, handlers).result;
            handlers.setHostState(legacy.isHost);
            if (legacy.isHost) {
                handlers.addHostLog();
                handlers.render();
                handlers.scheduleCpu();
            } else {
                handlers.invalidateCpuSchedule();
            }
            handlers.persistHostState();
            return true;
        }

        return Object.freeze({ connect, disconnect, hostChanged });
    }

    return Object.freeze({ createRuntime });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OnlineConnectionLifecycleRuntime;
if (typeof window !== 'undefined') Object.assign(window, { OnlineConnectionLifecycleRuntime });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { OnlineConnectionLifecycleRuntime });
