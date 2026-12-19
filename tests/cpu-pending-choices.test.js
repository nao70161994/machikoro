const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const { loadCPURuntime } = require('./helpers/runtime-loaders');

const runtime = loadCPURuntime();
const { CPU, GameManager, Player, createCardByName, LANDMARK_NAMES } = runtime;

runTest('chooseTVTarget: expert v2 simple はTV価値が高い相手を選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(3);
    game.players[1].coins = 3;
    game.players[2].coins = 5;
    assert.strictEqual(cpu.chooseTVTarget(game), 2);
});

runTest('chooseTVTarget: expert v2 simple は奪取上限が同じなら勝利に近い相手を選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(3);
    game.players[1].coins = 8;
    game.players[2].coins = 5;
    game.players[2].landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[2].landmarks[LANDMARK_NAMES.HARBOR] = true;
    assert.strictEqual(cpu.chooseTVTarget(game), 2);
});

runTest('chooseTVTarget: expert v2 simple は奪取額をランドマーク数より優先する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(3);
    game.players[1].coins = 4;
    game.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[1].landmarks[LANDMARK_NAMES.HARBOR] = true;
    game.players[1].landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    game.players[2].coins = 5;
    assert.strictEqual(cpu.chooseTVTarget(game), 2);
});

runTest('chooseTVTarget: expert v2 simple は denial mode ならランドマーク阻止を加味する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertTvMode: "denial" });
    const game = new GameManager(3);
    game.enabledLandmarks = new Set([LANDMARK_NAMES.STATION]);
    game.players[1].coins = Player.landmarkCost(LANDMARK_NAMES.STATION);
    game.players[2].coins = 5;
    game.players[2].landmarks[LANDMARK_NAMES.STATION] = true;
    assert.strictEqual(cpu.chooseTVTarget(game), 1);
});

runTest('chooseTVTarget: expert v2 simple は random mode なら合法対象からランダムに選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertTvMode: "random" });
    const game = new GameManager(3);
    game.players[1].coins = 3;
    game.players[2].coins = 5;
    const originalRandom = runtime.Math.random;
    runtime.Math.random = () => 0.99;
    try {
        assert.strictEqual(cpu.chooseTVTarget(game), 2);
    } finally {
        runtime.Math.random = originalRandom;
    }
});

runTest('chooseTVTarget: expert v2 simple は全相手0コインでも合法対象を返す', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(3);
    game.players[1].coins = 0;
    game.players[2].coins = 0;
    assert.strictEqual(cpu.chooseTVTarget(game), 1);
});

runTest('chooseBusinessMove: expert v2 simple は一番いらない自分カードと一番欲しい相手カードを選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    current.cards = [createCardByName('パン屋'), createCardByName('麦畑')];
    current.dormantCards = [];
    target.cards = [createCardByName('牧場'), createCardByName('鉱山')];
    target.dormantCards = [];
    const move = cpu.chooseBusinessMove(game);
    assert.strictEqual(move.myCard, 0);
    assert.strictEqual(move.targetIndex, 1);
    assert.strictEqual(move.theirCard, 1);
});

runTest('chooseBusinessMove: expert v2 simple は低価値な貸金業を渡す候補にする', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    current.cards = [createCardByName('パン屋'), createCardByName('貸金業')];
    current.dormantCards = [];
    target.cards = [createCardByName('牧場'), createCardByName('鉱山')];
    target.dormantCards = [];

    const move = cpu.chooseBusinessMove(game);
    assert.strictEqual(move.myCard, 1);
});

runTest('chooseBusinessMove: expert v2 simple は business simple で単純交換を使う', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertBusinessMode: "simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    current.cards = [createCardByName('パン屋'), createCardByName('貸金業')];
    current.dormantCards = [];
    target.cards = [createCardByName('牧場'), createCardByName('鉱山')];
    target.dormantCards = [];

    const simpleMove = cpu._chooseSimpleBusinessMove(game);
    const move = cpu.chooseBusinessMove(game);
    assert.deepStrictEqual(move, simpleMove);
});

