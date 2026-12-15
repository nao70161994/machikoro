const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');

runTest('integration: tutorialをOFFにしても詳しさと支援技術向け状態を保つ', () => {
    const rt = loadIntegrationRuntime();
    rt.onChangeTutorialLevel('advanced');
    rt.onToggleTutorial(true);
    rt.onToggleTutorial(false);

    assert.strictEqual(rt.__test.elements.tutorialLevel.value, 'advanced');
    assert.strictEqual(rt.__test.elements.btnTutorialToggle.getAttribute('aria-pressed'), 'false');
    assert.strictEqual(
        rt.__test.elements.btnTutorialLevel.getAttribute('aria-label'),
        'チュートリアルの詳しさ、現在 上級者向け'
    );
});

runTest('integration: ローカル開始→勝利→統計タブ表示まで連携する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    assert.strictEqual(rt.__test.elements.status.focused, true);
    const game = rt.__test.getGame();
    const winner = game.players[0];
    for (const landmark of rt.enabledLandmarks) {
        winner.landmarks[landmark] = true;
    }
    game.turnCount = 9;

    rt.render();
    rt.switchTab('stats');

    const stats = JSON.parse(rt.localStorage.getItem('gameStats'));
    assert.strictEqual(rt.__test.elements.titleScreen.style.display, 'none');
    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'block');
    assert.ok(rt.__test.elements.status.innerHTML.includes('勝利'));
    assert.ok(rt.__test.elements.status.innerHTML.includes('data-ui-action="restartGame"'));
    assert.strictEqual(rt.__test.elements.status.classList.contains('game-winner'), true);
    assert.strictEqual(rt.__test.elements.winnerTitle.focused, true);
    assert.strictEqual(rt.__test.elements.winnerTitle.scrolledIntoView, true);
    assert.strictEqual(stats.local.totalGames, 2);
    assert.ok(rt.__test.elements.tabContentStats.innerHTML.includes('延べ参加席数'));
});

runTest('integration: クイック開始は2人・普通CPU戦を確認モーダルなしで始める', () => {
    const rt = loadIntegrationRuntime();
    rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
    rt.enabledLandmarks = new Set(rt.Player.landmarkNames());

    rt.startQuickCpuGame();

    const game = rt.__test.getGame();
    const setup = rt.GameSetupState.runtime.snapshot();
    assert.strictEqual(game.players.length, 2);
    assert.strictEqual(setup.playerSettings[0].type, 'human');
    assert.strictEqual(setup.playerSettings[1].type, 'cpu');
    assert.strictEqual(setup.playerSettings[1].difficulty, 'normal');
    assert.strictEqual(rt.__test.elements.titleScreen.style.display, 'none');
    assert.strictEqual(rt.__test.elements.confirmModal.style.display, 'none');
});

runTest('integration: セーブ→再開でゲーム状態を復元する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    game.currentPlayer().coins = 8;
    game.phase = rt.GAME_PHASES.BUILD;
    assert.strictEqual(
        rt.__test.runLocalEngineAction('buildCard', { cardName: '麦畑' }),
        true
    );
    rt.__test.getGame().turnCount = 4;
    rt.saveGameState();
    rt.updateResumeButton();

    rt.__test.setGame(null);
    rt.__test.elements.status.focused = false;
    rt.resumeGame();

    const resumed = rt.__test.getGame();
    assert.ok(resumed);
    assert.strictEqual(resumed.currentPlayer().coins, 7);
    assert.strictEqual(resumed.currentPlayer().countCard('麦畑') >= 2, true);
    assert.strictEqual(resumed.phase, rt.GAME_PHASES.BUILD);
    assert.strictEqual(resumed.turnCount, 4);
    assert.strictEqual(rt.__test.elements.resumeSection.style.display, 'flex');
    assert.strictEqual(rt.__test.elements.status.focused, true);
});

runTest('integration: 保存削除confirm後に消えたopenerからgame statusへfocusを戻す', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.saveGameState();
    rt.updateResumeButton();

    const opener = rt.document.getElementById('btnDeleteSave');
    opener.parentElement = rt.__test.elements.resumeSection;
    opener.focus = () => { rt.document.activeElement = opener; };
    rt.__test.elements.status.focused = false;
    rt.__test.elements.status.focus = () => {
        rt.__test.elements.status.focused = true;
        rt.document.activeElement = rt.__test.elements.status;
    };
    rt.document.activeElement = opener;

    rt.deleteSavedGame();
    rt.__test.elements.confirmOkBtn.onclick();

    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.__test.elements.resumeSection.style.display, 'none');
    assert.strictEqual(rt.document.activeElement, rt.__test.elements.status);
    assert.strictEqual(rt.__test.elements.status.focused, true);
});

