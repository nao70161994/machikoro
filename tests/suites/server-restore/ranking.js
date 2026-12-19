require('../../helpers/restore-test-env');
const assert = require('assert');
const {
    loadGameRuntime,
    restorePayloadRank,
    restorePayloadRankDetails,
    isRestoreRankAction,
    handleRecreateRoom,
    __rooms,
} = require('../../../server');
const { makeSeqRankUsesMaxFieldsFixture } = require('../../helpers/online-restore-fixtures');
const { runTest, signedRestorePayload, makeSnapshot } = require('../../helpers/server-runtime');

runTest('restorePayloadRank は共通fixtureの最大 actionSeq を復元rankに使う', () => {
    const fixture = makeSeqRankUsesMaxFieldsFixture();

    assert.deepStrictEqual(
        restorePayloadRank(
            Object.assign({}, fixture.gameStartPayload),
            makeSnapshot(fixture.stateSnapshotOverrides),
            fixture.actionLog
        ),
        fixture.expectedRank
    );
});

runTest('restorePayloadRankDetails はrankの内訳とreplay済みaction数を返す', () => {
    const details = restorePayloadRankDetails(
        { hostEpoch: 2, actionSeq: 8 },
        { actionSeq: 10 },
        [{ action: 'nextTurn', seq: 999 }, { action: 'nextTurn', seq: 12 }]
    );

    assert.deepStrictEqual(details, {
        hostEpoch: 2,
        actionSeq: 12,
        gameStartSeq: 8,
        snapshotSeq: 10,
        logSeq: 12,
        replayedActionSeq: 12,
        replayedActionCount: 2,
        source: 'actionLog',
    });
});

runTest('restorePayloadRank は actionLog の巨大seqではなくreplay可能件数でrankする', () => {
    assert.deepStrictEqual(
        restorePayloadRank(
            { hostEpoch: 2, actionSeq: 999999 },
            { actionSeq: 4 },
            [{ action: 'nextTurn', data: {}, playerIndex: 0, seq: 999999 }]
        ),
        { hostEpoch: 2, actionSeq: 5 }
    );
});

runTest('restorePayloadRank はunsafe・負数metadataをrankへ取り込まずsafe上限を保持する', () => {
    assert.deepStrictEqual(restorePayloadRank(
        { hostEpoch: Number.MAX_VALUE, actionSeq: Number.MAX_SAFE_INTEGER + 1 },
        { actionSeq: -1 },
        []
    ), { hostEpoch: 0, actionSeq: 0 });
    assert.deepStrictEqual(restorePayloadRank(
        { hostEpoch: Number.MAX_SAFE_INTEGER, actionSeq: Number.MAX_SAFE_INTEGER },
        { actionSeq: Number.MAX_SAFE_INTEGER },
        [{ action: 'nextTurn' }]
    ), { hostEpoch: Number.MAX_SAFE_INTEGER, actionSeq: Number.MAX_SAFE_INTEGER });
});

runTest('restorePayloadRank は未知actionをreplay可能件数に含めない', () => {
    const details = restorePayloadRankDetails(
        { hostEpoch: 1, actionSeq: 20 },
        { actionSeq: 4 },
        [
            { action: 'unknownAction', data: {}, playerIndex: 0, seq: 5 },
            { action: 'nextTurn', data: {}, playerIndex: 0, seq: 6 },
        ]
    );

    assert.strictEqual(details.replayedActionCount, 1);
    assert.strictEqual(details.actionSeq, 5);
});

runTest('restorePayloadRank action allowlist は GAME_ACTION_REGISTRY と同期する', () => {
    const runtime = loadGameRuntime();
    const actions = Object.keys(runtime.GAME_ACTION_REGISTRY || {});
    assert.ok(actions.length > 0);
    for (const action of actions) {
        assert.strictEqual(isRestoreRankAction({ action }), true, action);
    }
    assert.strictEqual(isRestoreRankAction({ action: 'unknownAction' }), false);
});

runTest('handleRecreateRoom は共通fixtureの最大 actionSeq を復元rankに使う', () => {
    const fixture = makeSeqRankUsesMaxFieldsFixture();
    const emitted = [];
    const joined = [];
    const oldPayload = Object.assign({}, fixture.gameStartPayload, {
        hostEpoch: fixture.expectedRank.hostEpoch,
        actionSeq: fixture.expectedRank.actionSeq - 1,
    });
    __rooms.RESTORE_SEQ_FIXTURE = {
        started: true,
        restored: true,
        hostPlayerIndex: fixture.playerIndex,
        hostEpoch: oldPayload.hostEpoch,
        actionSeq: oldPayload.actionSeq,
        players: [
            {
                id: 'socket-alice-old',
                index: fixture.playerIndex,
                name: fixture.playerName,
                reconnectTokenHash: fixture.gameStartPayload.reconnectTokenHashes[fixture.playerIndex],
            },
        ],
        playerSettings: oldPayload.playerSettings,
        maxPlayers: oldPayload.playerNames.length,
        gameStartPayload: oldPayload,
        stateSnapshot: makeSnapshot({ actionSeq: oldPayload.actionSeq }),
        actionLog: [],
    };
    const socket = {
        id: 'socket-alice-new',
        emit(name, payload) { emitted.push({ name, payload }); },
        join(roomId) { joined.push(roomId); },
    };

    try {
        handleRecreateRoom(socket, signedRestorePayload({
            roomId: 'RESTORE_SEQ_FIXTURE',
            gameStartPayload: Object.assign({}, fixture.gameStartPayload),
            stateSnapshot: makeSnapshot(fixture.stateSnapshotOverrides),
            actionLog: fixture.actionLog,
            playerIndex: fixture.playerIndex,
            playerName: fixture.playerName,
            reconnectToken: fixture.reconnectToken,
        }));

        assert.deepStrictEqual(joined, ['RESTORE_SEQ_FIXTURE']);
        assert.strictEqual(__rooms.RESTORE_SEQ_FIXTURE.hostEpoch, fixture.expectedRank.hostEpoch);
        assert.strictEqual(__rooms.RESTORE_SEQ_FIXTURE.actionSeq, fixture.expectedRank.actionSeq);
        assert.strictEqual(__rooms.RESTORE_SEQ_FIXTURE.stateSnapshot.actionSeq, fixture.expectedRank.actionSeq);
        assert.strictEqual(emitted[0].payload.gameStartPayload.actionSeq, fixture.expectedRank.actionSeq);
    } finally {
        delete __rooms.RESTORE_SEQ_FIXTURE;
    }
});
