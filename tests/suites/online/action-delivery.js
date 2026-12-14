const assert = require('assert');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

const rt = loadOnlineRuntime();
const { Player, CARDS, GAME_PHASES } = rt;

runTest('gameAction はゲーム未初期化なら適用せず再接続表示にする', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_ONLINE_GAME_ACTION_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_GAME_ACTION_NO_GAME_EFFECT_AUTHORITY_ENABLED = true;
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
    });

    rt.getSocketHandlers().gameAction({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 });

    assert.strictEqual(rt.getGame(), null);
    assert.strictEqual(rt.getIncomingGameActionPlanSelection().source, 'pure-plan');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getIncomingGameActionNoGameEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(rt.elements.onlineStatus.textContent, '⚠️ ゲーム状態を準備できていないため、再接続しています...');
    assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'rejoinRoom'), true);
});

runTest('pending-matched actionAcceptedはゲーム未初期化時にstatusだけ更新する', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_NO_GAME_EFFECT_AUTHORITY_ENABLED = true;
    rt.initSocket();
    rt.setOnlineState({
        onlineActionInFlight: true,
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
    });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 1,
        clientActionId: 'accepted-no-game',
    }));

    const result = rt.getSocketHandlers().actionAccepted({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 1,
        clientActionId: 'accepted-no-game',
    });

    assert.strictEqual(result, true);
    assert.strictEqual(rt.getGame(), null);
    assert.strictEqual(rt.getAcceptedGameActionPlanSelection().source, 'pure-plan');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getAcceptedGameActionNoGameEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, false);
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(rt.elements.onlineStatus.textContent,
        '⚠️ ゲーム状態を準備できていないため、再接続してください。');
    assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'rejoinRoom'), false);
});

runTest('malformed gameActionは明示flag時だけdecode failure executorから再同期する', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    rt.window.MACHIKORO_GAME_SCHEMA_WIRE_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_GAME_ACTION_DECODE_EFFECT_AUTHORITY_ENABLED = true;
    rt.initSocket();
    rt.setOnlineState({
        onlineGameSchemaSelection: { actionVersion: 1, snapshotVersion: 1 },
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
    });

    const result = rt.getSocketHandlers().gameAction({
        action: 'nextTurn', data: {}, playerIndex: 0, seq: 1,
    });

    assert.strictEqual(result, false);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getIncomingGameActionDecodeEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'rejoinRoom'), true);
});

runTest('malformed actionAcceptedはdecode failure executorでACK flightを解除して再同期する', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    rt.window.MACHIKORO_GAME_SCHEMA_WIRE_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_DECODE_EFFECT_AUTHORITY_ENABLED = true;
    rt.initSocket();
    rt.setOnlineState({
        onlineActionInFlight: true,
        onlineGameSchemaSelection: { actionVersion: 1, snapshotVersion: 1 },
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
    });

    const result = rt.getSocketHandlers().actionAccepted({
        action: 'nextTurn', data: {}, playerIndex: 0, seq: 1,
    });

    assert.strictEqual(result, false);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getAcceptedGameActionDecodeEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, false);
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'rejoinRoom'), true);
});

runTest('decode failure executorはreconnect shadow不整合時にlegacyへfallbackする', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    rt.window.MACHIKORO_GAME_SCHEMA_WIRE_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_GAME_ACTION_DECODE_EFFECT_AUTHORITY_ENABLED = true;
    rt.initSocket();
    rt.setOnlineState({
        onlineGameSchemaSelection: { actionVersion: 1, snapshotVersion: 1 },
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
    });
    rt.activateOnlineReconnectForTest();

    rt.getSocketHandlers().gameAction({
        action: 'nextTurn', data: {}, playerIndex: 0, seq: 1,
    });

    const selection = rt.getIncomingGameActionDecodeEffectSelection();
    assert.strictEqual(selection.source, 'legacy-fallback');
    assert.strictEqual(selection.fallbackReason, 'projection-mismatch');
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'rejoinRoom'), true);
});

runTest('live gameAction apply失敗はauthoritative plan時だけexecutorから再同期する', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_ONLINE_GAME_ACTION_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_GAME_ACTION_APPLY_EFFECT_AUTHORITY_ENABLED = true;
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
    });
    const handlers = rt.getSocketHandlers();
    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        playerOrder: [0, 1],
        enabledCards: CARDS.map(card => card.name),
        enabledLandmarks: Player.landmarkNames(),
        hostPlayerIndex: 0,
        actionSeq: 0,
    });
    vm.runInContext('applyReplayedAction = () => { throw new Error("live apply failed"); };', rt);

    const result = handlers.gameAction({
        action: 'nextTurn', data: {}, playerIndex: 1, seq: 1,
    });

    assert.strictEqual(result, false);
    assert.strictEqual(rt.getIncomingGameActionPlanSelection().source, 'pure-plan');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getIncomingGameActionApplyEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'rejoinRoom'), true);
});

