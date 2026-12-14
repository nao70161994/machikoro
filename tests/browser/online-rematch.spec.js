const { test, expect } = require('@playwright/test');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { stubAds } = require('./helpers/title');

test.use({ serviceWorkers: 'block', video: 'off', trace: 'off' });

for (const count of [2, 4]) {
    test(`オンライン${count}人戦は提案中だけ断れて再提案後の全員同意で再戦する`, { tag: '@pr-browser' }, async ({ browser }, testInfo) => {
        test.setTimeout(120000);
        const server = fork(require.resolve('./helpers/rematch-server'), [], {
            env: { ...process.env, NTFY_TOPIC: '', NODE_ENV: 'test', CANONICAL_STATE_STORE: 'noop' },
        });
        const pages = [];
        try {
            const [port] = await once(server, 'message');
            for (let seat = 0; seat < count; seat++) {
                const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
                pages.push(page);
                await stubAds(page);
                await page.goto(`http://127.0.0.1:${port}/`);
                await page.locator('#tabOnline').click();
                await page.locator('#playerNameInput').fill(`街${seat + 1}`);
            }
            const [host, guest] = pages;
            if (count > 2) {
                await host.locator('#onlineAdvancedSettings > summary').click();
                for (let seat = 2; seat < count; seat++) {
                    await host.locator('[data-ui-action="changeOnlineCount"][data-delta="1"]').click();
                }
                await host.locator('#onlineAdvancedSettings > summary').click();
            }
            await host.evaluate(() => replaceEnabledLandmarkSelection(['駅']));
            await host.locator('#onlineCreateSubmitButton').click();
            const room = await host.locator('#onlineWaitingPanel .room-id-display').innerText();
            const ready = '[data-ui-action="setOnlineLobbyReady"][data-ready="true"]';
            for (const page of pages.slice(1)) {
                await page.locator('#onlineTabJoin').click();
                await page.locator('#roomIdInput').fill(room.trim());
                await page.locator('#onlineJoinSubmitButton').click();
                await page.locator(ready).click();
            }
            await host.locator(ready).click();
            let active;
            for (const page of pages) {
                await expect(page.locator('#gameScreen')).toBeVisible();
                if (await page.evaluate(() => onlineSessionSnapshot().myPlayerIndex ===
                    GameRuntimeState.runtime.snapshot().game.currentPlayerIndex)) active = page;
            }
            await active.locator('#btnRoll').click();
            await active.locator('#cardboardMarketLandmarksTab').click();
            await active.locator('#cardboardMarketDialog [data-action="buildLandmark"][data-landmark-name="駅"]').click();
            if (await active.locator('#confirmModal').isVisible()) await active.locator('#confirmOkBtn').click();

            const decline = '#winnerDeclineButton';
            const agree = '#winnerRematchButton';
            const status = '#winnerRematchStatus';
            for (const page of pages) {
                await expect(page.locator(agree)).toBeVisible();
                await expect(page.locator(decline)).toBeHidden();
            }
            await host.screenshot({ path: testInfo.outputPath('result.png') });
            await guest.locator(agree).click();
            await expect(host.locator(status)).toContainText(`1/${count}`);
            await host.screenshot({ path: testInfo.outputPath('proposal.png') });
            await host.locator(decline).focus();
            await host.keyboard.press('Enter');
            for (const page of pages) {
                await expect(page.locator(status)).toContainText('見送り');
                await expect(page.locator(decline)).toBeHidden();
            }
            await expect(host.locator(agree)).toBeFocused();
            for (let seat = 0; seat < count; seat++) {
                await pages[seat].locator(agree).click();
                if (seat + 1 < count) await expect(host.locator(status)).toContainText(`${seat + 1}/${count}`);
            }
            for (const page of pages) {
                await expect(page.locator(agree)).toBeHidden();
                await expect.poll(() => page.evaluate(() => {
                    const game = GameRuntimeState.runtime.snapshot().game;
                    return game && [game.turnCount, ...game.players.map(player => player.coins)];
                })).toEqual([0, ...Array(count).fill(3)]);
            }
        } finally {
            server.kill();
            for (const page of pages) await page.close();
        }
    });
}
