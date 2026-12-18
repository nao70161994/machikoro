const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');

const MATCH_SEED = 0x4d414348;
const requestedPlayerCount = Number(process.env.CARDBOARD_MATCH_PLAYER_COUNT);
const MATCH_PLAYER_COUNT = requestedPlayerCount === 4 ? 4 : 2;
const MATCH_DESIGN = process.env.CARDBOARD_MATCH_DESIGN === 'plaza' ? 'plaza' : 'cardboard';
const MATCH_DESIGN_LABEL = MATCH_DESIGN === 'plaza' ? '夕暮れの広場' : 'にぎわい広場';
const MATCH_VIEWPORT = process.env.CARDBOARD_MATCH_VIEWPORT === 'plaza-landscape'
    ? { width: 844, height: 390, name: 'plaza-landscape' }
    : { width: 1440, height: 900, name: 'desktop' };
const MAX_MATCH_MS = MATCH_PLAYER_COUNT === 4 ? 900000 : 600000;

test.afterEach(async ({ page }, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus || page.isClosed()) return;
    try {
        const diagnostics = await page.evaluate(() => {
            const game = typeof GameRuntimeState !== 'undefined'
                ? GameRuntimeState.runtime.snapshot().game : null;
            return {
                seed: window.__matchSeed,
                diceRngSeed: window.__matchDiceRngSeed,
                diceRngSalt: window.__matchDiceRngSalt,
                diceRngCalls: window.__matchDiceRngCalls,
                diceRngState: window.__matchDiceRngState,
                history: window.__browserMatchHistory || [],
                state: game && typeof GameSnapshot !== 'undefined'
                    ? GameSnapshot.serializeUndoState(game, SHOP_STOCK, 100) : null,
                visibleScreen: [...document.querySelectorAll('#titleScreen, #gameScreen, .winner-screen')]
                    .filter(element => element.getBoundingClientRect().width > 0)
                    .map(element => element.id || element.className),
            };
        });
        await testInfo.attach('seeded-match-failure-state.json', {
            body: JSON.stringify(diagnostics, null, 2), contentType: 'application/json',
        });
    } catch (error) {
        await testInfo.attach('seeded-match-diagnostic-error.txt', {
            body: String(error), contentType: 'text/plain',
        });
    }
});

