const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const { loadCPURuntime } = require('./helpers/runtime-loaders');

const runtime = loadCPURuntime();
const { CPU, GameManager, Player, createCardByName, CARDS, LANDMARK_NAMES } = runtime;

// ===== evalCard =====

runTest('evalCard: NORMALカードはincome値をそのまま返す', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const player = game.currentPlayer();
    const wheat = createCardByName('麦畑'); // income 1
    assert.strictEqual(cpu.evalCard(wheat, game, player), 1);
    const mine = createCardByName('鉱山'); // income 5
    assert.strictEqual(cpu.evalCard(mine, game, player), 5);
});

runTest('evalCard: STADIUMは収入に全体妨害価値を上乗せする', () => {
    const cpu = new CPU("normal");
    const game2p = new GameManager(2);
    const player2 = game2p.currentPlayer();
    const stadium = createCardByName('スタジアム'); // income 2
    assert.strictEqual(cpu.evalCard(stadium, game2p, player2), 4);

    const game4p = new GameManager(4);
    const player4 = game4p.currentPlayer();
    assert.ok(cpu.evalCard(stadium, game4p, player4) > 7);
});

runTest('evalCard: TVは奪う収入と単体妨害価値を合算する', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const opponent = game.players[1];
    opponent.coins = 3;
    const tv = createCardByName('テレビ局'); // income 5
    assert.strictEqual(cpu.evalCard(tv, game, current), 6);

    opponent.coins = 10;
    assert.strictEqual(cpu.evalCard(tv, game, current), 10);

    opponent.coins = 0;
    assert.strictEqual(cpu.evalCard(tv, game, current), 0);
});

runTest('TV評価: expert はランドマーク阻止価値を見積もる', () => {
    const cpu = new CPU("expert", { expertBehaviorFlags: { tvLandmarkDenial: true } });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const opponent = game.players[1];
    game.enabledLandmarks = new Set([LANDMARK_NAMES.STATION]);
    opponent.coins = Player.landmarkCost(LANDMARK_NAMES.STATION);

    assert.ok(cpu._tvLandmarkDenialValue(opponent, Math.min(5, opponent.coins), game) > 0);
    assert.ok(cpu._estimateTvValue(game, current) > 5);
});

runTest('evalCard: BUSINESSは交換価値があれば正の値を返す', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    current.cards = [createCardByName('パン屋'), createCardByName('麦畑')];
    current.dormantCards = [];
    target.cards = [createCardByName('牧場'), createCardByName('鉱山')];
    target.dormantCards = [];
    const business = createCardByName('ビジネスセンター');

    assert.ok(cpu.evalCard(business, game, current) > 0);
});

runTest('evalCard: CLEANINGは相手の強いactiveカードが多いほど上がる', () => {
    const cpu = new CPU("normal");
    const fewGame = new GameManager(3);
    const manyGame = new GameManager(3);
    const fewCurrent = fewGame.currentPlayer();
    const manyCurrent = manyGame.currentPlayer();
    const cleaning = createCardByName('清掃業');

    fewGame.players[1].cards = [createCardByName('カフェ')];
    fewGame.players[1].dormantCards = [];
    fewGame.players[2].cards = [createCardByName('パン屋')];
    fewGame.players[2].dormantCards = [];

    manyGame.players[1].cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    manyGame.players[1].dormantCards = [];
    manyGame.players[2].cards = [createCardByName('パン屋'), createCardByName('パン屋')];
    manyGame.players[2].dormantCards = [];

    assert.ok(cpu.evalCard(cleaning, manyGame, manyCurrent) > cpu.evalCard(cleaning, fewGame, fewCurrent));
});

runTest('evalCard: CLEANINGは自分の主力も巻き込むと下がる', () => {
    const cpu = new CPU("normal");
    const safeGame = new GameManager(3);
    const riskyGame = new GameManager(3);
    const safeCurrent = safeGame.currentPlayer();
    const riskyCurrent = riskyGame.currentPlayer();
    const cleaning = createCardByName('清掃業');

    safeGame.players[1].cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    safeGame.players[1].dormantCards = [];
    safeGame.players[2].cards = [createCardByName('パン屋')];
    safeGame.players[2].dormantCards = [];

    riskyCurrent.cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    riskyCurrent.dormantCards = [];
    riskyGame.players[1].cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    riskyGame.players[1].dormantCards = [];
    riskyGame.players[2].cards = [createCardByName('パン屋')];
    riskyGame.players[2].dormantCards = [];

    assert.ok(cpu.evalCard(cleaning, safeGame, safeCurrent) > cpu.evalCard(cleaning, riskyGame, riskyCurrent));
});

