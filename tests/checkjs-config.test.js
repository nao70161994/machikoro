'use strict';

const assert = require('assert');
const eslintConfig = require('../eslint.config');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const packageJson = require('../package.json');
const config = require('../tsconfig.checkjs.json');
const mainConfig = require('../tsconfig.checkjs-main.json');
const checkJsRootRunner = require('../scripts/checkjs-root-runner');
const { runTest } = require('./helpers/test-utils');

runTest('checkJs configは変換なしの限定JavaScript検査だけを有効にする', () => {
    assert.deepStrictEqual(config.compilerOptions, {
        allowJs: true,
        checkJs: true,
        noEmit: true,
        skipLibCheck: false,
        skipDefaultLibCheck: true,
        allowSyntheticDefaultImports: true,
        types: [],
        target: 'ES2022',
        module: 'CommonJS',
        lib: ['ES2022', 'DOM'],
    });
    assert.strictEqual(
        packageJson.scripts['test:types'],
        'tsc -p tsconfig.checkjs.json && node scripts/checkjs-root-runner.js'
    );
    assert.ok(packageJson.scripts['test:static'].includes('npm run test:types'));
});

runTest('checkJs configは段階的な検査対象だけを明示列挙する', () => {
    assert.strictEqual(config.files[0], 'types/checkjs-globals.d.ts');
    assert.strictEqual(new Set(config.files).size, config.files.length);
    for (const file of config.files) {
        assert.ok(fs.existsSync(path.join(__dirname, '..', file)), file);
    }
    for (const excluded of ['js/online.js', 'js/main.js', 'js/storage.js', 'js/ui.js']) {
        assert.ok(!config.files.includes(excluded), excluded);
    }
    assert.ok(config.files.includes('js/appShell.js'));
    assert.ok(config.files.includes('js/Card.js'));
    assert.ok(config.files.includes('js/marketSupply.js'));
    assert.ok(config.files.includes('server.js'));
    assert.ok(config.files.includes('js/Player.js'));
    assert.ok(config.files.includes('js/gameSelectionState.js'));
    assert.ok(config.files.includes('js/gameSetupState.js'));
    assert.ok(config.files.includes('js/gameRuntimeState.js'));
    assert.ok(config.files.includes('js/onlineRuntimeState.js'));
    assert.ok(config.files.includes('js/onlineComposition.js'));
    assert.ok(config.files.includes('js/localResumeEffects.js'));
    assert.ok(config.files.includes('js/localResumePreloadRuntime.js'));
    assert.ok(config.files.includes('js/uiLogHighlightEffects.js'));
    assert.ok(config.files.includes('js/onlineLobbySelectionRuntime.js'));
    assert.ok(config.files.includes('js/uiCardSelectEffects.js'));
    assert.ok(config.files.includes('js/onlineSetupState.js'));
    assert.ok(config.files.includes('js/GameManager.js'));
    assert.ok(config.files.includes('js/actionContract.js'));
    assert.ok(config.files.includes('js/actionUiRegistry.js'));
    assert.ok(config.files.includes('js/adSlots.js'));
    assert.ok(config.files.includes('js/audio.js'));
    assert.ok(config.files.includes('js/citySkyline.js'));
    assert.ok(config.files.includes('js/delayedHumanActionPolicy.js'));
    assert.ok(config.files.includes('js/uiEventDelegation.js'));
    assert.ok(config.files.includes('js/CPU.js'));
    assert.ok(config.files.includes('js/confetti.js'));
    assert.ok(config.files.includes('js/stats.js'));
    assert.ok(config.files.includes('js/RLModelPortfolio.js'));
    assert.ok(config.files.includes('js/RLCPU.js'));
    assert.ok(config.files.includes('js/gameSnapshot.js'));
    assert.ok(config.files.includes('js/localSaveRepository.js'));
    assert.ok(config.files.includes('js/localResumePolicy.js'));
    assert.ok(config.files.includes('js/gameEngine.js'));
    assert.ok(config.files.includes('js/cpuActionProposal.js'));
    assert.ok(config.files.includes('js/cpuBuildExecution.js'));
    assert.ok(config.files.includes('js/cpuBuildProposalCollector.js'));
    assert.ok(config.files.includes('js/cpuBuildStrategy.js'));
    assert.ok(config.files.includes('js/cpuBuildScoring.js'));
    assert.ok(config.files.includes('js/cpuChoiceScoring.js'));
    assert.ok(config.files.includes('js/cpuCardEvaluationRuntime.js'));
    assert.ok(config.files.includes('js/cpuStateEvaluationRuntime.js'));
    assert.ok(config.files.includes('js/cpuBuildPolicyRuntime.js'));
    assert.ok(config.files.includes('js/cpuEvaluation.js'));
    assert.ok(config.files.includes('js/cpuLegalMoves.js'));
    assert.ok(config.files.includes('js/cpuLookaheadRuntime.js'));
    assert.ok(config.files.includes('js/cpuProfile.js'));
    assert.ok(config.files.includes('js/cpuSimulation.js'));
    assert.ok(config.files.includes('js/cpuBusinessMoves.js'));
    assert.ok(config.files.includes('js/cpuBusinessDecisionRuntime.js'));
    assert.ok(config.files.includes('js/cpuDiagnostics.js'));
    assert.ok(config.files.includes('js/cpuEvaluationCache.js'));
    assert.ok(config.files.includes('js/cpuPendingResolution.js'));
    assert.ok(config.files.includes('js/cpuPendingDecision.js'));
    assert.ok(config.files.includes('js/cpuRollDecision.js'));
    assert.ok(config.files.includes('js/cpuTuning.js'));
    assert.ok(config.files.includes('js/savedGameValidation.js'));
    assert.ok(config.files.includes('js/snapshotInventoryValidation.js'));
    assert.ok(config.files.includes('js/onlineRestoreMetadata.js'));
    assert.ok(config.files.includes('js/uiBuildMenu.js'));
    assert.ok(config.files.includes('js/uiDiceDisplay.js'));
    assert.ok(config.files.includes('js/uiTurnAnnouncer.js'));
    assert.ok(config.files.includes('js/autoSkipPolicy.js'));
    assert.ok(config.files.includes('js/mainAutoSkipRuntime.js'));
    assert.ok(config.files.includes('js/uiModalPolicy.js'));
    assert.ok(config.files.includes('js/uiModalOpen.js'));
    assert.ok(config.files.includes('js/uiModalClose.js'));
    assert.ok(config.files.includes('js/uiWatchdog.js'));
    assert.ok(config.files.includes('js/uiWatchdogMonitor.js'));
    assert.ok(config.files.includes('js/clientStorage.js'));
    assert.ok(config.files.includes('js/clientReporting.js'));
    assert.ok(config.files.includes('js/pwaShell.js'));
    assert.ok(config.files.includes('js/appShellComposition.js'));
    assert.ok(config.files.includes('js/localPlayerSettings.js'));
    assert.ok(config.files.includes('js/pageActivationPolicy.js'));
    assert.ok(config.files.includes('js/onlineReconnectState.js'));
    assert.ok(config.files.includes('js/onlineRuntimeFlags.js'));
    assert.ok(config.files.includes('js/onlineDiagnosticState.js'));
    assert.ok(config.files.includes('js/onlineSchemaTransport.js'));
    assert.ok(config.files.includes('js/onlineRestoreQueueState.js'));
    assert.ok(config.files.includes('js/onlineRestoreLifecycleState.js'));
    assert.ok(config.files.includes('js/onlineReconnectCleanup.js'));
    assert.ok(config.files.includes('js/onlineReconnectRequest.js'));
    assert.ok(config.files.includes('js/onlineRestoreAbort.js'));
    assert.ok(config.files.includes('js/onlineActionTimeout.js'));
    assert.ok(config.files.includes('js/onlineDecodeFailure.js'));
    assert.ok(config.files.includes('js/onlineActionApplyFailure.js'));
    assert.ok(config.files.includes('js/onlineActionGap.js'));
    assert.ok(config.files.includes('js/onlineActionNoGame.js'));
    assert.ok(config.files.includes('js/onlineActionCommit.js'));
    assert.ok(config.files.includes('js/onlineSocketConnect.js'));
    assert.ok(config.files.includes('js/onlineSocketDisconnect.js'));
    assert.ok(config.files.includes('js/onlineHostChanged.js'));
    assert.ok(config.files.includes('js/onlineRejoinPersistence.js'));
    assert.ok(config.files.includes('js/onlinePendingOutboundState.js'));
    assert.ok(config.files.includes('js/onlinePendingResend.js'));
    assert.ok(config.files.includes('js/onlineRestoreReplay.js'));
    assert.ok(config.files.includes('js/onlineRestoreActivation.js'));
    assert.ok(config.files.includes('js/onlineActionSequence.js'));
    assert.ok(config.files.includes('js/onlineActionLog.js'));
    assert.ok(config.files.includes('js/onlineStorage.js'));
    assert.ok(config.files.includes('js/onlineRoomShare.js'));
    assert.ok(config.files.includes('js/onlineReadiness.js'));
    assert.ok(config.files.includes('js/retryTimer.js'));
    assert.ok(config.files.includes('js/socketIoDelivery.js'));
    assert.ok(config.files.includes('js/onlinePlayerSettings.js'));
    assert.ok(config.files.includes('js/uiPlayerCount.js'));
    assert.ok(config.files.includes('js/uiRangeControl.js'));
    assert.ok(config.files.includes('js/uiScreenFocus.js'));
    assert.ok(config.files.includes('server/canonicalStateStore.js'));
    assert.ok(config.files.includes('server/canonicalMirrorRuntime.js'));
    assert.ok(config.files.includes('server/runtimeLimits.js'));
    assert.ok(config.files.includes('server/gameRuntimeLoader.js'));
    assert.ok(config.files.includes('server/gameStartLifecycle.js'));
    assert.ok(config.files.includes('server/gameStartCoordinator.js'));
    assert.ok(config.files.includes('server/clientErrorReporting.js'));
    assert.ok(config.files.includes('server/actionAcceptance.js'));
    assert.ok(config.files.includes('server/actionValidationGateway.js'));
    assert.ok(config.files.includes('server/restoreAuditRuntime.js'));
    assert.ok(config.files.includes('server/restoreSnapshotAttachment.js'));
    assert.ok(config.files.includes('server/actionSocketHandler.js'));
    assert.ok(config.files.includes('server/disconnectSocketHandler.js'));
    assert.ok(config.files.includes('server/hostlessRestoreRuntime.js'));
    assert.ok(config.files.includes('server/rejoinSocketHandler.js'));
    assert.ok(config.files.includes('server/rejoinAdmission.js'));
    assert.ok(config.files.includes('server/onlineRematchRuntime.js'));
    assert.ok(config.files.includes('server/hostlessRestoreCandidate.js'));
    assert.ok(config.files.includes('server/roomLifecycle.js'));
    assert.ok(config.files.includes('server/roomSocketRuntime.js'));
    assert.ok(config.files.includes('server/mirrorReplay.js'));
    assert.ok(config.files.includes('server/restoreAuthorityPolicy.js'));
    assert.ok(config.files.includes('server/restoreAdmission.js'));
    assert.ok(config.files.includes('server/existingRoomRestoreRuntime.js'));
    assert.ok(config.files.includes('server/newRoomRestoreRuntime.js'));
    assert.ok(config.files.includes('server/restoreReplayAdmission.js'));
    assert.ok(config.files.includes('server/restoreValidation.js'));
    assert.ok(config.files.includes('server/reportingPolicy.js'));
    assert.ok(config.files.includes('server/reportingHttpRoutes.js'));
    assert.ok(config.files.includes('server/socketOriginPolicy.js'));
});

