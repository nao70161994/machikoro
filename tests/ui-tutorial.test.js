const assert = require('assert');
const UiTutorial = require('../js/uiTutorial');
const { runTest } = require('./helpers/test-utils');

const PHASES = Object.freeze({
    ROLL: 'roll',
    SELECT_DICE: 'selectDice',
    REROLL_CONFIRM: 'rerollConfirm',
    HARBOR_CHOICE: 'harborChoice',
    BUILD: 'build',
});

function makeOptions(overrides = {}) {
    const { current: _current, game: _game, ...optionOverrides } = overrides;
    const current = overrides.current || {
        name: 'Alice',
        coins: 5,
        landmarks: { 役所: true, 駅: false, 港: false },
        countCardIncludingDormant() { return 0; },
    };
    const game = overrides.game === null ? null : {
        currentPlayerIndex: 0,
        phase: PHASES.ROLL,
        lastDiceResult: 8,
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
        builtThisTurn: false,
        currentPlayer() { return current; },
        ...(overrides.game || {}),
    };
    return {
        cards: [
            { name: '高い施設', cost: 5, color: 'blue' },
            { name: '安い施設', cost: 2, color: 'green' },
            { name: '紫施設', cost: 3, color: 'purple' },
        ],
        enabledCards: new Set(['高い施設', '安い施設', '紫施設']),
        getShopStockCount(_stock, card) { return card.name === '高い施設' ? 0 : 1; },
        shopStock: {},
        enabledLandmarks: new Set(['役所', '駅', '港']),
        landmarkNames: { YAKUSHO: '役所' },
        landmarkCost(name) { return name === '駅' ? 4 : 8; },
        game,
        isOnlineGame: false,
        myPlayerIndex: 0,
        currentCpuPlayerAt() { return null; },
        tutorialLevel: 'beginner',
        phases: PHASES,
        ...optionOverrides,
    };
}

runTest('tutorial候補は在庫・有効化・紫重複・役所を既存順序で絞る', () => {
    const current = {
        name: 'Alice',
        coins: 5,
        landmarks: { 役所: false, 港: false, 駅: false },
        countCardIncludingDormant(name) { return name === '紫施設' ? 1 : 0; },
    };
    const options = makeOptions({ current });

    const hints = UiTutorial.getHints(current, options);

    assert.deepStrictEqual(hints.affordableCards.map(card => card.name), ['安い施設']);
    assert.deepStrictEqual(hints.affordableLandmarks, [['駅', false]]);
});

runTest('tutorial messageはゲーム未開始とオンライン待機を区別する', () => {
    assert.deepStrictEqual(
        UiTutorial.getMessage(makeOptions({ game: null })),
        { title: '', body: '', tags: [] }
    );

    const waiting = UiTutorial.getMessage(makeOptions({
        isOnlineGame: true,
        myPlayerIndex: 1,
        tutorialLevel: 'advanced',
    }));
    assert.deepStrictEqual(waiting, {
        title: '上級者向けガイド',
        body: 'Aliceの操作待ちです。相手の次ターン購入圏と、現在のログから発動帯の偏りを確認してください。',
        tags: ['Alice', '待機中'],
    });
});

runTest('tutorial messageは全選択phaseの既存案内を維持する', () => {
    const cases = [
        [PHASES.ROLL, 'サイコロを振って収入処理を開始します。', ['サイコロ前', '所持 5コイン']],
        [PHASES.SELECT_DICE, '駅の効果です。', ['駅', '1個/2個選択']],
        [PHASES.REROLL_CONFIRM, '電波塔の効果です。現在の出目 8', ['電波塔', '現在 8']],
        [PHASES.HARBOR_CHOICE, '港の効果です。合計 8 に +2', ['港', '候補 8/10']],
    ];

    for (const [phase, bodyPart, tags] of cases) {
        const message = UiTutorial.getMessage(makeOptions({ game: { phase } }));
        assert.ok(message.body.includes(bodyPart), phase);
        assert.deepStrictEqual(message.tags, tags, phase);
    }
});