runTest('evalCard: PUBLISHERは収入と全体妨害価値を合算する', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    target.coins = 5;
    target.cards = [createCardByName('カフェ'), createCardByName('コンビニ'), createCardByName('麦畑')];
    target.dormantCards = [];
    const publisher = createCardByName('出版社');

    assert.strictEqual(cpu.evalCard(publisher, game, current), 4);
});

runTest('evalCard: PUBLISHERは相手のactive restaurant/shop枚数が多いほど上がる', () => {
    const cpu = new CPU("normal");
    const fewGame = new GameManager(2);
    const manyGame = new GameManager(2);
    const fewCurrent = fewGame.currentPlayer();
    const manyCurrent = manyGame.currentPlayer();
    const fewTarget = fewGame.players[1];
    const manyTarget = manyGame.players[1];
    const publisher = createCardByName('出版社');

    fewTarget.coins = 5;
    fewTarget.cards = [createCardByName('カフェ')];
    fewTarget.dormantCards = [];

    manyTarget.coins = 5;
    manyTarget.cards = [createCardByName('カフェ'), createCardByName('コンビニ'), createCardByName('パン屋')];
    manyTarget.dormantCards = [];

    assert.ok(cpu.evalCard(publisher, manyGame, manyCurrent) > cpu.evalCard(publisher, fewGame, fewCurrent));
});

runTest('evalCard: TAXOFFICEは10コイン以上の相手だけを対象にする', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(3);
    const current = game.currentPlayer();
    game.players[1].coins = 9;
    game.players[2].coins = 10;
    const tax = createCardByName('税務署');

    assert.ok(cpu.evalCard(tax, game, current) > 8.1);
});

runTest('evalCard: ITSTARTUPは積立額と相手所持コインのminで見る', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.itVentureCoins = 3;
    game.players[1].coins = 1;
    game.players[2].coins = 5;
    const it = createCardByName('ITベンチャー');

    assert.ok(Math.abs(cpu.evalCard(it, game, current) - 8.91) < 1e-9);
});

runTest('evalCard: ITSTARTUPは追加積立余地が大きいほど購入価値が上がる', () => {
    const cpu = new CPU("normal");
    const lowBudget = new GameManager(3);
    const highBudget = new GameManager(3);
    const lowPlayer = lowBudget.currentPlayer();
    const highPlayer = highBudget.currentPlayer();
    const it = createCardByName('ITベンチャー');
    lowPlayer.coins = 0;
    highPlayer.coins = 3;
    lowBudget.players[1].coins = 4;
    lowBudget.players[2].coins = 4;
    highBudget.players[1].coins = 4;
    highBudget.players[2].coins = 4;

    assert.ok(cpu.evalCard(it, highBudget, highPlayer) > cpu.evalCard(it, lowBudget, lowPlayer));
});

runTest('evalCard: RENOVATIONは建設済みランドマークがなければ0になる', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const renovation = createCardByName('改装屋');

    assert.strictEqual(cpu.evalCard(renovation, game, current), 0);
});

runTest('evalCard: RENOVATIONは複数所持で追加1枚の限界価値を下げる', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const renovation = createCardByName('改装屋');
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;

    const first = cpu.evalCard(renovation, game, current);
    current.addCard(createCardByName('改装屋'));
    const second = cpu.evalCard(renovation, game, current);

    assert.ok(second < first);
});

runTest('改装屋 received/owned: 複数所持で相手に押し付ける価値が負になりうる', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    const renovation = createCardByName('改装屋');

    target.addCard(createCardByName('改装屋'));
    target.addCard(createCardByName('改装屋'));
    target.landmarks[LANDMARK_NAMES.STATION] = true;
    target.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    target.landmarks[LANDMARK_NAMES.HARBOR] = true;
    target.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    target.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    target.landmarks[LANDMARK_NAMES.AIRPORT] = true;

    assert.ok(cpu._receivedCardValue(renovation, game, target) < 0);
    assert.ok(cpu._ownedCardValue(renovation, game, target) < cpu._receivedCardValue(renovation, game, target) + 10);
    assert.ok(current.countCard('改装屋') === 0);
});

runTest('貸金業 received/owned: 受け取り価値は負で、枚数に比例して悪化する', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const target = game.players[1];
    const loan = createCardByName('貸金業');

    const firstReceived = cpu._receivedCardValue(loan, game, target);
    target.addCard(createCardByName('貸金業'));
    const secondReceived = cpu._receivedCardValue(loan, game, target);
    const owned = cpu._ownedCardValue(loan, game, target);

    assert.ok(firstReceived < 0);
    assert.ok(secondReceived < firstReceived);
    assert.ok(owned < 0);
});

runTest('evalCard: PARKはいったん0として扱う', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(3);
    const current = game.currentPlayer();
    current.coins = 1;
    game.players[1].coins = 10;
    game.players[2].coins = 20;
    const park = createCardByName('公園');

    assert.strictEqual(cpu.evalCard(park, game, current), 0);
});

