'use strict';
const assert = require('assert');
const LocalGameEngineRuntime = require('../js/localGameEngineRuntime');
const { runTest } = require('./helpers/test-utils');

function createHarness(options = {}) {
    const calls = [];
    let online = options.online === true;
    let shadow = options.shadow === true;
    let authority = options.authority === true;
    let game = options.game || { id: 'live' };
    let undoState = { id: 'undo' };
    const controller = { value: null, set(value) { this.value = value; }, get() { return this.value; } };
    const runtime = LocalGameEngineRuntime.createRuntime({
        actionProposal: { create: (action, data) => ({ action, data }) },
        adapterOptions: () => options.adapterOptions || {},
        assignShopStock: (target, value) => { calls.push(['assignStock', value]); Object.assign(target, value); },
        checkpoint: (event, details) => calls.push(['checkpoint', event, details]),
        clientShadow: {
            createOutcomeController: () => controller,
            prepare(input) {
                calls.push(['prepare', input.action]);
                return { action: input.action, transition: input.transition(input.snapshot, input.action, input.data) };
            },
            adoptPrepared(input) {
                calls.push(['adoptPrepared', input.prepared.action]);
                const transition = input.prepared.transition;
                const valid = transition && transition.ok === true && transition.snapshot;
                const adopted = valid && options.adoption !== false &&
                    input.adoptSnapshot(transition.snapshot) === true;
                return {
                    report: { status: valid ? 'authority-direct' : 'transition-error' },
                    authority: {
                        authority: adopted ? 'pure-transition' : 'mutable',
                        reason: adopted ? '' : valid ? 'adoption-failed' : transition.reason,
                    },
                };
            },
            finish(input) { calls.push(['finish', input.prepared.action]); return { report: { status: 'matched' }, authority: { authority: input.authorityEnabled ? 'pure-transition' : 'legacy' } }; },
            equalSnapshots: () => true,
        },
        determinism: { isResolved: () => options.resolved !== false },
        getEngine: () => ({
            transitionSnapshot: input => options.transitionFailure
                ? { ok: false, reason: 'action-rejected', snapshot: null }
                : {
                    ok: true,
                    reason: '',
                    snapshot: { game: { id: 'transitioned' }, undoState: input.snapshot.undoState },
                },
            applyMutableAction: input => {
                calls.push(['mutable', input.action]);
                if (options.applyMutableAction) return options.applyMutableAction(input);
                return options.mutableResult !== false;
            },
        }),
        gameRuntime: {
            setGame(value) { game = value; calls.push(['setGame', value]); },
            setUndoState(value) { undoState = value; calls.push(['setUndo', value]); },
        },
        getGameState: () => ({ game, undoState }),
        getOnlineState: () => ({ isOnlineGame: online }),
        isAuthorityEnabled: () => authority,
        isShadowEnabled: () => shadow,
        pendingActionsFor: () => [],
        onCpuActionApplied: options.onCpuActionApplied,
        render: () => calls.push(['render']),
        runtimeAdapter: {
            create: () => ({
                hydrate: snapshot => ({ game: { id: 'hydrated' }, shopStock: { A: 2 }, undoState: snapshot.undoState }),
                serialize: runtimeValue => ({ game: runtimeValue.game, undoState: runtimeValue.undoState }),
            }),
        },
        scheduleCpu: () => calls.push(['scheduleCpu']),
        sendAction: (action, data) => {
            calls.push(['send', action, data]);
            return Object.prototype.hasOwnProperty.call(options, 'sendResult')
                ? options.sendResult
                : 'sent';
        },
        shopStock: options.shopStock || {},
        stationName: '駅',
        transitionLogLimit: options.transitionLogLimit,
        snapshot: {
            serializeGameState(value, stock, metadata) {
                calls.push(['snapshotLogLimit', metadata.logLimit]);
                return { game: value, stock: { ...stock }, undoState: metadata.undoState };
            },
        },
    });
    return { calls, controller, runtime, setOnline: value => { online = value; }, setShadow: value => { shadow = value; }, setAuthority: value => { authority = value; } };
}