runTest('chooseBusinessMove: expert v2 simple は低価値な改装屋を渡す候補にする', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    current.cards = [createCardByName('パン屋'), createCardByName('改装屋')];
    current.dormantCards = [];
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    target.cards = [createCardByName('ブドウ園'), createCardByName('鉱山')];
    target.dormantCards = [];
    target.landmarks[LANDMARK_NAMES.STATION] = true;
    target.landmarks[LANDMARK_NAMES.HARBOR] = true;
    target.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;

    const move = cpu.chooseBusinessMove(game);
    assert.strictEqual(move.myCard, 1);
    assert.strictEqual(move.targetIndex, 1);
});

runTest('chooseBusinessMove: expert v2 simple は改装屋でも simple 選択を維持する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    current.cards = [createCardByName('パン屋'), createCardByName('改装屋')];
    current.dormantCards = [];
    target.cards = [createCardByName('牧場'), createCardByName('鉱山')];
    target.dormantCards = [];

    const simpleMove = cpu._chooseSimpleBusinessMove(game);
    const move = cpu.chooseBusinessMove(game);
    assert.deepStrictEqual(move, simpleMove);
    assert.strictEqual(current.cards[move.myCard].name, current.cards[simpleMove.myCard].name);
    assert.strictEqual(target.cards[move.theirCard].name, '鉱山');
});

runTest('chooseBusinessMove: expert v2 simple は random mode なら合法手からランダムに選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertBusinessMode: "random" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    current.cards = [createCardByName('パン屋'), createCardByName('麦畑')];
    current.dormantCards = [];
    target.cards = [createCardByName('牧場'), createCardByName('鉱山')];
    target.dormantCards = [];
    const originalRandom = runtime.Math.random;
    runtime.Math.random = () => 0.99;
    try {
        const move = cpu.chooseBusinessMove(game);
        assert.strictEqual(move.myCard, 1);
        assert.strictEqual(move.targetIndex, 1);
        assert.strictEqual(move.theirCard, 1);
    } finally {
        runtime.Math.random = originalRandom;
    }
});

runTest('chooseTVTarget: 勝利に近い相手を優先して狙う', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(3);
    const targetByCoins = game.players[1];
    const targetByLead = game.players[2];

    targetByCoins.coins = 8;
    targetByLead.coins = 4;
    targetByLead.landmarks[LANDMARK_NAMES.STATION] = true;
    targetByLead.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    targetByLead.landmarks[LANDMARK_NAMES.HARBOR] = true;
    targetByLead.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;

    assert.strictEqual(cpu.chooseTVTarget(game), 2);
});

runTest('chooseTVTarget: expert は盤面評価で対象を選ぶ', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(3);

    game.currentPlayer().coins = 0;
    game.players[1].coins = 5;
    game.players[2].coins = 5;
    game.players[2].landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[2].landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    game.players[2].landmarks[LANDMARK_NAMES.HARBOR] = true;
    game.players[2].landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;

    const score1 = cpu._scoreExpertPendingChoice(game, clone => clone.resolveTV(1));
    const score2 = cpu._scoreExpertPendingChoice(game, clone => clone.resolveTV(2));
    const expected = score2 > score1 ? 2 : 1;

    assert.strictEqual(cpu.chooseTVTarget(game), expected);
});

runTest('chooseBusinessMove: 弱い自分のカードを強い相手カードと交換する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const opponent = game.players[1];

    current.cards = [createCardByName('麦畑'), createCardByName('コンビニ')];
    current.dormantCards = [];
    opponent.cards = [createCardByName('鉱山'), createCardByName('森林')];
    opponent.dormantCards = [];

    const move = cpu.chooseBusinessMove(game);
    assert.ok(move);
    assert.strictEqual(current.cards[move.myCard].name, '麦畑');
    assert.strictEqual(opponent.cards[move.theirCard].name, '鉱山');
    assert.strictEqual(move.targetIndex, 1);
});

