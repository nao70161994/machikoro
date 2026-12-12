const assert = require('assert');
const { CPURollDecision } = require('../js/cpuRollDecision');
const { runTest } = require('./helpers/test-utils');

function createNormalCpu(calls) {
    return {
        difficulty: 'normal',
        _profileDecision(label, decide) {
            calls.push(['profile', label]);
            return decide();
        },
        _isExpertV2Simple: () => false,
        _syncExpertTuningForGame: () => calls.push('sync'),
        _expectedDiceScore(game, useTwo) {
            calls.push(['expected', useTwo]);
            return useTwo ? 5.9 : 5;
        },
        _estimateRollScore(game, dice) {
            calls.push(['roll', dice]);
            return dice;
        },
    };
}

runTest('CPU roll decision はnormalの閾値と評価順を維持する', () => {
    const calls = [];
    const cpu = createNormalCpu(calls);
    const game = { lastDiceResult: 4, lastDice2: 0 };

    assert.strictEqual(CPURollDecision.chooseDiceCount(cpu, game), true);
    assert.deepStrictEqual(calls, [
        ['profile', 'chooseDiceCount'],
        'sync',
        ['expected', false],
        ['expected', true],
    ]);

    calls.length = 0;
    assert.strictEqual(CPURollDecision.chooseReroll(cpu, game), false);
    assert.deepStrictEqual(calls, [
        ['profile', 'chooseReroll'],
        'sync',
        ['roll', 4],
        ['expected', false],
    ]);

    calls.length = 0;
    assert.strictEqual(CPURollDecision.chooseHarbor(cpu, game), true);
    assert.deepStrictEqual(calls, [
        ['profile', 'chooseHarbor'],
        'sync',
        ['roll', 4],
        ['roll', 6],
    ]);
});

runTest('CPU roll decision は8人以上だけ指定large-crowd閾値へ切り替える', () => {
    const calls = [];
    const cpu = createNormalCpu(calls);
    cpu.difficulty = 'strong';
    cpu.largeCrowdRollMode = 'normal';
    cpu._expectedDiceScore = (game, useTwo) => {
        calls.push(['expected', useTwo]);
        return useTwo ? 5.9 : 5;
    };
    const eightPlayers = Array.from({ length: 8 }, () => ({}));

    assert.strictEqual(CPURollDecision.chooseDiceCount(cpu, { players: eightPlayers }), true);
    assert.deepStrictEqual(calls, [
        ['profile', 'chooseDiceCount'],
        ['expected', false],
        ['expected', true],
    ]);
});

runTest('CPU roll decision はlive 4/5人expertだけ実測済みstrong crowd閾値を使う', () => {
    const calls = [];
    const cpu = createNormalCpu(calls);
    cpu.difficulty = 'expert';
    cpu._isLiveExpert = () => true;
    for (const playerCount of [4, 5]) {
        const players = Array.from({ length: playerCount }, () => ({}));
        assert.strictEqual(CPURollDecision.chooseDiceCount(cpu, { players }), true);
        assert.deepStrictEqual(calls, [
            ['profile', 'chooseDiceCount'],
            ['expected', false],
            ['expected', true],
        ]);
        calls.length = 0;
    }
});

runTest('CPU roll decision はlive 3人strongだけ実測済みnormal閾値を使う', () => {
    const calls = [];
    const cpu = createNormalCpu(calls);
    cpu.difficulty = 'strong';
    cpu.largeCrowdRollMode = 'normal';
    const players = Array.from({ length: 3 }, () => ({}));

    assert.strictEqual(CPURollDecision.chooseDiceCount(cpu, { players }), true);
    assert.deepStrictEqual(calls, [
        ['profile', 'chooseDiceCount'],
        ['expected', false],
        ['expected', true],
    ]);
});

runTest('CPU roll decision はexpert crowdの1個振り閾値を適用する', () => {
    const calls = [];
    const cpu = createNormalCpu(calls);
    cpu.difficulty = 'expert';
    cpu._expertCrowdNormalPlan = () => {
        calls.push('crowd-plan');
        return true;
    };
    cpu._expectedDiceScore = (game, useTwo) => {
        calls.push(['expected', useTwo]);
        return useTwo ? 5.5 : 5;
    };
    cpu._expectedExpertChoiceValue = () => {
        throw new Error('crowd plan must not use expert lookahead');
    };

    assert.strictEqual(CPURollDecision.chooseDiceCount(cpu, { players: [{ landmarks: {} }] }), false);
    assert.deepStrictEqual(calls, [
        ['profile', 'chooseDiceCount'],
        'sync',
        'crowd-plan',
        ['expected', false],
        ['expected', true],
    ]);
});

