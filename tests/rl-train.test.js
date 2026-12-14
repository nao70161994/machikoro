const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'checkpoints',
    'configuration',
    'curriculum',
    'environment',
    'evaluation',
    'metrics',
    'opponents-traces',
    'rewards',
    'training',
]);
