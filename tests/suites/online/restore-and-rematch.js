const assert = require('assert');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

const rt = loadOnlineRuntime();
const { Player, CARDS, GAME_PHASES } = rt;

runTest('initSocket gameStart→gameAction→rejoinData で再接続復元できる', () => {
    rt.window.MACHIKORO_ONLINE_RESTORE_REPLAY_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_RESTORE_REPLAY_EFFECT_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_RESTORE_ACTIVATION_PLAN_AUTHORITY_ENABLED = true;
    rt.window.MACHIKORO_ONLINE_RESTORE_ACTIVATION_EFFECT_AUTHORITY_ENABLED = true;
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.gameStart({
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(c => c.name),
        enabledLandmarks: Player.landmarkNames(),
        versions: ['a'],
        hostPlayerIndex: 0,
    });
    const storedGameStart = JSON.parse(rt.localStorage.getItem('onlineGameStart'));
    assert.strictEqual(storedGameStart.hostPlayerIndex, 0);
    const startedReconnectSnapshot = rt.getOnlineState().reconnectStateSnapshot;
    assert.strictEqual(startedReconnectSnapshot.eventState, 'active');
    assert.strictEqual(startedReconnectSnapshot.invalidEventTransitionCount, 0);
    assert.strictEqual(startedReconnectSnapshot.projectionMismatchCount, 0);
    rt.getGame().phase = GAME_PHASES.BUILD;
    handlers.gameAction({ action: 'buildCard', data: { cardName: '麦畑' }, playerIndex: 0 });
    const snapshot = rt.buildOnlineSnapshot();

    handlers.rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
        },
        stateSnapshot: snapshot,
        actionLog: [{ action: 'nextTurn', data: {} }],
        playerIndex: 0,
    });

    const game = rt.getGame();
    assert.strictEqual(game.players[0].name, 'Alice');
    assert.ok(game.players[0].countCard('麦畑') >= 2);
    assert.strictEqual(game.currentPlayerIndex, 1);
    assert.ok(rt.getRenderCount() > 0);
    assert.ok(rt.getScheduleCount() > 0);
    const restoredReconnectSnapshot = rt.getOnlineState().reconnectStateSnapshot;
    assert.strictEqual(restoredReconnectSnapshot.eventState, 'active');
    assert.strictEqual(restoredReconnectSnapshot.invalidEventTransitionCount, 0);
    assert.strictEqual(restoredReconnectSnapshot.projectionMismatchCount, 0);
    assert.strictEqual(restoredReconnectSnapshot.restoreReplayPlanAuthority.source, 'pure-plan');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        restoredReconnectSnapshot.restoreReplayEffectAuthority
    )), { source: 'executor', fallbackReason: '' });
    assert.strictEqual(
        restoredReconnectSnapshot.restoreActivationPlanAuthority.source,
        'pure-plan'
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        restoredReconnectSnapshot.restoreActivationEffectAuthority
    )), { source: 'executor', fallbackReason: '' });
});

runTest('rejoinData は build action replay から undoState を復元する', () => {
    rt.setEnabledCards(new Set(CARDS.map(c => c.name)));
    rt.setEnabledLandmarks(new Set(Player.landmarkNames()));
    rt.initSocket();
    const handlers = rt.getSocketHandlers();

    handlers.rejoinData({
        gameStartPayload: {
            playerNames: ['Alice', 'Bob'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
        },
        stateSnapshot: null,
        actionLog: [
            { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] } },
            { action: 'buildCard', data: { cardName: 'カフェ' } },
        ],
        playerIndex: 0,
        hostPlayerIndex: 0,
    });

    const undoState = rt.getUndoState();
    assert.ok(undoState);
    assert.strictEqual(undoState.playerCoins[0], 4);
    assert.strictEqual(undoState.shopStock['カフェ'], 6);
});

