const assert = require('assert');
const UiLogDisplay = require('../js/uiLogDisplay');

const logTypes = {
    DICE: 'dice',
    GAIN: 'gain',
    LOSE: 'lose',
    BUILD: 'build',
    SPECIAL: 'special',
    SYSTEM: 'system',
    ERROR: 'error',
};
const display = UiLogDisplay.makeLogTypeDisplay(logTypes);

assert.deepStrictEqual(UiLogDisplay.classifyLogEntry({ type: 'gain' }, display), {
    cls: 'log-gain',
    label: '収入',
});
assert.deepStrictEqual(UiLogDisplay.classifyLogEntry({ type: 'unknown' }, display), {
    cls: 'log-system',
    label: '進行',
});
assert.ok(Object.isFrozen(display));
assert.ok(Object.isFrozen(display.gain));

assert.deepStrictEqual(UiLogDisplay.extractLogDetails({
    message: '🌾 Aliceの麦畑発動 +2コイン',
}), {
    actor: 'Alice',
    target: '',
    amount: '+2',
    subject: '麦畑',
});
assert.deepStrictEqual(UiLogDisplay.extractLogDetails({
    message: '📺 AliceからBobに5コイン',
}), {
    actor: 'Alice',
    target: 'Bob',
    amount: '5',
    subject: 'AliceからBobに5コイン',
});
assert.deepStrictEqual(UiLogDisplay.extractLogDetails({
    message: '🔄 麦畑 ⇔ Aliceの牧場 を交換しました',
}, { turnPlayerName: 'Bob' }), {
    actor: 'Bob', target: 'Alice', subject: '麦畑 ⇔ 牧場', amount: '',
});
assert.deepStrictEqual(UiLogDisplay.extractLogDetails(null), {
    actor: '',
    target: '',
    amount: '',
    subject: '',
});

console.log('ui log display tests passed');

const escapeHtml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const entries = [
    { type: 'gain', message: '<old>' },
    '__SEP__',
    { type: 'build', message: 'latest & safe' },
];
assert.strictEqual(UiLogDisplay.buildLogEntriesHtml(entries, display, escapeHtml),
    '<div class="log-item log-gain">&lt;old&gt;</div>' +
    '<div class="log-separator"></div>' +
    '<div class="log-item log-build log-latest">latest &amp; safe</div>'
);

assert.strictEqual(
    UiLogDisplay.buildLogSummaryHtml([], display, escapeHtml),
    '<span class="log-chip">ログはまだありません</span>'
);
assert.match(UiLogDisplay.buildLogSummaryHtml([
    { type: 'lose', message: '💳 貸金業×1：2コイン支払い' },
], display, escapeHtml), />-2コイン<\/span>/);
for (const message of ['💻 ITベンチャー：1コイン積立しますか？（現在3コイン積立中）', '🌳 公園発動 → 全員4コインに均等分配']) {
    assert.doesNotMatch(UiLogDisplay.buildLogSummaryHtml([{ type: 'special', message }], display, escapeHtml), /コイン変動/);
}
assert.match(UiLogDisplay.buildLogSummaryHtml([
    { type: 'special', message: '💻 ITベンチャー発動 → 積立2コイン × 3人 → +6コイン' },
], display, escapeHtml), />\+6コイン<\/span>/);
assert.doesNotMatch(UiLogDisplay.buildLogSummaryHtml([
    { type: 'system', message: '👤 +5コインのターン' },
], display, escapeHtml), /コイン変動/);
for (const [type, subject, message, delta] of [
    ['special', 'テレビ局', '📺 Bobから5コイン奪いました', '+5'],
    ['lose', 'カフェ', '💸 Bobのカフェ発動 → 5コイン獲得', '-5'],
]) {
    const payment = type === 'lose';
    const coinResolution = { subject, transfers: [{ from: payment ? 0 : 1, to: payment ? 1 : 0, amount: 5 }] };
    const html = UiLogDisplay.buildLogSummaryHtml([{ type, message, coinResolution }], display, escapeHtml,
        { players: [{ name: 'Alice' }, { name: 'Bob' }] });
    for (const text of ['Alice', 'Bob', subject, delta + 'コイン']) assert.ok(html.includes('>' + text + '</span>'), text);
}
const exchangeButton = UiLogDisplay.buildLogEntriesHtml([
    { type: 'special', message: '🔄 麦畑 ⇔ Aliceの牧場 を交換しました' },
], display, escapeHtml);
assert.match(exchangeButton, /data-target-name="Alice" data-card-name="麦畑"/);
const summary = UiLogDisplay.buildLogSummaryHtml([{
    type: 'gain',
    message: '🌾 Aliceの麦畑発動 +2コイン',
}], display, escapeHtml);
assert.strictEqual(summary,
    '<span class="log-chip highlight">最新: 🌾 Aliceの麦畑発動 +2コイン</span>' +
    '<div class="log-detail-row">' +
    '<span class="log-detail-card"><span class="log-detail-label">主体</span><span class="log-detail-value">Alice</span></span>' +
    '<span class="log-detail-card"><span class="log-detail-label">対象カード</span><span class="log-detail-value">麦畑</span></span>' +
    '<span class="log-detail-card"><span class="log-detail-label">コイン変動</span><span class="log-detail-value">+2コイン</span></span>' +
    '</div><span class="log-chip">収入 1</span>'
);

