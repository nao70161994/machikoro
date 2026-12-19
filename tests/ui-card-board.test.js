'use strict';
const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const UiCardBoard = require('../js/uiCardBoard');
const { loadGameRuntime } = require('./helpers/runtime-loaders');
const { createCardByName } = loadGameRuntime();
const forest = createCardByName('森林');
const dormant = createCardByName('森林');
const player = { name: '<街の主>', coins: 9, cards: [forest, dormant], dormantCards: [dormant],
    landmarks: { '駅': true, '港': false, '役所': true } };
const options = { index: 1, selfIndex: 1, currentIndex: 0, enabledLandmarks: new Set(['駅', '港', '役所']),
    landmarkNames: ['駅', '港'], renderFacilityArt: (name, landmark) => `<svg data-test-art="${landmark ? 'landmark' : 'facility'}"></svg>` };

runTest('所有を種類で集約し出目・色分類・休業・正しい詳細actionを表示する', () => {
    const before = JSON.stringify(player);
    const html = UiCardBoard.buildPlayerHtml(player, options);
    assert.strictEqual((html.match(/data-card-name="森林"/g) || []).length, 1);
    assert.ok(html.includes('class="cardboard-count" data-multiple="true"'));
    assert.ok(html.includes('class="cardboard-count-label">所有 </span><span class="cardboard-count-value">×2</span>'));
    assert.ok(html.includes('休業 1枚 / 稼働 1枚'));
    assert.ok(html.includes('cardboard-card-blue'));
    assert.ok(html.includes('aria-label="森林。青、工業。青：全員の手番に発動。出目 5。所有 2枚。休業 1枚、稼働 1枚。建設費 3コイン。詳しい効果を表示"'));
    assert.ok(html.includes('data-card-cost="3"'));
    assert.ok(html.includes('青 · 工業'));
    assert.ok(html.includes('class="visually-hidden">工業。青：全員の手番に発動。詳しい効果を開く。'));
    assert.ok(html.includes('data-action="showLandmarkDetail" data-landmark-name="駅"'));
    assert.ok(html.includes('建設済'));
    assert.ok(html.includes('aria-label="駅、建設済。詳細を表示"'));
    assert.match(html, /class="cardboard-landmark-copy"><span class="cardboard-name">[^<]+<\/span><span class="cardboard-landmark-status">/);
    assert.ok(html.includes('未建設'));
    assert.ok(!html.includes('data-landmark-name="役所"'));
    assert.ok(html.includes('目標 1/2'));
    assert.ok(html.includes('class="cardboard-landmark-scroll-hint" aria-hidden="true" hidden>横にスクロール →</span>'));
    assert.ok(html.includes('&lt;街の主&gt;'));
    assert.strictEqual(JSON.stringify(player), before);
});
runTest('単独施設には重ね表示を付けず同種施設の枚数は正確に区別する', () => {
    const html = UiCardBoard.buildPlayerHtml({ ...player, cards: [forest, dormant, createCardByName('麦畑')] }, options);
    assert.strictEqual((html.match(/data-multiple="true"/g) || []).length, 1);
    assert.strictEqual((html.match(/data-multiple="false"/g) || []).length, 1);
    assert.ok(html.includes('class="cardboard-count-value">×1</span>'));
    assert.ok(html.includes('class="cardboard-count-value">×2</span>'));
});
runTest('建設通知は施設枚数・目標進捗・詳細操作を安全に示し未所有を表示しない', () => {
    const name = '<施設"名>';
    const landmarkName = '<目標"名>';
    const fixture = { ...player, cards: [{ name, category: '工業' }, { name, category: '工業' }],
        landmarks: { [landmarkName]: true, '港': false } };
    const before = JSON.stringify(fixture);
    const presentation = { ...options, name,
        enabledLandmarks: new Set([landmarkName, '港']), landmarkNames: [landmarkName, '港'] };
    const facility = UiCardBoard.buildConstructionReceiptHtml(fixture, presentation);
    assert.ok(facility.includes('plaza-important-event plaza-important-build'));
    assert.ok(facility.includes('data-kind="facility" data-action="showCardDetail" data-card-name="&lt;施設&quot;名&gt;"'));
    assert.ok(facility.includes('data-test-art="facility"'));
    assert.ok(facility.includes('class="cardboard-build-receipt-name">&lt;施設&quot;名&gt;</strong>'));
    assert.ok(facility.includes('&lt;街の主&gt;の街に'));
    const duplicate = UiCardBoard.buildConstructionReceiptHtml(fixture, {
        ...presentation, players: [{ name: fixture.name }, fixture], playerIndex: 1,
    });
    assert.ok(duplicate.includes('席2 · &lt;街の主&gt;の街に'));
    assert.ok(facility.includes('建設完了 · 現在の所有 ×2'));
    assert.ok(!facility.includes(name));
    const landmark = UiCardBoard.buildConstructionReceiptHtml(fixture, { ...presentation, name: landmarkName, landmark: true });
    assert.ok(landmark.includes('plaza-important-event plaza-important-landmark'));
    assert.ok(landmark.includes('data-kind="landmark" data-action="showLandmarkDetail" data-landmark-name="&lt;目標&quot;名&gt;"'));
    assert.ok(landmark.includes('data-test-art="landmark"'));
    assert.ok(landmark.includes('ランドマーク完成 · 目標 1/2'));
    assert.ok(landmark.includes('<span class="cardboard-build-receipt-detail">ランドマーク完成</span>'));
    assert.ok(landmark.includes('<span class="cardboard-build-receipt-progress"><span>目標</span><strong>1/2</strong></span>'));
    assert.ok(!landmark.includes(landmarkName));
    assert.strictEqual(UiCardBoard.buildConstructionReceiptHtml(fixture, { ...presentation, name: '森林' }), '');
    assert.strictEqual(UiCardBoard.buildConstructionReceiptHtml(fixture, { ...presentation, name: '港', landmark: true }), '');
    assert.strictEqual(JSON.stringify(fixture), before);
});

