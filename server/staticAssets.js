'use strict';

const { execSync: defaultExecSync } = require('child_process');
const defaultPath = require('path');

const PUBLIC_ROOT_FILES = Object.freeze(new Set([
    'style.css',
    'manifest.json',
    'manifest.webmanifest',
    'sw.js',
    'privacy.html',
    'rules.html',
    'how-to-play.html',
    'cards.html',
    'ai-cpu.html',
]));

const PUBLIC_STATIC_DIRS = Object.freeze([
    Object.freeze({ route: '/js', directory: 'js' }),
    Object.freeze({ route: '/icons', directory: 'icons' }),
    Object.freeze({ route: '/models/rl_model/portfolio', directory: 'models/rl_model/portfolio' }),
]);

function hashDistribution(root, indexOptions) {
    const fs = require('fs');
    const hash = require('crypto').createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    hash.update(JSON.stringify(buildIndexBootstrapScripts('', indexOptions)));

    function addFile(relativePath) {
        const fd = fs.openSync(defaultPath.join(root, relativePath), 'r');
        try {
            hash.update(JSON.stringify([relativePath, fs.fstatSync(fd).size]));
            let length;
            while ((length = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
                hash.update(buffer.subarray(0, length));
            }
        } finally {
            fs.closeSync(fd);
        }
    }

    function addDirectory(directory) {
        const entries = fs.readdirSync(defaultPath.join(root, directory), { withFileTypes: true });
        entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const relativePath = directory + '/' + entry.name;
            if (entry.isDirectory()) addDirectory(relativePath);
            else if (entry.isFile()) addFile(relativePath);
        }
    }

    // Runtime-only deployments may omit the npm lockfile and optional RL models.
    function present(relativePath) {
        return fs.statSync(defaultPath.join(root, relativePath), { throwIfNoEntry: false }) !== undefined;
    }
    for (const file of ['index.html', ...PUBLIC_ROOT_FILES, 'server.js']) addFile(file);
    for (const file of ['package.json', 'package-lock.json']) {
        if (present(file)) addFile(file);
    }
    for (const { directory } of PUBLIC_STATIC_DIRS) {
        if (directory === 'models/rl_model/portfolio' && !present(directory)) continue;
        addDirectory(directory);
    }
    addDirectory('server');
    return hash.digest('hex').slice(0, 16);
}

function resolveBuildHash(options = {}) {
    const env = options.env || process.env;
    if (env.BUILD_HASH) return env.BUILD_HASH;
    const execSync = typeof options.execSync === 'function'
        ? options.execSync
        : defaultExecSync;
    try {
        const revision = execSync('git rev-parse --short HEAD', { timeout: 3000 })
            .toString()
            .trim();
        if (revision) return revision;
    } catch (_) {
        // Source archives can be deployed without Git metadata.
    }
    return hashDistribution(options.root || defaultPath.resolve(__dirname, '..'), options.indexOptions);
}

function injectServiceWorkerBuildHash(content, buildHash) {
    return String(content).replace(/'machikoro-v[^']*'/, `'machikoro-${buildHash}'`);
}

function buildIndexBootstrapScripts(buildHash, options = {}) {
    const jsonBuildHash = JSON.stringify(String(buildHash))
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
    const scripts = [`window.MACHIKORO_CLIENT_VERSION=${jsonBuildHash};`];
    if (options.gameSchemaNegotiationEnabled === true) {
        scripts.push('window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED=true;');
    }
    if (options.gameSchemaWireEnabled === true) {
        scripts.push('window.MACHIKORO_GAME_SCHEMA_WIRE_ENABLED=true;');
    }
    if (options.gameSchemaSnapshotWireEnabled === true) {
        scripts.push('window.MACHIKORO_GAME_SCHEMA_SNAPSHOT_WIRE_ENABLED=true;');
    }
    if (options.gameSchemaRecreateWireEnabled === true) {
        scripts.push('window.MACHIKORO_GAME_SCHEMA_RECREATE_WIRE_ENABLED=true;');
    }
    if (options.localSaveSchemaWriteEnabled === true) {
        scripts.push('window.MACHIKORO_LOCAL_SAVE_SCHEMA_WRITE_ENABLED=true;');
    }
    if (options.onlineReconnectEventAuthorityEnabled === true) {
        scripts.push('window.MACHIKORO_ONLINE_RECONNECT_EVENT_AUTHORITY_ENABLED=true;');
    }
    return Object.freeze(scripts);
}

