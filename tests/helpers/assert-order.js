'use strict';

const assert = require('node:assert/strict');

// Compare first occurrences in both rendered text and recorded event arrays.
function assertOrder(source, ...items) {
    let previous = -1;
    for (const item of items) {
        const index = source.indexOf(item);
        assert.ok(index >= 0, `Missing item: ${item}`);
        assert.ok(index > previous, `Expected order: ${items.join(' → ')}`);
        previous = index;
    }
}

module.exports = { assertOrder };
