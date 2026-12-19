const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');

runTest('integration: 混成の自席は人間の手番に追従し、CPU中は直前の人間、通信中は接続席を保つ', () => {
    const rt = loadIntegrationRuntime();
    const seats = ['cpu', 'human', 'cpu', 'human'].map(type => ({ type }));
    const game = { players: seats, currentPlayerIndex: 0, turnCount: 0 };
    for (const [turn, local] of [[0, 1], [1, 1], [2, 1], [3, 3], [4, 3]]) {
        game.turnCount = turn;
        game.currentPlayerIndex = turn % seats.length;
        assert.strictEqual(rt.primarySeatForDisplay(game, { isOnlineGame: false }, seats), local);
        for (const myPlayerIndex of [-1, 1, 3]) {
            assert.strictEqual(rt.primarySeatForDisplay(game, { isOnlineGame: true, myPlayerIndex }, seats), myPlayerIndex);
        }
    }
    assert.strictEqual(rt.primarySeatForDisplay(game, {}, seats.map(() => ({ type: 'cpu' }))), -1);
});

runTest('integration: pending表示中だけtoast退避用body classを同期する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingTV = 1;
    rt.render();
    assert.strictEqual(rt.document.body.classList.contains('pending-surface-visible'), true);
    assert.strictEqual(rt.__test.elements.pendingModal.style.display, 'flex');

    game.pendingTV = 0;
    game.phase = rt.GAME_PHASES.BUILD;
    rt.render();
    assert.strictEqual(rt.document.body.classList.contains('pending-surface-visible'), false);
    assert.strictEqual(rt.__test.elements.pendingModal.style.display, 'none');
});

runTest('integration: build phaseのshortcutは既存建設menuへfocusしてpending中は隠れる', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    const game = rt.__test.startBuildPhase();
    game.builtThisTurn = false;
    game.currentPlayer().coins = 10;
    rt.render();

    const shortcut = rt.__test.elements.btnBuildShortcut;
    assert.strictEqual(shortcut.style.display, 'block');
    assert.strictEqual(shortcut.disabled, false);
    let scrollOptions = null;
    rt.__test.elements.buildMenu.scrollIntoView = options => { scrollOptions = options; };
    assert.strictEqual(rt.focusBuildMenu(), true);
    assert.strictEqual(rt.__test.elements.buildMenu.focused, true);
    assert.strictEqual(scrollOptions.block, 'start');

    game.pendingIT = true;
    rt.render();
    assert.strictEqual(shortcut.style.display, 'none');
    assert.strictEqual(shortcut.disabled, true);
});

runTest('integration: human pendingは初回だけ解決操作へfocusし完了後gameへ戻す', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    const pendingAction = makeElement();
    let focusCount = 0;
    pendingAction.focus = () => {
        focusCount++;
        rt.document.activeElement = pendingAction;
    };
    rt.__test.elements.pendingMenu.querySelector = () => pendingAction;
    rt.__test.elements.pendingMenu.contains = target => target === pendingAction;
    rt.__test.elements.pendingModal.contains = target => target === pendingAction;
    rt.__test.elements.status.focus = () => {
        rt.__test.elements.status.focused = true;
        rt.document.activeElement = rt.__test.elements.status;
    };

    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingTV = 1;
    rt.render();
    assert.strictEqual(focusCount, 1);
    assert.strictEqual(rt.document.activeElement, pendingAction);

    rt.render();
    assert.strictEqual(focusCount, 1);

    game.pendingTV = 0;
    game.phase = rt.GAME_PHASES.BUILD;
    rt.render();
    assert.strictEqual(rt.document.activeElement, rt.__test.elements.status);
});

runTest('integration: human dice choiceは初回focusし結果を一度だけ通知する', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);
    const choice = makeElement();
    let focusCount = 0;
    choice.focus = () => {
        focusCount++;
        rt.document.activeElement = choice;
    };
    rt.__test.elements.diceChoose.querySelector = () => choice;

    rt.startGame();
    const game = rt.__test.getGame();
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    rt.render();
    assert.strictEqual(focusCount, 1);
    rt.render();
    assert.strictEqual(focusCount, 1);

    game.lastDice1 = 2;
    game.lastDice2 = 6;
    game.lastDiceResult = 8;
    game.phase = rt.GAME_PHASES.BUILD;
    rt.render();
    assert.strictEqual(
        rt.__test.elements.diceResultAnnouncer.textContent,
        'サイコロの出目は2と6、合計8です'
    );
    rt.render();
    assert.strictEqual(
        rt.__test.elements.diceResultAnnouncer.textContent,
        'サイコロの出目は2と6、合計8です'
    );
});

