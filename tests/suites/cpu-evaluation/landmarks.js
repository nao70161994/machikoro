const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('CPU evaluation はランドマーク候補の最高scoreと低cost tie-breakをpureに選ぶ', () => {
    const first = { name: 'first', score: 8, cost: 6 };
    const cheaperTie = { name: 'cheaper', score: 8, cost: 4 };
    const sameTie = { name: 'same', score: 8, cost: 4 };
    const candidates = [first, cheaperTie, sameTie, { name: 'low', score: 7, cost: 1 }];
    const snapshot = candidates.map(candidate => ({ ...candidate }));
    assert.strictEqual(CPUEvaluation.bestLandmarkCandidate(candidates), cheaperTie);
    assert.deepStrictEqual(candidates, snapshot);
    assert.strictEqual(CPUEvaluation.bestLandmarkCandidate([]), null);
});

runTest('CPU本体のランドマーク候補wrapperは既存score式と順序を維持する', () => {
    const { CPU, GameManager, Player } = loadCPURuntime();
    const cpu = new CPU('strong');
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 100;
    const names = Player.landmarkNames().filter(name => game.enabledLandmarks.has(name));
    const urgency = new Map(names.map((name, index) => [name, index + 1]));
    cpu._landmarkUrgency = name => urgency.get(name);
    cpu._strongLandmarkThresholdPenalty = () => 0;
    const expected = CPUEvaluation.bestLandmarkCandidate(names.map(name => {
        const cost = Player.landmarkCost(name);
        return {
            name,
            cost,
            urgency: urgency.get(name),
            score: urgency.get(name) * 2.2 + Math.max(0, current.coins - cost - 3) * 0.08,
        };
    }));
    const actual = cpu._bestAffordableLandmark(current, game, 3);
    assert.deepStrictEqual(
        [actual.name, actual.cost, actual.urgency, actual.score],
        [expected.name, expected.cost, expected.urgency, expected.score]
    );
});

runTest('CPU evaluation はランドマーク優先度の既存分岐とbiasをpureに維持する', () => {
    const names = {
        STATION: 'station', SHOPPING_MALL: 'mall', HARBOR: 'harbor',
        RADIO_TOWER: 'tower', AMUSEMENT_PARK: 'park', AIRPORT: 'airport',
    };
    const base = {
        builtCount: 1, opponentMaxBuilt: 0, mallCategoryCardCount: 0,
        hasHarborCard: false, hasStation: false, isExpert: false, stableIncome: 0,
        strongUrgencyBonus: 0, airportBias: 1.5, landmarkBias: 2,
    };
    assert.strictEqual(CPUEvaluation.landmarkUrgency(names.STATION, base, names), 16);
    assert.strictEqual(CPUEvaluation.landmarkUrgency(names.SHOPPING_MALL, { ...base, mallCategoryCardCount: 3 }, names), 16);
    assert.strictEqual(CPUEvaluation.landmarkUrgency(names.HARBOR, { ...base, hasHarborCard: true }, names), 14);
    assert.strictEqual(CPUEvaluation.landmarkUrgency(names.RADIO_TOWER, {
        ...base, builtCount: 2, opponentMaxBuilt: 3, isExpert: true,
    }, names), 12);
    assert.strictEqual(CPUEvaluation.landmarkUrgency(names.AMUSEMENT_PARK, { ...base, hasStation: true }, names), 10);
    assert.strictEqual(CPUEvaluation.landmarkUrgency(names.AIRPORT, {
        ...base, builtCount: 2, isExpert: true, stableIncome: 8, strongUrgencyBonus: 1,
    }, names), 6);
});