runTest('pending-matched actionAccepted apply失敗はflightを解除してexecutorから再同期する', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_APPLY_EFFECT_AUTHORITY_ENABLED = true;
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        myRoomId: 'ROOM01',
        reconnectToken: 'token-alice',
    });
    const handlers = rt.getSocketHandlers();
    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        playerOrder: [0, 1],
        enabledCards: CARDS.map(card => card.name),
        enabledLandmarks: Player.landmarkNames(),
        hostPlayerIndex: 0,
        actionSeq: 0,
    });
    rt.getGame().phase = GAME_PHASES.BUILD;
    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    const sent = rt.getSocketEmits().filter(event => event.name === 'gameAction').pop();
    vm.runInContext('applyReplayedAction = () => { throw new Error("accepted apply failed"); };', rt);

    const result = handlers.actionAccepted({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 1,
        clientActionId: sent.payload.clientActionId,
    });

    assert.strictEqual(result, false);
    assert.strictEqual(rt.getAcceptedGameActionPlanSelection().source, 'pure-plan');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        rt.getAcceptedGameActionApplyEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, false);
    assert.strictEqual(
        rt._readPendingOutboundAction().clientActionId,
        sent.payload.clientActionId
    );
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'rejoinRoom'), true);
});

runTest('sendAction は actionAccepted まで二重送信を止める', () => {
    const rt = loadOnlineRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.setGame(game);
    rt.initSocket();
    vm.runInContext('isOnlineGame = true;', rt);

    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    assert.strictEqual(rt.sendAction('nextTurn', {}), false);
    assert.strictEqual(rt.getSocketEmits().length, 1);
    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, true);

    const pending = rt._readPendingOutboundAction();
    rt.getSocketHandlers().actionAccepted({
        action: 'nextTurn', data: {}, playerIndex: pending.playerIndex, clientActionId: pending.clientActionId
    });

    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, false);
});

runTest('sendAction はack timeoutでpendingを残して再同期する', () => {
    const rt = loadOnlineRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.setGame(game);
    rt.initSocket();
    rt.setOnlineState({
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);
    rt.activateOnlineReconnectForTest();
    rt.window.MACHIKORO_ONLINE_ACTION_TIMEOUT_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_ACTION_TIMEOUT_EFFECT_AUTHORITY_ENABLED = true;

    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    const pending = rt._readPendingOutboundAction();
    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, true);
    assert.strictEqual(rt.getTimeoutHandlers().length, 1);

    assert.strictEqual(rt._handleOnlineActionTimeout(), true);
    assert.strictEqual(rt.getOnlineActionTimeoutPlanSelection().source, 'pure-plan');
    assert.strictEqual(rt.getOnlineActionTimeoutEffectSelection().source, 'executor');

    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, false);
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.deepStrictEqual(rt._readPendingOutboundAction(), pending);
    const rejoin = rt.getSocketEmits().filter(e => e.name === 'rejoinRoom').pop();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rejoin.payload)), {
        roomId: 'ROOM01',
        playerIndex: 0,
        playerName: 'Alice',
        reconnectToken: 'token',
        gameGeneration: 0,
        clientVersion: 'unknown',
        hostlessRestoreVersion: 1,
        marketRuleVersion: 1,
    });
    rt.readOnlineSession = () => ({ roomId: 'ROOM02', playerIndex: 1, playerName: 'Bob', reconnectToken: 'other' });
    const attempts = rt.getSocketEmits().length;
    vm.runInContext('_handleOnlineRejoinResponseTimeout()', rt);
    assert.strictEqual(rt.getSocketEmits().length, attempts + 1);
    assert.deepStrictEqual(rt.getSocketEmits().at(-1).payload, rejoin.payload);
});

