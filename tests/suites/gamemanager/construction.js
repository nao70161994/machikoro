const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

const {
    GameManager,
    Player,
    createCardByName,
    createCardById,
    CARD_IDS,
    GAME_PHASES,
} = loadGameRuntime();

runTest('旧版の改装屋は1コインでは建設できず、2コインで建設できる', () => {
    const game = new GameManager(2);
    game.phase = GAME_PHASES.BUILD;
    const player = game.currentPlayer();
    const card = createCardById(CARD_IDS.RENOVATION);
    player.coins = 1;
    assert.strictEqual(game.buildCard(card), false);
    assert.strictEqual(player.coins, 1);
    assert.strictEqual(player.countCard('改装屋'), 0);

    player.coins = 2;
    assert.strictEqual(game.buildCard(card), true);
    assert.strictEqual(player.coins, 0);
    assert.strictEqual(player.countCard('改装屋'), 1);
});

runTest('GameManager は不正カードと未知ランドマーク建設を拒否する', () => {
    const game = new GameManager(2);
    game.phase = GAME_PHASES.BUILD;
    game.currentPlayer().coins = 10;
    game.enabledLandmarks = new Set([...Player.landmarkNames(), '謎ランドマーク']);

    assert.strictEqual(game.buildCard(null), false);
    assert.strictEqual(game.buildLandmark('謎ランドマーク'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(game.currentPlayer().landmarks, '謎ランドマーク'), false);
});

runTest('勝敗決定後は BUILD action と nextTurn を拒否する', () => {
    const game = new GameManager(2);
    game.phase = GAME_PHASES.BUILD;
    for (const name of game.enabledLandmarks) game.currentPlayer().landmarks[name] = true;

    assert.deepStrictEqual([...game.allowedActions()], []);
    assert.strictEqual(game.nextTurn(), false);
    assert.strictEqual(game.phase, GAME_PHASES.BUILD);
    assert.strictEqual(game.currentPlayerIndex, 0);
});

runTest('buildCardが所持金不足と紫カード重複を拒否する', () => {
    const poorGame = new GameManager(2);
    poorGame.currentPlayer().coins = 5;
    assert.strictEqual(poorGame.buildCard(createCardByName('鉱山')), false);
    assert.strictEqual(poorGame.currentPlayer().coins, 5);

    const duplicateGame = new GameManager(2);
    duplicateGame.currentPlayer().coins = 20;
    duplicateGame.currentPlayer().addCard(createCardByName('スタジアム'));
    assert.strictEqual(duplicateGame.buildCard(createCardByName('スタジアム')), false);
    assert.strictEqual(duplicateGame.currentPlayer().coins, 20);

    const legacyCard = Object.assign({}, createCardByName('スタジアム'), { id: undefined });
    assert.strictEqual(duplicateGame.buildCard(legacyCard), false);
    assert.strictEqual(duplicateGame.currentPlayer().coins, 20);
});

runTest('休業中の大施設も重複建設できない', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const stadium = createCardByName('スタジアム');
    current.coins = 20;
    current.addCard(stadium);
    current.makeDormant(stadium);

    assert.strictEqual(current.countCard('スタジアム'), 0);
    assert.strictEqual(game.buildCard(createCardByName('スタジアム')), false);
    assert.strictEqual(current.cards.filter(c => c.name === 'スタジアム').length, 1);
    assert.strictEqual(current.coins, 20);
});

runTest('遊園地はサイコロを振った時点で所持していないと発動しない', () => {
    const game = new GameManager(2);
    game.phase = 'build';
    game.lastDice1 = 3;
    game.lastDice2 = 3;
    game.hadAmusementParkAtRoll = false;
    game.currentPlayer().landmarks['遊園地'] = true;

    game.nextTurn();

    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.strictEqual(game.phase, 'roll');
});

runTest('有効なランドマークだけ建てれば勝利になる', () => {
    const game = new GameManager(2);
    game.enabledLandmarks = new Set(['駅', 'ショッピングモール']);
    game.currentPlayer().landmarks['駅'] = true;
    assert.strictEqual(game.checkWinner(), null);

    game.currentPlayer().landmarks['ショッピングモール'] = true;
    assert.strictEqual(game.checkWinner(), game.currentPlayer());
});

runTest('build/nextTurn は BUILD フェーズ以外では副作用を出さない', () => {
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 20;

    assert.strictEqual(game.buildCard(createCardByName('森林')), false);
    assert.strictEqual(current.countCard('森林'), 0);
    assert.strictEqual(game.buildLandmark('駅'), false);
    assert.strictEqual(current.landmarks['駅'], false);
    assert.strictEqual(game.nextTurn(), false);
    assert.strictEqual(game.currentPlayerIndex, 0);
});

// ===== buildCard / buildLandmark =====
runTest('buildCardが成功するとコインが減りカードが追加される', () => {
    const game = new GameManager(2);
    game.phase = GAME_PHASES.BUILD;
    const p0 = game.currentPlayer();
    p0.coins = 10;
    const result = game.buildCard(createCardByName('森林')); // cost 3
    assert.strictEqual(result, true);
    assert.strictEqual(p0.coins, 7);
    assert.ok(p0.cards.some(c => c.name === '森林'));
    assert.strictEqual(game.builtThisTurn, true);
    assert.ok(game.log.some(e => e.type === 'build' && e.message.includes('森林')));
    assert.strictEqual(game.reviewSummary.totals.lose, 3);
    // 貸金業はcost 0で建設後+5コイン付与
    const game2 = new GameManager(2);
    game2.phase = GAME_PHASES.BUILD;
    game2.currentPlayer().coins = 10;
    game2.buildCard(createCardByName('貸金業')); // cost 0, +5
    assert.strictEqual(game2.currentPlayer().coins, 15);
    assert.strictEqual(game2.reviewSummary.totals.gain, 5);
});

