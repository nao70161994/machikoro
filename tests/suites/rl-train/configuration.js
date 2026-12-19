const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { runTest } = require('../../helpers/test-utils');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: CLI help は train-batch-size を含む', () => {
    const result = spawnSync('python3', ['-m', 'scripts.rl.train', '--help'], {
        cwd: path.join(__dirname, '../../..'),
        encoding: 'utf8',
    });
    assert.strictEqual(result.status, 0, result.stderr || result.stdout);
    assert.ok(result.stdout.includes('--train-batch-size'));
    assert.ok(result.stdout.includes('--debug-train-batch'));
    assert.ok(result.stdout.includes('--checkpoint-every'));
    assert.ok(result.stdout.includes('--pending-curriculum-samples'));
    assert.ok(result.stdout.includes('--pending-curriculum-refresh-samples'));
    assert.ok(result.stdout.includes('--pending-curriculum-refresh-every'));
    assert.ok(result.stdout.includes('--target-head-lr'));
    assert.ok(result.stdout.includes('--pending-curriculum-head-lr'));
    assert.ok(result.stdout.includes('--player-counts'));
});

runTest('rl train: eval-every 0 は短いsanity学習を停止させない', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-no-periodic-eval-'));
    try {
        const result = spawnSync('python3', [
            '-m', 'scripts.rl.train', '--games', '1', '--eval-every', '0',
            '--initial-eval-games', '0', '--final-eval-random-games', '0',
            '--final-eval-heuristic-games', '0', '--final-eval-pool-games', '0',
            '--js-eval-games', '0', '--hidden', '8', '--max-steps', '2',
            '--progress-every', '1', '--run-label', 'test-no-periodic-eval',
            '--metrics-csv', path.join(tmpDir, 'metrics.csv'),
            '--best-checkpoint', path.join(tmpDir, 'best'),
            '--summary-output', path.join(tmpDir, 'summary.json'),
            '--summary-run-index-csv', path.join(tmpDir, 'run.csv'),
            '--summary-config-index-csv', path.join(tmpDir, 'config.csv'),
        ], { encoding: 'utf8' });
        assert.strictEqual(result.status, 0, result.stderr || result.stdout);
        assert.ok(result.stdout.includes('[進捗'));
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: CLI help は2〜10人ランダム化の人数範囲オプションを含む', () => {
    const result = spawnSync('python3', ['-m', 'scripts.rl.train', '--help'], {
        cwd: path.join(__dirname, '../../..'),
        encoding: 'utf8',
    });
    assert.strictEqual(result.status, 0, result.stderr || result.stdout);
    assert.ok(result.stdout.includes('--player-count-min'));
    assert.ok(result.stdout.includes('--player-count-max'));
    assert.ok(result.stdout.includes('2〜10'));
});

runTest('rl train: 学習相手の重み指定を解析できる', () => {
    const output = runPython(`
import json
from scripts.rl.train import _parse_training_opponents
print(json.dumps(_parse_training_opponents("random=0.5,strong=0.3,self=0.1,pool=0.2,invalid=1"), ensure_ascii=False))
`);
    const entries = JSON.parse(output);
    assert.deepStrictEqual(entries, [
        { kind: 'random', weight: 0.5 },
        { kind: 'strong', weight: 0.3 },
        { kind: 'self', weight: 0.1 },
        { kind: 'pool', weight: 0.2 },
    ]);
});

