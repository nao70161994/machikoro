'use strict';

const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const { runPython } = require('./helpers/rl-python');

runTest('rl train: 4人戦の target opponent は脅威度最大の相手を選ぶ', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv

env = MachikoroEnv(player_count=4)
env.current = 0
env.players[1].coins = 12
env.players[1].cards["麦畑"] += 1
env.players[2].coins = 1
env.players[2].cards["鉱山"] += 2
env.players[2].landmarks["駅"] = True
env.players[2].landmarks["空港"] = True
env.players[3].coins = 15
env.players[3].cards["パン屋"] += 1
print(env._target_opponent_index())
`);
    assert.strictEqual(output, '2');
});

runTest('rl train: 4人戦 state encoding の相手枠は脅威度順で並ぶ', () => {
    const output = runPython(`
import json
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.encode import encode_state_v2, PLAYER_FEATURE_DIM_V2

env = MachikoroEnv(player_count=4)
env.current = 0
env.players[1].coins = 12
env.players[1].cards["麦畑"] += 1
env.players[2].coins = 1
env.players[2].cards["鉱山"] += 2
env.players[2].landmarks["駅"] = True
env.players[2].landmarks["空港"] = True
env.players[3].coins = 15
env.players[3].cards["パン屋"] += 1

vec = encode_state_v2(env)
base = PLAYER_FEATURE_DIM_V2
coins = [
    round(float(vec[base + 0]) * 50),
    round(float(vec[base * 2 + 0]) * 50),
    round(float(vec[base * 3 + 0]) * 50),
]
print(json.dumps(coins, ensure_ascii=False))
`);
    assert.deepStrictEqual(JSON.parse(output), [1, 15, 12]);
});

runTest('rl train: target head kind は pending queue 先頭fieldを使う', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING
from scripts.rl.train import _pending_target_kind

env = MachikoroEnv(player_count=4)
env.phase = PHASE_PENDING
env.pending_tv = 1
env.pending_biz = 1
env.pending_mover = 1
env.pending_action_queue = ["pendingBusiness", "pendingTV", "pendingMover"]
print(env._pending_target_kind())
print(_pending_target_kind(env))
env.pending_biz = 0
print(env._pending_target_kind())
print(_pending_target_kind(env))
`);
    const lines = output.split('\n');
    assert.deepStrictEqual(lines, ['business', 'bc', 'tv', 'tv']);
});

runTest('rl train: pending target choice は TV target head で相手を切り替えられる', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.network import PolicyValueNet
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING
from scripts.rl.train import _apply_pending_target_choice, _encode_for_agent

env = MachikoroEnv(player_count=4)
env.current = 0
env.phase = PHASE_PENDING
env.pending_tv = 1
env.players[1].coins = 20
env.players[2].coins = 9
env.players[2].landmarks["駅"] = True
env.players[2].landmarks["港"] = True
env.players[3].coins = 1

agent = RLAgent(hidden=8, lr=0.0001, state_dim=353)
agent.net = PolicyValueNet(state_dim=353, num_actions=1580, hidden=8, lr=0.0001, target_slots=3)
agent.net.tv_target_head.W[:] = 0
agent.net.tv_target_head.b[:] = np.array([-2.0, 5.0, -3.0], dtype=np.float32)

state = _encode_for_agent(env, agent)
_apply_pending_target_choice(env, agent.net, state, epsilon=0.0, greedy=True)
print(env._target_opponent_slots())
print(env.pending_target_index)
`);
    const lines = output.split('\n');
    assert.deepStrictEqual(JSON.parse(lines[0]), [2, 1, 3]);
    assert.strictEqual(lines[1], '1');
});

runTest('rl train: target slots は脅威度同点時に席順を維持する', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv

env = MachikoroEnv(player_count=5)
env.current = 0
for player in env.players:
    player.coins = 0
print(env._target_opponent_slots())

env.players[3].coins = 5
print(env._target_opponent_slots())
`);
    const lines = output.split('\n');
    assert.deepStrictEqual(JSON.parse(lines[0]), [1, 2, 3, 4]);
    assert.deepStrictEqual(JSON.parse(lines[1]), [3, 1, 2, 4]);
});

