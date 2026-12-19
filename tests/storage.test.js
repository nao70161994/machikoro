const assert = require('assert');
const vm = require('vm');
const MarketSupplyModule = require('../js/marketSupply');
const { createStorage, loadScripts, makeElement, runTest } = require('./helpers/test-utils');

function loadStorageRuntime(options = {}) {
    const { localStorage } = createStorage();
    const elements = {
        resumeSection: makeElement(),
        localSaveRemovalRetry: makeElement({ hidden: true }),
        onlineResumeSection: makeElement(),
        onlineResumeDescription: makeElement(),
        titleScreen: makeElement(),
        gameScreen: makeElement(),
        playerCount: makeElement(),
        speedLabel: makeElement(),
        cpuSpeed: makeElement({ value: '1500' }),
        accessibilityFontScale: makeElement({ value: 'standard' }),
        accessibilityReducedMotion: makeElement({ checked: false }),
        accessibilityHighContrast: makeElement({ checked: false }),
        accessibilityHaptics: makeElement({ checked: false }),
        hapticTurnEnabled: makeElement({ checked: true }),
        hapticDiceEnabled: makeElement({ checked: true }),
        hapticBuildEnabled: makeElement({ checked: true }),
        hapticWinEnabled: makeElement({ checked: true }),
        soundVolume: makeElement({ value: '100' }),
        soundVolumeLabel: makeElement(),
        soundDiceEnabled: makeElement({ checked: true }),
        soundCoinEnabled: makeElement({ checked: true }),
        soundBuildEnabled: makeElement({ checked: true }),
        soundWinEnabled: makeElement({ checked: true }),
        musicEnabled: makeElement({ checked: false }),
        onlineStatus: makeElement(),
    };
    const alerts = [];
    let confirmCount = 0;
    let marketRule = 'standard';
    const context = {
        console,
        localStorage,
        document: {
            body: makeElement(),
            getElementById(id) {
                if (!elements[id]) elements[id] = makeElement();
                return elements[id];
            },
        },
        window: {
            onlineJoinRoomPending: options.onlineFlowActive === true,
            MACHIKORO_CLIENT_VERSION: 'storage-build',
            MACHIKORO_LOCAL_SAVE_SCHEMA_WRITE_ENABLED:
                options.localSaveSchemaWriteEnabled === true,
        },
        elements,
        alerts,
        GameManager: class GameManager {
            constructor(count) {
                this.players = Array.from({ length: count }, () => ({
                    name: '',
                    coins: 3,
                    cards: [],
                    dormantCards: [],
                    landmarks: {},
                    itVentureCoins: 0,
                    hasYakusho: true,
                }));
                this.currentPlayerIndex = 0;
                this.phase = 'build';
                this.log = [];
                this.lastDiceResult = 0;
                this.lastDice1 = 0;
                this.lastDice2 = 0;
                this.builtThisTurn = false;
                this.pendingTV = 0;
                this.pendingBusiness = 0;
                this.pendingCleaning = 0;
                this.pendingMover = 0;
                this.pendingRenovation = 0;
                this.pendingIT = false;
                this.usedReroll = false;
                this.pendingTunaDice = null;
                this.turnCount = 0;
                this.hadAmusementParkAtRoll = false;
            }
            checkWinner() { return null; }
        },
        CPU: class CPU { constructor(difficulty, options = {}) { this.difficulty = difficulty; this.options = options; } },
        createCpuPlayer(difficulty, options = {}) {
            context.createdCpuPlayers.push({ difficulty, options });
            return { difficulty, options, createdByFactory: true };
        },
        Player: {
            landmarkNames() { return ['駅', 'ショッピングモール']; },
        },
        SHOP_STOCK: {},
        enabledCards: new Set(['麦畑']),
        enabledLandmarks: new Set(['駅', 'ショッピングモール']),
        replaceEnabledCardSelection(values) {
            context.enabledCards = new Set(values);
            return context.enabledCards;
        },
        replaceEnabledLandmarkSelection(values) {
            context.enabledLandmarks = new Set(values);
            return context.enabledLandmarks;
        },
        replaceMarketRuleSelection(value) {
            marketRule = value === 'ten-type' ? 'ten-type' : 'standard';
            return marketRule;
        },
        getEnabledCardSelection() { return new Set(context.enabledCards); },
        getEnabledLandmarkSelection() { return new Set(context.enabledLandmarks); },
        GameSelectionState: {
            runtime: {
                snapshot() {
                    return {
                        enabledCards: [...context.enabledCards],
                        enabledLandmarks: [...context.enabledLandmarks],
                        marketRule,
                    };
                },
            },
        },
        cpuPlayers: [],
        cpuSpeed: 1500,
        selectedCount: 2,
        playerSettings: [],
        tutorialEnabled: true,
        tutorialLevel: 'beginner',
        game: null,
        isOnlineGame: false,
        isReconnectingOnline: false,
        isRoomHost: false,
        myPlayerIndex: 0,
        myOriginalPlayerIndex: -1,
        myPlayerName: '',
        myRoomId: null,
        reconnectToken: '',
        socket: null,
        cpuScheduleInvalidationCount: 0,
        invalidateCpuScheduleChain() { return ++context.cpuScheduleInvalidationCount; },
        prevCoins: null,
        winSoundPlayed: false,
        undoState: null,
        CARD_NAME_BY_ID: { wheat_field: '麦畑', bakery: 'パン屋' },
        CARD_IDS: { WHEAT_FIELD: 'wheat_field', BAKERY: 'bakery' },
        CARDS: [
            { id: 'wheat_field', name: '麦畑', category: 'normal' },
            { id: 'bakery', name: 'パン屋', category: 'normal' },
            { id: 'stadium', name: 'スタジアム', category: 'major' },
        ],
        CARD_CATEGORIES: { NORMAL: 'normal', MAJOR: 'major' },
        getInitialCardStock(card, playerCount) {
            return card.category === 'major' ? playerCount : 6;
        },
        createCardByName(name) {
            if (['麦畑', 'パン屋'].includes(name)) return { name, category: 'normal' };
            if (name === 'スタジアム') return { name, category: 'major' };
            return null;
        },
        render() { context.renderCount = (context.renderCount || 0) + 1; },
        scheduleCPU() { context.scheduleCount = (context.scheduleCount || 0) + 1; },
        cancelAutoSkip() {},
        initSocket() {
            context.socket = {
                emit(name, payload) { context.emits.push({ name, payload }); },
            };
            return true;
        },
        _emitOnlineRejoinRequest(session) {
            context.rejoinRequests.push(Object.assign({}, session));
            context.socket.emit('rejoinRoom', context.OnlinePayloadApi.buildRejoin(
                session,
                context.window.MACHIKORO_CLIENT_VERSION
            ));
            return true;
        },
        resetOnlineState() { context.resetOnlineStateCalls = (context.resetOnlineStateCalls || 0) + 1; },
        setOnlineReconnectLegacyFlag(value) {
            context.reconnectFlagWrites.push(value === true);
            context.isReconnectingOnline = value === true;
            return context.isReconnectingOnline;
        },
        cancelDelayedHumanAction() { context.cancelDelayedHumanActionCalls = (context.cancelDelayedHumanActionCalls || 0) + 1; },
        resetUiLocksForGameReset(reason) { context.resetUiLocksForGameResetCalls = (context.resetUiLocksForGameResetCalls || 0) + 1; context.resetUiLocksReason = reason; },
        switchTab(tab) { context.switchedTab = tab; },
        updateResumeButton: null,
        syncTutorialControls() {},
        renderPlayerSettings() { context.renderPlayerSettingsCalls = (context.renderPlayerSettingsCalls || 0) + 1; },
        stopConfetti() { context.stopConfettiCalls = (context.stopConfettiCalls || 0) + 1; },
        setSoundEffectEnabled(type, enabled) {
            context.soundEffectCalls = context.soundEffectCalls || [];
            context.soundEffectCalls.push([type, enabled]);
        },
        sendAction(name, payload) { context.sentActions.push({ name, payload }); },
        showConfirm(message, cb) { confirmCount++; context.confirmMessages.push(message); cb(); },
        alert(message) { alerts.push(message); },
        showNotice(message) { alerts.push(message); },
        emits: [],
        rejoinRequests: [],
        sentActions: [],
        confirmMessages: [],
        createdCpuPlayers: [],
        reconnectFlagWrites: [],
    };
    context.global = context;
    vm.createContext(context);
    loadScripts(context, ['js/marketSupply.js', 'js/gameSnapshot.js', 'js/localSaveRepository.js', 'js/localSaveRuntime.js', 'js/clientStorage.js', 'js/onlineStorage.js', 'js/onlineRestoreMetadata.js', 'js/onlinePayload.js', 'js/snapshotInventoryValidation.js', 'js/dicePresentation.js', 'js/savedGameValidation.js', 'js/storageSettings.js', 'js/localResumePolicy.js', 'js/localResumePreloadState.js', 'js/uiPlayerDisplay.js', 'js/localResumeView.js', 'js/localResumeEffects.js', 'js/localResumePreloadRuntime.js', 'js/storedOnlineReconnect.js', 'js/gameSetupState.js', 'js/gameRuntimeState.js', 'js/onlineRuntimeState.js', 'js/uiTutorialSettings.js', 'js/uiScreenFocus.js', 'js/uiPlayerCount.js', 'js/uiRangeControl.js', 'js/undoPreview.js', 'js/storage.js']);
    context.OnlineRuntimeState.runtime.restoreIdentity({
        isRoomHost: false,
        playerName: '',
        roomId: null,
        originalPlayerIndex: -1,
        playerIndex: 0,
        reconnectToken: '',
    });
    context.OnlinePayloadApi = vm.runInContext('OnlinePayload', context);
    vm.runInContext(`
        this.__test = {
            elements,
            alerts,
            getGame: () => game,
            getConfirmCount: () => ${confirmCount},
            setGame(value) { game = value; },
            setUndoState(value) { undoState = value; },
            getUndoState: () => undoState,
            getCpuPlayers: () => cpuPlayers,
            getPlayerSettings: () => playerSettings,
            getSelectedCount: () => selectedCount,
            getShopStock: () => SHOP_STOCK,
            getCancelDelayedHumanActionCalls: () => (typeof cancelDelayedHumanActionCalls !== 'undefined' ? cancelDelayedHumanActionCalls : 0),
            getResetOnlineStateCalls: () => (typeof resetOnlineStateCalls !== 'undefined' ? resetOnlineStateCalls : 0),
            getResetUiLocksForGameResetCalls: () => (typeof resetUiLocksForGameResetCalls !== 'undefined' ? resetUiLocksForGameResetCalls : 0),
            getResetUiLocksReason: () => (typeof resetUiLocksReason !== 'undefined' ? resetUiLocksReason : ''),
            getReconnectFlagWrites: () => reconnectFlagWrites.slice(),
        };
    `, context);
    return context;
}

