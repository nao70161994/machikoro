const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('CPU evaluation は購入候補をscore降順かつ同点入力順でpureに並べる', () => {
    const cards = [{ id: 'first' }, { id: 'best' }, { id: 'tie' }];
    const values = { first: 4, best: 9, tie: 4 };
    const visited = [];
    const ranked = CPUEvaluation.rankCards(cards, card => {
        visited.push(card.id);
        return values[card.id];
    });
    assert.deepStrictEqual(visited, ['first', 'best', 'tie']);
    assert.deepStrictEqual(ranked.map(entry => [entry.card.id, entry.score]), [
        ['best', 9],
        ['first', 4],
        ['tie', 4],
    ]);
    assert.deepStrictEqual(cards.map(card => card.id), ['first', 'best', 'tie']);
    assert.ok(ranked[0].card === cards[1]);
});

runTest('CPU evaluation は購入scoreを既存順で合成しdifficulty外factをlazyに保つ', () => {
    const calls = [];
    const value = (name, amount) => () => { calls.push(name); return amount; };
    const score = CPUEvaluation.affordablePurchaseScore({
        difficulty: 'strong',
        cost: 4,
        cardValue: value('card', 8),
        tempoBonus: value('tempo', 2),
        diceFrequency: value('dice', 3),
        synergyBonus: value('synergy', 1),
        spamPenalty: value('spam', 2),
        balancePenalty: value('balance', 3),
        conditionalAdjustment: value('conditional', 4),
        renovation: true,
        renovationOwned: value('owned', 1),
        duplicateRenovationPenalty: owned => { calls.push(['duplicate', owned]); return 5; },
        rolePressure: value('role', 6),
        safetyAdjustment: value('safety', 100),
        crowd: true,
        crowdScore: current => { calls.push(['crowd', current]); return current + 7; },
    });
    assert.strictEqual(score, 35.2);
    assert.deepStrictEqual(calls, [
        'card', 'tempo', 'dice', 'synergy', 'spam', 'balance', 'conditional',
        'owned', ['duplicate', 1], 'role', ['crowd', 28.2],
    ]);

    calls.length = 0;
    assert.strictEqual(CPUEvaluation.affordablePurchaseScore({
        difficulty: 'normal',
        cost: 2,
        cardValue: value('card', 6),
        tempoBonus: value('tempo', 0),
        diceFrequency: value('dice', 2),
        synergyBonus: value('synergy', 1),
        spamPenalty: value('spam', 2),
        balancePenalty: value('balance', 1),
        conditionalAdjustment: value('conditional', 100),
        renovation: true,
        renovationOwned: value('owned', 2),
        duplicateRenovationPenalty: () => { calls.push('duplicate'); return 100; },
        rolePressure: value('role', 100),
        safetyAdjustment: value('safety', 3),
        crowd: value('crowd-fact', true),
        crowdScore: () => { calls.push('crowd'); return 100; },
    }), 7);
    assert.deepStrictEqual(calls, ['card', 'tempo', 'dice', 'synergy', 'spam', 'balance', 'safety']);
});

runTest('CPU本体の購入score wrapperはpure evaluationと既存callback順を維持する', () => {
    const { CPU } = loadCPURuntime();
    const cpu = new CPU('strong');
    const calls = [];
    const card = { cost: 4, effect: 'renovation' };
    const player = { countCard: () => { calls.push('owned'); return 1; } };
    const game = { players: [{}, {}, {}, {}] };
    cpu.evalCard = () => { calls.push('card'); return 8; };
    cpu._strongTempoValueBonus = () => { calls.push('tempo'); return 2; };
    cpu._cardDiceFreq = () => { calls.push('dice'); return 3; };
    cpu._landmarkCardSynergyBonus = () => { calls.push('synergy'); return 1; };
    cpu._cardSpamPenalty = () => { calls.push('spam'); return 2; };
    cpu._economyBalancePenalty = () => { calls.push('balance'); return 3; };
    cpu._strongConditionalCardAdjustment = () => { calls.push('conditional'); return 4; };
    cpu._duplicateRenovationPenalty = () => { calls.push('duplicate'); return 5; };
    cpu._strongRolePressure = () => { calls.push('role'); return 6; };
    cpu._strongCrowdPurchaseScore = score => { calls.push(['crowd', score]); return score + 7; };
    assert.strictEqual(cpu._scoreAffordablePurchase(card, game, player, {
        intensity: 1.4,
        difficulty: 'strong',
    }), 35.2);
    assert.deepStrictEqual(calls, [
        'card', 'tempo', 'dice', 'synergy', 'spam', 'balance', 'conditional',
        'owned', 'duplicate', 'role', ['crowd', 28.2],
    ]);
});

