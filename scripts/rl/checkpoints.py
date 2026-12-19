"""Trainable checkpoints, resumable rankings and derived browser artifacts."""

import glob
import hashlib
import json
import math
import os
import shutil
import tempfile

from .export_model import export_checkpoint
from .js_eval_metrics import _score_js_entries
from .model_files import atomic_output as _atomic_output, ensure_parent_dir as _ensure_parent_dir


def _fallback_checkpoint_score(wr_rnd, wr_normal, wr_strong, wr_expert):
    rates = (wr_expert, wr_strong, wr_normal, wr_rnd)
    scores = [rate * weight for rate, weight in zip(rates, (4, 3, 2, 1))
              if rate is not None and math.isfinite(rate)]
    return sum(scores) if scores else None


_RATE_NAMES = ("rnd", "normal", "strong", "expert")


def _js_scoring(lineups, games, weights_text="", draw_penalty=0.25, exhausted_penalty=0.01):
    return {
        "method": "js-weighted-average",
        "lineups": lineups,
        "games": games,
        "options": {"weights_text": weights_text, "draw_penalty": draw_penalty,
                    "exhausted_penalty": exhausted_penalty},
    }


def _python_scoring(metrics):
    return {"method": "python-weighted-sum",
            "rates": [name for name in _RATE_NAMES if metrics.get(name) is not None]}


def checkpoint_scoring(args, opponents, lineups):
    if args.js_eval_games > 0:
        return _js_scoring(lineups or [["rl", player] for player in opponents], args.js_eval_games,
                           args.summary_weights, args.summary_draw_penalty, args.summary_exhausted_penalty)
    games = (args.eval_random_games,) + (args.eval_heuristic_games,) * 3
    return _python_scoring({name: count for name, count in zip(_RATE_NAMES, games) if count > 0})


def _js_result_scoring(js, **options):
    lineups = [row.get("lineup") or row["result"].get("players") or ["rl", row.get("opponent")]
               for row in js]
    games = js[0]["result"]["games"]
    if any(row["result"].get("games") != games for row in js):
        raise ValueError("JS 評価の対戦数が揃っていません")
    return _js_scoring(lineups, games, **options)


def _legacy_score_matches(entry, scoring):
    # Before scoreConfig, JS evaluations retained the raw results. Recompute
    # with the requested penalties/weights instead of guessing from the score.
    js = entry.get("jsSummary")
    if js:
        if scoring["method"] != "js-weighted-average" or not isinstance(js, list):
            return False
        if any(not isinstance(row, dict) or not isinstance(row.get("result"), dict) for row in js):
            return False
        if _js_result_scoring(js, **scoring["options"]) != scoring:
            return False
        score = _score_js_entries(js, **scoring["options"])
    else:
        if _python_scoring(entry) != scoring:
            return False
        score = _fallback_checkpoint_score(*(entry.get(name) for name in _RATE_NAMES))
    return score is not None and math.isclose(score, entry["score"], rel_tol=1e-12, abs_tol=1e-12)


def validate_checkpoint_scoring(entries, scoring):
    for entry in entries:
        if "scoreConfig" in entry:
            matches = entry["scoreConfig"] == scoring
        else:
            matches = _legacy_score_matches(entry, scoring)
        if not matches:
            raise ValueError("順位表と今回の採点条件が一致しません。以前と同じ条件か、別の --best-checkpoint を指定してください")


def checkpoint_evaluation(rates, js_entries, *, js_enabled, **score_options):
    """A failed JS run cannot compete with an unrelated Python scoring scale."""
    metrics = {name: value if value is not None and math.isfinite(value) else None
               for name, value in zip(_RATE_NAMES, rates)}
    if js_enabled:
        if not js_entries or any(not entry.get("result", {}).get("games") for entry in js_entries):
            return None
        score = _score_js_entries(js_entries, **score_options)
    else:
        score = _fallback_checkpoint_score(*rates)
    if score is None or not math.isfinite(score):
        return None
    scoring = _js_result_scoring(js_entries, **score_options) if js_enabled else _python_scoring(metrics)
    return {**metrics, "score": score, "jsSummary": js_entries, "scoreConfig": scoring}


