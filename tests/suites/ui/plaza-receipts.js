const assert = require('assert');
const vm = require('vm');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

runTest('広場ログのcameraは完全一致した番号playerだけへ移動する', () => {
    const { context } = loadUiRuntime();
    context.window = { setTimeout: context.setTimeout, clearTimeout: context.clearTimeout };
    context.document.documentElement = { dataset: { design: 'plaza' } };
    const focused = [];
    context.PlazaField = { focusTarget: index => focused.push(index) };
    context.game = { players: [{ name: 'CPU（普通）・1' }, { name: 'CPU（普通）・10' }] };
    context.highlightLogEntry('CPU（普通）・10', '', '', 'CPU（普通）・10の麦畑発動');
    assert.deepStrictEqual(focused, [1]);
    context.game = { players: [{ name: 'CPU（普通）' }, { name: 'CPU（普通）' }] };
    context.highlightLogEntry('CPU（普通）', '', '', 'CPU（普通）の麦畑発動');
    assert.deepStrictEqual(focused, [1]);
});

runTest('手番の実収支はroll開始から建設込みで追跡し途中復元やreplayで推測しない', () => {
    const { context } = loadUiRuntime();
    const session = [];
    const game = { phase: 'roll', turnCount: 1, currentPlayerIndex: 0,
        players: [{ name: 'Alice', coins: 3 }] };
    assert.strictEqual(context.captureTurnCoinBalance(game, session, false).net, 0);
    game.phase = 'build';
    game.players[0].coins = 8;
    assert.strictEqual(context.captureTurnCoinBalance(game, session, false).net, 5);
    game.players[0].coins = 4;
    assert.strictEqual(context.captureTurnCoinBalance(game, session, false).net, 1);
    assert.strictEqual(context.captureTurnCoinBalance(game, [], false), null);
    assert.strictEqual(context.captureTurnCoinBalance(game, session, true), null);
    assert.strictEqual(context.captureTurnCoinBalance(game, session, false), null);
    game.turnCount++;
    game.phase = 'roll';
    assert.strictEqual(context.captureTurnCoinBalance(game, session, false).net, 0);
});

runTest('電波塔から港へ選択が続いても収支は確定後にだけ手番外の分まで表示する', () => {
    const { GameManager, GAME_PHASES, createCardByName } = loadGameRuntime();
    const { context, elements } = loadUiRuntime({ globals: {
        GAME_PHASES,
        GameCoinTransaction: require('../../../js/gameCoinTransaction'),
        UiTurnEvents: require('../../../js/uiTurnEvents'),
        UiTurnReceipt: require('../../../js/uiTurnReceipt'),
    } });
    const game = context.game = new GameManager(2);
    elements.plazaDiceReceipt = makeElement({ querySelector: () => null, contains: () => false });
    const names = vm.runInContext('LANDMARK_NAMES', context);
    for (const landmark of [names.STATION, names.RADIO_TOWER, names.HARBOR]) game.currentPlayer().landmarks[landmark] = true;
    game.players.forEach(player => { player.cards = [createCardByName('リンゴ園')]; });
    context.renderLog();
    game.rollDice();
    game.selectDiceCount(true, 5, 5);
    context.renderLog();
    assert.match(elements.plazaDiceReceipt.innerHTML, /収支未確定（振り直し確認中）/u);
    assert.doesNotMatch(elements.plazaRecentEvents.innerHTML, /この手番/u);
    game.skipReroll();
    context.renderLog();
    assert.match(elements.plazaDiceReceipt.innerHTML, /収支未確定（港の選択中）/u);
    assert.doesNotMatch(elements.plazaRecentEvents.innerHTML, /この手番/u);
    game.resolveHarbor(false);
    context.renderLog();
    assert.doesNotMatch(elements.plazaDiceReceipt.innerHTML, /収支未確定/u);
    assert.match(elements.plazaDiceReceipt.innerHTML, /data-seat-label="席2・"[^>]*>[^<]*[+]3</u);
    assert.match(elements.plazaRecentEvents.innerHTML, /この手番: [+]3コイン/u);
});

