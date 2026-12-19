/* global cancelPendingLocalGameStart */
const storageClientStorageFacade = ClientStorage.createFacade();

function storageGameRuntimeSnapshot() {
    return GameRuntimeState.runtime.snapshot();
}

function storageOnlineRuntimeSnapshot() {
    return OnlineRuntimeState.runtime.snapshot();
}
const LOCAL_SAVE_SCHEMA_WRITE_ENABLED = typeof window !== 'undefined' &&
    window.MACHIKORO_LOCAL_SAVE_SCHEMA_WRITE_ENABLED === true;
let localSaveRepository = null;
let localSaveFailureNotified = false;
let localSaveRemovalUnconfirmed = false;

function getLocalSaveRepository() {
    if (localSaveRepository) return localSaveRepository;
    localSaveRepository = LocalSaveRepository.create({
        storage: storageClientStorageFacade,
        versionedEnabled: LOCAL_SAVE_SCHEMA_WRITE_ENABLED,
    });
    return localSaveRepository;
}

function getSafeClientStorage() {
    return storageClientStorageFacade.storage();
}

function safeStorageGet(key, fallback = null) {
    return storageClientStorageFacade.get(key, fallback);
}

function safeStorageSet(key, value) {
    return storageClientStorageFacade.set(key, value);
}

function safeStorageRemove(key) {
    storageClientStorageFacade.remove(key);
}

function setStorageOnlineReconnectLegacyFlag(value) {
    if (typeof setOnlineReconnectLegacyFlag === 'function') {
        return setOnlineReconnectLegacyFlag(value);
    }
    if (typeof OnlineRuntimeState !== 'undefined' && OnlineRuntimeState.runtime) {
        return OnlineRuntimeState.runtime.setReconnecting(value).isReconnectingOnline;
    }
    isReconnectingOnline = value === true;
    return isReconnectingOnline;
}

const localResumePreloadController = LocalResumePreloadState.create();
const localResumeEffects = LocalResumeEffects.create({
    getElementById: id => typeof document !== 'undefined' && document.getElementById
        ? document.getElementById(id)
        : null,
});
const localResumePreloadRuntime = LocalResumePreloadRuntime.create({
    controller: localResumePreloadController,
    view: LocalResumeView,
    effects: localResumeEffects,
});

const STORAGE_ONLINE_SESSION_KEY = typeof ONLINE_SESSION_STORAGE_KEY !== 'undefined'
    ? ONLINE_SESSION_STORAGE_KEY
    : 'onlineSession';
const STORAGE_ONLINE_ROOM_KEY_SEPARATOR = typeof ONLINE_ROOM_STORAGE_KEY_SEPARATOR !== 'undefined'
    ? ONLINE_ROOM_STORAGE_KEY_SEPARATOR
    : ':room:';
const STORAGE_ONLINE_STORAGE_KEYS = typeof ONLINE_STORAGE_KEYS !== 'undefined'
    ? ONLINE_STORAGE_KEYS
    : Object.freeze({
        gameStart: 'onlineGameStart',
        actionLog: 'onlineActionLog',
        stateSnapshot: 'onlineStateSnapshot',
        restoreAudit: 'onlineRestoreAudit',
        pendingAction: 'onlinePendingAction',
        restoreBundleStatus: 'onlineRestoreBundleStatus',
    });
const STORAGE_ONLINE_RESTORE_ROOM_INDEX_KEY = typeof ONLINE_RESTORE_ROOM_INDEX_KEY !== 'undefined'
    ? ONLINE_RESTORE_ROOM_INDEX_KEY
    : 'onlineRestoreRoomIndex';
const ONLINE_RESTORE_BUNDLE_KEYS = Object.freeze([
    STORAGE_ONLINE_STORAGE_KEYS.gameStart,
    STORAGE_ONLINE_STORAGE_KEYS.actionLog,
    STORAGE_ONLINE_STORAGE_KEYS.stateSnapshot,
    STORAGE_ONLINE_STORAGE_KEYS.restoreAudit,
    STORAGE_ONLINE_STORAGE_KEYS.pendingAction,
    STORAGE_ONLINE_STORAGE_KEYS.restoreBundleStatus,
]);
let storageOnlineStorageFacade = null;

function getStorageOnlineStorageFacade() {
    if (storageOnlineStorageFacade) return storageOnlineStorageFacade;
    if (typeof createOnlineStorageFacade !== 'function') return null;
    const storage = getSafeClientStorage();
    if (!storage) return null;
    storageOnlineStorageFacade = createOnlineStorageFacade({
        storage,
        sessionKey: STORAGE_ONLINE_SESSION_KEY,
        storageKeys: STORAGE_ONLINE_STORAGE_KEYS,
        roomIndexKey: STORAGE_ONLINE_RESTORE_ROOM_INDEX_KEY,
        roomKeySeparator: STORAGE_ONLINE_ROOM_KEY_SEPARATOR,
        getCurrentRoomId: () => storageOnlineRuntimeSnapshot().myRoomId || '',
    });
    return storageOnlineStorageFacade;
}

function normalizeOnlineSessionPayload(session) {
    return OnlinePayload.normalizeSession(session);
}

