"""Collect training episodes, sample opponents and weight pending transitions."""

import copy
import random
import time

import numpy as np

from .action_selection import _greedy_action, select_training_action
from .agent import RLAgent
from .encode import STATE_DIM_4P, action_mask, encode_state, encode_state_v2, state_dim_for_player_count
from .game_env import ACT_BC_BASE, ACT_BC_SIZE, MachikoroEnv
from .rewards import (
    _accrue_interturn_rewards, _compute_shaped_reward, _compute_terminal_reward,
    _reward_shaping_defaults, _terminal_reward_defaults,
)
from .target_selection import _apply_pending_target_choice


def _encode_for_agent(env: MachikoroEnv, agent: RLAgent) -> np.ndarray:
    if getattr(agent, "state_dim", state_dim_for_player_count(len(env.players))) == STATE_DIM_4P:
        return encode_state_v2(env)
    return encode_state(env)


def _new_episode():
    return {
        "states": [], "actions": [], "masks": [], "values": [], "rewards": [],
        "target_kinds": [], "target_slots": [], "target_masks": [], "exchanges": [],
        "log_probs": [],
    }


def _record_episode_step(episode, state, decision, reward):
    episode["states"].append(state)
    episode["actions"].append(decision.action)
    episode["exchanges"].append(decision.exchange)
    episode["masks"].append(decision.mask)
    episode["target_kinds"].append(decision.target_kind)
    episode["target_slots"].append(decision.target_slot)
    episode["target_masks"].append(decision.target_mask)
    episode["values"].append(float(decision.value))
    episode["log_probs"].append(decision.log_prob)
    episode["rewards"].append(reward)


def play_vs_random(agent: RLAgent, epsilon: float = 0.1,
                   opp_agent: RLAgent = None, max_steps: int = 3000, *,
                   env_factory=MachikoroEnv) -> dict:
    """
    エージェント vs 相手 で 1 ゲームを収集。
    エージェント席はゲームごとにランダム化し、その席のステップのみを
    エージェントバッファに積む。

    opp_agent=None  → ランダム対戦（P1 はランダム行動）
    opp_agent=agent → 過去モデルとの対戦（P1 は greedy）

    中間報酬: ランドマーク建設 +0.2
    終端報酬: 勝利 +1.0 / 敗北 -1.0
    """
    env = env_factory()
    agent_player = random.randint(0, 1)

    episode = _new_episode()
    for _ in range(max_steps):
        if env.done:
            break

        if env.current == agent_player:
            # ── エージェントのターン ──
            state = _encode_for_agent(env, agent)
            decision = select_training_action(env, agent.net, state, epsilon)
            action = decision.action

            lm_before = env.players[agent_player].built_lm_count()
            env.step(action)
            lm_after = env.players[agent_player].built_lm_count()

            _record_episode_step(episode, state, decision, 0.2 * (lm_after - lm_before))

        else:
            # ── 相手のターン ──
            if opp_agent is not None:
                opp_state = _encode_for_agent(env, opp_agent)
                _apply_pending_target_choice(env, opp_agent.net, opp_state, epsilon=0.0, greedy=True)
                opp_mask  = action_mask(env)
                opp_action = _greedy_action(opp_agent.net, opp_state, opp_mask)
                env.step(opp_action)
            else:
                env.step(random.choice(env.valid_actions()))

    if not episode["states"]:
        return {}

    episode["rewards"][-1] += 1.0 if env.winner == agent_player else -1.0
    _append_episode_to_agent(agent, episode)

    return {
        "winner": env.winner,
        "agent_player": agent_player,
        "turns":  env.turn_count,
    }


