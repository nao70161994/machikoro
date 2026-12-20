const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const { loadCPURuntime, makeFullShopStock } = require('./helpers/runtime-loaders');

const runtime = loadCPURuntime();
const { CPU, GameManager, Player, createCardByName, CARDS, LANDMARK_NAMES } = runtime;

runTest('build: builtThisTurn 済みなら追加建設を試みない', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.phase = runtime.GAME_PHASES.BUILD;
    game.builtThisTurn = true;
    current.coins = 20;
    const beforeCards = current.cards.length;
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    cpu.build(game, stock);

    assert.strictEqual(current.cards.length, beforeCards);
    assert.strictEqual(game.builtThisTurn, true);
});

runTest('build は建設成功なら true、建設済みなら null を返す', () => {
    const cpu = new CPU('weak');
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.BUILD;
    game.currentPlayer().coins = 1;
    const stock = makeFullShopStock(CARDS);

    const beforeStockTotal = Object.values(stock).reduce((sum, count) => sum + count, 0);
    const result = cpu.build(game, stock);

    assert.strictEqual(result, true);
    assert.strictEqual(game.builtThisTurn, true);
    assert.strictEqual(Object.values(stock).reduce((sum, count) => sum + count, 0), beforeStockTotal - 1);
    assert.strictEqual(cpu.build(game, stock), null);
});

runTest('_onlineBuildBlocked はオンライン建設の共通gateを判定する', () => {
    const cpu = new CPU('weak');

    assert.strictEqual(cpu._onlineBuildBlocked(), false);
    runtime.isOnlineGame = true;
    runtime.isRoomHost = false;
    runtime.isReconnectingOnline = false;
    runtime.socket = { connected: true };

    try {
        assert.strictEqual(cpu._onlineBuildBlocked(), true);
        runtime.isRoomHost = true;
        assert.strictEqual(cpu._onlineBuildBlocked(), false);
        runtime.isReconnectingOnline = true;
        assert.strictEqual(cpu._onlineBuildBlocked(), true);
        runtime.isReconnectingOnline = false;
        runtime.socket.connected = false;
        assert.strictEqual(cpu._onlineBuildBlocked(), true);
    } finally {
        delete runtime.isOnlineGame;
        delete runtime.isRoomHost;
        delete runtime.isReconnectingOnline;
        delete runtime.socket;
    }
});

runTest('build は online buildCard の送信失敗を false で返す', () => {
    const cpu = new CPU('weak');
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.BUILD;
    game.currentPlayer().coins = 1;
    const stock = makeFullShopStock(CARDS);
    const sent = [];
    runtime.isOnlineGame = true;
    runtime.isRoomHost = true;
    runtime.isReconnectingOnline = false;
    runtime.socket = { connected: true };
    runtime.sendAction = (action, data) => {
        sent.push({ action, data });
        return false;
    };

    try {
        const result = cpu.build(game, stock);

        assert.strictEqual(result, false);
        assert.strictEqual(game.builtThisTurn, false);
        assert.strictEqual(stock['麦畑'], 6);
        assert.strictEqual(sent.length, 1);
        assert.strictEqual(sent[0].action, 'buildCard');
        assert.ok(sent[0].data.cardName);
    } finally {
        delete runtime.isOnlineGame;
        delete runtime.isRoomHost;
        delete runtime.isReconnectingOnline;
        delete runtime.socket;
        delete runtime.sendAction;
    }
});

runTest('_buyLandmark は online buildLandmark の送信失敗でローカル状態を変えない', () => {
    const cpu = new CPU('weak');
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = Player.landmarkCost(LANDMARK_NAMES.STATION);
    const sent = [];
    runtime.isOnlineGame = true;
    runtime.isRoomHost = true;
    runtime.isReconnectingOnline = false;
    runtime.socket = { connected: true };
    runtime.sendAction = (action, data) => {
        sent.push({ action, data });
        return false;
    };

    try {
        const result = cpu._buyLandmark(LANDMARK_NAMES.STATION, game);

        assert.strictEqual(result, false);
        assert.strictEqual(game.builtThisTurn, false);
        assert.strictEqual(current.coins, Player.landmarkCost(LANDMARK_NAMES.STATION));
        assert.strictEqual(current.landmarks[LANDMARK_NAMES.STATION], false);
        assert.strictEqual(sent.length, 1);
        assert.strictEqual(sent[0].action, 'buildLandmark');
        assert.strictEqual(sent[0].data.name, LANDMARK_NAMES.STATION);
    } finally {
        delete runtime.isOnlineGame;
        delete runtime.isRoomHost;
        delete runtime.isReconnectingOnline;
        delete runtime.socket;
        delete runtime.sendAction;
    }
});

