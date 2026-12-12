const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const packageJson = require('../package.json');
const { runTest } = require('./helpers/test-utils');

function list(group, ...flags) {
    return JSON.parse(execFileSync(process.execPath, [
        path.join(__dirname, 'run-all.js'), group, '--list', ...flags,
    ], { encoding: 'utf8' }));
}

runTest('batchは静的検査と全Nodeテストを重複なく実行する', () => {
    assert.strictEqual(packageJson.scripts['test:batch'], 'npm run test:static && npm run test:all');
    assert.strictEqual(packageJson.scripts['test:all'], 'node tests/run-all.js all');
    const actual = fs.readdirSync(__dirname).filter(file => file.endsWith('.test.js'));
    assert.deepStrictEqual(list('all').sort(), actual.sort());
});

runTest('CIはunit成功後だけPWAとonlineの実行済みファイルを除外する', () => {
    const unit = new Set(list('unit'));
    for (const group of ['pwa', 'online']) {
        const full = list(group);
        const extra = list(group, '--after-unit');
        assert.deepStrictEqual(extra, full.filter(file => !unit.has(file)));
        assert.ok(extra.length > 0 && extra.length < full.length);
    }
    for (const name of ['release-test', 'build-apk']) {
        const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows', name + '.yml'), 'utf8');
        const unitIndex = workflow.indexOf('npm test');
        assert.ok(unitIndex >= 0);
        for (const group of name === 'release-test' ? ['pwa', 'online'] : ['pwa']) {
            assert.ok(workflow.indexOf('npm run test:' + group + ' -- --after-unit') > unitIndex);
        }
    }
});
