'use strict';

const { assertOrder } = require('./helpers/assert-order');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { makeElement, runTest } = require('./helpers/test-utils');
const { loadMainRuntime } = require('./helpers/main-runtime');

runTest('index.html は低頻度機能を設定tabへまとめCPU大会を取消可能にする', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.ok(html.includes('data-tab="tournament"'));
    assert.ok(html.includes('aria-controls="tabContentTournament" tabindex="-1">設定</button>'));
    assert.ok(html.includes('id="tabContentTournament"'));
    const otherStart = html.indexOf('id="tabContentTournament"');
    const otherEnd = html.indexOf('<section class="title-about"');
    assert.ok(otherStart >= 0 && otherEnd > otherStart);
    const otherHtml = html.slice(otherStart, otherEnd);
    assert.ok(otherHtml.includes('<summary>CPU大会</summary>'));
    assert.ok(otherHtml.includes('<summary>動作診断</summary>'));
    assert.ok(otherHtml.includes('<summary>バックアップセンター</summary>'));
    assert.ok(html.includes('data-ui-action="startCpuTournament"'));
    assert.ok(html.includes('data-ui-action="cancelCpuTournament"'));
    assert.ok(html.includes('id="cpuTournamentStatus"'));
    assert.ok(html.includes('id="cpuTournamentHistory"'));
    assert.ok(html.includes('id="cpuTournamentReplay"'));
    assert.ok(html.includes('data-ui-action="exportCpuTournamentJson"') === false);
});

runTest('index.html は秘密情報を含めない動作診断の表示・コピー導線を持つ', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.ok(html.includes('<summary>動作診断</summary>'));
    assert.ok(html.includes('id="appDiagnosticsOutput"'));
    assert.ok(html.includes('data-ui-action="refreshAppDiagnostics"'));
    assert.ok(html.includes('data-ui-action="copyAppDiagnostics"'));
    assert.ok(html.includes('data-ui-action="exportMatchData"'));
    assert.ok(html.includes('class="game-diagnostics-copy"'));
    assert.ok(html.includes('問題報告用の対局診断をコピー'));
    assert.ok(html.includes('ルームID、再接続情報、プレイヤー名は含みません'));
    assertOrder(html, 'js/appDiagnostics.js', 'js/main.js');
});

runTest('main 動作診断は実runtime状態を表示し同じ安全な文面をコピーする', async () => {
    const rt = loadMainRuntime({ standalone: true });
    let copied = '';
    rt.navigator.clipboard = { writeText(text) { copied = text; return Promise.resolve(); } };
    const snapshot = await rt.refreshAppDiagnostics();
    assert.strictEqual(rt.fetchCalls.at(-1).url, '/api/version');
    assert.strictEqual(snapshot.appVersion, 'test-version');
    assert.strictEqual(snapshot.serverVersion, 'test');
    assert.strictEqual(snapshot.serviceWorker, '非対応');
    assert.strictEqual(snapshot.context, 'タイトル画面');
    assert.strictEqual(snapshot.displayMode, 'インストール版');
    assert.strictEqual(snapshot.gameState, 'ゲームなし');
    assert.strictEqual(snapshot.recentEvents, 'なし');
    assert.ok(rt.elements.appDiagnosticsOutput.innerHTML.includes('クライアント版'));
    assert.strictEqual(await rt.copyAppDiagnostics(), true);
    assert.ok(copied.includes('クライアント版: test-version'));
    assert.ok(!copied.includes('roomId'));
    assert.ok(!copied.includes('reconnectToken'));
    assert.strictEqual(rt.alerts.at(-1), '診断情報をコピーしました');

    rt.__test.setGame({
        players: [{ name: '秘密の名前' }, { name: 'CPU' }],
        turnCount: 4,
        phase: 'pending',
        pendingIT: false,
        pendingTV: 1,
        pendingBusiness: 0,
        pendingCleaning: 0,
        pendingMover: 0,
        pendingRenovation: 0,
        log: [
            { type: 'gain', message: '秘密の名前が3コイン獲得' },
            { type: 'build', message: '秘密の名前が麦畑を建設' },
        ],
    });
    rt.window.__machikoroClientCheckpoints = [{
        event: 'action-local-applied',
        details: { action: 'buildCard', result: true, playerName: '秘密の名前' },
    }];
    const active = await rt.refreshAppDiagnostics();
    assert.strictEqual(active.gameState, '効果解決中・4ターン経過・2人');
    assert.strictEqual(active.lastSuccessfulOperation, 'ローカル操作: buildCard');
    assert.strictEqual(active.pendingActions, 'resolveTV');
    assert.strictEqual(active.recentEvents, 'log:gain → log:build');
    const activeText = rt.AppDiagnostics.formatText(active);
    assert.ok(!activeText.includes('秘密の名前'));
    assert.ok(!activeText.includes('麦畑'));
});

