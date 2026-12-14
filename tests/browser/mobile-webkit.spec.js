const { test, expect } = require('@playwright/test');
const { spawn } = require('child_process');
const path = require('path');
const twa = require('../../scripts/twa-emulator-smoke');

const MOBILE_CONTEXT = Object.freeze({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
});
function collectRuntimeErrors(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => {
        if (!request.url().includes('pagead2.googlesyndication.com')) {
            errors.push(`request failed: ${request.url()} (${request.failure()?.errorText || 'unknown'})`);
        }
    });
    page.on('console', message => {
        const text = message.text();
        const isReportOnlyDiagnostic = text.startsWith('[Report Only]') ||
            text.includes("is ignored when delivered in a report-only policy");
        if (message.type() === 'error' && !text.includes('pagead2.googlesyndication.com') &&
            !isReportOnlyDiagnostic) {
            errors.push(message.text());
        }
    });
    return errors;
}

async function stubAds(page) {
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: '',
    }));
}

async function prepare(page) {
    await stubAds(page);
    await page.goto('/');
}

async function selectDesignTheme(page, design) {
    const switcher = page.locator('#designSwitcher');
    const activeTab = await page.locator('.tab-btn[aria-selected="true"]').getAttribute('data-tab');
    const wasVisible = await switcher.isVisible();
    if (!wasVisible) await page.locator('#tabTournament').click();
    if (!await switcher.evaluate(element => element.open)) {
        await switcher.locator('summary').click();
    }
    await page.locator('#designThemeSelect').selectOption(design);
    await switcher.locator('summary').click();
    if (!wasVisible && activeTab && activeTab !== 'tournament') {
        await page.locator(`#tab${activeTab.charAt(0).toUpperCase()}${activeTab.slice(1)}`).click();
    }
}

async function startLocalGame(page) {
    const customSetup = page.locator('#customGameSetup');
    if (!await customSetup.evaluate(element => element.open)) {
        await page.locator('#customGameSetup > summary').click();
    }
    await page.locator('#btnStart').click();
    await expect(page.locator('#confirmModal')).toBeVisible();
    await page.locator('#confirmOkBtn').click();
}

async function startGenerationServer(port, buildHash) {
    const repoRoot = path.join(__dirname, '..', '..');
    const startedAt = Date.now();
    const elapsed = () => Date.now() - startedAt;
    const diagnostics = { port, buildHash, pid: null, lifecycle: [], polls: [], stdoutBytes: 0, stderrBytes: 0 };
    const errorCodes = error => ({
        name: typeof error?.name === 'string' ? error.name.slice(0, 80) : null,
        code: typeof error?.code === 'string' ? error.code.slice(0, 80) : null,
        causeCode: typeof error?.cause?.code === 'string' ? error.cause.code.slice(0, 80) : null,
    });
    const child = spawn(process.execPath, ['server.js'], {
        cwd: repoRoot,
        env: {
            ...process.env,
            PORT: String(port),
            BUILD_HASH: buildHash,
            NODE_ENV: 'test',
            NTFY_TOPIC: '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    diagnostics.pid = child.pid ?? null;
    child.on('spawn', () => diagnostics.lifecycle.push({ event: 'spawn', elapsedMs: elapsed() }));
    child.on('error', error => diagnostics.lifecycle.push({ event: 'error', elapsedMs: elapsed(), ...errorCodes(error) }));
    child.on('exit', (code, signal) => diagnostics.lifecycle.push({ event: 'exit', elapsedMs: elapsed(), code, signal }));
    child.on('close', (code, signal) => diagnostics.lifecycle.push({ event: 'close', elapsedMs: elapsed(), code, signal }));
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; diagnostics.stdoutBytes += chunk.length; });
    child.stderr.on('data', chunk => { output += chunk; diagnostics.stderrBytes += chunk.length; });
    const attachDiagnostics = async outcome => {
        const safeHash = String(buildHash).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
        const name = `generation-server-${safeHash}-${port}-${outcome}`;
        const file = test.info().outputPath(`${name}.json`);
        await require('node:fs/promises').writeFile(file, JSON.stringify({ ...diagnostics, outcome, elapsedMs: elapsed(),
            exitCode: child.exitCode, signalCode: child.signalCode }, null, 2));
        await test.info().attach(name, { path: file, contentType: 'application/json' });
    };
    try {
        for (let attempt = 0; attempt < 80; attempt++) {
            if (child.exitCode !== null) throw new Error(`generation server exited: ${output}`);
            const poll = { attempt, startedMs: elapsed(), elapsedMs: 0, status: null, hash: null,
                stdoutBytes: diagnostics.stdoutBytes, stderrBytes: diagnostics.stderrBytes };
            let ready = false;
            try {
                const response = await fetch(`http://127.0.0.1:${port}/api/version`, { cache: 'no-store' });
                poll.status = response.status;
                const payload = response.ok ? await response.json() : null;
                poll.hash = typeof payload?.hash === 'string' ? payload.hash.slice(0, 160) : null;
                ready = !!payload && payload.hash === buildHash;
            } catch (error) {
                poll.error = errorCodes(error);
            }
            poll.elapsedMs = elapsed() - poll.startedMs;
            poll.stdoutBytes = diagnostics.stdoutBytes;
            poll.stderrBytes = diagnostics.stderrBytes;
            diagnostics.polls.push(poll);
            if (ready) {
                await attachDiagnostics('ready');
                return child;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        await stopGenerationServer(child);
        throw new Error(`generation server did not start: ${output}`);
    } catch (error) {
        // A failed attachment must not strand a live child before it can be
        // returned to the caller, or replace the original startup failure.
        await stopGenerationServer(child);
        await attachDiagnostics('failed').catch(() => {});
        throw error;
    }
}

async function stopGenerationServer(child) {
    if (!child || child.exitCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM');
    const stopped = await Promise.race([
        exited.then(() => true),
        new Promise(resolve => setTimeout(resolve, 3000)),
    ]);
    if (stopped === true || child.exitCode !== null) return;
    child.kill('SIGKILL');
    await exited;
}

async function expectPlayerSelectTapTargets(page, containerSelector, expectedCount) {
    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const heights = await page.locator(`${containerSelector} .player-setting-select`)
            .evaluateAll(selects => selects.map(select => select.getBoundingClientRect().height));
        expect(heights).toHaveLength(expectedCount);
        expect(heights.every(height => height >= 44)).toBe(true);
    }
}

async function expectPlayerSelectContained(page, containerSelector, expectedCount, options = {}) {
    const rowSelector = options.rowSelector || '.player-setting-row';
    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const layouts = await page.locator(`${containerSelector} ${rowSelector}`)
            .evaluateAll(rows => rows.map(row => {
                const select = row.querySelector('.player-setting-select');
                const rowBounds = row.getBoundingClientRect();
                const selectBounds = select.getBoundingClientRect();
                return {
                    flexDirection: getComputedStyle(row).flexDirection,
                    contained: selectBounds.left >= rowBounds.left && selectBounds.right <= rowBounds.right,
                    withinViewport: selectBounds.left >= 0 && selectBounds.right <= document.documentElement.clientWidth,
                };
            }));
        expect(layouts).toHaveLength(expectedCount);
        expect(layouts.every(layout => layout.contained && layout.withinViewport)).toBe(true);
        const expectedDirection = (options.alwaysColumn || width <= 420) ? 'column' : 'row';
        expect(layouts.every(layout => layout.flexDirection === expectedDirection)).toBe(true);
    }
}

test('iPhone WebKitはsafe-area envを評価し画面幅を越えない', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await prepare(page);
    const layout = await page.evaluate(() => {
        const viewportMeta = document.querySelector('meta[name="viewport"]')?.content || '';
        const probe = document.createElement('div');
        probe.style.cssText = [
            'position:fixed',
            'inset:0',
            'padding-top:max(16px, env(safe-area-inset-top, 0px))',
            'padding-right:max(16px, env(safe-area-inset-right, 0px))',
            'padding-bottom:max(16px, env(safe-area-inset-bottom, 0px))',
            'padding-left:max(16px, env(safe-area-inset-left, 0px))',
        ].join(';');
        document.body.append(probe);
        const style = getComputedStyle(probe);
        const safeAreaPadding = [
            style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft,
        ].map(value => Number.parseFloat(value));
        probe.remove();
        return {
            viewportMeta,
            supportsSafeArea: CSS.supports('padding-top: max(16px, env(safe-area-inset-top, 0px))'),
            safeAreaPadding,
            viewportWidth: window.innerWidth,
            documentWidth: document.documentElement.scrollWidth,
        };
    });

    expect(layout.viewportMeta).toContain('viewport-fit=cover');
    expect(layout.supportsSafeArea).toBe(true);
    expect(layout.safeAreaPadding).toHaveLength(4);
    expect(layout.safeAreaPadding.every(value => Number.isFinite(value) && value >= 16)).toBe(true);
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
});

test('sunset対局の視覚順とキーボードフォーカス順をスマホ・PCで揃える', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await prepare(page);
    await selectDesignTheme(page, 'sunset');
    await startLocalGame(page);
    await expect(page.locator('#gameScreen')).toBeVisible();

    const structuralOrder = await page.evaluate(() => {
        const ids = ['status', 'players', 'game-action-panel', 'buildMenu', 'turnTimeline', 'gameConnectivityPanel', 'tutorialBox', 'gameLogContainer'];
        const elements = ids.map(id => document.getElementById(id) || document.querySelector(`.${id}`));
        return {
            names: elements.map(element => element?.id || element?.className || 'missing'),
            follows: elements.slice(1).map((element, index) => !!(elements[index]?.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)),
        };
    });
    expect(structuralOrder.names).toEqual([
        'status', 'players', 'game-action-panel', 'buildMenu', 'turnTimeline',
        'gameConnectivityPanel', 'tutorialBox', 'gameLogContainer',
    ]);
    expect(structuralOrder.follows.every(Boolean)).toBe(true);

    const expectBoardTabOrder = async () => {
        const firstPlayerControl = page.locator('.player-area button:visible').first();
        await firstPlayerControl.focus();
        const visited = ['players'];
        for (let index = 0; index < 40 && visited.at(-1) !== 'build'; index++) {
            await page.keyboard.press('Tab');
            const owner = await page.evaluate(() => {
                const active = document.activeElement;
                if (active?.closest('.player-area')) return 'players';
                if (active?.closest('.game-action-panel')) return 'actions';
                if (active?.closest('#buildMenu')) return 'build';
                return 'outside';
            });
            expect(owner).not.toBe('outside');
            if (visited.at(-1) !== owner) visited.push(owner);
        }
        expect(visited).toEqual(['players', 'actions', 'build']);
    };

    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Tab');
    await expect.poll(() => page.evaluate(() =>
        !!document.activeElement?.closest('.player-area')
    )).toBe(true);

    const phoneLayout = await page.evaluate(() => {
        const rect = selector => {
            const element = document.querySelector(selector);
            const bounds = element.getBoundingClientRect();
            return { top: bounds.top, bottom: bounds.bottom, left: bounds.left };
        };
        return {
            players: rect('.player-area'),
            actions: rect('.game-action-panel'),
            build: rect('#buildMenu'),
        };
    });
    expect(phoneLayout.players.bottom).toBeLessThanOrEqual(phoneLayout.actions.top + 1);
    expect(phoneLayout.actions.bottom).toBeLessThanOrEqual(phoneLayout.build.top + 1);
    await expectBoardTabOrder();

    await page.setViewportSize({ width: 1440, height: 900 });
    const desktopLayout = await page.evaluate(() => {
        const rect = selector => {
            const bounds = document.querySelector(selector).getBoundingClientRect();
            return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom };
        };
        return {
            players: rect('.player-area'),
            actions: rect('.game-action-panel'),
            build: rect('#buildMenu'),
        };
    });
    expect(desktopLayout.players.right).toBeLessThanOrEqual(desktopLayout.actions.left + 1);
    expect(Math.abs(desktopLayout.actions.left - desktopLayout.build.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(desktopLayout.actions.right - desktopLayout.build.right)).toBeLessThanOrEqual(1);
    expect(desktopLayout.actions.bottom).toBeLessThanOrEqual(desktopLayout.build.top + 1);
    await expectBoardTabOrder();
});

