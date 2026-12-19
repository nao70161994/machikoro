const { test, expect } = require('@playwright/test');
const { stubAds, selectDesignTheme } = require('./helpers/title');

test.use({ video: 'on' });

const sizes = [{ width: 320, height: 720 }, { width: 844, height: 390 }, { width: 1440, height: 900 }];
for (const theme of ['classic', 'sunset', 'plaza', 'cardboard']) {
    test(`完成前後の街と勝者の施設を縦横とPCで確認する ${theme}`, { tag: '@pr-browser' }, async ({ page }, testInfo) => {
        await stubAds(page);
        await page.setViewportSize(sizes[0]);
        await page.goto('/');
        await selectDesignTheme(page, theme);
        await page.locator('.setup-quick-play').click();
        await expect(page.locator('#gameScreen')).toBeVisible();
        await page.evaluate(() => {
            const state = GameRuntimeState.runtime.snapshot();
            cancelCpuSchedule('town-finish');
            const game = state.game;
            game.currentPlayerIndex = state.cpuPlayers.findIndex(cpu => !cpu);
            const player = game.currentPlayer();
            player.name = 'みなと';
            player.coins = 30;
            player.cards = ['麦畑', 'パン屋', '牧場', '森林', 'カフェ', 'チーズ工場', 'サンマ漁船', 'リンゴ園']
                .map(name => createCardByName(name));
            for (const name of getEnabledLandmarkSelection()) player.landmarks[name] = name !== '空港';
            render();
        });
        async function capture(stage) {
            const resultSizes = [{ width: 320, height: 568 }, { width: 390, height: 844 }, ...sizes];
            for (const size of stage === 'result' ? resultSizes : sizes) {
                await page.setViewportSize(size);
                await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
                if (theme === 'classic' && stage === 'result') {
                    const street = page.locator('#status .town-street');
                    await expect(street.locator('.town-district-roads')).toBeHidden();
                    await expect(street.locator('.town-building').first()).toBeInViewport();
                }
                if (stage === 'result') {
                    const layout = await page.evaluate(() => {
                        const bounds = selector => {
                            const rect = document.querySelector(selector)?.getBoundingClientRect();
                            return rect ? [rect.x, rect.y, rect.width, rect.height].map(Math.round) : null;
                        };
                        return {
                            town: bounds('#status .winner-screen .town-street, #status .winner-screen .winner-panorama'),
                            rematch: bounds('#winnerRematchButton'),
                        };
                    });
                    console.log('town-result', theme, size.width, JSON.stringify(layout));
                    await expect(page.locator('.winner-title')).toBeInViewport({ ratio: 0.99 });
                    await expect(page.locator('.winner-decisive-landmark')).toHaveText('最後の一棟 空港');
                    await expect(page.locator('.winner-decisive-landmark')).toBeInViewport({ ratio: 0.99 });
                    await expect(page.locator('#winnerRematchButton')).toBeInViewport({ ratio: 0.99 });
                    const artwork = page.locator(theme === 'cardboard'
                        ? '#status .winner-panorama' : '#status .winner-screen .town-street');
                    await expect(artwork).toBeInViewport({ ratio: 0.95 });
                    await expect(artwork.locator('.sunset-facility-art')).toHaveCount(theme === 'cardboard' ? 6 : 14);
                    if (theme === 'cardboard') {
                        await expect(artwork.locator('.winner-last-build')).toHaveText('空港');
                        await expect(artwork.locator('.winner-last-build svg')).toBeInViewport({ ratio: 0.99 });
                    }
                    await expect(page.locator('.winner-title')).toContainText('みなと');
                    expect(await page.locator('.winner-screen').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
                }
                const sizeLabel = size.height === 568 ? '320x568' : size.width;
                await page.screenshot({ path: testInfo.outputPath(`${theme}-${stage}-${sizeLabel}.png`), scale: 'css' });
                if (stage === 'town' && theme === 'cardboard' && size.width > 320) {
                    // Also capture the settled inspection camera after its resize debounce.
                    await page.waitForTimeout(500);
                    await page.screenshot({ path: testInfo.outputPath(`cardboard-settled-${size.width}.png`), scale: 'css' });
                }
            }
        }
        await capture('town');
        await page.evaluate(() => {
            const { game } = GameRuntimeState.runtime.snapshot();
            game.phase = GAME_PHASES.BUILD;
            if (!game.buildLandmark(LANDMARK_NAMES.AIRPORT)) throw new Error('空港を完成できません');
            render();
        });
        await expect(page.locator('.winner-screen')).toBeVisible();
        await expect(page.locator('#confettiCanvas')).toBeHidden();
        await capture('result');
        if (theme === 'cardboard') {
            await page.setViewportSize(sizes[1]);
            const summary = page.locator('.winner-collection-details > summary');
            const panorama = page.locator('#status .winner-panorama');
            await expect(panorama).toBeInViewport({ ratio: 0.95 });
            await expect(panorama.locator('.town-backdrop')).toBeVisible();
            await expect(panorama.locator('.sunset-facility-art')).toHaveCount(6);
            await expect(summary).toHaveAccessibleName('勝者の施設を見る');
            await summary.click();
            await expect(panorama).toBeHidden();
            await expect(page.locator('.cardboard-winner-collection')).toBeVisible();
            await page.screenshot({ path: testInfo.outputPath('collection-844.png'), scale: 'css' });
            await summary.click();
            await expect(page.locator('.cardboard-winner-collection')).toBeHidden();
            await expect(panorama).toBeVisible();
        }
        await page.locator('#winnerRestartButton').click();
        await expect(page.locator('#confirmOkBtn')).toBeVisible();
    });
}
