'use strict';

const assert = require('assert');
const StorageSettings = require('../js/storageSettings');
const { runTest } = require('./helpers/test-utils');

runTest('storage settings は保存済み人数を既存の2..10範囲へ正規化する', () => {
    assert.strictEqual(StorageSettings.normalizePlayerCount(null), 2);
    assert.strictEqual(StorageSettings.normalizePlayerCount('1'), 2);
    assert.strictEqual(StorageSettings.normalizePlayerCount('4'), 4);
    assert.strictEqual(StorageSettings.normalizePlayerCount('11'), 10);
    for (const malformed of ['invalid', '', '3.5', undefined, Number.MAX_VALUE]) {
        assert.strictEqual(StorageSettings.normalizePlayerCount(malformed), 2);
    }
});

runTest('storage settings は旧player設定へ既存defaultを補う', () => {
    const value = JSON.stringify([
        { type: 'unknown', difficulty: '', name: '' },
        { type: 'cpu', difficulty: 'strong', name: ' CPU ' },
        { type: 'cpu', difficulty: 'expert', name: 'unused' },
    ]);
    assert.deepStrictEqual(StorageSettings.normalizePlayerSettings(value, 2), [
        { type: 'human', difficulty: 'normal', name: 'プレイヤー1' },
        { type: 'cpu', difficulty: 'strong', name: 'CPU' },
    ]);
});

runTest('storage settings は注入された名前正規化とtutorial契約を維持する', () => {
    const settings = StorageSettings.normalizePlayerSettings(
        JSON.stringify([{ type: 'human', name: '' }]),
        1,
        (name, index) => `local-${index}-${name || 'empty'}`
    );
    assert.strictEqual(settings[0].name, 'local-0-empty');
    assert.strictEqual(StorageSettings.normalizePlayerSettings(null, 2), null);
    assert.strictEqual(StorageSettings.normalizeTutorialEnabled('false'), false);
    assert.strictEqual(StorageSettings.normalizeTutorialEnabled('FALSE'), true);
    assert.strictEqual(StorageSettings.normalizeTutorialLevel('advanced'), 'advanced');
    assert.strictEqual(StorageSettings.normalizeTutorialLevel('other'), 'beginner');
});

runTest('storage settings は既存key向けの保存値形式をpureに組み立てる', () => {
    const values = StorageSettings.serializeSettings({
        selectedCount: 4,
        playerSettings: [{ type: 'cpu', name: 'CPU' }],
        tutorialEnabled: false,
        tutorialLevel: 'advanced',
        cpuSpeed: '500',
        accessibilityFontScale: 'standard',
        accessibilityReducedMotion: false,
        accessibilityHighContrast: false,
        soundVolume: '100',
    });
    assert.deepStrictEqual(values, {
        selectedCount: 4,
        playerSettings: '[{"type":"cpu","name":"CPU"}]',
        tutorialEnabled: 'false',
        tutorialLevel: 'advanced',
        cpuSpeed: '500',
        accessibilityFontScale: 'standard',
        accessibilityReducedMotion: 'false',
        accessibilityHighContrast: 'false',
        accessibilityHaptics: 'false',
        hapticTurnEnabled: 'true',
        hapticDiceEnabled: 'true',
        hapticBuildEnabled: 'true',
        hapticWinEnabled: 'true',
        soundVolume: '100',
        soundDiceEnabled: 'true',
        soundCoinEnabled: 'true',
        soundBuildEnabled: 'true',
        soundWinEnabled: 'true',
        musicEnabled: 'false',
    });
    assert.ok(Object.isFrozen(values));
    assert.strictEqual(Object.prototype.hasOwnProperty.call(
        StorageSettings.serializeSettings({
            selectedCount: 2,
            playerSettings: [],
            tutorialEnabled: true,
            tutorialLevel: 'beginner',
            cpuSpeed: null,
        }),
        'cpuSpeed'
    ), false);
});

