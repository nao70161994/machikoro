const LOG_TYPES = Object.freeze({
    DICE:    "dice",
    GAIN:    "gain",
    LOSE:    "lose",
    BUILD:   "build",
    SPECIAL: "special",
    SYSTEM:  "system",
    ERROR:   "error",
});

const GAME_PHASES = GameActionContract.phases;
const GAME_ACTIONS = GameActionContract.actions;
const GAME_PHASE_ACTIONS = GameActionContract.phaseActions;

const PENDING_ACTION_CONTRACT = PendingActionQueue.createContract(GAME_ACTIONS);
const PENDING_ACTION_SPECS = PENDING_ACTION_CONTRACT.specs;

const PENDING_IT_QUEUE_POLICY = Object.freeze({
    field: 'pendingIT',
    action: GAME_ACTIONS.RESOLVE_IT,
    queued: false,
    reason: 'ITベンチャーはターン終了時の任意確認で、他の同時pending効果と混在しないためqueue外の優先special caseとして扱う',
});

const PENDING_ACTION_SPEC_BY_FIELD = PENDING_ACTION_CONTRACT.byField;
const PENDING_ACTION_SPEC_BY_ACTION = PENDING_ACTION_CONTRACT.byAction;

const GAME_ACTION_REGISTRY = GameActionContract.registry;

const NEXT_TURN_REJECTION_MESSAGES = Object.freeze({
    [GameTurnPolicy.nextTurnRejectionReasons.WRONG_PHASE]: '❌ 今はターン終了できません',
    [GameTurnPolicy.nextTurnRejectionReasons.WINNER_DECIDED]: '❌ 勝敗決定後はターン終了できません',
});

const BUILD_REJECTION_MESSAGES = Object.freeze({
    [GameBuildPolicy.reasons.WRONG_PHASE]: '❌ 今は建設できません',
    [GameBuildPolicy.reasons.ALREADY_BUILT]: '❌ 建設は1ターンに1度だけです',
    [GameBuildPolicy.reasons.INVALID_CARD]: '❌ 不正なカードです',
    [GameBuildPolicy.reasons.INSUFFICIENT_COINS]: '❌ コインが足りません',
    [GameBuildPolicy.reasons.DUPLICATE_MAJOR]: '❌ 大施設は1枚しか持てません',
    [GameBuildPolicy.reasons.UNKNOWN_LANDMARK]: '❌ 不正なランドマークです',
    [GameBuildPolicy.reasons.DISABLED_LANDMARK]: '❌ このランドマークは今回使用しません',
    [GameBuildPolicy.reasons.LANDMARK_ALREADY_BUILT]: '❌ すでに建設済みです',
});

function applyCoinTransactionPlan(players, plan) {
    for (let index = 0; index < players.length; index++) {
        players[index].coins = plan.balances[index];
    }
}

function rollRandomDie() {
    const cryptoApi = (typeof window !== "undefined" && window.crypto && typeof window.crypto.getRandomValues === "function")
        ? window.crypto
        : null;
    if (cryptoApi) {
        const buffer = new Uint8Array(1);
        const limit = 252;
        do {
            cryptoApi.getRandomValues(buffer);
        } while (buffer[0] >= limit);
        return (buffer[0] % 6) + 1;
    }
    return Math.floor(Math.random() * 6) + 1;
}

const CARD_INCOME_HANDLER_IMPLS = Object.freeze({
    cheese: (card, owner) =>
        owner.countCardIncludingDormantById(CARD_IDS.RANCH) * card.income,
    furniture: (card, owner) =>
        (owner.countCardIncludingDormantById(CARD_IDS.FOREST) +
            owner.countCardIncludingDormantById(CARD_IDS.MINE)) * card.income,
    market: (card, owner) =>
        owner.cards.filter(c => c.category === CARD_CATEGORIES.FARM).length * card.income,
    flower: (card, owner) =>
        owner.countCardIncludingDormantById(CARD_IDS.FLOWER_GARDEN) * card.income,
    foodwarehouse: (card, owner) =>
        owner.cards.filter(c => c.color === "red").length * card.income,
    fewlandmark: (card, owner) =>
        owner.builtLandmarkCount() <= 1 ? card.income : 0,
    cornfield: (card, owner) =>
        owner.builtLandmarkCount() <= 1 ? card.income : 0,
    winery: (card, owner) =>
        owner.countCardIncludingDormantById(CARD_IDS.VINEYARD) * card.income,
    drinkfactory: (card, owner, game) =>
        game.players.reduce((sum, p) =>
            sum + p.cards.filter(c => c.color === "red").length, 0) * card.income,
});

const CARD_INCOME_EFFECT_HANDLERS = Object.freeze(Object.fromEntries(
    Object.entries(CARD_EFFECT_METADATA)
        .filter(([, metadata]) => metadata.incomeHandler && CARD_INCOME_HANDLER_IMPLS[metadata.incomeHandler])
        .map(([effect, metadata]) => [effect, CARD_INCOME_HANDLER_IMPLS[metadata.incomeHandler]])
));

class GameManager {
    constructor(playerCount) {
        this.players = [];
        this.currentPlayerIndex = 0;
        this.lastDiceResult = 0;
        this.lastDice1 = 0;
        this.lastDice2 = 0;
        /** @type {(typeof GAME_PHASES)[keyof typeof GAME_PHASES]} */
        this.phase = GAME_PHASES.ROLL;
        this.log = [];
        this.reviewSummary = {
            complete: true,
            totalsComplete: true,
            counts: Object.fromEntries(Object.values(LOG_TYPES).map(type => [type, 0])),
            totals: { gain: 0, lose: 0 },
        };
        this.builtThisTurn = false;
        this.resetPendingState();
        this.usedReroll = false;
        this.pendingRadioTowerReroll = null;
        this.pendingTunaDice = null;
        this.turnCount = 0;
        // UI notification identity only. This is intentionally not serialized or sent on the wire.
        this.diceResolutionSequence = 0;
        this.enabledLandmarks = new Set(Player.landmarkNames());
        this.marketSupply = typeof MarketSupply !== 'undefined'
            ? MarketSupply.copyState(null)
            : { mode: 'standard', seed: 0, targetTypeCount: 0, deck: [] };
        this.hadAmusementParkAtRoll = false;

        for (let i = 0; i < playerCount; i++) {
            const p = new Player(`プレイヤー${i + 1}`);
            p.addCard(createCardByName("麦畑"));
            p.addCard(createCardByName("パン屋"));
            this.players.push(p);
        }

    }

    currentPlayer() { return this.players[this.currentPlayerIndex]; }

    resetPendingState() {
        const state = GameTurnPolicy.pendingResetState();
        this.pendingTV = state.pendingTV;
        this.pendingBusiness = state.pendingBusiness;
        this.pendingCleaning = state.pendingCleaning;
        this.pendingMover = state.pendingMover;
        this.pendingRenovation = state.pendingRenovation;
        this.pendingIT = state.pendingIT;
        this.pendingActionQueue = state.pendingActionQueue.slice();
    }

