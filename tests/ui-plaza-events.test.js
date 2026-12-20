'use strict';
const { assertOrder } = require('./helpers/assert-order');
const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const UiLogDisplay = require('../js/uiLogDisplay');
const UiPlazaEvents = require('../js/uiPlazaEvents');
const UiTurnEvents = require('../js/uiTurnEvents');
const UiTurnReceipt = require('../js/uiTurnReceipt');
const types = Object.freeze({ DICE: 'dice', GAIN: 'gain', LOSE: 'lose', BUILD: 'build', SPECIAL: 'special', SYSTEM: 'system', ERROR: 'error' });
const display = UiLogDisplay.makeLogTypeDisplay(types);
const players = [
    { name: 'あなたの街', cards: [{ name: '森林' }, { name: 'パン屋' }] },
    { name: 'CPU', cards: [{ name: '寿司屋' }] },
];
const entry = (type, message) => ({ type, message });
const project = (logs, extra = {}) => UiPlazaEvents.project(logs, { players, turnPlayerIndex: 0,
    display, logDisplay: UiLogDisplay, landmarkNames: ['駅', '港'], ...extra });
const escape = value => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
runTest('両ビューと互換APIは同じ投影・receipt実装を共有する', () => {
    assert.strictEqual(UiPlazaEvents.project, UiTurnEvents.project);
    assert.strictEqual(UiPlazaEvents.buildReceiptHtml, UiTurnReceipt.buildHtml);
    assert.strictEqual(UiTurnReceipt.buildHtml(project([]), escape), '');
});
runTest('復元ログに参加者名がなくても施設収支の送受信者を席番号で示す', () => {
    const html = UiTurnReceipt.buildHtml({
        important: [], dice: null, balances: [], participantNames: [], unparsed: [],
        activations: [{ from: 0, to: 1, subject: '施設', amount: 2, count: 1, facility: true, activation: 'a', owner: 0 }],
        omittedActivations: 0, incomplete: false, unparsedCount: 0,
    }, String);
    assert.ok(html.includes('席1 → 席2'));
});
runTest('不完全なプレイヤー表示名は共通投影で席番号へ正規化する', () => {
    const receipt = UiTurnEvents.project([], { players: [{ name: ' ' }, { name: '街B' }], turnPlayerIndex: 0 });
    assert.strictEqual(receipt.actorName, '席1');
    assert.deepStrictEqual(receipt.participantNames, ['席1', '街B']);
});
runTest('重複プレイヤー名のログは現在のゲーム状態から手番席を保つ', () => {
    const receipt = UiTurnEvents.project([entry('system', '👤 CPUのターン')], {
        players: [{ name: 'CPU' }, { name: 'CPU' }], turnPlayerIndex: 1,
    });
    assert.strictEqual(receipt.actorIndex, 1);
    assert.strictEqual(receipt.actorName, 'CPU');
});
runTest('共通投影は構造化された出目を表示文言に依存せず扱う', () => {
    const receipt = UiTurnEvents.project([{ type: 'dice', message: 'Localized roll result',
        diceResolution: { dice1: 5, dice2: 1, result: 6, turn: 1, actor: 0, rerolled: true } }], {
        players: [{ name: 'A', cards: [] }], logTypes: { DICE: 'dice' },
    });
    assert.deepStrictEqual(receipt.dice, { values: [5, 1], base: 6, effective: 6, rerolled: true, harbor: false });
    assert.match(UiTurnReceipt.buildHtml(receipt, String), /出目 5\+1=6（振り直し）/u);
});
runTest('同じ配列長のUndo後も最新のターン境界を再計算する', () => {
    const logs = [entry('system', '👤 あなたの街のターン'), entry('dice', '🎲 1 が出ました'),
        entry('system', '👤 CPUのターン'), entry('build', '🏗️ パン屋を建設！')];
    assert.strictEqual(project(logs).dice, null);
    // Undo may rewrite entries in place while retaining the log array and its
    // length. The last turn marker disappears, so the earlier die is current.
    logs[2].message = '取り消された手番';
    assert.deepStrictEqual(project(logs).dice.values, [1]);
});

runTest('領収投影は施設の複数発動と支払元先を集約しrawログを変更しない', () => {
    const logs = [entry('system', '👤 あなたの街のターン'), entry('dice', '🎲 5 が出ました'),
        entry('gain', '🌾 あなたの街の森林発動 → +3コイン'), entry('gain', '🌾 あなたの街の森林発動 → +3コイン'),
        entry('lose', '💸 CPUの寿司屋発動 → 2コイン獲得')];
    const original = JSON.stringify(logs);
    logs.forEach(Object.freeze); Object.freeze(logs);
    const receipt = project(logs);
    assert.deepStrictEqual(receipt.dice.values, [5]);
    assert.strictEqual(receipt.activations[0].amount, 6);
    assert.strictEqual(receipt.activations[0].count, 2);
    assert.strictEqual(receipt.activations[0].order, 1);
    assert.deepStrictEqual(receipt.activations[1], { from: 0, to: 1, subject: '寿司屋', facility: true, amount: 2, count: 1, order: 2 });
    assert.strictEqual(receipt.balances[0].facilityNet, 4);
    assert.strictEqual(receipt.balances[1].facilityNet, 2);
    assert.strictEqual(JSON.stringify(logs), original);
    assert.ok(UiPlazaEvents.buildReceiptHtml(receipt, escape).includes('あなたの街 → CPU'));
    assert.ok(UiPlazaEvents.buildReceiptHtml(receipt, escape).includes('席1 → 席2'));
    assert.ok(UiPlazaEvents.buildReceiptHtml(receipt, escape).includes('銀行 → 席1'));
    assert.match(UiPlazaEvents.buildReceiptHtml(receipt, escape), /data-flow="incoming" data-activation-order="1" data-large="true"/u);
});

