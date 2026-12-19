require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    CLIENT_ERROR_LIMITS,
    normalizeGameLifecyclePayload,
    formatNtfyGameLifecycleMessage,
    handleGameLifecycleRequest,
    isDuplicateGameLifecycle,
    rememberDuplicateGameLifecycle,
    normalizeClientErrorPayload,
    requestBaseOrigin,
    hasClientReportOrigin,
    clientErrorAllowedOrigins,
    isClientErrorOriginAllowed,
    isProductionNoOriginClientErrorBlocked,
    requestClientErrorToken,
    authorizeClientErrorRequest,
    handleClientErrorRequest,
    isClientErrorRateLimited,
    pruneRateBuckets,
    pruneClientErrorRateBuckets,
    isDuplicateClientError,
    rememberDuplicateClientError,
    isClientErrorTestEnabled,
    buildClientErrorTestPayload,
    handleClientErrorTestRequest,
} = require('../../../server');
const { runTest } = require('../../helpers/server-runtime');

function makeMockReq({ headers = {}, body = {}, protocol = 'https', ip = '127.0.0.1' } = {}) {
    const normalizedHeaders = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
    return {
        body,
        protocol,
        ip,
        headers: normalizedHeaders,
        get(name) { return normalizedHeaders[String(name).toLowerCase()] || ''; },
    };
}

function makeMockRes() {
    return {
        statusCode: null,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };
}

runTest('client error payload は必要項目を正規化し長すぎるstackを切り詰める', () => {
    const normalized = normalizeClientErrorPayload({
        source: 'window.onerror',
        message: 'updatePendingModalContent recursion',
        stack: 'x'.repeat(CLIENT_ERROR_LIMITS.maxStackLength + 100),
        filename: 'js/ui.js',
        line: 12,
        column: 3,
        userAgent: 'Mozilla/5.0 (iPhone) Safari/604.1',
        phase: 'build',
        roomId: 'ABCD',
        playerIndex: 1,
        appVersion: 'abc123',
    }, 1700000000000);

    assert.strictEqual(normalized.ok, true);
    assert.strictEqual(normalized.report.message, 'updatePendingModalContent recursion');
    assert.strictEqual(normalized.report.phase, 'build');
    assert.strictEqual(normalized.report.roomId, 'ABCD');
    assert.strictEqual(normalized.report.playerIndex, 1);
    assert.ok(normalized.report.stack.length <= CLIENT_ERROR_LIMITS.maxStackLength + 3);
});

runTest('client error payload はmessage/url/stack/filenameのURL query/hashを除去する', () => {
    const normalized = normalizeClientErrorPayload({
        message: 'boom https://machikoro.example.test/play?token=secret#frag',
        stack: 'Error: boom\n at https://machikoro.example.test/js/ui.js?token=secret#frag:10:2',
        filename: 'https://machikoro.example.test/js/ui.js?room=SECRET#hash',
        url: 'https://machikoro.example.test/?room=SECRET#hash',
    }, 1700000000000);

    assert.strictEqual(normalized.ok, true);
    assert.ok(!normalized.report.message.includes('secret'));
    assert.ok(!normalized.report.stack.includes('secret'));
    assert.ok(!normalized.report.filename.includes('SECRET'));
    assert.ok(!normalized.report.url.includes('SECRET'));
    assert.ok(normalized.report.stack.includes('https://machikoro.example.test/js/ui.js'));
    assert.strictEqual(normalized.report.filename, 'https://machikoro.example.test/js/ui.js');
    assert.strictEqual(normalized.report.url, 'https://machikoro.example.test/');
});

