const assert = require('assert');
const GameActionContract = require('../js/actionContract');
const { OnlineRestoreRank } = require('../js/onlineRestoreRank');
const { runTest } = require('./helpers/test-utils');

const ACTIONS = Object.freeze({
    rollDice: Object.freeze({}),
    nextTurn: Object.freeze({}),
});

runTest('online restore rank はserver actionSeqの既存max計算を維持する', () => {
    assert.strictEqual(OnlineRestoreRank.serverActionSeq(
        { actionSeq: 4 },
        { actionSeq: 8 },
        [{ seq: 3 }, { seq: 12 }, { seq: '99' }]
    ), 12);
    assert.strictEqual(OnlineRestoreRank.serverActionSeq(null, null, null), 0);
});

runTest('online restore rank は既知actionだけをsnapshot進捗へ加算する', () => {
    const actionLog = [
        { action: 'rollDice', seq: 1000 },
        { action: 'unknown', seq: 1001 },
        { action: 'nextTurn' },
        null,
    ];

    assert.strictEqual(OnlineRestoreRank.isRankAction(actionLog[0], ACTIONS), true);
    assert.strictEqual(OnlineRestoreRank.isRankAction(actionLog[1], ACTIONS), false);
    assert.strictEqual(OnlineRestoreRank.isRankAction(actionLog[0], null), false);
    assert.strictEqual(OnlineRestoreRank.replaySeq({ actionSeq: 7 }, actionLog, ACTIONS), 9);
});

runTest('復元順位はサーバーとクライアントで操作定義の所有キーだけを数える', () => {
    const { restorePayloadRankDetails, canReplaceRestoredRoom } = require('../server/restoreRank');
    const start = { hostPlayerIndex: 0, hostEpoch: 1, actionSeq: 999 };
    const snapshot = { actionSeq: 5 };
    const room = { restored: true, hostPlayerIndex: 0, gameStartPayload: start, stateSnapshot: snapshot };
    const invalid = ['unknown', 'toString', 'constructor', '__proto__', ['rollDice']].map(action => ({ action }));
    const known = Object.keys(GameActionContract.registry).map(action => ({ action }));
    for (const actions of [[], known]) {
        const log = [...invalid, ...actions];
        const server = restorePayloadRankDetails(start, snapshot, log);
        const client = OnlineRestoreRank.build(start, snapshot, log, GameActionContract.registry);
        assert.strictEqual(server.replayedActionCount, actions.length);
        assert.strictEqual(server.actionSeq, 5 + actions.length);
        assert.strictEqual(client.actionSeq, server.actionSeq);
        assert.strictEqual(canReplaceRestoredRoom(room, 0, start, snapshot, log), actions.length > 0);
    }
    const custom = Object.assign(Object.create(ACTIONS), { customAction: {} });
    assert.strictEqual(OnlineRestoreRank.replaySeq(snapshot, [
        { action: 'rollDice' }, { action: 'customAction' },
    ], custom), 6);
    assert.strictEqual(OnlineRestoreRank.isRankAction({ action: 'rollDice' }, custom), false);
    assert.strictEqual(OnlineRestoreRank.isRankAction({ action: 'customAction' }, custom), true);
});

runTest('online restore rank はhostEpochとreplay可能進捗だけで順位を作る', () => {
    assert.deepStrictEqual(OnlineRestoreRank.build(
        { hostEpoch: 3, actionSeq: 9999 },
        { actionSeq: 5 },
        [{ action: 'rollDice', seq: 100 }],
        ACTIONS
    ), {
        gameGeneration: 0,
        hostEpoch: 3,
        actionSeq: 6,
    });
    assert.deepStrictEqual(OnlineRestoreRank.build(null, null, null, ACTIONS), {
        gameGeneration: 0,
        hostEpoch: 0,
        actionSeq: 0,
    });
});

runTest('online restore rank はmetadataをnonnegative safe integerへ制限する', () => {
    const invalidValues = [-1, Number.MAX_SAFE_INTEGER + 1, Number.MAX_VALUE];
    for (const value of invalidValues) {
        assert.strictEqual(OnlineRestoreRank.serverActionSeq(
            { actionSeq: value },
            { actionSeq: value },
            [{ seq: value }]
        ), 0);
        assert.deepStrictEqual(OnlineRestoreRank.build(
            { hostEpoch: value },
            { actionSeq: value },
            [],
            ACTIONS
        ), { gameGeneration: 0, hostEpoch: 0, actionSeq: 0 });
    }
    assert.deepStrictEqual(OnlineRestoreRank.build(
        { hostEpoch: Number.MAX_SAFE_INTEGER },
        { actionSeq: Number.MAX_SAFE_INTEGER },
        [{ action: 'nextTurn' }],
        ACTIONS
    ), {
        gameGeneration: 0,
        hostEpoch: Number.MAX_SAFE_INTEGER,
        actionSeq: Number.MAX_SAFE_INTEGER,
    });
});

runTest('online restore rank はepoch優先・同epoch進捗優先の比較を維持する', () => {
    assert.strictEqual(OnlineRestoreRank.isNewer(
        { hostEpoch: 2, actionSeq: 0 },
        { hostEpoch: 1, actionSeq: 100 },
    ), true);
    assert.strictEqual(OnlineRestoreRank.isNewer(
        { hostEpoch: 2, actionSeq: 11 },
        { hostEpoch: 2, actionSeq: 10 },
    ), true);
    assert.strictEqual(OnlineRestoreRank.isNewer(
        { hostEpoch: 2, actionSeq: 10 },
        { hostEpoch: 2, actionSeq: 10 },
    ), false);
});