runTest('index.html は引き渡し・backup・preset・hapticsの安全な導線を持つ', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.ok(html.includes('id="hotseatHandoffOverlay"'));
    assert.ok(html.includes('data-ui-action="acceptHotseatHandoff"'));
    assert.ok(html.includes('id="accessibilityHaptics"'));
    assert.ok(html.includes('id="hapticTurnEnabled"'));
    assert.ok(html.includes('id="hapticDiceEnabled"'));
    assert.ok(html.includes('id="hapticBuildEnabled"'));
    assert.ok(html.includes('id="hapticWinEnabled"'));
    assert.ok(html.includes('id="soundDiceEnabled"'));
    assert.ok(html.includes('id="soundCoinEnabled"'));
    assert.ok(html.includes('id="soundBuildEnabled"'));
    assert.ok(html.includes('id="soundWinEnabled"'));
    assert.ok(html.includes('data-ui-action="checkOnlineReadiness"'));
    assert.ok(html.includes('id="onlineReadinessStatus"'));
    assert.ok(html.includes('ゲーム用語集'));
    assert.ok(html.includes('data-ui-action="saveSetupPreset"'));
    assert.ok(html.includes('data-ui-action="exportAppBackup"'));
    assert.ok(html.includes('data-ui-change="importAppBackup"'));
    assert.ok(html.includes('オンラインのルームIDや再接続情報は含みません'));
});

runTest('main setup presetは現在設定を保存・適用・削除できる', () => {
    const rt = loadMainRuntime();
    rt.elements.setupPresetName.value = '家族戦';
    rt.GameSetupState.runtime.replace({
        selectedCount: 3,
        playerSettings: [
            { type: 'human', difficulty: 'normal', name: 'Alice' },
            { type: 'cpu', difficulty: 'strong', name: 'CPU' },
            { type: 'human', difficulty: 'normal', name: 'Bob' },
        ],
        cpuSpeed: 900,
    });
    rt.replaceEnabledCardSelection(['麦畑', 'パン屋']);
    rt.replaceEnabledLandmarkSelection(['駅']);
    rt.elements.cpuSpeed.value = '900';
    assert.strictEqual(rt.saveSetupPreset(), true);
    const records = JSON.parse(rt.localStorage.getItem('machikoroSetupPresetsV1'));
    assert.strictEqual(records.length, 1);
    assert.strictEqual(records[0].name, '家族戦');
    rt.GameSetupState.runtime.setSelectedCount(2);
    assert.strictEqual(rt.applySetupPreset(records[0].id), true);
    assert.strictEqual(rt.GameSetupState.runtime.snapshot().selectedCount, 3);
    assert.deepStrictEqual([...rt.getEnabledCardSelection()], ['麦畑', 'パン屋']);
    rt.deleteSetupPreset(records[0].id);
    assert.deepStrictEqual(JSON.parse(rt.localStorage.getItem('machikoroSetupPresetsV1')), []);
});

runTest('main backup exportは復元不能な容量・JSON・保存状態を成功出力しない', () => {
    const rt = loadMainRuntime();
    rt.elements.appBackupStatus = makeElement();
    rt.localStorage.setItem('gameStats', JSON.stringify({ padding: 'x'.repeat(1100000) }));
    rt.localStorage.setItem('cpuTournamentHistoryV1', '[]'.padEnd(1100000));
    assert.strictEqual(rt.exportAppBackup(), false);
    assert.ok(rt.elements.appBackupStatus.textContent.includes('書き出せません'));
    rt.localStorage.removeItem('cpuTournamentHistoryV1');
    rt.localStorage.setItem('gameStats', '{');
    assert.strictEqual(rt.exportAppBackup(), false);
    rt.localStorage.setItem('gameStats', '{}');
    rt.localStorage.setItem('savedGame', '{"legacy":true}');
    assert.strictEqual(rt.exportAppBackup(), false);
});

runTest('main backup importは許可keyだけを確認後に復元しreloadする', async () => {
    const rt = loadMainRuntime();
    const envelope = rt.AppBackup.parseEnvelope(JSON.stringify({
        schemaVersion: 1,
        app: 'machikoro',
        createdAt: '2026-08-14T00:00:00.000Z',
        data: { selectedCount: '4', gameStats: '{}', musicEnabled: 'true' },
    }));
    rt.localStorage.setItem('savedGame', '{"legacy":true}');
    const imported = await rt.importAppBackup({ text: () => Promise.resolve(JSON.stringify(envelope)) });
    assert.strictEqual(imported, true);
    assert.strictEqual(rt.localStorage.getItem('selectedCount'), '4');
    assert.strictEqual(rt.localStorage.getItem('gameStats'), '{}');
    assert.strictEqual(rt.localStorage.getItem('musicEnabled'), 'true');
    assert.strictEqual(rt.localStorage.getItem('savedGame'), null);
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    rt.__test.flushTimeouts();
    assert.strictEqual(rt.reloadCount, 1);
});

function backupFile(data) {
    return { text: async () => JSON.stringify({ app: 'machikoro', schemaVersion: 1, data }) };
}

