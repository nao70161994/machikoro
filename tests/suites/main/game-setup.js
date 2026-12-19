const assert = require('assert');
const { createSequenceRandom, runTest } = require('../../helpers/test-utils');
const { loadMainRuntime } = require('../../helpers/main-runtime');

runTest('main changeCount は人数を2..10にクランプして表示を更新する', () => {
    const rt = loadMainRuntime();
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([{ type: 'human', difficulty: 'normal' }]);

    rt.changeCount(-5);
    assert.strictEqual(rt.__test.getSelectedCount(), 2);
    assert.strictEqual(rt.__test.elements.playerCount.textContent, '2人');

    rt.changeCount(20);
    assert.strictEqual(rt.__test.getSelectedCount(), 10);
    assert.strictEqual(rt.__test.elements.playerCount.textContent, '10人');
});

runTest('main renderPlayerSettings は CPU（最強）オプションを表示する', () => {
    const rt = loadMainRuntime();
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([{ type: 'cpu', difficulty: 'expert' }, { type: 'human', difficulty: 'normal' }]);

    rt.renderPlayerSettings();

    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('CPU（最強）'));
    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('value="expert"'));
    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('data-ui-change="localPlayerType"'));
    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('aria-label="プレイヤー1の種類"'));
    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('aria-label="プレイヤー2の名前"'));
    assert.ok(!rt.__test.elements.playerSettings.innerHTML.includes('onchange="onChangePlayerType'));
});

runTest('main renderPlayerSettings は学習AIの選択方針を説明する', () => {
    const rt = loadMainRuntime();
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([{ type: 'cpu', difficulty: 'rl' }, { type: 'human', difficulty: 'normal' }]);

    rt.renderPlayerSettings();

    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('2人用の複数モデルからランダム'));

    rt.__test.setSelectedCount(4);
    rt.__test.setPlayerSettings([
        { type: 'cpu', difficulty: 'rl' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);

    rt.renderPlayerSettings();

    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('多人数用の深層学習モデルから選び'));
});

runTest('main renderPlayerSettings は5人以上でも学習AIを選択できる', () => {
    const rt = loadMainRuntime();
    rt.__test.setSelectedCount(5);
    rt.__test.setPlayerSettings([
        { type: 'cpu', difficulty: 'rl' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
        { type: 'human', difficulty: 'normal' },
    ]);

    rt.renderPlayerSettings();

    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('value="rl" selected'));
    assert.ok(!rt.__test.elements.playerSettings.innerHTML.includes('value="rl" disabled'));
    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('脅威度上位3人の相手を見て判断します'));
});

runTest('main formatCpuSpeedLabel は超高速値を専用ラベルにする', () => {
    const rt = loadMainRuntime();

    assert.strictEqual(rt.formatCpuSpeedLabel(100), '超高速');
    assert.strictEqual(rt.formatCpuSpeedLabel(500), '0.5秒');
});