    resetTurnState(options = {}) {
        const plan = GameTurnPolicy.turnResetPlan(options);
        if (plan.clearLog) this.log = [];
        if (plan.clearDice) {
            this.lastDiceResult = plan.lastDiceResult;
            this.lastDice1 = plan.lastDice1;
            this.lastDice2 = plan.lastDice2;
            this.pendingTunaDice = plan.pendingTunaDice;
        }
        this.builtThisTurn = plan.builtThisTurn;
        this.usedReroll = plan.usedReroll;
        this.pendingRadioTowerReroll = null;
        this.pendingTV = plan.pending.pendingTV;
        this.pendingBusiness = plan.pending.pendingBusiness;
        this.pendingCleaning = plan.pending.pendingCleaning;
        this.pendingMover = plan.pending.pendingMover;
        this.pendingRenovation = plan.pending.pendingRenovation;
        this.pendingIT = plan.pending.pendingIT;
        this.pendingActionQueue = plan.pending.pendingActionQueue.slice();
        this.hadAmusementParkAtRoll = plan.hadAmusementParkAtRoll;
    }

    _resolveCardRef(player, ref) {
        return GamePendingResolutionPolicy.resolveMinorCardRef({
            cards: () => player && player.cards,
            ref,
            isMajor: card => card.category === CARD_CATEGORIES.MAJOR,
        });
    }

    _hasBusinessExchange(currentPlayerIndex) {
        return GamePendingResolutionPolicy.hasBusinessExchange({
            players: this.players,
            currentPlayerIndex,
            minorCardsFor: player => player.getMinorCards(),
        });
    }

    _hasCleaningTarget() {
        return GamePendingResolutionPolicy.hasCleaningTarget({
            players: this.players,
            cardsFor: player => player.cards,
            isMajor: card => card.category === CARD_CATEGORIES.MAJOR,
            isDormant: (player, card) => player.isDormant(card),
        });
    }

    static _pendingDescriptorsFromFields(game) {
        return PendingActionQueue.descriptorsFromFields(game, PENDING_ACTION_CONTRACT);
    }

    static _pendingQueueEntriesFromFields(game) {
        return PendingActionQueue.entriesFromFields(game, PENDING_ACTION_CONTRACT);
    }

    static _normalizePendingActionQueue(game) {
        return PendingActionQueue.normalize(game, PENDING_ACTION_CONTRACT);
    }

    static _groupPendingQueue(queue) {
        return PendingActionQueue.group(queue);
    }

    static ensurePendingActionQueue(game) {
        return PendingActionQueue.ensure(game, PENDING_ACTION_CONTRACT);
    }


    // Returns pending action descriptors in the order they should be resolved.
    static pendingActionsFor(game) {
        if (!game || game.phase !== GAME_PHASES.PENDING) return [];
        return PendingActionQueue.resolutionOrder(game, PENDING_ACTION_CONTRACT, PENDING_IT_QUEUE_POLICY);
    }

    pendingActions() {
        return GameManager.pendingActionsFor(this);
    }

    static nextPendingActionFor(game) {
        return GameManager.pendingActionsFor(game)[0] || null;
    }

    static canResolvePendingField(game, field) {
        if (!game || !field) return false;
        const next = GameManager.nextPendingActionFor(game);
        return !!next && next.field === field;
    }

    static serializedPendingActionsFor(game) {
        return PendingActionQueue.serialize(game, PENDING_ACTION_CONTRACT);
    }

    rebuildPendingActionsFromFields() {
        this.pendingActionQueue = GameManager.serializedPendingActionsFor(this);
    }

    _applyPendingActionTransition(plan) {
        if (!plan || plan.ok !== true) return false;
        this[plan.field] = plan.value;
        this.pendingActionQueue = plan.queue.map(entry =>
            entry && typeof entry === 'object'
                ? { action: entry.action, field: entry.field }
                : entry
        );
        return true;
    }

    _enqueuePendingAction(field) {
        return this._applyPendingActionTransition(
            PendingActionQueue.planEnqueue(this, PENDING_ACTION_CONTRACT, field)
        );
    }

    _consumePendingAction(field) {
        const canResolve = GameManager.canResolvePendingField(this, field);
        return this._applyPendingActionTransition(
            PendingActionQueue.planConsume(this, PENDING_ACTION_CONTRACT, field, canResolve)
        );
    }

    clearPendingField(field) {
        const applied = this._applyPendingActionTransition(
            PendingActionQueue.planClear(this, PENDING_ACTION_CONTRACT, field)
        );
        if (!applied) return false;
        this._checkPending();
        return true;
    }

    // Returns action names allowed by phase/pending state only. Payload legality is validated separately.
    static allowedActionsFor(game) {
        if (!game) return new Set();
        if (typeof game.checkWinner === 'function' && game.checkWinner()) return new Set();
        const pendingActions = GameManager.pendingActionsFor(game);
        if (game.phase === GAME_PHASES.PENDING) {
            return new Set(pendingActions[0] ? [pendingActions[0].action] : []);
        }
        return new Set(GAME_PHASE_ACTIONS[game.phase] || []);
    }

    allowedActions() {
        return GameManager.allowedActionsFor(this);
    }

    _applyDiceOutcome(plan) {
        this.lastDice1 = plan.lastDice1;
        this.lastDice2 = plan.lastDice2;
        this.lastDiceResult = plan.lastDiceResult;
        this.hadAmusementParkAtRoll = plan.hadAmusementParkAtRoll;
        this.diceResolutionSequence++;
    }

    _logDiceResolution(message) {
        this.addLog(LOG_TYPES.DICE, message, { diceResolution: {
            dice1: this.lastDice1,
            dice2: this.lastDice2,
            result: this.lastDiceResult,
            rerolled: this.usedReroll === true,
            turn: this.turnCount,
            actor: this.currentPlayerIndex,
        } });
    }

    rollDice(forceDice = null, tunaDice = null) {
        const start = GameDicePolicy.planRollStart({
            phase: this.phase,
            rollPhase: GAME_PHASES.ROLL,
            hasStation: () => this.currentPlayer().landmarks[LANDMARK_NAMES.STATION],
        });
        if (!start.ok) return;
        if (start.decision === GameDicePolicy.rollStartDecisions.SELECT_DICE) {
            this.phase = GAME_PHASES.SELECT_DICE;
            this.pendingTunaDice = tunaDice;
            this.addLog(LOG_TYPES.DICE, `🚉 駅：1個か2個か選んでください`);
            return;
        }
        const d1 = forceDice !== null ? forceDice : rollRandomDie();
        this._applyDiceOutcome(GameDicePolicy.planDiceOutcome({
            useTwo: false,
            dice1: d1,
            hasAmusementPark: () => this.currentPlayer().landmarks[LANDMARK_NAMES.AMUSEMENT_PARK],
        }));
        this._logDiceResolution(`🎲 ${d1} が出ました`);
        this.afterRoll(tunaDice);
    }

    selectDiceCount(useTwo, forceDice1 = null, forceDice2 = null, tunaDice = null) {
        const selection = GameDicePolicy.planDiceSelection({
            phase: this.phase,
            selectDicePhase: GAME_PHASES.SELECT_DICE,
            useTwo,
        });
        if (!selection.ok) return;
        const d1 = forceDice1 !== null ? forceDice1 : rollRandomDie();
        const d2 = selection.useTwo
            ? (forceDice2 !== null ? forceDice2 : rollRandomDie())
            : 0;
        this._applyDiceOutcome(GameDicePolicy.planDiceOutcome({
            useTwo: selection.useTwo,
            dice1: d1,
            dice2: d2,
            hasAmusementPark: () => this.currentPlayer().landmarks[LANDMARK_NAMES.AMUSEMENT_PARK],
        }));
        this._logDiceResolution(selection.useTwo
            ? `🎲 ${d1}+${d2}=${this.lastDiceResult}`
            : `🎲 ${d1} が出ました`);
        this._logPendingRadioTowerReroll();
        this.afterRoll(tunaDice || this.pendingTunaDice);
    }

