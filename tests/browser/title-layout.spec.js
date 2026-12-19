const { test, expect } = require('@playwright/test');
const fs = require('fs/promises');
const path = require('path');

test.use({ serviceWorkers: 'block' });

const VIEWPORTS = [
    { width: 320, height: 568, name: 'short-phone-320' },
    { width: 320, height: 844, name: 'phone-320' },
    { width: 390, height: 844, name: 'phone-390' },
    { width: 844, height: 390, name: 'landscape-844' },
    { width: 1440, height: 936, name: 'desktop-1440' },
];

async function openTitleWithSaveHistory(page, viewport) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.addInitScript(() => {
        localStorage.setItem('machikoroDesignTheme', 'cardboard');
        localStorage.setItem('machikoroTutorialEnabled', 'false');
    });
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
    await page.goto('/');
    await page.evaluate(() => {
        pwaInstallDismiss();
        startGameNow(2, Array.from({ length: 2 }, (_, index) => ({ type: 'human', name: `街${index + 1}` })));
        cancelCpuSchedule('title-layout-save-fixture');
        GameRuntimeState.runtime.setCpuPlayers([null, null]);
        setTutorialEnabled(false);
        acceptHotseatHandoff();
        saveGameState();
        GameRuntimeState.runtime.snapshot().game.players[0].coins += 1;
        saveGameState();
    });
    await page.reload();
    await expect(page.locator('#resumeSection')).toBeVisible();
}

