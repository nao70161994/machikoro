require('../../helpers/restore-test-env');
const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const {
    normalizeGameLifecyclePayload,
    notifyGameLifecycle,
    normalizeClientErrorPayload,
    extractClientErrorFreezeKind,
    isStaleClientErrorVersion,
    classifyClientErrorReport,
    extractFreezeSummaryFromStack,
    formatNtfyFreezeSummary,
    formatNtfyClientErrorMessage,
    redactedClientErrorRoomId,
    notifyClientError,
    postNtfyNotification,
} = require('../../../server');
const { runTest } = require('../../helpers/server-runtime');

runTest('ntfy client error message は classification/phase/room/UA と本文を含む', () => {
    const report = normalizeClientErrorPayload({
        message: 'updatePendingModalContent recursion',
        stack: 'stack line',
        phase: 'build',
        roomId: 'ABCD',
        playerIndex: 2,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1',
        appVersion: 'abc123',
    }, 1700000000000).report;
    const message = formatNtfyClientErrorMessage(report);

    assert.ok(message.includes('classification=known-pattern'));
    assert.ok(message.includes('pattern=pending-render-recovery'));
    assert.ok(message.includes('phase=build'));
    assert.ok(message.includes('room=' + redactedClientErrorRoomId('ABCD')));
    assert.ok(!message.includes('room=ABCD'));
    assert.ok(message.includes('player=2'));
    assert.ok(message.includes('version=abc123'));
    assert.ok(message.includes('Safari iPhone'));
    assert.ok(message.includes('updatePendingModalContent recursion'));
});

runTest('ntfy client error message はURL queryとtoken値をredactする', () => {
    const report = normalizeClientErrorPayload({
        message: 'failed reconnectToken=secret-token at https://example.com/play?room=ABCD&token=query-secret',
        stack: 'stack sessionId:"session-secret" token=plain-secret x-client-error-token=header-secret',
        filename: 'https://example.com/app.js?cache=private',
        url: 'https://example.com/game?room=ABCD&reconnectToken=url-secret',
    }, 1700000000000).report;
    const message = formatNtfyClientErrorMessage(report);

    assert.ok(message.includes('reconnectToken=[redacted]'));
    assert.ok(message.includes('sessionId:"[redacted]"'));
    assert.ok(message.includes('token=[redacted]'));
    assert.ok(message.includes('x-client-error-token=[redacted]'));
    assert.ok(message.includes('https://example.com/play'));
    assert.ok(message.includes('https://example.com/app.js'));
    assert.ok(!message.includes('secret-token'));
    assert.ok(!message.includes('query-secret'));
    assert.ok(!message.includes('session-secret'));
    assert.ok(!message.includes('plain-secret'));
    assert.ok(!message.includes('header-secret'));
    assert.ok(!message.includes('cache=private'));
});

runTest('ntfy client error message はJSON形式のtoken/session値もredactする', () => {
    const report = normalizeClientErrorPayload({
        message: 'json token payload',
        stack: 'FREEZE_SUMMARY {"reconnectToken":"json-secret","sessionId":"json-session","nested":{"token":"nested-secret"}}',
    }, 1700000000000).report;
    const message = formatNtfyClientErrorMessage(report);

    assert.ok(message.includes('"reconnectToken":"[redacted]"'));
    assert.ok(message.includes('"sessionId":"[redacted]"'));
    assert.ok(message.includes('"token":"[redacted]"'));
    assert.ok(!message.includes('json-secret'));
    assert.ok(!message.includes('json-session'));
    assert.ok(!message.includes('nested-secret'));
});