runTest('production JavaScriptはcomposition rootを含めて全件型検査する', () => {
    const productionFiles = execFileSync(
        'git',
        ['ls-files', 'js/*.js', 'server/*.js', 'server.js'],
        { cwd: path.join(__dirname, '..'), encoding: 'utf8' }
    ).trim().split(/\r?\n/).filter(Boolean);
    const excludedRoots = new Set();
    const lintOnlyRoots = new Set();
    const rootRunnerRoots = new Set(['js/main.js', 'js/online.js', 'js/storage.js', 'js/ui.js']);
    const lintFiles = new Set(eslintConfig.flatMap(entry => entry.files || []));
    const checkJsFiles = new Set([
        ...config.files,
        ...mainConfig.files,
        'js/ui.js',
        'js/storage.js',
        'js/online.js',
    ]);

    for (const file of productionFiles) {
        if (excludedRoots.has(file)) {
            assert.ok(!lintFiles.has(file), file);
            assert.ok(!checkJsFiles.has(file), file);
            continue;
        }
        assert.ok(lintFiles.has(file), 'ESLint missing: ' + file);
        if (lintOnlyRoots.has(file)) {
            assert.ok(!checkJsFiles.has(file), file);
        } else if (rootRunnerRoots.has(file)) {
            assert.ok(checkJsFiles.has(file), 'dedicated checkJs runner missing: ' + file);
        } else {
            assert.ok(checkJsFiles.has(file), 'checkJs missing: ' + file);
        }
    }
    assert.ok(lintFiles.has('js/online.js'));
    assert.ok(lintFiles.has('js/storage.js'));
    assert.ok(lintFiles.has('js/ui.js'));
});

