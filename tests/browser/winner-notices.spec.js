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

test('10人の長い同名席でも完成した街と再戦を最初に読める', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await stubAds(page);
    await page.goto('/');
    await selectDesignTheme(page, 'cardboard');
    const name = 'なかよし商店街の住人';
    await page.evaluate(name => {
        startGameNow(10, Array.from({ length: 10 }, (_, index) => ({ type: 'human', name: `席${index + 1}` })));
        const { game } = GameRuntimeState.runtime.snapshot();
        game.currentPlayerIndex = 9;
        game.players[0].name = game.players[9].name = name;
        const winner = game.currentPlayer();
        for (const target of game.enabledLandmarks) winner.landmarks[target] = target !== LANDMARK_NAMES.AIRPORT;
        winner.coins = Player.landmarkCost(LANDMARK_NAMES.AIRPORT);
        game.phase = GAME_PHASES.BUILD;
        if (!game.buildLandmark(LANDMARK_NAMES.AIRPORT)) throw new Error('空港を完成できません');
        document.body.classList.add('accessibility-high-contrast', 'accessibility-reduced-motion', 'accessibility-large-text');
        document.documentElement.style.fontSize = '150%';
        render();
    }, name);
    await expect(page.locator('.winner-title-name')).toHaveText(`席10 · ${name}`);
    await expect(page.locator('.winner-title')).toHaveAccessibleDescription('最後の一棟 空港');
    await expect(page.locator('.winner-stats-row')).toHaveCount(10);
    await expect(page.locator('.winner-last-build')).toHaveText('空港');
    expect(await page.locator('.winner-last-build').evaluate(element =>
        Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
    for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(viewport);
        for (const selector of ['.winner-title', '.winner-decisive-landmark', '.winner-panorama', '#winnerRematchButton']) {
            await expect(page.locator(selector)).toBeInViewport({ ratio: 0.99 });
        }
        expect(await page.locator('.winner-screen').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`winner-10-${viewport.width}.png`), scale: 'css' });
    }
    await page.locator('#winnerRematchButton').focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('.winner-stats')).toBeFocused();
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