runTest('ntfy freeze summary は本文先頭にUI lock原因を短く出す', () => {
    const stack = 'FREEZE_SUMMARY ' + JSON.stringify({
        freezeKind: 'human-turn-ui-locked',
        phase: 'build',
        allowedActions: ['buildCard', 'buildLandmark', 'nextTurn', 'undoBuild'],
        interactabilityIssues: [{
            kind: 'allowed-action-container-not-clickable',
            action: 'buildLandmark',
            target: 'buildMenu',
            actionTarget: 'buildLandmark',
            reason: 'action-child-not-clickable',
        }],
        recovery: { attempted: true, success: true },
        noisyLargeField: 'x'.repeat(2000),
    });
    const report = normalizeClientErrorPayload({
        message: 'human-turn-ui-locked after 5000ms',
        stack,
        phase: 'build',
        appVersion: 'current-build',
        roomId: 'ROOM42',
    }, 1700000000000).report;
    const message = formatNtfyClientErrorMessage(report);

    assert.deepStrictEqual(extractFreezeSummaryFromStack(report.stack).allowedActions, ['buildCard', 'buildLandmark', 'nextTurn', 'undoBuild']);
    assert.ok(message.startsWith('UI_LOCK_SUMMARY\n'));
    assert.ok(message.includes('freezeKind=human-turn-ui-locked'));
    assert.ok(message.includes('phase=build'));
    assert.ok(message.includes('version=current-build'));
    assert.ok(message.includes('actions=buildCard,buildLandmark,nextTurn,undoBuild'));
    assert.ok(message.includes('issue=allowed-action-container-not-clickable'));
    assert.ok(message.includes('action=buildLandmark'));
    assert.ok(message.includes('target=buildMenu'));
    assert.ok(message.includes('actionTarget=buildLandmark'));
    assert.ok(message.includes('reason=action-child-not-clickable'));
    assert.ok(message.includes('recovery=success'));
    assert.ok(message.includes('staleClient=false'));
    assertOrder(message, 'UI_LOCK_SUMMARY', 'classification=known-pattern');
    assert.ok(!message.includes('room=ROOM42'));
});

runTest('ntfy freeze summary は stale client 判定を先頭要約へ含める', () => {
    const report = normalizeClientErrorPayload({
        message: 'post-build-ui-blocked after 5000ms',
        stack: 'FREEZE_SUMMARY ' + JSON.stringify({ freezeKind: 'post-build-ui-blocked', phase: 'build', recovery: { attempted: true, success: false } }),
        phase: 'build',
        appVersion: '86136c7',
    }, 1700000000000).report;
    const summary = formatNtfyFreezeSummary(report);

    assert.ok(summary.startsWith('UI_LOCK_SUMMARY\n'));
    assert.ok(summary.includes('freezeKind=post-build-ui-blocked'));
    assert.ok(summary.includes('recovery=failed'));
    assert.ok(summary.includes('staleClient=true'));
});

runTest('client error classification は stale client と未知通知を分ける', () => {
    const stale = normalizeClientErrorPayload({
        message: 'post-build-ui-blocked after 5000ms',
        stack: 'FREEZE_SUMMARY {"freezeKind":"post-build-ui-blocked"}',
        appVersion: '86136c7',
    }, 1700000000000).report;
    assert.strictEqual(extractClientErrorFreezeKind(stale), 'post-build-ui-blocked');
    assert.strictEqual(isStaleClientErrorVersion('86136c7'), true);
    assert.deepStrictEqual(classifyClientErrorReport(stale), {
        classification: 'stale-client',
        priority: '2',
        tags: 'hourglass,known,stale_client',
        freezeKind: 'post-build-ui-blocked',
        knownPatternId: 'fixed-version-prefix',
    });

    const currentCpuStall = normalizeClientErrorPayload({
        message: 'cpu-turn-stalled after 275000ms',
        stack: 'FREEZE_SUMMARY {"freezeKind":"cpu-turn-stalled","phase":"pending","allowedActions":["resolveIT"]}',
        appVersion: 'current-build',
    }, 1700000000000).report;
    assert.deepStrictEqual(classifyClientErrorReport(currentCpuStall), {
        classification: 'known-pattern',
        priority: '3',
        tags: 'warning,known,ui_lock',
        freezeKind: 'cpu-turn-stalled',
        knownPatternId: 'cpu-turn-stalled',
    });

    const slowCpuStep = normalizeClientErrorPayload({
        source: 'cpu-step-slow',
        message: 'slow CPU step pending strong pending resolveBusiness',
        stack: 'CPU_STEP_SLOW {"step":"pending","durationMs":1450}',
        appVersion: 'current-build',
    }, 1700000000000).report;
    assert.deepStrictEqual(classifyClientErrorReport(slowCpuStep), {
        classification: 'known-pattern',
        priority: '3',
        tags: 'warning,known,performance',
        freezeKind: '',
        knownPatternId: 'cpu-step-slow',
    });

    const versionMismatch = normalizeClientErrorPayload({
        source: 'version-mismatch',
        message: 'Client version mismatch',
        stack: 'client=0a7a9fe\nserver=bf2f17d',
        appVersion: '0a7a9fe',
    }, 1700000000000).report;
    assert.deepStrictEqual(classifyClientErrorReport(versionMismatch), {
        classification: 'known-pattern',
        priority: '2',
        tags: 'hourglass,known,stale_client',
        freezeKind: '',
        knownPatternId: 'client-version-mismatch',
    });

    const unknown = normalizeClientErrorPayload({
        message: 'new unrecovered crash',
        stack: 'new stack',
        appVersion: 'current-build',
    }, 1700000000000).report;
    assert.strictEqual(classifyClientErrorReport(unknown).classification, 'unknown');
    assert.strictEqual(classifyClientErrorReport(unknown).priority, '5');
});