runTest('main restartGame はゲーム状態とUI lockを未開始状態へ完全リセットする', () => {
    const rt = loadMainRuntime();
    rt.startGame();
    assert.ok(rt.__test.getGame());

    rt.localStorage.setItem('savedGame', 'old');
    rt.localStorage.setItem('onlineSession', 'old-online');
    rt.localStorage.setItem('onlineGameStart', 'old-game-start');
    rt.localStorage.setItem('onlineActionLog', 'old-action-log');
    rt.localStorage.setItem('onlineStateSnapshot', 'old-state-snapshot');
    rt.localStorage.setItem('onlinePendingAction', 'old-pending-action');
    rt.localStorage.setItem('machikoroFreezeSnapshot', 'old-freeze');
    rt.localStorage.setItem('machikoroLifecycleStartSent', JSON.stringify({ signature: 'local|2|0', timestamp: Date.now() }));
    rt.__test.elements.gameScreen.style.display = 'block';
    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.titleScreen.inert = true;
    rt.__test.elements.titleScreen.setAttribute('aria-hidden', 'true');
    rt.document.getElementById('confirmModal').style.display = 'flex';
    rt.document.getElementById('pendingModal').style.display = 'flex';
    rt.document.body.classList.add('modal-open');
    rt.__test.setAutoSkipState(true, 123);
    const tokenBefore = rt.__test.getCpuScheduleToken();

    rt.restartGame();

    assert.strictEqual(rt.__test.getGame(), null);
    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), 'old-online');
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart'), 'old-game-start');
    assert.strictEqual(rt.localStorage.getItem('onlineActionLog'), 'old-action-log');
    assert.strictEqual(rt.localStorage.getItem('onlineStateSnapshot'), 'old-state-snapshot');
    assert.strictEqual(rt.localStorage.getItem('onlinePendingAction'), 'old-pending-action');
    assert.strictEqual(rt.localStorage.getItem('machikoroFreezeSnapshot'), null);
    assert.strictEqual(rt.localStorage.getItem('machikoroLifecycleStartSent'), null);
    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'none');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(rt.__test.elements.titleScreen.style.display, 'block');
    assert.strictEqual(rt.__test.elements.titleScreen.inert, false);
    assert.strictEqual(rt.__test.elements.titleScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(rt.document.getElementById('confirmModal').style.display, 'none');
    assert.strictEqual(rt.document.getElementById('pendingModal').style.display, 'none');
    assert.strictEqual(rt.document.body.classList.contains('modal-open'), false);
    assert.strictEqual(rt.document.getElementById('titleHeading').focused, true);
    assert.strictEqual(rt.__test.getAutoSkipPending(), false);
    assert.ok(rt.__test.getCpuScheduleToken() > tokenBefore);
    assert.ok(rt.counters.stopConfetti >= 1);
});

runTest('main通常開始・quick開始・再開始は保存resumeの旧世代を無効化する', () => {
    const ResumeState = require('../../../js/localResumePreloadState');
    for (const transition of ['start', 'quick', 'restart']) {
        const rt = loadMainRuntime();
        const resume = ResumeState.create();
        const request = resume.start();
        rt.cancelPendingLocalResume = () => resume.cancel();
        if (transition === 'start') rt.startGame();
        else if (transition === 'quick') rt.startQuickCpuGame();
        else rt.restartGame();
        assert.strictEqual(resume.finish(request.generation).accepted, false, transition);
        assert.strictEqual(resume.snapshot().pending, false, transition);
    }
});

