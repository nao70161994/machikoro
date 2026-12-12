class RLCPU {
    constructor(modelData, options = {}) {
        if (!modelData || !modelData.layers) {
            throw new Error("RLCPU requires exported model data");
        }
        this.model = modelData;
        this.stateDim = modelData.stateDim;
        this.numActions = modelData.numActions;
        this.hiddenSize = modelData.hiddenSize;
        this.numCards = modelData.numCards;
        this.numTargetSlots = modelData.numTargetSlots || RLCPU._inferTargetSlots(modelData.layers);
        this.businessSkipGateVersion = modelData.businessSkipGateVersion || 0;
        this.schema = RLCPU.resolveModelSchema(modelData);
        this.hasExplicitActionSchema = typeof modelData.actionSchema === "string";
        this.allowLegacyVocabulary = options.allowLegacyVocabulary === true ||
            modelData.legacyVocabulary === true;
        this.requireFormatVersion = options.requireFormatVersion === true;
        validateRlCpuModel(this);
    }

    static _inferTargetSlots(layers) {
        if (!layers) return 0;
        return ["tvTargetHead", "businessTargetHead", "moverTargetHead"].reduce((max, name) => {
            const layer = layers[name];
            const output = layer && layer.shape
                ? Number(layer.shape.output)
                : (layer && Array.isArray(layer.bias) ? layer.bias.length : 0);
            return Number.isFinite(output) ? Math.max(max, output) : max;
        }, 0);
    }

    static get PHASE_ORDER() {
        return [
            GAME_PHASES.ROLL,
            GAME_PHASES.SELECT_DICE,
            GAME_PHASES.REROLL_CONFIRM,
            GAME_PHASES.HARBOR_CHOICE,
            GAME_PHASES.PENDING,
            GAME_PHASES.BUILD,
        ];
    }

    static get LANDMARK_ORDER() {
        return [
            LANDMARK_NAMES.STATION,
            LANDMARK_NAMES.SHOPPING_MALL,
            LANDMARK_NAMES.AMUSEMENT_PARK,
            LANDMARK_NAMES.RADIO_TOWER,
            LANDMARK_NAMES.HARBOR,
            LANDMARK_NAMES.AIRPORT,
        ];
    }

    static get CARD_NAMES() {
        return CARDS.map(card => card.name);
    }

    static vocabularyFingerprint(cardNames = RLCPU.CARD_NAMES,
            landmarkNames = RLCPU.LANDMARK_ORDER) {
        return `v1:${Array.from(cardNames).join("\u001f")}\u001e${Array.from(landmarkNames).join("\u001f")}`;
    }

    static get ACTIONS() {
        return Object.freeze({
            ROLL1: 0,
            ROLL2: 1,
            KEEP: 2,
            REROLL: 3,
            HARBOR_YES: 4,
            HARBOR_NO: 5,
            IT_SAVE: 6,
            IT_SKIP: 7,
            TV_TARGET: 8,
            BC_BASE: 9,
            BC_SIZE: CARDS.length * CARDS.length,
            CLEAN_BASE: 9 + CARDS.length * CARDS.length,
            MOVER_BASE: 9 + CARDS.length * CARDS.length + CARDS.length,
            RENO_BASE: 9 + CARDS.length * CARDS.length + CARDS.length + CARDS.length,
            BUY_CARD_BASE: 9 + CARDS.length * CARDS.length + CARDS.length + CARDS.length + RLCPU.LANDMARK_ORDER.length,
            BUY_LM_BASE: 9 + CARDS.length * CARDS.length + CARDS.length + CARDS.length + RLCPU.LANDMARK_ORDER.length + CARDS.length,
            PASS: 9 + CARDS.length * CARDS.length + CARDS.length + CARDS.length + RLCPU.LANDMARK_ORDER.length + CARDS.length + RLCPU.LANDMARK_ORDER.length,
        });
    }

    static get NUM_ACTIONS() {
        return RLCPU.ACTIONS.PASS + 1;
    }

    static get STATE_SCHEMAS() {
        return Object.freeze({
            TWO_PLAYER_V1: "state-2p-v1",
            MULTIPLAYER_V1: "state-mp-v1",
            CUSTOM: "state-custom",
        });
    }

    static get ACTION_SCHEMAS() {
        return Object.freeze({
            LEGACY_FLAT_V1: "action-flat-v1",
            FACTORED_BUSINESS_TARGET_V2_DRAFT: "action-factored-business-target-v2-draft",
        });
    }

    static stateSchemaForDim(stateDim) {
        if (stateDim === 145) return RLCPU.STATE_SCHEMAS.TWO_PLAYER_V1;
        if (stateDim === 353) return RLCPU.STATE_SCHEMAS.MULTIPLAYER_V1;
        return RLCPU.STATE_SCHEMAS.CUSTOM;
    }

    static resolveModelSchema(modelData = {}) {
        return Object.freeze({
            state: modelData.stateSchema || RLCPU.stateSchemaForDim(modelData.stateDim),
            action: modelData.actionSchema || RLCPU.ACTION_SCHEMAS.LEGACY_FLAT_V1,
        });
    }

    static fromGlobal(modelData = globalThis.RL_MODEL_DATA) {
        return new RLCPU(modelData, {
            allowLegacyVocabulary: modelData && modelData.formatVersion === 1,
        });
    }

    static validateModelData(modelData, options = {}) {
        new RLCPU(modelData, options);
        return modelData;
    }

    _matVec(layer, input) {
        const out = layer.bias.slice();
        for (let i = 0; i < input.length; i++) {
            const value = input[i];
            const weights = layer.weights[i];
            for (let j = 0; j < out.length; j++) {
                out[j] += value * weights[j];
            }
        }
        return out;
    }

    _matVecColumn(layer, input, column) {
        let sum = layer.bias[column];
        for (let i = 0; i < input.length; i++) {
            sum += input[i] * layer.weights[i][column];
        }
        return sum;
    }

    _relu(values) {
        return values.map(value => value > 0 ? value : 0);
    }

    _softmax(values) {
        let max = -Infinity;
        for (const value of values) {
            if (value > max) max = value;
        }
        const exps = values.map(value => Math.exp(value - max));
        const total = exps.reduce((sum, value) => sum + value, 0) || 1;
        return exps.map(value => value / total);
    }

    _tanh(value) {
        if (typeof Math.tanh === "function") return Math.tanh(value);
        const e2x = Math.exp(value * 2);
        return (e2x - 1) / (e2x + 1);
    }

    _sharedForward(state) {
        if (!Array.isArray(state) || state.length !== this.stateDim) {
            throw new Error(`RLCPU expected state length ${this.stateDim}`);
        }
        let hidden = state.slice();
        for (const layer of this.model.layers.shared) {
            hidden = this._relu(this._matVec(layer, hidden));
        }
        return hidden;
    }

    forward(state) {
        const hidden = this._sharedForward(state);
        const policyLogits = this._matVec(this.model.layers.policyHead, hidden);
        const valueRaw = this._matVec(this.model.layers.valueHead, hidden);
        return {
            policy: this._softmax(policyLogits),
            value: this._tanh(valueRaw[0]),
        };
    }

    forwardBusiness(state) {
        const hidden = this._sharedForward(state);
        const giveLogits = this._matVec(this.model.layers.businessGiveHead, hidden);
        const takeLogits = this._matVec(this.model.layers.businessTakeHead, hidden);
        const valueRaw = this._matVec(this.model.layers.valueHead, hidden);
        return {
            give: this._softmax(giveLogits),
            take: this._softmax(takeLogits),
            value: this._tanh(valueRaw[0]),
        };
    }

    forwardTarget(state, kind) {
        const layer = this._targetLayerForKind(kind);
        if (!layer) {
            throw new Error(`RLCPU target head unavailable: ${kind}`);
        }
        const hidden = this._sharedForward(state);
        const targetLogits = this._matVec(layer, hidden);
        const valueRaw = this._matVec(this.model.layers.valueHead, hidden);
        return {
            target: this._softmax(targetLogits),
            value: this._tanh(valueRaw[0]),
        };
    }

    maskPolicy(policy, mask) {
        if (!Array.isArray(policy) || !Array.isArray(mask) || policy.length !== mask.length) {
            throw new Error("RLCPU maskPolicy requires same-length arrays");
        }
        const masked = new Array(policy.length);
        let total = 0;
        for (let i = 0; i < policy.length; i++) {
            masked[i] = mask[i] > 0 ? policy[i] : 0;
            total += masked[i];
        }
        if (total <= 0) return masked.fill(0);
        for (let i = 0; i < masked.length; i++) {
            masked[i] /= total;
        }
        return masked;
    }

    _argmaxMaskedLogits(logits, mask) {
        let bestAction = -1;
        let bestScore = -Infinity;
        for (let i = 0; i < logits.length; i++) {
            if (!(mask[i] > 0)) continue;
            if (bestAction < 0 || logits[i] > bestScore) {
                bestAction = i;
                bestScore = logits[i];
            }
        }
        return bestAction;
    }

    _targetLayerForKind(kind) {
        if (kind === 'tv') return this.model.layers.tvTargetHead || null;
        if (kind === 'business') return this.model.layers.businessTargetHead || null;
        if (kind === 'mover') return this.model.layers.moverTargetHead || null;
        return null;
    }

    _validatedDecision(action, confidence, value, mask) {
        if (!Number.isSafeInteger(action) || action < 0 || action >= this.numActions || !(mask[action] > 0)) {
            throw new Error("RLCPU produced an illegal action");
        }
        if (!Number.isFinite(confidence) || !Number.isFinite(value)) {
            throw new Error("RLCPU produced a non-finite decision");
        }
        return { action, confidence, value };
    }

    chooseAction(state, mask) {
        const hidden = this._sharedForward(state);
        const valueRaw = this._matVec(this.model.layers.valueHead, hidden);
        const value = this._tanh(valueRaw[0]);
        const legalLogits = [];
        let maxLogit = -Infinity;
        const policyHead = this.model.layers.policyHead;
        for (let action = 0; action < mask.length; action++) {
            if (!(mask[action] > 0)) continue;
            const logit = this._matVecColumn(policyHead, hidden, action);
            legalLogits.push({ action, logit });
            if (logit > maxLogit) maxLogit = logit;
        }
        let bestAction = -1;
        let bestLogit = -Infinity;
        let total = 0;
        for (const entry of legalLogits) {
            total += Math.exp(entry.logit - maxLogit);
            if (bestAction < 0 || entry.logit > bestLogit) {
                bestAction = entry.action;
                bestLogit = entry.logit;
            }
        }
        const confidence = bestAction >= 0 && total > 0
            ? Math.exp(bestLogit - maxLogit) / total
            : 0;
        return this._validatedDecision(bestAction, confidence, value, mask);
    }

    chooseBusinessAction(state, mask) {
        const actionConstants = RLCPU.ACTIONS;
        const hidden = this._sharedForward(state);
        const giveLogits = this._matVec(this.model.layers.businessGiveHead, hidden);
        const takeLogits = this._matVec(this.model.layers.businessTakeHead, hidden);
        const give = this._softmax(giveLogits);
        const take = this._softmax(takeLogits);
        const valueRaw = this._matVec(this.model.layers.valueHead, hidden);
        const value = this._tanh(valueRaw[0]);
        const jointMask = mask.slice(actionConstants.BC_BASE, actionConstants.BC_BASE + actionConstants.BC_SIZE);
        const giveMask = new Array(this.numCards).fill(0);
        const takeMask = new Array(this.numCards).fill(0);
        for (let giveIndex = 0; giveIndex < this.numCards; giveIndex++) {
            for (let takeIndex = 0; takeIndex < this.numCards; takeIndex++) {
                const jointIndex = giveIndex * this.numCards + takeIndex;
                if (jointMask[jointIndex] > 0) {
                    giveMask[giveIndex] = 1;
                    takeMask[takeIndex] = 1;
                }
            }
        }
        const maskedGive = this.maskPolicy(give, giveMask);
        const maskedTake = this.maskPolicy(take, takeMask);
        const giveTotal = maskedGive.reduce((sum, score) => sum + score, 0);
        const takeTotal = maskedTake.reduce((sum, score) => sum + score, 0);
        if (giveTotal <= 0 || takeTotal <= 0) {
            const fallbackLogits = new Array(this.numActions).fill(-Infinity);
            for (let action = actionConstants.BC_BASE;
                    action < actionConstants.BC_BASE + actionConstants.BC_SIZE; action++) {
                if (!mask[action]) continue;
                const combo = action - actionConstants.BC_BASE;
                fallbackLogits[action] = giveLogits[Math.floor(combo / this.numCards)] +
                    takeLogits[combo % this.numCards];
            }
            const fallbackAction = this._argmaxMaskedLogits(fallbackLogits, mask);
            return this._validatedDecision(fallbackAction, fallbackAction >= 0 ? 1 : 0, value, mask);
        }
        let bestAction = -1;
        let bestScore = -1;
        for (let giveIndex = 0; giveIndex < this.numCards; giveIndex++) {
            for (let takeIndex = 0; takeIndex < this.numCards; takeIndex++) {
                const action = actionConstants.BC_BASE + giveIndex * this.numCards + takeIndex;
                if (!mask[action]) continue;
                const score = maskedGive[giveIndex] * maskedTake[takeIndex];
                if (score > bestScore) {
                    bestScore = score;
                    bestAction = action;
                }
            }
        }
        if (this.businessSkipGateVersion > 0 && mask[actionConstants.PASS] > 0) {
            const policyHead = this.model.layers.policyHead;
            const gate = this._softmax([
                this._matVecColumn(policyHead, hidden, actionConstants.PASS),
                this._matVecColumn(policyHead, hidden, bestAction),
            ]);
            if (gate[0] >= gate[1]) {
                return this._validatedDecision(actionConstants.PASS, gate[0], value, mask);
            }
            bestScore = gate[1];
        }
        return this._validatedDecision(bestAction, bestScore, value, mask);
    }

    _currentAndOpponent(game) {
        if (!game || !game.players || game.players.length < 2) {
            throw new Error("RLCPU requires at least 2 players");
        }
        const current = game.currentPlayer();
        const opponentIndex = this._selectOpponentIndex(game);
        const opponent = game.players[opponentIndex];
        return { current, opponent, opponentIndex };
    }

    _targetSlotsForGame(game) {
        const slots = [];
        for (let index = 0; index < game.players.length; index++) {
            if (index === game.currentPlayerIndex) continue;
            slots.push({
                playerIndex: index,
                player: game.players[index],
                score: this._playerThreatScore(game.players[index]),
            });
        }
        slots.sort((a, b) => b.score - a.score);
        return slots;
    }

    _targetMask(game, kind) {
        const slots = this._targetSlotsForGame(game);
        const mask = new Array(this.numTargetSlots).fill(0);
        for (let slotIndex = 0; slotIndex < Math.min(slots.length, this.numTargetSlots); slotIndex++) {
            const player = slots[slotIndex].player;
            if (kind === 'tv') {
                if ((player.coins || 0) > 0) mask[slotIndex] = 1;
                continue;
            }
            if (kind === 'business') {
                if (player.getMinorCards().length > 0) mask[slotIndex] = 1;
                continue;
            }
            if (kind === 'mover') {
                mask[slotIndex] = 1;
            }
        }
        return { mask, slots };
    }

    _businessActionMaskForTarget(game, targetIndex) {
        return this._businessActionMaskForTargets(game, [targetIndex]);
    }

    _businessActionMaskForTargets(game, targetIndices) {
        const mask = new Array(RLCPU.NUM_ACTIONS).fill(0);
        const current = game.currentPlayer();
        if (!current || !Array.isArray(targetIndices) || targetIndices.length === 0) {
            mask[RLCPU.ACTIONS.PASS] = 1;
            return mask;
        }
        const myCounts = this._cardCounts(current, false);
        const theirCounts = Object.fromEntries(CARDS.map(card => [card.name, 0]));
        for (const targetIndex of targetIndices) {
            const target = game.players[targetIndex];
            if (!target || target === current) continue;
            const counts = this._cardCounts(target, false);
            for (const [name, count] of Object.entries(counts)) {
                theirCounts[name] = (theirCounts[name] || 0) + count;
            }
        }
        for (let giveIndex = 0; giveIndex < CARDS.length; giveIndex++) {
            const giveCard = CARDS[giveIndex];
            if ((myCounts[giveCard.name] || 0) <= 0 || giveCard.color === "purple") continue;
            for (let takeIndex = 0; takeIndex < CARDS.length; takeIndex++) {
                const takeCard = CARDS[takeIndex];
                if ((theirCounts[takeCard.name] || 0) <= 0 || takeCard.color === "purple") continue;
                mask[RLCPU.ACTIONS.BC_BASE + giveIndex * CARDS.length + takeIndex] = 1;
            }
        }
        mask[RLCPU.ACTIONS.PASS] = 1;
        return mask;
    }

    _selectBusinessTargetForTake(game, takeCardName) {
        let bestIndex = -1;
        let bestScore = -Infinity;
        for (let index = 0; index < game.players.length; index++) {
            if (index === game.currentPlayerIndex) continue;
            const player = game.players[index];
            const hasCard = player.getMinorCards().some(card => card.name === takeCardName);
            if (!hasCard) continue;
            const score = this._playerThreatScore(player);
            if (bestIndex < 0 || score > bestScore) {
                bestIndex = index;
                bestScore = score;
            }
        }
        return bestIndex;
    }

    _cardIndexByName(player, cardName, options = {}) {
        if (!player || !cardName) return -1;
        const matches = player.cards
            .map((card, index) => ({ card, index, dormant: player.isDormant(card) }))
            .filter(entry => entry.card.name === cardName && entry.card.category !== CARD_CATEGORIES.MAJOR);
        if (matches.length === 0) return -1;
        if (options.preferDormant) {
            const dormant = matches.find(entry => entry.dormant);
            if (dormant) return dormant.index;
        }
        if (options.preferActive) {
            const active = matches.find(entry => !entry.dormant);
            if (active) return active.index;
        }
        return matches[0].index;
    }

    _selectLegalTargetIndex(game, kind) {
        let bestIndex = -1;
        let bestScore = -Infinity;
        const current = game.currentPlayer();
        const currentHasMinor = current.getMinorCards().length > 0;
        for (let index = 0; index < game.players.length; index++) {
            if (index === game.currentPlayerIndex) continue;
            const player = game.players[index];
            let legal = false;
            if (kind === 'tv') {
                legal = (player.coins || 0) > 0;
            } else if (kind === 'business') {
                legal = currentHasMinor && player.getMinorCards().length > 0;
            } else if (kind === 'mover') {
                legal = true;
            }
            if (!legal) continue;
            const score = this._playerThreatScore(player);
            if (bestIndex < 0 || score > bestScore) {
                bestIndex = index;
                bestScore = score;
            }
        }
        return bestIndex >= 0 ? bestIndex : this._selectOpponentIndex(game);
    }

    _selectTargetIndex(game, kind) {
        const layer = this._targetLayerForKind(kind);
        if (!layer || this.numTargetSlots <= 0) {
            return this._selectLegalTargetIndex(game, kind);
        }
        const { mask, slots } = this._targetMask(game, kind);
        if (!mask.some(Boolean)) {
            return this._selectLegalTargetIndex(game, kind);
        }
        const state = this.encodeGameState(game);
        const hidden = this._sharedForward(state);
        const logits = this._matVec(layer, hidden);
        const probs = this.maskPolicy(this._softmax(logits), mask);
        let bestSlot = -1;
        let bestScore = -1;
        for (let slotIndex = 0; slotIndex < probs.length; slotIndex++) {
            if (probs[slotIndex] > bestScore) {
                bestScore = probs[slotIndex];
                bestSlot = slotIndex;
            }
        }
        if (bestSlot < 0 || !slots[bestSlot]) {
            return this._selectLegalTargetIndex(game, kind);
        }
        return slots[bestSlot].playerIndex;
    }

    _selectMoverTargetIndex(game, cardName) {
        if (this._targetLayerForKind('mover') && this.numTargetSlots > 0) {
            return this._selectTargetIndex(game, 'mover');
        }
        const card = CARDS.find(candidate => candidate.name === cardName);
        if (!card) return this._selectOpponentIndex(game);
        let bestIndex = -1;
        let bestScore = -Infinity;
        for (let index = 0; index < game.players.length; index++) {
            if (index === game.currentPlayerIndex) continue;
            const player = game.players[index];
            const receivedValue = this._moverReceivedCardValue(card, player);
            const threat = this._playerThreatScore(player);
            const threatTerm = receivedValue < 0 ? threat * 0.02 : -threat * 0.02;
            const score = -receivedValue + threatTerm;
            if (bestIndex < 0 || score > bestScore) {
                bestIndex = index;
                bestScore = score;
            }
        }
        return bestIndex >= 0 ? bestIndex : this._selectOpponentIndex(game);
    }

    _moverReceivedCardValue(card, player) {
        if (!card || !player) return 0;
        const owned = player.countCard(card.name);
        if (card.effect === CARD_EFFECTS.LOAN) return -2.5 * (owned + 1);
        if (card.effect === CARD_EFFECTS.RENOVATION) return 6 - (owned + 1) * 5;
        if (card.effect === CARD_EFFECTS.PARK) return 0;
        return (card.cost || 0) * 0.5 + (card.income || 0) + owned * 0.25;
    }

    _selectOpponentIndex(game) {
        let bestIndex = -1;
        let bestScore = -Infinity;
        for (let index = 0; index < game.players.length; index++) {
            if (index === game.currentPlayerIndex) continue;
            const score = this._playerThreatScore(game.players[index]);
            if (bestIndex < 0 || score > bestScore) {
                bestIndex = index;
                bestScore = score;
            }
        }
        return bestIndex >= 0 ? bestIndex : 0;
    }

    _playerThreatScore(player) {
        let score = player.coins || 0;
        for (const name of RLCPU.LANDMARK_ORDER) {
            if (player.landmarks[name]) score += Player.landmarkCost(name) * 2;
        }
        for (const card of player.cards) {
            if (!player.isDormant(card)) score += card.cost || 0;
        }
        return score;
    }

    _cardCounts(player, activeOnly = true) {
        const counts = Object.fromEntries(CARDS.map(card => [card.name, 0]));
        for (const card of player.cards) {
            if (activeOnly && player.isDormant(card)) continue;
            counts[card.name] = (counts[card.name] || 0) + 1;
        }
        return counts;
    }

    _appendPlayerFeatures(vector, player) {
        vector.push(Math.min(player.coins / 50, 1));
        for (const name of RLCPU.LANDMARK_ORDER) vector.push(player.landmarks[name] ? 1 : 0);
        const active = this._cardCounts(player, true);
        const dormant = this._dormantCounts(player);
        for (const card of CARDS) vector.push(Math.min((active[card.name] || 0) / 5, 1));
        for (const card of CARDS) vector.push(Math.min((dormant[card.name] || 0) / 5, 1));
        vector.push(Math.min((player.itVentureCoins || 0) / 10, 1));
    }

    _sortedOpponents(game) {
        return game.players
            .map((player, index) => ({ player, index, score: this._playerThreatScore(player) }))
            .filter(entry => entry.index !== game.currentPlayerIndex)
            .sort((a, b) => b.score - a.score);
    }

    encodeGameStateV2(game) {
        const current = game.currentPlayer();
        const vector = [];
        this._appendPlayerFeatures(vector, current);
        const opponents = this._sortedOpponents(game);
        const playerFeatureDim = 1 + RLCPU.LANDMARK_ORDER.length + CARDS.length + CARDS.length + 1;
        for (let slot = 0; slot < 3; slot++) {
            if (slot < opponents.length) {
                this._appendPlayerFeatures(vector, opponents[slot].player);
            } else {
                for (let i = 0; i < playerFeatureDim; i++) vector.push(0);
            }
        }
        for (const phase of RLCPU.PHASE_ORDER) vector.push(game.phase === phase ? 1 : 0);
        vector.push((game.lastDiceResult || 0) / 14);
        vector.push((game.lastDice1 || 0) / 6);
        vector.push((game.lastDice2 || 0) / 6);
        vector.push(Number(game.pendingTV || 0));
        vector.push(Number(game.pendingBusiness || 0));
        vector.push(Number(game.pendingCleaning || 0));
        vector.push(Number(game.pendingMover || 0));
        vector.push(Number(game.pendingRenovation || 0));
        vector.push(game.pendingIT ? 1 : 0);
        vector.push(Math.min((game.turnCount || 0) / 200, 1));
        vector.push(Math.max(0, Math.min(((game.players.length || 2) - 2) / 2, 1)));
        if (vector.length !== this.stateDim) {
            throw new Error(`RLCPU encode length mismatch: expected ${this.stateDim}, got ${vector.length}`);
        }
        return vector;
    }

    _dormantCounts(player) {
        const counts = Object.fromEntries(CARDS.map(card => [card.name, 0]));
        for (const card of player.dormantCards) {
            counts[card.name] = (counts[card.name] || 0) + 1;
        }
        return counts;
    }

    encodeGameState(game) {
        if (this.stateDim !== 145) {
            return this.encodeGameStateV2(game);
        }
        const { current, opponent } = this._currentAndOpponent(game);
        const vector = [];
        vector.push(Math.min(current.coins / 50, 1));
        vector.push(Math.min(opponent.coins / 50, 1));
        for (const name of RLCPU.LANDMARK_ORDER) vector.push(current.landmarks[name] ? 1 : 0);
        for (const name of RLCPU.LANDMARK_ORDER) vector.push(opponent.landmarks[name] ? 1 : 0);
        const currentActive = this._cardCounts(current, true);
        const opponentActive = this._cardCounts(opponent, true);
        const currentDormant = this._dormantCounts(current);
        for (const card of CARDS) vector.push(Math.min((currentActive[card.name] || 0) / 5, 1));
        for (const card of CARDS) vector.push(Math.min((opponentActive[card.name] || 0) / 5, 1));
        for (const card of CARDS) vector.push(Math.min((currentDormant[card.name] || 0) / 5, 1));
        for (const phase of RLCPU.PHASE_ORDER) vector.push(game.phase === phase ? 1 : 0);
        vector.push((game.lastDiceResult || 0) / 14);
        vector.push((game.lastDice1 || 0) / 6);
        vector.push((game.lastDice2 || 0) / 6);
        vector.push(Number(game.pendingTV || 0));
        vector.push(Number(game.pendingBusiness || 0));
        vector.push(Number(game.pendingCleaning || 0));
        vector.push(Number(game.pendingMover || 0));
        vector.push(Number(game.pendingRenovation || 0));
        vector.push(game.pendingIT ? 1 : 0);
        vector.push(Math.min((current.itVentureCoins || 0) / 10, 1));
        vector.push(Math.min((game.turnCount || 0) / 200, 1));
        if (vector.length !== this.stateDim) {
            throw new Error(`RLCPU encode length mismatch: expected ${this.stateDim}, got ${vector.length}`);
        }
        return vector;
    }

    actionMask(game, shopStock = null) {
        const { current, opponent } = this._currentAndOpponent(game);
        const actionConstants = RLCPU.ACTIONS;
        const mask = new Array(RLCPU.NUM_ACTIONS).fill(0);

        if (game.phase === GAME_PHASES.ROLL) {
            mask[actionConstants.ROLL1] = 1;
            return mask;
        }

        if (game.phase === GAME_PHASES.SELECT_DICE) {
            mask[actionConstants.ROLL1] = 1;
            if (current.landmarks[LANDMARK_NAMES.STATION]) mask[actionConstants.ROLL2] = 1;
            return mask;
        }

        if (game.phase === GAME_PHASES.REROLL_CONFIRM) {
            mask[actionConstants.KEEP] = 1;
            mask[actionConstants.REROLL] = 1;
            return mask;
        }

        if (game.phase === GAME_PHASES.HARBOR_CHOICE) {
            mask[actionConstants.HARBOR_YES] = 1;
            mask[actionConstants.HARBOR_NO] = 1;
            return mask;
        }

        if (game.phase === GAME_PHASES.PENDING) {
            const nextPending = typeof GameManager !== 'undefined' && GameManager.nextPendingActionFor
                ? GameManager.nextPendingActionFor(game)
                : null;
            const shouldMaskPendingField = field => !nextPending || nextPending.field === field;
            if (shouldMaskPendingField('pendingTV') && game.pendingTV > 0) {
                mask[actionConstants.TV_TARGET] = 1;
                return mask;
            }
            if (shouldMaskPendingField('pendingBusiness') && game.pendingBusiness > 0) {
                const myCounts = this._cardCounts(current, false);
                const opponentIndices = game.players
                    .map((_, index) => index)
                    .filter(index => index !== game.currentPlayerIndex);
                const businessMask = this._businessActionMaskForTargets(game, opponentIndices);
                for (let giveIndex = 0; giveIndex < CARDS.length; giveIndex++) {
                    const giveCard = CARDS[giveIndex];
                    if ((myCounts[giveCard.name] || 0) <= 0 || giveCard.color === "purple") continue;
                    for (let takeIndex = 0; takeIndex < CARDS.length; takeIndex++) {
                        const action = actionConstants.BC_BASE + giveIndex * CARDS.length + takeIndex;
                        if (businessMask[action]) mask[action] = 1;
                    }
                }
                mask[actionConstants.PASS] = businessMask[actionConstants.PASS] ? 1 : 0;
                return mask;
            }
            if (shouldMaskPendingField('pendingCleaning') && game.pendingCleaning > 0) {
                for (let cardIndex = 0; cardIndex < CARDS.length; cardIndex++) {
                    const card = CARDS[cardIndex];
                    if (card.category === CARD_CATEGORIES.MAJOR) continue;
                    const cardName = card.name;
                    const anyActive = game.players.some(player => player.cards.some(card => card.name === cardName && !player.isDormant(card)));
                    if (anyActive) mask[actionConstants.CLEAN_BASE + cardIndex] = 1;
                }
                if (!mask.some(Boolean)) mask[actionConstants.PASS] = 1;
                return mask;
            }
            if (shouldMaskPendingField('pendingMover') && game.pendingMover > 0) {
                const myCounts = this._cardCounts(current, false);
                for (let cardIndex = 0; cardIndex < CARDS.length; cardIndex++) {
                    const card = CARDS[cardIndex];
                    if ((myCounts[card.name] || 0) <= 0 || card.color === "purple") continue;
                    mask[actionConstants.MOVER_BASE + cardIndex] = 1;
                }
                if (!mask.some(Boolean)) mask[actionConstants.PASS] = 1;
                return mask;
            }
            if (shouldMaskPendingField('pendingRenovation') && game.pendingRenovation > 0) {
                for (let landmarkIndex = 0; landmarkIndex < RLCPU.LANDMARK_ORDER.length; landmarkIndex++) {
                    const name = RLCPU.LANDMARK_ORDER[landmarkIndex];
                    if (current.landmarks[name]) mask[actionConstants.RENO_BASE + landmarkIndex] = 1;
                }
                if (!mask.some(Boolean)) mask[actionConstants.PASS] = 1;
                return mask;
            }
            if (shouldMaskPendingField('pendingIT') && game.pendingIT) {
                if (current.coins >= 1) mask[actionConstants.IT_SAVE] = 1;
                mask[actionConstants.IT_SKIP] = 1;
                return mask;
            }
            mask[actionConstants.PASS] = 1;
            return mask;
        }

        if (game.phase === GAME_PHASES.BUILD) {
            mask[actionConstants.PASS] = 1;
            if (game.builtThisTurn) return mask;
            for (let cardIndex = 0; cardIndex < CARDS.length; cardIndex++) {
                const card = CARDS[cardIndex];
                const stock = shopStock && Number.isFinite(shopStock[card.name]) ? shopStock[card.name] : 6;
                if (stock <= 0 || current.coins < card.cost) continue;
                if (card.color === "purple" && current.countCardIncludingDormant(card.name) > 0) continue;
                mask[actionConstants.BUY_CARD_BASE + cardIndex] = 1;
            }
            for (let landmarkIndex = 0; landmarkIndex < RLCPU.LANDMARK_ORDER.length; landmarkIndex++) {
                const name = RLCPU.LANDMARK_ORDER[landmarkIndex];
                if (!game.enabledLandmarks.has(name) || current.landmarks[name]) continue;
                if (current.coins >= Player.landmarkCost(name)) {
                    mask[actionConstants.BUY_LM_BASE + landmarkIndex] = 1;
                }
            }
            return mask;
        }

        return mask;
    }

    _chooseForGame(game, shopStock = null) {
        const state = this.encodeGameState(game);
        const mask = this.actionMask(game, shopStock);
        const businessAvailable = mask.slice(RLCPU.ACTIONS.BC_BASE, RLCPU.ACTIONS.BC_BASE + RLCPU.ACTIONS.BC_SIZE).some(Boolean);
        return businessAvailable ? this.chooseBusinessAction(state, mask) : this.chooseAction(state, mask);
    }

    chooseDiceCount(game) {
        return this._chooseForGame(game).action === RLCPU.ACTIONS.ROLL2;
    }

    chooseReroll(game) {
        return this._chooseForGame(game).action === RLCPU.ACTIONS.REROLL;
    }

    chooseHarbor(game) {
        return this._chooseForGame(game).action === RLCPU.ACTIONS.HARBOR_YES;
    }

    chooseTVTarget(game) {
        return this._selectTargetIndex(game, 'tv');
    }

    chooseBusinessMove(game) {
        let targetIndex = this._currentAndOpponent(game).opponentIndex;
        let action;
        if (this._targetLayerForKind('business') && this.numTargetSlots > 0) {
            targetIndex = this._selectTargetIndex(game, 'business');
            let targetMask = this._businessActionMaskForTarget(game, targetIndex);
            let targetAvailable = targetMask.slice(RLCPU.ACTIONS.BC_BASE, RLCPU.ACTIONS.BC_BASE + RLCPU.ACTIONS.BC_SIZE).some(Boolean);
            if (!targetAvailable) {
                const opponentIndices = game.players
                    .map((_, index) => index)
                    .filter(index => index !== game.currentPlayerIndex);
                targetMask = this._businessActionMaskForTargets(game, opponentIndices);
            }
            action = this.chooseBusinessAction(this.encodeGameState(game), targetMask).action;
        } else {
            const preferredMask = this._businessActionMaskForTarget(game, targetIndex);
            const preferredAvailable = preferredMask.slice(RLCPU.ACTIONS.BC_BASE, RLCPU.ACTIONS.BC_BASE + RLCPU.ACTIONS.BC_SIZE).some(Boolean);
            action = preferredAvailable
                ? this.chooseBusinessAction(this.encodeGameState(game), preferredMask).action
                : this._chooseForGame(game).action;
        }
        if (action === RLCPU.ACTIONS.PASS) return Object.freeze({ skip: true });
        if (action < RLCPU.ACTIONS.BC_BASE || action >= RLCPU.ACTIONS.BC_BASE + RLCPU.ACTIONS.BC_SIZE) return null;
        const combo = action - RLCPU.ACTIONS.BC_BASE;
        const giveIndex = Math.floor(combo / CARDS.length);
        const takeIndex = combo % CARDS.length;
        if (!this._targetLayerForKind('business') ||
            !game.players[targetIndex]?.getMinorCards().some(card => card.name === CARDS[takeIndex].name)) {
            const fallbackTarget = this._selectBusinessTargetForTake(game, CARDS[takeIndex].name);
            if (fallbackTarget < 0) return null;
            targetIndex = fallbackTarget;
        }
        const current = game.currentPlayer();
        const target = game.players[targetIndex];
        const myCardIndex = this._cardIndexByName(current, CARDS[giveIndex].name, { preferDormant: true });
        const theirCardIndex = this._cardIndexByName(target, CARDS[takeIndex].name, { preferActive: true });
        if (myCardIndex < 0 || theirCardIndex < 0) return null;
        return {
            myCard: myCardIndex,
            targetIndex,
            theirCard: theirCardIndex,
        };
    }

    chooseCleaningTarget(game) {
        const { action } = this._chooseForGame(game);
        if (action < RLCPU.ACTIONS.CLEAN_BASE || action >= RLCPU.ACTIONS.CLEAN_BASE + CARDS.length) return null;
        const cardName = CARDS[action - RLCPU.ACTIONS.CLEAN_BASE].name;
        const fallback = this._bestCleaningTargetName(game);
        if (!fallback) return cardName;
        const chosenScore = this._cleaningTargetScore(game, cardName);
        if (fallback.score > chosenScore + 1.5) return fallback.name;
        return cardName;
    }

    _bestCleaningTargetName(game) {
        let best = null;
        const names = new Set();
        for (const player of game.players) {
            for (const card of player.getMinorCards()) {
                if (!player.isDormant(card)) names.add(card.name);
            }
        }
        for (const name of names) {
            const score = this._cleaningTargetScore(game, name);
            if (!best || score > best.score) best = { name, score };
        }
        return best;
    }

    _cleaningTargetScore(game, cardName) {
        const current = game.currentPlayer();
        let ownCount = 0;
        let opponentCount = 0;
        let ownValue = 0;
        let opponentValue = 0;
        for (const player of game.players) {
            for (const card of player.getMinorCards()) {
                if (card.name !== cardName || player.isDormant(card)) continue;
                const value = (card.cost || 0) * 0.5 + (card.income || 0);
                if (player === current) {
                    ownCount++;
                    ownValue += value;
                } else {
                    opponentCount++;
                    opponentValue += value;
                }
            }
        }
        return opponentCount * 2 + opponentValue * 0.15 - ownCount * 2.4 - ownValue * 0.3;
    }

    chooseMoverMove(game) {
        const { action } = this._chooseForGame(game);
        if (action < RLCPU.ACTIONS.MOVER_BASE || action >= RLCPU.ACTIONS.MOVER_BASE + CARDS.length) return null;
        const cardName = CARDS[action - RLCPU.ACTIONS.MOVER_BASE].name;
        const cardIndex = this._cardIndexByName(game.currentPlayer(), cardName, { preferDormant: true });
        if (cardIndex < 0) return null;
        return {
            cardIndex,
            targetIndex: this._selectMoverTargetIndex(game, cardName),
        };
    }

    chooseRenovationTarget(game) {
        const { action } = this._chooseForGame(game);
        if (action < RLCPU.ACTIONS.RENO_BASE || action >= RLCPU.ACTIONS.RENO_BASE + RLCPU.LANDMARK_ORDER.length) return null;
        return RLCPU.LANDMARK_ORDER[action - RLCPU.ACTIONS.RENO_BASE];
    }

    chooseITInvest(game) {
        return this._chooseForGame(game).action === RLCPU.ACTIONS.IT_SAVE;
    }

    build(game, shopStock) {
        try {
            const { action } = this._chooseForGame(game, shopStock);
            if (action === RLCPU.ACTIONS.PASS || action < 0) return null;
            if (action >= RLCPU.ACTIONS.BUY_CARD_BASE && action < RLCPU.ACTIONS.BUY_CARD_BASE + CARDS.length) {
                const card = CARDS[action - RLCPU.ACTIONS.BUY_CARD_BASE];
                if (typeof isOnlineGame !== "undefined" && isOnlineGame) {
                    if (typeof isRoomHost !== "undefined" && !isRoomHost) return false;
                    if (typeof isReconnectingOnline !== "undefined" && isReconnectingOnline) return false;
                    if (typeof socket !== "undefined" && socket && socket.connected === false) return false;
                    return typeof sendAction === "function" && sendAction("buildCard", { cardName: card.name }) === true;
                }
                if (game.buildCard(card)) {
                    if (typeof decrementMarketShopStock === 'function') {
                        decrementMarketShopStock(game, shopStock, card);
                    } else if (shopStock && Number.isFinite(shopStock[card.name])) {
                        shopStock[card.name] = Math.max(0, shopStock[card.name] - 1);
                    }
                    return true;
                }
                return false;
            }
            if (action >= RLCPU.ACTIONS.BUY_LM_BASE && action < RLCPU.ACTIONS.BUY_LM_BASE + RLCPU.LANDMARK_ORDER.length) {
                const name = RLCPU.LANDMARK_ORDER[action - RLCPU.ACTIONS.BUY_LM_BASE];
                if (typeof isOnlineGame !== "undefined" && isOnlineGame) {
                    if (typeof isRoomHost !== "undefined" && !isRoomHost) return false;
                    if (typeof isReconnectingOnline !== "undefined" && isReconnectingOnline) return false;
                    if (typeof socket !== "undefined" && socket && socket.connected === false) return false;
                    return typeof sendAction === "function" && sendAction("buildLandmark", { name }) === true;
                }
                return game.buildLandmark(name) === true;
            }
            return null;
        } catch (error) {
            console.error('[rl-cpu] build decision failed:', error);
            return false;
        }
    }
}

