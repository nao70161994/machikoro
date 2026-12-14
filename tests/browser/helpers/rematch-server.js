'use strict';

// Keep the fixed first roll inside this test process. A one gives every
// starting wheat field a coin, so the active player can build the station.
const crypto = require('node:crypto');
const randomInt = crypto.randomInt;
crypto.randomInt = (...args) => args.length === 2 && args[0] === 1 && args[1] === 7
    ? 1 : randomInt(...args);
const { __io, __rooms } = require('../../../server');
const { serializeGameState } = require('../../../js/gameSnapshot');
const server = __io.httpServer;
process.on('message', roomId => {
    const room = __rooms[roomId];
    const mirror = room?.canonicalMirror;
    if (!mirror) return process.send(null);
    const { log, reviewSummary, ...state } = serializeGameState(mirror.game, mirror.shopStock);
    process.send({ state, seq: room.canonicalMirrorActionSeq });
});
server.listen(Number(process.argv[2] || 0), '127.0.0.1', () => process.send(server.address().port));
process.on('disconnect', () => process.exit(0));
