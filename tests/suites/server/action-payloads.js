require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    loadGameRuntime,
    serializeMirrorState,
    createRoomMirror,
    validateGameAction,
    validateBusinessPayload,
    validateCleaningPayload,
    validateMoverPayload,
    validateRenovationPayload,
    validateRollDicePayload,
    validateSelectDicePayload,
    validateRerollDicePayload,
    validateResolveHarborPayload,
    validateResolveITPayload,
    validateResolveTVPayload,
    validateBuildCardPayload,
    validateBuildLandmarkPayload,
    validateActionPayloadForState,
    SERVER_AUTHORITATIVE_DICE_ACTIONS,
    isServerAuthoritativeDiceAction,
    makeServerDiceActionData,
} = require('../../../server');
const { runTest, makeRoom, makeGame, makeSnapshot } = require('../../helpers/server-runtime');

runTest('server validateBusinessPayload はカードindex指定を許可する', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    game.currentPlayer().cards = [
        createCardByName('麦畑'),
        createCardByName('パン屋'),
        createCardByName('ビジネスセンター'),
    ];
    game.players[1].cards = [
        createCardByName('麦畑'),
        createCardByName('カフェ'),
    ];
    game.phase = 'pending';
    game.pendingBusiness = 1;
    const result = validateBusinessPayload(game, {
        myCard: 1,
        targetIndex: 1,
        theirCard: 1,
    });
    assert.strictEqual(result, true);
});

runTest('server validateBusinessPayload はpending中の明示的な不使用だけを許可する', () => {
    const { GameManager } = makeGame();
    const game = new GameManager(2);
    game.phase = 'pending';
    game.pendingBusiness = 1;

    assert.strictEqual(validateBusinessPayload(game, { skip: true }), true);
    assert.strictEqual(validateBusinessPayload(game, { skip: false }), false);
    game.pendingBusiness = 0;
    assert.strictEqual(validateBusinessPayload(game, { skip: true }), false);
});

runTest('server validateMoverPayload はカードindex指定を許可する', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    game.currentPlayer().cards = [
        createCardByName('麦畑'),
        createCardByName('パン屋'),
        createCardByName('引越し屋'),
    ];
    game.phase = 'pending';
    game.pendingMover = 1;
    const result = validateMoverPayload(game, {
        cardIndex: 2,
        targetIndex: 1,
    });
    assert.strictEqual(result, true);
});

// ===== validateCleaningPayload =====
runTest('validateCleaningPayload は休業済みカードを対象にできない', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    const cafe = createCardByName('カフェ');
    game.currentPlayer().cards = [cafe];
    game.currentPlayer().dormantCards = [];
    game.players[1].cards = [];
    game.players[1].dormantCards = [];
    game.phase = 'pending';
    game.pendingCleaning = 1;
    // アクティブなカフェは対象にできる
    assert.strictEqual(validateCleaningPayload(game, { cardName: 'カフェ' }), true);
    // 休業中は対象にできない
    game.currentPlayer().makeDormant(cafe);
    assert.strictEqual(validateCleaningPayload(game, { cardName: 'カフェ' }), false);
    // 存在しないカード名は拒否
    assert.strictEqual(validateCleaningPayload(game, { cardName: '存在しないカード' }), false);
    const stadium = createCardByName('スタジアム');
    game.players[1].cards = [stadium];
    assert.strictEqual(validateCleaningPayload(game, { cardName: 'スタジアム' }), false);
});

// ===== validateRenovationPayload =====
runTest('validateRenovationPayload は建設済みランドマークのみ受け付ける', () => {
    const { GameManager } = makeGame();
    const game = new GameManager(2);
    game.phase = 'pending';
    game.pendingRenovation = 1;
    // 未建設は拒否
    assert.strictEqual(validateRenovationPayload(game, { landmarkName: '駅' }), false);
    // 建設済みは許可
    game.currentPlayer().landmarks['駅'] = true;
    assert.strictEqual(validateRenovationPayload(game, { landmarkName: '駅' }), true);
    // 無効なランドマーク名は拒否
    assert.strictEqual(validateRenovationPayload(game, { landmarkName: '存在しないランドマーク' }), false);
});

runTest('validateGameAction は replay 不能な nextTurn payload を拒否する', () => {
    const room = makeRoom();
    room.actionLog = [{ action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, playerIndex: 0 }];

    const invalid = validateGameAction(room, { playerIndex: 0 }, 'nextTurn', null);
    const valid = validateGameAction(room, { playerIndex: 0 }, 'nextTurn', {});

    assert.strictEqual(invalid.ok, false);
    assert.strictEqual(valid.ok, true);
});

