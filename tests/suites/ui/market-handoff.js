const assert = require('assert');
const vm = require('vm');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');

runTest('手渡し画面は既存modalが閉じてから表示し解除後に背景lockを残さない', () => {
    const { context, elements } = loadUiRuntime();
    context.openAccessibleModal('rulesModal');
    vm.runInContext("hotseatHandoffController.observe({ turnChanged: true, humanPlayerCount: 2, playerIndex: 1, playerName: 'Bob' })", context);
    assert.strictEqual(context.applyHotseatHandoff({ visible: true, playerName: 'Bob' }), false);
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'none');
    context.closeAccessibleModal('rulesModal');
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'flex');
    assert.ok(context.visibleBlockingModalIds().includes('hotseatHandoffOverlay'));
    assert.strictEqual(elements.gameScreen.inert, true);
    context.acceptHotseatHandoff();
    assert.strictEqual(elements.gameScreen.inert, false);
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'none');
});

runTest('手渡し開始ボタンを閉じたら現在のgame画面へfocusを復帰する', () => {
    const { context, elements } = loadUiRuntime();
    elements.titleScreen.style.display = 'none';
    elements.gameScreen.style.display = 'block';
    elements.hotseatHandoffButton.parentElement = elements.hotseatHandoffOverlay;
    elements.hotseatHandoffButton.focus = () => {
        context.document.activeElement = elements.hotseatHandoffButton;
    };
    elements.status.focus = () => {
        context.document.activeElement = elements.status;
    };
    context.applyHotseatHandoff({ visible: true, playerName: 'Bob' });
    assert.strictEqual(context.document.activeElement, elements.hotseatHandoffButton);
    context.acceptHotseatHandoff();
    assert.strictEqual(context.document.activeElement, elements.status);
    assert.strictEqual(elements.gameScreen.inert, false);
});

runTest('カード詳細はnative市場を一時停止し汎用closeを含む終了時にinert解除後市場へ戻す', () => {
    class FakeElement {}
    for (const close of ['closeCardDetail', 'closeAccessibleModal']) {
        const steps = [];
        let fixture;
        const field = {
            suspendMarketForDetail() {
                steps.push('suspend');
                assert.notStrictEqual(fixture.elements.cardDetailModal.style.display, 'flex');
                return true;
            },
            resumeMarketAfterDetail(target) {
                steps.push('resume');
                assert.strictEqual(fixture.elements.cardDetailModal.style.display, 'none');
                assert.strictEqual(fixture.elements.gameScreen.inert, false);
                assert.strictEqual(target, origin);
                return true;
            },
        };
        fixture = loadUiRuntime({ globals: { HTMLElement: FakeElement, CardBoardField: field } });
        const origin = Object.assign(new FakeElement(), makeElement(), {
            dataset: { action: 'showCardDetail', cardName: '麦畑' }, isConnected: true,
        });
        fixture.context.document.activeElement = origin;
        fixture.context.buildCardDetailContent = () => ({ title: '麦畑', html: '<p>カード詳細</p>' });
        assert.strictEqual(fixture.context.showCardDetail('麦畑'), true);
        assert.strictEqual(fixture.elements.gameScreen.inert, true);
        assert.deepStrictEqual(steps, ['suspend']);
        if (close === 'closeAccessibleModal') fixture.context.closeAccessibleModal('cardDetailModal');
        else fixture.context.closeCardDetail();
        assert.deepStrictEqual(steps, ['suspend', 'resume']);
        fixture.context.closeCardDetail();
        assert.deepStrictEqual(steps, ['suspend', 'resume'], '二重closeで市場を再表示しない');
    }
});

runTest('別blocking modalが詳細表示を拒否したときnative市場を停止しない', () => {
    let suspended = 0;
    const { context } = loadUiRuntime({ globals: {
        CardBoardField: { suspendMarketForDetail() { suspended++; return true; } },
    } });
    context.buildCardDetailContent = () => ({ title: '麦畑', html: '' });
    assert.strictEqual(context.showRules(), true);
    assert.strictEqual(context.showCardDetail('麦畑'), false);
    assert.strictEqual(suspended, 0);
});

runTest('詳細中に保留された人間手番の引渡しをnative市場の再表示より優先する', () => {
    let closed = 0;
    let resumed = 0;
    const fixture = loadUiRuntime({ globals: { HTMLElement: class {}, CardBoardField: {
        suspendMarketForDetail: () => true,
        closeMarket(restore) { assert.strictEqual(restore, false); closed++; },
        resumeMarketAfterDetail() { resumed++; return true; },
    } } });
    fixture.context.buildCardDetailContent = () => ({ title: '麦畑', html: '' });
    assert.strictEqual(fixture.context.showCardDetail('麦畑'), true);
    vm.runInContext("hotseatHandoffController.observe({ turnChanged: true, humanPlayerCount: 2, playerIndex: 1, playerName: '次の人' })", fixture.context);
    fixture.context.closeCardDetail();
    // Detail cleanup and the shared handoff entrance both close auxiliary views.
    assert.strictEqual(closed, 2);
    assert.strictEqual(resumed, 0);
    assert.strictEqual(fixture.elements.hotseatHandoffOverlay.style.display, 'flex');
});

