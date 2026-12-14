const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: コインと資産の中間報酬を計算できる', () => {
    const output = runPython(`
import copy
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.train import _compute_shaped_reward
before = MachikoroEnv()
after = copy.deepcopy(before)
after.players[0].coins += 3
after.players[1].coins -= 2
after.players[0].cards["鉱山"] += 1
config = {
    "coin": 0.01,
    "opp_coin": 0.008,
    "asset": 0.005,
    "opp_asset": 0.004,
    "landmark": 0.2,
    "opp_landmark": 0.15,
    "clip": 0.3,
}
print(round(_compute_shaped_reward(before, after, 0, config), 6))
`);
    assert.strictEqual(output, '0.076');
});

runTest('rl train: 相手ターンの変化を直前の自分の行動報酬へ加算する', () => {
    const output = runPython(`
import copy
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.train import _accrue_interturn_rewards, _reward_shaping_defaults

before = MachikoroEnv()
after = copy.deepcopy(before)
after.players[1].coins += 5
rewards = [[0.1], [0.2]]
config = _reward_shaping_defaults()
config["opp_coin"] = 0.008
_accrue_interturn_rewards(rewards, before, after, 1, config)
print(round(rewards[0][-1], 6))
print(round(rewards[1][-1], 6))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '0.06');
    assert.strictEqual(lines[1], '0.2');
});

runTest('rl train: 中間報酬は指定値でクリップできる', () => {
    const output = runPython(`
import copy
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.train import _compute_shaped_reward
before = MachikoroEnv()
after = copy.deepcopy(before)
after.players[0].coins += 100
print(_compute_shaped_reward(before, after, 0, {
    "coin": 0.01,
    "opp_coin": 0.0,
    "asset": 0.0,
    "opp_asset": 0.0,
    "landmark": 0.0,
    "opp_landmark": 0.0,
    "clip": 0.3,
}))
`);
    assert.strictEqual(output, '0.3');
});

runTest('rl train: 購入可能なbuild passにだけ中間ペナルティを付けられる', () => {
    const output = runPython(`
import copy
from scripts.rl.game_env import MachikoroEnv, PHASE_BUILD, PHASE_ROLL, ACT_PASS, ACT_ROLL1
from scripts.rl.train import _compute_shaped_reward
config = {
    "coin": 0.0,
    "opp_coin": 0.0,
    "asset": 0.0,
    "opp_asset": 0.0,
    "landmark": 0.0,
    "opp_landmark": 0.0,
    "build_pass_affordable_penalty": 0.02,
    "clip": 0.3,
}
before = MachikoroEnv()
before.phase = PHASE_BUILD
after = copy.deepcopy(before)
print(round(_compute_shaped_reward(before, after, 0, config, action=ACT_PASS), 6))
before.players[0].coins = 0
before.built_this_turn = True
after = copy.deepcopy(before)
print(round(_compute_shaped_reward(before, after, 0, config, action=ACT_PASS), 6))
before = MachikoroEnv()
before.phase = PHASE_BUILD
after = copy.deepcopy(before)
print(round(_compute_shaped_reward(before, after, 0, config, action=ACT_ROLL1), 6))
before = MachikoroEnv()
before.phase = PHASE_ROLL
after = copy.deepcopy(before)
print(round(_compute_shaped_reward(before, after, 0, config, action=ACT_PASS), 6))
before = MachikoroEnv()
before.phase = PHASE_BUILD
before.current = 1
after = copy.deepcopy(before)
print(round(_compute_shaped_reward(before, after, 0, config, action=ACT_PASS), 6))
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '-0.02');
    assert.strictEqual(lines[1], '0.0');
    assert.strictEqual(lines[2], '0.0');
    assert.strictEqual(lines[3], '0.0');
    assert.strictEqual(lines[4], '0.0');
});

