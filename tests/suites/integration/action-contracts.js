const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

runTest('integration: buildMenu pointer-events none を共通UI invariantで検知して復旧する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 5 });
    rt.__test.hideAllModals();
    rt.render();
    assert.ok(rt.__test.elements.buildMenu.innerHTML.length > 0);
    rt.__test.elements.buildMenu.style.pointerEvents = 'none';

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(freezeSnapshot.freezeKind, 'human-turn-ui-locked');
    assert.ok(freezeSnapshot.snapshot.allowedActions.includes('buildCard'));
    assert.ok(freezeSnapshot.snapshot.ui.buildMenu.pointerEvents === 'none');
    assert.strictEqual(rt.__test.elements.buildMenu.style.pointerEvents, '');
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.ok(reportCall);
    const report = JSON.parse(reportCall.options.body);
    assert.ok(report.stack.includes('allowed-action-container-not-clickable'));
    assert.ok(report.stack.includes('pointer-events-none'));
});

runTest('integration: selectDice中のgameScreen lockをwatchdogが復旧する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    game.players[game.currentPlayerIndex].landmarks['駅'] = true;
    rt.__test.hideAllModals();
    rt.render();
    assert.ok(rt.__test.elements.diceChoose.innerHTML.includes('selectDiceCount'));
    rt.__test.elements.gameScreen.style.display = 'none';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(freezeSnapshot.freezeKind, 'human-turn-ui-locked');
    assert.ok(freezeSnapshot.snapshot.allowedActions.includes('selectDice'));
    assert.strictEqual(freezeSnapshot.snapshot.ui.gameScreen.display, 'none');
    assert.strictEqual(freezeSnapshot.snapshot.actionButtons.buttons.diceChoose.ancestorBlocked, true);
    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'block');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), null);
});

runTest('integration: rerollConfirm中のdiceChoose display noneをwatchdogが復旧する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.REROLL_CONFIRM;
    game.lastDiceResult = 6;
    rt.__test.hideAllModals();
    rt.render();
    assert.ok(rt.__test.elements.diceChoose.innerHTML.includes('rerollDice'));
    assert.strictEqual(rt.__test.elements.diceChoose.style.display, 'block');
    rt.__test.elements.diceChoose.style.display = 'none';

    const before = rt.collectUiLockSnapshot('reroll-before-recovery');
    const beforeIssue = rt.validateUiInteractability(before).find(item => item.action === 'rerollDice');
    assert.ok(beforeIssue);
    assert.strictEqual(beforeIssue.target, 'diceChoose');
    assert.strictEqual(beforeIssue.actionTarget, 'rerollDice');
    assert.strictEqual(beforeIssue.reason, 'parent-display-none');

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    const freezeSnapshot = JSON.parse(rt.localStorage.getItem('machikoroFreezeSnapshot'));
    assert.strictEqual(freezeSnapshot.freezeKind, 'human-turn-ui-locked');
    assert.ok(freezeSnapshot.snapshot.allowedActions.includes('rerollDice'));
    assert.ok(freezeSnapshot.snapshot.allowedActions.includes('skipReroll'));
    assert.strictEqual(freezeSnapshot.snapshot.actionButtons.buttons.diceChoose.display, 'none');
    assert.strictEqual(rt.__test.elements.diceChoose.style.display, 'block');
    assert.ok(rt.__test.elements.diceChoose.innerHTML.includes('skipReroll'));
});