for (const viewport of VIEWPORTS) {
    test(`タイトル背景と保存再開UIは全幅で操作できる ${viewport.name}`, async ({ page }, testInfo) => {
        await openTitleWithSaveHistory(page, viewport);
        await expect(page.locator('#homePlayModes .home-save-note')).toContainText('保存が上書きされます');
        expect(await page.locator('#btnResume').evaluate(button =>
            button.getBoundingClientRect().bottom <= document.getElementById('homePlayModes').getBoundingClientRect().top)).toBe(true);
        const details = page.locator('#localResumeMarketDetails');
        await expect(details).toContainText('2人対戦');
        await expect(details).toContainText('1ターン目');
        await expect(details).toContainText('の手番');
        expect(await details.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
        await expect(page.locator('#localResumeMarketDetails')).toHaveAttribute('aria-live', 'polite');
        await expect(page.locator('#btnResume')).toHaveAttribute('aria-describedby', 'localResumeMarketDetails');
        await expect(page.locator('#localSaveGenerationLabel')).toBeVisible();
        await expect(page.locator('#localSaveGenerationLabel')).toContainText('再開する保存データを選択');
        expect(await page.locator('#localSaveGeneration option').allTextContents()).toEqual([
            '最新の保存データ', '1回前の保存データ',
        ]);
        const layout = await page.evaluate(() => {
            const body = document.body;
            const title = document.getElementById('titleScreen');
            const titleHeader = title.querySelector('.title-header');
            const titleHeading = title.querySelector('#titleHeading');
            const canvas = document.getElementById('cityCanvas');
            const resumeButton = document.getElementById('btnResume');
            const removeButton = document.getElementById('btnDeleteSave');
            const resumeActions = document.querySelector('.local-resume-actions');
            const generationLabel = document.getElementById('localSaveGenerationLabel');
            const generationSelect = document.getElementById('localSaveGeneration');
            const rect = element => {
                const value = element.getBoundingClientRect();
                return { left: value.left, right: value.right, top: value.top, bottom: value.bottom,
                    width: value.width, height: value.height };
            };
            const centerTarget = button => {
                const value = button.getBoundingClientRect();
                if (value.top < 0 || value.bottom > innerHeight || value.left < 0 || value.right > innerWidth) return false;
                const hit = document.elementFromPoint(value.left + value.width / 2, value.top + value.height / 2);
                return hit === button || button.contains(hit);
            };
            return {
                design: document.documentElement.dataset.design,
                documentWidth: document.documentElement.scrollWidth,
                body: rect(body), bodyMaxWidth: getComputedStyle(body).maxWidth,
                title: rect(title), titleHeader: rect(titleHeader), titleHeading: rect(titleHeading),
                headingFits: titleHeading.scrollWidth <= titleHeading.clientWidth + 1,
                heroDisplay: getComputedStyle(title.querySelector('.sunset-hero')).display,
                canvasDisplay: getComputedStyle(canvas).display,
                canvas: rect(canvas), canvasCssWidth: getComputedStyle(canvas).width,
                canvasBufferWidth: canvas.width,
                resume: rect(resumeButton), remove: rect(removeButton),
                resumeActionsColumns: getComputedStyle(resumeActions).gridTemplateColumns,
                generationLabel: rect(generationLabel),
                generationSelectStyle: {
                    background: getComputedStyle(generationSelect).backgroundColor,
                    color: getComputedStyle(generationSelect).color,
                    colorScheme: getComputedStyle(generationSelect).colorScheme,
                },
                removeWhiteSpace: getComputedStyle(removeButton).whiteSpace,
                resumeTextFits: resumeButton.scrollWidth <= resumeButton.clientWidth,
                resumeHit: centerTarget(resumeButton), removeHit: centerTarget(removeButton),
            };
        });
        expect(layout.documentWidth, JSON.stringify(layout)).toBeLessThanOrEqual(viewport.width + 1);
        expect(layout.body.left, JSON.stringify(layout)).toBe(0);
        expect(layout.body.width, JSON.stringify(layout)).toBe(viewport.width);
        expect(layout.bodyMaxWidth).toBe('none');
        expect(layout.title.left).toBe(0);
        expect(Math.abs(layout.title.width - viewport.width)).toBeLessThanOrEqual(1);
        expect(layout.titleHeader.top, JSON.stringify(layout)).toBeGreaterThanOrEqual(0);
        expect(layout.headingFits, JSON.stringify(layout)).toBe(true);
        expect(layout.titleHeading.top, JSON.stringify(layout)).toBeGreaterThanOrEqual(0);
        if (viewport.name === 'short-phone-320') expect(layout.heroDisplay).toBe('none');
        expect(layout.design).toBe('cardboard');
        expect(layout.canvasDisplay).toBe('none');
        expect(layout.canvasBufferWidth).toBe(Math.min(1920, viewport.width));
        expect(layout.resume.width, JSON.stringify(layout)).toBeGreaterThanOrEqual(100);
        expect(layout.resume.height).toBeGreaterThanOrEqual(44);
        expect(layout.remove.width).toBeGreaterThanOrEqual(64);
        expect(layout.remove.height).toBeGreaterThanOrEqual(44);
        expect(layout.resumeActionsColumns.split(' ').length).toBe(2);
        expect(layout.generationLabel.bottom).toBeLessThanOrEqual(layout.resume.top);
        expect(layout.removeWhiteSpace).toBe('nowrap');
        expect(layout.generationSelectStyle).toEqual({
            background: 'rgb(255, 253, 245)', color: 'rgb(24, 52, 71)', colorScheme: 'light',
        });
        expect(layout.resumeTextFits).toBe(true);
        expect(layout.resumeHit).toBe(true);
        expect(layout.removeHit).toBe(true);
        const screenshotPath = testInfo.outputPath(`title-${viewport.name}.png`);
        const screenshot = await page.screenshot({ path: screenshotPath });
        await testInfo.attach('全幅タイトルと保存再開操作', { path: screenshotPath, contentType: 'image/png' });
        if (process.env.CARDBOARD_REVIEW_ARTIFACT_DIR) {
            const artifactDir = path.resolve(process.env.CARDBOARD_REVIEW_ARTIFACT_DIR);
            await fs.mkdir(artifactDir, { recursive: true });
            await fs.writeFile(path.join(artifactDir, `title-${viewport.name}.png`), screenshot);
        }

        const readSaves = () => page.evaluate(() =>
            ['savedGame', 'savedGameV1', 'savedGameHistoryV1'].map(key => localStorage.getItem(key)));
        const saves = await readSaves();
        await page.locator('#localSaveGeneration').selectOption('1');
        await expect(page.locator('#btnDeleteSave')).toHaveAccessibleName('保存データを全削除（最新とすべての履歴）');
        await page.locator('#btnDeleteSave').click();
        await expect(page.locator('#confirmModal')).toBeVisible();
        await expect(page.locator('#confirmMessage')).toContainText('最新の保存と過去の履歴がすべて消えます');
        await expect(page.locator('#confirmOkBtn')).toHaveText('保存と履歴を削除');
        await expect(page.locator('#confirmOkBtn')).toHaveCSS('background-color', 'rgb(170, 41, 64)');
        await page.screenshot({ path: testInfo.outputPath(`delete-save-${viewport.name}.png`), scale: 'css' });
        await expect(page.locator('#confirmCancelBtn')).toBeFocused();
        await page.locator('#confirmCancelBtn').click();
        await expect(page.locator('#confirmModal')).toBeHidden();
        await page.locator('[data-ui-action="startQuickCpuGame"]').click();
        await expect(page.locator('#confirmMessage')).toContainText('新しい対戦が自動保存されます');
        await expect(page.locator('#confirmMessage')).toContainText('最新の保存（2人対戦・1ターン目）を上書き');
        await expect(page.locator('#confirmOkBtn')).toHaveText('上書きして開始');
        await expect(page.locator('#confirmOkBtn')).toHaveCSS('background-color', 'rgb(255, 221, 141)');
        await expect(page.locator('#confirmCancelBtn')).toBeFocused();
        await page.screenshot({ path: testInfo.outputPath(`resume-warning-${viewport.name}.png`), scale: 'css' });
        await page.locator('#confirmCancelBtn').click();
        await expect(page.locator('#confirmModal')).toBeHidden();
        await expect(page.locator('#localSaveGeneration')).toHaveValue('1');
        expect(await readSaves()).toEqual(saves);
        await page.locator('#btnResume').click();
        await expect(page.locator('#gameScreen')).toBeVisible();
        await expect(page.locator('#titleScreen')).toBeHidden();
        for (const id of ['cardboardExit', 'plazaExit']) {
            await expect(page.locator('#' + id)).toHaveText('中断・終了');
            await expect(page.locator('#' + id)).toHaveAttribute('aria-description', /保存して中断.*全削除/);
        }
    });
}

test('横持ちの夕暮れタイトルは中断対局の操作をバナー上に保つ', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(() => {
        localStorage.setItem('machikoroDesignTheme', 'plaza');
        localStorage.setItem('machikoroTutorialEnabled', 'false');
    });
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
    await page.goto('/');
    await page.evaluate(() => {
        pwaInstallDismiss();
        startGameNow(2, Array.from({ length: 2 }, (_, index) => ({ type: 'human', name: `街${index + 1}` })));
        cancelCpuSchedule('title-landscape-save-fixture');
        GameRuntimeState.runtime.setCpuPlayers([null, null]);
        acceptHotseatHandoff();
        saveGameState();
        GameRuntimeState.runtime.snapshot().game.players[0].coins += 1;
        saveGameState();
    });
    await page.reload();
    await expect(page.locator('#resumeSection')).toBeVisible();
    await page.evaluate(() => {
        document.body.classList.add('pwa-banner-open');
        document.getElementById('pwaInstallBanner').style.display = 'block';
    });
    const layout = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const title = document.getElementById('titleScreen').getBoundingClientRect();
        const banner = rect('#pwaInstallBanner');
        const resume = rect('#btnResume');
        const remove = rect('#btnDeleteSave');
        return {
            titleBottom: title.bottom,
            bannerTop: banner.top,
            controlsBottom: Math.max(resume.bottom, remove.bottom),
            resumeHeight: resume.height,
            removeHeight: remove.height,
            columns: getComputedStyle(document.getElementById('resumeSection')).gridTemplateColumns,
        };
    });
    expect(layout.columns.split(' ').length, JSON.stringify(layout)).toBe(2);
    expect(layout.resumeHeight).toBeGreaterThanOrEqual(44);
    expect(layout.removeHeight).toBeGreaterThanOrEqual(44);
    expect(layout.controlsBottom, JSON.stringify(layout)).toBeLessThanOrEqual(Math.min(layout.titleBottom, layout.bannerTop));
});