runTest('条件付き赤評価: 高級フレンチは相手が条件達成で上がる', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    const french = createCardByName('高級フレンチ');

    assert.strictEqual(cpu._estimateConditionalRedValue(french, game, current), 0);
    target.landmarks[LANDMARK_NAMES.STATION] = true;
    target.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    target.coins = 6;
    assert.strictEqual(cpu._estimateConditionalRedValue(french, game, current), 5);
    target.coins = 2;
    assert.strictEqual(cpu._estimateConditionalRedValue(french, game, current), 5);
    assert.strictEqual(cpu._cardActivationValue(french, game, current, target, 5), 2);
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    assert.strictEqual(cpu._estimateConditionalRedValue(french, game, current), 6);
    assert.strictEqual(cpu._cardActivationValue(french, game, current, target, 5), 2);
    target.coins = 10;
    assert.strictEqual(cpu._cardActivationValue(french, game, current, target, 5), 6);
});

runTest('条件付き赤評価: 会員制BARは相手が条件達成で上がる', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    const memberBar = createCardByName('会員制BAR');

    target.coins = 6;
    assert.strictEqual(cpu._estimateConditionalRedValue(memberBar, game, current), 0);
    target.landmarks[LANDMARK_NAMES.STATION] = true;
    target.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    target.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    assert.strictEqual(cpu._estimateConditionalRedValue(memberBar, game, current), 6);
    target.coins = 2;
    assert.strictEqual(cpu._estimateConditionalRedValue(memberBar, game, current), 4);
});

runTest('_cardActivationValue: 赤カードのモール加算は支払う側ではなく所有者を見る', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const owner = game.currentPlayer();
    const roller = game.players[1];
    const cafe = createCardByName('カフェ');

    roller.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    assert.strictEqual(cpu._cardActivationValue(cafe, game, owner, roller, 3), 1);

    owner.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    assert.strictEqual(cpu._cardActivationValue(cafe, game, owner, roller, 3), 2);
});

runTest('_cardActivationValue: 寿司屋は出目プレイヤーではなく所有者の港で評価する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const owner = game.currentPlayer();
    const roller = game.players[1];
    const sushi = createCardByName('寿司屋');

    roller.landmarks[LANDMARK_NAMES.HARBOR] = true;
    assert.strictEqual(cpu._cardActivationValue(sushi, game, owner, roller, 1), 0);

    owner.landmarks[LANDMARK_NAMES.HARBOR] = true;
    assert.strictEqual(cpu._cardActivationValue(sushi, game, owner, roller, 1), 3);
});

runTest('_cardActivationValue: コーン畑はランドマーク2軒目以降では収入0として見る', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const owner = game.currentPlayer();
    const cornfield = createCardByName('コーン畑');

    assert.strictEqual(cpu._cardActivationValue(cornfield, game, owner, owner, 2), 1);
    owner.landmarks[LANDMARK_NAMES.STATION] = true;
    owner.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    assert.strictEqual(cpu._cardActivationValue(cornfield, game, owner, owner, 2), 0);
    assert.strictEqual(cpu._cardSelfIncomeValue(cornfield, game, owner, owner, 2), 0);
});

runTest('evalCard: HARBORは港ランドマーク所持でfullスコア、未所持で0.4倍', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const player = game.currentPlayer();
    const sanma = createCardByName('サンマ漁船'); // effect=harbor, income 3

    // 港未所持
    assert.strictEqual(cpu.evalCard(sanma, game, player), sanma.income * 0.4);

    // 港所持
    player.landmarks[LANDMARK_NAMES.HARBOR] = true;
    assert.strictEqual(cpu.evalCard(sanma, game, player), sanma.income);
});

runTest('evalCard: TUNAは港ランドマーク所持で7、未所持で0', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const player = game.currentPlayer();
    const tuna = createCardByName('マグロ漁船');

    assert.strictEqual(cpu.evalCard(tuna, game, player), 0);

    player.landmarks[LANDMARK_NAMES.HARBOR] = true;
    assert.strictEqual(cpu.evalCard(tuna, game, player), 7);
});

runTest('evalCard: CHEESEはcalcCardIncomeで牧場枚数×incomeを返す', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const player = game.currentPlayer();
    player.cards = [createCardByName('牧場'), createCardByName('牧場')];
    player.dormantCards = [];
    const cheese = createCardByName('チーズ工場'); // income 3
    // 2牧場 × 3 = 6
    assert.strictEqual(cpu.evalCard(cheese, game, player), 6);

    player.cards = [];
    assert.strictEqual(cpu.evalCard(cheese, game, player), 0);
});