for (const amount of ['+2', '-2', '0']) {
    const html = UiLogDisplay.buildLogSummaryHtml([
        { type: 'gain', message: `🌾 Aliceの麦畑発動 → ${amount}コイン` },
    ], display, escapeHtml);
    const expected = amount === '0' ? '+0' : amount;
    assert.ok(html.includes(`>${expected}コイン</span>`), amount);
    assert.ok(!html.includes('++'), amount);
}
for (const message of ['🏗️ 麦畑を建設！', '🏆 駅を建設！', '🔨 駅を取り壊して+8コイン']) {
    assert.strictEqual(UiLogDisplay.extractLogDetails({ message }).target, '', message);
    assert.ok(!UiLogDisplay.buildLogSummaryHtml([{ type: 'build', message }], display, escapeHtml)
        .includes('相手/対象'), message);
}
for (const [message, target] of [
    ['🚚 麦畑をAliceに渡して+4コイン', 'Alice'],
    ['🔄 麦畑 ⇔ Aliceの牧場 を交換しました', 'Alice'],
    ['📺 Aliceから5コイン奪いました', 'Alice'],
    ['📺 AliceからBobに5コイン', 'Bob'],
    ['📰 Aliceから5コイン', 'Alice'],
]) assert.strictEqual(UiLogDisplay.extractLogDetails({ message }).target, target, message);

assert.deepStrictEqual(UiLogDisplay.buildLogToggleView(true), {
    collapsed: true,
    iconText: '▶',
    ariaExpanded: 'false',
});
const expandedToggle = UiLogDisplay.buildLogToggleView(false);
assert.deepStrictEqual(expandedToggle, {
    collapsed: false,
    iconText: '▼',
    ariaExpanded: 'true',
});
assert.ok(Object.isFrozen(expandedToggle));

const firstHistory = UiLogDisplay.updateLogHistory([], 0, [
    { type: 'dice', message: 'first' },
    { type: 'gain', message: 'second' },
]);
assert.deepStrictEqual(firstHistory, {
    entries: [
        { type: 'dice', message: 'first' },
        { type: 'gain', message: 'second' },
    ],
    currentLength: 2,
    entryCount: 2,
});
assert.ok(Object.isFrozen(firstHistory));
assert.ok(Object.isFrozen(firstHistory.entries));

const resetHistory = UiLogDisplay.updateLogHistory(
    firstHistory.entries,
    firstHistory.currentLength,
    [{ type: 'build', message: 'new turn' }]
);
assert.deepStrictEqual(resetHistory.entries, [
    { type: 'dice', message: 'first' },
    { type: 'gain', message: 'second' },
    '__SEP__',
    { type: 'build', message: 'new turn' },
]);

