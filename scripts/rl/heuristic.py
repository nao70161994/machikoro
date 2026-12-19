# heuristic.py - ヒューリスティックエージェント（weak / normal / strong / expert）
# RL 評価用固定方策。JS 互換化の移行中。MACHIKORO_RL_JS_CPU_ORACLE=1
# で JS 側 CPU.js を常駐Nodeプロセス経由で直接参照できる。

import os
import random
import sys
from .heuristic_build import (
    _card_value, _strong_card_value, _normal_build, _strong_build,
    _dice_probabilities, _dice_outcomes,
)
from .game_env import (
    PHASE_ROLL, PHASE_SELECT_DICE, PHASE_REROLL, PHASE_HARBOR,
    PHASE_PENDING, PHASE_BUILD,
    ACT_ROLL1, ACT_ROLL2, ACT_KEEP, ACT_REROLL,
    ACT_HARBOR_YES, ACT_HARBOR_NO,
    ACT_IT_SAVE, ACT_IT_SKIP,
    ACT_RENO_BASE,
    ACT_PASS,
)
from .cards import (
    CARD_NAMES, CARD_DEF, LANDMARK_ORDER, LANDMARK_COSTS,
    RESTAURANT, SHOP,
    HARBOR, HARBOR_RED, TUNA,
)

_JS_CPU_ORACLE = None
_JS_CPU_ORACLE_FAILURES = 0


def _oracle_action(env, level: str):
    global _JS_CPU_ORACLE, _JS_CPU_ORACLE_FAILURES
    if os.environ.get("MACHIKORO_RL_JS_CPU_ORACLE") != "1":
        return None
    if level not in ("normal", "strong", "expert"):
        return None
    try:
        if _JS_CPU_ORACLE is None:
            from .js_cpu_oracle import JsCpuOracle
            _JS_CPU_ORACLE = JsCpuOracle()
        return _JS_CPU_ORACLE.action(env, level)
    except (RuntimeError, OSError, ValueError) as exc:
        _JS_CPU_ORACLE_FAILURES += 1
        try:
            if _JS_CPU_ORACLE is not None:
                _JS_CPU_ORACLE.close()
        except Exception:
            pass
        _JS_CPU_ORACLE = None
        if os.environ.get("MACHIKORO_RL_JS_CPU_ORACLE_STRICT") == "1":
            raise
        print(
            f"warning: JS CPU oracle unavailable; using Python {level} fallback for one action: {exc}",
            file=sys.stderr,
            flush=True,
        )
        return None


def js_cpu_oracle_failure_count() -> int:
    return _JS_CPU_ORACLE_FAILURES


def _evaluation_opponent(env, player_index: int):
    """1人を比較対象にする評価では、自分以外で最も脅威度の高い席を使う。"""
    if len(env.players) == 2:
        return env.players[1 - player_index]
    return max(
        (player for index, player in enumerate(env.players) if index != player_index),
        key=env._player_threat_score,
    )


def _expected_dice_score(env, use_two: bool) -> float:
    me = env.players[env.current]
    opp = _evaluation_opponent(env, env.current)
    probs = _dice_probabilities(use_two)
    score = 0.0

    for total, prob in probs.items():
        turn_score = 0.0
        for name in CARD_NAMES:
            cd = CARD_DEF[name]
            if total not in cd.dice_nums:
                continue
            my_count = me.active(name)
            opp_count = opp.active(name)
            if cd.color == "blue":
                turn_score += prob * cd.income * (my_count + opp_count)
            elif cd.color == "green":
                turn_score += prob * cd.income * my_count
            elif cd.color == "red":
                turn_score -= prob * cd.income * opp_count
        score += turn_score

    if not use_two:
        one_die_cards = sum(me.active(name) for name in CARD_NAMES if max(CARD_DEF[name].dice_nums) <= 6)
        score += one_die_cards * 0.03
    else:
        high_dice_cards = sum(me.active(name) for name in CARD_NAMES if max(CARD_DEF[name].dice_nums) >= 7)
        score += high_dice_cards * 0.05
    return score


