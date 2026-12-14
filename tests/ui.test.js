const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'runtime-controls',
    'modal-policy',
    'confirm-dialog',
    'turn-feedback',
    'pending-actions',
    'game-results',
    'card-selection',
    'market-handoff',
    'player-towns',
    'plaza-receipts',
]);
