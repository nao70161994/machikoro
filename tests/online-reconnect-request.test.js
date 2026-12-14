'use strict';

const assert = require('assert');
const { OnlineReconnectRequest } = require('../js/onlineReconnectRequest');
const { OnlineEffectAuthority } = require('../js/onlineEffectAuthority');
const OnlineReconnectRuntime = require('../js/onlineReconnectRuntime');
const OnlineReconnectState = require('../js/onlineReconnectState');
const OnlineRetryPolicy = require('../js/onlineRetryPolicy');
const { runTest } = require('./helpers/test-utils');

function requestHandlers(calls, overrides = {}) {
    return Object.fromEntries(OnlineReconnectRequest.steps.map(step => [
        step,
        overrides[step] || (value => calls.push([step, value])),
    ]));
}

runTest('online reconnect request executorは既存emit effect順を一度だけ実行する', () => {
    const calls = [];
    const result = OnlineReconnectRequest.execute(
        { decision: 'emit', nextAttemptCount: 4 },
        requestHandlers(calls)
    );
    assert.deepStrictEqual(calls, [
        ['clearTimer', undefined],
        ['setAttemptCount', 4],
        ['emitRejoin', undefined],
        ['armTimer', undefined],
    ]);
    assert.deepStrictEqual(result, {
        ok: true,
        steps: ['clearTimer', 'setAttemptCount', 'emitRejoin', 'armTimer'],
    });
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.steps));
});

runTest('online reconnect request executorはplanと全handlerをeffect前に検証する', () => {
    const calls = [];
    assert.throws(
        () => OnlineReconnectRequest.execute({ decision: 'wait-for-socket', nextAttemptCount: 0 }, requestHandlers(calls)),
        /emit plan/
    );
    const handlers = requestHandlers(calls);
    delete handlers.emitRejoin;
    assert.throws(
        () => OnlineReconnectRequest.execute({ decision: 'emit', nextAttemptCount: 1 }, handlers),
        /emitRejoin/
    );
    assert.deepStrictEqual(calls, []);
});

runTest('online reconnect request executorはemit例外を伝播しtimerをarmしない', () => {
    const calls = [];
    const failure = new Error('emit failed');
    const handlers = requestHandlers(calls, {
        emitRejoin() {
            calls.push(['emitRejoin', undefined]);
            throw failure;
        },
    });
    assert.throws(
        () => OnlineReconnectRequest.execute({ decision: 'emit', nextAttemptCount: 2 }, handlers),
        error => error === failure
    );
    assert.deepStrictEqual(calls, [
        ['clearTimer', undefined],
        ['setAttemptCount', 2],
        ['emitRejoin', undefined],
    ]);
});

function createRequestFixture({ plan = true, effect = true, onObserve = () => {} } = {}) {
    const session = {
        socket: { connected: true },
        myRoomId: 'ROOM01', myOriginalPlayerIndex: 1,
        myPlayerName: 'Alice', reconnectToken: 'token', gameGeneration: 3,
        isReconnectingOnline: false,
    };
    const calls = [];
    const diagnostics = {};
    const runtime = OnlineReconnectRuntime.create({
        statePolicy: OnlineReconnectState,
        retryPolicy: OnlineRetryPolicy,
        getLegacyReconnecting: () => session.isReconnectingOnline,
        setLegacyReconnecting: value => { session.isReconnectingOnline = value; },
        getObservationFlags: () => ({
            connecting: session.isReconnectingOnline && !session.socket?.connected,
            rejoining: session.isReconnectingOnline && !!session.socket?.connected,
        }),
        getStatusText: () => '',
        setStatusText: () => {},
        now: () => 1000,
        setTimer: (callback, delay) => {
            calls.push(['arm', delay]);
            return callback;
        },
        clearTimer: () => calls.push(['clear']),
    });
    const requests = runtime.createRequests({
        getSession: () => session,
        readSavedSession: () => assert.fail('active room must not switch to saved session'),
        isPlanEnabled: () => plan,
        isEffectEnabled: () => effect,
        isCallbackActive: () => effect,
        getExecutor: () => OnlineReconnectRequest,
        selectExecutor: OnlineEffectAuthority.selectExecutor,
        recordDiagnostic: (key, value) => { diagnostics[key] = value; },
        emitRejoin: payload => calls.push(['emit', payload.gameGeneration, runtime.attempts.getAttemptCount()]),
        observeReconnect: event => {
            calls.push([event]);
            runtime.observe(event);
            onObserve(session);
        },
        isHostlessPending: () => session.hostlessPending,
        requestHostlessRestore: () => false,
        applyStatus: event => calls.push(['status', event]),
        setGameStatusText: () => {},
        invalidateCpuSchedule: () => calls.push(['invalidate']),
        render: () => calls.push(['render']),
    });
    return { runtime, requests, session, calls, diagnostics };
}

