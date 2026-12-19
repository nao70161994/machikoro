"""Command line options and reward settings for scripts.rl.train."""

import argparse


def build_parser():
    parser = argparse.ArgumentParser()
    parser.add_argument("--games",      type=int,   default=10000, help="学習ゲーム数")
    parser.add_argument("--eval-every", type=int,   default=1000,  help="評価間隔")
    parser.add_argument("--hidden",     type=int,   default=256,   help="隠れ層ニューロン数")
    parser.add_argument("--lr",         type=float, default=3e-4,  help="学習率")
    parser.add_argument("--seed",       type=int,   default=None,  help="Python random / numpy の乱数seed（未指定なら固定しない）")
    parser.add_argument("--epsilon",    type=float, default=0.20,  help="ε-greedy 初期探索率")
    parser.add_argument("--train-opponents", default="random=0.7,pool=0.3", help="学習時に混ぜる相手の重み指定 random/self/pool/weak/normal/strong/expert")
    parser.add_argument("--player-count", type=int, default=2, help="Python学習環境の固定プレイヤー人数（2〜10、3人以上は多人数用状態表現）")
    parser.add_argument("--player-count-min", type=int, default=None, help="学習ゲームごとにランダム化する最小プレイヤー人数（2〜10）。未指定なら --player-count 固定")
    parser.add_argument("--player-count-max", type=int, default=None, help="学習ゲームごとにランダム化する最大プレイヤー人数（2〜10）。未指定なら --player-count 固定")
    parser.add_argument("--player-counts", default="", help="学習対象人数のCSV（例: 3,4,5,10）。指定時は範囲内の中間人数を含めない")
    parser.add_argument("--self-learn-both-sides", action="store_true", help="opponent=self の学習ゲームで両席の行動を学習対象にする")
    parser.add_argument("--target-oversample-ratio", type=float, default=0.0, help="target head勾配を目標比率相当まで重み付けする（0で無効）")
    parser.add_argument("--target-oversample-max-multiplier", type=float, default=4.0, help="target head勾配の最大重み倍率")
    parser.add_argument("--target-head-lr", type=float, default=0.0, help="target head専用学習率（0なら共有学習率を継承）")
    parser.add_argument("--rare-pending-oversample-ratio", type=float, default=0.0, help="Business gate/give/take遷移を目標比率相当まで重み付けする（0で無効）")
    parser.add_argument("--rare-pending-oversample-max-multiplier", type=float, default=4.0, help="Business head勾配の最大重み倍率")
    parser.add_argument("--cpu-opponent-impl", choices=("python", "js-oracle"), default="python", help="weak以外のCPU相手の実装 python/js-oracle")
    parser.add_argument("--js-cpu-oracle", action="store_true", help="互換エイリアス: --cpu-opponent-impl js-oracle")
    parser.add_argument("--imitation-games", type=int, default=0, help="RL前にCPU教師行動で模倣学習するゲーム数（0で無効）")
    parser.add_argument("--imitation-opponents", default="normal,strong", help="模倣学習で教師に使うCPU difficulty CSV")
    parser.add_argument("--imitation-max-steps", type=int, default=1200, help="模倣学習1試合あたりの最大 step 数")
    parser.add_argument("--imitation-progress-every", type=int, default=10, help="模倣学習の進捗を表示するゲーム間隔（0で無効）")
    parser.add_argument("--imitation-refresh-games", type=int, default=0, help="学習中に周期的に追加する模倣学習ゲーム数（0で無効）")
    parser.add_argument("--imitation-refresh-every", type=int, default=0, help="模倣リフレッシュを実行する学習ゲーム間隔（0で無効）")
    parser.add_argument("--pending-curriculum-samples", type=int, default=0, help="学習前に生成するTV/Business/Mover教師局面数（0で無効）")
    parser.add_argument("--pending-curriculum-refresh-samples", type=int, default=0, help="学習中に周期追加するpending教師局面数（0で無効）")
    parser.add_argument("--pending-curriculum-refresh-every", type=int, default=0, help="pending curriculumを追加する学習ゲーム間隔（0で無効）")
    parser.add_argument("--pending-curriculum-head-lr", type=float, default=0.0, help="curriculum中だけ使うpolicy/Business head学習率（0なら通常値）")
    parser.add_argument("--load",       action="store_true",       help="既存モデルを読み込む")
    parser.add_argument("--load-checkpoint", default="", help="指定checkpointから読み込む（.npz 拡張子あり/なし両対応）")
    parser.add_argument("--js-eval-games", type=int, default=0,    help="JS CPU 相手の評価ゲーム数（0で無効）")
    parser.add_argument("--js-eval-opponents", default="strong,expert", help="JS CPU 評価対象 difficulty のCSV")
    parser.add_argument("--js-eval-lineups", default="", help="JS評価のlineup指定。例: rl,weak,normal,strong;rl,normal,normal,strong")
    parser.add_argument("--initial-eval-games", type=int, default=200, help="学習開始前の vs ランダム評価ゲーム数")
    parser.add_argument("--eval-random-games", type=int, default=200, help="定期評価での vs ランダム評価ゲーム数")
    parser.add_argument("--eval-heuristic-games", type=int, default=50, help="定期評価でのヒューリスティック評価ゲーム数")
    parser.add_argument("--eval-pool-games", type=int, default=50, help="定期評価での opponent pool 評価ゲーム数")
    parser.add_argument("--final-eval-random-games", type=int, default=500, help="学習終了時の vs ランダム評価ゲーム数")
    parser.add_argument("--final-eval-heuristic-games", type=int, default=100, help="学習終了時のヒューリスティック評価ゲーム数")
    parser.add_argument("--final-eval-pool-games", type=int, default=100, help="学習終了時の opponent pool 評価ゲーム数")
    parser.add_argument("--pool-update-every", type=int, default=5000, help="過去モデルpoolへsnapshotを追加するゲーム間隔（0で無効）")
    parser.add_argument("--pool-max-size", type=int, default=5, help="保持する過去モデルsnapshot数")
    parser.add_argument("--progress-every", type=int, default=0, help="軽量な進捗表示を出すゲーム間隔（0で無効）")
    parser.add_argument("--checkpoint-every", type=int, default=0, help="評価なしで progress checkpoint を保存するゲーム間隔（0で無効）")
    parser.add_argument("--debug-game-seconds", type=float, default=0.0, help="指定秒数ごとに学習ゲーム内の軽量debugログを出す（0で無効）")
    parser.add_argument("--debug-train-batch", action="store_true", help="train() batch の件数と所要時間をdebug表示する")
    parser.add_argument("--train-batch-size", type=int, default=8, help="何ゲーム分の遷移をまとめて train() するか")
    parser.add_argument("--loss-episode-replay-probability", type=float, default=0.0, help="終局した敗戦episodeを完全な境界のまま1回再学習する確率（0〜1）")
    parser.add_argument("--max-steps", type=int, default=3000, help="学習ゲーム1試合あたりの最大 step 数")
    parser.add_argument("--eval-max-steps", type=int, default=3000, help="評価ゲーム1試合あたりの最大 step 数")
    parser.add_argument("--reward-coin", type=float, default=0.0, help="自分のコイン増加に対する中間報酬係数")
    parser.add_argument("--reward-opp-coin", type=float, default=0.0, help="相手のコイン増加に対するペナルティ係数")
    parser.add_argument("--reward-asset", type=float, default=0.0, help="自分の総資産増加に対する中間報酬係数")
    parser.add_argument("--reward-opp-asset", type=float, default=0.0, help="相手の総資産増加に対するペナルティ係数")
    parser.add_argument("--reward-landmark", type=float, default=0.2, help="自分のランドマーク建設に対する中間報酬係数")
    parser.add_argument("--reward-opp-landmark", type=float, default=0.0, help="相手のランドマーク建設に対するペナルティ係数")
    parser.add_argument("--reward-interaction-build", type=float, default=0.0, help="赤・紫カード建設に対する戦略報酬（0で無効）")
    parser.add_argument("--reward-harbor-build", type=float, default=0.0, help="港・漁船系の建設に対する戦略報酬（0で無効）")
    parser.add_argument("--reward-engine-build", type=float, default=0.0, help="青・緑カード建設に対する戦略報酬（0で無効）")
    parser.add_argument("--build-pass-affordable-penalty", type=float, default=0.0, help="購入可能なbuild phaseでpassした時の中間報酬ペナルティ（0で無効）")
    parser.add_argument("--reward-clip", type=float, default=0.3, help="1行動あたりの中間報酬クリップ値（0で無効）")
    parser.add_argument("--terminal-win", type=float, default=1.0, help="終局時の勝利報酬")
    parser.add_argument("--terminal-loss", type=float, default=-1.0, help="終局時の敗北報酬")
    parser.add_argument("--terminal-draw", type=float, default=-1.0, help="終局時の引き分け/未決着報酬")
    parser.add_argument("--terminal-landmark-diff", type=float, default=0.0, help="終局時ランドマーク数差の報酬係数")
    parser.add_argument("--terminal-landmark-value-diff", type=float, default=0.0, help="終局時ランドマーク建設済コスト差の報酬係数")
    parser.add_argument("--terminal-asset-diff", type=float, default=0.0, help="終局時総資産差の報酬係数")
    parser.add_argument("--terminal-coin-diff", type=float, default=0.0, help="終局時コイン差の報酬係数")
    parser.add_argument("--terminal-diff-clip", type=float, default=30.0, help="終局時の資産差/コイン差クリップ値（0で無効）")
    parser.add_argument("--terminal-airport-progress", type=float, default=0.0, help="終局時、空港未建設の所持コイン進捗に対する報酬係数（0で無効）")
    parser.add_argument("--terminal-airport-progress-clip", type=float, default=30.0, help="空港進捗報酬の所持コイン上限（0で無効）")
    parser.add_argument("--metrics-csv", default="", help="評価指標を追記する CSV パス")
    parser.add_argument("--run-label", default="", help="metrics CSV に残す run ラベル")
    parser.add_argument("--model-path", default="", help="run-local checkpoint の保存先（既定: models/rl_model/runs/<run-label>/model）")
    parser.add_argument("--summary-output", default="", help="metrics CSV 集計の出力パス")
    parser.add_argument("--summary-format", default="text", help="metrics 集計の出力形式（text/json）")
    parser.add_argument("--summary-baseline-run", default="", help="metrics 集計時の baseline run")
    parser.add_argument("--summary-weights", default="", help="metrics 集計時の opponent 重み指定")
    parser.add_argument("--summary-draw-penalty", type=float, default=0.25, help="metrics 集計時の draw penalty")
    parser.add_argument("--summary-exhausted-penalty", type=float, default=0.01, help="metrics 集計時の exhausted penalty")
    parser.add_argument("--summary-run-index-csv", default="", help="metrics 集計時に run index を書き出す CSV パス")
    parser.add_argument("--summary-config-index-csv", default="", help="metrics 集計時に config index を書き出す CSV パス")
    parser.add_argument("--best-checkpoint", default="", help="best checkpoint の退避先（.npz 拡張子なし）")
    parser.add_argument("--best-checkpoint-top-k", type=int, default=1, help="保存する best checkpoint 候補数。2以上で .top2/.top3... も保存")
    parser.add_argument("--restore-best-at-end", action="store_true", help="学習終了時に best checkpoint を通常モデルへ復元する")
    return parser


