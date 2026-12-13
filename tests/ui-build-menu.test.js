'use strict';

const assert = require('assert');
const vm = require('vm');
const { makeElement, runTest } = require('./helpers/test-utils');
const { loadUiRuntime } = require('./helpers/ui-runtime');

runTest('renderBuildMenu は buildCard/buildLandmark/undoBuild を allowedActions と online gate に同期する', () => {
    const { context, elements } = loadUiRuntime();
    const player = {
        name: 'Alice',
        coins: 10,
        cards: [],
        landmarks: { 駅: false },
        countCardIncludingDormant() { return 0; },
        isDormant() { return false; },
    };
    context.GameManager = { allowedActionsFor(game) { return new Set(game.allowed || []); } };
    context.game = {
        phase: 'build',
        currentPlayerIndex: 0,
        builtThisTurn: false,
        pendingRenovation: 0,
        allowed: [],
        currentPlayer() { return player; },
    };
    context.cpuPlayers = [null];
    context.enabledLandmarks = new Set(['駅']);

    context.renderBuildMenu();
    assert.deepStrictEqual(context.__stringMarketDomCalls.bindings, [elements.buildMenu]);
    assert.strictEqual(context.__stringMarketDomCalls.updates.at(-1).html, elements.buildMenu.innerHTML);
    assert.ok(/data-action="buildCard"[^>]+disabled/.test(elements.buildMenu.innerHTML));
    assert.ok(/data-action="buildLandmark"[^>]+disabled/.test(elements.buildMenu.innerHTML));

    context.game.allowed = ['buildCard'];
    context.renderBuildMenu();
    assert.ok(/data-action="buildCard"[^>]+data-card-name="麦畑"(?![^>]+disabled)/.test(elements.buildMenu.innerHTML));
    assert.ok(/data-action="buildLandmark"[^>]+disabled/.test(elements.buildMenu.innerHTML));

    context.game.allowed = ['buildCard', 'buildLandmark'];
    context.renderBuildMenu();
    assert.ok(/data-action="buildLandmark"[^>]+data-landmark-name="駅"(?![^>]+disabled)/.test(elements.buildMenu.innerHTML));

    context.isOnlineGame = true;
    context.myPlayerIndex = 0;
    context.socket = { connected: true };
    context.renderBuildMenu();
    assert.ok(/data-action="buildCard"[^>]+data-card-name="麦畑"(?![^>]+disabled)/.test(elements.buildMenu.innerHTML));

    context.onlineActionInFlight = true;
    context.renderBuildMenu();
    assert.ok(/data-action="buildCard"[^>]+data-card-name="麦畑"[^>]+disabled/.test(elements.buildMenu.innerHTML));

    context.onlineActionInFlight = false;
    context.isReconnectingOnline = true;
    context.renderBuildMenu();
    assert.ok(/data-action="buildCard"[^>]+data-card-name="麦畑"[^>]+disabled/.test(elements.buildMenu.innerHTML));

    context.isReconnectingOnline = false;
    context.socket = { connected: false };
    context.renderBuildMenu();
    assert.ok(/data-action="buildCard"[^>]+data-card-name="麦畑"[^>]+disabled/.test(elements.buildMenu.innerHTML));

    context.isOnlineGame = false;
    context.onlineActionInFlight = false;
    context.game.builtThisTurn = true;
    context.game.allowed = ['undoBuild'];
    context.undoState = { cardName: '麦畑' };
    context.renderBuildMenu();
    assert.ok(elements.buildMenu.innerHTML.includes('data-action="undoBuild"'));
    assert.ok(!/data-action="undoBuild"[^>]+disabled/.test(elements.buildMenu.innerHTML));

    context.isOnlineGame = true;
    context.socket = { connected: false };
    context.renderBuildMenu();
    assert.ok(elements.buildMenu.innerHTML.includes('data-action="undoBuild"'));
    assert.ok(/data-action="undoBuild"[^>]+disabled/.test(elements.buildMenu.innerHTML));
    context.isOnlineGame = false;

    context.game.allowed = [];
    context.renderBuildMenu();
    assert.ok(!elements.buildMenu.innerHTML.includes('data-action="undoBuild"'));
});

runTest('UiBuildMenu card filter transitionはstate更新と再描画要求をpureに分離する', () => {
    const helper = require('../js/uiBuildMenu');
    assert.deepStrictEqual({ ...helper.cardFilterTransition('', 'green') }, {
        cardFilter: 'green',
        changed: true,
        shouldRender: true,
    });
    assert.deepStrictEqual({ ...helper.cardFilterTransition('green', 'green') }, {
        cardFilter: 'green',
        changed: false,
        shouldRender: true,
    });
    assert.deepStrictEqual({ ...helper.cardFilterTransition('green', 'future-filter') }, {
        cardFilter: 'future-filter',
        changed: true,
        shouldRender: true,
    });
});