runTest('_shouldHoldForLandmark: 重要ランドマーク直前なら貯金を優先する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 9;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [
        createCardByName('パン屋'),
        createCardByName('コンビニ'),
        createCardByName('カフェ')
    ];
    assert.strictEqual(cpu._shouldHoldForLandmark(current, game, 4, 4), true);
});

runTest('buildNormal: 勝てる局面ではカードより最後のランドマークを優先する', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 4;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.AIRPORT] = true;
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    cpu.build(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.STATION], true);
    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildWeak: 勝てる局面ではランダム購入せず最後のランドマークを建てる', () => {
    const cpu = new CPU("weak");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 2;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.landmarks[LANDMARK_NAMES.AIRPORT] = true;
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    cpu.build(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.HARBOR], true);
    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildWeak: 買えるランドマークとカードが両方ある時は50%でランドマークを選べる', () => {
    const realRandom = runtime.Math.random;
    try {
        runtime.Math.random = () => 0.2;
        const cpu = new CPU("weak");
        const game = new GameManager(2);
        const current = game.currentPlayer();
        const stock = {};
        for (const card of CARDS) stock[card.name] = 6;
        game.phase = runtime.GAME_PHASES.BUILD;
        game.enabledLandmarks = new Set(Player.landmarkNames());
        current.coins = 4;

        cpu.buildWeak(game, stock);

        assert.strictEqual(game.builtThisTurn, true);
        assert.ok(current.builtLandmarkCount() >= 1);
    } finally {
        runtime.Math.random = realRandom;
    }
});

runTest('_listExpertBuildOptions: expert はスキップ・ランドマーク・上位カード候補を列挙する', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 6;
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    const options = cpu._listExpertBuildOptions(game, stock);

    assert.ok(options.some(option => option.type === 'skip'));
    assert.ok(options.some(option => option.type === 'landmark'));
    assert.ok(options.some(option => option.type === 'card'));
});

runTest('_scoreExpertBuildOption: 勝利ランドマークは大きなボーナスで評価される', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 4;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.AIRPORT] = true;
    game.enabledLandmarks = new Set(Player.landmarkNames());
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    const landmarkScore = cpu._scoreExpertBuildOption(game, stock, { type: 'landmark', name: LANDMARK_NAMES.STATION });
    const cardScore = cpu._scoreExpertBuildOption(game, stock, { type: 'card', cardName: 'コンビニ' });

    assert.ok(landmarkScore > cardScore);
});

runTest('buildExpert: 終盤は改装屋の積み増しよりランドマークを優先する', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 16;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.cards = [createCardByName('改装屋'), createCardByName('改装屋'), createCardByName('パン屋')];
    current.dormantCards = [];
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    cpu.build(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK], true);
    assert.strictEqual(current.countCard('改装屋'), 2);
});

runTest('buildExpert: 改装屋2枚目以降の所持は局面評価で強くマイナスされる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.enabledLandmarks = new Set(Player.landmarkNames());
    cpu._syncExpertTuningForGame(game);

    const baseScore = cpu._evaluatePosition(game, game.currentPlayerIndex);
    current.addCard(createCardByName('改装屋'));
    const oneRenovationScore = cpu._evaluatePosition(game, game.currentPlayerIndex);
    current.addCard(createCardByName('改装屋'));
    const twoRenovationScore = cpu._evaluatePosition(game, game.currentPlayerIndex);

    assert.ok(twoRenovationScore < oneRenovationScore - 8);
    assert.ok(twoRenovationScore < baseScore);
});

