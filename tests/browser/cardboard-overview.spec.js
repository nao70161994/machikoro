const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');

// The release shard runs multiple Playwright invocations; later invocations
// clear test-results. Persist the reviewed captures in the existing CI artifact.
async function persistCardTableReview(page, viewport, stage, imagePath) {
    if (!process.env.CARDBOARD_REVIEW_ARTIFACT_DIR) return;
    const directory = path.resolve(process.env.CARDBOARD_REVIEW_ARTIFACT_DIR);
    await fs.mkdir(directory, { recursive: true });
    const name = `card-table-${viewport.width}-${stage}`;
    const geometry = await page.evaluate(() => {
        const table = document.getElementById('cardboardTableViewport');
        const world = document.getElementById('cardboardSeats');
        const market = document.getElementById('cardboardCenter');
        const owners = [...world.querySelectorAll(':scope > .cardboard-player')].map(owner => ({
            index: Number(owner.dataset.playerIndex),
            cards: [...owner.querySelectorAll('.cardboard-card')].map(card => {
                const rect = card.getBoundingClientRect();
                return Math.max(rect.width, rect.height);
            }),
        }));
        return {
            packing: world.dataset.tablePacking,
            scale: Number(table.dataset.tableScale),
            tableWidth: table.clientWidth,
            tableHeight: table.clientHeight,
            marketColumns: Number(market.style.getPropertyValue('--table-market-columns')),
            marketRows: Number(market.style.getPropertyValue('--table-market-rows')),
            owners,
        };
    });
    await fs.copyFile(imagePath, path.join(directory, `${name}.png`));
    await fs.writeFile(path.join(directory, `${name}.json`), JSON.stringify(geometry, null, 2));
}


// Keep layout fixtures independent of asynchronous SW update prompts.
// Explicit banner cases below and the PWA suite retain update coverage.
test.use({ serviceWorkers: 'block' });

async function prepare(page, viewport, count = 4, controlledCards = true) {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => { if (!localStorage.getItem('machikoroDesignTheme')) localStorage.setItem('machikoroDesignTheme', 'cardboard'); });
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
    await page.goto('/');
    await page.evaluate(({ count, controlledCards }) => {
        startGameNow(count, Array.from({ length: count }, (_, index) => ({ type: 'human', name: `街${index + 1}` })));
        const state = GameRuntimeState.runtime.snapshot();
        // Keep both settings and runtime roster consistent with controlled human seats.
        GameRuntimeState.runtime.setCpuPlayers(Array.from({ length: count }, () => null));
        cancelCpuSchedule('cardboard-view');
        state.game.currentPlayerIndex = 0;
        state.game.players.forEach((player, index) => {
            player.name = `街${index + 1}`;
            if (controlledCards) player.cards = Array.from({ length: index ? 2 : 4 }, () => createCardByName(index ? 'カフェ' : '麦畑'));
            player.coins = 30;
        });
        // Keep the turn context consistent with the controlled seat order.
        state.game.log = [];
        state.game.addLog(LOG_TYPES.SYSTEM, `👤 ${state.game.currentPlayer().name}のターン`);
        setTutorialEnabled(false);
        render();
        acceptHotseatHandoff();
    }, { count, controlledCards });
}

test('施設比較の表はキーボードで横スクロールできる', async ({ page }) => {
    await prepare(page, { width: 390, height: 844 }, 10);
    await page.locator('#cardboardMoreMenu > summary').click();
    const trigger = page.locator('#cardboardCompareToggle');
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: '全員の所有施設' });
    const region = dialog.getByRole('region', { name: '所有施設の比較表' });
    const close = dialog.getByRole('button', { name: '比較を閉じる' });

    await expect(page.locator('#plazaComparisonHeading')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(region).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => region.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(region).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
});

// Controlled presentation fixtures verify camera/layout without claiming a
// naturally played match; ui-playthrough.spec.js covers real game progression.
async function snapshot(page) {
    return page.evaluate(() => GameSnapshot.serializeUndoState(GameRuntimeState.runtime.snapshot().game, SHOP_STOCK, Number.MAX_SAFE_INTEGER));
}