test('長いオンライン再接続情報でもボタン列とタイトル幅を保つ', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
    await page.goto('/');
    await page.evaluate(() => {
        const section = document.getElementById('onlineResumeSection');
        section.style.display = 'block';
        document.getElementById('onlineResumeDescription').textContent =
            `🌐 ${'オンライン参加者'.repeat(4)} として ROOM-ABCDEFGHIJKLMNOPQRST に再接続できます`;
    });
    await expect(page.getByRole('region', { name: '中断したオンライン対局' })).toBeVisible();
    const buttons = page.locator('.online-resume-actions button');
    await expect(buttons).toHaveCount(2);
    await expect(buttons.first()).toHaveCSS('white-space', 'nowrap');
    const layout = await page.evaluate(() => {
        const description = document.getElementById('onlineResumeDescription').getBoundingClientRect();
        const reconnect = document.querySelector('[data-ui-action="reconnectOnline"]').getBoundingClientRect();
        const remove = document.querySelector('[data-ui-action="deleteOnlineSession"]').getBoundingClientRect();
        return { width: document.documentElement.scrollWidth, description, reconnect, remove };
    });
    expect(layout.width).toBeLessThanOrEqual(320);
    expect(layout.description.width).toBeLessThan(300);
    expect(layout.reconnect.top).toBe(layout.remove.top);
    expect(layout.reconnect.height).toBeGreaterThanOrEqual(44);
    expect(layout.remove.height).toBeGreaterThanOrEqual(44);
});