runTest('client error rate limit と duplicate suppression は短時間の連投を抑止する', () => {
    const buckets = new Map();
    const cache = new Map();
    const now = 1700000000000;
    for (let i = 0; i < CLIENT_ERROR_LIMITS.rateLimitMax; i++) {
        assert.strictEqual(isClientErrorRateLimited('ip1', now + i, buckets), false);
    }
    assert.strictEqual(isClientErrorRateLimited('ip1', now + CLIENT_ERROR_LIMITS.rateLimitMax + 1, buckets), true);
    assert.strictEqual(isClientErrorRateLimited('ip1', now + CLIENT_ERROR_LIMITS.rateLimitWindowMs + 1, buckets), false);
    buckets.set('stale-ip', { windowStart: now - CLIENT_ERROR_LIMITS.rateLimitWindowMs - 1, count: 1 });
    pruneClientErrorRateBuckets(now, buckets);
    assert.strictEqual(buckets.has('stale-ip'), false);

    const overflowBuckets = new Map([
        ['oldest', { windowStart: now, count: 1 }],
        ['middle', { windowStart: now, count: 1 }],
        ['newest', { windowStart: now, count: 1 }],
    ]);
    pruneRateBuckets(now, overflowBuckets, CLIENT_ERROR_LIMITS.rateLimitWindowMs, 2);
    assert.deepStrictEqual([...overflowBuckets.keys()], ['middle', 'newest']);

    const report = normalizeClientErrorPayload({ message: 'same', stack: 'stack', phase: 'build' }, now).report;
    assert.strictEqual(isDuplicateClientError(report, now, cache), false);
    rememberDuplicateClientError(report, now, cache);
    assert.strictEqual(isDuplicateClientError(report, now + 1000, cache), true);
    assert.strictEqual(isDuplicateClientError(report, now + CLIENT_ERROR_LIMITS.duplicateWindowMs + 1001, cache), false);

    const lifecycleCache = new Map();
    const lifecycleReport = { event: 'play-start', roomIdHash: 'hash' };
    assert.strictEqual(isDuplicateGameLifecycle(lifecycleReport, now, lifecycleCache), false);
    rememberDuplicateGameLifecycle(lifecycleReport, now, lifecycleCache);
    assert.strictEqual(isDuplicateGameLifecycle(lifecycleReport, now + 1000, lifecycleCache), true);
});

runTest('client error auth は same-origin を許可し cross-origin と不正tokenを拒否する', () => {
    const sameOriginReq = makeMockReq({
        headers: { host: 'example.com', origin: 'https://example.com' },
    });
    assert.strictEqual(requestBaseOrigin(sameOriginReq), 'https://example.com');
    assert.ok(clientErrorAllowedOrigins(sameOriginReq, {}).includes('https://example.com'));
    assert.strictEqual(isClientErrorOriginAllowed(sameOriginReq, {}), true);
    assert.deepStrictEqual(authorizeClientErrorRequest(sameOriginReq, {}), { ok: true });

    const crossOriginReq = makeMockReq({
        headers: { host: 'example.com', origin: 'https://evil.example' },
    });
    assert.strictEqual(authorizeClientErrorRequest(crossOriginReq, {}).error, 'forbidden_origin');

    const tokenReq = makeMockReq({
        headers: { host: 'example.com', origin: 'https://example.com', authorization: 'Bearer secret-token' },
    });
    assert.strictEqual(requestClientErrorToken(tokenReq), 'secret-token');
    assert.deepStrictEqual(authorizeClientErrorRequest(tokenReq, { CLIENT_ERROR_SHARED_TOKEN: 'secret-token' }), { ok: true });
    assert.deepStrictEqual(authorizeClientErrorRequest(sameOriginReq, { CLIENT_ERROR_SHARED_TOKEN: 'secret-token' }), { ok: true });

    const noOriginTokenlessReq = makeMockReq({ headers: { host: 'example.com' } });
    assert.strictEqual(authorizeClientErrorRequest(noOriginTokenlessReq, { CLIENT_ERROR_SHARED_TOKEN: 'secret-token' }).error, 'invalid_client_error_token');
});

runTest('client error auth は production ntfy の no-origin 無tokenを拒否する', () => {
    const noOriginReq = makeMockReq({ headers: { host: 'example.com' } });
    const env = { NODE_ENV: 'production', NTFY_TOPIC: 'topic' };

    assert.strictEqual(isProductionNoOriginClientErrorBlocked(noOriginReq, env), true);
    assert.strictEqual(authorizeClientErrorRequest(noOriginReq, env).error, 'forbidden_origin');

    const sameOriginReq = makeMockReq({ headers: { host: 'example.com', origin: 'https://example.com' } });
    assert.deepStrictEqual(authorizeClientErrorRequest(sameOriginReq, env), { ok: true });

    const tokenReq = makeMockReq({ headers: { host: 'example.com', authorization: 'Bearer secret-token' } });
    assert.deepStrictEqual(authorizeClientErrorRequest(tokenReq, { ...env, CLIENT_ERROR_SHARED_TOKEN: 'secret-token' }), { ok: true });
});

