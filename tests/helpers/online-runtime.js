'use strict';

const vm = require('vm');
const { createStorage, loadScripts, loadScript } = require('./test-utils');

function loadOnlineRuntime(options = {}) {
    const { storage, localStorage } = createStorage();
    const elements = {};
    const context = {
        console,
        localStorage,
        window: {},
        document: {
            getElementById(id) {
                if (!elements[id]) elements[id] = { style: {}, textContent: '', innerHTML: '', focus(options) { this.focused = true; this.focusOptions = options; } };
                return elements[id];
            },
        },
    };
    if (options.throwStorageAccess) {
        Object.defineProperty(context, 'localStorage', {
            configurable: true,
            get() { throw new Error('storage blocked'); },
        });
    }
    vm.createContext(context);

    // ゲームロジック本体をロード
    loadScripts(context, ['js/Card.js', 'js/marketSupply.js', 'js/Player.js', 'js/actionContract.js', 'js/gameSchemaNegotiation.js', 'js/gameSnapshot.js', 'js/gameEngineRuntimeAdapter.js', 'js/gameSchemaCodec.js', 'js/gameSchemaWire.js', 'js/recreateRoomPayload.js', 'js/gameSchemaRecreateWire.js', 'js/gameEngine.js', 'js/gameEngineAuthority.js', 'js/gameEngineClientShadow.js', 'js/pendingActionQueue.js', 'js/gameTurnPolicy.js', 'js/gameDicePolicy.js', 'js/gameCardActivationPolicy.js', 'js/gameBuildPolicy.js', 'js/gameCoinTransaction.js', 'js/gamePendingTransition.js', 'js/gamePendingResolutionPolicy.js', 'js/GameManager.js']);

    context.__onlineRuntimeOptions = options;
    loadScript(context, 'js/gameRuntimeState.js');

    // online.js が参照するグローバルをモック
    vm.runInContext(`
        // DOM・通信不要のモック
        game = null;
        const SHOP_STOCK = {};
        cpuPlayers = [];
        let enabledCards = new Set();
        let enabledLandmarks = new Set();
        let marketRule = 'standard';
        function replaceEnabledCardSelection(values) {
            enabledCards = new Set(values);
            return enabledCards;
        }
        function replaceEnabledLandmarkSelection(values) {
            enabledLandmarks = new Set(values);
            return enabledLandmarks;
        }
        function replaceMarketRuleSelection(value) {
            marketRule = value === 'ten-type' ? 'ten-type' : 'standard';
            return marketRule;
        }
        function getEnabledCardSelection() { return new Set(enabledCards); }
        function getEnabledLandmarkSelection() { return new Set(enabledLandmarks); }
        const GameSelectionState = {
            runtime: {
                snapshot() {
                    return {
                        enabledCards: [...enabledCards],
                        enabledLandmarks: [...enabledLandmarks],
                        marketRule,
                    };
                },
            },
        };
        prevCoins = null;
        undoState = null;
        let cpuScheduleInvalidationCount = 0;
        function invalidateCpuScheduleChain() { return ++cpuScheduleInvalidationCount; }
        let statsResetCount = 0;
        let renderCount = 0;
        let scheduleCount = 0;
        let socketHandlers = {};
        let socketEmits = [];
        let socketDisconnected = false;
        let timeoutHandlers = [];
        let clientFlowCheckpoints = [];
        let clientErrorReports = [];
        let confirmRequests = [];
        let pwaRefreshSnapshots = [];
        function setTimeout(handler, ms) {
            timeoutHandlers.push({ handler, ms });
            return timeoutHandlers.length;
        }
        function clearTimeout(id) {
            if (Number.isInteger(id) && timeoutHandlers[id - 1]) timeoutHandlers[id - 1].cleared = true;
        }
        let createdCpuPlayerCalls = [];
        let rlPreloadCalls = [];
        var RLModelPortfolio = {
            preloadEligibleModels(playerCount, options) {
                rlPreloadCalls.push({ playerCount, options });
                return Promise.resolve([]);
            },
            shouldAvoidSynchronousModelLoad() { return true; },
            selectRandomModel() { return { id: 'test-rl-model' }; },
        };
        function createCpuPlayer(difficulty, options = {}) {
            createdCpuPlayerCalls.push({ difficulty, options });
            return new CPU(difficulty, options);
        }
        const CPU = class {
            constructor(difficulty, options = {}) {
                this.difficulty = difficulty;
                this.options = options;
            }
        };
        function render() { renderCount++; }
        function scheduleCPU() { scheduleCount++; }
        function resetFullLog() {}
        function resetStatsRecorded() { statsResetCount++; }
        function restoreUndoSnapshot(state) {
            if (state && state.game) { game = state.game; return; }
            if (!state || !game) return;
            game.players.forEach((player, index) => {
                player.coins = state.playerCoins[index];
                player.cards = (state.playerCardNames[index] || []).map(createCardByName).filter(Boolean);
                player.dormantCards = (state.playerDormantIndices?.[index] || []).map(cardIndex => player.cards[cardIndex]).filter(Boolean);
                player.landmarks = Object.assign({}, player.landmarks, state.playerLandmarks[index]);
                player.itVentureCoins = state.playerItVenture?.[index] || 0;
                player.hasYakusho = state.playerHasYakusho?.[index] !== false;
            });
            assignShopStockSnapshot(SHOP_STOCK, state.shopStock || {});
            game.builtThisTurn = state.builtThisTurn || false;
            game.log = state.log || [];
        }
        function updateResumeButton() {}
        let io;
        if (!__onlineRuntimeOptions.withoutIo) {
            io = () => ({
                on(name, handler) { socketHandlers[name] = handler; },
                emit(name, payload, acknowledge) {
                    socketEmits.push({ name, payload });
                    if (name === 'leaveWaitingRoom' && typeof acknowledge === 'function') acknowledge(true);
                },
                disconnect() { socketDisconnected = true; },
            });
        }
        function markClientFlowCheckpoint(name, details) { clientFlowCheckpoints.push({ name, details }); }
        function reportClientError(payload) { clientErrorReports.push(payload); }
        function refreshPwaUpdateState() {
            pwaRefreshSnapshots.push({
                createPending: window.onlineCreateRoomPending,
                joinPending: window.onlineJoinRoomPending,
            });
        }
        const alert = () => {};
        const showNotice = __onlineRuntimeOptions.onNotice || (() => {});
        function showConfirm(message, onOk, onCancel, options) {
            confirmRequests.push({ message, onOk, onCancel, options });
            return true;
        }
    `, context);

    // client / online storage facade と online.js をロード
    loadScript(context, 'js/clientStorage.js');
    loadScript(context, 'js/onlineStorage.js');
    loadScript(context, 'js/onlineRestoreMetadata.js');
    loadScript(context, 'js/onlinePayload.js');
    loadScript(context, 'js/onlineRestoreQueueState.js');
    loadScript(context, 'js/onlineRestoreLifecycleState.js');
    loadScript(context, 'js/onlineRestoreQueue.js');
    loadScript(context, 'js/onlineReconnectCleanup.js');
    loadScript(context, 'js/onlineReconnectRequest.js');
    loadScript(context, 'js/onlineRestoreAbort.js');
    loadScript(context, 'js/onlineActionTimeout.js');
    loadScript(context, 'js/onlineDecodeFailure.js');
    loadScript(context, 'js/onlineActionApplyFailure.js');
    loadScript(context, 'js/onlineActionGap.js');
    loadScript(context, 'js/onlineActionNoGame.js');
    loadScript(context, 'js/onlineActionCommit.js');
    loadScript(context, 'js/onlineSocketConnect.js');
    loadScript(context, 'js/onlineSocketRegistry.js');
    loadScript(context, 'js/onlineConnectionLifecycleRuntime.js');
    loadScript(context, 'js/onlineSessionNotices.js');
    loadScript(context, 'js/onlineInboundActionRuntime.js');
    loadScript(context, 'js/onlineGameEngineRuntime.js');
    loadScript(context, 'js/onlineLobbyRequestRuntime.js');
    loadScript(context, 'js/onlineGameInitializer.js');
    loadScript(context, 'js/onlineRoomShare.js');
    loadScript(context, 'js/onlineReadiness.js');
    loadScript(context, 'js/roomQrCode.js');
    loadScript(context, 'js/onlineLobbyStartRuntime.js');
    loadScript(context, 'js/onlineLobbySelectionRuntime.js');
    loadScript(context, 'js/onlineSocketDisconnect.js');
    loadScript(context, 'js/onlineHostChanged.js');
    loadScript(context, 'js/onlineEffectAuthority.js');
    loadScript(context, 'js/onlineRejoinPersistence.js');
    loadScript(context, 'js/onlineRejoinPreparationRuntime.js');
    loadScript(context, 'js/onlinePendingOutboundState.js');
    loadScript(context, 'js/onlinePendingResend.js');
    loadScript(context, 'js/onlineRestoreReplay.js');
    loadScript(context, 'js/onlineRestoreActivation.js');
    loadScript(context, 'js/onlineRejoinActivationRuntime.js');
    loadScript(context, 'js/onlineRejoinRuntime.js');
    loadScript(context, 'js/onlinePlayerSettings.js');
    loadScript(context, 'js/onlineLobbyRequestState.js');
    loadScript(context, 'js/onlineHostlessRestoreState.js');
    loadScript(context, 'js/onlineRestoreRank.js');
    loadScript(context, 'js/onlineActionSequence.js');
    loadScript(context, 'js/onlineActionLog.js');
    loadScript(context, 'js/onlineSessionLifecycle.js');
    loadScript(context, 'js/onlineReconnectState.js');
    loadScript(context, 'js/onlineRuntimeFlags.js');
    loadScript(context, 'js/onlineDiagnosticState.js');
    loadScript(context, 'js/onlineRetryPolicy.js');
    loadScript(context, 'js/onlineReconnectRuntime.js');
    loadScript(context, 'js/onlineSchemaTransport.js');
    loadScript(context, 'js/onlineClientEffects.js');
    loadScript(context, 'js/uiPlayerCount.js');
    loadScript(context, 'js/onlineDomEffects.js');
    loadScript(context, 'js/onlineSocketEffects.js');
    loadScript(context, 'js/onlineComposition.js');
    loadScript(context, 'js/uiScreenFocus.js');
    loadScript(context, 'js/onlineRuntimeState.js');
    loadScript(context, 'js/onlineSetupState.js');
    loadScript(context, 'js/gameSetupState.js');
    loadScript(context, 'js/onlineRestoreRequestRuntime.js');
    loadScript(context, 'js/onlineAppErrorRuntime.js');
    loadScript(context, 'js/online.js');

    // テスト用エクスポート
    vm.runInContext(`
        this.GameManager = GameManager;
        this.Player = Player;
        this.CARDS = CARDS;
        this.CARD_IDS = CARD_IDS;
        this.CARD_CATEGORIES = CARD_CATEGORIES;
        this.createCardByName = createCardByName;
        this.GAME_PHASES = GAME_PHASES;
        this.GAME_ACTIONS = GAME_ACTIONS;
        this.GAME_ACTION_REGISTRY = GAME_ACTION_REGISTRY;
        this.LOG_TYPES = LOG_TYPES;
        this.getGame = () => game;
        this.setGame = (g) => { game = g; };
        this.getShopStock = () => SHOP_STOCK;
        this.getCpuPlayers = () => cpuPlayers;
        this.getCreatedCpuPlayerCalls = () => createdCpuPlayerCalls;
        this.getRlPreloadCalls = () => rlPreloadCalls;
        this.setEnabledCards = (s) => { enabledCards = s; };
        this.setEnabledLandmarks = (s) => { enabledLandmarks = s; };
        this.getStatsResetCount = () => statsResetCount;
        this.getRenderCount = () => renderCount;
        this.getScheduleCount = () => scheduleCount;
        this.getSocketHandlers = () => socketHandlers;
        this.getSocketEmits = () => socketEmits;
        this.getOnlineRestoreQueue = () => _readOnlineRestoreEventQueue().slice();
        this.getOnlineRestoreQueueStateSelection = getOnlineRestoreQueueStateSelection;
        this.getOnlineRestoreQueueStoreSelection = getOnlineRestoreQueueStoreSelection;
        this.getOnlineRestoreQueueStoreWriteSelection = getOnlineRestoreQueueStoreWriteSelection;
        this.getOnlineReconnectCleanupEffectSelection = getOnlineReconnectCleanupEffectSelection;
        this.getOnlineReconnectRequestPlanSelection = getOnlineReconnectRequestPlanSelection;
        this.getOnlineReconnectRequestEffectSelection = getOnlineReconnectRequestEffectSelection;
        this.getOnlineRestoreAbortPlanSelection = getOnlineRestoreAbortPlanSelection;
        this.getOnlineRestoreAbortEffectSelection = getOnlineRestoreAbortEffectSelection;
        this.getOnlineRestoreAbortEffectAuthoritySelection = _onlineRestoreAbortEffectAuthoritySelection;
        this.getOnlineActionTimeoutPlanSelection = getOnlineActionTimeoutPlanSelection;
        this.getOnlineActionTimeoutEffectSelection = getOnlineActionTimeoutEffectSelection;
        this.getOnlineActionTimeoutEffectAuthoritySelection = _onlineActionTimeoutEffectAuthoritySelection;
        this.getIncomingGameActionPlanSelection = getIncomingGameActionPlanSelection;
        this.getAcceptedGameActionPlanSelection = getAcceptedGameActionPlanSelection;
        this.getIncomingGameActionDecodeEffectSelection = getIncomingGameActionDecodeEffectSelection;
        this.getAcceptedGameActionDecodeEffectSelection = getAcceptedGameActionDecodeEffectSelection;
        this.getIncomingGameActionApplyEffectSelection = getIncomingGameActionApplyEffectSelection;
        this.getAcceptedGameActionApplyEffectSelection = getAcceptedGameActionApplyEffectSelection;
        this.getIncomingGameActionGapEffectSelection = getIncomingGameActionGapEffectSelection;
        this.getAcceptedGameActionGapEffectSelection = getAcceptedGameActionGapEffectSelection;
        this.getIncomingGameActionNoGameEffectSelection = getIncomingGameActionNoGameEffectSelection;
        this.getAcceptedGameActionNoGameEffectSelection = getAcceptedGameActionNoGameEffectSelection;
        this.getIncomingGameActionCommitEffectSelection = getIncomingGameActionCommitEffectSelection;
        this.getAcceptedGameActionCommitEffectSelection = getAcceptedGameActionCommitEffectSelection;
        this.getOnlineSocketConnectPlanSelection = getOnlineSocketConnectPlanSelection;
        this.getOnlineSocketConnectEffectSelection = getOnlineSocketConnectEffectSelection;
        this.getOnlineSocketDisconnectPlanSelection = getOnlineSocketDisconnectPlanSelection;
        this.getOnlineSocketDisconnectEffectSelection = getOnlineSocketDisconnectEffectSelection;
        this.getOnlineHostChangedPlanSelection = getOnlineHostChangedPlanSelection;
        this.getOnlineHostChangedEffectSelection = getOnlineHostChangedEffectSelection;
        this.getPendingReconciliationPlanSelection = getPendingReconciliationPlanSelection;
        this.getRejoinActionLogPlanSelection = getRejoinActionLogPlanSelection;
        this.getLocalHostRestoreOfferPlanSelection = getLocalHostRestoreOfferPlanSelection;
        this.getOnlineRejoinPersistencePlanSelection = getOnlineRejoinPersistencePlanSelection;
        this.getOnlineRejoinPersistenceEffectSelection = getOnlineRejoinPersistenceEffectSelection;
        this.getOnlinePendingResendPlanSelection = getOnlinePendingResendPlanSelection;
        this.getOnlinePendingResendEffectSelection = getOnlinePendingResendEffectSelection;
        this.getOnlineRestoreReplayPlanSelection = getOnlineRestoreReplayPlanSelection;
        this.getOnlineRestoreReplayEffectSelection = getOnlineRestoreReplayEffectSelection;
        this.getOnlineRestoreActivationPlanSelection = getOnlineRestoreActivationPlanSelection;
        this.getOnlineRestoreActivationEffectSelection = getOnlineRestoreActivationEffectSelection;
        this.getOnlineGameEngineShadowOutcome = getOnlineGameEngineShadowOutcome;
        this.applyReplayedAction = applyReplayedAction;
        this.activateOnlineReconnectForTest = () =>
            _observeOnlineReconnectEvent(OnlineReconnectState.events.GAME_ACTIVATED);
        this.emitOnlineRejoinRequest = _emitOnlineRejoinRequest;
        this.markOnlineGameFinished = markOnlineGameFinished;
        this.getSocketDisconnected = () => socketDisconnected;
        this.getClientFlowCheckpoints = () => clientFlowCheckpoints;
        this.getClientErrorReports = () => clientErrorReports;
        this.getPwaRefreshSnapshots = () => pwaRefreshSnapshots.slice();
        this.getUndoState = () => undoState;
        this.setUndoState = (value) => { undoState = value; };
        this.getConfirmRequests = () => confirmRequests;
        this.applyAction = applyAction;
        this.APP_ERROR_EVENT = APP_ERROR_EVENT;
        this.getClientVersion = getClientVersion;
        this.buildOnlineRejoinPayload = buildOnlineRejoinPayload;
        this.acceptsNegotiatedGameSchema = acceptsNegotiatedGameSchema;
        this.encodeOnlineRecreateRoomPayload = encodeOnlineRecreateRoomPayload;
        this.renderOnlinePlayerSettings = renderOnlinePlayerSettings;
        this.onChangeOnlinePlayerType = onChangeOnlinePlayerType;
        this.showCreateRoom = showCreateRoom;
        this.setOnlineSelectedCount = (value) => { onlineSetupStateController.setSelectedCount(value); };
        this.setOnlinePlayerSettings = (value) => { onlineSetupStateController.replaceSettings(value); };
        this._saveActionLog = _saveActionLog;
        this._readOnlineActionLog = _readOnlineActionLog;
        this._readOnlineGameStartPayload = _readOnlineGameStartPayload;
        this._readOnlineStateSnapshot = _readOnlineStateSnapshot;
        this._readLocalRestoreBundle = _readLocalRestoreBundle;
        this._isOnlineRestoreBundleIncomplete = _isOnlineRestoreBundleIncomplete;
        this._writeOnlineGameStartPatch = _writeOnlineGameStartPatch;
        this._normalizePendingOutboundAction = _normalizePendingOutboundAction;
        this._readPendingOutboundAction = _readPendingOutboundAction;
        this._readPendingOutboundActionForCurrentSession = _readPendingOutboundActionForCurrentSession;
        this._clearOnlineRestoreBundle = _clearOnlineRestoreBundle;
        this._normalizeOnlineRoomId = _normalizeOnlineRoomId;
        this._isKnownOnlineGameAction = _isKnownOnlineGameAction;
        this._onlineRoomStorageKey = _onlineRoomStorageKey;
        this._onlineRoomStorageKeys = _onlineRoomStorageKeys;
        this._readOnlineRestoreRoomIndex = _readOnlineRestoreRoomIndex;
        this._refreshOnlineRestoreRoomIndex = _refreshOnlineRestoreRoomIndex;
        this._pruneOnlineRestoreRoomIndex = _pruneOnlineRestoreRoomIndex;
        this._buildOnlineRestoreRoomIndexEntry = _buildOnlineRestoreRoomIndexEntry;
        this._writeOnlineSessionStorageJson = _writeOnlineSessionStorageJson;
        this._removeOnlineSessionStorageItem = _removeOnlineSessionStorageItem;
        this._onlineRestoreRank = _onlineRestoreRank;
        this._tryRestoreRoom = _tryRestoreRoom;
        this._canResendPendingOutboundAction = _canResendPendingOutboundAction;
        this._createOnlineClientActionId = _createOnlineClientActionId;
        this._requestHostlessRestore = _requestHostlessRestore;
        this._submitHostlessRestoreCandidate = _submitHostlessRestoreCandidate;
        this._finishRejoinRetryTimeout = _finishRejoinRetryTimeout;
        this._handleOnlineActionTimeout = _handleOnlineActionTimeout;
        this.getTimeoutHandlers = () => timeoutHandlers;
        this.buildOnlineSnapshot = buildOnlineSnapshot;
        this.handleAppError = handleAppError;
        this.resetOnlineState = resetOnlineState;
        this.leaveOnlineLobby = leaveOnlineLobby;
        this.markOnlineGameFinished = markOnlineGameFinished;
        this.sendAction = sendAction;
        this.restoreOnlineSnapshot = restoreOnlineSnapshot;
        this.initOnlineGame = initOnlineGame;
        this.initSocket = initSocket;
        this.joinRoom = joinRoom;
        this.setOnlineState = (v) => {
            if (typeof v.socket !== 'undefined') socket = v.socket;
            if (typeof v.isOnlineGame !== 'undefined') isOnlineGame = v.isOnlineGame;
            if (typeof v.isReplaying !== 'undefined') isReplaying = v.isReplaying;
            if (v.onlineRestoreInProgress === true) _startOnlineRestore();
            if (v.onlineRestoreInProgress === false) _finishOnlineRestore();
            if (v.rejoinRetryExhausted === true) _markOnlineRejoinAttemptExhausted();
            if (typeof v.isReconnectingOnline !== 'undefined') isReconnectingOnline = v.isReconnectingOnline;
            if (typeof v.isRoomHost !== 'undefined') isRoomHost = v.isRoomHost;
            if (typeof v.onlineActionInFlight !== 'undefined') _setOnlineActionInFlight(v.onlineActionInFlight);
            if (typeof v.hostlessRestorePending !== 'undefined') _hostlessRestoreState.setPending(v.hostlessRestorePending);
            if (typeof v.onlineGameSchemaSelection !== 'undefined') onlineSchemaSelectionController.set(v.onlineGameSchemaSelection);
            if (typeof v.myRoomId !== 'undefined') myRoomId = v.myRoomId;
            if (typeof v.myOriginalPlayerIndex !== 'undefined') myOriginalPlayerIndex = v.myOriginalPlayerIndex;
            if (typeof v.myPlayerName !== 'undefined') myPlayerName = v.myPlayerName;
            if (typeof v.reconnectToken !== 'undefined') reconnectToken = v.reconnectToken;
        };
        this.getOnlineLobbyState = () => onlineLobbyRequestController.snapshot();
        this.isOnlineReconnectInputBlocked = isOnlineReconnectInputBlocked;
        this.setOnlineReconnectLegacyFlag = setOnlineReconnectLegacyFlag;
        this.getOnlineState = () => ({ socket, isOnlineGame, isReconnectingOnline, reconnectState: getOnlineReconnectState(), reconnectStateSnapshot: getOnlineReconnectStateSnapshot(), isRoomHost, onlineActionInFlight: getOnlineActionFlightState().inFlight, hostlessRestorePending: _hostlessRestoreState.isPending() });
        this.myPlayerIndex = myPlayerIndex;
    `, context);
    context.elements = elements;

    return context;
}

module.exports = { loadOnlineRuntime };
