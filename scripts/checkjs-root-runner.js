'use strict';

const path = require('path');
const ts = require('typescript');

const REPO_ROOT = path.join(__dirname, '..');
const BASE_CONFIG = path.join(REPO_ROOT, 'tsconfig.checkjs.json');
const MAIN_CONFIG = path.join(REPO_ROOT, 'tsconfig.checkjs-main.json');
const baseOnly = new Set(['js/appShell.js', 'types/checkjs-app-shell-globals.d.ts']
    .map(file => path.join(REPO_ROOT, file)));
const { separateBrowserRoots } = require('./module-files');

function readConfig(configPath) {
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    if (read.error) return { errors: [read.error], fileNames: [], options: {} };
    const parsed = ts.parseJsonConfigFileContent(
        read.config,
        ts.sys,
        path.dirname(configPath),
        undefined,
        configPath
    );
    return { errors: parsed.errors, fileNames: parsed.fileNames, options: parsed.options };
}

function rootConfig(name, base = readConfig(BASE_CONFIG)) {
    if (!separateBrowserRoots.includes(name)) throw new Error('Unknown checkJs root: ' + name);
    const shared = base.fileNames.filter(file => !baseOnly.has(file));
    const root = name === 'main' ? readConfig(MAIN_CONFIG) : {
        fileNames: [`types/checkjs-${name}-globals.d.ts`, `js/${name}.js`].map(file => path.join(REPO_ROOT, file)),
        options: base.options,
        errors: [],
    };
    return {
        fileNames: [...new Set([...shared, ...root.fileNames])],
        options: root.options,
        errors: [...base.errors, ...root.errors],
    };
}

function checkRoot(name, base) {
    const { fileNames, options, errors } = rootConfig(name, base);
    const diagnostics = errors.length ? errors :
        ts.getPreEmitDiagnostics(ts.createProgram({ rootNames: fileNames, options }));
    if (diagnostics.length) {
        process.stderr.write(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
            getCanonicalFileName: file => file,
            getCurrentDirectory: () => REPO_ROOT,
            getNewLine: () => ts.sys.newLine,
        }));
        return 1;
    }
    process.stdout.write(`checkJs ${name} composition-root project passed\n`);
    return 0;
}

if (require.main === module) {
    const base = readConfig(BASE_CONFIG);
    for (const name of separateBrowserRoots) {
        if (checkRoot(name, base)) process.exitCode = 1;
    }
}

module.exports = Object.freeze({
    checkCompositionRoot: () => checkRoot('main'),
    checkOnlineCompositionRoot: () => checkRoot('online'),
    checkStorageCompositionRoot: () => checkRoot('storage'),
    checkUiCompositionRoot: () => checkRoot('ui'),
    readConfig,
    rootConfig,
});
