/* global cancelPendingLocalGameStart */
// オンライン対戦（タイトル画面設定）
const onlineSetupStateController = OnlineSetupState.createController();
const onlineLobbyRequestController = OnlineLobbyRequestState.createController();
if (typeof window !== 'undefined' && typeof Object.defineProperties === 'function') {
    Object.defineProperties(window, {
        onlineCreateRoomPending: {
            configurable: true,
            get: () => onlineLobbyRequestController.snapshot().createPending,
        },
        onlineJoinRoomPending: {
            configurable: true,
            get: () => onlineLobbyRequestController.snapshot().joinPending,
        },
    });
}
const ONLINE_LOBBY_REQUEST_TIMEOUT_MS = 15000;
const onlineSocketUnavailableReportController = OnlineSocketRegistry.createUnavailableReportController();
const ONLINE_SNAPSHOT_LOG_LIMIT = 30;
const onlineClientEffectResolvers = Object.freeze({
    invalidateCpuSchedule: () => typeof invalidateCpuScheduleChain === 'function' ? invalidateCpuScheduleChain : null,
    notifyLifecycleStart: () => typeof notifyGameLifecycleStart === 'function' ? notifyGameLifecycleStart : null,
    render: () => typeof render === 'function' ? render : null,
    resetUiLocks: () => typeof resetUiLocksForGameReset === 'function' ? resetUiLocksForGameReset : null,
    scheduleCpu: () => typeof scheduleCPU === 'function' ? scheduleCPU : null,
    showNotice: () => typeof showNotice === 'function' ? showNotice : null,
    updateResumeButton: () => typeof updateResumeButton === 'function' ? updateResumeButton : null,
});
const onlineComposition = OnlineComposition.create({
    clientEffectsModule: OnlineClientEffects,
    clientStorageModule: ClientStorage,
    domEffectsModule: OnlineDomEffects,
    gameState: GameRuntimeState.runtime,
    getDocument: () => typeof document !== 'undefined' ? document : null,
    hostlessEvents: OnlinePayload.hostlessRestoreEvents,
    resolveClientEffect: name => {
        const resolveEffect = onlineClientEffectResolvers[name];
        return typeof resolveEffect === 'function' ? resolveEffect() : null;
    },
    sessionState: OnlineRuntimeState.runtime,
    socketEffectsModule: OnlineSocketEffects,
});
const onlineClientEffects = onlineComposition.clientEffects;
const onlineDomEffects = onlineComposition.domEffects;
const onlineSocketEffects = onlineComposition.socketEffects;
const onlineClientStorageFacade = onlineComposition.storage;
const onlineReadinessController = OnlineReadiness.createController({
    ids: OnlineDomEffects.ids,
    setText: (id, value) => onlineDomEffects.setText(id, value),
    setHtml: (id, value) => onlineDomEffects.setHtml(id, value),
});
const onlineLobbySelectionRuntime = OnlineLobbySelectionRuntime.createRuntime({
    getSession: () => onlineSessionSnapshot(),
    getSelection: () => {
        const selection = GameSelectionState.runtime.snapshot();
        return {
            enabledCards: [...selection.enabledCards],
            enabledLandmarks: [...selection.enabledLandmarks],
            marketRule: selection.marketRule,
        };
    },
    setReady: ready => setOnlineLobbyReady(ready),
    showNotice: message => onlineClientEffects.showNotice(message),
    replaceCards: cards => replaceEnabledCardSelection(cards),
    replaceLandmarks: landmarks => replaceEnabledLandmarkSelection(landmarks),
    replaceMarketRule: rule => replaceMarketRuleSelection(rule),
    updateSummary: () => {
        if (typeof updateGameSelectionSummary === 'function') updateGameSelectionSummary();
    },
    manageWaitingRoom: (payload, socket) => onlineSocketEffects.manageWaitingRoom(payload, socket),
    setStatus: message => onlineDomEffects.setStatusText(message),
});

function selectOnlineRoomIdText() {
    return OnlineRoomShare.selectRoomIdText({
        document: typeof document !== 'undefined' ? document : null,
        window: typeof window !== 'undefined' ? window : null,
    });
}

async function copyOnlineRoomId(roomId, invite = false) {
    const session = onlineSessionSnapshot();
    const copy = onlineDomEffects.beginWaitingCopy(roomId);
    if (!copy || session.myRoomId !== roomId || session.isOnlineGame) return;
    const current = () => {
        const latest = onlineSessionSnapshot();
        return copy.isCurrent() && !latest.isOnlineGame && latest.myRoomId === roomId &&
            latest.socket === session.socket && latest.reconnectToken === session.reconnectToken;
    };
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
    if (invite) {
        const link = RoomQrCode.buildJoinUrl(roomId, window.location);
        if (!link) return;
        try {
            await clipboard.writeText(link);
            if (current()) onlineClientEffects.showNotice('招待リンクをコピーしました。');
        } catch (_) {
            if (current()) copy.showLink(link);
        }
        return;
    }
    return OnlineRoomShare.copyRoomId(roomId, {
        writeText: clipboard && typeof clipboard.writeText === 'function'
            ? value => clipboard.writeText(value)
            : null,
        selectText: () => current() && selectOnlineRoomIdText(),
        notify: message => { if (current()) onlineClientEffects.showNotice(message); },
    });
}

function toggleOnlineRoomQr(roomId) {
    return OnlineRoomShare.toggleRoomQr(roomId, {
        document: typeof document !== 'undefined' ? document : null,
        window: typeof window !== 'undefined' ? window : null,
        buildJoinUrl: RoomQrCode.buildJoinUrl,
        buildSvg: RoomQrCode.buildSvg,
    });
}

function checkOnlineReadiness() {
    return onlineReadinessController.check();
}

function leaveOnlineLobby() {
    return getOnlineLobbyRequestRuntime().leave();
}

function completeOnlineLobbyLeave(roomId, message = `ルーム ${roomId} から退出しました。再参加する場合は「参加する」を押してください。`) {
    onlineDomEffects.setInputValue(OnlineDomEffects.ids.roomId, roomId);
    _removeOnlineSessionStorageItem(roomId);
    resetOnlineState();
    onlineDomEffects.setStatusText(message);
    if (typeof switchTab === 'function') switchTab('online');
    if (typeof switchOnlineTab === 'function') switchOnlineTab('join');
    onlineDomEffects.focus(OnlineDomEffects.ids.roomId);
    onlineClientEffects.updateResumeButton();
}

function removeOnlineLobbyPlayer(playerIndex) {
    const target = onlineLobbySelectionRuntime.removalTarget(playerIndex);
    if (!target) return false;
    return showConfirm(`${playerIndex + 1}席目の「${target.name}」を待機室から外しますか？`, () => {
        if (onlineLobbySelectionRuntime.removalTarget(playerIndex) !== target) {
            onlineClientEffects.showNotice('待機室の状態が変わりました。参加者を確認して、もう一度選んでください。');
            return false;
        }
        return onlineSocketEffects.removeWaitingPlayer({
            roomId: target.session.myRoomId,
            playerIndex,
            participantId: target.participantId,
        }, target.session.socket);
    }, undefined, { okLabel: '待機室から外す', intent: 'delete' });
}

function changeOnlineLobbySlots(delta) {
    const session = onlineSessionSnapshot();
    if (session.isOnlineGame || !session.isRoomHost || !session.myRoomId ||
            (delta !== 1 && delta !== -1) || !session.socket) return false;
    return onlineSocketEffects.manageWaitingRoom({
        roomId: session.myRoomId,
        action: 'slots',
        delta,
    }, session.socket);
}

function startOnlineLobbyNow() {
    if (!onlineLobbySelectionRuntime.canStart()) return false;
    const session = onlineSessionSnapshot();
    return showConfirm('空いている参加枠をCPU（普通）にして開始しますか？', () => {
        const latest = onlineSessionSnapshot();
        if (!onlineLobbySelectionRuntime.canStart() || latest.socket !== session.socket ||
            latest.myRoomId !== session.myRoomId) return false;
        return onlineSocketEffects.manageWaitingRoom({ roomId: session.myRoomId, action: 'start' }, session.socket);
    }, undefined, { okLabel: 'CPUを加えて開始', intent: 'start' });
}

function beginOnlineCardSelection() {
    return onlineLobbySelectionRuntime.begin();
}

function saveOnlineCardSelection() {
    return onlineLobbySelectionRuntime.save();
}

function syncOnlineLobbySelection(lobbyState) {
    const reason = OnlineRoomShare.startBlockReason({
        ...lobbyState, myPlayerIndex: onlineSessionSnapshot().myOriginalPlayerIndex,
    });
    return onlineLobbySelectionRuntime.sync(lobbyState, !reason);
}

function setOnlineLobbyReady(ready) {
    const session = onlineSessionSnapshot();
    if (session.isOnlineGame || !session.myRoomId || !session.socket || typeof ready !== 'boolean') {
        return false;
    }
    const sent = onlineSocketEffects.setWaitingReady({ roomId: session.myRoomId, ready }, session.socket);
    if (sent && !ready) onlineLobbySelectionRuntime.invalidateStart();
    return sent;
}

function onlineGameRuntimeSnapshot() {
    return onlineComposition.snapshotGame();
}

function onlineSessionSnapshot() {
    return onlineComposition.snapshotSession();
}

function createOnlineCpuPlayer(difficulty, options = {}) {
    if (typeof createCpuPlayer === "function") {
        return createCpuPlayer(difficulty, options);
    }
    return new CPU(difficulty, options);
}

function onlineCpuOpponentDifficultiesFromSettings(settings) {
    return OnlinePlayerSettings.opponentDifficulties(settings);
}

function freezeOnlinePlayerSettings(settings, playerCount) {
    const portfolio = typeof RLModelPortfolio !== "undefined" ? RLModelPortfolio : null;
    const frozen = OnlinePlayerSettings.freezeForCreate(settings, playerCount, null);
    if (portfolio && typeof portfolio.assignModelIds === 'function') {
        return portfolio.assignModelIds(frozen, playerCount);
    }
    const selectRlModel = portfolio && typeof portfolio.selectRandomModel === 'function'
        ? count => portfolio.selectRandomModel(count)
        : null;
    return OnlinePlayerSettings.freezeForCreate(frozen, playerCount, selectRlModel);
}

function getClientVersion() {
    return (typeof window !== "undefined" && window.MACHIKORO_CLIENT_VERSION) || "unknown";
}

function onlineRuntimeFlagRoot() {
    return typeof window !== 'undefined' ? window : null;
}

let onlineSchemaTransport = null;

function getOnlineSchemaTransport() {
    if (onlineSchemaTransport) return onlineSchemaTransport;
    onlineSchemaTransport = OnlineSchemaTransport.create({
        runtimeFlags: typeof OnlineRuntimeFlags !== 'undefined' ? OnlineRuntimeFlags : null,
        negotiation: typeof GameSchemaNegotiation !== 'undefined' ? GameSchemaNegotiation : null,
        actionWire: typeof GameSchemaWire !== 'undefined' ? GameSchemaWire : null,
        recreateWire: typeof GameSchemaRecreateWire !== 'undefined' ? GameSchemaRecreateWire : null,
        getFlagRoot: () => typeof window !== 'undefined' ? window : null,
        getSelection: () => onlineSchemaSelectionController.get(),
    });
    return onlineSchemaTransport;
}

function isGameSchemaNegotiationTransportEnabled() {
    return getOnlineSchemaTransport().isNegotiationEnabled();
}

function isGameSchemaWireTransportEnabled() {
    return getOnlineSchemaTransport().isActionWireEnabled();
}

function isGameSchemaSnapshotWireTransportEnabled() {
    return getOnlineSchemaTransport().isSnapshotWireEnabled();
}

function isGameSchemaRecreateWireTransportEnabled() {
    return getOnlineSchemaTransport().isRecreateWireEnabled();
}

function getGameSchemaCapabilitiesForTransport() {
    return getOnlineSchemaTransport().capabilities();
}

function acceptsNegotiatedGameSchema(selection) {
    return getOnlineSchemaTransport().acceptsSelection(selection);
}

function encodeOnlineGameSchemaAction(payload) {
    return getOnlineSchemaTransport().encodeAction(payload);
}

function decodeOnlineGameSchemaAction(payload) {
    return getOnlineSchemaTransport().decodeAction(payload);
}

function decodeOnlineGameSchemaSnapshotPayload(payload) {
    return getOnlineSchemaTransport().decodeSnapshot(payload);
}

function encodeOnlineRecreateRoomPayload(payload) {
    return getOnlineSchemaTransport().encodeRecreate(payload);
}

function buildOnlineRejoinPayload(session) {
    return OnlinePayload.buildRejoin(session, getClientVersion(), getGameSchemaCapabilitiesForTransport());
}

function changeOnlineCount(delta) {
    const state = onlineSetupStateController.changeCount(delta);
    UiPlayerCount.applyView(
        onlineDomEffects.element(OnlineDomEffects.ids.playerCount),
        UiPlayerCount.buildView(state.selectedCount)
    );
    UiPlayerCount.applyView(
        onlineDomEffects.element(OnlineDomEffects.ids.setupCountSummary),
        UiPlayerCount.buildView(state.selectedCount)
    );
    renderOnlinePlayerSettings();
    preloadOnlineRlModelsInBackground('online-player-count-preload');
}

function getOnlineRlCpuSettingNote(playerCount) {
    return OnlinePlayerSettings.rlSettingNote(playerCount);
}

function renderOnlinePlayerSettings() {
    return OnlinePlayerSettings.renderSettings({
        getState: () => onlineSetupStateController.snapshot(),
        replaceSettings: settings => onlineSetupStateController.replaceSettings(settings),
        setHtml: html => onlineDomEffects.setHtml(OnlineDomEffects.ids.playerSettings, html),
        getEligibleModels: count => onlineEligibleRlModels(count),
        normalizeSetupModels: typeof RLModelPortfolio !== 'undefined'
            ? RLModelPortfolio?.normalizeSetupModels : undefined,
        updateReadiness: () => updateOnlineRlModelReadinessUi(),
    });
}

function onlineEligibleRlModels(playerCount) {
    return typeof RLModelPortfolio !== 'undefined' && typeof RLModelPortfolio.eligibleModels === 'function'
        ? RLModelPortfolio.eligibleModels(playerCount)
        : [];
}

function onChangeOnlinePlayerType(index, value) {
    onlineSetupStateController.updateSetting(index, OnlinePlayerSettings.settingForType(value));
    renderOnlinePlayerSettings();
    restoreOnlinePlayerSettingFocus('onlinePlayerType', index);
    updateOnlineRlModelReadinessUi();
    if (value === "rl") preloadOnlineRlModelsInBackground('online-rl-selected-preload');
}

function restoreOnlinePlayerSettingFocus(changeName, index) {
    const root = onlineDomEffects.element(OnlineDomEffects.ids.playerSettings);
    const target = root && typeof root.querySelector === 'function'
        ? root.querySelector(`[data-ui-change="${changeName}"][data-player-index="${index}"]`)
        : null;
    if (!target || typeof target.focus !== 'function') return false;
    try {
        target.focus({ preventScroll: true });
        return true;
    } catch (_) {
        return false;
    }
}

function onChangeOnlineRlModel(index, value) {
    const state = onlineSetupStateController.snapshot();
    if (!OnlinePlayerSettings.canReplaceRlModel(state.playerSettings, index)) return false;
    const selected = value === 'auto' ? null : typeof RLModelPortfolio !== 'undefined' &&
        typeof RLModelPortfolio.modelById === 'function'
        ? RLModelPortfolio.modelById(value, state.selectedCount)
        : null;
    const settings = OnlinePlayerSettings.replaceRlModel(
        state.playerSettings,
        index,
        value,
        selected
    );
    if (!settings) return false;
    onlineSetupStateController.replaceSettings(
        freezeOnlinePlayerSettings(settings, state.selectedCount)
    );
    renderOnlinePlayerSettings();
    restoreOnlinePlayerSettingFocus('onlineRlModel', index);
    preloadOnlineRlModelsInBackground('online-rl-model-selected-preload');
    return true;
}

// オンライン対戦（セッション状態）は OnlineRuntimeState が所有する。

function setOnlineReconnectLegacyFlag(value) {
    return onlineComposition.sessionState.setReconnecting(value).isReconnectingOnline;
}
const onlineSchemaSelectionController = OnlineSchemaTransport.createSelectionController();
const _hostlessRestoreState = OnlineHostlessRestoreState.createController();
const _onlineRestoreEventQueueStore = OnlineRestoreQueueState.createStore([]);
const _onlineRestoreQueueDiagnosticKeys = typeof OnlineRestoreQueueState !== 'undefined' &&
    OnlineRestoreQueueState.diagnosticKeys
    ? OnlineRestoreQueueState.diagnosticKeys
    : Object.freeze({
        STORE_READ: 'store-read',
        STORE_WRITE: 'store-write',
        STATE: 'state',
        EFFECT: 'effect',
        PLAN: 'plan',
    });
