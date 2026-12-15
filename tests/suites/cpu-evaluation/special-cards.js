const assert = require('assert');
const { CPUEvaluation } = require('../../../js/cpuEvaluation');
const { runTest } = require('../../helpers/test-utils');
const { loadCPURuntime } = require('../../helpers/runtime-loaders');

runTest('CPU evaluation はランドマーク不足額とTV妨害価値をpureに計算する', () => {
    const costs = { station: 5, airport: 10 };
    const landmarkCost = name => costs[name];
    const target = {
        coins: 5,
        landmarks: { station: false, airport: false },
    };

    assert.strictEqual(
        CPUEvaluation.closestLandmarkShortfall(target, Object.keys(costs), landmarkCost),
        0
    );
    assert.strictEqual(
        CPUEvaluation.tvLandmarkDenialValue(target, 2, Object.keys(costs), landmarkCost, true),
        11
    );
    target.coins = 4;
    assert.strictEqual(
        CPUEvaluation.tvLandmarkDenialValue(target, 1, Object.keys(costs), landmarkCost, true),
        4.5
    );
    target.coins = 2;
    assert.strictEqual(
        CPUEvaluation.tvLandmarkDenialValue(target, 2, Object.keys(costs), landmarkCost, true),
        3.6
    );
    assert.strictEqual(
        CPUEvaluation.tvLandmarkDenialValue(target, 2, Object.keys(costs), landmarkCost, false),
        0
    );
    target.landmarks.station = true;
    target.landmarks.airport = true;
    assert.strictEqual(
        CPUEvaluation.closestLandmarkShortfall(target, Object.keys(costs), landmarkCost),
        0
    );
    assert.strictEqual(
        CPUEvaluation.tvLandmarkDenialValue(target, 2, Object.keys(costs), landmarkCost, true),
        0
    );
});

runTest('CPU本体のランドマーク妨害wrapperはpure evaluationへ完全委譲する', () => {
    const { CPU, GameManager, LANDMARK_NAMES, Player } = loadCPURuntime();
    const cpu = new CPU('expert', {
        expertBehaviorFlags: { tvLandmarkDenial: true },
    });
    const game = new GameManager(2);
    game.enabledLandmarks = new Set([LANDMARK_NAMES.STATION]);
    const target = game.players[1];
    target.coins = Player.landmarkCost(LANDMARK_NAMES.STATION);
    const amount = Math.min(5, target.coins);

    assert.strictEqual(
        cpu._closestLandmarkShortfall(target, game),
        CPUEvaluation.closestLandmarkShortfall(
            target,
            game.enabledLandmarks,
            Player.landmarkCost
        )
    );
    assert.strictEqual(
        cpu._tvLandmarkDenialValue(target, amount, game),
        CPUEvaluation.tvLandmarkDenialValue(
            target,
            amount,
            game.enabledLandmarks,
            Player.landmarkCost,
            true
        )
    );
});

runTest('CPU evaluation は特殊カードのpure価値計算を維持する', () => {
    const categories = { RESTAURANT: 'restaurant', SHOP: 'shop' };
    const effects = { FRENCHR: 'french', MEMBERBAR: 'member' };
    const player = { coins: 2, itVentureCoins: 2 };
    const targetA = {
        coins: 1,
        cards: [{ category: categories.RESTAURANT }, { category: categories.SHOP }],
        isDormant: () => false,
        builtLandmarkCount: () => 2,
    };
    const targetB = {
        coins: 4,
        cards: [{ category: categories.RESTAURANT }, { category: categories.SHOP }],
        isDormant: () => false,
        builtLandmarkCount: () => 3,
    };
    const game = { players: [player, targetA, targetB] };

    assert.strictEqual(CPUEvaluation.publisherValue(game, player, categories), 4.5);
    assert.strictEqual(CPUEvaluation.itStartupValue(game, player), 4.5);
    assert.strictEqual(CPUEvaluation.itStartupValue(game, player, true), 6.75);
    assert.strictEqual(
        CPUEvaluation.conditionalRedValue({ effect: effects.FRENCHR, income: 5 }, game, player, effects, card => card.income),
        10
    );
    assert.strictEqual(CPUEvaluation.loanBurdenValue(3), -7.5);
});

