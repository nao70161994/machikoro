'use strict';

const assert = require('assert');
const { createOnlineStorageFacade, maxRestoreActionSeq } = require('../js/onlineStorage');
const { runTest } = require('./helpers/test-utils');

runTest('online storageは復元bundle全体の最大action seqを純粋計算する', () => {
    assert.strictEqual(maxRestoreActionSeq(
        { actionSeq: 4 },
        { actionSeq: 8 },
        [{ seq: 3 }, { seq: 12 }, { seq: '99' }, null],
        { seq: 10 }
    ), 12);
    assert.strictEqual(maxRestoreActionSeq(null, null, null, null), 0);
});

runTest('online storage facadeは既定seq policyと既存注入overrideを維持する', () => {
    const values = new Map([
        ['onlineSession:room:ROOM01', JSON.stringify({ playerName: 'Alice', playerIndex: 0 })],
        ['gameStart:room:ROOM01', JSON.stringify({ actionSeq: 2 })],
        ['actionLog:room:ROOM01', JSON.stringify([{ seq: 5 }])],
        ['stateSnapshot:room:ROOM01', JSON.stringify({ actionSeq: 4 })],
        ['pendingAction:room:ROOM01', JSON.stringify({ seq: 6 })],
    ]);
    const storage = {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(key, value); },
        removeItem(key) { values.delete(key); },
    };
    const options = {
        storage,
        sessionKey: 'onlineSession',
        storageKeys: {
            gameStart: 'gameStart',
            actionLog: 'actionLog',
            stateSnapshot: 'stateSnapshot',
            pendingAction: 'pendingAction',
            restoreAudit: 'restoreAudit',
        },
        roomIndexKey: 'onlineRestoreRoomIndex',
        roomKeySeparator: ':room:',
    };
    assert.strictEqual(createOnlineStorageFacade(options).buildRestoreRoomIndexEntry('room01', 100).actionSeq, 6);
    assert.strictEqual(createOnlineStorageFacade({
        ...options,
        maxRestoreActionSeq: () => 42,
    }).buildRestoreRoomIndexEntry('room01', 100).actionSeq, 42);
});

runTest('別室の共通データを復元・上書き・削除せず、索引の保存失敗後もホスト世代を保存する', () => {
    const values = new Map();
    const facade = createOnlineStorageFacade({
        storage: {
            getItem: key => values.get(key),
            setItem(key, value) {
                if (key === 'onlineRestoreRoomIndex') throw new Error('quota');
                values.set(key, value);
            },
            removeItem: key => values.delete(key),
        },
        storageKeys: { gameStart: 'start' },
        getCurrentRoomId: () => 'room01',
    });
    facade.writeStorageJson('onlineSession', { roomId: 'ROOM02' });
    facade.writeStorageJson('start', { hostEpoch: 10 });
    assert.strictEqual(facade.readRoomStorageJson('start'), null);
    facade.writeStorageJson('onlineSession:room:ROOM01', { roomId: 'ROOM01' });
    facade.writeStorageJson('start:room:ROOM01', { hostEpoch: 1 });
    facade.persistHostState({ myRoomId: 'ROOM01', isRoomHost: true }, 0, 2, {
        isNonnegativeSafeInteger: Number.isSafeInteger,
    });
    assert.strictEqual(facade.readRoomStorageJson('start').hostEpoch, 2);
    facade.writeRestoreStorageJson('start', { hostEpoch: 3 });
    facade.removeRestoreStorageItem('start');
    facade.removeSessionStorageItem();
    assert.strictEqual(facade.readStorageJson('onlineSession').roomId, 'ROOM02');
    assert.strictEqual(facade.readStorageJson('start').hostEpoch, 10);
    facade.writeSessionStorageJson({ roomId: 'ROOM01' });
    assert.strictEqual(facade.readRoomStorageJson('start'), null);
});

runTest('部屋切替で共通セッションが保存できなくても別室の履歴を混ぜない', () => {
    const values = new Map([
        ['onlineSession', '{"roomId":"ROOM02"}'],
        ['start', '{"hostEpoch":4}'],
        ['start:room:ROOM01', '{"hostEpoch":1}'],
    ]);
    const facade = createOnlineStorageFacade({
        storage: {
            getItem: key => values.get(key),
            setItem(key, value) {
                if (key === 'onlineSession') throw new Error('quota');
                values.set(key, value);
            },
            removeItem: key => values.delete(key),
        },
        storageKeys: { gameStart: 'start' },
    });
    assert.throws(() => facade.writeSessionStorageJson({ roomId: 'ROOM01' }, 'ROOM01'), /quota/);
    assert.strictEqual(facade.readStorageJson('onlineSession:room:ROOM01').roomId, 'ROOM01');
    assert.strictEqual(facade.readRoomStorageJson('start', null, 'ROOM02').hostEpoch, 4);
    assert.strictEqual(facade.readStorageJson('onlineSession:room:ROOM02').roomId, 'ROOM02');
    assert.strictEqual(facade.readRoomStorageJson('start', null, 'ROOM01').hostEpoch, 1);
});
