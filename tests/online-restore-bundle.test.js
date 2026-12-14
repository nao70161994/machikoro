'use strict';

const assert = require('assert');
const vm = require('vm');
const { runTest } = require('./helpers/test-utils');
const { loadOnlineRuntime } = require('./helpers/online-runtime');
const {
    makePendingAckRequiresLogOrSnapshotFixture,
    makeSeqRankUsesMaxFieldsFixture,
} = require('./helpers/online-restore-fixtures');

const { CARDS, Player, GAME_PHASES } = loadOnlineRuntime();

runTest('rejoinData は署名なしsnapshotでローカル完全actionLogを短い残差logで上書きしない', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    const game = new rt.GameManager(2);
    rt.setGame(game);
    for (const card of CARDS) rt.getShopStock()[card.name] = 6;
    rt.initSocket();
    rt.window.MACHIKORO_ONLINE_REJOIN_ACTION_LOG_PLAN_AUTHORITY_ENABLED = true;
    rt.setOnlineState({
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 1,
        myPlayerName: 'Bob',
        reconnectToken: 'token-bob',
        isRoomHost: false,
    });
    const fullActionLog = [
        { action: 'rollDice', data: { forceDice: 1 }, playerIndex: 0, seq: 1 },
        { action: 'nextTurn', data: {}, playerIndex: 0, seq: 2 },
    ];
    const gameStartPayload = {
        schemaVersion: 2,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 2,
    };
    rt.localStorage.setItem('onlineGameStart', JSON.stringify(gameStartPayload));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify(fullActionLog));
    const stateSnapshot = rt.buildOnlineSnapshot();
    stateSnapshot.actionSeq = 2;

    rt.getSocketHandlers().rejoinData({
        gameStartPayload: Object.assign({}, gameStartPayload),
        stateSnapshot,
        actionLog: [],
        playerIndex: 1,
        hostPlayerIndex: 0,
        hostEpoch: 1,
    });

    const storedActionLog = rt._readOnlineActionLog();
    assert.strictEqual(storedActionLog.length, 2);
    assert.strictEqual(JSON.stringify(storedActionLog.map(entry => entry.seq)), JSON.stringify([1, 2]));
    assert.strictEqual(JSON.parse(rt.localStorage.getItem('onlineActionLog')).length, 2);
    const selection = rt.getRejoinActionLogPlanSelection();
    assert.strictEqual(selection.source, 'pure-plan');
    assert.strictEqual(selection.matched, true);
    assert.strictEqual(selection.plan.reason, 'stored-unsigned-full-log');
    assert.strictEqual(selection.plan.actionLog.length, 2);

    // The same sequence range from a previous match cannot fill a new snapshot.
    rt.getSocketHandlers().rejoinData({
        gameStartPayload: { ...gameStartPayload, gameGeneration: 1 },
        stateSnapshot,
        actionLog: [],
        playerIndex: 1,
        hostPlayerIndex: 0,
        hostEpoch: 1,
    });
    const next = rt.getRejoinActionLogPlanSelection();
    assert.strictEqual(next.plan.persistBundle, false);
    assert.strictEqual(next.plan.actionLog.length, 0);
    assert.strictEqual(rt._readLocalRestoreBundle(), null);

});

runTest('gameStart は restore bundle を room-scoped key にも保存する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 0 });

    rt.getSocketHandlers().gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
        actionSeq: 0,
    });

    const scopedGameStart = JSON.parse(rt.localStorage.getItem(rt._onlineRoomStorageKey('onlineGameStart', 'ROOM01')));
    const scopedActionLog = JSON.parse(rt.localStorage.getItem(rt._onlineRoomStorageKey('onlineActionLog', 'ROOM01')));
    assert.strictEqual(scopedGameStart.hostPlayerIndex, 0);
    assert.strictEqual(scopedGameStart.actionSeq, 0);
    assert.deepStrictEqual(scopedActionLog, []);
});

runTest('rejoinData は canonical に受理済みの未ackアクションを破棄する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.window.MACHIKORO_ONLINE_PENDING_RECONCILIATION_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_REJOIN_PERSISTENCE_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_REJOIN_PERSISTENCE_EFFECT_AUTHORITY_ENABLED = true;
    const handlers = rt.getSocketHandlers();

    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
    });
    rt.getGame().phase = GAME_PHASES.BUILD;
    rt.sendAction('nextTurn', {});
    const pending = rt._readPendingOutboundAction();
    assert.ok(pending);

    handlers.rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
        },
        stateSnapshot: null,
        actionLog: [{
            action: pending.action,
            data: pending.data,
            playerIndex: pending.playerIndex,
            seq: pending.seq,
            clientActionId: pending.clientActionId,
        }],
        playerIndex: 0,
        hostPlayerIndex: 0,
    });

    assert.strictEqual(rt._readPendingOutboundAction(), null);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getPendingReconciliationPlanSelection()
    )), {
        plan: { accepted: true, reason: 'replay-log' },
        source: 'pure-plan',
        matched: true,
        fallbackReason: '',
    });
    assert.strictEqual(rt.getOnlineRejoinPersistencePlanSelection().source, 'pure-plan');
    assert.strictEqual(
        rt.getOnlineRejoinPersistencePlanSelection().plan.clearPendingOutboundAction,
        true
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getOnlineRejoinPersistenceEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
});

runTest('rejoinData は snapshot に畳み込まれた未ackアクションを再送しない', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
        actionSeq: 0,
    });
    rt.getGame().phase = GAME_PHASES.BUILD;
    rt.sendAction('nextTurn', {});
    const pending = rt._readPendingOutboundAction();
    const beforeEmitCount = rt.getSocketEmits().length;
    rt.applyAction('nextTurn', {});
    const stateSnapshot = rt.buildOnlineSnapshot();
    stateSnapshot.actionSeq = pending.seq;

    handlers.rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            actionSeq: pending.seq,
        },
        stateSnapshot,
        actionLog: [],
        acceptedClientActions: [{ playerIndex: pending.playerIndex, clientActionId: pending.clientActionId, seq: pending.seq }],
        playerIndex: 0,
        hostPlayerIndex: 0,
    });

    assert.strictEqual(rt._readPendingOutboundAction(), null);
    assert.strictEqual(rt.getSocketEmits().length, beforeEmitCount);
    assert.strictEqual(rt.getGame().currentPlayerIndex, 1);
});

runTest('rejoinData は受理済みclientActionIdでsnapshot未達seqの未ackアクションを破棄する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
        actionSeq: 0,
    });
    rt.getGame().phase = GAME_PHASES.BUILD;
    rt.sendAction('nextTurn', {});
    const pending = rt._readPendingOutboundAction();
    const beforeEmitCount = rt.getSocketEmits().length;
    const stateSnapshot = rt.buildOnlineSnapshot();
    stateSnapshot.actionSeq = pending.seq - 1;

    handlers.rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            actionSeq: pending.seq - 1,
        },
        stateSnapshot,
        actionLog: [],
        acceptedClientActions: [{ playerIndex: pending.playerIndex, clientActionId: pending.clientActionId, seq: pending.seq + 20 }],
        playerIndex: 0,
        hostPlayerIndex: 0,
    });

    assert.strictEqual(rt._readPendingOutboundAction(), null);
    assert.strictEqual(rt.getSocketEmits().length, beforeEmitCount);
    assert.strictEqual(rt.getGame().currentPlayerIndex, 0);
});

