'use strict';

const fs = require('fs');
const path = require('path');
const { browserMaintenanceFiles, serverMaintenanceFiles } = require('./scripts/module-files');

const maintenanceRules = Object.freeze({
    'no-constant-condition': ['error', { checkLoops: false }],
    'no-constant-binary-expression': 'error',
    'no-duplicate-case': 'error',
    'no-dupe-args': 'error',
    'no-dupe-keys': 'error',
    'no-duplicate-imports': 'error',
    'no-eval': 'error',
    'no-implied-eval': 'error',
    'no-async-promise-executor': 'error',
    'no-promise-executor-return': 'error',
    'no-throw-literal': 'error',
    'no-obj-calls': 'error',
    'no-loss-of-precision': 'error',
    'no-prototype-builtins': 'error',
    'no-new-func': 'error',
    'no-undef': 'error',
    'no-sparse-arrays': 'error',
    'no-script-url': 'error',
    'no-unreachable': 'error',
    'no-unsafe-optional-chaining': 'error',
    'no-unsafe-finally': 'error',
    'no-unexpected-multiline': 'error',
    'no-unreachable-loop': 'error',
    'no-fallthrough': 'error',
    'require-atomic-updates': 'error',
    'valid-typeof': 'error',
});

// Classic scripts share the browser declarations. Each composition root adds
// only its own globals. Window properties and type aliases are not bare names.
function declaredGlobals(contract) {
    const file = path.join(__dirname, 'types', `checkjs-${contract}-globals.d.ts`);
    const declarations = fs.readFileSync(file, 'utf8');
    const names = declarations.matchAll(/^declare (?:var|const|let|function|class) ([$\w]+)/gm);
    return Object.fromEntries(Array.from(names, match => [match[1], 'readonly']));
}

// DOM APIs and names exported directly by checked classic scripts already
// have definitions in the type program. Keep their lint scope explicit.
const compositionRoots = {
    appShell: ['app-shell', []],
    main: ['main', [
        'Blob', 'DesignTheme', 'GAME_ACTIONS', 'LOG_TYPES', 'RLModelPortfolio',
        'URL', 'assignShopStockSnapshot', 'getShopStockCount', 'playSound',
        'rollRandomDie', 'setShopStockCount', 'showNotice', 'stopConfetti',
        'winSoundPlayed',
    ]],
    online: ['online', [
        'GAME_ACTION_REGISTRY', 'LOG_TYPES', 'RLModelPortfolio', 'assignShopStockSnapshot',
        'crypto', 'location', 'setShopStockCount', 'showNotice',
        'winSoundPlayed',
    ]],
    storage: ['storage', [
        'RLModelPortfolio', 'assignShopStockSnapshot', 'setMusicEnabled', 'setSoundEffectEnabled',
        'setSoundVolume', 'showNotice', 'stopConfetti', 'winSoundPlayed',
    ]],
    ui: ['ui', [
        'CARD_EFFECT_DESCRIPTIONS', 'File', 'LOG_TYPES', 'URL',
        'getShopStockCount', 'playSound', 'showNotice', 'startConfetti',
        'winSoundPlayed',
    ]],
};

module.exports = [
    {
        files: browserMaintenanceFiles,
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'script',
            globals: {
                ...declaredGlobals('browser'),
                AbortController: 'readonly',
                alert: 'readonly',
                clearTimeout: 'readonly',
                clearInterval: 'readonly',
                document: 'readonly',
                fetch: 'readonly',
                localStorage: 'readonly',
                navigator: 'readonly',
                performance: 'readonly',
                console: 'readonly',
                setInterval: 'readonly',
                setTimeout: 'readonly',
                module: 'readonly',
                require: 'readonly',
                window: 'readonly',
                CARD_CATEGORIES: 'readonly',
                CARD_EFFECTS: 'readonly',
                CARD_IDS: 'readonly',
                CARDS: 'readonly',
                CARD_CATEGORY_GROUPS: 'readonly',
                CARD_EFFECT_METADATA: 'readonly',
                CARD_ID_BY_NAME: 'readonly',
                CARD_NAME_BY_ID: 'readonly',
                getInitialCardStock: 'readonly',
                getCardActivationProfile: 'readonly',
                isCardInCategoryGroup: 'readonly',
                RLCPU: 'readonly',
                cloneCard: 'readonly',
                createCardByName: 'readonly',
                CPU: 'readonly',
                resolveCpuRuntimeConfig: 'readonly',
                GAME_PHASES: 'readonly',
                GameManager: 'readonly',
                LANDMARK_NAMES: 'readonly',
                Player: 'readonly',
            },
        },
        linterOptions: {
            reportUnusedDisableDirectives: 'error',
        },
        rules: maintenanceRules,
    },
    {
        files: serverMaintenanceFiles,
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'commonjs',
            globals: {
                Buffer: 'readonly',
                __dirname: 'readonly',
                clearTimeout: 'readonly',
                clearInterval: 'readonly',
                console: 'readonly',
                global: 'readonly',
                process: 'readonly',
                setTimeout: 'readonly',
                setInterval: 'readonly',
                URL: 'readonly',
                URLSearchParams: 'readonly',
            },
        },
        linterOptions: {
            reportUnusedDisableDirectives: 'error',
        },
        rules: maintenanceRules,
    },
    ...Object.entries(compositionRoots).map(([name, [contract, extras]]) => ({
        files: [`js/${name}.js`],
        languageOptions: {
            globals: {
                ...declaredGlobals(contract),
                ...Object.fromEntries(extras.map(key => [key, 'readonly'])),
            },
        },
        rules: maintenanceRules,
    })),
];