const _initialOnlineRestoreQueueDiagnosticSelection = () => Object.freeze({
    source: 'none',
    matched: true,
    fallbackReason: '',
});
const _onlineRestoreQueueDiagnostics = typeof OnlineRestoreQueueState !== 'undefined' &&
    typeof OnlineRestoreQueueState.createDiagnosticController === 'function'
    ? OnlineRestoreQueueState.createDiagnosticController({
        [_onlineRestoreQueueDiagnosticKeys.STORE_READ]: _initialOnlineRestoreQueueDiagnosticSelection(),
        [_onlineRestoreQueueDiagnosticKeys.STORE_WRITE]: _initialOnlineRestoreQueueDiagnosticSelection(),
        [_onlineRestoreQueueDiagnosticKeys.STATE]: _initialOnlineRestoreQueueDiagnosticSelection(),
        [_onlineRestoreQueueDiagnosticKeys.EFFECT]: null,
        [_onlineRestoreQueueDiagnosticKeys.PLAN]: _initialOnlineRestoreQueueDiagnosticSelection(),
    })
    : (() => {
        const state = Object.create(null);
        return Object.freeze({
            read: key => Object.prototype.hasOwnProperty.call(state, key) ? state[key] : null,
            write(key, value) { state[key] = value; return value; },
        });
    })();
const _onlineDiagnosticController = OnlineDiagnosticState.createOnlineDiagnosticController();
const _onlineDiagnosticSelections = _onlineDiagnosticController.projection;
const _onlineActionSequenceController = OnlineActionSequence.createController();
const _onlineRestoreLifecycleController = OnlineRestoreLifecycleState.createController();

function _incrementOnlineRestoreGeneration() {
    return _onlineRestoreLifecycleController.incrementGeneration().generation;
}

function _startOnlineRestore() {
    _onlineRestoreLifecycleController.startRestore();
}

function _finishOnlineRestore() {
    _onlineRestoreLifecycleController.finishRestore();
}

function _quarantineOnlineRestore() {
    _onlineRestoreLifecycleController.quarantine();
}

function _clearOnlineRestoreQuarantine() {
    _onlineRestoreLifecycleController.clearQuarantine();
}

function _startOnlineRestoreFlush() {
    _onlineRestoreLifecycleController.startFlush();
}

function _finishOnlineRestoreFlush() {
    _onlineRestoreLifecycleController.finishFlush();
}

const _pendingOutboundState = OnlinePendingOutboundState.createController({
    normalizeRoomId: roomId => _normalizeOnlineRoomId(roomId),
});
const APP_ERROR_EVENT = 'appError';
const ONLINE_ACTION_LOG_LIMIT = 200;
const ONLINE_ACTION_ACK_TIMEOUT_MS = OnlineRetryPolicy.defaults.actionAckTimeoutMs;
const ONLINE_RESTORE_EVENT_QUEUE_LIMIT = 256;
const ONLINE_RESTORE_SCHEMA_VERSION = 2;
const ONLINE_SESSION_STORAGE_KEY = 'onlineSession';
const ONLINE_STORAGE_KEYS = Object.freeze({
    gameStart: 'onlineGameStart',
    actionLog: 'onlineActionLog',
    stateSnapshot: 'onlineStateSnapshot',
    restoreAudit: 'onlineRestoreAudit',
    pendingAction: 'onlinePendingAction',
    restoreBundleStatus: 'onlineRestoreBundleStatus',
});
const ONLINE_RESTORE_ROOM_INDEX_KEY = 'onlineRestoreRoomIndex';
const ONLINE_RESTORE_ROOM_INDEX_SCHEMA_VERSION = 1;

const ONLINE_ROOM_STORAGE_KEY_SEPARATOR = ':room:';
const _onlineReconnectRuntime = OnlineReconnectRuntime.create({
    statePolicy: OnlineReconnectState,
    retryPolicy: OnlineRetryPolicy,
    setTimer: typeof setTimeout === 'function' ? setTimeout : null,
    clearTimer: typeof clearTimeout === 'function' ? clearTimeout : null,
    now: () => Date.now(),
    getLegacyReconnecting: () => onlineSessionSnapshot().isReconnectingOnline,
    setLegacyReconnecting: value => setOnlineReconnectLegacyFlag(value),
    getObservationFlags: () => _onlineReconnectObservationFlags(),
    getStatusText: () => onlineDomEffects.statusText(),
    setStatusText: message => onlineDomEffects.setStatusText(message),
});
const _onlineRejoinAttemptController = _onlineReconnectRuntime.attempts;
const _onlineRejoinTimerController = _onlineReconnectRuntime.timer;
const _onlineReconnectCompletionController = _onlineReconnectRuntime.completion;
const _onlineActionFlightController = OnlineRetryPolicy.createActionFlightController({
    setTimer: typeof setTimeout === 'function' ? setTimeout : null,
    clearTimer: typeof clearTimeout === 'function' ? clearTimeout : null,
    now: () => Date.now(),
});
function getOnlineActionFlightState() {
    return Object.freeze({
        ..._onlineActionFlightController.snapshot(),
        hasPendingOutboundAction: !!_readPendingOutboundActionForCurrentSession(),
    });
}

function _markOnlineRejoinAttemptExhausted() {
    return _onlineRejoinAttemptController.markExhausted();
}

function _resetOnlineRejoinAttempt() {
    return _onlineRejoinAttemptController.reset();
}

function _onlineReconnectObservationFlags() {
    const session = onlineSessionSnapshot();
    const connected = !!session.socket && session.socket.connected !== false;
    return {
        replaying: session.isReplaying,
        restoring: _onlineRestoreLifecycleController.isInProgress(),
        rejoining: session.isReconnectingOnline && connected,
        connecting: session.isReconnectingOnline && !connected,
        active: session.isOnlineGame,
    };
}

function _observeOnlineReconnectEvent(event) {
    return _onlineReconnectRuntime.observe(event, {
        effectAuthorityEnabled: isOnlineReconnectEffectAuthorityEnabled(),
    });
}

const {
    isOnlineReconnectEventAuthorityEnabled,
    isOnlineReconnectEffectAuthorityEnabled,
    isOnlineReconnectStatusEffectAuthorityEnabled,
    isOnlineReconnectTimerAuthorityEnabled,
    isOnlineReconnectCallbackAuthorityEnabled,
    isOnlineReconnectQueuePlanAuthorityEnabled,
    isOnlineReconnectQueueEffectAuthorityEnabled,
    isOnlineRestoreQueueStateAuthorityEnabled,
    isOnlineRestoreQueueStoreReadAuthorityEnabled,
    isOnlineRestoreQueueStoreWriteAuthorityEnabled,
    isOnlineReconnectCleanupAuthorityEnabled,
    isOnlineReconnectCleanupEffectAuthorityEnabled,
    isOnlineReconnectRequestPlanAuthorityEnabled,
    isOnlineReconnectRequestEffectAuthorityEnabled,
    isOnlineRestoreAbortPlanAuthorityEnabled,
    isOnlineRestoreAbortEffectAuthorityEnabled,
    isOnlineActionTimeoutPlanAuthorityEnabled,
    isOnlineActionTimeoutEffectAuthorityEnabled,
    isIncomingGameActionPlanAuthorityEnabled,
    isAcceptedGameActionPlanAuthorityEnabled,
    isIncomingGameActionDecodeEffectAuthorityEnabled,
    isAcceptedGameActionDecodeEffectAuthorityEnabled,
    isIncomingGameActionApplyEffectAuthorityEnabled,
    isAcceptedGameActionApplyEffectAuthorityEnabled,
    isIncomingGameActionGapEffectAuthorityEnabled,
    isAcceptedGameActionGapEffectAuthorityEnabled,
    isIncomingGameActionNoGameEffectAuthorityEnabled,
    isAcceptedGameActionNoGameEffectAuthorityEnabled,
    isIncomingGameActionCommitEffectAuthorityEnabled,
    isAcceptedGameActionCommitEffectAuthorityEnabled,
    isOnlineSocketConnectPlanAuthorityEnabled,
    isOnlineSocketConnectEffectAuthorityEnabled,
    isOnlineSocketDisconnectPlanAuthorityEnabled,
    isOnlineSocketDisconnectEffectAuthorityEnabled,
    isOnlineHostChangedPlanAuthorityEnabled,
    isOnlineHostChangedEffectAuthorityEnabled,
    isPendingReconciliationPlanAuthorityEnabled,
    isRejoinActionLogPlanAuthorityEnabled,
    isLocalHostRestoreOfferPlanAuthorityEnabled,
    isOnlineRejoinPersistencePlanAuthorityEnabled,
    isOnlineRejoinPersistenceEffectAuthorityEnabled,
    isOnlinePendingResendPlanAuthorityEnabled,
    isOnlinePendingResendEffectAuthorityEnabled,
    isOnlineRestoreReplayPlanAuthorityEnabled,
    isOnlineRestoreReplayEffectAuthorityEnabled,
    isOnlineRestoreActivationPlanAuthorityEnabled,
    isOnlineRestoreActivationEffectAuthorityEnabled,
    isOnlineGameEngineShadowEnabled,
    isOnlineGameEngineAuthorityEnabled,
} = OnlineRuntimeFlags.createNamedReaders(onlineRuntimeFlagRoot, [
    'isOnlineReconnectEventAuthorityEnabled',
    'isOnlineReconnectEffectAuthorityEnabled',
    'isOnlineReconnectStatusEffectAuthorityEnabled',
    'isOnlineReconnectTimerAuthorityEnabled',
    'isOnlineReconnectCallbackAuthorityEnabled',
    'isOnlineReconnectQueuePlanAuthorityEnabled',
    'isOnlineReconnectQueueEffectAuthorityEnabled',
    'isOnlineRestoreQueueStateAuthorityEnabled',
    'isOnlineRestoreQueueStoreReadAuthorityEnabled',
    'isOnlineRestoreQueueStoreWriteAuthorityEnabled',
    'isOnlineReconnectCleanupAuthorityEnabled',
    'isOnlineReconnectCleanupEffectAuthorityEnabled',
    'isOnlineReconnectRequestPlanAuthorityEnabled',
    'isOnlineReconnectRequestEffectAuthorityEnabled',
    'isOnlineRestoreAbortPlanAuthorityEnabled',
    'isOnlineRestoreAbortEffectAuthorityEnabled',
    'isOnlineActionTimeoutPlanAuthorityEnabled',
    'isOnlineActionTimeoutEffectAuthorityEnabled',
    'isIncomingGameActionPlanAuthorityEnabled',
    'isAcceptedGameActionPlanAuthorityEnabled',
    'isIncomingGameActionDecodeEffectAuthorityEnabled',
    'isAcceptedGameActionDecodeEffectAuthorityEnabled',
    'isIncomingGameActionApplyEffectAuthorityEnabled',
    'isAcceptedGameActionApplyEffectAuthorityEnabled',
    'isIncomingGameActionGapEffectAuthorityEnabled',
    'isAcceptedGameActionGapEffectAuthorityEnabled',
    'isIncomingGameActionNoGameEffectAuthorityEnabled',
    'isAcceptedGameActionNoGameEffectAuthorityEnabled',
    'isIncomingGameActionCommitEffectAuthorityEnabled',
    'isAcceptedGameActionCommitEffectAuthorityEnabled',
    'isOnlineSocketConnectPlanAuthorityEnabled',
    'isOnlineSocketConnectEffectAuthorityEnabled',
    'isOnlineSocketDisconnectPlanAuthorityEnabled',
    'isOnlineSocketDisconnectEffectAuthorityEnabled',
    'isOnlineHostChangedPlanAuthorityEnabled',
    'isOnlineHostChangedEffectAuthorityEnabled',
    'isPendingReconciliationPlanAuthorityEnabled',
    'isRejoinActionLogPlanAuthorityEnabled',
    'isLocalHostRestoreOfferPlanAuthorityEnabled',
    'isOnlineRejoinPersistencePlanAuthorityEnabled',
    'isOnlineRejoinPersistenceEffectAuthorityEnabled',
    'isOnlinePendingResendPlanAuthorityEnabled',
    'isOnlinePendingResendEffectAuthorityEnabled',
    'isOnlineRestoreReplayPlanAuthorityEnabled',
    'isOnlineRestoreReplayEffectAuthorityEnabled',
    'isOnlineRestoreActivationPlanAuthorityEnabled',
    'isOnlineRestoreActivationEffectAuthorityEnabled',
    'isOnlineGameEngineShadowEnabled',
    'isOnlineGameEngineAuthorityEnabled',
], {
    // Clean event history is the production state authority. Explicit false keeps
    // the legacy boolean projection as an immediate rollback path.
    defaultEnabledNames: [
        'isOnlineReconnectEventAuthorityEnabled',
        'isOnlineReconnectEffectAuthorityEnabled',
    ],
});

function getOnlineGameEngineShadowOutcome() {
    return _onlineDiagnosticSelections.onlineGameEngineShadowOutcome;
}

function getOnlineRestoreQueuePlanSelection() {
    return _onlineRestoreQueueDiagnostics.read(_onlineRestoreQueueDiagnosticKeys.PLAN);
}

function getOnlineRestoreQueueEffectSelection() {
    return _onlineRestoreQueueDiagnostics.read(_onlineRestoreQueueDiagnosticKeys.EFFECT);
}

function getOnlineRestoreQueueStateSelection() {
    return _onlineRestoreQueueDiagnostics.read(_onlineRestoreQueueDiagnosticKeys.STATE);
}

function getOnlineRestoreQueueStoreSelection() {
    return _onlineRestoreQueueDiagnostics.read(_onlineRestoreQueueDiagnosticKeys.STORE_READ);
}

function getOnlineRestoreQueueStoreWriteSelection() {
    return _onlineRestoreQueueDiagnostics.read(_onlineRestoreQueueDiagnosticKeys.STORE_WRITE);
}

function getOnlineReconnectCleanupEffectSelection() {
    return _onlineDiagnosticSelections.onlineReconnectCleanupEffectSelection;
}

function getOnlineReconnectRequestPlanSelection() {
    return _onlineDiagnosticSelections.onlineReconnectRequestPlanSelection;
}

function getOnlineReconnectRequestEffectSelection() {
    return _onlineDiagnosticSelections.onlineReconnectRequestEffectSelection;
}

function getOnlineRestoreAbortPlanSelection() {
    return _onlineDiagnosticSelections.onlineRestoreAbortPlanSelection;
}

function getOnlineRestoreAbortEffectSelection() {
    return _onlineDiagnosticSelections.onlineRestoreAbortEffectSelection;
}

function getOnlineActionTimeoutPlanSelection() {
    return _onlineDiagnosticSelections.onlineActionTimeoutPlanSelection;
}

function getOnlineActionTimeoutEffectSelection() {
    return _onlineDiagnosticSelections.onlineActionTimeoutEffectSelection;
}

function getIncomingGameActionPlanSelection() {
    return _onlineDiagnosticSelections.incomingGameActionPlanSelection;
}

function getAcceptedGameActionPlanSelection() {
    return _onlineDiagnosticSelections.acceptedGameActionPlanSelection;
}

function getIncomingGameActionDecodeEffectSelection() {
    return _onlineDiagnosticSelections.incomingGameActionDecodeEffectSelection;
}

function getAcceptedGameActionDecodeEffectSelection() {
    return _onlineDiagnosticSelections.acceptedGameActionDecodeEffectSelection;
}

function getIncomingGameActionApplyEffectSelection() {
    return _onlineDiagnosticSelections.incomingGameActionApplyEffectSelection;
}

function getAcceptedGameActionApplyEffectSelection() {
    return _onlineDiagnosticSelections.acceptedGameActionApplyEffectSelection;
}

function getIncomingGameActionGapEffectSelection() {
    return _onlineDiagnosticSelections.incomingGameActionGapEffectSelection;
}

function getAcceptedGameActionGapEffectSelection() {
    return _onlineDiagnosticSelections.acceptedGameActionGapEffectSelection;
}

function getIncomingGameActionNoGameEffectSelection() {
    return _onlineDiagnosticSelections.incomingGameActionNoGameEffectSelection;
}

function getAcceptedGameActionNoGameEffectSelection() {
    return _onlineDiagnosticSelections.acceptedGameActionNoGameEffectSelection;
}

function getIncomingGameActionCommitEffectSelection() {
    return _onlineDiagnosticSelections.incomingGameActionCommitEffectSelection;
}

function getAcceptedGameActionCommitEffectSelection() {
    return _onlineDiagnosticSelections.acceptedGameActionCommitEffectSelection;
}

function getOnlineSocketConnectPlanSelection() {
    return _onlineDiagnosticSelections.onlineSocketConnectPlanSelection;
}

function getOnlineSocketConnectEffectSelection() {
    return _onlineDiagnosticSelections.onlineSocketConnectEffectSelection;
}

function getOnlineSocketDisconnectPlanSelection() {
    return _onlineDiagnosticSelections.onlineSocketDisconnectPlanSelection;
}

function getOnlineSocketDisconnectEffectSelection() {
    return _onlineDiagnosticSelections.onlineSocketDisconnectEffectSelection;
}

function getOnlineHostChangedPlanSelection() {
    return _onlineDiagnosticSelections.onlineHostChangedPlanSelection;
}

function getOnlineHostChangedEffectSelection() {
    return _onlineDiagnosticSelections.onlineHostChangedEffectSelection;
}

function getPendingReconciliationPlanSelection() {
    return _onlineDiagnosticSelections.pendingReconciliationPlanSelection;
}

function getRejoinActionLogPlanSelection() {
    return _onlineDiagnosticSelections.rejoinActionLogPlanSelection;
}

function getLocalHostRestoreOfferPlanSelection() {
    return _onlineDiagnosticSelections.localHostRestoreOfferPlanSelection;
}

function getOnlineRejoinPersistencePlanSelection() {
    return _onlineDiagnosticSelections.onlineRejoinPersistencePlanSelection;
}

function getOnlineRejoinPersistenceEffectSelection() {
    return _onlineDiagnosticSelections.onlineRejoinPersistenceEffectSelection;
}