for (const viewport of [{ width: 320, height: 844 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 936 }]) {
    test(`購入市場へ一回で入り施設とランドマークを切り替えて建設できる ${viewport.width}`, async ({ page }, testInfo) => {
        await prepare(page, viewport, 4);
        await page.evaluate(() => { GameRuntimeState.runtime.snapshot().game.phase = GAME_PHASES.BUILD; render(); });
        const launch = page.locator('#cardboardPurchaseMarket');
        const dialog = page.locator('#cardboardMarketDialog');
        const facilities = page.locator('#cardboardMarketFacilitiesTab');
        const landmarks = page.locator('#cardboardMarketLandmarksTab');
        const before = await snapshot(page);
        const camera = page.locator('#cardboardTableViewport');
        const scale = await camera.getAttribute('data-table-scale');
        await expect(launch).toBeVisible();
        expect(await launch.evaluate(button => button.getBoundingClientRect().width)).toBeGreaterThanOrEqual(44);
        await launch.click();
        await expect(dialog).toBeVisible();
        await expect(facilities).toHaveAttribute('aria-pressed', 'true');
        await expect(landmarks).toContainText('建設可');
        await landmarks.click();
        await expect(landmarks).toHaveAttribute('aria-pressed', 'true');
        await expect(dialog.locator('.compact-market-facilities')).toBeHidden();
        await expect(dialog.locator('[data-action="buildLandmark"][data-landmark-name="駅"]')).toBeEnabled();
        const detail = dialog.locator('[data-action="showLandmarkDetail"][data-landmark-name="駅"]');
        await detail.click();
        await expect(page.locator('#cardDetailModal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeVisible();
        await expect(landmarks).toHaveAttribute('aria-pressed', 'true');
        await expect(detail).toBeFocused();
        const landmarkImage = testInfo.outputPath('purchase-landmarks.png');
        await page.screenshot({ path: landmarkImage });
        await persistCardTableReview(page, viewport, 'purchase-landmarks', landmarkImage);
        await facilities.click();
        await expect(dialog.locator('.compact-market-facilities')).toBeVisible();
        const shelf = dialog.locator('.compact-market-facilities');
        if (viewport.width === 390) {
            expect(await shelf.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBeGreaterThanOrEqual(2);
        }
        if (viewport.height >= 700) {
            expect(await shelf.evaluate(element => element.clientHeight)).toBeGreaterThan(viewport.height * 0.56);
        }
        await expect.poll(() => shelf.locator('.compact-market-detail').first().evaluate(element => {
            const bounds = element.getBoundingClientRect();
            return bounds.width >= 44 && bounds.height >= 44;
        })).toBe(true);
        const facilityImage = testInfo.outputPath('purchase-facilities.png');
        await page.screenshot({ path: facilityImage });
        await persistCardTableReview(page, viewport, 'purchase-facilities', facilityImage);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(launch).toBeFocused();
        await expect(camera).toHaveAttribute('data-table-scale', scale);
        expect(await snapshot(page)).toEqual(before);
        await cameraCommand(page, 'overview');
        await expect(camera).toHaveAttribute('data-table-mode', 'overview');
        await launch.click();
        await landmarks.click();
        await dialog.locator('[data-action="buildLandmark"][data-landmark-name="駅"]').click();
        await expect.poll(() => page.evaluate(() => GameRuntimeState.runtime.snapshot().game.players[0].landmarks['駅'])).toBe(true);
        // Like facility purchases, successful construction deliberately focuses
        // the newly owned card. Returning restores the pre-market overview.
        await expect(dialog).toBeHidden();
        await expect(camera).toHaveAttribute('data-table-mode', 'free');
        await expect(camera).toHaveAttribute('data-table-own-view', 'true');
        await expect(camera.locator('.cardboard-player-self [data-landmark-name="駅"]')).toBeInViewport();
        await expect(page.locator('#btnUndoShortcut')).toBeEnabled();
        await expect(page.locator('#btnSkip')).toBeFocused();
        await expect(page.locator('[data-cardboard-camera="back"]')).toBeEnabled();
        await cameraCommand(page, 'back');
        await expect(camera).toHaveAttribute('data-table-mode', 'overview');
        await expectWholeTable(page, 4);
        const built = await snapshot(page);
        await launch.click();
        await landmarks.click();
        const station = dialog.locator('[data-action="buildLandmark"][data-landmark-name="駅"]');
        await expect(station).toBeDisabled();
        await expect(station).toContainText('建設済');
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        expect(await snapshot(page)).toEqual(built);
    });
}

async function expectWholeTable(page, count) {
    await expect(page.locator('#cardboardTableCanvas > #cardboardSeats .cardboard-player')).toHaveCount(count);
    await expect(page.locator('#cardboardSeats #cardboardCenter #cardboardMarket')).toHaveCount(1);
    await expect(page.locator('#cardboardOverview, #cardboardDetails')).toHaveCount(0);
    await expect.poll(() => page.locator('#cardboardTableViewport').evaluate(viewport => {
        const clip = viewport.getBoundingClientRect();
        const nodes = [...viewport.querySelectorAll('.cardboard-player, #cardboardCenter')];
        const failures = [];
        const tolerance = 2;
        const contained = (bounds, outer) => bounds.width > 0 && bounds.height > 0 &&
            bounds.left >= outer.left - tolerance && bounds.top >= outer.top - tolerance &&
            bounds.right <= outer.right + tolerance && bounds.bottom <= outer.bottom + tolerance;
        if (clip.height < Math.min(180, innerHeight / 2)) failures.push('table viewport collapsed');
        if (nodes.length < 2) failures.push('table groups missing');
        const groups = nodes.map(node => ({
            node, bounds: node.getBoundingClientRect(),
            name: node.id || `player ${node.dataset.playerIndex}`,
        }));
        for (const group of groups) {
            if (!contained(group.bounds, clip)) failures.push(`${group.name} outside viewport`);
            for (const card of group.node.querySelectorAll('.cardboard-card')) {
                const bounds = card.getBoundingClientRect();
                if (!contained(bounds, group.bounds)) failures.push(`${group.name}/${card.dataset.cardName} outside owner`);
                if (!contained(bounds, clip)) failures.push(`${group.name}/${card.dataset.cardName} outside viewport`);
            }
        }
        for (let first = 0; first < groups.length; first++) {
            for (let second = first + 1; second < groups.length; second++) {
                const a = groups[first].bounds;
                const b = groups[second].bounds;
                const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                if (width > tolerance && height > tolerance) failures.push(`${groups[first].name} overlaps ${groups[second].name}`);
            }
        }
        const market = viewport.querySelector('#cardboardMarket');
        const controls = [...market.querySelectorAll('.compact-market-header h2, .compact-market-header button, .compact-market-filter-disclosure > summary, .compact-market-goal-disclosure > summary')]
            .map(node => ({ node, bounds: node.getBoundingClientRect() }));
        for (let first = 0; first < controls.length; first++) {
            for (let second = first + 1; second < controls.length; second++) {
                const a = controls[first].bounds;
                const b = controls[second].bounds;
                if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) failures.push('market heading/control overlap');
            }
        }
        const title = market.querySelector('.compact-market-header h2');
        const titleRange = document.createRange();
        titleRange.selectNodeContents(title);
        const titleText = titleRange.getBoundingClientRect();
        for (const control of controls.filter(control => control.node !== title)) {
            const b = control.bounds;
            if (Math.min(titleText.right, b.right) - Math.max(titleText.left, b.left) > 1 &&
                Math.min(titleText.bottom, b.bottom) - Math.max(titleText.top, b.top) > 1) failures.push('market title text overlaps control');
        }
        return failures.slice(0, 8);
    })).toEqual([]);
}

async function expectOwnedCards(page) {
    const result = await page.evaluate(() => {
        const expected = GameRuntimeState.runtime.snapshot().game.players.map(player => {
            const cards = new Map();
            for (const card of player.cards) {
                const previous = cards.get(card.name);
                cards.set(card.name, { name:card.name, count:(previous?.count || 0)+1,
                    dice:card.diceNums.join('・'), color:card.color });
            }
            return [...cards.values()].sort((left,right)=>left.name.localeCompare(right.name)).map(card=>({
                name:card.name, dataName:card.name, count:`所有 ×${card.count}`, dice:card.dice,
                colorClass:`cardboard-card-${card.color}`, artCount:1, categoryIdentified:true,
            }));
        });
        const actual = expected.map((cards,index)=>{
            const panel = document.querySelector(`#cardboardSeats .cardboard-player[data-player-index="${index}"]`);
            return [...(panel?.querySelectorAll('.cardboard-card') || [])].map(card=>({
                name:card.querySelector('.cardboard-name')?.textContent,
                dataName:card.dataset.cardName,
                count:card.querySelector('.cardboard-count')?.textContent,
                dice:card.querySelector('.cardboard-dice')?.textContent,
                colorClass:[...card.classList].find(name=>/^cardboard-card-(?:blue|green|red|purple)$/.test(name)),
                artCount:card.querySelectorAll('.cardboard-art svg').length,
                categoryIdentified:/青|緑|赤|紫/.test(card.querySelector('.cardboard-category')?.textContent || ''),
            })).sort((left,right)=>left.name.localeCompare(right.name));
        });
        return {expected,actual};
    });
    expect(result.actual).toEqual(result.expected);
    const roster = await page.evaluate(() => {
        const players = GameRuntimeState.runtime.snapshot().game.players;
        return Array.from(document.querySelectorAll('#cardboardRoster .cardboard-roster-seat')).map(seat => {
            const player = players[Number(seat.dataset.cardboardPlayerIndex)];
            const total = seat.querySelector('.cardboard-roster-facilities');
            const parts = ['.cardboard-roster-coins', '.cardboard-roster-facilities', '.cardboard-roster-progress']
                .map(selector => seat.querySelector(selector).getBoundingClientRect());
            const bounds = seat.getBoundingClientRect();
            const name = seat.querySelector('.cardboard-roster-name').getBoundingClientRect();
            const disjoint = (a, b) => a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1;
            const summary = seat.querySelector('.cardboard-roster-summary-text');
            return { count: Number(total.querySelector('b').textContent), expected: player.cards.length,
                aria: seat.getAttribute('aria-label').includes(`施設 ${player.cards.length}枚`),
                fixedHeight: Math.abs(bounds.height - 44) <= 1,
                fits: summary.scrollWidth <= summary.clientWidth + 1 && parts.every(part =>
                    part.width > 0 && part.left >= bounds.left && part.right <= bounds.right &&
                    part.top >= bounds.top && part.bottom <= bounds.bottom),
                separate: parts.every((part, index) => parts.slice(index + 1).every(other => disjoint(part, other))) && disjoint(parts[1], name),
                geometry: { bounds: bounds.toJSON(), parts: parts.map(part => part.toJSON()), summary: [summary.scrollWidth, summary.clientWidth] } };
        });
    });
    expect(roster.filter(seat => seat.count !== seat.expected || !seat.aria || !seat.fixedHeight || !seat.fits || !seat.separate),
        '所有総数は正本に一致し固定高の残高・枚数・目標を重ねない').toEqual([]);
}

async function cameraCommand(page, command) {
    const button = page.locator(`[data-cardboard-camera="${command}"]`);
    if (!await button.isVisible()) await page.locator('#cardboardMoreMenu > summary').click();
    await button.click();
}


for (const viewport of [{width: 390, height: 844}, {width: 844, height: 390}]) {
    test(`ロール前予測の開閉と非表示で固定カード卓、倍率、ロール位置を変えない ${viewport.width}`, async ({ page }) => {
        await prepare(page, viewport);
        await cameraCommand(page, 'overview');
        await expect(page.locator('#cardboardTableViewport')).toHaveAttribute('data-table-mode', 'overview');
        await expectWholeTable(page, 4);
        const preview = page.locator('#cardboardActionSlot #turnIncomeForecast');
        await expect(preview).toBeVisible();
        await expect(preview.locator('.roll-primary-outcomes > span')).toHaveCount(6);
        const geometry = () => page.evaluate(() => {
            const box = id => { const r = document.getElementById(id).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(value => Math.round(value * 10) / 10); };
            return { viewport: box('cardboardTableViewport'), roll: box('btnRoll'),
                scale: document.getElementById('cardboardTableViewport').dataset.tableScale };
        });
        const state = await snapshot(page);
        const before = await geometry();
        await preview.locator('summary').click();
        await expect(preview.locator('details')).toHaveAttribute('open', '');
        await expect(preview.locator('table').last()).toBeVisible();
        await expect.poll(geometry).toEqual(before);
        await preview.locator('summary').click();
        await expect(preview.locator('details')).not.toHaveAttribute('open', '');
        await preview.evaluate(element => { element.hidden = true; });
        await expect.poll(geometry).toEqual(before);
        await preview.evaluate(element => { element.hidden = false; });
        await expectWholeTable(page, 4);
        expect(await snapshot(page)).toEqual(state);
        await expect(page.locator('#btnRoll')).toBeInViewport({ ratio: 0.95 });
    });
}
for (const viewport of [{width:320,height:844},{width:390,height:844},{width:844,height:390},{width:1440,height:936}]) {
    test.describe(() => {
        // PCサイズはPCの描画密度で検証する。モバイル3サイズは各projectの端末設定を保つ。
        if (viewport.width === 1440) {
            test.use({ deviceScaleFactor: 1, isMobile: false, hasTouch: false });
        }
        test(`共通カード卓で全員の施設と中央市場を見渡せる ${viewport.width}`, { tag: [320, 390].includes(viewport.width) ? '@review-profile' : [] }, async ({page}, testInfo) => {
            await prepare(page, viewport, 4);
            await cameraCommand(page, 'overview');
            await expectWholeTable(page,4);
            const viewHint = page.locator('#cardboardViewHint > span:not(#cardboardTurnLabel)');
            await expect(viewHint).toHaveText('上の名前で正面へ · 全体で俯瞰');
            expect(await viewHint.evaluate(element => element.scrollWidth <= element.clientWidth),
                '正面閲覧の入口を省略せずに案内する').toBe(true);
            await expectOwnedCards(page);
            await expect.poll(() => page.locator('#cardboardMarket .compact-market-header h2').getAttribute('data-scroll-hint')).toBe('↓ 下に施設');
            expect(await page.locator('.cardboard-roster-seat').evaluateAll(seats => seats.every(seat => {
                const bounds = seat.getBoundingClientRect();
                const progress = seat.querySelector('.cardboard-roster-progress b').getBoundingClientRect();
                return progress.left >= bounds.left && progress.right <= bounds.right;
            })), '固定HUDの目標進捗を切らない').toBe(true);
            await expect(page.locator('#cardboardMarket .compact-market-price').first()).toContainText('建設');
            const overviewImage = testInfo.outputPath('card-table-overview.png');
            await page.screenshot({ path: overviewImage });
            if (viewport.width === 390 || viewport.width === 844) {
                await testInfo.attach('card-table-overview', { path: overviewImage, contentType: 'image/png' });
                await persistCardTableReview(page, viewport, 'overview', overviewImage);
            }
            if (viewport.width === 844) {
                const shape = await page.locator('#cardboardCenter').evaluate(center => ({
                    columns: Number(center.style.getPropertyValue('--table-market-columns')),
                    rows: Number(center.style.getPropertyValue('--table-market-rows')),
                    packing: document.getElementById('cardboardSeats').dataset.tablePacking,
                    scale: Number(document.getElementById('cardboardTableViewport').dataset.tableScale),
                }));
                expect(shape.columns * shape.rows, '市場の初期表示枠を12枚以上保つ').toBeGreaterThanOrEqual(12);
                const space = await page.evaluate(() => {
                    const board = document.getElementById('cardboardBoard');
                    const table = document.getElementById('cardboardTableViewport');
                    const hint = document.getElementById('cardboardViewHint');
                    const controls = [...board.querySelectorAll('#cardboardCameraButtons > button, #cardboardEventDetails > summary, #cardboardMoreMenu > summary, #cardboardActionSlot .buttons > button')]
                        .filter(control => control.getBoundingClientRect().width > 0 && control.getBoundingClientRect().height > 0);
                    return {
                        tableHeight: table.clientHeight, viewportHeight: innerHeight,
                        rowGap: getComputedStyle(board).rowGap, border: getComputedStyle(table).borderTopWidth,
                        hintHeight: hint.getBoundingClientRect().height,
                        minimumControlHeight: Math.min(...controls.map(control => control.getBoundingClientRect().height)),
                    };
                });
                expect(space.rowGap).toBe('2px');
                expect(space.border).toBe('4px');
                expect(space.hintHeight).toBe(14);
                expect(space.minimumControlHeight, '操作ボタンの44px高さを維持する').toBeGreaterThanOrEqual(44);
                expect(space.tableHeight, '横持ちの盤面に十分な高さを確保する').toBeGreaterThanOrEqual(250);
                await testInfo.attach('market-layout-metrics', { body: JSON.stringify({ ...shape, ...space }), contentType: 'application/json' });
            }
            const before = await snapshot(page);
            const camera = page.locator('#cardboardTableViewport');
            const fittedScale = Number(await camera.getAttribute('data-table-scale'));
            const seats = await page.locator('#cardboardSeats > .cardboard-player').evaluateAll(nodes => nodes.map(node => ({
                index: Number(node.dataset.playerIndex), side: node.dataset.seatPosition, angle: Number(node.dataset.tableAngle),
            })));
            expect(seats.map(seat => seat.angle).sort((a, b) => a - b)).toEqual([0, 90, 180, 270]);
            for (const side of ['top', 'left', 'right']) {
                const owner = seats.find(seat => seat.side === side);
                await page.locator(`#cardboardRoster [data-cardboard-player-index="${owner.index}"]`).click();
                await expect(camera).toHaveAttribute('data-table-angle', String((360 - owner.angle) % 360));
                await expect(camera).toHaveAttribute('data-table-focus-player', String(owner.index));
                await expect(page.locator('#cardboardViewHint strong')).toContainText(`街${owner.index + 1}`);
                await expect(page.locator('[data-cardboard-camera="back"]')).toBeEnabled();
                const facing = await page.locator(`#cardboardSeats > [data-player-index="${owner.index}"]`).evaluate(node => {
                    const matrix = new DOMMatrix(getComputedStyle(node.parentElement).transform)
                        .multiply(new DOMMatrix(getComputedStyle(node).transform));
                    return { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d };
                });
                expect(facing.a).toBeGreaterThan(0);
                expect(facing.d).toBeGreaterThan(0);
                expect(Math.abs(facing.b) + Math.abs(facing.c)).toBeLessThan(0.00001);
                if (side === 'left') await page.screenshot({ path: testInfo.outputPath('card-table-left-readable.png') });
                await cameraCommand(page, 'back');
                await expect(camera).toHaveAttribute('data-table-angle', '0');
                await expect(page.locator('[data-cardboard-camera="back"]')).toBeDisabled();
                await expect(page.locator('#cardboardViewHint strong')).toHaveText('カード卓');
                await expect(viewHint).toHaveText('上の名前で正面へ · 全体で俯瞰');
                await expect(camera).toHaveAttribute('data-table-scale', fittedScale.toFixed(3));
                await expectWholeTable(page, 4);
            }

            await cameraCommand(page, 'readable');
            await expect.poll(async()=>Number(await camera.getAttribute('data-table-scale'))).toBeGreaterThan(fittedScale);
            const readableScale = Number(await camera.getAttribute('data-table-scale'));
            await cameraCommand(page, 'in');
            await expect.poll(async()=>Number(await camera.getAttribute('data-table-scale'))).toBeGreaterThan(readableScale);
            // Keyboard pan exercises the native viewport, rather than changing its
            // scroll coordinates through evaluate.
            await camera.focus();
            await camera.press('Home');
            await cameraCommand(page, 'readable');
            for (let step = 0; step < 5 && !await camera.evaluate(viewport => viewport.scrollHeight > viewport.clientHeight + 1); step++) {
                await cameraCommand(page, 'in');
            }
            await camera.focus();
            await camera.press('ArrowLeft');
            const panBefore = await camera.evaluate(viewport=>viewport.scrollTop);
            expect(panBefore).toBeGreaterThan(0);
            await camera.press('ArrowUp');
            await expect.poll(()=>camera.evaluate(viewport=>viewport.scrollTop)).toBeLessThan(panBefore);
            await page.locator('.cardboard-roster-seat[data-cardboard-player-index="2"]').click();
            await expect(page.locator('.cardboard-player-selected')).toHaveAttribute('data-player-index','2');
            await page.locator('[data-cardboard-camera="market"]').click();
            await page.locator('[data-cardboard-camera="overview"]').click();
            await expectWholeTable(page,4);
            expect(await snapshot(page)).toEqual(before);

            await page.evaluate(()=>{
                const game=GameRuntimeState.runtime.snapshot().game;
                game.players.forEach((player,index)=>{
                    const names=innerWidth >= 1000 ? CARDS.slice(0,18).map(card=>card.name) : ['麦畑','パン屋','牧場','カフェ','森林','コンビニ'];
                    player.cards=Array.from({length:12+index*6},(_,n)=>createCardByName(names[n%names.length]));
                    Object.keys(player.landmarks).slice(0,index).forEach(name=>{player.landmarks[name]=true;});
                });
                render();
            });
            await expectWholeTable(page,4);
            await expect(page.locator('#cardboardTableViewport')).toHaveAttribute('data-table-mode','overview');
            await page.locator('[data-cardboard-camera="overview"]').click();
            await expectWholeTable(page,4);
            await expectOwnedCards(page);
            const grownImage = testInfo.outputPath('card-table-grown.png');
            await page.screenshot({ path: grownImage });
            if (viewport.width === 390 || viewport.width === 844) {
                await testInfo.attach('card-table-grown', { path: grownImage, contentType: 'image/png' });
                await persistCardTableReview(page, viewport, 'grown', grownImage);
            }
            const grown = await snapshot(page);
            for (const theme of ['classic','sunset','plaza','cardboard']) {
                await page.evaluate(theme=>{const select=document.getElementById('gameDesignThemeSelect'); select.value=theme; select.dispatchEvent(new Event('change',{bubbles:true}));},theme);
                expect(await snapshot(page)).toEqual(grown);
                const actions = page.locator('#gameScreen .game-action-panel');
                await expect(actions).toHaveCount(1);
                await expect(actions).toBeVisible();
                if (theme !== 'cardboard') {
                    await expect(page.locator('#cardboardBoard')).toBeHidden();
                    expect(await actions.evaluate(panel => panel.closest('#cardboardBoard') === null)).toBe(true);
                } else {
                    await expect(page.locator('#cardboardBoard')).toBeVisible();
                    await expect(page.locator('#cardboardSeats > .cardboard-player')).toHaveCount(4);
                    expect(await actions.evaluate(panel => panel.closest('#cardboardActionSlot') !== null)).toBe(true);
                }
            }
            await cameraCommand(page, 'overview');
            await expectWholeTable(page,4);
            await expectOwnedCards(page);

            // Explicit late presentation fixture, distinct from a natural match:
            // eighteen facility types and five landmarks per owner, without a win.
            await page.evaluate(() => {
                const game = GameRuntimeState.runtime.snapshot().game;
                game.players.forEach(player => {
                    player.cards = CARDS.slice(0, 18).map(card => createCardByName(card.name));
                    Object.keys(player.landmarks).forEach((name, index) => { player.landmarks[name] = index < 5; });
                });
                render();
            });
            await page.locator('[data-cardboard-camera="overview"]').click();
            await expectWholeTable(page, 4);
            await expectOwnedCards(page);
            await expect(page.locator('#cardboardSeats .cardboard-landmark-built')).toHaveCount(20);
            await expect.poll(() => camera.evaluate(table => {
                const expectedGap = table.clientWidth > table.clientHeight ? '4px' : '6px';
                return [...table.querySelectorAll('.cardboard-player .cardboard-cards')].every(shelf =>
                    getComputedStyle(shelf).columnGap === expectedGap &&
                    [...shelf.querySelectorAll('.cardboard-card')].every(card => card.offsetWidth === 160));
            }), { message: '終盤の四席俯瞰はカード面を縮めず列間隔を詰める' }).toBe(true);
            const late = await snapshot(page);
            if (viewport.width >= 844) {
                await expect(page.locator('#cardboardOwnerLabels .cardboard-owner-label')).toHaveCount(4);
                await expect.poll(() => page.locator('#cardboardOwnerLabels .cardboard-owner-label').evaluateAll(labels => {
                    const obstacles = [...document.querySelectorAll('#cardboardSeats .cardboard-card, #cardboardSeats .cardboard-landmark, #cardboardCenter')]
                        .map(card => card.getBoundingClientRect());
                    const viewport = document.getElementById('cardboardTableViewport');
                    const clip = viewport.getBoundingClientRect();
                    return labels.every(label => {
                        const bounds = label.getBoundingClientRect();
                        const distance = rect => Math.hypot(Math.max(rect.left - bounds.right, bounds.left - rect.right, 0),
                            Math.max(rect.top - bounds.bottom, bounds.top - rect.bottom, 0));
                        const owners = [...document.querySelectorAll('#cardboardSeats > .cardboard-player')];
                        const groupDistance = owner => Math.min(...[...owner.querySelectorAll('.cardboard-card')].map(card => distance(card.getBoundingClientRect())));
                        const own = owners.find(owner => owner.dataset.playerIndex === label.dataset.playerIndex);
                        const ownDistance = own ? groupDistance(own) : Infinity;
                        const otherDistance = Math.min(...owners.filter(owner => owner !== own).map(groupDistance));
                        return Number.isFinite(ownDistance) && ownDistance <= otherDistance + 0.5 && bounds.left >= clip.left + viewport.clientLeft &&
                            bounds.top >= clip.top + viewport.clientTop &&
                            bounds.right <= clip.left + viewport.clientLeft + viewport.clientWidth &&
                            bounds.bottom <= clip.top + viewport.clientTop + viewport.clientHeight && !obstacles.some(rect => Math.min(bounds.right, rect.right) > Math.max(bounds.left, rect.left) &&
                            Math.min(bounds.bottom, rect.bottom) > Math.max(bounds.top, rect.top));
                    });
                })).toBe(true);
            }
            const lateImage = testInfo.outputPath('card-table-late.png');
            await page.screenshot({ path: lateImage });
            if (viewport.width === 390 || viewport.width === 844) {
                await testInfo.attach('card-table-late', { path: lateImage, contentType: 'image/png' });
                await persistCardTableReview(page, viewport, 'late', lateImage);
            }
            const lateGeometry = await page.locator('#cardboardSeats > .cardboard-player').evaluateAll(owners =>
                owners.map(owner => ({ width: owner.offsetWidth, height: owner.offsetHeight })));
            await page.locator('[data-cardboard-camera="self"]').click();
            await expect(camera).toHaveAttribute('data-table-mode', 'free');
            await expect.poll(() => camera.evaluate(table => {
                const shelf = table.querySelector('.cardboard-player[data-player-index="0"] .cardboard-cards');
                return getComputedStyle(shelf).columnGap;
            })).toBe('8px');
            await expect.poll(() => camera.evaluate(viewport => {
                const clip = viewport.getBoundingClientRect();
                const owner = viewport.querySelector('.cardboard-player[data-player-index="0"]');
                return [...owner.querySelectorAll('.cardboard-card')].filter(card => {
                    const bounds = card.getBoundingClientRect();
                    return bounds.width >= 68 && bounds.left >= clip.left && bounds.right <= clip.right &&
                        bounds.top >= clip.top && bounds.bottom <= clip.bottom &&
                        ['.cardboard-name', '.cardboard-dice', '.cardboard-count'].every(selector =>
                            card.querySelector(selector)?.textContent.trim());
                }).length;
            })).toBeGreaterThan(0);
            await expect.poll(() => camera.evaluate(viewport => {
                const clip = viewport.getBoundingClientRect();
                const cards = [...viewport.querySelectorAll('.cardboard-player[data-player-index="0"] .cardboard-card')];
                return cards.every(card => {
                    const bounds = card.getBoundingClientRect();
                    return bounds.left >= clip.left - 1 && bounds.right <= clip.right + 1;
                });
            }), { message: '終盤の正面閲覧は全列を横移動なしで読める幅に再配置する' }).toBe(true);
            await page.screenshot({ path: testInfo.outputPath('card-table-late-readable.png') });
            await page.locator('[data-cardboard-camera="back"]').click();
            await expectWholeTable(page, 4);
            expect(await page.locator('#cardboardSeats > .cardboard-player').evaluateAll(owners =>
                owners.map(owner => ({ width: owner.offsetWidth, height: owner.offsetHeight })))).toEqual(lateGeometry);
            expect(await snapshot(page)).toEqual(late);
        });
    });
}

test('844の四方向卓は中盤ランドマークを収め風車または横配置を閲覧後も復元する', { tag: '@review-profile' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 844, height: 390 }, 4, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        const enabled = getEnabledCardSelection();
        const names = ['麦畑', 'パン屋', ...CARDS.filter(card => enabled.has(card.name) &&
            !['麦畑', 'パン屋'].includes(card.name)).map(card => card.name)].slice(0, 5);
        const landmarks = Player.landmarkNames().filter(name => getEnabledLandmarkSelection().has(name)).slice(0, 2);
        game.players.forEach(player => {
            player.cards = names.map(name => createCardByName(name));
            Object.keys(player.landmarks).forEach(name => { player.landmarks[name] = landmarks.includes(name); });
            for (const name of names) if (!['麦畑', 'パン屋'].includes(name)) SHOP_STOCK[name]--;
        });
        render();
    });
    const rails = page.locator('#cardboardSeats > [data-table-landmark-rail="true"]');
    await expectWholeTable(page, 4);
    const world = page.locator('#cardboardSeats');
    const packing = await world.getAttribute('data-table-packing');
    expect(['cross', 'pinwheel']).toContain(packing);
    const expectedRailCount = packing === 'pinwheel' ? 0 : 2;
    await expect(rails).toHaveCount(expectedRailCount);
    await expectOwnedCards(page);
    await expect(page.locator('#cardboardSeats .cardboard-landmark-built')).toHaveCount(8);
    await expect.poll(() => page.locator('#cardboardTableViewport').evaluate(viewport => {
        const clip = viewport.getBoundingClientRect();
        const contains = (outer, rect) => rect.width > 0 && rect.height > 0 &&
            rect.left >= outer.left - 1 && rect.right <= outer.right + 1 &&
            rect.top >= outer.top - 1 && rect.bottom <= outer.bottom + 1;
        return [...viewport.querySelectorAll('.cardboard-player')].every(owner => {
            const landmarks = [...owner.querySelectorAll('.cardboard-landmark-built')];
            const bounds = owner.getBoundingClientRect();
            return landmarks.length === 2 && landmarks.every(landmark => {
                const rect = landmark.getBoundingClientRect();
                return contains(bounds, rect) && contains(clip, rect);
            });
        });
    })).toBe(true);
    expect(await rails.evaluateAll(owners => owners.map(owner => Number(owner.dataset.tableAngle)).sort((a, b) => a - b))).toEqual(expectedRailCount ? [0, 180] : []);
    await expect.poll(() => page.locator('#cardboardSeats .cardboard-card').evaluateAll(cards =>
        Math.min(...cards.map(card => Math.max(card.getBoundingClientRect().width, card.getBoundingClientRect().height))))).toBeGreaterThanOrEqual(40);
    const before = await snapshot(page);
    const table = page.locator('#cardboardTableViewport');
    const scale = await table.getAttribute('data-table-scale');
    const layout = await page.locator('#cardboardSeats').getAttribute('data-table-layout-key');
    const middleImage = testInfo.outputPath('four-seat-middle-landmarks-beside.png');
    await page.screenshot({ path: middleImage });
    await persistCardTableReview(page, { width: 844 }, 'middle-landmarks', middleImage);
    await page.locator('#cardboardRoster [data-cardboard-player-index="1"]').click();
    await expect(rails).toHaveCount(0);
    await page.locator('[data-cardboard-camera="back"]').click();
    await expect(rails).toHaveCount(expectedRailCount);
    await page.locator('[data-cardboard-camera="market"]').click();
    await page.locator('#cardboardMarket .compact-market-expand').click();
    await expect(page.locator('#cardboardMarketDialog')).toBeVisible();
    await expect(rails).toHaveCount(expectedRailCount);
    await page.locator('#cardboardMarketClose').click();
    await page.locator('[data-cardboard-camera="back"]').click();
    await expectWholeTable(page, 4);
    await expect(table).toHaveAttribute('data-table-scale', scale);
    await expect(page.locator('#cardboardSeats')).toHaveAttribute('data-table-layout-key', layout);
    expect(await snapshot(page)).toEqual(before);
});