function verifyRematchResend(wire) {
    const rt = loadOnlineRuntime();
    const gameSchema = wire ? { actionVersion: 1, snapshotVersion: 1 } : null;
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = wire;
    rt.window.MACHIKORO_GAME_SCHEMA_WIRE_ENABLED = wire;
    rt.window.MACHIKORO_ONLINE_PENDING_RESEND_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_PENDING_RESEND_EFFECT_AUTHORITY_ENABLED = true;
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.gameStart({
        gameGeneration: 2, gameSchema,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
    });
    rt.getGame().phase = GAME_PHASES.BUILD;
    rt.sendAction('nextTurn', {});
    const pending = rt._readPendingOutboundAction();
    assert.strictEqual(pending.gameGeneration, 2);
    const beforeEmitCount = rt.getSocketEmits().length;

    handlers.rejoinData({
        gameStartPayload: {
            gameGeneration: 2, gameSchema,
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
        },
        stateSnapshot: null,
        actionLog: [],
        playerIndex: 0,
        hostPlayerIndex: 0,
    });

    assert.deepStrictEqual(rt._readPendingOutboundAction(), pending);
    assert.strictEqual(rt.getSocketEmits().length, beforeEmitCount + 1);
    assert.strictEqual(rt.getSocketEmits()[rt.getSocketEmits().length - 1].name, 'gameAction');
    assert.strictEqual(rt.getSocketEmits()[rt.getSocketEmits().length - 1].payload.clientActionId, pending.clientActionId);
    assert.deepStrictEqual(rt.getSocketEmits()[beforeEmitCount].payload, rt.getSocketEmits()[beforeEmitCount - 1].payload);
    assert.strictEqual(rt.getSocketEmits()[beforeEmitCount].payload.schemaVersion, wire ? 1 : undefined);
    assert.strictEqual(rt.getOnlinePendingResendPlanSelection().source, 'pure-plan');
    assert.strictEqual(
        rt.getOnlinePendingResendPlanSelection().plan.decision,
        'resend'
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getOnlinePendingResendEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
}

runTest('rejoinData は canonical に無い未ackアクションを保持して再送する', () => verifyRematchResend(false));
runTest('再戦の再送はv1スキーマと元の操作IDを維持する', () => verifyRematchResend(true));

runTest('rejoinData はホスト移譲後の旧ホストCPU pending actionを再送しない', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_ONLINE_PENDING_RESEND_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_PENDING_RESEND_EFFECT_AUTHORITY_ENABLED = true;
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-a',
        isRoomHost: false,
    });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 7,
        clientActionId: 'old-host-cpu-action',
    }));

    rt.getSocketHandlers().rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob', 'CPU'],
            playerSettings: [{ type: 'human' }, { type: 'human' }, { type: 'cpu', difficulty: 'normal' }],
            cpuSpeed: 1500,
            playerOrder: [2, 0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            hostPlayerIndex: 1,
            hostEpoch: 1,
            actionSeq: 6,
        },
        stateSnapshot: null,
        actionLog: [],
        playerIndex: 0,
        hostPlayerIndex: 1,
        hostEpoch: 1,
    });

    assert.strictEqual(rt.getSocketEmits().length, 0);
    assert.strictEqual(rt._readPendingOutboundAction(), null);
    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, false);
    assert.strictEqual(rt.getOnlinePendingResendPlanSelection().source, 'pure-plan');
    assert.strictEqual(rt.getOnlinePendingResendPlanSelection().plan.decision, 'clear');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getOnlinePendingResendEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
});

runTest('rejoinData は stateSnapshot actionSeq だけ高い場合もclientActionId付きpendingを受理済みにしない', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
        actionSeq: 0,
    });
    rt.getGame().phase = GAME_PHASES.BUILD;
    rt.sendAction('nextTurn', {});
    const pending = rt._readPendingOutboundAction();
    const beforeEmitCount = rt.getSocketEmits().length;
    const stateSnapshot = rt.buildOnlineSnapshot();
    stateSnapshot.actionSeq = pending.seq + 10;

    handlers.rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            actionSeq: pending.seq + 10,
        },
        stateSnapshot,
        actionLog: [],
        acceptedClientActions: [],
        playerIndex: 0,
        hostPlayerIndex: 0,
    });

    assert.strictEqual(rt._readPendingOutboundAction().clientActionId, pending.clientActionId);
    assert.strictEqual(rt.getSocketEmits().length, beforeEmitCount + 1);
    assert.strictEqual(rt.getSocketEmits()[rt.getSocketEmits().length - 1].payload.clientActionId, pending.clientActionId);
});

runTest('rejoinData は actionSeq だけ高い場合は未ackアクションを受理済みにしない', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
    });
    rt.getGame().phase = GAME_PHASES.BUILD;
    rt.sendAction('nextTurn', {});
    const pending = rt._readPendingOutboundAction();
    const beforeEmitCount = rt.getSocketEmits().length;

    handlers.rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            actionSeq: pending.seq + 5,
        },
        stateSnapshot: null,
        actionLog: [],
        playerIndex: 0,
        hostPlayerIndex: 0,
    });

    assert.deepStrictEqual(rt._readPendingOutboundAction(), pending);
    assert.strictEqual(rt.getSocketEmits().length, beforeEmitCount + 1);
    assert.strictEqual(rt.getSocketEmits()[rt.getSocketEmits().length - 1].payload.clientActionId, pending.clientActionId);
});

runTest('rejoinData は localStorage の古い高 actionSeq を canonical 値で上書きする', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({
        schemaVersion: 2,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 99,
    }));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.rejoinData({
        gameStartPayload: {
            schemaVersion: 2,
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            reconnectTokenHashes: ['hash-a', 'hash-b'],
            hostPlayerIndex: 0,
            hostEpoch: 0,
            actionSeq: 1,
        },
        stateSnapshot: null,
        actionLog: [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 }],
        playerIndex: 0,
        hostPlayerIndex: 0,
        hostEpoch: 0,
    });

    const stored = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    assert.strictEqual(stored.actionSeq, 1);
});

runTest('rejoinData は共通fixtureの最大 actionSeq を local sequencing 用に保存する', () => {
    const fixture = makeSeqRankUsesMaxFieldsFixture();
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();

    rt.getSocketHandlers().rejoinData({
        gameStartPayload: Object.assign({}, fixture.gameStartPayload),
        stateSnapshot: null,
        actionLog: fixture.actionLog,
        playerIndex: fixture.playerIndex,
        hostPlayerIndex: fixture.gameStartPayload.hostPlayerIndex,
        hostEpoch: fixture.expectedRank.hostEpoch,
    });

    const stored = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    assert.strictEqual(stored.hostEpoch, fixture.expectedRank.hostEpoch);
    assert.strictEqual(stored.actionSeq, fixture.expectedRank.actionSeq);
});