runTest('港選択は出目だけ更新しマグロ内部ダイスとpendingは新区間にしない', () => {
    const receipt = project([entry('dice', '🎲 3+3=6'), entry('dice', '⚓ 港効果：合計6に+2しますか？'),
        entry('dice', '⚓ 港効果+2 → 8'), entry('gain', '🐟 あなたの街のマグロ漁船発動 → 🎲3+4=7コイン'),
        entry('special', '📺 テレビ局の対象を選んでください')], { cardNames: ['マグロ漁船'] });
    assert.strictEqual(receipt.dice.base, 6);
    assert.strictEqual(receipt.dice.effective, 8);
    assert.strictEqual(receipt.dice.harbor, true);
    assert.strictEqual(receipt.activations[0].amount, 7);
    assert.strictEqual(receipt.important[0].kind, 'special');
});

runTest('振り直しは旧収入を除外し新出目と新収入だけを示す', () => {
    const receipt = project([entry('dice', '🎲 5 が出ました'), entry('gain', '🌾 あなたの街の森林発動 → +3コイン'),
        entry('dice', '🎲 2+3=5'), entry('dice', '📡 電波塔で振り直し: 5 → 2+3=5'),
        entry('gain', '🌾 あなたの街の森林発動 → +8コイン')]);
    assert.deepStrictEqual(receipt.dice.values, [2, 3]);
    assert.strictEqual(receipt.dice.rerolled, true);
    assert.strictEqual(receipt.activations[0].amount, 8);
    assert.strictEqual(receipt.balances[0].income, 8);
});

runTest('新しい手番では前手番の出目収支と重要建設を持ち越さない', () => {
    const receipt = project([entry('dice', '🎲 5 が出ました'), entry('gain', '🌾 あなたの街の森林発動 → +3コイン'),
        entry('build', '🏆 駅を建設！'), entry('system', '👤 CPUのターン')]);
    assert.strictEqual(receipt.dice, null);
    assert.deepStrictEqual(receipt.balances, []);
    assert.deepStrictEqual(receipt.important, []);
});

runTest('長い過去ログでも領収は最新手番だけ分類する', () => {
    let classified = 0;
    const countingLogDisplay = { ...UiLogDisplay, classifyLogEntry(entry, types) {
        classified++;
        return UiLogDisplay.classifyLogEntry(entry, types);
    } };
    const logs = Array.from({ length: 250 }, (_, index) => [
        entry('system', `👤 過去${index}のターン`), entry('dice', '🎲 2 が出ました'),
        entry('gain', '🌾 あなたの街の森林発動 → +1コイン'),
    ]).flat();
    logs.push(entry('system', '👤 あなたの街のターン'), entry('dice', '🎲 5 が出ました'),
        entry('gain', '🌾 あなたの街の森林発動 → +3コイン'));
    const receipt = UiPlazaEvents.project(logs, { players, turnPlayerIndex: 0,
        display, logDisplay: countingLogDisplay });
    assert.strictEqual(receipt.dice.base, 5);
    assert.strictEqual(receipt.balances[0].income, 3);
    assert.ok(classified < 12, `only the latest turn should be classified, got ${classified}`);
    const previousClassified = classified;
    logs.push(entry('gain', '🌾 あなたの街の森林発動 → +2コイン'));
    const updated = UiPlazaEvents.project(logs, { players, turnPlayerIndex: 0,
        display, logDisplay: countingLogDisplay });
    assert.strictEqual(updated.balances[0].income, 5);
    assert.ok(classified - previousClassified < 12,
        `appended log updates should only classify the current turn, got ${classified - previousClassified}`);
    logs.push(entry('system', '👤 CPUのターン'));
    const nextTurn = UiPlazaEvents.project(logs, { players, turnPlayerIndex: 1,
        display, logDisplay: countingLogDisplay });
    assert.strictEqual(nextTurn.dice, null);
    assert.deepStrictEqual(nextTurn.balances, []);
});

runTest('重要ランドマークと追加手番は通常末尾4件から押し流されない', () => {
    const receipt = project([entry('system', '👤 あなたの街のターン'), entry('dice', '🎲 5 が出ました'),
        entry('build', '🏆 駅を建設！'), entry('system', '🎡 遊園地効果！ゾロ目でもう一度ターン'),
        ...Array.from({ length: 10 }, () => entry('gain', '🌾 あなたの街の森林発動 → +1コイン'))]);
    assert.deepStrictEqual(receipt.important.map(event => event.kind), ['landmark', 'extra-turn']);
    const html = UiPlazaEvents.buildReceiptHtml(receipt, escape);
    assertOrder(html, '駅を建設', '<p class="plaza-receipt-dice">');
});

runTest('重複名は断定せず原文へ戻し「の」を含む前方一致名も正しく分ける', () => {
    const ambiguous = project([entry('gain', '🌾 CPUの森林発動 → +3コイン')], {
        players: [{ name: 'CPU', cards: [{ name: '森林' }] }, { name: 'CPU', cards: [] }],
    });
    assert.deepStrictEqual(ambiguous.balances, []);
    assert.strictEqual(ambiguous.unparsed.length, 1);
    const names = [{ name: '街', cards: [] }, { name: '街の人', cards: [{ name: '森林' }] }];
    const precise = project([entry('gain', '🌾 街の人の森林発動 → +3コイン')], { players: names });
    assert.strictEqual(precise.balances[0].index, 1);
    assert.strictEqual(precise.activations[0].subject, '森林');
});

