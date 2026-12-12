# Online Recovery Notes

作成日: 2026-05-19

## 対象

オンライン再接続、server restart restore、host migration、Undo 同期、ACK timeout 後の再同期を扱う保守メモです。詳細 schema は `docs/online-restore-schema.md`、歴史的な複数端末シナリオ集は `docs/CANONICAL_MIRROR_MANUAL_TEST.md` を参照してください。未確認シナリオはSocket E2E / browser / emulator automationへ移し、routine device checksをユーザーへ依頼しないでください。

## cleanup 方針

`onlineSession` はタイトル画面の再接続導線です。これを削除する操作では、同じ room の復元 bundle も削除します。

再接続中にクライアントのバージョンや市場ルールの互換性が原因で拒否された場合、保存済みの席と復元データを保持し、対応版での再試行を案内します。再戦時の本人情報の送信失敗や、ホスト移譲・サーバー正本の有無により復元を続行できない場合も、保存を保持します。認証拒否や期限切れ、データ破損とは区別します。

削除対象:

- `onlineSession`
- `onlineGameStart`
- `onlineActionLog`
- `onlineStateSnapshot`
- `onlinePendingAction`

この方針により、ユーザーが再接続データを削除した後に古い restore bundle だけが残り、将来の復元条件変更やデバッグで誤候補になる状態を避けます。

## 正本の一時障害

再接続中に正本の読み出し・利用・保存で一時障害が起きた場合は、参加者とホストの両方で再接続情報とその部屋の履歴を保持する。復元元が存在しない場合や破損、認証失敗とは区別する。

開始後にホストが切断した場合は、接続の解除を先に記録する。ホスト番号と世代は候補を保存できた時だけ反映・通知する。保存失敗後は、認証と頻度検査を通った再参加で最後に確定した状態を再保存し、その時点の接続からホストを判断する。操作の保存失敗で止まった部屋はこの再試行の対象外で、切断、遅延した再戦認証の受領通知、再戦からも上書きしない。

施設選択が記録されていない旧対局は、初回開始・再参加ともサーバーの復元と同じく全施設を有効にする。明示された選択はそのまま使う。

## restore rank diagnostics

`restorePayloadRank()` は互換維持のため `{ hostEpoch, actionSeq }` を返します。調査や将来の hostless restore 設計では `restorePayloadRankDetails()` を使い、以下を確認します。

- `gameStartSeq`
- `snapshotSeq`
- `logSeq`（snapshot seq + replayable action count）
- `replayedActionSeq`
- `replayedActionCount`
- `source`

`actionSeq` だけで採用判断を広げる変更は避け、canonical mirror replay と hash 診断を併用します。

## Automation backlog

- 複数端末で再接続、Undo、host 移譲、server restart restore を確認する。
- ACK timeout 後に再同期が走り、二重 action や CPU 二重実行が起きないことを確認する。
- host が復元できない場合の表示と待機状態を確認する。