runTest('PC景観は注入された少数施設だけを描き密集時と未注入時は生成しない', () => {
    const before = JSON.stringify(player);
    const calls = [];
    const sceneryOptions = { ...options, renderTownScenery: (owned, enabled) => {
        calls.push({ owned, enabled: [...enabled] });
        return '<svg data-test-town="true"></svg>';
    } };
    const sparse = UiCardBoard.buildPlayerHtml(player, sceneryOptions);
    assert.ok(sparse.includes('class="cardboard-town-vignette" aria-hidden="true"'));
    assert.ok(sparse.includes('<svg data-test-town="true"></svg>'));
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].owned, player);
    assert.deepStrictEqual(calls[0].enabled, ['駅', '港']);
    const crowded = [
        { ...player, cards: ['森林', '麦畑', 'パン屋'].map(createCardByName) },
        { ...player, cards: Array.from({ length: 5 }, () => createCardByName('森林')) },
    ];
    for (const fixture of crowded) {
        const original = JSON.stringify(fixture);
        assert.ok(!UiCardBoard.buildPlayerHtml(fixture, sceneryOptions).includes('cardboard-town-vignette'));
        assert.strictEqual(JSON.stringify(fixture), original);
    }
    assert.ok(!UiCardBoard.buildPlayerHtml(player, options).includes('cardboard-town-vignette'));
    assert.strictEqual(calls.length, 1, '密集時・renderer未注入時は景観を生成しない');
    assert.strictEqual(JSON.stringify(player), before);
});

