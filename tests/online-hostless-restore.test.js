'use strict';

const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const { loadOnlineRuntime } = require('./helpers/online-runtime');

function seedHostlessRestoreBundle(runtime, overrides = {}) {
    runtime.initSocket();
    runtime.setOnlineState({
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 1,
        myPlayerName: 'Guest',
        reconnectToken: 'token-guest',
        isReconnectingOnline: true,
    });
    const gameStartPayload = Object.assign({
        schemaVersion: 2,
        playerNames: ['Host', 'Guest'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        playerOrder: [0, 1],
        hostPlayerIndex: 0,
        hostEpoch: 1,
        actionSeq: 4,
        reconnectTokenHashes: ['hash-host', 'hash-guest'],
        hostlessRestoreCapabilities: [1, 1],
        hostlessRestoreGeneration: 2,
        hostlessRestoreCount: 1,
        enabledCards: runtime.CARDS.map(card => card.name),
        enabledLandmarks: runtime.Player.landmarkNames(),
    }, overrides);
    runtime.localStorage.setItem('onlineGameStart', JSON.stringify(gameStartPayload));
    runtime.localStorage.setItem('onlineStateSnapshot', JSON.stringify({ actionSeq: 4 }));
    runtime.localStorage.setItem('onlineActionLog', JSON.stringify([]));
    runtime.localStorage.setItem('onlineRestoreAudit', JSON.stringify({ version: 1 }));
    return {
        handlers: runtime.getSocketHandlers(),
        gameStartPayload,
    };
}

runTest('hostless retry exhaustionは対応clientだけ軽量requestへ移行する', () => {
    const runtime = loadOnlineRuntime();
    seedHostlessRestoreBundle(runtime);

    assert.strictEqual(runtime._finishRejoinRetryTimeout(), true);
    const emitted = runtime.getSocketEmits().pop();
    assert.strictEqual(emitted.name, 'requestHostlessRestore');
    assert.strictEqual(Object.hasOwn(emitted.payload, 'stateSnapshot'), false);
    assert.strictEqual(Object.hasOwn(emitted.payload, 'actionLog'), false);
    assert.strictEqual(runtime.getOnlineState().hostlessRestorePending, true);
    assert.strictEqual(runtime._finishRejoinRetryTimeout(), true);
    assert.strictEqual(runtime.getSocketEmits().length, 0);
});

runTest('hostless collection通知後だけraw候補を送信する', () => {
    const runtime = loadOnlineRuntime();
    const { handlers } = seedHostlessRestoreBundle(runtime);
    runtime._requestHostlessRestore();
    const beforeCollection = runtime.getSocketEmits().filter(event =>
        event.name === 'submitHostlessRestoreCandidate'
    );
    assert.strictEqual(beforeCollection.length, 0);

    handlers.hostlessRestoreCollect({ roomId: 'ROOM01', generation: 2 });
    const emitted = runtime.getSocketEmits().pop();
    assert.strictEqual(emitted.name, 'submitHostlessRestoreCandidate');
    assert.strictEqual(emitted.payload.generation, 2);
    assert.strictEqual(emitted.payload.attemptCount, 1);
    assert.strictEqual(emitted.payload.stateSnapshot.actionSeq, 4);
    assert.strictEqual(emitted.payload.actionLog.length, 0);
    assert.strictEqual(emitted.payload.restoreAudit.version, 1);
});

runTest('hostless確認modalは承認と明示拒否を別payloadで返す', () => {
    const runtime = loadOnlineRuntime();
    const { handlers } = seedHostlessRestoreBundle(runtime);

    handlers.hostlessRestoreConfirmation({ roomId: 'ROOM01', candidateCount: 2 });
    let confirmation = runtime.getConfirmRequests().pop();
    assert.match(confirmation.message, /2人/);
    assert.deepStrictEqual({ ...confirmation.options }, { okLabel: '暫定復元する', intent: 'start' });
    confirmation.onCancel();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getSocketEmits().pop())), {
        name: 'confirmHostlessRestore',
        payload: { roomId: 'ROOM01', approved: false },
    });

    handlers.hostlessRestoreConfirmation({ roomId: 'ROOM01', candidateCount: 2 });
    confirmation = runtime.getConfirmRequests().pop();
    confirmation.onOk();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getSocketEmits().pop())), {
        name: 'confirmHostlessRestore',
        payload: { roomId: 'ROOM01', approved: true },
    });
});

