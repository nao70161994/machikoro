require('../../helpers/restore-test-env');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const GameEngine = require('../../../js/gameEngine');
const {
    sanitizeRestoreActionLogEntry,
    sanitizeRestoreActionLog,
    validateActionPayloadForState,
    loadGameRuntime,
    findAcceptedClientAction,
    rememberAcceptedClientAction,
    acceptedClientActionRefs,
    buildRejoinDataPayload,
    CANONICAL_ACTION_PAYLOAD_KEYS,
    canonicalizeActionData,
    normalizeClientActionId,
    nextRoomActionSeq,
    createRoomMirror,
    validateGameAction,
    ACTION_PAYLOAD_VALIDATORS,
} = require('../../../server');
const { makePendingAckRequiresLogOrSnapshotFixture } = require('../../helpers/online-restore-fixtures');
const { runTest, makeRoom, makeSnapshot } = require('../../helpers/server-runtime');

runTest('action metadata は server validator/canonical payload/replay 契約と同じaction集合を使う', () => {
    const runtime = loadGameRuntime();
    const actions = Object.values(runtime.GAME_ACTIONS).sort();
    assert.deepStrictEqual(Object.keys(runtime.GAME_ACTION_REGISTRY).sort(), actions, 'registry action set drift');
    assert.deepStrictEqual(Object.keys(ACTION_PAYLOAD_VALIDATORS).sort(), actions, 'server validator action set drift');
    assert.deepStrictEqual(Object.keys(CANONICAL_ACTION_PAYLOAD_KEYS).sort(), actions, 'canonical payload action set drift');
    for (const action of actions) {
        const entry = runtime.GAME_ACTION_REGISTRY[action];
        assert.strictEqual(entry.action, action, action + ' registry action mismatch');
        assert.strictEqual(entry.serverPayload, true, action + ' must declare server payload support');
        assert.strictEqual(entry.serverReplay, true, action + ' must declare server replay support');
        assert.strictEqual(entry.clientApply, true, action + ' must declare client apply support');
        assert.strictEqual(typeof ACTION_PAYLOAD_VALIDATORS[action], 'function', action + ' validator missing');
        assert.ok(Array.isArray(CANONICAL_ACTION_PAYLOAD_KEYS[action]), action + ' canonical payload keys missing');
    }
});

runTest('GAME_ACTION_REGISTRY は server payload validator と mirror apply で網羅される', () => {
    const runtime = loadGameRuntime();
    const actions = Object.values(runtime.GAME_ACTIONS).sort();
    const registry = runtime.GAME_ACTION_REGISTRY;
    const validationSource = fs.readFileSync(path.join(__dirname, '../../..', 'server/actionValidation.js'), 'utf8');

    assert.deepStrictEqual(Object.keys(registry).sort(), actions);
    for (const action of actions) {
        const entry = registry[action];
        assert.strictEqual(entry.action, action);
        assert.ok(Object.values(runtime.GAME_PHASES).includes(entry.phase));
        assert.ok(entry.payloadKind);
        assert.strictEqual(entry.serverPayload, true);
        assert.strictEqual(entry.serverReplay, true);
    }

    const validatorActions = Object.keys(ACTION_PAYLOAD_VALIDATORS).sort();
    const mirrorActions = Array.from(GameEngine.handledActions).sort();
    const serverPayloadActions = actions.filter(action => registry[action].serverPayload);
    const serverReplayActions = actions.filter(action => registry[action].serverReplay);

    assert.deepStrictEqual(validatorActions, serverPayloadActions);
    assert.ok(Object.isFrozen(ACTION_PAYLOAD_VALIDATORS));
    for (const action of validatorActions) {
        assert.strictEqual(typeof ACTION_PAYLOAD_VALIDATORS[action], 'function', `${action} validator missing`);
    }
    assert.deepStrictEqual(mirrorActions, serverReplayActions);
    assert.ok(validationSource.includes('ACTION_PAYLOAD_VALIDATORS'));
});