function makeSavedGameState(overrides = {}) {
    return Object.assign({
        players: [
            { name: 'P1', coins: 3, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
        ],
        currentPlayerIndex: 0,
        phase: 'build',
        log: [],
        lastDiceResult: 0,
        lastDice1: 0,
        lastDice2: 0,
        builtThisTurn: false,
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
        usedReroll: false,
        pendingTunaDice: null,
        turnCount: 0,
        hadAmusementParkAtRoll: false,
        shopStock: {},
        cpuSettings: [{ difficulty: 'expert' }, { difficulty: 'rl' }],
        cpuSpeed: 1500,
        enabledCardsList: ['麦畑'],
        enabledLandmarksList: ['駅', 'ショッピングモール'],
    }, overrides);
}

runTest('local resume pendingはtyped preload runtimeだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '..', 'js/storage.js'), 'utf8');
    assert.strictEqual(source.includes('let localResumePending'), false);
    assert.ok(source.includes('LocalResumePreloadState.create()'));
    assert.ok(source.includes('LocalResumePreloadRuntime.create('));
    assert.ok(source.includes('localResumePreloadRuntime.snapshot().pending'));
});

runTest('storage reconnect flag adapterはonlineの単一write境界へ委譲する', () => {
    const rt = loadStorageRuntime();
    assert.strictEqual(rt.setStorageOnlineReconnectLegacyFlag(true), true);
    assert.strictEqual(rt.setStorageOnlineReconnectLegacyFlag(false), false);
    assert.deepStrictEqual(Array.from(rt.__test.getReconnectFlagWrites()), [true, false]);
});

runTest('storage updateResumeButton はローカルとオンラインの再開表示を切り替える', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('savedGame', '{"ok":true}');
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: 'room-1',
        playerIndex: 0,
        playerName: 'P1',
        reconnectToken: 'token-1',
    }));

    rt.updateResumeButton();

    assert.strictEqual(rt.elements.resumeSection.style.display, 'flex');
    assert.strictEqual(rt.elements.onlineResumeSection.style.display, 'block');
    assert.strictEqual(rt.elements.onlineResumeDescription.textContent, '🌐 P1 として ROOM-1 に再接続できます');
});

runTest('storage 再開欄は保存世代ごとに同名の手番を区別する', () => {
    const rt = loadStorageRuntime();
    const latest = makeSavedGameState({ currentPlayerIndex: 1 });
    latest.players.forEach(player => { player.name = '空'; });
    const previous = { ...latest, currentPlayerIndex: 0 };
    rt.localStorage.setItem('savedGame', JSON.stringify(latest));
    rt.localStorage.setItem('savedGameHistoryV1', JSON.stringify([{ state: previous }]));
    rt.updateResumeButton();
    const details = rt.elements.localResumeMarketDetails;
    assert.match(details.textContent, /参加者 席1 · 空 \/ 席2 · 空/);
    assert.match(details.textContent, /席2 · 空の手番/);
    assert.strictEqual(rt.onChangeLocalSaveGeneration(1), true);
    assert.match(details.textContent, /席1 · 空の手番/);
});

runTest('storage 保存世代変更は選択した市場ルールと進行情報だけを更新する', () => {
    const rt = loadStorageRuntime();
    const latest = makeSavedGameState({ turnCount: 9, marketSupply: {
        mode: 'standard', seed: 0, targetTypeCount: 0, deck: [],
    } });
    const shopStock = {};
    const marketSupply = MarketSupplyModule.initialize({
        mode: MarketSupplyModule.MODES.TEN_TYPE,
        seed: 1,
        cards: rt.CARDS,
        enabledCardNames: rt.CARDS.map(card => card.name),
        playerCount: 2,
        shopStock,
        initialStock: rt.getInitialCardStock,
    });
    marketSupply.refillSequence = 2;
    const previous = makeSavedGameState({
        turnCount: 5,
        players: ['P1', 'P2'].map(name => ({
            name, coins: 3, cards: ['麦畑', 'パン屋'], dormantIndices: [], landmarks: {},
            itVentureCoins: 0, hasYakusho: true,
        })),
        enabledCardsList: rt.CARDS.map(card => card.name),
        shopStock,
        marketSupply,
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(latest));
    rt.localStorage.setItem('savedGameHistoryV1', JSON.stringify([{ state: previous }]));

    assert.strictEqual(rt.onChangeLocalSaveGeneration(1), true);
    assert.strictEqual(
        rt.elements.localResumeMarketDetails.textContent,
        `🏪 公式10種類市場・2人対戦\n参加者 P1 / P2\n6ターン目・P1の手番（3コイン・施設2枚・目標0/2）\n補充2回・山札${marketSupply.deck.length}枚${marketSupply.deck.length <= 10 ? '・残りわずか' : ''}`
    );
    assert.strictEqual(rt.onChangeLocalSaveGeneration(2), false);
    assert.strictEqual(
        rt.elements.localResumeMarketDetails.textContent,
        '選択した保存データを読み込めません'
    );
});

runTest('storage updateResumeButton は壊れたオンライン再接続データを表示しない', () => {
    const rt = loadStorageRuntime();
    rt.elements.onlineResumeDescription.textContent = '🌐 P1 として room-1 に再接続できます';
    rt.localStorage.setItem('onlineSession', '{broken');

    rt.updateResumeButton();

    assert.strictEqual(rt.elements.onlineResumeSection.style.display, 'none');
    assert.strictEqual(rt.elements.onlineResumeDescription.textContent, '🌐 オンラインゲームが中断されました');
});

runTest('storage updateResumeButton は型不正なオンライン再接続データを表示しない', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: 'room-1',
        playerIndex: -1,
        playerName: 'P1',
        reconnectToken: 'token-1',
    }));

    rt.updateResumeButton();

    assert.strictEqual(rt.elements.onlineResumeSection.style.display, 'none');
});

runTest('storage reconnectOnline はSocket.IO初期化失敗時に部分適用したオンライン状態を戻す', () => {
    const rt = loadStorageRuntime();
    rt.initSocket = () => false;
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: 'room-1',
        playerIndex: 1,
        playerName: 'P2',
        reconnectToken: 'token-1',
        isRoomHost: true,
    }));

    rt.reconnectOnline();

    assert.strictEqual(rt.isReconnectingOnline, false);
    assert.strictEqual(rt.isRoomHost, false);
    assert.strictEqual(rt.myPlayerName, '');
    assert.strictEqual(rt.myRoomId, null);
    assert.strictEqual(rt.myOriginalPlayerIndex, -1);
    assert.strictEqual(rt.myPlayerIndex, -1);
    assert.strictEqual(rt.reconnectToken, '');
    assert.deepStrictEqual(rt.emits, []);
});

runTest('storage reconnectOnline は有効な再接続データを一時的な実行時例外で削除しない', () => {
    const rt = loadStorageRuntime();
    const session = {
        roomId: 'room-1',
        playerIndex: 1,
        playerName: 'P2',
        reconnectToken: 'token-1',
        isRoomHost: true,
    };
    rt.localStorage.setItem('onlineSession', JSON.stringify(session));
    rt.localStorage.setItem('onlineActionLog', '[]');
    rt.initSocket = () => { throw new Error('temporary socket failure'); };

    rt.reconnectOnline();

    assert.strictEqual(rt.localStorage.getItem('onlineSession'), JSON.stringify(session));
    assert.strictEqual(rt.localStorage.getItem('onlineActionLog'), '[]');
    assert.strictEqual(rt.isReconnectingOnline, false);
    assert.strictEqual(rt.myRoomId, null);
    assert.deepStrictEqual(rt.alerts, ['再接続処理に失敗しました。もう一度お試しください']);
});

runTest('storage reconnectOnline はオンライン再接続データの空白を正規化して送る', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: ' ROOM1 ',
        playerIndex: 1,
        playerName: ' P2 ',
        reconnectToken: ' token-1 ',
    }));

    rt.reconnectOnline();

    assert.strictEqual(rt.emits[0].payload.roomId, 'ROOM1');
    assert.strictEqual(rt.emits[0].payload.playerName, 'P2');
    assert.strictEqual(rt.emits[0].payload.reconnectToken, 'token-1');
    assert.strictEqual(rt.emits[0].payload.clientVersion, 'storage-build');
    assert.strictEqual(rt.rejoinRequests.length, 1);
    assert.strictEqual(rt.rejoinRequests[0].roomId, 'ROOM1');
});

runTest('storage deleteSavedGame は確認後に savedGame を削除する', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('savedGame', '{"ok":true}');
    rt.localStorage.setItem('savedGameV1', '{"schemaVersion":1,"snapshot":{}}');

    rt.localStorage.setItem('savedGameHistoryV1', JSON.stringify([{ state: makeSavedGameState() }]));
    rt.deleteSavedGame();
    assert.match(rt.confirmMessages[0], /最新の保存と過去の履歴がすべて消えます/);
    assert.strictEqual(rt.localStorage.getItem('savedGameHistoryV1'), null);

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.localStorage.getItem('savedGameV1'), null);
    assert.strictEqual(rt.elements.resumeSection.style.display, 'none');
    assert.strictEqual(rt.elements.localSaveRemovalRetry.hidden, true);
    assert.deepStrictEqual(rt.alerts, []);
});

runTest('storage 保存削除の一部失敗は残った最新・履歴・単独の複製を区別し、再削除できる', () => {
    const keys = ['savedGame', 'savedGameV1', 'savedGameHistoryV1'];
    for (const blocked of keys) {
        const rt = loadStorageRuntime({ localSaveSchemaWriteEnabled: true });
        const repo = rt.getLocalSaveRepository();
        repo.save(makeSavedGameState({ turnCount: 3 }));
        repo.save(makeSavedGameState({ turnCount: 9 }));
        const remove = rt.localStorage.removeItem;
        const attempted = [];
        rt.localStorage.removeItem = key => {
            attempted.push(key);
            if (key === blocked) throw new Error('blocked');
            remove(key);
        };
        rt.deleteSavedGame();
        assert.deepStrictEqual(attempted, keys);
        for (const key of keys) assert.strictEqual(rt.localStorage.getItem(key) !== null, key === blocked);
        const resumable = blocked !== 'savedGameV1';
        assert.strictEqual(rt.elements.resumeSection.style.display, resumable ? 'flex' : 'none');
        assert.strictEqual(rt.elements.localSaveRemovalRetry.hidden, resumable);
        assert.match(rt.alerts[0], /削除を確認できません/);
        if (resumable) {
            const history = blocked === 'savedGameHistoryV1';
            assert.match(rt.alerts[0], /残った対戦は再開できます/);
            assert.strictEqual(rt.elements.localSaveGeneration.value, history ? '1' : '0');
            assert.strictEqual(rt.elements.localSaveGenerationLabel.style.display, history ? 'flex' : 'none');
            assert.strictEqual(rt.resumeGame(), true);
            assert.strictEqual(rt.__test.getGame().turnCount, history ? 3 : 9);
        } else {
            assert.match(rt.alerts[0], /再開できる対戦は見つかりません/);
            assert.strictEqual(rt.elements.localSaveGeneration.value, '');
            assert.strictEqual(rt.resumeGame(), false);
            rt.localStorage.removeItem = remove;
            rt.deleteSavedGame();
            assert.strictEqual(rt.elements.localSaveRemovalRetry.hidden, true);
            assert.strictEqual(rt.localStorage.getItem(blocked), null);
        }
    }
});

