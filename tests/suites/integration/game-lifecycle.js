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

runTest('integration: クイック開始後に設定を読み直して人間に戻すと、CPU表示名を引き継がない', () => {
    for (const names of [null, ['太郎', '花子']]) {
        const rt = loadIntegrationRuntime();
        if (names) rt.__test.setPlayerSettings(names.map(name => ({ type: 'human', difficulty: 'normal', name })));
        rt.startQuickCpuGame();
        const expected = names || ['プレイヤー1', 'プレイヤー2'];
        const players = rt.__test.getGame().players;
        assert.ok(players.some(player => player.name === expected[0]));
        assert.ok(players.some(player => /^CPU（普通）・[12]$/.test(player.name)));
        const title = loadIntegrationRuntime();
        title.localStorage.setItem('playerSettings', rt.localStorage.getItem('playerSettings'));
        title.loadSettings();
        assert.strictEqual(title.GameSetupState.runtime.snapshot().playerSettings[1].type, 'cpu');
        title.onChangePlayerType(1, 'human');
        assert.deepStrictEqual(Array.from(title.GameSetupState.runtime.snapshot().playerSettings, setting => setting.name), expected);
    }
});

runTest('integration: 中断は保存を検証して履歴を残し、建設済みの対局へ復帰する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    const buttons = rt.__test.elements;
    game.currentPlayer().coins = 8;
    game.phase = rt.GAME_PHASES.BUILD;
    assert.strictEqual(rt.__test.runLocalEngineAction('buildCard', { cardName: '麦畑' }), true);
    rt.__test.getGame().turnCount = 4;
    rt.saveGameState();
    const saved = rt.localStorage.getItem('savedGame');
    rt.restartGame();
    assert.strictEqual(buttons.confirmSuspendBtn.hidden, false);
    assert.strictEqual(buttons.confirmOkBtn.textContent, '保存と履歴を削除');
    const staleChoice = buttons.confirmSuspendBtn.onclick;
    buttons.confirmCancelBtn.onclick();
    assert.strictEqual(rt.localStorage.getItem('savedGame'), saved);
    rt.showConfirm('別の確認', () => {});
    assert.strictEqual(buttons.confirmSuspendBtn.hidden, true);
    assert.strictEqual(buttons.confirmOkBtn.textContent, 'はい');
    staleChoice();
    assert.ok(rt.__test.getGame());
    buttons.confirmCancelBtn.onclick();
    rt.restartGame();
    buttons.confirmSuspendBtn.onclick();
    assert.strictEqual(rt.__test.getGame(), null);
    assert.strictEqual(buttons.titleScreen.style.display, 'block');
    assert.ok(rt.localStorage.getItem('savedGame'));
    assert.ok(rt.localStorage.getItem('savedGameHistoryV1'));
    rt.resumeGame();
    const restored = rt.__test.getGame();
    assert.strictEqual(restored.turnCount, 4);
    assert.strictEqual(restored.currentPlayer().coins, 7);
    assert.strictEqual(restored.builtThisTurn, true);
    assert.strictEqual(restored.currentPlayer().countCard('麦畑'), 2);
});

runTest('integration: 中断を選ぶ前に勝者が決まると中断と削除の古い操作を破棄する', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    rt.restartGame();
    const buttons = rt.__test.elements;
    const suspend = buttons.confirmSuspendBtn.onclick;
    const remove = buttons.confirmOkBtn.onclick;
    for (const name of rt.enabledLandmarks) game.players[1].landmarks[name] = true;
    rt.render();
    assert.strictEqual(buttons.confirmModal.style.display, 'none');
    suspend();
    remove();
    assert.strictEqual(rt.__test.getGame(), game);
    assert.strictEqual(buttons.gameScreen.style.display, 'block');
    assert.strictEqual(buttons.status.classList.contains('game-winner'), true);
});

runTest('integration: 保存を再読込できないときは中断操作で対局や手番を失わない', () => {
    const rt = loadIntegrationRuntime();
    const game = rt.__test.startLocalGame();
    const buttons = rt.__test.elements;
    const save = rt.saveGameState;
    let verified = false;
    rt.saveGameState = options => {
        verified = options?.verifyReadable === true;
        return { saved: false };
    };
    rt.restartGame();
    buttons.confirmSuspendBtn.onclick();
    assert.strictEqual(verified, true);
    assert.strictEqual(rt.__test.getGame(), game);
    assert.strictEqual(buttons.gameScreen.style.display, 'block');
    assert.strictEqual(buttons.confirmModal.style.display, 'none');
    rt.saveGameState = save;
    rt.restartGame();
    buttons.confirmSuspendBtn.onclick();
    assert.strictEqual(rt.__test.getGame(), null);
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
    assert.strictEqual(rt.__test.elements.confirmOkBtn.textContent, '保存と履歴を削除');
    assert.strictEqual(rt.__test.elements.confirmModal.getAttribute('data-confirm-intent'), 'delete');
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