runTest('duplicateRenovationPenalty: 高価なランドマーク露出があるほど重くなる', () => {
    const cpu = new CPU("expert");
    const safeGame = new GameManager(2);
    const riskyGame = new GameManager(2);
    const safe = safeGame.currentPlayer();
    const risky = riskyGame.currentPlayer();
    safeGame.enabledLandmarks = new Set(Player.landmarkNames());
    riskyGame.enabledLandmarks = new Set(Player.landmarkNames());
    cpu._syncExpertTuningForGame(safeGame);
    cpu._syncExpertTuningForGame(riskyGame);

    safe.addCard(createCardByName('改装屋'));
    safe.addCard(createCardByName('改装屋'));
    risky.addCard(createCardByName('改装屋'));
    risky.addCard(createCardByName('改装屋'));

    safe.landmarks[LANDMARK_NAMES.STATION] = true;
    risky.landmarks[LANDMARK_NAMES.STATION] = true;
    risky.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    risky.landmarks[LANDMARK_NAMES.HARBOR] = true;
    risky.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    risky.landmarks[LANDMARK_NAMES.AIRPORT] = true;

    const safePenalty = cpu._duplicateRenovationPenalty(safe, 'expert', safeGame);
    const riskyPenalty = cpu._duplicateRenovationPenalty(risky, 'expert', riskyGame);
    assert.ok(riskyPenalty > safePenalty + 20);
});

runTest('buildExpert: 建てられるランドマークがある高コイン時はカードよりランドマークを優先する', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set(Player.landmarkNames());
    current.coins = 24;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.cards = [
        createCardByName('麦畑'),
        createCardByName('青果市場'),
        createCardByName('改装屋'),
        createCardByName('改装屋'),
    ];
    current.dormantCards = [];
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    cpu.build(game, stock);

    assert.ok(
        current.landmarks[LANDMARK_NAMES.HARBOR] ||
        current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] ||
        current.landmarks[LANDMARK_NAMES.RADIO_TOWER] ||
        current.landmarks[LANDMARK_NAMES.AIRPORT]
    );
});

runTest('buildNormal: 近いランドマーク保留がなければ何かしら建設する', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 2;
    current.landmarks[LANDMARK_NAMES.STATION] = true;

    cpu.buildNormal(game, stock);

    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildStrong: 買える候補があるなら通常は建設する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 3;
    current.landmarks[LANDMARK_NAMES.STATION] = true;

    cpu.buildStrong(game, stock);

    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildNormal: お金が余っていてランドマークを買えるなら優先して建てる', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set(Player.landmarkNames());
    current.coins = 18;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('カフェ'), createCardByName('カフェ'), createCardByName('麦畑')];
    current.dormantCards = [];

    cpu.buildNormal(game, stock);

    assert.ok(
        current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] ||
        current.landmarks[LANDMARK_NAMES.HARBOR] ||
        current.landmarks[LANDMARK_NAMES.RADIO_TOWER] ||
        current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] ||
        current.landmarks[LANDMARK_NAMES.AIRPORT]
    );
});

runTest('buildStrong: 赤カード過多なら収入基盤やランドマークを優先する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 6;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [
        createCardByName('カフェ'),
        createCardByName('カフェ'),
        createCardByName('カフェ'),
    ];
    current.dormantCards = [];

    cpu.buildStrong(game, stock);

    assert.notStrictEqual(current.countCard('カフェ'), 4);
});

runTest('buildStrong: 4人戦序中盤は normal 寄りにランドマークを優先する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set(Player.landmarkNames());
    current.coins = 12;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('カフェ'), createCardByName('カフェ'), createCardByName('麦畑')];
    current.dormantCards = [];

    cpu.buildStrong(game, stock);

    assert.ok(current.builtLandmarkCount() >= 2 || current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] || current.landmarks[LANDMARK_NAMES.HARBOR]);
});

