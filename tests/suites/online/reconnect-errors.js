const assert = require('assert');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

runTest('handleAppError は別roomのpending actionを消さない', () => {
    const rt = loadOnlineRuntime();
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ACTIVE1',
        seq: 3,
        clientActionId: 'active-action',
    }));
    rt.setOnlineState({
        myRoomId: 'STALE1',
        myOriginalPlayerIndex: 0,
        isReconnectingOnline: false,
    });

    rt.handleAppError('古いタブのエラー');

    assert.strictEqual(JSON.parse(rt.localStorage.getItem('onlinePendingAction')).clientActionId, 'active-action');
});

runTest('handleAppError は一般エラーでは現在roomのpending actionを消さない', () => {
    const rt = loadOnlineRuntime();
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 3,
        clientActionId: 'current-action',
    }));
    rt.setOnlineState({
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        isReconnectingOnline: false,
    });

    rt.handleAppError('現在タブのエラー');

    assert.strictEqual(rt._readPendingOutboundAction().clientActionId, 'current-action');
});

runTest('handleAppError は再接続中にオンラインセッションを破棄して切断する', () => {
    const rt = loadOnlineRuntime();
    let disconnected = false;
    rt.localStorage.setItem('onlineSession', '{"roomId":"ROOM01"}');
    rt.setOnlineState({
        socket: { disconnect() { disconnected = true; } },
        isReconnectingOnline: true,
        isRoomHost: false,
    });
    rt.handleAppError('再接続に失敗');
    assert.strictEqual(disconnected, true);
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, false);
});

runTest('一時的なrecreate拒否はsocketを閉じてもroom-scoped復元bundleを保持する', () => {
    for (const message of [
        'SCHEMA_VERSION_UNSUPPORTED',
        'SCHEMA_CAPABILITY_INVALID',
        'この市場ルールで遊ぶにはアプリを更新してください',
        '再接続情報を更新できませんでした',
        '復元は元のホストのみ実行できます',
        'CANONICAL_STATE_UNAVAILABLE',
        'サーバー側の復元状態を確認できません',
        'サーバー側の復元状態を利用できません',
        'サーバー側の復元状態を保存できませんでした',
        '復元処理を続けて実行できません',
        'ルーム数が上限に達しています。しばらくしてから再試行してください',
        'ルーム作成が短時間に連続しています。少し待ってから再試行してください',
        'ルーム作成が短時間に集中しています。少し待ってから再試行してください',
        '復元処理が短時間に集中しています。少し待ってから再試行してください',
    ]) {
        const rt = loadOnlineRuntime();
        let disconnected = false;
        const session = {
            roomId: 'ROOM01', playerIndex: 0, playerName: 'Alice',
            reconnectToken: 'token', isRoomHost: true,
        };
        const gameStart = { schemaVersion: 2, playerNames: ['Alice', 'Bob'] };
        const roomIndex = [{ schemaVersion: 1, roomId: 'ROOM01', actionSeq: 4 }];
        rt.localStorage.setItem('onlineSession', JSON.stringify(session));
        rt.localStorage.setItem('onlineGameStart:room:ROOM01', JSON.stringify(gameStart));
        rt.localStorage.setItem('onlineActionLog:room:ROOM01', '[{"action":"nextTurn","seq":4}]');
        rt.localStorage.setItem('onlineRestoreRoomIndex', JSON.stringify(roomIndex));
        rt.setOnlineState({
            socket: { disconnect() { disconnected = true; } },
            isReconnectingOnline: true,
            isRoomHost: true,
            myRoomId: 'ROOM01',
            myOriginalPlayerIndex: 0,
            myPlayerName: 'Alice',
            reconnectToken: 'token',
        });

        rt.handleAppError(message);

        assert.strictEqual(disconnected, true, message);
        assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineSession')), session, message);
        assert.deepStrictEqual(
            JSON.parse(rt.localStorage.getItem('onlineGameStart:room:ROOM01')),
            gameStart,
            message
        );
        assert.strictEqual(rt.localStorage.getItem('onlineActionLog:room:ROOM01') != null, true, message);
        const retainedIndex = JSON.parse(rt.localStorage.getItem('onlineRestoreRoomIndex'));
        assert.strictEqual(
            retainedIndex.some(entry => entry.roomId === 'ROOM01' && entry.actionSeq === 4),
            true,
            message
        );
        assert.strictEqual(rt.getOnlineState().isReconnectingOnline, false, message);
        assert.match(rt.document.getElementById('onlineStatus').textContent, /復元データは保持/, message);
    }
});

