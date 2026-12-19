const assert = require('assert');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

const rt = loadOnlineRuntime();
const { GameManager, Player, CARDS, GAME_PHASES } = rt;

function makeGame(count = 2) {
    const game = new GameManager(count);
    rt.setGame(game);
    for (const card of CARDS) rt.getShopStock()[card.name] = 6;
    return game;
}

runTest('GAME_ACTION_REGISTRY は client applyAction で網羅される', () => {
    const runtime = loadOnlineRuntime();
    const actions = Object.values(runtime.GAME_ACTIONS).sort();
    const registry = runtime.GAME_ACTION_REGISTRY;

    assert.deepStrictEqual(Object.keys(registry).sort(), actions);
    for (const action of actions) {
        const entry = registry[action];
        assert.strictEqual(entry.action, action);
        assert.ok(entry.payloadKind);
        assert.strictEqual(entry.clientApply, true);
    }

    const clientActions = actions.filter(action => registry[action].clientApply);
    const engineActions = Array.from(runtime.GameEngine.handledActions).sort();
    assert.deepStrictEqual(engineActions, clientActions);
});

// ===== applyAction =====
runTest('applyAction rollDice: ROLLフェーズからPENDING/BUILDへ遷移する', () => {
    const game = makeGame(2);
    assert.strictEqual(game.phase, GAME_PHASES.ROLL);
    rt.applyAction('rollDice', { forceDice: 3, tunaDice: [1, 1] });
    const after = rt.getGame().phase;
    assert.ok(after === GAME_PHASES.PENDING || after === GAME_PHASES.BUILD,
        `expected PENDING or BUILD, got ${after}`);
});

runTest('applyAction buildCard: カードがプレイヤーに追加されSHOP_STOCKが減る', () => {
    makeGame(2);
    // BUILDフェーズへ進める
    rt.applyAction('rollDice', { forceDice: 3, tunaDice: [1, 1] });
    // pendingがあればスキップ（テスト簡略化のため直接フェーズを設定）
    const g = rt.getGame();
    g.phase = GAME_PHASES.BUILD;

    const beforeCards = g.currentPlayer().cards.length;
    const beforeStock = rt.getShopStock()['麦畑'];
    rt.applyAction('buildCard', { cardName: '麦畑' });
    assert.strictEqual(g.currentPlayer().cards.length, beforeCards + 1);
    assert.strictEqual(rt.getShopStock()['麦畑'], beforeStock - 1);
});

runTest('applyAction buildCard: コイン不足だとカードが追加されずSHOP_STOCKも変わらない', () => {
    const game = makeGame(2);
    game.phase = GAME_PHASES.BUILD;
    const player = game.currentPlayer();
    player.coins = 0; // 所持金0
    const beforeCards = player.cards.length;
    const beforeStock = rt.getShopStock()['鉱山']; // cost 6
    rt.applyAction('buildCard', { cardName: '鉱山' });
    assert.strictEqual(player.cards.length, beforeCards);
    assert.strictEqual(rt.getShopStock()['鉱山'], beforeStock);
});

runTest('applyAction buildLandmark: ランドマークが建設される', () => {
    const game = makeGame(2);
    game.phase = GAME_PHASES.BUILD;
    const player = game.currentPlayer();
    player.coins = 10;
    rt.applyAction('buildLandmark', { name: '駅' });
    assert.strictEqual(rt.getGame().currentPlayer().landmarks['駅'], true);
});

runTest('applyAction nextTurn: ターンが次のプレイヤーへ進む', () => {
    const game = makeGame(2);
    game.phase = GAME_PHASES.BUILD;
    const before = game.currentPlayerIndex;
    rt.applyAction('nextTurn', {});
    assert.notStrictEqual(rt.getGame().currentPlayerIndex, before);
});

