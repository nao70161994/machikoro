# RL Parity Notes

作成日: 2026-05-19

更新日: 2026-12-13

## 方針

実ゲームの正本は JavaScript の `GameManager` です。Python RL 環境は学習速度と状態表現のために一部を集約近似しているため、採用判断では次を分けて扱います。

- JS runtime / browser export の不一致: バグとして扱う。
- Python training env の既知近似: 診断 report に明示し、勝率や方策傾向を見るときの注意点として扱う。

## 追加した診断

`scripts/rl/parity_report.py` は軽量な parity report を出力します。

```sh
python3 -m scripts.rl.parity_report
python3 -m scripts.rl.parity_report --format text
```

診断には Python と Node.js が必要です。ワイナリーの総数、休業数、ブドウ園の枚数を変えた同じ4局面を、出目9で `GameManager.processIncome()` と `MachikoroEnv._process_income()` に渡します。`gainDiff` と `dormantDiff` はそれぞれ収入と処理後の休業枚数について、Python の値から JS の値を引いた差です。既存のレポート形式を保つため `knownApproximations` は一致した局面も含み、`knownApproximationCount` は差があった局面数だけを示します。実行に失敗した場合はエラーになります。

## 多人数の対象選択

`scripts/rl/target_selection.py` が対象の候補、選択、学習用記録、模倣学習を担当します。両言語で状態ベクトルと対象選択の相手順を共有し、同点なら席順を維持します。決定的な選択は候補のスコアだけを比較し、抽選と勾配の計算は候補だけで確率を正規化します。候補がない場合は既存の対象選択規則に戻ります。

## 建設の実行

通常 CPU と RL CPU は `chooseBuildAction` で建設を提案し、ローカルでは共通のエンジン、オンラインでは `CPUBuildExecution` の送信条件を通ります。自己対戦用の `build` も共通の実行器に委譲します。在庫表を与えた場合、キーのない施設は購入できません。在庫表なしの推論用 `actionMask` は初期在庫を使います。

## 運用

- RL model adoption review では、`npm run test:rl` と合わせて parity report を確認する。
- ワイナリー寄りのモデルを評価する場合は、report の known approximation を registry / review の注意点に含める。
- 未知の trace 差分が出た場合は `npm run compare-rl-match-trace` で最初にズレた step を確認し、既知近似か実装バグかを分ける。
