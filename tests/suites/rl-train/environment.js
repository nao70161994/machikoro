const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');
const { runPython } = require('../../helpers/rl-python');

runTest('rl train: 遊園地の追加手番だけ直前の出目をJSと同じく保持する', () => {
    runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_ROLL
for count in (2, 4):
    env = MachikoroEnv(player_count=count)
    turn = env.turn_count
    env.had_ap_at_roll = True
    env.last_dice, env.last_d1, env.last_d2 = 6, 3, 3
    env._do_next_turn()
    assert (env.current, env.turn_count, env.phase) == (0, turn, PHASE_ROLL)
    assert (env.last_dice, env.last_d1, env.last_d2) == (6, 3, 3)
    assert not env.had_ap_at_roll
    env._do_next_turn()
    assert (env.current, env.turn_count) == (1, turn + 1)
    assert (env.last_dice, env.last_d1, env.last_d2) == (0, 0, 0)
`);
});

runTest('rl parity report: ワイナリー集約結果はJSと差分がない', () => {
    const output = runPython(`
import json
from scripts.rl.parity_report import build_report
print(json.dumps(build_report(), ensure_ascii=False))
`);
    const report = JSON.parse(output);
    assert.strictEqual(report.schema, 'rl-parity-report-v2');
    assert.strictEqual(report.knownApproximationCount, 0);
    const dormantCase = report.knownApproximations.find(entry =>
        entry.card === 'ワイナリー' &&
        entry.totalWineries === 2 &&
        entry.dormantWineriesBefore === 1 &&
        entry.grapes === 1
    );
    assert.ok(dormantCase);
    assert.strictEqual(dormantCase.js.gain, 6);
    assert.strictEqual(dormantCase.pythonApprox.gain, 6);
    assert.strictEqual(dormantCase.gainDiff, 0);
});

runTest('rl parity report: Pythonの実際の収入処理に差分があれば不一致を報告する', () => {
    const report = JSON.parse(runPython(`
import json
from unittest.mock import patch
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.parity_report import build_report

process_income = MachikoroEnv._process_income
def altered_income(env):
    process_income(env)
    if env.players[0].cards["ブドウ園"] == 2:
        env.players[0].coins += 1
with patch.object(MachikoroEnv, "_process_income", altered_income):
    print(json.dumps(build_report()))
`));
    assert.strictEqual(report.knownApproximationCount, 1);
    assert.strictEqual(report.knownApproximations.find(entry => entry.grapes === 2).gainDiff, 1);
    assert.match(report.notes[0], /differs/);
});

runTest('rl train: 5人以上の大施設初期在庫はJSと同じ人数分にする', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv

env = MachikoroEnv(player_count=10)
print(env.shop_stock["テレビ局"])
print(env.shop_stock["麦畑"])
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '10');
    assert.strictEqual(lines[1], '6');
});

runTest('rl train: Python env は pending queue 先頭fieldを合法actionに使う', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_TV_TARGET, ACT_RENO_BASE, LANDMARK_INDEX

env = MachikoroEnv(player_count=2)
env.phase = PHASE_PENDING
env.pending_tv = 1
env.pending_reno = 1
env.pending_action_queue = ["pendingRenovation", "pendingTV"]
env.players[0].landmarks["駅"] = True
acts = env.valid_actions()
print(ACT_TV_TARGET in acts)
print(ACT_RENO_BASE + LANDMARK_INDEX["駅"] in acts)
env.step(ACT_RENO_BASE + LANDMARK_INDEX["駅"])
print(env.pending_reno)
print(env.pending_tv)
print(env._next_pending_field())
`);
    const lines = output.split('\n');
    assert.deepStrictEqual(lines, ['False', 'True', '0', '1', 'pendingTV']);
});

runTest('rl train: pending business は休業中カードだけでも合法手になる', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_BC_BASE
from scripts.rl.cards import CARD_INDEX, NUM_CARDS
from scripts.rl.encode import action_mask

env = MachikoroEnv(player_count=4)
env.current = 0
env.phase = PHASE_PENDING
env.pending_biz = 1
env.set_pending_target_index(1)
env.players[0].cards["パン屋"] = 1
env.players[0].dormant["パン屋"] = 1
env.players[1].cards["寿司屋"] = 1
env.players[1].dormant["寿司屋"] = 1
mask = action_mask(env)
action = ACT_BC_BASE + CARD_INDEX["パン屋"] * NUM_CARDS + CARD_INDEX["寿司屋"]
print(int(mask[action]))
env.step(action)
print(env.players[0].cards["寿司屋"])
print(env.players[0].dormant["寿司屋"])
print(env.players[1].cards["パン屋"])
print(env.players[1].dormant["パン屋"])
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '1');
    assert.strictEqual(lines[1], '1');
    assert.strictEqual(lines[2], '1');
    assert.strictEqual(lines[3], '2');
    assert.strictEqual(lines[4], '1');
});

