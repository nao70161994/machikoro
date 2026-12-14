require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    serializeMirrorState,
    restoreMirrorState,
    createRoomMirror,
    makeUndoStateFromMirror,
    restoreUndoMirror,
} = require('../../../server');
const { runTest, makeRoom, makeGame, makeSnapshot } = require('../../helpers/server-runtime');

runTest('server mirror snapshot は serialize/restore/serialize でroundtripできる', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    const shopStock = { 麦畑: 4, パン屋: 5, カフェ: 6, ビジネスセンター: 4, 引越し屋: 5 };
    game.players[0].name = 'Alice';
    game.players[0].coins = 9;
    game.players[0].cards = [createCardByName('麦畑'), createCardByName('カフェ')];
    game.players[0].dormantCards = [game.players[0].cards[1]];
    game.players[0].landmarks['駅'] = true;
    game.players[0].itVentureCoins = 3;
    game.players[0].hasYakusho = false;
    game.players[1].name = 'Bob';
    game.players[1].coins = 5;
    game.players[1].cards = [createCardByName('パン屋')];
    game.currentPlayerIndex = 1;
    game.phase = 'pending';
    game.log = [{ type: 'system', message: 'roundtrip' }];
    game.lastDiceResult = 10;
    game.lastDice1 = 4;
    game.lastDice2 = 6;
    game.builtThisTurn = true;
    game.pendingTV = 1;
    game.usedReroll = true;
    game.pendingTunaDice = [3, 4];
    game.turnCount = 7;
    game.hadAmusementParkAtRoll = true;
    const undoState = makeUndoStateFromMirror(game, shopStock);
    const snapshot = serializeMirrorState(game, shopStock, undoState, 42);

    const restoredGame = new GameManager(2);
    const restoredShopStock = {};
    restoreMirrorState(restoredGame, restoredShopStock, snapshot, createCardByName);
    const roundtrip = serializeMirrorState(restoredGame, restoredShopStock, snapshot.undoState, snapshot.actionSeq);

    assert.deepStrictEqual(roundtrip, snapshot);
});

runTest('server mirror snapshot は長いlogを末尾30件に制限する', () => {
    const { GameManager } = makeGame();
    const game = new GameManager(2);
    game.log = Array.from({ length: 40 }, (_, index) => ({ type: 'system', message: `log-${index}` }));

    const snapshot = serializeMirrorState(game, { 麦畑: 6 }, null, 1);

    assert.strictEqual(snapshot.log.length, 30);
    assert.strictEqual(snapshot.log[0].message, 'log-10');
    assert.strictEqual(snapshot.log[29].message, 'log-39');
});

runTest('createRoomMirror は過大または壊れたsnapshot logを描画前に拒否する', () => {
    const baseRoom = makeRoom();
    const baseMirror = createRoomMirror(baseRoom);
    const baseSnapshot = serializeMirrorState(baseMirror.game, baseMirror.shopStock);
    const invalidLogs = [
        Array.from({ length: 31 }, (_, index) => ({ type: 'system', message: `log-${index}` })),
        [null],
        [{ type: 'system' }],
        [{ message: 'missing type' }],
    ];
    for (const log of invalidLogs) {
        const room = makeRoom();
        room.stateSnapshot = Object.assign({}, baseSnapshot, { log });
        assert.strictEqual(createRoomMirror(room), null);
    }
});