runTest('手番プレイヤーが特定できない収入は短縮行で送金方向を推測しない', () => {
    const receipt = UiPlazaEvents.project([entry('gain', '🌾 あなたの街の森林発動 → +3コイン')], {
        players, display, logDisplay: UiLogDisplay,
    });
    const html = UiPlazaEvents.buildReceiptHtml(receipt, escape);
    assert.strictEqual(receipt.turnContextKnown, false);
    assert.doesNotMatch(html, /plaza-receipt-featured/u);
    assert.ok(html.includes('銀行 → あなたの街：森林 +3コイン'));
});

runTest('確認できない収入は原文で保持し空港効果は施設収支に含めない', () => {
    const receipt = project([entry('gain', '✈️ 空港効果！建設なしで+10コイン'),
        entry('gain', '意味不明 +3コイン'), entry('gain', '🌾 unknownの森林発動 → +4コイン')]);
    assert.strictEqual(receipt.balances[0].facilityNet, 0);
    assert.strictEqual(receipt.balances[0].otherLogNet, 10);
    assert.strictEqual(receipt.unparsed.length, 2);
    assert.ok(UiPlazaEvents.buildReceiptHtml(receipt, escape).includes('受け取り'));
});

runTest('HTMLは名前施設原文をescapeし10人と集約件数のDOM上限を保つ', () => {
    const people = Array.from({ length: 12 }, (_, index) => ({ name: `人${index}`, cards: [] }));
    people[0].name = '<img onerror="x">';
    const logs = [entry('dice', '🎲 1 が出ました'),
        ...Array.from({ length: 20 }, (_, index) => entry('gain', `🌾 ${people[index % 10].name}の施設${index}発動 → +1コイン`)),
        entry('gain', '<script>無効</script>')];
    const receipt = project(logs, { players: people });
    assert.ok(receipt.balances.length <= 10);
    assert.strictEqual(receipt.activations.length, 12);
    assert.strictEqual(receipt.omittedActivations, 8);
    const html = UiPlazaEvents.buildReceiptHtml(receipt, escape);
    assert.ok(!html.includes('<img') && !html.includes('<script>'));
    assert.ok(html.includes('&lt;img') && html.includes('&lt;script&gt;'));
    assert.strictEqual((html.match(/class="plaza-receipt-activation"/g) || []).length, 12);
});

runTest('追加手番の直後の同じ人のターン見出しでも重要な追加手番を維持する', () => {
    const receipt = project([entry('dice', '🎲 3+3=6'), entry('gain', '🌾 あなたの街の森林発動 → +3コイン'),
        entry('system', '🎡 遊園地効果！ゾロ目でもう一度ターン'), entry('system', '👤 あなたの街のターン')]);
    assert.strictEqual(receipt.dice, null);
    assert.deepStrictEqual(receipt.balances, []);
    assert.strictEqual(receipt.important[0].kind, 'extra-turn');
});

runTest('実GameManagerの非駅電波塔は新収入の後のmetadataでも両者の収入を失わない', () => {
    const { GameManager, createCardByName, LOG_TYPES, Player } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(2);
    game.players[0].name = 'あなたの街'; game.players[1].name = 'CPU';
    game.currentPlayerIndex = 0;
    game.players[0].landmarks['電波塔'] = true;
    game.players[0].landmarks['駅'] = false;
    game.players.forEach(player => { player.cards = [createCardByName('麦畑')]; });
    game.rollDice(4);
    game.rerollDice(1);
    assert.ok(game.log[game.log.length - 1].message.startsWith('📡'));
    const receipt = UiPlazaEvents.project(game.log, { players: game.players, turnPlayerIndex: 0,
        logTypes: LOG_TYPES, landmarkNames: Player.landmarkNames() });
    assert.strictEqual(receipt.dice.rerolled, true);
    assert.strictEqual(receipt.dice.effective, 1);
    assert.strictEqual(receipt.activations.length, 2);
    assert.strictEqual(receipt.balances.find(balance => balance.index === 0).income, 1);
    assert.strictEqual(receipt.balances.find(balance => balance.index === 1).income, 1);
});

runTest('実スタジアムSPECIAL金銭を消さず原文と未集計表示を残す', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(2);
    game.currentPlayerIndex = 0;
    game.players[0].cards = [createCardByName('スタジアム')];
    game.players[1].cards = [];
    game.rollDice(6);
    assert.ok(game.log.some(log => log.type === LOG_TYPES.SPECIAL && log.message.includes('スタジアム')));
    const receipt = UiPlazaEvents.project(game.log.map(({ type, message }) => ({ type, message })), { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES });
    assert.strictEqual(receipt.incomplete, true);
    assert.ok(receipt.unparsed.some(message => message.includes('スタジアム')));
    assert.strictEqual(receipt.balances.length, 0);
    const html = UiPlazaEvents.buildReceiptHtml(receipt, escape);
    assert.ok(html.includes('未集計の記録1件'));
    assert.ok(html.includes('スタジアム発動'));
});

runTest('特殊な個別送金と合計ログを二重集計せず原文注記に保持する', () => {
    const receipt = project([entry('dice', '🎲 6 が出ました'), entry('special', '📰 CPUから2コイン'),
        entry('special', '📰 出版社発動 → 合計+2コイン'), entry('gain', '🌾 あなたの街の森林発動 → +3コイン')]);
    assert.strictEqual(receipt.incomplete, true);
    assert.strictEqual(receipt.unparsedCount, 2);
    assert.strictEqual(receipt.balances[0].income, 3);
    assert.strictEqual(receipt.balances[0].facilityNet, 3);
    assert.ok(UiPlazaEvents.buildReceiptHtml(receipt, escape).includes('施設効果 +3'));
});

