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
        const prompt = page.locator('#cardboardOpeningGuide');
        await expect(prompt).toBeInViewport({ ratio: 1 });
        await expect(prompt).toContainText('ランドマーク6つで勝利');
        await expect(prompt).toContainText('1で麦畑、2・3でパン屋から収入');
        const goal = page.locator('#cardboardSeats .cardboard-player-self .cardboard-next-landmark');
        await expect(goal.locator('.cardboard-goal-compact')).toHaveText('港 · 2コイン');
        await capture('opening-compact');
        const opening = await inspect('opening');
        await page.locator('#btnRoll').click();
        const market = page.locator('#cardboardMarketDialog');
        await expect(page.locator('#btnSkip')).toBeEnabled();
        if (await market.isVisible()) await page.locator('#cardboardMarketClose').click();
        expect(await page.evaluate(() => GameRuntimeState.runtime.snapshot().game.lastDiceResult)).toBe(1);
        await expect(prompt).toBeHidden();
        await expect(goal.locator('.cardboard-goal-compact')).toHaveText('港 · 建設可');
        const choices = await inspect('choices');
        await page.locator('#btnBuildShortcut').click();
        await expect(market).toHaveAccessibleDescription(/出目 1.*収支 \+1.*所持 4コイン.*目標.*麦畑で収入1コイン/);
        await market.locator('[data-action="buildCard"][data-card-name="牧場"]').click();
        await expect(page.locator('#confirmModal')).toBeHidden();
        await expect(market).toBeHidden();
        await expect(page.locator('#btnUndoShortcut')).toBeEnabled();
        await expect(page.locator('.cardboard-build-receipt-name')).toHaveText('牧場');
        await expect(goal.locator('.cardboard-goal-compact')).toHaveText('港 · 2コイン');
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

test('小画面で後手の初手にも目標を表示し、ガイド設定を即時反映する', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await stubAds(page);
    await page.goto('/');
    await page.evaluate(() => {
        replaceEnabledLandmarkSelection(['駅']);
        startGameNow(2, [{ type: 'human', name: '麦' }, { type: 'human', name: '花' }]);
        acceptHotseatHandoff();
        const game = GameRuntimeState.runtime.snapshot().game;
        game.rollDice(1);
        game.nextTurn();
        render();
    });
    await page.locator('#hotseatHandoffButton').click();
    const guide = page.locator('#cardboardOpeningGuide');
    const roll = page.locator('#btnRoll');
    await expect(guide).toContainText('ランドマーク「駅」で勝利');
    await expect(roll).toHaveAccessibleDescription(/ランドマーク「駅」で勝利/);
    await page.evaluate(() => setTutorialEnabled(false));
    await expect(guide).toBeHidden();
    await expect(roll).toHaveAccessibleDescription('');
    await page.evaluate(() => {
        onChangeTutorialLevel('advanced');
        setTutorialEnabled(true);
    });
    await expect(guide).toBeHidden();
    await page.evaluate(() => {
        document.body.classList.add('accessibility-large-text', 'accessibility-high-contrast');
        onChangeTutorialLevel('beginner');
    });
    await expect(guide).toBeInViewport({ ratio: 1 });
    await expect(guide).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(guide).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(roll).toBeInViewport({ ratio: 1 });
    expect(await guide.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const roll = document.getElementById('btnRoll').getBoundingClientRect();
        const table = document.getElementById('cardboardTableViewport').getBoundingClientRect();
        return element.scrollWidth <= element.clientWidth && table.bottom <= rect.top && rect.bottom <= roll.top;
    })).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('opening-second-320.png'), scale: 'css' });
    await roll.click();
    await expect(guide).toBeHidden();
});

test('ITベンチャーで所持0なら積立不可を説明し、確認してから次の手番へ進む', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubAds(page);
    await page.goto('/');
    const actor = await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: '麦' }, { type: 'human', name: '花' }]);
        acceptHotseatHandoff();
        const game = GameRuntimeState.runtime.snapshot().game;
        game.currentPlayer().addCard(createCardByName('ITベンチャー'));
        game.currentPlayer().coins = 0;
        game.phase = GAME_PHASES.BUILD;
        const index = game.currentPlayerIndex;
        game.nextTurn();
        render();
        return index;
    });
    const dialog = page.locator('#pendingModal');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('積立には1コイン必要です');
    await expect(dialog.locator('[data-action="resolveIT"][data-do-save="true"]')).toBeDisabled();
    const skip = dialog.getByRole('button', { name: '積み立てずに進む' });
    await expect(skip).toBeInViewport({ ratio: 1 });
    const read = () => page.evaluate(index => {
        const game = GameRuntimeState.runtime.snapshot().game;
        return [game.currentPlayerIndex, game.pendingIT, game.players[index].coins, game.players[index].itVentureCoins];
    }, actor);
    await page.screenshot({ path: testInfo.outputPath('it-no-coins.png'), scale: 'css' });
    expect(await read()).toEqual([actor, true, 0, 0]);
    await skip.click();
    await expect(dialog).toBeHidden();
    expect(await read()).toEqual([1 - actor, false, 0, 0]);
});