runTest('共通効果の表示文をカードと読み上げへ安全に渡し状態を変えない', () => {
    const before = JSON.stringify(player);
    const html = UiCardBoard.buildPlayerHtml(player, {
        ...options, getEffectText: () => '工場 <2> ごとに3コイン',
    });
    assert.ok(html.includes('class="cardboard-effect" title="工場 &lt;2&gt; ごとに3コイン"'));
    assert.ok(html.includes('所有 2枚。工場 &lt;2&gt; ごとに3コイン。休業'));
    assert.ok(!html.includes('工場 <2>'));
    assert.strictEqual(JSON.stringify(player), before);
});
runTest('施設棚は出目の昇順で並び元のゲームカード配列は変更しない', () => {
    const cards = ['森林', '麦畑', 'パン屋', '牧場'].map(createCardByName);
    const before = cards.map(card => card.name);
    const html = UiCardBoard.buildPlayerHtml({ ...player, cards }, options);
    const displayedNames = [...html.matchAll(/data-card-name="([^"]+)"/g)].map(match => match[1]);
    assert.deepStrictEqual(displayedNames, ['麦畑', '牧場', 'パン屋', '森林']);
    assert.deepStrictEqual(cards.map(card => card.name), before);
});
runTest('出目順の表示でも発動アニメーションは実際の解決順を保つ', () => {
    const cards = ['森林', '麦畑'].map(createCardByName);
    const events = { activations: [
        { facility: true, subject: '森林', owner: 1, from: null, to: 1, amount: 1, count: 1 },
        { facility: true, subject: '麦畑', owner: 1, from: null, to: 1, amount: 1, count: 1 },
    ] };
    const html = UiCardBoard.buildPlayerHtml({ ...player, cards }, { ...options, events });
    const wheatIndex = html.indexOf('data-card-name="麦畑"');
    const forestIndex = html.indexOf('data-card-name="森林"');
    assert.ok(wheatIndex >= 0 && forestIndex > wheatIndex, 'カードは出目の昇順で並ぶ');
    assert.ok(html.indexOf('style="--cardboard-activation-delay:80ms;', wheatIndex) > wheatIndex);
    assert.ok(html.indexOf('style="--cardboard-activation-delay:0ms;', forestIndex) > forestIndex);
});
runTest('全色・複数出目と全休業でも施設詳細を使える', () => {
    const cards = ['麦畑', 'パン屋', 'カフェ', 'スタジアム', 'マグロ漁船'].map(createCardByName);
    const html = UiCardBoard.buildPlayerHtml({ ...player, cards, dormantCards: cards }, options);
    for (const color of ['blue', 'green', 'red', 'purple']) assert.ok(html.includes(`cardboard-card-${color}`));
    assert.ok(html.includes('cardboard-card-dormant'));
    assert.ok(html.includes('12・13・14'));
    assert.ok(!html.includes(' disabled'));
});
runTest('確認できた施設発動だけを一致した所有者へ示し0を推測しない', () => {
    const events = { activations: [
        { facility: true, subject: '森林', from: null, to: 1, amount: 3, count: 2 },
        { facility: true, subject: '森林', from: 1, to: 2, amount: 1, count: 1 },
        { facility: true, subject: '森林', from: null, to: 3, amount: 50, count: 1 },
        { facility: false, subject: '森林', from: null, to: 1, amount: 99, count: 1 },
        { facility: true, subject: '森林の別施設', from: null, to: 1, amount: 99, count: 1 },
    ] };
    const before = JSON.stringify(events);
    const html = UiCardBoard.buildPlayerHtml(player, { ...options, events });
    assert.ok(html.includes('data-cardboard-activation-net="3"'));
    assert.ok(html.includes('data-cardboard-activation-count="2"'));
    assert.ok(html.includes('今回、施設連鎖の1番目、確認できた純収支 +3コイン、発動 2回'));
    assert.ok(html.includes('data-short-label="+3コイン · 1番目 · 2回"'));
    assert.ok(html.includes('data-short-label="休1 稼1"'));
    assert.ok(!UiCardBoard.buildPlayerHtml(player, options).includes('cardboard-activation'));
    const zero = UiCardBoard.buildPlayerHtml(player, { ...options, events: { activations: [
        { facility: true, subject: '森林', from: 1, to: null, amount: 0, count: 1 },
    ], incomplete: true } });
    assert.ok(zero.includes('確認済み：0コイン'));
    assert.ok(zero.includes('data-short-label="0コイン · 1番目 · 1回"'));
    const payment = UiCardBoard.buildPlayerHtml(player, { ...options, events: { activations: [
        { facility: true, subject: '麦畑', from: null, to: 2, amount: 1 },
        { facility: true, subject: '森林', owner: 1, from: 1, to: 2, amount: 2, activation: 'shared' },
        { facility: true, subject: '森林', owner: 1, from: 1, to: 3, amount: 1, activation: 'shared' },
    ] } });
    assert.ok(payment.includes('data-short-label="-3コイン · 2番目 · 1回"'));
    assert.ok(zero.includes('確認できた分のみ'));
    assert.strictEqual(JSON.stringify(events), before);
});
runTest('カード連鎖の強調順は最初の該当ログ位置に対応する', () => {
    const events = { activations: [
        { facility: true, subject: 'パン屋', from: null, to: 1, amount: 1, count: 1 },
        { facility: true, subject: '森林', from: null, to: 1, amount: 1, count: 1 },
        { facility: true, subject: '森林', from: null, to: 1, amount: 2, count: 1 },
    ] };
    const html = UiCardBoard.buildPlayerHtml(player, { ...options, events });
    assert.ok(html.includes('cardboard-card-activated cardboard-activation-step-1'));
    assert.ok(html.includes('data-cardboard-activation-order="2"'));
});
runTest('席・名前の同一性と選択/現在/自分を分離し10席に制限する', () => {
    const players = Array.from({ length: 12 }, () => ({ ...player }));
    const html = UiCardBoard.buildRosterHtml(players, { ...options, selectedIndex: 2 });
    assert.ok(html.includes('aria-label="表示するプレイヤー。席が隠れている場合は横にスクロールして選べます。キーボードでは左右矢印、Home、Endで席を移動できます。選ぶと所有施設カードを大きく表示"'));
    assert.strictEqual((html.match(/class="cardboard-roster-seat(?:\s|")/g) || []).length, 10);
    assert.strictEqual((html.match(/aria-pressed="true"/g) || []).length, 1);
    assert.strictEqual((html.match(/aria-current="true"/g) || []).length, 1);
    assert.strictEqual((html.match(/class="cardboard-roster-badge cardboard-roster-turn-badge">手番<\/span>/g) || []).length, 1);
    assert.strictEqual((html.match(/class="cardboard-roster-badge cardboard-roster-self-badge">あなた<\/span>/g) || []).length, 1);
    assert.ok(html.includes('席10・&lt;街の主&gt;'));
    assert.ok(!html.includes('席11'));
    assert.strictEqual((html.match(/class="cardboard-color-count cardboard-color-count-blue"/g) || []).length, 10);
    assert.strictEqual((html.match(/class="cardboard-roster-facilities"/g) || []).length, 10);
    assert.ok(html.includes(`<span class="cardboard-roster-facilities"><span>施設</span><b>${player.cards.length}</b>枚</span>`));
    assert.ok(html.includes(`施設 ${player.cards.length}枚、目標`));
    assert.ok(html.includes('cardboard-color-count-blue">青 2</span>'));
    assert.ok(html.includes('cardboard-color-count-green">緑 0</span>'));
    assert.ok(html.includes('cardboard-color-count-red">赤 0</span>'));
    assert.ok(html.includes('cardboard-color-count-purple">紫 0</span>'));
});
runTest('ロスターが人/CPUアイコンを共有しスクリーンリーダーへ種別を伝える', () => {
    const html = UiCardBoard.buildRosterHtml([
        { ...player, name: '自分の街' }, { ...player, name: 'CPUの街' },
    ], { ...options, playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'strong' }],
        renderPlayerKindIcon: setting => `<svg data-kind="${setting.type}"></svg>`,
        playerKindAccessibleLabel: setting => setting.type === 'cpu' ? 'CPU（強）' : '人間',
    });
    assert.ok(html.includes('<span class="cardboard-roster-kind" aria-hidden="true"><svg data-kind="human"></svg></span>'));
    assert.ok(html.includes('<span class="cardboard-roster-kind" aria-hidden="true"><svg data-kind="cpu"></svg></span>'));
    assert.ok(html.includes('自分の街、現在の手番、人間、9コイン'));
    assert.ok(html.includes('CPUの街、あなた、CPU（強）、9コイン'));
});
runTest('選択した街の見出しにも所有者の人/CPU種別を示す', () => {
    const html = UiCardBoard.buildPlayerHtml(player, { ...options, index: 1,
        playerSettings: [null, { type: 'cpu', difficulty: 'expert' }],
        renderPlayerKindIcon: () => '<svg data-owner-kind="cpu"></svg>',
        playerKindAccessibleLabel: () => 'CPU（最強）',
    });
    assert.ok(html.includes('<h2 class="cardboard-player-heading"'));
    assert.ok(html.includes('<span class="cardboard-player-kind" aria-hidden="true"><svg data-owner-kind="cpu"></svg></span>'));
    assert.ok(html.includes('<span class="visually-hidden">CPU（最強）。</span>'));
});
runTest('共通カード卓は2〜10人の全席を順番どおり描画する', () => {
    for (let count = 2; count <= 10; count++) {
        const indices = UiCardBoard.selectTableIndices(count);
        assert.deepStrictEqual(indices, Array.from({ length: count }, (_, index) => index));
        assert.strictEqual(new Set(indices).size, count);
    }
});
runTest('不正な人数を拒否し人数上限を超えても10席へ制限する', () => {
    for (const count of [undefined, null, NaN, Infinity, -Infinity, '4', {}, [], -1, 0, 2.5]) {
        assert.deepStrictEqual(UiCardBoard.selectTableIndices(count), []);
    }
    assert.deepStrictEqual(UiCardBoard.selectTableIndices(11), Array.from({ length: 10 }, (_, index) => index));
    assert.deepStrictEqual(UiCardBoard.selectTableIndices(Number.MAX_SAFE_INTEGER), Array.from({ length: 10 }, (_, index) => index));
});
runTest('全席の選択は入力ゲーム状態と過去に返した配列を変更しない', () => {
    const game = Object.freeze({ players: Object.freeze(Array.from({ length: 6 }, (_, index) => Object.freeze({ name: `席${index + 1}` }))) });
    const before = JSON.stringify(game);
    const indices = UiCardBoard.selectTableIndices(game.players.length);
    indices.pop();
    assert.deepStrictEqual(UiCardBoard.selectTableIndices(game.players.length), [0, 1, 2, 3, 4, 5]);
    assert.strictEqual(JSON.stringify(game), before);
});
runTest('2〜4人戦でも発動・建設した街へ詳細表示を自動フォーカスする', () => {
    for (const count of [2, 4]) {
        assert.strictEqual(UiCardBoard.eventFocusSeatIndex(count, [], [
            { facility: true, owner: count - 1, from: 0, to: 1 },
        ]), count - 1);
        assert.strictEqual(UiCardBoard.eventFocusSeatIndex(count, [{ playerIndex: 1 }], []), 1);
        assert.strictEqual(UiCardBoard.eventFocusSeatIndex(count, [], []), null);
    }
    assert.strictEqual(UiCardBoard.eventFocusSeatIndex(0, [], [{ facility: true, owner: 0 }]), null);
});
runTest('空状態と任意アダプタ不在でも安全なHTMLを返す', () => {
    const html = UiCardBoard.buildPlayerHtml({ name: '"<script>', coins: 0, cards: [], landmarks: {} });
    assert.ok(html.includes('所有施設なし'));
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('対象ランドマークなし'));
});
runTest('contentOnlyは外枠だけを除外し同一の中身を返す', () => {
    const wrapped = UiCardBoard.buildPlayerHtml(player, options);
    const content = UiCardBoard.buildPlayerHtml(player, { ...options, contentOnly: true });
    assert.ok(content.startsWith('<header class="cardboard-header">'));
    assert.ok(!content.includes('<section'));
    assert.strictEqual(wrapped.slice(wrapped.indexOf('>') + 1, -'</section>'.length), content);
});
runTest('同じ赤施設を双方が持っていても支払側施設を誤発動させない', () => {
    const cafe = createCardByName('カフェ');
    const players = [0, 1].map(index => ({ name: `街${index + 1}`, cards: [cafe], coins: 3, landmarks: {} }));
    const events = { activations: [{ facility: true, subject: 'カフェ', from: 0, to: 1, amount: 1, count: 1 }] };
    assert.ok(!UiCardBoard.buildPlayerHtml(players[0], { ...options, index: 0, events }).includes('cardboard-card-activated'));
    const receiver = UiCardBoard.buildPlayerHtml(players[1], { ...options, index: 1, events });
    assert.ok(receiver.includes('cardboard-card-activated'));
    assert.ok(receiver.includes('確認済み：+1コイン'));
    const bankPayment = { activations: [{ facility: true, subject: 'カフェ', from: 0, to: null, amount: 2, count: 1 }] };
    assert.ok(UiCardBoard.buildPlayerHtml(players[0], { ...options, index: 0, events: bankPayment }).includes('確認済み：-2コイン'));
    const majorIncome = { activations: [{ facility: true, subject: 'カフェ', from: null, to: 0, amount: 5, count: 1 }] };
    const majorIncomeHtml = UiCardBoard.buildPlayerHtml(players[0], { ...options, index: 0, events: majorIncome });
    assert.ok(majorIncomeHtml.includes('cardboard-card-major-income'));
    assert.ok(!UiCardBoard.buildPlayerHtml(players[0], { ...options, index: 0, events: bankPayment }).includes('cardboard-card-major-income'));
});