runTest('client error auth の no-origin 例外は明示的な真値だけを許可する', () => {
    const noOriginReq = makeMockReq({ headers: { host: 'example.com' } });
    const production = { NODE_ENV: 'production', NTFY_TOPIC: 'topic' };

    for (const value of ['', '0', 'false', 'no', 'off', ' disabled ']) {
        const env = { ...production, CLIENT_ERROR_ALLOW_NO_ORIGIN: value };
        assert.strictEqual(isProductionNoOriginClientErrorBlocked(noOriginReq, env), true, value);
        assert.strictEqual(authorizeClientErrorRequest(noOriginReq, env).error, 'forbidden_origin', value);
    }
    for (const value of ['1', 'true', 'TRUE', ' yes ', 'on']) {
        const env = { ...production, CLIENT_ERROR_ALLOW_NO_ORIGIN: value };
        assert.strictEqual(isProductionNoOriginClientErrorBlocked(noOriginReq, env), false, value);
        assert.deepStrictEqual(authorizeClientErrorRequest(noOriginReq, env), { ok: true }, value);
    }
});

runTest('client error request は no-origin tokenなしなら通知前に拒否する', () => {
    const res = makeMockRes();
    handleClientErrorRequest(makeMockReq({
        headers: { host: 'example.com' },
        body: { message: 'boom' },
    }), res, { env: { CLIENT_ERROR_SHARED_TOKEN: 'secret-token' } });
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body.error, 'invalid_client_error_token');
});

runTest('client error test endpoint は shared token 設定時 same-origin でも token を要求する', async () => {
    const env = { NODE_ENV: 'test', NTFY_TOPIC: 'topic', CLIENT_ERROR_SHARED_TOKEN: 'secret-token' };
    const sameOrigin = makeMockReq({ headers: { host: 'example.com', origin: 'https://example.com' } });
    const blocked = makeMockRes();
    await handleClientErrorTestRequest(sameOrigin, blocked, { env });
    assert.strictEqual(blocked.statusCode, 403);
    assert.strictEqual(blocked.body.error, 'invalid_client_error_token');

    const tokenReq = makeMockReq({ headers: { host: 'example.com', origin: 'https://example.com', 'x-client-error-token': 'secret-token' } });
    const accepted = makeMockRes();
    await handleClientErrorTestRequest(tokenReq, accepted, { env, notifyOptions: { topic: 'topic', fetchImpl() { return { ok: true }; } } });
    assert.strictEqual(accepted.statusCode, 202);
});

runTest('client error test endpoint helper は production 既定で無効、dev/debug で有効になる', () => {
    assert.strictEqual(isClientErrorTestEnabled({ NODE_ENV: 'production' }), false);
    assert.strictEqual(isClientErrorTestEnabled({ NODE_ENV: 'production', CLIENT_ERROR_TEST_ENABLED: '1' }), true);
    assert.strictEqual(isClientErrorTestEnabled({ NODE_ENV: 'development' }), true);
    assert.strictEqual(isClientErrorTestEnabled({ NODE_ENV: 'test' }), true);
    assert.strictEqual(isClientErrorTestEnabled({}), false);
});

runTest('client error test payload は実エラーではないことが分かる通知内容を作る', () => {
    const payload = buildClientErrorTestPayload(1700000000000, 'testhash');
    const normalized = normalizeClientErrorPayload(payload, 1700000000000);
    assert.strictEqual(normalized.ok, true);
    assert.strictEqual(normalized.report.source, 'manual-test-endpoint');
    assert.strictEqual(normalized.report.message, 'ダイスシティ ntfy test notification');
    assert.strictEqual(normalized.report.phase, 'test');
    assert.strictEqual(normalized.report.roomId, 'TEST01');
    assert.strictEqual(normalized.report.appVersion, 'testhash');
    assert.ok(normalized.report.stack.includes('no real client error occurred'));
});

runTest('client error test endpoint は無効時404、NTFY_TOPIC未設定時503を返す', () => {
    const disabledRes = makeMockRes();
    handleClientErrorTestRequest({}, disabledRes, { env: { NODE_ENV: 'production' } });
    assert.strictEqual(disabledRes.statusCode, 404);
    assert.strictEqual(disabledRes.body.error, 'client_error_test_disabled');

    const missingTopicRes = makeMockRes();
    handleClientErrorTestRequest({}, missingTopicRes, { env: { NODE_ENV: 'development' } });
    assert.strictEqual(missingTopicRes.statusCode, 503);
    assert.strictEqual(missingTopicRes.body.error, 'missing_ntfy_topic');
});