runTest('buildStrong: 4人戦では駅未建設の相手が多い間は低出目の経済カード評価が上がる', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.coins = 5;
    current.cards = [];
    current.dormantCards = [];
    for (let i = 1; i < game.players.length; i++) {
        game.players[i].landmarks[LANDMARK_NAMES.STATION] = false;
    }

    const lowDice = createCardByName('パン屋');
    const highDice = createCardByName('チーズ工場');
    const lowScore = cpu._scoreAffordablePurchase(lowDice, game, current, { intensity: 1.4, difficulty: 'strong' });
    const highScore = cpu._scoreAffordablePurchase(highDice, game, current, { intensity: 1.4, difficulty: 'strong' });

    assert.ok(lowScore > highScore);
});

runTest('buildStrong: 4人戦ではテレビ局を改装屋より強い紫として補正する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.coins = 7;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('パン屋'), createCardByName('コンビニ'), createCardByName('麦畑')];
    current.dormantCards = [];
    game.players[1].coins = 8;
    game.players[2].coins = 6;
    game.players[3].coins = 5;

    const tv = createCardByName('テレビ局');
    const renovation = createCardByName('改装屋');
    const tvScore = cpu._strongPurpleAdjustment(tv, game, current);
    const renovationScore = cpu._strongPurpleAdjustment(renovation, game, current);

    assert.ok(tvScore > renovationScore);
});

runTest('buildStrong: 高級フレンチは相手が条件未達だと購入評価を下げる', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.coins = 5;
    current.cards = [createCardByName('パン屋')];
    current.dormantCards = [];
    game.players[1].landmarks[LANDMARK_NAMES.STATION] = false;
    game.players[1].landmarks[LANDMARK_NAMES.SHOPPING_MALL] = false;
    game.players[1].landmarks[LANDMARK_NAMES.HARBOR] = false;
    game.players[1].landmarks[LANDMARK_NAMES.RADIO_TOWER] = false;
    game.players[1].landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = false;
    game.players[1].landmarks[LANDMARK_NAMES.AIRPORT] = false;

    const french = createCardByName('高級フレンチ');
    const bakery = createCardByName('パン屋');
    const frenchScore = cpu._scoreAffordablePurchase(french, game, current, { intensity: 1.4, difficulty: 'strong' });
    const bakeryScore = cpu._scoreAffordablePurchase(bakery, game, current, { intensity: 1.4, difficulty: 'strong' });

    assert.ok(frenchScore < bakeryScore);
});

runTest('buildStrong: コーン畑持ちで相手に高級フレンチがあると2軒目ランドマークを少し嫌う', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.cards = [createCardByName('コーン畑')];
    current.dormantCards = [];
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[1].cards = [createCardByName('高級フレンチ')];
    game.players[1].dormantCards = [];

    const mallPenalty = cpu._strongLandmarkThresholdPenalty(LANDMARK_NAMES.SHOPPING_MALL, current, game);

    assert.ok(mallPenalty > 0);
});

runTest('buildStrong: 改装屋2枚目は購入評価で強いマイナスを受ける', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 8;
    current.cards = [createCardByName('改装屋'), createCardByName('パン屋')];
    current.dormantCards = [];

    const renovation = createCardByName('改装屋');
    const bakery = createCardByName('パン屋');
    const renovationScore = cpu._scoreAffordablePurchase(renovation, game, current, { intensity: 1.4, difficulty: 'strong' });
    const bakeryScore = cpu._scoreAffordablePurchase(bakery, game, current, { intensity: 1.4, difficulty: 'strong' });

    assert.ok(renovationScore < bakeryScore);
});

runTest('buildStrong: 4人戦序盤は強い紫をまだ早取りしすぎない', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.coins = 7;
    current.cards = [createCardByName('パン屋')];
    current.dormantCards = [];

    const tv = createCardByName('テレビ局');
    const bakery = createCardByName('パン屋');
    const tvScore = cpu._scoreAffordablePurchase(tv, game, current, { difficulty: 'strong' });
    const bakeryScore = cpu._scoreAffordablePurchase(bakery, game, current, { difficulty: 'strong' });

    assert.ok(bakeryScore > tvScore);
});

runTest('landmark synergy: 駅があると高出目カードをやや高く評価する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const cheese = createCardByName('チーズ工場');

    const noStation = cpu._scoreAffordablePurchase(cheese, game, current, { difficulty: 'strong' });
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    const withStation = cpu._scoreAffordablePurchase(cheese, game, current, { difficulty: 'strong' });

    assert.ok(withStation > noStation);
});

