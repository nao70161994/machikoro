'use strict';

const { assertOrder } = require('./helpers/assert-order');
const assert = require('assert');
const UiWinner = require('../js/uiWinner');
const { runTest } = require('./helpers/test-utils');

runTest('夕暮れのPC勝利画面は育てた街を専用の広いイラスト列で見せる', () => {
    const fs = require('fs');
    const path = require('path');
    const styles = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8')
        .replaceAll('html:is([data-design="sunset"], [data-design="plaza"])', 'html[data-design="sunset"]');
    assert.ok(styles.includes('@media (min-width: 768px) {\n    html[data-design="sunset"] .winner-screen .sunset-town'));
    assert.ok(styles.includes('grid-template-columns: repeat(auto-fit, 160px);'));
    assert.ok(styles.includes('html[data-design="sunset"] .winner-screen .town-building .sunset-facility-art {\n        height: 80px;'));
    assert.ok(styles.includes('max-width: 760px;'));
});

runTest('winner reviewは正確な最終盤面と観測範囲を明示したlogを分ける', () => {
    const logTypes = { GAIN: 'gain', LOSE: 'lose', BUILD: 'build', SPECIAL: 'special', DICE: 'dice' };
    const html = UiWinner.buildGameReview([
        { type: 'gain', message: '+1' }, { type: 'gain', message: '+2' },
        { type: 'build', message: 'build' }, { type: 'special', message: 'special' },
    ], logTypes, [
        { coins: 12, cards: [{}, {}], landmarks: { station: true, mall: false } },
        { coins: 3, cards: [{}], landmarks: { station: true } },
    ], value => String(value));
    assert(html.includes('対戦の振り返り'));
    assert(html.includes('<span>最終所持施設</span><strong>3</strong>'));
    assert(html.includes('<span>建設済みランドマーク</span><strong>2</strong>'));
    assert(html.includes('class="winner-review-grid winner-final-grid"'));
    assert(html.includes('<span>収入ログ</span><strong>2</strong>'));
    assert(html.includes('この端末で観測した直近ログ'));
    assert(html.includes('最大300件。古い対局から再開すると以前の記録は含まれません。'));
    assert(html.includes('<span>最終コイン差</span><strong>9</strong>'));
});

runTest('winner reviewは保存済みの完全な構造化集計を直近logより優先する', () => {
    const logTypes = { GAIN: 'gain', LOSE: 'lose', BUILD: 'build', SPECIAL: 'special', DICE: 'dice' };
    const html = UiWinner.buildGameReview(
        [{ type: 'gain', message: '+1' }],
        logTypes,
        [{ coins: 12, cards: [], landmarks: {} }, { coins: 3, cards: [], landmarks: {} }],
        value => String(value),
        { complete: true, counts: { gain: 21, lose: 8, build: 14, special: 5, dice: 33 } }
    );
    assert(html.includes('対戦全体のイベント'));
    assert(html.includes('対戦開始からの収支・建設ログの集計です。'));
    assert(html.includes('<span>収入ログ</span><strong>21</strong>'));
    assert.strictEqual(html.includes('最大300件'), false);
});

runTest('winner reviewは収支欠落legacyを全対戦総額として表示しない', () => {
    const logTypes = { GAIN: 'gain', LOSE: 'lose', BUILD: 'build', SPECIAL: 'special', DICE: 'dice' };
    const html = UiWinner.buildGameReview([], logTypes, [], value => String(value), {
        complete: true,
        totalsComplete: false,
        counts: { gain: 21, lose: 8, build: 14, special: 5, dice: 33 },
        totals: { gain: 0, lose: 0 },
    });

    assert(html.includes('対戦全体のイベント'));
    assert(html.includes('<span>収入ログ</span><strong>21</strong>'));
    assert.strictEqual(html.includes('収入総額'), false);
    assert.strictEqual(html.includes('支払い総額'), false);
});

runTest('winner reviewは完全な収支だけを全対戦総額として表示する', () => {
    const logTypes = { GAIN: 'gain', LOSE: 'lose', BUILD: 'build', SPECIAL: 'special', DICE: 'dice' };
    const html = UiWinner.buildGameReview([], logTypes, [], value => String(value), {
        complete: true,
        totalsComplete: true,
        counts: {},
        totals: { gain: 42, lose: 11 },
    });

    assert(html.includes('<span>収入総額</span><strong>42</strong>'));
    assert(html.includes('<span>支払い総額</span><strong>11</strong>'));
});
function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