test('保存再開の手番名が長くてもタイトル幅を押し広げない', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
    await page.goto('/');
    await page.evaluate(() => {
        startGameNow(2, [{ type: 'human', name: 'PlayerNameWithoutSpaces'.repeat(5) },
            { type: 'human', name: '相手' }]);
        GameRuntimeState.runtime.setCpuPlayers([null, null]);
        GameRuntimeState.runtime.snapshot().game.currentPlayerIndex = 0;
        setTutorialEnabled(false);
        acceptHotseatHandoff();
        saveGameState();
    });
    await page.reload();
    await expect(page.locator('#resumeSection')).toBeVisible();
    await expect(page.locator('#localResumeMarketDetails')).toContainText('手番');
    await expect(page.locator('#localResumeMarketDetails')).toContainText('PlayerNameWithoutSpaces');
    const layout = await page.evaluate(() => {
        const details = document.getElementById('localResumeMarketDetails');
        const bounds = details.getBoundingClientRect();
        return { documentWidth: document.documentElement.scrollWidth,
            contentWidth: details.clientWidth, contentScrollWidth: details.scrollWidth,
            right: bounds.right, viewport: innerWidth };
    });
    expect(layout.documentWidth).toBeLessThanOrEqual(320);
    expect(layout.right).toBeLessThanOrEqual(320);
    expect(layout.contentScrollWidth).toBeLessThanOrEqual(layout.contentWidth + 1);
});