runTest('landmark synergy: ショッピングモールがあると商店/飲食店を高く評価する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const convenience = createCardByName('コンビニ');

    const noMall = cpu._scoreAffordablePurchase(convenience, game, current, { difficulty: 'strong' });
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    const withMall = cpu._scoreAffordablePurchase(convenience, game, current, { difficulty: 'strong' });

    assert.ok(withMall > noMall);
});

runTest('landmark synergy: 港があると港系カードを高く評価する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const tuna = createCardByName('マグロ漁船');

    const noHarbor = cpu._scoreAffordablePurchase(tuna, game, current, { difficulty: 'strong' });
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    const withHarbor = cpu._scoreAffordablePurchase(tuna, game, current, { difficulty: 'strong' });

    assert.ok(withHarbor > noHarbor);
});

runTest('_strongTargetLandmark: strong は現在の最優先ランドマークを返す', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;

    const target = cpu._strongTargetLandmark(current, game);

    assert.strictEqual(target.name, LANDMARK_NAMES.SHOPPING_MALL);
});

runTest('_strongAttackUnlocked: strong は収入基盤が整うまで妨害を解禁しない', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.coins = 3;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('パン屋')];
    current.dormantCards = [];

    assert.strictEqual(cpu._strongAttackUnlocked(current, game), false);

    current.cards = [
        createCardByName('パン屋'),
        createCardByName('コンビニ'),
        createCardByName('麦畑'),
        createCardByName('牧場'),
        createCardByName('カフェ'),
    ];
    current.dormantCards = [];
    current.coins = 1;

    assert.strictEqual(cpu._strongAttackUnlocked(current, game), true);
});

runTest('buildExpert: 空港がなければ skip より建設候補を優先する', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 1;
    current.landmarks[LANDMARK_NAMES.AIRPORT] = false;

    cpu.buildExpert(game, stock);

    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildExpert: 終盤は空港や電波塔をカードより優先する', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([
        LANDMARK_NAMES.STATION,
        LANDMARK_NAMES.SHOPPING_MALL,
        LANDMARK_NAMES.RADIO_TOWER,
        LANDMARK_NAMES.HARBOR,
        LANDMARK_NAMES.AIRPORT,
    ]);
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.coins = Player.landmarkCost(LANDMARK_NAMES.RADIO_TOWER);

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.RADIO_TOWER], true);
});

runTest('buildExpert: 残り3ランドマークでは高評価カードより港を優先する', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([
        LANDMARK_NAMES.STATION,
        LANDMARK_NAMES.SHOPPING_MALL,
        LANDMARK_NAMES.RADIO_TOWER,
        LANDMARK_NAMES.HARBOR,
        LANDMARK_NAMES.AIRPORT,
    ]);
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.coins = Player.landmarkCost(LANDMARK_NAMES.HARBOR);
    current.cards = [
        createCardByName('サンマ漁船'),
        createCardByName('ピザ屋'),
        createCardByName('バーガーショップ'),
        createCardByName('ブドウ園'),
    ];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.HARBOR], true);
});

runTest('buildExpert: lite 4人戦では buildNormal ベースで進める', () => {
    const cpu = new CPU("expert", { simulationMode: "lite" });
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 8;

    cpu.buildExpert(game, stock);

    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildExpert: 4人戦expertは食品倉庫より低ダイス経済を優先する', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['食品倉庫'] = 1;
    stock['パン屋'] = 1;

    game.phase = runtime.GAME_PHASES.BUILD;
    current.coins = 2;
    current.cards = [
        createCardByName('カフェ'),
        createCardByName('ピザ屋'),
        createCardByName('ファミレス'),
        createCardByName('コンビニ'),
    ];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.countCard('パン屋'), 1);
    assert.strictEqual(current.countCard('食品倉庫'), 0);
});