    afterRoll(tunaDice = null) {
        const plan = GameDicePolicy.planAfterRoll({
            hasRadioTower: () => this.currentPlayer().landmarks[LANDMARK_NAMES.RADIO_TOWER],
            usedReroll: () => this.usedReroll,
        });
        if (plan.requestReroll) {
            this.phase = GAME_PHASES.REROLL_CONFIRM;
            this.pendingTunaDice = tunaDice;
            return;
        }
        this.applyHarborOrIncome(tunaDice);
    }

    rerollDice(forceDice = null, tunaDice = null) {
        const admission = GameDicePolicy.planRerollAdmission({
            phase: this.phase,
            rerollPhase: GAME_PHASES.REROLL_CONFIRM,
        });
        if (!admission.ok) return;
        const prevDice1 = this.lastDice1;
        const prevDice2 = this.lastDice2;
        const prevResult = this.lastDiceResult;
        const reset = GameDicePolicy.rerollResetState(GAME_PHASES.ROLL);
        this.usedReroll = reset.usedReroll;
        this.lastDiceResult = reset.lastDiceResult;
        this.lastDice1 = reset.lastDice1;
        this.lastDice2 = reset.lastDice2;
        this.log = reset.log.slice();
        /** @type {(typeof GAME_PHASES)[keyof typeof GAME_PHASES]} */
        this.phase = reset.phase;
        this.pendingRadioTowerReroll = { dice1: prevDice1, dice2: prevDice2, result: prevResult };
        this.rollDice(forceDice, tunaDice);
        if (this.phase !== GAME_PHASES.SELECT_DICE) this._logPendingRadioTowerReroll();
    }

    _logPendingRadioTowerReroll() {
        const previous = this.pendingRadioTowerReroll;
        if (!previous) return;
        this.pendingRadioTowerReroll = null;
        this.addLog(
            LOG_TYPES.DICE,
            `📡 電波塔で振り直し: ${GameDicePolicy.formatDiceOutcome(previous.dice1, previous.dice2, previous.result)} → ${GameDicePolicy.formatDiceOutcome(this.lastDice1, this.lastDice2, this.lastDiceResult)}`
        );
    }

    skipReroll() {
        const admission = GameDicePolicy.planRerollAdmission({
            phase: this.phase,
            rerollPhase: GAME_PHASES.REROLL_CONFIRM,
        });
        if (!admission.ok) return;
        this.applyHarborOrIncome(this.pendingTunaDice);
    }

    applyHarborOrIncome(tunaDice = null) {
        const plan = GameDicePolicy.planHarborOrIncome({
            lastDice1: this.lastDice1,
            lastDice2: this.lastDice2,
            hasHarbor: () => this.currentPlayer().landmarks[LANDMARK_NAMES.HARBOR],
            lastDiceResult: () => this.lastDiceResult,
        });
        if (plan.requestHarborChoice) {
            this.phase = GAME_PHASES.HARBOR_CHOICE;
            this.pendingTunaDice = tunaDice;
            this.addLog(LOG_TYPES.DICE, `⚓ 港効果：合計${this.lastDiceResult}に+2しますか？`);
            return;
        }
        this.processIncome(tunaDice);
    }

    resolveHarbor(useBonus, tunaDice = null) {
        const plan = GameDicePolicy.planHarborResolution({
            phase: this.phase,
            harborPhase: GAME_PHASES.HARBOR_CHOICE,
            useBonus,
            lastDiceResult: () => this.lastDiceResult,
        });
        if (!plan.ok) return false;
        this.lastDiceResult = plan.diceResult;
        this.addLog(LOG_TYPES.DICE, plan.useBonus
            ? `⚓ 港効果+2 → ${this.lastDiceResult}`
            : `→ そのまま ${this.lastDiceResult} を使用`);
        this.processIncome(tunaDice || this.pendingTunaDice);
        return true;
    }

    // 緑カードの収入額を計算する共有メソッド。
    // _processGreen・CPU._cardActivationValue・CPU.evalCard が参照することで
    // ゲームロジックと CPU 予測の乖離を防ぐ。
    // 副作用（pendingMover++ など）を持つカードは含まない。
    static cardActivationProfile(card) {
        return getCardActivationProfile(card);
    }

    static calcCardIncome(card, owner, game) {
        const handler = CARD_INCOME_EFFECT_HANDLERS[card.effect];
        let amount = handler ? handler(card, owner, game) : card.income;
        if (owner.landmarks[LANDMARK_NAMES.SHOPPING_MALL] &&
                isCardInCategoryGroup(card, CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP) &&
                !(card.effect === CARD_EFFECTS.FEWLANDMARK && amount <= 0)) {
            amount += 1;
        }
        return amount;
    }

    _applyIncomeCompletion(completion) {
        const current = this.currentPlayer();
        if (completion.cityHallCoinDelta > 0) {
            current.coins += completion.cityHallCoinDelta;
            this.addLog(LOG_TYPES.GAIN, `🏛️ 役所効果 → +1コイン`, {
                gainAmount: completion.cityHallCoinDelta,
            });
        }
        this.phase = completion.phase;
    }

    _reviveDormantCardsForDice(player, dice, shouldRevive) {
        const revived = new Set();
        const eligible = GameCardActivationPolicy.eligibleDormantCards(
            player.dormantCards,
            dice,
            shouldRevive
        );
        for (const card of eligible) {
            player.revive(card);
            revived.add(card);
            this.addLog(LOG_TYPES.SPECIAL, `💤 ${player.name}の${card.name}が休業解除`);
        }
        return revived;
    }

    _redActivationPlan(card, owner, current) {
        return GameCardActivationPolicy.redActivationPlan({
            effect: card.effect,
            effects: CARD_EFFECTS,
            income: card.income,
            hasHarbor: !!owner.landmarks[LANDMARK_NAMES.HARBOR],
            hasShoppingMall: !!owner.landmarks[LANDMARK_NAMES.SHOPPING_MALL],
            currentLandmarkCount: () => current.builtLandmarkCount(),
            currentCoins: () => current.coins,
            isRestaurantOrShop: () => isCardInCategoryGroup(
                card,
                CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP
            ),
        });
    }

    _blueIncomePlan(card, owner, tunaDice) {
        return GameCardActivationPolicy.blueIncomePlan({
            effect: card.effect,
            effects: CARD_EFFECTS,
            income: card.income,
            builtLandmarkCount: () => owner.builtLandmarkCount(),
            hasHarbor: !!owner.landmarks[LANDMARK_NAMES.HARBOR],
            tunaDice: () => tunaDice || [rollRandomDie(), rollRandomDie()],
        });
    }

    processIncome(tunaDice = null) {
        const dice = this.lastDiceResult;
        const current = this.currentPlayer();
        const ci = this.currentPlayerIndex;

        this._processRed(current, ci, dice);
        this._processBlue(dice, tunaDice);
        this._processGreen(current, dice);
        this._processPurple(current, ci, dice);

        const completion = GameTurnPolicy.incomeCompletionPlan({
            coins: current.coins,
            hasCityHall: current.hasYakusho,
            pendingState: this,
            phases: GAME_PHASES,
        });
        // 役所：建設フェーズ開始時コイン0なら+1
        this._applyIncomeCompletion(completion);
    }

