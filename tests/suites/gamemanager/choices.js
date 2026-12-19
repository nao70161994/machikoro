const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

const { GameManager, createCardByName, GAME_PHASES, GAME_ACTIONS } = loadGameRuntime();

runTest('改装屋のpendingRenovationがランドマーク状況に応じて変化する', () => {
    const pendingGame = new GameManager(2);
    pendingGame.currentPlayer().addCard(createCardByName('改装屋'));
    pendingGame.currentPlayer().landmarks['駅'] = true;
    pendingGame.rollDice();
    pendingGame.selectDiceCount(false, 4);
    assert.strictEqual(pendingGame.pendingRenovation, 1);
    assert.strictEqual(pendingGame.phase, 'pending');

    const skipGame = new GameManager(2);
    skipGame.currentPlayer().addCard(createCardByName('改装屋'));
    skipGame.rollDice(4);
    assert.strictEqual(skipGame.pendingRenovation, 0);
    assert.strictEqual(skipGame.phase, 'build');
});

runTest('resolveRenovation は不正な非連続pending queueで無限loopしない', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.phase = GAME_PHASES.PENDING;
    current.landmarks['駅'] = true;
    game.pendingRenovation = 2;
    game.pendingTV = 1;
    game.pendingActionQueue = [
        { action: GAME_ACTIONS.RESOLVE_RENOVATION, field: 'pendingRenovation' },
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_RENOVATION, field: 'pendingRenovation' },
    ];

    assert.strictEqual(game.resolveRenovation('駅'), true);
    assert.strictEqual(game.pendingRenovation, 1);
    assert.strictEqual(game.pendingTV, 1);
    assert.strictEqual(GameManager.nextPendingActionFor(game).field, 'pendingTV');
});

runTest('nextTurnでpendingRenovationがリセットされる', () => {
    const game = new GameManager(2);
    game.phase = 'build';
    game.pendingRenovation = 2;
    game.lastDiceResult = 5;
    game.lastDice1 = 2;
    game.lastDice2 = 3;
    game.nextTurn();
    assert.strictEqual(game.pendingRenovation, 0);
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.strictEqual(game.phase, 'roll');
    assert.strictEqual(game.lastDiceResult, 0);
    assert.strictEqual(game.lastDice1, 0);
    assert.strictEqual(game.lastDice2, 0);
});

runTest('引越し屋とビジネスセンターがカード単位で休業状態を引き継ぐ', () => {
    const moverGame = new GameManager(2);
    const moverCard = createCardByName('引越し屋');
    const cafeA = createCardByName('カフェ');
    const cafeB = createCardByName('カフェ');
    moverGame.currentPlayer().cards = [cafeA, cafeB, moverCard];
    moverGame.currentPlayer().dormantCards = [];
    moverGame.players[1].cards = [];
    moverGame.players[1].dormantCards = [];
    moverGame.currentPlayer().makeDormant(cafeB);
    moverGame.phase = GAME_PHASES.PENDING;
    moverGame.pendingMover = 1;
    moverGame.resolveMover(1, 1);
    assert.strictEqual(moverGame.players[1].cards.length, 1);
    assert.strictEqual(moverGame.players[1].cards[0], cafeB);
    assert.strictEqual(moverGame.players[1].isDormant(cafeB), true);
    assert.strictEqual(moverGame.currentPlayer().cards.includes(cafeB), false);

    const businessGame = new GameManager(2);
    const bakeryA = createCardByName('パン屋');
    const bakeryB = createCardByName('パン屋');
    const forest = createCardByName('森林');
    businessGame.currentPlayer().cards = [bakeryA, bakeryB];
    businessGame.players[1].cards = [forest];
    businessGame.currentPlayer().dormantCards = [];
    businessGame.players[1].dormantCards = [];
    businessGame.currentPlayer().makeDormant(bakeryB);
    businessGame.phase = GAME_PHASES.PENDING;
    businessGame.pendingBusiness = 1;
    businessGame.resolveBusiness(1, 1, 0);
    assert.strictEqual(businessGame.players[1].cards.includes(bakeryB), true);
    assert.strictEqual(businessGame.players[1].isDormant(bakeryB), true);
    assert.strictEqual(businessGame.currentPlayer().cards.some(c => c.name === '森林'), true);
});

