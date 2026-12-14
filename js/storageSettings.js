'use strict';

function normalizePlayerCount(value) {
    const count = Number(value);
    if (!Number.isSafeInteger(count)) return 2;
    return Math.min(10, Math.max(2, count));
}

function isPlayerSettingsList(value, { allowInvalidModel = false } = {}) {
    const keys = ['type', 'difficulty', 'name'];
    if (!allowInvalidModel) keys.push('rlModelId', 'modelId', 'rlModelSelection');
    return Array.isArray(value) && value.every(setting =>
        setting !== null && typeof setting === 'object' && !Array.isArray(setting) &&
        keys.every(key => setting[key] == null || typeof setting[key] === 'string'));
}

// Persist the selected strategy, never an automatic assignment from a previous game.
function manualModelSelection(setting) {
    if (setting?.type !== 'cpu' || setting.difficulty !== 'rl' ||
            setting.rlModelSelection !== 'manual') return {};
    const id = setting.rlModelId || setting.modelId;
    return typeof id === 'string' && id.trim()
        ? { rlModelId: id.trim(), rlModelSelection: 'manual' } : {};
}

function normalizePlayerSettings(value, selectedCount, normalizeName) {
    if (!value) return null;
    // Ignore only the damaged preference when reading legacy local data.
    let players;
    try { players = JSON.parse(value); } catch (_) { return null; }
    // Older saves may contain unusable model IDs. manualModelSelection drops
    // just that choice. Imported backups must pass the stricter default.
    if (!isPlayerSettingsList(players, { allowInvalidModel: true })) return null;
    const nameNormalizer = typeof normalizeName === 'function'
        ? normalizeName
        : ((name, index) => String(name || '').trim() || `プレイヤー${index + 1}`);
    return players.slice(0, selectedCount).map((setting, index) => ({
        type: setting.type === 'cpu' ? 'cpu' : 'human',
        difficulty: setting.difficulty || 'normal',
        name: nameNormalizer(setting.name, index),
        ...manualModelSelection(setting),
    }));
}

function normalizeTutorialEnabled(value) {
    return value !== 'false';
}

function normalizeTutorialLevel(value) {
    return value === 'advanced' ? 'advanced' : 'beginner';
}

function normalizeAccessibilityFontScale(value) {
    return value === 'large' ? 'large' : 'standard';
}

function normalizeStoredBoolean(value) {
    return value === 'true';
}

function normalizeStoredBooleanDefaultTrue(value) {
    return value === null || value === undefined ? true : value === 'true';
}

function normalizeSoundVolume(value) {
    if (value === null || value === undefined || value === '') return 100;
    const volume = Number(value);
    if (!Number.isFinite(volume)) return 100;
    return Math.min(100, Math.max(0, Math.round(volume)));
}

/** @param {{
 *   selectedCount: number,
 *   playerSettings: readonly unknown[],
 *   tutorialEnabled: boolean,
 *   tutorialLevel: string,
 *   cpuSpeed?: string | number | null,
 *   accessibilityFontScale: string,
 *   accessibilityReducedMotion: boolean,
 *   accessibilityHighContrast: boolean,
 *   accessibilityHaptics: boolean,
 *   hapticTurnEnabled: boolean,
 *   hapticDiceEnabled: boolean,
 *   hapticBuildEnabled: boolean,
 *   hapticWinEnabled: boolean,
 *   soundVolume: string | number,
 *   soundDiceEnabled: boolean,
 *   soundCoinEnabled: boolean,
 *   soundBuildEnabled: boolean,
 *   soundWinEnabled: boolean,
 *   musicEnabled: boolean,
 * }} values
 * @returns {{ selectedCount: number, playerSettings: string, [key: string]: string | number }}
 */
