const assert = require('assert');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

runTest('onlineStorage facade は既存キーとroom-scoped fallback契約を固定する', () => {
    const { createStorage } = require('../../helpers/test-utils');
    const { localStorage } = createStorage();
    const facade = require('../../../js/onlineStorage').createOnlineStorageFacade({
        storage: localStorage,
        getCurrentRoomId: () => 'room01',
        sessionKey: 'onlineSession',
        storageKeys: {
            gameStart: 'onlineGameStart',
            actionLog: 'onlineActionLog',
            stateSnapshot: 'onlineStateSnapshot',
            restoreAudit: 'onlineRestoreAudit',
            pendingAction: 'onlinePendingAction',
        },
        roomIndexKey: 'onlineRestoreRoomIndex',
        roomIndexSchemaVersion: 1,
        roomKeySeparator: ':room:',
        maxRestoreActionSeq: (_gameStart, _snapshot, _actionLog, pending) => pending?.seq || 0,
    });

    assert.strictEqual(facade.roomStorageKey('onlineGameStart', ' room01 '), 'onlineGameStart:room:ROOM01');
    assert.deepStrictEqual(facade.roomStorageKeys('onlineGameStart', 'room01'), ['onlineGameStart', 'onlineGameStart:room:ROOM01']);
    facade.writeRestoreStorageJson('onlineGameStart', { roomId: 'ROOM01' }, ' room01 ');
    assert.deepStrictEqual(JSON.parse(localStorage.getItem('onlineGameStart')), { roomId: 'ROOM01' });
    assert.deepStrictEqual(JSON.parse(localStorage.getItem('onlineGameStart:room:ROOM01')), { roomId: 'ROOM01' });
    localStorage.setItem('onlinePendingAction:room:ROOM01', JSON.stringify({ seq: 9 }));
    const indexEntry = facade.refreshRestoreRoomIndex('room01', 1234)[0];
    assert.strictEqual(indexEntry.roomId, 'ROOM01');
    assert.strictEqual(indexEntry.hasGameStart, true);
    assert.strictEqual(indexEntry.hasPendingAction, true);
    assert.strictEqual(indexEntry.actionSeq, 9);
    facade.removeRestoreStorageItem('onlineGameStart', 'room01');
    assert.strictEqual(localStorage.getItem('onlineGameStart'), null);
    assert.strictEqual(localStorage.getItem('onlineGameStart:room:ROOM01'), null);
});

runTest('_onlineRoomStorageKey はroom idを正規化し二重scopingしない', () => {
    const rt = loadOnlineRuntime();
    assert.strictEqual(rt._normalizeOnlineRoomId(' room01 '), 'ROOM01');
    assert.strictEqual(rt._normalizeOnlineRoomId(123), '');
    assert.strictEqual(rt._onlineRoomStorageKey('onlinePendingAction', ' room01 '), 'onlinePendingAction:room:ROOM01');
    assert.strictEqual(rt._onlineRoomStorageKey('onlinePendingAction', ''), 'onlinePendingAction');
    assert.strictEqual(rt._onlineRoomStorageKey('onlinePendingAction:room:ROOM01', 'ROOM02'), 'onlinePendingAction:room:ROOM01');
});