runTest('game lifecycle payload は名前とroomなしの短い通知本文へ正規化する', () => {
    const normalized = normalizeGameLifecyclePayload({
        event: 'play-finish',
        mode: 'online',
        playerCount: 4,
        cpuCount: 3,
        turn: 14,
        winnerKind: 'cpu',
        winnerCpuDifficulty: 'strong',
        sessionId: 'abc123',
        playerName: 'Alice',
        roomId: 'ABCD',
    }, 1700000000000);

    assert.strictEqual(normalized.ok, true);
    assert.strictEqual(normalized.report.mode, 'online');
    const message = formatNtfyGameLifecycleMessage(normalized.report);
    assert.ok(message.includes('event=play-finish'));
    assert.ok(message.includes('mode=online'));
    assert.ok(message.includes('players=4'));
    assert.ok(message.includes('cpu=3'));
    assert.ok(message.includes('winnerKind=cpu'));
    assert.ok(message.includes('winnerDifficulty=strong'));
    assert.ok(!message.includes('winner=CPU Strong'));
    assert.ok(message.includes('turn=14'));
    assert.ok(!message.includes('Alice'));
    assert.ok(!message.includes('ABCD'));
});

runTest('game lifecycle endpoint は no-origin scripted request にtokenを要求しsame-origin browserを壊さない', async () => {
    const env = { NODE_ENV: 'production', NTFY_TOPIC: 'topic', CLIENT_ERROR_SHARED_TOKEN: 'life-secret' };
    const body = { event: 'play-start', mode: 'local', playerCount: 2, cpuCount: 1, sessionId: 'life-auth' };

    const noOrigin = makeMockReq({ headers: { host: 'example.com' }, body });
    assert.strictEqual(hasClientReportOrigin(noOrigin), false);
    const blocked = makeMockRes();
    await handleGameLifecycleRequest(noOrigin, blocked, { env, rateBuckets: new Map(), dedupeCache: new Map() });
    assert.strictEqual(blocked.statusCode, 403);
    assert.strictEqual(blocked.body.error, 'invalid_client_error_token');

    const tokenReq = makeMockReq({ headers: { host: 'example.com', 'x-client-error-token': 'life-secret' }, body: { ...body, sessionId: 'life-auth-token' } });
    const tokenRes = makeMockRes();
    await handleGameLifecycleRequest(tokenReq, tokenRes, { env, rateBuckets: new Map(), dedupeCache: new Map(), notifyOptions: { topic: 'topic', fetchImpl() { return { ok: true }; } } });
    assert.strictEqual(tokenRes.statusCode, 202);

    const sameOrigin = makeMockReq({ headers: { host: 'example.com', origin: 'https://example.com' }, body: { ...body, sessionId: 'life-auth-browser' } });
    assert.strictEqual(hasClientReportOrigin(sameOrigin), true);
    const sameOriginRes = makeMockRes();
    await handleGameLifecycleRequest(sameOrigin, sameOriginRes, { env, rateBuckets: new Map(), dedupeCache: new Map(), notifyOptions: { topic: 'topic', fetchImpl() { return { ok: true }; } } });
    assert.strictEqual(sameOriginRes.statusCode, 202);
});

runTest('game lifecycle endpoint は duplicate を抑止する', async () => {
    const calls = [];
    const cache = new Map();
    const req = makeMockReq({ body: { event: 'play-start', mode: 'local', playerCount: 2, cpuCount: 1, sessionId: 'dupe-session' } });
    const first = makeMockRes();
    await handleGameLifecycleRequest(req, first, {
        env: { NTFY_TOPIC: 'topic' },
        now: 1700000000000,
        dedupeCache: cache,
        rateBuckets: new Map(),
        notifyOptions: { topic: 'topic', fetchImpl(url, options) { calls.push({ url, options }); return { ok: true }; } },
    });
    const second = makeMockRes();
    await handleGameLifecycleRequest(req, second, {
        env: { NTFY_TOPIC: 'topic' },
        now: 1700000001000,
        dedupeCache: cache,
        rateBuckets: new Map(),
        notifyOptions: { topic: 'topic', fetchImpl(url, options) { calls.push({ url, options }); return { ok: true }; } },
    });

    assert.strictEqual(first.statusCode, 202);
    assert.strictEqual(first.body.duplicate, false);
    assert.strictEqual(second.statusCode, 202);
    assert.strictEqual(second.body.duplicate, true);
    assert.strictEqual(calls.length, 1);
});