function removeOnlineRestoreBundleStorageKeyVariants(key) {
    const storageFacade = getStorageOnlineStorageFacade();
    if (storageFacade && typeof storageFacade.removeStorageItem === 'function') {
        storageFacade.removeStorageItem(key);
    } else {
        safeStorageRemove(key);
    }
    const scopedPrefix = key + STORAGE_ONLINE_ROOM_KEY_SEPARATOR;
    storageClientStorageFacade.keysWithPrefix(scopedPrefix).forEach(safeStorageRemove);
}

function clearOnlineRestoreBundleStorage() {
    if (typeof _clearOnlineRestoreBundle === 'function') {
        _clearOnlineRestoreBundle();
    }
    safeStorageRemove(STORAGE_ONLINE_RESTORE_ROOM_INDEX_KEY);
    for (const key of ONLINE_RESTORE_BUNDLE_KEYS) {
        removeOnlineRestoreBundleStorageKeyVariants(key);
    }
}

function clearOnlineSessionStorage() {
    removeOnlineRestoreBundleStorageKeyVariants(STORAGE_ONLINE_SESSION_KEY);
    clearOnlineRestoreBundleStorage();
}

function saveGameState({ verifyReadable = false } = {}) {
    const selection = GameSelectionState.runtime.snapshot();
    const gameState = storageGameRuntimeSnapshot();
    const onlineState = storageOnlineRuntimeSnapshot();
    const currentGame = gameState.game;
    const decision = LocalSaveRuntime.admission({
        hasGame: !!currentGame,
        isOnline: onlineState.isOnlineGame,
        hasWinner: () => !!currentGame.checkWinner(),
    });
    if (decision !== LocalSaveRuntime.DECISIONS.SAVE) return;
    const result = LocalSaveRuntime.execute({
        serialize: () => GameSnapshot.serializeLocalSaveState(currentGame, SHOP_STOCK, {
            logLimit: 30,
            pendingActionsFor: value =>
                (typeof GameManager !== 'undefined' &&
                    typeof GameManager.serializedPendingActionsFor === 'function')
                    ? GameManager.serializedPendingActionsFor(value)
                    : [],
            cpuSettings: gameState.cpuPlayers.map(cpu => cpu
                ? { difficulty: cpu.difficulty, rlModelId: cpu.modelId || null }
                : null),
            cpuSpeed: GameSetupState.runtime.snapshot().cpuSpeed,
            enabledCardsList: [...selection.enabledCards],
            enabledLandmarksList: [...selection.enabledLandmarks],
        }),
        save: state => {
            const repository = getLocalSaveRepository();
            const written = repository.save(state);
            if (!verifyReadable || !written.legacyWritten) return written;
            // A previous shadow may still take precedence if it could not
            // be replaced or removed. Verify the actual resume path.
            const restored = repository.read(isValidSavedGameState);
            const readable = restored.ok && JSON.stringify(restored.state) === JSON.stringify(state);
            return { legacyWritten: readable };
        },
    });
    if (!result.saved && !localSaveFailureNotified) {
        localSaveFailureNotified = true;
        showNotice('ゲームを保存できませんでした。このまま遊べますが、画面を閉じると進行を失う可能性があります。');
    } else if (result.saved) {
        localSaveFailureNotified = false;
        localSaveRemovalUnconfirmed = false;
    }
    return result;
}

function updateResumeButton() {
    const repository = getLocalSaveRepository();
    const localSaveExists = repository.exists();
    const previousCount = repository.readHistory().length;
    const availableGenerations = [];
    let decodedSave = null;
    for (let index = 0; index <= previousCount; index++) {
        const decoded = repository.read(isValidSavedGameState, index);
        if (!decoded.ok) continue;
        availableGenerations.push(index);
        if (!decodedSave) decodedSave = decoded;
    }
    // A shadow left without the current save must never become a resume candidate.
    const retryOnly = !decodedSave && (localSaveRemovalUnconfirmed ||
        (!localSaveExists && safeStorageGet(LocalSaveRepository.keys.versioned) !== null));
    const retry = document.getElementById('localSaveRemovalRetry');
    if (retry) retry.hidden = !retryOnly;
    const view = LocalResumeView.resumeSections(
        localSaveExists && !retryOnly,
        readOnlineSession(),
        decodedSave && decodedSave.ok ? decodedSave.state : null
    );
    localResumeEffects.applyResumeSections(view);
    localResumeEffects.applyGenerationOptions(
        LocalResumeView.generationOptions(previousCount, availableGenerations)
    );
    return decodedSave !== null;
}

function onChangeLocalSaveGeneration(generationIndex) {
    if (localResumePreloadRuntime.snapshot().pending) cancelPendingLocalResume();
    const repository = getLocalSaveRepository();
    const normalizedIndex = Number.isInteger(generationIndex) && generationIndex >= 0
        ? generationIndex : 0;
    const decoded = repository.read(isValidSavedGameState, normalizedIndex);
    const details = document.getElementById('localResumeMarketDetails');
    if (details) {
        details.textContent = decoded && decoded.ok
            ? LocalResumeView.marketDetails(decoded.state)
            : '選択した保存データを読み込めません';
    }
    return !!(decoded && decoded.ok);
}