runTest('createRoomMirror は snapshot 内の無効化カード所持を拒否する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    snapshot.players[0].cards = ['鉱山'];
    snapshot.shopStock['鉱山'] = 0;
    room.stateSnapshot = snapshot;

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror は snapshot 内の有効カード初期在庫超過を拒否する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    snapshot.shopStock['ビジネスセンター'] = 3;
    room.stateSnapshot = snapshot;

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror はsnapshotとundoの所持card物量超過を拒否する', () => {
    const inflatedRoom = makeRoom();
    const inflated = makeSnapshot();
    inflated.players[0].cards = Array(9).fill('麦畑');
    inflated.players[1].cards = [];
    inflated.shopStock = {};
    inflatedRoom.stateSnapshot = inflated;
    assert.strictEqual(createRoomMirror(inflatedRoom), null);

    const duplicateMajorRoom = makeRoom();
    const duplicateMajor = makeSnapshot();
    duplicateMajor.players[0].cards = ['ビジネスセンター', 'ビジネスセンター'];
    duplicateMajor.players[1].cards = [];
    duplicateMajor.shopStock = {};
    duplicateMajorRoom.stateSnapshot = duplicateMajor;
    assert.strictEqual(createRoomMirror(duplicateMajorRoom), null);

    const undoRoom = makeRoom();
    const undoSnapshot = makeSnapshot();
    undoSnapshot.undoState = makeUndoStateFromMirror(
        createRoomMirror(undoRoom).game,
        createRoomMirror(undoRoom).shopStock
    );
    undoSnapshot.undoState.playerCardNames[0] = Array(9).fill('パン屋');
    undoSnapshot.undoState.playerCardNames[1] = [];
    undoSnapshot.undoState.shopStock = {};
    undoRoom.stateSnapshot = undoSnapshot;
    assert.strictEqual(createRoomMirror(undoRoom), null);
});

runTest('createRoomMirror は snapshot 内の無効化カード在庫復元を拒否する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    snapshot.shopStock['鉱山'] = 1;
    room.stateSnapshot = snapshot;

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror は snapshot 内の無効化ランドマーク建設済みを拒否する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    snapshot.players[0].landmarks['港'] = true;
    room.stateSnapshot = snapshot;

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror は snapshot undoState 内の無効化カード復元を拒否する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    snapshot.undoState = makeUndoStateFromMirror(createRoomMirror(room).game, createRoomMirror(room).shopStock);
    snapshot.undoState.playerCardNames[0] = ['鉱山'];
    snapshot.undoState.shopStock['鉱山'] = 0;
    room.stateSnapshot = snapshot;

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror は snapshot undoState 内の無効化カード在庫復元を拒否する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    snapshot.undoState = makeUndoStateFromMirror(createRoomMirror(room).game, createRoomMirror(room).shopStock);
    snapshot.undoState.shopStock['鉱山'] = 1;
    room.stateSnapshot = snapshot;

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror は snapshot 内の重複休業indexを拒否する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    snapshot.players[0].dormantIndices = [0, 0];
    room.stateSnapshot = snapshot;

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror は snapshot の pendingActions action/field 不一致を拒否する', () => {
    const mismatch = makeSnapshot({
        phase: 'pending',
        pendingTV: 1,
        pendingActions: [{ action: 'resolveBusiness', field: 'pendingTV' }],
    });
    const countMismatch = makeSnapshot({
        phase: 'pending',
        pendingTV: 1,
        pendingActions: [],
    });

    const mismatchRoom = makeRoom();
    mismatchRoom.stateSnapshot = mismatch;
    assert.strictEqual(createRoomMirror(mismatchRoom), null);

    const countRoom = makeRoom();
    countRoom.stateSnapshot = countMismatch;
    assert.strictEqual(createRoomMirror(countRoom), null);
});

runTest('createRoomMirror は snapshot の pending と phase 不整合や過大countを拒否する', () => {
    const phaseMismatch = makeSnapshot({
        phase: 'build',
        pendingTV: 1,
        pendingActions: [{ action: 'resolveTV', field: 'pendingTV' }],
    });
    const pendingItMismatch = makeSnapshot({
        phase: 'build',
        pendingIT: true,
    });
    const excessivePending = makeSnapshot({
        phase: 'pending',
        pendingTV: 51,
    });
    const emptyPending = makeSnapshot({ phase: 'pending' });
    const mixedPending = makeSnapshot({
        phase: 'pending',
        pendingIT: true,
        pendingTV: 1,
    });

    for (const snapshot of [phaseMismatch, pendingItMismatch, excessivePending, emptyPending, mixedPending]) {
        const room = makeRoom();
        room.stateSnapshot = snapshot;
        assert.strictEqual(createRoomMirror(room), null);
    }
});

