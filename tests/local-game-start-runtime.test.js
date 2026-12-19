'use strict';
const assert = require('assert');
const LocalGameStart = require('../js/localGameStart');
const LocalGameStartRuntime = require('../js/localGameStartRuntime');
const LocalPlayerSettings = require('../js/localPlayerSettings');
const UiPlayerCount = require('../js/uiPlayerCount');
const { makeElement, runTest } = require('./helpers/test-utils');

function createHarness(options = {}) {
    const calls = [];
    const elements = {
        btnStart: makeElement(),
        cpuSpeed: makeElement({ value: '1500' }),
        localCpuSpeedSettings: makeElement(),
        gameScreen: makeElement(),
        localRlModelStatus: makeElement(),
        playerCount: makeElement(),
        playerSettings: makeElement(),
        titleScreen: makeElement(),
    };
    if (options.playerTypeSelect) {
        elements.playerSettings.querySelector = selector => {
            calls.push(['findPlayerTypeSelect', selector]);
            return options.playerTypeSelect;
        };
    }
    let state = {
        selectedCount: options.playerCount || 2,
        playerSettings: options.settings || [
            { type: 'human', difficulty: 'normal', name: 'A' },
            { type: 'cpu', difficulty: options.difficulty || 'normal', name: 'B' },
        ],
        cpuSpeed: 1500,
    };
    const setupRuntime = {
        snapshot: () => ({
            selectedCount: state.selectedCount,
            playerSettings: state.playerSettings.map(value => ({ ...value })),
            cpuSpeed: state.cpuSpeed,
        }),
        setSelectedCount(value) { state.selectedCount = value; return this.snapshot(); },
        setPlayerSettings(value) { state.playerSettings = value.map(item => ({ ...item })); return this.snapshot(); },
        setPlayerSetting(index, value) { state.playerSettings[index] = { ...value }; return this.snapshot(); },
        setPlayerName(index, value) { state.playerSettings[index].name = value; return this.snapshot(); },
        replace(value) { state = { ...value, playerSettings: value.playerSettings.map(item => ({ ...item })) }; return this.snapshot(); },
    };
    const portfolio = options.portfolio || {
        eligibleLoadState: () => options.loadState || ({ status: 'ready', ready: 1, total: 1, errors: [] }),
        preloadEligibleModels: (...args) => { calls.push(['preload', ...args]); return options.preload || null; },
    };
    const runtime = LocalGameStartRuntime.createRuntime({
        cancelPendingResume: options.cancelPendingResume,
        console: { warn: error => calls.push(['warn', error]), error: error => calls.push(['error', error]) },
        document: { getElementById: id => elements[id] || null },
        focusGame: () => calls.push(['focusGame']),
        getPortfolio: () => portfolio,
        initializeGame: count => calls.push(['initializeGame', count]),
        notifyLifecycleStart: () => calls.push(['notifyLifecycleStart']),
        playerCount: UiPlayerCount,
        playerSettings: LocalPlayerSettings,
        resetOnline: () => calls.push(['resetOnline']),
        resetStats: () => calls.push(['resetStats']),
        resetUiLocks: () => calls.push(['resetUiLocks']),
        saveSettings: () => calls.push(['saveSettings']),
        setupRuntime,
        showNotice: message => calls.push(['showNotice', message]),
        startPolicy: LocalGameStart,
    });
    return { calls, elements, getState: () => state, runtime };
}

runTest('人数と席の種類を変更した時だけ必要なCPU設定を表示し、速度は保持する', () => {
    const { runtime, elements } = createHarness();
    elements.cpuSpeed.value = '700';
    runtime.renderPlayerSettings();
    assert.strictEqual(elements.localCpuSpeedSettings.hidden, false);
    runtime.changePlayerType(1, 'human');
    assert.strictEqual(elements.localCpuSpeedSettings.hidden, true);
    assert.ok(!elements.playerSettings.innerHTML.includes('player-setting-note'));
    runtime.changeCount(1);
    runtime.changePlayerType(2, 'strong');
    assert.strictEqual(elements.localCpuSpeedSettings.hidden, false);
    assert.strictEqual(elements.cpuSpeed.value, '700');
    runtime.changeCount(-1);
    assert.strictEqual(elements.localCpuSpeedSettings.hidden, true);
});