// Model validation is shared by preloading and CPU creation.
const validateRlCpuModel = (() => {
    /** @param {RLCPU} cpu */
    function validateRlSchemaCompatibility(cpu) {
        const expectedStateSchema = RLCPU.stateSchemaForDim(cpu.stateDim);
        if (cpu.schema.state !== expectedStateSchema) {
            throw new Error(`RLCPU state schema mismatch: expected ${expectedStateSchema}, got ${cpu.schema.state}`);
        }
        if (cpu.schema.action !== RLCPU.ACTION_SCHEMAS.LEGACY_FLAT_V1) {
            throw new Error(`RLCPU unsupported action schema: ${cpu.schema.action}`);
        }
        if ((cpu.hasExplicitActionSchema || cpu.schema.state !== RLCPU.STATE_SCHEMAS.CUSTOM) && cpu.numActions !== RLCPU.NUM_ACTIONS) {
            throw new Error(`RLCPU action count mismatch: expected ${RLCPU.NUM_ACTIONS}, got ${cpu.numActions}`);
        }
        if (cpu.schema.state !== RLCPU.STATE_SCHEMAS.CUSTOM && cpu.numCards !== CARDS.length) {
            throw new Error(`RLCPU card count mismatch: expected ${CARDS.length}, got ${cpu.numCards}`);
        }
    }

    /** @param {RLCPU} cpu */
    function validateRlVocabularyCompatibility(cpu) {
        if (cpu.schema.state === RLCPU.STATE_SCHEMAS.CUSTOM) return;
        const cardNames = cpu.model.cardNames;
        const landmarkNames = cpu.model.landmarkNames;
        if (!Array.isArray(cardNames) || !Array.isArray(landmarkNames)) {
            if ((cpu.allowLegacyVocabulary && cpu.model.formatVersion !== 2) || cpu.model.formatVersion === 1 ||
                    cpu.model.formatVersion === undefined) return;
            throw new Error("RLCPU model vocabulary metadata is missing");
        }
        const expectedCards = CARDS.map(card => card.name);
        const expectedLandmarks = RLCPU.LANDMARK_ORDER;
        if (cardNames.length !== expectedCards.length ||
                cardNames.some((name, index) => name !== expectedCards[index])) {
            throw new Error("RLCPU card vocabulary mismatch");
        }
        if (landmarkNames.length !== expectedLandmarks.length ||
                landmarkNames.some((name, index) => name !== expectedLandmarks[index])) {
            throw new Error("RLCPU landmark vocabulary mismatch");
        }
        const expectedFingerprint = RLCPU.vocabularyFingerprint(expectedCards, expectedLandmarks);
        if (cpu.model.formatVersion === 2 &&
                cpu.model.vocabularyFingerprint !== expectedFingerprint) {
            throw new Error("RLCPU vocabulary fingerprint mismatch");
        }
    }

    /** @param {RLCPU} cpu */
    function validateRlModel(cpu) {
        if (cpu.requireFormatVersion) {
            if (![1, 2].includes(cpu.model.formatVersion)) {
                throw new Error("RLCPU invalid model metadata: formatVersion");
            }
            if (!Number.isSafeInteger(cpu.model.schemaVersion) || cpu.model.schemaVersion <= 0) {
                throw new Error("RLCPU invalid model metadata: schemaVersion");
            }
        }
        for (const [label, value] of [
            ["stateDim", cpu.stateDim],
            ["hiddenSize", cpu.hiddenSize],
            ["numActions", cpu.numActions],
            ["numCards", cpu.numCards],
        ]) {
            if (!Number.isSafeInteger(value) || value <= 0) {
                throw new Error(`RLCPU invalid model metadata: ${label}`);
            }
        }
        if (!Number.isSafeInteger(cpu.numTargetSlots) || cpu.numTargetSlots < 0) {
            throw new Error("RLCPU invalid model metadata: numTargetSlots");
        }
        if (![0, 1].includes(cpu.businessSkipGateVersion)) {
            throw new Error("RLCPU invalid model metadata: businessSkipGateVersion");
        }
        const shared = cpu.model.layers.shared || [];
        if (shared.length !== 2) {
            throw new Error("RLCPU expects 2 shared layers");
        }
        validateRlLayer(shared[0], cpu.stateDim, cpu.hiddenSize, "shared[0]");
        validateRlLayer(shared[1], cpu.hiddenSize, cpu.hiddenSize, "shared[1]");
        validateRlLayer(cpu.model.layers.policyHead, cpu.hiddenSize, cpu.numActions, "policyHead");
        validateRlLayer(cpu.model.layers.valueHead, cpu.hiddenSize, 1, "valueHead");
        validateRlLayer(cpu.model.layers.businessGiveHead, cpu.hiddenSize, cpu.numCards, "businessGiveHead");
        validateRlLayer(cpu.model.layers.businessTakeHead, cpu.hiddenSize, cpu.numCards, "businessTakeHead");
        validateOptionalTargetLayer(cpu, cpu.model.layers.tvTargetHead, "tvTargetHead");
        validateOptionalTargetLayer(cpu, cpu.model.layers.businessTargetHead, "businessTargetHead");
        validateOptionalTargetLayer(cpu, cpu.model.layers.moverTargetHead, "moverTargetHead");
    }

    function validateRlLayer(layer, input, output, label) {
        if (!layer || !Array.isArray(layer.weights) || !Array.isArray(layer.bias)) {
            throw new Error(`RLCPU invalid layer: ${label}`);
        }
        if (layer.shape && (layer.shape.input !== input ||
                layer.shape.output !== output)) {
            throw new Error(`RLCPU layer metadata mismatch: ${label}`);
        }
        if (layer.weights.length !== input) {
            throw new Error(`RLCPU layer input mismatch: ${label}`);
        }
        if (layer.bias.length !== output) {
            throw new Error(`RLCPU layer output mismatch: ${label}`);
        }
        for (const row of layer.weights) {
            if (!Array.isArray(row) || row.length !== output) {
                throw new Error(`RLCPU layer shape mismatch: ${label}`);
            }
            if (row.some(value => !Number.isFinite(value))) {
                throw new Error(`RLCPU layer contains non-finite weights: ${label}`);
            }
        }
        if (layer.bias.some(value => !Number.isFinite(value))) {
            throw new Error(`RLCPU layer contains non-finite bias: ${label}`);
        }
    }

    function validateOptionalTargetLayer(cpu, layer, label) {
        if (!layer) return;
        validateRlLayer(layer, cpu.hiddenSize, cpu.numTargetSlots, label);
    }

    /** @param {RLCPU} cpu */
    return function validate(cpu) {
        validateRlSchemaCompatibility(cpu);
        validateRlVocabularyCompatibility(cpu);
        validateRlModel(cpu);
    };
})();
