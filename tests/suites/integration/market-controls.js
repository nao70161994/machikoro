const assert = require('assert');
const { makeElement, runTest } = require('../../helpers/test-utils');
const { loadIntegrationRuntime } = require('../../helpers/integration-runtime');

runTest('integration: buildLandmark allowed でも建設候補がなければ子ボタン要求でlock扱いしない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 0 });
    rt.__test.hideAllModals();
    rt.render();

    const snapshot = rt.collectUiLockSnapshot('build-landmark-no-candidate');
    assert.ok(snapshot.allowedActions.includes('buildLandmark'));
    const issue = rt.validateUiInteractability(snapshot).find(item => item.action === 'buildLandmark');
    assert.strictEqual(issue, undefined);
});

runTest('integration: 建設済みbuild phaseではbuildLandmark子ボタンを要求しない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true, coins: 30 });
    rt.__test.hideAllModals();
    rt.render();

    const snapshot = rt.collectUiLockSnapshot('build-landmark-built-this-turn');
    assert.ok(snapshot.allowedActions.includes('buildLandmark'));
    assert.ok(snapshot.allowedActions.includes('nextTurn'));
    assert.strictEqual(rt.__test.elements.btnSkip.disabled, false);
    assert.strictEqual(rt.validateUiInteractability(snapshot).find(item => item.action === 'buildLandmark'), undefined);
    assert.strictEqual(rt.validateUiInteractability(snapshot).filter(issue => issue.freezeKind === 'human-turn-ui-locked').length, 0);
});

runTest('integration: 建設済みbuild phaseでbuildMenuが空でも購入actionをlock原因にしない', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true, coins: 30 });
    rt.__test.hideAllModals();
    rt.render();

    rt.__test.elements.buildMenu.innerHTML = '';
    rt.__test.elements.btnSkip.disabled = true;

    const snapshot = rt.collectUiLockSnapshot('post-build-empty-menu');
    const issues = rt.validateUiInteractability(snapshot);
    assert.ok(snapshot.allowedActions.includes('buildCard'));
    assert.ok(snapshot.allowedActions.includes('buildLandmark'));
    assert.ok(snapshot.allowedActions.includes('undoBuild'));
    assert.strictEqual(issues.find(item => item.action === 'buildCard'), undefined);
    assert.strictEqual(issues.find(item => item.action === 'buildLandmark'), undefined);
    assert.strictEqual(issues.find(item => item.action === 'undoBuild'), undefined);
    assert.strictEqual(issues.find(item => item.action === 'nextTurn').reason, 'disabled-mismatch');
    assert.strictEqual(rt.classifyLikelyFreeze(snapshot), 'post-build-ui-blocked');
});

runTest('integration: post-build undoBuild 子ボタン欠落をwatchdog復旧で再生成する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true });
    rt.__test.setUndoState({ state: 'test' });
    rt.__test.hideAllModals();
    rt.render();

    rt.__test.elements.buildMenu.innerHTML = '<button data-action="buildCard" disabled>bad stale build child</button>';
    rt.__test.elements.btnSkip.disabled = true;

    const before = rt.collectUiLockSnapshot('post-build-missing-undo-child');
    const issue = rt.validateUiInteractability(before).find(item => item.action === 'undoBuild');
    assert.ok(issue);
    assert.strictEqual(issue.kind, 'allowed-action-container-not-clickable');
    assert.strictEqual(issue.reason, 'action-child-not-clickable');

    assert.strictEqual(rt.recoverUiInteractability(before), true);
    assert.ok(rt.__test.elements.buildMenu.innerHTML.includes('data-action="undoBuild"'));
    const after = rt.collectUiLockSnapshot('post-build-missing-undo-child-after');
    assert.strictEqual(rt.classifyLikelyFreeze(after), '');
    assert.strictEqual(rt.validateUiInteractability(after).find(item => item.action === 'undoBuild'), undefined);
});

