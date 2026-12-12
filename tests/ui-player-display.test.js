const assert = require('assert');
const UiPlayerDisplay = require('../js/uiPlayerDisplay');

assert.strictEqual(UiPlayerDisplay.difficultyLabel('weak'), '弱');
assert.strictEqual(UiPlayerDisplay.difficultyLabel('normal'), '普');
assert.strictEqual(UiPlayerDisplay.difficultyLabel('strong'), '強');
assert.strictEqual(UiPlayerDisplay.difficultyLabel('rl'), '深');
assert.strictEqual(UiPlayerDisplay.difficultyLabel('expert'), '最強');
assert.ok(UiPlayerDisplay.renderPlayerKindIcon({ type: 'human' }).includes('class="player-kind-icon"'));
assert.ok(UiPlayerDisplay.renderPlayerKindIcon({ type: 'cpu', difficulty: 'strong' }).includes('<span class="player-kind-level">強</span>'));
assert.strictEqual(UiPlayerDisplay.normalizeCpuDifficulty('expert'), 'expert');
assert.strictEqual(UiPlayerDisplay.normalizeCpuDifficulty('unknown'), 'normal');
assert.strictEqual(UiPlayerDisplay.playerKindAccessibleLabel({ type: 'human' }), '人間');
for (const type of ['human', 'cpu']) {
    const setting = { type, difficulty: 'normal', name: '<script>unsafe</script>' };
    const before = JSON.stringify(setting);
    const portraits = Array.from({ length: 10 }, (_, index) => UiPlayerDisplay.renderPlayerKindIcon(setting, index));
    assert.strictEqual(new Set(portraits).size, 10, '10席の服色と形を区別する');
    assert.strictEqual(UiPlayerDisplay.renderPlayerKindIcon(setting, 3), portraits[3]);
    assert.strictEqual(UiPlayerDisplay.renderPlayerKindIcon(setting, -1), portraits[0]);
    assert.strictEqual(UiPlayerDisplay.renderPlayerKindIcon(setting, NaN), portraits[0]);
    assert.ok(portraits.every(html => html.includes('aria-hidden="true"') && !html.includes('<script>')));
    assert.strictEqual(JSON.stringify(setting), before);
}

assert.strictEqual(UiPlayerDisplay.playerKindAccessibleLabel({ type: 'cpu', difficulty: 'weak' }), 'CPU（弱）');
assert.strictEqual(UiPlayerDisplay.playerKindAccessibleLabel({ type: 'cpu', difficulty: 'normal' }), 'CPU（普通）');
assert.strictEqual(UiPlayerDisplay.playerKindAccessibleLabel({ type: 'cpu', difficulty: 'strong' }), 'CPU（強）');
assert.strictEqual(UiPlayerDisplay.playerKindAccessibleLabel({ type: 'cpu', difficulty: 'expert' }), 'CPU（最強）');
assert.strictEqual(UiPlayerDisplay.playerKindAccessibleLabel({ type: 'cpu', difficulty: 'rl' }), 'AI（深層学習・ランダム）');
assert.deepStrictEqual(UiPlayerDisplay.buildCoinAnimationView(3), {
    playSound: true,
    className: 'coin-float coin-gain',
    text: '+3🪙',
});
assert.deepStrictEqual(UiPlayerDisplay.buildCoinAnimationView(-2), {
    playSound: false,
    className: 'coin-float coin-lose',
    text: '-2🪙',
});
const sunsetCoinView = UiPlayerDisplay.buildCoinAnimationView(4, true);
assert.strictEqual(sunsetCoinView.amountText, '+4');
assert.ok(sunsetCoinView.html.includes('icons/interface-ui.svg#coin'));
assert.ok(!sunsetCoinView.html.includes('🪙'));
assert.strictEqual(UiPlayerDisplay.buildCoinAnimationView(5).className, 'coin-float coin-gain coin-gain-large');
assert.strictEqual(UiPlayerDisplay.buildCoinAnimationView(10, true).className, 'coin-float coin-gain coin-gain-large');
assert.strictEqual(UiPlayerDisplay.buildCoinAnimationView(4).className, 'coin-float coin-gain');
assert.strictEqual(UiPlayerDisplay.buildCoinAnimationView('<img>', true).amountText, '0');
const zeroCoinView = UiPlayerDisplay.buildCoinAnimationView(0);
assert.deepStrictEqual(zeroCoinView, {
    playSound: false,
    className: 'coin-float coin-lose',
    text: '0🪙',
});
assert.strictEqual(Object.isFrozen(zeroCoinView), true);

