const assert = require('assert');
const { runTest } = require('../../helpers/test-utils');
const { loadOnlineRuntime } = require('../../helpers/online-runtime');

function prepareLobbyLeave() {
    const runtime = loadOnlineRuntime();
    runtime.document.getElementById('playerNameInput').value = 'Alice';
    runtime.showCreateRoom();
    runtime.getSocketHandlers().roomCreated({ roomId: 'ROOM01', playerIndex: 0, reconnectToken: 'token-1' });
    const socket = runtime.getOnlineState().socket;
    const stored = runtime.localStorage.getItem('onlineSession');
    assert.ok(stored);
    const callbacks = [];
    const requests = [];
    socket.emit = (event, payload, acknowledge) => {
        assert.strictEqual(event, 'leaveWaitingRoom');
        requests.push(payload.requestId);
        callbacks.push(acknowledge);
    };
    runtime.leaveOnlineLobby();
    return {
        runtime,
        socket,
        callbacks,
        requests,
        confirm: runtime.getConfirmRequests().at(-1).onOk,
        assertPreserved() {
            assert.strictEqual(runtime.getSocketDisconnected(), false);
            assert.strictEqual(runtime.localStorage.getItem('onlineSession'), stored);
            assert.doesNotMatch(runtime.elements.onlineStatus.textContent, /退出しました/);
        },
    };
}

runTest('待機室のtransport切断は席保持を案内し接続後に自動再参加する', () => {
    const localRt = loadOnlineRuntime();
    localRt.initSocket();
    localRt.setOnlineState({
        isOnlineGame: false,
        myRoomId: 'ROOM01',
        myOriginalPlayerIndex: 1,
        myPlayerName: 'Bob',
        reconnectToken: 'token-b',
    });
    const socket = localRt.getOnlineState().socket;
    socket.connected = false;
    localRt.getSocketHandlers().disconnect();

    assert.strictEqual(localRt.getOnlineState().isReconnectingOnline, true);
    assert.match(localRt.elements.onlineStatus.textContent, /60秒間は席を保持/);

    socket.connected = true;
    localRt.getSocketHandlers().connect();
    const rejoin = localRt.getSocketEmits().find(entry => entry.name === 'rejoinRoom');
    assert.ok(rejoin);
    assert.strictEqual(rejoin.payload.roomId, 'ROOM01');
    assert.strictEqual(rejoin.payload.playerIndex, 1);
    assert.strictEqual(rejoin.payload.reconnectToken, 'token-b');
});

runTest('席の期限切れ・ホストによる除外後は待機室から抜け、新しい部屋の作成や参加に戻れる', () => {
    for (const message of ['INVALID_TOKEN', 'ホストが待機室から外しました']) {
        const rt = loadOnlineRuntime();
        rt.document.getElementById('playerNameInput').value = 'Bob';
        rt.document.getElementById('roomIdInput').value = 'ROOM01';
        rt.joinRoom();
        const handlers = rt.getSocketHandlers();
        handlers.roomJoined({ roomId: 'ROOM01', playerIndex: 1, hostPlayerIndex: 0, reconnectToken: 'token' });
        if (message === 'INVALID_TOKEN') {
            handlers.disconnect();
            handlers.connect();
            assert.strictEqual(rt.getOnlineState().isReconnectingOnline, true);
        }
        handlers.appError(message);
        handlers.disconnect();
        const state = rt.onlineSessionSnapshot();
        assert.strictEqual(state.myRoomId, null);
        assert.strictEqual(state.isReconnectingOnline, false);
        assert.strictEqual(state.reconnectToken, '');
        assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
        assert.strictEqual(rt.document.getElementById('onlineWaitingPanel').innerHTML, '');
        if (message === 'INVALID_TOKEN') {
            rt.showCreateRoom();
            assert.strictEqual(rt.getSocketEmits().at(-1).name, 'createRoom');
        } else {
            rt.document.getElementById('roomIdInput').value = 'ROOM02';
            rt.joinRoom();
            assert.strictEqual(rt.getSocketEmits().at(-1).payload.roomId, 'ROOM02');
        }
    }
});

