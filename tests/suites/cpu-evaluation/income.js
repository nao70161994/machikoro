const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('CPU evaluation は受取カード価値のeffect dispatchと算術順をpureに維持する', () => {
    const effects = { LOAN: 'loan', RENOVATION: 'renovation', BUSINESS: 'business' };
    const calls = [];
    const options = {
        loanValue: () => { calls.push('loan'); return -4; },
        renovationValue: () => { calls.push('renovation'); return 3; },
        specialEffectBaseValues: { business: 3.5 },
        baseValue: () => { calls.push('base'); return 4; },
        softCap: value => { calls.push(['cap', value]); return value - 1; },
        diceFrequency: () => { calls.push('dice'); return 2; },
    };

    assert.strictEqual(CPUEvaluation.receivedCardValue({ effect: 'loan' }, effects, options), -4);
    assert.deepStrictEqual(calls, ['loan']);
    calls.length = 0;
    assert.strictEqual(CPUEvaluation.receivedCardValue({
        effect: 'business', cost: 2,
    }, effects, options), 7.8);
    assert.deepStrictEqual(calls, [['cap', 3.5], 'dice']);
    calls.length = 0;
    assert.strictEqual(CPUEvaluation.receivedCardValue({
        effect: 'normal', cost: 1,
    }, effects, options), 7.4);
    assert.deepStrictEqual(calls, ['base', ['cap', 4], 'dice']);
});

runTest('CPU evaluation は所有カードの休業・色・依存補正を同じ加算順で適用する', () => {
    assert.strictEqual(CPUEvaluation.ownedCardValue(10, { color: 'red' }, {
        dormant: true,
        purpleBonus: 2,
        dependencyValue: 4,
    }), 9);
    assert.strictEqual(CPUEvaluation.ownedCardValue(10, { color: 'purple' }, {
        dormant: false,
        purpleBonus: 2,
        dependencyValue: 4,
    }), 16);
});

runTest('CPU evaluation は進行収入カードの色・休業・特殊effect契約を判定する', () => {
    const effects = {
        LOAN: 'loan',
        RENOVATION: 'renovation',
        ITSTARTUP: 'itstartup',
        PARK: 'park',
        BUSINESS: 'business',
        CLEANING: 'cleaning',
        MOVER: 'mover',
    };
    const dormant = new Set();
    const player = { isDormant: card => dormant.has(card) };
    const blue = { color: 'blue', effect: 'normal' };
    const green = { color: 'green', effect: 'normal' };
    const red = { color: 'red', effect: 'normal' };
    const loan = { color: 'green', effect: effects.LOAN };

    assert.strictEqual(CPUEvaluation.isProgressIncomeCard(blue, player, effects), true);
    assert.strictEqual(CPUEvaluation.isProgressIncomeCard(green, player, effects), true);
    assert.strictEqual(CPUEvaluation.isProgressIncomeCard(red, player, effects), false);
    assert.strictEqual(CPUEvaluation.isProgressIncomeCard(loan, player, effects), false);
    dormant.add(blue);
    assert.strictEqual(CPUEvaluation.isProgressIncomeCard(blue, player, effects), false);
    assert.strictEqual(CPUEvaluation.isProgressIncomeCard(null, player, effects), false);
    assert.strictEqual(CPUEvaluation.isProgressIncomeCard(green, null, effects), false);
});

runTest('CPU evaluation は進行収入を入力順でpureに集計する', () => {
    const cards = [{ id: 'first' }, { id: 'excluded' }, { id: 'last' }];
    const visited = [];
    const valued = [];
    const total = CPUEvaluation.progressIncomeTotal(
        cards,
        card => {
            visited.push(card.id);
            return card.id !== 'excluded';
        },
        card => {
            valued.push(card.id);
            return card.id === 'first' ? 2 : 5;
        }
    );

    assert.strictEqual(total, 7);
    assert.deepStrictEqual(visited, ['first', 'excluded', 'last']);
    assert.deepStrictEqual(valued, ['first', 'last']);
    assert.deepStrictEqual(cards.map(card => card.id), ['first', 'excluded', 'last']);
});

