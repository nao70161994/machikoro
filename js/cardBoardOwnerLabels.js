'use strict';
/* global CardTableLayout, UiPlayerDisplay */

// Each table owns one geometry cache. A detached board must release its panels.
const CardBoardOwnerLabels = (() => {
    const {
        ownerGroupBracket, ownerReceiptSpace, ownerReceiptScore, ownerReceiptCandidateClear,
        ownerReceiptSideCandidates, snapOwnerPosition, compareOwnerPlacementScores,
    } = typeof CardTableLayout !== 'undefined' ? CardTableLayout : require('./cardTableLayout');

    function renderLink({ panel, index, ownRects, labelRect, obstacles, placed, layer, innerLeft, innerTop }) {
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
        const beside = link && ((labelRect.left + labelRect.right) / 2 < groupLeft || (labelRect.left + labelRect.right) / 2 > groupRight);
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
            return { svg, panel, cards: ownRects, label: labelRect, segment: [link.x, link.y, link.endX, link.endY] };
        }
        return null;
    }

    function create(node) {
        /** @type {CanvasRenderingContext2D | null} */
        let ownerLabelMeasure = null;
        let ownerLabelsGeometry = null;
        let ownerLabelsPanels = [];
        let ownerLabelsLayer = null;

        function clear() {
            const layer = node('cardboardOwnerLabels');
            layer?.replaceChildren();
            for (const panel of ownerLabelsPanels) {
                panel.classList.remove('cardboard-owner-labeled', 'cardboard-owner-bracketed');
            }
            ownerLabelsGeometry = null;
            ownerLabelsPanels = [];
            ownerLabelsLayer = null;
        }

        function update(players, visible) {
            const viewport = node('cardboardTableViewport');
            const layer = node('cardboardOwnerLabels');
            if (!viewport || !layer) return;
            const panels = Array.from(node('cardboardSeats')?.querySelectorAll('.cardboard-player') || []);
            if (!visible || panels.length > 4) {
                clear();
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
                players?.map(player => player.name), obstacles.map(rectKey),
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
                const player = players?.[index];
                if (!player) continue;
                const displayName = player.name || `席${index + 1}`;
                const seatLabelText = player.name ? `席${index + 1} · ${displayName}` : displayName;
                const labelText = UiPlayerDisplay.seatDisplayName(players, index) || displayName;
                const duplicateName = labelText !== displayName;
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
                const ownCards = cardGroups.find(group => group.panel === panel)?.rects || [];
                if (!ownCards.length) continue;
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
                const labelRect = { left, top, right: left + width, bottom: top + height };
                const bracket = renderLink({ panel, index, ownRects: ownCards, labelRect, obstacles, placed,
                    layer, innerLeft, innerTop });
                if (bracket) bracketCandidates.push(bracket);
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

        return Object.freeze({ update, clear });
    }
    return Object.freeze({ create, renderLink });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CardBoardOwnerLabels;
if (typeof window !== 'undefined') window.CardBoardOwnerLabels = CardBoardOwnerLabels;
