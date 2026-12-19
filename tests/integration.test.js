const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'game-lifecycle',
    'turn-focus',
    'build-recovery',
    'market-controls',
    'watchdog',
    'modal-locks',
    'action-contracts',
    'online-session',
    'client-reporting',
]);
