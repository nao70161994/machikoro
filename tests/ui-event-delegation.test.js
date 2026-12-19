const assert = require('assert');
const UiEventDelegation = require('../js/uiEventDelegation');
const { runTest } = require('./helpers/test-utils');

runTest('ui event delegation binding controllerはstatic/delegated登録stateを単独所有する', () => {
    const controller = UiEventDelegation.createBindingController();
    assert.deepStrictEqual(controller.snapshot(), { static: false, delegated: false });
    assert.strictEqual(controller.isBound(UiEventDelegation.BINDINGS.STATIC), false);
    assert.deepStrictEqual(controller.markBound(UiEventDelegation.BINDINGS.STATIC), {
        static: true,
        delegated: false,
    });
    assert.strictEqual(controller.isBound(UiEventDelegation.BINDINGS.DELEGATED), false);
    controller.markBound(UiEventDelegation.BINDINGS.DELEGATED);
    assert.deepStrictEqual(controller.snapshot(), { static: true, delegated: true });
    assert.throws(() => controller.isBound('unknown'), /unknown UI binding/);
    assert.ok(Object.isFrozen(controller));
    assert.ok(Object.isFrozen(controller.snapshot()));
});

runTest('ui event delegationはdata属性名をdataset keyへ変換する', () => {
    assert.strictEqual(UiEventDelegation.datasetKey('data-action'), 'action');
    assert.strictEqual(UiEventDelegation.datasetKey('data-ui-action'), 'uiAction');
    assert.strictEqual(UiEventDelegation.datasetKey('data-player-index'), 'playerIndex');
});

runTest('ui event delegationはclosestを優先して対象要素を解決する', () => {
    const expected = { dataset: { action: 'buildCard' } };
    const selectors = [];
    const target = {
        closest(selector) {
            selectors.push(selector);
            return expected;
        },
    };
    assert.strictEqual(UiEventDelegation.elementFromEvent({ target }, 'data-action'), expected);
    assert.deepStrictEqual(selectors, ['[data-action]']);
});

runTest('ui event delegationはclosest不在時も既存dataset契約を維持する', () => {
    const target = { dataset: { uiAction: 'startGame' } };
    assert.strictEqual(UiEventDelegation.elementFromEvent({ target }, 'data-ui-action'), target);
    assert.strictEqual(UiEventDelegation.elementFromEvent({ target }, 'data-action'), null);
    assert.strictEqual(UiEventDelegation.elementFromEvent(null, 'data-action'), null);
});

runTest('ui event delegationはEnterとSpaceだけをkeyboard起動keyにする', () => {
    assert.strictEqual(UiEventDelegation.isKeyboardActivationKey({ key: 'Enter' }), true);
    assert.strictEqual(UiEventDelegation.isKeyboardActivationKey({ key: ' ' }), true);
    assert.strictEqual(UiEventDelegation.isKeyboardActivationKey({ key: 'Escape' }), false);
    assert.strictEqual(UiEventDelegation.isKeyboardActivationKey(null), false);
});

runTest('ui event delegationはroom IDの修飾なしEnterだけを参加planにする', () => {
    const enabled = {
        targetId: 'roomIdInput',
        inputEnabled: true,
        joinButtonEnabled: true,
    };
    const plan = UiEventDelegation.buildRoomJoinKeyboardPlan({ key: 'Enter' }, enabled);
    assert.deepStrictEqual(plan, {
        handled: true,
        preventDefault: true,
        effectName: 'joinRoom',
    });
    assert.ok(Object.isFrozen(plan));

    for (const event of [
        { key: ' ' },
        { key: 'Escape' },
        { key: 'Enter', isComposing: true },
        { key: 'Enter', keyCode: 229 },
        { key: 'Enter', repeat: true },
        { key: 'Enter', shiftKey: true },
        { key: 'Enter', ctrlKey: true },
        { key: 'Enter', altKey: true },
        { key: 'Enter', metaKey: true },
    ]) {
        assert.strictEqual(
            UiEventDelegation.buildRoomJoinKeyboardPlan(event, enabled).handled,
            false
        );
    }
    assert.strictEqual(UiEventDelegation.buildRoomJoinKeyboardPlan(
        { key: 'Enter' }, { ...enabled, targetId: 'playerNameInput' }
    ).handled, false);
    assert.strictEqual(UiEventDelegation.buildRoomJoinKeyboardPlan(
        { key: 'Enter' }, { ...enabled, inputEnabled: false }
    ).handled, false);
    assert.strictEqual(UiEventDelegation.buildRoomJoinKeyboardPlan(
        { key: 'Enter' }, { ...enabled, joinButtonEnabled: false }
    ).handled, false);
});

runTest('ui event delegationは有効なrole buttonだけを起動対象にする', () => {
    const element = { disabled: false, getAttribute: name => name === 'role' ? 'button' : null };
    assert.strictEqual(UiEventDelegation.isEnabledRoleButton(element), true);
    assert.strictEqual(UiEventDelegation.isEnabledRoleButton({ ...element, disabled: true }), false);
    assert.strictEqual(UiEventDelegation.isEnabledRoleButton({ ...element, getAttribute: () => 'link' }), false);
    assert.strictEqual(UiEventDelegation.isEnabledRoleButton(null), false);
    assert.strictEqual(Object.isFrozen(UiEventDelegation), true);
});