runTest('chooseBusinessMove: expert は盤面評価で交換先を選ぶ', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const opponent = game.players[1];

    current.cards = [createCardByName('麦畑'), createCardByName('コンビニ')];
    current.dormantCards = [];
    opponent.cards = [createCardByName('鉱山'), createCardByName('森林')];
    opponent.dormantCards = [];

    const move = cpu.chooseBusinessMove(game);
    assert.ok(move);
    assert.strictEqual(current.cards[move.myCard].name, '麦畑');
    assert.strictEqual(opponent.cards[move.theirCard].name, '鉱山');
});

runTest('chooseBusinessMove: expert は多人数戦でリーダー妨害を優先できる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const leader = game.players[1];
    const other = game.players[2];

    current.cards = [createCardByName('麦畑')];
    current.dormantCards = [];
    leader.coins = 9;
    leader.landmarks[LANDMARK_NAMES.STATION] = true;
    leader.cards = [createCardByName('鉱山')];
    leader.dormantCards = [];
    other.cards = [createCardByName('森林')];
    other.dormantCards = [];

    const move = cpu.chooseBusinessMove(game);
    assert.ok(move);
    assert.strictEqual(move.targetIndex, 1);
});

runTest('chooseBusinessMove: strong は相手のキーカードを交換対象にしやすい', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.cards = [createCardByName('パン屋')];
    current.dormantCards = [];

    game.players[1].cards = [
        createCardByName('牧場'),
        createCardByName('牧場'),
        createCardByName('牧場'),
        createCardByName('チーズ工場'),
        createCardByName('カフェ'),
    ];
    game.players[1].dormantCards = [];

    game.players[2].cards = [
        createCardByName('カフェ'),
        createCardByName('麦畑'),
    ];
    game.players[2].dormantCards = [];

    const move = cpu.chooseBusinessMove(game);
    const target = game.players[move.targetIndex];
    const theirCard = target.cards[move.theirCard];

    assert.strictEqual(move.targetIndex, 1);
    assert.strictEqual(theirCard.name, 'チーズ工場');
});

runTest('chooseCleaningTarget: 自分より相手の被害が大きいカード名を選ぶ', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(3);
    const current = game.currentPlayer();

    current.cards = [createCardByName('パン屋')];
    current.dormantCards = [];
    game.players[1].cards = [createCardByName('カフェ'), createCardByName('カフェ'), createCardByName('カフェ')];
    game.players[1].dormantCards = [];
    game.players[2].cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    game.players[2].dormantCards = [];

    assert.strictEqual(cpu.chooseCleaningTarget(game), 'カフェ');
});

runTest('chooseCleaningTarget: expert v2 simple は自分への被害を差し引いて多いカード名を選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(3);
    game.currentPlayer().cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    game.currentPlayer().dormantCards = [];
    game.players[1].cards = [createCardByName('カフェ'), createCardByName('牧場')];
    game.players[1].dormantCards = [];
    game.players[2].cards = [createCardByName('カフェ'), createCardByName('パン屋'), createCardByName('パン屋')];
    game.players[2].dormantCards = [];
    assert.strictEqual(cpu.chooseCleaningTarget(game), 'パン屋');
});

runTest('chooseCleaningTarget: expert v2 simple は random mode なら候補からランダムに選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertCleaningMode: "random" });
    const game = new GameManager(3);
    game.currentPlayer().cards = [createCardByName('カフェ')];
    game.currentPlayer().dormantCards = [];
    game.players[1].cards = [createCardByName('カフェ'), createCardByName('牧場')];
    game.players[1].dormantCards = [];
    game.players[2].cards = [createCardByName('カフェ'), createCardByName('パン屋')];
    game.players[2].dormantCards = [];
    const originalRandom = runtime.Math.random;
    runtime.Math.random = () => 0.99;
    try {
        assert.strictEqual(cpu.chooseCleaningTarget(game), 'パン屋');
    } finally {
        runtime.Math.random = originalRandom;
    }
});