const rerollHistory = UiLogDisplay.updateLogHistory(
    firstHistory.entries,
    firstHistory.currentLength + 3,
    [
        { type: 'dice', message: '🎲 4+4=8' },
        { type: 'dice', message: '📡 reroll: 4+4=8 → 4+4=8' },
    ]
);
assert.deepStrictEqual(rerollHistory.entries, [
    { type: 'dice', message: 'first' },
    { type: 'gain', message: 'second' },
    { type: 'dice', message: '🎲 4+4=8' },
    { type: 'dice', message: '📡 reroll: 4+4=8 → 4+4=8' },
]);

const boundedHistory = UiLogDisplay.updateLogHistory(
    ['__SEP__', { message: 'old' }, '__SEP__'],
    3,
    [{ message: 'new' }],
    2
);
assert.deepStrictEqual(boundedHistory.entries, [{ message: 'new' }]);
assert.strictEqual(boundedHistory.entryCount, 1);


const sourceHistoryEntries = [{ type: 'dice', message: 'first' }];
const historyController = UiLogDisplay.createHistoryController({
    entries: sourceHistoryEntries,
    currentLength: 1,
    maxEntries: 3,
});
sourceHistoryEntries.push({ type: 'gain', message: 'external' });
assert.deepStrictEqual(historyController.snapshot(), {
    entries: [{ type: 'dice', message: 'first' }],
    currentLength: 1,
    entryCount: 1,
});
const appendedControllerHistory = historyController.append([
    { type: 'dice', message: 'first' },
    { type: 'gain', message: 'second' },
]);
assert.deepStrictEqual(appendedControllerHistory, {
    entries: [
        { type: 'dice', message: 'first' },
        { type: 'gain', message: 'second' },
    ],
    currentLength: 2,
    entryCount: 2,
});
assert.notStrictEqual(historyController.snapshot().entries, historyController.snapshot().entries);
assert.ok(Object.isFrozen(historyController));
assert.ok(Object.isFrozen(appendedControllerHistory));
assert.ok(Object.isFrozen(appendedControllerHistory.entries));
assert.deepStrictEqual(historyController.reset(), {
    entries: [], currentLength: 0, entryCount: 0,
});

