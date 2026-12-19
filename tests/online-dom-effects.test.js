'use strict';

const assert = require('assert');
const OnlineDomEffects = require('../js/onlineDomEffects');
const { runTest } = require('./helpers/test-utils');

function createRuntime() {
    const elements = {
        onlineGameStatus: { textContent: '', style: { display: 'none' }, setAttribute(name, value) { this[name] = value; } },
        onlineStatus: { textContent: '', innerHTML: '', style: {}, setAttribute(name, value) { this[name] = value; } },
        onlineWaitingPanel: { textContent: '', innerHTML: '', style: {} },
        titleScreen: { style: { display: 'block' } },
        gameScreen: { style: { display: 'none' } },
        onlineCreateSubmitButton: { disabled: false, textContent: '' },
        playerNameInput: { value: ' Alice ' },
    };
    const runtime = OnlineDomEffects.createRuntime({
        getDocument: () => ({ getElementById: id => elements[id] || null }),
    });
    return { elements, runtime };
}

runTest('online DOM effectsはstatus text/htmlとwaiting判定を所有する', () => {
    const { elements, runtime } = createRuntime();
    assert.strictEqual(runtime.setStatusText('⏳ 接続中'), true);
    assert.strictEqual(runtime.statusText(), '⏳ 接続中');
    assert.strictEqual(elements.onlineGameStatus.textContent, '⏳ 接続中');
    assert.strictEqual(elements.onlineGameStatus.style.display, 'block');
    assert.strictEqual(elements.onlineGameStatus['data-status-kind'], 'waiting');
    assert.strictEqual(runtime.isStatusWaiting(), true);
    assert.strictEqual(runtime.setStatusText(''), true);
    assert.strictEqual(elements.onlineGameStatus.textContent, '');
    assert.strictEqual(elements.onlineGameStatus.style.display, 'none');
    assert.strictEqual(runtime.setStatusHtml('<b>ready</b>'), true);
    assert.strictEqual(elements.onlineStatus.innerHTML, '<b>ready</b>');
});

runTest('online DOM effectsは接続・復元・成功・失敗状態に一貫した意味属性を付ける', () => {
    const { elements, runtime } = createRuntime();
    runtime.setStatusText('♻️ ゲームを復元中...');
    assert.strictEqual(elements.onlineStatus['data-status-kind'], 'restore');
    assert.strictEqual(elements.onlineGameStatus['data-status-kind'], 'restore');
    runtime.setStatusText('✅ ルームに参加しました');
    assert.strictEqual(elements.onlineGameStatus['data-status-kind'], 'success');
    runtime.setStatusText('❌ 復元に失敗しました');
    assert.strictEqual(elements.onlineGameStatus['data-status-kind'], 'error');
});

runTest('online DOM effectsは待機操作をlive region外へ描画して同じ操作へfocusを戻す', () => {
    const focusCalls = [];
    function control(attributes) {
        return {
            focus: options => focusCalls.push([attributes['data-ui-action'], options]),
            getAttribute: name => attributes[name] ?? null,
        };
    }
    const oldIncrease = control({
        'data-ui-action': 'changeOnlineLobbySlots',
        'data-delta': '1',
    });
    const newDecrease = control({
        'data-ui-action': 'changeOnlineLobbySlots',
        'data-delta': '-1',
    });
    const newIncrease = control({
        'data-ui-action': 'changeOnlineLobbySlots',
        'data-delta': '1',
    });
    const panel = {
        innerHTML: '',
        contains: target => target === oldIncrease,
        querySelectorAll: () => [newDecrease, newIncrease],
    };
    const status = { textContent: '', focus: options => focusCalls.push(['status', options]) };
    const gameStatus = { textContent: '', style: {} };
    const runtime = OnlineDomEffects.createRuntime({
        getDocument: () => ({
            activeElement: oldIncrease,
            getElementById(id) {
                return { onlineWaitingPanel: panel, onlineStatus: status, onlineGameStatus: gameStatus }[id] || null;
            },
        }),
    });

    assert.strictEqual(runtime.renderWaitingLobby('3枠中2人', '<button>new</button>'), true);
    assert.strictEqual(status.textContent, '3枠中2人');
    assert.strictEqual(panel.innerHTML, '<button>new</button>');
    assert.deepStrictEqual(focusCalls, [['changeOnlineLobbySlots', { preventScroll: true }]]);
});