runTest('_normalizePendingOutboundAction は保存済みpending actionを最小形へ正規化する', () => {
    const rt = loadOnlineRuntime();
    assert.strictEqual(rt._normalizePendingOutboundAction(null), null);
    assert.strictEqual(rt._normalizePendingOutboundAction({ data: {} }), null);
    assert.strictEqual(rt._normalizePendingOutboundAction({ action: 'unknownAction', data: {}, roomId: 'ROOM01' }), null);
    assert.strictEqual(rt._isKnownOnlineGameAction('buildCard'), true);
    assert.strictEqual(rt._isKnownOnlineGameAction('unknownAction'), false);
    for (const action of ['__proto__', 'constructor', 'toString', ['buildCard']]) {
        assert.strictEqual(rt._isKnownOnlineGameAction(action), false);
        assert.strictEqual(rt._normalizePendingOutboundAction({ action, data: {}, roomId: 'ROOM01' }), null);
    }

    const normalizeForAssert = value => JSON.parse(JSON.stringify(value));
    assert.deepStrictEqual(normalizeForAssert(rt._normalizePendingOutboundAction({
        action: 'buildCard',
        data: { cardName: '麦畑' },
        playerIndex: 0,
        roomId: ' room01 ',
        seq: 7,
        clientActionId: 'client-7',
        extra: 'ignored',
    })), {
        action: 'buildCard',
        data: { cardName: '麦畑' },
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 7,
        clientActionId: 'client-7',
    });
    assert.deepStrictEqual(normalizeForAssert(rt._normalizePendingOutboundAction({
        action: 'nextTurn',
        data: null,
        playerIndex: 1.5,
        roomId: 123,
        seq: -1.2,
        clientActionId: 456,
    })), { action: 'nextTurn', data: {} });
});

runTest('onlineSession storage helper は legacy と room-scoped copy を同期する', () => {
    const rt = loadOnlineRuntime();
    const session = { roomId: ' room01 ', playerIndex: 0, playerName: 'Alice', reconnectToken: 'token' };

    rt._writeOnlineSessionStorageJson(session, session.roomId);

    assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineSession')), session);
    assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('onlineSession:room:ROOM01')), session);

    rt._removeOnlineSessionStorageItem(' room01 ');

    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineSession:room:ROOM01'), null);
});

runTest('_onlineRoomStorageKeys は legacy と scoped restore key を同じ順序で返す', () => {
    const rt = loadOnlineRuntime();
    assert.deepStrictEqual(
        Array.from(rt._onlineRoomStorageKeys('onlineGameStart', ' room01 ')),
        ['onlineGameStart', 'onlineGameStart:room:ROOM01']
    );
    assert.deepStrictEqual(Array.from(rt._onlineRoomStorageKeys('onlineGameStart', '')), ['onlineGameStart']);
    assert.deepStrictEqual(
        Array.from(rt._onlineRoomStorageKeys('onlineGameStart:room:ROOM01', 'ROOM02')),
        ['onlineGameStart:room:ROOM01']
    );
});

runTest('restore room index は scoped bundle 更新をroom単位で追跡する', () => {
    const rt = loadOnlineRuntime();
    const session = { roomId: ' room01 ', playerIndex: 0, playerName: 'Alice', reconnectToken: 'token' };

    rt._writeOnlineSessionStorageJson(session, session.roomId);
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineGameStart', 'ROOM01'), JSON.stringify({ actionSeq: 2 }));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineActionLog', 'ROOM01'), JSON.stringify([{ action: 'nextTurn', seq: 4 }]));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineStateSnapshot', 'ROOM01'), JSON.stringify({ actionSeq: 3 }));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineRestoreAudit', 'ROOM01'), JSON.stringify({ schemaVersion: 1, roomId: 'ROOM01', signed: true }));
    rt._refreshOnlineRestoreRoomIndex('ROOM01', 1700000000000);

    const index = rt._readOnlineRestoreRoomIndex();
    assert.strictEqual(index.length, 1);
    assert.strictEqual(index[0].roomId, 'ROOM01');
    assert.strictEqual(index[0].playerName, 'Alice');
    assert.strictEqual(index[0].playerIndex, 0);
    assert.strictEqual(index[0].actionSeq, 4);
    assert.strictEqual(index[0].hasGameStart, true);
    assert.strictEqual(index[0].hasActionLog, true);
    assert.strictEqual(index[0].hasStateSnapshot, true);
    assert.strictEqual(index[0].hasRestoreAudit, true);
});

