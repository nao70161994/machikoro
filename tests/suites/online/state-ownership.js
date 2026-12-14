const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

runTest('online session globalsはOnlineRuntimeStateだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/online.js'), 'utf8');
    for (const field of require('../../../js/onlineRuntimeState').fields) {
        assert.strictEqual(new RegExp(`^let ${field}\b`, 'm').test(source), false, field);
        assert.strictEqual(new RegExp(`^\s*${field}\s*=`, 'm').test(source), false, field);
    }
});

runTest('online setup stateはcontrollerだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/online.js'), 'utf8');
    assert.strictEqual(source.includes('let onlineSelectedCount'), false);
    assert.strictEqual(source.includes('let onlinePlayerSettings'), false);
    assert.strictEqual(source.includes('let onlineCpuSpeed'), false);
    assert.ok(source.includes('OnlineSetupState.createController()'));
});

runTest('online rejoin timer stateはreconnect runtimeだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/online.js'), 'utf8');
    const runtimeSource = fs.readFileSync(
        path.join(__dirname, '../../..', 'js/onlineReconnectRuntime.js'),
        'utf8'
    );
    assert.strictEqual(source.includes('_rejoinRetryTimer'), false);
    assert.strictEqual(source.includes('_rejoinRetryDeadline'), false);
    assert.strictEqual(source.includes('createRejoinTimerController({'), false);
    assert.ok(runtimeSource.includes('createRejoinTimerController({'));
    assert.ok(!source.includes('_onlineRejoinTimerController.arm('));
    assert.ok(runtimeSource.includes('timer.arm(handleResponseTimeout, policy.defaults.rejoinDelayMs)'));
    assert.ok(source.includes('_onlineReconnectRuntime.createRequests('));
});

runTest('online lobby pendingはcontrollerだけが所有しlegacy globalをread-only投影する', () => {
    const context = loadOnlineRuntime();
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/online.js'), 'utf8');
    assert.strictEqual(source.includes('let onlineCreateRoomPending'), false);
    assert.strictEqual(source.includes('let onlineJoinRoomPending'), false);
    assert.strictEqual(context.window.onlineCreateRoomPending, false);
    assert.strictEqual(context.window.onlineJoinRoomPending, false);
    context.setOnlineCreateRoomPending(true);
    assert.strictEqual(context.window.onlineCreateRoomPending, true);
    context.setOnlineJoinRoomPending(true);
    assert.strictEqual(context.window.onlineJoinRoomPending, true);
    context.finishOnlineLobbyRequest();
    assert.strictEqual(context.window.onlineCreateRoomPending, false);
    assert.strictEqual(context.window.onlineJoinRoomPending, false);
});

runTest('online lobby pending解除は同期的な再要求を待ってPWA状態を再評価する', async () => {
    const context = loadOnlineRuntime();

    context.setOnlineCreateRoomPending(true);
    context.setOnlineCreateRoomPending(false);
    context.setOnlineCreateRoomPending(true);
    await Promise.resolve();

    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(context.getPwaRefreshSnapshots())),
        [{ createPending: true, joinPending: false }]
    );

    context.finishOnlineLobbyRequest('create');
    await Promise.resolve();
    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(context.getPwaRefreshSnapshots().at(-1))),
        { createPending: false, joinPending: false }
    );
});

runTest('online.js は未使用 remote action helper を残さない', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'online.js'), 'utf8');
    assert.ok(!source.includes('function handleRemoteAction'));
});

