'use strict';

const assert = require('assert');
const SavedGameValidation = require('../js/savedGameValidation');
const { runTest } = require('./helpers/test-utils');

function makeValidator() {
    const cards = [
        { id: 'wheat_field', name: '麦畑', category: 'minor' },
        { id: 'bakery', name: 'パン屋', category: 'minor' },
        { id: 'stadium', name: 'スタジアム', category: 'major' },
    ];
    return SavedGameValidation.createValidator({
        isKnownCardName: name => ['麦畑', 'パン屋', 'スタジアム'].includes(name),
        isKnownLandmarkName: name => ['駅', 'ショッピングモール', '遊園地', '電波塔', '役所'].includes(name),
        isMajorCardName: name => name === 'スタジアム',
        cardNameById: { wheat_field: '麦畑', bakery: 'パン屋' },
        yakushoName: '役所',
        inventoryValidator: require('../js/snapshotInventoryValidation').createValidator({
            cards,
            initialPlayerCardNames: ['麦畑', 'パン屋'],
            isMajorCard: card => card.category === 'major',
            getInitialCardStock: (card, playerCount) => card.category === 'major' ? playerCount : 6,
        }),
    });
}

function makeState(overrides = {}) {
    return Object.assign({
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: { 駅: false } },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
        currentPlayerIndex: 0,
        phase: 'build',
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingActions: [],
        shopStock: { wheat_field: 4, パン屋: 0 },
        enabledCardsList: ['麦畑'],
        enabledLandmarksList: ['駅', 'ショッピングモール'],
    }, overrides);
}

runTest('saved game validatorは旧card IDと現在名を同じ在庫名へ解決する', () => {
    const validator = makeValidator();
    assert.strictEqual(validator.savedShopStockNameFromKey('wheat_field'), '麦畑');
    assert.strictEqual(validator.savedShopStockNameFromKey('パン屋'), 'パン屋');
    assert.strictEqual(validator.savedShopStockNameFromKey('unknown'), null);
});

runTest('saved game validatorは現行保存shapeと旧CPU設定を保持する', () => {
    const validator = makeValidator();
    const state = makeState();
    assert.strictEqual(validator.isValidSavedGameState(state), true);
    assert.deepStrictEqual(SavedGameValidation.normalizeCpuSettings({
        players: state.players,
        cpuSettings: ['strong'],
    }), [
        { type: 'cpu', difficulty: 'strong' },
        { type: 'cpu', difficulty: 'normal' },
    ]);
    assert.deepStrictEqual(SavedGameValidation.normalizeCpuSettings({
        players: state.players,
        cpuSettings: [{ difficulty: 'rl', modelId: 'legacy-model' }, null],
    }), [
        { type: 'cpu', difficulty: 'rl', rlModelId: 'legacy-model' },
        null,
    ]);
});

runTest('saved game validatorは欠落した市場在庫を人数・所持数・custom setから再構築する', () => {
    const cards = [
        { id: 'wheat_field', name: '麦畑', category: 'minor' },
        { id: 'bakery', name: 'パン屋', category: 'minor' },
        { id: 'stadium', name: 'スタジアム', category: 'major' },
    ];
    const options = {
        cards,
        initialPlayerCardNames: ['麦畑', 'パン屋'],
        getInitialCardStock: (card, playerCount) => card.category === 'major' ? playerCount : 6,
    };
    const twoPlayer = makeState({
        enabledCardsList: cards.map(card => card.name),
        players: [
            { name: 'P1', cards: ['麦畑', 'パン屋', '麦畑', 'スタジアム'] },
            { name: 'P2', cards: ['麦畑', 'パン屋'] },
        ],
    });
    assert.deepStrictEqual(
        SavedGameValidation.reconstructMissingShopStock(twoPlayer, options),
        { 麦畑: 5, パン屋: 6, スタジアム: 1 }
    );

    const tenPlayer = makeState({
        enabledCardsList: ['麦畑'],
        players: Array.from({ length: 10 }, (_, index) => ({
            name: `P${index + 1}`,
            cards: ['麦畑', 'パン屋'].concat(index < 6 ? ['麦畑'] : []),
        })),
    });
    assert.deepStrictEqual(
        SavedGameValidation.reconstructMissingShopStock(tenPlayer, options),
        { 麦畑: 0, パン屋: 0, スタジアム: 0 }
    );
});

