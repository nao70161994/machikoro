'use strict';

const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const OnlineRestoreRequestRuntime = require('../js/onlineRestoreRequestRuntime');
const OnlineAppErrorRuntime = require('../js/onlineAppErrorRuntime');

runTest('online restore request runtimeは復元bundle組立の読み取り順とaudit gateを維持する', () => {
    const calls = [];
    const runtime = OnlineRestoreRequestRuntime.create({
        isRestoreBundleIncomplete() { calls.push('incomplete'); return false; },
        readGameStartPayload() { calls.push('game-start'); return { schemaVersion: 2, reconnectTokenHashes: [] }; },
        readRestoreAudit() { calls.push('audit'); return null; },
        readStateSnapshot() { calls.push('snapshot'); return { turn: 4 }; },
        readActionLog() { calls.push('action-log'); return [{ seq: 1 }]; },
        schemaVersion: 2,
    });
    assert.deepStrictEqual(runtime.readLocalRestoreBundle(), {
        gameStartPayload: { schemaVersion: 2, reconnectTokenHashes: [] },
        stateSnapshot: null,
        actionLog: [{ seq: 1 }],
        restoreAudit: null,
    });
    assert.deepStrictEqual(calls, ['incomplete', 'game-start', 'audit', 'action-log']);
});

runTest('online restore request runtimeは保存済みホストの復元送信からローカル保存の版だけを除く', () => {
    const calls = [];
    const bundle = {
        gameStartPayload: { schemaVersion: 2, hostPlayerIndex: 1, reconnectTokenHashes: [] },
        stateSnapshot: { turn: 4, actionSeq: 2 },
        actionLog: [{ seq: 3 }],
        restoreAudit: { signed: true, signature: 'signed' },
    };
    const socket = { connected: true };
    const runtime = OnlineRestoreRequestRuntime.create({
        isRestoreBundleIncomplete() { calls.push('incomplete'); return false; },
        readGameStartPayload() { calls.push('game-start'); return bundle.gameStartPayload; },
        readRestoreAudit() { calls.push('audit'); return bundle.restoreAudit; },
        readStateSnapshot() { calls.push('snapshot'); return bundle.stateSnapshot; },
        readActionLog() { calls.push('action-log'); return bundle.actionLog; },
        schemaVersion: 2,
        getSession() {
            calls.push('session');
            return { myRoomId: 'ROOM01', myOriginalPlayerIndex: 1, myPlayerName: 'Alice', reconnectToken: 'token', socket };
        },
        setStatusText(message) { calls.push(['status', message]); },
        encodeRecreateRoomPayload(payload) { calls.push(['encode', payload]); return { ok: true, value: { wire: true } }; },
        recreateRoom(payload) { calls.push(['recreate', payload]); },
    });
    assert.strictEqual(runtime.tryRestoreRoom(), true);
    assert.deepStrictEqual(calls.filter(Array.isArray).map(entry => entry[0]), [
        'status', 'encode', 'recreate',
    ]);
    const encodedInput = calls.find(entry => Array.isArray(entry) && entry[0] === 'encode')[1];
    assert.strictEqual(bundle.gameStartPayload.schemaVersion, 2);
    assert.deepStrictEqual(encodedInput, {
        roomId: 'ROOM01',
        gameStartPayload: { hostPlayerIndex: 1, reconnectTokenHashes: [], actionSeq: 2 },
        stateSnapshot: bundle.stateSnapshot,
        actionLog: bundle.actionLog,
        restoreAudit: bundle.restoreAudit,
        playerIndex: 1,
        playerName: 'Alice',
        reconnectToken: 'token',
    });
});

runTest('online app error runtimeはhostの復元拒否後だけrejoin retryへ進む', () => {
    const calls = [];
    const runtime = OnlineAppErrorRuntime.create({
        getSession() { return { isReconnectingOnline: true, isRoomHost: true }; },
        finishLobbyRequest() { calls.push('finish-lobby'); },
        setActionInFlight(value) { calls.push(['flight', value]); },
        setCreateRoomPending(value) { calls.push(['create-pending', value]); },
        tryRestoreRoom() { calls.push('restore'); return false; },
        scheduleRejoinRetry() { calls.push('retry'); },
    });
    runtime.handleAppError('ROOM_NOT_FOUND');
    assert.deepStrictEqual(calls, [
        'finish-lobby', ['flight', false], ['create-pending', false], 'restore', 'retry',
    ]);
});

runTest('online app error runtimeは認証済みaction拒否の再同期effect順を維持する', () => {
    const calls = [];
    const runtime = OnlineAppErrorRuntime.create({
        getSession() {
            return {
                isOnlineGame: true,
                socket: { connected: true },
                myRoomId: 'ROOM01',
                myOriginalPlayerIndex: 0,
                myPlayerName: 'Alice',
                reconnectToken: 'token',
            };
        },
        finishLobbyRequest() { calls.push('finish-lobby'); },
        setActionInFlight(value) { calls.push(['flight', value]); },
        setCreateRoomPending(value) { calls.push(['create-pending', value]); },
        clearPendingOutboundAction(options) { calls.push(['clear-pending', options]); },
        setReconnectFlag(value) { calls.push(['reconnect', value]); },
        invalidateCpuSchedule() { calls.push('invalidate-cpu'); },
        setStatusText(message) { calls.push(['status', message]); },
        emitRejoinRequest() { calls.push('emit-rejoin'); },
    });
    runtime.handleAppError('無効な操作です');
    assert.deepStrictEqual(calls, [
        'finish-lobby', ['flight', false], ['create-pending', false],
        ['clear-pending', { requireExplicitRoomId: true }], ['reconnect', true],
        'invalidate-cpu',
        ['status', '⚠️ 操作がサーバーで拒否されました。状態を再同期しています...'],
        'emit-rejoin',
    ]);
});
