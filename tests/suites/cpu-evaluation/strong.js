const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('CPU evaluation はstrong soft capの既存区分を維持する', () => {
    assert.strictEqual(CPUEvaluation.strongSoftCapValue(12, 'strong'), 12);
    assert.strictEqual(CPUEvaluation.strongSoftCapValue(20, 'strong'), 16);
    assert.strictEqual(CPUEvaluation.strongSoftCapValue(30, 'strong'), 19);
    assert.strictEqual(CPUEvaluation.strongSoftCapValue(34, 'strong'), 21);
    assert.strictEqual(CPUEvaluation.strongSoftCapValue(-34, 'strong'), -21);
    assert.strictEqual(CPUEvaluation.strongSoftCapValue(34, 'expert'), 34);
});

runTest('CPU evaluation はstrong色役割補正を数値featureだけで評価する', () => {
    const base = {
        color: 'blue', blueCardCount: 0, greenCardCount: 2,
        redCardCount: 0, purpleCardCount: 0, opponentHasEightCoins: false,
        isEndgameMode: false, playerCount: 4, purpleAdjustment: 0.25,
    };
    assert.strictEqual(CPUEvaluation.strongRolePressure(base), 1.65);
    assert.ok(Math.abs(CPUEvaluation.strongRolePressure({
        ...base, color: 'green', greenCardCount: 1, isEndgameMode: true,
        purpleAdjustment: -0.2,
    }) - 2.2) < 1e-12);
    assert.ok(Math.abs(CPUEvaluation.strongRolePressure({
        ...base, color: 'red', opponentHasEightCoins: true, purpleAdjustment: 0.3,
    }) + 1.3) < 1e-12);
    assert.strictEqual(CPUEvaluation.strongRolePressure({
        ...base, color: 'purple', purpleCardCount: 1, purpleAdjustment: 0.4,
    }), -2.8000000000000003);
    assert.strictEqual(CPUEvaluation.strongRolePressure(null), 0);
});

runTest('CPU本体のstrong色役割補正wrapperは短絡順を保ってpure evaluationへ委譲する', () => {
    const { CPU, GameManager, createCardByName } = loadCPURuntime();
    const cpu = new CPU('strong');
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const card = createCardByName('パン屋');
    current.cards.push({ name: 'blue-a', color: 'blue' });
    let endgameCalls = 0;
    cpu._isEndgameMode = () => { endgameCalls += 1; return true; };
    cpu._strongPurpleAdjustment = () => 0.6;
    const expected = CPUEvaluation.strongRolePressure({
        color: card.color,
        blueCardCount: 1,
        greenCardCount: 1,
        redCardCount: 0,
        purpleCardCount: 0,
        opponentHasEightCoins: false,
        isEndgameMode: true,
        playerCount: 4,
        purpleAdjustment: 0.6,
    });
    assert.strictEqual(cpu._strongRolePressure(card, game, current), expected);
    assert.strictEqual(endgameCalls, 1);

    const redCard = { color: 'red' };
    cpu._strongRolePressure(redCard, game, current);
    assert.strictEqual(endgameCalls, 1);
});

runTest('CPU evaluation はstrong条件付き赤カード圧力を数値featureだけで評価する', () => {
    const effects = { FRENCHR: 'french', MEMBERBAR: 'member' };

    assert.strictEqual(
        CPUEvaluation.strongConditionalCardAdjustment(
            effects.FRENCHR, [1, 2, 3], 'strong', effects
        ),
        3.2
    );
    assert.strictEqual(
        CPUEvaluation.strongConditionalCardAdjustment(
            effects.MEMBERBAR, [1, 2], 'strong', effects
        ),
        -1.2
    );
    assert.strictEqual(
        CPUEvaluation.strongConditionalCardAdjustment(
            effects.MEMBERBAR, [0, 1], 'strong', effects
        ),
        -3.6
    );
    assert.strictEqual(
        CPUEvaluation.strongConditionalCardAdjustment(
            effects.FRENCHR, [2], 'expert', effects
        ),
        0
    );
    assert.ok(Math.abs(
        CPUEvaluation.strongLandmarkThresholdPenalty({
            difficulty: 'strong',
            hasName: true,
            nextBuiltCount: 2,
            progressCardCount: 2,
            opponentConditionalCards: [{ french: 2, memberBar: 1 }],
            remainingLandmarkCount: 2,
        }) - 3.36
    ) < 1e-12);
    assert.strictEqual(
        CPUEvaluation.strongLandmarkThresholdPenalty({
            difficulty: 'strong',
            hasName: true,
            nextBuiltCount: 3,
            progressCardCount: 0,
            opponentConditionalCards: [{ french: 1, memberBar: 2 }],
            remainingLandmarkCount: 3,
        }),
        6.6
    );
});

