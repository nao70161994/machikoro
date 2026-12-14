const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('強CPU live探索予算は通常盤面を維持し病的な複製評価だけheuristicへ切り替える', () => {
    assert.deepStrictEqual(
        CPUEvaluation.strongLiveSearchPlan({
            difficulty: 'strong', simulationMode: 'full', candidateCount: 18, totalCardCount: 24,
        }),
        { candidateCount: 18, totalCardCount: 24, estimatedCloneWork: 432, useHeuristic: false }
    );
    assert.deepStrictEqual(
        CPUEvaluation.strongLiveSearchPlan({
            difficulty: 'strong', simulationMode: 'realtime', candidateCount: 54, totalCardCount: 80,
        }),
        { candidateCount: 54, totalCardCount: 80, estimatedCloneWork: 4320, useHeuristic: true }
    );
    assert.strictEqual(CPUEvaluation.strongLiveSearchPlan({
        difficulty: 'normal', simulationMode: 'full', candidateCount: 54, totalCardCount: 80,
    }).useHeuristic, false);
    assert.strictEqual(CPUEvaluation.strongLiveSearchPlan({
        difficulty: 'strong', simulationMode: 'full', candidateCount: 54, totalCardCount: 80,
    }).useHeuristic, false);
});

runTest('CPU evaluation はchoice outcomeを入力順のまま重み付き集計する', () => {
    const visited = [];
    const outcomes = [
        { id: 'first', weight: 2, score: 10 },
        { id: 'second', weight: 1, score: 4 },
    ];
    assert.strictEqual(CPUEvaluation.expectedOutcomeValue(outcomes, outcome => {
        visited.push(outcome.id);
        return outcome.score;
    }), 8);
    assert.deepStrictEqual(visited, ['first', 'second']);
    assert.strictEqual(CPUEvaluation.expectedOutcomeValue([], () => 99), -Infinity);
    assert.strictEqual(CPUEvaluation.expectedOutcomeValue([{ weight: 0 }], () => 99), -Infinity);
});

runTest('CPU本体のexpert/strong choice集計wrapperはpure evaluationと一致する', () => {
    const { CPU } = loadCPURuntime();
    const cpu = new CPU('expert');
    cpu._profileMeasure = (_label, fn) => fn();
    cpu._cloneGame = game => ({ value: game.value });
    cpu._scoreExpertChoiceState = (clone, focusIndex) => clone.value + focusIndex;
    cpu._scoreStrongChoiceState = (clone, focusIndex) => clone.value * 2 - focusIndex;
    const outcomes = [{ weight: 1, delta: 2 }, { weight: 3, delta: 6 }];
    const apply = (clone, outcome) => { clone.value += outcome.delta; };
    const game = { value: 5 };
    assert.strictEqual(cpu._expectedExpertChoiceValue(game, 2, outcomes, apply), 12);
    assert.strictEqual(cpu._expectedStrongChoiceValue(game, 2, outcomes, apply), 18);
    assert.deepStrictEqual(game, { value: 5 });
});

runTest('CPU evaluation はlookahead段数と実行gateをpureに維持する', () => {
    assert.strictEqual(CPUEvaluation.expertLookaheadSteps(4, 1, 'build', 'build', 'full', 8), 17);
    assert.strictEqual(CPUEvaluation.expertLookaheadSteps(4, 4, 'roll', 'build', 'lite', 8), 3);
    assert.strictEqual(CPUEvaluation.shouldUseExpertChoiceLookahead(4, 1, 'build', 'build', 'realtime'), false);
    assert.strictEqual(CPUEvaluation.shouldUseExpertChoiceLookahead(3, 1, 'build', 'build', 'realtime'), true);
    assert.strictEqual(CPUEvaluation.shouldUseExpertChoiceLookahead(4, 2, 'build', 'build', 'full'), true);
    assert.strictEqual(CPUEvaluation.shouldUseExpertChoiceLookahead(4, 2, 'roll', 'build', 'full'), false);
});

