'use strict';

const AppBackup = (() => {
    const settings = typeof module !== 'undefined' && module.exports
        ? require('./storageSettings')
        : globalThis.StorageSettings;
    const tournament = typeof module !== 'undefined' && module.exports
        ? require('./cpuTournament')
        : globalThis.CpuTournament;
    const presets = typeof module !== 'undefined' && module.exports
        ? require('./gameSetupPresets')
        : globalThis.GameSetupPresets;
    const SCHEMA_VERSION = 1;
    const MAX_TOTAL_CHARS = 2 * 1024 * 1024;
    // UTF-8 uses at most three bytes per UTF-16 code unit, plus an optional BOM.
    const MAX_FILE_BYTES = MAX_TOTAL_CHARS * 3 + 3;
    const ALLOWED_KEYS = Object.freeze([
        'savedGame', 'savedGameV1', 'savedGameHistoryV1',
        'gameStats', tournament.HISTORY_KEY,
        ...settings.preferenceKeys,
        presets.STORAGE_KEY,
    ]);
    const JSON_KEYS = new Set([
        'savedGame', 'savedGameV1', 'savedGameHistoryV1', 'gameStats',
        tournament.HISTORY_KEY, 'playerSettings', presets.STORAGE_KEY,
    ]);

    function isPlainObject(value) {
        return !!value && typeof value === 'object' && !Array.isArray(value) &&
            (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
    }

    function buildEnvelope(input = {}) {
        const source = isPlainObject(input.data) ? input.data : {};
        const data = {};
        for (const key of ALLOWED_KEYS) {
            const value = source[key];
            if (typeof value === 'string' && value.length <= MAX_TOTAL_CHARS) data[key] = value;
        }
        return Object.freeze({
            schemaVersion: SCHEMA_VERSION,
            app: 'machikoro',
            createdAt: typeof input.createdAt === 'string' ? input.createdAt.slice(0, 40) : '',
            clientVersion: typeof input.clientVersion === 'string' ? input.clientVersion.slice(0, 80) : '',
            data: Object.freeze(data),
        });
    }

    // Validate before asking to replace existing data. Game snapshots receive
    // additional rule-level validation in validateImportedBackup.
    function validRecord(key, value, rawLength) {
        if (key === 'playerSettings') return settings.isPlayerSettingsList(value);
        // Local readers salvage usable entries. A replacement must keep every entry.
        if (key === presets.STORAGE_KEY) {
            return rawLength <= presets.MAX_PRESET_CHARS && Array.isArray(value) &&
                value.length <= presets.MAX_PRESETS && value.every(preset =>
                    presets.normalizePreset(preset)?.id &&
                    (preset.playerSettings === undefined || settings.isPlayerSettingsList(preset.playerSettings)));
        }
        if (key === tournament.HISTORY_KEY) {
            return Array.isArray(value) && value.length <= tournament.MAX_HISTORY &&
                value.every(tournament.validHistoryRecord);
        }
        if (key === 'savedGameHistoryV1') {
            return Array.isArray(value) && value.every(isPlainObject);
        }
        return isPlainObject(value);
    }

    function parseEnvelope(text) {
        if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TOTAL_CHARS) return null;
        let parsed;
        try { parsed = JSON.parse(text); } catch (_) { return null; }
        if (!isPlainObject(parsed) || parsed.schemaVersion !== SCHEMA_VERSION ||
                parsed.app !== 'machikoro' || !isPlainObject(parsed.data)) return null;
        const data = {};
        let total = 0;
        for (const [key, value] of Object.entries(parsed.data)) {
            if (!ALLOWED_KEYS.includes(key) || typeof value !== 'string') return null;
            total += value.length;
            if (total > MAX_TOTAL_CHARS) return null;
            if (JSON_KEYS.has(key)) {
                try {
                    if (!validRecord(key, JSON.parse(value), value.length)) return null;
                } catch (_) { return null; }
            }
            data[key] = value;
        }
        return buildEnvelope({
            data,
            createdAt: parsed.createdAt,
            clientVersion: parsed.clientVersion,
        });
    }

    function collect(read) {
        const data = {};
        if (typeof read !== 'function') return data;
        for (const key of ALLOWED_KEYS) {
            const value = read(key);
            if (typeof value === 'string') data[key] = value;
        }
        return data;
    }

    // Validate the exact downloadable representation, including JSON escaping
    // and envelope metadata, against the same limit used by import.
    function serializeEnvelope(input = {}) {
        const source = isPlainObject(input.data) ? input.data : {};
        for (const key of ALLOWED_KEYS) {
            if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
            if (typeof source[key] !== 'string' || source[key].length > MAX_TOTAL_CHARS) return null;
        }
        const text = JSON.stringify(buildEnvelope(input), null, 2);
        return parseEnvelope(text) ? text : null;
    }

    // Preserve the difference between a missing key and a denied storage read.
    // A partial snapshot is unsafe both for export and for rollback.
    function readSnapshot(storage) {
        return storage.access(source => collect(key => source.getItem(key)), null);
    }

    function writeValue(storage, key, value) {
        return value === undefined ? storage.remove(key) : storage.set(key, value);
    }

    function restoreChanges(storage, before, changed) {
        // Undo the successful writes in reverse. This frees space used by the
        // import before restoring old saves that were removed to make room.
        for (const key of changed.reverse()) writeValue(storage, key, before[key]);
        const restored = readSnapshot(storage);
        return restored !== null && ALLOWED_KEYS.every(key => restored[key] === before[key]);
    }

    // Accept only a parsed, validated envelope. The caller owns confirmation.
    function replace(envelope, storage) {
        const before = readSnapshot(storage);
        if (!before) return { applied: false, restored: true };
        const data = envelope.data;
        const changed = [];
        // Write removals and smaller values first, then growing values. Avoid
        // touching unchanged keys and never remove a key just to overwrite it.
        const size = value => typeof value === 'string' ? value.length : 0;
        const delta = key => size(data[key]) - size(before[key]);
        const keys = ALLOWED_KEYS.filter(key => before[key] !== data[key])
            .sort((left, right) => delta(left) - delta(right));
        for (const key of keys) {
            if (!writeValue(storage, key, data[key])) {
                return { applied: false, restored: restoreChanges(storage, before, changed) };
            }
            changed.push(key);
        }
        return { applied: true };
    }

    return Object.freeze({ ALLOWED_KEYS, JSON_KEYS, MAX_TOTAL_CHARS, MAX_FILE_BYTES, SCHEMA_VERSION,
        buildEnvelope, collect, parseEnvelope, readSnapshot, replace, serializeEnvelope });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AppBackup;
if (typeof window !== 'undefined') window.AppBackup = AppBackup;
if (typeof globalThis !== 'undefined') globalThis.AppBackup = AppBackup;