runTest('rl train: pending business mask はtarget head選択後に選択相手へ絞る', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.network import PolicyValueNet
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_BC_BASE
from scripts.rl.cards import CARD_INDEX, NUM_CARDS
from scripts.rl.encode import action_mask
from scripts.rl.train import _apply_pending_target_choice, _encode_for_agent

env = MachikoroEnv(player_count=4)
env.current = 0
env.phase = PHASE_PENDING
env.pending_biz = 1
env.players[0].cards["麦畑"] += 1
env.players[1].coins = 20
env.players[1].cards["鉱山"] += 1
env.players[2].coins = 12
env.players[2].landmarks["駅"] = True
env.players[2].cards["パン屋"] += 1
env.players[3].coins = 1

agent = RLAgent(hidden=8, lr=0.0001, state_dim=353)
agent.net = PolicyValueNet(state_dim=353, num_actions=1580, hidden=8, lr=0.0001, target_slots=3)
agent.net.bc_target_head.W[:] = 0
agent.net.bc_target_head.b[:] = np.array([-3.0, 4.0, -2.0], dtype=np.float32)

state = _encode_for_agent(env, agent)
_apply_pending_target_choice(env, agent.net, state, epsilon=0.0, greedy=True)
mask = action_mask(env)
give_idx = CARD_INDEX["麦畑"]
take_bread = ACT_BC_BASE + give_idx * NUM_CARDS + CARD_INDEX["パン屋"]
take_mine = ACT_BC_BASE + give_idx * NUM_CARDS + CARD_INDEX["鉱山"]
print(env._target_opponent_slots())
print(env.pending_target_index)
print(int(mask[take_bread]))
print(int(mask[take_mine]))
`);
    const lines = output.split('\n');
    assert.deepStrictEqual(JSON.parse(lines[0]), [1, 2, 3]);
    assert.strictEqual(lines[1], '2');
    assert.strictEqual(lines[2], '1');
    assert.strictEqual(lines[3], '0');
});

runTest('rl train: テレビ局は明示された0コインの相手を維持し、未指定・無効時だけ残高のある相手を優先する', () => {
    runPython(`
from scripts.rl.game_env import MachikoroEnv, ACT_TV_TARGET, PHASE_PENDING, PHASE_BUILD, LM_STATION
from scripts.rl.train import _target_slot_mask
from scripts.rl.export_match_trace import _trace_entry

env = MachikoroEnv(player_count=3)
env.phase = PHASE_PENDING
env.pending_tv = 1
env._append_pending("pendingTV")
env.players[1].coins = 0
env.players[1].landmarks[LM_STATION] = True
env.players[2].coins = 1
assert _target_slot_mask(env, 3, "tv").tolist() == [0, 1, 0]
for target in (None, 0, -1, 3):
    env.set_pending_target_index(target)
    assert env._pending_target_index() == 2

env.set_pending_target_index(1)
entry = _trace_entry(env, "normal", ACT_TV_TARGET, include_state=False)
assert entry["chosenAction"]["targetIndex"] == 1
env.step(ACT_TV_TARGET)
assert [player.coins for player in env.players] == [3, 0, 1]
assert env.pending_tv == 0 and env.phase == PHASE_BUILD
`);
});

runTest('rl train: テレビ局で相手全員の残高が0ならJSのRLCPUと同じ脅威度順を使う', () => {
    runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, LM_STATION

env = MachikoroEnv(player_count=3)
env.phase = PHASE_PENDING
env.pending_tv = 1
env.players[1].coins = env.players[2].coins = 0
assert env._pending_target_index() == 1
env.players[2].landmarks[LM_STATION] = True
assert env._pending_target_index() == 2
env.set_pending_target_index(1)
assert env._pending_target_index() == 1
`);
});

runTest('rl train: pending target fallback はTV/Businessの合法対象を優先する', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv

env = MachikoroEnv(player_count=3)
env.current = 0
env.pending_tv = 1
env.players[1].coins = 0
env.players[2].coins = 4
print(env._pending_target_index())

env2 = MachikoroEnv(player_count=3)
env2.current = 0
env2.pending_biz = 1
for name in list(env2.players[1].cards.keys()):
    env2.players[1].cards[name] = 0
    env2.players[1].dormant[name] = 0
env2.players[2].cards["カフェ"] = 1
print(env2._pending_target_index())
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '2');
    assert.strictEqual(lines[1], '2');
});

