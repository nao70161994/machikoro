const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { runTest } = require('../../helpers/test-utils');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: Python代替CPUは評価対象の席を除いて相手を選ぶ', () => {
    runPython(`
from math import isclose
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.heuristic import _evaluation_opponent, _state_value

for count in (2, 3, 4, 10):
    env = MachikoroEnv(player_count=count)
    for seat in range(count):
        player = env.players[seat]
        other = env.players[(seat + 1) % count]
        other.coins += 1
        baseline = _state_value(env, seat)
        player.coins += 10
        assert _evaluation_opponent(env, seat) is other
        assert isclose(_state_value(env, seat) - baseline, 6)
        player.coins -= 10
        other.coins -= 1
`);
});

runTest('rl train: Python代替CPUの交換評価は休業中を含む相手の交換可能な所有枚数を使う', () => {
    runPython(`
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.heuristic_build import _strong_card_value

env = MachikoroEnv()
me, other = env.players
def value():
    return _strong_card_value(env, me, other, "ビジネスセンター", "strong")
assert value() == 1.5
env._add_one_card(other, "テレビ局")
assert value() == 1.5
env._add_one_card(other, "パン屋")
env._add_one_card(other, "パン屋", dormant=True)
assert value() == 2.4
`);
});

runTest('rl train: Python代替CPUの購入の先読みから在庫切れと対象外ランドマークを除く', () => {
    runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_BUILD, ACT_PASS
from scripts.rl.heuristic import _estimate_purchase_plan_value

env = MachikoroEnv(enabled_lm=["空港"])
env.phase = PHASE_BUILD
env.players[0].coins = 5
env.shop_stock = {name: 0 for name in env.shop_stock}
assert env.valid_actions() == [ACT_PASS]
assert _estimate_purchase_plan_value(env, 0, "strong") == 0
env.shop_stock["貸金業"] = 1
assert _estimate_purchase_plan_value(env, 0, "strong") == 3
env.enabled_lm.append("駅")
assert _estimate_purchase_plan_value(env, 0, "strong") > 3
`);
});

runTest('rl train: 出目の先読みと複製先での効果解決は元の保留キューを変更しない', () => {
    runPython(`
from scripts.rl.game_env import MachikoroEnv, LM_STATION, ACT_ROLL1, ACT_TV_TARGET
from scripts.rl.heuristic import _simulate_select_dice_value

env = MachikoroEnv()
actor = env.players[0]
actor.landmarks[LM_STATION] = True
env._add_one_card(actor, "テレビ局")
env.step(ACT_ROLL1)
_simulate_select_dice_value(env, False)
assert env.pending_action_queue == [] and env.pending_tv == 0

env._roll = lambda: 6
env.step(ACT_ROLL1)
clone = env.clone()
assert clone.pending_action_queue == ["pendingTV"]
clone.step(ACT_TV_TARGET)
assert clone.pending_action_queue == [] and clone.pending_tv == 0
assert env.pending_action_queue == ["pendingTV"] and env.pending_tv == 1
`);
});

runTest('rl train: JS CPU oracle state は pending queue を渡す', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'scripts', 'rl', 'js_cpu_oracle.py'), 'utf8');
    const oracleSource = fs.readFileSync(path.join(__dirname, '../../..', 'scripts', 'rl', 'js_cpu_action_oracle.js'), 'utf8');
    assert.ok(source.includes('pendingActions'));
    assert.ok(source.includes('cardDormantOrder'));
    assert.ok(oracleSource.includes('game.pendingActionQueue = Array.isArray(state.pendingActions)'));
    assert.ok(oracleSource.includes('Array.isArray(source.cardDormantOrder)'));
    assert.ok(oracleSource.includes('runtime.GameManager.nextPendingActionFor(game)'));
});

runTest('rl train: JS CPU oracle が変更した交換相手に合わせて合法手と模倣学習のマスクを作る', () => {
    runPython(`
from unittest.mock import patch
from scripts.rl import train, heuristic
from scripts.rl.agent import RLAgent
from scripts.rl.cards import CARD_INDEX, NUM_CARDS
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_BC_BASE

env = MachikoroEnv(player_count=3)
env.phase = PHASE_PENDING
env.pending_biz = 1
env._append_pending("pendingBusiness")
env.players[1].coins = 15
env._add_one_card(env.players[2], "鉱山")
exchange = ACT_BC_BASE + CARD_INDEX["パン屋"] * NUM_CARDS + CARD_INDEX["鉱山"]

def oracle(game, level):
    assert exchange not in game.valid_actions()
    game.set_pending_target_index(2)
    assert exchange in game.valid_actions()
    return exchange

agent = RLAgent(hidden=8, lr=0.0001, state_dim=353)
with patch.object(heuristic, "_oracle_action", oracle), patch.object(train, "MachikoroEnv", return_value=env), patch.object(train, "_train_imitation_step", wraps=train._train_imitation_step) as step:
    assert heuristic.heuristic_action(env, "normal") == exchange
    env.set_pending_target_index(None)
    train.run_imitation_pretraining(agent, games=1, opponents=["normal"], max_steps=1)
    _, _, mask, teacher = step.call_args.args
    assert teacher == exchange and mask[exchange] == 1
    assert env.players[0].cards["鉱山"] == 1
`);
});

runTest('rl train: 交換の比較記録はJSと同じ候補一覧を使い、交換を見送ったときは対象席を付けない', () => {
    const { loadRuntime, listLegalActions } = require('../../../scripts/selfplay');
    const runtime = loadRuntime();
    const game = new runtime.GameManager(3);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    game.players[1].cards = [runtime.createCardByName('カフェ')];
    game.players[2].cards = [runtime.createCardByName('鉱山')];
    const labels = listLegalActions(runtime, game, {}, new runtime.CPU('normal')).map(item => item.label).sort();
    const result = JSON.parse(runPython(`
import json
from types import SimpleNamespace
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_BC_BASE, ACT_PASS
from scripts.rl.cards import CARD_INDEX, NUM_CARDS
from scripts.rl.export_match_trace import _trace_entry

env = MachikoroEnv(player_count=3)
env.phase = PHASE_PENDING
env.pending_biz = 1
env._append_pending("pendingBusiness")
for player, name in zip(env.players[1:], ["カフェ", "鉱山"]):
    player.cards["麦畑"] = player.cards["パン屋"] = 0
    env._add_one_card(player, name)
env.set_pending_target_index(2)
action = ACT_BC_BASE + CARD_INDEX["パン屋"] * NUM_CARDS + CARD_INDEX["鉱山"]
normal = _trace_entry(env, "normal", action, False)
legacy = _trace_entry(env, "rl", ACT_PASS, False)
agent = SimpleNamespace(net=SimpleNamespace(target_slots=3, bc_target_head=object()))
targeted = _trace_entry(env, "rl", ACT_PASS, False, agent=agent)
assert normal["chosenAction"]["targetIndex"] == 2
assert "targetIndex" not in legacy["chosenAction"] and "targetIndex" not in targeted["chosenAction"]
assert env.pending_target_index == 2
assert [row["action"] for row in targeted["legalActions"]] == env.valid_actions()
print(json.dumps([sorted(row["label"] for row in entry["legalActions"]) for entry in (normal, legacy, targeted)]))
`));
    assert.deepStrictEqual(result[0], Array.from(labels));
    assert.deepStrictEqual(result[1], result[0]);
    assert.deepStrictEqual(result[2], result[0].filter(label => !label.endsWith('カフェ')));
});

runTest('rl train: 交換と引越し屋でJS CPUが指定した同名施設の個体を1手だけ使う', () => {
    runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_MOVER_BASE
from scripts.rl.cards import CARD_INDEX
from scripts.rl.js_cpu_oracle import JsCpuOracle

def scenario(field):
    env = MachikoroEnv()
    env.phase = PHASE_PENDING
    env._append_pending(field)
    for player in env.players:
        player.cards["パン屋"] = player.cards["麦畑"] = 0
    return env

oracle = JsCpuOracle()
try:
    game = scenario("pendingBusiness")
    game.pending_biz = 1
    actor, other = game.players
    game._add_one_card(actor, "ビジネスセンター")
    game._add_one_card(actor, "パン屋")
    game._add_one_card(other, "貸金業", dormant=True)
    game._add_one_card(other, "貸金業")
    action = oracle.action(game, "normal")
    assert (game.pending_give_index, game.pending_take_index) == (1, 0)
    game.step(action)
    assert actor.card_order == ["ビジネスセンター", "貸金業"]
    assert actor.card_order_dormant == [False, True]
    assert other.card_order == ["貸金業", "パン屋"] and other.active("貸金業") == 1
    before = actor.coins
    game._proc_green(actor, 0, 5)
    assert actor.coins == before and actor.active("貸金業") == 1

    game = scenario("pendingMover")
    game.pending_mover = 1
    actor, other = game.players
    game._add_one_card(actor, "引越し屋")
    game._add_one_card(actor, "貸金業", dormant=True)
    game._add_one_card(actor, "貸金業")
    game._add_one_card(other, "パン屋")
    action = oracle.action(game, "expert")
    assert action == ACT_MOVER_BASE + CARD_INDEX["貸金業"]
    game.step(action)
    assert actor.card_order_dormant == [False, True]
    assert other.active("貸金業") == 1
finally:
    oracle.close()

# 個体指定がない次の手では休業中を優先する。
game = scenario("pendingMover")
game.pending_mover = 2
game._append_pending("pendingMover")
actor, other = game.players
for dormant in (True, False, False):
    game._add_one_card(actor, "貸金業", dormant=dormant)
game.set_pending_target_index(1, give_index=1)
game.step(action)
game.step(action)
assert other.card_order_dormant == [False, True]
assert actor.card_order_dormant == [False]
`);
});

