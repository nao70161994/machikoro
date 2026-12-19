const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { runTest } = require('../../helpers/test-utils');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: 複数RL席のログとCSVは勝者indexを使い全席RLを順位から除く', () => {
    runPython(`
from scripts.rl.train import _build_metrics_rows, _format_js_eval_summary, _score_js_entries
lineup = ["rl", "rl", "normal"]
entries = [{"opponent": "rl+rl+normal", "lineup": lineup, "result": {
    "games": 1, "wins": {"rl": 1}, "matchLog": [
        {"lineup": lineup, "winnerIndex": 1, "winnerDifficulty": "rl"}
    ],
}}]
assert "p0=0%,p1=100%" in _format_js_eval_summary(entries)
row = _build_metrics_rows(*([0] * 12), entries)[1]
assert row["js_first_rate"] == 0 and row["js_second_rate"] == 1
try:
    _score_js_entries(entries)
except ValueError as error:
    assert "exactly one" in str(error)
else:
    raise AssertionError("mixed RL seats must not be ranked")
try:
    _score_js_entries([{"lineup": ["rl", "rl"], "result": {"games": 1, "wins": {"rl": 1}}}])
except ValueError as error:
    assert "self-play" in str(error)
else:
    raise AssertionError("expected rejection")
`);
});

runTest('rl train: 全席RLの対戦はJS勝率として集計しない', () => {
    runPython(`
from scripts.rl.train import _validate_js_eval_opponents, eval_vs_js_cpu
_validate_js_eval_opponents([], [["rl", "rl", "normal"]])
for opponents, lineups in [(["rl"], []), ([], [["rl", "rl", "rl"]])]:
    try:
        eval_vs_js_cpu("unused", opponents, lineups=lineups)
    except ValueError as error:
        assert "self-play" in str(error)
    else:
        raise AssertionError("expected rejection")
`);
});

runTest('rl train: 最終評価は長時間無出力にせず段階を表示する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'scripts', 'rl', 'train.py'), 'utf8');
    assert.ok(source.includes('最終評価開始:'));
    const evaluation = fs.readFileSync(path.join(__dirname, '../../..', 'scripts', 'rl', 'evaluation.py'), 'utf8');
    assert.ok(evaluation.includes('最終評価進捗: random完了'));
    assert.ok(source.includes('最終評価進捗: JS CPU評価開始'));
});

runTest('rl train: JS評価lineup指定を解析できる', () => {
    const output = runPython(`
import json
from scripts.rl.train import _parse_js_eval_lineups
for invalid in ("rl,weak;weak,normal", "rl,,strong", "rl,strnog"):
    try:
        _parse_js_eval_lineups(invalid)
    except ValueError:
        continue
    raise AssertionError(invalid)
print(json.dumps(_parse_js_eval_lineups("rl,weak,normal,strong;rl,normal,normal,strong"), ensure_ascii=False))
`);
    const entries = JSON.parse(output);
    assert.deepStrictEqual(entries, [
        ['rl', 'weak', 'normal', 'strong'],
        ['rl', 'normal', 'normal', 'strong'],
    ]);
});

runTest('rl train: eval_vs_js_cpu は run-local browser export path を使う', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'scripts', 'rl', 'evaluation.py'), 'utf8');
    assert.ok(source.includes('browser_path = model_path + ".browser.json"'));
    assert.ok(!source.includes('browser_path = os.path.join(MODEL_DIR, "model.browser.json")'));
});

runTest('rl train: build stats を集計して整形できる', () => {
    const output = runPython(`
import json
from scripts.rl.train import _empty_build_stats, _record_build_action, _finalize_build_stats, _format_build_stats
from scripts.rl.game_env import ACT_PASS, ACT_BUY_CARD_BASE, ACT_BUY_LM_BASE
stats = _empty_build_stats()
_record_build_action(stats, ACT_PASS)
_record_build_action(stats, ACT_BUY_CARD_BASE)
_record_build_action(stats, ACT_BUY_CARD_BASE)
_record_build_action(stats, ACT_BUY_LM_BASE)
finalized = _finalize_build_stats(stats)
print(json.dumps(finalized, ensure_ascii=False))
print(_format_build_stats("rnd", finalized))
`);
    const lines = output.split('\n');
    const stats = JSON.parse(lines[0]);
    assert.strictEqual(stats.total, 4);
    assert.strictEqual(stats.pass, 1);
    assert.strictEqual(stats.passRate, 0.25);
    assert.strictEqual(stats.topCards[0].count, 2);
    assert.ok(lines[1].includes('rnd=pass25%'));
});

