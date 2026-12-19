'use strict';

function parseNumericSetting(value) {
    if (typeof value === 'number') return value;
    if (typeof value !== 'string' || value.trim() === '') return NaN;
    return Number(value);
}

function cpuDifficultyLabel(difficulty) {
    if (difficulty === 'weak') return '弱';
    if (difficulty === 'normal') return '普';
    if (difficulty === 'strong') return '強';
    if (difficulty === 'rl') return '学';
    return '最強';
}

function makeGameSettings({ cardNames, allowedCpuDifficulties, allowedRlModelIds, allowedRlModelDigests = null, supportsRlModel = null }) {
    const digestForModel = modelId => allowedRlModelDigests && typeof allowedRlModelDigests.get === 'function'
        ? allowedRlModelDigests.get(modelId)
        : null;
    function normalizePlayerSettings(playerSettings, playerCount) {
        if (!Array.isArray(playerSettings)) {
            return Array.from({ length: playerCount }, () => ({ type: 'human', difficulty: 'normal' }));
        }
        const normalized = playerSettings.slice(0, playerCount).map((setting) => {
            if (!setting || setting.type !== 'cpu') return { type: 'human', difficulty: 'normal' };
            const difficulty = allowedCpuDifficulties.has(setting.difficulty) ? setting.difficulty : 'normal';
            const normalizedSetting = { type: 'cpu', difficulty };
            if (difficulty === 'rl' && allowedRlModelIds.has(setting.rlModelId)) {
                normalizedSetting.rlModelId = setting.rlModelId;
                const expectedDigest = digestForModel(setting.rlModelId);
                if (expectedDigest && setting.rlModelSha256 === expectedDigest) {
                    normalizedSetting.rlModelSha256 = expectedDigest;
                }
            }
            return normalizedSetting;
        });
        while (normalized.length < playerCount) {
            normalized.push({ type: 'human', difficulty: 'normal' });
        }
        return normalized;
    }

    function hasInvalidRlModelId(playerSettings) {
        if (!Array.isArray(playerSettings)) return false;
        return playerSettings.some(setting =>
            setting?.type === 'cpu' &&
            setting.difficulty === 'rl' &&
            typeof setting.rlModelId === 'string' &&
            (!allowedRlModelIds.has(setting.rlModelId) ||
                (digestForModel(setting.rlModelId) && setting.rlModelSha256 !== digestForModel(setting.rlModelId)))
        );
    }

    function hasMissingRlModelId(playerSettings) {
        if (!Array.isArray(playerSettings)) return false;
        return playerSettings.some(setting =>
            setting?.type === 'cpu' &&
            setting.difficulty === 'rl' &&
            (typeof setting.rlModelId !== 'string' ||
                (digestForModel(setting.rlModelId) && typeof setting.rlModelSha256 !== 'string'))
        );
    }

    function hasInvalidOnlineRlModelSettings(playerSettings, playerCount) {
        if (hasMissingRlModelId(playerSettings) || hasInvalidRlModelId(playerSettings)) return true;
        if (!supportsRlModel || !Number.isInteger(playerCount) || !Array.isArray(playerSettings)) return false;
        return playerSettings.some(setting => setting?.type === 'cpu' && setting.difficulty === 'rl' &&
            !supportsRlModel(setting.rlModelId, playerCount));
    }

    function normalizeCpuSpeed(cpuSpeed) {
        const value = parseNumericSetting(cpuSpeed);
        if (!Number.isFinite(value)) return 1500;
        return Math.max(0, Math.min(5000, Math.floor(value)));
    }

    function normalizeEnabledCards(enabledCards) {
        if (!Array.isArray(enabledCards)) return cardNames.slice();
        const validCards = new Set(cardNames);
        const selected = enabledCards.filter(name => validCards.has(name));
        return selected.length > 0 ? [...new Set(selected)] : cardNames.slice();
    }

    function normalizeMarketRule(value) {
        return value === 'ten-type' ? 'ten-type' : 'standard';
    }

    return {
        normalizePlayerSettings,
        cpuDifficultyLabel,
        hasInvalidRlModelId,
        hasMissingRlModelId,
        hasInvalidOnlineRlModelSettings,
        normalizeCpuSpeed,
        normalizeEnabledCards,
        normalizeMarketRule,
    };
}

makeGameSettings.parseNumericSetting = parseNumericSetting;
makeGameSettings.cpuDifficultyLabel = cpuDifficultyLabel;
module.exports = makeGameSettings;