runTest('checkJs対象はmaintenance lint対象からNode専用report scriptだけを除く', () => {
    const configuredLintFiles = eslintConfig
        .flatMap(entry => Array.isArray(entry.files) ? entry.files : []);
    assert.ok(configuredLintFiles.includes('scripts/report-action-contract.js'));
    const lintFiles = configuredLintFiles
        .filter(file => ![
            'scripts/report-action-contract.js',
            'scripts/checkjs-root-runner.js',
        ].includes(file))
        .filter((file, index, files) => files.indexOf(file) === index)
        .slice()
        .sort();
    const checkJsFiles = [...config.files, ...mainConfig.files, 'js/ui.js', 'js/storage.js', 'js/online.js']
        .filter(file => file.endsWith('.js'))
        .filter((file, index, files) => files.indexOf(file) === index)
        .slice()
        .sort();

    assert.deepStrictEqual(checkJsFiles, lintFiles);
    assert.ok(config.files.includes('js/crashScreen.js'));
    assert.ok(config.files.includes('js/crashScreenEffects.js'));
    assert.ok(config.files.includes('scripts/check-static-files.js'));
});

runTest('main composition root専用checkJsはappShell globalsとの宣言衝突を避けて有効にする', () => {
    assert.ok(mainConfig.files.includes('js/main.js'));
    assert.ok(mainConfig.files.includes('types/checkjs-main-globals.d.ts'));
    assert.ok(!mainConfig.files.includes('js/appShell.js'));
    assert.ok(checkJsRootRunner);
    assert.ok(checkJsRootRunner.readConfig);
    assert.ok(checkJsRootRunner.checkCompositionRoot);
    assert.ok(checkJsRootRunner.checkUiCompositionRoot);
    assert.ok(checkJsRootRunner.checkStorageCompositionRoot);
    assert.ok(checkJsRootRunner.checkOnlineCompositionRoot);
    const declarations = fs.readFileSync(
        path.join(__dirname, '..', 'types/checkjs-main-globals.d.ts'),
        'utf8'
    );
    for (const boundary of ['GameRuntimeState: typeof import(', 'UiGameStatusView: typeof import(',
        'getOnlineActionFlightState: (() => { inFlight?: boolean']) {
        assert.ok(declarations.includes(boundary), boundary);
    }
});