runTest('発動カード帯は絵と所有者と収支を最大2施設へ集約し状態を変えない', () => {
    const stadium = createCardByName('スタジアム');
    const forest = createCardByName('森林');
    const apple = createCardByName('リンゴ園');
    const players = [{name:'街1',cards:[stadium]}, {name:'<街2>',cards:[forest]}, {name:'街3',cards:[apple]}];
    const events = {activations:[
        {facility:true,owner:0,subject:'スタジアム',activation:'stadium:1',from:1,to:0,amount:2,count:1},
        {facility:true,owner:0,subject:'スタジアム',activation:'stadium:1',from:2,to:0,amount:3,count:1},
        {facility:true,subject:'森林',from:null,to:1,amount:6,count:6},
        {facility:true,owner:2,subject:'リンゴ園',from:null,to:2,amount:3,count:1},
    ]};
    const before = JSON.stringify({events,players});
    const html = UiCardBoard.buildActivationPreviewHtml(events,players,{cards:[stadium,forest,apple]});
    assert.strictEqual((html.match(/role="group"/g)||[]).length,2);
    assert.ok(html.includes('スタジアム。施設収支+5コイン、発動1回'));
    assert.ok(html.includes('森林。施設収支+6コイン、発動6回'));
    assert.ok(html.includes('&lt;街2&gt;'));
    assert.ok(html.includes('街1 +5コイン'));
    assert.ok(html.includes('&lt;街2&gt; +6コイン'));
    assert.ok(html.includes('席2から席1、席3から席1'));
    assert.ok(!html.includes('リンゴ園'));
    const chain = UiCardBoard.buildActivationPreviewHtml(events, players, {cards:[stadium,forest,apple],limit:8});
    assert.strictEqual((chain.match(/role="group"/g)||[]).length,3);
    assert.ok(chain.includes('--cardboard-preview-delay:1400ms'));
    assert.ok(chain.includes('リンゴ園'));
    const forestCard = UiCardBoard.buildPlayerHtml(players[1], {index:1,events});
    assert.ok(forestCard.includes('--cardboard-chain-delay:700ms'));
    assert.ok(forestCard.includes('--cardboard-chain-animation:cardboard-card-activate'));
    assert.strictEqual(JSON.stringify({events,players}),before);
    const outgoing = UiCardBoard.buildActivationPreviewHtml({activations:[{facility:true,owner:1,subject:'森林',from:1,to:null,amount:3}]},players);
    assert.ok(outgoing.includes('&lt;街2&gt; -3コイン'));
    const unknown = UiCardBoard.buildActivationPreviewHtml({activations:[{facility:true,owner:1,subject:'森林',from:99,to:1,amount:3}]},players);
    assert.ok(!unknown.includes('銀行→'));
    const empty = UiCardBoard.buildActivationPreviewHtml({activations:[{facility:true,owner:0,subject:'スタジアム',from:1,to:0,amount:0}]},players);
    assert.ok(empty.includes('0コイン · 移動なし'));
    assert.ok(!empty.includes('席2→席1'));
    const exchanged = UiCardBoard.buildActivationPreviewHtml({activations:[{facility:true,owner:0,subject:'スタジアム',from:1,to:0,amount:2},{facility:true,owner:0,subject:'スタジアム',from:0,to:1,amount:2}]},players);
    assert.ok(exchanged.includes('街1 0コイン'));
    assert.ok(!exchanged.includes('移動なし'));
    assert.strictEqual(UiCardBoard.buildActivationPreviewHtml({activations:[{facility:true,owner:99,subject:'森林',from:null,to:1,amount:3}]},players), '');
});