runTest('CPU本体の購入候補ranking wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU } = loadCPURuntime();
    const cpu = new CPU('strong');
    const cards = [{ id: 'low' }, { id: 'high' }];
    const game = { marker: 'game' };
    const player = { marker: 'player' };
    const baseCalls = [];
    cpu._baseCardEfficiency = (card, currentGame, currentPlayer) => {
        baseCalls.push([card.id, currentGame, currentPlayer]);
        return card.id === 'high' ? 8 : 2;
    };
    assert.deepStrictEqual(cpu.sortAffordable(cards, game, player).map(entry => entry.card.id), ['high', 'low']);
    assert.ok(baseCalls.every(call => call[1] === game && call[2] === player));

    const purchaseCalls = [];
    cpu._scoreAffordablePurchase = (card, currentGame, currentPlayer, options) => {
        purchaseCalls.push([card.id, currentGame, currentPlayer, options]);
        return card.id === 'high' ? 6 : 1;
    };
    assert.deepStrictEqual(
        cpu._sortAffordableForDifficulty(cards, game, player, 'strong').map(entry => entry.card.id),
        ['high', 'low']
    );
    assert.deepStrictEqual(purchaseCalls.map(call => [
        call[3].intensity,
        call[3].difficulty,
    ]), [
        [1.4, 'strong'],
        [1.4, 'strong'],
    ]);
});

runTest('CPU evaluation はbuild option同一性をtypeと安定名で判定する', () => {
    assert.strictEqual(
        CPUEvaluation.sameBuildOption(
            { type: 'landmark', name: 'station' },
            { type: 'landmark', name: 'station' }
        ),
        true
    );
    assert.strictEqual(
        CPUEvaluation.sameBuildOption(
            { type: 'card', card: { name: 'ranch' } },
            { type: 'card', card: { name: 'ranch' } }
        ),
        true
    );
    assert.strictEqual(CPUEvaluation.sameBuildOption({ type: 'skip' }, { type: 'skip' }), undefined);
});

runTest('CPU evaluation はcombo payoff候補と限界収入を注入定数で算出する', () => {
    const categories = { LIVESTOCK: 'livestock', FARM: 'farm', RESTAURANT: 'restaurant' };
    const effects = {
        CHEESE: 'cheese',
        FURNITURE: 'furniture',
        MARKET: 'market',
        FLOWER: 'flower',
        WINERY: 'winery',
        FOODWAREHOUSE: 'food',
        DRINKFACTORY: 'drink',
    };
    const ranch = { name: '牧場', category: categories.LIVESTOCK };
    assert.deepStrictEqual(
        CPUEvaluation.futurePayoffCardNames(ranch, 'unlock', categories),
        ['チーズ工場']
    );
    assert.strictEqual(
        CPUEvaluation.marginalComboIncome(ranch, { effect: effects.CHEESE, income: 3 }, categories, effects),
        3
    );
    assert.strictEqual(
        CPUEvaluation.marginalComboIncome(ranch, { effect: effects.MARKET, income: 2 }, categories, effects),
        0
    );
    const cafe = { name: 'カフェ', category: categories.RESTAURANT, color: 'red' };
    const bakery = { name: 'パン屋', category: categories.RESTAURANT, color: 'green' };
    assert.deepStrictEqual(
        CPUEvaluation.futurePayoffCardNames(cafe, 'unlock', categories),
        ['食品倉庫', 'ドリンク工場']
    );
    assert.deepStrictEqual(CPUEvaluation.futurePayoffCardNames(bakery, 'unlock', categories), []);
    assert.strictEqual(
        CPUEvaluation.marginalComboIncome(cafe, { effect: effects.FOODWAREHOUSE, income: 2 }, categories, effects),
        2
    );
    assert.strictEqual(
        CPUEvaluation.marginalComboIncome(bakery, { effect: effects.DRINKFACTORY, income: 1 }, categories, effects),
        0
    );
});

