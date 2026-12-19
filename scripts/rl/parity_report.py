"""Lightweight RL parity diagnostics."""

import argparse
import json
import subprocess
from pathlib import Path

from .game_env import MachikoroEnv


def _js_winery_results(cases):
    result = subprocess.run(
        ["node", str(Path(__file__).with_name("winery_parity.js"))],
        input=json.dumps(cases), text=True, stdout=subprocess.PIPE, check=True,
    )
    return json.loads(result.stdout)


def _python_winery_resolution(setup):
    env = MachikoroEnv()
    player = env.players[env.current]
    for _ in range(setup["grapes"]):
        env._add_one_card(player, "ブドウ園")
    for index in range(setup["totalWineries"]):
        env._add_one_card(player, "ワイナリー", dormant=index < setup["dormantWineriesBefore"])
    before = player.coins
    env.last_dice = 9
    env._process_income()
    return {"gain": player.coins - before, "dormantAfter": player.dormant["ワイナリー"]}


def winery_approximation_cases():
    setups = [
        {"totalWineries": total, "dormantWineriesBefore": dormant, "grapes": grapes}
        for total, dormant, grapes in [(1, 0, 1), (2, 0, 1), (2, 1, 1), (3, 2, 2)]
    ]
    cases = []
    for setup, js in zip(setups, _js_winery_results(setups), strict=True):
        py = _python_winery_resolution(setup)
        cases.append({
            "card": "ワイナリー",
            **setup,
            "js": js,
            "pythonApprox": py,
            "gainDiff": py["gain"] - js["gain"],
            "dormantDiff": py["dormantAfter"] - js["dormantAfter"],
        })
    return cases


def build_report():
    cases = winery_approximation_cases()
    differences = sum(1 for case in cases if case["gainDiff"] or case["dormantDiff"])
    status = "differs from" if differences else "matches"
    return {
        "schema": "rl-parity-report-v2",
        "knownApproximationCount": differences,
        "knownApproximations": cases,
        "notes": [f"Python RL winery resolution {status} browser GameManager on the tested cases."],
    }


def main():
    parser = argparse.ArgumentParser(description="Print lightweight RL parity diagnostics.")
    parser.add_argument("--format", choices=["json", "text"], default="json")
    args = parser.parse_args()
    report = build_report()
    if args.format == "text":
        print(f"schema={report['schema']} knownApproximationCount={report['knownApproximationCount']}")
        for case in report["knownApproximations"]:
            print(
                f"{case['card']} total={case['totalWineries']} dormant={case['dormantWineriesBefore']} "
                f"grapes={case['grapes']} gainDiff={case['gainDiff']} dormantDiff={case['dormantDiff']}"
            )
        return
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
