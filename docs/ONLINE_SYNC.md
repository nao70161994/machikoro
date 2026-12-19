# Online sync

この文書は、オンライン対戦の同期・再接続・復元を変更するときの入口です。
目的は、`server.js` と `js/online.js` を読む前に、どこが正本で、どの状態を壊してはいけないかを短時間で把握できるようにすることです。

## Scope

主な対象ファイル:

- `server.js`: room lifecycle、Socket.IO event、action validation、mirror replay、snapshot compaction、server restart restore。
- `js/online.js` は対戦開始、再参加、保存、再送に必要な処理を組み立て、`initSocket` から接続ごとに登録する。
- `js/onlineSocketRegistry.js` はイベント名と登録順を管理し、交換済みソケットからの通知を入口で除外する。初回開始と再参加のキューは通常受信と同じ4つのハンドラを使う。
- `js/onlineConnectionLifecycleRuntime.js` は接続、切断、ホスト移譲の判断と副作用の順序を管理する。切断時は進行中の復元を中止し、CPUの予約を無効化する。
- `js/onlineReconnectRuntime.js` は試行回数とタイマーを保持する。再参加の要求時は接続状態の更新後にも送信可否を判定する。未接続で待機する間は回数を消費しない。
- `js/onlineSessionNotices.js` は再参加、ホスト移譲、再戦、応援の通知を受ける。再戦では部屋と元の席を照合し、過去の世代を除外する。同世代の再送は受理し、セッション保存に成功した場合に限って応答する。
- `js/onlineRejoinPreparationRuntime.js` は復元が重なったとき、前のキューから新たに受けたスナップショットより古い署名通知と過去のホスト世代を除外する。通常受信で署名対象の手数が保存内容と一致しない場合は、`js/onlineStorage.js` がその部屋の保存を不完全として扱う。
- `js/storage.js`: online session resume entrypoint、resume button、local save / undo helper。
- `js/main.js`: human action gate、CPU scheduling gate、online action send boundary。
- `tests/online.test.js` はクライアントの通信、起動、アクション同期を確認する。
- `tests/online-restore-bundle.test.js` は再参加、未確定の操作、履歴保存、圧縮、書き込み失敗後の復旧を確認する。両ファイルは `tests/helpers/online-runtime.js` のブラウザ環境を使う。
- `tests/online-integration.test.js`: browser-global integration style online checks。
- `tests/server.test.js` はルームの管理、操作検証、ミラーの再生を確認する。
- `tests/server-restore.test.js` は復元の署名検証、置換条件、履歴の圧縮を確認する。両ファイルは `tests/helpers/server-runtime.js` でルームの初期化と後片付けを行う。

## Current authority model

現行実装は「完全な server authoritative state」ではありません。
サーバーは room membership と action order を正本として持ち、ゲーム状態は `GameManager` mirror replay で検証・再構築します。

サーバーが正本として扱うもの:

- room id と room lifecycle。
- player index、player name、reconnect token hash。
- host player index と host epoch。
- accepted action order の `seq`。
- accepted `clientActionId` の重複排除。
- live room 内の `canonicalMirror`。通常の action validation はこの mirror を使い、accepted action ごとに増分更新します。
- action payload が現在の mirror state で合法かどうか。
- `actionLog` 圧縮後の `stateSnapshot`。

クライアントが保持する復元補助:

- `onlineSession`: 再接続に必要な room id、player index、player name、token、host flag。
- `onlineGameStart`: 開始時 payload と restore schema version。
- `onlineActionLog`: ローカルで再生できる accepted action log。
- `onlineStateSnapshot`: 長期対戦で action log を畳み込む snapshot。
- `onlinePendingAction`: 送信済みだが ack 前に切断した可能性がある action。

