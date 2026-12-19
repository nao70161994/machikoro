const assert = require('assert');
const LocalPlayerSettings = require('../js/localPlayerSettings');
const { runTest } = require('./helpers/test-utils');

runTest('local player settingsは名前と設定を入力非破壊で正規化する', () => {
    const source = [{ type: 'cpu', difficulty: 'strong', name: '  Bot  ' }];
    const settings = LocalPlayerSettings.normalizeSettings(source, 2);
    assert.deepStrictEqual(settings, [
        { type: 'cpu', difficulty: 'strong', name: 'Bot' },
        { type: 'human', difficulty: 'normal', name: 'プレイヤー2' },
    ]);
    assert.deepStrictEqual(source, [{ type: 'cpu', difficulty: 'strong', name: '  Bot  ' }]);
    assert.ok(Object.isFrozen(settings));
    settings[0].name = 'changed';
    assert.strictEqual(source[0].name, '  Bot  ');
});

runTest('local player settings HTMLは既存option・label・escape契約を維持する', () => {
    const html = LocalPlayerSettings.buildSettingsHtml([
        { type: 'human', difficulty: 'normal', name: '"<&' },
        { type: 'cpu', difficulty: 'rl', name: 'CPU' },
    ], 2, [{ id: 'model<&"', label: '専門<&"' }]);
    assert.ok(html.includes('aria-label="プレイヤー1の種類"'));
    assert.ok(html.includes('aria-label="プレイヤー1の名前"'));
    assert.ok(html.includes('value="human" selected'));
    assert.ok(html.includes('value="&quot;&lt;&amp;"'));
    assert.ok(html.includes('placeholder="プレイヤー1"'));
    assert.ok(html.includes('value="rl" selected'));
    assert.ok(html.includes('AI（深層学習）として統計を記録'));
    assert.ok(html.includes('data-ui-change="localRlModel"'));
    assert.ok(html.includes('value="model&lt;&amp;&quot;"'));
    assert.ok(html.includes('専門&lt;&amp;&quot;'));
    assert.ok(html.includes('2人用の複数モデル'));
    assert.ok(!html.includes('value=""<&"'));
});

runTest('人間だけと通常CPUでは深層学習の説明を省き、選択肢は残す', () => {
    for (const type of ['human', 'cpu']) {
        const html = LocalPlayerSettings.buildSettingsHtml([
            { type: 'human', name: 'A' }, { type, difficulty: 'normal', name: 'B' },
        ], 2);
        assert.ok(!html.includes('player-setting-note'));
        assert.ok(!html.includes('data-ui-change="localRlModel"'));
        assert.ok(html.includes('value="rl"'));
        assert.strictEqual(html.includes('CPU（普通）として統計を記録'), type === 'cpu');
    }
});

runTest('local player settingsはRL model選択方式を正規化する', () => {
    assert.deepStrictEqual(LocalPlayerSettings.normalizePlayerSetting({
        type: 'cpu', difficulty: 'rl', name: 'AI', modelId: 'legacy', rlModelSelection: 'manual',
    }, 0), {
        type: 'cpu', difficulty: 'rl', name: 'AI', rlModelId: 'legacy', rlModelSelection: 'manual',
    });
});

runTest('local player settingsの人間名inputは各playerを識別するaccessible nameを持つ', () => {
    const html = LocalPlayerSettings.buildSettingsHtml([
        { type: 'human', difficulty: 'normal', name: 'Alice' },
        { type: 'human', difficulty: 'normal', name: 'Bob' },
    ], 2);

    assert.ok(html.includes('aria-label="プレイヤー1の名前"'));
    assert.ok(html.includes('aria-label="プレイヤー2の名前"'));
    assert.strictEqual((html.match(/data-ui-input="localPlayerName"/g) || []).length, 2);
});

runTest('local player settingsは2人・10人の種別select focus identityをpureに計画する', () => {
    assert.deepStrictEqual(LocalPlayerSettings.playerTypeFocusPlan(1, 2), {
        restore: true,
        playerIndex: 1,
    });
    assert.deepStrictEqual(LocalPlayerSettings.playerTypeFocusPlan(5, 10), {
        restore: true,
        playerIndex: 5,
    });
    assert.deepStrictEqual(LocalPlayerSettings.playerTypeFocusPlan(10, 10), {
        restore: false,
        playerIndex: -1,
    });
    assert.deepStrictEqual(LocalPlayerSettings.playerTypeFocusPlan('5', 10), {
        restore: false,
        playerIndex: -1,
    });
});