def _copy_checkpoint(src_model_path, dst_model_path):
    src = src_model_path + ".npz"
    dst = dst_model_path + ".npz"
    with _atomic_output(dst) as temporary_path:
        with open(src, "rb") as src_fh, open(temporary_path, "wb") as dst_fh:
            shutil.copyfileobj(src_fh, dst_fh)


def _checkpoint_model_base_path(path):
    text = str(path or "").strip()
    if text.endswith(".npz"):
        text = text[:-4]
    return text


def _checkpoint_npz_path(path):
    base_path = _checkpoint_model_base_path(path)
    return base_path + ".npz" if base_path else ""


def _load_agent_checkpoint(agent, path, require_exists=False):
    base_path = _checkpoint_model_base_path(path)
    checkpoint_path = _checkpoint_npz_path(base_path)
    if not checkpoint_path or not os.path.exists(checkpoint_path):
        if require_exists:
            raise FileNotFoundError(checkpoint_path or str(path or ""))
        return False, base_path, checkpoint_path
    agent.load(base_path)
    return True, base_path, checkpoint_path


def _ranked_checkpoint_path(base_checkpoint_path, rank):
    if rank <= 1:
        return base_checkpoint_path
    return f"{base_checkpoint_path}.top{rank}"


def _candidate_checkpoint_path(base_checkpoint_path, game):
    return f"{base_checkpoint_path}.candidate-{game}"


def _valid_checkpoint_score(entry):
    if not isinstance(entry, dict):
        return False
    game = entry.get("game")
    score = entry.get("score")
    return type(game) is int and game >= 0 and type(score) in (int, float) and math.isfinite(score)


def _last_candidate_game(base_path):
    game_offset = 0
    candidate_prefix = base_path + ".candidate-"
    for filename in glob.glob(glob.escape(candidate_prefix) + "*.npz"):
        suffix = filename[len(candidate_prefix):-4]
        if suffix.isdecimal():
            game_offset = max(game_offset, int(suffix))
    return game_offset


def _load_ranked_checkpoints(base_path, top_k):
    entries = []
    game_offset = _last_candidate_game(base_path)
    ranking_path = base_path + ".ranking.json"
    if os.path.isfile(ranking_path):
        with open(ranking_path, encoding="utf-8") as fh:
            entries = json.load(fh)
        if not isinstance(entries, list) or not all(_valid_checkpoint_score(entry) for entry in entries):
            raise ValueError(f"Invalid saved checkpoint ranking: {ranking_path}")
        for entry in entries:
            entry["path"] = os.path.normpath(os.path.join(os.path.dirname(base_path), entry["path"]))
            if _checkpoint_digest(entry["path"] + ".npz") != entry["checkpointSha256"]:
                raise ValueError(f"Invalid saved checkpoint source: {entry['path']}.npz")
            game_offset = max(game_offset, entry["game"])
        return entries[:top_k], game_offset

    for rank in range(1, top_k + 1):
        ranked_path = _ranked_checkpoint_path(base_path, rank)
        if not os.path.isfile(ranked_path + ".npz"):
            break
        with open(ranked_path + ".meta.json", encoding="utf-8") as fh:
            metadata = json.load(fh)
        if not _valid_checkpoint_score(metadata):
            raise ValueError(f"Invalid saved checkpoint ranking: {ranked_path}.meta.json")
        game = metadata["game"]
        source_path = _checkpoint_model_base_path(metadata.get("sourceCheckpointPath"))
        if not source_path or not os.path.isfile(source_path + ".npz"):
            game_offset = max(game_offset, game) + 1
            source_path = _candidate_checkpoint_path(base_path, game_offset)
            _copy_checkpoint(ranked_path, source_path)
        game_offset = max(game_offset, game)
        source_digest = _checkpoint_digest(source_path + ".npz")
        if metadata.get("checkpointSha256", source_digest) != source_digest:
            raise ValueError(f"Invalid saved checkpoint source: {source_path}.npz")
        entries.append({**metadata, "path": source_path, "checkpointSha256": source_digest})
    return entries, game_offset


