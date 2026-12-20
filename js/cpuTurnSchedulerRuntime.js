'use strict';

const CpuTurnSchedulerRuntime = (() => {
    function createRuntime(dependencies = {}) {
        const required = [
            'checkpoint', 'getActionFlightState', 'getCpuSpeed', 'getGameState',
            'getOnlineState', 'getPhaseHandlers', 'isReconnectBlocked', 'now',
            'recoverBuildError', 'setTimeout', 'unlockHumanTurn',
        ];
        for (const name of required) {
            if (typeof dependencies[name] !== 'function') {
                throw new TypeError(`CPU turn scheduler runtime dependency is required: ${name}`);
            }
        }
        if (!dependencies.gamePhases || !dependencies.policy) {
            throw new TypeError('CPU turn scheduler runtime policies are required');
        }
        const controller = dependencies.policy.createController();
        const hasExecutionLeaseOverride = Number.isFinite(dependencies.executionLeaseMs);
        const executionLeaseMs = hasExecutionLeaseOverride
            ? Math.max(1000, dependencies.executionLeaseMs)
            : 15000;
        const hasSlowStepThresholdOverride = Number.isFinite(dependencies.slowStepThresholdMs);
        const slowStepThresholdMs = hasSlowStepThresholdOverride
            ? Math.max(0, dependencies.slowStepThresholdMs)
            : 1000;

        function stepBudget(stepName) {
            if (typeof dependencies.policy.stepBudget === 'function') {
                const budget = dependencies.policy.stepBudget(stepName, {
                    slowMs: slowStepThresholdMs,
                    leaseMs: executionLeaseMs,
                });
                return {
                    ...budget,
                    slowMs: hasSlowStepThresholdOverride ? slowStepThresholdMs : budget.slowMs,
                    leaseMs: hasExecutionLeaseOverride ? executionLeaseMs : budget.leaseMs,
                };
            }
            return { slowMs: slowStepThresholdMs, leaseMs: executionLeaseMs };
        }

        function invalidate() { return controller.invalidate().scheduleToken; }
        function cancel(reason = 'cpu-schedule-cancel') {
            const state = controller.cancel();
            dependencies.checkpoint(reason, { cpuScheduleToken: state.scheduleToken });
            return state.scheduleToken;
        }
        function markScheduled(delay, leaseMs = 1500) {
            return controller.markScheduled(dependencies.now(), delay, leaseMs).scheduledUntil;
        }
        function refreshLease(leaseMs = 1500) {
            return controller.refreshLease(dependencies.now(), leaseMs).scheduledUntil;
        }
        function isStepScheduled() { return controller.isStepScheduled(); }

        function pendingAction(game) {
            if (typeof dependencies.getPendingAction === 'function') {
                return dependencies.getPendingAction(game) || '';
            }
            const entry = game && Array.isArray(game.pendingActionQueue)
                ? game.pendingActionQueue[0]
                : null;
            return entry && entry.action || '';
        }

        function reportSlowStep(details, durationMs, outcome = {}) {
            const budget = stepBudget(details && details.step);
            if (durationMs < budget.slowMs) return false;
            const report = Object.freeze({
                ...details,
                ...outcome,
                durationMs,
                thresholdMs: budget.slowMs,
                hardBudgetMs: budget.hardMs,
            });
            dependencies.checkpoint('scheduleCPU-step-slow', report);
            if (typeof dependencies.reportSlowStep !== 'function') return true;
            try {
                dependencies.reportSlowStep(report);
            } catch (error) {
                dependencies.checkpoint('scheduleCPU-step-slow-report-error', {
                    ...details,
                    message: error && error.message || String(error),
                });
            }
            return true;
        }

        function onlineBlocked(online) {
            return online.isOnlineGame && (
                dependencies.isReconnectBlocked() ||
                dependencies.getActionFlightState().inFlight ||
                !online.socket || online.socket.connected === false
            );
        }

        function blockedReason() {
            const online = dependencies.getOnlineState();
            const transportReason = dependencies.policy.blockedReason({
                isReplaying: online.isReplaying,
                isOnlineGame: online.isOnlineGame,
                isRoomHost: online.isRoomHost,
                isReconnecting: online.isOnlineGame ? dependencies.isReconnectBlocked() : false,
                onlineActionInFlight: online.isOnlineGame && dependencies.getActionFlightState().inFlight,
                socketConnected: !online.isOnlineGame || (!!online.socket && online.socket.connected !== false),
                hasGame: true,
                isCpuTurn: true,
            });
            if (transportReason) return transportReason;
            const state = dependencies.getGameState();
            const game = state.game;
            const index = game ? game.currentPlayerIndex : null;
            return dependencies.policy.blockedReason({
                hasGame: !!game,
                hasWinner: !!(game && game.checkWinner && game.checkWinner()),
                isCpuTurn: !!(game && Array.isArray(state.cpuPlayers) && state.cpuPlayers[index]),
            });
        }

        function health() {
            const state = dependencies.getGameState();
            const game = state.game;
            const index = game ? game.currentPlayerIndex : null;
            const scheduler = controller.snapshot();
            return dependencies.policy.buildHealth({
                scheduleToken: scheduler.scheduleToken,
                pendingToken: scheduler.pendingToken,
                scheduledUntil: scheduler.scheduledUntil,
                activeStep: scheduler.activeStep,
                now: dependencies.now(),
                isCpuTurn: !!(game && Array.isArray(state.cpuPlayers) && state.cpuPlayers[index]),
                currentPlayerIndex: index,
                blockedReason: blockedReason(),
            });
        }

        function queueStep(token, delay, run, waitForFrame = false) {
            markScheduled(delay);
            controller.setPendingToken(token);
            let finished = false;
            function finish() {
                if (finished || !controller.isCurrent(token)) return;
                finished = true;
                controller.clearPendingToken();
                refreshLease();
                run();
            }

            // Watch for a paint opportunity during the normal station delay. If the
            // main thread missed every frame, yield past the next paint before rolling.
            let elapsed = false;
            let frameSeen = false;
            const watching = waitForFrame && delay > 0 && dependencies.requestVisibleFrame?.(() => {
                frameSeen = true;
                if (elapsed && !finished && controller.isCurrent(token)) dependencies.setTimeout(finish, 0);
            });
            dependencies.setTimeout(() => {
                if (!controller.isCurrent(token)) return;
                if (!watching || frameSeen) return finish();
                elapsed = true;
                markScheduled(delay);
                // A backgrounded tab may stop delivering frames. Never block the turn.
                dependencies.setTimeout(finish, delay);
            }, delay);
        }

        function shouldRunStep(name) {
            const game = dependencies.getGameState().game;
            return dependencies.policy.shouldRunPhaseStep(name, {
                hasGame: !!game,
                phase: game && game.phase,
                pendingIT: !!(game && game.pendingIT),
                builtThisTurn: !!(game && game.builtThisTurn),
            }, dependencies.gamePhases);
        }

        function schedule(reason = 'scheduleCPU') {
            const online = dependencies.getOnlineState();
            const state = dependencies.getGameState();
            const game = state.game;
            dependencies.checkpoint('scheduleCPU-enter', {
                reason,
                isReplaying: online.isReplaying,
                isOnlineGame: online.isOnlineGame,
                isRoomHost: online.isRoomHost,
            });
            if (online.isReplaying) { dependencies.checkpoint('scheduleCPU-skip-replaying'); return health(); }
            if (online.isOnlineGame && !online.isRoomHost) { dependencies.checkpoint('scheduleCPU-skip-non-host'); return health(); }
            if (onlineBlocked(online)) {
                dependencies.checkpoint('scheduleCPU-skip-online-blocked', {
                    onlineActionInFlight: dependencies.getActionFlightState().inFlight,
                });
                return health();
            }
            if (!game || game.checkWinner()) { dependencies.checkpoint('scheduleCPU-skip-no-game-or-winner'); return health(); }
            const playerIndex = game.currentPlayerIndex;
            if (!state.cpuPlayers[playerIndex]) {
                dependencies.checkpoint('scheduleCPU-skip-human-turn', { currentPlayerIndex: playerIndex });
                dependencies.unlockHumanTurn('scheduleCPU-human-turn-unlock');
                return health();
            }
            const cpu = state.cpuPlayers[playerIndex];
            const token = invalidate();
            let stepIndex = 0;
            let pendingNoProgressRetries = 0;
            const handlers = dependencies.getPhaseHandlers();

            function runNextStep() {
                const currentToken = controller.snapshot().scheduleToken;
                dependencies.checkpoint('scheduleCPU-step-enter', { token, stepIndex, currentToken });
                if (!controller.isCurrent(token)) {
                    dependencies.checkpoint('scheduleCPU-step-stale', { token, currentToken });
                    return;
                }
                if (stepIndex >= handlers.length) {
                    queueStep(token, 500, () => {
                        const latest = dependencies.getGameState().game;
                        if (latest && !latest.checkWinner()) schedule('scheduleCPU');
                    });
                    return;
                }
                const step = handlers[stepIndex++];
                if (!shouldRunStep(step.name)) {
                    const latest = dependencies.getGameState().game;
                    dependencies.checkpoint('scheduleCPU-step-skip-phase', {
                        step: step.name,
                        phase: latest && latest.phase || '',
                        pendingIT: !!(latest && latest.pendingIT),
                    });
                    runNextStep();
                    return;
                }
                const delay = dependencies.policy.stepDelay(step.name, dependencies.getCpuSpeed(), online.isOnlineGame);
                queueStep(token, delay, () => {
                    const stepOnline = dependencies.getOnlineState();
                    if (stepOnline.isReplaying || (stepOnline.isOnlineGame && !stepOnline.isRoomHost) ||
                            onlineBlocked(stepOnline)) return;
                    const stepState = dependencies.getGameState();
                    const stepGame = stepState.game;
                    if (!stepGame || stepGame.checkWinner()) return;
                    if (!stepState.cpuPlayers[stepGame.currentPlayerIndex]) return;
                    const startedAt = dependencies.now();
                    const stepExecutionId = [
                        token,
                        stepIndex - 1,
                        step.name,
                        stepGame.currentPlayerIndex,
                        startedAt,
                    ].join(':');
                    const budget = stepBudget(step.name);
                    const stepDetails = {
                        step: step.name,
                        phase: stepGame.phase || '',
                        difficulty: cpu && cpu.difficulty || '',
                        pendingAction: pendingAction(stepGame),
                        currentPlayerIndex: stepGame.currentPlayerIndex,
                        token,
                        stepExecutionId,
                        startedAt,
                        budgetMs: budget.slowMs,
                        hardBudgetMs: budget.hardMs,
                        leaseMs: budget.leaseMs,
                    };
                    let result;
                    controller.markActive({
                        ...stepDetails,
                        activeUntil: startedAt + budget.leaseMs,
                    });
                    try {
                        dependencies.checkpoint('scheduleCPU-step-run', stepDetails);
                        result = step.run(cpu);
                    } catch (error) {
                        const durationMs = Math.max(0, dependencies.now() - startedAt);
                        if (dependencies.console && typeof dependencies.console.error === 'function') {
                            dependencies.console.error('[cpu] phase step failed:', step.name, error);
                        }
                        dependencies.checkpoint('scheduleCPU-step-error', {
                            ...stepDetails,
                            durationMs,
                            message: error && error.message || String(error),
                        });
                        controller.clearActive(stepExecutionId);
                        reportSlowStep(stepDetails, durationMs, {
                            outcome: 'error',
                            message: error && error.message || String(error),
                        });
                        if (dependencies.getOnlineState().isOnlineGame) return;
                        if (step.name === 'build' && stepGame.phase === dependencies.gamePhases.BUILD && !stepGame.builtThisTurn) {
                            let recovered = false;
                            try {
                                recovered = dependencies.recoverBuildError({
                                    cpu,
                                    error,
                                    game: stepGame,
                                    stepDetails,
                                }) === true;
                            } catch (recoveryError) {
                                dependencies.checkpoint('scheduleCPU-build-error-recovery-error', {
                                    ...stepDetails,
                                    message: recoveryError && recoveryError.message || String(recoveryError),
                                });
                            }
                            dependencies.checkpoint('scheduleCPU-build-error-recovery', {
                                ...stepDetails,
                                recovered,
                            });
                        }
                        return;
                    }
                    controller.clearActive(stepExecutionId);
                    const durationMs = Math.max(0, dependencies.now() - startedAt);
                    dependencies.checkpoint('scheduleCPU-step-result', {
                        ...stepDetails,
                        durationMs,
                        stepResult: result,
                    });
                    reportSlowStep(stepDetails, durationMs, {
                        outcome: result === false ? 'no-progress' : 'completed',
                    });
                    if (result === false) {
                        if (step.name === 'pending' && pendingNoProgressRetries < 1) {
                            pendingNoProgressRetries++;
                            dependencies.checkpoint('scheduleCPU-pending-no-progress-retry', {
                                ...stepDetails,
                                retryCount: pendingNoProgressRetries,
                            });
                            stepIndex--;
                            queueStep(token, 500, runNextStep);
                            return;
                        }
                        if (step.name === 'pending') {
                            dependencies.checkpoint('scheduleCPU-pending-no-progress-exhausted', {
                                ...stepDetails,
                                retryCount: pendingNoProgressRetries,
                            });
                        }
                        return;
                    }
                    if (step.name === 'pending') pendingNoProgressRetries = 0;
                    runNextStep();
                }, !online.isOnlineGame && step.name === 'selectDice');
            }
            runNextStep();
            return health();
        }

        const facade = Object.freeze({
            schedule,
            cancel(reason = 'cpu-turn-scheduler-cancel') { cancel(reason); return health(); },
            getHealth: health,
        });
        return Object.freeze({
            controller, facade, blockedReason, cancel, health, invalidate,
            isStepScheduled, markScheduled, queueStep, refreshLease, schedule,
            reportSlowStep, shouldRunStep,
        });
    }
    return Object.freeze({ createRuntime });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CpuTurnSchedulerRuntime;
if (typeof window !== 'undefined') Object.assign(window, { CpuTurnSchedulerRuntime });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { CpuTurnSchedulerRuntime });