runTest('勝利コレクションは実所有を全種類集約し過去の発動を再演しない', () => {
    const before = JSON.stringify(player);
    const html = UiCardBoard.buildPlayerHtml(player, { ...options, winnerCollection: true,
        events: { activations: [{ facility: true, owner: 1, to: 1, from: null, subject: '森林', amount: 9, count: 2 }] },
        renderTownScenery: () => '<i>景観</i>' });
    assert.ok(html.includes('勝利を支えたカード'));
    assert.ok(html.includes('2種類') === false);
    assert.ok(html.includes('1種類 · 2枚'));
    assert.ok(html.includes('class="cardboard-count-label">所有 </span><span class="cardboard-count-value">×2</span>'));
    assert.ok(html.includes('完成ランドマーク <span>1/2</span>'));
    assert.ok(!html.includes('cardboard-card-activated'));
    assert.ok(!html.includes('景観'));
    assert.ok(!html.includes('あなたの施設'));
    assert.strictEqual(JSON.stringify(player), before);
});

runTest('短い経済効果は完全な説明と分離しescapeして描画する', () => {
    const before = JSON.stringify(player);
    const html = UiCardBoard.buildPlayerHtml(player, {
        ...options, getEffectText: (_card, compact) => compact === true ? '牧場×<3>' : '牧場1軒につき+3コイン',
    });
    assert.ok(html.includes('data-effect-short="牧場×&lt;3&gt;"'));
    assert.ok(html.includes('title="牧場1軒につき+3コイン"'));
    assert.ok(html.includes('所有 2枚。牧場1軒につき+3コイン。休業'));
    assert.strictEqual(JSON.stringify(player), before);
});

