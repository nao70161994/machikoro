'use strict';

const {
    buildRestoreSnapshotAudit,
    buildRestoreActionAudit,
    restoreSnapshotActionSeq,
    loadGameRuntime,
    serializeMirrorState,
    __rooms,
} = require('../../server');

function runTest(name, fn) {
    try {
        for (const roomId of Object.keys(__rooms)) delete __rooms[roomId];
        fn();
        console.log(`テスト成功: ${name}`);
    } catch (error) {
        console.error(`テスト失敗: ${name}`);
        console.error(error.stack);
        process.exitCode = 1;
    } finally {
        for (const roomId of Object.keys(__rooms)) delete __rooms[roomId];
    }
}

function makeRoom() {
    return {
        hostPlayerIndex: 0,
        started: true,
        playerSettings: [{ type: 'human' }, { type: 'human' }],
        gameStartPayload: {
            playerNames: ['A', 'B'],
            playerSettings: [{ type: 'human' }, { type: 'human' }],
            cpuSpeed: 1500,
            playerOrder: [0, 1],
            hostPlayerIndex: 0,
            enabledCards: ['麦畑', 'パン屋', 'カフェ', 'ビジネスセンター', '引越し屋'],
            enabledLandmarks: ['駅', 'ショッピングモール'],
        },
        actionLog: [],
        lastUndoState: null,
    };
}

function makeGame() {
    const runtime = loadGameRuntime();
    return {
        GameManager: runtime.GameManager,
        createCardByName: runtime.createCardByName,
    };
}

function makeRestoreAudit(roomId, gameStartPayload, stateSnapshot) {
    return buildRestoreSnapshotAudit(roomId, gameStartPayload, stateSnapshot, 1234567890);
}

function signRestoreActionLog(roomId, actionLog, stateSnapshot = null) {
    if (!Array.isArray(actionLog)) return actionLog;
    let nextSeq = restoreSnapshotActionSeq(stateSnapshot);
    return actionLog.map(entry => {
        if (!entry) return entry;
        const signed = Object.assign({}, entry);
        if (!Number.isInteger(signed.seq)) return signed;
        nextSeq = Math.max(nextSeq, signed.seq);
        if (signed.restoreActionAudit) return signed;
        const audit = buildRestoreActionAudit(roomId, signed, 1234567890);
        if (audit) signed.restoreActionAudit = audit;
        return signed;
    });
}

function signedRestorePayload(payload) {
    if (payload && payload.roomId && Array.isArray(payload.actionLog)) {
        payload.actionLog = signRestoreActionLog(payload.roomId, payload.actionLog, payload.stateSnapshot);
    }
    if (payload && payload.roomId && payload.gameStartPayload && payload.stateSnapshot && !payload.restoreAudit) {
        payload.restoreAudit = makeRestoreAudit(payload.roomId, payload.gameStartPayload, payload.stateSnapshot);
    }
    return payload;
}

function makeSnapshot(overrides = {}) {
    const runtime = loadGameRuntime();
    const game = new runtime.GameManager(2);
    game.players[0].name = 'A';
    game.players[1].name = 'B';
    return Object.assign(serializeMirrorState(game, { 麦畑: 6, パン屋: 0, カフェ: 0, ビジネスセンター: 0, 引越し屋: 0 }), overrides);
}

module.exports = {
    runTest,
    makeRoom,
    makeGame,
    makeRestoreAudit,
    signRestoreActionLog,
    signedRestorePayload,
    makeSnapshot,
};