assert.deepStrictEqual(UiPlayerDisplay.resolvePlayerSetting({
    playerSettings: [{ type: 'human', name: 'Alice' }],
    cpuPlayers: [null],
    index: 0,
    player: { name: 'Alice' },
}), {
    type: 'human',
    difficulty: 'human',
    name: 'Alice',
    missing: false,
});

assert.deepStrictEqual(UiPlayerDisplay.resolvePlayerSetting({
    playerSettings: [{ type: 'cpu', difficulty: 'strong', name: 'CPU1' }],
    cpuPlayers: [{ difficulty: 'rl' }],
    index: 0,
    player: { name: 'CPU1', isCPU: true },
}), {
    type: 'cpu',
    difficulty: 'rl',
    name: 'CPU1',
    missing: false,
});

const originalSettings = [
    { type: 'human', difficulty: 'normal', name: 'Alice' },
    { type: 'cpu', difficulty: 'strong', name: 'CPU1' },
];
const shuffledCpuPlayers = [{ difficulty: 'strong' }, null];
assert.deepStrictEqual(UiPlayerDisplay.resolvePlayerSetting({
    playerSettings: originalSettings,
    cpuPlayers: shuffledCpuPlayers,
    index: 0,
    player: { name: 'CPU1' },
}), {
    type: 'cpu',
    difficulty: 'strong',
    name: 'CPU1',
    missing: false,
});
assert.deepStrictEqual(UiPlayerDisplay.resolvePlayerSetting({
    playerSettings: originalSettings,
    cpuPlayers: shuffledCpuPlayers,
    index: 1,
    player: { name: 'Alice' },
}), {
    type: 'human',
    difficulty: 'human',
    name: 'Alice',
    missing: false,
});

assert.deepStrictEqual(UiPlayerDisplay.resolvePlayerSetting({
    playerSettings: [],
    cpuPlayers: [null, { difficulty: 'broken' }],
    index: 1,
    player: { name: 'CPU2', isCPU: true },
}), {
    type: 'cpu',
    difficulty: 'normal',
    name: 'CPU2',
    missing: true,
});

assert.deepStrictEqual(UiPlayerDisplay.resolvePlayerSetting({
    playerSettings: [],
    cpuPlayers: [],
    index: 2,
    player: null,
}), {
    type: 'human',
    difficulty: 'human',
    name: 'プレイヤー3',
    missing: true,
});