runTest('local game engine runtimeはlocal human actionのcheckpoint・render・schedule順を所有する', () => {
    const h = createHarness();
    assert.strictEqual(h.runtime.runHuman('nextTurn', {}, () => { h.calls.push(['fallback']); return true; }), true);
    assert.deepStrictEqual(h.calls.map(call => call[0]), [
        'checkpoint', 'fallback', 'checkpoint', 'render', 'checkpoint', 'scheduleCpu', 'checkpoint',
    ]);
    assert.deepStrictEqual(h.calls.map(call => call[1]).filter(Boolean), [
        'action-start', 'action-local-applied', 'action-rendered', 'action-scheduleCPU-returned',
    ]);
});

runTest('local game engine runtimeはonline actionを送信だけで終える', () => {
    const h = createHarness({ online: true });
    let fallback = 0;
    assert.strictEqual(h.runtime.runHuman('rollDice', { forceDice: 2 }, () => { fallback++; }), 'sent');
    assert.strictEqual(fallback, 0);
    assert.deepStrictEqual(h.calls.map(call => call[0]), ['checkpoint', 'send', 'checkpoint']);
});

for (const sendResult of [true, false]) {
    runTest(`local game engine runtimeはonline CPU送信${sendResult ? '成功' : '拒否'}を正確に返す`, () => {
        const h = createHarness({ online: true, sendResult });

        assert.strictEqual(h.runtime.runCpu('resolveIT', { doSave: true }, () => true), sendResult);
        assert.deepStrictEqual(h.calls.map(call => call[0]), ['send', 'checkpoint']);
        assert.deepStrictEqual(h.calls[1], [
            'checkpoint',
            'cpu-action-online-send',
            { action: 'resolveIT', sent: sendResult },
        ]);
        assert.strictEqual(h.calls.some(call => call[0] === 'render'), false);
        assert.strictEqual(h.calls.some(call => call[0] === 'scheduleCpu'), false);
    });
}

runTest('local game engine runtimeはonline CPUの非boolean送信結果をfail closedにする', () => {
    const h = createHarness({ online: true, sendResult: 'sent' });
    assert.strictEqual(h.runtime.runCpu('nextTurn', {}, () => true), false);
    assert.strictEqual(h.calls[1][2].sent, false);
});

runTest('local game engine runtimeはprepared authority成功時にhuman fallbackを実行しない', () => {
    const h = createHarness({ shadow: true, authority: true });
    let fallback = 0;
    assert.strictEqual(h.runtime.runHuman('nextTurn', {}, () => { fallback += 1; return true; }), true);
    assert.strictEqual(fallback, 0);
    assert.ok(h.calls.some(call => call[0] === 'adoptPrepared'));
    assert.strictEqual(h.calls.some(call => call[0] === 'finish'), false);
    assert.strictEqual(h.controller.get().authority.authority, 'pure-transition');
});

runTest('local game engine runtimeはprepared authority成功時にCPU mutable適用を省略する', () => {
    const h = createHarness({ shadow: true, authority: true });
    h.runtime.runCpu('nextTurn', {}, () => { h.calls.push(['fallback']); });
    assert.ok(h.calls.some(call => call[0] === 'adoptPrepared'));
    assert.strictEqual(h.calls.some(call => call[0] === 'mutable'), false);
    assert.strictEqual(h.calls.some(call => call[0] === 'fallback'), false);
});

runTest('local game engine runtimeはCPU mutable拒否をrender・再scheduleせず返す', () => {
    const h = createHarness({ mutableResult: false });

    assert.strictEqual(h.runtime.runCpu('nextTurn', {}, () => true), false);
    assert.ok(h.calls.some(call => call[0] === 'mutable'));
    assert.ok(h.calls.some(call => call[1] === 'cpu-action-rejected'));
    assert.strictEqual(h.calls.some(call => call[0] === 'render'), false);
    assert.strictEqual(h.calls.some(call => call[0] === 'scheduleCpu'), false);
});

