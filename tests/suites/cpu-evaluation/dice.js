const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('CPU evaluation は1個振りの各有効出目を同じ重みで数える', () => {
    assert.strictEqual(CPUEvaluation.singleDiceFrequency([1, 2, 6]), 3);
    assert.strictEqual(CPUEvaluation.singleDiceFrequency([0, 7, 12]), 0);
    assert.strictEqual(CPUEvaluation.singleDiceFrequency([]), 0);
});

runTest('CPU evaluation は2個振りの36通り分布を維持する', () => {
    assert.strictEqual(CPUEvaluation.doubleDiceFrequency([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 36);
    assert.strictEqual(CPUEvaluation.doubleDiceFrequency([7]), 6);
    assert.strictEqual(CPUEvaluation.doubleDiceFrequency([1, 13, 14]), 0);
});

runTest('CPU本体の既存頻度methodはpure evaluationへ同値委譲する', () => {
    const { CPU } = loadCPURuntime();
    const cpu = new CPU('expert');
    const diceNums = [2, 6, 7, 8, 12];
    assert.strictEqual(cpu._singleDiceFreq(diceNums), CPUEvaluation.singleDiceFrequency(diceNums));
    assert.strictEqual(cpu._doubleDiceFreq(diceNums), CPUEvaluation.doubleDiceFrequency(diceNums));
});

runTest('CPU evaluation はカード色と駅所持者から既存の出目頻度を集計する', () => {
    const station = 'station';
    const noStation = { landmarks: { [station]: false } };
    const withStation = { landmarks: { [station]: true } };
    const players = [noStation, withStation, noStation];
    const game = { players };
    const blue = { color: 'blue', diceNums: [2, 7] };
    const red = { color: 'red', diceNums: [2, 7] };
    const green = { color: 'green', diceNums: [2, 7] };

    assert.strictEqual(CPUEvaluation.diceFrequencyForRoller([2, 7], noStation, station), 1);
    assert.strictEqual(CPUEvaluation.diceFrequencyForRoller([2, 7], withStation, station), 7);
    assert.strictEqual(CPUEvaluation.cardDiceFrequency(blue, game, noStation, station), 9);
    assert.strictEqual(CPUEvaluation.cardDiceFrequency(red, game, noStation, station), 8);
    assert.strictEqual(CPUEvaluation.cardDiceFrequency(green, game, withStation, station), 7);
    assert.strictEqual(CPUEvaluation.cardDiceFrequency(null, game, noStation, station), 0);
});

runTest('CPU本体のcard dice frequency wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, GameManager, createCardByName, LANDMARK_NAMES } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(3);
    const player = game.players[0];
    game.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    const card = createCardByName('高級フレンチ');

    assert.strictEqual(
        cpu._diceFreqForRoller(card.diceNums, game.players[1]),
        CPUEvaluation.diceFrequencyForRoller(card.diceNums, game.players[1], LANDMARK_NAMES.STATION)
    );
    assert.strictEqual(
        cpu._cardDiceFreq(card, game, player),
        CPUEvaluation.cardDiceFrequency(card, game, player, LANDMARK_NAMES.STATION)
    );
});

runTest('CPU evaluation はstrong出目テンポ特徴量を盤面からfrozen投影する', () => {
    const station = 'station';
    const current = { landmarks: { [station]: false } };
    const oneDieOpponent = { landmarks: { [station]: false } };
    const twoDiceOpponent = { landmarks: { [station]: true } };
    const card = { color: 'red', diceNums: [7, 8] };
    const game = { players: [current, oneDieOpponent, twoDiceOpponent] };
    const features = CPUEvaluation.strongTempoValueFeatures(card, game, current, {
        difficulty: 'strong',
        stationName: station,
    });

    assert.deepStrictEqual(features, {
        difficulty: 'strong',
        color: 'red',
        lowDice: false,
        highDice: true,
        oneDieOpponentCount: 1,
        selfOneDie: true,
        playerCount: 3,
    });
    assert.ok(Object.isFrozen(features));
});

runTest('CPU evaluation はstrong出目テンポとランドマーク相乗を数値featureで評価する', () => {
    assert.strictEqual(CPUEvaluation.strongTempoValueBonus({
        difficulty: 'strong', color: 'blue', lowDice: true, highDice: false,
        oneDieOpponentCount: 2, selfOneDie: false, playerCount: 3,
    }), 0.7);
    assert.ok(Math.abs(CPUEvaluation.strongTempoValueBonus({
        difficulty: 'strong', color: 'red', lowDice: false, highDice: true,
        oneDieOpponentCount: 3, selfOneDie: false, playerCount: 4,
    }) + 1.5) < 1e-12);
    assert.strictEqual(CPUEvaluation.strongTempoValueBonus({
        difficulty: 'strong', color: 'green', lowDice: true, highDice: false,
        oneDieOpponentCount: 0, selfOneDie: true, playerCount: 2,
    }), 0.9);
    assert.strictEqual(CPUEvaluation.strongTempoValueBonus({ difficulty: 'expert' }), 0);

    assert.strictEqual(CPUEvaluation.landmarkCardSynergyBonus({
        hasStation: true, hasMall: false, hasHarbor: false, hasTower: true,
        hasPark: true, hasAirport: false, lowDice: false, highDice: true,
        mallCategory: false, harborEffect: false, cost: 5,
    }), 1.75);
    assert.strictEqual(CPUEvaluation.landmarkCardSynergyBonus({
        hasStation: false, hasMall: true, hasHarbor: true, hasTower: false,
        hasPark: false, hasAirport: false, lowDice: false, highDice: true,
        mallCategory: true, harborEffect: true, cost: 5,
    }), 2.1);
    assert.strictEqual(CPUEvaluation.landmarkCardSynergyBonus({
        hasStation: false, hasMall: false, hasHarbor: false, hasTower: false,
        hasPark: false, hasAirport: true, lowDice: true, highDice: false,
        mallCategory: false, harborEffect: false, cost: 3,
    }), -0.5);
});

runTest('CPU本体のtempo/synergy wrapperはfeature adapterからpure policyへ委譲する', () => {
    const {
        CPU, GameManager, createCardByName, CARD_CATEGORIES, CARD_EFFECTS, LANDMARK_NAMES,
    } = loadCPURuntime();
    const cpu = new CPU('strong');
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const card = createCardByName('寿司屋');
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    game.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    const lowDice = Math.max(...card.diceNums) <= 6;
    const highDice = Math.min(...card.diceNums) >= 7;

    assert.strictEqual(cpu._strongTempoValueBonus(card, game, current), CPUEvaluation.strongTempoValueBonus(
        CPUEvaluation.strongTempoValueFeatures(card, game, current, {
            difficulty: 'strong',
            stationName: LANDMARK_NAMES.STATION,
        })
    ));
    assert.strictEqual(cpu._landmarkCardSynergyBonus(card, game, current), CPUEvaluation.landmarkCardSynergyBonus({
        hasStation: !!current.landmarks[LANDMARK_NAMES.STATION],
        hasMall: !!current.landmarks[LANDMARK_NAMES.SHOPPING_MALL],
        hasHarbor: !!current.landmarks[LANDMARK_NAMES.HARBOR],
        hasTower: !!current.landmarks[LANDMARK_NAMES.RADIO_TOWER],
        hasPark: !!current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK],
        hasAirport: !!current.landmarks[LANDMARK_NAMES.AIRPORT],
        lowDice, highDice,
        mallCategory: card.category === CARD_CATEGORIES.RESTAURANT || card.category === CARD_CATEGORIES.SHOP,
        harborEffect: [CARD_EFFECTS.HARBOR, CARD_EFFECTS.HARBOR_RED, CARD_EFFECTS.TUNA].includes(card.effect),
        cost: card.cost,
    }));
});