runTest('online restore queueは生の状態accessをowner関数へ集約する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'online.js'), 'utf8');
    assert.ok(!source.includes('let _onlineRestoreEventQueue'));
    assert.strictEqual((source.match(/_onlineRestoreEventQueueStore\.read\(/g) || []).length, 1);
    assert.strictEqual((source.match(/_onlineRestoreEventQueueStore\.replace\(/g) || []).length, 1);
    assert.strictEqual((source.match(/_onlineRestoreEventQueueStore\.append\(/g) || []).length, 1);
    assert.ok(source.includes('function _readOnlineRestoreEventQueue()'));
    assert.ok(source.includes('function _replaceOnlineRestoreEventQueue(queue)'));
    assert.ok(source.includes('function _appendOnlineRestoreEventQueue(event)'));
});

runTest('online action flight stateはretry controllerだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'online.js'), 'utf8');
    assert.ok(!source.includes('let onlineActionInFlight'));
    assert.ok(!source.includes('_syncOnlineActionFlightCompatibilityState'));
    assert.ok(source.includes('function getOnlineActionFlightState()'));
    assert.ok(source.includes('_onlineActionFlightController.isInFlight()'));
});

runTest('online restore lifecycleはgeneration・進行・隔離の書き込みをcontroller境界へ集約する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'online.js'), 'utf8');
    assert.ok(!source.includes('_onlineRestoreGeneration'));
    assert.ok(!source.includes('_onlineRestoreInProgress'));
    assert.ok(!source.includes('_onlineRestoreQuarantined'));
    assert.ok(!source.includes('_flushingOnlineRestoreEvents'));
    assert.ok(source.includes('_onlineRestoreLifecycleController.getGeneration()'));
    assert.ok(source.includes('_onlineRestoreLifecycleController.isInProgress()'));
    assert.ok(source.includes('_onlineRestoreLifecycleController.isQuarantined()'));
    assert.ok(source.includes('_onlineRestoreLifecycleController.isFlushing()'));
    assert.ok(source.includes('function _incrementOnlineRestoreGeneration()'));
    assert.ok(source.includes('function _startOnlineRestore()'));
    assert.ok(source.includes('function _finishOnlineRestore()'));
    assert.ok(source.includes('function _quarantineOnlineRestore()'));
    assert.ok(source.includes('function _clearOnlineRestoreQuarantine()'));
    assert.ok(source.includes('function _startOnlineRestoreFlush()'));
    assert.ok(source.includes('function _finishOnlineRestoreFlush()'));
});

runTest('online restore queue store authorityは既定legacyで明示時だけshadowを読む', () => {
    const runtime = loadOnlineRuntime();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueue())), []);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStoreSelection())), {
        source: 'legacy',
        matched: true,
        fallbackReason: '',
    });
    runtime.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STORE_READ_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STORE_WRITE_AUTHORITY_ENABLED = true;
    runtime.resetOnlineState();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueue())), []);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStoreSelection())), {
        source: 'store-read',
        matched: true,
        fallbackReason: '',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStoreWriteSelection())), {
        source: 'store-write',
        matched: true,
        fallbackReason: '',
    });
});

runTest('online.jsのreconnect観測状態は既存booleanの優先順位を維持する', () => {
    const localRt = loadOnlineRuntime();
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'idle');

    localRt.setOnlineState({ isOnlineGame: true });
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'active');

    localRt.setOnlineState({ isReconnectingOnline: true, socket: { connected: false } });
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'connecting');

    localRt.setOnlineState({ socket: { connected: true } });
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'rejoining');

    localRt.setOnlineState({ onlineRestoreInProgress: true });
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'restoring');

    localRt.setOnlineState({ isReplaying: true });
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'replaying');

    localRt.setOnlineState({ rejoinRetryExhausted: true });
    const failedState = localRt.getOnlineState();
    assert.strictEqual(failedState.reconnectState, 'failed');
    assert.deepStrictEqual({ ...failedState.reconnectStateSnapshot.rejoinAttempt }, {
        attemptCount: 0,
        exhausted: true,
    });
    assert.strictEqual(failedState.reconnectStateSnapshot.invalidTransitionCount, 0);
    assert.deepStrictEqual(
        Array.from(failedState.reconnectStateSnapshot.history.slice(-6), entry => entry.to),
        ['active', 'connecting', 'rejoining', 'restoring', 'replaying', 'failed']
    );
});