test('高コントラスト時のPWA更新通知は黒地白枠で読める', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/');
    await page.evaluate(() => {
        document.body.classList.add('accessibility-high-contrast');
        document.getElementById('pwaUpdateBanner').style.display = 'block';
    });
    const banner = page.locator('#pwaUpdateBanner');
    await expect(banner).toBeVisible();
    await expect(banner).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(banner).toHaveCSS('border-top-color', 'rgb(255, 255, 255)');
    await expect(banner.locator('.pwa-banner-text')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(banner.locator('.pwa-banner-btn')).toHaveCSS('background-color', 'rgb(255, 230, 109)');
    await expect(banner.locator('.pwa-banner-dismiss')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
});

test('CPU再準備中の再開ボタンは状態を伝えReduced Motionで回転を止める', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        document.getElementById('resumeSection').style.display = 'flex';
        const button = document.getElementById('btnResume');
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        button.textContent = '対戦相手を準備中…';
    });
    const button = page.locator('#btnResume');
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(button).toContainText('対戦相手を準備中…');
    await expect(button).toHaveCSS('align-items', 'center');
    await expect(button).toHaveCSS('justify-content', 'center');
    const standardAnimation = await button.evaluate(element => getComputedStyle(element, '::after').animationName);
    expect(standardAnimation).toBe('resumeStatusSpin');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const animation = await button.evaluate(element => getComputedStyle(element, '::after').animationName);
    expect(animation).toBe('none');
});

test('設定で有効にしたBGMは操作後に再開し音量ゼロで止まる', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('https://pagead2.googlesyndication.com/**', route => route.abort());
    await page.goto('/');
    const state = () => page.evaluate(() => ({ enabled: musicRequested, playing: Boolean(musicTrack) }));
    expect(await state()).toEqual({ enabled: false, playing: false });
    await page.locator('#tabTournament').click();
    await page.locator('.accessibility-settings summary').click();
    await page.locator('#musicEnabled').check();
    await expect.poll(state).toEqual({ enabled: true, playing: true });
    await page.reload();
    expect(await state()).toEqual({ enabled: true, playing: false });
    await page.locator('#tabTournament').click();
    await expect.poll(state).toEqual({ enabled: true, playing: true });
    await page.locator('.accessibility-settings summary').click();
    await page.locator('#soundVolume').press('Home');
    await expect.poll(state).toEqual({ enabled: true, playing: false });
});

test('削除できなかった複製だけでは再開を案内せず、再読み込み後も全削除をやり直せる', {
    tag: ['@pr-browser', '@mobile-a11y'],
}, async ({ page }) => {
    await openTitleWithSaveHistory(page, { width: 320, height: 568 });
    const retry = page.getByRole('button', { name: '保存データの全削除を再試行' });
    await expect(page.locator('#localSaveRemovalRetry')).toBeHidden();
    await page.evaluate(() => {
        localStorage.setItem('savedGameV1', localStorage.getItem('savedGame'));
        const removeItem = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function (key) {
            if (key === 'savedGameV1') throw new Error('blocked');
            return removeItem.call(this, key);
        };
    });
    await page.locator('#btnDeleteSave').click();
    await page.locator('#confirmOkBtn').click();
    await expect(page.locator('#resumeSection')).toBeHidden();
    await expect(page.locator('#noticeToastMessage')).toContainText('再開できる対戦は見つかりません');
    await expect(retry).toBeVisible();
    await page.reload();
    await expect(page.locator('#resumeSection')).toBeHidden();
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(page.locator('#confirmOkBtn')).toHaveText('保存と履歴を削除');
    await page.locator('#confirmOkBtn').click();
    await expect(page.locator('#localSaveRemovalRetry')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('savedGameV1'))).toBeNull();
});

