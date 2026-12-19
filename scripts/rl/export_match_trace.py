#!/usr/bin/env python3
"""Export one Python-side RL match trace as JSON for JS divergence checks."""

import argparse
from contextlib import closing, nullcontext
import json
import os
import random

import numpy as np

from .agent import RLAgent
from .cards import CARD_NAMES, LANDMARK_ORDER, NUM_CARDS
from .encode import action_mask, encode_for_agent as _encode_for_agent
from .export_debug_fixture import PENDING_ACTION_BY_FIELD
from .js_cpu_oracle import JsCpuOracle, env_to_js_state
from .game_env import (
    ACT_BC_BASE,
    ACT_BC_SIZE,
    ACT_BUY_CARD_BASE,
    ACT_BUY_LM_BASE,
    ACT_CLEAN_BASE,
    ACT_HARBOR_NO,
    ACT_HARBOR_YES,
    ACT_IT_SAVE,
    ACT_IT_SKIP,
    ACT_KEEP,
    ACT_MOVER_BASE,
    ACT_PASS,
    PHASE_PENDING,
    ACT_RENO_BASE,
    ACT_REROLL,
    ACT_ROLL1,
    ACT_ROLL2,
    ACT_TV_TARGET,
    MachikoroEnv,
)
from .heuristic import heuristic_action
from .js_eval_metrics import validate_rl_lineup
from .target_selection import _apply_pending_target_choice
from .action_selection import _greedy_action


def _serialize_env_setup(env):
    """Preserve historical trace keys while sharing the full JS oracle state."""
    state = env_to_js_state(env)
    state["current"] = state.pop("currentPlayerIndex")
    state["lastDice"] = state.pop("lastDiceResult")
    for entry in state["pendingActions"]:
        entry["action"] = PENDING_ACTION_BY_FIELD[entry["field"]]
    return state


def _normalize_model_path(path_text):
    return path_text[:-4] if path_text.endswith(".npz") else path_text


def _infer_hidden_size(model_path):
    checkpoint_path = _normalize_model_path(model_path) + ".npz"
    with np.load(checkpoint_path) as data:
        return int(data["shared_0_b"].shape[0])


def _infer_state_dim(model_path):
    checkpoint_path = _normalize_model_path(model_path) + ".npz"
    with np.load(checkpoint_path) as data:
        return int(data["shared_0_W"].shape[0])


def _action_label(action):
    if action == ACT_ROLL1:
        return "ROLL1"
    if action == ACT_ROLL2:
        return "ROLL2"
    if action == ACT_KEEP:
        return "KEEP"
    if action == ACT_REROLL:
        return "REROLL"
    if action == ACT_HARBOR_YES:
        return "HARBOR_YES"
    if action == ACT_HARBOR_NO:
        return "HARBOR_NO"
    if action == ACT_IT_SAVE:
        return "IT_SAVE"
    if action == ACT_IT_SKIP:
        return "IT_SKIP"
    if action == ACT_TV_TARGET:
        return "TV_TARGET"
    if ACT_BC_BASE <= action < ACT_BC_BASE + ACT_BC_SIZE:
        combo = action - ACT_BC_BASE
        give_index = combo // NUM_CARDS
        take_index = combo % NUM_CARDS
        return f"BUSINESS:{CARD_NAMES[give_index]}->{CARD_NAMES[take_index]}"
    if ACT_CLEAN_BASE <= action < ACT_CLEAN_BASE + NUM_CARDS:
        return f"CLEAN:{CARD_NAMES[action - ACT_CLEAN_BASE]}"
    if ACT_MOVER_BASE <= action < ACT_MOVER_BASE + NUM_CARDS:
        return f"MOVER:{CARD_NAMES[action - ACT_MOVER_BASE]}"
    if ACT_RENO_BASE <= action < ACT_RENO_BASE + len(LANDMARK_ORDER):
        return f"RENO:{LANDMARK_ORDER[action - ACT_RENO_BASE]}"
    if ACT_BUY_CARD_BASE <= action < ACT_BUY_LM_BASE:
        return f"BUY_CARD:{CARD_NAMES[action - ACT_BUY_CARD_BASE]}"
    if ACT_BUY_LM_BASE <= action < ACT_BUY_LM_BASE + len(LANDMARK_ORDER):
        return f"BUY_LM:{LANDMARK_ORDER[action - ACT_BUY_LM_BASE]}"
    if action == ACT_PASS:
        return "PASS"
    return f"ACTION:{action}"


def _legal_actions(env, agent=None):
    # selfplay.listLegalActions は交換相手を選ぶヘッドがある場合だけ候補をその席に絞る。
    net = getattr(agent, "net", None)
    has_business_target = (getattr(net, "bc_target_head", None) is not None
                           and getattr(net, "target_slots", 0) > 0)
    actions = env.valid_actions(all_business_targets=not has_business_target)
    return [{"action": int(action), "label": _action_label(int(action))} for action in actions]


