'use strict';
const assert = require('assert');
const DesignTheme = require('../js/designTheme');
const { runTest } = require('./helpers/test-utils');

function createPage(storage, loading = false, extraElements = {}) {
    const listeners = {};
    const attributes = {};
    const elements = {
        designThemeSelect: { value: '' },
        designThemeCurrentLabel: { textContent: '' },
        designThemeStatus: { textContent: '' },
        ...extraElements,
    };
    const document = {
        readyState: loading ? 'loading' : 'complete',
        documentElement: { setAttribute: (key, value) => { attributes[key] = value; } },
        getElementById: id => elements[id] || null,
        addEventListener: (type, listener) => { listeners[type] = listener; },
    };
    const runtime = DesignTheme.initialize(document, () => storage);
    return { runtime, attributes, elements, listeners };
}
function storageWith(value) {
    const values = { savedGame: 'saved-game', onlineSession: 'online-session' };
    if (value != null) values[DesignTheme.STORAGE_KEY] = value;
    return { values, getItem: key => values[key], setItem: (key, value) => { values[key] = value; } };
}

runTest('画面レイアウトの監視は5つの表示先に限定し、卓の座標変更を判定に使わない', () => {
    const ids = ['titleScreen', 'gameScreen', 'resumeSection', 'onlineResumeSection', 'offlineNotice'];
    const nodes = Object.fromEntries([...ids, 'cardboardSeats'].map(id =>
        [id, { id, style: { display: id === 'titleScreen' ? '' : 'none' }, dataset: {} }]));
    const observed = [];
    let notify;
    class Observer {
        constructor(listener) { notify = listener; }
        observe(node, options) {
            assert.deepStrictEqual(options, { attributes: true, attributeFilter: ['style'] });
            observed.push(node.id);
        }
    }
    const documentRef = {
        readyState: 'complete', defaultView: { MutationObserver: Observer },
        getElementById: id => nodes[id] || null,
        documentElement: { setAttribute() {} }, addEventListener() {},
    };
    DesignTheme.initialize(documentRef, () => storageWith('cardboard'));
    assert.deepStrictEqual(observed.sort(), ids.slice().sort());
    assert.strictEqual(nodes.gameScreen.dataset.layoutDisplay, 'none');
    const displays = ['none', 'block', 'flex', 'block', 'block'];
    ids.forEach((id, i) => { nodes[id].style.display = displays[i]; });
    notify(ids.map(id => ({ target: nodes[id] })));
    assert.deepStrictEqual(ids.map(id => nodes[id].dataset.layoutDisplay), displays);
    nodes.titleScreen.style.display = '';
    notify([{ target: nodes.titleScreen }]);
    assert.notStrictEqual(nodes.titleScreen.dataset.layoutDisplay, 'none');

    const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'style.css'), 'utf8');
    for (const match of css.matchAll(/:has\((?:[^()]|\([^()]*\))*\)/g)) {
        assert.ok(!match[0].includes('[style'), match[0]);
    }
});

