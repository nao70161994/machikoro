'use strict';
const assert = require('assert');
const LocalGameRestartRuntime = require('../js/localGameRestartRuntime');
const UiPlayerCount = require('../js/uiPlayerCount');
const LocalSaveRepository = require('../js/localSaveRepository');
const ClientStorage = require('../js/clientStorage');
const { makeElement, runTest } = require('./helpers/test-utils');

function createHarness(options = {}) {
    const calls = [];
    const elements = {
        gameScreen: makeElement(),
        titleScreen: makeElement(),
        playerCount: makeElement(),
    };
    let confirmCallback = null;
    const runtime = LocalGameRestartRuntime.createRuntime({
        cancelAutoSkip: () => calls.push(['cancelAutoSkip']),
        cancelCpuSchedule: reason => calls.push(['cancelCpu', reason]),
        cancelDelayedHumanAction: () => calls.push(['cancelDelayed']),
        checkpoint: event => calls.push(['checkpoint', event]),
        document: { getElementById: id => elements[id] },
        drawSkyline: () => calls.push(['drawSkyline']),
        focusTitle: () => calls.push(['focusTitle']),
        gameRuntime: {
            setGame: value => calls.push(['game', value]),
            setPreviousCoins: value => calls.push(['coins', value]),
            setUndoState: value => calls.push(['undo', value]),
            setCpuPlayers: value => calls.push(['cpuPlayers', value]),
        },
        getClearOnlineSessionStorage: () => options.clearOnline || null,
        playerCount: UiPlayerCount,
        refreshPwaUpdateState: () => calls.push(['refreshPwa']),
        removeStorage: key => {
            calls.push(['remove', key]);
            return options.storage ? options.storage.remove(key) : true;
        },
        renderPlayerSettings: () => calls.push(['renderSettings']),
        resetFullLog: () => calls.push(['resetLog']),
        resetLifecycle: reason => calls.push(['resetLifecycle', reason]),
        resetOnline: (isOnline, options) => calls.push(['resetOnline', isOnline, options]),
        resetUiLocks: reason => calls.push(['resetUi', reason]),
        setWinSoundPlayed: value => calls.push(['winSound', value]),
        setupRuntime: { replace: value => calls.push(['setup', value]) },
        showConfirm: (message, callback) => { calls.push(['confirm', message]); confirmCallback = callback; },
        showLocalSaveRemovalWarning: () => calls.push(['saveRemovalWarning', elements.titleScreen.style.display]),
        stopConfetti: () => calls.push(['stopConfetti']),
        updateResumeButton: () => calls.push(['updateResume']),
    });
    return { calls, elements, runtime, confirm: () => confirmCallback() };
}

runTest('local game restart runtimeは確認後の全effect順と既存理由を維持する', () => {
    const { calls, elements, runtime, confirm } = createHarness();
    runtime.restart();
    assert.deepStrictEqual(calls, [['confirm', LocalGameRestartRuntime.CONFIRM_MESSAGE]]);
    assert.match(calls[0][1], /タイトルへ戻りますか/);
    assert.match(calls[0][1], /保存データと履歴がすべて消えます/);
    assert.match(calls[0][1], /中断する場合は「保存して中断」/);
    confirm();
    assert.deepStrictEqual(calls.map(call => call[0]), [
        'confirm', 'checkpoint', 'remove', 'remove', 'remove',
        'cancelCpu', 'cancelDelayed', 'cancelAutoSkip', 'stopConfetti', 'resetOnline',
        'resetUi', 'resetLifecycle', 'game', 'coins', 'winSound', 'undo', 'resetLog',
        'setup', 'cpuPlayers', 'renderSettings', 'updateResume', 'drawSkyline',
        'refreshPwa', 'focusTitle', 'checkpoint',
    ]);
    assert.deepStrictEqual(calls.slice(2, 5).map(call => call[1]), [
        'savedGame', 'savedGameV1', 'savedGameHistoryV1',
    ]);
    assert.deepStrictEqual(calls[5], ['cancelCpu', 'restart-game-cancel-cpu']);
    assert.deepStrictEqual(calls[10], ['resetUi', 'restart-game-reset-ui-locks']);
    assert.deepStrictEqual(calls[11], ['resetLifecycle', 'restart-game-lifecycle-reset']);
    assert.strictEqual(elements.gameScreen.style.display, 'none');
    assert.strictEqual(elements.titleScreen.style.display, 'block');
    assert.strictEqual(elements.playerCount.textContent, '2人');
});