    _processRed(current, ci, dice) {
        for (let offset = 1; offset < this.players.length; offset++) {
            const i = (ci - offset + this.players.length) % this.players.length;
            const other = this.players[i];
            const revivedCards = this._reviveDormantCardsForDice(other, dice, card =>
                card.color === "red" && this._redActivationPlan(card, other, current).active
            );
            const activations = [];
            for (const [cardIndex, card] of other.cards.entries()) {
                if (!GameCardActivationPolicy.isActivationCandidate({
                    card,
                    revivedCards,
                    isDormant: candidate => other.isDormant(candidate),
                    color: "red",
                    dice,
                })) continue;
                const activation = this._redActivationPlan(card, other, current);
                if (!activation.active) continue;
                activations.push({
                    card,
                    cardIndex,
                    kind: activation.kind,
                    requested: activation.requested,
                });
            }

            const plan = GameCoinTransaction.sequentialCollectionPlan(
                current.coins,
                activations.map(activation => activation.requested)
            );
            current.coins = plan.remaining;
            other.coins += plan.total;
            activations.forEach((activation, index) => {
                const transfer = plan.transfers[index];
                const coinResolution = this.coinResolution(activation.card.name,
                    [{ from: ci, to: i, amount: transfer }], activation.cardIndex, i);
                if (activation.kind === 'french') {
                    this.addLog(LOG_TYPES.LOSE, `🍽️ ${other.name}の高級フレンチ発動 → ${transfer}コイン獲得`, {
                        coinResolution,
                        gainAmount: transfer,
                        loseAmount: transfer,
                    });
                } else if (activation.kind === 'member-bar') {
                    this.addLog(LOG_TYPES.LOSE, `🍸 ${other.name}の会員制BAR発動 → ${transfer}コイン全奪取`, {
                        coinResolution,
                        gainAmount: transfer,
                        loseAmount: transfer,
                    });
                } else {
                    this.addLog(LOG_TYPES.LOSE, `💸 ${other.name}の${activation.card.name}発動 → ${transfer}コイン獲得`, {
                        coinResolution,
                        gainAmount: transfer,
                        loseAmount: transfer,
                    });
                }
            });
        }
    }

    _processBlue(dice, tunaDice) {
        for (const [owner, p] of this.players.entries()) {
            const revivedCards = this._reviveDormantCardsForDice(p, dice, card =>
                card.color === "blue" && this._blueIncomePlan(card, p, [0, 0]).active
            );
            for (const [cardIndex, card] of p.cards.entries()) {
                if (!GameCardActivationPolicy.isActivationCandidate({
                    card,
                    revivedCards,
                    isDormant: candidate => p.isDormant(candidate),
                    color: "blue",
                    dice,
                })) continue;

                const plan = this._blueIncomePlan(card, p, tunaDice);
                // The roller supplies a single extra pair for every eligible tuna boat.
                if (!tunaDice && plan.dice) tunaDice = plan.dice;
                if (!plan.active) continue;
                p.coins += plan.amount;
                const coinResolution = this.coinResolution(card.name, [{ from: null, to: owner, amount: plan.amount }], cardIndex, owner);
                if (plan.kind === GameCardActivationPolicy.blueIncomeKinds.CORNFIELD) {
                    this.addLog(LOG_TYPES.GAIN, `🌽 ${p.name}のコーン畑発動 → +${plan.amount}コイン`, { gainAmount: plan.amount, coinResolution });
                } else if (plan.kind === GameCardActivationPolicy.blueIncomeKinds.HARBOR) {
                    this.addLog(LOG_TYPES.GAIN, `🐟 ${p.name}の${card.name}発動 → +${plan.amount}コイン`, { gainAmount: plan.amount, coinResolution });
                } else if (plan.kind === GameCardActivationPolicy.blueIncomeKinds.TUNA) {
                    this.addLog(LOG_TYPES.GAIN, `🐟 ${p.name}のマグロ漁船発動 → 🎲${plan.dice[0]}+${plan.dice[1]}=${plan.amount}コイン`, { gainAmount: plan.amount, coinResolution });
                } else {
                    this.addLog(LOG_TYPES.GAIN, `🌾 ${p.name}の${card.name}発動 → +${plan.amount}コイン`, { gainAmount: plan.amount, coinResolution });
                }
            }
        }
    }

    _processGreen(current, dice) {
        const revivedCards = this._reviveDormantCardsForDice(current, dice, card =>
            card.color === "green" && (
                card.effect !== CARD_EFFECTS.FEWLANDMARK ||
                GameManager.calcCardIncome(card, current, this) > 0
            )
        );
        for (const [cardIndex, card] of current.cards.entries()) {
            if (!GameCardActivationPolicy.isActivationCandidate({
                card,
                revivedCards,
                isDormant: candidate => current.isDormant(candidate),
                color: "green",
                dice,
            })) continue;

            const plan = GameCardActivationPolicy.greenActivationPlan({
                effect: card.effect,
                effects: CARD_EFFECTS,
                income: () => GameManager.calcCardIncome(card, current, this),
                hasRenovationTarget: () => GamePendingResolutionPolicy.hasRenovationTarget({
                    landmarks: current.landmarks,
                    excludedLandmark: LANDMARK_NAMES.YAKUSHO,
                }),
            });
            if (plan.kind === GameCardActivationPolicy.greenActivationKinds.WINERY) {
                current.coins += plan.amount;
                this.addLog(LOG_TYPES.GAIN, `🍷 ワイナリー発動 → +${plan.amount}コイン`, { gainAmount: plan.amount,
                    coinResolution: this.coinResolution(card.name, [{ from: null, to: this.currentPlayerIndex, amount: plan.amount }], cardIndex) });
                if (plan.shouldDormant) current.makeDormant(card);
                this.addLog(LOG_TYPES.SPECIAL, `💤 ワイナリーが休業`);
                continue;
            }
            if (plan.kind === GameCardActivationPolicy.greenActivationKinds.MOVER) {
                this._enqueuePendingAction(plan.pendingField);
                this.addLog(LOG_TYPES.SPECIAL, `🚚 引越し屋発動 → 渡す施設を選んでください`);
                continue;
            }
            if (plan.kind === GameCardActivationPolicy.greenActivationKinds.LOAN) continue;
            if (plan.kind === GameCardActivationPolicy.greenActivationKinds.RENOVATION) {
                if (plan.hasTarget) {
                    this._enqueuePendingAction(plan.pendingField);
                    this.addLog(LOG_TYPES.SPECIAL, `🔨 改装屋発動 → 戻すランドマークを選んでください`);
                } else {
                    this.addLog(LOG_TYPES.SPECIAL, `🔨 改装屋：建設済みランドマークがないため不発`);
                }
                continue;
            }
            if (plan.amount > 0) {
                current.coins += plan.amount;
                this.addLog(LOG_TYPES.GAIN, `💰 ${card.name}発動 → +${plan.amount}コイン`, { gainAmount: plan.amount,
                    coinResolution: this.coinResolution(card.name, [{ from: null, to: this.currentPlayerIndex, amount: plan.amount }], cardIndex) });
            }
        }

        // 貸金業：自分のターンに5か6が出たら枚数×2コイン支払い
        const loanRepayment = GameCardActivationPolicy.loanRepaymentPlan({
            dice,
            loanCount: () => current.cards.filter(c =>
                c.effect === CARD_EFFECTS.LOAN &&
                !current.isDormant(c) &&
                !revivedCards.has(c)
            ).length,
            coins: current.coins,
        });
        if (loanRepayment.active) {
            current.coins -= loanRepayment.amount;
            this.addLog(LOG_TYPES.LOSE, `💳 貸金業×${loanRepayment.loanCount}：${loanRepayment.amount}コイン支払い`, {
                loseAmount: loanRepayment.amount,
            });
        }
    }