test('mobile WebKitでapp shellとService Workerが実動作する', async ({ browser }) => {
    const port = 3322;
    const origin = `http://127.0.0.1:${port}`;
    let server = null;
    let context = null;
    try {
        server = await startGenerationServer(port, 'webkit-offline-v1');
        context = await browser.newContext({
            ...MOBILE_CONTEXT,
            baseURL: origin,
            serviceWorkers: 'allow',
        });
        const page = await context.newPage();
        const errors = collectRuntimeErrors(page);
        await stubAds(page);
        await page.goto(origin + '/');
        await expect(page.locator('#titleScreen')).toBeVisible();
        await page.locator('#tabOnline').click();
        await expect(page.locator('#tabContentOnline')).toBeVisible();
        await expect.poll(() => page.evaluate(async () => {
            const registration = await navigator.serviceWorker.getRegistration();
            return !!registration;
        })).toBe(true);
        await expect.poll(() => page.evaluate(async () => {
            await navigator.serviceWorker.ready;
            const response = await caches.match(new URL('/icons/interface-ui.svg', location.origin).href);
            return !!response && response.ok;
        })).toBe(true);
        await expect.poll(() => page.evaluate(async () => {
            const response = await caches.match(new URL('/icons/dice-city-wordmark.svg', location.origin).href);
            return !!response && response.ok;
        })).toBe(true);
        await expect.poll(() => page.evaluate(async () => {
            const response = await caches.match(new URL('/icons/facility-art.svg', location.origin).href);
            return !!response && response.ok;
        })).toBe(true);
        await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

        // Block only the uncached network route. A response here means WebKit did
        // not serve the previously verified precache entry through its worker.
        let networkFallbackRequested = false;
        await page.route('**/icons/facility-art.svg', route => {
            networkFallbackRequested = true;
            return route.fulfill({ status: 503, body: 'network fallback blocked' });
        });
        const cachedAsset = await page.evaluate(async () => {
            const response = await fetch('/icons/facility-art.svg');
            return { ok: response.ok, body: await response.text() };
        });
        expect(cachedAsset.ok).toBe(true);
        expect(cachedAsset.body).toContain('<svg');
        expect(networkFallbackRequested).toBe(false);
        expect(errors).toEqual([]);
    } finally {
        try {
            if (context) await context.close();
        } finally {
            await stopGenerationServer(server);
        }
    }
});

test('mobile WebKitでService Worker二世代の待機・適用・cache移行が実動作する', async ({ browser }) => {
    test.setTimeout(120000);
    const port = 3321;
    const origin = `http://127.0.0.1:${port}`;
    let server = null;
    let context = null;
    try {
        server = await startGenerationServer(port, 'webkit-e2e-v1');
        context = await browser.newContext({
            ...MOBILE_CONTEXT,
            baseURL: origin,
            serviceWorkers: 'allow',
        });
        const page = await context.newPage();
        const errors = collectRuntimeErrors(page);
        await stubAds(page);
        await page.goto(origin + '/');
        await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
        await expect.poll(() => page.evaluate(() => caches.keys())).toContain('machikoro-webkit-e2e-v1');
        await startLocalGame(page);
        await expect(page.locator('#gameScreen')).toBeVisible();

        await stopGenerationServer(server);
        server = await startGenerationServer(port, 'webkit-e2e-v2');
        await page.evaluate(async () => {
            const registration = await navigator.serviceWorker.getRegistration();
            await registration.update();
        });
        await expect.poll(() => page.evaluate(async () => {
            const registration = await navigator.serviceWorker.getRegistration();
            return registration.waiting && registration.waiting.state;
        })).toBe('installed');
        await expect(page.locator('#pwaUpdateBanner')).toBeVisible();
        await expect(page.locator('#pwaUpdateMsg')).toContainText('新しいバージョン');
        // Local games permit manual updates; automatic activation waits for the title.
        await expect(page.locator('#pwaUpdateBtn')).toBeEnabled();
        expect(await page.evaluate(() => window.MACHIKORO_CLIENT_VERSION)).toBe('webkit-e2e-v1');

        await expect(page.locator('html')).toHaveAttribute('data-design', 'cardboard');
        await page.locator('#cardboardMoreMenu > summary').click();
        await page.locator('#cardboardMoreMenu').getByRole('button', { name: '終了', exact: true }).click();
        await expect(page.locator('#confirmModal')).toBeVisible();
        // Returning to the title runs the production refresh path, which asks the
        // already-waiting worker to activate without test-only DOM mutation.
        // Register for the actual reload before confirming. Waiting only for
        // load can resolve against v1 and race the expected context destruction.
        await Promise.all([
            page.waitForNavigation({ waitUntil: 'load' }),
            page.locator('#confirmOkBtn').click(),
        ]);
        await expect.poll(() => page.evaluate(() => window.MACHIKORO_CLIENT_VERSION)).toBe('webkit-e2e-v2');
        await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['machikoro-webkit-e2e-v2']);
        await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
        expect(errors).toEqual([]);
    } finally {
        try {
            if (context) await context.close();
        } finally {
            await stopGenerationServer(server);
        }
    }
});