runTest('CPU本体のcombo scoring wrapperはpure evaluationへ完全委譲する', () => {
    const { CPU, CARD_CATEGORIES, CARD_EFFECTS, createCardByName } = loadCPURuntime();
    const cpu = new CPU('expert', { expertPreset: 'v2simple' });
    const ranch = createCardByName('牧場');
    const cheese = createCardByName('チーズ工場');
    assert.deepStrictEqual(
        Array.from(cpu._expertV2SimpleFuturePayoffCards(ranch, 'unlock')),
        CPUEvaluation.futurePayoffCardNames(ranch, 'unlock', CARD_CATEGORIES)
    );
    assert.strictEqual(
        cpu._expertV2SimpleMarginalComboIncome(ranch, cheese),
        CPUEvaluation.marginalComboIncome(ranch, cheese, CARD_CATEGORIES, CARD_EFFECTS)
    );
});

runTest('CPU evaluation は重複購入と経済バランスの既存減点を維持する', () => {
    assert.strictEqual(CPUEvaluation.cardSpamPenalty({ color: 'red' }, 2, 1), 2);
    assert.strictEqual(CPUEvaluation.cardSpamPenalty({ color: 'purple' }, 2, 1), 3.5);
    assert.strictEqual(CPUEvaluation.cardSpamPenalty({ color: 'blue' }, 0, 2), 0);

    const cards = [
        { color: 'green' },
        { color: 'red' },
        { color: 'red' },
        { color: 'red' },
    ];
    assert.strictEqual(CPUEvaluation.economyBalancePenalty({ color: 'red' }, cards, 1, 0.75), 2.825);
    assert.strictEqual(CPUEvaluation.economyBalancePenalty({ color: 'green' }, cards, 1, 1), -0.4);
    assert.strictEqual(CPUEvaluation.economyBalancePenalty({ color: 'blue' }, cards, 1, 1), -0.25);
});

runTest('CPU本体の重複購入と経済バランスwrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, GameManager, createCardByName } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(4);
    const player = game.currentPlayer();
    const card = createCardByName('寿司屋');
    player.cards.push(card, createCardByName('寿司屋'));

    assert.strictEqual(
        cpu._cardSpamPenalty(card, player, 0.8),
        CPUEvaluation.cardSpamPenalty(card, player.countCard(card.name), 0.8)
    );
    assert.strictEqual(
        cpu._economyBalancePenalty(card, game, player, 0.8),
        CPUEvaluation.economyBalancePenalty(
            card,
            player.cards,
            0.8,
            cpu._playerCountProfile(game).redFactor
        )
    );
});

runTest('CPU evaluation はnormal安全補正を数値featureだけで評価する', () => {
    const effects = { LOAN: 'loan', RENOVATION: 'renovation' };
    const base = {
        effect: '', color: 'blue', cost: 2, coins: 3,
        builtLandmarkCount: 1, stableIncome: 4, redCardCount: 0,
    };
    assert.strictEqual(CPUEvaluation.normalSafetyAdjustment(base, effects), 0.35);
    assert.strictEqual(CPUEvaluation.normalSafetyAdjustment({
        ...base, effect: effects.LOAN, color: 'red', coins: 8, redCardCount: 2,
    }, effects), -2.2);
    assert.ok(Math.abs(CPUEvaluation.normalSafetyAdjustment({
        ...base, effect: effects.RENOVATION, color: 'purple', cost: 6,
        builtLandmarkCount: 0, stableIncome: 5,
    }, effects) + 2.9) < 1e-12);
    assert.strictEqual(CPUEvaluation.normalSafetyAdjustment(null, effects), 0);
});