runTest('rejoinData はRL preload失敗時にオンライン復元を確定しない', async () => {
    const rt = loadOnlineRuntime();
    rt.RLModelPortfolio = {
        preloadEligibleModels() {
            return Promise.reject(new Error('rejoin model down'));
        },
    };
    rt.initSocket();

    rt.getSocketHandlers().rejoinData({
        gameStartPayload: {
            schemaVersion: 2,
            playerNames: ['Alice', 'RL CPU', 'Bob'],
            playerSettings: [
                { type: 'human' },
                { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' },
                { type: 'human' },
            ],
            cpuSpeed: 1500,
            playerOrder: [0, 1, 2],
            enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(),
            reconnectTokenHashes: ['hash-a', '', 'hash-b'],
            hostPlayerIndex: 0,
            hostEpoch: 1,
            actionSeq: 0,
        },
        stateSnapshot: null,
        actionLog: [],
        playerIndex: 0,
        hostPlayerIndex: 0,
        hostEpoch: 1,
    });
    await Promise.resolve();
    await Promise.resolve();

    assert.strictEqual(rt.getGame(), null);
    assert.strictEqual(rt.getOnlineState().isOnlineGame, false);
    assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(rt.localStorage.getItem('onlineGameStart'), null);
    assert.ok(rt.elements.onlineStatus.textContent.includes('復元を待っています'));
});

runTest('rejoinData はRL preload中に受信したgameActionを復元後に一度だけ適用する', async () => {
    const rt = loadOnlineRuntime();
    vm.runInContext(`
        let resolveRestorePreload;
        RLModelPortfolio = {
            preloadEligibleModels() { return new Promise(resolve => { resolveRestorePreload = resolve; }); }
        };
        this.resolveRestorePreload = () => resolveRestorePreload([]);
    `, rt);
    rt.initSocket();
    const handlers = rt.getSocketHandlers();
    handlers.rejoinData({
        gameStartPayload: {
            schemaVersion: 2, playerNames: ['Alice', 'RL CPU'],
            playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' }],
            cpuSpeed: 1500, playerOrder: [0, 1], enabledCards: CARDS.map(c => c.name),
            enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, hostEpoch: 1, actionSeq: 0
        },
        stateSnapshot: null, actionLog: [], playerIndex: 0, hostPlayerIndex: 0, hostEpoch: 1
    });
    handlers.gameAction({ action: 'rollDice', data: { forceDice: 2 }, playerIndex: 0, seq: 1 });
    assert.strictEqual(rt.getGame(), null);

    rt.resolveRestorePreload();
    await Promise.resolve();
    await Promise.resolve();

    assert.strictEqual(rt.getGame().lastDiceResult, 2);
    assert.strictEqual(rt._readOnlineActionLog().filter(entry => entry.seq === 1).length, 1);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.getOnlineRestoreQueueEffectSelection())), {
        source: 'legacy',
        fallbackReason: '',
    });
});

runTest('再戦の拒否と切断は結果画面の同意待ちを置き換える', () => {
    const rt = loadOnlineRuntime();
    rt.UiWinner = { gameOriginRuntime: { wasOnline: () => true } };
    const status = rt.document.getElementById('winnerRematchStatus');
    const votes = [];
    const socket = { connected: true, emit: (event, payload) => votes.push([event, payload.approved]) };
    rt.setOnlineState({ socket, isOnlineGame: true });
    const decline = rt.document.getElementById('winnerDeclineButton');
    decline.hidden = true;
    assert.strictEqual(rt.declineOnlineRematch(), false);
    assert.deepStrictEqual(votes, []);
    decline.hidden = false;
    assert.strictEqual(rt.declineOnlineRematch(), true);
    assert.deepStrictEqual(votes, [['requestOnlineRematch', false]]);
    for (const [code, reason] of [
        ['REMATCH_PLAYERS_MISSING', /接続していない参加者/],
        ['REMATCH_UNAVAILABLE', /再戦できません/],
        ['REMATCH_INVALID_VOTE', /受け付けられません/],
    ]) {
        assert.strictEqual(rt.requestOnlineRematch(), true);
        assert.match(status.textContent, /同意を待って/);
        rt.handleAppError(code);
        assert.match(status.textContent, reason);
    }
    socket.connected = false;
    for (const vote of [rt.requestOnlineRematch, rt.declineOnlineRematch]) {
        status.textContent = '';
        assert.strictEqual(vote(), false);
        assert.match(status.textContent, /接続が切れ/);
    }
});

