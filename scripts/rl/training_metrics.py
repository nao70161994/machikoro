"""Training-window averages, CSV serialization and summary reports."""

import csv
import json
import os
import subprocess

from scripts.rl.js_eval_metrics import summarize_js_entry


_BATCH_DEFAULTS = {
    "policy_loss": 0,
    "value_loss": 0,
    "mean_adv": 0,
    "target_pending_rate": 0,
    "target_update_rate": 0,
    "tv_target_rate": 0,
    "bc_target_rate": 0,
    "mover_target_rate": 0,
    "bc_action_rate": 0,
    "bc_skip_rate": 0,
    "target_loss_weight": 1,
    "rare_pending_loss_weight": 1,
}


class BatchMetrics:
    """Accumulate one evaluation window, including calls with no usable samples."""

    def __init__(self):
        self.calls = 0
        self.totals = dict.fromkeys(_BATCH_DEFAULTS, 0.0)

    def record(self, stats):
        self.calls += 1
        if stats:
            for field, default in _BATCH_DEFAULTS.items():
                self.totals[field] += stats.get(field, default)

    def averages(self):
        divisor = max(1, self.calls)
        return {field: total / divisor for field, total in self.totals.items()}


def _build_metrics_summary_command(metrics_csv, output_path, options=None):
    options = options or {}
    command = [
        "node",
        os.path.join("scripts", "summarize-rl-metrics.js"),
        "--csv", metrics_csv,
        "--output", output_path,
    ]
    if options.get("format"):
        command.extend(["--format", str(options["format"])])
    opponents = options.get("opponents") or []
    if opponents:
        command.extend(["--opponents", ",".join(opponents)])
    if options.get("weights"):
        command.extend(["--weights", str(options["weights"])])
    if options.get("baseline_run"):
        command.extend(["--baseline-run", str(options["baseline_run"])])
    if options.get("draw_penalty") is not None:
        command.extend(["--draw-penalty", str(options["draw_penalty"])])
    if options.get("exhausted_penalty") is not None:
        command.extend(["--exhausted-penalty", str(options["exhausted_penalty"])])
    if options.get("run_label"):
        command.extend(["--run-label", str(options["run_label"])])
    if options.get("run_index_csv"):
        command.extend(["--run-index-csv", str(options["run_index_csv"])])
    if options.get("config_index_csv"):
        command.extend(["--config-index-csv", str(options["config_index_csv"])])
    return command


def _load_summary_excerpt(summary_path, top_n=3):
    if not summary_path or not os.path.exists(summary_path):
        return None
    with open(summary_path, "r", encoding="utf-8") as fh:
        summary = json.load(fh)
    return {
        "summaryPath": summary_path,
        "bestRuns": list((summary.get("bestRuns") or [])[:top_n]),
        "bestConfigs": list((summary.get("bestConfigs") or [])[:top_n]),
    }


def _extract_summary_run_context(summary_path, run_label, hidden=None, lr=None):
    if not summary_path or not os.path.exists(summary_path):
        return None
    with open(summary_path, "r", encoding="utf-8") as fh:
        summary = json.load(fh)
    best_runs = summary.get("bestRuns") or []
    run_index = summary.get("runIndex") or []
    best_configs = summary.get("bestConfigs") or []
    config_index = summary.get("configIndex") or []
    combined_top = summary.get("combinedTop") or []
    run_entry = next((entry for entry in best_runs if entry.get("runLabel") == run_label), None)
    run_index_entry = next((entry for entry in run_index if entry.get("runLabel") == run_label), None)
    config_entry = next(
        (
            entry for entry in best_configs
            if entry.get("hidden") == hidden and entry.get("lr") == lr
        ),
        None,
    )
    config_index_entry = next(
        (
            entry for entry in config_index
            if entry.get("hidden") == hidden and entry.get("lr") == lr
        ),
        None,
    )
    combined_top_entry = None
    combined_top_rank = None
    for index, entry in enumerate(combined_top, start=1):
        if entry.get("runLabel") == run_label:
            combined_top_entry = entry
            combined_top_rank = index
            break
    return {
        "runLabel": run_label,
        "runEntry": run_entry,
        "runIndexEntry": run_index_entry,
        "configEntry": config_entry,
        "configIndexEntry": config_index_entry,
        "combinedTopRank": combined_top_rank,
        "combinedTopEntry": combined_top_entry,
    }


