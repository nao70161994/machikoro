const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadGameRuntime } = require('../../helpers/runtime-loaders');

const runtime = loadGameRuntime();
const {
    GameManager,
    createCardByName,
    createCardById,
    CARD_EFFECTS,
    CARD_CATEGORIES,
    CARD_CATEGORY_GROUPS,
    isCardInCategoryGroup,
    CARD_IDS,
    CARD_NAME_BY_ID,
    CARD_ID_BY_NAME,
    CARD_EFFECT_METADATA,
    CARDS,
    CARD_DEFS,
    CARD_INCOME_EFFECT_HANDLERS,
} = runtime;

function plainProfile(profile) {
    return Object.assign({}, profile, { triggers: Array.from(profile.triggers) });
}

runTest('CARD_EFFECT_METADATA は CARD_EFFECTS を網羅する', () => {
    const effects = Object.values(CARD_EFFECTS);
    assert.deepStrictEqual(
        Object.keys(CARD_EFFECT_METADATA).sort(),
        effects.slice().sort()
    );
    for (const effect of effects) {
        const metadata = CARD_EFFECT_METADATA[effect];
        assert.ok(metadata.timing, `metadata timing missing: ${effect}`);
        assert.ok(metadata.targetScope, `metadata targetScope missing: ${effect}`);
        assert.ok(metadata.cpuKind, `metadata cpuKind missing: ${effect}`);
    }
});

runTest('CARD_EFFECT_METADATA の分類値と複合triggerは許可値だけを使う', () => {
    const allowedTimings = new Set(['income', 'pending', 'build', 'turnEnd']);
    const allowedScopes = new Set(['self', 'current', 'opponent', 'opponents', 'all']);
    const allowedKinds = new Set(['income', 'comboIncome', 'conditionalIncome', 'conditionalSteal', 'interactive', 'steal', 'upkeep', 'redistribute']);
    const allowedTriggers = new Set(['onBuild', 'afterIncome', 'turnEndPrompt']);

    for (const metadata of Object.values(CARD_EFFECT_METADATA)) {
        assert.ok(allowedTimings.has(metadata.timing));
        assert.ok(allowedScopes.has(metadata.targetScope));
        assert.ok(allowedKinds.has(metadata.cpuKind));
        if (metadata.triggers) {
            assert.ok(Array.isArray(metadata.triggers));
            assert.ok(metadata.triggers.every(trigger => allowedTriggers.has(trigger)));
        }
    }
    assert.deepStrictEqual(Array.from(CARD_EFFECT_METADATA[CARD_EFFECTS.LOAN].triggers), ['onBuild', 'afterIncome']);
    assert.deepStrictEqual(Array.from(CARD_EFFECT_METADATA[CARD_EFFECTS.ITSTARTUP].triggers), ['afterIncome', 'turnEndPrompt']);
});

runTest('CARD_CATEGORY_GROUPS は飲食店・商店の分類判定を共有する', () => {
    assert.ok(CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP.includes(CARD_CATEGORIES.RESTAURANT));
    assert.ok(CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP.includes(CARD_CATEGORIES.SHOP));
    assert.strictEqual(isCardInCategoryGroup(CARDS.find(c => c.name === 'パン屋'), CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP), true);
    assert.strictEqual(isCardInCategoryGroup(CARDS.find(c => c.name === '麦畑'), CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP), false);
    assert.strictEqual(createCardByName('貸金業').category, CARD_CATEGORIES.SPECIAL);
    assert.strictEqual(createCardByName('引越し屋').category, CARD_CATEGORIES.SPECIAL);
    assert.strictEqual(isCardInCategoryGroup(createCardByName('貸金業'), CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP), false);
    assert.strictEqual(isCardInCategoryGroup(createCardByName('引越し屋'), CARD_CATEGORY_GROUPS.RESTAURANT_OR_SHOP), false);
});

runTest('getCardActivationProfile は NORMAL の色別対象と複合triggerを返す', () => {
    const wheat = createCardByName('麦畑');
    const cafe = createCardByName('カフェ');
    const bakery = createCardByName('パン屋');
    const loan = createCardByName('貸金業');
    const itStartup = createCardByName('ITベンチャー');

    assert.deepStrictEqual(plainProfile(runtime.getCardActivationProfile(wheat)), {
        cardId: CARD_IDS.WHEAT_FIELD,
        effect: CARD_EFFECTS.NORMAL,
        color: 'blue',
        timing: 'income',
        targetScope: 'self',
        cpuKind: 'income',
        requires: null,
        sideEffect: null,
        incomeHandler: null,
        triggers: [],
    });
    assert.deepStrictEqual(plainProfile(runtime.getCardActivationProfile(bakery)).targetScope, 'self');
    assert.deepStrictEqual(plainProfile(runtime.getCardActivationProfile(cafe)).targetScope, 'current');
    assert.deepStrictEqual(plainProfile(runtime.getCardActivationProfile(cafe)).cpuKind, 'conditionalSteal');
    assert.deepStrictEqual(plainProfile(runtime.getCardActivationProfile(loan)).triggers, ['onBuild', 'afterIncome']);
    assert.deepStrictEqual(plainProfile(runtime.getCardActivationProfile(itStartup)).triggers, ['afterIncome', 'turnEndPrompt']);
    assert.deepStrictEqual(plainProfile(GameManager.cardActivationProfile(cafe)), plainProfile(runtime.getCardActivationProfile(cafe)));
});

