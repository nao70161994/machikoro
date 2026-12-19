const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');

runTest('ui storage境界は既存keyと値形式を共通facade経由で保持する', () => {
    const { context } = loadUiRuntime();

    context.setTutorialEnabled(true);
    context.onChangeTutorialLevel('advanced');
    const trace = context.recordFlowTrace('ui-storage-contract', { ok: true });

    assert.strictEqual(context.localStorage.getItem('tutorialEnabled'), 'true');
    assert.strictEqual(context.localStorage.getItem('tutorialLevel'), 'advanced');
    assert.deepStrictEqual(
        JSON.parse(context.localStorage.getItem('machikoroLastFlowTrace')),
        JSON.parse(JSON.stringify(trace))
    );
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/ui.js'), 'utf8');
    assert.strictEqual(source.includes('localStorage'), false);
});

runTest('ui card select handler bindingはcontrollerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/ui.js'), 'utf8');
    assert.strictEqual(source.includes('cardSelectModalHandlersBound'), false);
    assert.ok(source.includes('UiCardSelect.createBindingController()'));
    assert.ok(source.includes('cardSelectModalBindingController.claim()'));
});

runTest('ui pending modal更新stateはeffect controllerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/ui.js'), 'utf8');
    assert.strictEqual(source.includes('isUpdatingPendingModalContent'), false);
    assert.ok(source.includes('UiPendingEffects.createUpdateController()'));
    assert.ok(source.includes('pendingModalUpdateController.run('));
    assert.ok(source.includes('UiPendingEffects.createFocusController()'));
});

runTest('ui transient stateはeager controllerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/ui.js'), 'utf8');
    assert.ok(!source.includes('let activeGameTurnStateController'));
    assert.ok(!source.includes('let turnAnnouncerTimerController'));
    assert.ok(!source.includes('let buildMenuFilterController'));
    assert.ok(!source.includes('getActiveGameTurnStateController'));
    assert.ok(!source.includes('getBuildMenuFilterController'));
    assert.ok(source.includes('UiGameStatusEffects.createTurnStateController()'));
    assert.ok(source.includes('UiTurnAnnouncer.createTimerController()'));
    assert.ok(source.includes('UiBuildMenu.createFilterController()'));
});

runTest('card selection replacementは中立runtimeだけが所有する', () => {
    const fs = require('fs');
    const path = require('path');
    const readSource = file => fs.readFileSync(path.join(__dirname, '../../..', file), 'utf8');
    const uiSource = readSource('js/ui.js');
    const stateSource = readSource('js/gameSelectionState.js');

    assert.ok(stateSource.includes('const runtime = createController({'));
    assert.ok(stateSource.includes('function replaceEnabledCardSelection(values)'));
    assert.ok(stateSource.includes('function replaceEnabledLandmarkSelection(values)'));
    for (const file of ['js/ui.js', 'js/main.js', 'js/online.js', 'js/storage.js']) {
        const source = readSource(file);
        assert.strictEqual(/^let enabledCards\b/m.test(source), false, file);
        assert.strictEqual(/^let enabledLandmarks\b/m.test(source), false, file);
    }
    assert.ok(uiSource.includes('syncCardSelectStateFromRuntime'));
});

runTest('ui storage境界はstorage取得拒否を外へ伝播しない', () => {
    const { context } = loadUiRuntime();
    Object.defineProperty(context, 'localStorage', {
        configurable: true,
        get() { throw new Error('storage blocked'); },
    });

    assert.doesNotThrow(() => context.setTutorialEnabled(false));
    assert.doesNotThrow(() => context.onChangeTutorialLevel('beginner'));
    assert.doesNotThrow(() => context.recordFlowTrace('blocked-storage'));
});

runTest('tutorial control wrapperはpure viewをcheckbox・button・levelへ反映する', () => {
    const { context, elements } = loadUiRuntime();

    context.onToggleTutorial(true);
    context.onChangeTutorialLevel('advanced');
    assert.strictEqual(elements.tutorialEnabled.checked, true);
    assert.strictEqual(elements.tutorialLevel.value, 'advanced');
    assert.strictEqual(elements.btnTutorialToggle.textContent, 'ガイド ON');
    assert.strictEqual(elements.btnTutorialLevel.textContent, '上級者');
    assert.strictEqual(elements.btnTutorialToggle.classList.contains('active'), true);
    assert.strictEqual(elements.btnTutorialLevel.classList.contains('active'), true);
    assert.strictEqual(elements.btnTutorialToggle.getAttribute('aria-pressed'), 'true');
    assert.strictEqual(elements.btnTutorialLevel.getAttribute('aria-label'), 'チュートリアルの詳しさ、現在 上級者向け');

    context.onToggleTutorial(false);
    assert.strictEqual(elements.tutorialEnabled.checked, false);
    assert.strictEqual(elements.tutorialLevel.value, 'advanced');
    assert.strictEqual(elements.btnTutorialToggle.textContent, 'ガイド OFF');
    assert.strictEqual(elements.btnTutorialLevel.textContent, '上級者');
    assert.strictEqual(elements.btnTutorialToggle.classList.contains('active'), false);
    assert.strictEqual(elements.btnTutorialLevel.classList.contains('active'), false);
    assert.strictEqual(elements.btnTutorialToggle.getAttribute('aria-pressed'), 'false');
    assert.strictEqual(elements.btnTutorialLevel.getAttribute('aria-label'), 'チュートリアルの詳しさ、現在 上級者向け');

    context.onChangeTutorialLevel('invalid');
    assert.strictEqual(elements.tutorialLevel.value, 'beginner');
    assert.strictEqual(elements.btnTutorialLevel.getAttribute('aria-label'), 'チュートリアルの詳しさ、現在 初心者向け');
});