runTest('storage settings は読込値を一度に正規化して未保存値を維持する', () => {
    const values = StorageSettings.normalizeStoredSettings({
        selectedCount: '12',
        playerSettings: JSON.stringify([{ type: 'cpu', difficulty: '', name: '' }]),
        cpuSpeed: null,
        tutorialEnabled: 'false',
        tutorialLevel: 'unknown',
    }, (name, index) => `saved-${index}-${name || 'empty'}`);
    assert.deepStrictEqual(values, {
        selectedCount: 10,
        playerSettings: [{ type: 'cpu', difficulty: 'normal', name: 'saved-0-empty' }],
        cpuSpeed: null,
        tutorialEnabled: false,
        tutorialLevel: 'beginner',
        accessibilityFontScale: 'standard',
        accessibilityReducedMotion: false,
        accessibilityHighContrast: false,
        accessibilityHaptics: false,
        hapticTurnEnabled: true,
        hapticDiceEnabled: true,
        hapticBuildEnabled: true,
        hapticWinEnabled: true,
        soundVolume: 100,
        soundDiceEnabled: true,
        soundCoinEnabled: true,
        soundBuildEnabled: true,
        soundWinEnabled: true,
        musicEnabled: false,
    });
    assert.ok(Object.isFrozen(values));
});

runTest('storage settings はアクセシビリティ設定を安全な範囲へ正規化する', () => {
    assert.strictEqual(StorageSettings.normalizeAccessibilityFontScale('large'), 'large');
    assert.strictEqual(StorageSettings.normalizeAccessibilityFontScale('huge'), 'standard');
    assert.strictEqual(StorageSettings.normalizeStoredBoolean('true'), true);
    assert.strictEqual(StorageSettings.normalizeStoredBoolean('1'), false);
    assert.strictEqual(StorageSettings.normalizeStoredBooleanDefaultTrue(null), true);
    assert.strictEqual(StorageSettings.normalizeStoredBooleanDefaultTrue('false'), false);
    assert.strictEqual(StorageSettings.normalizeSoundVolume('-4'), 0);
    assert.strictEqual(StorageSettings.normalizeSoundVolume('55.6'), 56);
    assert.strictEqual(StorageSettings.normalizeSoundVolume('101'), 100);
    assert.strictEqual(StorageSettings.normalizeSoundVolume('invalid'), 100);
    assert.strictEqual(StorageSettings.normalizeSoundVolume(null), 100);
    assert.strictEqual(StorageSettings.normalizeSoundVolume(''), 100);
});

runTest('破損した席設定はほかの保存設定の読み込みを中断しない', () => {
    for (const playerSettings of ['[null]', '42', '{', '[{"difficulty":[]}]']) {
        const result = StorageSettings.normalizeStoredSettings({
            playerSettings, musicEnabled: 'true', selectedCount: '4',
        });
        assert.strictEqual(result.playerSettings, null);
        assert.strictEqual(result.musicEnabled, true);
        assert.strictEqual(result.selectedCount, 4);
    }
});

runTest('設定保存と読み込みはRLの手動指定だけを引き継ぎ自動選択を固定しない', () => {
    const manual = { type: 'cpu', difficulty: 'rl', name: 'A', rlModelId: 'seed145', rlModelSelection: 'manual' };
    const automatic = { ...manual, name: 'B', rlModelSelection: 'auto' };
    const data = StorageSettings.serializeSettings({ selectedCount: 4, playerSettings: [manual, automatic] });
    const saved = StorageSettings.normalizeStoredSettings(data);
    assert.deepStrictEqual(saved.playerSettings[0], manual);
    assert.deepStrictEqual(saved.playerSettings[1], { type: 'cpu', difficulty: 'rl', name: 'B' });
    const legacy = StorageSettings.normalizePlayerSettings(JSON.stringify([
        { ...manual, modelId: 'seed145', rlModelId: undefined },
        { ...manual, rlModelId: {} },
    ]), 2);
    assert.deepStrictEqual(legacy[0], manual);
    assert.deepStrictEqual(legacy[1], { type: 'cpu', difficulty: 'rl', name: 'A' });
});
