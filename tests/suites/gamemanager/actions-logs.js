const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

const runtime = loadGameRuntime();
const {
    GameManager,
    GAME_PHASES,
    GAME_ACTIONS,
    LOG_TYPES,
    GAME_PHASE_ACTIONS,
    GAME_ACTION_REGISTRY,
    PENDING_ACTION_SPECS,
    PENDING_ACTION_SPEC_BY_FIELD,
    PENDING_ACTION_SPEC_BY_ACTION,
    PENDING_IT_QUEUE_POLICY,
} = runtime;

runTest('GameManagerは構造化log件数を全対戦集計し表示専用logを除外する', () => {
    const game = new GameManager(2);
    assert.strictEqual(game.reviewSummary.complete, true);
    assert.strictEqual(game.reviewSummary.totalsComplete, true);
    assert.deepStrictEqual(
        Object.keys(game.reviewSummary.counts).sort(),
        Object.values(LOG_TYPES).slice().sort()
    );

    game.addLog(LOG_TYPES.GAIN, '表示文に金額を書かない収入', { gainAmount: 7 });
    game.addLog(LOG_TYPES.BUILD, '表示文に金額を書かない支出', { loseAmount: 3 });
    game.addLog(LOG_TYPES.SYSTEM, '表示専用', { review: false });

    assert.strictEqual(game.reviewSummary.counts[LOG_TYPES.GAIN], 1);
    assert.strictEqual(game.reviewSummary.counts[LOG_TYPES.BUILD], 1);
    assert.strictEqual(game.reviewSummary.counts[LOG_TYPES.SYSTEM], 0);
    assert.strictEqual(game.reviewSummary.totals.gain, 7);
    assert.strictEqual(game.reviewSummary.totals.lose, 3);
    assert.strictEqual(game.log.length, 3);
});

runTest('GameManagerは市場補充の施設名と同名枚数を進行ログへ表示する', () => {
    const game = new GameManager(2);
    const beforeSystemCount = game.reviewSummary.counts[LOG_TYPES.SYSTEM];
    assert.strictEqual(game.addMarketRefillLog(['森林', '森林', 'カフェ']), true);
    assert.strictEqual(game.log.at(-1).type, LOG_TYPES.SYSTEM);
    assert.strictEqual(game.log.at(-1).message, '🏪 市場補充：森林×2、カフェを公開');
    assert.strictEqual(game.reviewSummary.counts[LOG_TYPES.SYSTEM], beforeSystemCount);
    assert.strictEqual(game.addMarketRefillLog([]), false);
});

runTest('GameManagerは市場山札の残りわずかと山札切れを進行ログへ表示する', () => {
    const game = new GameManager(2);
    const beforeSystemCount = game.reviewSummary.counts[LOG_TYPES.SYSTEM];
    assert.strictEqual(game.addMarketDeckStatusLog('low', 10), true);
    assert.strictEqual(game.log.at(-1).message, '⚠️ 市場の山札は残り10枚です');
    assert.strictEqual(game.addMarketDeckStatusLog('empty', 0), true);
    assert.strictEqual(game.log.at(-1).message, '⚠️ 市場の山札がなくなりました');
    assert.strictEqual(game.reviewSummary.counts[LOG_TYPES.SYSTEM], beforeSystemCount);
    assert.strictEqual(game.addMarketDeckStatusLog('low', -1), false);
});