runTest('main restart後のstartGameは古いgameScreen lockを引き継がず開始通知を再送できる', () => {
    const rt = loadMainRuntime();
    rt.startGame();
    assert.strictEqual(rt.fetchCalls.filter(call => call.url === '/api/game-lifecycle').length, 1);

    rt.__test.elements.gameScreen.inert = true;
    rt.__test.elements.gameScreen.setAttribute('aria-hidden', 'true');
    rt.__test.elements.gameScreen.style.display = 'none';
    rt.localStorage.setItem('machikoroFreezeSnapshot', 'old-freeze');
    rt.restartGame();
    rt.startGame();

    assert.ok(rt.__test.getGame());
    assert.strictEqual(rt.__test.elements.gameScreen.style.display, 'block');
    assert.strictEqual(rt.__test.elements.gameScreen.inert, false);
    assert.strictEqual(rt.__test.elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(rt.__test.elements.titleScreen.style.display, 'none');
    assert.strictEqual(rt.localStorage.getItem('machikoroFreezeSnapshot'), null);
    assert.strictEqual(rt.fetchCalls.filter(call => call.url === '/api/game-lifecycle').length, 2);
});

runTest('main local再戦は人数・player設定を保って新しいgameを開始する', () => {
    const rt = loadMainRuntime();
    const settings = [
        { type: 'human', difficulty: 'normal', name: 'Alice' },
        { type: 'cpu', difficulty: 'strong' },
        { type: 'human', difficulty: 'normal', name: 'Carol' },
    ];
    rt.__test.setSelectedCount(3);
    rt.__test.setPlayerSettings(settings);
    rt.startGameNow(3, settings);
    const firstGame = rt.__test.getGame();

    rt.GameSetupState.runtime.setCpuSpeed(4500);
    rt.__test.elements.cpuSpeed.value = '3000';
    assert.strictEqual(rt.rematchLocalGame(), undefined);
    assert.strictEqual(rt.GameSetupState.runtime.snapshot().cpuSpeed, 4500);
    assert.notStrictEqual(rt.__test.getGame(), firstGame);
    assert.strictEqual(rt.__test.getGame().players.length, 3);
    assert.strictEqual(rt.__test.getCpuPlayers().filter(Boolean).length, 1);
    assert.strictEqual(JSON.stringify(
        Array.from(rt.__test.getPlayerSettings(), setting => ({
            type: setting.type,
            difficulty: setting.difficulty,
        }))
    ), JSON.stringify(settings.map(setting => ({
        type: setting.type,
        difficulty: setting.difficulty,
    }))));
});

runTest('main createCpuPlayer は live v2simple 明示時も v2 既定modeを補う', () => {
    const rt = loadMainRuntime();
    const cpu = rt.createCpuPlayer('expert', {
        expertPurpose: "live",
        expertPreset: "v2simple",
    });

    assert.strictEqual(cpu.options.expertDiceMode, "strongCrowdThreshold");
    assert.strictEqual(cpu.options.expertRerollMode, "simple");
    assert.strictEqual(cpu.options.expertBuildMode, "ev");
    assert.strictEqual(cpu.options.expertBusinessMode, "simple");
    assert.strictEqual(cpu.options.expertComboMode, "core");
    assert.strictEqual(cpu.options.expertBuildTempoWeight, 0.03);
    assert.strictEqual(cpu.options.expertAirportSkipMode, "whenNoLandmark");
});

runTest('main createCpuPlayer は live expert 未指定presetを v2simple 既定modeにする', () => {
    const rt = loadMainRuntime();
    const cpu = rt.createCpuPlayer('expert', {
        expertPurpose: "live",
    });

    assert.strictEqual(cpu.options.expertPreset, "v2simple");
    assert.strictEqual(cpu.options.expertDiceMode, "strongCrowdThreshold");
    assert.strictEqual(cpu.options.expertRerollMode, "simple");
    assert.strictEqual(cpu.options.expertBuildMode, "ev");
    assert.strictEqual(cpu.options.expertBusinessMode, "simple");
    assert.strictEqual(cpu.options.expertComboMode, "core");
    assert.strictEqual(cpu.options.expertBuildTempoWeight, 0.03);
    assert.strictEqual(cpu.options.expertAirportSkipMode, "whenNoLandmark");
});

runTest('main createCpuPlayer は live CPU（最強）を v2simple 凍結候補に固定する', () => {
    const rt = loadMainRuntime();
    const cpu = rt.createCpuPlayer('expert', {
        expertPurpose: "live",
    });

    assert.strictEqual(cpu.options.expertPreset, "v2simple");
    assert.strictEqual(cpu.options.expertDiceMode, "strongCrowdThreshold");
    assert.strictEqual(cpu.options.expertRerollMode, "simple");
    assert.strictEqual(cpu.options.expertBuildMode, "ev");
    assert.strictEqual(cpu.options.expertInvestMode, "always");
    assert.strictEqual(cpu.options.expertTvMode, "simple");
    assert.strictEqual(cpu.options.expertBusinessMode, "simple");
    assert.notStrictEqual(cpu.options.expertBusinessMode, "harmfulGift");
    assert.strictEqual(cpu.options.expertCleaningMode, "simple");
    assert.strictEqual(cpu.options.expertHarborMode, "simple");
    assert.strictEqual(cpu.options.expertMoverMode, "simple");
    assert.strictEqual(cpu.options.expertRenovationMode, "simple");
    assert.strictEqual(cpu.options.expertComboMode, "core");
    assert.strictEqual(cpu.options.expertBuildTempoWeight, 0.03);
    assert.strictEqual(cpu.options.expertAirportSkipMode, "whenNoLandmark");
    assert.notStrictEqual(cpu.options.expertAirportSkipMode, "never");
});

runTest('main createCpuPlayer は live v2simple の明示modeを上書きしない', () => {
    const rt = loadMainRuntime();
    const cpu = rt.createCpuPlayer('expert', {
        expertPurpose: "live",
        expertPreset: "v2simple",
        expertBusinessMode: "simple",
        expertBuildTempoWeight: 0.2,
        expertAirportSkipMode: "none",
    });

    assert.strictEqual(cpu.options.expertBusinessMode, "simple");
    assert.strictEqual(cpu.options.expertBuildTempoWeight, 0.2);
    assert.strictEqual(cpu.options.expertAirportSkipMode, "none");
});

runTest('main createCpuPlayer は5人以上でも学習AIを生成する', () => {
    const rt = loadMainRuntime();

    const cpu = rt.createCpuPlayer('rl', { playerCount: 5, expertPurpose: "live" });

    assert.strictEqual(cpu.difficulty, 'rl');
    assert.strictEqual(cpu.options.playerCount, 5);
    assert.strictEqual(cpu.options.expertPurpose, "live");
    assert.deepStrictEqual(rt.__test.alerts, []);
});

runTest('main createCpuPlayer はRLモデル失敗時にCPU最強へ差し替えない', () => {
    const rt = loadMainRuntime();
    rt.RLModelPortfolio.createRandomCpu = () => { throw new Error('model unavailable'); };

    assert.throws(
        () => rt.createCpuPlayer('rl', { playerCount: 2, expertPurpose: "live" }),
        /model unavailable/
    );
    assert.deepStrictEqual(rt.__test.alerts, []);
});

runTest('main onChangePlayerType はRL選択時にモデルを先読みする', async () => {
    const rt = loadMainRuntime();
    rt.__test.setSelectedCount(3);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: 'A' },
        { type: 'human', difficulty: 'normal', name: 'B' },
        { type: 'human', difficulty: 'normal', name: 'C' },
    ]);

    rt.onChangePlayerType(1, 'rl');
    await Promise.resolve();

    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.__test.rlPreloadCalls.pop())), {
        playerCount: 3,
        options: { attempts: 3, retryDelayMs: 0 },
    });
});