runTest('checkJs各ルートが個別の型宣言を検査し、他画面の宣言を取り込まない', () => {
    const roots = ['main', 'storage', 'online', 'ui'];
    const base = checkJsRootRunner.readConfig(path.resolve(__dirname, '..', 'tsconfig.checkjs.json'));
    for (const name of roots) {
        const root = checkJsRootRunner.rootConfig(name, base);
        assert.deepStrictEqual(root.errors, []);
        assert.strictEqual(root.options.skipLibCheck, false);
        const files = new Set(root.fileNames.map(file => path.relative(path.resolve(__dirname, '..'), file).split(path.sep).join('/')));
        assert.strictEqual(files.size, root.fileNames.length);
        for (const other of roots) {
            assert.strictEqual(files.has(`js/${other}.js`), name === other);
            assert.strictEqual(files.has(`types/checkjs-${other}-globals.d.ts`), name === other);
        }
        assert.ok(files.has('types/checkjs-browser-globals.d.ts'));
        assert.ok(files.has('types/checkjs-globals.d.ts'));
        assert.ok(!files.has('js/appShell.js'));
        assert.ok(!files.has('types/checkjs-app-shell-globals.d.ts'));
    }
    assert.throws(() => checkJsRootRunner.rootConfig('missing', base), /Unknown checkJs root/);
});