runTest('広場の赤送金は受取施設と両者のHUD財布を強調し同名と復元を推測しない', () => {
    const { context, elements } = loadUiRuntime();
    context.document.documentElement = { dataset: { design: 'plaza' } };
    const wallets = [makeElement(), makeElement()];
    const cafe = makeElement();
    cafe.dataset = { townBuilding: 'card:カフェ' };
    elements.plazaPlayerHud = { querySelector(selector) {
        return wallets[Number(selector.match(/index="(\d+)"/)[1])];
    } };
    const panels = [
        { querySelectorAll: () => [], querySelector: () => null },
        { querySelectorAll: () => [cafe], querySelector: () => null },
    ];
    const container = { querySelector: selector => panels[Number(selector.slice(-1))] };
    const session = [];
    const game = { players: [{ name: 'Alice' }, { name: 'Bob' }],
        currentPlayerIndex: 0, turnCount: 1, log: [] };
    context.animateTownCoinEvents(container, game, session, false);
    game.log.push({ type: 'lose', message: '💸 Bobのカフェ発動 → 2コイン獲得' });
    context.animateTownCoinEvents(container, game, session, false);
    assert.ok(cafe.classList.contains('town-income-pulse'));
    assert.ok(wallets[1].classList.contains('town-income-pulse'));
    assert.ok(wallets[0].classList.contains('town-payment-pulse'));
    const timers = context.timeoutDelays.length;
    context.animateTownCoinEvents(container, game, session, false);
    assert.strictEqual(context.timeoutDelays.length, timers);
    game.log.push({ type: 'gain', message: '🏪 パン屋発動 → +1コイン' });
    context.animateTownCoinEvents(container, game, session, true);
    context.animateTownCoinEvents(container, game, session, false);
    assert.strictEqual(context.timeoutDelays.length, timers);
    game.players[0].name = 'Bob';
    game.log.push({ type: 'lose', message: '💸 Bobのカフェ発動 → 1コイン獲得' });
    context.animateTownCoinEvents(container, game, session, false);
    assert.strictEqual(context.timeoutDelays.length, timers);
});

