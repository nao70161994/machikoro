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
        // Exercise overlap even when a slow screenshot outlasts the real effects.
        if (stage === 'built') {
            const visibility = await page.evaluate(() => {
                const board = document.getElementById('cardboardBoard');
                const original = document.getElementById('cardboardBuildNotice');
                const notice = original || document.createElement('div');
                notice.id = 'cardboardBuildNotice';
                if (!original) board.appendChild(notice);
                const layer = document.createElement('div');
                layer.className = 'cardboard-transfers cardboard-transfers-viewport';
                const coin = document.createElement('span');
                coin.className = 'cardboard-transfer';
                layer.appendChild(coin);
                document.body.appendChild(layer);
                const result = [notice, coin].map(element => getComputedStyle(element).visibility);
                layer.remove();
                if (!original) notice.remove();
                return result;
            });
            expect(visibility).toEqual(['hidden', 'hidden']);
            await expect(page.locator('.cardboard-build-receipt-name')).toHaveText('牧場');
        }
        expect(await guide.evaluate(box => {
            const rect = box.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
                box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight;
        })).toBe(true);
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
        expect(opening).toMatch(/ランドマーク.*麦畑は誰が振っても、1.*パン屋は自分が振ったときだけ、2・3/);
        expect(choices).toMatch(/麦畑を追加.*牧場を建設.*誰が振っても、2/);
        expect(built).toMatch(/牧場.*2で営業中の1枚につき1コイン.*相手の手番/);
    } finally {
        await page.close();
    }
});