runTest('storage composition rootは保存・復帰依存を明示してcheckJs検査する', () => {
    assert.ok(checkJsRootRunner.checkStorageCompositionRoot);
    const globals = fs.readFileSync(
        path.join(__dirname, '..', 'types/checkjs-storage-globals.d.ts'),
        'utf8'
    );
    for (const boundary of [
        'LocalSaveRepository: typeof import(',
        'LocalResumePolicy: typeof import(',
        'StoredOnlineReconnect: typeof import(',
        'runLocalOrSendOnline: ((action: string, data: unknown,',
        'getElementById(elementId: \'localSaveGeneration\'): HTMLSelectElement',
    ]) {
        assert.ok(globals.includes(boundary), boundary);
    }
});

runTest('online composition rootは対局・再接続依存を実モジュール型で検査する', () => {
    assert.ok(checkJsRootRunner.checkOnlineCompositionRoot);
    const globals = fs.readFileSync(
        path.join(__dirname, '..', 'types/checkjs-online-globals.d.ts'),
        'utf8'
    );
    for (const boundary of [
        'OnlineComposition: typeof import(',
        'OnlineReconnectRequest: typeof import(',
        'OnlineRestoreQueueState: typeof import(',
        'OnlineRuntimeState: typeof import(',
        'io: (url?: string, options?: Record<string, unknown>)',
    ]) {
        assert.ok(globals.includes(boundary), boundary);
    }
});

runTest('UI composition rootは専用依存境界でcheckJs検査する', () => {
    assert.ok(checkJsRootRunner.checkUiCompositionRoot);
    const globals = fs.readFileSync(
        path.join(__dirname, '..', 'types/checkjs-ui-globals.d.ts'),
        'utf8'
    );
    for (const boundary of [
        'UiLogDisplay: typeof import(',
        'GameRuntimeState: typeof import(',
        'getEnabledCardSelection: (() => Set<string>)',
        'getEnabledLandmarkSelection: (() => Set<string>)',
        'getOnlineActionFlightState: (() => { inFlight: boolean })',
    ]) {
        assert.ok(globals.includes(boundary), boundary);
    }
});


runTest('主要browser globalとadapter境界は実モジュール型で検査する', () => {
    const globals = fs.readFileSync(
        path.join(__dirname, '..', 'types/checkjs-browser-globals.d.ts'),
        'utf8'
    );
    for (const name of [
        'GameActionContract',
        'GameSnapshot',
        'CPUActionProposal',
        'CPUBuildStrategy',
        'OnlineReconnectRuntime',
        'OnlineGameEngineRuntime',
        'OnlineRoomShare',
        'RetryTimer',
        'SocketIoDelivery',
        'UiPlayerCount',
        'UiRangeControl',
        'UiScreenFocus',
    ]) {
        assert.match(globals, new RegExp('\\b' + name + ': typeof import\\('));
        assert.ok(!globals.includes(name + ': unknown;'), name);
    }

    const boundaries = {
        'js/actionContract.js': ['GameActionEnvelope', 'GameActionReadResult'],
        'js/gameSnapshot.js': ['GameSnapshotPlayerState', 'GameSnapshotState'],
        'js/Card.js': ['class Card', '@param {Array<number>} diceNums'],
        'js/Player.js': ['class Player', '@type {Array<Card>}'],
        'js/onlineReconnectRuntime.js': ['OnlineReconnectRuntimeDependencies'],
        'js/onlineGameEngineRuntime.js': ['OnlineGameEngineRuntimeDependencies'],
        'js/cpuActionProposal.js': ['@template {string} TAction'],
        'js/cpuBuildStrategy.js': ['CPUBuildStrategyAction'],
    };
    for (const [file, markers] of Object.entries(boundaries)) {
        const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
        for (const marker of markers) assert.ok(source.includes(marker), file + ': ' + marker);
    }
});

runTest('maintenance ESLintは副作用集中rootにも構文上の危険パターン検査を適用する', () => {
    const maintenance = eslintConfig.find(entry =>
        entry.rules && entry.rules['no-undef'] === 'error'
    );
    assert.ok(maintenance);
    for (const rule of [
        'no-constant-binary-expression',
        'no-dupe-keys',
        'no-eval',
        'no-implied-eval',
        'no-new-func',
        'no-script-url',
        'no-sparse-arrays',
        'no-unsafe-optional-chaining',
        'valid-typeof',
    ]) {
        assert.strictEqual(maintenance.rules[rule], 'error', rule);
    }
});
