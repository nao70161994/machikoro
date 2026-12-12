"""Reward shaping and terminal scoring shared by RL training modes."""

import numpy as np

from .game_env import (
    ACT_BUY_CARD_BASE, ACT_BUY_LM_BASE, ACT_PASS, ACT_RENO_BASE, PHASE_BUILD,
)
from .cards import (
    NUM_CARDS, CARD_NAMES, CARD_DEF, LANDMARK_ORDER, LANDMARK_COSTS,
    BLUE, GREEN, RED, PURPLE, FISHERY, HARBOR, HARBOR_RED, TUNA, LM_HARBOR,
)


def _player_asset_value(player) -> float:
    card_value = sum(
        player.cards.get(name, 0) * CARD_DEF[name].cost
        for name in CARD_NAMES
    )
    return float(card_value + _landmark_asset_value(player))


def _landmark_asset_value(player) -> float:
    landmark_value = sum(
        LANDMARK_COSTS[name]
        for name in LANDMARK_ORDER
        if player.landmarks.get(name)
    )
    return float(landmark_value)


def _reward_shaping_defaults() -> dict:
    return {
        "coin": 0.0,
        "opp_coin": 0.0,
        "asset": 0.0,
        "opp_asset": 0.0,
        "landmark": 0.2,
        "opp_landmark": 0.0,
        "interaction_build": 0.0,
        "harbor_build": 0.0,
        "engine_build": 0.0,
        "build_pass_affordable_penalty": 0.0,
        "clip": 0.3,
    }


def _reward_training_metadata(reward_config: dict, terminal_config: dict,
                              curriculum_config=None) -> dict:
    metadata = {
        "rewardAccrualVersion": 2,
        "rewardAccrualMethod": "between-own-decisions-v2",
        "rewardConfigSchemaVersion": 2,
        "rewardConfig": dict(reward_config),
        "terminalConfig": dict(terminal_config),
    }
    if curriculum_config is not None:
        metadata["curriculumConfig"] = dict(curriculum_config)
    return metadata


def _terminal_reward_defaults() -> dict:
    return {
        "win": 1.0,
        "loss": -1.0,
        "draw": -1.0,
        "landmark_diff": 0.0,
        "landmark_value_diff": 0.0,
        "asset_diff": 0.0,
        "coin_diff": 0.0,
        "diff_clip": 30.0,
        "airport_progress": 0.0,
        "airport_progress_clip": 30.0,
    }


def _is_affordable_build_pass(env, agent_player: int, action) -> bool:
    if action != ACT_PASS:
        return False
    if env.phase != PHASE_BUILD or env.current != agent_player:
        return False
    for valid_action in env.valid_actions():
        if ACT_BUY_CARD_BASE <= valid_action < ACT_BUY_CARD_BASE + NUM_CARDS:
            return True
        if ACT_BUY_LM_BASE <= valid_action < ACT_BUY_LM_BASE + len(LANDMARK_ORDER):
            return True
    return False