runTest('main backupは巨大ファイルを読まず、UTF-8のバイト数と復号後の文字数を別に制限する', async () => {
    const rt = loadMainRuntime();
    rt.elements.appBackupStatus = makeElement();
    rt.elements.appBackupFile = makeElement({ value: 'backup.json' });
    const limit = rt.AppBackup.MAX_TOTAL_CHARS;
    let reads = 0;
    rt.localStorage.setItem('gameStats', '{}');
    assert.strictEqual(await rt.importAppBackup({
        size: 3 * limit + 4,
        async text() { reads++; return ''; },
    }), false);
    assert.strictEqual(reads, 0);
    assert.strictEqual(rt.elements.appBackupFile.value, '');
    assert.match(rt.elements.appBackupStatus.textContent, /大きすぎ/);
    const long = (await backupFile({ gameStats: '{"n":1}' }).text()).padEnd(limit + 1);
    assert.strictEqual(await rt.importAppBackup({ size: long.length, text: async () => long }), false);
    assert.strictEqual(rt.localStorage.getItem('gameStats'), '{}');
    const stats = JSON.stringify({ name: '街'.repeat(Math.ceil(limit / 3)) });
    const text = await backupFile({ gameStats: stats }).text();
    const size = Buffer.byteLength(text, 'utf8') + 3;
    assert.ok(size > limit && text.length < limit);
    assert.strictEqual(await rt.importAppBackup({ size, text: async () => text }), true);
    assert.strictEqual(rt.localStorage.getItem('gameStats'), stats);
});

runTest('main backupは容量不足時に途中まで書いた内容を先に戻し元のセーブを保持する', async () => {
    const rt = loadMainRuntime();
    rt.elements.appBackupStatus = makeElement();
    rt.elements.appBackupFile = makeElement({ value: 'backup.json' });
    const original = '{"legacy":true}';
    rt.localStorage.setItem('savedGame', original);
    const set = rt.localStorage.setItem;
    const written = [];
    rt.localStorage.setItem = (key, value) => {
        const next = new Map(rt.__test.localStorageData);
        next.set(key, value);
        const usage = [...next.values()].reduce((total, item) => total + item.length, 0);
        if (usage > original.length) throw new Error('quota exceeded');
        set(key, value);
        written.push(key);
    };
    await rt.importAppBackup(backupFile({ gameStats: '{"n":1234}', machikoroSetupPresetsV1: '[{"id":"old","name":"設定"}]' }));
    assert.deepStrictEqual(written, ['gameStats', 'savedGame']);
    assert.deepStrictEqual(Object.fromEntries(rt.__test.localStorageData), { savedGame: original });
    assert.ok(rt.elements.appBackupStatus.textContent.includes('元のデータは変更されていません'));
    assert.strictEqual(rt.elements.appBackupFile.value, '');
    rt.__test.flushTimeouts();
    assert.strictEqual(rt.reloadCount ?? 0, 0);
});

runTest('main backupは元データの復旧にも失敗した場合に成功や保持を断言せず再読込しない', async () => {
    const rt = loadMainRuntime();
    rt.elements.appBackupStatus = makeElement();
    rt.localStorage.setItem('savedGame', '{"legacy":true}');
    rt.localStorage.setItem('onlineSession', 'keep');
    rt.localStorage.setItem = () => { throw new Error('blocked'); };
    await rt.importAppBackup(backupFile({ gameStats: '{}' }));
    assert.ok(rt.elements.appBackupStatus.textContent.includes('すべて戻せたか確認できません'));
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), 'keep');
    rt.__test.flushTimeouts();
    assert.strictEqual(rt.reloadCount ?? 0, 0);
});

runTest('main backupは一部キーを読み取れない場合に書き出しも置換も行わない', async () => {
    const rt = loadMainRuntime();
    rt.elements.appBackupStatus = makeElement();
    rt.localStorage.setItem('savedGame', '{"legacy":true}');
    const get = rt.localStorage.getItem;
    rt.localStorage.getItem = key => {
        if (key === 'musicEnabled') throw new Error('blocked');
        return get(key);
    };
    assert.strictEqual(rt.exportAppBackup(), false);
    assert.ok(rt.elements.appBackupStatus.textContent.includes('読み込めない'));
    await rt.importAppBackup(backupFile({ gameStats: '{}' }));
    assert.deepStrictEqual(Object.fromEntries(rt.__test.localStorageData), { savedGame: '{"legacy":true}' });
    rt.__test.flushTimeouts();
    assert.strictEqual(rt.reloadCount ?? 0, 0);
});

runTest('構造が壊れた設定は確認画面の前に拒否し既存保存を変更しない', async () => {
    const rt = loadMainRuntime();
    rt.elements.appBackupStatus = makeElement();
    const original = '{"legacy":true}';
    rt.localStorage.setItem('savedGame', original);
    let confirmations = 0;
    rt.showConfirm = () => { confirmations++; };
    for (const data of [
        { playerSettings: '[null]' },
        { cpuTournamentHistoryV1: '[{}]' },
        { machikoroSetupPresetsV1: '[{"id":"old","name":"設定"},{}]' },
    ]) {
        assert.strictEqual(await rt.importAppBackup(backupFile(data)), false);
    }
    assert.strictEqual(confirmations, 0);
    assert.strictEqual(rt.localStorage.getItem('savedGame'), original);
    rt.__test.flushTimeouts();
    assert.strictEqual(rt.reloadCount ?? 0, 0);
});