def _write_metrics_summary(metrics_csv, output_path, options=None):
    if not metrics_csv or not output_path:
        return None
    command = _build_metrics_summary_command(metrics_csv, output_path, options)
    subprocess.run(
        command,
        cwd=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
        capture_output=True,
        text=True,
        check=True,
    )
    return output_path


def _build_metrics_rows(
    game_i, epsilon, wr_rnd, wr_weak, wr_normal, wr_strong, wr_expert, wr_pool,
    train_wr, avg_pl, avg_vl, avg_adv, js_entries, metadata=None
):
    metadata = metadata or {}
    base = {
        "game": game_i,
        "run_label": metadata.get("run_label", ""),
        "seed": metadata.get("seed"),
        "hidden": metadata.get("hidden"),
        "lr": metadata.get("lr"),
        "eval_every": metadata.get("eval_every"),
        "js_eval_games": metadata.get("js_eval_games"),
        "js_eval_opponents": metadata.get("js_eval_opponents", ""),
        "cpu_opponent_impl": metadata.get("cpu_opponent_impl", "python"),
        "epsilon": epsilon,
        "rnd": wr_rnd,
        "weak": wr_weak,
        "normal": wr_normal,
        "strong": wr_strong,
        "expert": wr_expert,
        "pool": None if wr_pool != wr_pool else wr_pool,
        "train": train_wr,
        "policy_loss": avg_pl,
        "value_loss": avg_vl,
        "mean_adv": avg_adv,
        "target_pending_rate": metadata.get("target_pending_rate"),
        "target_update_rate": metadata.get("target_update_rate"),
        "tv_target_rate": metadata.get("tv_target_rate"),
        "bc_target_rate": metadata.get("bc_target_rate"),
        "mover_target_rate": metadata.get("mover_target_rate"),
        "bc_action_rate": metadata.get("bc_action_rate"),
        "bc_skip_rate": metadata.get("bc_skip_rate"),
        "target_loss_weight": metadata.get("target_loss_weight"),
        "rare_pending_loss_weight": metadata.get("rare_pending_loss_weight"),
        "loss_replay_probability": metadata.get("loss_replay_probability"),
        "loss_replay_episodes": metadata.get("loss_replay_episodes"),
        "loss_replay_steps": metadata.get("loss_replay_steps"),
        "js_opponent": "",
        "js_win_rate": None,
        "js_first_rate": None,
        "js_second_rate": None,
        "js_draw_rate": None,
        "js_exhausted": None,
        "js_avg_turns": None,
    }
    rows = [dict(base)]
    for entry in js_entries or []:
        summary = summarize_js_entry(entry)
        row = dict(base)
        row.update({
            "js_opponent": summary.opponent,
            "js_win_rate": summary.win_rate,
            "js_first_rate": summary.seat_rates.get(0, 0.0),
            "js_second_rate": summary.seat_rates.get(1, 0.0),
            "js_draw_rate": summary.draw_rate,
            "js_exhausted": summary.exhausted,
            "js_avg_turns": summary.average_turns,
        })
        rows.append(row)
    return rows


def _append_metrics_csv(csv_path, rows):
    if not csv_path or not rows:
        return
    fieldnames = [
        "game", "run_label", "seed", "hidden", "lr", "eval_every", "js_eval_games", "js_eval_opponents",
        "cpu_opponent_impl",
        "epsilon", "rnd", "weak", "normal", "strong", "expert", "pool", "train",
        "policy_loss", "value_loss", "mean_adv",
        "target_pending_rate", "target_update_rate", "tv_target_rate", "bc_target_rate", "mover_target_rate", "bc_action_rate", "bc_skip_rate",
        "target_loss_weight", "rare_pending_loss_weight",
        "loss_replay_probability", "loss_replay_episodes", "loss_replay_steps",
        "js_opponent", "js_win_rate", "js_first_rate", "js_second_rate", "js_draw_rate", "js_exhausted", "js_avg_turns",
    ]
    directory = os.path.dirname(csv_path)
    if directory:
        os.makedirs(directory, exist_ok=True)
    needs_header = not os.path.exists(csv_path) or os.path.getsize(csv_path) == 0
    with open(csv_path, "a", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames, extrasaction="ignore", lineterminator="\n")
        if needs_header:
            writer.writeheader()
        writer.writerows(rows)