runTest('showCreateRoom は作成中の連打でcreateRoomを重複送信しない', () => {
    const rt = loadOnlineRuntime();
    rt.document.getElementById('playerNameInput').value = 'Alice';
    rt.document.getElementById('onlineCpuSpeed').value = '1500';

    rt.showCreateRoom();
    rt.showCreateRoom();

    const emits = rt.getSocketEmits().filter(e => e.name === 'createRoom');
    assert.strictEqual(emits.length, 1);
    assert.strictEqual(rt.elements.onlineCreateSubmitButton.disabled, true);
    assert.strictEqual(rt.elements.onlineCreateSubmitButton.textContent, '作成中');

    rt.getSocketHandlers().roomCreated({ roomId: 'ROOM01', playerIndex: 0, reconnectToken: 'token-1' });

    assert.strictEqual(rt.elements.onlineCreateSubmitButton.disabled, false);
    assert.strictEqual(rt.elements.onlineCreateSubmitButton.textContent, '招待リンクを作る');
});

runTest('オンライン待機要求はtimeoutとdisconnectで操作可能に戻る', () => {
    const rt = loadOnlineRuntime();
    rt.document.getElementById('playerNameInput').value = 'Alice';
    rt.document.getElementById('onlineCpuSpeed').value = '1500';
    rt.showCreateRoom();
    const createTimer = rt.getTimeoutHandlers().find(entry => entry.ms === 15000);
    assert.ok(createTimer);
    createTimer.handler();
    assert.strictEqual(rt.getOnlineLobbyState().createPending, false);
    assert.strictEqual(rt.elements.onlineCreateSubmitButton.disabled, false);

    rt.document.getElementById('roomIdInput').value = 'ROOM01';
    rt.joinRoom();
    rt.joinRoom();
    assert.strictEqual(rt.getSocketEmits().filter(event => event.name === 'joinRoom').length, 1);
    assert.strictEqual(rt.elements.onlineJoinSubmitButton.disabled, true);
    rt.getSocketHandlers().disconnect();
    assert.strictEqual(rt.getOnlineLobbyState().joinPending, false);
    assert.strictEqual(rt.elements.onlineJoinSubmitButton.disabled, false);
});

runTest('roomCreated はゲーム開始前から再接続資格情報を保存する', () => {
    const rt = loadOnlineRuntime();
    rt.document.getElementById('playerNameInput').value = 'Alice';
    rt.document.getElementById('onlineCpuSpeed').value = '1500';
    rt.showCreateRoom();
    rt.getSocketHandlers().roomCreated({ roomId: 'ROOM01', playerIndex: 0, reconnectToken: 'token-1' });
    const session = JSON.parse(rt.localStorage.getItem('onlineSession'));
    assert.strictEqual(session.roomId, 'ROOM01');
    assert.strictEqual(session.playerName, 'Alice');
    assert.strictEqual(session.reconnectToken, 'token-1');
});

runTest('招待リンクのコピー失敗は再入室や新しいコピーの後に手動欄を開かない', async () => {
    const rt = loadOnlineRuntime();
    const panel = rt.document.getElementById('onlineWaitingPanel');
    let field;
    let reject;
    rt.navigator = { clipboard: { writeText: () => new Promise((resolve, fail) => { reject = fail; }) } };
    rt.window.location = { origin: 'https://example.test', pathname: '/' };
    panel.querySelector = selector => selector === '.room-invite-fallback' ? field : null;
    const makeField = roomId => ({
        dataset: { roomId }, value: '', hidden: true,
        focus() { this.focused = true; }, select() { this.selected = true; },
    });
    for (const change of ['other-room', 'same-room', 'session', 'started', 'copy', 'none']) {
        rt.setOnlineState({ myRoomId: 'ROOM01', reconnectToken: 'first', isOnlineGame: false });
        field = makeField('ROOM01');
        const pending = rt.copyOnlineRoomId('ROOM01', true);
        const fail = reject;
        if (change === 'other-room') field = makeField('ROOM02');
        if (change === 'same-room') field = makeField('ROOM01');
        if (change === 'session') rt.setOnlineState({ reconnectToken: 'second' });
        if (change === 'started') rt.setOnlineState({ isOnlineGame: true });
        if (change === 'copy') {
            const write = rt.navigator.clipboard.writeText;
            rt.navigator.clipboard.writeText = async () => {};
            await rt.copyOnlineRoomId('ROOM01', true);
            rt.navigator.clipboard.writeText = write;
        }
        fail(new Error('コピーできません'));
        await pending;
        const current = change === 'none';
        assert.strictEqual(field.hidden, !current, change);
        assert.strictEqual(field.value, current ? 'https://example.test/?room=ROOM01' : '', change);
        assert.strictEqual(Boolean(field.focused && field.selected), current, change);
    }
});

