require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    loadGameRuntime,
    persistRoomCanonicalState,
    serializeMirrorState,
    transitionMirrorEnvelope,
    createRoomMirror,
    validateGameAction,
    makeUndoStateFromMirror,
    applyActionToMirror,
    restoreUndoMirror,
    stableStateHash,
    canonicalMirrorStateHash,
    resetRoomCanonicalMirror,
    getRoomCanonicalMirror,
    markRoomCanonicalMirrorCurrent,
    applyAcceptedActionToRoomCanonicalMirror,
} = require('../../../server');
const {
    CANONICAL_STATE_STORE_MODES,
    canonicalStateStoreMode,
    buildCanonicalStateRecord,
    validateCanonicalStateRecord,
    createNoopCanonicalStateStore,
    createMemoryCanonicalStateStore,
} = require('../../../server/canonicalStateStore');
const { runTest, makeRoom, makeGame } = require('../../helpers/server-runtime');

runTest('canonical state store は既定noopでmemory adapterはrecordをclone保存する', () => {
    assert.strictEqual(canonicalStateStoreMode({}), CANONICAL_STATE_STORE_MODES.NOOP);
    assert.strictEqual(canonicalStateStoreMode({ CANONICAL_STATE_STORE: 'memory' }), CANONICAL_STATE_STORE_MODES.MEMORY);

    const room = {
        gameStartPayload: { playerNames: ['A', 'B'], reconnectTokenHashes: ['h1', 'h2'] },
        stateSnapshot: { actionSeq: 3, players: [] },
        actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 4, clientActionId: 'c1' }],
        acceptedClientActions: { key: { playerIndex: 0, clientActionId: 'c1', seq: 4 } },
        hostPlayerIndex: 0,
        hostEpoch: 2,
        actionSeq: 4,
        lastTouchedAt: 1700000000000,
    };
    const record = buildCanonicalStateRecord('ROOM01', room, { reason: 'test', now: 1700000001000 });
    assert.deepStrictEqual(validateCanonicalStateRecord(record), { ok: true });
    assert.strictEqual(record.reason, 'test');
    assert.strictEqual(record.acceptedClientActions.length, 1);

    const noop = createNoopCanonicalStateStore();
    assert.deepStrictEqual(noop.save(record), { ok: true, skipped: true });
    assert.strictEqual(noop.load('ROOM01'), null);

    const memory = createMemoryCanonicalStateStore();
    assert.deepStrictEqual(memory.save(record), { ok: true });
    record.actionLog.push({ action: 'rollDice' });
    const loaded = memory.load('ROOM01');
    assert.strictEqual(loaded.actionLog.length, 1);
    loaded.actionLog.push({ action: 'rollDice' });
    assert.strictEqual(memory.load('ROOM01').actionLog.length, 1);
    assert.strictEqual(memory.list().length, 1);
});

runTest('persistRoomCanonicalState はstore失敗をゲーム進行から分離する', () => {
    const room = { roomId: 'ROOM02', gameStartPayload: {}, actionLog: [], acceptedClientActions: {}, hostEpoch: 0, actionSeq: 0 };
    const result = persistRoomCanonicalState('ROOM02', room, 'test', 1700000000000, { save() { throw new Error('disk down'); } });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reason, 'save-failed');
});

runTest('createRoomMirror は勝利後の replay action を拒否する', () => {
    for (const tailAction of ['nextTurn', 'undoBuild']) {
        const room = makeRoom();
        room.gameStartPayload.enabledLandmarks = ['駅'];
        room.actionLog = [
            { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, playerIndex: 0 },
            { action: 'buildLandmark', data: { name: '駅' }, playerIndex: 0 },
            { action: tailAction, data: {}, playerIndex: 0 },
        ];

        assert.strictEqual(createRoomMirror(room), null, tailAction + ' should be rejected after winner');
    }
});

runTest('createRoomMirror は build action replay から lastUndoState を復元する', () => {
    const room = makeRoom();
    room.actionLog = [
        { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, playerIndex: 0 },
        { action: 'buildCard', data: { cardName: 'カフェ' }, playerIndex: 0 },
    ];

    const mirror = createRoomMirror(room);
    assert.ok(mirror.lastUndoState);
    assert.strictEqual(mirror.lastUndoState.playerCoins[0], 4);
    assert.strictEqual(mirror.lastUndoState.shopStock['カフェ'], 6);
});

runTest('createRoomMirror は公式オプション市場を共有seedから決定論的に再構築する', () => {
    const runtime = loadGameRuntime();
    const enabledCards = runtime.CARDS.slice(0, 12).map(card => card.name);
    const leftRoom = makeRoom();
    leftRoom.gameStartPayload.enabledCards = enabledCards;
    leftRoom.gameStartPayload.marketRule = 'ten-type';
    leftRoom.gameStartPayload.marketSeed = 987654321;
    const rightRoom = JSON.parse(JSON.stringify(leftRoom));
    const left = createRoomMirror(leftRoom);
    const right = createRoomMirror(rightRoom);
    assert.ok(left && right);
    assert.deepStrictEqual(left.game.marketSupply, right.game.marketSupply);
    assert.deepStrictEqual(left.shopStock, right.shopStock);
    assert.strictEqual(runtime.MarketSupply.marketTypeCount(left.shopStock), 10);
});

