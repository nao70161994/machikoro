const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');

runTest('render helper は勝利・通常描画・保存境界へ分かれている', () => {
    const { context } = loadUiRuntime();

    assert.strictEqual(typeof context.renderWinnerState, 'function');
    assert.strictEqual(typeof context.renderActiveGameState, 'function');
    assert.strictEqual(typeof context.persistAfterRender, 'function');
    assert.strictEqual(typeof context.shouldShowPendingForCurrentPlayer, 'function');
    assert.strictEqual(typeof context.updatePendingModalContent, 'function');

    context.persistAfterRender();

    assert.strictEqual(context.saveGameCalls, 1);
});

runTest('renderWinnerState はローカル終了時に既存オンライン復元bundleを保持する', () => {
    const feedbackCleanup = [];
    const { context, elements } = loadUiRuntime({ globals: { CardBoardField: {
        closeTown(focus) { feedbackCleanup.push(['town', focus]); },
        closeMarket(focus) { feedbackCleanup.push(['market', focus]); },
        render() { feedbackCleanup.push(['players']); },
        clearFeedback() { feedbackCleanup.push(['feedback']); },
    } } });
    assert.strictEqual(context.fullLog, undefined);
    const winner = { name: 'Alice', coins: 20, cards: [], landmarks: {}, itVentureCoins: 0, isDormant() { return false; } };
    const opponent = { name: 'Bob', coins: 3, cards: [], landmarks: {}, itVentureCoins: 0, isDormant() { return false; } };
    context.game = {
        players: [winner, opponent],
        currentPlayerIndex: 0,
        turnCount: 0,
    };
    context.cpuPlayers = [null, null];
    context.localStorage.setItem('savedGame', '{}');
    context.localStorage.setItem('onlineSession', '{}');

    const focusCalls = [];
    const heading = makeElement({
        focus(options) { focusCalls.push(['focus', options.preventScroll]); },
        scrollIntoView(options) { focusCalls.push(['scroll', options.block, options.behavior]); },
    });
    const query = context.document.querySelector.bind(context.document);
    context.document.querySelector = key => key === '.winner-title' ? heading : query(key);
    context.renderWinnerState(winner);
    assert.ok(context.document.body.classList.contains('game-finished'));
    assert.ok(elements.status.classList.contains('game-winner'));
    assert.strictEqual(elements.turnTimeline.style.display, 'none');
    assert.strictEqual(elements.btnSkip.disabled, true);
    assert.strictEqual(elements.btnReroll.hidden, true);
    assert.strictEqual(elements.btnReroll.style.display, 'none');
    assert.deepStrictEqual(focusCalls, [['focus', true], ['scroll', 'center', 'instant']]);

    assert.deepStrictEqual(feedbackCleanup, [['town', false], ['market', false], ['players'], ['feedback']]);
    assert.strictEqual(context.localStorage.getItem('savedGame'), null);
    assert.strictEqual(context.localStorage.getItem('onlineSession'), '{}');
    assert.strictEqual(context.clearOnlineSessionStorageCalls, 0);
    assert.strictEqual(context.markOnlineGameFinishedCalls, 0);
    assert.strictEqual(context.refreshPwaUpdateStateCalls, 1);
    assert.strictEqual(elements.btnRoll.disabled, true);
    assert.strictEqual(
        elements.turnStatusAnnouncer.textContent,
        'ゲーム終了。Aliceの勝利。人間プレイヤー、1ターン。'
    );

    assert.ok(elements.status.innerHTML.includes('1ターン'));
    assert.strictEqual(context.game.turnCount, 0);

    elements.turnStatusAnnouncer.textContent = 'already-announced';
    context.renderWinnerState(winner);
    assert.strictEqual(elements.turnStatusAnnouncer.textContent, 'already-announced');
    assert.strictEqual(focusCalls.length, 2, '再描画ではフォーカスとスクロールを移さない');
});

