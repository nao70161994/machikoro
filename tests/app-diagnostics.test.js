'use strict';

const assert = require('assert');
const AppDiagnostics = require('../js/appDiagnostics');
const { runTest } = require('./helpers/test-utils');

runTest('動作診断は版・通信・保存状態を秘密値なしで投影する', () => {
    const snapshot = AppDiagnostics.buildSnapshot({
        appVersion: 'client-123',
        serverVersion: 'server-456',
        serviceWorkerSupported: true,
        serviceWorkerControlled: true,
        serviceWorkerWaiting: true,
        networkOnline: true,
        socketConnected: false,
        context: 'reconnecting',
        standalone: true,
        localSaveExists: true,
        localHistoryCount: 2,
        onlineResumeExists: true,
        generatedAt: '2026-08-14T00:00:00.000Z',
        roomId: 'SECRET',
        reconnectToken: 'TOKEN',
    });
    assert.deepStrictEqual(snapshot, {
        appVersion: 'client-123',
        serverVersion: 'server-456',
        serviceWorker: '更新待機中',
        network: 'オンライン',
        socket: '未接続',
        context: 'オンライン再接続中',
        displayMode: 'インストール版',
        localSave: 'あり（過去2件）',
        onlineResume: 'あり',
        gameState: 'ゲームなし',
        lastSuccessfulOperation: '記録なし',
        pendingActions: 'なし',
        recentEvents: 'なし',
        actionDelivery: '再接続中',
        gameGeneration: '0',
        rlModels: '未使用',
        rlMemory: '未使用',
        generatedAt: '2026-08-14T00:00:00.000Z',
    });
    const text = AppDiagnostics.formatText(snapshot);
    assert.ok(text.includes('クライアント版: client-123'));
    assert.ok(!text.includes('SECRET'));
    assert.ok(!text.includes('TOKEN'));
});

runTest('動作診断はRL戦略・hash検証・容量予算を秘密値なしで表示する', () => {
    const snapshot = AppDiagnostics.buildSnapshot({
        rlModels: [{
            modelId: 'seed-test',
            label: '攻撃型 <test>',
            status: 'ready',
            expectedSha256: 'a'.repeat(64),
            verified: true,
        }],
        rlMemory: {
            artifactBytes: 12 * 1024 * 1024,
            limitBytes: 32 * 1024 * 1024,
            withinBudget: true,
        },
    });
    assert.strictEqual(snapshot.rlModels,
        `攻撃型 <test>（seed-test）・読込済み・SHA検証済み:${'a'.repeat(12)}`);
    assert.strictEqual(snapshot.rlMemory, '12.0 MiB / 32.0 MiB・予算内');
    const html = AppDiagnostics.buildHtml(snapshot);
    assert.ok(html.includes('攻撃型 &lt;test&gt;'));
    assert.ok(AppDiagnostics.formatText(snapshot).includes('モデル容量予算: 12.0 MiB'));
});

runTest('動作診断は匿名化したゲーム進行・pending・直近操作を上限付きで表示する', () => {
    const lastSuccessfulOperation = AppDiagnostics.successfulOperationLabel({
        onlineActions: ['rollDice', '<secret>', 'buildCard'],
        checkpoints: [{ event: 'action-local-applied', details: { action: 'nextTurn', result: true } }],
    });
    const snapshot = AppDiagnostics.buildSnapshot({
        context: 'online',
        gameActive: true,
        playerCount: 4,
        turnCount: 12,
        phase: 'pending',
        pendingActions: ['resolveTV', '<secret>', 'resolveBusiness'],
        recentEvents: ['rollDice', 'buildCard', 'invalid action', 'nextTurn', 'resolveIT', 'buildLandmark'],
        actionInFlight: true,
        gameGeneration: 3,
        lastSuccessfulOperation,
    });
    assert.strictEqual(snapshot.gameState, '効果解決中・12ターン経過・4人');
    assert.strictEqual(snapshot.lastSuccessfulOperation, 'オンライン操作: buildCard');
    assert.strictEqual(snapshot.pendingActions, 'resolveTV → resolveBusiness');
    assert.strictEqual(snapshot.recentEvents, 'rollDice → buildCard → nextTurn → resolveIT → buildLandmark');
    assert.strictEqual(snapshot.actionDelivery, '応答待ち');
    assert.strictEqual(snapshot.gameGeneration, '3');
    assert.ok(!AppDiagnostics.formatText(snapshot).includes('secret'));
});

runTest('動作診断は成功したlocal/CPU操作だけを秘密値なしで選ぶ', () => {
    assert.strictEqual(AppDiagnostics.successfulOperationLabel({ checkpoints: [
        { event: 'action-local-applied', details: { action: 'buildCard', result: true, playerName: '秘密' } },
    ] }), 'ローカル操作: buildCard');
    assert.strictEqual(AppDiagnostics.successfulOperationLabel({ checkpoints: [
        { event: 'action-local-applied', details: { action: 'buildCard', result: false } },
        { event: 'scheduleCPU-step-result', details: { step: 'build', stepResult: true } },
    ] }), 'CPU処理: build');
    assert.strictEqual(AppDiagnostics.successfulOperationLabel({ checkpoints: [
        { event: 'action-local-applied', details: { action: '<secret>', result: true } },
    ] }), '記録なし');
});