runTest('出目評価: 複数席の赤は緑の収入前の残高を共有し、青収入は別に評価する', () => {
    for (const difficulty of ['strong', 'expert']) {
        const cpu = new CPU(difficulty, { expertRollRiskMode: 'red' });
        const game = new GameManager(4);
        const current = game.currentPlayer();
        current.cards = [createCardByName('パン屋')];
        for (const opponent of game.players.slice(1)) opponent.cards = [createCardByName('カフェ')];
        game.players[1].cards.push(createCardByName('カフェ'));
        game.lastDiceResult = 3;
        for (const balance of [0, 1, 6]) {
            current.coins = balance;
            const score = cpu._estimateRollScoreCached(game, 3);
            assert.strictEqual(cpu._estimateOpponentRedRisk(game, 3), Math.min(balance, 4));
            game.processIncome();
            assert.strictEqual(score, current.coins - balance);
        }
        current.coins = 0;
        game.players[1].cards.push(createCardByName('コーン畑'));
        assert.strictEqual(cpu._estimateRollScore(game, 3), 1 - 0.7);
    }
});

runTest('出目評価: スタジアムは各席が払える額を収入と妨害に反映する', () => {
    for (const difficulty of ['strong', 'expert']) {
        for (const balances of [[0], [1], [0, 1, 7]]) {
            const cpu = new CPU(difficulty);
            const game = new GameManager(balances.length + 1);
            const player = game.currentPlayer();
            const stadium = createCardByName('スタジアム');
            player.cards = [stadium];
            balances.forEach((coins, i) => { game.players[i + 1].coins = coins; });
            const before = player.coins;
            const income = cpu._cardSelfIncomeValue(stadium, game, player, player, 6);
            const score = cpu._estimateRollScore(game, 6);
            game.lastDiceResult = 6;
            game.processIncome();
            assert.strictEqual(income, player.coins - before);
            assert.strictEqual(score, income + Math.min(2, income));
        }
    }
});

runTest('出目評価: テレビ局は所有順にかかわらずスタジアム徴収後の残高を使う', () => {
    for (const difficulty of ['strong', 'expert']) {
        const cpu = new CPU(difficulty);
        for (const balance of [2, 3, 10]) {
            const game = new GameManager(2);
            const player = game.currentPlayer();
            const target = game.players[1];
            target.coins = balance;
            const tv = createCardByName('テレビ局');
            const stadium = createCardByName('スタジアム');
            player.cards = balance === 3 ? [stadium, tv] : [tv, stadium];
            const before = player.coins;
            const income = player.cards.reduce((sum, card) =>
                sum + cpu._cardSelfIncomeValue(card, game, player, player, 6), 0);
            if (balance === 2) assert.strictEqual(cpu._estimateRollScore(game, 6), 4);
            assert.strictEqual(target.coins, balance);
            game.lastDiceResult = 6;
            game.processIncome();
            if (game.pendingTV) game.resolveTV(1);
            assert.strictEqual(income, player.coins - before);
            assert.strictEqual(income, Math.min(balance, 7));
        }
    }
});

runTest('estimateRollScore: 自分の正の収入部分だけ30でcapし、妨害価値は残す', () => {
    const cpu = new CPU("expert", { expertPurpose: 'live', expertPreset: 'v2simple', expertIncomeCapMode: 'hard30' });
    const game = new GameManager(4);
    const player = game.currentPlayer();
    const stadium = createCardByName('スタジアム');
    player.cards = new Array(10).fill(null).map(() => createCardByName('スタジアム'));
    for (const opponent of game.players.slice(1)) opponent.coins = 20;
    player.dormantCards = [];
    const score = cpu._estimateRollScore(game, stadium.diceNums[0]);
    assert.strictEqual(score, 50);
});

runTest('buildEV comboUnlockBonus: 将来の未所持コンボ先だけ薄く加点する', () => {
    const cpu = new CPU("expert", { expertPurpose: 'live', expertPreset: 'v2simple', expertComboMode: 'unlock' });
    const game = new GameManager(2);
    const player = game.currentPlayer();
    player.landmarks[LANDMARK_NAMES.STATION] = true;
    const ranch = createCardByName('牧場');
    const shopStock = Object.fromEntries(CARDS.map(card => [card.name, 6]));

    const before = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: ranch }, shopStock);
    assert.ok(before.comboUnlockBonus > 0);

    player.cards.push(createCardByName('チーズ工場'));
    const after = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: ranch }, shopStock);
    assert.strictEqual(after.comboUnlockBonus, 0);
});