runTest('rl train: train は TV target head を更新できる', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.agent import RLAgent

agent = RLAgent(hidden=8, lr=0.001, state_dim=353, target_slots=3)
before = agent.net.tv_target_head.b.copy()
state = np.zeros(353, dtype=np.float32)
mask = np.zeros(1580, dtype=np.float32)
mask[0] = 1.0
mask[1] = 1.0
for action, reward, slot in ((0, 1.0, 1), (1, -1.0, 2)):
    agent.states.append(state.copy())
    agent.actions.append(action)
    agent.masks.append(mask.copy())
    agent.target_kinds.append("tv")
    agent.target_slots.append(slot)
    agent.target_masks.append(np.array([1.0, 1.0, 1.0], dtype=np.float32))
    agent.values.append(0.0)
    agent.rewards.append(reward)
    agent.next_values.append(0.0)
    agent.dones.append(True)
stats = agent.train()
after = agent.net.tv_target_head.b
print(np.any(np.abs(after - before) > 1e-12))
print("policy_loss" in stats and "value_loss" in stats)
print(stats["target_pending_rate"] > 0 and stats["target_update_rate"] > 0 and stats["tv_target_rate"] > 0)
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'True');
    assert.strictEqual(lines[1], 'True');
    assert.strictEqual(lines[2], 'True');
});

runTest('rl train: train は BC target head を give/take と同時に更新できる', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.game_env import ACT_BC_BASE
from scripts.rl.cards import NUM_CARDS

agent = RLAgent(hidden=8, lr=0.001, state_dim=353, target_slots=3)
before = agent.net.bc_target_head.b.copy()
state = np.zeros(353, dtype=np.float32)
mask = np.zeros(1580, dtype=np.float32)
action = ACT_BC_BASE + 0 * NUM_CARDS + 1
mask[action] = 1.0
mask[ACT_BC_BASE + 0 * NUM_CARDS + 2] = 1.0
mask[ACT_BC_BASE + 2 * NUM_CARDS + 1] = 1.0
for chosen_action, reward, slot in (
    (action, 1.0, 2),
    (ACT_BC_BASE + 2 * NUM_CARDS + 1, -1.0, 1),
):
    agent.states.append(state.copy())
    agent.actions.append(chosen_action)
    agent.masks.append(mask.copy())
    agent.target_kinds.append("bc")
    agent.target_slots.append(slot)
    agent.target_masks.append(np.array([1.0, 1.0, 1.0], dtype=np.float32))
    agent.values.append(0.0)
    agent.rewards.append(reward)
    agent.next_values.append(0.0)
    agent.dones.append(True)
stats = agent.train()
after = agent.net.bc_target_head.b
print(np.any(np.abs(after - before) > 1e-12))
print("policy_loss" in stats and "value_loss" in stats)
print(stats["target_pending_rate"] > 0 and stats["target_update_rate"] > 0 and stats["bc_target_rate"] > 0 and stats["bc_action_rate"] > 0)
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], 'True');
    assert.strictEqual(lines[1], 'True');
    assert.strictEqual(lines[2], 'True');
});

runTest('rl train: 対象外の最大値を除外してから抽選確率と模倣学習の勾配を求める', () => {
    runPython(`
import numpy as np
from types import SimpleNamespace
from scripts.rl.target_selection import masked_probabilities, _train_target_imitation_step

logits = np.array([1000., 0., 1.])
mask = [0, 1, 1]
p = masked_probabilities(logits, mask)
assert np.allclose(p, [0, 1 / (1 + np.e), np.e / (1 + np.e)])
assert not masked_probabilities(logits, [0, 0, 0]).any()
gradients = []
net = SimpleNamespace(
    forward_target_details=lambda state, kind: (np.array([1., 0., 0.]), 0, logits),
    backward_target=lambda kind, gradient: gradients.append(gradient),
)
result = _train_target_imitation_step(SimpleNamespace(net=net), None, "tv", 2, mask)
assert result["trained"] and result["correct"]
assert np.allclose(gradients[0], p - [0, 0, 1])
`);
});