runTest('CPU evaluation は自手番収入を既存順序と休業規則のまま集計する', () => {
    const dormant = { id: 'dormant', diceNums: [6] };
    const active = { id: 'active', diceNums: [6] };
    const loss = { id: 'loss', diceNums: [6] };
    const otherRoll = { id: 'other', diceNums: [5] };
    const visited = [];
    const valueById = { dormant: 20, active: 4, loss: -3, other: 99 };
    const income = CPUEvaluation.ownRollIncome(
        [dormant, active, loss, otherRoll, null],
        6,
        null,
        card => card === dormant,
        card => {
            visited.push(card.id);
            return valueById[card.id];
        }
    );
    assert.strictEqual(income, 4);
    assert.deepStrictEqual(visited, ['active', 'loss']);

    const candidate = { id: 'candidate', diceNums: [6] };
    visited.length = 0;
    valueById.candidate = 7;
    assert.strictEqual(CPUEvaluation.ownRollIncome(
        [dormant, active],
        6,
        candidate,
        () => true,
        card => {
            visited.push(card.id);
            return valueById[card.id];
        }
    ), 7);
    assert.deepStrictEqual(visited, ['candidate']);
    visited.length = 0;
    assert.strictEqual(CPUEvaluation.ownRollIncome(
        [dormant, active], 6, candidate, card => card === dormant,
        card => {
            visited.push(card.id);
            return valueById[card.id];
        }
    ), 11);
    assert.deepStrictEqual(visited, ['active', 'candidate']);
});

runTest('CPU本体の自手番収入wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU } = loadCPURuntime();
    const cpu = new CPU('expert');
    const active = { id: 'active', diceNums: [4] };
    const dormant = { id: 'dormant', diceNums: [4] };
    const player = {
        cards: [active, dormant],
        isDormant: card => card === dormant,
    };
    const game = { players: [player] };
    const calls = [];
    cpu._cardActivationValue = (card, currentGame, owner, roller, dice) => {
        calls.push([card.id, currentGame, owner, roller, dice]);
        return card === active ? 5 : 9;
    };
    assert.strictEqual(cpu._estimateOwnRollIncome(game, player, 4), 5);
    assert.deepStrictEqual(calls.map(call => call[0]), ['active']);
    assert.ok(calls.every(call => call[1] === game && call[2] === player && call[3] === player && call[4] === 4));
    assert.strictEqual(cpu._estimateOwnRollIncome(null, player, 4), 0);
});

runTest('CPU evaluation はカード依存価値をpureに集計する', () => {
    const {
        CPU, GameManager, createCardByName, CARD_CATEGORIES, CARD_EFFECTS, LANDMARK_NAMES,
    } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(3);
    const player = game.currentPlayer();
    player.cards.push(
        createCardByName('牧場'),
        createCardByName('牧場'),
        createCardByName('森林'),
        createCardByName('鉱山'),
        createCardByName('花畑'),
        createCardByName('ブドウ園')
    );
    const value = card => CPUEvaluation.cardDependencyValue(
        card, player, game, CARD_CATEGORIES, CARD_EFFECTS, LANDMARK_NAMES.HARBOR
    );

    assert.strictEqual(value(createCardByName('チーズ工場')), 2.8);
    assert.strictEqual(value(createCardByName('家具工場')), 2.4);
    assert.strictEqual(value(createCardByName('フラワーショップ')), 1.3);
    assert.strictEqual(value(createCardByName('ワイナリー')), 1.2);
    assert.strictEqual(value(createCardByName('マグロ漁船')), 0.6);
    player.landmarks[LANDMARK_NAMES.HARBOR] = true;
    assert.strictEqual(value(createCardByName('マグロ漁船')), 2.2);
    assert.strictEqual(
        cpu._cardDependencyValue(createCardByName('チーズ工場'), player, game),
        value(createCardByName('チーズ工場'))
    );
});