runTest('残高不足で0コインの赤発動でも支払元と先を表示する', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(3);
    game.currentPlayerIndex = 0;
    game.players.forEach((player, index) => {
        player.name = `街${index + 1}`;
        player.cards = index ? [createCardByName('カフェ')] : [];
        player.coins = index ? 30 : 0;
    });
    game.rollDice(3);
    const receipt = UiPlazaEvents.project(game.log, { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES });
    assert.ok(receipt.activations.some(event => event.amount === 0));
    const html = UiPlazaEvents.buildReceiptHtml(receipt, escape);
    assert.ok(html.includes('街1 → 街3'));
    assert.ok(html.includes('街1 → 街2'));
    assert.ok(!html.includes('-0コイン'));
    assert.ok(!html.includes(' → ：'));
});

runTest('確定紫収支は実額とownerを保持し複数payerでもカード発動を重複しない', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const UiCardBoard = require('../js/uiCardBoard');
    for (const name of ['スタジアム', '出版社', '税務署', 'ITベンチャー']) {
        const game = new GameManager(3);
        game.currentPlayerIndex = 0;
        game.players.forEach((player, index) => { player.name = `街${index}`; player.coins = index === 1 ? 1 : 20; player.cards = index ? [createCardByName('パン屋')] : [createCardByName(name)]; });
        game.players[0].itVentureCoins = 3;
        const before = game.players.map(player => player.coins);
        const dice = createCardByName(name).diceNums[0];
        game.rollDice(dice);
        const receipt = UiTurnEvents.project(game.log, { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES });
        assert.strictEqual(receipt.incomplete, false, `${name}の確定済み個別ログは未集計にしない`);
        const events = receipt.activations.filter(event => event.subject === name);
        assert.strictEqual(events.length, 2, name);
        assert.ok(events.every(event => event.owner === 0));
        assert.strictEqual(events.reduce((sum, event) => sum + event.amount, 0), game.players[0].coins - before[0]);
        const html = UiCardBoard.buildPlayerHtml(game.players[0], { index: 0, events: receipt });
        assert.ok(html.includes('data-cardboard-activation-count="1"'), name);
        const receiptHtml = UiTurnReceipt.buildHtml(receipt, escape);
        assert.ok(receiptHtml.includes('<span class="plaza-receipt-activation-count">施設発動1回</span>'), name);
        assert.strictEqual((receiptHtml.match(/class="plaza-receipt-activation-count"/g) || []).length, 1, name);
        assert.strictEqual(UiTurnEvents.project([...game.log, ...game.log.slice(-1)], { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES }).activations.filter(event => event.subject === name).length, 2);
    }
});
runTest('確定TVの0額と保存正規化は保持し壊れたmetadataは旧ログfallbackへ戻す', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const validation = require('../js/savedGameValidation');
    const game = new GameManager(2);
    game.players[0].cards = [createCardByName('テレビ局')]; game.players[1].cards = []; game.players[1].coins = 0;
    game.rollDice(6); game.resolveTV(1);
    const entry = game.log.at(-1);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(validation.normalizeSavedLog([entry])[0])), JSON.parse(JSON.stringify(entry)));
    const options = { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES };
    const receipt = UiTurnEvents.project(game.log, options);
    assert.ok(receipt.activations.some(event => event.subject === 'テレビ局' && event.from === 1 && event.to === 0 && event.amount === 0));
    const malformed = { ...entry, coinResolution: { ...entry.coinResolution, transfers: [{ from: 99, to: 0, amount: 5 }] } };
    assert.strictEqual(validation.normalizeSavedLog([malformed])[0].coinResolution, undefined);
    assert.strictEqual(UiTurnEvents.project([game.log[0], malformed], options).activations.length, 0);
});
runTest('公園は実deltaだけを分配プール経由で示し他人の利益をownerへ加算しない', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(4);
    game.players.forEach((player, index) => { player.name = `街${index}`; player.coins = [30, 0, 1, 4][index]; player.cards = index ? [] : [createCardByName('公園')]; });
    game.players[0].landmarks['駅'] = true;
    game.rollDice(); game.selectDiceCount(true, 5, 6);
    const receipt = UiTurnEvents.project(game.log, { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES });
    assert.deepStrictEqual(Array.from(receipt.balances, balance => balance.facilityNet), [-21, 9, 8, 5]);
    assert.ok(receipt.activations.some(event => event.from === null && event.to === 'pool' && event.amount === 1));
    assert.ok(receipt.activations.every(event => event.from === 'pool' || event.to === 'pool'));
    const html = require('../js/uiCardBoard').buildPlayerHtml(game.players[0], { index: 0, events: receipt });
    assert.ok(html.includes('data-cardboard-activation-net="-21"'));
    assert.ok(html.includes('data-cardboard-activation-count="1"'));
    assert.ok(UiTurnReceipt.buildHtml(receipt, escape).includes('分配プール'));
    assert.ok(require('../js/cardBoardTransfers').project(receipt).some(route => route.text === '公園：銀行 → 分配プール：1コイン'));
});
runTest('確定送金identityは端末ローカル通知数やsnapshot復元のログ切詰めで変わらない', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const metadata = [];
    for (const localCount of [0, 2, 4, 7]) {
        const game = new GameManager(2);
        game.players[0].cards = [createCardByName('テレビ局')]; game.players[1].cards = [];
        game.players[1].coins = 10;
        game.rollDice(6);
        game.log = Array.from({ length: localCount }, () => ({ type: LOG_TYPES.SYSTEM, message: '🔌 端末ローカル通知' }));
        assert.strictEqual(game.resolveTV(1), true);
        metadata.push(JSON.parse(JSON.stringify(game.log.at(-1).coinResolution)));
    }
    assert.ok(metadata.every(value => JSON.stringify(value) === JSON.stringify(metadata[0])));
    assert.strictEqual(metadata[0].activation, 1);
    const game = new GameManager(2);
    game.players[0].cards = [createCardByName('スタジアム')];
    game.players[1].cards = [];
    game.log = Array.from({ length: 9 }, () => ({ type: LOG_TYPES.SYSTEM, message: '通知' }));
    game._processPurple(game.players[0], 0, 6);
    assert.strictEqual(game.log.at(-1).coinResolution.activation, 0, '所有カードordinalを使用する');
});