runTest('CPUランドマーク優先度wrapperはpure evaluationへ完全委譲する', () => {
    const { CPU, GameManager, LANDMARK_NAMES, CARD_CATEGORIES, CARD_EFFECTS } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.cards.push({ name: 'shop', category: CARD_CATEGORIES.SHOP, effect: CARD_EFFECTS.HARBOR });
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    cpu._estimateStableIncome = () => 9;
    cpu._strongLandmarkUrgencyBonus = () => 2;
    cpu._playerCountProfile = () => ({ airportBias: 1.25, landmarkBias: 1.5 });
    const builtCount = current.builtLandmarkCount();
    const opponentMaxBuilt = Math.max(0, ...game.players.slice(1).map(player => player.builtLandmarkCount()));
    const expected = CPUEvaluation.landmarkUrgency(LANDMARK_NAMES.AIRPORT, {
        builtCount,
        opponentMaxBuilt,
        mallCategoryCardCount: 1,
        hasHarborCard: true,
        hasStation: true,
        isExpert: true,
        stableIncome: 0,
        strongUrgencyBonus: 2,
        airportBias: 1.25,
        landmarkBias: 1.5,
    }, LANDMARK_NAMES);
    assert.strictEqual(cpu._landmarkUrgency(LANDMARK_NAMES.AIRPORT, current, game), expected);
});

runTest('CPU evaluation はexpertランドマーク効果bonusを数値featureだけで評価する', () => {
    const names = {
        STATION: 'station', SHOPPING_MALL: 'mall', HARBOR: 'harbor',
        RADIO_TOWER: 'radio', AMUSEMENT_PARK: 'park', AIRPORT: 'airport',
    };
    const base = {
        remainingLandmarkCount: 5,
        hasStation: false,
        mallTargetCardCount: 0,
        harborCardCount: 0,
        harborBaseBonus: 1.5,
        rollDelta: 2,
        rollSwing: 0,
    };
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.STATION, base, names), 8);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.STATION, {
        ...base, hasStation: true,
    }, names), 0);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.SHOPPING_MALL, {
        ...base, mallTargetCardCount: 10,
    }, names), 5.6);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.HARBOR, {
        ...base, harborCardCount: 3,
    }, names), 9.5);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.RADIO_TOWER, {
        ...base, rollSwing: 7,
    }, names), 8.1);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.AMUSEMENT_PARK, {
        ...base, hasStation: true,
    }, names), 3.6);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.AMUSEMENT_PARK, base, names), 1);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.AIRPORT, {
        ...base, remainingLandmarkCount: 2,
    }, names), 4);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus('unknown', base, names), 0);
    assert.strictEqual(CPUEvaluation.expertLandmarkEffectBonus(names.STATION, null, names), 0);
});

runTest('CPU本体のexpertランドマーク効果bonus wrapperは必要な期待値だけ評価してpure計算へ委譲する', () => {
    const { CPU, GameManager, LANDMARK_NAMES } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(4);
    const current = game.currentPlayer();
    cpu._remainingEnabledLandmarks = () => ['a', 'b'];
    const expectedCalls = [];
    cpu._expectedDiceScoreWithHarbor = (_game, useTwo) => {
        expectedCalls.push(useTwo);
        return useTwo ? 10 : 4;
    };
    const actual = cpu._expertV2SimpleLandmarkEffectBonus(game, LANDMARK_NAMES.RADIO_TOWER, 1);
    const expected = CPUEvaluation.expertLandmarkEffectBonus(LANDMARK_NAMES.RADIO_TOWER, {
        remainingLandmarkCount: 2,
        hasStation: !!current.landmarks[LANDMARK_NAMES.STATION],
        mallTargetCardCount: 0,
        harborCardCount: 0,
        harborBaseBonus: cpu.expertHarborLandmarkBaseBonus,
        rollDelta: 1,
        rollSwing: 6,
    }, LANDMARK_NAMES);
    assert.strictEqual(actual, expected);
    assert.deepStrictEqual(expectedCalls, [true, false]);

    expectedCalls.length = 0;
    cpu._expertV2SimpleLandmarkEffectBonus(game, LANDMARK_NAMES.HARBOR, 1);
    assert.deepStrictEqual(expectedCalls, []);
});