runTest('_onlineRestoreRank は共通fixtureのreplay可能action数を復元rankに使う', () => {
    const fixture = makeSeqRankUsesMaxFieldsFixture();
    const rt = loadOnlineRuntime();

    const rank = rt._onlineRestoreRank(
        Object.assign({}, fixture.gameStartPayload),
        Object.assign({}, fixture.stateSnapshotOverrides),
        fixture.actionLog
    );
    assert.strictEqual(rank.hostEpoch, fixture.expectedRank.hostEpoch);
    assert.strictEqual(rank.actionSeq, fixture.expectedRank.actionSeq);
});

runTest('_onlineRestoreRank は未知actionをreplay可能件数に含めない', () => {
    const rt = loadOnlineRuntime();
    const rank = rt._onlineRestoreRank(
        { hostEpoch: 1, actionSeq: 20 },
        { actionSeq: 4 },
        [
            { action: 'unknownAction', data: {}, playerIndex: 0, seq: 5 },
            { action: 'nextTurn', data: {}, playerIndex: 0, seq: 6 },
        ]
    );
    assert.strictEqual(rank.hostEpoch, 1);
    assert.strictEqual(rank.actionSeq, 5);
});

runTest('rejoinData は共通fixtureで aggregate actionSeq だけでは pending をack扱いしない', () => {
    const fixture = makePendingAckRequiresLogOrSnapshotFixture();
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: fixture.pendingAction.playerIndex,
        myPlayerName: fixture.serverBundle.gameStartPayload.playerNames[fixture.pendingAction.playerIndex],
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
        isRoomHost: true,
    });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify(fixture.pendingAction));

    rt.getSocketHandlers().rejoinData(fixture.serverBundle);

    const stored = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    const pending = rt._readPendingOutboundAction();
    assert.strictEqual(stored.actionSeq, fixture.serverBundle.gameStartPayload.actionSeq);
    assert.strictEqual(pending.action, fixture.pendingAction.action);
    assert.deepStrictEqual(Object.assign({}, pending.data), fixture.pendingAction.data);
    assert.strictEqual(pending.playerIndex, fixture.pendingAction.playerIndex);
    assert.strictEqual(pending.seq, fixture.pendingAction.seq);
    assert.strictEqual(pending.clientActionId, fixture.pendingAction.clientActionId);
    assert.strictEqual(rt.getSocketEmits().filter(e => e.name === 'gameAction').length, 1);
});

runTest('rejoinData は共通fixtureで stateSnapshot に畳み込まれた pending をack扱いする', () => {
    const fixture = makePendingAckRequiresLogOrSnapshotFixture();
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: fixture.pendingAction.playerIndex,
        myPlayerName: fixture.snapshotCompactedBundle.gameStartPayload.playerNames[fixture.pendingAction.playerIndex],
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
        isRoomHost: true,
    });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify(fixture.pendingAction));

    rt.getSocketHandlers().rejoinData(Object.assign({}, fixture.snapshotCompactedBundle, {
        restoreAudit: { signature: 'signed' },
    }));

    const stored = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    assert.strictEqual(stored.actionSeq, fixture.snapshotCompactedBundle.gameStartPayload.actionSeq);
    assert.strictEqual(rt._readPendingOutboundAction(), null);
    assert.strictEqual(rt.getSocketEmits().filter(e => e.name === 'gameAction').length, 0);
    assert.strictEqual(rt.getGame().currentPlayerIndex, fixture.snapshotCompactedBundle.stateSnapshot.currentPlayerIndex);
});

runTest('rejoinData は別roomの未ackアクションを再送しない', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
        isRoomHost: true,
    });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'OTHER',
        clientActionId: 'other-room-action',
    }));

    rt.getSocketHandlers().rejoinData({
        gameStartPayload: {
            schemaVersion: 2,
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            reconnectTokenHashes: ['hash-a', 'hash-b'],
            hostPlayerIndex: 0,
            hostEpoch: 0,
            actionSeq: 0,
        },
        stateSnapshot: null,
        actionLog: [],
        playerIndex: 0,
        hostPlayerIndex: 0,
        hostEpoch: 0,
    });

    assert.strictEqual(rt.getSocketEmits().some(e => e.name === 'gameAction' && e.payload.clientActionId === 'other-room-action'), false);
    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction'), null);
});

runTest('rejoinData はroomIdなし未ackアクションを再送しない', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
        isRoomHost: true,
    });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        clientActionId: 'legacy-roomless-action',
    }));

    rt.getSocketHandlers().rejoinData({
        gameStartPayload: {
            schemaVersion: 2,
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            reconnectTokenHashes: ['hash-a', 'hash-b'],
            hostPlayerIndex: 0,
            hostEpoch: 0,
            actionSeq: 0,
        },
        stateSnapshot: null,
        actionLog: [],
        playerIndex: 0,
        hostPlayerIndex: 0,
        hostEpoch: 0,
    });

    assert.strictEqual(rt.getSocketEmits().some(e => e.name === 'gameAction' && e.payload.clientActionId === 'legacy-roomless-action'), false);
    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction'), null);
});

for (const enabled of [false, true]) {
    runTest(`rejoinData は別ホストの部屋へ新しい世代を再提案せず復帰する (authority=${enabled})`, () => {
        for (const localEpoch of [2, 3]) {
            const rt = loadOnlineRuntime();
            rt.initSocket();
            rt.window.MACHIKORO_ONLINE_LOCAL_HOST_RESTORE_OFFER_PLAN_AUTHORITY_ENABLED = enabled;
            rt.setOnlineState({
                myOriginalPlayerIndex: 1,
                myPlayerName: 'Bob',
                myRoomId: 'ROOM01',
                reconnectToken: 'token-bob',
                isRoomHost: true,
                isReconnectingOnline: true,
            });
            const start = {
                schemaVersion: 2,
                playerNames: ['Alice', 'Bob'],
                playerSettings: [{ type: 'human' }, { type: 'human' }],
                cpuSpeed: 1500,
                playerOrder: [0, 1],
                enabledCards: CARDS.map(c => c.name),
                enabledLandmarks: Player.landmarkNames(),
                reconnectTokenHashes: ['hash-a', 'hash-b'],
                hostPlayerIndex: 0,
                hostEpoch: 2,
                actionSeq: 0,
            };
            rt.localStorage.setItem('onlineGameStart', JSON.stringify({
                ...start, hostPlayerIndex: 1, hostEpoch: localEpoch, actionSeq: 1,
            }));
            rt.localStorage.setItem('onlineActionLog', JSON.stringify([
                { action: 'rollDice', data: { forceDice: 1 }, playerIndex: 0, seq: 1 },
            ]));
            const rejoin = () => rt.getSocketHandlers().rejoinData({
                gameStartPayload: { ...start }, stateSnapshot: null, actionLog: [],
                playerIndex: 1, hostPlayerIndex: 0, hostEpoch: 2,
            });
            assert.strictEqual(rejoin(), true);
            const selection = rt.getLocalHostRestoreOfferPlanSelection();
            assert.strictEqual(selection.source, enabled ? 'pure-plan' : 'legacy');
            assert.strictEqual(selection.matched, true);
            assert.strictEqual(selection.plan.reason, 'server-host-authority');
            assert.strictEqual(rejoin(), true);
            assert.strictEqual(rt.getSocketEmits().some(e => e.name === 'recreateRoom'), false);
            assert.strictEqual(rt.getOnlineState().isRoomHost, false);
            assert.strictEqual(rt.getOnlineState().isReconnectingOnline, false);
            const stored = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
            assert.strictEqual(stored.hostPlayerIndex, 0);
            assert.strictEqual(stored.hostEpoch, 2);
            assert.strictEqual(stored.actionSeq, 0);
        }
    });
}