const relatedHtml = UiLogDisplay.buildLogEntriesHtml([
    { type: 'build', message: '🏗️ パン屋を建設！' },
], UiLogDisplay.makeLogTypeDisplay({ BUILD: 'build' }), value => String(value)
    .replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
assert.match(relatedHtml, /data-ui-action="highlightLogEntry"/);
assert.match(relatedHtml, /data-player-name=""/);
assert.match(relatedHtml, /data-card-name="パン屋"/);
assert.match(relatedHtml, /data-log-message="🏗️ パン屋を建設！"/);
const sunsetRelatedHtml = UiLogDisplay.buildLogEntriesHtml([
    { type: 'system', message: '👤 Aliceのターン' },
    { type: 'build', message: '🏗️ パン屋を建設！' },
], display, escapeHtml, { stripLeadingEmoji: true, useSunsetIcons: true });
assert.match(sunsetRelatedHtml, /<span>Aliceのターン<\/span><\/button>/);
assert.match(sunsetRelatedHtml, /data-log-message="🏗️ パン屋を建設！"/);
assert.match(sunsetRelatedHtml, /aria-label="関連する盤面を表示: パン屋を建設！"/);
assert.match(sunsetRelatedHtml, /icons\/interface-ui\.svg#log/);
assert.match(sunsetRelatedHtml, /icons\/interface-ui\.svg#build/);
assert.match(sunsetRelatedHtml, /<span>パン屋を建設！<\/span><\/button>/);
const sunsetSummary = UiLogDisplay.buildLogSummaryHtml([
    { type: 'system', message: '👤 Aliceのターン' },
], display, escapeHtml, { stripLeadingEmoji: true });
assert.match(sunsetSummary, /最新: Aliceのターン/);
assert.doesNotMatch(sunsetSummary, /👤/);
assert.match(relatedHtml, /aria-label="関連する盤面を表示:/);

const coinEntries = [
    { type: 'lose', message: '💸 Bobのカフェ発動 → 2コイン獲得' },
    { type: 'lose', message: '💸 Bobのカフェ発動 → 1コイン獲得' },
    { type: 'gain', message: '🌾 Aliceの麦畑発動 → +2コイン' },
    { type: 'gain', message: '🌾 Aliceの麦畑発動 → +2コイン' },
    { type: 'gain', message: '🌾 Bobの麦畑発動 → +2コイン' },
];
const coinSource = JSON.stringify(coinEntries);
const coinOptions = { turnPlayerName: 'Alice', players: [{ name: 'Alice' }, { name: 'Bob' }] };
const grouped = UiLogDisplay.groupCoinEvents(coinEntries, display, coinOptions);
assert.strictEqual(grouped.length, 3);
assert.match(grouped[0].message, /Bobのカフェ.*3コイン支払い（2回）/);
assert.match(grouped[1].message, /Aliceの麦畑.*\+4コイン（2回）/);
assert.strictEqual(grouped[2].message, coinEntries[4].message);
assert.deepStrictEqual(UiLogDisplay.turnCoinSummary(coinEntries, display, coinOptions), {
    actor: 'Alice', income: 4, payment: 3, net: 1,
});
assert.strictEqual(JSON.stringify(coinEntries), coinSource);
const recentCoins = UiLogDisplay.buildRecentEventsHtml(coinEntries, coinEntries, display, escapeHtml, coinOptions);
assert.match(recentCoins, /収入4 \/ 支払い3 \/ \+1コイン/);
assert.match(recentCoins, /カフェ/);
assert.match(recentCoins, /麦畑/);
assert.strictEqual(UiLogDisplay.groupCoinEvents([
    coinEntries[2], '__SEP__', coinEntries[3],
], display).length, 3);
assert.strictEqual(UiLogDisplay.groupCoinEvents([
    coinEntries[2], { type: 'build', message: '🏗️ 牧場を建設！' }, coinEntries[3],
], display).length, 3);
assert.strictEqual(UiLogDisplay.turnCoinSummary(coinEntries, display, {
    turnPlayerName: 'CPU', players: [{ name: 'CPU' }, { name: 'CPU' }],
}), null);
assert.strictEqual(UiLogDisplay.coinEvent({
    type: 'gain', message: '🐟 Aliceのマグロ漁船発動 → 🎲4+5=9コイン',
}, display, coinOptions).amount, 9);

const actorHistory = [
    { type: 'system', message: '👤 CPU普通・2のターン' },
    { type: 'dice', message: '🚉 駅：1個か2個か選んでください' },
    { type: 'dice', message: '🎲 5 が出ました' },
    { type: 'build', message: '🏗️ 寿司屋を建設！' },
    { type: 'system', message: '👤 あなたのターン' },
];
const actorOptions = { players: [{ name: 'CPU普通・2' }, { name: 'あなた' }],
    turnPlayerName: 'あなた', stripLeadingEmoji: true };
const actorSource = JSON.stringify(actorHistory);
const actorRecent = UiLogDisplay.buildRecentEventsHtml(actorHistory, [], display, escapeHtml, actorOptions);
assert.match(actorRecent, /CPU普通・2: 寿司屋を建設！/);
assert.match(actorRecent, /CPU普通・2: 5 が出ました/);
assert.doesNotMatch(actorRecent, /あなた: 寿司屋/);
assert.strictEqual(JSON.stringify(actorHistory), actorSource);
const actorProjection = UiLogDisplay.projectHistoryActors([
    ...actorHistory, { type: 'dice', message: '🎲 2 が出ました' },
    { type: 'dice', message: '📡 振り直し → 3 が出ました' },
    '__SEP__', { type: 'build', message: '🏗️ 牧場を建設！' },
], display, actorOptions);
assert.strictEqual(actorProjection[5].turnActor, 'あなた');
assert.strictEqual(actorProjection[6].turnActor, 'あなた');
assert.strictEqual(actorProjection[8].turnActor, undefined);
assert.strictEqual(UiLogDisplay.projectHistoryActors([
    { type: 'dice', message: '📡 振り直し → 3 が出ました' },
], display, actorOptions)[0].turnActor, undefined);
assert.strictEqual(UiLogDisplay.projectHistoryActors([
    { type: 'system', message: '👤 CPUのターン' },
    { type: 'build', message: '🏗️ 牧場を建設！' },
], display, { players: [{ name: 'CPU' }, { name: 'CPU' }] })[1].turnActor, undefined);

const greenHistory = [
    { type: 'system', message: '👤 CPU普通・2のターン' },
    { type: 'gain', message: '🏪 パン屋発動 → +1コイン' },
    { type: 'gain', message: '🏪 パン屋発動 → +1コイン' },
    { type: 'lose', message: '💸 あなたのカフェ発動 → 2コイン獲得' },
    { type: 'gain', message: '🌾 あなたの麦畑発動 → +1コイン' },
    { type: 'system', message: '👤 あなたのターン' },
    { type: 'gain', message: '🏪 パン屋発動 → +3コイン' },
];
const greenSource = JSON.stringify(greenHistory);
const greenGrouped = UiLogDisplay.groupCoinEvents(
    UiLogDisplay.projectHistoryActors(greenHistory, display, actorOptions), display,
    { ...actorOptions, turnPlayerName: '' });
assert.strictEqual(greenGrouped[1].coinEvent.actor, 'CPU普通・2');
assert.match(greenGrouped[1].message, /CPU普通・2のパン屋.*\+2コイン（2回）/);
assert.strictEqual(greenGrouped[2].coinEvent.actor, 'あなた');
assert.strictEqual(greenGrouped[2].coinEvent.transfer, true);
assert.strictEqual(greenGrouped[3].coinEvent.actor, 'あなた');
assert.strictEqual(greenGrouped[5].coinEvent.actor, 'あなた');
assert.strictEqual(JSON.stringify(greenHistory), greenSource);

const repeatEntries = [
    { type: 'system', message: '👤 CPU普通・2のターン' },
    { type: 'dice', message: '🎲 3+3=6 が出ました' },
    '__SEP__',
    { type: 'system', message: '🎡 遊園地効果！ゾロ目でもう一度ターン' },
    { type: 'gain', message: '🏪 パン屋発動 → +1コイン' },
    { type: 'build', message: '🏗️ 寿司屋を建設！' },
];
const repeatSource = JSON.stringify(repeatEntries);
const repeatProjection = UiLogDisplay.projectHistoryActors(repeatEntries, display, actorOptions);
assert.strictEqual(repeatProjection[4].turnActor, 'CPU普通・2');
assert.strictEqual(repeatProjection[5].turnActor, 'CPU普通・2');
assert.strictEqual(JSON.stringify(repeatEntries), repeatSource);
assert.match(UiLogDisplay.buildRecentEventsHtml(repeatEntries, [], display, escapeHtml,
    actorOptions), /CPU普通・2: 寿司屋を建設！/);
for (const history of [
    repeatEntries.slice(2),
    [repeatEntries[0], '__SEP__', repeatEntries[4], repeatEntries[3], repeatEntries[5]],
    [repeatEntries[0], '__SEP__', '__SEP__', repeatEntries[3], repeatEntries[5]],
    [{ type: 'system', message: '👤 CPUのターン' }, '__SEP__', repeatEntries[3], repeatEntries[5]],
]) {
    const projection = UiLogDisplay.projectHistoryActors(history, display,
        { players: [...actorOptions.players, { name: 'CPU' }, { name: 'CPU' }] });
    assert.strictEqual(projection.at(-1).turnActor, undefined);
}

const stationHistory = UiLogDisplay.createHistoryController();
stationHistory.append([
    actorHistory[0], { type: 'dice', message: '🎲 5 が出ました' },
    { type: 'system', message: '電波塔で振り直しますか？' },
]);
stationHistory.append([{ type: 'dice', message: '🚉 駅：1個か2個か選んでください' }]);
const stationReset = stationHistory.snapshot();
assert.strictEqual(UiLogDisplay.projectHistoryActors(stationReset.entries, display,
    actorOptions).at(-1).turnActor, undefined);
const rerolledLog = [
    { type: 'dice', message: '🚉 駅：1個か2個か選んでください' },
    { type: 'dice', message: '🎲 3 が出ました' },
    { type: 'dice', message: '📡 電波塔で振り直し: 5 → 3' },
    { type: 'build', message: '🏗️ パン屋を建設！' },
    { type: 'gain', message: '🏪 パン屋発動 → +1コイン' },
];
const stationResult = stationHistory.append(rerolledLog);
const stationSource = JSON.stringify(stationResult.entries);
const stationActors = UiLogDisplay.projectHistoryActors(stationResult.entries, display, actorOptions);
for (const entry of stationActors.slice(-5)) assert.strictEqual(entry.turnActor, 'CPU普通・2');
assert.strictEqual(JSON.stringify(stationResult.entries), stationSource);
assert.strictEqual(UiLogDisplay.projectHistoryActors(rerolledLog, display, actorOptions)
    .at(-1).turnActor, undefined);
const conflictingReroll = UiLogDisplay.projectHistoryActors([
    actorHistory[0], '__SEP__', ...rerolledLog, actorHistory[4],
], display, actorOptions);
assert.strictEqual(conflictingReroll[2].turnActor, undefined);

for (const type of ['gain', 'lose']) {
    const prefixEntry = { type, message: '🌾 街の主の麦畑発動 → +2コイン' };
    const prefixOptions = { players: [{ name: '街' }, { name: '街の主' }], turnPlayerName: '街' };
    const preciseEvent = UiLogDisplay.coinEvent(prefixEntry, display, prefixOptions);
    assert.strictEqual(preciseEvent.actor, '街の主');
    assert.strictEqual(preciseEvent.subject, '麦畑');
    assert.strictEqual(preciseEvent.transfer, type === 'lose');
    const ambiguousEvent = UiLogDisplay.coinEvent(prefixEntry, display, {
        ...prefixOptions, players: [...prefixOptions.players, { name: '街の主' }],
    });
    assert.strictEqual(ambiguousEvent.actor, '');
    assert.strictEqual(ambiguousEvent.subject, '麦畑');
    assert.strictEqual(ambiguousEvent.transfer, type === 'lose');
}
assert.strictEqual(UiLogDisplay.projectHistoryActors([
    { type: 'system', message: '👤 街のターン' },
    { type: 'gain', message: '🌾 街の主の麦畑発動 → +2コイン' },
], display, { players: [{ name: '街' }, { name: '街の主' }, { name: '街の主' }] })[1].turnActor,
undefined);

{
    const history = UiLogDisplay.createTownCoinHistory(display);
    const container = {};
    const session = {};
    const game = { players: [{ name: 'A' }, { name: 'B' }], currentPlayerIndex: 0, turnCount: 1, log: [] };
    const read = (replaying = false) => history.read(container, game, session, replaying);
    assert.strictEqual(read(), null);
    const income = { type: 'gain', message: 'Aの麦畑発動 → +1コイン' };
    const transfer = { type: 'lose', message: 'Bのカフェ発動 → 2コイン獲得' };
    game.log.push(income, transfer, income);
    assert.deepStrictEqual(read().map(({ index, subject, amount, transfer }) => [index, subject, amount, transfer]), [
        [0, '麦畑', 2, false], [1, 'カフェ', 2, true],
    ]);
    assert.deepStrictEqual(read(), [], '同じログを描画しても既存の演出を消さない');
    assert.strictEqual(history.read({}, game, session, false), null, '別の盤面は履歴を引き継がない');
    game.log[0] = transfer;
    assert.strictEqual(read(), null, '同じ長さのログが置き換われば演出を消す');
    assert.strictEqual(read(true), null);
    game.log.push(income);
    assert.strictEqual(read(), null, '復元直後の差分は再生しない');
}

assert.strictEqual(UiLogDisplay.extractLogDetails('🚚 麦畑をあをいに渡して+4コイン').target, 'あをい');
assert.strictEqual(UiLogDisplay.extractLogDetails('👤 ほのかのターン').actor, 'ほのか');
assert.deepStrictEqual(UiLogDisplay.extractLogDetails('🌽 ほのかのコーン畑発動 → +2コイン'), {
    actor: 'ほのか', target: '', subject: 'コーン畑', amount: '+2',
});

{
    const { GameManager, createCardByName } = require('./helpers/runtime-loaders').loadGameRuntime();
    for (const [name, die, sign] of [['森林', 5, '+'], ['カフェ', 3, '-']]) {
        const game = new GameManager(3);
        game.players.forEach((player, index) => {
            player.name = index === 0 ? '親' : '空';
            player.cards = Array.from({ length: index }, () => createCardByName(name));
        });
        game.rollDice(die);
        const source = JSON.stringify(game.log);
        const options = { players: game.players, turnPlayerName: '親' };
        const entries = game.log.filter(entry => entry.coinResolution);
        const grouped = UiLogDisplay.groupCoinEvents(entries, display, options);
        assert.strictEqual(grouped.length, 2);
        const recent = UiLogDisplay.buildRecentEventsHtml(entries, entries, display, escapeHtml, options);
        for (const item of grouped) {
            const owner = item.coinResolution.owner;
            const actor = `席${owner + 1} · 空`;
            assert.strictEqual(item.count, owner);
            assert.strictEqual(item.coinEvent.amount, owner);
            assert.ok(item.message.includes(actor));
            assert.ok(recent.includes(actor));
            const raw = entries.find(entry => entry.coinResolution.owner === owner);
            const summary = UiLogDisplay.buildLogSummaryHtml([raw], display, escapeHtml, options);
            assert.ok(summary.includes(actor));
            assert.ok(summary.includes(sign + '1コイン'));
        }
        const history = UiLogDisplay.createTownCoinHistory(display);
        const container = {}, session = {};
        const state = { ...game, log: [] };
        history.read(container, state, session, false);
        state.log = entries;
        assert.deepStrictEqual(history.read(container, state, session, false)
            .map(event => [event.index, event.amount]).sort(), [[1, 1], [2, 2]]);
        const legacy = entries.map(({ type, message }) => ({ type, message }));
        assert.strictEqual(UiLogDisplay.groupCoinEvents(legacy, display, options).length, 3);
        assert.strictEqual(JSON.stringify(game.log), source);
    }
}

// The radio tower replaces the log even if its length is unchanged or grows.
{
    const runtime = require('./helpers/runtime-loaders').loadGameRuntime();
    for (const outcome of [4, 2]) {
        const game = new runtime.GameManager(2);
        const history = UiLogDisplay.createHistoryController({ buildType: runtime.LOG_TYPES.BUILD });
        game.currentPlayer().landmarks['電波塔'] = true;
        game.addLog(runtime.LOG_TYPES.SYSTEM, '👤 空のターン');
        game.rollDice(5);
        const original = history.append(game.log).entries;
        game.rerollDice(outcome);
        const restored = JSON.parse(JSON.stringify(game.log));
        assert.deepStrictEqual(history.append(game.log).entries, [...original, ...game.log]);
        assert.deepStrictEqual(history.append(restored).entries, [...original, ...game.log]);
        game.buildCard(runtime.createCardByName('貸金業'));
        history.append(game.log);
        assert.deepStrictEqual(history.append(restored).entries, [...original, ...game.log.slice(0, -2)]);
    }
}

// An Undo snapshot may contain just the tail of a long turn.
{
    const history = UiLogDisplay.createHistoryController({ buildType: logTypes.BUILD });
    const turn = Array.from({ length: 40 }, (_, i) => ({ type: logTypes.GAIN, message: String(i) }));
    history.append([...turn, { type: logTypes.BUILD, message: '🏗️ 麦畑を建設！' },
        { type: logTypes.SYSTEM, message: '🏪 市場補充' }]);
    const restored = turn.slice(-30);
    assert.deepStrictEqual(history.append(restored).entries, turn);
    const next = { type: logTypes.BUILD, message: '🏆 駅を建設！' };
    assert.deepStrictEqual(history.append([...restored, next]).entries, [...turn, next]);
    assert.deepStrictEqual(history.append(restored).entries, turn);
}
