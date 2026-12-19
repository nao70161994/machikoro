const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

const {
    GameManager,
    GAME_PHASES,
    GAME_ACTIONS,
    LOG_TYPES,
    PENDING_IT_QUEUE_POLICY,
} = loadGameRuntime();

function plainPendingState(game) {
    return {
        pendingTV: game.pendingTV,
        pendingBusiness: game.pendingBusiness,
        pendingCleaning: game.pendingCleaning,
        pendingMover: game.pendingMover,
        pendingRenovation: game.pendingRenovation,
        pendingIT: game.pendingIT,
    };
}

runTest('pendingActionsFor は pending field を解決順descriptorとして返す', () => {
    const plain = value => JSON.parse(JSON.stringify(value));
    const game = new GameManager(2);
    assert.deepStrictEqual(plain(GameManager.pendingActionsFor(null)), []);
    assert.deepStrictEqual(plain(game.pendingActions()), []);

    game.phase = GAME_PHASES.PENDING;
    game.pendingTV = 2;
    game.pendingBusiness = 1;
    game.pendingMover = 1;
    assert.deepStrictEqual(plain(game.pendingActions()), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV', count: 2 },
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness', count: 1 },
        { action: GAME_ACTIONS.RESOLVE_MOVER, field: 'pendingMover', count: 1 },
    ]);

    game.pendingIT = true;
    assert.deepStrictEqual(plain(PENDING_IT_QUEUE_POLICY), {
        field: 'pendingIT',
        action: GAME_ACTIONS.RESOLVE_IT,
        queued: false,
        reason: PENDING_IT_QUEUE_POLICY.reason,
    });
    assert.deepStrictEqual(plain(game.pendingActions()), [
        { action: GAME_ACTIONS.RESOLVE_IT, field: 'pendingIT', count: 1 },
    ]);
    assert.deepStrictEqual(plain(GameManager.serializedPendingActionsFor(game)), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness' },
        { action: GAME_ACTIONS.RESOLVE_MOVER, field: 'pendingMover' },
    ]);

    game.pendingIT = false;
    game.phase = GAME_PHASES.BUILD;
    game.pendingTV = 1;
    assert.deepStrictEqual(plain(game.pendingActions()), []);
});

runTest('pendingActions queue は action/field 不一致entryを捨ててfieldから補修する', () => {
    const game = new GameManager(2);
    game.phase = GAME_PHASES.PENDING;
    game.pendingTV = 1;
    game.pendingActionQueue = [{ action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingTV' }];

    const pending = GameManager.pendingActionsFor(game);

    assert.deepStrictEqual(Array.from(pending.map(entry => entry.action)), [GAME_ACTIONS.RESOLVE_TV]);
});

runTest('pendingActions queue は互換fieldとdual-writeされる', () => {
    const plain = value => JSON.parse(JSON.stringify(value));
    const game = new GameManager(2);
    game.phase = GAME_PHASES.PENDING;

    assert.strictEqual(game._enqueuePendingAction('pendingTV'), true);
    assert.strictEqual(game._enqueuePendingAction('pendingTV'), true);
    assert.strictEqual(game._enqueuePendingAction('pendingBusiness'), true);
    assert.strictEqual(game.pendingTV, 2);
    assert.strictEqual(game.pendingBusiness, 1);
    assert.deepStrictEqual(plain(game.pendingActionQueue), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness' },
    ]);
    assert.deepStrictEqual(plain(game.pendingActions()), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV', count: 2 },
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness', count: 1 },
    ]);

    assert.strictEqual(game._consumePendingAction('pendingTV'), true);
    assert.strictEqual(game.pendingTV, 1);
    assert.deepStrictEqual(plain(game.pendingActionQueue), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness' },
    ]);

    game.pendingActionQueue = [];
    assert.deepStrictEqual(plain(game.pendingActions()), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV', count: 1 },
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness', count: 1 },
    ]);
    assert.deepStrictEqual(plain(game.pendingActionQueue), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness' },
    ]);
    game.rebuildPendingActionsFromFields();
    assert.deepStrictEqual(plain(game.pendingActionQueue), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness' },
    ]);
});