runTest('_tryRestoreRoom は未ackアクションを復元actionLogへ混ぜない', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        isRoomHost: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: 'ROOM01',
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken: 'token',
        isRoomHost: true,
    }));
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({
        schemaVersion: 2,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
    }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([{ action: 'rollDice', data: { forceDice: 1 }, playerIndex: 0 }]));
    rt.sendAction('nextTurn', {});

    rt._tryRestoreRoom();

    const emitted = rt.getSocketEmits().filter(e => e.name === 'recreateRoom').pop();
    assert.ok(emitted);
    assert.strictEqual(emitted.payload.gameStartPayload.hostPlayerIndex, 0);
    assert.strictEqual(emitted.payload.actionLog.length, 1);
    assert.strictEqual(emitted.payload.actionLog.some(entry => entry.action === 'nextTurn'), false);
    assert.strictEqual(rt._readPendingOutboundAction().action, 'nextTurn');
});

runTest('_tryRestoreRoom は別roomの未ackアクションを復元actionLogへ混ぜない', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        isRoomHost: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({
        schemaVersion: 2,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
    }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([{ action: 'rollDice', data: { forceDice: 1 }, playerIndex: 0 }]));
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'OTHER',
        clientActionId: 'other-room-action',
    }));

    rt._tryRestoreRoom();

    const emitted = rt.getSocketEmits().filter(e => e.name === 'recreateRoom').pop();
    assert.ok(emitted);
    assert.strictEqual(emitted.payload.actionLog.length, 1);
    assert.strictEqual(emitted.payload.actionLog.some(entry => entry.clientActionId === 'other-room-action'), false);
});

runTest('_tryRestoreRoom はroomIdなし未ackアクションを復元actionLogへ混ぜない', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        isRoomHost: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({
        schemaVersion: 2,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
    }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([{ action: 'rollDice', data: { forceDice: 1 }, playerIndex: 0 }]));
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        clientActionId: 'legacy-roomless-action',
    }));

    rt._tryRestoreRoom();

    const emitted = rt.getSocketEmits().filter(e => e.name === 'recreateRoom').pop();
    assert.ok(emitted);
    assert.strictEqual(emitted.payload.actionLog.length, 1);
    assert.strictEqual(emitted.payload.actionLog.some(entry => entry.clientActionId === 'legacy-roomless-action'), false);
});

runTest('ROOM_NOT_FOUND のホスト復元経路は未ackアクションを消さずに送る', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        isRoomHost: true,
        isReconnectingOnline: false,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: 'ROOM01',
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken: 'token',
        isRoomHost: true,
    }));
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({
        schemaVersion: 2,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
    }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([]));
    rt.sendAction('nextTurn', {});
    rt.setOnlineState({ isReconnectingOnline: true });

    rt.handleAppError('ROOM_NOT_FOUND');

    const emitted = rt.getSocketEmits().filter(e => e.name === 'recreateRoom').pop();
    assert.ok(emitted);
    assert.strictEqual(emitted.payload.gameStartPayload.hostPlayerIndex, 0);
    assert.strictEqual(emitted.payload.actionLog.length, 0);
    assert.strictEqual(rt._readPendingOutboundAction().action, 'nextTurn');
});

runTest('_tryRestoreRoom は同内容の過去ログがあっても未ackアクションを復元ログへ混ぜない', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        isRoomHost: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({
        schemaVersion: 2,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
    }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([
        { action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 },
    ]));
    rt.sendAction('nextTurn', {});

    rt._tryRestoreRoom();

    const emitted = rt.getSocketEmits().filter(e => e.name === 'recreateRoom').pop();
    assert.ok(emitted);
    assert.strictEqual(emitted.payload.actionLog.length, 1);
    assert.strictEqual(emitted.payload.actionLog.some(entry => typeof entry.clientActionId === 'string'), false);
    assert.strictEqual(rt._readPendingOutboundAction().action, 'nextTurn');
});

runTest('_tryRestoreRoom は古い復元schemaを送信せず破棄する', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        isRoomHost: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        hostPlayerIndex: 0,
    }));

    rt._tryRestoreRoom();

    const emitted = rt.getSocketEmits().filter(e => e.name === 'recreateRoom').pop();
    assert.strictEqual(emitted, undefined);
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart'), null);
    assert.strictEqual(rt.elements.onlineStatus.textContent, '❌ 古い復元データのため再接続できません');
});

runTest('hostChanged 後のホスト復元payloadは新ホストindexを保存する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.roomJoined({ roomId: 'ROOM01', playerIndex: 1, reconnectToken: 'token-bob' });
    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
        hostEpoch: Number.MAX_SAFE_INTEGER,
    });

    rt.localStorage.setItem('onlineStateSnapshot:room:ROOM01', '{"actionSeq":42}');
    const restoreAudit = { signed: true, signedStartSeq: 42, signature: 'renewed' };
    handlers.hostChanged({ newHostPlayerIndex: 1, gameGeneration: 0, restoreAudit, snapshotSeq: 42 });
    handlers.playerRejoined({ playerIndex: 0, playerName: 'Alice', gameGeneration: 0,
        reconnectTokenHashes: ['next-a', 'hash-b'], restoreAudit: { ...restoreAudit, signature: 'updated' }, snapshotSeq: 42 });
    assert.strictEqual(JSON.parse(rt.localStorage.getItem('onlineRestoreAudit')).signature, 'updated');
    assert.strictEqual(JSON.parse(rt.localStorage.getItem('onlineGameStart')).reconnectTokenHashes[0], 'next-a');
    const storedGameStart = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    assert.strictEqual(storedGameStart.hostPlayerIndex, 1);
    assert.strictEqual(storedGameStart.hostEpoch, Number.MAX_SAFE_INTEGER);

    rt._tryRestoreRoom();

    const emitted = rt.getSocketEmits().filter(e => e.name === 'recreateRoom').pop();
    assert.ok(emitted);
    assert.strictEqual(emitted.payload.playerIndex, 1);
    assert.strictEqual(emitted.payload.gameStartPayload.hostPlayerIndex, 1);
});

runTest('rejoinData は hostPlayerIndex 欠落時に非ホスト扱いへ倒す', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ isRoomHost: true });
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
        },
        stateSnapshot: null,
        actionLog: [],
        playerIndex: 0,
    });

    assert.strictEqual(rt.getOnlineState().isRoomHost, false);
});