runTest('ガイドの再描画は開閉ボタンのフォーカスを維持し、他の操作中には奪わない', () => {
    const { context, elements } = loadUiRuntime();
    context.document.documentElement = { dataset: { design: 'cardboard' } };
    context.game = {
        phase: 'roll', currentPlayerIndex: 0, players: [{ name: '街1', coins: 3 }, { name: '街2' }],
        currentPlayer() { return this.players[0]; },
        checkWinner() { return null; },
    };
    const box = elements.tutorialBox;
    let disclosure;
    let html;
    box.querySelector = selector => selector === 'summary' ? disclosure?.querySelector(selector) : disclosure;
    Object.defineProperty(box, 'innerHTML', {
        get() { return html; },
        set(value) {
            html = value;
            if (context.document.activeElement === disclosure?.querySelector('summary')) context.document.activeElement = null;
            const summary = makeElement({ focus() { context.document.activeElement = summary; } });
            disclosure = makeElement({ open: value.includes(' open>'), querySelector: () => summary });
        },
    });
    context.setTutorialEnabled(true);
    disclosure.open = true;
    disclosure.querySelector('summary').focus();
    context.game.players[0].coins++;
    context.renderTutorial();
    assert.strictEqual(disclosure.open, true);
    assert.strictEqual(context.document.activeElement, disclosure.querySelector('summary'));
    context.document.activeElement = elements.btnRoll;
    context.game.players[0].coins++;
    context.renderTutorial();
    assert.strictEqual(context.document.activeElement, elements.btnRoll);
});

runTest('switchTab は stats タブ表示時に renderStats とaria-selectedを更新する', () => {
    const { context, elements } = loadUiRuntime();

    context.switchTab('stats');

    assert.strictEqual(elements.tabContentLocal.style.display, 'none');
    assert.strictEqual(elements.tabContentOnline.style.display, 'none');
    assert.strictEqual(elements.tabContentStats.style.display, 'block');
    assert.strictEqual(context.renderStatsCalls, 1);
    assert.strictEqual(elements.tabLocal.getAttribute('aria-selected'), 'false');
    assert.strictEqual(elements.tabOnline.getAttribute('aria-selected'), 'false');
    assert.strictEqual(elements.tabStats.getAttribute('aria-selected'), 'true');
});

runTest('switchOnlineTab は online tab のaria-selectedを更新する', () => {
    const { context, elements } = loadUiRuntime();

    context.switchOnlineTab('join');

    assert.strictEqual(elements.onlineCreate.style.display, 'none');
    assert.strictEqual(elements.onlineJoin.style.display, 'block');
    assert.strictEqual(elements.onlineTabCreate.getAttribute('aria-selected'), 'false');
    assert.strictEqual(elements.onlineTabJoin.getAttribute('aria-selected'), 'true');
});

runTest('toggleLog wrapperはpure viewでicon・ARIA・classを同期する', () => {
    const { context, elements } = loadUiRuntime();

    assert.strictEqual(context.toggleLog(), true);
    assert.strictEqual(elements.log.classList.contains('collapsed'), true);
    assert.strictEqual(elements.logSummary.classList.contains('collapsed'), false);
    assert.strictEqual(elements.logToggleIcon.textContent, '▶');
    assert.strictEqual(elements.logHeader.classList.contains('collapsed'), true);
    assert.strictEqual(elements.logHeader.getAttribute('aria-expanded'), 'false');

    assert.strictEqual(context.toggleLog(), true);
    assert.strictEqual(elements.log.classList.contains('collapsed'), false);
    assert.strictEqual(elements.logSummary.classList.contains('collapsed'), false);
    assert.strictEqual(elements.logToggleIcon.textContent, '▼');
    assert.strictEqual(elements.logHeader.classList.contains('collapsed'), false);
    assert.strictEqual(elements.logHeader.getAttribute('aria-expanded'), 'true');
});

runTest('初回ゲーム表示は画面幅に合わせてログ状態とARIAを両方向へ同期する', () => {
    for (const [isMobile, expectedExpanded] of [[true, 'false'], [false, 'true']]) {
        const { context, elements } = loadUiRuntime();
        elements.gameScreen.style.display = 'block';
        context.document.documentElement = { dataset: { design: 'sunset' } };
        context.window = { matchMedia: () => ({ matches: isMobile }) };

        context.syncInitialGameLogPresentation();

        assert.strictEqual(elements.logHeader.getAttribute('aria-expanded'), expectedExpanded);
        assert.strictEqual(elements.log.classList.contains('collapsed'), isMobile);
    }
});