test(`${MATCH_PLAYER_COUNT}人固定seedの${MATCH_DESIGN_LABEL}CPU対局は完成演出を通って勝者まで進む ${MATCH_VIEWPORT.name}`, async ({ page }, testInfo) => {
    test.setTimeout(MAX_MATCH_MS + 30000);
    await page.setViewportSize({ width: MATCH_VIEWPORT.width, height: MATCH_VIEWPORT.height });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.addInitScript(seed => {
        let state = seed >>> 0;
        Math.random = () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state / 0x100000000;
        };
        // The real die prefers a one-byte crypto sample and rejects 252..255.
        // Keep its rejection/mapping intact, with a stream independent of CPU
        // choices and setup shuffling. Every other crypto request stays native.
        const diceSalt = 0x44494345; // ASCII "DICE" distinguishes the die stream.
        let diceState = (seed ^ diceSalt) >>> 0;
        const nativeGetRandomValues = window.crypto.getRandomValues.bind(window.crypto);
        window.__matchDiceRngSeed = diceState;
        window.__matchDiceRngSalt = diceSalt;
        window.__matchDiceRngCalls = 0;
        window.__matchDiceRngState = diceState;
        window.crypto.getRandomValues = array => {
            if (!(array instanceof Uint8Array) || array.length !== 1) return nativeGetRandomValues(array);
            diceState = (Math.imul(diceState, 1664525) + 1013904223) >>> 0;
            array[0] = diceState >>> 24;
            window.__matchDiceRngCalls++;
            window.__matchDiceRngState = diceState;
            return array;
        };
        window.__matchSeed = seed;
        window.__browserMatchHistory = [];
    }, MATCH_SEED);
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
    await page.goto('/');
    await page.evaluate(({ playerCount, designName }) => {
        const design = document.getElementById('designThemeSelect');
        design.value = designName;
        design.dispatchEvent(new Event('change', { bubbles: true }));
        GameSetupState.runtime.setCpuSpeed(100);
        document.getElementById('cpuSpeed').value = '100';
        const players = Array.from({ length: playerCount }, (_, index) => ({
            type: 'cpu', difficulty: 'weak', name: `固定CPU${index + 1}`,
        }));
        startGameNow(playerCount, players);
        window.__matchPresentation = { rolls: 0, activations: 0, transfers: 0, landmarkCelebrations: 0, receipts: 0 };
        if (designName === 'plaza') {
            const receipt = document.getElementById('plazaDiceReceipt');
            new MutationObserver(() => {
                const dice = receipt.querySelector('.plaza-receipt-dice');
                const events = document.getElementById('plazaEvents');
                if (dice && events.getClientRects().length && getComputedStyle(events).display !== 'none') {
                    window.__matchPresentation.receipts++;
                }
            }).observe(receipt, { childList: true, subtree: true });
        }
        if (designName === 'cardboard') {
            const board = document.getElementById('cardboardBoard');
            new MutationObserver(records => {
                for (const record of records) {
                    if (record.type === 'attributes') {
                        const target = record.target;
                        const oldClass = record.oldValue || '';
                        if (target === board && target.classList.contains('cardboard-new-roll') && !oldClass.includes('cardboard-new-roll')) window.__matchPresentation.rolls++;
                        if (target.classList.contains('cardboard-card-activated') && !oldClass.includes('cardboard-card-activated')) window.__matchPresentation.activations++;
                        if (target.classList.contains('cardboard-landmark-newly-built') && !oldClass.includes('cardboard-landmark-newly-built')) window.__matchPresentation.landmarkCelebrations++;
                    }
                    if (record.type === 'childList' && [...record.addedNodes].some(node => node.nodeType === Node.ELEMENT_NODE && node.classList.contains('cardboard-transfers'))) window.__matchPresentation.transfers++;
                    if (record.type === 'childList') {
                        for (const added of record.addedNodes) {
                            if (added.nodeType !== Node.ELEMENT_NODE) continue;
                            const activated = (added.matches('.cardboard-card-activated') ? 1 : 0) + added.querySelectorAll('.cardboard-card-activated').length;
                            window.__matchPresentation.activations += activated;
                        }
                    }
                }
            }).observe(board, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class'] });
            // Automatic routes use a fixed body-level overlay; explicit review
            // remains inside the board. Count real coin elements in that layer,
            // without observing unrelated body attributes or accepting empties.
            new MutationObserver(records => {
                for (const record of records) for (const added of record.addedNodes) {
                    if (added.nodeType !== Node.ELEMENT_NODE || !added.matches('.cardboard-transfers.cardboard-transfers-viewport')) continue;
                    window.__matchPresentation.transfers += added.querySelectorAll('.cardboard-transfer').length;
                }
            }).observe(document.body, { childList: true });
        }
        window.__matchMonitor = setInterval(() => {
            const game = GameRuntimeState.runtime.snapshot().game;
            if (designName === 'plaza') {
                const logs = game.log || [];
                const newLogs = logs.slice(window.__matchLogOffset);
                for (const entry of newLogs) {
                    if (entry.type === LOG_TYPES.DICE && entry.diceResolution) window.__matchPresentation.rolls++;
                    if ([LOG_TYPES.GAIN, LOG_TYPES.LOSE].includes(entry.type)) window.__matchPresentation.activations++;
                    if (entry.coinResolution?.transfers?.length) window.__matchPresentation.transfers++;
                    if (entry.type === LOG_TYPES.BUILD && entry.message.startsWith('🏆')) window.__matchPresentation.landmarkCelebrations++;
                }
                window.__matchLogOffset = logs.length;
            }
            const point = {
                at: Date.now(), turns: game.turnCount, phase: game.phase,
                currentPlayerIndex: game.currentPlayerIndex,
                coins: game.players.map(player => player.coins),
                landmarks: game.players.map(player => Object.values(player.landmarks).filter(Boolean).length),
                logLength: game.log.length,
            };
            const history = window.__browserMatchHistory;
            if (!history.length || JSON.stringify(history[history.length - 1]) !== JSON.stringify(point)) history.push(point);
        }, 1000);
    }, { playerCount: MATCH_PLAYER_COUNT, designName: MATCH_DESIGN });
    await expect(page.locator('#gameScreen')).toBeVisible();
    await expect.poll(() => page.evaluate(() => GameRuntimeState.runtime.snapshot().cpuPlayers.filter(Boolean).length)).toBe(MATCH_PLAYER_COUNT);

    const deadline = Date.now() + MAX_MATCH_MS;
    let previousTurn = await page.evaluate(() => GameRuntimeState.runtime.snapshot().game.turnCount);
    let lastProgressAt = Date.now();
    const capturedStages = new Set();
    while (Date.now() < deadline && !(await page.locator('.winner-screen').isVisible())) {
        await page.waitForTimeout(5000);
        const status = await page.evaluate(() => {
            const game = GameRuntimeState.runtime.snapshot().game;
            const landmarks = [...getEnabledLandmarkSelection()];
            const built = Math.max(...game.players.map(player => landmarks.filter(name => player.landmarks[name]).length));
            return { turnCount: game.turnCount, phase: game.phase, winner: game.checkWinner()?.name || null,
                leaderProgress: landmarks.length ? built / landmarks.length : 0 };
        });
        if (status.turnCount > previousTurn) {
            previousTurn = status.turnCount;
            lastProgressAt = Date.now();
        }
        expect(Date.now() - lastProgressAt, `対局が45秒停止: ${JSON.stringify(status)}`).toBeLessThan(45000);
        expect(pageErrors, 'ブラウザ例外').toEqual([]);
        const stage = status.leaderProgress >= 2 / 3 ? 'late' : status.leaderProgress >= 1 / 3 ? 'mid' : null;
        if (stage && !status.winner && !capturedStages.has(stage)) {
            capturedStages.add(stage);
            const filename = `seeded-match-${MATCH_PLAYER_COUNT}p-${MATCH_DESIGN}-${MATCH_VIEWPORT.name}-${stage}`;
            // Capture rendering evidence alongside real progression; a DOM
            // card count alone cannot show whether its external SVG painted.
            const artEvidence = await page.locator('#cardboardSeats .cardboard-card .cardboard-art svg').evaluateAll(nodes => nodes.map(svg => {
                const bounds = svg.getBoundingClientRect();
                const use = svg.querySelector('use');
                let artwork = { width: 0, height: 0 };
                try { artwork = use.getBBox(); } catch { /* Record unready SVGs. */ }
                return { player: svg.closest('.cardboard-player')?.getAttribute('data-player-index'),
                    name: svg.closest('.cardboard-card')?.getAttribute('data-card-name'),
                    width: bounds.width, height: bounds.height,
                    artWidth: artwork.width, artHeight: artwork.height,
                    display: getComputedStyle(svg).display, href: use?.getAttribute('href') };
            }));
            const capturedStatus = { ...status, artEvidence };
            const screenshot = await page.screenshot({ fullPage: false });
            await testInfo.attach(`${filename}.png`, { body: screenshot, contentType: 'image/png' });
            await testInfo.attach(`${filename}.json`, { body: JSON.stringify(capturedStatus), contentType: 'application/json' });
            if (process.env.CARDBOARD_REVIEW_ARTIFACT_DIR) {
                const artifactDir = path.resolve(process.env.CARDBOARD_REVIEW_ARTIFACT_DIR);
                await fs.mkdir(artifactDir, { recursive: true });
                await fs.writeFile(path.join(artifactDir, `${filename}.png`), screenshot);
                await fs.writeFile(path.join(artifactDir, `${filename}.json`), JSON.stringify(capturedStatus, null, 2));
            }
        }
    }

    await expect(page.locator('.winner-screen')).toBeVisible({ timeout: 1000 });
    const result = await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        return {
            seed: window.__matchSeed,
            diceRngSeed: window.__matchDiceRngSeed,
            diceRngSalt: window.__matchDiceRngSalt,
            diceRngCalls: window.__matchDiceRngCalls,
            diceRngState: window.__matchDiceRngState,
            playerCount: game.players.length,
            design: document.documentElement.dataset.design,
            presentation: window.__matchPresentation,
            winner: game.checkWinner()?.name || null,
            turns: game.turnCount,
            phase: game.phase,
            state: GameSnapshot.serializeUndoState(game, SHOP_STOCK, 100),
            history: window.__browserMatchHistory,
        };
    });
    expect(result.turns).toBeGreaterThan(0);
    expect(result.diceRngSeed).toBe((MATCH_SEED ^ 0x44494345) >>> 0);
    expect(result.diceRngCalls, '実サイコロが専用seedのbyte streamを使う').toBeGreaterThan(0);
    expect(result.design).toBe(MATCH_DESIGN);
    expect(result.playerCount).toBe(MATCH_PLAYER_COUNT);
    expect(result.winner).toBeTruthy();
    expect(result.presentation.rolls).toBeGreaterThan(0);
    expect(result.presentation.activations).toBeGreaterThan(0);
    if (MATCH_DESIGN === 'cardboard') expect(result.presentation.transfers).toBeGreaterThan(0);
    expect(result.presentation.landmarkCelebrations).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
    if (MATCH_DESIGN === 'plaza') expect(result.presentation.receipts).toBeGreaterThan(0);
    await testInfo.attach('seeded-match-result.json', {
        body: JSON.stringify(result, null, 2), contentType: 'application/json',
    });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const winnerScreenshot = await page.screenshot({ animations: 'disabled', fullPage: MATCH_VIEWPORT.height > 500 });
    await testInfo.attach('seeded-match-winner.png', {
        body: winnerScreenshot, contentType: 'image/png',
    });
    if (process.env.CARDBOARD_REVIEW_ARTIFACT_DIR) {
        const artifactDir = path.resolve(process.env.CARDBOARD_REVIEW_ARTIFACT_DIR);
        await fs.mkdir(artifactDir, { recursive: true });
        await fs.writeFile(path.join(artifactDir, `seeded-match-${MATCH_PLAYER_COUNT}p-${MATCH_DESIGN}-${MATCH_VIEWPORT.name}-winner.png`), winnerScreenshot);
        await fs.writeFile(path.join(artifactDir, `seeded-match-${MATCH_PLAYER_COUNT}p-${MATCH_DESIGN}-${MATCH_VIEWPORT.name}-result.json`), JSON.stringify(result, null, 2));
    }
    await page.evaluate(() => clearInterval(window.__matchMonitor));
});

