const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { runTest } = require('../../helpers/test-utils');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: masked probs は有効手だけで合計1に正規化される', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.target_selection import masked_probabilities
logits = np.log(np.array([0.1, 0.2, 0.7], dtype=np.float32))
mask = np.array([1, 0, 1], dtype=np.float32)
result = masked_probabilities(logits, mask)
print(result.tolist())
print(float(result.sum()))
`);
    const lines = output.split('\n');
    const values = JSON.parse(lines[0]);
    const total = Number(lines[1]);
    assert.strictEqual(values[1], 0);
    assert.ok(Math.abs(total - 1) < 1e-12);
});

runTest('rl train: self 両側学習は両席の行動をバッファに積む', () => {
    const output = runPython(`
import random
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.train import play_training_game

random.seed(3)
np.random.seed(3)
agent = RLAgent(hidden=8, lr=0.0001)
info = play_training_game(
    agent,
    epsilon=0.0,
    opponent={"kind": "self", "agent": agent},
    max_steps=12,
    self_learn_both_sides=True,
)
print(info.get("self_both_sides"))
print(info.get("recorded_steps"))
print(len(agent.rewards))
print(len(agent.states) == len(agent.actions) == len(agent.masks) == len(agent.values) == len(agent.rewards))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'True');
    assert.strictEqual(lines[1], lines[2]);
    assert.strictEqual(lines[3], 'True');
    assert.ok(Number(lines[2]) > 0);
});

runTest('rl train: 敗戦episode再学習は終端境界を保ち勝者・引き分けを複製しない', () => {
    const output = runPython(`
import json
from types import SimpleNamespace
from scripts.rl.train import _replay_losing_episode

def agent():
    return SimpleNamespace(
        states=[], actions=[], masks=[], values=[], rewards=[], next_values=[], dones=[],
        target_kinds=[], target_slots=[], target_masks=[], exchanges=[], log_probs=[], net=SimpleNamespace(target_slots=0),
    )

episode = {
    "states": ["s0", "s1"], "actions": [1, 2], "masks": [[1], [1]],
    "values": [0.2, 0.1], "rewards": [0.0, -1.0],
    "target_kinds": [None, None], "target_slots": [None, None],
    "target_masks": [[], []], "exchanges": [None, 9], "log_probs": [-0.5, -1.0],
}
loser = agent()
replayed = _replay_losing_episode(loser, [(0, episode)], winner=1, probability=0.25, random_value=0.1)
assert loser.exchanges == [None, 9] and loser.log_probs == [-0.5, -1.0]
winner = agent()
winner_result = _replay_losing_episode(winner, [(1, episode)], winner=1, probability=1.0, random_value=0.0)
draw = agent()
draw_result = _replay_losing_episode(draw, [(0, episode)], winner=None, probability=1.0, random_value=0.0)
skipped = agent()
skip_result = _replay_losing_episode(skipped, [(0, episode)], winner=1, probability=0.25, random_value=0.3)
multiplayer = agent()
multi_result = _replay_losing_episode(
    multiplayer, [(0, episode), (1, episode), (2, episode)],
    winner=1, probability=1.0, random_value=0.0,
)
print(json.dumps({
    "replayed": replayed, "dones": loser.dones, "nextValues": loser.next_values,
    "winner": winner_result, "draw": draw_result, "skipped": skip_result,
    "multi": multi_result, "multiSteps": len(multiplayer.states),
}))
`);
    assert.deepStrictEqual(JSON.parse(output), {
        replayed: { episodes: 1, steps: 2 },
        dones: [false, true],
        nextValues: [0.1, 0],
        winner: { episodes: 0, steps: 0 },
        draw: { episodes: 0, steps: 0 },
        skipped: { episodes: 0, steps: 0 },
        multi: { episodes: 1, steps: 2 },
        multiSteps: 2,
    });
});

