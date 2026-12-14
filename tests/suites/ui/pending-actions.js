const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

runTest('pending modalは表示遷移時だけ最初の操作へfocusし終了時にgameへ戻す', () => {
    const { context, elements } = loadUiRuntime();
    const firstAction = makeElement();
    let firstFocusCount = 0;
    firstAction.focus = () => {
        firstFocusCount++;
        context.document.activeElement = firstAction;
    };
    elements.pendingMenu.querySelector = selector =>
        selector === 'button:not([disabled]), select:not([disabled])' ? firstAction : null;
    elements.pendingMenu.contains = target => target === firstAction;
    elements.pendingModal.contains = target => target === firstAction;
    elements.status.focus = () => {
        elements.status.focused = true;
        context.document.activeElement = elements.status;
    };
    context.game = {
        currentPlayerIndex: 0,
        players: [{ name: 'Alice' }, { name: 'Bob' }],
    };
    context.cpuPlayers = [null, null];

    context.updatePendingModalContent(
        elements.pendingMenu,
        elements.pendingModal,
        '<button data-action="resolveTV">Bob</button>'
    );
    assert.strictEqual(firstFocusCount, 1);
    assert.strictEqual(context.document.activeElement, firstAction);

    context.updatePendingModalContent(
        elements.pendingMenu,
        elements.pendingModal,
        '<button data-action="resolveTV">Bob（3）</button>'
    );
    assert.strictEqual(firstFocusCount, 1);

    context.updatePendingModalContent(elements.pendingMenu, elements.pendingModal, '');
    assert.strictEqual(elements.status.focused, true);
    assert.strictEqual(context.document.activeElement, elements.status);
});

runTest('連続する追加効果は消えた操作を同じ選択肢か次の先頭へ戻し、外部のfocusを維持する', () => {
    const { context, elements } = loadUiRuntime();
    context.game = { currentPlayerIndex: 0, players: [{ name: 'Alice' }, { name: 'Bob' }] };
    const { document } = context;
    const { pendingMenu, pendingModal } = elements;
    let controls = [];
    const update = html => context.updatePendingModalContent(pendingMenu, pendingModal, html);
    pendingMenu.contains = element => controls.includes(element);
    pendingMenu.querySelector = () => controls[0];
    pendingMenu.querySelectorAll = () => controls;
    Object.defineProperty(pendingMenu, 'innerHTML', {
        set(html) {
            if (pendingMenu.contains(document.activeElement)) document.activeElement = document.body;
            controls = html ? html.split(',').map(landmarkName => ({
                dataset: { action: 'resolveRenovation', landmarkName },
                focus() { document.activeElement = this; },
            })) : [];
        },
    });
    update('港,駅,空港');
    controls[1].focus();
    update('港,空港,駅');
    assert.strictEqual(document.activeElement, controls[2]);
    update('港,空港');
    assert.strictEqual(document.activeElement, controls[0]);
    document.activeElement = elements.status;
    update('空港');
    assert.strictEqual(document.activeElement, elements.status);
    elements.cardDetailModal.style.display = 'flex';
    document.activeElement = elements.cardDetailModal;
    update('駅');
    assert.strictEqual(document.activeElement, elements.cardDetailModal);
});

runTest('pending modalはCPU・online replay・相手手番でfocusを奪わない', () => {
    const scenarios = [
        { cpuPlayers: [{ difficulty: 'strong' }, null] },
        { isReplaying: true },
        { isOnlineGame: true, myPlayerIndex: 1 },
    ];
    scenarios.forEach(scenario => {
        const { context, elements } = loadUiRuntime();
        const firstAction = makeElement();
        let focusCount = 0;
        firstAction.focus = () => { focusCount++; };
        elements.pendingMenu.querySelector = () => firstAction;
        context.game = {
            currentPlayerIndex: 0,
            players: [{ name: 'Alice' }, { name: 'Bob' }],
        };
        context.cpuPlayers = scenario.cpuPlayers || [null, null];
        if (scenario.isReplaying) {
            context.OnlineRuntimeState.runtime.setReplaying(true);
        }
        if (scenario.isOnlineGame) {
            context.OnlineRuntimeState.runtime.setOnline(true);
            context.OnlineRuntimeState.runtime.setPlayerIndexes({
                originalPlayerIndex: scenario.myPlayerIndex,
                playerIndex: scenario.myPlayerIndex,
            });
        }
        context.updatePendingModalContent(
            elements.pendingMenu,
            elements.pendingModal,
            '<button data-action="resolveTV">Bob</button>'
        );
        assert.strictEqual(focusCount, 0);
    });
});

