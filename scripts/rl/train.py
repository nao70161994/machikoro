#!/usr/bin/env python3
# train.py - 学習、評価、チェックポイントの進行管理（GAE Actor-Critic）
#
# 使い方:
#   python -m scripts.rl.train
#   python -m scripts.rl.train --games 30000 --eval-every 1000
#
# 学習済みモデルは models/rl_model/ に保存される。

import copy
import json
import os
import subprocess
import sys
import random
import time
from datetime import datetime
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.abspath(__file__)
))))

# Keep existing train imports available to scripts and regression tests.
from scripts.rl import checkpoints as _checkpoints, curriculum, training
from scripts.rl.action_selection import (
    _select_action, _greedy_action, select_training_action, business_distribution,
    business_gradients, gate_probabilities,
)
from scripts.rl.agent import RLAgent
from scripts.rl.cards import (
    NUM_CARDS, CARD_NAMES, CARD_INDEX, CARD_DEF, LANDMARK_ORDER, LANDMARK_COSTS, BLUE, GREEN,
    RED, PURPLE, FISHERY, HARBOR, HARBOR_RED, TUNA, LM_HARBOR,
)
from scripts.rl.checkpoints import (
    _ensure_parent_dir, _fallback_checkpoint_score, _copy_checkpoint,
    _checkpoint_model_base_path, _checkpoint_npz_path, _load_agent_checkpoint,
    _ranked_checkpoint_path, _candidate_checkpoint_path, _valid_checkpoint_score,
    _last_candidate_game, _load_ranked_checkpoints, _ranked_checkpoint_source,
    _update_top_checkpoints, _best_checkpoint_browser_path, _best_checkpoint_artifact_paths,
    _checkpoint_digest, _commit_checkpoint_ranking, _write_best_checkpoint_metadata,
    _write_checkpoint_json,
)
from scripts.rl.curriculum import (
    _train_imitation_step, _replace_curriculum_cards, _format_pending_curriculum_stats,
    _format_imitation_stats, _safe_ratio,
)
from scripts.rl.encode import (
    encode_state, encode_state_v2, action_mask, state_dim_for_player_count, STATE_DIM_4P,
)
from scripts.rl.evaluation import (
    eval_vs_random, eval_vs_heuristic, eval_vs_pool, eval_vs_js_cpu, _empty_build_stats,
    _record_build_action, _finalize_build_stats, _format_build_stats, _eval_against_opponent,
    evaluate_opponents, format_evaluation_builds, format_rate,
)
from scripts.rl.export_model import export_checkpoint
from scripts.rl.game_env import (
    MachikoroEnv, NUM_ACTIONS, ACT_BC_BASE, ACT_BC_SIZE, ACT_TV_TARGET, ACT_MOVER_BASE,
    ACT_RENO_BASE, ACT_BUY_CARD_BASE, ACT_BUY_LM_BASE, ACT_PASS, PHASE_PENDING, PHASE_BUILD,
)
from scripts.rl.js_eval_metrics import (
    _parse_js_eval_lineups, _validate_js_eval_opponents, _score_js_entries,
    validate_ranking_lineups, _format_js_eval_summary, summarize_js_entry,
)
from scripts.rl.model_files import MODEL_DIR
from scripts.rl.network import SchemaVersionError
from scripts.rl.rewards import (
    _player_asset_value, _landmark_asset_value, _reward_shaping_defaults,
    _reward_training_metadata, _terminal_reward_defaults, _is_affordable_build_pass,
    _compute_shaped_reward, _accrue_interturn_rewards, _compute_terminal_reward,
)
from scripts.rl.target_selection import (
    _apply_pending_target_choice, _pending_target_kind, _target_slot_mask,
    _train_target_imitation_step, masked_probabilities,
)
from scripts.rl.training import (
    _encode_for_agent, _new_episode, _record_episode_step, _append_episode_to_agent,
    _replay_losing_episode, _has_trainable_target_transition, _oversample_weight,
    _oversample_target_transitions, _has_rare_pending_transition,
    _oversample_rare_pending_transitions, _is_training_win, _parse_training_opponents,
    _choose_training_opponent, _opponent_action, _set_target_head_learning_rate,
)
from scripts.rl.training_metrics import (
    BatchMetrics, _append_metrics_csv, _build_metrics_rows, _build_metrics_summary_command,
    _extract_summary_run_context, _load_summary_excerpt, _write_metrics_summary,
)
from scripts.rl.training_options import build_parser, training_configs


