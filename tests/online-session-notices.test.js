'use strict';

const assert = require('assert');
const { runTest } = require('./helpers/test-utils');
const OnlineSessionNotices = require('../js/onlineSessionNotices');

function createHarness() {
    const calls = [];
    const session = {
        socket: {}, myRoomId: 'ROOM01', myOriginalPlayerIndex: 1, isOnlineGame: true, gameGeneration: 2,
    };
    const state = { restoring: false, writable: true };
    const record = name => (...args) => { calls.push([name, ...args]); };
    const notices = OnlineSessionNotices.createRuntime({
        socket: session.socket,
        getSession: () => session,
        getGame: () => ({ players: [{ name: 'Bob' }] }),
        queueDuringRestore: (type, payload) => {
            if (state.restoring) calls.push(['queued', type, payload]);
            return state.restoring;
        },
        persistRestoreIdentity: record('persist'),
        applyHostChange: record('host'),
        setRematchIdentity: record('identity'),
        saveSession: () => {
            calls.push(['save']);
            return state.writable;
        },
        render: record('render'),
        systemLog: record('log'),
        receiveReaction: record('reaction'),
        setRematchStatus: record('status'),
    });
    return { notices, session, state, calls };
}

runTest('復元中の通知は再生時の世代で判断し署名とhashをそのまま渡す', () => {
    const { notices, calls, session, state } = createHarness();
    const payload = {
        playerIndex: 1, newHostPlayerIndex: 1, gameGeneration: 3,
        snapshotSeq: 17, restoreAudit: { signed: true }, reconnectTokenHashes: ['a', 'b'],
    };
    state.restoring = true;
    notices.playerRejoined(payload);
    notices.hostChanged(payload);
    assert.deepStrictEqual(calls.map(entry => entry.slice(0, 2)), [
        ['queued', 'playerRejoined'], ['queued', 'hostChanged'],
    ]);
    state.restoring = false;
    session.gameGeneration = 3;
    for (const [, event, notice] of calls.splice(0)) notices[event](notice);
    assert.deepStrictEqual(calls, [['persist', payload], ['render'], ['host', payload]]);
});

runTest('世代省略の復帰は通知のみで旧形式のホスト移譲も許可する', () => {
    const { notices, calls } = createHarness();
    notices.playerRejoined({ playerIndex: 0, playerName: 'Bob' });
    notices.hostChanged({ newHostPlayerIndex: 1 });
    assert.deepStrictEqual(calls, [
        ['log', '🔌 Bobが再接続しました'], ['render'], ['host', { newHostPlayerIndex: 1 }],
    ]);
});

runTest('再戦は原席・部屋・世代を照合し保存成功後にだけACKする', () => {
    const { notices, calls, state } = createHarness();
    const payload = { playerIndex: 1, roomId: 'ROOM01', gameGeneration: 2, reconnectToken: 'next' };
    const acknowledge = () => calls.push(['ack']);
    for (const change of [
        { playerIndex: 0 }, { roomId: 'ROOM02' }, { gameGeneration: 1 },
        { gameGeneration: undefined }, { reconnectToken: '' },
    ]) notices.rematchIdentity({ ...payload, ...change }, acknowledge);
    assert.deepStrictEqual(calls, []);
    state.writable = false;
    notices.rematchIdentity(payload, acknowledge);
    state.writable = true;
    notices.rematchIdentity(payload, acknowledge);
    assert.deepStrictEqual(calls, [
        ['identity', 'next', 2], ['save'], ['identity', 'next', 2], ['save'], ['ack'],
    ]);
});

runTest('別世代の署名通知と交換済みsocketの遅延通知を反映しない', () => {
    const { notices, calls, session } = createHarness();
    const payload = {
        roomId: 'ROOM01', playerIndex: 1, generation: 2, gameGeneration: 2,
        seat: 0, kind: 'clap', reconnectToken: 'late',
    };
    for (const event of ['playerRejoined', 'hostChanged']) {
        notices[event]({ ...payload, gameGeneration: 1 });
        notices[event]({ ...payload, roomId: 'ROOM02' });
    }
    assert.deepStrictEqual(calls, []);
    notices.tableReaction(payload);
    assert.deepStrictEqual(calls.splice(0), [['reaction', 'clap', 0, 'Bob']]);
    session.socket = {};
    for (const handler of Object.values(notices)) handler(payload);
    assert.deepStrictEqual(calls, []);
});

runTest('再戦投票の期限と終了理由を表示し、旧接続からの通知を無視する', () => {
    const { ONLINE_REMATCH_TIMEOUT_MS } = require('../server/onlineRematchRuntime');
    const { session, notices, calls } = createHarness();
    notices.rematchStatus({ state: 'voting', votes: 1, required: 4 });
    const [, text, voting] = calls.pop();
    assert.ok(text.includes('1/4') && text.includes(`提案から${ONLINE_REMATCH_TIMEOUT_MS / 1000}秒`));
    assert.strictEqual(voting, true);
    for (const [reason, pattern] of [
        ['timeout', /時間切れ/], ['player-disconnected', /接続/],
        ['rejected', /見送り/], ['start-failed', /開始できません/], ['other', /成立しません/],
    ]) {
        notices.rematchStatus({ state: 'cancelled', reason });
        const [, message, active] = calls.pop();
        assert.match(message, pattern);
        assert.strictEqual(active, false);
    }
    session.socket = {};
    notices.rematchStatus({ state: 'voting', votes: 2, required: 4 });
    assert.deepStrictEqual(calls, []);
});