runTest('GAME_PHASE_ACTIONS は単純フェーズの許可actionを定義する', () => {
    assert.deepStrictEqual([...GAME_PHASE_ACTIONS[GAME_PHASES.ROLL]], [GAME_ACTIONS.ROLL_DICE]);
    assert.deepStrictEqual([...GAME_PHASE_ACTIONS[GAME_PHASES.SELECT_DICE]], [GAME_ACTIONS.SELECT_DICE]);
    assert.deepStrictEqual([...GAME_PHASE_ACTIONS[GAME_PHASES.REROLL_CONFIRM]], [GAME_ACTIONS.REROLL_DICE, GAME_ACTIONS.SKIP_REROLL]);
    assert.deepStrictEqual([...GAME_PHASE_ACTIONS[GAME_PHASES.HARBOR_CHOICE]], [GAME_ACTIONS.RESOLVE_HARBOR]);
    assert.deepStrictEqual([...GAME_PHASE_ACTIONS[GAME_PHASES.BUILD]], [GAME_ACTIONS.BUILD_CARD, GAME_ACTIONS.BUILD_LANDMARK, GAME_ACTIONS.NEXT_TURN, GAME_ACTIONS.UNDO_BUILD]);
});

runTest('GAME_ACTION metadata tables は外部変更できない frozen contract を持つ', () => {
    assert.ok(Object.isFrozen(GAME_ACTIONS), 'GAME_ACTIONS must be frozen');
    assert.ok(Object.isFrozen(GAME_PHASE_ACTIONS), 'GAME_PHASE_ACTIONS must be frozen');
    assert.ok(Object.isFrozen(GAME_ACTION_REGISTRY), 'GAME_ACTION_REGISTRY must be frozen');
    for (const [phase, actions] of Object.entries(GAME_PHASE_ACTIONS)) {
        assert.ok(Object.isFrozen(actions), `${phase} phase action list must be frozen`);
    }
    for (const [action, entry] of Object.entries(GAME_ACTION_REGISTRY)) {
        assert.ok(Object.isFrozen(entry), `${action} registry entry must be frozen`);
    }
});

runTest('GAME_ACTION_REGISTRY の phase metadata は allowed action contract と同期する', () => {
    const actions = Object.values(GAME_ACTIONS);
    assert.deepStrictEqual(Object.keys(GAME_ACTION_REGISTRY).sort(), actions.slice().sort());

    for (const [phase, phaseActions] of Object.entries(GAME_PHASE_ACTIONS)) {
        for (const action of phaseActions) {
            assert.strictEqual(GAME_ACTION_REGISTRY[action].phase, phase, `${action} phase metadata mismatch`);
        }
    }

    const pendingActions = [
        GAME_ACTIONS.RESOLVE_TV,
        GAME_ACTIONS.RESOLVE_BUSINESS,
        GAME_ACTIONS.RESOLVE_CLEANING,
        GAME_ACTIONS.RESOLVE_MOVER,
        GAME_ACTIONS.RESOLVE_RENOVATION,
        GAME_ACTIONS.RESOLVE_IT,
    ];
    for (const action of pendingActions) {
        assert.strictEqual(GAME_ACTION_REGISTRY[action].phase, GAME_PHASES.PENDING, `${action} must remain pending phase`);
        assert.ok(GAME_ACTION_REGISTRY[action].payloadKind.startsWith('resolve'), `${action} pending payload kind must be resolve*`);
    }

    const nonPendingPhaseActions = new Set(Object.values(GAME_PHASE_ACTIONS).flat());
    for (const action of actions) {
        if (pendingActions.includes(action)) continue;
        assert.ok(nonPendingPhaseActions.has(action), `${action} must be listed in GAME_PHASE_ACTIONS or pending action list`);
    }
});

