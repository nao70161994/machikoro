'use strict';

const fs = require('fs');
const path = require('path');
const { browserMaintenanceFiles, serverMaintenanceFiles } = require('./module-files');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const write = process.argv.includes('--write');

function sync(file, expected) {
    if (read(file) === expected) return;
    if (write) {
        fs.writeFileSync(path.join(root, file), expected);
    } else {
        console.error(file + ' is out of date. Run npm run sync:assets');
        process.exitCode = 1;
    }
}

// index.html owns execution order. Only the JS entries in the SW are generated.
const scripts = Array.from(read('index.html').matchAll(/<script\b[^>]*\bsrc=["']\/?(js\/[^"'?]+\.js)["']/g),
    match => match[1]);
if (scripts.slice().sort().join('\n') !== browserMaintenanceFiles.join('\n')) {
    throw new Error('index.html must reference every js/ module exactly once');
}
const sw = read('sw.js');
const begin = '  // BEGIN GENERATED CLIENT SCRIPTS\n';
const end = '  // END GENERATED CLIENT SCRIPTS';
const start = sw.indexOf(begin);
const stop = sw.indexOf(end);
if (start < 0 || stop <= start || start !== sw.lastIndexOf(begin) || stop !== sw.lastIndexOf(end)) {
    throw new Error('Missing or duplicate Service Worker script markers');
}
const assets = scripts.map(file => "  '/" + file + "',\n").join('');
sync('sw.js', sw.slice(0, start + begin.length) + assets + sw.slice(stop));

// The four composition roots use separate checkJs contexts.
const separate = new Set(['js/main.js', 'js/storage.js', 'js/ui.js', 'js/online.js',
    'scripts/report-action-contract.js', 'scripts/checkjs-root-runner.js']);
const config = JSON.parse(read('tsconfig.checkjs.json'));
config.files = [
    ...config.files.filter(file => file.endsWith('.d.ts')),
    ...scripts, ...serverMaintenanceFiles,
].filter(file => !separate.has(file));
sync('tsconfig.checkjs.json', JSON.stringify(config, null, 2) + '\n');

const styles = fs.readdirSync(path.join(root, 'styles')).filter(file => file.endsWith('.css')).sort();
if (!styles.length) throw new Error('Missing stylesheet sources');
sync('style.css', styles.map(file => read('styles/' + file)).join('\n'));