runTest('CARD_DEFS は CARDS と ID map の正本になる', () => {
    assert.strictEqual(CARD_DEFS.length, runtime.CARDS.length);
    assert.deepStrictEqual(
        CARD_DEFS.map(def => def.id),
        runtime.CARDS.map(card => card.id)
    );
    assert.deepStrictEqual(
        CARD_DEFS.map(def => def.name),
        runtime.CARDS.map(card => card.name)
    );
    for (const def of CARD_DEFS) {
        assert.strictEqual(CARD_NAME_BY_ID[def.id], def.name);
        assert.strictEqual(CARD_ID_BY_NAME[def.name], def.id);
    }
});

runTest('CARD_IDS は全カード名へ対応する', () => {
    const ids = Object.values(CARD_IDS);
    assert.strictEqual(new Set(ids).size, ids.length);
    assert.deepStrictEqual(
        Array.from(Object.keys(CARD_NAME_BY_ID), String).sort(),
        Array.from(ids, String).sort()
    );
    assert.deepStrictEqual(
        Array.from(Object.values(CARD_NAME_BY_ID), String).sort(),
        Array.from(runtime.CARDS, card => card.name).sort()
    );
    for (const [id, name] of Object.entries(CARD_NAME_BY_ID)) {
        assert.strictEqual(CARD_ID_BY_NAME[name], id);
    }
});

runTest('Card の stable id は clone と createCardById で保持される', () => {
    const ids = Object.values(CARD_IDS);
    for (const card of runtime.CARDS) {
        assert.ok(card.id, 'card id missing: ' + card.name);
        assert.strictEqual(CARD_NAME_BY_ID[card.id], card.name);
        assert.ok(ids.includes(card.id), 'unknown card id: ' + card.id);

        const byName = createCardByName(card.name);
        const byId = createCardById(card.id);
        assert.strictEqual(byName.id, card.id);
        assert.deepStrictEqual(byId, byName);
    }
});

runTest('CARD_INCOME_EFFECT_HANDLERS は金額計算だけを共有する effect を網羅する', () => {
    const expected = [
        CARD_EFFECTS.CHEESE,
        CARD_EFFECTS.FURNITURE,
        CARD_EFFECTS.MARKET,
        CARD_EFFECTS.FLOWER,
        CARD_EFFECTS.FOODWAREHOUSE,
        CARD_EFFECTS.FEWLANDMARK,
        CARD_EFFECTS.CORNFIELD,
        CARD_EFFECTS.WINERY,
        CARD_EFFECTS.DRINKFACTORY,
    ];
    assert.deepStrictEqual(
        Object.keys(CARD_INCOME_EFFECT_HANDLERS).sort(),
        expected.slice().sort()
    );
    for (const effect of expected) {
        assert.strictEqual(CARD_EFFECT_METADATA[effect].timing, 'income');
    }
});

runTest('CARDSを色順→ダイス出目順にソートできる', () => {
    const COLOR_ORDER = { blue: 0, green: 1, red: 2, purple: 3 };
    const sorted = [...runtime.CARDS].sort((a, b) => {
        const cd = (COLOR_ORDER[a.color] ?? 9) - (COLOR_ORDER[b.color] ?? 9);
        if (cd !== 0) return cd;
        return Math.min(...a.diceNums) - Math.min(...b.diceNums);
    });
    for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1], cur = sorted[i];
        const po = COLOR_ORDER[prev.color] ?? 9;
        const co = COLOR_ORDER[cur.color] ?? 9;
        assert.ok(po <= co, `色順が正しくない: ${prev.name}(${prev.color}) > ${cur.name}(${cur.color})`);
        if (po === co) {
            assert.ok(
                Math.min(...prev.diceNums) <= Math.min(...cur.diceNums),
                `同色内のダイス順が正しくない: ${prev.name} > ${cur.name}`
            );
        }
    }
});