runTest('storage 削除確認中にモデルの読み込みが完了しても保存対戦を再開しない', async () => {
    const rt = loadStorageRuntime();
    let finish, confirm;
    rt.RLModelPortfolio = {
        eligibleLoadState: () => ({ status: 'idle' }),
        preloadEligibleModels: () => new Promise(resolve => { finish = resolve; }),
    };
    rt.showConfirm = (message, accept) => { confirm = accept; };
    rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState()));
    assert.strictEqual(rt.resumeGame(), true);
    rt.deleteSavedGame();
    assert.strictEqual(rt.elements.btnResume.disabled, false);
    finish([]);
    await Promise.resolve();
    await Promise.resolve();
    assert.strictEqual(rt.elements.btnResume.disabled, false);
    assert.strictEqual(rt.renderCount || 0, 0);
    assert.ok(rt.localStorage.getItem('savedGame'));
    confirm();
    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
});

runTest('storage deleteOnlineSession は確認後に onlineSession と復元bundleを削除する', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('onlineSession', '{"ok":true}');
    rt.localStorage.setItem('onlineSession:room:ROOM01', '{"ok":true}');
    rt.localStorage.setItem('onlineGameStart', '{"ok":true}');
    rt.localStorage.setItem('onlineActionLog', '[]');
    rt.localStorage.setItem('onlineStateSnapshot', '{"ok":true}');
    rt.localStorage.setItem('onlinePendingAction', '{"ok":true}');
    rt.localStorage.setItem('onlineRestoreRoomIndex', '[{"roomId":"ROOM01"}]');
    rt.localStorage.setItem('onlineGameStart:room:ROOM01', '{"ok":true}');
    rt.localStorage.setItem('onlineActionLog:room:ROOM01', '[]');
    rt.localStorage.setItem('onlineStateSnapshot:room:ROOM01', '{"ok":true}');
    rt.localStorage.setItem('onlinePendingAction:room:ROOM01', '{"ok":true}');
    rt.localStorage.setItem('onlineGameStart:room:ROOM02', '{"ok":true}');

    rt.localStorage.setItem('onlineRestoreBundleStatus:room:ROOM02', '{}');
    rt.deleteOnlineSession();
    assert.strictEqual(rt.localStorage.getItem('onlineRestoreBundleStatus:room:ROOM02'), null);

    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineSession:room:ROOM01'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineActionLog'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineStateSnapshot'), null);
    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineRestoreRoomIndex'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart:room:ROOM01'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineActionLog:room:ROOM01'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineStateSnapshot:room:ROOM01'), null);
    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction:room:ROOM01'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart:room:ROOM02'), null);
    assert.strictEqual(rt.elements.onlineResumeSection.style.display, 'none');
});

runTest('storage deleteOnlineSession は再接続待ちを解除してPWA更新を再評価する', () => {
    const rt = loadStorageRuntime();
    const calls = [];
    rt.localStorage.setItem('onlineSession', '{"ok":true}');
    rt.resetOnlineState = () => calls.push('reset');
    rt.onlineDomEffects = { setStatusText: message => calls.push(message) };
    rt.refreshPwaUpdateState = () => {
        assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
        calls.push('refresh');
    };
    rt.deleteOnlineSession();
    assert.deepStrictEqual(calls, ['reset', 'オンライン待機室から退出しました', 'refresh']);
    rt.isOnlineGame = true;
    calls.length = 0;
    rt.deleteOnlineSession();
    assert.deepStrictEqual(calls, ['refresh']);
});

runTest('storage reconnectOnline は壊れたセッションを破棄して alert する', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('onlineSession', '{broken');
    rt.localStorage.setItem('onlineGameStart', '{"ok":true}');

    const preserved = ['onlineSession:room:ROOM02', 'onlineActionLog:room:ROOM02', 'onlineRestoreRoomIndex'];
    for (const key of preserved) rt.localStorage.setItem(key, '[]');
    rt.reconnectOnline();
    for (const key of preserved) assert.strictEqual(rt.localStorage.getItem(key), '[]');

    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart'), null);
    assert.strictEqual(rt.elements.onlineResumeSection.style.display, 'none');
    assert.deepStrictEqual(rt.alerts, ['再接続データの読み込みに失敗しました']);
});

runTest('storage reconnectOnline は必須項目が欠けたセッションを送信しない', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: 'room-1',
        playerIndex: 0,
        playerName: 'P1',
    }));

    rt.reconnectOnline();

    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.deepStrictEqual(rt.emits, []);
    assert.deepStrictEqual(rt.alerts, ['再接続データの読み込みに失敗しました']);
});

runTest('storage reconnectOnline はCPU復元を行わず再接続だけ送る', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: 'room-1',
        playerIndex: 1,
        playerName: 'P2',
        reconnectToken: 'token-1',
        isRoomHost: true,
    }));

    rt.reconnectOnline();

    assert.deepStrictEqual(rt.createdCpuPlayers, []);
    assert.strictEqual(rt.switchedTab, 'online');
    assert.strictEqual(rt.emits.length, 1);
    assert.strictEqual(rt.emits[0].name, 'rejoinRoom');
    assert.strictEqual(rt.emits[0].payload.roomId, 'ROOM-1');
    assert.strictEqual(rt.emits[0].payload.playerIndex, 1);
    assert.strictEqual(rt.emits[0].payload.playerName, 'P2');
    assert.strictEqual(rt.emits[0].payload.reconnectToken, 'token-1');
});

runTest('storage saveGameState は共有serializerで既存localStorage shapeを維持する', () => {
    const rt = loadStorageRuntime();
    const game = new rt.GameManager(2);
    game.players[0].name = 'Alice';
    game.log = [{ text: 'saved' }];
    rt.__test.setGame(game);
    rt.cpuPlayers = [null, { difficulty: 'normal', modelId: null }];

    rt.saveGameState();

    const state = JSON.parse(rt.localStorage.getItem('savedGame'));
    assert.strictEqual(Object.prototype.hasOwnProperty.call(state, 'schemaVersion'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(state, 'undoState'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(state, 'actionSeq'), false);
    assert.strictEqual(state.players[0].name, 'Alice');
    assert.deepStrictEqual(state.log, [{ text: 'saved' }]);
    assert.deepStrictEqual(state.cpuSettings, [null, { difficulty: 'normal', rlModelId: null }]);
    assert.strictEqual(state.cpuSpeed, 1500);
    assert.deepStrictEqual(state.enabledCardsList, ['麦畑']);
    assert.deepStrictEqual(state.enabledLandmarksList, ['駅', 'ショッピングモール']);
});

runTest('storage saveGameState はflag有効時もlegacyを維持してv1 shadowを併記する', () => {
    const rt = loadStorageRuntime({ localSaveSchemaWriteEnabled: true });
    const game = new rt.GameManager(2);
    game.players[0].name = 'DualWrite';
    rt.__test.setGame(game);

    rt.saveGameState();

    const legacy = JSON.parse(rt.localStorage.getItem('savedGame'));
    const versioned = JSON.parse(rt.localStorage.getItem('savedGameV1'));
    assert.strictEqual(legacy.players[0].name, 'DualWrite');
    assert.deepStrictEqual(
        versioned,
        JSON.parse(JSON.stringify(rt.GameSnapshot.createSnapshotEnvelope(legacy)))
    );
});

runTest('storage resumeGame は壊れたv1 shadowからlegacyへfallbackする', () => {
    const rt = loadStorageRuntime({ localSaveSchemaWriteEnabled: true });
    const legacy = makeSavedGameState({
        players: [
            { name: 'Fallback', coins: 7, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
            { name: 'Peer', coins: 3, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
        ],
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(legacy));
    rt.localStorage.setItem('savedGameV1', JSON.stringify({ schemaVersion: 99, snapshot: {} }));

    rt.resumeGame();

    assert.strictEqual(rt.__test.getGame().players[0].name, 'Fallback');
    assert.strictEqual(rt.__test.getGame().players[0].coins, 7);
    assert.deepStrictEqual(rt.alerts, []);
});

runTest('storage saveGameState はオンライン中にローカル保存しない', () => {
    const rt = loadStorageRuntime();
    rt.__test.setGame(new rt.GameManager(2));
    rt.isOnlineGame = true;

    rt.saveGameState();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
});

runTest('storage resumeGame は壊れた保存データを破棄して alert する', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('savedGame', '{broken');

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.elements.resumeSection.style.display, 'none');
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は不正または欠落した旧世代を選んでも最新と他世代を消さない', () => {
    for (const generationIndex of [1, 3]) {
        const rt = loadStorageRuntime();
        const latest = JSON.stringify(makeSavedGameState({ turnCount: 9 }));
        const history = JSON.stringify([
            { state: { invalid: true } },
            { state: makeSavedGameState({ turnCount: 7 }) },
        ]);
        rt.localStorage.setItem('savedGame', latest);
        rt.localStorage.setItem('savedGameHistoryV1', history);
        rt.elements.localSaveGeneration = makeElement({ value: String(generationIndex) });

        assert.strictEqual(rt.resumeGame(), false);
        assert.strictEqual(rt.localStorage.getItem('savedGame'), latest);
        assert.strictEqual(rt.localStorage.getItem('savedGameHistoryV1'), history);
        assert.strictEqual(rt.__test.getGame(), null);
        assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
        assert.strictEqual(rt.resumeGame({ generationIndex: 2 }), true);
        assert.strictEqual(rt.__test.getGame().turnCount, 7);
        assert.strictEqual(rt.resumeGame({ generationIndex: 0 }), true);
        assert.strictEqual(rt.__test.getGame().turnCount, 9);
    }
});

runTest('storage resumeGame は最新が壊れていても有効な旧世代を維持して再開候補にする', () => {
    for (const current of ['{broken', null]) {
        const rt = loadStorageRuntime();
        const history = JSON.stringify([
            { state: { invalid: true } },
            { state: makeSavedGameState({ turnCount: 7 }) },
        ]);
        if (current !== null) rt.localStorage.setItem('savedGame', current);
        rt.localStorage.setItem('savedGameHistoryV1', history);
        rt.localStorage.setItem('savedGameV1', JSON.stringify(
            rt.GameSnapshot.createSnapshotEnvelope(makeSavedGameState({ turnCount: 99 }))));

        assert.strictEqual(rt.resumeGame({ generationIndex: 0 }), false);
        assert.strictEqual(rt.localStorage.getItem('savedGame'), current);
        assert.strictEqual(rt.localStorage.getItem('savedGameHistoryV1'), history);
        assert.strictEqual(rt.elements.resumeSection.style.display, 'flex');
        assert.strictEqual(rt.elements.localSaveGeneration.value, '2');
        assert.strictEqual(rt.elements.localSaveGenerationLabel.style.display, 'flex');
        assert.ok(!rt.elements.localSaveGeneration.innerHTML.includes('value="0"'));
        assert.ok(!rt.elements.localSaveGeneration.innerHTML.includes('value="1"'));
        assert.strictEqual(rt.elements.localResumeMarketDetails.textContent, '🏪 通常市場・2人対戦\n参加者 P1 / P2\n8ターン目・P1の手番（3コイン・施設0枚・目標0/2）');
        assert.strictEqual(rt.resumeGame(), true);
        assert.strictEqual(rt.__test.getGame().turnCount, 7);
    }
});

runTest('storage resumeGame は巨大pending件数をhydrate前に拒否する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        phase: 'pending',
        pendingTV: 1000000000,
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    assert.strictEqual(rt.resumeGame(), false);

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.__test.getGame(), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame はpending phase外のIT解決状態をhydrate前に拒否する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({ phase: 'build', pendingIT: true });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    assert.strictEqual(rt.resumeGame(), false);

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.__test.getGame(), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は空またはIT混在のpending phaseをhydrate前に拒否する', () => {
    for (const overrides of [
        { phase: 'pending' },
        { phase: 'pending', pendingIT: true, pendingTV: 1 },
    ]) {
        const rt = loadStorageRuntime();
        rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState(overrides)));

        assert.strictEqual(rt.resumeGame(), false);
        assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
        assert.strictEqual(rt.__test.getGame(), null);
    }
});

