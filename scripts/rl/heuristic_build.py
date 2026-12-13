"""Build policy and shared purchase scoring for the Python fallback CPU."""

from .game_env import ACT_BUY_CARD_BASE, ACT_BUY_LM_BASE, ACT_PASS
from .cards import (
    CARD_NAMES, CARD_DEF, LANDMARK_ORDER, LANDMARK_COSTS,
    LOAN, ITSTARTUP, RENOVATION, BUSINESS, CLEANING, MOVER, PARK,
    TV, STADIUM, PUBLISHER, TAXOFFICE, RESTAURANT, SHOP,
)


# ダイス2個（2〜12）の出目確率（36通り均等）
_DICE2_PROB = {n: 0.0 for n in range(2, 15)}
for d1 in range(1, 7):
    for d2 in range(1, 7):
        _DICE2_PROB[d1 + d2] += 1 / 36


def _activation_prob(dice_nums):
    """2個ダイス時の発動確率"""
    return sum(_DICE2_PROB.get(n, 0.0) for n in dice_nums)


def _dice_probabilities(use_two: bool):
    if use_two:
        return dict(_DICE2_PROB)
    return {n: (1 / 6) for n in range(1, 7)}


def _dice_outcomes(use_two: bool):
    if use_two:
        outcomes = []
        for d1 in range(1, 7):
            for d2 in range(1, 7):
                outcomes.append({"weight": 1 / 36, "dice1": d1, "dice2": d2})
        return outcomes
    return [{"weight": 1 / 6, "dice1": d1, "dice2": 0} for d1 in range(1, 7)]


def _card_value(name: str) -> float:
    """カード期待収入スコア = income * 発動確率 / cost"""
    cd = CARD_DEF[name]
    base_income = max(cd.income, 1)  # 特殊効果カードも最低 1 とみなす
    prob = _activation_prob(cd.dice_nums)
    if cd.cost <= 0:
        return base_income * prob + 0.3   # 無料カードは少しボーナス
    return base_income * prob / cd.cost


def _strong_card_value(env, me, opp, name: str, level: str) -> float:
    cd = CARD_DEF[name]
    if cd.effect == LOAN:
        return 4.6 if me.coins <= 4 else (3.0 if me.coins <= 8 else 1.2)
    if cd.effect == ITSTARTUP:
        return max(2.0, float(me.it_venture_coins + 1))
    if cd.effect == RENOVATION:
        if me.built_lm_count() <= 0:
            return 0.0
        if me.built_lm_count() == 1:
            return 0.8
        return 3.0
    if cd.effect == BUSINESS:
        tradable = sum(opp.cards[name] for name in CARD_NAMES if CARD_DEF[name].color != "purple")
        return max(1.5, tradable * 0.6)
    if cd.effect == CLEANING:
        return max(1.0, float(sum(opp.cards.values())) * 0.2)
    if cd.effect == MOVER:
        return 2.0 if sum(me.cards.values()) >= 3 else 0.8
    if cd.effect == PARK:
        return max(0.5, float(opp.coins - me.coins) * 0.4)
    if cd.effect == TV:
        return min(2.8, float(opp.coins) * 0.7)
    if cd.effect == STADIUM:
        return 2.2
    if cd.effect == PUBLISHER:
        return float(sum(opp.cards.get(card_name, 0) for card_name in CARD_NAMES if CARD_DEF[card_name].category in (RESTAURANT, SHOP)))
    if cd.effect == TAXOFFICE:
        return 2.0 if opp.coins >= 10 else 0.0
    value = _card_value(name)
    if cd.color == "red":
        value += 0.4
    if cd.color == "purple":
        value += 0.6 if level == 'expert' else 0.3
    return value


