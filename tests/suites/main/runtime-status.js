const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadMainRuntime } = require('../../helpers/main-runtime');

runTest('winner streak globalsはUiWinner controllerだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/main.js'), 'utf8');
    assert.strictEqual(/^let winStreak\b/m.test(source), false);
    assert.strictEqual(/^let lastWinnerName\b/m.test(source), false);
});

runTest('tutorial globalsはUiTutorialSettings runtimeだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/main.js'), 'utf8');
    for (const field of require('../../../js/uiTutorialSettings').stateFields) {
        assert.strictEqual(new RegExp(`^let ${field}\\b`, 'm').test(source), false, field);
    }
});

runTest('game runtime globalsはGameRuntimeStateだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/main.js'), 'utf8');
    for (const field of require('../../../js/gameRuntimeState').fields) {
        assert.strictEqual(new RegExp(`^let ${field}\\b`, 'm').test(source), false, field);
    }
});

runTest('game setup globalsはGameSetupStateだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/main.js'), 'utf8');
    assert.strictEqual(source.includes('let selectedCount'), false);
    assert.strictEqual(source.includes('let playerSettings'), false);
    assert.strictEqual(source.includes('let cpuSpeed'), false);
});

runTest('CPU scheduler runtime stateはcontrollerだけが所有する', () => {
    const fs = require('fs');
    const path = require('path');
    const mainSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/main.js'), 'utf8');
    const onlineSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/online.js'), 'utf8');
    const storageSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/storage.js'), 'utf8');
    const appShellSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/appShell.js'), 'utf8');
    const appShellRuntimeEffectsSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/appShellRuntimeEffects.js'), 'utf8');
    const appShellObservationRuntimeSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/appShellObservationRuntime.js'), 'utf8');
    for (const source of [mainSource, onlineSource, storageSource, appShellSource, appShellRuntimeEffectsSource, appShellObservationRuntimeSource]) {
        assert.ok(!source.includes('let cpuScheduleToken'));
        assert.ok(!source.includes('let cpuStepScheduledUntil'));
        assert.ok(!source.includes('let cpuPendingStepToken'));
    }
    const schedulerRuntimeSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/cpuTurnSchedulerRuntime.js'), 'utf8');
    assert.ok(mainSource.includes('CpuTurnSchedulerRuntime.createRuntime'));
    assert.ok(schedulerRuntimeSource.includes('policy.createController()'));
    assert.ok(mainSource.includes('function invalidateCpuScheduleChain()'));
    assert.ok(onlineSource.includes('invalidateCpuSchedule: () => typeof invalidateCpuScheduleChain'));
    assert.ok(onlineSource.includes('onlineClientEffects.invalidateCpuSchedule()'));
    assert.ok(storageSource.includes('invalidateCpuScheduleChain()'));
    assert.ok(appShellSource.includes('runtimeEffects: appShellRuntimeEffects'));
    assert.ok(appShellObservationRuntimeSource.includes('runtimeEffects.schedulerSnapshot()'));
    assert.ok(appShellRuntimeEffectsSource.includes("resolveDependency('cpuSchedulerStateController')"));
});

runTest('main page activation stateはlifecycle controllerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/main.js'), 'utf8');
    assert.strictEqual(source.includes('cpuResumeSchedulerBound'), false);
    assert.strictEqual(source.includes('let pageHiddenAt'), false);
    const runtimeSource = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/pageActivationRuntime.js'), 'utf8');
    assert.ok(source.includes('PageActivationRuntime.createRuntime'));
    assert.ok(runtimeSource.includes('pagePolicy.createLifecycleController()'));
    assert.ok(runtimeSource.includes('lifecycleController.claimBinding()'));
});

runTest('local game start pendingはcontrollerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/main.js'), 'utf8');
    assert.strictEqual(source.includes('let localGameStartPending'), false);
    const runtimeSource = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/localGameStartRuntime.js'), 'utf8');
    assert.ok(source.includes('LocalGameStartRuntime.createRuntime'));
    assert.ok(runtimeSource.includes('startPolicy.createPendingController()'));
});