runTest('integration: primary action registry は各phaseのhidden/inert/pointer-blocked containerを復旧する', () => {
    const cases = [
        {
            name: 'roll pointer-blocked',
            action: 'rollDice',
            targetId: 'btnRoll',
            corrupt(el) { el.style.pointerEvents = 'none'; },
            assertRecovered(el) { assert.notStrictEqual(el.style.pointerEvents, 'none'); },
            setup(rt, game) { game.phase = rt.GAME_PHASES.ROLL; },
        },
        {
            name: 'rerollConfirm hidden',
            action: 'rerollDice',
            targetId: 'diceChoose',
            corrupt(el) { el.style.display = 'none'; },
            assertRecovered(el) { assert.strictEqual(el.style.display, 'block'); },
            setup(rt, game) { game.phase = rt.GAME_PHASES.REROLL_CONFIRM; game.lastDiceResult = 6; },
        },
        {
            name: 'harborChoice inert',
            action: 'resolveHarbor',
            targetId: 'diceChoose',
            corrupt(el) { el.inert = true; el.setAttribute('aria-hidden', 'true'); },
            assertRecovered(el) { assert.strictEqual(el.inert, false); assert.strictEqual(el.getAttribute('aria-hidden'), null); },
            setup(rt, game) { game.phase = rt.GAME_PHASES.HARBOR_CHOICE; game.lastDiceResult = 10; },
        },
        {
            name: 'pending resolveBusiness pointer-blocked',
            action: 'resolveBusiness',
            targetId: 'pendingMenu',
            corrupt(el, rt) { rt.__test.elements.pendingModal.style.pointerEvents = 'none'; el.style.pointerEvents = 'none'; },
            assertRecovered(el, rt) { assert.strictEqual(rt.__test.elements.pendingModal.style.pointerEvents, 'auto'); assert.strictEqual(el.style.pointerEvents, 'auto'); },
            setup(rt, game) { game.phase = rt.GAME_PHASES.PENDING; game.pendingBusiness = 1; },
        },
        {
            name: 'build nextTurn inert',
            action: 'nextTurn',
            targetId: 'btnSkip',
            corrupt(el) { el.inert = true; },
            assertRecovered(el) { assert.strictEqual(el.inert, false); },
            setup(rt, game) { game.phase = rt.GAME_PHASES.BUILD; game.builtThisTurn = true; },
        },
    ];

    for (const testCase of cases) {
        const rt = loadIntegrationRuntime();
        rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
        rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
        rt.__test.setPlayerSettings([
            { type: 'human', difficulty: 'normal' },
            { type: 'human', difficulty: 'normal' },
        ]);
        rt.startGame();
        const game = rt.__test.getGame();
        rt.__test.hideAllModals();
        testCase.setup(rt, game);
        rt.render();
        assert.ok(rt.collectUiLockSnapshot(testCase.name).allowedActions.includes(testCase.action), testCase.name);
        const target = rt.__test.elements[testCase.targetId];
        assert.ok(target, testCase.name + ' target');
        assert.ok(target.innerHTML.length > 0 || testCase.targetId !== 'diceChoose' && testCase.targetId !== 'pendingMenu', testCase.name + ' content');
        testCase.corrupt(target, rt);

        const before = rt.collectUiLockSnapshot(testCase.name + '-before');
        const issue = rt.validateUiInteractability(before).find(item => item.action === testCase.action);
        assert.ok(issue, testCase.name + ' issue');
        assert.strictEqual(issue.kind, 'allowed-action-container-not-clickable');
        assert.strictEqual(issue.freezeKind, 'human-turn-ui-locked');

        assert.strictEqual(rt.recoverUiInteractability(before), true, testCase.name + ' recovery');
        testCase.assertRecovered(target, rt);
    }
});

runTest('integration: allowed action container は子ボタン全disabledをクリック不能として診断する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    game.players[game.currentPlayerIndex].landmarks['駅'] = true;
    rt.__test.hideAllModals();
    rt.render();
    const disabledChoice = makeElement({ disabled: true });
    disabledChoice.setAttribute('data-action', 'selectDiceCount');
    rt.__test.elements.diceChoose.querySelectorAll = () => [disabledChoice];

    const snapshot = rt.collectUiLockSnapshot('test-disabled-action-child');
    const issues = rt.validateUiInteractability(snapshot);

    assert.ok(snapshot.allowedActions.includes('selectDice'));
    const issue = issues.find(item => item.action === 'selectDice');
    assert.ok(issue);
    assert.strictEqual(issue.kind, 'allowed-action-container-not-clickable');
    assert.strictEqual(issue.reason, 'child-not-clickable');
    assert.strictEqual(snapshot.actionButtons.buttons.diceChoose.totalInteractiveChildren, 1);
    assert.strictEqual(snapshot.actionButtons.buttons.diceChoose.usableInteractiveChildren, 0);
    assert.strictEqual(rt.recoverUiInteractability(snapshot), true);
    assert.strictEqual(disabledChoice.disabled, false);
});

runTest('integration: primary action container registry は GameManager action contract を網羅する', () => {
    const rt = loadIntegrationRuntime();
    const gameRuntime = loadGameRuntime();
    const registry = rt.primaryActionContainerRegistryForDiagnostics();
    const registryActions = registry.flatMap(entry => entry.actions);
    const expectedActions = Object.values(gameRuntime.GAME_ACTIONS);

    assert.deepStrictEqual([...new Set(registryActions)].sort(), expectedActions.slice().sort());
    assert.strictEqual(registryActions.length, expectedActions.length, 'registry actions must not be duplicated');

    const phaseActionEntries = Object.entries(gameRuntime.GAME_PHASE_ACTIONS)
        .flatMap(([phase, actions]) => actions.map(action => [action, phase]));
    const pendingEntries = gameRuntime.PENDING_ACTION_SPECS
        .map(spec => [spec.action, gameRuntime.GAME_PHASES.PENDING])
        .concat([[gameRuntime.PENDING_IT_QUEUE_POLICY.action, gameRuntime.GAME_PHASES.PENDING]]);
    const expectedPhaseByAction = new Map(phaseActionEntries.concat(pendingEntries));

    for (const entry of registry) {
        assert.ok(rt.__test.elements[entry.targetId], `${entry.targetId} target exists`);
        if (entry.modalId) assert.ok(rt.__test.elements[entry.modalId], `${entry.modalId} modal exists`);
        for (const action of entry.actions) {
            assert.strictEqual(entry.phase, expectedPhaseByAction.get(action), `${action} registry phase`);
            assert.strictEqual(gameRuntime.GAME_ACTION_REGISTRY[action].phase, entry.phase, `${action} GameManager phase`);
        }
    }
});

