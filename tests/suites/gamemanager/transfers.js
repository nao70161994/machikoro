const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

const { GameManager, createCardByName } = loadGameRuntime();

// ===== processIncome 追加 =====
runTest('スタジアムが各相手から最大2コイン奪う', () => {
    const game = new GameManager(3);
    const p0 = game.currentPlayer();
    p0.cards = [createCardByName('スタジアム')];
    p0.dormantCards = [];
    game.players[1].coins = 5;
    game.players[2].coins = 1; // 1しか持っていない
    const before = p0.coins;

    game.rollDice(6); // スタジアム dice=6

    assert.strictEqual(game.players[1].coins, 3); // 2奪われた
    assert.strictEqual(game.players[2].coins, 0); // 1奪われた
    assert.strictEqual(p0.coins, before + 3);     // 合計+3
    assert.strictEqual(game.reviewSummary.totals.gain, 3);
    assert.strictEqual(game.reviewSummary.totals.lose, 3);
});

runTest('5人以上でもスタジアムは全相手を対象にする', () => {
    const game = new GameManager(5);
    const p0 = game.currentPlayer();
    p0.cards = [createCardByName('スタジアム')];
    p0.dormantCards = [];
    for (let i = 1; i < game.players.length; i++) {
        game.players[i].coins = 2;
    }
    const before = p0.coins;

    game.rollDice(6);

    assert.strictEqual(p0.coins, before + 8);
    for (let i = 1; i < game.players.length; i++) {
        assert.strictEqual(game.players[i].coins, 0);
    }
});

function setupPublisher() {
    const game = new GameManager(2);
    const publisher = game.currentPlayer();
    publisher.cards = [createCardByName('出版社')];
    publisher.dormantCards = [];
    return { game, publisher, opponent: game.players[1] };
}

runTest('出版社が相手の飲食店・商店枚数分コインを奪う', () => {
    const { game, publisher: p0 } = setupPublisher();
    // p1: カフェ(飲食店)×2, パン屋(商店)×1 → 3枚 → 3コイン奪われる
    game.players[1].cards = [
        createCardByName('カフェ'),
        createCardByName('カフェ'),
        createCardByName('パン屋'),
    ];
    game.players[1].dormantCards = [];
    game.players[1].coins = 10;
    const before = p0.coins;

    game.rollDice(7); // 出版社 dice=7

    assert.strictEqual(game.players[1].coins, 7);
    assert.strictEqual(p0.coins, before + 3);
});

runTest('出版社は改装屋・貸金業・引越し屋を飲食店・商店として数えない', () => {
    const { game, publisher, opponent } = setupPublisher();
    opponent.cards = [
        createCardByName('改装屋'),
        createCardByName('貸金業'),
        createCardByName('引越し屋'),
        createCardByName('パン屋'),
    ];
    opponent.dormantCards = [];
    opponent.coins = 10;
    const before = publisher.coins;

    game.rollDice(7);

    assert.strictEqual(opponent.coins, 9);
    assert.strictEqual(publisher.coins, before + 1);
});

runTest('出版社は休業中でも所有している飲食店・商店を徴収対象に数える', () => {
    const { game } = setupPublisher();
    const cafe = createCardByName('カフェ');
    const shop = createCardByName('コンビニ');
    game.players[1].cards = [cafe, shop];
    game.players[1].dormantCards = [cafe, shop];
    game.players[1].coins = 5;
    const before = game.currentPlayer().coins;

    game.rollDice(7);

    assert.strictEqual(game.currentPlayer().coins, before + 2);
    assert.strictEqual(game.players[1].coins, 3);
});

runTest('税務署が10コイン以上の相手から半分奪う', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    p0.cards = [createCardByName('税務署')];
    p0.dormantCards = [];
    game.players[1].coins = 12;
    const before = p0.coins;

    game.rollDice(8); // 税務署 dice=8 or 9

    assert.strictEqual(game.players[1].coins, 6); // 12→6（半分徴収）
    assert.strictEqual(p0.coins, before + 6);

    // 9コイン以下の場合は徴収しない
    const game2 = new GameManager(2);
    game2.currentPlayer().cards = [createCardByName('税務署')];
    game2.currentPlayer().dormantCards = [];
    game2.players[1].coins = 9;
    const before2 = game2.currentPlayer().coins;
    game2.rollDice(8);
    assert.strictEqual(game2.players[1].coins, 9);
    assert.strictEqual(game2.currentPlayer().coins, before2);
});

runTest('公園はコインを全員に均等分配する', () => {
    const game = new GameManager(3);
    const p0 = game.currentPlayer();
    p0.cards = [createCardByName('公園')];
    p0.dormantCards = [];
    p0.coins = 10;
    game.players[1].coins = 5;
    game.players[2].coins = 3;
    // 合計18 / 3 = 6 (余り0)

    game.rollDice(11); // 公園 dice=11-13

    assert.strictEqual(p0.coins, 6);
    assert.strictEqual(game.players[1].coins, 6);
    assert.strictEqual(game.players[2].coins, 6);
    assert.strictEqual(game.reviewSummary.totals.gain, 4);
    assert.strictEqual(game.reviewSummary.totals.lose, 4);
});

runTest('公園は端数が出ると銀行から補填して全員を同額にする', () => {
    const game = new GameManager(4);
    game.currentPlayer().cards = [createCardByName('公園')];
    game.currentPlayer().dormantCards = [];
    game.players[0].coins = 1;
    game.players[1].coins = 2;
    game.players[2].coins = 8;
    game.players[3].coins = 0;

    game.rollDice(11);

    assert.deepStrictEqual(Array.from(game.players, player => player.coins), [3, 3, 3, 3]);
});
