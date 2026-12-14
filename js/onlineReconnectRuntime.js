'use strict';

/**
 * @typedef {Object} OnlineReconnectRuntimeDependencies
 * @property {function(): boolean} getLegacyReconnecting
 * @property {function(): Record<string, *>} getObservationFlags
 * @property {function(): string} getStatusText
 * @property {function(boolean): void} setLegacyReconnecting
 * @property {function(string): void} setStatusText
 * @property {typeof import('./onlineReconnectState')} statePolicy
 * @property {typeof import('./onlineRetryPolicy')} retryPolicy
 * @property {function(function(): void, number): *} [setTimer]
 * @property {function(*): void} [clearTimer]
 * @property {function(): number} [now]
 */

/**
 * @typedef {Object} RejoinRequestEffects
 * @property {function(): Record<string, *>} getSession
 * @property {function(): Object|null} readSavedSession
 * @property {function(): boolean} isPlanEnabled
 * @property {function(): boolean} isEffectEnabled
 * @property {function(): boolean} isCallbackActive
 * @property {typeof import('./onlineEffectAuthority').OnlineEffectAuthority.selectExecutor} selectExecutor
 * @property {function(): typeof import('./onlineReconnectRequest').OnlineReconnectRequest|null} getExecutor
 * @property {function(string, Object): void} recordDiagnostic
 * @property {function(Object): void} emitRejoin
 * @property {function(string): void} observeReconnect
 * @property {function(string): void} setGameStatusText
 * @property {function(string, string): void} applyStatus
 * @property {function(): boolean} isHostlessPending
 * @property {function(): boolean} requestHostlessRestore
 * @property {function(): void} invalidateCpuSchedule
 * @property {function(): void} render
 */

