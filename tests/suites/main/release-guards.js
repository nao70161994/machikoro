const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { runTest } = require('../../helpers/test-utils');
const { readSunsetStyles } = require('../../helpers/main-fixtures');

runTest('主要HTML/JSには inline handler 属性を再導入しない', () => {
    const files = [
        'index.html',
        'js/main.js',
        'js/localPlayerSettings.js',
        'js/localGameStart.js',
        'js/localGameStartRuntime.js',
        'js/localGameInitializer.js',
        'js/localGameRestartRuntime.js',
        'js/mainHumanActionRuntime.js',
        'js/storedOnlineReconnect.js',
        'js/onlinePlayerSettings.js',
        'js/uiLogDisplay.js',
        'js/uiLogHighlightEffects.js',
        'js/uiCardOrder.js',
        'js/uiPlayerDisplay.js',
        'js/uiBuildMenu.js',
        'js/uiCardDetail.js',
        'js/uiCardSelect.js',
        'js/uiTutorialSettings.js',
        'js/uiTutorial.js',
        'js/uiDiceChoice.js',
        'js/uiDiceDisplay.js',
        'js/ui.js',
        'js/onlineStorage.js',
        'js/online.js',
        'js/stats.js',
    ];
    for (const file of files) {
        const source = fs.readFileSync(path.join(__dirname, '../../..', file), 'utf8');
        assert.ok(!/on(?:click|change|input)=/.test(source), `inline handler attribute found in ${file}`);
    }
});

runTest('UI interactability registry は描画されるaction child selectorと同期する', () => {
    const appShell = [
        'js/actionContract.js',
        'js/actionUiRegistry.js',
        'js/appShellComposition.js',
        'js/appShell.js',
    ].map(file => fs.readFileSync(path.join(__dirname, '../../..', file), 'utf8')).join('\n');
    const uiSources = [
        'js/ui.js',
        'js/uiBuildMenu.js',
        'js/uiPendingMenu.js',
        'js/uiPendingEffects.js',
        'js/uiCardDetail.js',
        'js/uiCardSelect.js',
        'js/uiDiceChoice.js',
        'js/uiDiceDisplay.js',
    ].map(file => fs.readFileSync(path.join(__dirname, '../../..', file), 'utf8')).join('\\n');
    const index = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const actionContainers = {
        rollDice: 'btnRoll',
        selectDice: 'diceChoose',
        rerollDice: 'diceChoose',
        skipReroll: 'diceChoose',
        resolveHarbor: 'diceChoose',
        resolveTV: 'pendingMenu',
        resolveBusiness: 'pendingMenu',
        resolveCleaning: 'pendingMenu',
        resolveMover: 'pendingMenu',
        resolveRenovation: 'pendingMenu',
        resolveIT: 'pendingMenu',
        buildCard: 'buildMenu',
        buildLandmark: 'buildMenu',
        undoBuild: 'buildMenu',
        nextTurn: 'btnSkip',
    };
    for (const [action, targetId] of Object.entries(actionContainers)) {
        assert.ok(appShell.includes("'" + action + "'"), action + ' missing from appShell action registry');
        assert.ok(appShell.includes("targetId: '" + targetId + "'"), targetId + ' target missing for ' + action);
        assert.ok(new RegExp('id=["\']' + targetId + '["\']').test(index), targetId + ' container missing from index.html');
    }

    const childActions = {
        selectDice: 'selectDiceCount',
        rerollDice: 'rerollDice',
        skipReroll: 'skipReroll',
        resolveHarbor: 'resolveHarbor',
        resolveTV: 'resolveTV',
        resolveBusiness: 'resolveBusiness',
        resolveCleaning: 'resolveCleaning',
        resolveMover: 'resolveMover',
        resolveRenovation: 'resolveRenovation',
        resolveIT: 'resolveIT',
        buildCard: 'buildCard',
        buildLandmark: 'buildLandmark',
        undoBuild: 'undoBuild',
    };
    const pendingMenu = require('../../../js/uiPendingMenu');
    const player = { name: '街A', coins: 3, cards: [{ name: '麦畑' }],
        getMinorCards() { return this.cards; }, isDormant() { return false; } };
    const game = { players: [player, { ...player, name: '街B' }], currentPlayerIndex: 0,
        currentPlayer() { return this.players[this.currentPlayerIndex]; } };
    const dynamicPendingHtml = pendingMenu.buildPendingTvHtml(game, String, {}, {}, false) +
        pendingMenu.buildPendingMoverHtml(game, String, {}, {}, false);
    const actionContract = require('../../../js/actionContract');
    for (const [registryAction, renderedAction] of Object.entries(childActions)) {
        const selector = actionContract.uiChildSelectors[registryAction];
        assert.ok(selector, registryAction + ' child selector registry missing');
        assert.ok(selector.selector.includes('data-action="' + renderedAction + '"'), renderedAction + ' selector missing from registry');
        const renderedSources = ['resolveTV', 'resolveMover'].includes(renderedAction) ? dynamicPendingHtml : uiSources;
        assert.ok(renderedSources.includes('data-action="' + renderedAction + '"'), renderedAction + ' is not rendered by UI sources');
    }
});

