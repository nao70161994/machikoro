const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

const { GameManager, createCardByName, GAME_PHASES, GAME_ACTIONS } = loadGameRuntime();

runTest('清掃業は同名カードを全て休業にする', () => {
    const game = new GameManager(2);
    const cafeA = createCardByName('カフェ');
    const cafeB = createCardByName('カフェ');
    const family = createCardByName('ファミレス');
    game.currentPlayer().cards = [cafeA, family];
    game.currentPlayer().dormantCards = [];
    game.players[1].cards = [cafeB];
    game.players[1].dormantCards = [];
    game.phase = GAME_PHASES.PENDING;
    game.pendingCleaning = 1;

    game.resolveCleaning('カフェ');

    assert.strictEqual(game.currentPlayer().isDormant(cafeA), true);
    assert.strictEqual(game.players[1].isDormant(cafeB), true);
    assert.strictEqual(game.currentPlayer().isDormant(family), false);
});

runTest('清掃業は全員の休業施設数と同額を銀行から受け取る', () => {
    const game = new GameManager(3);
    const ownCafe = createCardByName('カフェ');
    const opponentCafeA = createCardByName('カフェ');
    const opponentCafeB = createCardByName('カフェ');
    const poorCafeA = createCardByName('カフェ');
    const poorCafeB = createCardByName('カフェ');
    game.currentPlayer().cards = [ownCafe];
    game.players[1].cards = [opponentCafeA, opponentCafeB];
    game.players[2].cards = [poorCafeA, poorCafeB];
    game.players.forEach(player => { player.dormantCards = []; });
    game.currentPlayer().coins = 3;
    game.players[1].coins = 5;
    game.players[2].coins = 1;
    game.phase = GAME_PHASES.PENDING;
    game.pendingCleaning = 1;

    game.resolveCleaning('カフェ');

    assert.deepStrictEqual(Array.from(game.players, player => player.coins), [8, 5, 1]);
    assert.ok(game.players.every(player => player.cards.every(card => player.isDormant(card))));
    assert.strictEqual(game.pendingCleaning, 0);
    assert.ok(game.log.some(entry => entry.message.includes('銀行から+5コイン')));
});

runTest('清掃業は大施設を対象にできない', () => {
    const game = new GameManager(2);
    const stadium = createCardByName('スタジアム');
    game.players[1].cards = [stadium];
    game.phase = GAME_PHASES.PENDING;
    game.pendingCleaning = 1;

    const resolved = game.resolveCleaning('スタジアム');

    assert.strictEqual(resolved, false);
    assert.strictEqual(game.players[1].isDormant(stadium), false);
    assert.strictEqual(game.pendingCleaning, 1);
});

runTest('清掃業は場に存在しない対象でpendingを消費しない', () => {
    const game = new GameManager(2);
    game.currentPlayer().cards = [createCardByName('麦畑')];
    game.phase = GAME_PHASES.PENDING;
    game.pendingCleaning = 1;
    game.pendingActionQueue = [{ action: GAME_ACTIONS.RESOLVE_CLEANING, field: 'pendingCleaning' }];

    const resolved = game.resolveCleaning('カフェ');

    assert.strictEqual(resolved, false);
    assert.strictEqual(game.pendingCleaning, 1);
    assert.strictEqual(game.currentPlayer().coins, 3);
});

runTest('清掃業は休業可能な施設がなければpendingに入らない', () => {
    const game = new GameManager(2);
    game.currentPlayer().cards = [createCardByName('清掃業')];
    game.players[1].cards = [createCardByName('スタジアム')];

    game.rollDice(8);

    assert.strictEqual(game.pendingCleaning, 0);
    assert.notStrictEqual(game.phase, GAME_PHASES.PENDING);
});

runTest('ワイナリーは発動したカードだけ休業する', () => {
    const game = new GameManager(2);
    const grape = createCardByName('ブドウ園');
    const wineryA = createCardByName('ワイナリー');
    const wineryB = createCardByName('ワイナリー');
    game.currentPlayer().cards = [grape, wineryA, wineryB];
    game.currentPlayer().dormantCards = [];
    game.currentPlayer().makeDormant(wineryA);

    game.rollDice(9);

    assert.strictEqual(game.currentPlayer().isDormant(wineryA), false);
    assert.strictEqual(game.currentPlayer().isDormant(wineryB), true);
});

runTest('複数ワイナリーが同時発動しても同じ出目中に休業解除されない', () => {
    const game = new GameManager(2);
    const grape = createCardByName('ブドウ園');
    const wineryA = createCardByName('ワイナリー');
    const wineryB = createCardByName('ワイナリー');
    game.currentPlayer().cards = [grape, wineryA, wineryB];

    game.rollDice(9);

    assert.strictEqual(game.currentPlayer().isDormant(wineryA), true);
    assert.strictEqual(game.currentPlayer().isDormant(wineryB), true);
});

runTest('ワイナリーはブドウ園がなく収入0でも発動すると直ちに休業する', () => {
    const game = new GameManager(2);
    const winery = createCardByName('ワイナリー');
    game.currentPlayer().cards = [winery];
    game.currentPlayer().dormantCards = [];
    const before = game.currentPlayer().coins;

    game.rollDice(9);

    assert.strictEqual(game.currentPlayer().coins, before);
    assert.strictEqual(game.currentPlayer().isDormant(winery), true);
});

runTest('休業中の高級フレンチは相手が5を出すと休業解除だけ行う', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const opponent = game.players[1];
    const french = createCardByName('高級フレンチ');
    current.cards = [];
    current.dormantCards = [];
    current.landmarks['港'] = true;
    current.landmarks['ショッピングモール'] = true;
    current.coins = 10;
    opponent.cards = [french];
    opponent.dormantCards = [];
    opponent.coins = 0;
    opponent.makeDormant(french);

    game.rollDice(5);

    assert.strictEqual(opponent.isDormant(french), false);
    assert.strictEqual(current.coins, 10);
    assert.strictEqual(opponent.coins, 0);
});