test('320pxから480pxでlocal/onlineの2人・10人設定が枠内に収まる', async ({ page }) => {
    await prepare(page);
    await page.locator('#customGameSetup > summary').click();

    await expectPlayerSelectContained(page, '#playerSettings', 2);
    const increasePlayerCount = page.locator('[data-ui-action="changeCount"][data-delta="1"]');
    for (let count = 2; count < 10; count++) await increasePlayerCount.click();
    await expect(page.locator('#playerCount')).toHaveText('10人');
    await expectPlayerSelectContained(page, '#playerSettings', 10);

    await page.locator('#tabOnline').click();
    await expect(page.locator('#onlineAdvancedSettings')).not.toHaveAttribute('open', '');
    await expect(page.locator('#onlineSetupCountSummary')).toHaveText('2人');
    await expect(page.locator('#onlineCreateSubmitButton')).toBeVisible();
    await page.locator('#onlineAdvancedSettings > summary').click();
    const onlineLayout = { rowSelector: '.player-setting', alwaysColumn: true };
    await expectPlayerSelectContained(page, '#onlinePlayerSettings', 2, onlineLayout);
    const increaseOnlinePlayerCount = page.locator('[data-ui-action="changeOnlineCount"][data-delta="1"]');
    for (let count = 2; count < 10; count++) await increaseOnlinePlayerCount.click();
    await expect(page.locator('#onlinePlayerCount')).toHaveText('10人');
    await expect(page.locator('#onlineSetupCountSummary')).toHaveText('10人');
    await expectPlayerSelectContained(page, '#onlinePlayerSettings', 10, onlineLayout);
});

test('320pxから480pxでlocal/onlineのプレイヤー種別が十分なtap領域を持つ', async ({ page }) => {
    await prepare(page);
    await page.locator('#customGameSetup > summary').click();

    await expectPlayerSelectTapTargets(page, '#playerSettings', 2);
    const increasePlayerCount = page.locator('[data-ui-action="changeCount"][data-delta="1"]');
    for (let count = 2; count < 10; count++) await increasePlayerCount.click();
    await expectPlayerSelectTapTargets(page, '#playerSettings', 10);

    await page.locator('#tabOnline').click();
    await expect(page.locator('#onlineAdvancedSettings')).not.toHaveAttribute('open', '');
    await page.locator('#onlineAdvancedSettings > summary').click();
    await expectPlayerSelectTapTargets(page, '#onlinePlayerSettings', 2);
    const increaseOnlinePlayerCount = page.locator('[data-ui-action="changeOnlineCount"][data-delta="1"]');
    for (let count = 2; count < 10; count++) await increaseOnlinePlayerCount.click();
    await expectPlayerSelectTapTargets(page, '#onlinePlayerSettings', 10);
});

test('320pxから480pxで開始CTAが設定やfocusを隠さずPWAの上に届く', async ({ page }) => {
    await prepare(page);
    const customSetup = page.locator('#customGameSetup');
    if (!await customSetup.evaluate(element => element.open)) {
        await page.locator('#customGameSetup > summary').click();
    }
    await expect(customSetup).toHaveAttribute('open', '');

    async function expectCtaDoesNotObscure(selector, focusSelector, width, height = 844, expectedPosition = 'fixed') {
        await page.setViewportSize({ width, height });
        const focusTarget = page.locator(focusSelector);
        await focusTarget.evaluate(element => {
            for (let parent = element.parentElement; parent; parent = parent.parentElement) {
                if (parent instanceof HTMLDetailsElement) parent.open = true;
            }
        });
        await focusTarget.focus();
        const focusLayout = await page.locator(selector).evaluate((element, targetSelector) => {
            const footer = element.closest('.setup-action-footer');
            const bounds = footer.getBoundingClientRect();
            const targetBounds = document.querySelector(targetSelector).getBoundingClientRect();
            return {
                ctaTop: bounds.top,
                ctaBottom: bounds.bottom,
                ctaLeft: bounds.left,
                ctaRight: bounds.right,
                targetTop: targetBounds.top,
                targetBottom: targetBounds.bottom,
                targetLeft: targetBounds.left,
                targetRight: targetBounds.right,
                position: getComputedStyle(footer).position,
                overlaps: bounds.left < targetBounds.right && bounds.right > targetBounds.left &&
                    bounds.top < targetBounds.bottom && bounds.bottom > targetBounds.top,
            };
        }, focusSelector);
        expect(focusLayout.position).toBe(expectedPosition);
        expect(focusLayout.overlaps, `CTA overlaps focused control: ${JSON.stringify(focusLayout)}`).toBe(false);

        await page.locator(selector).evaluate(element => {
            element.closest('.setup-action-footer').scrollIntoView({ block: 'center' });
        });
        const layout = await page.locator(selector).evaluate(element => {
            const footer = element.closest('.setup-action-footer');
            const bounds = footer.getBoundingClientRect();
            const bannerBounds = document.getElementById('pwaUpdateBanner').getBoundingClientRect();
            const buttonBounds = element.getBoundingClientRect();
            return {
                ctaTop: bounds.top,
                ctaBottom: bounds.bottom,
                ctaLeft: bounds.left,
                ctaRight: bounds.right,
                bannerTop: bannerBounds.top,
                viewportWidth: document.documentElement.clientWidth,
                viewportHeight: window.innerHeight,
                buttonHeight: buttonBounds.height,
                buttonContained: buttonBounds.bottom <= bounds.bottom && buttonBounds.top >= bounds.top,
            };
        });
        expect(layout.buttonContained).toBe(true);
        expect(layout.buttonHeight).toBeGreaterThanOrEqual(44);
        expect(layout.ctaLeft).toBeGreaterThanOrEqual(0);
        expect(layout.ctaRight).toBeLessThanOrEqual(layout.viewportWidth);
        expect(layout.ctaTop).toBeGreaterThanOrEqual(0);
        expect(layout.ctaBottom).toBeLessThanOrEqual(layout.viewportHeight);
        expect(layout.ctaBottom).toBeLessThanOrEqual(layout.bannerTop);
    }

    await page.evaluate(() => {
        document.body.classList.add('pwa-banner-open');
        document.getElementById('pwaUpdateBanner').style.display = 'block';
    });
    await page.waitForTimeout(400);
    for (const width of [320, 360, 390, 480]) {
        await expectCtaDoesNotObscure('#btnStart', '#playerSettings select[data-player-index="0"]', width, 844, 'static');
    }

    const increasePlayerCount = page.locator('[data-ui-action="changeCount"][data-delta="1"]');
    for (let count = 2; count < 10; count++) await increasePlayerCount.click();
    for (const width of [320, 360, 390, 480]) {
        await expectCtaDoesNotObscure('#btnStart', '#playerSettings select[data-player-index="0"]', width, 844, 'static');
    }
    await expectCtaDoesNotObscure('#btnStart', '#playerSettings select[data-player-index="0"]', 390, 500, 'static');

    await page.locator('#tabOnline').click();
    for (const width of [320, 360, 390, 480]) {
        await expectCtaDoesNotObscure('#onlineCreateSubmitButton', '#onlineCpuSpeed', width, 844, 'static');
    }
    const increaseOnlinePlayerCount = page.locator('[data-ui-action="changeOnlineCount"][data-delta="1"]');
    for (let count = 2; count < 10; count++) await increaseOnlinePlayerCount.click();
    for (const width of [320, 360, 390, 480]) {
        await expectCtaDoesNotObscure('#onlineCreateSubmitButton', '#onlineCpuSpeed', width, 844, 'static');
    }
    await expectCtaDoesNotObscure('#onlineCreateSubmitButton', '#onlineCpuSpeed', 390, 500, 'static');
});