runTest('rl train: pending business は渡す側を休業優先・奪う側をactive優先にする', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_BC_BASE
from scripts.rl.cards import CARD_INDEX, NUM_CARDS

env = MachikoroEnv(player_count=2)
env.current = 0
env.phase = PHASE_PENDING
env.pending_biz = 1
env.players[0].cards["カフェ"] = 2
env.players[0].dormant["カフェ"] = 1
env.players[1].cards["パン屋"] = 2
env.players[1].dormant["パン屋"] = 1
action = ACT_BC_BASE + CARD_INDEX["カフェ"] * NUM_CARDS + CARD_INDEX["パン屋"]
env.step(action)
print(env.players[0].cards["パン屋"])
print(env.players[0].dormant["パン屋"])
print(env.players[1].cards["カフェ"])
print(env.players[1].dormant["カフェ"])
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '2');
    assert.strictEqual(lines[1], '0');
    assert.strictEqual(lines[2], '1');
    assert.strictEqual(lines[3], '1');
});

runTest('rl train: pending mover は休業中カードだけでも合法手になり休業状態ごと移動する', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_MOVER_BASE
from scripts.rl.cards import CARD_INDEX
from scripts.rl.encode import action_mask

env = MachikoroEnv(player_count=4)
env.current = 0
env.phase = PHASE_PENDING
env.pending_mover = 1
env.set_pending_target_index(2)
env.players[0].cards["パン屋"] = 1
env.players[0].dormant["パン屋"] = 1
mask = action_mask(env)
action = ACT_MOVER_BASE + CARD_INDEX["パン屋"]
print(int(mask[action]))
env.step(action)
print(env.players[0].cards["パン屋"])
print(env.players[0].dormant["パン屋"])
print(env.players[2].cards["パン屋"])
print(env.players[2].dormant["パン屋"])
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '1');
    assert.strictEqual(lines[1], '0');
    assert.strictEqual(lines[2], '0');
    assert.strictEqual(lines[3], '2');
    assert.strictEqual(lines[4], '1');
});

runTest('rl train: cleaning pending はJSと同じく休業可能施設がない時は立たない', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv

env = MachikoroEnv(player_count=2)
env.current = 0
for player in env.players:
    for name in list(player.cards.keys()):
        player.cards[name] = 0
        player.dormant[name] = 0
env.players[0].cards["清掃業"] = 1
env._proc_purple(env.players[0], 0, 8)
print(env.pending_clean)
print(env.pending_action_queue)

env.players[1].cards["パン屋"] = 1
env._proc_purple(env.players[0], 0, 8)
print(env.pending_clean)
print(env.pending_action_queue)
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '0');
    assert.strictEqual(lines[1], '[]');
    assert.strictEqual(lines[2], '1');
    assert.strictEqual(lines[3], "['pendingCleaning']");
});