runTest('通常施設の建設イベントは所有者・アート・名前・実定義の建設費を安全に示す', () => {
    const fixture = { name: '<主>', coins: 8, cards: [{ name: '<施設>', category: '工業', cost: 3 }] };
    const before = JSON.stringify(fixture);
    const html = UiCardBoard.buildFacilityConstructionNoticeHtml(fixture, { ...options, name: '<施設>' });
    assert.ok(html.includes('data-test-art="facility"'));
    assert.ok(html.includes('&lt;主&gt;が建設 · 残り8コイン'));
    assert.ok(html.includes('&lt;施設&gt;'));
    assert.ok(html.includes('建設費 3コイン'));
    assert.strictEqual(UiCardBoard.buildFacilityConstructionNoticeHtml(fixture, { name: '未所有' }), '');
    assert.strictEqual(JSON.stringify(fixture), before);
});

runTest('勝利ランドマーク名は語を保ち全文とescapeを維持する', () => {
    const mall = 'ショッピングモール';
    const winner = { ...player, landmarks: { [mall]: true } };
    const settings = { ...options, winnerCollection: true, landmarkNames: [mall], enabledLandmarks: new Set([mall]) };
    const before = JSON.stringify(winner);
    const html = UiCardBoard.buildPlayerHtml(winner, settings);
    assert.ok(html.includes('class="cardboard-name-word">ショッピング</span><wbr><span class="cardboard-name-word">モール</span>'));
    assert.ok(html.includes('data-landmark-name="ショッピングモール"'));
    assert.ok(html.includes('aria-label="ショッピングモール、建設済。詳細を表示"'));
    assert.strictEqual(JSON.stringify(winner), before);
    const unsafeName = '<script>モール';
    const escaped = UiCardBoard.buildPlayerHtml({ ...winner, landmarks: { [unsafeName]: true } },
        { ...settings, landmarkNames: [unsafeName], enabledLandmarks: new Set([unsafeName]) });
    assert.ok(!escaped.includes('<script>'));
    assert.ok(escaped.includes('&lt;'));
    const fallback = { module: { exports: {} }, Intl: {} };
    require('vm').runInNewContext(require('fs').readFileSync(require('path').join(__dirname, '../js/uiCardBoard.js'), 'utf8'), fallback);
    const fallbackHtml = fallback.module.exports.buildPlayerHtml(winner, settings);
    assert.ok(fallbackHtml.includes('class="cardboard-name-word">ショッピングモール</span>'));
    assert.ok(fallbackHtml.includes('aria-label="ショッピングモール、建設済。詳細を表示"'));
});

runTest('共通の名前の末尾番号を省略せず元の名前とエスケープを保つ', () => {
    const named = { ...player, name: '<CPU>・10' };
    const before = JSON.stringify(named);
    const html = UiCardBoard.buildRosterHtml([named], { ...options, selfIndex: 0 });
    assert.ok(html.includes('cardboard-roster-name-with-id'));
    assert.ok(html.includes('class="cardboard-roster-name-main">&lt;CPU&gt;</span><span class="cardboard-roster-name-id">・10</span>'));
    assert.ok(html.includes('title="席1・&lt;CPU&gt;・10"'));
    assert.ok(html.includes('aria-label="席1・&lt;CPU&gt;・10'));
    assert.strictEqual(JSON.stringify(named), before);
    assert.ok(!UiCardBoard.buildRosterHtml([player], options).includes('cardboard-roster-name-with-id'));
});

runTest('卓の出目数と所有枚数を別領域で表現し元の情報を保つ', () => {
    const cards = ['森林', '引越し屋', '会員制BAR'].map(createCardByName);
    const subject = { ...player, cards, dormantCards: [] };
    const before = JSON.stringify(subject);
    const html = UiCardBoard.buildPlayerHtml(subject, options);
    for (const count of [1, 2, 3]) assert.ok(html.includes(`data-dice-count="${count}"`));
    assert.ok(html.includes('12・13・14'));
    assert.strictEqual((html.match(/class="cardboard-count-value">×1<\/span>/g) || []).length, 3);
    assert.ok(html.includes('所有 1枚'));
    assert.strictEqual(JSON.stringify(subject), before);
});