runTest('auto skip schedule stateはcontrollerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/main.js'), 'utf8');
    const runtimeSource = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/mainAutoSkipRuntime.js'), 'utf8');
    assert.strictEqual(source.includes('let autoSkipPending'), false);
    assert.strictEqual(source.includes('let autoSkipTimeout'), false);
    assert.ok(source.includes('MainAutoSkipRuntime.createRuntime({'));
    assert.ok(runtimeSource.includes('dependencies.policy.createScheduleController()'));
});

runTest('delayed human action schedule stateはcontrollerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/main.js'), 'utf8');
    assert.strictEqual(source.includes('let delayedHumanActionPending'), false);
    assert.strictEqual(source.includes('let delayedHumanActionTimeout'), false);
    assert.strictEqual(source.includes('let delayedHumanActionToken'), false);
    assert.strictEqual(source.includes('let delayedHumanActionState'), false);
    const runtimeSource = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/pageActivationRuntime.js'), 'utf8');
    assert.ok(source.includes('PageActivationRuntime.createRuntime'));
    assert.ok(runtimeSource.includes('delayedPolicy.createScheduleController()'));
});

runTest('main UI handler binding stateはdelegation controllerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/main.js'), 'utf8');
    assert.strictEqual(source.includes('let delegatedUiHandlersBound'), false);
    assert.strictEqual(source.includes('let staticUiHandlersBound'), false);
    const runtimeSource = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/mainUiEventRuntime.js'), 'utf8');
    assert.ok(source.includes('MainUiEventRuntime.createRuntime'));
    assert.ok(runtimeSource.includes('delegation.createBindingController()'));
});

runTest('main storage helperは共通facadeでget/removeと例外fallbackを維持する', () => {
    const rt = loadMainRuntime();
    rt.localStorage.setItem('testKey', 'value');
    assert.strictEqual(rt.safeMainStorageGet('testKey', 'fallback'), 'value');
    rt.safeMainStorageRemove('testKey');
    assert.strictEqual(rt.localStorage.getItem('testKey'), null);
    rt.localStorage.getItem = () => { throw new Error('blocked'); };
    assert.strictEqual(rt.safeMainStorageGet('testKey', 'fallback'), 'fallback');
});

runTest('main dice displayはpure viewを既存DOMへ反映する', () => {
    const rt = loadMainRuntime();
    let dismissCount = 0;
    // ui.js is loaded before main.js in the product; supply its collaborator
    // in this isolated main runtime and verify rolling uses the shared dismiss.
    rt.dismissTurnGreeting = () => { dismissCount++; };
    rt.updateDiceDisplay([], false);
    assert.strictEqual(rt.__test.elements.diceResult.style.opacity, '0.2');
    assert.strictEqual(
        rt.__test.elements.diceResult.innerHTML,
        rt.UiDiceDisplay.buildView([]).html
    );

    rt.updateDiceDisplay([2, 6], false);
    assert.strictEqual(rt.__test.elements.diceResult.style.opacity, '1');
    assert.ok(rt.__test.elements.diceResult.innerHTML.includes(rt.renderDiceFace(2)));
    assert.ok(rt.__test.elements.diceResult.innerHTML.includes(rt.renderDiceFace(6)));

    assert.strictEqual(dismissCount, 0);
    rt.updateDiceDisplay(null, true);
    assert.strictEqual(dismissCount, 1);
    assert.ok(rt.__test.elements.diceResult.innerHTML.includes('dice-face rolling'));
    assert.strictEqual(rt.__test.elements.diceResult.style.opacity, '1');
});