def _compute_shaped_reward(env_before, env_after, agent_player: int, config: dict, action=None) -> float:
    before_me = env_before.players[agent_player]
    after_me = env_after.players[agent_player]
    opponents = [i for i in range(len(env_after.players)) if i != agent_player]

    my_coin_delta = after_me.coins - before_me.coins
    opp_coin_delta = sum(
        env_after.players[i].coins - env_before.players[i].coins
        for i in opponents
    )
    my_asset_delta = _player_asset_value(after_me) - _player_asset_value(before_me)
    opp_asset_delta = sum(
        _player_asset_value(env_after.players[i]) - _player_asset_value(env_before.players[i])
        for i in opponents
    )
    my_landmark_delta = after_me.built_lm_count() - before_me.built_lm_count()
    opp_landmark_delta = sum(
        env_after.players[i].built_lm_count() - env_before.players[i].built_lm_count()
        for i in opponents
    )

    is_renovation_destroy = (
        action is not None
        and ACT_RENO_BASE <= action < ACT_RENO_BASE + len(LANDMARK_ORDER)
        and my_landmark_delta < 0
    )
    if is_renovation_destroy:
        # 改装屋の解体収入を中間報酬で褒めると、破壊→再建設の報酬ループになる。
        my_coin_delta = min(my_coin_delta, 0)
        my_asset_delta = min(my_asset_delta, 0)

    reward = 0.0
    reward += config.get("coin", 0.0) * my_coin_delta
    reward -= config.get("opp_coin", 0.0) * opp_coin_delta
    reward += config.get("asset", 0.0) * my_asset_delta
    reward -= config.get("opp_asset", 0.0) * opp_asset_delta
    reward += config.get("landmark", 0.0) * my_landmark_delta
    reward -= config.get("opp_landmark", 0.0) * opp_landmark_delta
    if action is not None and ACT_BUY_CARD_BASE <= action < ACT_BUY_CARD_BASE + NUM_CARDS:
        card_name = CARD_NAMES[action - ACT_BUY_CARD_BASE]
        card = CARD_DEF[card_name]
        card_built = after_me.cards.get(card_name, 0) > before_me.cards.get(card_name, 0)
        if card_built:
            if card.color in (RED, PURPLE):
                reward += config.get("interaction_build", 0.0)
            if card.category == FISHERY or card.effect in (HARBOR, HARBOR_RED, TUNA):
                reward += config.get("harbor_build", 0.0)
            if card.color in (BLUE, GREEN):
                reward += config.get("engine_build", 0.0)
    elif action == ACT_BUY_LM_BASE + LANDMARK_ORDER.index(LM_HARBOR):
        if after_me.landmarks.get(LM_HARBOR) and not before_me.landmarks.get(LM_HARBOR):
            reward += config.get("harbor_build", 0.0)
    if _is_affordable_build_pass(env_before, agent_player, action):
        reward -= config.get("build_pass_affordable_penalty", 0.0)

    clip = config.get("clip", 0.0)
    if clip and clip > 0:
        reward = float(np.clip(reward, -clip, clip))
    return float(reward)


def _accrue_interturn_rewards(reward_lists, env_before, env_after,
                              active_player: int, config: dict) -> None:
    """Credit state changes between a player's decisions to its last action."""
    for player, rewards in enumerate(reward_lists):
        if player == active_player or not rewards:
            continue
        rewards[-1] += _compute_shaped_reward(
            env_before, env_after, player, config, action=None
        )


def _compute_terminal_reward(env, agent_player: int, config: dict) -> float:
    if env.winner == agent_player:
        reward = config.get("win", 1.0)
    elif env.winner is None:
        reward = config.get("draw", -1.0)
    else:
        reward = config.get("loss", -1.0)

    me = env.players[agent_player]
    opponents = [player for index, player in enumerate(env.players) if index != agent_player]
    best_opp = max(opponents, key=lambda player: (
        _landmark_asset_value(player),
        _player_asset_value(player),
        player.coins,
    ))
    diff_clip = config.get("diff_clip", 0.0)

    landmark_diff = me.built_lm_count() - best_opp.built_lm_count()
    landmark_value_diff = _landmark_asset_value(me) - _landmark_asset_value(best_opp)
    asset_diff = _player_asset_value(me) - _player_asset_value(best_opp)
    coin_diff = me.coins - best_opp.coins
    if diff_clip and diff_clip > 0:
        asset_diff = float(np.clip(asset_diff, -diff_clip, diff_clip))
        coin_diff = float(np.clip(coin_diff, -diff_clip, diff_clip))

    reward += config.get("landmark_diff", 0.0) * landmark_diff
    reward += config.get("landmark_value_diff", 0.0) * landmark_value_diff
    reward += config.get("asset_diff", 0.0) * asset_diff
    reward += config.get("coin_diff", 0.0) * coin_diff
    airport_progress_weight = config.get("airport_progress", 0.0)
    if airport_progress_weight and airport_progress_weight > 0 and not me.landmarks.get("空港"):
        airport_progress = max(0.0, min(float(me.coins), float(LANDMARK_COSTS["空港"])))
        airport_progress_clip = config.get("airport_progress_clip", 0.0)
        if airport_progress_clip and airport_progress_clip > 0:
            airport_progress = float(np.clip(airport_progress, 0.0, airport_progress_clip))
        reward += airport_progress_weight * airport_progress
    return float(reward)