runTest('buildEV combo core: 汎用農園市場と飲食店コンボは対象外にする', () => {
    const cpu = new CPU("expert", { expertPurpose: 'live', expertPreset: 'v2simple', expertComboMode: 'core' });
    const game = new GameManager(2);
    const player = game.currentPlayer();
    player.landmarks[LANDMARK_NAMES.STATION] = true;
    const shopStock = Object.fromEntries(CARDS.map(card => [card.name, 6]));

    const ranch = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: createCardByName('牧場') }, shopStock);
    const wheat = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: createCardByName('麦畑') }, shopStock);
    const cafe = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: createCardByName('カフェ') }, shopStock);

    assert.ok(ranch.comboUnlockBonus > 0);
    assert.strictEqual(wheat.comboUnlockBonus, 0);
    assert.strictEqual(cafe.comboUnlockBonus, 0);
});

runTest('_cardDependencyValue: ワイナリーはブドウ園枚数を参照する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const player = game.currentPlayer();
    player.cards = [createCardByName('ブドウ園'), createCardByName('ブドウ園')];
    player.dormantCards = [];

    assert.strictEqual(cpu._cardDependencyValue(createCardByName('ワイナリー'), player, game), 2.4);
});

runTest('_cardDependencyValue: 青果市場と工場系は実ルールと同じ所有施設を参照する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const player = game.currentPlayer();
    const opponent = game.players[1];
    player.cards = [
        createCardByName('麦畑'),
        createCardByName('リンゴ園'),
        createCardByName('カフェ'),
        createCardByName('ファミレス'),
        createCardByName('パン屋'),
    ];
    opponent.cards = [createCardByName('寿司屋'), createCardByName('パン屋')];
    player.dormantCards = [player.cards[2]];
    opponent.dormantCards = [];

    assert.strictEqual(cpu._cardDependencyValue(createCardByName('青果市場'), player, game), 2.6);
    assert.strictEqual(cpu._cardDependencyValue(createCardByName('食品倉庫'), player, game), 1.8);
    assert.strictEqual(cpu._cardDependencyValue(createCardByName('ドリンク工場'), player, game), 2.7);
});

runTest('buildEV tempo bonus: 購入後の残金を薄く加点できる', () => {
    const cpu = new CPU("expert", { expertPurpose: 'live', expertPreset: 'v2simple', expertBuildTempoWeight: 0.1 });
    const game = new GameManager(2);
    const player = game.currentPlayer();
    player.coins = 3;
    const wheat = createCardByName('麦畑');
    const breakdown = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: wheat });
    assert.ok(breakdown.tempoBonus > 0);
    assert.strictEqual(breakdown.total, breakdown.baseEv + breakdown.comboUnlockBonus + breakdown.tempoBonus - breakdown.lateBasicDuplicatePenalty);
});

runTest('buildEV red opponent turn bonus: expert v2 simple は赤カードの相手ターン価値を薄く加点する', () => {
    const cpu = new CPU("expert", { expertPurpose: 'live', expertPreset: 'v2simple' });
    const game = new GameManager(3);
    const cafe = createCardByName('カフェ');
    const wheat = createCardByName('麦畑');

    const red = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: cafe });
    const blue = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: wheat });

    assert.ok(red.redOpponentTurnBonus > 0);
    assert.strictEqual(blue.redOpponentTurnBonus, 0);
    assert.strictEqual(
        red.total,
        red.baseEv + red.comboUnlockBonus + red.tempoBonus + red.redOpponentTurnBonus - red.lateBasicDuplicatePenalty - red.renovationRiskPenalty
    );
});

runTest('buildEV red opponent turn bonus: expert v2 simple は条件付き赤の購入将来価値を使う', () => {
    const cpu = new CPU("expert", { expertPurpose: 'live', expertPreset: 'v2simple' });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const target = game.players[1];
    target.landmarks[LANDMARK_NAMES.STATION] = true;
    target.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    target.coins = 1;
    const french = createCardByName('高級フレンチ');
    current.cards.push(french);

    assert.strictEqual(cpu._cardActivationValue(french, game, current, target, 5), 1);
    assert.strictEqual(cpu._expertV2SimpleRedOpponentFutureValue(french, game, current, target), 5);
    const breakdown = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: french });
    assert.ok(breakdown.redOpponentTurnBonus > 0.1);
});


runTest('buildEV late duplicate guard: expert v2 simple は終盤の低EV基本カード重複だけを減点する', () => {
    const cpu = new CPU("expert", { expertPurpose: 'live', expertPreset: 'v2simple' });
    const game = new GameManager(4);
    const player = game.currentPlayer();
    player.landmarks[LANDMARK_NAMES.STATION] = true;
    player.landmarks[LANDMARK_NAMES.HARBOR] = true;
    player.cards = [createCardByName('ピザ屋'), createCardByName('ピザ屋')];
    player.dormantCards = [];

    const pizza = createCardByName('ピザ屋');
    const bakery = createCardByName('パン屋');
    const penalty = cpu._expertV2SimpleLateBasicDuplicatePenalty(game, { type: 'card', card: pizza }, 0.3);
    const highEv = cpu._expertV2SimpleLateBasicDuplicatePenalty(game, { type: 'card', card: pizza }, 0.8);
    const bakeryPenalty = cpu._expertV2SimpleLateBasicDuplicatePenalty(game, { type: 'card', card: bakery }, 0.3);

    assert.ok(penalty > 0);
    assert.strictEqual(highEv, 0);
    assert.strictEqual(bakeryPenalty, 0);
});

