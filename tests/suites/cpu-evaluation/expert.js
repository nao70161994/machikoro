const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('CPU evaluation はexpertロール収入上限と超過ペナルティをpureに計算する', () => {
    const costs = { station: 4, airport: 30 };
    const landmarkCost = name => costs[name];
    const player = {
        landmarks: { station: false, airport: false },
    };

    assert.strictEqual(
        CPUEvaluation.expertRollIncomeCap(player, Object.keys(costs), landmarkCost),
        30
    );
    assert.strictEqual(
        CPUEvaluation.expertRollCapPenalty([
            { before: 30, after: 32 },
            { before: 29, after: 33 },
            { before: 10, after: 9 },
        ], 30, 'expert'),
        10.2
    );
    assert.strictEqual(
        CPUEvaluation.expertRollCapPenalty([{ before: 30, after: 40 }], 30, 'strong'),
        0
    );
    player.landmarks.station = true;
    player.landmarks.airport = true;
    assert.strictEqual(
        CPUEvaluation.expertRollIncomeCap(player, Object.keys(costs), landmarkCost),
        Infinity
    );
});

runTest('CPU本体のexpertロール上限wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, GameManager, LANDMARK_NAMES, Player } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(2);
    game.enabledLandmarks = new Set([LANDMARK_NAMES.STATION]);
    const player = game.players[0];
    const cap = Player.landmarkCost(LANDMARK_NAMES.STATION);
    const card = { diceNums: [1, 2] };
    const incomeByDice = {
        1: { before: cap, after: cap + 2 },
        2: { before: cap - 1, after: cap + 2 },
    };
    cpu._estimateOwnRollIncome = (currentGame, currentPlayer, dice, candidateCard) => {
        assert.strictEqual(currentGame, game);
        assert.strictEqual(currentPlayer, player);
        return candidateCard ? incomeByDice[dice].after : incomeByDice[dice].before;
    };

    assert.strictEqual(
        cpu._expertRollIncomeCap(player, game),
        CPUEvaluation.expertRollIncomeCap(player, game.enabledLandmarks, Player.landmarkCost)
    );
    assert.strictEqual(
        cpu._scoreExpertRollCapPenalty(card, game, player),
        CPUEvaluation.expertRollCapPenalty(Object.values(incomeByDice), cap, 'expert')
    );
});

runTest('CPU evaluation はlandmark比較中の危険カード減点を維持する', () => {
    const effects = { BUSINESS: 'business', RENOVATION: 'renovation', LOAN: 'loan' };
    assert.strictEqual(
        CPUEvaluation.landmarkCardPenalty(
            true,
            'riskySpecials',
            { type: 'card', card: { effect: effects.RENOVATION } },
            effects,
            () => 4
        ),
        12
    );
    assert.strictEqual(
        CPUEvaluation.landmarkCardPenalty(false, 'riskySpecials', null, effects, () => {
            throw new Error('remaining count must stay lazy');
        }),
        0
    );
});

runTest('CPU evaluation は終盤の基本カード重複減点を維持する', () => {
    const current = {
        landmarks: { mall: false },
        countCard: () => 3,
    };
    assert.strictEqual(
        CPUEvaluation.lateBasicDuplicatePenalty(
            true,
            4,
            current,
            { type: 'card', card: { name: 'コンビニ' } },
            0.2,
            'mall',
            () => 4
        ),
        0.75
    );
    assert.strictEqual(
        CPUEvaluation.lateBasicDuplicatePenalty(
            true,
            3,
            current,
            { type: 'card', card: { name: 'コンビニ' } },
            0.2,
            'mall',
            () => {
                throw new Error('remaining count must stay lazy');
            }
        ),
        0
    );
});

runTest('CPU本体のv2simple penalty wrapperはpure evaluation結果を維持する', () => {
    const { CPU, GameManager, createCardByName } = loadCPURuntime();
    const cpu = new CPU('expert', {
        expertPreset: 'v2simple',
        expertLandmarkCardPenaltyMode: 'riskySpecials',
    });
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.cards.push(createCardByName('コンビニ'), createCardByName('コンビニ'));
    current.landmarks['駅'] = true;
    current.landmarks['港'] = true;
    const option = { type: 'card', card: createCardByName('コンビニ') };
    assert.strictEqual(cpu._expertV2SimpleLateBasicDuplicatePenalty(game, option, 0.2), 0.45);

    const renovation = { type: 'card', card: createCardByName('改装屋') };
    assert.strictEqual(cpu._expertV2SimpleLandmarkCardPenalty(game, renovation, true), 12);
});

