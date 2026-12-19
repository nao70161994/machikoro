const { test, expect } = require('@playwright/test');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { stubAds } = require('./helpers/title');

test.use({ serviceWorkers: 'block', video: 'off', trace: 'off' });

function launchServer(port = 0) {
    return fork(require.resolve('./helpers/rematch-server'), [String(port)], {
        env: { ...process.env, NTFY_TOPIC: '', NODE_ENV: 'test', CANONICAL_STATE_STORE: 'noop' },
    });
}

async function compareWithServer(server, room, pages) {
    const reply = once(server, 'message');
    server.send(room.trim());
    const [canonical] = await reply;
    expect(canonical).toBeTruthy();
    for (const page of pages) {
        await expect.poll(() => page.evaluate(() => {
            const { log, reviewSummary, ...state } = GameSnapshot.serializeGameState(
                GameRuntimeState.runtime.snapshot().game, SHOP_STOCK);
            return { state, seq: _onlineActionSequenceController.snapshot() };
        })).toEqual(canonical);
    }
    return canonical;
}

async function resume(page, port) {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('[data-ui-action="reconnectOnline"]').click();
    await expect(page.locator('#gameScreen')).toBeVisible();
}

async function prepareRoom(browser, pages, port, humanCount, withCpu = false, videoDir = null) {
    const count = humanCount + Number(withCpu);
    for (let seat = 0; seat < humanCount; seat++) {
        const page = await browser.newPage({
            viewport: { width: 390, height: 844 }, serviceWorkers: 'block',
            recordVideo: videoDir ? { dir: videoDir, size: { width: 390, height: 844 } } : undefined,
        });
        pages.push(page);
        await stubAds(page);
        await page.goto(`http://127.0.0.1:${port}/`);
        await page.locator('#tabOnline').click();
        await page.locator('#playerNameInput').fill(`街${seat + 1}`);
    }
    const [host] = pages;
    if (count > 2) {
        await host.locator('#onlineAdvancedSettings > summary').click();
        for (let seat = 2; seat < count; seat++) {
            await host.locator('[data-ui-action="changeOnlineCount"][data-delta="1"]').click();
        }
        if (withCpu) await host.locator('[data-ui-change="onlinePlayerType"][data-player-index="2"]').selectOption('normal');
        await host.locator('#onlineAdvancedSettings > summary').click();
    }
    if (!withCpu) await host.evaluate(() => replaceEnabledLandmarkSelection(['駅']));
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
    return room;
}