runTest('UiBuildMenuは描き分けた主要施設の専用図版を全景で表示する', () => {
    const helper = require('../js/uiBuildMenu');
    const names = ['空港', '寿司屋', '牧場', '鉱山'];
    const illustrations = names.map(name => helper.renderFacilityArt(name, name === '空港'));
    const motifs = illustrations.map(html => html.match(/facility-art\.svg#([^"<>]+)/)?.[1]);

    assert.strictEqual(new Set(motifs).size, names.length);
    assert.ok(illustrations.every(html => html.includes('viewBox="0 0 160 80"')),
        'the art itself supplies the camera angle; the former crop must not cut its foreground subjects');
});

runTest('UiBuildMenu filter controllerは選択・再選択・resetを単独所有する', () => {
    const helper = require('../js/uiBuildMenu');
    const controller = helper.createFilterController();
    assert.deepStrictEqual(controller.snapshot(), { cardFilter: '' });
    assert.deepStrictEqual(controller.set('green'), {
        cardFilter: 'green', changed: true, shouldRender: true,
    });
    assert.strictEqual(controller.get(), 'green');
    assert.deepStrictEqual(controller.set('green'), {
        cardFilter: 'green', changed: false, shouldRender: true,
    });
    controller.set('future-filter');
    controller.clear();
    assert.strictEqual(controller.get(), '');
    assert.ok(Object.isFrozen(controller.snapshot()));
});

runTest('UiBuildMenu filter controllerは自動filterより利用者の選択を優先する', () => {
    const helper = require('../js/uiBuildMenu');
    const controller = helper.createFilterController();
    assert.deepStrictEqual(controller.setAutomatic('affordable'), {
        cardFilter: 'affordable', changed: true, shouldRender: true,
    });
    assert.strictEqual(controller.wasManuallySelected(), false);
    assert.deepStrictEqual(controller.set(''), {
        cardFilter: '', changed: true, shouldRender: true,
    });
    assert.strictEqual(controller.wasManuallySelected(), true);
    assert.deepStrictEqual(controller.setAutomatic('affordable'), {
        cardFilter: '', changed: false, shouldRender: false,
    });
    controller.clear();
    assert.strictEqual(controller.wasManuallySelected(), false);
    assert.strictEqual(controller.get(), '');
});

runTest('UiBuildMenuの市場表示と監視は同じ在庫・選択・フィルター・建設条件を使う', () => {
    const menu = require('../js/uiBuildMenu');
    const filter = menu.createFilterController();
    const stock = { 麦畑: 1, カフェ: 1, スタジアム: 1 };
    const cards = [
        { name: '麦畑', cost: 1, color: 'blue' },
        { name: 'カフェ', cost: 2, color: 'red' },
        { name: 'スタジアム', cost: 6, color: 'purple' },
    ];
    const enabled = new Set(cards.map(card => card.name));
    const landmarks = new Set(['駅']);
    const current = { coins: 6, landmarks: { 駅: false, 港: false },
        countCardIncludingDormant: name => name === 'スタジアム' ? 1 : 0 };
    const market = menu.createMarketController({
        filter, cards, getShopStock: () => stock,
        getShopStockCount: (inventory, card) => inventory[card.name] || 0,
        getEnabledCards: () => enabled, getEnabledLandmarks: () => landmarks,
        landmarkCost: () => 4, buildPhase: 'build',
        isHumanTurn: () => true, allowedActions: () => ['buildCard', 'buildLandmark'],
    });
    const game = { phase: 'build', pendingRenovation: 0, builtThisTurn: false, lastDiceResult: 2 };
    assert.strictEqual(market.prepareActions(game, true).canBuildCardAction, true);
    assert.strictEqual(filter.get(), 'affordable');
    assert.strictEqual(market.hasBuildableCard(current), true);
    stock.麦畑 = 0;
    enabled.delete('カフェ');
    assert.strictEqual(market.hasBuildableCard(current), false);
    assert.strictEqual(market.hasBuildableLandmark(current), true);
    landmarks.clear();
    assert.strictEqual(market.hasBuildableLandmark(current), false);
    enabled.add('カフェ');
    filter.set('blue');
    market.prepareActions(game, true);
    assert.strictEqual(market.hasBuildableCard(current), false);
    const compact = market.buildHtml(game, current, true, true, { renderCompact: options => options });
    assert.strictEqual(compact.cardFilter, 'blue');
    assert.strictEqual(compact.activeDiceValue, 2);
    assert.strictEqual(compact.enabledLandmarks.size, 0);
    current.coins = 1;
    filter.set('red');
    assert.strictEqual(market.hasBuildableCard(current), false);
    game.builtThisTurn = true;
    assert.strictEqual(market.prepareActions(game, true).canBuildCardAction, false);
});

runTest('UiBuildMenu filter viewはactiveとaria-pressedを同じstateから生成する', () => {
    const helper = require('../js/uiBuildMenu');
    assert.deepStrictEqual({ ...helper.cardFilterButtonView('red', 'red') }, {
        active: true,
        ariaPressed: 'true',
        className: 'card-filter-btn active',
    });
    assert.deepStrictEqual({ ...helper.cardFilterButtonView('red', 'blue') }, {
        active: false,
        ariaPressed: 'false',
        className: 'card-filter-btn',
    });

    const html = helper.buildCardFilterBarHtml('red');
    assert.strictEqual((html.match(/aria-pressed="true"/g) || []).length, 1);
    assert.ok(/class="card-filter-btn active"[^>]+data-card-filter="red"[^>]+aria-pressed="true"/.test(html));
    assert.ok(/data-card-filter="blue"[^>]+aria-pressed="false"/.test(html));
    assert.ok(/data-card-filter="affordable"[^>]+aria-pressed="false"/.test(html));
    assert.ok(html.includes('建設可'));
});

runTest('UiBuildMenu filter focusは同一identityと操作可能な再描画後targetだけを許可する', () => {
    const helper = require('../js/uiBuildMenu');
    assert.deepStrictEqual(helper.cardFilterFocusPlan('red', {
        action: 'setCardFilter', cardFilter: 'red',
    }), { restore: true, cardFilter: 'red' });
    assert.strictEqual(helper.cardFilterFocusPlan('red', {
        action: 'setCardFilter', cardFilter: 'blue',
    }).restore, false);
    assert.strictEqual(helper.cardFilterFocusPlan('future-filter', {
        action: 'setCardFilter', cardFilter: 'future-filter',
    }).restore, false);
    assert.deepStrictEqual(helper.cardFilterFocusPlan('affordable', {
        action: 'setCardFilter', cardFilter: 'affordable',
    }), { restore: true, cardFilter: 'affordable' });
    assert.strictEqual(helper.canRestoreCardFilterFocus({ connected: true }), true);
    for (const unavailable of [
        { connected: false },
        { hidden: true },
        { disabled: true },
        { ancestorHidden: true },
    ]) {
        assert.strictEqual(helper.canRestoreCardFilterFocus(unavailable), false);
    }
});

runTest('UiBuildMenu build focus controllerは建設identityをUndo後の復元先へ引き継ぐ', () => {
    const helper = require('../js/uiBuildMenu');
    const controller = helper.createActionFocusController();
    const buildPlan = controller.plan({ action: 'buildCard', cardName: '麦畑' }, true);
    assert.deepStrictEqual(buildPlan, {
        restore: true,
        identity: { action: 'buildCard', name: '麦畑' },
        fallback: true,
    });
    assert.deepStrictEqual(controller.plan({ action: 'undoBuild' }, true), {
        restore: true,
        identity: { action: 'buildCard', name: '麦畑' },
        fallback: true,
    });
    assert.strictEqual(controller.plan({ action: 'buildLandmark', landmarkName: '駅' }, false).restore, false);
    assert.deepStrictEqual(controller.snapshot().previousBuildIdentity, {
        action: 'buildCard', name: '麦畑',
    });
    assert.strictEqual(controller.plan({ action: 'showCardDetail', cardName: '麦畑' }, true).restore, false);
    controller.reset();
    assert.deepStrictEqual(controller.plan({ action: 'undoBuild' }, true), {
        restore: true, identity: null, fallback: true,
    });
});

runTest('UiBuildMenu build focus effectはidentityを優先し欠落時だけfallbackする', () => {
    const helper = require('../js/uiBuildMenu');
    const calls = [];
    const plan = helper.buildActionFocusPlan(
        helper.buildActionIdentity({ action: 'buildLandmark', landmarkName: '駅' }),
        null,
        true
    );
    assert.strictEqual(helper.applyBuildActionFocusPlan(plan, {
        findIdentity(identity) { calls.push(['find', identity.name]); return { id: '駅' }; },
        focusIdentity(target) { calls.push(['focus', target.id]); return true; },
        focusFallback() { calls.push(['fallback']); return true; },
    }), true);
    assert.deepStrictEqual(calls, [['find', '駅'], ['focus', '駅']]);

    assert.strictEqual(helper.applyBuildActionFocusPlan(plan, {
        findIdentity: () => null,
        focusIdentity: () => false,
        focusFallback: () => true,
    }), true);
});

runTest('renderBuildMenuは建設後はskip、Undo後は復元されたcardへfocusを移す', () => {
    const { context, elements } = loadUiRuntime();
    const player = {
        coins: 10,
        landmarks: { '駅': false },
        countCardIncludingDormant() { return 0; },
    };
    context.GameManager = { allowedActionsFor: game => new Set(game.allowed) };
    context.game = {
        phase: 'build', currentPlayerIndex: 0, builtThisTurn: false, pendingRenovation: 0,
        allowed: ['buildCard'], currentPlayer() { return player; },
    };
    context.cpuPlayers = [null];
    const oldCard = makeElement({
        dataset: { action: 'buildCard', cardName: '麦畑' },
        parentElement: elements.buildMenu,
    });
    const restoredCard = makeElement({
        dataset: { action: 'buildCard', cardName: '麦畑' },
        parentElement: elements.buildMenu,
    });
    const undo = makeElement({
        dataset: { action: 'undoBuild' },
        parentElement: elements.buildMenu,
    });
    elements.buildMenu.querySelectorAll = selector => selector.includes('buildCard')
        ? [restoredCard]
        : [];
    elements.btnSkip.focus = () => { elements.btnSkip.focused = true; };

    context.document.activeElement = oldCard;
    context.game.builtThisTurn = true;
    context.game.allowed = ['undoBuild', 'nextTurn'];
    context.undoState = { state: 'before-build' };
    restoredCard.disabled = true;
    context.renderBuildMenu();
    assert.strictEqual(elements.btnSkip.focused, true);

    context.document.activeElement = undo;
    context.game.builtThisTurn = false;
    context.game.allowed = ['buildCard'];
    context.undoState = null;
    restoredCard.disabled = false;
    context.renderBuildMenu();
    assert.strictEqual(restoredCard.focused, true);
});

runTest('renderBuildMenuはCPU・online replay・別領域のfocusを奪わない', () => {
    for (const mode of ['cpu', 'replay', 'outside']) {
        const { context, elements } = loadUiRuntime();
        const player = {
            coins: 10, landmarks: { '駅': false },
            countCardIncludingDormant() { return 0; },
        };
        context.GameManager = { allowedActionsFor: () => new Set(['buildCard']) };
        context.game = {
            phase: 'build', currentPlayerIndex: 0, builtThisTurn: false, pendingRenovation: 0,
            currentPlayer() { return player; },
        };
        context.cpuPlayers = mode === 'cpu' ? [{}] : [null];
        context.isReplaying = mode === 'replay';
        const source = makeElement({
            dataset: { action: 'buildCard', cardName: '麦畑' },
            parentElement: mode === 'outside' ? null : elements.buildMenu,
        });
        const target = makeElement({
            dataset: { action: 'buildCard', cardName: '麦畑' },
            parentElement: elements.buildMenu,
        });
        elements.buildMenu.querySelectorAll = () => [target];
        context.document.activeElement = source;

        context.renderBuildMenu();

        assert.strictEqual(target.focused, undefined, mode);
        assert.strictEqual(elements.btnSkip.focused, undefined, mode);
    }
});

runTest('renderBuildMenuはonline ACK後のbuildとUndoで同じfocus identityを使う', () => {
    const { context, elements } = loadUiRuntime();
    const player = {
        coins: 10,
        landmarks: { '駅': false },
        countCardIncludingDormant() { return 0; },
    };
    context.GameManager = { allowedActionsFor: game => new Set(game.allowed) };
    context.game = {
        phase: 'build', currentPlayerIndex: 0, builtThisTurn: false, pendingRenovation: 0,
        allowed: ['buildLandmark'], currentPlayer() { return player; },
    };
    context.cpuPlayers = [null];
    context.isOnlineGame = true;
    context.myPlayerIndex = 0;
    context.socket = { connected: true };
    context.onlineActionInFlight = false;
    context.isReconnectingOnline = false;
    context.isReplaying = false;
    const oldLandmark = makeElement({
        dataset: { action: 'buildLandmark', landmarkName: '駅' },
        parentElement: elements.buildMenu,
    });
    const restoredLandmark = makeElement({
        dataset: { action: 'buildLandmark', landmarkName: '駅' },
        parentElement: elements.buildMenu,
        disabled: true,
    });
    const undo = makeElement({
        dataset: { action: 'undoBuild' },
        parentElement: elements.buildMenu,
    });
    elements.buildMenu.querySelectorAll = selector => selector.includes('buildLandmark')
        ? [restoredLandmark]
        : [];

    context.document.activeElement = oldLandmark;
    context.game.builtThisTurn = true;
    context.game.allowed = ['undoBuild', 'nextTurn'];
    context.undoState = { state: 'online-before-build' };
    context.renderBuildMenu();
    assert.strictEqual(elements.btnSkip.focused, true);

    context.document.activeElement = undo;
    context.game.builtThisTurn = false;
    context.game.allowed = ['buildLandmark'];
    context.undoState = null;
    restoredLandmark.disabled = false;
    context.renderBuildMenu();
    assert.strictEqual(restoredLandmark.focused, true);
});

runTest('setCardFilterはinnerHTML再描画後の同一filterにだけfocusを復元する', () => {
    const { context, elements } = loadUiRuntime();
    const player = {
        coins: 10,
        landmarks: { '駅': false },
        countCardIncludingDormant() { return 0; },
    };
    context.GameManager = { allowedActionsFor: () => new Set(['buildCard']) };
    context.game = {
        phase: 'build', currentPlayerIndex: 0, builtThisTurn: false, pendingRenovation: 0,
        currentPlayer() { return player; },
    };
    context.cpuPlayers = [null];
    const oldRed = makeElement({ dataset: { action: 'setCardFilter', cardFilter: 'red' } });
    const newRed = makeElement({
        dataset: { action: 'setCardFilter', cardFilter: 'red' },
        parentElement: elements.buildMenu,
        isConnected: true,
    });
    elements.buildMenu.querySelectorAll = () => [newRed];

    context.setCardFilter('red', oldRed);

    assert.strictEqual(newRed.focused, true);
    assert.ok(/data-card-filter="red"[^>]+aria-pressed="true"/.test(elements.buildMenu.innerHTML));

    newRed.focused = false;
    elements.buildMenu.style.display = 'none';
    context.setCardFilter('red', oldRed);
    assert.strictEqual(newRed.focused, false);
});

runTest('UiBuildMenu action state はphase・pending・turn・allowedActionsをpureに判定する', () => {
    const helper = require('../js/uiBuildMenu');
    const base = {
        phase: 'build',
        buildPhase: 'build',
        pendingRenovation: 0,
        builtThisTurn: false,
        isHumanTurn: true,
        allowedActions: new Set(['buildCard', 'buildLandmark']),
    };

    assert.deepStrictEqual({ ...helper.buildActionState(base) }, {
        buildGateOpen: true,
        canBuildCardAction: true,
        canBuildLandmarkAction: true,
    });
    assert.deepStrictEqual({ ...helper.buildActionState({ ...base, allowedActions: ['buildCard'] }) }, {
        buildGateOpen: true,
        canBuildCardAction: true,
        canBuildLandmarkAction: false,
    });
    for (const blocked of [
        { phase: 'roll' },
        { pendingRenovation: 1 },
        { builtThisTurn: true },
        { isHumanTurn: false },
    ]) {
        const state = helper.buildActionState({ ...base, ...blocked });
        assert.strictEqual(state.canBuildCardAction, false);
        assert.strictEqual(state.canBuildLandmarkAction, false);
    }
});

runTest('UiBuildMenu 建設shortcutはCPU・online相手・replay・pending中に表示しない', () => {
    const helper = require('../js/uiBuildMenu');
    const base = {
        phase: 'build',
        buildPhase: 'build',
        hasPending: false,
        builtThisTurn: false,
        isHumanTurn: true,
        isReplaying: false,
        inputBlocked: false,
        allowedActions: new Set(['buildCard', 'buildLandmark', 'nextTurn']),
    };
    assert.deepStrictEqual({ ...helper.buildShortcutView(base) }, {
        visible: true,
        display: 'block',
        disabled: false,
        ariaHidden: 'false',
    });
    for (const [label, blocked] of [
        ['別phase', { phase: 'roll' }],
        ['pending', { hasPending: true }],
        ['建設済み', { builtThisTurn: true }],
        ['CPU手番', { isHumanTurn: false }],
        ['online相手手番', { isHumanTurn: false }],
        ['replay', { isReplaying: true }],
        ['online入力block', { inputBlocked: true }],
        ['建設actionなし', { allowedActions: new Set(['nextTurn']) }],
    ]) {
        assert.strictEqual(helper.buildShortcutView({ ...base, ...blocked }).visible, false, label);
    }
});

runTest('UiBuildMenu 建設shortcut effectは表示同期と既存menuへのfocus/scrollを行う', () => {
    const helper = require('../js/uiBuildMenu');
    const button = {
        style: {},
        setAttribute(name, value) { this[name] = value; },
    };
    assert.strictEqual(helper.applyBuildShortcutView(button, helper.buildShortcutView({})), true);
    assert.strictEqual(button.style.display, 'none');
    assert.strictEqual(button.disabled, true);
    assert.strictEqual(button['aria-hidden'], 'true');
    assert.strictEqual(button.hidden, true);
    helper.applyBuildShortcutView(button, { display: 'block', disabled: false, ariaHidden: 'false' });
    assert.strictEqual(button.hidden, false);
    assert.strictEqual(button.style.display, 'block');
    assert.strictEqual(button.disabled, false);

    const calls = [];
    const target = {
        focus(options) { calls.push(['focus', options]); },
        scrollIntoView(options) { calls.push(['scrollIntoView', options]); },
    };
    assert.strictEqual(helper.focusAndScrollToBuildMenu(target), true);
    assert.deepStrictEqual(calls, [
        ['focus', { preventScroll: true }],
        ['scrollIntoView', { block: 'start' }],
    ]);
    assert.strictEqual(helper.focusAndScrollToBuildMenu({ focus() {} }), false);
});

runTest('UiBuildMenu undo stateは表示条件とhuman入力gateをpureに分離する', () => {
    const helper = require('../js/uiBuildMenu');
    const visible = helper.undoBuildActionState({
        hasUndoState: true,
        hasGame: true,
        builtThisTurn: true,
        allowedActions: new Set(['undoBuild']),
        isHumanTurn: false,
    });
    assert.deepStrictEqual({ ...visible }, { visible: true, enabled: false });
    const disabledButton = helper.buildUndoBuildButtonHtml(visible);
    assert.ok(disabledButton.includes(' disabled'));
    assert.ok(disabledButton.includes('icons/interface-ui.svg#undo'));
    const enabled = helper.undoBuildActionState({
        hasUndoState: true,
        hasGame: true,
        builtThisTurn: true,
        allowedActions: ['undoBuild'],
        isHumanTurn: true,
    });
    assert.deepStrictEqual({ ...enabled }, { visible: true, enabled: true });
    const enabledButton = helper.buildUndoBuildButtonHtml(enabled);
    assert.ok(!enabledButton.includes(' disabled'));
    assert.ok(enabledButton.includes('class="undo-btn-fallback-icon"'));
    for (const blocked of [
        { hasUndoState: false },
        { hasGame: false },
        { builtThisTurn: false },
        { allowedActions: [] },
    ]) {
        const state = helper.undoBuildActionState({
            hasUndoState: true,
            hasGame: true,
            builtThisTurn: true,
            allowedActions: ['undoBuild'],
            isHumanTurn: true,
            ...blocked,
        });
        assert.strictEqual(state.visible, false);
        assert.strictEqual(helper.buildUndoBuildButtonHtml(state), '');
    }
});

runTest('UiBuildMenu helper は建設メニューのescapeとgateをpureに固定する', () => {
    const helper = require('../js/uiBuildMenu');
    const card = {
        name: '<card>',
        color: 'green" onclick=alert(1)',
        category: '<cat>',
        diceNums: [1, 2],
        cost: 3,
    };
    const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const cardHtml = helper.renderBuildCardButton({
        card,
        stock: 2,
        canBuildThis: true,
        escapeHtml: escape,
        getEffectText: () => '<effect>',
    });

    assert.ok(cardHtml.includes('card-color-blue'));
    assert.ok(cardHtml.includes('&lt;card&gt;'));
    assert.ok(cardHtml.includes('&lt;cat&gt;'));
    assert.ok(cardHtml.includes('&lt;effect&gt;'));
    assert.ok(!cardHtml.includes('<effect>'));
    assert.ok(cardHtml.includes('<div class="card-meta-row">'));
    assert.ok(cardHtml.indexOf('</button><div class="card-meta-row">') >= 0);
    assert.ok(cardHtml.includes('class="card-detail-emoji"'));
    assert.ok(cardHtml.includes('class="card-detail-icon"'));
    assert.ok(cardHtml.includes('icons/interface-ui.svg#info'));
    assert.ok(cardHtml.includes('class="card-detail-label"> 詳細</span>'));
    assert.ok(cardHtml.includes('<span class="card-stock">残り2枚</span>'));

    const visible = helper.buildVisibleCardButtonsHtml({
        cards: [card],
        cardFilter: '',
        enabledCards: new Set([card.name]),
        shopStock: { [card.name]: 2 },
        current: { coins: 1, countCardIncludingDormant: () => 0 },
        canBuildCardAction: true,
        compareCardsForDisplay: () => 0,
        getShopStockCount: stock => stock[card.name],
        renderBuildCardButton: (_card, stock, canBuildThis) => String(stock) + ':' + String(canBuildThis),
    });
    assert.strictEqual(visible, '2:false');
});

runTest('UiBuildMenu 建設可filterは既存の合法性・在庫・所持金・紫重複判定を共有する', () => {
    const helper = require('../js/uiBuildMenu');
    const cards = [
        { name: '安価', color: 'blue', cost: 1 },
        { name: '高価', color: 'green', cost: 5 },
        { name: '紫重複', color: 'purple', cost: 1 },
        { name: '在庫切れ', color: 'red', cost: 1 },
    ];
    const current = {
        coins: 2,
        countCardIncludingDormant: name => name === '紫重複' ? 1 : 0,
    };
    const render = (card, stock, canBuildThis) => `${card.name}:${stock}:${canBuildThis};`;
    const base = {
        cards,
        cardFilter: 'affordable',
        enabledCards: new Set(cards.map(card => card.name)),
        shopStock: { 安価: 2, 高価: 2, 紫重複: 2, 在庫切れ: 0 },
        current,
        compareCardsForDisplay: () => 0,
        getShopStockCount: (stock, card) => stock[card.name],
        renderBuildCardButton: render,
    };

    assert.strictEqual(helper.buildVisibleCardButtonsHtml({
        ...base, canBuildCardAction: true,
    }), '安価:2:true;');
    assert.strictEqual(helper.buildVisibleCardButtonsHtml({
        ...base, canBuildCardAction: false,
    }), '');
    assert.strictEqual(helper.buildCardEmptyStateHtml('affordable'),
        '<p class="build-filter-empty">現在建設できる施設はありません</p>');
});

runTest('buildBuildMenuHtml はカード/ランドマーク領域をhelperで組み立てる', () => {
    const { context } = loadUiRuntime();
    context.game = { builtThisTurn: false };
    const current = {
        coins: 10,
        landmarks: { '駅': false, 'ショッピングモール': false },
        countCardIncludingDormant() { return 0; },
    };

    const html = context.buildBuildMenuHtml(current, true, true);
    assert.ok(html.includes('class="build-section build-card-section"'));
    assert.ok(html.includes('class="build-menu-heading-icon"'));
    assert.ok(html.includes('icons/interface-ui.svg#market'));
    assert.ok(html.includes('class="build-menu-heading-emoji"'));

    assert.ok(html.includes('市場から施設を選んでください'));
    assert.ok(html.includes('施設カード'));
    assert.ok(html.includes('ランドマーク'));
    assert.ok(html.includes('data-action="setCardFilter"'));
    assert.ok(html.includes('data-action="showCardDetail"'));
    assert.ok(html.includes('data-action="showLandmarkDetail"'));
});

runTest('buildBuildMenuHtml は在庫欠落カードを建設候補に表示しない', () => {
    const { context } = loadUiRuntime();
    context.SHOP_STOCK = {};
    context.game = { builtThisTurn: false };
    const current = {
        coins: 10,
        landmarks: { '駅': false },
        countCardIncludingDormant() { return 0; },
    };

    const html = context.buildBuildMenuHtml(current, true, true);

    assert.ok(!html.includes('残りundefined枚'));
    assert.ok(!html.includes('data-action="buildCard"'));
});

runTest('renderBuildCardButton は施設カードの建設ボタンHTMLを生成する', () => {
    const { context } = loadUiRuntime();
    const card = context.createCardByName('麦畑');

    const html = context.renderBuildCardButton(card, 6, true);
    assert.ok(html.includes('青施設、出目'));
    assert.ok(html.includes('建設コスト、コイン'));

    assert.ok(html.includes('card-color-blue'));
    assert.ok(html.includes('data-action="buildCard"'));
    assert.ok(html.includes('aria-label="麦畑の詳細を開く"'));
    assert.ok(html.includes('data-card-name="麦畑"'));
    assert.ok(!html.includes('onBuildCard('));
    assert.ok(html.includes('残り6枚'));
    assert.ok(html.includes('can-afford'));
    assert.ok(html.includes('class="card-dice-mark"'));
    assert.ok(html.includes('class="card-family-mark" data-category="農園" aria-hidden="true"'));
    assert.ok(html.includes('class="card-coin-mark"'));
    assert.ok(html.includes('class="card-detail-icon"'));
    assert.ok(html.includes('icons/interface-ui.svg#info'));
    assert.ok(!html.includes('🎲'));
    assert.ok(!html.includes('💰'));
});

runTest('カード詳細と建設ボタンは説明文と分類をescapeする', () => {
    const { context } = loadUiRuntime();
    const card = {
        name: '<img src=x onerror=alert(1)>',
        color: 'green" onclick="alert(1)',
        category: '<script>alert(1)</script>',
        cost: 1,
        diceNums: [1],
        income: '<b>9</b>',
        effect: 'unknown-effect',
    };

    const buttonHtml = context.renderBuildCardButton(card, 1, true);
    const detail = context.buildCardDetailContent(card);

    assert.ok(buttonHtml.includes('card-color-blue'));
    assert.ok(!buttonHtml.includes('onclick="alert(1)'));
    assert.ok(buttonHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(buttonHtml.includes('+&lt;b&gt;9&lt;/b&gt;コイン'));
    assert.ok(!buttonHtml.includes('<script>alert(1)</script>'));
    assert.ok(buttonHtml.includes('data-category="&lt;script&gt;alert(1)&lt;/script&gt;"'));
    assert.ok(!buttonHtml.includes('+<b>9</b>コイン'));
    assert.ok(detail.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(detail.html.includes('+&lt;b&gt;9&lt;/b&gt;コイン'));
    assert.ok(!detail.html.includes('<script>alert(1)</script>'));
    assert.ok(!detail.html.includes('+<b>9</b>コイン'));
});

runTest('公式オプション市場は公開種類数・山札警告・補充履歴を表示する', () => {
    const { context } = loadUiRuntime();
    assert.strictEqual(context.UiBuildMenu.buildMarketStatusHtml(
        { mode: 'standard', deck: [] }, { A: 1 }
    ), '');
    const html = context.UiBuildMenu.buildMarketStatusHtml(
        { mode: 'ten-type', deck: ['A', 'B', 'C'], revealedCardCount: 9,
            totalsComplete: true, refillHistory: [
            { sequence: 1, turnCount: 12, playerIndex: 0, cardNames: ['A', 'A', '<B>'] },
        ] },
        { A: 2, B: 1, C: 0 },
        [{ name: '<Alice>' }]
    );
    assert.ok(html.includes('公開2種類'));
    assert.ok(html.includes('山札3枚'));
    assert.ok(html.includes('残りわずか'));
    assert.ok(html.includes('補充履歴（1件）'));
    assert.ok(html.includes('A×2、&lt;B&gt;'));
    assert.ok(html.includes('13ターン目・&lt;Alice&gt;の建設後'));
    const sameName = context.UiBuildMenu.buildMarketStatusHtml({
        mode: 'ten-type', deck: [], refillHistory: [{ playerIndex: 1, cardNames: ['A'] }],
    }, { A: 1 }, [{ name: '街' }, { name: '街' }]);
    assert.ok(sameName.includes('席2 · 街の建設後'));
    assert.ok(html.includes('class="market-deck-gauge"'));
    assert.ok(html.includes('style="width:75%"'));
    assert.ok(html.includes('class="market-status-icon"'));
    assert.ok(html.includes('icons/interface-ui.svg#market'));
    assert.ok(html.includes('class="market-status-emoji"'));
    assert.ok(!html.includes('<B>'));
    assert.ok(!html.includes('role="status"'), '頻繁な再描画をlive通知しない');
});

runTest('補充された建設カードだけ一時強調badgeを持つ', () => {
    const { context } = loadUiRuntime();
    const card = { name: 'パン屋', color: 'green', category: '小施設', cost: 1,
        diceNums: [2, 3], income: 1, effect: 'bakery' };
    const highlighted = context.UiBuildMenu.renderBuildCardButton({
        card, stock: 2, canBuildThis: true, highlighted: true,
        escapeHtml: context.escapeHtml, getEffectText: () => '効果',
    });
    const normal = context.UiBuildMenu.renderBuildCardButton({
        card, stock: 2, canBuildThis: true, highlighted: false,
        escapeHtml: context.escapeHtml, getEffectText: () => '効果',
    });
    assert.ok(highlighted.includes('market-refill-highlight'));
    assert.ok(highlighted.includes('market-refill-badge">補充'));
    assert.ok(!normal.includes('market-refill-highlight'));
});

runTest('ランドマーク詳細と建設ボタンは説明文をescapeする', () => {
    const { context } = loadUiRuntime();
    const originalEffect = vm.runInContext("Player._LANDMARK_DEFS.find(def => def.name === '駅').effect", context);
    vm.runInContext("Player._LANDMARK_DEFS.find(def => def.name === '駅').effect = '<img src=x onerror=alert(1)>サイコロ'", context);
    try {
        const buttonHtml = context.renderLandmarkBuildButton('駅', false, 4, true);
        const detail = context.buildLandmarkDetailContent('駅');

        assert.ok(buttonHtml.includes('&lt;img src=x onerror=alert(1)&gt;サイコロ'));
        assert.ok(detail.html.includes('&lt;img src=x onerror=alert(1)&gt;サイコロ'));
        assert.ok(!buttonHtml.includes('<img src=x onerror=alert(1)>'));
        assert.ok(!detail.html.includes('<img src=x onerror=alert(1)>'));
    } finally {
        vm.runInContext("Player._LANDMARK_DEFS.find(def => def.name === '駅').effect = " + JSON.stringify(originalEffect), context);
    }
});

runTest('renderLandmarkBuildButton は建設済みランドマーク表示を生成する', () => {
    const { context } = loadUiRuntime();

    const html = context.renderLandmarkBuildButton('駅', true, 4, false);

    assert.ok(html.includes('card-color-landmark'));
    assert.ok(html.includes('data-action="buildLandmark"'));
    assert.ok(html.includes('aria-label="駅の詳細を開く"'));
    assert.ok(html.includes('data-landmark-name="駅"'));
    assert.ok(!html.includes('onBuildLandmark('));
    assert.ok(html.includes('class="card-built-emoji"'));
    assert.ok(!html.includes('建設コスト、コイン'));
    assert.ok(html.includes('>済</span>'));
    assert.ok(html.includes('class="card-built-icon"'));
    assert.ok(html.includes('icons/interface-ui.svg#check'));
    assert.ok(html.includes('class="card-detail-icon"'));
    assert.ok(html.includes('disabled'));
});

runTest('未建設ランドマークの価格もカード共通のコイン記号を使う', () => {
    const { context } = loadUiRuntime();
    const html = context.renderLandmarkBuildButton('駅', false, 4, true);

    assert.ok(html.includes('class="card-coin-mark"'));
    assert.ok(html.includes('建設コスト、コイン'));
    assert.ok(html.includes('>4</span>'));
    assert.ok(!html.includes('💰'));
});

runTest('広場の市場は広い画面でも自動建設可filterを使い手動選択を維持する', () => {
    const { context, elements } = loadUiRuntime();
    context.document.documentElement = { dataset: { design: 'plaza' } };
    context.window = { matchMedia: () => ({ matches: false }) };
    const player = { coins: 10, landmarks: {}, countCardIncludingDormant() { return 0; } };
    context.GameManager = { allowedActionsFor: () => new Set(['buildCard']) };
    context.game = {
        phase: 'build', currentPlayerIndex: 0, builtThisTurn: false, pendingRenovation: 0,
        currentPlayer() { return player; },
    };
    context.cpuPlayers = [null];
    context.renderBuildMenu();
    assert.match(elements.buildMenu.innerHTML, /data-card-filter="affordable"[^>]+aria-pressed="true"/);
    context.setCardFilter('blue');
    context.renderBuildMenu();
    assert.match(elements.buildMenu.innerHTML, /data-card-filter="blue"[^>]+aria-pressed="true"/);
    assert.match(elements.buildMenu.innerHTML, /data-card-filter="affordable"[^>]+aria-pressed="false"/);
});

runTest('建設shortcutとfocusは卓上市場のDOM欠落時に通常の市場へ戻る', () => {
    const { context, elements } = loadUiRuntime();
    const doc = context.document;
    doc.documentElement = { dataset: { design: 'cardboard' } };
    const lookup = doc.getElementById;
    elements.buildMenu = makeElement({ scrollIntoView() {} });
    doc.getElementById = id => id === 'cardboardMarket' ? null : lookup(id);
    context.renderBuildShortcut(true);
    assert.strictEqual(elements.btnBuildShortcut.getAttribute('aria-controls'), 'buildMenu');
    assert.strictEqual(elements.btnBuildShortcut.getAttribute('aria-haspopup'), 'false');
    assert.strictEqual(context.focusBuildMenu(), true);
    assert.strictEqual(elements.buildMenu.focused, true);
});
