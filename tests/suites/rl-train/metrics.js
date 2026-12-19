const assert = require('assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { runTest } = require('../../helpers/test-utils');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: metrics summary command を組み立てる', () => {
    const output = runPython(`
import json
from scripts.rl.train import _build_metrics_summary_command
command = _build_metrics_summary_command(
    "models/rl_model/train_metrics.csv",
    "models/rl_model/summary.json",
    options={
        "format": "json",
        "opponents": ["strong", "expert"],
        "weights": "strong=1,expert=2",
        "baseline_run": "baseline",
        "draw_penalty": 0.5,
        "exhausted_penalty": 0.02,
        "run_index_csv": "models/rl_model/run_index.csv",
        "config_index_csv": "models/rl_model/config_index.csv",
    },
)
print(json.dumps(command))
`);
    const command = JSON.parse(output);
    assert.ok(command.includes('scripts/summarize-rl-metrics.js'));
    assert.ok(command.includes('--output'));
    assert.ok(command.includes('models/rl_model/summary.json'));
    assert.ok(command.includes('--baseline-run'));
    assert.ok(command.includes('baseline'));
    assert.ok(command.includes('--run-index-csv'));
    assert.ok(command.includes('models/rl_model/run_index.csv'));
    assert.ok(command.includes('--config-index-csv'));
    assert.ok(command.includes('models/rl_model/config_index.csv'));
});

runTest('rl train: metrics summary command は4人lineup名を opponent として渡せる', () => {
    const output = runPython(`
import json
from scripts.rl.train import _build_metrics_summary_command
command = _build_metrics_summary_command(
    "m.csv",
    "s.json",
    options={
        "format": "json",
        "opponents": ["rl+weak+normal+strong", "rl+normal+normal+strong"],
    },
)
print(json.dumps(command))
`);
    const command = JSON.parse(output);
    const index = command.indexOf('--opponents');
    assert.ok(index >= 0);
    assert.strictEqual(command[index + 1], 'rl+weak+normal+strong,rl+normal+normal+strong');
});

runTest('rl train: JS評価から checkpoint score を計算する', () => {
    const output = runPython(`
from scripts.rl.train import _score_js_entries
entries = [
    {"opponent": "strong", "result": {"games": 10, "wins": {"rl": 6, "strong": 3}, "exhausted": 1}},
    {"opponent": "expert", "result": {"games": 10, "wins": {"rl": 4, "expert": 6}, "exhausted": 0}},
]
print(_score_js_entries(entries, weights_text="strong=1,expert=2", draw_penalty=0.5, exhausted_penalty=0.02))
`);
    assert.ok(Math.abs(Number(output) - 0.44333333333333336) < 1e-12);
});

runTest('rl train: 4人JS評価から checkpoint score を計算できる', () => {
    const output = runPython(`
from scripts.rl.train import _score_js_entries
entries = [
    {"opponent": "rl+weak+normal+strong", "lineup": ["rl", "weak", "normal", "strong"], "result": {"games": 4, "wins": {"rl": 2, "weak": 1, "normal": 1, "strong": 0}, "exhausted": 0}},
]
print(round(_score_js_entries(entries, weights_text="rl+weak+normal+strong=2"), 6))
`);
    assert.strictEqual(output, '0.5');
});

runTest('rl train: fallback checkpoint score は expert を重く見る', () => {
    const output = runPython(`
from scripts.rl.train import _fallback_checkpoint_score
print(_fallback_checkpoint_score(0.55, 0.5, 0.4, 0.3))
`);
    assert.strictEqual(output, '3.95');
});