function getOnlinePendingResendPlanSelection() {
    return _onlineDiagnosticSelections.onlinePendingResendPlanSelection;
}

function getOnlinePendingResendEffectSelection() {
    return _onlineDiagnosticSelections.onlinePendingResendEffectSelection;
}

function getOnlineRestoreReplayPlanSelection() {
    return _onlineDiagnosticSelections.onlineRestoreReplayPlanSelection;
}

function getOnlineRestoreReplayEffectSelection() {
    return _onlineDiagnosticSelections.onlineRestoreReplayEffectSelection;
}

function getOnlineRestoreActivationPlanSelection() {
    return _onlineDiagnosticSelections.onlineRestoreActivationPlanSelection;
}

function getOnlineRestoreActivationEffectSelection() {
    return _onlineDiagnosticSelections.onlineRestoreActivationEffectSelection;
}

function _onlineReconnectEffectSelection(legacyValue = onlineSessionSnapshot().isReconnectingOnline) {
    return _onlineReconnectRuntime.effectSelection(
        legacyValue,
        isOnlineReconnectEffectAuthorityEnabled()
    );
}

function _applyOnlineReconnectEffectAuthority(legacyValue = onlineSessionSnapshot().isReconnectingOnline) {
    return _onlineReconnectRuntime.applyEffectAuthority(
        legacyValue,
        isOnlineReconnectEffectAuthorityEnabled()
    );
}

function _applyOnlineReconnectStatusEffectAuthority(event, legacyMessage) {
    return _onlineReconnectRuntime.applyStatus(
        event,
        legacyMessage,
        isOnlineReconnectStatusEffectAuthorityEnabled()
    );
}

function _applyOnlineReconnectLifecycleStatusEffectAuthority(event) {
    return _onlineReconnectRuntime.applyLifecycleStatus(
        event,
        isOnlineReconnectStatusEffectAuthorityEnabled()
    );
}

function _onlineReconnectTimerAuthoritySelection() {
    return _onlineReconnectRuntime.timerSelection(
        isOnlineReconnectEffectAuthorityEnabled(),
        isOnlineReconnectTimerAuthorityEnabled()
    );
}

function _onlineReconnectCallbackAuthoritySelection() {
    return _onlineReconnectRuntime.callbackSelection(
        isOnlineReconnectEffectAuthorityEnabled(),
        isOnlineReconnectTimerAuthorityEnabled(),
        isOnlineReconnectCallbackAuthorityEnabled()
    );
}

function _onlineReconnectCleanupAuthoritySelection(legacyValue = onlineSessionSnapshot().isReconnectingOnline) {
    return _onlineReconnectRuntime.cleanupSelection(
        legacyValue,
        isOnlineReconnectCleanupAuthorityEnabled()
    );
}

function _onlineReconnectCleanupEffectAuthoritySelection(cleanupSelection) {
    const enabled = isOnlineReconnectCleanupEffectAuthorityEnabled();
    const active = enabled && cleanupSelection && cleanupSelection.source === 'event';
    return Object.freeze({
        source: active ? 'event' : (enabled ? 'legacy-fallback' : 'legacy'),
        ready: !!(cleanupSelection && cleanupSelection.ready),
        fallbackReason: cleanupSelection && cleanupSelection.fallbackReason || '',
    });
}

function _onlineReconnectAuthoritySelection() {
    return _onlineReconnectRuntime.authoritySelection(
        isOnlineReconnectEventAuthorityEnabled()
    );
}

function getOnlineReconnectState() {
    return _onlineReconnectRuntime.getState(isOnlineReconnectEventAuthorityEnabled());
}

function getOnlineReconnectStateSnapshot() {
    getOnlineReconnectState();
    const snapshot = _onlineReconnectRuntime.rawSnapshot();
    return Object.freeze({
        ...snapshot,
        authority: _onlineReconnectAuthoritySelection(),
        effectAuthority: _onlineReconnectEffectSelection(onlineSessionSnapshot().isReconnectingOnline),
        timerAuthority: _onlineReconnectTimerAuthoritySelection(),
        rejoinAttempt: _onlineRejoinAttemptController.snapshot(),
        callbackAuthority: _onlineReconnectCallbackAuthoritySelection(),
        cleanupAuthority: _onlineReconnectCleanupAuthoritySelection(onlineSessionSnapshot().isReconnectingOnline),
        cleanupEffectAuthority: getOnlineReconnectCleanupEffectSelection(),
        requestPlanAuthority: getOnlineReconnectRequestPlanSelection(),
        requestEffectAuthority: getOnlineReconnectRequestEffectSelection(),
        restoreAbortPlanAuthority: getOnlineRestoreAbortPlanSelection(),
        restoreAbortEffectAuthority: getOnlineRestoreAbortEffectSelection(),
        actionTimeoutPlanAuthority: getOnlineActionTimeoutPlanSelection(),
        actionTimeoutEffectAuthority: getOnlineActionTimeoutEffectSelection(),
        incomingGameActionPlanAuthority: getIncomingGameActionPlanSelection(),
        acceptedGameActionPlanAuthority: getAcceptedGameActionPlanSelection(),
        incomingGameActionDecodeEffectAuthority: getIncomingGameActionDecodeEffectSelection(),
        acceptedGameActionDecodeEffectAuthority: getAcceptedGameActionDecodeEffectSelection(),
        incomingGameActionApplyEffectAuthority: getIncomingGameActionApplyEffectSelection(),
        acceptedGameActionApplyEffectAuthority: getAcceptedGameActionApplyEffectSelection(),
        incomingGameActionGapEffectAuthority: getIncomingGameActionGapEffectSelection(),
        acceptedGameActionGapEffectAuthority: getAcceptedGameActionGapEffectSelection(),
        incomingGameActionNoGameEffectAuthority: getIncomingGameActionNoGameEffectSelection(),
        acceptedGameActionNoGameEffectAuthority: getAcceptedGameActionNoGameEffectSelection(),
        incomingGameActionCommitEffectAuthority: getIncomingGameActionCommitEffectSelection(),
        acceptedGameActionCommitEffectAuthority: getAcceptedGameActionCommitEffectSelection(),
        socketConnectPlanAuthority: getOnlineSocketConnectPlanSelection(),
        socketConnectEffectAuthority: getOnlineSocketConnectEffectSelection(),
        socketDisconnectPlanAuthority: getOnlineSocketDisconnectPlanSelection(),
        socketDisconnectEffectAuthority: getOnlineSocketDisconnectEffectSelection(),
        hostChangedPlanAuthority: getOnlineHostChangedPlanSelection(),
        hostChangedEffectAuthority: getOnlineHostChangedEffectSelection(),
        rejoinPersistencePlanAuthority: getOnlineRejoinPersistencePlanSelection(),
        rejoinPersistenceEffectAuthority: getOnlineRejoinPersistenceEffectSelection(),
        pendingResendPlanAuthority: getOnlinePendingResendPlanSelection(),
        pendingResendEffectAuthority: getOnlinePendingResendEffectSelection(),
        restoreReplayPlanAuthority: getOnlineRestoreReplayPlanSelection(),
        restoreReplayEffectAuthority: getOnlineRestoreReplayEffectSelection(),
        restoreActivationPlanAuthority: getOnlineRestoreActivationPlanSelection(),
        restoreActivationEffectAuthority: getOnlineRestoreActivationEffectSelection(),
    });
}

function isOnlineReconnectInputBlocked() {
    return _onlineReconnectRuntime.inputBlocked(isOnlineReconnectEventAuthorityEnabled());
}

const onlineUnavailableClientStorage = Object.freeze({
    getItem() { return null; },
    setItem() {},
    removeItem() {},
    key() { return null; },
    length: 0,
});

function getOnlineClientStorage() {
    return onlineClientStorageFacade.storage() || onlineUnavailableClientStorage;
}

const onlineStorage = createOnlineStorageFacade({
    storage: getOnlineClientStorage(),
    getCurrentRoomId: () => onlineSessionSnapshot().myRoomId,
    sessionKey: ONLINE_SESSION_STORAGE_KEY,
    storageKeys: ONLINE_STORAGE_KEYS,
    roomIndexKey: ONLINE_RESTORE_ROOM_INDEX_KEY,
    roomIndexSchemaVersion: ONLINE_RESTORE_ROOM_INDEX_SCHEMA_VERSION,
    roomKeySeparator: ONLINE_ROOM_STORAGE_KEY_SEPARATOR,
});

function _normalizeOnlineRoomId(roomId) {
    return onlineStorage.normalizeRoomId(roomId);
}

function _isKnownOnlineGameAction(action) {
    return globalThis.GameActionContract.isKnownAction(action);
}

function _onlineRoomStorageKey(key, roomId = onlineSessionSnapshot().myRoomId) {
    return onlineStorage.roomStorageKey(key, roomId);
}

function _onlineRoomStorageKeys(key, roomId = onlineSessionSnapshot().myRoomId) {
    return onlineStorage.roomStorageKeys(key, roomId);
}

function _writeOnlineRestoreStorageJson(key, value, roomId = onlineSessionSnapshot().myRoomId) {
    return onlineStorage.writeRestoreStorageJson(key, value, roomId);
}

function _removeOnlineRestoreStorageItem(key, roomId = onlineSessionSnapshot().myRoomId) {
    return onlineStorage.removeRestoreStorageItem(key, roomId);
}

function _writeOnlineSessionStorageJson(value, roomId = onlineSessionSnapshot().myRoomId) {
    return onlineStorage.writeSessionStorageJson(value, roomId);
}

function _removeOnlineSessionStorageItem(roomId = onlineSessionSnapshot().myRoomId) {
    return onlineStorage.removeSessionStorageItem(roomId);
}

function _readOnlineRoomStorageJson(key, fallback = null, roomId = onlineSessionSnapshot().myRoomId) {
    return onlineStorage.readRoomStorageJson(key, fallback, roomId);
}

function _readOnlineRestoreRoomIndex() {
    return onlineStorage.readRestoreRoomIndex();
}

function _buildOnlineRestoreRoomIndexEntry(roomId, now = Date.now()) {
    return onlineStorage.buildRestoreRoomIndexEntry(roomId, now);
}

function _refreshOnlineRestoreRoomIndex(roomId = onlineSessionSnapshot().myRoomId, now = Date.now()) {
    return onlineStorage.refreshRestoreRoomIndex(roomId, now);
}

function _pruneOnlineRestoreRoomIndex() {
    return onlineStorage.pruneRestoreRoomIndex();
}

function clearCurrentOnlineRoomStorage() {
    if (!onlineSessionSnapshot().myRoomId) return;
    _clearOnlineRestoreBundle();
    _removeOnlineSessionStorageItem();
}

function _clearOnlineRestoreBundle() {
    onlineStorage.clearRestoreBundle(_clearPendingOutboundAction);
}

function _isOnlineRestoreBundleIncomplete() {
    return onlineStorage.isRestoreBundleIncomplete();
}

function _clearOnlineRestoreBundleIncomplete() {
    onlineStorage.clearRestoreBundleIncomplete();
}

function _readOnlineStateSnapshot() {
    return _readOnlineRoomStorageJson(ONLINE_STORAGE_KEYS.stateSnapshot, null);
}

function _readOnlineRestoreAudit() {
    return _readOnlineRoomStorageJson(ONLINE_STORAGE_KEYS.restoreAudit, null);
}

function _isOnlineReconnectTimerAuthorityActive() {
    if (!isOnlineReconnectTimerAuthorityEnabled()) return false;
    getOnlineReconnectState();
    return _onlineReconnectTimerAuthoritySelection().source === 'event';
}

function _isOnlineReconnectCallbackAuthorityActive() {
    if (!isOnlineReconnectCallbackAuthorityEnabled()) return false;
    getOnlineReconnectState();
    return _onlineReconnectCallbackAuthoritySelection().source === 'event';
}

function _hasOnlineRejoinTimer() {
    return _onlineRejoinTimerController.hasPending();
}

function _onlineRejoinTimerDeadline() {
    return _onlineRejoinTimerController.getDeadline();
}

function _clearOnlineRejoinTimer() {
    _onlineRejoinTimerController.clear();
}

function _clearRejoinRetry() {
    _resetOnlineRejoinAttempt();
    _clearOnlineRejoinTimer();
}

const _onlineRejoinRequests = _onlineReconnectRuntime.createRequests({
    getSession: onlineSessionSnapshot,
    readSavedSession: () => typeof readOnlineSession === 'function' ? readOnlineSession() : null,
    isPlanEnabled: isOnlineReconnectRequestPlanAuthorityEnabled,
    isEffectEnabled: isOnlineReconnectRequestEffectAuthorityEnabled,
    isCallbackActive: _isOnlineReconnectCallbackAuthorityActive,
    selectExecutor: OnlineEffectAuthority.selectExecutor,
    getExecutor: () => typeof OnlineReconnectRequest === 'undefined' ? null : OnlineReconnectRequest,
    recordDiagnostic: (key, selection) => {
        _onlineDiagnosticSelections[key] = selection;
    },
    emitRejoin: session => onlineSocketEffects.rejoinRoom(buildOnlineRejoinPayload(session)),
    observeReconnect: _observeOnlineReconnectEvent,
    setGameStatusText: message => onlineDomEffects.setGameStatusText(message),
    applyStatus: _applyOnlineReconnectStatusEffectAuthority,
    isHostlessPending: () => _hostlessRestoreState.isPending(),
    requestHostlessRestore: _requestHostlessRestore,
    invalidateCpuSchedule: () => onlineClientEffects.invalidateCpuSchedule(),
    render: () => onlineClientEffects.render(),
});

function _finishRejoinRetryTimeout() {
    return _onlineRejoinRequests.finishTimeout();
}

function _handleOnlineRejoinResponseTimeout() {
    _onlineRejoinRequests.handleResponseTimeout();
}

function _scheduleRejoinRetry() {
    return _onlineRejoinRequests.scheduleRetry();
}

function _emitOnlineRejoinRequest(sessionOverride = null) {
    return _onlineRejoinRequests.request(sessionOverride);
}

function _clearOnlineActionTimeout() {
    _onlineActionFlightController.clear();
}

function _setOnlineActionInFlight(value) {
    _onlineActionFlightController.set(
        value,
        _handleOnlineActionTimeout,
        ONLINE_ACTION_ACK_TIMEOUT_MS
    );
}

function resumeOnlineReconnectAfterPageActivation() {
    const session = onlineSessionSnapshot();
    if (!session.isReconnectingOnline || _onlineRejoinAttemptController.isExhausted()) return false;
    if (!session.socket || session.socket.connected === false) return false;
    if (_hasOnlineRejoinTimer() && _onlineRejoinTimerDeadline() > Date.now()) return false;
    _clearOnlineRejoinTimer();
    return _emitOnlineRejoinRequest();
}

function _legacyOnlineActionTimeoutPlan() {
    const decisions = OnlineRetryPolicy.actionTimeoutDecisions;
    const online = onlineSessionSnapshot().isOnlineGame;
    return Object.freeze({
        decision: !_onlineActionFlightController.isInFlight()
            ? decisions.IGNORE
            : (online ? decisions.REJOIN : decisions.CLEAR_ONLY),
    });
}

function _onlineActionTimeoutPlanSelection() {
    const online = onlineSessionSnapshot().isOnlineGame;
    const legacyPlan = _legacyOnlineActionTimeoutPlan();
    const requested = isOnlineActionTimeoutPlanAuthorityEnabled();
    const stateSelection = OnlineReconnectState.selectAuthorityState(
        _onlineReconnectRuntime.rawSnapshot(),
        { eventAuthorityEnabled: requested }
    );
    const stateReady = stateSelection.source === 'event';
    const selected = OnlineRetryPolicy.selectActionTimeoutPlan(
        _onlineActionFlightController.isInFlight(),
        online,
        legacyPlan,
        { authorityEnabled: requested && stateReady }
    );
    if (!requested || stateReady) return selected;
    return Object.freeze({
        ...selected,
        source: 'legacy-fallback',
        fallbackReason: stateSelection.fallbackReason || 'state-authority-unavailable',
    });
}

function _onlineActionTimeoutEffectAuthoritySelection(planSelection) {
    const enabled = isOnlineActionTimeoutEffectAuthorityEnabled();
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan: planSelection && planSelection.source === 'pure-plan',
        executorAvailable: typeof OnlineActionTimeout !== 'undefined' &&
            typeof OnlineActionTimeout.execute === 'function',
        planFallbackReason: 'action-timeout-plan-not-authoritative',
    });
}

function _runOnlineActionTimeoutEffectsLegacy(plan) {
    const decisions = OnlineRetryPolicy.actionTimeoutDecisions;
    _setOnlineActionInFlight(false);
    if (plan.decision === decisions.CLEAR_ONLY) return false;
    setOnlineReconnectLegacyFlag(true);
    onlineClientEffects.invalidateCpuSchedule();
    onlineDomEffects.setStatusText('⚠️ サーバー応答がタイムアウトしました。状態を再同期しています...');
    return _emitOnlineRejoinRequest();
}

function _runOnlineActionTimeoutEffects(planSelection) {
    const effectSelection = _onlineActionTimeoutEffectAuthoritySelection(planSelection);
    _onlineDiagnosticSelections.onlineActionTimeoutEffectSelection = effectSelection;
    if (effectSelection.source !== 'executor') {
        return _runOnlineActionTimeoutEffectsLegacy(planSelection.plan);
    }
    return OnlineActionTimeout.execute(planSelection.plan, {
        clearActionFlight: () => _setOnlineActionInFlight(false),
        markReconnecting: () => setOnlineReconnectLegacyFlag(true),
        invalidateCpuSchedule: () => { onlineClientEffects.invalidateCpuSchedule(); },
        updateStatus: message => { onlineDomEffects.setStatusText(message); },
        requestRejoin: () => _emitOnlineRejoinRequest(),
    }).result;
}