runTest('integration: render直後syncはpost-build undoBuild子ボタン欠落をwatchdog前に再生成する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ builtThisTurn: true });
    rt.__test.setUndoState({ state: 'test' });
    rt.__test.hideAllModals();
    rt.render();

    rt.__test.elements.buildMenu.innerHTML = '<button data-action="buildCard" disabled>bad stale build child</button>';
    rt.__test.elements.btnSkip.disabled = false;

    const before = rt.collectUiLockSnapshot('post-build-missing-undo-child-before-render-sync');
    assert.strictEqual(rt.validateUiInteractability(before).find(item => item.action === 'undoBuild').reason, 'action-child-not-clickable');
    assert.strictEqual(rt.syncUiInteractabilityAfterRender('test-post-build-undo-render-sync'), true);
    assert.ok(rt.__test.elements.buildMenu.innerHTML.includes('data-action="undoBuild"'));
    const after = rt.collectUiLockSnapshot('post-build-missing-undo-child-after-render-sync');
    assert.strictEqual(rt.classifyLikelyFreeze(after), '');
    assert.strictEqual(rt.validateUiInteractability(after).find(item => item.action === 'undoBuild'), undefined);
});

runTest('integration: 絞り込み後に購入できない施設だけなら正常、建設可ボタンの欠落は検出する', () => {
    const rt = loadIntegrationRuntime();
    rt.GameSelectionState.runtime.replaceCards(['麦畑', 'パン屋', 'カフェ']);
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 1 });
    rt.__test.hideAllModals();
    rt.render();
    rt.setCardFilter('red');

    const menu = rt.__test.elements.buildMenu;
    assert.match(menu.innerHTML, /data-card-name="カフェ"/);
    assert.doesNotMatch(menu.innerHTML, /data-card-name="麦畑"/);
    const snapshot = rt.collectUiLockSnapshot('build-card-filter-hidden-buildable-card');
    assert.ok(snapshot.allowedActions.includes('buildCard'));
    assert.strictEqual(rt.validateUiInteractability(snapshot).find(item => item.action === 'buildCard'), undefined);
    assert.strictEqual(rt.classifyLikelyFreeze(snapshot), '');

    rt.setCardFilter('affordable');
    assert.match(menu.innerHTML, /data-card-name="麦畑"/);
    assert.strictEqual(rt.classifyLikelyFreeze(rt.collectUiLockSnapshot('affordable')), '');
    menu.innerHTML = '<button data-action="setCardFilter">絞り込み</button>';
    const missing = rt.collectUiLockSnapshot('affordable-missing-buttons');
    assert.ok(rt.validateUiInteractability(missing).some(item => item.action === 'buildCard'));
});

runTest('integration: card filter再描画は選択ARIAと同一filter focusを同期する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 10 });
    rt.__test.hideAllModals();
    rt.render();

    const buildMenu = rt.__test.elements.buildMenu;
    const oldRed = makeElement({ dataset: { action: 'setCardFilter', cardFilter: 'red' } });
    const newRed = makeElement({
        dataset: { action: 'setCardFilter', cardFilter: 'red' },
        parentElement: buildMenu,
        isConnected: true,
    });
    buildMenu.querySelectorAll = selector => selector.includes('setCardFilter') ? [newRed] : [];

    rt.setCardFilter('red', oldRed);

    assert.strictEqual(newRed.focused, true);
    assert.strictEqual((buildMenu.innerHTML.match(/aria-pressed="true"/g) || []).length, 1);
    assert.ok(/data-card-filter="red"[^>]+aria-pressed="true"/.test(buildMenu.innerHTML));
});