runTest('手渡しはnative市場と街dialogを閉じてから表示し前の席へfocusを戻さない', () => {
    const calls = [];
    let marketOpen = true;
    let townOpen = true;
    const { context, elements } = loadUiRuntime({ globals: {
        CardBoardField: {
            closeTown(restoreFocus) { calls.push(['town', restoreFocus]); townOpen = false; },
            closeMarket(restoreFocus) { calls.push(['market', restoreFocus]); marketOpen = false; },
        },
    } });
    elements.hotseatHandoffButton.focus = () => {
        assert.strictEqual(marketOpen, false);
        assert.strictEqual(townOpen, false);
        context.document.activeElement = elements.hotseatHandoffButton;
    };
    assert.strictEqual(context.applyHotseatHandoff({ visible: true, playerName: 'Bob' }), true);
    assert.deepStrictEqual(calls, [['town', false], ['market', false]]);
    assert.strictEqual(elements.gameScreen.inert, true);
    assert.strictEqual(context.document.activeElement, elements.hotseatHandoffButton);
    context.applyHotseatHandoff({ visible: true, playerName: 'Bob' });
    assert.strictEqual(calls.length, 2, '表示中の再描画は通常closeを繰り返さない');
    context.acceptHotseatHandoff();
    assert.strictEqual(elements.gameScreen.inert, false);
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'none');
    assert.strictEqual(marketOpen, false, '開始後に前の席の市場を再表示しない');
});

runTest('詳細のため停止した市場も手渡し待機時に破棄し詳細close後に復帰させない', () => {
    class FakeElement {}
    let suspended = false;
    let resumed = 0;
    const calls = [];
    const { context, elements } = loadUiRuntime({ globals: {
        HTMLElement: FakeElement,
        CardBoardField: {
            suspendMarketForDetail() { suspended = true; return true; },
            resumeMarketAfterDetail() { resumed++; return suspended; },
            closeTown() {},
            closeMarket(restoreFocus) { calls.push(restoreFocus); suspended = false; },
        },
    } });
    context.buildCardDetailContent = () => ({ title: '麦畑', html: '' });
    assert.strictEqual(context.showCardDetail('麦畑'), true);
    vm.runInContext("hotseatHandoffController.observe({ turnChanged: true, humanPlayerCount: 2, playerIndex: 1, playerName: 'Bob' })", context);
    assert.strictEqual(context.applyHotseatHandoff({ visible: true, playerName: 'Bob' }), false);
    assert.strictEqual(suspended, false, '共通詳細が開いていてもnative復帰予約を破棄する');
    context.closeCardDetail();
    assert.strictEqual(resumed, 0);
    assert.ok(calls.every(restoreFocus => restoreFocus === false));
    assert.strictEqual(elements.hotseatHandoffOverlay.style.display, 'flex');
    context.acceptHotseatHandoff();
    assert.strictEqual(elements.gameScreen.inert, false);
});

runTest('ランドマークの詳細は復元後の席名と建設状況をテキストで再表示し、復帰禁止時は席に移動しない', () => {
    const { context, elements } = loadUiRuntime({ globals: { HTMLElement: class {} } });
    context.game = { players: [{ name: '<街>', landmarks: { 駅: false } }] };
    context.buildLandmarkDetailContent = () => ({ title: '駅', html: '<p>駅の効果</p>' });
    assert.strictEqual(context.showCardDetail('駅', true, 0), true);
    assert.strictEqual(elements.cardDetailOwner.textContent, '席1 · <街> · 未建設');
    assert.ok(!elements.cardDetailBody.innerHTML.includes('<街>'));
    assert.ok(elements.cardDetailBody.innerHTML.includes('aria-live="polite"'));
    context.game = { players: [{ name: '別名', landmarks: { 駅: true } }] };
    vm.runInContext('refreshCardDetailOwner(game, cardDetailFocusOrigin.seat)', context);
    assert.strictEqual(elements.cardDetailOwner.textContent, '席1 · 別名 · 建設済');
    let restored = false;
    context.restoreSeatDetailFocus = () => { restored = true; };
    context.closeAccessibleModal('cardDetailModal', { restoreFocus: false });
    assert.strictEqual(restored, false);
});
