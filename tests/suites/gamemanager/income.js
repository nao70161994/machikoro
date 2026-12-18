const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

const { GameManager, createCardByName, GAME_PHASES, LOG_TYPES } = loadGameRuntime();

// ===== processIncome / 収入計算 =====
runTest('複数の会員制BARはカード順に残高上限まで徴収する', () => {
    const game = new GameManager(2);
    const current = game.players[0];
    const opponent = game.players[1];
    current.coins = 5;
    current.landmarks['駅'] = true;
    current.landmarks['ショッピングモール'] = true;
    current.landmarks['遊園地'] = true;
    opponent.coins = 1;
    opponent.cards = [createCardByName('会員制BAR'), createCardByName('会員制BAR')];

    game._processRed(current, 0, 12);

    assert.strictEqual(current.coins, 0);
    assert.strictEqual(opponent.coins, 6);
    assert.deepStrictEqual(Array.from(game.log, entry => entry.message), [
        '🍸 プレイヤー2の会員制BAR発動 → 5コイン全奪取',
        '🍸 プレイヤー2の会員制BAR発動 → 0コイン全奪取',
    ]);
});

runTest('青カード（麦畑）がダイス1で全プレイヤーに収入をもたらす', () => {
    const game = new GameManager(2);
    const coins0 = game.players[0].coins;
    const coins1 = game.players[1].coins;
    // 両者が麦畑(dice 1, +1)を初期所持
    game.rollDice(1);
    assert.strictEqual(game.players[0].coins, coins0 + 1);
    assert.strictEqual(game.players[1].coins, coins1 + 1);
    assert.strictEqual(game.reviewSummary.totals.gain, 2);
});

runTest('赤カード（カフェ）は現在プレイヤーから1コイン徴収する', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    const p1 = game.players[1];
    p0.cards = [createCardByName('麦畑')];
    p0.dormantCards = [];
    p1.cards = [createCardByName('カフェ')]; // red, dice 3, income 1
    p1.dormantCards = [];
    p0.coins = 5;
    p1.coins = 0;
    game.rollDice(3);
    assert.strictEqual(p0.coins, 4);
    assert.strictEqual(p1.coins, 1);
    assert.strictEqual(game.reviewSummary.totals.gain, 1);
    assert.strictEqual(game.reviewSummary.totals.lose, 1);
    assert.ok(game.log.some(e => e.type === 'lose'));
    // p0のコインが0なら徴収なし
    const game2 = new GameManager(2);
    game2.currentPlayer().cards = [];
    game2.currentPlayer().dormantCards = [];
    game2.players[1].cards = [createCardByName('カフェ')];
    game2.players[1].dormantCards = [];
    game2.currentPlayer().coins = 0;
    game2.players[1].coins = 0;
    game2.rollDice(3);
    assert.strictEqual(game2.players[1].coins, 0);
});

runTest('赤施設への支払いは手番プレイヤーから反時計回りに処理する', () => {
    const game = new GameManager(4);
    game.currentPlayerIndex = 2;
    game.players.forEach(player => {
        player.cards = [];
        player.dormantCards = [];
        player.coins = 0;
    });
    game.currentPlayer().coins = 3;
    game.currentPlayer().hasYakusho = false;
    game.players[0].cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    game.players[1].cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    game.players[3].cards = [createCardByName('カフェ'), createCardByName('カフェ')];

    game.rollDice(3);

    assert.strictEqual(game.currentPlayer().coins, 0);
    assert.strictEqual(game.players[1].coins, 2);
    assert.strictEqual(game.players[0].coins, 1);
    assert.strictEqual(game.players[3].coins, 0);
});

runTest('チーズ工場は牧場枚数×3コインを得る', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    p0.cards = [createCardByName('牧場'), createCardByName('牧場'), createCardByName('チーズ工場')];
    p0.dormantCards = [];
    const coinsBefore = p0.coins;
    game.rollDice(7); // チーズ工場 dice=7
    assert.strictEqual(p0.coins, coinsBefore + 6); // 2牧場 × 3
    // 牧場0枚の場合は収入なし
    const game2 = new GameManager(2);
    const p0b = game2.currentPlayer();
    p0b.cards = [createCardByName('チーズ工場')];
    p0b.dormantCards = [];
    const coinsBefore2 = p0b.coins;
    game2.rollDice(7);
    assert.strictEqual(p0b.coins, coinsBefore2);

    // 休業中の牧場自身は発動しないが、街に存在するためチーズ工場の枚数には数える
    const game3 = new GameManager(2);
    const p0c = game3.currentPlayer();
    const dormantRanch = createCardByName('牧場');
    p0c.cards = [dormantRanch, createCardByName('チーズ工場')];
    p0c.dormantCards = [dormantRanch];
    const coinsBefore3 = p0c.coins;
    game3.rollDice(7);
    assert.strictEqual(p0c.coins, coinsBefore3 + 3);
    assert.ok(game3.log.some(entry => entry.message === '💰 チーズ工場発動 → +3コイン'));
});