runTest('queued action apply failure preserves the failed event and following events for resync', async () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_RECONNECT_QUEUE_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RECONNECT_QUEUE_EFFECT_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STATE_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STORE_READ_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STORE_WRITE_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_GAME_ACTION_APPLY_EFFECT_AUTHORITY_ENABLED = true;
    let resolvePreload;
    runtime.RLModelPortfolio = { preloadEligibleModels() { return new Promise(resolve => { resolvePreload = resolve; }); } };
    runtime.initSocket();
    runtime.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 0, myPlayerName: 'Alice', reconnectToken: 'token-a' });
    const handlers = runtime.getSocketHandlers();
    handlers.gameStart({ playerNames: ['Alice', 'Bob'], playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' }], playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, actionSeq: 0 });
    handlers.gameAction({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 });
    handlers.gameAction({ action: 'nextTurn', data: {}, playerIndex: 1, seq: 2 });
    vm.runInContext('applyReplayedAction = () => { throw new Error("apply failed"); };', runtime);

    resolvePreload([]);
    await Promise.resolve();

    assert.strictEqual(runtime.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(runtime.getOnlineRestoreQueue().length, 2);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStoreSelection())), {
        source: 'store-read',
        matched: true,
        fallbackReason: '',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStoreWriteSelection())), {
        source: 'store-write',
        matched: true,
        fallbackReason: '',
    });
    assert.ok(runtime.getSocketEmits().some(event => event.name === 'rejoinRoom'));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        runtime.getIncomingGameActionApplyEffectSelection()
    )), {
        source: 'legacy-fallback',
        fallbackReason: 'game-action-plan-not-authoritative',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueEffectSelection())), {
        source: 'pure-executor',
        fallbackReason: '',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStateSelection())), {
        source: 'pure-transition',
        matched: true,
        fallbackReason: '',
    });

    handlers.gameAction({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 3 });
    assert.strictEqual(runtime.getOnlineRestoreQueue().length, 3);
});

runTest('duplicate rejoinData preserves events queued by the prior restore generation', () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STATE_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STORE_READ_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RESTORE_QUEUE_STORE_WRITE_AUTHORITY_ENABLED = true;
    runtime.RLModelPortfolio = { preloadEligibleModels() { return new Promise(() => {}); } };
    runtime.initSocket();
    const handlers = runtime.getSocketHandlers();
    const payload = {
        gameStartPayload: { schemaVersion: 2, playerNames: ['Alice', 'RL CPU'], playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' }], cpuSpeed: 1500, playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, hostEpoch: 1, actionSeq: 0 },
        stateSnapshot: null, actionLog: [], playerIndex: 0, hostPlayerIndex: 0, hostEpoch: 1
    };
    handlers.rejoinData(payload);
    handlers.gameAction({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 });
    assert.strictEqual(runtime.getOnlineRestoreQueue().length, 1);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStateSelection())), {
        source: 'pure-transition',
        matched: true,
        fallbackReason: '',
    });

    handlers.rejoinData(payload);

    assert.strictEqual(runtime.getOnlineRestoreQueue().length, 1);
    assert.strictEqual(runtime.getOnlineRestoreQueue()[0].generation, 2);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStoreSelection())), {
        source: 'store-read',
        matched: true,
        fallbackReason: '',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStoreWriteSelection())), {
        source: 'store-write',
        matched: true,
        fallbackReason: '',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(runtime.getOnlineRestoreQueueStateSelection())), {
        source: 'pure-transition',
        matched: true,
        fallbackReason: '',
    });
});