runTest('updatePendingModalContent は再入とDOM欠落を安全に扱う', () => {
    const { context } = loadUiRuntime();
    const modal = makeElement();
    let writeCount = 0;
    let currentHtml = '';
    const el = makeElement();
    Object.defineProperty(el, 'innerHTML', {
        get() { return currentHtml; },
        set(value) {
            writeCount++;
            currentHtml = value;
            context.updatePendingModalContent(el, modal, '<p>recursive</p>');
        },
    });

    assert.strictEqual(context.updatePendingModalContent(null, modal, '<p>x</p>'), false);
    assert.strictEqual(context.updatePendingModalContent(el, null, '<p>x</p>'), false);
    assert.strictEqual(context.updatePendingModalContent(el, modal, '<p>x</p>'), true);
    assert.strictEqual(currentHtml, '<p>x</p>');
    assert.strictEqual(writeCount, 1);
    assert.strictEqual(modal.style.display, 'flex');

    assert.strictEqual(context.updatePendingModalContent(el, modal, ''), true);
    assert.strictEqual(currentHtml, '');
    assert.strictEqual(modal.style.display, 'none');
});

runTest('renderPending は allowedActionsFor の先頭pending actionだけを表示する', () => {
    const { context, elements } = loadUiRuntime();
    const makePlayer = (name, cardNames) => ({
        name,
        coins: 3,
        cards: cardNames.map(cardName => ({ name: cardName, color: 'blue' })),
        getMinorCards() { return this.cards; },
        isDormant() { return false; },
    });
    context.GameManager = {
        nextPendingActionFor() { return { action: 'resolveTV', field: 'pendingTV', count: 1 }; },
        allowedActionsFor(game) { return new Set(game.allowed || []); },
    };
    context.game = {
        phase: 'pending',
        currentPlayerIndex: 0,
        allowed: ['resolveBusiness'],
        pendingTV: 1,
        pendingBusiness: 1,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
        players: [makePlayer('Alice', ['麦畑']), makePlayer('Bob', ['牧場'])],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };

    context.renderPending();
    assert.strictEqual(elements.pendingModal.style.display, 'none');
    assert.strictEqual(elements.pendingModal.style.pointerEvents, '');
    assert.strictEqual(elements.pendingMenu.style.pointerEvents, '');
    assert.strictEqual(elements.pendingMenu.innerHTML, '');

    context.game.allowed = ['resolveTV'];
    elements.pendingModal.style.opacity = '0';
    elements.pendingModal.style.visibility = 'hidden';
    elements.pendingModal.style.pointerEvents = 'none';
    elements.pendingMenu.style.opacity = '0';
    elements.pendingMenu.style.visibility = 'hidden';
    elements.pendingMenu.style.pointerEvents = 'none';
    context.renderPending();
    assert.strictEqual(elements.pendingModal.style.display, 'flex');
    assert.strictEqual(elements.pendingModal.style.opacity, '1');
    assert.strictEqual(elements.pendingModal.style.visibility, 'visible');
    assert.strictEqual(elements.pendingModal.style.pointerEvents, 'auto');
    assert.strictEqual(elements.pendingMenu.style.opacity, '1');
    assert.strictEqual(elements.pendingMenu.style.visibility, 'visible');
    assert.strictEqual(elements.pendingMenu.style.pointerEvents, 'auto');
    assert.ok(elements.pendingMenu.innerHTML.includes('data-action="resolveTV"'));
    assert.ok(!elements.pendingMenu.innerHTML.includes('data-action="resolveBusiness"'));
});

runTest('renderPending は online input block 中に resolver を表示しない', () => {
    const { context, elements } = loadUiRuntime();
    const makePlayer = (name, cardNames) => ({
        name,
        coins: 3,
        cards: cardNames.map(cardName => ({ name: cardName, color: 'blue' })),
        getMinorCards() { return this.cards; },
        isDormant() { return false; },
    });
    context.GameManager = {
        nextPendingActionFor() { return { action: 'resolveTV', field: 'pendingTV', count: 1 }; },
        allowedActionsFor(game) { return new Set(game.allowed || []); },
    };
    context.game = {
        phase: 'pending',
        currentPlayerIndex: 0,
        allowed: ['resolveTV'],
        pendingTV: 1,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
        players: [makePlayer('Alice', ['麦畑']), makePlayer('Bob', ['牧場'])],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };
    context.cpuPlayers = [null, null];
    context.isOnlineGame = true;
    context.myPlayerIndex = 0;
    context.socket = { connected: true };

    context.renderPending();
    assert.strictEqual(elements.pendingModal.style.display, 'flex');
    assert.ok(elements.pendingMenu.innerHTML.includes('data-action="resolveTV"'));

    context.isReconnectingOnline = true;
    context.renderPending();
    assert.strictEqual(elements.pendingModal.style.display, 'none');
    assert.strictEqual(elements.pendingMenu.innerHTML, '');
});