runTest('CPU evaluation は4人expert候補の既存補正を数値featureだけで評価する', () => {
    const base = {
        difficulty: 'expert', playerCount: 4, remainingLandmarks: 5,
        lowDice: true, highDice: false, color: 'green', cost: 2,
        name: 'パン屋', category: 'shop', restaurantCategory: 'restaurant',
        flags: { lowDiceEngineBoost: true, redRestaurantSuppression: true, purpleShortlistDelay: true },
    };
    assert.ok(Math.abs(CPUEvaluation.expertCrowdCardCandidateAdjustment(base) - 2.8) < 1e-12);
    assert.strictEqual(CPUEvaluation.expertCrowdCardCandidateAdjustment({
        ...base, lowDice: false, highDice: true, color: 'red', name: '会員制BAR',
        category: 'restaurant',
    }), -4.2);
    assert.strictEqual(CPUEvaluation.expertCrowdCardCandidateAdjustment({
        ...base, name: 'テレビ局', color: 'purple', lowDice: false,
    }), -3.2);
    assert.strictEqual(CPUEvaluation.expertCrowdCardCandidateAdjustment({
        ...base, remainingLandmarks: 4, name: '食品倉庫', lowDice: false,
    }), -6.3);
    assert.strictEqual(CPUEvaluation.expertCrowdCardCandidateAdjustment({
        ...base, difficulty: 'strong', flags: null,
    }), 0);
    assert.strictEqual(CPUEvaluation.expertCrowdCardCandidateAdjustment(null), 0);
});

runTest('CPU本体の4人expert候補wrapperはpure補正とdifficulty短絡を維持する', () => {
    const { CPU, GameManager, createCardByName, CARD_CATEGORIES } = loadCPURuntime();
    const cpu = new CPU('expert', {
        expertBehaviorFlags: {
            crowdLowDiceEngineBoost: true,
            crowdRedRestaurantSuppression: true,
            crowdPurpleShortlistDelay: true,
        },
    });
    const game = new GameManager(4);
    const player = game.currentPlayer();
    const card = createCardByName('パン屋');
    cpu._baseCardEfficiency = () => 10;
    cpu._scoreExpertRollCapPenalty = () => 1;
    const remainingLandmarks = [...game.enabledLandmarks].filter(name => !player.landmarks[name]).length;
    const expected = 9 + CPUEvaluation.expertCrowdCardCandidateAdjustment({
        difficulty: 'expert',
        playerCount: 4,
        remainingLandmarks,
        lowDice: true,
        highDice: false,
        color: card.color,
        cost: card.cost,
        name: card.name,
        category: card.category,
        restaurantCategory: CARD_CATEGORIES.RESTAURANT,
        flags: {
            lowDiceEngineBoost: true,
            redRestaurantSuppression: true,
            purpleShortlistDelay: true,
        },
    });
    assert.strictEqual(cpu._scoreExpertCardCandidate(card, game, player), expected);

    const normal = new CPU('normal');
    normal._baseCardEfficiency = () => 7;
    normal._scoreExpertRollCapPenalty = () => 2;
    normal._expertFlagEnabled = () => { throw new Error('difficulty gate must stay lazy'); };
    assert.strictEqual(normal._scoreExpertCardCandidate(card, game, player), 5);
});