for (const count of [2,3,5,10]) {
    test(`共通カード卓の人数適応 ${count}`, async ({page},testInfo)=>{
        await prepare(page,{width:844,height:390},count);
        await expectWholeTable(page,count);
        await expectOwnedCards(page);
        await page.screenshot({path:testInfo.outputPath(`card-table-${count}.png`)});
        // Legacy multi-seat min-height must not leave a blank 52px row on phones.
        // Exercise the product CSS directly, without injected style overrides.
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
            await expect.poll(() => page.locator('.cardboard-roster').evaluate(roster => ({
                height: roster.getBoundingClientRect().height,
                minHeight: getComputedStyle(roster).minHeight,
            }))).toEqual({ height: 44, minHeight: '44px' });
            await expectWholeTable(page, count);
            await expectOwnedCards(page);
        }
        await page.setViewportSize({ width: 844, height: 390 });
        await expectWholeTable(page, count);
        const before=await snapshot(page);
        await page.locator(`.cardboard-roster-seat[data-cardboard-player-index="${count-1}"]`).click();
        await expect(page.locator('.cardboard-player-selected')).toHaveAttribute('data-player-index',String(count-1));
        await expect(page.locator('#cardboardSeats .cardboard-player')).toHaveCount(count);
        await page.locator('[data-cardboard-camera="overview"]').click();
        await expectWholeTable(page,count);
        expect(await snapshot(page)).toEqual(before);
        if (count === 2) {
            await page.evaluate(() => {
                const game = GameRuntimeState.runtime.snapshot().game;
                game.players.forEach(player => { player.cards = CARDS.slice(0,18).map(card=>createCardByName(card.name)); });
                render();
            });
            await expectWholeTable(page,2);
            await expectOwnedCards(page);
            expect(await page.locator('#cardboardSeats .cardboard-card').evaluateAll(cards=>Math.min(...cards.map(card=>card.getBoundingClientRect().width)))).toBeGreaterThanOrEqual(44);
            await page.screenshot({path:testInfo.outputPath('card-table-2-grown.png')});
            await page.evaluate(() => {
                GameRuntimeState.runtime.snapshot().game.players.forEach(player => {
                    Object.keys(player.landmarks).forEach((name, index) => { player.landmarks[name] = index < 5; });
                });
                render();
            });
            const railOwners = page.locator('#cardboardSeats > [data-table-landmark-rail="true"]');
            const footprint = () => page.locator('#cardboardSeats').evaluate(world => ({
                width: world.offsetWidth, height: world.offsetHeight,
            }));
            const table = page.locator('#cardboardTableViewport');
            async function verifyLandmarkLayout(expectedRailCount, minimumCardWidth, imageName) {
                await expect(railOwners).toHaveCount(expectedRailCount);
                await expectWholeTable(page, 2);
                await expectOwnedCards(page);
                await expect(page.locator('#cardboardSeats .cardboard-landmark-built')).toHaveCount(10);
                await expect.poll(() => page.locator('#cardboardSeats').evaluate(world => {
                    const clip = document.getElementById('cardboardTableViewport').getBoundingClientRect();
                    const contains = (outer, rect) => rect.width > 0 && rect.height > 0 &&
                        rect.left >= outer.left - 1 && rect.right <= outer.right + 1 &&
                        rect.top >= outer.top - 1 && rect.bottom <= outer.bottom + 1;
                    const cards = [...world.querySelectorAll('.cardboard-card')].map(card => card.getBoundingClientRect());
                    const market = document.getElementById('cardboardCenter').getBoundingClientRect();
                    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
                    return [...world.querySelectorAll('.cardboard-player')].every(owner => {
                        const built = [...owner.querySelectorAll('.cardboard-landmark-built')];
                        const bounds = owner.getBoundingClientRect();
                        return built.length === 5 && built.every(landmark => {
                            const rect = landmark.getBoundingClientRect();
                            return contains(bounds, rect) && contains(clip, rect) &&
                                !cards.some(card => overlaps(rect, card)) && !overlaps(rect, market);
                        });
                    });
                })).toBe(true);
                expect(await page.locator('#cardboardSeats .cardboard-card').evaluateAll(cards =>
                    Math.min(...cards.map(card => card.getBoundingClientRect().width)))).toBeGreaterThanOrEqual(minimumCardWidth);
                const originalFootprint = await footprint();
                const originalScale = await table.getAttribute('data-table-scale');
                const originalState = await snapshot(page);
                await page.screenshot({ path: testInfo.outputPath(imageName) });
                await page.locator('[data-cardboard-camera="self"]').click();
                await expect(railOwners).toHaveCount(0);
                await page.locator('[data-cardboard-camera="back"]').click();
                await expect(railOwners).toHaveCount(expectedRailCount);
                await expect(table).toHaveAttribute('data-table-scale', originalScale);
                expect(await footprint()).toEqual(originalFootprint);
                expect(await snapshot(page)).toEqual(originalState);
                await page.locator('[data-cardboard-camera="market"]').click();
                await page.locator('#cardboardMarket .compact-market-filter-disclosure > summary').click();
                await expect(page.locator('#cardboardMarketDialog')).toBeVisible();
                await expect(railOwners).toHaveCount(expectedRailCount);
                expect(await footprint()).toEqual(originalFootprint);
                await page.locator('#cardboardMarketClose').click();
                await page.locator('[data-cardboard-camera="overview"]').click();
                await expectWholeTable(page, 2);
                await expect(railOwners).toHaveCount(expectedRailCount);
                await expect(table).toHaveAttribute('data-table-scale', originalScale);
                expect(await footprint()).toEqual(originalFootprint);
                expect(await snapshot(page)).toEqual(originalState);
            }
            // Eighteen facility types plus five landmarks fit better without
            // rails (native measurements show forcing rails shrinks cards).
            // Preserve this dense state and strengthen its original 40px check.
            await expect(page.locator('#cardboardSeats .cardboard-card')).toHaveCount(36);
            await verifyLandmarkLayout(0, 44, 'card-table-2-dense-landmarks.png');
            // Rails are useful for a smaller collection. Keep every original
            // rail/40px/footprint/scale/state/inspection/market assertion here.
            await page.evaluate(() => {
                GameRuntimeState.runtime.snapshot().game.players.forEach(player => {
                    player.cards = CARDS.slice(0, 5).map(card => createCardByName(card.name));
                });
                render();
            });
            await expect(page.locator('#cardboardSeats .cardboard-card')).toHaveCount(10);
            await verifyLandmarkLayout(2, 40, 'card-table-2-landmarks-beside.png');

            await page.evaluate(() => {
                GameSetupState.runtime.setCpuSpeed(3000);
                document.getElementById('cpuSpeed').value = '3000';
                startGameNow(2, Array.from({ length: 2 }, (_, index) => ({
                    type: 'cpu', difficulty: 'weak', name: `CPU${index + 1}`,
                })));
            });
            await expect(page.locator('#cardboardActionSlot #gameConnectivityPanel')).toBeVisible();
            await expect(page.locator('#gameActivityStatus')).toContainText('CPU');
            await expectWholeTable(page, 2);
            expect(await page.evaluate(() => {
                const roster = document.getElementById('cardboardRoster').getBoundingClientRect();
                const activity = document.getElementById('gameConnectivityPanel').getBoundingClientRect();
                return activity.top >= roster.bottom && activity.bottom <= innerHeight;
            }), 'CPU通知は所有者HUDを覆わず操作欄へ収まる').toBe(true);
            await page.screenshot({path:testInfo.outputPath('card-table-2-cpu-dock.png')});
        }
    });
}

test('共通カード卓は6〜9人の各人数でも市場と全所有者を保つ', async ({ page }, testInfo) => {
    for (const count of [6, 7, 8, 9]) {
        await prepare(page, { width: 844, height: 390 }, count);
        await expectWholeTable(page, count);
        await expectOwnedCards(page);
        const before = await snapshot(page);
        await page.locator('[data-cardboard-camera="market"]').click();
        await page.locator('[data-cardboard-camera="back"]').click();
        await expectWholeTable(page, count);
        expect(await snapshot(page)).toEqual(before);
        await page.screenshot({ path: testInfo.outputPath(`card-table-${count}.png`) });
    }
});

test('10人の320px縦持ちでも全員の所有カードと市場を俯瞰できる',async({page},testInfo)=>{
    await prepare(page,{width:320,height:844},10);
    await cameraCommand(page, 'overview');
    await expectWholeTable(page,10);
    await expectOwnedCards(page);
    const sides = await page.evaluate(async () => {
        const read = () => Array.from(document.querySelectorAll('#cardboardSeats > .cardboard-player'),
            panel => panel.dataset.seatPosition);
        const settled = read();
        render();
        const immediate = read();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { settled, immediate, next: read() };
    });
    expect(sides.immediate).toEqual(sides.settled);
    expect(sides.next).toEqual(sides.settled);
    await page.screenshot({path:testInfo.outputPath('card-table-10-portrait.png')});
});

for (const viewport of [{width:390,height:844},{width:844,height:390}]) {
    test(`共通カード卓の市場から建設して全員のカードへ戻れる ${viewport.width}`, { tag: '@review-profile' }, async ({page},testInfo)=>{
        await prepare(page,viewport,4);
        await page.evaluate(()=>{const game=GameRuntimeState.runtime.snapshot().game;game.phase=GAME_PHASES.BUILD;game.builtThisTurn=false;render();});
        await page.locator('[data-cardboard-camera="market"]').click();
        const purchase=page.locator('#cardboardMarket .compact-market-buy:not([disabled])').first();
        const name=await purchase.getAttribute('data-card-name');
        const before=await page.evaluate(()=>{const player=GameRuntimeState.runtime.snapshot().game.players[0];return{count:player.cards.length,coins:player.coins};});
        const ownerName=await page.evaluate(()=>GameRuntimeState.runtime.snapshot().game.players[0].name);
        await purchase.click();
        await expect(page.locator('#cardboardTableViewport')).toHaveAttribute('data-table-own-view', 'true');
        await expect(page.locator('#btnUndoShortcut')).toBeEnabled();
        await expect(page.locator('#btnSkip')).toBeFocused();
        await expect.poll(()=>page.evaluate(()=>GameRuntimeState.runtime.snapshot().game.players[0].cards.length)).toBe(before.count+1);
        expect(await page.evaluate(()=>GameRuntimeState.runtime.snapshot().game.players[0].coins)).toBeLessThan(before.coins);
        await expect(page.locator('#cardboardCurrentResult')).toContainText(ownerName);
        await expect(page.locator('#cardboardCurrentResult')).toContainText(name);
        await page.locator('[data-cardboard-camera="overview"]').click();
        await expectWholeTable(page,4);
        await expectOwnedCards(page);
        const title = page.locator('#cardboardMarket .compact-market-header h2');
        expect(await title.evaluate(element => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const text = range.getBoundingClientRect();
            const bounds = element.getBoundingClientRect();
            const scale = Number(document.getElementById('cardboardTableViewport').dataset.tableScale);
            return text.width <= bounds.width + 1 && text.height <= 32 * scale;
        }), '購入後も中央市場の全文を一行で読める').toBe(true);
        await page.screenshot({path:testInfo.outputPath(`market-after-purchase-${viewport.width}.png`)});
        await page.locator('#cardboardMarket [data-action="undoBuild"]').click();
        await page.locator('#confirmOkBtn').click();
        await expect.poll(()=>page.evaluate(()=>{
            const player=GameRuntimeState.runtime.snapshot().game.players[0];
            return {count:player.cards.length,coins:player.coins};
        })).toEqual(before);
        await expectWholeTable(page,4);
        expect(name).toBeTruthy();
    });
}

