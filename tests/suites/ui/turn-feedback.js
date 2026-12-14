const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');

runTest('cardboard手番通知は市場を覆わずHUDを強調し1300msと明示取消で解除する', () => {
    const { context, elements } = loadUiRuntime();
    context.document.documentElement = { dataset: { design: 'cardboard' } };
    context.showTurnAnnouncer('街1', false, 0);
    const board = elements.cardboardBoard;
    assert.strictEqual(elements.turnAnnouncer.style.display, 'none');
    assert.strictEqual(board.classList.contains('cardboard-turn-cue'), true);
    assert.strictEqual(elements.turnStatusAnnouncer.textContent, 'プレイヤー1、人間、街1 のターン');
    assert.deepStrictEqual(context.timeoutDelays, [1300]);
    context.lastTimeout();
    assert.strictEqual(board.classList.contains('cardboard-turn-cue'), false);
    assert.deepStrictEqual(context.timeoutDelays, [1300, 400]);
    context.lastTimeout();
    assert.strictEqual(elements.turnAnnouncer.style.display, 'none');
    context.showTurnAnnouncer('街2', true, 1);
    assert.strictEqual(board.classList.contains('cardboard-turn-cue'), true);
    context.dismissTurnGreeting();
    assert.strictEqual(board.classList.contains('cardboard-turn-cue'), false);
    assert.strictEqual(elements.turnAnnouncer.style.display, 'none');
    assert.strictEqual(elements.turnStatusAnnouncer.textContent, 'プレイヤー2、CPU、街2 のターン');
});

runTest('turn announcer wrapperはpure viewと既存timer/DOM順を維持する', () => {
    const { context, elements } = loadUiRuntime();

    context.showTurnAnnouncer('CPU 1', true, 1);

    assert.strictEqual(elements.turnAnnouncer.style.display, 'flex');
    assert.strictEqual(elements.turnAnnouncerText.textContent, '🤖 CPU 1 のターン');
    assert.strictEqual(
        elements.turnStatusAnnouncer.textContent,
        'プレイヤー2、CPU、CPU 1 のターン'
    );
    assert.strictEqual(elements.turnAnnouncer.classList.contains('hiding'), false);
    assert.deepStrictEqual(context.timeoutDelays, [1300]);

    context.lastTimeout();
    assert.strictEqual(elements.turnAnnouncer.classList.contains('hiding'), true);
    assert.deepStrictEqual(context.timeoutDelays, [1300, 400]);

    context.lastTimeout();
    assert.strictEqual(elements.turnAnnouncer.style.display, 'none');
    assert.strictEqual(elements.turnAnnouncer.classList.contains('hiding'), false);
    assert.strictEqual(
        elements.turnStatusAnnouncer.textContent,
        'プレイヤー2、CPU、CPU 1 のターン'
    );
    assert.strictEqual(context.announcerTimer, null);
});

runTest('showNotice は non-blocking toast で通知する', () => {
    const { context, elements } = loadUiRuntime();

    context.showNotice('通知テスト');

    assert.deepStrictEqual(context.alertMessages, []);
    assert.strictEqual(elements.noticeToast.style.display, 'flex');
    assert.strictEqual(elements.noticeToastMessage.textContent, '通知テスト');
    assert.strictEqual(elements.noticeToast.getAttribute('aria-live'), 'polite');
    context.hideNotice();
    assert.strictEqual(elements.noticeToast.style.display, 'none');
});

runTest('notice toastは閉鎖時に内部focusだけを現在画面へ戻す', () => {
    const manual = loadUiRuntime();
    manual.context.showNotice('手動で閉じる通知');
    manual.context.document.activeElement = makeElement({
        parentElement: manual.elements.noticeToast,
    });
    manual.context.hideNotice();
    assert.strictEqual(manual.elements.status.focused, true);

    const automatic = loadUiRuntime();
    automatic.context.showNotice('自動で閉じる通知');
    automatic.context.document.activeElement = makeElement({
        parentElement: automatic.elements.noticeToast,
    });
    automatic.context.lastTimeout();
    assert.strictEqual(automatic.elements.status.focused, true);

    const outside = loadUiRuntime();
    const externalControl = makeElement();
    outside.context.document.activeElement = externalControl;
    outside.context.showNotice('他所にfocusがある通知');
    outside.context.hideNotice();
    assert.strictEqual(outside.elements.status.focused, undefined);
    assert.strictEqual(outside.context.document.activeElement, externalControl);
});

