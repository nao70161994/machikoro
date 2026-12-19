const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');

runTest('renderPlayers は所持カードを色順と出目順で表示する', () => {
    const { context, elements } = loadUiRuntime();
    const cards = [
        context.createCardByName('高級フレンチ'),
        context.createCardByName('麦畑'),
        context.createCardByName('パン屋'),
        context.createCardByName('森林'),
        context.createCardByName('カフェ'),
    ];
    const player = {
        name: 'Alice',
        coins: 3,
        cards,
        dormantCards: [],
        itVentureCoins: 0,
        landmarks: { 駅: false, ショッピングモール: false, 遊園地: false, 電波塔: false, 港: false, 空港: false },
        isDormant(card) { return this.dormantCards.includes(card); },
    };
    context.game = {
        currentPlayerIndex: 0,
        players: [player],
    };
    context.cpuPlayers = [null];

    context.renderPlayers();

    const html = elements.players.innerHTML;
    assertOrder(html, '麦畑×1', '森林×1', 'パン屋×1');
    assertOrder(html, '青 麦畑×1', '青 森林×1', '緑 パン屋×1', '赤 カフェ×1');
    assertOrder(html, 'パン屋×1', 'カフェ×1', '高級フレンチ×1');
});

runTest('renderPlayers は playerSettings が短くても fallback で描画する', () => {
    const { context, elements } = loadUiRuntime();
    const cards = [context.createCardByName('麦畑')];
    const makePlayer = (name, isCPU = false) => ({
        name,
        isCPU,
        coins: 3,
        cards,
        dormantCards: [],
        itVentureCoins: 0,
        landmarks: { 駅: false, ショッピングモール: false, 遊園地: false, 電波塔: false, 港: false, 空港: false },
        isDormant(card) { return this.dormantCards.includes(card); },
    });
    context.game = {
        currentPlayerIndex: 0,
        players: [makePlayer('Alice'), makePlayer('CPU欠落', true)],
    };
    context.cpuPlayers = [null];
    context.playerSettings = [{ type: 'human', name: 'Alice' }];

    context.renderPlayers();

    const html = elements.players.innerHTML;
    assert.ok(html.includes('👤'));
    assert.ok(html.includes('🤖普'));
    assert.ok(html.includes('CPU欠落'));
    const trace = context.__machikoroFlowTrace.find(entry => entry.event === 'render-player-setting-fallback');
    assert.ok(trace);
    assert.strictEqual(trace.details.playerIndex, 1);
    assert.strictEqual(trace.details.fallbackType, 'cpu');
    assert.strictEqual(trace.details.fallbackDifficulty, 'normal');
});

runTest('renderPlayers は human の playerSettings 欠落時も落ちない', () => {
    const { context, elements } = loadUiRuntime();
    const player = {
        name: 'Human欠落',
        coins: 4,
        cards: [context.createCardByName('パン屋')],
        dormantCards: [],
        itVentureCoins: 0,
        landmarks: { 駅: false, ショッピングモール: false, 遊園地: false, 電波塔: false, 港: false, 空港: false },
        isDormant(card) { return this.dormantCards.includes(card); },
    };
    context.game = {
        currentPlayerIndex: 0,
        players: [player],
    };
    context.cpuPlayers = [];
    context.playerSettings = [];

    context.renderPlayers();

    assert.ok(elements.players.innerHTML.includes('👤'));
    assert.ok(elements.players.innerHTML.includes('Human欠落'));
    const trace = context.__machikoroFlowTrace.find(entry => entry.event === 'render-player-setting-fallback');
    assert.ok(trace);
    assert.strictEqual(trace.details.fallbackType, 'human');
    assert.strictEqual(trace.details.fallbackDifficulty, 'human');
});