runTest('CPU evaluation はstrongランドマーク閾値特徴量を既存読取順でfrozen投影する', () => {
    const effects = { FRENCHR: 'french', MEMBERBAR: 'member' };
    const calls = [];
    const current = {
        cards: [],
        builtLandmarkCount() { calls.push('built'); return 1; },
        countCard(name) { calls.push('count:' + name); return name === 'コーン畑' ? 1 : 2; },
    };
    const opponent = {
        cards: [
            { id: 'french', effect: effects.FRENCHR },
            { id: 'dormant-member', effect: effects.MEMBERBAR, dormant: true },
        ],
        isDormant(card) { calls.push('dormant:' + card.id); return !!card.dormant; },
    };
    const game = { players: [current, opponent] };
    const features = CPUEvaluation.strongLandmarkThresholdFeatures('mall', current, game, {
        difficulty: 'strong',
        effects,
        remainingEnabledLandmarks(player, runtime) {
            calls.push(player === current && runtime === game ? 'remaining' : 'wrong');
            return ['mall', 'harbor', 'airport'];
        },
    });

    assert.deepStrictEqual(features, {
        difficulty: 'strong',
        hasName: true,
        nextBuiltCount: 2,
        progressCardCount: 3,
        opponentConditionalCards: [{ french: 1, memberBar: 0 }],
        remainingLandmarkCount: 3,
    });
    assert.ok(Object.isFrozen(features));
    assert.ok(Object.isFrozen(features.opponentConditionalCards));
    assert.ok(Object.isFrozen(features.opponentConditionalCards[0]));
    assert.deepStrictEqual(calls, [
        'dormant:french', 'dormant:dormant-member',
        'dormant:french', 'dormant:dormant-member',
        'built', 'count:コーン畑', 'count:雑貨屋', 'remaining',
    ]);
});

runTest('CPU evaluation はstrongランドマーク特徴量を盤面からfrozen projectionする', () => {
    const { CARD_CATEGORIES, CARD_EFFECTS, LANDMARK_NAMES } = loadCPURuntime();
    const current = {
        cards: [
            { name: 'マグロ漁船', category: CARD_CATEGORIES.PRIMARY, effect: CARD_EFFECTS.TUNA, cost: 5, diceNums: [12, 13, 14] },
            { name: 'マグロ漁船', category: CARD_CATEGORIES.PRIMARY, effect: CARD_EFFECTS.TUNA, cost: 5, diceNums: [12, 13, 14] },
            { name: 'cheap-shop', category: CARD_CATEGORIES.SHOP, effect: CARD_EFFECTS.NORMAL, cost: 2, diceNums: [3] },
        ],
        landmarks: { [LANDMARK_NAMES.STATION]: true },
        countCard(cardName) {
            return this.cards.filter(card => card.name === cardName).length;
        },
    };
    const game = { players: [current, {}, {}, {}] };
    const features = CPUEvaluation.strongLandmarkUrgencyFeatures(
        LANDMARK_NAMES.HARBOR,
        current,
        game,
        {
            landmarkNames: LANDMARK_NAMES,
            categories: CARD_CATEGORIES,
            effects: CARD_EFFECTS,
            estimateStableIncome: () => 7.5,
        }
    );
    assert.ok(Object.isFrozen(features));
    assert.deepStrictEqual(features, {
        station: false,
        mall: false,
        harbor: true,
        tower: false,
        park: false,
        airport: false,
        crowd: true,
        stableIncome: 7.5,
        shopRestaurantCardCount: 1,
        harborCardCount: 2,
        highVarianceCardCount: 2,
        cheapEngineCardCount: 1,
        tunaBoatLevel: 2,
        hasStation: true,
    });
});

