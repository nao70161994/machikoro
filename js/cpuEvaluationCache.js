const CPU_EVALUATION_CACHE_LIMIT = 16;
const activeSignatureScopes = new WeakMap();

function computeSignature(target, game) {
    if (target && typeof target._profileCount === 'function') {
        target._profileCount('evaluationSignature');
    }
    return CPUEvaluationCache.signature(game);
}

const CPUEvaluationCache = Object.freeze({
    signature(game) {
        if (!game || !Array.isArray(game.players)) return "";
        const enabled = game.enabledLandmarks ? [...game.enabledLandmarks].sort().join(',') : '';
        const players = game.players.map(player => {
            const landmarks = Player.landmarkNames().map(name => player.landmarks[name] ? '1' : '0').join('');
            const cards = player.cards.map((card, index) => `${card.name}:${player.isDormant(card) ? 1 : 0}:${index}`).join('|');
            return `${player.coins}/${player.itVentureCoins}/${landmarks}/${cards}`;
        }).join('||');
        return `${game.currentPlayerIndex}|${game.phase}|${enabled}|${players}`;
    },

    entry(target, cacheKey, game, factory, limit = CPU_EVALUATION_CACHE_LIMIT) {
        const scope = activeSignatureScopes.get(target);
        const signature = scope && scope.game === game
            ? scope.signature
            : computeSignature(target, game);
        let store = target[cacheKey];
        if (!store) {
            store = new Map();
            target[cacheKey] = store;
        }
        let entry = store.get(signature);
        if (!entry) {
            entry = factory(signature);
            store.set(signature, entry);
            if (store.size > limit) {
                const oldestKey = store.keys().next().value;
                if (oldestKey !== undefined) store.delete(oldestKey);
            }
        }
        return entry;
    },

    rollEntry(cpu, game) {
        return cpu._signatureCache("_cachedRollEvaluation", game, signature => ({
            signature,
            rollScores: Object.create(null),
            expectedDiceScores: Object.create(null),
            expectedDiceScoresWithHarbor: Object.create(null),
        }));
    },

    stateEntry(cpu, game) {
        return cpu._signatureCache("_cachedStateEvaluation", game, signature => ({
            signature,
            playerTurnValues: Object.create(null),
            playerTurnScorePairs: Object.create(null),
            stableIncomes: Object.create(null),
            progressIncomes: Object.create(null),
            winDistances: Object.create(null),
            redPressures: Object.create(null),
            opponentThreats: Object.create(null),
            purchasePlanValues: Object.create(null),
        }));
    },

    rollScore(cpu, game, dice) {
        const cache = cpu._rollEvaluationCache(game);
        if (!(dice in cache.rollScores)) {
            cache.rollScores[dice] = cpu._estimateRollScore(game, dice);
        }
        return cache.rollScores[dice];
    },

    withStableSignature(target, game, fn) {
        if (!target || !game || typeof fn !== 'function') return fn();
        const previous = activeSignatureScopes.get(target);
        activeSignatureScopes.set(target, {
            game,
            signature: computeSignature(target, game),
        });
        try {
            return fn();
        } finally {
            if (previous) activeSignatureScopes.set(target, previous);
            else activeSignatureScopes.delete(target);
        }
    },
});

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { CPUEvaluationCache, CPU_EVALUATION_CACHE_LIMIT };
}