runTest('validateActionPayloadForState は payload 判定専用で phase gate は validateGameAction 側に残す', () => {
    const room = makeRoom();
    const runtime = loadGameRuntime();
    const game = new runtime.GameManager(2);
    const shopStock = { 麦畑: 6, パン屋: 6, カフェ: 6, ビジネスセンター: 2, 引越し屋: 6 };
    game.phase = runtime.GAME_PHASES.ROLL;
    game.currentPlayer().coins = 5;

    assert.strictEqual(validateActionPayloadForState(room, game, shopStock, 'buildCard', { cardName: 'カフェ' }), true);
    assert.strictEqual(validateGameAction(room, { playerIndex: 0 }, 'buildCard', { cardName: 'カフェ' }).ok, false);
});

runTest('validateActionPayloadForState はAction Contractの不正値を盤面参照前に拒否する', () => {
    for (const [action, data] of [
        ['rollDice', { forceDice: Infinity, tunaDice: [1, 2] }],
        ['selectDice', { useTwo: false, diceCount: 2, d1: 1, d2: 2, tunaDice: [1, 2] }],
        ['resolveTV', { targetIndex: NaN }],
        ['resolveBusiness', { skip: false }],
        ['resolveMover', { cardIndex: -1, targetIndex: 1 }],
        ['resolveIT', { doSave: 1 }],
        ['buildCard', { cardName: '' }],
    ]) {
        assert.strictEqual(validateActionPayloadForState(null, null, null, action, data), false, action);
    }
});

runTest('validateActionPayloadForState は validateGameAction と build payload 判定を共有する', () => {
    const room = makeRoom();
    room.actionLog = [{ action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, playerIndex: 0 }];

    const valid = validateGameAction(room, { playerIndex: 0 }, 'buildCard', { cardName: 'カフェ' });
    assert.strictEqual(valid.ok, true);
    assert.strictEqual(
        validateActionPayloadForState(room, valid.mirror.game, valid.mirror.shopStock, 'buildCard', { cardName: 'カフェ' }),
        true
    );
    assert.strictEqual(
        validateBuildCardPayload(room, valid.mirror.game, valid.mirror.shopStock, { cardName: '鉱山' }),
        false
    );
});

runTest('validateBuildCardPayload は ID key の shopStock を読める', () => {
    const runtime = loadGameRuntime();
    const room = makeRoom();
    const { game } = createRoomMirror(room);
    game.phase = 'build';
    game.currentPlayer().coins = 10;
    const cafe = runtime.createCardByName('カフェ');
    const shopStock = { [cafe.id]: 1 };

    assert.strictEqual(validateBuildCardPayload(room, game, shopStock, { cardName: 'カフェ' }), true);
});

runTest('validateActionPayloadForState は resolveTV と buildLandmark payload helper を共有する', () => {
    const { GameManager } = makeGame();
    const room = makeRoom();
    const game = new GameManager(2);
    game.phase = 'pending';
    game.pendingTV = 1;

    assert.strictEqual(validateResolveTVPayload(game, { targetIndex: 1 }), true);
    assert.strictEqual(validateActionPayloadForState(room, game, {}, 'resolveTV', { targetIndex: 0 }), false);

    game.phase = 'build';
    game.pendingTV = 0;
    game.currentPlayer().coins = 10;
    assert.strictEqual(validateBuildLandmarkPayload(room, game, { name: '駅' }), true);
    assert.strictEqual(validateActionPayloadForState(room, game, {}, 'buildLandmark', { name: '港' }), false);
});

runTest('validateBuildLandmarkPayload は enabledLandmarks に混入した未知名を拒否する', () => {
    const { GameManager } = makeGame();
    const room = makeRoom();
    room.gameStartPayload.enabledLandmarks = ['駅', '謎ランドマーク'];
    const game = new GameManager(2);
    game.phase = 'build';
    game.currentPlayer().coins = 10;

    assert.strictEqual(validateBuildLandmarkPayload(room, game, { name: '謎ランドマーク' }), false);
});

runTest('validateBusinessPayload は範囲外のカードindexを拒否する', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    game.currentPlayer().cards = [
        createCardByName('麦畑'),
        createCardByName('ビジネスセンター'),
    ];
    game.players[1].cards = [createCardByName('カフェ')];
    game.currentPlayer().dormantCards = [];
    game.players[1].dormantCards = [];
    game.phase = 'pending';
    game.pendingBusiness = 1;
    // 存在しないindex(99)は拒否
    assert.strictEqual(validateBusinessPayload(game, { myCard: 99, targetIndex: 1, theirCard: 0 }), false);
    // 相手indexが自分と同じは拒否
    assert.strictEqual(validateBusinessPayload(game, { myCard: 0, targetIndex: 0, theirCard: 0 }), false);
});