runTest('sanitizeRestoreActionLogEntry は復元action dataをcanonicalizeする', () => {
    const result = sanitizeRestoreActionLogEntry({
        action: 'buildCard',
        data: { cardName: '麦畑', huge: 'x'.repeat(1000) },
        playerIndex: 0,
        seq: 1,
    }, 'ROOM01', 0);

    assert.deepStrictEqual(result.entry.data, { cardName: '麦畑' });
});

runTest('継承名を操作として扱わずsnapshot以降の混在履歴を安全に拒否する', () => {
    for (const action of ['toString', '__proto__', 'constructor']) {
        const entry = { action, data: {}, seq: 2 };
        assert.deepStrictEqual(sanitizeRestoreActionLogEntry(entry, 'ROOM01', 2), { skip: true });
        assert.deepStrictEqual(sanitizeRestoreActionLogEntry(entry, 'ROOM01', 0), { invalid: true });
        assert.strictEqual(sanitizeRestoreActionLog([
            { action: 'nextTurn', data: {}, seq: 1 }, entry,
        ], 'ROOM01', null), null);
        assert.deepStrictEqual(canonicalizeActionData(action, {}), {});
        assert.strictEqual(validateActionPayloadForState(null, null, null, action, {}), false);
    }
    assert.deepStrictEqual(canonicalizeActionData(['buildCard'], { cardName: '麦畑' }), {});
    assert.strictEqual(validateActionPayloadForState(null, null, null, { toString: 1 }, {}), false);
});

runTest('canonicalizeActionData は action log に余分なpayload keyを残さない', () => {
    assert.deepStrictEqual(canonicalizeActionData('nextTurn', { extra: 'x' }), {});
    assert.deepStrictEqual(canonicalizeActionData('buildCard', { cardName: '麦畑', huge: 'x'.repeat(1000) }), { cardName: '麦畑' });
    assert.deepStrictEqual(canonicalizeActionData('resolveMover', { cardIndex: 1, cardName: '麦畑', targetIndex: 2, extra: true }), { cardIndex: 1, targetIndex: 2 });
    assert.deepStrictEqual(canonicalizeActionData('resolveMover', { cardName: '麦畑', targetIndex: 2, extra: true }), { cardName: '麦畑', targetIndex: 2 });
});

runTest('canonicalizeActionData は GAME_ACTIONS 全体のpayload shapeを固定する', () => {
    const { GAME_ACTIONS } = loadGameRuntime();
    const noisyPayload = {
        forceDice: 3,
        tunaDice: [1, 2],
        useTwo: true,
        diceCount: 2,
        d1: 3,
        d2: 4,
        useBonus: true,
        targetIndex: 1,
        myCard: 0,
        theirCard: 2,
        cardName: '麦畑',
        cardIndex: 5,
        landmarkName: '駅',
        doSave: false,
        name: '港',
        extra: 'drop',
    };
    const expectedKeysByAction = {
        [GAME_ACTIONS.ROLL_DICE]: ['forceDice', 'tunaDice'],
        [GAME_ACTIONS.SELECT_DICE]: ['useTwo', 'diceCount', 'd1', 'd2', 'tunaDice'],
        [GAME_ACTIONS.REROLL_DICE]: ['forceDice', 'tunaDice'],
        [GAME_ACTIONS.SKIP_REROLL]: [],
        [GAME_ACTIONS.RESOLVE_HARBOR]: ['useBonus'],
        [GAME_ACTIONS.RESOLVE_TV]: ['targetIndex'],
        [GAME_ACTIONS.RESOLVE_BUSINESS]: ['myCard', 'targetIndex', 'theirCard'],
        [GAME_ACTIONS.RESOLVE_CLEANING]: ['cardName'],
        [GAME_ACTIONS.RESOLVE_MOVER]: ['cardName', 'targetIndex'],
        [GAME_ACTIONS.RESOLVE_RENOVATION]: ['landmarkName'],
        [GAME_ACTIONS.RESOLVE_IT]: ['doSave'],
        [GAME_ACTIONS.BUILD_CARD]: ['cardName'],
        [GAME_ACTIONS.BUILD_LANDMARK]: ['name'],
        [GAME_ACTIONS.UNDO_BUILD]: [],
        [GAME_ACTIONS.NEXT_TURN]: [],
    };
    const expectedMoverIndexKeys = ['cardIndex', 'targetIndex'];

    assert.deepStrictEqual(Object.keys(expectedKeysByAction).sort(), Object.values(GAME_ACTIONS).sort());
    assert.deepStrictEqual(Object.keys(CANONICAL_ACTION_PAYLOAD_KEYS).sort(), Object.values(GAME_ACTIONS).sort());
    for (const action of Object.values(GAME_ACTIONS)) {
        const expectedKeys = action === GAME_ACTIONS.RESOLVE_MOVER ? expectedMoverIndexKeys : expectedKeysByAction[action];
        assert.deepStrictEqual(Array.from(CANONICAL_ACTION_PAYLOAD_KEYS[action]), expectedKeysByAction[action], `${action} canonical payload table changed`);
        assert.deepStrictEqual(Object.keys(canonicalizeActionData(action, noisyPayload)), expectedKeys, `${action} canonical payload keys changed`);
    }
});

