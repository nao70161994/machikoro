const assert = require('assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { runTest } = require('../../helpers/test-utils');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: target head 付き checkpoint を export できる', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-target-head-'));
    const ckptBase = path.join(tmpDir, 'model');
    const exportPath = path.join(tmpDir, 'model.browser.json');
    try {
        const output = runPython(`
import json
from scripts.rl.network import PolicyValueNet
from scripts.rl.export_model import export_checkpoint

net = PolicyValueNet(state_dim=353, num_actions=1580, hidden=8, lr=0.0001, target_slots=3)
net.save(r"${ckptBase}")
bundle = export_checkpoint(r"${ckptBase}.npz", r"${exportPath}")
print(bundle["numTargetSlots"])
print(sorted(k for k in bundle["layers"].keys() if "TargetHead" in k))
`);
        const lines = output.split('\n');
        assert.strictEqual(lines[0], '3');
        assert.deepStrictEqual(JSON.parse(lines[1].replace(/'/g, '"')), ['businessTargetHead', 'moverTargetHead', 'tvTargetHead']);
        const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
        assert.strictEqual(exported.numTargetSlots, 3);
        assert.strictEqual(exported.formatVersion, 2);
        assert.strictEqual(exported.stateSchema, 'state-mp-v1');
        assert.strictEqual(exported.actionSchema, 'action-flat-v1');
        assert.strictEqual(exported.cardNames.length, 38);
        assert.ok(exported.vocabularyFingerprint.startsWith('v1:'));
        assert.deepStrictEqual(exported.landmarkNames, [
            '駅', 'ショッピングモール', '遊園地', '電波塔', '港', '空港',
        ]);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: export はTVなしBusiness target headだけでも target slots を保持する', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-bc-target-head-'));
    const ckptBase = path.join(tmpDir, 'model');
    const exportPath = path.join(tmpDir, 'model.browser.json');
    try {
        const output = runPython(`
import numpy as np
from scripts.rl.network import PolicyValueNet
from scripts.rl.export_model import export_checkpoint

net = PolicyValueNet(state_dim=353, num_actions=1580, hidden=8, lr=0.0001, target_slots=3)
net.save(r"${ckptBase}")
path = r"${ckptBase}.npz"
data = dict(np.load(path))
for key in list(data.keys()):
    if key.startswith("tv_target_") or key.startswith("mover_target_"):
        del data[key]
np.savez(path, **data)
bundle = export_checkpoint(path, r"${exportPath}")
print(bundle["numTargetSlots"])
print("businessTargetHead" in bundle["layers"])
print("tvTargetHead" in bundle["layers"])
`);
        const lines = output.split('\n');
        assert.strictEqual(lines[0], '3');
        assert.strictEqual(lines[1], 'True');
        assert.strictEqual(lines[2], 'False');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: load はTVなしBusiness target headだけでも target slots を保持する', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-bc-target-head-load-'));
    const ckptBase = path.join(tmpDir, 'model');
    try {
        const output = runPython(`
import numpy as np
from scripts.rl.network import PolicyValueNet

net = PolicyValueNet(state_dim=353, num_actions=1580, hidden=8, lr=0.0001, target_slots=3)
net.save(r"${ckptBase}")
path = r"${ckptBase}.npz"
data = dict(np.load(path))
for key in list(data.keys()):
    if key.startswith("tv_target_") or key.startswith("mover_target_"):
        del data[key]
np.savez(path, **data)

loaded = PolicyValueNet(state_dim=353, num_actions=1580, hidden=8, lr=0.0001, target_slots=0)
loaded.load(r"${ckptBase}")
print(loaded.target_slots)
print(loaded.tv_target_head is None)
print(loaded.bc_target_head is not None)
print(loaded.mover_target_head is None)
`);
        const lines = output.split('\n');
        assert.strictEqual(lines[0], '3');
        assert.strictEqual(lines[1], 'True');
        assert.strictEqual(lines[2], 'True');
        assert.strictEqual(lines[3], 'True');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: legacy checkpoint warm-start は要求されたtarget headを新設して共有方策を引き継ぐ', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-legacy-target-upgrade-'));
    const legacyBase = path.join(tmpDir, 'legacy');
    const upgradedBase = path.join(tmpDir, 'upgraded');
    try {
        const output = runPython(`
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM_4P

legacy = RLAgent(hidden=8, lr=0.0001, state_dim=STATE_DIM_4P, target_slots=0)
legacy.net.policy_head.b[0] = 7.0
legacy.save(r"${legacyBase}")

upgraded = RLAgent(hidden=8, lr=0.0001, state_dim=STATE_DIM_4P, target_slots=3)
upgraded.load(r"${legacyBase}")
print(upgraded.net.target_slots)
print(upgraded.net.tv_target_head is not None)
print(upgraded.net.bc_target_head is not None)
print(upgraded.net.mover_target_head is not None)
print(float(upgraded.net.policy_head.b[0]))
upgraded.save(r"${upgradedBase}")

reloaded = RLAgent(hidden=8, lr=0.0001, state_dim=STATE_DIM_4P, target_slots=0)
reloaded.load(r"${upgradedBase}")
print(reloaded.net.target_slots)
print(reloaded.net.tv_target_head is not None)
print(reloaded.net.bc_target_head is not None)
print(reloaded.net.mover_target_head is not None)
`);
        const lines = output.split('\n');
        assert.deepStrictEqual(lines, [
            '3', 'True', 'True', 'True', '7.0',
            '3', 'True', 'True', 'True',
        ]);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: checkpoint は run label ごとの path に分離する', () => {
    const output = runPython(`
from scripts.rl.train import _resolve_run_model_path

print(_resolve_run_model_path("seed 101 / four-player"))
print(_resolve_run_model_path("seed-102"))
print(_resolve_run_model_path("ignored", "custom/output.npz"))
`);
    const lines = output.split('\n');
    assert.ok(lines[0].endsWith('models/rl_model/runs/seed_101___four-player/model'));
    assert.ok(lines[1].endsWith('models/rl_model/runs/seed-102/model'));
    assert.strictEqual(lines[2], 'custom/output');
    assert.notStrictEqual(lines[0], lines[1]);

    const source = fs.readFileSync(path.join(__dirname, '../../..', 'scripts', 'rl', 'train.py'), 'utf8');
    assert.ok(source.includes('model_path = _resolve_run_model_path(args.run_label, args.model_path)'));
    const checkpoints = fs.readFileSync(path.join(__dirname, '../../..', 'scripts', 'rl', 'checkpoints.py'), 'utf8');
    assert.ok(checkpoints.includes('export_browser_checkpoint(model_path, model_path + ".browser.json")'));
    assert.ok(!source.includes('model_path = os.path.join(MODEL_DIR, "model")'));
});