runTest('CPU evaluation はstrong多人数戦の攻撃希釈と妨害解禁をpureに判定する', () => {
    assert.strictEqual(CPUEvaluation.strongCrowdAttackScale(1 / 3, true), (1 / 3) * 0.45);
    assert.strictEqual(CPUEvaluation.strongCrowdAttackScale(1 / 3, false), 1 / 3);
    assert.strictEqual(CPUEvaluation.strongCrowdDisruptionReady(9, 2), false);
    assert.strictEqual(CPUEvaluation.strongCrowdDisruptionReady(10, 2), true);
    assert.strictEqual(CPUEvaluation.strongCrowdDisruptionReady(4, 3), true);
});

runTest('CPU本体のstrong多人数戦policy wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, GameManager } = loadCPURuntime();
    const cpu = new CPU('strong');
    const game = new GameManager(4);
    const player = game.currentPlayer();
    const opponentScale = cpu._opponentDilutionFactor(game);
    const stableIncome = cpu._estimateStableIncome(game, player);
    const builtCount = player.builtLandmarkCount();

    assert.strictEqual(
        cpu._strongCrowdAttackScale(game),
        CPUEvaluation.strongCrowdAttackScale(opponentScale, true)
    );
    assert.strictEqual(
        cpu._strongCrowdDisruptionReady(game, player),
        CPUEvaluation.strongCrowdDisruptionReady(stableIncome, builtCount)
    );
    assert.strictEqual(cpu._strongCrowdDisruptionReady(game, null), true);
});

runTest('CPU evaluation はstrong紫カード補正と購入準備をpureに判定する', () => {
    assert.strictEqual(CPUEvaluation.strongPurpleAdjustment({
        stadium: true, tv: false, business: false, renovation: false,
        itStartup: false, loan: false, crowd: true, stableIncome: 0,
    }), 3.4);
    assert.strictEqual(CPUEvaluation.strongPurpleAdjustment({
        stadium: false, tv: true, business: false, renovation: false,
        itStartup: false, loan: false, crowd: false, stableIncome: 0,
    }), 1.6);
    assert.strictEqual(CPUEvaluation.strongPurpleAdjustment({
        stadium: false, tv: false, business: false, renovation: true,
        itStartup: true, loan: true, crowd: true, stableIncome: 6,
    }), -5.8);
    assert.strictEqual(CPUEvaluation.strongPremiumPurpleReady(10, 2, 4), true);
    assert.strictEqual(CPUEvaluation.strongPremiumPurpleReady(5, 3, 4), true);
    assert.strictEqual(CPUEvaluation.strongPremiumPurpleReady(5, 1, 2), true);
    assert.strictEqual(CPUEvaluation.strongPremiumPurpleReady(9, 2, 3), false);
});

runTest('CPU evaluation はstrong多人数購入補正を同じ加算順でpureに適用する', () => {
    const base = {
        blue: false, green: false, red: false, purple: false,
        premiumPurple: false, premiumPurpleReady: true,
        stableIncome: 10, remainingLandmarkCount: 2, oneDieOpponentCount: 0,
        lowDice: false, highDice: false, itStartup: false, cost: 4,
        hasStation: true, hasMall: true, convenienceStore: false, bakery: false,
    };
    assert.strictEqual(CPUEvaluation.strongCrowdPurchaseScore(10, {
        ...base, green: true, stableIncome: 7, oneDieOpponentCount: 2,
        lowDice: true, cost: 3, hasStation: false,
    }), 15.299999999999999);
    assert.strictEqual(CPUEvaluation.strongCrowdPurchaseScore(10, {
        ...base, red: true, stableIncome: 9, oneDieOpponentCount: 2, highDice: true,
    }), 4.700000000000001);
    assert.strictEqual(CPUEvaluation.strongCrowdPurchaseScore(10, {
        ...base, purple: true, stableIncome: 9, remainingLandmarkCount: 3,
        oneDieOpponentCount: 2, highDice: true, itStartup: true,
    }), 2.2000000000000006);
    assert.strictEqual(CPUEvaluation.strongCrowdPurchaseScore(10, {
        ...base, purple: true, premiumPurple: true, premiumPurpleReady: false,
    }), 6.8);
    assert.strictEqual(CPUEvaluation.strongCrowdPurchaseScore(10, {
        ...base, blue: true, lowDice: true, cost: 2,
    }), 12.200000000000001);
    assert.strictEqual(CPUEvaluation.strongCrowdPurchaseScore(10, {
        ...base, convenienceStore: true, bakery: true, hasStation: false, hasMall: false,
    }), 11.1);
    assert.strictEqual(CPUEvaluation.strongCrowdPurchaseScore(10, null), 10);
});