runTest('rl train: player count range は2〜10に正規化し単独minは固定扱いにする', () => {
    const output = runPython(`
from scripts.rl.train import _resolve_player_count_range, _state_dim_for_player_count_range, _target_slots_for_player_count_range
print(_resolve_player_count_range(2, None, None))
print(_resolve_player_count_range(2, None, 10))
print(_resolve_player_count_range(2, 5, None))
print(_resolve_player_count_range(2, 10, 2))
print(_state_dim_for_player_count_range((2, 10)))
print(_target_slots_for_player_count_range((2, 10)))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '(2, 2)');
    assert.strictEqual(lines[1], '(2, 10)');
    assert.strictEqual(lines[2], '(5, 5)');
    assert.strictEqual(lines[3], '(2, 10)');
    assert.ok(Number(lines[4]) > 145);
    assert.strictEqual(lines[5], '3');
});

runTest('rl train: pool が空なら学習相手選択は random へフォールバックする', () => {
    const output = runPython(`
import json
import random
from scripts.rl.train import _choose_training_opponent
random.seed(1)
print(json.dumps(_choose_training_opponent([{"kind":"pool","weight":1.0}], []), ensure_ascii=False))
`);
    const entry = JSON.parse(output);
    assert.deepStrictEqual(entry, { kind: 'random' });
});

runTest('rl train: self 相手には現在 agent を渡せる', () => {
    const output = runPython(`
import json
from scripts.rl.agent import RLAgent
from scripts.rl.train import _choose_training_opponent
agent = RLAgent(hidden=16, lr=0.001)
entry = _choose_training_opponent([{"kind":"self","weight":1.0}], [], current_agent=agent)
print(entry["kind"])
print(entry["agent"] is agent)
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'self');
    assert.strictEqual(lines[1], 'True');
});

runTest('rl train: 人数サンプラは2〜10範囲をゲームごとに選べる', () => {
    const output = runPython(`
import json
import random
from scripts.rl.train import _resolve_player_count_range, _sample_player_count, _state_dim_for_player_count_range, _target_slots_for_player_count_range
from scripts.rl.encode import state_dim_for_player_count

player_count_range = _resolve_player_count_range(player_count=4, player_count_min=2, player_count_max=10)
random.seed(12)
values = [_sample_player_count(player_count_range) for _ in range(200)]
print(min(values))
print(max(values))
print(json.dumps(sorted(set(values))))

fixed_range = _resolve_player_count_range(player_count=7, player_count_min=None, player_count_max=None)
print(_sample_player_count(fixed_range))
print(_state_dim_for_player_count_range(player_count_range))
print(_target_slots_for_player_count_range(player_count_range))
print(state_dim_for_player_count(10))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '2');
    assert.strictEqual(lines[1], '10');
    assert.deepStrictEqual(JSON.parse(lines[2]), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.strictEqual(lines[3], '7');
    assert.strictEqual(Number(lines[4]), Number(lines[6]));
    assert.strictEqual(lines[5], '3');
});

runTest('rl train: 明示人数集合は3/4/5/10だけを均等サンプルできる', () => {
    const output = runPython(`
import json
import random
from scripts.rl.train import _resolve_player_count_choices, _sample_player_count_choices

choices = _resolve_player_count_choices("3,4,5,10,5", (2, 10))
random.seed(14)
samples = [_sample_player_count_choices(choices) for _ in range(200)]
print(json.dumps(choices))
print(json.dumps(sorted(set(samples))))
print(all(value in choices for value in samples))
for invalid in ("1", "11", "x", ",,"):
    try:
        _resolve_player_count_choices(invalid, (2, 10))
    except ValueError as error:
        print(str(error))
`);
    const lines = output.split('\n');
    assert.deepStrictEqual(JSON.parse(lines[0]), [3, 4, 5, 10]);
    assert.deepStrictEqual(JSON.parse(lines[1]), [3, 4, 5, 10]);
    assert.strictEqual(lines[2], 'True');
    assert.ok(lines[3].includes('2..10'));
    assert.ok(lines[4].includes('2..10'));
    assert.ok(lines[5].includes('invalid player count'));
    assert.ok(lines[6].includes('must not be empty'));
});

runTest('rl train: run label は未指定なら自動生成する', () => {
    const output = runPython(`
from datetime import datetime
from types import SimpleNamespace
from scripts.rl.train import _make_run_label
args = SimpleNamespace(run_label="", hidden=256, lr=0.0003, eval_every=1000, js_eval_games=20)
print(_make_run_label(args, now=datetime(2026, 4, 9, 12, 34, 56, 123456), process_id=4321))
`);
    assert.strictEqual(output, '20260409-123456-123456-p4321-h256-lr0.0003-ev1000-js20');
});

runTest('rl train: run label は明示指定を優先する', () => {
    const output = runPython(`
from types import SimpleNamespace
from scripts.rl.train import _make_run_label
args = SimpleNamespace(run_label="baseline", hidden=256, lr=0.0003, eval_every=1000, js_eval_games=20)
print(_make_run_label(args))
`);
    assert.strictEqual(output, 'baseline');
});