runTest('駅のガイドは1個でも相手のカフェに支払う出目があることを考慮する', () => {
    const runtime = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new runtime.GameManager(2);
    game.currentPlayerIndex = 0;
    game.players.forEach((player, index) => {
        player.cards = [runtime.createCardByName(index ? 'カフェ' : '麦畑')];
        player.coins = 3;
    });
    game.currentPlayer().landmarks['駅'] = true;
    game.rollDice();
    assert.strictEqual(game.phase, PHASES.SELECT_DICE);
    for (const tutorialLevel of ['beginner', 'advanced']) {
        const { body } = UiTutorial.getMessage({ ...makeOptions({ tutorialLevel }), game });
        assert.match(body, /1個.*1〜6.*2個.*2〜12/);
        assert.match(body, /相手の赤い施設/);
        assert.doesNotMatch(body, /安全|赤カード帯にも入りやすく/);
    }
    game.selectDiceCount(false, 3);
    assert.deepStrictEqual(Array.from(game.players, player => player.coins), [2, 4]);
});

runTest('tutorial messageはCPUと各pending種別を既存優先順で案内する', () => {
    const cpu = UiTutorial.getMessage(makeOptions({ currentCpuPlayerAt() { return {}; } }));
    assert.deepStrictEqual(cpu.tags, ['CPUターン']);
    assert.match(cpu.body, /青と赤.*出目と収支/);

    const cases = [
        ['pendingTV', 1, 'テレビ局'],
        ['pendingBusiness', 1, 'ビジネスセンター'],
        ['pendingCleaning', 1, '清掃業'],
        ['pendingMover', 1, '引越し屋'],
        ['pendingRenovation', 1, '改装屋'],
        ['pendingIT', true, 'ITベンチャー'],
    ];
    for (const [field, value, tag] of cases) {
        const message = UiTutorial.getMessage(makeOptions({
            game: { phase: 'pending', [field]: value },
        }));
        assert.strictEqual(message.tags[0], tag, field);
        assert.ok(message.body.startsWith(tag), field);
    }
});

runTest('tutorial messageは建設済み・建設不可・最安候補を同じ文面で返す', () => {
    const built = UiTutorial.getMessage(makeOptions({
        game: { phase: PHASES.BUILD, builtThisTurn: true },
    }));
    assert.deepStrictEqual(built.tags, ['建設済み']);

    const poorCurrent = {
        name: 'Alice',
        coins: 0,
        landmarks: { 役所: true, 駅: false },
        countCardIncludingDormant() { return 0; },
    };
    const blocked = UiTutorial.getMessage(makeOptions({
        current: poorCurrent,
        game: { phase: PHASES.BUILD, currentPlayer() { return poorCurrent; } },
    }));
    assert.deepStrictEqual(blocked.tags, ['建設不可']);

    const available = UiTutorial.getMessage(makeOptions({
        game: { phase: PHASES.BUILD },
    }));
    assert.deepStrictEqual(available, {
        title: '初心者向けガイド',
        body: '施設 安い施設（2コイン）、ランドマーク 駅（4コイン） が候補です。施設の出目と効果を見比べましょう。',
        tags: ['所持 5コイン', '候補 3件'],
    });
});

runTest('tutorial control viewはON/OFFと難易度表示をpureに同期する', () => {
    assert.deepStrictEqual(UiTutorial.buildControlView(true, 'advanced'), {
        enabled: true,
        selectedLevel: 'advanced',
        toggleText: 'ガイド ON',
        toggleAriaPressed: 'true',
        levelText: '上級者',
        levelAriaLabel: 'チュートリアルの詳しさ、現在 上級者向け',
        active: true,
    });
    const disabled = UiTutorial.buildControlView(false, 'beginner');
    assert.deepStrictEqual(disabled, {
        enabled: false,
        selectedLevel: 'beginner',
        toggleText: 'ガイド OFF',
        toggleAriaPressed: 'false',
        levelText: '初心者',
        levelAriaLabel: 'チュートリアルの詳しさ、現在 初心者向け',
        active: false,
    });
    assert.strictEqual(Object.isFrozen(disabled), true);
});

runTest('tutorial HTMLはtitle・body・tagをescapeして既存構造を維持する', () => {
    const escapeHtml = value => String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    assert.strictEqual(
        UiTutorial.buildHtml({
            title: '<案内>',
            body: 'A&B',
            tags: ['<駅>', '1&2'],
        }, escapeHtml),
        `
        <div class="tutorial-title">&lt;案内&gt;</div>
        <div class="tutorial-body">A&amp;B</div>
        <div class="tutorial-meta"><span class="tutorial-tag">&lt;駅&gt;</span><span class="tutorial-tag">1&amp;2</span></div>
    `
    );
});