for(const viewport of [{width:320,height:844},{width:844,height:390},{width:1440,height:936}]) {
    test(`更新通知が出ていてもカード卓と収支を操作できる ${viewport.width}`,async({page})=>{
        await prepare(page,viewport,4);
        const before=await snapshot(page);
        await page.evaluate(()=>setPwaBannerVisible('pwaUpdateBanner',true));
        await expect(page.locator('#pwaUpdateBanner')).toBeVisible();
        await page.locator('[data-cardboard-camera="market"]').click();
        await page.locator('[data-cardboard-camera="overview"]').click();
        await page.locator('#cardboardEventDetails > summary').click();
        await expect(page.locator('#cardboardEventDetails')).toHaveAttribute('open','');
        await expect(page.locator('#pwaUpdateBanner')).toBeVisible();
        expect(await page.evaluate(() => {
            const banner = document.getElementById('pwaUpdateBanner').getBoundingClientRect();
            const actions = document.getElementById('cardboardActionSlot').getBoundingClientRect();
            const receipt = document.getElementById('cardboardDiceReceipt').getBoundingClientRect();
            return actions.bottom <= banner.top + 1 && receipt.bottom <= banner.top + 1;
        }), '更新通知は操作と開いた収支欄を覆わない').toBe(true);
        expect(await snapshot(page)).toEqual(before);
    });
}

// Back restores the view immediately before inspection, including a manually
// panned readable view; it does not merely reset the whole table.
test('市場確認から直前の倍率と位置へ戻れる', async ({ page }) => {
    await prepare(page, { width: 390, height: 844 }, 4);
    await cameraCommand(page, 'overview');
    const camera = page.locator('#cardboardTableViewport');
    const readView = () => camera.evaluate(viewport => ({
        scale: Number(viewport.dataset.tableScale),
        left: viewport.scrollLeft, top: viewport.scrollTop,
        mode: viewport.dataset.tableMode,
    }));
    const before = await snapshot(page);
    await page.locator('[data-cardboard-camera="market"]').click();
    await page.locator('[data-cardboard-camera="back"]').click();
    await expectWholeTable(page, 4);
    await cameraCommand(page, 'readable');
    await camera.focus();
    await camera.press('ArrowRight');
    await camera.press('ArrowUp');
    const previous = await readView();
    await page.locator('[data-cardboard-camera="market"]').click();
    await page.locator('[data-cardboard-camera="back"]').click();
    await expect.poll(readView).toEqual(previous);
    expect(await snapshot(page)).toEqual(before);
});

test('2指ピンチは卓を拡大しゲーム状態を変えない', async ({ page, browserName }, testInfo) => {
    await prepare(page, { width: 390, height: 844 }, 4);
    await cameraCommand(page, 'overview');
    const camera = page.locator('#cardboardTableViewport');
    await expectWholeTable(page, 4);
    const before = await snapshot(page);
    const scale = Number(await camera.getAttribute('data-table-scale'));
    const bounds = await camera.boundingBox();
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    const checkKeyboardDetail = async () => {
        const card = page.locator('#cardboardSeats .cardboard-card').first();
        await card.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#cardDetailModal')).toBeVisible();
        await expect(page.locator('#cardDetailModal')).toContainText(await card.getAttribute('data-card-name'));
        expect(await snapshot(page)).toEqual(before);
    };
    if (browserName !== 'chromium') {
        // Playwright exposes native multi-touch through CDP only. This branch
        // checks WebKit's DOM handlers, not native iOS gesture arbitration.
        testInfo.annotations.push({ type: 'input', description: 'Synthetic DOM touch; native multi-touch is covered by Chromium CDP only.' });
        const prevented = await camera.evaluate((viewport, point) => {
            const dispatch = (type, distance) => {
                const event = new Event(type, { bubbles: true, cancelable: true });
                Object.defineProperty(event, 'touches', { value: distance === null ? [] : [
                    { clientX: point.x - distance, clientY: point.y },
                    { clientX: point.x + distance, clientY: point.y },
                ] });
                viewport.dispatchEvent(event);
                return event.defaultPrevented;
            };
            dispatch('touchstart', 40);
            const moves = [50, 65, 80].map(distance => dispatch('touchmove', distance));
            dispatch('touchend', null);
            return moves;
        }, { x, y });
        expect(prevented).toEqual([true, true, true]);
        await expect.poll(async () => Number(await camera.getAttribute('data-table-scale'))).toBeGreaterThan(scale * 1.5);
        await expect(camera).toHaveAttribute('data-table-mode', 'free');
        expect(await page.evaluate(() => visualViewport.scale)).toBe(1);
        expect(await snapshot(page)).toEqual(before);
        await checkKeyboardDetail();
        return;
    }
    const client = await page.context().newCDPSession(page);
    await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    let touching = false;
    try {
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
            { x: x - 40, y, id: 0 }, { x: x + 40, y, id: 1 },
        ] });
        touching = true;
        for (const distance of [50, 65, 80]) {
            await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [
                { x: x - distance, y, id: 0 }, { x: x + distance, y, id: 1 },
            ] });
        }
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        touching = false;
        await expect.poll(async () => Number(await camera.getAttribute('data-table-scale'))).toBeGreaterThan(scale * 1.5);
        await expect(camera).toHaveAttribute('data-table-mode', 'free');
        expect(await page.evaluate(() => visualViewport.scale)).toBe(1);
        expect(await snapshot(page)).toEqual(before);
        await checkKeyboardDetail();
    } finally {
        if (touching) await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await client.detach();
    }
});

test('回転した所有カードは一度の選択で正面と詳細を開き直前の俯瞰へ戻れる', async ({ page }) => {
    await prepare(page, { width: 844, height: 390 }, 4);
    const viewport = page.locator('#cardboardTableViewport');
    const before = await viewport.evaluate(element => ({ scale: element.dataset.tableScale,
        left: element.scrollLeft, top: element.scrollTop }));
    const stateBefore = await snapshot(page);
    const card = page.locator('#cardboardSeats > [data-seat-position="left"] .cardboard-card').first();
    const name = await card.getAttribute('data-card-name');
    await card.click();
    await expect(viewport).toHaveAttribute('data-table-angle', '270');
    await expect(page.locator('#cardDetailModal')).toBeVisible();
    await expect(page.locator('#cardDetailModal')).toContainText(name);
    await page.keyboard.press('Escape');
    await expect(card).toBeFocused();
    await cameraCommand(page, 'back');
    await expect(viewport).toHaveAttribute('data-table-angle', '0');
    expect(await viewport.getAttribute('data-table-scale')).toBe(before.scale);
    const restored = await viewport.evaluate(element => ({ left: element.scrollLeft, top: element.scrollTop }));
    expect(Math.abs(restored.left - before.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(restored.top - before.top)).toBeLessThanOrEqual(1);
    expect(await snapshot(page)).toEqual(stateBefore);
});


for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
test(`市場の絞り込みはカード数に応じて棚高を縮め全体復帰で状態を変えない ${viewport.width}`, async ({ page }) => {
    await prepare(page, viewport, 4);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.phase = GAME_PHASES.BUILD;
        game.builtThisTurn = false;
        game.players[0].coins = 0;
        setCardFilter('');
        render();
    });
    const before = await snapshot(page);
    await page.locator('[data-cardboard-camera="market"]').click();
    const market = page.locator('#cardboardCenter');
    const oldRows = Number(await market.evaluate(node => node.style.getPropertyValue('--table-market-rows')));
    const oldHeight = await page.locator('#cardboardMarket .compact-market-facilities').evaluate(node => node.offsetHeight);
    const filterSummary = page.locator('#cardboardMarket .compact-market-filter-disclosure > summary');
    if (viewport.width === 390) { await filterSummary.focus(); await filterSummary.press('Enter'); }
    else await filterSummary.click();
    await expect(page.locator('#cardboardMarketDialog')).toBeVisible();
    await page.locator('#cardboardMarket [data-card-filter="affordable"]').click({ timeout: 10000 });
    await page.locator('#cardboardMarketClose').click();
    await expect(page.locator('#cardboardMarket .compact-market-filter-disclosure > summary')).toBeFocused();
    await expect.poll(() => market.evaluate((node, previousHeight) => {
        const cards = node.querySelectorAll('.compact-market-facilities .compact-market-item').length;
        const columns = Number(node.style.getPropertyValue('--table-market-columns'));
        const rows = Number(node.style.getPropertyValue('--table-market-rows'));
        return rows === Math.max(1, Math.ceil(cards / columns)) &&
            node.querySelector('.compact-market-facilities').offsetHeight < previousHeight;
    }, oldHeight)).toBe(true);
    expect(oldRows).toBeGreaterThan(1);
    await page.locator('[data-cardboard-camera="overview"]').click();
    await expectWholeTable(page, 4);
    expect(await snapshot(page)).toEqual(before);
});
}

// Only a deliberate inspection dismisses the brief greeting. Automatic layout
// and camera refreshes retain it, and the persistent turn HUD stays available.
for (const viewport of [{ width: 320, height: 844 }, { width: 390, height: 844 },
    { width: 844, height: 390 }, { width: 1440, height: 936 }]) {
    test(`明示的な正面閲覧だけがHUD手番通知を閉じて手番と対局状態を維持する ${viewport.width}px`, async ({ page }, testInfo) => {
        await prepare(page, viewport, 4);
        await page.evaluate(() => {
            // The table displays completed landmarks; make an actual built station
            // available before recording the immutable inspection baseline.
            GameRuntimeState.runtime.snapshot().game.players[0].landmarks[LANDMARK_NAMES.STATION] = true;
            render();
        });
        const before = await snapshot(page);
        const greeting = page.locator('#turnAnnouncer');
        for (const action of ['roster', 'self', 'readable', 'card', 'landmark']) {
            if (action === 'card' || action === 'landmark') await cameraCommand(page, 'self');
            const status = await page.evaluate(async () => {
                const game = GameRuntimeState.runtime.snapshot().game;
                // render queues the same automatic geometry work as a normal UI
                // refresh. It must not be interpreted as deliberate inspection.
                render();
                const startedAt = performance.now();
                showTurnAnnouncer(game.currentPlayer().name, false, game.currentPlayerIndex);
                const hasCue = () => document.getElementById('cardboardBoard').classList.contains('cardboard-turn-cue');
                const initialHudCue = hasCue();
                const automaticFrames = [];
                for (let frame = 0; frame < 3; frame++) {
                    await new Promise(resolve => requestAnimationFrame(resolve));
                    automaticFrames.push({ elapsed:performance.now()-startedAt, hudCue:hasCue() });
                }
                // A busy renderer can spend the full 1300ms lifetime in three
                // frames. Test early dismissal separately from natural expiry,
                // then start a fresh cue for the explicit inspection below.
                showTurnAnnouncer(game.currentPlayer().name, false, game.currentPlayerIndex);
                return { display: document.getElementById('turnAnnouncer').style.display,
                    initialHudCue, automaticFrames, showDurationMs:UiTurnAnnouncer.showDurationMs,
                    hudCue:hasCue(),
                    status: document.getElementById('turnStatusAnnouncer').textContent,
                    current: document.querySelector('#cardboardRoster [aria-current="true"]').textContent };
            });
            expect(status.display, `${action}: 中央通知でカード卓を隠さない`).toBe('none');
            expect(status.initialHudCue, `${action}: HUDの手番強調を開始する`).toBe(true);
            expect(status.automaticFrames.filter(frame => frame.elapsed < status.showDurationMs && !frame.hudCue),
                `${action}: 1300msの自然終了前に自動配置が通知を消さない ${JSON.stringify(status.automaticFrames)}`).toEqual([]);
            expect(status.hudCue, `${action}: 明示的な閲覧の前に新しい通知が存在する`).toBe(true);
            if (action === 'roster') await page.locator('#cardboardRoster [data-cardboard-player-index="1"]').click();
            else if (action === 'self' || action === 'readable') await cameraCommand(page, action);
            else {
                const owner = page.locator('#cardboardSeats > [data-player-index="0"]');
                await owner.locator(action === 'card' ? '.cardboard-card' : '.cardboard-landmark-built').first().click();
                await expect(page.locator('#cardDetailModal')).toBeVisible();
            }
            await expect(greeting).toBeHidden();
            await expect(page.locator('#cardboardBoard')).not.toHaveClass(/cardboard-turn-cue/);
            expect(await page.evaluate(() => turnAnnouncerTimerController.snapshot().timerAttached), `${action}: 明示的な閲覧で通知timerも解除する`).toBe(false);
            await expect(page.locator('#turnStatusAnnouncer')).toHaveText(status.status);
            const turnSeat = page.locator('#cardboardRoster [aria-current="true"]');
            await expect(turnSeat).toBeVisible();
            await expect(turnSeat).toHaveText(status.current);
            expect(await snapshot(page)).toEqual(before);
            if (action === 'card' || action === 'landmark') await page.keyboard.press('Escape');
        }
        await cameraCommand(page, 'overview');
        await expectWholeTable(page, 4);
        // Capture separately so screenshot I/O cannot consume the transient cue
        // before the inspection action being tested.
        await page.evaluate(() => {
            const game = GameRuntimeState.runtime.snapshot().game;
            showTurnAnnouncer(game.currentPlayer().name, false, game.currentPlayerIndex);
        });
        await page.screenshot({ path: testInfo.outputPath(`hud-turn-cue-${viewport.width}.png`) });
        await page.evaluate(() => dismissTurnGreeting());

    });

}