runTest('main renderPlayerSettings はRLモデルloading中に開始ボタンを止める', () => {
    const rt = loadMainRuntime();
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: 'A' },
        { type: 'cpu', difficulty: 'rl', name: 'B' },
    ]);
    rt.RLModelPortfolio.eligibleLoadState = () => ({ status: 'loading', ready: 0, total: 3, errors: [] });

    rt.renderPlayerSettings();

    assert.strictEqual(rt.__test.elements.btnStart.disabled, true);
    assert.strictEqual(rt.__test.elements.btnStart.textContent, 'モデル読み込み中');
    assert.ok(rt.__test.elements.localRlModelStatus.textContent.includes('読み込んでいます'));
});

runTest('main renderPlayerSettings はRLモデルfailed時に再試行表示にする', () => {
    const rt = loadMainRuntime();
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: 'A' },
        { type: 'cpu', difficulty: 'rl', name: 'B' },
    ]);
    rt.RLModelPortfolio.eligibleLoadState = () => ({ status: 'failed', ready: 0, total: 3, errors: ['network'] });

    rt.renderPlayerSettings();

    assert.strictEqual(rt.__test.elements.btnStart.disabled, false);
    assert.strictEqual(rt.__test.elements.btnStart.textContent, 'モデルを再試行');
    assert.ok(rt.__test.elements.localRlModelStatus.textContent.includes('再試行'));
});