runTest('online待機室の再描画は開いた設定と見出しフォーカスを保つ', () => {
    const focusCalls = [];
    const oldSummary = { getAttribute: name => name === 'data-waiting-focus' ? 'setup' : null };
    const newSummary = {
        getAttribute: name => name === 'data-waiting-focus' ? 'setup' : null,
        focus: options => focusCalls.push(options),
    };
    const oldDetails = { open: true, getAttribute: name => name === 'data-waiting-details' ? 'setup' : null };
    const newDetails = { open: false, getAttribute: name => name === 'data-waiting-details' ? 'setup' : null };
    const panel = {
        innerHTML: '',
        contains: target => target === oldSummary,
        querySelectorAll(selector) {
            return selector === '[data-waiting-details]' ? [this.innerHTML ? newDetails : oldDetails] : [newSummary];
        },
    };
    const status = { textContent: '' };
    const runtime = OnlineDomEffects.createRuntime({
        getDocument: () => ({
            activeElement: oldSummary,
            getElementById(id) {
                return { onlineWaitingPanel: panel, onlineStatus: status, onlineGameStatus: { textContent: '', style: {} } }[id] || null;
            },
        }),
    });

    runtime.renderWaitingLobby('参加者が増えました', '<details><summary>設定</summary></details>');
    assert.strictEqual(newDetails.open, true);
    assert.deepStrictEqual(focusCalls, [{ preventScroll: true }]);
});

runTest('online待機室の更新中は同一ルームのQRを表示したままにする', () => {
    const svg = { cloneNode: () => ({ cloned: true }) };
    let currentButton, currentQr;
    const makeButton = roomId => ({
        textContent: 'QRを表示',
        attributes: { 'data-room-id': roomId },
        getAttribute(name) { return this.attributes[name] ?? null; },
        setAttribute(name, value) { this.attributes[name] = value; },
    });
    const makeQr = visible => ({
        childNodes: visible ? [svg] : [],
        classList: {
            contains: name => name === 'is-visible' && visible,
            toggle(name, value) { if (name === 'is-visible') visible = value; },
        },
        replaceChildren(...children) { this.childNodes = children; },
    });
    currentButton = makeButton('ROOM01');
    currentQr = makeQr(true);
    const panel = {
        innerHTML: '',
        contains: () => false,
        querySelector: selector => selector === '.room-qr-toggle' ? currentButton : currentQr,
        querySelectorAll: () => [],
        set innerHTML(value) {
            this._innerHTML = value;
            currentButton = makeButton(value.includes('ROOM02') ? 'ROOM02' : 'ROOM01');
            currentQr = makeQr(false);
        },
        get innerHTML() { return this._innerHTML || ''; },
    };
    const runtime = OnlineDomEffects.createRuntime({
        getDocument: () => ({
            activeElement: null,
            getElementById(id) {
                return { onlineWaitingPanel: panel, onlineStatus: { textContent: '' }, onlineGameStatus: { textContent: '', style: {} } }[id] || null;
            },
        }),
    });

    runtime.renderWaitingLobby('参加者が増えました', 'ROOM01');
    assert.deepStrictEqual(currentQr.childNodes, [{ cloned: true }]);
    assert.strictEqual(currentButton.getAttribute('aria-expanded'), 'true');
    assert.strictEqual(currentButton.textContent, 'QRを隠す');

    currentButton = makeButton('ROOM01');
    currentQr = makeQr(true);
    runtime.renderWaitingLobby('別ルームへ移動しました', 'ROOM02');
    assert.deepStrictEqual(currentQr.childNodes, []);
    assert.strictEqual(currentButton.getAttribute('aria-expanded'), null);
});

