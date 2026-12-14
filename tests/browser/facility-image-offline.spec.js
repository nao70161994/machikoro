const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');

test('生成した施設画像はSW保存後にオフライン再起動でも全件描ける', async ({ browser }, testInfo) => {
    test.setTimeout(180000);
    const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
    try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
        await page.goto('/');
        await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
        await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
        const assets = (await fs.readdir(path.resolve('icons/facility-art-images'))).filter(name => name.endsWith('.svg')).sort();
        const cached = await page.evaluate(async assets => {
            const keys = await caches.keys();
            const { hash } = await (await fetch('/api/version')).json();
            const activeCache = `machikoro-${hash}`;
            if (!keys.includes(activeCache)) throw new Error(`Active build cache missing: ${activeCache}`);
            const cache = await caches.open(activeCache);
            const entries = await Promise.all(assets.map(async name => {
                const response = await cache.match(`/icons/facility-art-images/${name}`);
                return { name, status: response?.status, svg: (await response?.text())?.includes('<svg') };
            }));
            return { keys, activeCache, entries };
        }, assets);
        await fs.writeFile(testInfo.outputPath('facility-images-cache.json'), JSON.stringify(cached, null, 2));
        expect(cached.entries).toHaveLength(50);
        expect(cached.entries.every(entry => entry.status === 200 && entry.svg)).toBe(true);
        await context.setOffline(true);
        const offlineProbe = await page.evaluate(async () => {
            const registrations = await navigator.serviceWorker.getRegistrations();
            const urls = ['/', '/index.html', '/icons/facility-art-images/field.svg'];
            const probes = await Promise.all(urls.map(async url => {
                try {
                    const response = await fetch(url, { cache: 'no-store' });
                    return { url, status: response.status, length: (await response.text()).length };
                } catch (error) { return { url, error: String(error) }; }
            }));
            return { controller: navigator.serviceWorker.controller?.scriptURL,
                workers: registrations.map(item => ({ active: item.active?.state, scope: item.scope })), probes };
        });
        await fs.writeFile(testInfo.outputPath('facility-images-offline-probe.json'), JSON.stringify(offlineProbe, null, 2));
        expect(offlineProbe.probes.every(probe => probe.status === 200)).toBe(true);
        await page.reload();
        const decoded = await page.evaluate(async assets => Promise.all(assets.map(async name => {
            const image = new Image();
            image.src = `/icons/facility-art-images/${name}`;
            await image.decode();
            return { name, width: image.naturalWidth, height: image.naturalHeight };
        })), assets);
        expect(decoded).toHaveLength(50);
        expect(decoded.every(image => image.width > 0 && image.height > 0)).toBe(true);
        expect(errors).toEqual([]);
        await fs.writeFile(testInfo.outputPath('facility-images-offline.json'), JSON.stringify({ cached, decoded, errors }, null, 2));
    } finally {
        await context.close();
    }
});

test('対局中のSW更新をキーで適用してオフライン再読込後に手番と在庫を復元する', async ({ browser }, testInfo) => {
    test.setTimeout(180000);
    const context = await browser.newContext({
        serviceWorkers: 'allow', viewport: { width: 390, height: 844 }, reducedMotion: 'reduce',
    });
    try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        let loads = 0;
        page.on('load', () => { loads++; });
        await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
        await page.goto('/');
        await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
        await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
        const snapshot = () => page.evaluate(() => {
            const game = GameRuntimeState.runtime.snapshot().game;
            const { players, currentPlayerIndex, phase, turnCount, shopStock } = GameSnapshot.serializeGameState(game, SHOP_STOCK);
            return { players, currentPlayerIndex, phase, turnCount, shopStock };
        });
        await page.evaluate(() => {
            startGameNow(2, [{ type: 'human', name: '更新前' }, { type: 'human', name: '再開後' }]);
            acceptHotseatHandoff();
            const game = GameRuntimeState.runtime.snapshot().game;
            game.rollDice(1);
            if (!game.buildCard(createCardByName('麦畑'))) throw new Error('麦畑を購入できません');
            SHOP_STOCK['麦畑']--;
            game.nextTurn();
            render();
            saveGameState();
        });
        const handoff = page.locator('#hotseatHandoffButton');
        await expect(handoff).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(handoff).toBeHidden();
        const before = await snapshot();
        expect(before.turnCount).toBe(1);
        expect(before.currentPlayerIndex).toBe(1);
        expect(before.shopStock['麦畑']).toBeGreaterThanOrEqual(0);
        await page.evaluate(async () => {
            // A different URL triggers a real second installation without deploying another build.
            await caches.open('machikoro-test-obsolete');
            await navigator.serviceWorker.register('/sw.js?upgrade-test=1');
        });
        const update = page.locator('#pwaUpdateBtn');
        await expect(update).toBeVisible({ timeout: 60000 });
        await expect(update).toHaveAccessibleName('今すぐ更新');
        await expect(page.locator('#gameScreen')).toBeVisible();
        await update.focus();
        await expect(update).toBeFocused();
        await page.screenshot({ path: testInfo.outputPath('waiting-update.png'), scale: 'css' });
        expect(await snapshot()).toEqual(before);
        expect(loads).toBe(1);
        await context.setOffline(true);
        await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
        await expect(page.locator('#btnResume')).toBeVisible();
        expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toContain('upgrade-test=1');
        expect(await page.evaluate(() => caches.keys())).not.toContain('machikoro-test-obsolete');
        await page.locator('#btnResume').press('Enter');
        await expect(page.locator('#gameScreen')).toBeVisible();
        expect(await snapshot()).toEqual(before);
        expect(loads).toBe(2);
        expect(errors).toEqual([]);
    } finally {
        await context.close();
    }
});