runTest('PENDING_ACTION_SPECS は pending action registry と双方向に同期する', () => {
    const expectedFields = [
        'pendingTV',
        'pendingBusiness',
        'pendingCleaning',
        'pendingMover',
        'pendingRenovation',
    ];
    const expectedActions = [
        GAME_ACTIONS.RESOLVE_TV,
        GAME_ACTIONS.RESOLVE_BUSINESS,
        GAME_ACTIONS.RESOLVE_CLEANING,
        GAME_ACTIONS.RESOLVE_MOVER,
        GAME_ACTIONS.RESOLVE_RENOVATION,
    ];

    assert.ok(Object.isFrozen(PENDING_ACTION_SPECS), 'PENDING_ACTION_SPECS must be frozen');
    assert.deepStrictEqual(Array.from(PENDING_ACTION_SPECS, spec => spec.field), expectedFields);
    assert.deepStrictEqual(Array.from(PENDING_ACTION_SPECS, spec => spec.action), expectedActions);
    for (const spec of PENDING_ACTION_SPECS) {
        assert.ok(Object.isFrozen(spec), `${spec.field} pending action spec must be frozen`);
        assert.strictEqual(PENDING_ACTION_SPEC_BY_FIELD[spec.field], spec, `${spec.field} field map must point to the same spec`);
        assert.strictEqual(PENDING_ACTION_SPEC_BY_ACTION[spec.action], spec, `${spec.action} action map must point to the same spec`);
        assert.strictEqual(GAME_ACTION_REGISTRY[spec.action].phase, GAME_PHASES.PENDING, `${spec.action} registry phase must be pending`);
        assert.strictEqual(GAME_ACTION_REGISTRY[spec.action].payloadKind, spec.action, `${spec.action} payload kind must match action`);
    }
    assert.deepStrictEqual(Object.keys(PENDING_ACTION_SPEC_BY_FIELD), expectedFields);
    assert.deepStrictEqual(Object.keys(PENDING_ACTION_SPEC_BY_ACTION), expectedActions);
    assert.strictEqual(PENDING_IT_QUEUE_POLICY.action, GAME_ACTIONS.RESOLVE_IT);
    assert.strictEqual(PENDING_IT_QUEUE_POLICY.field, 'pendingIT');
    assert.strictEqual(GAME_ACTION_REGISTRY[PENDING_IT_QUEUE_POLICY.action].phase, GAME_PHASES.PENDING);
});

runTest('GAME_ACTION_REGISTRY entries は余分なmetadata keyを持たない', () => {
    const actionValues = Object.values(GAME_ACTIONS);
    assert.strictEqual(new Set(actionValues).size, actionValues.length, 'GAME_ACTIONS values must be unique');

    const allowedEntryKeys = ['action', 'phase', 'payloadKind', 'serverPayload', 'serverReplay', 'clientApply'];
    for (const [key, entry] of Object.entries(GAME_ACTION_REGISTRY)) {
        assert.strictEqual(entry.action, key, `${key} registry key/action mismatch`);
        assert.deepStrictEqual(Object.keys(entry), allowedEntryKeys, `${key} registry metadata keys changed`);
    }
});

runTest('GAME_ACTION_REGISTRY の payload metadata は固定schemaに従う', () => {
    const knownPayloadKinds = new Set([
        'rollDice',
        'selectDice',
        'rerollDice',
        'emptyObject',
        'resolveHarbor',
        'resolveTV',
        'resolveBusiness',
        'resolveCleaning',
        'resolveMover',
        'resolveRenovation',
        'resolveIT',
        'buildCard',
        'buildLandmark',
        'undoBuild',
    ]);
    const emptyPayloadActions = new Set([GAME_ACTIONS.SKIP_REROLL, GAME_ACTIONS.NEXT_TURN]);

    for (const action of Object.values(GAME_ACTIONS)) {
        const entry = GAME_ACTION_REGISTRY[action];
        assert.ok(Object.isFrozen(entry), `${action} registry entry must be frozen`);
        assert.strictEqual(entry.action, action, `${action} registry action must match key`);
        assert.ok(knownPayloadKinds.has(entry.payloadKind), `${action} unknown payloadKind: ${entry.payloadKind}`);
        assert.strictEqual(entry.serverPayload, true, `${action} serverPayload contract must be explicit`);
        assert.strictEqual(entry.serverReplay, true, `${action} serverReplay contract must be explicit`);
        assert.strictEqual(entry.clientApply, true, `${action} clientApply contract must be explicit`);
        if (entry.payloadKind === 'emptyObject') {
            assert.ok(emptyPayloadActions.has(action), `${action} is not allowed to use emptyObject payload metadata`);
        }
    }
});