runTest('queued actionAccepted sequence gap keeps quarantine until canonical restore', async () => {
    const runtime = loadOnlineRuntime();
    runtime.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_ACTION_ACCEPTED_GAP_EFFECT_AUTHORITY_ENABLED = true;
    let resolvePreload;
    runtime.RLModelPortfolio = { preloadEligibleModels() { return new Promise(resolve => { resolvePreload = resolve; }); } };
    runtime.initSocket();
    runtime.setOnlineState({ myRoomId: 'ROOM01', myOriginalPlayerIndex: 0, myPlayerName: 'Alice', reconnectToken: 'token-a' });
    runtime.localStorage.setItem('onlinePendingAction', JSON.stringify({ action: 'nextTurn', data: {}, playerIndex: 0, roomId: 'ROOM01', seq: 2, clientActionId: 'gap-action' }));
    const handlers = runtime.getSocketHandlers();
    handlers.rejoinData({
        gameStartPayload: { schemaVersion: 2, playerNames: ['Alice', 'RL CPU'], playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' }], cpuSpeed: 1500, playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, hostEpoch: 1, actionSeq: 0 },
        stateSnapshot: null, actionLog: [], playerIndex: 0, hostPlayerIndex: 0, hostEpoch: 1
    });
    handlers.actionAccepted({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 2, clientActionId: 'gap-action' });
    resolvePreload([]);
    await Promise.resolve();
    await Promise.resolve();
    handlers.gameAction({ action: 'nextTurn', data: {}, playerIndex: 0, seq: 1 });

    assert.strictEqual(runtime.getAcceptedGameActionPlanSelection().source, 'legacy-fallback');
    assert.strictEqual(runtime.getAcceptedGameActionPlanSelection().plan.decision, 'gap');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(
        runtime.getAcceptedGameActionGapEffectSelection()
    )), {
        source: 'legacy-fallback',
        fallbackReason: 'game-action-gap-plan-not-authoritative',
    });
    assert.strictEqual(runtime.getOnlineState().isReconnectingOnline, true);
    assert.strictEqual(runtime.getOnlineRestoreQueue().length, 2);
});

runTest('rejoinData hydrates canonical build then undo into the exact pre-build client state', async () => {
    const runtime = loadOnlineRuntime();
    runtime.initSocket();
    runtime.setOnlineState({ myRoomId: 'UNDO01', myOriginalPlayerIndex: 1, myPlayerName: 'Bob', reconnectToken: 'token-b' });
    const start = {
        schemaVersion: 2, playerNames: ['Alice', 'Bob'], playerSettings: [{ type: 'human' }, { type: 'human' }],
        playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'], hostPlayerIndex: 0, actionSeq: 3,
    };
    const stock = Object.fromEntries(CARDS.map(card => [card.name, 6]));
    const undoState = {
        playerCoins: [4, 4],
        playerCardNames: [['麦畑', 'パン屋'], ['麦畑', 'パン屋']],
        playerDormantIndices: [[], []],
        playerLandmarks: [{}, {}],
        playerItVenture: [0, 0],
        playerHasYakusho: [true, true],
        shopStock: stock,
        builtThisTurn: false,
        log: [],
    };
    runtime.getSocketHandlers().rejoinData({
        gameStartPayload: start,
        stateSnapshot: null,
        actionLog: [
            { action: 'rollDice', data: { forceDice: 1, tunaDice: [1, 1] }, playerIndex: 0, seq: 1 },
            { action: 'buildCard', data: { cardName: '麦畑' }, playerIndex: 0, seq: 2 },
            { action: 'undoBuild', data: { state: undoState }, playerIndex: 0, seq: 3 },
        ],
        acceptedClientActions: [], playerIndex: 1, hostPlayerIndex: 0,
    });
    await Promise.resolve(); await Promise.resolve();
    const snapshot = JSON.parse(JSON.stringify(runtime.buildOnlineSnapshot()));
    assert.deepStrictEqual(snapshot.players.map(player => player.coins), [4, 4]);
    assert.deepStrictEqual(snapshot.players.map(player => player.cards), [['麦畑', 'パン屋'], ['麦畑', 'パン屋']]);
    assert.deepStrictEqual(snapshot.shopStock, stock);
    assert.strictEqual(snapshot.undoState, null);
    assert.strictEqual(snapshot.builtThisTurn, false);
});