runTest('tutorial HTMLは空メッセージで既存fallbackとtag省略を維持する', () => {
    const escapeHtml = value => String(value);

    assert.strictEqual(
        UiTutorial.buildHtml({ title: '', body: '', tags: [] }, escapeHtml),
        [
            '',
            '        <div class="tutorial-title">GUIDE</div>',
            '        <div class="tutorial-body"></div>',
            '        ',
            '    ',
        ].join('\n')
    );
});

runTest('狭い広場画面のガイドは開始時から折り畳み必要な時に全文を開ける', () => {
    for (const level of ['beginner', 'advanced']) {
        assert.strictEqual(UiTutorial.shouldCompact({ design: 'plaza', portrait: true, level, turnCount: 0 }), true);
        assert.strictEqual(UiTutorial.shouldCompact({ design: 'plaza', landscapeShort: true, level, turnCount: 1 }), true);
    }
    for (const options of [
        { design: 'plaza', portrait: false, landscapeShort: false, level: 'beginner', turnCount: 8 },
        { design: 'classic', portrait: true, level: 'beginner', turnCount: 1 },
    ]) assert.strictEqual(UiTutorial.shouldCompact(options), false);
    const html = UiTutorial.buildHtml({ title: 'ガイド', body: '全文', tags: ['手番'] }, String,
        { compact: true, expanded: true });
    assert.match(html, /<details class="plaza-guide-disclosure" open>/);
    assert.match(html, /<summary>ガイド：全文<\/summary>/);
    assert.match(html, /tutorial-body.*全文/);
});

runTest('カード卓のガイドは開始時と横持ちでも全文を折り畳む', () => {
    for (const portrait of [true, false]) {
        for (const level of ['beginner', 'advanced']) {
            assert.strictEqual(UiTutorial.shouldCompact({ design: 'cardboard', portrait, level, turnCount: 0 }), true);
        }
    }
});

runTest('オンラインの操作待ちガイドは同名の手番を席で案内する', () => {
    const options = makeOptions({ isOnlineGame: true, myPlayerIndex: 1 });
    options.game.players = [{ name: 'Alice' }, { name: 'Alice' }];
    const waiting = UiTutorial.getMessage(options);
    assert.ok(waiting.body.includes('席1 · Aliceの操作待ち'));
    assert.strictEqual(waiting.tags[0], '席1 · Alice');
});

runTest('ガイドは取得順の先頭操作を示し、改装屋はモール建設済みでも8コインと案内する', () => {
    const { GameManager, createCardByName } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.addCard(createCardByName('ビジネスセンター'));
    current.addCard(createCardByName('テレビ局'));
    game.rollDice(6);
    const message = tutorialLevel => UiTutorial.getMessage({ ...makeOptions(), game, tutorialLevel });
    assert.strictEqual(message('beginner').tags[0], 'ビジネスセンター');
    assert.strictEqual(game.skipBusiness(), true);
    assert.strictEqual(message('advanced').tags[0], 'テレビ局');

    game.resetPendingState();
    current.cards = [createCardByName('改装屋')];
    current.landmarks['ショッピングモール'] = true;
    game.lastDiceResult = 4;
    game.processIncome();
    assert.match(message('beginner').body, /8コイン/);
    for (const level of ['beginner', 'advanced']) {
        assert.deepStrictEqual(message(level).tags, ['改装屋', '+8コイン']);
    }
});

runTest('最初の手番で実在庫から発動条件を比較し、建設後の相手の出目と照合する', () => {
    const rt = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new rt.GameManager(2);
    const player = game.currentPlayer();
    const options = {
        ...makeOptions(), game,
        phases: rt.GAME_PHASES, buildLogType: rt.LOG_TYPES.BUILD, normalEffect: rt.CARD_EFFECTS.NORMAL,
        cards: rt.CARDS, enabledCards: new Set(['麦畑', '牧場', 'パン屋']),
        cardIncome: (card, owner) => rt.GameManager.calcCardIncome(card, owner, game),
    };
    const body = () => UiTutorial.getMessage(options).body;
    assert.match(body(), /ランドマーク.*麦畑は誰が振っても、1で1コイン.*パン屋は自分が振ったときだけ、2・3/);
    game.rollDice(1);
    assert.match(body(), /麦畑を追加.*牧場を建設.*誰が振っても、2/);
    options.getShopStockCount = (_, card) => card.name === '牧場' ? 0 : 1;
    assert.doesNotMatch(body(), /牧場/);
    options.enabledCards.clear();
    assert.match(body(), /駅.*勝利/);
    assert.strictEqual(game.buildCard(rt.createCardByName('牧場')), true);
    assert.match(body(), /牧場は誰が振っても、2で営業中の1枚につき1コイン.*相手の手番/);
    assert.doesNotMatch(UiTutorial.getMessage({ ...options, tutorialLevel: 'advanced' }).body, /牧場/);
    const coins = player.coins;
    game.nextTurn();
    game.rollDice(2);
    assert.strictEqual(player.coins, coins + 1);
});