# Resolve injectable teachers and environments when each training stage starts.


def play_vs_random(agent: RLAgent, epsilon: float = 0.1,
                   opp_agent: RLAgent = None, max_steps: int = 3000) -> dict:
    return training.play_vs_random(agent, epsilon, opp_agent, max_steps, env_factory=MachikoroEnv)


def play_training_game(agent: RLAgent, epsilon: float = 0.1, opponent=None, max_steps: int = 3000,
                       reward_config=None, terminal_config=None, self_learn_both_sides: bool = False,
                       player_count: int = 2, debug_game_label: str = "",
                       debug_game_interval_seconds: float = 0.0,
                       loss_episode_replay_probability: float = 0.0) -> dict:
    return training.play_training_game(
        agent, epsilon, opponent, max_steps, reward_config, terminal_config,
        self_learn_both_sides, player_count, debug_game_label,
        debug_game_interval_seconds, loss_episode_replay_probability,
        env_factory=MachikoroEnv,
    )


def _configure_pending_curriculum_env(sample_index: int, player_count: int):
    return curriculum._configure_pending_curriculum_env(sample_index, player_count, env_factory=MachikoroEnv)


def run_pending_curriculum(agent: RLAgent, samples: int,
                           player_count_range: tuple[int, int],
                           head_learning_rate: float = 0.0,
                           player_counts=None) -> dict:
    return curriculum.run_pending_curriculum(
        agent, samples, player_count_range, head_learning_rate, player_counts,
        configure_env=_configure_pending_curriculum_env, train_step=_train_imitation_step,
    )


def run_imitation_pretraining(
    agent: RLAgent,
    games: int,
    opponents,
    max_steps: int = 1200,
    progress_every: int = 0,
    progress_callback=None,
) -> dict:
    return curriculum.run_imitation_pretraining(
        agent, games, opponents, max_steps, progress_every, progress_callback,
        env_factory=MachikoroEnv, train_step=_train_imitation_step,
    )


def _parse_csv_list(value):
    return [item for item in (value or '').split(',') if item]


def _sanitize_run_label_part(value):
    text = str(value)
    chars = []
    for ch in text:
        if ch.isalnum() or ch in ('-', '_', '.'):
            chars.append(ch)
        else:
            chars.append('_')
    return ''.join(chars).strip('_')


def _make_run_label(args, now=None, process_id=None):
    if getattr(args, "run_label", ""):
        return args.run_label
    now = now or datetime.now()
    timestamp = now.strftime("%Y%m%d-%H%M%S-%f")
    process_id = os.getpid() if process_id is None else process_id
    parts = [
        timestamp,
        f"p{process_id}",
        f"h{getattr(args, 'hidden', 'na')}",
        f"lr{_sanitize_run_label_part(getattr(args, 'lr', 'na'))}",
        f"ev{getattr(args, 'eval_every', 'na')}",
    ]
    js_eval_games = getattr(args, 'js_eval_games', 0)
    if js_eval_games:
        parts.append(f"js{js_eval_games}")
    return "-".join(parts)


def _resolve_run_model_path(run_label, configured_path=""):
    if configured_path:
        path = str(configured_path)
        return path[:-4] if path.endswith(".npz") else path
    safe_label = _sanitize_run_label_part(run_label)
    if not safe_label:
        raise ValueError("run label must contain at least one safe path character")
    return os.path.join(MODEL_DIR, "runs", safe_label, "model")