runTest('rl train: summary excerpt は bestRuns と bestConfigs を抜粋する', () => {
    const output = runPython(`
import json
import os
import tempfile
from scripts.rl.train import _load_summary_excerpt
fd, path = tempfile.mkstemp(suffix=".json")
os.close(fd)
with open(path, "w", encoding="utf-8") as fh:
    json.dump({
        "bestRuns": [{"runLabel": "a"}, {"runLabel": "b"}, {"runLabel": "c"}, {"runLabel": "d"}],
        "bestConfigs": [{"configKey": "x"}, {"configKey": "y"}, {"configKey": "z"}, {"configKey": "w"}],
    }, fh)
excerpt = _load_summary_excerpt(path, top_n=2)
print(json.dumps(excerpt))
os.unlink(path)
`);
    const excerpt = JSON.parse(output);
    assert.strictEqual(excerpt.bestRuns.length, 2);
    assert.strictEqual(excerpt.bestRuns[0].runLabel, 'a');
    assert.strictEqual(excerpt.bestConfigs.length, 2);
    assert.strictEqual(excerpt.bestConfigs[0].configKey, 'x');
});

runTest('rl train: summary run context は run と config の一致行を返す', () => {
    const output = runPython(`
import json
import os
import tempfile
from scripts.rl.train import _extract_summary_run_context
fd, path = tempfile.mkstemp(suffix=".json")
os.close(fd)
with open(path, "w", encoding="utf-8") as fh:
    json.dump({
        "bestRuns": [
            {"runLabel": "baseline", "score": 0.4},
            {"runLabel": "trial", "score": 0.5}
        ],
        "runIndex": [
            {"rank": 1, "runLabel": "trial", "score": 0.5},
            {"rank": 2, "runLabel": "baseline", "score": 0.4}
        ],
        "bestConfigs": [
            {"hidden": 128, "lr": 0.001, "configKey": "hidden=128 lr=0.001"},
            {"hidden": 256, "lr": 0.0003, "configKey": "hidden=256 lr=0.0003"}
        ],
        "configIndex": [
            {"rank": 1, "hidden": 256, "lr": 0.0003, "configKey": "hidden=256 lr=0.0003"},
            {"rank": 2, "hidden": 128, "lr": 0.001, "configKey": "hidden=128 lr=0.001"}
        ],
        "combinedTop": [
            {"runLabel": "trial", "score": 0.5},
            {"runLabel": "baseline", "score": 0.4}
        ],
    }, fh)
context = _extract_summary_run_context(path, "trial", hidden=256, lr=0.0003)
print(json.dumps(context))
os.unlink(path)
`);
    const context = JSON.parse(output);
    assert.strictEqual(context.runLabel, 'trial');
    assert.strictEqual(context.runEntry.score, 0.5);
    assert.strictEqual(context.runIndexEntry.rank, 1);
    assert.strictEqual(context.configEntry.configKey, 'hidden=256 lr=0.0003');
    assert.strictEqual(context.configIndexEntry.rank, 1);
    assert.strictEqual(context.combinedTopRank, 1);
    assert.strictEqual(context.combinedTopEntry.score, 0.5);
});