function readOnlineSessionRecord() {
    const raw = safeStorageGet(STORAGE_ONLINE_SESSION_KEY, false);
    if (raw === false) return { status: 'unavailable', session: null };
    if (raw === null) return { status: 'missing', session: null };
    try {
        const session = normalizeOnlineSessionPayload(JSON.parse(raw));
        if (session) return { status: 'valid', session };
    } catch (_) {
        // Only an observed, malformed value is eligible for cleanup.
    }
    return { status: 'invalid', session: null, raw };
}

function readOnlineSession() {
    return readOnlineSessionRecord().session;
}

function deleteSavedGame() {
    if (localResumePreloadRuntime.snapshot().pending) cancelPendingLocalResume();
    showConfirm("この端末の対戦の保存データをすべて削除しますか？\n最新の保存と過去の履歴がすべて消えます。元に戻せません。", () => {
        localSaveRemovalUnconfirmed = !getLocalSaveRepository().remove();
        const canResume = updateResumeButton();
        if (localSaveRemovalUnconfirmed) {
            showNotice(canResume
                ? '一部の保存データの削除を確認できませんでした。残った対戦は再開できます。'
                : '一部の保存データの削除を確認できませんでした。再開できる対戦は見つかりません。');
        }
    }, undefined, { okLabel: '保存と履歴を削除', intent: 'delete' });
}

function deleteOnlineSession() {
    showConfirm("オンライン再接続データを削除しますか？", () => {
        if (!storageOnlineRuntimeSnapshot().isOnlineGame && typeof resetOnlineState === 'function') {
            resetOnlineState();
            if (typeof onlineDomEffects !== 'undefined' &&
                    typeof onlineDomEffects.setStatusText === 'function') {
                onlineDomEffects.setStatusText('オンライン待機室から退出しました');
            }
        }
        clearOnlineSessionStorage();
        updateResumeButton();
        if (typeof refreshPwaUpdateState === 'function') refreshPwaUpdateState();
    }, undefined, { okLabel: '再接続情報を削除', intent: 'delete' });
}

let reconnectTransportGeneration = 0;
let reconnectTransportPending = false;

function isOnlineReconnectTransportPending() {
    return reconnectTransportPending;
}

function cancelPendingOnlineReconnectTransport() {
    if (!reconnectTransportPending) return false;
    reconnectTransportPending = false;
    ++reconnectTransportGeneration;
    setStorageOnlineReconnectLegacyFlag(false);
    return true;
}

function reconnectOnline() {
    if (typeof prepareOnlineLobbyEntry === 'function' && !prepareOnlineLobbyEntry()) return;
    const record = readOnlineSessionRecord();
    const session = record.session;
    if (!session) {
        if (record.status === 'unavailable') {
            showNotice('再接続データを読み取れませんでした。保存設定を確認して再試行してください。');
        } else if (record.status === 'invalid' && safeStorageGet(STORAGE_ONLINE_SESSION_KEY) === record.raw) {
            safeStorageRemove(STORAGE_ONLINE_SESSION_KEY);
            ONLINE_RESTORE_BUNDLE_KEYS.forEach(safeStorageRemove);
            updateResumeButton();
            showNotice('再接続データの読み込みに失敗しました');
        }
        return;
    }
    // A saved rejoin can replace unsent create/join preparation (including RL loading).
    if (typeof finishOnlineLobbyRequest === 'function') finishOnlineLobbyRequest();
    if (typeof ensureOnlineSocketReady === 'function') {
        const ready = ensureOnlineSocketReady();
        if (ready && typeof ready === 'object' && typeof ready.then === 'function') {
            const generation = ++reconnectTransportGeneration;
            reconnectTransportPending = true;
            const identity = JSON.stringify(session);
            setStorageOnlineReconnectLegacyFlag(true);
            if (typeof cancelPendingLocalGameStart === 'function') cancelPendingLocalGameStart();
            else cancelPendingLocalResume();
            const status = document.getElementById('onlineStatus');
            if (status) status.textContent = 'オンライン機能を読み込んでいます…';
            function finishTransport(loaded) {
                if (generation !== reconnectTransportGeneration || !reconnectTransportPending) return;
                reconnectTransportPending = false;
                if (!storageOnlineRuntimeSnapshot().isReconnectingOnline) return;
                setStorageOnlineReconnectLegacyFlag(false);
                if (JSON.stringify(readOnlineSession()) !== identity) {
                    if (status) status.textContent = '保存された接続情報が変わったため、再接続を中止しました。';
                    updateResumeButton();
                } else if (loaded) {
                    reconnectOnline();
                    return;
                } else {
                    initSocket();
                }
                if (typeof refreshPwaUpdateState === 'function') refreshPwaUpdateState();
            }
            Promise.resolve(ready).then(finishTransport, () => finishTransport(false));
            return;
        }
    }
    reconnectTransportPending = false;
    ++reconnectTransportGeneration;
    try {
        const reconnectPlan = StoredOnlineReconnect.plan(session);
        if (typeof cancelPendingLocalGameStart === 'function') cancelPendingLocalGameStart();
        else cancelPendingLocalResume();
        const result = StoredOnlineReconnect.execute(reconnectPlan, {
            setReconnecting: setStorageOnlineReconnectLegacyFlag,
            clearRetry() {
                if (typeof _clearRejoinRetry === 'function') _clearRejoinRetry();
            },
            setRuntime(value) {
                if (typeof OnlineRuntimeState !== 'undefined' && OnlineRuntimeState.runtime) {
                    OnlineRuntimeState.runtime.restoreIdentity(value);
                    return;
                }
                isRoomHost = value.isRoomHost;
                myPlayerName = value.playerName;
                myRoomId = value.roomId;
                myOriginalPlayerIndex = value.originalPlayerIndex;
                myPlayerIndex = value.playerIndex;
                reconnectToken = value.reconnectToken;
            },
            initializeSocket: initSocket,
            setStatus(message) {
                const status = document.getElementById('onlineStatus');
                if (status) status.textContent = message;
            },
            switchToOnlineTab() {
                switchTab('online');
            },
            emitRejoin(session) {
                return typeof _emitOnlineRejoinRequest === 'function' &&
                    _emitOnlineRejoinRequest(session);
            },
        });
        if (result.kind === 'rejoin-send-failed') {
            showNotice('再接続要求を送信できませんでした');
        }
    } catch(e) {
        setStorageOnlineReconnectLegacyFlag(false);
        const reset = StoredOnlineReconnect.resetRuntime();
        if (typeof OnlineRuntimeState !== 'undefined' && OnlineRuntimeState.runtime) {
            OnlineRuntimeState.runtime.restoreIdentity(reset);
        } else {
            isRoomHost = reset.isRoomHost;
            myPlayerName = reset.playerName;
            myRoomId = reset.roomId;
            myOriginalPlayerIndex = reset.originalPlayerIndex;
            myPlayerIndex = reset.playerIndex;
            reconnectToken = reset.reconnectToken;
        }
        showNotice('再接続処理に失敗しました。もう一度お試しください');
    }
}

