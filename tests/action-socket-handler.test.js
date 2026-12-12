const assert = require('assert');
const {
    buildAcceptedActionEntry,
    registerActionSocketHandler,
} = require('../server/actionSocketHandler');
const { runTest } = require('./helpers/test-utils');

function createSubject(overrides = {}) {
    const handlers = {};
    const emitted = [];
    const broadcast = [];
    const calls = [];
    const room = {
        started: true,
        actionLog: [],
        canonicalMirror: { lastUndoState: null },
        lastUndoState: { stale: true },
    };
    const mirror = { game: {}, shopStock: {}, lastUndoState: null };
    const socket = {
        roomId: 'ROOM1',
        playerIndex: 0,
        on(event, handler) { handlers[event] = handler; },
        emit(event, payload) { emitted.push({ event, payload }); },
        to(roomId) {
            return { emit(event, payload) { broadcast.push({ roomId, event, payload }); } };
        },
    };
    const dependencies = Object.assign({
        requirePlainSocketPayload() { calls.push('plain'); return true; },
        rooms: { ROOM1: room },
        isActiveRoomSocket() { calls.push('active'); return true; },
        emitAppError(_socket, message) { emitted.push({ event: 'appError', payload: message }); },
        normalizeClientActionId(value) { calls.push('normalize-id'); return value; },
        findAcceptedClientAction() { calls.push('dedupe'); return null; },
        validateGameAction() { calls.push('validate'); return { ok: true, mirror, data: { raw: true } }; },
        canonicalizeActionData() { calls.push('canonicalize'); return { canonical: true }; },
        planNextRoomActionSeq() { calls.push('seq-plan'); return 4; },
        commitRoomActionSeq(targetRoom, seq) {
            calls.push('seq-commit');
            targetRoom.actionSeq = seq;
            return true;
        },
        gameSchemaShadow: {
            prepare() { calls.push('shadow-prepare'); return { before: true }; },
            compare() { calls.push('shadow-compare'); return { status: 'matched' }; },
        },
        buildRestoreActionAudit() { calls.push('audit'); return null; },
        applyAcceptedActionToRoomCanonicalMirror() { calls.push('apply'); return true; },
        resetRoomCanonicalMirror() { calls.push('mirror-reset'); },
        rememberAcceptedClientAction() { calls.push('remember'); },
        compactRoomActionLog() { calls.push('compact'); },
        attachCompactedRestoreSnapshotToAction() { calls.push('snapshot'); },
        markRoomCanonicalMirrorCurrent() { calls.push('mark'); },
        persistRoomCanonicalState() { calls.push('persist'); },
        now() { return 1234; },
    }, overrides);
    registerActionSocketHandler(socket, dependencies);
    return { handlers, emitted, broadcast, calls, room, mirror, socket };
}

runTest('accepted action entryは通常dataとUndo正本を同じwire形へ整形する', () => {
    assert.deepStrictEqual(buildAcceptedActionEntry({
        action: 'nextTurn',
        canonicalData: { canonical: true },
        undoState: { ignored: true },
        playerIndex: 2,
        seq: 7,
        clientActionId: 'client-7',
    }), {
        action: 'nextTurn',
        data: { canonical: true },
        playerIndex: 2,
        seq: 7,
        clientActionId: 'client-7',
    });
    assert.deepStrictEqual(buildAcceptedActionEntry({
        action: 'undoBuild',
        canonicalData: { ignored: true },
        undoState: { restored: true },
        playerIndex: 1,
        seq: 8,
        clientActionId: '',
    }), {
        action: 'undoBuild',
        data: { state: { restored: true } },
        playerIndex: 1,
        seq: 8,
    });
});

runTest('action socket handlerは受理処理とACK/broadcast順を維持する', () => {
    const subject = createSubject();
    subject.handlers.gameAction({ action: 'nextTurn', data: { raw: true }, clientActionId: 'client-1' });

    const entry = {
        action: 'nextTurn',
        data: { canonical: true },
        playerIndex: 0,
        seq: 4,
        clientActionId: 'client-1',
    };
    assert.deepStrictEqual(subject.room.actionLog, [entry]);
    assert.strictEqual(subject.room.lastTouchedAt, 1234);
    assert.deepStrictEqual(subject.broadcast, [{ roomId: 'ROOM1', event: 'gameAction', payload: entry }]);
    assert.deepStrictEqual(subject.emitted, [{ event: 'actionAccepted', payload: entry }]);
    assert.deepStrictEqual(subject.calls, [
        'plain', 'active', 'normalize-id', 'dedupe', 'validate', 'canonicalize', 'seq-plan',
        'shadow-prepare', 'audit', 'apply', 'seq-commit', 'shadow-compare', 'remember', 'compact',
        'snapshot', 'mark', 'persist',
    ]);
});