runTest('showNotice は重複する視覚通知だけをlive regionから除外できる', () => {
    const { context, elements } = loadUiRuntime();

    context.showNotice('視覚だけの通知', { announce: false });

    assert.strictEqual(elements.noticeToast.style.display, 'flex');
    assert.strictEqual(elements.noticeToastMessage.textContent, '視覚だけの通知');
    assert.strictEqual(elements.noticeToast.getAttribute('aria-live'), 'off');
    context.lastTimeout();
    assert.strictEqual(elements.noticeToast.style.display, 'none');
    assert.strictEqual(elements.noticeToast.getAttribute('aria-live'), 'polite');
    context.showNotice('次の通知');
    assert.strictEqual(elements.noticeToast.getAttribute('aria-live'), 'polite');
});

runTest('ダイス操作はクラシックの絵文字を保ち夕暮れでは専用SVGを表示する', () => {
    const fs = require('fs');
    const path = require('path');
    const index = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const styles = fs.readFileSync(path.join(__dirname, '../../..', 'style.css'), 'utf8');
    const button = index.match(/<button id="btnRoll"[\s\S]*?<\/button>/)?.[0] || '';
    assert.ok(button.includes('<span class="dice-roll-emoji" aria-hidden="true">🎲</span>'));
    assert.ok(button.includes('<svg class="dice-roll-icon" viewBox="0 0 24 24" aria-hidden="true"'));
    assert.ok(button.includes('<span>サイコロを振る</span>'));
    assert.ok(styles.includes('body:not(.accessibility-high-contrast) #btnRoll .dice-roll-emoji'));
    assert.ok(styles.includes('body:not(.accessibility-high-contrast) #btnRoll .dice-roll-icon'));
    assert.ok(styles.includes('.dice-roll-icon {\n    display: none;'));
});

runTest('renderDiceChoose は allowedActionsFor と同期してdice/harbor選択を表示する', () => {
    const { context, elements } = loadUiRuntime();
    const firstChoice = makeElement();
    let focusCount = 0;
    firstChoice.focus = () => { focusCount++; };
    elements.diceChoose.querySelector = () => firstChoice;
    context.GAME_PHASES.SELECT_DICE = 'selectDice';
    context.GAME_PHASES.REROLL_CONFIRM = 'rerollConfirm';
    context.GAME_PHASES.HARBOR_CHOICE = 'harborChoice';
    context.GameManager = {
        allowedActionsFor(game) { return new Set(game.allowed || []); },
    };
    context.game = {
        phase: 'selectDice',
        currentPlayerIndex: 0,
        allowed: [],
        lastDiceResult: 10,
        lastDice1: 5,
        lastDice2: 5,
    };
    context.cpuPlayers = [null, null];

    context.renderDiceChoose();
    assert.strictEqual(elements.diceChoose.innerHTML, '');

    context.game.allowed = ['selectDice'];
    context.renderDiceChoose();
    assert.ok(elements.diceChoose.innerHTML.includes('data-action="selectDiceCount"'));
    assert.ok(elements.diceChoose.innerHTML.includes('🚉 駅'));
    assert.ok(elements.diceChoose.innerHTML.includes('🎲🎲 2個'));
    assert.strictEqual(elements.diceChoose.style.display, 'block');
    assert.strictEqual(focusCount, 1);

    context.renderDiceChoose();
    assert.strictEqual(focusCount, 1);

    context.game.phase = 'rerollConfirm';
    context.game.allowed = ['rerollDice', 'skipReroll'];
    elements.diceChoose.style.display = 'none';
    context.renderDiceChoose();
    assert.ok(elements.diceChoose.innerHTML.includes('data-action="rerollDice"'));
    assert.ok(elements.diceChoose.innerHTML.includes('📡 電波塔：🎲5 + 🎲5（合計10）'));
    assert.ok(elements.diceChoose.innerHTML.includes('data-action="skipReroll"'));
    assert.strictEqual(elements.diceChoose.style.display, 'block');

    context.game.allowed = [];
    context.renderDiceChoose();
    assert.strictEqual(elements.diceChoose.innerHTML, '');
    assert.strictEqual(elements.diceChoose.style.display, 'none');

    context.game.phase = 'harborChoice';
    context.game.allowed = ['selectDice'];
    context.renderDiceChoose();
    assert.strictEqual(elements.diceChoose.innerHTML, '');

    context.game.allowed = ['resolveHarbor'];
    elements.diceChoose.style.display = 'none';
    context.renderDiceChoose();
    assert.ok(elements.diceChoose.innerHTML.includes('data-action="resolveHarbor"'));
    assert.ok(!elements.diceChoose.innerHTML.includes(' disabled'));
    assert.strictEqual(elements.diceChoose.style.display, 'block');
    assert.strictEqual(focusCount, 3);
});