runTest('rejoinの互換性エラーと一時拒否は通常guestのroom-scoped復元bundleを保持する', () => {
    const compatibilityErrors = [
        'SCHEMA_VERSION_UNSUPPORTED',
        'SCHEMA_CAPABILITY_INVALID',
        'この市場ルールで遊ぶにはアプリを更新してください',
    ];
    for (const message of [
        ...compatibilityErrors,
        '再接続情報を更新できませんでした',
        'CANONICAL_STATE_UNAVAILABLE',
        'サーバー側の復元状態を確認できません',
        'サーバー側の復元状態を利用できません',
        'サーバー側の復元状態を保存できませんでした',
        '再接続処理を続けて実行できません',
        '再接続処理が短時間に集中しています。少し待ってから再試行してください',
    ]) {
        const rt = loadOnlineRuntime();
        let disconnected = false;
        const session = {
            roomId: 'ROOM01', playerIndex: 1, playerName: 'Bob',
            reconnectToken: 'token-b', isRoomHost: false,
        };
        rt.localStorage.setItem('onlineSession', JSON.stringify(session));
        rt.localStorage.setItem('onlineGameStart:room:ROOM01', JSON.stringify({
            schemaVersion: 2,
            playerNames: ['Alice', 'Bob'],
        }));
        rt.localStorage.setItem('onlineActionLog:room:ROOM01', '[{"action":"nextTurn","seq":4}]');
        rt.localStorage.setItem('onlineRestoreRoomIndex', JSON.stringify([
            { schemaVersion: 1, roomId: 'ROOM01', actionSeq: 4 },
        ]));
        rt.setOnlineState({
            socket: { disconnect() { disconnected = true; } },
            isReconnectingOnline: true,
            isRoomHost: false,
            hostlessRestorePending: false,
            myRoomId: 'ROOM01',
            myOriginalPlayerIndex: 1,
            myPlayerName: 'Bob',
            reconnectToken: 'token-b',
        });

        rt.handleAppError(message);

        assert.strictEqual(disconnected, true, message);
        assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineSession')), session, message);
        assert.strictEqual(rt.localStorage.getItem('onlineGameStart:room:ROOM01') != null, true, message);
        assert.strictEqual(rt.localStorage.getItem('onlineActionLog:room:ROOM01') != null, true, message);
        assert.strictEqual(rt.getOnlineState().isReconnectingOnline, false, message);
        const status = rt.document.getElementById('onlineStatus').textContent;
        assert.match(status, /復元データは保持/, message);
        if (compatibilityErrors.includes(message)) {
            assert.match(status, /対応版で「続きから」/, message);
            assert.doesNotMatch(status, /時間をおいて/, message);
        }
    }
});

runTest('hostless選出中の一時的recreate拒否は非hostでも保存を保持してpendingを解除する', () => {
    for (const message of [
        'サーバー側に復元可能な正本があります',
        '復元処理を続けて実行できません',
        'ルーム数が上限に達しています。しばらくしてから再試行してください',
        'ルーム作成が短時間に連続しています。少し待ってから再試行してください',
        'ルーム作成が短時間に集中しています。少し待ってから再試行してください',
        '復元処理が短時間に集中しています。少し待ってから再試行してください',
    ]) {
        const rt = loadOnlineRuntime();
        let disconnected = false;
        const session = {
            roomId: 'ROOM01', playerIndex: 1, playerName: 'Bob',
            reconnectToken: 'token-b', isRoomHost: false,
        };
        const gameStart = { schemaVersion: 2, playerNames: ['Alice', 'Bob'] };
        rt.localStorage.setItem('onlineSession', JSON.stringify(session));
        rt.localStorage.setItem('onlineGameStart:room:ROOM01', JSON.stringify(gameStart));
        rt.localStorage.setItem('onlineRestoreRoomIndex', JSON.stringify([
            { schemaVersion: 1, roomId: 'ROOM01', actionSeq: 4 },
        ]));
        rt.setOnlineState({
            socket: { disconnect() { disconnected = true; } },
            isReconnectingOnline: true,
            isRoomHost: false,
            hostlessRestorePending: true,
            myRoomId: 'ROOM01',
            myOriginalPlayerIndex: 1,
            myPlayerName: 'Bob',
            reconnectToken: 'token-b',
        });

        rt.handleAppError(message);

        assert.strictEqual(disconnected, true, message);
        assert.strictEqual(rt.getOnlineState().hostlessRestorePending, false, message);
        assert.strictEqual(rt.getOnlineState().isReconnectingOnline, false, message);
        assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineSession')), session, message);
        assert.deepStrictEqual(
            JSON.parse(rt.localStorage.getItem('onlineGameStart:room:ROOM01')),
            gameStart,
            message
        );
        assert.strictEqual(rt.localStorage.getItem('onlineRestoreRoomIndex') != null, true, message);
        assert.match(rt.document.getElementById('onlineStatus').textContent, /復元データは保持/, message);
    }
});