runTest('sendAction は pending outbound を room-scoped key にも保存して消す', () => {
    const rt = loadOnlineRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.setGame(game);
    rt.initSocket();
    rt.setOnlineState({
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);

    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    const legacyPending = JSON.parse(rt.localStorage.getItem('onlinePendingAction'));
    const scopedKey = rt._onlineRoomStorageKey('onlinePendingAction', 'ROOM01');
    const scopedPending = JSON.parse(rt.localStorage.getItem(scopedKey));
    assert.strictEqual(scopedKey, 'onlinePendingAction:room:ROOM01');
    assert.deepStrictEqual(scopedPending, legacyPending);

    rt.getSocketHandlers().actionAccepted({ action: 'nextTurn', data: {}, playerIndex: 0, clientActionId: legacyPending.clientActionId });

    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction'), null);
    assert.strictEqual(rt.localStorage.getItem(scopedKey), null);
});

runTest('sendAction は未ackアクションを復元用に保存し actionAccepted で消す', () => {
    const rt = loadOnlineRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.setGame(game);
    rt.initSocket();
    rt.setOnlineState({
        isRoomHost: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);

    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    const pending = rt._readPendingOutboundAction();
    assert.strictEqual(pending.action, 'nextTurn');
    assert.deepStrictEqual(Object.assign({}, pending.data), {});
    assert.strictEqual(pending.playerIndex, 0);
    assert.strictEqual(Number.isInteger(pending.seq), true);
    assert.strictEqual(typeof pending.clientActionId, 'string');
    const emitted = rt.getSocketEmits().filter(e => e.name === 'gameAction').pop();
    assert.strictEqual(emitted.payload.clientActionId, pending.clientActionId);

    rt.getSocketHandlers().actionAccepted({ action: 'nextTurn', data: {}, playerIndex: 0, clientActionId: pending.clientActionId });

    assert.strictEqual(rt._readPendingOutboundAction(), null);
});

runTest('actionAccepted は遅延した別actionのACKで現在flightと状態を変更しない', () => {
    const rt = loadOnlineRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.setGame(game);
    rt.initSocket();
    rt.setOnlineState({ myOriginalPlayerIndex: 0, myRoomId: 'ROOM01' });
    vm.runInContext('isOnlineGame = true;', rt);

    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    const pending = rt._readPendingOutboundAction();
    const playerBefore = game.currentPlayerIndex;
    rt.getSocketHandlers().actionAccepted({
        action: 'nextTurn', data: {}, playerIndex: 0, seq: pending.seq - 1, clientActionId: 'stale-action-id'
    });

    assert.strictEqual(game.currentPlayerIndex, playerBefore);
    assert.strictEqual(rt.getOnlineState().onlineActionInFlight, true);
    assert.strictEqual(rt._readPendingOutboundAction().clientActionId, pending.clientActionId);
});

runTest('actionAccepted は別clientActionIdのackでpending actionを消さない', () => {
    const rt = loadOnlineRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.setGame(game);
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0,
        myRoomId: 'ROOM01',
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    vm.runInContext('isOnlineGame = true;', rt);

    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    const pending = rt._readPendingOutboundAction();

    rt.getSocketHandlers().actionAccepted({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: pending.seq,
        clientActionId: 'other-client-action',
    });

    assert.strictEqual(rt._readPendingOutboundAction().clientActionId, pending.clientActionId);
});

runTest('actionAccepted は clientActionId を復元ログへ保存する', () => {
    const rt = loadOnlineRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.setGame(game);
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0,
    });
    vm.runInContext('isOnlineGame = true;', rt);

    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    const pending = rt._readPendingOutboundAction();

    rt.getSocketHandlers().actionAccepted({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 1,
        clientActionId: pending.clientActionId,
    });

    const actionLog = rt._readOnlineActionLog();
    assert.strictEqual(actionLog.length, 1);
    assert.strictEqual(actionLog[0].clientActionId, pending.clientActionId);
});

runTest('gameAction は clientActionId を受信側の復元ログへ保存する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    rt.getSocketHandlers().gameStart({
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

    rt.getSocketHandlers().gameAction({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 1,
        clientActionId: 'remote-action-1',
    });

    const actionLog = rt._readOnlineActionLog();
    assert.strictEqual(actionLog.length, 1);
    assert.strictEqual(actionLog[0].clientActionId, 'remote-action-1');
});