runTest('ui winnerはscore順・winner強調・escape契約を維持する', () => {
    const winner = { name: '<Alice>', coins: 12 };
    const leader = { name: 'Bob & Co', coins: 20 };
    const players = [winner, leader];
    const html = UiWinner.buildWinnerStatsRows(players, winner, escapeHtml);
    assert.strictEqual(html,
        '<div class="winner-stats-row " role="listitem" aria-label="プレイヤー、Bob &amp; Co、20コイン"><span>Bob &amp; Co</span><span>🪙 20</span></div>' +
        '<div class="winner-stats-row highlight" role="listitem" aria-label="勝者、&lt;Alice&gt;、12コイン"><span>🏆 &lt;Alice&gt;</span><span>🪙 12</span></div>'
    );
    assert.deepStrictEqual(players, [winner, leader]);
});

runTest('ui winnerは勝敗と最終コインを分けた共有テキストとコピー導線を生成する', () => {
    const players = [
        { name: 'Alice', coins: 18 },
        { name: 'Bob', coins: 24 },
    ];
    assert.strictEqual(UiWinner.buildShareText({
        winner: players[1],
        players,
        turnCount: 11,
    }), '🏙️ ダイスシティ 対戦結果\n🏆 Bobの勝利\n11ターン\n最終コイン（多い順）\n🏆 Bob 24コイン\nAlice 18コイン');
    const html = UiWinner.buildWinnerScreenHtml({
        winner: players[1], players, turnCount: 11, escapeHtml,
        logEntries: [], logTypes: {},
    });
    assert.ok(html.includes('data-ui-action="shareGameResult"'));
    assert.ok(html.includes('data-ui-action="shareGameResultImage"'));
    assert.ok(html.includes('結果を共有'));
    assert.strictEqual(UiWinner.buildShareText({ players }), '');
});

runTest('ui winnerは公式10種類市場の正確な終了サマリーを表示する', () => {
    const players = [{ name: 'Alice', coins: 20 }, { name: 'Bob', coins: 12 }];
    const html = UiWinner.buildWinnerScreenHtml({
        winner: players[0], players, turnCount: 9, escapeHtml,
        logEntries: [], logTypes: {},
        marketSupply: {
            mode: 'ten-type', deck: ['パン屋', 'カフェ'], refillSequence: 4,
            revealedCardCount: 16, totalsComplete: true,
        },
    });
    assert.ok(html.includes('市場の振り返り'));
    assert.ok(html.includes('補充回数'));
    assert.ok(html.includes('<strong>4</strong>'));
    assert.ok(html.includes('公開したカード'));
    assert.ok(html.includes('<strong>16</strong>'));
    assert.ok(html.includes('最終山札'));
    assert.ok(html.includes('<strong>2</strong>'));
    assert.ok(html.includes('class="winner-market-heading-icon"'));
    assert.ok(html.includes('icons/interface-ui.svg#market'));
    assert.ok(html.includes('class="winner-market-heading-emoji"'));
    assert.strictEqual(UiWinner.buildMarketReview({ mode: 'standard' }, escapeHtml), '');
});

