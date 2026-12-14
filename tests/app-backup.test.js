'use strict';

const assert = require('assert');
const AppBackup = require('../js/appBackup');
const ClientStorage = require('../js/clientStorage');
const StorageSettings = require('../js/storageSettings');
const { createStorage, runTest } = require('./helpers/test-utils');

runTest('backupは許可済みlocal keyだけを書き出しonline資格情報を除外する', () => {
    const source = {
        savedGame: '{"players":[]}',
        selectedCount: '4',
        gameStats: '{}',
        onlineSession: '{"reconnectToken":"SECRET"}',
        machikoroOnlineSession_ROOM: 'TOKEN',
    };
    const data = AppBackup.collect(key => source[key] ?? null);
    const envelope = AppBackup.buildEnvelope({ data, createdAt: '2026-08-14', clientVersion: 'v1' });
    const text = JSON.stringify(envelope);
    assert.strictEqual(envelope.data.selectedCount, '4');
    assert.strictEqual(Object.hasOwn(envelope.data, 'onlineSession'), false);
    assert.ok(!text.includes('SECRET'));
    assert.ok(!text.includes('TOKEN'));
});

runTest('backup importは未知key・壊れたJSON・巨大入力をfail closedにする', () => {
    const valid = JSON.stringify(AppBackup.buildEnvelope({ data: { selectedCount: '2', gameStats: '{}' } }));
    assert.deepStrictEqual(AppBackup.parseEnvelope(valid).data, { selectedCount: '2', gameStats: '{}' });
    assert.strictEqual(AppBackup.parseEnvelope('{'), null);
    assert.strictEqual(AppBackup.parseEnvelope(JSON.stringify({ schemaVersion: 1, app: 'machikoro', data: { unknown: 'x' } })), null);
    assert.strictEqual(AppBackup.parseEnvelope(JSON.stringify({ schemaVersion: 1, app: 'machikoro', data: { gameStats: '{' } })), null);
});

runTest('backup exportは実際のJSON全体の容量と復元可能性を確認する', () => {
    const first = JSON.stringify({ padding: 'x'.repeat(1100000) });
    const second = JSON.stringify([{ padding: 'x'.repeat(1100000) }]);
    assert.strictEqual(AppBackup.serializeEnvelope({ data: {
        savedGame: first, savedGameHistoryV1: second,
    } }), null);
    assert.strictEqual(AppBackup.serializeEnvelope({ data: {
        selectedCount: '"'.repeat(AppBackup.MAX_TOTAL_CHARS / 2),
    } }), null);
    assert.strictEqual(AppBackup.serializeEnvelope({ data: {
        gameStats: '{}', savedGame: 'x'.repeat(AppBackup.MAX_TOTAL_CHARS + 1),
    } }), null);
    assert.strictEqual(AppBackup.serializeEnvelope({ data: { gameStats: '{' } }), null);
    const data = { selectedCount: '4', gameStats: '{"games":2}' };
    const text = AppBackup.serializeEnvelope({ data, createdAt: '2026-10-04' });
    assert.deepStrictEqual(AppBackup.parseEnvelope(text).data, data);
});

runTest('設定の全保存キーは音楽のオン・オフを含めてbackupで往復できる', () => {
    for (const musicEnabled of [true, false]) {
        const settings = StorageSettings.serializeSettings({
            selectedCount: 2, playerSettings: [], cpuSpeed: 500, tutorialLevel: 'advanced', musicEnabled,
        });
        assert.deepStrictEqual([...StorageSettings.preferenceKeys].sort(), Object.keys(settings).sort());
        const expected = Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, String(value)]));
        const data = AppBackup.collect(key => expected[key]);
        const envelope = AppBackup.parseEnvelope(AppBackup.serializeEnvelope({ data }));
        assert.deepStrictEqual(envelope.data, expected);
        const { localStorage } = createStorage();
        const facade = ClientStorage.createFacade({ getStorage: () => localStorage });
        localStorage.setItem('musicEnabled', !musicEnabled);
        localStorage.setItem('onlineSession', 'keep');
        assert.strictEqual(AppBackup.replace(envelope, facade).applied, true);
        assert.deepStrictEqual(AppBackup.readSnapshot(facade), expected);
        assert.strictEqual(StorageSettings.normalizeStoredSettings(AppBackup.readSnapshot(facade)).musicEnabled, musicEnabled);
        assert.strictEqual(localStorage.getItem('onlineSession'), 'keep');
    }
});

runTest('backupは削除失敗を検出し、先に削除した保存値も復旧する', () => {
    const { localStorage } = createStorage();
    const facade = ClientStorage.createFacade({ getStorage: () => localStorage });
    localStorage.setItem('savedGame', '{"legacy":true}');
    localStorage.setItem('gameStats', '{}');
    const before = AppBackup.readSnapshot(facade);
    const remove = localStorage.removeItem;
    localStorage.removeItem = key => {
        if (key === 'gameStats') throw new Error('blocked');
        remove(key);
    };
    const envelope = AppBackup.buildEnvelope({ data: { selectedCount: '4' } });
    assert.deepStrictEqual(AppBackup.replace(envelope, facade), { applied: false, restored: true });
    assert.deepStrictEqual(AppBackup.readSnapshot(facade), before);
});

runTest('backupは構造不正の設定と履歴を読み書き両方向で拒否する', () => {
    for (const data of [
        { playerSettings: '[{"type":"cpu","difficulty":"rl","rlModelId":{}}]' },
        { playerSettings: '[null]' }, { playerSettings: '{}' }, { playerSettings: '[[1]]' },
        { playerSettings: '[{"name":{}}]' }, { gameStats: '[]' },
        { cpuTournamentHistoryV1: '[42]' }, { savedGameHistoryV1: '{}' },
        { machikoroSetupPresetsV1: '[{"playerSettings":[null]}]' },
    ]) {
        assert.strictEqual(AppBackup.serializeEnvelope({ data }), null);
        assert.strictEqual(AppBackup.parseEnvelope(JSON.stringify(AppBackup.buildEnvelope({ data }))), null);
    }
    assert.ok(AppBackup.serializeEnvelope({ data: { playerSettings: '[{},{"type":"cpu"}]' } }));
});
