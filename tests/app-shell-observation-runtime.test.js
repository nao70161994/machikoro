'use strict';

const assert = require('assert');
const AppShellObservationRuntime = require('../js/appShellObservationRuntime');
const { runTest } = require('./helpers/test-utils');

function createRuntime(overrides = {}) {
    const elements = {};
    const uiWatchdog = {
        shouldRequireActionChildren: () => false,
        classListText: () => '',
        isElementUsablyEnabled: state => !!(state && !state.disabled),
        lockReasonForElement: () => 'not-clickable',
        snapshotStateById: (snapshot, id) => snapshot.ui && snapshot.ui[id],
        shouldIgnoreInactiveActionContainerIssue: () => false,
        isActionContainerStateUsable: (_spec, state) => !!(state && !state.disabled),
        buildInteractabilityIssues: (_snapshot, observations) => observations.missingRegistryEntries,
    };
    const dependencies = {
        actionUiRegistry: {
            childSelectors: {},
            containerSpecForAction: (_snapshot, action) => ({ action, targetId: action }),
            missingContainerEntries: () => [],
            snapshot: () => ({ buildCard: { targetId: 'buildCard' } }),
        },
        activeBlockingModalIds: () => [],
        clientRuntimeSnapshot: { build: input => input },
        document: { activeElement: null, body: null, getElementById: id => elements[id] || null },
        domSnapshot: {
            hasBlockingAncestor: () => false,
            interactiveState: () => ({ total: 0, usable: 0 }),
            interactiveStateForSpec: () => ({ total: 0, usable: 0 }),
            interactiveStateForActions: () => ({ total: 0, usable: 0 }),
            isInteractiveElementUsable: () => true,
            snapshotById: id => ({ id, disabled: false, htmlLength: 0 }),
            isVisibleById: () => false,
        },
        freezeKinds: { HUMAN_TURN_UI_LOCKED: 'human-turn-ui-locked' },
        getGameRuntimeSnapshot: () => ({ game: null, cpuPlayers: [] }),
        getOnlineRuntimeSnapshot: () => ({ myPlayerIndex: -1 }),
        modalSnapshotFromRuntime: () => null,
        nowIso: () => '2026-08-05T00:00:00.000Z',
        resolveDependency: () => null,
        runtimeEffects: {
            onlineActionFlightState: () => ({ inFlight: false, startedAt: 0 }),
            schedulerSnapshot: () => null,
        },
        uiWatchdog,
        ...overrides,
    };
    return AppShellObservationRuntime.createRuntime(dependencies);
}

runTest('カード盤面の診断は非表示の旧市場でなく表示中の専用市場を検査する', () => {
    const contract = Object.freeze({ group: 'build', targetId: 'buildMenu', requiresContent: true });
    const runtime = createRuntime({
        document: { documentElement: { dataset: { design: 'cardboard' } }, getElementById: id => id === 'cardboardMarket' ? {} : null },
        actionUiRegistry: {
            childSelectors: {}, containerSpecForAction: () => contract,
            missingContainerEntries: () => [], snapshot: () => ({}),
        },
    });
    assert.strictEqual(runtime.actionContainerSpecForAction({}, 'buildCard').targetId, 'cardboardMarket');
    assert.strictEqual(contract.targetId, 'buildMenu');
    const snapshot = runtime.buildClientRuntimeSnapshot('compact-market');
    assert.strictEqual(snapshot.dom.ui.buildMenu.id, 'cardboardMarket');
});

