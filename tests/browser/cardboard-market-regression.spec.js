const { test, expect } = require('@playwright/test');

// Ordinary UI regression: SW update lifecycle has its own dedicated suite.
test.use({ serviceWorkers: 'block' });

async function prepare(page, viewport = { width: 390, height: 844 }, count = 4) {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
    await page.goto('/');
    await page.evaluate(count => {
        startGameNow(count, Array.from({ length: count }, (_, index) => ({ type: 'human', name: `街${index + 1}` })));
        GameRuntimeState.runtime.setCpuPlayers(Array(count).fill(null));
        cancelCpuSchedule('cardboard-market-regression');
        const game = GameRuntimeState.runtime.snapshot().game;
        game.currentPlayerIndex = 0;
        game.phase = GAME_PHASES.BUILD;
        game.players.forEach((player, index) => {
            player.name = `街${index + 1}`;
            player.coins = 30;
            player.cards = ['麦畑', 'パン屋', 'カフェ'].map(createCardByName);
        });
        game.log = [];
        game.addLog(LOG_TYPES.SYSTEM, `👤 ${game.currentPlayer().name}のターン`);
        setTutorialEnabled(false);
        render();
        acceptHotseatHandoff();
    }, count);
}
const state = page => page.evaluate(() => {
    const runtime = GameRuntimeState.runtime.snapshot();
    return GameSnapshot.serializeGameState(runtime.game, SHOP_STOCK, {
        pendingActionsFor: GameManager.serializedPendingActionsFor,
        undoState: runtime.undoState, logLimit: Number.MAX_SAFE_INTEGER,
    });
});

for (const count of [5, 10]) {
    test(`横卓の${count}人戦でも全員の所有カード・中央市場・主要操作を同時に保つ`, async ({ page }, testInfo) => {
        await prepare(page, { width: 844, height: 390 }, count);
        await expect(page.locator('#cardboardRoster button')).toHaveCount(count);
        await expect(page.locator('#cardboardSeats > .cardboard-player')).toHaveCount(count);
        expect(await page.evaluate(() => [...document.querySelectorAll('#cardboardSeats > .cardboard-player')].map(panel => ({
            index: Number(panel.dataset.playerIndex), cards: [...panel.querySelectorAll('.cardboard-card')].map(card => card.dataset.cardName).sort(),
        })).sort((a, b) => a.index - b.index))).toEqual(Array.from({ length: count }, (_, index) => ({ index, cards: ['カフェ', 'パン屋', '麦畑'] })));
        await expect.poll(() => page.evaluate(() => {
            const targets = [...document.querySelectorAll('#cardboardSeats > .cardboard-player .cardboard-header'),
                document.querySelector('#cardboardMarket .compact-market-buy'), document.getElementById('btnSkip')];
            return targets.flatMap(element => {
                if (!element) return ['missing'];
                const r = element.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 &&
                    r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 ? [] :
                    [{ target: element.id || element.className, rect: r.toJSON() }];
            });
        })).toEqual([]);
        await page.locator(`#cardboardRoster [data-cardboard-player-index="${count - 1}"]`).click();
        await expect(page.locator(`#cardboardSeats [data-player-index="${count - 1}"]`)).toBeVisible();
        const screenshot = testInfo.outputPath(`card-table-${count}p-landscape.png`);
        await page.screenshot({ path: screenshot });
        await testInfo.attach('多人数の横卓', { path: screenshot, contentType: 'image/png' });
    });
}