runTest('rl train: 公式ルール修正後の休業・連携・清掃・公園・モール収入をJSと共有する', () => {
    const output = runPython(`
import json
from scripts.rl.cards import CARD_DEF, CARD_INDEX
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_CLEAN_BASE, ACT_RENO_BASE, ACT_TV_TARGET, LANDMARK_INDEX

combo = MachikoroEnv(player_count=2)
p = combo.players[0]
p.cards["牧場"] = 2
p.dormant["牧場"] = 1
p.cards["チーズ工場"] = 1
cheese = combo._calc_green(CARD_DEF["チーズ工場"], p, 1)
p.cards["花畑"] = 1
p.dormant["花畑"] = 1
p.landmarks["ショッピングモール"] = True
flower = combo._calc_green(CARD_DEF["フラワーショップ"], p, 1)
p.cards["カフェ"] = 1
p.dormant["カフェ"] = 1
combo.players[1].cards["カフェ"] = 1
food_warehouse = combo._calc_green(CARD_DEF["食品倉庫"], p, 1)
drink_factory = combo._calc_green(CARD_DEF["ドリンク工場"], p, 1)

cleaning = MachikoroEnv(player_count=3)
cleaning.phase = PHASE_PENDING
cleaning.pending_clean = 1
cleaning.players[0].cards["カフェ"] = 1
cleaning.players[1].cards["カフェ"] = 2
cleaning.players[2].cards["カフェ"] = 2
cleaning.players[0].coins = 3
cleaning.players[1].coins = 5
cleaning.players[2].coins = 1
cleaning.step(ACT_CLEAN_BASE + CARD_INDEX["カフェ"])

park = MachikoroEnv(player_count=3)
park.players[0].cards["公園"] = 1
park.players[0].coins, park.players[1].coins, park.players[2].coins = 1, 1, 2
park._proc_purple(park.players[0], 0, 11)

dormant = MachikoroEnv(player_count=2)
cur, owner = dormant.players
cur.cards["麦畑"] = cur.cards["パン屋"] = 0
owner.cards["高級フレンチ"] = 1
owner.dormant["高級フレンチ"] = 1
dormant._proc_red(cur, 0, 5)
blocked_french = owner.dormant["高級フレンチ"]
cur.coins, owner.coins = 8, 0
owner.dormant["高級フレンチ"] = 0
owner.cards["寿司屋"] = 1
dormant._proc_red(cur, 0, 5)
dormant._proc_red(cur, 0, 1)
assert (cur.coins, owner.coins) == (8, 0)
owner.dormant["高級フレンチ"] = 1
cur.landmarks["駅"] = cur.landmarks["港"] = True
dormant._proc_red(cur, 0, 5)
revived_french = owner.dormant["高級フレンチ"]
owner.landmarks["ショッピングモール"] = True
owner.coins, cur.coins = 0, 8
dormant._proc_red(cur, 0, 5)
assert (owner.coins, cur.coins) == (6, 2)
dormant._proc_red(cur, 0, 5)
assert (owner.coins, cur.coins) == (8, 0)

from scripts.rl.game_env import ACT_BUY_LM_BASE, LANDMARK_ORDER, PHASE_BUILD
for venture in (False, True):
    final = MachikoroEnv(enabled_lm=LANDMARK_ORDER[:1])
    final.phase = PHASE_BUILD
    final.players[0].coins = 100
    if venture:
        final._add_one_card(final.players[0], "ITベンチャー")
    turn = final.turn_count
    assert final.step(ACT_BUY_LM_BASE) == (True, 0)
    assert final.current == 0 and final.turn_count == turn and not final.pending_it

cutoff = MachikoroEnv(player_count=2, max_turns=1)
cutoff.players[0].coins = 100
cutoff._do_next_turn()
assert cutoff.done and cutoff.winner is None

winery = MachikoroEnv(player_count=2)
wp = winery.players[0]
wp.cards["ワイナリー"] = 2
wp.dormant["ワイナリー"] = 1
wp.cards["ブドウ園"] = 1
winery._sync_card_order(wp)
def winery_flags():
    return [flag for name, flag in zip(wp.card_order, wp.card_order_dormant) if name == "ワイナリー"]
assert winery_flags() == [True, False]
before_winery = wp.coins
winery._proc_green(wp, 0, 9)
assert winery_flags() == [False, True]

reno = MachikoroEnv(player_count=2)
rp = reno.players[0]
reno.phase = PHASE_PENDING
reno.pending_reno = 1
rp.landmarks["ショッピングモール"] = True
rp.landmarks["駅"] = True
rp.coins = 0
reno.step(ACT_RENO_BASE + LANDMARK_INDEX["駅"])

city_hall = MachikoroEnv(player_count=2)
chp = city_hall.players[0]
chp.cards["麦畑"] = chp.cards["パン屋"] = 0
chp.cards["テレビ局"] = 1
chp.coins = 0
city_hall.players[1].coins = 5
city_hall.last_dice = 6
city_hall._process_income()
city_hall_before_pending = chp.coins
city_hall.step(ACT_TV_TARGET)

tuna = MachikoroEnv(player_count=2)
for player in tuna.players:
    for name in list(player.cards.keys()):
        player.cards[name] = 0
        player.dormant[name] = 0
    player.landmarks["港"] = True
tuna.players[0].cards["マグロ漁船"] = 2
tuna.players[1].cards["マグロ漁船"] = 1
tuna_before = [player.coins for player in tuna.players]
tuna_rolls = iter([3, 4, 6, 6])
tuna_roll_count = [0]
def fixed_tuna_roll():
    tuna_roll_count[0] += 1
    return next(tuna_rolls)
tuna._roll = fixed_tuna_roll
tuna._proc_blue(12)

print(json.dumps({
    "cheese": cheese,
    "flower": flower,
    "foodWarehouse": food_warehouse,
    "drinkFactory": drink_factory,
    "cleaningCoins": [pl.coins for pl in cleaning.players],
    "cleaningDormant": [pl.dormant["カフェ"] for pl in cleaning.players],
    "parkCoins": [pl.coins for pl in park.players],
    "blockedFrench": blocked_french,
    "revivedFrench": revived_french,
    "wineryGain": wp.coins - before_winery,
    "wineryDormant": wp.dormant["ワイナリー"],
    "renovationCoins": rp.coins,
    "cityHallBeforePending": city_hall_before_pending,
    "cityHallAfterIncome": chp.coins,
    "tunaGains": [player.coins - before for player, before in zip(tuna.players, tuna_before)],
    "tunaRollCount": tuna_roll_count[0],
}, ensure_ascii=False))
`);
    assert.deepStrictEqual(JSON.parse(output), {
        cheese: 6,
        flower: 2,
        foodWarehouse: 2,
        drinkFactory: 2,
        cleaningCoins: [8, 5, 1],
        cleaningDormant: [1, 2, 2],
        parkCoins: [2, 2, 2],
        blockedFrench: 1,
        revivedFrench: 0,
        wineryGain: 6,
        wineryDormant: 1,
        renovationCoins: 9,
        cityHallBeforePending: 0,
        cityHallAfterIncome: 5,
        tunaGains: [14, 7],
        tunaRollCount: 2,
    });
});