runTest('rl train: metrics rows は JS評価を展開して返す', () => {
    const output = runPython(`
from scripts.rl.train import _build_metrics_rows
rows = _build_metrics_rows(
    1000, 0.123, 0.55, 0.6, 0.5, 0.4, 0.3, float("nan"), 0.52, 0.2, 0.1, 0.01,
    [{"opponent": "strong", "result": {
        "games": 10,
        "wins": {"rl": 6, "strong": 3},
        "exhausted": 1,
        "averageTurns": 17.4,
        "matchLog": [
            {"lineup": ["rl", "strong"], "winnerDifficulty": "rl"},
            {"lineup": ["strong", "rl"], "winnerDifficulty": "strong"},
            {"lineup": ["strong", "rl"], "winnerDifficulty": "rl"}
        ]
    }}],
    metadata={
        "run_label": "baseline", "seed": 11, "hidden": 256, "lr": 0.0003,
        "eval_every": 1000, "js_eval_games": 20, "js_eval_opponents": "strong,expert",
        "loss_replay_probability": 0.25, "loss_replay_episodes": 3,
        "loss_replay_steps": 42,
    }
)
print(len(rows))
print(rows[0]["run_label"])
print(rows[0]["seed"])
print(rows[0]["js_opponent"])
print(rows[1]["seed"])
print(rows[1]["js_opponent"])
print(rows[1]["js_win_rate"])
print(rows[1]["js_first_rate"])
print(rows[1]["js_second_rate"])
print(rows[1]["js_draw_rate"])
print(rows[1]["js_avg_turns"])
print(rows[0]["loss_replay_probability"])
print(rows[0]["loss_replay_episodes"])
print(rows[0]["loss_replay_steps"])
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '2');
    assert.strictEqual(lines[1], 'baseline');
    assert.strictEqual(lines[2], '11');
    assert.strictEqual(lines[3], '');
    assert.strictEqual(lines[4], '11');
    assert.strictEqual(lines[5], 'strong');
    assert.strictEqual(lines[6], '0.6');
    assert.strictEqual(lines[7], '1.0');
    assert.strictEqual(lines[8], '0.5');
    assert.strictEqual(lines[9], '0.1');
    assert.strictEqual(lines[10], '17.4');
    assert.strictEqual(lines[11], '0.25');
    assert.strictEqual(lines[12], '3');
    assert.strictEqual(lines[13], '42');
});

runTest('rl train: 評価区間をまたがず集計し、改行と引用符を含むCSVをJSでも読める', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-window-'));
    try {
        const file = path.join(dir, 'metrics.csv');
        runPython(`
from scripts.rl.training_metrics import BatchMetrics, _append_metrics_csv
stats = BatchMetrics()
stats.record({"policy_loss":4})
stats.record(None)
assert stats.averages()["policy_loss"] == 2
assert stats.averages()["rare_pending_loss_weight"] == 0.5
assert not any(BatchMetrics().averages().values())
for game in (1, 2):
    _append_metrics_csv(r"${file}", [{"game":game, "run_label":'a,"b"\\n次の行'}])
`);
        const { loadMetrics } = require('../../../scripts/summarize-rl-metrics');
        assert.deepStrictEqual(loadMetrics(file).map(row => [row.game, row.run_label]), [
            ['1', 'a,"b"\n次の行'], ['2', 'a,"b"\n次の行'],
        ]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

runTest('rl train: 評価の欠落とJS評価の失敗時には異なる尺度で順位を上書きしない', () => {
    const output = runPython(`
import json, tempfile
from pathlib import Path
from scripts.rl import checkpoints as cp

missing = float("nan")
rates = (0.2, 0.2, 0.2, 0.2)
assert cp.checkpoint_evaluation(rates, [], js_enabled=False)["score"] == 2.0
assert cp.checkpoint_evaluation(rates, [], js_enabled=True) is None
assert cp.checkpoint_evaluation((missing,) * 4, [], js_enabled=False) is None
js = [{"opponent":"normal", "result":{"games":10, "wins":{"rl":9, "normal":1}}}]
assert cp.checkpoint_evaluation((missing,) * 4, js, js_enabled=True)["score"] == 0.9
partial = cp.checkpoint_evaluation((0, missing, missing, missing), [], js_enabled=False)
assert partial["normal"] is None and partial["score"] == 0
with tempfile.TemporaryDirectory() as directory:
    base = str(Path(directory) / "best")
    candidate = cp._candidate_checkpoint_path(base, 1)
    Path(candidate + ".npz").write_bytes(b"data")
    cp._commit_checkpoint_ranking(base, [{**partial, "game":1, "path":candidate,
        "checkpointSha256":cp._checkpoint_digest(candidate + ".npz")}])
    assert cp._load_ranked_checkpoints(base, 1)[0][0]["normal"] is None
    print(Path(base + ".ranking.json").read_text())
`);
    assert.strictEqual(JSON.parse(output)[0].normal, null);
});