def _trace_entry(env, actor_difficulty, action, include_state, roll_cursor=0, agent=None):
    target_index = None
    if env.phase == PHASE_PENDING and action != ACT_PASS and env._pending_target_kind() is not None:
        target_index = int(env._pending_target_index(action))
    entry = {
        "actorIndex": env.current,
        "actorDifficulty": actor_difficulty,
        "before": _serialize_env_setup(env),
        "legalActions": _legal_actions(env, agent),
        "chosenAction": {
            "action": int(action),
            "label": _action_label(int(action)),
        },
        "rollsUsed": [],
        "rollCursor": int(roll_cursor),
    }
    if target_index is not None:
        entry["chosenAction"]["targetIndex"] = target_index
    if include_state:
        entry["state"] = _encode_for_agent(env, agent).astype(float).tolist()
        entry["mask"] = action_mask(env).astype(int).tolist()
    return entry


def _build_lineup(opponent, rl_seat, lineup=None):
    if lineup:
        validate_rl_lineup(lineup)
        return list(lineup)
    return [opponent, "rl"] if rl_seat == "second" else ["rl", opponent]


def export_match_trace(model_path, opponent="strong", seed=1, max_steps=5000, rl_seat="first", rolls=None, lineup=None):
    random.seed(seed)
    np.random.seed(seed)

    players = _build_lineup(opponent, rl_seat, lineup=lineup)
    hidden_size = _infer_hidden_size(model_path)
    state_dim = _infer_state_dim(model_path)
    agent = RLAgent(hidden=hidden_size, lr=0.001, state_dim=state_dim)
    agent.load(_normalize_model_path(model_path))

    env = MachikoroEnv(player_count=len(players))
    roll_queue = list(rolls or [])
    if roll_queue:
        def _roll():
            if not roll_queue:
                raise RuntimeError("roll sequence exhausted")
            return int(roll_queue.pop(0))
        env._roll = _roll

    # Selfplay shares one RNG across CPU seats. The training heuristic instead
    # samples weak actions in Python and can fall back if the oracle fails.
    use_oracle = os.environ.get("MACHIKORO_RL_JS_CPU_ORACLE") == "1" and any(p != "rl" for p in players)
    with closing(JsCpuOracle(trace_seed=seed)) if use_oracle else nullcontext() as oracle:
        choose_cpu_action = oracle.action if oracle is not None else heuristic_action
        trace = _play_trace(env, players, agent, max_steps, rolls, roll_queue, choose_cpu_action)

    return {
        "source": "python",
        "opponent": opponent if len(players) == 2 else "+".join(players),
        "seed": seed,
        "maxSteps": max_steps,
        "rlSeat": rl_seat,
        "rolls": list(rolls or []),
        "players": players,
        "winnerIndex": env.winner if env.winner is not None else -1,
        "winnerDifficulty": players[env.winner] if env.winner is not None else None,
        "turns": env.turn_count,
        "exhausted": env.winner is None,
        "trace": trace,
        "finalState": _serialize_env_setup(env),
    }


def _play_trace(env, players, agent, max_steps, rolls, roll_queue, choose_cpu_action):
    trace = []
    roll_cursor = 0
    for _ in range(max_steps):
        if env.done:
            break
        actor_difficulty = players[env.current]
        if actor_difficulty == "rl":
            state = _encode_for_agent(env, agent)
            _apply_pending_target_choice(env, agent.net, state, epsilon=0.0, greedy=True)
            mask = action_mask(env)
            action = _greedy_action(agent.net, state, mask)
            entry = _trace_entry(env, "rl", action, include_state=True, roll_cursor=roll_cursor, agent=agent)
        else:
            action = int(choose_cpu_action(env, actor_difficulty))
            entry = _trace_entry(env, actor_difficulty, action, include_state=False, roll_cursor=roll_cursor)
        roll_start = len(roll_queue) if roll_queue is not None else None
        env.step(action)
        if roll_start is not None:
            used_count = max(0, roll_start - len(roll_queue))
            entry["rollsUsed"] = list((rolls or [])[roll_cursor:roll_cursor + used_count])
            roll_cursor += used_count
        entry["after"] = _serialize_env_setup(env)
        trace.append(entry)
    return trace


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Export one Python-side RL match trace as JSON.")
    parser.add_argument("--model", required=True, help="checkpoint path with or without .npz")
    parser.add_argument("--opponent", default="strong", choices=("weak", "normal", "strong", "expert"))
    parser.add_argument("--lineup", help="comma-separated lineup including rl, e.g. rl,weak,normal,strong")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--max-steps", type=int, default=5000)
    parser.add_argument("--rl-seat", default="first", choices=("first", "second"))
    parser.add_argument("--rolls", default="", help="comma-separated deterministic die sequence")
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    print(json.dumps(
        export_match_trace(
            model_path=args.model,
            opponent=args.opponent,
            seed=args.seed,
            max_steps=args.max_steps,
            rl_seat=args.rl_seat,
            rolls=[int(value) for value in args.rolls.split(",") if value],
            lineup=[value.strip() for value in args.lineup.split(",")] if args.lineup is not None else None,
        ),
        ensure_ascii=False,
    ))


if __name__ == "__main__":
    main()