runTest('local開始とquick開始は古い保存resumeの完了を無効化する', () => {
    const ResumeState = require('../js/localResumePreloadState');
    for (const quick of [false, true]) {
        const resume = ResumeState.create();
        const request = resume.start();
        const { runtime, calls } = createHarness({ cancelPendingResume: () => resume.cancel() });
        if (quick) runtime.startNow();
        else runtime.start();
        assert.ok(calls.some(call => call[0] === 'initializeGame'));
        assert.strictEqual(resume.finish(request.generation).accepted, false);
    }
});

runTest('local game start runtimeは人数・設定・RL表示のeffect境界を所有する', () => {
    const { calls, elements, getState, runtime } = createHarness();
    runtime.changeCount(20);
    assert.strictEqual(getState().selectedCount, 10);
    assert.strictEqual(elements.playerCount.textContent, '10人');
    assert.ok(elements.playerSettings.innerHTML.includes('プレイヤー10'));
    assert.strictEqual(calls.filter(call => call[0] === 'saveSettings').length, 1);

    runtime.changePlayerType(1, 'rl');
    assert.deepStrictEqual(getState().playerSettings[1], {
        type: 'cpu', difficulty: 'rl', name: 'B', rlModelId: null, rlModelSelection: 'auto',
    });
    assert.ok(calls.some(call => call[0] === 'preload'));
    runtime.changePlayerName(0, 'Alice');
    assert.strictEqual(getState().playerSettings[0].name, 'Alice');
});

runTest('local game start runtimeは手動RLモデルを正規IDで固定する', () => {
    const portfolio = {
        eligibleModels: () => [{ id: 'canonical-model', label: '専門モデル' }],
        modelById: id => id === 'alias-model' ? { id: 'canonical-model', label: '専門モデル' } : null,
        assignModelIds: settings => settings.map(setting => setting && setting.difficulty === 'rl'
            ? { ...setting, rlModelId: setting.rlModelId || 'auto-model', rlModelSelection: setting.rlModelSelection || 'auto' }
            : setting),
        selectedLoadState: () => ({ status: 'ready', ready: 1, total: 1, errors: [] }),
        preloadSelectedModels: () => null,
    };
    const { getState, runtime } = createHarness({ difficulty: 'rl', portfolio });
    assert.strictEqual(runtime.changeRlModel(1, 'alias-model'), 'canonical-model');
    assert.strictEqual(getState().playerSettings[1].rlModelId, 'canonical-model');
    assert.strictEqual(getState().playerSettings[1].rlModelSelection, 'manual');
    assert.strictEqual(runtime.changeRlModel(1, 'unknown'), false);
});

runTest('local game start runtimeは10人の中間playerをCPUへ変更後も同じselectへfocusを戻す', () => {
    let focusOptions = null;
    const select = makeElement({
        focus(options) { focusOptions = options; },
    });
    const settings = Array.from({ length: 10 }, (_, index) => ({
        type: 'human', difficulty: 'normal', name: `P${index + 1}`,
    }));
    const { calls, getState, runtime } = createHarness({
        playerCount: 10,
        settings,
        playerTypeSelect: select,
    });

    runtime.changePlayerType(5, 'strong');

    assert.deepStrictEqual(getState().playerSettings[5], {
        type: 'cpu', difficulty: 'strong', name: 'P6',
    });
    assert.deepStrictEqual(focusOptions, { preventScroll: true });
    assert.ok(calls.some(call => call[0] === 'findPlayerTypeSelect' &&
        call[1].includes('data-player-index="5"')));
    assert.strictEqual(calls.filter(call => call[0] === 'saveSettings').length, 1);
});

runTest('local game start runtimeは非RL開始の既存effect順と画面遷移を維持する', () => {
    const { calls, elements, getState, runtime } = createHarness();
    runtime.start();
    assert.deepStrictEqual(calls.map(call => call[0]), [
        'saveSettings', 'resetStats', 'resetOnline', 'resetUiLocks',
        'initializeGame', 'focusGame', 'notifyLifecycleStart',
    ]);
    assert.strictEqual(calls[4][1], 2);
    assert.strictEqual(getState().cpuSpeed, 1500);
    assert.strictEqual(elements.titleScreen.style.display, 'none');
    assert.strictEqual(elements.gameScreen.style.display, 'block');
});