def _append_episode_to_agent(agent: RLAgent, episode):
    """Append complete episodes, preserving the bootstrap boundary on replay."""
    steps = len(episode["states"])
    if not steps:
        return
    for field in ("states", "actions", "masks", "values", "rewards"):
        getattr(agent, field).extend(episode[field])
    for field in ("target_kinds", "target_slots", "exchanges", "log_probs"):
        getattr(agent, field).extend(episode.get(field, [None] * steps))
    if "target_masks" in episode:
        agent.target_masks.extend(episode["target_masks"])
    else:
        slots = int(getattr(agent.net, "target_slots", 0) or 0)
        agent.target_masks.extend(np.zeros(slots, dtype=np.float32) for _ in range(steps))
    agent.next_values.extend(episode["values"][1:] + [0.0])
    agent.dones.extend([False] * (steps - 1) + [True])


def _replay_losing_episode(agent: RLAgent, episodes, winner, probability: float,
                           random_value=None) -> dict:
    """Append one complete losing episode, preserving its terminal boundary."""
    probability = min(max(float(probability), 0.0), 1.0)
    candidates = [
        episode for player, episode in episodes
        if winner is not None and player != winner and episode.get("states")
    ]
    if not candidates or probability <= 0:
        return {"episodes": 0, "steps": 0}
    draw = random.random() if random_value is None else float(random_value)
    if draw >= probability:
        return {"episodes": 0, "steps": 0}
    episode = random.choice(candidates) if len(candidates) > 1 else candidates[0]
    _append_episode_to_agent(agent, episode)
    return {"episodes": 1, "steps": len(episode["states"])}


def _has_trainable_target_transition(agent: RLAgent, index: int) -> bool:
    if int(getattr(agent.net, "target_slots", 0) or 0) <= 0:
        return False
    if index < 0 or index >= len(agent.rewards):
        return False
    target_kind = agent.target_kinds[index] if index < len(agent.target_kinds) else None
    target_slot = agent.target_slots[index] if index < len(agent.target_slots) else None
    target_mask = agent.target_masks[index] if index < len(agent.target_masks) else None
    if target_kind not in ("tv", "bc", "mover") or target_slot is None:
        return False
    if target_mask is None or len(target_mask) == 0 or int(np.sum(target_mask)) <= 0:
        return False
    head_name = "bc_target_head" if target_kind == "bc" else f"{target_kind}_target_head"
    return getattr(agent.net, head_name, None) is not None


def _oversample_weight(total: int, selected: int, target_ratio: float, max_multiplier: float) -> tuple[float, int]:
    if total <= 0 or selected <= 0 or target_ratio <= 0:
        return 1.0, 0
    target_ratio = min(max(float(target_ratio), 0.0), 0.95)
    if selected / total >= target_ratio:
        return 1.0, 0
    desired_extra = int(np.ceil((target_ratio * total - selected) / max(1.0 - target_ratio, 1e-9)))
    max_extra = max(0, int(np.ceil(selected * max(float(max_multiplier), 1.0))) - selected)
    desired_extra = min(desired_extra, max_extra)
    return 1.0 + desired_extra / selected, desired_extra


def _oversample_target_transitions(agent: RLAgent, target_ratio: float, max_multiplier: float = 4.0) -> int:
    """Configure target-head gradient weight without changing episode boundaries.

    Default training passes target_ratio=0. 2p models have target_slots=0, so this is a no-op
    even when the flag is accidentally enabled.
    """
    if target_ratio <= 0 or int(getattr(agent.net, "target_slots", 0) or 0) <= 0:
        return 0
    total = len(agent.rewards)
    if total <= 0:
        return 0
    target_count = sum(1 for index in range(total) if _has_trainable_target_transition(agent, index))
    if not target_count:
        return 0
    weight, desired_extra = _oversample_weight(total, target_count, target_ratio, max_multiplier)
    agent.target_loss_weight = weight
    return desired_extra


def _has_rare_pending_transition(agent: RLAgent, index: int) -> bool:
    if index < 0 or index >= len(agent.rewards) or index >= len(agent.actions):
        return False
    mask = agent.masks[index] if index < len(agent.masks) else None
    if mask is not None and len(mask) >= ACT_BC_BASE + ACT_BC_SIZE:
        if np.any(mask[ACT_BC_BASE:ACT_BC_BASE + ACT_BC_SIZE] > 0):
            return int(np.sum(mask)) > 1
    return False