runTest('integration: 建設可filterは購入可能施設だけを表示し0件状態でもfocusを維持する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    const game = rt.__test.startBuildPhase({ coins: 1 });
    rt.__test.hideAllModals();
    rt.render();

    const buildMenu = rt.__test.elements.buildMenu;
    const oldAffordable = makeElement({
        dataset: { action: 'setCardFilter', cardFilter: 'affordable' },
    });
    const newAffordable = makeElement({
        dataset: { action: 'setCardFilter', cardFilter: 'affordable' },
        parentElement: buildMenu,
        isConnected: true,
    });
    buildMenu.querySelectorAll = selector => selector.includes('setCardFilter')
        ? [newAffordable] : [];
    rt.setCardFilter('affordable', oldAffordable);

    assert.strictEqual(newAffordable.focused, true);
    assert.ok(/data-card-name="麦畑"/.test(buildMenu.innerHTML));
    assert.ok(!/data-card-name="森林"/.test(buildMenu.innerHTML));

    game.builtThisTurn = true;
    rt.render();
    assert.ok(buildMenu.innerHTML.includes('現在建設できる施設はありません'));
    const snapshot = rt.collectUiLockSnapshot('affordable-filter-empty');
    assert.strictEqual(rt.classifyLikelyFreeze(snapshot), '');
});

runTest('integration: 建設確定後はskip、local Undo後は復元cardへfocusを移す', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    const game = rt.__test.startBuildPhase({ coins: 10 });
    rt.__test.hideAllModals();
    rt.render();

    const buildMenu = rt.__test.elements.buildMenu;
    const oldCard = makeElement({
        dataset: { action: 'buildCard', cardName: '麦畑' },
        parentElement: buildMenu,
    });
    oldCard.focus = () => { rt.document.activeElement = oldCard; };
    const restoredCard = makeElement({
        dataset: { action: 'buildCard', cardName: '麦畑' },
        parentElement: buildMenu,
    });
    restoredCard.focus = () => { rt.document.activeElement = restoredCard; };
    const undo = makeElement({
        dataset: { action: 'undoBuild' },
        parentElement: buildMenu,
    });
    const skip = rt.__test.elements.btnSkip;
    skip.focus = () => { rt.document.activeElement = skip; };
    buildMenu.querySelectorAll = selector => selector.includes('buildCard')
        ? [restoredCard]
        : [];

    rt.document.activeElement = oldCard;
    rt.saveUndoState();
    assert.strictEqual(game.buildCard(rt.createCardByName('麦畑')), true);
    restoredCard.disabled = true;
    rt.render();
    assert.strictEqual(game.builtThisTurn, true);
    assert.strictEqual(rt.document.activeElement, skip);

    rt.document.activeElement = undo;
    restoredCard.disabled = false;
    rt.doUndo();
    assert.strictEqual(typeof rt.__test.elements.confirmOkBtn.onclick, 'function');
    rt.__test.elements.confirmOkBtn.onclick();
    assert.strictEqual(rt.__test.getGame().builtThisTurn, false);
    assert.strictEqual(rt.document.activeElement, restoredCard);
});

runTest('integration: buildLandmark allowed かつ建設候補ありなら専用子ボタンを要求する', () => {
    const rt = loadIntegrationRuntime();
    rt.__test.startLocalGame();
    rt.__test.startBuildPhase({ coins: 10 });
    rt.__test.hideAllModals();
    rt.render();

    const disabledLandmark = makeElement({ disabled: true });
    disabledLandmark.setAttribute('data-action', 'buildLandmark');
    rt.__test.elements.buildMenu.querySelectorAll = selector => selector.includes('buildLandmark') ? [disabledLandmark] : [];

    const snapshot = rt.collectUiLockSnapshot('build-landmark-disabled-child');
    const issue = rt.validateUiInteractability(snapshot).find(item => item.action === 'buildLandmark');
    assert.ok(issue);
    assert.strictEqual(issue.kind, 'allowed-action-container-not-clickable');
    assert.strictEqual(issue.reason, 'action-child-not-clickable');
    assert.strictEqual(rt.recoverUiInteractability(snapshot), true);
    // Recovery replaces stale choices rather than enabling detached buttons.
    assert.strictEqual(disabledLandmark.disabled, true);
    const html = rt.__test.elements.buildMenu.innerHTML;
    assert.ok(/data-action="buildLandmark"[^>]+data-landmark-name="駅"(?![^>]+disabled)/.test(html));
    assert.ok(/data-action="buildLandmark"[^>]+data-landmark-name="電波塔"[^>]+disabled/.test(html));
});