runTest('integration: 未登録allowed actionはinteractability contract違反として検出する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase();
    rt.__test.hideAllModals();
    rt.render();

    const snapshot = rt.collectUiLockSnapshot('missing-registry-action');
    snapshot.allowedActions = ['futureAction'];
    const issue = rt.validateUiInteractability(snapshot).find(item => item.action === 'futureAction');
    assert.ok(issue);
    assert.strictEqual(issue.kind, 'allowed-action-missing-container-registry');
    assert.strictEqual(issue.reason, 'missing-registry');
    assert.strictEqual(issue.freezeKind, 'human-turn-ui-locked');
});

runTest('integration: 通常renderは主要action containerをrecoveryなしで操作可能にする', () => {
    const cases = [
        {
            name: 'roll',
            action: 'rollDice',
            setup(rt, game) { game.phase = rt.GAME_PHASES.ROLL; },
        },
        {
            name: 'selectDice',
            action: 'selectDice',
            setup(rt, game) { game.phase = rt.GAME_PHASES.SELECT_DICE; },
        },
        {
            name: 'rerollConfirm reroll',
            action: 'rerollDice',
            setup(rt, game) { game.phase = rt.GAME_PHASES.REROLL_CONFIRM; game.lastDiceResult = 6; },
        },
        {
            name: 'rerollConfirm skip',
            action: 'skipReroll',
            setup(rt, game) { game.phase = rt.GAME_PHASES.REROLL_CONFIRM; game.lastDiceResult = 6; },
        },
        {
            name: 'harborChoice',
            action: 'resolveHarbor',
            setup(rt, game) { game.phase = rt.GAME_PHASES.HARBOR_CHOICE; game.lastDiceResult = 10; },
        },
        {
            name: 'pending resolveBusiness',
            action: 'resolveBusiness',
            setup(rt, game) {
                game.phase = rt.GAME_PHASES.PENDING;
                game.pendingBusiness = 1;
                game.currentPlayer().cards.push(rt.createCardByName('ビジネスセンター'));
                game.players[1].cards.push(rt.createCardByName('森林'));
            },
        },
        {
            name: 'pending resolveTV',
            action: 'resolveTV',
            setup(rt, game) {
                game.phase = rt.GAME_PHASES.PENDING;
                game.pendingTV = 1;
            },
        },
        {
            name: 'pending resolveCleaning',
            action: 'resolveCleaning',
            setup(rt, game) {
                game.phase = rt.GAME_PHASES.PENDING;
                game.pendingCleaning = 1;
                game.players[1].cards.push(rt.createCardByName('森林'));
            },
        },
        {
            name: 'pending resolveMover',
            action: 'resolveMover',
            setup(rt, game) {
                game.phase = rt.GAME_PHASES.PENDING;
                game.pendingMover = 1;
                game.currentPlayer().cards.push(rt.createCardByName('森林'));
            },
        },
        {
            name: 'pending resolveRenovation',
            action: 'resolveRenovation',
            setup(rt, game) {
                game.phase = rt.GAME_PHASES.PENDING;
                game.pendingRenovation = 1;
                game.currentPlayer().landmarks['駅'] = true;
            },
        },
        {
            name: 'pending resolveIT',
            action: 'resolveIT',
            setup(rt, game) {
                game.phase = rt.GAME_PHASES.PENDING;
                game.pendingIT = true;
                game.currentPlayer().coins = 3;
            },
        },
        {
            name: 'buildCard',
            action: 'buildCard',
            setup(rt, game) { game.phase = rt.GAME_PHASES.BUILD; game.currentPlayer().coins = 10; },
        },
        {
            name: 'buildLandmark',
            action: 'buildLandmark',
            setup(rt, game) { game.phase = rt.GAME_PHASES.BUILD; game.currentPlayer().coins = 10; },
        },
        {
            name: 'undoBuild',
            action: 'undoBuild',
            setup(rt, game) {
                game.phase = rt.GAME_PHASES.BUILD;
                game.builtThisTurn = true;
                rt.__test.setUndoState({ state: 'test' });
            },
        },
        {
            name: 'build nextTurn',
            action: 'nextTurn',
            setup(rt, game) { game.phase = rt.GAME_PHASES.BUILD; game.builtThisTurn = true; },
        },
    ];

    for (const testCase of cases) {
        const rt = loadIntegrationRuntime();
        rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
        rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
        rt.__test.setPlayerSettings([
            { type: 'human', difficulty: 'normal' },
            { type: 'human', difficulty: 'normal' },
        ]);
        rt.startGame();
        const game = rt.__test.getGame();
        rt.__test.hideAllModals();
        testCase.setup(rt, game);
        rt.render();

        const snapshot = rt.collectUiLockSnapshot(testCase.name);
        assert.ok(snapshot.allowedActions.includes(testCase.action), testCase.name + ' allowed');
        assert.strictEqual(rt.validateUiInteractability(snapshot).filter(issue => issue.freezeKind === 'human-turn-ui-locked').length, 0, testCase.name + ' no human lock');
        assert.strictEqual(rt.window.__machikoroClientCheckpoints.some(entry => entry.event === 'freeze-watchdog-recovered'), false, testCase.name + ' no watchdog recovery');
    }
});