runTest('chooseCleaningTarget: expert は盤面評価で休業対象を選ぶ', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(3);
    const current = game.currentPlayer();

    current.cards = [createCardByName('パン屋')];
    current.dormantCards = [];
    game.players[1].cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    game.players[1].dormantCards = [];
    game.players[2].cards = [createCardByName('カフェ')];
    game.players[2].dormantCards = [];

    assert.strictEqual(cpu.chooseCleaningTarget(game), 'カフェ');
});

runTest('chooseCleaningTarget: expert は多人数戦でリーダーの主力を狙いやすい', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    const leader = game.players[1];
    const other = game.players[2];

    leader.coins = 8;
    leader.landmarks[LANDMARK_NAMES.STATION] = true;
    leader.cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    leader.dormantCards = [];
    other.cards = [createCardByName('パン屋'), createCardByName('パン屋')];
    other.dormantCards = [];

    assert.strictEqual(cpu.chooseCleaningTarget(game), 'カフェ');
});

runTest('chooseCleaningTarget: strong は相手エンジンの主力カード名を狙いやすい', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.cards = [createCardByName('パン屋')];
    current.dormantCards = [];

    game.players[1].cards = [
        createCardByName('牧場'),
        createCardByName('牧場'),
        createCardByName('牧場'),
        createCardByName('チーズ工場'),
        createCardByName('チーズ工場'),
    ];
    game.players[1].dormantCards = [];

    game.players[2].cards = [
        createCardByName('カフェ'),
        createCardByName('カフェ'),
        createCardByName('カフェ'),
    ];
    game.players[2].dormantCards = [];

    assert.strictEqual(cpu.chooseCleaningTarget(game), 'チーズ工場');
});

runTest('chooseMoverMove: 価値の低い休業中カードを優先して渡す', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(3);
    const current = game.currentPlayer();

    const wheat = createCardByName('麦畑');
    const mine = createCardByName('鉱山');
    current.cards = [wheat, mine];
    current.dormantCards = [wheat];

    const move = cpu.chooseMoverMove(game);
    assert.ok(move);
    assert.strictEqual(current.cards[move.cardIndex].name, '麦畑');
});

runTest('chooseMoverMove: expert は盤面評価で渡すカードを選ぶ', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(3);
    const current = game.currentPlayer();

    const wheat = createCardByName('麦畑');
    const mine = createCardByName('鉱山');
    current.cards = [wheat, mine];
    current.dormantCards = [wheat];

    const move = cpu.chooseMoverMove(game);
    assert.ok(move);
    assert.strictEqual(current.cards[move.cardIndex].name, '麦畑');
});

runTest('chooseMoverMove: expert は多人数戦でリーダーへ渡しにくい', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const leader = game.players[1];

    leader.coins = 8;
    leader.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('麦畑')];
    current.dormantCards = [];

    const move = cpu.chooseMoverMove(game);
    assert.ok(move);
    assert.notStrictEqual(move.targetIndex, 1);
});

runTest('chooseMoverMove: expert v2 simple は random mode なら合法手からランダムに選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertMoverMode: "random" });
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.cards = [createCardByName('パン屋'), createCardByName('牧場')];
    current.dormantCards = [current.cards[1]];
    const originalRandom = runtime.Math.random;
    runtime.Math.random = () => 0.99;
    try {
        const move = cpu.chooseMoverMove(game);
        assert.strictEqual(move.cardIndex, 1);
        assert.strictEqual(move.targetIndex, 2);
    } finally {
        runtime.Math.random = originalRandom;
    }
});