runTest('storage resumeGame は解決対象が不足するpendingをhydrate前に拒否する', () => {
    const cases = [
        {
            pendingCleaning: 1,
            pendingActions: [{ action: 'resolveCleaning', field: 'pendingCleaning' }],
            players: [
                { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [0], landmarks: {} },
                { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
            ],
        },
        {
            pendingMover: 1,
            pendingActions: [{ action: 'resolveMover', field: 'pendingMover' }],
        },
        {
            pendingRenovation: 1,
            pendingActions: [{ action: 'resolveRenovation', field: 'pendingRenovation' }],
        },
        {
            pendingTV: 1,
            pendingRenovation: 2,
            pendingActions: [
                { action: 'resolveRenovation', field: 'pendingRenovation' },
                { action: 'resolveTV', field: 'pendingTV' },
                { action: 'resolveRenovation', field: 'pendingRenovation' },
            ],
            players: [
                { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: { 駅: true } },
                { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
            ],
        },
        {
            pendingTV: 1,
            pendingRenovation: 3,
            pendingActions: [
                { action: 'resolveRenovation', field: 'pendingRenovation' },
                { action: 'resolveRenovation', field: 'pendingRenovation' },
                { action: 'resolveTV', field: 'pendingTV' },
                { action: 'resolveRenovation', field: 'pendingRenovation' },
            ],
            players: [
                { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: {
                    駅: true, ショッピングモール: true,
                } },
                { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
            ],
        },
    ];
    for (const pending of cases) {
        const rt = loadStorageRuntime();
        rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState({
            phase: 'pending',
            ...pending,
        })));

        assert.strictEqual(rt.resumeGame(), false);
        assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
        assert.strictEqual(rt.__test.getGame(), null);
        assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
    }
});

runTest('storage resumeGame は検証済みsaveを一時的なruntime例外で削除しない', () => {
    const rt = loadStorageRuntime();
    const serialized = JSON.stringify(makeSavedGameState());
    rt.localStorage.setItem('savedGame', serialized);
    const previousGame = new rt.GameManager(2);
    previousGame.players[0].name = 'Before resume';
    rt.__test.setGame(previousGame);
    rt.elements.titleScreen.style.display = 'block';
    rt.elements.gameScreen.style.display = 'none';
    rt.render = () => { throw new Error('temporary render failure'); };

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), serialized);
    assert.strictEqual(rt.elements.resumeSection.style.display, 'flex');
    assert.strictEqual(rt.elements.titleScreen.style.display, 'block');
    assert.strictEqual(rt.elements.gameScreen.style.display, 'none');
    assert.strictEqual(rt.__test.getGame(), previousGame);
    assert.strictEqual(rt.elements.btnResume.focused, true);
    assert.strictEqual(rt.__test.getResetUiLocksReason(), 'resume-game-rollback-ui-locks');
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame はonline active/reconnecting中にlocal saveへ切り替えない', () => {
    for (const onlineState of [
        { isOnlineGame: true, isReconnectingOnline: false },
        { isOnlineGame: false, isReconnectingOnline: true },
        { isOnlineGame: false, isReconnectingOnline: false, myRoomId: 'ABC123' },
    ]) {
        const rt = loadStorageRuntime();
        const serialized = JSON.stringify(makeSavedGameState());
        rt.localStorage.setItem('savedGame', serialized);
        rt.OnlineRuntimeState.runtime.setOnline(onlineState.isOnlineGame);
        rt.OnlineRuntimeState.runtime.setReconnecting(onlineState.isReconnectingOnline);
        if (onlineState.myRoomId) {
            rt.OnlineRuntimeState.runtime.acceptRoom({
                playerIndex: 0,
                roomId: onlineState.myRoomId,
                reconnectToken: 'token',
            });
        }

        assert.strictEqual(rt.resumeGame(), false);
        assert.strictEqual(rt.__test.getResetOnlineStateCalls(), 0);
        assert.strictEqual(rt.localStorage.getItem('savedGame'), serialized);
        assert.strictEqual(rt.__test.getGame(), null);
    }

    const pendingRt = loadStorageRuntime({ onlineFlowActive: true });
    const serialized = JSON.stringify(makeSavedGameState());
    pendingRt.localStorage.setItem('savedGame', serialized);
    assert.strictEqual(pendingRt.resumeGame(), false);
    assert.strictEqual(pendingRt.__test.getResetOnlineStateCalls(), 0);
    assert.strictEqual(pendingRt.localStorage.getItem('savedGame'), serialized);
});

runTest('storage resumeGame はv1 local-save envelopeをlegacyと同じ経路で復元する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        players: [
            { name: 'Versioned', coins: 9, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
            { name: 'LegacyPeer', coins: 3, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
        ],
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(rt.GameSnapshot.createSnapshotEnvelope(state)));

    rt.resumeGame();

    assert.strictEqual(rt.__test.getGame().players[0].name, 'Versioned');
    assert.strictEqual(rt.__test.getGame().players[0].coins, 9);
    assert.strictEqual(rt.localStorage.getItem('savedGame') !== null, true);
    assert.deepStrictEqual(rt.alerts, []);
});

runTest('storage resumeGame はunknown local-save schemaを破棄する', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('savedGame', JSON.stringify({
        schemaVersion: 2,
        snapshot: makeSavedGameState(),
    }));

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は古い非同期入力とUI lockを復元前にリセットする', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState()));

    rt.resumeGame();

    assert.strictEqual(rt.__test.getCancelDelayedHumanActionCalls(), 1);
    assert.strictEqual(rt.__test.getResetOnlineStateCalls(), 1);
    assert.strictEqual(rt.__test.getResetUiLocksForGameResetCalls(), 1);
    assert.strictEqual(rt.__test.getResetUiLocksReason(), 'resume-game-reset-ui-locks');
    assert.strictEqual(rt.elements.titleScreen.style.display, 'none');
    assert.strictEqual(rt.elements.gameScreen.style.display, 'block');
    assert.strictEqual(rt.elements.status.focused, true);
});

runTest('storage resumeGame はCPU復元で共通ファクトリを使う', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState({
        cpuSettings: [{ difficulty: 'expert' }, { difficulty: 'rl', rlModelId: 'fixed-model' }],
    })));

    let resets = 0;
    rt.resetStatsRecorded = () => resets++;
    assert.strictEqual(rt.resumeGame(), true);
    assert.strictEqual(resets, 1);
    assert.strictEqual(rt.__test.getSelectedCount(), 2);
    assert.strictEqual(rt.__test.getPlayerSettings()[1].rlModelId, 'fixed-model');


    assert.deepStrictEqual(rt.createdCpuPlayers.map(entry => entry.difficulty), ['expert', 'rl']);
    assert.deepStrictEqual(rt.createdCpuPlayers.map(entry => entry.options.playerCount), [2, 2]);
    assert.deepStrictEqual(Array.from(rt.createdCpuPlayers[0].options.expertOpponentDifficulties), ['expert', 'rl']);
    assert.strictEqual(rt.createdCpuPlayers[1].options.rlModelId, 'fixed-model');
    assert.strictEqual(rt.__test.getCpuPlayers()[1].createdByFactory, true);
});

runTest('storage resumeGame は共有hydrateで既存の全主要状態を復元する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        players: [
            {
                name: 'Alice', coins: 9, cards: ['麦畑'], dormantIndices: [0],
                landmarks: { 駅: true }, itVentureCoins: 4, hasYakusho: false,
            },
            {
                name: 'Bob', coins: 2, cards: [], dormantIndices: [],
                landmarks: {}, itVentureCoins: 0, hasYakusho: true,
            },
        ],
        currentPlayerIndex: 1,
        phase: 'pending',
        log: [{ type: 'system', message: 'restored' }],
        lastDiceResult: 8,
        lastDice1: 3,
        lastDice2: 5,
        builtThisTurn: true,
        pendingTV: 1,
        pendingActions: [{ action: 'resolveTV', field: 'pendingTV' }],
        pendingIT: false,
        usedReroll: true,
        pendingTunaDice: [3, 5],
        turnCount: 7,
        hadAmusementParkAtRoll: true,
        shopStock: { 麦畑: 4 },
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    const game = rt.__test.getGame();
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.strictEqual(game.phase, 'pending');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(game.log)), [{ type: 'system', message: 'restored' }]);
    assert.strictEqual(game.lastDiceResult, 8);
    assert.strictEqual(game.lastDice1, 3);
    assert.strictEqual(game.lastDice2, 5);
    assert.strictEqual(game.builtThisTurn, true);
    assert.strictEqual(game.pendingTV, 1);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(game.pendingActionQueue)), [
        { action: 'resolveTV', field: 'pendingTV' },
    ]);
    assert.strictEqual(game.pendingIT, false);
    assert.strictEqual(game.usedReroll, true);
    assert.deepStrictEqual(Array.from(game.pendingTunaDice), [3, 5]);
    assert.strictEqual(game.turnCount, 7);
    assert.strictEqual(game.hadAmusementParkAtRoll, true);
    assert.strictEqual(game.players[0].coins, 9);
    assert.deepStrictEqual(Array.from(game.players[0].cards, card => card.name), ['麦畑']);
    assert.deepStrictEqual(Array.from(game.players[0].dormantCards, card => card.name), ['麦畑']);
    assert.strictEqual(game.players[0].landmarks['駅'], true);
    assert.strictEqual(game.players[0].landmarks['ショッピングモール'], false);
    assert.strictEqual(game.players[0].itVentureCoins, 4);
    assert.strictEqual(game.players[0].hasYakusho, false);
    assert.strictEqual(rt.__test.getShopStock()['麦畑'], 4);
});