runTest('CPU evaluation はweighted dice期待値と港代替scoreの呼出順をpureに固定する', () => {
    const outcomes = [
        { total: 1, weight: 1 },
        { total: 10, weight: 2 },
        { total: 12, weight: 1 },
    ];
    const calls = [];
    const score = CPUEvaluation.expectedDiceScore(
        outcomes,
        dice => { calls.push(['base', dice]); return dice; },
        {
            alternateMinDice: 10,
            alternateScoreForDice: dice => { calls.push(['alternate', dice]); return dice + 3; },
        }
    );
    assert.strictEqual(score, 10.5);
    assert.deepStrictEqual(calls, [
        ['base', 1],
        ['base', 10], ['alternate', 10],
        ['base', 12], ['alternate', 12],
    ]);
    assert.strictEqual(CPUEvaluation.expectedDiceScore([], () => 99), 0);
    assert.strictEqual(CPUEvaluation.expectedDiceScore(null, () => 99), 0);
});

runTest('CPU evaluation は1個・2個振りの期待値とdice読出順をpureに固定する', () => {
    const calls = [];
    const scores = CPUEvaluation.turnScorePair(true, dice => {
        calls.push(dice);
        return dice;
    });
    assert.deepStrictEqual(scores, { one: 3.5, two: 7 });
    assert.deepStrictEqual(calls, [1, 2, 3, 4, 5, 6, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    const oneDieCalls = [];
    assert.deepStrictEqual(
        CPUEvaluation.turnScorePair(false, dice => { oneDieCalls.push(dice); return 2; }),
        { one: 2, two: -Infinity }
    );
    assert.deepStrictEqual(oneDieCalls, [1, 2, 3, 4, 5, 6]);
});