runTest('online Game Engine shadow/authority flagはproduction HTMLへ注入しない', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    assert.strictEqual(html.includes('MACHIKORO_ONLINE_GAME_ENGINE_SHADOW_ENABLED'), false);
    assert.strictEqual(html.includes('MACHIKORO_ONLINE_GAME_ENGINE_AUTHORITY_ENABLED'), false);
    assert.strictEqual(html.includes('MACHIKORO_LOCAL_GAME_ENGINE_SHADOW_ENABLED'), false);
    assert.strictEqual(html.includes('MACHIKORO_LOCAL_GAME_ENGINE_AUTHORITY_ENABLED'), false);
});

runTest('Service Worker STATIC_ASSETS は index.html のJS読み込みと同期している', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const sw = fs.readFileSync(path.join(__dirname, '../../..', 'sw.js'), 'utf8');
    const scriptAssets = [...html.matchAll(/<script src="(js\/[^"]+)"><\/script>/g)]
        .map(match => '/' + match[1]);

    for (const asset of scriptAssets) {
        assert.ok(sw.includes(`'${asset}'`), `missing STATIC_ASSETS entry: ${asset}`);
    }
    assert.ok(sw.includes("'/icons/dice-city-wordmark.svg'"), 'missing offline wordmark asset');
    assert.ok(fs.existsSync(path.join(__dirname, '../../../icons/dice-city-wordmark.svg')));
});