runTest('createRoomMirror は解決対象数を超える清掃業pendingを拒否する', () => {
    const validRoom = makeRoom();
    validRoom.stateSnapshot = makeSnapshot({
        phase: 'pending',
        pendingCleaning: 2,
        pendingActions: Array.from({ length: 2 }, () => ({
            action: 'resolveCleaning', field: 'pendingCleaning',
        })),
    });
    assert.ok(createRoomMirror(validRoom));

    const invalidRoom = makeRoom();
    invalidRoom.stateSnapshot = makeSnapshot({
        phase: 'pending',
        pendingCleaning: 3,
        pendingActions: Array.from({ length: 3 }, () => ({
            action: 'resolveCleaning', field: 'pendingCleaning',
        })),
    });
    assert.strictEqual(createRoomMirror(invalidRoom), null);
});

runTest('createRoomMirror は自分の通常施設数を超える引越し屋pendingを拒否する', () => {
    const room = makeRoom();
    room.stateSnapshot = makeSnapshot({
        phase: 'pending',
        pendingMover: 3,
        pendingActions: Array.from({ length: 3 }, () => ({
            action: 'resolveMover', field: 'pendingMover',
        })),
    });
    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror は対象のない改装屋pendingを拒否する', () => {
    const validRoom = makeRoom();
    const valid = makeSnapshot({
        phase: 'pending',
        pendingRenovation: 2,
        pendingActions: Array.from({ length: 2 }, () => ({
            action: 'resolveRenovation', field: 'pendingRenovation',
        })),
    });
    valid.players[0].landmarks['駅'] = true;
    valid.players[0].landmarks['ショッピングモール'] = true;
    validRoom.stateSnapshot = valid;
    assert.ok(createRoomMirror(validRoom));

    const invalidRoom = makeRoom();
    const invalid = makeSnapshot({
        phase: 'pending',
        pendingRenovation: 2,
        pendingActions: Array.from({ length: 2 }, () => ({
            action: 'resolveRenovation', field: 'pendingRenovation',
        })),
    });
    invalid.players[0].landmarks['駅'] = true;
    invalidRoom.stateSnapshot = invalid;
    assert.ok(createRoomMirror(invalidRoom));
    invalid.players[0].landmarks['駅'] = false;
    assert.strictEqual(createRoomMirror(invalidRoom), null);
});

runTest('createRoomMirror は非連続な改装屋runごとの対象消費を検証する', () => {
    const snapshot = makeSnapshot({
        phase: 'pending',
        pendingTV: 1,
        pendingRenovation: 2,
        pendingActions: [
            { action: 'resolveRenovation', field: 'pendingRenovation' },
            { action: 'resolveTV', field: 'pendingTV' },
            { action: 'resolveRenovation', field: 'pendingRenovation' },
        ],
    });
    snapshot.players[0].landmarks['駅'] = true;
    const oneTargetRoom = makeRoom();
    oneTargetRoom.stateSnapshot = snapshot;
    assert.strictEqual(createRoomMirror(oneTargetRoom), null);

    snapshot.players[0].landmarks['ショッピングモール'] = true;
    const twoTargetRoom = makeRoom();
    twoTargetRoom.stateSnapshot = snapshot;
    assert.ok(createRoomMirror(twoTargetRoom));

    snapshot.pendingTV = 0;
    snapshot.pendingActions = [
        { action: 'resolveRenovation', field: 'pendingRenovation' },
        { action: 'resolveRenovation', field: 'pendingRenovation' },
    ];
    snapshot.players[0].landmarks['ショッピングモール'] = false;
    const consecutiveRoom = makeRoom();
    consecutiveRoom.stateSnapshot = snapshot;
    assert.ok(createRoomMirror(consecutiveRoom));

    delete snapshot.pendingActions;
    const legacyRoom = makeRoom();
    legacyRoom.stateSnapshot = snapshot;
    assert.ok(createRoomMirror(legacyRoom));

    const earlierLongRunRoom = makeRoom();
    earlierLongRunRoom.gameStartPayload.enabledLandmarks.push('遊園地');
    const earlierLongRun = makeSnapshot({
        phase: 'pending',
        pendingTV: 1,
        pendingRenovation: 3,
        pendingActions: [
            { action: 'resolveRenovation', field: 'pendingRenovation' },
            { action: 'resolveRenovation', field: 'pendingRenovation' },
            { action: 'resolveTV', field: 'pendingTV' },
            { action: 'resolveRenovation', field: 'pendingRenovation' },
        ],
    });
    earlierLongRun.players[0].landmarks['駅'] = true;
    earlierLongRun.players[0].landmarks['ショッピングモール'] = true;
    earlierLongRunRoom.stateSnapshot = earlierLongRun;
    assert.strictEqual(createRoomMirror(earlierLongRunRoom), null);
    earlierLongRun.players[0].landmarks['遊園地'] = true;
    assert.ok(createRoomMirror(earlierLongRunRoom));
});