runTest('action socket handlerはauthoritative persistence失敗でroomを止めACK/broadcastしない', () => {
    const subject = createSubject({
        persistRoomCanonicalState() {
            subject.calls.push('persist');
            subject.room.canonicalStateUnavailable = true;
            return { ok: false, errorCode: 'CANONICAL_STATE_UNAVAILABLE' };
        },
    });
    subject.handlers.gameAction({ action: 'nextTurn', data: {}, clientActionId: 'disk-failure' });
    assert.deepStrictEqual(subject.broadcast, []);
    assert.deepStrictEqual(subject.emitted, [{ event: 'appError', payload: 'CANONICAL_STATE_UNAVAILABLE' }]);
    assert.strictEqual(subject.room.canonicalStateUnavailable, true);
    assert.strictEqual(subject.calls.at(-1), 'persist');

    subject.handlers.gameAction({ action: 'nextTurn', data: {}, clientActionId: 'later-action' });
    assert.strictEqual(subject.emitted.at(-1).payload, 'CANONICAL_STATE_UNAVAILABLE');
    assert.strictEqual(subject.broadcast.length, 0);
});

runTest('action socket handlerはmirror適用拒否・例外でsequenceとUndoを変更しない', () => {
    for (const mode of ['false', 'throw']) {
        const previousUndo = { stale: true };
        const subject = createSubject({
            applyAcceptedActionToRoomCanonicalMirror() {
                subject.calls.push('apply');
                if (mode === 'throw') throw new Error('apply failed');
                return false;
            },
            logError() {},
        });
        subject.room.actionSeq = 3;
        subject.room.gameStartPayload = { actionSeq: 3 };
        subject.room.lastUndoState = previousUndo;
        subject.handlers.gameAction({ action: 'buildCard', data: {}, clientActionId: `failed-${mode}` });
        assert.strictEqual(subject.room.actionSeq, 3, mode);
        assert.strictEqual(subject.room.gameStartPayload.actionSeq, 3, mode);
        assert.strictEqual(subject.room.lastUndoState, previousUndo, mode);
        assert.deepStrictEqual(subject.room.actionLog, [], mode);
        assert.strictEqual(subject.calls.includes('seq-commit'), false, mode);
        assert.strictEqual(subject.calls.includes('mirror-reset'), true, mode);
        assert.strictEqual(subject.emitted.some(item => item.event === 'actionAccepted'), false, mode);
    }
});

runTest('action socket handlerは既受理client actionを再実行せずACKする', () => {
    const accepted = { action: 'nextTurn', seq: 3 };
    const subject = createSubject({
        findAcceptedClientAction() { subject.calls.push('dedupe'); return accepted; },
    });
    subject.handlers.gameAction({ action: 'nextTurn', data: {}, clientActionId: 'client-1' });

    assert.deepStrictEqual(subject.emitted, [{ event: 'actionAccepted', payload: accepted }]);
    assert.deepStrictEqual(subject.broadcast, []);
    assert.deepStrictEqual(subject.calls, ['plain', 'active', 'normalize-id', 'dedupe']);
});

runTest('action socket handlerは削除済みroomへ即ROOM_NOT_FOUNDを返す', () => {
    const missing = createSubject({ rooms: {} });
    missing.handlers.gameAction({ action: 'nextTurn', data: {} });
    assert.deepStrictEqual(missing.emitted, [{ event: 'appError', payload: 'ROOM_NOT_FOUND' }]);
    assert.deepStrictEqual(missing.calls, ['plain']);
});

runTest('action socket handlerはvalidation例外を既存appErrorへ変換する', () => {
    const logged = [];
    const subject = createSubject({
        validateGameAction() { throw new Error('broken'); },
        logError(...args) { logged.push(args); },
    });
    subject.handlers.gameAction({ action: 'nextTurn', data: {} });

    assert.strictEqual(logged.length, 1);
    assert.deepStrictEqual(subject.emitted, [{ event: 'appError', payload: '無効な操作です' }]);
    assert.deepStrictEqual(subject.broadcast, []);
});