runTest('PWA と TWA の更新検知に必要な安全弁がある', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const css = readSunsetStyles();
    const sw = fs.readFileSync(path.join(__dirname, '../../..', 'sw.js'), 'utf8');
    const uiSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/ui.js'), 'utf8');
    const mainSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/main.js'), 'utf8');
    const workflow = fs.readFileSync(path.join(__dirname, '../../..', '.github/workflows/build-apk.yml'), 'utf8');

    assert.ok(html.includes('refreshingByServiceWorker'));
    assert.ok(html.includes('let hadServiceWorkerController = !!navigator.serviceWorker.controller;'));
    assert.ok(html.includes('hadServiceWorkerController = true;'));
    assert.ok(html.includes('let updateRequestedByUser = false;'));
    assert.ok(html.includes('let _versionMismatchDetected = false;'));
    assert.ok(html.includes('let _controllerReloadPending = false;'));
    assert.ok(html.includes('function refreshPwaUpdateState()'));
    assert.ok(html.includes('if (_controllerReloadPending) {'));
    assert.ok(html.includes('function _reloadOnce()'));
    assert.ok(html.includes('function checkClientVersionMismatch()'));
    assert.ok(html.includes("fetch('/api/version',"));
    assert.ok(html.includes("cache: 'no-store'"));
    assert.ok(html.includes('client-version-mismatch'));
    assert.ok(html.includes('reportClientError({'));
    assert.ok(html.includes('function checkOnlineDelivery()'));
    assert.ok(html.includes('SocketIoDelivery.load({'));
    assert.ok(html.includes("src: '/socket.io/socket.io.js?recovery=' + Date.now()"));
    assert.ok(html.includes("if (loaded && typeof io === 'function') return true;"));
    assert.ok(html.includes('online-delivery-check-failed'));
    assert.ok(html.includes('window.__machikoroCheckOnlineDelivery = checkOnlineDelivery;'));
    assert.ok(html.includes('function shouldKeepPwaUpdateBannerVisible()'));
    assert.ok(html.includes('window.shouldKeepPwaUpdateBannerVisible = shouldKeepPwaUpdateBannerVisible;'));
    const mainUiEventRuntimeSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/mainUiEventRuntime.js'), 'utf8');
    assert.ok(mainUiEventRuntimeSource.includes("resolveEffect('shouldKeepPwaUpdateBannerVisible')"));
    assert.ok(html.includes('checkOnlineDelivery();'));
    assert.ok(html.includes('window.__machikoroCheckVersionMismatch = checkClientVersionMismatch;'));
    assert.ok(html.includes('window.refreshPwaUpdateState = refreshPwaUpdateState;'));
    const appShellSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/appShell.js'), 'utf8');
    const clientReportingRuntimeSource = fs.readFileSync(
        path.join(__dirname, '../../..', 'js/appShellClientReportingRuntime.js'),
        'utf8'
    );
    assert.ok(clientReportingRuntimeSource.includes('return transport.send({'));
    assert.ok(!appShellSource.includes('ClientReportingTransport.send({'));
    const watchdogReportingSource = fs.readFileSync(
        path.join(__dirname, '../../..', 'js/uiWatchdogReporting.js'),
        'utf8'
    );
    const watchdogRuntimeSource = fs.readFileSync(
        path.join(__dirname, '../../..', 'js/uiWatchdogRuntime.js'),
        'utf8'
    );
    assert.ok(watchdogReportingSource.includes("effects.markCheckpoint('freeze-watchdog-report'"));
    assert.ok(watchdogRuntimeSource.includes('reporting.execute({'));
    assert.ok(!appShellSource.includes('UiWatchdogReporting.execute({'));
    assert.ok(!appShellSource.includes("markClientFlowCheckpoint('freeze-watchdog-tick'"));
    assert.ok(html.includes('_waitingSW = null;'));
    assert.ok(html.includes('updateRequestedByUser = true;'));
    assert.ok(html.includes('_forceVersionReload();'));
    assert.ok(html.includes('caches.keys()'));
    assert.ok(mainSource.includes("if (typeof refreshPwaUpdateState === 'function') refreshPwaUpdateState();"));
    assert.ok(html.includes('id="pwaUpdateBanner" class="pwa-banner" role="region" aria-labelledby="pwaUpdateMsg"'));
    assert.ok(html.includes('id="pwaUpdateMsg" aria-live="polite" aria-atomic="true"'));
    assert.ok(html.includes('id="pwaInstallBanner" class="pwa-banner" role="region" aria-labelledby="pwaInstallMessage"'));
    assert.ok(html.includes('id="pwaInstallMessage" aria-live="polite" aria-atomic="true"'));
    assert.ok(html.includes('aria-label="ルール説明を閉じる"'));
    assert.ok(html.includes('aria-label="カード選択を閉じる"'));
    assert.ok(html.includes('aria-label="カード詳細を閉じる"'));
    assert.ok(html.includes('<canvas id="cityCanvas" aria-hidden="true"></canvas>'));
    assert.ok(html.includes('<canvas id="confettiCanvas" aria-hidden="true"'));
    assert.ok(html.includes('id="noticeToast" class="notice-toast" role="status" aria-live="polite"'));
    assert.ok(html.includes('id="pendingModal" class="pending-modal" role="region" aria-label="追加効果の選択" aria-live="polite"'));
    assert.ok(!html.includes('id="pendingModal" class="pending-modal" role="dialog" aria-modal="true"'));
    assert.ok(html.includes('role="dialog" aria-modal="true" aria-labelledby="rulesModalTitle"'));
    assert.ok(html.includes('role="dialog" aria-modal="true" aria-labelledby="cardSelectModalTitle"'));
    for (const [set, id, label, controls] of [
        ['basic', 'btnSetBasic', '基本セットを一括切り替え', 'cardListBasic'],
        ['plus', 'btnSetPlus', 'プラスを一括切り替え', 'cardListPlus'],
        ['sharp', 'btnSetSharp', 'シャープを一括切り替え', 'cardListSharp'],
    ]) {
        assert.ok(html.includes(
            `data-action="toggleSet" data-set="${set}" id="${id}" class="set-toggle on"`
        ));
        assert.ok(html.includes(
            `aria-label="${label}" aria-controls="${controls}" aria-pressed="true"`
        ));
    }
    assert.ok(html.includes('data-action="closeCardSelect"'));
    assert.ok(!html.includes('onclick="toggleSet'));
    assert.ok(!html.includes('onclick="closeCardSelect'));
    assert.ok(html.includes('role="dialog" aria-modal="true" aria-labelledby="cardDetailTitle"'));
    assert.ok(html.includes('role="dialog" aria-modal="true" aria-labelledby="confirmMessage"'));
    assert.ok(html.includes('id="onlineCreateSubmitButton"'));
    assert.ok(html.includes('id="onlineJoinSubmitButton"'));
    assert.ok(html.includes("msg.textContent = message || '新しいバージョンがあります';"));
    assert.ok(html.includes('btn.disabled = false;'));
    assert.ok(html.includes("btn.style.opacity = '';"));
    assert.ok(html.includes('data-ui-action="showRules"'));
    assert.ok(html.includes('class="log-header" data-ui-action="toggleLog" role="button" tabindex="0" aria-expanded="true"'));
    assert.ok(html.includes('data-ui-action="switchTab" data-tab="online"'));
    assert.ok(html.includes('for="cpuSpeed"'));
    assert.ok(html.includes('aria-describedby="speedLabel"'));
    assert.ok(html.includes('for="onlineCpuSpeed"'));
    assert.ok(html.includes('空席をCPUで補充した場合も、この速さで進みます。'));
    assert.ok(html.includes('aria-describedby="onlineSpeedLabel"'));
    assert.ok(html.includes('class="setting-section play-flow-settings online-cpu-speed-settings"'));
    assert.ok(html.includes('<summary>CPUの速さを調整</summary>'));
    assert.ok(html.includes('for="playerNameInput"'));
    assert.ok(html.includes('for="roomIdInput"'));
    assert.ok(html.includes('aria-label="保存データを全削除（最新とすべての履歴）"'));
    assert.ok(html.includes('aria-label="オンライン再接続データを削除"'));
    assert.ok(html.includes('id="offlineNotice" class="offline-notice" role="status" aria-live="polite"'));
    assert.ok(html.includes('id="crashScreen" role="alertdialog" aria-modal="true" aria-labelledby="crashTitle" tabindex="-1"'));
    assert.ok(html.includes('id="crashTitle" class="crash-title"'));
    assert.ok(html.includes('class="tab-bar" role="tablist" aria-label="ゲームモード"'));
    assert.ok(html.includes('id="tabLocal" role="tab" aria-selected="true" aria-controls="tabContentLocal"'));
    assert.ok(html.includes('id="tabContentLocal" class="tab-content" role="tabpanel" aria-labelledby="tabLocal"'));
    assert.ok(html.includes('class="online-tabs" role="tablist" aria-label="オンライン操作"'));
    assert.ok(html.includes('id="onlineTabCreate" role="tab" aria-selected="true" aria-controls="onlineCreate"'));
    assert.ok(html.includes('id="onlineCreate" role="tabpanel" aria-labelledby="onlineTabCreate"'));
    assert.ok(html.includes('aria-label="更新通知を閉じる"'));
    assert.ok(html.includes('aria-label="インストール案内を閉じる"'));
    assert.ok(html.includes('aria-label="チュートリアル表示を切り替える"'));
    assert.ok(html.includes('<label for="tutorialLevel" class="setting-label">対戦中のガイド</label>'));
    assert.ok(html.includes('data-ui-input="cpuSpeed"'));
    assert.ok(html.includes('data-ui-change="toggleTutorialEnabled"'));
    assert.ok(!html.includes('onclick='));
    assert.ok(!html.includes('oninput='));
    assert.ok(!html.includes('onchange='));
    assert.ok(css.includes('--z-pwa-banner: 500;'));
    assert.ok(css.includes('--z-pending-modal: 600;'));
    assert.ok(css.includes('--z-notice-toast: 800;'));
    assert.ok(css.includes('--z-modal: 1000;'));
    assert.ok(css.includes('#pwaUpdateBanner'));
    assert.ok(css.includes('z-index: var(--z-pwa-banner);'));
    assert.ok(css.includes('.pwa-banner-btn {\n    width: auto;\n    min-width: 0;\n    flex: 1;'));
    assert.ok(css.includes('.pwa-banner-dismiss {\n    width: auto;\n    flex: 0 0 auto;'));
    assert.ok(css.includes('.player-cards {\n    display: flex;\n    flex-wrap: wrap;\n    gap: 4px;'));
    assert.ok(css.includes('.card-badge {\n    display: inline-block;\n    width: auto;\n    min-height: var(--touch-target-dense);'));
    assert.ok(css.includes('.tutorial-toggle-btn {\n    display: inline-flex;\n    align-items: center;\n    justify-content: center;'));
    assert.ok(css.includes('.stats-player-btn {\n    width: auto;'));
    assert.ok(css.includes('.crash-message {\n    font-size: 12px;\n    color: #a7a9be;'));
    assert.ok(css.includes('.model-load-status {\n    min-height: 1.4em;\n    margin-top: 6px;\n    color: #a7a9be;'));
    for (const selector of ['.landmark-badge', '.card-stock', '.stats-empty', '.stats-hint', '.stats-rank', '.stats-count']) {
        const rule = css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)) + 1);
        assert.ok(rule.includes('color: #a7a9be;'), `${selector} keeps readable small-text contrast`);
    }
    assert.strictEqual((css.match(/padding: max\(16px, env\(safe-area-inset-top, 0px\)\) max\(16px, env\(safe-area-inset-right, 0px\)\) max\(16px, env\(safe-area-inset-bottom, 0px\)\) max\(16px, env\(safe-area-inset-left, 0px\)\);/g) || []).length, 2);
    assert.ok(css.includes('padding: max(24px, env(safe-area-inset-top, 0px)) max(24px, env(safe-area-inset-right, 0px)) max(24px, env(safe-area-inset-bottom, 0px)) max(24px, env(safe-area-inset-left, 0px));'));
    assert.ok(css.includes('body.pwa-banner-open #gameScreen'));
    assertOrder(css, 'max-height: min(calc(100vh - 24px), 70vh);', 'max-height: min(calc(100dvh - 24px), 70dvh);');
    assert.ok(css.includes('calc(12px + env(safe-area-inset-bottom, 0px))'));
    assert.ok(css.includes('z-index: var(--z-modal);'));
    assert.ok(css.includes('.confirm-modal-content'));
    assert.ok(css.includes('animation: none;'));
    assert.ok(css.includes(':focus-visible'));
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
    assert.ok(css.includes('.notice-toast'));
    assert.ok(css.includes('body.pwa-banner-open .notice-toast {\n    bottom: calc(112px + env(safe-area-inset-bottom, 0px));'));
    assert.ok(css.includes('body.modal-open'));
    assert.ok(css.includes('body.modal-open #titleScreen'));
    assert.ok(uiSource.includes('function isVisibleFocusableElement'));
    const logEffectsSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/uiLogHighlightEffects.js'), 'utf8');
    assert.ok(uiSource.includes('UiLogHighlightEffects.createLogPanel('));
    assert.ok(logEffectsSource.includes("header.setAttribute('aria-expanded'"));
    assert.ok(css.includes('overscroll-behavior: contain'));
    assert.ok(sw.includes("event.data?.type === 'SKIP_WAITING'"));
    assert.match(sw, /const CACHE_NAME = 'machikoro-v\d+';/);
    const indexScripts = [...html.matchAll(/<script src=\"(js\/[^\"]+)\"/g)].map(match => `/${match[1]}`);
    const cachedAssets = [...sw.matchAll(/'([^']+)'/g)].map(match => match[1]);
    for (const script of indexScripts) {
        assert.ok(cachedAssets.includes(script), `${script} is missing from service worker cache`);
    }
    const releaseGateIndex = workflow.indexOf('APK build 前リリースゲート');
    const buildIndex = workflow.indexOf('bubblewrap build');
    assert.ok(releaseGateIndex >= 0);
    assert.ok(buildIndex >= 0);
    assert.ok(releaseGateIndex < buildIndex);
    assert.ok(workflow.includes('npm run test:static'));
    assert.ok(workflow.includes('npm run test:pwa'));
    assert.ok(workflow.includes('npm run test:release'));
    assert.ok(workflow.includes('test -s app-release-signed.apk'));
    assert.ok(workflow.includes('if-no-files-found: error'));
});