runTest('buildLandmarkが成功するとコインが減りランドマークが建設される', () => {
    const game = new GameManager(2);
    game.phase = GAME_PHASES.BUILD;
    const p0 = game.currentPlayer();
    p0.coins = 10;
    const result = game.buildLandmark('駅'); // cost 4
    assert.strictEqual(result, true);
    assert.strictEqual(p0.coins, 6);
    assert.strictEqual(p0.landmarks['駅'], true);
    assert.strictEqual(game.builtThisTurn, true);
    assert.ok(game.log.some(e => e.type === 'build' && e.message.includes('駅')));
    assert.strictEqual(game.reviewSummary.totals.lose, 4);
    // 二重建設は拒否
    const game2 = new GameManager(2);
    game2.phase = GAME_PHASES.BUILD;
    game2.currentPlayer().coins = 20;
    game2.currentPlayer().landmarks['駅'] = true;
    assert.strictEqual(game2.buildLandmark('駅'), false);
});

// ===== ランドマーク効果 =====
runTest('空港効果：建設しないターン終了で+10コイン', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    p0.landmarks['空港'] = true;
    game.phase = 'build';
    game.builtThisTurn = false;
    const coinsBefore = p0.coins;
    game.nextTurn();
    assert.strictEqual(p0.coins, coinsBefore + 10);
    // 建設済みの場合は+10されない
    const game2 = new GameManager(2);
    game2.currentPlayer().landmarks['空港'] = true;
    game2.phase = 'build';
    game2.builtThisTurn = true;
    const coinsBefore2 = game2.players[0].coins;
    game2.nextTurn();
    assert.strictEqual(game2.players[0].coins, coinsBefore2);
});

runTest('遊園地効果：ゾロ目でターン継続しphaseがrollに戻る', () => {
    const game = new GameManager(2);
    game.phase = 'build';
    game.lastDice1 = 4;
    game.lastDice2 = 4;
    game.hadAmusementParkAtRoll = true;
    const ci = game.currentPlayerIndex;
    game.nextTurn();
    assert.strictEqual(game.currentPlayerIndex, ci, 'ゾロ目なのにプレイヤーが変わった');
    assert.strictEqual(game.phase, 'roll');
    assert.ok(game.log.some(e => e.type === 'system' && e.message.includes('遊園地')));
    // ゾロ目でない場合はターンが進む
    const game2 = new GameManager(2);
    game2.phase = 'build';
    game2.lastDice1 = 3;
    game2.lastDice2 = 4;
    game2.hadAmusementParkAtRoll = true;
    game2.nextTurn();
    assert.strictEqual(game2.currentPlayerIndex, 1, 'ターンが進んでいない');
});

// ===== Player メソッド =====
runTest('Player のカード枚数helperは ID と休業状態で数える', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    const ranchA = createCardById(CARD_IDS.RANCH);
    const ranchB = createCardById(CARD_IDS.RANCH);
    const legacyRanch = Object.assign({}, createCardByName('牧場'), { id: undefined });
    const forest = createCardById(CARD_IDS.FOREST);
    p0.cards = [ranchA, ranchB, legacyRanch, forest];
    p0.dormantCards = [ranchA];

    assert.strictEqual(p0.countCardById(CARD_IDS.RANCH), 2);
    assert.strictEqual(p0.countCardIncludingDormantById(CARD_IDS.RANCH), 3);
    assert.strictEqual(p0.countCardById(CARD_IDS.FOREST), 1);
    assert.strictEqual(p0.countCardById('missing-card'), 0);
});

runTest('Player.builtLandmarkCount が建設済みランドマーク数を返す', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    assert.strictEqual(p0.builtLandmarkCount(), 0);
    p0.landmarks['駅'] = true;
    assert.strictEqual(p0.builtLandmarkCount(), 1);
    p0.landmarks['ショッピングモール'] = true;
    assert.strictEqual(p0.builtLandmarkCount(), 2);
});

runTest('Player.getMinorCards が大施設を除いたカード一覧を返す', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    p0.cards = [
        createCardByName('麦畑'),
        createCardByName('スタジアム'),
        createCardByName('カフェ'),
    ];
    const minor = p0.getMinorCards();
    assert.strictEqual(minor.length, 2);
    assert.ok(minor.every(c => c.name !== 'スタジアム'));
});

runTest('Player.hasWon が enabledLandmarks を全て建設済みのときだけ true を返す', () => {
    const game = new GameManager(2);
    const p0 = game.currentPlayer();
    const enabled = ['駅', 'ショッピングモール'];
    assert.strictEqual(p0.hasWon(enabled), false);
    p0.landmarks['駅'] = true;
    assert.strictEqual(p0.hasWon(enabled), false);
    p0.landmarks['ショッピングモール'] = true;
    assert.strictEqual(p0.hasWon(enabled), true);
    // 未使用のランドマークが未建設でも勝利扱い
    assert.strictEqual(p0.hasWon(['駅']), true);
});