runTest('CPU本体のnormal安全補正wrapperはpure evaluationへ完全委譲する', () => {
    const { CPU, GameManager, createCardByName, CARD_EFFECTS } = loadCPURuntime();
    const cpu = new CPU('normal');
    const game = new GameManager(3);
    const current = game.currentPlayer();
    const card = createCardByName('貸金業');
    current.coins = 9;
    current.cards.push(
        { name: 'red-a', color: 'red' },
        { name: 'red-b', color: 'red' }
    );
    cpu._estimateStableIncome = () => 4;
    assert.strictEqual(cpu._normalSafetyAdjustment(card, game, current),
        CPUEvaluation.normalSafetyAdjustment({
            effect: card.effect,
            color: card.color,
            cost: card.cost,
            coins: current.coins,
            builtLandmarkCount: current.builtLandmarkCount(),
            stableIncome: 4,
            redCardCount: 2,
        }, CARD_EFFECTS));
});

runTest('CPU evaluation は重複改装リスクを数値featureだけで評価する', () => {
    assert.strictEqual(CPUEvaluation.duplicateRenovationPenalty(null), 0);
    assert.strictEqual(CPUEvaluation.duplicateRenovationPenalty({
        extraCopies: 0, difficulty: 'expert', includeBoardRisk: true,
        exposedValue: 100, premiumExposure: 4,
    }), 0);
    assert.strictEqual(CPUEvaluation.duplicateRenovationPenalty({
        extraCopies: 2, difficulty: 'normal', includeBoardRisk: false,
        exposedValue: 100, premiumExposure: 4,
    }), 8);
    assert.strictEqual(CPUEvaluation.duplicateRenovationPenalty({
        extraCopies: 2, difficulty: 'strong', includeBoardRisk: true,
        exposedValue: 17, premiumExposure: 2,
    }), 36.65);
    assert.ok(Math.abs(CPUEvaluation.duplicateRenovationPenalty({
        extraCopies: 2, difficulty: 'expert', includeBoardRisk: true,
        exposedValue: 17, premiumExposure: 2,
    }) - 69.3) < 1e-12);
});

runTest('CPU本体の重複改装risk wrapperは短絡順と既存評価値を維持する', () => {
    const { CPU, GameManager, createCardByName, LANDMARK_NAMES } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(3);
    const player = game.currentPlayer();
    player.cards.push(createCardByName('改装屋'), createCardByName('改装屋'), createCardByName('改装屋'));
    player.landmarks[LANDMARK_NAMES.STATION] = true;
    player.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    player.landmarks[LANDMARK_NAMES.HARBOR] = true;
    const values = {
        [LANDMARK_NAMES.STATION]: 4,
        [LANDMARK_NAMES.SHOPPING_MALL]: 10,
        [LANDMARK_NAMES.HARBOR]: 7,
    };
    const calls = [];
    cpu._builtLandmarkValue = name => {
        calls.push(name);
        return values[name] || 0;
    };

    assert.ok(Math.abs(cpu._duplicateRenovationPenalty(player, 'expert', game) - 69.3) < 1e-12);
    assert.deepStrictEqual(calls, [
        LANDMARK_NAMES.STATION,
        LANDMARK_NAMES.SHOPPING_MALL,
        LANDMARK_NAMES.HARBOR,
    ]);

    calls.length = 0;
    player.cards = player.cards.filter(card => card.name !== '改装屋');
    assert.strictEqual(cpu._duplicateRenovationPenalty(player, 'expert', game), 0);
    assert.deepStrictEqual(calls, []);
});

runTest('CPU evaluationは購入計画でカード・ランドマーク・0の最大値をpureに選ぶ', () => {
    assert.strictEqual(CPUEvaluation.purchasePlanValue({
        bestCardScore: 8,
        bestLandmark: { urgency: 2, cost: 10 },
        coins: 15,
    }), 8);
    assert.strictEqual(CPUEvaluation.purchasePlanValue({
        bestCardScore: 4,
        bestLandmark: { urgency: 3, cost: 10 },
        coins: 15,
    }), 7.6);
    assert.strictEqual(CPUEvaluation.purchasePlanValue({
        bestCardScore: -Infinity,
        bestLandmark: null,
        coins: 2,
    }), 0);
});

runTest('CPU evaluationの購入計画はランドマーク不足coinを負値にしない', () => {
    assert.strictEqual(CPUEvaluation.purchasePlanValue({
        bestCardScore: 0,
        bestLandmark: { urgency: 2, cost: 10 },
        coins: 3,
    }), 4.8);
});