runTest('restore room index pruning は実体のない stale entry だけを落とす', () => {
    const rt = loadOnlineRuntime();
    rt.localStorage.setItem('onlineRestoreRoomIndex', JSON.stringify([
        { roomId: 'ROOM01', updatedAt: 2, hasGameStart: true },
        { roomId: 'ROOM02', updatedAt: 1, hasGameStart: true },
    ]));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlineGameStart', 'ROOM02'), JSON.stringify({ actionSeq: 1 }));

    const pruned = rt._pruneOnlineRestoreRoomIndex();

    assert.strictEqual(pruned.length, 1);
    assert.strictEqual(pruned[0].roomId, 'ROOM02');
    const index = rt._readOnlineRestoreRoomIndex();
    assert.strictEqual(index.length, 1);
    assert.strictEqual(index[0].roomId, 'ROOM02');
    assert.ok(rt.localStorage.getItem(rt._onlineRoomStorageKey('onlineGameStart', 'ROOM02')));
});

runTest('online.js はlocalStorage取得拒否でも初期化を継続する', () => {
    const rt = loadOnlineRuntime({ throwStorageAccess: true });
    assert.doesNotThrow(() => rt.initSocket());
    assert.strictEqual(typeof rt.getSocketHandlers().roomCreated, 'function');
});

runTest('対戦の退出は別タブの共通セッションと部屋別の履歴を残す', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM01' });
    for (const key of ['onlineSession', 'onlineActionLog']) {
        rt.localStorage.setItem(key, '{"roomId":"ROOM02"}');
        rt.localStorage.setItem(key + ':room:ROOM01', '{"roomId":"ROOM01"}');
        rt.localStorage.setItem(key + ':room:ROOM02', '{"roomId":"ROOM02"}');
    }
    vm.runInContext('clearCurrentOnlineRoomStorage()', rt);
    for (const key of ['onlineSession', 'onlineActionLog']) {
        assert.strictEqual(rt.localStorage.getItem(key + ':room:ROOM01'), null);
        assert.strictEqual(rt.localStorage.getItem(key), '{"roomId":"ROOM02"}');
        assert.strictEqual(rt.localStorage.getItem(key + ':room:ROOM02'), '{"roomId":"ROOM02"}');
    }
});

runTest('resetOnlineState は room-scoped pending outbound copy も消す', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STATE_AUTHORITY_ENABLED = true;
    rt.setOnlineState({ myRoomId: 'ROOM01' });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 7,
        clientActionId: 'pending-reset',
    }));
    const scopedKey = rt._onlineRoomStorageKey('onlinePendingAction', 'ROOM01');
    rt.localStorage.setItem(scopedKey, JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 7,
        clientActionId: 'pending-reset',
    }));

    rt.resetOnlineState();

    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction'), null);
    assert.strictEqual(rt.localStorage.getItem(scopedKey), null);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.getOnlineRestoreQueueStateSelection())), {
        source: 'pure-transition',
        matched: true,
        fallbackReason: '',
    });
});

runTest('_clearOnlineRestoreBundle は room-scoped pending outbound copy も消す', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM01' });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 8,
        clientActionId: 'pending-clear-bundle',
    }));
    const scopedKey = rt._onlineRoomStorageKey('onlinePendingAction', 'ROOM01');
    rt.localStorage.setItem(scopedKey, JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 8,
        clientActionId: 'pending-clear-bundle',
    }));

    rt._clearOnlineRestoreBundle();

    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction'), null);
    assert.strictEqual(rt.localStorage.getItem(scopedKey), null);
});

runTest('_readPendingOutboundAction は current room の scoped pending を legacy より優先する', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM02' });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: { legacy: true },
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 1,
        clientActionId: 'legacy-pending',
    }));
    rt.localStorage.setItem(rt._onlineRoomStorageKey('onlinePendingAction', 'ROOM02'), JSON.stringify({
        action: 'buildCard',
        data: { cardName: '牧場' },
        playerIndex: 1,
        roomId: 'ROOM02',
        seq: 3,
        clientActionId: 'scoped-pending',
    }));

    const pending = rt._readPendingOutboundAction();
    assert.strictEqual(pending.clientActionId, 'scoped-pending');
    assert.strictEqual(pending.roomId, 'ROOM02');
});

runTest('_readPendingOutboundAction は scoped pending がなければ legacy pending を読む', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM02' });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 1,
        clientActionId: 'legacy-fallback',
    }));

    const pending = rt._readPendingOutboundAction();
    assert.strictEqual(pending.clientActionId, 'legacy-fallback');
});