runTest('rl train: checkpoint 保存と export は cwd 配下の絶対 path でも動く', () => {
    const repoRoot = path.join(__dirname, '../../..');
    const baseDir = path.join(repoRoot, 'models', 'rl_model', 'tmp-abs-save');
    fs.rmSync(baseDir, { recursive: true, force: true });
    const ckptBase = path.join(baseDir, 'model');
    const exportPath = path.join(baseDir, 'model.browser.json');
    try {
        const output = runPython(`
import os
from scripts.rl.network import PolicyValueNet
from scripts.rl.export_model import export_checkpoint

base = os.path.abspath(r"${ckptBase}")
export_path = os.path.abspath(r"${exportPath}")
net = PolicyValueNet(state_dim=353, num_actions=1580, hidden=8, lr=0.0001, target_slots=3)
net.save(base)
export_checkpoint(base + ".npz", export_path)
print(os.path.exists(base + ".npz"))
print(os.path.exists(export_path))
`);
        const lines = output.split('\n');
        assert.strictEqual(lines[0], 'True');
        assert.strictEqual(lines[1], 'True');
    } finally {
        fs.rmSync(baseDir, { recursive: true, force: true });
    }
});

runTest('rl train: progress checkpoint は評価なしで最新モデルとgame位置を原子的に保存する', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-progress-checkpoint-'));
    try {
        const output = runPython(`
import hashlib
import json
import os
from scripts.rl.agent import RLAgent
from scripts.rl.train import (
    _reward_shaping_defaults,
    _reward_training_metadata,
    _save_progress_checkpoint,
    _terminal_reward_defaults,
)

model_path = os.path.join(r"${tmpDir}", "model")
agent = RLAgent(hidden=8, lr=0.0001, state_dim=353, target_slots=3)
reward_config = _reward_shaping_defaults()
reward_config["opp_coin"] = 0.008
reward_config["interaction_build"] = 0.04
reward_config["harbor_build"] = 0.03
reward_config["engine_build"] = 0.02
training_metadata = _reward_training_metadata(
    reward_config,
    _terminal_reward_defaults(),
    {
        "lossEpisodeReplayVersion": 1,
        "lossEpisodeReplayProbability": 0.25,
        "lossEpisodeReplayEpisodes": 3,
        "lossEpisodeReplaySteps": 42,
    },
)
saved = _save_progress_checkpoint(
    agent,
    model_path,
    50,
    "seed-progress",
    trained_through_game=48,
    training_metadata=training_metadata,
)
with open(saved + ".meta.json", "r", encoding="utf-8") as fh:
    meta = json.load(fh)
with open(saved + ".browser.json", "rb") as browser_file:
    assert meta["browserSha256"] == hashlib.sha256(browser_file.read()).hexdigest()
print(os.path.exists(saved + ".npz"))
print(os.path.exists(saved + ".browser.json"))
print(os.path.exists(saved + ".browser.json.tmp"))
print(meta["game"])
print(meta["trainedThroughGame"])
print(meta["runLabel"])
print(meta["kind"])
print(meta["rewardAccrualVersion"])
print(meta["rewardAccrualMethod"])
print(meta["rewardConfigSchemaVersion"])
print(meta["rewardConfig"]["opp_coin"])
print(meta["rewardConfig"]["interaction_build"])
print(meta["rewardConfig"]["harbor_build"])
print(meta["rewardConfig"]["engine_build"])
print(meta["curriculumConfig"]["lossEpisodeReplayVersion"])
print(meta["curriculumConfig"]["lossEpisodeReplayProbability"])
print(meta["curriculumConfig"]["lossEpisodeReplayEpisodes"])
print(meta["curriculumConfig"]["lossEpisodeReplaySteps"])
`);
        assert.deepStrictEqual(output.split('\n'), [
            'True', 'True', 'False', '50', '48', 'seed-progress', 'progress',
            '2', 'between-own-decisions-v2', '2', '0.008', '0.04', '0.03', '0.02',
            '1', '0.25',
            '3', '42',
        ]);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: best browser checkpoint も一時fileから原子的に公開する', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-best-browser-checkpoint-'));
    try {
        const output = runPython(`
import os
from scripts.rl.agent import RLAgent
from scripts.rl.train import _export_browser_checkpoint

source = os.path.join(r"${tmpDir}", "source")
destination = os.path.join(r"${tmpDir}", "best.browser.json")
agent = RLAgent(hidden=8, lr=0.0001, state_dim=353, target_slots=3)
agent.save(source)
_export_browser_checkpoint(source, destination)
print(os.path.exists(destination))
print(os.path.exists(destination + ".tmp"))
`);
        assert.deepStrictEqual(output.split('\n'), ['True', 'False']);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: best checkpoint browser path を組み立てる', () => {
    const output = runPython(`
import json
from scripts.rl.train import _best_checkpoint_browser_path, _best_checkpoint_artifact_paths, _ranked_checkpoint_path
print(_best_checkpoint_browser_path("models/rl_model/best_model"))
print(_ranked_checkpoint_path("models/rl_model/best_model", 1))
print(_ranked_checkpoint_path("models/rl_model/best_model", 3))
print(json.dumps(_best_checkpoint_artifact_paths(
    "models/rl_model/best_model",
    "models/rl_model/summary.json",
    "models/rl_model/run_index.csv",
    "models/rl_model/config_index.csv"
)))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'models/rl_model/best_model.browser.json');
    assert.strictEqual(lines[1], 'models/rl_model/best_model');
    assert.strictEqual(lines[2], 'models/rl_model/best_model.top3');
    const paths = JSON.parse(lines[3]);
    assert.strictEqual(paths.checkpointPath, 'models/rl_model/best_model.npz');
    assert.strictEqual(paths.browserCheckpointPath, 'models/rl_model/best_model.browser.json');
    assert.strictEqual(paths.metaPath, 'models/rl_model/best_model.meta.json');
    assert.strictEqual(paths.summaryPath, 'models/rl_model/summary.json');
    assert.strictEqual(paths.runIndexCsvPath, 'models/rl_model/run_index.csv');
    assert.strictEqual(paths.configIndexCsvPath, 'models/rl_model/config_index.csv');
});

runTest('rl train: load checkpoint path は npz 拡張子ありなしを扱える', () => {
    const output = runPython(`
from scripts.rl.train import _checkpoint_model_base_path, _checkpoint_npz_path
print(_checkpoint_model_base_path("models/rl_model/runs/run-a/best_model.npz"))
print(_checkpoint_model_base_path("models/rl_model/runs/run-a/best_model"))
print(_checkpoint_npz_path("models/rl_model/runs/run-a/best_model"))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'models/rl_model/runs/run-a/best_model');
    assert.strictEqual(lines[1], 'models/rl_model/runs/run-a/best_model');
    assert.strictEqual(lines[2], 'models/rl_model/runs/run-a/best_model.npz');
});

