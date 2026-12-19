const assert = require('assert');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

const rt = loadOnlineRuntime();
const { Player, CARDS, LOG_TYPES } = rt;

runTest('onChangeOnlinePlayerType はRL選択時にモデルを先読みする', async () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineSelectedCount(4);
    rt.setOnlinePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);

    rt.onChangeOnlinePlayerType(2, 'rl');
    await Promise.resolve();

    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.getRlPreloadCalls().pop())), {
        playerCount: 4,
        options: { attempts: 3, retryDelayMs: 0 },
    });
});

runTest('renderOnlinePlayerSettings はRLモデルloading中に部屋作成ボタンを止める', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineSelectedCount(3);
    rt.setOnlinePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'human', difficulty: 'normal' },
    ]);
    rt.RLModelPortfolio.eligibleLoadState = () => ({ status: 'loading', ready: 0, total: 1, errors: [] });

    rt.renderOnlinePlayerSettings();

    assert.strictEqual(rt.elements.onlineCreateSubmitButton.disabled, true);
    assert.strictEqual(rt.elements.onlineCreateSubmitButton.textContent, 'モデル読み込み中');
    assert.ok(rt.elements.onlineRlModelStatus.textContent.includes('読み込んでいます'));
});

runTest('renderOnlinePlayerSettings はRLモデルfailed時に部屋作成を再試行表示にする', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineSelectedCount(3);
    rt.setOnlinePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'human', difficulty: 'normal' },
    ]);
    rt.RLModelPortfolio.eligibleLoadState = () => ({ status: 'failed', ready: 0, total: 1, errors: ['network'] });

    rt.renderOnlinePlayerSettings();

    assert.strictEqual(rt.elements.onlineCreateSubmitButton.disabled, false);
    assert.strictEqual(rt.elements.onlineCreateSubmitButton.textContent, 'モデルを再試行');
    assert.ok(rt.elements.onlineRlModelStatus.textContent.includes('再試行'));
});

runTest('onChangeOnlinePlayerType はRL解除時に部屋作成ボタンを戻す', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineSelectedCount(2);
    rt.setOnlinePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
    ]);
    rt.RLModelPortfolio.eligibleLoadState = () => ({ status: 'loading', ready: 0, total: 1, errors: [] });
    rt.renderOnlinePlayerSettings();

    rt.onChangeOnlinePlayerType(1, 'normal');

    assert.strictEqual(rt.elements.onlineCreateSubmitButton.disabled, false);
    assert.strictEqual(rt.elements.onlineCreateSubmitButton.textContent, '招待リンクを作る');
    assert.strictEqual(rt.elements.onlineRlModelStatus.textContent, '');
});