runTest('街の発展段階は施設とランドマークを反映し独立した遠景を描く', () => {
    const townMenu = require('../../../js/uiBuildMenu');
    const card = { name: '麦畑', category: '農園' };
    const original = { cards: [card, card], landmarks: { 駅: false } };
    const quiet = townMenu.renderTownHtml(original, new Set(['駅']));
    assert.match(quiet, /data-town-stage="quiet"/);
    assert.match(quiet, /class="town-backdrop"/);
    assert.match(quiet, /class="town-backdrop-neighborhood"/);
    assert.match(quiet, /class="town-backdrop-city"/);
    assert.match(quiet, /class="town-backdrop-lamps"/);
    assert.strictEqual(original.cards.length, 2, '景観の描画はゲーム状態を変えない');
    const neighborhood = townMenu.renderTownHtml({ cards: [card, card, card], landmarks: {} });
    assert.match(neighborhood, /data-town-stage="neighborhood"/);
    const city = townMenu.renderTownHtml({ cards: Array(6).fill(card), landmarks: { 駅: true } }, new Set(['駅']));
    assert.match(city, /data-town-stage="city"/);
    const disabledLandmark = townMenu.renderTownHtml({ cards: Array(6).fill(card), landmarks: { 駅: true } });
    assert.match(disabledLandmark, /data-town-stage="neighborhood"/, '無効なランドマークは発展に数えない');
});

runTest('街景は購入した施設の種類と有効な完成ランドマークに連動し、取り消し後には戻る', () => {
    const townMenu = require('../../../js/uiBuildMenu');
    const cards = [{ name: '麦畑', category: '農園' }, { name: 'パン屋', category: '飲食店' }];
    const player = { cards, landmarks: { 駅: false, 港: false, 空港: false } };
    const before = townMenu.renderTownHtml(player, new Set(['駅', '港', '空港']));
    assert.match(before, /data-town-feature="gardens"/);
    assert.doesNotMatch(before, /data-town-feature="railway"|data-town-feature="waterfront"|data-town-feature="air-route"/);
    const developed = townMenu.renderTownHtml({ cards: [...cards, { name: 'チーズ工場', category: '工業' }], landmarks: { 駅: true, 港: true, 空港: true } }, new Set(['駅', '港', '空港']));
    for (const feature of ['works', 'railway', 'waterfront', 'air-route']) assert.match(developed, new RegExp(`data-town-feature="${feature}"`));
    assert.match(before, /data-town-road="2"/);
    assert.match(developed, /data-town-road="9"/);
    assert.strictEqual((before.match(/data-town-lamp=/g) || []).length, 1);
    assert.strictEqual((developed.match(/data-town-lamp=/g) || []).length, 4);
    assert.strictEqual(townMenu.renderTownHtml(player, new Set(['駅', '港', '空港'])), before, 'Undoで元の所持状態に戻れば景観も戻る');
    const disabled = townMenu.renderTownHtml({ cards, landmarks: { 駅: true, 港: true, 空港: true } });
    assert.doesNotMatch(disabled, /data-town-feature="railway"|data-town-feature="waterfront"|data-town-feature="air-route"/);
    assert.deepStrictEqual(player, { cards, landmarks: { 駅: false, 港: false, 空港: false } }, '描画は正本を変更しない');
});

runTest('にぎわい広場の街は今の手番に発動した施設と確認済み収支を示す', () => {
    const townMenu = require('../../../js/uiBuildMenu');
    const field = { cards: [{ name: '麦畑', category: '農園' }], landmarks: {} };
    const events = { activations: [
        { facility: true, subject: '麦畑', owner: 1, from: null, to: 1, amount: 3, count: 2, activation: 'roll-a' },
        { facility: true, subject: '麦畑', owner: 0, from: null, to: 0, amount: 9, count: 1, activation: 'roll-b' },
    ] };
    const html = townMenu.renderTownHtml(field, new Set(), { playerIndex: 1, events });
    assert.match(html, /plaza-town-building-activated/);
    assert.match(html, /data-town-activation-count="2" data-town-activation-net="3"/);
    assert.match(html, /発動2回 · \+3/);
    assert.doesNotMatch(townMenu.renderTownHtml(field, new Set(), { playerIndex: 2, events }), /plaza-town-building-activated/);
    assert.strictEqual(field.cards.length, 1, '発動表示はゲーム状態を変更しない');
});