runTest('storage resumeGame は公式オプション市場の山札と公開在庫を復元する', () => {
    const rt = loadStorageRuntime();
    const shopStock = {};
    const marketSupply = MarketSupplyModule.initialize({
        mode: MarketSupplyModule.MODES.TEN_TYPE,
        seed: 24680,
        cards: rt.CARDS,
        enabledCardNames: rt.CARDS.map(card => card.name),
        playerCount: 2,
        shopStock,
        initialStock: rt.getInitialCardStock,
    });
    const players = ['P1', 'P2'].map(name => ({
        name,
        coins: 3,
        cards: ['麦畑', 'パン屋'],
        dormantIndices: [],
        landmarks: {},
        itVentureCoins: 0,
        hasYakusho: true,
    }));
    rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState({
        players,
        enabledCardsList: rt.CARDS.map(card => card.name),
        shopStock,
        marketSupply,
    })));

    rt.resumeGame();

    assert.strictEqual(rt.__test.getGame().marketSupply.mode, 'ten-type');
    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(rt.__test.getGame().marketSupply)),
        JSON.parse(JSON.stringify(marketSupply))
    );
    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(rt.__test.getShopStock())),
        JSON.parse(JSON.stringify(shopStock))
    );
});

runTest('storage resumeGame はIT単独のpending phaseを復元する', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState({
        phase: 'pending',
        pendingIT: true,
    })));

    assert.strictEqual(rt.resumeGame(), true);
    const game = rt.__test.getGame();
    assert.strictEqual(game.phase, 'pending');
    assert.strictEqual(game.pendingIT, true);
    assert.deepStrictEqual(Array.from(game.pendingActionQueue), []);
});

runTest('storage resumeGame は旧保存データのcpuSettings欠落をnormal CPUとして復元する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState();
    delete state.cpuSettings;
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.deepStrictEqual(rt.createdCpuPlayers.map(entry => entry.difficulty), ['normal']);
    assert.strictEqual(rt.localStorage.getItem('savedGame'), JSON.stringify(state));
});

runTest('storage resumeGame は短いcpuSettingsを人数分に補正して復元する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        players: [
            { name: 'P1', coins: 3, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
            { name: 'P3', coins: 3, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: 0, hasYakusho: true },
        ],
        cpuSettings: ['strong'],
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.deepStrictEqual(rt.createdCpuPlayers.map(entry => entry.difficulty), ['strong', 'normal', 'normal']);
    assert.strictEqual(rt.__test.getCpuPlayers().length, 3);
});

runTest('storage resumeGame は旧保存データのshopStock/dormantIndices欠落を許容する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState();
    delete state.shopStock;
    delete state.pendingMover;
    delete state.hadAmusementParkAtRoll;
    delete state.players[1].dormantIndices;
    delete state.players[1].itVentureCoins;
    delete state.players[1].hasYakusho;
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.__test.getGame().players.length, 2);
    assert.strictEqual(rt.__test.getGame().players[1].dormantCards.length, 0);
    assert.strictEqual(rt.__test.getGame().players[1].itVentureCoins, 0);
    assert.strictEqual(rt.__test.getGame().players[1].hasYakusho, true);
    assert.notStrictEqual(rt.localStorage.getItem('savedGame'), null);
});

runTest('storage resumeGame は欠落したshopStockをfresh/stale runtimeに依存せず再構築する', () => {
    for (const playerCount of [2, 10]) {
        const state = makeSavedGameState({
            players: Array.from({ length: playerCount }, (_, index) => ({
                name: `P${index + 1}`,
                coins: 3,
                cards: ['麦畑', 'パン屋'].concat(index < Math.min(6, playerCount) ? ['麦畑'] : []),
                dormantIndices: [],
                landmarks: {},
                itVentureCoins: 0,
                hasYakusho: true,
            })),
            cpuSettings: [],
            enabledCardsList: ['麦畑'],
        });
        delete state.shopStock;
        const expectedWheat = 6 - Math.min(6, playerCount);

        const fresh = loadStorageRuntime();
        fresh.localStorage.setItem('savedGame', JSON.stringify(state));
        assert.strictEqual(fresh.resumeGame(), true);
        assert.deepStrictEqual(
            JSON.parse(JSON.stringify(fresh.__test.getShopStock())),
            { 麦畑: expectedWheat, パン屋: 0, スタジアム: 0 }
        );

        const stale = loadStorageRuntime();
        stale.SHOP_STOCK['麦畑'] = 99;
        stale.SHOP_STOCK['パン屋'] = 99;
        stale.SHOP_STOCK['スタジアム'] = 99;
        stale.localStorage.setItem('savedGame', JSON.stringify(state));
        assert.strictEqual(stale.resumeGame(), true);
        assert.deepStrictEqual(
            JSON.parse(JSON.stringify(stale.__test.getShopStock())),
            { 麦畑: expectedWheat, パン屋: 0, スタジアム: 0 }
        );
    }
});

runTest('storage resumeGame は ID key の shopStock を名前keyへ復元する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        shopStock: { wheat_field: 4 },
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.__test.getShopStock()['麦畑'], 4);
    assert.strictEqual(rt.__test.getShopStock().wheat_field, undefined);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.__test.getShopStock())), { 麦畑: 4 });
});

runTest('storage resumeGame は欠落ランドマークkeyを既定値で補完する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState();
    state.players[0].landmarks = { '駅': true };
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.__test.getGame().players[0].landmarks['駅'], true);
    assert.strictEqual(rt.__test.getGame().players[0].landmarks['ショッピングモール'], false);
});

runTest('storage resumeGame は無効化カード在庫を含む保存データを破棄する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        enabledCardsList: ['麦畑'],
        shopStock: { 麦畑: 6, パン屋: 1 },
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は無効landmarkの建設済み保存を破棄する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({ enabledLandmarksList: ['駅'] });
    state.players[0].landmarks = { 駅: false, ショッピングモール: true };
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    assert.strictEqual(rt.resumeGame(), false);
    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.__test.getGame(), null);
});

runTest('storage resumeGame は重複休業indexを含む保存データを破棄する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState();
    state.players[0].cards = ['麦畑'];
    state.players[0].dormantIndices = [0, 0];
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は大施設の休業indexをhydrate前に拒否する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        players: [
            { name: 'P1', coins: 3, cards: ['スタジアム'], dormantIndices: [0], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    assert.strictEqual(rt.resumeGame(), false);
    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.__test.getGame(), null);
});

runTest('storage resumeGame は pendingActions の field/action 不一致を破棄する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        phase: 'pending',
        pendingBusiness: 1,
        pendingActions: [{ field: 'pendingBusiness', action: 'resolveTV' }],
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は pendingActions 空配列と pending count 不一致を破棄する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        phase: 'pending',
        pendingBusiness: 1,
        pendingActions: [],
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は pendingActions の count 不一致を破棄する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState({
        phase: 'pending',
        pendingBusiness: 2,
        pendingActions: [{ field: 'pendingBusiness', action: 'resolveBusiness' }],
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は小数コインを含む保存データを破棄する', () => {
    const rt = loadStorageRuntime();
    const state = makeSavedGameState();
    state.players[0].coins = 3.5;
    rt.localStorage.setItem('savedGame', JSON.stringify(state));

    rt.resumeGame();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.deepStrictEqual(rt.alerts, ['セーブデータの読み込みに失敗しました']);
});

runTest('storage resumeGame は5人以上の保存済み学習AIを学習AIとして復元する', () => {
    const rt = loadStorageRuntime();
    const players = Array.from({ length: 5 }, (_, index) => ({
        name: `P${index + 1}`,
        coins: 3,
        cards: [],
        dormantIndices: [],
        landmarks: {},
        itVentureCoins: 0,
        hasYakusho: true,
    }));
    rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState({
        players,
        cpuSettings: [
            { difficulty: 'rl' },
            { difficulty: 'strong' },
            null,
            { difficulty: 'expert' },
            { difficulty: 'rl' },
        ],
    })));

    rt.resumeGame();

    assert.strictEqual(rt.__test.getGame().players.length, 5);
    assert.deepStrictEqual(
        rt.createdCpuPlayers.map(entry => entry.difficulty),
        ['rl', 'strong', 'expert', 'rl']
    );
    assert.deepStrictEqual(
        rt.createdCpuPlayers.map(entry => entry.options.playerCount),
        [5, 5, 5, 5]
    );
});

runTest('storage resumeGame は共通ファクトリ不在でも既存CPUで復元できる', () => {
    const rt = loadStorageRuntime();
    rt.createCpuPlayer = undefined;
    rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState({
        cpuSettings: [{ difficulty: 'expert' }, null],
    })));

    rt.resumeGame();

    const restoredCpuPlayers = rt.__test.getCpuPlayers();
    assert.deepStrictEqual(rt.createdCpuPlayers, []);
    assert.ok(restoredCpuPlayers[0] instanceof rt.CPU);
    assert.strictEqual(restoredCpuPlayers[0].difficulty, 'expert');
    assert.strictEqual(restoredCpuPlayers[0].options.expertPurpose, 'live');
    assert.strictEqual(restoredCpuPlayers[1], null);
});

runTest('storage saveUndoState は共有serializerへ委譲して既存ログ全件を保持する', () => {
    const rt = loadStorageRuntime();
    const game = new rt.GameManager(2);
    game.players[0].coins = 8;
    game.players[0].cards = [rt.createCardByName('麦畑')];
    game.players[0].dormantCards = [game.players[0].cards[0]];
    game.log = Array.from({ length: 35 }, (_, index) => ({ type: 'system', message: String(index) }));
    rt.SHOP_STOCK['麦畑'] = 4;
    rt.__test.setGame(game);

    rt.saveUndoState();

    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(rt.__test.getUndoState())),
        JSON.parse(JSON.stringify(rt.GameSnapshot.serializeUndoState(
            game,
            rt.SHOP_STOCK,
            Number.MAX_SAFE_INTEGER
        )))
    );
    assert.strictEqual(rt.__test.getUndoState().log.length, 35);
});

