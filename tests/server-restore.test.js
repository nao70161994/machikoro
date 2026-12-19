const { runSuite } = require('./helpers/test-suite');

runSuite(__filename, [
    'admission',
    'signatures',
    'action-replay',
    'participants',
    'hostless',
    'room-replacement',
    'ranking',
    'compaction',
]);