test('TWAのクイック対戦で市場の建設と取り消しを経て次の手番に戻れる', async ({ page }) => {
    await prepare(page);
    await page.locator('.setup-quick-play').click();
    const { buildBaseline, selectedCard, built } = await twa.exerciseMarket(page);
    expect(selectedCard.cost).toBeGreaterThan(0);
    expect(built.coins).toBe(buildBaseline.coins - selectedCard.cost);
    await twa.finishTurn(page);
    await expect(page.locator('#btnRoll')).toBeEnabled();
});

test('sunsetのPWA更新通知は対局中の画面を覆いすぎず操作可能なまま表示する', async ({ page }, testInfo) => {
    await prepare(page);
    await selectDesignTheme(page, 'sunset');
    const banner = page.locator('#pwaUpdateBanner');
    await expect(banner).toBeHidden();
    await page.locator('.setup-quick-play').click();
    await expect(page.locator('#gameScreen')).toBeVisible();
    await page.evaluate(() => {
        document.body.classList.add('pwa-banner-open');
        document.getElementById('pwaUpdateBanner').style.display = 'block';
    });
    await expect(banner).toBeVisible();
    await page.waitForTimeout(350);

    for (const width of [320, 360, 390, 480, 1440]) {
        await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
        const layout = await banner.evaluate(element => {
            const bounds = element.getBoundingClientRect();
            const game = document.getElementById('gameScreen');
            const gameBounds = game.getBoundingClientRect();
            const message = element.querySelector('.pwa-banner-text').getBoundingClientRect();
            const update = element.querySelector('#pwaUpdateBtn').getBoundingClientRect();
            const dismiss = element.querySelector('.pwa-banner-dismiss').getBoundingClientRect();
            return {
                display: getComputedStyle(element).display,
                height: bounds.height,
                left: bounds.left,
                right: bounds.right,
                bottom: bounds.bottom,
                top: bounds.top,
                gameBottom: gameBounds.bottom,
                gameOverflowY: getComputedStyle(game).overflowY,
                bannerCenter: bounds.top + bounds.height / 2,
                messageCenter: message.top + message.height / 2,
                updateWidth: update.width,
                updateHeight: update.height,
                dismissWidth: dismiss.width,
                dismissHeight: dismiss.height,
                viewportWidth: document.documentElement.clientWidth,
                viewportHeight: window.innerHeight,
            };
        });
        expect(layout.display).toBe('grid');
        expect(layout.height).toBeLessThanOrEqual(width <= 360 ? 100 : 72);
        expect(layout.left).toBeGreaterThanOrEqual(0);
        expect(layout.right).toBeLessThanOrEqual(layout.viewportWidth);
        expect(layout.bottom).toBeLessThanOrEqual(layout.viewportHeight);
        expect(layout.gameBottom).toBeLessThanOrEqual(layout.top);
        expect(layout.gameOverflowY).toBe('auto');
        expect(layout.updateWidth).toBeGreaterThanOrEqual(120);
        expect(layout.updateHeight).toBeGreaterThanOrEqual(44);
        expect(layout.dismissWidth).toBeGreaterThanOrEqual(44);
        expect(layout.dismissHeight).toBeGreaterThanOrEqual(44);
        if (width > 360) expect(Math.abs(layout.messageCenter - layout.bannerCenter)).toBeLessThan(3);
        if (width === 390) {
            const screenshotPath = testInfo.outputPath('sunset-update-banner-gameplay-390.png');
            await page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
            await testInfo.attach('sunset-update-banner-gameplay-390.png', {
                path: screenshotPath,
                contentType: 'image/png',
            });
        }
    }
});

test('PWA更新通知への切替とキーボードで閉じた後にタイトルへfocusを戻す', async ({ page }) => {
    await prepare(page);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true })));
    const install = page.locator('[data-ui-action="pwaInstallPrompt"]');
    const dismiss = page.locator('[data-ui-action="hidePwaUpdateBanner"]');
    const heading = page.locator('#titleHeading');
    await expect(install).toBeVisible();
    await install.focus();
    await expect(install).toBeFocused();
    await page.evaluate(() => setPwaBannerVisible('pwaUpdateBanner', true));
    await expect(install).toBeHidden();
    await expect(dismiss).toBeVisible();
    await expect(heading).toBeFocused();
    await dismiss.press('Enter');
    await expect(dismiss).toBeHidden();
    await expect(install).toBeVisible();
    await expect(heading).toBeFocused();
});

test('install案内はタイトルだけに表示しゲーム操作へ持ち込まない', async ({ page }) => {
    await prepare(page);
    await page.evaluate(() => {
        document.getElementById('pwaInstallBanner').style.display = 'block';
    });
    await expect(page.locator('#pwaInstallBanner')).toBeVisible();
    await startLocalGame(page);
    await expect(page.locator('#gameScreen')).toBeVisible();
    await expect(page.locator('#pwaInstallBanner')).toBeHidden();
});

test('オンラインtabは接続前チェックを自動実行する', async ({ page }) => {
    await prepare(page);
    await page.locator('#tabOnline').click();
    await expect(page.locator('#onlineReadinessSummary')).not.toHaveText('未確認');
    await expect(page.locator('#onlineReadinessStatus')).not.toHaveText('未確認');
});

test('320pxから480pxでpending中の長文toastが選択肢を隠さない', async ({ page }) => {
    await prepare(page);
    await startLocalGame(page);
    await expect(page.locator('#gameScreen')).toBeVisible();
    await page.evaluate(() => {
        const runtime = GameRuntimeState.runtime.snapshot();
        const currentGame = runtime.game;
        const humanIndex = runtime.cpuPlayers.findIndex(cpu => !cpu);
        currentGame.currentPlayerIndex = humanIndex >= 0 ? humanIndex : 0;
        currentGame.phase = GAME_PHASES.PENDING;
        currentGame.pendingTV = 1;
        render();
        showNotice('長い通知です。'.repeat(40));
        document.body.classList.add('pwa-banner-open');
        document.getElementById('pwaUpdateBanner').style.display = 'block';
    });
    await page.waitForTimeout(400);

    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const layout = await page.evaluate(() => {
            const toast = document.getElementById('noticeToast');
            const pending = document.querySelector('.pending-modal-inner');
            const close = toast.querySelector('.notice-toast-close');
            const toastBounds = toast.getBoundingClientRect();
            const pendingBounds = pending.getBoundingClientRect();
            const closeBounds = close.getBoundingClientRect();
            return {
                bodyClass: document.body.classList.contains('pending-surface-visible'),
                toastTop: toastBounds.top,
                toastBottom: toastBounds.bottom,
                toastLeft: toastBounds.left,
                toastRight: toastBounds.right,
                pendingTop: pendingBounds.top,
                closeTop: closeBounds.top,
                closeBottom: closeBounds.bottom,
                viewportWidth: document.documentElement.clientWidth,
                overflowY: getComputedStyle(toast).overflowY,
            };
        });
        expect(layout.bodyClass).toBe(true);
        expect(layout.toastTop).toBeGreaterThanOrEqual(11);
        expect(layout.toastBottom).toBeLessThanOrEqual(layout.pendingTop);
        expect(layout.toastLeft).toBeGreaterThanOrEqual(0);
        expect(layout.toastRight).toBeLessThanOrEqual(layout.viewportWidth);
        expect(layout.closeTop).toBeGreaterThanOrEqual(layout.toastTop);
        expect(layout.closeBottom).toBeLessThanOrEqual(layout.toastBottom);
        expect(layout.overflowY).toBe('auto');
    }
});