runTest('storage doUndo はローカルで undoState を復元し送信しない', () => {
    const rt = loadStorageRuntime();
    const game = new rt.GameManager(2);
    game.players[0].coins = 1;
    rt.__test.setGame(game);
    rt.__test.setUndoState({
        playerCoins: [5, 3],
        playerCardNames: [[], []],
        playerDormantIndices: [[], []],
        playerLandmarks: [{}, {}],
        playerItVenture: [0, 0],
        playerHasYakusho: [true, true],
        hadAmusementParkAtRoll: false,
        shopStock: {},
        builtThisTurn: false,
        log: [],
    });

    rt.doUndo();

    assert.strictEqual(game.players[0].coins, 5);
    assert.ok(rt.confirmMessages[0].includes('建設前の状態へ戻しますか？'));
    assert.ok(rt.confirmMessages[0].includes('1 → 5コイン'));
    assert.deepStrictEqual(rt.sentActions, []);
    assert.strictEqual(rt.__test.getUndoState(), null);
});

runTest('storage doUndo は旧undoStateのlog欠落を空ログとして復元する', () => {
    const rt = loadStorageRuntime();
    const game = new rt.GameManager(2);
    game.log = [{ type: 'system', message: 'before' }];
    rt.__test.setGame(game);
    rt.__test.setUndoState({
        playerCoins: [5, 3],
        playerCardNames: [[], []],
        playerDormantIndices: [[], []],
        playerLandmarks: [{}, {}],
        playerItVenture: [0, 0],
        playerHasYakusho: [true, true],
        hadAmusementParkAtRoll: false,
        shopStock: {},
        builtThisTurn: false,
    });

    rt.doUndo();

    assert.strictEqual(Array.isArray(game.log), true);
    assert.strictEqual(game.log.length, 0);
    assert.strictEqual(game.players[0].coins, 5);
});

runTest('storage doUndo は旧undoStateのplayerItVenture欠落を0として復元する', () => {
    const rt = loadStorageRuntime();
    const game = new rt.GameManager(2);
    game.players[0].itVentureCoins = 4;
    rt.__test.setGame(game);
    rt.__test.setUndoState({
        playerCoins: [5, 3],
        playerCardNames: [[], []],
        playerDormantIndices: [[], []],
        playerLandmarks: [{}, {}],
        playerHasYakusho: [true, true],
        hadAmusementParkAtRoll: false,
        shopStock: {},
        log: [],
    });

    rt.doUndo();

    assert.strictEqual(game.players[0].coins, 5);
    assert.strictEqual(game.players[0].itVentureCoins, 0);
    assert.strictEqual(game.builtThisTurn, false);
});

runTest('storage doUndo はオンラインで undoBuild を送信する', () => {
    const rt = loadStorageRuntime();
    const game = new rt.GameManager(2);
    rt.__test.setGame(game);
    rt.__test.setUndoState({
        playerCoins: [4, 3],
        playerCardNames: [[], []],
        playerDormantIndices: [[], []],
        playerLandmarks: [{}, {}],
        playerItVenture: [0, 0],
        playerHasYakusho: [true, true],
        hadAmusementParkAtRoll: false,
        shopStock: {},
        builtThisTurn: false,
        log: [],
    });
    rt.isOnlineGame = true;

    rt.doUndo();

    assert.strictEqual(rt.sentActions.length, 1);
    assert.strictEqual(rt.sentActions[0].name, 'undoBuild');
    assert.deepStrictEqual(Object.keys(rt.sentActions[0].payload), []);
});

runTest('storage doUndo はオンラインで自分の手番でなければ送信しない', () => {
    const rt = loadStorageRuntime();
    const game = new rt.GameManager(2);
    game.currentPlayerIndex = 1;
    game.players[0].coins = 1;
    rt.__test.setGame(game);
    rt.__test.setUndoState({
        playerCoins: [4, 3],
        playerCardNames: [[], []],
        playerDormantIndices: [[], []],
        playerLandmarks: [{}, {}],
        playerItVenture: [0, 0],
        playerHasYakusho: [true, true],
        hadAmusementParkAtRoll: false,
        shopStock: {},
        builtThisTurn: false,
        log: [],
    });
    rt.isOnlineGame = true;
    rt.myPlayerIndex = 0;

    rt.doUndo();

    assert.strictEqual(game.players[0].coins, 1);
    assert.deepStrictEqual(rt.sentActions, []);
    assert.notStrictEqual(rt.__test.getUndoState(), null);
});

runTest('storage saveSettings は既存keyと値形式を共通facade経由で保持する', () => {
    const rt = loadStorageRuntime();
    rt.saveSettings();
    assert.strictEqual(rt.localStorage.getItem('selectedCount'), '2');
    assert.strictEqual(rt.localStorage.getItem('playerSettings'), '[]');
    assert.strictEqual(rt.localStorage.getItem('tutorialEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('tutorialLevel'), 'beginner');
    assert.strictEqual(rt.localStorage.getItem('cpuSpeed'), '1500');
    assert.strictEqual(rt.localStorage.getItem('accessibilityFontScale'), 'standard');
    assert.strictEqual(rt.localStorage.getItem('accessibilityReducedMotion'), 'false');
    assert.strictEqual(rt.localStorage.getItem('accessibilityHighContrast'), 'false');
    assert.strictEqual(rt.localStorage.getItem('accessibilityHaptics'), 'false');
    assert.strictEqual(rt.localStorage.getItem('hapticTurnEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('hapticDiceEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('hapticBuildEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('hapticWinEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('soundVolume'), '100');
    assert.strictEqual(rt.localStorage.getItem('soundDiceEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('soundCoinEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('soundBuildEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('soundWinEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('musicEnabled'), 'false');
});
runTest('storageはダイス・建設hapticの個別設定を保存して復元する', () => {
    const rt = loadStorageRuntime();
    rt.elements.hapticDiceEnabled.checked = false;
    rt.elements.hapticBuildEnabled.checked = false;
    rt.saveSettings();
    assert.strictEqual(rt.localStorage.getItem('hapticDiceEnabled'), 'false');
    assert.strictEqual(rt.localStorage.getItem('hapticBuildEnabled'), 'false');
    rt.elements.hapticDiceEnabled.checked = true;
    rt.elements.hapticBuildEnabled.checked = true;
    rt.loadSettings();
    assert.strictEqual(rt.elements.hapticDiceEnabled.checked, false);
    assert.strictEqual(rt.elements.hapticBuildEnabled.checked, false);
});
runTest('storage accessibility設定はclass・音量表示・紙吹雪停止を同期する', () => {
    const rt = loadStorageRuntime();
    rt.elements.accessibilityFontScale.value = 'large';
    rt.elements.accessibilityReducedMotion.checked = true;
    rt.elements.accessibilityHighContrast.checked = true;
    rt.elements.accessibilityHaptics.checked = true;
    rt.elements.soundVolume.value = '40';

    const view = rt.applyAccessibilitySettings({
        accessibilityFontScale: 'large',
        accessibilityReducedMotion: true,
        accessibilityHighContrast: true,
        accessibilityHaptics: true,
        soundVolume: 40,
    });

    assert.deepStrictEqual(JSON.parse(JSON.stringify(view)), {
        fontScale: 'large', reducedMotion: true, highContrast: true, haptics: true, volume: 40,
        hapticTurnEnabled: true, hapticDiceEnabled: true, hapticBuildEnabled: true, hapticWinEnabled: true,
        soundDiceEnabled: true, soundCoinEnabled: true,
        soundBuildEnabled: true, soundWinEnabled: true,
        musicEnabled: false,
    });
    assert.strictEqual(rt.document.body.classList.contains('accessibility-large-text'), true);
    assert.strictEqual(rt.document.body.classList.contains('accessibility-reduced-motion'), true);
    assert.strictEqual(rt.document.body.classList.contains('accessibility-high-contrast'), true);
    assert.strictEqual(rt.elements.soundVolumeLabel.textContent, '40%');
    assert.strictEqual(rt.elements.accessibilityHaptics.checked, true);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.soundEffectCalls)), [
        ['dice', true], ['coin', true], ['build', true], ['win', true],
    ]);
    assert.strictEqual(rt.stopConfettiCalls, 1);
});
runTest('storage settings はstorage例外を外へ伝播せず既存後処理を維持する', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem = () => { throw new Error('write blocked'); };
    assert.doesNotThrow(() => rt.saveSettings());
    rt.localStorage.getItem = () => { throw new Error('read blocked'); };
    assert.doesNotThrow(() => rt.loadSettings());
    assert.strictEqual(rt.renderPlayerSettingsCalls, 1);
});
runTest('storage loadSettings は旧設定にもローカル名の初期値を補う', () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('selectedCount', '3');
    rt.formatCpuSpeedLabel = (value) => parseInt(value, 10) <= 100 ? '超高速' : ((parseInt(value, 10) / 1000) + '秒');
    rt.localStorage.setItem('cpuSpeed', '100');
    rt.localStorage.setItem('playerSettings', JSON.stringify([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'strong' },
        { type: 'human', difficulty: 'normal', name: '花子' },
    ]));

    rt.loadSettings();

    const settings = rt.__test.getPlayerSettings();
    assert.strictEqual(rt.__test.getSelectedCount(), 3);
    assert.strictEqual(settings[0].name, 'プレイヤー1');
    assert.strictEqual(settings[1].name, 'プレイヤー2');
    assert.strictEqual(settings[2].name, '花子');
    assert.strictEqual(rt.elements.speedLabel.textContent, '超高速');
    assert.strictEqual(rt.elements.cpuSpeed.getAttribute('aria-valuetext'), '超高速');
});

runTest('storage resumeGame は再起動後に保存されたRLモデルを読み込み実CPUを復元する', async () => {
    const rt = loadStorageRuntime();
    const requests = [];
    const runtime = vm.createContext({
        fetch: async path => {
            requests.push(path);
            return { json: async () => require('../' + path) };
        },
    });
    loadScripts(runtime, ['js/Card.js', 'js/Player.js', 'js/RLCPU.js', 'js/rlModelCatalog.js', 'js/RLModelPortfolio.js']);
    const portfolio = vm.runInContext('RLModelPortfolio', runtime);
    const model = portfolio.eligibleModels(2)[0];
    rt.RLModelPortfolio = portfolio;
    let restored;
    rt.createCpuPlayer = (difficulty, options) => {
        restored = portfolio.createRandomCpu(options);
        return restored;
    };
    const saved = makeSavedGameState({
        cpuSettings: [null, { difficulty: 'rl', rlModelId: model.id }],
    });
    rt.localStorage.setItem('savedGame', JSON.stringify(saved));

    assert.strictEqual(rt.resumeGame(), true);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(requests, [model.path]);
    assert.strictEqual(restored.modelId, model.id);
    assert.strictEqual(rt.renderCount, 1);
});

