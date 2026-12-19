'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { summarizeScripts } = require('../scripts/test-coverage');
const { runTest } = require('./helpers/test-utils');

const root = path.resolve(__dirname, '..');
const block = (startOffset, endOffset, count) => ({ startOffset, endOffset, count });
function script(file, ...functions) {
    return {
        url: pathToFileURL(path.join(root, file)).href,
        functions: functions.map(ranges => ({ functionName: 'sameName', ranges })),
    };
}

runTest('coverageはプロセス分割と重複実行で分母を増やさず別位置の同名関数を区別する', () => {
    const sample = (a, b) => script('js/Card.js', [block(0, 30, a)], [block(31, 60, b)]);
    const [combined] = summarizeScripts([sample(1, 1)], root);
    const [split] = summarizeScripts([sample(1, 0), sample(0, 1), sample(0, 1)], root);
    assert.deepEqual(split, combined);
    assert.equal(split.functionsTotal, 2);
    assert.equal(split.functionPct, '100.0');
});

runTest('coverageはserver配下と起動ファイルを含めリポジトリ外とテストを除外する', () => {
    const names = ['server.js', 'server/staticAssets.js', 'tests/main.test.js', '../js/Card.js'];
    const rows = summarizeScripts(names.map(name => script(name, [block(0, 9, 1)])), root);
    assert.deepEqual(rows.map(row => row.file), names.slice(0, 2));
});

runTest('coverageは記録の省略された範囲に最も近い親の実行状態を使う', () => {
    const a = script('scripts/example.js', [block(0, 30, 1), block(3, 18, 0), block(20, 27, 0)]);
    const b = script('scripts/example.js', [block(0, 30, 1), block(3, 18, 0), block(4, 7, 0)]);
    const [row] = summarizeScripts([a, b], root);
    assert.equal(row.rangesTotal, 4);
    assert.equal(row.rangesHit, 2);
    assert.deepEqual(summarizeScripts([b, a], root), [row]);
});

runTest('coverageは未実行の関数と実行済みの関数を統合しても未到達分岐を残す', () => {
    const idle = script('js/Card.js', [block(0, 30, 0)]);
    const active = script('js/Card.js', [block(0, 30, 1), block(8, 10, 0)]);
    const [row] = summarizeScripts([idle, active], root);
    assert.equal(row.rangePct, '50.0');
    assert.deepEqual(summarizeScripts([active, idle], root), [row]);
});
