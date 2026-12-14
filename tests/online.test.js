const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'state-ownership',
    'connection-protocol',
    'lobby',
    'game-start',
    'action-replay',
    'action-delivery',
    'room-storage',
    'snapshots',
    'restore-and-rematch',
    'reconnect-errors',
]);