runTest('storage resumeGame はRL preload中の連打を一度だけ復元する', async () => {
    const rt = loadStorageRuntime();
    let resolvePreload;
    let preloadCalls = 0;
    rt.RLModelPortfolio = {
        eligibleLoadState() { return { status: 'idle' }; },
        preloadEligibleModels() {
            preloadCalls++;
            return new Promise(resolve => { resolvePreload = resolve; });
        },
    };
    rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState()));

    rt.resumeGame();
    rt.resumeGame();

    assert.strictEqual(preloadCalls, 1);
    assert.strictEqual(rt.elements.btnResume.disabled, true);
    resolvePreload([]);
    await Promise.resolve();
    await Promise.resolve();
    assert.strictEqual(rt.renderCount, 1);
    assert.strictEqual(rt.__test.getResetOnlineStateCalls(), 1);
    assert.strictEqual(rt.elements.btnResume.disabled, false);
});

for (const completion of ['resolve', 'reject']) {
    runTest(`取消済み保存resume preload ${completion}は新しいgameや通知を上書きしない`, async () => {
        const rt = loadStorageRuntime();
        let resolvePreload, rejectPreload;
        rt.RLModelPortfolio = {
            eligibleLoadState: () => ({ status: 'idle' }),
            preloadEligibleModels: () => new Promise((resolve, reject) => {
                resolvePreload = resolve;
                rejectPreload = reject;
            }),
        };
        rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState()));
        assert.strictEqual(rt.resumeGame(), true);
        rt.cancelPendingLocalResume();
        const replacement = { startedAfterResume: true };
        rt.__test.setGame(replacement);
        const notices = rt.alerts.length;
        if (completion === 'resolve') resolvePreload([]);
        else rejectPreload(new Error('obsolete saved model failure'));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        assert.strictEqual(rt.__test.getGame(), replacement);
        assert.strictEqual(rt.renderCount || 0, 0);
        assert.strictEqual(rt.alerts.length, notices);
        assert.strictEqual(rt.elements.btnResume.disabled, false);
    });

    runTest(`online再接続要求は保存resume preload ${completion}を無効化する`, async () => {
        const rt = loadStorageRuntime();
        let resolvePreload, rejectPreload;
        rt.RLModelPortfolio = {
            eligibleLoadState: () => ({ status: 'idle' }),
            preloadEligibleModels: () => new Promise((resolve, reject) => {
                resolvePreload = resolve;
                rejectPreload = reject;
            }),
        };
        rt.localStorage.setItem('savedGame', JSON.stringify(makeSavedGameState()));
        assert.strictEqual(rt.resumeGame(), true);
        let startCancelled = 0;
        rt.cancelPendingLocalGameStart = () => {
            startCancelled++;
            rt.cancelPendingLocalResume();
        };
        rt.localStorage.setItem('onlineSession', JSON.stringify({
            roomId: 'ROOM01', playerIndex: 0, playerName: 'P1', reconnectToken: 'token',
        }));
        // Roll back a failed socket attempt so the online-context guard alone
        // cannot mask an obsolete saved-game preload completion.
        rt.initSocket = () => false;
        rt.reconnectOnline();
        assert.strictEqual(startCancelled, 1);
        const notices = rt.alerts.length;
        if (completion === 'resolve') resolvePreload([]);
        else rejectPreload(new Error('obsolete resume model'));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        assert.strictEqual(rt.__test.getGame(), null);
        assert.strictEqual(rt.renderCount || 0, 0);
        assert.strictEqual(rt.alerts.length, notices);
    });
}

runTest('storage resumeGame はpreload前に選んだRLモデルを再入後も維持する', async () => {
    const rt = loadStorageRuntime();
    const saved = makeSavedGameState();
    saved.playerSettings = [
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
    ];
    saved.cpuSettings = [null, { type: 'cpu', difficulty: 'rl' }];
    let resolvePreload;
    let assignments = 0;
    let selectedSettings = null;
    rt.RLModelPortfolio = {
        assignModelIds(settings) {
            assignments++;
            return settings.map((setting, index) => index === 1
                ? Object.assign({}, setting, {
                    modelId: setting.modelId || `selected-model-${assignments}`,
                })
                : setting);
        },
        selectedLoadState(_playerCount, settings) {
            selectedSettings = settings;
            return { status: 'idle' };
        },
        preloadSelectedModels() {
            return new Promise(resolve => { resolvePreload = resolve; });
        },
    };
    rt.localStorage.setItem('savedGame', JSON.stringify(saved));

    assert.strictEqual(rt.resumeGame(), true);
    assert.strictEqual(assignments, 1);
    assert.strictEqual(selectedSettings[1].modelId, 'selected-model-1');
    resolvePreload([]);
    await Promise.resolve();
    await Promise.resolve();

    assert.strictEqual(assignments, 2);
    assert.strictEqual(selectedSettings[1].modelId, 'selected-model-1');
    assert.strictEqual(rt.createdCpuPlayers[0].options.rlModelId, 'selected-model-1');
});

runTest('storage resumeGame はRL preload中に保存が消えても安全に終了する', async () => {
    const rt = loadStorageRuntime();
    const saved = makeSavedGameState();
    saved.playerSettings = [
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
    ];
    saved.cpuSettings = [null, { type: 'cpu', difficulty: 'rl' }];
    let resolvePreload;
    rt.RLModelPortfolio = {
        assignModelIds(settings) {
            return settings.map((setting, index) => index === 1
                ? Object.assign({}, setting, { rlModelId: 'selected-model' })
                : setting);
        },
        selectedLoadState() { return { status: 'idle' }; },
        preloadSelectedModels() {
            return new Promise(resolve => { resolvePreload = resolve; });
        },
    };
    rt.localStorage.setItem('savedGame', JSON.stringify(saved));

    assert.strictEqual(rt.resumeGame(), true);
    rt.localStorage.removeItem('savedGame');
    resolvePreload([]);
    await Promise.resolve();
    await Promise.resolve();

    assert.strictEqual(rt.renderCount || 0, 0);
    assert.strictEqual(rt.elements.btnResume.disabled, false);
});

if (process.exitCode) {
    throw new Error('storageテストで失敗が発生しました');
}

runTest('storageは保存拒否を一度通知し成功後の再失敗も通知する', () => {
    const rt = loadStorageRuntime();
    rt.__test.setGame(new rt.GameManager(2));
    const originalSet = rt.localStorage.setItem;
    rt.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    assert.strictEqual(rt.saveGameState().saved, false);
    assert.strictEqual(rt.saveGameState().saved, false);
    assert.strictEqual(rt.alerts.length, 1);
    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    rt.localStorage.setItem = originalSet;
    assert.strictEqual(rt.saveGameState().saved, true);
    rt.localStorage.setItem = () => { throw new Error('SecurityError'); };
    assert.strictEqual(rt.saveGameState().saved, false);
    assert.strictEqual(rt.alerts.length, 2);
});


runTest('実際の勝者が決まった後は通常保存とPWA更新前保存を行わない', () => {
    const { GameManager } = require('./helpers/runtime-loaders').loadGameRuntime();
    const rt = loadStorageRuntime({ localSaveSchemaWriteEnabled: true });
    const game = new GameManager(2);
    rt.__test.setGame(game);
    const read = () => ['savedGame', 'savedGameV1', 'savedGameHistoryV1'].map(key => rt.localStorage.getItem(key));
    assert.strictEqual(game.checkWinner(), null);
    assert.strictEqual(rt.saveGameState().saved, true);
    const before = read();
    const winner = game.players[1];
    for (const name of Object.keys(winner.landmarks)) winner.landmarks[name] = true;
    assert.strictEqual(game.checkWinner(), winner);
    assert.strictEqual(rt.saveGameState(), undefined);
    assert.strictEqual(rt.saveGameState({ verifyReadable: true }), undefined);
    assert.deepStrictEqual(read(), before);
    assert.strictEqual(rt.alerts.length, 0);
});

runTest('PWA local save verification rejects quota failure and an unreadable or stale resume', () => {
    const rt = loadStorageRuntime({ localSaveSchemaWriteEnabled: true });
    const game = new rt.GameManager(2);
    game.players[0].name = 'Alice';
    game.players[1].name = 'Bob';
    rt.__test.setGame(game);
    assert.strictEqual(rt.saveGameState({ verifyReadable: true }).saved, true);

    const oldShadow = rt.localStorage.getItem('savedGameV1');
    const originalSet = rt.localStorage.setItem;
    const originalRemove = rt.localStorage.removeItem;
    rt.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    game.players[0].coins = 77;
    assert.strictEqual(rt.saveGameState({ verifyReadable: true }).saved, false);

    rt.localStorage.setItem = (key, value) => {
        if (key === 'savedGameV1') throw new Error('QuotaExceededError');
        originalSet(key, value);
    };
    rt.localStorage.removeItem = key => {
        if (key === 'savedGameV1') throw new Error('SecurityError');
        originalRemove(key);
    };
    assert.strictEqual(rt.saveGameState({ verifyReadable: true }).saved, false);
    assert.strictEqual(rt.localStorage.getItem('savedGameV1'), oldShadow);

    rt.localStorage.removeItem = originalRemove;
    assert.strictEqual(rt.saveGameState({ verifyReadable: true }).saved, true);
    assert.strictEqual(rt.localStorage.getItem('savedGameV1'), null);
    assert.strictEqual(JSON.parse(rt.localStorage.getItem('savedGame')).players[0].coins, 77);
});

runTest('saved reconnect waits for transport retry without changing stored identity', async () => {
    const rt = loadStorageRuntime();
    const session = { roomId: 'room-1', playerIndex: 1, playerName: 'P2', reconnectToken: 'token-1', isRoomHost: true };
    const saved = JSON.stringify(session);
    rt.localStorage.setItem('onlineSession', saved);
    let resolveLoad;
    let ready = false;
    const pending = new Promise(resolve => { resolveLoad = resolve; });
    const setReconnect = rt.setOnlineReconnectLegacyFlag;
    rt.setOnlineReconnectLegacyFlag = value => {
        rt.OnlineRuntimeState.runtime.setReconnecting(value);
        return setReconnect(value);
    };
    rt.ensureOnlineSocketReady = () => ready || pending;
    rt.reconnectOnline();
    assert.strictEqual(rt.rejoinRequests.length, 0);
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), saved);
    ready = true;
    resolveLoad(true);
    // The browser promise is assimilated by the separate VM realm. Flush
    // the complete microtask queue before asserting the actual rejoin.
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(rt.rejoinRequests.length, 1);
    assert.strictEqual(rt.rejoinRequests[0].reconnectToken, 'token-1');
});

