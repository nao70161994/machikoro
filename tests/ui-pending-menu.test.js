const { assertOrder } = require('./helpers/assert-order');
const assert = require('assert');
const UiPendingMenu = require('../js/uiPendingMenu');
const { runTest } = require('./helpers/test-utils');

const escapeHtml = value => String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

function makePlayer(name, cardNames, options = {}) {
    return {
        name,
        coins: options.coins ?? 3,
        itVentureCoins: options.itVentureCoins ?? 2,
        landmarks: options.landmarks || { 役所: true, 駅: true, 空港: false },
        cards: cardNames.map(cardName => ({ name: cardName })),
        getMinorCards() { return this.cards; },
        isDormant(card) { return card.name === options.dormantCard; },
    };
}

function makeGame() {
    const players = [
        makePlayer('Alice', ['麦畑', 'パン屋'], { dormantCard: 'パン屋' }),
        makePlayer('<Bob>', ['牧場']),
    ];
    return {
        currentPlayerIndex: 0,
        pendingTV: 1,
        pendingBusiness: 1,
        pendingCleaning: 1,
        pendingMover: 1,
        pendingRenovation: 1,
        pendingIT: true,
        players,
        currentPlayer() { return players[this.currentPlayerIndex]; },
    };
}

runTest('ui pending menu はphase・IT・改装とhuman turnから表示gateをpureに判定する', () => {
    const base = {
        phase: 'roll',
        pendingPhase: 'pending',
        pendingIT: false,
        pendingRenovation: 0,
        isHumanTurn: true,
    };
    assert.strictEqual(UiPendingMenu.isPendingDisplayCandidate(base), false);
    assert.strictEqual(UiPendingMenu.shouldShowForCurrentPlayer(base), false);
    assert.strictEqual(UiPendingMenu.shouldShowForCurrentPlayer({ ...base, phase: 'pending' }), true);
    assert.strictEqual(UiPendingMenu.shouldShowForCurrentPlayer({ ...base, pendingIT: true }), true);
    assert.strictEqual(UiPendingMenu.shouldShowForCurrentPlayer({ ...base, pendingRenovation: 1 }), true);
    assert.strictEqual(UiPendingMenu.shouldShowForCurrentPlayer({ ...base, phase: 'pending', isHumanTurn: false }), false);
});

runTest('ui pending menu はBusiness Center選択を既存class・ARIA・input viewへpureに投影する', () => {
    const view = UiPendingMenu.businessCardSelectionView(2, '7');
    assert.deepStrictEqual(view, {
        groupButtons: [
            { selected: false, ariaPressed: 'false' },
            { selected: false, ariaPressed: 'false' },
        ],
        selectedButton: { selected: true, ariaPressed: 'true' },
        inputValue: '7',
    });
    assert.ok(Object.isFrozen(view));
    assert.ok(Object.isFrozen(view.groupButtons));
    assert.ok(view.groupButtons.every(Object.isFrozen));
    assert.deepStrictEqual(UiPendingMenu.businessCardSelectionView(-1, null), {
        groupButtons: [],
        selectedButton: { selected: true, ariaPressed: 'true' },
        inputValue: '',
    });
});

