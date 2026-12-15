'use strict';

const assert = require('assert');
const UiGameStatusEffects = require('../js/uiGameStatusEffects');
const { runTest } = require('./helpers/test-utils');

function makeView(announce = true) {
    return {
        statusText: 'status',
        turnTimeline: { stages: [{ key: 'dice', label: 'サイコロ', state: 'current', detail: '' }] },
        turnTransition: {
            announce,
            name: 'Alice',
            isCpuTurn: true,
            playerIndex: 2,
            nextPreviousPlayerIndex: 2,
            nextPreviousTurnCount: 7,
            nextPreviousPhase: 'roll',
        },
        rollButton: { disabled: false },
        skipButton: { disabled: true, textContent: 'skip' },
        diceValues: [2, 5],
        coinChanges: [
            { playerIndex: 0, diff: 3 },
            { playerIndex: 2, diff: -1 },
        ],
        coinChangeAnnouncement: 'Alice +3コイン',
        nextCoins: [6, 4, 2],
    };
}

function makeEffects(calls) {
    const effects = Object.fromEntries(UiGameStatusEffects.REQUIRED_EFFECTS.map(name => [name, (...args) => {
        calls.push([name, ...args]);
    }]));
    effects.runRenderStep = (name, callback) => {
        calls.push(['runRenderStep', name]);
        callback();
    };
    return effects;
}

runTest('active game effect境界は既存描画順と値を維持する', () => {
    const calls = [];
    const view = makeView();
    UiGameStatusEffects.execute(view, makeEffects(calls));
    assert.deepStrictEqual(calls, [
        ['setStatusText', 'status'],
        ['renderTurnTimeline', view.turnTimeline],
        ['announceTurn', 'Alice', true, 2],
        ['setPreviousPlayerIndex', 2, 7, 'roll'],
        ['setRollDisabled', false],
        ['setSkipButton', view.skipButton],
        ['hideReroll'],
        ['updateDiceDisplay', view.diceValues],
        ['runRenderStep', 'renderDiceChoose'],
        ['renderDiceChoose'],
        ['runRenderStep', 'renderPending'],
        ['renderPending'],
        ['runRenderStep', 'renderTutorial'],
        ['renderTutorial'],
        ['runRenderStep', 'renderLog'],
        ['renderLog'],
        ['runRenderStep', 'renderPlayers'],
        ['renderPlayers'],
        ['runRenderStep', 'coinAnimation'],
        ['showCoinAnimation', 0, 3],
        ['showCoinAnimation', 2, -1],
        ['playCoinSound', 3],
        ['announceCoinChanges', 'Alice +3コイン'],
        ['setPreviousCoins', [6, 4, 2]],
        ['runRenderStep', 'renderBuildMenu'],
        ['renderBuildMenu'],
        ['runRenderStep', 'syncUiInteractabilityAfterRender'],
        ['syncUiInteractabilityAfterRender'],
        ['schedulePostBuildUiStabilizer'],
        ['runRenderStep', 'checkAutoSkip'],
        ['checkAutoSkip'],
    ]);
    const previousCoinsCall = calls.find(call => call[0] === 'setPreviousCoins');
    assert.notStrictEqual(previousCoinsCall[1], view.nextCoins);
});

runTest('active game effect境界は空のcoin通知をlive regionへ送らない', () => {
    const calls = [];
    const view = makeView();
    view.coinChangeAnnouncement = '';
    UiGameStatusEffects.execute(view, makeEffects(calls));
    assert.strictEqual(calls.some(call => call[0] === 'announceCoinChanges'), false);
});

runTest('active game effect境界はturn継続中にannouncerだけを省略する', () => {
    const calls = [];
    UiGameStatusEffects.execute(makeView(false), makeEffects(calls));
    assert.strictEqual(calls.some(call => call[0] === 'announceTurn'), false);
    assert.deepStrictEqual(calls.slice(0, 4), [
        ['setStatusText', 'status'],
        ['renderTurnTimeline', makeView(false).turnTimeline],
        ['setPreviousPlayerIndex', 2, 7, 'roll'],
        ['setRollDisabled', false],
    ]);
});