runTest('手動コピーの入力欄は同じ待機室の再描画でだけ選択とフォーカスを保持する', () => {
    let field;
    let active;
    const panel = {
        contains: target => !!target && target === field,
        querySelector: selector => selector === '.room-invite-fallback' ? field : null,
        querySelectorAll: selector => selector === '[data-waiting-details]' || !field ? [] : [field],
        get innerHTML() { return field?.dataset.roomId || ''; },
        set innerHTML(roomId) {
            active = null;
            field = roomId ? {
                hidden: true, value: '', dataset: { roomId },
                getAttribute: key => ({ 'data-waiting-focus': 'invite-link', 'data-room-id': roomId })[key] ?? null,
                replaceWith(previous) { field = previous; },
                select() { this.setSelectionRange(0, this.value.length, 'forward'); },
                focus() { active = this; this.setSelectionRange(0, 0, 'none'); },
                setSelectionRange(start, end, direction) {
                    this.selectionStart = start;
                    this.selectionEnd = end;
                    this.selectionDirection = direction;
                },
            } : null;
        },
    };
    const runtime = OnlineDomEffects.createRuntime({
        getDocument: () => ({
            activeElement: active,
            getElementById: id => ({ onlineWaitingPanel: panel, onlineStatus: {} })[id],
        }),
    });
    runtime.renderWaitingLobby('入室', 'ROOM01');
    const request = runtime.beginWaitingCopy('ROOM01');
    runtime.renderWaitingLobby('参加者が増えました', 'ROOM01');
    assert.ok(request.isCurrent());
    request.showLink('https://example.test/?room=ROOM01');
    field.setSelectionRange(4, 10, 'backward');
    runtime.renderWaitingLobby('準備を変更しました', 'ROOM01');
    assert.strictEqual(active, field);
    assert.strictEqual(field.hidden, false);
    assert.strictEqual(field.value, 'https://example.test/?room=ROOM01');
    assert.deepStrictEqual([field.selectionStart, field.selectionEnd, field.selectionDirection], [4, 10, 'backward']);
    runtime.renderWaitingLobby('別室', 'ROOM02');
    assert.strictEqual(request.isCurrent(), false);
    assert.strictEqual(field.hidden, true);
    assert.strictEqual(field.value, '');
    assert.strictEqual(runtime.beginWaitingCopy('ROOM01'), null);
    const old = runtime.beginWaitingCopy('ROOM02');
    runtime.setStatusText('退出');
    runtime.renderWaitingLobby('再参加', 'ROOM02');
    assert.strictEqual(old.isCurrent(), false);
});

runTest('online DOM effectsは除外済み操作のfocusを安全なhost操作へ戻す', () => {
    const focusCalls = [];
    const oldRemove = {
        getAttribute: name => ({
            'data-ui-action': 'removeOnlineLobbyPlayer', 'data-player-index': '1',
        })[name] ?? null,
    };
    const fallback = {
        getAttribute: name => name === 'data-ui-action' ? 'startOnlineLobbyNow' : null,
        focus: options => focusCalls.push(options),
    };
    const elements = {
        onlineWaitingPanel: {
            innerHTML: '',
            contains: target => target === oldRemove,
            querySelectorAll: () => [fallback],
        },
        onlineStatus: { textContent: '', focus() {} },
        onlineGameStatus: { textContent: '', style: {} },
    };
    const runtime = OnlineDomEffects.createRuntime({
        getDocument: () => ({
            activeElement: oldRemove,
            getElementById: id => elements[id] || null,
        }),
    });

    runtime.renderWaitingLobby('更新しました', '<button>start</button>');
    assert.deepStrictEqual(focusCalls, [{ preventScroll: true }]);
    runtime.setStatusText('ゲームを開始します');
    assert.strictEqual(elements.onlineWaitingPanel.innerHTML, '');
});

runTest('online DOM effectsは開始不可に変わったとき有効なホスト操作にフォーカスを戻す', () => {
    const calls = [];
    const start = {
        getAttribute: name => name === 'data-ui-action' ? 'startOnlineLobbyNow' : null,
        disabled: true, focus: () => calls.push('start'),
    };
    const slots = {
        getAttribute: name => name === 'data-ui-action' ? 'changeOnlineLobbySlots' : null,
        focus: () => calls.push('slots'),
    };
    const panel = { innerHTML: '', contains: () => true, querySelectorAll: () => [start, slots] };
    const runtime = OnlineDomEffects.createRuntime({
        getDocument: () => ({
            activeElement: start, getElementById: id => id === 'onlineWaitingPanel' ? panel : {},
        }),
    });
    runtime.renderWaitingLobby('更新しました', '<button disabled>start</button>');
    assert.deepStrictEqual(calls, ['slots']);
});

runTest('online DOM effectsは予約席の残り秒数をDOMだけで更新する', () => {
    const attributes = {
        'data-reserved-until': '61500',
        'data-player-name': 'Alice',
    };
    const countdown = {
        textContent: '',
        getAttribute: name => attributes[name] ?? null,
    };
    const panel = { querySelectorAll: () => [countdown] };
    const runtime = OnlineDomEffects.createRuntime({
        getDocument: () => ({ getElementById: id => id === 'onlineWaitingPanel' ? panel : null }),
    });
    assert.strictEqual(runtime.refreshWaitingReservationCountdowns(1500), 1);
    assert.strictEqual(countdown.textContent, 'Alice（再接続待ち・残り60秒）');
});

