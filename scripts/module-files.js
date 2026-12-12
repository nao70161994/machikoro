'use strict';

const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');

function modulesIn(directory) {
    return fs.readdirSync(path.join(root, directory)).filter(file => file.endsWith('.js'))
        .sort().map(file => directory + '/' + file);
}

const browserMaintenanceFiles = Object.freeze(modulesIn('js'));
const serverMaintenanceFiles = Object.freeze([
    'server.js',
    'scripts/check-static-files.js',
    'scripts/checkjs-root-runner.js',
    'scripts/report-action-contract.js',
    ...modulesIn('server'),
]);

module.exports = { browserMaintenanceFiles, serverMaintenanceFiles };
