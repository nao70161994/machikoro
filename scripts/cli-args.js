function integerOrDefault(value, fallback) {
    return Number.isInteger(value) ? value : fallback;
}

function parseIntegerOrDefault(value, fallback) {
    const parsed = parseInt(value, 10);
    return Number.isInteger(parsed) ? parsed : fallback;
}

function parseFloatOrDefault(value, fallback) {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function parseList(value) {
    return String(value || '')
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
}

function parseIntegerList(value, options = {}) {
    const min = Number.isInteger(options.min) ? options.min : null;
    return parseList(value)
        .map(item => parseIntegerOrDefault(item, NaN))
        .filter(item => Number.isInteger(item) && (min === null || item >= min));
}

const jsCpuLevels = Object.freeze(['weak', 'normal', 'strong', 'expert']);
const rlPlayers = new Set(['rl', ...jsCpuLevels]);

function parseRlOpponents(value) {
    const opponents = String(value || '').split(',').map(item => item.trim());
    if (opponents.some(player => !rlPlayers.has(player))) throw new Error('Invalid --opponents');
    return opponents;
}

function parseLineups(value) {
    return String(value || '').split(';').map(part => {
        const lineup = part.split(',').map(item => item.trim());
        if (!lineup.includes('rl') || lineup.length < 2 || lineup.length > 10 ||
                lineup.some(player => !rlPlayers.has(player))) {
            throw new Error('Invalid --lineups entry: ' + part);
        }
        return lineup;
    });
}

module.exports = {
    jsCpuLevels,
    parseRlOpponents,
    integerOrDefault,
    parseFloatOrDefault,
    parseIntegerOrDefault,
    parseIntegerList,
    parseLineups,
    parseList,
};
