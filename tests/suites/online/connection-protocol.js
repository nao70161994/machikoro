const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

const rt = loadOnlineRuntime();
const { Player, CARDS, GAME_PHASES } = rt;

runTest('rejoinRoom送信経路はbuildOnlineRejoinPayloadでclientVersion契約を共有する', () => {
    const onlineSource = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'online.js'), 'utf8');
    const storageSource = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'storage.js'), 'utf8');
    const directOnlineRejoinEmits = onlineSource.match(/socket\.emit\('rejoinRoom'/g) || [];

    assert.strictEqual(directOnlineRejoinEmits.length, 0);
    assert.strictEqual((onlineSource.match(/onlineSocketEffects\.rejoinRoom\(buildOnlineRejoinPayload/g) || []).length, 1);
    assert.ok(onlineSource.includes('function _emitOnlineRejoinRequest(sessionOverride = null)'));
    assert.ok(onlineSource.includes('_onlineRejoinRequests.request(sessionOverride)'));
    const runtimeSource = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'onlineReconnectRuntime.js'), 'utf8');
    assert.ok(!runtimeSource.includes('rejoinRoom'));
    assert.ok(runtimeSource.includes('effects.emitRejoin(session)'));
    assert.ok(storageSource.includes('_emitOnlineRejoinRequest(session)'));
    assert.ok(!storageSource.includes("socket.emit('rejoinRoom'"));
    assert.ok(!storageSource.includes('buildStorageOnlineRejoinPayload'));
    assert.ok(!storageSource.includes('getStorageClientVersion'));
});

runTest('buildOnlineRejoinPayload はclientVersionを含める', () => {
    const localRt = loadOnlineRuntime();
    localRt.window.MACHIKORO_CLIENT_VERSION = 'build-rejoin-1';

    assert.deepStrictEqual(JSON.parse(JSON.stringify(localRt.buildOnlineRejoinPayload({
        roomId: 'ROOM01',
        playerIndex: 1,
        playerName: 'Alice',
        reconnectToken: 'token-1',
    }))), {
        roomId: 'ROOM01',
        playerIndex: 1,
        playerName: 'Alice',
        reconnectToken: 'token-1',
        gameGeneration: 0,
        clientVersion: 'build-rejoin-1',
        hostlessRestoreVersion: 1,
        marketRuleVersion: 1,
    });
});

runTest('buildOnlineRejoinPayload は明示flag時だけschema capabilityを加える', () => {
    const localRt = loadOnlineRuntime();
    localRt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    const payload = JSON.parse(JSON.stringify(localRt.buildOnlineRejoinPayload({
        roomId: 'ROOM01', playerIndex: 1, playerName: 'Alice', reconnectToken: 'token-1',
    })));
    assert.deepStrictEqual(payload.gameSchemaCapabilities, {
        actionVersions: [0, 1], snapshotVersions: [0, 1],
    });
});

runTest('getClientVersion はindexへ注入されたビルドハッシュを使う', () => {
    const localRt = loadOnlineRuntime();
    assert.strictEqual(localRt.getClientVersion(), 'unknown');

    localRt.window.MACHIKORO_CLIENT_VERSION = 'build-123';

    assert.strictEqual(localRt.getClientVersion(), 'build-123');
});

runTest('initSocket はSocket.IO script未読込時に状態を変更しない', () => {
    const localRt = loadOnlineRuntime({ withoutIo: true });

    localRt.initSocket();

    assert.strictEqual(localRt.getOnlineState().socket, null);
    assert.deepStrictEqual(Object.keys(localRt.getSocketHandlers()), []);
});

runTest('showCreateRoom はSocket.IO script未読込時に送信せずエラー表示する', () => {
    const localRt = loadOnlineRuntime({ withoutIo: true });
    localRt.document.getElementById('playerNameInput').value = 'Alice';
    localRt.document.getElementById('onlineCpuSpeed').value = '1500';

    localRt.showCreateRoom();

    assert.strictEqual(localRt.getOnlineState().socket, null);
    assert.strictEqual(localRt.getSocketEmits().length, 0);
    assert.strictEqual(localRt.elements.onlineStatus.textContent, '❌ オンライン機能を読み込めませんでした。サーバーURLから開き直してください。');
});