test('正面の全38施設はカードと原画を縮めず経済効果を表示し戻ると俯瞰へ戻る', { tag: '@review-construction' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 390, height: 844 }, 4);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players[0].cards = CARDS.map(card => createCardByName(card.name));
        game.players[0].dormantCards = [game.players[0].cards[0]];
        render();
    });
    const before = await snapshot(page);
    const owner = page.locator('#cardboardSeats > [data-player-index="0"]');
    await expect(owner.locator('.cardboard-dormant')).toHaveCount(1);
    const native = await owner.locator('.cardboard-card').evaluateAll(cards => cards.map(card => ({
        width: card.offsetWidth, height: card.offsetHeight, art: card.querySelector('.cardboard-art').offsetHeight,
    })));
    await page.locator('#cardboardRoster [data-cardboard-player-index="0"]').click();
    await expect(owner).toHaveClass(/cardboard-player-reading/);
    const tableViewport = page.locator('#cardboardTableViewport');
    // Initial seat inspection starts at the owner's real first row.
    await expect.poll(() => owner.locator('.cardboard-card').first().evaluate(card => {
        const bounds = card.getBoundingClientRect();
        const clip = document.getElementById('cardboardTableViewport').getBoundingClientRect();
        return bounds.left >= clip.left && bounds.right <= clip.right && bounds.top >= clip.top && bounds.bottom <= clip.bottom;
    })).toBe(true);
    const inspect = async () => owner.locator('.cardboard-card').evaluateAll(cards => {
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        return cards.map(card => {
            const effect = card.querySelector('.cardboard-effect');
            const style = getComputedStyle(effect);
            const text = getComputedStyle(effect, '::before');
            context.font = `${text.fontWeight} ${text.fontSize} ${text.fontFamily}`;
            const available = effect.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const name = card.querySelector('.cardboard-name');
            const badge = card.querySelector('.cardboard-dormant, .cardboard-activation');
            return { name: card.dataset.cardName, width: card.offsetWidth, height: card.offsetHeight,
                art: card.querySelector('.cardboard-art').offsetHeight,
                effect: effect.dataset.effectShort, display: style.display,
                measured: context.measureText(effect.dataset.effectShort).width, available,
                fits: context.measureText(effect.dataset.effectShort).width <= available + 0.5,
                nameFits: name.scrollHeight <= name.clientHeight + 1,
                badgeSeparate: !badge || effect.offsetTop + effect.offsetHeight <= badge.offsetTop ||
                    effect.offsetTop >= badge.offsetTop + badge.offsetHeight,
                effectFits: effect.scrollHeight <= effect.clientHeight + 1,
            };
        });
    });
    for (const viewport of [{ width: 320, height: 720 }, { width: 390, height: 844 },
        { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
        const anchor = await owner.evaluate(player => {
            const viewport = document.getElementById('cardboardTableViewport');
            const clip = viewport.getBoundingClientRect();
            const x = clip.left + viewport.clientLeft + viewport.clientWidth / 2;
            const y = clip.top + viewport.clientTop + viewport.clientHeight / 2;
            const cards = Array.from(player.querySelectorAll('.cardboard-card')).map(card => {
                const bounds = card.getBoundingClientRect();
                return { name: card.dataset.cardName, bounds,
                    distance: (bounds.left + bounds.width / 2 - x) ** 2 + (bounds.top + bounds.height / 2 - y) ** 2 };
            }).filter(card => card.bounds.right > clip.left && card.bounds.left < clip.right &&
                card.bounds.bottom > clip.top && card.bounds.top < clip.bottom).sort((a, b) => a.distance - b.distance);
            return { name: cards[0].name, scale: viewport.dataset.tableScale, angle: viewport.dataset.tableAngle };
        });
        const oldWidth = await page.evaluate(() => innerWidth);
        await page.setViewportSize(viewport);
        if (oldWidth !== viewport.width) {
            await expect.poll(() => owner.evaluate((player, name) => {
                const viewport = document.getElementById('cardboardTableViewport');
                const clip = viewport.getBoundingClientRect();
                const card = Array.from(player.querySelectorAll('.cardboard-card')).find(card => card.dataset.cardName === name);
                const bounds = card.getBoundingClientRect();
                return Math.abs(bounds.left + bounds.width / 2 - (clip.left + viewport.clientLeft + viewport.clientWidth / 2)) < 2 &&
                    Math.abs(bounds.top + bounds.height / 2 - (clip.top + viewport.clientTop + viewport.clientHeight / 2)) < 2;
            }, anchor.name)).toBe(true);
        }
        await expect(tableViewport).toHaveAttribute('data-table-scale', anchor.scale);
        await expect(tableViewport).toHaveAttribute('data-table-angle', anchor.angle);
        await expect(tableViewport).toHaveAttribute('data-table-focus-player', '0');
        const result = await inspect();
        expect(result).toHaveLength(38);
        expect(result.map(({ width, height, art }) => ({ width, height, art }))).toEqual(native);
        expect(result.filter(card => !card.effect || card.display === 'none' || !card.fits || !card.nameFits || !card.badgeSeparate || !card.effectFits)).toEqual([]);
        expect(await snapshot(page)).toEqual(before);
        await page.screenshot({ path: testInfo.outputPath(`economy-reading-${viewport.width}.png`) });
    }
    await page.locator('[data-cardboard-camera="overview"]').click();
    await expect(owner).not.toHaveClass(/cardboard-player-reading/);
    await expect(owner.locator('.cardboard-effect').first()).toBeHidden();
    expect(await snapshot(page)).toEqual(before);
});


test('高密度4人の再配置は閲覧中カードと倍率を保ち戻ると新しい卓を一望できる', { tag: '@review-construction' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 844, height: 390 }, 4);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players.forEach(player => {
            player.cards = CARDS.slice(0, 12).map(card => createCardByName(card.name));
            Object.keys(player.landmarks).forEach((name, index) => { player.landmarks[name] = index < 5; });
        });
        render();
    });
    await expectWholeTable(page, 4);
    const world = page.locator('#cardboardSeats');
    await expect(world).toHaveAttribute('data-table-packing', /^(cross|pinwheel)$/);
    await cameraCommand(page, 'self');
    const viewport = page.locator('#cardboardTableViewport');
    const anchor = await page.locator('#cardboardSeats > [data-player-index="0"]').evaluate(owner => {
        const viewport = document.getElementById('cardboardTableViewport'), clip = viewport.getBoundingClientRect();
        const x = clip.left + viewport.clientLeft + viewport.clientWidth / 2;
        const y = clip.top + viewport.clientTop + viewport.clientHeight / 2;
        const cards = Array.from(owner.querySelectorAll('.cardboard-card')).map(card => ({ card, rect: card.getBoundingClientRect() }))
            .filter(({ rect }) => rect.right > clip.left && rect.left < clip.right && rect.bottom > clip.top && rect.top < clip.bottom)
            .sort((a, b) => (a.rect.left + a.rect.width / 2 - x) ** 2 + (a.rect.top + a.rect.height / 2 - y) ** 2 -
                ((b.rect.left + b.rect.width / 2 - x) ** 2 + (b.rect.top + b.rect.height / 2 - y) ** 2));
        return { name: cards[0].card.dataset.cardName, scale: viewport.dataset.tableScale, angle: viewport.dataset.tableAngle };
    });
    const key = await world.getAttribute('data-table-layout-key');
    // Presentation growth fixture: only this explicit edit changes game state.
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players.forEach(player => { player.cards = CARDS.slice(0, 18).map(card => createCardByName(card.name)); });
        render();
    });
    const grown = await snapshot(page);
    await expect(world).toHaveAttribute('data-table-packing', 'pinwheel');
    expect(await world.getAttribute('data-table-layout-key')).not.toBe(key);
    await expect(viewport).toHaveAttribute('data-table-focus-player', '0');
    await expect(viewport).toHaveAttribute('data-table-scale', anchor.scale);
    await expect(viewport).toHaveAttribute('data-table-angle', anchor.angle);
    await expect.poll(() => page.locator('#cardboardSeats > [data-player-index="0"]').evaluate((owner, name) => {
        const viewport = document.getElementById('cardboardTableViewport'), clip = viewport.getBoundingClientRect();
        const rect = Array.from(owner.querySelectorAll('.cardboard-card')).find(card => card.dataset.cardName === name).getBoundingClientRect();
        return Math.abs(rect.left + rect.width / 2 - (clip.left + viewport.clientLeft + viewport.clientWidth / 2)) < 2 &&
            Math.abs(rect.top + rect.height / 2 - (clip.top + viewport.clientTop + viewport.clientHeight / 2)) < 2;
    }, anchor.name)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('pinwheel-growth-reading.png') });
    await cameraCommand(page, 'back');
    await expectWholeTable(page, 4);
    await expect(viewport).toHaveAttribute('data-table-mode', 'overview');
    await expectOwnedCards(page);
    const minimumWidth = await page.locator('#cardboardSeats .cardboard-card').evaluateAll(cards =>
        Math.min(...cards.map(card => {
            const rect = card.getBoundingClientRect();
            // Measure the same 160px card edge at every seat rotation.
            return Math.max(rect.width, rect.height);
        })));
    expect(minimumWidth).toBeGreaterThanOrEqual(31);
    expect(await snapshot(page)).toEqual(grown);
    await page.screenshot({ path: testInfo.outputPath('pinwheel-growth-overview.png') });
});

test('CPU処理通知で盤面が縮む最初の描画から施設とランドマークを俯瞰できる', async ({ page }, testInfo) => {
    await prepare(page, { width: 390, height: 844 }, 2, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        const cards = ['麦畑', 'パン屋', 'カフェ', 'コンビニ', '貸金業', '出版社', 'ピザ屋', '家具工場', 'ITベンチャー'];
        game.players.forEach((player, index) => {
            player.cards = cards.slice(0, index ? 6 : 9).map(createCardByName);
            Object.keys(player.landmarks).slice(0, index + 2).forEach(name => { player.landmarks[name] = true; });
        });
        render();
        acceptHotseatHandoff();
    });
    await cameraCommand(page, 'overview');
    await expectWholeTable(page, 2);
    // Stage the real station choice before rendering it, so the next UI
    // update grows both the choice row and the processing notification.
    await page.evaluate(() => GameRuntimeState.runtime.snapshot().game.rollDice());
    const before = await snapshot(page);
    expect(await page.evaluate(() => GameRuntimeState.runtime.snapshot().game.phase === GAME_PHASES.SELECT_DICE)).toBe(true);
    const frames = [];
    for (const visible of [true]) {
        const frame = await page.evaluate(visible => new Promise(resolve => {
            const viewport = document.getElementById('cardboardTableViewport');
            const previousHeight = viewport.clientHeight;
            const measure = () => {
                const clip = viewport.getBoundingClientRect();
                const items = [...viewport.querySelectorAll('.cardboard-player, #cardboardCenter, .cardboard-card, .cardboard-landmark-built')];
                const obstacles = [...viewport.querySelectorAll('.cardboard-card, .cardboard-landmark, #cardboardCenter')]
                    .map(element => element.getBoundingClientRect());
                const labelFailures = [...viewport.querySelectorAll('.cardboard-owner-label')].flatMap(label => {
                    const bounds = label.getBoundingClientRect();
                    return obstacles.some(rect => Math.min(bounds.right, rect.right) > Math.max(bounds.left, rect.left) &&
                        Math.min(bounds.bottom, rect.bottom) > Math.max(bounds.top, rect.top))
                        ? [{ owner:label.dataset.playerIndex, bounds:bounds.toJSON() }] : [];
                });
                return { visible, previousHeight, height:viewport.clientHeight, labelFailures,
                    count:items.length, builtCount:viewport.querySelectorAll('.cardboard-landmark-built').length, failures:items.flatMap(element => {
                        const bounds = element.getBoundingClientRect();
                        return bounds.width <= 0 || bounds.height <= 0 || bounds.left < clip.left - 2 || bounds.top < clip.top - 2 ||
                            bounds.right > clip.right + 2 || bounds.bottom > clip.bottom + 2
                            ? [{ name:element.dataset.cardName || element.dataset.landmarkName || element.id,
                                bounds:bounds.toJSON(), clip:clip.toJSON() }] : [];
                    }) };
            };
            let synchronous;
            const observer = new ResizeObserver(() => {
                if (viewport.clientHeight === previousHeight) return;
                observer.disconnect();
                // The product observer refits before paint. Inspect the first
                // frame, rather than polling until a delayed refit masks a clip.
                requestAnimationFrame(() => resolve({ ...measure(), synchronous }));
            });
            observer.observe(viewport);
            render();
            UiGameStatusEffects.applyActivityStatus({ visible, kind:'checking', announceLabel:'CPUが処理中', detail:'次の行動を検討しています' }, {
                container:document.getElementById('gameActivityStatus'), label:document.getElementById('gameActivityStatusLabel'),
                elapsed:document.getElementById('gameActivityStatusElapsed'), detail:document.getElementById('gameActivityStatusDetail'),
            });
            // updateGameActivityStatus applies both the effect and this parent
            // visibility. Reproduce that presentation change without running CPU actions.
            document.getElementById('gameConnectivityPanel').style.display = visible ? 'grid' : 'none';
            const synced = CardBoardField.syncViewport();
            // Same JavaScript task: RO has not yet delivered this size change.
            synchronous = { ...measure(), synced };
        }), visible);
        expect(frame.synchronous.count).toBeGreaterThan(15);
        expect(frame.synchronous.builtCount).toBe(5);
        expect(frame.synchronous.height).not.toBe(frame.synchronous.previousHeight);
        expect(frame.synchronous.failures, JSON.stringify(frame.synchronous)).toEqual([]);
        expect(frame.synchronous.labelFailures, JSON.stringify(frame.synchronous)).toEqual([]);
        expect(frame.count).toBeGreaterThan(15);
        expect(frame.builtCount).toBe(5);
        expect(frame.height).not.toBe(frame.previousHeight);
        expect(frame.failures, JSON.stringify(frame)).toEqual([]);
        expect(frame.labelFailures, JSON.stringify(frame)).toEqual([]);
        expect(await snapshot(page)).toEqual(before);
        frames.push(frame);
    }
    await page.evaluate(() => {
        UiGameStatusEffects.applyActivityStatus({ visible:false }, { container:document.getElementById('gameActivityStatus') });
        document.getElementById('gameConnectivityPanel').style.display = 'none';
    });
    await expectWholeTable(page, 2);
    await testInfo.attach('cpu-notice-first-frames', { body:JSON.stringify(frames, null, 2), contentType:'application/json' });
    await page.screenshot({ path:testInfo.outputPath('cpu-notice-overview.png') });
    await cameraCommand(page, 'readable');
    const reading = await page.evaluate(() => {
        const viewport = document.getElementById('cardboardTableViewport');
        const view = () => ({ mode:viewport.dataset.tableMode, scale:viewport.dataset.tableScale,
            angle:viewport.dataset.tableAngle, focus:viewport.dataset.tableFocusPlayer,
            transform:document.getElementById('cardboardSeats').style.transform });
        const before = view();
        const previousHeight = viewport.clientHeight;
        const panel = document.getElementById('gameConnectivityPanel');
        const activity = document.getElementById('gameActivityStatus');
        const panelDisplay = panel.style.display, activityDisplay = activity.style.display;
        activity.style.display = 'flex';
        panel.style.display = 'grid';
        const height = viewport.clientHeight;
        const synced = CardBoardField.syncViewport();
        const after = view();
        panel.style.display = panelDisplay;
        activity.style.display = activityDisplay;
        return { before, after, previousHeight, height, synced };
    });
    expect(reading.before.mode).toBe('free');
    expect(reading.height).not.toBe(reading.previousHeight);
    expect(reading.synced).toBe(false);
    expect(reading.after).toEqual(reading.before);
    expect(await snapshot(page)).toEqual(before);
});