runTest('clearPendingField は対象fieldだけをqueueから除き残り順序を保つ', () => {
    const plain = value => JSON.parse(JSON.stringify(value));
    const game = new GameManager(2);
    game.phase = GAME_PHASES.PENDING;
    game.pendingActionQueue = [
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness' },
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_MOVER, field: 'pendingMover' },
    ];
    game.pendingBusiness = 1;
    game.pendingTV = 1;
    game.pendingMover = 1;

    assert.strictEqual(game.clearPendingField('pendingBusiness'), true);

    assert.strictEqual(game.pendingBusiness, 0);
    assert.strictEqual(game.phase, GAME_PHASES.PENDING);
    assert.deepStrictEqual(plain(game.pendingActionQueue), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
        { action: GAME_ACTIONS.RESOLVE_MOVER, field: 'pendingMover' },
    ]);
    assert.deepStrictEqual(plain(game.pendingActions()), [
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV', count: 1 },
        { action: GAME_ACTIONS.RESOLVE_MOVER, field: 'pendingMover', count: 1 },
    ]);
});

runTest('pendingActions queue は先頭のpendingだけを解決可能にする', () => {
    const game = new GameManager(2);
    game.phase = GAME_PHASES.PENDING;
    game.pendingActionQueue = [
        { action: GAME_ACTIONS.RESOLVE_BUSINESS, field: 'pendingBusiness' },
        { action: GAME_ACTIONS.RESOLVE_TV, field: 'pendingTV' },
    ];
    game.pendingBusiness = 1;
    game.pendingTV = 1;

    assert.deepStrictEqual([...game.allowedActions()], [GAME_ACTIONS.RESOLVE_BUSINESS]);
    assert.strictEqual(GameManager.canResolvePendingField(game, 'pendingTV'), false);
    assert.strictEqual(game._consumePendingAction('pendingTV'), false);
    assert.strictEqual(game.pendingTV, 1);

    assert.strictEqual(game._consumePendingAction('pendingBusiness'), true);
    assert.deepStrictEqual([...game.allowedActions()], [GAME_ACTIONS.RESOLVE_TV]);
});

runTest('resetPendingState と resetTurnState は共通turn fieldを初期化する', () => {
    const game = new GameManager(2);
    game.pendingTV = 1;
    game.pendingBusiness = 1;
    game.pendingCleaning = 1;
    game.pendingMover = 1;
    game.pendingRenovation = 1;
    game.pendingIT = true;
    game.resetPendingState();
    assert.deepStrictEqual(plainPendingState(game), {
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
    });

    game.log = [{ type: LOG_TYPES.SYSTEM, message: 'old' }];
    game.lastDiceResult = 8;
    game.lastDice1 = 4;
    game.lastDice2 = 4;
    game.pendingTunaDice = [3, 4];
    game.builtThisTurn = true;
    game.usedReroll = true;
    game.pendingTV = 1;
    game.hadAmusementParkAtRoll = true;

    game.resetTurnState({ clearLog: true });
    assert.strictEqual(game.log.length, 0);
    assert.strictEqual(game.lastDiceResult, 8);
    assert.strictEqual(game.lastDice1, 4);
    assert.strictEqual(game.lastDice2, 4);
    assert.strictEqual(game.pendingTunaDice[0], 3);
    assert.strictEqual(game.pendingTunaDice[1], 4);
    assert.strictEqual(game.builtThisTurn, false);
    assert.strictEqual(game.usedReroll, false);
    assert.strictEqual(game.pendingTV, 0);
    assert.strictEqual(game.hadAmusementParkAtRoll, false);

    game.resetTurnState({ clearDice: true });
    assert.strictEqual(game.lastDiceResult, 0);
    assert.strictEqual(game.lastDice1, 0);
    assert.strictEqual(game.lastDice2, 0);
    assert.strictEqual(game.pendingTunaDice, null);
});

runTest('pending解決は対応pendingが無ければ副作用を出さない', () => {
    const game = new GameManager(2);
    game.phase = GAME_PHASES.BUILD;
    game.players[0].coins = 3;
    game.players[1].coins = 5;

    assert.strictEqual(game.resolveTV(1), false);
    assert.strictEqual(game.players[0].coins, 3);
    assert.strictEqual(game.players[1].coins, 5);
});