for (const width of [320, 360, 390, 480]) {
    test(`${width}pxで長い通常modalのheaderとcloseがscroll中も到達可能`, async ({ page }) => {
        await prepare(page);
        await page.locator('#customGameSetup > summary').click();
        await page.evaluate(() => {
            document.body.classList.add('pwa-banner-open');
            document.getElementById('pwaUpdateBanner').style.display = 'block';
        });

        const modalCases = [
            { open: '[data-ui-action="showRules"]', modal: '#rulesModal', close: '[data-ui-action="closeRules"]' },
            { open: '#tabContentLocal [data-ui-action="showCardSelect"]', modal: '#cardSelectModal', close: '[data-action="closeCardSelect"]' },
        ];
        await page.setViewportSize({ width, height: 844 });
        for (const modalCase of modalCases) {
            const openButton = page.locator(modalCase.open);
            await expect(openButton).toBeVisible();
            await openButton.evaluate(element => element.scrollIntoView({ block: 'center' }));
            const openBounds = await openButton.boundingBox();
            expect(openBounds).not.toBeNull();
            expect(openBounds.y).toBeGreaterThanOrEqual(0);
            expect(openBounds.y + openBounds.height).toBeLessThanOrEqual(844);
            await page.touchscreen.tap(
                openBounds.x + openBounds.width / 2,
                openBounds.y + openBounds.height / 2
            );
            const modal = page.locator(modalCase.modal);
            await expect(modal).toBeVisible();

            for (const position of ['middle', 'end']) {
                const layout = await modal.evaluate((element, requestedPosition) => {
                    const maxScrollTop = element.scrollHeight - element.clientHeight;
                    element.scrollTop = requestedPosition === 'middle'
                        ? maxScrollTop / 2
                        : maxScrollTop;
                    const header = element.querySelector('.modal-header');
                    const close = header.querySelector('button');
                    const content = element.querySelector('.modal-content');
                    const pwa = document.getElementById('pwaUpdateBanner');
                    const headerBounds = header.getBoundingClientRect();
                    const closeBounds = close.getBoundingClientRect();
                    const contentBounds = content.getBoundingClientRect();
                    return {
                        maxScrollTop,
                        scrollTop: element.scrollTop,
                        headerTop: headerBounds.top,
                        headerBottom: headerBounds.bottom,
                        closeWidth: closeBounds.width,
                        closeHeight: closeBounds.height,
                        closeTop: closeBounds.top,
                        closeBottom: closeBounds.bottom,
                        contentLeft: contentBounds.left,
                        contentRight: contentBounds.right,
                        viewportWidth: document.documentElement.clientWidth,
                        viewportHeight: window.innerHeight,
                        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                        contentOverflow: content.scrollWidth - content.clientWidth,
                        scrollPaddingTop: parseFloat(getComputedStyle(element).scrollPaddingTop),
                        modalZ: Number(getComputedStyle(element).zIndex),
                        pwaZ: Number(getComputedStyle(pwa).zIndex),
                    };
                }, position);
                expect(layout.scrollTop).toBeGreaterThanOrEqual(0);
                if (layout.maxScrollTop > 0) expect(layout.scrollTop).toBeGreaterThan(0);
                expect(layout.headerTop).toBeGreaterThanOrEqual(15);
                expect(layout.headerBottom).toBeLessThanOrEqual(layout.viewportHeight);
                expect(layout.closeWidth).toBeGreaterThanOrEqual(44);
                expect(layout.closeHeight).toBeGreaterThanOrEqual(44);
                expect(layout.closeTop).toBeGreaterThanOrEqual(layout.headerTop);
                expect(layout.closeBottom).toBeLessThanOrEqual(layout.headerBottom);
                expect(layout.contentLeft).toBeGreaterThanOrEqual(0);
                expect(layout.contentRight).toBeLessThanOrEqual(layout.viewportWidth);
                expect(layout.pageOverflow).toBeLessThanOrEqual(0);
                expect(layout.contentOverflow).toBeLessThanOrEqual(0);
                expect(layout.scrollPaddingTop).toBeGreaterThan(layout.headerBottom);
                expect(layout.modalZ).toBeGreaterThan(layout.pwaZ);
            }

            await modal.evaluate(element => { element.scrollTop = 0; });
            const closeButton = modal.locator(modalCase.close).first();
            await expect.poll(() => closeButton.evaluate(button => {
                const before = button.getBoundingClientRect();
                return new Promise(resolve => requestAnimationFrame(() => {
                    const after = button.getBoundingClientRect();
                    resolve(Math.abs(before.left - after.left) < 0.5 &&
                        Math.abs(before.top - after.top) < 0.5 &&
                        after.top >= 0 && after.bottom <= window.innerHeight);
                }));
            })).toBe(true);
            const closeBounds = await closeButton.boundingBox();
            await page.touchscreen.tap(
                closeBounds.x + closeBounds.width / 2,
                closeBounds.y + closeBounds.height / 2
            );
            await expect(modal).toBeHidden();
        }
    });
}

test('320pxから480pxで統計の長い実名称と999戦が2行以内に収まる', async ({ page }) => {
    await prepare(page);
    await page.evaluate(() => {
        const bucket = {
            totalGames: 999,
            wins: 999,
            totalTurns: 999,
            cardStats: { 'コンベンションセンター': { winWith: 999, loseWith: 0 } },
            landmarkStats: { 'ショッピングモール': { winWith: 999, loseWith: 0 } },
        };
        document.getElementById('tabContentStats').innerHTML = UiStatsView.buildStatsHtml({
            all: bucket,
            local: bucket,
            online: bucket,
            players: {},
            cpuTypes: {},
        }, 'all', '', value => String(value));
        document.getElementById('tabContentLocal').style.display = 'none';
        document.getElementById('tabContentStats').style.display = 'flex';
    });

    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const layouts = await page.locator('.stats-card-row').evaluateAll(rows => rows.map(row => {
            const name = row.querySelector('.stats-card-name');
            const bar = row.querySelector('.stats-bar-wrap');
            const pct = row.querySelector('.stats-pct');
            const count = row.querySelector('.stats-count');
            const bounds = element => element.getBoundingClientRect();
            const rowBounds = bounds(row);
            const nameBounds = bounds(name);
            const barBounds = bounds(bar);
            const pctBounds = bounds(pct);
            const countBounds = bounds(count);
            const lineHeight = parseFloat(getComputedStyle(name).lineHeight);
            return {
                name: name.textContent,
                ariaLabel: row.getAttribute('aria-label'),
                lineCount: nameBounds.height / lineHeight,
                nameClipped: name.scrollHeight > name.clientHeight || name.scrollWidth > name.clientWidth,
                pct: pct.textContent,
                count: count.textContent,
                barWidth: barBounds.width,
                ordered: nameBounds.right <= barBounds.left &&
                    barBounds.right <= pctBounds.left && pctBounds.right <= countBounds.left,
                contained: rowBounds.left >= 0 && rowBounds.right <= document.documentElement.clientWidth &&
                    countBounds.right <= rowBounds.right,
                rowOverflow: row.scrollWidth - row.clientWidth,
                pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
        }));
        expect(layouts).toHaveLength(2);
        expect(layouts.map(layout => layout.name)).toEqual([
            'コンベンションセンター',
            'ショッピングモール',
        ]);
        expect(layouts.every(layout => layout.ariaLabel.includes(layout.name))).toBe(true);
        expect(layouts.every(layout => layout.pct === '100%' && layout.count === '999戦')).toBe(true);
        expect(layouts.every(layout => layout.lineCount <= 2.01 && !layout.nameClipped)).toBe(true);
        expect(layouts.every(layout => layout.barWidth >= 12)).toBe(true);
        expect(layouts.every(layout => layout.ordered && layout.contained)).toBe(true);
        expect(layouts.every(layout => layout.rowOverflow <= 0 && layout.pageOverflow <= 0)).toBe(true);
    }
});