runTest('デザインはカード盤面が既定で、切替・再起動後も保存ゲームと接続情報を維持する', () => {
    const storage = storageWith();
    const first = createPage(storage);
    assert.strictEqual(first.attributes['data-design'], 'cardboard');
    assert.strictEqual(first.elements.designThemeCurrentLabel.textContent, 'にぎわい広場（カード盤面）');
    first.listeners.change({ target: { id: 'designThemeSelect', value: 'sunset' } });
    assert.strictEqual(first.elements.designThemeCurrentLabel.textContent, '夕暮れの街');
    const second = createPage(storage, true);
    assert.strictEqual(second.attributes['data-design'], 'sunset');
    second.listeners.DOMContentLoaded();
    assert.strictEqual(second.elements.designThemeSelect.value, 'sunset');
    assert.strictEqual(second.elements.designThemeCurrentLabel.textContent, '夕暮れの街');
    second.listeners.change({ target: { id: 'designThemeSelect', value: 'classic' } });
    assert.strictEqual(second.elements.designThemeCurrentLabel.textContent, 'クラシック');
    assert.strictEqual(createPage(storage).runtime.current(), 'classic');
    assert.strictEqual(storage.values.savedGame, 'saved-game');
    assert.strictEqual(storage.values.onlineSession, 'online-session');
});
runTest('盤面モードは端末設定として保存し、ゲーム状態とは独立して切り替えられる', () => {
    const storage = storageWith();
    const page = createPage(storage);
    page.listeners.change({ target: { id: 'designThemeSelect', value: 'plaza' } });
    assert.strictEqual(page.runtime.current(), 'plaza');
    assert.strictEqual(page.elements.designThemeCurrentLabel.textContent, '夕暮れの広場');
    assert.strictEqual(storage.values[DesignTheme.STORAGE_KEY], 'plaza');
    assert.strictEqual(DesignTheme.normalize('plaza'), 'plaza');
    assert.strictEqual(DesignTheme.normalize('unknown'), 'classic');
});
runTest('別端末のデザイン選択と無関係な設定イベントに干渉しない', () => {
    const host = createPage(storageWith('sunset'));
    const guest = createPage(storageWith());
    guest.listeners.change({ target: { id: 'marketRuleSelect', value: 'sunset' } });
    assert.strictEqual(host.runtime.current(), 'sunset');
    assert.strictEqual(guest.runtime.current(), 'cardboard');
});
runTest('設定破損・ストレージ禁止時も起動と一時切替を可能にする', () => {
    assert.strictEqual(createPage(storageWith('invalid')).runtime.current(), 'classic');
    const page = createPage({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
    page.listeners.change({ target: { id: 'designThemeSelect', value: 'sunset' } });
    assert.strictEqual(page.runtime.current(), 'sunset');
    assert.ok(page.elements.designThemeStatus.textContent.includes('今回のみ'));
});

runTest('新版は操作と盤面をガイド・ログより先に置き、従来版では元のDOM順序へ戻す', () => {
    const names = ['status', 'guide', 'actions', 'log', 'players', 'build', 'footer', 'restart'];
    const nodes = Object.fromEntries(names.map(name => [name, { name }]));
    const children = names.map(name => nodes[name]);
    let moves = 0;
    const screen = {
        querySelector: selector => selector === '.game-action-panel' ? nodes.actions : nodes.players,
        insertBefore(element, anchor) {
            moves++;
            children.splice(children.indexOf(element), 1);
            children.splice(children.indexOf(anchor), 0, element);
        },
    };
    for (const node of children) {
        node.parentElement = screen;
        Object.defineProperty(node, 'nextElementSibling', { get: () => children[children.indexOf(node) + 1] });
    }
    const page = createPage(storageWith('classic'), false, {
        gameScreen: screen, tutorialBox: nodes.guide, gameLogContainer: nodes.log, onlineLeaveHelp: nodes.footer,
    });
    assert.deepStrictEqual(children.map(node => node.name), names);
    page.runtime.apply('sunset');
    const expected = ['status', 'actions', 'players', 'build', 'guide', 'log', 'footer', 'restart'];
    assert.deepStrictEqual(children.map(node => node.name), expected);
    const firstMoveCount = moves;
    page.runtime.apply('sunset');
    assert.strictEqual(moves, firstMoveCount);
    assert.deepStrictEqual(children.map(node => node.name), expected);
    page.runtime.apply('classic');
    assert.deepStrictEqual(children.map(node => node.name), names);
    assert.strictEqual(children[3], nodes.log);
});

runTest('広場テーマは夕暮れのアート・操作・アクセシビリティの共通CSSを継承する', () => {
    const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'style.css'), 'utf8');
    const scope = 'html:is([data-design="sunset"], [data-design="plaza"])';
    assert.ok(css.includes(`${scope} .sunset-facility-art {\n    display: block;`));
    assert.ok(css.includes(`${scope} body.accessibility-high-contrast`));
    assert.ok(css.includes(`${scope} .game-action-panel`));
    assert.ok(css.includes(`${scope} .town-street`));
    // The camera board owns its layout; document-grid placement is sunset-only.
    assert.ok(css.includes('html[data-design="sunset"] #gameScreen[style*="display: block"] > .game-action-panel {\n        grid-area: actions;'));
    assert.ok(css.includes('html[data-design="plaza"] #plazaWorld'));
});

runTest('カード盤面のテーマも端末設定として保存できる', () => {
    assert.strictEqual(DesignTheme.normalize('cardboard'), 'cardboard');
});

