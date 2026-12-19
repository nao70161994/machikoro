const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runTest } = require('../../helpers/test-utils');
const { readSunsetStyles } = require('../../helpers/main-fixtures');

runTest('index.html は通常市場と公式10種類市場をlabel付きで選択できる', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    assert.ok(html.includes('for="marketRuleSelect"'));
    assert.ok(html.includes('id="marketRuleSelect"'));
    assert.ok(html.includes('<option value="standard">通常市場（全種類）</option>'));
    assert.ok(html.includes('<option value="ten-type">公式オプション（異なる10種類）</option>'));
});

runTest('index.html は統計タブをオンラインタブの外に配置している', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const onlineStart = html.indexOf('<div id="tabContentOnline"');
    const statsStart = html.indexOf('<div id="tabContentStats"');
    const localStart = html.indexOf('<div id="tabContentLocal"');
    const onlineStatus = html.indexOf('<div id="onlineStatus"');
    const gameScreen = html.indexOf('<div id="gameScreen"');
    const scriptStats = html.indexOf('<script src="js/stats.js"></script>');
    const scriptUi = html.indexOf('<script src="js/ui.js"></script>');
    const scriptMain = html.indexOf('<script src="js/main.js"></script>');

    assert.ok(localStart >= 0);
    assert.ok(onlineStart >= 0);
    assert.ok(statsStart >= 0);
    assert.ok(onlineStatus >= 0);
    assert.ok(gameScreen >= 0);
    assert.ok(scriptStats >= 0);
    assert.ok(scriptUi >= 0);
    assert.ok(scriptMain >= 0);
    assert.ok(localStart < onlineStart);
    assert.ok(onlineStart < onlineStatus);
    assert.ok(onlineStatus < statsStart);
    assert.ok(statsStart < gameScreen);
    assert.ok(scriptUi < scriptStats);
    assert.ok(scriptStats < scriptMain);
});

runTest('ローカル保存の再開導線は新しいゲーム設定より先に提示する', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const css = readSunsetStyles();
    const localStart = html.indexOf('<div id="tabContentLocal"');
    const localEnd = html.indexOf('<div id="tabContentOnline"');
    const resumeStart = html.indexOf('<section id="resumeSection"');
    const sharedAction = html.indexOf('class="setup-secondary-action shared-local-action"');
    const playerCountSetting = html.indexOf('<output id="playerCount"');
    const startButton = html.indexOf('<button id="btnStart"');

    assert.ok(localStart >= 0 && localEnd > localStart);
    assert.ok(resumeStart > localStart && resumeStart < localEnd);
    const playModes = html.indexOf('<div id="homePlayModes"');
    const soloAction = html.indexOf('data-ui-action="startQuickCpuGame"');
    const onlineShortcut = html.indexOf('id="homeOnlineEntry"');
    assert.ok(resumeStart < playModes && playModes < soloAction);
    assert.ok(soloAction < sharedAction && sharedAction < onlineShortcut);
    assert.ok(onlineShortcut < html.indexOf('<details id="customGameSetup"'));
    assert.ok(html.slice(playModes, onlineShortcut).includes('保存が上書きされます'));
    assert.ok(resumeStart < sharedAction);
    assert.ok(sharedAction < playerCountSetting);
    assert.ok(playerCountSetting < startButton);
    assert.ok(html.includes('aria-labelledby="localResumeHeading"'));
    assert.ok(html.includes('<h2 id="localResumeHeading">中断したゲーム</h2>'));
    const actionsRule = css.match(/\.local-resume-actions\s*{([\s\S]*?)}/);
    const resumeButtonRule = css.match(/\.resume-btn\s*{([\s\S]*?)}/);
    assert.ok(actionsRule);
    assert.ok(actionsRule[1].includes('display: grid;'));
    assert.ok(actionsRule[1].includes('min-width: 0;'));
    assert.ok(resumeButtonRule);
    assert.ok(resumeButtonRule[1].includes('min-width: 0;'));
});

