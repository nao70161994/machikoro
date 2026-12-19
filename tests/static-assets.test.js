const { assertOrder } = require('./helpers/assert-order');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
    PUBLIC_ROOT_FILES,
    PUBLIC_STATIC_DIRS,
    resolveBuildHash,
    injectServiceWorkerBuildHash,
    injectIndexBuildHash,
    isPublicRootFile,
    makeStaticAssetHandlers,
    registerStaticMetadataRoutes,
    registerStaticContentRoutes,
} = require('../server/staticAssets');
const { runTest } = require('./helpers/test-utils');

const repoRoot = path.join(__dirname, '..');

runTest('static assets は公開root allowlistを固定する', () => {
    assert.deepStrictEqual(Array.from(PUBLIC_ROOT_FILES), [
        'style.css',
        'manifest.json',
        'manifest.webmanifest',
        'sw.js',
        'privacy.html',
        'rules.html',
        'how-to-play.html',
        'cards.html',
        'ai-cpu.html',
    ]);
    assert.strictEqual(isPublicRootFile('/manifest.json'), true);
    assert.strictEqual(isPublicRootFile('server.js'), false);
    assert.strictEqual(isPublicRootFile('../style.css'), false);
});

runTest('static assets は公開directory routeとindexのlocal asset参照を同期する', () => {
    assert.deepStrictEqual(PUBLIC_STATIC_DIRS, [
        { route: '/js', directory: 'js' },
        { route: '/icons', directory: 'icons' },
        { route: '/models/rl_model/portfolio', directory: 'models/rl_model/portfolio' },
    ]);
    assert.ok(Object.isFrozen(PUBLIC_STATIC_DIRS));
    for (const entry of PUBLIC_STATIC_DIRS) {
        assert.ok(Object.isFrozen(entry), `${entry.route} entry must be frozen`);
        assert.ok(fs.statSync(path.join(repoRoot, entry.directory)).isDirectory());
    }
    for (const fileName of PUBLIC_ROOT_FILES) {
        assert.ok(fs.statSync(path.join(repoRoot, fileName)).isFile(), `missing public root file: ${fileName}`);
    }

    const indexSource = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
    const localAssetRefs = Array.from(indexSource.matchAll(/\b(?:src|href)="([^"]+)"/g), match => match[1])
        .filter(ref => !/^https?:\/\//.test(ref))
        .filter(ref => ref !== '/socket.io/socket.io.js');

    for (const ref of localAssetRefs) {
        const requestPath = ref.split(/[?#]/, 1)[0];
        const rootFile = requestPath.replace(/^\/+/, '');
        const routePath = '/' + rootFile;
        if (isPublicRootFile(rootFile)) {
            assert.ok(fs.statSync(path.join(repoRoot, rootFile)).isFile(), `missing index asset: ${ref}`);
            continue;
        }

        const staticEntry = PUBLIC_STATIC_DIRS.find(entry =>
            routePath === entry.route || routePath.startsWith(entry.route + '/')
        );
        assert.ok(staticEntry, `index asset is not served by an allowlisted route: ${ref}`);
        const suffix = routePath.slice(staticEntry.route.length).replace(/^\/+/, '');
        assert.ok(fs.statSync(path.join(repoRoot, staticEntry.directory, suffix)).isFile(), `missing index asset: ${ref}`);
    }
});

runTest('static assets はbuild hashを環境変数・Git・配布内容順で決める', () => {
    const calls = [];
    assert.strictEqual(resolveBuildHash({
        env: { BUILD_HASH: 'release-1' },
        execSync() {
            throw new Error('must not run');
        },
    }), 'release-1');

    assert.strictEqual(resolveBuildHash({
        env: {},
        execSync(command, options) {
            calls.push([command, options]);
            return Buffer.from('abc123\n');
        },
        now() {
            throw new Error('must not run');
        },
    }), 'abc123');
    assert.deepStrictEqual(calls, [[
        'git rev-parse --short HEAD',
        { timeout: 3000 },
    ]]);

    const options = {
        root: fs.mkdtempSync(path.join(require('os').tmpdir(), 'build-hash-')),
        env: {},
        execSync() { throw new Error('git unavailable'); },
    };
    try {
        for (const file of ['index.html', ...PUBLIC_ROOT_FILES, 'server.js', 'package-lock.json']) {
            fs.writeFileSync(path.join(options.root, file), file);
        }
        for (const directory of ['server', ...PUBLIC_STATIC_DIRS.map(item => item.directory)]) {
            fs.mkdirSync(path.join(options.root, directory), { recursive: true });
        }
        const first = resolveBuildHash(options);
        assert.match(first, /^[a-f0-9]{16}$/);
        assert.strictEqual(resolveBuildHash({ ...options, execSync: () => '' }), first);
        assert.notStrictEqual(resolveBuildHash({
            ...options, indexOptions: { gameSchemaWireEnabled: true },
        }), first);
        const script = path.join(options.root, 'js', 'main.js');
        fs.writeFileSync(script, 'a');
        const added = resolveBuildHash(options);
        assert.notStrictEqual(added, first);
        fs.writeFileSync(script, 'b');
        assert.notStrictEqual(resolveBuildHash(options), added);
        fs.unlinkSync(path.join(options.root, 'package-lock.json'));
        const portfolio = path.join(options.root, 'models/rl_model/portfolio');
        fs.rmdirSync(portfolio);
        const minimal = resolveBuildHash(options);
        assert.strictEqual(resolveBuildHash(options), minimal);
        fs.mkdirSync(portfolio);
        fs.writeFileSync(path.join(portfolio, 'model.json'), '{}');
        assert.notStrictEqual(resolveBuildHash(options), minimal);
        const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
        assert.ok(injectServiceWorkerBuildHash(sw, first).includes('machikoro-' + first));
    } finally {
        fs.rmSync(options.root, { recursive: true, force: true });
    }
});

runTest('static asset handlers はindex responseと公開root allowlistを維持する', () => {
    const calls = [];
    const handlers = makeStaticAssetHandlers({
        indexContent: '<html>versioned</html>',
        rootDirectory: '/app',
        pathModule: {
            join(...parts) {
                calls.push(['join', ...parts]);
                return parts.join('/');
            },
        },
        isPublicRootFile(fileName) {
            calls.push(['allowed', fileName]);
            return fileName === 'style.css';
        },
    });
    const response = {
        setHeader(name, value) {
            calls.push(['header', name, value]);
        },
        send(value) {
            calls.push(['send', value]);
        },
        sendFile(value) {
            calls.push(['sendFile', value]);
        },
    };

    handlers.sendIndexWithBuildHash({}, response);
    assert.deepStrictEqual(calls.splice(0), [
        ['header', 'Content-Type', 'text/html; charset=utf-8'],
        ['header', 'Cache-Control', 'no-cache, no-store, must-revalidate'],
        ['send', '<html>versioned</html>'],
    ]);

    let nextCalls = 0;
    handlers.sendPublicRootFile({ path: '/style.css' }, response, () => {
        nextCalls++;
    });
    assert.deepStrictEqual(calls.splice(0), [
        ['allowed', 'style.css'],
        ['join', '/app', 'style.css'],
        ['sendFile', '/app/style.css'],
    ]);
    assert.strictEqual(nextCalls, 0);

    handlers.sendPublicRootFile({ path: '/server.js' }, response, () => {
        nextCalls++;
    });
    assert.deepStrictEqual(calls, [['allowed', 'server.js']]);
    assert.strictEqual(nextCalls, 1);
    assert.ok(Object.isFrozen(handlers));
});

runTest('static metadata route adapter はassetlinks・SW・version契約を順番どおり登録する', () => {
    const routes = [];
    const assetLinks = [{ relation: ['test'] }];
    registerStaticMetadataRoutes({
        app: { get(route, handler) { routes.push([route, handler]); } },
        assetLinks,
        serviceWorkerContent: 'const CACHE = 1;',
        buildHash: 'build-19',
    });
    assert.deepStrictEqual(routes.map(entry => entry[0]), [
        '/.well-known/assetlinks.json', '/sw.js', '/api/version',
    ]);

    const calls = [];
    const response = {
        setHeader(name, value) { calls.push(['header', name, value]); },
        json(value) { calls.push(['json', value]); },
        send(value) { calls.push(['send', value]); },
    };
    routes[0][1]({}, response);
    assert.deepStrictEqual(calls.splice(0), [
        ['header', 'Content-Type', 'application/json'], ['json', assetLinks],
    ]);
    routes[1][1]({}, response);
    assert.deepStrictEqual(calls.splice(0), [
        ['header', 'Content-Type', 'application/javascript'],
        ['header', 'Cache-Control', 'no-cache, no-store, must-revalidate'],
        ['send', 'const CACHE = 1;'],
    ]);
    routes[2][1]({}, response);
    assert.deepStrictEqual(calls, [
        ['header', 'Cache-Control', 'no-cache, no-store, must-revalidate'],
        ['json', { hash: 'build-19' }],
    ]);
});

runTest('static content route adapter は既存route順と注入handlerを維持する', () => {
    const calls = [];
    const sendIndex = () => {};
    const sendRootFile = () => {};
    const app = {
        get(route, handler) { calls.push(['get', route, handler]); },
        use(route, handler) { calls.push(['use', route, handler]); },
    };
    registerStaticContentRoutes({
        app,
        staticMiddleware(directory) {
            calls.push(['static', directory]);
            return `middleware:${directory}`;
        },
        rootDirectory: '/app',
        pathModule: { join: (...parts) => parts.join('/') },
        rootFiles: new Set(['style.css', 'manifest.json']),
        staticDirs: [
            { route: '/js', directory: 'js' },
            { route: '/icons', directory: 'icons' },
        ],
        sendIndex,
        sendRootFile,
    });
    assert.deepStrictEqual(calls, [
        ['get', '/', sendIndex],
        ['get', '/index.html', sendIndex],
        ['get', ['/style.css', '/manifest.json'], sendRootFile],
        ['static', '/app/js'],
        ['use', '/js', 'middleware:/app/js'],
        ['static', '/app/icons'],
        ['use', '/icons', 'middleware:/app/icons'],
    ]);
});

runTest('static assets はSW cache versionだけをbuild hashへ置換する', () => {
    const source = "const CACHE_NAME = 'machikoro-v123';\nconst OTHER = 'keep';";

    assert.strictEqual(
        injectServiceWorkerBuildHash(source, 'abc123'),
        "const CACHE_NAME = 'machikoro-abc123';\nconst OTHER = 'keep';"
    );
});

runTest('static assets はclient version scriptをhead末尾へ安全に注入する', () => {
    const injected = injectIndexBuildHash('<html><head></head><body></body></html>', 'a"</script>');

    assert.ok(injected.includes('window.MACHIKORO_CLIENT_VERSION="a\\\"\\u003c/script\\u003e";'));
    assert.ok(!injected.includes('a\\\"</script>'));
    assertOrder(injected, 'window.MACHIKORO_CLIENT_VERSION', '</head>');
});

runTest('static assets はschema negotiation flagを明示有効時だけ注入する', () => {
    const source = '<html><head></head><body></body></html>';
    const disabled = injectIndexBuildHash(source, 'build-1');
    const enabled = injectIndexBuildHash(source, 'build-1', { gameSchemaNegotiationEnabled: true });
    const wireEnabled = injectIndexBuildHash(source, 'build-1', {
        gameSchemaNegotiationEnabled: true,
        gameSchemaWireEnabled: true,
    });
    const snapshotWireEnabled = injectIndexBuildHash(source, 'build-1', {
        gameSchemaNegotiationEnabled: true,
        gameSchemaSnapshotWireEnabled: true,
    });
    const recreateWireEnabled = injectIndexBuildHash(source, 'build-1', {
        gameSchemaRecreateWireEnabled: true,
    });
    const localSaveEnabled = injectIndexBuildHash(source, 'build-1', {
        localSaveSchemaWriteEnabled: true,
    });
    const reconnectAuthorityEnabled = injectIndexBuildHash(source, 'build-1', {
        onlineReconnectEventAuthorityEnabled: true,
    });
    assert.ok(!disabled.includes('MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_GAME_SCHEMA_WIRE_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_GAME_SCHEMA_SNAPSHOT_WIRE_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_GAME_SCHEMA_RECREATE_WIRE_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_LOCAL_SAVE_SCHEMA_WRITE_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RECONNECT_EVENT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RECONNECT_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RECONNECT_STATUS_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RECONNECT_TIMER_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RECONNECT_CALLBACK_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RECONNECT_QUEUE_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RECONNECT_QUEUE_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_QUEUE_STATE_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_QUEUE_STORE_READ_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_QUEUE_STORE_WRITE_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_ABORT_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_ABORT_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_ACTION_TIMEOUT_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_ACTION_TIMEOUT_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_GAME_ACTION_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_ACTION_ACCEPTED_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_GAME_ACTION_DECODE_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_ACTION_ACCEPTED_DECODE_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_GAME_ACTION_APPLY_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_ACTION_ACCEPTED_APPLY_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_GAME_ACTION_GAP_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_ACTION_ACCEPTED_GAP_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_GAME_ACTION_NO_GAME_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_ACTION_ACCEPTED_NO_GAME_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_GAME_ACTION_COMMIT_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_ACTION_ACCEPTED_COMMIT_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_SOCKET_CONNECT_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_SOCKET_CONNECT_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_SOCKET_DISCONNECT_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_SOCKET_DISCONNECT_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_HOST_CHANGED_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_HOST_CHANGED_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_PENDING_RECONCILIATION_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_REJOIN_ACTION_LOG_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_LOCAL_HOST_RESTORE_OFFER_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_REJOIN_PERSISTENCE_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_REJOIN_PERSISTENCE_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_PENDING_RESEND_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_PENDING_RESEND_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_REPLAY_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_REPLAY_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_ACTIVATION_PLAN_AUTHORITY_ENABLED'));
    assert.ok(!disabled.includes('MACHIKORO_ONLINE_RESTORE_ACTIVATION_EFFECT_AUTHORITY_ENABLED'));
    assert.ok(enabled.includes('window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED=true;'));
    assert.ok(!enabled.includes('MACHIKORO_GAME_SCHEMA_WIRE_ENABLED'));
    assert.ok(wireEnabled.includes('window.MACHIKORO_GAME_SCHEMA_WIRE_ENABLED=true;'));
    assert.ok(snapshotWireEnabled.includes(
        'window.MACHIKORO_GAME_SCHEMA_SNAPSHOT_WIRE_ENABLED=true;'
    ));
    assert.ok(recreateWireEnabled.includes(
        'window.MACHIKORO_GAME_SCHEMA_RECREATE_WIRE_ENABLED=true;'
    ));
    assert.ok(localSaveEnabled.includes(
        'window.MACHIKORO_LOCAL_SAVE_SCHEMA_WRITE_ENABLED=true;'
    ));
    assert.ok(reconnectAuthorityEnabled.includes(
        'window.MACHIKORO_ONLINE_RECONNECT_EVENT_AUTHORITY_ENABLED=true;'
    ));
});