function serializeSettings(values) {
    const result = {
        selectedCount: values.selectedCount,
        playerSettings: JSON.stringify(values.playerSettings),
        tutorialEnabled: values.tutorialEnabled ? 'true' : 'false',
        tutorialLevel: values.tutorialLevel,
        accessibilityFontScale: normalizeAccessibilityFontScale(values.accessibilityFontScale),
        accessibilityReducedMotion: values.accessibilityReducedMotion ? 'true' : 'false',
        accessibilityHighContrast: values.accessibilityHighContrast ? 'true' : 'false',
        accessibilityHaptics: values.accessibilityHaptics ? 'true' : 'false',
        hapticTurnEnabled: values.hapticTurnEnabled !== false ? 'true' : 'false',
        hapticDiceEnabled: values.hapticDiceEnabled !== false ? 'true' : 'false',
        hapticBuildEnabled: values.hapticBuildEnabled !== false ? 'true' : 'false',
        hapticWinEnabled: values.hapticWinEnabled !== false ? 'true' : 'false',
        soundVolume: String(normalizeSoundVolume(values.soundVolume)),
        soundDiceEnabled: values.soundDiceEnabled !== false ? 'true' : 'false',
        soundCoinEnabled: values.soundCoinEnabled !== false ? 'true' : 'false',
        soundBuildEnabled: values.soundBuildEnabled !== false ? 'true' : 'false',
        soundWinEnabled: values.soundWinEnabled !== false ? 'true' : 'false',
        musicEnabled: values.musicEnabled === true ? 'true' : 'false',
    };
    if (values.cpuSpeed !== null && values.cpuSpeed !== undefined) {
        result.cpuSpeed = values.cpuSpeed;
    }
    return Object.freeze(result);
}

function normalizeStoredSettings(values, normalizeName) {
    const selectedCount = normalizePlayerCount(values.selectedCount);
    return Object.freeze({
        selectedCount,
        playerSettings: normalizePlayerSettings(values.playerSettings, selectedCount, normalizeName),
        cpuSpeed: values.cpuSpeed,
        tutorialEnabled: normalizeTutorialEnabled(values.tutorialEnabled),
        tutorialLevel: normalizeTutorialLevel(values.tutorialLevel),
        accessibilityFontScale: normalizeAccessibilityFontScale(values.accessibilityFontScale),
        accessibilityReducedMotion: normalizeStoredBoolean(values.accessibilityReducedMotion),
        accessibilityHighContrast: normalizeStoredBoolean(values.accessibilityHighContrast),
        accessibilityHaptics: normalizeStoredBoolean(values.accessibilityHaptics),
        hapticTurnEnabled: normalizeStoredBooleanDefaultTrue(values.hapticTurnEnabled),
        hapticDiceEnabled: normalizeStoredBooleanDefaultTrue(values.hapticDiceEnabled),
        hapticBuildEnabled: normalizeStoredBooleanDefaultTrue(values.hapticBuildEnabled),
        hapticWinEnabled: normalizeStoredBooleanDefaultTrue(values.hapticWinEnabled),
        soundVolume: normalizeSoundVolume(values.soundVolume),
        soundDiceEnabled: normalizeStoredBooleanDefaultTrue(values.soundDiceEnabled),
        soundCoinEnabled: normalizeStoredBooleanDefaultTrue(values.soundCoinEnabled),
        soundBuildEnabled: normalizeStoredBooleanDefaultTrue(values.soundBuildEnabled),
        soundWinEnabled: normalizeStoredBooleanDefaultTrue(values.soundWinEnabled),
        musicEnabled: normalizeStoredBoolean(values.musicEnabled),
    });
}

// Only local preferences belong in a portable backup. Keep the list explicit
// so adding a storage field never implicitly exports credentials or room data.
const preferenceKeys = Object.freeze([
    'selectedCount', 'playerSettings', 'cpuSpeed',
    'tutorialEnabled', 'tutorialLevel',
    'accessibilityFontScale', 'accessibilityReducedMotion',
    'accessibilityHighContrast', 'accessibilityHaptics', 'soundVolume',
    'hapticTurnEnabled', 'hapticDiceEnabled', 'hapticBuildEnabled', 'hapticWinEnabled',
    'soundDiceEnabled', 'soundCoinEnabled', 'soundBuildEnabled', 'soundWinEnabled', 'musicEnabled',
]);

const StorageSettings = Object.freeze({
    preferenceKeys,
    manualModelSelection,
    normalizePlayerCount,
    isPlayerSettingsList,
    normalizePlayerSettings,
    normalizeTutorialEnabled,
    normalizeTutorialLevel,
    normalizeAccessibilityFontScale,
    normalizeStoredBoolean,
    normalizeStoredBooleanDefaultTrue,
    normalizeSoundVolume,
    serializeSettings,
    normalizeStoredSettings,
});

if (typeof module !== 'undefined' && module.exports) module.exports = StorageSettings;
if (typeof window !== 'undefined') window.StorageSettings = StorageSettings;
if (typeof globalThis !== 'undefined') globalThis.StorageSettings = StorageSettings;