runTest('online replay Game Engine shadowはproduction未注入時に従来mutable経路だけを使う', () => {
    const runtime = loadOnlineRuntime();
    const game = new runtime.GameManager(2);
    runtime.setGame(game);
    runtime.CARDS.forEach(card => { runtime.getShopStock()[card.name] = 6; });
    assert.strictEqual(runtime.applyReplayedAction('rollDice', { forceDice: 3, tunaDice: [1, 1] }), true);
    assert.strictEqual(game.phase, runtime.GAME_PHASES.BUILD);
    const outcome = runtime.getOnlineGameEngineShadowOutcome();
    assert.strictEqual(outcome.report, null);
    assert.strictEqual(outcome.authority.authority, 'mutable');
    assert.strictEqual(outcome.authority.reason, 'disabled');
});

runTest('online replay Game Engine shadowはdetached transitionとlegacy結果の一致を記録する', () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_GAME_ENGINE_SHADOW_ENABLED = true;
    const game = new runtime.GameManager(2);
    runtime.setGame(game);
    runtime.CARDS.forEach(card => { runtime.getShopStock()[card.name] = 6; });
    assert.strictEqual(runtime.applyReplayedAction('rollDice', { forceDice: 3, tunaDice: [1, 1] }), true);
    const outcome = runtime.getOnlineGameEngineShadowOutcome();
    assert.strictEqual(outcome.report.status, 'matched');
    assert.strictEqual(outcome.authority.authority, 'mutable');
    assert.strictEqual(outcome.authority.reason, 'disabled');
    assert.strictEqual(runtime.getGame(), game);
});

runTest('online replay Game Engine authorityは明示flag時にdetached stateを先行採用する', () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_GAME_ENGINE_SHADOW_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_GAME_ENGINE_AUTHORITY_ENABLED = true;
    const game = new runtime.GameManager(2);
    game.phase = runtime.GAME_PHASES.BUILD;
    runtime.setGame(game);
    runtime.CARDS.forEach(card => { runtime.getShopStock()[card.name] = 6; });
    assert.strictEqual(runtime.applyReplayedAction('nextTurn', {}), true);
    const outcome = runtime.getOnlineGameEngineShadowOutcome();
    assert.strictEqual(outcome.report.status, 'authority-direct');
    assert.strictEqual(outcome.authority.authority, 'pure-transition');
    assert.strictEqual(outcome.authority.reason, '');
    assert.notStrictEqual(runtime.getGame(), game);
    assert.strictEqual(runtime.getGame().currentPlayerIndex, 1);
    assert.strictEqual(runtime.getGame().phase, runtime.GAME_PHASES.ROLL);
});

runTest('online replay Game Engine authorityはdetached採用失敗時にlegacy結果へfallbackする', () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_GAME_ENGINE_SHADOW_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_GAME_ENGINE_AUTHORITY_ENABLED = true;
    const game = new runtime.GameManager(2);
    game.phase = runtime.GAME_PHASES.BUILD;
    runtime.setGame(game);
    runtime.CARDS.forEach(card => { runtime.getShopStock()[card.name] = 6; });
    vm.runInContext('_adoptOnlineGameEngineShadowSnapshot = () => false;', runtime);
    assert.strictEqual(runtime.applyReplayedAction('nextTurn', {}), true);
    const outcome = runtime.getOnlineGameEngineShadowOutcome();
    assert.strictEqual(outcome.report.status, 'matched');
    assert.strictEqual(outcome.authority.authority, 'mutable');
    assert.strictEqual(outcome.authority.reason, 'adoption-failed');
    assert.strictEqual(runtime.getGame(), game);
    assert.strictEqual(game.currentPlayerIndex, 1);
});