function injectIndexBuildHash(content, buildHash, options = {}) {
    const scripts = buildIndexBootstrapScripts(buildHash, options)
        .map(script => `<script>${script}</script>`)
        .join('\n    ');
    return String(content).replace('</head>', `    ${scripts}\n</head>`);
}

/**
 * Extract exact inline bodies from the trusted, server-generated index HTML.
 * Do not use this to authorize HTML supplied by a client.
 * @param {string} content
 * @returns {string[]}
 */
function extractIndexInlineScripts(content) {
    const scripts = [];
    const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    for (const match of String(content).matchAll(pattern)) {
        if (/\bsrc\s*=/i.test(match[1]) || !match[2].trim()) continue;
        scripts.push(match[2]);
    }
    return scripts;
}

function isPublicRootFile(fileName) {
    return PUBLIC_ROOT_FILES.has(String(fileName || '').replace(/^\/+/, ''));
}

function registerStaticMetadataRoutes(options = {}) {
    const app = options.app;
    const assetLinks = options.assetLinks;
    const serviceWorkerContent = options.serviceWorkerContent;
    const buildHash = options.buildHash;

    app.get('/.well-known/assetlinks.json', (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.json(assetLinks);
    });
    app.get('/sw.js', (req, res) => {
        res.setHeader('Content-Type', 'application/javascript');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.send(serviceWorkerContent);
    });
    app.get('/api/version', (req, res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.json({ hash: buildHash });
    });
}

function registerStaticContentRoutes(options = {}) {
    const app = options.app;
    const staticMiddleware = options.staticMiddleware;
    const rootDirectory = options.rootDirectory || '.';
    const pathModule = options.pathModule || defaultPath;
    const rootFiles = options.rootFiles || PUBLIC_ROOT_FILES;
    const staticDirs = options.staticDirs || PUBLIC_STATIC_DIRS;
    const sendIndex = options.sendIndex;
    const sendRootFile = options.sendRootFile;

    app.get('/', sendIndex);
    app.get('/index.html', sendIndex);
    app.get(Array.from(rootFiles).map(fileName => '/' + fileName), sendRootFile);
    for (const entry of staticDirs) {
        app.use(entry.route, staticMiddleware(pathModule.join(rootDirectory, entry.directory)));
    }
}

function makeStaticAssetHandlers(options = {}) {
    const indexContent = String(options.indexContent || '');
    const rootDirectory = options.rootDirectory || '.';
    const pathModule = options.pathModule || defaultPath;
    const isAllowedRootFile = typeof options.isPublicRootFile === 'function'
        ? options.isPublicRootFile
        : isPublicRootFile;

    function sendIndexWithBuildHash(req, res) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.send(indexContent);
    }

    function sendPublicRootFile(req, res, next) {
        const fileName = String(req.path || '').replace(/^\/+/, '');
        if (!isAllowedRootFile(fileName)) return next();
        res.sendFile(pathModule.join(rootDirectory, fileName));
    }

    return Object.freeze({
        sendIndexWithBuildHash,
        sendPublicRootFile,
    });
}

module.exports = {
    PUBLIC_ROOT_FILES,
    PUBLIC_STATIC_DIRS,
    resolveBuildHash,
    injectServiceWorkerBuildHash,
    injectIndexBuildHash,
    buildIndexBootstrapScripts,
    extractIndexInlineScripts,
    isPublicRootFile,
    makeStaticAssetHandlers,
    registerStaticMetadataRoutes,
    registerStaticContentRoutes,
};