function cancelPendingLocalResume() {
    return localResumePreloadRuntime.cancel();
}

function restoreCpuSpeedControl(speed) {
    const speedEl = document.getElementById('cpuSpeed');
    if (speedEl) {
        speedEl.value = String(speed);
        const formatter = typeof formatCpuSpeedLabel === 'function'
            ? formatCpuSpeedLabel
            : value => (parseInt(value, 10) / 1000) + '秒';
        UiRangeControl.applyValueView(
            speedEl,
            document.getElementById('speedLabel'),
            UiRangeControl.buildValueView(String(speed), formatter)
        );
    }
}

// History slots rotate and another tab can replace a save while RL loads.
// Resuming a history slot also writes the current slot on the next render.
function resumeSaveIdentity(repository, generationIndex, state) {
    const latest = generationIndex > 0 ? repository.read(isValidSavedGameState).state : null;
    return JSON.stringify([state, latest]);
}

function abortChangedResume() {
    updateResumeButton();
    showNotice('保存データが変更されたか、読み込めなくなりました。内容を確認してもう一度再開してください。');
    return false;
}

function resumeGame(options = {}) {
    const onlineState = storageOnlineRuntimeSnapshot();
    if (OnlineRuntimeState.hasActiveFlow(onlineState)) return false;
    const resumePending = localResumePreloadRuntime.snapshot().pending;
    if (!LocalResumePolicy.shouldInspectRepository({
        resumePending,
        fromPreload: options.fromPreload,
    })) return false;
    const repository = getLocalSaveRepository();
    const initialDecision = LocalResumePolicy.initialDecision({
        resumePending,
        fromPreload: options.fromPreload,
        repositoryExists: repository.exists(),
    });
    if (initialDecision !== 'read-save') return options.fromPreload ? abortChangedResume() : false;
    if (typeof cancelPendingLocalGameStart === 'function') cancelPendingLocalGameStart();
    let validatedSave = false;
    let generationIndex = 0;
    try {
        const generationElement = typeof document !== 'undefined'
            ? document.getElementById('localSaveGeneration') : null;
        const requestedGeneration = Number.isInteger(options.generationIndex)
            ? options.generationIndex
            : Number.parseInt(generationElement && generationElement.value || '0', 10) || 0;
        generationIndex = Math.max(0, requestedGeneration);
        const decoded = repository.read(isValidSavedGameState, generationIndex);
        const decodedState = decoded && decoded.state;
        if (options.fromPreload && (!decoded.ok ||
                options.expectedSave !== resumeSaveIdentity(repository, generationIndex, decodedState))) {
            return abortChangedResume();
        }
        let savedCpuSettings = Array.isArray(options.rlCpuSettings)
            ? options.rlCpuSettings.map(setting => setting ? Object.assign({}, setting) : null)
            : (decodedState ? normalizeSavedCpuSettings(decodedState) : []);
        const canPreloadRl = typeof RLModelPortfolio !== 'undefined' &&
            (typeof RLModelPortfolio.preloadSelectedModels === 'function' ||
                typeof RLModelPortfolio.preloadEligibleModels === 'function');
        if (decodedState && canPreloadRl && typeof RLModelPortfolio.assignModelIds === 'function') {
            savedCpuSettings = RLModelPortfolio.assignModelIds(
                savedCpuSettings,
                decodedState.players.length
            );
        }
        const inspectRlLoadState = LocalResumePolicy.shouldInspectRlLoadState(
            savedCpuSettings,
            options.skipRlPreload,
            canPreloadRl
        );
        const loadState = inspectRlLoadState
            ? (typeof RLModelPortfolio.selectedLoadState === 'function'
                ? RLModelPortfolio.selectedLoadState(decodedState.players.length, savedCpuSettings)
                : (typeof RLModelPortfolio.eligibleLoadState === 'function'
                    ? RLModelPortfolio.eligibleLoadState(decodedState.players.length)
                    : null))
            : null;
        const decision = LocalResumePolicy.decide({
            decoded,
            cpuSettings: savedCpuSettings,
            skipRlPreload: options.skipRlPreload,
            canPreloadRl,
            rlLoadState: loadState,
        });
        if (decision.kind === LocalResumePolicy.DECISIONS.INVALID) {
            throw new Error('Invalid saved game');
        }
        const state = decision.state;
        validatedSave = true;
        if (decision.kind === LocalResumePolicy.DECISIONS.PRELOAD_RL) {
            const expectedSave = resumeSaveIdentity(repository, generationIndex, state);
            const preload = typeof RLModelPortfolio.preloadSelectedModels === 'function'
                ? RLModelPortfolio.preloadSelectedModels(state.players.length, savedCpuSettings, { attempts: 3 })
                : RLModelPortfolio.preloadEligibleModels(state.players.length, { attempts: 3 });
            if (preload && typeof preload.then === 'function') {
                const resumeGeneration = localResumePreloadRuntime.start();
                showNotice("深層学習AIモデルを読み込んでいます。");
                preload.then(() => {
                    if (!localResumePreloadRuntime.finish(resumeGeneration)) return;
                    resumeGame({
                        fromPreload: true,
                        skipRlPreload: true,
                        generationIndex,
                        expectedSave,
                        rlCpuSettings: savedCpuSettings,
                    });
                }).catch(error => {
                    if (!localResumePreloadRuntime.finish(resumeGeneration)) return;
                    console.error(error);
                    showNotice("深層学習AIモデルを読み込めませんでした。通信状態を確認してもう一度再開してください。");
                });
                return true;
            }
        }
        if (canPreloadRl && typeof RLModelPortfolio.assignModelIds === 'function') {
            state.cpuSettings = savedCpuSettings.map(setting => setting ? { ...setting } : null);
        }
        const runtimePlan = LocalResumePolicy.runtimePlan(
            state,
            savedCpuSettings,
            Player.landmarkNames()
        );
        const runtimeResult = LocalResumePolicy.executeRuntime(runtimePlan, {
            captureRuntime() {
                const titleScreen = document.getElementById("titleScreen");
                const gameScreen = document.getElementById("gameScreen");
                return {
                    game: GameRuntimeState.runtime.snapshot(),
                    setup: GameSetupState.runtime.snapshot(),
                    enabledCards: Array.from(getEnabledCardSelection()),
                    enabledLandmarks: Array.from(getEnabledLandmarkSelection()),
                    marketRule: GameSelectionState.runtime.snapshot().marketRule,
                    shopStock: Object.assign({}, SHOP_STOCK),
                    winSoundPlayed,
                    titleDisplay: titleScreen && titleScreen.style ? titleScreen.style.display : '',
                    gameDisplay: gameScreen && gameScreen.style ? gameScreen.style.display : '',
                };
            },
            rollbackRuntime(before) {
                invalidateCpuScheduleChain();
                if (typeof globalThis.cancelDelayedHumanAction === 'function') {
                    globalThis.cancelDelayedHumanAction();
                }
                cancelAutoSkip();
                if (typeof resetUiLocksForGameReset === 'function') {
                    resetUiLocksForGameReset('resume-game-rollback-ui-locks');
                }
                GameSetupState.runtime.replace(before.setup);
                replaceEnabledCardSelection(before.enabledCards);
                replaceEnabledLandmarkSelection(before.enabledLandmarks);
                replaceMarketRuleSelection(before.marketRule);
                for (const key of Object.keys(SHOP_STOCK)) delete SHOP_STOCK[key];
                Object.assign(SHOP_STOCK, before.shopStock);
                GameRuntimeState.runtime.setGame(before.game.game);
                GameRuntimeState.runtime.setCpuPlayers(before.game.cpuPlayers);
                GameRuntimeState.runtime.setPreviousCoins(before.game.prevCoins);
                GameRuntimeState.runtime.setUndoState(before.game.undoState);
                winSoundPlayed = before.winSoundPlayed;
                const titleScreen = document.getElementById("titleScreen");
                const gameScreen = document.getElementById("gameScreen");
                if (titleScreen && titleScreen.style) titleScreen.style.display = before.titleDisplay;
                if (gameScreen && gameScreen.style) gameScreen.style.display = before.gameDisplay;
            },
            invalidateCpuSchedule() {
                invalidateCpuScheduleChain();
            },
            cancelDelayedHumanAction() {
                if (typeof globalThis.cancelDelayedHumanAction === 'function') {
                    globalThis.cancelDelayedHumanAction();
                }
            },
            resetOnline() {
                if (typeof resetOnlineState === 'function') resetOnlineState({ preservePendingAction: true });
            },
            resetUiLocks() {
                if (typeof resetUiLocksForGameReset === 'function') {
                    resetUiLocksForGameReset('resume-game-reset-ui-locks');
                }
            },
            applySettings(plan) {
                GameSetupState.runtime.replace({
                    selectedCount: plan.playerCount,
                    cpuSpeed: plan.cpuSpeed,
                    playerSettings: plan.state.players.map((player, index) => {
                        const cpu = plan.cpuCreationPlan[index];
                        return cpu
                            ? { type: 'cpu', name: player.name, difficulty: cpu.difficulty,
                                rlModelId: cpu.options.rlModelId }
                            : { type: 'human', name: player.name, difficulty: 'normal' };
                    }),
                });
                // Legacy saves without a selection were validated against the full supply.
                replaceEnabledCardSelection(plan.enabledCards ?? CARDS.map(card => card.name));
                replaceEnabledLandmarkSelection(plan.enabledLandmarks);
                replaceMarketRuleSelection(plan.marketRule);
            },
            createAndHydrateGame(plan) {
                const currentGame = GameRuntimeState.runtime
                    .setGame(new GameManager(plan.playerCount)).game;
                currentGame.enabledLandmarks = getEnabledLandmarkSelection();
                const hasSavedShopStock = isPlainObject(plan.state.shopStock);
                const restoredShopStock = hasSavedShopStock
                    ? plan.state.shopStock
                    : SavedGameValidation.reconstructMissingShopStock(plan.state, {
                        cards: CARDS,
                        getInitialCardStock,
                        initialPlayerCardNames: [
                            CARD_NAME_BY_ID[CARD_IDS.WHEAT_FIELD],
                            CARD_NAME_BY_ID[CARD_IDS.BAKERY],
                        ],
                    });
                if (!restoredShopStock) return false;
                for (const key of Object.keys(SHOP_STOCK)) delete SHOP_STOCK[key];
                return GameSnapshot.hydrateMutableGameState({
                    game: currentGame,
                    shopStock: SHOP_STOCK,
                    state: Object.assign({}, plan.state, { shopStock: restoredShopStock }),
                    createCardByName,
                    assignShopStockSnapshot: assignSavedShopStockSnapshot,
                    normalizePlayerCoins: value => value,
                    readDormantIndices: value => Array.isArray(value) ? value : [],
                    readLandmarks: value => Object.assign(
                        {},
                        makeDefaultLandmarks(),
                        isPlainObject(value) ? value : {}
                    ),
                    readLog: SavedGameValidation.normalizeSavedLog,
                    normalizeCurrentPlayerIndex: value => value,
                });
            },
            createCpuPlayers(plan) {
                GameRuntimeState.runtime.setCpuPlayers(plan.map(entry => {
                    if (!entry) return null;
                    return typeof createCpuPlayer === "function"
                        ? createCpuPlayer(entry.difficulty, entry.options)
                        : new CPU(entry.difficulty, entry.options);
                }));
            },
            resetPresentationState() {
                GameRuntimeState.runtime.setPreviousCoins(null);
                winSoundPlayed = false;
                if (typeof resetStatsRecorded === 'function') resetStatsRecorded();
            },
            cancelAutoSkip,
            clearUndo() {
                GameRuntimeState.runtime.setUndoState(null);
            },
            showGame() {
                document.getElementById("titleScreen").style.display = "none";
                document.getElementById("gameScreen").style.display = "block";
            },
            render,
            scheduleCpu: scheduleCPU,
        });
        if (runtimeResult.ok !== true) throw new Error('Saved game hydration failed');
        restoreCpuSpeedControl(runtimePlan.cpuSpeed);
        UiScreenFocus.focusGameOrPending(document, {
            pendingEligible: typeof isCurrentHumanUiTurn === 'function' &&
                isCurrentHumanUiTurn(),
        });
        return true;
    } catch(e) {
        localResumePreloadRuntime.setPending(false);
        if (!validatedSave && !options.fromPreload && generationIndex === 0 &&
                !repository.readHistory().some(entry => isValidSavedGameState(entry.state))) {
            repository.remove();
        }
        updateResumeButton();
        const resumeButton = document.getElementById("btnResume");
        if (validatedSave && resumeButton && typeof resumeButton.focus === 'function') {
            resumeButton.focus();
        }
        showNotice("セーブデータの読み込みに失敗しました");
        return false;
    }
}