test('横持ちの通常CPU通知は無効な操作欄を使い復旧通知と有効操作を隠さない', async ({ page }, testInfo) => {
    await prepare(page, { width: 844, height: 390 }, 4, false);
    await expect(page.locator('#btnRoll')).toBeEnabled();
    await expect(page.locator('#btnRoll')).toBeVisible();
    await page.evaluate(() => {
        GameSetupState.runtime.setCpuSpeed(3000);
        document.getElementById('cpuSpeed').value = '3000';
        startGameNow(4, Array.from({ length: 4 }, (_, index) => ({
            type: 'cpu', difficulty: 'weak', name: `にぎわう街の市長にぎわう街${index + 1}`,
        })));
        updateGameActivityStatus();
    });
    const panel = page.locator('#gameConnectivityPanel');
    await expect(panel).toHaveClass(/is-local-cpu-activity/);
    const geometry = await page.evaluate(() => {
        const panel = document.getElementById('gameConnectivityPanel');
        const viewport = document.getElementById('cardboardTableViewport');
        const status = document.getElementById('status');
        const buttons = document.querySelector('#cardboardActionSlot .buttons');
        const phase = status.querySelector('.cardboard-phase-indicator');
        const before = GameSnapshot.serializeUndoState(GameRuntimeState.runtime.snapshot().game, SHOP_STOCK, Number.MAX_SAFE_INTEGER);
        const height = viewport.clientHeight;
        const statusBounds = status.getBoundingClientRect();
        const panelBounds = panel.getBoundingClientRect();
        const phaseBounds = phase.getBoundingClientRect();
        const hidden = getComputedStyle(buttons).visibility;
        // Compare both arrangements in one task; CPU actions cannot run
        // between these presentation-only measurements.
        panel.classList.remove('is-local-cpu-activity');
        CardBoardField.syncViewport();
        const previousHeight = viewport.clientHeight;
        panel.classList.add('is-local-cpu-activity');
        CardBoardField.syncViewport();
        // Even a stale CPU status must never cover an enabled action.
        const roll = document.getElementById('btnRoll');
        const disabled = roll.disabled;
        roll.disabled = false;
        const enabledVisibility = getComputedStyle(buttons).visibility;
        roll.disabled = disabled;
        CardBoardField.syncViewport();
        return { height, previousHeight, hidden, enabledVisibility,
            aligned: Math.abs(panelBounds.top - statusBounds.top) <= 1,
            phaseVisible: phaseBounds.top >= statusBounds.top && phaseBounds.bottom <= statusBounds.bottom,
            panelHeight: panelBounds.height,
            stateUnchanged: JSON.stringify(before) === JSON.stringify(GameSnapshot.serializeUndoState(GameRuntimeState.runtime.snapshot().game, SHOP_STOCK, Number.MAX_SAFE_INTEGER)) };
    });
    expect(geometry.height - geometry.previousHeight, JSON.stringify(geometry)).toBeGreaterThanOrEqual(20);
    expect(geometry).toMatchObject({ hidden: 'hidden', enabledVisibility: 'visible', aligned: true, phaseVisible: true, panelHeight: 44, stateUnchanged: true });
    await expectWholeTable(page, 4);
    await page.screenshot({ path: testInfo.outputPath('cpu-inline-844.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('#cardboardActionSlot .buttons')).toHaveCSS('visibility', 'visible');
    await page.setViewportSize({ width: 844, height: 390 });
    const recovery = await page.evaluate(() => {
        updateGameActivityWatchdogStatus({ stage: 'recovering' });
        const panel = document.getElementById('gameConnectivityPanel');
        return { compact: panel.classList.contains('is-local-cpu-activity'),
            below: panel.getBoundingClientRect().top >= document.getElementById('status').getBoundingClientRect().bottom,
            buttons: getComputedStyle(document.querySelector('#cardboardActionSlot .buttons')).visibility };
    });
    expect(recovery).toEqual({ compact: false, below: true, buttons: 'visible' });
    await expect(page.locator('#gameActivityStatusLabel')).toContainText('自動復旧中');
    await testInfo.attach('cpu-inline-geometry', { body: JSON.stringify({ geometry, recovery }), contentType: 'application/json' });
});

test('狭幅でも収支操作は視点移動のスクロールに隠れない', { tag: ['@review-construction', '@review-profile'] }, async ({ page }, testInfo) => {
    await prepare(page, { width: 320, height: 568 }, 2, false);
    await page.evaluate(() => setTutorialEnabled(true));
    await expect(page.locator('#tutorialBox .plaza-guide-disclosure > summary')).toBeVisible();
    const summary = page.locator('#cardboardEventDetails > summary');
    const readable = () => summary.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const nav = document.getElementById('cardboardCameraTools').getBoundingClientRect();
        return bounds.width >= 44 && bounds.height >= 44 && bounds.left >= nav.left && bounds.right <= nav.right &&
            [0.15, 0.5, 0.85].every(fraction => {
                const top = document.elementFromPoint(bounds.left + bounds.width * fraction, bounds.top + bounds.height / 2);
                return top === element || element.contains(top);
            });
    });
    await expect.poll(readable, '出目確定前にも収支を操作できる').toBe(true);
    await page.evaluate(() => {
        GameRuntimeState.runtime.snapshot().game.rollDice([1]);
        render();
    });
    await expect(page.locator('#cardboardEventDetails')).toHaveAttribute('data-has-result', 'true');
    const before = await snapshot(page);
    for (const width of [320, 390, 844, 1440]) {
        await page.setViewportSize({ width, height: width === 844 ? 390 : width === 1440 ? 900 : 568 });
        await cameraCommand(page, 'overview');
        await expect.poll(readable, `収支は${width}pxの初期位置で全文操作できる`).toBe(true);
        if (width <= 999) await expect(summary).toHaveCSS('width', '44px');
        if (width === 320) {
            expect(await page.locator('[data-cardboard-camera="self"]').evaluate(element => {
                const bounds = element.getBoundingClientRect();
                const clip = document.getElementById('cardboardCameraButtons').getBoundingClientRect();
                return bounds.left >= clip.left && bounds.right <= clip.right;
            }), '出目確定後の全体表示でも自分ボタンを全文表示する').toBe(true);
        }
        await cameraCommand(page, 'market');
        await expect.poll(readable, '戻る操作が有効でも収支を隠さない').toBe(true);
        if (width === 320) {
            const market = page.locator('[data-cardboard-camera="market"]');
            const self = page.locator('[data-cardboard-camera="self"]');
            expect(await self.evaluate(element => {
                const bounds = element.getBoundingClientRect();
                const clip = document.getElementById('cardboardCameraButtons').getBoundingClientRect();
                return bounds.left >= clip.left && bounds.right <= clip.right &&
                    [0.15, 0.5, 0.85].every(fraction =>
                        document.elementFromPoint(bounds.left + bounds.width * fraction, bounds.top + bounds.height / 2) === element);
            }), '戻るが有効でも自分ボタンを横スクロールなしで全文表示する').toBe(true);
            await expect(page.locator('#cardboardMoreMenu > summary')).toHaveAccessibleName('メニュー');
            await page.screenshot({ path: testInfo.outputPath('receipt-controls-320-market.png') });
            await market.focus();
            await market.press('Tab');
            await expect(self).toBeFocused();
            expect(await self.evaluate(element => {
                const bounds = element.getBoundingClientRect();
                return document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2) === element;
            }), 'スクロール後のfocus対象を固定の全体ボタンで覆わない').toBe(true);
        }
        await summary.click();
        await expect(page.locator('#cardboardEventDetails')).toHaveAttribute('open', '');
        await summary.click();
        await cameraCommand(page, 'back');
        if (width === 320) await page.screenshot({ path: testInfo.outputPath('receipt-controls-320.png') });
    }
    expect(await snapshot(page)).toEqual(before);
});

test('縦持ち2人戦の終盤は所有者名を市場と施設群の境界で読める', { tag: '@review-construction' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 390, height: 844 }, 2, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players.forEach((player, index) => {
            player.name = `プレイヤー${index + 1}`;
            player.cards = CARDS.slice(0, index ? 16 : 14).map(card => createCardByName(card.name));
            Object.keys(player.landmarks).forEach((name, landmarkIndex) => { player.landmarks[name] = landmarkIndex < (index ? 2 : 5); });
        });
        render();
    });
    const before = await snapshot(page);
    for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await cameraCommand(page, 'overview');
        await expectWholeTable(page, 2);
        await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('#cardboardSeats > .cardboard-player')].every(panel => {
            const label = document.querySelector(`.cardboard-owner-label[data-player-index="${panel.dataset.playerIndex}"]`);
            if (!label || label.scrollWidth > label.clientWidth) return false;
            const bounds = label.getBoundingClientRect();
            const cards = [...panel.querySelectorAll('.cardboard-card')].map(card => card.getBoundingClientRect());
            return panel.dataset.seatPosition === 'bottom'
                ? bounds.bottom <= Math.min(...cards.map(card => card.top))
                : bounds.top >= Math.max(...cards.map(card => card.bottom));
        })), `所有者名は${width}pxでも施設群の市場側に置く`).toBe(true);
        const home = page.locator('#cardboardHomeTown');
        await expect(home).toBeHidden();
        await page.screenshot({ path: testInfo.outputPath(`owner-boundary-${width}.png`) });
        await cameraCommand(page, 'self');
        await expect(home).toBeInViewport({ ratio: 1 });
        await expect(home.locator('[data-building]')).toHaveCount(5);
        await cameraCommand(page, 'overview');
    }
    // A shorter viewport may place labels beside a ragged card row. Preserve
    // the complete ordinary names there without demanding an absent header gap.
    await page.setViewportSize({ width: 320, height: 568 });
    await cameraCommand(page, 'overview');
    const labels = page.locator('#cardboardOwnerLabels .cardboard-owner-label');
    await expect(labels).toHaveText(['プレイヤー1', 'プレイヤー2']);
    await expect.poll(() => labels.evaluateAll(elements => elements.every(label => {
        const index = Number(label.dataset.playerIndex);
        const bounds = label.getBoundingClientRect();
        const viewport = document.getElementById('cardboardTableViewport').getBoundingClientRect();
        const obstacles = [...document.querySelectorAll('#cardboardSeats .cardboard-card, #cardboardSeats .cardboard-landmark, #cardboardCenter')];
        return label.scrollWidth <= label.clientWidth && label.title === `席${index + 1} · プレイヤー${index + 1}` &&
            label.getAttribute('aria-label') === label.title && bounds.left >= viewport.left && bounds.right <= viewport.right &&
            bounds.top >= viewport.top && bounds.bottom <= viewport.bottom && !obstacles.some(element => {
                const rect = element.getBoundingClientRect();
                return Math.min(bounds.right, rect.right) > Math.max(bounds.left, rect.left) &&
                    Math.min(bounds.bottom, rect.bottom) > Math.max(bounds.top, rect.top);
            });
    })), '320×568でも名前を全文表示し所有施設と市場を覆わない').toBe(true);
    await page.screenshot({ path: testInfo.outputPath('owner-name-320-568.png') });
    expect(await snapshot(page)).toEqual(before);
    await page.evaluate(() => {
        GameRuntimeState.runtime.snapshot().game.players.forEach(player => { player.name = '街'; });
        render();
    });
    await cameraCommand(page, 'overview');
    const duplicateBefore = await snapshot(page);
    await expect(labels).toHaveText(['席1 · 街', '席2 · 街']);
    expect(await snapshot(page)).toEqual(duplicateBefore);
    // Spend the spare width on a mature opposite collection, while retaining
    // every card and the existing inspection/market controls.
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players.forEach((player, index) => {
            player.name = `プレイヤー${index + 1}`;
            player.cards = CARDS.slice(0, index ? 24 : 14).map(card => createCardByName(card.name));
        });
        render();
    });
    const denseBefore = await snapshot(page);
    await cameraCommand(page, 'overview');
    await expectWholeTable(page, 2);
    await expect.poll(() => page.locator('#cardboardSeats > .cardboard-player').evaluateAll(panels =>
        panels.every(panel => Number(panel.style.getPropertyValue('--table-owner-columns')) >= 6))).toBe(true);
    expect(Number(await page.locator('#cardboardTableViewport').getAttribute('data-table-scale'))).toBeGreaterThanOrEqual(0.21);
    expect(await page.locator('#cardboardSeats .cardboard-card').evaluateAll(cards =>
        cards.every(card => card.offsetWidth === 160 && card.offsetHeight === 134))).toBe(true);
    const overviewScale = await page.locator('#cardboardTableViewport').getAttribute('data-table-scale');
    await page.locator('#cardboardRoster [data-cardboard-player-index="1"]').click();
    await expect(page.locator('#cardboardTableViewport')).toHaveAttribute('data-table-angle', '180');
    await cameraCommand(page, 'back');
    await expect(page.locator('#cardboardTableViewport')).toHaveAttribute('data-table-scale', overviewScale);
    expect(await snapshot(page)).toEqual(denseBefore);
    await page.screenshot({ path: testInfo.outputPath('dense-opponents-320-568.png') });

});

for (const width of [390, 844]) test(`終盤の所属ラベルで通常の名前を全文読める ${width}px`, async ({ page }) => {
    await prepare(page, { width, height: width === 844 ? 390 : 844 }, 4, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players.forEach((player, index) => {
            player.name = `プレイヤー${index + 1}`;
            player.cards = CARDS.slice(0, 18).map(card => createCardByName(card.name));
            Object.keys(player.landmarks).forEach((name, landmarkIndex) => { player.landmarks[name] = landmarkIndex < 5; });
        });
        render();
    });
    await cameraCommand(page, 'overview');
    const labels = page.locator('#cardboardOwnerLabels .cardboard-owner-label');
    await expect(labels).toHaveCount(4);
    await expect.poll(() => labels.evaluateAll(elements => elements.every(label => {
        const bounds = label.getBoundingClientRect();
        const obstacles = [...document.querySelectorAll('#cardboardSeats .cardboard-card, #cardboardSeats .cardboard-landmark, #cardboardCenter')];
        return label.scrollWidth <= label.clientWidth && !obstacles.some(element => {
            const rect = element.getBoundingClientRect();
            return Math.min(bounds.right, rect.right) > Math.max(bounds.left, rect.left) &&
                Math.min(bounds.bottom, rect.bottom) > Math.max(bounds.top, rect.top);
        });
    })), '通常名は全文表示し施設と市場を覆わない').toBe(true);
});

// The DOM can grow a second card row before its queued ResizeObserver runs.
// The same render must update world geometry, not briefly clip an opponent.
test('所有施設が一行から増えた描画で相手のカードを卓上端に切らない', async ({ page }) => {
    await prepare(page, { width: 844, height: 390 }, 2, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players[0].cards = CARDS.slice(0, 5).map(card => createCardByName(card.name));
        game.players[1].cards = CARDS.slice(0, 7).map(card => createCardByName(card.name));
        render();
    });
    await cameraCommand(page, 'overview');
    await expectWholeTable(page, 2);
    const result = await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players[1].cards.push(createCardByName(CARDS[7].name));
        const before = GameSnapshot.serializeUndoState(game, SHOP_STOCK, Number.MAX_SAFE_INTEGER);
        render();
        const viewport = document.getElementById('cardboardTableViewport');
        const clip = viewport.getBoundingClientRect();
        const outside = [...document.querySelectorAll('#cardboardSeats .cardboard-card, #cardboardSeats .cardboard-landmark')]
            .filter(element => {
                const rect = element.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0 && (rect.left < clip.left + viewport.clientLeft ||
                    rect.top < clip.top + viewport.clientTop || rect.right > clip.left + viewport.clientLeft + viewport.clientWidth ||
                    rect.bottom > clip.top + viewport.clientTop + viewport.clientHeight);
            }).map(element => ({ name: element.getAttribute('data-card-name') || element.getAttribute('data-landmark-name'),
                bounds: element.getBoundingClientRect().toJSON() }));
        return { outside, before, after: GameSnapshot.serializeUndoState(game, SHOP_STOCK, Number.MAX_SAFE_INTEGER) };
    });
    expect(result.outside, '次のRAFを待たず全実カードを新しい盤面へ収める').toEqual([]);
    expect(result.after).toEqual(result.before);
});


