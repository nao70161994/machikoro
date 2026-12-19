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
        try {
            await stubAds(page);
            await page.goto('/');
            await page.evaluate(count => {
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
                Math.random = () => 0.4;
                const random = crypto.getRandomValues.bind(crypto);
                Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value(buffer) {
                    if (!(buffer instanceof Uint8Array) || buffer.length !== 1) return random(buffer);
                    buffer[0] = 0;
                    return buffer;
                } });
                const start = performance.now();
                const events = window.stationSteps = [];
                const sample = () => {
                    const current = GameRuntimeState.runtime.snapshot().game;
                    const stage = current.checkWinner() ? 'winner' : current.phase;
                    if (events.at(-1)?.stage !== stage) {
                        events.push({ stage, ms: Math.round(performance.now() - start),
                            actor: current.currentPlayerIndex, dice: current.lastDiceResult });
                    }
                    if (stage !== 'winner') requestAnimationFrame(sample);
                };
                sample();
                scheduleCPU();
            }, count);
            await expect(page.locator('.winner-decisive-landmark')).toContainText('港', { timeout: 15000 });
            await expect.poll(() => page.evaluate(() => window.stationSteps.at(-1)?.stage)).toBe('winner');
            const steps = await page.evaluate(() => window.stationSteps);
            console.log('station-tempo', count, JSON.stringify(steps));
            expect(steps.map(entry => entry.stage)).toEqual(['roll', 'selectDice', 'build', 'winner']);
            expect(steps.every(entry => entry.actor === 0)).toBe(true);
            expect([1, 2]).toContain(steps[2].dice);
            await page.screenshot({ path: testInfo.outputPath(`station-win-${count}.png`), scale: 'css' });
        } finally {
            await page.close();
        }
    });
}