runTest('rl train: 10人学習環境は多人数状態次元で脅威度上位3相手へ射影する', () => {
    const output = runPython(`
import json
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.encode import encode_state_v2, state_dim_for_player_count, PLAYER_FEATURE_DIM_V2

env = MachikoroEnv(player_count=10)
env.current = 0
for index, player in enumerate(env.players):
    player.coins = index
env.players[9].landmarks["空港"] = True
state_dim = state_dim_for_player_count(10)
vec = encode_state_v2(env)
base = PLAYER_FEATURE_DIM_V2
coins = [
    round(float(vec[base + 0]) * 50),
    round(float(vec[base * 2 + 0]) * 50),
    round(float(vec[base * 3 + 0]) * 50),
]
print(env.player_count)
print(len(env.players))
print(state_dim)
print(len(vec))
print(json.dumps(coins))
print(round(float(vec[-1]), 6))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '10');
    assert.strictEqual(lines[1], '10');
    assert.strictEqual(Number(lines[2]), Number(lines[3]));
    assert.ok(Number(lines[2]) > 145);
    assert.deepStrictEqual(JSON.parse(lines[4]), [9, 8, 7]);
    assert.strictEqual(lines[5], '1.0');
});

runTest('rl train: 4人自己対戦は4人用状態次元で全席を学習対象にできる', () => {
    const output = runPython(`
import random
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.encode import state_dim_for_player_count
from scripts.rl.train import play_training_game

random.seed(4)
np.random.seed(4)
state_dim = state_dim_for_player_count(4)
agent = RLAgent(hidden=8, lr=0.0001, state_dim=state_dim)
info = play_training_game(
    agent,
    epsilon=0.0,
    opponent={"kind": "self", "agent": agent},
    max_steps=16,
    self_learn_both_sides=True,
    player_count=4,
)
print(state_dim)
print(info.get("self_both_sides"))
print(info.get("recorded_steps"))
print(len(agent.states[0]) if agent.states else 0)
`);
    const lines = output.split('\n');
    assert.ok(Number(lines[0]) > 145);
    assert.strictEqual(lines[1], 'True');
    assert.strictEqual(lines[2], '16');
    assert.strictEqual(Number(lines[3]), Number(lines[0]));
});

runTest('rl train: 4人用 RLAgent は target slots を保持できる', () => {
    const output = runPython(`
from scripts.rl.agent import RLAgent
agent = RLAgent(hidden=8, lr=0.0001, state_dim=353, target_slots=3)
print(agent.net.target_slots)
print(agent.net.tv_target_head is not None)
print(agent.net.bc_target_head is not None)
print(agent.net.mover_target_head is not None)
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '3');
    assert.strictEqual(lines[1], 'True');
    assert.strictEqual(lines[2], 'True');
    assert.strictEqual(lines[3], 'True');
});