runTest('CPU evaluation はCleaning価値特徴量を既存走査順でfrozen投影する', () => {
    const calls = [];
    const selfCard = { id: 'self', name: 'パン屋' };
    const otherCard = { id: 'other', name: 'パン屋' };
    const skippedCard = { id: 'skip', name: 'コンビニ' };
    const dormantCard = { id: 'dormant', name: 'パン屋' };
    const current = { id: 'current', cards: [selfCard, skippedCard] };
    const opponent = { id: 'opponent', cards: [otherCard, dormantCard] };
    const features = CPUEvaluation.expertV2SimpleCleaningFeatures(
        'パン屋',
        current,
        [current, opponent],
        {
            minorCards(player) {
                calls.push('cards:' + player.id);
                return player.cards;
            },
            isDormant(player, card) {
                calls.push('dormant:' + player.id + ':' + card.id);
                return card === dormantCard;
            },
            ownedCardValue(card, player) {
                calls.push('value:' + player.id + ':' + card.id);
                return card === selfCard ? 0.1 : 4;
            },
        }
    );

    assert.deepStrictEqual(features, { opponentValue: 4, selfValue: 0.2 });
    assert.ok(Object.isFrozen(features));
    assert.strictEqual(CPUEvaluation.expertV2SimpleCleaningScore(features), 3.76);
    assert.deepStrictEqual(calls, [
        'cards:current', 'dormant:current:self', 'value:current:self',
        'cards:opponent', 'dormant:opponent:other', 'value:opponent:other',
        'dormant:opponent:dormant',
    ]);
});

runTest('CPU本体のCleaning価値wrapperはpure featureと既存callback順を維持する', () => {
    const { CPU } = loadCPURuntime();
    const cpu = new CPU('expert');
    const calls = [];
    const selfCard = { id: 'self', name: 'パン屋' };
    const otherCard = { id: 'other', name: 'パン屋' };
    const current = {
        getMinorCards() { calls.push('cards:self'); return [selfCard]; },
        isDormant(card) { calls.push('dormant:self:' + card.id); return false; },
    };
    const opponent = {
        getMinorCards() { calls.push('cards:other'); return [otherCard]; },
        isDormant(card) { calls.push('dormant:other:' + card.id); return false; },
    };
    const game = {
        players: [current, opponent],
        currentPlayer() { calls.push('current'); return current; },
    };
    cpu._ownedCardValue = (card, runtime, player) => {
        calls.push('value:' + (player === current ? 'self' : 'other') + ':' + card.id);
        assert.strictEqual(runtime, game);
        return player === current ? 2 : 5;
    };

    assert.strictEqual(cpu._scoreExpertV2SimpleCleaningValue(game, 'パン屋'), 2.6);
    assert.deepStrictEqual(calls, [
        'current', 'cards:self', 'dormant:self:self', 'value:self:self',
        'cards:other', 'dormant:other:other', 'value:other:other',
    ]);
});

runTest('CPU evaluation はMover価値候補を既存走査順でfrozen投影する', () => {
    const calls = [];
    const card = { id: 'mover-card' };
    const current = { id: 'current', cards: [card] };
    const targetA = { id: 'a', gift: 2, built: 1 };
    const targetB = { id: 'b', gift: 0, built: 4 };
    const game = { players: [current, targetA, targetB] };
    const features = CPUEvaluation.moverValueFeatures(game, current, {
        minorCards(player) {
            calls.push('cards:' + player.id);
            return player.cards;
        },
        ownedCardValue(value, owner) {
            calls.push('owned:' + value.id + ':' + owner.id);
            return 3;
        },
        receivedCardValue(value, target) {
            calls.push('received:' + value.id + ':' + target.id);
            return target.gift;
        },
        builtLandmarkCount(target) {
            calls.push('built:' + target.id);
            return target.built;
        },
        isDormant(owner, value) {
            calls.push('dormant:' + owner.id + ':' + value.id);
            return true;
        },
    });

    assert.strictEqual(features.opponentCount, 2);
    assert.strictEqual(features.candidates.length, 2);
    assert.ok(Object.isFrozen(features));
    assert.ok(Object.isFrozen(features.candidates));
    assert.ok(Object.isFrozen(features.candidates[0]));
    assert.ok(Math.abs(CPUEvaluation.moverValue(features) - 2.6) < 1e-12);
    assert.deepStrictEqual(calls, [
        'cards:current',
        'owned:mover-card:current', 'received:mover-card:a', 'built:a', 'dormant:current:mover-card',
        'owned:mover-card:current', 'received:mover-card:b', 'built:b', 'dormant:current:mover-card',
    ]);
    assert.strictEqual(CPUEvaluation.moverValue({ candidates: [], opponentCount: 1 }), 0);
});