runTest('createRoomMirror は snapshot の undoState から undoBuild replay を復元する', () => {
    const room = makeRoom();
    room.actionLog = [
        { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, playerIndex: 0 },
        { action: 'buildCard', data: { cardName: 'カフェ' }, playerIndex: 0 },
    ];
    const builtMirror = createRoomMirror(room);
    room.stateSnapshot = serializeMirrorState(builtMirror.game, builtMirror.shopStock, builtMirror.lastUndoState);
    room.actionLog = [{ action: 'undoBuild', data: {}, playerIndex: 0 }];

    const mirror = createRoomMirror(room);

    assert.ok(mirror);
    assert.strictEqual(mirror.game.currentPlayer().coins, builtMirror.lastUndoState.playerCoins[0]);
    assert.strictEqual(mirror.game.currentPlayer().countCard('カフェ'), 0);
    assert.strictEqual(mirror.shopStock['カフェ'], builtMirror.lastUndoState.shopStock['カフェ']);
    assert.strictEqual(mirror.lastUndoState, null);
});

runTest('canonical mirror は accepted action を actionLog replay なしで次検証へ反映する', () => {
    const room = makeRoom();
    resetRoomCanonicalMirror(room);
    const validation = validateGameAction(room, { playerIndex: 0 }, 'rollDice', { forceDice: null, tunaDice: null });
    assert.strictEqual(validation.ok, true);
    const actionEntry = { action: 'rollDice', data: validation.data, playerIndex: 0, seq: 1 };
    room.actionSeq = actionEntry.seq;
    assert.strictEqual(applyAcceptedActionToRoomCanonicalMirror(room, validation.mirror, actionEntry), true);
    markRoomCanonicalMirrorCurrent(room);
    assert.strictEqual(getRoomCanonicalMirror(room).game.phase, 'build');
    assert.strictEqual(room.actionLog.length, 0);
    const repeatRoll = validateGameAction(room, { playerIndex: 0 }, 'rollDice', { forceDice: null, tunaDice: null });
    assert.strictEqual(repeatRoll.ok, false);
});

runTest('canonical mirror は stale rebuild 時に state hash mismatch を記録する', () => {
    const room = makeRoom();
    resetRoomCanonicalMirror(room);
    const initialHash = canonicalMirrorStateHash(room.canonicalMirror);
    assert.strictEqual(room.canonicalMirrorStateHash, initialHash);
    assert.strictEqual(stableStateHash({ b: 2, a: 1 }), stableStateHash({ a: 1, b: 2 }));

    room.canonicalMirror.game.players[0].coins += 5;
    const corruptedHash = canonicalMirrorStateHash(room.canonicalMirror);
    room.canonicalMirrorActionSeq = -1;

    const realWarn = console.warn;
    let warned = null;
    console.warn = (message, detail) => { warned = { message, detail }; };
    try {
        const rebuilt = getRoomCanonicalMirror(room);
        assert.ok(rebuilt);
    } finally {
        console.warn = realWarn;
    }

    assert.strictEqual(room.lastCanonicalMirrorMismatch.previousHash, corruptedHash);
    assert.strictEqual(room.lastCanonicalMirrorMismatch.rebuiltHash, initialHash);
    assert.strictEqual(room.canonicalMirrorStateHash, initialHash);
    assert.strictEqual(warned.message, 'canonical mirror mismatch detected');
});

runTest('createRoomMirror はCPUターン復元ログをホスト名義だけ許可する', () => {
    const room = makeRoom();
    room.hostPlayerIndex = 1;
    room.playerSettings = [{ type: 'cpu', difficulty: 'normal' }, { type: 'human' }];
    room.gameStartPayload.playerSettings = room.playerSettings;
    room.gameStartPayload.hostPlayerIndex = 1;
    room.gameStartPayload.playerNames = ['CPU1（普）', 'Host'];
    room.actionLog = [
        { action: 'rollDice', data: { forceDice: 3, tunaDice: [1, 1] }, playerIndex: 1 },
    ];

    assert.ok(createRoomMirror(room));

    room.actionLog = [
        { action: 'rollDice', data: { forceDice: 3, tunaDice: [1, 1] }, playerIndex: 0 },
    ];

    assert.strictEqual(createRoomMirror(room), null);
});

runTest('createRoomMirror は7人以上の大施設在庫を人数分にする', () => {
    const room = makeRoom();
    room.gameStartPayload.playerNames = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
    room.gameStartPayload.playerSettings = room.gameStartPayload.playerNames.map(() => ({ type: 'human' }));
    room.gameStartPayload.playerOrder = [0, 1, 2, 3, 4, 5, 6];
    room.gameStartPayload.enabledCards = ['スタジアム'];
    const mirror = createRoomMirror(room);
    assert.strictEqual(mirror.shopStock['スタジアム'], 7);
});

