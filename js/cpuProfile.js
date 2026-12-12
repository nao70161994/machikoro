'use strict';

const CPUProfile = Object.freeze({
    finiteOption(options, key, fallback) {
        return Number.isFinite(options && options[key]) ? options[key] : fallback;
    },

    largeCrowdMode(playerCount, mode) {
        return Number.isInteger(playerCount) && playerCount >= 8 && typeof mode === 'string'
            ? mode
            : 'native';
    },

    expertUsesStrongCrowdPolicy(playerCount) {
        // Paired live evaluation shows the crowd heuristic removes the 4/5-player expert inversion.
        return playerCount === 4 || playerCount === 5;
    },

    strongUsesNormalTrioPolicy(playerCount) {
        // Paired live evaluation shows the normal core removes the 3-player strong inversion.
        return playerCount === 3;
    },

    expertLookaheadSteps(playerCount, remainingLandmarks, phase, buildPhase, simulationMode, baseSteps) {
        let steps = Math.max(2, baseSteps);
        if (remainingLandmarks <= 1) steps += playerCount * 2;
        else if (remainingLandmarks <= 2) steps += playerCount;
        if (phase === buildPhase) steps += 1;
        if (playerCount >= 4 && remainingLandmarks >= 4) steps = Math.max(2, steps - playerCount);
        if (simulationMode === 'fast') steps = Math.max(2, Math.round(steps * 0.8));
        if (simulationMode === 'lite') steps = Math.max(2, Math.round(steps * 0.65));
        return steps;
    },

    strongLiveSearchPlan(facts = {}) {
        const candidateCount = Math.max(0, Number.isFinite(facts.candidateCount)
            ? facts.candidateCount
            : 0);
        const totalCardCount = Math.max(0, Number.isFinite(facts.totalCardCount)
            ? facts.totalCardCount
            : 0);
        const estimatedCloneWork = candidateCount * Math.max(1, totalCardCount);
        const useHeuristic = facts.difficulty === 'strong' &&
            facts.simulationMode === 'realtime' &&
            estimatedCloneWork >= 900;
        return Object.freeze({
            candidateCount,
            totalCardCount,
            estimatedCloneWork,
            useHeuristic,
        });
    },

    shouldUseExpertChoiceLookahead(playerCount, remainingLandmarks, phase, buildPhase, simulationMode) {
        if (simulationMode === 'realtime') {
            if (playerCount >= 4) return false;
            return phase === buildPhase && remainingLandmarks <= 1;
        }
        if (simulationMode === 'lite') return remainingLandmarks <= 1 && phase === buildPhase;
        if (simulationMode === 'fast') return phase === buildPhase || remainingLandmarks <= 2;
        if (playerCount >= 4) return phase === buildPhase && remainingLandmarks <= 2;
        return phase === buildPhase || remainingLandmarks <= 2;
    },

    playerCountProfileName(playerCount) {
        if (Number.isInteger(playerCount) && playerCount >= 8) return 'largeCrowd';
        if (Number.isInteger(playerCount) && playerCount >= 4) return 'crowd';
        if (playerCount === 3) return 'trio';
        return 'duel';
    },

    playerCountProfile(playerCount, profileTunings = {}) {
        let profile;
        if (playerCount >= 4) {
            profile = {
                landmarkBias: 1.12,
                blueFactor: 1.28,
                redFactor: 0.92,
                greenFactor: 1.18,
                purpleFactor: 0.82,
                massAttackFactor: 0.95,
                airportBias: 0.9,
            };
        } else if (playerCount === 3) {
            profile = {
                landmarkBias: 1,
                blueFactor: 1.05,
                redFactor: 1.08,
                greenFactor: 1,
                purpleFactor: 1.05,
                massAttackFactor: 1.08,
                airportBias: 1,
            };
        } else {
            profile = {
                landmarkBias: 1,
                blueFactor: 1,
                redFactor: 1,
                greenFactor: 1,
                purpleFactor: 1,
                massAttackFactor: 1,
                airportBias: 1,
            };
        }
        const name = CPUProfile.playerCountProfileName(playerCount);
        return Object.assign({}, profile, profileTunings[name] || {});
    },

    expertProfileName(playerCount) {
        if (!Number.isInteger(playerCount)) return 'crowd';
        if (playerCount <= 2) return 'duel';
        if (playerCount === 3) return 'trio';
        if (playerCount >= 8) return 'largeCrowd';
        return 'crowd';
    },
});

if (typeof module !== 'undefined' && module.exports) module.exports = { CPUProfile };
if (typeof window !== 'undefined') window.CPUProfile = CPUProfile;
if (typeof globalThis !== 'undefined') globalThis.CPUProfile = CPUProfile;