runTest('手番タイムラインeffectは現在位置と完了状態を意味付きHTMLへ反映する', () => {
    const element = { innerHTML: '' };
    const view = {
        stages: [
            { key: 'dice', label: 'サイコロ', state: 'complete', detail: '出目 7' },
            { key: 'effects', label: '効果解決', state: 'current', detail: '' },
            { key: 'build', label: '建設', state: 'upcoming', detail: '' },
        ],
    };
    assert.strictEqual(UiGameStatusEffects.applyTurnTimeline(view, element), true);
    assert.ok(element.innerHTML.includes('data-turn-stage="dice"'));
    assert.ok(element.innerHTML.includes('class="turn-timeline-step is-complete"'));
    assert.ok(element.innerHTML.includes('aria-label="サイコロ、完了、出目 7"'));
    assert.ok(element.innerHTML.includes('data-turn-stage="effects" aria-label="効果解決、現在" aria-current="step"'));
    assert.ok(element.innerHTML.includes('class="turn-timeline-step is-upcoming"'));
    assert.strictEqual(UiGameStatusEffects.applyTurnTimeline(view, null), false);
    assert.ok(UiGameStatusEffects.buildTurnTimelineHtml({
        stages: [{ key: 'bad"', label: '<施設>', state: 'current', detail: 'A&B' }],
    }).includes('data-turn-stage="bad&quot;" aria-label="&lt;施設&gt;、現在、A&amp;B"'));
});

runTest('active game effect境界は不完全な配線を副作用前に拒否する', () => {
    const calls = [];
    const effects = makeEffects(calls);
    delete effects.schedulePostBuildUiStabilizer;
    assert.throws(
        () => UiGameStatusEffects.execute(makeView(), effects),
        /schedulePostBuildUiStabilizer effect is required/,
    );
    assert.deepStrictEqual(calls, []);
    assert.ok(Object.isFrozen(UiGameStatusEffects));
    assert.ok(Object.isFrozen(UiGameStatusEffects.REQUIRED_EFFECTS));
});

runTest('active game turn state controllerは前回のturn identityを一箇所で所有する', () => {
    const controller = UiGameStatusEffects.createTurnStateController();
    assert.deepStrictEqual(controller.snapshot(), {
        previousPlayerIndex: -1, previousTurnCount: -1, previousPhase: '',
    });
    assert.deepStrictEqual(controller.set(3), {
        previousPlayerIndex: 3, previousTurnCount: -1, previousPhase: '',
    });
    assert.deepStrictEqual(controller.set(3, 8, 'build'), {
        previousPlayerIndex: 3, previousTurnCount: 8, previousPhase: 'build',
    });
    assert.deepStrictEqual(controller.reset(), {
        previousPlayerIndex: -1, previousTurnCount: -1, previousPhase: '',
    });
    assert.ok(Object.isFrozen(controller));
    assert.ok(Object.isFrozen(controller.snapshot()));

    const restored = UiGameStatusEffects.createTurnStateController(2, 7, 'pending');
    assert.deepStrictEqual(restored.snapshot(), {
        previousPlayerIndex: 2, previousTurnCount: 7, previousPhase: 'pending',
    });
});