test('320pxから480pxで長い手番名と終盤player情報が枠内に収まる', async ({ browser }) => {
    for (const width of [320, 360, 390, 480]) {
        // Start WebKit at this mobile width. Resizing a live page in headed
        // WebKit can leave documentElement.clientWidth one viewport behind.
        const context = await browser.newContext({ viewport: { width, height: 844 } });
        try {
            const page = await context.newPage();
            await prepare(page);
            await selectDesignTheme(page, 'classic');
            await page.evaluate(() => {
                const announcer = document.getElementById('turnAnnouncer');
                announcer.style.display = 'flex';
                document.getElementById('turnAnnouncerText').textContent =
                    '👤 あいうえおかきくけこ のターン';
                const players = document.getElementById('players');
                players.innerHTML = [
                    '<div class="player-box active">',
                    '<div class="player-header">',
                    '<div class="player-name-row">',
                    '<span class="player-icon">👤</span>',
                    '<span class="player-name">▶ あいうえおかきくけこ</span>',
                    '</div>',
                    '<div class="player-coin-row">',
                    '<span class="player-coins">🪙 9999</span>',
                    '<span class="it-badge">💻999</span>',
                    '<span class="loan-badge">💳×6</span>',
                    '</div>',
                    '</div>',
                    '</div>',
                ].join('');
                document.getElementById('gameScreen').style.display = 'block';
            });
            expect(page.viewportSize()).toEqual({ width, height: 844 });
            await expect.poll(() => page.evaluate(() => ({
                inner: window.innerWidth,
                document: document.documentElement.clientWidth,
                visual: window.visualViewport?.width,
            })), { message: `Viewport widths should agree at ${width}px` }).toEqual({
                inner: width, document: width, visual: width,
            });
            const layout = await page.evaluate(() => {
                const viewportWidth = document.documentElement.clientWidth;
                const announcer = document.querySelector('.turn-announcer-content');
                const playerBox = document.querySelector('.player-box');
                const playerHeader = document.querySelector('.player-header');
                const bounds = element => element.getBoundingClientRect();
                const isContained = element => {
                    const rect = bounds(element);
                    return rect.left >= 0 && rect.right <= viewportWidth &&
                        element.scrollWidth <= element.clientWidth;
                };
                return {
                    announcerContained: isContained(announcer),
                    playerBoxContained: isContained(playerBox),
                    playerHeaderContained: isContained(playerHeader),
                    headerWrapped: bounds(playerHeader).height > 26,
                };
            });
            expect(layout.announcerContained).toBe(true);
            expect(layout.playerBoxContained).toBe(true);
            expect(layout.playerHeaderContained).toBe(true);
            if (width === 320) expect(layout.headerWrapped).toBe(true);
        } finally {
            await context.close();
        }
    }
});

test('320pxから480pxで10人盤面を要約し次操作とCPU理由を表示する', async ({ page }) => {
    await prepare(page);
    await selectDesignTheme(page, 'sunset');
    await page.locator('#customGameSetup > summary').click();
    await page.locator('#cpuSpeed').evaluate(input => {
        input.value = input.max;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const increase = page.locator('[data-ui-action="changeCount"][data-delta="1"]');
    for (let count = 2; count < 10; count++) await increase.click();
    for (let index = 1; index < 10; index++) {
        await page.locator(`select[data-ui-change="localPlayerType"][data-player-index="${index}"]`)
            .selectOption('normal');
    }
    await page.locator('#btnStart').click();
    await expect(page.locator('#confirmModal')).toBeVisible();
    await page.evaluate(() => {
        window.__mobileReviewOriginalRandom = Math.random;
        let swapsRemaining = 9;
        Math.random = () => swapsRemaining-- > 1 ? 0.999999 : 0.25;
    });
    await page.locator('#confirmOkBtn').click();
    await page.evaluate(() => {
        Math.random = window.__mobileReviewOriginalRandom;
        delete window.__mobileReviewOriginalRandom;
    });
    await expect(page.locator('#gameScreen')).toBeVisible();
    // Start with a CPU to verify its explanation, then freeze at the human
    // seat so live CPU turns cannot replace the panel during the tap test.
    await expect(page.locator('#gameActivityStatusLabel')).toContainText('CPU');
    const cpuActivity = await page.locator('#gameActivityStatus').textContent();
    expect(cpuActivity).toMatch(/CPU/);
    await page.evaluate(() => {
        cancelCpuSchedule('mobile-review-freeze');
        window.scheduleCPU = () => false;
        const state = GameRuntimeState.runtime.snapshot();
        state.game.currentPlayerIndex = state.cpuPlayers.findIndex(cpu => !cpu);
        // The real CPU may already have rolled while its status was observed.
        // Freeze a complete human roll state, not a human index in a CPU phase.
        state.game.phase = GAME_PHASES.ROLL;
        state.game.builtThisTurn = false;
        state.game.log = [];
        state.game.addLog(LOG_TYPES.SYSTEM, `👤 ${state.game.currentPlayer().name}のターン`);
        render();
        acceptHotseatHandoff();
    });
    await expect(page.locator('#btnRoll')).toBeEnabled();
    await expect(page.locator('#playerNavigation .player-navigation-link.destination svg'))
        .toHaveCount(2);
    const mismatches = await page.locator('summary[aria-label], button[aria-label]').evaluateAll(nodes =>
        nodes.filter(node => ['施設比較', '画面デザイン', 'ガイド設定', '対局データ・問題報告', '対局を書き出す']
            .includes(node.textContent.trim()) && !node.getAttribute('aria-label').includes(node.textContent.trim()))
            .map(node => node.textContent));
    expect(mismatches).toEqual([]);
    const link = page.locator('#playerNavigation a').nth(3);
    await link.focus();
    await page.evaluate(() => {
        GameRuntimeState.runtime.snapshot().game.players[0].coins++;
        render();
    });
    await expect(link).toBeFocused();
    const disclosure = page.locator('#players details.player-box-compact summary').first();
    await disclosure.focus();
    await page.evaluate(() => {
        GameRuntimeState.runtime.snapshot().game.players[0].coins++;
        render();
    });
    await expect(disclosure).toBeFocused();
    let expandedPanelId = null;

    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const compact = page.locator('#players details.player-box-compact');
        expect(await compact.count()).toBeGreaterThanOrEqual(8);
        const summaries = await compact.locator('summary').evaluateAll(elements => elements.map(element => {
            const bounds = element.getBoundingClientRect();
            return {
                height: bounds.height,
                contained: bounds.left >= 0 && bounds.right <= document.documentElement.clientWidth,
                coinVisible: !!element.querySelector('.player-coins'),
            };
        }));
        expect(summaries.every(summary => summary.height >= 44 && summary.height <= 60 &&
            summary.contained && summary.coinVisible)).toBe(true);
        if (!expandedPanelId) {
            const panel = compact.first();
            expandedPanelId = await panel.getAttribute('id');
            await panel.locator('summary').click();
            await expect(page.locator(`#${expandedPanelId}`)).toHaveJSProperty('open', true);
            await page.evaluate(panelId => {
                const game = GameRuntimeState.runtime.snapshot().game;
                const targetPlayerIndex = Number(panelId.replace('playerBox', ''));
                game.currentPlayerIndex = targetPlayerIndex;
                renderPlayers();
                game.currentPlayerIndex = (targetPlayerIndex + 1) % game.players.length;
                renderPlayers();
            }, expandedPanelId);
            await expect(page.locator(`#${expandedPanelId}`)).toHaveJSProperty('open', true);
        }
        await expect.poll(() => page.locator(`#${expandedPanelId}`).evaluate(element =>
            element.matches('details') ? element.open : element.classList.contains('active')
        )).toBe(true);
        const timeline = await page.locator('#turnTimeline').evaluate(element => {
            const bounds = element.getBoundingClientRect();
            const steps = [...element.querySelectorAll('.turn-timeline-step')];
            return {
                left: bounds.left,
                right: bounds.right,
                pageWidth: document.documentElement.scrollWidth,
                viewportWidth: document.documentElement.clientWidth,
                stepCount: steps.length,
                currentCount: steps.filter(step => step.getAttribute('aria-current') === 'step').length,
                contentFits: steps.every(step => step.scrollWidth <= step.clientWidth),
            };
        });
        expect(timeline.left).toBeGreaterThanOrEqual(0);
        expect(timeline.right).toBeLessThanOrEqual(timeline.viewportWidth);
        expect(timeline.pageWidth).toBeLessThanOrEqual(timeline.viewportWidth);
        expect(timeline.stepCount).toBe(4);
        expect(timeline.currentCount).toBe(1);
        expect(timeline.contentFits).toBe(true);
    }
    expect(cpuActivity).toContain('処理中');
});

test('ブラウザ内pure viewも背景復帰floorでオンライン待機を0秒から分類する', async ({ page }) => {
    await prepare(page);
    const result = await page.evaluate(() => {
        const view = {
            visible: true,
            identity: 'online-action:ROOM01:1',
            kind: 'waiting',
            label: 'サーバー応答待ち',
            detail: '操作結果を待っています',
            startedAt: 1000,
        };
        const controller = UiGameStatusView.createActivityStatusController({ checkingAfterMs: 10000 });
        controller.transition(view, 1000);
        controller.resumeAt(61000);
        return {
            activity: controller.transition(view, 61000),
            connection: UiGameStatusView.buildConnectionQualityView({
                isOnlineGame: true,
                socketConnected: true,
                actionInFlight: true,
                actionStartedAt: 1000,
                minimumObservedAt: 61000,
            }, 61000),
        };
    });
    expect(result.activity.kind).toBe('waiting');
    expect(result.activity.elapsedText).toBe('');
    expect(result.connection.kind).toBe('waiting');
    expect(result.connection.label).toBe('通信：応答待ち');
    await expect(page.locator('#gameConnectionQuality')).toHaveAttribute('aria-hidden', 'true');
});

test('320pxから480pxで建設カードの判断情報が欠けずに収まる', async ({ page }) => {
    await prepare(page);
    await selectDesignTheme(page, 'classic');
    await startLocalGame(page);
    await expect(page.locator('#gameScreen')).toBeVisible();

    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const cards = await page.locator('#buildMenu .card-btn').evaluateAll(elements => elements.map(card => {
            const bounds = card.getBoundingClientRect();
            const styles = selector => getComputedStyle(card.querySelector(selector));
            return {
                withinViewport: bounds.left >= 0 && bounds.right <= document.documentElement.clientWidth,
                contentFits: card.scrollWidth <= card.clientWidth && card.scrollHeight <= card.clientHeight,
                diceFontSize: styles('.card-dice-num').fontSize,
                categoryFontSize: styles('.card-category-tag').fontSize,
                nameFontSize: styles('.card-name').fontSize,
                costFontSize: styles('.card-cost').fontSize,
                effectFontSize: styles('.card-effect').fontSize,
                effectLineHeight: styles('.card-effect').lineHeight,
            };
        }));
        expect(cards.length).toBeGreaterThan(0);
        expect(cards.every(card => card.withinViewport && card.contentFits)).toBe(true);
        expect(cards.every(card => card.diceFontSize === '13px')).toBe(true);
        expect(cards.every(card => card.categoryFontSize === '10px')).toBe(true);
        expect(cards.every(card => card.nameFontSize === '13px')).toBe(true);
        expect(cards.every(card => card.costFontSize === '13px')).toBe(true);
        expect(cards.every(card => card.effectFontSize === '11px')).toBe(true);
        expect(cards.every(card => Math.abs(parseFloat(card.effectLineHeight) - 15.95) < 0.1)).toBe(true);
    }
});