runTest('renderOnlinePlayerSettings は学習AIの選択方針を説明する', () => {
    const localRt = loadOnlineRuntime();
    localRt.setOnlineSelectedCount(2);
    localRt.setOnlinePlayerSettings([{ type: 'cpu', difficulty: 'rl' }, { type: 'human', difficulty: 'normal' }]);

    localRt.renderOnlinePlayerSettings();

    assert.ok(localRt.elements.onlinePlayerSettings.innerHTML.includes('2人用の複数モデルからランダム'));
    for (const type of ['normal', 'human']) {
        localRt.onChangeOnlinePlayerType(0, type);
        const html = localRt.elements.onlinePlayerSettings.innerHTML;
        assert.doesNotMatch(html, /player-setting-note|モデル欄|基準CPU/);
        assert.ok(html.includes('value="rl"'));
    }

    localRt.setOnlineSelectedCount(5);
    localRt.setOnlinePlayerSettings([
        { type: 'cpu', difficulty: 'rl' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);

    localRt.renderOnlinePlayerSettings();

    assert.ok(localRt.elements.onlinePlayerSettings.innerHTML.includes('value="rl" selected'));
    assert.ok(!localRt.elements.onlinePlayerSettings.innerHTML.includes('value="rl" disabled'));
    assert.ok(localRt.elements.onlinePlayerSettings.innerHTML.includes('脅威度上位3人の相手を見て判断します'));
    assert.ok(localRt.elements.onlinePlayerSettings.innerHTML.includes('data-ui-change="onlinePlayerType"'));
    assert.ok(!localRt.elements.onlinePlayerSettings.innerHTML.includes('onChangeOnlinePlayerType('));
});

// ===== initOnlineGame =====
runTest('initOnlineGame: プレイヤー名がorderに従って設定される', () => {
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    const g = rt.getGame();
    assert.strictEqual(g.players[0].name, 'Alice');
    assert.strictEqual(g.players[1].name, 'Bob');
});

runTest('initOnlineGame: playerOrderシャッフルでも正しい名前が設定される', () => {
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [1, 0]);
    const g = rt.getGame();
    assert.strictEqual(g.players[0].name, 'Bob');
    assert.strictEqual(g.players[1].name, 'Alice');
});

runTest('initOnlineGame: enabledCardsに含まれるカードのみSHOP_STOCKを初期化する', () => {
    rt.setEnabledCards(new Set(['麦畑', 'スタジアム']));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob', 'Carol'], null, [0, 1, 2]);
    const stock = rt.getShopStock();
    assert.strictEqual(stock['麦畑'], 6);
    assert.strictEqual(stock['パン屋'], 0);
    assert.strictEqual(stock['スタジアム'], 3);
});

runTest('initOnlineGame: CPU設定がorderに合わせてcpuPlayersに反映される', () => {
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    const ps = [{ type: 'human' }, { type: 'cpu', difficulty: 'normal' }];
    rt.initOnlineGame(['Alice', 'Bob'], ps, [0, 1]);
    const cpuPlayers = rt.getCpuPlayers();
    assert.strictEqual(cpuPlayers[0], null);
    assert.ok(cpuPlayers[1] !== null);
    assert.deepStrictEqual(Array.from(cpuPlayers[1].options.expertOpponentDifficulties), ['human', 'normal']);
});

runTest('showCreateRoom はRL CPUモデルを作成payload内で固定する', async () => {
    const runtime = loadOnlineRuntime();
    runtime.RLModelPortfolio = {
        preloadEligibleModels(playerCount) {
            assert.strictEqual(playerCount, 3);
            return Promise.resolve([]);
        },
        selectRandomModel(playerCount) {
            assert.strictEqual(playerCount, 3);
            return { id: 'frozen-online-rl' };
        },
    };
    runtime.document.getElementById('playerNameInput').value = 'Alice';
    runtime.document.getElementById('onlineCpuSpeed').value = '1500';
    runtime.setOnlineSelectedCount(3);
    runtime.setOnlinePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'cpu', difficulty: 'strong' },
    ]);

    runtime.showCreateRoom();
    await Promise.resolve();

    const emitted = runtime.getSocketEmits().filter(event => event.name === 'createRoom').pop();
    assert.ok(emitted, 'createRoom emit should exist');
    assert.strictEqual(emitted.payload.playerSettings[1].difficulty, 'rl');
    assert.strictEqual(emitted.payload.playerSettings[1].rlModelId, 'frozen-online-rl');
    assert.strictEqual(emitted.payload.playerSettings[2].difficulty, 'strong');
});

runTest('showCreateRoom は複数RL CPUへportfolioの多様性割当を固定する', async () => {
    const runtime = loadOnlineRuntime();
    runtime.RLModelPortfolio = {
        assignModelIds(settings, playerCount) {
            assert.strictEqual(playerCount, 4);
            let next = 1;
            return settings.map(setting => setting && setting.type === 'cpu' && setting.difficulty === 'rl'
                ? Object.assign({}, setting, { rlModelId: setting.rlModelId || `diverse-${next++}` })
                : Object.assign({}, setting));
        },
        preloadEligibleModels() { return Promise.resolve([]); },
    };
    runtime.document.getElementById('playerNameInput').value = 'Alice';
    runtime.document.getElementById('onlineCpuSpeed').value = '1500';
    runtime.setOnlineSelectedCount(4);
    runtime.setOnlinePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'cpu', difficulty: 'strong' },
    ]);

    runtime.showCreateRoom();
    await Promise.resolve();

    const emitted = runtime.getSocketEmits().filter(event => event.name === 'createRoom').pop();
    assert.ok(emitted);
    assert.strictEqual(emitted.payload.playerSettings[1].rlModelId, 'diverse-1');
    assert.strictEqual(emitted.payload.playerSettings[2].rlModelId, 'diverse-2');
});

runTest('showCreateRoom はRL preload失敗時に部屋作成せず差し替えもしない', async () => {
    const runtime = loadOnlineRuntime();
    runtime.console = Object.assign({}, console, { error() {} });
    runtime.RLModelPortfolio = {
        shouldAvoidSynchronousModelLoad() { return true; },
        preloadEligibleModels() { return Promise.reject(new Error('preload failed')); },
        selectRandomModel() { return { id: 'should-not-freeze' }; },
    };
    runtime.document.getElementById('playerNameInput').value = 'Alice';
    runtime.document.getElementById('onlineCpuSpeed').value = '1500';
    runtime.setOnlineSelectedCount(3);
    runtime.setOnlinePlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'cpu', difficulty: 'strong' },
    ]);

    runtime.showCreateRoom();
    await Promise.resolve();

    const emitted = runtime.getSocketEmits().filter(event => event.name === 'createRoom').pop();
    assert.strictEqual(emitted, undefined);
});

