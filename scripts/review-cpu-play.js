'use strict';

// Small paired diagnostic. Do not use these results to select a model.
const { createPlayers, createRng, loadRuntime, simulateGame } = require('./selfplay');

function choiceName(proposal) {
    if (!proposal) return 'パス';
    return proposal.data.cardName || proposal.data.name;
}

// Compare the two policies on the same pre-purchase position. These extra
// choices must not consume the real match's dice or policy RNG.
function comparePosition(runtime, pair, game, stock, seed) {
    const original = runtime.Math.random;
    try {
        const choices = pair.map(cpu => {
            runtime.Math.random = createRng(seed);
            return choiceName(cpu.chooseBuildAction(game, stock));
        });
        const player = game.currentPlayer();
        const missing = [...game.enabledLandmarks].filter(name => !player.landmarks[name]);
        const win = missing.length === 1 && runtime.Player.landmarkCost(missing[0]) <= player.coins;
        return { choices, win, missed: win && choices.some(name => name !== missing[0]) };
    } finally {
        runtime.Math.random = original;
    }
}

function summarize(runtime, count, difficulty, { firstSeed = 701, games = 16 } = {}) {
    if (!Number.isSafeInteger(firstSeed) || !Number.isSafeInteger(games) || games <= 0 || games % count !== 0) {
        throw new RangeError('Use an integer seed and complete seat rotations');
    }
    const cards = new Map();
    const firstDecisions = {};
    const paired = difficulty === 'strong'
        ? { total: 0, same: 0, early: 0, earlySame: 0, winning: 0, missed: 0, differences: {} } : null;
    const firstCards = {};
    const firstLandmarks = {};
    let wins = 0;
    let turns = 0;
    let variety = 0;
    let passes = 0;
    let choices = 0;
    for (let i = 0; i < games; i++) {
        const seat = i % count;
        const seed = firstSeed + Math.floor(i / count);
        const dice = createRng(seed + 10000);
        const rollQueue = Array.from({ length: 5000 }, () => 1 + Math.floor(6 * dice()));
        const difficulties = Array(count).fill('normal');
        difficulties[seat] = difficulty;
        const buildStats = difficulties.map(() => ({ total: 0, pass: 0, firstDecision: null, cards: {}, landmarks: {} }));
        const pair = paired && ['strong', 'expert'].map(level => {
            const lineup = difficulties.slice();
            lineup[seat] = level;
            return createPlayers(runtime, lineup, { cpuPurpose: 'live' })[seat];
        });
        function observeBuild(game, stock) {
            if (!pair || game.currentPlayerIndex !== seat) return;
            const index = buildStats[seat].total;
            const comparison = comparePosition(runtime, pair, game, stock, seed * 10000 + seat * 1000 + index);
            const [strong, expert] = comparison.choices;
            paired.total++;
            paired.same += Number(strong === expert);
            paired.winning += Number(comparison.win);
            paired.missed += Number(comparison.missed);
            if (index < 3) {
                paired.early++;
                paired.earlySame += Number(strong === expert);
            }
            if (strong !== expert) {
                const key = strong + ' / ' + expert;
                paired.differences[key] = (paired.differences[key] || 0) + 1;
            }
        }
        const result = simulateGame({ runtime, difficulties, seed, rollQueue, buildStats, cpuPurpose: 'live', observeBuild });
        if (result.exhausted || result.winner < 0 || !rollQueue.length) {
            throw new Error(JSON.stringify({ count, difficulty, seat, seed, turns: result.turns }));
        }
        wins += Number(result.winner === seat);
        turns += result.turns;
        const stats = buildStats[seat];
        if (!stats.firstDecision) throw new Error('Missing initial build decision');
        firstDecisions[stats.firstDecision] = (firstDecisions[stats.firstDecision] || 0) + 1;
        // recordBuildStat inserts each name on the first purchase.
        const firstCard = Object.keys(stats.cards)[0] || 'なし';
        const firstLandmark = Object.keys(stats.landmarks)[0] || 'なし';
        firstCards[firstCard] = (firstCards[firstCard] || 0) + 1;
        firstLandmarks[firstLandmark] = (firstLandmarks[firstLandmark] || 0) + 1;
        choices += stats.total;
        passes += stats.pass;
        variety += Object.keys(stats.cards).length;
        for (const [name, amount] of Object.entries(stats.cards)) {
            cards.set(name, (cards.get(name) || 0) + amount);
        }
    }
    return {
        count, difficulty, games, wins, meanTurns: turns / games, meanTypes: variety / games,
        passes, choices, firstCards, firstLandmarks, firstDecisions, paired,
        topPurchases: [...cards].sort((a, b) => b[1] - a[1]).slice(0, 3),
    };
}

if (require.main === module) {
    const runtime = loadRuntime({ includeRL: false });
    for (const count of [2, 4]) {
        for (const difficulty of ['weak', 'normal', 'strong', 'expert']) {
            console.log(JSON.stringify(summarize(runtime, count, difficulty)));
        }
    }
}

module.exports = { comparePosition, summarize };
