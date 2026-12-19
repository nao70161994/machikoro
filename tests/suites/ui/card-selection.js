const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadUiRuntime } = require('../../helpers/ui-runtime');

runTest('UiCardDetail helper はカード詳細HTMLのescape契約をpureに固定する', () => {
    const helper = require('../../../js/uiCardDetail');
    const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const card = { name: '<name>', color: 'bad-color', category: '<cat>', cost: 1, diceNums: [1] };
    const content = helper.buildCardDetailContent({
        card,
        escapeHtml: escape,
        getEffectText: () => '<effect>',
        safeCardColorName: color => ['blue', 'green', 'red', 'purple'].includes(color) ? color : 'blue',
    });

    assert.strictEqual(content.title, '<name>');
    assert.ok(content.html.includes('blue-badge'));
    assert.ok(content.html.includes('&lt;cat&gt;'));
    assert.ok(content.html.includes('&lt;effect&gt;'));
    assert.ok(!content.html.includes('<effect>'));

    const landmark = helper.buildLandmarkDetailContent({
        name: '駅',
        emoji: 'E',
        cost: 4,
        effectText: '<landmark-effect>',
        escapeHtml: escape,
    });
    assert.strictEqual(landmark.title, 'E 駅');
    assert.ok(landmark.html.includes('&lt;landmark-effect&gt;'));
    assert.ok(!landmark.html.includes('<landmark-effect>'));
});

runTest('buildCardDetailContent は施設カード詳細HTMLを生成する', () => {
    const { context } = loadUiRuntime();
    const card = context.createCardByName('麦畑');

    const content = context.buildCardDetailContent(card);

    assert.strictEqual(content.title, '麦畑');
    assert.ok(content.html.includes('コスト'));
    assert.ok(content.html.includes('🎲 <span class="card-detail-dice-values"><span class="card-detail-dice-value">1</span></span>'));
    assert.strictEqual((content.html.match(/class="card-detail-dice-value"/g) || []).length, 1);
    assert.ok(content.html.includes('color-badge blue-badge'));
    assert.ok(content.html.includes('card-detail-effect'));
});

runTest('buildLandmarkDetailContent はランドマーク詳細HTMLを生成する', () => {
    const { context } = loadUiRuntime();

    const content = context.buildLandmarkDetailContent('駅');

    assert.ok(content.title.includes('駅'));
    assert.ok(content.html.includes('ランドマーク'));
    assert.ok(content.html.includes('💰 4'));
    assert.ok(content.html.includes('サイコロ'));
});

runTest('夕暮れテーマのカード詳細は共通SVG記号を使い絵文字を表示しない', () => {
    const helper = require('../../../js/uiCardDetail');
    const escape = value => String(value);
    const card = { name: '麦畑', color: 'blue', category: '農業', cost: 1, diceNums: [1] };
    const options = {
        card,
        escapeHtml: escape,
        getEffectText: () => '+1コイン',
        safeCardColorName: color => color,
        useSunsetIcons: true,
    };
    const content = helper.buildCardDetailContent(options);
    assert.ok(content.html.includes('card-detail-coin'));
    assert.ok(content.html.includes('card-detail-dice'));
    assert.ok(!/[💰🎲]/u.test(content.html));

    const landmark = helper.buildLandmarkDetailContent({
        name: '駅', emoji: '🚉', cost: 4, effectText: 'ダイスを選べる', escapeHtml: escape, useSunsetIcons: true,
    });
    assert.strictEqual(landmark.title, '駅');
    assert.ok(landmark.html.includes('card-detail-coin'));
    assert.ok(!/[💰🚉]/u.test(landmark.html + landmark.title));
});

runTest('card select toggle HTML helpers は data-action と aria-pressed を生成する', () => {
    const { context } = loadUiRuntime();

    const cardOn = context.buildCardSelectToggleButtonHtml('麦畑', true);
    assert.ok(cardOn.includes('class="card-toggle-btn on"'));
    assert.ok(cardOn.includes('data-action="toggleCard"'));
    assert.ok(cardOn.includes('data-card-name="麦畑"'));
    assert.ok(cardOn.includes('id="cardToggle_麦畑"'));
    assert.ok(cardOn.includes('aria-pressed="true"'));

    const landmarkOff = context.buildLandmarkSelectToggleButtonHtml('港', false);
    assert.ok(landmarkOff.includes('class="card-toggle-btn off"'));
    assert.ok(landmarkOff.includes('data-action="toggleLandmark"'));
    assert.ok(landmarkOff.includes('data-landmark-name="港"'));
    assert.ok(landmarkOff.includes('aria-pressed="false"'));
});

runTest('card select modal handler はカードとランドマークを data-action で切り替える', () => {
    const { context, elements } = loadUiRuntime();

    context.renderCardSelectModal();
    assert.ok(elements.cardListBasic.innerHTML.includes('data-action="toggleCard"'));
    assert.ok(elements.cardListBasic.innerHTML.includes('aria-pressed="true"'));
    assert.ok(elements.landmarkList.innerHTML.includes('data-action="toggleLandmark"'));
    assert.ok(elements.landmarkList.innerHTML.includes('aria-pressed="true"'));
    assert.ok(!elements.cardListBasic.innerHTML.includes('toggleCard('));
    assert.ok(!elements.landmarkList.innerHTML.includes('toggleLandmark('));

    context.handleCardSelectModalClick({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'toggleCard', cardName: '牧場' },
            closest() { return this; },
        },
    });
    assert.ok(elements.cardListBasic.innerHTML.includes('data-card-name="牧場"'));
    assert.ok(elements.cardListBasic.innerHTML.includes('card-toggle-btn off'));
    assert.ok(/data-card-name="牧場"[^>]+aria-pressed="false"/.test(elements.cardListBasic.innerHTML));

    context.handleCardSelectModalClick({
        preventDefault() {},
        target: {
            disabled: false,
            dataset: { action: 'toggleLandmark', landmarkName: '港' },
            closest() { return this; },
        },
    });
    assert.ok(elements.landmarkList.innerHTML.includes('data-landmark-name="港"'));
    assert.ok(elements.landmarkList.innerHTML.includes('card-toggle-btn off'));
    assert.ok(/data-landmark-name="港"[^>]+aria-pressed="false"/.test(elements.landmarkList.innerHTML));
});

runTest('renderCardSelectModal はカード選択を表示順でソートする', () => {
    const { context, elements } = loadUiRuntime();

    context.renderCardSelectModal();

    const basic = elements.cardListBasic.innerHTML;
    assertOrder(basic, '麦畑', '牧場', '森林');
    assertOrder(basic, 'リンゴ園', 'パン屋');
    assertOrder(basic, 'ファミレス', 'スタジアム');
    assert.ok(basic.includes('data-action="toggleCard"'));
    assert.ok(!basic.includes('onclick="toggleCard'));
});
