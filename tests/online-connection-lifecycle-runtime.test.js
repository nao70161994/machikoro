'use strict';

const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const OnlineConnectionLifecycleRuntime = require('../js/onlineConnectionLifecycleRuntime');
const OnlineDiagnosticState = require('../js/onlineDiagnosticState');
const OnlineReconnectState = require('../js/onlineReconnectState');
const { OnlineEffectAuthority } = require('../js/onlineEffectAuthority');
const { OnlineHostChanged } = require('../js/onlineHostChanged');
const { OnlineSocketConnect } = require('../js/onlineSocketConnect');
const { OnlineSocketDisconnect } = require('../js/onlineSocketDisconnect');

function createHarness(overrides = {}) {
    const calls = [];
    const executors = [];
    const flags = {};
    const session = {
        myRoomId: 'ROOM1', myOriginalPlayerIndex: 2, myPlayerIndex: 0,
        myPlayerName: 'Alice', reconnectToken: 'token', isOnlineGame: true,
    };
    const state = { source: 'event', state: OnlineReconnectState.states.CONNECTING };
    const diagnostics = OnlineDiagnosticState.createOnlineDiagnosticController().projection;
    function tracked(policy, name) {
        return {
            ...policy,
            execute(plan, handlers) {
                executors.push(name);
                return policy.execute(plan, handlers);
            },
        };
    }
    const runtime = OnlineConnectionLifecycleRuntime.createRuntime({
        connectPolicy: tracked(OnlineSocketConnect, 'connect'),
        disconnectPolicy: tracked(OnlineSocketDisconnect, 'disconnect'),
        hostPolicy: tracked(OnlineHostChanged, 'host'),
        effectAuthority: OnlineEffectAuthority,
        reconnectState: OnlineReconnectState,
        reconnect: {
            authoritySelection: () => state,
            reconcile: ({ event }) => calls.push(event),
        },
        diagnostics,
        flags: {
            connectPlan: () => flags.connectPlan,
            connectEffects: () => flags.connectEffects,
            disconnectPlan: () => flags.disconnectPlan,
            disconnectEffects: () => flags.disconnectEffects,
            hostPlan: () => flags.hostPlan,
            hostEffects: () => flags.hostEffects,
        },
        getSession: () => session,
        isRestoring: () => true,
        isStatusWaiting: () => true,
        clearWaitingStatus: () => calls.push('clearWaitingStatus'),
        markReconnecting: () => calls.push('markReconnecting'),
        requestRejoin: () => calls.push('requestRejoin'),
        finishLobby: () => calls.push('finishLobby'),
        invalidateRestoreGeneration: () => calls.push('invalidateRestoreGeneration'),
        finishRestore: () => calls.push('finishRestore'),
        quarantineRestore: () => calls.push('quarantineRestore'),
        clearRestoreQueue: () => calls.push('clearRestoreQueue'),
        clearActionFlight: () => calls.push('clearActionFlight'),
        invalidateCpuSchedule: () => calls.push('invalidateCpuSchedule'),
        observeReconnect: event => calls.push(['observe', event]),
        applyReconnectStatus: (event, message) => calls.push(['status', event, message]),
        setHostState: value => calls.push(['setHost', value]),
        addHostLog: () => calls.push('addHostLog'),
        render: () => calls.push('render'),
        scheduleCpu: () => calls.push('scheduleCpu'),
        persistHostState: notice => calls.push(['persist', notice]),
        ...overrides,
    });
    return { calls, executors, runtime, diagnostics, session, flags, state };
}

function assertSelection(plan, effect, planEnabled, effectsEnabled, fallbackReason) {
    assert.strictEqual(plan.source, planEnabled ? 'pure-plan' : 'legacy');
    assert.strictEqual(plan.fallbackReason, '');
    assert.deepStrictEqual(effect, {
        source: effectsEnabled ? (planEnabled ? 'executor' : 'legacy-fallback') : 'legacy',
        fallbackReason: effectsEnabled && !planEnabled ? fallbackReason : '',
    });
}

