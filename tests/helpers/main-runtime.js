'use strict';

const vm = require('vm');
const { createStorage, loadScripts, makeElement } = require('./test-utils');

function loadMainRuntime(options = {}) {
    const elements = {
        playerCount: makeElement(),
        playerSettings: makeElement(),
        setupPresetName: makeElement(),
        setupPresetList: makeElement(),
        cpuSpeed: makeElement({ value: '1500' }),
        speedLabel: makeElement(),
        resumeSection: makeElement(),
        onlineResumeSection: makeElement(),
        cityCanvas: makeElement(),
        crashScreen: makeElement({
            querySelector(selector) { return selector === '[data-ui-action="reloadPage"]' ? elements.crashReloadBtn : null; },
        }),
        crashMessage: makeElement(),
        crashResumeBtn: makeElement(),
        crashReloadBtn: makeElement(),
        tabOnline: makeElement(),
        offlineNotice: makeElement(),
        pwaInstallBanner: makeElement(),
        pwaUpdateBanner: makeElement({ style: { display: 'none' } }),
        gameConnectivityPanel: makeElement({ style: { display: 'none' } }),
        onlineGameStatus: makeElement({ style: { display: 'none' } }),
        gameActivityStatus: makeElement({ style: { display: 'none' } }),
        gameActivityStatusLabel: makeElement(),
        gameActivityStatusElapsed: makeElement(),
        gameActivityStatusDetail: makeElement(),
        gameConnectionQuality: makeElement({ style: { display: 'none' } }),
        diceResult: makeElement(),
        diceResultAnnouncer: makeElement(),
        diceChoose: makeElement({
            addEventListener(name, handler) { eventHandlers[`diceChoose:${name}`] = handler; },
        }),
        pendingMenu: makeElement({
            addEventListener(name, handler) { eventHandlers[`pendingMenu:${name}`] = handler; },
        }),
        buildMenu: makeElement({
            addEventListener(name, handler) { eventHandlers[`buildMenu:${name}`] = handler; },
        }),
        players: makeElement({
            addEventListener(name, handler) { eventHandlers[`players:${name}`] = handler; },
        }),
        onlineCreateSubmitButton: makeElement(),
        onlineJoinSubmitButton: makeElement(),
        titleScreen: makeElement(),
        // The real title starts with the match surface explicitly hidden. Keep
        // PWA banner tests aligned with that initial DOM state.
        gameScreen: makeElement({ style: { display: 'none' } }),
    };

    const sentActions = [];
    const timeouts = [];
    const timeoutDelays = [];
    const alerts = [];
    const fetchCalls = [];
    const rlPreloadCalls = [];
    const consoleErrors = [];
    const testConsole = {
        log() {},
        warn(...args) { consoleErrors.push(args); },
        error(...args) { consoleErrors.push(args); },
    };
    const eventHandlers = {};
    const eventAddCounts = {};
    const counters = {
        renderOnlinePlayerSettings: 0,
        updateResumeButton: 0,
        loadSettings: 0,
        drawCitySkyline: 0,
        dismissTurnGreeting: 0,
        resumeGame: 0,
        render: 0,
    };
    const { storage: localStorageData, localStorage } = createStorage();
    if (options.pwaInstallDismissed) {
        localStorage.setItem('pwaInstallDismissed', '1');
    }

    const context = {
        console: testConsole,
        Math,
        counters,
        elements,
        eventHandlers,
        eventAddCounts,
        localStorageData,
        timeouts,
        timeoutDelays,
        alerts,
        sentActions,
        fetchCalls,
        rlPreloadCalls,
        consoleErrors,
        document: {
            body: makeElement(),
            getElementById(id) {
                if (!elements[id]) elements[id] = makeElement();
                return elements[id];
            },
            querySelector(selector) {
                return null;
            },
            querySelectorAll() { return []; },
            createElement() { return makeElement(); },
            addEventListener(name, handler) {
                eventAddCounts[`document:${name}`] = (eventAddCounts[`document:${name}`] || 0) + 1;
                eventHandlers[`document:${name}`] = handler;
            },
        },
        window: {
            innerWidth: 360,
            location: {
                href: 'https://example.test/play',
                origin: 'https://example.test',
                pathname: '/play',
                search: options.joinRoomId ? `?room=${options.joinRoomId}` : '',
                reload() { context.reloadCount = (context.reloadCount || 0) + 1; },
            },
            MACHIKORO_CLIENT_VERSION: 'test-version',
            // This lightweight harness uses partial GameManager doubles. Engine authority
            // integration is covered by game-engine-local-shadow.test.js.
            MACHIKORO_LOCAL_GAME_ENGINE_SHADOW_ENABLED: false,
            MACHIKORO_LOCAL_GAME_ENGINE_AUTHORITY_ENABLED: false,
            addEventListener(name, handler) {
                eventAddCounts[`window:${name}`] = (eventAddCounts[`window:${name}`] || 0) + 1;
                eventHandlers[name] = handler;
            },
            matchMedia() { return { matches: !!options.standalone }; },
        },
        navigator: { onLine: true, userAgent: options.userAgent || 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1' },
        localStorage,
        setTimeout(fn, delay) {
            timeouts.push(fn);
            timeoutDelays.push(delay);
            return timeouts.length;
        },
        clearTimeout() {},
        stopConfetti() { counters.stopConfetti = (counters.stopConfetti || 0) + 1; },
        playSound() {},
        showConfirm(message, cb) {
            if (typeof context.beforeConfirm === 'function') context.beforeConfirm(message);
            cb();
        },
        resetStatsRecorded() {},
        resetOnlineState() {},
        resetFullLog() {},
        renderOnlinePlayerSettings() { counters.renderOnlinePlayerSettings++; },
        updateResumeButton() { counters.updateResumeButton++; },
        loadSettings() { counters.loadSettings++; },
        syncTutorialControls() {},
        onToggleTutorial(enabled) { localStorage.setItem('tutorialEnabled', enabled ? 'true' : 'false'); },
        onChangeTutorialLevel(level) { localStorage.setItem('tutorialLevel', level); },
        render() { counters.render++; },
        dismissTurnGreeting() { counters.dismissTurnGreeting++; },
        switchTab(tab) { context.switchedTab = tab; },
        switchOnlineTab(tab) { context.switchedOnlineTab = tab; },
        scheduleCPU() {},
        saveSettings() {},
        updateDiceDisplay() {},
        rollRandomDie() { return 3; },
        sendAction(action, data) { sentActions.push({ action, data }); },
        saveGameState() {},
        saveUndoState() {},
        cancelAutoSkip() {},
        alert(message) { alerts.push(message); },
        showNotice(message) { alerts.push(message); },
        bcSelectCard(btn, inputId) {
            const group = btn.closest('.bc-chip-group');
            if (group) group.querySelectorAll('.bc-chip').forEach(b => {
                b.classList.remove('selected');
                if (typeof b.setAttribute === 'function') b.setAttribute('aria-pressed', 'false');
            });
            btn.classList.add('selected');
            if (typeof btn.setAttribute === 'function') btn.setAttribute('aria-pressed', 'true');
            context.document.getElementById(inputId).value = btn.dataset.idx;
        },
        fetch(url, options) {
            fetchCalls.push({ url, options });
            return Promise.resolve({ ok: true, json: () => Promise.resolve({ hash: 'test' }) });
        },
        io() { return { on() {}, emit() {}, disconnect() {} }; },
        enabledCards: new Set(),
        enabledLandmarks: new Set(),
        marketRule: 'standard',
        replaceEnabledCardSelection(values) {
            context.enabledCards = new Set(values);
            return context.enabledCards;
        },
        replaceEnabledLandmarkSelection(values) {
            context.enabledLandmarks = new Set(values);
            return context.enabledLandmarks;
        },
        replaceMarketRuleSelection(value) {
            context.marketRule = value === 'ten-type' ? 'ten-type' : 'standard';
            return context.marketRule;
        },
        getEnabledCardSelection() { return new Set(context.enabledCards); },
        getEnabledLandmarkSelection() { return new Set(context.enabledLandmarks); },
        GameSelectionState: {
            runtime: {
                snapshot() {
                    return {
                        enabledCards: [...context.enabledCards],
                        enabledLandmarks: [...context.enabledLandmarks],
                        marketRule: context.marketRule,
                    };
                },
            },
        },
        isOnlineGame: false,
        isReplaying: false,
        ...(typeof options.onlineReconnectInputBlocked === 'boolean' ? {
            isOnlineReconnectInputBlocked() {
                counters.onlineReconnectInputBlockedCalls = (counters.onlineReconnectInputBlockedCalls || 0) + 1;
                return options.onlineReconnectInputBlocked;
            },
        } : {}),
        myPlayerIndex: 0,
        winSoundPlayed: false,
        LOG_TYPES: { SYSTEM: 'system', GAIN: 'gain', BUILD: 'build' },
        CARD_CATEGORIES: { MAJOR: '大施設' },
        GAME_PHASES: {
            ROLL: 'roll',
            SELECT_DICE: 'selectDice',
            REROLL_CONFIRM: 'rerollConfirm',
            HARBOR_CHOICE: 'harborChoice',
            PENDING: 'pending',
            BUILD: 'build',
        },
        GAME_ACTIONS: {
            ROLL_DICE: 'rollDice',
            SELECT_DICE: 'selectDice',
            REROLL_DICE: 'rerollDice',
            SKIP_REROLL: 'skipReroll',
            RESOLVE_HARBOR: 'resolveHarbor',
            RESOLVE_TV: 'resolveTV',
            RESOLVE_BUSINESS: 'resolveBusiness',
            RESOLVE_CLEANING: 'resolveCleaning',
            RESOLVE_MOVER: 'resolveMover',
            RESOLVE_RENOVATION: 'resolveRenovation',
            RESOLVE_IT: 'resolveIT',
            BUILD_CARD: 'buildCard',
            BUILD_LANDMARK: 'buildLandmark',
            NEXT_TURN: 'nextTurn',
            UNDO_BUILD: 'undoBuild',
        },
        LANDMARK_NAMES: {
            STATION: '駅',
            AIRPORT: '空港',
            YAKUSHO: '役所',
        },
        Player: {
            landmarkNames() { return ['駅', 'ショッピングモール', '遊園地', '電波塔', '港', '空港']; },
            landmarkCost() { return 4; },
        },
        CPU: class CPU {
            constructor(difficulty, options) {
                this.difficulty = difficulty;
                this.options = options;
            }
        },
        GameManager: class GameManager {
            static pendingActionsFor(game) {
                if (!game) return [];
                if (game.pendingIT) return [{ action: 'resolveIT', field: 'pendingIT', count: 1 }];
                if (game.phase !== 'pending') return [];
                const actions = [];
                const addPending = (field, action) => {
                    if (game[field] > 0) actions.push({ action, field, count: game[field] });
                };
                addPending('pendingTV', 'resolveTV');
                addPending('pendingBusiness', 'resolveBusiness');
                addPending('pendingCleaning', 'resolveCleaning');
                addPending('pendingMover', 'resolveMover');
                addPending('pendingRenovation', 'resolveRenovation');
                return actions;
            }
            static nextPendingActionFor(game) {
                return GameManager.pendingActionsFor(game)[0] || null;
            }
            static allowedActionsFor(game) {
                if (game.pendingIT || game.phase === 'pending') {
                    return new Set(GameManager.pendingActionsFor(game).map(pending => pending.action));
                }
                return new Set({
                    roll: ['rollDice'],
                    selectDice: ['selectDice'],
                    rerollConfirm: ['rerollDice', 'skipReroll'],
                    harborChoice: ['resolveHarbor'],
                    build: ['buildCard', 'buildLandmark', 'nextTurn', 'undoBuild'],
                }[game.phase] || []);
            }
            constructor(count) {
                this.players = Array.from({ length: count }, (_, i) => ({
                    name: `P${i + 1}`,
                    coins: 0,
                    cards: [],
                    landmarks: { 駅: false, 空港: false, 役所: false },
                    countCard() { return 0; },
                }));
                this.currentPlayerIndex = 0;
                this.phase = 'build';
                this.pendingRenovation = 0;
                this.builtThisTurn = false;
            }
            currentPlayer() { return this.players[this.currentPlayerIndex]; }
            nextTurn() { this.currentPlayerIndex = (this.currentPlayerIndex + 1) % this.players.length; }
            selectDiceCount(useTwo, d1, d2, tunaDice) {
                this.selectedDice = { useTwo, d1, d2, tunaDice };
            }
            buildCard(card) {
                this.builtCard = card.name;
                this.builtThisTurn = true;
                return true;
            }
            checkWinner() { return null; }
            addLog() {}
        },
        CARDS: [
            { name: '麦畑', cost: 1, color: 'blue' },
            { name: '鉱山', cost: 6, color: 'green' },
            { name: 'スタジアム', cost: 6, color: 'purple' },
        ],
        SHOP_STOCK: {},
        getInitialCardStock(card, playerCount) {
            return card.color === 'purple' ? playerCount : 6;
        },
        getShopStockCount(shopStock, card) {
            return shopStock?.[card.name] || 0;
        },
        setShopStockCount(shopStock, card, count) {
            shopStock[card.name] = count;
            return true;
        },
        decrementShopStock(shopStock, card) {
            if ((shopStock?.[card.name] || 0) <= 0) return false;
            shopStock[card.name]--;
            return true;
        },
        drawCitySkyline() { counters.drawCitySkyline++; },
        resumeGame() { counters.resumeGame++; },
        RLModelPortfolio: {
            supportsPlayerCount(playerCount) { return Number(playerCount) <= 10; },
            createRandomCpu(options) { return { difficulty: 'rl', options }; },
            preloadEligibleModels(playerCount, options) {
                rlPreloadCalls.push({ playerCount, options });
                return Promise.resolve([]);
            },
        },
    };
    if (options.throwStorageAccess) {
        Object.defineProperty(context, 'localStorage', {
            configurable: true,
            get() { throw new Error('storage blocked'); },
        });
    }
    context.global = context;
    vm.createContext(context);

    loadScripts(context, [
        'js/clientStorage.js',
        'js/appShellStorage.js',
        'js/clientCheckpoint.js',
        'js/clientReporting.js',
        'js/clientReportingTransport.js',
        'js/retryTimer.js',
        'js/appShellClientReportingRuntime.js',
        'js/lifecycleNotify.js',
        'js/lifecycleRuntime.js',
        'js/lifecycleTransport.js',
        'js/clientEventRuntime.js',
        'js/uiWatchdog.js',
        'js/uiDomSnapshot.js',
        'js/uiRecoveryEffects.js',
        'js/uiWatchdogAsyncRecovery.js',
        'js/uiMarketTarget.js',
        'js/uiWatchdogRecoveryRuntime.js',
        'js/appShellUiLockRuntime.js',
        'js/appShellComposition.js',
        'js/appShellRuntimeEffects.js',
        'js/appShellObservationRuntime.js',
        'js/uiWatchdogMonitor.js',
        'js/uiWatchdogReporting.js',
        'js/uiWatchdogRuntime.js',
        'js/clientRuntimeSnapshot.js',
        'js/crashScreen.js',
        'js/crashScreenEffects.js',
        'js/appShellCrashRuntime.js',
        'js/actionContract.js',
        'js/gameSnapshot.js',
        'js/gameEngineRuntimeAdapter.js',
        'js/gameEngineDeterminism.js',
        'js/gameEngineAuthority.js',
        'js/gameEngineClientShadow.js',
        'js/localGameEngineRuntime.js',
        'js/cpuActionProposal.js',
        'js/cpuPendingResolution.js',
        'js/actionUiRegistry.js',
        'js/pwaShell.js',
        'js/appShellStartupRuntime.js',
        'js/uiTabView.js',
        'js/uiTabEffects.js',
        'js/cpuTournament.js',
        'js/uiCpuTournament.js',
        'js/appDiagnostics.js',
        'js/storageSettings.js',
        'js/gameSetupPresets.js',
        'js/appBackup.js',
        'js/roomQrCode.js',
        'js/undoPreview.js',
        'js/uiTurnPrivacy.js',
        'js/gameRuntimeState.js',
        'js/onlineRuntimeState.js',
        'js/appShell.js',
        'js/localPlayerSettings.js',
        'js/localGameStart.js',
        'js/localGameStartRuntime.js',
        'js/uiScreenFocus.js',
        'js/marketSupply.js',
        'js/localGameInitializer.js',
        'js/localGameRestartRuntime.js',
        'js/autoSkipPolicy.js',
        'js/mainAutoSkipRuntime.js',
        'js/pageActivationPolicy.js',
        'js/delayedHumanActionPolicy.js',
        'js/pageActivationRuntime.js',
        'js/cpuTuning.js',
        'js/cpuSchedulerState.js',
        'js/cpuTurnSchedulerRuntime.js',
        'js/cpuTurnStrategy.js',
        'js/cpuPhaseHandlers.js',
        'js/localActionPolicy.js',
        'js/mainHumanActionRuntime.js',
        'js/uiEventDelegation.js',
        'js/uiRangeControl.js',
        'js/uiPlayerCount.js',
        'js/mainUiEventRuntime.js',
        'js/citySkyline.js',
        'js/uiPlayerDisplay.js',
        'js/uiDiceDisplay.js',
        'js/uiGameStatusView.js',
        'js/uiGameStatusEffects.js',
        'js/gameSetupState.js',
        'js/uiTutorialSettings.js',
        'js/gameCoinTransaction.js',
        'js/uiWinner.js',
        'js/main.js',
    ]);
    vm.runInContext(`
        this.__test = {
            elements,
            eventHandlers,
            eventAddCounts,
            localStorageData,
            sentActions,
            alerts,
            fetchCalls,
            rlPreloadCalls,
            consoleErrors,
            flushTimeouts: () => { while (timeouts.length) timeouts.shift()(); },
            flushOneTimeout: () => { if (timeouts.length) timeouts.shift()(); },
            getTimeoutCount: () => timeouts.length,
            getLastTimeoutDelay: () => timeoutDelays[timeoutDelays.length - 1],
            setSelectedCount: (value) => { selectedCount = value; },
            getSelectedCount: () => selectedCount,
            setPlayerSettings: (value) => { playerSettings = value; },
            getPlayerSettings: () => playerSettings,
            setEnabledCards: (value) => { enabledCards = value; },
            setGame: (value) => { game = value; },
            getGame: () => game,
            getShopStock: () => SHOP_STOCK,
            setCpuPlayers: (value) => { cpuPlayers = value; },
            getCpuPlayers: () => cpuPlayers,
            setAutoSkipState: (pending, timeout) => {
                autoSkipScheduleController.finish();
                if (pending) autoSkipScheduleController.begin();
                autoSkipScheduleController.setTimer(timeout);
            },
            getAutoSkipPending: () => autoSkipScheduleController.isPending(),
            getCpuScheduleToken: () => cpuSchedulerStateController.snapshot().scheduleToken,
            getCpuSchedulerHealth: () => cpuTurnScheduler.getHealth(),
            scheduleCpuTurn: (reason) => cpuTurnScheduler.schedule(reason),
            canRunLocalHumanAction: (expectedPlayerIndex) => canRunLocalHumanAction(expectedPlayerIndex),
            isMainOnlineReconnectInputBlocked: () => isMainOnlineReconnectInputBlocked(),
            cancelCpuSchedule: (reason) => cpuTurnScheduler.cancel(reason),
            expireDelayedHumanAction: () => { pageActivationRuntime.setDelayedDeadline(0); },
            getDelayedHumanActionPending: () => pageActivationRuntime.isDelayedPending(),
            scheduleCPU: () => scheduleCPU(),
            cpuDo: (action, data, fallback) => cpuDo(action, data, fallback),
            updateGameActivityStatus: (now) => updateGameActivityStatus(now),
            updateGameActivityWatchdogStatus: (status, now) => updateGameActivityWatchdogStatus(status, now),
            counters,
        };
    `, context);
    context.__test.elements = elements;
    return context;
}

module.exports = { loadMainRuntime };