let savedGameValidator = null;

function getSavedGameValidator() {
    if (savedGameValidator) return savedGameValidator;
    const inventoryValidator = SnapshotInventoryValidation.createValidator({
        cards: CARDS,
        getInitialCardStock,
        isMajorCard: card => card.category === CARD_CATEGORIES.MAJOR,
        initialPlayerCardNames: [
            CARD_NAME_BY_ID[CARD_IDS.WHEAT_FIELD],
            CARD_NAME_BY_ID[CARD_IDS.BAKERY],
        ],
    });
    savedGameValidator = SavedGameValidation.createValidator({
        isKnownCardName,
        isKnownLandmarkName,
        isMajorCardName,
        cardNameById: typeof CARD_NAME_BY_ID !== 'undefined' ? CARD_NAME_BY_ID : {},
        yakushoName: typeof LANDMARK_NAMES !== 'undefined' ? LANDMARK_NAMES.YAKUSHO : '役所',
        stationName: typeof LANDMARK_NAMES !== 'undefined' ? LANDMARK_NAMES.STATION : '駅',
        radioTowerName: typeof LANDMARK_NAMES !== 'undefined' ? LANDMARK_NAMES.RADIO_TOWER : '電波塔',
        inventoryValidator,
    });
    return savedGameValidator;
}