runTest('広場の森林6枚は一つの+6表示に集約し飛行数と可視境界を守る', () => {
    const { context, elements } = loadUiRuntime();
    context.document.documentElement = { dataset: { design: 'plaza' } };
    context.window = { innerWidth: 390, innerHeight: 844, matchMedia: () => ({ matches: false }) };
    const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
    const wallet = makeElement({ getBoundingClientRect: () => rect(20, 40, 80, 20) });
    const forest = makeElement({ dataset: { townBuilding: 'card:森林' },
        getBoundingClientRect: () => rect(120, 300, 60, 40) });
    elements.plazaPlayerHud = { getBoundingClientRect: () => rect(0, 20, 390, 100), querySelector: () => wallet };
    elements.plazaViewport = { getBoundingClientRect: () => rect(0, 120, 390, 600) };
    const markers = [];
    context.document.createElement = () => makeElement({ style: { setProperty() {} }, remove() { this.removed = true; } });
    context.document.body.appendChild = marker => markers.push(marker);
    const container = { querySelector: () => ({ querySelectorAll: () => [forest], querySelector: () => null }) };
    const game = { players: [{ name: 'Alice' }], currentPlayerIndex: 0, turnCount: 2, log: [] };
    const session = [];
    context.animateTownCoinEvents(container, game, session, false);
    game.log = Array.from({ length: 6 }, () => ({ type: 'gain', message: '🌾 Aliceの森林発動 → +1コイン' }));
    context.animateTownCoinEvents(container, game, session, false);
    assert.strictEqual(markers.length, 1);
    assert.strictEqual(markers[0].textContent, '+6');
    assert.ok(!markers[0].className.includes('plaza-coin-static'));
    context.animateTownCoinEvents(container, game, session, false);
    assert.strictEqual(markers.length, 1);
    for (let index = 0; index < 10; index++) context.showTownCoinAmount(forest, wallet, 1, false);
    assert.strictEqual(markers.length, 6);
    context.clearTownCoinEffects();
    assert.ok(markers.every(marker => marker.removed));
    forest.getBoundingClientRect = () => rect(-1000, 300, 60, 40);
    context.showTownCoinAmount(forest, wallet, 2, false);
    assert.ok(markers.at(-1).className.includes('plaza-coin-static'));
    context.clearTownCoinEffects();
    wallet.getBoundingClientRect = () => rect(500, 40, 80, 20);
    const count = markers.length;
    context.showTownCoinAmount(forest, wallet, 2, false);
    assert.strictEqual(markers.length, count);
    wallet.getBoundingClientRect = () => rect(20, 40, 80, 20);
    forest.getBoundingClientRect = () => rect(120, 300, 60, 40);
    wallet.closest = () => ({ getBoundingClientRect: () => rect(0, 0, 0, 0) });
    const fallbackCount = markers.length;
    context.showTownCoinAmount(forest, wallet, 2, false);
    assert.strictEqual(markers.length, fallbackCount + 1);
    assert.strictEqual(markers.at(-1).textContent, '+2');
    context.clearTownCoinEffects();
    wallet.closest = () => ({ getBoundingClientRect: () => rect(120, 20, 270, 100) });
    const clippedCount = markers.length;
    context.showTownCoinAmount(forest, wallet, 2, false);
    assert.strictEqual(markers.length, clippedCount);
    wallet.closest = () => null;
    context.window.matchMedia = () => ({ matches: true });
    context.showTownCoinAmount(forest, wallet, 3, false);
    assert.ok(markers.at(-1).className.includes('plaza-coin-static'));
    game.log = [];
    context.animateTownCoinEvents(container, game, session, false);
    assert.ok(markers.every(marker => marker.removed));
});

runTest('広場収支cacheは同長の実振り直しログとsnapshot置換と端更新で失効し純表示では再利用する', () => {
    const { context } = loadUiRuntime();
    const { GameManager, createCardByName, GAME_PHASES, LOG_TYPES } = loadGameRuntime();
    const landmarkNames = vm.runInContext('LANDMARK_NAMES', context);
    const projection = require('../../../js/uiTurnEvents');
    let calls = 0;
    context.UiTurnEvents = { project(...args) { calls++; return projection.project(...args); } };
    const game = new GameManager(2);
    game.currentPlayerIndex = 0;
    game.players.forEach((player, index) => { player.name = `街${index + 1}`; player.coins = 30; player.cards = []; });
    game.players[0].cards = ['麦畑', '貸金業'].map(createCardByName);
    game.players[0].landmarks[landmarkNames.RADIO_TOWER] = true;
    game.log = [];
    game.addLog(LOG_TYPES.SYSTEM, `👤 ${game.currentPlayer().name}のターン`);
    game.rollDice(5);
    game.skipReroll();
    const originalLog = game.log;
    const originalLength = game.log.length;
    const first = context.plazaTurnEventsFor(game);
    assert.strictEqual(first.dice.base, 5);
    assert.strictEqual(context.plazaTurnEventsFor(game), first);
    assert.strictEqual(calls, 1);
    // Match the regression's actual GM reroll path with a controlled admission
    // phase; do not replace rollDice or generate a synthetic dice log.
    game.phase = GAME_PHASES.REROLL_CONFIRM;
    game.rerollDice(1);
    assert.strictEqual(game.log.length, originalLength);
    assert.notStrictEqual(game.log, originalLog);
    const rerolled = context.plazaTurnEventsFor(game);
    assert.notStrictEqual(rerolled, first);
    assert.strictEqual(rerolled.dice.base, 1);
    assert.strictEqual(rerolled.dice.rerolled, true);
    assert.strictEqual(calls, 2);
    assert.strictEqual(context.plazaTurnEventsFor(game), rerolled);
    // A recreated snapshot uses new entries and a new array of equal length.
    game.log = JSON.parse(JSON.stringify(game.log));
    const restored = context.plazaTurnEventsFor(game);
    assert.notStrictEqual(restored, rerolled);
    assert.strictEqual(restored.dice.base, 1);
    assert.strictEqual(calls, 3);
    const sameArray = game.log;
    game.log[game.log.length - 1] = { ...game.log.at(-1) };
    const replacedTail = context.plazaTurnEventsFor(game);
    assert.strictEqual(game.log, sameArray);
    assert.notStrictEqual(replacedTail, restored);
    assert.strictEqual(calls, 4);
    game.log[0] = { ...game.log[0] };
    const replacedHead = context.plazaTurnEventsFor(game);
    assert.notStrictEqual(replacedHead, replacedTail);
    assert.strictEqual(calls, 5, '同じ長さ/配列で先頭entryだけ替わる場合も失効');
    // Capped-log shift/push can preserve both array identity and total length.
    game.log.shift();
    game.log.push({ type: LOG_TYPES.SYSTEM, message: '表示用通知' });
    const capped = context.plazaTurnEventsFor(game);
    assert.strictEqual(game.log, sameArray);
    assert.strictEqual(game.log.length, originalLength);
    assert.notStrictEqual(capped, replacedHead);
    assert.strictEqual(calls, 6);
    assert.strictEqual(context.plazaTurnEventsFor(game), capped);
    assert.strictEqual(calls, 6);
    assert.notStrictEqual(context.plazaTurnEventsFor(game, 1000), capped);
    assert.strictEqual(calls, 7, '上限を含む従来cache keyも維持する');
});