runTest('joinRoom はSocket.IO script未読込時に送信せずhost状態を落とす', () => {
    const localRt = loadOnlineRuntime({ withoutIo: true });
    localRt.document.getElementById('playerNameInput').value = 'Bob';
    localRt.document.getElementById('roomIdInput').value = 'room01';
    localRt.setOnlineState({ isRoomHost: true });

    localRt.joinRoom();

    assert.strictEqual(localRt.getOnlineState().socket, null);
    assert.strictEqual(localRt.getOnlineState().isRoomHost, false);
    assert.strictEqual(localRt.getSocketEmits().length, 0);
    assert.strictEqual(localRt.elements.onlineStatus.textContent, '❌ オンライン機能を読み込めませんでした。サーバーURLから開き直してください。');
});

runTest('Socket.IO欠落通知stateはregistry controllerだけが所有する', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', 'js/online.js'), 'utf8');
    assert.strictEqual(source.includes('let onlineSocketUnavailableReported'), false);
    assert.ok(source.includes('OnlineSocketRegistry.createUnavailableReportController()'));
});

runTest('initSocket はSocket.IO script未読込時に診断を送る', () => {
    const localRt = loadOnlineRuntime({ withoutIo: true });
    localRt.location = new URL('https://example.test/play?query=private#fragment');
    localRt.ClientReporting = require('../../../js/clientReporting').ClientReporting;

    assert.strictEqual(localRt.initSocket(), false);
    assert.strictEqual(localRt.initSocket(), false);

    assert.strictEqual(localRt.getClientFlowCheckpoints().length, 1);
    assert.strictEqual(localRt.getClientFlowCheckpoints()[0].name, 'socket-io-unavailable');
    assert.strictEqual(localRt.getClientErrorReports().length, 1);
    assert.strictEqual(localRt.getClientErrorReports()[0].source, 'socket-io-unavailable');
    const payloads = JSON.stringify([localRt.getClientFlowCheckpoints(), localRt.getClientErrorReports()]);
    assert.ok(payloads.includes('https://example.test/play'));
    assert.doesNotMatch(payloads, /private|fragment/);
});

runTest('online lobby payloadは明示flag時にcreate/joinへschema capabilityを加える', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    rt.document.getElementById('playerNameInput').value = 'Alice';
    rt.document.getElementById('onlineCpuSpeed').value = '1500';
    rt.showCreateRoom();
    const create = rt.getSocketEmits().find(event => event.name === 'createRoom');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(create.payload.gameSchemaCapabilities)), {
        actionVersions: [0, 1], snapshotVersions: [0, 1],
    });

    const joinRt = loadOnlineRuntime();
    joinRt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    joinRt.document.getElementById('playerNameInput').value = 'Bob';
    joinRt.document.getElementById('roomIdInput').value = 'room01';
    joinRt.joinRoom();
    const join = joinRt.getSocketEmits().find(event => event.name === 'joinRoom');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(join.payload.gameSchemaCapabilities)), {
        actionVersions: [0, 1], snapshotVersions: [0, 1],
    });
});

runTest('online clientはflagで広告したschema selectionだけを受理する', () => {
    const legacyRt = loadOnlineRuntime();
    assert.strictEqual(legacyRt.acceptsNegotiatedGameSchema(null), true);
    assert.strictEqual(legacyRt.acceptsNegotiatedGameSchema({ actionVersion: 0, snapshotVersion: 0 }), true);
    assert.strictEqual(legacyRt.acceptsNegotiatedGameSchema({ actionVersion: 1, snapshotVersion: 1 }), true);
    const currentRt = loadOnlineRuntime();
    currentRt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    assert.strictEqual(currentRt.acceptsNegotiatedGameSchema({ actionVersion: 1, snapshotVersion: 1 }), true);
    assert.strictEqual(currentRt.acceptsNegotiatedGameSchema({ actionVersion: 2, snapshotVersion: 1 }), false);
});

