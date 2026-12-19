const fs = require('fs');
const path = require('path');

// Project shared sunset/plaza selectors onto sunset for the existing CSS contracts.
function readSunsetStyles() {
    return fs.readFileSync(path.join(__dirname, '../..', 'style.css'), 'utf8')
        .replaceAll('html:is([data-design="sunset"], [data-design="plaza"])', 'html[data-design="sunset"]');
}

module.exports = { readSunsetStyles };