runTest('ゲーム内容設定は作成画面に限定し現在の選択概要を示す', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const header = html.slice(html.indexOf('<div class="title-header">'), html.indexOf('<section id="onlineResumeSection"'));
    const onlineCreate = html.slice(html.indexOf('<div id="onlineCreate"'), html.indexOf('<div id="onlineJoin"'));
    assert.ok(!header.includes('showCardSelect'));
    assert.strictEqual((html.match(/data-ui-action="showCardSelect"/g) || []).length, 2);
    assert.ok(html.includes('id="localGameSelectionSummary"'));
    assert.ok(html.includes('id="onlineGameSelectionSummary"'));
    assert.ok(html.includes('使用カード・市場ルール'));
    assert.ok(onlineCreate.includes('<details id="onlineAdvancedSettings" class="online-advanced-settings">'));
    assert.ok(onlineCreate.includes('id="onlineSetupCountSummary">2人</span>'));
    assertOrder(onlineCreate, '<details id="onlineAdvancedSettings"',
        '</details>\n                    <div class="setup-action-footer">');
});

runTest('主要画面とPWA install案内は重複告知しないlandmarkを持つ', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const css = readSunsetStyles();
    assert.ok(html.includes('id="titleScreen" role="main" aria-labelledby="titleHeading"'));
    const titleScreenRule = css.match(/#titleScreen\s*{([^}]*)}/);
    assert.ok(titleScreenRule);
    assert.match(titleScreenRule[1], /width: 100%;[\s\S]*box-sizing: border-box;[\s\S]*min-height: 100svh;[\s\S]*min-height: 100dvh;/);
    assert.ok(html.includes('id="gameScreen" role="main" aria-label="ゲーム画面"'));
    assert.ok(html.includes('id="pwaInstallBanner" class="pwa-banner" role="region" aria-labelledby="pwaInstallMessage"'));
    assert.ok(html.includes('id="pwaInstallMessage" aria-live="polite" aria-atomic="true"'));
    assert.ok(css.includes('#gameScreen[style*="display: block"] ~ #pwaInstallBanner'));
});

runTest('狭幅のPWA install案内は説明とボタンを横幅いっぱいに分ける', () => {
    const css = readSunsetStyles();
    assert.match(css, /@media \(max-width: 360px\)\s*{[^}]*#pwaInstallBanner\[style\*="display: block"\]\s*{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    assert.ok(css.includes('#pwaInstallBanner .pwa-banner-actions {\n        display: grid;\n        grid-column: 1 / -1;'));
    assert.ok(css.includes('grid-template-columns: minmax(0, 1fr) 44px;'));
});

runTest('onlineStatus はライブリージョンとして宣言されている', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    assert.ok(html.includes('id="onlineStatus" class="online-status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1"'));
    assert.ok(html.includes('<div id="onlineWaitingPanel"></div>'));
    assertOrder(html, 'id="onlineStatus"', 'id="onlineWaitingPanel"');
    assert.ok(html.includes('id="onlineGameStatus" class="online-game-status" role="status" aria-live="polite" aria-atomic="true"'));
    assert.ok(html.includes('id="gameActivityStatus" class="game-activity-status is-ready"'));
    assert.ok(html.includes('id="gameActivityStatusLabel" role="status" aria-live="polite" aria-atomic="true"'));
    assert.ok(html.includes('id="gameActivityStatusElapsed" class="game-activity-elapsed" aria-hidden="true"'));
    assert.ok(html.includes('id="turnTimeline" class="turn-timeline" aria-labelledby="turnTimelineHeading"'));
    assert.ok(html.includes('<h2 id="turnTimelineHeading">この手番の進行</h2>'));
    assert.ok(html.includes('id="turnTimelineList" class="turn-timeline-list"'));
    assert.ok(html.includes('id="turnStatusAnnouncer" class="screen-reader-only" role="status" aria-live="polite" aria-atomic="true"'));
    assert.ok(html.includes('id="diceResultAnnouncer" class="screen-reader-only" role="status" aria-live="polite" aria-atomic="true"'));
    assert.ok(html.includes('id="coinChangeAnnouncer" class="screen-reader-only" role="status" aria-live="polite" aria-atomic="true"'));
});