function _handleOnlineActionTimeout() {
    const planSelection = _onlineActionTimeoutPlanSelection();
    _onlineDiagnosticSelections.onlineActionTimeoutPlanSelection = planSelection;
    if (planSelection.plan.decision === OnlineRetryPolicy.actionTimeoutDecisions.IGNORE) return false;
    return _runOnlineActionTimeoutEffects(planSelection);
}

function _onlineDecodeFailureEffectAuthoritySelection(enabled) {
    const stateSelection = OnlineReconnectState.selectAuthorityState(
        _onlineReconnectRuntime.rawSnapshot(),
        { eventAuthorityEnabled: enabled }
    );
    const stateReady = stateSelection.source === 'event';
    const helperAvailable = typeof OnlineDecodeFailure !== 'undefined' &&
        typeof OnlineDecodeFailure.execute === 'function';
    const useExecutor = enabled && stateReady && helperAvailable;
    return Object.freeze({
        source: useExecutor ? 'executor' : (enabled ? 'legacy-fallback' : 'legacy'),
        fallbackReason: useExecutor || !enabled
            ? ''
            : (!stateReady
                ? (stateSelection.fallbackReason || 'state-authority-unavailable')
                : 'executor-unavailable'),
    });
}

function _runOnlineDecodeFailureEffectsLegacy(plan) {
    if (plan.clearActionFlight) _setOnlineActionInFlight(false);
    setOnlineReconnectLegacyFlag(true);
    if (!_emitOnlineRejoinRequest()) _scheduleRejoinRetry();
    return false;
}

function _runOnlineDecodeFailureEffects(plan, enabled, recordSelection) {
    const selection = _onlineDecodeFailureEffectAuthoritySelection(enabled);
    recordSelection(selection);
    if (selection.source !== 'executor') {
        return _runOnlineDecodeFailureEffectsLegacy(plan);
    }
    return OnlineDecodeFailure.execute(plan, {
        clearActionFlight: () => _setOnlineActionInFlight(false),
        markReconnecting: () => setOnlineReconnectLegacyFlag(true),
        requestRejoin: () => _emitOnlineRejoinRequest(),
        scheduleRetry: () => _scheduleRejoinRetry(),
    }).result;
}

function _onlineActionApplyFailureEffectAuthoritySelection(planSelection, enabled) {
    const decisions = OnlinePayload.incomingGameActionDecisions;
    const authoritativePlan = planSelection && planSelection.source === 'pure-plan' &&
        planSelection.plan && planSelection.plan.decision === decisions.APPLY;
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan,
        executorAvailable: typeof OnlineActionApplyFailure !== 'undefined' &&
            typeof OnlineActionApplyFailure.execute === 'function',
        planFallbackReason: 'game-action-plan-not-authoritative',
    });
}

function _runOnlineActionApplyFailureEffectsLegacy(error) {
    console.error(error);
    setOnlineReconnectLegacyFlag(true);
    onlineClientEffects.invalidateCpuSchedule();
    if (!_onlineRestoreLifecycleController.isFlushing() && !_emitOnlineRejoinRequest()) _scheduleRejoinRetry();
    return false;
}

function _runOnlineActionApplyFailureEffects(error, planSelection, enabled, recordSelection) {
    const selection = _onlineActionApplyFailureEffectAuthoritySelection(planSelection, enabled);
    recordSelection(selection);
    if (selection.source !== 'executor') {
        return _runOnlineActionApplyFailureEffectsLegacy(error);
    }
    return OnlineActionApplyFailure.execute(
        { requestRejoin: !_onlineRestoreLifecycleController.isFlushing() },
        {
            reportError: () => console.error(error),
            markReconnecting: () => setOnlineReconnectLegacyFlag(true),
            invalidateCpuSchedule: () => { onlineClientEffects.invalidateCpuSchedule(); },
            requestRejoin: () => _emitOnlineRejoinRequest(),
            scheduleRetry: () => _scheduleRejoinRetry(),
        }
    ).result;
}

function _onlineActionGapEffectAuthoritySelection(planSelection, enabled) {
    const decisions = OnlinePayload.incomingGameActionDecisions;
    const authoritativePlan = planSelection && planSelection.source === 'pure-plan' &&
        planSelection.plan && planSelection.plan.decision === decisions.GAP;
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan,
        executorAvailable: typeof OnlineActionGap !== 'undefined' &&
            typeof OnlineActionGap.execute === 'function',
        planFallbackReason: 'game-action-gap-plan-not-authoritative',
    });
}

function _runOnlineActionGapEffectsLegacy(statusMessage) {
    setOnlineReconnectLegacyFlag(true);
    onlineClientEffects.invalidateCpuSchedule();
    if (statusMessage !== null) onlineDomEffects.setStatusText(statusMessage);
    if (!_emitOnlineRejoinRequest()) _scheduleRejoinRetry();
    return !_onlineRestoreLifecycleController.isFlushing();
}

function _runOnlineActionGapEffects(statusMessage, planSelection, enabled, recordSelection) {
    const selection = _onlineActionGapEffectAuthoritySelection(planSelection, enabled);
    recordSelection(selection);
    if (selection.source !== 'executor') {
        return _runOnlineActionGapEffectsLegacy(statusMessage);
    }
    return OnlineActionGap.execute(
        {
            result: !_onlineRestoreLifecycleController.isFlushing(),
            statusMessage,
        },
        {
            markReconnecting: () => setOnlineReconnectLegacyFlag(true),
            invalidateCpuSchedule: () => { onlineClientEffects.invalidateCpuSchedule(); },
            updateStatus: message => { onlineDomEffects.setStatusText(message); },
            requestRejoin: () => _emitOnlineRejoinRequest(),
            scheduleRetry: () => _scheduleRejoinRetry(),
        }
    ).result;
}

function _onlineActionNoGameEffectAuthoritySelection(planSelection, enabled) {
    const decisions = OnlinePayload.incomingGameActionDecisions;
    const authoritativePlan = planSelection && planSelection.source === 'pure-plan' &&
        planSelection.plan && planSelection.plan.decision === decisions.NO_GAME;
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan,
        executorAvailable: typeof OnlineActionNoGame !== 'undefined' &&
            typeof OnlineActionNoGame.execute === 'function',
        planFallbackReason: 'game-action-no-game-plan-not-authoritative',
    });
}

function _runOnlineActionNoGameEffectsLegacy(statusMessage, requestRejoin) {
    setOnlineReconnectLegacyFlag(true);
    onlineDomEffects.setStatusText(statusMessage);
    if (requestRejoin) _emitOnlineRejoinRequest();
    return !_onlineRestoreLifecycleController.isFlushing();
}

function _runOnlineActionNoGameEffects(statusMessage, requestRejoin, planSelection, enabled, recordSelection) {
    const selection = _onlineActionNoGameEffectAuthoritySelection(planSelection, enabled);
    recordSelection(selection);
    if (selection.source !== 'executor') {
        return _runOnlineActionNoGameEffectsLegacy(statusMessage, requestRejoin);
    }
    return OnlineActionNoGame.execute(
        {
            requestRejoin,
            result: !_onlineRestoreLifecycleController.isFlushing(),
            statusMessage,
        },
        {
            markReconnecting: () => setOnlineReconnectLegacyFlag(true),
            updateStatus: message => { onlineDomEffects.setStatusText(message); },
            requestRejoin: () => _emitOnlineRejoinRequest(),
        }
    ).result;
}

function _onlineActionCommitEffectAuthoritySelection(planSelection, enabled) {
    const decisions = OnlinePayload.incomingGameActionDecisions;
    const authoritativePlan = planSelection && planSelection.source === 'pure-plan' &&
        planSelection.plan && planSelection.plan.decision === decisions.APPLY;
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan,
        executorAvailable: typeof OnlineActionCommit !== 'undefined' &&
            typeof OnlineActionCommit.execute === 'function',
        planFallbackReason: 'game-action-commit-plan-not-authoritative',
    });
}

function renderCommittedOnlineAction(action) {
    if (typeof playCommittedTurnSound === 'function') playCommittedTurnSound(action);
    onlineClientEffects.render();
}

function _runOnlineActionCommitEffectsLegacy(action, data, seq, logOptions, clearPending) {
    _setLastAppliedOnlineActionSeq(seq);
    _saveActionLog(action, data, logOptions);
    if (clearPending) _clearPendingOutboundAction();
    if (!_onlineRestoreLifecycleController.isFlushing()) {
        renderCommittedOnlineAction(action);
        onlineClientEffects.scheduleCpu();
    }
    return true;
}

function _runOnlineActionCommitEffects(
    action, data, seq, logOptions, alreadyApplied, clearPending, planSelection, enabled, recordSelection
) {
    const selection = _onlineActionCommitEffectAuthoritySelection(planSelection, enabled);
    recordSelection(selection);
    if (selection.source !== 'executor') {
        return _runOnlineActionCommitEffectsLegacy(action, data, seq, logOptions, clearPending);
    }
    return OnlineActionCommit.execute(
        {
            alreadyApplied,
            clearPending,
            render: !_onlineRestoreLifecycleController.isFlushing(),
        },
        {
            setSequence: () => _setLastAppliedOnlineActionSeq(seq),
            saveActionLog: () => _saveActionLog(action, data, logOptions),
            clearPending: () => _clearPendingOutboundAction(),
            render: () => renderCommittedOnlineAction(action),
            scheduleCpu: () => onlineClientEffects.scheduleCpu(),
        }
    ).result;
}

const onlineConnectionLifecycle = OnlineConnectionLifecycleRuntime.createRuntime({
    connectPolicy: OnlineSocketConnect,
    disconnectPolicy: OnlineSocketDisconnect,
    hostPolicy: OnlineHostChanged,
    effectAuthority: OnlineEffectAuthority,
    reconnect: _onlineReconnectRuntime,
    reconnectState: OnlineReconnectState,
    diagnostics: _onlineDiagnosticSelections,
    flags: {
        connectPlan: isOnlineSocketConnectPlanAuthorityEnabled,
        connectEffects: isOnlineSocketConnectEffectAuthorityEnabled,
        disconnectPlan: isOnlineSocketDisconnectPlanAuthorityEnabled,
        disconnectEffects: isOnlineSocketDisconnectEffectAuthorityEnabled,
        hostPlan: isOnlineHostChangedPlanAuthorityEnabled,
        hostEffects: isOnlineHostChangedEffectAuthorityEnabled,
    },
    getSession: onlineSessionSnapshot,
    isRestoring: () => _onlineRestoreLifecycleController.isInProgress(),
    isStatusWaiting: () => onlineDomEffects.isStatusWaiting(),
    clearWaitingStatus: () => onlineDomEffects.setStatusText(''),
    markReconnecting: () => setOnlineReconnectLegacyFlag(true),
    requestRejoin: () => _emitOnlineRejoinRequest(),
    finishLobby: () => finishOnlineLobbyRequest(),
    invalidateRestoreGeneration: () => _incrementOnlineRestoreGeneration(),
    finishRestore: () => _finishOnlineRestore(),
    quarantineRestore: () => _quarantineOnlineRestore(),
    clearRestoreQueue: () => _clearOnlineRestoreEventQueue(),
    clearActionFlight: () => _setOnlineActionInFlight(false),
    observeReconnect: event => _observeOnlineReconnectEvent(event),
    applyReconnectStatus: (event, message) => _applyOnlineReconnectStatusEffectAuthority(event, message),
    setHostState: isHost => onlineComposition.sessionState.setHost(isHost),
    addHostLog: () => {
        const currentGame = onlineGameRuntimeSnapshot().game;
        currentGame && currentGame.addLog(LOG_TYPES.SYSTEM, '👑 あなたがホストになりました');
    },
    render: () => onlineClientEffects.render(),
    scheduleCpu: () => onlineClientEffects.scheduleCpu(),
    invalidateCpuSchedule: () => onlineClientEffects.invalidateCpuSchedule(),
    persistHostState: notice => _persistOnlineHostState(notice),
});

function _runOnlineSocketConnectEffects() {
    return onlineConnectionLifecycle.connect();
}

function _runOnlineSocketDisconnectEffects() {
    onlineLobbySelectionRuntime.invalidateLobby();
    if (onlineDomEffects.canDeclineRematch() || onlineDomEffects.isRematchPending()) {
        onlineDomEffects.setRematchStatusText('接続が切れたため再戦の提案は終了しました。', false);
    }
    return onlineConnectionLifecycle.disconnect();
}

function _runOnlineHostChangedEffects(notice) {
    return onlineConnectionLifecycle.hostChanged(notice);
}

function _onlineRejoinPersistenceEffectAuthoritySelection(planSelection) {
    const enabled = isOnlineRejoinPersistenceEffectAuthorityEnabled();
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan: planSelection && planSelection.source === 'pure-plan',
        executorAvailable: typeof OnlineRejoinPersistence !== 'undefined' &&
            typeof OnlineRejoinPersistence.execute === 'function',
        planFallbackReason: 'rejoin-persistence-plan-not-authoritative',
    });
}

function _onlinePendingResendEffectAuthoritySelection(planSelection) {
    const enabled = isOnlinePendingResendEffectAuthorityEnabled();
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan: planSelection && planSelection.source === 'pure-plan',
        executorAvailable: typeof OnlinePendingResend !== 'undefined' &&
            typeof OnlinePendingResend.execute === 'function',
        planFallbackReason: 'pending-resend-plan-not-authoritative',
    });
}

function _onlineRestoreReplayEffectAuthoritySelection(planSelection) {
    const enabled = isOnlineRestoreReplayEffectAuthorityEnabled();
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan: planSelection && planSelection.source === 'pure-plan',
        executorAvailable: typeof OnlineRestoreReplay !== 'undefined' &&
            typeof OnlineRestoreReplay.execute === 'function',
        planFallbackReason: 'restore-replay-plan-not-authoritative',
    });
}

function _onlineRestoreActivationEffectAuthoritySelection(planSelection) {
    const enabled = isOnlineRestoreActivationEffectAuthorityEnabled();
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan: planSelection && planSelection.source === 'pure-plan',
        executorAvailable: typeof OnlineRestoreActivation !== 'undefined' &&
            typeof OnlineRestoreActivation.execute === 'function',
        planFallbackReason: 'restore-activation-plan-not-authoritative',
    });
}

function markOnlineGameFinished() {
    const plan = OnlineSessionLifecycle.completedPlan();
    OnlineSessionLifecycle.execute(plan, {
        markCompleted() { _onlineReconnectCompletionController.markCompleted(); },
        disconnectSocket() {
            const currentSocket = onlineSessionSnapshot().socket;
            if (currentSocket) currentSocket.disconnect();
            onlineComposition.sessionState.setSocket(null);
        },
        leaveOnlineGame() { onlineComposition.sessionState.setOnline(false); },
        clearReconnectFlag() { setOnlineReconnectLegacyFlag(false); },
        clearActionInFlight() { _setOnlineActionInFlight(false); },
        clearRejoinRetry() { _clearRejoinRetry(); },
        observeCompleted() {
            _observeOnlineReconnectEvent(OnlineReconnectState.events.GAME_COMPLETED);
        },
    });
}

function resetOnlineState({ preservePendingAction = false, refreshPwa = true } = {}) {
    if (typeof cancelPendingOnlineReconnectTransport === 'function') cancelPendingOnlineReconnectTransport();
    onlineLobbySelectionRuntime.reset();
    const session = onlineSessionSnapshot();
    const plan = OnlineSessionLifecycle.resetPlan(session.myRoomId);
    OnlineSessionLifecycle.execute(plan, {
        markNotCompleted() { _onlineReconnectCompletionController.reset(); },
        resetEngineShadow() {
            _onlineDiagnosticSelections.onlineGameEngineShadowOutcome = Object.freeze({
                report: null,
                authority: Object.freeze({ authority: 'mutable', reason: 'disabled' }),
            });
        },
        finishLobbyRequest() { finishOnlineLobbyRequest('', { refreshPwa }); },
        incrementCpuScheduleToken() { onlineClientEffects.invalidateCpuSchedule(); },
        disconnectSocket() {
            if (session.socket) {
                session.socket.disconnect();
                onlineComposition.sessionState.setSocket(null);
            }
        },
        leaveOnlineGame() { onlineComposition.sessionState.setOnline(false); },
        clearHost() { onlineComposition.sessionState.setHost(false); },
        clearPlayerIndexes() { onlineComposition.sessionState.clearPlayerIndexes(); },
        clearRoom() { onlineComposition.sessionState.clearRoom(); },
        clearReconnectToken() { onlineComposition.sessionState.clearReconnectToken(); },
        clearSchemaSelection() { onlineSchemaSelectionController.clear(); },
        clearReplayFlag() { onlineComposition.sessionState.setReplaying(false); },
        clearReconnectFlag() { setOnlineReconnectLegacyFlag(false); },
        clearActionInFlight() { _setOnlineActionInFlight(false); },
        clearPendingOutboundAction(currentPlan) {
            if (!preservePendingAction) _clearPendingOutboundAction(currentPlan.roomIdBeforeReset);
        },
        clearRejoinRetry() { _clearRejoinRetry(); },
        clearHostlessPending() { _hostlessRestoreState.clear(); },
        incrementRestoreGeneration() { _incrementOnlineRestoreGeneration(); },
        clearRestoreInProgress() { _finishOnlineRestore(); },
        clearRestoreQueue() { _clearOnlineRestoreEventQueue(); },
        resetLastAppliedSequence() { _onlineActionSequenceController.reset(); },
        clearRestoreFlushFlag() { _finishOnlineRestoreFlush(); },
        clearRestoreQuarantine() { _clearOnlineRestoreQuarantine(); },
        clearPendingMemory() { _pendingOutboundState.clear(); },
        observeReset() {
            _observeOnlineReconnectEvent(OnlineReconnectState.events.RESET);
        },
    });
}