runTest('rl envは施設取得順と複数pendingの発動順をJSと共有する', () => {
    const runtime = loadGameRuntime();
    const game = new runtime.GameManager(4);
    game.currentPlayerIndex = 0;
    game.phase = runtime.GAME_PHASES.ROLL;
    for (const player of game.players) {
        player.cards = [];
        player.dormantCards = [];
        player.coins = 3;
    }
    game.players[0].cards = [
        runtime.createCardByName('ビジネスセンター'),
        runtime.createCardByName('テレビ局'),
        runtime.createCardByName('スタジアム'),
        runtime.createCardByName('パン屋'),
    ];
    game.players[1].cards = [runtime.createCardByName('カフェ')];
    game.players[2].cards = [runtime.createCardByName('牧場')];
    game.players[3].cards = [runtime.createCardByName('麦畑')];
    game.lastDiceResult = 6;
    game.processIncome();
    const jsQueue = Array.from(game.pendingActionQueue, entry => entry.field);

    const output = runPython(`
import json
from scripts.rl.game_env import MachikoroEnv

env = MachikoroEnv(player_count=4)
for player in env.players:
    for name in player.cards:
        player.cards[name] = 0
        player.dormant[name] = 0
    player.card_order = []
    player.coins = 3

actor = env.players[0]
for name in ["ビジネスセンター", "テレビ局", "スタジアム", "パン屋"]:
    env._add_one_card(actor, name)
env._add_one_card(env.players[1], "カフェ")
env._add_one_card(env.players[2], "牧場")
env._add_one_card(env.players[3], "麦畑")
env._proc_purple(actor, 0, 6)
print(json.dumps({"queue": env.pending_action_queue, "order": actor.card_order}, ensure_ascii=False))
`);
    const python = JSON.parse(output);
    assert.deepStrictEqual(python.queue, jsQueue);
    assert.deepStrictEqual(python.order, Array.from(game.players[0].cards, card => card.name));
});