    _processPurple(current, ci, dice) {
        const revivedCards = this._reviveDormantCardsForDice(current, dice, card => card.color === "purple");
        for (const [cardIndex, card] of current.cards.entries()) {
            if (!GameCardActivationPolicy.isActivationCandidate({
                card,
                revivedCards,
                isDormant: candidate => current.isDormant(candidate),
                color: "purple",
                dice,
            })) continue;

            const activation = GameCardActivationPolicy.purpleActivationPlan({
                effect: card.effect,
                effects: CARD_EFFECTS,
                hasBusinessExchange: () => this._hasBusinessExchange(ci),
                hasCleaningTarget: () => this._hasCleaningTarget(),
            });
            if (activation.kind === GameCardActivationPolicy.purpleActivationKinds.STADIUM) {
                const plan = GameCoinTransaction.collectionPlan(
                    this.players.map(player => player.coins),
                    ci,
                    GameCardActivationPolicy.fixedCollectionRequests(this.players.length, ci, 2)
                );
                applyCoinTransactionPlan(this.players, plan);
                this.addLog(LOG_TYPES.SPECIAL, `🏟️ スタジアム発動 → +${plan.total}コイン`, {
                    coinResolution: this.collectionResolution(card.name, plan, cardIndex),
                    gainAmount: plan.total,
                    loseAmount: plan.total,
                });
            } else if (activation.kind === GameCardActivationPolicy.purpleActivationKinds.TV) {
                this._enqueuePendingAction(activation.pendingField);
                this.addLog(LOG_TYPES.SPECIAL, `📺 テレビ局発動 → 対象プレイヤーを選んでください`);
            } else if (activation.kind === GameCardActivationPolicy.purpleActivationKinds.BUSINESS) {
                if (activation.hasTarget) {
                    this._enqueuePendingAction(activation.pendingField);
                    this.addLog(LOG_TYPES.SPECIAL, `🏢 ビジネスセンター発動 → 交換する施設を選んでください`);
                } else {
                    this.addLog(LOG_TYPES.SPECIAL, `🏢 ビジネスセンター：交換できる施設がないため不発`);
                }
            } else if (activation.kind === GameCardActivationPolicy.purpleActivationKinds.PUBLISHER) {
                const requestedAmounts = GameCardActivationPolicy.publisherCollectionRequests(
                    this.players,
                    ci,
                    player => player.cards.filter(c =>
                        isCardInCategoryGroup(c, CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP)
                    ).length
                );
                const plan = GameCoinTransaction.collectionPlan(
                    this.players.map(player => player.coins),
                    ci,
                    requestedAmounts
                );
                applyCoinTransactionPlan(this.players, plan);
                const coinResolution = this.collectionResolution(card.name, plan, cardIndex);
                plan.transfers.forEach((transfer, index) => {
                    if (transfer > 0) this.addLog(LOG_TYPES.SPECIAL, `📰 ${this.players[index].name}から${transfer}コイン`, { coinResolution });
                });
                this.addLog(LOG_TYPES.SPECIAL, `📰 出版社発動 → 合計+${plan.total}コイン`, {
                    coinResolution,
                    gainAmount: plan.total,
                    loseAmount: plan.total,
                });
            } else if (activation.kind === GameCardActivationPolicy.purpleActivationKinds.TAXOFFICE) {
                const requestedAmounts = GameCardActivationPolicy.taxOfficeCollectionRequests(
                    this.players.map(player => player.coins),
                    ci
                );
                const plan = GameCoinTransaction.collectionPlan(
                    this.players.map(player => player.coins),
                    ci,
                    requestedAmounts
                );
                applyCoinTransactionPlan(this.players, plan);
                const coinResolution = this.collectionResolution(card.name, plan, cardIndex);
                plan.transfers.forEach((transfer, index) => {
                    if (transfer > 0) this.addLog(LOG_TYPES.SPECIAL, `🏛️ ${this.players[index].name}から${transfer}コイン`, { coinResolution });
                });
                this.addLog(LOG_TYPES.SPECIAL, `🏛️ 税務署発動 → 合計+${plan.total}コイン`, {
                    coinResolution,
                    gainAmount: plan.total,
                    loseAmount: plan.total,
                });
            } else if (activation.kind === GameCardActivationPolicy.purpleActivationKinds.CLEANING) {
                if (activation.hasTarget) {
                    this._enqueuePendingAction(activation.pendingField);
                    this.addLog(LOG_TYPES.SPECIAL, `🧹 清掃業発動 → 休業にする施設を選んでください`);
                } else {
                    this.addLog(LOG_TYPES.SPECIAL, `🧹 清掃業発動 → 休業にできる施設がありません`);
                }
            } else if (activation.kind === GameCardActivationPolicy.purpleActivationKinds.ITSTARTUP) {
                const plan = GameCoinTransaction.collectionPlan(
                    this.players.map(player => player.coins),
                    ci,
                    GameCardActivationPolicy.fixedCollectionRequests(
                        this.players.length,
                        ci,
                        current.itVentureCoins
                    )
                );
                applyCoinTransactionPlan(this.players, plan);
                this.addLog(LOG_TYPES.SPECIAL, `💻 ITベンチャー発動 → 積立${current.itVentureCoins}コイン × ${this.players.length - 1}人 → +${plan.total}コイン`, {
                    coinResolution: this.collectionResolution(card.name, plan, cardIndex),
                    gainAmount: plan.total,
                    loseAmount: plan.total,
                });
            } else if (activation.kind === GameCardActivationPolicy.purpleActivationKinds.PARK) {
                const plan = GameCoinTransaction.equalDistributionPlan(
                    this.players.map(player => player.coins)
                );
                const balancesBefore = this.players.map(player => player.coins);
                applyCoinTransactionPlan(this.players, plan);
                const parkTotals = plan.balances.reduce((totals, balance, index) => {
                    const delta = balance - balancesBefore[index];
                    if (delta > 0) totals.gain += delta;
                    if (delta < 0) totals.lose -= delta;
                    return totals;
                }, { gain: 0, lose: 0 });
                this.addLog(LOG_TYPES.SPECIAL, `🌳 公園発動 → 全員${plan.each}コインに均等分配`, {
                    coinResolution: this.coinResolution(card.name, [
                        ...plan.balances.map((balance, index) => {
                            const delta = balance - balancesBefore[index];
                            return { from: delta < 0 ? index : 'pool', to: delta < 0 ? 'pool' : index, amount: Math.abs(delta) };
                        }),
                        ...(plan.bankContribution > 0 ? [{ from: null, to: 'pool', amount: plan.bankContribution }] : []),
                    ], cardIndex),
                    gainAmount: parkTotals.gain,
                    loseAmount: parkTotals.lose,
                });
            }
        }
    }