runTest('createRoomMirror のpending対象検査は旧snapshotのcards欠落を許容する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot({
        phase: 'pending',
        pendingMover: 2,
        pendingActions: Array.from({ length: 2 }, () => ({
            action: 'resolveMover', field: 'pendingMover',
        })),
    });
    delete snapshot.players[0].cards;
    delete snapshot.players[0].dormantIndices;
    room.stateSnapshot = snapshot;
    const mirror = createRoomMirror(room);
    assert.ok(mirror);
    assert.strictEqual(mirror.game.currentPlayer().getMinorCards().length, 2);
});

runTest('createRoomMirror は旧snapshotのcards欠落時に初期カードを維持する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    delete snapshot.players[0].cards;
    delete snapshot.players[0].dormantIndices;
    room.stateSnapshot = snapshot;

    const mirror = createRoomMirror(room);

    assert.ok(mirror);
    assert.deepStrictEqual(Array.from(mirror.game.players[0].cards, card => card.name), ['麦畑', 'パン屋']);
});

runTest('createRoomMirror は snapshot 内の小数コインを拒否する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    snapshot.players[0].coins = 3.5;
    room.stateSnapshot = snapshot;

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror はsnapshotとundoのunsafe数値や不正diceを拒否する', () => {
    const baseRoom = makeRoom();
    const baseMirror = createRoomMirror(baseRoom);
    const baseSnapshot = serializeMirrorState(baseMirror.game, baseMirror.shopStock);
    const unsafe = Number.MAX_SAFE_INTEGER + 1;
    const mutations = [
        snapshot => { snapshot.players[0].coins = unsafe; },
        snapshot => { snapshot.players[0].itVentureCoins = unsafe; },
        snapshot => { snapshot.shopStock['麦畑'] = unsafe; },
        snapshot => { snapshot.lastDiceResult = 15; },
        snapshot => { snapshot.lastDice1 = 7; },
        snapshot => { snapshot.turnCount = unsafe; },
        snapshot => { snapshot.cpuSpeed = 'immediate'; },
        snapshot => {
            snapshot.undoState = makeUndoStateFromMirror(baseMirror.game, baseMirror.shopStock);
            snapshot.undoState.playerCoins[0] = unsafe;
        },
    ];
    for (const mutate of mutations) {
        const room = makeRoom();
        room.stateSnapshot = JSON.parse(JSON.stringify(baseSnapshot));
        mutate(room.stateSnapshot);
        assert.strictEqual(createRoomMirror(room), null);
    }
});

runTest('createRoomMirror は旧snapshotの補完可能な欠落フィールドを許容する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    delete snapshot.shopStock;
    delete snapshot.log;
    delete snapshot.lastDice1;
    delete snapshot.lastDice2;
    delete snapshot.pendingMover;
    delete snapshot.players[0].landmarks;
    room.stateSnapshot = snapshot;

    const mirror = createRoomMirror(room);

    assert.ok(mirror);
    assert.strictEqual(mirror.game.players.length, 2);
    assert.strictEqual(mirror.shopStock['麦畑'], 6);
    assert.strictEqual(mirror.game.players[0].landmarks['駅'], false);
    assert.strictEqual(mirror.game.players[0].landmarks['ショッピングモール'], false);
});