for (const count of [2, 4]) {
    test(`オンライン${count}人戦は提案中だけ断れて再提案後の全員同意で再戦する`, { tag: '@pr-browser' }, async ({ browser }, testInfo) => {
        test.setTimeout(120000);
        let server = launchServer();
        const pages = [];
        try {
            const [port] = await once(server, 'message');
            const room = await prepareRoom(browser, pages, port, count, false,
                count === 4 ? testInfo.outputPath('turn-recordings') : null);
            const [host, guest] = pages;
            let active;
            for (const page of pages) {
                await expect(page.locator('#gameScreen')).toBeVisible();
                if (await page.evaluate(() => onlineSessionSnapshot().myPlayerIndex ===
                    GameRuntimeState.runtime.snapshot().game.currentPlayerIndex)) active = page;
            }
            const seats = await Promise.all(pages.map(page => page.evaluate(() => onlineSessionSnapshot().myPlayerIndex)));
            const watching = pages[seats.indexOf(count - 1)];
            expect(watching).not.toBe(active);
            await expect(watching.locator('#cardboardTableViewport')).toHaveAttribute('data-table-scale', /[0-9]/);
            await expect(watching.locator('#cardboardSeats .cardboard-player-self .cardboard-card').first()).toBeInViewport();
            await watching.screenshot({ path: testInfo.outputPath(`watch-${count}.png`), scale: 'css' });
            const cheer = watching.locator('#cardboardCheer');
            await expect(active.locator('#cardboardCheer')).toBeHidden();
            for (const id of ['cardboardExit', 'plazaExit']) {
                await expect(watching.locator('#' + id)).toHaveText('退出');
                await expect(watching.locator('#' + id)).toHaveAttribute('aria-description', /再接続できません/);
            }
            await expect(cheer).toHaveAccessibleName('応援する');
            await expect(cheer).toBeInViewport();
            if (count === 2) {
                for (const viewport of [{ width: 320, height: 844 }, { width: 844, height: 390 }]) {
                    await watching.setViewportSize(viewport);
                    await cheer.click();
                    await watching.screenshot({ path: testInfo.outputPath(`reactions-${viewport.width}.png`), scale: 'css' });
                    for (const kind of ['nice', 'wow', 'cheer']) {
                        const choice = watching.locator(`#tableReactions [data-reaction="${kind}"]`);
                        await expect(choice, `${viewport.width}px ${kind}`).toBeInViewport({ ratio: 0.95 });
                    }
                    await watching.keyboard.press('Escape');
                    await expect(watching.locator('#cardboardMoreMenu > summary')).toBeFocused();
                }
                await watching.setViewportSize({ width: 390, height: 844 });
                await cheer.press('Enter');
                await expect(watching.locator('#tableReactions > summary')).toBeFocused();
            } else {
                await cheer.click();
            }
            await expect(watching.locator('#tableReactions [data-reaction="wow"]')).toBeInViewport();
            await watching.locator('#tableReactions [data-reaction="wow"]').click();
            await expect(active.locator('#reactionNotice')).toContainText(`席${count}・`);
            await expect(active.locator('#reactionNotice')).toContainText('すごい！');
            await expect(watching.locator('#cardboardMoreMenu > summary')).toBeFocused();
            // Hold the first real action upstream while repeated clicks reach the UI.
            await active.evaluate(() => {
                const { socket } = onlineSessionSnapshot();
                const emit = socket.emit;
                const held = [];
                socket.emit = function (event, ...args) {
                    if (event !== 'gameAction') return emit.call(this, event, ...args);
                    held.push(args);
                    return this;
                };
                window.heldRolls = held;
                window.releaseRoll = () => {
                    socket.emit = emit;
                    for (const args of held) emit.call(socket, 'gameAction', ...args);
                    return held.length;
                };
            });
            await active.locator('#btnRoll').click();
            await expect.poll(() => active.evaluate(() => window.heldRolls.length)).toBe(1);
            await active.locator('#btnRoll').evaluate(button => {
                for (let i = 0; i < 5; i++) button.click();
            });
            expect((await compareWithServer(server, room, pages)).seq).toBe(0);
            expect(await active.evaluate(() => window.releaseRoll())).toBe(1);
            for (const page of pages) {
                await expect.poll(() => page.evaluate(() => GameRuntimeState.runtime.snapshot().game.phase)).toBe('build');
            }
            const details = watching.locator('#cardboardEventDetails');
            if (!await details.evaluate(el => el.open)) await details.locator(':scope > summary').click();
            const featured = watching.locator('#cardboardDiceReceipt .plaza-receipt-featured');
            await expect(featured).toContainText('麦畑');
            await watching.screenshot({ path: testInfo.outputPath(`income-${count}.png`), scale: 'css' });
            await expect(featured).toContainText(`席${count}・麦畑 銀行 → 席${count} +1コイン`);
            await expect(featured.locator('.plaza-receipt-transfer')).toHaveCount(Math.min(count, 3));
            const assignedSeats = () => Promise.all(pages.map(page => page.evaluate(() => onlineSessionSnapshot().myPlayerIndex)));
            const originalSeats = await assignedSeats();
            expect(new Set(originalSeats).size).toBe(count);
            const rolled = await compareWithServer(server, room, pages);
            expect(rolled.seq).toBe(1);
            if (count === 2) {
                const stopped = once(server, 'exit');
                server.kill();
                await stopped;
                for (const page of pages) await page.goto('about:blank');
                server = launchServer(port);
                await once(server, 'message');
                for (const page of pages) await resume(page, port);
            } else {
                await host.goto('about:blank');
                const hostCount = async clients => (await Promise.all(clients.map(page =>
                    page.evaluate(() => onlineSessionSnapshot().isRoomHost)))).filter(Boolean).length;
                await expect.poll(() => hostCount(pages.slice(1))).toBe(1);
                await resume(host, port);
                await expect.poll(() => hostCount(pages)).toBe(1);
                expect(await host.evaluate(() => onlineSessionSnapshot().isRoomHost)).toBe(false);
            }
            expect(await compareWithServer(server, room, pages)).toEqual(rolled);
            expect(await assignedSeats()).toEqual(originalSeats);
            const market = active.locator('#cardboardMarketDialog');
            if (!await market.isVisible()) await active.locator('#cardboardPurchaseMarket').click();
            await expect(market).toBeVisible();
            await active.locator('#cardboardMarketLandmarksTab').click();
            await active.locator('#cardboardMarketDialog [data-action="buildLandmark"][data-landmark-name="駅"]').click();
            if (await active.locator('#confirmModal').isVisible()) await active.locator('#confirmOkBtn').click();

            const decline = '#winnerDeclineButton';
            const agree = '#winnerRematchButton';
            const status = '#winnerRematchStatus';
            for (const page of pages) {
                await expect(page.locator(agree)).toBeVisible();
                await expect(page.locator(agree)).toBeInViewport({ ratio: 0.99 });
                await expect(page.locator('.winner-panorama')).toHaveAccessibleName('完成した街。駅');
                await expect(page.locator('.winner-last-build')).toHaveText('駅');
                await expect(page.locator(agree)).toHaveText('再戦を提案する');
                await expect(page.locator(decline)).toBeHidden();
            }
            await pages.find(page => page !== active).screenshot({ path: testInfo.outputPath(`loser-${count}.png`), scale: 'css' });
            await host.screenshot({ path: testInfo.outputPath('result.png') });
            await guest.locator(agree).click();
            await expect(host.locator(status)).toContainText(`1/${count}`);
            await expect(host.locator(agree)).toHaveText('再戦に同意する');
            await expect(guest.locator(agree)).toHaveText('再戦に同意済み');
            await expect(guest.locator(agree)).toBeDisabled();
            await expect(guest.locator(decline)).toBeEnabled();
            await host.screenshot({ path: testInfo.outputPath('proposal.png') });
            if (count === 2) {
                for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
                    for (const [role, client] of [['proposer', guest], ['recipient', host]]) {
                        await client.setViewportSize(viewport);
                        await expect(client.locator(status)).toContainText('1/2');
                        await client.locator(agree).scrollIntoViewIfNeeded();
                        const label = await client.locator(agree).innerText();
                        console.log('vote-stage', viewport.width, role, label);
                        await client.screenshot({ path: testInfo.outputPath(`vote-${role}-${viewport.width}.png`), scale: 'css' });
                    }
                }
            }
            await host.locator(decline).focus();
            await host.keyboard.press('Enter');
            for (const page of pages) {
                await expect(page.locator(status)).toContainText('見送り');
                await expect(page.locator(agree)).toHaveText('再戦を提案する');
                await expect(page.locator(agree)).toBeEnabled();
                await expect(page.locator(decline)).toBeHidden();
            }
            await expect(host.locator(agree)).toBeFocused();
            // Hold one outgoing vote while the other client replaces its proposal.
            await host.locator(agree).click();
            await expect(guest.locator(status)).toContainText(`1/${count}`);
            await guest.evaluate(() => {
                const { socket } = onlineSessionSnapshot();
                const emit = socket.emit;
                socket.emit = function (event, ...args) {
                    if (event !== 'requestOnlineRematch') return emit.call(this, event, ...args);
                    socket.emit = emit;
                    window.deliverOldVote = () => new Promise(resolve => {
                        socket.once('onlineRematchStatus', resolve);
                        socket.once('gameStart', resolve);
                        emit.call(socket, event, ...args);
                        emit.call(socket, event, ...args);
                    });
                    return this;
                };
            });
            await guest.locator(count === 2 ? agree : decline).click();
            await host.locator(decline).click();
            await expect(guest.locator(status)).toContainText('見送り');
            await expect(host.locator(status)).toContainText('見送り');
            await host.locator(agree).click();
            await expect(guest.locator(status)).toContainText(`1/${count}`);
            const reply = await guest.evaluate(() => window.deliverOldVote());
            expect(reply).toMatchObject({ state: 'voting', votes: 1, required: count });
            await expect(guest.locator(decline)).toBeVisible();
            await expect(guest.locator(agree)).toHaveText('再戦に同意する');
            await expect(host.locator(agree)).toBeDisabled();
            expect(await host.evaluate(() => requestOnlineRematch())).toBe(false);
            // Exercise a duplicate on the wire even when the UI blocks the repeat.
            expect(await host.evaluate(() => new Promise(resolve => {
                const { socket } = onlineSessionSnapshot();
                socket.once('onlineRematchStatus', resolve);
                socket.emit('requestOnlineRematch', {
                    approved: true, proposalId: document.getElementById('winnerDeclineButton').dataset.proposalId,
                });
            }))).toMatchObject({ state: 'voting', votes: 1, required: count });
            await expect(host.locator(agree)).toHaveText('再戦に同意済み');
            for (let seat = 1; seat < count; seat++) {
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
            expect((await compareWithServer(server, room, pages)).seq).toBe(0);
        } finally {
            server.kill();
            for (const page of pages) await page.close();
        }
    });
}