runTest('validateBusinessPayload は曖昧な文字列カード参照を拒否し validateMoverPayload は旧cardNameを許可する', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    game.currentPlayer().cards = [
        createCardByName('麦畑'),
        createCardByName('ビジネスセンター'),
        createCardByName('引越し屋'),
    ];
    game.players[1].cards = [createCardByName('カフェ')];
    game.phase = 'pending';
    game.pendingBusiness = 1;
    assert.strictEqual(validateBusinessPayload(game, { myCard: '麦畑', targetIndex: 1, theirCard: 'カフェ' }), false);

    game.pendingBusiness = 0;
    game.pendingMover = 1;
    assert.strictEqual(validateMoverPayload(game, { cardName: '麦畑', targetIndex: 1 }), true);
    assert.strictEqual(validateMoverPayload(game, { cardName: '存在しないカード', targetIndex: 1 }), false);
});

runTest('validateRollDicePayload は不正な出目を拒否する', () => {
    assert.strictEqual(validateRollDicePayload({ forceDice: 1, tunaDice: [1, 6] }), true);
    assert.strictEqual(validateRollDicePayload({ forceDice: 0 }), false);
    assert.strictEqual(validateRollDicePayload({ forceDice: 7 }), false);
    assert.strictEqual(validateRollDicePayload({ forceDice: 2, tunaDice: [1, 7] }), false);
    assert.strictEqual(validateRollDicePayload({ forceDice: 2, tunaDice: [] }), false);
    assert.strictEqual(validateRollDicePayload({ forceDice: 2, tunaDice: [1] }), false);
    assert.strictEqual(validateRollDicePayload({ forceDice: 2, tunaDice: [1, 2, 3] }), false);
});

runTest('validateGameAction は駅あり rollDice の forceDice null を許可する', () => {
    const room = makeRoom();
    room.stateSnapshot = makeSnapshot({
        players: [
            { name: 'A', coins: 3, cards: [], dormantIndices: [], landmarks: { 駅: true, ショッピングモール: false }, itVentureCoins: 0, hasYakusho: true },
            { name: 'B', coins: 3, cards: [], dormantIndices: [], landmarks: { 駅: false, ショッピングモール: false }, itVentureCoins: 0, hasYakusho: true },
        ],
        currentPlayerIndex: 0,
        phase: 'roll',
    });
    const result = validateGameAction(room, { playerIndex: 0 }, 'rollDice', { forceDice: null, tunaDice: null });
    assert.strictEqual(result.ok, true);
});

runTest('validateGameAction は駅なし online rollDice の client dice を server dice へ置き換える', () => {
    const room = makeRoom();
    room.gameStartPayload.enabledLandmarks = ['ショッピングモール'];
    const result = validateGameAction(room, { playerIndex: 0 }, 'rollDice', { forceDice: null, tunaDice: null });
    assert.strictEqual(result.ok, true);
    assert.ok(Number.isInteger(result.data.forceDice));
    assert.ok(result.data.forceDice >= 1 && result.data.forceDice <= 6);
    assert.ok(Array.isArray(result.data.tunaDice));
    assert.strictEqual(result.data.tunaDice.length, 2);
});

runTest('SERVER_AUTHORITATIVE_DICE_ACTIONS はサーバーが出目を書き換えるactionだけを明示する', () => {
    const runtime = loadGameRuntime();
    const expected = [runtime.GAME_ACTIONS.ROLL_DICE, runtime.GAME_ACTIONS.SELECT_DICE, runtime.GAME_ACTIONS.REROLL_DICE].sort();
    assert.deepStrictEqual(Object.keys(SERVER_AUTHORITATIVE_DICE_ACTIONS).sort(), expected);
    assert.ok(Object.isFrozen(SERVER_AUTHORITATIVE_DICE_ACTIONS));
    for (const action of Object.values(runtime.GAME_ACTIONS)) {
        assert.strictEqual(isServerAuthoritativeDiceAction(action), expected.includes(action), `${action} dice authority flag`);
    }
});

runTest('makeServerDiceActionData は select/reroll の出目を deterministic roller で生成する', () => {
    const room = makeRoom();
    const mirror = createRoomMirror(room);
    const rolls = [2, 3, 4, 5, 6, 1, 2, 3, 4, 5];
    const rollDie = () => rolls.shift();
    const selectOne = makeServerDiceActionData(mirror.game, 'selectDice', { useTwo: false, diceCount: 1, d1: 6, tunaDice: [6, 6] }, rollDie);
    assert.deepStrictEqual(selectOne, { useTwo: false, diceCount: 1, d1: 2, d2: 0, tunaDice: [3, 4] });
    const selectTwo = makeServerDiceActionData(mirror.game, 'selectDice', { useTwo: true, diceCount: 2, d1: 6, d2: 6 }, rollDie);
    assert.deepStrictEqual(selectTwo, { useTwo: true, diceCount: 2, d1: 5, d2: 6, tunaDice: [1, 2] });
    const reroll = makeServerDiceActionData(mirror.game, 'rerollDice', {}, rollDie);
    assert.deepStrictEqual(reroll, { forceDice: 3, tunaDice: [4, 5] });
});