for (const width of [320, 390, 1440]) {
    for (const count of width === 1440 ? [5, 10] : [2, 3, 4, 5, 10]) {
        test(`適応盤面で所有施設と市場詳細へ到達できる ${width}px ${count}人`, async ({ page }, testInfo) => {
            await prepare(page, { width, height: width === 1440 ? 936 : 844 }, count);
            const before = await state(page);
            await expect(page.locator('#cardboardSeats > .cardboard-player')).toHaveCount(count);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
            await page.locator('#cardboardRoster [data-cardboard-player-index="0"]').click();
            const owned = page.locator('#cardboardSeats [data-player-index="0"] .cardboard-card').first();
            expect(await owned.evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(70);
            await owned.click();
            await expect(page.locator('#cardDetailModal')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(page.locator('#cardDetailModal')).toBeHidden();
            await page.locator('[data-cardboard-camera="market"]').click();
            const detail = page.locator('#cardboardMarket .compact-market-detail').first();
            await detail.click();
            await expect(page.locator('#cardDetailModal')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(page.locator('#cardDetailModal')).toBeHidden();
            if (count >= 5) {
                await page.locator(`#cardboardRoster [data-cardboard-player-index="${count - 1}"]`).click();
                await expect(page.locator(`#cardboardSeats [data-player-index="${count - 1}"]`)).toBeVisible();
            }
            expect(await state(page)).toEqual(before);
            const screenshot = testInfo.outputPath(`card-table-adaptive-${width}-${count}p.png`);
            await page.screenshot({ path: screenshot });
            await testInfo.attach('適応盤面の詳細操作後', { path: screenshot, contentType: 'image/png' });
        });
    }
}

test('専用市場の内部スクロールは所持金と在庫の再描画で先頭へ戻らない', async ({ page }) => {
    await prepare(page);
    const list = page.locator('#cardboardMarket .compact-market-facilities');
    await list.evaluate(element => { element.scrollTop = 120; });
    const before = await list.evaluate(element => element.scrollTop);
    expect(before).toBeGreaterThan(0);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players[0].coins++;
        SHOP_STOCK['麦畑'] = Math.max(0, SHOP_STOCK['麦畑'] - 1);
        render();
        acceptHotseatHandoff();
    });
    expect(await list.evaluate(element => element.scrollTop)).toBe(before);
});

test('専用市場と旧市場は各1つで4ビュー往復とログ開閉が正本を変えない', async ({ page }) => {
    await prepare(page);
    await page.evaluate(() => { setTutorialEnabled(true); render(); acceptHotseatHandoff(); });
    const before = await state(page);
    const logButton = page.locator('#cardboardLogToggle');
    await page.locator('#cardboardMoreMenu > summary').click();
    await logButton.click();
    await expect(logButton).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#gameLogContainer')).toBeVisible();
    expect(await page.evaluate(() => {
        const guide = document.getElementById('tutorialBox'), log = document.getElementById('gameLogContainer');
        if (getComputedStyle(guide).display === 'none') return true;
        const a = guide.getBoundingClientRect(), b = log.getBoundingClientRect();
        return a.bottom <= b.top || b.bottom <= a.top || a.right <= b.left || b.right <= a.left;
    })).toBe(true);
    await page.locator('#gameLogContainer .log-header').click();
    await expect(page.locator('#gameLogContainer')).toBeHidden();
    await expect(logButton).toHaveAttribute('aria-expanded', 'false');
    for (const theme of ['classic', 'sunset', 'plaza', 'cardboard']) {
        await page.evaluate(theme => {
            const select = document.getElementById('gameDesignThemeSelect');
            select.value = theme;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }, theme);
        await expect(page.locator('html')).toHaveAttribute('data-design', theme);
        await expect(page.locator('#buildMenu')).toHaveCount(1);
        await expect(page.locator('#cardboardMarket')).toHaveCount(1);
        await expect(page.locator('#cardboardMarket #buildMenu')).toHaveCount(0);
        expect(await state(page)).toEqual(before);
    }
    await page.locator('[data-cardboard-camera="market"]').click();
    await expect(page.locator('#cardboardMarket .compact-market-buy').first()).toBeVisible();
    expect(await state(page)).toEqual(before);
});

test('市場の絞込・目標・ガイド・ログは補助パネルを重ねずに開く', async ({ page }) => {
    await prepare(page, { width: 844, height: 390 });
    await page.evaluate(() => { setTutorialEnabled(true); render(); acceptHotseatHandoff(); });
    const filter = page.locator('#cardboardMarket .compact-market-filter-disclosure');
    const goals = page.locator('#cardboardMarket .compact-market-goal-disclosure');
    const guide = page.locator('#tutorialBox .plaza-guide-disclosure');
    await filter.locator('summary').click();
    await expect(filter).toHaveAttribute('open', '');
    await page.locator('#cardboardMarketLandmarksTab').click();
    await expect(goals).toHaveAttribute('open', '');
    await expect(filter).not.toHaveAttribute('open', '');
    await page.locator('#cardboardMarketClose').click();
    await guide.locator('summary').click();
    await expect(guide).toHaveAttribute('open', '');
    await guide.locator('summary').focus();
    await page.evaluate(() => render());
    await expect(guide.locator('summary')).toBeFocused();
    await expect(guide).toHaveAttribute('open', '');
    await expect(goals).not.toHaveAttribute('open', '');
    await page.locator('#cardboardMoreMenu > summary').click();
    await page.locator('#cardboardLogToggle').click();
    await expect(page.locator('#gameLogContainer')).toBeVisible();
    await expect(guide).not.toHaveAttribute('open', '');
    // Open the market through its live control while the log is still open.
    await page.locator('#btnBuildShortcut').click();
    await filter.locator('summary').click();
    await expect(filter).toHaveAttribute('open', '');
    await expect(page.locator('#gameLogContainer')).toBeHidden();
});

test('横卓の発動収支と休業枚数は上席でもカード内に収まる', async ({ page }, testInfo) => {
    await prepare(page, { width: 844, height: 390 });
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players.forEach(player => {
            player.cards = [createCardByName('カフェ'), createCardByName('カフェ')];
            player.dormantCards = [player.cards[0]];
        });
        game.phase = GAME_PHASES.ROLL;
        game.rollDice(3);
        // Dice resolution wakes dormant facilities. Exercise the renderer's
        // combined state explicitly after recording a real confirmed income.
        game.players.forEach(player => { player.dormantCards = [player.cards[0]]; });
        render();
        acceptHotseatHandoff();
    });
    const top = page.locator('#cardboardSeats [data-seat-position="top"] .cardboard-card');
    await expect(top.locator('.cardboard-activation')).toContainText('コイン');
    await expect(top.locator('.cardboard-activation')).toHaveAttribute('data-short-label', /^\+1コイン · \d+番目 · 1回$/);
    expect(await top.locator('.cardboard-activation').evaluate(element =>
        getComputedStyle(element, '::before').content.includes(element.dataset.shortLabel))).toBe(true);
    await expect(top.locator('.cardboard-dormant')).toContainText('休業 1枚');
    expect(await top.evaluate(card => {
        const box = card.getBoundingClientRect();
        const bands = [...card.querySelectorAll('.cardboard-dice, .cardboard-name, .cardboard-dormant, .cardboard-activation')];
        const overlap = bands.flatMap((first, index) => bands.slice(index + 1).flatMap(second => {
            const a = first.getBoundingClientRect(), b = second.getBoundingClientRect();
            return Math.min(a.right, b.right) > Math.max(a.left, b.left) + 0.25 &&
                Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 0.25
                ? [{ overlap: `${first.className}/${second.className}` }] : [];
        }));
        return overlap.concat([...card.querySelectorAll('.cardboard-dice, .cardboard-name, .cardboard-count, .cardboard-dormant, .cardboard-activation')].flatMap(element => {
            const rect = element.getBoundingClientRect();
            return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1 &&
                element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1 ? [] :
                [{ className: element.className, card: box.toJSON(), rect: rect.toJSON(),
                    css: ['display', 'font-size', 'line-height', 'padding', 'align-items', 'flex-shrink', 'height'].map(name => [name, getComputedStyle(element).getPropertyValue(name)]),
                    after: ['display', 'content', 'font-size', 'line-height', 'position', 'bottom'].map(name => [name, getComputedStyle(element, '::after').getPropertyValue(name)]),
                    scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
                    scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }];
        }));
    })).toEqual([]);
    const screenshot = testInfo.outputPath('card-table-income-dormant-landscape.png');
    await page.screenshot({ path: screenshot });
    await testInfo.attach('発動と休業の横卓', { path: screenshot, contentType: 'image/png' });
    await expect(page.locator('.cardboard-transfers')).toHaveCount(0);
    const settled = testInfo.outputPath('card-table-income-dormant-settled.png');
    await page.screenshot({ path: settled });
    await testInfo.attach('収支演出終了後の全席', { path: settled, contentType: 'image/png' });
});