runTest('ui winnerは結果画像用modelを順位順に固定してCanvasへ描画する', () => {
    const players = [{ name: 'Alice', coins: 12 }, { name: 'Bob', coins: 20 }];
    const model = UiWinner.buildResultCardModel({ winner: players[1], players, turnCount: 9 });
    assert.strictEqual(model.winnerName, 'Bob');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(model.standings)), [
        { isWinner: true, name: 'Bob', coins: 20 },
        { isWinner: false, name: 'Alice', coins: 12 },
    ]);
    const calls = [];
    const context = {
        fillRect: (...args) => calls.push(['fillRect', ...args]),
        fillText: (...args) => calls.push(['fillText', ...args]),
        createLinearGradient() { return { addColorStop() {} }; },
        beginPath: () => calls.push(['beginPath']),
        arc: (...args) => calls.push(['arc', ...args]),
        moveTo: (...args) => calls.push(['moveTo', ...args]),
        lineTo: (...args) => calls.push(['lineTo', ...args]),
        ellipse: (...args) => calls.push(['ellipse', ...args]),
        quadraticCurveTo: (...args) => calls.push(['quadraticCurveTo', ...args]),
        closePath: () => calls.push(['closePath']),
        fill: () => calls.push(['fill']),
        stroke: () => calls.push(['stroke']),
        roundRect: (...args) => calls.push(['roundRect', ...args]),
        rect: (...args) => calls.push(['rect', ...args]),
        save: () => calls.push(['save']),
        restore: () => calls.push(['restore']),
        measureText: value => ({ width: String(value).length * 22 }),
        textAlign: 'left', fillStyle: '', font: '',
    };
    const canvas = { getContext: () => context };
    assert.strictEqual(UiWinner.drawResultCard(canvas, model), true);
    assert.deepStrictEqual([canvas.width, canvas.height], [1200, 630]);
    assert.ok(calls.some(call => call[0] === 'fillText' && String(call[1]).includes('Bob')));
    assert.ok(calls.some(call => call[0] === 'fillText' && String(call[1]).includes('DICE CITY')));
    assert.ok(calls.some(call => call[0] === 'roundRect' && call[1] === 70 && call[2] === 53),
        'the share card repeats the title brand mark container');
    assert.ok(calls.some(call => call[0] === 'roundRect' && call[1] === 94 && call[2] === 54),
        'a die sits above the illustrated city in the share card mark');
    assert.ok(calls.some(call => call[0] === 'fillText' && String(call[1]).includes('最終コイン')));
    assert.ok(!calls.some(call => call[0] === 'fillText' && call[1] === '順位'),
        'the city illustration does not carry a detached standings heading');
    assert.ok(calls.some(call => call[0] === 'fillText' && String(call[1]).includes('20 コイン')));
    assert.ok(calls.some(call => call[0] === 'arc'), 'the result card draws its own medal and city sun');
    assert.ok(calls.filter(call => call[0] === 'ellipse').length >= 4, 'the city skyline has shaped building shadows');
    assert.ok(calls.filter(call => call[0] === 'lineTo').length >= 80, 'the city artwork draws framed facades and distinct rooflines');
    assert.ok(calls.some(call => call[0] === 'roundRect'), 'the result card uses finished score panels');
    assert.ok(!calls.some(call => call[0] === 'fillText' && /🏆/.test(String(call[1]))), 'the share image does not depend on emoji fonts');
});

runTest('ui winnerは10人同点のstable順と危険な名前のlist labelを維持する', () => {
    const players = Array.from({ length: 10 }, (_, index) => ({
        name: index === 4 ? '悪"<&\'' : `P${index + 1}`,
        coins: 7,
    }));
    const winner = players[4];
    const html = UiWinner.buildWinnerStatsRows(players, winner, escapeHtml);

    assert.strictEqual((html.match(/role="listitem"/g) || []).length, 10);
    assert.ok(html.includes(
        'aria-label="勝者、悪&quot;&lt;&amp;&#39;、7コイン"' +
        '><span>🏆 悪&quot;&lt;&amp;&#39;</span><span>🪙 7</span>'
    ));
    for (let index = 0; index < players.length - 1; index++) {
        assert.ok(
            html.indexOf(escapeHtml(players[index].name)) <
                html.indexOf(escapeHtml(players[index + 1].name)),
            `同点時の表示順 ${index + 1} → ${index + 2}`
        );
    }
    assert.deepStrictEqual(players.map(player => player.name), [
        'P1', 'P2', 'P3', 'P4', '悪"<&\'', 'P6', 'P7', 'P8', 'P9', 'P10',
    ]);
});

runTest('ui winnerは2連勝以上だけstreakを表示する', () => {
    const winner = { name: '<Alice>' };
    assert.strictEqual(UiWinner.buildWinStreakHtml(winner, 1, escapeHtml), '');
    assert.strictEqual(
        UiWinner.buildWinStreakHtml(winner, 2, escapeHtml),
        '<div class="win-streak">🔥 &lt;Alice&gt; 2連勝中！</div>'
    );
});

