const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');

// Headed WebKit currently supplies observable mobile
// frames; headless equivalence is unresolved. Run with an X display (e.g. Xvfb).
// Inherit the mobile project's DPR/touch settings. Only fixture state and random
// inputs are controlled; rules, real CPU decisions, scheduling and clocks run.
test.use({ headless: false, serviceWorkers: 'block', video: 'off',
    trace: { mode: 'retain-on-failure', screenshots: false, snapshots: false, sources: true } });

for (const dense of [false, true]) {
for (const viewport of [{ width: 844, height: 390 }, { width: 320, height: 568 }]) {
test(`標準CPUの一括結果は7収支routeを手番内に完走する ${viewport.width}px${dense ? ' 終盤' : ''}`, async ({ page, headless }, testInfo) => {
    expect(headless).toBe(false);
    testInfo.annotations.push({ type: 'browser-display', description: 'headed-xvfb' });
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => localStorage.setItem('machikoroDesignTheme', 'cardboard'));
    await page.route('https://pagead2.googlesyndication.com/**', route => route.fulfill({ status: 200, body: '' }));
    await page.goto('/');
    await page.evaluate(dense => {
        startGameNow(4, Array.from({ length: 4 }, (_, index) => ({ type: 'cpu', difficulty: 'weak', name: `街${index + 1}` })));
        cancelCpuSchedule('cpu-results-fixture');
        GameSetupState.runtime.setCpuSpeed(1500);
        const speed = document.getElementById('cpuSpeed');
        speed.value = '1500';
        const runtime = GameRuntimeState.runtime.snapshot();
        const game = runtime.game;
        game.currentPlayerIndex = 0;
        game.players.forEach((player, index) => {
            player.name = `街${index + 1}`;
            player.cards = ['コーン畑', 'パン屋', 'カフェ'].map(name => createCardByName(name));
            if (dense) {
                // Grow the visible collection without adding any die-3 effect:
                // the same seven real routes must still resolve and finish.
                const quiet = CARDS.filter(card => !card.diceNums.includes(3));
                player.cards.push(...quiet.map(card => createCardByName(card.name)));
                for (const card of quiet) SHOP_STOCK[card.name]--;
                if (index === 0) {
                    // Two incoming corn coins plus the bakery balance the
                    // three café payments: show an actual zero net as well.
                    player.cards.push(createCardByName('コーン畑'));
                    SHOP_STOCK['コーン畑']--;
                }
            }
            player.coins = 30;
            Object.keys(player.landmarks).forEach(name => { player.landmarks[name] = false; });
            SHOP_STOCK['コーン畑']--;
            SHOP_STOCK['カフェ']--;
        });
        game.log = [];
        game.addLog(LOG_TYPES.SYSTEM, `👤 ${game.currentPlayer().name}のターン`);
        setTutorialEnabled(false);
        render();
        // The browser's dice source uses crypto, with Math.random only as its
        // fallback. Control that input without replacing actions or scheduling.
        const nativeRandomValues = crypto.getRandomValues.bind(crypto);
        let diceRngCalls = 0;
        crypto.getRandomValues = buffer => {
            if (buffer instanceof Uint8Array && buffer.length === 1) {
                diceRngCalls++;
                buffer[0] = 2; // (2 % 6) + 1 = 3; no station or reroll landmark.
                return buffer;
            }
            return nativeRandomValues(buffer);
        };
        Math.random = () => 0.4; // Reproducible weak CPU tie-breaking.
        window.cpuResultsDiceCalls = () => diceRngCalls;
        const initialTurn = game.turnCount;
        const initialActor = game.currentPlayerIndex;
        const trace = window.cpuEventTimeline = { startedAt: performance.now(), initialTurn, initialActor,
            cpuSpeed: 1500, cpuDifficulties: runtime.cpuPlayers.map(cpu => cpu?.difficulty), events: [] };
        let rollRecorded = false, turnRecorded = false;
        const added = new WeakSet(), removed = new WeakSet();
        const sampledTransfers = [];
        const stopAtTurnChange = () => {
            const current = GameRuntimeState.runtime.snapshot().game;
            if (turnRecorded) return true;
            if (current.turnCount === initialTurn && current.currentPlayerIndex === initialActor) return false;
            turnRecorded = true;
            trace.events.push({ kind: 'turn-change', at: performance.now() - trace.startedAt,
                turn: current.turnCount, actor: current.currentPlayerIndex });
            trace.final = { turn: current.turnCount, actor: current.currentPlayerIndex,
                phase: current.phase, log: JSON.parse(JSON.stringify(current.log)) };
            trace.snapshot = GameSnapshot.serializeUndoState(current, SHOP_STOCK, Number.MAX_SAFE_INTEGER);
            trace.diceRngCalls = diceRngCalls;
            observer.disconnect();
            cancelCpuSchedule('cpu-results-one-turn-complete');
            return true;
        };
        const record = (kind, data = {}) => {
            if (stopAtTurnChange()) return;
            trace.events.push({ kind, at: performance.now() - trace.startedAt, ...data });
        };
        const inspect = () => {
            const game = GameRuntimeState.runtime.snapshot().game;
            if (!rollRecorded && game.lastDiceResult === 3) {
                rollRecorded = true;
                const events = UiTurnEvents.project(game.log, { players: game.players, logTypes: LOG_TYPES, turnPlayerIndex: initialActor,
                    cardNames: CARDS.map(card => card.name), landmarkNames: Player.landmarkNames(), maxActivations: 1000 });
                trace.resolvedGroups = [...new Set(events.activations.filter(event => event.facility)
                    .map(event => `${game.players[event.owner ?? event.to ?? event.from]?.name}/${event.subject}`))].sort();
                record('resolved-roll', { phase: game.phase, dice: game.lastDiceResult });
            }
            stopAtTurnChange();
        };
        const actorNodes = node => node.nodeType === Node.ELEMENT_NODE
            ? [node, ...node.querySelectorAll('.cardboard-activation-tag, .cardboard-transfer')]
                .filter(element => element.matches('.cardboard-activation-tag, .cardboard-transfer')) : [];
        const observer = new MutationObserver(records => {
            if (stopAtTurnChange()) return;
            for (const mutation of records) {
                for (const node of mutation.addedNodes) for (const element of actorNodes(node)) {
                    if (added.has(element)) continue;
                    added.add(element);
                    if (element.matches('.cardboard-activation-tag')) {
                        record('tag-start', { name: element.querySelector('strong')?.textContent, text: element.textContent });
                    } else {
                        const animation = element.getAnimations()[0];
                        const timing = animation?.effect?.getTiming();
                        sampledTransfers.push({ element, animation });
                        const data = { owner: element.dataset.owner, name: element.dataset.facility,
                            step: element.dataset.step, route: element.dataset.route,
                            from: element.dataset.from, to: element.dataset.to,
                            amount: Number(element.dataset.amount), mode: element.dataset.mode, routeLabelDisplay: getComputedStyle(element, '::after').display,
                            subjects: JSON.parse(element.dataset.subjects || '[]'), text: element.textContent };
                        const layer = element.closest('.cardboard-transfers');
                        record('transfer-created', { ...data, geometryMs: Number(layer?.dataset.netGeometryMs),
                            plannerMs: Number(layer?.dataset.netPlannerMs), delay: timing?.delay, duration: timing?.duration,
                            startTime: animation?.startTime, documentTime: document.timeline.currentTime });
                        if (animation) {
                            animation.finished.then(() => record('transfer-finished', data))
                                .catch(() => record('transfer-cancelled', { ...data, currentTime: animation.currentTime }));
                        }
                    }
                }
                for (const node of mutation.removedNodes) for (const element of actorNodes(node)) {
                    if (removed.has(element)) continue;
                    removed.add(element);
                    record(element.matches('.cardboard-activation-tag') ? 'tag-end' : 'transfer-removed',
                        { name: element.dataset.facility || element.querySelector('strong')?.textContent,
                            owner: element.dataset.owner, text: element.textContent });
                }
            }
            inspect();
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        window.stopCpuEventObservation = () => observer.disconnect();
        trace.geometry = [];
        trace.sampleTimings = [];
        {
            let previousSampleStart = null;
            const sample = () => {
                if (stopAtTurnChange()) return;
                const sampleStart = performance.now();
                const intervalMs = previousSampleStart === null ? null : sampleStart - previousSampleStart;
                previousSampleStart = sampleStart;
                // Cache only within this frame: animations and layout may move
                // every element before the next requestAnimationFrame.
                const rects = new Map();
                const readRect = element => {
                    if (!rects.has(element)) rects.set(element, element.getBoundingClientRect().toJSON());
                    return rects.get(element);
                };
                let geometryRecorded = false;
                const actors = sampledTransfers.filter(({ element }) => element.isConnected).map(({ element, animation }) => {
                    return { from: element.dataset.from, to: element.dataset.to,
                        time: Number(animation?.currentTime), startTime: animation?.startTime, state: animation?.playState,
                        opacity: Number(getComputedStyle(element).opacity),
                        rect: readRect(element) };
                }).filter(actor => actor.state === 'running' && actor.time >= 60 && actor.time < 540);
                if (actors.length && trace.geometry.length < 120) {
                    const labels = [...document.querySelectorAll('.cardboard-owner-label')].map(label => ({
                        owner: label.dataset.playerIndex, rect: readRect(label) }));
                    const labelOverlaps = actors.flatMap(actor => labels.flatMap(label => {
                        const a = actor.rect, b = label.rect;
                        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
                            ? [{ route: [actor.from, actor.to], owner: label.owner }] : [];
                    }));
                    const badgeElements = [...document.querySelectorAll('.cardboard-owner-net')];
                    const protectedElements = [...document.querySelectorAll('.cardboard-owner-label, .cardboard-card, .cardboard-landmark, #cardboardCenter, #cardboardControls, #cardboardCameraTools, #cardboardRoster, #cardboardViewHint')];
                    const protectedRects = protectedElements.map(element => ({
                        obstacle: element.id || element.className, rect: readRect(element) }));
                    const layer = document.querySelector('.cardboard-transfers');
                    const badges = badgeElements.map(badge => {
                        const rect = readRect(badge);
                        const range = document.createRange();
                        range.selectNodeContents(badge);
                        const textRect = range.getBoundingClientRect();
                        const style = getComputedStyle(badge);
                        const clip = readRect(badge.closest('.cardboard-transfers'));
                        return { owner: Number(badge.dataset.playerIndex), net: Number(badge.dataset.net),
                            text: badge.textContent, ownerAnchor: badge.dataset.ownerAnchor || 'board',
                            scrollWidth: badge.scrollWidth, clientWidth: badge.clientWidth,
                            rect, aria: badge.getAttribute('aria-label'),
                            visible: Number(style.opacity) > 0.5 && style.visibility === 'visible' && rect.width > 0 && rect.height > 0,
                            textContained: textRect.left >= rect.left && textRect.right <= rect.right &&
                                textRect.top >= rect.top && textRect.bottom <= rect.bottom,
                            insideClip: rect.left >= clip.left && rect.right <= clip.right && rect.top >= clip.top && rect.bottom <= clip.bottom };
                    });
                    const collides = (a, b) => a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 &&
                        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
                    const badgeOverlaps = badges.flatMap((badge, index) => [
                        ...badges.slice(index + 1).filter(other => collides(badge.rect, other.rect)).map(other => ({ owner: badge.owner, otherOwner: other.owner })),
                        ...protectedRects.filter(element => collides(badge.rect, element.rect))
                            .map(element => ({ owner: badge.owner, obstacle: element.obstacle })),
                    ]);
                    const labelRects = labels.map(label => ({ ...label, owner: Number(label.owner) }));
                    const hudRects = [...document.querySelectorAll('.cardboard-roster-seat')].map(seat => {
                        const name = seat.querySelector('.cardboard-roster-name');
                        return { owner: Number(seat.dataset.cardboardPlayerIndex), rect: readRect(seat),
                            name: name?.textContent?.trim() };
                    });
                    const badgeOwners = badges.every(badge => {
                        const distance = label => Math.hypot((badge.rect.left + badge.rect.right) / 2 - (label.rect.left + label.rect.right) / 2,
                            (badge.rect.top + badge.rect.bottom) / 2 - (label.rect.top + label.rect.bottom) / 2);
                        const anchors = badge.ownerAnchor === 'roster' ? hudRects : labelRects;
                        const own = anchors.find(label => label.owner === badge.owner);
                        if (badge.ownerAnchor === 'roster' && (!own?.name || !badge.text.startsWith(`${own.name} `))) return false;
                        return own && anchors.every(label => distance(own) <= distance(label));
                    });
                    // Preserve the exact pure-planner input once per geometry
                    // change so an unplaced result can be reproduced off-browser.
                    const plannerInput = layer?.dataset.netBadgeInput;
                    if (plannerInput && plannerInput !== trace.lastNetBadgeInput) {
                        trace.netBadgeInputs ||= [];
                        trace.netBadgeInputs.push(JSON.parse(plannerInput));
                        trace.lastNetBadgeInput = plannerInput;
                    }
                    const layerRect = readRect(layer);
                    const clippedRoutes = actors.filter(actor => actor.opacity > 0.5).filter(({ rect }) =>
                        rect.left < Math.max(0, layerRect.left) - 0.5 ||
                        rect.right > Math.min(innerWidth, layerRect.right) + 0.5 ||
                        rect.top < Math.max(0, layerRect.top) - 0.5 ||
                        rect.bottom > Math.min(innerHeight, layerRect.bottom) + 0.5).map(actor => [actor.from, actor.to]);
                    trace.geometry.push({ at: performance.now() - trace.startedAt, actors, labelOverlaps, badges, badgeOverlaps, badgeOwners,
                        clippedRoutes, badgeStatus: layer?.dataset.netBadges });
                    geometryRecorded = true;
                }
                const sampleEnd = performance.now();
                {
                    if (trace.sampleTimings.length === 200) trace.sampleTimings.shift();
                    trace.sampleTimings.push({ startedMs: sampleStart - trace.startedAt,
                        endedMs: sampleEnd - trace.startedAt, intervalMs,
                        durationMs: sampleEnd - sampleStart, actorCount: actors.length, geometryRecorded });
                }
                requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
        }
    }, dense);
    await page.screenshot({ path: testInfo.outputPath('cpu-events-start.png') });
    await page.evaluate(() => scheduleCPU());
    try {
        await expect.poll(() => page.evaluate(() => window.cpuEventTimeline.events.some(event => event.kind === 'transfer-created')), { timeout: 15000 }).toBe(true);
        await expect.poll(() => page.evaluate(() => window.cpuEventTimeline.geometry.length), { timeout: 15000 }).toBeGreaterThan(0);
        // Keep PNG capture outside the 600ms measurement window. Event
        // visuals have separate reviewed fixtures; every real-time movement,
        // ownership, clipping and completion assertion below stays required.
        await expect.poll(() => page.evaluate(() => window.cpuEventTimeline.events.some(event => event.kind === 'turn-change')), { timeout: 15000 }).toBe(true);
        await page.screenshot({ path: testInfo.outputPath('cpu-events-next-turn.png') });
    } finally {
        const evidence = await page.evaluate(() => {
            window.stopCpuEventObservation();
            return { ...window.cpuEventTimeline,
                diceRngCalls: window.cpuEventTimeline.diceRngCalls ?? window.cpuResultsDiceCalls() };
        });
        const file = testInfo.outputPath('cpu-events-timeline.json');
        await fs.writeFile(file, JSON.stringify(evidence, null, 2));
        await testInfo.attach('cpu-events-timeline', { path: file, contentType: 'application/json' });
        for (const name of ['start', 'next-turn']) {
            const path = testInfo.outputPath(`cpu-events-${name}.png`);
            if (await fs.stat(path).catch(() => null)) await testInfo.attach(`cpu-events-${name}`, { path, contentType: 'image/png' });
        }
        const expected = ['街2/カフェ', '街3/カフェ', '街4/カフェ',
            '街1/コーン畑', '街2/コーン畑', '街3/コーン畑', '街4/コーン畑', '街1/パン屋'].sort();
        expect(evidence.resolvedGroups, '正本の実出目3が8施設groupを解決したこと').toEqual(expected);
        const created = evidence.events.filter(event => event.kind === 'transfer-created');
        const finished = evidence.events.filter(event => event.kind === 'transfer-finished');
        const expectedRoutes = ['0>1', '0>2', '0>3', 'null>0', 'null>1', 'null>2', 'null>3'].sort();
        const routeKey = event => `${event.from}>${event.to}`;
        expect(created.map(routeKey).sort()).toEqual(expectedRoutes);
        expect(finished.map(routeKey).sort()).toEqual(expectedRoutes);
        expect(evidence.events.filter(event => event.kind === 'transfer-cancelled')).toEqual([]);
        expect(created.every(event => event.delay === 0 && event.duration === 600 && event.mode === 'parallel')).toBe(true);
        expect(created.every(event => event.routeLabelDisplay === 'none'), '飛行coinに読み取り用の経路文字を重ねない').toBe(true);
        for (const event of created) {
            expect(event.text).toBe('●');
            expect(event.amount).toBe(event.from === 'null' && event.to === '0' ? dense ? 3 : 2 : 1);
            expect(event.subjects.slice().sort()).toEqual((event.from === 'null'
                ? event.to === '0' ? ['コーン畑', 'パン屋'] : ['コーン畑'] : ['カフェ']).sort());
        }
        expect(evidence.events.filter(event => event.kind === 'turn-change')).toHaveLength(1);
        expect(evidence.snapshot).toBeTruthy();
        expect(evidence.cpuSpeed).toBe(1500);
        expect(evidence.cpuDifficulties).toEqual(['weak', 'weak', 'weak', 'weak']);
        expect(evidence.diceRngCalls).toBeGreaterThan(0);
        expect(evidence.geometry.length, '実時間が進んだrouteの矩形を採取する').toBeGreaterThan(0);
        // Coins can physically share their source. Readable owner amounts,
        // rather than the tiny coin glyphs, must remain separate and unobscured.
        for (const sample of evidence.geometry) {
            expect(sample.actors.every(actor => Number.isFinite(actor.startTime)), '描画時点で開始時計が解決している').toBe(true);
            expect(new Set(sample.actors.map(actor => actor.startTime)).size, '並列経路は同じ描画更新で開始する').toBe(1);
            expect(sample.labelOverlaps, '移動coinが所有者名を覆わない').toEqual([]);
            expect(sample.clippedRoutes, '描画中のcoinを表示領域の外に置かない').toEqual([]);
            expect(sample.badgeStatus, JSON.stringify(sample)).toBe('complete');
            expect(sample.badges.map(({ owner, net }) => ({ owner, net })).sort((a, b) => a.owner - b.owner))
                .toEqual([{ owner: 0, net: dense ? 0 : -1 }, { owner: 1, net: 2 }, { owner: 2, net: 2 }, { owner: 3, net: 2 }]);
            const expectedAmounts = [dense ? '0' : '−1', '+2', '+2', '+2'];
            expect(sample.badges.map(badge => badge.ownerAnchor)).toEqual(Array(4).fill(viewport.width === 320 ? 'roster' : 'board'));
            expect([...sample.badges].sort((a, b) => a.owner - b.owner).map(badge => badge.text)).toEqual(expectedAmounts.map((amount, index) =>
                viewport.width === 320 ? `街${index + 1} ${amount}` : amount));
            expect(sample.badges.every(badge => badge.aria === `街${badge.owner + 1}の直近に解決した収支、${badge.net < 0 ? 'マイナス' : badge.net > 0 ? 'プラス' : ''}${Math.abs(badge.net)}コイン`)).toBe(true);
            expect(sample.badges.every(badge => badge.scrollWidth <= badge.clientWidth), '全桁を札の幅内へ表示する').toBe(true);
            expect(sample.badges.every(badge => badge.visible && badge.textContained && badge.insideClip),
                `全文が可視の札と描画領域に上下左右とも収まる ${JSON.stringify(sample.badges)}`).toBe(true);
            expect(sample.badgeOwners, JSON.stringify(sample)).toBe(true);
            expect(sample.badgeOverlaps, JSON.stringify(sample)).toEqual([]);
        }
        expect([...new Set(evidence.geometry.flatMap(sample => sample.actors.filter(actor => actor.opacity > 0.5)
            .map(routeKey)))].sort(), '全7経路に実時間60〜540msの描画frameが必要').toEqual(expectedRoutes);
        for (const key of expectedRoutes) {
            const positions = evidence.geometry.flatMap(sample => sample.actors.filter(actor => routeKey(actor) === key && actor.opacity > 0.5)
                .map(actor => ({ x: actor.rect.x, y: actor.rect.y, time: actor.time })));
            expect(positions.some(first => positions.some(second => second.time > first.time &&
                Math.hypot(second.x - first.x, second.y - first.y) > 0.5)), `${key}: 静止DOMでなく異なる実frameで位置が進むこと ${JSON.stringify(positions)}`).toBe(true);
        }
        expect(evidence.events.filter(event => event.kind === 'tag-start'), '自動結果は個別captionを順次起動しない').toEqual([]);
        const changedAt = evidence.events.find(event => event.kind === 'turn-change').at;
        expect(finished.every(event => event.at < changedAt)).toBe(true);
    }
});

}
}