function normalizeSavedCpuSettings(state) {
    return SavedGameValidation.normalizeCpuSettings(state);
}

function isKnownCardName(name) {
    return !!createCardByName(name);
}

function isMajorCardName(name) {
    const card = createCardByName(name);
    return !!card && typeof CARD_CATEGORIES !== 'undefined' &&
        card.category === CARD_CATEGORIES.MAJOR;
}

function savedShopStockNameFromKey(key) {
    return getSavedGameValidator().savedShopStockNameFromKey(key);
}

function assignSavedShopStockSnapshot(target, source) {
    if (typeof assignShopStockSnapshot === "function") return assignShopStockSnapshot(target, source);
    if (!target || !source || typeof source !== "object") return target;
    for (const [key, count] of Object.entries(source)) {
        const name = savedShopStockNameFromKey(key);
        if (name && Number.isInteger(count) && count >= 0) target[name] = count;
    }
    return target;
}

function isKnownLandmarkName(name) {
    return Player.landmarkNames().includes(name);
}

function makeDefaultLandmarks() {
    return Object.fromEntries(Player.landmarkNames().map(name => [name, false]));
}

function isValidSavedGameState(state) {
    return getSavedGameValidator().isValidSavedGameState(state);
}

function saveUndoState() {
    const currentGame = storageGameRuntimeSnapshot().game;
    GameRuntimeState.runtime.setUndoState(
        GameSnapshot.serializeUndoState(currentGame, SHOP_STOCK, Number.MAX_SAFE_INTEGER)
    );
}

