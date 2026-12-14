const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { applyActionToMirror, serializeMirrorState } = require('../../../server');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

const rt = loadOnlineRuntime();
const {
    Player,
    CARDS,
    CARD_IDS,
    CARD_CATEGORIES,
    createCardByName,
    GAME_PHASES,
    LOG_TYPES,
} = rt;

runTest('restoreOnlineSnapshot はゲーム状態と在庫を復元する', () => {
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    rt.restoreOnlineSnapshot({
        players: [
            {
                name: 'Alice',
                coins: 7,
                cards: ['麦畑', 'パン屋'],
                dormantIndices: [1],
                landmarks: { 駅: true, ショッピングモール: false, 遊園地: false, 電波塔: false, 港: false, 空港: false },
                itVentureCoins: 2,
                hasYakusho: true,
            },
            {
                name: 'Bob',
                coins: 3,
                cards: ['麦畑'],
                dormantIndices: [],
                landmarks: { 駅: false, ショッピングモール: false, 遊園地: false, 電波塔: false, 港: false, 空港: false },
                itVentureCoins: 0,
                hasYakusho: true,
            },
        ],
        currentPlayerIndex: 1,
        phase: GAME_PHASES.BUILD,
        log: [{ type: LOG_TYPES.SYSTEM, message: 'test' }],
        lastDiceResult: 5,
        lastDice1: 2,
        lastDice2: 3,
        builtThisTurn: true,
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
        usedReroll: true,
        pendingTunaDice: [1, 2],
        turnCount: 4,
        hadAmusementParkAtRoll: true,
        shopStock: { 麦畑: 4, [CARD_IDS.BAKERY]: 5 },
    });
    const g = rt.getGame();
    assert.strictEqual(g.currentPlayerIndex, 1);
    assert.strictEqual(g.players[0].coins, 7);
    assert.strictEqual(g.players[0].dormantCards.length, 1);
    assert.strictEqual(rt.getShopStock()['麦畑'], 4);
    assert.strictEqual(rt.getShopStock()['パン屋'], 5);
    assert.strictEqual(g.turnCount, 4);
});

runTest('restoreOnlineSnapshot は古いsnapshotでcardsが欠落しても落ちない', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    const beforeCards = rt.getGame().players[0].cards.length;

    rt.restoreOnlineSnapshot({
        players: [
            {
                name: 'Alice',
                coins: 5,
                landmarks: { 駅: true },
            },
        ],
        currentPlayerIndex: 0,
        shopStock: {},
    });

    const g = rt.getGame();
    assert.strictEqual(g.players[0].coins, 5);
    assert.strictEqual(g.players[0].cards.length, beforeCards);
    assert.strictEqual(g.players[0].landmarks['駅'], true);
    assert.strictEqual(g.players[0].landmarks['ショッピングモール'], false);
    assert.strictEqual(g.players[0].landmarks['空港'], false);
});

runTest('buildOnlineSnapshot は server mirror snapshot と主要キーが一致する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);

    const clientSnapshot = rt.buildOnlineSnapshot();
    const serverSnapshot = serializeMirrorState(rt.getGame(), Object.assign({}, rt.getShopStock()));

    assert.deepStrictEqual(Object.keys(clientSnapshot).sort(), Object.keys(serverSnapshot).sort());
    assert.deepStrictEqual(Object.keys(clientSnapshot.players[0]).sort(), Object.keys(serverSnapshot.players[0]).sort());
});

runTest('client apply と server mirror は同じaction列から同じsnapshotへ収束する', () => {
    const runtime = loadOnlineRuntime();
    runtime.setEnabledCards(new Set(runtime.CARDS.map(card => card.name)));
    runtime.setEnabledLandmarks(new Set(runtime.Player.landmarkNames()));
    runtime.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);

    const serverGame = new runtime.GameManager(2);
    serverGame.players[0].name = 'Alice';
    serverGame.players[1].name = 'Bob';
    const serverStock = Object.assign({}, runtime.getShopStock());
    const actions = [
        { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] } },
        { action: 'buildCard', data: { cardName: '麦畑' } },
        { action: 'nextTurn', data: {} },
        { action: 'rollDice', data: { forceDice: 2, tunaDice: [1, 1] } },
        { action: 'buildCard', data: { cardName: 'パン屋' } },
    ];

    for (const entry of actions) {
        runtime.applyAction(entry.action, entry.data);
        assert.strictEqual(
            applyActionToMirror(serverGame, serverStock, entry.action, entry.data, runtime.createCardByName),
            true,
            entry.action
        );
    }

    const clientSnapshot = JSON.parse(JSON.stringify(runtime.buildOnlineSnapshot()));
    const serverSnapshot = JSON.parse(JSON.stringify(serializeMirrorState(serverGame, serverStock)));
    assert.deepStrictEqual(clientSnapshot, serverSnapshot);
});