test('横持ちの実出目と振り直し操作・市場・各席HUDが祖先でクリップされない', async ({ page }, testInfo) => {
    await prepare(page, { width: 844, height: 390 });
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players[0].landmarks[LANDMARK_NAMES.STATION] = true;
        game.players[0].landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
        game.phase = GAME_PHASES.ROLL;
        game.rollDice();
        game.selectDiceCount(true, 5, 1);
        render();
        acceptHotseatHandoff();
    });
    await expect(page.locator('#diceChoose')).toContainText(/5\s*\+\s*🎲?1（合計6）/u);
    await expect(page.locator('#diceChoose [data-action="skipReroll"]')).toBeEnabled();
    // Match the table regression's viewport AND clipping-ancestor contract.
    await expect.poll(() => page.evaluate(() => {
        const violations = [];
        const targets = [...document.querySelectorAll('#cardboardSeats > .cardboard-player .cardboard-header'),
            document.querySelector('#cardboardMarket .compact-market-buy'), document.getElementById('diceChoose')];
        for (const element of targets) {
            if (!element) { violations.push('missing'); continue; }
            const r = element.getBoundingClientRect();
            const label = element.className || element.id;
            if (!(r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1)) violations.push(`${label}: viewport`);
            for (let parent = element.parentElement; parent; parent = parent.parentElement) {
                const style = getComputedStyle(parent), p = parent.getBoundingClientRect();
                if (style.display === 'contents') continue;
                if (/(auto|scroll|hidden|clip)/.test(style.overflowY) && (r.top < p.top - 1 || r.bottom > p.bottom + 1)) violations.push(`${label}: vertical ${parent.id}`);
                if (/(auto|scroll|hidden|clip)/.test(style.overflowX) && (r.left < p.left - 1 || r.right > p.right + 1)) violations.push(`${label}: horizontal ${parent.id}`);
            }
        }
        if (document.documentElement.scrollHeight > innerHeight + 1) violations.push('page overflow');
        return violations;
    })).toEqual([]);
    const screenshot = testInfo.outputPath('card-table-reroll-landscape.png');
    await page.screenshot({ path: screenshot });
    await testInfo.attach('振り直し選択中の卓', { path: screenshot, contentType: 'image/png' });
    await expect(page.locator('#crashScreen')).toBeHidden();
});