runTest('main startGame はRL preload中に設定が変わると古い開始を取り消す', async () => {
    const rt = loadMainRuntime();
    let resolvePreload;
    rt.RLModelPortfolio.preloadEligibleModels = (playerCount, options) => {
        rt.__test.rlPreloadCalls.push({ playerCount, options });
        return new Promise(resolve => { resolvePreload = resolve; });
    };
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: 'A' },
        { type: 'cpu', difficulty: 'rl', name: 'B' },
    ]);

    rt.startGame();
    rt.__test.setSelectedCount(4);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: 'A' },
        { type: 'cpu', difficulty: 'normal', name: 'B' },
        { type: 'cpu', difficulty: 'normal', name: 'C' },
        { type: 'cpu', difficulty: 'normal', name: 'D' },
    ]);
    resolvePreload([]);
    await Promise.resolve();

    assert.strictEqual(rt.__test.rlPreloadCalls[0].playerCount, 2);
    assert.strictEqual(rt.__test.getGame(), undefined);

    rt.startGame();
    assert.strictEqual(rt.__test.getGame().players.length, 4);
    assert.strictEqual(rt.__test.getCpuPlayers().length, 4);
});

runTest('main startGame はRL preload失敗時にゲームを開始しない', async () => {
    const rt = loadMainRuntime();
    rt.console = Object.assign({}, console, { error() {} });
    rt.RLModelPortfolio.preloadEligibleModels = () => Promise.reject(new Error('preload failed'));
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: 'A' },
        { type: 'cpu', difficulty: 'rl', name: 'B' },
    ]);

    rt.startGame();
    await Promise.resolve();
    await Promise.resolve();

    assert.strictEqual(rt.__test.getGame(), undefined);
    assert.ok(rt.__test.alerts.some(message => message.includes('読み込めませんでした')));
});

runTest('main 開始前確認は人数・参加者・速度・選択内容を確認してから開始する', () => {
    const rt = loadMainRuntime();
    let message = '';
    rt.beforeConfirm = value => { message = value; };
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: '花子' },
        { type: 'cpu', difficulty: 'strong', name: 'CPU太郎' },
    ]);
    rt.replaceEnabledCardSelection(['麦畑', 'パン屋']);
    rt.replaceEnabledLandmarkSelection(['駅']);
    rt.reviewGameSetup();
    assert.ok(message.includes('人数: 2人'));
    assert.ok(message.includes('花子（人間）'));
    assert.ok(message.includes('CPU太郎'));
    assert.ok(message.includes('CPU速度: 1.5秒'));
    assert.ok(message.includes('施設:'));
    assert.ok(message.includes('施設: 2種 / ランドマーク: 1種'));
    assert.ok(!message.includes('undefined'));
    assert.ok(message.includes('市場: 通常市場（全種類）'));
    assert.ok(message.includes('標準設定との差分:'));
    assert.ok(message.includes('・CPU（強）1人'));
    assert.ok(rt.__test.getGame());
});

runTest('main 中断データがある場合は新規対戦の自動保存を知らせ、同意前に開始しない', () => {
    for (const start of ['reviewGameSetup', 'startQuickCpuGame']) {
        const rt = loadMainRuntime();
        rt.getLocalSaveRepository = () => ({ exists: () => true });
        const prompts = [];
        rt.showConfirm = (message, onOk) => prompts.push({ message, onOk });
        rt[start]();
        assert.strictEqual(prompts.length, 1);
        assert.match(prompts[0].message, /自動保存.*履歴からも消える/);
        assert.ok(!rt.__test.getGame());
        prompts[0].onOk();
        assert.ok(rt.__test.getGame());
    }
});