runTest('CPU roll decision はweak各判断で乱数をちょうど1回ずつ消費する', () => {
    const calls = [];
    const cpu = createNormalCpu(calls);
    cpu.difficulty = 'weak';
    const randomValues = [0.2, 0.8, 0.4];
    const originalRandom = Math.random;
    let randomCalls = 0;
    Math.random = () => randomValues[randomCalls++];
    try {
        assert.strictEqual(CPURollDecision.chooseDiceCount(cpu, {}), true);
        assert.strictEqual(CPURollDecision.chooseReroll(cpu, { lastDiceResult: 7, lastDice2: 0 }), false);
        assert.strictEqual(CPURollDecision.chooseHarbor(cpu, {}), true);
    } finally {
        Math.random = originalRandom;
    }
    assert.strictEqual(randomCalls, 3);
    assert.deepStrictEqual(calls, [
        ['profile', 'chooseDiceCount'], 'sync',
        ['profile', 'chooseReroll'], 'sync',
        ['profile', 'chooseHarbor'], 'sync',
    ]);
});

runTest('CPU.jsのroll判断public APIは専用境界へ委譲する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '..', 'js/CPU.js'), 'utf8');
    for (const name of ['chooseDiceCount', 'chooseReroll', 'chooseHarbor']) {
        assert.match(source, new RegExp(`${name}\\(game\\) \\{\\s*return this\\._withStableEvaluationSignature\\(game, \\(\\) =>\\s*CPURollDecision\\.${name}\\(this, game\\)\\s*\\);\\s*\\}`));
    }
});

runTest('駅と電波塔の振り直し評価は選び直した個数の実出目と収入を解決する', () => {
    const { CPU, GameManager, LANDMARK_NAMES, GAME_PHASES } = require('./helpers/runtime-loaders').loadCPURuntime();
    for (const difficulty of ['strong', 'expert']) {
        for (const useTwo of [false, true]) {
            const game = new GameManager(2);
            const player = game.currentPlayer();
            player.landmarks[LANDMARK_NAMES.STATION] = true;
            player.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
            game.rollDice();
            game.selectDiceCount(!useTwo, 4, 2);
            assert.strictEqual(game.phase, GAME_PHASES.REROLL_CONFIRM);
            const cpu = new CPU(difficulty);
            const results = [];
            cpu.chooseDiceCount = selection => {
                assert.strictEqual(selection.phase, GAME_PHASES.SELECT_DICE);
                assert.strictEqual(selection.usedReroll, true);
                return useTwo;
            };
            const score = clone => {
                if (clone.usedReroll) {
                    assert.strictEqual(clone.phase, GAME_PHASES.BUILD);
                    results.push(clone.lastDiceResult);
                    if (clone.lastDiceResult === 1) assert.strictEqual(clone.currentPlayer().coins, player.coins + 1);
                }
                return clone.lastDiceResult;
            };
            cpu._scoreStrongChoiceState = score;
            cpu._scoreExpertChoiceState = score;
            cpu.chooseReroll(game);
            assert.strictEqual(Math.min(...results), useTwo ? 2 : 1, difficulty);
            assert.strictEqual(Math.max(...results), useTwo ? 12 : 6, difficulty);
            assert.strictEqual(game.phase, GAME_PHASES.REROLL_CONFIRM);
            assert.strictEqual(game.lastDiceResult, useTwo ? 4 : 6);
        }
    }
});

runTest('多人数の簡易評価も振り直し後の個数で期待値を選ぶ', () => {
    const { CPU, GameManager, LANDMARK_NAMES, GAME_PHASES } = require('./helpers/runtime-loaders').loadCPURuntime();
    const game = new GameManager(4);
    const cpu = new CPU('strong');
    const player = game.currentPlayer();
    player.landmarks[LANDMARK_NAMES.STATION] = true;
    player.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    game.rollDice();
    game.selectDiceCount(false, 1);
    cpu.chooseDiceCount = selection => {
        assert.strictEqual(selection.phase, GAME_PHASES.SELECT_DICE);
        return true;
    };
    cpu._estimateRollScore = () => 4;
    cpu._expectedDiceScore = cpu._expectedDiceScoreWithHarbor = (_, two) => two ? 10 : 0;
    assert.strictEqual(cpu.chooseReroll(game), true);
    assert.strictEqual(game.lastDiceResult, 1);
});