runTest('hostless確認を開いた後に部屋・原席・socketが変わったら応答を送らない', () => {
    for (const replacement of [{ myRoomId: 'ROOM02' }, { myOriginalPlayerIndex: 0 }, { socket: null }]) {
        const runtime = loadOnlineRuntime();
        const { handlers } = seedHostlessRestoreBundle(runtime);
        handlers.hostlessRestoreConfirmation({ roomId: 'ROOM01', candidateCount: 2 });
        const confirmation = runtime.getConfirmRequests().pop();
        runtime.setOnlineState(replacement);
        if (replacement.socket === null) runtime.initSocket();
        confirmation.onOk();
        confirmation.onCancel();
        assert.strictEqual(runtime.getSocketEmits().length, 0);
    }
});

runTest('hostless不一致statusはeffect flag有効でも固有案内とbundleを保持する', () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_RECONNECT_STATUS_EFFECT_AUTHORITY_ENABLED = true;
    const { handlers, gameStartPayload } = seedHostlessRestoreBundle(runtime);
    runtime._requestHostlessRestore();

    handlers.hostlessRestoreStatus({
        roomId: 'ROOM01',
        reason: 'candidate-mismatch',
        candidateCount: 2,
    });

    assert.strictEqual(
        runtime.localStorage.getItem('onlineGameStart'),
        JSON.stringify(gameStartPayload)
    );
    assert.match(runtime.document.getElementById('onlineStatus').textContent, /多数決では復元しません/);
    assert.match(runtime.document.getElementById('onlineStatus').textContent, /明示的に破棄/);
    assert.strictEqual(runtime.getOnlineState().hostlessRestorePending, false);
    assert.strictEqual(runtime.getOnlineState().reconnectState, 'failed');
});

runTest('hostless rate/cap拒否はpendingを解除し保存を保持して再試行可能にする', () => {
    for (const reason of ['start-rate-limit', 'session-limit']) {
        const runtime = loadOnlineRuntime();
        const { handlers, gameStartPayload } = seedHostlessRestoreBundle(runtime);
        runtime._requestHostlessRestore();

        handlers.hostlessRestoreStatus({ roomId: 'ROOM01', reason });

        assert.strictEqual(runtime.getOnlineState().hostlessRestorePending, false, reason);
        assert.strictEqual(runtime.getOnlineState().reconnectState === 'failed', false, reason);
        assert.strictEqual(
            runtime.localStorage.getItem('onlineGameStart'),
            JSON.stringify(gameStartPayload),
            reason
        );
        assert.match(runtime.document.getElementById('onlineStatus').textContent, /一時的に混み合っています/, reason);
        assert.strictEqual(runtime._requestHostlessRestore(), true, reason);
    }
});

runTest('対局前のホスト不在復元は承認待ちを保ち、拒否後の明示操作だけで切り替える', () => {
    for (const reason of ['session-limit', 'invalid-payload']) {
        const runtime = loadOnlineRuntime();
        const { handlers, gameStartPayload } = seedHostlessRestoreBundle(runtime);
        runtime._requestHostlessRestore();
        handlers.hostlessRestoreStatus({ roomId: 'ROOM01', reason: 'quorum-ready', stage: 'confirming' });
        assert.strictEqual(runtime.prepareOnlineLobbyEntry(), false);
        assert.strictEqual(runtime.getOnlineState().hostlessRestorePending, true);
        handlers.hostlessRestoreStatus({ roomId: 'ROOM01', reason });
        assert.strictEqual(runtime.onlineSessionSnapshot().myRoomId, 'ROOM01');
        assert.strictEqual(runtime.prepareOnlineLobbyEntry(), true);
        assert.strictEqual(runtime.onlineSessionSnapshot().myRoomId, null);
        assert.strictEqual(runtime.getOnlineState().isReconnectingOnline, false);
        assert.strictEqual(runtime.localStorage.getItem('onlineGameStart'), JSON.stringify(gameStartPayload));
    }
});

