const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('CPU evaluation は人数別の相手希釈率を維持する', () => {
    assert.strictEqual(CPUEvaluation.opponentDilutionFactor(1), 1);
    assert.strictEqual(CPUEvaluation.opponentDilutionFactor(2), 1);
    assert.strictEqual(CPUEvaluation.opponentDilutionFactor(4), 1 / 3);
});

runTest('CPU evaluation はランドマーク進捗を注入costだけで集計する', () => {
    const costs = { station: 5, mall: 2, airport: 10 };
    const landmarkCost = name => costs[name];
    const player = {
        coins: 8,
        landmarks: { station: false, mall: true, airport: false },
    };

    assert.strictEqual(
        CPUEvaluation.coinsTowardsNextLandmark(player, Object.keys(costs), landmarkCost),
        3
    );
    assert.strictEqual(
        CPUEvaluation.countReachableLandmarks(player, Object.keys(costs), landmarkCost),
        1
    );
    player.landmarks.station = true;
    player.landmarks.airport = true;
    assert.strictEqual(
        CPUEvaluation.coinsTowardsNextLandmark(player, Object.keys(costs), landmarkCost),
        0
    );
});

runTest('CPU evaluation は勝利距離の通常・多人数数式をpureに維持する', () => {
    const features = {
        remainingLandmarks: [
            { name: 'station', cost: 4, urgency: 2 },
            { name: 'airport', cost: 10, urgency: 5 },
        ],
        playerCoins: 3,
        turnValue: 6,
        reachable: 0,
        progressIncome: 4,
        crowdFocus: false,
    };
    assert.strictEqual(CPUEvaluation.estimateWinDistance(features), 4.771);
    assert.strictEqual(CPUEvaluation.estimateWinDistance({
        ...features,
        crowdFocus: true,
    }), 4.731);
    assert.strictEqual(CPUEvaluation.estimateWinDistance({
        ...features,
        remainingLandmarks: [],
    }), 0);
});

runTest('CPU本体の勝利距離wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, GameManager, LANDMARK_NAMES, Player } = loadCPURuntime();
    const cpu = new CPU('expert', {
        expertBehaviorFlags: { crowdWinDistanceFocus: true },
    });
    const game = new GameManager(4);
    const player = game.players[0];
    player.coins = 3;
    player.landmarks[LANDMARK_NAMES.STATION] = true;
    const playerIndex = 0;
    const remaining = [...game.enabledLandmarks]
        .filter(name => !player.landmarks[name])
        .map(name => ({
            name,
            cost: Player.landmarkCost(name),
            urgency: cpu._landmarkUrgency(name, player, game),
        }));
    const expected = CPUEvaluation.estimateWinDistance({
        remainingLandmarks: remaining,
        playerCoins: player.coins,
        turnValue: cpu._estimatePlayerTurnValue(game, playerIndex),
        reachable: remaining.filter(entry => player.coins >= entry.cost).length,
        progressIncome: cpu._estimateProgressIncome(game, player),
        crowdFocus: true,
    });
    assert.strictEqual(cpu._estimateWinDistanceUncached(player, game, playerIndex), expected);
});

runTest('CPU evaluation は相手脅威度の重み付き数式をpureに維持する', () => {
    assert.strictEqual(CPUEvaluation.estimateOpponentThreat({
        coins: 5,
        turnValue: 4,
        landmarkProgress: 2,
        builtLandmarkCount: 1,
        reachableLandmarks: 1,
        winDistance: 7,
    }), 53.6);
});

runTest('CPU本体の相手脅威度wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, GameManager } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(4);
    const opponent = game.players[1];
    opponent.coins = 5;
    const enabledLandmarks = [...game.enabledLandmarks];
    const expected = CPUEvaluation.estimateOpponentThreat({
        coins: opponent.coins,
        turnValue: cpu._estimatePlayerTurnValue(game, 1),
        landmarkProgress: enabledLandmarks.filter(name => opponent.landmarks[name]).length,
        builtLandmarkCount: opponent.builtLandmarkCount(),
        reachableLandmarks: cpu._countReachableLandmarks(opponent, enabledLandmarks),
        winDistance: cpu._estimateWinDistance(opponent, game),
    });
    assert.strictEqual(cpu._estimateOpponentThreatUncached(opponent, game, 1), expected);
});

runTest('CPU evaluation は盤面featureの最終score合成順をpureに維持する', () => {
    const score = CPUEvaluation.evaluatePositionScore({
        coins: 10,
        turnValue: 5,
        landmarkProgress: 2,
        builtLandmarkCount: 1,
        reachableLandmarks: 1,
        stableIncome: 3,
        winDistance: 4,
        redPressure: 2,
        remainingLandmarkCount: 1,
        lowValueSpam: 4,
        duplicateRenovationPenalty: 3,
        airportIdleBonus: true,
        opponentThreats: [10, 20],
    }, {
        coinWeight: 0.5,
        turnWeight: 2,
        landmarkWeight: 10,
        builtLandmarkWeight: 5,
        landmarkReachWeight: 4,
        stableIncomeWeight: 1,
        redPressureWeight: 0.5,
        lateCoinWeight: 0.2,
        lateProgressBonus: 1,
        finalCoinWeight: 0.3,
        lowValueSpamThreshold: 2,
        lowValueSpamPenalty: 2,
        leaderThreatWeight: 0.1,
    });
    assert.ok(Math.abs(score - 18.8) < 1e-9);
});