runTest('normalizeClientActionId は現行protocolの境界と文字集合を固定する', () => {
    const cases = [
        ['a', 'a'],
        ['client-action_1:2', 'client-action_1:2'],
        ['x'.repeat(120), 'x'.repeat(120)],
        ['__proto__', '__proto__'],
        ['', ''],
        ['x'.repeat(121), ''],
        ['bad space', ''],
        ['m1.stream.1', ''],
        ['slash/action', ''],
        ['日本語', ''],
        [null, ''],
        [42, ''],
    ];
    for (const [input, expected] of cases) {
        assert.strictEqual(normalizeClientActionId(input), expected, String(input));
    }
});

runTest('accepted clientActionId は再送時に既存actionAcceptedを返すため保持できる', () => {
    const room = makeRoom();
    room.acceptedClientActions = {};
    const actionEntry = {
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 7,
        clientActionId: 'client-action-1',
    };

    rememberAcceptedClientAction(room, actionEntry);

    assert.strictEqual(findAcceptedClientAction(room, 'client-action-1', 0), actionEntry);
    assert.strictEqual(findAcceptedClientAction(room, 'client-action-1', 1), null);
    assert.strictEqual(findAcceptedClientAction(room, 'missing', 0), null);
});

runTest('acceptedClientActionRefs は reconnect ack metadata 用の最小refを返す', () => {
    const room = makeRoom();
    room.acceptedClientActions = {};
    const actionEntry = {
        action: 'nextTurn',
        data: {},
        playerIndex: 1,
        seq: 11,
        clientActionId: 'client-action-ref',
    };

    rememberAcceptedClientAction(room, actionEntry);

    assert.deepStrictEqual(acceptedClientActionRefs(room), [{ playerIndex: 1, clientActionId: 'client-action-ref', seq: 11 }]);
    const serverSource = fs.readFileSync(path.join(__dirname, '../../..', 'server.js'), 'utf8');
    const helperSource = fs.readFileSync(path.join(__dirname, '../../..', 'server', 'rejoinPayload.js'), 'utf8');
    const occurrences = helperSource.match(/acceptedClientActions: acceptedClientActionRefs/g) || [];
    assert.strictEqual(occurrences.length, 1);
    assert.ok(serverSource.includes('buildRejoinDataPayload(input.room, input.playerIndex)'));
    assert.ok(serverSource.includes("require('./server/rejoinPayload')"));
});

runTest('buildRejoinDataPayload は reconnect payload metadata を一箇所で組み立てる', () => {
    const room = makeRoom();
    room.gameStartPayload = { playerNames: ['Alice', 'Bob'] };
    room.stateSnapshot = { actionSeq: 3 };
    room.actionLog = [{ action: 'nextTurn', data: {}, seq: 4 }];
    room.hostPlayerIndex = 1;
    room.hostEpoch = 2;
    room.acceptedClientActions = {};
    rememberAcceptedClientAction(room, {
        action: 'buildCard',
        data: { cardName: '麦畑' },
        playerIndex: 0,
        seq: 5,
        clientActionId: 'ack-1',
    });

    const payload = buildRejoinDataPayload(room, 0);

    assert.strictEqual(payload.gameStartPayload, room.gameStartPayload);
    assert.strictEqual(payload.stateSnapshot, room.stateSnapshot);
    assert.strictEqual(payload.actionLog, room.actionLog);
    assert.deepStrictEqual(payload.acceptedClientActions, [{ playerIndex: 0, clientActionId: 'ack-1', seq: 5 }]);
    assert.strictEqual(payload.playerIndex, 0);
    assert.strictEqual(payload.hostPlayerIndex, 1);
    assert.strictEqual(payload.hostEpoch, 2);

    const overridePayload = buildRejoinDataPayload(room, 1, { stateSnapshot: null, actionLog: [], hostPlayerIndex: 0, hostEpoch: 9 });
    assert.strictEqual(overridePayload.stateSnapshot, null);
    assert.strictEqual(overridePayload.actionLog.length, 0);
    assert.strictEqual(overridePayload.hostPlayerIndex, 0);
    assert.strictEqual(overridePayload.hostEpoch, 9);
});