runTest('俯瞰の基本効果は共有説明だけを短縮し条件や特殊効果を架空の確定額にしない', () => {
    const runtime = loadGameRuntime();
    const detail = require('../js/uiCardDetail');
    const getEffectText = (card, compact) => detail.cardEffectText(card, runtime.CARD_EFFECT_DESCRIPTIONS, compact);
    for (const [name, expected] of [
        ['麦畑', '基本 +1'], ['チーズ工場', '基本 牧場×+3'],
        ['家具工場', '基本 森林・鉱山×+3'], ['コーン畑', '基本 目標0〜1軒：+1'],
        ['会員制BAR', '基本 相手目標3軒〜：全額'], ['貸金業', '効果は詳細へ'],
        ['公園', '基本 全員のコインを等分'], ['ワイナリー', '基本 ブドウ園×6・自身休業'],
    ]) {
        const card = runtime.createCardByName(name);
        assert.ok(card, name);
        const town = { ...player, cards: [card], dormantCards: [] };
        const before = JSON.stringify(town);
        const html = UiCardBoard.buildPlayerHtml(town, { ...options, getEffectText });
        assert.ok(html.includes(`data-effect-overview="${expected}"`), `${name}: ${html}`);
        assert.ok(html.includes(`data-effect-short="${getEffectText(card, true)}"`));
        assert.ok(html.includes(`title="${getEffectText(card)}"`));
        assert.strictEqual(JSON.stringify(town), before);
    }
    const escaped = UiCardBoard.buildPlayerHtml({ ...player, dormantCards: [] }, {
        ...options, getEffectText: (_card, compact) => compact ? '+<1>' : '銀行から<1>コイン',
    });
    assert.ok(escaped.includes('data-effect-overview="基本 +&lt;1&gt;"'));
});

runTest('自分の見出し内に最安の未建設目標と不足額を安全に表示する', () => {
    const names = ['駅', '<港>', '空港'];
    const settings = { ...options, landmarkNames: names, enabledLandmarks: new Set(names),
        landmarkCost: name => name === '<港>' ? 12 : 30 };
    const html = UiCardBoard.buildPlayerHtml({ ...player, landmarks: { '駅': true, '<港>': false, '空港': false } }, settings);
    assert.match(html, /<header[^>]*>.*次のランドマーク：&lt;港&gt;（12コイン・あと3コイン）.*&lt;港&gt; · あと3.*<\/header>/);
    assert.ok(!html.includes('<港>'));
    assert.ok(!UiCardBoard.buildPlayerHtml(player, { ...settings, selfIndex: 0 }).includes('cardboard-next-landmark'));
});

runTest('投骰前・建設済みの目標には価格を表示し、今建てられる時だけ建設可と示す', () => {
    const settings = { ...options, landmarkCost: () => 2 };
    const before = UiCardBoard.buildPlayerHtml(player, settings);
    assert.ok(before.includes('次のランドマーク：港（2コイン）'));
    assert.ok(before.includes('港 · 2コイン'));
    assert.ok(!before.includes('建設可'));
    const buy = UiCardBoard.buildPlayerHtml(player, { ...settings, canBuildLandmark: true });
    assert.ok(buy.includes('港 · 建設可'));
    const short = UiCardBoard.buildPlayerHtml({ ...player, coins: 1 }, { ...settings, canBuildLandmark: true });
    assert.ok(short.includes('港 · あと1'));
    assert.ok(!short.includes('建設可'));
});

runTest('席のランドマーク進捗と入金時の表情はプレイヤーごとに分離する', () => {
    const { renderPlayerKindIcon } = require('../js/uiPlayerDisplay');
    const html = UiCardBoard.buildRosterHtml([player, { ...player, landmarks: {} }], {
        ...options, playerSettings: [{ type: 'human' }, { type: 'cpu' }], renderPlayerKindIcon,
        events: { activations: [{ owner: 0, to: 1, from: 0, amount: 2 }] },
    });
    assert.match(html, /data-citizen-seat="0" data-expression="turn"/);
    assert.match(html, /data-citizen-seat="1" data-expression="celebrate"/);
    assert.strictEqual((html.match(/勝利まであと1棟/g) || []).length, 1);
    assert.ok(html.includes('seat-near-win"><i class="built"></i><i></i>'));
});

runTest('背景は初期街・重複購入・建設・Undoと有効ランドマークに追従する', () => {
    const town = { cards: [forest, forest], landmarks: { '駅': false, '港': true } };
    const enabled = new Set(['駅']);
    assert.strictEqual(UiCardBoard.townStage(town, enabled), 'village');
    town.cards.push(forest);
    assert.strictEqual(UiCardBoard.townStage(town, enabled), 'street');
    town.landmarks['駅'] = true;
    assert.strictEqual(UiCardBoard.townStage(town, enabled), 'district');
    town.cards.push(...Array(6).fill(forest));
    assert.strictEqual(UiCardBoard.townStage(town, enabled), 'city');
    town.cards.length = 3;
    town.landmarks['駅'] = false;
    assert.strictEqual(UiCardBoard.townStage(town, enabled), 'street');
});