def training_configs(args):
    reward_config = {
        "coin": args.reward_coin,
        "opp_coin": args.reward_opp_coin,
        "asset": args.reward_asset,
        "opp_asset": args.reward_opp_asset,
        "landmark": args.reward_landmark,
        "opp_landmark": args.reward_opp_landmark,
        "interaction_build": args.reward_interaction_build,
        "harbor_build": args.reward_harbor_build,
        "engine_build": args.reward_engine_build,
        "build_pass_affordable_penalty": args.build_pass_affordable_penalty,
        "clip": args.reward_clip,
    }
    terminal_config = {
        "win": args.terminal_win,
        "loss": args.terminal_loss,
        "draw": args.terminal_draw,
        "landmark_diff": args.terminal_landmark_diff,
        "landmark_value_diff": args.terminal_landmark_value_diff,
        "asset_diff": args.terminal_asset_diff,
        "coin_diff": args.terminal_coin_diff,
        "diff_clip": args.terminal_diff_clip,
        "airport_progress": args.terminal_airport_progress,
        "airport_progress_clip": args.terminal_airport_progress_clip,
    }
    curriculum_config = {
        "lossEpisodeReplayVersion": 1,
        "lossEpisodeReplayProbability": min(max(args.loss_episode_replay_probability, 0.0), 1.0),
        "lossEpisodeReplayEpisodes": 0,
        "lossEpisodeReplaySteps": 0,
    }
    return reward_config, terminal_config, curriculum_config