runTest('夕暮れのサイコロ選択は駅・電波塔・港とダイスを専用SVGで表示する', () => {
    const { context, elements } = loadUiRuntime();
    context.document.documentElement = { dataset: { design: 'sunset' } };
    context.GAME_PHASES.SELECT_DICE = 'selectDice';
    context.GAME_PHASES.REROLL_CONFIRM = 'rerollConfirm';
    context.GAME_PHASES.HARBOR_CHOICE = 'harborChoice';
    context.GameManager = { allowedActionsFor(game) { return new Set(game.allowed || []); } };
    context.game = { phase: 'selectDice', currentPlayerIndex: 0, allowed: ['selectDice'], lastDiceResult: 5, lastDice1: 5, lastDice2: 0 };
    context.cpuPlayers = [null, null];

    context.renderDiceChoose();
    assert.ok(elements.diceChoose.innerHTML.includes('facility-art.svg#station'));
    assert.strictEqual((elements.diceChoose.innerHTML.match(/class="dice-choice-die-mark"/g) || []).length, 3);
    assert.ok(elements.diceChoose.innerHTML.includes('class="dice-choice-double"'));
    assert.ok(elements.diceChoose.innerHTML.includes('<small>合計を使う</small>'));
    assert.ok(!/[🚉🎲]/u.test(elements.diceChoose.innerHTML));

    context.game.phase = 'rerollConfirm';
    context.game.allowed = ['rerollDice', 'skipReroll'];
    context.renderDiceChoose();
    assert.ok(elements.diceChoose.innerHTML.includes('facility-art.svg#radio'));
    assert.ok(elements.diceChoose.innerHTML.includes('class="dice-choice-die-mark"'));
    assert.ok(!/[📡🎲]/u.test(elements.diceChoose.innerHTML));

    context.game.phase = 'harborChoice';
    context.game.allowed = ['resolveHarbor'];
    context.renderDiceChoose();
    assert.ok(elements.diceChoose.innerHTML.includes('facility-art.svg#harbor'));
    assert.ok(!/[⚓]/u.test(elements.diceChoose.innerHTML));
});

runTest('renderDiceChoose はCPU・online replay・相手手番でfocusを奪わない', () => {
    const scenarios = [
        { cpuPlayers: [{}, null] },
        { isReplaying: true },
        { isOnlineGame: true, myPlayerIndex: 1 },
    ];
    scenarios.forEach(scenario => {
        const { context, elements } = loadUiRuntime();
        context.GAME_PHASES.SELECT_DICE = 'selectDice';
        context.GameManager = {
            allowedActionsFor() { return new Set(['selectDice']); },
        };
        context.game = {
            phase: 'selectDice',
            currentPlayerIndex: 0,
            players: [{ name: 'Alice' }, { name: 'Bob' }],
            lastDiceResult: 0,
        };
        context.cpuPlayers = scenario.cpuPlayers || [null, null];
        if (scenario.isReplaying) context.OnlineRuntimeState.runtime.setReplaying(true);
        if (scenario.isOnlineGame) {
            context.OnlineRuntimeState.runtime.setOnline(true);
            context.OnlineRuntimeState.runtime.setPlayerIndexes({
                originalPlayerIndex: scenario.myPlayerIndex,
                playerIndex: scenario.myPlayerIndex,
            });
        }
        let focusCount = 0;
        elements.diceChoose.querySelector = () => ({ focus() { focusCount++; } });
        context.renderDiceChoose();
        assert.strictEqual(focusCount, 0);
    });
});

