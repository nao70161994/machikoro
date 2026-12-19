const assert = require('assert');
const vm = require('vm');
const { createStorage, loadScript, runTest } = require('./helpers/test-utils');

function loadStatsRuntime(options = {}) {
    const { storage, localStorage } = createStorage();
    const statsEl = {
        innerHTML: '',
        querySelectorAll() { return options.filterButtons || []; },
    };
    const context = {
        console,
        storage,
        statsEl,
        localStorage,
        document: {
            getElementById(id) {
                if (id === 'tabContentStats') return statsEl;
                return null;
            },
        },
        isOnlineGame: false,
        myPlayerIndex: -1,
        confirmCalls: [],
    };
    if (options.withShowConfirm) {
        context.showConfirm = function showConfirm(message, cb) {
            context.confirmCalls.push(message);
            if (options.confirmResult !== false) cb();
            return true;
        };
    }
    if (options.withEscapeHtml !== false) {
        context.escapeHtml = function escapeHtml(value) {
            return String(value)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        };
    }
    context.global = context;
    vm.createContext(context);
    loadScript(context, 'js/clientStorage.js');
    loadScript(context, 'js/uiStatsView.js');
    loadScript(context, 'js/stats.js');
    vm.runInContext(`
        this.__test = {
            storage,
            statsEl,
            setOnline(v) { isOnlineGame = v; },
            setMyPlayerIndex(v) { myPlayerIndex = v; },
            confirmCalls,
        };
    `, context);
    return context;
}

function makeGame() {
    return {
        turnCount: 5,
        players: [
            {
                name: 'Alice',
                coins: 12,
                cards: [{ name: '麦畑' }],
                landmarks: { 駅: true, 港: false },
            },
            {
                name: 'Bob',
                coins: 6,
                cards: [{ name: 'パン屋' }],
                landmarks: { 駅: false, 港: false },
            },
        ],
    };
}

runTest('stats storage境界は既存keyと値形式を共通facade経由で保持する', () => {
    const rt = loadStatsRuntime();
    const stats = rt.createDefaultStats();
    stats.all.totalGames = 1;

    rt.saveStats(stats);

    assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('gameStats')), JSON.parse(JSON.stringify(stats)));
    const source = require('fs').readFileSync(require('path').join(__dirname, '..', 'js/stats.js'), 'utf8');
    assert.strictEqual(source.includes('localStorage'), false);
});

runTest('stats storage境界はstorage取得拒否を外へ伝播しない', () => {
    const rt = loadStatsRuntime();
    Object.defineProperty(rt, 'localStorage', {
        configurable: true,
        get() { throw new Error('storage blocked'); },
    });

    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.loadStats())), JSON.parse(JSON.stringify(rt.createDefaultStats())));
    assert.doesNotThrow(() => rt.saveStats(rt.createDefaultStats()));
    assert.doesNotThrow(() => rt.applyClearStats());
});

runTest('loadStats は旧形式を local/all へ移行する', () => {
    const rt = loadStatsRuntime();
    rt.localStorage.setItem('gameStats', JSON.stringify({
        totalGames: 2,
        wins: 1,
        totalTurns: 8,
        cardStats: { 麦畑: { winWith: 1, loseWith: 0 } },
        landmarkStats: {},
    }));
    const stats = rt.loadStats();
    assert.strictEqual(stats.all.totalGames, 2);
    assert.strictEqual(stats.local.totalGames, 2);
    assert.strictEqual(stats.online.totalGames, 0);
});

runTest('recordGameStats はローカル成績を all と local に記録する', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    rt.recordGameStats(game.players[0], game, [null, null]);
    const stats = rt.loadStats();
    assert.strictEqual(stats.all.totalGames, 2);
    assert.strictEqual(stats.local.totalGames, 2);
    assert.strictEqual(stats.online.totalGames, 0);
    assert.strictEqual(stats.local.wins, 1);
    assert.strictEqual(stats.players.Alice.totalGames, 1);
    assert.strictEqual(stats.players.Bob.totalGames, 1);
    assert.strictEqual(stats.playerCounts['2'].totalGames, 2);
    assert.strictEqual(stats.playerCounts['2'].totalFinalCoins, 18);
    assert.strictEqual(stats.playerCounts['2'].totalFinalFacilities, 2);
    assert.strictEqual(stats.playerCounts['2'].totalFinalLandmarks, 1);
    assert.strictEqual(stats.marketRules.standard.totalGames, 2);
    assert.strictEqual(stats.marketRules['ten-type'].totalGames, 0);
    assert.strictEqual(stats.combinations.local.standard.totalGames, 2);
    assert.strictEqual(stats.combinations.online.standard.totalGames, 0);
});