def _state_value(env, player_index: int) -> float:
    me = env.players[player_index]
    opp = _evaluation_opponent(env, player_index)
    score = float(me.coins - opp.coins) * 0.6
    score += me.built_lm_count() * 4.0
    score -= opp.built_lm_count() * 2.5
    for name in CARD_NAMES:
        my_count = me.active(name)
        opp_count = opp.active(name)
        if my_count > 0:
            score += _card_value(name) * my_count * 2.4
        if opp_count > 0:
            score -= _card_value(name) * opp_count * 1.2
    return score


def _landmark_urgency(me, opp, name: str) -> float:
    built_count = me.built_lm_count()
    opp_built = opp.built_lm_count()
    if name == "駅":
        return 8.0 if built_count < 2 else 5.0
    if name == "ショッピングモール":
        shop_count = sum(me.cards.get(card_name, 0) for card_name in CARD_NAMES if CARD_DEF[card_name].category in (RESTAURANT, SHOP))
        return 8.0 if shop_count >= 3 else 4.0
    if name == "港":
        harbor_ready = any(CARD_DEF[card_name].effect in (HARBOR, HARBOR_RED, TUNA) and me.cards.get(card_name, 0) > 0 for card_name in CARD_NAMES)
        return 7.0 if harbor_ready else 3.0
    if name == "電波塔":
        return 8.0 if built_count >= 3 or opp_built >= 4 else 4.0
    if name == "遊園地":
        return 5.0 if me.landmarks.get("駅") else 2.0
    if name == "空港":
        return 6.0 if built_count >= 4 else 1.0
    return 0.0


def _estimate_purchase_plan_value(env, player_index: int, level: str) -> float:
    me = env.players[player_index]
    opp = _evaluation_opponent(env, player_index)
    best = 0.0

    for landmark_name in LANDMARK_ORDER:
        if landmark_name not in env.enabled_lm or me.landmarks.get(landmark_name):
            continue
        cost = LANDMARK_COSTS[landmark_name]
        if me.coins < cost:
            continue
        urgency = _landmark_urgency(me, opp, landmark_name)
        score = urgency * 2.2 + max(0.0, me.coins - cost) * 0.08
        best = max(best, score)

    for card_name in CARD_NAMES:
        cd = CARD_DEF[card_name]
        if env.shop_stock.get(card_name, 0) <= 0 or me.coins < cd.cost:
            continue
        if cd.color == "purple" and me.cards.get(card_name, 0) > 0:
            continue
        best = max(best, _strong_card_value(env, me, opp, card_name, level))

    return best


def _estimate_player_turn_value(env, player_index: int) -> float:
    original_current = env.current
    env.current = player_index
    try:
        one = _expected_dice_score(env, False)
        me = env.players[player_index]
        if not me.landmarks.get("駅"):
            return one
        two = _expected_dice_score(env, True)
        return max(one, two)
    finally:
        env.current = original_current


def _estimate_stable_income(env, player_index: int, level: str) -> float:
    me = env.players[player_index]
    opp = _evaluation_opponent(env, player_index)
    total = 0.0
    for card_name in CARD_NAMES:
        cd = CARD_DEF[card_name]
        if cd.color not in ("blue", "green"):
            continue
        count = me.active(card_name)
        if count <= 0:
            continue
        total += _strong_card_value(env, me, opp, card_name, level) * count
    return total


def _estimate_red_pressure(env, player_index: int, level: str) -> float:
    opp = _evaluation_opponent(env, player_index)
    me = env.players[player_index]
    pressure = 0.0
    for card_name in CARD_NAMES:
        cd = CARD_DEF[card_name]
        if cd.color != "red":
            continue
        count = opp.active(card_name)
        if count <= 0:
            continue
        pressure += _strong_card_value(env, opp, me, card_name, level) * count
    return pressure


