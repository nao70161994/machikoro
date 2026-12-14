const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');

function setupPendingDuringModal(globals = {}) {
    const { context, elements } = loadUiRuntime({ globals });
    const opener = makeElement();
    const action = makeElement();
    opener.focus = () => { context.document.activeElement = opener; };
    action.focus = () => { context.document.activeElement = action; };
    elements.pendingMenu.querySelector = () => action;
    elements.pendingModal.contains = target => target === action;
    opener.focus();
    const makePlayer = name => ({ name, coins: 3, cards: [], getMinorCards() { return []; }, isDormant() { return false; } });
    context.GameManager = {
        nextPendingActionFor() { return { action: 'resolveTV', field: 'pendingTV', count: 1 }; },
        allowedActionsFor() { return new Set(['resolveTV']); },
    };
    context.game = {
        phase: 'pending',
        currentPlayerIndex: 0,
        pendingTV: 1,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        pendingIT: false,
        players: [makePlayer('Alice'), makePlayer('Bob')],
        currentPlayer() { return this.players[this.currentPlayerIndex]; },
    };

    return { context, elements, action };
}

runTest('ui modal runtime stateはpolicy controllerだけが所有する', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'js/ui.js'), 'utf8');
    assert.strictEqual(source.includes('let activeModalId'), false);
    assert.strictEqual(source.includes('let lastModalFocus'), false);
    assert.strictEqual(source.includes('let modalInertRestore'), false);
    assert.ok(source.includes('UiModalPolicy.createRuntimeController()'));
});