runTest('recordGameStats は公式10種類市場を専用bucketへ記録する', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    game.marketSupply = { mode: 'ten-type' };
    rt.recordGameStats(game.players[0], game, [null, null]);
    const stats = rt.loadStats();
    assert.strictEqual(stats.marketRules.standard.totalGames, 0);
    assert.strictEqual(stats.marketRules['ten-type'].totalGames, 2);
    assert.strictEqual(stats.combinations.local['ten-type'].totalGames, 2);
    rt.setStatsViewMode('ten-type');
    assert.ok(rt.__test.statsEl.innerHTML.includes('公式10種類市場の成績'));
});

runTest('recordGameStats はオンライン成績を all と online に記録する', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    rt.__test.setOnline(true);
    rt.__test.setMyPlayerIndex(1);
    rt.recordGameStats(game.players[0], game, [null, null]);
    const stats = rt.loadStats();
    assert.strictEqual(stats.all.totalGames, 2);
    assert.strictEqual(stats.online.totalGames, 2);
    assert.strictEqual(stats.local.totalGames, 0);
    assert.strictEqual(stats.online.wins, 1);
    assert.strictEqual(stats.combinations.online.standard.totalGames, 2);
    assert.strictEqual(stats.players.Alice.totalGames, 1);
    assert.strictEqual(stats.players.Bob.totalGames, 1);
});

runTest('recordGameStats はローカルCPUも難易度別に記録する', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();

    rt.recordGameStats(game.players[0], game, [{ difficulty: 'strong' }, null]);
    const stats = rt.loadStats();

    assert.strictEqual(stats.all.totalGames, 2);
    assert.strictEqual(stats.local.totalGames, 2);
    assert.strictEqual(stats.cpuTypes['CPU（強）'].totalGames, 1);
    assert.strictEqual(stats.cpuTypes['CPU（強）'].wins, 1);
    assert.strictEqual(stats.players.Bob.totalGames, 1);
});

runTest('renderStats は統計モード切替ボタンを表示する', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    rt.recordGameStats(game.players[0], game, [null, null]);
    rt.renderStats();
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-action="setStatsViewMode"'));
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-stats-mode="all"'));
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-stats-mode="online"'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes('setStatsViewMode('));
});

runTest('stats HTML helpers は filter とランキング行を生成する', () => {
    const rt = loadStatsRuntime();
    const stats = rt.createDefaultStats();
    stats.players.Alice = rt.createEmptyStatsBucket();
    stats.cpuTypes['CPU（強）'] = rt.createEmptyStatsBucket();
    const filterHtml = rt.buildStatsFilterTabsHtml(stats);
    assert.ok(filterHtml.includes('data-action="setStatsViewMode"'));
    assert.ok(filterHtml.includes('data-player-name="Alice"'));
    assert.ok(filterHtml.includes('data-player-name="CPU（強）"'));

    const bucket = rt.createEmptyStatsBucket();
    bucket.cardStats = { 麦畑: { winWith: 2, loseWith: 1 }, パン屋: { winWith: 1, loseWith: 1 } };
    bucket.landmarkStats = { 駅: { winWith: 3, loseWith: 1 } };
    const cardRows = rt.buildStatsCardRowsHtml(bucket);
    const landmarkRows = rt.buildStatsLandmarkRowsHtml(bucket);
    assert.ok(cardRows.includes('麦畑'));
    assert.ok(cardRows.includes('67%'));
    assert.ok(!cardRows.includes('パン屋'));
    assert.ok(landmarkRows.includes('駅'));
    assert.ok(landmarkRows.includes('75%'));
});

runTest('renderStats はプレイヤー別フィルタを表示する', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    rt.__test.setOnline(true);
    rt.recordGameStats(game.players[0], game, [null, null]);
    rt.renderStats();
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-action="setStatsPlayerFilter"'));
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-player-name="Alice"'));
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-player-name="Bob"'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes('setStatsPlayerFilter('));
});

runTest('renderStats はCPU別フィルタを表示する', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    rt.recordGameStats(game.players[0], game, [{ difficulty: 'expert' }, null]);
    rt.renderStats();
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-player-name="CPU（最強）"'));
});