runTest('renderDiceChoose は駅・電波塔・港のactiveな選択完了後だけprimaryへfocusを戻す', () => {
    const scenarios = [
        { phase: 'selectDice', action: 'selectDice', target: 'btnRoll' },
        { phase: 'rerollConfirm', action: 'rerollDice', target: 'btnSkip' },
        { phase: 'harborChoice', action: 'resolveHarbor', target: 'btnSkip' },
    ];
    scenarios.forEach(scenario => {
        const { context, elements } = loadUiRuntime();
        const choice = makeElement();
        choice.focus = () => { context.document.activeElement = choice; };
        elements.diceChoose.querySelector = () => choice;
        elements.diceChoose.contains = target => target === choice;
        elements.btnRoll.disabled = scenario.target !== 'btnRoll';
        elements.btnReroll.style.display = 'none';
        elements.btnSkip.disabled = scenario.target !== 'btnSkip';
        elements[scenario.target].focus = () => {
            context.document.activeElement = elements[scenario.target];
        };
        Object.assign(context.GAME_PHASES, {
            SELECT_DICE: 'selectDice',
            REROLL_CONFIRM: 'rerollConfirm',
            HARBOR_CHOICE: 'harborChoice',
        });
        context.GameManager = {
            allowedActionsFor(game) { return new Set(game.allowed || []); },
        };
        context.game = {
            phase: scenario.phase,
            currentPlayerIndex: 0,
            allowed: [scenario.action],
            lastDiceResult: 10,
        };
        context.cpuPlayers = [null, null];

        context.renderDiceChoose();
        assert.strictEqual(context.document.activeElement, choice, scenario.phase);
        context.game.phase = 'build';
        context.game.allowed = ['nextTurn'];
        context.renderDiceChoose();
        assert.strictEqual(
            context.document.activeElement,
            elements[scenario.target],
            scenario.phase
        );
    });

    const { context, elements } = loadUiRuntime();
    const choice = makeElement();
    elements.diceChoose.querySelector = () => choice;
    elements.diceChoose.contains = target => target === choice;
    context.GAME_PHASES.SELECT_DICE = 'selectDice';
    context.GameManager = { allowedActionsFor: game => new Set(game.allowed || []) };
    context.game = {
        phase: 'selectDice',
        currentPlayerIndex: 0,
        allowed: ['selectDice'],
        lastDiceResult: 7,
    };
    context.cpuPlayers = [null, null];
    context.renderDiceChoose();
    const outside = makeElement();
    context.document.activeElement = outside;
    context.game.phase = 'build';
    context.game.allowed = ['nextTurn'];
    context.renderDiceChoose();
    assert.strictEqual(context.document.activeElement, outside);
});

runTest('renderActiveGameState は skip/end turn を allowedActions と online gate に同期する', () => {
    const { context, elements } = loadUiRuntime();
    const player = {
        name: 'Alice',
        coins: 5,
        cards: [],
        landmarks: { 駅: false },
        countCardIncludingDormant() { return 0; },
        isDormant() { return false; },
    };
    context.GameManager = { allowedActionsFor(game) { return new Set(game.allowed || []); } };
    context.game = {
        phase: 'build',
        currentPlayerIndex: 0,
        turnCount: 1,
        builtThisTurn: false,
        pendingRenovation: 0,
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingIT: false,
        allowed: [],
        lastDice1: 0,
        lastDice2: 0,
        lastDiceResult: 0,
        log: [],
        players: [player],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };
    context.cpuPlayers = [null];

    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, true);

    context.game.allowed = ['nextTurn'];
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, false);

    context.cpuPlayers = [];
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, false);
    context.cpuPlayers = undefined;
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, false);
    context.cpuPlayers = [null];

    context.isOnlineGame = true;
    context.myPlayerIndex = 0;
    context.onlineActionInFlight = false;
    context.socket = { connected: true };
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, false);

    context.onlineActionInFlight = true;
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, true);

    context.onlineActionInFlight = false;
    context.isReconnectingOnline = true;
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, true);

    context.isReconnectingOnline = false;
    context.socket = { connected: false };
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, true);

    delete context.socket;
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnSkip.disabled, true);
});

runTest('renderActiveGameState は CPUターンと他人オンラインターンで主要ボタンを無効にする', () => {
    const { context, elements } = loadUiRuntime();
    const player = {
        name: 'Alice',
        coins: 5,
        cards: [],
        landmarks: { 駅: false },
        countCardIncludingDormant() { return 0; },
        isDormant() { return false; },
    };
    context.GameManager = { allowedActionsFor(game) { return new Set(game.allowed || []); } };
    context.game = {
        phase: 'roll',
        currentPlayerIndex: 0,
        turnCount: 1,
        builtThisTurn: false,
        pendingRenovation: 0,
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingIT: false,
        allowed: ['rollDice', 'nextTurn'],
        lastDice1: 0,
        lastDice2: 0,
        lastDiceResult: 0,
        log: [],
        players: [player],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };

    context.cpuPlayers = [{ difficulty: 'normal' }];
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnRoll.disabled, true);
    assert.strictEqual(elements.btnSkip.disabled, true);

    context.cpuPlayers = [null];
    context.isOnlineGame = true;
    context.myPlayerIndex = 1;
    context.socket = { connected: true };
    context.renderActiveGameState(player);
    assert.strictEqual(elements.btnRoll.disabled, true);
    assert.strictEqual(elements.btnSkip.disabled, true);
});