runTest('buildExpert: 4人戦expertは中盤以降に港をカードより優先する', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 6;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set(Player.landmarkNames());
    current.coins = Player.landmarkCost(LANDMARK_NAMES.HARBOR);
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.cards = [
        createCardByName('食品倉庫'),
        createCardByName('ピザ屋'),
        createCardByName('バーガーショップ'),
        createCardByName('寿司屋'),
    ];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.HARBOR], true);
});

runTest('expert v2 simple affordable option helpers は build候補gateを固定する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['カフェ'] = 1;
    stock['ビジネスセンター'] = 1;

    game.enabledLandmarks = new Set([LANDMARK_NAMES.STATION, LANDMARK_NAMES.HARBOR]);
    current.coins = 20;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('ビジネスセンター')];
    current.dormantCards = [];

    const landmarks = cpu._listExpertV2SimpleAffordableLandmarks(current, game).map(option => option.name);
    assert.strictEqual(JSON.stringify(landmarks), JSON.stringify([LANDMARK_NAMES.HARBOR]));

    const cards = cpu._listExpertV2SimpleAffordableCards(current, stock).map(option => option.card.name);
    assert.ok(cards.includes('カフェ'));
    assert.ok(!cards.includes('ビジネスセンター'));
    assert.ok(!cards.includes('麦畑'));
});

runTest('buildExpert: expert v2 simple は買えるランドマークをカードより優先する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['麦畑'] = 1;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([LANDMARK_NAMES.HARBOR]);
    current.coins = Math.max(
        Player.landmarkCost(LANDMARK_NAMES.STATION),
        Player.landmarkCost(LANDMARK_NAMES.HARBOR)
    );
    current.cards = [];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.HARBOR], true);
    assert.strictEqual(current.countCard('麦畑'), 0);
});

runTest('buildExpert: expert v2 simple は港より明確に高EVなカードを選べる', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['ワイナリー'] = 1;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([
        LANDMARK_NAMES.HARBOR,
        LANDMARK_NAMES.AMUSEMENT_PARK,
        LANDMARK_NAMES.RADIO_TOWER,
        LANDMARK_NAMES.AIRPORT,
    ]);
    current.coins = 80;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.cards = [createCardByName('マグロ漁船'), createCardByName('寿司屋')];
    for (let i = 0; i < 40; i++) current.cards.push(createCardByName('ブドウ園'));
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.countCard('ワイナリー'), 1);
    assert.strictEqual(current.landmarks[LANDMARK_NAMES.HARBOR], false);
    assert.strictEqual(current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK], false);
    assert.strictEqual(current.landmarks[LANDMARK_NAMES.RADIO_TOWER], false);
    assert.strictEqual(current.landmarks[LANDMARK_NAMES.AIRPORT], false);
});

runTest('buildExpert: expert v2 simple は港とモール以外なら高EVカードよりランドマークを優先する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['ワイナリー'] = 1;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([
        LANDMARK_NAMES.AMUSEMENT_PARK,
    ]);
    current.coins = 80;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.cards = [];
    for (let i = 0; i < 40; i++) current.cards.push(createCardByName('ブドウ園'));
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.countCard('ワイナリー'), 0);
    assert.strictEqual(current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK], true);
});

runTest('buildExpert: expert v2 simple は残り3ランドマーク以下なら港より高EVカードがあってもランドマークを優先する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['ワイナリー'] = 1;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([
        LANDMARK_NAMES.HARBOR,
        LANDMARK_NAMES.AMUSEMENT_PARK,
        LANDMARK_NAMES.AIRPORT,
    ]);
    current.coins = 80;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.cards = [createCardByName('マグロ漁船'), createCardByName('寿司屋')];
    for (let i = 0; i < 40; i++) current.cards.push(createCardByName('ブドウ園'));
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.countCard('ワイナリー'), 0);
    assert.strictEqual(current.landmarks[LANDMARK_NAMES.HARBOR], true);
});