runTest('一時的recreate拒否は同期disconnect callback後に最終stateとresume UIを確定する', () => {
    for (const testCase of [
        { name: '通常host', isRoomHost: true, playerIndex: 0, hostlessRestorePending: false },
        { name: 'hostless選出guest', isRoomHost: false, playerIndex: 1, hostlessRestorePending: true },
    ]) {
        const rt = loadOnlineRuntime();
        rt.initSocket();
        const handlers = rt.getSocketHandlers();
        const trace = [];
        rt.__retryCleanupTrace = trace;
        vm.runInContext(`
            updateResumeButton = function() {
                const session = OnlineRuntimeState.runtime.snapshot();
                __retryCleanupTrace.push({
                    step: 'resume-ui',
                    reconnecting: session.isReconnectingOnline,
                    socketNull: session.socket === null,
                });
            };
        `, rt);
        const session = {
            roomId: 'ROOM01',
            playerIndex: testCase.playerIndex,
            playerName: testCase.playerIndex === 0 ? 'Alice' : 'Bob',
            reconnectToken: testCase.playerIndex === 0 ? 'token-a' : 'token-b',
            isRoomHost: testCase.isRoomHost,
        };
        const gameStart = { schemaVersion: 2, playerNames: ['Alice', 'Bob'] };
        rt.localStorage.setItem('onlineSession', JSON.stringify(session));
        rt.localStorage.setItem('onlineGameStart:room:ROOM01', JSON.stringify(gameStart));
        const synchronousSocket = {
            connected: true,
            disconnect() {
                trace.push({ step: 'disconnect' });
                handlers.disconnect();
                trace.push({
                    step: 'disconnect-callback-complete',
                    reconnecting: rt.getOnlineState().isReconnectingOnline,
                });
            },
        };
        rt.setOnlineState({
            socket: synchronousSocket,
            isOnlineGame: true,
            isReconnectingOnline: true,
            isRoomHost: testCase.isRoomHost,
            hostlessRestorePending: testCase.hostlessRestorePending,
            onlineActionInFlight: true,
            myRoomId: 'ROOM01',
            myOriginalPlayerIndex: testCase.playerIndex,
            myPlayerName: session.playerName,
            reconnectToken: session.reconnectToken,
        });

        rt.handleAppError('ルーム数が上限に達しています。しばらくしてから再試行してください');

        const state = rt.getOnlineState();
        assert.strictEqual(state.isReconnectingOnline, false, testCase.name);
        assert.strictEqual(state.socket, null, testCase.name);
        assert.strictEqual(state.onlineActionInFlight, false, testCase.name);
        assert.strictEqual(state.hostlessRestorePending, false, testCase.name);
        assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineSession')), session, testCase.name);
        assert.deepStrictEqual(
            JSON.parse(rt.localStorage.getItem('onlineGameStart:room:ROOM01')),
            gameStart,
            testCase.name
        );
        assert.deepStrictEqual(trace.map(entry => entry.step), [
            'disconnect',
            'disconnect-callback-complete',
            'resume-ui',
        ], testCase.name);
        assert.strictEqual(trace[1].reconnecting, true, testCase.name);
        assert.strictEqual(trace[2].step, 'resume-ui', testCase.name);
        assert.strictEqual(trace[2].reconnecting, false, testCase.name);
        assert.strictEqual(trace[2].socketNull, true, testCase.name);
    }
});