test('終盤の所属名は端の空白を使いカードを覆わず全文を表示する', { tag: '@review-construction' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 320, height: 568 }, 2, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players[0].name = 'プレイヤー1';
        game.players[1].name = 'CPU（弱）・1';
        const cards = [
            ['寿司屋', 'パン屋', 'フラワーショップ', 'ビジネスセンター', 'ブドウ園', 'ピザ屋', '清掃業', 'バーガーショップ', 'サンマ漁船', 'ワイナリー', '引越し屋'],
            ['麦畑', '牧場', 'コンビニ', '森林', '家具工場', '鉱山', 'リンゴ園', 'パン屋', 'カフェ', 'フラワーショップ', '雑貨屋', 'ファミレス', 'ピザ屋', 'バーガーショップ', 'ビジネスセンター', '清掃業', '税務署', '貸金業', '引越し屋'],
        ];
        game.players.forEach((player, index) => {
            player.cards = cards[index].map(createCardByName);
            Array.from(getEnabledLandmarkSelection()).slice(0, index ? 2 : 5).forEach(name => { player.landmarks[name] = true; });
        });
        render();
    });
    const before = await snapshot(page);
    await cameraCommand(page, 'overview');
    await expectWholeTable(page, 2);
    await expect.poll(() => page.locator('#cardboardOwnerLabels > .cardboard-owner-label').count()).toBe(2);
    const measureOwners = command => {
        const table = document.getElementById('cardboardTableViewport');
        if (command) {
            // Measure in the click task, before a native scroll event or RAF
            // can hide a one-frame mismatch between the table and its labels.
            if (!table.scrollLeft && !table.scrollTop) throw new Error('拡大した卓の移動が必要');
            const button = document.querySelector(`[data-cardboard-camera="${command}"]`);
            if (!button || button.disabled) throw new Error(`カメラ操作不可 ${command}`);
            button.click();
            if (table.dataset.tableMode !== 'overview') throw new Error('全体表示に復帰していない');
        }
        const labels = [...document.querySelectorAll('#cardboardOwnerLabels > .cardboard-owner-label')];
        const viewport = table.getBoundingClientRect();
        const obstacles = [...document.querySelectorAll('#cardboardTableViewport .cardboard-card, #cardboardTableViewport .cardboard-landmark, #cardboardCenter')].map(element => element.getBoundingClientRect());
        return labels.map(label => {
            const bounds = label.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(label);
            const text = range.getBoundingClientRect();
            return { name: label.textContent, bounds: bounds.toJSON(), viewport: viewport.toJSON(),
                complete: text.left >= bounds.left && text.right <= bounds.right && text.top >= bounds.top && text.bottom <= bounds.bottom,
                contained: bounds.left >= viewport.left && bounds.right <= viewport.right && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom,
                overlaps: obstacles.some(rect => bounds.left < rect.right && bounds.right > rect.left && bounds.top < rect.bottom && bounds.bottom > rect.top) };
        });
    };
    const checkOwners = geometry => {
        expect(geometry.map(label => label.name).sort()).toEqual(['CPU（弱）・1', 'プレイヤー1'].sort());
        expect(geometry.every(label => label.complete && label.contained && !label.overlaps), JSON.stringify(geometry)).toBe(true);
    };
    checkOwners(await page.evaluate(measureOwners, null));
    for (const command of ['overview', 'back']) {
        await cameraCommand(page, 'readable');
        await expect(page.locator('#cardboardTableViewport')).toHaveAttribute('data-table-mode', 'free');
        checkOwners(await page.evaluate(measureOwners, command));
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
        checkOwners(await page.evaluate(measureOwners, null));
    }
    expect(await snapshot(page)).toEqual(before);
    await page.screenshot({ path: testInfo.outputPath('owner-edge-320.png') });
});

test('4人の共通CPU名の番号は縦持ちHUDでも省略しない', { tag: '@review-profile' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 390, height: 844 }, 4, false);
    await page.evaluate(() => {
        GameRuntimeState.runtime.snapshot().game.players.forEach((player, index) => {
            player.name = `CPU（弱）・${index + 1}`;
        });
        render();
        acceptHotseatHandoff();
    });
    const before = await snapshot(page);
    for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        for (let index = 0; index < 4; index++) {
            const seat = page.locator(`#cardboardRoster [data-cardboard-player-index="${index}"]`);
            await expect(seat.locator('.cardboard-roster-name')).toHaveText(`CPU（弱）・${index + 1}`);
            await expect(seat).toHaveAccessibleName(new RegExp(`席${index + 1}・CPU（弱）・${index + 1}`));
            await expect(seat.locator('.cardboard-roster-name-id')).toHaveText(`・${index + 1}`);
            expect(await seat.locator('.cardboard-roster-name-id').evaluate(element => {
                const range = document.createRange();
                range.selectNodeContents(element);
                const text = range.getBoundingClientRect();
                const clip = element.parentElement.getBoundingClientRect();
                const bounds = element.closest('button').getBoundingClientRect();
                return text.width > 0 && text.left >= clip.left && text.right <= clip.right &&
                    text.left >= bounds.left && text.right <= bounds.right && text.top >= bounds.top && text.bottom <= bounds.bottom &&
                    text.left >= 0 && text.right <= innerWidth &&
                    document.elementFromPoint((text.left + text.right) / 2, (text.top + text.bottom) / 2) === element;
            }), `${width}pxの席${index + 1}の末尾番号を隠さない`).toBe(true);
        }
        await page.screenshot({ path: testInfo.outputPath(`roster-identifiers-${width}.png`) });
    }
    expect(await snapshot(page)).toEqual(before);
});

// Presentation fixture: exercise long dice totals and a three-digit stack
// without claiming these controlled counts came from a played match.
test('卓の出目と枚数は長い出目でも重ならず施設アートを保つ', { tag: '@review-profile' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 844, height: 390 }, 4, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.players[0].cards = ['森林', '引越し屋', '会員制BAR', 'マグロ漁船'].flatMap(name =>
            Array.from({ length: name === '森林' ? 100 : name === '引越し屋' ? 12 : 1 }, () => createCardByName(name)));
        render();
    });
    const before = await snapshot(page);
    const cards = page.locator('#cardboardSeats > [data-player-index="0"] .cardboard-card');
    await expect(cards).toHaveCount(4);
    await expect(cards.filter({ has: page.locator('[data-dice-count="3"]') })).toHaveCount(2);
    await expect(cards.locator('.cardboard-count').filter({ hasText: '所有 ×100' })).toHaveCount(1);
    await expect(cards.locator('.cardboard-count').filter({ hasText: '所有 ×12' })).toHaveCount(1);
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 },
        { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate(async () => {
            await document.fonts.ready;
            let previous = '', stable = 0;
            for (let frame = 0; frame < 90; frame++) {
                await new Promise(resolve => requestAnimationFrame(resolve));
                const world = document.getElementById('cardboardSeats');
                const viewport = document.getElementById('cardboardTableViewport');
                const key = JSON.stringify([world.dataset.tableLayoutKey, viewport.dataset.tableScale,
                    viewport.clientWidth, viewport.clientHeight]);
                stable = key === previous ? stable + 1 : 0;
                previous = key;
                if (stable >= 4 && world.dataset.tableLayoutKey) return;
            }
            throw new Error('Card face review geometry did not settle');
        });
        await expectWholeTable(page, 4);
        await expectOwnedCards(page);
        await expect.poll(() => cards.evaluateAll(elements => elements.map(card => {
            const dice = card.querySelector('.cardboard-dice');
            const value = card.querySelector('.cardboard-count-value');
            const badge = value.parentElement;
            const range = document.createRange();
            range.selectNodeContents(dice);
            const diceText = range.getBoundingClientRect();
            const diceLines = range.getClientRects().length;
            range.selectNodeContents(value);
            const countText = range.getBoundingClientRect();
            const contains = (outer, inner) => inner.left >= outer.left && inner.right <= outer.right &&
                inner.top >= outer.top && inner.bottom <= outer.bottom;
            // Only a single number is enlarged in overview. Multi-value labels retain the shorter sizes.
            const overview = dice.closest('#cardboardTableViewport').dataset.tableMode === 'overview';
            const expectedDiceFont = dice.dataset.diceCount === '1' && overview ? '25px'
                : dice.dataset.diceCount === '3' ? '18px' : '22px';
            // Unrotated seat 0 allows direct text separation checks in screen coordinates.
            const checks = {
                width: card.offsetWidth === 160, height: card.offsetHeight === 134,
                diceFont: getComputedStyle(dice).fontSize === expectedDiceFont,
                countFont: getComputedStyle(badge).fontSize === '16px', countHeight: badge.offsetHeight === 22,
                stack: (badge.dataset.multiple === 'true') === (Number(value.textContent.slice(1)) > 1),
                stackVisible: (getComputedStyle(badge).boxShadow !== 'none') === (badge.dataset.multiple === 'true'),
                separated: diceText.right <= badge.getBoundingClientRect().left,
                oneLine: diceLines === 1, diceBand: contains(dice.getBoundingClientRect(), diceText),
                card: contains(card.getBoundingClientRect(), diceText), count: contains(badge.getBoundingClientRect(), countText),
            };
            return Object.values(checks).every(Boolean) ? null : { name: card.dataset.cardName, checks,
                diceText: diceText.toJSON(), diceBand: dice.getBoundingClientRect().toJSON(),
                countText: countText.toJSON(), badge: badge.getBoundingClientRect().toJSON() };
        }).filter(Boolean))).toEqual([]);
        await page.screenshot({ path: testInfo.outputPath(`card-face-dice-count-${viewport.width}.png`) });
    }
    expect(await snapshot(page)).toEqual(before);
});


test('4人の短い所有者名は狭い中盤でも全員の施設につながる', { tag: '@review-profile' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 320, height: 568 }, 4, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        const names = ['麦畑', 'パン屋', '牧場', '森林', 'コンビニ'];
        game.players.forEach(player => {
            player.cards = names.map(createCardByName);
            for (const name of names) if (!['麦畑', 'パン屋'].includes(name)) SHOP_STOCK[name]--;
            for (const name of Array.from(getEnabledLandmarkSelection()).slice(0, 2)) player.landmarks[name] = true;
        });
        render();
    });
    const before = await snapshot(page);
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await cameraCommand(page, 'overview');
        await expectWholeTable(page, 4);
        const labels = page.locator('#cardboardOwnerLabels .cardboard-owner-label');
        await expect(labels).toHaveText(['街1', '街2', '街3', '街4']);
        await expect.poll(() => labels.evaluateAll(elements => elements.every(label => {
            const rect = label.getBoundingClientRect();
            const clip = document.getElementById('cardboardTableViewport').getBoundingClientRect();
            const cards = [...document.querySelectorAll('#cardboardSeats .cardboard-card')];
            const obstacles = [...cards, ...document.querySelectorAll('#cardboardSeats .cardboard-landmark, #cardboardCenter')];
            const distance = node => {
                const box = node.getBoundingClientRect();
                return Math.hypot(Math.max(box.left - rect.right, rect.left - box.right, 0),
                    Math.max(box.top - rect.bottom, rect.top - box.bottom, 0));
            };
            const owned = cards.filter(card => card.closest('.cardboard-player').dataset.playerIndex === label.dataset.playerIndex);
            const others = cards.filter(card => !owned.includes(card));
            return label.scrollWidth <= label.clientWidth && rect.left >= clip.left && rect.right <= clip.right &&
                rect.top >= clip.top && rect.bottom <= clip.bottom &&
                Math.min(...owned.map(distance)) <= Math.min(...others.map(distance)) + 0.5 &&
                !obstacles.some(node => {
                    const box = node.getBoundingClientRect();
                    return rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top;
                });
        })), '全員の名前を省略せず、自分の施設群の近くへ重なりなく配置する').toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`owner-short-middle-${viewport.width}.png`) });
    }
    expect(await snapshot(page)).toEqual(before);
});

// Controlled reconstruction of the 323 real-play midgame, not a completed match.
test('844中盤の所有者ラベルは発動と視点復帰の採取フレームで施設を覆わない', { tag: '@review-profile' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 844, height: 390 }, 4, false);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        const names = ['CPU（弱）・1', 'CPU（弱）・2', 'プレイヤー1', 'CPU（弱）・4'];
        const cards = [
            ['麦畑', 'パン屋', 'コンビニ', '牧場'],
            ['麦畑', 'パン屋', 'コンビニ', 'バーガーショップ', 'ワイナリー', '青果市場', '出版社'],
            ['麦畑', '牧場', 'パン屋', 'コーン畑', '青果市場'],
            ['麦畑', 'パン屋', '出版社', 'テレビ局', '青果市場'],
        ];
        game.players.forEach((player, index) => {
            player.name = names[index];
            player.cards = cards[index].map(name => createCardByName(name));
            if (index !== 1) {
                player.cards.push(createCardByName('麦畑'));
                SHOP_STOCK['麦畑']--;
                player.landmarks[LANDMARK_NAMES.STATION] = true;
            }
            if (index === 0) player.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
            for (const name of cards[index]) if (!['麦畑', 'パン屋'].includes(name)) SHOP_STOCK[name]--;
        });
        game.currentPlayerIndex = 0;
        game.turnCount = 20;
        game.log = [];
        game.addLog(LOG_TYPES.SYSTEM, `👤 ${game.currentPlayer().name}のターン`);
        render();
    });
    const samples = [];
    const sampleFrames = async stage => samples.push(...await page.evaluate(stage => new Promise(resolve => {
        const frames = [];
        const started = performance.now();
        const collect = timestamp => {
            const viewport = document.getElementById('cardboardTableViewport');
            const labels = [...viewport.querySelectorAll('.cardboard-owner-label')].map(element => ({
                owner: element.dataset.playerIndex, text: element.textContent, rect: element.getBoundingClientRect().toJSON(),
            }));
            const cards = [...viewport.querySelectorAll('.cardboard-card')].map(element => ({
                owner: element.closest('.cardboard-player').dataset.playerIndex, name: element.dataset.cardName,
                rect: element.getBoundingClientRect().toJSON(), className: element.className,
                transform: getComputedStyle(element).transform,
                animations: element.getAnimations().map(animation => ({ currentTime: animation.currentTime, playState: animation.playState })),
            }));
            const overlaps = labels.flatMap(label => cards.flatMap(card => {
                const width = Math.min(label.rect.right, card.rect.right) - Math.max(label.rect.left, card.rect.left);
                const height = Math.min(label.rect.bottom, card.rect.bottom) - Math.max(label.rect.top, card.rect.top);
                return width > 0 && height > 0 ? [{ labelOwner: label.owner, cardOwner: card.owner, cardName: card.name, width, height }] : [];
            }));
            frames.push({ stage, timestamp, labels, cards, overlaps });
            if ((frames.length >= 9 && performance.now() - started >= 900) || frames.length >= 120) resolve(frames);
            else requestAnimationFrame(collect);
        };
        collect(performance.now());
    }), stage));
    await sampleFrames('initial');
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.rollDice(3);
        if (game.phase === GAME_PHASES.SELECT_DICE) game.selectDiceCount(false, 3);
        if (game.lastDiceResult !== 3 || game.phase !== GAME_PHASES.BUILD) {
            throw new Error(`Expected resolved dice 3/build, got ${game.lastDiceResult}/${game.phase}`);
        }
        render();
    });
    await sampleFrames('roll');
    const afterRoll = await snapshot(page);
    await cameraCommand(page, 'self');
    await cameraCommand(page, 'overview');
    await sampleFrames('camera-return');
    // Save evidence before assertions, including when the original defect recurs.
    require('node:fs').writeFileSync(testInfo.outputPath('owner-midgame-frames.json'), JSON.stringify(samples, null, 2));
    await page.screenshot({ path: testInfo.outputPath('owner-midgame-844.png') });
    expect(samples.every(sample => sample.labels.length === 4), JSON.stringify(samples.map(({ stage, labels }) => ({ stage, owners: labels.map(label => label.owner) })))).toBe(true);
    expect(samples.flatMap(sample => sample.overlaps.map(overlap => ({ stage: sample.stage, timestamp: sample.timestamp, ...overlap })))).toEqual([]);
    expect(await snapshot(page)).toEqual(afterRoll);
});

// Ragged late-game ownership reconstructed from the full UI review.
test('390終盤のCPU所有者名は空白へ全文で配置する', { tag: '@review-profile' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 390, height: 844 }, 4, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        const counts = [12, 13, 14, 12];
        const landmarks = [5, 2, 2, 3];
        const facilities = CARDS.map(card => card.name).filter(name => !['麦畑', 'パン屋'].includes(name));
        game.players.forEach((player, index) => {
            player.name = index ? `CPU（弱）・${index + 1}` : 'プレイヤー1';
            const names = ['麦畑', 'パン屋', ...facilities.slice(index, index + counts[index] - 2)];
            player.cards = names.map(createCardByName);
            for (const name of names) if (!['麦畑', 'パン屋'].includes(name)) SHOP_STOCK[name]--;
            Array.from(getEnabledLandmarkSelection()).slice(0, landmarks[index]).forEach(name => { player.landmarks[name] = true; });
        });
        render();
    });
    await cameraCommand(page, 'overview');
    const before = await snapshot(page);
    const geometry = await page.evaluate(() => {
        const obstacles = [...document.querySelectorAll('#cardboardSeats .cardboard-card, #cardboardSeats .cardboard-landmark, #cardboardCenter')]
            .map(element => element.getBoundingClientRect());
        return [...document.querySelectorAll('.cardboard-owner-label')].map(label => {
            const rect = label.getBoundingClientRect();
            return { owner: label.dataset.playerIndex, text: label.textContent, rect: rect.toJSON(),
                font: getComputedStyle(label).fontSize, complete: label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight,
                overlaps: obstacles.filter(box => rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top).length };
        });
    });
    require('node:fs').writeFileSync(testInfo.outputPath('owner-late-390.json'), JSON.stringify(geometry, null, 2));
    await page.screenshot({ path: testInfo.outputPath('owner-late-390.png') });
    expect(geometry.map(label => label.text)).toEqual(['プレイヤー1', 'CPU（弱）・2', 'CPU（弱）・3', 'CPU（弱）・4']);
    expect(geometry.every(label => label.font === '12px' && label.complete && label.overlaps === 0), JSON.stringify(geometry)).toBe(true);
    expect(await snapshot(page)).toEqual(before);
});

