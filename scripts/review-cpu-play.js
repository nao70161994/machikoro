'use strict';

// Small paired diagnostic. Do not use these results to select a model.
const { createRng, loadRuntime, simulateGame } = require('./selfplay');

function summarize(runtime, count, difficulty) {
    const games = 16;
    const cards = new Map();
    const firstCards = {};
    const firstLandmarks = {};
    let wins = 0;
    let turns = 0;
    let variety = 0;
    let passes = 0;
    let choices = 0;
    for (let i = 0; i < games; i++) {
        const seat = i % count;
        const seed = 701 + Math.floor(i / count);
        const dice = createRng(seed + 10000);
        const rollQueue = Array.from({ length: 5000 }, () => 1 + Math.floor(6 * dice()));
        const difficulties = Array(count).fill('normal');
        difficulties[seat] = difficulty;
        const buildStats = difficulties.map(() => ({ total: 0, pass: 0, cards: {}, landmarks: {} }));
        const result = simulateGame({ runtime, difficulties, seed, rollQueue, buildStats, cpuPurpose: 'live' });
        if (result.exhausted || result.winner < 0 || !rollQueue.length) {
            throw new Error(JSON.stringify({ count, difficulty, seat, seed, turns: result.turns }));
        }
        wins += Number(result.winner === seat);
        turns += result.turns;
        const stats = buildStats[seat];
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
        passes, choices, firstCards, firstLandmarks,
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
