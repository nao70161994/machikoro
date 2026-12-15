const { test, expect } = require('@playwright/test');
const { stubAds } = require('./helpers/title');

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
            // Each roll also reserves two dice for the tuna boat, even without a harbor.
            const rolls = [0, 0, 0, 1, 0, 0];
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
        expect(await page.evaluate(() => GameRuntimeState.runtime.snapshot().game.lastDiceResult)).toBe(1);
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
        expect(await page.evaluate(() => GameRuntimeState.runtime.snapshot().game.lastDiceResult)).toBe(2);
        await capture('income');
        console.log('first-play', { opening, choices, built });
    } finally {
        await page.close();
    }
});