runTest('rl train: 明示 checkpoint が無い場合は require_exists で失敗する', () => {
    const output = runPython(`
from scripts.rl.train import _load_agent_checkpoint
class DummyAgent:
    def load(self, path):
        raise AssertionError("load should not be called")
loaded, base_path, checkpoint_path = _load_agent_checkpoint(DummyAgent(), "models/rl_model/runs/missing/best_model", require_exists=False)
print(loaded)
print(base_path)
print(checkpoint_path)
try:
    _load_agent_checkpoint(DummyAgent(), "models/rl_model/runs/missing/best_model", require_exists=True)
except FileNotFoundError:
    print("missing-error")
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'False');
    assert.strictEqual(lines[1], 'models/rl_model/runs/missing/best_model');
    assert.strictEqual(lines[2], 'models/rl_model/runs/missing/best_model.npz');
    assert.strictEqual(lines[3], 'missing-error');
});

runTest('rl train: top-k checkpoint 候補をスコア順に保持する', () => {
    const output = runPython(`
import json
from scripts.rl.train import _update_top_checkpoints
candidates = [
    {"game": 100, "score": 0.2},
    {"game": 200, "score": 0.5},
]
result = _update_top_checkpoints(candidates, {"game": 300, "score": 0.4}, 2)
print(json.dumps(result))
`);
    const result = JSON.parse(output);
    assert.deepStrictEqual(result.map((entry) => entry.game), [200, 300]);
    assert.deepStrictEqual(result.map((entry) => entry.score), [0.5, 0.4]);
});

runTest('rl train: 継続学習は過去の順位を保持し候補番号を再利用しない', () => {
    const output = runPython(`
import json
import tempfile
from pathlib import Path
from scripts.rl.train import _load_ranked_checkpoints, _update_top_checkpoints
with tempfile.TemporaryDirectory() as directory:
    base = str(Path(directory) / "best_model")
    Path(base + ".npz").write_bytes(b"best")
    Path(base + ".candidate-300.npz").write_bytes(b"old")
    Path(base + ".meta.json").write_text(json.dumps({"game": 100, "score": 0.8}))
    entries, offset = _load_ranked_checkpoints(base, 1)
    ranked = _update_top_checkpoints(entries, {"game": offset + 100, "score": 0.4}, 1)
    assert Path(ranked[0]["path"] + ".npz").read_bytes() == b"best"
    assert Path(base + ".candidate-300.npz").read_bytes() == b"old"
    print(json.dumps([ranked[0]["game"], offset]))
`);
    assert.deepStrictEqual(JSON.parse(output), [100, 301]);
});

runTest('rl train: 順位公開の中断後に候補原本から3種類の成果物を復旧する', () => {
    const output = runPython(`
import json
import tempfile
from pathlib import Path
from unittest.mock import patch
from scripts.rl import train

with tempfile.TemporaryDirectory() as directory:
    base = str(Path(directory) / "best")
    entries = []
    for game, score in [(100, 0.7), (200, 0.9)]:
        source = train._candidate_checkpoint_path(base, game)
        agent = train.RLAgent(hidden=8)
        agent.save(source)
        entries.append({"game": game, "score": score, "path": source,
                        "checkpointSha256": train._checkpoint_digest(source + ".npz")})

    train._commit_checkpoint_ranking(base, entries[:1])
    train._publish_checkpoint_ranking(base, entries[:1], None, None, None)
    old_browser = Path(base + ".browser.json").read_bytes()
    old_meta = Path(base + ".meta.json").read_bytes()
    Path(base + ".ranking.json").unlink()
    assert train._ranked_checkpoint_source(base) == entries[0]["path"]

    intended = list(reversed(entries))
    train._commit_checkpoint_ranking(base, intended)
    with patch.object(train, "_export_browser_checkpoint", side_effect=OSError("interrupted")):
        try:
            train._publish_checkpoint_ranking(base, intended, None, None, None)
        except OSError:
            pass
        else:
            raise AssertionError("publication should have been interrupted")
    assert Path(base + ".browser.json").read_bytes() == old_browser
    assert Path(base + ".meta.json").read_bytes() == old_meta

    assert train._ranked_checkpoint_source(base + ".npz") == intended[0]["path"]
    assert train._ranked_checkpoint_source(base + ".top2") == intended[1]["path"]
    restored, offset = train._load_ranked_checkpoints(base, 2)
    assert offset == 200
    train._publish_checkpoint_ranking(base, restored, None, None, None)
    for rank, entry in enumerate(intended, start=1):
        ranked = train._ranked_checkpoint_path(base, rank)
        meta = json.loads(Path(ranked + ".meta.json").read_text())
        assert meta["rank"] == rank and meta["score"] == entry["score"]
        assert meta["sourceCheckpointPath"] == entry["path"] + ".npz"
        assert meta["checkpointSha256"] == train._checkpoint_digest(ranked + ".npz") == entry["checkpointSha256"]
        assert meta["browserSha256"] == train._checkpoint_digest(ranked + ".browser.json")
    Path(base + ".browser.json").write_bytes(b"invalid")
    train._publish_checkpoint_ranking(base, restored, None, None, None)
    assert json.loads(Path(base + ".meta.json").read_text())["browserSha256"] == train._checkpoint_digest(base + ".browser.json")
    print(json.dumps([entry["game"] for entry in restored]))
`);
    assert.deepStrictEqual(JSON.parse(output), [200, 100]);
});

runTest('rl train: 評価なしの新規学習は以前のbestとメタ情報を使わず、明示再開だけ順位を継承する', () => {
    runPython(`
import json
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch
from scripts.rl import train

with tempfile.TemporaryDirectory() as directory:
    base = str(Path(directory) / "best")
    model = str(Path(directory) / "model")
    old = train.RLAgent(hidden=4)
    old.net.policy_head.b[0] = 99
    source = train._candidate_checkpoint_path(base, 1)
    old.save(source)
    entries = [{"game": 1, "score": 1.0, "path": source, "runLabel": "older",
                "checkpointSha256": train._checkpoint_digest(source + ".npz")}]
    train._commit_checkpoint_ranking(base, entries)
    train._publish_checkpoint_ranking(base, entries, None, None, None)
    previous = {p: p.read_bytes() for p in Path(directory).glob("best*")}

    def train_model(*extra):
        args = ["train", "--games", "0", "--initial-eval-games", "0",
                "--final-eval-random-games", "0", "--final-eval-heuristic-games", "0",
                "--final-eval-pool-games", "0", "--js-eval-games", "0", "--hidden", "4",
                "--run-label", "new", "--model-path", model, "--best-checkpoint", base,
                "--restore-best-at-end", "--metrics-csv", model + ".csv",
                "--summary-output", model + ".json", *extra]
        with patch.object(sys, "argv", args), patch.object(train, "_write_metrics_summary"):
            train.main()
        check = train.RLAgent(hidden=4)
        check.load(model)
        exported = json.loads(Path(model + ".browser.json").read_text())
        assert exported["layers"]["policyHead"]["bias"] == check.net.policy_head.b.tolist()
        return check.net.policy_head.b[0]

    for extra in [("--load",), ("--pending-curriculum-samples", "4"),
                  ("--games", "1", "--max-steps", "2", "--eval-every", "0")]:
        assert train_model(*extra) != 99
        assert all(p.read_bytes() == data for p, data in previous.items())
    assert train_model("--load") == 99
    assert train_model("--load-checkpoint", base) == 99
    assert Path(base + ".meta.json").read_bytes() == previous[Path(base + ".meta.json")]
    assert train_model("--games", "1", "--max-steps", "2", "--eval-every", "1",
                       "--eval-max-steps", "2", "--eval-random-games", "1",
                       "--eval-heuristic-games", "1", "--eval-pool-games", "0") != 99
    assert train._checkpoint_digest(source + ".npz") == entries[0]["checkpointSha256"]
    assert json.loads(Path(base + ".meta.json").read_text())["runLabel"] == "new"
`);
});

runTest('rl train: 部分的なtarget headを持つモデルの再開は既存の重みとAdam状態を保存する', () => {
    runPython(`
import tempfile
from pathlib import Path
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM_4P

def agent(slots):
    return RLAgent(hidden=4, state_dim=STATE_DIM_4P, target_slots=slots)

with tempfile.TemporaryDirectory() as directory:
    base = str(Path(directory) / "model")
    heads = ["tv_target_head", "bc_target_head", "mover_target_head"]
    for mask in range(1, 7):
        old = agent(3)
        for index, name in enumerate(heads):
            head = getattr(old.net, name)
            if mask & (1 << index):
                head.b[:] = [9, 6, 3]
                head.t = 17
                head.mW.fill(0.25)
                head.vb.fill(0.5)
            else:
                setattr(old.net, name, None)
        old.save(base)
        current = agent(3)
        current.load(base)
        current.save(base)
        check = agent(0)
        check.load(base)
        for name in heads:
            source = getattr(old.net, name)
            loaded = getattr(check.net, name)
            assert loaded is not None
            if source is None:
                assert loaded.t == 0
                continue
            for key in ("W", "b", "mW", "vW", "mb", "vb", "t"):
                np.testing.assert_array_equal(getattr(loaded, key), getattr(source, key))
`);
});

runTest('rl train: 最終復元は破損した候補を拒否し、部分的なtarget headを評価時に追加しない', () => {
    runPython(`
import json
import tempfile
from pathlib import Path
from scripts.rl import train
from scripts.rl.encode import STATE_DIM_4P

with tempfile.TemporaryDirectory() as directory:
    model = str(Path(directory) / "model")
    source = str(Path(directory) / "candidate")
    best = train.RLAgent(hidden=4, state_dim=STATE_DIM_4P, target_slots=3)
    best.net.tv_target_head = None
    best.net.policy_head.b[0] = 7
    best.save(source)
    agent = train.RLAgent(hidden=4, state_dim=STATE_DIM_4P, target_slots=3)
    agent.net.policy_head.b[0] = 5
    entry = {"path": source, "checkpointSha256": "invalid"}
    try:
        train._save_final_checkpoint(agent, model, [entry], restore_best=True)
    except ValueError as error:
        assert "Invalid saved checkpoint source" in str(error)
    else:
        raise AssertionError("invalid digest accepted")
    check = train.RLAgent(hidden=4, state_dim=STATE_DIM_4P)
    check.load(model)
    assert check.net.policy_head.b[0] == 5
    entry["checkpointSha256"] = train._checkpoint_digest(source + ".npz")
    train._save_final_checkpoint(agent, model, [entry], restore_best=True)
    assert train._checkpoint_digest(model + ".npz") == entry["checkpointSha256"]
    assert agent.net.tv_target_head is None
    assert agent.net.policy_head.b[0] == 7
    heads = json.loads(Path(model + ".browser.json").read_text())["layers"]
    assert "tvTargetHead" not in heads and "businessTargetHead" in heads and "moverTargetHead" in heads
`);
});

runTest('rl train: progressの生成失敗は前回の一式を維持し、再開時に破損を検知する', () => {
    runPython(`
import tempfile, json
from pathlib import Path
from scripts.rl import checkpoints as cp

class Model:
    def save(self, path):
        Path(path + ".npz").write_bytes(self.data)

def export(src, target):
    Path(target).write_bytes(b"browser")

def fail(src, target):
    export(src, target)
    raise OSError("interrupted")

with tempfile.TemporaryDirectory() as directory:
    base = str(Path(directory) / "model")
    model = Model()
    model.data = b"old"
    path = cp._save_progress_checkpoint(model, base, 1, export_browser_checkpoint=export)
    def contents():
        return {p.name: p.read_bytes() for p in Path(directory).iterdir()}
    previous = contents()
    model.data = b"new"
    try:
        cp._save_progress_checkpoint(model, base, 2, export_browser_checkpoint=fail)
    except OSError as err:
        assert str(err) == "interrupted"
    else:
        raise AssertionError("expected failed export")
    assert contents() == previous
    assert cp._ranked_checkpoint_source(path) == path
    Path(path + ".npz").write_bytes(b"wrong")
    try:
        cp._ranked_checkpoint_source(path)
    except ValueError as err:
        assert "progress" in str(err)
    else:
        raise AssertionError("expected digest mismatch")
    cp._write_checkpoint_json(path + ".meta.json", {"kind":"progress", "game":1})
    assert cp._ranked_checkpoint_source(path) == path
`);
});

runTest('rl train: numpy書き込み中断で直前の重みを置換せず仮ファイルも残さない', () => {
    runPython(`
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from scripts.rl.agent import RLAgent

with TemporaryDirectory() as folder:
    path = Path(folder) / "new" / "model"
    agent = RLAgent(hidden=8)
    agent.save(str(path))
    original = path.with_suffix(".npz").read_bytes()
    def interrupt(stream, **values):
        stream.write(b"partial")
        raise OSError("interrupted")
    with patch("scripts.rl.network.np.savez", interrupt):
        try:
            agent.save(str(path))
        except OSError as error:
            assert str(error) == "interrupted"
        else:
            raise AssertionError("save should fail")
    assert list(path.parent.iterdir()) == [path.with_suffix(".npz")]
    assert path.with_suffix(".npz").read_bytes() == original
`);
});

runTest('rl train: 旧順位は同じ採点条件のみ再利用し、方式変更時は再公開前に停止する', () => {
    runPython(`
import contextlib, io, json, sys, tempfile
from pathlib import Path
from unittest.mock import patch
from scripts.rl import train, checkpoints as cp

rates = [0.5] * 4
rows = [{"opponent": "strong", "result": {"games": 100, "wins": {"rl": 100}}}]
py = cp.checkpoint_evaluation(rates, [], js_enabled=False)
js = cp.checkpoint_evaluation(rates, rows, js_enabled=True)
partial = cp.checkpoint_evaluation([0.5, None, None, None], [], js_enabled=False)
assert py["score"] == 5 and js["score"] == 1
for current, other in [(py, js), (js, py), (partial, py)]:
    legacy = {k: v for k, v in current.items() if k != "scoreConfig"}
    assert cp._update_top_checkpoints([legacy], current, 1) == [legacy]
    for previous in [legacy, current]:
        try:
            cp._update_top_checkpoints([previous], other, 1)
        except ValueError as exc:
            assert "--best-checkpoint" in str(exc)
        else:
            raise AssertionError("incompatible ranking accepted")

with tempfile.TemporaryDirectory() as directory:
    base = str(Path(directory) / "best")
    source = cp._candidate_checkpoint_path(base, 1)
    train.RLAgent(hidden=4).save(source)
    entry = dict(py, game=1, path=source, checkpointSha256=cp._checkpoint_digest(source + ".npz"))
    cp._commit_checkpoint_ranking(base, [entry])
    before = {p: p.read_bytes() for p in Path(directory).iterdir()}
    argv = ["train", "--hidden", "4", "--games", "1", "--eval-every", "1",
            "--js-eval-games", "100", "--js-eval-opponents", "strong",
            "--best-checkpoint", base, "--load-checkpoint", base]
    errors = io.StringIO()
    with patch.object(sys, "argv", argv), contextlib.redirect_stderr(errors):
        try:
            train.main()
        except SystemExit as exc:
            assert exc.code == 2 and "採点条件" in errors.getvalue()
        else:
            raise AssertionError("resume should have stopped")
    assert {p: p.read_bytes() for p in Path(directory).iterdir()} == before
`);
});