runTest('ui winnerはhuman/CPU文言・turn・広告slotを既存HTMLへ合成する', () => {
    const winner = { name: 'Alice', coins: 30 };
    const human = UiWinner.buildWinnerScreenHtml({
        winner, players: [winner], isCpuWinner: false, turnCount: 9, winStreak: 1,
        canRematch: true, resultAdSlot: '<div class="ad">ad</div>', escapeHtml,
    });
    assert.ok(human.includes('<div class="winner-title" role="heading" aria-level="1" tabindex="-1"><span class="winner-title-name">Alice</span><span class="winner-title-outcome">の勝利！</span></div>'));
    assert.ok(human.includes('<svg class="winner-trophy-art" viewBox="0 0 64 64" aria-hidden="true" focusable="false">'));
    assert.ok(!human.includes('<div class="winner-emoji">'));
    assert.ok(human.includes('<span class="winner-sub-turn">'));
    assert.ok(human.includes('<span class="winner-sub-type">👤 人間</span><span class="winner-sub-turn">9ターン</span>'));
    assert.ok(human.includes('<div class="winner-stats" role="list" aria-label="最終コイン">'));
    assert.ok(human.includes('id="winnerRestartButton"'));
    assert.ok(human.includes('id="winnerRematchButton"'));
    assert.ok(human.includes('data-ui-action="rematchLocalGame">同じ設定でもう一度</button>'));
    assert.ok(human.includes('data-ui-action="restartGame">タイトルへ戻る</button>'));
    assert.ok(human.endsWith('<div class="ad">ad</div></div>'));
    const cpu = UiWinner.buildWinnerScreenHtml({
        winner, players: [winner], isCpuWinner: true, turnCount: 10, winStreak: 2, escapeHtml,
    });
    assert.ok(cpu.includes('<span class="winner-sub-type">🤖 CPU</span><span class="winner-sub-turn">10ターン</span>'));
    assert.ok(!cpu.includes('winnerRematchButton'));
    assert.ok(cpu.includes('2連勝中！'));
});

runTest('sunset結果画面はプレイヤー種別とコインを専用アイコンで表示する', () => {
    const winner = { name: 'Alice', coins: 30 };
    const cpu = { name: 'Bot', coins: 18 };
    const html = UiWinner.buildWinnerScreenHtml({
        designTheme: 'sunset', winner, players: [winner, cpu], isCpuWinner: false,
        isCpuPlayer: index => index === 1,
        renderCoinMark: () => '<svg class="card-coin-mark" aria-hidden="true"></svg>',
        turnCount: 8, escapeHtml,
    });
    assert.ok(html.includes('<span class="winner-sub-type"><svg class="winner-kind-icon is-human"'));
    assert.ok(html.includes('class="winner-kind-icon is-cpu"'));
    assert.ok(html.includes('class="winner-award-icon"'));
    assert.strictEqual((html.match(/class="card-coin-mark"/g) || []).length, 2);
    assert.ok(!html.includes('👤') && !html.includes('🤖') && !html.includes('🪙'));
});

runTest('ui winnerは勝者・種別・turnを読み上げ用statusへ整形する', () => {
    const winner = { name: 'Alice' };
    assert.strictEqual(
        UiWinner.buildWinnerStatusText({
            winner, isCpuWinner: false, turnCount: 9,
        }),
        'ゲーム終了。Aliceの勝利。人間プレイヤー、9ターン。'
    );
    assert.strictEqual(
        UiWinner.buildWinnerStatusText({
            winner, isCpuWinner: true, turnCount: 10,
        }),
        'ゲーム終了。Aliceの勝利。CPUプレイヤー、10ターン。'
    );
    assert.strictEqual(UiWinner.buildWinnerStatusText(), '');
});

runTest('ui winnerは不正inputを空HTMLへfail closedにする', () => {
    assert.strictEqual(UiWinner.buildWinnerScreenHtml(), '');
    assert.strictEqual(UiWinner.buildWinnerStatsRows(null, null, escapeHtml), '');
});

runTest('ui winner game originは終了後もonline由来を安定して保持する', () => {
    const controller = UiWinner.createGameOriginController();
    assert.strictEqual(controller.wasOnline(), false);
    controller.record(true);
    assert.strictEqual(controller.wasOnline(), true);
    controller.reset();
    assert.strictEqual(controller.wasOnline(), false);
});

runTest('ui winner streak controllerは同一勝者を加算し別勝者でresetする', () => {
    const controller = UiWinner.createStreakController({
        winStreak: 2,
        lastWinnerName: 'Alice',
    });
    const continued = controller.recordWinner('Alice');
    assert.deepStrictEqual(continued, { winStreak: 3, lastWinnerName: 'Alice' });
    assert.ok(Object.isFrozen(continued));
    assert.deepStrictEqual(controller.recordWinner('Bob'), {
        winStreak: 1,
        lastWinnerName: 'Bob',
    });
});

