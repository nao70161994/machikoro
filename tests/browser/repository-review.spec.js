const { test, expect } = require('@playwright/test');

test.use({ serviceWorkers: 'block', video: 'off' });
const viewports = [
    { width: 320, height: 844 }, { width: 390, height: 844 },
    { width: 844, height: 390 }, { width: 1440, height: 936 },
];

test.beforeEach(async ({ page }) => {
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ body: '' }));
    await page.addInitScript(() => {
        localStorage.setItem('machikoroDesignTheme', 'cardboard');
        localStorage.setItem('machikoroTutorialEnabled', 'false');
    });
});

test('Socket.IOが応答しなくてもローカルゲームを開始できる', async ({ page }) => {
    await page.route('**/socket.io/socket.io.js*', () => {});
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof startGameNow === 'function');
    await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: '街1' }, { type: 'human', name: '街2' }]);
        acceptHotseatHandoff();
    });
    await expect(page.locator('#gameScreen')).toBeVisible();
    await expect(page.locator('#btnRoll')).toBeEnabled();
});

for (const viewport of viewports) {
    test(`市場詳細の閲覧と復帰・夕暮れの手番表示 ${viewport.width}`, async ({ page }, testInfo) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/');
        await page.evaluate(() => {
            startGameNow(4, Array.from({ length: 4 }, (_, i) => ({ type: 'human', name: `街${i + 1}` })));
            cancelCpuSchedule('repository-review');
            GameRuntimeState.runtime.setCpuPlayers([null, null, null, null]);
            setTutorialEnabled(false);
            acceptHotseatHandoff();
            CardBoardField.openMarket();
        });
        const info = page.locator('#cardboardMarketDialog .compact-market-detail').first();
        const name = await info.getAttribute('data-card-name');
        await info.click();
        await expect(page.locator('#cardDetailModal')).toBeVisible();
        await expect(page.locator('#cardDetailTitle')).toContainText(name);
        await page.screenshot({ path: testInfo.outputPath(`market-detail-${viewport.width}.png`) });
        await page.locator('[data-ui-action="closeCardDetail"]').click();
        await expect(page.locator('#cardDetailModal')).toBeHidden();
        await expect(page.locator('#cardboardMarketDialog')).toBeVisible();
        await expect(info).toBeFocused();
        await info.click();
        await expect(page.locator('#cardDetailModal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#cardDetailModal')).toBeHidden();
        await expect(page.locator('#cardboardMarketDialog')).toBeVisible();
        await expect(info).toBeFocused();
        await page.locator('#cardboardMarketClose').click();
        await expect(page.locator('#cardboardMarketDialog')).toBeHidden();
        expect(await page.locator('#gameScreen').evaluate(element => element.inert)).toBe(false);
        await page.evaluate(() => {
            const state = GameRuntimeState.runtime.snapshot();
            state.game.currentPlayerIndex = 3;
            state.game.players[3].name = '現在のプレイヤー四';
            state.game.players[3].coins = 37;
            const select = document.getElementById('gameDesignThemeSelect');
            select.value = 'sunset';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            render();
            acceptHotseatHandoff();
        });
        await expect(page.locator('#status')).toContainText('現在のプレイヤー四のターン');
        await expect(page.locator('#status')).toContainText('37コイン');
        await expect(page.locator('#turnAnnouncer')).toBeHidden();
        await page.screenshot({ path: testInfo.outputPath(`sunset-turn-${viewport.width}.png`) });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width + 1);
    });
}

test('通信復旧後のルーム作成操作がSocket.IOを再取得する', async ({ page }) => {
    let restored = false;
    let requests = 0;
    await page.route('**/socket.io/socket.io.js*', route => {
        requests++;
        return restored ? route.continue() : route.abort();
    });
    await page.goto('/');
    await page.evaluate(() => window.__machikoroCheckOnlineDelivery());
    expect(await page.evaluate(() => typeof io)).toBe('undefined');
    const failedRequests = requests;
    restored = true;
    await page.locator('#tabOnline').click();
    await page.locator('#playerNameInput').fill('再試行');
    await page.locator('#onlineCreateSubmitButton').click();
    await expect(page.locator('#onlineWaitingPanel .room-id-display')).toHaveText(/^[A-Z0-9]{6}$/);
    expect(requests).toBeGreaterThan(failedRequests);
});