runTest('各ランドマークの完成は固有の街景を残す', () => {
    const townMenu = require('../../../js/uiBuildMenu');
    for (const [name, feature] of [['駅', 'railway'], ['ショッピングモール', 'shopping-street'], ['遊園地', 'fairground'], ['電波塔', 'beacon'], ['港', 'waterfront'], ['空港', 'air-route']]) {
        const html = townMenu.renderTownHtml({ cards: [], landmarks: { [name]: true } }, new Set([name]));
        assert.match(html, new RegExp(`data-town-feature="${feature}"`), name);
    }
});

runTest('街の区画は単独施設の枚数表示を省き余剰種類を景色外に置く', () => {
    const menu = require('../../../js/uiBuildMenu');
    const wheat = { name: '麦畑', category: '農園' };
    const bakery = { name: 'パン屋', category: '飲食店' };
    const before = menu.renderTownHtml({ cards: [wheat, bakery], landmarks: {} });
    const after = menu.renderTownHtml({ cards: [wheat, bakery, wheat, { name: '牧場', category: '牧場' }], landmarks: {} });
    assert.doesNotMatch(before, /town-building-count/);
    assert.doesNotMatch(after, /town-building-count/);
    assert.strictEqual((after.match(/data-town-building="card:麦畑"/g) || []).length, 2);
    assert.match(after, /data-town-layout="districts"/);
    assert.match(after, /town-district-roads/);
    const dense = menu.renderTownHtml({ cards: Array.from({ length: 12 }, (_, index) => ({ name: `施設${index}`, category: '飲食店' })), landmarks: {} });
    assert.strictEqual((dense.match(/data-town-slot-facility=/g) || []).length, 8);
    assert.match(dense, /town-summary[^]*town-overflow">ほか4種[^]*<div class="town-street"/);
    assert.doesNotMatch(dense.slice(dense.indexOf('<div class="town-street"')), /town-overflow/);
    const enabled = new Set(['駅', '電波塔']);
    const station = menu.renderTownHtml({ cards: [], landmarks: { 駅: true, 電波塔: false } }, enabled);
    const tower = menu.renderTownHtml({ cards: [], landmarks: { 電波塔: true, 駅: true } }, enabled);
    const landmarkLot = html => html.match(/data-town-slot-landmark="0"[^>]+/)[0];
    assert.strictEqual(landmarkLot(station), landmarkLot(tower), 'ランドマーク区画は購入順に依存しない');
});

runTest('代表区画が埋まっても新しい購入は住宅と窓明かりを増やしUndoで戻る', () => {
    const menu = require('../../../js/uiBuildMenu');
    const player = count => ({ cards: Array.from({ length: count }, (_, index) => ({ name: `施設${index}`, category: '飲食店' })), landmarks: {} });
    const ninth = menu.renderTownHtml(player(9));
    const tenth = menu.renderTownHtml(player(10));
    assert.match(ninth, /data-town-population="1"/);
    assert.match(tenth, /data-town-population="2"/);
    assert.notStrictEqual(ninth, tenth);
    assert.strictEqual(menu.renderTownHtml(player(9)), ninth);
    assert.match(menu.renderTownHtml(player(38)), /data-town-population="30"/);
    assert.match(menu.renderTownHtml(player(1000)), /data-town-population="64"/);
});

runTest('序盤の重複購入は同種の複数区画と住宅の窓明かりになる', () => {
    const menu = require('../../../js/uiBuildMenu');
    const wheat = { name: '麦畑', category: '農園' };
    const bakery = { name: 'パン屋', category: '飲食店' };
    const render = cards => menu.renderTownHtml({ cards, landmarks: {} });
    const initial = render([wheat, bakery]);
    assert.match(initial, /data-town-population="0"/);
    const duplicated = render([wheat, wheat, wheat, wheat]);
    assert.match(duplicated, /data-town-population="3"/);
    assert.strictEqual((duplicated.match(/data-town-slot-facility=/g) || []).length, 4);
    const purchased = render([wheat, bakery, wheat]);
    assert.match(purchased, /data-town-population="1"/);
    assert.strictEqual(render([wheat, bakery]), initial, 'Undoで住宅と明かりも元へ戻る');
});

runTest('街の演出比較は純粋遷移の新playersを同じ対局として扱い保存復帰を初回扱いにする', () => {
    const { context } = loadUiRuntime();
    context.document.documentElement = { dataset: { design: 'sunset' } };
    context.cpuPlayers = [null, null];
    const player = count => ({ name: 'Alice', coins: 10, cards: Array.from({ length: count }, () => context.createCardByName('麦畑')), dormantCards: [], landmarks: {}, isDormant() { return false; } });
    const observed = [];
    context.animateNewTownBuildings = (_container, previous, current) => {
        observed.push({
            baseline: previous === null || previous === undefined,
            increased: Array.isArray(previous) && current.some((counts, index) => [...counts].some(([key, count]) => count > (previous[index]?.get(key) || 0))),
        });
    };
    const install = count => { context.game = { currentPlayerIndex: 0, turnCount: 1, players: [player(count), { ...player(1), name: 'Bob' }] }; context.renderPlayers(); };
    install(1);
    assert.deepStrictEqual(observed.pop(), { baseline: true, increased: false });
    install(2); // Authoritative local adoption replaces the entire game object.
    assert.deepStrictEqual(observed.pop(), { baseline: false, increased: true });
    install(2); // An equivalent rehydrated state must not create a purchase.
    assert.deepStrictEqual(observed.pop(), { baseline: false, increased: false });
    install(1); // Undo decreases ownership and cannot become a new arrival.
    assert.deepStrictEqual(observed.pop(), { baseline: false, increased: false });
    context.cpuPlayers = [null, null]; // Saved-game resume installs a session roster.
    install(3);
    assert.deepStrictEqual(observed.pop(), { baseline: true, increased: false });
});

runTest('オンライン復元の途中描画を購入扱いにせず復元後の新購入は演出する', () => {
    const { context } = loadUiRuntime();
    context.document.documentElement = { dataset: { design: 'sunset' } };
    context.cpuPlayers = [null, null];
    const player = count => ({ name: 'Alice', coins: 10, cards: Array.from({ length: count }, () => context.createCardByName('麦畑')), dormantCards: [], landmarks: {}, isDormant() { return false; } });
    const observed = [];
    context.animateNewTownBuildings = (_container, previous, current) => {
        observed.push(Array.isArray(previous) && current.some((counts, index) => [...counts].some(([key, count]) => count > (previous[index]?.get(key) || 0))));
    };
    const install = count => { context.game = { currentPlayerIndex: 0, turnCount: 1, players: [player(count), { ...player(1), name: 'Bob' }] }; context.renderPlayers(); };
    context.isReplaying = true;
    install(1); // initGame renders before the stored snapshot is applied.
    install(4); // Snapshot and replay actions may render with the same roster.
    assert.strictEqual(observed.length, 0);
    context.isReplaying = false;
    context.renderPlayers(); // Identical final markup still establishes a baseline.
    assert.strictEqual(observed.length, 0);
    install(5);
    assert.strictEqual(observed.pop(), true, 'the first real purchase after restoration still animates');
    install(4);
    assert.strictEqual(observed.pop(), false, 'Undo cannot become a new arrival');
});

runTest('街の収入演出は同種の全区画を強調し再描画・Undo・復元で再発火しない', () => {
    const { context } = loadUiRuntime();
    const lots = [makeElement(), makeElement()];
    lots.forEach(lot => { lot.dataset = { townBuilding: 'card:麦畑' }; });
    const panel = { querySelectorAll: () => lots, querySelector: () => null };
    const container = { querySelector: () => panel };
    const session = [];
    const game = {
        players: [{ name: 'Alice' }], currentPlayerIndex: 0, turnCount: 2,
        log: [{ type: 'dice', message: '🎲 1 が出ました' }],
    };
    const gain = { type: 'gain', message: '🌾 Aliceの麦畑発動 → +2コイン' };
    context.animateTownCoinEvents(container, game, session, false);
    game.log.push(gain);
    context.animateTownCoinEvents(container, game, session, false);
    assert.ok(lots.every(lot => lot.classList.contains('town-income-pulse')));
    const timers = context.timeoutDelays.length;
    context.animateTownCoinEvents(container, game, session, false);
    assert.strictEqual(context.timeoutDelays.length, timers);
    lots.forEach(lot => lot.classList.remove('town-income-pulse'));
    game.log.pop();
    context.animateTownCoinEvents(container, game, session, false);
    assert.ok(lots.every(lot => !lot.classList.contains('town-income-pulse')));
    game.log.push(gain);
    context.animateTownCoinEvents(container, game, session, true);
    context.animateTownCoinEvents(container, game, session, false);
    assert.strictEqual(context.timeoutDelays.length, timers);
    game.log.push(gain);
    context.animateTownCoinEvents(container, game, [], false);
    assert.strictEqual(context.timeoutDelays.length, timers);
});

runTest('座席パネルの開閉とフォーカスは同一対局の手番更新に限って復元する', () => {
    const { context, elements } = loadUiRuntime();
    context.window = { matchMedia: () => ({ matches: true }) };
    const container = elements.players;
    let panel;
    const listeners = {};
    container.addEventListener = (name, listener) => {
        assert.ok(!listeners[name], 'register ' + name + ' once');
        listeners[name] = listener;
    };
    container.contains = target => target === panel?.summary;
    container.querySelectorAll = selector =>
        selector === 'details.player-box-compact' && panel ? [panel] : [];
    Object.defineProperty(container, 'innerHTML', {
        set(html) {
            assert.match(html, /<details id="playerBox1"/);
            context.document.activeElement = null;
            panel = {
                id: 'playerBox1',
                open: false,
                matches: selector => selector === 'details.player-box-compact',
                querySelector: selector => selector === 'summary' ? panel.summary : null,
            };
            panel.summary = {
                tagName: 'SUMMARY',
                parentElement: panel,
                closest: selector => selector === 'summary' ? panel.summary : null,
                focus() { context.document.activeElement = this; },
            };
            container.firstElementChild = panel;
        },
    });
    const draw = turnCount => {
        const players = ['Alice', 'Bob'].map(name => ({
            name, coins: 3, cards: [], dormantCards: [], landmarks: {}, isDormant: () => false,
        }));
        context.game = { players, turnCount, currentPlayerIndex: 0 };
        context.renderPlayers();
    };
    context.cpuPlayers = [null, null];
    draw(1);
    panel.summary.focus();
    listeners.click({ target: panel.summary, preventDefault() {} });
    assert.strictEqual(panel.open, true);
    draw(2);
    assert.strictEqual(panel.open, true);
    assert.strictEqual(context.document.activeElement, panel.summary);
    panel.open = false;
    listeners.toggle({ target: panel });
    draw(2);
    assert.strictEqual(panel.open, false);
    panel.open = true;
    listeners.toggle({ target: panel });
    context.cpuPlayers = [null, null];
    draw(2);
    assert.strictEqual(panel.open, false, '別対局の同じ番号の席を開かない');
    assert.strictEqual(context.document.activeElement, null);
});

runTest('勝者の街並みに有効な完成目標だけを描き、所有施設と目標を変更しない', () => {
    const townMenu = require('../../../js/uiBuildMenu');
    const player = { landmarks: { 駅: true, 港: true, 空港: false }, cards: [{ name: '麦畑', category: '農園' }] };
    const before = JSON.stringify(player);
    const html = townMenu.renderWinnerPanorama(player, new Set(['駅', '空港']));
    assert.ok(html.includes('>駅<'));
    assert.ok(!html.includes('>港<') && !html.includes('>空港<'));
    assert.strictEqual(townMenu.renderWinnerPanorama(player, new Set(['空港'])), '');
    assert.strictEqual(JSON.stringify(player), before);
});