runTest('hostless未知拒否はpendingを必ず解除してfailedへ遷移する', () => {
    for (const reason of ['invalid-token', 'invalid-payload', 'future-server-rejection']) {
        const runtime = loadOnlineRuntime();
        const { handlers, gameStartPayload } = seedHostlessRestoreBundle(runtime);
        runtime._requestHostlessRestore();

        handlers.hostlessRestoreStatus({ roomId: 'ROOM01', reason });

        assert.strictEqual(runtime.getOnlineState().hostlessRestorePending, false, reason);
        assert.strictEqual(runtime.getOnlineState().reconnectState, 'failed', reason);
        assert.strictEqual(
            runtime.localStorage.getItem('onlineGameStart'),
            JSON.stringify(gameStartPayload),
            reason
        );
        assert.match(runtime.document.getElementById('onlineStatus').textContent, /明示的に破棄/, reason);
    }
});

runTest('hostless承認後は新host以外だけ通常rejoinへ合流する', () => {
    const guestRuntime = loadOnlineRuntime();
    const { handlers } = seedHostlessRestoreBundle(guestRuntime);
    handlers.hostlessRestoreApproved({
        roomId: 'ROOM01',
        hostPlayerIndex: 2,
        provisional: true,
    });
    assert.strictEqual(guestRuntime.getSocketEmits().pop().name, 'rejoinRoom');

    const hostRuntime = loadOnlineRuntime();
    const seeded = seedHostlessRestoreBundle(hostRuntime);
    seeded.handlers.hostlessRestoreApproved({
        roomId: 'ROOM01',
        hostPlayerIndex: 1,
        provisional: true,
    });
    assert.strictEqual(
        hostRuntime.getSocketEmits().some(event => event.name === 'rejoinRoom'),
        false
    );

});
runTest('hostless暫定復元はrejoinData後のゲームログに一度明示する', () => {
    const runtime = loadOnlineRuntime();
    runtime.setEnabledCards(new Set(runtime.CARDS.map(card => card.name)));
    runtime.setEnabledLandmarks(new Set(runtime.Player.landmarkNames()));
    const { handlers, gameStartPayload } = seedHostlessRestoreBundle(runtime);

    handlers.rejoinData({
        gameStartPayload,
        stateSnapshot: null,
        actionLog: [],
        acceptedClientActions: [],
        playerIndex: 1,
        hostPlayerIndex: 1,
        hostEpoch: 2,
        provisionalRestore: true,
    });

    const provisionalLogs = runtime.getGame().log.filter(entry =>
        entry.message.includes('参加者データの全一致確認により暫定復元')
    );
    assert.strictEqual(provisionalLogs.length, 1);
});

runTest('hostless候補の送信も署名済みsnapshotの後続だけを含める', () => {
    const runtime = loadOnlineRuntime();
    seedHostlessRestoreBundle(runtime);
    runtime.localStorage.setItem('onlineRestoreAudit', JSON.stringify({ signed: true, signedStartSeq: 4 }));
    const log = [3, 4, 5].map(seq => ({ action: 'nextTurn', seq, data: {}, playerIndex: 0 }));
    runtime.localStorage.setItem('onlineActionLog', JSON.stringify(log));
    assert.strictEqual(runtime._submitHostlessRestoreCandidate(2), true);
    const emitted = runtime.getSocketEmits().pop();
    assert.strictEqual(emitted.name, 'submitHostlessRestoreCandidate');
    assert.deepStrictEqual(Array.from(emitted.payload.actionLog, entry => entry.seq), [5]);
});