runTest('PR release workflowはオンライン同期と再接続E2Eを必須gateにする', () => {
    const packageConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '../../..', 'package.json'), 'utf8'));
    const workflow = fs.readFileSync(
        path.join(__dirname, '../../..', '.github/workflows/release-test.yml'),
        'utf8'
    );
    assert.ok(workflow.includes('name: Online sync and reconnect E2E gate'));
    assert.ok(workflow.includes('run: npm run test:online'));
    assert.ok(workflow.includes('mobile-webkit:'));
    assert.ok(workflow.includes('node scripts/check-playwright-container.js'));
    assert.ok(!workflow.includes('npx playwright install --with-deps'));
    assert.ok(workflow.includes('run: ${{ matrix.command }}'));
    const matrixStart = workflow.indexOf('  mobile-webkit:');
    const matrixEnd = workflow.indexOf('    steps:', matrixStart);
    const matrix = workflow.slice(matrixStart, matrixEnd);
    const commands = [...matrix.matchAll(/^\s+command:\s*>-\s*\n\s+([^\r\n]+)/gm)]
        .flatMap(match => match[1].split('&&').map(command => command.trim().replace(/\bnpx playwright\b/g, 'playwright')));
    assert.deepStrictEqual(commands, packageConfig.scripts['test:browser-pr'].split('&&').map(command => command.trim()));
    const shards = [...matrix.matchAll(/^\s+- shard:\s*(\S+)/gm)].map(match => match[1]);
    assert.strictEqual(shards.length, 5);
    assert.strictEqual(new Set(shards).size, shards.length);
    assert.ok(workflow.includes('name: release-mobile-webkit-review-${{ matrix.shard }}'));
    assert.ok(packageConfig.scripts['test:browser-pr'].includes('cardboard-online-compat.spec.js'));
    assert.ok(packageConfig.scripts['test:browser-pr'].includes('seeded-browser-match.spec.js'));
    assert.ok(packageConfig.scripts['test:browser-pr'].includes('--project=mobile-webkit'));
    assert.ok(packageConfig.scripts['test:browser-pr'].includes('--project=chromium-desktop'));
    const playwrightConfig = fs.readFileSync(path.join(__dirname, '../../..', 'playwright.config.js'), 'utf8');
    assert.ok(playwrightConfig.includes("name: 'chromium-desktop'"));
    const configModule = { exports: {} };
    vm.runInNewContext(playwrightConfig, {
        module: configModule,
        require(name) {
            assert.strictEqual(name, '@playwright/test');
            return { defineConfig: value => value, devices: {} };
        },
        process: { env: {} },
    });
    const projects = configModule.exports.projects;
    const webkit = projects.find(project => project.name === 'mobile-webkit');
    const chromium = projects.find(project => project.name === 'chromium-desktop');
    assert.ok(webkit && chromium);
    assert.ok(webkit.testIgnore.test('seeded-browser-match.spec.js'));
    assert.ok(webkit.testIgnore.test('facility-image-offline.spec.js'));
    for (const file of fs.readdirSync(path.join(__dirname, '../../browser')).filter(name => name.endsWith('.spec.js'))) {
        if (['seeded-browser-match.spec.js', 'facility-image-offline.spec.js'].includes(file)) continue;
        assert.ok(!webkit.testIgnore.test(file), `${file} must retain its WebKit gate`);
    }
    for (const file of ['seeded-browser-match.spec.js', 'plaza-online.spec.js', 'facility-image-offline.spec.js']) {
        assert.ok(chromium.testMatch.test(file), `${file} must run in Chromium`);
    }
    const nightlyWorkflow = fs.readFileSync(
        path.join(__dirname, '../../..', '.github/workflows/nightly-release-test.yml'),
        'utf8'
    );
    assert.ok(nightlyWorkflow.includes("run: xvfb-run --auto-servernum --server-args='-screen 0 1920x1080x24' npm run test:browser-e2e -- --workers=1 --fully-parallel --shard=${{ matrix.shard }}/6 --reporter=line,json,blob"));
    const cpuResultsSpec = fs.readFileSync(path.join(__dirname, '../../browser/cardboard-cpu-results.spec.js'), 'utf8');
    const cpuWorkflow = fs.readFileSync(
        path.join(__dirname, '../../..', '.github/workflows/cardboard-cpu-visual.yml'), 'utf8'
    );
    const paths = cpuWorkflow.split('paths:')[1].split('permissions:')[0];
    for (const source of ['style.css', 'js/cardBoardField.js', 'js/cardBoardTransfers.js',
        'tests/browser/cardboard-cpu-results.spec.js']) {
        assert.ok(paths.includes(`- '${source}'`), `CPU frame review must run on changes to ${source}`);
    }
    assert.ok(cpuResultsSpec.includes('headless: false'));
    assert.ok(cpuResultsSpec.includes('expect(headless).toBe(false)'));
    assert.ok(cpuResultsSpec.includes("type: 'browser-display', description: 'headed-xvfb'"));
});