    resolveTV(targetIndex) {
        /** @type {Player | undefined} */
        let current;
        /** @type {Player | undefined} */
        let target;
        const plan = GamePendingResolutionPolicy.planOtherPlayerTarget({
            phase: this.phase,
            pendingPhase: GAME_PHASES.PENDING,
            pendingCount: this.pendingTV,
            canResolve: () => GameManager.canResolvePendingField(this, 'pendingTV'),
            targetExists: () => {
                current = this.currentPlayer();
                target = this.players[targetIndex];
                return !!target;
            },
            targetIsCurrent: () => target === current,
        });
        if (!plan.ok) {
            if (plan.reason === GamePendingResolutionPolicy.reasons.INVALID_PLAYER_TARGET) {
                this.addLog(LOG_TYPES.ERROR, `❌ 対象プレイヤーを選び直してください`);
            }
            return false;
        }
        if (!current || !target) return false;
        const transition = GamePendingTransition.tvTransferPlan(current.coins, target.coins);
        target.coins = transition.targetCoins;
        current.coins = transition.actorCoins;
        this.addLog(LOG_TYPES.SPECIAL, `📺 ${target.name}から${transition.transfer}コイン奪いました`, {
            coinResolution: this.coinResolution('テレビ局', [{ from: targetIndex, to: this.currentPlayerIndex, amount: transition.transfer }], this.pendingTV),
            gainAmount: transition.transfer,
            loseAmount: transition.transfer,
        });
        this._consumePendingAction('pendingTV');
        this._checkPending();
        return true;
    }

    skipBusiness() {
        const plan = GamePendingResolutionPolicy.planPendingAction({
            phase: this.phase,
            pendingPhase: GAME_PHASES.PENDING,
            pendingCount: this.pendingBusiness,
            canResolve: () => GameManager.canResolvePendingField(this, 'pendingBusiness'),
        });
        if (!plan.ok) return false;
        this.addLog(LOG_TYPES.SPECIAL, `🏢 ビジネスセンターを使用しませんでした`);
        this._consumePendingAction('pendingBusiness');
        this._checkPending();
        return true;
    }

    resolveBusiness(myCardRef, targetIndex, theirCardRef) {
        /** @type {Player | undefined} */
        let current;
        /** @type {Player | undefined} */
        let target;
        const plan = GamePendingResolutionPolicy.planOtherPlayerTarget({
            phase: this.phase,
            pendingPhase: GAME_PHASES.PENDING,
            pendingCount: this.pendingBusiness,
            canResolve: () => GameManager.canResolvePendingField(this, 'pendingBusiness'),
            targetExists: () => {
                current = this.currentPlayer();
                target = this.players[targetIndex];
                return !!target;
            },
            targetIsCurrent: () => target === current,
        });
        if (!plan.ok) {
            if (plan.reason === GamePendingResolutionPolicy.reasons.INVALID_PLAYER_TARGET) {
                this.addLog(LOG_TYPES.ERROR, `❌ 交換相手を選び直してください`);
            }
            return false;
        }
        if (!current || !target) return false;
        const myCard = this._resolveCardRef(current, myCardRef);
        const theirCard = this._resolveCardRef(target, theirCardRef);
        if (!myCard || !theirCard) { this.addLog(LOG_TYPES.ERROR, `❌ 交換できない施設です`); return false; }
        const exchange = GamePendingTransition.businessExchangePlan(
            current.cards,
            target.cards,
            myCard,
            theirCard,
            { actor: current.isDormant(myCard), target: target.isDormant(theirCard) }
        );
        if (!exchange) { this.addLog(LOG_TYPES.ERROR, `❌ 交換できない施設です`); return false; }
        current.revive(exchange.actorCard);
        target.revive(exchange.targetCard);
        current.cards.splice(exchange.actorCardIndex, 1);
        target.cards.splice(exchange.targetCardIndex, 1);
        current.cards.push(exchange.targetCard);
        target.cards.push(exchange.actorCard);
        if (exchange.actorReceivesDormant) current.makeDormant(exchange.targetCard);
        if (exchange.targetReceivesDormant) target.makeDormant(exchange.actorCard);
        this.addLog(LOG_TYPES.SPECIAL, `🔄 ${myCard.name} ⇔ ${target.name}の${theirCard.name} を交換しました`);
        this._consumePendingAction('pendingBusiness');
        this._checkPending();
        return true;
    }

    resolveCleaning(cardName) {
        let targetCard;
        const plan = GamePendingResolutionPolicy.planCleaningTarget({
            phase: this.phase,
            pendingPhase: GAME_PHASES.PENDING,
            pendingCount: this.pendingCleaning,
            canResolve: () => GameManager.canResolvePendingField(this, 'pendingCleaning'),
            cardExists: () => {
                targetCard = createCardByName(cardName);
                return !!targetCard;
            },
            cardIsMajor: () => targetCard.category === CARD_CATEGORIES.MAJOR,
        });
        if (!plan.ok) return false;
        const current = this.currentPlayer();
        const cleaning = GamePendingTransition.cleaningPlan(
            this.players,
            cardName,
            CARD_CATEGORIES.MAJOR,
            (player, card) => player.isDormant(card)
        );
        for (const target of cleaning.targets) {
            this.players[target.playerIndex].makeDormant(target.card);
        }
        if (cleaning.reward <= 0) return false;
        current.coins += cleaning.reward;
        this.addLog(LOG_TYPES.SPECIAL, `🧹 ${cardName}×${cleaning.reward}軒を休業 → 銀行から+${cleaning.reward}コイン`, {
            coinResolution: this.coinResolution('清掃業', [{ from: null, to: this.currentPlayerIndex, amount: cleaning.reward }], this.pendingCleaning),
            gainAmount: cleaning.reward,
        });
        this._consumePendingAction('pendingCleaning');
        this._checkPending();
        return true;
    }

    resolveMover(myCardRef, targetIndex) {
        /** @type {Player | undefined} */
        let current;
        /** @type {Player | undefined} */
        let target;
        const plan = GamePendingResolutionPolicy.planOtherPlayerTarget({
            phase: this.phase,
            pendingPhase: GAME_PHASES.PENDING,
            pendingCount: this.pendingMover,
            canResolve: () => GameManager.canResolvePendingField(this, 'pendingMover'),
            targetExists: () => {
                current = this.currentPlayer();
                target = this.players[targetIndex];
                return !!target;
            },
            targetIsCurrent: () => target === current,
        });
        if (!plan.ok) {
            if (plan.reason === GamePendingResolutionPolicy.reasons.INVALID_PLAYER_TARGET) {
                this.addLog(LOG_TYPES.ERROR, `❌ 渡す相手を選び直してください`);
            }
            return false;
        }
        if (!current || !target) return false;
        const myCard = this._resolveCardRef(current, myCardRef);
        if (!myCard) { this.addLog(LOG_TYPES.ERROR, `❌ 渡せない施設です`); return false; }
        const transition = GamePendingTransition.moverPlan(
            current.coins,
            current.cards,
            myCard,
            current.isDormant(myCard)
        );
        if (!transition) { this.addLog(LOG_TYPES.ERROR, `❌ 渡せない施設です`); return false; }
        current.revive(transition.card);
        current.cards.splice(transition.cardIndex, 1);
        target.cards.push(transition.card);
        if (transition.dormant) target.makeDormant(transition.card);
        current.coins = transition.actorCoins;
        this.addLog(LOG_TYPES.SPECIAL, `🚚 ${myCard.name}を${target.name}に渡して+4コイン`, {
            coinResolution: this.coinResolution('引越し屋', [{ from: null, to: this.currentPlayerIndex, amount: 4 }], this.pendingMover),
            gainAmount: 4,
        });
        this._consumePendingAction('pendingMover');
        this._checkPending();
        return true;
    }