runTest('rl train: 多人数用RLAgent公開APIは2人環境も353次元でencodeする', () => {
    const output = runPython(`
import random
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM_4P
from scripts.rl.game_env import MachikoroEnv

random.seed(11)
np.random.seed(11)
agent = RLAgent(hidden=8, lr=0.0001, state_dim=STATE_DIM_4P, target_slots=3)
env = MachikoroEnv(player_count=2)
action = agent.select_action(env)
agent.store_transition(0.0, env, False)
print(len(agent.states[0]))
print(len(agent.next_values))
print(isinstance(action, int))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '353');
    assert.strictEqual(lines[1], '1');
    assert.strictEqual(lines[2], 'True');
});

runTest('rl train: RLAgent公開APIはstate schema不一致を説明付きで拒否する', () => {
    const output = runPython(`
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM
from scripts.rl.game_env import MachikoroEnv

cases = [
    (RLAgent(hidden=8, lr=0.0001, state_dim=STATE_DIM), MachikoroEnv(player_count=3)),
    (RLAgent(hidden=8, lr=0.0001, state_dim=999), MachikoroEnv(player_count=2)),
]
for agent, env in cases:
    try:
        agent.select_action(env)
    except ValueError as error:
        print(str(error))
`);
    const lines = output.split('\n');
    assert.ok(lines[0].includes('cannot encode 3 players'));
    assert.strictEqual(lines[1], 'unsupported RLAgent state_dim: 999');
});

runTest('rl train: 行動前に手数上限となった席を学習勝率の勝ちに含めない', () => {
    runPython(`
from unittest.mock import patch
from scripts.rl import train
with patch.object(train.random, "randrange", return_value=1):
    info = train.play_training_game(None, max_steps=1)
assert not train._is_training_win(info)
assert not train._is_training_win({"winner": None, "agent_player": 0})
assert not train._is_training_win({"winner": 1, "agent_player": 0})
assert train._is_training_win({"winner": 0, "agent_player": 0})
`);
});

runTest('rl train: Business見送りは合法で新旧checkpoint互換を保つ', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-bc-skip-gate-'));
    const base = path.join(tmpDir, 'model');
    const legacy = path.join(tmpDir, 'legacy');
    const exported = path.join(tmpDir, 'model.browser.json');
    try {
        const output = runPython(`
import json
import numpy as np
from scripts.rl.cards import CARD_INDEX, NUM_CARDS
from scripts.rl.encode import action_mask
from scripts.rl.export_model import export_checkpoint
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_BC_BASE, ACT_PASS, NUM_ACTIONS
from scripts.rl.network import PolicyValueNet
from scripts.rl.train import _greedy_action

env = MachikoroEnv(player_count=2)
env.current = 0
env.phase = PHASE_PENDING
env.pending_biz = 1
env._append_pending("pendingBusiness")
env.players[0].cards["パン屋"] = 1
env.players[1].cards["寿司屋"] = 1
mask = action_mask(env)
exchange = ACT_BC_BASE + CARD_INDEX["パン屋"] * NUM_CARDS + CARD_INDEX["寿司屋"]
assert mask[ACT_PASS] == 1 and mask[exchange] == 1
before = (env.players[0].cards["パン屋"], env.players[1].cards["寿司屋"])
env.step(ACT_PASS)
assert before == (env.players[0].cards["パン屋"], env.players[1].cards["寿司屋"])
assert env.pending_biz == 0

net = PolicyValueNet(145, NUM_ACTIONS, hidden=8, lr=0.0001)
net.policy_head.W[:] = 0
net.policy_head.b[:] = 0
net.bc_give_head.W[:] = 0
net.bc_take_head.W[:] = 0
net.bc_give_head.b[CARD_INDEX["パン屋"]] = 10
net.bc_take_head.b[CARD_INDEX["寿司屋"]] = 10
net.policy_head.b[ACT_PASS] = 20
state = np.zeros(145, dtype=np.float32)
assert _greedy_action(net, state, mask) == ACT_PASS
net.bc_skip_gate_version = 0
assert _greedy_action(net, state, mask) == exchange
net.bc_skip_gate_version = 1
net.save(r"${base}")
bundle = export_checkpoint(r"${base}.npz", r"${exported}")

data = dict(np.load(r"${base}.npz"))
del data["bc_skip_gate_version"]
np.savez(r"${legacy}.npz", **data)
loaded = PolicyValueNet(145, NUM_ACTIONS, hidden=8, lr=0.0001)
loaded.load(r"${legacy}")
legacy_bundle = export_checkpoint(r"${legacy}.npz", r"${exported}.legacy")
print(json.dumps([bundle["businessSkipGateVersion"], loaded.bc_skip_gate_version, legacy_bundle["businessSkipGateVersion"]]))
`);
        assert.deepStrictEqual(JSON.parse(output), [1, 0, 0]);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

runTest('rl train: Business見送りgateは全action softmaxのunderflowに影響されない', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.cards import NUM_CARDS
from scripts.rl.game_env import ACT_BC_BASE, ACT_PASS, NUM_ACTIONS
from scripts.rl.train import _select_action

exchange = ACT_BC_BASE
mask = np.zeros(NUM_ACTIONS, dtype=np.float32)
mask[ACT_PASS] = 1.0
mask[exchange] = 1.0

class ExtremeGateNet:
    bc_skip_gate_version = 1

    def forward_bc_gate_details(self, state):
        policy = np.zeros(NUM_ACTIONS, dtype=np.float32)
        give = np.zeros(NUM_CARDS, dtype=np.float32)
        take = np.zeros(NUM_CARDS, dtype=np.float32)
        give[0] = 1.0
        take[0] = 1.0
        logits = np.full(NUM_ACTIONS, -1000.0, dtype=np.float32)
        logits[ACT_PASS] = -100.0
        logits[exchange] = 100.0
        logits[1] = 1000.0
        return policy, give, take, 0.0, logits, np.zeros(NUM_CARDS), np.zeros(NUM_CARDS)

np.random.seed(9)
actions = [_select_action(ExtremeGateNet(), np.zeros(145), mask, 0.0)[0] for _ in range(20)]
print(all(action == exchange for action in actions))
`);
    assert.strictEqual(output, 'True');
});

