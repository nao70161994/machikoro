const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'board',
    'dice',
    'expert',
    'income',
    'landmarks',
    'lookahead',
    'purchases',
    'special-cards',
    'strong',
]);