    renovationReward() {
        return 8 + (this.currentPlayer().landmarks[LANDMARK_NAMES.SHOPPING_MALL] ? 1 : 0);
    }

    resolveRenovation(landmarkName) {
        /** @type {Player | undefined} */
        let current;
        const plan = GamePendingResolutionPolicy.planRenovationTarget({
            phase: this.phase,
            pendingPhase: GAME_PHASES.PENDING,
            pendingCount: this.pendingRenovation,
            canResolve: () => GameManager.canResolvePendingField(this, 'pendingRenovation'),
            landmarkBuilt: () => {
                current = this.currentPlayer();
                return !!current.landmarks[landmarkName];
            },
        });
        if (!plan.ok) {
            if (plan.reason === GamePendingResolutionPolicy.reasons.LANDMARK_NOT_BUILT) {
                this.addLog(LOG_TYPES.ERROR, `❌ そのランドマークは建設されていません`);
            }
            return false;
        }
        if (!current) return false;
        const reward = this.renovationReward();
        const transition = GamePendingTransition.renovationPlan(
            current.coins,
            current.landmarks,
            landmarkName,
            reward
        );
        if (!transition) return false;
        current.landmarks[transition.landmarkName] = false;
        current.coins = transition.actorCoins;
        this.addLog(LOG_TYPES.BUILD, `🔨 ${landmarkName}を取り壊して+${transition.reward}コイン`, {
            coinResolution: this.coinResolution('改装屋', [{ from: null, to: this.currentPlayerIndex, amount: transition.reward }], this.pendingRenovation),
            gainAmount: transition.reward,
        });
        this._consumePendingAction('pendingRenovation');

        // 残りの改装屋発動回数があっても建設済みランドマークがなければスキップ
        while (this.pendingRenovation > 0) {
            if (!GameManager.canResolvePendingField(this, 'pendingRenovation')) break;
            if (GamePendingResolutionPolicy.hasRenovationTarget({
                landmarks: current.landmarks,
                excludedLandmark: LANDMARK_NAMES.YAKUSHO,
            })) break;
            this.addLog(LOG_TYPES.SPECIAL, `🔨 改装屋：建設済みランドマークがないため不発`);
            if (!this._consumePendingAction('pendingRenovation')) break;
        }

        this._checkPending();
        return true;
    }

    _checkPending() {
        if (this.phase !== GAME_PHASES.PENDING) return;
        const transition = GamePendingResolutionPolicy.completionTransition(this, GAME_PHASES.BUILD);
        if (!transition.completed) return;
        this._applyIncomeCompletion(GameTurnPolicy.incomeCompletionPlan({
            coins: () => this.currentPlayer().coins,
            hasCityHall: () => this.currentPlayer().hasYakusho,
            pendingState: this,
            phases: GAME_PHASES,
        }));
    }

    // ITベンチャー：任意で1コイン消費して積立
    resolveIT(doSave) {
        let current;
        const plan = GameTurnPolicy.planItResolution({
            phase: this.phase,
            pendingPhase: GAME_PHASES.PENDING,
            pendingIt: this.pendingIT,
            doSave,
            coins: () => {
                current = this.currentPlayer();
                return current.coins;
            },
        });
        if (!plan.ok) return false;
        if (!current) current = this.currentPlayer();
        current.coins += plan.coinDelta;
        current.itVentureCoins += plan.ventureDelta;
        if (plan.outcome === GameTurnPolicy.itResolutionOutcomes.SAVED) {
            this.addLog(LOG_TYPES.SPECIAL, `💻 ITベンチャー積立 → 合計${current.itVentureCoins}コイン`, {
                loseAmount: Math.max(0, -plan.coinDelta),
            });
        } else if (plan.outcome === GameTurnPolicy.itResolutionOutcomes.INSUFFICIENT_COINS) {
            this.addLog(LOG_TYPES.ERROR, `❌ コインが足りません`);
        } else {
            this.addLog(LOG_TYPES.SPECIAL, `💻 ITベンチャー積立スキップ`);
        }
        this.pendingIT = false;
        this._doNextTurn();
        return true;
    }

    buildCard(card) {
        let current;
        const plan = GameBuildPolicy.planCardBuild({
            phase: this.phase,
            buildPhase: GAME_PHASES.BUILD,
            builtThisTurn: this.builtThisTurn,
            cardValid: !!card && !!card.name,
            coins: () => {
                current = this.currentPlayer();
                return current.coins;
            },
            cost: card && card.cost,
            isMajor: !!card && card.color === "purple",
            ownsMajor: () => {
                const cardId = card.id || CARD_ID_BY_NAME[card.name];
                return current.countCardIncludingDormantById(cardId) > 0;
            },
        });
        if (!plan.ok) {
            this.addLog(LOG_TYPES.ERROR, BUILD_REJECTION_MESSAGES[plan.reason]);
            return false;
        }
        const buildPlayer = /** @type {Player} */ (current);
        const transition = GameBuildPolicy.cardBuildTransition(
            card.cost,
            card.effect === CARD_EFFECTS.LOAN ? 5 : 0
        );
        buildPlayer.coins += transition.purchaseCoinDelta;
        buildPlayer.addCard(cloneCard(card));
        if (transition.loanCoinDelta > 0) {
            buildPlayer.coins += transition.loanCoinDelta;
            this.addLog(LOG_TYPES.BUILD, `💳 貸金業建設 → +5コイン（5か6が出たら-2コイン）`, {
                gainAmount: transition.loanCoinDelta,
            });
        }
        this.addLog(LOG_TYPES.BUILD, `🏗️ ${card.name}を建設！`, {
            loseAmount: Math.max(0, -transition.purchaseCoinDelta),
        });
        this.builtThisTurn = transition.builtThisTurn;
        return true;
    }

    buildLandmark(name) {
        let current;
        let cost;
        const plan = GameBuildPolicy.planLandmarkBuild({
            phase: this.phase,
            buildPhase: GAME_PHASES.BUILD,
            builtThisTurn: this.builtThisTurn,
            cost: () => {
                current = this.currentPlayer();
                cost = Player.landmarkCost(name);
                return cost;
            },
            knownLandmark: () => Player.isKnownLandmark(name),
            enabledLandmark: () => this.enabledLandmarks.has(name),
            coins: () => current.coins,
            landmarkBuilt: () => !!current.landmarks[name],
        });
        if (!plan.ok) {
            this.addLog(LOG_TYPES.ERROR, BUILD_REJECTION_MESSAGES[plan.reason]);
            return false;
        }
        const buildPlayer = /** @type {Player} */ (current);
        const buildCost = /** @type {number} */ (cost);
        const transition = GameBuildPolicy.landmarkBuildTransition(name, buildCost);
        buildPlayer.coins += transition.coinDelta;
        buildPlayer.landmarks[transition.landmarkName] = true;
        this.addLog(LOG_TYPES.BUILD, `🏆 ${name}を建設！`, {
            loseAmount: Math.max(0, -transition.coinDelta),
        });
        this.builtThisTurn = transition.builtThisTurn;
        return true;
    }