runTest('local player settings focus effectは同じselectへpreventScrollで復元する', () => {
    let focusOptions = null;
    let requestedIndex = -1;
    const select = {
        isConnected: true,
        disabled: false,
        hidden: false,
        getAttribute() { return null; },
        closest() { return null; },
        focus(options) { focusOptions = options; },
    };
    const restored = LocalPlayerSettings.applyPlayerTypeFocusPlan(
        LocalPlayerSettings.playerTypeFocusPlan(5, 10),
        {
            findSelect(index) { requestedIndex = index; return select; },
            getComputedStyle() { return { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' }; },
        }
    );

    assert.strictEqual(restored, true);
    assert.strictEqual(requestedIndex, 5);
    assert.deepStrictEqual(focusOptions, { preventScroll: true });
});

runTest('local player settings focus effectは切断・hidden・disabledをfail closedにする', () => {
    const plan = LocalPlayerSettings.playerTypeFocusPlan(1, 2);
    for (const select of [
        { isConnected: false },
        { disabled: true },
        { hidden: true },
    ]) {
        let focused = false;
        select.focus = () => { focused = true; };
        assert.strictEqual(LocalPlayerSettings.applyPlayerTypeFocusPlan(plan, {
            findSelect: () => select,
        }), false);
        assert.strictEqual(focused, false);
    }
    const visuallyHidden = {
        focus() { throw new Error('hidden select must not focus'); },
        getAttribute() { return null; },
        closest() { return null; },
    };
    assert.strictEqual(LocalPlayerSettings.applyPlayerTypeFocusPlan(plan, {
        findSelect: () => visuallyHidden,
        getComputedStyle: () => ({ display: 'none' }),
    }), false);
});

runTest('local player settingsはCPU表示・相手設定・速度・RL判定を固定する', () => {
    const settings = [
        { type: 'human', difficulty: 'expert' },
        { type: 'cpu', difficulty: 'rl' },
        { type: 'cpu' },
    ];
    assert.deepStrictEqual(LocalPlayerSettings.opponentDifficulties(settings), ['human', 'rl', 'normal']);
    assert.strictEqual(LocalPlayerSettings.cpuLabel('expert'), 'CPU（最強）');
    assert.strictEqual(LocalPlayerSettings.formatCpuSpeedLabel('100'), '超高速');
    assert.strictEqual(LocalPlayerSettings.formatCpuSpeedLabel('1500'), '1.5秒');
    assert.strictEqual(LocalPlayerSettings.hasRlCpu(settings, 1), false);
    assert.strictEqual(LocalPlayerSettings.hasRlCpu(settings, 2), true);
    assert.ok(LocalPlayerSettings.rlSettingNote(5).includes('脅威度上位3人'));
});

runTest('local player settings snapshotは既存defaultを補い入力を共有しない', () => {
    const source = [{ type: 'cpu', difficulty: 'weak', name: 'A' }, null];
    const snapshot = LocalPlayerSettings.snapshot(source, 2);
    assert.deepStrictEqual(snapshot, [
        { type: 'cpu', difficulty: 'weak', name: 'A' },
        { type: 'human', difficulty: 'normal', name: 'プレイヤー2' },
    ]);
    snapshot[0].name = 'changed';
    assert.strictEqual(source[0].name, 'A');
});


runTest('local player settingsはRL状態と開始pendingから表示だけを純粋計算する', () => {
    assert.strictEqual(LocalPlayerSettings.rlModelStatusMessage({ status: 'unused' }), '');
    assert.strictEqual(LocalPlayerSettings.rlModelStatusMessage({ status: 'ready' }), '深層学習AIモデルの準備が完了しました。');
    assert.strictEqual(LocalPlayerSettings.rlModelStatusMessage({ status: 'loading' }), '深層学習AIモデルを読み込んでいます。');
    assert.strictEqual(LocalPlayerSettings.rlModelStatusMessage({ status: 'failed' }), '深層学習AIモデルを読み込めませんでした。再試行してください。');
    assert.deepStrictEqual(LocalPlayerSettings.startButtonView({ status: 'loading' }, false), { disabled: true, textContent: 'モデル読み込み中' });
    assert.deepStrictEqual(LocalPlayerSettings.startButtonView({ status: 'failed' }, false), { disabled: false, textContent: 'モデルを再試行' });
    assert.deepStrictEqual(LocalPlayerSettings.startButtonView({ status: 'ready' }, false), { disabled: false, textContent: 'ゲーム開始' });
    assert.deepStrictEqual(LocalPlayerSettings.startButtonView({ status: 'failed' }, true), { disabled: true, textContent: 'モデル読み込み中' });
});

runTest('local RL model dropdown displays actual strategy seed labels and preserves a manual choice', () => {
    const models = [
        {id: 'natural-selfplay-2p-seed73-20261101', label: 'RL（自然学習・農業ワイナリー）', aliases: ['seed73']},
        {id: 'natural-selfplay-2p-seed76-20261101', label: 'RL（自然学習・花と漁業）', aliases: ['seed76']},
    ];
    const html = LocalPlayerSettings.buildSettingsHtml([
        {type: 'cpu', difficulty: 'rl', rlModelId: models[1].id, rlModelSelection: 'manual'},
    ], 2, models);
    assert.ok(html.includes('data-ui-change="localRlModel"'));
    assert.ok(html.includes('seed73｜RL（自然学習・農業ワイナリー）'));
    assert.ok(html.includes('seed76｜RL（自然学習・花と漁業）'));
    assert.ok(html.includes('value="' + models[1].id + '" selected'));
    assert.ok(html.includes('モデル欄で戦略を固定できます'));
});
