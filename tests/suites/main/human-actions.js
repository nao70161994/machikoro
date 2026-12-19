const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadMainRuntime } = require('../../helpers/main-runtime');

runTest('main checkAutoSkip は建設不能時に nextTurn を送信する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    game.builtThisTurn = false;
    game.pendingRenovation = 0;
    game.currentPlayer().coins = 0;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.isOnlineGame = false;
    rt.myPlayerIndex = 0;

    rt.checkAutoSkip();
    rt.__test.flushTimeouts();

    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.deepStrictEqual(rt.__test.sentActions, []);
    assert.strictEqual(rt.__test.getAutoSkipPending(), false);
});

runTest('main checkAutoSkip は無効化ランドマークしか残っていない場合も自動終了する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    game.currentPlayer().coins = 10;
    game.currentPlayer().landmarks.駅 = false;
    game.currentPlayer().landmarks.空港 = false;
    rt.enabledLandmarks = new Set();
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);

    rt.checkAutoSkip();
    rt.__test.flushTimeouts();

    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main checkAutoSkip は予約後にオンライン手番が変わったら送信しない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    game.builtThisTurn = false;
    game.pendingRenovation = 0;
    game.currentPlayer().coins = 0;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.isOnlineGame = true;
    rt.myPlayerIndex = 0;

    rt.checkAutoSkip();
    game.currentPlayerIndex = 1;
    rt.__test.flushTimeouts();

    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.deepStrictEqual(rt.__test.sentActions, []);
    assert.strictEqual(rt.__test.getAutoSkipPending(), false);
});

runTest('main onSelectDiceCount は遅延中にオンライン手番が変わったら送信しない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.isOnlineGame = true;
    rt.myPlayerIndex = 0;

    rt.onSelectDiceCount(false);
    game.currentPlayerIndex = 1;
    rt.__test.flushTimeouts();

    assert.strictEqual(game.selectedDice, undefined);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main は画面復帰時に期限切れのdice選択を一度だけ完了する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    let selectCalls = 0;
    const originalSelectDiceCount = game.selectDiceCount.bind(game);
    game.selectDiceCount = (...args) => {
        selectCalls++;
        originalSelectDiceCount(...args);
    };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);

    rt.onSelectDiceCount(false);
    rt.__test.expireDelayedHumanAction();
    rt.__test.eventHandlers['document:visibilitychange']();
    rt.__test.eventHandlers.pageshow();
    rt.__test.flushTimeouts();

    assert.strictEqual(selectCalls, 1);
    assert.strictEqual(rt.__test.getDelayedHumanActionPending(), false);
    assert.strictEqual(game.selectedDice.useTwo, false);
});

runTest('main は画面復帰時に期限切れのrollを一度だけ完了する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.ROLL;
    let rollCalls = 0;
    game.rollDice = () => { rollCalls++; };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);

    rt.onRoll();
    rt.__test.expireDelayedHumanAction();
    rt.__test.eventHandlers.pageshow();
    rt.__test.eventHandlers['document:visibilitychange']();
    rt.__test.flushTimeouts();

    assert.strictEqual(rollCalls, 1);
    assert.strictEqual(rt.__test.getDelayedHumanActionPending(), false);
});

runTest('main は期限前の連続した画面復帰でdice選択を再予約して二重実行しない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    let selectCalls = 0;
    game.selectDiceCount = () => { selectCalls++; };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);

    rt.onSelectDiceCount(true);
    rt.__test.eventHandlers['document:visibilitychange']();
    rt.__test.eventHandlers.pageshow();
    rt.__test.flushTimeouts();

    assert.strictEqual(selectCalls, 1);
    assert.strictEqual(rt.__test.getDelayedHumanActionPending(), false);
});

runTest('main は画面復帰時にdice選択の手番が変わっていたら遅延操作を破棄する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    let selectCalls = 0;
    game.selectDiceCount = () => { selectCalls++; };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);

    rt.onSelectDiceCount(false);
    game.currentPlayerIndex = 1;
    rt.__test.eventHandlers.pageshow();
    rt.__test.flushTimeouts();

    assert.strictEqual(selectCalls, 0);
    assert.strictEqual(rt.__test.getDelayedHumanActionPending(), false);
});

