const { test, expect } = require('@playwright/test');
const { stubAds, selectDesignTheme } = require('./helpers/title');
const fs = require('fs/promises');
const path = require('path');
const { verifyWinnerNotices } = require('./helpers/winner-notices');

for (const sample of [
    { theme: 'sunset', width: 390, height: 844 },
    { theme: 'classic', width: 390, height: 844 },
    { theme: 'classic', width: 1440, height: 900 },
    { theme: 'plaza', width: 844, height: 390 },
]) {
    test(`勝利の通知は完成した結果の後から操作できる ${sample.theme} ${sample.width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: sample.width, height: sample.height });
        await stubAds(page);
        await page.goto('/');
        await selectDesignTheme(page, sample.theme);
        await page.locator('.setup-quick-play').click();
        await expect(page.locator('#gameScreen')).toBeVisible();
        await page.evaluate(() => {
            const state = GameRuntimeState.runtime.snapshot();
            state.game.currentPlayerIndex = state.cpuPlayers.findIndex(cpu => !cpu);
            cancelCpuSchedule('winner-notices-review');
            showTurnAnnouncer(state.game.currentPlayer().name, false, state.game.currentPlayerIndex);
            for (const name of getEnabledLandmarkSelection()) {
                if (Player.isKnownLandmark(name)) state.game.currentPlayer().landmarks[name] = true;
            }
            render();
            document.getElementById('pwaUpdateBanner').style.display = 'block';
            document.body.classList.add('pwa-banner-open');
        });
        await expect(page.locator('.winner-screen')).toBeVisible();
        await expect(page.locator('#turnAnnouncer')).toBeHidden();
        expect(await page.evaluate(() => turnAnnouncerTimerController.snapshot().timerAttached)).toBe(false);
        if (sample.theme === 'plaza' && sample.width === 844) {
            await expect(page.locator('#confettiCanvas')).toHaveCSS('display', 'block');
            const confettiReview = await page.evaluate(() => ({
                count: confettiPieces.length,
                maximumOpacity: Math.max(...confettiPieces.map(piece => piece.opacity)),
                allEnterFromTop: confettiPieces.every(piece => piece.launchY <= 0 && piece.launchY >= -96),
            }));
            expect(confettiReview.count).toBe(42);
            expect(confettiReview.maximumOpacity).toBeLessThanOrEqual(0.4);
            expect(confettiReview.allEnterFromTop).toBe(true);
            await page.waitForTimeout(500);
            const celebrationPath = testInfo.outputPath('plaza-winner-celebration-844x390.png');
            await page.screenshot({ path: celebrationPath, fullPage: false, animations: 'disabled' });
            await testInfo.attach('plaza-winner-celebration-844x390.png', {
                path: celebrationPath,
                contentType: 'image/png',
            });
            if (process.env.CARDBOARD_REVIEW_ARTIFACT_DIR) {
                const artifactDir = path.resolve(process.env.CARDBOARD_REVIEW_ARTIFACT_DIR);
                await fs.mkdir(artifactDir, { recursive: true });
                await fs.writeFile(path.join(artifactDir, 'plaza-winner-celebration-844x390.png'), await fs.readFile(celebrationPath));
            }
            const resultLayout = await page.evaluate(() => {
                const bounds = selector => {
                    const rect = document.querySelector(selector).getBoundingClientRect();
                    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
                };
                return {
                    viewport: { width: innerWidth, height: innerHeight },
                    title: bounds('.winner-title'),
                    town: bounds('.winner-screen .sunset-town'),
                    townArt: bounds('.winner-screen .sunset-town .town-street[data-town-layout="districts"]'),
                    stats: bounds('.winner-stats'),
                    rematch: bounds('#winnerRematchButton'),
                    share: bounds('.winner-share-actions'),
                    restart: bounds('#winnerRestartButton'),
                };
            });
            for (const [name, rect] of Object.entries(resultLayout).filter(([name]) => name !== 'viewport')) {
                expect(rect.left, `${name} stays inside the left edge`).toBeGreaterThanOrEqual(0);
                expect(rect.right, `${name} stays inside the right edge`).toBeLessThanOrEqual(resultLayout.viewport.width);
                expect(rect.top, `${name} stays inside the top edge`).toBeGreaterThanOrEqual(0);
                expect(rect.bottom, `${name} stays inside the first landscape viewport`).toBeLessThanOrEqual(resultLayout.viewport.height);
            }
            expect(resultLayout.town.left, 'the town sits beside the winner details').toBeGreaterThan(resultLayout.title.left);
            expect(resultLayout.townArt.bottom - resultLayout.townArt.top, 'the town art uses the landscape space for readable buildings').toBeGreaterThanOrEqual(160);
        }
        await verifyWinnerNotices(page);
        await page.locator('#winnerRestartButton').click();
        await page.locator('#confirmOkBtn').click();
        await expect(page.locator('#titleScreen')).toBeVisible();
        await expect(page.locator('#pwaResultNotices')).toHaveCount(0);
        expect(await page.locator('#pwaUpdateBanner').evaluate(banner => banner.parentElement === document.body)).toBe(true);
    });
}

test('同名の勝者と他席を320pxの結果画面で識別できる', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await stubAds(page);
    await page.goto('/');
    await selectDesignTheme(page, 'cardboard');
    await page.evaluate(() => {
        startGameNow(3, ['空', '陸', '空'].map(name => ({ type: 'human', name })));
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players[0].name = game.players[2].name = '空';
        game.players[1].name = '陸';
        game.currentPlayerIndex = 2;
        for (const name of getEnabledLandmarkSelection()) {
            if (Player.isKnownLandmark(name)) game.currentPlayer().landmarks[name] = true;
        }
        render();
    });
    const title = page.locator('.winner-title-name');
    await expect(title).toHaveText('席3 · 空');
    await expect(title).toBeInViewport();
    await expect(page.locator('.winner-stats')).toContainText('席1 · 空');
    await expect(page.locator('.winner-stats')).toContainText('席3 · 空');
    const screenshot = testInfo.outputPath('winner-duplicate-seats.png');
    await page.screenshot({ path: screenshot, animations: 'disabled' });
    await testInfo.attach('winner-duplicate-seats', { path: screenshot, contentType: 'image/png' });

    const summary = page.locator('.winner-collection-details > summary');
    await summary.focus();
    await summary.press('Enter');
    await expect(page.locator('.winner-collection-details')).toHaveJSProperty('open', true);
    expect(await summary.evaluate(element => {
        render();
        return element.isConnected && element === document.activeElement && element.parentElement.open;
    })).toBe(true);
});

test('横向きで文字を拡大しても手渡し先を読んで開始できる', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await stubAds(page);
    await page.goto('/');
    await page.evaluate(() => {
        document.documentElement.style.fontSize = '150%';
        applyHotseatHandoff({ visible: true, playerName: '席2 · プレイヤーあいうえお' });
    });
    const card = page.locator('.hotseat-handoff-card');
    const start = page.locator('#hotseatHandoffButton');
    await expect(card).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('handoff.png'), animations: 'disabled' });
    const bounds = await card.boundingBox();
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(320);
    await expect(page.locator('#hotseatHandoffName')).toBeInViewport();
    await start.scrollIntoViewIfNeeded();
    await expect(start).toBeInViewport({ ratio: 0.95 });
    await start.tap();
    await expect(card).toBeHidden();
});

test('保存した4人戦の結果から同じ設定で再戦する', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubAds(page);
    await page.goto('/');
    await selectDesignTheme(page, 'cardboard');
    await page.evaluate(() => {
        document.getElementById('cpuSpeed').value = '2300';
        startGameNow(4, ['東', '南', '西', '北'].map((name, i) => ({
            type: i === 3 ? 'cpu' : 'human', name, difficulty: 'strong',
        })));
        cancelCpuSchedule('save-review');
        const state = GameRuntimeState.runtime.snapshot();
        state.game.currentPlayerIndex = state.cpuPlayers.findIndex(cpu => !cpu);
        saveGameState();
    });
    await page.reload();
    await page.evaluate(() => {
        GameSetupState.runtime.replace({ selectedCount: 2, playerSettings: [
            { type: 'human', name: '別席' }, { type: 'cpu', difficulty: 'normal' },
        ] });
        document.getElementById('cpuSpeed').value = '500';
    });
    await page.locator('#btnResume').click();
    await expect(page.locator('#gameScreen')).toBeVisible();
    await page.evaluate(() => {
        const { game } = GameRuntimeState.runtime.snapshot();
        const targets = [...getEnabledLandmarkSelection()].filter(name => Player.isKnownLandmark(name));
        for (const player of game.players) {
            for (const name of targets) player.landmarks[name] = player === game.currentPlayer() || name !== targets.at(-1);
        }
        render();
    });
    await expect(page.locator('#winnerRematchButton')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('result-local.png'), scale: 'css' });
    await expect(page.locator('.winner-result-progress').filter({ hasText: /あと1棟.*コイン/ })).toHaveCount(3);
    expect(await page.locator('.winner-stats').evaluate(list =>
        list.scrollHeight <= list.clientHeight && list.scrollWidth <= list.clientWidth)).toBe(true);
    await page.locator('#winnerRematchButton').click();
    await page.locator('#confirmOkBtn').click();
    await expect(page.locator('.winner-screen')).toBeHidden();
    const rematch = await page.evaluate(() => {
        const { game, cpuPlayers } = GameRuntimeState.runtime.snapshot();
        return { seats: game.players.map((p, i) => cpuPlayers[i]?.difficulty || p.name).sort(),
            speed: GameSetupState.runtime.snapshot().cpuSpeed };
    });
    console.log('rematch-review', JSON.stringify(rematch));
    expect(rematch).toEqual({ seats: ['東', '南', '西', 'strong'].sort(), speed: 2300 });
    await page.evaluate(() => {
        cancelCpuSchedule('rematch-review');
        const { game } = GameRuntimeState.runtime.snapshot();
        for (const name of getEnabledLandmarkSelection()) {
            if (Player.isKnownLandmark(name)) game.currentPlayer().landmarks[name] = true;
        }
        render();
        render();
    });
    expect(await page.evaluate(() => loadStats().local.totalGames)).toBe(8);
    await page.locator('#winnerRestartButton').click();
    await expect(page.locator('#confirmModal')).toContainText('対戦結果を閉じて');
    await page.locator('#confirmOkBtn').click();
    await expect(page.locator('#titleScreen')).toBeVisible();
});

test('初回のCPU対戦で建設と相手の出目を追う', { tag: '@pr-browser' }, async ({ browser, baseURL }, testInfo) => {
    const viewport = { width: 390, height: 844 };
    const page = await browser.newPage({ baseURL, viewport, serviceWorkers: 'block',
        recordVideo: { dir: testInfo.outputPath('first-video'), size: viewport } });
    const capture = stage => page.screenshot({ path: testInfo.outputPath(`first-${stage}.png`), scale: 'css' });
    const guide = page.locator('#tutorialBox .plaza-guide-disclosure');
    const inspect = async stage => {
        await guide.locator('summary').click();
        await expect(guide.locator('.tutorial-body')).toBeVisible();
        await capture(stage);
        const text = await guide.locator('.tutorial-body').innerText();
        await guide.locator('summary').click();
        return text;
    };
    try {
        await stubAds(page);
        await page.goto('/');
        await expect(page.locator('.setup-quick-play')).toBeVisible();
        await capture('title');
        await page.evaluate(() => {
            window.initialRandom = Math.random;
            Math.random = () => 0.8;
        });
        await page.locator('.setup-quick-play').click();
        await expect(page.locator('#btnRoll')).toBeEnabled();
        await page.evaluate(() => {
            Math.random = window.initialRandom;
            const original = crypto.getRandomValues.bind(crypto);
            const rolls = [0, 1];
            Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value(buffer) {
                if (!rolls.length) return original(buffer);
                buffer[0] = rolls.shift();
                return buffer;
            } });
        });
        const opening = await inspect('opening');
        await page.locator('#btnRoll').click();
        const market = page.locator('#cardboardMarketDialog');
        await expect(page.locator('#btnSkip')).toBeEnabled();
        if (await market.isVisible()) await page.locator('#cardboardMarketClose').click();
        const choices = await inspect('choices');
        await page.locator('#btnBuildShortcut').click();
        await market.locator('[data-action="buildCard"][data-card-name="牧場"]').click();
        if (await page.locator('#confirmModal').isVisible()) await page.locator('#confirmOkBtn').click();
        if (await market.isVisible()) await page.locator('#cardboardMarketClose').click();
        await expect(page.locator('.cardboard-build-receipt-name')).toHaveText('牧場');
        const built = await inspect('built');
        const coins = () => page.evaluate(() => GameRuntimeState.runtime.snapshot().game.players[0].coins);
        const before = await coins();
        await page.locator('#btnSkip').click();
        await expect.poll(coins, { timeout: 10000 }).toBe(before + 1);
        await capture('income');
        console.log('first-play', { opening, choices, built });
    } finally {
        await page.close();
    }
});