runTest('rl envはbuild・mover・business交換で施設取得順を同期する', () => {
    const output = runPython(`
import json
from scripts.rl.cards import CARD_INDEX
from scripts.rl.game_env import MachikoroEnv, PHASE_BUILD, PHASE_PENDING, ACT_BUY_CARD_BASE, ACT_BC_BASE

build = MachikoroEnv(player_count=2)
build.phase = PHASE_BUILD
build.players[0].coins = 20
build.step(ACT_BUY_CARD_BASE + CARD_INDEX["ビジネスセンター"])

mover = MachikoroEnv(player_count=2)
mover._add_one_card(mover.players[0], "引越し屋")
mover._transfer_one_card(mover.players[0], mover.players[1], "パン屋")

business = MachikoroEnv(player_count=2)
business.phase = PHASE_PENDING
business.pending_biz = 1
business._append_pending("pendingBusiness")
business._add_one_card(business.players[1], "カフェ")
give = CARD_INDEX["パン屋"]
take = CARD_INDEX["カフェ"]
business.step(ACT_BC_BASE + give * len(CARD_INDEX) + take)

print(json.dumps({
    "build": build.players[0].card_order,
    "moverActor": mover.players[0].card_order,
    "moverTarget": mover.players[1].card_order,
    "businessActor": business.players[0].card_order,
    "businessTarget": business.players[1].card_order,
}, ensure_ascii=False))
`);
    const result = JSON.parse(output);
    assert.strictEqual(result.build.at(-1), 'ビジネスセンター');
    assert.deepStrictEqual(result.moverActor, ['麦畑', '引越し屋']);
    assert.deepStrictEqual(result.moverTarget, ['麦畑', 'パン屋', 'パン屋']);
    assert.deepStrictEqual(result.businessActor, ['麦畑', 'カフェ']);
    assert.deepStrictEqual(result.businessTarget, ['麦畑', 'パン屋', 'パン屋']);
});

runTest('rl envは同名のactive/休業が混在するBusinessとMoverでJSの取得順を保つ', () => {
    const runtime = loadGameRuntime();
    const resetPlayer = player => {
        player.cards = [];
        player.dormantCards = [];
    };
    const addCard = (player, name, dormant = false) => {
        const card = runtime.createCardByName(name);
        player.cards.push(card);
        if (dormant) player.makeDormant(card);
    };
    const snapshotPlayer = player => ({
        order: player.cards.map(card => card.name),
        dormantOrder: player.cards.map(card => player.isDormant(card)),
    });

    const business = new runtime.GameManager(2);
    business.phase = runtime.GAME_PHASES.PENDING;
    business.pendingBusiness = 1;
    business.pendingActionQueue = [{ field: 'pendingBusiness', action: 'resolveBusiness' }];
    business.players.forEach(resetPlayer);
    addCard(business.players[0], 'パン屋', true);
    addCard(business.players[0], 'コンビニ');
    addCard(business.players[0], 'パン屋');
    addCard(business.players[1], 'カフェ', true);
    addCard(business.players[1], 'コンビニ');
    addCard(business.players[1], 'カフェ');
    assert.strictEqual(business.resolveBusiness(0, 1, 2), true);

    const mover = new runtime.GameManager(2);
    mover.phase = runtime.GAME_PHASES.PENDING;
    mover.pendingMover = 1;
    mover.pendingActionQueue = [{ field: 'pendingMover', action: 'resolveMover' }];
    mover.players.forEach(resetPlayer);
    addCard(mover.players[0], 'カフェ');
    addCard(mover.players[0], 'コンビニ');
    addCard(mover.players[0], 'カフェ', true);
    addCard(mover.players[1], '麦畑');
    assert.strictEqual(mover.resolveMover(2, 1), true);

    const output = runPython(`
import json
from scripts.rl.cards import CARD_INDEX
from scripts.rl.game_env import MachikoroEnv, PHASE_PENDING, ACT_BC_BASE, ACT_MOVER_BASE
from scripts.rl.js_cpu_oracle import env_to_js_state

def reset_player(player):
    for name in player.cards:
        player.cards[name] = 0
        player.dormant[name] = 0
    player.card_order = []
    player.card_order_dormant = []

def snapshot(player):
    return {"order": player.card_order, "dormantOrder": player.card_order_dormant}

business = MachikoroEnv(player_count=2)
business.phase = PHASE_PENDING
business.pending_biz = 1
business._append_pending("pendingBusiness")
for player in business.players:
    reset_player(player)
business._add_one_card(business.players[0], "パン屋", True)
business._add_one_card(business.players[0], "コンビニ")
business._add_one_card(business.players[0], "パン屋")
business._add_one_card(business.players[1], "カフェ", True)
business._add_one_card(business.players[1], "コンビニ")
business._add_one_card(business.players[1], "カフェ")
give = CARD_INDEX["パン屋"]
take = CARD_INDEX["カフェ"]
business.step(ACT_BC_BASE + give * len(CARD_INDEX) + take)

mover = MachikoroEnv(player_count=2)
mover.phase = PHASE_PENDING
mover.pending_mover = 1
mover._append_pending("pendingMover")
for player in mover.players:
    reset_player(player)
mover._add_one_card(mover.players[0], "カフェ")
mover._add_one_card(mover.players[0], "コンビニ")
mover._add_one_card(mover.players[0], "カフェ", True)
mover._add_one_card(mover.players[1], "麦畑")
mover.step(ACT_MOVER_BASE + CARD_INDEX["カフェ"])

clone = mover.clone()
oracle_state = env_to_js_state(mover)
print(json.dumps({
    "businessActor": snapshot(business.players[0]),
    "businessTarget": snapshot(business.players[1]),
    "moverActor": snapshot(mover.players[0]),
    "moverTarget": snapshot(mover.players[1]),
    "cloneTarget": snapshot(clone.players[1]),
    "oracleDormantOrder": oracle_state["players"][1]["cardDormantOrder"],
}, ensure_ascii=False))
`);
    const python = JSON.parse(output);
    assert.deepStrictEqual(python.businessActor, snapshotPlayer(business.players[0]));
    assert.deepStrictEqual(python.businessTarget, snapshotPlayer(business.players[1]));
    assert.deepStrictEqual(python.moverActor, snapshotPlayer(mover.players[0]));
    assert.deepStrictEqual(python.moverTarget, snapshotPlayer(mover.players[1]));
    assert.deepStrictEqual(python.cloneTarget, snapshotPlayer(mover.players[1]));
    assert.deepStrictEqual(python.oracleDormantOrder, snapshotPlayer(mover.players[1]).dormantOrder);
});