function restoreUndoSnapshot(state) {
    const currentGame = storageGameRuntimeSnapshot().game;
    const hydrated = GameSnapshot.hydrateUndoState({
        game: currentGame,
        shopStock: SHOP_STOCK,
        state,
        createCardByName,
        assignShopStockSnapshot: assignSavedShopStockSnapshot,
        mergePlayerLandmarks: (current, saved) => Object.assign(
            {},
            makeDefaultLandmarks(),
            current,
            saved
        ),
    });
    if (!hydrated) return false;
    GameRuntimeState.runtime.setUndoState(null);
    GameRuntimeState.runtime.setPreviousCoins(null);
    cancelAutoSkip();
    return true;
}

function doUndo() {
    const gameState = storageGameRuntimeSnapshot();
    const onlineState = storageOnlineRuntimeSnapshot();
    if (!gameState.undoState) return;
    if (onlineState.isOnlineGame && (
        !gameState.game || gameState.game.currentPlayerIndex !== onlineState.myPlayerIndex
    )) return;
    const state = gameState.undoState;
    const preview = UndoPreview.build({ game: gameState.game, state });
    const executeUndo = () => {
        if (onlineState.isOnlineGame) {
            // The server owns the authoritative pre-build snapshot.
            sendAction('undoBuild', {});
            return;
        }
        const restored = typeof runLocalOrSendOnline === 'function'
            ? runLocalOrSendOnline(
                'undoBuild',
                { state },
                () => restoreUndoSnapshot(state),
                { effects: false }
            )
            : restoreUndoSnapshot(state);
        if (restored !== false) render();
    };
    if (typeof showConfirm === 'function') {
        showConfirm(preview ? preview.message : '建設前の状態へ戻しますか？', executeUndo);
        return;
    }
    executeUndo();
}

function saveSettings() {
    storageClientStorageFacade.access(storage => {
        const speedEl = document.getElementById('cpuSpeed');
        const setup = GameSetupState.runtime.snapshot();
        const tutorial = UiTutorialSettings.runtime.snapshot();
        const values = StorageSettings.serializeSettings({
            selectedCount: setup.selectedCount,
            playerSettings: setup.playerSettings,
            tutorialEnabled: tutorial.tutorialEnabled,
            tutorialLevel: tutorial.tutorialLevel,
            cpuSpeed: speedEl ? speedEl.value : null,
            accessibilityFontScale: document.getElementById('accessibilityFontScale')?.value,
            accessibilityReducedMotion: document.getElementById('accessibilityReducedMotion')?.checked,
            accessibilityHighContrast: document.getElementById('accessibilityHighContrast')?.checked,
            accessibilityHaptics: document.getElementById('accessibilityHaptics')?.checked,
            hapticTurnEnabled: document.getElementById('hapticTurnEnabled')?.checked,
            hapticDiceEnabled: document.getElementById('hapticDiceEnabled')?.checked,
            hapticBuildEnabled: document.getElementById('hapticBuildEnabled')?.checked,
            hapticWinEnabled: document.getElementById('hapticWinEnabled')?.checked,
            soundVolume: document.getElementById('soundVolume')?.value,
            soundDiceEnabled: document.getElementById('soundDiceEnabled')?.checked,
            soundCoinEnabled: document.getElementById('soundCoinEnabled')?.checked,
            soundBuildEnabled: document.getElementById('soundBuildEnabled')?.checked,
            soundWinEnabled: document.getElementById('soundWinEnabled')?.checked,
            musicEnabled: document.getElementById('musicEnabled')?.checked,
        });
        // Missing controls (for example CPU speed) leave existing preferences intact.
        for (const [key, value] of Object.entries(values)) storage.setItem(key, String(value));
    });
}