runTest('CPU本体のMover価値wrapperはpure featureと既存callback順を維持する', () => {
    const { CPU } = loadCPURuntime();
    const cpu = new CPU('expert');
    const calls = [];
    const card = { id: 'owned' };
    const current = {
        id: 'current',
        getMinorCards() { calls.push('cards'); return [card]; },
        isDormant(value) { calls.push('dormant:' + value.id); return true; },
    };
    const target = {
        id: 'target',
        builtLandmarkCount() { calls.push('built'); return 2; },
    };
    const game = { players: [current, target] };
    cpu._ownedCardValue = (value, runtime, owner) => {
        assert.strictEqual(runtime, game);
        assert.strictEqual(owner, current);
        calls.push('owned:' + value.id);
        return 1;
    };
    cpu._receivedCardValue = (value, runtime, owner) => {
        assert.strictEqual(runtime, game);
        assert.strictEqual(owner, target);
        calls.push('received:' + value.id);
        return 1;
    };

    assert.ok(Math.abs(cpu._estimateMoverValue(game, current) - 3.7) < 1e-12);
    assert.deepStrictEqual(calls, [
        'cards', 'owned:owned', 'received:owned', 'built', 'dormant:owned',
    ]);
});

runTest('CPU本体の特殊カード評価wrapperはpure evaluationへ同値委譲する', () => {
    const { CPU, GameManager, createCardByName, CARD_CATEGORIES, CARD_EFFECTS } = loadCPURuntime();
    const cpu = new CPU('expert');
    const game = new GameManager(3);
    const player = game.currentPlayer();
    const target = game.players[1];
    target.coins = 12;
    target.cards.push(createCardByName('カフェ'), createCardByName('コンビニ'));
    target.landmarks['駅'] = true;
    target.landmarks['ショッピングモール'] = true;
    player.itVentureCoins = 2;
    player.coins = 2;
    const french = createCardByName('高級フレンチ');

    assert.strictEqual(
        cpu._estimatePublisherValue(game, player),
        CPUEvaluation.publisherValue(game, player, CARD_CATEGORIES)
    );
    assert.strictEqual(
        cpu._estimateItStartupValue(game, player, true),
        CPUEvaluation.itStartupValue(game, player, true)
    );
    assert.strictEqual(
        cpu._estimateConditionalRedValue(french, game, player),
        CPUEvaluation.conditionalRedValue(french, game, player, CARD_EFFECTS, GameManager.calcCardIncome)
    );
    assert.strictEqual(cpu._estimateLoanBurdenValue(player, 2), CPUEvaluation.loanBurdenValue(2));
});

runTest('CPU evaluationは最強TV対象scoreの妨害係数をpureに合成する', () => {
    assert.strictEqual(CPUEvaluation.v2SimpleTvTargetScore({
        beforeShortfall: 0,
        coins: 10,
        steal: 5,
        builtLandmarkCount: 2,
        remainingLandmarkCosts: [10, 20],
    }), 32);
    assert.ok(Math.abs(CPUEvaluation.v2SimpleTvTargetScore({
        beforeShortfall: 2,
        coins: 8,
        steal: 2,
        builtLandmarkCount: 0,
        remainingLandmarkCosts: [10],
    }) - 10.4) < 1e-9);
    assert.ok(Math.abs(CPUEvaluation.v2SimpleTvTargetScore({
        beforeShortfall: 0,
        coins: 3,
        steal: 3,
        builtLandmarkCount: 1,
        remainingLandmarkCosts: [],
    }) - 9.1) < 1e-9);
});