runTest('main 開始前確認は標準設定なら変更なしと明示する', () => {
    const rt = loadMainRuntime();
    let message = '';
    rt.beforeConfirm = value => { message = value; };
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: 'A' },
        { type: 'human', difficulty: 'normal', name: 'B' },
    ]);
    rt.replaceEnabledCardSelection(rt.CARDS.map(card => card.name));
    rt.replaceEnabledLandmarkSelection(rt.Player.landmarkNames());
    rt.reviewGameSetup();
    assert.ok(message.includes('・標準設定のまま'));
});

runTest('main は参加URLのroom IDを入力してonline参加tabを開く', () => {
    const rt = loadMainRuntime({ joinRoomId: 'abc123' });
    assert.strictEqual(rt.elements.roomIdInput.value, 'ABC123');
    assert.strictEqual(rt.switchedTab, 'online');
    assert.strictEqual(rt.switchedOnlineTab, 'join');
    assert.ok(rt.elements.onlineStatus.textContent.includes('ABC123'));
});

runTest('main renderPlayerSettings は人間プレイヤーに名前入力欄を表示する', () => {
    const rt = loadMainRuntime();
    rt.__test.setSelectedCount(2);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: '太郎' },
        { type: 'cpu', difficulty: 'strong', name: 'unused' },
    ]);

    rt.renderPlayerSettings();

    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('value="太郎"'));
    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('data-ui-input="localPlayerName"'));
    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('data-player-index="0"'));
    assert.ok(!rt.__test.elements.playerSettings.innerHTML.includes('onChangePlayerName('));
    assert.ok(rt.__test.elements.playerSettings.innerHTML.includes('CPU（強）として統計を記録'));
});

runTest('main init は固定乱数でプレイヤー順シャッフル後も名前設定を反映する', () => {
    const rt = loadMainRuntime();
    rt.Math.random = createSequenceRandom([0.9, 0.0, 0.0]);
    rt.__test.setPlayerSettings([
        { type: 'human', difficulty: 'normal', name: '花子' },
        { type: 'cpu', difficulty: 'strong', name: 'ignored' },
        { type: 'human', difficulty: 'normal', name: '太郎' },
    ]);
    rt.__test.setEnabledCards(new Set(['麦畑', '鉱山', 'スタジアム']));
    rt.enabledLandmarks = new Set(['駅', '空港']);

    rt.init(3);

    const names = rt.__test.getGame().players.map(player => player.name);
    assert.deepStrictEqual(names, ['CPU（強）・1', '花子', '太郎']);
    assert.deepStrictEqual(Array.from(rt.__test.getCpuPlayers()[0].options.expertOpponentDifficulties), ['strong', 'human', 'human']);
    assert.strictEqual(rt.__test.getShopStock()['麦畑'], 6);
    assert.strictEqual(rt.__test.getShopStock()['スタジアム'], 3);
});

runTest('main init は10人開始時に不足設定を補い学習AIを維持する', () => {
    const rt = loadMainRuntime();
    rt.Math.random = () => 0;
    rt.__test.setPlayerSettings([
        { type: 'cpu', difficulty: 'rl', name: 'unused' },
        { type: 'cpu', difficulty: 'strong', name: 'unused' },
    ]);
    rt.__test.setEnabledCards(new Set(['麦畑', 'スタジアム']));
    rt.enabledLandmarks = new Set(['駅', '空港']);

    rt.init(10);

    const game = rt.__test.getGame();
    assert.strictEqual(game.players.length, 10);
    assert.ok(game.players.every(player => !player.name.includes('NaN')));
    assert.strictEqual(rt.__test.getShopStock()['スタジアム'], 10);
    const cpuDifficulties = rt.__test.getCpuPlayers().filter(Boolean).map(cpu => cpu.difficulty).sort().join(',');
    assert.strictEqual(cpuDifficulties, 'rl,strong');
    assert.deepStrictEqual(rt.__test.alerts, []);
});