runTest('action socket handlerはwire decode拒否をvalidation前にfail closedにする', () => {
    const subject = createSubject({
        decodeGameSchemaAction() { return { ok: false, reason: 'codec-rejected' }; },
    });
    subject.handlers.gameAction({ schemaVersion: 1, action: 'nextTurn', data: {} });

    assert.deepStrictEqual(subject.emitted, [{ event: 'appError', payload: '無効な操作です' }]);
    assert.deepStrictEqual(subject.broadcast, []);
    assert.deepStrictEqual(subject.calls, ['plain', 'active']);
});

runTest('action socket handlerはparity一致時だけpure transition snapshotを採用する', () => {
    const adopted = [];
    const subject = createSubject({
        gameEngineAuthority: {
            enabled: true,
            select(transition, report) {
                subject.calls.push('authority-select');
                assert.deepStrictEqual(transition, { before: true });
                assert.deepStrictEqual(report, { status: 'matched' });
                return { authority: 'pure-transition', reason: '' };
            },
        },
        adoptTransitionSnapshotToRoomMirror(room, transition) {
            subject.calls.push('authority-adopt');
            adopted.push({ room, transition });
            room.canonicalMirror = { lastUndoState: { pure: true } };
            return true;
        },
    });
    subject.handlers.gameAction({ action: 'nextTurn', data: {}, clientActionId: 'pure-1' });

    assert.strictEqual(adopted.length, 1);
    assert.deepStrictEqual(subject.room.lastGameEngineAuthority, {
        authority: 'pure-transition',
        reason: '',
    });
    assert.deepStrictEqual(subject.room.lastUndoState, { pure: true });
    assert.ok(subject.calls.indexOf('shadow-compare') < subject.calls.indexOf('authority-select'));
    assert.ok(subject.calls.indexOf('authority-select') < subject.calls.indexOf('authority-adopt'));
    assert.ok(subject.calls.indexOf('authority-adopt') < subject.calls.indexOf('remember'));
});

runTest('action socket handlerはpure snapshot採用失敗時にmutable結果で継続する', () => {
    const warnings = [];
    const subject = createSubject({
        gameEngineAuthority: {
            enabled: true,
            select() { return { authority: 'pure-transition', reason: '' }; },
        },
        adoptTransitionSnapshotToRoomMirror() { return false; },
        logWarn(...args) { warnings.push(args); },
    });
    subject.handlers.gameAction({ action: 'nextTurn', data: {}, clientActionId: 'pure-fallback-1' });

    assert.deepStrictEqual(subject.room.lastGameEngineAuthority, {
        authority: 'mutable',
        reason: 'adoption-failed',
    });
    assert.strictEqual(warnings.some(args => args[0] === 'pure game engine authority fallback'), true);
    assert.strictEqual(subject.emitted.some(item => item.event === 'actionAccepted'), true);
    assert.strictEqual(subject.broadcast.some(item => item.event === 'gameAction'), true);
});

runTest('応援は参加中の席からだけシャッフル順で送信し古い世代と連打を除外する', () => {
    const { handlers, room, socket } = createSubject();
    room.gameStartPayload = { playerOrder: [1, 0] };
    room.gameGeneration = 2;
    const deliveries = [];
    const sink = target => ({ emit: (event, data) => deliveries.push({ target, event, data }) });
    socket.to = id => ({ volatile: sink(id) });
    socket.volatile = sink('self');
    const payload = { roomId: 'ROOM1', generation: 2, kind: 'wow' };
    const before = JSON.stringify(room);
    for (const change of [{ roomId: 'OTHER' }, { generation: 1 }, { kind: 'free text' }]) {
        handlers.tableReaction({ ...payload, ...change });
    }
    handlers.tableReaction({ ...payload, seat: 0, name: 'fake' });
    handlers.tableReaction(payload);
    assert.deepStrictEqual(deliveries, ['ROOM1', 'self'].map(target =>
        ({ target, event: 'tableReaction', data: { ...payload, seat: 1 } })));
    assert.strictEqual(JSON.stringify(room), before);
    const stale = createSubject({ isActiveRoomSocket: () => false });
    stale.handlers.tableReaction({ ...payload, generation: 0 });
    assert.deepStrictEqual(stale.broadcast, []);
});