const _saveActionLog = OnlineActionLog.createWriter({
    storage: onlineStorage,
    keys: ONLINE_STORAGE_KEYS,
    actionLogLimit: ONLINE_ACTION_LOG_LIMIT,
    readActionLog: _readOnlineActionLog,
    readRestoreAudit: _readOnlineRestoreAudit,
    nextActionSeq: _nextOnlineActionSeq,
    patchGameStart: _writeOnlineGameStartPatch,
    hasGame: () => !!onlineGameRuntimeSnapshot().game,
    buildSnapshot: buildOnlineSnapshot,
});

function _normalizeOnlineActionLog(value) {
    return OnlinePayload.normalizeActionLog(value);
}

function _readOnlineActionLog() {
    return _normalizeOnlineActionLog(_readOnlineRoomStorageJson(ONLINE_STORAGE_KEYS.actionLog, []));
}

function _savePendingOutboundAction(action, data) {
    const session = onlineSessionSnapshot();
    const seq = _nextOnlineActionSeq();
    const clientActionId = _createOnlineClientActionId();
    const entry = OnlinePayload.buildPendingOutboundAction(
        action,
        data,
        session.myOriginalPlayerIndex,
        session.myRoomId,
        seq,
        clientActionId,
        session.gameGeneration
    );
    const memoryKey = _normalizeOnlineRoomId(entry.roomId) || '';
    _pendingOutboundState.store(entry, memoryKey);
    try {
        _writeOnlineRestoreStorageJson(ONLINE_STORAGE_KEYS.pendingAction, entry, entry.roomId);
    } catch (e) {}
    return entry;
}