const players = [
    {
        name: '<Alice>',
        coins: 7,
        itVentureCoins: 2,
        landmarks: { 駅: true, 空港: false },
        cards: [
            { name: 'パン屋', color: 'green', effect: 'income' },
            { name: 'ローン会社', color: 'purple', effect: 'loan' },
            { name: 'パン屋', color: 'green', effect: 'income' },
        ],
        isDormant(card) {
            return card.name === 'パン屋';
        },
    },
    {
        name: 'CPU',
        coins: 1,
        itVentureCoins: 0,
        landmarks: { 駅: false },
        cards: [],
        isDormant() {
            return false;
        },
    },
];
const plazaHtml = UiPlayerDisplay.buildPlayersHtml(players, {
    plaza: true,
    settings: [{ type: 'human' }, { type: 'cpu', difficulty: 'strong' }],
    currentPlayerIndex: 1,
    myPlayerIndex: 0,
    compactInactive: true,
    compactCurrentPlayer: true,
    enabledLandmarks: new Set(['駅', '空港']),
    getLandmarkEmoji: () => '',
    compareCardNames: (a, b) => a.localeCompare(b, 'ja'),
    escapeHtml: value => String(value).replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    buildTownHtml: () => '<div class="town-street"></div>',
    loanEffect: 'loan',
});
assert(plazaHtml.includes('ランドマーク 1/2'));
assert(plazaHtml.includes('player-asset-summary'));
assert(plazaHtml.includes('aria-label="緑カード2枚"'));
assert(plazaHtml.includes('aria-label="紫カード1枚"'));
assert.strictEqual((plazaHtml.match(/class="plaza-opponent-town"/g) || []).length, 1);
assert(plazaHtml.includes('class="player-box active player-box-compact"'));
assert(!plazaHtml.includes('大施設 1/2'));
const html = UiPlayerDisplay.buildPlayersHtml(players, {
    settings: [
        { type: 'human', difficulty: 'human' },
        { type: 'cpu', difficulty: 'strong' },
    ],
    currentPlayerIndex: 1,
    enabledLandmarks: new Set(['駅']),
    getLandmarkEmoji: name => name === '駅' ? '🚉' : '?',
    compareCardNames: (a, b) => a.localeCompare(b, 'ja'),
    escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    loanEffect: 'loan',
});
assert(html.includes('<span class="player-icon">👤</span>'));
assert(html.includes('<span class="player-name" title="&lt;Alice&gt;">&lt;Alice&gt;</span>'));
assert(html.includes('<span class="landmark-badge built" aria-label="駅、建設済み">🚉 駅</span>'));
assert(!html.includes('未建設'));
assert(!html.includes('空港'));
assert(html.includes('パン屋×2（休2）'));
assert(html.includes('<span class="it-badge" aria-label="ITベンチャー積立 2コイン">💻2</span>'));
assert(html.includes('<span class="loan-badge" aria-label="貸金業ローン 1枚">💳×1</span>'));
assert(html.includes('<div id="playerBox0" class="player-box" role="listitem" aria-label="&lt;Alice&gt;、待機中、人間">'));
assert(html.includes('<div id="playerBox1" class="player-box active" role="listitem" aria-label="CPU、現在の手番、CPU（強）">'));
assert(html.includes('<span class="player-icon">🤖強</span>'));
assert(html.includes('<span class="player-name" title="CPU">▶ CPU</span>'));

const sunsetPlayer = UiPlayerDisplay.buildPlayerHtml(players[0], 0, {
    settings: [{ type: 'human' }],
    currentPlayerIndex: 0,
    enabledLandmarks: new Set(['駅']),
    getLandmarkEmoji: () => '🚉',
    getLandmarkBadgeIcon: () => '<svg class="landmark-badge-icon" aria-hidden="true"></svg>',
    getCoinMark: () => '<svg class="card-coin-mark" aria-hidden="true"></svg>',
    useSunsetIcons: true,
    renderPlayerKindIcon: UiPlayerDisplay.renderPlayerKindIcon,
    compareCardNames: (a, b) => a.localeCompare(b, 'ja'),
    escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    loanEffect: 'loan',
});
assert(sunsetPlayer.includes('<svg class="player-kind-icon"'));
assert(sunsetPlayer.includes('<svg class="card-coin-mark" aria-hidden="true"></svg> 7<span class="screen-reader-only">コイン</span>'));
assert(sunsetPlayer.includes('<span class="it-badge" aria-label="ITベンチャー積立 2コイン"><svg class="player-status-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#startup"></use></svg>2</span>'));
assert(sunsetPlayer.includes('<span class="loan-badge" aria-label="貸金業ローン 1枚"><svg class="player-status-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#loan"></use></svg>×1</span>'));
assert(!sunsetPlayer.includes('💻') && !sunsetPlayer.includes('💳'));
assert(!sunsetPlayer.includes('👤') && !sunsetPlayer.includes('🪙'));

const escapedLandmark = UiPlayerDisplay.buildLandmarkBadgeHtml('<駅">', false, {
    getLandmarkEmoji: () => '<🚉>',
    escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
});
assert(escapedLandmark.includes('aria-label="&lt;駅&quot;&gt;、未建設"'));
assert(escapedLandmark.includes('&lt;🚉&gt; &lt;駅&quot;&gt;'));
assert(!escapedLandmark.includes('<駅'));

