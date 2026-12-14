'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

function executePython(args) {
    const result = spawnSync('python3', args, {
        cwd: path.join(__dirname, '..', '..'),
        encoding: 'utf8',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(result.stderr || result.stdout || 'python command failed');
    }
    return result.stdout.trim();
}

function runPython(code) {
    return executePython(['-c', code]);
}

function loadPythonFixture(kind, scenario) {
    const moduleName = 'scripts.rl.export_' + kind + '_fixture';
    return JSON.parse(executePython(['-m', moduleName, '--scenario', scenario]));
}

module.exports = { runPython, loadPythonFixture };