runTest('integration: 駅→電波塔→港のchoice identity変化ごとに新しい操作へfocusする', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);
    let focusCount = 0;
    rt.__test.elements.diceChoose.querySelector = () => ({
        focus() { focusCount++; },
    });

    rt.startGame();
    const game = rt.__test.getGame();
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    rt.render();
    assert.strictEqual(focusCount, 1);
    rt.render();
    assert.strictEqual(focusCount, 1);

    game.lastDiceResult = 10;
    game.phase = rt.GAME_PHASES.REROLL_CONFIRM;
    rt.render();
    assert.strictEqual(focusCount, 2);
    rt.render();
    assert.strictEqual(focusCount, 2);

    game.phase = rt.GAME_PHASES.HARBOR_CHOICE;
    rt.render();
    assert.strictEqual(focusCount, 3);
    rt.render();
    assert.strictEqual(focusCount, 3);
});

runTest('integration: 駅・電波塔・港の選択完了後は次のprimary操作へfocusを戻す', () => {
    const scenarios = [
        { phase: 'SELECT_DICE', nextPhase: 'ROLL', expectedTarget: 'btnRoll' },
        { phase: 'REROLL_CONFIRM', nextPhase: 'BUILD', expectedTarget: 'btnSkip' },
        { phase: 'HARBOR_CHOICE', nextPhase: 'BUILD', expectedTarget: 'btnSkip' },
    ];
    scenarios.forEach(scenario => {
        const rt = loadIntegrationRuntime();
        rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
        rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
        rt.__test.setPlayerSettings([
            { type: 'human', difficulty: 'normal' },
            { type: 'human', difficulty: 'normal' },
        ]);
        const choice = makeElement();
        choice.focus = () => { rt.document.activeElement = choice; };
        rt.__test.elements.diceChoose.querySelector = () => choice;
        rt.__test.elements.diceChoose.contains = target => target === choice;
        ['btnRoll', 'btnSkip'].forEach(id => {
            rt.__test.elements[id].focus = () => {
                rt.document.activeElement = rt.__test.elements[id];
            };
        });

        rt.startGame();
        const game = rt.__test.getGame();
        game.phase = rt.GAME_PHASES[scenario.phase];
        game.lastDice1 = 5;
        game.lastDice2 = 5;
        game.lastDiceResult = 10;
        rt.render();
        assert.strictEqual(rt.document.activeElement, choice, scenario.phase);

        game.phase = rt.GAME_PHASES[scenario.nextPhase];
        rt.render();
        assert.strictEqual(
            rt.document.activeElement,
            rt.__test.elements[scenario.expectedTarget],
            scenario.phase
        );
    });
});

runTest('integration: local pending save復帰は可視の解決操作へfocusを戻す', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);
    const pendingAction = makeElement();
    let focusCount = 0;
    pendingAction.focus = () => {
        focusCount++;
        rt.document.activeElement = pendingAction;
    };
    rt.__test.elements.pendingMenu.querySelector = () => pendingAction;
    rt.__test.elements.pendingMenu.contains = target => target === pendingAction;
    rt.__test.elements.pendingModal.contains = target => target === pendingAction;
    rt.__test.elements.status.focus = () => {
        rt.__test.elements.status.focused = true;
        rt.document.activeElement = rt.__test.elements.status;
    };

    rt.startGame();
    const game = rt.__test.getGame();
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingTV = 1;
    rt.render();
    assert.strictEqual(rt.document.activeElement, pendingAction);
    assert.strictEqual(focusCount, 1);
    rt.saveGameState();

    rt.__test.setGame(null);
    assert.strictEqual(rt.resumeGame(), true);
    assert.strictEqual(rt.__test.elements.pendingModal.style.display, 'flex');
    assert.strictEqual(rt.document.activeElement, pendingAction);
    assert.strictEqual(focusCount, 2);
});

