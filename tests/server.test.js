const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'transport',
    'reporting-endpoints',
    'notifications',
    'lobby',
    'session-lifecycle',
    'action-protocol',
    'phase-gates',
    'action-payloads',
    'canonical-mirror',
    'snapshot-validation',
]);