runTest('rl train: 成立した戦略別建設にだけ固有の中間報酬を付ける', () => {
    const output = runPython(`
import copy
from scripts.rl.cards import CARD_INDEX, LANDMARK_ORDER
from scripts.rl.game_env import MachikoroEnv, ACT_BUY_CARD_BASE, ACT_BUY_LM_BASE
from scripts.rl.train import _compute_shaped_reward, _reward_shaping_defaults

def reward_for_card(name, key, value):
    before = MachikoroEnv()
    after = copy.deepcopy(before)
    after.players[0].cards[name] += 1
    config = _reward_shaping_defaults()
    config.update({"landmark": 0.0, "clip": 0.0, key: value})
    action = ACT_BUY_CARD_BASE + CARD_INDEX[name]
    return _compute_shaped_reward(before, after, 0, config, action=action)

print(round(reward_for_card("カフェ", "interaction_build", 0.04), 6))
print(round(reward_for_card("サンマ漁船", "harbor_build", 0.04), 6))
print(round(reward_for_card("パン屋", "engine_build", 0.02), 6))
before = MachikoroEnv()
after = copy.deepcopy(before)
after.players[0].landmarks["港"] = True
config = _reward_shaping_defaults()
config.update({"landmark": 0.0, "harbor_build": 0.04, "clip": 0.0})
action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("港")
print(round(_compute_shaped_reward(before, after, 0, config, action=action), 6))
print(round(_compute_shaped_reward(before, before, 0, config, action=action), 6))
`);
    assert.deepStrictEqual(output.split('\n'), ['0.04', '0.04', '0.02', '0.04', '0.0']);
});

runTest('rl train: 改装屋のランドマーク破壊収入は正の中間報酬にしない', () => {
    const output = runPython(`
import copy
from scripts.rl.game_env import MachikoroEnv, ACT_RENO_BASE
from scripts.rl.cards import LANDMARK_ORDER
from scripts.rl.train import _compute_shaped_reward
before = MachikoroEnv()
before.players[0].landmarks["港"] = True
before.players[0].coins = 0
after = copy.deepcopy(before)
after.players[0].landmarks["港"] = False
after.players[0].coins = 8
config = {
    "coin": 0.01,
    "opp_coin": 0.0,
    "asset": 0.005,
    "opp_asset": 0.0,
    "landmark": 0.2,
    "opp_landmark": 0.0,
    "clip": 0.3,
}
action = ACT_RENO_BASE + LANDMARK_ORDER.index("港")
print(round(_compute_shaped_reward(before, after, 0, config, action=action), 6))
`);
    assert.strictEqual(output, '-0.21');
});

runTest('rl train: 終局報酬にランドマーク差と資産差を加算できる', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.train import _compute_terminal_reward
env = MachikoroEnv()
env.winner = 0
env.players[0].coins = 20
env.players[1].coins = 0
env.players[0].landmarks["駅"] = True
env.players[0].landmarks["港"] = True
print(round(_compute_terminal_reward(env, 0, {
    "win": 1.0,
    "loss": -1.0,
    "draw": -0.2,
    "landmark_diff": 0.1,
    "asset_diff": 0.005,
    "coin_diff": 0.002,
    "diff_clip": 30,
}), 6))
`);
    assert.strictEqual(output, '1.27');
});

runTest('rl train: 終局報酬にランドマーク建設済コスト差を加算できる', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.train import _compute_terminal_reward
env = MachikoroEnv()
env.winner = 0
env.players[0].landmarks["空港"] = True
env.players[1].landmarks["港"] = True
print(round(_compute_terminal_reward(env, 0, {
    "win": 1.0,
    "loss": -1.0,
    "draw": -0.2,
    "landmark_diff": 0.0,
    "landmark_value_diff": 0.008,
    "asset_diff": 0.0,
    "coin_diff": 0.0,
    "diff_clip": 30,
}), 6))
`);
    assert.strictEqual(output, '1.224');
});

runTest('rl train: 終局報酬に空港未達の進捗を加算できる', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.train import _compute_terminal_reward
config = {
    "win": 1.0,
    "loss": -1.0,
    "draw": -0.2,
    "landmark_diff": 0.0,
    "landmark_value_diff": 0.0,
    "asset_diff": 0.0,
    "coin_diff": 0.0,
    "diff_clip": 30,
    "airport_progress": 0.001,
    "airport_progress_clip": 30,
}
env = MachikoroEnv()
env.winner = 1
env.players[0].coins = 20
print(round(_compute_terminal_reward(env, 0, config), 6))
env.players[0].landmarks["空港"] = True
print(round(_compute_terminal_reward(env, 0, config), 6))
`);
    assert.strictEqual(output, '-0.98\n-1.0');
});