runTest('_readPendingOutboundActionForCurrentSession はlegacy pendingのroomId表記ゆれを同一roomとして扱う', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM02' });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: ' room02 ',
        seq: 1,
        clientActionId: 'legacy-same-room-normalized',
    }));

    const pending = rt._readPendingOutboundActionForCurrentSession({ requireRoomId: true });
    assert.strictEqual(pending.clientActionId, 'legacy-same-room-normalized');
    assert.strictEqual(pending.roomId, 'ROOM02');
});

runTest('_readPendingOutboundActionForCurrentSession は別roomのlegacy pendingを除外する', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM02' });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        roomId: 'ROOM01',
        seq: 1,
        clientActionId: 'legacy-other-room',
    }));

    assert.strictEqual(rt._readPendingOutboundActionForCurrentSession({ requireRoomId: true }), null);
});

runTest('_readPendingOutboundActionForCurrentSession はroomIdなしlegacy pendingを復元対象にしない', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM02' });
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'nextTurn',
        data: {},
        playerIndex: 0,
        seq: 1,
        clientActionId: 'legacy-roomless',
    }));

    assert.strictEqual(rt._readPendingOutboundActionForCurrentSession({ requireRoomId: true }), null);
});

runTest('pending outbound memory is isolated by room', () => {
    const runtime = loadOnlineRuntime();
    runtime.setOnlineState({ myRoomId: 'ROOM-A' });
    runtime.localStorage.setItem('onlinePendingAction', JSON.stringify({ action: 'nextTurn', data: {}, playerIndex: 0, roomId: 'ROOM-A', clientActionId: 'action-a' }));
    assert.strictEqual(runtime._readPendingOutboundAction().clientActionId, 'action-a');

    runtime.setOnlineState({ myRoomId: 'ROOM-B' });
    runtime.localStorage.setItem(runtime._onlineRoomStorageKey('onlinePendingAction', 'ROOM-B'), JSON.stringify({ action: 'nextTurn', data: {}, playerIndex: 1, roomId: 'ROOM-B', clientActionId: 'action-b' }));

    assert.strictEqual(runtime._readPendingOutboundAction().clientActionId, 'action-b');
});

runTest('別室が共通キーを使う間のホスト移譲は現在の部屋の保存値だけを更新する', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 1, reconnectToken: 'token-a' });
    const storage = rt.localStorage;
    const other = {
        onlineSession: JSON.stringify({ roomId: 'ROOM02', reconnectToken: 'token-b', isRoomHost: false }),
        onlineGameStart: JSON.stringify({ hostPlayerIndex: 0, hostEpoch: 1 }),
    };
    for (const [key, value] of Object.entries(other)) {
        storage.setItem(key, value);
        storage.setItem(key + ':room:ROOM02', value);
    }
    storage.setItem('onlineSession:room:ROOM01', JSON.stringify({ roomId: 'ROOM01', playerIndex: 1 }));
    storage.setItem('onlineGameStart:room:ROOM01', other.onlineGameStart);
    rt.getSocketHandlers().hostChanged({ newHostPlayerIndex: 1, hostEpoch: 2 });
    assert.deepStrictEqual(JSON.parse(storage.getItem('onlineSession:room:ROOM01')), {
        roomId: 'ROOM01', playerIndex: 1, reconnectToken: 'token-a', isRoomHost: true,
    });
    assert.deepStrictEqual(JSON.parse(storage.getItem('onlineGameStart:room:ROOM01')), {
        hostPlayerIndex: 1, hostEpoch: 2,
    });
    for (const key of Object.keys(other)) storage.removeItem(key + ':room:ROOM01');
    rt.getSocketHandlers().hostChanged({ newHostPlayerIndex: 0, hostEpoch: 3 });
    for (const [key, value] of Object.entries(other)) {
        assert.strictEqual(storage.getItem(key), value);
        assert.strictEqual(storage.getItem(key + ':room:ROOM02'), value);
        assert.strictEqual(storage.getItem(key + ':room:ROOM01'), null);
    }
});