const vectorLandmark = UiPlayerDisplay.buildLandmarkBadgeHtml('駅', true, {
    getLandmarkEmoji: () => '🚉',
    getLandmarkBadgeIcon: () => '<svg class="landmark-badge-icon" aria-hidden="true"></svg>',
    escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
});
assert(vectorLandmark.includes('<span class="landmark-badge built" aria-label="駅、建設済み"><svg class="landmark-badge-icon" aria-hidden="true"></svg> 駅</span>'));
assert(!vectorLandmark.includes('🚉'));

function makeAccessiblePlayer(name) {
    return {
        name,
        coins: 0,
        itVentureCoins: 0,
        landmarks: {},
        cards: [],
        isDormant() { return false; },
    };
}

const tenPlayers = Array.from({ length: 10 }, (_, index) => makeAccessiblePlayer(
    index === 0 ? '<悪意"名前>' : `プレイヤー${index + 1}`
));
const tenPlayerHtml = UiPlayerDisplay.buildPlayersHtml(tenPlayers, {
    settings: [
        { type: 'human', difficulty: 'human' },
        { type: 'cpu', difficulty: 'weak' },
        { type: 'cpu', difficulty: 'normal' },
        { type: 'cpu', difficulty: 'strong' },
        { type: 'cpu', difficulty: 'expert' },
        { type: 'cpu', difficulty: 'rl' },
        ...Array.from({ length: 4 }, () => ({ type: 'human', difficulty: 'human' })),
    ],
    currentPlayerIndex: 4,
    compactInactive: true,
    myPlayerIndex: 0,
    enabledLandmarks: new Set(),
    getLandmarkEmoji: () => '',
    compareCardNames: (a, b) => a.localeCompare(b, 'ja'),
    escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    loanEffect: 'loan',
});
assert.strictEqual((tenPlayerHtml.match(/role="listitem"/g) || []).length, 10);
assert.strictEqual((tenPlayerHtml.match(/<details id="playerBox\d+" class="player-box player-box-compact"/g) || []).length, 8);
assert(tenPlayerHtml.includes('class="player-box active"'));
assert(tenPlayerHtml.includes('&lt;悪意&quot;名前&gt;</span>'));
assert.strictEqual((tenPlayerHtml.match(/詳細を表示/g) || []).length, 8);
assert(tenPlayerHtml.includes('aria-label="&lt;悪意&quot;名前&gt;、待機中、人間"'));
assert(tenPlayerHtml.includes('aria-label="プレイヤー2、待機中、CPU（弱）"'));
assert(tenPlayerHtml.includes('aria-label="プレイヤー3、待機中、CPU（普通）"'));
assert(tenPlayerHtml.includes('aria-label="プレイヤー4、待機中、CPU（強）"'));
assert(tenPlayerHtml.includes('aria-label="プレイヤー5、現在の手番、CPU（最強）"'));
assert(tenPlayerHtml.includes('aria-label="プレイヤー6、待機中、AI（深層学習・ランダム）"'));
assert(!tenPlayerHtml.includes('<悪意'));
assert(tenPlayerHtml.includes('class="player-box player-box-self"'));
assert(tenPlayerHtml.includes('<span class="player-self-badge">あなた</span>'));

const compactCpuTurnHtml = UiPlayerDisplay.buildPlayersHtml(tenPlayers.slice(0, 2), {
    settings: [
        { type: 'human', difficulty: 'human' },
        { type: 'cpu', difficulty: 'normal' },
    ],
    currentPlayerIndex: 1,
    compactInactive: true,
    compactCurrentPlayer: true,
    myPlayerIndex: 0,
    enabledLandmarks: new Set(),
    getLandmarkEmoji: () => '',
    compareCardNames: (a, b) => a.localeCompare(b, 'ja'),
    escapeHtml: value => String(value),
    loanEffect: 'loan',
});
assert(compactCpuTurnHtml.includes('id="playerBox0" class="player-box player-box-self"'));
assert(compactCpuTurnHtml.includes('id="playerBox1" class="player-box active player-box-compact"'));