function _createOnlineClientActionId() {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function _readOnlineGameStartPayload() {
    return _readOnlineRoomStorageJson(ONLINE_STORAGE_KEYS.gameStart, null);
}

function _writeOnlineGameStartPatch(patch) {
    onlineStorage.patchGameStart(patch);
}

function _currentOnlineActionSeq(log = null) {
    return _onlineActionSequenceController.current(
        _readOnlineGameStartPayload(),
        _readOnlineStateSnapshot(),
        log || _readOnlineActionLog()
    );
}

function _lastAppliedOnlineActionSeq(log = null) {
    return _onlineActionSequenceController.refreshLastApplied(
        _readOnlineStateSnapshot(),
        log || _readOnlineActionLog()
    );
}

function _setLastAppliedOnlineActionSeq(seq) {
    _onlineActionSequenceController.adopt(seq);
}

function _serverOnlineActionSeq(gameStartPayload, stateSnapshot, actionLog) {
    return OnlineRestoreRank.serverActionSeq(gameStartPayload, stateSnapshot, actionLog);
}

function _onlineRestoreRank(gameStartPayload, stateSnapshot, actionLog) {
    const actionRegistry = typeof GAME_ACTION_REGISTRY !== 'undefined'
        ? GAME_ACTION_REGISTRY
        : null;
    return OnlineRestoreRank.build(gameStartPayload, stateSnapshot, actionLog, actionRegistry);
}

function _nextOnlineActionSeq(log = null) {
    const seq = OnlineActionSequence.next(_currentOnlineActionSeq(log));
    _writeOnlineGameStartPatch({ actionSeq: seq });
    return seq;
}

function _normalizePendingOutboundAction(entry) {
    return OnlinePayload.normalizePendingOutboundAction(entry, {
        isKnownAction: _isKnownOnlineGameAction,
        normalizeRoomId: _normalizeOnlineRoomId,
    });
}

function _readPendingOutboundAction() {
    const currentRoomKey = _normalizeOnlineRoomId(onlineSessionSnapshot().myRoomId) || '';
    const memoryEntry = _pendingOutboundState.read(currentRoomKey);
    if (memoryEntry) return memoryEntry;
    const stored = _normalizePendingOutboundAction(_readOnlineRoomStorageJson(ONLINE_STORAGE_KEYS.pendingAction, null));
    if (stored) {
        const storedRoomKey = _normalizeOnlineRoomId(stored.roomId) || currentRoomKey;
        _pendingOutboundState.store(stored, storedRoomKey);
        return stored;
    }
    return null;
}

function _readPendingOutboundActionForCurrentSession(options = {}) {
    const entry = _readPendingOutboundAction();
    const gateOptions = options.requireRoomId
        ? Object.assign({}, options, { requireExplicitRoomId: true })
        : options;
    return _pendingOutboundActionBelongsToCurrentSession(entry, gateOptions) ? entry : null;
}

function _clearPendingOutboundAction(roomId = onlineSessionSnapshot().myRoomId) {
    const memoryKey = _normalizeOnlineRoomId(roomId) || '';
    _pendingOutboundState.remove(memoryKey);
    try {
        _removeOnlineRestoreStorageItem(ONLINE_STORAGE_KEYS.pendingAction, roomId);
    } catch (e) {}
}

function _pendingOutboundActionBelongsToCurrentSession(entry, options = {}) {
    return OnlinePayload.pendingBelongsToSession(entry, onlineSessionSnapshot().myRoomId, Object.assign({
        gameGeneration: onlineSessionSnapshot().gameGeneration,
        normalizeRoomId: _normalizeOnlineRoomId,
    }, options));
}

function _clearPendingOutboundActionForCurrentSession(options = {}) {
    const entry = _readPendingOutboundAction();
    if (_pendingOutboundActionBelongsToCurrentSession(entry, options)) {
        _clearPendingOutboundAction();
    }
}

function _sameOnlineActionEntry(a, b) {
    return OnlinePayload.sameActionEntry(a, b);
}

function _acceptedClientActionMatchesPending(ref, pending) {
    return OnlinePayload.acceptedClientActionMatchesPending(ref, pending);
}

function _shouldClearPendingForAcceptedAction(accepted, pending) {
    return OnlinePayload.shouldClearPendingForAcceptedAction(accepted, pending);
}

function _selectOnlineRestoreQueueStateTransition(pureTransition, legacyTransition) {
    const requested = isOnlineRestoreQueueStateAuthorityEnabled();
    const helperAvailable = typeof OnlineRestoreQueueState !== 'undefined' &&
        typeof OnlineRestoreQueueState.selectTransition === 'function';
    if (!helperAvailable) {
        return Object.freeze({
            transition: legacyTransition,
            source: requested ? 'legacy-fallback' : 'legacy',
            matched: false,
            fallbackReason: requested ? 'restore-queue-state-helper-unavailable' : '',
        });
    }
    return OnlineRestoreQueueState.selectTransition(
        pureTransition,
        legacyTransition,
        { authorityEnabled: requested }
    );
}

function _readOnlineRestoreEventQueue() {
    const requested = isOnlineRestoreQueueStoreReadAuthorityEnabled();
    const queue = _onlineRestoreEventQueueStore.read();
    const selection = OnlineRestoreQueueState.selectRead(
        queue,
        queue,
        { authorityEnabled: requested }
    );
    _onlineRestoreQueueDiagnostics.write(_onlineRestoreQueueDiagnosticKeys.STORE_READ, Object.freeze({
        source: selection.source,
        matched: selection.matched,
        fallbackReason: selection.fallbackReason,
    }));
    return selection.queue;
}

function _recordOnlineRestoreQueueStoreWriteSelection(selection) {
    _onlineRestoreQueueDiagnostics.write(_onlineRestoreQueueDiagnosticKeys.STORE_WRITE, Object.freeze({
        source: selection.source,
        matched: selection.matched,
        fallbackReason: selection.fallbackReason,
    }));
    return selection;
}

function _selectOnlineRestoreQueueStoreWrite(storeQueue, legacyQueue) {
    return _recordOnlineRestoreQueueStoreWriteSelection(
        OnlineRestoreQueueState.selectWrite(storeQueue, legacyQueue, {
            authorityEnabled: isOnlineRestoreQueueStoreWriteAuthorityEnabled(),
        })
    );
}

function _replaceOnlineRestoreEventQueue(queue) {
    const storeQueue = _onlineRestoreEventQueueStore.replace(queue);
    _selectOnlineRestoreQueueStoreWrite(storeQueue, storeQueue);
    return _readOnlineRestoreEventQueue();
}

function _appendOnlineRestoreEventQueue(event) {
    const storeQueue = _onlineRestoreEventQueueStore.append(event);
    _selectOnlineRestoreQueueStoreWrite(storeQueue, storeQueue);
    return _readOnlineRestoreEventQueue();
}

function _clearOnlineRestoreEventQueue() {
    const legacyTransition = Object.freeze({ overflow: false, queue: [] });
    const pureTransition = typeof OnlineRestoreQueueState !== 'undefined' &&
        typeof OnlineRestoreQueueState.planClear === 'function'
        ? OnlineRestoreQueueState.planClear()
        : null;
    const selection = _selectOnlineRestoreQueueStateTransition(pureTransition, legacyTransition);
    _onlineRestoreQueueDiagnostics.write(_onlineRestoreQueueDiagnosticKeys.STATE, Object.freeze({
        source: selection.source,
        matched: selection.matched,
        fallbackReason: selection.fallbackReason,
    }));
    _replaceOnlineRestoreEventQueue(
        selection.source === 'pure-transition' ? selection.transition.queue : []
    );
    return selection;
}

function _queueOnlineEventDuringRestore(type, payload) {
    if (!_onlineRestoreLifecycleController.isInProgress() && !_onlineRestoreLifecycleController.isQuarantined()) return false;
    const event = { type, payload, generation: _onlineRestoreLifecycleController.getGeneration() };
    const queue = _readOnlineRestoreEventQueue();
    const overflow = queue.length >= ONLINE_RESTORE_EVENT_QUEUE_LIMIT;
    const legacyTransition = Object.freeze({
        overflow,
        queue: overflow ? queue : queue.concat([event]),
    });
    const pureTransition = typeof OnlineRestoreQueueState !== 'undefined' &&
        typeof OnlineRestoreQueueState.planEnqueue === 'function'
        ? OnlineRestoreQueueState.planEnqueue(
            queue,
            event,
            ONLINE_RESTORE_EVENT_QUEUE_LIMIT
        )
        : null;
    const selection = _selectOnlineRestoreQueueStateTransition(pureTransition, legacyTransition);
    _onlineRestoreQueueDiagnostics.write(_onlineRestoreQueueDiagnosticKeys.STATE, Object.freeze({
        source: selection.source,
        matched: selection.matched,
        fallbackReason: selection.fallbackReason,
    }));
    if (selection.transition.overflow) {
        _abortOnlineRestore(_onlineRestoreLifecycleController.getGeneration(), '復元中の操作が多すぎるため、状態を再同期しています...', []);
        return true;
    }
    if (selection.source === 'pure-transition') {
        _replaceOnlineRestoreEventQueue(selection.transition.queue);
    } else {
        _appendOnlineRestoreEventQueue(event);
    }
    return true;
}


function _legacyOnlineRestoreAbortPlan(generation, statusMessage, queuedEvents = null) {
    return Object.freeze({
        abort: generation === _onlineRestoreLifecycleController.getGeneration(),
        statusMessage,
        queuedEvents: Array.isArray(queuedEvents) ? queuedEvents : [],
    });
}

function _onlineRestoreAbortPlanSelection(generation, statusMessage, queuedEvents = null) {
    const legacyPlan = _legacyOnlineRestoreAbortPlan(generation, statusMessage, queuedEvents);
    const requested = isOnlineRestoreAbortPlanAuthorityEnabled();
    const stateSelection = OnlineReconnectState.selectAuthorityState(
        _onlineReconnectRuntime.rawSnapshot(),
        { eventAuthorityEnabled: requested }
    );
    const stateReady = stateSelection.source === 'event';
    const selected = OnlinePayload.selectRestoreAbortPlan(
        generation,
        _onlineRestoreLifecycleController.getGeneration(),
        statusMessage,
        queuedEvents,
        legacyPlan,
        { abortPlanAuthorityEnabled: requested && stateReady }
    );
    if (!requested || stateReady) return selected;
    return Object.freeze({
        ...selected,
        source: 'legacy-fallback',
        fallbackReason: stateSelection.fallbackReason || 'state-authority-unavailable',
    });
}

function _onlineRestoreAbortEffectAuthoritySelection(planSelection) {
    const enabled = isOnlineRestoreAbortEffectAuthorityEnabled();
    return OnlineEffectAuthority.selectExecutor({
        enabled,
        authoritativePlan: planSelection && planSelection.source === 'pure-plan',
        executorAvailable: typeof OnlineRestoreAbort !== 'undefined' &&
            typeof OnlineRestoreAbort.execute === 'function',
        planFallbackReason: 'abort-plan-not-authoritative',
    });
}

function _runOnlineRestoreAbortEffectsLegacy(plan) {
    _finishOnlineRestore();
    _quarantineOnlineRestore();
    _replaceOnlineRestoreEventQueue(plan.queuedEvents);
    setOnlineReconnectLegacyFlag(true);
    if (plan.statusMessage) onlineDomEffects.setStatusText(plan.statusMessage);
    if (!_emitOnlineRejoinRequest()) _scheduleRejoinRetry();
}

function _runOnlineRestoreAbortEffects(planSelection) {
    const effectSelection = _onlineRestoreAbortEffectAuthoritySelection(planSelection);
    _onlineDiagnosticSelections.onlineRestoreAbortEffectSelection = effectSelection;
    if (effectSelection.source !== 'executor') {
        _runOnlineRestoreAbortEffectsLegacy(planSelection.plan);
        return effectSelection;
    }
    OnlineRestoreAbort.execute(planSelection.plan, {
        finishRestore: () => { _finishOnlineRestore(); },
        quarantineRestore: () => { _quarantineOnlineRestore(); },
        replaceQueue: queue => { _replaceOnlineRestoreEventQueue(queue); },
        markReconnecting: () => setOnlineReconnectLegacyFlag(true),
        updateStatus: message => {
            if (message) onlineDomEffects.setStatusText(message);
        },
        requestRejoin: () => _emitOnlineRejoinRequest(),
        scheduleRetry: () => _scheduleRejoinRetry(),
    });
    return effectSelection;
}

function _abortOnlineRestore(generation, statusMessage, queuedEvents = null) {
    const planSelection = _onlineRestoreAbortPlanSelection(generation, statusMessage, queuedEvents);
    _onlineDiagnosticSelections.onlineRestoreAbortPlanSelection = planSelection;
    if (!planSelection.plan.abort) return;
    _runOnlineRestoreAbortEffects(planSelection);
}

function _legacyOnlineRestoreEventFlushPlan(queue, generation, restoredThroughSeq) {
    const events = Array.isArray(queue) ? queue : [];
    const plan = [];
    for (let index = 0; index < events.length; index++) {
        const event = events[index];
        if (!event || event.generation !== generation) continue;
        if (Number.isInteger(event.payload?.seq) && event.payload.seq <= restoredThroughSeq) continue;
        plan.push(Object.freeze({ event, index }));
    }
    return Object.freeze(plan);
}

function _onlineRestoreEventFlushPlanSelection(queue, generation, restoredThroughSeq) {
    const legacyPlan = _legacyOnlineRestoreEventFlushPlan(queue, generation, restoredThroughSeq);
    return OnlinePayload.selectRestoreEventFlushPlan(
        queue,
        generation,
        restoredThroughSeq,
        legacyPlan,
        { queuePlanAuthorityEnabled: isOnlineReconnectQueuePlanAuthorityEnabled() }
    );
}

function _legacyExecuteOnlineRestoreQueuePlan(plan, handlers) {
    for (const entry of plan) {
        const event = entry.event;
        const handler = handlers[event.type];
        if (typeof handler === 'function' && handler(event.payload) === false) {
            return Object.freeze({ ok: false, failedIndex: entry.index });
        }
    }
    return Object.freeze({ ok: true, failedIndex: -1 });
}

function _executeOnlineRestoreQueuePlan(flushSelection, handlers) {
    const authorityEnabled = isOnlineReconnectQueueEffectAuthorityEnabled();
    const purePlanReady = flushSelection.source === 'pure-plan';
    const helperAvailable = typeof OnlineRestoreQueue !== 'undefined' &&
        typeof OnlineRestoreQueue.executePlan === 'function';
    const usePureExecutor = authorityEnabled && purePlanReady && helperAvailable;
    _onlineRestoreQueueDiagnostics.write(_onlineRestoreQueueDiagnosticKeys.EFFECT, Object.freeze({
        source: usePureExecutor ? 'pure-executor' : (authorityEnabled ? 'legacy-fallback' : 'legacy'),
        fallbackReason: usePureExecutor || !authorityEnabled
            ? ''
            : (!purePlanReady ? 'queue-plan-not-authoritative' : 'executor-unavailable'),
    }));
    return usePureExecutor
        ? OnlineRestoreQueue.executePlan(flushSelection.plan, handlers)
        : _legacyExecuteOnlineRestoreQueuePlan(flushSelection.plan, handlers);
}

function _flushOnlineRestoreEvents(generation, restoredThroughSeq, handlers) {
    if (generation !== _onlineRestoreLifecycleController.getGeneration()) return false;
    const legacyDrainTransition = Object.freeze({
        overflow: false,
        queue: [],
        drainedQueue: _readOnlineRestoreEventQueue(),
    });
    const pureDrainTransition = typeof OnlineRestoreQueueState !== 'undefined' &&
        typeof OnlineRestoreQueueState.planDrain === 'function'
        ? OnlineRestoreQueueState.planDrain(_readOnlineRestoreEventQueue())
        : null;
    const drainSelection = _selectOnlineRestoreQueueStateTransition(
        pureDrainTransition,
        legacyDrainTransition
    );
    _onlineRestoreQueueDiagnostics.write(_onlineRestoreQueueDiagnosticKeys.STATE, Object.freeze({
        source: drainSelection.source,
        matched: drainSelection.matched,
        fallbackReason: drainSelection.fallbackReason,
    }));
    const queuedEvents = drainSelection.transition.drainedQueue;
    _replaceOnlineRestoreEventQueue(
        drainSelection.source === 'pure-transition' ? drainSelection.transition.queue : []
    );
    _finishOnlineRestore();
    _startOnlineRestoreFlush();
    try {
        const flushSelection = _onlineRestoreEventFlushPlanSelection(
            queuedEvents,
            generation,
            restoredThroughSeq
        );
        _onlineRestoreQueueDiagnostics.write(_onlineRestoreQueueDiagnosticKeys.PLAN, Object.freeze({
            source: flushSelection.source,
            matched: flushSelection.matched,
            fallbackReason: flushSelection.fallbackReason,
        }));
        const execution = _executeOnlineRestoreQueuePlan(flushSelection, handlers);
        if (!execution.ok) {
            const legacyFailureTransition = Object.freeze({
                overflow: false,
                queue: queuedEvents.slice(execution.failedIndex),
            });
            const pureFailureTransition = typeof OnlineRestoreQueueState !== 'undefined' &&
                typeof OnlineRestoreQueueState.planFailureRemainder === 'function'
                ? OnlineRestoreQueueState.planFailureRemainder(queuedEvents, execution.failedIndex)
                : null;
            const failureSelection = _selectOnlineRestoreQueueStateTransition(
                pureFailureTransition,
                legacyFailureTransition
            );
            _onlineRestoreQueueDiagnostics.write(_onlineRestoreQueueDiagnosticKeys.STATE, Object.freeze({
                source: failureSelection.source,
                matched: failureSelection.matched,
                fallbackReason: failureSelection.fallbackReason,
            }));
            _abortOnlineRestore(
                generation,
                '操作の適用に失敗したため、状態を再同期しています...',
                failureSelection.transition.queue
            );
            return false;
        }
    } finally {
        _finishOnlineRestoreFlush();
    }
    onlineClientEffects.render();
    onlineClientEffects.scheduleCpu();
    _clearOnlineRestoreQuarantine();
    return true;
}

function _appendPendingForRestore(actionLog, pending) {
    return OnlinePayload.appendPendingForRestore(actionLog, pending, {
        currentRoomId: onlineSessionSnapshot().myRoomId,
        gameGeneration: onlineSessionSnapshot().gameGeneration,
        normalizeRoomId: _normalizeOnlineRoomId,
    });
}

function _canResendPendingOutboundAction(pending) {
    const gameState = onlineGameRuntimeSnapshot();
    const session = onlineSessionSnapshot();
    return OnlinePayload.canResendPendingOutboundAction(pending, {
        currentRoomId: session.myRoomId,
        gameGeneration: onlineSessionSnapshot().gameGeneration,
        normalizeRoomId: _normalizeOnlineRoomId,
        game: gameState.game,
        originalPlayerIndex: session.myOriginalPlayerIndex,
        playerIndex: session.myPlayerIndex,
        cpuPlayers: gameState.cpuPlayers,
        isRoomHost: session.isRoomHost,
    });
}

function buildOnlineSnapshot() {
    const gameState = onlineGameRuntimeSnapshot();
    if (!gameState.game) return null;
    return GameSnapshot.serializeGameState(gameState.game, SHOP_STOCK, {
        undoState: gameState.undoState,
        actionSeq: _currentOnlineActionSeq(),
        logLimit: ONLINE_SNAPSHOT_LOG_LIMIT,
        pendingActionsFor: (typeof GameManager !== 'undefined' &&
                typeof GameManager.serializedPendingActionsFor === 'function')
            ? GameManager.serializedPendingActionsFor
            : () => [],
    });
}

function buildOnlineUndoSnapshot() {
    const currentGame = onlineGameRuntimeSnapshot().game;
    if (!currentGame) return null;
    return GameSnapshot.serializeUndoState(currentGame, SHOP_STOCK, ONLINE_SNAPSHOT_LOG_LIMIT);
}

function saveOnlineSession() {
    const session = onlineSessionSnapshot();
    if (!session.myRoomId || session.myOriginalPlayerIndex < 0 ||
            !session.myPlayerName || !session.reconnectToken) return false;
    try {
        _writeOnlineSessionStorageJson({
            roomId: session.myRoomId,
            playerIndex: session.myOriginalPlayerIndex,
            playerName: session.myPlayerName,
            reconnectToken: session.reconnectToken,
            isRoomHost: session.isRoomHost,
            gameGeneration: session.gameGeneration,
        });
        onlineClientEffects.updateResumeButton();
        return true;
    } catch (e) {
        return false;
    }
}

function _applyOnlineHostPayload(gameStartPayload, hostPlayerIndex, hostEpoch) {
    const restoreMetadata = /** @type {any} */ (globalThis).OnlineRestoreMetadata;
    if (!gameStartPayload || typeof gameStartPayload !== 'object') return gameStartPayload;
    if (Number.isInteger(hostPlayerIndex)) {
        gameStartPayload.hostPlayerIndex = hostPlayerIndex;
    }
    if (restoreMetadata.isNonnegativeSafeInteger(hostEpoch)) {
        gameStartPayload.hostEpoch = hostEpoch;
    } else {
        gameStartPayload.hostEpoch = restoreMetadata.normalizeCounter(
            gameStartPayload.hostEpoch
        );
    }
    return gameStartPayload;
}

function _setOnlineHostState(hostPlayerIndex) {
    return onlineComposition.sessionState.setHost(
        Number.isInteger(hostPlayerIndex) && hostPlayerIndex === onlineSessionSnapshot().myOriginalPlayerIndex
    ).isRoomHost;
}

function _persistOnlineHostState(notice) {
    onlineStorage.persistHostState(onlineSessionSnapshot(), notice.newHostPlayerIndex, notice.hostEpoch,
        /** @type {any} */ (globalThis).OnlineRestoreMetadata, notice);
}

const onlineInboundActionRuntime = OnlineInboundActionRuntime.createRuntime({
    applyReplayedAction: (action, data) => applyReplayedAction(action, data),
    clearPending: () => _clearPendingOutboundAction(),
    decodeAction: payload => decodeOnlineGameSchemaAction(payload),
    flags: {
        incoming: {
            plan: isIncomingGameActionPlanAuthorityEnabled,
            decode: isIncomingGameActionDecodeEffectAuthorityEnabled,
            apply: isIncomingGameActionApplyEffectAuthorityEnabled,
            gap: isIncomingGameActionGapEffectAuthorityEnabled,
            noGame: isIncomingGameActionNoGameEffectAuthorityEnabled,
            commit: isIncomingGameActionCommitEffectAuthorityEnabled,
        },
        accepted: {
            plan: isAcceptedGameActionPlanAuthorityEnabled,
            decode: isAcceptedGameActionDecodeEffectAuthorityEnabled,
            apply: isAcceptedGameActionApplyEffectAuthorityEnabled,
            gap: isAcceptedGameActionGapEffectAuthorityEnabled,
            noGame: isAcceptedGameActionNoGameEffectAuthorityEnabled,
            commit: isAcceptedGameActionCommitEffectAuthorityEnabled,
        },
    },
    getGameState: onlineGameRuntimeSnapshot,
    getGameGeneration: () => onlineSessionSnapshot().gameGeneration,
    getReconnectSnapshot: () => _onlineReconnectRuntime.rawSnapshot(),
    lastAppliedSeq: () => _lastAppliedOnlineActionSeq(),
    payload: OnlinePayload,
    queueDuringRestore: (type, payload) => _queueOnlineEventDuringRestore(type, payload),
    readPending: () => _readPendingOutboundActionForCurrentSession(),
    reconnectState: OnlineReconnectState,
    recordSelection(key, selection) {
        _onlineDiagnosticSelections[key] = selection;
    },
    runApplyFailure: (error, plan, enabled, record) =>
        _runOnlineActionApplyFailureEffects(error, plan, enabled, record),
    runCommit: (...args) => _runOnlineActionCommitEffects(...args),
    runDecodeFailure: (plan, enabled, record) =>
        _runOnlineDecodeFailureEffects(plan, enabled, record),
    runGap: (message, plan, enabled, record) =>
        _runOnlineActionGapEffects(message, plan, enabled, record),
    runNoGame: (message, requestRejoin, plan, enabled, record) =>
        _runOnlineActionNoGameEffects(message, requestRejoin, plan, enabled, record),
    setActionFlight: value => _setOnlineActionInFlight(value),
    shouldClearPending: (accepted, pending) =>
        _shouldClearPendingForAcceptedAction(accepted, pending),
});

// Loading transport is asynchronous; game initialization remains synchronous
// once it is ready. Callers own cancellation of their pending UI operation.
onlineDomEffects.bindTableReactions(kind => {
    const session = onlineSessionSnapshot();
    return session.isOnlineGame && onlineSocketEffects.tableReaction({
        kind,
        roomId: session.myRoomId,
        generation: session.gameGeneration ?? 0,
    });
});

function ensureOnlineSocketReady() {
    if (typeof io === 'function') return true;
    if (typeof SocketIoDelivery === 'undefined' || typeof document === 'undefined') return false;
    return SocketIoDelivery.load({
        document,
        getIo: () => typeof io === 'function' ? io : undefined,
    });
}

// オンライン対戦（Socket.IO）
function _focusOnlineGame() {
    return UiScreenFocus.focusGameOrPending(document, {
        pendingEligible: typeof isCurrentHumanUiTurn === 'function' && isCurrentHumanUiTurn(),
    });
}

function _createOnlineLobbyStartRuntime(restoreHandlers) {
    return OnlineLobbyStartRuntime.createRuntime({
        abortRestore: (generation, message) => _abortOnlineRestore(generation, message),
        acceptRoom: value => {
            onlineLobbySelectionRuntime.invalidateLobby();
            return onlineComposition.sessionState.acceptRoom(value);
        },
        acceptSchema: selection => acceptsNegotiatedGameSchema(selection),
        applyHostPayload: (payload, hostPlayerIndex, hostEpoch) =>
            _applyOnlineHostPayload(payload, hostPlayerIndex, hostEpoch),
        clearHostlessState: () => _hostlessRestoreState.clear(),
        clearPending: () => _clearPendingOutboundAction(),
        clearRejoinRetry: () => _clearRejoinRetry(),
        clearRestoreBundleIncomplete: _clearOnlineRestoreBundleIncomplete,
        markRestoreBundleIncomplete: onlineStorage.markRestoreBundleIncomplete,
        clearRestoreEventQueue: () => _clearOnlineRestoreEventQueue(),
        clearRestoreQuarantine: () => _clearOnlineRestoreQuarantine(),
        console,
        defaultCards: () => CARDS.map(card => card.name),
        defaultLandmarks: () => Player.landmarkNames(),
        finishLobbyRequest: kind => finishOnlineLobbyRequest(kind),
        flushRestoreEvents: (generation, sequence, handlers) =>
            _flushOnlineRestoreEvents(generation, sequence, handlers),
        focusGame: _focusOnlineGame,
        getGame: () => onlineGameRuntimeSnapshot().game,
        getRestoreEventHandlers: () => restoreHandlers,
        getRestoreGeneration: () => _onlineRestoreLifecycleController.getGeneration(),
        getSession: onlineSessionSnapshot,
        incrementRestoreGeneration: () => _incrementOnlineRestoreGeneration(),
        initGame: (names, settings, order, options) => initOnlineGame(names, settings, order, options),
        logTypes: LOG_TYPES,
        marketSupply: MarketSupply,
        notifyLifecycleStart: () => onlineClientEffects.notifyLifecycleStart(),
        observeReconnect: event => _observeOnlineReconnectEvent(event),
        preloadModels: (playerCount, settings) =>
            preloadOnlineRlModelsForSettings(playerCount, settings),
        reconnectEvents: OnlineReconnectState.events,
        removeRestoreItem: key => _removeOnlineRestoreStorageItem(key),
        replaceActionSequence: sequence => _onlineActionSequenceController.replace(sequence),
        replaceEnabledCards: values => replaceEnabledCardSelection(values),
        replaceMarketRule: value => replaceMarketRuleSelection(value),
        replaceEnabledLandmarks: values => replaceEnabledLandmarkSelection(values),
        resetReconnectCompletion: () => _onlineReconnectCompletionController.reset(),
        resetUiLocks: reason => onlineClientEffects.resetUiLocks(reason),
        roomShare: OnlineRoomShare,
        restoreKeys: ONLINE_STORAGE_KEYS,
        restoreSchemaVersion: ONLINE_RESTORE_SCHEMA_VERSION,
        saveSession: () => saveOnlineSession(),
        setActionFlight: value => _setOnlineActionInFlight(value),
        setCpuSpeed: value => GameSetupState.runtime.setCpuSpeed(value),
        setHostState: hostPlayerIndex => _setOnlineHostState(hostPlayerIndex),
        setOnline: value => onlineComposition.sessionState.setOnline(value),
        setReconnectFlag: value => setOnlineReconnectLegacyFlag(value),
        setGameGeneration: value => onlineComposition.sessionState.setGameGeneration(value),
        resetWinnerPresentation: () => {
            winSoundPlayed = false;
            if (typeof UiWinner !== 'undefined' && UiWinner.gameOriginRuntime) {
                UiWinner.gameOriginRuntime.reset();
            }
        },
        renderWaitingLobby: (statusText, html) =>
            onlineDomEffects.renderWaitingLobby(statusText, html),
        setSchema: selection => onlineSchemaSelectionController.set(selection),
        setStatusText: message => onlineDomEffects.setStatusText(message),
        showGame: () => onlineDomEffects.showGame(),
        startRestore: () => _startOnlineRestore(),
        writeRestoreJson: onlineStorage.writeRestoreBundlePart,
    });
}

function _createOnlineRejoinRuntime(restoreHandlers) {
    const onlineRejoinPreparationRuntime = OnlineRejoinPreparationRuntime.createRuntime({
        applyHostPayload: (payload, hostPlayerIndex, hostEpoch) =>
            _applyOnlineHostPayload(payload, hostPlayerIndex, hostEpoch),
        applyReconnectStatus: event => {
            _applyOnlineReconnectLifecycleStatusEffectAuthority(event);
        },
        setGameGeneration: value => onlineComposition.sessionState.setGameGeneration(value),
        calculateRank: (gameStartPayload, stateSnapshot, actionLog) =>
            _onlineRestoreRank(gameStartPayload, stateSnapshot, actionLog),
        clearRestoreBundleIncomplete: () => _clearOnlineRestoreBundleIncomplete(),
        clearHostlessState: () => _hostlessRestoreState.clear(),
        clearPending: () => _clearPendingOutboundAction(),
        clearQuarantine: () => _clearOnlineRestoreQuarantine(),
        clearRetry: () => _clearRejoinRetry(),
        clearRetryTimer: () => _clearOnlineRejoinTimer(),
        getDefaultCards: () => CARDS.map(card => card.name),
        getDefaultLandmarks: () => Player.landmarkNames(),
        getOriginalPlayerIndex: () => onlineSessionSnapshot().myOriginalPlayerIndex,
        incrementRestoreGeneration: () => _incrementOnlineRestoreGeneration(),
        invalidateCpuSchedule: () => onlineClientEffects.invalidateCpuSchedule(),
        isActionLogPlanAuthorityEnabled: () =>
            isRejoinActionLogPlanAuthorityEnabled(),
        isPendingPlanAuthorityEnabled: () =>
            isPendingReconciliationPlanAuthorityEnabled(),
        isPersistencePlanAuthorityEnabled: () =>
            isOnlineRejoinPersistencePlanAuthorityEnabled(),
        isQueueCarryRequired: () =>
            _onlineRestoreLifecycleController.isInProgress() ||
            _onlineRestoreLifecycleController.isQuarantined(),
        isRestoreOfferPlanAuthorityEnabled: () =>
            isLocalHostRestoreOfferPlanAuthorityEnabled(),
        markRestoreBundleIncomplete: onlineStorage.markRestoreBundleIncomplete,
        normalizeActionLog: value => _normalizeOnlineActionLog(value),
        observeReconnect: event => _observeOnlineReconnectEvent(event),
        payload: OnlinePayload,
        pendingBelongsToSession: pending =>
            _pendingOutboundActionBelongsToCurrentSession(
                pending,
                { requireRoomId: true }
            ),
        pendingMatchesAccepted: (reference, pending) =>
            _acceptedClientActionMatchesPending(reference, pending),
        readActionLog: incoming => _normalizeOnlineActionLog(onlineStorage.readActionLogForRejoin(incoming)),
        readLocalBundle: () => _readLocalRestoreBundle(),
        readPending: () => _readPendingOutboundAction(),
        readRestoreQueue: () => _readOnlineRestoreEventQueue(),
        reconnectEvents: OnlineReconnectState.events,
        recordDiagnostic: (key, selection) => {
            _onlineDiagnosticSelections[key] = selection;
        },
        recordQueueDiagnostic: selection => {
            _onlineRestoreQueueDiagnostics.write(
                _onlineRestoreQueueDiagnosticKeys.STATE,
                Object.freeze({
                    source: selection.source,
                    matched: selection.matched,
                    fallbackReason: selection.fallbackReason,
                })
            );
        },
        rejoinPersistence: OnlineRejoinPersistence,
        removeRestoreItem: key => _removeOnlineRestoreStorageItem(key),
        replaceEnabledCards: values => replaceEnabledCardSelection(values),
        replaceEnabledLandmarks: values => replaceEnabledLandmarkSelection(values),
        replaceMarketRule: value => replaceMarketRuleSelection(value),
        replaceRestoreQueue: queue => _replaceOnlineRestoreEventQueue(queue),
        resetUiLocks: reason => onlineClientEffects.resetUiLocks(reason),
        restoreQueueState: OnlineRestoreQueueState,
        restoreRank: OnlineRestoreRank,
        restoreSchemaVersion: ONLINE_RESTORE_SCHEMA_VERSION,
        sameActionEntry: (left, right) => _sameOnlineActionEntry(left, right),
        saveSession: () => saveOnlineSession(),
        selectPersistenceEffect: selection =>
            _onlineRejoinPersistenceEffectAuthoritySelection(selection),
        selectQueueTransition: (pureTransition, legacyTransition) =>
            _selectOnlineRestoreQueueStateTransition(pureTransition, legacyTransition),
        sendLocalBundle: bundle => _sendRecreateRoomFromBundle(bundle),
        serverActionSeq: (gameStartPayload, stateSnapshot, actionLog) =>
            _serverOnlineActionSeq(gameStartPayload, stateSnapshot, actionLog),
        setActionFlight: value => _setOnlineActionInFlight(value),
        setCpuSpeed: value => GameSetupState.runtime.setCpuSpeed(value),
        setHostState: value => _setOnlineHostState(value),
        setPlayerIndexes: value => onlineComposition.sessionState.setPlayerIndexes(value),
        setReconnectFlag: value => setOnlineReconnectLegacyFlag(value),
        setStatusText: message => onlineDomEffects.setStatusText(message),
        startRestore: () => _startOnlineRestore(),
        storageKeys: ONLINE_STORAGE_KEYS,
        supportsResetUiLocks: () => onlineClientEffects.supportsResetUiLocks(),
        writeRestoreJson: onlineStorage.writeRestoreBundlePart,
    });
    const onlineRejoinActivationRuntime = OnlineRejoinActivationRuntime.createRuntime({
        abortRestore: (generation, message) => _abortOnlineRestore(generation, message),
        applyAction: (action, data) => applyReplayedAction(action, data),
        applyReconnectStatus: event => {
            _applyOnlineReconnectLifecycleStatusEffectAuthority(event);
        },
        canResendPending: pending => _canResendPendingOutboundAction(pending),
        clearPending: () => _clearPendingOutboundAction(),
        emitAction: emitPendingOnlineAction,
        flushRestoreEvents: (generation, sequence, handlers) =>
            _flushOnlineRestoreEvents(generation, sequence, handlers),
        focusGame: _focusOnlineGame,
        getGame: () => onlineGameRuntimeSnapshot().game,
        getPending: () => _readPendingOutboundActionForCurrentSession(),
        getRestoreEventHandlers: () => restoreHandlers,
        getRestoreGeneration: () => _onlineRestoreLifecycleController.getGeneration(),
        getSocket: () => onlineSessionSnapshot().socket,
        initGame: (names, settings, order, options) => initOnlineGame(names, settings, order, options),
        isActivationPlanAuthorityEnabled: () =>
            isOnlineRestoreActivationPlanAuthorityEnabled(),
        isPendingResendPlanAuthorityEnabled: () =>
            isOnlinePendingResendPlanAuthorityEnabled(),
        isReplayPlanAuthorityEnabled: () =>
            isOnlineRestoreReplayPlanAuthorityEnabled(),
        logTypes: LOG_TYPES,
        observeReconnect: event => _observeOnlineReconnectEvent(event),
        pendingResend: OnlinePendingResend,
        reconnectEvents: OnlineReconnectState.events,
        recordDiagnostic: (key, selection) => {
            _onlineDiagnosticSelections[key] = selection;
        },
        replaceActionSequence: sequence => _onlineActionSequenceController.replace(sequence),
        resetPreviousCoins: () => GameRuntimeState.runtime.setPreviousCoins(null),
        resetReconnectCompletion: () => _onlineReconnectCompletionController.reset(),
        restoreActivation: OnlineRestoreActivation,
        restoreReplay: OnlineRestoreReplay,
        restoreSnapshot: snapshot => restoreOnlineSnapshot(snapshot),
        samePending: (left, right) => _sameOnlineActionEntry(left, right),
        selectActivationEffect: selection =>
            _onlineRestoreActivationEffectAuthoritySelection(selection),
        selectPendingResendEffect: selection =>
            _onlinePendingResendEffectAuthoritySelection(selection),
        selectReplayEffect: selection =>
            _onlineRestoreReplayEffectAuthoritySelection(selection),
        setActionFlight: value => _setOnlineActionInFlight(value),
        setOnline: value => onlineComposition.sessionState.setOnline(value),
        setReconnectFlag: value => setOnlineReconnectLegacyFlag(value),
        setReplaying: value => onlineComposition.sessionState.setReplaying(value),
        setStatusText: message => onlineDomEffects.setStatusText(message),
        showGame: () => onlineDomEffects.showGame(),
    });
    return OnlineRejoinRuntime.createRuntime({
        abortRestore: (generation, message) => _abortOnlineRestore(generation, message),
        acceptSchema: selection => acceptsNegotiatedGameSchema(selection),
        activationRuntime: onlineRejoinActivationRuntime,
        console,
        decodePayload: payload => decodeOnlineGameSchemaSnapshotPayload(payload),
        getRestoreGeneration: () => _onlineRestoreLifecycleController.getGeneration(),
        preloadModels: (playerCount, settings) =>
            preloadOnlineRlModelsForSettings(playerCount, settings),
        preparationRuntime: onlineRejoinPreparationRuntime,
        setSchema: selection => onlineSchemaSelectionController.set(selection),
        setStatusText: message => onlineDomEffects.setStatusText(message),
    });

}

function _registerOnlineHostlessEvents(socketEvents, keys) {
    OnlineHostlessRestoreState.registerSocketEvents(socketEvents, {
        keys,
        getSession: onlineSessionSnapshot,
        setStatusText: message => onlineDomEffects.setStatusText(message),
        submitCandidate: generation => _submitHostlessRestoreCandidate(generation),
        getSocket: () => onlineSessionSnapshot().socket,
        confirmRestore: (payload, targetSocket) =>
            onlineSocketEffects.confirmHostlessRestore(payload, targetSocket),
        showConfirmation: typeof showConfirm === 'function'
            ? (message, onOk, onCancel) => showConfirm(message, onOk, onCancel,
                { okLabel: '暫定復元する', intent: 'start' })
            : null,
        clearState: disposition => _hostlessRestoreState.clear(disposition),
        clearRetry: () => _clearRejoinRetry(),
        setReconnectFlag: value => setOnlineReconnectLegacyFlag(value),
        emitRejoinRequest: () => _emitOnlineRejoinRequest(),
        markAttemptExhausted: () => _markOnlineRejoinAttemptExhausted(),
        observeRetryExhausted: () =>
            _observeOnlineReconnectEvent(OnlineReconnectState.events.RETRY_EXHAUSTED),
        statusMessage: reason => OnlinePayload.hostlessRestoreStatusMessage(reason),
    });
}

function _createOnlineSessionNotices(socket) {
    return OnlineSessionNotices.createRuntime({
        socket,
        getSession: onlineSessionSnapshot,
        getGame: () => onlineGameRuntimeSnapshot().game,
        queueDuringRestore: _queueOnlineEventDuringRestore,
        persistRestoreIdentity: notice => onlineStorage.persistRestoreIdentity(notice),
        applyHostChange: _runOnlineHostChangedEffects,
        setRematchIdentity: (token, generation) => {
            onlineComposition.sessionState.setReconnectToken(token);
            onlineComposition.sessionState.setGameGeneration(generation);
        },
        saveSession: saveOnlineSession,
        render: () => onlineClientEffects.render(),
        systemLog: message => onlineGameRuntimeSnapshot().game?.addLog(LOG_TYPES.SYSTEM, message),
        receiveReaction: (kind, seat, name) => onlineDomEffects.receiveTableReaction(kind, seat, name),
        setRematchStatus: onlineDomEffects.setRematchStatusText,
    });
}

function initSocket() {
    if (onlineSessionSnapshot().socket) return true;
    if (typeof io !== 'function') {
        const message = 'オンライン機能を読み込めませんでした。サーバーURLから開き直してください。';
        onlineClientEffects.showNotice(message, { announce: false });
        onlineDomEffects.setStatusText(`❌ ${message}`);
        if (onlineSocketUnavailableReportController.claim()) {
            const origin = typeof location !== 'undefined' ? location.origin : '';
            const href = typeof ClientReporting !== 'undefined' && typeof location !== 'undefined'
                ? ClientReporting.clientUrl(location) : origin;
            if (typeof markClientFlowCheckpoint === 'function') {
                markClientFlowCheckpoint('socket-io-unavailable', {
                    href,
                    origin,
                    hasServiceWorkerController: !!(typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller),
                });
            }
            if (typeof reportClientError === 'function') {
                reportClientError({
                    source: 'socket-io-unavailable',
                    message: 'Socket.IO client script is unavailable',
                    stack: 'href=' + href + '\norigin=' + origin,
                });
            }
        }
        return false;
    }
    const connectedSession = onlineComposition.sessionState.setSocket(io());
    const currentSocket = connectedSession.socket;
    const hostlessEvents = OnlinePayload.hostlessRestoreEvents;
    const socketEvents = OnlineSocketRegistry.createBinder(currentSocket, {
        hostlessCollect: hostlessEvents.COLLECT,
        hostlessConfirmation: hostlessEvents.CONFIRMATION,
        hostlessStatus: hostlessEvents.STATUS,
        hostlessApproved: hostlessEvents.APPROVED,
        appError: APP_ERROR_EVENT,
    }, socket => socket === onlineSessionSnapshot().socket);

    const notices = _createOnlineSessionNotices(currentSocket);
    const restoreHandlers = Object.freeze({
        gameAction: onlineInboundActionRuntime.handleGameAction,
        actionAccepted: onlineInboundActionRuntime.handleActionAccepted,
        hostChanged: notices.hostChanged,
        playerRejoined: notices.playerRejoined,
        playerDisconnected: notices.playerDisconnected,
    });
    const onlineRejoinRuntime = _createOnlineRejoinRuntime(restoreHandlers);
    return OnlineSocketRegistry.registerSession(socketEvents, {
        lobby: _createOnlineLobbyStartRuntime(restoreHandlers),
        syncLobby: syncOnlineLobbySelection,
        resetLobby: () => onlineLobbySelectionRuntime.reset(),
        restoreHandlers,
        notices,
        rejoin: payload => onlineRejoinRuntime.handle(payload),
        registerHostless: _registerOnlineHostlessEvents,
        connect: _runOnlineSocketConnectEffects,
        disconnect: _runOnlineSocketDisconnectEffects,
        connectError: () => onlineDomEffects.setStatusText(
            '⏳ サーバーに接続中です。初回は起動に30秒ほどかかる場合があります...'
        ),
        appError: handleAppError,
    });
}

function _disconnectFailedRejoin() {
    const { socket: currentSocket, isOnlineGame } = onlineSessionSnapshot();
    // Detach before disconnect so this socket cannot start another lobby rejoin.
    onlineComposition.sessionState.setSocket(null);
    if (!isOnlineGame) {
        onlineComposition.sessionState.clearIdentity();
        onlineLobbySelectionRuntime.reset();
        scheduleOnlineLobbyPwaRefresh();
    }
    if (currentSocket) currentSocket.disconnect();
}

function _runOnlineReconnectTerminalCleanupLegacy() {
    _clearPendingOutboundActionForCurrentSession();
    setOnlineReconnectLegacyFlag(false);
    _removeOnlineSessionStorageItem();
    _clearOnlineRestoreBundle();
    onlineClientEffects.updateResumeButton();
    _disconnectFailedRejoin();
}

function _runOnlineReconnectTerminalCleanup(cleanupSelection) {
    const effectSelection = _onlineReconnectCleanupEffectAuthoritySelection(cleanupSelection);
    _onlineDiagnosticSelections.onlineReconnectCleanupEffectSelection = effectSelection;
    if (effectSelection.source !== 'event') {
        _runOnlineReconnectTerminalCleanupLegacy();
        return effectSelection;
    }
    OnlineReconnectCleanup.executeTerminal({
        clearPendingOutboundAction: () => _clearPendingOutboundActionForCurrentSession(),
        clearReconnectFlag: () => setOnlineReconnectLegacyFlag(false),
        removeOnlineSession: () => _removeOnlineSessionStorageItem(),
        clearRestoreBundle: () => _clearOnlineRestoreBundle(),
        updateResumeButton: () => onlineClientEffects.updateResumeButton(),
        disconnectSocket: _disconnectFailedRejoin,
    });
    return effectSelection;
}

function _runOnlineReconnectRetryableCleanup(plan) {
    if (plan && plan.clearHostlessPending) _hostlessRestoreState.clear();
    _clearPendingOutboundActionForCurrentSession();
    _setOnlineActionInFlight(false);
    _clearRejoinRetry();
    _disconnectFailedRejoin();
    setOnlineReconnectLegacyFlag(false);
    onlineClientEffects.updateResumeButton();
}

let onlineAppErrorRuntime = null;

function getOnlineAppErrorRuntime() {
    if (onlineAppErrorRuntime) return onlineAppErrorRuntime;
    onlineAppErrorRuntime = OnlineAppErrorRuntime.create({
        clearPendingOutboundAction: options =>
            _clearPendingOutboundActionForCurrentSession(options),
        createRecreateErrorPlan: (message, state) =>
            OnlineRetryPolicy.recreateAppErrorPlan(message, state),
        emitRejoinRequest: () => _emitOnlineRejoinRequest(),
        finishLobbyRequest: () => finishOnlineLobbyRequest(),
        getSession: () => onlineSessionSnapshot(),
        invalidateCpuSchedule: () => onlineClientEffects.invalidateCpuSchedule(),
        isHostlessRestorePending: () => _hostlessRestoreState.isPending(),
        isRetryableRecreateError: plan =>
            plan.decision === OnlineRetryPolicy.recreateAppErrorDecisions.RETRYABLE,
        runRetryableCleanup: plan => _runOnlineReconnectRetryableCleanup(plan),
        runTerminalCleanup: selection => _runOnlineReconnectTerminalCleanup(selection),
        scheduleRejoinRetry: () => _scheduleRejoinRetry(),
        selectTerminalCleanup: isReconnecting =>
            _onlineReconnectCleanupAuthoritySelection(isReconnecting),
        setActionInFlight: value => _setOnlineActionInFlight(value),
        setCreateRoomPending: value => setOnlineCreateRoomPending(value),
        setReconnectFlag: value => setOnlineReconnectLegacyFlag(value),
        setStatusText: message => onlineDomEffects.setStatusText(message),
        setLobbyStatusText: message => onlineDomEffects.setLobbyStatusText(message),
        tryRestoreRoom: () => _tryRestoreRoom(),
    });
    return onlineAppErrorRuntime;
}

const onlineRematchErrors = Object.freeze({
    REMATCH_UNAVAILABLE: 'この対戦では再戦できません。',
    REMATCH_INVALID_VOTE: '再戦の回答が受け付けられませんでした。',
    REMATCH_PLAYERS_MISSING: '接続していない参加者がいるため再戦できません。',
});

function handleAppError(msg) {
    const session = onlineSessionSnapshot();
    if (msg === 'ホストが待機室から外しました' && session.myRoomId && !session.isOnlineGame) {
        return completeOnlineLobbyLeave(session.myRoomId, msg);
    }
    if (typeof msg === 'string' && Object.prototype.hasOwnProperty.call(onlineRematchErrors, msg)) {
        onlineDomEffects.setRematchStatusText(onlineRematchErrors[msg], false);
        return;
    }
    return getOnlineAppErrorRuntime().handleAppError(msg);
}

let onlineLobbyRequestRuntime = null;
let onlineLobbyPwaRefreshScheduled = false;

function scheduleOnlineLobbyPwaRefresh() {
    if (onlineLobbyPwaRefreshScheduled) return false;
    onlineLobbyPwaRefreshScheduled = true;
    Promise.resolve().then(() => {
        onlineLobbyPwaRefreshScheduled = false;
        if (typeof refreshPwaUpdateState === 'function') refreshPwaUpdateState();
    });
    return true;
}

function getOnlineLobbyRequestRuntime() {
    if (onlineLobbyRequestRuntime) return onlineLobbyRequestRuntime;
    onlineLobbyRequestRuntime = OnlineLobbyRequestRuntime.createRuntime({
        getSession: onlineSessionSnapshot,
        hasActiveContext: OnlineRuntimeState.hasActiveContext,
        confirmLeave: onOk => showConfirm('待機室から退出しますか？\n再参加には招待リンクかルームIDが必要です。', onOk,
            undefined, { okLabel: '退出する', intent: 'delete' }),
        setLobbyStatusText: message => onlineDomEffects.setLobbyStatusText(message),
        leaveWaitingRoom: (roomId, socket, acknowledge, requestId) =>
            onlineSocketEffects.leaveWaitingRoom({ roomId, requestId }, socket, acknowledge),
        completeLeave: completeOnlineLobbyLeave,
        applyButtonView: (id, view) => onlineDomEffects.applyButtonView(id, view),
        isReconnectTransportPending: () =>
            typeof isOnlineReconnectTransportPending === 'function' && isOnlineReconnectTransportPending(),
        cancelPendingReconnect: () => {
            if (typeof cancelPendingOnlineReconnectTransport === 'function') cancelPendingOnlineReconnectTransport();
        },
        cancelPendingLocalStart: () => {
            if (typeof cancelPendingLocalGameStart === 'function') cancelPendingLocalGameStart();
        },
        clearTimer: timer => clearTimeout(timer),
        controller: onlineLobbyRequestController,
        createRoom: payload => onlineSocketEffects.createRoom(payload),
        freezeSettings: (settings, playerCount) =>
            freezeOnlinePlayerSettings(settings, playerCount),
        getCapabilities: () => getGameSchemaCapabilitiesForTransport(),
        getClientVersion: () => getClientVersion(),
        getModelPortfolio: () => typeof RLModelPortfolio === 'undefined'
            ? null
            : RLModelPortfolio,
        getSelection: () => GameSelectionState.runtime.snapshot(),
        hostlessRestoreVersion: OnlinePayload.hostlessRestoreVersion,
        ids: OnlineDomEffects.ids,
        initSocket: () => initSocket(),
        ensureSocketReady: () => ensureOnlineSocketReady(),
        inputValue: id => onlineDomEffects.inputValue(id),
        joinRoom: payload => onlineSocketEffects.joinRoom(payload),
        normalizePlayerName: OnlinePayload.normalizePlayerName,
        playerSettings: OnlinePlayerSettings,
        requestTimeoutMs: ONLINE_LOBBY_REQUEST_TIMEOUT_MS,
        schedulePwaRefresh: () => scheduleOnlineLobbyPwaRefresh(),
        setHost: value => onlineComposition.sessionState.setHost(value),
        setPlayerName: value => onlineComposition.sessionState.setPlayerName(value),
        setStatusText: message => onlineDomEffects.setStatusText(message),
        setText: (id, text) => onlineDomEffects.setText(id, text),
        setTimer: (callback, delay) => setTimeout(callback, delay),
        setupRuntime: onlineSetupStateController,
        showInputError: onlineDomEffects.showInputError,
        showNotice: (...args) => onlineClientEffects.showNotice(...args),
        warn: (reason, error, asError) => {
            if (typeof console === 'undefined') return;
            if (asError === true && typeof console.error === 'function') {
                console.error(error);
                return;
            }
            if (typeof console.warn === 'function') console.warn(reason, error);
        },
        withCapabilities: (payload, capabilities) =>
            OnlinePayload.withGameSchemaCapabilities(payload, capabilities),
    });
    return onlineLobbyRequestRuntime;
}

function snapshotOnlinePlayerSettings(playerCount) {
    return getOnlineLobbyRequestRuntime().snapshotPlayerSettings(playerCount);
}

function hasOnlineRlCpuSetting(playerCount, settings) {
    return getOnlineLobbyRequestRuntime().hasRlCpu(playerCount, settings);
}

function canPreloadOnlineRlModels() {
    return getOnlineLobbyRequestRuntime().canPreloadModels();
}

function onlineRlModelLoadState(playerCount) {
    return getOnlineLobbyRequestRuntime().modelLoadState(playerCount);
}

function onlineRlModelStatusMessage(state) {
    return getOnlineLobbyRequestRuntime().modelStatusMessage(state);
}

function updateOnlineRlModelReadinessUi() {
    return getOnlineLobbyRequestRuntime().updateReadinessUi();
}

function renderOnlineJoinRoomPending() {
    getOnlineLobbyRequestRuntime().renderJoinPending();
}

function setOnlineJoinRoomPending(pending) {
    getOnlineLobbyRequestRuntime().setJoinPending(pending);
}

function prepareOnlineLobbyEntry() {
    const session = onlineSessionSnapshot();
    // Only a new user action may replace a failed rejoin. Keep the stored
    // session and any unacknowledged action available for a later attempt.
    if (session.isReconnectingOnline && !session.isOnlineGame && !session.isReplaying &&
            !_onlineRestoreLifecycleController.isInProgress() && !_hostlessRestoreState.isPending() &&
            (_onlineRejoinAttemptController.isExhausted() || _hostlessRestoreState.isRetryable())) {
        resetOnlineState({ preservePendingAction: true });
    }
    return !getOnlineLobbyRequestRuntime().entryBlocked();
}

function finishOnlineLobbyRequest(kind = '', options) {
    return getOnlineLobbyRequestRuntime().finish(kind, options);
}

function beginOnlineLobbyRequest(kind) {
    getOnlineLobbyRequestRuntime().begin(kind);
}

function setOnlineCreateRoomPending(pending) {
    getOnlineLobbyRequestRuntime().setCreatePending(pending);
}

function preloadOnlineRlModelsForSettings(playerCount, settings) {
    return getOnlineLobbyRequestRuntime().preloadForSettings(playerCount, settings);
}

function preloadOnlineRlModelsForCreate(playerCount, settings) {
    return getOnlineLobbyRequestRuntime().preloadForCreate(playerCount, settings);
}

function preloadOnlineRlModelsInBackground(reason = 'online-rl-background-preload') {
    return getOnlineLobbyRequestRuntime().preloadInBackground(reason);
}

function emitCreateRoom(name, playerCount, settings) {
    getOnlineLobbyRequestRuntime().emitCreate(name, playerCount, settings);
}

function showCreateRoom() {
    if (prepareOnlineLobbyEntry()) getOnlineLobbyRequestRuntime().showCreate();
}

function joinRoom() {
    if (prepareOnlineLobbyEntry()) getOnlineLobbyRequestRuntime().join();
}

let onlineGameInitializer = null;

function getOnlineGameInitializer() {
    if (onlineGameInitializer) return onlineGameInitializer;
    onlineGameInitializer = OnlineGameInitializer.createRuntime({
        cancelAutoSkip: () => {
            if (typeof cancelAutoSkip === 'function') cancelAutoSkip();
        },
        cancelCpuSchedule: () => onlineClientEffects.invalidateCpuSchedule(),
        cancelDelayedHumanAction: () => {
            if (typeof cancelDelayedHumanAction === 'function') cancelDelayedHumanAction();
        },
        cards: CARDS,
        createCpu: (difficulty, options) => createOnlineCpuPlayer(difficulty, options),
        createGame: playerCount => new GameManager(playerCount),
        gameRuntime: GameRuntimeState.runtime,
        getSelection: () => GameSelectionState.runtime.snapshot(),
        initialCardStock: (card, playerCount) => getInitialCardStock(card, playerCount),
        landmarkNames: () => Player.landmarkNames(),
        logTypes: LOG_TYPES,
        marketSupply: MarketSupply,
        opponentDifficulties: settings => onlineCpuOpponentDifficultiesFromSettings(settings),
        render: () => onlineClientEffects.render(),
        resetFullLog: () => resetFullLog(),
        resetStatsRecorded: () => {
            if (typeof resetStatsRecorded === 'function') resetStatsRecorded();
        },
        scheduleCpu: () => onlineClientEffects.scheduleCpu(),
        setCurrentPlayerIndex: index =>
            onlineComposition.sessionState.setCurrentPlayerIndex(index),
        setShopStockCount: (stock, card, count) =>
            setShopStockCount(stock, card, count),
        shopStock: SHOP_STOCK,
    });
    return onlineGameInitializer;
}

function initOnlineGame(playerNames, playerSettings, playerOrder, options = {}) {
    if (typeof cancelPendingLocalGameStart === 'function') cancelPendingLocalGameStart();
    return getOnlineGameInitializer().initialize({
        myOriginalPlayerIndex: onlineSessionSnapshot().myOriginalPlayerIndex,
        playerNames,
        playerOrder,
        playerSettings,
        marketSeed: options.marketSeed,
    });
}

function _createOnlineGameEngineRuntimeAdapter() {
    const currentGame = onlineGameRuntimeSnapshot().game;
    return GameEngineRuntimeAdapter.create({
        createGame: playerCount => new GameManager(playerCount),
        enabledLandmarks: currentGame && currentGame.enabledLandmarks
            ? currentGame.enabledLandmarks
            : Player.landmarkNames(),
        landmarkNames: Player.landmarkNames,
        createCardByName,
        assignShopStockSnapshot,
        decrementShopStock: (stock, card, game) => decrementMarketShopStock(game || currentGame, stock, card),
        pendingActionsFor: GameManager.serializedPendingActionsFor,
        logLimit: ONLINE_SNAPSHOT_LOG_LIMIT,
    });
}

function applyAction(action, data) {
    return GameEngine.applyMutableAction({
        game: onlineGameRuntimeSnapshot().game,
        shopStock: SHOP_STOCK,
        action,
        data,
        createCardByName: name => CARDS.find(card => card.name === name),
        decrementShopStock: (stock, card, game) => decrementMarketShopStock(game || onlineGameRuntimeSnapshot().game, stock, card),
        restoreUndoState: restoreUndoSnapshot,
    });
}

let onlineGameEngineRuntime = null;

function getOnlineGameEngineRuntime() {
    if (onlineGameEngineRuntime) return onlineGameEngineRuntime;
    onlineGameEngineRuntime = OnlineGameEngineRuntime.createRuntime({
        adoptSnapshot: snapshot => _adoptOnlineGameEngineShadowSnapshot(snapshot),
        applyMutableAction: (action, data) => applyAction(action, data),
        assignShopStock: (stock, snapshot) => assignShopStockSnapshot(stock, snapshot),
        buildSnapshot: () => buildOnlineSnapshot(),
        buildUndoSnapshot: () => buildOnlineUndoSnapshot(),
        createAdapter: () => _createOnlineGameEngineRuntimeAdapter(),
        engine: GameEngine,
        gameRuntime: GameRuntimeState.runtime,
        getClientShadow: () => typeof GameEngineClientShadow === 'undefined'
            ? null
            : GameEngineClientShadow,
        isAuthorityEnabled: () => isOnlineGameEngineAuthorityEnabled(),
        isShadowEnabled: () => isOnlineGameEngineShadowEnabled(),
        setDiagnostic: outcome => {
            _onlineDiagnosticSelections.onlineGameEngineShadowOutcome = outcome;
        },
        shopStock: SHOP_STOCK,
    });
    return onlineGameEngineRuntime;
}

function _hydrateOnlineGameEngineShadowSnapshot(snapshot) {
    return getOnlineGameEngineRuntime().hydrate(snapshot);
}

function _serializeOnlineGameEngineShadowRuntime(runtime) {
    return getOnlineGameEngineRuntime().serialize(runtime);
}

function _prepareOnlineGameEngineShadow(action, data) {
    return getOnlineGameEngineRuntime().prepare(action, data);
}

function _adoptOnlineGameEngineShadowSnapshot(snapshot) {
    return getOnlineGameEngineRuntime().adopt(snapshot);
}

function _finishOnlineGameEngineShadow(prepared) {
    return getOnlineGameEngineRuntime().finish(prepared);
}

function applyReplayedAction(action, data) {
    return getOnlineGameEngineRuntime().applyReplayed(action, data);
}

function restoreOnlineSnapshot(state) {
    const currentGame = onlineGameRuntimeSnapshot().game;
    if (!state || !currentGame) return false;
    return GameSnapshot.hydrateMutableGameState({
        game: currentGame,
        shopStock: SHOP_STOCK,
        state,
        createCardByName,
        assignShopStockSnapshot,
        normalizePlayerCoins: value => value,
        readDormantIndices: value => value || [],
        readLandmarks: value => value || {},
        readLog: value => value || [],
        normalizeCurrentPlayerIndex: value => value || 0,
        onUndoState: value => { GameRuntimeState.runtime.setUndoState(value); },
    });
}

function emitPendingOnlineAction(pending, targetSocket) {
    const encodedWire = encodeOnlineGameSchemaAction({
        action: pending.action,
        data: pending.data,
        clientActionId: pending.clientActionId,
        gameGeneration: pending.gameGeneration ?? 0,
    });
    if (!encodedWire.ok) {
        _setOnlineActionInFlight(false);
        _clearPendingOutboundAction();
        return false;
    }
    onlineSocketEffects.gameAction(encodedWire.value, targetSocket);
    return true;
}

function sendAction(action, data = {}) {
    const session = onlineSessionSnapshot();
    if (session.isOnlineGame && session.socket) {
        if (isOnlineReconnectInputBlocked() || _onlineActionFlightController.isInFlight() || session.socket.connected === false) return false;
        _setOnlineActionInFlight(true);
        onlineClientEffects.invalidateCpuSchedule();
        const pending = _savePendingOutboundAction(action, data);
        return emitPendingOnlineAction(pending, session.socket);
    }
    return !session.isOnlineGame;
}

function sendOnlineRematchVote(approved) {
    const session = onlineSessionSnapshot();
    if (!UiWinner.gameOriginRuntime.wasOnline()) return false;
    if (!session.socket || session.socket.connected === false) {
        onlineDomEffects.setRematchStatusText('接続が切れているため再戦の回答を送信できません。', false);
        return false;
    }
    if (approved && (onlineDomEffects.hasApprovedRematch() || onlineDomEffects.isRematchPending())) return false;
    if (!approved && !onlineDomEffects.canDeclineRematch()) return false;
    onlineDomEffects.setRematchStatusText(approved
        ? '再戦の回答を送信中です。全員の同意を待ってから再戦します。'
        : '再戦を断る回答を送信中です。');
    const proposalId = onlineDomEffects.rematchProposalId();
    const request = approved ? onlineDomEffects.beginRematchApproval() : null;
    onlineSocketEffects.requestOnlineRematch({ approved, proposalId }, session.socket, approved ? (acceptedId, timedOut) => {
        const current = session.socket === onlineSessionSnapshot().socket;
        onlineDomEffects.finishRematchApproval(request, current ? acceptedId : null, current && timedOut);
    } : null);
    return true;
}

function requestOnlineRematch() {
    return sendOnlineRematchVote(true);
}

function declineOnlineRematch() {
    return sendOnlineRematchVote(false);
}

let onlineRestoreRequestRuntime = null;

function getOnlineRestoreRequestRuntime() {
    if (onlineRestoreRequestRuntime) return onlineRestoreRequestRuntime;
    onlineRestoreRequestRuntime = OnlineRestoreRequestRuntime.create({
        beginHostlessRestore: () => _hostlessRestoreState.tryBegin(true),
        buildHostlessRestoreCandidate: (bundle, identity) =>
            OnlinePayload.buildHostlessRestoreCandidate(bundle, identity),
        buildHostlessRestoreRequest: (bundle, identity) =>
            OnlinePayload.buildHostlessRestoreRequest(bundle, identity),
        clearRestoreBundle: () => _clearOnlineRestoreBundle(),
        encodeRecreateRoomPayload: payload => encodeOnlineRecreateRoomPayload(payload),
        getSession: () => onlineSessionSnapshot(),
        isHostlessRestorePending: () => _hostlessRestoreState.isPending(),
        isRestoreBundleIncomplete: _isOnlineRestoreBundleIncomplete,
        markRestoreBundleIncomplete: onlineStorage.markRestoreBundleIncomplete,
        readActionLog: () => _readOnlineActionLog(),
        readGameStartPayload: () => _readOnlineGameStartPayload(),
        readRestoreAudit: () => _readOnlineRestoreAudit(),
        readStateSnapshot: () => _readOnlineStateSnapshot(),
        recreateRoom: payload => onlineSocketEffects.recreateRoom(payload),
        requestHostlessRestore: (payload, socket) =>
            onlineSocketEffects.requestHostlessRestore(payload, socket),
        schemaVersion: ONLINE_RESTORE_SCHEMA_VERSION,
        setReconnectFlag: value => setOnlineReconnectLegacyFlag(value),
        setStatusText: message => onlineDomEffects.setStatusText(message),
        submitHostlessRestoreCandidate: (payload, socket) =>
            onlineSocketEffects.submitHostlessRestoreCandidate(payload, socket),
    });
    return onlineRestoreRequestRuntime;
}

function _tryRestoreRoom() {
    return getOnlineRestoreRequestRuntime().tryRestoreRoom();
}

function _readLocalRestoreBundle() {
    return getOnlineRestoreRequestRuntime().readLocalRestoreBundle();
}

function _onlineHostlessRestoreIdentity() {
    return getOnlineRestoreRequestRuntime().onlineHostlessRestoreIdentity();
}

function _requestHostlessRestore() {
    return getOnlineRestoreRequestRuntime().requestHostlessRestore();
}

function _submitHostlessRestoreCandidate(generation) {
    return getOnlineRestoreRequestRuntime().submitHostlessRestoreCandidate(generation);
}

function _sendRecreateRoomFromBundle(bundle) {
    return getOnlineRestoreRequestRuntime().sendRecreateRoomFromBundle(bundle);
}