test('市場詳細中のDOM更新は同じランドマークへ戻り手番交代を妨げない', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: '街1' }, { type: 'human', name: '街2' }]);
        setTutorialEnabled(false);
        acceptHotseatHandoff();
        CardBoardField.openMarket();
    });
    await page.locator('#cardboardMarketLandmarksTab').click();
    const landmark = page.locator('#cardboardMarketDialog [data-action="showLandmarkDetail"]').nth(1);
    const name = await landmark.getAttribute('data-landmark-name');
    await landmark.click();
    await page.evaluate(() => {
        const market = document.getElementById('cardboardMarket');
        market.innerHTML = market.innerHTML;
    });
    await page.locator('[data-ui-action="closeCardDetail"]').click();
    await expect(page.locator(`#cardboardMarketDialog [data-action="showLandmarkDetail"][data-landmark-name="${name}"]`)).toBeFocused();
    await landmark.click();
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.currentPlayerIndex = 1;
        game.turnCount++;
        render();
    });
    await page.locator('[data-ui-action="closeCardDetail"]').click();
    await expect(page.locator('#cardboardMarketDialog')).toBeHidden();
    await expect(page.locator('#hotseatHandoffOverlay')).toBeVisible();
    await page.locator('[data-ui-action="acceptHotseatHandoff"]').click();
    await expect(page.locator('#hotseatHandoffOverlay')).toBeHidden();
    await expect(page.locator('#btnRoll')).toBeEnabled();
});

test('中断は保存して再開でき、キャンセル後も同じ対局を保つ', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: 'こむぎ' }, { type: 'human', name: 'まめ' }]);
        acceptHotseatHandoff();
    });
    const openExit = async () => {
        await page.locator('#cardboardMoreMenu > summary').click();
        await page.locator('#cardboardExit').click();
        await expect(page.locator('#confirmCancelBtn')).toBeFocused();
        await expect(page.locator('#confirmOkBtn')).toHaveText('保存と履歴を削除');
    };
    const resumeFacts = () => page.evaluate(() => {
        const { game } = GameRuntimeState.runtime.snapshot();
        return [game.currentPlayer().name, game.currentPlayer().coins, game.turnCount, game.phase];
    });
    const initial = await resumeFacts();
    await openExit();
    await page.screenshot({ path: testInfo.outputPath('suspend-choice.png'), scale: 'css' });
    await page.keyboard.press('Escape');
    await expect(page.locator('#confirmModal')).toBeHidden();
    expect(await resumeFacts()).toEqual(initial);
    await openExit();
    await page.locator('#confirmSuspendBtn').click();
    await expect(page.locator('#titleScreen')).toBeVisible();
    await expect(page.locator('#titleScreen')).toHaveAttribute('data-layout-display', 'block');
    await expect(page.locator('#gameScreen')).toHaveAttribute('data-layout-display', 'none');
    await expect(page.locator('#resumeSection')).toHaveAttribute('data-layout-display', 'flex');
    await page.locator('#btnResume').click();
    await expect(page.locator('#gameScreen')).toBeVisible();
    await expect(page.locator('#titleScreen')).toHaveAttribute('data-layout-display', 'none');
    await expect(page.locator('#gameScreen')).toHaveAttribute('data-layout-display', 'block');
    expect(await resumeFacts()).toEqual(initial);
});