runTest('ショッピングモール所持で飲食店・商店の緑カードが+1コイン', () => {
    // モールなし: パン屋(飲食店, dice 2-3, income 1) → +1
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    p0.cards = [createCardByName('パン屋')];
    p0.dormantCards = [];
    p0.coins = 0;
    game.rollDice(2);
    assert.strictEqual(p0.coins, 1);
    // モールあり: パン屋 → +2
    const game2 = new GameManager(2);
    const p0b = game2.currentPlayer();
    p0b.cards = [createCardByName('パン屋')];
    p0b.dormantCards = [];
    p0b.landmarks['ショッピングモール'] = true;
    p0b.coins = 0;
    game2.rollDice(2);
    assert.strictEqual(p0b.coins, 2);
});

runTest('ショッピングモールは特殊計算を持つ商店カードにもカード1枚ごとに+1する', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks['ショッピングモール'] = true;
    current.cards = [createCardByName('花畑'), createCardByName('麦畑')];
    current.dormantCards = [];

    assert.strictEqual(GameManager.calcCardIncome(createCardByName('フラワーショップ'), current, game), 2);
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('青果市場'), current, game), 5);

    current.landmarks['駅'] = true;
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('雑貨屋'), current, game), 0);
    current.landmarks['駅'] = false;
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('雑貨屋'), current, game), 3);
});

runTest('改装屋はショッピングモールを残しても収入が8コインのまま', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks['ショッピングモール'] = true;
    current.landmarks['駅'] = true;
    current.coins = 0;
    game.phase = GAME_PHASES.PENDING;
    game.pendingRenovation = 1;

    assert.strictEqual(game.resolveRenovation('駅'), true);
    assert.strictEqual(current.coins, 8);
});

runTest('貸金業は5か6が出ると枚数×2コイン支払う', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    p0.cards = [createCardByName('貸金業'), createCardByName('貸金業')];
    p0.dormantCards = [];
    p0.coins = 10;
    game.rollDice(5); // 2枚 × 2 = 4コイン支払い
    assert.strictEqual(p0.coins, 6);
    assert.ok(game.log.some(e => e.type === 'lose' && e.message.includes('貸金業')));
    // 5か6以外は支払いなし
    const game2 = new GameManager(2);
    const p0b = game2.currentPlayer();
    p0b.cards = [createCardByName('貸金業')];
    p0b.dormantCards = [];
    p0b.coins = 10;
    game2.rollDice(3);
    assert.strictEqual(p0b.coins, 10);
});

// ===== calcCardIncome =====
runTest('calcCardIncomeがCHEESE・FURNITURE・MARKET・FEWLANDMARKの収入を計算する', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    // CHEESE: 牧場2枚 × income3 = 6
    p0.cards = [createCardByName('牧場'), createCardByName('牧場')];
    p0.dormantCards = [];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('チーズ工場'), p0, game), 6);
    // FURNITURE: (森林1+鉱山1) × income3 = 6
    p0.cards = [createCardByName('森林'), createCardByName('鉱山')];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('家具工場'), p0, game), 6);
    // MARKET: 農園2枚 × income2 = 4
    p0.cards = [createCardByName('麦畑'), createCardByName('花畑')];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('青果市場'), p0, game), 4);
    // FEWLANDMARK: ランドマーク0個 → income2
    Object.keys(p0.landmarks).forEach(k => { p0.landmarks[k] = false; });
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('雑貨屋'), p0, game), 2);
    // ランドマーク2個以上 → 0
    p0.landmarks['駅'] = true;
    p0.landmarks['ショッピングモール'] = true;
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('雑貨屋'), p0, game), 0);
    p0.landmarks['ショッピングモール'] = false;
    // 休業中でも街に存在する牧場は、チーズ工場の参照枚数に含める
    p0.cards = [createCardByName('牧場'), createCardByName('牧場')];
    p0.dormantCards = [p0.cards[0]];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('チーズ工場'), p0, game), 6);

    const referenceCases = [
        ['家具工場', ['森林', '鉱山'], 6],
        ['青果市場', ['麦畑', '花畑'], 4],
        ['フラワーショップ', ['花畑', '花畑'], 2],
        ['食品倉庫', ['カフェ', 'ファミレス'], 4],
        ['ワイナリー', ['ブドウ園', 'ブドウ園'], 12],
    ];
    for (const [incomeCardName, sourceNames, expected] of referenceCases) {
        p0.cards = sourceNames.map(createCardByName);
        p0.dormantCards = [p0.cards[0]];
        assert.strictEqual(GameManager.calcCardIncome(createCardByName(incomeCardName), p0, game), expected);
    }

    p0.cards = [createCardByName('カフェ')];
    p0.dormantCards = [p0.cards[0]];
    game.players[1].cards = [createCardByName('ファミレス')];
    game.players[1].dormantCards = [game.players[1].cards[0]];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('ドリンク工場'), p0, game), 2);
});