復元候補を比較する際の進捗は、検証対象の snapshot の連番と、以降のログに含まれる既知の操作件数から算出する。操作名はクライアントとサーバーで共通の `GameActionContract` の登録を参照し、継承したプロパティや未知の操作を数えない。この進捗比較の後も、操作の内容と順序は別途検証する。待機室の席の有効期限と解放はサーバーで管理し、クライアントは期限に達した表示の秒数更新を止める。

注意: client snapshot はサーバー再起動後の復元材料ですが、通常の live room では既存 room の token / host / rank 判定より優先しません。

### Trust boundary and cheating model

現行のオンライン対戦は、知人同士の casual play を前提にした信頼モデルです。サーバーは action の順序、手番、phase、payload 型、有効カード/ランドマーク、mirror replay で検証できる範囲を守りますが、完全な不正耐性を提供していません。

live room では、次は server 由来です。

- `rollDice`, `selectDice`, `rerollDice` の出目。client payload は互換用の placeholder として受け取り、accepted action に記録する出目は server が `crypto.randomInt(1, 7)` で生成します。
- 駅ありの `rollDice` は出目を確定せず、従来通り `selectDice` で server が 1個/2個の出目を発行します。
- 旧clientが送る `forceDice`, `d1`, `d2`, `tunaDice` は live validation 前に server dice へ置き換えられます。

引き続き次は client 由来です。

- server restart 後の `recreateRoom` restore bundle。サーバーは token、host、rank、schema、size、mirror replay を検証しますが、host の local snapshot を復元材料として受け取ります。過去log内のdice値は replay 互換のため検証対象であり、live room の新規dice発行とは別扱いです。
- UI 上の player order 表示。検証では server 側の original player index / shuffled order を区別して扱います。

そのため、公開部屋、ランク戦、賞品付き対戦、恒久的な戦績保存、観戦/replay配信のように不正耐性が必要な運用へ進む場合は、現行設計を完全な server authoritative とみなしてはいけません。live dice と in-memory canonical mirror は導入済みですが、durable/signed restore authority、永続 canonical state、action/state hash の運用、必要なら commit-reveal/server seed 方針、復元 snapshot の保全チェックを先に設計してください。

短期変更では、この casual trust model を壊さないことを優先します。つまり、サーバー検証を強化するときも、既存の再接続、host handoff、server restart restore、snapshot compaction が同じ action log を再生できることをテストで確認してください。

## Room lifecycle

通常開始:

1. Host client emits `createRoom`.
2. Server creates room, assigns host human slot, returns `roomCreated`.
3. Guest clients emit `joinRoom`.
4. Server emits `playerList` after create / join.
5. When human slots are full, server emits `gameStart`.
6. Clients initialize `GameManager` using `playerNames`, `playerSettings`, and `playerOrder`.

Live action:

1. Client calls `sendAction(action, data)`.
2. Client stores `onlinePendingAction` and emits `gameAction`. For dice actions, current clients send placeholder values and wait for server-confirmed dice.
3. Server reads the room `canonicalMirror`. If it is missing or stale against the room snapshot/log marker, it rebuilds the mirror from `stateSnapshot + actionLog`.
4. Server validates actor and phase. For `rollDice` / `selectDice` / `rerollDice`, server replaces client dice fields with server-generated dice before payload validation.
5. Server validates payload, enabled cards / landmarks, undo state.
6. Server assigns next `seq` and applies the accepted action to `canonicalMirror` before storing the action.
7. Server records action, possibly compacts action log. The recorded dice values are the server-generated values.
8. Server emits `gameAction` to other clients and `actionAccepted` to sender.
9. Clients replay the accepted action locally and persist canonical log / seq.

Reconnect:

1. Client reads `onlineSession` and emits `rejoinRoom`.
2. Server validates reconnect token hash for the requested player.
3. Server detaches any stale socket for that player.
4. Server emits `rejoinData` with canonical `gameStartPayload`, `stateSnapshot`, `actionLog`, host fields, and `acceptedClientActions`.
5. Client rebuilds game from payload, snapshot, then remaining log.
6. Client clears pending action if canonical log, snapshot, or `acceptedClientActions` includes it; otherwise it may resend only if current state still allows it.