runTest('大収益の強調は確定した手番プレイヤーの施設純増だけを示す', () => {
    const receipt = {
        actorIndex: 0, turnContextKnown: true, important: [], dice: { values: [5], base: 5 },
        activations: [], balances: [{ index: 0, name: '街<&>', income: 10, payment: 4, facilityNet: 6 }],
        participantNames: ['街<&>'], unparsed: [], incomplete: false, omittedActivations: 0,
    };
    const before = JSON.stringify(receipt);
    const html = UiTurnReceipt.buildHtml(receipt, escape, { emphasizeIncome: true });
    assert.ok(html.includes('cardboard-income-spotlight'));
    assert.ok(html.includes('施設の収支プラス6コイン'));
    assert.ok(html.includes('街&lt;&amp;&gt;'));
    assert.ok(html.includes('>+6<span>コイン</span>'));
    assert.ok(!html.includes('>+10<span>'));
    assert.strictEqual(UiTurnReceipt.buildHtml(receipt, escape, { emphasizeIncome: true }), html);
    assert.strictEqual(JSON.stringify(receipt), before);
    for (const changed of [
        { incomplete: true }, { turnContextKnown: false }, { actorIndex: 1 },
        { balances: [{ ...receipt.balances[0], facilityNet: 4 }] },
        { balances: [{ ...receipt.balances[0], facilityNet: -6 }] },
    ]) assert.ok(!UiTurnReceipt.buildHtml({ ...receipt, ...changed }, escape, { emphasizeIncome: true }).includes('cardboard-income-spotlight'));
    assert.ok(!UiTurnReceipt.buildHtml(receipt, escape).includes('cardboard-income-spotlight'));
});


runTest('建設だけの通知は空の収支ラベルを追加しない', () => {
    const receipt = { ...project([]), important: [{ kind: 'landmark', message: '駅が完成' }] };
    const before = JSON.stringify(receipt);
    const html = UiTurnReceipt.buildHtml(receipt, escape);
    assert.ok(html.includes('駅が完成'));
    assert.ok(!html.includes('plaza-receipt-totals'));
    assert.ok(html.includes('<summary>今回の出来事</summary>'));
    assert.strictEqual(JSON.stringify(receipt), before);
});

runTest('同名4人の赤青緑は確定座席と実額から施設収支を復元し旧文字ログだけは未集計にする', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const validation = require('../js/savedGameValidation');
    for (const initialCoins of [30, 1, 0]) {
        const game = new GameManager(4);
        game.currentPlayerIndex = 0;
        game.players.forEach(player => {
            player.name = 'CPU（弱）';
            player.coins = initialCoins;
            player.cards = ['コーン畑', 'パン屋', 'カフェ', 'カフェ'].map(name => createCardByName(name));
        });
        const before = game.players.map(player => player.coins);
        game.rollDice(3);
        const options = { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES };
        const receipt = UiTurnEvents.project(game.log, options);
        const delta = Array.from(game.players, (player, index) => player.coins - before[index]);
        assert.deepStrictEqual(Array.from(game.players, (_, index) => receipt.balances.find(balance => balance.index === index)?.facilityNet || 0), delta);
        assert.strictEqual(receipt.incomplete, false);
        const amounts = game.log.filter(log => log.coinResolution);
        assert.strictEqual(amounts.length, 11, '赤6・青4・緑1の全実額ログ');
        for (const log of amounts) {
            const resolution = log.coinResolution;
            assert.strictEqual(game.players[resolution.owner].cards[resolution.activation].name, resolution.subject);
            assert.ok(resolution.transfers.every(transfer => Number.isSafeInteger(transfer.amount) && transfer.amount >= 0));
        }
        for (const owner of [1, 2, 3]) {
            assert.deepStrictEqual(Array.from(amounts.filter(log => log.coinResolution.owner === owner && log.coinResolution.subject === 'カフェ'),
                log => log.coinResolution.activation), [2, 3]);
        }
        if (initialCoins === 0) assert.strictEqual(amounts.filter(log => log.coinResolution.subject === 'カフェ')
            .every(log => log.coinResolution.transfers[0].amount === 0), true);
        const normalized = validation.normalizeSavedLog(JSON.parse(JSON.stringify(game.log)));
        const restored = UiTurnEvents.project(normalized, options);
        assert.deepStrictEqual(Array.from(game.players, (_, index) => restored.balances.find(balance => balance.index === index)?.facilityNet || 0), delta);
        assert.strictEqual(restored.incomplete, false);
        const legacy = game.log.map(({ coinResolution, ...log }) => log);
        assert.strictEqual(UiTurnEvents.project(legacy, options).incomplete, true,
            '同名旧ログの曖昧さを座席推定で隠さない');
    }
});

runTest('休業を除いた所有ordinalとワイナリーの休業前実収入をmetadataへ保存する', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(4);
    game.currentPlayerIndex = 0;
    game.players.forEach(player => { player.name = '同名'; player.coins = 30; player.cards = []; });
    const actor = game.players[0];
    actor.cards = ['パン屋', 'ワイナリー', 'ワイナリー', 'ブドウ園'].map(name => createCardByName(name));
    actor.makeDormant(actor.cards[1]);
    const before = actor.coins;
    game.rollDice(9);
    const winery = game.log.filter(log => log.coinResolution?.subject === 'ワイナリー');
    assert.strictEqual(winery.length, 1, 'この出目で復帰した休業カードは発動しない');
    assert.strictEqual(winery[0].coinResolution.activation, 2, '稼働カードの元所有順を保持');
    assert.strictEqual(winery[0].coinResolution.owner, 0);
    assert.strictEqual(winery[0].coinResolution.transfers[0].amount, actor.coins - before);
    assert.strictEqual(actor.isDormant(actor.cards[2]), true);
    const receipt = UiTurnEvents.project(game.log, { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES });
    assert.strictEqual(receipt.balances[0].facilityNet, actor.coins - before);
    assert.strictEqual(receipt.incomplete, false);
});