runTest('live gameAction duplicate is ignored and sequence gap starts rejoin', () => {
    const runtime = loadOnlineRuntime(); runtime.initSocket();
    runtime.window.MACHIKORO_ONLINE_GAME_ACTION_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_GAME_ACTION_GAP_EFFECT_AUTHORITY_ENABLED = true;
    runtime.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 0, myPlayerName: 'Alice', reconnectToken: 'token-a' });
    runtime.getSocketHandlers().gameStart({ playerNames: ['Alice', 'Bob'], playerSettings: [{ type: 'human' }, { type: 'human' }], playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, actionSeq: 0 });
    const handlers = runtime.getSocketHandlers();
    const firstAction = {
        action: 'rollDice',
        data: { forceDice: 3, tunaDice: [1, 1] },
        playerIndex: 0,
        seq: 1,
    };
    handlers.gameAction(firstAction);
    handlers.gameAction(firstAction);
    assert.strictEqual(runtime._readOnlineActionLog().length, 1);
    handlers.gameAction({ action: 'nextTurn', data: {}, playerIndex: 1, seq: 3 });
    assert.strictEqual(runtime.getIncomingGameActionPlanSelection().source, 'pure-plan');
    assert.strictEqual(runtime.getIncomingGameActionPlanSelection().plan.decision, 'gap');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        runtime.getIncomingGameActionGapEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(runtime.elements.onlineStatus.textContent,
        '操作の欠落を検知したため、状態を再同期しています...');
    assert.strictEqual(runtime._readOnlineActionLog().length, 1);
    assert.strictEqual(runtime.getOnlineState().isReconnectingOnline, true);
    assert.ok(runtime.getSocketEmits().some(event => event.name === 'rejoinRoom'));
});

runTest('live sequence tracking survives localStorage write failures', () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_GAME_ACTION_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_GAME_ACTION_COMMIT_EFFECT_AUTHORITY_ENABLED = true;
    runtime.initSocket();
    runtime.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 0, myPlayerName: 'Alice', reconnectToken: 'token-a' });
    const handlers = runtime.getSocketHandlers();
    handlers.gameStart({ playerNames: ['Alice', 'Bob'], playerSettings: [{ type: 'human' }, { type: 'human' }], playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, actionSeq: 0 });
    runtime.localStorage.setItem = () => { throw new Error('quota exceeded'); };

    handlers.gameAction({
        action: 'rollDice',
        data: { forceDice: 3, tunaDice: [1, 1] },
        playerIndex: 0,
        seq: 1,
    });
    handlers.gameAction({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 2 });

    assert.strictEqual(runtime.getGame().currentPlayerIndex, 1);
    assert.strictEqual(runtime.getOnlineState().isReconnectingOnline, false);
    assert.ok(!runtime.getSocketEmits().some(event => event.name === 'rejoinRoom'));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        runtime.getIncomingGameActionCommitEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
});

runTest('pending outbound memory accepts ACK when localStorage writes fail', async () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_COMMIT_EFFECT_AUTHORITY_ENABLED = true;
    runtime.initSocket();
    runtime.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 0, myPlayerName: 'Alice', reconnectToken: 'token-a' });
    const handlers = runtime.getSocketHandlers();
    handlers.gameStart({ playerNames: ['Alice', 'Bob'], playerSettings: [{ type: 'human' }, { type: 'human' }], playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, actionSeq: 0 });
    await Promise.resolve();
    await Promise.resolve();
    vm.runInContext('game.phase = GAME_PHASES.BUILD;', runtime);
    runtime.localStorage.setItem = () => { throw new Error('quota exceeded'); };
    runtime.sendAction('nextTurn', {});
    const sent = runtime.getSocketEmits().filter(event => event.name === 'gameAction').pop();

    handlers.actionAccepted({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1, clientActionId: sent.payload.clientActionId });

    assert.strictEqual(runtime.getGame().currentPlayerIndex, 1);
    assert.strictEqual(runtime.getOnlineState().onlineActionInFlight, false);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        runtime.getAcceptedGameActionCommitEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
});

runTest('actionAccepted gapはactive clean stateでpure planから再同期する', () => {
    const runtime = loadOnlineRuntime();
    runtime.initSocket();
    runtime.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_GAP_EFFECT_AUTHORITY_ENABLED = true;
    runtime.setOnlineState({
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token-a',
    });
    const handlers = runtime.getSocketHandlers();
    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        playerOrder: [0, 1],
        enabledCards: CARDS.map(card => card.name),
        enabledLandmarks: Player.landmarkNames(),
        hostPlayerIndex: 0,
        actionSeq: 0,
    });
    runtime.getGame().phase = GAME_PHASES.BUILD;
    assert.strictEqual(runtime.sendAction('nextTurn', {}), true);
    const sent = runtime.getSocketEmits().filter(event => event.name === 'gameAction').pop();

    handlers.actionAccepted({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 2,
        clientActionId: sent.payload.clientActionId,
    });

    assert.strictEqual(runtime.getAcceptedGameActionPlanSelection().source, 'pure-plan');
    assert.strictEqual(runtime.getAcceptedGameActionPlanSelection().plan.decision, 'gap');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        runtime.getAcceptedGameActionGapEffectSelection()
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(runtime.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(runtime._readPendingOutboundAction().clientActionId, sent.payload.clientActionId);
});