function applyAccessibilitySettings(values = {}) {
    const fontScale = StorageSettings.normalizeAccessibilityFontScale(values.accessibilityFontScale);
    const reducedMotion = values.accessibilityReducedMotion === true;
    const highContrast = values.accessibilityHighContrast === true;
    const haptics = values.accessibilityHaptics === true;
    const volume = StorageSettings.normalizeSoundVolume(values.soundVolume);
    const effectValues = {
        hapticTurnEnabled: values.hapticTurnEnabled !== false,
        hapticDiceEnabled: values.hapticDiceEnabled !== false,
        hapticBuildEnabled: values.hapticBuildEnabled !== false,
        hapticWinEnabled: values.hapticWinEnabled !== false,
        soundDiceEnabled: values.soundDiceEnabled !== false,
        soundCoinEnabled: values.soundCoinEnabled !== false,
        soundBuildEnabled: values.soundBuildEnabled !== false,
        soundWinEnabled: values.soundWinEnabled !== false,
        musicEnabled: values.musicEnabled === true,
    };
    if (document.body && document.body.classList) {
        document.body.classList.toggle('accessibility-large-text', fontScale === 'large');
        document.body.classList.toggle('accessibility-reduced-motion', reducedMotion);
        document.body.classList.toggle('accessibility-high-contrast', highContrast);
    }
    const fontScaleEl = document.getElementById('accessibilityFontScale');
    const reducedMotionEl = document.getElementById('accessibilityReducedMotion');
    const highContrastEl = document.getElementById('accessibilityHighContrast');
    const hapticsEl = document.getElementById('accessibilityHaptics');
    const volumeEl = document.getElementById('soundVolume');
    const volumeLabel = document.getElementById('soundVolumeLabel');
    if (fontScaleEl) fontScaleEl.value = fontScale;
    if (reducedMotionEl) reducedMotionEl.checked = reducedMotion;
    if (highContrastEl) highContrastEl.checked = highContrast;
    if (hapticsEl) hapticsEl.checked = haptics;
    if (volumeEl) volumeEl.value = String(volume);
    if (volumeLabel) volumeLabel.textContent = `${volume}%`;
    Object.entries(effectValues).forEach(([id, checked]) => {
        const element = document.getElementById(id);
        if (element && 'checked' in element) element.checked = checked;
    });
    if (typeof setMusicEnabled === 'function') setMusicEnabled(effectValues.musicEnabled);
    if (typeof setSoundVolume === 'function') setSoundVolume(volume);
    if (typeof setSoundEffectEnabled === 'function') {
        setSoundEffectEnabled('dice', effectValues.soundDiceEnabled);
        setSoundEffectEnabled('coin', effectValues.soundCoinEnabled);
        setSoundEffectEnabled('build', effectValues.soundBuildEnabled);
        setSoundEffectEnabled('win', effectValues.soundWinEnabled);
    }
    if (reducedMotion && typeof stopConfetti === 'function') stopConfetti();
    return Object.freeze({ fontScale, reducedMotion, highContrast, haptics, volume, ...effectValues });
}

function onAccessibilitySettingsChange() {
    applyAccessibilitySettings({
        accessibilityFontScale: document.getElementById('accessibilityFontScale')?.value,
        accessibilityReducedMotion: document.getElementById('accessibilityReducedMotion')?.checked,
        accessibilityHighContrast: document.getElementById('accessibilityHighContrast')?.checked,
        accessibilityHaptics: document.getElementById('accessibilityHaptics')?.checked,
        hapticTurnEnabled: document.getElementById('hapticTurnEnabled')?.checked,
        hapticDiceEnabled: document.getElementById('hapticDiceEnabled')?.checked,
        hapticBuildEnabled: document.getElementById('hapticBuildEnabled')?.checked,
        hapticWinEnabled: document.getElementById('hapticWinEnabled')?.checked,
        soundVolume: document.getElementById('soundVolume')?.value,
        soundDiceEnabled: document.getElementById('soundDiceEnabled')?.checked,
        soundCoinEnabled: document.getElementById('soundCoinEnabled')?.checked,
        soundBuildEnabled: document.getElementById('soundBuildEnabled')?.checked,
        soundWinEnabled: document.getElementById('soundWinEnabled')?.checked,
        musicEnabled: document.getElementById('musicEnabled')?.checked,
    });
    saveSettings();
}

function loadSettings() {
    storageClientStorageFacade.access(storage => {
        const normalizeName = typeof normalizeLocalPlayerName === 'function'
            ? normalizeLocalPlayerName
            : ((name, index) => String(name || '').trim() || `プレイヤー${index + 1}`);
        const preferences = Object.fromEntries(StorageSettings.preferenceKeys.map(key => [key, storage.getItem(key)]));
        const values = StorageSettings.normalizeStoredSettings(preferences, normalizeName);
        GameSetupState.runtime.setSelectedCount(values.selectedCount);
        UiPlayerCount.applyView(
            document.getElementById('playerCount'),
            UiPlayerCount.buildView(values.selectedCount)
        );
        if (values.playerSettings) GameSetupState.runtime.setPlayerSettings(values.playerSettings);
        if (values.cpuSpeed) restoreCpuSpeedControl(values.cpuSpeed);
        UiTutorialSettings.runtime.replace(values);
        applyAccessibilitySettings(values);
    });
    syncTutorialControls();
    renderPlayerSettings();
}