runTest('main 稼働状況は通常の人間手番を省略してCPU処理中だけDOMへ反映する', () => {
    const rt = loadMainRuntime();
    const game = {
        phase: 'roll',
        currentPlayerIndex: 0,
        players: [{ name: 'Alice' }, { name: 'CPU 1' }],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
        checkWinner() { return null; },
    };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, { difficulty: 'normal' }]);
    let activity = rt.__test.updateGameActivityStatus(1000);
    assert.strictEqual(activity.kind, 'ready');
    assert.strictEqual(rt.__test.elements.gameActivityStatus.style.display, 'none');
    assert.strictEqual(rt.__test.elements.gameActivityStatusLabel.textContent, '');
    assert.strictEqual(rt.__test.elements.gameConnectivityPanel.classList.contains('is-local-cpu-activity'), false);

    game.currentPlayerIndex = 1;
    activity = rt.__test.updateGameActivityStatus(2000);
    assert.strictEqual(activity.kind, 'waiting');
    assert.strictEqual(rt.__test.elements.gameActivityStatusLabel.textContent, 'CPU 1が処理中');
    assert.strictEqual(rt.__test.elements.gameConnectivityPanel.classList.contains('is-local-cpu-activity'), true);
    activity = rt.__test.updateGameActivityStatus(13000);
    assert.strictEqual(activity.kind, 'checking');
    assert.strictEqual(rt.__test.elements.gameActivityStatus.classList.contains('is-checking'), true);
    assert.strictEqual(rt.__test.elements.gameConnectivityPanel.classList.contains('is-local-cpu-activity'), false);
    assert.strictEqual(rt.__test.elements.gameActivityStatusElapsed.textContent, '・11秒');
});

runTest('main 稼働状況は通知DOM更新後にカード卓の寸法を同期する', () => {
    const rt = loadMainRuntime();
    const observed = [];
    rt.CardBoardField = { syncViewport() {
        observed.push({
            display: rt.__test.elements.gameConnectivityPanel.style.display,
            label: rt.__test.elements.gameActivityStatusLabel.textContent,
        });
    } };
    const game = {
        phase: 'roll', currentPlayerIndex: 0,
        players: [{ name: 'Alice' }, { name: 'CPU 1' }],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
        checkWinner() { return null; },
    };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, { difficulty: 'normal' }]);
    rt.__test.updateGameActivityStatus(1000);
    game.currentPlayerIndex = 1;
    rt.__test.updateGameActivityStatus(2000);
    assert.deepStrictEqual(observed, [
        { display: 'none', label: '' },
        { display: 'grid', label: 'CPU 1が処理中' },
    ]);
});

runTest('main オンラインの案内は建設・取消・IT積立に合わせて手番と待機側で更新する', () => {
    const rt = loadMainRuntime();
    const game = {
        phase: 'build', currentPlayerIndex: 0,
        players: [{ name: 'Alice' }, { name: 'Bob' }],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
        checkWinner() { return null; },
    };
    rt.__test.setGame(game);
    rt.__test.setCpuPlayers([null, null]);
    const online = rt.OnlineRuntimeState.runtime;
    online.setOnline(true);
    online.setSocket({ connected: true });
    for (const index of [0, 1]) {
        online.setCurrentPlayerIndex(index);
        for (const [phase, builtThisTurn, pendingIT, expected, waiting] of [
            ['build', false, false, '施設を建設するか、ターンを終了してください', '建設を検討中'],
            ['build', true, false, '建設済みです。ターンを終了してください', '建設済み'],
            ['build', false, false, '施設を建設するか、ターンを終了してください', '建設を検討中'],
            ['pending', false, true, 'ITベンチャーの積立を確認してください', 'ITベンチャーの積立を確認中'],
        ]) {
            Object.assign(game, { phase, builtThisTurn, pendingIT });
            rt.__test.updateGameActivityStatus(1000);
            assert.strictEqual(rt.__test.elements.gameActivityStatusLabel.textContent, index === 0
                ? `あなたの操作：${expected}` : `Aliceの手番・${waiting}`);
        }
    }
});