runTest('renderWinnerState はオンライン再戦投票中のsessionとsocketを保持する', () => {
    const { context, elements } = loadUiRuntime();
    const socket = { connected: true };
    context.OnlineRuntimeState.runtime.setOnline(true);
    context.OnlineRuntimeState.runtime.setSocket(socket);
    context.localStorage.setItem('onlineSession', '{"roomId":"ABC123"}');
    const winner = { name: 'Alice', coins: 20, cards: [], landmarks: {}, itVentureCoins: 0, isDormant() { return false; } };
    context.game = {
        players: [winner, { name: 'Bob', coins: 3, cards: [], landmarks: {}, itVentureCoins: 0, isDormant() { return false; } }],
        currentPlayerIndex: 0,
        turnCount: 12,
    };

    for (const key of ['savedGame', 'savedGameV1', 'savedGameHistoryV1']) {
        context.localStorage.setItem(key, 'local-checkpoint');
    }
    context.renderWinnerState(winner);

    for (const key of ['savedGame', 'savedGameV1', 'savedGameHistoryV1']) {
        assert.strictEqual(context.localStorage.getItem(key), 'local-checkpoint');
    }
    assert.strictEqual(context.localStorage.getItem('onlineSession'), '{"roomId":"ABC123"}');
    assert.strictEqual(context.clearOnlineSessionStorageCalls, 0);
    assert.strictEqual(context.markOnlineGameFinishedCalls, 0);
    assert.ok(elements.status.innerHTML.includes('data-ui-action="requestOnlineRematch"'));
    assert.ok(elements.status.innerHTML.includes('id="winnerRematchStatus" role="status"'));
    context.document.getElementById('winnerRematchStatus').textContent = '再戦の同意を待っています（1/2）';
    context.renderWinnerState(winner);
    assert.strictEqual(context.document.getElementById('winnerRematchStatus').textContent,
        '再戦の同意を待っています（1/2）');
    assert.ok(elements.status.innerHTML.includes('data-ui-action="requestOnlineRematch"'));
});

runTest('UI更新関数は対象DOM欠落時に例外化しない', () => {
    const { context } = loadUiRuntime();
    const originalGetElementById = context.document.getElementById;
    const originalQuerySelector = context.document.querySelector;
    context.document.getElementById = () => null;
    context.document.querySelector = () => null;

    assert.doesNotThrow(() => context.renderDiceChoose());
    assert.doesNotThrow(() => context.renderBuildMenu());
    assert.doesNotThrow(() => context.renderCardSelectModal());
    assert.doesNotThrow(() => context.toggleSet('unknown-set'));
    assert.strictEqual(context.toggleLog(), false);
    assert.strictEqual(context.showCardDetail('麦畑'), false);
    assert.strictEqual(context.showConfirm('確認', () => { throw new Error('missing modal should not accept'); }), false);
    assert.deepStrictEqual(context.alertMessages, ['確認ダイアログを表示できません']);

    context.document.getElementById = originalGetElementById;
    context.document.querySelector = originalQuerySelector;
});

runTest('render は勝利時に recordGameStats を一度だけ呼ぶ', () => {
    const { context, elements } = loadUiRuntime();
    context.game = {
        turnCount: 8,
        currentPlayerIndex: 0,
        phase: 'build',
        log: [],
        players: [
            {
                name: 'Alice',
                coins: 10,
                cards: [],
                landmarks: { 駅: true, ショッピングモール: true, 遊園地: true, 電波塔: true, 港: false, 空港: false },
                isDormant() { return false; },
            },
            {
                name: 'Bob',
                coins: 3,
                cards: [],
                landmarks: { 駅: false, ショッピングモール: false, 遊園地: false, 電波塔: false, 港: false, 空港: false },
                isDormant() { return false; },
            },
        ],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
        checkWinner() { return this.players[0]; },
    };

    context.render();
    context.render();

    assert.strictEqual(context.crashErr, '');
    assert.strictEqual(context.recordCalls, 1);
    assert.ok(elements.status.innerHTML.includes('<span class="winner-title-name">Alice</span>'));
    assert.ok(elements.status.innerHTML.includes('<span class="winner-title-outcome">の勝利！</span>'));
});

runTest('render は同じ勝利画面の再描画で連勝数を二重加算しない', () => {
    const { context } = loadUiRuntime();
    context.lastWinnerName = 'Alice';
    context.winStreak = 2;
    context.game = {
        turnCount: 8,
        currentPlayerIndex: 0,
        phase: 'build',
        log: [],
        players: [
            {
                name: 'Alice',
                coins: 10,
                cards: [],
                landmarks: { 駅: true, ショッピングモール: true, 遊園地: true, 電波塔: true, 港: false, 空港: false },
                isDormant() { return false; },
            },
            {
                name: 'Bob',
                coins: 3,
                cards: [],
                landmarks: { 駅: false, ショッピングモール: false, 遊園地: false, 電波塔: false, 港: false, 空港: false },
                isDormant() { return false; },
            },
        ],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
        checkWinner() { return this.players[0]; },
    };

    context.render();
    const first = context.localStorage.getItem('winStreak');
    context.render();
    const second = context.localStorage.getItem('winStreak');

    assert.strictEqual(first, '3');
    assert.strictEqual(second, '3');
});
