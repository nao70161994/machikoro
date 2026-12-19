"""JS CPU evaluation summaries shared by training logs, CSV metrics and checkpoint selection."""

from collections import Counter
from dataclasses import dataclass


@dataclass(frozen=True)
class JsEvalSummary:
    opponent: str
    player_count: int
    win_rate: float
    draw_rate: float
    exhausted: int
    average_turns: float
    seat_rates: dict


def _parse_js_eval_lineups(value):
    lineups = []
    if not value:
        return []
    for part in value.split(";"):
        lineup = [item.strip() for item in part.split(",")]
        _validate_js_eval_opponents([], [lineup])
        lineups.append(lineup)
    return lineups


def validate_rl_lineup(lineup):
    if not 2 <= len(lineup) <= 10 or "rl" not in lineup or any(
            seat not in {"rl", "weak", "normal", "strong", "expert"} for seat in lineup):
        raise ValueError(f"Invalid JS lineup: {lineup}")


def _validate_js_eval_opponents(opponents, lineups):
    if not lineups and not opponents:
        raise ValueError("Missing JS opponents")
    for lineup in lineups or [["rl", opponent] for opponent in opponents]:
        validate_rl_lineup(lineup)
        if all(player == "rl" for player in lineup):
            raise ValueError("RL self-play has no JS win rate. Use eval-rl-vs-js for seat statistics.")


def validate_ranking_lineups(opponents, lineups):
    _validate_js_eval_opponents(opponents, lineups)
    if any(lineup.count("rl") != 1 for lineup in lineups or []):
        raise ValueError("Ranking requires exactly one rl seat per lineup")


def summarize_js_entry(entry, *, ranking=False):
    result = entry.get("result") or {}
    matches = result.get("matchLog") or []
    opponent = entry.get("opponent", "")
    lineup = entry.get("lineup") or result.get("players")
    if not lineup:
        lineup = (matches and matches[0].get("lineup")) or ["rl", opponent]
    validate = validate_ranking_lineups if ranking else _validate_js_eval_opponents
    validate([], [lineup])
    games = result.get("games") or 0
    wins = result.get("wins") or {}
    rl_wins = wins.get("rl", 0)
    opponent_wins = sum(wins.get(player, 0) for player in set(lineup) if player != "rl")
    draws = max(0, games - rl_wins - opponent_wins)
    seat_games = Counter()
    seat_wins = Counter()
    for match in matches:
        seats = [i for i, player in enumerate(match.get("lineup") or []) if player == "rl"]
        seat_games.update(seats)
        winner = match.get("winnerIndex")
        # Older logs only identify the winning difficulty, ambiguous for multiple RL seats.
        if winner is None and len(seats) == 1 and match.get("winnerDifficulty") == "rl":
            winner = seats[0]
        if winner in seats:
            seat_wins[winner] += 1
    return JsEvalSummary(
        opponent=opponent,
        player_count=len(lineup),
        win_rate=rl_wins / games if games else 0.0,
        draw_rate=draws / games if games else 0.0,
        exhausted=result.get("exhausted") or 0,
        average_turns=result.get("averageTurns") or 0.0,
        seat_rates={seat: seat_wins[seat] / count for seat, count in seat_games.items()},
    )


def _score_js_entries(js_entries, weights_text="", draw_penalty=0.25, exhausted_penalty=0.01):
    weights = {}
    for part in (weights_text or "").split(","):
        if not part:
            continue
        key, _, value = part.partition("=")
        try:
            weights[key] = float(value)
        except (TypeError, ValueError):
            continue
    if not js_entries:
        return None
    total_score = 0.0
    total_weight = 0.0
    for entry in js_entries:
        summary = summarize_js_entry(entry, ranking=True)
        weight = weights.get(summary.opponent, 1.0)
        total_score += (
            summary.win_rate - summary.draw_rate * draw_penalty - summary.exhausted * exhausted_penalty
        ) * weight
        total_weight += weight
    if total_weight <= 0:
        return None
    return total_score / total_weight


def _format_js_eval_summary(entries):
    if not entries:
        return "js=n/a"
    parts = []
    for entry in entries:
        summary = summarize_js_entry(entry)
        rates = summary.seat_rates
        if summary.player_count > 2 and rates:
            seat_text = ",".join(f"p{seat}={rates[seat]:.0%}" for seat in sorted(rates))
        else:
            seat_text = f"f{rates.get(0, 0):.0%}/s{rates.get(1, 0):.0%}"
        parts.append(
            f"{summary.opponent}={summary.win_rate:.0%}"
            f"({seat_text}/d{summary.draw_rate:.0%})"
            f"/{summary.exhausted}"
            f"@{summary.average_turns:.1f}"
        )
    return "js=" + " ".join(parts)