runTest('notifyClientError は未知だけ高優先度にし既知UI lockは低めにPOSTする', () => {
    const calls = [];
    const unknown = normalizeClientErrorPayload({ message: 'boom', phase: 'build', roomId: 'ABCD' }, 1700000000000).report;
    notifyClientError(unknown, {
        topic: 'machikoro-test-topic',
        fetchImpl(url, options) {
            calls.push({ url, options });
            return { ok: true };
        },
    });

    assert.strictEqual(calls.length, 1);
    const unknownUrl = new URL(calls[0].url);
    assert.strictEqual(unknownUrl.origin + unknownUrl.pathname, 'https://ntfy.sh/machikoro-test-topic');
    assert.strictEqual(calls[0].options.method, 'POST');
    assert.strictEqual(unknownUrl.searchParams.get('title'), '[ダイスシティ] Unknown Client Error');
    assert.strictEqual(unknownUrl.searchParams.get('priority'), '5');
    assert.ok(unknownUrl.searchParams.get('tags').includes('unknown'));
    assert.ok(calls[0].options.body.includes('classification=unknown'));

    const known = normalizeClientErrorPayload({ message: 'pending-ui-locked after 5000ms', stack: 'FREEZE_SUMMARY {"freezeKind":"pending-ui-locked"}' }, 1700000000000).report;
    notifyClientError(known, {
        topic: 'machikoro-test-topic',
        fetchImpl(url, options) {
            calls.push({ url, options });
            return { ok: true };
        },
    });
    const knownUrl = new URL(calls[1].url);
    assert.strictEqual(knownUrl.searchParams.get('title'), '[ダイスシティ] Client Error');
    assert.strictEqual(knownUrl.searchParams.get('priority'), '3');
    assert.ok(knownUrl.searchParams.get('tags').includes('known'));
});

async function inDevelopment(send) {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousTopic = process.env.NTFY_TOPIC;
    process.env.NODE_ENV = 'development';
    process.env.NTFY_TOPIC = 'non-game-local-topic';
    try {
        return await send();
    } finally {
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
        if (previousTopic === undefined) delete process.env.NTFY_TOPIC;
        else process.env.NTFY_TOPIC = previousTopic;
    }
}

runTest('notifyClientError は production 以外の環境変数NTFY_TOPICへ誤送信しない', async () => {
    const calls = [];
    const report = normalizeClientErrorPayload({ message: 'boom', phase: 'build' }, 1700000000000).report;

    const result = await inDevelopment(() => notifyClientError(report, {
        fetchImpl(url, options) {
            calls.push({ url, options });
            return { ok: true };
        },
    }));

    assert.deepStrictEqual(calls, []);
    assert.strictEqual(result.sent, false);
    assert.strictEqual(result.reason, 'missing-topic');
});

runTest('notifyGameLifecycle は production 以外の環境変数NTFY_TOPICへ誤送信しない', async () => {
    const calls = [];
    const report = normalizeGameLifecyclePayload({ event: 'play-start', mode: 'local', playerCount: 2, cpuCount: 1, sessionId: 'local-topic-guard' }, 1700000000000).report;

    const result = await inDevelopment(() => notifyGameLifecycle(report, {
        fetchImpl(url, options) {
            calls.push({ url, options });
            return { ok: true };
        },
    }));

    assert.deepStrictEqual(calls, []);
    assert.strictEqual(result.sent, false);
    assert.strictEqual(result.reason, 'missing-topic');
});