runTest('rl train: 対戦記録の不正な編成を拒否し、全席RLの比較は許可する', () => {
    runPython(`
from scripts.rl import export_match_trace as trace
assert trace._build_lineup("strong", "second") == ["strong", "rl"]
assert trace._build_lineup("strong", "second", ["rl", "rl"]) == ["rl", "rl"]
for value in ("", "rl", "weak,normal,strong", "rl,,weak", "rl,other", "rl,weak;rl,strong", "rl" + ",weak" * 10):
    try:
        trace.main(["--model", "unused", "--lineup", value])
    except ValueError as error:
        assert "Invalid JS lineup" in str(error)
    else:
        raise AssertionError(value)
`);
});

runTest('rl train: 対戦記録でターン上限と手数上限の両方を未決着として記録する', () => {
    runPython(`
from unittest.mock import patch
from scripts.rl import export_match_trace as trace
from scripts.rl.game_env import MachikoroEnv, PHASE_BUILD, ACT_PASS, ACT_BUY_LM_BASE, LANDMARK_ORDER
for turns, action, exhausted in [(1, ACT_PASS, True), (2, ACT_PASS, True), (1, ACT_BUY_LM_BASE, False)]:
    env = MachikoroEnv(max_turns=turns, enabled_lm=LANDMARK_ORDER[:1])
    env.phase = PHASE_BUILD
    env.players[0].coins = 100
    with (
        patch.object(trace, "MachikoroEnv", return_value=env),
        patch.object(trace, "_infer_state_dim", return_value=145),
        patch.object(trace, "_infer_hidden_size", return_value=8),
        patch.object(trace.RLAgent, "load"),
        patch.object(trace, "_greedy_action", return_value=action),
    ):
        result = trace.export_match_trace("unused", max_steps=1)
    assert result["exhausted"] is exhausted
    assert result["winnerIndex"] == (-1 if exhausted else 0)
`);
});