runTest('validateSelectDicePayload は型と出目範囲を検証する', () => {
    assert.strictEqual(validateSelectDicePayload({ useTwo: false, diceCount: 1, d1: 3, tunaDice: [2, 3] }), true);
    assert.strictEqual(validateSelectDicePayload({ useTwo: true, diceCount: 2, d1: 4, d2: 5 }), true);
    assert.strictEqual(validateSelectDicePayload({ useTwo: false, d1: 3, d2: 0, tunaDice: [2, 3] }), true);
    assert.strictEqual(validateSelectDicePayload({ useTwo: true, d1: 4, d2: 5 }), true);
    assert.strictEqual(validateSelectDicePayload({ useTwo: 'yes', diceCount: 2, d1: 4, d2: 5 }), false);
    assert.strictEqual(validateSelectDicePayload({ useTwo: false, diceCount: 2, d1: 4, d2: 5 }), false);
    assert.strictEqual(validateSelectDicePayload({ useTwo: true, diceCount: 3, d1: 4, d2: 5 }), false);
    assert.strictEqual(validateSelectDicePayload({ useTwo: true, diceCount: 2, d1: 4, d2: 7 }), false);
    assert.strictEqual(validateSelectDicePayload({ useTwo: false, diceCount: 1, d1: 3, tunaDice: [2] }), false);
});

runTest('validateGameAction は旧クライアントの diceCount なし selectDice を許可する', () => {
    const runtime = loadGameRuntime();
    const room = makeRoom();
    const game = new runtime.GameManager(2);
    const shopStock = {};
    for (const card of runtime.CARDS) {
        shopStock[card.name] = room.gameStartPayload.enabledCards.includes(card.name)
            ? runtime.getInitialCardStock(card, 2)
            : 0;
    }
    game.currentPlayer().landmarks['駅'] = true;
    game.phase = runtime.GAME_PHASES.SELECT_DICE;
    room.stateSnapshot = serializeMirrorState(game, shopStock);
    const result = validateGameAction(room, { playerIndex: 0 }, 'selectDice', { useTwo: true, d1: 3, d2: 4, tunaDice: [1, 1] });
    assert.strictEqual(result.ok, true);
});

runTest('validateRerollDicePayload は不正な出目を拒否する', () => {
    assert.strictEqual(validateRerollDicePayload({ forceDice: 6, tunaDice: [1, 1] }), true);
    assert.strictEqual(validateRerollDicePayload({ forceDice: -1 }), false);
    assert.strictEqual(validateRerollDicePayload({ forceDice: 5, tunaDice: [0] }), false);
    assert.strictEqual(validateRerollDicePayload({ forceDice: 5, tunaDice: [1] }), false);
});

runTest('validateResolveHarborPayload は boolean のみ許可する', () => {
    assert.strictEqual(validateResolveHarborPayload({ useBonus: true }), true);
    assert.strictEqual(validateResolveHarborPayload({ useBonus: false }), true);
    assert.strictEqual(validateResolveHarborPayload({ useBonus: 'true' }), false);
});

runTest('validateResolveITPayload は boolean のみ許可する', () => {
    assert.strictEqual(validateResolveITPayload({ doSave: true }), true);
    assert.strictEqual(validateResolveITPayload({ doSave: false }), true);
    assert.strictEqual(validateResolveITPayload({ doSave: 'true' }), false);
    assert.strictEqual(validateResolveITPayload({}), false);
});

runTest('validateGameAction は pendingIT 中の resolveIT payload を検証する', () => {
    const { GameManager } = makeGame();
    const room = makeRoom();
    const game = new GameManager(2);
    game.phase = 'pending';
    game.pendingIT = true;
    room.stateSnapshot = serializeMirrorState(game, { 麦畑: 6 });

    const allow = validateGameAction(room, { playerIndex: 0 }, 'resolveIT', { doSave: false });
    assert.strictEqual(allow.ok, true);

    const denyMissing = validateGameAction(room, { playerIndex: 0 }, 'resolveIT', {});
    assert.strictEqual(denyMissing.ok, false);

    const denyString = validateGameAction(room, { playerIndex: 0 }, 'resolveIT', { doSave: 'false' });
    assert.strictEqual(denyString.ok, false);
});

runTest('validateGameAction は resolveTV の不正payloadを例外にせず拒否する', () => {
    const { GameManager } = makeGame();
    const room = makeRoom();
    const game = new GameManager(2);
    game.phase = 'pending';
    game.pendingTV = 1;
    room.stateSnapshot = serializeMirrorState(game, { 麦畑: 6 });

    const result = validateGameAction(room, { playerIndex: 0 }, 'resolveTV', null);
    assert.strictEqual(result.ok, false);
});