runTest('接続・切断・移譲の6フラグ全64通りで実行経路、診断と副作用順が一致する', () => {
    const { runtime, flags, calls, executors, diagnostics } = createHarness();
    const disconnected = OnlineReconnectState.events.SOCKET_DISCONNECTED;
    const notice = {
        newHostPlayerIndex: 2, hostEpoch: 8, gameGeneration: 3,
        restoreAudit: { signed: true }, snapshotSeq: 9, reconnectTokenHashes: ['a', 'b', 'c'],
    };
    const demotion = { ...notice, newHostPlayerIndex: 0, hostEpoch: 9 };
    for (let mask = 0; mask < 64; mask++) {
        flags.connectPlan = !!(mask & 1);
        flags.connectEffects = !!(mask & 2);
        flags.disconnectPlan = !!(mask & 4);
        flags.disconnectEffects = !!(mask & 8);
        flags.hostPlan = !!(mask & 16);
        flags.hostEffects = !!(mask & 32);
        calls.length = executors.length = 0;
        assert.strictEqual(runtime.connect(), true);
        assert.strictEqual(runtime.disconnect(), true);
        assert.strictEqual(runtime.hostChanged(notice), true);
        assert.strictEqual(runtime.hostChanged(demotion), true);
        assert.deepStrictEqual(calls, [
            'clearWaitingStatus', 'markReconnecting', 'requestRejoin',
            'socket-disconnect-plan', 'finishLobby', 'invalidateRestoreGeneration',
            'finishRestore', 'quarantineRestore', 'clearRestoreQueue',
            'markReconnecting', 'clearActionFlight', 'invalidateCpuSchedule',
            ['observe', disconnected], ['status', disconnected, '⏳ 接続が切れました。再接続しています...'],
            ['setHost', true], 'addHostLog', 'render', 'scheduleCpu', ['persist', notice],
            ['setHost', false], 'invalidateCpuSchedule', ['persist', demotion],
        ]);
        const expected = [];
        if (flags.connectPlan && flags.connectEffects) expected.push('connect');
        if (flags.disconnectPlan && flags.disconnectEffects) expected.push('disconnect');
        if (flags.hostPlan && flags.hostEffects) expected.push('host', 'host');
        assert.deepStrictEqual(executors, expected);
        assertSelection(diagnostics.onlineSocketConnectPlanSelection, diagnostics.onlineSocketConnectEffectSelection,
            flags.connectPlan, flags.connectEffects, 'socket-connect-plan-not-authoritative');
        assertSelection(diagnostics.onlineSocketDisconnectPlanSelection, diagnostics.onlineSocketDisconnectEffectSelection,
            flags.disconnectPlan, flags.disconnectEffects, 'socket-disconnect-plan-not-authoritative');
        assertSelection(diagnostics.onlineHostChangedPlanSelection, diagnostics.onlineHostChangedEffectSelection,
            flags.hostPlan, flags.hostEffects, 'host-changed-plan-not-authoritative');
    }
});

runTest('イベント履歴の不整合と接続状態の不一致は別々の理由で従来処理へ戻す', () => {
    const { runtime, state, flags, diagnostics, executors, session } = createHarness();
    flags.connectPlan = flags.connectEffects = flags.disconnectPlan = flags.disconnectEffects = true;
    state.state = OnlineReconnectState.states.REJOINING;
    runtime.connect();
    assert.strictEqual(diagnostics.onlineSocketConnectPlanSelection.fallbackReason, 'socket-connect-state-not-connecting');
    state.source = 'legacy-fallback';
    state.fallbackReason = 'projection-mismatch';
    runtime.connect();
    runtime.disconnect();
    assert.strictEqual(diagnostics.onlineSocketConnectPlanSelection.fallbackReason, 'projection-mismatch');
    assert.strictEqual(diagnostics.onlineSocketDisconnectPlanSelection.fallbackReason, 'projection-mismatch');
    state.source = 'event';
    state.state = OnlineReconnectState.states.CONNECTING;
    session.myOriginalPlayerIndex = 0.5;
    runtime.connect();
    assert.strictEqual(diagnostics.onlineSocketConnectPlanSelection.fallbackReason, 'socket-connect-plan-mismatch');
    assert.deepStrictEqual(executors, []);
});

runTest('接続先なしの切断はロビー要求のみ終了し、待機室では席の保持時間を通知する', () => {
    const { runtime, session, calls, flags } = createHarness({ isRestoring: () => false });
    session.isOnlineGame = false;
    session.reconnectToken = '';
    for (const enabled of [false, true]) {
        flags.disconnectPlan = flags.disconnectEffects = enabled;
        session.myRoomId = '';
        calls.length = 0;
        runtime.connect();
        assert.strictEqual(runtime.disconnect(), false);
        assert.deepStrictEqual(calls, ['clearWaitingStatus', 'socket-disconnect-plan', 'finishLobby']);
        session.myRoomId = 'ROOM1';
        calls.length = 0;
        assert.strictEqual(runtime.disconnect(), true);
        const event = OnlineReconnectState.events.SOCKET_DISCONNECTED;
        assert.deepStrictEqual(calls, [
            'socket-disconnect-plan', 'finishLobby', 'markReconnecting', 'clearActionFlight',
            'invalidateCpuSchedule', ['observe', event],
            ['status', event, '⏳ 待機室へ再接続中です。60秒間は席を保持します。'],
        ]);
    }
});

runTest('実行器を利用できない場合もホスト移譲の通知全体を保存する', () => {
    const { runtime, flags, diagnostics, calls } = createHarness({
        hostPolicy: { selectPlan: OnlineHostChanged.selectPlan },
    });
    flags.hostPlan = flags.hostEffects = true;
    const notice = { newHostPlayerIndex: 2, snapshotSeq: 7, restoreAudit: { signed: true } };
    runtime.hostChanged(notice);
    assert.strictEqual(diagnostics.onlineHostChangedEffectSelection.fallbackReason, 'executor-unavailable');
    assert.deepStrictEqual(calls.at(-1), ['persist', notice]);
});
