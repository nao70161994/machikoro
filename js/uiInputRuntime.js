'use strict';

const UiInputRuntime = (() => {
    /**
     * @param {{
     *   policy: typeof import('./uiInputPolicy'),
     *   getGameState: () => ReturnType<typeof import('./gameRuntimeState').runtime.snapshot>,
     *   getOnlineState: () => ReturnType<typeof import('./onlineRuntimeState').runtime.snapshot>,
     *   isReconnecting: (onlineState: Record<string, *>) => boolean,
     *   isActionInFlight: () => boolean,
     *   allowedActionsFor: (game: *) => Set<string>
     * }} dependencies
     */
    function create({ policy, getGameState, getOnlineState, isReconnecting, isActionInFlight, allowedActionsFor }) {
        function allowedActions(game) {
            if (!game) return new Set();
            try {
                return typeof game.allowedActions === 'function' ? game.allowedActions() : allowedActionsFor(game);
            } catch (_) {
                return new Set();
            }
        }

        function blockReason(onlineState = getOnlineState()) {
            return policy.onlineBlockReason({
                isOnlineGame: onlineState.isOnlineGame,
                isReconnecting: isReconnecting(onlineState),
                actionInFlight: isActionInFlight(),
                socketAvailable: !!onlineState.socket,
                socketConnected: onlineState.socket?.connected,
            });
        }

        function humanTurn(gameState, onlineState, onlineBlockReason) {
            const { game, cpuPlayers } = gameState;
            const currentPlayerIndex = game ? game.currentPlayerIndex : -1;
            return policy.isHumanTurn({
                hasGame: !!game,
                isCpuTurn: Array.isArray(cpuPlayers) && !!cpuPlayers[currentPlayerIndex],
                isOnlineGame: onlineState.isOnlineGame,
                onlineBlockReason,
                currentPlayerIndex,
                myPlayerIndex: onlineState.myPlayerIndex,
            });
        }

        // This view is scoped to one synchronous decision. Never retain it between renders.
        function snapshot(gameState = getGameState(), onlineState = getOnlineState()) {
            const { game } = gameState;
            const reason = blockReason(onlineState);
            const isHumanTurn = humanTurn(gameState, onlineState, reason);
            const isReplaying = onlineState.isReplaying === true;
            let actions;
            const readActions = () => actions ??= allowedActions(game);
            return Object.freeze({
                game,
                isHumanTurn,
                isReplaying,
                inputBlocked: !!reason,
                focusEligible: !isReplaying && isHumanTurn,
                allowedActions: readActions,
                canShow(action) {
                    return policy.canShowAction(action, isHumanTurn, action && isHumanTurn ? readActions() : null);
                },
            });
        }

        // The result of an accepted roll still needs to be announced while its ACK is pending.
        function canAnnounceDice() {
            const onlineState = getOnlineState();
            return onlineState.isReplaying !== true && humanTurn(getGameState(), onlineState, '');
        }

        return Object.freeze({ snapshot, blockReason, allowedActions, canAnnounceDice });
    }

    return Object.freeze({ create });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiInputRuntime;
if (typeof window !== 'undefined') Object.assign(window, { UiInputRuntime });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { UiInputRuntime });