runTest('main init は遅延中のdice選択callbackを無効化する', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.SELECT_DICE;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.isOnlineGame = true;
    rt.myPlayerIndex = 0;

    rt.onSelectDiceCount(false);
    rt.isOnlineGame = false;
    rt.init(2);
    rt.__test.flushTimeouts();

    assert.deepStrictEqual(rt.__test.sentActions, []);
    assert.strictEqual(rt.__test.getGame().selectedDice, undefined);
});

runTest('main onReroll は phase が変わっていたら送信しない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.isOnlineGame = true;
    rt.myPlayerIndex = 0;

    rt.onReroll();

    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main onBuildCard はconfirm後に phase が変わったら送信しない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    game.currentPlayer().coins = 3;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.isOnlineGame = true;
    rt.myPlayerIndex = 0;
    rt.SHOP_STOCK['麦畑'] = 6;
    rt.beforeConfirm = () => {
        game.phase = rt.GAME_PHASES.ROLL;
    };

    rt.onBuildCard('麦畑');

    assert.strictEqual(game.builtCard, undefined);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main onBuildCard はconfirm後にオンライン手番が変わったら送信しない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    game.currentPlayer().coins = 3;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.isOnlineGame = true;
    rt.myPlayerIndex = 0;
    rt.SHOP_STOCK['麦畑'] = 6;
    rt.beforeConfirm = () => {
        game.currentPlayerIndex = 1;
    };

    rt.onBuildCard('麦畑');

    assert.strictEqual(game.builtCard, undefined);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main onSkip はオンラインで自分の手番でなければローカル適用しない', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    game.currentPlayerIndex = 1;
    game.players[1].landmarks.空港 = false;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.isOnlineGame = true;
    rt.myPlayerIndex = 0;

    rt.onSkip();

    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.deepStrictEqual(rt.__test.sentActions, []);
});

runTest('main delegated/static UI handler は重複登録しない', () => {
    const rt = loadMainRuntime();
    const documentHandlerCounts = () => Object.fromEntries(
        Object.entries(rt.__test.eventAddCounts).filter(([key]) => key.startsWith('document:'))
    );
    assert.deepStrictEqual(documentHandlerCounts(), {
        'document:click': 1,
        'document:input': 1,
        'document:change': 1,
        'document:keydown': 1,
        'document:visibilitychange': 1,
    });

    rt.bindStaticUiHandlers();
    rt.bindDelegatedUiHandlers();

    assert.deepStrictEqual(documentHandlerCounts(), {
        'document:click': 1,
        'document:input': 1,
        'document:change': 1,
        'document:keydown': 1,
        'document:visibilitychange': 1,
    });
});

runTest('main static UI handler は data-ui-action/input/change を処理する', () => {
    const rt = loadMainRuntime();

    rt.__test.eventHandlers['document:click']({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { uiAction: 'changeCount', delta: '1' },
            closest() { return this; },
        },
    });
    assert.strictEqual(rt.__test.getSelectedCount(), 3);

    rt.__test.eventHandlers['document:input']({
        target: {
            value: '100',
            dataset: { uiInput: 'cpuSpeed' },
            closest() { return this; },
        },
    });
    assert.strictEqual(rt.__test.elements.speedLabel.textContent, '超高速');

    rt.__test.eventHandlers['document:change']({
        target: {
            checked: false,
            dataset: { uiChange: 'toggleTutorialEnabled' },
            closest() { return this; },
        },
    });
    assert.strictEqual(rt.localStorage.getItem('tutorialEnabled'), 'false');

    rt.__test.setPlayerSettings([{ type: 'human', difficulty: 'normal', name: 'Alice' }]);
    rt.__test.eventHandlers['document:change']({
        target: {
            value: 'strong',
            dataset: { uiChange: 'localPlayerType', playerIndex: '0' },
            closest() { return this; },
        },
    });
    assert.strictEqual(rt.__test.getPlayerSettings()[0].type, 'cpu');
    assert.strictEqual(rt.__test.getPlayerSettings()[0].difficulty, 'strong');

    rt.__test.eventHandlers['document:input']({
        target: {
            value: '新名',
            dataset: { uiInput: 'localPlayerName', playerIndex: '0' },
            closest() { return this; },
        },
    });
    assert.strictEqual(rt.__test.getPlayerSettings()[0].name, '新名');
});

