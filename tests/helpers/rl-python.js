'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

function runPython(code) {
    const result = spawnSync('python3', ['-c', code], {
        cwd: path.join(__dirname, '..', '..'),
        encoding: 'utf8',
    });
    if (result.status !== 0) {
        throw new Error(result.stderr || result.stdout || 'python command failed');
    }
    return result.stdout.trim();
}

module.exports = { runPython };