# Resolve the browser writer at call time, including recovery after interrupted publication.
def _export_browser_checkpoint(src_model_path, dst_browser_path):
    return _checkpoints._export_browser_checkpoint(src_model_path, dst_browser_path, exporter=export_checkpoint)


def _save_final_checkpoint(agent, model_path, top_checkpoints, *, restore_best):
    return _checkpoints._save_final_checkpoint(
        agent, model_path, top_checkpoints, restore_best=restore_best,
        export_browser_checkpoint=_export_browser_checkpoint,
    )


def _publish_checkpoint_ranking(base_path, entries, summary_path, run_index, config_index):
    return _checkpoints._publish_checkpoint_ranking(
        base_path, entries, summary_path, run_index, config_index,
        export_browser_checkpoint=_export_browser_checkpoint,
    )


def _save_progress_checkpoint(agent, model_path, game_i, run_label="", trained_through_game=None,
                              training_metadata=None):
    """Persist the latest trainable and browser checkpoints without running evaluation."""
    return _checkpoints._save_progress_checkpoint(
        agent, model_path, game_i, run_label, trained_through_game, training_metadata,
        export_browser_checkpoint=_export_browser_checkpoint,
    )


def _resolve_player_count_range(player_count: int = 2, player_count_min=None, player_count_max=None) -> tuple[int, int]:
    fixed = max(2, min(int(player_count or 2), 10))
    if player_count_min is None and player_count_max is None:
        return fixed, fixed
    if player_count_min is None:
        min_count = fixed
        max_count = max(2, min(int(player_count_max or fixed), 10))
    elif player_count_max is None:
        min_count = max_count = max(2, min(int(player_count_min or fixed), 10))
    else:
        min_count = max(2, min(int(player_count_min or fixed), 10))
        max_count = max(2, min(int(player_count_max or fixed), 10))
    if min_count > max_count:
        min_count, max_count = max_count, min_count
    return min_count, max_count


def _sample_player_count(player_count_range: tuple[int, int]) -> int:
    min_count, max_count = player_count_range
    if min_count >= max_count:
        return min_count
    return random.randint(min_count, max_count)


def _resolve_player_count_choices(value: str, player_count_range: tuple[int, int]) -> tuple[int, ...]:
    text = str(value or "").strip()
    if not text:
        min_count, max_count = player_count_range
        return tuple(range(min_count, max_count + 1))
    choices = []
    for token in text.split(","):
        stripped = token.strip()
        if not stripped:
            continue
        try:
            count = int(stripped)
        except ValueError as exc:
            raise ValueError(f"invalid player count: {stripped}") from exc
        if not 2 <= count <= 10:
            raise ValueError(f"player count must be 2..10: {count}")
        if count not in choices:
            choices.append(count)
    if not choices:
        raise ValueError("player counts must not be empty")
    return tuple(choices)


def _sample_player_count_choices(player_counts: tuple[int, ...]) -> int:
    if not player_counts:
        raise ValueError("player counts must not be empty")
    return int(random.choice(player_counts))


def _state_dim_for_player_count_range(player_count_range: tuple[int, int]) -> int:
    return state_dim_for_player_count(player_count_range[1])


def _target_slots_for_player_count_range(player_count_range: tuple[int, int]) -> int:
    if player_count_range[1] <= 2:
        return 0
    return min(3, max(0, player_count_range[1] - 1))