runTest('rl train: target oversampling は4人target遷移だけを増やす', () => {
    const output = runPython(`
import numpy as np
import random
from scripts.rl.agent import RLAgent
from scripts.rl.train import _oversample_target_transitions

random.seed(4)
agent = RLAgent(hidden=8, lr=0.001, state_dim=353, target_slots=3)
state = np.zeros(353, dtype=np.float32)
mask = np.zeros(1580, dtype=np.float32)
mask[0] = 1.0
for index in range(10):
    agent.states.append(state.copy())
    agent.actions.append(0)
    agent.masks.append(mask.copy())
    agent.target_kinds.append("tv" if index == 0 else None)
    agent.target_slots.append(1 if index == 0 else None)
    agent.target_masks.append(np.array([1.0, 1.0, 1.0], dtype=np.float32))
    agent.values.append(0.0)
    agent.rewards.append(0.0)
    agent.next_values.append(0.0)
    agent.dones.append(index == 9)
added = _oversample_target_transitions(agent, 0.25)
target_count = sum(1 for kind in agent.target_kinds if kind == "tv")
print(added)
print(len(agent.rewards))
effective_total = len(agent.rewards) - target_count + target_count * agent.target_loss_weight
print((target_count * agent.target_loss_weight) / effective_total >= 0.25)
print(agent.dones == [False] * 9 + [True])
stats = agent.train()
print(stats["target_loss_weight"] > 1)
print(agent.target_loss_weight == 1)
`);
    const lines = output.split('\n');
    assert.ok(Number(lines[0]) > 0);
    assert.strictEqual(Number(lines[1]), 10);
    assert.strictEqual(lines[2], 'True');
    assert.strictEqual(lines[3], 'True');
    assert.strictEqual(lines[4], 'True');
    assert.strictEqual(lines[5], 'True');
});

runTest('rl train: target oversampling は2人互換モデルではno-op', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.train import _oversample_target_transitions

agent = RLAgent(hidden=8, lr=0.001, state_dim=145, target_slots=0)
state = np.zeros(145, dtype=np.float32)
mask = np.zeros(1580, dtype=np.float32)
mask[0] = 1.0
agent.states.append(state.copy())
agent.actions.append(0)
agent.masks.append(mask.copy())
agent.target_kinds.append("tv")
agent.target_slots.append(0)
agent.target_masks.append(np.zeros(0, dtype=np.float32))
agent.values.append(0.0)
agent.rewards.append(0.0)
agent.next_values.append(0.0)
agent.dones.append(True)
print(_oversample_target_transitions(agent, 0.5))
print(len(agent.rewards))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '0');
    assert.strictEqual(lines[1], '1');
});

runTest('rl train: rare pending oversampling は2人BC交換・見送り遷移を重み付けする', () => {
    const output = runPython(`
import numpy as np
import random
from scripts.rl.agent import RLAgent
from scripts.rl.cards import NUM_CARDS
from scripts.rl.game_env import ACT_BC_BASE, ACT_PASS
from scripts.rl.train import _oversample_rare_pending_transitions

random.seed(5)
agent = RLAgent(hidden=8, lr=0.001, state_dim=145, target_slots=0)
state = np.zeros(145, dtype=np.float32)
for index in range(10):
    mask = np.zeros(1580, dtype=np.float32)
    action = ACT_PASS if index == 0 else 0
    mask[action] = 1.0
    if index == 0:
        mask[ACT_BC_BASE + NUM_CARDS] = 1.0
        mask[ACT_BC_BASE + NUM_CARDS + 1] = 1.0
    agent.states.append(state.copy())
    agent.actions.append(action)
    agent.masks.append(mask)
    agent.target_kinds.append(None)
    agent.target_slots.append(None)
    agent.target_masks.append(np.zeros(0, dtype=np.float32))
    agent.values.append(0.0)
    agent.rewards.append(0.0)
    agent.next_values.append(0.0)
    agent.dones.append(index == 9)
added = _oversample_rare_pending_transitions(agent, 0.25)
bc_count = sum(1 for mask in agent.masks if mask[ACT_BC_BASE:ACT_BC_BASE + NUM_CARDS * NUM_CARDS].any())
print(added)
print(len(agent.rewards))
effective_total = len(agent.rewards) - bc_count + bc_count * agent.rare_pending_loss_weight
print((bc_count * agent.rare_pending_loss_weight) / effective_total >= 0.25)
print(agent.dones == [False] * 9 + [True])
stats = agent.train()
print(stats["rare_pending_loss_weight"] > 1)
print(agent.rare_pending_loss_weight == 1)
`);
    const lines = output.split('\n');
    assert.ok(Number(lines[0]) > 0);
    assert.strictEqual(Number(lines[1]), 10);
    assert.strictEqual(lines[2], 'True');
    assert.strictEqual(lines[3], 'True');
    assert.strictEqual(lines[4], 'True');
    assert.strictEqual(lines[5], 'True');
});

