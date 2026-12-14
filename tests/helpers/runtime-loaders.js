const vm = require('vm');
const { loadScripts } = require('./test-utils');

function loadGameRuntime() {
    const context = { console, Math: Object.create(Math) };
    vm.createContext(context);
    loadScripts(context, ['js/Card.js', 'js/Player.js', 'js/actionContract.js', 'js/pendingActionQueue.js', 'js/gameTurnPolicy.js', 'js/gameDicePolicy.js', 'js/gameCardActivationPolicy.js', 'js/gameBuildPolicy.js', 'js/gameCoinTransaction.js', 'js/gamePendingTransition.js', 'js/gamePendingResolutionPolicy.js', 'js/GameManager.js']);
    vm.runInContext(
        'this.GameManager = GameManager; this.Player = Player; this.createCardByName = createCardByName; this.createCardById = createCardById; this.CARDS = CARDS; this.CARD_DEFS = CARD_DEFS; this.LOG_TYPES = LOG_TYPES; this.GAME_PHASES = GAME_PHASES; this.GAME_ACTIONS = GAME_ACTIONS; this.GAME_ACTION_REGISTRY = GAME_ACTION_REGISTRY; this.GAME_PHASE_ACTIONS = GAME_PHASE_ACTIONS; this.PENDING_ACTION_SPECS = PENDING_ACTION_SPECS; this.PENDING_ACTION_SPEC_BY_FIELD = PENDING_ACTION_SPEC_BY_FIELD; this.PENDING_ACTION_SPEC_BY_ACTION = PENDING_ACTION_SPEC_BY_ACTION; this.PENDING_IT_QUEUE_POLICY = PENDING_IT_QUEUE_POLICY; this.CARD_EFFECTS = CARD_EFFECTS; this.CARD_CATEGORIES = CARD_CATEGORIES; this.CARD_CATEGORY_GROUPS = CARD_CATEGORY_GROUPS; this.isCardInCategoryGroup = isCardInCategoryGroup; this.CARD_IDS = CARD_IDS; this.CARD_NAME_BY_ID = CARD_NAME_BY_ID; this.CARD_ID_BY_NAME = CARD_ID_BY_NAME; this.CARD_EFFECT_METADATA = CARD_EFFECT_METADATA; this.CARD_EFFECT_DESCRIPTIONS = CARD_EFFECT_DESCRIPTIONS; this.getCardActivationProfile = getCardActivationProfile; this.CARD_INCOME_EFFECT_HANDLERS = CARD_INCOME_EFFECT_HANDLERS;',
        context
    );
    return context;
}

function loadCPURuntime() {
    const context = { console, Math: Object.create(Math) };
    vm.createContext(context);
    loadScripts(context, ['js/Card.js', 'js/Player.js', 'js/actionContract.js', 'js/gameSchemaNegotiation.js', 'js/gameSnapshot.js', 'js/gameSchemaCodec.js', 'js/gameEngine.js', 'js/pendingActionQueue.js', 'js/gameTurnPolicy.js', 'js/gameDicePolicy.js', 'js/gameCardActivationPolicy.js', 'js/gameBuildPolicy.js', 'js/gameCoinTransaction.js', 'js/gamePendingTransition.js', 'js/gamePendingResolutionPolicy.js', 'js/GameManager.js', 'js/cpuTuning.js', 'js/cpuProfile.js', 'js/cpuSelection.js', 'js/cpuDiagnostics.js', 'js/cpuEvaluationCache.js', 'js/cpuEvaluation.js', 'js/cpuLegalMoves.js', 'js/cpuBusinessMoves.js', 'js/cpuBusinessDecisionRuntime.js', 'js/cpuActionProposal.js', 'js/cpuBuildExecution.js', 'js/cpuBuildProposalCollector.js', 'js/cpuBuildStrategy.js', 'js/cpuBuildScoring.js', 'js/cpuChoiceScoring.js', 'js/cpuCardEvaluationRuntime.js', 'js/cpuStateEvaluationRuntime.js', 'js/cpuBuildPolicyRuntime.js', 'js/cpuSimulation.js', 'js/cpuLookaheadRuntime.js', 'js/cpuPendingResolution.js', 'js/cpuPendingDecision.js', 'js/cpuRollDecision.js', 'js/CPU.js']);
    vm.runInContext(
        'this.CPU = CPU; this.CPUBusinessMoves = CPUBusinessMoves; this.CPUPendingResolution = CPUPendingResolution; this.CPUEvaluation = CPUEvaluation; this.CPUSimulation = CPUSimulation; this.CPUEvaluationCache = CPUEvaluationCache; this.CPU_EVALUATION_CACHE_LIMIT = CPU_EVALUATION_CACHE_LIMIT; this.CPU_EXPERT_DEFAULT_OPTIONS = CPU_EXPERT_DEFAULT_OPTIONS; this.CPU_EXPERT_PRESETS = CPU_EXPERT_PRESETS; this.CPU_EXPERT_PROFILE_TUNINGS = CPU_EXPERT_PROFILE_TUNINGS; this.GameManager = GameManager; this.Player = Player; this.createCardByName = createCardByName; this.createCardById = createCardById; this.CARDS = CARDS; this.getInitialCardStock = getInitialCardStock; this.CARD_EFFECTS = CARD_EFFECTS; this.CARD_CATEGORIES = CARD_CATEGORIES; this.CARD_IDS = CARD_IDS; this.CARD_NAME_BY_ID = CARD_NAME_BY_ID; this.CARD_ID_BY_NAME = CARD_ID_BY_NAME; this.CARD_EFFECT_METADATA = CARD_EFFECT_METADATA; this.CARD_INCOME_EFFECT_HANDLERS = CARD_INCOME_EFFECT_HANDLERS; this.LANDMARK_NAMES = LANDMARK_NAMES; this.GAME_PHASES = GAME_PHASES;',
        context
    );
    return context;
}

function makeFullShopStock(cards) {
    return Object.fromEntries(cards.map(card => [card.name, 6]));
}

module.exports = {
    makeFullShopStock,
    loadGameRuntime,
    loadCPURuntime,
};
