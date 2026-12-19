const { test, expect } = require('@playwright/test');
const { stubAds } = require('./helpers/title');

test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 }, video: 'on' });

function readMatch(page) {
    return page.evaluate(() => {
        const { game, cpuPlayers } = GameRuntimeState.runtime.snapshot();
        return {
            players: game.players.map((p, i) => ({ name: p.name, cpu: Boolean(cpuPlayers[i]) })),
            targets: [...game.enabledLandmarks],
            actor: game.currentPlayerIndex, turn: game.turnCount, phase: game.phase,
            board: GameSnapshot.serializeUndoState(game, SHOP_STOCK, Number.MAX_SAFE_INTEGER),
        };
    });
}

async function rollOne(page) {
    // Fix only the next die. The initial wheat field supplies the fourth coin.
    await page.evaluate(() => {
        const random = crypto.getRandomValues.bind(crypto);
        Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value(buffer) {
            buffer[0] = 0;
            Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: random });
            return buffer;
        } });
    });
    await page.locator('#btnRoll').click();
    await expect.poll(async () => (await readMatch(page)).phase).toBe('build');
}

test('初回の手渡し対戦を回転・建設前再開・再戦して2局終える', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    const capture = name => page.screenshot({ path: testInfo.outputPath('journey-' + name + '.png'), scale: 'css' });
    await stubAds(page);
    await page.goto('/');
    await page.locator('#tabTournament').click();
    await page.locator('#designSwitcher > summary').click();
    await page.locator('#designThemeSelect').selectOption('cardboard');
    await page.locator('#tabLocal').click();
    await page.locator('#customGameSetup > summary').click();
    for (const index of [0, 1]) {
        await page.locator(`[data-ui-change="localPlayerType"][data-player-index="${index}"]`).selectOption('human');
    }
    await page.locator('#customGameSetup [data-ui-action="showCardSelect"]').click();
    const others = page.locator('#landmarkList [aria-pressed="true"]:not([data-landmark-name="駅"])');
    for (let remaining = await others.count(); remaining > 0; remaining--) await others.first().click();
    await page.locator('#cardSelectModal .card-select-confirm-btn').click();
    await page.locator('#btnStart').click();
    await page.locator('#confirmOkBtn').click();
    await expect(page.locator('#gameScreen')).toBeVisible();
    await capture('start');
    await page.setViewportSize({ width: 844, height: 390 });
    const overview = page.locator('[data-cardboard-camera="overview"]');
    if (!await overview.isVisible()) await page.locator('#cardboardMoreMenu > summary').click();
    await overview.click();
    const table = page.locator('#cardboardTableViewport');
    await expect.poll(() => table.evaluate(view => {
        const bounds = view.getBoundingClientRect();
        const boxes = [...view.querySelectorAll('.cardboard-player, #cardboardCenter')];
        return boxes.length === 3 && boxes.every(element => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && box.height > 0 && box.left >= bounds.left - 2 &&
                box.right <= bounds.right + 2 && box.top >= bounds.top - 2 && box.bottom <= bounds.bottom + 2;
        });
    })).toBe(true);
    await capture('overview');

    const initial = await readMatch(page);
    for (const round of [1, 2]) {
        const start = await readMatch(page);
        expect(start.players.map(p => p.name).sort()).toEqual(initial.players.map(p => p.name).sort());
        expect(start.players.map(p => p.cpu)).toEqual([false, false]);
        expect(start.targets).toEqual(['駅']);
        expect(start.board.playerCoins).toEqual([3, 3]);
        expect(start.board.playerCardNames).toEqual(initial.board.playerCardNames);
        expect(start.board.playerLandmarks.every(row => !row['駅'])).toBe(true);
        await rollOne(page);
        if (round === 1) {
            const saved = await readMatch(page);
            expect(saved.board.playerCoins).toEqual([4, 4]);
            await page.reload();
            await page.locator('#btnResume').click();
            await expect(page.locator('#gameScreen')).toBeVisible();
            expect(await readMatch(page)).toEqual(saved);
            await capture('resumed');
        } else {
            await page.locator('#btnSkip').click();
            if (await page.locator('#confirmModal').isVisible()) await page.locator('#confirmOkBtn').click();
            const handoff = page.locator('#hotseatHandoffButton');
            await expect(handoff).toBeVisible();
            const next = 1 - start.actor;
            await expect(page.locator('#hotseatHandoffName')).toContainText(start.players[next].name);
            await capture('handoff');
            await handoff.click();
            await expect(handoff).toBeHidden();
            expect((await readMatch(page)).actor).toBe(next);
            await rollOne(page);
            expect((await readMatch(page)).board.playerCoins).toEqual([5, 5]);
        }
        const market = page.locator('#cardboardMarketDialog');
        if (!await market.isVisible()) await page.locator('#cardboardPurchaseMarket').click();
        await page.locator('#cardboardMarketLandmarksTab').click();
        await market.locator('[data-action="buildLandmark"][data-landmark-name="駅"]').click();
        if (await page.locator('#confirmModal').isVisible()) await page.locator('#confirmOkBtn').click();
        await expect(page.locator('.winner-decisive-landmark')).toContainText('駅');
        await expect(page.locator('.winner-panorama')).toHaveAccessibleName('完成した街。駅');
        await expect(page.locator('.winner-last-build')).toHaveText('駅');
        await expect(page.locator('#winnerRematchButton')).toBeInViewport({ ratio: 0.99 });
        await capture('winner-' + round);
        const stats = await page.evaluate(() => loadStats());
        expect(stats.all.totalGames).toBe(round * 2);
        const reviewButton = page.locator('.winner-review-details > summary');
        await reviewButton.click();
        const review = page.locator('.winner-review');
        await expect(review).toBeVisible();
        const highlight = review.locator('.winner-income-highlight');
        await expect(highlight).toHaveCount(1);
        await expect(highlight).toContainText('麦畑 · 1回で1コイン');
        await expect(highlight).toContainText('同額のうち最後の発動');
        await expect(highlight.locator('.sunset-facility-art')).toBeVisible();
        if (round === 2) {
            for (const viewport of [{ width: 320, height: 720 }, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
                await page.setViewportSize(viewport);
                await review.locator('h3').scrollIntoViewIfNeeded();
                await highlight.scrollIntoViewIfNeeded();
                expect(await highlight.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
                await capture('recap-' + viewport.width);
            }
        }
        await reviewButton.click();
        expect(await page.evaluate(() => loadStats())).toEqual(stats);
        if (round === 1) {
            await page.locator('#winnerRematchButton').click();
            await page.locator('#confirmOkBtn').click();
            await expect(page.locator('.winner-screen')).toBeHidden();
        }
    }
    await expect(page.locator('#crashScreen')).toBeHidden();
});