test('同じ端末の対戦はCPU席の設定だけを切り替え、削除後は通常の開始確認に戻る', {
    tag: ['@pr-browser', '@mobile-a11y'],
}, async ({ page }, testInfo) => {
    await openTitleWithSaveHistory(page, { width: 320, height: 568 });
    await page.locator('#btnDeleteSave').click();
    const ok = page.locator('#confirmOkBtn');
    const cancel = page.locator('#confirmCancelBtn');
    await expect(ok).toHaveText('保存と履歴を削除');
    await ok.click();
    await expect(page.locator('#resumeSection')).toBeHidden();
    expect(await page.evaluate(() =>
        ['savedGame', 'savedGameV1', 'savedGameHistoryV1'].every(key => localStorage.getItem(key) === null))).toBe(true);
    await page.locator('#customGameSetup > summary').click();
    const second = page.locator('[data-ui-change="localPlayerType"][data-player-index="1"]');
    await page.locator('[data-ui-change="localPlayerType"][data-player-index="0"]').selectOption('human');
    await second.selectOption('normal');
    await expect(page.locator('#localCpuSpeedSettings')).toBeVisible();
    await expect(page.locator('#playerSettings .player-setting-cpu-label')).toContainText('CPU（普通）');
    await expect(page.locator('#playerSettings .player-setting-note')).toHaveCount(0);
    await second.selectOption('human');
    await expect(page.locator('#localCpuSpeedSettings')).toBeHidden();
    await expect(page.locator('#playerSettings .player-setting-cpu-label, #playerSettings .player-setting-note')).toHaveCount(0);
    const start = page.locator('#btnStart');
    await start.click();
    await expect(page.locator('#confirmMessage')).not.toContainText(/CPU|AI|標準設定|上書き/);
    await expect(ok).toHaveText('この設定で開始');
    await expect(ok).toHaveCSS('background-color', 'rgb(40, 101, 75)');
    await expect(cancel).toBeFocused();
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('start-human-320.png'), scale: 'css' });
    await cancel.click();
    await expect(start).toBeFocused();
    await expect(page.locator('#gameScreen')).toBeHidden();
    await start.click();
    await ok.click();
    await expect(page.locator('#gameScreen')).toBeVisible();
});