runTest('buildEV renovation risk: expert v2 simple は改装屋2枚目以降を薄く減点する', () => {
    const cpu = new CPU("expert", { expertPurpose: 'live', expertPreset: 'v2simple' });
    const game = new GameManager(2);
    const renovation = createCardByName('改装屋');

    const first = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: renovation });
    assert.strictEqual(first.renovationRiskPenalty, 0);

    game.currentPlayer().addCard(createCardByName('改装屋'));
    const second = cpu._scoreExpertV2SimpleBuildOptionBreakdown(game, { type: 'card', card: renovation });
    assert.ok(second.renovationRiskPenalty > 0);
    assert.strictEqual(
        second.total,
        second.baseEv + second.comboUnlockBonus + second.tempoBonus - second.lateBasicDuplicatePenalty - second.renovationRiskPenalty
    );
});

// ===== _landmarkUrgency =====

runTest('_landmarkUrgency: 駅はbuiltCount<2で緊急度8、>=2で5を返す', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    // ランドマーク0個（builtCount=0 < 2）→ 緊急度8
    assert.strictEqual(cpu._landmarkUrgency(LANDMARK_NAMES.STATION, current, game), 8);

    // ランドマーク1個（builtCount=1 < 2）→ 緊急度8
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    assert.strictEqual(cpu._landmarkUrgency(LANDMARK_NAMES.STATION, current, game), 8);

    // ランドマーク2個（builtCount=2 >= 2）→ 緊急度5
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    assert.strictEqual(cpu._landmarkUrgency(LANDMARK_NAMES.STATION, current, game), 5);
});

runTest('_landmarkUrgency: ショッピングモールは対象カードが多いほど高くなる', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    current.cards = [createCardByName('パン屋'), createCardByName('カフェ')];
    const base = cpu._landmarkUrgency(LANDMARK_NAMES.SHOPPING_MALL, current, game);

    current.cards = [
        createCardByName('パン屋'),
        createCardByName('カフェ'),
        createCardByName('コンビニ'),
        createCardByName('カフェ'),
        createCardByName('パン屋'),
    ];
    assert.ok(cpu._landmarkUrgency(LANDMARK_NAMES.SHOPPING_MALL, current, game) > base);
});

runTest('_landmarkUrgency: 港は関連カードと特にマグロ漁船で高くなる', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    current.cards = [createCardByName('麦畑')];
    const base = cpu._landmarkUrgency(LANDMARK_NAMES.HARBOR, current, game);

    current.cards = [createCardByName('サンマ漁船')];
    const withHarborCard = cpu._landmarkUrgency(LANDMARK_NAMES.HARBOR, current, game);
    assert.ok(withHarborCard > base);

    current.cards = [createCardByName('マグロ漁船'), createCardByName('マグロ漁船')];
    assert.ok(cpu._landmarkUrgency(LANDMARK_NAMES.HARBOR, current, game) > withHarborCard);
});

runTest('_landmarkUrgency: 電波塔は進行局面や高分散構成で高くなる', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const base = cpu._landmarkUrgency(LANDMARK_NAMES.RADIO_TOWER, current, game);

    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    const progressed = cpu._landmarkUrgency(LANDMARK_NAMES.RADIO_TOWER, current, game);
    assert.ok(progressed > base);

    const game2 = new GameManager(2);
    const current2 = game2.currentPlayer();
    current2.landmarks[LANDMARK_NAMES.STATION] = true;
    current2.cards = [
        createCardByName('チーズ工場'),
        createCardByName('家具工場'),
        createCardByName('マグロ漁船'),
        createCardByName('テレビ局'),
    ];
    current2.dormantCards = [];
    assert.ok(cpu._landmarkUrgency(LANDMARK_NAMES.RADIO_TOWER, current2, game2) > base);
});

runTest('_landmarkUrgency: 空港は終盤や盤面成熟時に高くなる', () => {
    const cpu = new CPU("normal");
    const early = new GameManager(2);
    const late = new GameManager(2);

    late.currentPlayer().landmarks[LANDMARK_NAMES.STATION] = true;
    late.currentPlayer().landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    late.currentPlayer().landmarks[LANDMARK_NAMES.HARBOR] = true;
    late.currentPlayer().landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    late.currentPlayer().cards = [createCardByName('麦畑')];
    late.currentPlayer().dormantCards = [];

    assert.ok(
        cpu._landmarkUrgency(LANDMARK_NAMES.AIRPORT, late.currentPlayer(), late) >
        cpu._landmarkUrgency(LANDMARK_NAMES.AIRPORT, early.currentPlayer(), early)
    );
});