runTest('local game restart runtimeは確認後に保存全世代を削除して再開を復活させない', () => {
    const values = new Map();
    const storage = {
        get: (key, fallback = null) => values.has(key) ? values.get(key) : fallback,
        set: (key, value) => { values.set(key, value); return true; },
        remove: key => values.delete(key),
    };
    const repository = LocalSaveRepository.create({ storage, versionedEnabled: true });
    for (const turn of [1, 2, 3]) repository.save({ turn });
    const { calls, runtime, confirm } = createHarness({ storage });
    runtime.restart();
    assert.strictEqual(repository.exists(), true);
    assert.strictEqual(repository.read(() => true, 2).state.turn, 1);
    confirm();
    assert.strictEqual(repository.exists(), false);
    assert.ok(calls.every(call => call[0] !== 'saveRemovalWarning'));
    assert.strictEqual(repository.read(() => true).ok, false);
    assert.deepStrictEqual(repository.readHistory(), []);
    for (const key of Object.values(LocalSaveRepository.keys)) assert.strictEqual(storage.get(key), null);
});

runTest('partial local save removal reports once on the title screen without retry or recovery', () => {
    const { legacy, versioned, history } = LocalSaveRepository.keys;
    const keys = [legacy, versioned, history];
    for (const failedKey of keys) {
        const data = new Map();
        const storage = ClientStorage.createFacade({
            getStorage: () => ({
                getItem: key => data.get(key) ?? null,
                setItem: (key, value) => data.set(key, value),
                removeItem: key => {
                    if (key === failedKey) throw new Error('Storage removal blocked');
                    data.delete(key);
                },
            }),
        });
        const repository = LocalSaveRepository.create({ storage, versionedEnabled: true });
        for (const turn of [1, 2, 3]) repository.save({ turn });
        const { calls, elements, runtime, confirm } = createHarness({ storage });
        runtime.restart();
        assert.deepStrictEqual(calls.map(call => call[0]), ['confirm']);
        assert.deepStrictEqual(confirm(), { ok: true, localSaveDeletionConfirmed: false });
        assert.deepStrictEqual(calls.filter(call => call[0] === 'remove').map(call => call[1]), keys);
        assert.deepStrictEqual(calls.filter(call => call[0] === 'saveRemovalWarning'), [['saveRemovalWarning', 'block']]);
        assert.ok(calls.every(call => call[0] !== 'refreshPwa'));
        assert.deepStrictEqual(calls.find(call => call[0] === 'resetOnline'), ['resetOnline', false, { refreshPwa: false }]);
        assert.strictEqual(elements.gameScreen.style.display, 'none');
        assert.deepStrictEqual([...data.keys()], [failedKey]);
        assert.strictEqual(repository.read(() => true).state?.turn, failedKey === legacy ? 3 : undefined);
        assert.strictEqual(repository.read(() => true, 1).state?.turn, failedKey === history ? 2 : undefined);
        assert.strictEqual(repository.exists(), failedKey !== versioned);
    }
});

runTest('local game restart runtimeはonline storage facadeをfallbackより優先する', () => {
    const facadeCalls = [];
    const { calls, runtime } = createHarness({ clearOnline: () => facadeCalls.push('clear') });
    assert.strictEqual(runtime.clearOnlineStorage(), 'facade');
    assert.deepStrictEqual(facadeCalls, ['clear']);
    assert.strictEqual(calls.some(call => call[0] === 'remove'), false);
});

runTest('local game restart runtimeは必須依存欠落をeffect前に拒否する', () => {
    assert.throws(() => LocalGameRestartRuntime.createRuntime(), /dependency is required/);
});

runTest('オンライン退出は復帰情報削除と相手への影響を確認するまで副作用を起こさない', () => {
    const { runtime, calls, confirm } = createHarness();
    runtime.restart(true);
    assert.strictEqual(calls.length, 1);
    assert.ok(calls[0][1].includes('対戦から退出'));
    assert.ok(calls[0][1].includes('戻れなくなります'));
    assert.ok(calls[0][1].includes('相手'));
    assert.ok(calls[0][1].includes('一時中断'));
    confirm();
    assert.deepStrictEqual(calls.filter(call => call[0] === 'remove').map(call => call[1]),
        LocalGameRestartRuntime.ONLINE_STORAGE_KEYS);
    assert.deepStrictEqual(calls.find(call => call[0] === 'resetOnline'), ['resetOnline', true, { refreshPwa: true }]);
});