runTest('createRoomMirror は旧playerSettings空配列のaction replayを全員人間として復元する', () => {
    const room = makeRoom();
    room.gameStartPayload.playerSettings = [];
    room.actionLog = [
        { action: 'rollDice', data: { forceDice: 1, tunaDice: null }, playerIndex: 0 },
        { action: 'nextTurn', data: {}, playerIndex: 0 },
    ];

    const mirror = createRoomMirror(room);

    assert.ok(mirror);
    assert.strictEqual(mirror.game.currentPlayerIndex, 1);
});

runTest('createRoomMirror は未知 action を復元失敗として拒否する', () => {
    const room = makeRoom();
    room.actionLog = [{ action: 'unknownAction', data: {} }];

    const mirror = createRoomMirror(room);

    assert.strictEqual(mirror, null);
});

runTest('createRoomMirror は全actionの不正payload replayを例外にせず拒否する', () => {
    const { GAME_ACTIONS } = loadGameRuntime();
    const invalidPayloads = [null, [], 'x', {}];
    for (const action of Object.values(GAME_ACTIONS)) {
        for (const data of invalidPayloads) {
            const room = makeRoom();
            room.actionLog = [{ action, data, playerIndex: 0 }];
            assert.strictEqual(createRoomMirror(room), null, action + ' should reject ' + JSON.stringify(data));
        }
    }
});

runTest('applyActionToMirror は非object payloadを例外にせず拒否する', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    const shopStock = { 麦畑: 6 };
    const invalidPayloads = [null, [], 'x'];
    for (const data of invalidPayloads) {
        assert.strictEqual(applyActionToMirror(game, shopStock, 'rollDice', data, createCardByName), false);
    }
});

runTest('validateGameAction は壊れた actionLog replay を拒否する', () => {
    const room = makeRoom();
    room.actionLog = [{ action: 'rollDice', data: null, playerIndex: 0 }];

    const result = validateGameAction(room, { playerIndex: 0 }, 'rollDice', { forceDice: 1, tunaDice: [1, 1] });

    assert.strictEqual(result.ok, false);
});

runTest('applyActionToMirror は undoBuild で保存済み状態を復元する', () => {
    const { GameManager, createCardByName } = makeGame();
    const game = new GameManager(2);
    const shopStock = { 麦畑: 6 };
    game.phase = 'build';
    const snapshot = makeUndoStateFromMirror(game, shopStock);

    game.currentPlayer().coins = 0;
    game.currentPlayer().cards.push(createCardByName('麦畑'));
    shopStock['麦畑'] = 5;

    applyActionToMirror(game, shopStock, 'undoBuild', { state: snapshot }, createCardByName);

    assert.strictEqual(game.currentPlayer().coins, snapshot.playerCoins[0]);
    assert.strictEqual(game.currentPlayer().countCard('麦畑'), 1);
    assert.strictEqual(shopStock['麦畑'], 6);
});

runTest('restoreUndoMirror は state が null のとき何もしない', () => {
    const { GameManager } = makeGame();
    const game = new GameManager(2);
    const shopStock = { 麦畑: 6 };
    game.currentPlayer().coins = 9;

    restoreUndoMirror(game, shopStock, null, () => null);

    assert.strictEqual(game.currentPlayer().coins, 9);
    assert.strictEqual(shopStock['麦畑'], 6);
});

runTest('mirror replay shadowはnegotiated v1をmutable mirrorと同じ状態へ進める', () => {
    const runtime = loadGameRuntime();
    const room = {
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            playerOrder: [0, 1],
            enabledCards: runtime.CARDS.map(card => card.name),
            enabledLandmarks: runtime.Player.landmarkNames(),
        },
        stateSnapshot: null,
        actionLog: [],
    };
    const mirror = createRoomMirror(room);
    mirror.game.phase = runtime.GAME_PHASES.BUILD;
    const source = serializeMirrorState(mirror.game, mirror.shopStock, null, 0);
    const original = JSON.parse(JSON.stringify(source));
    const shadow = transitionMirrorEnvelope({
        selection: { actionVersion: 1, snapshotVersion: 1 },
        snapshot: source,
        action: 'nextTurn',
        data: {},
        actionSeq: 1,
        enabledLandmarks: room.gameStartPayload.enabledLandmarks,
    });
    assert.strictEqual(shadow.ok, true);
    assert.strictEqual(shadow.snapshotEnvelope.schemaVersion, 1);
    assert.strictEqual(applyActionToMirror(
        mirror.game, mirror.shopStock, 'nextTurn', {}, runtime.createCardByName
    ), true);
    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(shadow.snapshot)),
        JSON.parse(JSON.stringify(serializeMirrorState(mirror.game, mirror.shopStock, null, 1)))
    );
    assert.strictEqual(JSON.stringify(source), JSON.stringify(original));
});