runTest('同名の森林は0コインでも発動表示の所有席を区別する', () => {
    const players = [{ name: '街' }, { name: '街' }];
    const activations = players.map((_, owner) => ({
        facility: true, owner, subject: '森林', from: null, to: owner, amount: owner,
    }));
    const html = UiCardBoard.buildActivationPreviewHtml({ activations }, players, { cards: [forest] });
    assert.ok(html.includes('席1 · 街 0コイン · 移動なし'));
    assert.ok(html.includes('席2 · 街 +1コイン'));
});

runTest('建設の進捗は現在の同名施設と建設者の有効な目標だけで数える', () => {
    const wheat = { name: '麦畑', cost: 1, category: '農業' };
    const town = { name: '東', cards: [wheat, { ...wheat }], dormantCards: [wheat],
        landmarks: { 駅: true, 港: true, 空港: false } };
    const facility = { ...options, name: '麦畑' };
    assert.ok(UiCardBoard.buildFacilityConstructionNoticeHtml(town, facility).includes('街に2枚目'));
    assert.strictEqual(UiCardBoard.constructionProgress(town, { name: '森林' }).label, '');
    const station = { ...options, name: '駅', landmark: true, landmarkNames: ['駅', '港', '空港'],
        enabledLandmarks: new Set(['駅', '空港']) };
    const html = UiCardBoard.buildConstructionReceiptHtml(town, station);
    assert.ok(html.includes('目標 1/2 · あと1棟'));
    assert.ok(html.includes('東 · あと1棟'));
    assert.strictEqual(UiCardBoard.constructionProgress(town, { ...station, name: '港' }).label, '');
    const noTargets = UiCardBoard.buildConstructionReceiptHtml(town, { ...station, enabledLandmarks: [] });
    assert.ok(noTargets.includes('ランドマーク完成'));
    assert.ok(!/0\/0|全棟完成|あと0棟/.test(noTargets));
    assert.strictEqual(UiCardBoard.constructionProgress(town, { ...station, enabledLandmarks: ['駅'] }).label, '全棟完成');
});

runTest('卓の見出しは同名の席を分け、有効な目標と今回の施設ごとの純収支を示す', () => {
    const players = [
        { ...player, name: '春', landmarks: { '駅': false, '港': false } },
        { ...player, name: '春' },
        { ...player, name: '<夏>', landmarks: {} },
    ];
    const events = { activations: [
        { facility: true, subject: '森林', owner: 1, from: 0, to: 1, amount: 2, activation: 'a' },
        { facility: true, subject: '森林', owner: 1, from: 2, to: 1, amount: 1, activation: 'a' },
        { facility: true, subject: '森林', owner: 2, from: 2, to: null, amount: 1 },
        { facility: true, subject: '森林', owner: 99, from: null, to: 1, amount: 100 },
        { facility: false, subject: '森林', owner: 1, from: 2, to: 1, amount: 100 },
    ] };
    const before = JSON.stringify({ players, events });
    const html = UiCardBoard.buildOverviewFactsHtml(events, players, options);
    assert.ok(html.includes('手番 席1'));
    assert.ok(html.includes('リーチ 席2'));
    assert.ok(html.includes('席2の森林 +3'));
    assert.ok(html.includes('&lt;夏&gt;の森林 -1'));
    assert.strictEqual((html.match(/の森林/g) || []).length, 2);
    assert.strictEqual(JSON.stringify({ players, events }), before);
    players[1].landmarks = { '駅': true, '港': true };
    const reset = UiCardBoard.buildOverviewFactsHtml({}, players, { ...options, currentIndex: 2 });
    assert.ok(reset.includes('手番 &lt;夏&gt;'));
    assert.ok(!reset.includes('リーチ') && !reset.includes('発動'));
    players[0].landmarks['駅'] = true;
    players[2].landmarks['港'] = true;
    assert.ok(UiCardBoard.buildOverviewFactsHtml({}, players, options).includes('リーチ 席1・3'));
});

runTest('街の並びは有効な目標から毎回組み立て、復元・取り消しでも同じ場所に建物を置く', () => {
    const home = landmarks => UiCardBoard.homeTown({ ...player, landmarks }, options);
    assert.strictEqual(home({ '役所': true }), null);
    const port = home({ '港': true });
    assert.ok(port.label.includes('港') && !port.label.includes('駅'));
    assert.ok(port.html.indexOf('town-lot-park') < port.html.indexOf('data-building="港"'));
    const two = home({ '港': true, '駅': true });
    assert.ok(two.html.indexOf('data-building="駅"') < two.html.indexOf('data-building="港"'));
    assert.ok(!two.html.includes('town-lot-park'));
    assert.deepStrictEqual(home({ '駅': false, '港': true }), port);
    assert.deepStrictEqual(home({ '駅': true, '港': true }), two);
    assert.strictEqual(UiCardBoard.homeTown(player, { ...options, enabledLandmarks: new Set(['港']) }), null);
});