function prepareLobbyRemoval() {
    const notices = [];
    const rt = loadOnlineRuntime({ onNotice: message => notices.push(message) });
    rt.document.getElementById('playerNameInput').value = 'Alice';
    rt.showCreateRoom();
    const handlers = rt.getSocketHandlers();
    const room = { roomId: 'ROOM01', hostPlayerIndex: 0, playerIndex: 0, reconnectToken: 'token' };
    handlers.roomCreated(room);
    const update = (name = 'Bob', participantId = 'p2') => handlers.playerList(['Alice', name, 'CPU（普通）', '待機中...'], {
        hostPlayerIndex: 0,
        participants: [
            { index: 0, name: 'Alice', ready: true, connected: true },
            { index: 1, name, ready: false, connected: false, participantId },
        ],
    });
    return { rt, handlers, room, update, notices };
}

runTest('待機室から外す確認は実行内容を示し決定前には送信しない', () => {
    const { rt, update } = prepareLobbyRemoval();
    assert.strictEqual(rt.removeOnlineLobbyPlayer(1), false);
    update('Bob', null);
    assert.strictEqual(rt.removeOnlineLobbyPlayer(1), false);
    update('<Bob>');
    const before = rt.getSocketEmits().length;
    for (const index of [0, 2, 3, -1, '1']) assert.strictEqual(rt.removeOnlineLobbyPlayer(index), false);
    assert.strictEqual(rt.removeOnlineLobbyPlayer(1), true);
    const confirmation = rt.getConfirmRequests().at(-1);
    assert.strictEqual(confirmation.message, '2席目の「<Bob>」を待機室から外しますか？');
    assert.deepStrictEqual({ ...confirmation.options }, { okLabel: '待機室から外す', intent: 'delete' });
    assert.strictEqual(rt.getSocketEmits().length, before);
    confirmation.onOk();
    assert.strictEqual(rt.getSocketEmits().at(-1).name, 'removeWaitingPlayer');
    assert.deepStrictEqual({ ...rt.getSocketEmits().at(-1).payload }, { roomId: 'ROOM01', playerIndex: 1, participantId: 'p2' });
});

runTest('待機室の同じ席が同名で更新されても確認をやり直し、新しい相手だけを外せる', () => {
    const { rt, update, notices } = prepareLobbyRemoval();
    update();
    for (const name of ['Bob', 'Carol']) {
        assert.strictEqual(rt.removeOnlineLobbyPlayer(1), true);
        const pending = rt.getConfirmRequests().at(-1);
        update(name);
        assert.strictEqual(pending.onOk(), false);
        assert.match(notices.pop(), /参加者を確認して、もう一度/);
        assert.ok(!rt.getSocketEmits().some(event => event.name === 'removeWaitingPlayer'));
    }
    assert.strictEqual(rt.removeOnlineLobbyPlayer(1), true);
    const current = rt.getConfirmRequests().at(-1);
    assert.match(current.message, /「Carol」/);
    current.onOk();
    assert.strictEqual(rt.getSocketEmits().filter(event => event.name === 'removeWaitingPlayer').length, 1);
});

runTest('待機室の接続・権限変更や対局開始後に古い除外確認を送信しない', () => {
    const { rt, handlers, room, update, notices } = prepareLobbyRemoval();
    const socket = rt.getOnlineState().socket;
    const original = rt.onlineSessionSnapshot();
    for (const change of [
        () => rt.setOnlineState({ myRoomId: 'ROOM02' }),
        () => rt.setOnlineState({ reconnectToken: 'other' }),
        () => rt.setOnlineState({ socket: { ...socket } }),
        () => { socket.connected = false; },
        () => rt.setOnlineState({ isRoomHost: false }),
        () => rt.setOnlineState({ isOnlineGame: true }),
        () => handlers.roomJoined(room),
        () => { handlers.disconnect(); rt.setOnlineState({ isReconnectingOnline: false }); },
    ]) {
        rt.setOnlineState(original);
        socket.connected = true;
        update();
        assert.strictEqual(rt.removeOnlineLobbyPlayer(1), true);
        const pending = rt.getConfirmRequests().at(-1);
        change();
        assert.strictEqual(pending.onOk(), false);
        assert.match(notices.pop(), /もう一度/);
        assert.ok(!rt.getSocketEmits().some(event => event.name === 'removeWaitingPlayer'));
    }
});