// One controlled market covers every printed facility and both unavailable
// reasons. Refill captions exercise the longest stock label without changing
// the rule used to decide whether a facility can be built.
test('市場の全38施設は4画面で価格と在庫と建設不可理由をカード内に分けて表示する', { tag: ['@review-construction', '@review-profile'] }, async ({ page }, testInfo) => {
    await prepare(page);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.currentPlayer().coins = 3;
        game.currentPlayer().cards.push(createCardByName('公園'));
        SHOP_STOCK['公園']--;
        setCardFilter('');
        render();
    });
    const before = await state(page);
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 },
        { width: 844, height: 390 }, { width: 1440, height: 936 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => {
            GameRuntimeState.runtime.snapshot().game.marketSupply.pendingHighlightNames = CARDS.map(card => card.name);
            renderBuildMenu();
        });
        const facilities = page.locator('#cardboardMarket .compact-market-item:not(.compact-market-landmark)');
        await expect(facilities).toHaveCount(38);
        await expect.poll(() => facilities.evaluateAll(items => {
            const errors = [];
            const contains = (outer, inner) => inner.width > 0 && inner.height > 0 &&
                inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;
            for (const item of items) {
                const buy = item.querySelector('.compact-market-buy');
                const detail = item.querySelector('.compact-market-detail');
                const name = buy.dataset.cardName;
                if (detail.offsetHeight < 44 || buy.offsetHeight < 44 || detail.getBoundingClientRect().bottom > buy.getBoundingClientRect().top + 0.5) {
                    errors.push(`${name}: detail and purchase need separate 44px targets`);
                }
                const bounds = item.getBoundingClientRect();
                const cost = item.querySelector('.compact-market-price-cost');
                const reason = item.querySelector('.compact-market-price-reason');
                const stock = item.querySelector('.compact-market-stock');
                const textRect = element => {
                    const range = document.createRange();
                    range.selectNodeContents(element);
                    return range.getBoundingClientRect();
                };
                if (!cost || !stock) { errors.push(`${name}: missing footer`); continue; }
                const costRect = textRect(cost);
                const nameRect = textRect(item.querySelector('.compact-market-name'));
                const stockRect = stock.getBoundingClientRect();
                if (item.offsetWidth !== 160 || item.offsetHeight !== 132) errors.push(`${name}: outer dimensions`);
                if (getComputedStyle(cost).fontSize !== '14px' || getComputedStyle(stock, '::before').fontSize !== '10px') errors.push(`${name}: footer font`);
                if (item.querySelector('.compact-market-art').offsetWidth !== item.querySelector('.compact-market-buy').clientWidth) errors.push(`${name}: art lost full card width`);
                if (item.querySelector('.compact-market-art').offsetHeight !== 50 || getComputedStyle(item.querySelector('.compact-market-name')).fontSize !== '13px') errors.push(`${name}: art/name changed`);
                if (!contains(bounds, nameRect) || nameRect.bottom > costRect.top) errors.push(`${name}: name clipped or overlaps cost ${JSON.stringify({ name: nameRect.toJSON(), cost: costRect.toJSON(), card: bounds.toJSON() })}`);
                const dice = item.querySelector('.compact-market-dice');
                if (!contains(bounds, dice.getBoundingClientRect()) || textRect(dice).right > stockRect.left) errors.push(`${name}: dice clipped or overlaps stock`);
                if (!contains(bounds, costRect) || !contains(bounds, stockRect)) errors.push(`${name}: cost/stock clipped`);
                if (costRect.right > stockRect.left && costRect.left < stockRect.right && costRect.bottom > stockRect.top && costRect.top < stockRect.bottom) errors.push(`${name}: price overlaps stock`);
                if (reason && (getComputedStyle(reason).fontSize !== '10px' || !contains(bounds, textRect(reason)) || textRect(reason).top < costRect.bottom)) errors.push(`${name}: reason clipped or overlaps cost ${JSON.stringify({ font: getComputedStyle(reason).fontSize, lineHeight: getComputedStyle(reason).lineHeight, cost: costRect.toJSON(), reason: textRect(reason).toJSON(), card: bounds.toJSON() })}`);
                if (!stock.dataset.shortStock.includes('補充')) errors.push(`${name}: refill label missing`);
            }
            return errors;
        }), `${viewport.width}pxの全施設footer`).toEqual([]);
        const names = await facilities.locator('.compact-market-buy').evaluateAll(buttons => buttons.map(button => button.dataset.cardName).sort());
        expect(names).toEqual(await page.evaluate(() => CARDS.map(card => card.name).sort()));
        await expect(facilities.locator('.compact-market-price-reason').filter({ hasText: '所有済み' })).toHaveCount(1);
        expect(await facilities.locator('.compact-market-price-reason').filter({ hasText: /あと\d+コイン/ }).count()).toBeGreaterThan(0);
        await page.screenshot({ path: testInfo.outputPath(`market-footer-${viewport.width}.png`) });
    }
    expect(await state(page)).toEqual(before);
});