runTest('_readOnlineActionLog は不正形を空配列へ正規化する', () => {
    const rt = loadOnlineRuntime();
    rt.localStorage.setItem('onlineActionLog', JSON.stringify({ action: 'nextTurn', data: {} }));
    assert.strictEqual(rt._readOnlineActionLog().length, 0);

    rt.localStorage.setItem('onlineActionLog', JSON.stringify([null, { data: {} }, { action: 'nextTurn' }]));
    const log = rt._readOnlineActionLog();
    assert.strictEqual(log.length, 1);
    assert.strictEqual(log[0].action, 'nextTurn');
    assert.strictEqual(Object.keys(log[0].data).length, 0);
});

runTest('restore bundle read は current room の scoped copy を legacy より優先する', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM02' });
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({ roomMarker: 'legacy', actionSeq: 1 }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([{ action: 'nextTurn', seq: 1 }]));
    rt.localStorage.setItem('onlineStateSnapshot', JSON.stringify({ roomMarker: 'legacy', actionSeq: 1 }));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineGameStart', 'ROOM02'), JSON.stringify({ roomMarker: 'scoped', actionSeq: 8 }));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineActionLog', 'ROOM02'), JSON.stringify([{ action: 'buildLandmark', data: { name: '駅' }, seq: 8 }]));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineStateSnapshot', 'ROOM02'), JSON.stringify({ roomMarker: 'scoped', actionSeq: 7 }));

    assert.strictEqual(rt._readOnlineGameStartPayload().roomMarker, 'scoped');
    assert.strictEqual(rt._readOnlineStateSnapshot().roomMarker, 'scoped');
    const actionLog = rt._readOnlineActionLog();
    assert.strictEqual(actionLog.length, 1);
    assert.strictEqual(actionLog[0].action, 'buildLandmark');
    assert.strictEqual(actionLog[0].seq, 8);
});

runTest('restore bundle read は壊れた scoped copy を捨てて legacy へfallbackする', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM02' });
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({ roomMarker: 'legacy-start', actionSeq: 1 }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([{ action: 'nextTurn', seq: 1 }]));
    rt.localStorage.setItem('onlineStateSnapshot', JSON.stringify({ roomMarker: 'legacy-snapshot', actionSeq: 1 }));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineGameStart', 'ROOM02'), '{broken');
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineActionLog', 'ROOM02'), '{broken');
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineStateSnapshot', 'ROOM02'), '{broken');

    assert.strictEqual(rt._readOnlineGameStartPayload().roomMarker, 'legacy-start');
    assert.strictEqual(rt._readOnlineStateSnapshot().roomMarker, 'legacy-snapshot');
    const actionLog = rt._readOnlineActionLog();
    assert.strictEqual(actionLog.length, 1);
    assert.strictEqual(actionLog[0].action, 'nextTurn');
});

runTest('restore bundle read は scoped copy がなければ legacy へfallbackする', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM02' });
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({ roomMarker: 'legacy', actionSeq: 1 }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([{ action: 'nextTurn', seq: 1 }]));
    rt.localStorage.setItem('onlineStateSnapshot', JSON.stringify({ roomMarker: 'legacy', actionSeq: 1 }));

    assert.strictEqual(rt._readOnlineGameStartPayload().roomMarker, 'legacy');
    assert.strictEqual(rt._readOnlineStateSnapshot().roomMarker, 'legacy');
    const actionLog = rt._readOnlineActionLog();
    assert.strictEqual(actionLog.length, 1);
    assert.strictEqual(actionLog[0].action, 'nextTurn');
});

runTest('_saveActionLog はサーバー署名snapshot受信時にsnapshot以前のactionLogをpruneする', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM01' });
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({ actionSeq: 0 }));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([
        { action: 'nextTurn', data: {}, seq: 199, playerIndex: 0, restoreActionAudit: { schemaVersion: 1, roomId: 'ROOM01', signed: true } },
        { action: 'nextTurn', data: {}, seq: 200, playerIndex: 1, restoreActionAudit: { schemaVersion: 1, roomId: 'ROOM01', signed: true } },
    ]));
    const stateSnapshot = { actionSeq: 201, currentPlayerIndex: 1, players: [], shopStock: {} };
    const restoreAudit = { schemaVersion: 1, roomId: 'ROOM01', signed: true };

    rt._saveActionLog('nextTurn', {}, { seq: 201, playerIndex: 0, stateSnapshot, restoreAudit });

    const log = rt._readOnlineActionLog();
    assert.strictEqual(log.length, 0);
    assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineStateSnapshot')), stateSnapshot);
    assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineRestoreAudit')), restoreAudit);
    assert.strictEqual(JSON.parse(rt.localStorage.getItem('onlineGameStart')).actionSeq, 201);
});

runTest('不完全な署名なし履歴はlive restore書込みと自動復元をquarantineする', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 0 });
    const gameStart = {
        schemaVersion: 2,
        actionSeq: 200,
        hostPlayerIndex: 0,
        reconnectTokenHashes: ['hash-a', 'hash-b'],
    };
    const log = Array.from({ length: 200 }, (_, index) => ({
        action: 'nextTurn', data: {}, seq: index + 1, playerIndex: index % 2,
    }));
    rt.localStorage.setItem('onlineGameStart', JSON.stringify(gameStart));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify(log));
    rt.localStorage.setItem('onlineRestoreBundleStatus', JSON.stringify({
        schemaVersion: 1, status: 'incomplete', observedSeq: 203, completeThroughSeq: 200,
    }));

    rt._saveActionLog('nextTurn', {}, { seq: 204, playerIndex: 0 });
    rt._writeOnlineGameStartPatch({ actionSeq: 204 });

    assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineGameStart')), gameStart);
    assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineActionLog')), log);
    assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), true);
    assert.strictEqual(rt._readLocalRestoreBundle(), null);
    assert.strictEqual(rt._tryRestoreRoom(), false);
    assert.strictEqual(rt.getSocketEmits().some(entry => entry.name === 'recreateRoom'), false);

    rt._clearOnlineRestoreBundle();
    assert.strictEqual(rt.localStorage.getItem('onlineRestoreBundleStatus'), null);
});

runTest('_saveActionLog はしきい値超過時も署名済みactionLogを維持してsnapshotを補助保存する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    const game = rt.getGame();
    game.currentPlayer().coins = 9;
    for (let i = 0; i < 200; i++) {
        rt._saveActionLog('nextTurn', {});
    }
    rt._saveActionLog('buildLandmark', { name: '駅' });
    const log = rt._readOnlineActionLog();
    const snapshot = JSON.parse(rt.localStorage.getItem('onlineStateSnapshot'));
    assert.strictEqual(log.length, 201);
    assert.strictEqual(log[200].action, 'buildLandmark');
    assert.strictEqual(snapshot.players[0].coins, 9);
    game.currentPlayer().coins = 10;
    rt._saveActionLog('nextTurn', {});
    assert.strictEqual(rt._readOnlineActionLog().length, 202);
    assert.strictEqual(rt.localStorage.getItem('onlineRestoreAudit'), null);
    rt.localStorage.setItem('onlineRestoreAudit', '{"kind":"snapshot"}');
    rt.localStorage.setItem('onlineActionLog', JSON.stringify(log.slice(0, 200)));
    rt._saveActionLog('nextTurn', {});
    assert.strictEqual(rt.localStorage.getItem('onlineRestoreAudit'), '{"kind":"snapshot"}');
    assert.strictEqual(JSON.parse(rt.localStorage.getItem('onlineStateSnapshot')).players[0].coins, 9);
});