runTest('renderPending は Business Center chip を data-action で描画する', () => {
    const { context, elements } = loadUiRuntime();
    const makePlayer = (name, cardNames) => ({
        name,
        coins: 3,
        cards: cardNames.map(cardName => ({ name: cardName, color: 'blue' })),
        getMinorCards() { return this.cards; },
        isDormant() { return false; },
    });
    context.game = {
        phase: 'pending',
        currentPlayerIndex: 0,
        pendingTV: 0,
        pendingBusiness: 1,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
        allowedActions() { return new Set(['resolveBusiness']); },
        players: [makePlayer('Alice', ['麦畑', 'パン屋']), makePlayer('Bob', ['牧場'])],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };

    context.renderPending();

    assert.strictEqual(elements.pendingModal.style.display, 'flex');
    assert.strictEqual(elements.pendingModal.style.pointerEvents, 'auto');
    assert.strictEqual(elements.pendingMenu.style.pointerEvents, 'auto');
    assert.ok(elements.pendingMenu.innerHTML.includes('data-action="selectBusinessCard"'));
    assert.ok(elements.pendingMenu.innerHTML.includes('data-input-id="myCardSelect"'));
    assert.ok(elements.pendingMenu.innerHTML.includes('data-input-id="theirCardSelect_1"'));
    assert.ok(elements.pendingMenu.innerHTML.includes('aria-pressed="true"'));
    assert.ok(elements.pendingMenu.innerHTML.includes('aria-pressed="false"'));
    assert.ok(!elements.pendingMenu.innerHTML.includes('bcSelectCard('));
});

runTest('Business Center helper は相手ごとのchipと交換buttonを組み立てる', () => {
    const { context } = loadUiRuntime();
    const player = {
        name: 'Bob',
        cards: [{ name: '牧場' }, { name: 'パン屋' }],
        getMinorCards() { return this.cards; },
        isDormant(card) { return card.name === 'パン屋'; },
    };

    const html = context.buildBusinessTargetExchangeHtml(player, 2);

    assert.ok(html.includes('id="theirCardSelect_2" value="0"'));
    assert.ok(html.includes('data-input-id="theirCardSelect_2"'));
    assert.ok(html.includes('data-action="selectBusinessCard"'));
    assert.ok(html.includes('data-action="resolveBusiness"'));
    assert.ok(html.includes('data-target-index="2"'));
    assert.ok(html.includes('パン屋 💤'));
    assert.ok(!html.includes('bcSelectCard('));
});

runTest('renderPending は pending queue の先頭panelだけを描画する', () => {
    const { context, elements } = loadUiRuntime();
    const makePlayer = (name, cardNames) => ({
        name,
        coins: 3,
        cards: cardNames.map(cardName => ({ name: cardName, color: 'blue' })),
        getMinorCards() { return this.cards; },
        isDormant() { return false; },
    });
    context.GameManager = {
        nextPendingActionFor() { return { action: 'resolveBusiness', field: 'pendingBusiness', count: 1 }; },
    };
    context.game = {
        phase: 'pending',
        currentPlayerIndex: 0,
        pendingTV: 1,
        pendingBusiness: 1,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
        allowedActions() { return new Set(['resolveBusiness']); },
        players: [makePlayer('Alice', ['麦畑']), makePlayer('Bob', ['牧場'])],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };

    context.renderPending();

    assert.ok(elements.pendingMenu.innerHTML.includes('data-action="resolveBusiness"'));
    assert.ok(!elements.pendingMenu.innerHTML.includes('data-action="resolveTV"'));
});

runTest('pendingMenuRendererSpecs は GameManager の pending action spec と同期する', () => {
    const { context } = loadUiRuntime();
    const gameRuntime = loadGameRuntime();
    const expected = gameRuntime.PENDING_ACTION_SPECS
        .map(spec => ({ field: spec.field, action: spec.action }))
        .concat([{
            field: gameRuntime.PENDING_IT_QUEUE_POLICY.field,
            action: gameRuntime.PENDING_IT_QUEUE_POLICY.action,
        }]);

    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(context.pendingMenuRendererSpecs())),
        JSON.parse(JSON.stringify(expected))
    );
});