runTest('renderActiveGameState は通常手番と同一player追加ターンを席番号付きで一度だけ通知する', () => {
    const { context, elements } = loadUiRuntime();
    const makePlayer = name => ({
        name,
        coins: 5,
        cards: [],
        landmarks: { 駅: false },
        countCardIncludingDormant() { return 0; },
        isDormant() { return false; },
    });
    const players = [makePlayer('Alice'), makePlayer('Bob')];
    context.GameManager = { allowedActionsFor() { return new Set(); } };
    context.game = {
        phase: 'roll',
        currentPlayerIndex: 0,
        turnCount: 1,
        builtThisTurn: false,
        pendingRenovation: 0,
        pendingTV: 0,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingIT: false,
        lastDice1: 0,
        lastDice2: 0,
        lastDiceResult: 0,
        log: [],
        players,
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };
    context.cpuPlayers = [null, null];
    const turnStatus = context.document.getElementById('turnStatusAnnouncer');

    context.renderActiveGameState(players[0]);
    assert.strictEqual(turnStatus.textContent, '');

    context.game.phase = 'build';
    context.renderActiveGameState(players[0]);
    context.game.phase = 'roll';
    context.renderActiveGameState(players[0]);
    assert.strictEqual(
        turnStatus.textContent,
        'プレイヤー1、人間、Alice のターン'
    );
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'none');

    turnStatus.textContent = 'same-turn-marker';
    context.renderActiveGameState(players[0]);
    assert.strictEqual(turnStatus.textContent, 'same-turn-marker');

    context.game.phase = 'build';
    context.renderActiveGameState(players[0]);
    context.game.phase = 'roll';
    context.game.currentPlayerIndex = 1;
    context.game.turnCount = 2;
    context.renderActiveGameState(players[1]);
    assert.strictEqual(
        turnStatus.textContent,
        'プレイヤー2、人間、Bob のターン'
    );
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'flex');
    assert.strictEqual(elements.hotseatHandoffName.textContent, 'Bob');
    assert.strictEqual(elements.hotseatHandoffButton.focused, true);
    assert.strictEqual(elements.gameScreen.inert, true);
    assert.strictEqual(elements.titleScreen.inert, true);
    assert.strictEqual(context.document.body.classList.contains('modal-open'), true);
    assert.ok(context.visibleBlockingModalIds().includes('hotseatHandoffOverlay'));
    elements.hotseatHandoffOverlay.querySelectorAll = () => [elements.hotseatHandoffButton];
    elements.hotseatHandoffOverlay.contains = element => element === elements.hotseatHandoffButton;
    context.document.activeElement = elements.hotseatHandoffButton;
    for (const shiftKey of [false, true]) {
        let prevented = false;
        context.handleModalKeydown({ key: 'Tab', shiftKey, preventDefault() { prevented = true; } });
        assert.strictEqual(prevented, true, '手渡し画面のTabは開始ボタンに留まる');
    }
    assert.strictEqual(context.acceptHotseatHandoff(), true);
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'none');
    assert.strictEqual(elements.gameScreen.inert, false);
    assert.strictEqual(context.document.body.classList.contains('modal-open'), false);

    context.cpuPlayers = [null, {}];
    context.game.phase = 'build';
    context.renderActiveGameState(players[1]);
    context.game.phase = 'roll';
    context.game.currentPlayerIndex = 0;
    context.game.turnCount = 3;
    context.renderActiveGameState(players[0]);
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'none', '人間1人なら端末受け渡しを表示しない');

    turnStatus.textContent = 'replay-marker';
    context.game.phase = 'build';
    context.renderActiveGameState(players[1]);
    context.isReplaying = true;
    context.game.phase = 'roll';
    context.game.currentPlayerIndex = 0;
    context.game.turnCount = 3;
    context.renderActiveGameState(players[0]);
    assert.strictEqual(turnStatus.textContent, 'replay-marker');

    context.isReplaying = false;
    context.cpuPlayers = [null, null];
    players[0].name = players[1].name;
    context.game.phase = 'build';
    context.renderActiveGameState(players[0]);
    context.game.phase = 'roll';
    context.game.currentPlayerIndex = 1;
    context.game.turnCount = 4;
    context.renderActiveGameState(players[1]);
    assert.strictEqual(elements.hotseatHandoffName.textContent, '席2 · Bob');
});