runTest('online restore rank は元host bundle再提示のauthority順をpureに固定する', () => {
    const reasons = OnlineRestoreRank.localHostRestoreOfferReasons;
    const originalBundle = { gameStartPayload: { hostPlayerIndex: 0 } };
    const otherBundle = { gameStartPayload: { hostPlayerIndex: 1 } };
    const cases = [
        {
            name: 'bundleなし', bundle: null, original: 0, serverHost: 0,
            localRank: { hostEpoch: 3, actionSeq: 9 },
            serverRank: { hostEpoch: 2, actionSeq: 8 },
            expected: { offer: false, bundle: null, reason: reasons.NOT_ORIGINAL_HOST_BUNDLE },
        },
        {
            name: '別host bundle', bundle: otherBundle, original: 0, serverHost: 0,
            localRank: { hostEpoch: 3, actionSeq: 9 },
            serverRank: { hostEpoch: 2, actionSeq: 8 },
            expected: { offer: false, bundle: null, reason: reasons.NOT_ORIGINAL_HOST_BUNDLE },
        },
        {
            name: 'server現host優先', bundle: originalBundle, original: 0, serverHost: 1,
            localRank: { hostEpoch: 2, actionSeq: 99 },
            serverRank: { hostEpoch: 2, actionSeq: 8 },
            expected: { offer: false, bundle: null, reason: reasons.SERVER_HOST_AUTHORITY },
        },
        {
            name: '同rank', bundle: originalBundle, original: 0, serverHost: 0,
            localRank: { hostEpoch: 2, actionSeq: 8 },
            serverRank: { hostEpoch: 2, actionSeq: 8 },
            expected: { offer: false, bundle: null, reason: reasons.NOT_NEWER },
        },
        {
            name: '現hostかつ新しい進捗', bundle: originalBundle, original: 0, serverHost: 0,
            localRank: { hostEpoch: 2, actionSeq: 9 },
            serverRank: { hostEpoch: 2, actionSeq: 8 },
            expected: { offer: true, bundle: originalBundle, reason: reasons.OFFER_NEWER_BUNDLE },
        },
        {
            name: '新epochでも現host本人以外は提案しない', bundle: originalBundle, original: 0, serverHost: 1,
            localRank: { hostEpoch: 3, actionSeq: 1 },
            serverRank: { hostEpoch: 2, actionSeq: 99 },
            expected: { offer: false, bundle: null, reason: reasons.SERVER_HOST_AUTHORITY },
        },
    ];
    for (const testCase of cases) {
        const plan = OnlineRestoreRank.planLocalHostRestoreOffer(
            testCase.bundle,
            testCase.original,
            testCase.serverHost,
            testCase.localRank,
            testCase.serverRank
        );
        assert.deepStrictEqual(plan, testCase.expected, testCase.name);
        assert.strictEqual(Object.isFrozen(plan), true, testCase.name);
    }
});

runTest('online restore rank local host offer authorityは完全一致時だけpure planを選ぶ', () => {
    const bundle = { gameStartPayload: { hostPlayerIndex: 0 } };
    const localRank = { hostEpoch: 2, actionSeq: 9 };
    const serverRank = { hostEpoch: 2, actionSeq: 8 };
    const legacy = Object.freeze({
        offer: true,
        bundle,
        reason: 'offer-newer-bundle',
    });
    const disabled = OnlineRestoreRank.selectLocalHostRestoreOfferPlan(
        bundle, 0, 0, localRank, serverRank, legacy
    );
    assert.strictEqual(disabled.source, 'legacy');
    assert.strictEqual(disabled.plan, legacy);
    const enabled = OnlineRestoreRank.selectLocalHostRestoreOfferPlan(
        bundle, 0, 0, localRank, serverRank, legacy, { authorityEnabled: true }
    );
    assert.strictEqual(enabled.source, 'pure-plan');
    assert.strictEqual(enabled.matched, true);
    assert.strictEqual(enabled.plan.bundle, bundle);
    const mismatch = Object.freeze({ offer: false, bundle: null, reason: 'not-newer' });
    const fallback = OnlineRestoreRank.selectLocalHostRestoreOfferPlan(
        bundle, 0, 0, localRank, serverRank, mismatch, { authorityEnabled: true }
    );
    assert.strictEqual(fallback.source, 'legacy-fallback');
    assert.strictEqual(fallback.matched, false);
    assert.strictEqual(fallback.plan, mismatch);
    assert.strictEqual(fallback.fallbackReason, 'local-host-restore-offer-plan-mismatch');
});

runTest('既存の試合を別世代の復元候補で置き換えず同世代の進行だけを比較する', () => {
    const { isIncomingRestoreNewer, canReplaceRestoredRoom } = require('../server/restoreRank');
    const gameStartPayload = { hostPlayerIndex: 0, gameGeneration: 1 };
    const room = { restored: true, hostPlayerIndex: 0, gameStartPayload, actionLog: [] };
    const serverRank = OnlineRestoreRank.build(gameStartPayload, null, [], ACTIONS);
    const log = [{ action: 'rollDice' }];
    for (const gameGeneration of [undefined, 0, 1, 2]) {
        const candidate = { hostPlayerIndex: 0, gameGeneration, hostEpoch: 3 };
        const localRank = OnlineRestoreRank.build(candidate, null, log, ACTIONS);
        assert.strictEqual(OnlineRestoreRank.isNewer(localRank, serverRank), gameGeneration === 1);
        assert.strictEqual(isIncomingRestoreNewer(room, candidate, null, log), gameGeneration === 1);
        assert.strictEqual(canReplaceRestoredRoom(room, 0, candidate, null, log), gameGeneration === 1);
    }
});