runTest('CPU evaluation はstrongランドマーク優先度の全分岐をpureに判定する', () => {
    const base = {
        station: false, mall: false, harbor: false, tower: false, park: false, airport: false,
        crowd: false, stableIncome: 0, shopRestaurantCardCount: 0, harborCardCount: 0,
        highVarianceCardCount: 0, cheapEngineCardCount: 4, tunaBoatLevel: 0, hasStation: false,
    };
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({ ...base, station: true, crowd: true }), 2);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({ ...base, station: true, highVarianceCardCount: 2 }), 2);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({ ...base, mall: true, crowd: true, shopRestaurantCardCount: 4 }), 2);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({ ...base, mall: true, shopRestaurantCardCount: 5 }), 1);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({
        ...base, harbor: true, crowd: true, tunaBoatLevel: 2, harborCardCount: 3,
    }), 4);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({
        ...base, tower: true, hasStation: true, highVarianceCardCount: 4,
    }), 3);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({
        ...base, park: true, hasStation: true, highVarianceCardCount: 1,
    }), 1);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({ ...base, park: true }), 0);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus({
        ...base, airport: true, stableIncome: 8, cheapEngineCardCount: 3,
    }), 2);
    assert.strictEqual(CPUEvaluation.strongLandmarkUrgencyBonus(base), 0);
});

runTest('CPU本体のstrongランドマーク優先度wrapperはpure policyへ委譲する', () => {
    const { CPU, GameManager, createCardByName, CARD_CATEGORIES, CARD_EFFECTS, LANDMARK_NAMES } = loadCPURuntime();
    const cpu = new CPU('strong');
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.cards.push(createCardByName('マグロ漁船'), createCardByName('マグロ漁船'));
    const name = LANDMARK_NAMES.HARBOR;
    const features = CPUEvaluation.strongLandmarkUrgencyFeatures(name, current, game, {
        landmarkNames: LANDMARK_NAMES,
        categories: CARD_CATEGORIES,
        effects: CARD_EFFECTS,
        estimateStableIncome: (runtime, player) => cpu._estimateStableIncome(runtime, player),
    });

    assert.strictEqual(
        cpu._strongLandmarkUrgencyBonus(name, current, game),
        CPUEvaluation.strongLandmarkUrgencyBonus(features)
    );
});

runTest('CPU evaluationはランドマーク直前の貯金判断をpureに選ぶ', () => {
    const names = ['駅', '港', '空港'];
    const enabled = new Set(names);
    const built = new Set(['駅']);
    const costs = { 駅: 4, 港: 10, 空港: 30 };
    const urgencies = { 駅: 9, 港: 7, 空港: 8 };

    assert.strictEqual(CPUEvaluation.shouldHoldForLandmark(names, {
        isEnabled: name => enabled.has(name),
        isBuilt: name => built.has(name),
        costOf: name => costs[name],
        urgencyOf: name => urgencies[name],
        coins: 8,
        bestCardScore: 4,
        maxShortfall: 4,
    }), true);
    assert.strictEqual(CPUEvaluation.shouldHoldForLandmark(names, {
        isEnabled: name => enabled.has(name),
        isBuilt: name => built.has(name),
        costOf: name => costs[name],
        urgencyOf: name => urgencies[name],
        coins: 8,
        bestCardScore: 7,
        maxShortfall: 4,
    }), false);
});

runTest('CPU evaluationの貯金判断は不適格候補のurgencyを読まない', () => {
    const reads = [];
    const result = CPUEvaluation.shouldHoldForLandmark(['建設済み', '遠い', '対象'], {
        isEnabled: name => { reads.push(`enabled:${name}`); return true; },
        isBuilt: name => { reads.push(`built:${name}`); return name === '建設済み'; },
        costOf: name => { reads.push(`cost:${name}`); return name === '遠い' ? 20 : 10; },
        urgencyOf: name => { reads.push(`urgency:${name}`); return 8; },
        coins: 8,
        bestCardScore: 1,
        maxShortfall: 4,
    });

    assert.strictEqual(result, true);
    assert.deepStrictEqual(reads, [
        'enabled:建設済み', 'built:建設済み',
        'enabled:遠い', 'built:遠い', 'cost:遠い',
        'enabled:対象', 'built:対象', 'cost:対象', 'urgency:対象',
    ]);
});