test('縦の自席で建設後に考えても停止扱いせず、盤面で取り消しと終了を選べる', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: '麦' }, { type: 'human', name: '花' }]);
        acceptHotseatHandoff();
    });
    await page.locator('#btnRoll').click();
    const market = page.locator('#cardboardMarketDialog');
    await expect(market).toBeVisible();
    const before = await page.evaluate(() => GameRuntimeState.runtime.snapshot().game.currentPlayer().coins);
    await market.locator('[data-action="buildCard"][data-card-name="麦畑"]').click();
    await expect(market).toBeHidden();
    await expect(page.locator('#cardboardTableViewport')).toHaveAttribute('data-table-own-view', 'true');
    await expect(page.locator('#cardboardMarket')).toBeHidden();
    const undo = page.locator('#btnUndoShortcut');
    const end = page.locator('#btnSkip');
    await expect(undo).toBeInViewport();
    await expect(end).toBeInViewport();
    expect(await page.evaluate(() => {
        const skip = document.getElementById('btnSkip');
        const cancel = document.getElementById('btnUndoShortcut');
        const classify = () => classifyLikelyFreeze(collectUiLockSnapshot());
        const healthy = classify();
        skip.disabled = cancel.disabled = true;
        const blocked = classify();
        skip.disabled = cancel.disabled = false;
        return [healthy, blocked];
    })).toEqual(['', 'post-build-ui-blocked']);
    // Exercise real idle time beyond the watchdog threshold before making a choice.
    await page.waitForTimeout(15000);
    expect(await page.evaluate(() => localStorage.getItem('machikoroFreezeSnapshot'))).toBeNull();
    await expect(page.locator('#gameActivityStatus')).not.toContainText('自動復旧できませんでした');
    await page.screenshot({ path: testInfo.outputPath('post-build-actions.png'), scale: 'css' });
    await undo.click();
    await page.locator('#confirmOkBtn').click();
    await expect(undo).toBeHidden();
    expect(await page.evaluate(() => GameRuntimeState.runtime.snapshot().game.currentPlayer().coins)).toBe(before);
    if (await market.isVisible()) await page.locator('#cardboardMarketClose').click();
    await end.click();
    if (await page.locator('#confirmModal').isVisible()) await page.locator('#confirmOkBtn').click();
    await expect(page.locator('#hotseatHandoffOverlay')).toBeVisible();
});

test('混成対戦で2人目の人間へ渡した後は自席、見積り、手番とカメラが一致する', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const actor = await page.evaluate(() => {
        startGameNow(3, [{ type: 'human', name: 'まめ' }, { type: 'human', name: 'こむぎ' },
            { type: 'cpu', name: 'CPU', difficulty: 'normal' }]);
        cancelCpuSchedule('handoff-seat-test');
        acceptHotseatHandoff();
        const { game, cpuPlayers } = GameRuntimeState.runtime.snapshot();
        const humans = game.players.flatMap((_, index) => cpuPlayers[index] ? [] : [index]);
        game.currentPlayerIndex = humans[0];
        game.turnCount++;
        render();
        acceptHotseatHandoff();
        return { index: humans[1], name: game.players[humans[1]].name };
    });
    const camera = page.locator('#cardboardTableViewport');
    await expect(camera).toHaveAttribute('data-table-own-view', 'true');
    await page.locator('[data-cardboard-camera="overview"]').click();
    await page.evaluate(index => {
        const { game } = GameRuntimeState.runtime.snapshot();
        game.currentPlayerIndex = index;
        game.turnCount++;
        render();
    }, actor.index);
    await expect(page.locator('#hotseatHandoffName')).toHaveText(actor.name);
    await page.locator('#hotseatHandoffButton').click();
    await expect(camera).toHaveAttribute('data-table-focus-player', String(actor.index));
    await page.locator('[data-cardboard-camera="self"]').click();
    await expect(camera).toHaveAttribute('data-table-own-view', 'true');
    await expect(page.locator('#cardboardSeats .cardboard-player-self')).toHaveAttribute('data-player-index', String(actor.index));
    await page.screenshot({ path: testInfo.outputPath('mixed-own-seat.png'), scale: 'css' });
    await page.locator('#btnRoll').click();
    const market = page.locator('#cardboardMarketDialog');
    await expect(market).toBeVisible();
    await market.locator('.compact-market-detail[data-card-name="麦畑"]').click();
    await expect(page.locator('#cardDetailBody')).toContainText(actor.name + 'の建設後');
});