def _oversample_rare_pending_transitions(agent: RLAgent, target_ratio: float, max_multiplier: float = 4.0) -> int:
    """Weight Business gate/give/take transitions without copying episode boundaries."""
    if target_ratio <= 0:
        return 0
    total = len(agent.rewards)
    if total <= 0:
        return 0
    rare_count = sum(1 for index in range(total) if _has_rare_pending_transition(agent, index))
    if not rare_count:
        return 0
    weight, desired_extra = _oversample_weight(total, rare_count, target_ratio, max_multiplier)
    agent.rare_pending_loss_weight = weight
    return desired_extra


def _is_training_win(info: dict) -> bool:
    winner = info.get("winner")
    return winner is not None and winner == info.get("agent_player")


def play_training_game(agent: RLAgent, epsilon: float = 0.1, opponent=None, max_steps: int = 3000,
                       reward_config=None, terminal_config=None, self_learn_both_sides: bool = False,
                       player_count: int = 2, debug_game_label: str = "",
                       debug_game_interval_seconds: float = 0.0,
                       loss_episode_replay_probability: float = 0.0, *,
                       env_factory=MachikoroEnv) -> dict:
    env = env_factory(player_count=player_count)
    agent_player = random.randrange(len(env.players))
    reward_config = reward_config or _reward_shaping_defaults()
    terminal_config = terminal_config or _terminal_reward_defaults()
    both_sides = bool(self_learn_both_sides and (opponent or {}).get("kind") == "self")
    debug_enabled = debug_game_interval_seconds and debug_game_interval_seconds > 0
    debug_started_at = time.time() if debug_enabled else 0.0
    debug_last_at = debug_started_at

    def maybe_print_debug_step(step_index: int):
        nonlocal debug_last_at
        if not debug_enabled:
            return
        now = time.time()
        if now - debug_last_at < debug_game_interval_seconds:
            return
        debug_last_at = now
        print(
            f"[debug-game {debug_game_label}] step={step_index + 1} "
            f"elapsed={now - debug_started_at:.1f}s turn={getattr(env, 'turn_count', '?')} "
            f"current={getattr(env, 'current', '?')} phase={getattr(env, 'phase', '?')} "
            f"buffer={len(getattr(agent, 'rewards', []))}",
            flush=True,
        )

    def collect_step(player, episode):
        state = _encode_for_agent(env, agent)
        decision = select_training_action(env, agent.net, state, epsilon)
        # Target selection can change the environment. Snapshot it after the choice.
        before_env = copy.deepcopy(env)
        env.step(decision.action)
        reward = _compute_shaped_reward(before_env, env, player, reward_config, action=decision.action)
        _record_episode_step(episode, state, decision, reward)
        return before_env

    if both_sides:
        episodes = [_new_episode() for _ in env.players]
        for step_i in range(max_steps):
            maybe_print_debug_step(step_i)
            if env.done:
                break

            player = env.current
            before_env = collect_step(player, episodes[player])
            _accrue_interturn_rewards(
                [episode["rewards"] for episode in episodes],
                before_env,
                env,
                player,
                reward_config,
            )

        recorded_steps = 0
        for player, episode in enumerate(episodes):
            if not episode["states"]:
                continue
            episode["rewards"][-1] += _compute_terminal_reward(env, player, terminal_config)
            recorded_steps += len(episode["states"])
            _append_episode_to_agent(agent, episode)

        replay = _replay_losing_episode(
            agent,
            list(enumerate(episodes)),
            env.winner,
            loss_episode_replay_probability,
        )

        if recorded_steps == 0:
            return {}

        return {
            "winner": env.winner,
            "agent_player": agent_player,
            "turns": env.turn_count,
            "opponent": "self",
            "self_both_sides": True,
            "recorded_steps": recorded_steps,
            "loss_replay_episodes": replay["episodes"],
            "loss_replay_steps": replay["steps"],
        }

    episode = _new_episode()
    for step_i in range(max_steps):
        maybe_print_debug_step(step_i)
        if env.done:
            break

        if env.current == agent_player:
            collect_step(agent_player, episode)
        else:
            before_env = copy.deepcopy(env)
            active_player = env.current
            env.step(_opponent_action(env, opponent))
            reward_lists = [
                episode["rewards"] if player == agent_player else []
                for player in range(len(env.players))
            ]
            _accrue_interturn_rewards(
                reward_lists,
                before_env,
                env,
                active_player,
                reward_config,
            )

    if not episode["states"]:
        return {}

    episode["rewards"][-1] += _compute_terminal_reward(env, agent_player, terminal_config)
    _append_episode_to_agent(agent, episode)
    replay = _replay_losing_episode(
        agent,
        [(agent_player, episode)],
        env.winner,
        loss_episode_replay_probability,
    )

    return {
        "winner": env.winner,
        "agent_player": agent_player,
        "turns": env.turn_count,
        "opponent": (opponent or {}).get("kind", "random"),
        "loss_replay_episodes": replay["episodes"],
        "loss_replay_steps": replay["steps"],
    }