test('市場の絵で効果を読み、ドラッグでは建てず、価格ボタンだけで購入する', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await prepare(page);
    const before = await state(page);
    await page.locator('#cardboardPurchaseMarket').click();
    const market = page.locator('#cardboardMarketDialog');
    const face = market.locator('.compact-market-detail[data-card-name="麦畑"]');
    const buy = market.locator('.compact-market-buy[data-card-name="麦畑"]');
    const art = face.locator('.compact-market-art');
    await expect(face.locator('.compact-market-effect')).toBeVisible();
    const ranch = market.locator('.compact-market-detail[data-card-name="牧場"]');
    await expect(ranch.locator('.compact-market-effect')).toContainText('誰の手番でも +1コイン');
    for (const size of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(size);
        await expect(face).toBeInViewport({ ratio: 1 });
        await expect(ranch).toBeInViewport({ ratio: 1 });
        await expect(buy).toBeInViewport({ ratio: 1 });
        await expect(market.locator('.compact-market-buy[data-card-name="牧場"]')).toBeInViewport({ ratio: 1 });
    }
    await expect(face.locator('.compact-market-effect')).toContainText('誰の手番でも +1コイン');
    await expect(face.locator('.compact-market-stock')).toBeVisible();
    await expect(buy).toHaveText('1コインで建設');
    await expect(buy).toHaveAccessibleName(/麦畑.*1コインで建設/);
    await expect(market.locator('.compact-market-detail[data-card-name="パン屋"] .compact-market-effect')).toContainText('自分の手番');
    await expect(market.locator('.compact-market-detail[data-card-name="カフェ"] .compact-market-effect')).toContainText('相手の手番');
    await page.screenshot({ path: testInfo.outputPath('market-prices-and-effects.png'), scale: 'css' });
    const faceBox = await art.boundingBox();
    const buyBox = await buy.boundingBox();
    expect(buyBox.height).toBeGreaterThanOrEqual(44);
    await page.mouse.move(faceBox.x + faceBox.width / 2, faceBox.y + faceBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(buyBox.x + buyBox.width / 2, buyBox.y + buyBox.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('#cardDetailModal')).toBeHidden();
    expect(await state(page)).toEqual(before);
    await art.click();
    await expect(page.locator('#cardDetailTitle')).toHaveText('麦畑');
    await page.keyboard.press('Escape');
    await expect(face).toBeFocused();
    expect(await state(page)).toEqual(before);
    await buy.click();
    const after = await state(page);
    expect(after.builtThisTurn).toBe(true);
    expect(after.shopStock['麦畑']).toBe(before.shopStock['麦畑'] - 1);
});