runTest('rl envは多人数の赤施設支払いを手番から反時計回りに処理する', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv
env = MachikoroEnv(player_count=4)
env.current = 2
for player in env.players:
    player.cards["麦畑"] = 0
    player.cards["パン屋"] = 0
    player.coins = 0
env.players[2].coins = 3
for index in (0, 1, 3):
    env.players[index].cards["カフェ"] = 2
env._proc_red(env.players[2], 2, 3)
print([player.coins for player in env.players])
`);
    assert.strictEqual(output, '[1, 2, 0, 0]');
});

runTest('rl train: mover と business pending は JS と同じ発動条件で立つ', () => {
    const output = runPython(`
from scripts.rl.game_env import MachikoroEnv
from scripts.rl.cards import CARD_INDEX

env = MachikoroEnv(player_count=2)
env.current = 0
env.players[0].cards["引越し屋"] = 2
env._proc_green(env.players[0], 0, 9)
print(env.pending_mover)

env2 = MachikoroEnv(player_count=2)
env2.current = 0
env2.players[0].cards["ビジネスセンター"] = 1
env2.players[0].cards["麦畑"] = 0
env2.players[0].cards["パン屋"] = 0
env2._proc_purple(env2.players[0], 0, 6)
print(env2.pending_biz)

env3 = MachikoroEnv(player_count=2)
env3.current = 0
env3.players[0].cards["ビジネスセンター"] = 1
env3._proc_purple(env3.players[0], 0, 6)
print(env3.pending_biz)
`);
    const lines = output.split('\n');
    assert.strictEqual(lines[0], '2');
    assert.strictEqual(lines[1], '0');
    assert.strictEqual(lines[2], '1');
});

runTest('青果市場の出目11はモール補正を稼働店舗ごとにJSと同じ額だけ加算する', () => {
    const { GameManager, LANDMARK_NAMES, createCardByName } = require('../../helpers/runtime-loaders').loadCPURuntime();
    const expected = [];
    for (const mall of [false, true]) {
        for (const count of [1, 2]) {
            const game = new GameManager(2);
            const player = game.currentPlayer();
            player.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = mall;
            for (let i = 0; i < count; i++) player.addCard(createCardByName('青果市場'));
            const before = player.coins;
            game.rollDice(11);
            expected.push(player.coins - before);
        }
    }
    assert.deepStrictEqual(expected, [2, 4, 3, 6]);
    const actual = runPython(`
import json
from scripts.rl.game_env import MachikoroEnv, LM_MALL
amounts = []
for mall in (False, True):
    for count in (1, 2):
        env = MachikoroEnv()
        player = env.players[0]
        player.landmarks[LM_MALL] = mall
        player.cards["青果市場"] = count
        before = player.coins
        env._proc_green(player, 0, 11)
        amounts.append(player.coins - before)
print(json.dumps(amounts))
`);
    assert.deepStrictEqual(JSON.parse(actual), expected);
});