// ===== calcCardIncome 追加 =====
runTest('calcCardIncome が WINERY・FLOWER・FOODWAREHOUSE・DRINKFACTORY を計算する', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();

    // WINERY: ブドウ園2枚 × income6 = 12
    p0.cards = [createCardByName('ブドウ園'), createCardByName('ブドウ園')];
    p0.dormantCards = [];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('ワイナリー'), p0, game), 12);

    // FLOWER: 花畑2枚 × income1 = 2
    p0.cards = [createCardByName('花畑'), createCardByName('花畑')];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('フラワーショップ'), p0, game), 2);

    // FOODWAREHOUSE: カップマーク2枚(カフェ×2) × income2 = 4。パン屋は数えない
    p0.cards = [createCardByName('カフェ'), createCardByName('カフェ'), createCardByName('パン屋')];
    p0.dormantCards = [p0.cards[0]];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('食品倉庫'), p0, game), 4);

    // DRINKFACTORY: 全員のカップマーク合計 × income1。パン屋は数えない
    // p0: カフェ×2, p1: カフェ×1 → 合計3 × 1 = 3
    game.players[1].cards = [createCardByName('カフェ'), createCardByName('パン屋')];
    game.players[1].dormantCards = [];
    assert.strictEqual(GameManager.calcCardIncome(createCardByName('ドリンク工場'), p0, game), 3);
});

runTest('寿司屋（HARBOR_RED）は港ランドマーク所持時のみ発動する', () => {
    // 港あり: 相手から3コイン奪う
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    const p1 = game.players[1];
    p0.cards = [];
    p0.dormantCards = [];
    p1.cards = [createCardByName('寿司屋')];
    p1.dormantCards = [];
    p1.landmarks['港'] = true;
    p0.coins = 5;
    p1.coins = 0;

    game.rollDice(1); // 寿司屋 dice=1

    assert.strictEqual(p0.coins, 2); // 3奪われた
    assert.strictEqual(p1.coins, 3);

    // 港なし: 発動しない
    const game2 = new GameManager(2);
    game2.currentPlayer().cards = [];
    game2.currentPlayer().dormantCards = [];
    game2.players[1].cards = [createCardByName('寿司屋')];
    game2.players[1].dormantCards = [];
    game2.players[1].landmarks['港'] = false;
    game2.currentPlayer().coins = 5;
    game2.players[1].coins = 0;

    game2.rollDice(1);

    assert.strictEqual(game2.currentPlayer().coins, 5); // 変化なし
    assert.strictEqual(game2.players[1].coins, 0);
});

runTest('貸金業の支払いはactivation policy計画を同じcoin/log結果へ適用する', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.cards = [createCardByName('貸金業'), createCardByName('貸金業')];
    current.dormantCards = [];
    current.coins = 3;

    game._processGreen(current, 5);

    assert.strictEqual(current.coins, 0);
    assert.strictEqual(game.log[game.log.length - 1].type, LOG_TYPES.LOSE);
    assert.strictEqual(game.log[game.log.length - 1].message, '💳 貸金業×2：3コイン支払い');
});

runTest('高級フレンチも所有者のモールを1枚ずつ反映し支払側の残高で止める', () => {
    const game = new GameManager(2);
    const [payer, owner] = game.players;
    owner.cards = [createCardByName('高級フレンチ'), createCardByName('高級フレンチ')];
    owner.landmarks['ショッピングモール'] = true;
    payer.landmarks['駅'] = true;
    payer.coins = 20;
    owner.coins = 0;
    game._processRed(payer, 0, 5);
    assert.strictEqual(owner.coins, 0);
    payer.landmarks['港'] = true;
    game._processRed(payer, 0, 5);
    assert.strictEqual(owner.coins, 12);
    assert.strictEqual(payer.coins, 8);
    game._processRed(payer, 0, 5);
    assert.strictEqual(owner.coins, 20);
    assert.strictEqual(payer.coins, 0);
});

runTest('マグロ漁船は別ダイスの指定がない場合も発動する全席・全枚で1組を共有する', () => {
    const rt = loadGameRuntime();
    const game = new rt.GameManager(3);
    let rolls = 0;
    rt.Math.random = () => ++rolls <= 2 ? 0.25 : 0.8;
    for (const [index, player] of game.players.entries()) {
        player.cards = [rt.createCardByName('マグロ漁船')];
        player.coins = 0;
        player.landmarks['港'] = index !== 0;
    }
    game.players[1].addCard(rt.createCardByName('マグロ漁船'));
    game._processBlue(10, null);
    assert.strictEqual(rolls, 0);
    game._processBlue(12, null);
    assert.deepStrictEqual(Array.from(game.players, player => player.coins), [0, 8, 4]);
    assert.strictEqual(rolls, 2);
    game._processBlue(12, [3, 4]);
    assert.deepStrictEqual(Array.from(game.players, player => player.coins), [0, 22, 11]);
    assert.strictEqual(rolls, 2);
});