runTest('saved game validatorは既存の不正保存境界をfail closedにする', () => {
    const validator = makeValidator();
    const cases = [
        null,
        makeState({ currentPlayerIndex: 2 }),
        makeState({ phase: 'unknown' }),
        makeState({ pendingBusiness: 1, pendingActions: [] }),
        makeState({ pendingBusiness: 1, pendingActions: [{ field: 'pendingBusiness', action: 'resolveTV' }] }),
        makeState({ phase: 'build', pendingIT: true }),
        makeState({ pendingTunaDice: [0, 7] }),
        makeState({ enabledCardsList: ['unknown'] }),
        makeState({ shopStock: { パン屋: 1 }, enabledCardsList: ['麦畑'] }),
        makeState({ players: [
            { name: 'P1', coins: 3.5, cards: [], dormantIndices: [], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ] }),
        makeState({ players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [0, 0], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ] }),
        makeState({ players: [
            { name: 'P1', coins: 3, cards: ['スタジアム'], dormantIndices: [0], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ] }),
    ];
    for (const value of cases) assert.strictEqual(validator.isValidSavedGameState(value), false);
});

runTest('saved game validatorは駅と電波塔の振り直し保留状態を検証する', () => {
    const validator = makeValidator();
    const validReroll = makeState({
        phase: 'selectDice',
        usedReroll: true,
        lastDice1: 0,
        lastDice2: 0,
        lastDiceResult: 0,
        pendingRadioTowerReroll: { dice1: 4, dice2: 4, result: 8 },
        enabledLandmarksList: ['駅', '電波塔'],
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: { 駅: true, 電波塔: true } },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
    });
    assert.strictEqual(validator.isValidSavedGameState(validReroll), true);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        ...validReroll,
        pendingRadioTowerReroll: { dice1: 6, dice2: 0, result: 6 },
    })), true);

    for (const invalidReroll of [
        { dice1: 99, dice2: 4, result: 103 },
        { dice1: 4, dice2: 4, result: 7 },
        { dice1: 4, dice2: -1, result: 3 },
    ]) {
        assert.strictEqual(validator.isValidSavedGameState(makeState({
            ...validReroll,
            pendingRadioTowerReroll: invalidReroll,
        })), false);
    }
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        ...validReroll,
        phase: 'build',
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        ...validReroll,
        usedReroll: false,
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        ...validReroll,
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: { 駅: true, 電波塔: false } },
            validReroll.players[1],
        ],
    })), false);
});

runTest('saved game validatorはpending件数をserver snapshotと同じ50件へ制限する', () => {
    const validator = makeValidator();
    const pendingTV = Array.from({ length: 50 }, () => ({
        field: 'pendingTV',
        action: 'resolveTV',
    }));
    assert.strictEqual(SavedGameValidation.maxPendingCount, 50);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        phase: 'pending',
        pendingTV: 50,
        pendingActions: pendingTV,
    })), true);
    for (const state of [
        makeState({ phase: 'pending', pendingTV: 51, pendingActions: undefined }),
        makeState({ phase: 'pending', pendingTV: 26, pendingBusiness: 25, pendingActions: undefined }),
        makeState({ phase: 'pending', pendingTV: 51, pendingActions: pendingTV.concat(pendingTV[0]) }),
        makeState({ phase: 'build', pendingTV: 1, pendingActions: [{ field: 'pendingTV', action: 'resolveTV' }] }),
    ]) {
        assert.strictEqual(validator.isValidSavedGameState(state), false);
    }
});

runTest('saved game validatorはpending phaseをIT単独か通常pendingのどちらかに限定する', () => {
    const validator = makeValidator();
    const legacyNumericPending = makeState({ phase: 'pending', pendingTV: 1 });
    delete legacyNumericPending.pendingActions;
    const mixedPending = makeState({ phase: 'pending', pendingIT: true, pendingTV: 1 });
    delete mixedPending.pendingActions;
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        phase: 'pending',
        pendingIT: true,
    })), true);
    assert.strictEqual(validator.isValidSavedGameState(legacyNumericPending), true);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        phase: 'pending',
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(mixedPending), false);
});

runTest('saved game validatorは清掃業の残り回数分の異なる稼働中施設名を要求する', () => {
    const validator = makeValidator();
    const pendingActions = Array.from({ length: 2 }, () => ({
        field: 'pendingCleaning',
        action: 'resolveCleaning',
    }));
    const state = makeState({
        phase: 'pending',
        pendingCleaning: 2,
        pendingActions,
        enabledCardsList: ['麦畑', 'パン屋', 'スタジアム'],
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑', 'パン屋'], dormantIndices: [], landmarks: {} },
            { name: 'P2', coins: 3, cards: ['スタジアム'], dormantIndices: [], landmarks: {} },
        ],
    });
    assert.strictEqual(validator.isValidSavedGameState(state), true);
    state.players[0].dormantIndices = [1];
    assert.strictEqual(validator.isValidSavedGameState(state), false);
    state.players[0] = {
        name: 'P1', coins: 3, cards: ['麦畑', '麦畑'], dormantIndices: [], landmarks: {},
    };
    assert.strictEqual(validator.isValidSavedGameState(state), false);
});