runTest('CPU evaluation はexpert収入capの全modeを同じ算術でpureに評価する', () => {
    const facts = { remainingLandmarkCosts: [4, 10, 16], coins: 7 };
    const expected = {
        hard30: 30,
        hard40: 40,
        hard50: 50,
        soft30: 45,
        soft40: 50,
        soft50: 55,
        landmarkTotalHard: 30,
        landmarkTotalSoft25: 37.5,
        landmarkTotalSoft50: 45,
        landmarkNeedHard: 23,
        landmarkNeedSoft25: 32.25,
        landmarkNeedSoft50: 41.5,
        landmarkMaxHard: 16,
        landmarkMaxSoft25: 27,
        landmarkMaxSoft50: 38,
        landmarkMaxNeedHard: 9,
        landmarkMaxNeedSoft25: 21.75,
        landmarkMaxNeedSoft50: 34.5,
        none: 60,
        unknown: 60,
    };
    for (const [mode, result] of Object.entries(expected)) {
        assert.strictEqual(CPUEvaluation.expertPositiveIncomeCap(60, mode, facts), result, mode);
    }
    assert.deepStrictEqual(facts.remainingLandmarkCosts, [4, 10, 16]);
});

runTest('CPU evaluation のexpert収入capはmodeごとに必要なfactだけを読む', () => {
    const calls = [];
    const facts = {
        remainingLandmarkCosts() { calls.push('costs'); return [4, 10]; },
        coins() { calls.push('coins'); return 3; },
    };
    assert.strictEqual(CPUEvaluation.expertPositiveIncomeCap(80, 'hard30', facts), 30);
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(CPUEvaluation.expertPositiveIncomeCap(80, 'landmarkTotalHard', facts), 14);
    assert.deepStrictEqual(calls, ['costs']);
    calls.length = 0;
    assert.strictEqual(CPUEvaluation.expertPositiveIncomeCap(80, 'landmarkMaxNeedHard', facts), 7);
    assert.deepStrictEqual(calls, ['costs', 'coins']);
});

runTest('CPU wrapperはv2simple時だけexpert収入capへlandmark factを渡す', () => {
    const { CPU, Player } = loadCPURuntime();
    const player = new Player('CPU');
    player.coins = 7;
    player.landmarks['駅'] = true;
    const game = { enabledLandmarks: new Set(['駅', 'ショッピングモール']), players: [player] };
    const cpu = new CPU('expert', { expertPreset: 'v2simple' });
    cpu.expertIncomeCapMode = 'landmarkNeedHard';
    assert.strictEqual(cpu._expertV2CappedPositiveIncome(game, player, 99), 3);

    const normal = new CPU('normal');
    assert.strictEqual(normal._expertV2CappedPositiveIncome(null, null, 99), 99);
});

runTest('CPU evaluation はexpert card penalty表の既存分岐と値をpureに固定する', () => {
    const score = (cardName, copies, remainingLandmarks, playerCount = 4, built = 1) =>
        CPUEvaluation.expertCardPenalty({
            cardName, copies, remainingLandmarks, playerCount, builtLandmarkCount: built,
        });
    assert.strictEqual(score('スタジアム', 2, 5), 15);
    assert.strictEqual(score('公園', 2, 5), 12);
    assert.strictEqual(score('改装屋', 1, 2, 2, 0), 23);
    assert.strictEqual(score('改装屋', 2, 2, 2, 1), 34);
    assert.strictEqual(score('貸金業', 2, 3), 20);
    assert.strictEqual(score('貸金業', 3, 5), 17);
    assert.strictEqual(score('食品倉庫', 2, 4), 16);
    assert.strictEqual(score('ピザ屋', 2, 4), 12);
    assert.strictEqual(score('ブドウ園', 2, 4), 10);
    assert.strictEqual(score('寿司屋', 2, 4), 10);
    assert.strictEqual(score('雑貨屋', 3, 2), 14);
    assert.strictEqual(score('雑貨屋', 2, 2), 0);
    assert.strictEqual(score('麦畑', 5, 1), 0);
});

runTest('CPU evaluation のexpert card penaltyは改装屋以外でlandmark countを読まない', () => {
    let reads = 0;
    const facts = {
        cardName: 'スタジアム',
        copies: 1,
        remainingLandmarks: 5,
        playerCount: 4,
        builtLandmarkCount() { reads++; return 0; },
    };
    assert.strictEqual(CPUEvaluation.expertCardPenalty(facts), 12);
    assert.strictEqual(reads, 0);
    assert.strictEqual(CPUEvaluation.expertCardPenalty({ ...facts, cardName: '改装屋' }), 23);
    assert.strictEqual(reads, 1);
});