runTest('プレイヤー状況は多人数でも項目単位で辿れるlistとして宣言されている', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const playerDisplay = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'uiPlayerDisplay.js'), 'utf8');
    assert.ok(html.includes('id="players" role="list" aria-label="プレイヤー状況"'));
    assert.ok(playerDisplay.includes('role="listitem" aria-label="${playerSummary}"'));
});

runTest('密集した街の施設省略表示は折り返さない', () => {
    const css = readSunsetStyles();
    const overflowRule = css.match(/\.town-overflow\s*{([^}]+)}/);
    assert.ok(overflowRule);
    assert.ok(overflowRule[1].includes('font-size: 11px;'));
    assert.ok(overflowRule[1].includes('white-space: nowrap;'));
});

runTest('統計結果は名前・割合・枚数または席数を対応付けるlistとして生成される', () => {
    const statsView = fs.readFileSync(path.join(__dirname, '../../..', 'js', 'uiStatsView.js'), 'utf8');
    assert.ok(statsView.includes('role="list" aria-label="勝者の保有枚数比"'));
    assert.ok(statsView.includes('role="list" aria-label="ランドマーク建設時勝率"'));
    assert.ok(statsView.includes('role="listitem" aria-label="${accessibleLabel}"'));
    assert.ok(statsView.includes('class="stats-bar-wrap" aria-hidden="true"'));
});

runTest('統計の長い名称は数値列を残して最大2行で表示する', () => {
    const css = readSunsetStyles();
    const nameRule = css.match(/\.stats-card-name\s*{([\s\S]*?)}/);
    const barRule = css.match(/\.stats-bar-wrap\s*{([\s\S]*?)}/);
    assert.ok(nameRule);
    assert.ok(nameRule[1].includes('width: clamp(80px, 28vw, 120px);'));
    assert.ok(nameRule[1].includes('-webkit-line-clamp: 2;'));
    assert.ok(nameRule[1].includes('line-clamp: 2;'));
    assert.ok(nameRule[1].includes('overflow-wrap: anywhere;'));
    assert.ok(nameRule[1].includes('white-space: normal;'));
    assert.ok(barRule);
    assert.ok(barRule[1].includes('min-width: 12px;'));
});

runTest('操作ガイドは過剰に割り込まない名前付きregionとして宣言されている', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const match = html.match(/<div id="tutorialBox"[^>]*>/);
    assert.ok(match);
    assert.ok(match[0].includes('role="region"'));
    assert.ok(match[0].includes('aria-label="操作ガイド"'));
    assert.ok(!match[0].includes('aria-live'));
});

runTest('card detail button はカードに重ならない専用行へ配置する', () => {
    const css = readSunsetStyles();
    const match = css.match(/\.card-detail-btn\s*{([\s\S]*?)}/);
    assert.ok(match);
    assert.ok(match[1].includes('width: auto;'));
    assert.ok(match[1].includes('height: var(--touch-target-compact);'));
    assert.ok(!match[1].includes('position: absolute;'));
    assert.ok(css.includes('.card-meta-row {'));
});

runTest('夕暮れの市場カードと設定入力は一体感・視認性・キーボードfocusを保つ', () => {
    const css = readSunsetStyles();
    assert.match(css, /\.card-wrapper \.card-stock\s*\{[^}]*position:\s*absolute;[\s\S]*?top:\s*41px;/);
    assert.match(css, /\.card-wrapper \.card-detail-btn\s*\{[^}]*width:\s*44px;[\s\S]*?min-height:\s*44px;/);
    assert.match(css, /\.card-wrapper \.card-detail-label\s*\{\s*display:\s*none;/);
    assert.match(css, /\.player-setting-select,[\s\S]*?\.design-switcher select\s*\)\s*\{[^}]*color-scheme:\s*dark;/);
    assert.match(css, /\.speed-setting input\[type="range"\]:focus-visible/);
    assert.match(css, /\.toggle-setting input:focus-visible/);
});