runTest('同名の勝者は再戦で席が入れ替わっても別人の連勝を引き継がない', () => {
    const controller = UiWinner.createStreakController({ lastWinnerName: '席1 · 街', winStreak: 2 });
    const first = { name: '街' };
    const second = { name: '街' };
    for (const players of [[first, second], [second, first]]) {
        assert.deepStrictEqual(controller.recordWinner(players[0].name, players), {
            lastWinnerName: '', winStreak: 0,
        });
        assert.strictEqual(UiWinner.seatDisplayName(players, players[0]), '席1 · 街');
    }
    assert.strictEqual(controller.recordWinner(first.name, [first]).winStreak, 1);
});

runTest('ui winner streak compatibility globalsは既存値を保持してcontrollerへ投影する', () => {
    const root = { winStreak: 4, lastWinnerName: 'Alice' };
    const controller = UiWinner.createStreakController(root);
    assert.strictEqual(controller.bindGlobals(root), true);
    assert.strictEqual(root.winStreak, 4);
    assert.strictEqual(root.lastWinnerName, 'Alice');
    root.winStreak = 5;
    controller.replace({ lastWinnerName: 'Bob' });
    assert.deepStrictEqual(controller.snapshot(), { winStreak: 5, lastWinnerName: 'Bob' });
    assert.strictEqual(Object.keys(root).includes('winStreak'), false);
});

runTest('ui winner streak compatibility globalsは製品向けread-only投影を選べる', () => {
    const root = {};
    const controller = UiWinner.createStreakController({
        winStreak: 2,
        lastWinnerName: 'Alice',
    });
    assert.strictEqual(controller.bindGlobals(root, { writable: false }), true);
    assert.strictEqual(Object.getOwnPropertyDescriptor(root, 'winStreak').set, undefined);
    assert.strictEqual(Object.getOwnPropertyDescriptor(root, 'lastWinnerName').set, undefined);
    assert.throws(() => { root.winStreak = 9; }, TypeError);
    controller.recordWinner('Alice');
    assert.deepStrictEqual(
        { winStreak: root.winStreak, lastWinnerName: root.lastWinnerName },
        { winStreak: 3, lastWinnerName: 'Alice' }
    );
});

runTest('所持コイン最下位でもランドマークを完成させた勝者を共有結果で強調する', () => {
    const winner = { name: 'Winner', coins: 0 };
    const players = [{ name: 'Rich', coins: 30 }, winner];
    const text = UiWinner.buildShareText({ winner, players, turnCount: 1 });
    assert.ok(text.includes('🏆 Winnerの勝利'));
    assert.ok(text.includes('最終コイン（多い順）'));
    assert.ok(!text.includes('1位') && !text.includes('2位'));
    const model = UiWinner.buildResultCardModel({ winner, players, turnCount: 1 });
    assert.strictEqual(model.standings[0].isWinner, false);
    assert.strictEqual(model.standings[1].isWinner, true);
    const labels = [];
    const context = {
        fillRect() {}, fillText(text) { labels.push(text); },
        createLinearGradient() { return { addColorStop() {} }; },
        beginPath() {}, arc() {}, ellipse() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {},
        fill() {}, stroke() {}, roundRect() {}, rect() {}, save() {}, restore() {},
        measureText(value) { return { width: String(value).length * 20 }; },
        textAlign: 'left', fillStyle: '', font: '',
    };
    const canvas = { getContext: () => context };
    UiWinner.drawResultCard(canvas, model);
    assert.ok(labels.includes('Winner の勝利'));
    assert.ok(labels.includes('0 コイン'));
    assert.deepStrictEqual(labels.filter(label => /^(?:1|01|02)$/.test(label)), ['01', '02']);
    assert.ok(!labels.some(text => text.includes('🏆')));
    assert.ok(!labels.some(text => text === '1位' || text === '2位'));
});

runTest('再戦は振り返りより先に置き、通常版では共有前・折り畳み版では操作後に詳細を出す', () => {
    const winner = { name: 'Alice', coins: 0, cards: [], landmarks: {} };
    const options = {
        winner, players: [winner], turnCount: 1, escapeHtml, canRematch: true,
        logEntries: [{ type: 'build' }], logTypes: { BUILD: 'build' },
    };
    const classic = UiWinner.buildWinnerScreenHtml(options);
    const sunset = UiWinner.buildWinnerScreenHtml({ ...options, compactReview: true });
    assertOrder(classic, 'winnerRematchButton', 'id="winnerReviewTitle"', 'winner-share-actions');
    assert.ok(!classic.includes('<details'));
    assert.ok(classic.includes('<div class="winner-share-actions">'));
    assertOrder(classic, 'shareGameResult">結果を共有', 'shareGameResultImage">画像を保存・共有');
    assertOrder(classic, 'winner-share-actions', 'winnerRestartButton');
    assertOrder(sunset, 'winnerRematchButton', 'winnerRestartButton', '<details', 'id="winnerReviewTitle"');
    assert.ok(sunset.includes('<summary>対戦の詳しい記録</summary>'));
    assert.ok(!sunset.includes('<details open'));
});