runTest('休業中の条件付き施設はカード固有の発動条件を満たすまで休業解除しない', () => {
    const frenchGame = new GameManager(2);
    const frenchCurrent = frenchGame.currentPlayer();
    const frenchOwner = frenchGame.players[1];
    const french = createCardByName('高級フレンチ');
    frenchCurrent.cards = [];
    frenchCurrent.dormantCards = [];
    frenchCurrent.coins = 10;
    frenchOwner.cards = [french];
    frenchOwner.dormantCards = [french];

    frenchGame.rollDice(5);

    assert.strictEqual(frenchOwner.isDormant(french), true);
    assert.strictEqual(frenchCurrent.coins, 10);

    const sushiGame = new GameManager(2);
    const sushiCurrent = sushiGame.currentPlayer();
    const sushiOwner = sushiGame.players[1];
    const sushi = createCardByName('寿司屋');
    sushiCurrent.cards = [];
    sushiCurrent.dormantCards = [];
    sushiOwner.cards = [sushi];
    sushiOwner.dormantCards = [sushi];
    sushiOwner.landmarks['港'] = false;

    sushiGame.rollDice(1);

    assert.strictEqual(sushiOwner.isDormant(sushi), true);

    const cornGame = new GameManager(2);
    const cornOwner = cornGame.currentPlayer();
    const corn = createCardByName('コーン畑');
    cornOwner.cards = [corn];
    cornOwner.dormantCards = [corn];
    cornOwner.landmarks['港'] = true;
    cornOwner.landmarks['ショッピングモール'] = true;

    cornGame.rollDice(3);

    assert.strictEqual(cornOwner.isDormant(corn), true);
});

runTest('休業中の条件付き施設は発動条件を満たす出目では休業解除だけ行う', () => {
    const frenchGame = new GameManager(2);
    const frenchCurrent = frenchGame.currentPlayer();
    const frenchOwner = frenchGame.players[1];
    const french = createCardByName('高級フレンチ');
    frenchCurrent.cards = [];
    frenchCurrent.dormantCards = [];
    frenchCurrent.coins = 10;
    frenchCurrent.landmarks['港'] = true;
    frenchCurrent.landmarks['ショッピングモール'] = true;
    frenchOwner.cards = [french];
    frenchOwner.dormantCards = [french];

    frenchGame.rollDice(5);

    assert.strictEqual(frenchOwner.isDormant(french), false);
    assert.strictEqual(frenchCurrent.coins, 10);

    const wineryGame = new GameManager(2);
    const wineryOwner = wineryGame.currentPlayer();
    const winery = createCardByName('ワイナリー');
    wineryOwner.cards = [winery];
    wineryOwner.dormantCards = [winery];
    const before = wineryOwner.coins;

    wineryGame.rollDice(9);

    assert.strictEqual(wineryOwner.isDormant(winery), false);
    assert.strictEqual(wineryOwner.coins, before);
});

runTest('休業中の雑貨屋はランドマーク条件を満たすまで休業解除しない', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const store = createCardByName('雑貨屋');
    current.cards = [store];
    current.dormantCards = [store];
    current.landmarks['港'] = true;
    current.landmarks['ショッピングモール'] = true;

    game.rollDice(2);

    assert.strictEqual(current.isDormant(store), true);
});

runTest('休業中の高級フレンチ所持中に購入した高級フレンチは個別に発動する', () => {
    const game = new GameManager(2);
    const current = game.players[0];
    const opponent = game.players[1];
    const dormantFrench = createCardByName('高級フレンチ');
    opponent.cards = [dormantFrench];
    opponent.dormantCards = [];
    opponent.coins = 10;
    opponent.makeDormant(dormantFrench);

    game.currentPlayerIndex = 1;
    game.phase = 'build';
    assert.strictEqual(game.buildCard(createCardByName('高級フレンチ')), true);
    const boughtFrench = opponent.cards[1];
    assert.strictEqual(opponent.isDormant(dormantFrench), true);
    assert.strictEqual(opponent.isDormant(boughtFrench), false);

    game.currentPlayerIndex = 0;
    game.phase = 'roll';
    game.builtThisTurn = false;
    current.cards = [];
    current.dormantCards = [];
    current.landmarks['港'] = true;
    current.landmarks['ショッピングモール'] = true;
    current.coins = 10;
    opponent.coins = 0;

    game.rollDice(5);

    assert.strictEqual(opponent.isDormant(dormantFrench), false);
    assert.strictEqual(opponent.isDormant(boughtFrench), false);
    assert.strictEqual(current.coins, 5);
    assert.strictEqual(opponent.coins, 5);
});

runTest('休業中の貸金業は復帰した同じ出目では支払わない', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    const loan = createCardByName('貸金業');
    p0.cards = [loan];
    p0.dormantCards = [];
    p0.makeDormant(loan);
    p0.coins = 10;

    game.rollDice(5);

    assert.strictEqual(p0.isDormant(loan), false);
    assert.strictEqual(p0.coins, 10);
});

runTest('ワイナリーはブドウ園枚数×6コイン取得後に休業する', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    const winery = createCardByName('ワイナリー');
    p0.cards = [createCardByName('ブドウ園'), createCardByName('ブドウ園'), winery];
    p0.dormantCards = [];
    const before = p0.coins;

    game.rollDice(9); // ワイナリー dice=9

    assert.strictEqual(p0.coins, before + 12); // 2×6
    assert.strictEqual(p0.isDormant(winery), true);
});