    nextTurn() {
        const admission = GameTurnPolicy.planNextTurnAdmission({
            phase: this.phase,
            buildPhase: GAME_PHASES.BUILD,
            hasWinner: () => !!this.checkWinner(),
        });
        if (!admission.ok) {
            this.addLog(LOG_TYPES.ERROR, NEXT_TURN_REJECTION_MESSAGES[admission.reason]);
            return false;
        }
        const current = this.currentPlayer();
        const airportPlan = GameTurnPolicy.planNextTurnAirport({
            builtThisTurn: this.builtThisTurn,
            hasAirport: !!current.landmarks[LANDMARK_NAMES.AIRPORT],
        });
        if (airportPlan.award) {
            current.coins += airportPlan.coinDelta;
            this.addLog(LOG_TYPES.GAIN, `✈️ 空港効果！建設なしで+10コイン`, {
                gainAmount: airportPlan.coinDelta,
            });
        }
        // ITベンチャー：任意で積立
        const hasActiveItStartup = GameTurnPolicy.hasActiveCardEffect(
            current.cards,
            CARD_EFFECTS.ITSTARTUP,
            card => current.isDormant(card)
        );
        const continuation = GameTurnPolicy.planNextTurnContinuation({ hasActiveItStartup });
        if (continuation.startPendingIt) {
            this.pendingIT = true;
            this.phase = GAME_PHASES.PENDING;
            this.addLog(LOG_TYPES.SPECIAL, `💻 ITベンチャー：1コイン積立しますか？（現在${current.itVentureCoins}コイン積立中）`);
            return true;
        }
        this._doNextTurn();
        return true;
    }

    _doNextTurn() {
        const plan = GameTurnPolicy.turnAdvancePlan({
            hadAmusementParkAtRoll: this.hadAmusementParkAtRoll,
            lastDice1: this.lastDice1,
            lastDice2: this.lastDice2,
            currentPlayerIndex: this.currentPlayerIndex,
            playerCount: this.players.length,
            rollPhase: GAME_PHASES.ROLL,
        });
        this.currentPlayerIndex = plan.playerIndex;
        this.turnCount += plan.turnCountDelta;
        /** @type {(typeof GAME_PHASES)[keyof typeof GAME_PHASES]} */
        this.phase = plan.phase;
        this.resetTurnState(plan.resetOptions);
        if (plan.kind === GameTurnPolicy.turnAdvanceKinds.REPEAT) {
            this.addLog(LOG_TYPES.SYSTEM, `🎡 遊園地効果！ゾロ目でもう一度ターン`);
            return;
        }
        this.addLog(LOG_TYPES.SYSTEM, `👤 ${this.currentPlayer().name}のターン`);
    }

    checkWinner() {
        const index = GameTurnPolicy.winnerIndex(this.players, this.enabledLandmarks);
        return index >= 0 ? this.players[index] : null;
    }

    addMarketRefillLog(cardNames) {
        if (!Array.isArray(cardNames)) return false;
        let summary = typeof MarketSupply !== 'undefined' &&
            typeof MarketSupply.summarizeCardNames === 'function'
            ? MarketSupply.summarizeCardNames(cardNames)
            : '';
        if (!summary) {
            const counts = new Map();
            for (const name of cardNames) {
                if (typeof name !== 'string' || name.trim() === '') continue;
                const normalizedName = name.trim();
                counts.set(normalizedName, (counts.get(normalizedName) || 0) + 1);
            }
            summary = Array.from(counts, ([name, count]) =>
                count > 1 ? `${name}×${count}` : name
            ).join('、');
        }
        if (!summary) return false;
        this.addLog(LOG_TYPES.SYSTEM, `🏪 市場補充：${summary}を公開`, { review: false });
        return true;
    }

    addMarketDeckStatusLog(status, deckCount) {
        if (status === 'empty') {
            this.addLog(LOG_TYPES.SYSTEM, '⚠️ 市場の山札がなくなりました', { review: false });
            return true;
        }
        if (status === 'low' && Number.isSafeInteger(deckCount) && deckCount >= 0) {
            this.addLog(LOG_TYPES.SYSTEM, `⚠️ 市場の山札は残り${deckCount}枚です`, { review: false });
            return true;
        }
        return false;
    }

    coinResolution(subject, transfers, activation, owner = this.currentPlayerIndex) {
        // The owned-card ordinal or remaining pending count is shared gameplay
        // state. Log lengths can differ because transport notices are local.
        return { owner, subject, activation, transfers };
    }

    collectionResolution(subject, plan, activation) {
        return this.coinResolution(subject, plan.transfers.flatMap((amount, from) =>
            from === this.currentPlayerIndex ? [] : [{ from, to: this.currentPlayerIndex, amount }]), activation);
    }

    addLog(type, msg, options = {}) {
        /** @type {{type: string, message: string, coinResolution?: ReturnType<typeof GameCoinTransaction.readResolution>, diceResolution?: {dice1: number, dice2: number, result: number, rerolled: boolean, turn: number, actor: number}}} */
        const entry = { type, message: msg };
        const resolution = options.diceResolution;
        if (type === LOG_TYPES.DICE && resolution &&
                Number.isSafeInteger(resolution.dice1) && resolution.dice1 >= 1 && resolution.dice1 <= 6 &&
                Number.isSafeInteger(resolution.dice2) && resolution.dice2 >= 0 && resolution.dice2 <= 6 &&
                resolution.result === resolution.dice1 + resolution.dice2 &&
                typeof resolution.rerolled === 'boolean' &&
                Number.isSafeInteger(resolution.turn) && resolution.turn >= 0 &&
                Number.isInteger(resolution.actor) && resolution.actor >= 0 && resolution.actor < this.players.length) {
            entry.diceResolution = {
                dice1: resolution.dice1, dice2: resolution.dice2, result: resolution.result,
                rerolled: resolution.rerolled, turn: resolution.turn, actor: resolution.actor,
            };
        }
        const coinResolution = GameCoinTransaction.readResolution(options.coinResolution, this.players.length);
        if (coinResolution) entry.coinResolution = coinResolution;
        this.log.push(entry);
        if (options.review === false) return;
        if (!this.reviewSummary || typeof this.reviewSummary !== 'object') {
            this.reviewSummary = {
                complete: false,
                totalsComplete: false,
                counts: {},
                totals: { gain: 0, lose: 0 },
            };
        }
        if (!this.reviewSummary.counts || typeof this.reviewSummary.counts !== 'object') {
            this.reviewSummary.counts = {};
        }
        const previous = this.reviewSummary.counts[type];
        this.reviewSummary.counts[type] = Number.isSafeInteger(previous) && previous >= 0
            ? Math.min(previous + 1, Number.MAX_SAFE_INTEGER) : 1;
        if (!this.reviewSummary.totals || typeof this.reviewSummary.totals !== 'object') {
            this.reviewSummary.totals = { gain: 0, lose: 0 };
        }
        for (const [key, optionName] of [['gain', 'gainAmount'], ['lose', 'loseAmount']]) {
            const amount = options[optionName];
            if (!Number.isSafeInteger(amount) || amount <= 0) continue;
            const current = Number.isSafeInteger(this.reviewSummary.totals[key])
                ? this.reviewSummary.totals[key] : 0;
            this.reviewSummary.totals[key] = Math.min(current + amount, Number.MAX_SAFE_INTEGER);
        }
    }
}