runTest('GAME_ACTION_REGISTRY の payloadKind は空payload以外action名と一致する', () => {
    for (const action of Object.values(GAME_ACTIONS)) {
        const entry = GAME_ACTION_REGISTRY[action];
        if (entry.payloadKind === 'emptyObject') continue;
        assert.strictEqual(entry.payloadKind, action, `${action} payloadKind should match action for shared validator/apply routing`);
    }
});

runTest('allowedActions は phase と pending 状態から許可actionを返す', () => {
    const game = new GameManager(2);
    assert.deepStrictEqual([...game.allowedActions()].sort(), [GAME_ACTIONS.ROLL_DICE]);

    game.phase = GAME_PHASES.PENDING;
    game.pendingTV = 1;
    game.pendingMover = 1;
    assert.deepStrictEqual([...game.allowedActions()], [GAME_ACTIONS.RESOLVE_TV]);

    game.pendingIT = true;
    assert.deepStrictEqual([...game.allowedActions()], [GAME_ACTIONS.RESOLVE_IT]);

    game.pendingIT = false;
    game.phase = GAME_PHASES.BUILD;
    game.pendingTV = 0;
    game.pendingMover = 0;
    assert.deepStrictEqual(
        [...game.allowedActions()].sort(),
        [GAME_ACTIONS.BUILD_CARD, GAME_ACTIONS.BUILD_LANDMARK, GAME_ACTIONS.NEXT_TURN, GAME_ACTIONS.UNDO_BUILD].sort()
    );

    game.pendingIT = true;
    assert.deepStrictEqual(
        [...game.allowedActions()].sort(),
        [GAME_ACTIONS.BUILD_CARD, GAME_ACTIONS.BUILD_LANDMARK, GAME_ACTIONS.NEXT_TURN, GAME_ACTIONS.UNDO_BUILD].sort()
    );
    game.pendingIT = false;

    game.phase = GAME_PHASES.PENDING;
    assert.deepStrictEqual([...game.allowedActions()], []);

    game.phase = 'unknownPhase';
    assert.deepStrictEqual([...game.allowedActions()], []);
});

runTest('nextTurnでgame.logがリセットされ新ターンのエントリになる', () => {
    const game = new GameManager(2);
    game.rollDice(1);
    game.phase = 'build';
    const prevLog = [...game.log];
    assert.ok(prevLog.length > 0);

    game.nextTurn();

    assert.ok(!game.log.some(e => prevLog.includes(e) && !e.message.startsWith('👤')));
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.ok(game.log.some(e => e.message.startsWith('👤')));
});

// ===== LOG_TYPES / addLog 構造 =====
runTest('addLogエントリが{type,message}構造を持ちLOG_TYPESの値を使う', () => {
    const LOG_TYPES = runtime.LOG_TYPES;
    assert.ok(LOG_TYPES, 'LOG_TYPESがエクスポートされていない');
    const validTypes = new Set(Object.values(LOG_TYPES));
    const game = new GameManager(2);
    game.rollDice(1); // 🎲ダイス + 麦畑収入(gain)
    assert.ok(game.log.length > 0, 'ログが空');
    for (const entry of game.log) {
        assert.ok(typeof entry === 'object' && entry !== null, `エントリがオブジェクトでない: ${JSON.stringify(entry)}`);
        assert.ok(typeof entry.type === 'string', 'typeが文字列でない');
        assert.ok(typeof entry.message === 'string', 'messageが文字列でない');
        assert.ok(validTypes.has(entry.type), `未知のtype: ${entry.type}`);
    }
    assert.ok(game.log.some(e => e.type === LOG_TYPES.DICE), 'diceタイプがない');
    assert.ok(game.log.some(e => e.type === LOG_TYPES.GAIN), 'gainタイプがない');
});