runTest('buildExpert: expert v2 simple は買えるランドマークが複数ならランドマークEVで選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([LANDMARK_NAMES.STATION, LANDMARK_NAMES.HARBOR]);
    current.coins = Math.max(
        Player.landmarkCost(LANDMARK_NAMES.STATION),
        Player.landmarkCost(LANDMARK_NAMES.HARBOR)
    );
    current.cards = [createCardByName('牧場'), createCardByName('牧場'), createCardByName('牧場')];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.STATION], true);
    assert.strictEqual(current.landmarks[LANDMARK_NAMES.HARBOR], false);
    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildExpert: expert v2 simple のランドマークEVは港関連カードがあれば港を上げる', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([LANDMARK_NAMES.HARBOR, LANDMARK_NAMES.AIRPORT]);
    current.coins = Player.landmarkCost(LANDMARK_NAMES.AIRPORT);
    current.cards = [createCardByName('マグロ漁船'), createCardByName('寿司屋')];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.landmarks[LANDMARK_NAMES.HARBOR], true);
    assert.strictEqual(current.landmarks[LANDMARK_NAMES.AIRPORT], false);
});

runTest('buildExpert: expert v2 simple は random mode だと選択候補からランダムに選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertBuildMode: "random" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['麦畑'] = 1;
    stock['チーズ工場'] = 1;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set();
    current.coins = 5;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('牧場'), createCardByName('牧場'), createCardByName('牧場')];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.countCard('麦畑') + current.countCard('チーズ工場'), 1);
    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildExpert: expert v2 simple はランドマークが買えないと期待値が高いカードを選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['麦畑'] = 1;
    stock['チーズ工場'] = 1;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set();
    current.coins = 5;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('牧場'), createCardByName('牧場'), createCardByName('牧場')];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.countCard('チーズ工場'), 1);
    assert.strictEqual(game.builtThisTurn, true);
});

runTest('buildExpert: expert v2 simple は airport skip mode なら空港所持かつランドマーク不可で建設しない', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertAirportSkipMode: "whenNoLandmark" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stock = {};
    for (const card of CARDS) stock[card.name] = 0;
    stock['麦畑'] = 1;

    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set([LANDMARK_NAMES.AIRPORT]);
    current.landmarks[LANDMARK_NAMES.AIRPORT] = true;
    current.coins = 5;
    current.cards = [];
    current.dormantCards = [];

    cpu.buildExpert(game, stock);

    assert.strictEqual(current.countCard('麦畑'), 0);
    assert.strictEqual(game.builtThisTurn, false);
});

runTest('4・5人の実戦最強は初期施設だけで駅に全額払う前に相手手番の収入を確保する', () => {
    const station = LANDMARK_NAMES.STATION;
    for (const count of [4, 5]) {
        for (const [mode, expected] of [
            ['opening', 'コーン畑'],
            ['strong', station],
            ['soldOut', station],
            ['otherStation', station],
            ['reserve', station],
            ['highDice', station],
            ['training', station],
            ['three', station],
            ['four', 'コーン畑'],
            ['win', station],
        ]) {
            const game = new GameManager(count);
            game.phase = runtime.GAME_PHASES.BUILD;
            const player = game.currentPlayer();
            player.coins = mode === 'reserve' ? 5 : 4;
            const stock = makeFullShopStock(CARDS);
            if (mode === 'soldOut') stock['コーン畑'] = 0;
            if (mode === 'otherStation') game.players[1].landmarks[station] = true;
            if (mode === 'highDice') player.addCard(createCardByName('ブドウ園'));
            if (mode === 'three' || mode === 'four') {
                game.enabledLandmarks = new Set([station, LANDMARK_NAMES.AIRPORT, LANDMARK_NAMES.HARBOR]);
                if (mode === 'four') game.enabledLandmarks.add(LANDMARK_NAMES.AMUSEMENT_PARK);
            }
            if (mode === 'win') game.enabledLandmarks = new Set([station]);
            const difficulty = mode === 'strong' ? 'strong' : 'expert';
            const options = mode === 'training'
                ? { expertPurpose: 'training', expertPreset: 'v2simple' }
                : runtime.resolveLiveCpuOptions(difficulty, { expertPurpose: 'live' });
            const cpu = new CPU(difficulty, options);
            const before = JSON.stringify([game.players, stock]);
            const choice = cpu.chooseBuildAction(game, stock);
            assert.strictEqual(choice.data.cardName || choice.data.name, expected, [count, mode].join('/'));
            assert.strictEqual(JSON.stringify([game.players, stock]), before);
        }
    }
});

