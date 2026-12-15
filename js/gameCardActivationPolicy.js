'use strict';

function isActivationCandidate(facts = {}) {
    const card = facts.card;
    if (!card || facts.revivedCards.has(card)) return false;
    if (facts.isDormant(card)) return false;
    return card.color === facts.color && card.diceNums.includes(facts.dice);
}

function eligibleDormantCards(dormantCards, dice, shouldRevive) {
    const eligible = [];
    for (const card of Array.from(dormantCards)) {
        if (!card.diceNums.includes(dice) || !shouldRevive(card)) continue;
        eligible.push(card);
    }
    return Object.freeze(eligible);
}

const redActivationKinds = Object.freeze({
    FRENCH: 'french',
    MEMBER_BAR: 'member-bar',
    NORMAL: 'normal',
});

function redActivationPlan(facts = {}) {
    const inactive = kind => Object.freeze({ active: false, kind, requested: 0 });
    const active = (kind, requested) => Object.freeze({ active: true, kind, requested });
    if (facts.effect === facts.effects.HARBOR_RED && facts.hasHarbor !== true) {
        return inactive(redActivationKinds.NORMAL);
    }
    if (facts.effect === facts.effects.FRENCHR) {
        const landmarkCount = typeof facts.currentLandmarkCount === 'function'
            ? facts.currentLandmarkCount()
            : facts.currentLandmarkCount;
        if (landmarkCount < 2) return inactive(redActivationKinds.FRENCH);
        // Continue through the same shop bonus calculation as other restaurants.
    }
    if (facts.effect === facts.effects.MEMBERBAR) {
        const landmarkCount = typeof facts.currentLandmarkCount === 'function'
            ? facts.currentLandmarkCount()
            : facts.currentLandmarkCount;
        if (landmarkCount < 3) return inactive(redActivationKinds.MEMBER_BAR);
        const coins = typeof facts.currentCoins === 'function'
            ? facts.currentCoins()
            : facts.currentCoins;
        return active(redActivationKinds.MEMBER_BAR, coins);
    }
    let requested = facts.income;
    if (facts.hasShoppingMall === true) {
        const eligible = typeof facts.isRestaurantOrShop === 'function'
            ? facts.isRestaurantOrShop()
            : facts.isRestaurantOrShop;
        if (eligible) requested += 1;
    }
    return active(facts.effect === facts.effects.FRENCHR
        ? redActivationKinds.FRENCH : redActivationKinds.NORMAL, requested);
}

const blueIncomeKinds = Object.freeze({
    CORNFIELD: 'cornfield',
    HARBOR: 'harbor',
    TUNA: 'tuna',
    NORMAL: 'normal',
});

function blueIncomePlan(facts = {}) {
    const inactive = kind => Object.freeze({ active: false, amount: 0, kind, dice: null });
    if (facts.effect === facts.effects.CORNFIELD) {
        const builtLandmarkCount = typeof facts.builtLandmarkCount === 'function'
            ? facts.builtLandmarkCount()
            : facts.builtLandmarkCount;
        if (builtLandmarkCount > 1) return inactive(blueIncomeKinds.CORNFIELD);
        return Object.freeze({
            active: true,
            amount: facts.income,
            kind: blueIncomeKinds.CORNFIELD,
            dice: null,
        });
    }
    if (facts.effect === facts.effects.HARBOR) {
        if (facts.hasHarbor !== true) return inactive(blueIncomeKinds.HARBOR);
        return Object.freeze({
            active: true,
            amount: facts.income,
            kind: blueIncomeKinds.HARBOR,
            dice: null,
        });
    }
    if (facts.effect === facts.effects.TUNA) {
        if (facts.hasHarbor !== true) return inactive(blueIncomeKinds.TUNA);
        const dice = typeof facts.tunaDice === 'function' ? facts.tunaDice() : facts.tunaDice;
        const resolvedDice = Object.freeze([dice[0], dice[1]]);
        return Object.freeze({
            active: true,
            amount: resolvedDice[0] + resolvedDice[1],
            kind: blueIncomeKinds.TUNA,
            dice: resolvedDice,
        });
    }
    return Object.freeze({
        active: true,
        amount: facts.income,
        kind: blueIncomeKinds.NORMAL,
        dice: null,
    });
}

const greenActivationKinds = Object.freeze({
    WINERY: 'winery',
    MOVER: 'mover',
    LOAN: 'loan',
    RENOVATION: 'renovation',
    NORMAL: 'normal',
});

