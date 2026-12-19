# 統計と保存上書き確認の読み上げ検証

## 自動検証で確認できる範囲

Termux上のChromium 159.0.8154.58で、テスト用の新規ブラウザプロファイルを使って確認した。アクセシビリティツリーの選択ボタンは各操作後に1つで、名前、説明、押下、フォーカスが下表と一致した。人数別の成績見出しにもボタンと同じ「2人戦」を使用する。勝率は選択中のボタンから画面内のラベルと数値を参照する。

| ボタンの名前 | 説明 | 選択直後 |
| --- | --- | --- |
| プレイヤー別・CPU（普通） | 勝率 100% | 押下・フォーカスあり |
| CPU別・CPU（普通） | 勝率 0% | 押下・フォーカスあり |
| プレイヤー別・人数:2 | 勝率 75% | 押下・フォーカスあり |
| 人数別・2人戦 | 勝率 25% | 押下・フォーカスあり |

10人の開始確認では、ダイアログ名に上書きの警告が入り、操作ボタンは「キャンセル」と「はい」のみ。844×390で長文をフォーカスして390×844に戻すと、本文の表示高が247から536になり、全体が収まった時点でキャンセルに移動した。キャンセル後はゲーム開始に復帰。修正前には本文がTab移動の対象から外れてもフォーカスが本文に残ることを単体試験で確認した。

PRと夜間の対象はWebKitとChromiumのモバイル設定（Pixel 7のプロファイルを使用し、統計320×720、確認画面390×844と844×390に指定）。Chromiumではブラウザが支援技術に渡す名前・説明・状態も検査する。実行結果はPRに記録する。

```sh
npx playwright test --project=mobile-webkit --grep @mobile-a11y --workers=1 --retries=0
npx playwright test --project=chromium-mobile-accessibility --workers=1 --retries=0
```

## 実機での確認手順

今回の環境でADBに許可済み端末は表示されず、Termuxから支援技術の設定を確認する権限もなかった。端末設定は変更していない。以下の発話、読み上げカーソル、実際の回転時の挙動は未確認。

1. TalkBackを利用できるAndroid端末で、普段の保存を含まない検証専用のオリジンと新しいプロファイルを用意する。端末名、Android・Chrome・TalkBackのバージョン、文字サイズ、画面方向を記録する。
2. 検証用ページで開発者ツールを使える場合は、次の準備を一度だけ行う。既存データがあれば別の検証環境を使う。通常プレイのデータを削除しない。

```js
(() => {
    const keys = ['gameStats', 'savedGame', 'savedGameV1', 'savedGameHistoryV1', 'onlineSession'];
    if (keys.some(key => localStorage.getItem(key) !== null)) throw new Error('既存データあり');
    const stats = createDefaultStats();
    const bucket = wins => ({ ...stats.all, totalGames: 4, wins });
    stats.players['CPU（普通）'] = bucket(4);
    stats.cpuTypes['CPU（普通）'] = bucket(0);
    stats.players['人数:2'] = bucket(3);
    stats.playerCounts['2'] = bucket(1);
    localStorage.setItem('gameStats', JSON.stringify(stats));
    startGameNow(2, [1, 2].map(n => ({ type: 'human', name: '街' + n })));
    cancelCpuSchedule('reading-check');
    GameRuntimeState.runtime.setCpuPlayers([null, null]);
    setTutorialEnabled(false);
    acceptHotseatHandoff();
    saveGameState();
    GameRuntimeState.runtime.snapshot().game.players[0].coins += 1;
    saveGameState();
    location.reload();
})();
```

3. 「統計」で順にスワイプし、表の各ボタンをダブルタップする。人間とCPU、人間と人数を区別できるか、選択を伝えるか、勝率を聞けるか、読み上げ位置が選んだ項目に残るかを記録する。説明を自動で読まない場合は読み進めて勝率に到達できるかも確認する。
4. ローカル対戦で「1回前の保存データ」を選び、「対戦設定」から「プレイ人数を増やす」を8回押す。横向きで「ゲーム開始」を開く。最初の操作先はキャンセル。「新しい対戦が自動保存されます。中断した対戦は履歴からも消えることがあります。」が人数や席の一覧より前に聞こえるか、読み直せるか、途中で切れたり重複したりしないかを記録する。
5. 2本指で長文を末尾までスクロールして縦→横に回転する。前後のスワイプで背景に移らず、本文と両ボタンを操作できること。キャンセル後は開始ボタンに戻り、保存の世代と内容が変わらず、再表示すると冒頭から読めること。「はい」は押さない。
6. 2人に戻して縦→横→縦を試す。本文の末尾に読み上げ位置を置いたまま回転し、逆スワイプや外付けキーボードのShift+Tabで背景へ抜けないかを確認する。発話内容と読み上げ位置は別々に記録する。