test('横持ち10人戦の開始確認は上書き警告を最初から全文表示する', {
    tag: ['@pr-browser', '@mobile-a11y'],
}, async ({ page, browserName }, testInfo) => {
    await openTitleWithSaveHistory(page, { width: 844, height: 390 });
    const readSaves = () => page.evaluate(() =>
        ['savedGame', 'savedGameV1', 'savedGameHistoryV1'].map(key => localStorage.getItem(key)));
    const saves = await readSaves();
    await page.locator('#localSaveGeneration').selectOption('1');
    await page.locator('#customGameSetup > summary').click();
    const increase = page.locator('[data-ui-action="changeCount"][data-delta="1"][aria-controls="playerCount"]');
    for (let count = 2; count < 10; count++) await increase.click();
    await expect(page.locator('#playerCount')).toHaveText('10人');
    for (let index = 0; index < 10; index++) {
        await page.locator(`[data-ui-change="localPlayerType"][data-player-index="${index}"]`).selectOption('human');
        await page.locator(`[data-ui-input="localPlayerName"][data-player-index="${index}"]`).fill(`なかよし商店街の仲間${index + 1}`);
    }
    await page.evaluate(() => document.body.classList.add('accessibility-large-text'));
    const start = page.locator('#btnStart');
    const modal = page.locator('#confirmModal');
    const message = page.locator('#confirmMessage');
    const cancel = page.locator('#confirmCancelBtn');
    const ok = page.locator('#confirmOkBtn');
    const warning = '新しい対戦が自動保存されます。中断した対戦は履歴からも消えることがあります。';
    await start.focus();
    await page.keyboard.press('Enter');
    await expect(modal).toBeVisible();
    await expect(message).toContainText('人数: 10人');
    await expect(message).toContainText('10. なかよし商店街の仲間10');
    await expect(message).not.toContainText(/CPU|AI|標準設定/);
    await expect(message).toContainText('最新の保存（2人対戦・1ターン目）を上書き');
    await expect(ok).toHaveText('上書きして開始');
    await expect(ok).toBeInViewport({ ratio: 1 });
    await expect(modal).toHaveAccessibleName(new RegExp(warning));
    await expect(page.locator('#titleScreen')).toHaveJSProperty('inert', true);
    const fullText = (await message.innerText()).replace(/\s+/g, ' ').trim();
    await expect(modal).toHaveAccessibleName(fullText);
    if (browserName === 'chromium') {
        const ax = await page.context().newCDPSession(page);
        const { nodes } = await ax.send('Accessibility.getFullAXTree');
        const dialogs = nodes.filter(node => !node.ignored && node.role?.value === 'dialog');
        expect(dialogs.map(node => node.name.value.replace(/\s+/g, ' ').trim())).toEqual([fullText]);
        const buttons = nodes.filter(node => !node.ignored && node.role?.value === 'button');
        expect(buttons.map(node => node.name.value)).toEqual(['キャンセル', '上書きして開始']);
        expect(buttons[0].properties.some(p => p.name === 'focused' && p.value.value === true)).toBe(true);
        await expect(modal.getByRole('button')).toHaveCount(2);
    }
    await expect(cancel).toBeFocused();
    const measureWarning = () => message.evaluate((el, text) => {
        const node = el.firstChild;
        const offset = node.textContent.indexOf(text);
        if (offset < 0) throw new Error('上書き警告が見つかりません');
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + text.length);
        const limits = [0, 0, innerWidth, innerHeight];
        for (let parent = el; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            if (style.overflowY === 'visible' && style.overflowX === 'visible') continue;
            const rect = parent.getBoundingClientRect();
            const x = rect.left + parent.clientLeft;
            const y = rect.top + parent.clientTop;
            limits[0] = Math.max(limits[0], x);
            limits[1] = Math.max(limits[1], y);
            limits[2] = Math.min(limits[2], x + parent.clientWidth);
            limits[3] = Math.min(limits[3], y + parent.clientHeight);
        }
        const [left, top, right, bottom] = limits;
        const rows = Array.from(range.getClientRects(), rect => [rect.left, rect.top, rect.right, rect.bottom]);
        return {
            limits, rows,
            visible: rows.length > 0 && rows.every(([x1, y1, x2, y2]) =>
                x1 >= left - 1 && y1 >= top - 1 && x2 <= right + 1 && y2 <= bottom + 1),
        };
    }, warning);
    const initial = await measureWarning();
    await page.screenshot({ path: testInfo.outputPath('start-warning-landscape.png'), scale: 'css' });
    expect(initial.visible, JSON.stringify(initial)).toBe(true);
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Tab');
    await expect(ok).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(message).toBeFocused();
    await page.keyboard.press('End');
    await expect.poll(() => message.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect(cancel).toBeInViewport({ ratio: 1 });
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(viewport);
        await expect(modal).toHaveAccessibleName(fullText);
        await expect(ok).toBeInViewport({ ratio: 1 });
        expect(await message.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await expect(cancel).toBeInViewport({ ratio: 1 });
        await expect.poll(() => modal.evaluate(el => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(start).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cancel).toBeFocused();
    expect((await measureWarning()).visible).toBe(true);
    await cancel.click();
    await expect(modal).toBeHidden();
    await expect(start).toBeFocused();
    await expect(page.locator('#titleScreen')).toHaveJSProperty('inert', false);
    await expect(page.locator('#localSaveGeneration')).toHaveValue('1');
    await page.locator('[data-ui-action="startQuickCpuGame"]').click();
    await expect(cancel).toBeFocused();
    await expect(message).toHaveJSProperty('tabIndex', -1);
    await cancel.click();
    expect(await readSaves()).toEqual(saves);
});

test('開始確認を開いたまま回転しても長文だけにTabで移動できる', {
    tag: ['@pr-browser', '@mobile-a11y'],
}, async ({ page }) => {
    const portrait = { width: 390, height: 844 };
    await openTitleWithSaveHistory(page, portrait);
    await page.locator('#customGameSetup > summary').click();
    // The shorter two-seat summary fits both ways. Use a long list to exercise
    // the transition between scrollable and non-scrollable text on rotation.
    const increase = page.locator('[data-ui-action="changeCount"][data-delta="1"][aria-controls="playerCount"]');
    for (let count = 2; count < 7; count++) await increase.click();
    await expect(page.locator('#playerCount')).toHaveText('7人');
    await page.locator('#btnStart').click();
    const message = page.locator('#confirmMessage');
    const cancel = page.locator('#confirmCancelBtn');
    const overflows = () => message.evaluate(el => el.scrollHeight > el.clientHeight);
    await expect(cancel).toBeFocused();
    await expect.poll(overflows).toBe(false);
    await expect(message).toHaveJSProperty('tabIndex', -1);

    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(overflows).toBe(true);
    await expect(message).toHaveJSProperty('tabIndex', 0);
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(message).toBeFocused();
    await page.keyboard.press('End');
    await expect.poll(() => message.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(message).toBeFocused();

    await page.setViewportSize(portrait);
    await expect.poll(overflows).toBe(false);
    await expect(message).toHaveJSProperty('tabIndex', -1);
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#confirmOkBtn')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#confirmModal')).toBeHidden();
    await expect(page.locator('#resumeSection')).toBeVisible();
});

for (const design of ['cardboard', 'sunset', 'plaza', 'classic']) {
    test(`初回の3入口は追加案内があっても押せて、設定とオンラインの選択先にフォーカスが移る ${design}`,
        { tag: '@pr-browser' }, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.addInitScript(theme => localStorage.setItem('machikoroDesignTheme', theme), design);
        await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('data-design', design);
        const modes = page.locator('#homePlayModes');
        await expect(modes.locator('button strong')).toHaveText(['ひとり', '同じ端末', 'オンライン']);
        await expect(modes.locator('.home-save-note')).toBeHidden();
        await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true })));
        await expect(page.locator('#pwaInstallBanner')).toBeVisible();
        const targets = () => modes.evaluate(group => {
            const banner = document.getElementById('pwaInstallBanner').getBoundingClientRect();
            const title = document.getElementById('titleScreen');
            const bottom = Math.min(banner.top, title.getBoundingClientRect().bottom, innerHeight);
            const problems = [];
            if (title.scrollTop || scrollY) problems.push('初期位置から移動');
            if (document.documentElement.scrollWidth > innerWidth + 1 || title.scrollWidth > title.clientWidth + 1) problems.push('横にはみ出し');
            for (const button of [...group.querySelectorAll('button'), document.querySelector('.title-header .rules-btn')]) {
                const box = button.getBoundingClientRect();
                const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
                if (box.height < 44 || box.top < 0 || box.bottom > bottom || box.left < 0 || box.right > innerWidth ||
                    button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1 ||
                    !button.contains(hit)) problems.push({ name: button.innerText, rect: box.toJSON(), bottom });
            }
            return problems;
        });
        for (const { width, height } of VIEWPORTS) {
            await page.setViewportSize({ width, height });
            await expect.poll(targets, { message: design + ' ' + width + '×' + height }).toEqual([]);
            if (design === 'cardboard') {
                const city = page.locator('.title-header .sunset-hero img');
                await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 249, 233)');
                await expect(city).toBeVisible();
                expect(await city.evaluate(element => getComputedStyle(element).objectFit)).toBe('contain');
                await page.screenshot({ path: testInfo.outputPath(`home-install-${width}-${height}.png`), scale: 'css', animations: 'disabled' });
            }
        }
        await page.setViewportSize({ width: 320, height: 568 });
        await page.evaluate(() => document.body.classList.add('accessibility-high-contrast', 'accessibility-large-text'));
        await expect.poll(targets).toEqual([]);
        await page.locator('#homeOnlineEntry').press('Enter');
        await expect(page.locator('#tabOnline')).toBeFocused();
        await expect(page.locator('#tabContentOnline')).toBeVisible();
        await page.locator('#tabLocal').click();
        await page.locator('.shared-local-action').press('Enter');
        await expect(page.locator('#customGameSetup')).toHaveJSProperty('open', true);
        await expect(page.locator('#customGameSetup > summary')).toBeFocused();
        await expect(page.locator('#pwaInstallBanner')).toBeVisible();
    });
}