runTest('modal helpers は dialog 属性と表示状態を管理する', () => {
    const { context, elements } = loadUiRuntime();

    context.showRules();

    assert.strictEqual(elements.rulesModal.style.display, 'flex');
    assert.strictEqual(elements.rulesModal.getAttribute('role'), 'dialog');
    assert.strictEqual(elements.rulesModal.getAttribute('aria-modal'), 'true');
    assert.strictEqual(elements.titleScreen.inert, true);
    assert.strictEqual(elements.gameScreen.inert, true);
    assert.strictEqual(elements.titleScreen.getAttribute('aria-hidden'), 'true');
    assert.strictEqual(elements.titleScreen.style.pointerEvents, 'none');
    assert.strictEqual(elements.gameScreen.style.pointerEvents, 'none');

    context.closeRules();

    assert.strictEqual(elements.rulesModal.style.display, 'none');
    assert.strictEqual(elements.titleScreen.inert, false);
    assert.strictEqual(elements.gameScreen.inert, false);
    assert.strictEqual(elements.titleScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(elements.titleScreen.style.pointerEvents, '');
    assert.strictEqual(elements.gameScreen.style.pointerEvents, '');
});

runTest('modal open effect authorityは明示flag時も既存DOMとfocus順を維持する', () => {
    const { context, elements } = loadUiRuntime({
        globals: { MACHIKORO_UI_MODAL_OPEN_EFFECT_AUTHORITY_ENABLED: '1' },
    });
    let hiddenWhileFocusedInTitle = false;
    const opener = makeElement();
    elements.titleScreen.contains = target => target === opener;
    elements.rulesModal.focus = () => { context.document.activeElement = elements.rulesModal; };
    context.document.activeElement = opener;
    const originalSetAttribute = elements.titleScreen.setAttribute.bind(elements.titleScreen);
    elements.titleScreen.setAttribute = (name, value) => {
        if (name === 'aria-hidden' && elements.titleScreen.contains(context.document.activeElement)) {
            hiddenWhileFocusedInTitle = true;
        }
        originalSetAttribute(name, value);
    };

    assert.strictEqual(context.uiModalOpenPlanSelection('rulesModal').source, 'pure-plan');
    assert.strictEqual(context.showRules(), true);
    assert.strictEqual(elements.rulesModal.style.display, 'flex');
    assert.strictEqual(elements.rulesModal.getAttribute('role'), 'dialog');
    assert.strictEqual(elements.rulesModal.getAttribute('aria-modal'), 'true');
    assert.strictEqual(context.document.body.classList.contains('modal-open'), true);
    assert.strictEqual(context.document.activeElement, elements.rulesModal);
    assert.strictEqual(hiddenWhileFocusedInTitle, false);
    assert.strictEqual(elements.titleScreen.inert, true);
    assert.strictEqual(elements.titleScreen.getAttribute('aria-hidden'), 'true');
    assert.strictEqual(elements.titleScreen.style.pointerEvents, 'none');

    context.closeRules();
    assert.strictEqual(elements.titleScreen.inert, false);
    assert.strictEqual(elements.titleScreen.getAttribute('aria-hidden'), null);
});

runTest('modal close effect authorityは明示flag時もunlock後にfocusを復元する', () => {
    const calls = [];
    const { context, elements } = loadUiRuntime({
        globals: { MACHIKORO_UI_MODAL_CLOSE_EFFECT_AUTHORITY_ENABLED: '1' },
    });
    context.renderPending = () => { calls.push('renderPending'); };
    const opener = makeElement();
    opener.focus = () => {
        calls.push('restoreFocus');
        assert.strictEqual(elements.titleScreen.getAttribute('aria-hidden'), null);
        context.document.activeElement = opener;
    };
    context.document.activeElement = opener;
    assert.strictEqual(context.showRules(), true);
    assert.strictEqual(context.uiModalClosePlanSelection(
        'rulesModal', {}, [], null
    ).source, 'pure-plan');

    context.closeRules();

    assert.deepStrictEqual(calls, ['renderPending', 'restoreFocus']);
    assert.strictEqual(context.document.activeElement, opener);
    assert.strictEqual(elements.rulesModal.style.display, 'none');
    assert.strictEqual(elements.titleScreen.inert, false);
    assert.strictEqual(elements.titleScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(context.document.body.classList.contains('modal-open'), false);
});

runTest('modal effect authority flagsはproduction HTMLへ注入しない', () => {
    const index = require('fs').readFileSync(require('path').join(__dirname, '../../..', 'index.html'), 'utf8');
    assert.strictEqual(index.includes('MACHIKORO_UI_MODAL_OPEN_EFFECT_AUTHORITY_ENABLED'), false);
    assert.strictEqual(index.includes('MACHIKORO_UI_MODAL_CLOSE_EFFECT_AUTHORITY_ENABLED'), false);
});

runTest('rules/cardSelect close はvisible modalなしのorphan lockを解除する', () => {
    const { context, elements } = loadUiRuntime();

    elements.rulesModal.style.display = 'flex';
    elements.gameScreen.inert = true;
    elements.gameScreen.setAttribute('aria-hidden', 'true');
    elements.gameScreen.style.pointerEvents = 'none';
    context.document.body.classList.add('modal-open');

    context.closeRules();

    assert.strictEqual(elements.rulesModal.style.display, 'none');
    assert.strictEqual(elements.gameScreen.inert, false);
    assert.strictEqual(elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(elements.gameScreen.style.pointerEvents, '');
    assert.strictEqual(context.document.body.classList.contains('modal-open'), false);

    elements.cardSelectModal.style.display = 'flex';
    elements.gameScreen.inert = true;
    elements.gameScreen.setAttribute('aria-hidden', 'true');
    elements.gameScreen.style.pointerEvents = 'none';
    context.document.body.classList.add('modal-open');

    context.closeCardSelect();

    assert.strictEqual(elements.cardSelectModal.style.display, 'none');
    assert.strictEqual(elements.gameScreen.inert, false);
    assert.strictEqual(elements.gameScreen.getAttribute('aria-hidden'), null);
    assert.strictEqual(elements.gameScreen.style.pointerEvents, '');
    assert.strictEqual(context.document.body.classList.contains('modal-open'), false);
});

runTest('modal helpers はnative inertを明示的にfalseへ戻す', () => {
    const { context, elements } = loadUiRuntime();
    delete elements.gameScreen.inert;
    delete elements.titleScreen.inert;

    context.showRules();
    assert.strictEqual(elements.gameScreen.inert, true);

    context.closeRules();
    assert.strictEqual(elements.gameScreen.inert, false);
    assert.strictEqual(elements.titleScreen.inert, false);
});

runTest('modal helpers は既存の背景 pointer-events を復元する', () => {
    const { context, elements } = loadUiRuntime();
    elements.titleScreen.style.pointerEvents = 'auto';

    context.showRules();
    assert.strictEqual(elements.titleScreen.style.pointerEvents, 'none');

    context.closeRules();
    assert.strictEqual(elements.titleScreen.style.pointerEvents, 'auto');
});

runTest('modal open は背景をaria-hiddenにする前にfocusをmodalへ移す', () => {
    const { context, elements } = loadUiRuntime();
    let hiddenWhileFocusedInTitle = false;
    const opener = makeElement();
    elements.titleScreen.contains = target => target === opener;
    elements.rulesModal.focus = () => { context.document.activeElement = elements.rulesModal; };
    context.document.activeElement = opener;
    const originalSetAttribute = elements.titleScreen.setAttribute.bind(elements.titleScreen);
    elements.titleScreen.setAttribute = (name, value) => {
        if (name === 'aria-hidden' && elements.titleScreen.contains(context.document.activeElement)) {
            hiddenWhileFocusedInTitle = true;
        }
        originalSetAttribute(name, value);
    };

    context.showRules();

    assert.strictEqual(hiddenWhileFocusedInTitle, false);
    assert.strictEqual(context.document.activeElement, elements.rulesModal);
});

runTest('modal keydown handler はTab focus escapeをmodal内へ戻す', () => {
    const { context, elements } = loadUiRuntime();
    let prevented = false;
    let focused = false;
    elements.rulesModal.contains = () => false;
    elements.rulesModal.querySelectorAll = () => [{
        disabled: false,
        getAttribute() { return null; },
        focus() { focused = true; },
    }];

    context.showRules();
    context.handleModalKeydown({
        key: 'Tab',
        preventDefault() { prevented = true; },
    });

    assert.strictEqual(prevented, true);
    assert.strictEqual(focused, true);
});

runTest('modal keydown handler はEscapeで閉じる', () => {
    const { context, elements } = loadUiRuntime();
    let prevented = false;

    context.showRules();
    context.handleModalKeydown({
        key: 'Escape',
        preventDefault() { prevented = true; },
    });

    assert.strictEqual(prevented, true);
    assert.strictEqual(elements.rulesModal.style.display, 'none');
});

runTest('blocking modal はdeny-by-defaultで二重openを拒否する', () => {
    const { context, elements } = loadUiRuntime();
    let okCount = 0;
    let oldHandlerCalled = 0;
    elements.confirmOkBtn.onclick = () => { oldHandlerCalled++; };

    assert.strictEqual(context.showRules(), true);
    assert.strictEqual(context.showConfirm('二重確認', () => { okCount++; }), false);

    assert.strictEqual(elements.rulesModal.style.display, 'flex');
    assert.notStrictEqual(elements.confirmModal.style.display, 'flex');
    assert.strictEqual(context.__machikoroConfirmModalOpen, undefined);
    assert.strictEqual(okCount, 0);
    assert.strictEqual(context.__machikoroModalPolicyViolations.length, 1);
    assert.strictEqual(context.__machikoroModalPolicyViolations[0].type, 'nested-blocking-modal-denied');
    elements.confirmOkBtn.onclick();
    assert.strictEqual(oldHandlerCalled, 1);
});

runTest('不可視のblocking modalは新しいmodal表示を妨げない', () => {
    const { context, elements } = loadUiRuntime();

    elements.rulesModal.style.display = 'flex';
    elements.rulesModal.style.visibility = 'hidden';
    assert.strictEqual(context.showConfirm('確認', () => {}), true);

    assert.strictEqual(elements.confirmModal.style.display, 'flex');
    assert.strictEqual(context.__machikoroModalPolicyViolations, undefined);
});

runTest('card detail/select modal はactive blocking modal中に開かない', () => {
    const { context, elements } = loadUiRuntime();

    assert.strictEqual(context.showRules(), true);
    assert.strictEqual(context.showCardDetail('麦畑'), false);
    assert.strictEqual(context.showCardSelect(), false);

    assert.strictEqual(elements.rulesModal.style.display, 'flex');
    assert.notStrictEqual(elements.cardDetailModal.style.display, 'flex');
    assert.notStrictEqual(elements.cardSelectModal.style.display, 'flex');
    assert.strictEqual(context.__machikoroModalPolicyViolations.length, 2);
});

runTest('pending modal はblocking modal中に表示されず既存内容も閉じる', () => {
    const { context, elements } = loadUiRuntime();

    assert.strictEqual(context.updatePendingModalContent(elements.pendingMenu, elements.pendingModal, '<button data-action="resolveBusiness">Old</button>'), true);
    assert.strictEqual(elements.pendingModal.style.display, 'flex');
    assert.strictEqual(context.showRules(), true);
    assert.strictEqual(context.updatePendingModalContent(elements.pendingMenu, elements.pendingModal, '<button data-action="resolveTV">A</button>'), true);

    assert.strictEqual(elements.rulesModal.style.display, 'flex');
    assert.strictEqual(elements.pendingModal.style.display, 'none');
    assert.strictEqual(elements.pendingModal.style.pointerEvents, '');
    assert.strictEqual(elements.pendingMenu.style.pointerEvents, '');
    assert.strictEqual(elements.pendingMenu.innerHTML, '');
    assert.strictEqual(context.__machikoroModalPolicyViolations[0].type, 'pending-modal-open-denied');
});

runTest('blocking modalを閉じると残っているpending actionを再表示する', () => {
    const { context, elements } = setupPendingDuringModal();
    assert.strictEqual(context.showRules(), true);
    context.renderPending();
    assert.strictEqual(elements.pendingModal.style.display, 'none');

    context.closeRules();

    assert.strictEqual(elements.rulesModal.style.display, 'none');
    assert.strictEqual(elements.pendingModal.style.display, 'flex');
    assert.ok(elements.pendingMenu.innerHTML.includes('data-action="resolveTV"'));
});

for (const enabled of [false, true]) {
    runTest(`ルールをEscapeで閉じた際に保留操作へ移ったfocusを奪わない（close authority ${enabled}）`, () => {
        const { context, elements, action } = setupPendingDuringModal({
            MACHIKORO_UI_MODAL_CLOSE_EFFECT_AUTHORITY_ENABLED: enabled,
        });
        assert.strictEqual(context.showRules(), true);
        context.renderPending();
        context.handleModalKeydown({ key: 'Escape', preventDefault() {} });
        assert.strictEqual(elements.pendingModal.style.display, 'flex');
        assert.strictEqual(context.document.activeElement === action, true);
    });
}

runTest('詳細を閉じた際に保留操作へ移ったfocusをnative市場に戻さない', () => {
    const calls = [];
    const { context, action } = setupPendingDuringModal({
        HTMLElement: class {},
        CardBoardField: {
            suspendMarketForDetail() { return true; },
            resumeMarketAfterDetail() { calls.push('resume'); return true; },
            closeMarket(restoreFocus) { calls.push(['close', restoreFocus]); },
        },
    });
    context.buildCardDetailContent = () => ({ title: '麦畑', html: '' });
    assert.strictEqual(context.showCardDetail('麦畑'), true);
    context.renderPending();
    context.closeCardDetail();
    assert.deepStrictEqual(calls, [['close', false]]);
    assert.strictEqual(context.document.activeElement === action, true);
});

runTest('non-blocking notice はblocking modal中も表示できる', () => {
    const { context, elements } = loadUiRuntime();

    assert.strictEqual(context.showRules(), true);
    context.showNotice('補助通知');

    assert.strictEqual(elements.rulesModal.style.display, 'flex');
    assert.strictEqual(elements.noticeToast.style.display, 'flex');
    assert.strictEqual(elements.noticeToastMessage.textContent, '補助通知');
});

runTest('modal close は背景の既存aria-hiddenを復元する', () => {
    const { context, elements } = loadUiRuntime();
    elements.gameScreen.setAttribute('aria-hidden', 'false');

    context.showRules();
    context.handleModalKeydown({ key: 'Escape', preventDefault() {} });

    assert.strictEqual(elements.rulesModal.style.display, 'none');
    assert.strictEqual(elements.titleScreen.inert, false);
    assert.strictEqual(elements.gameScreen.getAttribute('aria-hidden'), 'false');
});