runTest('online.jsのevent authority readは明示false rollback後もclean parityで再有効化できる', () => {
    const localRt = loadOnlineRuntime();
    localRt.window.MACHIKORO_ONLINE_RECONNECT_EVENT_AUTHORITY_ENABLED = false;
    localRt.window.MACHIKORO_ONLINE_RECONNECT_EFFECT_AUTHORITY_ENABLED = false;
    let snapshot = localRt.getOnlineState().reconnectStateSnapshot;
    assert.deepStrictEqual({ ...snapshot.authority }, {
        state: 'idle',
        source: 'legacy-projection',
        ready: true,
        fallbackReason: '',
    });

    localRt.window.MACHIKORO_ONLINE_RECONNECT_EVENT_AUTHORITY_ENABLED = true;
    snapshot = localRt.getOnlineState().reconnectStateSnapshot;
    assert.deepStrictEqual({ ...snapshot.authority }, {
        state: 'idle',
        source: 'event',
        ready: true,
        fallbackReason: '',
    });
    assert.strictEqual(localRt.isOnlineReconnectInputBlocked(), false);

    localRt.setOnlineState({ isReconnectingOnline: true, socket: { connected: false } });
    assert.strictEqual(localRt.isOnlineReconnectInputBlocked(), true);
    snapshot = localRt.getOnlineState().reconnectStateSnapshot;
    assert.strictEqual(snapshot.authority.source, 'legacy-projection');
    assert.strictEqual(snapshot.authority.fallbackReason, 'state-mismatch');
});

runTest('online reconnect state authorityはproduction未注入時に既定ONで明示falseへrollbackする', () => {
    const localRt = loadOnlineRuntime();
    delete localRt.window.MACHIKORO_ONLINE_RECONNECT_EVENT_AUTHORITY_ENABLED;
    delete localRt.window.MACHIKORO_ONLINE_RECONNECT_EFFECT_AUTHORITY_ENABLED;

    let snapshot = localRt.getOnlineState().reconnectStateSnapshot;
    assert.strictEqual(snapshot.authority.source, 'event');
    assert.strictEqual(snapshot.effectAuthority.source, 'event');

    localRt.window.MACHIKORO_ONLINE_RECONNECT_EVENT_AUTHORITY_ENABLED = false;
    localRt.window.MACHIKORO_ONLINE_RECONNECT_EFFECT_AUTHORITY_ENABLED = false;
    snapshot = localRt.getOnlineState().reconnectStateSnapshot;
    assert.strictEqual(snapshot.authority.source, 'legacy-projection');
    assert.strictEqual(snapshot.effectAuthority.source, 'legacy');
});

runTest('online.jsのdisconnect lifecycleはevent名付きshadow履歴を残す', () => {
    const localRt = loadOnlineRuntime();
    localRt.initSocket();
    localRt.setOnlineState({
        isOnlineGame: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token-a',
    });
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'active');

    localRt.getOnlineState().socket.connected = false;
    localRt.getSocketHandlers().disconnect();

    const snapshot = localRt.getOnlineState().reconnectStateSnapshot;
    assert.strictEqual(snapshot.history.slice(-1)[0].event, 'socket-disconnected');
    assert.strictEqual(snapshot.history.slice(-1)[0].valid, true);
    assert.strictEqual(snapshot.invalidTransitionCount, 0);
    assert.strictEqual(snapshot.projectionMismatchCount, 0);
    assert.strictEqual(snapshot.invalidEventTransitionCount, 0);
    assert.strictEqual(snapshot.eventState, 'connecting');
    assert.strictEqual(snapshot.history.slice(-1)[0].projectionMatched, true);
});

runTest('online.jsのreconnect書き込みはruntime transitionでboolean契約を維持する', () => {
    const localRt = loadOnlineRuntime();
    assert.strictEqual(localRt.setOnlineReconnectLegacyFlag('true'), false);
    assert.strictEqual(localRt.getOnlineState().isReconnectingOnline, false);
    assert.strictEqual(localRt.setOnlineReconnectLegacyFlag(true), true);
    assert.strictEqual(localRt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(localRt.setOnlineReconnectLegacyFlag(false), false);
    assert.strictEqual(localRt.getOnlineState().isReconnectingOnline, false);

    const onlineSource = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'online.js'), 'utf8');
    assert.strictEqual((onlineSource.match(/isReconnectingOnline = true;/g) || []).length, 0);
    assert.strictEqual((onlineSource.match(/isReconnectingOnline = false;/g) || []).length, 0);
    assert.ok(onlineSource.includes(
        'onlineComposition.sessionState.setReconnecting(value).isReconnectingOnline'
    ));
});