const OnlineReconnectRuntime = (() => {
    // Keep the legacy projection independent so that mismatches stay observable.
    function legacyPlan(policy, socket, session, attemptCount) {
        const decisions = policy.requestDecisions;
        let decision = decisions.REJECT;
        if (socket && session.roomId && !(session.playerIndex < 0) && session.playerName && session.reconnectToken) {
            if (socket.connected === false) decision = decisions.WAIT_FOR_SOCKET;
            else if (policy.isRejoinExhausted(attemptCount)) decision = decisions.EXHAUST;
            else decision = decisions.EMIT;
        }
        return Object.freeze({
            decision,
            result: decision !== decisions.REJECT,
            nextAttemptCount: decision === decisions.EMIT ? attemptCount + 1 : attemptCount,
        });
    }

    /**
     * @param {OnlineReconnectRuntimeDependencies} [dependencies]
     */
    function create(dependencies = /** @type {*} */ ({})) {
        const requiredFunctions = [
            'getLegacyReconnecting', 'getObservationFlags', 'getStatusText',
            'setLegacyReconnecting', 'setStatusText',
        ];
        for (const name of requiredFunctions) {
            if (typeof dependencies[name] !== 'function') {
                throw new TypeError(`online reconnect runtime dependency is required: ${name}`);
            }
        }
        if (!dependencies.statePolicy || !dependencies.retryPolicy) {
            throw new TypeError('online reconnect runtime policies are required');
        }
        const controller = dependencies.statePolicy.createController();
        const completion = dependencies.statePolicy.createCompletionController();
        const attempts = dependencies.retryPolicy.createRejoinAttemptController();
        const timer = dependencies.retryPolicy.createRejoinTimerController({
            setTimer: dependencies.setTimer,
            clearTimer: dependencies.clearTimer,
            now: dependencies.now,
        });

        function observationFlags() {
            return Object.assign({}, dependencies.getObservationFlags(), {
                failed: attempts.isExhausted(),
                completed: completion.isCompleted(),
            });
        }

        function rawSnapshot() {
            return controller.snapshot();
        }

        function authoritySelection(enabled) {
            return dependencies.statePolicy.selectAuthorityState(rawSnapshot(), {
                eventAuthorityEnabled: enabled === true,
            });
        }

        function effectSelection(legacyValue, enabled) {
            return dependencies.statePolicy.selectEffectAuthority(
                rawSnapshot(),
                legacyValue === true,
                { effectAuthorityEnabled: enabled === true }
            );
        }

        function applyEffectAuthority(legacyValue, enabled) {
            const selection = effectSelection(legacyValue, enabled);
            if (selection.reconnecting !== dependencies.getLegacyReconnecting()) {
                dependencies.setLegacyReconnecting(selection.reconnecting);
            }
            return selection;
        }

        function observe(event, options = {}) {
            const observation = controller.observe(event, observationFlags());
            applyEffectAuthority(
                dependencies.getLegacyReconnecting(),
                options.effectAuthorityEnabled === true
            );
            return observation;
        }

        function reconcile(metadata = {}) {
            return controller.reconcile(observationFlags(), metadata);
        }

        function getState(eventAuthorityEnabled) {
            reconcile({ event: 'runtime-observation' });
            return authoritySelection(eventAuthorityEnabled).state;
        }

        function inputBlocked(eventAuthorityEnabled) {
            if (eventAuthorityEnabled !== true) return dependencies.getLegacyReconnecting();
            getState(true);
            const selection = authoritySelection(true);
            return selection.source === 'event'
                ? dependencies.statePolicy.blocksInput(selection.state)
                : dependencies.getLegacyReconnecting();
        }

        function applyStatus(event, legacyMessage, enabled) {
            const selection = dependencies.statePolicy.selectStatusEffectAuthority(
                rawSnapshot(),
                event,
                legacyMessage,
                { statusEffectAuthorityEnabled: enabled === true }
            );
            dependencies.setStatusText(selection.message);
            return selection;
        }

        function applyLifecycleStatus(event, enabled) {
            if (enabled !== true) return null;
            return applyStatus(event, dependencies.getStatusText(), true);
        }

        function timerSelection(effectEnabled, timerEnabled) {
            const effect = effectSelection(dependencies.getLegacyReconnecting(), effectEnabled);
            const active = timerEnabled === true && effect.source === 'event';
            return Object.freeze({
                source: active ? 'event' : (timerEnabled === true ? 'legacy-fallback' : 'legacy'),
                ready: effect.ready,
                fallbackReason: effect.fallbackReason,
                pending: timer.hasPending(),
                deadline: timer.getDeadline(),
            });
        }

        function callbackSelection(effectEnabled, timerEnabled, callbackEnabled) {
            const selectedTimer = timerSelection(effectEnabled, timerEnabled);
            const active = callbackEnabled === true && selectedTimer.source === 'event';
            return Object.freeze({
                source: active ? 'event' : (callbackEnabled === true ? 'legacy-fallback' : 'legacy'),
                ready: selectedTimer.ready,
                fallbackReason: selectedTimer.fallbackReason,
            });
        }

        function cleanupSelection(legacyValue, enabled) {
            return dependencies.statePolicy.selectCleanupAuthority(
                rawSnapshot(),
                legacyValue === true,
                { cleanupAuthorityEnabled: enabled === true }
            );
        }

        /** @param {RejoinRequestEffects} effects */
        function createRequests(effects) {
            const policy = dependencies.retryPolicy;
            const decisions = policy.requestDecisions;
            const events = dependencies.statePolicy.events;

            function selectPlan(session) {
                const socket = effects.getSession().socket;
                const attemptCount = attempts.getAttemptCount();
                const requested = effects.isPlanEnabled();
                const state = authoritySelection(requested);
                const ready = state.source === 'event';
                const selected = policy.selectRejoinRequestPlan({
                    hasSocket: !!socket,
                    socketConnected: socket && socket.connected,
                    roomId: session.roomId,
                    playerIndex: session.playerIndex,
                    playerName: session.playerName,
                    reconnectToken: session.reconnectToken,
                    attemptCount,
                }, legacyPlan(policy, socket, session, attemptCount), {
                    authorityEnabled: requested && ready,
                });
                if (!requested || ready) return selected;
                return Object.freeze({
                    ...selected,
                    source: 'legacy-fallback',
                    fallbackReason: state.fallbackReason || 'state-authority-unavailable',
                });
            }

            function emit(selection, session) {
                const executor = effects.getExecutor();
                const effectSelection = effects.selectExecutor({
                    enabled: effects.isEffectEnabled(),
                    authoritativePlan: selection.source === 'pure',
                    executorAvailable: typeof executor?.execute === 'function',
                    planFallbackReason: selection.fallbackReason || '',
                    preserveEmptyPlanFallbackReason: true,
                });
                effects.recordDiagnostic('onlineReconnectRequestEffectSelection', effectSelection);
                const handlers = {
                    clearTimer: timer.clear,
                    setAttemptCount: attempts.setAttemptCount,
                    emitRejoin: () => effects.emitRejoin(session),
                    armTimer,
                };
                if (effectSelection.source === 'executor') {
                    executor.execute(selection.plan, handlers);
                    return;
                }
                handlers.clearTimer();
                handlers.setAttemptCount(selection.plan.nextAttemptCount);
                handlers.emitRejoin();
                handlers.armTimer();
            }

            function request(sessionOverride = null) {
                const current = effects.getSession();
                const session = sessionOverride || {
                    roomId: current.myRoomId,
                    playerIndex: current.myOriginalPlayerIndex,
                    playerName: current.myPlayerName,
                    reconnectToken: current.reconnectToken,
                    gameGeneration: current.gameGeneration,
                };
                let selection = selectPlan(session);
                if (selection.plan.decision !== decisions.REJECT) {
                    dependencies.setLegacyReconnecting(true);
                    effects.observeReconnect(events.RECONNECT_REQUESTED);
                    if (current.isOnlineGame) effects.setGameStatusText('⏳ サーバーに再参加しています...');
                    // Re-evaluate both socket eligibility and event authority after observation.
                    selection = selectPlan(session);
                }
                effects.recordDiagnostic('onlineReconnectRequestPlanSelection', selection);
                if (selection.plan.decision === decisions.REJECT) return false;
                if (selection.plan.decision === decisions.WAIT_FOR_SOCKET) return true;
                if (selection.plan.decision === decisions.EXHAUST) return finishTimeout();
                emit(selection, session);
                return true;
            }

            function finishTimeout() {
                if (effects.isHostlessPending()) return true;
                if (effects.requestHostlessRestore()) {
                    dependencies.setStatusText('⏳ 元のホストを60秒待機後、参加者データの一致確認を開始します...');
                    return true;
                }
                timer.clear();
                attempts.markExhausted();
                // Canonical state is unknown. Keep all game input and host CPU blocked.
                dependencies.setLegacyReconnecting(true);
                effects.observeReconnect(events.RETRY_EXHAUSTED);
                effects.applyStatus(
                    events.RETRY_EXHAUSTED,
                    '❌ 再接続がタイムアウトしました。再接続をやり直すか、タイトルへ戻ってください。'
                );
                effects.invalidateCpuSchedule();
                try { effects.render(); } catch (_) {}
                return false;
            }

            function handleResponseTimeout() {
                const callbackActive = effects.isCallbackActive();
                const reconnecting = dependencies.getLegacyReconnecting();
                const count = attempts.getAttemptCount();
                let exhausted;
                if (callbackActive) {
                    const decision = policy.rejoinTimeoutDecision(reconnecting, count);
                    if (decision === policy.timeoutDecisions.IGNORE) return;
                    exhausted = decision === policy.timeoutDecisions.EXHAUST;
                } else {
                    if (!reconnecting) return;
                    exhausted = policy.isRejoinExhausted(count);
                }
                if (exhausted) {
                    finishTimeout();
                    return;
                }
                request(effects.getSession().myRoomId ? null : effects.readSavedSession());
            }

            function armTimer() {
                if (timer.hasPending() || attempts.isExhausted() || typeof dependencies.setTimer !== 'function') return true;
                return timer.arm(handleResponseTimeout, policy.defaults.rejoinDelayMs).armed;
            }

            function scheduleRetry() {
                const count = attempts.getAttemptCount();
                if (policy.isRejoinExhausted(count)) return finishTimeout();
                dependencies.setStatusText(policy.rejoinWaitingMessage(count));
                return armTimer();
            }

            return Object.freeze({ request, finishTimeout, handleResponseTimeout, scheduleRetry });
        }

        return Object.freeze({
            createRequests,
            attempts,
            completion,
            timer,
            rawSnapshot,
            observationFlags,
            observe,
            reconcile,
            getState,
            inputBlocked,
            authoritySelection,
            effectSelection,
            applyEffectAuthority,
            applyStatus,
            applyLifecycleStatus,
            timerSelection,
            callbackSelection,
            cleanupSelection,
        });
    }

    return Object.freeze({ create });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OnlineReconnectRuntime;
if (typeof window !== 'undefined') Object.assign(window, { OnlineReconnectRuntime });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { OnlineReconnectRuntime });