runTest('local game start runtimeはRL preload中の二重開始を防ぎ完了後に固定snapshotで開始する', async () => {
    let resolvePreload;
    const preload = new Promise(resolve => { resolvePreload = resolve; });
    const settings = [
        { type: 'human', difficulty: 'normal', name: 'A' },
        { type: 'cpu', difficulty: 'rl', name: 'B' },
    ];
    const { calls, elements, getState, runtime } = createHarness({ difficulty: 'rl', settings, preload });
    runtime.start();
    runtime.start();
    assert.strictEqual(calls.filter(call => call[0] === 'preload').length, 1);
    assert.strictEqual(elements.btnStart.disabled, true);
    resolvePreload();
    await preload;
    await Promise.resolve();
    assert.strictEqual(calls.filter(call => call[0] === 'initializeGame').length, 1);
    assert.strictEqual(getState().playerSettings[1].name, 'B');
    assert.strictEqual(elements.btnStart.disabled, false);
});

for (const [label, edit, verify] of [
    ['人数', h => h.runtime.changeCount(1), h => assert.strictEqual(h.getState().selectedCount, 3)],
    ['プレイヤー種別', h => h.runtime.changePlayerType(1, 'normal'),
        h => assert.strictEqual(h.getState().playerSettings[1].difficulty, 'normal')],
    ['RLモデル', h => h.runtime.changeRlModel(1, 'new-model'),
        h => assert.strictEqual(h.getState().playerSettings[1].rlModelId, 'new-model')],
    ['プレイヤー名', h => h.runtime.changePlayerName(0, 'After'),
        h => assert.strictEqual(h.getState().playerSettings[0].name, 'After')],
    ['プリセット相当の設定反映', h => {
        h.getState().playerSettings[0].name = 'Preset';
        h.runtime.renderPlayerSettings();
    }, h => assert.strictEqual(h.getState().playerSettings[0].name, 'Preset')],
]) {
    runTest(`local game start runtimeはRL preload中の${label}変更後に古い設定で対局を開始しない`, async () => {
        let resolvePreload;
        const preload = new Promise(resolve => { resolvePreload = resolve; });
        const harness = createHarness({
            difficulty: 'rl',
            portfolio: {
                selectedLoadState: () => ({ status: 'ready', ready: 1, total: 1, errors: [] }),
                modelById: id => ({ id }),
                preloadSelectedModels: () => preload,
            },
        });
        const { runtime, calls, elements } = harness;
        runtime.start();
        assert.strictEqual(runtime.pendingController.isPending(), true);
        assert.strictEqual(elements.btnStart.disabled, true);
        edit(harness);
        assert.strictEqual(runtime.pendingController.isPending(), false);
        resolvePreload();
        await preload;
        await Promise.resolve();
        assert.strictEqual(calls.some(call => call[0] === 'initializeGame'), false);
        assert.notStrictEqual(elements.titleScreen.style.display, 'none');
        assert.strictEqual(elements.btnStart.disabled, false);
        verify(harness);
    });
}

runTest('local game start runtimeは更新された構成に古いpreloadのCPU fallbackを適用しない', async () => {
    let rejectPreload;
    const preload = new Promise((_, reject) => { rejectPreload = reject; });
    const { runtime, calls, getState, elements } = createHarness({
        difficulty: 'rl',
        portfolio: {
            selectedLoadState: () => ({ status: 'idle', ready: 0, total: 1, errors: [] }),
            preloadSelectedModels: () => preload,
            safeFallbackSettings() {
                assert.fail('古い構成にCPU fallbackを適用してはいけない');
            },
        },
    });
    runtime.start();
    // renderPlayerSettingsを経ない設定変更でも、完了時のチェックで検出する。
    getState().playerSettings[0].name = 'New configuration';
    rejectPreload(new Error('late model failure'));
    await preload.catch(() => {});
    await Promise.resolve();
    assert.strictEqual(runtime.pendingController.isPending(), false);
    assert.strictEqual(elements.btnStart.disabled, false);
    assert.strictEqual(calls.some(call => call[0] === 'initializeGame'), false);
    assert.strictEqual(getState().playerSettings[0].name, 'New configuration');
});