runTest('テーマ切替は非表示化前に通知し既存change通知は更新後に保つ', () => {
    const original = global.CustomEvent;
    global.CustomEvent = class {
        constructor(type, options) { this.type = type; this.detail = options.detail; }
    };
    try {
        const storage = storageWith('cardboard');
        const events = [];
        let design;
        const document = {
            readyState: 'complete',
            documentElement: { setAttribute(key, value) { if (key === 'data-design') design = value; } },
            getElementById() { return null; }, addEventListener() {},
            dispatchEvent(event) { events.push({ type: event.type, design, detail: event.detail }); },
        };
        const runtime = DesignTheme.initialize(document, () => storage);
        events.length = 0;
        runtime.apply('plaza', true);
        assert.deepStrictEqual(events, [
            { type: 'design-theme-will-change', design: 'cardboard', detail: { design: 'plaza' } },
            { type: 'design-theme-change', design: 'plaza', detail: { design: 'plaza' } },
        ]);
        assert.strictEqual(runtime.current(), 'plaza');
        assert.strictEqual(storage.values[DesignTheme.STORAGE_KEY], 'plaza');
        assert.strictEqual(storage.values.savedGame, 'saved-game');
        assert.strictEqual(storage.values.onlineSession, 'online-session');
    } finally {
        if (original === undefined) delete global.CustomEvent;
        else global.CustomEvent = original;
    }
});

runTest('ビジュアルCIはカード卓の配置と共有アートの変更も対象にする', () => {
    const fs = require('fs');
    const path = require('path');
    const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/plaza-visual-review.yml'), 'utf8');
    const filters = workflow.split('    workflow_dispatch:')[0];
    assert.ok(filters.includes("- 'js/cardTable*.js'"));
    assert.ok(filters.includes("- 'icons/**'"));
    assert.ok(filters.includes("- 'tests/browser/repository-review.spec.js'"));
    assert.ok(workflow.includes('playwright test repository-review.spec.js --project=mobile-webkit'));
});

runTest('演出スピードは端末設定で、標準・速い・最小を両方のセレクトに反映する', () => {
    const speed = DesignTheme.animationSpeed;
    const storage = storageWith('plaza');
    const attributes = {};
    const elements = {
        animationSpeedSelect: { value: '' },
        gameAnimationSpeedSelect: { value: '' },
        animationSpeedStatus: { textContent: '' },
    };
    const listeners = {};
    const document = {
        readyState: 'loading',
        documentElement: { setAttribute: (key, value) => { attributes[key] = value; } },
        getElementById: id => elements[id] || null,
        addEventListener: (type, listener) => { listeners[type] = listener; },
    };
    const runtime = speed.initialize(document, () => storage);
    assert.strictEqual(runtime.current(), 'standard');
    listeners.DOMContentLoaded();
    listeners.change({ target: { id: 'animationSpeedSelect', value: 'fast' } });
    assert.strictEqual(elements.gameAnimationSpeedSelect.value, 'fast');
    assert.strictEqual(attributes['data-animation-speed'], 'fast');
    listeners.change({ target: { id: 'gameAnimationSpeedSelect', value: 'minimal' } });
    assert.strictEqual(elements.animationSpeedSelect.value, 'minimal');
    assert.strictEqual(storage.values[speed.STORAGE_KEY], 'minimal');
    assert.strictEqual(speed.initialize(document, () => storage).current(), 'minimal');
    assert.strictEqual(storage.values[DesignTheme.STORAGE_KEY], 'plaza');
    assert.strictEqual(storage.values.savedGame, 'saved-game');
    assert.strictEqual(storage.values.onlineSession, 'online-session');
    assert.strictEqual(speed.scale('standard'), 1);
    assert.strictEqual(speed.scale('fast'), 0.5);
    assert.ok(speed.scale('minimal') < speed.scale('fast'));
    assert.strictEqual(speed.normalize('invalid'), 'standard');
});

runTest('演出設定はストレージが拒否されても一時適用できる', () => {
    const attributes = {};
    const document = {
        readyState: 'complete',
        documentElement: { setAttribute: (key, value) => { attributes[key] = value; } },
        getElementById: () => null,
        addEventListener() {},
    };
    const runtime = DesignTheme.animationSpeed.initialize(document, () => { throw new Error('blocked'); });
    assert.strictEqual(runtime.current(), 'standard');
    runtime.apply('fast', true);
    assert.strictEqual(attributes['data-animation-speed'], 'fast');
});
