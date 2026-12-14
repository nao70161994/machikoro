const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'runtime-status',
    'game-setup',
    'cpu-turns',
    'human-actions',
    'app-shell',
    'screen-layout',
    'release-guards',
    'public-pages',
    'ad-placement',
    'documentation',
]);
