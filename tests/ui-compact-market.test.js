'use strict';
const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const UiBuildMenu = require('../js/uiBuildMenu');
const UiCompactMarket = require('../js/uiCompactMarket');
const escapeHtml = value => String(value).replace(/[&<>"']/g, character =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
function fixture(overrides = {}) {
    const cards = [
        { name: '<麦畑>', color: 'blue', category: '農園', diceNums: [1], cost: 1 },
        { name: 'パン屋', color: 'green', category: '飲食店', diceNums: [2, 3], cost: 2 },
        { name: 'テレビ局', color: 'purple', category: '大施設', diceNums: [6], cost: 7 },
        { name: 'カフェ', color: 'red', category: '飲食店', diceNums: [3], cost: 2 },
    ];
    return { cards, enabledCards: new Set(cards.map(card => card.name)), shopStock: { '<麦畑>': 2, 'パン屋': 3, 'テレビ局': 4, 'カフェ': 0 },
        current: { coins: 3, countCardIncludingDormant: () => 0 },
        canBuildCardAction: true, canBuildLandmarkAction: true, cardFilter: '',
        compareCardsForDisplay: (a, b) => a.diceNums[0] - b.diceNums[0],
        getShopStockCount: (stock, card) => stock[card.name] || 0,
        landmarks: { '駅': false, '電波塔': true, '港': false }, enabledLandmarks: new Set(['駅', '電波塔']),
        currentCoins: 3, landmarkCost: name => name === '駅' ? 4 : 22,
        escapeHtml, getEffectText: () => '+1 <コイン>', getLandmarkEffectText: () => 'ランドマークの効果',
        renderFacilityArt: name => `<svg aria-label="${escapeHtml(name)}"></svg>`, ...overrides };
}

runTest('小型市場は既存市場と同じ在庫・有効カード・並び・購入可否を使う', () => {
    for (const cardFilter of ['', 'blue', 'green', 'red', 'purple', 'affordable']) {
        for (const canBuildCardAction of [true, false]) {
            const options = fixture({ cardFilter, canBuildCardAction });
            const expected = [];
            UiBuildMenu.buildVisibleCardButtonsHtml({ ...options,
                cardFilter: cardFilter === 'affordable' && !canBuildCardAction ? '' : cardFilter,
                renderBuildCardButton(card, stock, canBuildThis, highlighted) {
                    expected.push({ name: card.name, stock, canBuildThis, highlighted }); return '';
                } });
            const html = UiCompactMarket.buildFacilitiesHtml(options);
            assert.strictEqual((html.match(/data-action="buildCard"/g) || []).length, expected.length);
            let previousIndex = -1;
            for (const card of expected) {
                const index = html.indexOf(`data-action="buildCard" data-card-name="${escapeHtml(card.name)}"`);
                assert.ok(index > previousIndex);
                previousIndex = index;
                assert.strictEqual(html.slice(index).startsWith(`data-action="buildCard" data-card-name="${escapeHtml(card.name)}" disabled`), !card.canBuildThis);
                assert.ok(html.includes(`残り${card.stock}枚`));
            }
        }
    }
});

runTest('市場の購入ボタン名に色・分類・出目・可否・在庫・効果を含める', () => {
    const html = UiCompactMarket.buildFacilitiesHtml(fixture());
    assert.ok(html.includes('aria-label="パン屋。緑、飲食店。出目2・3。2コインで建設可能。残り3枚。自分の手番、+1 &lt;コイン&gt;"'));
    assert.ok(html.includes('aria-label="テレビ局。紫、大施設。出目6。あと4コイン、建設7コイン。残り4枚。自分の手番、+1 &lt;コイン&gt;"'));
    assert.ok(html.includes('compact-market-purple compact-market-unavailable'));
});

runTest('建設段階は今回の出目に反応する候補だけを強調し読み上げる', () => {
    const html = UiCompactMarket.buildFacilitiesHtml(fixture({
        activeDiceValue: 3,
        cards: fixture().cards.map(card => card.name === 'カフェ' ? { ...card, cost: 4 } : card),
        shopStock: { '<麦畑>': 2, 'パン屋': 3, 'テレビ局': 4, 'カフェ': 1 },
    }));
    assert.ok(html.includes('compact-market-item compact-market-green compact-market-roll-match'));
    assert.ok(html.includes('今回の出目3に一致'));
    assert.ok(html.includes('今建設しても、この出目では発動しません'));
    assert.ok(html.includes('compact-market-item compact-market-red compact-market-unavailable compact-market-roll-match'));
    assert.ok(!html.includes('compact-market-item compact-market-blue compact-market-roll-match'));
    assert.ok(!UiCompactMarket.buildFacilitiesHtml(fixture()).includes('compact-market-roll-match'));
});

runTest('紫の所持・休業込み重複、コイン不足、action gateを共有する', () => {
    const options = fixture({ current: { coins: 30, countCardIncludingDormant: name => name === 'テレビ局' ? 1 : 0 } });
    const html = UiCompactMarket.buildFacilitiesHtml(options);
    assert.ok(html.includes('data-action="buildCard" data-card-name="テレビ局" disabled'));
    assert.ok(html.includes('紫施設はすでに所有済みのため建設できません'));
    assert.ok(html.includes('data-action="showCardDetail" data-card-name="テレビ局"'));
    assert.ok(!html.includes('data-card-name="カフェ"'));
    assert.ok(html.includes('&lt;麦畑&gt;'));
    assert.ok(html.includes('+1 &lt;コイン&gt;'));
});

runTest('ランドマークの建設と詳細を同じ定義・設定・価格で分離する', () => {
    const options = fixture({ currentCoins: 4 });
    const html = UiCompactMarket.buildLandmarksHtml(options);
    assert.ok(html.includes('data-action="buildLandmark" data-landmark-name="駅" aria-label'));
    assert.ok(html.includes('aria-label="駅、4コインで建設可能。ランドマークの効果"'));
    assert.ok(html.includes('class="compact-market-art" aria-hidden="true"><svg aria-label="駅"></svg>'));
    assert.ok(html.includes('data-action="buildLandmark" data-landmark-name="電波塔" disabled'));
    assert.ok(html.includes('建設済'));
    assert.ok(html.includes('data-action="showLandmarkDetail" data-landmark-name="電波塔"'));
    assert.ok(!html.includes('data-landmark-name="港"'));
    const blocked = UiCompactMarket.buildLandmarksHtml({ ...options, canBuildLandmarkAction: false });
    assert.ok(blocked.includes('data-action="buildLandmark" data-landmark-name="駅" disabled'));
    assert.ok(blocked.includes('aria-label="駅、現在は建設できません、建設4コイン。ランドマークの効果"'));
});

runTest('小型市場は状態を変更せず既存filter・Undo・補充状態を表示する', () => {
    const options = fixture({ highlightedCardNames: ['パン屋'], undoBtn: '<button data-action="undoBuild">取消</button>', marketStatusHtml: '<section>山札3枚</section>' });
    const before = JSON.stringify(options);
    const html = UiCompactMarket.buildHtml(options);
    assert.strictEqual(JSON.stringify(options), before);
    assert.ok(html.includes('data-action="setCardFilter"'));
    assert.ok(html.includes('data-action="undoBuild"'));
    assert.ok(html.includes('class="compact-market-expand" data-action="expandMarket" aria-controls="cardboardMarketDialog" aria-haspopup="dialog" aria-expanded="false" aria-label="中央市場を大きく表示"'));
    assert.ok(html.includes('山札3枚'));
    assert.ok(html.includes('compact-market-refilled'));
    assert.ok(html.includes('残り3枚 · 補充'));
    assert.ok(html.includes('data-short-stock="残3 · 補充"'));
    assert.ok(!html.includes('class="card-btn'));
    assert.ok(/<details class="compact-market-filter-disclosure"><summary[^>]*>絞込：全3種<\/summary>/.test(html));
    assert.ok(html.includes('<details class="compact-market-goal-disclosure"><summary>ランドマーク</summary>'));
});

runTest('市場の絞込disclosureは現在の正本filterを短いラベルで示す', () => {
    for (const [cardFilter, label] of [['', '全3種'], ['blue', '青 1/3種'], ['green', '緑 1/3種'], ['red', '赤 0/3種'], ['purple', '紫 1/3種'], ['affordable', '建設可 2/3種']]) {
        const html = UiCompactMarket.buildHtml(fixture({ cardFilter }));
        assert.ok(html.includes(`>絞込：${label}</summary>`));
        assert.ok(html.includes(`aria-label="絞込：${label}。在庫のある施設3種のうち`));
    }
    assert.ok(!UiCompactMarket.buildHtml(fixture()).includes('compact-market-goal-disclosure" open'));
});

runTest('建設できない間も建設可フィルタで市場一覧と無効な購入操作を保つ', () => {
    const html = UiCompactMarket.buildFacilitiesHtml(fixture({cardFilter: 'affordable', canBuildCardAction: false}));
    assert.strictEqual((html.match(/data-action="buildCard"/g) || []).length, 3);
    assert.strictEqual((html.match(/data-card-name="[^"]+" disabled/g) || []).length, 3);
    assert.ok(!html.includes('compact-market-browse-note'));
    const market = UiCompactMarket.buildHtml(fixture({cardFilter: 'affordable', canBuildCardAction: false}));
    const noteStart = market.indexOf('<p class="compact-market-browse-note">');
    const shelfStart = market.indexOf('<div class="compact-market-facilities"');
    assert.ok(noteStart >= 0 && noteStart < shelfStart);
    assert.ok(market.slice(noteStart, shelfStart).includes('今は全施設を表示'));
    assert.ok(!market.slice(shelfStart, market.indexOf('</div>', shelfStart)).includes('compact-market-browse-note'));
    assert.ok(!UiCompactMarket.buildHtml(fixture()).includes('compact-market-browse-note'));
    assert.ok(market.includes('<div class="compact-market-browse-guidance"><p class="compact-market-browse-note">'));
    const withoutNote = UiCompactMarket.buildHtml(fixture());
    assert.ok(withoutNote.includes('<div class="compact-market-browse-guidance" hidden></div>'));
    const siblingOrder = value => [...value.matchAll(/(?:<header class="compact-market-header"|<div class="compact-market-browse-guidance"|<div class="compact-market-facilities")/g)].map(match => match[0]);
    assert.deepStrictEqual(siblingOrder(market), siblingOrder(withoutNote));
    assert.ok(!html.includes('現在建設できる施設はありません'));
});

runTest('施設とランドマークの絵は詳細、価格は別の購入ボタンで、効果を一覧にも表示する', () => {
    const options = fixture({
        getEffectText: (card, compact) => compact ? '短縮<効果>' : '全説明<効果>',
        shopStock: { ...fixture().shopStock, 'カフェ': 1 },
    });
    const cards = UiCompactMarket.buildFacilitiesHtml(options);
    const goals = UiCompactMarket.buildLandmarksHtml(options);
    for (const [html, detail, buy, count] of [
        [cards, 'showCardDetail', 'buildCard', 4],
        [goals, 'showLandmarkDetail', 'buildLandmark', 2],
    ]) {
        const pairs = [...html.matchAll(/<article[^>]*>([\s\S]*?)<\/article>/g)];
        assert.strictEqual(pairs.length, count);
        for (const [, item] of pairs) {
            const buttons = [...item.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
            assert.strictEqual(buttons.length, 2);
            const [, info, face] = buttons[0];
            const [, purchase, price] = buttons[1];
            assert.ok(info.includes(`data-action="${detail}"`) && !info.includes(' disabled'));
            assert.ok(info.includes('aria-haspopup="dialog"'));
            assert.ok(face.includes('compact-market-art') && face.includes('class="compact-market-effect"'));
            assert.ok(purchase.includes(`data-action="${buy}"`));
            assert.ok(!price.includes('compact-market-art') && price.includes('compact-market-price'));
        }
    }
    for (const trigger of ['誰の手番でも', '相手の手番', '自分の手番']) {
        assert.ok(cards.includes(`<b>${trigger}</b> 短縮&lt;効果&gt;`));
    }
    assert.ok(cards.includes('全説明&lt;効果&gt;'));
    assert.ok(goals.includes('class="compact-market-effect">ランドマークの効果</span>'));
});

runTest('閲覧時は価格と詳細を保ち、建設できない理由を資金不足と混同しない', () => {
    const options = fixture({ canBuildCardAction: false, canBuildLandmarkAction: false });
    const cards = UiCompactMarket.buildFacilitiesHtml(options);
    const goals = UiCompactMarket.buildLandmarksHtml(options);
    for (const html of [cards, goals]) {
        assert.ok(html.includes(' disabled'));
        assert.ok(!html.includes('compact-market-unavailable'));
        assert.ok(!html.includes('data-build-status="unavailable"'));
        assert.ok(!html.includes('compact-market-price-reason'));
        assert.ok(!html.includes('can-afford'));
    }
    assert.ok(cards.includes('class="compact-market-price-cost">建設7コイン</span>'));
    assert.ok(goals.includes('class="compact-market-price-cost">建設4コイン</span>'));
    assert.ok(goals.includes('class="compact-market-price">建設済</span>'));
});

runTest('建設操作は価格を動詞とともに示し、不足額・所有済みも省略しない', () => {
    const html = UiCompactMarket.buildFacilitiesHtml(fixture());
    assert.ok(html.includes('class="compact-market-price-cost">2コインで建設</span>'));
    assert.ok(html.includes('class="compact-market-price-cost">建設7コイン</span><span class="compact-market-price-reason">あと4コイン</span>'));
    const owned = UiCompactMarket.buildFacilitiesHtml(fixture({ current: {
        coins: 30, countCardIncludingDormant: () => 1 } }));
    assert.ok(owned.includes('建設7コイン</span><span class="compact-market-price-reason">所有済み</span>'));
    const landmarks = UiCompactMarket.buildLandmarksHtml(fixture());
    assert.ok(landmarks.includes('建設4コイン</span><span class="compact-market-price-reason">あと1コイン</span>'));
    assert.ok(landmarks.includes('class="compact-market-price">建設済</span>'));
    assert.ok(UiCompactMarket.buildLandmarksHtml(fixture({ currentCoins: 4 })).includes('class="compact-market-price-cost">4コインで建設</span>'));
});

runTest('市場の種類数は有効セット内の在庫ありだけを数え山札と目標を含めない', () => {
    const options = fixture({ enabledCards: new Set(['<麦畑>', 'カフェ']), cardFilter: 'green',
        marketStatusHtml: '<section>10種類市場・山札20枚</section>' });
    const before = JSON.stringify({ stock: options.shopStock, cards: options.cards });
    const html = UiCompactMarket.buildHtml(options);
    assert.ok(html.includes('>絞込：緑 0/1種</summary>'));
    assert.ok(html.includes('在庫のある施設1種のうち0種を一覧に表示。売切れ・対象外の施設とランドマークは含みません'));
    assert.ok(html.includes('10種類市場・山札20枚'));
    assert.ok(html.includes('data-landmark-name="駅"'));
    assert.strictEqual(JSON.stringify({ stock: options.shopStock, cards: options.cards }), before);
    const empty = UiCompactMarket.buildHtml(fixture({ shopStock: {} }));
    assert.ok(empty.includes('>絞込：全0種</summary>'));
    const browse = UiCompactMarket.buildHtml(fixture({ cardFilter: 'affordable', canBuildCardAction: false }));
    assert.ok(browse.includes('>絞込：全3種</summary>'));
    assert.ok(browse.includes('今は全施設を表示 · 建設時は建てられる施設のみ表示'));
});

runTest('大型施設とランドマークの不足額は小型市場と同じ文言を使う', () => {
    const options = fixture();
    const card = options.cards.find(candidate => candidate.name === 'テレビ局');
    const renderCard = (currentCoins, canBuildThis) => UiBuildMenu.renderBuildCardButton({
        ...options, card, stock: 4, currentCoins, canBuildThis,
    });
    const renderLandmark = (currentCoins, built, canBuildThis) => UiBuildMenu.renderLandmarkBuildButton({
        ...options, name: '駅', cost: options.landmarkCost('駅'), currentCoins, built,
        canBuildThis, getLandmarkEmoji: () => '',
    });
    assert.ok(renderCard(3, false).includes('class="card-shortage">あと4コイン'));
    assert.ok(!renderCard(7, true).includes('class="card-shortage"'));
    assert.ok(!renderCard(7, false).includes('class="card-shortage"'));
    assert.ok(renderLandmark(3, false, false).includes('class="card-shortage">あと1コイン'));
    assert.ok(!renderLandmark(3, true, false).includes('class="card-shortage"'));
    assert.ok(!renderLandmark(4, false, true).includes('class="card-shortage"'));
    assert.ok(UiCompactMarket.buildLandmarksHtml(options).includes('class="compact-market-price-reason">あと1コイン</span>'));
});

runTest('市場は拡大縮小後の表示領域で上下左右の見切れを判定し、大きなボタンも操作できる', () => {
    const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
    const shelf = {
        scrollWidth: 300, clientWidth: 300,
        getBoundingClientRect: () => box(50, 50, 150, 100),
        closest: () => ({ getBoundingClientRect: () => box(25, 25, 200, 100) }),
    };
    function activate(rect, repeat = false) {
        const calls = [];
        const button = {
            closest: selector => selector === 'button' ? button : shelf,
            getBoundingClientRect: () => rect,
            scrollIntoView: () => calls.push('scroll'),
        };
        UiCompactMarket.navigateShelf({
            key: 'Enter', repeat, target: button, preventDefault: () => calls.push('prevent'),
        });
        return calls;
    }
    for (const rect of [
        box(10, 60, 40, 40), box(200, 60, 40, 40),
        box(60, 10, 40, 40), box(60, 150, 40, 40),
        box(60, 125, 40, 20), box(199, 60, 40, 40),
    ]) assert.deepStrictEqual(activate(rect), ['prevent', 'scroll']);
    assert.deepStrictEqual(activate(box(60, 60, 40, 40), true), ['prevent']);
    assert.deepStrictEqual(activate(box(60, 60, 40, 40)), []);
    assert.deepStrictEqual(activate(box(0, 0, 350, 250)), []);
});
