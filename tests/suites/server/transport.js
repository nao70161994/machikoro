require('../../helpers/restore-test-env');
const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
    APP_ERROR_EVENT,
    emitAppError,
    requirePlainSocketPayload,
    SOCKET_PAYLOAD_LIMITS,
    validateSocketPayloadLimits,
    RESTORE_PAYLOAD_LIMITS,
    SOCKET_IO_MAX_HTTP_BUFFER_SIZE,
    resolveTrustProxySetting,
    PUBLIC_STATIC_DIRS,
    isPublicRootFile,
    resolveBuildHash,
    injectServiceWorkerBuildHash,
    injectIndexBuildHash,
    __io,
} = require('../../../server');
const { runTest } = require('../../helpers/server-runtime');

runTest('server module.exports は重複した公開名を持たない', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'server.js'), 'utf8');
    const match = source.match(/module\.exports\s*=\s*\{([\s\S]*?)\n\};/);
    assert.ok(match, 'module.exports block not found');
    const names = match[1]
        .split('\n')
        .map(line => line.trim())
        .filter(line => line && !line.startsWith('//'))
        .map(line => line.replace(/,$/, '').split(':')[0].trim())
        .filter(Boolean);
    const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
    assert.deepStrictEqual(duplicates, []);
});

runTest('Socket.IO transport上限はrestore validatorの上限とenvelope余裕を含む', () => {
    assert.strictEqual(__io.engine.opts.maxHttpBufferSize, SOCKET_IO_MAX_HTTP_BUFFER_SIZE);
    assert.ok(SOCKET_IO_MAX_HTTP_BUFFER_SIZE > RESTORE_PAYLOAD_LIMITS.maxJsonBytes);
});

runTest('public static はアプリ資産だけをallowlist公開する', () => {
    assert.strictEqual(isPublicRootFile('style.css'), true);
    assert.strictEqual(isPublicRootFile('/manifest.json'), true);
    assert.strictEqual(isPublicRootFile('/manifest.webmanifest'), true);
    assert.strictEqual(isPublicRootFile('server.js'), false);
    assert.strictEqual(isPublicRootFile('package.json'), false);
    assert.ok(PUBLIC_STATIC_DIRS.some(entry => entry.route === '/js'));
    assert.ok(PUBLIC_STATIC_DIRS.some(entry => entry.route === '/models/rl_model/portfolio'));
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'server.js'), 'utf8');
    assert.ok(!source.includes('app.use(express.static(path.join(__dirname)))'));
});

runTest('trust proxy は明示設定時だけ有効化する', () => {
    assert.strictEqual(resolveTrustProxySetting({}), false);
    assert.strictEqual(resolveTrustProxySetting({ TRUST_PROXY: '0' }), false);
    assert.strictEqual(resolveTrustProxySetting({ TRUST_PROXY: '1' }), 1);
    assert.strictEqual(resolveTrustProxySetting({ EXPRESS_TRUST_PROXY: 'loopback' }), 'loopback');
});

runTest('emitAppError は appError イベントでメッセージを送る', () => {
    const emitted = [];
    emitAppError({ emit(name, payload) { emitted.push({ name, payload }); } }, 'bad');
    assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, payload: 'bad' }]);
});

runTest('requirePlainSocketPayload は非object payloadをappErrorで拒否する', () => {
    const invalidPayloads = [null, undefined, [], 'x', 1, true];
    for (const payload of invalidPayloads) {
        const emitted = [];
        const ok = requirePlainSocketPayload({ emit(name, body) { emitted.push({ name, body }); } }, payload);
        assert.strictEqual(ok, false);
        assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, body: '無効なリクエストです' }]);
    }
});

runTest('requirePlainSocketPayload は過大なsocket payloadをappErrorで拒否する', () => {
    const payloads = [
        { playerName: 'a'.repeat(SOCKET_PAYLOAD_LIMITS.maxStringLength + 1) },
        { playerName: 'a'.repeat(900), roomId: 'b'.repeat(900), clientVersion: 'c'.repeat(900), extra: 'd'.repeat(900), more: 'e'.repeat(900) },
        { nested: { a: { b: { c: { d: { e: { f: { g: { h: { i: true } } } } } } } } } },
    ];

    for (const payload of payloads) {
        const emitted = [];
        const ok = requirePlainSocketPayload({ emit(name, body) { emitted.push({ name, body }); } }, payload);
        assert.strictEqual(ok, false);
        assert.deepStrictEqual(emitted, [{ name: APP_ERROR_EVENT, body: '無効なリクエストです' }]);
    }
});