runTest('versioned snapshot wireはrejoin payload内のv1 envelopeを選択情報から復号する', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    rt.window.MACHIKORO_GAME_SCHEMA_SNAPSHOT_WIRE_ENABLED = true;
    const snapshot = { actionSeq: 3, phase: 'build' };
    const payload = {
        gameStartPayload: { gameSchema: { actionVersion: 1, snapshotVersion: 1 } },
        stateSnapshot: { schemaVersion: 1, snapshot },
        actionLog: [],
    };
    const realmPayload = vm.runInContext(`(${JSON.stringify(payload)})`, rt);
    const decoded = rt.decodeOnlineGameSchemaSnapshotPayload(realmPayload);
    assert.strictEqual(decoded.ok, true, JSON.stringify(decoded));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(decoded.value.stateSnapshot)), snapshot);
    assert.strictEqual(
        rt.decodeOnlineGameSchemaSnapshotPayload({
            gameStartPayload: realmPayload.gameStartPayload,
            stateSnapshot: snapshot,
        }).codecReason,
        'version-mismatch'
    );
});

runTest('versioned snapshot wireはlegacy actionの圧縮Snapshot metadataだけを復号できる', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    rt.window.MACHIKORO_GAME_SCHEMA_SNAPSHOT_WIRE_ENABLED = true;
    rt.setOnlineState({ onlineGameSchemaSelection: { actionVersion: 1, snapshotVersion: 1 } });
    const snapshot = { actionSeq: 201, phase: 'build' };
    const decoded = rt.decodeOnlineGameSchemaAction({
        action: 'nextTurn',
        data: {},
        seq: 201,
        stateSnapshot: { schemaVersion: 1, snapshot },
    });
    assert.strictEqual(decoded.ok, true);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(decoded.value)), {
        action: 'nextTurn', data: {}, seq: 201, stateSnapshot: snapshot,
    });
});

runTest('recreate room wireは既定legacyを維持し明示flag時だけv1 envelopeを送る', () => {
    const legacy = loadOnlineRuntime();
    const legacyPayload = vm.runInContext(`({ roomId: 'ROOM01' })`, legacy);
    assert.strictEqual(
        legacy.encodeOnlineRecreateRoomPayload(legacyPayload).value,
        legacyPayload
    );

    const current = loadOnlineRuntime();
    current.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    current.window.MACHIKORO_GAME_SCHEMA_RECREATE_WIRE_ENABLED = true;
    const currentPayload = vm.runInContext(`({
        roomId: 'ROOM01',
        gameStartPayload: { gameSchema: { actionVersion: 1, snapshotVersion: 1 } },
        stateSnapshot: { actionSeq: 2, phase: 'build' },
        actionLog: [{ action: 'nextTurn', data: {}, seq: 3, clientActionId: 'client-3' }],
        restoreAudit: { signature: 'snapshot-audit' }
    })`, current);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        current.encodeOnlineRecreateRoomPayload(currentPayload).value
    )), {
        schemaVersion: 1,
        recreateRoom: {
            roomId: 'ROOM01',
            gameStartPayload: { gameSchema: { actionVersion: 1, snapshotVersion: 1 } },
            stateSnapshot: {
                schemaVersion: 1,
                snapshot: { actionSeq: 2, phase: 'build' },
            },
            actionLog: [{
                seq: 3,
                clientActionId: 'client-3',
                schemaVersion: 1,
                action: 'nextTurn',
                data: {},
            }],
            restoreAudit: { signature: 'snapshot-audit' },
        },
    });
});

