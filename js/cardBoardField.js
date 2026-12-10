'use strict';
/* global queueMicrotask, GAME_PHASES, LOG_TYPES, MutationObserver, CardTableCamera, CardTableLayout, CardBoardTransfers, CardBoardActivationTags, CardBoardFeedback, UiCardBoard, UiTurnEvents, UiTurnReceipt, UiBuildMenu, UiPlayerDisplay, UiDiceDisplay, PlazaField, DesignTheme, CARDS, Player */

const CARDBOARD_ROLL_FEEDBACK_MS = 1400;

// Presentation state only: no game actions, storage, random calls or rule updates.
const CardBoardField = (() => {
    function createScrollMemory() {
        const positions = new Map();
        const selectors = ['.cardboard-cards', '.cardboard-landmarks', '.compact-market-facilities', '.cardboard-roster'];
        function capture(key, element) {
            if (!element) return;
            positions.set(key, ['', ...selectors].map(selector => {
                const target = selector ? element.querySelector(selector) : element;
                return { selector, top: target?.scrollTop || 0, left: target?.scrollLeft || 0 };
            }));
        }
        function restore(key, element) {
            const stored = positions.get(key);
            if (!stored || !element) return;
            for (const position of stored) {
                const target = position.selector ? element.querySelector(position.selector) : element;
                if (target) { target.scrollTop = position.top; target.scrollLeft = position.left; }
            }
            positions.delete(key);
        }
        return Object.freeze({ capture, restore, clear: () => positions.clear() });
    }
    const scrollMemory = createScrollMemory();
    const renderedHtml = new WeakMap();
    let facts = null;
    let initialized = false;
    let tableCamera = null;
    let tableLayout = null;
    let ownerLabelFrame = null;
    /** @type {CanvasRenderingContext2D | null} */
    let ownerLabelMeasure = null;
    let ownerLabelsInspecting = false;
    let ownerLabelsGeometry = null;
    let ownerLabelsPanels = [];
    let ownerLabelsLayer = null;
    let mounted = false;
    let actionOrigin = null;
    let statusOrigin = null;
    let connectivityOrigin = null;
    let toolbarOrigin = null;
    let guideOrigin = null;
    let selectedIndex = null;
    let focusTurnIndex = null;
    let session = null;
    let receiptSession = null;
    let resultAnnouncement = '';
    let buildAnnouncement = '';
    let revealDiceCandidateAfterMarketUpdate = false;
    let feedbackTimer = null;
    let transferFrame = null;
    let transferSequence = 0;
    let buildCueTimer = null;
    let buildCueGeneration = 0;
    let buildNoticeTimer = null;
    let buildNoticeFrame = null;
    let buildNoticeContext = null;
    let purchaseOrigin = null;
    let buildFlight = null;
    /** @type {{ left: number, top: number } | null} */
    let buildFlightScroll = null;
    let buildFlightFrame = null;
    let buildFlightAnimation = null;
    let buildFlightGeneration = 0;
    let buildCueCard = null;
    let buildCueListener = null;
    const landmarkCues = new Map();
    const additionalActivationCues = new Map();
    let pendingBuildCues = [];
    let previousChoice = null;
    let previousBuiltLandmarks = null;
    let previousBuildLog = null;
    let townIndex = null;
    let townLauncher = null;
    let restoreTownFocus = true;
    let marketHome = null;
    let marketReturnView = null;
    let portraitMarketTimer = null;
    let previousAutoMarketTurn = null;
    let previousAutoMarketActor = null;
    const isPortraitTable = () => globalThis.matchMedia('(max-width: 480px) and (orientation: portrait)').matches;
    let marketLauncher = null;
    let marketLauncherSelector = null;
    let restoreMarketFocus = true;
    let suspendedMarketDetail = null;
    let ignoredMarketCloseEvents = 0;
    let choiceInitialized = false;
    let themeFocus = null;
    const transfers = typeof CardBoardTransfers !== 'undefined' ? CardBoardTransfers.create() : null;
    let activationTags = null;
    let replayResult = null;
    /** @type {(() => boolean) | null} */
    let activeReplayGuard = null;
    const feedback = typeof CardBoardFeedback !== 'undefined' ? CardBoardFeedback.create() : null;
    const disclosureSelector = '#cardboardEventDetails, .compact-market-filter-disclosure, .compact-market-goal-disclosure, .plaza-receipt-details, .plaza-guide-disclosure, .game-action-toolbar > details';
    function closeDisclosures(except = null) {
        for (const root of [node('cardboardBoard'), node('cardboardMarketDialog')]) {
            root?.querySelectorAll(disclosureSelector).forEach(element => {
                const details = /** @type {HTMLDetailsElement} */ (element);
                if (details !== except && !details.contains?.(except)) details.open = false;
            });
        }
    }
    /** @param {string} id @returns {HTMLElement | null} */
    function node(id) { return document.getElementById(id); }
    const enabled = () => document.documentElement.dataset.design === 'cardboard';

    function arrangeCompactStatus() {
        const status = node('status');
        const actions = node('cardboardActionSlot')?.querySelector('.game-action-panel');
        const compact = mounted && !status?.classList.contains('game-winner');
        const connectivity = node('gameConnectivityPanel');
        if (compact && connectivity && actions) {
            if (!connectivityOrigin) {
                connectivityOrigin = document.createComment('cardboard-connectivity-origin');
                connectivity.parentNode.insertBefore(connectivityOrigin, connectivity);
            }
            if (connectivity.parentNode !== actions) actions.appendChild(connectivity);
            connectivity.classList.add('cardboard-docked-connectivity');
        } else if (connectivityOrigin) {
            if (connectivity) connectivityOrigin.parentNode?.insertBefore(connectivity, connectivityOrigin);
            connectivityOrigin.remove();
            connectivityOrigin = null;
            connectivity?.classList.remove('cardboard-docked-connectivity');
        }
        if (compact && status && actions) {
            if (!statusOrigin) {
                statusOrigin = document.createComment('cardboard-status-origin');
                status.parentNode.insertBefore(statusOrigin, status);
            }
            if (status.parentNode !== actions) actions.prepend(status);
            status.classList.add('cardboard-docked-status');
        } else if (statusOrigin) {
            statusOrigin.parentNode?.insertBefore(status, statusOrigin);
            statusOrigin.remove();
            statusOrigin = null;
            status?.classList.remove('cardboard-docked-status');
        }
    }

    function syncOwnerLabels() {
        if (ownerLabelFrame !== null) window.cancelAnimationFrame(ownerLabelFrame);
        ownerLabelFrame = null;
        // The action row changes height with phase, orientation and long names.
        const actions = node('cardboardActionSlot');
        const board = node('gameScreen');
        if (mounted && actions && board) {
            const actionBounds = actions.getBoundingClientRect();
            if (actionBounds.height > 0) {
                board.style.setProperty('--cardboard-receipt-bottom', `${Math.max(8, window.innerHeight - actionBounds.top + 8)}px`);
            }
        }
        updateOwnerLabels();
        positionBuildNotice(buildNoticeContext?.card);
    }

    function scheduleOwnerLabels() {
        if (ownerLabelFrame !== null) return;
        ownerLabelFrame = window.requestAnimationFrame(syncOwnerLabels);
    }

    // A side badge can identify a whole ragged collection without a panel.
    // Screen-space, axis-aligned strokes never cross a card, market or badge.
    function ownerGroupBracket(cards, label, obstacles, labels, bounds) {
        if (!cards.length) return null;
        const left = Math.min(...cards.map(rect => rect.left));
        const right = Math.max(...cards.map(rect => rect.right));
        const top = Math.min(...cards.map(rect => rect.top));
        const bottom = Math.max(...cards.map(rect => rect.bottom));
        const center = (label.left + label.right) / 2;
        const side = center < left ? -1 : center > right ? 1 : 0;
        if (!side) return null;
        const edge = side < 0 ? left : right;
        // Leave a quarter-pixel gap after the 1px stroke radius. CSS
        // positions may round to a layout unit before SVG paints.
        const x = edge + side * 2.25;
        const y = Math.max(top, Math.min((label.top + label.bottom) / 2, bottom));
        if (y < label.top || y > label.bottom) return null;
        const start = side < 0 ? label.right : label.left;
        if ((start - x) * side < 1.5 || Math.abs(start - x) > 64) return null;
        const spine = [x, top, x, bottom];
        const capTop = [x, top, edge + side * 1.25, top];
        const capBottom = [x, bottom, edge + side * 1.25, bottom];
        const connector = [start, y, x, y];
        const intersects = (segment, rect) =>
            Math.min(segment[0], segment[2]) - 1 < rect.right &&
            Math.max(segment[0], segment[2]) + 1 > rect.left &&
            Math.min(segment[1], segment[3]) - 1 < rect.bottom &&
            Math.max(segment[1], segment[3]) + 1 > rect.top;
        const segments = [spine, capTop, capBottom, connector];
        const rects = [...obstacles, ...labels];
        if (segments.some((segment, index) => rects.some(rect =>
            !(index === 3 && rect === label) && intersects(segment, rect)))) return null;
        if (segments.some(segment => Math.min(segment[0], segment[2]) - 2 < bounds.left ||
            Math.max(segment[0], segment[2]) + 2 > bounds.right ||
            Math.min(segment[1], segment[3]) - 2 < bounds.top ||
            Math.max(segment[1], segment[3]) + 2 > bounds.bottom)) return null;
        return segments;
    }

    // Keep an adjacent receipt pocket when the table has room. This is a
    // placement hint only: full names and the final all-owner collision check
    // remain authoritative. Never shrink a name or a card to make it fit.
    function ownerReceiptSpace(anchor, bounds, obstacles, otherAnchors = []) {
        const width = Math.max(36, Math.min(96, anchor.right - anchor.left));
        const height = 26;
        const overlap = (a, b) => a.left < b.right + 2 && a.right > b.left - 2 &&
            a.top < b.bottom + 2 && a.bottom > b.top - 2;
        for (const [left, top] of [[anchor.left, anchor.top - height - 4],
            [anchor.left, anchor.bottom + 4], [anchor.left - width - 4, anchor.top], [anchor.right + 4, anchor.top]]) {
            const rect = { left, top, right: left + width, bottom: top + height };
            if (rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom &&
                    !obstacles.some(obstacle => overlap(rect, obstacle)) &&
                    otherAnchors.every(other => Math.hypot((rect.left + rect.right - anchor.left - anchor.right) / 2,
                        (rect.top + rect.bottom - anchor.top - anchor.bottom) / 2) <=
                        Math.hypot((rect.left + rect.right - other.left - other.right) / 2,
                            (rect.top + rect.bottom - other.top - other.bottom) / 2))) return rect;
        }
        return null;
    }

    // Keep one receipt-height of room to competing facilities where possible:
    // a future owner's full name must not consume this owner's only pocket.
    // This ranks legal name candidates; it never relaxes collision or ownership.
    function ownerReceiptScore(anchor, bounds, obstacles, competingCards, otherAnchors = []) {
        const space = ownerReceiptSpace(anchor, bounds, obstacles, otherAnchors);
        if (!space) return -1;
        return Math.min(26, ...competingCards.map(card => Math.hypot(
            Math.max(card.left - space.right, space.left - card.right, 0),
            Math.max(card.top - space.bottom, space.top - card.bottom, 0))));
    }

    function ownerReceiptCandidateClear(anchor, bounds, obstacles, competingCards, otherAnchors, clearance) {
        return ownerReceiptScore(anchor, bounds, obstacles, competingCards, otherAnchors) >= 26 &&
            competingCards.every(card => Math.hypot(
                Math.max(card.left - anchor.right, anchor.left - card.right, 0),
                Math.max(card.top - anchor.bottom, anchor.top - card.bottom, 0)) >= anchor.bottom - anchor.top + clearance * 2);
    }

    function ownerReceiptSideCandidates(cards, width, height, bounds, gap) {
        /** @type {[number, number][]} */
        const candidates = [];
        for (const card of cards) for (const left of [card.left - width - gap, card.right + gap]) {
            for (const top of [card.top - 26, card.top + 26]) candidates.push([
                Math.max(bounds.left + gap, Math.min(left, bounds.right - gap - width)),
                Math.max(bounds.top + gap, Math.min(top, bounds.bottom - gap - height)),
            ]);
        }
        return candidates;
    }

    // WebKit stores positioned offsets on a 1/64 CSS-pixel layout grid.
    // Admit and rank the same local offsets which the name will actually use.
    /** @returns {[number, number]} */
    function snapOwnerPosition(position, origin) {
        return [origin.left + Math.round((position[0] - origin.left) * 64) / 64,
            origin.top + Math.round((position[1] - origin.top) * 64) / 64];
    }

    // Equivalent transformed edge distances may differ by floating-point noise.
    // Normalize only that noise, then break ties geometrically; collision and
    // ownership admission retain the measured card rectangles and the exact
    // snapped position which the label will use for rendering.
    function compareOwnerPlacementScores(a, b) {
        return Math.round(a.score * 1e6) - Math.round(b.score * 1e6) ||
            a.position[0] - b.position[0] || a.position[1] - b.position[1];
    }

    function updateOwnerLabels() {
        const viewport = node('cardboardTableViewport');
        const layer = node('cardboardOwnerLabels');
        if (!viewport || !layer) return;
        const panels = Array.from(node('cardboardSeats')?.querySelectorAll('.cardboard-player') || []);
        if (!enabled() || !mounted || ownerLabelsInspecting || panels.length > 4) {
            layer.replaceChildren();
            panels.forEach(panel => panel.classList.remove('cardboard-owner-labeled', 'cardboard-owner-bracketed'));
            ownerLabelsGeometry = null;
            ownerLabelsPanels = [];
            ownerLabelsLayer = null;
            return;
        }
        const bounds = viewport.getBoundingClientRect();
        const innerLeft = bounds.left + viewport.clientLeft;
        const innerTop = bounds.top + viewport.clientTop;
        const innerRight = innerLeft + viewport.clientWidth;
        const innerBottom = innerTop + viewport.clientHeight;
        const obstacles = Array.from(viewport.querySelectorAll('.cardboard-card, .cardboard-landmark, #cardboardCenter'))
            .map(element => element.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0);
        const cardGroups = panels.map(panel => ({ panel, rects: Array.from(panel.querySelectorAll('.cardboard-card'))
            .map(card => card.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0) }));
        // Read the geometry before changing the existing labels. Repeated
        // camera/layout notifications with identical inputs must not remove
        // their SVGs, toggle heading opacity or queue another table repaint.
        const rectKey = rect => [rect.left, rect.top, rect.right, rect.bottom];
        const geometry = JSON.stringify([rectKey(bounds), viewport.clientWidth, viewport.clientHeight,
            viewport.clientLeft, viewport.clientTop, viewport.scrollLeft, viewport.scrollTop,
            window.innerWidth, window.innerHeight, window.getComputedStyle(viewport).fontFamily,
            facts?.game?.players?.map(player => player.name), obstacles.map(rectKey),
            panels.map(panel => [panel.getAttribute('data-player-index'), rectKey(panel.getBoundingClientRect()),
                rectKey(panel.querySelector('.cardboard-player-heading')?.getBoundingClientRect() || bounds),
                window.getComputedStyle(panel).getPropertyValue('--cardboard-seat-accent')])]);
        if (ownerLabelsLayer === layer && ownerLabelsGeometry === geometry && layer.childNodes.length &&
                panels.length === ownerLabelsPanels.length && panels.every((panel, index) => panel === ownerLabelsPanels[index])) return;
        ownerLabelsGeometry = geometry;
        ownerLabelsPanels = panels;
        ownerLabelsLayer = layer;
        layer.style.width = `${viewport.clientWidth}px`;
        layer.style.height = `${viewport.clientHeight}px`;
        layer.style.transform = `translate(${viewport.scrollLeft}px, ${viewport.scrollTop}px)`;
        layer.replaceChildren();
        panels.forEach(panel => panel.classList.remove('cardboard-owner-labeled', 'cardboard-owner-bracketed'));
        const placed = [];
        const receiptSpaces = [];
        const bracketCandidates = [];
        const marketBounds = node('cardboardCenter')?.getBoundingClientRect();
        const preferMarketHeading = panels.length === 2 && bounds.width <= 500 && window.innerHeight >= window.innerWidth;
        const shallow = bounds.height < 340;
        // Tight portrait four-seat layouts need both the name and its receipt
        // pocket. Preserve established two-seat and landscape placement.
        const protectReceipts = panels.length === 4 && !shallow && bounds.width < 500;
        const fallbackWidth = shallow || bounds.width < 500 ? 96 : 124;
        const maximumWidth = shallow || bounds.width < 500 ? 176 : 200;
        const baseHeight = shallow ? 18 : 22;
        const gap = shallow ? 2 : 4;
        const clearance = shallow ? 1 : 3;
        layer.style.setProperty('--owner-label-height', `${baseHeight}px`);
        layer.style.setProperty('--owner-label-font', shallow ? '11px' : '12px');
        layer.style.setProperty('--owner-label-padding', shallow ? '0px' : '2px');
        if (!ownerLabelMeasure) {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1;
            ownerLabelMeasure = canvas.getContext('2d');
        }
        if (ownerLabelMeasure) ownerLabelMeasure.font = `800 ${shallow ? 11 : 12}px ${window.getComputedStyle(viewport).fontFamily}`;
        for (const panel of panels) {
            const heading = panel.querySelector('.cardboard-player-heading');
            if (!heading) continue;
            const index = Number(/** @type {HTMLElement} */ (panel).dataset.playerIndex);
            const player = facts?.game?.players?.[index];
            if (!player) continue;
            const displayName = player.name || `席${index + 1}`;
            const seatLabelText = player.name ? `席${index + 1} · ${displayName}` : displayName;
            const duplicateName = Boolean(player.name) && facts.game.players.some((other, otherIndex) => otherIndex !== index && other.name === player.name);
            const labelText = duplicateName ? seatLabelText : displayName;
            // Match the actual name rather than reserving a long empty badge.
            const preferredWidth = Math.max(44, Math.min(maximumWidth,
                Math.ceil(ownerLabelMeasure?.measureText(labelText).width || maximumWidth) + 16));
            const anchor = heading.getBoundingClientRect();
            const region = panel.getBoundingClientRect();
            let placement = null;
            // Short names can fit narrow owner gaps without shrinking text.
            // Retain the established compact fallback for longer names.
            const fullNameWidth = Math.ceil(ownerLabelMeasure?.measureText(labelText).width || maximumWidth) + 16;
            const widths = [...new Set([preferredWidth, fallbackWidth])].filter(width => width >= fullNameWidth);
            const layouts = [false, true].flatMap(inset => widths.map(width => ({ width, inset, height: baseHeight, lines: /** @type {string[] | null} */ (null) })));
            // Never use a narrow single line which would ellipsize an owner.
            // Try the familiar CPU split before balancing any other full name.
            const semanticCpu = displayName.match(/^(CPU)(（(?:弱|普通|強|最強)）)(\s*・\s*\d+)?$/);
            const cpuName = !duplicateName && labelText.match(/^(CPU（(?:弱|普通|強|最強)）)(\s*・\s*\d+)$/);
            if (cpuName && ownerLabelMeasure) {
                const lines = [cpuName[1], cpuName[2]];
                const measure = ownerLabelMeasure;
                const width = Math.max(44, Math.ceil(Math.max(...lines.map(line => measure.measureText(line).width))) + 16);
                if (width < preferredWidth) {
                    for (const inset of [false, true]) layouts.push({ width, inset, height: shallow ? 34 : 38, lines });
                }
            }
            if (ownerLabelMeasure) {
                const measure = ownerLabelMeasure;
                const segmenter = typeof Intl.Segmenter === 'function'
                    ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
                const characters = segmenter ? Array.from(segmenter.segment(labelText), part => part.segment) : Array.from(labelText);
                const candidates = [];
                if (duplicateName) candidates.push([`席${index + 1} · `, displayName]);
                let balanced = null;
                let balancedWidth = Infinity;
                for (let split = 1; !semanticCpu && split < characters.length; split++) {
                    const lines = [characters.slice(0, split).join(''), characters.slice(split).join('')];
                    const width = Math.max(...lines.map(line => measure.measureText(line).width));
                    if (width < balancedWidth) { balanced = lines; balancedWidth = width; }
                }
                if (balanced) candidates.push(balanced);
                for (const lines of candidates) {
                    const width = Math.max(44, Math.ceil(Math.max(...lines.map(line => measure.measureText(line).width))) + 16);
                    if (width > maximumWidth || lines.join('') !== labelText) continue;
                    for (const inset of [false, true]) layouts.push({ width, inset, height: shallow ? 34 : 38, lines });
                }
            }
            // At the narrowest viewport, a rotated side can leave a tall
            // pocket narrower than even the balanced two-line CPU name. Keep
            // all preceding placements, then try semantic CPU/level/seat lines
            // without reducing the font or dropping the duplicate-seat prefix.
            if (semanticCpu && ownerLabelMeasure) {
                const lines = [duplicateName ? `席${index + 1} · ` : '', ...semanticCpu.slice(1)].filter(Boolean);
                const measure = ownerLabelMeasure;
                const width = Math.max(44, Math.ceil(Math.max(...lines.map(line => measure.measureText(line).width))) + 16);
                if (lines.length >= 3 && lines.join('') === labelText && width <= maximumWidth) {
                    for (const inset of [false, true]) layouts.push({ width, inset, height: baseHeight + 16 * (lines.length - 1), lines });
                }
            }
            // Only after the existing complete-name candidates fail, a narrow
            // table may use a taller grapheme layout. Never split a known CPU
            // token, reduce its font, or shrink the actual facility cards.
            if (bounds.width <= 340 && ownerLabelMeasure && !semanticCpu) {
                const measure = ownerLabelMeasure;
                const segmenter = typeof Intl.Segmenter === 'function'
                    ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
                const characters = segmenter ? Array.from(segmenter.segment(labelText), part => part.segment) : Array.from(labelText);
                const widths = new Map();
                const textWidth = (start, end) => {
                    const key = `${start}:${end}`;
                    if (!widths.has(key)) widths.set(key, measure.measureText(characters.slice(start, end).join('')).width);
                    return widths.get(key);
                };
                for (const count of [3, 4]) {
                    if (characters.length < count) continue;
                    // Minimize the widest complete line, preserving grapheme
                    // order. Small player-name inputs bound this search.
                    const plans = Array.from({ length: count + 1 }, () => new Map());
                    plans[0].set(0, { width: 0, lines: [] });
                    for (let line = 1; line <= count; line++) {
                        for (let end = line; end <= characters.length; end++) {
                            for (let start = line - 1; start < end; start++) {
                                const previous = plans[line - 1].get(start);
                                if (!previous) continue;
                                const width = Math.max(previous.width, textWidth(start, end));
                                if (!plans[line].has(end) || width < plans[line].get(end).width) {
                                    plans[line].set(end, { width, lines: [...previous.lines, characters.slice(start, end).join('')] });
                                }
                            }
                        }
                    }
                    const plan = plans[count].get(characters.length);
                    const width = Math.max(44, Math.ceil(plan.width) + 16);
                    if (width > maximumWidth || plan.lines.join('') !== labelText) continue;
                    for (const inset of [false, true]) layouts.push({ width, inset, height: baseHeight + 16 * (count - 1), lines: plan.lines });
                }
            }
            for (const { width, inset, height, lines } of layouts) {
                // The extra receipt ranking reserves a single-line name pocket.
                // A complete multiline name can need the opposite spare edge;
                // keep its established placement before optimizing receipt space.
                const protectLayoutReceipts = protectReceipts && height === baseHeight;
                const intersects = (left, top, rect) => left < rect.right + clearance && left + width > rect.left - clearance &&
                    top < rect.bottom + clearance && top + height > rect.top - clearance;
                /** @type {[number, number][]} */
                const candidates = [
                    [anchor.left + (anchor.width - width) / 2, anchor.top + (anchor.height - height) / 2],
                    [region.left, region.top - height - 4],
                    [region.right - width, region.top - height - 4],
                    [region.left, region.bottom + 4],
                    [region.right - width, region.bottom + 4],
                    [region.left - width - 4, region.top],
                    [region.right + 4, region.top],
                ];
                for (const fraction of [0.15, 0.35, 0.5, 0.65, 0.85]) {
                    const x = region.left + region.width * fraction - width / 2;
                    const y = region.top + region.height * fraction - height / 2;
                    candidates.push(
                        [anchor.left + (anchor.width - width) * fraction, anchor.top + (anchor.height - height) * fraction],
                        [x, region.top - height - gap], [x, region.bottom + gap],
                        [region.left - width - gap, y], [region.right + gap, y],
                    );
                }
                const ownCards = cardGroups.find(group => group.panel === panel)?.rects || [];
                if (!ownCards.length) continue;
                // Panel boxes include empty cells in ragged collections. Anchor to
                // actual facility edges, so a label cannot float in that empty rim.
                for (const card of ownCards) {
                    candidates.push([card.left, card.top - height - gap], [card.right - width, card.top - height - gap],
                        [card.left, card.bottom + gap], [card.right - width, card.bottom + gap],
                        [card.left - width - gap, card.top], [card.right + gap, card.top]);
                }
                // A side name may need the adjacent receipt's height above
                // or below its usual position. Clamp only these additional
                // candidates to the same viewport margins, then apply canPlace.
                const receiptCandidates = new Set(protectLayoutReceipts ? ownerReceiptSideCandidates(ownCards, width, height,
                    { left: innerLeft, top: innerTop, right: innerRight, bottom: innerBottom }, gap) : []);
                candidates.push(...receiptCandidates);
                for (const position of candidates) {
                    const snapped = snapOwnerPosition(position, { left: innerLeft, top: innerTop });
                    position[0] = snapped[0];
                    position[1] = snapped[1];
                }
                const distance = (left, top, rect) => Math.hypot(
                    Math.max(rect.left - left - width, left - rect.right, 0),
                    Math.max(rect.top - top - height, top - rect.bottom, 0));
                const nearest = (left, top, cards) => cards.length
                    ? Math.min(...cards.map(rect => distance(left, top, rect))) : Infinity;
                const otherCards = cardGroups.filter(group => group.panel !== panel).flatMap(group => group.rects);
                const centerX = ownCards.length ? ownCards.reduce((sum, rect) => sum + rect.left + rect.width / 2, 0) / ownCards.length : anchor.left;
                const centerY = ownCards.length ? ownCards.reduce((sum, rect) => sum + rect.top + rect.height / 2, 0) / ownCards.length : anchor.top;
                const canPlace = ([left, top]) => left >= innerLeft + gap && left + width <= innerRight - gap &&
                    top >= innerTop + gap && top + height <= innerBottom - gap &&
                    !obstacles.some(rect => intersects(left, top, rect)) && !placed.some(rect => intersects(left, top, rect)) &&
                    nearest(left, top, ownCards) <= nearest(left, top, otherCards) + 0.5;
                const available = candidates.filter(canPlace);
                if (inset && !available.length) {
                    // Preserve existing placements. Only a missing label tries
                    // the viewport's spare edge, with identical collision guards.
                    /** @type {[number, number][]} */
                    const insetCandidates = candidates.map(([left, top]) => snapOwnerPosition([
                        Math.max(innerLeft + gap, Math.min(left, innerRight - gap - width)),
                        Math.max(innerTop + gap, Math.min(top, innerBottom - gap - height)),
                    ], { left: innerLeft, top: innerTop }));
                    available.push(...insetCandidates.filter(canPlace));
                }
                const score = ([left, top]) => nearest(left, top, ownCards) +
                    Math.hypot(left + width / 2 - centerX, top + height / 2 - centerY) * 0.002;
                const topEdge = Math.min(...ownCards.map(rect => rect.top));
                const bottomEdge = Math.max(...ownCards.map(rect => rect.bottom));
                const marketFacing = ([, top]) => {
                    if (!preferMarketHeading || !marketBounds) return true;
                    return centerY < marketBounds.top + marketBounds.height / 2
                        ? top >= bottomEdge
                        : top + height <= topEdge;
                };
                const ranked = available.map(position => {
                    const nameRect = { left: position[0], top: position[1], right: position[0] + width, bottom: position[1] + height };
                    return { position, score: score(position), adjustedReceipt: receiptCandidates.has(position),
                        crowdedReceipt: protectLayoutReceipts && !ownerReceiptCandidateClear(nameRect,
                            { left: innerLeft + gap, top: innerTop + gap, right: innerRight - gap, bottom: innerBottom - gap },
                            [...obstacles, ...placed, nameRect, ...receiptSpaces], otherCards, placed, clearance),
                        blocksReceipt: receiptSpaces.some(rect => intersects(position[0], position[1], rect) || protectLayoutReceipts &&
                            Math.hypot((rect.left + rect.right - nameRect.left - nameRect.right) / 2,
                                (rect.top + rect.bottom - nameRect.top - nameRect.bottom) / 2) <
                            Math.hypot((rect.left + rect.right - rect.anchor.left - rect.anchor.right) / 2,
                                (rect.top + rect.bottom - rect.anchor.top - rect.anchor.bottom) / 2)) };
                });
                // Shorter names must not make a ragged row's tail outrank a free
                // market-facing heading. Keep collision/owner-distance guards.
                const stableMultiline = protectReceipts && height > baseHeight;
                ranked.sort((a, b) => Number(a.blocksReceipt) - Number(b.blocksReceipt) || Number(a.crowdedReceipt) - Number(b.crowdedReceipt) || Number(a.adjustedReceipt) - Number(b.adjustedReceipt) || Number(marketFacing(b.position)) - Number(marketFacing(a.position)) ||
                    (stableMultiline ? compareOwnerPlacementScores(a, b) : a.score - b.score));
                if (ranked[0]) {
                    placement = { width, height, lines, position: ranked[0].position };
                    break;
                }
            }
            if (!placement) continue;
            const { width, height, lines, position } = placement;
            const [left, top] = position;
            const label = document.createElement('span');
            label.className = 'cardboard-owner-label';
            label.dataset.playerIndex = String(index);
            if (lines) {
                label.classList.add('cardboard-owner-label-two-line');
                label.style.height = `${height}px`;
                for (const text of lines) {
                    const line = document.createElement('span');
                    line.textContent = text;
                    label.appendChild(line);
                }
            } else label.textContent = labelText;
            label.title = seatLabelText;
            label.setAttribute('aria-label', seatLabelText);
            label.style.left = `${left - bounds.left - viewport.clientLeft}px`;
            label.style.top = `${top - bounds.top - viewport.clientTop}px`;
            label.style.width = `${width}px`;
            label.style.setProperty('--cardboard-seat-accent', window.getComputedStyle(panel).getPropertyValue('--cardboard-seat-accent'));
            // A badge beside a ragged collection needs a visible owner link.
            // Keep heading positions and every existing collision guard intact.
            const ownRects = cardGroups.find(group => group.panel === panel)?.rects || [];
            const labelRect = { left, top, right: left + width, bottom: top + height };
            const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
            const links = ownRects.map(rect => {
                let x = clamp((rect.left + rect.right) / 2, labelRect.left, labelRect.right);
                let y = clamp((rect.top + rect.bottom) / 2, labelRect.top, labelRect.bottom);
                const endX = clamp(x, rect.left, rect.right);
                const endY = clamp(y, rect.top, rect.bottom);
                x = clamp(endX, labelRect.left, labelRect.right);
                y = clamp(endY, labelRect.top, labelRect.bottom);
                return { rect, x, y, endX, endY, length: Math.hypot(endX - x, endY - y) };
            }).sort((a, b) => a.length - b.length);
            const link = links[0];
            const crosses = rect => {
                let enter = 0;
                let exit = 1;
                for (const [start, delta, low, high] of [
                    [link.x, link.endX - link.x, rect.left - 1, rect.right + 1],
                    [link.y, link.endY - link.y, rect.top - 1, rect.bottom + 1],
                ]) {
                    if (Math.abs(delta) < 0.001) {
                        if (start < low || start > high) return false;
                    } else {
                        const a = (low - start) / delta;
                        const b = (high - start) / delta;
                        enter = Math.max(enter, Math.min(a, b));
                        exit = Math.min(exit, Math.max(a, b));
                        if (enter > exit) return false;
                    }
                }
                return true;
            };
            // A ragged tail can leave the nearest card above the badge. Judge
            // side placement against the collection, not that single card.
            const groupLeft = Math.min(...ownRects.map(rect => rect.left));
            const groupRight = Math.max(...ownRects.map(rect => rect.right));
            const beside = link && (left + width / 2 < groupLeft || left + width / 2 > groupRight);
            if (beside && link.length >= 3 && link.length <= 64 &&
                !obstacles.some(rect => (rect.left !== link.rect.left || rect.top !== link.rect.top ||
                    rect.right !== link.rect.right || rect.bottom !== link.rect.bottom) && crosses(rect)) && !placed.some(crosses)) {
                const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                svg.classList.add('cardboard-owner-link');
                svg.dataset.playerIndex = String(index);
                svg.setAttribute('aria-hidden', 'true');
                svg.setAttribute('focusable', 'false');
                // Bound the SVG to its short stroke, not the high-DPR table.
                const linkLeft = Math.min(link.x, link.endX) - 2;
                const linkTop = Math.min(link.y, link.endY) - 2;
                svg.style.left = `${linkLeft - innerLeft}px`;
                svg.style.top = `${linkTop - innerTop}px`;
                svg.setAttribute('width', String(Math.abs(link.endX - link.x) + 4));
                svg.setAttribute('height', String(Math.abs(link.endY - link.y) + 4));
                const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                line.setAttribute('x1', String(link.x - linkLeft));
                line.setAttribute('y1', String(link.y - linkTop));
                line.setAttribute('x2', String(link.endX - linkLeft));
                line.setAttribute('y2', String(link.endY - linkTop));
                svg.style.setProperty('--cardboard-seat-accent', window.getComputedStyle(panel).getPropertyValue('--cardboard-seat-accent'));
                svg.appendChild(line);
                layer.appendChild(svg);
                bracketCandidates.push({ svg, panel, cards: ownRects, label: labelRect, segment: [link.x, link.y, link.endX, link.endY] });
            }
            layer.appendChild(label);
            panel.classList.add('cardboard-owner-labeled');
            placed.push(labelRect);
            const receiptSpace = ownerReceiptSpace(labelRect,
                { left: innerLeft + gap, top: innerTop + gap, right: innerRight - gap, bottom: innerBottom - gap },
                [...obstacles, ...placed, ...receiptSpaces], protectReceipts ? placed.filter(rect => rect !== labelRect) : []);
            if (receiptSpace) receiptSpaces.push({ ...receiptSpace, anchor: labelRect });
        }
        // Wait until every badge is placed: a later owner's name must not be
        // crossed by an earlier owner's bracket. Unsafe groups keep the link.
        const strokeBounds = line => ({ left: Math.min(line[0], line[2]) - 1,
            top: Math.min(line[1], line[3]) - 1, right: Math.max(line[0], line[2]) + 1,
            bottom: Math.max(line[1], line[3]) + 1 });
        const acceptedStrokes = [];
        for (const candidate of bracketCandidates) {
            const { svg, cards, label } = candidate;
            const otherLinks = bracketCandidates.filter(other => other !== candidate).map(other => strokeBounds(other.segment));
            const segments = ownerGroupBracket(cards, label, [...obstacles, ...otherLinks, ...acceptedStrokes], placed,
                { left: innerLeft, top: innerTop, right: innerRight, bottom: innerBottom });
            if (!segments) continue;
            const left = Math.min(...segments.flatMap(line => [line[0], line[2]])) - 2;
            const top = Math.min(...segments.flatMap(line => [line[1], line[3]])) - 2;
            const right = Math.max(...segments.flatMap(line => [line[0], line[2]])) + 2;
            const bottom = Math.max(...segments.flatMap(line => [line[1], line[3]])) + 2;
            svg.style.left = `${left - innerLeft}px`;
            svg.style.top = `${top - innerTop}px`;
            svg.setAttribute('width', String(right - left));
            svg.setAttribute('height', String(bottom - top));
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', segments.map(line =>
                `M${line[0] - left},${line[1] - top}L${line[2] - left},${line[3] - top}`).join(' '));
            svg.replaceChildren(path);
            svg.classList.add('cardboard-owner-bracket');
            candidate.panel.classList.add('cardboard-owner-bracketed');
            acceptedStrokes.push(...segments.map(strokeBounds));
        }
    }

    function ensureTable() {
        const board = node('cardboardBoard');
        const seats = node('cardboardSeats');
        if (!board || !seats) return;
        let viewport = node('cardboardTableViewport');
        if (!viewport) {
            viewport = document.createElement('div');
            viewport.id = 'cardboardTableViewport';
            viewport.setAttribute('role', 'region');
            viewport.setAttribute('aria-label', '全員の施設カードと中央市場。1本指で移動、2本指で拡大縮小、ボタンでも操作できます');
            viewport.tabIndex = 0;
            const canvas = document.createElement('div');
            canvas.id = 'cardboardTableCanvas';
            seats.parentNode.insertBefore(viewport, seats);
            viewport.appendChild(canvas);
            canvas.appendChild(seats);
        }
        if (!node('cardboardOwnerLabels')) {
            const labels = document.createElement('div');
            labels.id = 'cardboardOwnerLabels';
            labels.setAttribute('aria-hidden', 'true');
            viewport.appendChild(labels);
            viewport.addEventListener('scroll', scheduleOwnerLabels, { passive: true });
        }
        const center = node('cardboardCenter');
        if (center && center.parentNode !== seats) seats.appendChild(center);
        const actions = node('cardboardActionSlot');
        if (actions && actions.parentNode !== board) board.appendChild(actions);
        if (!node('cardboardCameraTools')) {
            const tools = document.createElement('nav');
            tools.id = 'cardboardCameraTools';
            tools.setAttribute('aria-label', 'カード卓の移動と拡大縮小');
            tools.innerHTML = '<button type="button" id="cardboardPurchaseMarket" aria-controls="cardboardMarketDialog" aria-haspopup="dialog" aria-expanded="false" aria-label="購入市場を開く（施設・ランドマーク）">購入</button><div id="cardboardCameraButtons"><button type="button" data-cardboard-camera="overview">全体</button><button type="button" data-cardboard-camera="back" aria-label="カード確認前の表示へ戻る">戻る</button><button type="button" data-cardboard-camera="market" aria-label="盤面の市場へ移動">市場へ</button><button type="button" data-cardboard-camera="self">自分</button><button type="button" data-cardboard-camera="readable">読みやすく</button><button type="button" data-cardboard-camera="out" aria-label="カード卓を縮小">−</button><button type="button" data-cardboard-camera="in" aria-label="カード卓を拡大">＋</button></div>';
            board.appendChild(tools);
        }
        if (!node('cardboardViewHint')) {
            const hint = document.createElement('p');
            hint.id = 'cardboardViewHint';
            const label = document.createElement('strong');
            label.textContent = 'カード卓';
            label.setAttribute('aria-live', 'polite');
            label.setAttribute('aria-atomic', 'true');
            const explanation = document.createElement('span');
            explanation.textContent = '上の名前で正面へ · 全体で俯瞰';
            hint.appendChild(label);
            hint.appendChild(explanation);
            const turn = document.createElement('span');
            turn.id = 'cardboardTurnLabel';
            hint.appendChild(turn);
            hint.title = `${label.textContent} · ${explanation.textContent}`;
            board.appendChild(hint);
        }
        if (!node('cardboardCameraSettings')) {
            const settings = document.createElement('div');
            settings.id = 'cardboardCameraSettings';
            settings.setAttribute('role', 'group');
            settings.setAttribute('aria-label', 'カード卓の倍率');
            for (const command of ['readable', 'out', 'in']) {
                const button = node('cardboardCameraTools').querySelector(`[data-cardboard-camera="${command}"]`);
                if (button) settings.appendChild(button);
            }
            node('cardboardMoreMenuContent').appendChild(settings);
        }
        if (!node('cardboardCurrentResult')) {
            const result = document.createElement('p');
            result.id = 'cardboardCurrentResult';
            result.setAttribute('aria-label', '現在の手番の結果');
            result.hidden = true;
            board.appendChild(result);
        }
        const receipt = node('cardboardDiceReceipt');
        if (receipt && !node('cardboardEventDetails')) {
            const details = document.createElement('details');
            details.id = 'cardboardEventDetails';
            const summary = document.createElement('summary');
            summary.textContent = '出目・収支';
            details.appendChild(summary);
            details.appendChild(receipt);
            node('cardboardCameraTools').appendChild(details);
        }
        if (!tableLayout && typeof CardTableLayout !== 'undefined') {
            tableLayout = CardTableLayout.create({ viewport, world: seats, market: center,
                onLayout: () => { tableCamera?.refresh(); scheduleOwnerLabels(); } });
        }
        if (!tableCamera && typeof CardTableCamera !== 'undefined') {
            tableCamera = CardTableCamera.create({ viewport, canvas: node('cardboardTableCanvas'), world: seats,
                onPaint: syncOwnerLabels,
                onSettled: () => transfers?.retarget(),
                onReadingChange: (index, minScale) => tableLayout?.setReadingSeat(index, minScale),
                onContextChange: ({ label, pan, playerIndex, canReturn }) => {
                    ownerLabelsInspecting = playerIndex !== null;
                    scheduleOwnerLabels();
                    const back = /** @type {HTMLButtonElement | null} */ (node('cardboardCameraTools')?.querySelector('[data-cardboard-camera="back"]'));
                    if (back) back.disabled = !canReturn;
                    const hint = node('cardboardViewHint');
                    if (!hint) return;
                    const heading = hint.querySelector('strong');
                    const explanation = hint.querySelector('span');
                    const direction = pan === 'both' ? '上下左右に移動' : pan === 'x' ? '左右に移動'
                        : pan === 'y' ? '上下に移動' : '施設カードを確認';
                    const text = playerIndex === null ? '上の名前で正面へ · 全体で俯瞰'
                        : `${direction} · 戻るで元の卓`;
                    if (heading && heading.textContent !== label) heading.textContent = label;
                    if (explanation && explanation.textContent !== text) explanation.textContent = text;
                    const title = `${label} · ${text}`;
                    if (hint.title !== title) hint.title = title;
                },
                onViewChange: ({ reason } = { reason: 'navigation' }) => {
                    activeReplayGuard = null;
                    scheduleOwnerLabels();
                    if (buildFlight) clearBuildFlight();
                    activationTags?.clear();
                    node('cardboardEventDetails')?.classList.remove('cardboard-preview-playing');
                    // Clear effects anchored to the old geometry, but preserve
                    // a fresh result queued after layout. Its frame reads the
                    // new bounds and still checks session/turn/replay guards.
                    if (reason !== 'layout' || !transfers?.retarget()) transfers?.clear();
                } });
        }
    }

    function updateRosterOverflow() {
        const container = node('cardboardRoster');
        const roster = container?.querySelector('.cardboard-roster');
        if (!container || !roster) return;
        container.dataset.rosterOverflow = String(roster.scrollWidth > roster.clientWidth + 1);
    }

    function updatePlayerOverflow() {
        node('cardboardSeats')?.querySelectorAll('.cardboard-player').forEach(element => {
            const panel = /** @type {HTMLElement} */ (element);
            const cards = panel.querySelector('.cardboard-cards');
            const cardHint = /** @type {HTMLElement | null} */ (panel.querySelector('.cardboard-facility-scroll-hint'));
            if (cards && cardHint) {
                const overflow = window.getComputedStyle?.(cards);
                const horizontal = !['hidden', 'clip'].includes(overflow?.overflowX || 'auto') && cards.scrollWidth > cards.clientWidth + 1;
                const vertical = !['hidden', 'clip'].includes(overflow?.overflowY || 'auto') && cards.scrollHeight > cards.clientHeight + 1;
                cardHint.hidden = !horizontal && !vertical;
                cardHint.dataset.direction = horizontal && vertical ? 'both' : vertical ? 'vertical' : 'horizontal';
                cardHint.textContent = horizontal && vertical ? '横・縦にスクロール ↔ ↕' : vertical ? '縦にスクロール ↓' : '横に送る →';
            }
            const landmarks = panel.querySelector('.cardboard-landmarks');
            const landmarkHint = /** @type {HTMLElement | null} */ (panel.querySelector('.cardboard-landmark-scroll-hint'));
            if (landmarks && landmarkHint) {
                landmarkHint.hidden = landmarks.scrollWidth <= landmarks.clientWidth + 1;
            }
            const overflows = panel.scrollHeight > panel.clientHeight + 1;
            panel.dataset.verticalOverflow = String(overflows);
            if (overflows) {
                if (cardHint?.hidden) {
                    cardHint.hidden = false;
                    cardHint.dataset.direction = 'panel';
                    cardHint.textContent = '街を縦にスクロール ↓';
                }
                const heading = panel.querySelector('.cardboard-player-heading-name')?.textContent?.trim() || '選択中の街';
                panel.tabIndex = 0;
                panel.setAttribute('role', 'region');
                panel.setAttribute('aria-label', `${heading}。上下にスクロールできます`);
            } else if (document.activeElement !== panel) {
                panel.removeAttribute('tabindex');
                panel.removeAttribute('role');
                panel.removeAttribute('aria-label');
            } else {
                panel.setAttribute('aria-label', `${panel.querySelector('.cardboard-player-heading-name')?.textContent?.trim() || '選択中の街'}の詳細`);
            }
        });
        updateMarketOverflow();
    }

    function updateMarketOverflow() {
        const market = node('cardboardMarket');
        const shelf = market?.querySelector('.compact-market-facilities');
        const heading = /** @type {HTMLElement | null} */ (market?.querySelector('.compact-market-header h2'));
        if (!shelf || !heading) return;
        const overflowing = shelf.scrollHeight > shelf.clientHeight + 1;
        const hint = !overflowing ? '' : shelf.scrollTop + shelf.clientHeight < shelf.scrollHeight - 2 ? '↓ 下に施設' : '↑ 上に施設';
        if (heading.dataset.scrollHint !== hint) heading.dataset.scrollHint = hint;
        const label = overflowing ? '中央市場の施設一覧。上下にスクロールできます' : '中央市場の施設一覧';
        if (shelf.getAttribute('aria-label') !== label) shelf.setAttribute('aria-label', label);
    }

    function turnEventsFor(game, display) {
        const log = Array.isArray(game.log) ? game.log : [];
        return UiTurnEvents.project(log, {
            players: game.players, turnPlayerIndex: game.currentPlayerIndex, display,
            cardNames: CARDS.map(card => card.name), landmarkNames: Player.landmarkNames(), maxActivations: 1000,
        });
    }

    function collectNewFacilityBuilds(game, replaying, sessionToken) {
        const log = Array.isArray(game.log) ? game.log : [];
        const previous = previousBuildLog;
        previousBuildLog = {
            session: sessionToken, turn: game.turnCount, actor: game.currentPlayerIndex,
            replaying: replaying === true, length: log.length,
            tail: log.slice(-4).map(entry => `${entry?.type || ''}\u0000${entry?.message || ''}`),
        };
        const prefixTailStart = previous ? previous.length - previous.tail.length : 0;
        const prefixUnchanged = previous && previous.length <= log.length && previous.tail.every((value, index) => {
            const entry = log[prefixTailStart + index];
            return value === `${entry?.type || ''}\u0000${entry?.message || ''}`;
        });
        if (!previous || previous.session !== sessionToken || previous.replaying || replaying ||
                previous.turn !== game.turnCount || previous.actor !== game.currentPlayerIndex ||
                !prefixUnchanged) return [];
        return log.slice(previous.length).map(entry => {
            const match = typeof entry?.message === 'string' ? entry.message.match(/^🏗️ (.+)を建設！$/u) : null;
            return match ? { playerIndex: game.currentPlayerIndex, name: match[1] } : null;
        }).filter(Boolean);
    }

    function effectSpeed() {
        return document.documentElement.getAttribute('data-animation-speed');
    }

    function effectScale() {
        return typeof DesignTheme !== 'undefined' ? DesignTheme.animationSpeed.scale(effectSpeed()) : 1;
    }

    function reducedMotionEnabled() {
        return document.body.classList.contains('accessibility-reduced-motion') ||
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    }

    function revealInScrollport(target, scrollport) {
        if (!target || !scrollport) return;
        // Scroll offsets use layout pixels. Screen rectangles are scaled and
        // rotated by the table camera, so their deltas cannot be added here.
        const origin = element => {
            let left = 0, top = 0;
            for (let current = element; current; current = current.offsetParent) {
                left += current.offsetLeft;
                top += current.offsetTop;
            }
            return { left, top };
        };
        const start = origin(target), container = origin(scrollport);
        const left = start.left - container.left - scrollport.clientLeft;
        const top = start.top - container.top - scrollport.clientTop;
        if (left < scrollport.scrollLeft || left + target.offsetWidth > scrollport.scrollLeft + scrollport.clientWidth) {
            scrollport.scrollLeft = left;
        }
        if (top < scrollport.scrollTop) scrollport.scrollTop = top;
        else if (top + target.offsetHeight > scrollport.scrollTop + scrollport.clientHeight) {
            scrollport.scrollTop = top + target.offsetHeight - scrollport.clientHeight;
        }
    }

    function clearBuildFlight() {
        buildFlightGeneration++;
        if (buildFlightFrame !== null) globalThis.cancelAnimationFrame(buildFlightFrame);
        buildFlightFrame = null;
        buildFlightAnimation?.cancel();
        buildFlightAnimation = null;
        buildFlight?.remove();
        buildFlight = null;
        buildFlightScroll = null;
    }

    function visibleMarketOrigin(name) {
        const market = node('cardboardMarket');
        const card = Array.from(market?.querySelectorAll('.compact-market-item') || []).find(element =>
            element.querySelector('[data-action="buildCard"]')?.getAttribute('data-card-name') === name);
        if (!card) return null;
        const bounds = card.getBoundingClientRect();
        const screen = globalThis.visualViewport;
        const clip = { left: screen?.offsetLeft || 0, top: screen?.offsetTop || 0,
            right: (screen?.offsetLeft || 0) + (screen?.width || globalThis.innerWidth),
            bottom: (screen?.offsetTop || 0) + (screen?.height || globalThis.innerHeight) };
        const shelf = card.closest('.compact-market-facilities')?.getBoundingClientRect();
        if (shelf) {
            clip.left = Math.max(clip.left, shelf.left); clip.right = Math.min(clip.right, shelf.right);
            clip.top = Math.max(clip.top, shelf.top); clip.bottom = Math.min(clip.bottom, shelf.bottom);
        }
        if (!bounds.width || !bounds.height || bounds.left < clip.left - 1 || bounds.right > clip.right + 1 ||
                bounds.top < clip.top - 1 || bounds.bottom > clip.bottom + 1) return null;
        return { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height };
    }

    function refreshPendingBuildOrigins() {
        const game = facts?.game;
        for (const cue of pendingBuildCues) {
            cue.origin = !cue.landmark && cue.session === session && cue.turn === game?.turnCount &&
                cue.actor === game?.currentPlayerIndex && game.log.includes(cue.entry)
                ? visibleMarketOrigin(cue.name) : null;
        }
    }

    function stageBuildFlight(ghost, animation, generation, current) {
        const schedule = remaining => {
            buildFlightFrame = globalThis.requestAnimationFrame(() => {
                // A cancelled callback must not clear a newer flight's handle.
                if (generation !== buildFlightGeneration || buildFlight !== ghost) return;
                buildFlightFrame = null;
                if (!current()) { clearBuildFlight(); return; }
                if (remaining > 0) schedule(remaining - 1);
                else {
                    animation.currentTime = 0;
                    animation.play();
                }
            });
        };
        // Give the restored table/ghost a rendering opportunity while paused.
        // Starting in its first RAF lets the following slow paint consume the
        // 480ms before a subsequent rendering frame can show a moving card.
        schedule(1);
    }

    function startBuildFlight(card, origin, entry, destination = /** @type {DOMRect | null} */ (null), onArrive = () => {}) {
        clearBuildFlight();
        if (!origin || !entry || reducedMotionEnabled()) return false;
        const generation = buildFlightGeneration;
        const context = { session, turn: facts?.game?.turnCount, actor: facts?.game?.currentPlayerIndex };
        const current = () => generation === buildFlightGeneration && enabled() && mounted && !facts?.replaying &&
            !document.hidden && node('gameScreen')?.style.display !== 'none' && card.isConnected &&
            session === context.session && facts.game.turnCount === context.turn &&
            facts.game.currentPlayerIndex === context.actor && facts.game.log.includes(entry) && !reducedMotionEnabled();
        // focusCard applies its layout, matrix and instant scroll synchronously.
        // Read that final geometry now: another RAF delays purchase feedback by
        // an entire frame on renderers already busy painting the returned table.
        if (!current()) return false;
        const viewport = node('cardboardTableViewport');
        const clip = viewport?.getBoundingClientRect();
        const target = destination || card.getBoundingClientRect();
        const angle = (Number(viewport?.dataset.tableAngle || 0) +
            Number(card.closest('.cardboard-player')?.dataset.tableAngle || 0)) % 360;
        // Rotated inline seats retain their real-card cue. Do not land
        // an upright ghost on an edge whose reading direction differs.
        if (angle !== 0 || !clip || !target.width || !target.height || target.left < clip.left ||
                target.top < clip.top || target.right > clip.right || target.bottom > clip.bottom) return false;
        const ghost = card.cloneNode(true);
        ghost.id = 'cardboardBuildFlight';
        ghost.className = ['cardboard-build-flight', ...Array.from(card.classList).filter(name => /^cardboard-card-(blue|green|red|purple)$/.test(String(name)))].join(' ');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.setAttribute('tabindex', '-1');
        ghost.removeAttribute('data-action');
        ghost.dataset.cardName = card.dataset.cardName;
        ghost.dataset.session = String(context.session);
        ghost.dataset.turn = String(context.turn);
        ghost.style.left = `${origin.left}px`; ghost.style.top = `${origin.top}px`;
        ghost.style.width = `${origin.width}px`; ghost.style.height = `${origin.height}px`;
        node('cardboardBoard').appendChild(ghost);
        buildFlight = ghost;
        buildFlightScroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
        if (typeof ghost.animate !== 'function') { clearBuildFlight(); return false; }
        const animation = ghost.animate([
            { transform: 'translate(0, 0) scale(1)', opacity: 0.9 },
            { transform: `translate(${target.left - origin.left}px, ${target.top - origin.top}px) scale(${target.width / origin.width}, ${target.height / origin.height})`, opacity: 1 },
        ], { duration: 480, easing: 'cubic-bezier(.2,.7,.25,1)', fill: 'both' });
        buildFlightAnimation = animation;
        animation.pause();
        animation.currentTime = 0;
        stageBuildFlight(ghost, animation, generation, current);
        animation.finished.then(() => {
            const arrived = buildFlight === ghost && current();
            if (buildFlight === ghost) clearBuildFlight();
            if (arrived) onArrive();
        }).catch(() => {});
        return true;
    }

    function clearBuildNotice() {
        if (buildNoticeFrame !== null) globalThis.cancelAnimationFrame(buildNoticeFrame);
        buildNoticeFrame = null;
        if (buildNoticeTimer !== null) clearTimeout(buildNoticeTimer);
        buildNoticeTimer = null;
        buildNoticeContext = null;
        node('cardboardBuildNotice')?.remove();
    }

    function buildNoticePosition(width, height, bounds, occupied, protectedRects, market, avoidMarket = false) {
        const inset = 8;
        const left = bounds.left + inset;
        const right = bounds.right - inset - width;
        const top = bounds.top + inset;
        const bottom = bounds.bottom - inset - height;
        const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
        /** @type {[number, number][]} */
        const candidates = [[right, bottom], [right, top], [left, top], [left, bottom]];
        if (market && market.width > 0 && market.height > 0) {
            const x = clamp((market.left + market.right - width) / 2, left, right);
            for (const y of [(market.top + market.bottom - height) / 2, market.top + 4, market.bottom - height - 4]) {
                candidates.push([x, clamp(y, top, bottom)]);
            }
        }
        const fits = ([x, y]) => x >= left && x <= right && y >= top && y <= bottom;
        const overlap = ([x, y], rect) => Math.max(0, Math.min(x + width + 2, rect.right) - Math.max(x - 2, rect.left)) *
            Math.max(0, Math.min(y + height + 2, rect.bottom) - Math.max(y - 2, rect.top));
        let available = candidates.filter(fits);
        if (avoidMarket && market?.width > 0 && market?.height > 0) {
            // On a portrait camera the transformed shelf can fill the center.
            // Search its outer edges before selecting a spot that would hide
            // the notice. Do not sacrifice the bought card or critical controls.
            const obstacles = [market, ...protectedRects].filter(rect => rect.right > bounds.left &&
                rect.left < bounds.right && rect.bottom > bounds.top && rect.top < bounds.bottom);
            // Any free rectangle can slide to an edge of the viewport or to
            // a protected boundary. Consider both axes at each such corner.
            const xs = new Set([left, right]);
            const ys = new Set([top, bottom]);
            for (const rect of obstacles) {
                xs.add(rect.left - width - 2); xs.add(rect.right + 2);
                ys.add(rect.top - height - 2); ys.add(rect.bottom + 2);
            }
            const outsideShelf = [...available];
            for (const y of ys) for (const x of xs) outsideShelf.push([x, y]);
            const safeOutsideShelf = outsideShelf.filter(position => fits(position) &&
                obstacles.every(rect => overlap(position, rect) === 0));
            if (safeOutsideShelf.length) available = safeOutsideShelf;
        }
        const clear = available.find(position => [...occupied, ...protectedRects].every(rect => overlap(position, rect) === 0));
        if (clear) return { left: clear[0], top: clear[1] };
        // When the table has no empty pocket, preserve the purchased facility,
        // owner names and market controls before considering other card space.
        const safe = available.filter(position => protectedRects.every(rect => overlap(position, rect) === 0));
        const ranked = (safe.length ? safe : available).map(position => ({ position,
            score: occupied.reduce((sum, rect) => sum + overlap(position, rect), 0) +
                protectedRects.reduce((sum, rect) => sum + overlap(position, rect) * 100, 0) }));
        ranked.sort((a, b) => a.score - b.score);
        const position = ranked[0]?.position || [Math.max(left, right), Math.max(top, bottom)];
        return { left: position[0], top: position[1] };
    }

    function positionBuildNotice(card) {
        const notice = node('cardboardBuildNotice');
        const viewport = node('cardboardTableViewport');
        if (!notice || !viewport || !card?.isConnected) return;
        const bounds = viewport.getBoundingClientRect();
        const visibleRects = selector => Array.from(viewport.querySelectorAll(selector))
            .map(element => element.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0);
        const occupied = visibleRects('.cardboard-card, .cardboard-landmark');
        const protectedRects = [card.getBoundingClientRect(), ...visibleRects('.cardboard-owner-label, .cardboard-player-heading, .compact-market-header, .compact-market-header > button, .compact-market-filter-disclosure > summary, .compact-market-goal-disclosure > summary')];
        const market = viewport.querySelector('.compact-market-facilities')?.getBoundingClientRect();
        // Measure the full caption, including a wrapped maximum-length owner;
        // neither the illustration nor text is clipped to force a vacant slot.
        const position = buildNoticePosition(notice.offsetWidth, notice.offsetHeight, bounds, occupied, protectedRects, market, isPortraitTable());
        const overlapsMarket = market && position.left < market.right && position.left + notice.offsetWidth > market.left &&
            position.top < market.bottom && position.top + notice.offsetHeight > market.top &&
            market.right > bounds.left && market.left < bounds.right && market.bottom > bounds.top && market.top < bounds.bottom;
        notice.style.visibility = isPortraitTable() && overlapsMarket ? 'hidden' : '';
        notice.style.left = `${position.left}px`;
        notice.style.top = `${position.top}px`;
    }

    function showBuildNotice(card) {
        clearBuildNotice();
        const board = node('cardboardBoard');
        if (!enabled() || facts?.replaying || document.hidden ||
                board?.classList.contains('cardboard-new-roll') ||
                Array.from(board?.querySelectorAll('#diceResult .rolling, #cardboardDiceConfirmation, .cardboard-preview-playing, .cardboard-activation-tag') || [])
                    .some(element => element.getClientRects().length > 0 && globalThis.getComputedStyle(element).visibility !== 'hidden')) return false;
        const owner = Number(card.closest('.cardboard-player')?.dataset.playerIndex);
        const player = facts?.game?.players?.[owner];
        const html = UiCardBoard.buildFacilityConstructionNoticeHtml(player, {
            name: card.dataset.cardName, escapeHtml: facts.escapeHtml, renderFacilityArt: UiBuildMenu.renderFacilityArt,
        });
        const viewport = node('cardboardTableViewport');
        if (!html || !viewport) return false;
        // The completed purchase returns attention to the real card. Keep
        // the receipt data available without stacking two result panels.
        const receiptDetails = /** @type {HTMLDetailsElement | null} */ (node('cardboardEventDetails'));
        if (receiptDetails) receiptDetails.open = false;
        const notice = document.createElement('div');
        notice.id = 'cardboardBuildNotice';
        notice.setAttribute('aria-hidden', 'true');
        notice.innerHTML = html;
        board.appendChild(notice);
        positionBuildNotice(card);
        const context = { session, turn: facts.game.turnCount, actor: facts.game.currentPlayerIndex, card };
        buildNoticeContext = context;
        // The first RAF runs before painting. Keep the 1200ms readable lifetime
        // intact when that paint is slow, and start it at the following update.
        const schedule = remaining => {
            buildNoticeFrame = globalThis.requestAnimationFrame(() => {
                if (buildNoticeContext !== context) return;
                buildNoticeFrame = null;
                if (!notice.isConnected || !enabled() || !mounted || document.hidden || facts?.replaying ||
                        session !== context.session || facts.game.turnCount !== context.turn ||
                        facts.game.currentPlayerIndex !== context.actor || facts.game.phase !== GAME_PHASES.BUILD) {
                    clearBuildNotice();
                    return;
                }
                if (remaining > 0) schedule(remaining - 1);
                else buildNoticeTimer = setTimeout(clearBuildNotice, 1200);
            });
        };
        schedule(1);
        return true;
    }

    function clearBuildCue() {
        buildCueGeneration++;
        if (buildCueTimer !== null) clearTimeout(buildCueTimer);
        buildCueTimer = null;
        if (buildCueCard && buildCueListener) buildCueCard.removeEventListener('animationend', buildCueListener);
        buildCueListener = null;
        buildCueCard?.classList.remove('cardboard-card-newly-built');
        buildCueCard = null;
    }

    function showBuildCue(card, animate, origin = null, entry = null) {
        clearBuildCue();
        const generation = buildCueGeneration;
        card.classList.remove('cardboard-card-newly-built');
        const destination = card.getBoundingClientRect();
        buildCueCard = card;
        const beginArrival = () => {
            if (generation !== buildCueGeneration || buildCueCard !== card || !card.isConnected) return;
            if (animate) void card.offsetWidth;
            card.classList.add('cardboard-card-newly-built');
            const clearArrival = event => {
                if (generation !== buildCueGeneration || event.target !== card || event.animationName !== 'cardboard-card-arrival') return;
                clearBuildCue();
            };
            buildCueListener = clearArrival;
            card.addEventListener('animationend', clearArrival);
            buildCueTimer = setTimeout(clearBuildCue, 1200);
        };
        // The destination celebrates the card's arrival, rather than pulsing
        // while the same purchase is still travelling across the table.
        // Cancellation never calls beginArrival; reduced motion and purchases
        // without a visible route retain the immediate real-card feedback.
        if (showBuildNotice(card)) {
            if (!startBuildFlight(card, origin, entry, destination, beginArrival)) beginArrival();
        } else {
            clearBuildFlight();
            beginArrival();
        }
    }

    function clearLandmarkCue(landmark) {
        const cue = landmarkCues.get(landmark);
        if (!cue) return;
        clearTimeout(cue.timer);
        landmark.removeEventListener('animationend', cue.listener);
        landmark.classList.remove('cardboard-landmark-newly-built');
        landmarkCues.delete(landmark);
    }

    function clearLandmarkCues() {
        for (const landmark of landmarkCues.keys()) clearLandmarkCue(landmark);
    }

    function showLandmarkCue(landmark, animate) {
        clearLandmarkCue(landmark);
        landmark.classList.remove('cardboard-landmark-newly-built');
        if (animate) void landmark.offsetWidth;
        landmark.classList.add('cardboard-landmark-newly-built');
        const listener = event => {
            if (event.target === landmark && event.animationName === 'cardboard-landmark-complete') {
                clearLandmarkCue(landmark);
            }
        };
        const timer = setTimeout(() => clearLandmarkCue(landmark), 1250);
        landmark.addEventListener('animationend', listener);
        landmarkCues.set(landmark, { timer, listener });
    }

    function clearAdditionalActivationCue(card) {
        const cue = additionalActivationCues.get(card);
        if (!cue) return;
        clearTimeout(cue.timer);
        card.removeEventListener('animationend', cue.listener);
        card.classList.remove('cardboard-card-additional-activation');
        card.style.removeProperty('--cardboard-additional-activation-delay');
        additionalActivationCues.delete(card);
    }

    function clearAdditionalActivationCues() {
        for (const card of additionalActivationCues.keys()) clearAdditionalActivationCue(card);
    }

    function showAdditionalActivationCue(card, order) {
        clearAdditionalActivationCue(card);
        if (effectSpeed() === 'minimal' || !Number.isInteger(order) || order < 0 || order >= 8) return;
        const delay = order * 700;
        card.style.setProperty('--cardboard-additional-activation-delay', `${delay}ms`);
        card.classList.add('cardboard-card-additional-activation');
        const listener = event => {
            if (event.target === card && event.animationName === 'cardboard-card-activate') clearAdditionalActivationCue(card);
        };
        const timer = setTimeout(() => clearAdditionalActivationCue(card), (delay + 800) * effectScale());
        card.addEventListener('animationend', listener);
        additionalActivationCues.set(card, { timer, listener });
    }

    function presentBuildCue(button, playerIndex, name, landmark) {
        const game = facts?.game;
        const marker = `${landmark ? '🏆' : '🏗️'} ${name}を建設！`;
        const entry = game?.log?.findLast(item => item.message === marker);
        const captured = purchaseOrigin;
        purchaseOrigin = null;
        const origin = !landmark && captured?.session === session && captured?.turn === game?.turnCount &&
            captured?.actor === game?.currentPlayerIndex && captured?.name === name ? captured.rect : null;
        if (isMarketExpanded()) {
            if (entry) pendingBuildCues.push({ session, turn: game.turnCount, actor: game.currentPlayerIndex, playerIndex, name, landmark, entry, origin: null });
            return;
        }
        if (landmark) showLandmarkCue(button, !reducedMotionEnabled());
        else showBuildCue(button, !reducedMotionEnabled(), origin, entry);
    }

    function pendingBuildTarget(cue) {
        const game = facts?.game;
        if (!game || !mounted || !enabled() || facts.replaying || document.hidden || node('gameScreen')?.style.display === 'none' ||
                cue.session !== session || cue.turn !== game.turnCount || cue.actor !== game.currentPlayerIndex || !game.log.includes(cue.entry)) return null;
        const panel = node('cardboardSeats')?.querySelector(`[data-player-index="${cue.playerIndex}"]`);
        const selector = cue.landmark ? '.cardboard-landmark' : '.cardboard-card';
        const button = Array.from(panel?.querySelectorAll(selector) || []).find(element =>
            element.getAttribute(cue.landmark ? 'data-landmark-name' : 'data-card-name') === cue.name);
        if (!button || (cue.landmark && game.players[cue.playerIndex]?.landmarks[cue.name] !== true)) return null;
        return button;
    }

    function presentPendingBuildCues(capturedReturnView = null, preserveView = false) {
        if (isMarketExpanded()) return;
        const pending = pendingBuildCues;
        pendingBuildCues = [];
        const game = facts?.game;
        if (!game || !mounted || !enabled() || facts.replaying || document.hidden || node('gameScreen')?.style.display === 'none') return;
        for (const cue of pending) {
            const button = pendingBuildTarget(cue);
            if (!button) continue;
            // Closing a successful purchase reveals the actual new card,
            // including later rows that a seat-header focus cannot expose.
            if (!preserveView) tableCamera?.focusCard(button, capturedReturnView);
            if (cue.landmark) showLandmarkCue(button, !reducedMotionEnabled());
            else showBuildCue(button, !reducedMotionEnabled(), cue.origin, cue.entry);
        }
    }

    function cancelPortraitMarket() {
        if (portraitMarketTimer === null) return;
        clearTimeout(portraitMarketTimer);
        portraitMarketTimer = null;
    }

    function schedulePortraitMarket(game) {
        cancelPortraitMarket();
        if (!isPortraitTable()) return;
        const turn = game.turnCount;
        const actor = game.currentPlayerIndex;
        const focused = document.activeElement;
        portraitMarketTimer = setTimeout(() => {
            portraitMarketTimer = null;
            if (!mounted || !enabled() || !isPortraitTable() || document.hidden ||
                    facts?.game !== game || facts.replaying || game.turnCount !== turn ||
                    game.currentPlayerIndex !== actor || facts.selfIndex !== actor ||
                    game.phase !== GAME_PHASES.BUILD || game.builtThisTurn ||
                    document.querySelector('dialog[open], #cardboardEventDetails[open]') ||
                    (document.activeElement !== focused && document.activeElement !== document.body)) return;
            if (!openMarket({ focusRollMatch: true })) return;
            const revealSession = session;
            // The portrait dialog relocates the existing shelf, changing its
            // visible rows after the earlier table preview tried to scroll.
            globalThis.requestAnimationFrame(() => {
                if (!mounted || session !== revealSession || facts?.game !== game ||
                        game.turnCount !== turn || game.currentPlayerIndex !== actor ||
                        game.phase !== GAME_PHASES.BUILD || game.builtThisTurn) return;
                const shelf = node('cardboardMarketDialog')?.querySelector('.compact-market-facilities');
                const match = shelf?.querySelector('.compact-market-roll-match');
                if (match && shelf) {
                    const itemBox = match.getBoundingClientRect();
                    const shelfBox = shelf.getBoundingClientRect();
                    const visibleBottom = shelfBox.top + shelf.clientTop + shelf.clientHeight;
                    if (itemBox.bottom > visibleBottom) shelf.scrollTop += Math.ceil(itemBox.bottom - visibleBottom);
                    else if (itemBox.top < shelfBox.top + shelf.clientTop) shelf.scrollTop -= Math.ceil(shelfBox.top + shelf.clientTop - itemBox.top);
                }
                updateMarketOverflow();
            });
        }, 1200);
    }

    function clearFeedback() {
        cancelPortraitMarket();
        marketReturnView = null;
        replayResult = null;
        activeReplayGuard = null;
        clearBuildFlight();
        purchaseOrigin = null;
        clearBuildNotice();
        clearAdditionalActivationCues();
        activationTags?.clear();
        node('cardboardEventDetails')?.classList.remove('cardboard-preview-playing');
        node('cardboardDiceConfirmation')?.remove();
        pendingBuildCues = [];
        if (transferFrame !== null) globalThis.cancelAnimationFrame(transferFrame);
        transferFrame = null;
        transferSequence++;
        transfers?.clear();
        const announcer = node('turnStatusAnnouncer');
        if (resultAnnouncement && announcer?.textContent === resultAnnouncement) announcer.textContent = '';
        resultAnnouncement = '';
        const buildAnnouncer = node('buildStatusAnnouncer');
        if (buildAnnouncement && buildAnnouncer?.textContent === buildAnnouncement) buildAnnouncer.textContent = '';
        buildAnnouncement = '';
        if (feedbackTimer !== null) clearTimeout(feedbackTimer);
        feedbackTimer = null;
        clearBuildCue();
        clearLandmarkCues();
        node('cardboardBoard')?.classList.remove('cardboard-new-roll', 'cardboard-roll-reviewed');
        node('cardboardBoard')?.querySelectorAll('.cardboard-card-newly-built').forEach(card => card.classList.remove('cardboard-card-newly-built'));
    }

    function restoreMarketNode() {
        const market = node('cardboardMarket');
        const home = marketHome;
        if (market && home?.parent?.isConnected) {
            // Expanded-dialog lists become floating popovers on the compact
            // landscape board. Do not carry them over and cover turn controls.
            market.querySelectorAll('.compact-market-filter-disclosure, .compact-market-goal-disclosure').forEach(details => {
                /** @type {HTMLDetailsElement} */ (details).open = false;
            });
            const before = home.nextSibling?.parentNode === home.parent ? home.nextSibling : null;
            home.parent.insertBefore(market, before);
        }
        marketHome = null;
    }

    function setMarketExpanded(expanded) {
        node('cardboardMarket')?.querySelectorAll('.compact-market-expand').forEach(button =>
            button.setAttribute('aria-expanded', String(expanded)));
        node('cardboardPurchaseMarket')?.setAttribute('aria-expanded', String(expanded));
        syncMarketSections();
    }

    function syncMarketSections() {
        const market = node('cardboardMarket');
        const goals = /** @type {HTMLDetailsElement | null} */ (market?.querySelector('.compact-market-goal-disclosure'));
        const selected = goals?.open === true;
        node('cardboardMarketFacilitiesTab')?.setAttribute('aria-pressed', String(!selected));
        const landmarkTab = node('cardboardMarketLandmarksTab');
        if (landmarkTab) {
            const available = market?.querySelectorAll('[data-action="buildLandmark"]:not(:disabled)').length || 0;
            landmarkTab.textContent = available ? `ランドマーク（建設可${available}）` : 'ランドマーク';
            landmarkTab.setAttribute('aria-pressed', String(selected));
        }
    }

    function selectMarketSection(landmarks) {
        const goals = /** @type {HTMLDetailsElement | null} */ (node('cardboardMarket')?.querySelector('.compact-market-goal-disclosure'));
        if (!goals || !isMarketExpanded()) return;
        closeDisclosures(landmarks ? goals : null);
        goals.open = landmarks;
        syncMarketSections();
        facts?.closeLog?.();
    }

    function finishMarketClose() {
        const captured = marketReturnView;
        marketReturnView = null;
        restoreMarketNode();
        setMarketExpanded(false);
        const launcher = marketLauncher?.isConnected && marketLauncher.getClientRects().length
            ? marketLauncher : isPortraitTable()
                ? node('cardboardCameraButtons')?.querySelector('[data-cardboard-camera="market"]')
                : node('cardboardMarket')?.querySelector(marketLauncherSelector || '.compact-market-expand');
        marketLauncher = null;
        marketLauncherSelector = null;
        if (restoreMarketFocus && enabled() && node('gameScreen')?.style.display !== 'none') {
            launcher?.focus({ preventScroll: true });
        }
        const restoreFocusAfterClose = restoreMarketFocus;
        restoreMarketFocus = true;
        if (tableLayout && tableCamera) {
            // Restore native geometry in this task. Ordinary exits retain the
            // established camera refresh; fresh purchases use the pre-dialog
            // semantic view and need only their final inspection paint.
            tableLayout.syncLayout();
            const game = facts?.game;
            const sameTurn = captured && captured.session === session &&
                captured.turn === game?.turnCount && captured.actor === game?.currentPlayerIndex;
            const validView = sameTurn && captured.game === game ? captured.view : null;
            // Buying can replace the game object within the same turn. Use
            // the captured camera mode (not object identity) to distinguish a
            // market inspection from a player's deliberately framed seat.
            const view = sameTurn ? captured.view : null;
            const marketPurchase = view?.focusPlayer === null && view.inspectionPadding &&
                !view.overviewMode && view.angle === 0 &&
                pendingBuildCues.some(cue => !cue.landmark && pendingBuildTarget(cue));
            const preserveView = isPortraitTable() && !marketPurchase;
            const purchaseReturn = !preserveView && validView &&
                pendingBuildCues.some(cue => pendingBuildTarget(cue)) ? validView : null;
            if (!purchaseReturn) {
                tableCamera.syncLayout();
                if (restoreFocusAfterClose && preserveView && validView) tableCamera.restoreView(validView);
            }
            presentPendingBuildCues(purchaseReturn, preserveView);
        } else {
            tableLayout?.refresh();
            if (tableLayout) globalThis.requestAnimationFrame(() => presentPendingBuildCues());
            else presentPendingBuildCues();
        }
        tableCamera?.preserveReadingPosition(false);
    }

    function isMarketExpanded() {
        return !!suspendedMarketDetail || /** @type {HTMLDialogElement | null} */ (node('cardboardMarketDialog'))?.open === true;
    }

    function suspendMarketForDetail() {
        const dialog = /** @type {HTMLDialogElement | null} */ (node('cardboardMarketDialog'));
        if (!enabled() || !dialog?.open || suspendedMarketDetail) return false;
        suspendedMarketDetail = { session, game: facts?.game };
        // Native close dispatches asynchronously. This is not a market exit:
        // keep the same shelf, scroll, launcher and pending construction cues.
        ignoredMarketCloseEvents++;
        dialog.close();
        return true;
    }

    /** @param {HTMLElement | null} target */
    function resumeMarketAfterDetail(target = null) {
        const suspended = suspendedMarketDetail;
        suspendedMarketDetail = null;
        const dialog = /** @type {HTMLDialogElement | null} */ (node('cardboardMarketDialog'));
        const market = node('cardboardMarket');
        if (!suspended || !enabled() || suspended.session !== session || suspended.game !== facts?.game ||
                node('gameScreen')?.style.display === 'none' || !dialog || !marketHome || !market) return false;
        dialog.showModal();
        setMarketExpanded(true);
        const matching = target?.dataset?.action ? Array.from(/** @type {NodeListOf<HTMLButtonElement>} */ (market.querySelectorAll('button[data-action]'))).find(button =>
            button.dataset.action === target.dataset.action && button.dataset.cardName === target.dataset.cardName &&
            button.dataset.landmarkName === target.dataset.landmarkName &&
            !button.disabled && button.getClientRects().length > 0) : null;
        const visibleTarget = target?.isConnected && market.contains(target) && target.getClientRects().length > 0;
        const visibleFallback = Array.from(/** @type {NodeListOf<HTMLButtonElement>} */ (market.querySelectorAll('.compact-market-detail:not(:disabled), .compact-market-buy:not(:disabled)')))
            .find(button => button.getClientRects().length > 0);
        const replacement = visibleTarget ? target : matching || visibleFallback || node('cardboardMarketClose');
        replacement?.focus({ preventScroll: true });
        return true;
    }

    function closeMarket(restoreFocus = true) {
        suspendedMarketDetail = null;
        const dialog = /** @type {HTMLDialogElement | null} */ (node('cardboardMarketDialog'));
        restoreMarketFocus = restoreFocus;
        if (!restoreFocus) pendingBuildCues = [];
        setMarketExpanded(false);
        const wasOpen = dialog?.open === true;
        if (wasOpen && restoreFocus) refreshPendingBuildOrigins();
        if (wasOpen) {
            // Native close is queued asynchronously. Complete this exit now,
            // before the restored table paints with its old market geometry.
            // The queued event must not tear down a market reopened meanwhile.
            ignoredMarketCloseEvents++;
            dialog.close();
        }
        finishMarketClose();
    }

    function openMarket({ focusRollMatch = false } = {}) {
        cancelPortraitMarket();
        const dialog = /** @type {HTMLDialogElement | null} */ (node('cardboardMarketDialog'));
        const market = node('cardboardMarket');
        const slot = node('cardboardMarketDialogSlot');
        if (!enabled() || !dialog || !market || !slot || typeof dialog.showModal !== 'function') return false;
        if (suspendedMarketDetail) return false;
        if (dialog.open) return true;
        tableCamera?.preserveReadingPosition(true);
        const returnView = tableCamera?.captureView();
        marketReturnView = returnView?.stable ? { view: returnView, session, game: facts?.game,
            turn: facts?.game?.turnCount, actor: facts?.game?.currentPlayerIndex } : null;
        marketLauncher = document.activeElement;
        marketLauncherSelector = marketLauncher?.closest?.('.compact-market-filter-disclosure')
            ? '.compact-market-filter-disclosure > summary'
            : marketLauncher?.closest?.('.compact-market-goal-disclosure') ? '.compact-market-goal-disclosure > summary' : null;
        marketHome = { parent: market.parentNode, nextSibling: market.nextSibling };
        slot.appendChild(market);
        dialog.showModal();
        setMarketExpanded(true);
        const rollTarget = focusRollMatch
            ? market.querySelector('.compact-market-roll-match .compact-market-buy:not(:disabled), .compact-market-roll-match .compact-market-detail')
            : null;
        (/** @type {HTMLElement | null} */ (rollTarget || market.querySelector('.compact-market-buy:not(:disabled), .compact-market-detail') || node('cardboardMarketClose')))?.focus({ preventScroll: true });
        return true;
    }

    function updateTown() {
        const dialog = /** @type {HTMLDialogElement | null} */ (node('cardboardTownDialog'));
        if (!dialog?.open) return;
        const player = facts?.game?.players?.[townIndex];
        if (!enabled() || !player) { closeTown(false); return; }
        node('cardboardTownHeading').textContent = `${player.name}の街`;
        replaceHtml(node('cardboardTownContent'), UiBuildMenu.renderTownHtml(player, facts.enabledLandmarks));
        const owned = new Map();
        for (const card of player.cards || []) owned.set(card.name, (owned.get(card.name) || 0) + 1);
        const landmarks = Object.keys(player.landmarks || {}).filter(name => player.landmarks[name] === true && facts.enabledLandmarks.has(name));
        node('cardboardTownDescription').textContent = [
            [...owned].map(([name, count]) => `${name}${count}枚`).join('、') || '所有施設なし',
            `完成ランドマーク：${landmarks.join('、') || 'なし'}`,
        ].join('。');
    }

    function finishTownClose() {
        const launcher = townLauncher?.isConnected ? townLauncher
            : node('cardboardSeats')?.querySelector('.cardboard-player-selected [data-cardboard-town]')
                || node('cardboardRoster')?.querySelector('.cardboard-roster-seat[aria-current="true"]');
        townLauncher = null;
        townIndex = null;
        node('cardboardTownContent')?.replaceChildren();
        if (node('cardboardTownDescription')) node('cardboardTownDescription').textContent = '';
        if (restoreTownFocus && enabled() && node('gameScreen')?.style.display !== 'none') launcher?.focus({ preventScroll: true });
        restoreTownFocus = true;
    }

    function closeTown(restoreFocus = true) {
        const dialog = /** @type {HTMLDialogElement | null} */ (node('cardboardTownDialog'));
        restoreTownFocus = restoreFocus;
        if (dialog?.open) dialog.close();
        else finishTownClose();
    }

    function openTown(launcher) {
        const dialog = /** @type {HTMLDialogElement | null} */ (node('cardboardTownDialog'));
        const index = Number(launcher.dataset.cardboardTown);
        if (!enabled() || !facts?.game?.players?.[index] || !dialog || typeof dialog.showModal !== 'function') return;
        townIndex = index;
        townLauncher = launcher;
        restoreTownFocus = true;
        dialog.showModal();
        updateTown();
        node('cardboardTownClose')?.focus({ preventScroll: true });
    }

    function detach() {
        if (ownerLabelFrame !== null) window.cancelAnimationFrame(ownerLabelFrame);
        ownerLabelFrame = null;
        ownerLabelsInspecting = false;
        node('cardboardOwnerLabels')?.replaceChildren();
        closeTown(false);
        closeMarket(false);
        revealDiceCandidateAfterMarketUpdate = false;
        previousChoice = null;
        choiceInitialized = false;
        clearFeedback();
        feedback?.reset();
        const wasMounted = mounted;
        mounted = false;
        arrangeCompactStatus();
        tableLayout?.destroy();
        tableLayout = null;
        tableCamera?.destroy();
        tableCamera = null;
        if (!wasMounted) return;
        const guide = node('tutorialBox');
        if (guide && guideOrigin?.parentNode) guideOrigin.parentNode.insertBefore(guide, guideOrigin);
        guideOrigin?.remove();
        guideOrigin = null;
        const toolbar = node('cardboardControls')?.querySelector('.game-action-toolbar');
        if (toolbar && toolbarOrigin?.parentNode) toolbarOrigin.parentNode.insertBefore(toolbar, toolbarOrigin);
        toolbarOrigin?.remove();
        toolbarOrigin = null;
        const actions = node('cardboardActionSlot')?.querySelector('.game-action-panel');
        if (actions && actionOrigin?.parentNode) actionOrigin.parentNode.insertBefore(actions, actionOrigin);
        actionOrigin?.remove();
        actionOrigin = null;
        if (typeof DesignTheme !== 'undefined') DesignTheme.arrangeGameSections(document, document.documentElement.dataset.design);
        node('gameLogContainer')?.classList.remove('cardboard-panel-open');
        node('cardboardLogToggle')?.setAttribute('aria-expanded', 'false');
        node('cardboardMarket')?.replaceChildren();
        node('cardboardSeats').querySelectorAll('.cardboard-player').forEach(element => element.remove());
        node('cardboardDiceReceipt').replaceChildren();
        const currentResult = node('cardboardCurrentResult');
        if (currentResult) { currentResult.textContent = ''; currentResult.hidden = true; }
        receiptSession = null;
        node('cardboardRoster').replaceChildren();
        const eventDetails = /** @type {HTMLDetailsElement | null} */ (node('cardboardEventDetails'));
        if (eventDetails) eventDetails.open = false;
        node('cardboardBoard').classList.remove('cardboard-card-table');
        node('cardboardBoard').hidden = true;
        mounted = false;
    }

    function updateMarket(html) {
        if (!mounted || typeof html !== 'string') return;
        replaceHtml(node('cardboardMarket'), html);
        setMarketExpanded(isMarketExpanded());
        scrollMemory.restore('market', node('cardboardMarket'));
        const game = facts?.game;
        if (game?.players?.length) {
            const validSelf = Number.isInteger(facts.selfIndex) && facts.selfIndex >= 0 && facts.selfIndex < game.players.length;
            tableLayout?.refresh({ selfIndex: validSelf ? facts.selfIndex : 0, playerCount: game.players.length, session });
            tableCamera?.refresh({ selfIndex: validSelf ? facts.selfIndex : 0, currentIndex: game.currentPlayerIndex, session });
        }
        if (revealDiceCandidateAfterMarketUpdate) {
            revealDiceCandidateAfterMarketUpdate = false;
            const revealSession = session;
            // Layout chooses the market's column count on the next frame.
            // Reveal against that final shelf, not its previous dimensions.
            globalThis.requestAnimationFrame(() => {
                if (!mounted || session !== revealSession) return;
                const shelf = node('cardboardMarket')?.querySelector('.compact-market-facilities');
                const matchingCard = shelf?.querySelector('.compact-market-roll-match');
                if (matchingCard && shelf) revealInScrollport(matchingCard, shelf);
                updateMarketOverflow();
            });
        }
        updateMarketOverflow();
    }

    function initialize() {
        if (initialized || !node('cardboardBoard')) return;
        initialized = true;
        globalThis.matchMedia('(min-width: 601px) and (max-height: 500px)').addEventListener('change', arrangeCompactStatus);
        ensureTable();
        node('cardboardBoard').addEventListener('scroll', event => {
            if (/** @type {HTMLElement} */ (event.target).classList?.contains('compact-market-facilities')) updateMarketOverflow();
        }, true);
        node('cardboardMarketDialog')?.addEventListener('scroll', updateMarketOverflow, true);
        node('cardboardMarket')?.addEventListener('click', event => {
            const button = /** @type {HTMLButtonElement | null} */ (/** @type {HTMLElement} */ (event.target).closest?.('[data-action="buildCard"]'));
            if (!enabled() || !button || button.disabled || !facts?.game) return;
            purchaseOrigin = { session, turn: facts.game.turnCount, actor: facts.game.currentPlayerIndex,
                name: button.dataset.cardName, rect: visibleMarketOrigin(button.dataset.cardName) };
        }, true);
        node('cardboardTableViewport')?.addEventListener('scroll', () => {
            const viewport = node('cardboardTableViewport');
            if (buildFlight && viewport && (viewport.scrollLeft !== buildFlightScroll?.left ||
                    viewport.scrollTop !== buildFlightScroll?.top)) clearBuildFlight();
        }, { passive: true });
        node('cardboardTableViewport')?.addEventListener('pointerdown', clearBuildFlight, { passive: true });
        node('cardboardTableViewport')?.addEventListener('wheel', clearBuildFlight, { passive: true });
        window.addEventListener('resize', clearBuildFlight, { passive: true });
        node('cardboardBoard')?.addEventListener('click', event => {
            if (event.defaultPrevented) return;
            const source = /** @type {HTMLElement} */ (event.target);
            if (source.closest?.('[data-cardboard-replay-result]')) {
                playResultReplay();
                return;
            }
            const detail = source.closest?.('.cardboard-card[data-action="showCardDetail"], .cardboard-landmark[data-action="showLandmarkDetail"]');
            // Camera capture suppresses drag/pinch clicks before this handler.
            // Readable cards still count as inspection without a camera change.
            if (detail?.closest('.cardboard-player') && node('cardboardSeats')?.contains(detail)) facts?.onUserInspection?.();
            const button = source.closest?.('[data-cardboard-camera]');
            if (!button || !tableCamera) return;
            const command = button.getAttribute('data-cardboard-camera');
            if (command === 'self' || command === 'readable') facts?.onUserInspection?.();
            if (command === 'overview') tableCamera.fit();
            else if (command === 'back') { if (!tableCamera.restoreView()) tableCamera.fit(); }
            else if (command === 'market') tableCamera.focusMarket();
            else if (command === 'self') {
                const ownIndex = facts?.selfIndex;
                tableCamera.focusSeat(Number.isInteger(ownIndex) && ownIndex >= 0 && ownIndex < (facts?.game?.players?.length || 0)
                    ? ownIndex : facts?.game?.currentPlayerIndex ?? 0);
            }
            else if (command === 'readable') tableCamera.readable();
            else tableCamera.zoomBy(command === 'in' ? 1.25 : 0.8);
            if (button.closest('#cardboardMoreMenu')) closeMoreMenu(true);
        });
        window.addEventListener('resize', () => {
            clearBuildNotice();
            updateRosterOverflow();
            updatePlayerOverflow();
        }, { passive: true });
        node('cardboardMarket')?.addEventListener('click', event => {
            const summary = /** @type {HTMLElement} */ (event.target).closest?.('summary');
            const details = /** @type {HTMLDetailsElement | null} */ (summary?.parentElement);
            if (!details?.matches('.compact-market-filter-disclosure, .compact-market-goal-disclosure') ||
                    !node('cardboardSeats')?.contains(details)) return;
            // A fixed popup inside a transformed table does not use screen
            // coordinates. Inspect its real controls in the existing dialog.
            event.preventDefault();
            details.open = false;
            if (!openMarket()) return;
            closeDisclosures(details);
            details.open = true;
            syncMarketSections();
            const target = /** @type {HTMLElement | null} */ (details.querySelector('button[aria-pressed="true"]') || details.querySelector('button:not(:disabled)') || summary);
            target?.focus({ preventScroll: true });
        });
        node('cardboardMarket')?.addEventListener('keydown', event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            const source = /** @type {HTMLElement} */ (event.target);
            const shelf = source.closest?.('.compact-market-facilities');
            if (!shelf || shelf.scrollWidth <= shelf.clientWidth + 1) return;
            const firstItem = shelf.querySelector('.compact-market-item');
            const step = Math.max(160, Math.round(firstItem?.getBoundingClientRect?.().width || shelf.clientWidth * 0.8));
            const direction = event.key === 'ArrowRight' ? 1 : -1;
            const motion = reducedMotionEnabled() ? 'auto' : 'smooth';
            event.preventDefault();
            shelf.scrollBy({ left: direction * step, behavior: /** @type {ScrollBehavior} */ (motion) });
        });
        const onDisclosureToggle = event => {
            const details = /** @type {HTMLDetailsElement} */ (event.target);
            if (details.matches?.('.compact-market-goal-disclosure')) syncMarketSections();
            if (!details.matches?.(disclosureSelector) || !details.open) return;
            closeDisclosures(details);
            facts?.closeLog?.();
        };
        for (const root of [node('cardboardBoard'), node('cardboardMarketDialog')]) {
            root?.addEventListener('toggle', onDisclosureToggle, true);
        }
        const clearHiddenFeedback = () => {
            if (document.hidden || node('gameScreen')?.style.display === 'none') {
                closeTown(false);
                closeMarket(false);
                previousChoice = null;
                choiceInitialized = false;
                clearFeedback();
                feedback?.reset();
            }
        };
        node('cardboardChoiceJump')?.addEventListener('click', () => {
            node('diceChoose')?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
            const button = /** @type {HTMLButtonElement | null} */ (node('diceChoose')?.querySelector('button:not(:disabled)'));
            button?.focus({ preventScroll: true });
        });
        node('cardboardSeats')?.addEventListener('click', event => {
            const launcher = /** @type {HTMLElement} */ (event.target).closest?.('[data-cardboard-town]');
            if (launcher) openTown(launcher);
        });
        node('cardboardTownClose')?.addEventListener('click', () => closeTown());
        node('cardboardTownDialog')?.addEventListener('close', finishTownClose);
        node('cardboardTownDialog')?.addEventListener('click', event => {
            if (event.target === event.currentTarget) closeTown();
        });
        node('cardboardMarketClose')?.addEventListener('click', () => closeMarket());
        node('cardboardPurchaseMarket')?.addEventListener('click', () => openMarket());
        node('cardboardMarketFacilitiesTab')?.addEventListener('click', () => selectMarketSection(false));
        node('cardboardMarketLandmarksTab')?.addEventListener('click', () => selectMarketSection(true));
        node('cardboardMarketDialog')?.addEventListener('cancel', event => {
            event.preventDefault();
            closeMarket();
        });
        node('cardboardMarketDialog')?.addEventListener('close', () => {
            if (ignoredMarketCloseEvents > 0) { ignoredMarketCloseEvents--; return; }
            finishMarketClose();
        });
        node('cardboardMarketDialog')?.addEventListener('click', event => {
            if (event.target === event.currentTarget) closeMarket();
        });
        node('cardboardCompareToggle')?.addEventListener('click', () => PlazaField.toggleComparison());
        const moreMenu = /** @type {HTMLDetailsElement | null} */ (node('cardboardMoreMenu'));
        const closeMoreMenu = restoreFocus => {
            if (!moreMenu?.open) return;
            moreMenu.open = false;
            if (restoreFocus) moreMenu.querySelector('summary')?.focus({ preventScroll: true });
        };
        moreMenu?.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !moreMenu.open) return;
            event.preventDefault();
            closeMoreMenu(true);
        });
        moreMenu?.addEventListener('click', event => {
            const action = /** @type {HTMLElement} */ (event.target).closest?.('button[data-ui-action]');
            if (action) closeMoreMenu(false);
        });
        document.addEventListener('pointerdown', event => {
            if (moreMenu?.open && !moreMenu.contains(/** @type {Node} */ (event.target))) closeMoreMenu(false);
        });
        document.addEventListener('visibilitychange', clearHiddenFeedback);
        let wasReducedMotion = reducedMotionEnabled();
        const updateMotionFeedback = (reduced = reducedMotionEnabled()) => {
            if (reduced && !wasReducedMotion) clearFeedback();
            wasReducedMotion = reduced;
        };
        window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
            // A queued reduce event still cancels feedback if the OS preference
            // has already changed back by the time this callback is delivered.
            updateMotionFeedback(event.matches || reducedMotionEnabled());
        });
        new MutationObserver(() => updateMotionFeedback()).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        new MutationObserver(() => {
            if (effectSpeed() !== 'minimal') return;
            activeReplayGuard = null;
            activationTags?.clear();
            transfers?.clear();
            clearAdditionalActivationCues();
            node('cardboardEventDetails')?.classList.remove('cardboard-preview-playing');
        }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-animation-speed'] });
        new MutationObserver(clearHiddenFeedback).observe(node('gameScreen'), { attributes: true, attributeFilter: ['style'] });
        node('cardboardRoster').addEventListener('click', event => {
            const button = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (event.target).closest('[data-cardboard-player-index]'));
            if (!button) return;
            facts?.onUserInspection?.();
            selectedIndex = Number(button.dataset.cardboardPlayerIndex);
            scrollMemory.capture('roster', node('cardboardRoster'));
            draw();
            tableCamera?.focusSeat(selectedIndex);
        });
        node('cardboardRoster').addEventListener('keydown', event => {
            const key = event.key;
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key) || event.altKey || event.ctrlKey || event.metaKey) return;
            const source = /** @type {HTMLElement} */ (event.target).closest?.('.cardboard-roster-seat');
            if (!source) return;
            const seats = Array.from(node('cardboardRoster').querySelectorAll('.cardboard-roster-seat'));
            const index = seats.indexOf(source);
            if (index < 0 || seats.length < 2) return;
            const nextIndex = key === 'Home' ? 0 : key === 'End' ? seats.length - 1
                : (index + (key === 'ArrowRight' ? 1 : -1) + seats.length) % seats.length;
            event.preventDefault();
            const nextSeat = /** @type {HTMLButtonElement | undefined} */ (seats[nextIndex]);
            nextSeat?.focus({ preventScroll: true });
            nextSeat?.click();
        });
        const captureThemeFocus = () => {
            const active = /** @type {HTMLElement | null} */ (document.activeElement);
            const marketFocus = active?.closest?.('#cardboardMarket, #buildMenu') ? {
                action: active.dataset.action, cardName: active.dataset.cardName,
                landmarkName: active.dataset.landmarkName, cardFilter: active.dataset.cardFilter,
            } : null;
            return { active, marketFocus };
        };
        document.addEventListener('design-theme-will-change', () => {
            closeTown(false);
            themeFocus = captureThemeFocus();
            // Capture before the outgoing theme's CSS hides its scroll boxes.
            if (enabled() && mounted) {
                scrollMemory.capture('market', node('cardboardMarket'));
                scrollMemory.capture('roster', node('cardboardRoster'));
                node('cardboardSeats').querySelectorAll('.cardboard-player').forEach(panel =>
                    scrollMemory.capture(`player:${/** @type {HTMLElement} */ (panel).dataset.playerIndex}`, panel));
            }
        });
        document.addEventListener('design-theme-change', () => {
            closeMoreMenu(false);
            const { active, marketFocus } = themeFocus || captureThemeFocus();
            themeFocus = null;
            if (!enabled()) detach();
            draw();
            facts?.refreshMarket?.();
            if (marketFocus?.action) {
                const market = node(enabled() ? 'cardboardMarket' : 'buildMenu');
                const target = Array.from(market?.querySelectorAll('button') || []).find(button =>
                    !button.disabled && button.dataset.action === marketFocus.action &&
                    button.dataset.cardName === marketFocus.cardName &&
                    button.dataset.landmarkName === marketFocus.landmarkName &&
                    button.dataset.cardFilter === marketFocus.cardFilter);
                focusVisible(target || node('gameDesignThemeSelect'));
            } else if (active?.isConnected) active.focus({ preventScroll: true });
        });
    }

    function focusVisible(target) {
        if (!target) return;
        for (let parent = target.parentElement; parent; parent = parent.parentElement) {
            if (parent.tagName === 'DETAILS' && target.tagName !== 'SUMMARY') parent.open = true;
        }
        target.focus({ preventScroll: true });
    }

    function replacePlayerHtml(panel, html) {
        if (renderedHtml.get(panel) === html && panel.childNodes.length) return;
        const template = document.createElement('template');
        template.innerHTML = html;
        const next = Array.from(template.content.children);
        const current = Array.from(panel.children);
        if (current.length !== next.length || current.some((part, index) =>
            part.tagName !== next[index].tagName || part.className !== next[index].className)) {
            replaceHtml(panel, html);
            for (const part of Array.from(panel.children)) renderedHtml.set(part, part.innerHTML);
            return;
        }
        // A balance/header refresh must not rebuild unchanged card SVGs. Keep
        // their loaded external artwork, focus, and in-flight presentation.
        renderedHtml.set(panel, html);
        current.forEach((part, index) => {
            const label = next[index].getAttribute('aria-label');
            if (label !== null) part.setAttribute('aria-label', label);
            replaceHtml(part, next[index].innerHTML);
        });
    }

    function replaceHtml(element, html) {
        // Native details.open and normalized HTML entities change innerHTML
        // without changing the requested content. Do not replace a focused
        // disclosure just because the user opened it between renders.
        if (renderedHtml.get(element) === html && (!html || element.childNodes.length)) return;
        renderedHtml.set(element, html);
        const active = document.activeElement;
        const focused = element.contains(active) ? /** @type {HTMLElement} */ (active) : null;
        const action = focused?.dataset.action;
        const card = focused?.dataset.cardName;
        const landmark = focused?.dataset.landmarkName;
        const seat = focused?.dataset.cardboardPlayerIndex;
        const town = focused?.dataset.cardboardTown;
        const filter = focused?.dataset.cardFilter;
        const summaryFocused = focused?.tagName === 'SUMMARY';
        const disclosureClass = summaryFocused ? focused.parentElement?.className : null;
        const scrollTop = element.scrollTop;
        const scrollLeft = element.scrollLeft;
        const childScroll = ['.cardboard-cards', '.cardboard-landmarks', '.compact-market-facilities', '.cardboard-roster'].map(selector => ({
            selector, top: element.querySelector(selector)?.scrollTop || 0,
            left: element.querySelector(selector)?.scrollLeft || 0,
        }));
        const disclosures = ['.compact-market-filter-disclosure', '.compact-market-goal-disclosure'].map(selector => ({
            selector, open: (/** @type {HTMLDetailsElement | null} */ (element.querySelector(selector)))?.open,
        }));
        const template = document.createElement('template');
        template.innerHTML = html;
        // Preserve unchanged external SVG nodes even when activation, balance,
        // stock, filters or purchase buttons change around them.
        UiBuildMenu.patchPresentationChildren(element, template.content);
        for (const disclosure of disclosures) {
            const child = /** @type {HTMLDetailsElement | null} */ (element.querySelector(disclosure.selector));
            if (child && disclosure.open !== undefined) child.open = disclosure.open;
        }
        element.scrollTop = scrollTop;
        element.scrollLeft = scrollLeft;
        for (const position of childScroll) {
            const child = element.querySelector(position.selector);
            if (child) { child.scrollTop = position.top; child.scrollLeft = position.left; }
        }
        if (!focused) return;
        const buttons = Array.from(element.querySelectorAll('button'));
        const matchesFocus = button => town !== undefined ? button.dataset.cardboardTown === town
            : seat !== undefined ? button.dataset.cardboardPlayerIndex === seat
            : button.dataset.action === action && button.dataset.cardName === card &&
                button.dataset.landmarkName === landmark && button.dataset.cardFilter === filter;
        let target = summaryFocused
            ? Array.from(element.querySelectorAll('details')).find(details => details.className === disclosureClass)?.querySelector('summary')
            : buttons.find(button => !button.disabled && matchesFocus(button));
        if (!target && ['buildCard', 'buildLandmark'].includes(action)) {
            target = buttons.find(button => !button.disabled && button.dataset.action === action) ||
                (/** @type {HTMLDialogElement | null} */ (node('cardboardMarketDialog'))?.open ? node('cardboardMarketClose') : null);
        }
        focusVisible(target);
    }

    function validateResultReplay() {
        if (!activeReplayGuard || activeReplayGuard()) return;
        activeReplayGuard = null;
        activationTags?.clear();
        transfers?.clear();
        node('cardboardEventDetails')?.classList.remove('cardboard-preview-playing');
    }

    function playResultReplay() {
        if (effectSpeed() === 'minimal') return;
        const result = replayResult;
        const game = facts?.game;
        if (!result || result.game !== game || result.session !== session || result.turn !== game.turnCount ||
                result.actor !== game.currentPlayerIndex || facts.replaying || !mounted || !enabled() || document.hidden) return;
        activationTags?.clear();
        transfers?.clear();
        const viewport = node('cardboardTableViewport');
        const bounds = tableCamera ? viewport?.getBoundingClientRect() : null;
        let fitted = false;
        if (tableCamera && bounds && bounds.width <= 340 && !reducedMotionEnabled() &&
                viewport.dataset.tableMode !== 'overview') {
            const seats = node('cardboardSeats');
            const owners = new Set((result.events.activations || []).filter(event => event.facility).map(event =>
                Number.isInteger(event.owner) ? event.owner : event.to ?? event.from).filter(Number.isInteger));
            const hiddenOwner = [...owners].some(owner => {
                const rect = seats?.querySelector(`[data-player-index="${owner}"]`)?.getBoundingClientRect();
                return rect && (rect.left >= bounds.right || rect.right <= bounds.left ||
                    rect.top >= bounds.bottom || rect.bottom <= bounds.top);
            });
            if (owners.size > 1 && hiddenOwner) { tableCamera.fit('navigation', true); fitted = true; }
        }
        const log = game.log;
        const phase = game.phase;
        const rerolled = game.usedReroll === true;
        const firstEntry = log[0], lastEntry = log[log.length - 1], length = log.length;
        const stillCurrent = () => mounted && enabled() && !document.hidden && !facts?.replaying &&
            facts?.game === game && session === result.session && game.turnCount === result.turn &&
            game.currentPlayerIndex === result.actor && game.phase === phase && (game.usedReroll === true) === rerolled &&
            game.log === log && log.length === length && log[0] === firstEntry && log[log.length - 1] === lastEntry;
        activeReplayGuard = stillCurrent;
        const begin = () => {
            if (effectSpeed() === 'minimal' || activeReplayGuard !== stillCurrent || !stillCurrent() ||
                    (fitted && (viewport.dataset.tableMode !== 'overview' || !node('cardboardEventDetails')?.hasAttribute('open')))) return;
            const details = node('cardboardEventDetails');
            details?.classList.remove('cardboard-preview-playing');
            if (!reducedMotionEnabled()) {
                void details?.offsetWidth;
                details?.classList.add('cardboard-preview-playing');
            }
            if (!activationTags && typeof CardBoardActivationTags !== 'undefined') {
                activationTags = CardBoardActivationTags.create({ container: node('cardboardBoard'), viewport: node('cardboardTableViewport') });
            }
            activationTags?.play({ events: result.events, players: game.players, reducedMotion: reducedMotionEnabled(), delayMs: 0, speedScale: effectScale(),
                isCurrent: () => activeReplayGuard === stillCurrent && stillCurrent() });
            transfers?.play({ container: node('cardboardBoard'), summaryContainer: node('cardboardDiceReceipt'), events: result.events, delayMs: 0, speedScale: effectScale() });
        };
        if (fitted) globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(begin));
        else begin();
    }

    function updateCurrentResult(events, game, selfIndex) {
        const result = node('cardboardCurrentResult');
        if (!result) return;
        const construction = events.important?.find(event => ['build', 'landmark'].includes(event.kind));
        const constructionName = construction?.message?.match(/^(?:🏗️|🏆)\s+(.+)を建設！$/u)?.[1];
        const facilities = new Map();
        for (const activation of events.activations || []) {
            if (!activation.facility || !activation.subject) continue;
            const owner = Number.isInteger(activation.owner) ? activation.owner
                : activation.to !== null ? activation.to : activation.from;
            const key = activation.activation || `${owner}:${activation.subject}`;
            const previous = facilities.get(key);
            facilities.set(key, {
                name: activation.subject,
                count: Math.max(previous?.count || 0, Number.isSafeInteger(activation.count) ? activation.count : 1),
            });
        }
        const names = [...new Set([...facilities.values()].map(facility => facility.name))];
        const count = [...facilities.values()].reduce((sum, facility) => sum + facility.count, 0);
        const balanceIndex = Number.isInteger(selfIndex) ? selfIndex : game.currentPlayerIndex;
        const balance = events.balances?.find(entry => entry.index === balanceIndex);
        const net = Number.isSafeInteger(balance?.facilityNet) ? balance.facilityNet : 0;
        const parts = [];
        if (events.dice) parts.push(`出目 ${events.dice.harbor ? `${events.dice.base}→${events.dice.effective}（港+2）` : events.dice.effective ?? events.dice.base}${events.dice.rerolled ? '（振り直し）' : ''}`);
        if (count) parts.push(`施設${count}回：${names.slice(0, 3).join('・')}${names.length > 3 ? `ほか${names.length - 3}種類` : ''}`);
        if (events.dice) {
            const changes = (events.balances || []).flatMap(entry => {
                const change = entry.income - entry.payment;
                const player = game.players[entry.index];
                return player && Number.isSafeInteger(change) && change !== 0
                    ? [`${player.name} ${change > 0 ? '+' : ''}${change}コイン`] : [];
            });
            if (changes.length) parts.push(changes.join('、'));
            else if (!events.incomplete) parts.push('コインの増減なし');
        }
        if (constructionName) parts.push(`${game.players[construction.actorIndex]?.name || 'プレイヤー'}が${constructionName}${construction.kind === 'landmark' ? 'を完成' : 'を建設'}`);
        if (events.incomplete) parts.push('一部の収支は内訳で確認');
        result.textContent = parts.join(' · ');
        result.hidden = !events.dice && !constructionName;
        result.dataset.kind = constructionName ? 'build' : events.dice ? 'roll' : 'idle';
        result.dataset.net = String(net);
        result.dataset.largeIncome = String(net >= 5);
        const details = node('cardboardEventDetails');
        const summary = details?.querySelector('summary');
        if (!details || !summary) return;
        const hasResult = Boolean(events.dice || constructionName);
        if (!hasResult || constructionName) {
            details.classList.remove('cardboard-preview-playing');
            node('cardboardDiceConfirmation')?.remove();
        }
        details.dataset.hasResult = String(hasResult);
        details.dataset.largeIncome = String(net >= 5);
        summary.dataset.net = String(net);
        summary.dataset.largeIncome = String(net >= 5);
        if (!hasResult) {
            details.dataset.activationPreview = 'false';
            summary.textContent = '出目・収支';
            summary.removeAttribute('aria-label');
            summary.removeAttribute('title');
            return;
        }
        const headingText = constructionName
            ? construction.kind === 'landmark' ? '目標完成' : '建設完了'
            : `${events.dice.harbor ? `港${events.dice.base}→${events.dice.effective}` : `出目${events.dice.effective ?? events.dice.base}`}`;
        const detailText = constructionName || `施設${count}回・${events.incomplete ? '確認分' : '収支'}`;
        let heading = summary.querySelector('.cardboard-result-heading');
        let detail = summary.querySelector('.cardboard-result-detail');
        if (!heading || !detail) {
            heading = document.createElement('span');
            heading.className = 'cardboard-result-heading';
            detail = document.createElement('span');
            detail.className = 'cardboard-result-detail';
            summary.replaceChildren(heading, detail);
        }
        const preview = constructionName ? '' : UiCardBoard.buildActivationPreviewHtml(events, game.players, {
            cards: CARDS, escapeHtml: facts.escapeHtml, renderFacilityArt: UiBuildMenu.renderFacilityArt, limit: 8,
        });
        details.dataset.activationPreview = String(Boolean(preview));
        heading.textContent = preview ? `${headingText} · 施設${count}回` : headingText;
        if (preview) replaceHtml(detail, `<span class="cardboard-result-overview">${facts.escapeHtml(detailText)}</span>${preview}`);
        else detail.textContent = detailText;
        summary.setAttribute('aria-label', `${result.textContent}。出目と収支を確認`);
        summary.title = result.textContent;


    }

    function draw() {
        validateResultReplay();
        if (!facts || !node('cardboardBoard')) return;
        const { game, escapeHtml, enabledLandmarks, getEffectText } = facts;
        if (!game?.players?.length) return;
        const builtLandmarks = game.players.map(player => Object.keys(player.landmarks || {}).filter(name => player.landmarks[name] === true));
        const newlyBuiltLandmarks = !facts.replaying && previousBuiltLandmarks
            ? builtLandmarks.flatMap((names, index) => names.filter(name => !previousBuiltLandmarks[index]?.includes(name)).map(name => ({ index, name })))
            : [];
        previousBuiltLandmarks = builtLandmarks;
        const newlyBuiltCards = collectNewFacilityBuilds(game, facts.replaying, facts.session);
        if (!enabled()) { detach(); return; }
        const buildMilestones = [
            ...newlyBuiltCards.map(build => ({ playerIndex: build.playerIndex, name: build.name, landmark: false })),
            ...newlyBuiltLandmarks.map(build => ({ playerIndex: build.index, name: build.name, landmark: true })),
        ];
        if (buildMilestones.length) {
            facts.onBuildMilestones?.(buildMilestones);
            const announcer = node('buildStatusAnnouncer');
            if (announcer) {
                const announcements = buildMilestones.map(build => {
                    const playerName = game.players[build.playerIndex]?.name || `席${build.playerIndex + 1}`;
                    return build.landmark
                        ? `${playerName}がランドマーク「${build.name}」を完成させました`
                        : `${playerName}が施設「${build.name}」を建設しました`;
                });
                buildAnnouncement = announcements.join('。');
                announcer.textContent = buildAnnouncement;
            }
        }
        if (!mounted) {
            const actions = document.querySelector('#gameScreen .game-action-panel');
            if (actions) {
                actionOrigin = document.createComment('cardboard action origin');
                actions.parentNode.insertBefore(actionOrigin, actions);
                node('cardboardActionSlot').appendChild(actions);
                const toolbar = actions.querySelector('.game-action-toolbar');
                if (toolbar) {
                    toolbarOrigin = document.createComment('cardboard toolbar origin');
                    toolbar.parentNode.insertBefore(toolbarOrigin, toolbar);
                    node('cardboardMoreMenuContent').appendChild(toolbar);
                }
            }
            const guide = node('tutorialBox');
            if (guide) {
                guideOrigin = document.createComment('cardboard guide origin');
                guide.parentNode.insertBefore(guideOrigin, guide);
                node('cardboardControls').appendChild(guide);
            }
            node('cardboardBoard').classList.add('cardboard-card-table');
            node('cardboardBoard').hidden = false;
            mounted = true;
        }
        ensureTable();
        const validIndex = index => Number.isInteger(index) && index >= 0 && index < game.players.length;
        const currentIndex = validIndex(game.currentPlayerIndex) ? game.currentPlayerIndex : 0;
        const turnLabel = node('cardboardTurnLabel');
        const turnName = `${game.players[currentIndex].name}の手番`;
        if (turnLabel && turnLabel.textContent !== turnName) turnLabel.textContent = turnName;
        if (buildNoticeContext && (buildNoticeContext.session !== session || buildNoticeContext.turn !== game.turnCount ||
                buildNoticeContext.actor !== currentIndex || facts.replaying || game.phase !== GAME_PHASES.BUILD)) {
            clearBuildNotice();
            clearBuildFlight();
            purchaseOrigin = null;
        }
        const selfIndex = validIndex(facts.selfIndex) ? facts.selfIndex : null;
        const turnChanged = focusTurnIndex !== currentIndex;
        if (turnChanged) {
            selectedIndex = currentIndex;
            focusTurnIndex = currentIndex;
        }
        if (!validIndex(selectedIndex)) selectedIndex = selfIndex ?? currentIndex;
        const newRoll = feedback?.refresh(facts) === true;
        const events = turnEventsFor(game, facts.display);
        updateCurrentResult(events, game, selfIndex);
        replayResult = { events, game, session, turn: game.turnCount, actor: currentIndex };
        const freshResultLogs = feedback?.takeResultLogs() || [];
        const freshEvents = freshResultLogs.length ? UiTurnEvents.project(freshResultLogs, {
            players: game.players, turnPlayerIndex: currentIndex, display: facts.display,
            cardNames: CARDS.map(card => card.name), landmarkNames: Player.landmarkNames(), maxActivations: 1000,
        }) : null;
        const freshDiceResolution = freshResultLogs.some(entry => entry.type === LOG_TYPES.DICE && entry.diceResolution);
        if (newRoll) node('cardboardBoard')?.style.setProperty('--cardboard-event-lead', '0ms');
        // Feedback consumes only newly appended consequences after a pending
        // choice. Never pulse the older facilities retained in the turn receipt.
        const additionalActivations = new Map();
        if (!newRoll && freshEvents && !facts.replaying && !feedback?.wasInvalidated()) {
            for (const event of freshEvents.activations) {
                const owner = Number.isInteger(event.owner) ? event.owner : event.to !== null ? event.to : event.from;
                if (!event.facility || !Number.isInteger(owner) || !event.subject) continue;
                const key = JSON.stringify([owner, event.subject]);
                if (!additionalActivations.has(key)) additionalActivations.set(key, additionalActivations.size);
            }
        }
        if (newRoll || freshResultLogs.length) {
            node('cardboardDiceConfirmation')?.remove();
            activationTags?.clear();
            clearAdditionalActivationCues();
            node('cardboardEventDetails')?.classList.remove('cardboard-preview-playing');
        }
        const eventFocusSeatIndex = UiCardBoard.eventFocusSeatIndex(
            game.players.length,
            buildMilestones,
            (newRoll || freshResultLogs.length > 0) && !facts.replaying
                ? freshEvents?.activations || events.activations : [],
        );
        if (validIndex(eventFocusSeatIndex)) selectedIndex = eventFocusSeatIndex;
        if (facts.replaying || feedback?.wasInvalidated()) clearFeedback();
        else if (!newRoll && node('cardboardBoard')?.classList.contains('cardboard-new-roll')) {
            node('cardboardBoard')?.classList.add('cardboard-roll-reviewed');
        }
        const choice = [GAME_PHASES.SELECT_DICE, GAME_PHASES.REROLL_CONFIRM, GAME_PHASES.HARBOR_CHOICE].includes(game.phase)
            && currentIndex === selfIndex ? `${game.turnCount}:${currentIndex}:${game.phase}` : null;
        if (choiceInitialized && choice && choice !== previousChoice && !facts.replaying) {
            const currentFacts = facts;
            queueMicrotask(() => {
                if (enabled() && facts === currentFacts && !facts.replaying && previousChoice === choice && !document.hidden && node('gameScreen')?.style.display !== 'none') {
                    node('diceChoose')?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
                }
            });
        }
        previousChoice = choice;
        choiceInitialized = true;
        if (node('cardboardChoiceJump')) node('cardboardChoiceJump').hidden = !choice;
        replaceHtml(node('cardboardRoster'), UiCardBoard.buildRosterHtml(game.players, {
            selfIndex, currentIndex, selectedIndex, focusMode: false, escapeHtml, enabledLandmarks, events,
            playerSettings: facts.playerSettings,
            renderPlayerKindIcon: UiPlayerDisplay.renderPlayerKindIcon,
            playerKindAccessibleLabel: UiPlayerDisplay.playerKindAccessibleLabel,
        }));
        scrollMemory.restore('roster', node('cardboardRoster'));
        updateRosterOverflow();
        if (validIndex(eventFocusSeatIndex)) {
            node('cardboardRoster')?.querySelector(`.cardboard-roster-seat[data-cardboard-player-index="${eventFocusSeatIndex}"]`)
                ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: reducedMotionEnabled() ? 'auto' : 'smooth' });
        }
        const seats = node('cardboardSeats');
        const ownerStructure = () => JSON.stringify(Array.from(seats.querySelectorAll('.cardboard-player')).map(panel => [
            /** @type {HTMLElement} */ (panel).dataset.playerIndex,
            Array.from(panel.querySelectorAll('.cardboard-card')).map(card => card.getAttribute('data-card-name')),
            Array.from(panel.querySelectorAll('.cardboard-landmark-built')).map(card => card.getAttribute('data-landmark-name')),
        ]));
        const previousOwnerStructure = ownerStructure();
        seats.dataset.playerCount = String(game.players.length);
        const board = node('cardboardBoard');
        board.dataset.playerCount = String(game.players.length);
        board.classList.remove('cardboard-focus-view');
        const indices = UiCardBoard.selectTableIndices(game.players.length);
        const others = indices.filter(index => index !== selfIndex);
        let removedFocusedPanel = false;
        seats.querySelectorAll('.cardboard-player').forEach(element => {
            const index = Number(/** @type {HTMLElement} */ (element).dataset.playerIndex);
            if (!indices.includes(index)) {
                scrollMemory.capture(`player:${index}`, element);
                if (element.contains(document.activeElement)) removedFocusedPanel = true;
                element.remove();
            }
        });
        for (const index of indices) {
            let panel = seats.querySelector(`.cardboard-player[data-player-index="${index}"]`);
            if (!panel) {
                panel = document.createElement('section');
                panel.className = 'cardboard-player';
                /** @type {HTMLElement} */ (panel).dataset.playerIndex = String(index);
                seats.appendChild(panel);
            }
            const position = index === selfIndex ? 'bottom'
                : others.length === 1 ? 'top'
                    : others.length === 2 ? (index === others[0] ? 'left' : 'right')
                        : index === others[0] ? 'left' : index === others[1] ? 'top' : 'right';
            panel.classList.toggle('cardboard-player-self', index === selfIndex);
            panel.classList.toggle('cardboard-player-current', index === currentIndex);
            panel.classList.toggle('cardboard-player-selected', index === selectedIndex);
            /** @type {HTMLElement} */ (panel).dataset.seatPosition = position;
            replacePlayerHtml(panel, UiCardBoard.buildPlayerHtml(game.players[index], {
                index, selfIndex, currentIndex, enabledLandmarks, escapeHtml, events, contentOnly: true,
                playerSettings: facts.playerSettings,
                renderPlayerKindIcon: UiPlayerDisplay.renderPlayerKindIcon,
                playerKindAccessibleLabel: UiPlayerDisplay.playerKindAccessibleLabel,
                renderFacilityArt: UiBuildMenu.renderTableFacilityArt,
                renderTownScenery: null,
                getEffectText,
            }));
            for (const landmark of newlyBuiltLandmarks) {
                if (landmark.index !== index) continue;
                const button = Array.from(/** @type {NodeListOf<HTMLElement>} */ (panel.querySelectorAll('.cardboard-landmark'))).find(item => item.dataset.landmarkName === landmark.name);
                if (!button) continue;
                presentBuildCue(button, index, landmark.name, true);
            }
            for (const button of Array.from(panel.querySelectorAll('.cardboard-card'))) {
                const key = JSON.stringify([index, button.getAttribute('data-card-name')]);
                if (additionalActivations.has(key)) showAdditionalActivationCue(button, additionalActivations.get(key));
            }
            scrollMemory.restore(`player:${index}`, panel);
            const newBuild = newlyBuiltCards.find(build => build.playerIndex === index);
            const activatedCard = newRoll || freshResultLogs.length > 0
                ? panel.querySelector('.cardboard-card-activated') : null;
            const builtCard = newBuild
                ? Array.from(/** @type {NodeListOf<HTMLElement>} */ (panel.querySelectorAll('.cardboard-card'))).find(item => item.dataset.cardName === newBuild.name)
                : null;
            const card = activatedCard || builtCard;
            const cardList = card?.closest('.cardboard-cards');
            if (card && cardList) {
                revealInScrollport(card, cardList);
                if (builtCard === card) presentBuildCue(card, index, newBuild.name, false);
            }
        }
        if (removedFocusedPanel) {
            (/** @type {HTMLElement | null} */ (node('cardboardRoster')?.querySelector(`[data-cardboard-player-index="${selectedIndex}"]`)))
                ?.focus({ preventScroll: true });
        }
        arrangeCompactStatus();
        tableLayout?.refresh({ selfIndex: selfIndex ?? 0, playerCount: game.players.length, session });
        tableCamera?.refresh({ selfIndex: selfIndex ?? currentIndex, currentIndex, session });
        if (previousOwnerStructure !== ownerStructure()) {
            // A new row on a rotated owner extends above its old world bounds.
            // Commit the new footprint and camera together before the next paint.
            tableLayout?.syncLayout();
            tableCamera?.syncLayout();
        }
        scheduleOwnerLabels();
        updateTown();
        const receipt = node('cardboardDiceReceipt');
        const disclosure = receipt.querySelector('details');
        const open = disclosure?.open;
        const previousDice = receipt.dataset.dice;
        const previousReceiptScroll = receipt.scrollTop;
        const dice = JSON.stringify([game.turnCount, currentIndex, events.dice]);
        const construction = events.important[0];
        const constructionMatch = ['build', 'landmark'].includes(construction?.kind)
            ? construction.message.match(/^(?:🏗️|🏆)\s+(.+)を建設！$/u) : null;
        const constructionPlayer = constructionMatch && game.players[construction.actorIndex];
        const headlineHtml = constructionPlayer ? UiCardBoard.buildConstructionReceiptHtml(constructionPlayer, {
            name: constructionMatch[1], landmark: construction.kind === 'landmark',
            enabledLandmarks, escapeHtml, renderFacilityArt: UiBuildMenu.renderFacilityArt,
        }) : '';
        // This enhances the current-turn receipt, without replaying a transient
        // construction event on redraw, Undo, restore, or theme changes.
        const replayHtml = events.dice && events.activations?.some(event => event.facility)
            ? '<button type="button" data-cardboard-replay-result>発動を順に確認</button>' : '';
        replaceHtml(receipt, replayHtml + UiTurnReceipt.buildHtml(events, escapeHtml, { headlineHtml, emphasizeIncome: true }));
        const nextDisclosure = receipt.querySelector('details');
        if (nextDisclosure) nextDisclosure.open = Boolean(open && receiptSession === session && previousDice === dice);
        receipt.scrollTop = freshResultLogs.length || previousDice !== dice ? 0 : previousReceiptScroll;
        receipt.dataset.dice = dice;
        receiptSession = session;
        if (freshResultLogs.length) {
            const announceResult = node('turnStatusAnnouncer');
            if (announceResult) {
                const participantName = index => Number.isInteger(index)
                    ? freshEvents.participantNames[index] || `席${index + 1}`
                    : index === 'pool' ? '分配プール' : '銀行';
                const diceText = freshEvents.dice
                    ? `出目${freshEvents.dice.values.length > 1
                        ? `${freshEvents.dice.values.join('+')}=${freshEvents.dice.base}`
                        : freshEvents.dice.base}${freshEvents.dice.harbor ? `、港効果後${freshEvents.dice.effective}` : ''}${freshEvents.dice.rerolled ? '、振り直し' : ''}`
                    : '出目の結果';
                const activationsById = new Map();
                const legacyFacilityRecords = [];
                for (const event of freshEvents.activations) {
                    if (!event.facility) continue;
                    if (!event.activation) { legacyFacilityRecords.push(event); continue; }
                    const repeats = Number.isSafeInteger(event.count) && event.count > 0 ? event.count : 1;
                    const previous = activationsById.get(event.activation);
                    activationsById.set(event.activation, previous
                        ? { ...previous, repeats: Math.max(previous.repeats, repeats) }
                        : { event, repeats });
                }
                const confirmedActivations = [...activationsById.values()];
                const facilityCount = confirmedActivations.reduce((total, activation) =>
                    Number.isSafeInteger(total + activation.repeats) ? total + activation.repeats : total, 0);
                const facilityNames = confirmedActivations.slice(0, 3).map(({ event }) =>
                    `${Number.isInteger(event.owner) ? `${participantName(event.owner)}の` : ''}${event.subject}`);
                const transferRoutes = (typeof CardBoardTransfers !== 'undefined'
                    ? CardBoardTransfers.project(freshEvents) : []).filter(route => route.amount > 0);
                const routes = transferRoutes.slice(0, 3).map(route => route.text);
                announceResult.textContent = [
                    freshEvents.actorName ? `${freshEvents.actorName}の結果` : '',
                    diceText,
                    facilityCount ? `施設発動${facilityCount}回${facilityNames.length ? `：${facilityNames.join('、')}` : ''}`
                        : legacyFacilityRecords.length ? `施設の発動記録${legacyFacilityRecords.length}件` : '施設発動なし',
                    ...routes,
                    transferRoutes.length > routes.length ? `ほか${transferRoutes.length - routes.length}件のコイン移動は画面の収支欄で確認` : '',
                    freshEvents.omittedActivations ? `ほか${freshEvents.omittedActivations}件は内訳で確認` : '',
                    freshEvents.incomplete ? '未集計の効果があります。内訳を確認してください' : '',
                ].filter(Boolean).join('。');
                resultAnnouncement = announceResult.textContent;
            }
            // Camera layout is queued earlier in this draw. Read the flight
            // endpoints after that layout, without replaying the result on redraw.
            if (transferFrame !== null) globalThis.cancelAnimationFrame(transferFrame);
            const sequence = ++transferSequence;
            const capturedSession = session;
            const capturedTurn = game.turnCount;
            const capturedActor = currentIndex;
            const capturedReroll = game.usedReroll === true;
            transferFrame = globalThis.requestAnimationFrame(() => {
                transferFrame = null;
                if (sequence !== transferSequence || !mounted || !enabled() || document.hidden ||
                        facts?.replaying || session !== capturedSession || facts?.game?.turnCount !== capturedTurn ||
                        facts?.game?.currentPlayerIndex !== capturedActor || (facts?.game?.usedReroll === true) !== capturedReroll ||
                        node('gameScreen')?.style.display === 'none') return;
                if (freshDiceResolution) {
                    // The turn greeting has served its purpose once the dice
                    // resolve. Give the result and real facilities the stage.
                    facts.onDiceResult?.();
                }
                if (newRoll && freshDiceResolution && freshEvents?.dice?.values?.length) {
                    node('cardboardDiceConfirmation')?.remove();
                    const dice = freshEvents.dice.values;
                    const confirmation = document.createElement('span');
                    confirmation.id = 'cardboardDiceConfirmation';
                    confirmation.className = 'cardboard-dice-confirmation';
                    confirmation.setAttribute('aria-hidden', 'true');
                    const total = document.createElement('span');
                    total.className = 'cardboard-confirmation-total';
                    total.textContent = dice.length === 1 ? `出目 ${dice[0]}` : `${dice.join(' + ')} = ${freshEvents.dice.base}`;
                    if (typeof UiDiceDisplay !== 'undefined') {
                        const faces = document.createElement('span');
                        faces.className = 'cardboard-confirmation-faces';
                        faces.innerHTML = dice.map(value => UiDiceDisplay.buildFaceHtml(value, { decorative: true })).join('');
                        confirmation.appendChild(faces);
                    }
                    confirmation.appendChild(total);
                    node('cardboardBoard').appendChild(confirmation);
                }
                activationTags?.clear();
                transfers?.play({ container: node('cardboardBoard'), overlayRoot: document.body, summaryContainer: node('cardboardDiceReceipt'),
                    events: freshEvents, simultaneous: true, delayMs: 0, speedScale: effectScale(),
                    reducedMotion: effectSpeed() === 'minimal' });
            });
        }
        if (newRoll) {
            if (feedbackTimer !== null) clearTimeout(feedbackTimer);
            const board = node('cardboardBoard');
            board.classList.remove('cardboard-new-roll', 'cardboard-roll-reviewed');
            // Reuse the loaded card artwork while starting this actual roll's
            // pulse afresh, including a quick reroll of the same facilities.
            if (!reducedMotionEnabled()) void board.offsetWidth;
            board.classList.add('cardboard-new-roll');


            feedbackTimer = setTimeout(() => {
                feedbackTimer = null;
                node('cardboardBoard')?.classList.remove('cardboard-new-roll', 'cardboard-roll-reviewed');
            // Collective feedback retains its existing bounded lifetime.
            // Only explicit review introduces facilities one at a time.
            }, CARDBOARD_ROLL_FEEDBACK_MS);
        }
        if ((newRoll || freshResultLogs.length > 0) && !facts.replaying &&
                currentIndex === selfIndex && game.phase === GAME_PHASES.BUILD && game.builtThisTurn !== true) {
            // The enclosing UI refreshes the board before rebuilding market
            // markup. Defer the reveal to updateMarket so it targets this roll.
            revealDiceCandidateAfterMarketUpdate = true;
            if (game.turnCount !== previousAutoMarketTurn || currentIndex !== previousAutoMarketActor) {
                previousAutoMarketTurn = game.turnCount;
                previousAutoMarketActor = currentIndex;
                schedulePortraitMarket(game);
            }
        }
    }

    function render(nextFacts) {
        initialize();
        if (nextFacts.session !== session) {
            detach();
            scrollMemory.clear();
            selectedIndex = null;
            focusTurnIndex = null;
            previousAutoMarketTurn = null;
            previousAutoMarketActor = null;
            previousChoice = null;
            previousBuiltLandmarks = null;
            choiceInitialized = false;
            clearFeedback();
            feedback?.reset();
            session = nextFacts.session;
        }
        facts = nextFacts;
        draw();
        updatePlayerOverflow();
    }
    function syncViewport() {
        const screen = node('gameScreen');
        if (!mounted || !enabled() || document.hidden || !screen?.getClientRects().length) return false;
        return tableCamera?.syncViewport() === true;
    }
    return Object.freeze({ render, updateMarket, syncViewport, detach, closeDisclosures, openMarket, closeMarket, suspendMarketForDetail, resumeMarketAfterDetail, closeTown, createScrollMemory, clearFeedback, ownerReceiptSpace, ownerReceiptScore, ownerReceiptCandidateClear, ownerReceiptSideCandidates, compareOwnerPlacementScores, snapOwnerPosition });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CardBoardField;
if (typeof window !== 'undefined') window.CardBoardField = CardBoardField;