runTest('CPU本体のlookahead wrapperはpure evaluation結果を維持する', () => {
    const { CPU, GameManager, GAME_PHASES } = loadCPURuntime();
    const cpu = new CPU('expert', { simulationMode: 'fast' });
    const game = new GameManager(4);
    game.phase = GAME_PHASES.BUILD;
    const focusIndex = game.currentPlayerIndex;
    const remaining = [...game.enabledLandmarks].filter(name => !game.players[focusIndex].landmarks[name]).length;

    assert.strictEqual(
        cpu._expertLookaheadSteps(game, focusIndex, 8),
        CPUEvaluation.expertLookaheadSteps(4, remaining, game.phase, GAME_PHASES.BUILD, 'fast', 8)
    );
    assert.strictEqual(
        cpu._shouldUseExpertChoiceLookahead(game, focusIndex),
        CPUEvaluation.shouldUseExpertChoiceLookahead(4, remaining, game.phase, GAME_PHASES.BUILD, 'fast')
    );
});

runTest('CPU evaluation はlookahead終端scoreをpureに既存順で合成する', () => {
    const score = CPUEvaluation.lookaheadTerminalHeuristic({
        focusIndex: 1,
        playerCount: 3,
        focusDistance: 5,
        bestOpponentDistance: 7,
        raceFocus: true,
        remainingLandmarkCount: 2,
        reachableLandmarkCount: 1,
        threatBalance: true,
        threatForPlayer: index => index === 0 ? 10 : 20,
        distanceForPlayer: index => index === 0 ? 8 : 12,
    });
    assert.strictEqual(score, 9 + 17.6 + 6 - 7.2 - 0.6 - 2.4 - 1.2);
    assert.strictEqual(CPUEvaluation.lookaheadTerminalHeuristic({
        focusIndex: 0,
        playerCount: 1,
        focusDistance: 8,
        bestOpponentDistance: 6,
        raceFocus: false,
        threatBalance: false,
    }), -9);
});

runTest('CPU evaluation のlookahead終端scoreはflag別factと相手順をlazyに保つ', () => {
    const trace = [];
    const result = CPUEvaluation.lookaheadTerminalHeuristic({
        focusIndex: 1,
        playerCount: 3,
        focusDistance() { trace.push('focus-distance'); return 6; },
        bestOpponentDistance() { trace.push('best-distance'); return 6; },
        raceFocus() { trace.push('race-flag'); return false; },
        remainingLandmarkCount() { throw new Error('remaining must stay lazy'); },
        reachableLandmarkCount() { throw new Error('reachable must stay lazy'); },
        threatBalance() { trace.push('threat-flag'); return true; },
        threatForPlayer(index) { trace.push(['threat', index]); return 0; },
        distanceForPlayer(index) { trace.push(['distance', index]); return 14; },
    });
    assert.strictEqual(result, 0);
    assert.deepStrictEqual(trace, [
        'focus-distance', 'best-distance', 'race-flag', 'threat-flag',
        ['threat', 0], ['distance', 0], ['threat', 2], ['distance', 2],
    ]);
});

runTest('CPU evaluation はexpert choice scoreへlookaheadを既存上限で加算する', () => {
    assert.strictEqual(CPUEvaluation.expertChoiceScore({
        positionScore: 10,
        hasWinner: false,
        shouldUseLookahead: true,
        lookaheadScore: 8,
        lookaheadWeight: 0.4,
    }), 11.6);
    assert.strictEqual(CPUEvaluation.expertChoiceScore({
        positionScore: 10,
        hasWinner: false,
        shouldUseLookahead: true,
        lookaheadScore: 8,
        lookaheadWeight: 2,
    }), 12.8);
    assert.strictEqual(CPUEvaluation.expertChoiceScore({
        positionScore: 10,
        hasWinner: false,
        shouldUseLookahead: false,
        lookaheadScore: 8,
        lookaheadWeight: 2,
    }), 10);
});

runTest('CPU evaluation のexpert choice scoreは勝者確定時にlookahead factを読まない', () => {
    const trace = [];
    const score = CPUEvaluation.expertChoiceScore({
        positionScore() { trace.push('position'); return 4; },
        hasWinner() { trace.push('winner'); return true; },
        shouldUseLookahead() { throw new Error('gate must stay lazy'); },
        lookaheadScore() { throw new Error('lookahead must stay lazy'); },
        lookaheadWeight: 1,
    });
    assert.strictEqual(score, 4);
    assert.deepStrictEqual(trace, ['position', 'winner']);
});