test('オンラインの普通CPUから次の人間に手番が戻り正本と一致する', { tag: '@pr-browser' }, async ({ browser }) => {
    const server = launchServer();
    const pages = [];
    try {
        const [port] = await once(server, 'message');
        const room = await prepareRoom(browser, pages, port, 2, true);
        const owners = new Map();
        for (const page of pages) {
            await expect(page.locator('#gameScreen')).toBeVisible();
            owners.set(await page.evaluate(() => onlineSessionSnapshot().myPlayerIndex), page);
        }
        expect(owners.size).toBe(2);
        const cpu = [0, 1, 2].find(index => !owners.has(index));
        for (let seat = 0; seat < cpu; seat++) {
            const actor = owners.get(seat);
            await actor.locator('#btnRoll').click();
            await actor.locator('#cardboardMarketClose').click();
            await actor.locator('#btnSkip').click();
            await actor.locator('#confirmOkBtn').click();
        }
        const next = (cpu + 1) % 3;
        await expect(owners.get(next).locator('#btnRoll')).toBeEnabled({ timeout: 20000 });
        const result = await compareWithServer(server, room, pages);
        expect(result.state.currentPlayerIndex).toBe(next);
        expect(result.state.turnCount).toBe(cpu + 1);
        expect(result.state.players).toHaveLength(3);
    } finally {
        server.kill();
        for (const page of pages) await page.close();
    }
});