runTest('typed森林6枚と他席2枚ずつはcompactだけ所有者ごとに合算し詳細12回を保持する', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(4);
    game.currentPlayerIndex = 0;
    game.players.forEach((player, index) => {
        player.name = `街${index + 1}`;
        player.coins = 30;
        player.cards = Array.from({ length: index ? 2 : 6 }, () => createCardByName('森林'));
    });
    game.rollDice(5);
    const receipt = UiTurnEvents.project(game.log, { players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES });
    assert.strictEqual(receipt.activations.length, 12);
    assert.deepStrictEqual(Array.from(receipt.balances, balance => balance.facilityNet), [6, 2, 2, 2]);
    const original = JSON.stringify(receipt);
    const html = UiTurnReceipt.buildHtml(receipt, escape);
    const compact = html.match(/<p class="plaza-receipt-featured">([\s\S]*?)<\/p>/u)[1];
    assert.ok(compact.includes('施設発動12回'));
    assert.strictEqual((compact.match(/class="plaza-receipt-transfer"/gu) || []).length, 3);
    for (const [seat, amount] of [[1, 6], [2, 2], [3, 2]]) {
        assert.ok(compact.includes(`<strong>席${seat}・森林</strong> 銀行 → 席${seat} <b>+${amount}コイン</b>（${amount}回）`));
    }
    assert.ok(!compact.includes('席4・森林'), 'first3は所有者順の3groups');
    assert.strictEqual((html.match(/class="plaza-receipt-activation"/gu) || []).length, 12);
    assert.ok(html.includes('街4：受け取り2 / 支払い0（施設効果 +2）'));
    const watching = UiTurnReceipt.buildHtml(receipt, escape, { selfIndex: 3 });
    const summary = watching.split('<details')[0];
    assert.ok(summary.includes('施設発動12回'));
    assert.deepStrictEqual([...summary.matchAll(/data-activation-order="(\d+)"/gu)].map(match => match[1]), ['1', '7', '11']);
    assert.ok(summary.includes('<strong>席4・森林</strong> 銀行 → 席4 <b>+2コイン</b>（2回）'));
    assert.strictEqual(watching.split('<details')[1], html.split('<details')[1]);
    for (const selfIndex of [null, -1, 4, '3', 0, 1, 2]) {
        assert.strictEqual(UiTurnReceipt.buildHtml(receipt, escape, { selfIndex }), html);
    }
    for (const context of [{ actorIndex: null }, { actorIndex: 3 }, { turnContextKnown: false }]) {
        const changed = { ...receipt, ...context };
        assert.strictEqual(UiTurnReceipt.buildHtml(changed, escape, { selfIndex: 3 }), UiTurnReceipt.buildHtml(changed, escape));
    }
    assert.strictEqual(JSON.stringify(receipt), original);
    // Reorder only the input sample to expose the fourth compact group without
    // changing the renderer's three-slot limit or the original detail order.
    const reordered = { ...receipt, activations: [...receipt.activations.filter(event => event.owner === 3),
        ...receipt.activations.filter(event => event.owner !== 3)] };
    assert.ok(UiTurnReceipt.buildHtml(reordered, escape).includes('<strong>席4・森林</strong> 銀行 → 席4 <b>+2コイン</b>（2回）'));
});

runTest('compact合算はlegacy件数と紫の共有activation数を変えずsafe integerを超えない', () => {
    const legacy = project([entry('dice', '🎲 5 が出ました'),
        ...Array.from({ length: 6 }, () => entry('gain', '🌾 あなたの街の森林発動 → +1コイン'))]);
    assert.ok(UiTurnReceipt.buildHtml(legacy, escape).includes('<b>+6コイン</b>（6件）'));
    const options = { players: [{ name: 'A', cards: [] }, { name: 'B', cards: [] }, { name: 'C', cards: [] }], turnPlayerIndex: 0, logTypes: types, cardNames: ['スタジアム'] };
    const typed = UiTurnEvents.project([entry('dice', '🎲 6 が出ました'),
        { type: types.SPECIAL, message: '紫の確定結果', coinResolution: { owner: 0, subject: 'スタジアム', activation: 0,
            transfers: [{ from: 1, to: 0, amount: 2 }, { from: 2, to: 0, amount: 2 }] } }], options);
    const html = UiTurnReceipt.buildHtml(typed, escape);
    assert.ok(html.includes('施設発動1回'));
    assert.ok(!html.includes('施設発動2回'));
    assert.strictEqual((html.match(/class="plaza-receipt-activation"/gu) || []).length, 2);
    const paying = UiTurnReceipt.buildHtml(typed, escape, { selfIndex: 2 });
    assert.ok(paying.includes('施設発動1回'));
    assert.ok(paying.includes('席3 → 席1 <b>→2コイン</b>'));
    assert.strictEqual(paying.split('<details')[1], html.split('<details')[1]);
    const noPayment = { ...typed, activations: [typed.activations[0], { ...typed.activations[1], amount: 0 }] };
    assert.strictEqual(UiTurnReceipt.buildHtml(noPayment, escape, { selfIndex: 2 }), UiTurnReceipt.buildHtml(noPayment, escape));
    const overflow = { ...typed, activations: [
        { ...typed.activations[0], amount: Number.MAX_SAFE_INTEGER, activation: 'large-1' },
        { ...typed.activations[0], amount: 1, activation: 'large-2' },
    ] };
    const overflowHtml = UiTurnReceipt.buildHtml(overflow, escape);
    assert.ok(overflowHtml.includes(`>→${Number.MAX_SAFE_INTEGER}コイン</b>`));
    assert.ok(!overflowHtml.includes(`${Number.MAX_SAFE_INTEGER + 1}コイン`));
    assert.ok(overflowHtml.includes('施設発動2回'));
});