runTest('rejoinData hydrates and resolves TV, Business, and IT pending variants', async () => {
    const cases = [
        { field: 'pendingTV', action: 'resolveTV', data: { targetIndex: 1 } },
        { field: 'pendingBusiness', action: 'resolveBusiness', data: { myCard: 0, targetIndex: 1, theirCard: 0 } },
        { field: 'pendingIT', action: 'resolveIT', data: { doSave: false }, queue: false },
    ];
    for (const testCase of cases) {
        const runtime = loadOnlineRuntime();
        runtime.initSocket();
        runtime.setOnlineState({ myRoomId: 'PENDING01', myOriginalPlayerIndex: 0, myPlayerName: 'Alice', reconnectToken: 'token-a' });
        const game = new runtime.GameManager(2);
        runtime.setGame(game);
        for (const card of runtime.CARDS) runtime.getShopStock()[card.name] = 6;
        game.phase = runtime.GAME_PHASES.PENDING;
        game[testCase.field] = testCase.field === 'pendingIT' ? true : 1;
        game.pendingActionQueue = testCase.queue === false ? [] : [{ action: testCase.action, field: testCase.field }];
        const snapshot = runtime.buildOnlineSnapshot();
        snapshot.actionSeq = 5;
        runtime.getSocketHandlers().rejoinData({
            gameStartPayload: {
                schemaVersion: 2, playerNames: ['Alice', 'Bob'], playerSettings: [{ type: 'human' }, { type: 'human' }],
                playerOrder: [0, 1], enabledCards: runtime.CARDS.map(card => card.name), enabledLandmarks: runtime.Player.landmarkNames(),
                reconnectTokenHashes: ['hash-a', 'hash-b'], hostPlayerIndex: 0, actionSeq: 5,
            },
            stateSnapshot: snapshot,
            actionLog: [],
            restoreAudit: { signature: 'signed' },
            acceptedClientActions: [],
            playerIndex: 0,
            hostPlayerIndex: 0,
        });
        await Promise.resolve(); await Promise.resolve();
        assert.strictEqual(runtime.getGame().phase, runtime.GAME_PHASES.PENDING);
        assert.strictEqual(runtime.getGame()[testCase.field], testCase.field === 'pendingIT' ? true : 1);
        runtime.getSocketHandlers().gameAction({ action: testCase.action, data: testCase.data, playerIndex: 0, seq: 6 });
        assert.ok(!runtime.getGame()[testCase.field], testCase.action + ' consumes restored pending state');
        assert.strictEqual(runtime._readOnlineActionLog().slice(-1)[0].seq, 6);
    }
});