runTest('online snapshot は build/restore/build でroundtripできる', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    const game = rt.getGame();
    game.players[0].coins = 8;
    game.players[0].cards.push(createCardByName('カフェ'));
    game.players[0].dormantCards = [game.players[0].cards[1]];
    game.players[0].landmarks['駅'] = true;
    game.players[0].itVentureCoins = 2;
    game.players[0].hasYakusho = false;
    game.currentPlayerIndex = 1;
    game.phase = GAME_PHASES.PENDING;
    game.log = [{ type: LOG_TYPES.SYSTEM, message: 'roundtrip' }];
    game.lastDiceResult = 10;
    game.lastDice1 = 4;
    game.lastDice2 = 6;
    game.builtThisTurn = true;
    game.pendingTV = 1;
    game.usedReroll = true;
    game.pendingTunaDice = [3, 4];
    game.turnCount = 7;
    game.hadAmusementParkAtRoll = true;
    rt.getShopStock()['カフェ'] = 5;
    rt.setUndoState({
        playerCoins: [4, 3],
        playerCardNames: [['麦畑'], ['麦畑']],
        playerDormantIndices: [[], []],
        playerLandmarks: [Object.assign({}, game.players[0].landmarks), Object.assign({}, game.players[1].landmarks)],
        playerItVenture: [0, 0],
        playerHasYakusho: [true, true],
        shopStock: Object.assign({}, rt.getShopStock()),
        builtThisTurn: false,
        log: [],
    });
    const snapshot = rt.buildOnlineSnapshot();

    rt.restoreOnlineSnapshot(snapshot);
    const roundtrip = rt.buildOnlineSnapshot();

    assert.deepStrictEqual(roundtrip, snapshot);
});

runTest('10種類市場はsnapshotなし再接続でも開始seedとaction replayの在庫を維持する', () => {
    for (const authority of [false, true]) {
        const client = loadOnlineRuntime();
        client.window.MACHIKORO_ONLINE_RESTORE_REPLAY_PLAN_AUTHORITY_ENABLED = authority;
        client.window.MACHIKORO_ONLINE_RESTORE_REPLAY_EFFECT_AUTHORITY_ENABLED = authority;
        client.initSocket();
        const handlers = client.getSocketHandlers();
        const payload = {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            playerOrder: [0, 1],
            enabledCards: client.CARDS.map(card => card.name),
            enabledLandmarks: client.Player.landmarkNames(),
            marketRule: 'ten-type', marketSeed: 12345,
            hostPlayerIndex: 0, cpuSpeed: 1500,
        };
        handlers.gameStart(payload);
        const actionLog = [{ action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] } }];
        assert.strictEqual(client.applyAction(actionLog[0].action, actionLog[0].data), true);
        const expectedStock = JSON.stringify(client.getShopStock());
        const expectedMarket = JSON.stringify(client.getGame().marketSupply);
        handlers.rejoinData({
            gameStartPayload: { ...payload }, stateSnapshot: null, actionLog, playerIndex: 0,
        });
        assert.strictEqual(client.getGame().marketSupply.seed, payload.marketSeed);
        assert.strictEqual(JSON.stringify(client.getShopStock()), expectedStock);
        assert.strictEqual(JSON.stringify(client.getGame().marketSupply), expectedMarket);
        assert.strictEqual(client.getGame().phase, GAME_PHASES.BUILD);
    }
});

runTest('公式オプション市場はonline建設・補充・snapshot復元で山札順を保つ', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(rt.CARDS.map(card => card.name)));
    rt.setEnabledLandmarks(new Set(rt.Player.landmarkNames()));
    rt.replaceMarketRuleSelection('ten-type');
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1], { marketSeed: 24680 });
    const game = rt.getGame();
    const stock = rt.getShopStock();
    const card = rt.CARDS.find(candidate =>
        candidate.category !== CARD_CATEGORIES.MAJOR && stock[candidate.name] > 0
    );
    assert.ok(card);
    const beforeDeck = game.marketSupply.deck.length;
    const copies = stock[card.name];
    for (let index = 0; index < copies; index++) {
        game.phase = GAME_PHASES.BUILD;
        game.builtThisTurn = false;
        game.currentPlayer().coins = 1000;
        assert.strictEqual(rt.applyAction('buildCard', { cardName: card.name }), true);
    }
    assert.ok(game.marketSupply.deck.length < beforeDeck, '売切れ時に山札から補充する');
    assert.ok(
        game.log.some(entry => entry.type === LOG_TYPES.SYSTEM && entry.message.startsWith('🏪 市場補充：')),
        'online action適用でも補充された施設名をログへ残す'
    );
    const snapshot = JSON.parse(JSON.stringify(rt.buildOnlineSnapshot()));
    const expectedMarket = JSON.parse(JSON.stringify(snapshot.marketSupply));
    assert.strictEqual(Object.prototype.hasOwnProperty.call(
        snapshot.marketSupply, 'pendingHighlightNames'
    ), false, '一時強調は再接続snapshotへ保存しない');
    rt.restoreOnlineSnapshot(snapshot);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.getGame().marketSupply)), expectedMarket);
    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(rt.buildOnlineSnapshot().marketSupply)),
        snapshot.marketSupply
    );
});

runTest('buildOnlineSnapshot は建設後のUndo状態を保持する', () => {
    const rt = loadOnlineRuntime();
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initOnlineGame(['Alice', 'Bob'], null, [0, 1]);
    rt.setUndoState({
        playerCoins: [4, 3],
        playerCardNames: [['麦畑'], ['麦畑']],
        playerDormantIndices: [[], []],
        playerLandmarks: [Object.assign({}, rt.getGame().players[0].landmarks), Object.assign({}, rt.getGame().players[1].landmarks)],
        playerItVenture: [0, 0],
        playerHasYakusho: [true, true],
        shopStock: Object.assign({}, rt.getShopStock()),
        builtThisTurn: false,
        log: [],
    });

    const snapshot = rt.buildOnlineSnapshot();

    assert.ok(snapshot.undoState);
    assert.deepStrictEqual(snapshot.undoState.playerCoins, [4, 3]);
});
