'use strict';

const assert = require('assert');
const UiWinnerEffects = require('../js/uiWinnerEffects');
const { runTest } = require('./helpers/test-utils');

function makeEffects(calls) {
    return Object.fromEntries(UiWinnerEffects.REQUIRED_EFFECTS.map(name => [name, value => {
        calls.push([name, value]);
    }]));
}

runTest('winner effectsは初回のruntime/DOM副作用を既存順で一度実行する', () => {
    const calls = [];
    UiWinnerEffects.execute({
        statusHtml: '<winner>',
        winnerStatusText: 'ゲーム終了。Aliceの勝利。',
        firstPresentation: true,
    }, makeEffects(calls));
    assert.deepStrictEqual(calls.map(call => call[0]), [
        'setStatusHtml',
        'markPresented',
        'announceWinner',
        'playWinSound',
        'recordStats',
        'notifyFinish',
        'clearSavedGame',
        'refreshPwaUpdateState',
        'updateResumeButton',
        'startConfetti',
        'applyTerminalControls',
        'renderTutorial',
        'renderLog',
        'renderPlayers',
        'focusWinnerAction',
    ]);
    assert.strictEqual(calls[0][1], '<winner>');
    assert.strictEqual(calls[2][1], 'ゲーム終了。Aliceの勝利。');
    assert.strictEqual(calls[10][1], UiWinnerEffects.TERMINAL_CONTROLS);
    assert.ok(Object.isFrozen(UiWinnerEffects.TERMINAL_CONTROLS));
});

runTest('winner effectsは再描画時に通知・統計・紙吹雪・フォーカス移動を再実行しない', () => {
    const calls = [];
    UiWinnerEffects.execute({ statusHtml: '<winner>', firstPresentation: false }, makeEffects(calls));
    assert.deepStrictEqual(calls.map(call => call[0]), [
        'setStatusHtml',
        'clearSavedGame',
        'refreshPwaUpdateState',
        'updateResumeButton',
        'applyTerminalControls',
        'renderTutorial',
        'renderLog',
        'renderPlayers',
    ]);
    assert.strictEqual(calls.some(call => call[0] === 'focusWinnerAction'), false);
    assert.strictEqual(calls.some(call => call[0] === 'startConfetti'), false);
});

runTest('winner effectsは不完全なeffect配線をDOM変更前に拒否する', () => {
    const calls = [];
    const effects = makeEffects(calls);
    delete effects.renderPlayers;
    assert.throws(
        () => UiWinnerEffects.execute({ statusHtml: '<winner>' }, effects),
        /renderPlayers effect is required/
    );
    assert.deepStrictEqual(calls, []);
    assert.ok(Object.isFrozen(UiWinnerEffects));
    assert.ok(Object.isFrozen(UiWinnerEffects.REQUIRED_EFFECTS));
});

runTest('勝利画面の差し替えで再戦の提案を保ち、次の対戦へ引き継がない', () => {
    const doc = { getElementById: id => elements[id] };
    const elements = { status: { classList: { add() {} }, set innerHTML(value) {
        doc.activeElement = null;
        elements.winnerRematchStatus = { textContent: '' };
        elements.winnerRematchButton = {
            textContent: '再戦を提案する',
            getAttribute(name) { return this[name]; },
            setAttribute(name, value) { this[name] = value; },
        };
        elements.winnerDeclineButton = {
            id: 'winnerDeclineButton', hidden: true, dataset: {}, focus() { doc.activeElement = this; },
        };
    } } };
    const dom = UiWinnerEffects.createDomEffects(doc, () => false);
    dom.setStatusHtml('first', true);
    elements.winnerRematchStatus.textContent = '1/2';
    elements.winnerRematchButton.textContent = '再戦に同意済み';
    elements.winnerRematchButton.setAttribute('aria-disabled', 'true');
    elements.winnerDeclineButton.hidden = false;
    elements.winnerDeclineButton.dataset.proposalId = 'proposal';
    elements.winnerDeclineButton.focus();
    dom.setStatusHtml('theme change');
    assert.strictEqual(doc.activeElement, elements.winnerDeclineButton);
    assert.strictEqual(elements.winnerRematchStatus.textContent, '1/2');
    assert.strictEqual(elements.winnerDeclineButton.hidden, false);
    assert.strictEqual(elements.winnerDeclineButton.dataset.proposalId, 'proposal');
    assert.strictEqual(elements.winnerRematchButton.textContent, '再戦に同意済み');
    assert.strictEqual(elements.winnerRematchButton.getAttribute('aria-disabled'), 'true');
    dom.setStatusHtml('next', true);
    assert.strictEqual(elements.winnerRematchButton.getAttribute('aria-disabled'), undefined);
    assert.strictEqual(elements.winnerDeclineButton.dataset.proposalId, undefined);
    assert.strictEqual(elements.winnerRematchStatus.textContent, '');
    assert.strictEqual(elements.winnerDeclineButton.hidden, true);
});