runTest('Mobile WebKit release gateは実Service Worker二世代の更新を検証する', () => {
    const spec = fs.readFileSync(path.join(__dirname, '../../browser/mobile-webkit.spec.js'), 'utf8');
    const visualSpec = fs.readFileSync(path.join(__dirname, '../../browser/visual-art-review.spec.js'), 'utf8');
    const workflow = fs.readFileSync(path.join(__dirname, '../../..', '.github/workflows/release-test.yml'), 'utf8');
    const generation = fs.readFileSync(path.join(__dirname, '../../browser/helpers/generation-server.js'), 'utf8');
    assert.ok(spec.includes("require('./helpers/generation-server')"));
    assert.ok(spec.includes('generation.startGenerationServer(port, buildHash,'));
    assert.ok(generation.includes('BUILD_HASH: buildHash'));
    assert.ok(spec.includes("'webkit-e2e-v1'"));
    assert.ok(spec.includes("'webkit-e2e-v2'"));
    assert.ok(spec.includes('registration.update()'));
    assert.ok(spec.includes("registration.waiting && registration.waiting.state"));
    assert.ok(spec.includes("caches.keys()"));
    assert.ok(spec.includes("page.locator('#pwaUpdateBtn')).toBeEnabled()"));
    assert.ok(spec.includes("window.MACHIKORO_CLIENT_VERSION)).toBe('webkit-e2e-v1')"));
    assert.ok(spec.includes("page.locator('#cardboardMoreMenu > summary').click()"));
    assert.ok(spec.includes("page.locator('#cardboardMoreMenu').getByRole('button', { name: '中断・終了', exact: true }).click()"));
    assert.ok(spec.includes("page.locator('#confirmSuspendBtn')).toHaveText('保存して中断')"));
    assert.ok(spec.includes("page.locator('#confirmOkBtn')).toHaveText('保存と履歴を削除')"));
    assert.ok(spec.includes("page.locator('#confirmOkBtn').click()"));
    assert.ok(!spec.includes('button.disabled = false'));
    assert.ok(visualSpec.includes('for (const width of [390, 1440])'));
    assert.ok(visualSpec.includes('expect(gallery.cards).toHaveLength(38)'));
    assert.ok(visualSpec.includes('expect(gallery.landmarks).toHaveLength(6)'));
    assert.ok(visualSpec.includes('testInfo.outputPath(`sunset-${width}-${galleryPage.label}.png`)'));
    assert.ok(visualSpec.includes('await testInfo.attach(`sunset-${width}-${galleryPage.label}.png`'));
    assert.ok(workflow.includes('name: Upload WebKit visual review and diagnostics'));
    assert.ok(workflow.includes('if: ${{ always() }}'));
    assert.ok(workflow.includes('name: release-mobile-webkit-review'));
});