runTest('two independent online runtimes converge after one client misses a live action and rejoins', async () => {
    const runtimes = [loadOnlineRuntime(), loadOnlineRuntime()];
    const start = {
        schemaVersion: 2,
        playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        cpuSpeed: 1500,
        playerOrder: [0, 1],
        enabledCards: CARDS.map(card => card.name),
        enabledLandmarks: Player.landmarkNames(),
        reconnectTokenHashes: ['hash-a', 'hash-b'],
        hostPlayerIndex: 0,
        hostEpoch: 0,
        actionSeq: 0,
    };
    runtimes.forEach((runtime, index) => {
        runtime.initSocket();
        runtime.setOnlineState({
            myRoomId: 'MULTI01',
            myOriginalPlayerIndex: index,
            myPlayerName: start.playerNames[index],
            reconnectToken: 'token-' + index,
        });
        runtime.getSocketHandlers().gameStart(start);
    });
    await Promise.resolve();
    await Promise.resolve();

    const firstData = { forceDice: 1, tunaDice: [1, 1] };
    runtimes[0].sendAction('rollDice', firstData);
    const firstSent = runtimes[0].getSocketEmits().filter(event => event.name === 'gameAction').pop();
    const first = { action: 'rollDice', data: firstData, playerIndex: 0, seq: 1, clientActionId: firstSent.payload.clientActionId };
    runtimes[0].getSocketHandlers().actionAccepted(first);
    runtimes[1].getSocketHandlers().gameAction(first);
    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(runtimes[0].buildOnlineSnapshot())),
        JSON.parse(JSON.stringify(runtimes[1].buildOnlineSnapshot()))
    );

    runtimes[0].sendAction('nextTurn', {});
    const secondSent = runtimes[0].getSocketEmits().filter(event => event.name === 'gameAction').pop();
    const second = { action: 'nextTurn', data: {}, playerIndex: 0, seq: 2, clientActionId: secondSent.payload.clientActionId };
    runtimes[0].getSocketHandlers().actionAccepted(second);
    assert.notStrictEqual(runtimes[0].getGame().currentPlayerIndex, runtimes[1].getGame().currentPlayerIndex);

    const restoredStart = Object.assign({}, start, { actionSeq: 2 });
    runtimes[1].getSocketHandlers().rejoinData({
        gameStartPayload: restoredStart,
        stateSnapshot: null,
        actionLog: [first, second],
        acceptedClientActions: [],
        playerIndex: 1,
        hostPlayerIndex: 0,
        hostEpoch: 0,
    });
    await Promise.resolve();
    await Promise.resolve();

    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(runtimes[1].buildOnlineSnapshot())),
        JSON.parse(JSON.stringify(runtimes[0].buildOnlineSnapshot()))
    );
    assert.strictEqual(runtimes[1]._readOnlineActionLog().slice(-1)[0].seq, 2);
});

runTest('restore event queue は上限超過時に破棄して再同期する', () => {
    const runtime = loadOnlineRuntime();
    runtime.RLModelPortfolio = { preloadEligibleModels() { return new Promise(() => {}); } };
    runtime.initSocket();
    runtime.window.MACHIKORO_ONLINE_RESTORE_ABORT_PLAN_AUTHORITY_ENABLED = true;
    runtime.window.MACHIKORO_ONLINE_RESTORE_ABORT_EFFECT_AUTHORITY_ENABLED = true;
    runtime.setOnlineState({
        isOnlineGame: true,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 0,
        myPlayerName: 'Alice',
        reconnectToken: 'token-a',
    });
    const handlers = runtime.getSocketHandlers();
    runtime.getOnlineState().socket.connected = false;
    handlers.disconnect();
    runtime.getOnlineState().socket.connected = true;
    handlers.connect();
    handlers.rejoinData({
        gameStartPayload: { schemaVersion: 2, playerNames: ['Alice', 'RL CPU'], playerSettings: [{ type: 'human' }, { type: 'cpu', difficulty: 'rl', rlModelId: 'fixed-rl' }], cpuSpeed: 1500, playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name), enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, hostEpoch: 1, actionSeq: 0 },
        stateSnapshot: null, actionLog: [], playerIndex: 0, hostPlayerIndex: 0, hostEpoch: 1
    });
    for (let seq = 1; seq <= 257; seq++) {
        handlers.gameAction({ action: 'nextTurn', data: {}, playerIndex: 0, seq });
    }
    assert.strictEqual(runtime.getOnlineRestoreQueue().length, 0);
    assert.strictEqual(runtime.getOnlineRestoreAbortPlanSelection().source, 'pure-plan');
    assert.strictEqual(runtime.getOnlineRestoreAbortEffectSelection().source, 'executor');
    assert.strictEqual(runtime.getOnlineState().isReconnectingOnline, true);
    assert.ok(runtime.getSocketEmits().some(event => event.name === 'rejoinRoom'));
});