// Actual late-game cards reconstructed for repeatable ownership geometry.
// This does not replace a naturally completed UI match.
test('390終盤の自然対局配置は所有範囲を示す', { tag: '@review-profile' }, async ({ page }, testInfo) => {
    await prepare(page, { width: 390, height: 844 }, 4, false);
    const record = require('../fixtures/owner-late-390-natural.json');
    await page.evaluate(record => {
        const game = GameRuntimeState.runtime.snapshot().game;
        const state = record.snapshot;
        game.currentPlayerIndex = record.game.actor;
        game.turnCount = record.game.turn;
        game.phase = GAME_PHASES.BUILD;
        game.builtThisTurn = state.builtThisTurn;
        game.players.forEach((player, index) => {
            player.name = record.names[index];
            player.cards = state.playerCardNames[index].map(createCardByName);
            player.coins = state.playerCoins[index];
            Object.assign(player.landmarks, state.playerLandmarks[index]);
        });
        Object.assign(SHOP_STOCK, state.shopStock);
        render();
        acceptHotseatHandoff();
    }, record);
    await cameraCommand(page, 'overview');
    await expectWholeTable(page, 4);
    const before = await snapshot(page);
    const bracketInputs = await page.evaluate(() => ({
        cards: [...document.querySelectorAll('#cardboardSeats .cardboard-card')].map(card => ({ owner: card.closest('.cardboard-player').dataset.playerIndex, rect: card.getBoundingClientRect().toJSON() })),
        labels: [...document.querySelectorAll('.cardboard-owner-label')].map(label => ({ owner: label.dataset.playerIndex, rect: label.getBoundingClientRect().toJSON() })),
        obstacles: [...document.querySelectorAll('#cardboardSeats .cardboard-landmark, #cardboardCenter')].map(element => element.getBoundingClientRect().toJSON()),
    }));
    require('node:fs').writeFileSync(testInfo.outputPath('owner-bracket-inputs-390.json'), JSON.stringify(bracketInputs, null, 2));
    const brackets = await page.evaluate(() => {
        const viewport = document.getElementById('cardboardTableViewport').getBoundingClientRect();
        const obstacles = [...document.querySelectorAll('#cardboardSeats .cardboard-card, #cardboardSeats .cardboard-landmark, #cardboardCenter')].map(element => element.getBoundingClientRect());
        return [...document.querySelectorAll('.cardboard-owner-bracket')].map(svg => {
            const rect = svg.getBoundingClientRect();
            const path = svg.querySelector('path');
            const matrix = path.getScreenCTM();
            const segments = [...path.getAttribute('d').matchAll(/M([\d.+-]+),([\d.+-]+)L([\d.+-]+),([\d.+-]+)/g)].map(match => {
                const start = new DOMPoint(Number(match[1]), Number(match[2])).matrixTransform(matrix);
                const end = new DOMPoint(Number(match[3]), Number(match[4])).matrixTransform(matrix);
                return { left: Math.min(start.x, end.x) - 1, top: Math.min(start.y, end.y) - 1,
                    right: Math.max(start.x, end.x) + 1, bottom: Math.max(start.y, end.y) + 1 };
            });
            return { owner: svg.dataset.playerIndex, rect: rect.toJSON(), segments,
                clipped: rect.left < viewport.left || rect.right > viewport.right || rect.top < viewport.top || rect.bottom > viewport.bottom,
                overlaps: segments.flatMap((line, index) => [...obstacles,
                    ...[...document.querySelectorAll('.cardboard-owner-label')]
                        .filter(label => index !== 3 || label.dataset.playerIndex !== svg.dataset.playerIndex)
                        .map(label => label.getBoundingClientRect()),
                ].filter(box => line.left < box.right && line.right > box.left && line.top < box.bottom && line.bottom > box.top)).length };

        });
    });
    const crossedOwners = await page.evaluate(() => {
        const links = [...document.querySelectorAll('.cardboard-owner-link')].map(svg => ({
            owner: svg.dataset.playerIndex,
            shape: svg.querySelector('path, line'),
        }));
        const lines = links.flatMap(({ owner, shape }) => {
            const matrix = shape.getScreenCTM();
            const coordinates = shape.tagName.toLowerCase() === 'line'
                ? [[...['x1', 'y1', 'x2', 'y2'].map(name => Number(shape.getAttribute(name)))]]
                : [...shape.getAttribute('d').matchAll(/M([\d.+-]+),([\d.+-]+)L([\d.+-]+),([\d.+-]+)/g)].map(match => match.slice(1).map(Number));
            return coordinates.map(([x1, y1, x2, y2]) => {
                const a = new DOMPoint(x1, y1).matrixTransform(matrix);
                const b = new DOMPoint(x2, y2).matrixTransform(matrix);
                return { owner, left: Math.min(a.x, b.x) - 1, right: Math.max(a.x, b.x) + 1,
                    top: Math.min(a.y, b.y) - 1, bottom: Math.max(a.y, b.y) + 1 };
            });
        });
        return lines.flatMap((line, index) => lines.slice(index + 1).filter(other => line.owner !== other.owner &&
            line.left < other.right && line.right > other.left && line.top < other.bottom && line.bottom > other.top)
            .map(other => [line.owner, other.owner]));
    });
    expect(crossedOwners).toEqual([]);
    require('node:fs').writeFileSync(testInfo.outputPath('owner-brackets-390.json'), JSON.stringify(brackets, null, 2));
    expect(brackets.length, '空いた外縁で所有施設群の範囲を示す').toBeGreaterThan(0);
    expect(brackets.every(bracket => bracket.segments.length === 4 && !bracket.clipped && bracket.overlaps === 0), JSON.stringify(brackets)).toBe(true);
    await expect(page.locator('.cardboard-owner-label')).toHaveText(record.names);
    expect(await page.locator('.cardboard-owner-bracketed:not(.cardboard-player-current)').evaluateAll(panels =>
        panels.length > 0 && panels.every(panel => getComputedStyle(panel).borderTopColor === 'rgba(0, 0, 0, 0)'))).toBe(true);

    await page.screenshot({ path: testInfo.outputPath('owner-natural-390.png') });
    expect(await snapshot(page)).toEqual(before);
});

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    test('縦持ちで初期施設と目標案内が重ならず収まる ' + viewport.width, async ({ page }) => {
        await prepare(page, viewport, 4, false);
        await expect.poll(() => page.evaluate(() => {
            const table = document.querySelector('#cardboardTableViewport').getBoundingClientRect();
            const seat = document.querySelector('#cardboardSeats .cardboard-player-self');
            const rect = selector => seat.querySelector(selector).getBoundingClientRect();
            const goal = rect('.cardboard-next-landmark');
            const cards = rect('.cardboard-cards');
            return goal.height > 0 && goal.top >= table.top && goal.top >= rect('.cardboard-player-heading').bottom - 1
                && goal.bottom <= cards.top + 1 && cards.bottom <= table.bottom + 1
                && cards.left >= table.left - 1 && cards.right <= table.right + 1;
        })).toBe(true);
    });
}

for (const count of [2, 4]) {
    test(`中終盤の${count}人卓は手番、リーチ、発動した席と施設を正立表示し、札を一度押すと価格と効果が読める`,
        { tag: ['@pr-card-table', '@review-profile'] }, async ({ page }, testInfo) => {
        const landscape = { width: 844, height: 390 };
        await prepare(page, landscape, count);
        await page.evaluate(() => {
            const game = GameRuntimeState.runtime.snapshot().game;
            const targets = Player.landmarkNames().filter(name => getEnabledLandmarkSelection().has(name));
            const cards = ['麦畑', '牧場', 'パン屋', 'カフェ', 'コンビニ', 'チーズ工場', '家具工場'];
            game.players.forEach((player, index) => {
                player.cards = cards.map(name => createCardByName(name));
                if (index === 1) {
                    player.cards.push(createCardByName('森林'));
                    for (const name of targets.slice(0, -1)) player.landmarks[name] = true;
                }
            });
            game.rollDice(5);
            render();
        });
        const state = await snapshot(page);
        const facts = page.locator('#cardboardOverviewFacts');
        const camera = page.locator('#cardboardTableViewport');
        const seat = page.locator('#cardboardSeats > [data-player-index="1"]');
        const card = seat.locator('.cardboard-card[data-card-name="森林"]');
        const dialog = page.locator('#cardDetailModal');
        for (const size of [landscape, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
            await page.setViewportSize(size);
            await cameraCommand(page, 'overview');
            await expectWholeTable(page, count);
            await expect(facts.locator('.cardboard-overview-turn')).toHaveText('手番 街1');
            await expect(facts.locator('.cardboard-overview-reach')).toHaveText('リーチ 街2');
            await expect(facts.locator('.cardboard-overview-sources')).toHaveText('発動 街2の森林 +1');
            await expect.poll(() => facts.evaluate(line => {
                const table = document.getElementById('cardboardTableViewport').getBoundingClientRect();
                return [...line.children].every(element => {
                    const bounds = element.getBoundingClientRect();
                    return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 &&
                        bounds.bottom <= table.top + 1 && element.scrollWidth <= element.clientWidth + 1 &&
                        parseFloat(getComputedStyle(element).fontSize) >= 12 && getComputedStyle(element).transform === 'none';
                });
            })).toBe(true);
            await page.screenshot({ path: testInfo.outputPath(`overview-${count}-${size.width}.png`), scale: 'css' });
            await card.click();
            await expect(dialog).toBeVisible();
            await expect(dialog.locator('#cardDetailTitle')).toHaveText('森林');
            await expect(dialog.locator('#cardDetailOwner')).toHaveText('席2 · 街2 · 所有 ×1');
            await expect(dialog.locator('.card-detail-row').first()).toContainText('3');
            await expect(dialog.locator('.card-detail-effect')).toContainText('1コイン');
            for (const item of [dialog.locator('#cardDetailTitle'), dialog.locator('.card-detail-row').first().locator('span').last(),
                dialog.locator('.card-detail-effect')]) {
                await expect(item).toBeInViewport({ ratio: 1 });
                expect(await item.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(12);
            }
            await page.screenshot({ path: testInfo.outputPath(`detail-${count}-${size.width}.png`), scale: 'css' });
            await page.keyboard.press('Escape');
            await expect(facts).toBeHidden();
            await cameraCommand(page, 'back');
            await expect(camera).toHaveAttribute('data-table-mode', 'overview');
            await page.locator('#cardboardRoster [data-cardboard-player-index="1"]').click();
            await expect(camera).toHaveAttribute('data-table-focus-player', '1');
            await expect(card).toHaveAttribute('data-card-cost', '3');
            const typography = await card.evaluate(element => {
                const owner = element.closest('.cardboard-player');
                const matrix = new DOMMatrix(getComputedStyle(owner.parentElement).transform)
                    .multiply(new DOMMatrix(getComputedStyle(owner).transform));
                const name = getComputedStyle(element.querySelector('.cardboard-name'));
                const price = getComputedStyle(element, '::before');
                return { upright: matrix.a > 0 && matrix.d > 0 && Math.abs(matrix.b) + Math.abs(matrix.c) < .00001,
                    price: price.content, minimum: matrix.a * Math.min(parseFloat(name.fontSize), parseFloat(price.fontSize)) };
            });
            expect(typography.upright).toBe(true);
            expect(typography.price).toContain('建設');
            expect(typography.minimum).toBeGreaterThanOrEqual(12);
            await cameraCommand(page, 'back');
            expect(await snapshot(page)).toEqual(state);
        }
    });
}

test('閲覧中の交換で所有枚数が変わっても、詳細を閉じると元の席へ戻る', { tag: '@pr-card-table' }, async ({ page }) => {
    await prepare(page, { width: 390, height: 844 }, 2);
    await cameraCommand(page, 'overview');
    const cafe = page.locator('#cardboardSeats > [data-player-index="1"] .cardboard-card[data-card-name="カフェ"]');
    const otherCafe = page.locator('#cardboardSeats > [data-player-index="0"] .cardboard-card[data-card-name="カフェ"]');
    const owner = page.locator('#cardDetailOwner');
    const exchange = () => page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.phase = GAME_PHASES.PENDING;
        game.pendingBusiness = 1;
        const exchanged = game.resolveBusiness('麦畑', 1, 'カフェ');
        render();
        return exchanged;
    });

    await cafe.press('Enter');
    await expect(owner).toHaveText('席2 · 街2 · 所有 ×2');
    expect(await exchange()).toBe(true);
    await expect(owner).toHaveText('席2 · 街2 · 所有 ×1');
    await page.keyboard.press('Escape');
    await expect(cafe).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(owner).toHaveText('席2 · 街2 · 所有 ×1');
    expect(await exchange()).toBe(true);
    await expect(owner).toHaveText('席2 · 街2 · 所有 ×0');
    await expect(cafe).toHaveCount(0);
    await expect(otherCafe).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#cardboardRoster [data-cardboard-player-index="1"]')).toBeFocused();
    await expect(otherCafe).not.toBeFocused();
});

// Reproduce the 320x568 four-seat WebKit match at turn 14, before rolling.
// The overview must use the same physical extent as the return from reading.
test('320幅の中盤で4人の名前を保ち、相手の正面から卓の実寸に合う縮尺へ戻る', { tag: '@pr-card-table' }, async ({ page }) => {
    await prepare(page, { width: 320, height: 568 }, 4, false);
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.currentPlayerIndex = 2;
        game.turnCount = 14;
        const additions = [['引越し屋', '寿司屋', '森林'], ['ITベンチャー', '貸金業', '改装屋'], ['コーン畑', 'コーン畑'], ['麦畑']];
        game.players.forEach((player, index) => {
            player.name = index === 2 ? 'プレイヤー1' : 'CPU（弱）・' + (index + 1);
            player.cards = ['麦畑', 'パン屋', ...additions[index]].map(createCardByName);
            player.landmarks[LANDMARK_NAMES.STATION] = index > 0;
            player.landmarks[LANDMARK_NAMES.HARBOR] = index === 0 || index === 3;
        });
        game.log = [];
        game.addLog(LOG_TYPES.SYSTEM, '👤 プレイヤー1のターン');
        render();
        acceptHotseatHandoff();
    });
    const camera = page.locator('#cardboardTableViewport');
    const expectFit = async () => {
        await expectWholeTable(page, 4);
        await expect(camera).toHaveAttribute('data-table-mode', 'overview');
        await expect(page.locator('.cardboard-owner-label')).toHaveCount(4);
        await expect.poll(() => camera.evaluate(view => {
            const world = view.querySelector('#cardboardSeats');
            const scale = Math.min(view.clientWidth / world.offsetWidth, view.clientHeight / world.offsetHeight);
            return Math.abs(Number(view.dataset.tableScale) - scale);
        })).toBeLessThanOrEqual(0.0006);
    };
    await cameraCommand(page, 'overview');
    await expectFit();
    const scale = await camera.getAttribute('data-table-scale');
    await page.locator('#cardboardRoster [data-cardboard-player-index="3"]').click();
    await expect(camera).toHaveAttribute('data-table-focus-player', '3');
    await cameraCommand(page, 'back');
    await expectFit();
    await expect(camera).toHaveAttribute('data-table-scale', scale);
});