runTest('local game engine runtimeは未解決・transition・採用失敗をmutableへ戻す', () => {
    const unresolved = createHarness({ shadow: true, authority: true, resolved: false });
    let fallback = 0;
    unresolved.runtime.runHuman('rollDice', {}, () => { fallback += 1; return true; });
    assert.strictEqual(fallback, 1);

    for (const option of [{ transitionFailure: true }, { adoption: false }]) {
        const h = createHarness({ shadow: true, authority: true, ...option });
        let calls = 0;
        h.runtime.runHuman('nextTurn', {}, () => { calls += 1; return true; });
        assert.strictEqual(calls, 1);
        assert.ok(h.calls.some(call => call[0] === 'finish'));
    }
});

runTest('local game engine runtimeはresolved shadowだけを比較しoutcome controllerへ記録する', () => {
    const h = createHarness({ shadow: true, authority: true });
    const prepared = h.runtime.prepare('nextTurn', {});
    const outcome = h.runtime.finish(prepared);
    assert.strictEqual(outcome.authority.authority, 'pure-transition');
    assert.strictEqual(h.controller.get(), outcome);
    const unresolved = createHarness({ shadow: true, resolved: false });
    assert.strictEqual(unresolved.runtime.prepare('rollDice', { forceDice: null }), null);
});

runTest('local game engine runtimeはaction別log limitを遷移入力に適用する', () => {
    const h = createHarness({
        shadow: true,
        transitionLogLimit: action => action === 'nextTurn' ? 0 : Number.MAX_SAFE_INTEGER,
    });
    h.runtime.prepare('nextTurn', {});
    assert.deepStrictEqual(h.calls.find(call => call[0] === 'snapshotLogLimit'), [
        'snapshotLogLimit', 0,
    ]);
});

runTest('local game engine runtimeは必須依存欠落を初期化前に拒否する', () => {
    assert.throws(() => LocalGameEngineRuntime.createRuntime(), /dependency is required/);
});

runTest('local game engine runtimeは権威OFFと採用失敗時にもCPUのカード購入を在庫へ1回反映する', () => {
    const { applyMutableAction } = require('../js/gameEngine');
    for (const options of [{}, { shadow: true, authority: true, adoption: false }]) {
        const shopStock = { 森林: 2 };
        const purchases = [];
        const game = { buildCard(card) { purchases.push(card.name); return true; } };
        const h = createHarness({
            ...options, game, shopStock, applyMutableAction,
            adapterOptions: {
                createCardByName: name => ({ name }),
                decrementShopStock(stock, card, current) {
                    assert.strictEqual(current, game);
                    stock[card.name]--;
                },
            },
        });
        assert.strictEqual(h.runtime.runCpu('buildCard', { cardName: '森林' }, () => {
            assert.fail('mutable action was already handled');
        }), true);
        assert.deepStrictEqual(purchases, ['森林']);
        assert.strictEqual(shopStock.森林, 1);
    }
});

runTest('CPU手番の終了は施設購入用の依存を要求しない', () => {
    const h = createHarness({
        get adapterOptions() { assert.fail('nextTurn should not initialize the card adapter'); },
        applyMutableAction(context) {
            assert.strictEqual(context.action, 'nextTurn');
            assert.ok(!Object.hasOwn(context, 'shopStock'));
            return true;
        },
    });
    assert.strictEqual(h.runtime.runCpu('nextTurn', {}, () => assert.fail('unexpected fallback')), true);
});

runTest('CPUの操作音はローカル適用成功時だけ通知し送信や失敗では鳴らさない', () => {
    for (const options of [{}, { shadow: true, authority: true }, { online: true }, { mutableResult: false }]) {
        const cues = [];
        const h = createHarness({ ...options, onCpuActionApplied: action => cues.push(action) });
        h.runtime.runCpu('rollDice', { forceDice: 1 }, () => true);
        assert.deepStrictEqual(cues, options.online || options.mutableResult === false ? [] : ['rollDice']);
    }
});