runTest('saved game validatorは引越し屋の残り回数分の自分の通常施設を要求する', () => {
    const validator = makeValidator();
    const state = makeState({
        phase: 'pending',
        pendingMover: 2,
        enabledCardsList: ['麦畑', 'パン屋', 'スタジアム'],
        pendingActions: Array.from({ length: 2 }, () => ({
            field: 'pendingMover',
            action: 'resolveMover',
        })),
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑', 'パン屋', 'スタジアム'], dormantIndices: [], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
    });
    assert.strictEqual(validator.isValidSavedGameState(state), true);
    state.players[0].cards = ['麦畑', 'スタジアム'];
    assert.strictEqual(validator.isValidSavedGameState(state), false);
});

runTest('saved game validatorは改装屋pendingに建設済み非役所landmarkを要求する', () => {
    const validator = makeValidator();
    const state = makeState({
        phase: 'pending',
        pendingRenovation: 2,
        pendingActions: Array.from({ length: 2 }, () => ({
            field: 'pendingRenovation',
            action: 'resolveRenovation',
        })),
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: {
                駅: true, ショッピングモール: true,
            } },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
    });
    assert.strictEqual(validator.isValidSavedGameState(state), true);
    state.players[0].landmarks['ショッピングモール'] = false;
    assert.strictEqual(validator.isValidSavedGameState(state), true);
    state.players[0].landmarks['駅'] = false;
    assert.strictEqual(validator.isValidSavedGameState(state), false);
});

runTest('saved game validatorは非連続な改装屋runごとの対象消費を検証する', () => {
    const validator = makeValidator();
    const renovation = { field: 'pendingRenovation', action: 'resolveRenovation' };
    const tv = { field: 'pendingTV', action: 'resolveTV' };
    const state = makeState({
        phase: 'pending',
        pendingTV: 1,
        pendingRenovation: 2,
        pendingActions: [renovation, tv, renovation],
        enabledLandmarksList: ['駅', 'ショッピングモール', '遊園地'],
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: {
                駅: true, ショッピングモール: false,
            } },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
    });
    assert.strictEqual(validator.isValidSavedGameState(state), false);
    state.players[0].landmarks['ショッピングモール'] = true;
    assert.strictEqual(validator.isValidSavedGameState(state), true);

    state.pendingRenovation = 3;
    state.pendingActions = [renovation, renovation, tv, renovation];
    assert.strictEqual(validator.isValidSavedGameState(state), false);
    state.players[0].landmarks['遊園地'] = true;
    assert.strictEqual(validator.isValidSavedGameState(state), true);

    state.pendingRenovation = 2;
    state.pendingTV = 0;
    state.pendingActions = [renovation, renovation];
    state.players[0].landmarks['ショッピングモール'] = false;
    state.players[0].landmarks['遊園地'] = false;
    assert.strictEqual(validator.isValidSavedGameState(state), true);
    delete state.pendingActions;
    assert.strictEqual(validator.isValidSavedGameState(state), true);
});

runTest('pending target検査は旧snapshotの対象field欠落を新たに拒否しない', () => {
    const legacy = makeState({
        phase: 'pending',
        pendingMover: 1,
        pendingActions: [{ field: 'pendingMover', action: 'resolveMover' }],
    });
    delete legacy.players[0].cards;
    assert.strictEqual(SavedGameValidation.hasResolvablePendingTargets(legacy, {
        isMajorCardName: name => name === 'スタジアム',
        yakushoName: '役所',
    }), true);
});

runTest('saved game validatorは復元logを構造化entryの直近30件へ正規化する', () => {
    const log = Array.from({ length: 31 }, (_, index) => ({
        type: 'system',
        message: `log-${index}`,
    }));
    log.splice(10, 0, null, { type: 'system' }, { message: 'missing type' });
    const normalized = SavedGameValidation.normalizeSavedLog(log);
    assert.strictEqual(SavedGameValidation.maxLogEntries, 30);
    assert.strictEqual(normalized.length, 30);
    assert.deepStrictEqual(normalized[0], { type: 'system', message: 'log-1' });
    assert.deepStrictEqual(normalized.at(-1), { type: 'system', message: 'log-30' });
    assert.deepStrictEqual(SavedGameValidation.normalizeSavedLog(null), []);
    const resolution = { dice1: 5, dice2: 1, result: 6, rerolled: true, turn: 7, actor: 2 };
    assert.deepStrictEqual(SavedGameValidation.normalizeSavedLog([
        { type: 'dice', message: 'result', diceResolution: { ...resolution, unknown: 'discard' } },
        { type: 'dice', message: 'legacy' },
        { type: 'dice', message: 'invalid', diceResolution: { ...resolution, dice1: 100 } },
    ]), [
        { type: 'dice', message: 'result', diceResolution: resolution },
        { type: 'dice', message: 'legacy' },
        { type: 'dice', message: 'invalid' },
    ]);
});