runTest('initOnlineGame: 5人以上のRL CPUはplayerOrder後もrlとして生成する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(
        ['Alice', 'RL CPU', 'Bob', 'Strong CPU', 'Carol'],
        [
            { type: 'human' },
            { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' },
            { type: 'human' },
            { type: 'cpu', difficulty: 'strong' },
            { type: 'human' },
        ],
        [3, 1, 0, 2, 4]
    );

    const game = rt.getGame();
    const cpuPlayers = rt.getCpuPlayers();
    const names = game.players.map(player => player.name);
    assert.strictEqual(names.join(','), 'Strong CPU,RL CPU,Alice,Bob,Carol');
    assert.strictEqual(cpuPlayers.length, 5);
    assert.strictEqual(cpuPlayers[0].difficulty, 'strong');
    assert.strictEqual(cpuPlayers[1].difficulty, 'rl');
    assert.strictEqual(cpuPlayers[1].options.playerCount, 5);
    assert.strictEqual(cpuPlayers[1].options.rlModelId, 'fixed-rl');
    assert.deepStrictEqual(Array.from(rt.getCreatedCpuPlayerCalls().map(call => call.difficulty)), ['strong', 'rl']);
    assert.strictEqual(rt.getCreatedCpuPlayerCalls()[1].options.rlModelId, 'fixed-rl');
    assert.strictEqual(rt.getCreatedCpuPlayerCalls()[1].options.playerCount, 5);
    assert.deepStrictEqual(Array.from(cpuPlayers[0].options.expertOpponentDifficulties), ['strong', 'rl', 'human', 'human', 'human']);
    assert.strictEqual(cpuPlayers[2], null);
});

runTest('initOnlineGame: 統計記録フラグをリセットする', () => {
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    const before = rt.getStatsResetCount();
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    assert.strictEqual(rt.getStatsResetCount(), before + 1);
});

runTest('gameStart はRL CPUモデルをpreloadしてから初期化する', async () => {
    const rt = loadOnlineRuntime();
    let resolvePreload;
    rt.RLModelPortfolio = {
        preloadEligibleModels(playerCount, options) {
            rt.getRlPreloadCalls().push({ playerCount, options });
            return new Promise(resolve => { resolvePreload = resolve; });
        },
    };
    rt.initSocket();

    rt.getSocketHandlers().gameStart({
        playerNames: ['Alice', 'RL CPU', 'Bob'],
        playerSettings: [
            { type: 'human' },
            { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' },
            { type: 'human' },
        ],
        cpuSpeed: 1500,
        playerOrder: [0, 1, 2],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['test-version'],
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 0,
    });

    assert.strictEqual(rt.getGame(), null);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.getRlPreloadCalls().pop())), { playerCount: 3, options: { attempts: 3 } });
    resolvePreload([]);
    await Promise.resolve();

    assert.ok(rt.getGame());
    assert.strictEqual(rt.getCpuPlayers()[1].difficulty, 'rl');
});

runTest('gameStart はRL preload失敗時にオンライン状態と復元bundleを確定しない', async () => {
    const rt = loadOnlineRuntime();
    rt.RLModelPortfolio = {
        preloadEligibleModels() {
            return Promise.reject(new Error('model down'));
        },
    };
    rt.initSocket();

    rt.getSocketHandlers().gameStart({
        playerNames: ['Alice', 'RL CPU', 'Bob'],
        playerSettings: [
            { type: 'human' },
            { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' },
            { type: 'human' },
        ],
        cpuSpeed: 1500,
        playerOrder: [0, 1, 2],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['test-version'],
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 0,
    });
    await Promise.resolve();
    await Promise.resolve();

    assert.strictEqual(rt.getGame(), null);
    assert.strictEqual(rt.getOnlineState().isOnlineGame, false);
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.ok(rt.elements.onlineStatus.textContent.includes('復元を待っています'));
});

runTest('gameStart はサーバーの hostPlayerIndex で stale host 状態を補正する', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    rt.setOnlineState({ isRoomHost: true });
    handlers.roomJoined({ roomId: 'ROOM01', playerIndex: 1, reconnectToken: 'token-bob' });
    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
        gameSchema: { actionVersion: 1, snapshotVersion: 1 },
    });

    assert.strictEqual(rt.getOnlineState().isRoomHost, false);
    const storedGameStart = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    assert.strictEqual(storedGameStart.hostPlayerIndex, 0);
    assert.deepStrictEqual(storedGameStart.gameSchema, { actionVersion: 1, snapshotVersion: 1 });
});