runTest('validateSocketPayloadLimits は通常payloadとrestore payloadの上限を分離する', () => {
    assert.deepStrictEqual(validateSocketPayloadLimits({ roomId: 'ABC123', playerName: 'Alice' }).ok, true);
    assert.strictEqual(validateSocketPayloadLimits({ data: 'x'.repeat(SOCKET_PAYLOAD_LIMITS.maxJsonBytes) }).ok, false);
});

runTest('requirePlainSocketPayload はplain object payloadを許可する', () => {
    const emitted = [];
    const ok = requirePlainSocketPayload({ emit(name, body) { emitted.push({ name, body }); } }, { unexpected: true });
    assert.strictEqual(ok, true);
    assert.deepStrictEqual(emitted, []);
});

runTest('resolveBuildHash は環境変数 BUILD_HASH を優先する', () => {
    const before = process.env.BUILD_HASH;
    try {
        process.env.BUILD_HASH = 'from-env';
        assert.strictEqual(resolveBuildHash(), 'from-env');
    } finally {
        if (before === undefined) delete process.env.BUILD_HASH;
        else process.env.BUILD_HASH = before;
    }
});

runTest('injectServiceWorkerBuildHash は現在のcache versionをビルドハッシュへ置換する', () => {
    const content = "const CACHE_NAME = 'machikoro-v3';";
    assert.strictEqual(
        injectServiceWorkerBuildHash(content, 'abc123'),
        "const CACHE_NAME = 'machikoro-abc123';"
    );
});

runTest('injectIndexBuildHash はクライアントversionをheadへ注入する', () => {
    const html = '<html><head><title>x</title></head><body></body></html>';
    const injected = injectIndexBuildHash(html, 'abc123');

    assert.ok(injected.includes('window.MACHIKORO_CLIENT_VERSION="abc123";'));
    assertOrder(injected, 'window.MACHIKORO_CLIENT_VERSION', '</head>');
});

runTest('/api/version は static metadata adapter経由でstale cacheを避ける', () => {
    const serverSource = fs.readFileSync(path.join(__dirname, '../../..', 'server.js'), 'utf8');
    const assetSource = fs.readFileSync(path.join(__dirname, '../../..', 'server', 'staticAssets.js'), 'utf8');
    assert.ok(serverSource.includes('registerStaticMetadataRoutes({'));
    assert.ok(assetSource.includes("app.get('/api/version'"));
    assert.ok(assetSource.includes("res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');"));
});

runTest('/api/client-error-test route はdebug endpointにも小さなJSON上限を持つ', () => {
    const serverSource = fs.readFileSync(path.join(__dirname, '../../..', 'server.js'), 'utf8');
    const routeSource = fs.readFileSync(
        path.join(__dirname, '../../..', 'server', 'reportingHttpRoutes.js'),
        'utf8'
    );
    assert.ok(serverSource.includes("require('./server/reportingHttpRoutes')"));
    assert.ok(serverSource.includes('registerReportingHttpRoutes({'));
    assert.ok(routeSource.includes("app.post('/api/client-error-test', json({ limit: '1kb' })"));
});

runTest('CSP Report-Only は同一originのサイズ制限付きcollectorへ送信する', () => {
    const securitySource = fs.readFileSync(path.join(__dirname, '../../..', 'server', 'securityHeaders.js'), 'utf8');
    const routeSource = fs.readFileSync(
        path.join(__dirname, '../../..', 'server', 'reportingHttpRoutes.js'),
        'utf8'
    );
    const gatewaySource = fs.readFileSync(
        path.join(__dirname, '../../..', 'server', 'cspReportGateway.js'),
        'utf8'
    );
    assert.ok(securitySource.includes('report-uri /api/csp-report'));
    assert.ok(routeSource.includes("app.post('/api/csp-report', handlers.cspReport)"));
    assert.ok(routeSource.includes("limit: dependencies.cspReportJsonLimit"));
    assert.ok(gatewaySource.includes('blockedOrigin: normalizeBlockedOrigin'));
    assert.ok(!gatewaySource.includes("report['document-uri']"));
    assert.ok(!gatewaySource.includes("report['source-file']"));
});

runTest('Socket.IO parserは添付数0のbinary packetを拒否してbufferを蓄積しない', () => {
    const { Decoder } = require('socket.io-parser');
    const decoder = new Decoder();
    try {
        assert.throws(() => decoder.add('50-["bounded-regression"]'), /Illegal attachments/);
        assert.ok(!decoder.reconstructor);
        assert.throws(() => decoder.add(Buffer.from([0])));
        assert.ok(!decoder.reconstructor);
    } finally {
        decoder.destroy();
    }
});
