// Strong benchmarks mix in one normal opponent only for the crowd profile.
const strongProfiles = new Map([
    ['duel', { players: ['expert', 'strong'], weight: 1 }],
    ['trio', { players: ['expert', 'strong', 'strong'], weight: 2 }],
    ['crowd', { players: ['expert', 'strong', 'strong', 'normal'], weight: 3 }],
    ['allStrong4', { players: ['expert', 'strong', 'strong', 'strong'], weight: 4 }],
]);

const DEFAULT_PROFILES = Object.freeze([...strongProfiles.keys()]);

function profilePlayers(name) {
    const profile = strongProfiles.get(name);
    if (!profile) throw new Error(`unknown profile: ${name}`);
    return profile.players.slice();
}

function profileWeight(name) {
    return strongProfiles.get(name)?.weight ?? 1;
}

// Tuning also accepts the normal-only lineup, but CPU settings are keyed by seat count.
function tuningProfile(name = 'crowd') {
    const players = name === 'crowdNormal' || name === 'crowd-normal'
        ? ['expert', 'normal', 'normal', 'normal']
        : profilePlayers(name);
    return { players, profileKey: players.length === 4 ? 'crowd' : name };
}

module.exports = { DEFAULT_PROFILES, profilePlayers, profileWeight, tuningProfile };