runTest('CPU evaluation はexpert 4人戦のnormal寄せ条件をpureに固定する', () => {
    const current = { id: 'current' };
    const evaluate = (overrides = {}) => CPUEvaluation.expertCrowdNormalPlan({
        difficulty: 'expert',
        playerCount: 4,
        currentPlayer: current,
        remainingLandmarkCount: () => 2,
        stableIncome: () => 12,
        ...overrides,
    });
    assert.strictEqual(evaluate(), true);
    assert.strictEqual(evaluate({ remainingLandmarkCount: () => 1 }), false);
    assert.strictEqual(evaluate({ remainingLandmarkCount: () => 1, stableIncome: () => 9 }), true);
    assert.strictEqual(evaluate({ difficulty: 'strong' }), false);
    assert.strictEqual(evaluate({ playerCount: 3 }), false);
    assert.strictEqual(evaluate({ currentPlayer: null }), false);
});

runTest('CPU evaluation のexpert normal寄せ判定は既存fact順と短絡を維持する', () => {
    const trace = [];
    const result = CPUEvaluation.expertCrowdNormalPlan({
        difficulty: 'expert',
        playerCount() { trace.push('count'); return 4; },
        currentPlayer() { trace.push('current'); return { id: 1 }; },
        remainingLandmarkCount(current) { trace.push(['remaining', current.id]); return 3; },
        stableIncome(current) { trace.push(['income', current.id]); return 20; },
    });
    assert.strictEqual(result, true);
    assert.deepStrictEqual(trace, ['count', 'current', ['remaining', 1], ['income', 1]]);

    trace.length = 0;
    assert.strictEqual(CPUEvaluation.expertCrowdNormalPlan({
        difficulty: 'normal',
        playerCount() { throw new Error('must stay lazy'); },
    }), false);
    assert.deepStrictEqual(trace, []);
});

runTest('CPU evaluation はexpert自己レース優先時の妨害倍率表をpureに固定する', () => {
    const evaluate = (overrides = {}) => CPUEvaluation.expertDisruptionScale({
        gameAvailable: true,
        difficulty: 'expert',
        selfRacePriority: true,
        focusIndex: null,
        currentPlayerIndex: 2,
        myDistance: () => 5,
        bestOpponentDistance: () => 6,
        remainingLandmarkCount: () => 2,
        ...overrides,
    });
    assert.strictEqual(evaluate(), 0.3);
    assert.strictEqual(evaluate({ remainingLandmarkCount: () => 3 }), 0.5);
    assert.strictEqual(evaluate({ myDistance: () => 5.75 }), 0.5);
    assert.strictEqual(evaluate({ myDistance: () => 5.75, remainingLandmarkCount: () => 3 }), 0.75);
    assert.strictEqual(evaluate({ myDistance: () => 7 }), 1);
    assert.strictEqual(evaluate({ difficulty: 'strong' }), 1);
    assert.strictEqual(evaluate({ selfRacePriority: false }), 1);
    assert.strictEqual(evaluate({ gameAvailable: false }), 1);
});

runTest('CPU evaluation の妨害倍率はplayer選択と既存fact短絡順を維持する', () => {
    const trace = [];
    const result = CPUEvaluation.expertDisruptionScale({
        gameAvailable: true,
        difficulty: 'expert',
        selfRacePriority() { trace.push('flag'); return true; },
        focusIndex: 3,
        currentPlayerIndex: 1,
        myDistance(index) { trace.push(['mine', index]); return 8; },
        bestOpponentDistance(index) { trace.push(['opponent', index]); return 7; },
        remainingLandmarkCount() { throw new Error('remaining must stay lazy'); },
    });
    assert.strictEqual(result, 1);
    assert.deepStrictEqual(trace, ['flag', ['mine', 3], ['opponent', 3]]);

    assert.strictEqual(CPUEvaluation.expertDisruptionScale({
        gameAvailable: false,
        difficulty: 'expert',
        selfRacePriority() { throw new Error('flag must stay lazy'); },
    }), 1);
});