runTest('_landmarkUrgency: 遊園地は2個振り恩恵カードが多いと高くなる', () => {
    const cpu = new CPU("strong");
    const baseGame = new GameManager(2);
    const richGame = new GameManager(2);

    baseGame.currentPlayer().landmarks[LANDMARK_NAMES.STATION] = true;
    richGame.currentPlayer().landmarks[LANDMARK_NAMES.STATION] = true;
    richGame.currentPlayer().cards = [
        createCardByName('チーズ工場'),
        createCardByName('家具工場'),
        createCardByName('テレビ局'),
    ];
    richGame.currentPlayer().dormantCards = [];

    assert.ok(
        cpu._landmarkUrgency(LANDMARK_NAMES.AMUSEMENT_PARK, richGame.currentPlayer(), richGame) >
        cpu._landmarkUrgency(LANDMARK_NAMES.AMUSEMENT_PARK, baseGame.currentPlayer(), baseGame)
    );
});

runTest('_landmarkUrgency: 4人戦は2人戦以上にランドマークを急ぐ', () => {
    const cpu = new CPU("normal");
    const duel = new GameManager(2);
    const crowded = new GameManager(4);

    assert.ok(
        cpu._landmarkUrgency(LANDMARK_NAMES.STATION, crowded.currentPlayer(), crowded) >=
        cpu._landmarkUrgency(LANDMARK_NAMES.STATION, duel.currentPlayer(), duel)
    );
});

// ===== sortAffordable =====

runTest('CPU base card efficiency helper は sort/expert 候補の共通式を返す', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const player = game.currentPlayer();
    const bakery = createCardByName('パン屋');

    const expected = cpu.evalCard(bakery, game, player) *
        cpu._cardDiceFreq(bakery, game, player) /
        Math.max(bakery.cost, 1);
    assert.strictEqual(cpu._baseCardEfficiency(bakery, game, player), expected);
    assert.strictEqual(cpu.sortAffordable([bakery], game, player)[0].score, expected);
});

runTest('sortAffordable: ダイス確率を加味したスコア順にソートされる', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const player = game.currentPlayer();
    player.cards = [];
    player.dormantCards = [];

    // 駅なしでは自分ターン系カードは1個振り前提で評価される
    const cards = [createCardByName('麦畑'), createCardByName('鉱山'), createCardByName('パン屋')];
    const sorted = cpu.sortAffordable(cards, game, player);

    assert.strictEqual(sorted.length, 3);
    assert.strictEqual(sorted[0].card.name, '麦畑');
    assert.strictEqual(sorted[sorted.length - 1].card.name, '鉱山');
    // 全てスコアフィールドを持つ
    for (const entry of sorted) {
        assert.ok(typeof entry.score === 'number');
        assert.ok(typeof entry.card === 'object' && entry.card !== null);
    }
});

runTest('_cardDiceFreq: 緑/紫は自分の駅所持で高出目を評価しやすくなる', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const player = game.currentPlayer();
    const cheese = createCardByName('チーズ工場');

    const noStation = cpu._cardDiceFreq(cheese, game, player);
    player.landmarks[LANDMARK_NAMES.STATION] = true;
    const withStation = cpu._cardDiceFreq(cheese, game, player);

    assert.ok(withStation > noStation);
});

runTest('_cardDiceFreq: 赤は相手の駅所持で高出目を評価しやすくなる', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const player = game.currentPlayer();
    const target = game.players[1];
    const family = createCardByName('ファミレス');

    const noStation = cpu._cardDiceFreq(family, game, player);
    target.landmarks[LANDMARK_NAMES.STATION] = true;
    const withStation = cpu._cardDiceFreq(family, game, player);

    assert.ok(withStation > noStation);
});

runTest('_strongSoftCapValue: strong は大きすぎる単発収入を逓減評価する', () => {
    const cpu = new CPU("strong");

    assert.strictEqual(cpu._strongSoftCapValue(10), 10);
    assert.ok(cpu._strongSoftCapValue(20) < 20);
    assert.ok(cpu._strongSoftCapValue(40) < 30);
});