runTest('main 稼働状況はオンライン対戦のオフラインと復帰案内をDOMへ反映する', () => {
    const rt = loadMainRuntime();
    rt.__test.setGame({
        phase: 'roll',
        currentPlayerIndex: 0,
        players: [{ name: 'Alice' }],
        currentPlayer() { return this.players[0]; },
        checkWinner() { return null; },
    });
    rt.OnlineRuntimeState.runtime.setOnline(true);
    rt.navigator.onLine = false;
    const activity = rt.__test.updateGameActivityStatus(1000);
    assert.strictEqual(activity.kind, 'offline');
    assert.strictEqual(rt.__test.elements.gameConnectivityPanel.style.display, 'grid');
    assert.strictEqual(rt.__test.elements.gameActivityStatusLabel.textContent, 'オフライン中');
    assert.strictEqual(rt.__test.elements.gameConnectivityPanel.classList.contains('is-local-cpu-activity'), false);
    assert.strictEqual(rt.__test.elements.gameConnectionQuality.textContent, '通信：オフライン');
    assert.strictEqual(rt.__test.elements.gameConnectionQuality.classList.contains('is-offline'), true);
});

runTest('main 稼働状況はwatchdogの実復旧結果をDOMへ反映する', () => {
    const rt = loadMainRuntime();
    rt.__test.setGame({
        phase: 'roll',
        currentPlayerIndex: 0,
        players: [{ name: 'Alice' }],
        currentPlayer() { return this.players[0]; },
        checkWinner() { return null; },
    });
    rt.__test.updateGameActivityWatchdogStatus({ stage: 'recovering' }, 1000);
    assert.strictEqual(rt.__test.elements.gameActivityStatusLabel.textContent, '停止を検知：自動復旧中');
    rt.__test.updateGameActivityWatchdogStatus({ stage: 'recovered' }, 1000);
    rt.__test.updateGameActivityStatus(1750);
    assert.strictEqual(rt.__test.elements.gameActivityStatus.classList.contains('is-recovered'), true);
    assert.strictEqual(rt.__test.elements.gameActivityStatusLabel.textContent, '自動復旧しました');
});

runTest('main coin animationはpure viewとDOMを同期しCSS演出が終わってから削除する', () => {
    const rt = loadMainRuntime();
    const box = makeElement();
    const coinRow = makeElement();
    let appended = null;
    let appendedTo = null;
    let removed = 0;
    const soundCalls = [];
    box.appendChild = element => { appended = element; appendedTo = box; };
    box.querySelector = selector => selector === '.player-coin-row' ? coinRow : null;
    coinRow.appendChild = element => { appended = element; appendedTo = coinRow; };
    rt.document.querySelectorAll = selector => selector === '.player-box' ? [box] : [];
    rt.document.createElement = () => makeElement({ remove() { removed++; } });
    rt.playSound = (name, options) => { if (name === 'coin') soundCalls.push({ name, options }); };

    rt.showCoinAnimation(0, 4);
    assert.strictEqual(box.style.position, undefined);
    assert.strictEqual(appendedTo, coinRow);
    assert.strictEqual(appended.className, 'coin-float coin-gain');
    assert.strictEqual(appended.textContent, '+4🪙');
    assert.strictEqual(rt.__test.getLastTimeoutDelay(), 1400);
    assert.strictEqual(soundCalls.length, 1);
    assert.strictEqual(soundCalls[0].name, 'coin');
    assert.strictEqual(soundCalls[0].options.large, false);
    assert.strictEqual(rt.__test.getTimeoutCount(), 1);

    rt.__test.flushTimeouts();
    assert.strictEqual(removed, 1);

    rt.document.documentElement = { dataset: { design: 'sunset' } };
    rt.showCoinAnimation(0, -2);
    assert.strictEqual(appended.innerHTML, '-2<svg class="card-coin-mark" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#coin"></use></svg>');
    assert.strictEqual(appended.textContent, '');
    assert.strictEqual(appended.getAttribute('aria-label'), '-2コイン');

    rt.showCoinAnimation(0, 5);
    assert.strictEqual(appended.className, 'coin-float coin-gain coin-gain-large');
    assert.strictEqual(appended.getAttribute('aria-label'), '+5コイン');
    assert.strictEqual(soundCalls.length, 2);
    assert.strictEqual(soundCalls[1].name, 'coin');
    assert.strictEqual(soundCalls[1].options.large, true);
});