runTest('restoreUndoMirror は旧undoStateのlog欠落を空ログとして復元する', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    const shopStock = { 麦畑: 6 };
    const undoState = {
        playerCoins: [5, 3],
        playerCardNames: [[], []],
        playerDormantIndices: [[], []],
        playerLandmarks: [{}, {}],
        playerItVenture: [0, 0],
        shopStock: { 麦畑: 6 },
        builtThisTurn: false,
    };

    const ok = restoreUndoMirror(game, shopStock, undoState, createCardByName);

    assert.strictEqual(ok, true);
    assert.deepStrictEqual(game.log, []);
    assert.strictEqual(game.players[0].coins, 5);
});

runTest('createRoomMirror は旧snapshotの任意pendingフィールド欠落を許容する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    delete snapshot.pendingMover;
    delete snapshot.pendingRenovation;
    delete snapshot.pendingIT;
    delete snapshot.pendingTunaDice;
    delete snapshot.turnCount;
    delete snapshot.hadAmusementParkAtRoll;
    room.stateSnapshot = snapshot;

    const mirror = createRoomMirror(room);

    assert.ok(mirror);
    assert.strictEqual(mirror.game.players.length, 2);
});

runTest('createRoomMirror は旧snapshotのdormant/IT/役所フィールド欠落を既定値で復元する', () => {
    const room = makeRoom();
    const snapshot = makeSnapshot();
    for (const playerState of snapshot.players) {
        delete playerState.dormantIndices;
        delete playerState.itVentureCoins;
        delete playerState.hasYakusho;
    }
    room.stateSnapshot = snapshot;

    const mirror = createRoomMirror(room);

    assert.ok(mirror);
    assert.strictEqual(mirror.game.players[0].dormantCards.length, 0);
    assert.strictEqual(mirror.game.players[1].dormantCards.length, 0);
    assert.strictEqual(mirror.game.players[0].itVentureCoins, 0);
    assert.strictEqual(mirror.game.players[1].itVentureCoins, 0);
    assert.strictEqual(mirror.game.players[0].hasYakusho, true);
    assert.strictEqual(mirror.game.players[1].hasYakusho, true);
});

runTest('createRoomMirror は旧snapshot undoStateのplayerItVenture欠落を許容する', () => {
    const room = makeRoom();
    const { GameManager } = makeGame();
    const game = new GameManager(2);
    const snapshot = makeSnapshot({ phase: 'build', builtThisTurn: true });
    snapshot.undoState = makeUndoStateFromMirror(game, { 麦畑: 6 });
    delete snapshot.undoState.playerItVenture;
    room.stateSnapshot = snapshot;

    const mirror = createRoomMirror(room);

    assert.ok(mirror);
    assert.ok(mirror.lastUndoState);
    assert.strictEqual(mirror.lastUndoState.playerItVenture, undefined);
});

runTest('restoreUndoMirror は旧undoStateのplayerItVenture欠落を0として復元する', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    const shopStock = { 麦畑: 6 };
    const state = makeUndoStateFromMirror(game, shopStock);
    delete state.playerItVenture;
    delete state.builtThisTurn;
    game.players[0].itVentureCoins = 5;
    game.builtThisTurn = true;

    const ok = restoreUndoMirror(game, shopStock, state, createCardByName);

    assert.strictEqual(ok, true);
    assert.strictEqual(game.players[0].itVentureCoins, 0);
    assert.strictEqual(game.builtThisTurn, false);
});

runTest('createRoomMirror は壊れた snapshot を復元失敗として拒否する', () => {
    const room = {
        hostPlayerIndex: 0,
        started: true,
        restored: true,
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        gameStartPayload: {
            playerNames: ['A', 'B'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: ['麦畑'],
            enabledLandmarks: ['駅'],
        },
        stateSnapshot: {
            players: [{ name: 'A', dormantIndices: 'broken', landmarks: null }],
            shopStock: { 麦畑: 5 },
            currentPlayerIndex: 'bad',
            log: 'bad',
        },
        actionLog: [
            null,
            { action: null, data: {} },
        ],
    };

    const mirror = createRoomMirror(room);

    assert.strictEqual(mirror, null);
});