runTest('hostless選出中でも明示的なrecreate不正は従来どおり保存を破棄する', () => {
    const rt = loadOnlineRuntime();
    let disconnected = false;
    rt.localStorage.setItem('onlineSession', JSON.stringify({
        roomId: 'ROOM01', playerIndex: 1, playerName: 'Bob', reconnectToken: 'token-b',
    }));
    rt.localStorage.setItem('onlineGameStart:room:ROOM01', JSON.stringify({ schemaVersion: 2 }));
    rt.setOnlineState({
        socket: { disconnect() { disconnected = true; } },
        isReconnectingOnline: true,
        isRoomHost: false,
        hostlessRestorePending: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 1,
        myPlayerName: 'Bob',
        reconnectToken: 'token-b',
    });

    rt.handleAppError('復元データが不完全です');

    assert.strictEqual(disconnected, true);
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart:room:ROOM01'), null);
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, false);
});

runTest('handleAppError cleanup authorityはclean event parity時に既存effect順を維持する', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        isOnlineGame: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token',
    });
    rt.localStorage.setItem('onlineSession', '{"roomId":"ROOM01"}');
    rt.getOnlineState().socket.connected = false;
    rt.getSocketHandlers().disconnect();
    rt.window.MACHIKORO_ONLINE_RECONNECT_CLEANUP_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_RECONNECT_CLEANUP_EFFECT_AUTHORITY_ENABLED = true;
    assert.strictEqual(rt.getOnlineState().reconnectStateSnapshot.cleanupAuthority.source, 'event');

    rt.handleAppError('再接続に失敗');

    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.strictEqual(rt.getSocketDisconnected(), true);
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, false);
    assert.strictEqual(rt.getOnlineReconnectCleanupEffectSelection().source, 'event');
});

runTest('handleAppError cleanup authorityは履歴不一致時にlegacy cleanupへ戻る', () => {
    const rt = loadOnlineRuntime();
    let disconnected = false;
    rt.window.MACHIKORO_ONLINE_RECONNECT_CLEANUP_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_RECONNECT_CLEANUP_EFFECT_AUTHORITY_ENABLED = true;
    rt.localStorage.setItem('onlineSession', '{"roomId":"ROOM01"}');
    rt.setOnlineState({
        socket: { disconnect() { disconnected = true; } },
        isReconnectingOnline: true,
    });

    rt.handleAppError('再接続に失敗');

    assert.strictEqual(disconnected, true);
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.strictEqual(rt.getOnlineReconnectCleanupEffectSelection().source, 'legacy-fallback');
});

runTest('handleAppError は無効操作時もroomIdなしlegacy pendingを即削除しない', () => {
    const rt = loadOnlineRuntime();
    const emits = [];
    rt.setOnlineState({
        socket: { emit(name, payload) { emits.push({ name, payload }); } },
    });
    vm.runInContext(`
        isOnlineGame = true;
        myRoomId = 'ROOM01';
        myOriginalPlayerIndex = 1;
        myPlayerName = 'Alice';
        reconnectToken = 'token-1';
    `, rt);

    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 1,
        seq: 4,
        clientActionId: 'legacy-roomless-invalid',
    }));

    rt.handleAppError('無効な操作です');

    assert.strictEqual(rt._readPendingOutboundAction().clientActionId, 'legacy-roomless-invalid');
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(emits.length, 1);
    assert.strictEqual(emits[0].name, 'rejoinRoom');
});

runTest('handleAppError は無効操作時にオンライン状態を再同期する', () => {
    const rt = loadOnlineRuntime();
    const emits = [];
    rt.setOnlineState({
        socket: { emit(name, payload) { emits.push({ name, payload }); } },
    });
    vm.runInContext(`
        isOnlineGame = true;
        myRoomId = 'ROOM01';
        myOriginalPlayerIndex = 1;
        myPlayerName = 'Alice';
        reconnectToken = 'token-1';
    `, rt);

    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 1,
        roomId: 'ROOM01',
        seq: 4,
        clientActionId: 'invalid-action',
    }));

    rt.handleAppError('無効な操作です');

    assert.strictEqual(rt._readPendingOutboundAction(), null);
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(emits.length, 1);
    assert.strictEqual(emits[0].name, 'rejoinRoom');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(emits[0].payload)), {
        roomId: 'ROOM01',
        playerIndex: 1,
        playerName: 'Alice',
        reconnectToken: 'token-1',
        gameGeneration: 0,
        clientVersion: 'unknown',
        hostlessRestoreVersion: 1,
        marketRuleVersion: 1,
    });
});