test('320pxから480pxで頻用補助操作のtap領域が重ならずに収まる', async ({ page }) => {
    await prepare(page);
    await selectDesignTheme(page, 'classic');
    const titleButtons = page.locator('.title-buttons-row .rules-btn');

    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const titleTargets = await titleButtons.evaluateAll(elements => elements.map(element => {
            const bounds = element.getBoundingClientRect();
            return {
                height: bounds.height,
                left: bounds.left,
                right: bounds.right,
                viewportWidth: document.documentElement.clientWidth,
            };
        }));
        expect(titleTargets.length).toBeGreaterThan(0);
        expect(titleTargets.every(target => target.height >= 44)).toBe(true);
        expect(titleTargets.every(target => target.left >= 0 && target.right <= target.viewportWidth)).toBe(true);
        for (let index = 1; index < titleTargets.length; index++) {
            expect(titleTargets[index - 1].right).toBeLessThanOrEqual(titleTargets[index].left);
        }
    }

    await startLocalGame(page);
    await expect(page.locator('#gameScreen')).toBeVisible();
    await expect(page.locator('.game-support-settings .game-diagnostics-copy').first()).toBeHidden();
    await page.locator('.game-support-settings > summary').click();
    await page.locator('.game-guide-settings > summary').click();
    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const targets = await page.locator([
            '#buildMenu .card-filter-btn',
            '#buildMenu .card-detail-btn',
            '#players .card-badge',
            '.tutorial-toggle-btn',
            '.game-diagnostics-copy',
        ].join(', ')).evaluateAll(elements => elements.map(element => {
            const bounds = element.getBoundingClientRect();
            return {
                className: element.className,
                height: bounds.height,
                left: bounds.left,
                right: bounds.right,
                viewportWidth: document.documentElement.clientWidth,
                contentFits: element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight,
            };
        }));
        expect(targets.length).toBeGreaterThan(0);
        expect(targets.every(target => target.left >= 0 && target.right <= target.viewportWidth)).toBe(true);
        expect(targets.every(target => target.contentFits)).toBe(true);
        expect(targets.filter(target => target.className.includes('card-badge'))
            .every(target => target.height >= 32)).toBe(true);
        expect(targets.filter(target => !target.className.includes('card-badge'))
            .every(target => target.height >= 36)).toBe(true);
    }
});

test('320pxから480pxで建設filterがカード範囲だけを安全に追従する', async ({ page }) => {
    await prepare(page);
    await selectDesignTheme(page, 'classic');
    await startLocalGame(page);
    await expect(page.locator('#gameScreen')).toBeVisible();

    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const middleCard = page.locator('.build-card-section .card-wrapper').nth(12);
        await middleCard.evaluate(element => {
            const gameScreen = element.closest('#gameScreen');
            const top = element.getBoundingClientRect().top;
            if (gameScreen && gameScreen.scrollHeight > gameScreen.clientHeight) {
                gameScreen.scrollTop = Math.max(0, gameScreen.scrollTop + top - 180);
                return;
            }
            window.scrollTo(0, Math.max(0, window.scrollY + top - 180));
        });
        const expectedFilterTop = await page.locator('.build-card-section .card-filter-bar').evaluate(element => {
            const gameScreen = element.closest('#gameScreen');
            const scrollportTop = gameScreen && gameScreen.scrollHeight > gameScreen.clientHeight
                ? gameScreen.getBoundingClientRect().top
                : 0;
            return scrollportTop + parseFloat(getComputedStyle(element).top);
        });
        await expect.poll(() => page.locator('.build-card-section .card-filter-bar')
            .evaluate(element => element.getBoundingClientRect().top), { timeout: 5000 })
            .toBeLessThanOrEqual(expectedFilterTop + 1);
        const stickyLayout = await page.evaluate(expectedFilterTop => {
            const filter = document.querySelector('.build-card-section .card-filter-bar');
            const card = document.querySelectorAll('.build-card-section .card-wrapper')[12];
            const filterBounds = filter.getBoundingClientRect();
            const cardBounds = card.getBoundingClientRect();
            return {
                filterTop: filterBounds.top,
                filterBottom: filterBounds.bottom,
                cardTop: cardBounds.top,
                expectedFilterTop,
                withinViewport: filterBounds.left >= 0 &&
                    filterBounds.right <= document.documentElement.clientWidth,
                contentFits: filter.scrollWidth <= filter.clientWidth,
            };
        }, expectedFilterTop);
        expect(stickyLayout.filterTop).toBeGreaterThanOrEqual(stickyLayout.expectedFilterTop - 1);
        expect(stickyLayout.filterTop).toBeLessThanOrEqual(stickyLayout.expectedFilterTop + 1);
        expect(stickyLayout.filterBottom - stickyLayout.filterTop).toBeLessThanOrEqual(50);
        expect(stickyLayout.filterBottom).toBeLessThanOrEqual(stickyLayout.cardTop);
        expect(stickyLayout.withinViewport && stickyLayout.contentFits).toBe(true);

        await middleCard.locator('.card-btn').evaluate(element => element.scrollIntoView({ block: 'start' }));
        const focusClearance = await page.evaluate(() => {
            const filterBounds = document.querySelector('.build-card-section .card-filter-bar').getBoundingClientRect();
            const cardBounds = document.querySelectorAll('.build-card-section .card-wrapper')[12]
                .querySelector('.card-btn').getBoundingClientRect();
            return { filterBottom: filterBounds.bottom, cardTop: cardBounds.top };
        });
        expect(focusClearance.cardTop).toBeGreaterThanOrEqual(focusClearance.filterBottom + 8);

        await page.locator('#buildMenu .build-section:not(.build-card-section)').evaluate(element => {
            const top = element.getBoundingClientRect().top + window.scrollY;
            window.scrollTo(0, Math.max(0, top - 8));
        });
        const boundaryLayout = await page.evaluate(() => {
            const filterBounds = document.querySelector('.build-card-section .card-filter-bar').getBoundingClientRect();
            const landmarkBounds = document.querySelector('#buildMenu .build-section:not(.build-card-section)').getBoundingClientRect();
            return {
                filterBottom: filterBounds.bottom,
                landmarkTop: landmarkBounds.top,
            };
        });
        expect(boundaryLayout.filterBottom).toBeLessThanOrEqual(boundaryLayout.landmarkTop + 1);
    }
});