Server restart restore:

1. Rejoining client receives `ROOM_NOT_FOUND`.
2. Host client sends `recreateRoom` from local restore bundle.
3. Non-host client retries `rejoinRoom` while waiting for host restore.
4. Server validates restore schema, token hash, host identity, rank, snapshot, action log.
5. Server creates restored room and returns `rejoinData`.

## Room lifecycle limits

Room作成入口は、正常な待ち合わせを妨げない範囲で緩いDoS対策を持ちます。2026-05時点の値は `server.js` の `ROOM_LIFECYCLE_LIMITS` が正本です。

- 開始済みroom: 最終activityから2時間でGC対象。
- 未開始room: 最終activityから30分でGC対象。作成直後と参加時に `lastTouchedAt` を更新します。
- 最大room数: 500。新規作成時に期限切れroomを先に掃除してから判定します。
- socket単位の `createRoom` rate limit: 5秒。無効なpayloadや設定不備では記録せず、実際にroomを作る直前だけ記録します。

この制限は公開サービス向けの完全なrate limitではありません。reverse proxy、IP単位制限、永続room storeを導入する場合も、既存の再接続・server restart restore・host handoffを壊さないように同じライフサイクル観点でテストしてください。

## Restore payload limits

After server restart の `recreateRoom` payload は client 由来の復元材料なので、room を作る前に `server/runtimeLimits.js` の `RESTORE_PAYLOAD_LIMITS` で早期拒否します。2026-08時点の上限は以下です。

- JSON概算サイズ: 1 MiB。
- `actionLog`: 最大 1000 entries。live room は通常 200 entries を超えると snapshot へ圧縮されるため、restore 上限は余裕を持たせています。
- 1文字列: 最大 4000 characters。
- payload内の文字列合計: 最大 300000 characters。
- snapshot / undoState 内の player card references: 最大 30000。
- object / array / primitive の合計走査node数: 最大 65536。

上限に当たった payload は `appError` の「復元データが大きすぎます」で拒否します。Socket.IO transport は1 MiBにevent envelopeの64 KiB余裕を加え、application validatorへ到達する前の切断を避けます。長時間対戦の復元を広げる場合は、client側snapshot compaction、application上限、transport上限を同じPRで見直してください。

新規roomをinstallする`recreateRoom`/hostless復元は、通常作成と同じ期限切れcleanup、500室上限、socket/IP作成枠を通ります。既存roomへのrejoin/replaceは新規roomを増やさないため容量枠を消費しません。Hostless復元は最大500 active sessions、1 socketにつき1 active room、1 playerにつき1候補に制限され、最後のrequesterが離れたsessionはtimerごと破棄されます。

既存roomのrecreate tokenはaction-log sanitize/HMAC/replayより前に検証します。復元attemptにはroom作成成功枠と独立したIP入口制限があり、decodeやreplayで失敗する要求も連投できません。一方、cooldown・room上限・IP集中など再試行可能な拒否ではclientのroom-scoped restore bundle/sessionを削除しません。Hostless confirmationで候補が拒否・timeout・切断された場合も、次候補へのrotation中は既存の進行中statusを維持します。

## Restore rank

既存ルームの置換候補を提示できるのは、サーバーが通知した現ホストと保存データのホストがともに自分で、対戦世代が一致する場合に限る。別の参加者がホストなら、手元の `hostEpoch` が高くても受け取った `rejoinData` を適用する。サーバーの署名・本人確認と置換可否の検証は引き続き必須。

同じ対戦世代の新旧判定は次の順で行う。

1. `hostEpoch`
2. maximum known `actionSeq`

`actionSeq` for replacement freshness is derived from replay-backed progress only:

- `stateSnapshot.actionSeq`
- `stateSnapshot.actionSeq + replayable actionLog entry count`