runTest('chooseMoverMove: expert v2 simple は simple mode なら損の小さい移動を選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertMoverMode: "simple" });
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.cards = [createCardByName('コンビニ'), createCardByName('牧場')];
    current.dormantCards = [current.cards[1]];
    game.players[1].cards = [createCardByName('パン屋')];
    game.players[1].dormantCards = [];
    game.players[2].cards = [createCardByName('コンビニ')];
    game.players[2].dormantCards = [];
    const move = cpu.chooseMoverMove(game);
    assert.strictEqual(move.cardIndex, 1);
});

runTest('chooseMoverMove: expert v2 simple は貸金業を押し付けカードとして優先して渡す', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertMoverMode: "simple" });
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.cards = [createCardByName('パン屋'), createCardByName('貸金業')];
    current.dormantCards = [];
    game.players[1].cards = [createCardByName('牧場')];
    game.players[1].dormantCards = [];
    game.players[2].cards = [createCardByName('コンビニ')];
    game.players[2].dormantCards = [];

    const move = cpu.chooseMoverMove(game);
    assert.strictEqual(move.cardIndex, 1);
});

runTest('chooseMoverMove: expert v2 simple は相手に重い改装屋を押し付けられるなら優先する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertMoverMode: "simple" });
    const game = new GameManager(3);
    const current = game.currentPlayer();
    const target = game.players[1];
    current.cards = [createCardByName('パン屋'), createCardByName('改装屋')];
    current.dormantCards = [];
    target.cards = [createCardByName('改装屋'), createCardByName('改装屋'), createCardByName('牧場')];
    target.dormantCards = [];
    target.landmarks[LANDMARK_NAMES.STATION] = true;
    target.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    target.landmarks[LANDMARK_NAMES.HARBOR] = true;
    target.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    target.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    target.landmarks[LANDMARK_NAMES.AIRPORT] = true;
    game.players[2].cards = [createCardByName('コンビニ')];
    game.players[2].dormantCards = [];

    const move = cpu.chooseMoverMove(game);
    assert.strictEqual(move.cardIndex, 1);
    assert.strictEqual(move.targetIndex, 1);
});

runTest('expert fast mode は lookahead を軽くする', () => {
    const cpu = new CPU("expert", { simulationMode: "fast" });
    const game = new GameManager(4);

    cpu._syncExpertTuningForGame(game);

    assert.ok(cpu.expertTuning.lookaheadWeight < cpu.baseExpertTuning.lookaheadWeight);
    assert.ok(cpu.expertTuning.lateGameLookaheadStepsPerPlayer < cpu.baseExpertTuning.lateGameLookaheadStepsPerPlayer);
});

runTest('expert lite mode は fast よりさらに lookahead を軽くする', () => {
    const fastCpu = new CPU("expert", { simulationMode: "fast" });
    const liteCpu = new CPU("expert", { simulationMode: "lite" });
    const game = new GameManager(4);

    fastCpu._syncExpertTuningForGame(game);
    liteCpu._syncExpertTuningForGame(game);

    assert.ok(liteCpu.expertTuning.lookaheadWeight < fastCpu.expertTuning.lookaheadWeight);
    assert.ok(liteCpu.expertTuning.lateGameLookaheadStepsPerPlayer <= fastCpu.expertTuning.lateGameLookaheadStepsPerPlayer);
    assert.strictEqual(liteCpu._shouldUseExpertChoiceLookahead(game, game.currentPlayerIndex), false);
});

runTest('chooseRenovationTarget: expert は盤面評価で対象を選ぶ', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;

    const target = cpu.chooseRenovationTarget(game);
    assert.ok([LANDMARK_NAMES.SHOPPING_MALL, LANDMARK_NAMES.AMUSEMENT_PARK].includes(target));
});

runTest('chooseRenovationTarget: expert は価値の高いランドマークを壊しにくい', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.cards = [createCardByName('パン屋')];

    const target = cpu.chooseRenovationTarget(game);
    assert.strictEqual(target, LANDMARK_NAMES.SHOPPING_MALL);
});