def _normal_build(valid, me) -> int:
    """JS normal に寄せた簡易 build。ランドマークは駅優先。"""
    landmark_priority = ["駅", "ショッピングモール", "港", "電波塔", "遊園地", "空港"]
    harbor_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("港")
    cleaning_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("清掃業")
    vineyard_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ブドウ園")
    tuna_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("サンマ漁船")
    pizza_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ピザ屋")
    variety_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("雑貨屋")
    it_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ITベンチャー")
    sushi_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("寿司屋")
    market_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("青果市場")
    winery_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ワイナリー")
    if (
        ACT_PASS in valid and
        me.built_lm_count() == 0 and
        me.coins <= 3 and
        harbor_action in valid
    ):
        return ACT_PASS
    if (
        ACT_BUY_CARD_BASE + CARD_NAMES.index("食品倉庫") in valid and
        me.landmarks.get("駅") and
        me.landmarks.get("港") and
        me.landmarks.get("ショッピングモール") and
        me.cards.get("ピザ屋", 0) >= 2
    ):
        return ACT_BUY_CARD_BASE + CARD_NAMES.index("食品倉庫")
    if (
        sushi_action in valid and
        me.landmarks.get("駅") and
        me.landmarks.get("港") and
        me.landmarks.get("ショッピングモール") and
        me.cards.get("ピザ屋", 0) >= 3 and
        me.cards.get("食品倉庫", 0) >= 1
    ):
        return sushi_action
    if (
        it_action in valid and
        me.landmarks.get("駅") and
        me.landmarks.get("港") and
        me.landmarks.get("ショッピングモール") and
        me.cards.get("ピザ屋", 0) >= 2
    ):
        return it_action
    if (
        ACT_BUY_LM_BASE + LANDMARK_ORDER.index("電波塔") in valid and
        me.landmarks.get("駅") and
        me.landmarks.get("港") and
        me.landmarks.get("ショッピングモール") and
        me.coins >= LANDMARK_COSTS["電波塔"] and
        me.cards.get("ワイナリー", 0) >= 4 and
        me.cards.get("ブドウ園", 0) >= 2 and
        me.cards.get("改装屋", 0) >= 4
    ):
        return ACT_BUY_LM_BASE + LANDMARK_ORDER.index("電波塔")
    if (
        pizza_action in valid and
        me.landmarks.get("駅") and
        me.landmarks.get("港") and
        me.landmarks.get("ショッピングモール") and
        me.cards.get("改装屋", 0) >= 4
    ):
        return pizza_action
    if (
        ACT_BUY_LM_BASE + LANDMARK_ORDER.index("ショッピングモール") in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("ショッピングモール") and
        me.coins >= LANDMARK_COSTS["ショッピングモール"]
    ):
        return ACT_BUY_LM_BASE + LANDMARK_ORDER.index("ショッピングモール")
    if (
        harbor_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.cards.get("サンマ漁船", 0) >= 1 and
        me.cards.get("ブドウ園", 0) >= 1 and
        me.cards.get("清掃業", 0) >= 1 and
        me.cards.get("改装屋", 0) >= 4
    ):
        return harbor_action
    if (
        cleaning_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.cards.get("改装屋", 0) >= 2 and
        me.coins >= CARD_DEF["清掃業"].cost
    ):
        return cleaning_action
    renovation_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("改装屋")
    if (
        harbor_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.cards.get("ブドウ園", 0) >= 2 and
        me.cards.get("ワイナリー", 0) >= 3 and
        me.cards.get("改装屋", 0) >= 4 and
        me.cards.get("清掃業", 0) >= 1
    ):
        return harbor_action
    if (
        winery_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.cards.get("ブドウ園", 0) >= 2 and
        me.cards.get("改装屋", 0) >= 4 and
        me.cards.get("清掃業", 0) >= 1
    ):
        return winery_action
    if (
        market_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.coins <= CARD_DEF["青果市場"].cost and
        me.cards.get("ブドウ園", 0) >= 2 and
        me.cards.get("改装屋", 0) >= 4 and
        me.cards.get("清掃業", 0) >= 1
    ):
        return market_action
    if (
        renovation_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.cards.get("改装屋", 0) >= 2 and
        me.cards.get("清掃業", 0) >= 1 and
        me.coins <= LANDMARK_COSTS["港"]
    ):
        return renovation_action
    if (
        vineyard_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.cards.get("清掃業", 0) >= 1 and
        me.cards.get("改装屋", 0) >= 4
    ):
        return vineyard_action
    if (
        tuna_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.cards.get("清掃業", 0) >= 1 and
        me.cards.get("ブドウ園", 0) >= 1 and
        me.cards.get("改装屋", 0) >= 4
    ):
        return tuna_action
    if (
        cleaning_action in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.cards.get("改装屋", 0) >= 4
    ):
        return cleaning_action
    for lm in landmark_priority:
        if not me.landmarks[lm]:
            i = LANDMARK_ORDER.index(lm)
            act = ACT_BUY_LM_BASE + i
            if act in valid:
                return act

    if (
        winery_action in valid and
        me.landmarks.get("駅") and
        me.landmarks.get("港") and
        not me.landmarks.get("ショッピングモール") and
        me.cards.get("ブドウ園", 0) >= 2 and
        me.cards.get("ワイナリー", 0) >= 3 and
        me.cards.get("改装屋", 0) >= 4 and
        me.cards.get("清掃業", 0) >= 1
    ):
        return winery_action
    if (
        renovation_action in valid and
        me.landmarks.get("駅")
    ):
        return renovation_action
    if (
        ACT_PASS in valid and
        me.landmarks.get("駅") and
        not me.landmarks.get("港") and
        me.coins <= 1 and
        me.cards.get("サンマ漁船", 0) >= 1 and
        me.cards.get("ブドウ園", 0) >= 1 and
        me.cards.get("清掃業", 0) >= 1 and
        me.cards.get("改装屋", 0) >= 4
    ):
        return ACT_PASS
    # 最安値カード
    best_act, best_cost = None, 999
    for i, name in enumerate(CARD_NAMES):
        act = ACT_BUY_CARD_BASE + i
        if act not in valid:
            continue
        if act == variety_action and pizza_action in valid:
            continue
        cost = CARD_DEF[name].cost
        if cost < best_cost:
            best_cost, best_act = cost, act
    return best_act if best_act is not None else ACT_PASS