runTest('rl train: JS CPU oracle はtargetIndexなし応答で古いpending targetを消す', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.js_cpu_oracle import JsCpuOracle

class FakeStdin:
    def write(self, value):
        pass
    def flush(self):
        pass

class FakeStdout:
    def readline(self):
        return '{"action": 7, "label": "IT_SKIP"}\\n'

class FakeProc:
    stdin = FakeStdin()
    stdout = FakeStdout()
    stderr = None
    def poll(self):
        return None

env = MachikoroEnv(player_count=3)
env.set_pending_target_index(2)
oracle = JsCpuOracle.__new__(JsCpuOracle)
oracle._proc = FakeProc()
print(oracle.action(env, "normal"))
print(env.pending_target_index)
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '7');
    assert.strictEqual(lines[1], 'None');
});

runTest('rl train: JS CPU oracle は応答timeoutを持つ', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'scripts', 'rl', 'js_cpu_oracle.py'), 'utf8');
    assert.ok(source.includes('timeout_seconds: float = 30.0'));
    assert.ok(source.includes('select.select'));
    assert.ok(source.includes('JS CPU oracle timed out'));
});

runTest('rl train: JS CPU oracle の起動失敗も記録して次の手で再試行し、strict時は例外を伝える', () => {
    runPython(`
import os
from unittest.mock import patch, Mock
from scripts.rl import heuristic
from scripts.rl.game_env import MachikoroEnv, ACT_ROLL1

os.environ["MACHIKORO_RL_JS_CPU_ORACLE"] = "1"
env = MachikoroEnv()
failure = BlockingIOError(11, "temporarily unavailable")
oracle = Mock()
oracle.action.return_value = ACT_ROLL1
with patch("scripts.rl.js_cpu_oracle.JsCpuOracle", side_effect=[failure, failure, oracle]) as start:
    os.environ["MACHIKORO_RL_JS_CPU_ORACLE_STRICT"] = "1"
    try:
        heuristic.heuristic_action(env, "normal")
    except BlockingIOError:
        pass
    else:
        raise AssertionError("expected strict oracle startup failure")
    assert heuristic.js_cpu_oracle_failure_count() == 1
    os.environ["MACHIKORO_RL_JS_CPU_ORACLE_STRICT"] = "0"
    assert heuristic.heuristic_action(env, "normal") in env.valid_actions()
    assert heuristic.js_cpu_oracle_failure_count() == 2
    assert heuristic.heuristic_action(env, "normal") == ACT_ROLL1
    assert start.call_count == 3
    oracle.action.assert_called_once_with(env, "normal")
`);
});

runTest('rl train: JS CPU oracle一時失敗は記録して合法heuristicへ一手fallbackする', () => {
    const output = runPython(`
import os
from scripts.rl import heuristic
from scripts.rl.game_env import MachikoroEnv

class FailedOracle:
    def action(self, env, level):
        raise RuntimeError("temporary timeout")
    def close(self):
        pass

os.environ["MACHIKORO_RL_JS_CPU_ORACLE"] = "1"
heuristic._JS_CPU_ORACLE = FailedOracle()
heuristic._JS_CPU_ORACLE_FAILURES = 0
env = MachikoroEnv(player_count=2)
action = heuristic.heuristic_action(env, "normal")
print(action in env.valid_actions())
print(heuristic.js_cpu_oracle_failure_count())
print(heuristic._JS_CPU_ORACLE is None)
`);
    const lines = output.split('\n');
    assert.deepStrictEqual(lines, ['True', '1', 'True']);
});
