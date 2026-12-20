const { test, expect } = require('@playwright/test');
const { stubAds } = require('./helpers/title');

for (const width of [320, 390, 844, 1440]) {
    test(`待機テーブルの2〜10席は長い名前と管理操作でも重ならない ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 844 ? 390 : 844 });
        await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'plaza'));
        await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
        await page.goto('/');
        await page.locator('#tabOnline').click();
        await expect(page.locator('#tabContentOnline')).toBeVisible();
        for (const count of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
            await page.evaluate(count => {
                const names = Array.from({ length: count }, (_, index) => index === count - 1
                    ? '待機中...' : index === 2 ? 'CPU（普通）'
                    : `参加者${index + 1}・長い名前の街を育てる仲間`);
                const participants = names.flatMap((name, index) => name === '待機中...' || name === 'CPU（普通）' ? [] : [{
                    index, name, participantId: `p${index}`, connected: index !== 1, ready: index !== 0,
                    ...(index === 1 ? { reservedUntil: 61000 } : {}),
                }]);
                document.getElementById('onlineWaitingPanel').innerHTML = OnlineRoomShare.buildWaitingHtml('ABC123', names, {
                    isHost: true, myPlayerIndex: 0, hostPlayerIndex: 0, participants, now: 1000,
                });
            }, count);
            const seats = page.locator('#onlineWaitingPanel .room-seat');
            await expect(seats).toHaveCount(count);
            const tableLayout = page.locator('#onlineWaitingPanel .room-table-layout');
            if (count > 4) await expect(tableLayout).toHaveClass(/room-table-layout-roster/);
            else await expect(tableLayout).not.toHaveClass(/room-table-layout-roster/);
            if (width === 320) {
                expect(await page.locator('.room-seat-list').evaluate(list =>
                    getComputedStyle(list).gridTemplateColumns.trim().split(/\s+/).length)).toBe(1);
            }
            expect(await seats.evaluateAll(items => items.map(item => Number(item.dataset.seatIndex))))
                .toEqual(Array.from({ length: count }, (_, index) => index));
            await expect(page.locator('.room-seat[data-seat-self="true"] .room-seat-roles')).toHaveText('ホストあなた');
            await expect(page.locator('.room-ready-btn')).toHaveText('準備完了にする');
            await expect(page.locator('.room-ready-btn')).toHaveAttribute('aria-pressed', 'false');
            await expect(page.locator('.room-seat[data-seat-state="empty"] .room-seat-name')).toHaveText('空いている席');
            if (count >= 3) {
                await expect(page.locator('.room-seat[data-seat-index="1"] .room-seat-state')).toHaveText('再接続待ち');
                await expect(page.locator('.room-seat[data-seat-index="1"] .room-seat-remove')).toHaveAttribute('data-player-index', '1');
                await expect(page.locator('.room-seat[data-seat-index="1"] .room-seat-remove')).toHaveAttribute('aria-label', /再接続待ち.*待機室から外す/);
            }
            if (count >= 4) await expect(page.locator('.room-seat[data-seat-index="2"] .room-seat-state')).toHaveText('CPU');
            await expect.poll(() => page.evaluate(() => {
                const table = document.querySelector('.room-table-layout').getBoundingClientRect();
                const seats = [...document.querySelectorAll('.room-table-layout .room-seat')];
                const rects = [...seats, document.querySelector('.room-game-table')]
                    .map(item => item.getBoundingClientRect());
                const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
                const violations = [];
                rects.forEach((rect, index) => {
                    if (rect.width <= 0 || rect.height <= 0 || rect.left < table.left || rect.right > table.right ||
                            rect.top < table.top || rect.bottom > table.bottom) violations.push(`outside:${index}`);
                    rects.slice(index + 1).forEach((other, offset) => {
                        if (overlaps(rect, other)) violations.push(`overlap:${index}/${index + offset + 1}`);
                    });
                });
                for (const button of document.querySelectorAll('.room-ready-btn, .room-seat-remove')) {
                    const rect = button.getBoundingClientRect();
                    if (rect.width < 44 || rect.height < 44) violations.push(`touch:${button.className}`);
                }
                if (document.documentElement.scrollWidth > innerWidth) violations.push('horizontal-overflow');
                return violations;
            })).toEqual([]);
        }
        await expect(page.locator('#crashScreen')).toBeHidden();
    });
}

test('にぎわい広場の320×568待機室ではルーム操作と参加席を早めに見せる', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
    await page.goto('/');
    await page.locator('#tabOnline').click();
    await page.evaluate(() => {
        const players = ['街A', '街B', '街C', '街D'];
        const participants = players.map((name, index) => ({ index, name, participantId: `p${index}`, connected: true, ready: index !== 0 }));
        document.getElementById('onlineWaitingPanel').innerHTML = OnlineRoomShare.buildWaitingHtml('ABC123', players, {
            isHost: true, myPlayerIndex: 0, hostPlayerIndex: 0, participants,
        });
    });

    const idRow = page.locator('#onlineWaitingPanel .room-share-row');
    await expect(page.locator('#onlineWaitingPanel .room-id-copy-btn')).toBeVisible();
    await expect(page.locator('#onlineWaitingPanel .room-seat')).toHaveCount(4);
    expect(await idRow.evaluate(element => getComputedStyle(element).flexDirection)).toBe('row');
    expect((await page.locator('#onlineWaitingPanel .room-seat').first().boundingBox()).y).toBeLessThan(480);
    expect((await page.locator('#onlineWaitingPanel .room-game-table-art').boundingBox()).width).toBeLessThanOrEqual(128);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const share = page.locator('#onlineWaitingPanel .room-invite-copy-btn');
    const qr = page.locator('#onlineWaitingPanel .room-qr-toggle');
    const shareBox = await share.boundingBox(), qrBox = await qr.boundingBox();
    for (const box of [shareBox, qrBox]) {
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(Math.abs(shareBox.y - qrBox.y)).toBeLessThan(1);
    expect(shareBox.x + shareBox.width).toBeLessThanOrEqual(qrBox.x);
    await qr.click();
    await expect(qr).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#onlineWaitingPanel .room-qr-container')).toBeVisible();
    await qr.click();
    await expect(qr).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#onlineWaitingPanel .room-qr-container')).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('cardboard-lobby-320x568.png'), fullPage: false });
});

test('にぎわい広場待機室は高コントラストで席状態と操作を識別できる', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.locator('#tabOnline').click();
    await page.evaluate(() => {
        document.documentElement.dataset.design = 'cardboard';
        document.body.classList.add('accessibility-high-contrast');
        document.getElementById('onlineWaitingPanel').innerHTML = OnlineRoomShare.buildWaitingHtml('ABC123', [
            '街A', '待機中...'], { isHost: true, myPlayerIndex: 0, hostPlayerIndex: 0,
                participants: [{ index: 0, name: '街A', connected: true, ready: true }] });
    });
    const ready = page.locator('#onlineWaitingPanel .room-ready-btn');
    const role = page.locator('#onlineWaitingPanel .room-seat-roles > span').first();
    const state = page.locator('#onlineWaitingPanel .room-seat[data-seat-state="ready"] .room-seat-state');
    await expect(ready).toBeVisible();
    await expect.poll(() => ready.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(0, 0, 0)');
    await expect.poll(() => role.evaluate(element => getComputedStyle(element).color)).toBe('rgb(255, 230, 109)');
    await expect.poll(() => state.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(0, 0, 0)');
    await expect(page.locator('#onlineWaitingPanel .room-game-table-art')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('初回の招待・参加と自分の準備は390幅のインストール案内より上に収まる', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ body: '' }));
    const showInstall = async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true })));
        await expect(page.locator('#pwaInstallBanner')).toBeVisible();
    };
    const visibleTogether = async (controls, name) => {
        await expect.poll(() => page.evaluate(selectors => {
            const bottom = Math.min(innerHeight, document.getElementById('pwaInstallBanner').getBoundingClientRect().top);
            return selectors.filter(selector => {
                const node = document.querySelector(selector);
                if (!node) return true;
                const box = node.getBoundingClientRect();
                const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
                return box.top < 0 || box.bottom > bottom || box.left < 0 || box.right > innerWidth ||
                    box.height < 44 || box.width < 44 || !node.contains(hit);
            });
        }, controls)).toEqual([]);
        await page.screenshot({ path: testInfo.outputPath(name + '.png'), scale: 'css', animations: 'disabled' });
    };
    await page.goto('/');
    await showInstall();
    await page.locator('#tabOnline').click();
    const create = page.locator('#onlineCreateSubmitButton');
    await expect(create).toHaveText('招待リンクを作る');
    await visibleTogether(['#playerNameInput', '#onlineAdvancedSettings > summary', '#onlineCreateSubmitButton'], 'online-create');
    await page.locator('#onlineTabJoin').click();
    const join = ['#playerNameInput', '#roomIdInput', '#onlineJoinSubmitButton'];
    await visibleTogether(join, 'online-join');

    await page.goto('/?room=ABC123');
    await showInstall();
    await expect(page.locator('#onlineTabJoin')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#roomIdInput')).toHaveValue('ABC123');
    await visibleTogether(join, 'online-invite');
    await page.locator('#onlineTabCreate').click();
    await page.locator('#playerNameInput').fill('あおい');
    await create.click();
    const ready = page.locator('.room-ready-btn');
    await expect(ready).toHaveText('準備完了にする');
    await expect(page.locator('#onlineStatus')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(ready).toBeFocused();
    await visibleTogether(['.room-ready-btn', '.room-invite-copy-btn', '.room-qr-toggle', '.room-id-copy-btn'], 'online-ready');
    await ready.click();
    await expect(ready).toHaveText('準備を取り消す');
    await expect(page.locator('.room-host-start-btn')).toBeEnabled();
    for (const selector of ['.room-id-copy-btn', '.room-invite-copy-btn']) {
        const copy = page.locator(selector);
        await copy.focus();
        await page.evaluate(() => setOnlineLobbyReady(document.querySelector('.room-ready-btn').dataset.ready === 'true'));
        await expect(ready).toHaveAttribute('data-ready', selector === '.room-id-copy-btn' ? 'true' : 'false');
        await expect(copy).toBeFocused();
    }

    // A denied Clipboard API must still allow manual copying across roster updates.
    await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true, value: { writeText: async () => { throw new Error('clipboard denied'); } },
        });
    });
    await page.locator('.room-invite-copy-btn').click();
    const manual = page.locator('.room-invite-fallback');
    await expect(manual).toBeFocused();
    const link = await manual.inputValue();
    expect(new URL(link).searchParams.get('room')).toBe(await page.locator('.room-id-display').innerText());
    const selection = () => manual.evaluate(input => [input.selectionStart, input.selectionEnd]);
    expect(await selection()).toEqual([0, link.length]);
    await manual.evaluate(input => {
        input.setSelectionRange(2, 9);
        setOnlineLobbyReady(false);
    });
    await expect(ready).toHaveAttribute('data-ready', 'true');
    await expect(manual).toBeFocused();
    await expect(manual).toHaveValue(link);
    expect(await selection()).toEqual([2, 9]);
});

test('招待リンクから入ったゲストは自席と待ち理由を確認して準備をやり直せる', { tag: '@pr-browser' }, async ({ page: host, browser }) => {
    await stubAds(host);
    await host.goto('/');
    await host.locator('#tabOnline').click();
    await host.locator('#playerNameInput').fill('あおい');
    await host.locator('#onlineCreateSubmitButton').click();
    await host.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true, value: { writeText: async value => { window.invite = value; } },
        });
    });
    await host.locator('.room-invite-copy-btn').click();
    const link = await host.evaluate(() => window.invite);
    const guest = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, serviceWorkers: 'block' });
    try {
        await stubAds(guest);
        await guest.goto(link);
        await expect(guest.locator('#roomIdInput')).toHaveValue(await host.locator('.room-id-display').innerText());
        await guest.locator('#playerNameInput').fill('ひなた');
        await guest.locator('#onlineJoinSubmitButton').tap();
        const ready = guest.locator('.room-ready-btn');
        await expect(ready).toHaveAccessibleDescription(/ひなた.*2席目.*準備中.*自動開始/);
        await expect(guest.locator('#onlineStatus')).toBeFocused();
        await guest.keyboard.press('Tab');
        await expect(ready).toBeFocused();
        for (const pressed of [true, false, true]) {
            await guest.keyboard.press('Enter');
            await expect(ready).toHaveAttribute('aria-pressed', String(pressed));
            await expect(ready).toBeFocused();
            await expect(ready).toHaveAccessibleDescription(pressed
                ? /ひなた.*2席目.*準備完了.*ほかの参加者の準備を待っています/
                : /ひなた.*2席目.*準備中.*自動開始/);
            await expect(guest.locator('#gameScreen')).toBeHidden();
        }
        await host.locator('.room-ready-btn').click();
        for (const page of [host, guest]) await expect(page.locator('#gameScreen')).toBeVisible();
    } finally {
        await guest.close();
    }
});