runTest('rl train: 評価 stats は相手側 build 集計も返せる', () => {
    const output = runPython(`
import json
from scripts.rl.train import eval_vs_random
from scripts.rl.agent import RLAgent
agent = RLAgent(hidden=16, lr=0.001)
result = eval_vs_random(agent, 0, return_stats=True)
print(json.dumps(sorted(result.keys()), ensure_ascii=False))
`);
    const keys = JSON.parse(output);
    assert.deepStrictEqual(keys, ['buildStats', 'opponentBuildStats', 'winRate']);
});

runTest('rl train: 4人用モデルでも2人評価は4人用状態次元で実行できる', () => {
    const output = runPython(`
import random
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM_4P
from scripts.rl.train import eval_vs_random
random.seed(5)
np.random.seed(5)
agent = RLAgent(hidden=8, lr=0.0001, state_dim=STATE_DIM_4P)
result = eval_vs_random(agent, 1, max_steps=5, return_stats=True)
print(agent.state_dim)
print(sorted(result.keys()))
`);
    const lines = output.split('\n');
    assert.ok(Number(lines[0]) > 145);
    assert.ok(lines[1].includes('winRate'));
});

runTest('rl train: 評価ゲーム数0なら評価関数は n/a を返せる', () => {
    const output = runPython(`
from scripts.rl.train import eval_vs_random, eval_vs_heuristic, eval_vs_pool
from scripts.rl.agent import RLAgent
agent = RLAgent(hidden=16, lr=0.001)
print(eval_vs_random(agent, 0))
print(eval_vs_heuristic(agent, 'weak', 0))
print(eval_vs_pool(agent, [], 0))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'nan');
    assert.strictEqual(lines[1], 'nan');
    assert.strictEqual(lines[2], 'nan');
});

runTest('rl train: JS評価サマリ文字列を組み立てる', () => {
    const output = runPython(`
from scripts.rl.train import _format_js_eval_summary
entries = [
    {"opponent": "strong", "result": {
        "games": 10,
        "wins": {"rl": 6, "strong": 3},
        "exhausted": 1,
        "averageTurns": 17.4,
        "matchLog": [
            {"lineup": ["rl", "strong"], "winnerDifficulty": "rl"},
            {"lineup": ["strong", "rl"], "winnerDifficulty": "strong"},
            {"lineup": ["rl", "strong"], "winnerDifficulty": "rl"},
            {"lineup": ["strong", "rl"], "winnerDifficulty": "rl"}
        ]
    }},
    {"opponent": "expert", "result": {
        "games": 10,
        "wins": {"rl": 3, "expert": 7},
        "exhausted": 0,
        "averageTurns": 22.1,
        "matchLog": [
            {"lineup": ["rl", "expert"], "winnerDifficulty": "expert"},
            {"lineup": ["expert", "rl"], "winnerDifficulty": "rl"}
        ]
    }},
]
print(_format_js_eval_summary(entries))
`);
    assert.strictEqual(output, 'js=strong=60%(f100%/s50%/d10%)/1@17.4 expert=30%(f0%/s100%/d0%)/0@22.1');
});

runTest('rl train: max_steps 指定を評価関数へ渡せる', () => {
    const output = runPython(`
from scripts.rl.train import eval_vs_random, eval_vs_heuristic, eval_vs_pool
from scripts.rl.agent import RLAgent
agent = RLAgent(hidden=16, lr=0.001)
print(eval_vs_random(agent, 0, max_steps=123))
print(eval_vs_heuristic(agent, 'weak', 0, max_steps=123))
print(eval_vs_pool(agent, [], 0, max_steps=123))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'nan');
    assert.strictEqual(lines[1], 'nan');
    assert.strictEqual(lines[2], 'nan');
});

runTest('rl train: 定期評価と最終評価で対戦順・試合数・統計対象を維持する', () => {
    runPython(`
from unittest.mock import patch
from scripts.rl import evaluation

events = []
def play(agent, opponent, count, *, max_steps, return_stats=False):
    events.append((opponent, count, max_steps, return_stats))
    return {"winRate": 0.25} if return_stats else 0.5

for final in (False, True):
    events.clear()
    progress = []
    with patch.object(evaluation, "eval_vs_random", lambda a, n, **kw: play(a, "random", n, **kw)), \\
         patch.object(evaluation, "eval_vs_heuristic", play), patch.object(evaluation, "eval_vs_pool", play):
        rates, builds = evaluation.evaluate_opponents(
            None, ["pool"], random_games=2, heuristic_games=3, pool_games=4,
            max_steps=10, progress=progress.append if final else None)
    assert events == [("random", 2, 10, True), ("weak", 3, 10, True), ("normal", 3, 10, True),
                      ("strong", 3, 10, False), ("expert", 3, 10, False), (["pool"], 4, 10, False)]
    assert rates == (0.25, 0.25, 0.25, 0.5, 0.5, 0.5)
    assert list(builds) == ["rnd", "weak", "nrm"]
    assert len(progress) == (4 if final else 0)
assert evaluation.format_rate(float("nan")) == "n/a"
`);
});
