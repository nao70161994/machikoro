const { test, expect } = require('@playwright/test');
const { stubAds } = require('./helpers/title');

for (const [count, viewport] of [
    [2, { width: 390, height: 844 }],
    [4, { width: 844, height: 390 }],
]) {
    test(`駅のあるCPUの出目と終局までのテンポ ${count}人`, { tag: '@pr-browser' }, async ({ browser, baseURL }, testInfo) => {
        const page = await browser.newPage({
            baseURL, viewport, serviceWorkers: 'block',
            recordVideo: { dir: testInfo.outputPath('station-video'), size: viewport },
        });
        const captureTiming = async () => {
            const trace = await page.evaluate(() => window.stationTrace);
            if (!trace) return null;
            console.log('station-tempo', count, JSON.stringify(trace.steps));
            console.log('station-scheduler', count, JSON.stringify(trace.scheduler));
            await testInfo.attach('station-timing-' + count, {
                body: JSON.stringify(trace), contentType: 'application/json',
            });
            return trace;
        };
        let timing;
        try {
            await stubAds(page);
            await page.goto('/');
            await page.evaluate(async count => {
                replaceEnabledLandmarkSelection(['駅', '港']);
                startGameNow(count, Array.from({ length: count }, (_, i) => ({
                    type: 'cpu', difficulty: 'weak', name: '街' + (i + 1),
                })));
                cancelCpuSchedule('station-tempo');
                GameSetupState.runtime.setCpuSpeed(1500);
                const game = GameRuntimeState.runtime.snapshot().game;
                game.currentPlayerIndex = 0;
                game.currentPlayer().landmarks['駅'] = true;
                game.currentPlayer().coins = 5;
                setTutorialEnabled(false);
                render();
                // Do not include the first layout of the whole board in the timed turn.
                await document.fonts.ready;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                Math.random = () => 0.4;
                const random = crypto.getRandomValues.bind(crypto);
                Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value(buffer) {
                    if (!(buffer instanceof Uint8Array) || buffer.length !== 1) return random(buffer);
                    buffer[0] = 0;
                    return buffer;
                } });
                const start = performance.now();
                const read = () => {
                    const current = GameRuntimeState.runtime.snapshot().game;
                    return {
                        stage: current.checkWinner() ? 'winner' : current.phase,
                        ms: Math.round(performance.now() - start),
                        actor: current.currentPlayerIndex, dice: current.lastDiceResult,
                    };
                };
                const trace = window.stationTrace = { steps: [read()], scheduler: [], frames: [] };
                const checkpoint = window.markMainCheckpoint;
                window.markMainCheckpoint = (event, details) => {
                    checkpoint(event, details);
                    if (event !== 'scheduleCPU-step-run' && event !== 'scheduleCPU-step-result') return;
                    // The local engine can replace the entire game during a step.
                    trace.scheduler.push({
                        ...read(), event, step: details.step, rejected: details.stepResult === false,
                        detail: document.querySelector('#turnTimelineList [data-turn-stage="dice"] .turn-timeline-detail')?.textContent,
                        active: document.querySelector('#turnTimelineList [aria-current="step"]')?.dataset.turnStage,
                    });
                };
                const sample = () => {
                    const current = read();
                    trace.frames.push([current.ms, current.stage]);
                    if (trace.steps.at(-1).stage !== current.stage) {
                        const phase = document.querySelector('#status .cardboard-phase-indicator');
                        const box = phase?.getBoundingClientRect();
                        trace.steps.push({
                            ...current, label: phase?.textContent, accessible: phase?.getAttribute('aria-label'),
                            inViewport: !!box && box.width > 0 && box.height > 0 &&
                                box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight &&
                                getComputedStyle(phase).visibility === 'visible',
                        });
                    }
                    if (current.stage !== 'winner') requestAnimationFrame(sample);
                };
                requestAnimationFrame(sample);
                scheduleCPU();
            }, count);
            await expect(page.locator('.winner-decisive-landmark')).toContainText('港', { timeout: 15000 });
            await expect.poll(() => page.evaluate(() => window.stationTrace.steps.at(-1)?.stage)).toBe('winner');
            timing = await captureTiming();
            const { steps, scheduler } = timing;
            const phases = ['roll', 'selectDice', 'build'];
            expect(scheduler.map(entry => entry.step)).toEqual(phases.flatMap(step => [step, step]));
            expect(scheduler.filter(entry => entry.event === 'scheduleCPU-step-run').map(entry => entry.stage)).toEqual(phases);
            const results = scheduler.filter(entry => entry.event === 'scheduleCPU-step-result');
            expect(results.map(entry => entry.stage)).toEqual(['selectDice', 'build', 'winner']);
            expect(results.every(entry => entry.actor === 0 && !entry.rejected)).toBe(true);
            expect(results[0]).toMatchObject({ active: 'dice', detail: '個数を選択', dice: 0 });
            expect(results[1]).toMatchObject({ active: 'build', detail: '出目 ' + results[1].dice });
            expect(steps.map(entry => entry.stage)).toEqual(['roll', 'selectDice', 'build', 'winner']);
            expect(steps[1]).toMatchObject({
                label: '今：サイコロ', accessible: '現在の段階：サイコロ、個数を選択', inViewport: true,
            });
            expect(steps[2]).toMatchObject({ label: '今：建設', inViewport: true });
            expect(steps[2].dice).toBe(results[1].dice);
            expect(steps.every(entry => entry.actor === 0)).toBe(true);
            expect([1, 2]).toContain(steps[2].dice);
            await page.screenshot({ path: testInfo.outputPath(`station-win-${count}.png`), scale: 'css' });
        } finally {
            // Keep incomplete transitions when the winner or final frame never arrives.
            if (!timing && !page.isClosed()) {
                await captureTiming().catch(error => console.warn('station-timing unavailable', error.message));
            }
            await page.close();
        }
    });
}