runTest('integration: 10人Business Center pendingは2段階と相手別交換操作を描画する', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
    rt.changeCount(8);
    rt.__test.setPlayerSettings(Array.from({ length: 10 }, () => ({
        type: 'human',
        difficulty: 'normal',
    })));

    rt.startGame();
    const game = rt.__test.getGame();
    const firstAction = makeElement();
    firstAction.focus = () => { rt.document.activeElement = firstAction; };
    rt.__test.elements.pendingMenu.querySelector = () => firstAction;
    rt.__test.elements.pendingMenu.contains = target => target === firstAction;
    rt.__test.elements.pendingModal.contains = target => target === firstAction;
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    rt.render();

    const html = rt.__test.elements.pendingMenu.innerHTML;
    assertOrder(html, '1. 渡す自分の施設', '2. 受け取る相手の施設');
    assert.strictEqual((html.match(/class="bc-target-group"/g) || []).length, 9);
    assert.strictEqual((html.match(/data-action="resolveBusiness"/g) || []).length, 9);
    assert.strictEqual((html.match(/data-action="skipBusiness"/g) || []).length, 1);
    assert.ok(html.includes('class="bc-chip selected" aria-pressed="true"'));
    assert.strictEqual(rt.document.activeElement, firstAction);
});

runTest('integration: 清掃業候補は稼働中施設の全プレイヤー合計枚数を表示する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    rt.__test.hideAllModals();
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingCleaning = 1;
    const activeOne = rt.createCardByName('森林');
    const activeTwo = rt.createCardByName('森林');
    const dormant = rt.createCardByName('森林');
    game.players[0].cards.push(activeOne);
    game.players[1].cards.push(activeTwo, dormant);
    game.players[1].makeDormant(dormant);

    rt.render();

    const html = rt.__test.elements.pendingMenu.innerHTML;
    assert.ok(html.includes('data-action="resolveCleaning" data-card-name="森林"'));
    assert.ok(html.includes('森林（2枚）'));
    assert.ok(!html.includes('森林（3枚）'));
});

runTest('integration: harborChoice の正常なresolveHarborボタンはfreeze扱いしない', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    rt.__test.hideAllModals();
    game.phase = rt.GAME_PHASES.HARBOR_CHOICE;
    game.lastDiceResult = 10;
    rt.render();

    const snapshot = rt.collectUiLockSnapshot('harbor-choice-normal');
    assert.deepStrictEqual(Array.from(snapshot.allowedActions), ['resolveHarbor']);
    assert.ok(rt.__test.elements.diceChoose.innerHTML.includes('data-action="resolveHarbor"'));
    assert.strictEqual(rt.validateUiInteractability(snapshot).filter(issue => issue.freezeKind === 'human-turn-ui-locked').length, 0);
    assert.strictEqual(rt.classifyLikelyFreeze(snapshot), '');
});

runTest('施設交換の選択は再描画と詳細表示中も保持し次の効果ではリセットする', () => {
    const ctx = loadIntegrationRuntime({ includeOnline: true });
    ctx.__test.startLocalGame();
    ctx.__test.hideAllModals();
    const game = ctx.__test.getGame();
    game.phase = 'pending';
    game.pendingBusiness = 2;
    game.pendingActionQueue = [{ action: 'resolveBusiness', field: 'pendingBusiness' }];
    ctx.renderPending();
    assert.strictEqual(ctx.bcSelectCard({ dataset: { idx: '1' } }, 'myCardSelect'), true);
    ctx.renderPending();
    assert.ok(ctx.document.getElementById('pendingMenu').innerHTML.includes('id="myCardSelect" value="1"'));
    ctx.document.getElementById('cardDetailModal').style.display = 'flex';
    ctx.renderPending();
    ctx.document.getElementById('cardDetailModal').style.display = 'none';
    ctx.renderPending();
    assert.ok(ctx.document.getElementById('pendingMenu').innerHTML.includes('id="myCardSelect" value="1"'));
    game.pendingBusiness = 1;
    ctx.renderPending();
    assert.ok(ctx.document.getElementById('pendingMenu').innerHTML.includes('id="myCardSelect" value="0"'));
});