function greenActivationPlan(facts = {}) {
    const plan = (kind, options = {}) => Object.freeze({
        kind,
        amount: options.amount || 0,
        pendingField: options.pendingField || '',
        shouldDormant: options.shouldDormant === true,
        hasTarget: options.hasTarget === true,
    });
    if (facts.effect === facts.effects.WINERY) {
        const amount = typeof facts.income === 'function' ? facts.income() : facts.income;
        return plan(greenActivationKinds.WINERY, {
            amount,
            shouldDormant: true,
        });
    }
    if (facts.effect === facts.effects.MOVER) {
        return plan(greenActivationKinds.MOVER, { pendingField: 'pendingMover' });
    }
    if (facts.effect === facts.effects.LOAN) {
        return plan(greenActivationKinds.LOAN);
    }
    if (facts.effect === facts.effects.RENOVATION) {
        const hasTarget = typeof facts.hasRenovationTarget === 'function'
            ? facts.hasRenovationTarget()
            : facts.hasRenovationTarget;
        return plan(greenActivationKinds.RENOVATION, {
            pendingField: hasTarget ? 'pendingRenovation' : '',
            hasTarget,
        });
    }
    const amount = typeof facts.income === 'function' ? facts.income() : facts.income;
    return plan(greenActivationKinds.NORMAL, { amount });
}

function loanRepaymentPlan(facts = {}) {
    if (facts.dice !== 5 && facts.dice !== 6) {
        return Object.freeze({ active: false, loanCount: 0, amount: 0 });
    }
    const loanCount = typeof facts.loanCount === 'function'
        ? facts.loanCount()
        : facts.loanCount;
    if (!Number.isInteger(loanCount) || loanCount <= 0) {
        return Object.freeze({ active: false, loanCount: 0, amount: 0 });
    }
    return Object.freeze({
        active: true,
        loanCount,
        amount: Math.min(loanCount * 2, facts.coins),
    });
}

const purpleActivationKinds = Object.freeze({
    STADIUM: 'stadium',
    TV: 'tv',
    BUSINESS: 'business',
    PUBLISHER: 'publisher',
    TAXOFFICE: 'taxoffice',
    CLEANING: 'cleaning',
    ITSTARTUP: 'itstartup',
    PARK: 'park',
    UNKNOWN: 'unknown',
});

function fixedCollectionRequests(playerCount, currentPlayerIndex, amount) {
    return Object.freeze(Array.from(
        { length: playerCount },
        (_, index) => index === currentPlayerIndex ? 0 : amount
    ));
}

function publisherCollectionRequests(players, currentPlayerIndex, eligibleCardCount) {
    return Object.freeze(players.map((player, index) =>
        index === currentPlayerIndex ? 0 : eligibleCardCount(player)
    ));
}

function taxOfficeCollectionRequests(coinsByPlayer, currentPlayerIndex) {
    return Object.freeze(coinsByPlayer.map((coins, index) =>
        index !== currentPlayerIndex && coins >= 10 ? Math.floor(coins / 2) : 0
    ));
}

function purpleActivationPlan(facts = {}) {
    const plan = (kind, pendingField = '', hasTarget = false) => Object.freeze({
        kind,
        pendingField,
        hasTarget,
    });
    if (facts.effect === facts.effects.STADIUM) return plan(purpleActivationKinds.STADIUM);
    if (facts.effect === facts.effects.TV) return plan(purpleActivationKinds.TV, 'pendingTV', true);
    if (facts.effect === facts.effects.BUSINESS) {
        const hasTarget = typeof facts.hasBusinessExchange === 'function'
            ? facts.hasBusinessExchange()
            : facts.hasBusinessExchange;
        return plan(
            purpleActivationKinds.BUSINESS,
            hasTarget ? 'pendingBusiness' : '',
            hasTarget === true
        );
    }
    if (facts.effect === facts.effects.PUBLISHER) return plan(purpleActivationKinds.PUBLISHER);
    if (facts.effect === facts.effects.TAXOFFICE) return plan(purpleActivationKinds.TAXOFFICE);
    if (facts.effect === facts.effects.CLEANING) {
        const hasTarget = typeof facts.hasCleaningTarget === 'function'
            ? facts.hasCleaningTarget()
            : facts.hasCleaningTarget;
        return plan(
            purpleActivationKinds.CLEANING,
            hasTarget ? 'pendingCleaning' : '',
            hasTarget === true
        );
    }
    if (facts.effect === facts.effects.ITSTARTUP) return plan(purpleActivationKinds.ITSTARTUP);
    if (facts.effect === facts.effects.PARK) return plan(purpleActivationKinds.PARK);
    return plan(purpleActivationKinds.UNKNOWN);
}

const GameCardActivationPolicy = Object.freeze({
    isActivationCandidate,
    eligibleDormantCards,
    redActivationKinds,
    redActivationPlan,
    blueIncomeKinds,
    blueIncomePlan,
    greenActivationKinds,
    greenActivationPlan,
    loanRepaymentPlan,
    fixedCollectionRequests,
    publisherCollectionRequests,
    taxOfficeCollectionRequests,
    purpleActivationKinds,
    purpleActivationPlan,
});

if (typeof module !== 'undefined' && module.exports) module.exports = GameCardActivationPolicy;
if (typeof globalThis !== 'undefined') globalThis.GameCardActivationPolicy = GameCardActivationPolicy;