runTest('initSocket gameStart はバージョン不一致時だけ警告ログを追加する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['same', 'same'],
        hostlessRestoreCapabilities: [1, 1],
        hostlessRestoreGeneration: 2,
        hostlessRestoreCount: 1,
    });
    assert.ok(!rt.getGame().log.some(entry => entry.message.includes('バージョン不一致')));
    const storedHostlessStart = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    assert.deepStrictEqual(storedHostlessStart.hostlessRestoreCapabilities, [1, 1]);
    assert.strictEqual(storedHostlessStart.hostlessRestoreGeneration, 2);
    assert.strictEqual(storedHostlessStart.hostlessRestoreCount, 1);

    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['old', 'new'],
    });

    const mismatchLog = rt.getGame().log.find(entry => entry.message.includes('バージョン不一致'));
    assert.ok(mismatchLog);
    assert.strictEqual(mismatchLog.type, LOG_TYPES.SYSTEM);
    assert.ok(mismatchLog.message.includes('全員アプリをリロードしてください'));
});

runTest('disconnect during initial RL preload invalidates stale start and reconnects canonically', async () => {
    const runtime = loadOnlineRuntime();
    let resolvePreload;
    runtime.RLModelPortfolio = { preloadEligibleModels() { return new Promise(resolve => { resolvePreload = resolve; }); } };
    runtime.initSocket();
    runtime.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 0, myPlayerName: 'Alice', reconnectToken: 'token-a' });
    const handlers = runtime.getSocketHandlers();
    handlers.gameStart({ playerNames: ['Alice', 'Bob'], playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' }], playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, actionSeq: 0 });

    handlers.disconnect();
    handlers.connect();
    resolvePreload([]);
    await Promise.resolve();

    assert.strictEqual(runtime.getGame(), null);
    assert.strictEqual(runtime.getOnlineState().isReconnectingOnline, true);
    assert.ok(runtime.getSocketEmits().some(event => event.name === 'rejoinRoom'));
});

runTest('gameStart queues actions and host changes while RL preload is pending', async () => {
    const runtime = loadOnlineRuntime(); let resolvePreload;
    runtime.window.MACHIKORO_ONLINE_RECONNECT_QUEUE_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RECONNECT_QUEUE_EFFECT_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_HOST_CHANGED_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_HOST_CHANGED_EFFECT_AUTHORITY_ENABLED = true;
    runtime.RLModelPortfolio = { preloadEligibleModels() { return new Promise(resolve => { resolvePreload = resolve; }); } };
    runtime.initSocket(); runtime.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 1, myPlayerName: 'Bob', reconnectToken: 'token-b' });
    const handlers = runtime.getSocketHandlers();
    handlers.gameStart({ playerNames: ['Alice', 'Bob'], playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' }], playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, hostEpoch: 1, actionSeq: 0 });
    handlers.gameAction({
        action: 'rollDice',
        data: { forceDice: 3, tunaDice: [1, 1] },
        playerIndex: 0,
        seq: 1,
    });
    handlers.playerDisconnected({ playerIndex: 0, playerName: 'Alice' });
    handlers.hostChanged({ newHostPlayerIndex: 1, hostEpoch: 2 });
    handlers.playerRejoined({ playerIndex: 0, playerName: 'Alice', gameGeneration: 0,
        reconnectTokenHashes: ['renewed', 'same'] });
    assert.strictEqual(runtime.getGame(), null); resolvePreload([]); await Promise.resolve();
    assert.ok(runtime.getGame()); assert.strictEqual(runtime._readOnlineActionLog().length, 1);
    assert.strictEqual(runtime._readOnlineGameStartPayload().hostPlayerIndex, 1); assert.strictEqual(runtime.getOnlineState().isRoomHost, true);
    assert.deepStrictEqual(Array.from(runtime.getGame().log, entry => entry.message)
        .filter(message => message.startsWith('🔌 Alice')), [
        '🔌 Aliceが切断しました', '🔌 Aliceが再接続しました',
    ]);
    assert.strictEqual(runtime._readOnlineGameStartPayload().reconnectTokenHashes[0], 'renewed');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueuePlanSelection())), {
        source: 'pure-plan',
        matched: true,
        fallbackReason: '',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueEffectSelection())), {
        source: 'pure-executor',
        fallbackReason: '',
    });
    assert.strictEqual(runtime.getOnlineHostChangedPlanSelection().source, 'pure-plan');
    assert.strictEqual(runtime.getOnlineHostChangedPlanSelection().plan.isHost, true);
    assert.strictEqual(runtime.getOnlineHostChangedEffectSelection().source, 'executor');
});