runTest('saved game validatorはruntimeへ渡す数値を安全な範囲に限定する', () => {
    const validator = makeValidator();
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        lastDiceResult: 14,
        lastDice1: 6,
        lastDice2: 0,
        turnCount: Number.MAX_SAFE_INTEGER,
        cpuSpeed: SavedGameValidation.maxCpuSpeed,
    })), true);
    assert.strictEqual(validator.isValidSavedGameState(makeState({ cpuSpeed: 0 })), true);
    const legacy = makeState();
    delete legacy.cpuSpeed;
    assert.strictEqual(validator.isValidSavedGameState(legacy), true);
    const unsafe = Number.MAX_SAFE_INTEGER + 1;
    for (const state of [
        makeState({ lastDiceResult: 15 }),
        makeState({ lastDice1: 7 }),
        makeState({ lastDice2: -1 }),
        makeState({ turnCount: unsafe }),
        makeState({ cpuSpeed: 'immediate' }),
        makeState({ cpuSpeed: SavedGameValidation.maxCpuSpeed + 1 }),
        makeState({ cpuSpeed: Number.MAX_VALUE }),
        makeState({ cpuSpeed: unsafe }),
        makeState({ shopStock: { wheat_field: unsafe } }),
        makeState({ players: [
            { name: 'P1', coins: unsafe, cards: [], dormantIndices: [], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ] }),
        makeState({ players: [
            { name: 'P1', coins: 3, cards: [], dormantIndices: [], landmarks: {}, itVentureCoins: unsafe },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ] }),
    ]) {
        assert.strictEqual(validator.isValidSavedGameState(state), false);
    }
});

runTest('saved game validatorは所持cardと明示在庫の物量上限を共有検証する', () => {
    const validator = makeValidator();
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        players: [
            { name: 'P1', coins: 3, cards: Array(8).fill('麦畑'), dormantIndices: [], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
        shopStock: {},
    })), true);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        players: [
            { name: 'P1', coins: 3, cards: Array(9).fill('麦畑'), dormantIndices: [], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
        shopStock: {},
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        players: [
            { name: 'P1', coins: 3, cards: ['スタジアム', 'スタジアム'], dormantIndices: [], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
        enabledCardsList: ['麦畑', 'スタジアム'],
        shopStock: {},
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        players: [
            { name: 'P1', coins: 3, cards: Array(5).fill('麦畑'), dormantIndices: [], landmarks: {} },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
        shopStock: { wheat_field: 4 },
    })), false);
});

runTest('saved game validatorは無効landmarkの建設済み状態を拒否する', () => {
    const validator = makeValidator();
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        enabledLandmarksList: ['駅'],
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: {
                駅: true, ショッピングモール: false,
            } },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
    })), true);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        enabledLandmarksList: ['駅'],
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: {
                駅: false, ショッピングモール: true,
            } },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
    })), false);
    const legacy = makeState({
        players: [
            { name: 'P1', coins: 3, cards: ['麦畑'], dormantIndices: [], landmarks: {
                ショッピングモール: true,
            } },
            { name: 'P2', coins: 3, cards: [], dormantIndices: [], landmarks: {} },
        ],
    });
    delete legacy.enabledLandmarksList;
    assert.strictEqual(validator.isValidSavedGameState(legacy), true);
});

runTest('saved game validatorは構造化対戦集計をsafe integer境界で検証する', () => {
    const validator = makeValidator();
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        reviewSummary: { complete: true, counts: { gain: 3, build: 1 } },
    })), true);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        reviewSummary: { complete: true, totalsComplete: 'true', counts: { gain: 3 } },
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        reviewSummary: { complete: true, totalsComplete: true, counts: { gain: 3 } },
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        reviewSummary: {
            complete: true, totalsComplete: true, counts: { gain: 3 }, totals: { gain: 7, lose: 2 },
        },
    })), true);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        reviewSummary: { complete: true, counts: { gain: -1 } },
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        reviewSummary: { complete: true, counts: { unknown: 1 } },
    })), false);
    assert.strictEqual(validator.isValidSavedGameState(makeState({
        reviewSummary: { complete: true, counts: { gain: Number.MAX_SAFE_INTEGER + 1 } },
    })), false);

    const legacy = makeState();
    delete legacy.reviewSummary;
    assert.strictEqual(validator.isValidSavedGameState(legacy), true);
});

runTest('saved game validatorは依存未注入時に未知cardとlandmarkを拒否する', () => {
    const validator = SavedGameValidation.createValidator();
    assert.strictEqual(validator.isValidSavedGameState(makeState()), false);
});
