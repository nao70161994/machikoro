# PWA RL Model Loading

作成日: 2026-05-19

## 方針

Service Worker の install / update では、アプリ起動に必要な軽量 asset だけを precache します。

RL CPU の browser model JSON は数十 MB 規模になるため、install 時には先読みしません。`AI（深層学習・ランダム）` を選択して `RLModelPortfolio` が model JSON を要求した時点で取得し、Service Worker の runtime cache に保存します。

起動用HTML・JS・CSSはインストール時に再検証し、現行SWのキャッシュを優先します。招待URLのクエリは起動資産の選択に影響しません。必須資産の取得に失敗した更新は有効化されません。キャッシュが個別に消失した場合はネットワークから復旧を試みます。この場合は同一世代を保証できません。

版不一致時の再読込では、同じオリジンのルートで登録され、確認できる全世代のスクリプトが `/sw.js` の登録だけを解除する。キャッシュの削除対象は `machikoro-` で始まる名前に限定する。掃除が失敗した場合も、再読込の直前にオンライン参加・復帰の進行状況を再判定する。更新案内がインストール案内を置き換える際、非表示になるボタンにフォーカスがあれば現在の画面に戻す。

## 期待する挙動

- 初回 install / update は RL model の転送を待たない。
- RL CPU を初めて使う時だけ、該当する portfolio model JSON を取得する。
- model JSON は network-first で取得し、失敗時は同じ Service Worker cache version 内の cached fallback を再利用する。
- 保存再開時は保存されたCPU席を正規化し、指定モデルの読み込み成功後に復元します。取得できない場合は保存を維持して再試行を案内します。
- 新規開始時の model 取得に失敗した場合、既存どおり `CPU（最強）` へ fallback する。

## 実装境界

- `sw.js`
  - `STATIC_ASSETS` は app shell と起動に必要な JS / CSS / icon だけを持つ。
  - `/models/rl_model/portfolio/*.browser.json` は fetch 時に network-first / cached fallback で扱う。
- `js/RLModelPortfolio.js`
  - model JSON の取得タイミングは CPU 作成時のまま維持する。
  - HTTP キャッシュを再検証し、台帳の SHA-256 を fetch の integrity に指定する。HTTP 200 で内容が変わった場合も、同じ版で取得済みの正常なモデルを上書きせず cached fallback を利用する。
  - 取得後もサイズ・SHA-256 とモデル構造を検査する。Service Worker が無い場合は通信失敗時と同じ扱いで再試行する。

## 確認

- `npm run test:pwa`
- `npm run test:static`
- 実ブラウザで PWA を更新し、install/update 時に RL model JSON が一括取得されないことを Network panel で確認する。
- RL CPU を選んだ時だけ model JSON が取得され、オフライン時は Service Worker cache から返ることを確認する。