runTest('rl train: rare pending oversampling はtargetだけの遷移をBusiness件数へ混ぜない', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.game_env import ACT_TV_TARGET
from scripts.rl.train import _has_rare_pending_transition

agent = RLAgent(hidden=8, lr=0.001, state_dim=353, target_slots=3)
agent.actions.append(ACT_TV_TARGET)
mask = np.zeros(1580, dtype=np.float32)
mask[ACT_TV_TARGET] = 1.0
agent.masks.append(mask)
agent.rewards.append(0.0)
agent.target_kinds.append("tv")
agent.target_slots.append(0)
agent.target_masks.append(np.ones(3, dtype=np.float32))
print(_has_rare_pending_transition(agent, 0))
`);
    assert.strictEqual(output, 'False');
});

runTest('rl train: target head専用学習率は共有方策と分離して3 headだけへ適用する', () => {
    const output = runPython(`
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM, STATE_DIM_4P
from scripts.rl.train import _set_target_head_learning_rate

multi = RLAgent(hidden=8, lr=0.000001, state_dim=STATE_DIM_4P, target_slots=3)
print(_set_target_head_learning_rate(multi, 0.001))
print(multi.net.policy_head.lr)
print(multi.net.tv_target_head.lr)
print(multi.net.bc_target_head.lr)
print(multi.net.mover_target_head.lr)
two = RLAgent(hidden=8, lr=0.000001, state_dim=STATE_DIM, target_slots=0)
print(_set_target_head_learning_rate(two, 0.001))
`);
    assert.deepStrictEqual(output.split('\n'), [
        '3', '1e-06', '0.001', '0.001', '0.001', '0',
    ]);
});

runTest('rl train: masked probs は非合法手が高得点でも同点の有効手に一様分布を返す', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.target_selection import masked_probabilities
logits = np.array([1000.0, 0.0, 1000.0, 0.0], dtype=np.float32)
mask = np.array([0, 1, 0, 1], dtype=np.float32)
result = masked_probabilities(logits, mask)
print(result.tolist())
print(float(result.sum()))
`);
    const lines = output.split('\n');
    const values = JSON.parse(lines[0]);
    const total = Number(lines[1]);
    assert.deepStrictEqual(values, [0, 0.5, 0, 0.5]);
    assert.ok(Math.abs(total - 1) < 1e-12);
});

runTest('rl encode: schema helper は既存 state dim と draft action schema を公開する', () => {
    const code = [
        'from scripts.rl.encode import STATE_DIM, STATE_DIM_4P, state_schema_for_dim',
        'from scripts.rl.encode import STATE_SCHEMA_2P_V1, STATE_SCHEMA_MP_V1, STATE_SCHEMA_CUSTOM',
        'from scripts.rl.encode import ACTION_SCHEMA_FLAT_V1, ACTION_SCHEMA_FACTORED_BUSINESS_TARGET_V2_DRAFT',
        'assert state_schema_for_dim(STATE_DIM) == STATE_SCHEMA_2P_V1',
        'assert state_schema_for_dim(STATE_DIM_4P) == STATE_SCHEMA_MP_V1',
        'assert state_schema_for_dim(999) == STATE_SCHEMA_CUSTOM',
        'assert ACTION_SCHEMA_FLAT_V1 == "action-flat-v1"',
        'assert ACTION_SCHEMA_FACTORED_BUSINESS_TARGET_V2_DRAFT.endswith("v2-draft")',
    ].join('\n');
    const result = spawnSync('python3', ['-c', code], { encoding: 'utf8' });
    assert.strictEqual(result.status, 0, result.stderr || result.stdout);
});

runTest('rl train: 学習・教材とトレースはエージェントと同じ入力次元を検査する', () => {
    runPython(`
import numpy as np
from scripts.rl import curriculum, export_match_trace, train
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM, STATE_DIM_4P
from scripts.rl.game_env import MachikoroEnv

encoders = [stage._encode_for_agent for stage in (train, curriculum, export_match_trace)]
for dim, count in [(STATE_DIM, 2), (STATE_DIM_4P, 2), (STATE_DIM_4P, 4), (STATE_DIM_4P, 10)]:
    agent = RLAgent(hidden=8, state_dim=dim)
    env = MachikoroEnv(player_count=count)
    expected = agent._encode_env(env)
    assert expected.shape == (dim,)
    for encode in encoders:
        np.testing.assert_array_equal(encode(env, agent), expected)
for dim, count in [(STATE_DIM, 3), (999, 2)]:
    agent = RLAgent(hidden=8, state_dim=dim)
    env = MachikoroEnv(player_count=count)
    errors = []
    for encode in [lambda env, a: a._encode_env(env)] + encoders:
        try:
            encode(env, agent)
        except ValueError as error:
            errors.append(str(error))
        else:
            raise AssertionError((dim, count))
    assert len(set(errors)) == 1 and str(dim) in errors[0]
`);
});
