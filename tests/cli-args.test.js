const assert = require('assert');
const { runTest } = require('./helpers/test-utils');

const {
    integerOrDefault,
    parseIntegerList,
    parseIntegerOrDefault,
    parseLineups,
    parseList,
} = require('../scripts/cli-args.js');

runTest('cli-args integer helpers は 0 指定を fallback にしない', () => {
    assert.strictEqual(integerOrDefault(0, 5), 0);
    assert.strictEqual(integerOrDefault(undefined, 5), 5);
    assert.strictEqual(parseIntegerOrDefault('0', 5), 0);
    assert.strictEqual(parseIntegerOrDefault('', 5), 5);
});

runTest('cli-args parseList は空要素を除いて trim する', () => {
    assert.deepStrictEqual(parseList(' a, ,b ,, c '), ['a', 'b', 'c']);
});

runTest('cli-args parseIntegerList は最小値未満と不正値を除外する', () => {
    assert.deepStrictEqual(parseIntegerList('1,2,x,0,4', { min: 1 }), [1, 2, 4]);
    assert.deepStrictEqual(parseIntegerList('0,2', { min: 0 }), [0, 2]);
});

runTest('RL対戦相手の未知名と空欄を拒否する', () => {
    for (const script of ['eval-rl-models', 'eval-rl-vs-js']) {
        const { parseArgs } = require('../scripts/' + script);
        for (const value of ['strnog', 'normal,', '']) {
            assert.throws(() => parseArgs(['--opponents', value]), /Invalid --opponents/);
        }
    }
});

runTest('cli-args parseLineups は不正な編成を黙って除外しない', () => {
    for (const value of ['RL,normal,strong', 'rl,weak;normal,strong', 'rl', 'rl,,normal', 'rl,typo', '']) {
        assert.throws(() => parseLineups(value), /Invalid --lineups/);
    }
    assert.deepStrictEqual(
        parseLineups('rl,weak,normal; weak,rl '),
        [['rl', 'weak', 'normal'], ['weak', 'rl']]
    );
});