test('同名の人間・CPU・人数の統計を切り替えても選択席とフォーカスが一致する', {
    tag: ['@pr-browser', '@mobile-a11y'],
}, async ({ page, browserName }, testInfo) => {
    await stubAds(page);
    await page.goto('/');
    await page.evaluate(() => {
        const stats = createDefaultStats();
        const bucket = wins => ({ ...stats.all, totalGames: 4, wins });
        stats.players['CPU（普通）'] = bucket(4);
        stats.cpuTypes['CPU（普通）'] = bucket(0);
        stats.players['人数:2'] = bucket(3);
        stats.playerCounts['2'] = bucket(1);
        localStorage.setItem('gameStats', JSON.stringify(stats));
    });
    await page.locator('#tabStats').click();
    const panel = page.locator('#tabContentStats');
    const ax = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    for (const [name, rate] of [
        ['プレイヤー別・CPU（普通）', '100%'], ['CPU別・CPU（普通）', '0%'],
        ['プレイヤー別・人数:2', '75%'], ['人数別・2人戦', '25%'],
    ]) {
        const button = panel.getByRole('button', { name, exact: true });
        await button.click();
        await expect(button).toBeFocused();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(panel.locator('[aria-pressed="true"]')).toHaveCount(1);
        await expect(panel.locator('.stats-big').nth(1)).toHaveText(rate);
        await expect(panel.locator('.stats-mode-label')).toHaveText(name + 'の成績');
        await expect(button).toHaveAccessibleDescription('勝率 ' + rate);
        await expect(panel.locator('[aria-pressed="false"][aria-describedby]')).toHaveCount(0);
        if (ax) {
            const { nodes } = await ax.send('Accessibility.getFullAXTree');
            const selected = nodes.filter(node => !node.ignored && node.role?.value === 'button' &&
                node.properties.some(p => p.name === 'pressed' && String(p.value.value) === 'true'));
            expect(selected.map(node => node.name.value)).toEqual([name]);
            expect(selected[0].description.value).toBe('勝率 ' + rate);
            expect(selected[0].properties.some(p => p.name === 'focused' && p.value.value === true)).toBe(true);
        }
    }
    await page.screenshot({ path: testInfo.outputPath('stats-filter.png'), scale: 'css' });
});