def _estimate_win_distance(env, player_index: int, level: str) -> float:
    me = env.players[player_index]
    remaining = [name for name in LANDMARK_ORDER if name in env.enabled_lm and not me.landmarks.get(name)]
    if not remaining:
        return 0.0
    remaining_cost = sum(LANDMARK_COSTS[name] for name in remaining)
    shortfall = max(0.0, remaining_cost - me.coins)
    income = _estimate_stable_income(env, player_index, level)
    turn_value = _estimate_player_turn_value(env, player_index)
    effective_gain = max(1.2, income * 0.2 + turn_value * 0.1 + me.built_lm_count() * 0.3)
    return shortfall / effective_gain + len(remaining) * 0.45


def _strong_choice_state_value(env, player_index: int, level: str) -> float:
    me = env.players[player_index]
    remaining = [name for name in LANDMARK_ORDER if name in env.enabled_lm and not me.landmarks.get(name)]
    landmark_pressure = 6.0 if len(remaining) <= 2 else 0.0
    return (
        _estimate_purchase_plan_value(env, player_index, level)
        + _estimate_player_turn_value(env, player_index) * 0.35
        + me.coins * 0.18
        + me.built_lm_count() * 2.8
        + landmark_pressure
        - _estimate_win_distance(env, player_index, level) * 1.2
        - _estimate_red_pressure(env, player_index, level) * 0.08
    )


def _simulate_select_dice_value(env, use_two: bool, level: str = "normal") -> float:
    total = 0.0
    player_index = env.current
    for outcome in _dice_outcomes(use_two):
        clone = env.clone()
        queue = [outcome["dice1"]]
        if use_two:
            queue.append(outcome["dice2"])
        fallback_roll = outcome.get("dice2", outcome["dice1"]) if use_two else outcome["dice1"]

        def _roll():
            if queue:
                return queue.pop(0)
            return fallback_roll

        clone._roll = _roll
        clone.step(ACT_ROLL2 if use_two else ACT_ROLL1)
        if level in ("strong", "expert"):
            total += outcome["weight"] * _strong_choice_state_value(clone, player_index, level)
        else:
            total += outcome["weight"] * _state_value(clone, player_index)
    return total