runTest('再戦の票数と不成立は勝利画面の通知欄に反映する', () => {
    const { elements, runtime } = createRuntime();
    elements.winnerRematchStatus = { textContent: '' };
    for (const message of ['再戦の同意を待っています（1/2）', 'オンライン再戦は成立しませんでした。']) {
        runtime.setRematchStatusText(message);
        assert.strictEqual(elements.winnerRematchStatus.textContent, message);
        assert.strictEqual(elements.onlineStatus.textContent, '');
    }
});

runTest('online DOM effectsは画面切替・input・button viewを注入DOMへ限定する', () => {
    const { elements, runtime } = createRuntime();
    runtime.setStatusText('ロビー待機中');
    assert.strictEqual(runtime.showGame(), true);
    assert.strictEqual(elements.titleScreen.style.display, 'none');
    assert.strictEqual(elements.gameScreen.style.display, 'block');
    assert.strictEqual(elements.onlineGameStatus.textContent, '');
    assert.strictEqual(elements.onlineGameStatus.style.display, 'none');
    assert.strictEqual(runtime.inputValue(OnlineDomEffects.ids.playerName), ' Alice ');
    assert.strictEqual(runtime.applyButtonView(OnlineDomEffects.ids.createButton, {
        disabled: true,
        textContent: '送信中',
    }), true);
    assert.strictEqual(elements.onlineCreateSubmitButton.disabled, true);
    assert.strictEqual(elements.onlineCreateSubmitButton.textContent, '送信中');
    assert.strictEqual(runtime.setText('missing', 'value'), false);
    assert.strictEqual(runtime.inputValue('missing'), '');
});

runTest('online DOM effectsの既存element ID契約はfrozenである', () => {
    assert.ok(Object.isFrozen(OnlineDomEffects.ids));
    assert.strictEqual(OnlineDomEffects.ids.status, 'onlineStatus');
    assert.strictEqual(OnlineDomEffects.ids.waitingPanel, 'onlineWaitingPanel');
    assert.strictEqual(OnlineDomEffects.ids.readinessSummary, 'onlineReadinessSummary');
    assert.strictEqual(OnlineDomEffects.ids.gameStatus, 'onlineGameStatus');
    assert.strictEqual(OnlineDomEffects.ids.createButton, 'onlineCreateSubmitButton');
    assert.strictEqual(OnlineDomEffects.ids.roomId, 'roomIdInput');
});

runTest('入力エラーは該当欄へ戻り、入力または招待リンクによる補完で消える', () => {
    const { elements, runtime } = createRuntime();
    const input = elements.playerNameInput;
    elements.playerNameInputError = { textContent: '' };
    Object.assign(input, {
        id: 'playerNameInput',
        setAttribute(name, value) { this[name] = value; },
        removeAttribute(name) { delete this[name]; },
        focus() { this.focused = true; },
        addEventListener(name, listener) { this[name] = listener; },
    });
    assert.strictEqual(runtime.showInputError(input.id, '名前を入力してください'), true);
    assert.strictEqual(input.focused, true);
    assert.strictEqual(input['aria-invalid'], 'true');
    assert.strictEqual(elements.playerNameInputError.textContent, '名前を入力してください');
    input.input({ currentTarget: input });
    assert.strictEqual(input['aria-invalid'], undefined);
    assert.strictEqual(elements.playerNameInputError.textContent, '');
    runtime.showInputError(input.id, '入力してください');
    runtime.setInputValue(input.id, 'A');
    assert.strictEqual(elements.playerNameInputError.textContent, '');
    assert.strictEqual(runtime.showInputError('missing', ''), false);
});