runTest('CPU本体のstrong多人数購入wrapperはfeature adapterからpure policyへ委譲する', () => {
    const { CPU, GameManager, createCardByName, CARD_EFFECTS, LANDMARK_NAMES } = loadCPURuntime();
    const cpu = new CPU('strong');
    const game = new GameManager(4);
    const player = game.currentPlayer();
    const card = createCardByName('パン屋');
    game.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    const stableIncome = cpu._estimateStableIncome(game, player);
    const remainingLandmarkCount = [...game.enabledLandmarks].filter(name => !player.landmarks[name]).length;
    const oneDieOpponentCount = cpu._strongCrowdOneDieOpponents(game, player);
    const lowDice = Math.max(...card.diceNums) <= 6;
    const highDice = Math.min(...card.diceNums) >= 7;
    const premiumPurple = [CARD_EFFECTS.STADIUM, CARD_EFFECTS.TV, CARD_EFFECTS.BUSINESS].includes(card.effect);
    const startScore = 3.25;

    assert.strictEqual(cpu._strongCrowdPurchaseScore(startScore, card, game, player), CPUEvaluation.strongCrowdPurchaseScore(startScore, {
        blue: false, green: true, red: false, purple: false,
        premiumPurple, premiumPurpleReady: true,
        stableIncome, remainingLandmarkCount, oneDieOpponentCount,
        lowDice, highDice, itStartup: card.effect === CARD_EFFECTS.ITSTARTUP,
        cost: card.cost,
        hasStation: !!player.landmarks[LANDMARK_NAMES.STATION],
        hasMall: !!player.landmarks[LANDMARK_NAMES.SHOPPING_MALL],
        convenienceStore: false, bakery: true,
    }));
});

runTest('CPU本体のstrong紫カードwrapperはfeature adapterからpure policyへ委譲する', () => {
    const { CPU, GameManager, createCardByName } = loadCPURuntime();
    const cpu = new CPU('strong');
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const tv = createCardByName('テレビ局');
    const stableIncome = cpu._estimateStableIncome(game, current);

    assert.strictEqual(cpu._strongPurpleAdjustment(tv, game, current), CPUEvaluation.strongPurpleAdjustment({
        stadium: false, tv: true, business: false, renovation: false,
        itStartup: false, loan: false, crowd: true, stableIncome,
    }));
    assert.strictEqual(cpu._strongPremiumPurpleReady(tv, game, current), CPUEvaluation.strongPremiumPurpleReady(
        stableIncome,
        current.builtLandmarkCount(),
        [...game.enabledLandmarks].filter(name => !current.landmarks[name]).length
    ));
});

runTest('CPU本体のstrong条件付き赤wrapperはfeature adapterからpure policyへ委譲する', () => {
    const {
        CPU, GameManager, createCardByName, CARD_EFFECTS, LANDMARK_NAMES,
    } = loadCPURuntime();
    const cpu = new CPU('strong');
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.cards.push(createCardByName('コーン畑'));
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[1].landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    game.players[1].cards.push(createCardByName('高級フレンチ'));
    const french = createCardByName('高級フレンチ');
    const opponentBuiltCounts = game.players
        .filter(player => player !== current)
        .map(player => player.builtLandmarkCount());

    assert.strictEqual(
        cpu._strongConditionalCardAdjustment(french, game, current),
        CPUEvaluation.strongConditionalCardAdjustment(
            french.effect, opponentBuiltCounts, 'strong', CARD_EFFECTS
        )
    );
    assert.strictEqual(
        cpu._strongLandmarkThresholdPenalty(LANDMARK_NAMES.SHOPPING_MALL, current, game),
        CPUEvaluation.strongLandmarkThresholdPenalty(
            CPUEvaluation.strongLandmarkThresholdFeatures(
                LANDMARK_NAMES.SHOPPING_MALL,
                current,
                game,
                {
                    difficulty: 'strong',
                    effects: CARD_EFFECTS,
                    remainingEnabledLandmarks: (player, runtime) => cpu._remainingEnabledLandmarks(player, runtime),
                }
            )
        )
    );
});

runTest('CPU evaluationはstrong choice scoreの既存係数をpureに合成する', () => {
    const composed = CPUEvaluation.strongChoiceScore({
        purchasePlanValue: 12,
        turnValue: 8,
        coins: 10,
        builtLandmarkCount: 2,
        landmarkPressure: 6,
        winDistance: 4,
        redPressure: 5,
        duplicateRenovationPenalty: 3,
    });
    assert.ok(Math.abs(composed - 20) < 1e-9);
    assert.strictEqual(CPUEvaluation.strongChoiceScore({
        purchasePlanValue: 0,
        turnValue: 0,
        coins: 0,
        builtLandmarkCount: 0,
        landmarkPressure: 0,
        winDistance: 0,
        redPressure: 0,
        duplicateRenovationPenalty: 0,
    }), 0);
});