function preparePendingReconnect() {
    const rt = loadStorageRuntime();
    const session = { roomId: 'room-1', playerIndex: 1, playerName: 'P2', reconnectToken: 'token-1' };
    rt.localStorage.setItem('onlineSession', JSON.stringify(session));
    const setReconnect = rt.setOnlineReconnectLegacyFlag;
    rt.setOnlineReconnectLegacyFlag = value => {
        rt.OnlineRuntimeState.runtime.setReconnecting(value);
        return setReconnect(value);
    };
    const waits = [];
    rt.ensureOnlineSocketReady = () => new Promise((resolve, reject) => waits.push({ resolve, reject }));
    rt.reconnectOnline();
    assert.strictEqual(rt.OnlineRuntimeState.hasActiveFlow(), true);
    return { rt, session, waits };
}

runTest('再接続待ちに保存が変更・削除されたら、読込成功・失敗のどちらでも現在の待機を終了する', async () => {
    for (const deleted of [false, true]) for (const outcome of ['loaded', 'failed', 'rejected']) {
        const { rt, session, waits } = preparePendingReconnect();
        const replacement = deleted ? null : JSON.stringify({ ...session, reconnectToken: 'token-2' });
        if (deleted) rt.localStorage.removeItem('onlineSession');
        else rt.localStorage.setItem('onlineSession', replacement);
        let sockets = 0;
        let refreshes = 0;
        rt.initSocket = () => { sockets++; };
        rt.refreshPwaUpdateState = () => { refreshes++; };
        if (outcome === 'rejected') waits[0].reject(new Error('unavailable'));
        else waits[0].resolve(outcome === 'loaded');
        await new Promise(resolve => setImmediate(resolve));
        assert.strictEqual(rt.OnlineRuntimeState.hasActiveFlow(), false);
        assert.strictEqual(rt.cancelPendingOnlineReconnectTransport(), false);
        assert.strictEqual(rt.rejoinRequests.length, 0);
        assert.strictEqual(sockets, 0);
        assert.strictEqual(refreshes, 1);
        assert.strictEqual(rt.localStorage.getItem('onlineSession'), replacement);
        assert.strictEqual(rt.elements.onlineResumeSection.style.display, deleted ? 'none' : 'block');
        assert.match(rt.elements.onlineStatus.textContent, /再接続を中止/);
    }
});

runTest('古い再接続待ちの失敗は、新しい再接続の待機も要求も取り消さない', async () => {
    const { rt, session, waits } = preparePendingReconnect();
    rt.localStorage.setItem('onlineSession', JSON.stringify({ ...session, reconnectToken: 'token-2' }));
    rt.reconnectOnline();
    waits[0].reject(new Error('unavailable'));
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(rt.OnlineRuntimeState.hasActiveFlow(), true);
    assert.strictEqual(rt.rejoinRequests.length, 0);
    rt.ensureOnlineSocketReady = () => true;
    waits[1].resolve(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(rt.rejoinRequests.length, 1);
    assert.strictEqual(rt.rejoinRequests[0].reconnectToken, 'token-2');
});

runTest('cancelled saved reconnect ignores late transport completion', async () => {
    const rt = loadStorageRuntime();
    rt.localStorage.setItem('onlineSession', JSON.stringify({ roomId: 'room-1', playerIndex: 1, playerName: 'P2', reconnectToken: 'token-1' }));
    let resolveLoad;
    const setReconnect = rt.setOnlineReconnectLegacyFlag;
    rt.setOnlineReconnectLegacyFlag = value => {
        rt.OnlineRuntimeState.runtime.setReconnecting(value);
        return setReconnect(value);
    };
    rt.ensureOnlineSocketReady = () => new Promise(resolve => { resolveLoad = resolve; });
    rt.reconnectOnline();
    rt.setStorageOnlineReconnectLegacyFlag(false);
    resolveLoad(true);
    // The browser promise is assimilated by the separate VM realm. Flush
    // the complete microtask queue before asserting the actual rejoin.
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(rt.rejoinRequests.length, 0);
});

runTest('saved rejoin and create/join transport waits are mutually cancelled by the last valid entry', async () => {
    const { createLobbyHarness } = require('./helpers/online-lobby-runtime');
    for (const action of ['showCreate', 'join']) for (const last of ['lobby', 'rejoin']) {
        const rt = loadStorageRuntime();
        rt.localStorage.setItem('onlineSession', JSON.stringify({ roomId: 'room-1', playerIndex: 1, playerName: 'P2', reconnectToken: 'token-1' }));
        let resolveLoad;
        let ready = false;
        const pending = new Promise(resolve => { resolveLoad = resolve; });
        const ensureReady = () => ready || pending;
        rt.ensureOnlineSocketReady = ensureReady;
        const setReconnect = rt.setOnlineReconnectLegacyFlag;
        rt.setOnlineReconnectLegacyFlag = value => {
            rt.OnlineRuntimeState.runtime.setReconnecting(value);
            return setReconnect(value);
        };
        const sent = [];
        const { runtime: lobby } = createLobbyHarness({
            playerName: 'Guest',
            roomId: 'ABC123',
            ensureSocketReady: ensureReady,
        }, {
            getSession: () => rt.OnlineRuntimeState.runtime.snapshot(),
            isReconnectTransportPending: () => rt.isOnlineReconnectTransportPending(),
            cancelPendingReconnect: () => rt.cancelPendingOnlineReconnectTransport(),
            initSocket: () => ready,
            createRoom: () => sent.push('create'),
            joinRoom: () => sent.push('join'),
        });
        rt.prepareOnlineLobbyEntry = () => !lobby.entryBlocked();
        rt.finishOnlineLobbyRequest = () => lobby.finish();
        if (last === 'lobby') {
            rt.reconnectOnline();
            lobby[action]();
        } else {
            lobby[action]();
            rt.reconnectOnline();
            rt.reconnectOnline(); // Repeated saved-rejoin clicks still emit once.
        }
        assert.strictEqual(sent.length + rt.rejoinRequests.length, 0);
        ready = true;
        resolveLoad(true);
        await new Promise(resolve => setImmediate(resolve));
        if (last === 'lobby') {
            assert.strictEqual(lobby.entryBlocked(), true);
            rt.reconnectOnline();
        }
        assert.strictEqual(sent.length, last === 'lobby' ? 1 : 0, `${action}/${last}: lobby`);
        assert.strictEqual(rt.rejoinRequests.length, last === 'rejoin' ? 1 : 0, `${action}/${last}: rejoin`);
    }
});

runTest('旧保存に施設選択がない場合は全施設と在庫を復元し、再保存後も読み込める', () => {
    for (const generationIndex of [0, 1]) {
        const rt = loadStorageRuntime();
        const state = makeSavedGameState({ cpuSettings: [null, null] });
        delete state.enabledCardsList;
        for (const player of state.players) player.cards = ['麦畑', 'パン屋'];
        if (generationIndex === 0) {
            state.shopStock = { 麦畑: 6, パン屋: 6, スタジアム: 2 };
            rt.localStorage.setItem('savedGame', JSON.stringify(state));
        } else {
            delete state.shopStock;
            rt.localStorage.setItem('savedGameHistoryV1', JSON.stringify([{ state }]));
        }
        assert.strictEqual(rt.isValidSavedGameState(state), true);
        assert.strictEqual(rt.resumeGame({ generationIndex }), true);
        assert.deepStrictEqual([...rt.enabledCards], Array.from(rt.CARDS, card => card.name));
        assert.strictEqual(rt.saveGameState().saved, true);
        const saved = JSON.parse(rt.localStorage.getItem('savedGame'));
        assert.strictEqual(rt.isValidSavedGameState(saved), true);
        assert.strictEqual(rt.resumeGame({ generationIndex: 0 }), true);
    }
});

runTest('再接続情報の一時的な読取失敗・未保存・破損直後の別タブ更新で正常な保存を消さない', () => {
    for (const initial of ['error', null, '{broken']) {
        const rt = loadStorageRuntime();
        const session = JSON.stringify({
            roomId: 'ROOM01', playerIndex: 0, playerName: 'Alice', reconnectToken: 'token-a',
        });
        rt.localStorage.setItem('onlineSession', session);
        rt.localStorage.setItem('onlineActionLog', '[]');
        const read = rt.localStorage.getItem.bind(rt.localStorage);
        let first = true;
        rt.localStorage.getItem = key => {
            if (key !== 'onlineSession' || !first) return read(key);
            first = false;
            if (initial === 'error') throw new Error('storage unavailable');
            return initial;
        };
        rt.reconnectOnline();
        assert.strictEqual(read('onlineSession'), session);
        assert.strictEqual(read('onlineActionLog'), '[]');
        assert.deepStrictEqual(rt.emits, []);
        rt.reconnectOnline();
        assert.strictEqual(rt.emits[0].name, 'rejoinRoom');
    }
});

runTest('RL再開待ちで保存の差替・世代回転・選択変更があれば旧CPU設定を適用しない', async () => {
    for (const change of ['replace', 'rotate', 'latest', 'select']) {
        const rt = loadStorageRuntime();
        const saved = makeSavedGameState({ cpuSettings: [null, { type: 'cpu', difficulty: 'rl' }] });
        const other = makeSavedGameState({ turnCount: 15, cpuSettings: [null, null] });
        const history = change === 'rotate' || change === 'latest';
        rt.elements.localSaveGeneration = makeElement({ value: history ? '1' : '0' });
        rt.localStorage.setItem('savedGame', JSON.stringify(saved));
        rt.localStorage.setItem('savedGameHistoryV1', JSON.stringify([{ state: saved }]));
        let release;
        rt.RLModelPortfolio = {
            assignModelIds: settings => settings.map(setting => setting ? { ...setting, rlModelId: 'selected' } : null),
            selectedLoadState: () => ({ status: 'idle' }),
            preloadSelectedModels: () => new Promise(resolve => { release = resolve; }),
        };
        assert.strictEqual(rt.resumeGame(), true);
        if (change === 'select') {
            for (const index of [1, 0]) {
                rt.elements.localSaveGeneration.value = String(index);
                rt.onChangeLocalSaveGeneration(index);
            }
        } else if (change === 'rotate') {
            rt.localStorage.setItem('savedGameHistoryV1', JSON.stringify([{ state: other }, { state: saved }]));
        } else {
            rt.localStorage.setItem('savedGame', JSON.stringify(other));
        }
        const snapshot = () => ['savedGame', 'savedGameHistoryV1'].map(key => rt.localStorage.getItem(key));
        const expected = snapshot();
        release([]);
        await Promise.resolve();
        await Promise.resolve();
        assert.strictEqual(rt.renderCount || 0, 0, change);
        assert.strictEqual(rt.createdCpuPlayers.length, 0, change);
        assert.strictEqual(rt.elements.btnResume.disabled, false);
        assert.deepStrictEqual(snapshot(), expected);
        if (change !== 'select') assert.match(rt.alerts.at(-1), /保存データが変更/);
    }
});