runTest('結果の詳細記録は夕景テーマ・狭幅・広幅で操作の後へ畳む', () => {
    assert.strictEqual(UiWinner.shouldCompactReview('sunset', 900), true);
    assert.strictEqual(UiWinner.shouldCompactReview('classic', 480), true);
    assert.strictEqual(UiWinner.shouldCompactReview('classic', 320), true);
    assert.strictEqual(UiWinner.shouldCompactReview('classic', 481), false);
    assert.strictEqual(UiWinner.shouldCompactReview('classic', 759), false);
    assert.strictEqual(UiWinner.shouldCompactReview('classic', 760), true);
    assert.strictEqual(UiWinner.shouldCompactReview('classic', 1024), true);
});

runTest('カード盤面の勝利画面は再戦を折り畳みコレクションより先に配置する', () => {
    const winner = { name: '勝者', coins: 20, cards: [], landmarks: {} };
    const options = { winner, players: [winner], escapeHtml, turnCount: 10, canRematch: true,
        townHtml: '<section id="finalCollection">所有カード</section>' };
    const cardboard = UiWinner.buildWinnerScreenHtml({ ...options, designTheme: 'cardboard' });
    const plaza = UiWinner.buildWinnerScreenHtml({ ...options, designTheme: 'plaza' });
    assertOrder(cardboard, 'id="winnerRematchButton"', 'id="finalCollection"');
    assertOrder(plaza, 'id="finalCollection"', 'id="winnerRematchButton"');
    assert.ok(cardboard.includes('<details class="winner-collection-details">'));
});

runTest('にぎわいの結果は勝者を先に示し有効な目標進捗と施設枚数で比較できる', () => {
    const winner = { name: '<勝者>', coins: 0, cards: [{ name: '麦畑' }, { name: '麦畑' }], landmarks: { '駅': true, '港': true, '空港': false } };
    const opponent = { name: '相手', coins: 50, cards: [], landmarks: { '駅': true, '港': false, '空港': true } };
    const players = [opponent, winner];
    const before = JSON.stringify(players);
    const html = UiWinner.buildWinnerStatsRows(players, winner, escapeHtml, {
        designTheme: 'cardboard', enabledLandmarks: new Set(['駅', '港']),
    });
    assertOrder(html, '&lt;勝者&gt;', '相手');
    assert(html.includes('目標 2/2 · 施設 2枚'));
    assert(html.includes('目標 1/2 · 施設 0枚'));
    assert(!html.includes('目標 2/3'));
    assert.strictEqual(JSON.stringify(players), before);
    const classic = UiWinner.buildWinnerStatsRows(players, winner, escapeHtml, { designTheme: 'classic' });
    assertOrder(classic, '相手', '&lt;勝者&gt;');
    assert(classic.includes('目標 2/3'));
    assert(!classic.includes('施設 2枚'));
});


runTest('勝利画面は有効な最後のランドマークを対戦結果より先に示す', () => {
    const winner = { name: '勝者', coins: 0, cards: [], landmarks: { 駅: true, 港: true } };
    const html = UiWinner.buildWinnerScreenHtml({
        winner, players: [winner], escapeHtml, turnCount: 10,
        enabledLandmarks: new Set(['駅', '港']), logTypes: { BUILD: 'build' },
        logEntries: [
            { type: 'build', message: '🏆 駅を建設！' },
            { type: 'build', message: '🏆 港を建設！' },
        ],
    });
    assert(html.includes('最後の一棟 <strong>港</strong>'));
    assertOrder(html, 'winner-decisive-landmark', 'winner-stats');
});