runTest('再戦の開始は前の対局のスナップショットと署名を対で破棄する', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0, myPlayerName: 'Alice', myRoomId: 'ROOM01',
        reconnectToken: 'token-a', isRoomHost: true,
    });
    for (const suffix of ['', ':room:ROOM01', ':room:ROOM02']) {
        rt.localStorage.setItem('onlineStateSnapshot' + suffix, JSON.stringify({ actionSeq: 42 }));
        rt.localStorage.setItem('onlineRestoreAudit' + suffix, JSON.stringify({ signed: true }));
    }
    rt.getSocketHandlers().gameStart({
        gameGeneration: 1, playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name),
        enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, actionSeq: 0,
    });
    for (const key of ['onlineStateSnapshot', 'onlineRestoreAudit']) {
        assert.strictEqual(rt.localStorage.getItem(key), null);
        assert.strictEqual(rt.localStorage.getItem(key + ':room:ROOM01'), null);
        assert.ok(rt.localStorage.getItem(key + ':room:ROOM02'));
    }
});

runTest('再戦直後の再接続は旧試合の履歴を提案せず新世代で送信する', () => {
    const rt = loadOnlineRuntime();
    rt.initSocket();
    rt.setOnlineState({
        myOriginalPlayerIndex: 0, myPlayerName: 'Alice', myRoomId: 'ROOM01',
        reconnectToken: 'token-a', isRoomHost: true,
    });
    const start = {
        schemaVersion: 2, playerNames: ['Alice', 'Bob'],
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        playerOrder: [0, 1], enabledCards: CARDS.map(card => card.name),
        enabledLandmarks: Player.landmarkNames(), hostPlayerIndex: 0, hostEpoch: 0,
        reconnectTokenHashes: ['hash-a', 'hash-b'],
    };
    rt.localStorage.setItem('onlineGameStart', JSON.stringify(start));
    rt.localStorage.setItem('onlineActionLog', JSON.stringify([{ action: 'rollDice', seq: 1 }]));
    rt.localStorage.setItem('onlinePendingAction', JSON.stringify({
        action: 'rollDice', seq: 2, roomId: 'ROOM01', playerIndex: 0, clientActionId: 'old',
    }));
    rt.getSocketHandlers().rejoinData({
        gameStartPayload: { ...start, gameGeneration: 1 },
        stateSnapshot: null, actionLog: [], playerIndex: 0, hostPlayerIndex: 0,
    });
    assert.strictEqual(rt.getLocalHostRestoreOfferPlanSelection().plan.reason, 'not-newer');
    assert.ok(!rt.getSocketEmits().some(event => ['gameAction', 'recreateRoom'].includes(event.name)));
    assert.strictEqual(rt._readPendingOutboundAction(), null);
    assert.strictEqual(rt.sendAction('rollDice', {}), true);
    assert.strictEqual(rt.getSocketEmits().at(-1).payload.gameGeneration, 1);
    assert.strictEqual(JSON.parse(rt.localStorage.getItem('onlineSession')).gameGeneration, 1);
});

runTest('再戦の送信直後の連打を防ぎ、提案前の切断を遅延応答で上書きしない', () => {
    const runtime = loadOnlineRuntime();
    runtime.UiWinner = { gameOriginRuntime: { wasOnline: () => true } };
    const status = runtime.document.getElementById('winnerRematchStatus');
    runtime.document.getElementById('winnerDeclineButton').hidden = true;
    const replies = [];
    const socket = { connected: true, timeout() { return this; }, emit(event, payload, done) { replies.push(done); } };
    runtime.setOnlineState({ socket, isOnlineGame: true });
    assert.strictEqual(runtime.requestOnlineRematch(), true);
    assert.match(status.textContent, /送信中/);
    assert.strictEqual(runtime.requestOnlineRematch(), false);
    assert.strictEqual(replies.length, 1);
    socket.connected = false;
    runtime._runOnlineSocketDisconnectEffects();
    assert.match(status.textContent, /接続が切れ/);
    replies[0](new Error('late'));
    assert.match(status.textContent, /接続が切れ/);
});