test('スマホは建設フェーズの初期市場を建設可に絞り全て選択を尊重する', async ({ page }, testInfo) => {
    await prepare(page);
    await selectDesignTheme(page, 'sunset');
    await startLocalGame(page);
    await expect(page.locator('#gameScreen')).toBeVisible();
    await page.evaluate(() => {
        const game = GameRuntimeState.runtime.snapshot().game;
        game.phase = GAME_PHASES.BUILD;
        game.builtThisTurn = false;
        renderBuildMenu();
    });

    const affordable = page.locator('#buildMenu [data-action="setCardFilter"][data-card-filter="affordable"]');
    const all = page.locator('#buildMenu [data-action="setCardFilter"][data-card-filter=""]');
    await expect(affordable).toHaveAttribute('aria-pressed', 'true');
    await expect(affordable).toHaveClass(/\bactive\b/);
    await expect(all).toHaveAttribute('aria-pressed', 'false');
    await expect(all).not.toHaveClass(/\bactive\b/);
    const affordableCount = await page.locator('#buildMenu .build-card-section .card-wrapper').count();
    expect(affordableCount).toBeGreaterThan(0);
    await page.screenshot({
        path: testInfo.outputPath('mobile-buildable-market-default-390.png'),
        fullPage: true,
    });

    await all.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(await page.locator('#buildMenu .build-card-section .card-wrapper').count())
        .toBeGreaterThan(affordableCount);
    await page.evaluate(() => renderBuildMenu());
    await expect(page.locator('#buildMenu [data-action="setCardFilter"][data-card-filter=""]'))
        .toHaveAttribute('aria-pressed', 'true');
});

test('320pxから480pxで建設shortcutが既存menuへ移動しPWA表示時も収まる', async ({ page }) => {
    await prepare(page);
    await selectDesignTheme(page, 'classic');
    await page.locator('#customGameSetup > summary').click();
    const increasePlayerCount = page.locator('[data-ui-action="changeCount"][data-delta="1"]');
    for (let count = 2; count < 10; count++) await increasePlayerCount.click();
    const playerTypes = page.locator('#playerSettings .player-setting-select');
    for (let index = 0; index < 10; index++) await playerTypes.nth(index).selectOption('human');
    await startLocalGame(page);
    await expect(page.locator('#gameScreen')).toBeVisible();
    await page.evaluate(() => {
        const currentGame = GameRuntimeState.runtime.snapshot().game;
        currentGame.phase = GAME_PHASES.BUILD;
        currentGame.currentPlayerIndex = 0;
        currentGame.builtThisTurn = false;
        render();
        document.body.classList.add('pwa-banner-open');
        document.getElementById('pwaUpdateBanner').style.display = 'block';
    });

    for (const width of [320, 360, 390, 480]) {
        await page.setViewportSize({ width, height: 844 });
        const shortcut = page.locator('#btnBuildShortcut');
        await expect(shortcut).toBeVisible();
        const layout = await shortcut.evaluate(element => {
            const bounds = element.getBoundingClientRect();
            const banner = document.getElementById('pwaUpdateBanner').getBoundingClientRect();
            return {
                height: bounds.height,
                left: bounds.left,
                right: bounds.right,
                bottom: bounds.bottom,
                pwaTop: banner.top,
                viewportWidth: document.documentElement.clientWidth,
            };
        });
        expect(layout.height).toBeGreaterThanOrEqual(44);
        expect(layout.left).toBeGreaterThanOrEqual(0);
        expect(layout.right).toBeLessThanOrEqual(layout.viewportWidth);
        expect(layout.bottom).toBeLessThanOrEqual(layout.pwaTop);
        await shortcut.click();
        await expect(page.locator('#buildMenu')).toBeFocused();
        const buildTop = await page.locator('#buildMenu').evaluate(element => element.getBoundingClientRect().top);
        expect(buildTop).toBeGreaterThanOrEqual(-1);
        expect(buildTop).toBeLessThan(100);
    }
});

test('異なるデザインの2クライアントが準備完了後にonline開始・再読込復帰できる', async ({ browser, baseURL }) => {
    const hostContext = await browser.newContext({
        ...MOBILE_CONTEXT,
        baseURL,
        serviceWorkers: 'allow',
    });
    const guestContext = await browser.newContext({
        ...MOBILE_CONTEXT,
        baseURL,
        serviceWorkers: 'allow',
    });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const hostErrors = collectRuntimeErrors(host);
    const guestErrors = collectRuntimeErrors(guest);
    try {
        await Promise.all([prepare(host), prepare(guest)]);
        await Promise.all([selectDesignTheme(host, 'classic'), selectDesignTheme(guest, 'sunset')]);
        await expect(host.locator('html')).toHaveAttribute('data-design', 'classic');
        await expect(guest.locator('html')).toHaveAttribute('data-design', 'sunset');
        await host.locator('#tabOnline').click();
        await host.locator('#playerNameInput').fill('WebKitHost');
        await host.locator('#onlineCreateSubmitButton').click();
        const roomId = (await host.locator('#onlineWaitingPanel .room-id-display').textContent()).trim();
        expect(roomId).toMatch(/^[A-Z0-9]{6}$/);
        await guest.locator('#tabOnline').click();
        await guest.locator('#onlineTabJoin').click();
        await guest.locator('#playerNameInput').fill('WebKitGuest');
        await guest.locator('#roomIdInput').fill(roomId);
        await guest.locator('#onlineJoinSubmitButton').click();
        const readySelector = '[data-ui-action="setOnlineLobbyReady"][data-ready="true"]';
        await expect(guest.locator(readySelector)).toBeVisible();
        await host.locator(readySelector).click();
        await guest.locator(readySelector).click();
        await expect(host.locator('#gameScreen')).toBeVisible();
        await expect(guest.locator('#gameScreen')).toBeVisible();
        await expect.poll(() => host.evaluate(() => Object.keys(localStorage).some(key => key.includes('online')))).toBe(true);
        await host.reload();
        await expect(host.locator('#onlineResumeSection')).toBeVisible();
        await host.locator('[data-ui-action="reconnectOnline"]').click();
        await expect(host.locator('#gameScreen')).toBeVisible();
        await expect(host.locator('html')).toHaveAttribute('data-design', 'classic');
        await expect(guest.locator('html')).toHaveAttribute('data-design', 'sunset');
        expect(hostErrors).toEqual([]);
        expect(guestErrors).toEqual([]);
    } finally {
        await hostContext.close();
        await guestContext.close();
    }
});

for (const design of ['classic', 'sunset']) {
    test(`デザイン ${design} で設定を保持してゲームを開始できる`, async ({ page }) => {
        await prepare(page);
        await selectDesignTheme(page, design);
        await expect(page.locator('html')).toHaveAttribute('data-design', design);
        await expect(page.locator('#designThemeCurrentLabel')).toHaveText(
            design === 'sunset' ? '夕暮れの街' : 'クラシック'
        );
        await page.reload();
        await expect(page.locator('#designSwitcher')).not.toHaveAttribute('open', '');
        await expect(page.locator('#designThemeSelect')).toHaveValue(design);
        await expect(page.locator('#designThemeCurrentLabel')).toHaveText(
            design === 'sunset' ? '夕暮れの街' : 'クラシック'
        );
        await page.locator('#tabTournament').click();
        for (const width of [320, 390, 480]) {
            await page.setViewportSize({ width, height: 844 });
            const fits = await page.locator('.design-switcher').evaluate(element => {
                const bounds = element.getBoundingClientRect();
                return bounds.left >= 0 && bounds.right <= document.documentElement.clientWidth &&
                    element.scrollWidth <= element.clientWidth;
            });
            expect(fits).toBe(true);
        }
        await page.locator('#tabLocal').click();
        await startLocalGame(page);
        await expect(page.locator('#gameScreen')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-design', design);
        await expect(page.locator('#btnRoll')).toBeVisible();
    });
}