runTest('再参加のplanとeffectの全組合せで再送ごとにtimerと回数を一度だけ更新する', () => {
    for (const plan of [false, true]) {
        for (const effect of [false, true]) {
            const { runtime, requests, calls, diagnostics } = createRequestFixture({ plan, effect });
            assert.strictEqual(requests.request(), true);
            assert.strictEqual(requests.scheduleRetry(), true);
            requests.handleResponseTimeout();
            assert.deepStrictEqual(calls, [
                ['reconnect-requested'], ['emit', 3, 1], ['arm', 3000],
                ['reconnect-requested'], ['clear'], ['emit', 3, 2], ['arm', 3000],
            ]);
            assert.deepStrictEqual(runtime.timer.snapshot(), { pending: true, deadline: 4000 });
            assert.strictEqual(diagnostics.onlineReconnectRequestPlanSelection.source, plan ? 'pure' : 'legacy');
            assert.strictEqual(diagnostics.onlineReconnectRequestEffectSelection.source,
                effect ? (plan ? 'executor' : 'legacy-fallback') : 'legacy');
        }
    }
});

runTest('再参加の観測中に接続が変わった場合は再判定し、送信・回数消費を防ぐ', () => {
    for (const socket of [null, { connected: false }]) {
        const { requests, runtime, calls, diagnostics } = createRequestFixture({
            onObserve: session => { session.socket = socket; },
        });
        assert.strictEqual(requests.request(), !!socket);
        assert.strictEqual(diagnostics.onlineReconnectRequestPlanSelection.plan.decision,
            socket ? 'wait-for-socket' : 'reject');
        assert.deepStrictEqual(calls, [['reconnect-requested']]);
        assert.strictEqual(runtime.attempts.getAttemptCount(), 0);
        assert.strictEqual(runtime.timer.hasPending(), false);
    }
});

runTest('再参加上限ではホスト不在の復元中は待機し、終了後に失敗を記録しCPUを停止する', () => {
    for (const effect of [false, true]) {
        const { requests, runtime, calls, session } = createRequestFixture({ effect });
        runtime.attempts.setAttemptCount(OnlineRetryPolicy.defaults.rejoinMaxAttempts);
        session.hostlessPending = true;
        assert.strictEqual(requests.request(), true);
        requests.handleResponseTimeout();
        assert.strictEqual(requests.scheduleRetry(), true);
        assert.strictEqual(runtime.attempts.isExhausted(), false);
        assert.deepStrictEqual(calls, [['reconnect-requested']]);
        session.hostlessPending = false;
        requests.handleResponseTimeout();
        assert.strictEqual(runtime.attempts.isExhausted(), true);
        assert.strictEqual(session.isReconnectingOnline, true);
        assert.deepStrictEqual(calls.slice(1), [
            ['retry-exhausted'], ['status', 'retry-exhausted'], ['invalidate'], ['render'],
        ]);
    }
});