test('投げる前に市場を閲覧しても価格と詳細が読め、全品が不足表示にならない', async ({ page }) => {
    await prepare(page);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.phase = GAME_PHASES.ROLL;
        game.currentPlayer().coins = 0;
        render();
    });
    const before = await state(page);
    await page.locator('#cardboardPurchaseMarket').click();
    const dialog = page.locator('#cardboardMarketDialog');
    const shelf = dialog.locator('.compact-market-facilities');
    await expect(shelf.locator('.compact-market-buy:enabled')).toHaveCount(0);
    await expect(shelf.locator('.compact-market-unavailable, .compact-market-price-reason')).toHaveCount(0);
    await expect(shelf.locator('.compact-market-item').first()).toHaveCSS('border-top-style', 'solid');
    await expect(shelf.locator('.compact-market-price').first()).toContainText('建設');
    await shelf.locator('.compact-market-art').first().click();
    await expect(page.locator('#cardDetailModal')).toBeVisible();
    expect(await state(page)).toEqual(before);
});

test('市場詳細からアプリを切り替えて戻っても元の棚と詳細ボタンに復帰する', async ({ page }) => {
    await prepare(page);
    await page.locator('#cardboardPurchaseMarket').click();
    const dialog = page.locator('#cardboardMarketDialog');
    const shelf = dialog.locator('.compact-market-facilities');
    const detail = shelf.locator('.compact-market-detail').last();
    await detail.scrollIntoViewIfNeeded();
    const offset = await shelf.evaluate(element => element.scrollTop);
    expect(offset).toBeGreaterThan(0);
    await detail.click();
    await expect(page.locator('#cardDetailModal')).toBeVisible();
    await page.evaluate(() => {
        for (const hidden of [true, false]) {
            Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));
        }
        delete document.hidden;
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(detail).toBeFocused();
    await expect.poll(() => shelf.evaluate(element => element.scrollTop)).toBe(offset);
});

test('キーボードでログを開閉すると見出しからメニューに戻る', async ({ page }) => {
    await prepare(page);
    const summary = page.locator('#cardboardMoreMenu > summary');
    await summary.press('Enter');
    await page.locator('#cardboardLogToggle').press('Enter');
    await expect(page.locator('#gameLogContainer .log-header')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#gameLogContainer')).toBeHidden();
    await expect(summary).toBeFocused();
});

test('過去ログを閲覧中は追記後も位置とキーボードフォーカスを保つ', { tag: '@pr-card-table' }, async ({ page }) => {
    await prepare(page);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        for (let i = 0; i < 300; i++) game.addLog(LOG_TYPES.GAIN, `🌾 街${i}の麦畑発動 +1コイン`);
        render();
    });
    await page.locator('#cardboardMoreMenu > summary').press('Enter');
    await page.locator('#cardboardLogToggle').press('Enter');
    const log = page.locator('#log');
    const button = log.locator('button[data-log-message*="街150の"]');
    await button.focus();
    await button.scrollIntoViewIfNeeded();
    const top = (await button.boundingBox()).y;
    expect(await log.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await page.evaluate(() => {
        GameRuntimeState.runtime.snapshot().game.addLog(LOG_TYPES.SYSTEM, '次の手番');
        render();
    });
    await expect(button).toBeFocused();
    expect(Math.abs((await button.boundingBox()).y - top)).toBeLessThan(2);
});