runTest('稼働状況effectは表示・種類・読み上げを同じviewから反映する', () => {
    const makeElement = () => ({
        style: {},
        textContent: '',
        classes: new Set(),
        classList: {
            toggle(name, enabled) {
                if (enabled) this.owner.classes.add(name);
                else this.owner.classes.delete(name);
            },
            owner: null,
        },
    });
    const container = makeElement();
    container.classList.owner = container;
    const label = makeElement();
    const elapsed = makeElement();
    const detail = makeElement();
    assert.strictEqual(UiGameStatusEffects.applyActivityStatus({
        visible: true,
        kind: 'recovered',
        announceLabel: '自動復旧しました',
        elapsedText: '',
        detail: '操作を続けられます',
    }, { container, label, elapsed, detail }), true);
    assert.strictEqual(container.style.display, 'flex');
    assert.deepStrictEqual([...container.classes], ['is-recovered']);
    assert.strictEqual(label.textContent, '自動復旧しました');
    assert.strictEqual(detail.textContent, '操作を続けられます');

    UiGameStatusEffects.applyActivityStatus({
        visible: true,
        kind: 'waiting',
        announceLabel: '',
        elapsedText: '・3秒',
        detail: '待機中',
    }, { container, label, elapsed, detail });
    assert.deepStrictEqual([...container.classes], ['is-waiting']);
    assert.strictEqual(label.textContent, '自動復旧しました');
    assert.strictEqual(elapsed.textContent, '・3秒');
    assert.strictEqual(UiGameStatusEffects.applyActivityStatus({}, {}), false);
});

runTest('通信品質effectは状態classと文言を同じviewから反映する', () => {
    const element = {
        style: {},
        textContent: '',
        classes: new Set(),
        classList: {
            toggle(name, enabled) {
                if (enabled) element.classes.add(name);
                else element.classes.delete(name);
            },
        },
    };
    assert.strictEqual(UiGameStatusEffects.applyConnectionQuality({
        visible: true,
        kind: 'delayed',
        label: '通信：遅延しています',
    }, element), true);
    assert.strictEqual(element.style.display, 'inline-flex');
    assert.deepStrictEqual([...element.classes], ['is-delayed']);
    assert.strictEqual(element.textContent, '通信：遅延しています');
    UiGameStatusEffects.applyConnectionQuality({ visible: false, kind: 'good', label: '' }, element);
    assert.strictEqual(element.style.display, 'none');
});

runTest('状態のDOM描画はカード盤面の段階・席・残高を読み上げ、ほかのテーマでは本文を使う', () => {
    const { makeElement } = require('./helpers/test-utils');
    const children = [];
    const status = makeElement({
        appendChild(child) { children.push(child); },
        replaceChildren() { children.length = 0; },
    });
    const document = {
        documentElement: { dataset: { design: 'cardboard' } },
        getElementById: id => id === 'status' ? status : null,
        createElement: () => makeElement(),
    };
    const effects = UiGameStatusEffects.createDomEffects(document);
    const view = {
        turnPlayerName: '席2 · Alice', turnPlayerCoins: 0,
        turnTimeline: { stages: [{ state: 'current', label: '建設', detail: '施設を選択' }] },
    };
    effects.setStatusText('通常', view);
    assert.deepStrictEqual(children.map(child => child.getAttribute('aria-label')), [
        '席2 · Aliceのターン', '0コイン', '現在の段階：建設、施設を選択',
    ]);
    effects.setStatusText('通常', { ...view, turnTimeline: null });
    assert.strictEqual(children.length, 2);
    document.documentElement.dataset.design = 'plaza';
    effects.setStatusText('通常', view);
    assert.strictEqual(status.textContent, '通常');
});

runTest('同時入金は全席の表示を維持し最大額で一度だけ鳴らす', () => {
    for (const amounts of [[1, 6, 2, -1], Array(10).fill(1), [-3, -1], []]) {
        const calls = [];
        const coinChanges = amounts.map((diff, playerIndex) => ({ diff, playerIndex }));
        UiGameStatusEffects.execute({ ...makeView(), coinChanges }, makeEffects(calls));
        assert.deepStrictEqual(calls.filter(([name]) => name === 'showCoinAnimation'),
            amounts.map((diff, index) => ['showCoinAnimation', index, diff]));
        const largest = Math.max(0, ...amounts);
        assert.deepStrictEqual(calls.filter(([name]) => name === 'playCoinSound'),
            largest ? [['playCoinSound', largest]] : []);
    }
});