runTest('local game start runtimeはRL preload失敗時にCPU（強）へ明示fallbackして開始する', async () => {
    let rejectPreload;
    const preload = new Promise((_, reject) => { rejectPreload = reject; });
    const portfolio = {
        assignModelIds(settings) {
            return settings.map(setting => setting && setting.difficulty === 'rl'
                ? { ...setting, rlModelId: 'model-a', rlModelSha256: 'digest-a' }
                : setting);
        },
        selectedLoadState: () => ({ status: 'idle', ready: 0, total: 1, errors: [] }),
        preloadSelectedModels: () => preload,
        safeFallbackSettings(settings) {
            return {
                replaced: [{ playerIndex: 1, modelId: 'model-a' }],
                settings: settings.map(setting => setting && setting.difficulty === 'rl'
                    ? { type: 'cpu', difficulty: 'strong', name: setting.name }
                    : setting),
            };
        },
    };
    const { calls, getState, runtime } = createHarness({ difficulty: 'rl', portfolio });
    runtime.start();
    rejectPreload(new Error('integrity mismatch'));
    await preload.catch(() => {});
    await Promise.resolve();
    assert.strictEqual(getState().playerSettings[1].difficulty, 'strong');
    assert.strictEqual(getState().playerSettings[1].rlModelId, undefined);
    assert.strictEqual(calls.filter(call => call[0] === 'initializeGame').length, 1);
    assert.ok(calls.some(call => call[0] === 'showNotice' && /CPU（強）/.test(call[1])));
    assert.ok(calls.some(call => call[0] === 'warn' && call[1] === 'local-rl-safe-fallback'));
});

runTest('local game start runtimeは選択した一意RLモデルだけを固定してpreloadする', () => {
    const selectedCalls = [];
    const portfolio = {
        assignModelIds(settings) {
            return settings.map(setting => setting && setting.difficulty === 'rl'
                ? { ...setting, rlModelId: 'selected-model' }
                : setting);
        },
        selectedLoadState(_count, settings) {
            selectedCalls.push(['state', settings]);
            return { status: 'ready', ready: 1, total: 1, errors: [] };
        },
        preloadSelectedModels(count, settings, options) {
            selectedCalls.push(['preload', count, settings, options]);
            return null;
        },
    };
    const { getState, runtime } = createHarness({ difficulty: 'rl', portfolio });
    runtime.preloadInBackground();

    assert.strictEqual(getState().playerSettings[1].rlModelId, 'selected-model');
    const preload = selectedCalls.find(call => call[0] === 'preload');
    assert.strictEqual(preload[1], 2);
    assert.strictEqual(preload[2][1].rlModelId, 'selected-model');
    assert.strictEqual(preload[3].retryDelayMs, 0);
});

runTest('local game start runtimeは必須依存をeffect前に検証する', () => {
    assert.throws(() => LocalGameStartRuntime.createRuntime(), /dependencies are required/);
    const { runtime } = createHarness();
    assert.ok(Object.isFrozen(runtime));
});


for (const fail of [false, true]) {
    for (const replacement of ['quick', 'cancel']) {
        runTest(`local preload ${fail ? '失敗' : '成功'}は${replacement}後の対局を上書きしない`, async () => {
            let settle;
            const preload = new Promise((resolve, reject) => {
                settle = () => fail ? reject(new Error('late model failure')) : resolve();
            });
            const { runtime, calls, getState } = createHarness({ difficulty: 'rl', preload });
            runtime.start();
            const quickSettings = [
                { type: 'human', difficulty: 'normal', name: 'quick-human' },
                { type: 'cpu', difficulty: 'normal', name: 'quick-cpu' },
            ];
            if (replacement === 'quick') runtime.startNow(2, quickSettings);
            else runtime.cancelPendingStart();
            const before = calls.length;
            settle();
            await preload.catch(() => {});
            await Promise.resolve();
            assert.strictEqual(calls.length, before);
            assert.strictEqual(calls.filter(call => call[0] === 'initializeGame').length,
                replacement === 'quick' ? 1 : 0);
            if (replacement === 'quick') assert.strictEqual(getState().playerSettings[1].name, 'quick-cpu');
        });
    }
}