runTest('_saveActionLog は restore bundle 更新を room-scoped key にも保存する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.setOnlineState({ myRoomId: 'ROOM01' });
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({ actionSeq: 0 }));
    const game = rt.getGame();
    game.currentPlayer().coins = 9;
    for (let i = 1; i <= 200; i++) {
        rt._saveActionLog('nextTurn', {}, { seq: i, playerIndex: 0 });
    }
    rt._saveActionLog('buildLandmark', { name: '駅' }, { seq: 201, playerIndex: 0 });

    const scopedGameStart = JSON.parse(rt.localStorage.getItem(rt._onlineRoomStorageKey('onlineGameStart', 'ROOM01')));
    const scopedActionLog = JSON.parse(rt.localStorage.getItem(rt._onlineRoomStorageKey('onlineActionLog', 'ROOM01')));
    const scopedSnapshot = JSON.parse(rt.localStorage.getItem(rt._onlineRoomStorageKey('onlineStateSnapshot', 'ROOM01')));
    assert.strictEqual(scopedGameStart.actionSeq, 201);
    assert.strictEqual(scopedActionLog.length, 201);
    assert.strictEqual(scopedActionLog[200].seq, 201);
    assert.strictEqual(scopedSnapshot.players[0].coins, 9);
    assert.strictEqual(rt.localStorage.getItem(rt._onlineRoomStorageKey('onlineRestoreAudit', 'ROOM01')), null);
});

runTest('_saveActionLog は未適用の受信actionをsnapshotのactionSeqに含めない', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    rt.localStorage.setItem('onlineGameStart', JSON.stringify({ actionSeq: 0 }));
    for (let i = 1; i <= 200; i++) {
        rt._saveActionLog('nextTurn', {}, { seq: i, playerIndex: 0 });
    }

    rt._saveActionLog('buildLandmark', { name: '駅' }, { seq: 201, playerIndex: 0 });

    const log = rt._readOnlineActionLog();
    const snapshot = JSON.parse(rt.localStorage.getItem('onlineStateSnapshot'));
    const storedGameStart = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    assert.strictEqual(snapshot.actionSeq, 200);
    assert.strictEqual(log.length, 201);
    assert.strictEqual(log[200].seq, 201);
    assert.strictEqual(storedGameStart.actionSeq, 201);
});

runTest('_saveActionLog は適用済みactionのsnapshot補助保存時もactionLogを維持する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    const game = rt.getGame();
    game.nextTurn();
    for (let i = 0; i < 200; i++) {
        rt._saveActionLog('rollDice', { forceDice: 1, tunaDice: null });
    }
    rt._saveActionLog('nextTurn', {}, { alreadyApplied: true });
    const log = rt._readOnlineActionLog();
    const snapshot = JSON.parse(rt.localStorage.getItem('onlineStateSnapshot'));
    assert.strictEqual(log.length, 201);
    assert.strictEqual(log[200].action, 'nextTurn');
    assert.strictEqual(snapshot.currentPlayerIndex, game.currentPlayerIndex);
    assert.strictEqual(snapshot.turnCount, game.turnCount);
});

function restoreHostRuntime() {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        myRoomId: 'ROOM01', myOriginalPlayerIndex: 0, myPlayerName: 'Alice',
        reconnectToken: 'token-alice', isRoomHost: true, isReconnectingOnline: true,
    });
    const start = {
        schemaVersion: 2, playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        playerOrder: [0, 1], hostPlayerIndex: 0, hostEpoch: 1,
        reconnectTokenHashes: ['hash-a', 'hash-b'], actionSeq: 0,
    };
    rt.localStorage.setItem('onlineGameStart', JSON.stringify(start));
    rt.localStorage.setItem('onlineSession', JSON.stringify({ roomId: 'ROOM01', playerIndex: 0 }));
    return { rt, start };
}

runTest('ログの部屋別保存だけが失敗した後は完全な再参加まで追記と自動復元を止める', () => {
    for (const failMarker of [false, true]) {
        const { rt, start } = restoreHostRuntime();
        const log = [
            { seq: 1, action: 'rollDice', data: { forceDice: 3 }, playerIndex: 0 },
            { seq: 2, action: 'nextTurn', data: {}, playerIndex: 0 },
            { seq: 3, action: 'rollDice', data: { forceDice: 4 }, playerIndex: 1 },
        ];
        const append = entry => rt._saveActionLog(entry.action, entry.data, entry);
        append(log[0]);
        const original = rt.localStorage.setItem.bind(rt.localStorage);
        rt.localStorage.setItem = (key, value) => {
            if (key === 'onlineActionLog:room:ROOM01' ||
                    (failMarker && key.startsWith('onlineRestoreBundleStatus'))) throw new Error('quota');
            original(key, value);
        };
        append(log[1]);
        rt.localStorage.setItem = original;
        append(log[2]);
        assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), true);
        assert.deepStrictEqual(Array.from(rt._readOnlineActionLog(), entry => entry.seq), [1]);
        rt.getSocketHandlers().appError('ROOM_NOT_FOUND');
        assert.strictEqual(rt.getSocketEmits().some(e => e.name === 'recreateRoom'), false);
        assert.ok(rt.localStorage.getItem('onlineSession'));
        assert.strictEqual(rt._readLocalRestoreBundle(), null);
        rt.setOnlineState({ myRoomId: 'OTHER' });
        assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), false);
        rt.setOnlineState({ myRoomId: 'ROOM01' });
        assert.strictEqual(rt.getSocketHandlers().rejoinData({
            gameStartPayload: start, actionLog: log, stateSnapshot: null,
            playerIndex: 0, hostPlayerIndex: 0, hostEpoch: 1,
        }), true);
        assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), false);
        assert.deepStrictEqual(Array.from(rt._readLocalRestoreBundle().actionLog, entry => entry.seq), [1, 2, 3]);
        assert.strictEqual(rt._tryRestoreRoom(), true);
    }
});

runTest('保存済みの欠番や重複はホスト復元・再提示・参加者候補の共通読取で隔離する', () => {
    for (const seqs of [[1, 3], [1, 1], [1, undefined], [3], [1, 2, 4]]) {
        const { rt } = restoreHostRuntime();
        rt.localStorage.setItem('onlineActionLog', JSON.stringify(
            seqs.map(seq => ({ action: 'nextTurn', seq }))
        ));
        assert.strictEqual(rt._tryRestoreRoom(), false);
        assert.strictEqual(rt._readLocalRestoreBundle(), null);
        assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), true);
        assert.ok(rt.localStorage.getItem('onlineSession'));
        assert.strictEqual(rt.getSocketEmits().some(e => e.name === 'recreateRoom'), false);
    }
});