runTest('CPU evaluation は自己収入をカード効果ごとのpure値へ投影する', () => {
    const {
        CPU, GameManager, createCardByName, CARD_CATEGORIES, CARD_EFFECTS, LANDMARK_NAMES,
    } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(3);
    const owner = game.currentPlayer();
    const opponent = game.players[1];
    const other = game.players[2];
    opponent.coins = 12;
    other.coins = 3;
    opponent.cards.push(createCardByName('カフェ'), createCardByName('コンビニ'));
    const evaluate = card => CPUEvaluation.cardSelfIncomeValue(
        card, game, owner, owner,
        CARD_EFFECTS, CARD_CATEGORIES, LANDMARK_NAMES,
        GameManager.calcCardIncome
    );

    assert.strictEqual(CPUEvaluation.cardSelfIncomeValue(
        createCardByName('パン屋'), game, owner, opponent,
        CARD_EFFECTS, CARD_CATEGORIES, LANDMARK_NAMES, GameManager.calcCardIncome
    ), 0);
    assert.strictEqual(evaluate(createCardByName('麦畑')), 1);
    assert.strictEqual(evaluate(createCardByName('カフェ')), 0);
    assert.strictEqual(evaluate(createCardByName('スタジアム')), 4);
    assert.strictEqual(evaluate(createCardByName('テレビ局')), 5);
    assert.strictEqual(evaluate(createCardByName('出版社')), 4);
    assert.strictEqual(evaluate(createCardByName('税務署')), 6);
    owner.itVentureCoins = 2;
    assert.strictEqual(evaluate(createCardByName('ITベンチャー')), 4);
    assert.strictEqual(evaluate(createCardByName('公園')), 0);
    owner.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    assert.strictEqual(evaluate(createCardByName('パン屋')), 2);

    const cards = ['麦畑', 'チーズ工場', 'スタジアム', 'テレビ局', '出版社', '税務署', 'ITベンチャー', '公園', 'パン屋'];
    for (const name of cards) {
        const card = createCardByName(name);
        assert.strictEqual(cpu._cardSelfIncomeValue(card, game, owner, owner, 6), evaluate(card), name);
    }
});

runTest('CPU evaluation はcard activationのeffect dispatchと依存呼出をpureに維持する', () => {
    const effects = {
        HARBOR: 'harbor', TUNA: 'tuna', CORNFIELD: 'cornfield', HARBOR_RED: 'harborRed',
        FRENCHR: 'french', MEMBERBAR: 'member', CHEESE: 'cheese', FURNITURE: 'furniture',
        FLOWER: 'flower', MARKET: 'market', FOODWAREHOUSE: 'food', DRINKFACTORY: 'drink',
        WINERY: 'winery', FEWLANDMARK: 'few', STADIUM: 'stadium', TV: 'tv',
        PUBLISHER: 'publisher', TAXOFFICE: 'tax', LOAN: 'loan', BUSINESS: 'business',
        CLEANING: 'cleaning', MOVER: 'mover', RENOVATION: 'renovation', ITSTARTUP: 'it', PARK: 'park',
    };
    const owner = {
        cards: [], coins: 3, landmarks: { harborName: true, mallName: true },
        isDormant: () => false,
    };
    const roller = { coins: 4, landmarks: {}, builtLandmarkCount: () => 3 };
    const game = { players: [owner, roller] };
    const calls = [];
    const options = {
        effects,
        categories: { RESTAURANT: 'restaurant', SHOP: 'shop' },
        landmarkNames: { HARBOR: 'harborName', SHOPPING_MALL: 'mallName' },
        capValue: value => { calls.push(['cap', value]); return value * 2; },
        calcCardIncome: () => 7,
        estimateTvValue: () => 8,
        estimatePublisherValue: () => 9,
        estimateTaxOfficeValue: () => 10,
        estimateBusinessValue: () => 11,
        estimateCleaningValue: () => 12,
        estimateMoverValue: () => 13,
        estimateRenovationValue: (_game, _owner, ordinal) => 13 + ordinal,
        estimateItStartupValue: () => 15,
        estimateParkValue: () => 16,
    };
    const card = (color, effect, income = 1, category = '') => ({ color, effect, income, category, name: effect });

    assert.strictEqual(CPUEvaluation.cardActivationValue(card('red', 'normal', 2, 'restaurant'), game, owner, roller, 3, options), 6);
    assert.strictEqual(CPUEvaluation.cardActivationValue(card('red', effects.MEMBERBAR, 5), game, owner, roller, 3, options), 8);
    assert.strictEqual(CPUEvaluation.cardActivationValue(card('green', effects.TV), game, owner, owner, 6, options), 16);
    assert.strictEqual(CPUEvaluation.cardActivationValue(card('green', effects.LOAN), game, owner, owner, 5, options), -2);
    const renovation = card('green', effects.RENOVATION);
    owner.cards.push(renovation, renovation);
    assert.strictEqual(CPUEvaluation.cardActivationValue(renovation, game, owner, owner, 6, options), 28);
    const next = card('green', effects.RENOVATION);
    const candidate = card('green', effects.RENOVATION);
    owner.cards = [renovation, next];
    owner.isDormant = item => item === renovation;
    assert.strictEqual(CPUEvaluation.cardActivationValue(next, game, owner, owner, 6, options), 28);
    assert.strictEqual(CPUEvaluation.cardActivationValue(candidate, game, owner, owner, 6, options), 30);
    assert.strictEqual(CPUEvaluation.cardActivationValue(card('blue', effects.CORNFIELD), game, owner, owner, 3, options), 14);
    assert.ok(calls.length >= 5);
});