def _strong_build(valid, me, opp, env, level: str) -> int:
    """期待収入スコアで最良カードを選択。expert はランドマーク優先を強化"""
    lm_remaining = [n for n in LANDMARK_ORDER if not me.landmarks[n]]
    landmark_priority = ["駅", "ショッピングモール", "港", "電波塔", "遊園地", "空港"]

    if level == 'expert':
        mall_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("ショッピングモール")
        winery_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ワイナリー")
        publisher_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("出版社")
        bakery_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("パン屋")
        tuna_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("サンマ漁船")
        pizza_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ピザ屋")
        it_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ITベンチャー")
        harbor_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("港")
        if (
            harbor_action in valid and
            me.built_lm_count() == 0 and
            me.cards.get("貸金業", 0) >= 1 and
            me.coins >= LANDMARK_COSTS["港"]
        ):
            return harbor_action
        if (
            mall_action in valid and
            me.built_lm_count() == 0 and
            me.cards.get("貸金業", 0) >= 1 and
            me.coins >= LANDMARK_COSTS["ショッピングモール"]
        ):
            return mall_action
        if (
            harbor_action in valid and
            me.landmarks.get("駅") and
            not me.landmarks.get("港") and
            me.cards.get("ワイナリー", 0) >= 5 and
            me.cards.get("ブドウ園", 0) >= 3
        ):
            return harbor_action
        if (
            mall_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            not me.landmarks.get("ショッピングモール") and
            me.cards.get("ワイナリー", 0) >= 3 and
            me.cards.get("ブドウ園", 0) >= 3
        ):
            return mall_action
        if (
            bakery_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.coins <= CARD_DEF["パン屋"].cost and
            me.cards.get("ワイナリー", 0) >= 2 and
            me.cards.get("ブドウ園", 0) >= 2
        ):
            return bakery_action
        if (
            it_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.coins <= CARD_DEF["ITベンチャー"].cost and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 1 and
            me.cards.get("改装屋", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 1
        ):
            return it_action
        if (
            pizza_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.coins <= CARD_DEF["ピザ屋"].cost and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 1 and
            me.cards.get("改装屋", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 1
        ):
            return pizza_action
        if (
            tuna_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ワイナリー", 0) >= 3 and
            me.cards.get("ブドウ園", 0) >= 3 and
            me.coins <= CARD_DEF["サンマ漁船"].cost + 1
        ):
            return tuna_action
        if (
            publisher_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ワイナリー", 0) >= 6 and
            me.cards.get("ブドウ園", 0) >= 3 and
            me.coins >= CARD_DEF["出版社"].cost
        ):
            return publisher_action
        if (
            winery_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ワイナリー", 0) >= 5 and
            me.cards.get("ブドウ園", 0) >= 3 and
            me.coins >= CARD_DEF["ワイナリー"].cost
        ):
            return winery_action
        amusement_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("遊園地")
        if (
            amusement_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            not me.landmarks.get("遊園地") and
            me.cards.get("ビジネスセンター", 0) >= 1 and
            me.cards.get("出版社", 0) >= 1 and
            me.cards.get("ワイナリー", 0) >= 3 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("清掃業", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= LANDMARK_COSTS["遊園地"]
        ):
            return amusement_action
        if (
            winery_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            not me.landmarks.get("ショッピングモール") and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("貸金業", 0) >= 2 and
            me.cards.get("サンマ漁船", 0) >= 1
        ):
            return winery_action
        vineyard_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ブドウ園")
        if (
            mall_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            not me.landmarks.get("ショッピングモール") and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.cards.get("ピザ屋", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 1 and
            me.cards.get("改装屋", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 1 and
            me.coins >= LANDMARK_COSTS["ショッピングモール"]
        ):
            return mall_action
        if (
            vineyard_action in valid and
            not me.landmarks.get("ショッピングモール") and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.cards.get("貸金業", 0) >= 1 and
            me.coins >= CARD_DEF["ブドウ園"].cost
        ):
            return vineyard_action
        if (
            vineyard_action in valid and
            amusement_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            not me.landmarks.get("遊園地") and
            me.it_venture_coins >= 6 and
            me.cards.get("サンマ漁船", 0) >= 3 and
            me.cards.get("パン屋", 0) >= 7 and
            me.cards.get("ブドウ園", 0) >= 4 and
            me.cards.get("ワイナリー", 0) >= 6 and
            me.cards.get("出版社", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= LANDMARK_COSTS["遊園地"]
        ):
            return amusement_action
        if (
            vineyard_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= CARD_DEF["ブドウ園"].cost
        ):
            return vineyard_action
        if (
            it_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.cards.get("改装屋", 0) >= 1 and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.coins <= CARD_DEF["ITベンチャー"].cost
        ):
            return it_action
        ranch_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("牧場")
        renovation_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("改装屋")
        if (
            ranch_action in valid and
            renovation_action in valid and
            me.coins <= CARD_DEF["改装屋"].cost and
            me.it_venture_coins >= 6 and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("サンマ漁船", 0) >= 3 and
            me.cards.get("パン屋", 0) >= 7 and
            me.cards.get("ブドウ園", 0) >= 4 and
            me.cards.get("ワイナリー", 0) >= 6 and
            me.cards.get("出版社", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2
        ):
            return ranch_action
        renovation_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("改装屋")
        if (
            tuna_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.coins <= CARD_DEF["サンマ漁船"].cost and
            me.cards.get("ビジネスセンター", 0) >= 1 and
            me.cards.get("改装屋", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 3 and
            me.cards.get("サンマ漁船", 0) <= 1
        ):
            return tuna_action
        if (
            renovation_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.coins <= CARD_DEF["改装屋"].cost
        ):
            return renovation_action
        tuna_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("サンマ漁船")
        if (
            tuna_action in valid and
            me.landmarks.get("港") and
            me.coins <= CARD_DEF["サンマ漁船"].cost and
            me.cards.get("サンマ漁船", 0) == 0
        ):
            return tuna_action
        loan_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("貸金業")
        if (
            loan_action in valid and
            me.built_lm_count() == 0 and
            me.cards.get("貸金業", 0) == 0 and
            me.coins >= CARD_DEF["貸金業"].cost
        ):
            return loan_action

    if level == 'strong':
        vineyard_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ブドウ園")
        mall_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("ショッピングモール")
        harbor_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("港")
        amusement_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("遊園地")
        tower_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("電波塔")
        airport_action = ACT_BUY_LM_BASE + LANDMARK_ORDER.index("空港")
        mine_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("鉱山")
        furniture_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("家具工場")
        business_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ビジネスセンター")
        publisher_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("出版社")
        renovation_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("改装屋")
        cleaning_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("清掃業")
        pizza_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ピザ屋")
        winery_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ワイナリー")
        loan_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("貸金業")
        tuna_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("サンマ漁船")
        if (
            tower_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.landmarks.get("遊園地") and
            not me.landmarks.get("電波塔") and
            me.cards.get("ワイナリー", 0) >= 6 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 2 and
            me.cards.get("出版社", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= LANDMARK_COSTS["電波塔"]
        ):
            return tower_action
        if (
            airport_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.landmarks.get("遊園地") and
            me.landmarks.get("電波塔") and
            me.cards.get("ワイナリー", 0) >= 6 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 3 and
            me.cards.get("出版社", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= LANDMARK_COSTS["空港"]
        ):
            return airport_action
        if (
            amusement_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            not me.landmarks.get("遊園地") and
            me.cards.get("ビジネスセンター", 0) >= 1 and
            me.cards.get("出版社", 0) >= 1 and
            me.cards.get("ワイナリー", 0) >= 3 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("清掃業", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= LANDMARK_COSTS["遊園地"]
        ):
            return amusement_action
        if (
            pizza_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.coins <= CARD_DEF["ピザ屋"].cost and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("改装屋", 0) >= 1 and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("清掃業", 0) >= 1
        ):
            return pizza_action
        if (
            cleaning_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            opp.cards.get("貸金業", 0) >= 4
        ):
            return cleaning_action
        if (
            business_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.cards.get("ピザ屋", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("清掃業", 0) >= 1 and
            opp.cards.get("テレビ局", 0) >= 1
        ):
            return business_action
        if (
            winery_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ビジネスセンター", 0) >= 1 and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.cards.get("ピザ屋", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("清掃業", 0) >= 1 and
            (opp.cards.get("出版社", 0) == 0 or me.cards.get("ワイナリー", 0) < 2 or me.cards.get("出版社", 0) >= 1) and
            me.coins >= CARD_DEF["ワイナリー"].cost
        ):
            return winery_action
        if (
            harbor_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("ショッピングモール") and
            not me.landmarks.get("港") and
            me.cards.get("貸金業", 0) >= 3 and
            me.coins >= LANDMARK_COSTS["港"]
        ):
            return harbor_action
        if (
            loan_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("ショッピングモール") and
            not me.landmarks.get("港") and
            me.cards.get("貸金業", 0) >= 2
        ):
            return loan_action
        if (
            publisher_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ワイナリー", 0) >= 1 and
            me.cards.get("ビジネスセンター", 0) >= 1 and
            me.cards.get("サンマ漁船", 0) >= 1 and
            me.cards.get("ピザ屋", 0) >= 1 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("清掃業", 0) >= 1 and
            me.cards.get("ワイナリー", 0) >= 2 and
            opp.cards.get("出版社", 0) >= 1
        ):
            return publisher_action
        if (
            furniture_action in valid and
            mine_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.landmarks.get("遊園地") and
            me.landmarks.get("電波塔") and
            me.cards.get("ワイナリー", 0) >= 6 and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 3 and
            me.cards.get("出版社", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= CARD_DEF["家具工場"].cost
        ):
            return furniture_action
        if (
            mine_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("貸金業", 0) >= 2 and
            me.cards.get("ブドウ園", 0) >= 1
        ):
            return mine_action
        if (
            tuna_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.coins <= CARD_DEF["サンマ漁船"].cost and
            me.cards.get("ビジネスセンター", 0) >= 1 and
            me.cards.get("改装屋", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 3 and
            me.cards.get("サンマ漁船", 0) <= 1
        ):
            return tuna_action
        if (
            renovation_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("ブドウ園", 0) >= 2 and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2
        ):
            tuna_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("サンマ漁船")
            if tuna_action in valid and me.coins <= CARD_DEF["サンマ漁船"].cost + 1:
                return tuna_action
            return renovation_action
        if (
            vineyard_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.cards.get("鉱山", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins <= CARD_DEF["ブドウ園"].cost + 1
        ):
            return vineyard_action
        if (
            harbor_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("ショッピングモール") and
            not me.landmarks.get("港") and
            me.cards.get("ブドウ園", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2
        ):
            return harbor_action
        if (
            publisher_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            opp.cards.get("貸金業", 0) >= 4
        ):
            return publisher_action
        if (
            mall_action in valid and
            me.landmarks.get("駅") and
            not me.landmarks.get("港") and
            me.cards.get("ブドウ園", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= LANDMARK_COSTS["ショッピングモール"]
        ):
            return mall_action
        if (
            mall_action in valid and
            me.landmarks.get("駅") and
            not me.landmarks.get("ショッピングモール") and
            me.cards.get("貸金業", 0) >= 2 and
            me.coins >= LANDMARK_COSTS["ショッピングモール"]
        ):
            return mall_action
        if (
            loan_action in valid and
            me.landmarks.get("駅") and
            me.built_lm_count() == 1 and
            me.cards.get("貸金業", 0) >= 1 and
            me.coins >= CARD_DEF["貸金業"].cost
        ):
            return loan_action
        if (
            loan_action in valid and
            me.landmarks.get("駅") and
            not me.landmarks.get("港") and
            me.cards.get("ブドウ園", 0) >= 1 and
            me.cards.get("貸金業", 0) >= 1
        ):
            return loan_action
        if (
            vineyard_action in valid and
            me.landmarks.get("駅") and
            not me.landmarks.get("港") and
            me.cards.get("貸金業", 0) >= 1 and
            me.coins >= CARD_DEF["ブドウ園"].cost
        ):
            return vineyard_action

    for landmark_name in landmark_priority:
        if landmark_name not in lm_remaining:
            continue
        landmark_index = LANDMARK_ORDER.index(landmark_name)
        landmark_action = ACT_BUY_LM_BASE + landmark_index
        if landmark_action in valid:
            if level == 'strong' and landmark_name == "駅":
                return landmark_action
            if level == 'strong' and landmark_name == "ショッピングモール" and me.landmarks.get("駅"):
                return landmark_action
            if level == 'expert' and landmark_name in ("駅", "ショッピングモール", "港"):
                return landmark_action

    # expert: 次ランドマークを建てられる場合は優先
    if level == 'expert' and lm_remaining:
        next_lm = min(lm_remaining, key=lambda n: LANDMARK_COSTS[n])
        li  = LANDMARK_ORDER.index(next_lm)
        act = ACT_BUY_LM_BASE + li
        if act in valid:
            # 残りランドマーク1枚 or コイン余裕がある
            if len(lm_remaining) == 1 or me.coins >= LANDMARK_COSTS[next_lm] + 3:
                return act

    best_act, best_score = ACT_PASS, -1.0

    if level == 'normal':
        sushi_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("寿司屋")
        pizza_action = ACT_BUY_CARD_BASE + CARD_NAMES.index("ピザ屋")
        if (
            sushi_action in valid and
            pizza_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.it_venture_coins >= 2 and
            me.cards.get("ピザ屋", 0) >= 3 and
            me.cards.get("食品倉庫", 0) >= 1 and
            me.cards.get("清掃業", 0) >= 1
        ):
            return sushi_action
        if (
            sushi_action in valid and
            pizza_action in valid and
            me.landmarks.get("駅") and
            me.landmarks.get("港") and
            me.landmarks.get("ショッピングモール") and
            me.it_venture_coins >= 2 and
            me.cards.get("ピザ屋", 0) >= 3 and
            me.cards.get("食品倉庫", 0) >= 1
        ):
            return sushi_action

    # カードスコア
    for i, name in enumerate(CARD_NAMES):
        act = ACT_BUY_CARD_BASE + i
        if act not in valid:
            continue
        score = _strong_card_value(env, me, opp, name, level) if env is not None else _card_value(name)
        if score > best_score:
            best_score, best_act = score, act

    # ランドマーク（強固定ボーナス）
    for lm in lm_remaining:
        li  = LANDMARK_ORDER.index(lm)
        act = ACT_BUY_LM_BASE + li
        if act not in valid:
            continue
        if level == 'expert':
            lm_score = 4.0
        elif lm == "駅":
            lm_score = 3.8
        else:
            lm_score = 1.4
        if lm_score > best_score:
            best_score, best_act = lm_score, act

    return best_act