runTest('署名付きsnapshot以後の連番を検査し、未署名snapshotで欠番を補わない', () => {
    for (const [signed, seq, allowed] of [[true, 202, true], [true, 203, false], [false, 202, false]]) {
        const { rt } = restoreHostRuntime();
        rt.localStorage.setItem('onlineStateSnapshot', JSON.stringify({ actionSeq: 201 }));
        rt.localStorage.setItem('onlineRestoreAudit', JSON.stringify({ signed }));
        rt.localStorage.setItem('onlineActionLog', JSON.stringify([{ action: 'nextTurn', seq }]));
        assert.strictEqual(!!rt._readLocalRestoreBundle(), allowed);
        assert.strictEqual(rt._tryRestoreRoom(), allowed);
        assert.strictEqual(rt.getSocketEmits().some(e => e.name === 'recreateRoom'), allowed);
    }
});

runTest('サーバーの現ホストは同じ世代の新しい履歴を提示し、採用後に再提示しない', () => {
    const { rt, start } = restoreHostRuntime();
    const actionLog = [{ seq: 1, action: 'rollDice', data: { forceDice: 3 }, playerIndex: 0 }];
    rt.localStorage.setItem('onlineActionLog', JSON.stringify(actionLog));
    const reply = { gameStartPayload: start, playerIndex: 0, hostPlayerIndex: 0, hostEpoch: 1 };
    const { rejoinData } = rt.getSocketHandlers();
    assert.strictEqual(rejoinData({ ...reply, actionLog: [] }), false);
    assert.strictEqual(rejoinData({ ...reply, actionLog }), true);
    const offers = rt.getSocketEmits().filter(e => e.name === 'recreateRoom');
    assert.strictEqual(offers.length, 1);
    assert.strictEqual(offers[0].payload.actionLog[0].seq, 1);
});

function prepareSnapshotRejoin() {
    const { rt, start } = restoreHostRuntime();
    start.cpuSpeed = 1500;
    start.enabledCards = CARDS.map(card => card.name);
    start.enabledLandmarks = Player.landmarkNames();
    start.actionSeq = 2;
    start.gameGeneration = 0;
    start.hostlessRestoreCapabilities = [1, 1];
    start.hostlessRestoreGeneration = 0;
    rt.setEnabledCards(new Set(start.enabledCards));
    rt.setEnabledLandmarks(new Set(start.enabledLandmarks));
    rt.setGame(new rt.GameManager(2));
    for (const card of CARDS) rt.getShopStock()[card.name] = 6;
    const stateSnapshot = rt.buildOnlineSnapshot();
    stateSnapshot.actionSeq = 2;
    const log = [
        { action: 'rollDice', data: { forceDice: 1 }, playerIndex: 0, seq: 1 },
        { action: 'nextTurn', data: {}, playerIndex: 0, seq: 2 },
    ];
    for (const suffix of ['', ':room:ROOM01']) {
        rt.localStorage.setItem('onlineGameStart' + suffix, JSON.stringify(start));
        rt.localStorage.setItem('onlineActionLog' + suffix, JSON.stringify(log));
    }
    const reply = {
        gameStartPayload: start, stateSnapshot, actionLog: [],
        playerIndex: 0, hostPlayerIndex: 0, hostEpoch: 1,
    };
    return { rt, reply, log, rejoin: rt.getSocketHandlers().rejoinData };
}

runTest('再戦の保存失敗後は前局の連番を復元候補に使わず、新しい完全履歴で復旧する', () => {
    for (const failedKey of ['onlineActionLog', 'onlineActionLog:room:ROOM01', 'onlineRestoreBundleStatus']) {
        const { rt, reply, log, rejoin } = prepareSnapshotRejoin();
        rt.setOnlineState({
            myOriginalPlayerIndex: 1, myPlayerName: 'Bob', reconnectToken: 'token-bob', isRoomHost: false,
        });
        reply.playerIndex = 1;
        reply.gameStartPayload.gameGeneration = 1;
        const fullActionLog = [{ ...log[0], data: { forceDice: 4 } }, log[1]];
        const original = rt.localStorage.setItem.bind(rt.localStorage);
        rt.localStorage.setItem = (key, value) => {
            if (key === failedKey) throw new Error('quota');
            original(key, value);
        };
        rejoin({ ...reply, fullActionLog });
        rt.localStorage.setItem = original;
        assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), true);
        assert.strictEqual(rt._readOnlineGameStartPayload().gameGeneration,
            failedKey === 'onlineRestoreBundleStatus' ? 0 : 1);
        rejoin(reply);
        assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), true);
        assert.strictEqual(rt._submitHostlessRestoreCandidate(0), false);
        assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'submitHostlessRestoreCandidate'), false);

        rejoin({ ...reply, fullActionLog });
        assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), false);
        assert.strictEqual(rt._submitHostlessRestoreCandidate(0), true);
        const candidate = rt.getSocketEmits().pop().payload;
        assert.strictEqual(candidate.gameStartPayload.gameGeneration, 1);
        assert.strictEqual(candidate.actionLog[0].data.forceDice, 4);
    }
});

runTest('署名済み範囲の操作や連番なしの旧ログで同じ進行のサーバーに復元を再提示しない', () => {
    for (const legacy of [false, true]) {
        const { rt, reply, log, rejoin } = prepareSnapshotRejoin();
        if (legacy) {
            const legacyLog = log.map(entry => ({ ...entry, seq: undefined }));
            rt.localStorage.setItem('onlineActionLog:room:ROOM01', JSON.stringify(legacyLog));
            assert.strictEqual(rt._readLocalRestoreBundle().actionLog.length, 2);
        }
        rt.localStorage.setItem('onlineStateSnapshot', JSON.stringify(reply.stateSnapshot));
        rt.localStorage.setItem('onlineRestoreAudit', JSON.stringify({ signed: true, signedStartSeq: 2 }));
        assert.strictEqual(rt._readLocalRestoreBundle().actionLog.length, 0);
        assert.strictEqual(rt._readOnlineActionLog().length, 2);
        assert.strictEqual(rejoin(reply), true);
        assert.strictEqual(rejoin(reply), true);
        assert.strictEqual(rt.getSocketEmits().filter(event => event.name === 'recreateRoom').length, 0);
    }
});

runTest('署名済み範囲の後続だけをホストの復元に送り、混在した連番欠損は拒否する', () => {
    const { rt, reply, log } = prepareSnapshotRejoin();
    rt.localStorage.setItem('onlineStateSnapshot', JSON.stringify(reply.stateSnapshot));
    rt.localStorage.setItem('onlineRestoreAudit', JSON.stringify({ signed: true, signedStartSeq: 2 }));
    const tail = { action: 'rollDice', data: { forceDice: 3 }, playerIndex: 1, seq: 3 };
    const saveLog = entry => rt.localStorage.setItem('onlineActionLog:room:ROOM01', JSON.stringify([...log, entry]));
    saveLog(tail);
    assert.strictEqual(rt._tryRestoreRoom(), true);
    const emitted = rt.getSocketEmits().pop();
    assert.strictEqual(emitted.name, 'recreateRoom');
    assert.deepStrictEqual(Array.from(emitted.payload.actionLog, entry => entry.seq), [3]);
    saveLog({ ...tail, seq: undefined });
    assert.strictEqual(rt._tryRestoreRoom(), false);
    assert.strictEqual(rt._isOnlineRestoreBundleIncomplete(), true);
});