runTest('待機席の本文とtitleを同期し、最後の期限到達または退出でタイマーを止める', () => {
    const { elements, runtime } = createRuntime();
    const seat = (name, deadline) => ({
        getAttribute: attr => attr === 'data-player-name' ? name : deadline,
    });
    const seats = [seat('Alice', '2000'), seat('Bob', '3000'), seat('Carol', 'invalid')];
    elements.onlineWaitingPanel.querySelectorAll = selector =>
        selector === '[data-reserved-until]' ? seats : [];
    const original = { now: Date.now, setTimeout: global.setTimeout, clearTimeout: global.clearTimeout };
    let now = 1000;
    const timers = new Set();
    function tick() {
        assert.strictEqual(timers.size, 1);
        const [callback] = timers;
        timers.delete(callback);
        now += 1000;
        callback();
    }
    try {
        Date.now = () => now;
        global.setTimeout = (callback, delay) => {
            assert.strictEqual(delay, 1000);
            timers.add(callback);
            return callback;
        };
        global.clearTimeout = callback => timers.delete(callback);
        runtime.renderWaitingLobby('待機中', '');
        assert.strictEqual(seats[0].title, 'Alice（再接続待ち・残り1秒）');
        assert.strictEqual(seats[2].title, 'Carol（再接続待ち）');
        tick();
        assert.strictEqual(seats[0].title, 'Alice（再接続待ち）');
        assert.strictEqual(seats[1].title, 'Bob（再接続待ち・残り1秒）');
        for (const target of seats) assert.strictEqual(target.textContent, target.title);
        tick();
        assert.strictEqual(seats[1].textContent, 'Bob（再接続待ち）');
        assert.strictEqual(seats[1].title, seats[1].textContent);
        assert.strictEqual(timers.size, 0);
        seats.push(seat('Dave', '5000'));
        runtime.renderWaitingLobby('再参加', '');
        runtime.renderWaitingLobby('更新', '');
        assert.strictEqual(timers.size, 1);
        runtime.setStatusText('退出');
        assert.strictEqual(timers.size, 0);
        runtime.renderWaitingLobby('再参加', '');
        assert.strictEqual(timers.size, 1);
        runtime.showGame();
        assert.strictEqual(timers.size, 0);
    } finally {
        Date.now = original.now;
        global.setTimeout = original.setTimeout;
        global.clearTimeout = original.clearTimeout;
    }
});

runTest('投票が終了したら辞退操作を閉じ、フォーカスを再戦ボタンへ戻す', () => {
    const decline = { hidden: true, dataset: {} };
    const doc = {
        activeElement: decline,
        getElementById(id) { return this[id]; },
        winnerDeclineButton: decline,
        winnerRematchButton: { focus() { doc.activeElement = this; } },
        winnerRematchStatus: { textContent: '' },
    };
    const runtime = OnlineDomEffects.createRuntime({ getDocument: () => doc });
    assert.strictEqual(runtime.canDeclineRematch(), false);
    runtime.setRematchStatusText('1/2', true, 'proposal');
    runtime.setRematchStatusText('送信中');
    assert.strictEqual(runtime.canDeclineRematch(), true);
    assert.strictEqual(runtime.rematchProposalId(), 'proposal');
    runtime.setRematchStatusText('終了', false);
    assert.strictEqual(runtime.rematchProposalId(), null);
    assert.strictEqual(runtime.canDeclineRematch(), false);
    assert.strictEqual(doc.activeElement, doc.winnerRematchButton);
});

runTest('再戦は同じ提案の受理だけを表示し、再提案と取消で同意状態を消す', () => {
    const { elements, runtime } = createRuntime();
    elements.winnerDeclineButton = { hidden: true, dataset: {} };
    const agree = elements.winnerRematchButton = {
        getAttribute(name) { return this[name]; },
        setAttribute(name, value) { this[name] = value; },
        removeAttribute(name) { delete this[name]; },
    };
    runtime.setRematchStatusText('1/4', true, 'a');
    assert.strictEqual(agree.textContent, '再戦に同意する');
    runtime.finishRematchApproval(runtime.beginRematchApproval(), 'a');
    runtime.setRematchStatusText('2/4', true, 'a');
    assert.strictEqual(runtime.hasApprovedRematch(), true);
    runtime.setRematchStatusText('1/4', true, 'b');
    runtime.finishRematchApproval(runtime.beginRematchApproval(), 'a');
    assert.strictEqual(runtime.hasApprovedRematch(), false);
    runtime.finishRematchApproval(runtime.beginRematchApproval(), 'b');
    assert.strictEqual(agree.textContent, '再戦に同意済み');
    runtime.setRematchStatusText('見送り', false);
    runtime.finishRematchApproval(runtime.beginRematchApproval(), 'b');
    assert.strictEqual(runtime.hasApprovedRematch(), false);
    assert.strictEqual(agree.textContent, '再戦を提案する');
});

runTest('確認期限が過ぎても取消後や次の提案の案内には干渉しない', () => {
    const { elements, runtime } = createRuntime();
    elements.winnerRematchStatus = { textContent: '' };
    const first = runtime.beginRematchApproval();
    assert.strictEqual(runtime.isRematchPending(), true);
    runtime.setRematchStatusText('切断', false);
    assert.strictEqual(runtime.isRematchPending(), false);
    const second = runtime.beginRematchApproval();
    runtime.finishRematchApproval(first, null, true);
    assert.strictEqual(elements.winnerRematchStatus.textContent, '切断');
    runtime.finishRematchApproval(second, null, true);
    assert.match(elements.winnerRematchStatus.textContent, /もう一度/);
    assert.strictEqual(runtime.isRematchPending(), false);
});
