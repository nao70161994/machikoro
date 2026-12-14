const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');

runTest('integration: online action ACK停止はwatchdogがpendingを保持して再同期する', () => {
    const rt = loadIntegrationRuntime({ includeOnline: true });
    rt.__test.startLocalGame();
    rt.__test.getGame().phase = rt.GAME_PHASES.BUILD;
    rt.initSocket();
    rt.__test.setOnlineState({
        isOnlineGame: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token-a',
    });

    assert.strictEqual(rt.sendAction('nextTurn', {}), true);
    const pending = rt.localStorage.getItem('onlinePendingAction');
    const snapshot = rt.buildClientRuntimeSnapshot('online-ack-stalled');
    assert.strictEqual(snapshot.onlineActionInFlight, true);
    assert.strictEqual(snapshot.onlineActionInFlightAt > 0, true);
    assert.strictEqual(rt.classifyLikelyFreeze(snapshot), '');
    rt.__test.advanceTime(14999);
    assert.strictEqual(rt.classifyLikelyFreeze(rt.buildClientRuntimeSnapshot('online-ack-waiting')), '');
    rt.__test.advanceTime(1);
    const timedOutSnapshot = rt.buildClientRuntimeSnapshot('online-ack-timed-out');
    assert.strictEqual(rt.classifyLikelyFreeze(timedOutSnapshot), 'online-action-in-flight-stalled');

    assert.strictEqual(rt.recoverFreezeKind('online-action-in-flight-stalled', timedOutSnapshot), true);
    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction'), pending);
    assert.strictEqual(rt.__test.socketEmits.some(event => event.name === 'rejoinRoom'), true);
    assert.strictEqual(rt.buildClientRuntimeSnapshot().isReconnectingOnline, true);
    assert.strictEqual(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'freeze-watchdog-online-action-resync'), true);
});

runTest('integration: online待機一覧は参加枠と自動開始条件を説明する', () => {
    const rt = loadIntegrationRuntime({ includeOnline: true });
    rt.initSocket();
    rt.__test.socketHandlers.roomCreated({
        roomId: 'ROOM01', playerIndex: 0, reconnectToken: 'token-a',
    });
    rt.__test.socketHandlers.playerList(['Alice', '待機中...', 'CPU（普通）']);

    const panel = rt.__test.elements.onlineWaitingPanel.innerHTML;
    assert.ok(panel.includes('参加席 <span>3席</span>'));
    assert.strictEqual((panel.match(/class="room-seat"/g) || []).length, 3);
    assert.ok(panel.includes('Alice</span>'));
    assert.ok(panel.includes('data-seat-state="empty"'));
    assert.ok(panel.includes('空いている席'));
    assert.ok(panel.includes('data-seat-state="cpu"'));
    assert.ok(panel.includes('CPU（普通）</span>'));
    assert.ok(panel.includes('参加枠が揃い、全員が準備完了になると自動開始します'));
    assert.ok(!panel.includes('(3人)'));
    assert.strictEqual(rt.__test.elements.onlineStatus.textContent,
        'ルーム ROOM01。3枠中2人が参加しています。');
});

runTest('integration: Service Worker非対応でも部屋作成・参加の待機中は保存復帰を保留する', () => {
    for (const kind of ['create', 'join']) {
        const rt = loadIntegrationRuntime({ includeOnline: true });
        rt.__test.startLocalGame();
        rt.saveGameState();
        rt.__test.setGame(null);
        const saved = rt.localStorage.getItem('savedGame');
        assert.ok(saved);
        rt.beginOnlineLobbyRequest(kind);
        assert.strictEqual(rt.resumeGame(), false);
        assert.strictEqual(rt.__test.getGame(), null);
        assert.strictEqual(rt.localStorage.getItem('savedGame'), saved);
        rt.showCrashScreen(new Error('lobby pending'));
        assert.strictEqual(rt.__test.elements.crashResumeBtn.style.display, 'none');

        rt.finishOnlineLobbyRequest(kind);
        assert.strictEqual(rt.resumeGame(), true);
        assert.ok(rt.__test.getGame());
    }
});

runTest('integration: バックグラウンド滞在時間を応答確認時間へ算入しない', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame([
        { type: 'human', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'strong' },
    ]);
    game.currentPlayerIndex = 1;
    game.phase = rt.GAME_PHASES.ROLL;
    rt.__test.setCpuPlayers([null, {}]);

    const beforeHidden = rt.updateGameActivityStatus();
    assert.strictEqual(beforeHidden.kind, 'waiting');
    rt.document.hidden = true;
    rt.__test.eventHandlers['document:visibilitychange']();
    rt.__test.advanceTime(60000);
    assert.strictEqual(rt.__test.elements.gameActivityStatus.style.display, 'none');

    rt.document.hidden = false;
    rt.__test.eventHandlers['document:visibilitychange']();
    const resumed = rt.updateGameActivityStatus();
    assert.strictEqual(resumed.kind, 'waiting');
    assert.strictEqual(resumed.elapsedText, '');
    assert.strictEqual(resumed.label.includes('応答を確認中'), false);
});

runTest('integration: 背景復帰時は通信品質も古いonline action時刻を遅延扱いしない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame([
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);
    rt.__test.setOnlineState({
        isOnlineGame: true,
        socket: { connected: true },
        myRoomId: 'ROOM01',
        myPlayerIndex: 0,
    });
    rt.__test.setOnlineActionFlight({ inFlight: true, startedAt: 1000 });

    rt.document.hidden = true;
    rt.__test.eventHandlers['document:visibilitychange']();
    rt.__test.advanceTime(60000);
    rt.document.hidden = false;
    rt.__test.eventHandlers['document:visibilitychange']();

    assert.strictEqual(rt.__test.elements.gameConnectionQuality.textContent, '通信：応答待ち');
    assert.strictEqual(rt.__test.elements.gameConnectionQuality.classList.contains('is-delayed'), false);
});

runTest('integration: 待機室のカード編集は切断時に変更を戻して閉じる', () => {
    const rt = loadIntegrationRuntime({ includeOnline: true });
    rt.initSocket();
    rt.__test.setOnlineState({ myRoomId: 'ROOM01', isRoomHost: true, myOriginalPlayerIndex: 0 });
    rt.__test.hideAllModals();
    const before = rt.GameSelectionState.runtime.snapshot().enabledCards;
    assert.strictEqual(rt.showCardSelect(), true);
    rt.toggleCard('牧場');
    assert.ok(!rt.GameSelectionState.runtime.snapshot().enabledCards.includes('牧場'));
    rt.__test.getOnlineState().socket.connected = false;
    rt.closeCardSelect();
    assert.deepStrictEqual(rt.GameSelectionState.runtime.snapshot().enabledCards, before);
    assert.strictEqual(rt.__test.elements.cardSelectModal.style.display, 'none');
    assert.ok(!rt.__test.socketEmits.some(entry => entry.name === 'manageWaitingRoom'));
});