runTest('online.jsのreconnect観測状態は完了とresetを区別する', () => {
    const localRt = loadOnlineRuntime();
    localRt.initSocket();
    localRt.setOnlineState({ isOnlineGame: true, isReconnectingOnline: true });
    localRt.markOnlineGameFinished();
    assert.strictEqual(localRt.getSocketDisconnected(), true);
    assert.strictEqual(localRt.getOnlineState().socket, null);
    assert.strictEqual(localRt.getOnlineState().isOnlineGame, false);
    assert.strictEqual(localRt.getOnlineState().isReconnectingOnline, false);
    const completedSnapshot = localRt.getOnlineState().reconnectStateSnapshot;
    assert.strictEqual(completedSnapshot.history.slice(-1)[0].event, 'game-completed');
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'completed');
    localRt.resetOnlineState();
    const resetSnapshot = localRt.getOnlineState().reconnectStateSnapshot;
    assert.strictEqual(resetSnapshot.history.slice(-1)[0].event, 'reset');
    assert.strictEqual(resetSnapshot.projectionMismatchCount, 0);
    assert.strictEqual(resetSnapshot.lastProjectionMismatch, null);
    assert.strictEqual(localRt.getOnlineState().reconnectState, 'idle');
});

runTest('rejoin request plan authorityはclean state parity時だけpure planを採用する', () => {
    const runtime = loadOnlineRuntime();
    runtime.initSocket();
    runtime.setOnlineState({
        isOnlineGame: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    runtime.getOnlineState().socket.connected = false;
    runtime.getSocketHandlers().disconnect();
    runtime.getOnlineState().socket.connected = true;
    runtime.window.MACHIKORO_ONLINE_RECONNECT_REQUEST_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RECONNECT_REQUEST_EFFECT_AUTHORITY_ENABLED = true;

    assert.strictEqual(runtime.emitOnlineRejoinRequest(), true);
    const selection = runtime.getOnlineReconnectRequestPlanSelection();
    assert.strictEqual(selection.source, 'pure');
    assert.strictEqual(selection.matched, true);
    assert.strictEqual(selection.plan.decision, 'emit');
    assert.strictEqual(runtime.getOnlineReconnectRequestEffectSelection().source, 'executor');
    assert.strictEqual(runtime.getOnlineReconnectRequestEffectSelection().fallbackReason, '');
    assert.strictEqual(runtime.getSocketEmits().at(-1).name, 'rejoinRoom');
});

runTest('rejoin request plan authorityはstate履歴不一致時にlegacy planへ戻る', () => {
    const runtime = loadOnlineRuntime();
    runtime.initSocket();
    runtime.setOnlineState({
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    runtime.markOnlineGameFinished();
    runtime.initSocket();
    runtime.window.MACHIKORO_ONLINE_RECONNECT_REQUEST_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RECONNECT_REQUEST_EFFECT_AUTHORITY_ENABLED = true;

    assert.strictEqual(runtime.emitOnlineRejoinRequest(), true);
    const selection = runtime.getOnlineReconnectRequestPlanSelection();
    assert.strictEqual(selection.source, 'legacy-fallback');
    assert.strictEqual(selection.plan.decision, 'emit');
    assert.strictEqual(runtime.getOnlineReconnectRequestEffectSelection().source, 'legacy-fallback');
    assert.strictEqual(runtime.getSocketEmits().at(-1).name, 'rejoinRoom');
});

runTest('restore abort effect authorityはpure plan以外をlegacyへfail closedする', () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_RESTORE_ABORT_EFFECT_AUTHORITY_ENABLED = true;
    const selection = runtime.getOnlineRestoreAbortEffectAuthoritySelection({ source: 'legacy-fallback' });
    assert.strictEqual(selection.source, 'legacy-fallback');
    assert.strictEqual(selection.fallbackReason, 'abort-plan-not-authoritative');
});

runTest('action timeout effect authorityはpure plan以外をlegacyへfail closedする', () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_ACTION_TIMEOUT_EFFECT_AUTHORITY_ENABLED = true;
    const selection = runtime.getOnlineActionTimeoutEffectAuthoritySelection({ source: 'legacy-fallback' });
    assert.strictEqual(selection.source, 'legacy-fallback');
    assert.strictEqual(selection.fallbackReason, 'action-timeout-plan-not-authoritative');
});