runTest('main local player type変更は10人の同じselectへfocusを維持する', () => {
    const rt = loadMainRuntime();
    let focusOptions = null;
    let requestedSelector = '';
    const replacement = makeElement({
        focus(options) { focusOptions = options; },
    });
    rt.__test.elements.playerSettings.querySelector = selector => {
        requestedSelector = selector;
        return replacement;
    };
    rt.__test.setSelectedCount(10);
    rt.__test.setPlayerSettings(Array.from({ length: 10 }, (_, index) => ({
        type: 'human', difficulty: 'normal', name: `P${index + 1}`,
    })));

    rt.__test.eventHandlers['document:change']({
        target: {
            value: 'expert',
            dataset: { uiChange: 'localPlayerType', playerIndex: '5' },
            closest() { return this; },
        },
    });

    assert.strictEqual(rt.__test.getPlayerSettings()[5].type, 'cpu');
    assert.strictEqual(rt.__test.getPlayerSettings()[5].difficulty, 'expert');
    assert.ok(requestedSelector.includes('data-player-index="5"'));
    assert.strictEqual(focusOptions.preventScroll, true);
});

runTest('main static UI handler は role button の Enter/Space を処理する', () => {
    const rt = loadMainRuntime();
    let prevented = false;
    rt.__test.eventHandlers['document:keydown']({
        key: 'Enter',
        preventDefault() { prevented = true; },
        target: {
            disabled: false,
            dataset: { uiAction: 'changeCount', delta: '1' },
            getAttribute(name) { return name === 'role' ? 'button' : null; },
            closest() { return this; },
        },
    });

    assert.strictEqual(prevented, true);
    assert.strictEqual(rt.__test.getSelectedCount(), 3);
});

runTest('main delegated handler は dice choice action を呼ぶ', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.HARBOR_CHOICE;
    game.lastDiceResult = 8;
    let resolvedBonus = null;
    game.resolveHarbor = (useBonus) => { resolvedBonus = useBonus; };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);

    rt.__test.eventHandlers['diceChoose:click']({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'resolveHarbor', useBonus: 'true' },
            closest() { return this; },
        },
    });

    assert.strictEqual(resolvedBonus, true);
});

runTest('main delegated handler は Business Center chip 選択を hidden input へ反映する', () => {
    const rt = loadMainRuntime();
    const removed = [];
    const added = [];
    const ariaUpdates = [];
    const sibling = {
        classList: { remove(value) { removed.push(value); } },
        setAttribute(name, value) { ariaUpdates.push({ target: 'sibling', name, value }); },
    };
    const button = {
        disabled: false,
        dataset: { action: 'selectBusinessCard', idx: '2', inputId: 'myCardSelect' },
        classList: { add(value) { added.push(value); } },
        setAttribute(name, value) { ariaUpdates.push({ target: 'button', name, value }); },
        closest(selector) {
            if (selector === '[data-action]') return this;
            if (selector === '.bc-chip-group') return { querySelectorAll() { return [sibling]; } };
            return null;
        },
    };
    rt.__test.elements.myCardSelect = { value: '0' };

    rt.__test.eventHandlers['pendingMenu:click']({ preventDefault() {}, target: button });

    assert.deepStrictEqual(removed, ['selected']);
    assert.deepStrictEqual(added, ['selected']);
    assert.deepStrictEqual(ariaUpdates, [
        { target: 'sibling', name: 'aria-pressed', value: 'false' },
        { target: 'button', name: 'aria-pressed', value: 'true' },
    ]);
    assert.strictEqual(rt.__test.elements.myCardSelect.value, '2');
});

runTest('main delegated handler は data-action から pending action を呼ぶ', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.PENDING;
    game.pendingTV = 1;
    let resolvedTarget = null;
    game.resolveTV = (targetIndex) => { resolvedTarget = targetIndex; };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);

    rt.__test.eventHandlers['pendingMenu:click']({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'resolveTV', targetIndex: '1' },
            closest() { return this; },
        },
    });

    assert.strictEqual(resolvedTarget, 1);
});

runTest('main delegated handler は build menu action を呼ぶ', () => {
    const rt = loadMainRuntime();
    const game = new rt.GameManager(2);
    game.phase = rt.GAME_PHASES.BUILD;
    game.currentPlayer().coins = 10;
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    rt.__test.getShopStock()['麦畑'] = 6;

    rt.__test.eventHandlers['buildMenu:click']({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'buildCard', cardName: '麦畑' },
            closest() { return this; },
        },
    });

    assert.strictEqual(game.builtCard, '麦畑');
});