runTest('再提示の送信失敗で復元待ちを解除し、履歴を保持して通常の再接続に戻る', () => {
    for (const mode of ['disconnected', 'schema', 'exception']) {
        const { rt, start } = restoreHostRuntime();
        const socket = rt.getOnlineState().socket;
        const emit = socket.emit;
        if (mode === 'disconnected') socket.connected = false;
        if (mode === 'exception') {
            socket.emit = (event, ...args) => {
                if (event === 'recreateRoom') throw new Error('transport unavailable');
                return emit.call(socket, event, ...args);
            };
        }
        if (mode === 'schema') {
            rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
            rt.window.MACHIKORO_GAME_SCHEMA_RECREATE_WIRE_ENABLED = true;
            start.gameSchema = { actionVersion: 1, snapshotVersion: 1 };
            rt.localStorage.setItem('onlineGameStart', JSON.stringify(start));
        }
        const log = JSON.stringify([{
            seq: 1, action: 'rollDice', data: mode === 'schema' ? 'bad' : {}, playerIndex: 0,
        }]);
        rt.localStorage.setItem('onlineActionLog', log);
        const reply = { gameStartPayload: start, playerIndex: 0, hostPlayerIndex: 0, hostEpoch: 1, actionLog: [] };
        const handlers = rt.getSocketHandlers();
        assert.strictEqual(handlers.rejoinData(reply), false);
        assert.strictEqual(rt.localStorage.getItem('onlineActionLog'), log);
        assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'recreateRoom'), false);
        assert.strictEqual(vm.runInContext('_onlineRestoreLifecycleController.isInProgress()', rt), false);
        if (mode === 'disconnected') {
            socket.connected = true;
            handlers.connect();
        }
        assert.ok(rt.getSocketEmits().some(event => event.name === 'rejoinRoom'));
        assert.strictEqual(vm.runInContext('_hasOnlineRejoinTimer()', rt), true);
        if (mode === 'schema') {
            handlers.rejoinData(reply);
            assert.strictEqual(vm.runInContext('_onlineRejoinAttemptController.getAttemptCount()', rt), 2);
        }
        socket.emit = emit;
        assert.strictEqual(handlers.rejoinData({ ...reply,
            actionLog: [{ seq: 1, action: 'rollDice', data: { forceDice: 3 }, playerIndex: 0 }],
        }), true);
        assert.strictEqual(rt.getOnlineState().isReconnectingOnline, false);
        assert.strictEqual(vm.runInContext('_hasOnlineRejoinTimer()', rt), false);
    }
});

function signedNoticeFixture(hostChanged) {
    const { rt, start } = restoreHostRuntime();
    const crypto = require('crypto');
    const secret = 'restore-notice-test';
    const audit = require('../server/restoreAuditGateway')({
        ...require('../server/restoreAudit'),
        ...require('../server/restoreAuditPayload')({
            normalizePlayerSettings: settings => settings,
            canonicalizeActionData: (_action, data) => data,
            normalizeClientActionId: id => id,
        }),
        restoreAuditBuildOptions: () => ({ crypto, secret }),
        restoreAuditVerificationOptions: roomId => ({ crypto, secret, roomId }),
    });
    const roomId = 'ROOM01';
    if (hostChanged) start.hostPlayerIndex = 1;
    const wire = { ...start };
    delete wire.schemaVersion;
    const snapshot = { actionSeq: 42, coins: [3, 5] };
    const renewed = { ...wire, reconnectTokenHashes: ['hash-a', 'next-b'] };
    if (hostChanged) Object.assign(renewed, { hostPlayerIndex: 0, hostEpoch: 2 });
    for (const suffix of ['', ':room:ROOM01']) {
        rt.localStorage.setItem('onlineGameStart' + suffix, JSON.stringify(start));
        rt.localStorage.setItem('onlineStateSnapshot' + suffix, JSON.stringify(snapshot));
        rt.localStorage.setItem('onlineRestoreAudit' + suffix,
            JSON.stringify(audit.buildRestoreSnapshotAudit(roomId, wire, snapshot)));
        rt.localStorage.setItem('onlineActionLog' + suffix, '[]');
    }
    const notice = {
        gameGeneration: 0, snapshotSeq: 42,
        reconnectTokenHashes: renewed.reconnectTokenHashes,
        restoreAudit: audit.buildRestoreSnapshotAudit(roomId, renewed, snapshot),
        ...(hostChanged ? { newHostPlayerIndex: 0, hostEpoch: 2 } : { playerIndex: 1, playerName: 'Bob' }),
    };
    const notify = rt.getSocketHandlers()[hostChanged ? 'hostChanged' : 'playerRejoined'];
    return { rt, audit, notice, notify };
}

runTest('再発行・ホスト移譲の開始情報と署名が一緒に更新され、旧世代を無視する', () => {
    for (const hostChanged of [false, true]) {
        const { rt, notice, notify, audit } = signedNoticeFixture(hostChanged);
        notify({ ...notice, gameGeneration: 1 });
        assert.strictEqual(rt._readLocalRestoreBundle().gameStartPayload.reconnectTokenHashes[1], 'hash-b');
        notify(notice);
        assert.ok(rt._tryRestoreRoom());
        const emitted = rt.getSocketEmits().find(event => event.name === 'recreateRoom');
        const data = JSON.parse(JSON.stringify(emitted.payload));
        assert.strictEqual(data.gameStartPayload.reconnectTokenHashes[1], 'next-b');
        assert.strictEqual(audit.isVerifiedClientRestoreSnapshot(
            data.roomId, data.gameStartPayload, data.stateSnapshot, data.restoreAudit
        ), true);
    }
});

runTest('再発行・ホスト移譲の部分保存失敗と異なる手数の署名を当該部屋だけ隔離する', () => {
    for (const hostChanged of [false, true]) {
        for (const failed of ['onlineGameStart', 'onlineGameStart:room:ROOM01',
            'onlineRestoreAudit', 'onlineRestoreAudit:room:ROOM01', 'snapshotSeq', 'unsigned']) {
            const { rt, notice, notify } = signedNoticeFixture(hostChanged);
            const write = rt.localStorage.setItem.bind(rt.localStorage);
            rt.localStorage.setItem = (key, value) => {
                if (key === failed) throw new Error('quota');
                write(key, value);
            };
            if (failed === 'snapshotSeq') notice.snapshotSeq--;
            if (failed === 'unsigned') delete notice.restoreAudit;
            notify(notice);
            assert.strictEqual(rt.getOnlineState().isRoomHost, true);
            assert.ok(rt.localStorage.getItem('onlineRestoreBundleStatus:room:ROOM01'));
            assert.strictEqual(rt.localStorage.getItem('onlineRestoreBundleStatus:room:ROOM02'), null);
            assert.strictEqual(rt._readLocalRestoreBundle(), null);
            assert.strictEqual(rt._tryRestoreRoom(), false);
            assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'recreateRoom'), false);
        }
    }
});