def _ranked_checkpoint_source(path):
    checkpoint_path = _checkpoint_model_base_path(path)
    base_path = checkpoint_path
    rank = 1
    if not os.path.isfile(base_path + ".ranking.json"):
        prefix, separator, suffix = checkpoint_path.rpartition(".top")
        if separator and suffix.isdecimal() and int(suffix) >= 2:
            base_path = prefix
            rank = int(suffix)
    if os.path.isfile(base_path + ".ranking.json"):
        entries, _ = _load_ranked_checkpoints(base_path, rank)
        if len(entries) < rank:
            raise ValueError(f"Checkpoint rank {rank} is missing: {base_path}.ranking.json")
        return entries[rank - 1]["path"]

    metadata_path = checkpoint_path + ".meta.json"
    if os.path.isfile(metadata_path):
        try:
            with open(metadata_path, encoding="utf-8") as fh:
                metadata = json.load(fh)
        except (OSError, ValueError):
            return path
        if isinstance(metadata, dict) and metadata.get("kind") == "progress":
            expected = metadata.get("checkpointSha256")
            if expected and _checkpoint_digest(checkpoint_path + ".npz") != expected:
                raise ValueError(f"Invalid saved progress checkpoint: {checkpoint_path}.npz")
            return path
        if _valid_checkpoint_score(metadata):
            source_path = _checkpoint_model_base_path(metadata.get("sourceCheckpointPath"))
            if source_path and os.path.isfile(source_path + ".npz"):
                expected = metadata.get("checkpointSha256")
                if expected and _checkpoint_digest(source_path + ".npz") != expected:
                    raise ValueError(f"Invalid saved checkpoint source: {source_path}.npz")
                return source_path
    return path


def _update_top_checkpoints(candidates, candidate, top_k):
    if top_k <= 0:
        return []
    if "scoreConfig" in candidate:
        validate_checkpoint_scoring(candidates, candidate["scoreConfig"])
    updated = [dict(entry) for entry in candidates]
    updated.append(dict(candidate))
    updated.sort(key=lambda entry: entry.get("score", float("-inf")), reverse=True)
    return updated[:top_k]


def _best_checkpoint_browser_path(best_checkpoint_path):
    return best_checkpoint_path + ".browser.json"


def _best_checkpoint_artifact_paths(best_checkpoint_path, summary_path=None, run_index_csv_path=None, config_index_csv_path=None):
    return {
        "checkpointPath": best_checkpoint_path + ".npz",
        "browserCheckpointPath": _best_checkpoint_browser_path(best_checkpoint_path),
        "metaPath": best_checkpoint_path + ".meta.json",
        "summaryPath": summary_path or "",
        "runIndexCsvPath": run_index_csv_path or "",
        "configIndexCsvPath": config_index_csv_path or "",
    }


def _export_browser_checkpoint(src_model_path, dst_browser_path, *, exporter=None):
    if exporter is None:
        exporter = export_checkpoint
    with _atomic_output(dst_browser_path) as temporary_path:
        exporter(src_model_path + ".npz", temporary_path, fmt="json")


def _save_final_checkpoint(agent, model_path, top_checkpoints, *, restore_best,
                           export_browser_checkpoint=None):
    # Always persist the final in-memory model.  In particular, a
    # curriculum-only run (--games 0) has no episode buffer to flush but is a
    # valid way to build upgraded target/Business heads.
    agent.save(model_path)

    if not restore_best:
        return
    if top_checkpoints:
        # Restore the ranked source, not an old published file at the same path.
        best = top_checkpoints[0]
        source = best["path"]
        if _checkpoint_digest(source + ".npz") != best["checkpointSha256"]:
            raise ValueError(f"Invalid saved checkpoint source: {source}.npz")
        # Evaluation must use the original heads without warm-start upgrades.
        agent.net.load(source)
        _copy_checkpoint(source, model_path)
        print(f"best checkpointを最終モデルへ復元: {source}.npz")
    else:
        print("評価済み候補がないため最終モデルを保持します")
    if export_browser_checkpoint is None:
        export_browser_checkpoint = _export_browser_checkpoint
    export_browser_checkpoint(model_path, model_path + ".browser.json")