runTest('待機室退出は確認後にsocketと資格情報を片付けroom IDを再参加欄へ残す', () => {
    const rt = loadOnlineRuntime();
    rt.document.getElementById('playerNameInput').value = 'Alice';
    rt.document.getElementById('onlineCpuSpeed').value = '1500';
    rt.showCreateRoom();
    rt.getSocketHandlers().roomCreated({ roomId: 'ROOM01', playerIndex: 0, reconnectToken: 'token-1' });

    assert.strictEqual(rt.leaveOnlineLobby(), true);
    const confirmation = rt.getConfirmRequests().at(-1);
    assert.match(confirmation.message, /待機室から退出/);
    assert.deepStrictEqual({ ...confirmation.options }, { okLabel: '退出する', intent: 'delete' });
    confirmation.onOk();

    assert.ok(rt.getSocketEmits().some(entry => entry.name === 'leaveWaitingRoom' &&
        entry.payload.roomId === 'ROOM01'));
    assert.strictEqual(rt.getSocketDisconnected(), true);
    assert.strictEqual(rt.getOnlineState().socket, null);
    assert.strictEqual(rt.localStorage.getItem('onlineSession'), null);
    assert.strictEqual(rt.document.getElementById('roomIdInput').value, 'ROOM01');
    assert.strictEqual(rt.document.getElementById('roomIdInput').focused, true);
    assert.deepStrictEqual({ ...rt.document.getElementById('roomIdInput').focusOptions }, { preventScroll: true });
    assert.match(rt.elements.onlineStatus.textContent, /再参加する場合は「参加する」/);
});

runTest('待機室退出の拒否・無応答・期限後の成功は復帰情報を削除しない', () => {
    for (const timeout of [false, true]) {
        const leave = prepareLobbyLeave();
        const panel = leave.runtime.document.getElementById('onlineWaitingPanel');
        const controls = panel.innerHTML;
        assert.match(controls, /leaveOnlineLobby/);
        leave.confirm();
        assert.strictEqual(leave.runtime.leaveOnlineLobby(), false);
        const timer = leave.runtime.getTimeoutHandlers().find(entry => entry.ms === 1000);
        if (timeout) timer.handler();
        else leave.callbacks[0](false);
        leave.callbacks[0](true);
        leave.assertPreserved();
        assert.match(leave.runtime.elements.onlineStatus.textContent, /退出を確認できません/);
        assert.strictEqual(panel.innerHTML, controls);
        assert.strictEqual(leave.runtime.leaveOnlineLobby(), true);
        leave.runtime.getConfirmRequests().at(-1).onOk();
        assert.ok(Number.isSafeInteger(leave.requests[0]));
        assert.strictEqual(leave.requests[1], leave.requests[0]);
        leave.callbacks[0](true);
        leave.assertPreserved();
        leave.callbacks[1](true);
        assert.strictEqual(leave.runtime.localStorage.getItem('onlineSession'), null);
        assert.strictEqual(leave.runtime.getSocketDisconnected(), true);
    }
});

runTest('待機室退出は確認中の開始や切断後に送信しない', () => {
    for (const change of [
        leave => leave.runtime.setOnlineState({ isOnlineGame: true }),
        leave => leave.runtime.setOnlineState({ socket: null }),
        leave => { leave.socket.connected = false; },
    ]) {
        const leave = prepareLobbyLeave();
        change(leave);
        leave.confirm();
        assert.strictEqual(leave.callbacks.length, 0);
        assert.ok(!leave.runtime.getTimeoutHandlers().some(entry => entry.ms === 1000));
        leave.assertPreserved();
    }
});