runTest('ui pending menu はcontent有無を既存modal styleへpureに投影する', () => {
    assert.deepStrictEqual(UiPendingMenu.pendingModalInteractionView(true), {
        body: { className: 'pending-surface-visible', active: true },
        modal: { display: 'flex', visibility: 'visible', opacity: '1', pointerEvents: 'auto', transform: '' },
        content: { visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        inner: { visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
    });
    assert.deepStrictEqual(UiPendingMenu.pendingModalInteractionView(false), {
        body: { className: 'pending-surface-visible', active: false },
        modal: { display: 'none', visibility: '', opacity: '', pointerEvents: '', transform: '' },
        content: { visibility: '', opacity: '', pointerEvents: '' },
        inner: null,
    });
});

runTest('ui pending menu はrenderer action/field契約を固定する', () => {
    assert.deepStrictEqual(UiPendingMenu.rendererSpecs(), [
        { field: 'pendingTV', action: 'resolveTV' },
        { field: 'pendingBusiness', action: 'resolveBusiness' },
        { field: 'pendingCleaning', action: 'resolveCleaning' },
        { field: 'pendingMover', action: 'resolveMover' },
        { field: 'pendingRenovation', action: 'resolveRenovation' },
        { field: 'pendingIT', action: 'resolveIT' },
    ]);
});

runTest('ui pending menu は先頭pendingだけを描画し表示値をescapeする', () => {
    const html = UiPendingMenu.buildMenuHtml(
        makeGame(),
        new Set(['resolveTV', 'resolveBusiness']),
        { field: 'pendingTV', action: 'resolveTV' },
        { escapeHtml, landmarkNames: { YAKUSHO: '役所' } }
    );

    assert.ok(html.includes('data-action="resolveTV"'));
    assert.ok(html.includes('&lt;Bob&gt;'));
    assert.ok(!html.includes('<Bob>'));
    assert.ok(!html.includes('data-action="resolveBusiness"'));
});

runTest('ui pending menu はbusiness/renovation/ITの既存selectorを維持する', () => {
    const game = makeGame();
    const html = UiPendingMenu.buildMenuHtml(
        game,
        new Set(['resolveBusiness', 'resolveRenovation', 'resolveIT']),
        null,
        { escapeHtml, landmarkNames: { YAKUSHO: '役所' } }
    );

    assert.ok(html.includes('data-action="selectBusinessCard"'));
    assert.ok(html.includes('data-action="resolveBusiness"'));
    assert.ok(html.includes('data-action="skipBusiness"'));
    assert.ok(html.includes('使用しない'));
    assert.ok(html.includes('data-action="resolveRenovation"'));
    assert.ok(!html.includes('data-landmark-name="役所"'));
    assert.ok(html.includes('data-action="resolveIT"'));
    assert.ok(html.includes('パン屋 💤'));
});

runTest('ITベンチャーの所持0では積立不可の理由を示し、積立しない操作だけ有効にする', () => {
    const game = makeGame();
    for (const illustrated of [false, true]) {
        const render = () => UiPendingMenu.buildPendingItHtml(game, escapeHtml, {}, {}, illustrated);
        game.currentPlayer().coins = 0;
        const zero = render();
        assert.match(zero, /積立には1コイン必要です/);
        assert.match(zero, /現在の積立：2コイン/);
        assert.doesNotMatch(zero, /積立しますか/);
        assert.match(zero, /data-action="resolveIT" data-do-save="true" disabled/);
        assert.match(zero, /data-action="resolveIT" data-do-save="false">積み立てずに進む/);
        assert.strictEqual(game.pendingIT, true);
        game.currentPlayer().coins = 1;
        const one = render();
        assert.match(one, /1コイン積立しますか/);
        assert.match(one, /data-action="resolveIT" data-do-save="true" *>積立する/);
        assert.match(one, /data-action="resolveIT" data-do-save="false">スキップ/);
    }
});

runTest('ui pending menu は夕暮れテーマのコイン・休業表示を専用SVGに揃える', () => {
    const game = makeGame();
    const tvHtml = UiPendingMenu.buildPendingTvHtml(game, escapeHtml, {}, {}, true);
    const businessHtml = UiPendingMenu.buildPendingBusinessHtml(game, escapeHtml, {}, {}, true);
    const itHtml = UiPendingMenu.buildPendingItHtml(game, escapeHtml, {}, {}, true);

    assert.ok(tvHtml.includes('icons/interface-ui.svg#coin'));
    assert.ok(itHtml.includes('icons/interface-ui.svg#coin'));
    assert.ok(businessHtml.includes('icons/interface-ui.svg#sleep'));
    assert.ok(businessHtml.includes('class="screen-reader-only">休業中</span>'));
    assert.ok(!tvHtml.includes('🪙'));
    assert.ok(!itHtml.includes('🪙'));
    assert.ok(!businessHtml.includes('💤'));
    assert.ok(tvHtml.includes('&lt;Bob&gt;'));
});

runTest('ui pending menu はBusiness Centerを渡す施設・受け取る施設の2段階で示す', () => {
    const html = UiPendingMenu.buildPendingBusinessHtml(makeGame(), escapeHtml);
    const giveHeading = html.indexOf('1. 渡す自分の施設');
    const receiveHeading = html.indexOf('2. 受け取る相手の施設');

    assert.ok(giveHeading >= 0);
    assert.ok(receiveHeading > giveHeading);
    assert.ok(html.includes('交換に出す施設を1つ選んでください。'));
    assert.ok(html.includes('欲しい施設を選び、その相手の交換ボタンを押してください。'));
    assertOrder(html, 'data-action="selectBusinessCard"', 'data-action="resolveBusiness"');
    assert.ok(html.includes('role="group" aria-labelledby="businessGiveHeading"'));
    assert.ok(html.includes('role="group" aria-labelledby="businessTargetLabel_1"'));
    assert.ok(html.includes('&lt;Bob&gt;の施設：'));
    assert.ok(html.includes('data-target-index="1">⇄ &lt;Bob&gt;と交換</button>'));
    assert.ok(!html.includes('<Bob>'));
});

runTest('引越し屋で小施設をすべて渡した席には交換ボタンを出さず他席の番号を保つ', () => {
    const { GameManager, createCardByName } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(3);
    game.currentPlayerIndex = 1;
    game.currentPlayer().addCard(createCardByName('引越し屋'));
    for (let count = 0; count < 3; count++) {
        game.lastDiceResult = 9;
        game.processIncome();
        assert.strictEqual(game.resolveMover(0, 2), true);
    }
    game.currentPlayerIndex = 0;
    game.currentPlayer().addCard(createCardByName('ビジネスセンター'));
    game.lastDiceResult = 6;
    game.processIncome();
    assert.strictEqual(game.pendingBusiness, 1);
    for (const illustrated of [false, true]) {
        const html = UiPendingMenu.buildPendingBusinessHtml(game, escapeHtml, {}, {}, illustrated);
        assert.ok(!html.includes('id="theirCardSelect_1"'));
        assert.ok(!html.includes('data-target-index="1"'));
        assert.ok(html.includes('data-action="resolveBusiness" data-target-index="2"'));
        assert.ok(html.includes('data-action="skipBusiness"'));
    }
    assert.strictEqual(game.resolveBusiness(0, 2, 0), true);
});

runTest('施設交換の候補が片側にない場合は使用しない操作だけを表示する', () => {
    for (const missing of [0, 1]) {
        const game = makeGame();
        game.players[missing].cards = [];
        const html = UiPendingMenu.buildPendingBusinessHtml(game, escapeHtml);
        assert.ok(html.includes('交換できる施設がありません'));
        assert.ok(html.includes('data-action="skipBusiness"'));
        assert.ok(!html.includes('data-action="resolveBusiness"'));
        assert.ok(!html.includes('data-action="selectBusinessCard"'));
    }
});

runTest('ui pending menu は夕暮れテーマの交換候補にカードアートを付ける', () => {
    const art = (name, _landmark, category) => `<svg data-card-art="${escapeHtml(name)}" data-category="${escapeHtml(category || '')}"></svg>`;
    const html = UiPendingMenu.buildPendingBusinessHtml(makeGame(), escapeHtml, {}, {}, true, art);
    const classicHtml = UiPendingMenu.buildPendingBusinessHtml(makeGame(), escapeHtml, {}, {}, false, art);

    assert.ok(html.includes('class="bc-chip-art"'));
    assert.ok(html.includes('data-card-art="麦畑"'));
    assert.ok(html.includes('data-card-art="パン屋"'));
    assert.ok(html.includes('class="bc-chip-name">麦畑</span>'));
    assert.ok(html.includes('class="bc-chip-copy"><span class="bc-chip-name">麦畑</span><span class="bc-chip-category"></span></span>'));
    assert.ok(html.includes('bc-chip-blue'));
    assert.ok(html.includes('aria-pressed="true"'));
    assert.ok(html.includes('data-action="resolveBusiness"'));
    assert.ok(!classicHtml.includes('bc-chip-art'));
    assert.ok(classicHtml.includes('麦畑'));
});

runTest('ui pending menu は10人でも相手ごとの施設群と既存交換actionを維持する', () => {
    const players = Array.from({ length: 10 }, (_, index) =>
        makePlayer(index === 9 ? '<Player 10>' : `Player ${index + 1}`, [`施設${index + 1}`])
    );
    const game = {
        currentPlayerIndex: 4,
        players,
        currentPlayer() { return players[this.currentPlayerIndex]; },
    };
    const html = UiPendingMenu.buildPendingBusinessHtml(game, escapeHtml);

    assert.strictEqual((html.match(/class="bc-target-group"/g) || []).length, 9);
    assert.strictEqual((html.match(/data-action="resolveBusiness"/g) || []).length, 9);
    assert.strictEqual((html.match(/data-action="skipBusiness"/g) || []).length, 1);
    assert.ok(!html.includes('data-target-index="4"'));
    assert.ok(html.includes('id="theirCardSelect_9"'));
    assert.ok(html.includes('&lt;Player 10&gt;の施設：'));
    assert.ok(!html.includes('<Player 10>'));
});

runTest('ui pending menu は清掃業候補へ全プレイヤーの稼働中枚数を表示する', () => {
    const game = makeGame();
    game.players[0].cards.push({ name: '麦畑' });
    game.players[1].cards.push({ name: '麦畑' }, { name: '<店>' });

    assert.deepStrictEqual(UiPendingMenu.cleaningActiveCardCounts(game.players), [
        { name: '麦畑', count: 3 },
        { name: '牧場', count: 1 },
        { name: '<店>', count: 1 },
    ]);

    const html = UiPendingMenu.buildPendingCleaningHtml(game, escapeHtml);
    assert.ok(html.includes('data-card-name="麦畑">麦畑（3枚）</button>'));
    assert.ok(html.includes('data-card-name="牧場">牧場（1枚）</button>'));
    assert.ok(html.includes('data-card-name="&lt;店&gt;">&lt;店&gt;（1枚）</button>'));
    assert.ok(!html.includes('パン屋（'));
});

runTest('ui pending menu は引越し屋の施設selectへaccessible nameを関連付ける', () => {
    const html = UiPendingMenu.buildMenuHtml(
        makeGame(),
        new Set(['resolveMover']),
        null,
        { escapeHtml, landmarkNames: { YAKUSHO: '役所' } }
    );

    assert.ok(html.includes('<label for="moverCardSelect">渡す施設：</label>'));
    assert.ok(html.includes('<select id="moverCardSelect">'));
});

runTest('ui pending menu は清掃・改装の候補を施設アートで示し既存actionを保つ', () => {
    const game = makeGame();
    const art = (name, landmark) => `<svg data-art="${escapeHtml(name)}" data-landmark="${landmark}"></svg>`;
    const cleaning = UiPendingMenu.buildPendingCleaningHtml(game, escapeHtml, {}, {}, true, art);
    const renovation = UiPendingMenu.buildPendingRenovationHtml(game, escapeHtml, { YAKUSHO: '役所' }, {}, true, art);
    assert.ok(cleaning.includes('class="pending-facility-choice"'));
    assert.ok(cleaning.includes('data-action="resolveCleaning" data-card-name="麦畑"'));
    assert.ok(cleaning.includes('data-art="麦畑" data-landmark="false"'));
    assert.ok(cleaning.includes('稼働中 1枚'));
    assert.ok(renovation.includes('data-action="resolveRenovation"'));
    assert.ok(renovation.includes('data-landmark="true"'));
    assert.ok(renovation.includes('取り壊して +8コイン'));
    const fallback = UiPendingMenu.buildPendingCleaningHtml(game, escapeHtml, {}, {}, true);
    assert.ok(!fallback.includes('pending-facility-choice'));
});

runTest('ui pending menu は引越し屋の絵柄選択を解決用selectと同じindexで保持する', () => {
    const game = makeGame();
    game.pendingBusiness = 0;
    const controller = UiPendingMenu.createBusinessSelectionController();
    assert.strictEqual(controller.select(game, 'moverCardSelect', 1), true);
    assert.strictEqual(controller.select(game, 'myCardSelect', 1), false);
    assert.strictEqual(controller.select(game, 'moverCardSelect', 50), false);
    const art = name => `<svg data-art="${escapeHtml(name)}"></svg>`;
    const html = UiPendingMenu.buildPendingMoverHtml(game, escapeHtml, {}, controller.selections(game), true, art);
    assert.ok(html.includes('id="moverCardSelect" hidden aria-hidden="true" tabindex="-1"'));
    assert.ok(html.includes('<option value="1" selected>パン屋（休業中）</option>'));
    assert.ok(html.includes('aria-pressed="true" data-action="selectBusinessCard" data-idx="1" data-input-id="moverCardSelect"'));
    assert.ok(html.includes('data-action="resolveMover" data-target-index="1"'));
    assert.ok(html.includes('data-art="パン屋"'));
    game.pendingMover = 0;
    assert.strictEqual(controller.select(game, 'moverCardSelect', 0), false);
    assert.deepStrictEqual(controller.selections(game), {});
});

runTest('同名で同じ所持金と施設の相手も追加効果の表示と読み上げで席を区別する', () => {
    const game = makeGame();
    game.players.push(makePlayer('<Bob>', ['牧場']));
    for (const illustrated of [true, false]) {
        const args = [game, escapeHtml, {}, {}, illustrated, () => ''];
        const tv = UiPendingMenu.buildPendingTvHtml(...args);
        const mover = UiPendingMenu.buildPendingMoverHtml(...args);
        const business = UiPendingMenu.buildPendingBusinessHtml(...args);
        for (const index of [1, 2]) {
            const label = `席${index + 1} · &lt;Bob&gt;`;
            const prefix = `data-target-index="${index}"${illustrated ? ' aria-label="' : '>'}`;
            assert.ok(tv.includes(prefix + label));
            assert.ok(mover.includes(prefix + label));
            assert.ok(business.includes(`class="bc-label">${label}の施設：`));
            assert.ok(business.includes(`data-target-index="${index}">⇄ ${label}と交換`));
        }
    }
    assert.deepStrictEqual(game.players.map(player => player.name), ['Alice', '<Bob>', '<Bob>']);
});

runTest('入力名が別の席の表示名と一致してもテレビ局の選択先を区別する', () => {
    const game = makeGame();
    game.players = ['A', 'A', '席2 · A'].map(name => makePlayer(name, ['牧場']));
    for (const illustrated of [true, false]) {
        const html = UiPendingMenu.buildPendingTvHtml(game, escapeHtml, {}, {}, illustrated);
        const prefix = illustrated ? ' aria-label="' : '>';
        assert.ok(html.includes('data-target-index="1"' + prefix + '席2 · A'));
        assert.ok(html.includes('data-target-index="2"' + prefix + '席3 · 席2 · A'));
    }
});

runTest('改装屋はモールを戻す順番によらず見出し・ボタン・実収入が毎回8コインになる', () => {
    const { GameManager, createCardByName } = require('./helpers/runtime-loaders').loadGameRuntime();
    for (const first of ['駅', 'ショッピングモール']) {
        const game = new GameManager(2);
        const current = game.currentPlayer();
        current.landmarks['駅'] = current.landmarks['ショッピングモール'] = true;
        current.cards = [createCardByName('改装屋'), createCardByName('改装屋')];
        game.lastDiceResult = 4;
        game.processIncome();
        const second = first === '駅' ? 'ショッピングモール' : '駅';
        for (const name of [first, second]) {
            const reward = 8;
            const render = illustrated => UiPendingMenu.buildPendingRenovationHtml(
                game, escapeHtml, { YAKUSHO: '役所' }, {}, illustrated, () => ''
            );
            assert.ok(render(false).includes(`（+${reward}コイン）`));
            assert.ok(render(true).includes(`取り壊して +${reward}コイン`));
            const before = current.coins;
            assert.strictEqual(game.resolveRenovation(name), true);
            assert.strictEqual(current.coins - before, reward);
        }
    }
});