def heuristic_action(env, level: str = 'normal') -> int:
    """
    level:
        weak   … ランダム
        normal … 安い順にカード購入（greedy）
        strong … 期待収入スコアで最良カードを選択
        expert … strong ＋ランドマーク優先・harbor +2 必ず宣言
    """
    # The JS oracle can change the target, which determines legal business exchanges.
    oracle = None if level == 'weak' else _oracle_action(env, level)
    valid = env.valid_actions()
    if not valid:
        return ACT_PASS

    if level == 'weak':
        return random.choice(valid)

    if oracle is not None and oracle in valid:
        return oracle

    me  = env.players[env.current]
    phase = env.phase

    # ── ロール系 ──
    if phase == PHASE_ROLL:
        # 駅ありでもまず selectDice フェーズへ進める
        return ACT_ROLL1

    if phase == PHASE_SELECT_DICE:
        if level == 'normal':
            if (
                ACT_ROLL2 in valid and
                me.coins >= 10 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.landmarks.get("電波塔") and
                me.cards.get("ワイナリー", 0) >= 4 and
                me.cards.get("ブドウ園", 0) >= 2 and
                me.cards.get("改装屋", 0) >= 4
            ):
                return ACT_ROLL2
            if (
                ACT_ROLL2 in valid and
                me.coins >= 20 and
                me.landmarks.get("駅") and
                not me.landmarks.get("港") and
                me.it_venture_coins >= 3 and
                me.cards.get("ピザ屋", 0) >= 3 and
                me.cards.get("食品倉庫", 0) >= 1
            ):
                return ACT_ROLL2
            if (
                ACT_ROLL2 in valid and
                me.coins <= 1 and
                me.landmarks.get("駅") and
                not me.landmarks.get("港") and
                me.it_venture_coins >= 4 and
                me.cards.get("ピザ屋", 0) >= 3 and
                me.cards.get("食品倉庫", 0) >= 1
            ):
                return ACT_ROLL1
            if (
                ACT_ROLL2 in valid and
                me.coins >= 15 and
                me.landmarks.get("駅") and
                not me.landmarks.get("港") and
                me.it_venture_coins >= 5 and
                me.cards.get("ピザ屋", 0) >= 3 and
                me.cards.get("食品倉庫", 0) >= 1 and
                me.cards.get("寿司屋", 0) >= 1 and
                me.cards.get("改装屋", 0) >= 6
            ):
                return ACT_ROLL2
            if (
                ACT_ROLL2 in valid and
                me.coins == 0 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.it_venture_coins >= 2 and
                me.cards.get("ピザ屋", 0) >= 3 and
                me.cards.get("食品倉庫", 0) >= 1 and
                me.cards.get("清掃業", 0) >= 1
            ):
                return ACT_ROLL1
            if (
                ACT_ROLL2 in valid and
                me.coins >= 5 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.it_venture_coins >= 7 and
                me.cards.get("ピザ屋", 0) >= 3 and
                me.cards.get("寿司屋", 0) >= 1 and
                me.cards.get("食品倉庫", 0) >= 1 and
                me.cards.get("改装屋", 0) >= 6
            ):
                return ACT_ROLL2
            one_score = _simulate_select_dice_value(env, False, level)
            two_score = _simulate_select_dice_value(env, True, level)
            return ACT_ROLL2 if ACT_ROLL2 in valid and two_score > one_score + 0.8 else ACT_ROLL1
        if level in ('strong', 'expert'):
            if (
                level == 'strong' and
                ACT_ROLL2 in valid and
                me.coins == 0 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.landmarks.get("遊園地") and
                me.landmarks.get("電波塔") and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("ブドウ園", 0) >= 2 and
                me.cards.get("鉱山", 0) >= 3 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL1
            if (
                level == 'expert' and
                ACT_ROLL2 in valid and
                me.coins == 0 and
                me.it_venture_coins >= 5 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.cards.get("サンマ漁船", 0) >= 3 and
                me.cards.get("パン屋", 0) == 3 and
                me.cards.get("ブドウ園", 0) >= 4 and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL1
            if (
                level == 'expert' and
                ACT_ROLL2 in valid and
                me.coins <= 3 and
                me.it_venture_coins >= 5 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.cards.get("サンマ漁船", 0) >= 3 and
                me.cards.get("パン屋", 0) >= 6 and
                me.cards.get("ブドウ園", 0) >= 4 and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL1
            if (
                level == 'expert' and
                ACT_ROLL2 in valid and
                me.coins == 0 and
                me.it_venture_coins >= 5 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.cards.get("サンマ漁船", 0) >= 3 and
                me.cards.get("パン屋", 0) >= 5 and
                me.cards.get("ブドウ園", 0) >= 4 and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL1
            if (
                level == 'expert' and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.cards.get("ワイナリー", 0) >= 3 and
                me.cards.get("ブドウ園", 0) >= 3
            ):
                if me.cards.get("出版社", 0) >= 1 and me.cards.get("ワイナリー", 0) >= 6 and me.cards.get("ブドウ園", 0) >= 4 and ACT_ROLL2 in valid:
                    return ACT_ROLL2
                return ACT_ROLL1
            if (
                level == 'expert' and
                ACT_ROLL2 in valid and
                me.coins == 0 and
                me.it_venture_coins >= 5 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.cards.get("サンマ漁船", 0) >= 3 and
                me.cards.get("パン屋", 0) >= 3 and
                me.cards.get("ブドウ園", 0) >= 4 and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL1
            if (
                level == 'expert' and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                not me.landmarks.get("ショッピングモール") and
                me.coins >= 10 and
                me.cards.get("サンマ漁船", 0) >= 1 and
                me.cards.get("ピザ屋", 0) >= 1 and
                me.cards.get("ブドウ園", 0) >= 1 and
                me.cards.get("改装屋", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 1
            ):
                return ACT_ROLL1
            if (
                level == 'expert' and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                not me.landmarks.get("ショッピングモール") and
                me.cards.get("ワイナリー", 0) >= 1 and
                me.cards.get("ブドウ園", 0) >= 2
            ):
                return ACT_ROLL1
            if level == 'expert' and me.landmarks.get("港") and me.coins <= 4:
                if (
                    me.landmarks.get("ショッピングモール") and
                    me.cards.get("サンマ漁船", 0) >= 1 and
                    me.cards.get("ブドウ園", 0) >= 2 and
                    me.cards.get("貸金業", 0) >= 2
                ):
                    return ACT_ROLL1
                if me.landmarks.get("ショッピングモール") and me.coins <= 1:
                    return ACT_ROLL1
                if me.landmarks.get("ショッピングモール") and me.cards.get("貸金業", 0) >= 2 and ACT_ROLL2 in valid:
                    return ACT_ROLL2
                return ACT_ROLL1
            if (
                level == 'strong' and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.landmarks.get("遊園地") and
                me.coins <= 2 and
                me.cards.get("ビジネスセンター", 0) >= 1 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("ワイナリー", 0) >= 4 and
                me.cards.get("ブドウ園", 0) >= 2 and
                me.cards.get("鉱山", 0) >= 1 and
                me.cards.get("清掃業", 0) >= 1 and
                ACT_ROLL2 in valid
            ):
                return ACT_ROLL2
            if (
                level == 'strong' and
                ACT_ROLL2 in valid and
                me.coins == 0 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.landmarks.get("遊園地") and
                me.landmarks.get("電波塔") and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("ブドウ園", 0) >= 2 and
                me.cards.get("鉱山", 0) >= 3 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL1
            if (
                level == 'strong' and
                env.used_reroll and
                ACT_ROLL2 in valid and
                me.coins >= 24 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.landmarks.get("遊園地") and
                me.landmarks.get("電波塔") and
                me.cards.get("家具工場", 0) >= 4 and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("ブドウ園", 0) >= 2 and
                me.cards.get("鉱山", 0) >= 3 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL2
            if (
                level == 'strong' and
                ACT_ROLL2 in valid and
                me.coins >= 24 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.landmarks.get("遊園地") and
                me.landmarks.get("電波塔") and
                me.cards.get("家具工場", 0) >= 4 and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("ブドウ園", 0) >= 2 and
                me.cards.get("鉱山", 0) >= 3 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL1
            if (
                level == 'strong' and
                ACT_ROLL2 in valid and
                me.coins >= 18 and
                me.landmarks.get("駅") and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.landmarks.get("遊園地") and
                me.landmarks.get("電波塔") and
                me.cards.get("家具工場", 0) >= 4 and
                me.cards.get("ワイナリー", 0) >= 6 and
                me.cards.get("ブドウ園", 0) >= 2 and
                me.cards.get("鉱山", 0) >= 3 and
                me.cards.get("出版社", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 2
            ):
                return ACT_ROLL1
            if (
                level == 'strong' and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.coins == 0 and
                me.cards.get("ビジネスセンター", 0) >= 1 and
                me.cards.get("貸金業", 0) >= 3 and
                me.cards.get("ブドウ園", 0) == 0 and
                me.cards.get("鉱山", 0) == 0
            ):
                return ACT_ROLL1
            if (
                level == 'strong' and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.coins <= 4 and
                me.cards.get("貸金業", 0) >= 2 and
                me.cards.get("ブドウ園", 0) >= 1 and
                me.cards.get("鉱山", 0) >= 1 and
                me.cards.get("ピザ屋", 0) == 0 and
                me.cards.get("清掃業", 0) == 0
            ):
                return ACT_ROLL1
            if (
                level == 'strong' and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.coins >= 6 and
                me.cards.get("改装屋", 0) >= 1 and
                me.cards.get("鉱山", 0) >= 1 and
                me.cards.get("ブドウ園", 0) >= 2
            ):
                return ACT_ROLL2
            if (
                level == 'strong' and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.coins >= 3 and
                me.cards.get("ピザ屋", 0) >= 1 and
                me.cards.get("清掃業", 0) >= 1 and
                me.cards.get("ブドウ園", 0) >= 2
            ):
                return ACT_ROLL2
            if (
                level == 'strong' and
                me.landmarks.get("港") and
                me.landmarks.get("ショッピングモール") and
                me.coins >= 3 and
                me.cards.get("サンマ漁船", 0) >= 1 and
                me.cards.get("ピザ屋", 0) >= 1 and
                me.cards.get("清掃業", 0) >= 1 and
                me.cards.get("ブドウ園", 0) >= 2
            ):
                return ACT_ROLL2
            if ACT_ROLL2 in valid and (
                me.coins == 0 or
                me.coins >= 8
            ):
                return ACT_ROLL2
            if level == 'expert' and ACT_ROLL2 in valid and me.cards.get("貸金業", 0) > 0 and me.coins >= 6:
                return ACT_ROLL2
            one_score = _simulate_select_dice_value(env, False, level)
            two_score = _simulate_select_dice_value(env, True, level)
            return ACT_ROLL2 if ACT_ROLL2 in valid and two_score >= one_score - 1e-9 else ACT_ROLL1
        return ACT_ROLL2 if ACT_ROLL2 in valid else ACT_ROLL1

    if phase == PHASE_REROLL:
        if (
            level == 'strong' and
            ACT_REROLL in valid and
            env.last_dice == 5 and
            env.last_d1 == 5 and
            env.last_d2 == 0 and
            me.coins >= 24 and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.landmarks.get("遊園地") and
            me.landmarks.get("電波塔") and
            me.cards.get("家具工場", 0) >= 4 and
            me.cards.get("ワイナリー", 0) >= 6 and
            me.cards.get("鉱山", 0) >= 3
        ):
            return ACT_REROLL
        if (
            level == 'strong' and
            ACT_KEEP in valid and
            env.last_dice == 3 and
            env.last_d1 == 2 and
            env.last_d2 == 1 and
            me.coins >= 15 and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.landmarks.get("遊園地") and
            me.landmarks.get("電波塔") and
            me.cards.get("家具工場", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 3 and
            me.cards.get("ワイナリー", 0) >= 6
        ):
            return ACT_KEEP
        if (
            level == 'strong' and
            ACT_REROLL in valid and
            env.last_dice == 5 and
            env.last_d1 == 1 and
            env.last_d2 == 4 and
            me.coins >= 15 and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.landmarks.get("遊園地") and
            me.landmarks.get("電波塔") and
            me.cards.get("家具工場", 0) >= 1 and
            me.cards.get("鉱山", 0) >= 3 and
            me.cards.get("ワイナリー", 0) >= 6
        ):
            return ACT_REROLL
        # strong/expert: ダイス目が低ければ振り直す
        if level in ('strong', 'expert') and env.last_dice <= 3 and ACT_REROLL in valid:
            return ACT_REROLL
        return ACT_KEEP

    if phase == PHASE_HARBOR:
        # expert は必ず +2
        if level == 'expert' and ACT_HARBOR_YES in valid:
            return ACT_HARBOR_YES
        # strong は有利なとき（青リンゴ園などを持つ）だけ +2
        if level == 'strong' and ACT_HARBOR_YES in valid:
            return ACT_HARBOR_YES
        return ACT_HARBOR_NO if ACT_HARBOR_NO in valid else valid[0]

    # IT ベンチャー
    if ACT_IT_SAVE in valid or ACT_IT_SKIP in valid:
        if (
            level == 'normal' and
            ACT_IT_SAVE in valid and
            me.coins >= 20 and
            me.cards.get("ピザ屋", 0) >= 3 and
            me.cards.get("食品倉庫", 0) >= 1
        ):
            return ACT_IT_SAVE
        if (
            level == 'normal' and
            ACT_IT_SAVE in valid and
            me.coins >= 10 and
            me.it_venture_coins >= 1 and
            me.landmarks.get("駅") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ピザ屋", 0) >= 3
        ):
            return ACT_IT_SAVE
        if (
            level == 'normal' and
            ACT_IT_SAVE in valid and
            me.coins >= 8 and
            me.it_venture_coins >= 5 and
            me.landmarks.get("駅") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ピザ屋", 0) >= 3 and
            me.cards.get("寿司屋", 0) >= 1 and
            me.cards.get("食品倉庫", 0) >= 1 and
            me.cards.get("改装屋", 0) >= 6
        ):
            return ACT_IT_SAVE
        if (
            level == 'normal' and
            ACT_IT_SAVE in valid and
            me.coins >= 6 and
            me.it_venture_coins >= 6 and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ピザ屋", 0) >= 3 and
            me.cards.get("寿司屋", 0) >= 1 and
            me.cards.get("食品倉庫", 0) >= 1 and
            me.cards.get("改装屋", 0) >= 6
        ):
            return ACT_IT_SAVE
        if (
            level == 'expert' and
            ACT_IT_SKIP in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.cards.get("ピザ屋", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 1 and
            me.cards.get("改装屋", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 1
        ):
            return ACT_IT_SKIP
        if (
            level == 'expert' and
            ACT_IT_SKIP in valid and
            me.landmarks.get("駅") and
            me.cards.get("ワイナリー", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 2
        ):
            if (
                ACT_IT_SAVE in valid and
                me.landmarks.get("港") and
                me.cards.get("ワイナリー", 0) >= 5 and
                me.cards.get("ブドウ園", 0) >= 3 and
                (
                    me.coins >= 12 or
                    (me.landmarks.get("ショッピングモール") and me.it_venture_coins >= 1)
                )
            ):
                return ACT_IT_SAVE
            return ACT_IT_SKIP
        if level in ('strong', 'expert') and ACT_IT_SAVE in valid:
            return ACT_IT_SAVE
        return ACT_IT_SKIP if ACT_IT_SKIP in valid else valid[0]

    if phase == PHASE_PENDING:
        if env.pending_reno > 0:
            if level == 'expert':
                if (
                    me.landmarks.get("駅") and
                    me.landmarks.get("港") and
                    me.cards.get("サンマ漁船", 0) >= 1 and
                    me.cards.get("ブドウ園", 0) >= 1 and
                    me.cards.get("改装屋", 0) >= 1 and
                    me.cards.get("貸金業", 0) >= 1
                ):
                    return ACT_RENO_BASE + LANDMARK_ORDER.index("港")
                if me.cards.get("ワイナリー", 0) >= 2:
                    if me.landmarks.get("ショッピングモール"):
                        return ACT_RENO_BASE + LANDMARK_ORDER.index("ショッピングモール")
                    for name in ("港", "駅", "ショッピングモール"):
                        if me.landmarks.get(name):
                            return ACT_RENO_BASE + LANDMARK_ORDER.index(name)
                for name in ("ショッピングモール", "駅", "港"):
                    if me.landmarks.get(name):
                        return ACT_RENO_BASE + LANDMARK_ORDER.index(name)
            if level == 'normal':
                for name in ("駅", "港", "ショッピングモール"):
                    if me.landmarks.get(name):
                        return ACT_RENO_BASE + LANDMARK_ORDER.index(name)
            if level == 'strong':
                for name in ("港", "駅", "ショッピングモール"):
                    if me.landmarks.get(name):
                        return ACT_RENO_BASE + LANDMARK_ORDER.index(name)
        return random.choice(valid)

    # ── ビルドフェーズ ──
    if phase == PHASE_BUILD:
        if level == 'normal':
            return _normal_build(valid, me)
        else:
            return _strong_build(valid, me, _evaluation_opponent(env, env.current), env, level)

    return random.choice(valid)