runTest('CPU本体の盤面評価wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, GameManager, LANDMARK_NAMES } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(4);
    const playerIndex = 0;
    const player = game.players[playerIndex];
    player.coins = 6;
    const enabledLandmarks = [...game.enabledLandmarks];
    const opponentThreats = game.players
        .filter((_, index) => index !== playerIndex)
        .map(opponent => cpu._estimateOpponentThreat(opponent, game));
    const expected = CPUEvaluation.evaluatePositionScore({
        coins: player.coins,
        turnValue: cpu._estimatePlayerTurnValue(game, playerIndex),
        landmarkProgress: enabledLandmarks.filter(name => player.landmarks[name]).length,
        builtLandmarkCount: player.builtLandmarkCount(),
        reachableLandmarks: cpu._countReachableLandmarks(player, enabledLandmarks),
        stableIncome: cpu._estimateStableIncome(game, player),
        winDistance: cpu._estimateWinDistance(player, game),
        redPressure: cpu._estimateRedPressure(game, playerIndex),
        remainingLandmarkCount: enabledLandmarks.filter(name => !player.landmarks[name]).length,
        lowValueSpam: player.countCard('改装屋') + player.countCard('貸金業') + player.countCard('雑貨屋'),
        duplicateRenovationPenalty: cpu._duplicateRenovationPenalty(player, 'expert', game),
        airportIdleBonus: Boolean(
            player.landmarks[LANDMARK_NAMES.AIRPORT] &&
            !game.builtThisTurn &&
            game.currentPlayerIndex === playerIndex
        ),
        opponentThreats,
    }, cpu.expertTuning);
    assert.strictEqual(cpu._evaluatePosition(game, playerIndex), expected);
});

runTest('CPU本体の評価primitive wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, Player } = loadCPURuntime();
    const cpu = new CPU('strong');
    const player = new Player('評価対象');
    player.coins = 12;
    const landmarkNames = Player.landmarkNames();

    assert.strictEqual(cpu._strongSoftCapValue(34), CPUEvaluation.strongSoftCapValue(34, 'strong'));
    assert.strictEqual(cpu._opponentDilutionFactor({ players: [{}, {}, {}, {}] }), CPUEvaluation.opponentDilutionFactor(4));
    assert.strictEqual(cpu._coinsTowardsNextLandmark(player), CPUEvaluation.coinsTowardsNextLandmark(player, landmarkNames, Player.landmarkCost));
    assert.strictEqual(cpu._countReachableLandmarks(player, landmarkNames), CPUEvaluation.countReachableLandmarks(player, landmarkNames, Player.landmarkCost));
});

runTest('CPU evaluationは多人数leaderとcleaning bonusを既存比率でpureに集計する', () => {
    const threats = [0, 8, 4, 2];
    assert.strictEqual(CPUEvaluation.crowdLeaderBonus({
        gameAvailable: true,
        playerCount: 4,
        currentPlayerIndex: 0,
        targetIndex: 2,
        weight: 12,
        playerExists: index => index >= 0 && index < 4,
        threatForPlayer: index => threats[index],
    }), 6);
    assert.strictEqual(CPUEvaluation.crowdCleaningBonus({
        gameAvailable: true,
        playerCount: 4,
        currentPlayerIndex: 0,
        weight: 3,
        threatForPlayer: index => threats[index],
        matchingActiveCardCount: index => [0, 2, 1, 0][index],
    }), 7.5);
});

runTest('CPU evaluationの多人数bonusは既存の二段走査と短絡順を維持する', () => {
    const trace = [];
    assert.strictEqual(CPUEvaluation.crowdLeaderBonus({
        gameAvailable: true,
        playerCount: 4,
        currentPlayerIndex: 0,
        targetIndex: 2,
        weight: 1,
        playerExists(index) { trace.push(['exists', index]); return true; },
        threatForPlayer(index) { trace.push(['threat', index]); return [0, 8, 4, 2][index]; },
    }), 0.5);
    assert.deepStrictEqual(trace, [
        ['threat', 1], ['threat', 2], ['threat', 3], ['exists', 2], ['threat', 2],
    ]);

    trace.length = 0;
    assert.strictEqual(CPUEvaluation.crowdCleaningBonus({
        gameAvailable: true,
        playerCount: 4,
        currentPlayerIndex: 0,
        weight: 1,
        threatForPlayer(index) { trace.push(['threat', index]); return [0, 8, 4, 2][index]; },
        matchingActiveCardCount(index) { trace.push(['matching', index]); return 1; },
    }), 1.75);
    assert.deepStrictEqual(trace, [
        ['threat', 1], ['threat', 2], ['threat', 3],
        ['threat', 1], ['matching', 1],
        ['threat', 2], ['matching', 2],
        ['threat', 3], ['matching', 3],
    ]);
});