runTest('evalCard: 多人数戦では全体攻撃は維持しつつ赤カード偏重を抑える', () => {
    const cpu = new CPU("strong");
    const duel = new GameManager(2);
    const crowded = new GameManager(4);
    const redCard = createCardByName('カフェ');
    const stadium = createCardByName('スタジアム');

    assert.ok(cpu.evalCard(redCard, crowded, crowded.currentPlayer()) < cpu.evalCard(redCard, duel, duel.currentPlayer()));
    assert.ok(cpu.evalCard(stadium, crowded, crowded.currentPlayer()) >= cpu.evalCard(stadium, duel, duel.currentPlayer()));
});

runTest('evalCard: 4人戦では安定収入カードを2人戦以上に評価する', () => {
    const cpu = new CPU("strong");
    const duel = new GameManager(2);
    const crowded = new GameManager(4);
    const bakery = createCardByName('パン屋');

    assert.ok(cpu.evalCard(bakery, crowded, crowded.currentPlayer()) > cpu.evalCard(bakery, duel, duel.currentPlayer()));
});

runTest('strong tempo: 青/赤は駅未建設の相手が多いほど出目6以下カードを高く見る', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    const wheat = createCardByName('麦畑');
    const tuna = createCardByName('マグロ漁船');

    const earlyScore = cpu._scoreAffordablePurchase(wheat, game, current, { difficulty: "strong" });
    const earlyHighScore = cpu._scoreAffordablePurchase(tuna, game, current, { difficulty: "strong" });

    game.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[2].landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[3].landmarks[LANDMARK_NAMES.STATION] = true;

    const lateScore = cpu._scoreAffordablePurchase(wheat, game, current, { difficulty: "strong" });
    const lateHighScore = cpu._scoreAffordablePurchase(tuna, game, current, { difficulty: "strong" });

    assert.ok(earlyScore > lateScore);
    assert.ok(earlyHighScore < lateHighScore);
});

runTest('strong tempo: 緑/紫は相手ではなく自分の駅状況で出目帯を評価する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(4);
    const current = game.currentPlayer();
    const bakery = createCardByName('パン屋');
    const cheese = createCardByName('チーズ工場');

    game.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[2].landmarks[LANDMARK_NAMES.STATION] = true;
    game.players[3].landmarks[LANDMARK_NAMES.STATION] = true;

    current.landmarks[LANDMARK_NAMES.STATION] = false;
    const oneDieLow = cpu._scoreAffordablePurchase(bakery, game, current, { difficulty: "strong" });
    const oneDieHigh = cpu._scoreAffordablePurchase(cheese, game, current, { difficulty: "strong" });

    current.landmarks[LANDMARK_NAMES.STATION] = true;
    const twoDiceLow = cpu._scoreAffordablePurchase(bakery, game, current, { difficulty: "strong" });
    const twoDiceHigh = cpu._scoreAffordablePurchase(cheese, game, current, { difficulty: "strong" });

    assert.ok(oneDieLow > twoDiceLow);
    assert.ok(oneDieHigh < twoDiceHigh);
});

runTest('出版社の収入予測は休業中の飲食店と商店も数えて支払者の残高で上限を設ける', () => {
    const cpu = new CPU('expert');
    for (const coins of [1, 5]) {
        const game = new GameManager(2);
        const [owner, target] = game.players;
        const publisher = createCardByName('出版社');
        owner.cards = [publisher];
        target.cards = ['カフェ', 'コンビニ', '森林'].map(name => createCardByName(name));
        target.dormantCards = target.cards.slice();
        target.coins = coins;
        const prediction = cpu._cardSelfIncomeValue(publisher, game, owner, owner, 7);
        assert.strictEqual(prediction, Math.min(coins, 2));
        assert.strictEqual(cpu._estimatePublisherValue(game, owner), prediction * 2);
        const before = owner.coins;
        game.rollDice(7);
        assert.strictEqual(owner.coins - before, prediction);
    }
});

runTest('素材の休業は工場・市場の依存評価と相乗効果による購入を妨げない', () => {
    for (const [name, materials] of [
        ['チーズ工場', ['牧場', '牧場']], ['家具工場', ['森林', '鉱山']],
        ['ワイナリー', ['ブドウ園', 'ブドウ園']], ['フラワーショップ', ['花畑', '花畑']],
        ['青果市場', ['麦畑', '麦畑', '麦畑']],
    ]) {
        const cpu = new CPU('strong');
        const game = new GameManager(2);
        const player = game.currentPlayer();
        player.cards = materials.map(material => createCardByName(material));
        player.coins = 10;
        const card = createCardByName(name);
        const value = () => cpu._cardDependencyValue(card, player, game);
        const before = value();
        assert.ok(before > 0, name);
        player.dormantCards = player.cards.slice();
        assert.strictEqual(value(), before, name);
        let selected;
        cpu._buyCard = choice => { selected = choice.name; return true; };
        assert.ok(cpu._trySynergy(player, game, { [name]: 1 }), name);
        assert.strictEqual(selected, name);
    }
});