runTest('RLAgent: 公開 API と学習ループで対象選択、行動マスク、記録、更新を揃える', () => {
    const output = runPython(`
import copy
import numpy as np
from scripts.rl.action_selection import select_training_action
from scripts.rl.cards import CARD_INDEX, NUM_CARDS
from scripts.rl.game_env import ACT_BC_BASE
from scripts.rl.agent import RLAgent
from scripts.rl.encode import STATE_DIM_4P
from scripts.rl.game_env import PHASE_PENDING, MachikoroEnv

for kind, field in (("tv", "pending_tv"), ("bc", "pending_biz"), ("mover", "pending_mover")):
    agent = RLAgent(hidden=4, state_dim=STATE_DIM_4P, target_slots=3)
    agent.net.bc_skip_gate_version = 0
    head = getattr(agent.net, kind + "_target_head")
    head.W.fill(0)
    head.b[:] = [-1000, 1000, -1000]
    env = MachikoroEnv(player_count=4)
    env.phase = PHASE_PENDING
    setattr(env, field, 1)
    env.players[1].coins = 20
    if kind == "bc":
        # Only the chosen opponent owns this card.
        env._add_one_card(env.players[2], "牧場")
        agent.net.bc_take_head.W.fill(0)
        agent.net.bc_take_head.b[CARD_INDEX["牧場"]] = 1000
    other = copy.deepcopy(env)
    np.random.seed(11)
    action = agent.select_action(env)
    np.random.seed(11)
    reference = select_training_action(other, agent.net, agent._encode_env(other), 0)
    assert action == reference.action and action in env.valid_actions()
    if kind == "bc":
        assert (action - ACT_BC_BASE) % NUM_CARDS == CARD_INDEX["牧場"]
    assert env.pending_target_index == other.pending_target_index == 2
    assert agent.target_kinds == [kind] and agent.target_slots == [1]
    np.testing.assert_array_equal(agent.target_masks[0], [1, 1, 1])
    np.testing.assert_array_equal(agent.masks[0], reference.mask)
    assert np.isfinite(agent.log_probs[0])
    env.step(action)
    agent.store_transition(1, env, True)
    assert agent.train()[kind + "_target_rate"] == 1
print("ok")
`);
    assert.strictEqual(output, 'ok');
});

runTest('RLAgent: 合法な交換ペアだけで抽選し模倣と方策勾配を計算する', () => {
    const output = runPython(`
import numpy as np
from scripts.rl.agent import RLAgent
from scripts.rl.cards import NUM_CARDS
from scripts.rl.game_env import ACT_BC_BASE, ACT_PASS, NUM_ACTIONS
from scripts.rl.train import _select_action, _train_imitation_step, _append_episode_to_agent

first = ACT_BC_BASE
second = ACT_BC_BASE + NUM_CARDS + 1
mask = np.zeros(NUM_ACTIONS, dtype=np.float32)
mask[[first, second, ACT_PASS]] = 1
state = np.zeros(145, dtype=np.float32)
for gap in (0, 40, 1000):
    agent = RLAgent(hidden=4, entropy_coef=0)
    net = agent.net
    net.bc_skip_gate_version = 0
    net.bc_give_head.b[1:3] = [3, gap]
    net.bc_take_head.b[1:3] = [-1, gap]
    np.random.seed(21)
    draws = [_select_action(net, state, mask, 0)[0] for _ in range(120)]
    assert set(draws) == {first, second}
    assert 95 <= draws.count(second) <= 115

    captured = []
    net.backward_bc = lambda give, take, value: captured.append((give, take))
    stats = _train_imitation_step(agent, state, mask, first)
    expected = 1 / (1 + np.exp(-2))
    np.testing.assert_allclose(stats["loss"], -np.log(1 - expected), atol=1e-6)
    episode = dict(states=[state, state], actions=[first, second], masks=[mask, mask],
                   values=[0., 0.], rewards=[1., -1.])
    _append_episode_to_agent(agent, episode)
    assert np.isfinite(agent.train()["policy_loss"])
    assert len(captured) == 3
    for give, take in captured[:2]:
        for grad in (give, take):
            np.testing.assert_allclose(grad[:2], [-expected, expected], atol=1e-6)
            assert not grad[2:].any()

    # When the gate skips, its gradient must refer to the sampled pair, even if not greedy.
    net.bc_skip_gate_version = 1
    gates = []
    net.backward_bc_gate = lambda policy, give, take, value: gates.append((policy, give, take))
    episode.update(actions=[ACT_PASS, ACT_PASS], exchanges=[first, second])
    _append_episode_to_agent(agent, episode)
    agent.train()
    policy, give, take = gates[0]
    assert policy[first] > 0 and policy[second] == 0 and policy[ACT_PASS] < 0
    assert not give.any() and not take.any()
print("ok")
`);
    assert.strictEqual(output, 'ok');
});