const navigationHtml = UiPlayerDisplay.buildPlayerNavigationHtml(tenPlayers, {
    currentPlayerIndex: 4,
    myPlayerIndex: 0,
    escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
});
assert.strictEqual((navigationHtml.match(/class="player-navigation-link/g) || []).length, 12);
assert(navigationHtml.startsWith('<span class="player-navigation-items">'));
assert(navigationHtml.endsWith('<span class="player-navigation-scroll-hint" aria-hidden="true">↔</span>'));
assert(navigationHtml.includes('href="#playerBox0"'));
assert(navigationHtml.includes('href="#playerBox4" aria-current="true"'));
assert(navigationHtml.includes('自分：&lt;悪意&quot;名前&gt;'));
assert(navigationHtml.includes('▶ プレイヤー5'));
assert(navigationHtml.includes('href="#gameLogContainer">📋 ログ'));
assert(navigationHtml.includes('href="#buildMenu">🏗️ 建設'));
const sunsetNavigationHtml = UiPlayerDisplay.buildPlayerNavigationHtml(tenPlayers, {
    currentPlayerIndex: 4,
    myPlayerIndex: 0,
    useSunsetIcons: true,
    escapeHtml: String,
});
const compactNavigationHtml = UiPlayerDisplay.buildPlayerNavigationHtml(tenPlayers, {
    escapeHtml: value => String(value), marketTargetId: 'cardboardMarket',
});
assert.ok(compactNavigationHtml.includes('href="#cardboardMarket"'));
assert.ok(!compactNavigationHtml.includes('href="#buildMenu"'));
assert(sunsetNavigationHtml.includes('href="#gameLogContainer"><svg class="player-navigation-icon"'));
assert(sunsetNavigationHtml.includes('href="#buildMenu"><svg class="player-navigation-icon"'));
assert(sunsetNavigationHtml.includes('interface-ui.svg#log'));
assert(sunsetNavigationHtml.includes('interface-ui.svg#build'));
assert(!sunsetNavigationHtml.includes('📋'));
assert(!sunsetNavigationHtml.includes('🏗️'));
assert.strictEqual(UiPlayerDisplay.buildPlayerNavigationHtml(players, {
    currentPlayerIndex: 0,
    escapeHtml: String,
}), '');
assert(tenPlayerHtml.includes('id="playerBox0"'));
assert(tenPlayerHtml.includes('id="playerBox9"'));

console.log('ui player display tests passed');

// A tie, Undo, or first restoration is not an overtaking milestone.
assert.strictEqual(UiPlayerDisplay.landmarkLeadChange(null, [1, 0]), -1);
assert.strictEqual(UiPlayerDisplay.landmarkLeadChange([1, 0], [1, 1]), -1);
assert.strictEqual(UiPlayerDisplay.landmarkLeadChange([2, 1], [1, 1]), -1);
assert.strictEqual(UiPlayerDisplay.landmarkLeadChange([2, 1], [1, 2]), 1);
assert.strictEqual(UiPlayerDisplay.landmarkLeadChange([1, 0], [2, 0]), -1);
assert.strictEqual(UiPlayerDisplay.landmarkLeadChange([0, 0, 0], [0, 1, 0]), 1);

assert(!tenPlayerHtml.includes('player-asset-summary'));
assert(!compactCpuTurnHtml.includes('player-asset-summary'));

const duplicatePlayers = tenPlayers.map((player, index) => [1, 3].includes(index) ? { ...player, name: '空' } : player);
const duplicateOptions = {
    currentPlayerIndex: 0, myPlayerIndex: 0, escapeHtml: String, compactInactive: true,
    settings: duplicatePlayers.map(() => ({ type: 'human' })), enabledLandmarks: new Set(),
    compareCardNames: (a, b) => a.localeCompare(b, 'ja'), loanEffect: 'loan',
};
const duplicateNavigation = UiPlayerDisplay.buildPlayerNavigationHtml(duplicatePlayers, duplicateOptions);
const duplicatePanels = UiPlayerDisplay.buildPlayersHtml(duplicatePlayers, duplicateOptions);
for (const index of [1, 3]) {
    const label = `席${index + 1} · 空`;
    assert.ok(duplicateNavigation.includes(`href="#playerBox${index}">${label}</a>`));
    assert.ok(duplicatePanels.includes(`aria-label="${label}、待機中、人間"`));
    assert.ok(duplicatePanels.includes(`title="${label}">${label}</span>`));
}
