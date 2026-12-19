"""Fixed-policy, snapshot-pool and JS CPU evaluations for training runs."""

import json
import math
import os
import random
import subprocess

from .agent import RLAgent
from .cards import CARD_NAMES, LANDMARK_ORDER
from .checkpoints import _export_browser_checkpoint
from .game_env import MachikoroEnv, ACT_BUY_CARD_BASE, ACT_BUY_LM_BASE, ACT_PASS, PHASE_BUILD
from .js_eval_metrics import _validate_js_eval_opponents
from .training import _opponent_action


def eval_vs_random(agent: RLAgent, n_games: int = 200, max_steps: int = 3000, return_stats: bool = False):
    """エージェント対ランダムの勝率を評価（席はゲームごとにランダム）"""
    return _eval_against_opponent(
        agent,
        lambda env: int(random.choice(env.valid_actions())),
        n_games=n_games,
        max_steps=max_steps,
        return_stats=return_stats,
    )


def eval_vs_heuristic(agent: RLAgent, level: str, n_games: int = 50, max_steps: int = 3000, return_stats: bool = False):
    """エージェント対ヒューリスティック CPU の勝率を評価"""
    from .heuristic import heuristic_action
    return _eval_against_opponent(
        agent,
        lambda env: int(heuristic_action(env, level)),
        n_games=n_games,
        max_steps=max_steps,
        return_stats=return_stats,
    )


def eval_vs_pool(agent: RLAgent, pool_agents: list, n_games: int = 50, max_steps: int = 3000, return_stats: bool = False):
    """エージェント対プール内スナップショットの勝率を評価"""
    return _eval_against_opponent(
        agent,
        None,
        n_games=n_games if pool_agents else 0,
        max_steps=max_steps,
        return_stats=return_stats,
        pool_agents=pool_agents,
    )


def _empty_build_stats():
    return {
        "total": 0,
        "pass": 0,
        "cards": {},
        "landmarks": {},
    }


def _record_build_action(stats, action):
    if stats is None:
        return
    stats["total"] += 1
    if action == ACT_PASS:
        stats["pass"] += 1
        return
    if ACT_BUY_CARD_BASE <= action < ACT_BUY_LM_BASE:
        card_name = CARD_NAMES[action - ACT_BUY_CARD_BASE]
        stats["cards"][card_name] = stats["cards"].get(card_name, 0) + 1
        return
    if ACT_BUY_LM_BASE <= action < ACT_BUY_LM_BASE + len(LANDMARK_ORDER):
        landmark_name = LANDMARK_ORDER[action - ACT_BUY_LM_BASE]
        stats["landmarks"][landmark_name] = stats["landmarks"].get(landmark_name, 0) + 1


def _finalize_build_stats(stats):
    total = stats.get("total", 0) or 0
    top_cards = sorted(stats.get("cards", {}).items(), key=lambda item: (-item[1], item[0]))[:5]
    top_landmarks = sorted(stats.get("landmarks", {}).items(), key=lambda item: (-item[1], item[0]))[:5]
    return {
        "total": total,
        "pass": stats.get("pass", 0) or 0,
        "passRate": (stats.get("pass", 0) / total) if total > 0 else 0.0,
        "topCards": [{"name": name, "count": count} for name, count in top_cards],
        "topLandmarks": [{"name": name, "count": count} for name, count in top_landmarks],
    }


def _format_build_stats(label, stats):
    if not stats:
        return f"{label}=n/a"
    top_cards = ",".join(f"{entry['name']}x{entry['count']}" for entry in stats.get("topCards", [])) or "none"
    top_landmarks = ",".join(f"{entry['name']}x{entry['count']}" for entry in stats.get("topLandmarks", [])) or "none"
    return (
        f"{label}=pass{stats.get('passRate', 0.0):.0%}"
        f"({stats.get('pass', 0)}/{stats.get('total', 0)})"
        f" cards=[{top_cards}] landmarks=[{top_landmarks}]"
    )