`gameStartPayload.actionSeq` is compatibility/local sequencing metadata and must not be used to outrank an existing restored room. Raw client-supplied `actionLog[].seq` values are diagnostic only; they are not trusted for restore freshness.

This rank exists on both sides:

- Server: `restorePayloadRank`, `isIncomingRestoreNewer`, `canReplaceRestoredRoom`.
- Client freshness rank: `_onlineRestoreRank`, `_isOnlineRestoreRankNewer`.
- Client local sequencing metadata: `_serverOnlineActionSeq` may preserve larger observed seq values for next-action numbering, but it must not be treated as replacement freshness.

Keep these definitions aligned. A future cleanup should move this comparison into a shared helper or add tests that assert equivalent results from representative fixtures.

## Server canonical mirror

### Canonical state store footing

The server has a `server/canonicalStateStore.js` adapter contract with `noop`, `memory`, and opt-in `file` modes. The current free deployment remains on `noop`, so it still relies on signed or host-provided client restore bundles after a process restart. `memory` is test/development-only and does not survive process restarts. The synchronous `file` adapter is implemented for a single service instance on a durable private filesystem; it is not enabled by default and is not suitable for ephemeral disks or multiple instances.

The stored record shape is intentionally limited to canonical server fields: `gameStartPayload`, compacted `stateSnapshot`, residual `actionLog`, accepted client-action refs, host metadata, action sequence, and timestamps. The file adapter writes atomically after accepted actions and compaction; when configured as authoritative, restore admission loads server state before considering client `recreateRoom` data and gives it priority. Enable it only with the durable single-instance settings and operational constraints in `docs/OPERATIONS.md` and `docs/ADR_RESTORE_TRUST_BOUNDARY.md`.


Live rooms keep an in-memory `canonicalMirror` after game start or server-side restore. The mirror is not serialized to clients and is safe to discard: if it is missing or stale, server validation rebuilds it from `stateSnapshot + actionLog`.

Staleness is tracked by the restore rank actionSeq and the current actionLog length. This keeps tests and restore paths that replace `actionLog` or `stateSnapshot` from accidentally validating against an old in-memory mirror.

Accepted actions are applied to `canonicalMirror` before they are appended to `actionLog`. If compaction runs, the snapshot/log remain the recovery source, while the in-memory mirror stays current for the next live action.

Each current mirror marker also stores a lightweight deterministic state hash. When a stale mirror is rebuilt, the server compares the stored hash with the current in-memory mirror hash; if they differ, it records `lastCanonicalMirrorMismatch` on the room and writes a `canonical mirror mismatch detected` warning with the old/rebuilt hashes. Normal stale rebuilds caused only by actionLog growth do not warn.

## Host ownership rules

Host is special because online CPU turns are host-driven.

Rules:

- `hostPlayerIndex` is an original player index, not shuffled game turn index.
- `myPlayerIndex` is the shuffled game index used by local UI / current turn checks.
- `myOriginalPlayerIndex` is the server-facing identity used for reconnect and host comparison.
- Only the current host may drive CPU actions.
- On `hostChanged`, clients must update both in-memory host state and persisted `onlineGameStart`.
- A stale local host flag must not override server `gameStart` / `rejoinData`.

High-risk flows:

- create room failure followed by join room.
- host disconnect followed by guest promotion.
- server restart where an old host and new host both have restore bundles.
- pending CPU action from old host after host handoff.

## Snapshot and action log fields

Snapshot fields currently needed by online replay:

- players: `name`, `coins`, `cards`, `dormantIndices`, `landmarks`, `itVentureCoins`, `hasYakusho`
- game state: `currentPlayerIndex`, `phase`, `log`
- dice state: `lastDiceResult`, `lastDice1`, `lastDice2`, `pendingTunaDice`
- turn state: `builtThisTurn`, `usedReroll`, `turnCount`, `hadAmusementParkAtRoll`
- pending effects: `pendingTV`, `pendingBusiness`, `pendingCleaning`, `pendingMover`, `pendingRenovation`, `pendingIT`
- shop / undo: `shopStock`, `undoState`
- sync: `actionSeq`

