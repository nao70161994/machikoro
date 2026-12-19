'use strict';

const assert = require('assert');
const eslintConfig = require('../eslint.config');
const packageJson = require('../package.json');
const { runTest } = require('./helpers/test-utils');

runTest('maintenance lint script and scoped config contain the same file set', () => {
    const configuredFiles = eslintConfig
        .flatMap(entry => Array.isArray(entry.files) ? entry.files : [])
        .filter((file, index, files) => files.indexOf(file) === index)
        .slice()
        .sort();
    const command = packageJson.scripts['lint:maintenance'];
    assert.ok(command.startsWith('eslint '));
    const scriptedFiles = command.slice('eslint '.length).trim().split(/\s+/).flatMap(file => {
        if (file.endsWith('.js')) return [file];
        const directory = require('path').join(__dirname, '..', file);
        return require('fs').readdirSync(directory).filter(name => name.endsWith('.js')).map(name => file + '/' + name);
    }).sort();

    assert.deepStrictEqual(scriptedFiles, configuredFiles);
    assert.strictEqual(new Set(scriptedFiles).size, scriptedFiles.length);
    assert.ok(scriptedFiles.includes('js/snapshotInventoryValidation.js'));
    assert.ok(scriptedFiles.includes('js/marketSupply.js'));
    assert.ok(scriptedFiles.includes('js/onlineRestoreMetadata.js'));
    assert.ok(scriptedFiles.includes('server/socketOriginPolicy.js'));
    assert.ok(scriptedFiles.includes('server/rejoinAdmission.js'));
    assert.ok(scriptedFiles.includes('server/onlineRematchRuntime.js'));
});

runTest('maintenance lint keeps bug-detection rules enabled as errors', () => {
    const expectedRules = [
        'no-constant-binary-expression',
        'no-constant-condition',
        'no-dupe-keys',
        'no-duplicate-case',
        'no-duplicate-imports',
        'no-dupe-args',
        'no-fallthrough',
        'no-eval',
        'no-implied-eval',
        'no-async-promise-executor',
        'no-promise-executor-return',
        'no-throw-literal',
        'no-obj-calls',
        'no-loss-of-precision',
        'no-prototype-builtins',
        'no-new-func',
        'no-script-url',
        'no-sparse-arrays',
        'no-undef',
        'no-unreachable',
        'no-unsafe-optional-chaining',
        'no-unsafe-finally',
        'no-unexpected-multiline',
        'no-unreachable-loop',
        'require-atomic-updates',
        'valid-typeof',
    ].sort();
    for (const entry of eslintConfig) {
        assert.deepStrictEqual(Object.keys(entry.rules).sort(), expectedRules);
        for (const rule of expectedRules) {
            const value = entry.rules[rule];
            assert.ok(value === 'error' || Array.isArray(value) && value[0] === 'error', rule);
        }
    }
});

runTest('生成する配布資産はHTMLの読込順とCSSの番号順を保持する', () => {
    const fs = require('fs');
    const path = require('path');
    const root = path.resolve(__dirname, '..');
    const read = name => fs.readFileSync(path.join(root, name), 'utf8');
    const scripts = Array.from(read('index.html').matchAll(/<script src="(js\/[^"]+\.js)"/g), match => match[1]);
    const precached = Array.from(read('sw.js').matchAll(/^\s*'\/(js\/[^']+\.js)',/gm), match => match[1]);
    assert.deepStrictEqual(precached, scripts);
    assert.strictEqual(new Set(scripts).size, scripts.length);
    const styles = fs.readdirSync(path.join(root, 'styles')).filter(name => name.endsWith('.css')).sort();
    assert.ok(styles.length > 1);
    assert.ok(styles.every(name => /^\d{2}-/.test(name)));
    assert.ok(read('style.css') === styles.map(name => read('styles/' + name)).join('\n'));
    assert.ok(packageJson.scripts['test:static'].includes('node scripts/sync-assets.js'));
});

runTest('各画面の型宣言を対応するESLintのスコープだけに反映する', () => {
    const ts = require('typescript');
    const fs = require('fs');
    const path = require('path');
    const contracts = ['browser', 'app-shell', 'main', 'online', 'storage', 'ui'];
    const names = new Map();
    const scopes = new Map();
    for (const contract of contracts) {
        const file = path.join(__dirname, '..', 'types', `checkjs-${contract}-globals.d.ts`);
        const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
        const declared = new Set();
        for (const statement of source.statements) {
            if (ts.isVariableStatement(statement)) {
                for (const variable of statement.declarationList.declarations) declared.add(variable.name.text);
            } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
                declared.add(statement.name.text);
            }
        }
        const root = contract === 'app-shell' ? 'appShell' : contract;
        const config = contract === 'browser' ? eslintConfig.find(entry => entry.files.includes('js/Card.js'))
            : eslintConfig.find(entry => entry.files.length === 1 && entry.files[0] === `js/${root}.js`);
        const globals = config.languageOptions.globals;
        assert.ok(declared.size > 0);
        for (const name of declared) assert.strictEqual(globals[name], 'readonly', `${root} needs ${name}`);
        names.set(contract, declared);
        scopes.set(contract, globals);
    }
    for (const [contract, globals] of scopes) {
        for (const declared of names.values()) {
            for (const name of declared) {
                if (names.get(contract).has(name) || names.get('browser').has(name)) continue;
                assert.ok(!Object.hasOwn(globals, name), `${name} leaked to ${contract}`);
            }
        }
    }
});
