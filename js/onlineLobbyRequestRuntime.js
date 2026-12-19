'use strict';

const OnlineLobbyRequestRuntime = (() => {
    const LEAVE_ACK_TIMEOUT_MS = 1000;
    const TEXT = Object.freeze({
        NAME_REQUIRED: '名前を入力してください',
        ROOM_ID_INVALID: 'ルームIDは6文字です',
        MODEL_LOADING: '深層学習AIモデルを読み込んでいます。',
        MODEL_FAILED: '深層学習AIモデルを読み込めませんでした。通信状態を確認してもう一度部屋を作成してください。',
        MODEL_FALLBACK: '深層学習AIモデルを読み込めなかったため、CPU（強）で部屋を作成します。',
        REQUEST_TIMEOUT_STATUS: '⚠️ サーバー応答がありません。もう一度お試しください。',
        REQUEST_TIMEOUT_NOTICE: 'サーバー応答がタイムアウトしました。通信状態を確認してもう一度お試しください。',
    });

    function createRuntime(dependencies = {}) {
        const requiredObjects = [
            'controller', 'ids', 'playerSettings', 'setupRuntime',
        ];
        for (const name of requiredObjects) {
            if (!dependencies[name]) {
                throw new TypeError(`online lobby request dependency is required: ${name}`);
            }
        }
        const requiredFunctions = [
            'getSession', 'hasActiveContext', 'confirmLeave', 'leaveWaitingRoom', 'completeLeave',
            'applyButtonView', 'clearTimer', 'createRoom', 'freezeSettings',
            'getCapabilities', 'getClientVersion', 'getModelPortfolio',
            'getSelection', 'initSocket', 'inputValue', 'joinRoom', 'normalizePlayerName', 'setHost',
            'schedulePwaRefresh', 'setPlayerName', 'setStatusText', 'setLobbyStatusText', 'setText',
            'setTimer', 'showNotice', 'warn', 'withCapabilities',
        ];
        for (const name of requiredFunctions) {
            if (typeof dependencies[name] !== 'function') {
                throw new TypeError(`online lobby request effect is required: ${name}`);
            }
        }
        if (!Number.isFinite(dependencies.requestTimeoutMs)) {
            throw new TypeError('online lobby request timeout is required');
        }

        function snapshotPlayerSettings(playerCount = dependencies.setupRuntime.snapshot().selectedCount) {
            const setup = dependencies.setupRuntime.snapshot();
            return dependencies.playerSettings.snapshot(setup.playerSettings, playerCount);
        }

        function hasRlCpu(playerCount = dependencies.setupRuntime.snapshot().selectedCount,
                settings = dependencies.setupRuntime.snapshot().playerSettings) {
            return dependencies.playerSettings.hasRlCpu(settings, playerCount);
        }

        function modelPortfolio() {
            return dependencies.getModelPortfolio();
        }

        function cancelPendingLocalStart() {
            if (typeof dependencies.cancelPendingLocalStart === 'function') {
                dependencies.cancelPendingLocalStart();
            }
        }

        function cancelPendingReconnect() {
            if (typeof dependencies.cancelPendingReconnect === 'function') {
                dependencies.cancelPendingReconnect();
            }
        }

        function canPreloadModels() {
            const portfolio = modelPortfolio();
            return !!portfolio && (typeof portfolio.preloadSelectedModels === 'function' ||
                typeof portfolio.preloadEligibleModels === 'function');
        }

        function freezeRlSettings(playerCount, settings) {
            const frozen = dependencies.freezeSettings(settings, playerCount);
            if (typeof dependencies.setupRuntime.replaceSettings === 'function') {
                dependencies.setupRuntime.replaceSettings(frozen);
            }
            return frozen;
        }

        function modelLoadState(playerCount = dependencies.setupRuntime.snapshot().selectedCount) {
            const usesRl = hasRlCpu(playerCount);
            if (!usesRl) {
                return dependencies.playerSettings.rlModelLoadState({
                    usesRl: false,
                    playerCount,
                });
            }
            const portfolio = modelPortfolio();
            const loaderAvailable = canPreloadModels();
            const settings = freezeRlSettings(
                playerCount,
                snapshotPlayerSettings(playerCount)
            );
            if (loaderAvailable && typeof portfolio.selectedLoadState === 'function') {
                return portfolio.selectedLoadState(playerCount, settings);
            }
            return dependencies.playerSettings.rlModelLoadState({
                usesRl,
                loaderAvailable,
                playerCount,
                eligibleLoadState: loaderAvailable &&
                        typeof portfolio.eligibleLoadState === 'function'
                    ? count => portfolio.eligibleLoadState(count)
                    : null,
            });
        }

        function modelStatusMessage(state) {
            return dependencies.playerSettings.rlModelStatusMessage(state);
        }

        function updateReadinessUi() {
            const state = modelLoadState(dependencies.setupRuntime.snapshot().selectedCount);
            const view = dependencies.playerSettings.createButtonView(
                state,
                dependencies.controller.snapshot().createPending
            );
            dependencies.applyButtonView(dependencies.ids.createButton, view);
            dependencies.setText(dependencies.ids.rlStatus, modelStatusMessage(state));
            return state;
        }

        function renderJoinPending() {
            const view = dependencies.playerSettings.joinButtonView(
                dependencies.controller.snapshot().joinPending
            );
            dependencies.applyButtonView(dependencies.ids.joinButton, view);
        }

        function setJoinPending(pending) {
            dependencies.controller.setJoinPending(pending);
            renderJoinPending();
        }

        function finish(kind = '', { refreshPwa = true } = {}) {
            const transition = dependencies.controller.finish(kind);
            if (!transition.finished) return false;
            if (transition.timer) dependencies.clearTimer(transition.timer);
            updateReadinessUi();
            renderJoinPending();
            if (refreshPwa) dependencies.schedulePwaRefresh();
            return true;
        }

        function begin(kind) {
            const transition = dependencies.controller.begin(kind);
            if (transition.replacedTimer) {
                dependencies.clearTimer(transition.replacedTimer);
            }
            updateReadinessUi();
            renderJoinPending();
            const timer = dependencies.setTimer(() => {
                if (!dependencies.controller.isCurrent(kind, transition.generation)) return;
                finish(kind);
                dependencies.setStatusText(TEXT.REQUEST_TIMEOUT_STATUS);
                dependencies.showNotice(TEXT.REQUEST_TIMEOUT_NOTICE, { announce: false });
            }, dependencies.requestTimeoutMs);
            dependencies.controller.attachTimer(kind, transition.generation, timer);
        }

        function setCreatePending(pending) {
            const state = dependencies.controller.setCreatePending(pending);
            updateReadinessUi();
            if (!state.createPending && !state.joinPending) {
                dependencies.schedulePwaRefresh();
            }
        }

        function preloadForSettings(playerCount, settings) {
            // Received seats are authoritative for this match only. Preserve
            // the creation form and validate the original model IDs and digests.
            if (!hasRlCpu(playerCount, settings)) return null;
            const portfolio = modelPortfolio();
            if (!canPreloadModels()) {
                return Promise.reject(new Error('RL model loader is not available'));
            }
            try {
                return typeof portfolio.preloadSelectedModels === 'function'
                    ? portfolio.preloadSelectedModels(playerCount, settings, { attempts: 3 })
                    : portfolio.preloadEligibleModels(playerCount, { attempts: 3 });
            } catch (error) {
                return Promise.reject(error);
            }
        }

        function preloadForCreate(playerCount,
                settings = dependencies.setupRuntime.snapshot().playerSettings) {
            return preloadForSettings(playerCount, settings);
        }

        function preloadInBackground(reason = 'online-rl-background-preload') {
            const setup = dependencies.setupRuntime.snapshot();
            if (!hasRlCpu(setup.selectedCount, setup.playerSettings) ||
                    !canPreloadModels()) {
                updateReadinessUi();
                return null;
            }
            updateReadinessUi();
            const frozen = freezeRlSettings(setup.selectedCount, setup.playerSettings);
            const portfolio = modelPortfolio();
            const preload = typeof portfolio.preloadSelectedModels === 'function'
                ? portfolio.preloadSelectedModels(setup.selectedCount, frozen, { attempts: 3, retryDelayMs: 0 })
                : portfolio.preloadEligibleModels(setup.selectedCount, { attempts: 3, retryDelayMs: 0 });
            if (preload && typeof preload.then === 'function') {
                preload.then(() => updateReadinessUi()).catch(error => {
                    dependencies.warn(reason, error);
                    updateReadinessUi();
                });
            }
            updateReadinessUi();
            return preload;
        }

        // Use the lobby generation while loading transport, but start the
        // server-response timer only after the actual request is emitted.
        function prepareSocket(kind, resume) {
            if (typeof dependencies.ensureSocketReady !== 'function') return null;
            const ready = dependencies.ensureSocketReady();
            if (!ready || typeof ready.then !== 'function') return null;
            cancelPendingLocalStart();
            const request = dependencies.controller.begin(kind);
            if (request.replacedTimer) dependencies.clearTimer(request.replacedTimer);
            updateReadinessUi();
            renderJoinPending();
            dependencies.setStatusText('オンライン機能を読み込んでいます…');
            Promise.resolve(ready).then(loaded => {
                if (!dependencies.controller.isCurrent(kind, request.generation)) return;
                finish(kind);
                if (loaded) resume();
                else dependencies.initSocket();
            }).catch(error => {
                if (!dependencies.controller.isCurrent(kind, request.generation)) return;
                finish(kind);
                dependencies.warn('online-transport-load', error);
                dependencies.initSocket();
            });
            return true;
        }

        // Unsent model/transport preparation may be superseded. A sent request
        // owns the socket until its response or timeout.
        function entryBlocked() {
            if (dependencies.controller.snapshot().timerAttached) return true;
            const session = dependencies.getSession();
            // Loading Socket.IO sets the reconnect flag before any identity is restored.
            const preparing = session.isReconnectingOnline && dependencies.isReconnectTransportPending?.();
            return dependencies.hasActiveContext(preparing ? { ...session, isReconnectingOnline: false } : session);
        }

        function emitCreate(name, playerCount = dependencies.setupRuntime.snapshot().selectedCount,
                settings = dependencies.setupRuntime.snapshot().playerSettings) {
            if (entryBlocked()) return false;
            cancelPendingReconnect();
            const preparing = prepareSocket('create', () => emitCreate(name, playerCount, settings));
            if (preparing !== null) return preparing;
            dependencies.setPlayerName(name);
            const setup = dependencies.setupRuntime.setCpuSpeed(
                parseInt(dependencies.inputValue(dependencies.ids.cpuSpeed))
            );
            if (!dependencies.initSocket()) return false;
            cancelPendingLocalStart();
            begin('create');
            dependencies.setHost(true);
            const selection = dependencies.getSelection();
            const payload = {
                playerName: name,
                playerCount,
                playerSettings: dependencies.freezeSettings(settings, playerCount),
                cpuSpeed: setup.cpuSpeed,
                enabledCards: [...selection.enabledCards],
                enabledLandmarks: [...selection.enabledLandmarks],
                marketRule: selection.marketRule,
                marketRuleVersion: 1,
                clientVersion: dependencies.getClientVersion(),
                hostlessRestoreVersion: dependencies.hostlessRestoreVersion,
            };
            dependencies.createRoom(dependencies.withCapabilities(
                payload,
                dependencies.getCapabilities()
            ));
            return true;
        }

        function emitCreateWithSafeFallback(name, playerCount, settings, error) {
            if (entryBlocked()) return false;
            const portfolio = modelPortfolio();
            if (!portfolio || typeof portfolio.safeFallbackSettings !== 'function') return false;
            const fallback = portfolio.safeFallbackSettings(settings, playerCount, 'strong');
            if (!fallback.replaced.length) return false;
            if (typeof dependencies.setupRuntime.replaceSettings === 'function') {
                dependencies.setupRuntime.replaceSettings(fallback.settings);
            }
            dependencies.warn('online-rl-safe-fallback', error, true);
            dependencies.showNotice(TEXT.MODEL_FALLBACK);
            return emitCreate(name, playerCount, fallback.settings);
        }

        function reportInputError(id, message) {
            if (!dependencies.showInputError?.(id, message)) dependencies.showNotice(message);
        }

        function showCreate() {
            if (entryBlocked() || dependencies.controller.snapshot().createPending) return false;
            const name = dependencies.normalizePlayerName(dependencies.inputValue(dependencies.ids.playerName));
            if (!name) {
                reportInputError(dependencies.ids.playerName, TEXT.NAME_REQUIRED);
                return false;
            }
            cancelPendingReconnect();
            const setup = dependencies.setupRuntime.snapshot();
            const playerCount = setup.selectedCount;
            const settings = freezeRlSettings(playerCount, dependencies.playerSettings.snapshot(
                setup.playerSettings,
                playerCount
            ));
            const state = updateReadinessUi();
            if (state.status === 'loading') {
                dependencies.showNotice(TEXT.MODEL_LOADING);
                return false;
            }
            const preload = preloadForCreate(playerCount, settings);
            if (preload && typeof preload.then === 'function') {
                cancelPendingLocalStart();
                // Model loading owns the same generation as lobby requests, without
                // starting the server-response timer before anything is emitted.
                const request = dependencies.controller.begin('create');
                if (request.replacedTimer) dependencies.clearTimer(request.replacedTimer);
                updateReadinessUi();
                renderJoinPending();
                dependencies.applyButtonView(dependencies.ids.createButton, {
                    disabled: true,
                    textContent: 'モデル読み込み中',
                });
                dependencies.showNotice(TEXT.MODEL_LOADING);
                preload.then(() => {
                    if (!dependencies.controller.isCurrent('create', request.generation)) return;
                    setCreatePending(false);
                    updateReadinessUi();
                    emitCreate(name, playerCount, settings);
                }).catch(error => {
                    if (!dependencies.controller.isCurrent('create', request.generation)) return;
                    setCreatePending(false);
                    if (!emitCreateWithSafeFallback(name, playerCount, settings, error)) {
                        dependencies.warn('online-rl-create-preload', error, true);
                        updateReadinessUi();
                        dependencies.showNotice(TEXT.MODEL_FAILED);
                    }
                });
                return true;
            }
            return emitCreate(name, playerCount, settings);
        }

        function join() {
            if (entryBlocked() || dependencies.controller.snapshot().joinPending) return false;
            const name = dependencies.normalizePlayerName(dependencies.inputValue(dependencies.ids.playerName));
            const roomId = dependencies.inputValue(dependencies.ids.roomId)
                .trim()
                .toUpperCase();
            if (!name) {
                reportInputError(dependencies.ids.playerName, TEXT.NAME_REQUIRED);
                return false;
            }
            if (roomId.length !== 6) {
                reportInputError(dependencies.ids.roomId, TEXT.ROOM_ID_INVALID);
                return false;
            }
            cancelPendingReconnect();
            const preparing = prepareSocket('join', () => join());
            if (preparing !== null) return preparing;
            dependencies.setPlayerName(name);
            dependencies.setHost(false);
            if (!dependencies.initSocket()) return false;
            cancelPendingLocalStart();
            begin('join');
            const payload = {
                roomId,
                playerName: name,
                clientVersion: dependencies.getClientVersion(),
                hostlessRestoreVersion: dependencies.hostlessRestoreVersion,
                marketRuleVersion: 1,
            };
            dependencies.joinRoom(dependencies.withCapabilities(
                payload,
                dependencies.getCapabilities()
            ));
            return true;
        }

        let nextLeaveId = 0;
        const leaveRequests = new WeakMap();
        function leave() {
            const session = dependencies.getSession();
            if (session.isOnlineGame || session.isReconnectingOnline || !session.myRoomId ||
                    !session.socket || session.socket.connected === false) return false;
            const previous = leaveRequests.get(session.socket);
            if (previous?.isCurrentLobby() && previous.pending) return false;
            const roomId = session.myRoomId;
            // Socket.IO may reconnect using the same object with a different id.
            const socketId = session.socket?.id;
            const isCurrentLobby = () => {
                const current = dependencies.getSession();
                return !current.isOnlineGame && !current.isReconnectingOnline &&
                    current.socket?.connected !== false && current.myRoomId === roomId &&
                    current.socket === session.socket && current.socket?.id === socketId &&
                    current.myOriginalPlayerIndex === session.myOriginalPlayerIndex &&
                    current.reconnectToken === session.reconnectToken &&
                    current.gameGeneration === session.gameGeneration;
            };
            return dependencies.confirmLeave(() => {
                if (!isCurrentLobby()) return;
                // Reuse the request ID only when explicitly retrying the same seat.
                const prior = leaveRequests.get(session.socket);
                if (prior?.isCurrentLobby() && prior.pending) return;
                const request = {
                    id: prior?.isCurrentLobby() ? prior.id : ++nextLeaveId,
                    isCurrentLobby,
                    pending: true,
                };
                leaveRequests.set(session.socket, request);
                let finished = false;
                let timer = null;
                const finish = (accepted = false) => {
                    if (finished) return;
                    finished = true;
                    if (timer !== null) dependencies.clearTimer(timer);
                    request.pending = false;
                    if (!isCurrentLobby() || leaveRequests.get(session.socket) !== request) return;
                    if (accepted === true) {
                        leaveRequests.delete(session.socket);
                        dependencies.completeLeave(roomId);
                    } else {
                        dependencies.setLobbyStatusText('退出を確認できませんでした。接続を確認し「待機室から退出」をもう一度押してください。');
                    }
                };
                timer = dependencies.setTimer(finish, LEAVE_ACK_TIMEOUT_MS);
                dependencies.leaveWaitingRoom(roomId, session.socket, finish, request.id);
            });
        }

        return Object.freeze({
            begin,
            canPreloadModels,
            emitCreate,
            emitCreateWithSafeFallback,
            entryBlocked,
            finish,
            hasRlCpu,
            join,
            leave,
            modelLoadState,
            modelStatusMessage,
            preloadForCreate,
            preloadForSettings,
            preloadInBackground,
            renderJoinPending,
            setCreatePending,
            setJoinPending,
            showCreate,
            snapshotPlayerSettings,
            updateReadinessUi,
        });
    }

    return Object.freeze({ TEXT, createRuntime });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OnlineLobbyRequestRuntime;
if (typeof window !== 'undefined') Object.assign(window, { OnlineLobbyRequestRuntime });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { OnlineLobbyRequestRuntime });