runTest('縦の自席で意図的に隠れた市場は盤面の建設・取り消しボタン経由で検査し、手番終了も監視する', () => {
    const uiWatchdog = require('../js/uiWatchdog');
    const game = { builtThisTurn: true, currentPlayer: () => ({}) };
    const state = { game, undoState: {} };
    const elements = { cardboardMarket: {}, cardboardTableViewport: { dataset: { tableOwnView: 'true' } } };
    const runtime = createRuntime({
        uiWatchdog,
        document: {
            documentElement: { dataset: { design: 'cardboard' } },
            getElementById: id => elements[id] || null,
            defaultView: { matchMedia: () => ({ matches: true }) },
        },
        getGameRuntimeSnapshot: () => state,
        resolveDependency: () => () => true,
        actionUiRegistry: {
            childSelectors: { buildCard: {}, buildLandmark: {}, undoBuild: {} },
            containerSpecForAction: (_, action) => action === 'nextTurn'
                ? { targetId: 'btnSkip' } : { targetId: 'buildMenu', requiresContent: true },
            missingContainerEntries: () => [], snapshot: () => ({}),
        },
    });
    const snapshot = {
        phase: 'build', builtThisTurn: true, allowedActions: ['buildCard', 'buildLandmark', 'undoBuild', 'nextTurn'],
        ui: {
            buildMenu: { id: 'cardboardMarket', computedVisibility: 'hidden', htmlLength: 20 },
            btnUndoShortcut: { id: 'btnUndoShortcut' }, btnSkip: { id: 'btnSkip' },
            btnBuildShortcut: { id: 'btnBuildShortcut' },
        },
    };
    const issues = () => runtime.validateUiInteractability(snapshot).map(issue => issue.action);
    assert.deepStrictEqual(issues(), []);
    snapshot.ui.btnUndoShortcut.disabled = true;
    assert.deepStrictEqual(issues(), ['undoBuild']);
    snapshot.ui.btnSkip.inert = true;
    assert.deepStrictEqual(issues(), ['undoBuild', 'nextTurn']);
    state.undoState = null;
    assert.deepStrictEqual(issues(), ['nextTurn']);
    snapshot.ui.btnSkip.inert = false;
    snapshot.builtThisTurn = game.builtThisTurn = false;
    assert.deepStrictEqual(issues(), []);
    snapshot.ui.btnBuildShortcut.hidden = true;
    assert.deepStrictEqual(issues(), ['buildCard', 'buildLandmark']);
    snapshot.ui.btnBuildShortcut.hidden = false;
    elements.cardboardTableViewport.dataset.tableOwnView = 'false';
    assert.deepStrictEqual(issues(), ['buildCard', 'buildLandmark']);
});

runTest('app shell observation runtimeはgame/cpu/online/DOM factを既存snapshot形状へ組み立てる', () => {
    const game = {
        phase: 'build', builtThisTurn: false, turnCount: 3, currentPlayerIndex: 1,
        currentPlayer: () => ({ coins: 5, landmarks: {} }),
        allowedActions: () => ['nextTurn'],
        checkWinner: () => null,
    };
    let flightRead = 0;
    const runtime = createRuntime({
        getGameRuntimeSnapshot: () => ({ game, cpuPlayers: [null, {}] }),
        getOnlineRuntimeSnapshot: () => ({
            isOnlineGame: true, isRoomHost: true, myPlayerIndex: 1,
            isReconnectingOnline: false, socket: { connected: true },
        }),
        runtimeEffects: {
            schedulerSnapshot: () => ({ blockedReason: '', token: 4, scheduledUntil: 9, stepScheduled: true }),
            onlineActionFlightState: () => ++flightRead === 1
                ? { inFlight: true, startedAt: 10 }
                : { inFlight: false, startedAt: 20 },
        },
    });
    const snapshot = runtime.buildClientRuntimeSnapshot('contract');
    assert.strictEqual(snapshot.reason, 'contract');
    assert.strictEqual(snapshot.timestamp, '2026-08-05T00:00:00.000Z');
    assert.deepStrictEqual(snapshot.allowedActions, ['nextTurn']);
    assert.strictEqual(snapshot.cpu.isCpuTurn, true);
    assert.strictEqual(snapshot.cpu.stepScheduled, true);
    assert.strictEqual(snapshot.online.actionInFlight, true);
    assert.strictEqual(snapshot.online.actionInFlightAt, 20);
});

runTest('app shell observation runtimeはbuild候補とregistry不足を注入依存から診断する', () => {
    const current = { coins: 3, landmarks: {}, countCardIncludingDormant: () => 0 };
    const game = { builtThisTurn: false, currentPlayer: () => current };
    const runtime = createRuntime({
        actionUiRegistry: {
            childSelectors: {},
            containerSpecForAction: () => null,
            missingContainerEntries: () => [{ action: 'futureAction' }],
            snapshot: () => ({}),
        },
        getGameRuntimeSnapshot: () => ({ game, cpuPlayers: [] }),
        resolveDependency: name => ({
            buildableCard: player => player === current,
            buildableLandmark: () => false,
        })[name] || null,
    });
    assert.strictEqual(runtime.hasBuildableCardCandidate(), true);
    assert.strictEqual(runtime.hasBuildableLandmarkCandidate(), false);
    game.builtThisTurn = true;
    assert.strictEqual(runtime.hasBuildableCardCandidate(), false);
    const snapshot = { phase: 'build', allowedActions: ['futureAction'], ui: {} };
    assert.deepStrictEqual(runtime.validateUiInteractability(snapshot), [{ action: 'futureAction' }]);
    assert.ok(Object.isFrozen(runtime));
});

