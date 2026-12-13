'use strict';

const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');

function browserScriptOrder(html) {
    return Array.from(html.matchAll(/<script\b[^>]*\bsrc=["']\/?(js\/[^"'?]+\.js)["']/g),
        match => match[1]);
}

function modulesIn(directory) {
    return fs.readdirSync(path.join(root, directory)).filter(file => file.endsWith('.js'))
        .sort().map(file => directory + '/' + file);
}

const separateBrowserRoots = Object.freeze(['main', 'ui', 'storage', 'online']);
const browserMaintenanceFiles = Object.freeze(modulesIn('js'));
const serverMaintenanceFiles = Object.freeze([
    'server.js',
    'scripts/check-static-files.js',
    'scripts/checkjs-root-runner.js',
    'scripts/report-action-contract.js',
    ...modulesIn('server'),
]);

module.exports = { separateBrowserRoots, browserScriptOrder, browserMaintenanceFiles, serverMaintenanceFiles };