runTest('online replay Game Engine authorityは固定action列でlegacy snapshotと一致する', () => {
    const legacy = loadOnlineRuntime();
    const authoritative = loadOnlineRuntime();
    authoritative.window.MACHIKORO_ONLINE_GAME_ENGINE_SHADOW_ENABLED = true;
    authoritative.window.MACHIKORO_ONLINE_GAME_ENGINE_AUTHORITY_ENABLED = true;
    [legacy, authoritative].forEach(runtime => {
        runtime.setEnabledCards(new Set(runtime.CARDS.map(card => card.name)));
        runtime.setEnabledLandmarks(new Set(runtime.Player.landmarkNames()));
        runtime.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    });
    const actions = [
        { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] } },
        { action: 'buildCard', data: { cardName: '麦畑' } },
        { action: 'nextTurn', data: {} },
        { action: 'rollDice', data: { forceDice: 2, tunaDice: [1, 1] } },
        { action: 'buildCard', data: { cardName: 'パン屋' } },
    ];
    actions.forEach(entry => {
        assert.strictEqual(legacy.applyReplayedAction(entry.action, entry.data), true, entry.action);
        assert.strictEqual(authoritative.applyReplayedAction(entry.action, entry.data), true, entry.action);
        const outcome = authoritative.getOnlineGameEngineShadowOutcome();
        assert.strictEqual(outcome.report.status, 'authority-direct', entry.action);
        assert.strictEqual(outcome.authority.authority, 'pure-transition', entry.action);
    });
    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(authoritative.buildOnlineSnapshot())),
        JSON.parse(JSON.stringify(legacy.buildOnlineSnapshot()))
    );
});

runTest('applyAction skipReroll: REROLL_CONFIRMフェーズを抜ける', () => {
    const game = makeGame(2);
    // 駅+電波塔があるとREROLL_CONFIRMになる
    game.currentPlayer().landmarks['駅'] = true;
    game.currentPlayer().landmarks['電波塔'] = true;
    rt.applyAction('rollDice', { forceDice: null, tunaDice: null });
    // selectDiceを実行（1個選択）
    rt.applyAction('selectDice', { useTwo: false, d1: 3, d2: 0, tunaDice: [1, 1] });
    assert.strictEqual(rt.getGame().phase, GAME_PHASES.REROLL_CONFIRM);
    rt.applyAction('skipReroll', {});
    const after = rt.getGame().phase;
    assert.ok(after === GAME_PHASES.PENDING || after === GAME_PHASES.BUILD,
        `expected PENDING or BUILD after skipReroll, got ${after}`);
});

runTest('actionAccepted undoBuild は送信者もサーバー確定stateへ補正する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    const handlers = rt.getSocketHandlers();
    const serverGame = new GameManager(2);
    serverGame.players[0].coins = 12;

    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'undoBuild', data: { state: { game: serverGame } }, playerIndex: 0, clientActionId: 'undo-accepted-1'
    }));
    handlers.actionAccepted({ action: 'undoBuild', data: { state: { game: serverGame } }, playerIndex: 0, clientActionId: 'undo-accepted-1' });

    assert.strictEqual(rt.getGame(), serverGame);
    assert.strictEqual(rt.getGame().players[0].coins, 12);
});

runTest('actionAccepted buildCard は送信者の undoState を復元snapshot用に保持する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    rt.getGame().phase = GAME_PHASES.BUILD;
    rt.getGame().players[0].coins = 4;

    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'buildCard', data: { cardName: 'カフェ' }, playerIndex: 0, seq: 1, clientActionId: 'accepted-build-1'
    }));
    rt.getSocketHandlers().actionAccepted({
        action: 'buildCard',
        data: { cardName: 'カフェ' },
        playerIndex: 0,
        seq: 1,
        clientActionId: 'accepted-build-1',
    });

    const undoState = rt.getUndoState();
    assert.ok(undoState);
    assert.strictEqual(undoState.playerCoins[0], 4);
    assert.strictEqual(undoState.shopStock['カフェ'], 6);
    assert.strictEqual(rt.buildOnlineSnapshot().undoState.playerCoins[0], 4);
});

runTest('gameAction buildCard は受信側の undoState を復元snapshot用に保持する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.getSocketHandlers().gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
    });
    rt.getGame().phase = GAME_PHASES.BUILD;
    rt.getGame().players[0].coins = 4;

    rt.getSocketHandlers().gameAction({
        action: 'buildCard',
        data: { cardName: 'カフェ' },
        playerIndex: 0,
        seq: 1,
        clientActionId: 'remote-build-1',
    });

    const undoState = rt.getUndoState();
    assert.ok(undoState);
    assert.strictEqual(undoState.playerCoins[0], 4);
    assert.strictEqual(undoState.shopStock['カフェ'], 6);
    assert.strictEqual(rt.buildOnlineSnapshot().undoState.playerCoins[0], 4);
});