runTest('chooseRenovationTarget: expert v2 simple は random mode なら建設済みからランダムに選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertRenovationMode: "random" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    const originalRandom = runtime.Math.random;
    runtime.Math.random = () => 0.99;
    try {
        assert.strictEqual(cpu.chooseRenovationTarget(game), LANDMARK_NAMES.HARBOR);
    } finally {
        runtime.Math.random = originalRandom;
    }
});

runTest('chooseRenovationTarget: expert v2 simple は simple mode なら価値の低いランドマークを選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertRenovationMode: "simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    const target = cpu.chooseRenovationTarget(game);
    assert.strictEqual(target, LANDMARK_NAMES.HARBOR);
});

runTest('chooseITInvest: expert は4人戦序盤では normal 寄りに積立できる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.coins = 3;
    current.landmarks[LANDMARK_NAMES.STATION] = true;

    assert.strictEqual(cpu.chooseITInvest(game), true);
});

runTest('chooseITInvest: expert は重要ランドマーク直前なら積立を見送る', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 9;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [
        createCardByName('パン屋'),
        createCardByName('コンビニ'),
        createCardByName('カフェ')
    ];

    assert.strictEqual(cpu.chooseITInvest(game), false);
});

runTest('chooseITInvest: expert は残り3ランドマークでも勝ち筋ランドマークが近ければ積立しない', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    game.enabledLandmarks = new Set([
        LANDMARK_NAMES.STATION,
        LANDMARK_NAMES.SHOPPING_MALL,
        LANDMARK_NAMES.RADIO_TOWER,
        LANDMARK_NAMES.HARBOR,
        LANDMARK_NAMES.AIRPORT,
    ]);
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.coins = Player.landmarkCost(LANDMARK_NAMES.HARBOR) - 1;
    current.itVentureCoins = 1;

    assert.strictEqual(cpu.chooseITInvest(game), false);
});

runTest('chooseITInvest: expert は残り4ランドマークでも勝ち筋が近ければ積立しない', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    game.enabledLandmarks = new Set([
        LANDMARK_NAMES.STATION,
        LANDMARK_NAMES.SHOPPING_MALL,
        LANDMARK_NAMES.RADIO_TOWER,
        LANDMARK_NAMES.AMUSEMENT_PARK,
        LANDMARK_NAMES.HARBOR,
        LANDMARK_NAMES.AIRPORT,
    ]);
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.coins = Player.landmarkCost(LANDMARK_NAMES.HARBOR) - 1;
    current.itVentureCoins = 2;

    assert.strictEqual(cpu.chooseITInvest(game), false);
});

runTest('chooseITInvest: normal は終盤の空港レースでは積立しない', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    current.coins = 25;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;

    assert.strictEqual(cpu.chooseITInvest(game), false);
});

runTest('chooseITInvest: strong は積立過多なら空港だけ残っていても見送る', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    current.coins = 18;
    current.itVentureCoins = 10;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;

    assert.strictEqual(cpu.chooseITInvest(game), false);
});

runTest('chooseITInvest: expert は先読み評価で積立可否を返す', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.coins = 6;
    current.itVentureCoins = 1;
    current.cards = [createCardByName('ITベンチャー')];
    current.dormantCards = [];

    assert.strictEqual(typeof cpu.chooseITInvest(game), 'boolean');
});

runTest('chooseITInvest: expert v2 simple は常に積立する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(4);
    const current = game.currentPlayer();
    game.enabledLandmarks = new Set(Player.landmarkNames());
    current.coins = 3;

    assert.strictEqual(cpu.chooseITInvest(game), true);
});

runTest('chooseITInvest: expert v2 simple は never mode なら積立しない', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertInvestMode: "never" });
    const game = new GameManager(4);
    const current = game.currentPlayer();
    game.enabledLandmarks = new Set(Player.landmarkNames());
    current.coins = 3;

    assert.strictEqual(cpu.chooseITInvest(game), false);
});