runTest('integration: 保存したstrong CPUのサイコロ後フェーズは再開後に人間手番まで完了する', () => {
    const cases = [
        {
            name: 'rerollConfirm',
            prepare(rt, game) {
                game.phase = rt.GAME_PHASES.REROLL_CONFIRM;
                game.usedReroll = false;
                game.lastDice1 = 3;
                game.lastDice2 = 4;
                game.lastDiceResult = 7;
                game.pendingTunaDice = [2, 5];
                game.currentPlayer().landmarks['電波塔'] = true;
            },
        },
        {
            name: 'harborChoice',
            prepare(rt, game) {
                game.phase = rt.GAME_PHASES.HARBOR_CHOICE;
                game.usedReroll = true;
                game.lastDice1 = 5;
                game.lastDice2 = 5;
                game.lastDiceResult = 10;
                game.pendingTunaDice = [3, 4];
                game.currentPlayer().landmarks['港'] = true;
            },
        },
        {
            name: 'build',
            prepare(rt, game) {
                game.phase = rt.GAME_PHASES.BUILD;
                game.builtThisTurn = false;
                game.currentPlayer().coins = 0;
            },
        },
    ];

    for (const testCase of cases) {
        const rt = loadIntegrationRuntime();
        rt.enabledCards = new Set(rt.CARDS.map(card => card.name));
        rt.enabledLandmarks = new Set(rt.Player.landmarkNames());
        rt.__test.setPlayerSettings([
            { type: 'human', difficulty: 'normal' },
            { type: 'cpu', difficulty: 'strong' },
        ]);
        rt.startGame();
        rt.__test.timeouts.length = 0;
        const game = rt.__test.getGame();
        const cpuIndex = rt.__test.getCpuPlayers().findIndex(Boolean);
        assert.notStrictEqual(cpuIndex, -1, testCase.name + ' CPU index');
        game.currentPlayerIndex = cpuIndex;
        testCase.prepare(rt, game);
        rt.saveGameState();

        rt.__test.setGame(null);
        rt.resumeGame();
        const resumedCpuIndex = rt.__test.getCpuPlayers().findIndex(Boolean);
        rt.__test.flushTimeouts();

        const resumed = rt.__test.getGame();
        assert.ok(resumed, testCase.name + ' resumed game');
        assert.notStrictEqual(resumed.currentPlayerIndex, resumedCpuIndex, testCase.name + ' advances to human');
        assert.strictEqual(resumed.phase, rt.GAME_PHASES.ROLL, testCase.name + ' human roll phase');
        assert.strictEqual(rt.localStorage.getItem('machikoroActiveCpuStep'), null, testCase.name + ' journal cleared');
        assert.ok(
            rt.window.__machikoroClientCheckpoints.some(entry =>
                entry.event === 'scheduleCPU-step-result' && entry.details.difficulty === 'strong'
            ),
            testCase.name + ' completed checkpoint'
        );
    }
});

runTest('integration: title screenではorphan gameScreen displayを勝手に復旧しない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.hideAllModals();
    rt.__test.elements.titleScreen.style.display = 'block';
    rt.__test.elements.gameScreen.style.display = 'none';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');

    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'none');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, true);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), 'true');
    assert.strictEqual(rt.localStorage.getItem('machikoroFreezeSnapshot'), null);
});

runTest('integration: restart後の未開始title状態をwatchdogがUI lock扱いしない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.elements.gameScreen.style.display = 'none';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.document.getElementById('confirmModal').style.display = 'flex';
    rt.document.body.classList.add('modal-open');
    rt.localStorage.setItem('machikoroFreezeSnapshot', 'old-freeze');

    rt.restartGame();
    assert.strictEqual(typeof rt.__test.elements.confirmOkBtn.onclick, 'function');
    rt.__test.elements.confirmOkBtn.onclick();
    rt.__test.runIntervals(1);
    rt.__test.advanceTime(6000);
    rt.__test.runIntervals(1);

    assert.strictEqual(rt.__test.getGame(), null);
    assert.strictEqual(rt.__test.elements.titleScreen.style.display, 'block');
    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'none');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(rt.document.getElementById('confirmModal').style.display, 'none');
    assert.strictEqual(rt.document.body.classList.contains('modal-open'), false);
    assert.strictEqual(rt.localStorage.getItem('machikoroFreezeSnapshot'), null);
    const reportCall = rt.__test.fetchCalls.find(call => call.url === '/api/client-error');
    assert.strictEqual(reportCall, undefined);
});