runTest('10人の赤27施設とパン屋は上限1000のreceiptで0額を含む全28発動を保持する', () => {
    const { GameManager, createCardByName, LOG_TYPES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(10);
    game.currentPlayerIndex = 0;
    game.players.forEach((player, index) => {
        player.name = `街${index + 1}`;
        player.coins = index ? 30 : 5;
        player.cards = Array.from({ length: index ? 3 : 1 }, () => createCardByName(index ? 'カフェ' : 'パン屋'));
    });
    const before = Array.from(game.players, player => player.coins);
    game.rollDice(3);
    const receipt = UiTurnEvents.project(game.log, { players: game.players, turnPlayerIndex: 0,
        logTypes: LOG_TYPES, maxActivations: 1000 });
    const net = Array.from(game.players, (player, index) => player.coins - before[index]);
    assert.deepStrictEqual(net, [-4, 0, 0, 0, 0, 0, 0, 0, 2, 3]);
    assert.strictEqual(receipt.activations.length, 28);
    assert.strictEqual(receipt.omittedActivations, 0);
    assert.strictEqual(receipt.incomplete, false);
    assert.deepStrictEqual(Array.from(game.players, (_, index) => receipt.balances.find(balance => balance.index === index)?.facilityNet || 0), net);
    const streetTwo = receipt.activations.filter(event => event.owner === 1 && event.subject === 'カフェ');
    assert.strictEqual(streetTwo.length, 3);
    assert.ok(streetTwo.every(event => event.from === 0 && event.to === 1 && event.amount === 0));
    const html = UiTurnReceipt.buildHtml(receipt, escape);
    assert.ok(html.includes('施設発動28回'));
    assert.strictEqual((html.match(/class="plaza-receipt-activation"/gu) || []).length, 28);
    assert.ok(html.includes('街1 → 街2：街2のカフェ 0コイン'));
    assert.ok(html.includes('街1：受け取り1 / 支払い5（施設効果 -4）'));
    assert.ok(html.includes('街10：受け取り3 / 支払い0（施設効果 +3）'));
    assert.ok(html.includes('街9：受け取り2 / 支払い0（施設効果 +2）'));
    const compact = html.match(/<p class="plaza-receipt-featured">([\s\S]*?)<\/p>/u)[1];
    assert.ok(compact.includes('<strong>席10・カフェ</strong> 席1 → 席10 <b>→3コイン</b>（3回）'));
    assert.ok(compact.includes('<strong>席9・カフェ</strong> 席1 → 席9 <b>→2コイン</b>（3回）'));
});

runTest('同名の相手も確認済み収支と席の組み合わせで判別できる', () => {
    const html = UiTurnReceipt.buildHtml({
        important: [], dice: null, participantNames: ['街', '街'], unparsed: [], activations: [],
        balances: [{ name: '街', index: 0, income: 2, payment: 0 }, { name: '街', index: 1, income: 0, payment: 2 }],
        omittedActivations: 0, incomplete: false, unparsedCount: 0,
    }, String);
    assert.ok(html.includes('data-seat-label="席1・" aria-label="席1・街、今回の収支 プラス2コイン"'));
    assert.ok(html.includes('data-seat-label="席2・" aria-label="席2・街、今回の収支 マイナス2コイン"'));
});

runTest('同名の施設所有者と送金相手を内訳・読み上げ・収入強調で区別する', () => {
    const receipt = {
        important: [], dice: null, unparsed: [], actorIndex: 2,
        activations: [{ from: 0, to: 2, subject: 'カフェ', amount: 5, facility: true, owner: 2 }],
        balances: [
            { name: '<街>', index: 2, income: 5, payment: 0, facilityNet: 5 },
            { name: '<街>', index: 0, income: 0, payment: 5, facilityNet: -5 },
        ],
    };
    for (const participantNames of [['<街>', '別の街', '<街>'], undefined]) {
        const html = UiTurnReceipt.buildHtml({ ...receipt, participantNames }, escape, { emphasizeIncome: true });
        assert.ok(html.includes('席3 · &lt;街&gt;：受け取り5 / 支払い0'));
        assert.ok(html.includes('席1 · &lt;街&gt; → 席3 · &lt;街&gt;：席3 · &lt;街&gt;のカフェ'));
        assert.ok(html.includes('aria-label="席3 · &lt;街&gt;のカフェ。席1 · &lt;街&gt;から席3 · &lt;街&gt;へ移動、5コイン"'));
        assert.ok(html.includes('aria-label="席3 · &lt;街&gt;、施設の収支プラス5コイン"'));
    }
});

runTest('手番の見せ場は確定した施設収支で所持金を逆転したときだけ示す', () => {
    const { GameManager, createCardByName, GAME_PHASES, LOG_TYPES, Player } = require('./helpers/runtime-loaders').loadGameRuntime();
    for (const [mine, theirs, expected] of [[3, 8, '所持金逆転'], [3, 13, '大収入'], [8, 8, '大収入']]) {
        const game = new GameManager(2);
        const player = game.currentPlayer();
        player.cards = [createCardByName('テレビ局')];
        player.coins = mine;
        game.players[1].coins = theirs;
        game.rollDice(6);
        const projectTurn = () => UiTurnEvents.project(game.log, {
            players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES, cardNames: ['テレビ局'],
        });
        const label = receipt => UiTurnReceipt.momentLabel(receipt, game, GAME_PHASES.BUILD, Player.landmarkCost);
        assert.strictEqual(label(projectTurn()), '');
        game.resolveTV(1);
        const receipt = projectTurn();
        assert.strictEqual(label(receipt), expected);
        const extra = { ...receipt, important: [{ kind: 'extra-turn', message: '🎡 遊園地効果！ゾロ目でもう一度ターン' }] };
        const html = UiTurnReceipt.buildHtml(extra, escape, { emphasizeIncome: true, moment: label(extra) });
        assert.ok(html.includes('遊園地効果'));
        assert.strictEqual(html.split(expected).length, 2);
        for (const changed of [{ actorIndex: 1 }, { incomplete: true }, { omittedActivations: 1 },
            { activations: [{ amount: 5 }] }, { turnContextKnown: false }]) {
            assert.strictEqual(label({ ...receipt, ...changed }), '');
        }
        game.builtThisTurn = true;
        assert.strictEqual(label(receipt), '');
    }
});

runTest('最後の目標は今回の収入で初めて建設可能になったときだけ示す', () => {
    const { GameManager, createCardByName, GAME_PHASES, LOG_TYPES, Player } = require('./helpers/runtime-loaders').loadGameRuntime();
    for (const coins of [2, 3, 4]) {
        const game = new GameManager(2);
        game.enabledLandmarks = new Set(['駅']);
        game.currentPlayer().coins = coins;
        game.currentPlayer().cards = [createCardByName('麦畑')];
        game.rollDice(1);
        const receipt = UiTurnEvents.project(game.log, {
            players: game.players, turnPlayerIndex: 0, logTypes: LOG_TYPES, cardNames: ['麦畑'],
        });
        assert.strictEqual(UiTurnReceipt.momentLabel(receipt, game, GAME_PHASES.BUILD, Player.landmarkCost),
            coins === 3 ? '最後の1棟へ' : '');
    }
});

runTest('テレビ局の対象は同名でも確定した送金元から見出しと内訳に表示する', () => {
    const message = '📺 街から5コイン奪いました';
    const entry = { type: types.SPECIAL, message, coinResolution: {
        owner: 0, subject: 'テレビ局', activation: 0, transfers: [{ from: 1, to: 0, amount: 5 }],
    } };
    const options = { players: [{ name: '街' }, { name: '街' }], cardNames: ['テレビ局'], turnPlayerIndex: 0, display };
    const render = log => UiTurnReceipt.buildHtml(UiTurnEvents.project([log], options), escape);
    assert.strictEqual(render(entry).split('📺 席2 · 街から5コイン奪いました').length - 1, 2);
    assert.ok(render({ type: types.SPECIAL, message }).includes(message));
    assert.ok(render({ ...entry, message: '📺 街から3コイン奪いました' }).includes('📺 街から3コイン奪いました'));
    assert.strictEqual(entry.message, message);
});

runTest('市場は自席の収支と港の出目を示し、収支未確定や不足をゼロと区別する', () => {
    const event = { turnContextKnown: true, dice: { base: 10, effective: 12, harbor: true },
        balances: [{ index: 1, income: 4, payment: 1 }, { index: 2, income: 0, payment: 2 }] };
    assert.deepStrictEqual(UiTurnReceipt.marketResult(event, 1), { roll: '出目 10→12', income: '収支 +3' });
    assert.strictEqual(UiTurnReceipt.marketResult(event, 0).income, '収支 0');
    assert.strictEqual(UiTurnReceipt.marketResult(event, 2).income, '収支 -2');
    assert.strictEqual(UiTurnReceipt.marketResult(event, null).income, '');
    assert.strictEqual(UiTurnReceipt.marketResult(event, 1, '振り直し').income, '収支未確定');
    assert.strictEqual(UiTurnReceipt.marketResult({ ...event, incomplete: true }, 1).income, '収支は内訳へ');
    assert.strictEqual(UiTurnReceipt.marketResult({}, 1).roll, '');
});

runTest('市場の読み上げは本人に確定した収支だけをまとめ、保留や次の手番に持ち越さない', () => {
    const receipt = { turnContextKnown: true, dice: { base: 1 }, activations: [
        { facility: true, subject: '麦畑', from: null, to: 0, amount: 1 },
        { facility: true, subject: '麦畑', from: null, to: 0, amount: 2 },
        { facility: true, subject: '麦畑', from: null, to: 1, amount: 5 },
        { facility: true, subject: 'カフェ', from: 0, to: 1, amount: 1 },
    ] };
    const describe = UiTurnReceipt.marketIncomeReason;
    assert.strictEqual(describe(receipt, 0), '麦畑で収入3コイン、カフェで支払い1コイン');
    assert.strictEqual(describe(receipt, 1), '麦畑で収入5コイン、カフェで収入1コイン');
    assert.strictEqual(describe(receipt, 2), '');
    assert.strictEqual(describe(receipt, 0, '振り直し'), '');
    for (const state of [{ dice: null }, { turnContextKnown: false }, { incomplete: true }, { omittedActivations: 1 }]) {
        assert.strictEqual(describe({ ...receipt, ...state }, 0), '');
    }
});

runTest('収支ゼロでも貸金業への返済と役所の収入をどちらも読み上げる', () => {
    const receipt = project([
        entry('dice', '🎲 5 が出ました'),
        entry('lose', '💳 貸金業×1：1コイン支払い'),
        entry('gain', '🏛️ 役所効果 → +1コイン'),
    ], { cardNames: ['貸金業'] });
    assert.strictEqual(UiTurnReceipt.marketResult(receipt, 0).income, '収支 0');
    assert.strictEqual(UiTurnReceipt.marketIncomeReason(receipt, 0), '貸金業で支払い1コイン、役所で収入1コイン');
});
