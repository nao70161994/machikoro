const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { runTest } = require('../../helpers/test-utils');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: games 0 のcurriculum-only runもcheckpointを保存する', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-curriculum-only-'));
    const modelPath = path.join(tmpDir, 'model');
    try {
        const result = spawnSync('python3', [
            '-m', 'scripts.rl.train', '--games', '0', '--eval-every', '0',
            '--initial-eval-games', '0', '--final-eval-random-games', '0',
            '--final-eval-heuristic-games', '0', '--final-eval-pool-games', '0',
            '--js-eval-games', '0', '--hidden', '8',
            '--pending-curriculum-samples', '4', '--model-path', modelPath,
            '--run-label', 'test-curriculum-only',
        ], { encoding: 'utf8' });
        assert.strictEqual(result.status, 0, result.stderr || result.stdout);
        assert.ok(fs.existsSync(`${modelPath}.npz`));
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: 模倣学習 step は教師行動で通常 policy を更新する', () => {
    const output = runPython(`
import json
from scripts.rl.agent import RLAgent
from scripts.rl.encode import encode_state, action_mask
from scripts.rl.game_env import MachikoroEnv, PHASE_BUILD, ACT_BUY_LM_BASE
from scripts.rl.train import _train_imitation_step
agent = RLAgent(hidden=16, lr=0.001)
env = MachikoroEnv()
env.phase = PHASE_BUILD
env.players[env.current].coins = 4
state = encode_state(env)
mask = action_mask(env)
result = _train_imitation_step(agent, state, mask, ACT_BUY_LM_BASE)
print(json.dumps(result))
`);
    const result = JSON.parse(output);
    assert.strictEqual(result.trained, true);
    assert.ok(result.loss > 0);
});

runTest('rl train: 模倣学習はBusiness交換見送りgateを更新する', () => {
    const output = runPython(`
import json
from scripts.rl.agent import RLAgent
from scripts.rl.encode import encode_state, action_mask
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_PASS
from scripts.rl.train import _train_imitation_step
agent = RLAgent(hidden=16, lr=0.001)
env = MachikoroEnv()
env.phase = PHASE_PENDING
env.pending_biz = 1
env._append_pending("pendingBusiness")
env.players[0].cards["食品倉庫"] = 1
env.players[1].cards["麦畑"] = 1
state = encode_state(env)
mask = action_mask(env)
before = float(agent.net.policy_head.b[ACT_PASS])
result = _train_imitation_step(agent, state, mask, ACT_PASS)
after = float(agent.net.policy_head.b[ACT_PASS])
print(json.dumps({"result": result, "changed": after != before}))
`);
    const result = JSON.parse(output);
    assert.strictEqual(result.result.trained, true);
    assert.ok(result.result.loss > 0);
    assert.strictEqual(result.changed, true);
});

runTest('rl train: 模倣事前学習は教師行動サンプルを収集できる', () => {
    const output = runPython(`
import json
import random
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.train import run_imitation_pretraining
random.seed(1)
np.random.seed(1)
agent = RLAgent(hidden=16, lr=0.001)
stats = run_imitation_pretraining(agent, games=1, opponents=["weak"], max_steps=5)
print(json.dumps(stats))
`);
    const stats = JSON.parse(output);
    assert.ok(stats.examples > 0);
    assert.ok(stats.trained >= 0);
    assert.strictEqual(stats.opponents, 'weak');
});

runTest('rl train: 模倣事前学習は指定間隔と完了時に進捗を通知する', () => {
    const output = runPython(`
import json
import random
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.train import run_imitation_pretraining
random.seed(1)
np.random.seed(1)
agent = RLAgent(hidden=16, lr=0.001)
progress = []
run_imitation_pretraining(
    agent,
    games=3,
    opponents=["weak"],
    max_steps=1,
    progress_every=2,
    progress_callback=lambda completed, total: progress.append([completed, total]),
)
print(json.dumps(progress))
`);
    assert.deepStrictEqual(JSON.parse(output), [[2, 3], [3, 3]]);
});

runTest('rl train: pending curriculum は多人数targetとBusiness各headを更新する', () => {
    const output = runPython(`
import json
import random
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM_4P
from scripts.rl.train import run_pending_curriculum

random.seed(4)
np.random.seed(4)
agent = RLAgent(hidden=16, lr=0.001, state_dim=STATE_DIM_4P, target_slots=3)
before = {
    "tv": agent.net.tv_target_head.W.copy(),
    "bc": agent.net.bc_target_head.W.copy(),
    "mover": agent.net.mover_target_head.W.copy(),
    "policy": agent.net.policy_head.W.copy(),
    "give": agent.net.bc_give_head.W.copy(),
    "take": agent.net.bc_take_head.W.copy(),
}
stats = run_pending_curriculum(agent, 16, (3, 10))
changed = {
    "tv": bool(np.any(before["tv"] != agent.net.tv_target_head.W)),
    "bc": bool(np.any(before["bc"] != agent.net.bc_target_head.W)),
    "mover": bool(np.any(before["mover"] != agent.net.mover_target_head.W)),
    "policy": bool(np.any(before["policy"] != agent.net.policy_head.W)),
    "give": bool(np.any(before["give"] != agent.net.bc_give_head.W)),
    "take": bool(np.any(before["take"] != agent.net.bc_take_head.W)),
}
print(json.dumps({"stats": stats, "changed": changed}))
`);
    const result = JSON.parse(output);
    assert.strictEqual(result.stats.samples, 16);
    assert.strictEqual(result.stats.targetTrained, 16);
    assert.strictEqual(result.stats.actionTrained, 12);
    assert.deepStrictEqual(result.stats.kinds, {
        tv: 4,
        businessExchange: 4,
        businessSkip: 4,
        mover: 4,
    });
    assert.ok(result.stats.targetAccuracy >= 0 && result.stats.targetAccuracy <= 1);
    assert.ok(result.stats.targetLoss > 0);
    assert.ok(result.stats.actionLoss > 0);
    assert.deepStrictEqual(result.changed, {
        tv: true,
        bc: true,
        mover: true,
        policy: true,
        give: true,
        take: true,
    });
});

