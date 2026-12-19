const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');

runTest('確認文の大きさを表示中だけ監視し、閉じる・リセットで解除する', () => {
    const { context, elements } = loadUiRuntime();
    const message = elements.confirmMessage;
    let callback;
    let observed;
    context.ResizeObserver = class {
        constructor(update) { callback = update; }
        observe(element) { observed = element; }
        disconnect() { observed = null; }
    };
    for (const close of [() => elements.confirmCancelBtn.onclick(), () => context.resetAccessibleModalRuntimeState()]) {
        message.clientHeight = 300;
        message.scrollHeight = 300;
        context.showConfirm('確認', () => {});
        assert.strictEqual(observed, message);
        assert.strictEqual(message.tabIndex, -1);
        message.clientHeight = 200;
        callback();
        assert.strictEqual(message.tabIndex, 0);
        elements.confirmCancelBtn.focus = () => { context.document.activeElement = elements.confirmCancelBtn; };
        context.document.activeElement = message;
        message.clientHeight = 300;
        callback();
        assert.strictEqual(message.tabIndex, -1);
        assert.strictEqual(context.document.activeElement, elements.confirmCancelBtn);
        context.document.activeElement = elements.confirmOkBtn;
        callback();
        assert.strictEqual(context.document.activeElement, elements.confirmOkBtn);
        close();
        assert.strictEqual(observed, null);
    }
});

runTest('削除・上書き・開始の名前と配色は次の確認へ持ち越さない', () => {
    const { context, elements } = loadUiRuntime();
    for (const [intent, okLabel] of [['delete', '保存と履歴を削除'], ['overwrite', '上書きして開始'],
        ['start', 'この設定で開始'], ['default', 'はい']]) {
        context.showConfirm('確認', () => assert.fail('キャンセルで確定した'), undefined,
            intent === 'default' ? {} : { intent, okLabel });
        assert.strictEqual(elements.confirmModal.getAttribute('data-confirm-intent'), intent);
        assert.strictEqual(elements.confirmOkBtn.textContent, okLabel);
        elements.confirmCancelBtn.onclick();
    }
});

runTest('showConfirm はOKでcallbackを一度だけ呼びmodal lockを解除する', () => {
    const { context, elements } = loadUiRuntime();
    let okCount = 0;

    elements.confirmModal.style.opacity = '0';
    elements.confirmModal.style.visibility = 'hidden';
    elements.confirmModal.style.pointerEvents = 'none';
    assert.strictEqual(context.showConfirm('本当に実行しますか', () => { okCount++; }), true);
    assert.strictEqual(elements.confirmModal.style.display, 'flex');
    assert.strictEqual(elements.confirmModal.style.opacity, '1');
    assert.strictEqual(elements.confirmModal.style.visibility, 'visible');
    assert.strictEqual(elements.confirmModal.style.pointerEvents, 'auto');
    assert.strictEqual(elements.confirmMessage.textContent, '本当に実行しますか');
    assert.strictEqual(context.__machikoroConfirmModalOpen, true);

    elements.confirmOkBtn.onclick();

    assert.strictEqual(okCount, 1);
    assert.strictEqual(elements.confirmModal.style.display, 'none');
    assert.strictEqual(context.__machikoroConfirmModalOpen, false);
    assert.strictEqual(elements.titleScreen.inert, false);
    assert.strictEqual(elements.gameScreen.inert, false);
});

runTest('showConfirm はOK後の再描画でopenerが消えた時だけ画面へfocusを補完する', () => {
    const { context, elements } = loadUiRuntime();
    const opener = makeElement();
    elements.gameScreen.style.display = 'block';
    elements.titleScreen.style.display = 'none';
    elements.status.focus = () => {
        elements.status.focused = true;
        context.document.activeElement = elements.status;
    };
    opener.focus = () => { context.document.activeElement = opener; };
    context.document.activeElement = opener;

    context.showConfirm('再描画確認', () => { opener.isConnected = false; });
    elements.confirmOkBtn.onclick();

    assert.strictEqual(context.document.activeElement, elements.status);
    assert.strictEqual(elements.status.focused, true);
});

runTest('showConfirm はOK callbackが移した有効focusを上書きしない', () => {
    const { context, elements } = loadUiRuntime();
    const callbackTarget = makeElement();
    callbackTarget.focus = () => { context.document.activeElement = callbackTarget; };
    elements.gameScreen.style.display = 'block';
    elements.titleScreen.style.display = 'none';

    context.showConfirm('focus確認', () => { callbackTarget.focus(); });
    elements.confirmOkBtn.onclick();

    assert.strictEqual(context.document.activeElement, callbackTarget);
    assert.strictEqual(elements.status.focused, undefined);
});

runTest('showConfirm はCancelとEscapeで任意のcancel callbackを一度だけ呼ぶ', () => {
    const { context, elements } = loadUiRuntime();
    let okCount = 0;
    let cancelCount = 0;

    context.showConfirm('キャンセル確認', () => { okCount++; }, () => { cancelCount++; });
    elements.confirmCancelBtn.onclick();
    assert.strictEqual(okCount, 0);
    assert.strictEqual(cancelCount, 1);
    assert.strictEqual(elements.confirmModal.style.display, 'none');
    assert.strictEqual(context.__machikoroConfirmModalOpen, false);
    elements.confirmCancelBtn.onclick();
    assert.strictEqual(cancelCount, 1);

    context.showConfirm('Esc確認', () => { okCount++; }, () => { cancelCount++; });
    context.handleModalKeydown({ key: 'Escape', preventDefault() {} });
    assert.strictEqual(okCount, 0);
    assert.strictEqual(cancelCount, 2);
    assert.strictEqual(elements.confirmModal.style.display, 'none');
    assert.strictEqual(context.__machikoroConfirmModalOpen, false);
    assert.strictEqual(elements.titleScreen.inert, false);
    assert.strictEqual(elements.gameScreen.inert, false);
});

runTest('対局リセット後は以前の確認に応答しても確定や取消を実行しない', () => {
    for (const button of ['confirmOkBtn', 'confirmCancelBtn']) {
        const { context, elements } = loadUiRuntime();
        const calls = [];
        context.showConfirm('前の対局', () => calls.push('ok'), () => calls.push('cancel'));
        const previous = elements[button].onclick;
        context.resetAccessibleModalRuntimeState();
        previous();
        assert.deepStrictEqual(calls, []);
        assert.strictEqual(context.__machikoroConfirmModalOpen, false);
    }
});

runTest('showConfirm は確定後・再表示後に前の選択を再実行しない', () => {
    const { context, elements } = loadUiRuntime();
    const calls = [];
    context.showConfirm('1回目', () => calls.push('first'));
    const previousOk = elements.confirmOkBtn.onclick;
    const previousCancel = elements.confirmCancelBtn.onclick;
    previousOk();
    previousOk();
    context.showConfirm('2回目', () => calls.push('second'), () => calls.push('cancel'));
    previousCancel();
    previousOk();
    assert.strictEqual(context.__machikoroConfirmModalOpen, true);
    elements.confirmOkBtn.onclick();
    assert.deepStrictEqual(calls, ['first', 'second']);
});