runTest('広場の直近履歴は同一描画とログ追記でキーボードフォーカスを保つ', () => {
    const { context, elements } = loadUiRuntime();
    const { GameManager, LOG_TYPES } = loadGameRuntime();
    const game = context.game = new GameManager(2);
    game.addLog(LOG_TYPES.SYSTEM, '👤 空のターン');
    context.document.documentElement = { dataset: { design: 'plaza' } };
    const recent = elements.plazaRecentEvents = makeElement({ children: [] });
    const makeRow = () => {
        const row = makeElement({ textContent: '空のターン', focus() { context.document.activeElement = row; } });
        row.setAttribute('data-log-message', game.log[0].message);
        return row;
    };
    let markup = '';
    Object.defineProperty(recent, 'innerHTML', {
        get() { return markup; },
        set(value) {
            if (recent.contains(context.document.activeElement)) context.document.activeElement = null;
            markup = value;
            recent.children = [makeElement(), makeRow()];
        },
    });
    recent.contains = target => recent.children.includes(target);
    context.renderLog();
    const first = recent.children[1];
    first.focus();
    context.renderLog();
    assert.strictEqual(context.document.activeElement, first);
    game.addLog(LOG_TYPES.DICE, '🎲 3 が出ました');
    context.renderLog();
    assert.notStrictEqual(recent.children[1], first);
    assert.strictEqual(context.document.activeElement, recent.children[1]);
});

runTest('広場の手番収支は遊園地の追加手番で基準を更新し同名席を区別する', () => {
    const { context } = loadUiRuntime();
    const { GameManager, createCardByName } = loadGameRuntime();
    const game = new GameManager(2);
    const session = [];
    const balance = () => context.captureTurnCoinBalance(game, session, false);
    game.players.forEach(player => { player.name = '空'; });
    Object.assign(game.currentPlayer().landmarks, { 駅: true, 遊園地: true });
    const start = balance();
    game.rollDice();
    game.selectDiceCount(true, 3, 3);
    game.buildCard(createCardByName('カフェ'));
    assert.strictEqual(balance().net, -2);
    game.nextTurn();
    assert.strictEqual(game.currentPlayerIndex, 0);
    assert.strictEqual(balance().net, 0);
    assert.strictEqual(start.actor, '席1 · 空');
    game.rollDice();
    game.selectDiceCount(false, 2);
    assert.strictEqual(balance().net, 1);
});