def _parse_training_opponents(value):
    entries = []
    for part in (value or "").split(","):
        part = part.strip()
        if not part:
            continue
        kind, sep, weight_text = part.partition("=")
        kind = kind.strip()
        if kind not in ("random", "self", "pool", "weak", "normal", "strong", "expert"):
            continue
        if sep:
            try:
                weight = float(weight_text)
            except (TypeError, ValueError):
                continue
        else:
            weight = 1.0
        if weight <= 0:
            continue
        entries.append({"kind": kind, "weight": weight})
    return entries


def _choose_training_opponent(entries, pool_agents, current_agent=None):
    candidates = []
    for entry in entries or []:
        if entry.get("kind") == "pool" and not pool_agents:
            continue
        candidates.append(entry)
    if not candidates:
        return {"kind": "random"}
    total = sum(max(0.0, entry.get("weight", 0.0)) for entry in candidates)
    if total <= 0:
        return {"kind": "random"}
    pick = random.random() * total
    acc = 0.0
    for entry in candidates:
        acc += max(0.0, entry.get("weight", 0.0))
        if pick <= acc:
            if entry["kind"] == "pool":
                return {"kind": "pool", "agent": random.choice(pool_agents)}
            if entry["kind"] == "self":
                return {"kind": "self", "agent": current_agent}
            return {"kind": entry["kind"]}
    last = candidates[-1]
    if last["kind"] == "pool":
        return {"kind": "pool", "agent": random.choice(pool_agents)}
    if last["kind"] == "self":
        return {"kind": "self", "agent": current_agent}
    return {"kind": last["kind"]}


def _opponent_action(env, opponent):
    kind = (opponent or {}).get("kind", "random")
    if kind in ("pool", "self"):
        opp_agent = opponent.get("agent")
        opp_state = _encode_for_agent(env, opp_agent)
        _apply_pending_target_choice(env, opp_agent.net, opp_state, epsilon=0.0, greedy=True)
        opp_mask = action_mask(env)
        return _greedy_action(opp_agent.net, opp_state, opp_mask)
    if kind == "random":
        return int(random.choice(env.valid_actions()))
    from .heuristic import heuristic_action
    return int(heuristic_action(env, kind))


def _set_target_head_learning_rate(agent: RLAgent, learning_rate: float) -> int:
    rate = float(learning_rate or 0.0)
    if rate <= 0:
        return 0
    updated = 0
    for head in (
        getattr(agent.net, "tv_target_head", None),
        getattr(agent.net, "bc_target_head", None),
        getattr(agent.net, "mover_target_head", None),
    ):
        if head is None:
            continue
        head.lr = rate
        updated += 1
    return updated