runTest('待機室退出の応答は対戦開始や別セッションに作用しない', () => {
    for (const change of [{ isOnlineGame: true }, { socket: {} }, { myRoomId: 'ROOM02' },
        { myOriginalPlayerIndex: 1 }, { reconnectToken: 'token-2' }]) {
        const leave = prepareLobbyLeave();
        leave.confirm();
        leave.runtime.setOnlineState(change);
        leave.callbacks[0](true);
        leave.assertPreserved();
        assert.strictEqual(leave.runtime.getOnlineState().socket, change.socket || leave.socket);
    }
});

runTest('待機室退出はゲーム開始後とroom identityなしでは実行しない', () => {
    const rt = loadOnlineRuntime();
    assert.strictEqual(rt.leaveOnlineLobby(), false);
    rt.setOnlineState({ isOnlineGame: true, myRoomId: 'ROOM01' });
    assert.strictEqual(rt.leaveOnlineLobby(), false);
    assert.strictEqual(rt.getConfirmRequests().length, 0);
});

runTest('所属中の作成・他室参加を拒否し、本人とホストの権限を維持して退出後だけ参加する', () => {
    for (const host of [true, false]) {
        const rt = loadOnlineRuntime();
        rt.document.getElementById('playerNameInput').value = 'Alice';
        rt.document.getElementById('roomIdInput').value = 'ROOM01';
        if (host) rt.showCreateRoom();
        else rt.joinRoom();
        rt.getSocketHandlers()[host ? 'roomCreated' : 'roomJoined']({
            roomId: 'ROOM01', playerIndex: host ? 0 : 1, hostPlayerIndex: 0, reconnectToken: 'first',
        });
        const saved = rt.localStorage.getItem('onlineSession');
        const entries = () => rt.getSocketEmits().filter(event => ['createRoom', 'joinRoom'].includes(event.name));
        rt.document.getElementById('playerNameInput').value = 'Bob';
        rt.document.getElementById('roomIdInput').value = 'ROOM02';
        rt.joinRoom();
        rt.showCreateRoom();
        rt.emitCreateRoom('Bob');
        assert.strictEqual(entries().length, 1);
        assert.strictEqual(rt.onlineSessionSnapshot().myPlayerName, 'Alice');
        assert.strictEqual(rt.onlineSessionSnapshot().myRoomId, 'ROOM01');
        assert.strictEqual(rt.getOnlineState().isRoomHost, host);
        assert.strictEqual(rt.localStorage.getItem('onlineSession'), saved);
        assert.strictEqual(rt.changeOnlineLobbySlots(1), host);
        const players = [{ index: 0, name: 'Alice', ready: true, connected: true }];
        const update = () => rt.getSocketHandlers().playerList(['Alice', '待機中...'], {
            hostPlayerIndex: 0, participants: players, setupSummary: { playerSlots: ['人間', '人間'] },
        });
        assert.strictEqual(rt.startOnlineLobbyNow(), false);
        update();
        assert.strictEqual(rt.startOnlineLobbyNow(), host);
        if (host) {
            const pending = rt.getConfirmRequests().at(-1);
            assert.deepStrictEqual({ ...pending.options }, { okLabel: 'CPUを加えて開始', intent: 'start' });
            assert.strictEqual(rt.setOnlineLobbyReady(false), true);
            pending.onOk();
            assert.strictEqual(rt.startOnlineLobbyNow(), false);
            update();
            assert.strictEqual(rt.startOnlineLobbyNow(), true);
            const first = rt.getConfirmRequests().at(-1);
            players[0].ready = false;
            update();
            first.onOk();
            assert.strictEqual(rt.startOnlineLobbyNow(), false);
            players[0].ready = true;
            update();
            assert.strictEqual(rt.startOnlineLobbyNow(), true);
        }
        if (host) {
            rt.getConfirmRequests().at(-1).onOk();
            assert.deepStrictEqual(Array.from(rt.getSocketEmits()).filter(event => event.name === 'manageWaitingRoom')
                .map(event => event.payload.action), ['slots', 'start']);
        }
        rt.leaveOnlineLobby();
        rt.getConfirmRequests().at(-1).onOk();
        rt.document.getElementById('roomIdInput').value = 'ROOM02';
        rt.joinRoom();
        assert.strictEqual(entries().at(-1).payload.roomId, 'ROOM02');
    }
});