runTest('renderStats は人数別filterと最終盤面平均を表示する', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    rt.recordGameStats(game.players[0], game, [null, null]);
    rt.renderStats();
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-player-name="人数:2"'));
    assert.ok(rt.__test.statsEl.innerHTML.includes('2人戦'));
    assert.ok(rt.__test.statsEl.innerHTML.includes('最終盤面の平均'));
    assert.ok(rt.__test.statsEl.innerHTML.includes('施設枚数'));
});

runTest('loadStats は壊れた数値を表示前に正規化する', () => {
    const rt = loadStatsRuntime();
    rt.localStorage.setItem('gameStats', JSON.stringify({
        all: {
            totalGames: '2.9',
            wins: 99,
            totalTurns: '12.8',
            cardStats: { 麦畑: { winWith: '5', loseWith: '-2' }, 壊れた: null },
            landmarkStats: { 駅: { winWith: 'NaN', loseWith: 4 } },
        },
        local: { totalGames: -1, wins: 10, totalTurns: -5, cardStats: {}, landmarkStats: {} },
        online: { totalGames: 0, wins: 0, totalTurns: 0, cardStats: {}, landmarkStats: {} },
        players: {},
        cpuTypes: {},
    }));

    const stats = rt.loadStats();
    assert.strictEqual(stats.all.totalGames, 2);
    assert.strictEqual(stats.all.wins, 2);
    assert.strictEqual(stats.all.totalTurns, 12);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(stats.all.cardStats.麦畑)), { winWith: 5, loseWith: 0 });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(stats.all.landmarkStats.駅)), { winWith: 0, loseWith: 4 });

    rt.renderStats();

    assert.ok(rt.__test.statsEl.innerHTML.includes('100%'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes('NaN'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes('Infinity'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes('10000%'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes('width:-'));
});

runTest('renderStats はui.jsのescapeHtmlがなくても表示をescapeする', () => {
    const rt = loadStatsRuntime({ withEscapeHtml: false });
    const stats = rt.createDefaultStats();
    stats.players['<b>Alice</b>'] = rt.createEmptyStatsBucket();
    stats.players['<b>Alice</b>'].totalGames = 1;
    rt.localStorage.setItem('gameStats', JSON.stringify(stats));

    rt.renderStats();

    assert.ok(rt.__test.statsEl.innerHTML.includes('&lt;b&gt;Alice&lt;/b&gt;'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes('<b>Alice</b>'));
});

runTest('renderStats は保存済みプレイヤー名をラベルと空状態でescapeする', () => {
    const rt = loadStatsRuntime();
    const name = '<img src=x onerror=alert(1)>';
    const stats = rt.createDefaultStats();
    stats.players[name] = rt.createEmptyStatsBucket();
    stats.players[name].totalGames = 1;
    stats.players[name].wins = 1;
    rt.localStorage.setItem('gameStats', JSON.stringify(stats));

    rt.renderStats();
    rt.handleStatsClick({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'setStatsPlayerFilter', playerName: name },
            closest() { return this; },
        },
    });
    assert.ok(rt.__test.statsEl.innerHTML.includes('&lt;img src=x onerror=alert(1)&gt;の成績'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes('<img src=x onerror=alert(1)>'));

    const emptyStats = rt.createDefaultStats();
    emptyStats.players[name] = rt.createEmptyStatsBucket();
    rt.localStorage.setItem('gameStats', JSON.stringify(emptyStats));
    rt.renderStats();
    assert.ok(rt.__test.statsEl.innerHTML.includes('まだ対戦記録がありません'));
    assert.ok(rt.__test.statsEl.innerHTML.includes('data-ui-action="switchTab"'));
    assert.ok(!rt.__test.statsEl.innerHTML.includes(name));
});

runTest('handleStatsClick は data-action から統計表示を切り替える', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    rt.recordGameStats(game.players[0], game, [null, null]);
    rt.renderStats();

    rt.handleStatsClick({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'setStatsViewMode', statsMode: 'online' },
            closest() { return this; },
        },
    });
    assert.ok(rt.__test.statsEl.innerHTML.includes('オンラインの記録がありません'));

    rt.handleStatsClick({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'setStatsPlayerFilter', playerName: 'Alice' },
            closest() { return this; },
        },
    });
    assert.ok(rt.__test.statsEl.innerHTML.includes('Aliceの成績'));

    rt.handleStatsClick({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'clearStats' },
            closest() { return this; },
        },
    });
    assert.strictEqual(rt.localStorage.getItem('gameStats'), null);
});

