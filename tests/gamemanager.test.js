const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'actions-logs',
    'cards',
    'choices',
    'closures',
    'construction',
    'dice',
    'income',
    'pending',
    'transfers',
]);