runTest('軽量watchdog snapshotは画面DOMを走査せずゲーム進行情報を保つ', () => {
    let domReads = 0;
    const runtime = createRuntime({
        domSnapshot: {
            snapshotById: id => { domReads++; return { id, display: 'block' }; },
            isVisibleById: () => { domReads++; return false; },
        },
        getGameRuntimeSnapshot: () => ({
            game: { phase: 'pending', builtThisTurn: false, turnCount: 12, currentPlayerIndex: 1,
                pendingIT: true, checkWinner: () => false, allowedActions: () => ['resolveIT'] },
            cpuPlayers: [{}, {}],
        }),
    });
    const snapshot = runtime.buildClientRuntimeSnapshot('freeze-watchdog', { includeDom: false });
    assert.strictEqual(snapshot.game.phase, 'pending');
    assert.strictEqual(snapshot.game.turnCount, 12);
    assert.strictEqual(snapshot.cpu.isCpuTurn, true);
    assert.deepStrictEqual(snapshot.allowedActions, ['resolveIT']);
    assert.deepStrictEqual(snapshot.dom, {});
    assert.strictEqual(domReads, 0);
});

runTest('app shell observation runtimeは必須依存欠落を初期化時に拒否する', () => {
    assert.throws(() => AppShellObservationRuntime.createRuntime(), /activeBlockingModalIds is required/);
});

runTest('端末手渡しmodalはwatchdog snapshotの可視modalとUI状態に含まれる', () => {
    const runtime = createRuntime({
        clientRuntimeSnapshot: require('../js/clientRuntimeSnapshot'),
        domSnapshot: {
            snapshotById: id => ({ id, display: id === 'hotseatHandoffOverlay' ? 'flex' : 'none' }),
            isVisibleById: id => id === 'hotseatHandoffOverlay',
        },
    });
    const snapshot = runtime.buildClientRuntimeSnapshot('handoff');
    assert.deepStrictEqual(snapshot.visibleModals, ['hotseatHandoffOverlay']);
    assert.strictEqual(snapshot.ui.hotseatHandoffOverlay.display, 'flex');
});

runTest('post-build観測は全modalとshell状態を維持し市場と施設子孫を読まない', () => {
    const reads = [];
    const modalIds = ['confirmModal', 'pendingModal', 'rulesModal', 'cardSelectModal', 'cardDetailModal', 'hotseatHandoffOverlay'];
    const runtime = createRuntime({
        domSnapshot: {
            snapshotById(id, options) {
                reads.push([id, options]);
                return { id, display: modalIds.includes(id) ? 'flex' : 'block', computedDisplay: 'block',
                    visibility: 'visible', hidden: false, inert: id === 'gameScreen' };
            },
            isVisibleById() { throw new Error('完全modal snapshotを重複走査しない'); },
        },
        getGameRuntimeSnapshot: () => ({ game: { phase: 'build', builtThisTurn: true, currentPlayerIndex: 0,
            turnCount: 3, players: [{}], pendingRenovation: 1, checkWinner: () => false }, cpuPlayers: [null] }),
    });
    const result = runtime.buildClientRuntimeSnapshot('stabilize', { purpose: 'post-build' });
    assert.deepStrictEqual(reads.map(([id]) => id), ['gameScreen', 'btnSkip', ...modalIds]);
    assert.ok(reads.every(([, options]) => options.shallow === true));
    assert.deepStrictEqual(result.dom.visibleModals, modalIds);
    assert.strictEqual(result.dom.ui.gameScreen.inert, true);
    assert.strictEqual(result.game.pendingFields.pendingRenovation, 1);
    assert.strictEqual(result.game.builtThisTurn, true);
    reads.length = 0;
    runtime.buildClientRuntimeSnapshot('state-only', { purpose: 'post-build', includeDom: false });
    assert.strictEqual(reads.length, 0);
});