runTest('accepted clientActionId はactionLog内の既存entryからも見つけられる', () => {
    const room = makeRoom();
    const actionEntry = {
        action: 'buildCard',
        data: { cardName: '麦畑' },
        playerIndex: 0,
        seq: 3,
        clientActionId: 'client-action-log',
    };
    room.actionLog = [actionEntry];

    assert.strictEqual(findAcceptedClientAction(room, 'client-action-log', 0), actionEntry);
    assert.strictEqual(findAcceptedClientAction(room, 'client-action-log', 1), null);
});

runTest('accepted clientActionId は共通fixtureのsnapshot圧縮済みpendingを既承認として返す', () => {
    const fixture = makePendingAckRequiresLogOrSnapshotFixture();
    const room = makeRoom();
    const actionEntry = Object.assign({}, fixture.pendingAction);
    room.actionSeq = fixture.pendingAction.seq;
    room.gameStartPayload = Object.assign({}, fixture.snapshotCompactedBundle.gameStartPayload);
    room.stateSnapshot = Object.assign({}, fixture.snapshotCompactedBundle.stateSnapshot);
    room.actionLog = [];
    room.acceptedClientActions = {};

    rememberAcceptedClientAction(room, actionEntry);

    assert.ok(room.stateSnapshot.actionSeq >= fixture.pendingAction.seq);
    assert.strictEqual(findAcceptedClientAction(room, fixture.pendingAction.clientActionId, fixture.pendingAction.playerIndex), actionEntry);
    assert.strictEqual(findAcceptedClientAction(room, fixture.pendingAction.clientActionId, fixture.pendingAction.playerIndex + 1), null);
});

runTest('accepted clientActionId は旧形式cacheでも送信者一致時だけ返す', () => {
    const room = makeRoom();
    const actionEntry = {
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 8,
        clientActionId: 'legacy-client-action',
    };
    room.acceptedClientActions = {
        [actionEntry.clientActionId]: actionEntry,
    };

    assert.strictEqual(findAcceptedClientAction(room, actionEntry.clientActionId, 0), actionEntry);
    assert.strictEqual(findAcceptedClientAction(room, actionEntry.clientActionId, 1), null);
});

runTest('validateGameAction は accepted payload を canonicalize できるdataへ正規化する', () => {
    const room = makeRoom();
    room.canonicalMirror = createRoomMirror(room);
    const validation = validateGameAction(room, { playerIndex: 0 }, 'rollDice', { forceDice: null, tunaDice: null, extra: 'drop' });
    assert.strictEqual(validation.ok, true);
    const safeData = canonicalizeActionData('rollDice', validation.data);
    assert.deepStrictEqual(Object.keys(safeData).sort(), ['forceDice', 'tunaDice']);
});

runTest('nextRoomActionSeq は未compact actionで stateSnapshot.actionSeq を進めない', () => {
    const room = makeRoom();
    room.actionSeq = 10;
    room.gameStartPayload.actionSeq = 10;
    room.stateSnapshot = makeSnapshot({ actionSeq: 8 });

    const seq = nextRoomActionSeq(room);

    assert.strictEqual(seq, 11);
    assert.strictEqual(room.actionSeq, 11);
    assert.strictEqual(room.gameStartPayload.actionSeq, 11);
    assert.strictEqual(room.stateSnapshot.actionSeq, 8);
});