runTest('buildPendingMenuHtml は pending 種別ごとのHTML生成と先頭pending gateを共有する', () => {
    const { context } = loadUiRuntime();
    const makePlayer = (name, cardNames) => ({
        name,
        coins: 3,
        cards: cardNames.map(cardName => ({ name: cardName, color: 'blue' })),
        landmarks: { 駅: true, 役所: true, 空港: false },
        itVentureCoins: 2,
        getMinorCards() { return this.cards; },
        isDormant() { return false; },
    });
    context.game = {
        phase: 'pending',
        currentPlayerIndex: 0,
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 1,
        pendingMover: 1,
        pendingRenovation: 1,
        pendingIT: true,
        players: [makePlayer('Alice', ['麦畑', 'パン屋']), makePlayer('Bob', ['牧場'])],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };

    const allHtml = context.buildPendingMenuHtml(context.game, new Set(['resolveCleaning', 'resolveMover', 'resolveRenovation', 'resolveIT']), null);
    assert.ok(allHtml.includes('data-action="resolveCleaning"'));
    assert.ok(allHtml.includes('data-action="resolveMover"'));
    assert.ok(allHtml.includes('data-action="resolveRenovation"'));
    assert.ok(allHtml.includes('data-action="resolveIT"'));
    assertOrder(allHtml, 'data-action="resolveCleaning"', 'data-action="resolveMover"', 'data-action="resolveRenovation"', 'data-action="resolveIT"');

    const moverOnlyHtml = context.buildPendingMenuHtml(
        context.game,
        new Set(['resolveCleaning', 'resolveMover', 'resolveRenovation', 'resolveIT']),
        { action: 'resolveMover', field: 'pendingMover', count: 1 }
    );
    assert.ok(moverOnlyHtml.includes('data-action="resolveMover"'));
    assert.ok(!moverOnlyHtml.includes('data-action="resolveCleaning"'));
    assert.ok(!moverOnlyHtml.includes('data-action="resolveRenovation"'));
    assert.ok(!moverOnlyHtml.includes('data-action="resolveIT"'));

    context.document.documentElement = { dataset: { design: 'sunset' } };
    context.game.pendingTV = 1;
    context.game.pendingBusiness = 1;
    const sunsetPendingHtml = context.buildPendingMenuHtml(context.game, new Set([
        'resolveTV', 'resolveBusiness', 'resolveCleaning', 'resolveMover', 'resolveRenovation', 'resolveIT',
    ]), null);
    assert.strictEqual((sunsetPendingHtml.match(/class="pending-facility-mark"/g) || []).length, 6);
    assert.ok(sunsetPendingHtml.includes('facility-art.svg#tv-station'));
    assert.ok(sunsetPendingHtml.includes('facility-art.svg#business-center'));
    assert.ok(sunsetPendingHtml.includes('facility-art.svg#cleaning'));
    assert.ok(sunsetPendingHtml.includes('facility-art.svg#mover'));
    assert.ok(sunsetPendingHtml.includes('facility-art.svg#remodel'));
    assert.ok(sunsetPendingHtml.includes('facility-art.svg#startup'));
    assert.ok(!/[📺🏢🧹🚚🔨💻]/u.test(sunsetPendingHtml));

    context.document.documentElement = { dataset: { design: 'classic' } };
    const classicPendingHtml = context.buildPendingMenuHtml(context.game, new Set([
        'resolveTV', 'resolveBusiness', 'resolveCleaning', 'resolveMover', 'resolveRenovation', 'resolveIT',
    ]), null);
    assert.ok(/[📺🏢🧹🚚🔨💻]/u.test(classicPendingHtml));
});

runTest('renderPending はテレビ局選択中に盤面確認ヒントを表示する', () => {
    const { context, elements } = loadUiRuntime();
    context.game = {
        currentPlayerIndex: 0,
        phase: 'pending',
        pendingTV: 1,
        pendingIT: false,
        pendingRenovation: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        allowedActions() { return new Set(['resolveTV']); },
        players: [
            { name: 'Alice', coins: 3 },
            { name: 'Bob', coins: 8 },
        ],
    };

    context.renderPending();

    assert.strictEqual(elements.pendingModal.style.display, 'flex');
    assert.ok(elements.pendingMenu.innerHTML.includes('盤面を見ながら選べます'));
    assert.ok(elements.pendingMenu.innerHTML.includes('Bob'));
    assert.ok(elements.pendingMenu.innerHTML.includes('data-action="resolveTV"'));
    assert.ok(elements.pendingMenu.innerHTML.includes('data-target-index="1"'));
    assert.ok(!elements.pendingMenu.innerHTML.includes('onResolveTV('));
});
