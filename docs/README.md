# ダイスシティの保守ガイド

現行の仕様を確認するときは次の表から目的別に辿れます。[現在の状態](CURRENT_STATUS.md) の各検証記録は対象のコミットと照合してください。

| 目的 | 読む資料 | 実装の入口 |
|---|---|---|
| 遊び方・画面操作 | [利用ガイド](USER_GUIDE.md)・[アクセシビリティ](ACCESSIBILITY_GUIDE.md) | [タイトルと盤面](../index.html) |
| ルールと設計判断 | [構成](ARCHITECTURE.md)・[カード](CARD_SYSTEM.md)・[ADR](ADR_INDEX.md) | [GameManager](../js/GameManager.js) |
| 復帰・同期 | [同期](ONLINE_SYNC.md)・[再接続](ONLINE_RECOVERY.md)・[復元形式](online-restore-schema.md) | [サーバー](../server.js)・[保存検証](../js/savedGameValidation.js) |
| 配布と運用 | [運用](OPERATIONS.md)・[PWA](PWA_MODEL_LOADING.md)・[リリース](RELEASE_CHECKLIST.md) | [Service Worker](../sw.js) |
| テストの選択 | [変更別チェック](maintenance-checklists.md)・[自動検証](AUTOMATED_RELEASE_TEST.md)・[手動確認](../TESTPLAN.md) | [テストグループ](../tests/run-all.js) |
| CPU・RL研究 | [CPU](CPU_AI.md)・[学習と評価](../scripts/rl/README.md)・[実装間の整合性](RL_PARITY.md) | [モデル台帳](../models/rl_model/registry.json) |

## モジュールと画面を変更する

1. クライアントのスクリプトは `js/` に置き、依存先より後に [index.html](../index.html) で一度だけ読み込みます。`server/` のモジュールはサーバー専用です。[ファイル一覧の取得](../scripts/module-files.js) が両ディレクトリ直下の JS を検出します。
2. CSS は [styles/](../styles/) の該当ファイルを編集します。番号順で 01～06 がタイトル・対局・復帰などの共通部分、07～09 が夕暮れ・街並み・広場、10～14 がカード卓と演出、15～20 が開始導線、操作、コントラスト、住民と卓上の反応です。後続の上書きやメディアクエリの順序を保ちます。
3. `npm run sync:assets` で SW のスクリプト一覧、型検査対象、配信用の単一ファイル `style.css` を更新し、生成差分を一緒に管理します。ESLint はディレクトリから対象を取得します。main・ui・storage・online の個別検査対象は [module-files.js](../scripts/module-files.js) の `separateBrowserRoots` で管理します。同期処理と[型検査ランナー](../scripts/checkjs-root-runner.js) がこの一覧を参照します。
4. `npm run test:static` で再生成漏れ、構文、lint、型を検査します。読み込み順を変更した場合は `node tests/runtime-dependencies.test.js` とブラウザ起動を確認します。静的配信では SW のキャッシュ名を更新し、更新前後の動作も確認します。

## 依存関係を変更する

- [依存順テスト](../tests/runtime-dependencies.test.js) の `prerequisites` は利用側のファイルをキーに、先に読み込む必要があるファイルを列挙します。起動時に直接参照する変数や関数、即時実行関数内の参照は構文木でも検査します。後から呼ぶコールバックや動的な参照に必要な順序は個別に確認して追加します。実際の順序は HTML から取得し、テスト用ランタイムの順序は別の表で確認します。
- 画面固有のグローバル変数は `types/checkjs-*-globals.d.ts` の該当する宣言に追加します。[ESLint 設定](../eslint.config.js) はトップレベルの値宣言を読み取ります。DOM API や型検査対象の通常スクリプトが直接定義する名前だけは、必要な範囲に応じて設定側で管理します。`Window` のプロパティは単独の変数としては登録されません。
- ロビーの要求を模擬するテストは [createLobbyHarness](../tests/helpers/online-lobby-runtime.js) で入力と差し替える処理を指定します。復元テストの実行環境は [クライアント](../tests/helpers/online-runtime.js) と [サーバー](../tests/helpers/server-runtime.js) に分けています。

## 検証範囲を選ぶ

- HTML、CSS、記録した呼び出しの順序は [assertOrder](../tests/helpers/assert-order.js) にテキストまたは配列と、出現すべき要素を順に渡します。各要素の初出位置を比較し、欠落も検出します。
- `npm run test:coverage` は全テストのV8記録をファイル・関数・範囲の位置で統合します。`js/`、`server.js`、`server/`、`scripts/` のうち記録に現れたファイルが対象です。読み込まれなかったファイルやPythonは集計に含みません。
- `npm test` は unit グループです。単独の `npm run test:pwa` と `npm run test:online` はそれぞれ全対象を実行します。CI 内で unit が成功済みのジョブだけが `--after-unit` を渡して重複を除きます。
- `npm run test:all` は登録済み Node テスト全体を各ファイル一度ずつ実行します。負荷試験の内部では複数局を繰り返します。`node tests/run-all.js all --list` で範囲を確認できます。
- `npm run test:batch` は静的検査と上記全体を実行します。Playwright は別途 [ブラウザ試験](AUTOMATED_RELEASE_TEST.md) に従って実行します。

## 履歴を調べる

過去の判断や証跡は既存のパスを維持しています。[技術負債の記録](TECH_DEBT.md)、[ディレクトリ監査](DIRECTORY_REVIEW_GOAL_AUDIT.md)、[RL監査](RL_CPU_GOAL_AUDIT.md)、[カード卓の設計記録](CARD_TABLE_REDESIGN_2026-10-08.md) は各記録時点の資料です。現在の検討項目は[保守バックログ](MAINTENANCE_BACKLOG.md)から確認します。

[2026年12月13日の保守性レビュー対応記録](reviews/maintenance-2026-12-13.md) に、12件の成立条件、修正箇所と回帰テストをまとめています。
[保守性の再レビュー対応記録](reviews/maintenance-followup-2026-12-13.md) に、追加の11件とテスト分割の検証結果をまとめています。
[2026年12月14日の全体レビュー対応記録](reviews/maintenance-2026-12-14.md) に、保存・学習・検査に関する追加12件をまとめています。
[設計改善の実施記録](reviews/architecture-2026-12-14.md) に、変更前後の責務と検証範囲をまとめています。