async function expectRevealThenBuild(page, button, key, before) {
    const name = await button.getAttribute('data-card-name');
    await expect(button).toBeFocused();
    await expect(button).not.toBeInViewport();
    await page.keyboard.down(key);
    await expect(button).toBeInViewport();
    await page.keyboard.down(key); // Auto-repeat after the scroll must not buy the card.
    await page.keyboard.up(key);
    await expect(button).toBeFocused();
    expect(await state(page)).toEqual(before);
    await expect(page.locator('#cardboardMarketDialog')).toBeVisible();

    await page.keyboard.press(key);
    const after = await state(page);
    expect(after.builtThisTurn).toBe(true);
    expect(after.shopStock[name]).toBe(before.shopStock[name] - 1);
}

test('市場の固定見出しは選択カードに覆われず、隠れた詳細は再表示してから開く', async ({ page }) => {
    await prepare(page, { width: 320, height: 568 });
    await page.locator('#cardboardPurchaseMarket').click();
    await page.locator('#cardboardMarketLandmarksTab').click();
    const info = page.locator('#cardboardMarket .compact-market-landmarks .compact-market-detail').first();
    await page.keyboard.press('Tab');
    await info.focus();
    await info.evaluate(button => {
        const dialog = button.closest('dialog');
        const header = dialog.querySelector('.cardboard-market-dialog-header');
        // Details now occupy the entire card face. Hide the face completely
        // and keep its lower right corner beneath the sticky close button.
        dialog.scrollTop += button.getBoundingClientRect().bottom - header.getBoundingClientRect().bottom + 4;
    });
    const header = page.locator('.cardboard-market-dialog-header');
    const bottom = await header.evaluate(element => element.getBoundingClientRect().bottom);
    expect(await info.evaluate(button => button.getBoundingClientRect().bottom)).toBeLessThanOrEqual(bottom);
    await expect(info).toBeFocused();
    // Playwright click (even trial) scrolls the dialog and reveals the card.
    expect(await info.evaluate(button => {
        const rect = button.getBoundingClientRect();
        const close = document.getElementById('cardboardMarketClose').getBoundingClientRect();
        const x = (Math.max(rect.left, close.left) + Math.min(rect.right, close.right)) / 2;
        const y = (Math.max(rect.top, close.top) + Math.min(rect.bottom, close.bottom)) / 2;
        return x > rect.left && x < rect.right && y > rect.top && y < rect.bottom &&
            Boolean(document.elementFromPoint(x, y)?.closest('#cardboardMarketClose'));
    })).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.locator('#cardDetailModal')).toBeHidden();
    expect(await info.evaluate(button => button.getBoundingClientRect().top)).toBeGreaterThanOrEqual(bottom);
    await page.keyboard.press('Enter');
    await expect(page.locator('#cardDetailModal')).toBeVisible();
});

for (const key of ['Enter', 'Space']) {
    test(`縦に溢れた市場で画面外の建設を防ぎ、押し直すと建設する ${key}`, async ({ page }) => {
        await prepare(page);
        await page.locator('#cardboardPurchaseMarket').click();
        const shelf = page.locator('#cardboardMarketDialog .compact-market-facilities');
        const before = await state(page);
        const button = shelf.locator('.compact-market-buy:not(:disabled)').first();
        await button.focus();
        await shelf.evaluate(element => { element.scrollTop = element.scrollHeight; });
        await expectRevealThenBuild(page, button, key, before);
    });
}

test('横に溢れた市場で矢印は同種のボタンへ移動し画面外の建設を防ぐ', async ({ page }) => {
    await prepare(page);
    await page.locator('#cardboardPurchaseMarket').click();
    const shelf = page.locator('#cardboardMarketDialog .compact-market-facilities');
    // Force a single row independently of viewport-dependent column counts.
    await shelf.evaluate(element => {
        element.style.cssText = 'display:flex;overflow-x:auto;scroll-behavior:auto';
        for (const item of element.children) item.style.flex = '0 0 180px';
    });
    const before = await state(page);
    const buttons = shelf.locator('.compact-market-buy:not(:disabled)');
    await buttons.first().focus();
    for (let i = 1; i <= 4; i++) {
        await page.keyboard.press('ArrowRight');
        await expect(buttons.nth(i)).toBeFocused();
        await expect(buttons.nth(i)).toBeInViewport();
    }
    await shelf.evaluate(element => { element.scrollLeft = 0; });
    await expectRevealThenBuild(page, buttons.nth(4), 'Enter', before);
});