runTest('街の絵と読み上げは決め手を共有し、10人の成績とコレクションは再戦の後に置く', () => {
    const players = Array.from({ length: 10 }, (_, index) => ({
        name: `席${index + 1}`, coins: 0, cards: [], landmarks: { 駅: true, 港: true, 空港: true },
    }));
    const options = {
        designTheme: 'cardboard', winner: players[9], players, turnCount: 12, escapeHtml,
        enabledLandmarks: new Set(['駅', '港']), logTypes: { BUILD: 'build' },
        logEntries: [{ type: 'build', message: '🏆 駅を建設！' }],
        decisionLogEntries: [{ type: 'build', message: '🏆 港を建設！' }],
        renderWinnerPanorama: require('../js/uiBuildMenu').renderWinnerPanorama,
        townHtml: '<section id="finalCollection">所有カード</section>',
    };
    for (const online of [true, false]) {
        const html = UiWinner.buildWinnerScreenHtml({ ...options, canOnlineRematch: online, canRematch: !online });
        assertOrder(html, 'winner-title', '最後の一棟 <strong>港</strong>', 'winner-panorama', 'winnerRematchButton',
            'winner-stats', 'finalCollection');
        assert(html.includes('aria-describedby="winnerGoal"'));
        assert(html.includes('aria-label="完成した街。駅、港"'));
        assert.strictEqual((html.match(/class="winner-stats-row /g) || []).length, 10);
        assert.strictEqual((html.match(/class="winner-last-build"/g) || []).length, 1);
        assert.match(html, /class="winner-last-build"><svg[^]*?<\/svg><span>港<\/span>/);
        assert.strictEqual(html.includes('id="winnerRematchStatus"'), online);
        assert.strictEqual(html.includes('id="winnerDeclineButton"'), online);
    }
});

runTest('保存から復元した勝利で最後の有効な建設が分からなければ、完成棟数だけ示す', () => {
    const winner = { name: '勝者', coins: 0, cards: [], landmarks: { 駅: true, 空港: true } };
    const previous = { type: 'build', message: '🏆 駅を建設！' };
    for (const decisionLogEntries of [[], [previous, { type: 'build', message: '🏆 空港を建設！' }]]) {
        const html = UiWinner.buildWinnerScreenHtml({
            designTheme: 'cardboard', winner, players: [winner], turnCount: 5, escapeHtml,
            enabledLandmarks: ['駅'], logTypes: { BUILD: 'build' },
            logEntries: [previous], decisionLogEntries,
            renderWinnerPanorama: require('../js/uiBuildMenu').renderWinnerPanorama,
        });
        assert(html.includes('ランドマーク <strong>1棟</strong> 完成'));
        assert(html.includes('aria-label="完成した街。駅"'));
        assert(!html.includes('最後の一棟') && !html.includes('winner-last-build'));
    }
});

runTest('勝者の顔は元の席を保持し、あと1棟の相手と有効目標を示す', () => {
    const winner = { name: '勝者', coins: 0, cards: [], landmarks: { 駅: true, 港: true } };
    const opponent = { name: '相手', coins: 30, cards: [{}], landmarks: { 駅: true, 港: false } };
    const html = UiWinner.buildWinnerStatsRows([opponent, winner], winner, escapeHtml, {
        designTheme: 'cardboard', enabledLandmarks: new Set(['駅', '港']),
        renderPlayerKindIcon: require('../js/uiPlayerDisplay').renderPlayerKindIcon,
        isCpuPlayer: index => index === 0,
    });
    assert.ok(html.includes('data-citizen-seat="1" data-expression="celebrate"'));
    assert.ok(html.includes('data-citizen-seat="0" data-expression="idle"'));
    assert.ok(html.includes('目標 1/2 · 施設 1枚 · あと1棟'));
    assert.ok(!html.includes('目標 2/2 · 施設 0枚 · あと1棟'));
});

runTest('同名の勝者と他席を元の席番号で区別し結果と共有の並び替えでも維持する', () => {
    const players = [{ name: '空', coins: 4 }, { name: '陸', coins: 7 }, { name: '空', coins: 1 }];
    const options = { players, winner: players[2], turnCount: 6, escapeHtml: String, winStreak: 2 };
    const html = UiWinner.buildWinnerScreenHtml(options);
    assert.ok(html.includes('winner-title-name">席3 · 空</span>'));
    assert.ok(html.includes('席1 · 空'));
    assert.ok(html.includes('席3 · 空 2連勝'));
    assert.ok(UiWinner.buildWinnerStatusText(options).includes('席3 · 空の勝利'));
    assert.ok(UiWinner.buildShareText(options).includes('🏆 席3 · 空の勝利'));
    const model = UiWinner.buildResultCardModel(options);
    assert.strictEqual(model.winnerName, '席3 · 空');
    assert.deepStrictEqual(model.standings.map(row => row.name), ['陸', '席1 · 空', '席3 · 空']);
});

runTest('あと1棟は有効な目標だけで不足額を計算し、購入可能額と区別する', () => {
    const winner = { name: '勝者', coins: 0, landmarks: { 駅: true, 港: true } };
    const seats = [2, 4].map(coins => ({ coins, name: String(coins), landmarks: { 港: true, 空港: false } }));
    const html = UiWinner.buildWinnerStatsRows([winner, ...seats], winner, escapeHtml, {
        enabledLandmarks: ['駅', '港'], landmarkCost: name => name === '駅' ? 4 : null,
    });
    assert(html.includes('駅（4コイン）あと2コイン'));
    assert(html.includes('駅（4コイン）所持金で届く'));
    assert(!html.includes('空港'));
});

runTest('直近の施設収入は同じ発動だけ合算し、同額なら最新の席を示す', () => {
    const types = { SPECIAL: 'special', GAIN: 'gain', LOSE: 'lose' };
    const options = { cards: ['スタジアム', '森林', 'カフェ', '公園'].map(name => ({ name })) };
    const players = Array.from({ length: 3 }, () => ({ name: '共有しない名前', coins: 1 }));
    const event = (subject, owner, transfers, type = 'special') => ({
        type, message: '非公開の文面',
        coinResolution: { subject, activation: 0, owner, transfers },
    });
    const render = entries => UiWinner.buildGameReview(entries, types, players, String,
        { complete: true, counts: {} }, options);
    const entries = [
        event('森林', 0, [{ from: null, to: 0, amount: 3 }], 'gain'),
        event('森林', 0, [{ from: null, to: 0, amount: 3 }], 'gain'),
        event('スタジアム', 1, [{ from: 0, to: 1, amount: 2 }, { from: 2, to: 1, amount: 2 }]),
    ];
    const html = render(entries);
    assert.ok(html.includes('直近の記録で最高の施設収入'));
    assert.ok(html.includes('席2のスタジアム · 1回で4コイン'));
    assert.ok(!/同額|共有しない名前|非公開の文面/.test(html));
    const tied = render([...entries, event('カフェ', 2, [{ from: 0, to: 2, amount: 4 }], 'lose')]);
    assert.ok(tied.includes('席3のカフェ · 1回で4コイン'));
    assert.ok(tied.includes('同額のうち最後の発動'));
    const omitted = render([
        '__SEP__', { type: 'gain', message: '森林 +88コイン' },
        event('公園', 1, [{ from: 'pool', to: 1, amount: 10 }]),
        event('森林', 1, [{ from: null, to: 0, amount: 7 }]),
        event('森林', 0, [{ from: null, to: 0, amount: 0 }]),
        event('森林', 0, [{ from: null, to: 0, amount: 3 }], 'system'),
        event('森林', 0, [{ from: 3, to: 0, amount: 3 }]),
        event('森林', 0, [{ from: 2, to: 0, amount: Number.MAX_SAFE_INTEGER }, { from: 1, to: 0, amount: 1 }]),
        event('<script>', 0, [{ from: 1, to: 0, amount: 8 }]),
    ]);
    assert.ok(!omitted.includes('winner-income-highlight'));
});

runTest('出版社・税務署の明細と合計は同額扱いせず別手番の発動は残す', () => {
    for (const subject of ['出版社', '税務署']) {
        const resolution = {
            owner: 0, subject, activation: 2,
            transfers: [{ from: 1, to: 0, amount: 5 }, { from: 2, to: 0, amount: 4 }],
        };
        const rows = ['Aから5コイン', 'Bから4コイン', '合計+9コイン'].map(message => ({
            type: 'special', message, coinResolution: JSON.parse(JSON.stringify(resolution)),
        }));
        const render = entries => UiWinner.buildGameReview(entries,
            { SPECIAL: 'special', DICE: 'dice' }, [{}, {}, {}], String, null, { cards: [{ name: subject }] });
        assert.ok(render(rows).includes(`席1の${subject} · 1回で9コイン`));
        assert.ok(!render(rows).includes('同額'));
        for (const boundary of ['__SEP__', { type: 'dice' }]) {
            assert.ok(render([...rows, boundary, ...rows]).includes('同額のうち最後の発動'));
        }
    }
});