runTest('多人数の強と実戦最強は収入条件と出目がそろう施設を優先し、勝利を逃さない', () => {
    for (const count of [4, 5]) {
        for (const difficulty of ['strong', 'expert']) {
            for (const [mode, expected] of [
                ['plain', 'ブドウ園'],
                ['garden', 'フラワーショップ'],
                ['mall', 'フラワーショップ'],
                ['noStation', 'フラワーショップ'],
                ['noHarbor', 'フラワーショップ'],
                ['win', '港'],
            ]) {
                const game = new GameManager(count);
                game.phase = runtime.GAME_PHASES.BUILD;
                const player = game.currentPlayer();
                player.coins = 3;
                player.landmarks[LANDMARK_NAMES.STATION] = mode !== 'noStation';
                if (mode === 'garden') player.cards.push(createCardByName('花畑'));
                if (mode === 'mall') player.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
                if (mode === 'win') game.enabledLandmarks = new Set([LANDMARK_NAMES.STATION, LANDMARK_NAMES.HARBOR]);
                const cpu = new CPU(difficulty, runtime.resolveLiveCpuOptions(difficulty, { expertPurpose: 'live' }));
                const alternative = mode === 'noHarbor' ? 'サンマ漁船' : 'ブドウ園';
                const stock = { フラワーショップ: 1, [alternative]: 1 };
                const choice = cpu.chooseBuildAction(game, stock);
                assert.strictEqual(choice.data.cardName || choice.data.name, expected, [count, difficulty, mode].join('/'));
                assert.strictEqual(player.coins, 3);
                assert.deepStrictEqual(stock, { フラワーショップ: 1, [alternative]: 1 });
            }
        }
    }
});

runTest('5人の実戦最強は残り1棟の不足分だけを貸金業で補い、勝利と空港を優先する', () => {
    const goal = LANDMARK_NAMES.RADIO_TOWER;
    for (const [mode, expected] of [
        ['one', '貸金業'], ['five', '貸金業'], ['win', goal], ['airport', 'pass'], ['airportWin', goal],
        ['six'], ['twoLeft'], ['soldOut'], ['owned'], ['strong'], ['training'], ['four'],
    ]) {
        const game = new GameManager(mode === 'four' ? 4 : 5);
        game.phase = runtime.GAME_PHASES.BUILD;
        game.enabledLandmarks = new Set([goal]);
        const hasAirport = mode === 'airport' || mode === 'airportWin';
        if (mode === 'twoLeft' || hasAirport) game.enabledLandmarks.add(LANDMARK_NAMES.AIRPORT);
        const current = game.currentPlayer();
        current.landmarks[LANDMARK_NAMES.AIRPORT] = hasAirport;
        current.coins = Player.landmarkCost(goal) - ({ one: 1, win: 0, airportWin: 0, six: 6 }[mode] ?? 5);
        if (mode === 'owned') current.addCard(createCardByName('貸金業'));
        const stock = makeFullShopStock(CARDS);
        if (mode === 'soldOut') stock['貸金業'] = 0;
        const difficulty = mode === 'strong' ? 'strong' : 'expert';
        const options = mode === 'training'
            ? { expertPurpose: 'training', expertPreset: 'v2simple' }
            : runtime.resolveLiveCpuOptions(difficulty, { expertPurpose: 'live' });
        const cpu = new CPU(difficulty, options);
        const before = JSON.stringify([game.players, stock]);
        const choice = cpu.chooseBuildAction(game, stock);
        assert.strictEqual(JSON.stringify([game.players, stock]), before, mode);
        if (expected === 'pass') assert.strictEqual(choice, null, mode);
        else if (expected) assert.strictEqual(choice.data.cardName || choice.data.name, expected, mode);
        else assert.notStrictEqual(choice?.data.cardName, '貸金業', mode);
        if (expected === '貸金業') {
            const coins = current.coins;
            assert.strictEqual(cpu.build(game, stock), true);
            assert.strictEqual(current.coins, coins + 5);
            assert.ok(current.coins >= Player.landmarkCost(goal));
        }
    }
});