runTest('動作診断HTMLは外部文字列をescapeし非対応状態を明示する', () => {
    const snapshot = AppDiagnostics.buildSnapshot({
        appVersion: '<client>',
        serverVersion: 'server & test',
        serviceWorkerSupported: false,
        networkOnline: false,
        context: 'title',
        generatedAt: '',
    });
    const html = AppDiagnostics.buildHtml(snapshot);
    assert.ok(html.includes('&lt;client&gt;'));
    assert.ok(html.includes('server &amp; test'));
    assert.ok(html.includes('<dd>非対応</dd>'));
    assert.ok(html.includes('<dd>オフライン</dd>'));
    assert.ok(html.includes('<dd>未使用</dd>'));
    assert.ok(!html.includes('<client>'));
});

runTest('対局exportは名前と接続資格を除きsnapshotとactionを回帰可能に保つ', () => {
    const envelope = AppDiagnostics.buildMatchExport({
        snapshot: {
            players: [{ name: 'Alice', coins: 12, cards: ['麦畑'] }],
            phase: 'build',
            log: [{ type: 'system', message: 'Aliceのターン' }],
            roomId: 'SECRET',
            reconnectToken: 'TOKEN',
        },
        actions: [{
            action: 'buildCard', playerIndex: 0, seq: 3,
            data: { cardName: '麦畑', reconnectToken: 'TOKEN' },
        }],
        mode: 'online',
        generatedAt: '2026-08-25T00:00:00.000Z',
    });
    assert.strictEqual(envelope.snapshot.players[0].name, 'プレイヤー1');
    assert.deepStrictEqual(envelope.snapshot.log, []);
    assert.strictEqual(envelope.snapshot.roomId, undefined);
    assert.strictEqual(envelope.actions[0].data.cardName, '麦畑');
    assert.strictEqual(envelope.actions[0].data.reconnectToken, undefined);
    const text = JSON.stringify(envelope);
    assert.ok(!text.includes('Alice'));
    assert.ok(!text.includes('SECRET'));
    assert.ok(!text.includes('TOKEN'));
    assert.ok(AppDiagnostics.parseMatchExport(text));
});

runTest('診断は再接続とオンライン操作を優先し、ローカルログの未定義種別を除く', () => {
    const game = { log: [{ type: 'gain' }, { type: 'secret' }] };
    assert.strictEqual(AppDiagnostics.contextFor({ game }, {
        isReconnectingOnline: true, isOnlineGame: true, myRoomId: 'test',
    }), 'reconnecting');
    assert.strictEqual(AppDiagnostics.contextFor({ game }, { myRoomId: 'test' }), 'lobby');
    assert.strictEqual(AppDiagnostics.contextFor({ game }, {}), 'local');
    const logTypes = { GAIN: 'gain' };
    assert.deepStrictEqual(AppDiagnostics.recentEvents(game, [], logTypes), ['log:gain']);
    assert.deepStrictEqual(AppDiagnostics.recentEvents(game, ['rollDice'], logTypes), ['rollDice']);
});

runTest('診断のpending一覧はITを優先し、巨大な件数も5件以内に抑える', () => {
    const { actions, phases } = require('../js/actionContract');
    const game = { phase: phases.PENDING, pendingTV: 1, pendingBusiness: Number.MAX_SAFE_INTEGER };
    assert.deepStrictEqual(AppDiagnostics.pendingActionsFor(game, phases.PENDING, actions), [
        actions.RESOLVE_TV, ...Array(4).fill(actions.RESOLVE_BUSINESS),
    ]);
    game.pendingIT = true;
    assert.deepStrictEqual(AppDiagnostics.pendingActionsFor(game, phases.PENDING, actions), [actions.RESOLVE_IT]);
    game.phase = phases.BUILD;
    assert.deepStrictEqual(AppDiagnostics.pendingActionsFor(game, phases.PENDING, actions), []);
});

runTest('診断のRLモデルは対局中のモデルを重複排除し、未起動時だけ設定を使う', () => {
    const portfolio = {
        modelById: id => ({ id }),
        modelDiagnostics: model => model.id,
        selectedMemoryBudget: count => ({ count }),
    };
    const active = AppDiagnostics.rlModelState({
        game: { players: [{}, {}] }, cpuPlayers: [{ modelId: 'A' }, { modelId: 'A' }],
    }, portfolio, () => assert.fail('live model should take precedence'));
    assert.deepStrictEqual(active, { rlModels: ['A'], rlMemory: { count: 2 } });
    const setup = AppDiagnostics.rlModelState({}, portfolio, () => ({
        selectedCount: 2, playerSettings: [null, { type: 'cpu', difficulty: 'rl', rlModelId: 'B' }],
    }));
    assert.deepStrictEqual(setup, { rlModels: ['B'], rlMemory: { count: 2 } });
});

runTest('診断は実際の解決順に保留を列挙し、連続する同じ効果を5件まで展開する', () => {
    const { GameManager, GAME_ACTIONS, GAME_PHASES } = require('./helpers/runtime-loaders').loadGameRuntime();
    const game = new GameManager(2);
    game.phase = GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    game.pendingTV = 6;
    game.pendingActionQueue = [{ field: 'pendingBusiness' }, ...Array(6).fill({ field: 'pendingTV' })];
    assert.deepStrictEqual(AppDiagnostics.pendingActionsFor(game, GAME_PHASES.PENDING, GAME_ACTIONS), [
        GAME_ACTIONS.RESOLVE_BUSINESS, ...Array(4).fill(GAME_ACTIONS.RESOLVE_TV),
    ]);
});