runTest('CPU evaluation はcard purchase valueのeffect倍率とcallbackをpureに合成する', () => {
    const effects = {
        CHEESE: 'cheese', FURNITURE: 'furniture', FLOWER: 'flower', MARKET: 'market',
        FOODWAREHOUSE: 'food', DRINKFACTORY: 'drink', WINERY: 'winery', FEWLANDMARK: 'few',
        CORNFIELD: 'cornfield', STADIUM: 'stadium', TV: 'tv', PUBLISHER: 'publisher',
        TAXOFFICE: 'tax', HARBOR: 'harbor', HARBOR_RED: 'harborRed', TUNA: 'tuna',
        FRENCHR: 'french', MEMBERBAR: 'member', LOAN: 'loan', ITSTARTUP: 'it',
        RENOVATION: 'renovation', CLEANING: 'cleaning', MOVER: 'mover', BUSINESS: 'business', PARK: 'park',
    };
    const player = {
        coins: 4,
        landmarks: { harborName: false },
        countCard: name => name === 'renovationName' ? 2 : 0,
    };
    const game = { players: [player, {}, {}] };
    const profile = { blueFactor: 2, redFactor: 3, greenFactor: 4, purpleFactor: 5, massAttackFactor: 6 };
    const options = {
        effects,
        landmarkNames: { HARBOR: 'harborName' },
        calcCardIncome: () => 7,
        estimateTvValue: () => 8,
        estimatePublisherValue: () => 9,
        estimateTaxOfficeValue: () => 10,
        estimateConditionalRedValue: () => 11,
        estimateItStartupValue: (_game, _player, assumeInvest) => assumeInvest ? 12 : -1,
        estimateRenovationValue: (_game, _player, ordinal) => 10 + ordinal,
        estimateCleaningValue: () => 14,
        estimateMoverValue: () => 15,
        estimateBusinessValue: () => 16,
        renovationCardName: 'renovationName',
    };
    const value = (effect, color = 'green', income = 2) => CPUEvaluation.cardPurchaseValue(
        { effect, color, income }, game, player, profile, options
    );

    assert.strictEqual(value(effects.CHEESE), 28);
    assert.strictEqual(value(effects.STADIUM), 36);
    assert.strictEqual(value(effects.TV), 40);
    assert.strictEqual(value(effects.HARBOR, 'blue', 5), 4);
    assert.strictEqual(value(effects.LOAN), 14);
    assert.strictEqual(value(effects.ITSTARTUP), 72);
    assert.strictEqual(value(effects.RENOVATION), 52);
    assert.strictEqual(value(effects.BUSINESS), 16);
    game.players.pop();
    assert.strictEqual(value(effects.BUSINESS), 18.4);
    assert.strictEqual(value(effects.PARK), 0);
    assert.strictEqual(value('normal', 'purple', 3), 15);
});