runTest('versioned action wireは明示flagとnegotiated selectionでだけv1 envelopeを送る', () => {
    const rt = loadOnlineRuntime();
    rt.window.MACHIKORO_GAME_SCHEMA_NEGOTIATION_ENABLED = true;
    rt.window.MACHIKORO_GAME_SCHEMA_WIRE_ENABLED = true;
    rt.setEnabledCards(new Set(CARDS.map(card => card.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();
    handlers.roomJoined({ roomId: 'ROOM01', playerIndex: 0, reconnectToken: 'token-a' });
    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(card => card.name),
        enabledLandmarks: Player.landmarkNames(),
        hostPlayerIndex: 0,
        gameSchema: { actionVersion: 1, snapshotVersion: 1 },
    });

    assert.strictEqual(rt.sendAction('rollDice', {}), true);
    const emitted = rt.getSocketEmits().filter(entry => entry.name === 'gameAction').pop();
    assert.strictEqual(emitted.payload.schemaVersion, 1);
    assert.strictEqual(emitted.payload.action, 'rollDice');
    assert.strictEqual(typeof emitted.payload.clientActionId, 'string');
    handlers.actionAccepted({
        schemaVersion: 1,
        action: 'rollDice',
        data: { forceDice: 1, tunaDice: [1, 1] },
        playerIndex: 0,
        seq: 1,
        clientActionId: emitted.payload.clientActionId,
    });
    assert.notStrictEqual(rt.getGame().phase, GAME_PHASES.ROLL);
});

runTest('online接続前チェックは通信・版・更新待ちを一つの判定へまとめる', () => {
    const rt = loadOnlineRuntime();
    const ready = rt.OnlineReadiness.buildView({
        online: true, serverReachable: true, versionMatches: true, updateWaiting: false,
    });
    assert.strictEqual(ready.ready, true);
    assert.ok(ready.html.includes('オンライン対戦を開始できます'));
    const blocked = rt.OnlineReadiness.buildView({
        online: false, serverReachable: false, versionMatches: false, updateWaiting: true,
    });
    assert.strictEqual(blocked.ready, false);
    assert.ok(blocked.text.includes('オフライン'));
    assert.ok(blocked.text.includes('更新が必要'));
});

runTest('online readiness controller はprobe・timeout cleanup・表示更新を注入境界で実行する', async () => {
    const rt = loadOnlineRuntime();
    const calls = [];
    const controller = rt.OnlineReadiness.createController({
        ids: { readiness: 'readiness', readinessSummary: 'summary' },
        getNavigator: () => ({
            onLine: true,
            serviceWorker: { getRegistration: async () => ({ waiting: {} }) },
        }),
        getWindow: () => ({ MACHIKORO_CLIENT_VERSION: 'client-old' }),
        fetch: async (url, options) => {
            calls.push(['fetch', url, options.cache, !!options.signal]);
            return { ok: true, json: async () => ({ hash: 'server-new' }) };
        },
        AbortController: class {
            constructor() { this.signal = {}; }
            abort() { calls.push(['abort']); }
        },
        setTimeout(callback, delay) {
            calls.push(['setTimeout', delay, typeof callback]);
            return 17;
        },
        clearTimeout(id) { calls.push(['clearTimeout', id]); },
        setText(id, text) { calls.push(['text', id, text]); },
        setHtml(id, html) { calls.push(['html', id, html]); },
    });

    const view = await controller.check();
    assert.strictEqual(view.ready, false);
    assert.ok(view.text.includes('更新が必要'));
    assert.ok(view.text.includes('適用待ち'));
    assert.deepStrictEqual(calls.slice(0, 4), [
        ['text', 'readiness', '確認中…'],
        ['text', 'summary', '確認中…'],
        ['setTimeout', 3000, 'function'],
        ['fetch', '/api/version', 'no-store', true],
    ]);
    assert.deepStrictEqual(calls[4], ['clearTimeout', 17]);
    assert.strictEqual(calls[5][0], 'html');
    assert.deepStrictEqual(calls[6], ['text', 'summary', '要確認']);
});