test('CPU手番中に開いた市場より次の人間の引渡し画面を優先する', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/');
    const nextHumanName = await page.evaluate(() => {
        startGameNow(3, [
            { type: 'human', name: '街1' },
            { type: 'cpu', difficulty: 'normal', name: 'CPU' },
            { type: 'human', name: '街3' },
        ]);
        cancelCpuSchedule('market-handoff-fixture');
        setTutorialEnabled(false);
        acceptHotseatHandoff();
        const state = GameRuntimeState.runtime.snapshot();
        const game = state.game;
        const cpuIndex = state.cpuPlayers.findIndex(player => player !== null);
        if (cpuIndex < 0) throw new Error('CPU seat missing');
        // Local matches shuffle seats; use the actual runtime mapping.
        game.currentPlayerIndex = cpuIndex;
        game.turnCount++;
        GameSetupState.runtime.setCpuSpeed(200);
        render();
        CardBoardField.openMarket();
        scheduleCpuTurn('market-handoff-regression');
        return game.players[(cpuIndex + 1) % game.players.length].name;
    });
    await expect(page.locator('#hotseatHandoffOverlay')).toBeVisible();
    await expect(page.locator('#cardboardMarketDialog')).toBeHidden();
    await expect(page.locator('#hotseatHandoffName')).toHaveText(nextHumanName);
    await page.screenshot({ path: testInfo.outputPath('market-cpu-human-handoff.png') });
    await page.locator('[data-ui-action="acceptHotseatHandoff"]').click();
    await expect(page.locator('#hotseatHandoffOverlay')).toBeHidden();
    await expect(page.locator('#btnRoll')).toBeEnabled();
    expect(await page.locator('#gameScreen').evaluate(element => element.inert)).toBe(false);
});