runTest('ローカルの人数変更は前の人数専用のRLモデルを再選択し、使える手動指定だけ維持する', () => {
    const { RLModelPortfolio: portfolio } = require('./helpers/rl-model-portfolio').loadPortfolio();
    const { runtime, getState, elements } = createHarness({
        difficulty: 'rl',
        portfolio: { ...portfolio, preloadSelectedModels: () => Promise.resolve([]) },
    });
    const seat = () => getState().playerSettings[1];
    runtime.renderPlayerSettings();
    const twoPlayer = seat().rlModelId;
    assert.ok(portfolio.modelById(twoPlayer, 2));
    runtime.changeCount(1);
    assert.notStrictEqual(seat().rlModelId, twoPlayer);
    assert.ok(portfolio.modelById(seat().rlModelId, 3));
    const common = portfolio.modelById('seed103', 3).id;
    runtime.changeRlModel(1, common);
    runtime.changeCount(1);
    assert.strictEqual(seat().rlModelSelection, 'manual');
    assert.strictEqual(seat().rlModelId, common);
    const fourOnly = portfolio.modelById('seed145', 4).id;
    runtime.changeRlModel(1, fourOnly);
    assert.strictEqual(seat().rlModelId, fourOnly);
    runtime.changeCount(-1);
    assert.strictEqual(seat().rlModelSelection, 'auto');
    assert.ok(portfolio.modelById(seat().rlModelId, 3));
    assert.ok(elements.playerSettings.innerHTML.includes('value="auto" selected'));
    assert.ok(!elements.playerSettings.innerHTML.includes(fourOnly));
});

runTest('古い手動指定は設定画面だけで再選択し、保存対局のモデル検証を維持する', () => {
    const { RLModelPortfolio: portfolio } = require('./helpers/rl-model-portfolio').loadPortfolio();
    for (const id of ['missing-model', 'self-only-both-h256-lr2e5-5000-seed69-rewardcap']) {
        const settings = [{ type: 'human' }, {
            type: 'cpu', difficulty: 'rl', rlModelId: id, rlModelSelection: 'manual',
        }];
        const { runtime, getState } = createHarness({ portfolio, settings });
        runtime.renderPlayerSettings();
        const edited = getState().playerSettings[1];
        assert.strictEqual(edited.rlModelSelection, 'auto');
        assert.ok(portfolio.eligibleModels(2).some(model => model.id === edited.rlModelId));
        if (id === 'missing-model') {
            assert.throws(() => portfolio.assignModelIds(settings, 2), /not available/);
        } else {
            assert.strictEqual(portfolio.assignModelIds(settings, 2)[1].rlModelId, id);
        }
    }
});

runTest('プリセットとバックアップから戻した手動モデルは実カタログのIDで選択表示される', () => {
    const { RLModelPortfolio: portfolio } = require('./helpers/rl-model-portfolio').loadPortfolio();
    const AppBackup = require('../js/appBackup');
    const GameSetupPresets = require('../js/gameSetupPresets');
    const StorageSettings = require('../js/storageSettings');
    const source = {
        selectedCount: 4,
        playerSettings: [
            { type: 'human', name: 'A' },
            { type: 'cpu', difficulty: 'rl', name: 'B', modelId: 'seed145', rlModelSelection: 'manual' },
        ],
    };
    const serialized = StorageSettings.serializeSettings(source);
    const data = AppBackup.collect(key => serialized[key] == null ? null : String(serialized[key]));
    const backup = AppBackup.parseEnvelope(AppBackup.serializeEnvelope({ data }));
    const restored = StorageSettings.normalizeStoredSettings(backup.data);
    const presets = GameSetupPresets.upsert([], { ...source, name: '4人戦' });
    const [preset] = GameSetupPresets.parse(JSON.stringify(presets));
    const modelId = portfolio.modelById('seed145', 4).id;
    for (const setup of [restored, preset]) {
        const { runtime, getState, elements } = createHarness({
            playerCount: setup.selectedCount, settings: setup.playerSettings, portfolio,
        });
        runtime.renderPlayerSettings();
        assert.strictEqual(getState().playerSettings[1].rlModelId, modelId);
        assert.strictEqual(getState().playerSettings[1].rlModelSelection, 'manual');
        assert.ok(elements.playerSettings.innerHTML.includes(`value="${modelId}" selected`));
    }
});