runTest('postNtfyNotification helper は ntfy POST options を一箇所で組み立てる', () => {
    const calls = [];
    postNtfyNotification({
        topic: 'helper-topic',
        title: '[ダイスシティ] Helper Test',
        priority: '5',
        tags: 'test,gear',
        body: 'hello',
        fetchImpl(url, options) {
            calls.push({ url, options });
            return { ok: true };
        },
    });

    assert.strictEqual(calls.length, 1);
    const helperUrl = new URL(calls[0].url);
    assert.strictEqual(helperUrl.origin + helperUrl.pathname, 'https://ntfy.sh/helper-topic');
    assert.strictEqual(calls[0].options.method, 'POST');
    assert.strictEqual(helperUrl.searchParams.get('title'), '[ダイスシティ] Helper Test');
    assert.strictEqual(helperUrl.searchParams.get('priority'), '5');
    assert.strictEqual(helperUrl.searchParams.get('tags'), 'test,gear');
    assert.strictEqual(calls[0].options.body, 'hello');
    assert.deepStrictEqual(calls[0].options.headers, {});
});

runTest('postNtfyNotification helper はserver専用tokenと代替base URLを使える', async () => {
    const calls = [];
    await postNtfyNotification({
        topic: 'private/topic',
        baseUrl: 'https://notify.example.test/root/',
        accessToken: 'secret-token',
        fetchImpl(url, options) {
            calls.push({ url, options });
            return { ok: true };
        },
    });

    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://notify.example.test/root/private%2Ftopic');
    assert.deepStrictEqual(calls[0].options.headers, {
        Authorization: 'Bearer secret-token',
    });
});

runTest('postNtfyNotification helper は拒否statusを秘密情報なしで返す', async () => {
    const result = await postNtfyNotification({
        topic: 'helper-topic',
        fetchImpl() {
            return {
                ok: false,
                status: 429,
                headers: { get: () => '7' },
            };
        },
    });
    assert.deepStrictEqual(result, {
        sent: false,
        reason: 'ntfy-status',
        status: 429,
        retryAfterMs: 7000,
    });
});

runTest('postNtfyNotification helper は応答停止をtimeoutとして中断する', async () => {
    let cleared = null;
    class FakeAbortController {
        constructor() {
            this.signal = { aborted: false };
        }
        abort() {
            this.signal.aborted = true;
        }
    }
    const result = await postNtfyNotification({
        topic: 'helper-topic',
        AbortControllerImpl: FakeAbortController,
        setTimeoutFn(callback) {
            callback();
            return 7;
        },
        clearTimeoutFn(id) { cleared = id; },
        async fetchImpl(url, options) {
            assert.strictEqual(options.signal.aborted, true);
            throw new Error('aborted');
        },
    });
    assert.deepStrictEqual(result, { sent: false, reason: 'ntfy-timeout' });
    assert.strictEqual(cleared, 7);
});

runTest('notifyGameLifecycle は ntfy topic 設定時に軽量titleでPOSTする', async () => {
    const calls = [];
    const report = normalizeGameLifecyclePayload({ event: 'play-start', mode: 'local', playerCount: 4, cpuCount: 3, sessionId: 'start1' }, 1700000000000).report;
    await notifyGameLifecycle(report, {
        topic: 'machikoro-life-topic',
        fetchImpl(url, options) {
            calls.push({ url, options });
            return { ok: true };
        },
    });

    assert.strictEqual(calls.length, 1);
    const lifecycleUrl = new URL(calls[0].url);
    assert.strictEqual(lifecycleUrl.origin + lifecycleUrl.pathname, 'https://ntfy.sh/machikoro-life-topic');
    assert.strictEqual(calls[0].options.method, 'POST');
    assert.strictEqual(lifecycleUrl.searchParams.get('title'), '[ダイスシティ] Game Started');
    assert.strictEqual(lifecycleUrl.searchParams.get('priority'), '2');
    assert.ok(calls[0].options.body.includes('mode=local'));
    assert.ok(calls[0].options.body.includes('players=4'));
});