for (const order of ['reconnect-create', 'create-reconnect', 'reconnect-join', 'join-reconnect']) {
    test(`Socket.IO待機中の最後のオンライン操作だけ送信する ${order}`, async ({ page }) => {
        const held = [];
        await page.route('**/socket.io/socket.io.js*', route => held.push(route));
        await page.addInitScript(() => {
            // A validated stored-session shape; the old room need not exist to
            // verify which mutually exclusive request reaches the transport.
            localStorage.setItem('onlineSession', JSON.stringify({
                roomId: 'ABCDEF', playerIndex: 0, originalPlayerIndex: 0,
                playerName: '再接続', reconnectToken: 'review-token', isRoomHost: true,
            }));
            window.__entryEmits = [];
            let transport;
            Object.defineProperty(window, 'io', {
                configurable: true,
                get: () => transport,
                set(factory) {
                    transport = (...args) => {
                        const socket = factory(...args);
                        const emit = socket.emit.bind(socket);
                        socket.emit = (...message) => {
                            window.__entryEmits.push(message[0]);
                            return emit(...message);
                        };
                        return socket;
                    };
                },
            });
        });
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        const choose = async action => {
            if (action === 'reconnect') {
                await page.locator('[data-ui-action="reconnectOnline"]').click();
            } else {
                await page.locator('#tabOnline').click();
                await page.locator('#playerNameInput').fill('新規');
                if (action === 'join') {
                    await page.locator('#onlineTabJoin').click();
                    await page.locator('#roomIdInput').fill('UVWXYZ');
                    await page.locator('#onlineJoinSubmitButton').click();
                } else await page.locator('#onlineCreateSubmitButton').click();
            }
        };
        for (const action of order.split('-')) await choose(action);
        await page.unroute('**/socket.io/socket.io.js*');
        await Promise.all(held.map(route => route.continue().catch(() => {})));
        const expected = order.endsWith('reconnect') ? 'rejoinRoom' : order.endsWith('join') ? 'joinRoom' : 'createRoom';
        await expect.poll(() => page.evaluate(() => window.__entryEmits.filter(name =>
            ['createRoom', 'joinRoom', 'rejoinRoom'].includes(name)))).toEqual([expected]);
        // Drain shared-loader callbacks before checking for a second request.
        await page.evaluate(async () => {
            await SocketIoDelivery.load({ document, getIo: () => typeof io === 'function' ? io : undefined });
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        expect(await page.evaluate(() => window.__entryEmits.filter(name =>
            ['createRoom', 'joinRoom', 'rejoinRoom'].includes(name)))).toEqual([expected]);
    });
}

test('招待リンクから自室を作成しても他室へ誤送信せず、元の部屋の枠変更と開始ができる', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.addInitScript(() => {
        localStorage.setItem('machikoroDesignTheme', 'classic');
        localStorage.setItem('machikoroTutorialEnabled', 'false');
    });
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
    await page.goto('/?room=ROOM02');
    await expect(page.locator('#roomIdInput')).toHaveValue('ROOM02');
    await page.locator('#playerNameInput').fill('ホスト');
    await page.locator('#onlineTabCreate').click();
    await page.locator('#onlineCreateSubmitButton').click();
    const panel = page.locator('#onlineWaitingPanel');
    const id = panel.locator('.room-id-display');
    const fill = panel.locator('.room-host-start-btn');
    await expect(fill).toBeVisible();
    await expect(fill).toBeDisabled();
    await expect(fill).toHaveAccessibleDescription(/準備完了/);
    await fill.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('lobby-before-ready.png'), scale: 'css' });
    expect(await page.evaluate(() => startOnlineLobbyNow())).toBe(false);
    await expect(page.locator('#confirmModal')).toBeHidden();
    const originalRoom = await id.innerText();
    for (const theme of ['classic', 'sunset', 'plaza', 'cardboard', 'classic']) {
        await page.evaluate(value => { document.documentElement.dataset.design = value; }, theme);
        await expect(page.locator('#onlineTabJoin')).toBeHidden();
        await expect(page.locator('#onlineCreateSubmitButton')).toBeHidden();
        await expect(page.locator('#onlineJoinSubmitButton')).toBeHidden();
        await expect(panel.locator('.room-leave-btn')).toBeVisible();
    }
    await page.screenshot({ path: testInfo.outputPath('classic-host-lobby.png'), scale: 'css' });
    expect(await page.evaluate(() => {
        const saved = localStorage.getItem('onlineSession');
        const prefilled = applyRoomJoinLinkFromLocation();
        joinRoom();
        showCreateRoom();
        return !prefilled && saved !== null && saved === localStorage.getItem('onlineSession');
    })).toBe(true);
    const slots = panel.locator('.room-slot-controls');
    await slots.getByRole('button', { name: '参加枠を1つ増やす' }).click();
    await expect(slots).toContainText('参加枠 3');
    await slots.getByRole('button', { name: '参加枠を1つ減らす' }).click();
    await expect(slots).toContainText('参加枠 2');
    await expect(id).toHaveText(originalRoom);
    await panel.locator('.room-ready-btn').click();
    await expect(panel.locator('.room-ready-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(fill).toBeEnabled();
    await fill.click();
    await page.locator('#confirmOkBtn').click();
    await expect(page.locator('#gameScreen')).toBeVisible();
    expect(await page.evaluate(() => OnlineRuntimeState.runtime.snapshot().myRoomId)).toBe(originalRoom);
});

test('市場で比較しても購入せず、見送りは確認後だけ手番が進む', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: '麦' }, { type: 'human', name: '花' }]);
        acceptHotseatHandoff();
        CardBoardField.openMarket();
    });
    const pass = page.locator('#marketPass');
    const market = page.locator('#cardboardMarketDialog');
    await expect(market).toBeVisible();
    await expect(pass).toBeHidden();
    await expect(page.locator('#marketMode')).toHaveText('市場を閲覧中');
    await page.locator('#cardboardMarketClose').click();
    await page.locator('#btnRoll').click();
    await expect(market).toBeVisible();
    await expect(page.locator('#marketMode')).toHaveText('市場で建設');
    const facts = () => page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        const player = game.currentPlayer();
        return { seat: game.currentPlayerIndex, coins: player.coins, count: player.cards.length, built: game.builtThisTurn };
    });
    const before = await facts();
    await expect(page.locator('#marketRolled')).toHaveText(/^出目 [1-6]$/);
    await expect(page.locator('#marketIncome')).toHaveText(before.coins === 3 ? '収支 0' : '収支 +1');
    await expect(page.locator('#marketWallet')).toHaveText('所持 ' + before.coins + 'コイン');
    await expect(page.locator('#marketGoal')).toHaveText('目標 0/6');
    await page.screenshot({ path: testInfo.outputPath('market-comparison.png'), scale: 'css' });
    const detail = market.locator('.compact-market-detail[data-card-name="麦畑"]');
    await detail.locator('.compact-market-art').click();
    await expect(page.locator('#cardDetailTitle')).toContainText('麦畑');
    await page.keyboard.press('Escape');
    await expect(detail).toBeFocused();
    expect(await facts()).toEqual(before);
    await pass.click();
    await expect(page.locator('#confirmMessage')).toContainText('建設せずにターン終了');
    await page.locator('#confirmCancelBtn').click();
    expect(await facts()).toEqual(before);
    if (!await market.isVisible()) await page.locator('#cardboardPurchaseMarket').click();
    await pass.click();
    await page.locator('#confirmOkBtn').click();
    await expect(page.locator('#hotseatHandoffOverlay')).toBeVisible();
    expect((await facts()).seat).not.toBe(before.seat);
});