runTest('勝利条件と出目の短い案内は実際の目標数と各人の初手に合わせる', () => {
    const rt = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new rt.GameManager(4);
    const options = {
        ...makeOptions(), game, enabledLandmarks: game.enabledLandmarks,
        phases: rt.GAME_PHASES, normalEffect: rt.CARD_EFFECTS.NORMAL,
        cardIncome: (card, owner) => rt.GameManager.calcCardIncome(card, owner, game),
    };
    const message = extra => UiTutorial.getMessage({ ...options, ...extra });
    assert.deepStrictEqual(message().opening, {
        goal: 'ランドマーク6つで勝利', income: '1で麦畑、2・3でパン屋から収入',
    });
    game.currentPlayerIndex = game.turnCount = 3;
    options.enabledLandmarks = new Set(['役所', '駅']);
    assert.strictEqual(message().opening.goal, 'ランドマーク「駅」で勝利');
    assert.strictEqual(message({ isOnlineGame: true, myPlayerIndex: 3 }).opening.goal, message().opening.goal);
    assert.strictEqual(message({ isOnlineGame: true, myPlayerIndex: 0 }).opening, undefined);
    assert.strictEqual(message({ currentCpuPlayerAt: () => ({}) }).opening, undefined);
    assert.strictEqual(message({ tutorialLevel: 'advanced' }).opening, undefined);
    game.currentPlayer().makeDormant(game.currentPlayer().cards[0]);
    assert.doesNotMatch(message().opening.income, /麦畑|パン屋/);
    game.turnCount = 4;
    assert.strictEqual(message().opening, undefined);
});

runTest('ITベンチャーのガイドは所持0コインで積立を勧めない', () => {
    for (const tutorialLevel of ['beginner', 'advanced']) {
        const options = makeOptions({ tutorialLevel, current: { name: 'Alice', coins: 0 },
            game: { phase: 'pending', pendingIT: true } });
        assert.match(UiTutorial.getMessage(options).body, /1コイン必要.*積み立てずに進/);
        options.game.currentPlayer().coins = 1;
        assert.doesNotMatch(UiTutorial.getMessage(options).body, /積み立てずに/);
    }
});

runTest('特別な効果やランドマークの建設を定額収入と誤案内しない', () => {
    const rt = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new rt.GameManager(2);
    const options = {
        ...makeOptions(), game, phases: rt.GAME_PHASES, buildLogType: rt.LOG_TYPES.BUILD,
        normalEffect: rt.CARD_EFFECTS.NORMAL, cards: rt.CARDS, enabledCards: new Set(['チーズ工場']),
        cardIncome: (card, owner) => rt.GameManager.calcCardIncome(card, owner, game),
    };
    game.rollDice(1);
    game.currentPlayer().coins = 10;
    assert.doesNotMatch(UiTutorial.getMessage(options).body, /収入が.*増えます/);
    assert.strictEqual(game.buildLandmark('駅'), true);
    assert.doesNotMatch(UiTutorial.getMessage(options).body, /1枚につき/);
});

runTest('休業中の同名施設は営業中の枚数に含めない', () => {
    const rt = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new rt.GameManager(2);
    const current = game.currentPlayer();
    current.makeDormant(current.cards.find(card => card.name === '麦畑'));
    const options = {
        ...makeOptions(), game, phases: rt.GAME_PHASES, buildLogType: rt.LOG_TYPES.BUILD,
        normalEffect: rt.CARD_EFFECTS.NORMAL,
        cardIncome: (card, owner) => rt.GameManager.calcCardIncome(card, owner, game),
    };
    assert.doesNotMatch(UiTutorial.getMessage(options).body, /麦畑は誰が/);
    game.rollDice(2);
    assert.strictEqual(game.buildCard(rt.createCardByName('麦畑')), true);
    assert.match(UiTutorial.getMessage(options).body, /麦畑.*営業中の1枚につき1コイン/);
    const before = current.coins;
    game.nextTurn();
    game.rollDice(1);
    assert.strictEqual(current.coins, before + 1);
    assert.strictEqual(current.countCard('麦畑'), 2);
});