runTest('オンラインの人数変更は適用不能なRLモデルを解除し、新しい人数で割り当てたIDだけを送る', async () => {
    const { RLModelPortfolio: portfolio } = require('../../helpers/rl-model-portfolio').loadPortfolio();
    const runtime = loadOnlineRuntime();
    runtime.RLModelPortfolio = {
        ...portfolio,
        preloadSelectedModels: () => Promise.resolve([]),
        selectedLoadState: () => ({ status: 'ready', ready: 1, total: 1, errors: [] }),
    };
    runtime.document.getElementById('playerNameInput').value = 'Alice';
    runtime.document.getElementById('onlineCpuSpeed').value = '1500';
    runtime.setOnlineSelectedCount(2);
    runtime.setOnlinePlayerSettings([{ type: 'human' }, { type: 'cpu', difficulty: 'rl' }]);
    runtime.renderOnlinePlayerSettings();
    const seat = () => vm.runInContext('onlineSetupStateController.snapshot().playerSettings[1]', runtime);
    assert.ok(portfolio.modelById(seat().rlModelId, 2));
    runtime.changeOnlineCount(1);
    const common = portfolio.modelById('seed103', 3).id;
    assert.ok(portfolio.modelById(seat().rlModelId, 3));
    runtime.onChangeOnlineRlModel(1, common);
    runtime.changeOnlineCount(1);
    assert.strictEqual(seat().rlModelSelection, 'manual');
    assert.strictEqual(seat().rlModelId, common);
    const fourOnly = portfolio.modelById('seed145', 4).id;
    runtime.onChangeOnlineRlModel(1, fourOnly);
    assert.strictEqual(seat().rlModelId, fourOnly);
    runtime.changeOnlineCount(-1);
    assert.strictEqual(seat().rlModelSelection, 'auto');
    assert.ok(portfolio.modelById(seat().rlModelId, 3));
    runtime.showCreateRoom();
    await Promise.resolve();
    const emitted = runtime.getSocketEmits().filter(event => event.name === 'createRoom').pop();
    assert.ok(emitted);
    assert.strictEqual(emitted.payload.playerSettings[1].rlModelId, seat().rlModelId);
});

runTest('参加先と復元元の設定を読み込んでも自分の作成席や手動モデルを上書きしない', async () => {
    const { RLModelPortfolio: portfolio } = require('../../helpers/rl-model-portfolio').loadPortfolio();
    const runtime = loadOnlineRuntime();
    const human = { type: 'human' };
    const own = portfolio.modelById('seed71', 2);
    runtime.RLModelPortfolio = {
        ...portfolio,
        preloadSelectedModels(count, settings) {
            return Promise.resolve(portfolio.selectedModels(count, settings));
        },
        selectedLoadState: () => ({ status: 'ready', ready: 1, total: 1, errors: [] }),
    };
    runtime.setOnlineSelectedCount(2);
    runtime.setOnlinePlayerSettings([human, {
        type: 'cpu', difficulty: 'rl', rlModelId: own.id, rlModelSelection: 'manual',
    }]);
    const snapshot = () => vm.runInContext('onlineSetupStateController.snapshot()', runtime);
    const before = snapshot();
    const preload = vm.runInContext('preloadOnlineRlModelsForSettings', runtime);
    const remote = portfolio.assignModelIds([human, { type: 'cpu', difficulty: 'rl' }, human], 3);
    assert.strictEqual(preload(2, [human, human]), null);
    assert.deepStrictEqual(snapshot(), before);
    const models = await preload(3, remote);
    assert.strictEqual(models[0].id, remote[1].rlModelId);
    await assert.rejects(preload(2, remote.slice(0, 2)), /RL model is not available/);
    await assert.rejects(preload(3, [human, { ...remote[1], rlModelSha256: 'wrong' }, human]), /digest mismatch/);
    assert.deepStrictEqual(snapshot(), before);
    runtime.document.getElementById('playerNameInput').value = 'Alice';
    runtime.document.getElementById('onlineCpuSpeed').value = '1500';
    runtime.showCreateRoom();
    await Promise.resolve();
    const emitted = runtime.getSocketEmits().find(event => event.name === 'createRoom');
    assert.strictEqual(emitted.payload.playerCount, 2);
    assert.strictEqual(emitted.payload.playerSettings[1].rlModelId, own.id);
    assert.strictEqual(snapshot().playerSettings[1].rlModelSelection, 'manual');
});