runTest('送信済みの応答待ちに別要求を送らず、期限後の遅延成功でも後続のタイマーを残さない', () => {
    const rt = loadOnlineRuntime();
    rt.document.getElementById('playerNameInput').value = 'Alice';
    rt.document.getElementById('roomIdInput').value = 'ROOM02';
    rt.showCreateRoom();
    rt.joinRoom();
    assert.strictEqual(rt.getSocketEmits().some(event => event.name === 'joinRoom'), false);
    rt.getTimeoutHandlers().find(entry => entry.ms === 15000).handler();
    rt.document.getElementById('playerNameInput').value = 'Bob';
    rt.joinRoom();
    assert.strictEqual(rt.getOnlineLobbyState().joinPending, true);
    const lateTimer = rt.getTimeoutHandlers().filter(entry => entry.ms === 15000).at(-1);
    rt.getSocketHandlers().roomCreated({
        roomId: 'ROOM01', playerIndex: 0, playerName: 'Alice', hostPlayerIndex: 0, reconnectToken: 'first',
    });
    assert.strictEqual(rt.onlineSessionSnapshot().myPlayerName, 'Alice');
    assert.strictEqual(JSON.parse(rt.localStorage.getItem('onlineSession')).playerName, 'Alice');
    assert.strictEqual(rt.getOnlineLobbyState().joinPending, false);
    lateTimer.handler();
    rt.handleAppError('ルームが見つかりません');
    assert.strictEqual(rt.changeOnlineLobbySlots(1), true);
    assert.match(rt.document.getElementById('onlineWaitingPanel').innerHTML, /leaveOnlineLobby/);
});

runTest('参加の遅延成功は再試行で変更した名前ではなく確定した席の名前で復帰情報を保存する', () => {
    const rt = loadOnlineRuntime();
    const input = rt.document.getElementById('playerNameInput');
    input.value = 'Alice';
    rt.document.getElementById('roomIdInput').value = 'ROOM01';
    rt.joinRoom();
    rt.getTimeoutHandlers().find(entry => entry.ms === 15000).handler();
    input.value = 'Bob';
    rt.showCreateRoom();
    rt.getSocketHandlers().roomJoined({
        roomId: 'ROOM01', playerIndex: 1, playerName: 'Alice', hostPlayerIndex: 0, reconnectToken: 'first',
    });
    const saved = JSON.parse(rt.localStorage.getItem('onlineSession'));
    assert.strictEqual(saved.playerName, 'Alice');
    assert.strictEqual(saved.roomId, 'ROOM01');
    assert.strictEqual(rt.onlineSessionSnapshot().isRoomHost, false);
    assert.strictEqual(rt.getOnlineLobbyState().createPending, false);
});

runTest('joinRoom は createRoom 失敗後に残った host 状態を落とす', () => {
    const rt = loadOnlineRuntime();
    rt.document.getElementById('playerNameInput').value = 'Bob';
    rt.document.getElementById('roomIdInput').value = 'room01';
    rt.setOnlineState({ isRoomHost: true });

    rt.joinRoom();

    assert.strictEqual(rt.getOnlineState().isRoomHost, false);
    const emitted = rt.getSocketEmits().pop();
    assert.strictEqual(emitted.name, 'joinRoom');
    assert.strictEqual(emitted.payload.roomId, 'ROOM01');
});

runTest('待機室で参加枠変更や開始が拒否されても管理・準備・退出操作が残る', () => {
    const rt = loadOnlineRuntime();
    rt.setOnlineState({ myRoomId: 'ROOM01', isRoomHost: true, isOnlineGame: false, isReconnectingOnline: false });
    const panel = rt.document.getElementById('onlineWaitingPanel');
    const controls = '<button>−</button><button>準備</button><button>退出</button>';
    panel.innerHTML = controls;
    for (const message of ['参加枠を変更できません', '全員が準備完了になるまで開始できません']) {
        rt.handleAppError(message);
        assert.strictEqual(rt.elements.onlineStatus.textContent, `❌ ${message}`);
        assert.strictEqual(panel.innerHTML, controls);
    }
});