When adding a new `GameManager` state field, check:

- `buildOnlineSnapshot`
- `restoreOnlineSnapshot`
- `serializeMirrorState`
- `restoreMirrorState`
- `validateMirrorSnapshot`
- local save / resume if the state also affects local games
- undo snapshot if the state can change during build / undo windows

## Event schema checklist

Socket events used by the online flow:

- `createRoom`: client -> server, lobby configuration.
- `roomCreated`: server -> host, room id, player index, reconnect token.
- `joinRoom`: client -> server, room id, name, client version.
- `roomJoined`: server -> guest, player index, reconnect token.
- `playerList`: server -> room, lobby display.
- `gameStart`: server -> room, canonical start payload.
- `gameAction`: client -> server for requested action; server -> clients for accepted remote action.
- `actionAccepted`: server -> sender, canonical accepted action.
- `rejoinRoom`: client -> server, reconnect credentials.
- `rejoinData`: server -> client, canonical restore bundle. Includes `acceptedClientActions` as non-replay ack metadata for compacted pending actions.
- `recreateRoom`: host client -> server, local restore bundle after server restart.
- `playerRejoined`: server -> room, log display.
- `playerDisconnected`: server -> room, log display.
- `hostChanged`: server -> room, new host and host epoch.
- `appError`: server -> client, application-level failure. Do not use Socket.IO transport `error` for these.

## Phase 1 improvement backlog

Small PR candidates, in safe order:

1. Add tests that compare client/server restore rank fixtures.
2. Introduce a client helper for host state persistence used by `gameStart`, `rejoinData`, `hostChanged`, and resume.
3. Introduce an online restore store helper for localStorage key names and bundle read/write/clear.
4. Add a snapshot key consistency test for client snapshot and server mirror snapshot.
5. Document action payload schema per action before changing dispatch logic.
6. Move server mirror replay helpers out of the Socket.IO handler area without changing behavior.
7. Introduce an action registry table after the existing behavior is covered by tests.

## Verification

For online behavior changes, run at minimum:

```bash
node --check server.js
node --check js/online.js
node --check js/storage.js
node --check js/main.js
npm run test:online
npm test
```

Manual checks remain important for:

- create / join with multiple browsers.
- reconnect after browser refresh.
- host disconnect and host handoff.
- server restart restore.
- CPU turn after host handoff.
- Undo sync across clients.

Use `TESTPLAN.md` for high-risk manual coverage.

## 2026-07-15 Reconnect durability boundary

- ACK待機は同じ`clientActionId`だけを完了扱いにし、timeout時はpendingを保持してcanonical rejoinで照合する。既存event名、payload、UUID形式action IDは維持する。
- restore中のlive eventは最大256件のqueueへ隔離し、overflowやsequence gapでは適用を続けず再同期する。別restore generationのcallbackは状態を確定しない。
- 自動確認は2クライアントaction再接続、4人完走/host移譲/圧縮、3回nightly soak、Ubuntu WebKitで成功。server再起動file persistenceはこの採用単位に含まない。
- action stream ID/watermark and non-host canonical replacement remain deferred protocol/authority changes. The durable file store is implemented as an opt-in single-instance adapter, but remains disabled for the current free deployment. Real-device iPhone Safari remains unverified.

## 2026-07-15 Protocol compatibility decision

- Current clients and servers continue to use legacy opaque `clientActionId` values and exact ACK matching. There is no feature negotiation for stream watermarks.
- Dotted monotonic IDs are rejected by the current server, and non-host canonical replacement remains forbidden.
- Rolling deployment requirements and deferred protocol work are recorded in `docs/PROTOCOL_COMPATIBILITY.md`.
- The production handshake workflow only connects and closes; it does not create/join a room or emit a game action.