runTest('ui event delegationは各dataset familyをdetached commandへ変換する', () => {
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { uiAction: 'switchTab', tab: 'local', openLocalSetup: 'true' },
    }, 'static'), { family: 'static', name: 'switchTab', args: ['local', true] });
    const staticCommand = UiEventDelegation.commandFromElement({
        dataset: { uiAction: 'changeCount', delta: '-1' },
    }, 'static');
    assert.deepStrictEqual(staticCommand, { family: 'static', name: 'changeCount', args: [-1] });
    assert.ok(Object.isFrozen(staticCommand));
    assert.ok(Object.isFrozen(staticCommand.args));
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { uiInput: 'localPlayerName', playerIndex: '2' },
        value: 'Alice',
    }, 'input'), { family: 'input', name: 'localPlayerName', args: [2, 'Alice'] });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { uiChange: 'localRlModel', playerIndex: '2' },
        value: 'seed145',
    }, 'change'), { family: 'change', name: 'localRlModel', args: [2, 'seed145'] });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { uiAction: 'setOnlineLobbyReady', ready: 'true' },
    }, 'static'), { family: 'static', name: 'setOnlineLobbyReady', args: [true] });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { uiAction: 'applySetupPreset', presetId: 'preset-1' },
    }, 'static'), { family: 'static', name: 'applySetupPreset', args: ['preset-1'] });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { uiAction: 'toggleOnlineRoomQr', roomId: 'ABC123' },
    }, 'static'), { family: 'static', name: 'toggleOnlineRoomQr', args: ['ABC123'] });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: {
            uiAction: 'highlightLogEntry', playerName: 'Alice', targetName: 'Bob',
            cardName: 'パン屋', logMessage: 'Aliceのパン屋',
        },
    }, 'static'), {
        family: 'static', name: 'highlightLogEntry',
        args: ['Alice', 'Bob', 'パン屋', 'Aliceのパン屋'],
    });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { action: 'resolveHarbor', useBonus: 'true' },
    }, 'dice'), { family: 'dice', name: 'resolveHarbor', args: [true] });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { action: 'selectBusinessCard', inputId: 'myCardSelect' },
    }, 'pending'), { family: 'pending', name: 'selectBusinessCard', args: ['myCardSelect'] });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { action: 'skipBusiness' },
    }, 'pending'), { family: 'pending', name: 'skipBusiness', args: [] });
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({
        dataset: { action: 'showLandmarkDetail', landmarkName: '駅' },
    }, 'build'), { family: 'build', name: 'showLandmarkDetail', args: ['駅', true] });
    assert.strictEqual(UiEventDelegation.commandFromElement(null, 'static'), null);
});

runTest('ui event delegationはcommand effectを名前で一度だけ実行する', () => {
    const calls = [];
    const command = UiEventDelegation.commandFromElement({
        dataset: { action: 'resolveTV', targetIndex: '3' },
    }, 'pending');
    assert.strictEqual(UiEventDelegation.executeCommand(command, {
        resolveTV(index) { calls.push(index); },
    }), true);
    assert.deepStrictEqual(calls, [3]);
    assert.strictEqual(UiEventDelegation.executeCommand(command, {}), false);
    assert.strictEqual(UiEventDelegation.executeCommand(null, {}), false);
});

runTest('札の詳細は押した席を引き継ぎ、卓外や市場の詳細は従来の引数を保つ', () => {
    const card = {
        dataset: { action: 'showCardDetail', cardName: '森林' },
        closest: selector => selector === '.cardboard-player[data-player-index]' ? { dataset: { playerIndex: '0' } } : null,
    };
    assert.deepStrictEqual(UiEventDelegation.commandFromElement(card, 'player').args, ['森林', false, 0]);
    assert.deepStrictEqual(UiEventDelegation.commandFromElement(card, 'build').args, ['森林']);
    assert.deepStrictEqual(UiEventDelegation.commandFromElement({ dataset: card.dataset }, 'player').args, ['森林']);
    const landmark = {
        dataset: { action: 'showLandmarkDetail', landmarkName: '駅' },
        closest: () => ({ dataset: { playerIndex: '9' } }),
    };
    assert.deepStrictEqual(UiEventDelegation.commandFromElement(landmark, 'player').args, ['駅', true, 9]);
});

runTest('ホームの遊び方ショートカットだけが選択先へのフォーカスを要求する', () => {
    const command = options => UiEventDelegation.commandFromElement({
        dataset: { uiAction: 'switchTab', ...options },
    }, 'static');
    assert.deepStrictEqual(command({ tab: 'local', openLocalSetup: 'true' }).args, ['local', true]);
    assert.deepStrictEqual(command({ tab: 'online', openOnlineEntry: 'true' }).args, ['online', true]);
    assert.deepStrictEqual(command({ tab: 'online' }).args, ['online']);
    assert.deepStrictEqual(command({ tab: 'local' }).args, ['local']);
});