runTest('rl train: Business curriculum は高価値取得と不利交換見送りの盤面を分離する', () => {
    const output = runPython(`
import json
import random
from scripts.rl.game_env import ACT_PASS
from scripts.rl.train import _configure_pending_curriculum_env

random.seed(8)
mover, _, _, _ = _configure_pending_curriculum_env(11, 4)
player = mover.players[mover.current]
assert player.cards["食品倉庫"] == player.dormant["食品倉庫"] == 1
assert player.card_order_dormant == [name == "食品倉庫" for name in player.card_order]
exchange, exchange_kind, exchange_target, exchange_action = _configure_pending_curriculum_env(1, 4)
skip, skip_kind, skip_target, skip_action = _configure_pending_curriculum_env(2, 4)
def owned(player):
    return sorted(name for name, count in player.cards.items() for _ in range(count))
print(json.dumps({
    "exchangeKind": exchange_kind,
    "exchangeSelf": owned(exchange.players[exchange.current]),
    "exchangeTarget": owned(exchange.players[exchange_target]),
    "exchangeAction": exchange_action,
    "skipKind": skip_kind,
    "skipSelf": owned(skip.players[skip.current]),
    "skipOpponents": [owned(player) for index, player in enumerate(skip.players) if index != skip.current],
    "skipAction": skip_action,
    "passAction": ACT_PASS,
}))
`);
    const result = JSON.parse(output);
    assert.strictEqual(result.exchangeKind, 'businessExchange');
    assert.deepStrictEqual(result.exchangeSelf, ['パン屋', '食品倉庫', '麦畑']);
    assert.ok(result.exchangeTarget.includes('鉱山'));
    assert.ok(result.exchangeTarget.includes('改装屋'));
    assert.notStrictEqual(result.exchangeAction, result.passAction);
    assert.strictEqual(result.skipKind, 'businessSkip');
    assert.deepStrictEqual(result.skipSelf, ['ピザ屋', '食品倉庫']);
    assert.deepStrictEqual(result.skipOpponents, [['麦畑'], ['麦畑'], ['麦畑']]);
    assert.strictEqual(result.skipAction, result.passAction);
});

runTest('rl train: 2人pending curriculum はtarget headなしでBusiness交換と見送りを学習する', () => {
    const output = runPython(`
import json
import random
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM
from scripts.rl.train import run_pending_curriculum

random.seed(5)
np.random.seed(5)
agent = RLAgent(hidden=16, lr=0.000001, state_dim=STATE_DIM, target_slots=0)
agent.net.bc_skip_gate_version = 0
stats = run_pending_curriculum(agent, 8, (2, 2), head_learning_rate=0.001)
print(json.dumps({
    "stats": stats,
    "rates": [agent.net.policy_head.lr, agent.net.bc_give_head.lr, agent.net.bc_take_head.lr],
    "gateVersion": agent.net.bc_skip_gate_version,
}))
`);
    const result = JSON.parse(output);
    const stats = result.stats;
    assert.strictEqual(stats.targetTrained, 0);
    assert.strictEqual(stats.actionTrained, 8);
    assert.deepStrictEqual(stats.kinds, {
        businessExchange: 4,
        businessSkip: 4,
    });
    assert.strictEqual(result.gateVersion, 1);
    assert.deepStrictEqual(result.rates, [0.000001, 0.000001, 0.000001]);
});

runTest('rl train: 2人の交換教材は両席で交換・見送りを扱い、渡す2種と受け取る3種を組み合わせる', () => {
    runPython(`
from itertools import product
from unittest.mock import patch
from scripts.rl import train
from scripts.rl.cards import CARD_NAMES, NUM_CARDS
from scripts.rl.game_env import ACT_BC_BASE, ACT_PASS

seats = {"businessExchange": set(), "businessSkip": set()}
pairs = set()
configure = train._configure_pending_curriculum_env
def record(index, count):
    env, kind, target, action = configure(index, count)
    seats[kind].add(env.current)
    assert env.current != target and action in env.valid_actions()
    if kind == "businessExchange":
        give, take = divmod(action - ACT_BC_BASE, NUM_CARDS)
        pairs.add((CARD_NAMES[give], CARD_NAMES[take]))
    else:
        assert action == ACT_PASS
    return env, kind, target, action

with patch.object(train, "_configure_pending_curriculum_env", record):
    stats = train.run_pending_curriculum(train.RLAgent(hidden=4), 12, (2, 2))
assert stats["actionTrained"] == 12
assert all(values == {0, 1} for values in seats.values())
assert pairs == set(product(("パン屋", "麦畑"), ("鉱山", "サンマ漁船", "マグロ漁船")))
`);
});