runTest('ビジネスセンターは交換せずに使用しないことを選べる', () => {
    const game = new GameManager(2);
    const bakery = createCardByName('パン屋');
    const cafe = createCardByName('カフェ');
    game.currentPlayer().cards = [bakery];
    game.players[1].cards = [cafe];
    game.currentPlayer().dormantCards = [];
    game.players[1].dormantCards = [];
    game.phase = GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    game.pendingActionQueue = [{ action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness' }];

    assert.strictEqual(game.skipBusiness(), true);
    assert.deepStrictEqual(game.currentPlayer().cards, [bakery]);
    assert.deepStrictEqual(game.players[1].cards, [cafe]);
    assert.strictEqual(game.pendingBusiness, 0);
    assert.deepStrictEqual(game.pendingActionQueue, []);
    assert.strictEqual(game.phase, GAME_PHASES.BUILD);
    assert.ok(game.log.some(entry => entry.message.includes('使用しませんでした')));
    assert.strictEqual(game.skipBusiness(), false);
});

runTest('テレビ局はresolveTVで指定プレイヤーから最大5コイン奪う', () => {
    const game = new GameManager(2);
    game.pendingTV = 1;
    game.phase = 'pending';
    game.players[1].coins = 10;
    const prevMyCoins = game.currentPlayer().coins;

    game.resolveTV(1);

    assert.strictEqual(game.currentPlayer().coins, prevMyCoins + 5);
    assert.strictEqual(game.players[1].coins, 5);
    assert.strictEqual(game.pendingTV, 0);

    // 相手コインが少ない場合は持っている分だけ奪う
    const game2 = new GameManager(2);
    game2.pendingTV = 1;
    game2.phase = 'pending';
    game2.players[1].coins = 3;
    const prev2 = game2.currentPlayer().coins;
    game2.resolveTV(1);
    assert.strictEqual(game2.currentPlayer().coins, prev2 + 3);
    assert.strictEqual(game2.players[1].coins, 0);
});

runTest('役所は選択式の収入解決後に0コインの場合だけ1コインを得る', () => {
    const tvGame = new GameManager(2);
    const tvOwner = tvGame.currentPlayer();
    tvOwner.cards = [createCardByName('テレビ局')];
    tvOwner.dormantCards = [];
    tvOwner.coins = 0;
    tvGame.players[1].coins = 5;

    tvGame.rollDice(6);
    assert.strictEqual(tvGame.phase, GAME_PHASES.PENDING);
    assert.strictEqual(tvOwner.coins, 0);
    tvGame.resolveTV(1);
    assert.strictEqual(tvOwner.coins, 5);
    assert.strictEqual(tvGame.phase, GAME_PHASES.BUILD);
    assert.ok(!tvGame.log.some(entry => entry.message.includes('役所効果')));

    const businessGame = new GameManager(2);
    const businessOwner = businessGame.currentPlayer();
    businessOwner.cards = [createCardByName('ビジネスセンター'), createCardByName('麦畑')];
    businessOwner.dormantCards = [];
    businessOwner.coins = 0;
    businessGame.players[1].cards = [createCardByName('牧場')];
    businessGame.players[1].dormantCards = [];

    businessGame.rollDice(6);
    assert.strictEqual(businessGame.phase, GAME_PHASES.PENDING);
    assert.strictEqual(businessOwner.coins, 0);
    businessGame.skipBusiness();
    assert.strictEqual(businessOwner.coins, 1);
    assert.strictEqual(businessGame.phase, GAME_PHASES.BUILD);
    assert.strictEqual(
        businessGame.log.filter(entry => entry.message.includes('役所効果')).length,
        1
    );
});

runTest('ITベンチャーはresolveIT(true)で積立、false でスキップ', () => {
    // resolveIT は _doNextTurn() を呼ぶのでターンが移る → players[0] で直接確認
    const game = new GameManager(2);
    game.pendingIT = true;
    const p0 = game.players[0];
    p0.coins = 5;
    p0.itVentureCoins = 2;
    game.phase = GAME_PHASES.PENDING;

    game.resolveIT(true);

    assert.strictEqual(p0.coins, 4);           // 5 - 1
    assert.strictEqual(p0.itVentureCoins, 3);  // 2 + 1
    assert.strictEqual(game.currentPlayerIndex, 1); // ターンが次へ

    const game2 = new GameManager(2);
    game2.pendingIT = true;
    game2.phase = GAME_PHASES.PENDING;
    const p0b = game2.players[0];
    p0b.coins = 5;
    p0b.itVentureCoins = 1;

    game2.resolveIT(false);

    assert.strictEqual(p0b.coins, 5);          // 変化なし
    assert.strictEqual(p0b.itVentureCoins, 1); // 変化なし
});

runTest('ITベンチャーのnextTurnでpendingITが設定されresolveIT後にターンが進む', () => {
    const game = new GameManager(2);
    game.currentPlayer().addCard(createCardByName('ITベンチャー'));
    game.phase = 'build';

    game.nextTurn();

    assert.strictEqual(game.pendingIT, true);
    assert.strictEqual(game.phase, 'pending');
    assert.strictEqual(game.currentPlayerIndex, 0); // まだターン変わっていない

    game.resolveIT(false);
    assert.strictEqual(game.pendingIT, false);
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.strictEqual(game.phase, 'roll');
});

runTest('ビジネスセンターは合法交換がなければpendingに入らない', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.cards = [createCardByName('ビジネスセンター')];
    game.players[1].cards = [createCardByName('テレビ局')];

    game.rollDice(6);

    assert.strictEqual(game.pendingBusiness, 0);
    assert.strictEqual(game.phase, GAME_PHASES.BUILD);
});

// ===== resolveRenovation =====
runTest('resolveRenovationでランドマークを取り壊して+8コインを得る', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    p0.landmarks['駅'] = true;
    game.pendingRenovation = 1;
    game.phase = 'pending';
    p0.coins = 0;
    game.resolveRenovation('駅');
    assert.strictEqual(p0.landmarks['駅'], false);
    assert.strictEqual(p0.coins, 8);
    assert.strictEqual(game.pendingRenovation, 0);
    assert.strictEqual(game.phase, 'build');
    assert.ok(game.log.some(e => e.type === 'build' && e.message.includes('駅')));
    // 未建設ランドマークは拒否してpendingRenovationを減らさない
    const game2 = new GameManager(2);
    game2.pendingRenovation = 1;
    game2.phase = 'pending';
    game2.resolveRenovation('駅');
    assert.strictEqual(game2.pendingRenovation, 1);
    assert.ok(game2.log.some(e => e.type === 'error'));
});