def _checkpoint_digest(path):
    with open(path, "rb") as fh:
        digest = hashlib.sha256()
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
        return digest.hexdigest()


def _commit_checkpoint_ranking(base_path, entries):
    # Immutable candidates are the source of truth. Publish the ranking before
    # replacing any of the derived per-rank artifacts.
    directory = os.path.dirname(base_path) or "."
    manifest = [{**entry, "path": os.path.relpath(entry["path"], directory)} for entry in entries]
    _write_checkpoint_json(base_path + ".ranking.json", manifest)


def _publish_checkpoint_ranking(base_path, entries, summary_path, run_index, config_index, *,
                                export_browser_checkpoint=None):
    if export_browser_checkpoint is None:
        export_browser_checkpoint = _export_browser_checkpoint
    for rank, entry in enumerate(entries, start=1):
        checkpoint_path = _ranked_checkpoint_path(base_path, rank)
        paths = _best_checkpoint_artifact_paths(checkpoint_path, summary_path, run_index, config_index)
        try:
            with open(paths["metaPath"], encoding="utf-8") as fh:
                published = json.load(fh)
            if (
                isinstance(published, dict)
                and published.get("rank") == rank
                and published.get("runLabel") == entry.get("runLabel")
                and published.get("sourceCheckpointPath") == entry["path"] + ".npz"
                and published.get("score") == entry["score"]
                and published.get("checkpointSha256") == entry["checkpointSha256"]
                and _checkpoint_digest(paths["checkpointPath"]) == entry["checkpointSha256"]
                and _checkpoint_digest(paths["browserCheckpointPath"]) == published.get("browserSha256")
            ):
                continue
        except (OSError, ValueError):
            pass
        _copy_checkpoint(entry["path"], checkpoint_path)
        export_browser_checkpoint(checkpoint_path, paths["browserCheckpointPath"])
        _write_best_checkpoint_metadata(paths["metaPath"], {
            **{key: value for key, value in entry.items() if key != "path"},
            **paths,
            "rank": rank,
            "sourceCheckpointPath": entry["path"] + ".npz",
        })


def _write_best_checkpoint_metadata(meta_path, payload):
    browser_path = payload.get("browserCheckpointPath")
    if browser_path and os.path.isfile(browser_path):
        payload = {**payload, "browserSha256": _checkpoint_digest(browser_path)}
    _write_checkpoint_json(meta_path, payload)


def _write_checkpoint_json(meta_path, payload):
    with _atomic_output(meta_path) as temporary_path:
        with open(temporary_path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2, allow_nan=False)
            fh.write("\n")


def _save_progress_checkpoint(agent, model_path, game_i, run_label="", trained_through_game=None,
                              training_metadata=None, *, export_browser_checkpoint=None):
    """Persist the latest trainable and browser checkpoints without running evaluation."""
    progress_path = model_path + ".progress"
    browser_path = progress_path + ".browser.json"
    if export_browser_checkpoint is None:
        export_browser_checkpoint = _export_browser_checkpoint
    _ensure_parent_dir(progress_path)
    # Stage all three files on the same filesystem. Metadata is the commit marker.
    with tempfile.TemporaryDirectory(dir=os.path.dirname(progress_path) or ".") as directory:
        staged = os.path.join(directory, os.path.basename(progress_path))
        agent.save(staged)
        export_browser_checkpoint(staged, staged + ".browser.json")
        _write_checkpoint_json(staged + ".meta.json", {
            **(training_metadata or {}),
            "runLabel": run_label,
            "game": int(game_i),
            "trainedThroughGame": int(game_i if trained_through_game is None else trained_through_game),
            "checkpointPath": progress_path + ".npz",
            "checkpointSha256": _checkpoint_digest(staged + ".npz"),
            "browserCheckpointPath": browser_path,
            "browserSha256": _checkpoint_digest(staged + ".browser.json"),
            "kind": "progress",
        })
        for suffix in (".npz", ".browser.json", ".meta.json"):
            os.replace(staged + suffix, progress_path + suffix)
    return progress_path
