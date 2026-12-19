'use strict';

const fs = require('node:fs');
const path = require('node:path');

function validateTopics(suite, topics, files) {
    const pending = new Set(files.filter(file => file.endsWith('.js')));
    for (const topic of topics) {
        if (!pending.delete(topic + '.js')) {
            throw new Error(`${suite}: missing or duplicate topic ${topic}`);
        }
    }
    if (pending.size) throw new Error(`${suite}: unlisted topics ${[...pending].join(', ')}`);
}

// Keep each CLI entry point and its test groups intact. Topics run in explicit order.
function runSuite(entry, topics) {
    const suite = path.basename(entry, '.test.js');
    const directory = path.join(__dirname, '..', 'suites', suite);
    validateTopics(suite, topics, fs.readdirSync(directory));
    for (const topic of topics) require(path.join(directory, topic + '.js'));
    if (process.exitCode) throw new Error(`${suite}テストで失敗が発生しました`);
}

module.exports = { runSuite, validateTopics };