def main():
    parser = build_parser()
    args = parser.parse_args()
    args.run_label = _make_run_label(args)
    if args.js_cpu_oracle:
        args.cpu_opponent_impl = "js-oracle"
    if args.cpu_opponent_impl == "js-oracle":
        os.environ["MACHIKORO_RL_JS_CPU_ORACLE"] = "1"
    else:
        os.environ.pop("MACHIKORO_RL_JS_CPU_ORACLE", None)
    if args.seed is not None:
        random.seed(args.seed)
        np.random.seed(args.seed)

    player_count_range = _resolve_player_count_range(args.player_count, args.player_count_min, args.player_count_max)
    try:
        player_count_choices = _resolve_player_count_choices(args.player_counts, player_count_range)
    except ValueError as exc:
        parser.error(str(exc))
    if args.player_counts:
        player_count_range = (min(player_count_choices), max(player_count_choices))
    args.player_count = player_count_range[0] if player_count_range[0] == player_count_range[1] else player_count_range[1]
    state_dim = _state_dim_for_player_count_range(player_count_range)
    target_slots = _target_slots_for_player_count_range(player_count_range)
    agent = RLAgent(hidden=args.hidden, lr=args.lr, state_dim=state_dim, target_slots=target_slots)

    model_path = _resolve_run_model_path(args.run_label, args.model_path)
    checkpoint_path = model_path + ".npz"
    loaded = False
    if args.load_checkpoint:
        try:
            source_path = _ranked_checkpoint_source(args.load_checkpoint)
            loaded, _, loaded_checkpoint_path = _load_agent_checkpoint(agent, source_path, require_exists=True)
            print(f"モデル読み込み: {loaded_checkpoint_path}")
        except (SchemaVersionError, ValueError, KeyError, OSError, TypeError) as exc:
            print(
                f"エラー: チェックポイントを読み込めません: {exc}\n"
                f"指定ファイルはそのまま保持されています: {_checkpoint_npz_path(args.load_checkpoint)}"
            )
            sys.exit(1)
    elif args.load:
        try:
            loaded, _, loaded_checkpoint_path = _load_agent_checkpoint(agent, model_path, require_exists=False)
            if loaded:
                print(f"モデル読み込み: {loaded_checkpoint_path}")
        except (SchemaVersionError, ValueError, KeyError, OSError) as exc:
            print(
                f"エラー: チェックポイントを読み込めません: {exc}\n"
                f"モデルファイルはそのまま保持されています: {checkpoint_path}\n"
                f"新規学習を開始するには手動で削除してください: rm {checkpoint_path}"
            )
            sys.exit(1)

    js_eval_opponents = _parse_csv_list(args.js_eval_opponents)
    js_eval_lineups = _parse_js_eval_lineups(args.js_eval_lineups)
    if args.js_eval_games > 0:
        validate_ranking_lineups(js_eval_opponents, js_eval_lineups)
    scoring = _checkpoints.checkpoint_scoring(args, js_eval_opponents, js_eval_lineups)
    top_checkpoints = []
    checkpoint_game_offset = 0
    ranking_outputs = (args.summary_output, args.summary_run_index_csv, args.summary_config_index_csv)
    if loaded and args.best_checkpoint:
        try:
            top_checkpoints, checkpoint_game_offset = _load_ranked_checkpoints(
                args.best_checkpoint, max(1, args.best_checkpoint_top_k)
            )
            if top_checkpoints:
                if 0 < args.eval_every <= args.games and (args.js_eval_games > 0 or scoring["rates"]):
                    _checkpoints.validate_checkpoint_scoring(top_checkpoints, scoring)
                _commit_checkpoint_ranking(args.best_checkpoint, top_checkpoints)
                _publish_checkpoint_ranking(args.best_checkpoint, top_checkpoints, *ranking_outputs)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            parser.error(f"継続学習の best checkpoint を確認できません: {exc}")
    elif args.best_checkpoint:
        # Reusing a directory must not replace candidates still referenced by the old ranking.
        checkpoint_game_offset = _last_candidate_game(args.best_checkpoint)

    configured_target_heads = _set_target_head_learning_rate(agent, args.target_head_lr)
    if configured_target_heads > 0:
        print(f"target head学習率: {args.target_head_lr:g} ({configured_target_heads} heads)")

    oracle_text = f", cpu_opponent_impl={args.cpu_opponent_impl}"
    seed_text = f", seed={args.seed}" if args.seed is not None else ""
    player_count_label = (
        ",".join(str(count) for count in player_count_choices)
        if args.player_counts
        else str(player_count_range[0])
        if player_count_range[0] == player_count_range[1]
        else f"{player_count_range[0]}-{player_count_range[1]} random"
    )
    player_count_text = f", players={player_count_label}, state_dim={state_dim}"
    print(f"学習開始: {args.games} ゲーム, hidden={args.hidden}, lr={args.lr}, run={args.run_label}{oracle_text}{seed_text}{player_count_text}")
    js_eval_label = args.js_eval_lineups if js_eval_lineups else ",".join(js_eval_opponents)
    train_opponents = _parse_training_opponents(args.train_opponents)
    reward_config, terminal_config, curriculum_config = training_configs(args)

    if args.initial_eval_games > 0:
        win_rate = eval_vs_random(agent, args.initial_eval_games, max_steps=args.eval_max_steps)
        print(f"[初期] vs ランダム勝率: {win_rate:.1%}")
    else:
        print("[初期] vs ランダム評価をスキップ")

    imitation_opponents = _parse_csv_list(args.imitation_opponents)
    if args.imitation_games > 0:
        stats = run_imitation_pretraining(
            agent,
            args.imitation_games,
            imitation_opponents,
            max_steps=args.imitation_max_steps,
            progress_every=args.imitation_progress_every,
            progress_callback=lambda completed, total: print(
                f"模倣事前学習進捗: {completed}/{total}",
                flush=True,
            ),
        )
        print(_format_imitation_stats("模倣事前学習", args.imitation_games, stats))

    if args.pending_curriculum_samples > 0:
        stats = run_pending_curriculum(
            agent,
            args.pending_curriculum_samples,
            player_count_range,
            head_learning_rate=args.pending_curriculum_head_lr,
            player_counts=player_count_choices,
        )
        print(_format_pending_curriculum_stats("pending事前学習", stats))

    # 累積統計
    batches = BatchMetrics()
    agent_wins  = 0  # 学習ゲームでのエージェント勝利数
    loss_replay_episodes = 0
    loss_replay_steps = 0
    trained_through_game = 0

    batch_size = max(1, args.train_batch_size)

    # 対戦相手プール（過去モデルのスナップショット）
    pool_agents = []

    for game_i in range(1, args.games + 1):
        # ε を線形減衰
        epsilon = max(0.02, args.epsilon * (1 - game_i / args.games))

        # 一定ゲームごとに現在モデルをプールにコピー
        if args.pool_update_every > 0 and game_i % args.pool_update_every == 0:
            pool_was_full = len(pool_agents) >= args.pool_max_size
            snap = RLAgent(hidden=args.hidden, lr=args.lr, state_dim=state_dim, target_slots=target_slots)
            snap.net = copy.deepcopy(agent.net)
            pool_agents.append(snap)
            if len(pool_agents) > args.pool_max_size:
                pool_agents.pop(0)
            pool_action = "rotated" if pool_was_full else "added"
            print(f"  [pool] snapshot {pool_action} #{len(pool_agents)}/{args.pool_max_size} at game {game_i}")

        opponent = _choose_training_opponent(train_opponents, pool_agents, current_agent=agent)
        game_player_count = _sample_player_count_choices(player_count_choices)
        info = play_training_game(
            agent,
            epsilon=epsilon,
            opponent=opponent,
            max_steps=args.max_steps,
            reward_config=reward_config,
            terminal_config=terminal_config,
            self_learn_both_sides=args.self_learn_both_sides,
            player_count=game_player_count,
            debug_game_label=f"{game_i}/{args.games}",
            debug_game_interval_seconds=args.debug_game_seconds,
            loss_episode_replay_probability=curriculum_config["lossEpisodeReplayProbability"],
        )
        loss_replay_episodes += info.get("loss_replay_episodes", 0)
        loss_replay_steps += info.get("loss_replay_steps", 0)
        curriculum_config["lossEpisodeReplayEpisodes"] = loss_replay_episodes
        curriculum_config["lossEpisodeReplaySteps"] = loss_replay_steps
        if _is_training_win(info):
            agent_wins += 1

        if game_i % batch_size == 0:
            train_started_at = time.time()
            train_buffer_before = len(agent.rewards)
            if args.debug_train_batch:
                print(
                    f"[debug-train-batch-start {game_i}/{args.games}] "
                    f"bufferBefore={train_buffer_before}",
                    flush=True,
                )
            _oversample_target_transitions(
                agent,
                args.target_oversample_ratio,
                max_multiplier=args.target_oversample_max_multiplier,
            )
            _oversample_rare_pending_transitions(
                agent,
                args.rare_pending_oversample_ratio,
                max_multiplier=args.rare_pending_oversample_max_multiplier,
            )
            train_buffer_after = len(agent.rewards)
            stats = agent.train()
            trained_through_game = game_i
            if args.debug_train_batch:
                print(
                    f"[debug-train-batch {game_i}/{args.games}] "
                    f"bufferBefore={train_buffer_before} bufferAfter={train_buffer_after} "
                    f"elapsed={time.time() - train_started_at:.1f}s",
                    flush=True,
                )
            batches.record(stats)

        if (
            args.imitation_refresh_games > 0
            and args.imitation_refresh_every > 0
            and game_i % args.imitation_refresh_every == 0
        ):
            stats = run_imitation_pretraining(
                agent,
                args.imitation_refresh_games,
                imitation_opponents,
                max_steps=args.imitation_max_steps,
                progress_every=args.imitation_progress_every,
                progress_callback=lambda completed, total: print(
                    f"[模倣 {game_i:6d}] 進捗: {completed}/{total}",
                    flush=True,
                ),
            )
            print(_format_imitation_stats(f"[模倣 {game_i:6d}]", args.imitation_refresh_games, stats))

        if (
            args.pending_curriculum_refresh_samples > 0
            and args.pending_curriculum_refresh_every > 0
            and game_i % args.pending_curriculum_refresh_every == 0
        ):
            stats = run_pending_curriculum(
                agent,
                args.pending_curriculum_refresh_samples,
                player_count_range,
                head_learning_rate=args.pending_curriculum_head_lr,
                player_counts=player_count_choices,
            )
            print(_format_pending_curriculum_stats(f"[pending {game_i:6d}]", stats))

        is_periodic_eval = args.eval_every > 0 and game_i % args.eval_every == 0
        if args.progress_every > 0 and game_i % args.progress_every == 0 and not is_periodic_eval:
            recent_train_wr = _safe_ratio(agent_wins, game_i % args.eval_every if args.eval_every > 0 else game_i)
            print(
                f"[進捗 {game_i:6d}/{args.games}] train={recent_train_wr:.0%} "
                f"lossReplay={loss_replay_episodes}/{loss_replay_steps} eps={epsilon:.3f}"
            )

        if args.checkpoint_every > 0 and game_i % args.checkpoint_every == 0:
            progress_path = _save_progress_checkpoint(
                agent,
                model_path,
                game_i,
                args.run_label,
                trained_through_game=trained_through_game,
                training_metadata=_reward_training_metadata(
                    reward_config, terminal_config, curriculum_config
                ),
            )
            print(
                f"[checkpoint {game_i:6d}/{args.games}] trainedThrough={trained_through_game} "
                f"{progress_path}.npz"
            )

        if is_periodic_eval:
            rates, builds = evaluate_opponents(
                agent, pool_agents, random_games=args.eval_random_games,
                heuristic_games=args.eval_heuristic_games, pool_games=args.eval_pool_games,
                max_steps=args.eval_max_steps,
            )
            wr_rnd, wr_weak, wr_normal, wr_strong, wr_expert, wr_pool = rates

            averages = batches.averages()
            train_wr = agent_wins / args.eval_every

            js_entries = []
            rate_text = "  ".join(
                f"{label}={format_rate(rate, 0)}"
                for label, rate in zip(("rnd", "weak", "nrm", "str", "exp", "pool"), rates)
            )
            print(f"[{game_i:6d}] {rate_text}  "
                  f"train={train_wr:.0%}  "
                  f"pl={averages['policy_loss']:.3f}  vl={averages['value_loss']:.3f}  adv={averages['mean_adv']:.3f}  "
                  f"tgt={averages['target_pending_rate']:.0%}/{averages['target_update_rate']:.0%}"
                  f"(tv={averages['tv_target_rate']:.0%} bc={averages['bc_target_rate']:.0%} mv={averages['mover_target_rate']:.0%} bcAction={averages['bc_action_rate']:.0%} bcSkip={averages['bc_skip_rate']:.0%} "
                  f"w={averages['target_loss_weight']:.2f}/{averages['rare_pending_loss_weight']:.2f})  "
                  f"lossReplay={loss_replay_episodes}/{loss_replay_steps}  "
                  f"eps={epsilon:.3f}")
            print(f"         build(eval) {format_evaluation_builds(builds, 'buildStats')}")
            print(f"         opp({args.cpu_opponent_impl}) {format_evaluation_builds(builds, 'opponentBuildStats')}")

            batches = BatchMetrics()
            agent_wins = 0

            agent.save(model_path)
            if args.js_eval_games > 0 and (js_eval_opponents or js_eval_lineups):
                try:
                    js_entries = eval_vs_js_cpu(model_path, js_eval_opponents, games=args.js_eval_games, max_steps=args.eval_max_steps, lineups=js_eval_lineups)
                    print(f"         {_format_js_eval_summary(js_entries)}")
                except (subprocess.CalledProcessError, OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
                    print(f"         js-eval-error={exc}")
            if args.metrics_csv:
                rows = _build_metrics_rows(
                    game_i, epsilon, wr_rnd, wr_weak, wr_normal, wr_strong, wr_expert, wr_pool, train_wr,
                    averages['policy_loss'], averages['value_loss'], averages['mean_adv'], js_entries,
                    metadata={
                        "run_label": args.run_label,
                        "seed": args.seed,
                        "hidden": args.hidden,
                        "lr": args.lr,
                        "eval_every": args.eval_every,
                        "js_eval_games": args.js_eval_games,
                        "js_eval_opponents": js_eval_label,
                        "cpu_opponent_impl": args.cpu_opponent_impl,
                        **averages,
                        "loss_replay_probability": curriculum_config["lossEpisodeReplayProbability"],
                        "loss_replay_episodes": loss_replay_episodes,
                        "loss_replay_steps": loss_replay_steps,
                    },
                )
                _append_metrics_csv(args.metrics_csv, rows)
            if args.best_checkpoint:
                evaluation = _checkpoints.checkpoint_evaluation(
                    (wr_rnd, wr_normal, wr_strong, wr_expert), js_entries,
                    js_enabled=args.js_eval_games > 0,
                    **scoring.get("options", {}),
                )
                if evaluation is None:
                    print("有効な評価結果がないため順位を維持します")
                    continue
                checkpoint_game = checkpoint_game_offset + game_i
                candidate_path = _candidate_checkpoint_path(args.best_checkpoint, checkpoint_game)
                checkpoint_candidate = {
                    "game": checkpoint_game,
                    **evaluation,
                    "path": candidate_path,
                    "seed": args.seed,
                    "runLabel": args.run_label,
                    "cpuOpponentImpl": args.cpu_opponent_impl,
                    **_reward_training_metadata(reward_config, terminal_config, curriculum_config),
                }
                top_checkpoints = _update_top_checkpoints(
                    top_checkpoints,
                    checkpoint_candidate,
                    max(1, args.best_checkpoint_top_k),
                )
                saved_rank = next(
                    (
                        rank for rank, entry in enumerate(top_checkpoints, start=1)
                        if entry["path"] == candidate_path
                    ),
                    None,
                )
                if saved_rank is not None:
                    _copy_checkpoint(model_path, candidate_path)
                    top_checkpoints[saved_rank - 1]["checkpointSha256"] = _checkpoint_digest(candidate_path + ".npz")
                    _commit_checkpoint_ranking(args.best_checkpoint, top_checkpoints)
                    _publish_checkpoint_ranking(args.best_checkpoint, top_checkpoints, *ranking_outputs)
                    checkpoint_path = _ranked_checkpoint_path(args.best_checkpoint, saved_rank)
                    label = "best checkpoint" if saved_rank == 1 else f"best checkpoint候補#{saved_rank}"
                    print(f"{label}更新: {checkpoint_path}.npz (score={evaluation['score']:.4f})")

    # 末尾の未学習データをフラッシュ
    if len(agent.rewards) > 0:
        agent.train()
    _save_final_checkpoint(agent, model_path, top_checkpoints,
                           restore_best=args.restore_best_at_end and bool(args.best_checkpoint))

    print(f"\n学習完了。モデル保存先: {model_path}.npz")
    print(
        "最終評価開始: "
        f"random={args.final_eval_random_games} "
        f"heuristic={args.final_eval_heuristic_games}x4 "
        f"pool={args.final_eval_pool_games} "
        f"js={args.js_eval_games}"
    )
    rates, builds = evaluate_opponents(
        agent, pool_agents, random_games=args.final_eval_random_games,
        heuristic_games=args.final_eval_heuristic_games, pool_games=args.final_eval_pool_games,
        max_steps=args.eval_max_steps, progress=print,
    )
    print("最終勝率: " + "  ".join(
        f"{label}={format_rate(rate)}"
        for label, rate in zip(("rnd", "weak", "normal", "strong", "expert", "pool"), rates)
    ))
    print(f"build評価: {format_evaluation_builds(builds, 'buildStats')}")
    print(f"opponent評価({args.cpu_opponent_impl}): {format_evaluation_builds(builds, 'opponentBuildStats')}")
    if args.js_eval_games > 0 and (js_eval_opponents or js_eval_lineups):
        print("最終評価進捗: JS CPU評価開始")
        try:
            js_entries = eval_vs_js_cpu(model_path, js_eval_opponents, games=args.js_eval_games, max_steps=args.eval_max_steps, lineups=js_eval_lineups)
            print(f"JS評価: {_format_js_eval_summary(js_entries)}")
        except (subprocess.CalledProcessError, OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
            print(f"JS評価失敗: {exc}")
    if args.metrics_csv and args.summary_output:
        try:
            _write_metrics_summary(
                args.metrics_csv,
                args.summary_output,
                options={
                    "format": args.summary_format,
                    "opponents": ["+".join(lineup) for lineup in js_eval_lineups] if js_eval_lineups else js_eval_opponents,
                    "weights": args.summary_weights,
                    "baseline_run": args.summary_baseline_run,
                    "draw_penalty": args.summary_draw_penalty,
                    "exhausted_penalty": args.summary_exhausted_penalty,
                    "run_index_csv": args.summary_run_index_csv,
                    "config_index_csv": args.summary_config_index_csv,
                },
            )
            print(f"metrics集計を書き出しました: {args.summary_output}")
            if top_checkpoints and top_checkpoints[0].get("runLabel") == args.run_label:
                meta_path = args.best_checkpoint + ".meta.json"
                if os.path.exists(meta_path):
                    with open(meta_path, "r", encoding="utf-8") as fh:
                        meta = json.load(fh)
                    meta["artifacts"] = _best_checkpoint_artifact_paths(
                        args.best_checkpoint,
                        args.summary_output,
                        args.summary_run_index_csv,
                        args.summary_config_index_csv,
                    )
                    meta["summaryExcerpt"] = _load_summary_excerpt(args.summary_output)
                    meta["summaryRunContext"] = _extract_summary_run_context(
                        args.summary_output,
                        args.run_label,
                        hidden=args.hidden,
                        lr=args.lr,
                    )
                    _write_best_checkpoint_metadata(meta_path, meta)
        except (subprocess.CalledProcessError, OSError) as exc:
            print(f"metrics集計失敗: {exc}")


if __name__ == "__main__":
    main()