test('相手手番の市場は手元の残金とランドマークを表示し建設を受け付けない', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: '麦' }, { type: 'cpu', name: '花', difficulty: 'normal' }]);
        cancelCpuSchedule('market-viewer');
        const { game, cpuPlayers } = GameRuntimeState.runtime.snapshot();
        game.currentPlayerIndex = cpuPlayers.findIndex(Boolean);
        game.currentPlayer().landmarks[LANDMARK_NAMES.STATION] = true;
        game.players[1 - game.currentPlayerIndex].coins = 7;
        render();
        CardBoardField.openMarket();
    });
    const market = page.locator('#cardboardMarketDialog');
    await expect(market).toBeVisible();
    await expect(market.locator('#marketGoal')).toHaveText('目標 0/6');
    await expect(market.locator('#marketWallet')).toHaveText('所持 7コイン');
    await expect(market.locator('#marketPass')).toBeHidden();
    await market.locator('#cardboardMarketLandmarksTab').click();
    const station = market.locator('.compact-market-buy[data-landmark-name="駅"]');
    await expect(station).toBeDisabled();
    await expect(station).toHaveText('建設4コイン');
    await expect(market.locator('.compact-market-buy:enabled')).toHaveCount(0);
});

test('建てたランドマークが手元の街に残り、取り消しと中断・再開に追従する', { tag: '@pr-browser' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: 'みなと' }, { type: 'human', name: 'ひかり' }]);
        acceptHotseatHandoff();
    });
    const home = page.locator('#cardboardHomeTown');
    const market = page.locator('#cardboardMarketDialog');
    await expect(home).toBeHidden();
    await page.locator('#btnRoll').click();
    const buildHarbor = async () => {
        await expect(market).toBeVisible();
        await page.locator('#cardboardMarketLandmarksTab').click();
        await market.locator('[data-action="buildLandmark"][data-landmark-name="港"]').click();
        await expect(market).toBeHidden();
        await expect(home).toBeInViewport({ ratio: 1 });
        await expect(home.locator('[data-building="港"] svg')).toBeVisible();
        await expect(home.locator('[data-building]')).toHaveCount(1);
        await expect(home).toHaveAccessibleName(/の街を見る。完成したランドマークは港$/);
        await expect(page.locator('#btnSkip')).toBeEnabled();
    };
    await buildHarbor();
    await home.click();
    await expect(page.locator('#cardboardTownDescription')).toContainText('完成ランドマーク：港');
    await page.locator('#cardboardTownClose').click();
    await expect(home).toBeFocused();
    await page.locator('#btnUndoShortcut').click();
    await page.locator('#confirmOkBtn').click();
    await expect(home).toBeHidden();
    if (!await market.isVisible()) await page.locator('#cardboardPurchaseMarket').click();
    await buildHarbor();
    await page.locator('#cardboardMoreMenu > summary').click();
    await page.locator('#cardboardExit').click();
    await page.locator('#confirmSuspendBtn').click();
    await page.locator('#btnResume').click();
    await expect(page.locator('#gameScreen')).toBeVisible();
    await page.evaluate(() => acceptHotseatHandoff());
    for (const size of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(size);
        await expect(home.locator('[data-building="港"] svg')).toBeVisible();
        await expect(home).toBeInViewport({ ratio: 1 });
        await expect(page.locator('#btnSkip')).toBeInViewport({ ratio: 1 });
        expect(await home.evaluate(element => {
            const town = element.getBoundingClientRect();
            const end = document.getElementById('btnSkip').getBoundingClientRect();
            return town.height >= 44 && (town.bottom <= end.top || town.right <= end.left);
        })).toBe(true);
        await page.screenshot({ path: testInfo.outputPath('town-resumed-' + size.width + '.png'), scale: 'css' });
    }
});