runTest('広い夕暮れ対局画面は共通の盤面サーフェスと4列市場を使う', () => {
    const css = readSunsetStyles();
    const desktopStart = css.indexOf('@media (min-width: 1200px) {');
    assert.notEqual(desktopStart, -1);
    const desktopCss = css.slice(desktopStart, desktopStart + 4400);
    assert.match(desktopCss, /#gameScreen\[style\*="display: block"\][\s\S]*?background:[\s\S]*?radial-gradient/);
    assert.match(desktopCss, /grid-template-columns:\s*minmax\(260px, 0\.9fr\) minmax\(240px, 0\.85fr\) minmax\(420px, 1\.4fr\)/);
    assert.match(desktopCss, /#buildMenu \.build-section \.card-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
    assert.match(desktopCss, /#buildMenu \.card-filter-bar\s*\{[^}]*linear-gradient/);
});

runTest('PC勝利画面は完成した街を広い展示面で主役にする', () => {
    const css = readSunsetStyles();
    assert.match(css, /@media \(min-width: 1200px\)\s*\{[\s\S]*?#status \.winner-screen\s*\{[^}]*max-width:\s*1200px;/);
    assert.match(css, /#status \.winner-screen \.sunset-town\s*\{[^}]*max-width:\s*1080px;/);
    assert.match(css, /#status \.winner-screen \.town-building \.sunset-facility-art\s*\{[^}]*height:\s*96px;/);
});

runTest('スマホの夕暮れダイス選択は重複操作と外枠を減らし44px操作面を保つ', () => {
    const css = readSunsetStyles();
    assert.match(css, /@media \(max-width: 480px\)\s*\{[\s\S]*?html\[data-design="sunset"\] body:not\(\.accessibility-high-contrast\) \.game-action-panel\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;/);
    assert.match(css, /\.game-action-panel:has\(#diceChoose:not\(:empty\)\) #btnRoll\s*\{\s*display:\s*none;/);
    assert.match(css, /html\[data-design="sunset"\] \.dice-choose button\s*\{[^}]*min-height:\s*44px;/);
});

runTest('頻用する補助操作は一覧密度に応じた共通tap領域を保つ', () => {
    const css = readSunsetStyles();
    const rule = selector => {
        const match = css.match(new RegExp(`(?:^|\\n)\\${selector}\\s*{([\\s\\S]*?)}`));
        assert.ok(match, `${selector} rule exists`);
        return match[1];
    };
    assert.ok(css.includes('--touch-target-standard: 44px;'));
    assert.ok(css.includes('--touch-target-compact: 36px;'));
    assert.ok(css.includes('--touch-target-dense: 32px;'));
    for (const selector of ['.card-filter-btn', '.tutorial-toggle-btn', '.stats-filter-btn', '.stats-player-btn']) {
        assert.ok(rule(selector).includes('min-height: var(--touch-target-compact);'), `${selector} keeps compact target`);
    }
    assert.ok(rule('.rules-btn').includes('min-height: var(--touch-target-standard);'));
    assert.ok(rule('.card-badge').includes('min-height: var(--touch-target-dense);'));
});

runTest('狭幅の開始CTAは人数選択に重ならずPWAとfocusを避ける', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const css = readSunsetStyles();
    assert.ok(html.includes('id="btnStart" class="setup-primary-cta" data-ui-action="reviewGameSetup"'));
    assert.ok(html.includes('id="onlineCreateSubmitButton" class="setup-primary-cta" data-ui-action="showCreateRoom"'));
    assert.ok(css.includes('@media (max-width: 480px) {') && css.includes('.setup-action-footer {'));
    assert.ok(css.includes('position: sticky;'));
    assert.ok(css.includes('width: 100%;'));
    assertOrder(html, 'class="player-select"', 'class="setup-action-footer"', 'class="setting-section play-flow-settings"');
    assert.ok(css.includes('bottom: var(--setup-cta-bottom);'));
    assert.ok(css.includes('body.pwa-banner-open .setup-action-footer { bottom: var(--setup-cta-pwa-bottom); }'));
    assert.ok(css.includes('body.pwa-banner-open .setup-action-footer {\n        position: fixed;'));
    assert.ok(css.includes('width: min(calc(100% - 24px), 480px);'));
    assert.ok(css.includes('transform: translateX(-50%);'));
    assert.ok(css.includes('.setup-action-footer .setup-primary-cta {\n        scroll-margin-bottom: var(--setup-cta-focus-clearance);'));
    assert.ok(css.includes('body.pwa-banner-open .setup-action-footer .setup-primary-cta {\n        scroll-margin-bottom: var(--setup-cta-pwa-focus-clearance);'));
    assert.ok(css.includes('scroll-margin-bottom: var(--setup-cta-focus-clearance);'));
    assert.ok(css.includes('scroll-margin-bottom: var(--setup-cta-pwa-focus-clearance);'));
    assert.ok(css.includes('.turn-timeline h2 { display: none; }'));
    assert.ok(css.includes('.winner-review .winner-final-grid { grid-template-columns: minmax(0, 1fr); }'));
    assert.ok(css.includes('#btnSkip:disabled { display: none; }'));
});

runTest('pending中のnotice toastは上端safe-areaへ退避しoverlay階層を変えない', () => {
    const css = readSunsetStyles();
    assert.ok(css.includes('body.pending-surface-visible .notice-toast {'));
    assert.ok(css.includes('top: max(12px, env(safe-area-inset-top, 0px));'));
    assert.ok(css.includes('bottom: auto;'));
    assert.ok(css.includes('max-height: calc(30dvh - 36px - env(safe-area-inset-top, 0px));'));
    assert.ok(css.includes('#noticeToastMessage {\n    min-width: 0;\n    overflow-wrap: anywhere;'));
    assert.ok(css.includes('--z-pending-modal: 600;'));
    assert.ok(css.includes('--z-notice-toast: 800;'));
    assert.ok(css.includes('--z-modal: 1000;'));
    assert.ok(css.includes('--z-crash-screen: 2000;'));
});

runTest('長い通常modalはsafe-area内へheaderを固定し44pxのcloseを保つ', () => {
    const css = readSunsetStyles();
    assert.ok(css.includes('--modal-header-scroll-clearance: calc(max(16px, env(safe-area-inset-top, 0px)) + 104px);'));
    assert.ok(css.includes('scroll-padding-top: var(--modal-header-scroll-clearance);'));
    assert.ok(css.includes('.modal-header {\n    position: sticky;\n    top: 0;\n    z-index: 1;'));
    assert.ok(css.includes('.modal-header button {\n    width: var(--touch-target-standard);\n    min-width: var(--touch-target-standard);\n    height: var(--touch-target-standard);'));
    assert.ok(css.includes('background: linear-gradient(90deg, rgba(233,69,96,0.12) 0%, transparent 70%), #1e1e38;'));
});

runTest('建設カードの色filterはカードsection内だけで安全に追従する', () => {
    const css = readSunsetStyles();
    assert.ok(css.includes('--build-filter-sticky-top: max(8px, env(safe-area-inset-top, 0px));'));
    assert.ok(css.includes('--build-filter-focus-clearance: calc(var(--build-filter-sticky-top) + var(--touch-target-compact) + 22px);'));
    const filterMatch = css.match(/\.card-filter-bar\s*{([\s\S]*?)}/);
    assert.ok(filterMatch);
    assert.ok(filterMatch[1].includes('position: sticky;'));
    assert.ok(filterMatch[1].includes('top: var(--build-filter-sticky-top);'));
    assert.ok(filterMatch[1].includes('z-index: 40;'));
    assert.ok(css.includes('.build-card-section {\n    position: relative;'));
    assert.ok(css.includes('scroll-margin-top: var(--build-filter-focus-clearance);'));
    assert.ok(css.includes('--z-pwa-banner: 500;'));
    assert.ok(css.includes('--z-pending-modal: 600;'));
    assert.ok(css.includes('--z-modal: 1000;'));
});

runTest('建設カードの判断情報は狭い画面でも読める文字サイズを保つ', () => {
    const css = readSunsetStyles();
    const rule = selector => {
        const escapedSelector = selector.replace(/\./g, '\\.');
        const match = css.match(new RegExp(`^${escapedSelector}\\s*{([^}]*)}`, 'm'));
        assert.ok(match, `${selector} rule exists`);
        return match[1];
    };
    assert.ok(rule('.card-dice-num').includes('font-size: 13px;'));
    assert.ok(rule('.card-category-tag').includes('font-size: 10px;'));
    assert.ok(rule('.card-name').includes('font-size: 13px;'));
    assert.ok(rule('.card-cost').includes('font-size: 13px;'));
    assert.ok(rule('.card-effect').includes('font-size: 11px;'));
    assert.ok(rule('.card-effect').includes('line-height: 1.45;'));
});

runTest('player setting select は local/online とも programmatic label を持つ', () => {
    const local = fs.readFileSync(path.join(__dirname, '../../..', 'js/localPlayerSettings.js'), 'utf8');
    const online = fs.readFileSync(path.join(__dirname, '../../..', 'js/onlinePlayerSettings.js'), 'utf8');

    assert.ok(local.includes('aria-label=\"プレイヤー${index + 1}の種類\"'));
    assert.ok(online.includes('aria-label=\"プレイヤー${index + 1}の種類\"'));
});

runTest('タイトルのテーマ名は狭い画面でも読める短い表示にする', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    assert.ok(html.includes('<option value="sunset">夕暮れの街</option>'));
    assert.ok(!html.includes('夕暮れの街（プレビュー）'));
});

runTest('タイトルのselectはテーマに馴染む暗色と明確なfocus表示を持つ', () => {
    const css = readSunsetStyles();
    const playerSelect = css.match(/\.player-setting-select\s*{([^}]*)}/);
    assert.ok(playerSelect);
    assert.ok(playerSelect[1].includes('background-color: #121225;'));
    assert.ok(playerSelect[1].includes('color-scheme: dark;'));
    assert.ok(css.includes('.player-setting-select:focus-visible,\n.design-switcher select:focus-visible'));
    assert.ok(css.includes('html[data-design="sunset"] .player-setting-select,\nhtml[data-design="sunset"] .design-switcher select'));
    assert.ok(css.includes('background-color: #1b2b3a;'));
});

runTest('夕暮れタイトルはクラシック夜景canvasを重ねず背景色を統一する', () => {
    const css = readSunsetStyles();
    assert.ok(css.includes('html[data-design="sunset"] #cityCanvas { display: none; }'));
    const sunsetTitle = css.match(/html\[data-design="sunset"\] body:not\(\.accessibility-high-contrast\) #titleScreen\s*{([^}]*)}/);
    assert.ok(sunsetTitle);
    assert.ok(sunsetTitle[1].includes('background: transparent;'));
    const sunsetViewport = css.match(/html\[data-design="sunset"\]:has\(body > #titleScreen:not\(\[data-layout-display="none"\]\)\):not\(:has\(body\.accessibility-high-contrast\)\)\s*{([^}]*)}/);
    assert.ok(sunsetViewport);
    assert.ok(sunsetViewport[1].includes('#172a38 100%'));
    assert.ok(!sunsetViewport[1].includes('#30273b'));
});

runTest('スマートフォンの夕暮れタイトルは主役の街景を設定カードの横幅まで広げる', () => {
    const css = readSunsetStyles();
    assert.match(css, /@media \(max-width: 759px\)\s*{\s*html\[data-design="sunset"\] \.sunset-hero\s*{[^}]*width: calc\(100% \+ 32px\);[^}]*margin: 12px -16px;/);
    assert.ok(css.includes('html[data-design="sunset"] .sunset-hero img { border-radius: 16px; }'));
    assert.match(css, /@media \(max-width: 759px\)\s*{\s*\/\* Put the way to play ahead of the visual preference on phones\. \*\/\s*html\[data-design="sunset"\] \.tab-bar { order: 1; }\s*html\[data-design="sunset"\] \.design-switcher { order: 2; }/);
    assert.ok(css.includes('html[data-design="sunset"] .title-about { order: 5; }'));
    assert.ok(css.includes('html[data-design="sunset"] .legal-links { order: 7; }'));
});

runTest('夕暮れの結果画面は対戦画面と同じ青緑のパネル・操作色を使う', () => {
    const css = readSunsetStyles();
    const winnerPanel = css.match(/html\[data-design="sunset"\] body:not\(\.accessibility-high-contrast\)\.game-finished \.status\s*{([^}]*)}/);
    assert.ok(winnerPanel);
    assert.ok(winnerPanel[1].includes('#1d3548'));
    assert.ok(winnerPanel[1].includes('#172a3a'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .winner-screen .winner-secondary-action'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .winner-stats-row.highlight'));
});

runTest('320px以下の勝者見出しは標準的な名前を一行で表示する', () => {
    const css = readSunsetStyles();
    assert.match(css, /@media \(max-width: 360px\)\s*{[^}]*\.winner-title\s*{\s*font-size: 20px;/);
});

runTest('夕暮れの勝利トロフィーは独自のメダル枠で結果画面の主役になる', () => {
    const css = readSunsetStyles();
    const trophy = css.match(/html\[data-design="sunset"\] body:not\(\.accessibility-high-contrast\) \.winner-trophy-art\s*{([^}]*)}/);
    assert.ok(trophy);
    assert.ok(trophy[1].includes('border-radius: 50%;'));
    assert.ok(trophy[1].includes('radial-gradient(circle at 50% 36%'));
    assert.ok(trophy[1].includes('box-shadow: 0 0 0 4px'));
});

runTest('夕暮れテーマはセットアップ・オンライン・統計タブの選択色を統一する', () => {
    const css = readSunsetStyles();
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .tab-bar'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .online-tabs'));
    assert.ok(css.includes('background: #29465a;'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .stats-filter-btn.active'));
    assert.ok(css.includes('background: linear-gradient(145deg, #1c3346, #192e40);'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .text-input'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .setup-secondary-action'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) #pwaInstallBanner'));
    assert.match(css, /html\[data-design="sunset"\] body:not\(\.accessibility-high-contrast\) #pwaInstallBanner\s*\{[^}]*width:\s*calc\(100% - 24px\);[^}]*border-radius:\s*16px;/);
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .pwa-banner-btn'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .player-cards .card-badge'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast):not(.game-finished) .status'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .log-container .log'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .log-container .log-summary'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .player-landmarks .landmark-badge:not(.built)'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .landmark-badge-icon'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .player-kind-icon'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .player-coins'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .card-filter-bar'));
    assert.ok(css.includes('html[data-design="sunset"] body:not(.accessibility-high-contrast) .card-filter-btn.active'));
});

runTest('見やすさ設定は保存可能な4操作と適用classを提供する', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const css = readSunsetStyles();
    for (const id of [
        'accessibilityFontScale', 'accessibilityReducedMotion',
        'accessibilityHighContrast', 'soundVolume',
    ]) {
        assert.match(html, new RegExp(`id="${id}"[^>]*data-ui-change="onAccessibilitySettingsChange"`));
    }
    assert.match(css, /\.accessibility-large-text/);
    assert.match(css, /\.accessibility-high-contrast/);
    assert.match(css, /\.accessibility-reduced-motion/);
    assert.match(css, /scroll-behavior:\s*auto\s*!important/);
});