runTest('handleStatsClick は再描画後の同じfilterへfocusを維持する', () => {
    let focusCount = 0;
    let focusOptions = null;
    const replacement = {
        dataset: { action: 'setStatsViewMode', statsMode: 'online' },
        isConnected: true,
        disabled: false,
        hidden: false,
        getAttribute() { return null; },
        closest() { return null; },
        focus(options) { focusCount++; focusOptions = options; },
    };
    const rt = loadStatsRuntime({ filterButtons: [replacement] });
    const stats = rt.createDefaultStats();
    stats.online.totalGames = 1;
    rt.localStorage.setItem('gameStats', JSON.stringify(stats));

    rt.handleStatsClick({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'setStatsViewMode', statsMode: 'online' },
            closest() { return this; },
        },
    });

    assert.strictEqual(focusCount, 1);
    assert.strictEqual(focusOptions.preventScroll, true);
    assert.ok(rt.__test.statsEl.innerHTML.includes(
        'data-stats-mode="online" aria-pressed="true"'
    ));

    replacement.isConnected = false;
    assert.strictEqual(rt.restoreStatsFilterFocus({
        action: 'setStatsViewMode', value: 'online',
    }), false);
    assert.strictEqual(focusCount, 1);
});

runTest('clearStats は showConfirm 経由で統計を削除する', () => {
    const rt = loadStatsRuntime({ withShowConfirm: true, confirmResult: false });
    const game = makeGame();
    rt.recordGameStats(game.players[0], game, [null, null]);

    rt.clearStats();

    assert.deepStrictEqual(rt.__test.confirmCalls, ['統計をリセットしますか？']);
    assert.ok(rt.localStorage.getItem('gameStats'));

    rt.__test.confirmCalls.length = 0;
    rt.showConfirm = function showConfirm(message, cb) {
        rt.__test.confirmCalls.push(message);
        cb();
        return true;
    };

    rt.clearStats();

    assert.deepStrictEqual(rt.__test.confirmCalls, ['統計をリセットしますか？']);
    assert.strictEqual(rt.localStorage.getItem('gameStats'), null);
});

runTest('recordGameStats は reset なしで二重記録しない', () => {
    const rt = loadStatsRuntime();
    const game = makeGame();
    rt.recordGameStats(game.players[0], game, [null, null]);
    rt.recordGameStats(game.players[0], game, [null, null]);
    const stats = rt.loadStats();
    assert.strictEqual(stats.local.totalGames, 2);
    assert.strictEqual(stats.players.Alice.totalGames, 1);
});

if (process.exitCode) {
    throw new Error('statsテストで失敗が発生しました');
}

runTest('同名の人間・CPU・人数フィルターはフォーカスと勝率と選択状態を混同しない', () => {
    const name = 'CPU（普通）';
    const focused = [];
    const buttons = ['player', 'cpu', 'player', 'count'].map((kind, i) => ({
        dataset: { action: 'setStatsPlayerFilter', filterKind: kind, playerName: i < 2 ? name : '人数:2' },
        focus() { focused.push(i); },
    }));
    const rt = loadStatsRuntime({ filterButtons: buttons });
    const stats = rt.createDefaultStats();
    const bucket = wins => ({ ...rt.createEmptyStatsBucket(), totalGames: 4, wins });
    stats.players[name] = bucket(4);
    stats.cpuTypes[name] = bucket(0);
    stats.players['人数:2'] = bucket(3);
    stats.playerCounts['2'] = bucket(1);
    rt.localStorage.setItem('gameStats', JSON.stringify(stats));
    for (const [i, button] of buttons.entries()) {
        rt.handleStatsClick({ target: button });
        const html = rt.__test.statsEl.innerHTML;
        const label = ['プレイヤー別・CPU（普通）', 'CPU別・CPU（普通）', 'プレイヤー別・人数:2', '人数別・2人戦'][i];
        assert.ok(html.includes(`aria-label="${label}" data-player-name="${button.dataset.playerName}" aria-pressed="true"`));
        assert.ok(html.includes(`${label}の成績`));
        assert.strictEqual(html.match(/aria-pressed="true"/g).length, 1);
        assert.strictEqual(html.match(/aria-describedby="statsWinRateLabel statsWinRate"/g)?.length, 1);
        assert.ok(html.includes(`class="stats-big">${[100, 0, 75, 25][i]}%</div>`));
        assert.strictEqual(focused.at(-1), i);
    }
});