// One Chromium shard only. Keep this controlled probe separate from the timed CPU match.
if (MATCH_PLAYER_COUNT === 4 && MATCH_DESIGN === 'cardboard') {
    test('横画面の席移動と連続再戦の描画・メモリを記録する', async ({ page }, testInfo) => {
        const cdp = await page.context().newCDPSession(page);
        const samples = [];
        await cdp.send('Performance.enable');
        await page.setViewportSize({ width: 844, height: 390 });
        await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
        await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
        await page.goto('/');
        await page.evaluate(() => {
            // Count parser inputs without retaining the HTML or the detached trees.
            const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
            window.templateWork = { parses: 0, characters: 0 };
            window.parsedSeatCards = 0;
            window.countSeatCards = true;
            Object.defineProperty(HTMLTemplateElement.prototype, 'innerHTML', {
                ...descriptor,
                set(html) {
                    window.templateWork.parses++;
                    window.templateWork.characters += html.length;
                    descriptor.set.call(this, html);
                    if (window.countSeatCards) {
                        window.parsedSeatCards += this.content.querySelectorAll('.cardboard-card').length;
                    }
                },
            });
            startGameNow(4, Array.from({ length: 4 }, (_, i) => ({ type: 'human', name: '街' + (i + 1) })));
        });
        const rounds = 24;
        test.setTimeout(rounds * 6000);
        for (let round = 1; round <= rounds; round++) {
            await page.evaluate(() => acceptHotseatHandoff());
            await expect(page.locator('#cardboardSeats > .cardboard-player')).toHaveCount(4);
            if (round === 1) {
                const initial = await page.evaluate(() => {
                    window.countSeatCards = false;
                    return {
                        parsed: window.parsedSeatCards,
                        rendered: document.querySelectorAll('#cardboardSeats .cardboard-card').length,
                    };
                });
                expect(initial.rendered).toBe(8);
                expect(initial.parsed).toBe(initial.rendered);
            }
            for (const stage of ['early', 'late']) {
                await page.evaluate(late => {
                    const game = GameRuntimeState.runtime.snapshot().game;
                    if (late) {
                        const names = [...getEnabledLandmarkSelection()];
                        for (const player of game.players) {
                            player.cards = CARDS.slice(0, 18).flatMap(card => [card, card]);
                            for (const name of names) player.landmarks[name] = name !== names.at(-1);
                        }
                        window.parsedSeatCards = 0;
                        window.countSeatCards = true;
                        render();
                        window.countSeatCards = false;
                        const visibleCards = document.querySelectorAll('#cardboardSeats .cardboard-card').length;
                        if (visibleCards !== game.players.length * 18 || window.parsedSeatCards !== visibleCards) {
                            throw new Error(`Seat cards parsed: ${window.parsedSeatCards}, rendered: ${visibleCards}`);
                        }
                    }
                    window.__frames = [];
                    const frame = time => {
                        window.__frames.push(time);
                        window.__probeFrame = requestAnimationFrame(frame);
                    };
                    window.__probeFrame = requestAnimationFrame(frame);
                }, stage === 'late');
                const responseMs = [];
                for (const seat of [1, 2, 3, 0]) {
                    const button = page.locator('#cardboardRoster [data-cardboard-player-index="' + seat + '"]');
                    await page.evaluate(() => {
                        window.__response = null;
                        document.addEventListener('click', () => {
                            const start = performance.now();
                            window.__response = new Promise(resolve => requestAnimationFrame(() =>
                                requestAnimationFrame(() => resolve(performance.now() - start))));
                        }, { capture: true, once: true });
                    });
                    await button.click();
                    await expect(button).toHaveAttribute('aria-pressed', 'true');
                    await expect(button).toHaveAttribute('tabindex', '0');
                    await expect(page.locator('#cardboardSeats .cardboard-player-selected')).toHaveAttribute('data-player-index', String(seat));
                    const elapsed = await page.evaluate(() => window.__response);
                    expect(elapsed).toBeGreaterThan(0);
                    responseMs.push(elapsed);
                }
                const intervals = await page.evaluate(() => {
                    cancelAnimationFrame(window.__probeFrame);
                    const times = window.__frames;
                    return times.slice(1).map((time, index) => time - times[index]);
                });
                expect(intervals.length).toBeGreaterThan(1);
                await cdp.send('HeapProfiler.collectGarbage');
                const { usedSize } = await cdp.send('Runtime.getHeapUsage');
                const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
                const { metrics } = await cdp.send('Performance.getMetrics');
                const durations = Object.fromEntries(metrics.filter(({ name }) =>
                    ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration'].includes(name))
                    .map(({ name, value }) => [name, value]));
                const templateWork = await page.evaluate(() => window.templateWork);
                samples.push({ round, stage, responseMs, intervals, usedSize, nodes, jsEventListeners, durations, templateWork });
            }
            if (round === rounds) {
                await page.evaluate(() => {
                    const canvas = document.getElementById('confettiCanvas');
                    const ctx = canvas.getContext('2d');
                    const counts = window.canvasCounts = { clears: 0, draws: 0, lastDraw: 0 };
                    const clear = ctx.clearRect.bind(ctx);
                    const fill = ctx.fillRect.bind(ctx);
                    ctx.clearRect = (...args) => { counts.clears++; clear(...args); };
                    ctx.fillRect = (...args) => {
                        counts.draws++;
                        counts.lastDraw = counts.clears;
                        fill(...args);
                    };
                });
            }
            await page.evaluate(() => {
                const game = GameRuntimeState.runtime.snapshot().game;
                for (const name of getEnabledLandmarkSelection()) game.currentPlayer().landmarks[name] = true;
                render();
            });
            await expect(page.locator('.winner-screen')).toBeVisible();
            if (round < rounds) {
                await page.locator('#winnerRematchButton').click();
                await page.locator('#confirmOkBtn').click();
                await expect(page.locator('.winner-screen')).toBeHidden();
            }
        }
        await fs.writeFile(testInfo.outputPath('board-performance.json'), JSON.stringify(samples));
        const canvas = page.locator('#confettiCanvas');
        await expect(canvas).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.canvasCounts.draws)).toBeGreaterThan(0);
        await page.waitForFunction(() => window.canvasCounts.clears >= 24);
        const activePixels = await canvas.evaluate(el => el.width * el.height);
        expect(await canvas.evaluate(el => {
            const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
            for (let i = 3; i < pixels.length; i += 4) {
                if (pixels[i] > 0) return true;
            }
            return false;
        })).toBe(true);
        await page.screenshot({ path: testInfo.outputPath('round-24.png'), scale: 'css' });
        await expect(canvas).toBeHidden();
        const stopped = await canvas.evaluate(el => ({
            ...window.canvasCounts, pixels: el.width * el.height, pieces: confettiPieces.length,
        }));
        await fs.writeFile(testInfo.outputPath('canvas-cost.json'), JSON.stringify({ activePixels, ...stopped }));
        expect(activePixels).toBeGreaterThan(0);
        expect(stopped.pixels).toBe(0);
        expect(stopped.pieces).toBe(0);
        expect(stopped.clears - stopped.lastDraw).toBeLessThanOrEqual(1);
    });
}