def _eval_against_opponent(agent: RLAgent, opponent_selector, n_games: int = 50,
                           max_steps: int = 3000, return_stats: bool = False, *, pool_agents=None):
    build_stats = _empty_build_stats()
    opponent_build_stats = _empty_build_stats()
    wins = 0
    player = {"kind": "self", "agent": agent}
    for _ in range(n_games):
        # Pool selection must precede environment creation to preserve seeded traces.
        opponent = {"kind": "pool", "agent": random.choice(pool_agents)} if pool_agents else None
        env = MachikoroEnv()
        agent_player = random.randint(0, 1)
        for _ in range(max_steps):
            if env.done:
                break
            if env.current == agent_player:
                action = _opponent_action(env, player)
                stats = build_stats
            else:
                action = _opponent_action(env, opponent) if opponent else opponent_selector(env)
                stats = opponent_build_stats
            if action is not None and env.phase == PHASE_BUILD:
                _record_build_action(stats, action)
            env.step(action)
        if env.winner == agent_player:
            wins += 1
    win_rate = wins / n_games if n_games > 0 else float("nan")
    if not return_stats:
        return win_rate
    return {
        "winRate": win_rate,
        "buildStats": _finalize_build_stats(build_stats),
        "opponentBuildStats": _finalize_build_stats(opponent_build_stats),
    }


def format_rate(rate, decimals=1):
    return f"{rate:.{decimals}%}" if math.isfinite(rate) else "n/a"


def evaluate_opponents(agent, pool_agents, *, random_games, heuristic_games, pool_games,
                       max_steps, progress=None):
    """Run periodic and final evaluations in the same random-number order."""
    rnd = eval_vs_random(agent, random_games, max_steps=max_steps, return_stats=True)
    if progress:
        progress(f"最終評価進捗: random完了 ({format_rate(rnd['winRate'])})")
    weak = eval_vs_heuristic(agent, "weak", heuristic_games, max_steps=max_steps, return_stats=True)
    if progress:
        progress(f"最終評価進捗: weak完了 ({format_rate(weak['winRate'])})")
    normal = eval_vs_heuristic(agent, "normal", heuristic_games, max_steps=max_steps, return_stats=True)
    if progress:
        progress(f"最終評価進捗: normal完了 ({format_rate(normal['winRate'])})")
    strong = eval_vs_heuristic(agent, "strong", heuristic_games, max_steps=max_steps)
    expert = eval_vs_heuristic(agent, "expert", heuristic_games, max_steps=max_steps)
    pool = eval_vs_pool(agent, pool_agents, pool_games, max_steps=max_steps)
    if progress:
        progress("最終評価進捗: strong/expert/pool完了")
    rates = (rnd["winRate"], weak["winRate"], normal["winRate"], strong, expert, pool)
    return rates, {"rnd": rnd, "weak": weak, "nrm": normal}


def format_evaluation_builds(results, field):
    return " ".join(_format_build_stats(label, result[field]) for label, result in results.items())


def eval_vs_js_cpu(model_path, opponents, games=10, max_steps=5000, lineups=None):
    lineups = lineups or []
    if games <= 0 or (not opponents and not lineups):
        return []
    _validate_js_eval_opponents(opponents, lineups)
    browser_path = model_path + ".browser.json"
    _export_browser_checkpoint(model_path, browser_path)
    command = [
        "node",
        os.path.join("scripts", "eval-rl-vs-js.js"),
        "--model", browser_path,
        "--games", str(games),
        "--max-steps", str(max_steps),
        "--format", "json",
    ]
    if lineups:
        command.extend(["--lineups", ";".join(",".join(lineup) for lineup in lineups)])
    else:
        command.extend(["--opponents", ",".join(opponents)])
    result = subprocess.run(
        command,
        cwd=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout)
