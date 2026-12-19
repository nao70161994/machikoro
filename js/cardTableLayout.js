'use strict';

// Presentation geometry only. Player order and game state remain untouched.
/** @typedef {{width: number, height: number}} CardTableFootprint */
/** @typedef {{market: number, rows: number, side: number | null, end: number | null, packing?: string, landmarkRail?: boolean}} CardTablePlan */
const CardTableLayout = (() => {
    /** @param {{top: CardTableFootprint, right: CardTableFootprint, bottom: CardTableFootprint, left: CardTableFootprint, market: CardTableFootprint, gap?: number, padding?: number}} options */
    function computePinwheelGeometry({ top, right, bottom, left, market, gap = 24, padding = 24 }) {
        const holeWidth = Math.max(market.width, ((bottom.width - gap - right.width) + (top.width - gap - left.width)) / 2);
        const holeHeight = Math.max(market.height, ((left.height - gap - bottom.height) + (right.height - gap - top.height)) / 2);
        const rects = {
            top: { ...top, x: holeWidth - top.width, y: -gap - top.height },
            right: { ...right, x: holeWidth + gap, y: holeHeight - right.height },
            bottom: { ...bottom, x: 0, y: holeHeight + gap },
            left: { ...left, x: -gap - left.width, y: 0 },
            market: { ...market, x: (holeWidth - market.width) / 2, y: (holeHeight - market.height) / 2 },
        };
        const values = Object.values(rects);
        const minX = Math.min(...values.map(rect => rect.x));
        const minY = Math.min(...values.map(rect => rect.y));
        const maxX = Math.max(...values.map(rect => rect.x + rect.width));
        const maxY = Math.max(...values.map(rect => rect.y + rect.height));
        return { width: maxX - minX + padding * 2, height: maxY - minY + padding * 2,
            hole: { width: holeWidth, height: holeHeight },
            rects: Object.fromEntries(Object.entries(rects).map(([name, rect]) => [name,
                { ...rect, x: rect.x - minX + padding, y: rect.y - minY + padding }])) };
    }

    // Spend only space already reserved between the owners. World extents and
    // owned-card size remain unchanged, including in the rotated pinwheel.
    function marketScaleWithinHole(market, hole, maximum = 1.5) {
        if (![market.width, market.height, hole.width, hole.height, maximum].every(Number.isFinite) ||
                market.width <= 0 || market.height <= 0) return 1;
        return Math.max(1, Math.min(maximum, hole.width / market.width, hole.height / market.height));
    }

    function endColumnCandidates({ wide, denseFour, densePortraitOpponents, denseWideOpponents }) {
        if (denseFour) return [4, 6, 8, 12, 18];
        if (wide) return denseWideOpponents ? [4, 6, 8, 12, 18] : [4, 6, 8, 12];
        return densePortraitOpponents ? [1, 2, 3, 4, 6, 8] : [1, 2, 3, 4];
    }

    // A small improvement in fit is not worth rearranging the entire table.
    // Compare scores measured for the current board, never a stale score.
    function retainLayoutScore(previousScore, bestScore) {
        return Number.isFinite(previousScore) && previousScore > 0 &&
            Number.isFinite(bestScore) && bestScore > 0 && previousScore >= bestScore * 0.97;
    }

    function preferPinwheelScore(crossScore, pinwheelScore, alreadyPinwheel, dense) {
        if (!Number.isFinite(crossScore) || crossScore <= 0 ||
            !Number.isFinite(pinwheelScore) || pinwheelScore <= 0) return false;
        return alreadyPinwheel ? retainLayoutScore(pinwheelScore, crossScore) :
            pinwheelScore / crossScore + 1e-9 >= (dense ? 1.08 : 1.05);
    }

    // On shallow four-seat tables the market may use one wide row.
    // Keep the same number of visible facilities and leave dense/reading views alone.
    function marketColumnCandidates({ wide, shallow, playerCount, reading, maximumCardCount, visibleMarketCards }) {
        if (!wide) return [2, 3, 1];
        if (shallow && playerCount === 4 && !reading && maximumCardCount <= 6 && visibleMarketCards > 6) {
            return [6, 4, Math.min(12, visibleMarketCards)];
        }
        return [6, 4];
    }

    function ownerColumnGap({ playerCount, wide, reading, maximumCardCount }) {
        if (reading || maximumCardCount < 13) return 8;
        // Dense overview: reclaim spacing inside each owner instead of
        // shrinking the card face. Leave full-size reading and other tables alone.
        if (playerCount === 4) return wide ? 4 : 6;
        return playerCount === 2 && wide ? 4 : 8;
    }

    function railColumnCandidates(chosenColumns, counts) {
        const maximum = Math.max(1, ...counts);
        return [...new Set([chosenColumns, 4, 6, 8, 12, 18].map(columns => Math.min(columns, maximum)))];
    }

    function seatPositions(indices, selfIndex) {
        const positions = new Map();
        if (!indices.length) return positions;
        const bottom = indices.includes(selfIndex) ? selfIndex : indices[0];
        positions.set(bottom, 'bottom');
        const opponents = indices.filter(index => index !== bottom);
        const order = opponents.length === 1 ? ['top']
            : opponents.length === 2 ? ['left', 'right'] : ['left', 'top', 'right'];
        opponents.forEach((index, i) => positions.set(index, order[i % order.length]));
        return positions;
    }

    function preferMarketPlan(chosen, bestScore, marketPlans, previousCandidate) {
        // Avoid a wide single-row market unless its measured native
        // footprint materially enlarges the entire table.
        if (chosen.market > 6) {
            const regular = [marketPlans.get(6), marketPlans.get(4)].filter(Boolean)
                .sort((left, right) => right.score - left.score)[0];
            if (regular && bestScore < regular.score * 1.05) {
                chosen = regular.plan;
                bestScore = regular.score;
            }
        }
        // A single market column sacrifices side-by-side comparison.
        // Adopt it only when cards become materially larger than the
        // best two-column layout, rather than winning a numerical tie.
        const twoColumns = marketPlans.get(2);
        const oneColumn = marketPlans.get(1);
        if (chosen.market === 1 && twoColumns && oneColumn.score < twoColumns.score * 1.08) {
            const alternatives = [...marketPlans].filter(([columns]) => columns !== 1).map(([, candidate]) => candidate);
            let preferred = alternatives[0];
            for (const candidate of alternatives.slice(1)) {
                if (candidate.score > preferred.score + 0.0001) preferred = candidate;
            }
            chosen = preferred.plan;
            bestScore = preferred.score;
        }
        // Preserve a valid prior arrangement when its current fit is
        // close enough. Do not undo the two-column market preference.
        if (previousCandidate && ((previousCandidate.plan.market !== 1 || chosen.market === 1) &&
            (previousCandidate.plan.market <= 6 || chosen.market > 6)) &&
            retainLayoutScore(previousCandidate.score, bestScore)) {
            chosen = previousCandidate.plan;
        }
        return chosen;
    }

    function create({ world, viewport, market, onLayout = () => {} }) {
        let state = { selfIndex: 0, playerCount: 0, session: null };
        let frame = 0;
        let destroyed = false;
        let retainedMarketHeight = 0;
        const observed = new Set();
        const ownerMeasurements = new WeakMap();
        let marketMeasurements = null;
        /** @type {CardTablePlan | null} */
        let lastSelection = null;
        let lastOverviewContext = '';
        /** @type {CardTablePlan | null} */
        let lastOverviewSelection = null;
        /** @type {{playerIndex: number, minScale: number, columns?: number} | null} */
        let readingSeat = null;
        const view = world.ownerDocument.defaultView;
        const setStyle = (element, name, value) => {
            if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
        };
        const observer = typeof view.ResizeObserver === 'function'
            ? new view.ResizeObserver(schedule) : null;
        function observe(element) {
            if (!element || observed.has(element)) return;
            observed.add(element);
            observer?.observe(element);
        }
        function schedule() {
            if (!destroyed && !frame) frame = view.requestAnimationFrame(layout);
        }
        function assignSeats(panels, selfIndex) {
            const sides = { bottom: [], left: [], top: [], right: [] };
            const indices = panels.map(panel => Number(panel.dataset.playerIndex));
            const positions = seatPositions(indices, selfIndex);
            panels.forEach((panel, i) => sides[positions.get(indices[i])].push(panel));
            return sides;
        }
        function layout() {
            frame = 0;
            if (destroyed || !world.isConnected || !world.contains(market)) return;
            // Candidate shapes write styles below. Snapshot the unchanged
            // viewport once so cache keys and scoring do not flush those writes.
            const viewportWidth = viewport.clientWidth;
            const viewportHeight = viewport.clientHeight;
            if (!viewportWidth || !viewportHeight) return;
            const panels = [...world.children].filter(element => element.matches('.cardboard-player[data-player-index]'));
            if (!panels.length) return;
            const live = new Set([world, viewport, market, ...panels]);
            for (const element of observed) {
                if (!live.has(element)) {
                    observer?.unobserve(element);
                    observed.delete(element);
                }
            }
            panels.forEach(observe);
            const wide = viewportWidth > viewportHeight;
            const shallow = viewportWidth / viewportHeight > 2.2;
            const oppositeOnly = panels.length === 2;
            // Two opposite owners need no corner clearance. Reclaim that
            // empty rim on shallow screens before shrinking every card.
            const compactOpponents = oppositeOnly && shallow;
            const gap = compactOpponents ? 16 : 24;
            const padding = compactOpponents ? 12 : 24;
            // Make room for upright owner names in the actual four-seat layout.
            // Use up to a two-line label (38 CSS px) at either edge, keeping
            // the established 276px minimum for the cards when space permits.
            const labelMargin = !readingSeat && panels.length === 4 && viewportWidth <= 312 && viewportHeight <= 440
                ? Math.min(38, Math.max(0, (viewportHeight - 276) / 2)) : 0;
            const packingHeight = viewportHeight - 2 * labelMargin;
            // A tall screen needs a narrower centre, otherwise its width
            // determines the fit scale and leaves most of the height unused.
            const sides = assignSeats(panels, state.selfIndex);
            const marketAtHome = !!market.querySelector('#cardboardMarket');
            const marketRows = oppositeOnly && shallow ? 1 : 2;
            const defaultVisibleMarketCards = (wide ? 6 : 2) * marketRows;
            const displayedMarketCards = market.querySelectorAll('.compact-market-facilities .compact-market-item').length;
            // Filtering changes the shelf's presentation, never market stock.
            // Keep one row for an empty-result explanation, and retain the
            // established multi-player geometry beyond four owners.
            const visibleMarketCards = panels.length <= 4
                ? Math.max(1, Math.min(defaultVisibleMarketCards, displayedMarketCards)) : defaultVisibleMarketCards;
            const rowsFor = columns => Math.max(1, Math.ceil(visibleMarketCards / columns));
            const angles = { bottom: 0, left: 90, top: 180, right: 270 };
            const nativeWidthFor = columns => columns * 160 + (columns - 1) * 8 + 16;
            // Candidate shapes change styles only. Snapshot the collections once
            // per layout so every candidate sees the same current inventory.
            const inventory = new Map(panels.map(panel => [panel, {
                cards: panel.querySelectorAll('.cardboard-card').length,
                built: panel.querySelectorAll('.cardboard-landmark-built').length,
            }]));
            const countFor = panel => inventory.get(panel).cards;
            const facilityColumnGap = ownerColumnGap({ playerCount: panels.length, wide, reading: !!readingSeat,
                maximumCardCount: Math.max(...panels.map(countFor)) });
            const ownerWidthFor = columns => columns * 160 + (columns - 1) * facilityColumnGap + 16;
            function applyOwnerShape(panel, columns, rail = false) {
                const built = inventory.get(panel).built;
                rail = rail && built > 0;
                if (rail) panel.dataset.tableLandmarkRail = 'true';
                else delete panel.dataset.tableLandmarkRail;
                setStyle(panel, 'display', rail ? 'grid' : 'flex');
                const railWidth = built ? built * 82 + Math.max(0, built - 1) * 6 : 0;
                setStyle(panel, '--table-owner-columns', String(columns));
                setStyle(panel, '--table-owner-column-gap', `${facilityColumnGap}px`);
                setStyle(panel, '--table-facility-width', `${ownerWidthFor(columns) - 16}px`);
                setStyle(panel, '--table-landmark-width', `${railWidth}px`);
                setStyle(panel, 'width', `${ownerWidthFor(columns) + (railWidth && rail ? railWidth + 16 : 0)}px`);
            }
            function ownerSize(panel, columns, rail = false) {
                const key = JSON.stringify([countFor(panel), inventory.get(panel).built,
                    // The table hides the balance/turn HUD. Only the visible
                    // heading can change this header's measured footprint.
                    panel.querySelector('.cardboard-player-heading')?.textContent,
                    viewportWidth, viewportHeight, facilityColumnGap,
                    world.ownerDocument.body?.className, world.ownerDocument.documentElement.className]);
                let history = ownerMeasurements.get(panel);
                if (!history) {
                    history = new Map();
                    ownerMeasurements.set(panel, history);
                }
                const sizes = history.get(key) || new Map();
                // Retain only exact geometry/style contexts, most recently used last.
                history.delete(key);
                history.set(key, sizes);
                if (history.size > 3) history.delete(history.keys().next().value);
                const shapeKey = `${columns}:${rail}`;
                if (!sizes.has(shapeKey)) {
                    applyOwnerShape(panel, columns, rail);
                    sizes.set(shapeKey, { nativeWidth: panel.offsetWidth, nativeHeight: panel.offsetHeight });
                }
                return sizes.get(shapeKey);
            }
            function marketSize(columns, rows = rowsFor(columns)) {
                const key = [viewportWidth, viewportHeight,
                    market.querySelector('.compact-market-header')?.textContent,
                    market.querySelector('.market-rule-status')?.textContent,
                    market.querySelector('.compact-market-browse-note')?.textContent || '',
                    displayedMarketCards,
                    market.querySelector('.compact-market-filter-disclosure > summary')?.textContent,
                    [...market.querySelectorAll('details')].map(details => [details.className, details.open,
                        details.querySelector('summary')?.textContent, details.open ? details.textContent : ''].join('|')).join(';')].join(':');
                if (!marketMeasurements || marketMeasurements.key !== key) marketMeasurements = { key, sizes: new Map() };
                const shapeKey = `${columns}:${rows}`;
                if (!marketMeasurements.sizes.has(shapeKey)) {
                    market.dataset.marketColumns = String(columns);
                    setStyle(market, '--table-market-columns', String(columns));
                    setStyle(market, '--table-market-rows', String(rows));
                    setStyle(market, 'width', `${nativeWidthFor(columns)}px`);
                    setStyle(market, 'min-height', marketAtHome ? '0px' : `${retainedMarketHeight}px`);
                    marketMeasurements.sizes.set(shapeKey, { width: market.offsetWidth, height: market.offsetHeight });
                }
                return marketMeasurements.sizes.get(shapeKey);
            }
            for (const [side, owners] of Object.entries(sides)) {
                for (const panel of owners) {
                    setStyle(panel, 'position', 'absolute');
                    setStyle(panel, 'display', 'flex');
                    setStyle(panel, 'flex-direction', 'column');
                    setStyle(panel, 'transform-origin', '0 0');
                    panel.dataset.seatPosition = side;
                    panel.dataset.tableAngle = String(angles[side]);
                }
            }
            setStyle(market, 'position', 'absolute');
            const existingColumns = (side, count) => {
                const lateral = side === 'left' || side === 'right';
                let maximum;
                if (lateral) maximum = wide ? shallow ? 2 : 4 : 6;
                else if (oppositeOnly) maximum = wide ? shallow ? 12 : 8 : count >= 13 ? 4 : 3;
                else maximum = wide ? count >= 13 ? 8 : 6 : count >= 13 ? 3 : 2;
                return Math.min(maximum, Math.max(1, count));
            };
            /** @type {CardTablePlan} */
            let chosen = !marketAtHome && lastSelection ? lastSelection
                : { market: wide ? 6 : 2, rows: rowsFor(wide ? 6 : 2), side: null, end: null };
            const denseFour = wide && panels.length === 4 && panels.some(panel => countFor(panel) >= 13);
            // Dense portrait overviews retain the established candidate widths
            // and stricter packing threshold.
            const densePortraitFour = !wide && panels.length === 4 && !readingSeat &&
                panels.some(panel => countFor(panel) >= 13);
            // Evaluate only a small, shared set of edge shapes for 2–4 owners.
            // Measuring native boxes includes header and landmark wrapping, so
            // the score reflects the actual rotated footprint rather than rows
            // of cards alone. Multi-player seating keeps its established shape.
            const overviewContext = JSON.stringify([viewportWidth, viewportHeight, state.selfIndex,
                panels.length, displayedMarketCards, marketRows]);
            const previousPinwheel = !readingSeat && overviewContext === lastOverviewContext &&
                lastOverviewSelection?.packing === 'pinwheel' && !lastOverviewSelection.landmarkRail
                ? lastOverviewSelection : null;
            if (panels.length <= 4 && marketAtHome) {
                const sideCandidates = denseFour ? [1, 2, 3, 4, 6, 8] : wide ? shallow ? [1, 2, 3] : [2, 3, 4, 6] : [3, 4, 6];
                // Dense opposite portrait towns may spend unused horizontal
                // room on fewer rows. Keep reading views and other tables intact.
                const densePortraitOpponents = oppositeOnly && !wide && !readingSeat &&
                    panels.some(panel => countFor(panel) >= 13);
                const endCandidates = endColumnCandidates({ wide, denseFour, densePortraitOpponents,
                    denseWideOpponents: oppositeOnly && !readingSeat && panels.some(panel => countFor(panel) >= 13) });
                const marketCandidates = marketColumnCandidates({ wide, shallow, playerCount: panels.length,
                    reading: !!readingSeat, maximumCardCount: Math.max(...panels.map(countFor)), visibleMarketCards });
                let bestScore = -1;
                const previous = panels.length === 4 && !readingSeat &&
                    overviewContext === lastOverviewContext && lastOverviewSelection &&
                    !lastOverviewSelection.landmarkRail && lastOverviewSelection.packing !== 'pinwheel' ? lastOverviewSelection : null;
                let previousCandidate = null;
                const marketPlans = new Map();
                for (const marketColumns of marketCandidates) {
                    const marketBox = marketSize(marketColumns);
                    for (const sideColumns of sideCandidates) for (const endColumns of endCandidates) {
                        const strips = {};
                        for (const [side, owners] of Object.entries(sides)) {
                            const lateral = side === 'left' || side === 'right';
                            let along = 0, depth = 0;
                            for (const panel of owners) {
                                const columns = Math.min(lateral ? sideColumns : endColumns, Math.max(1, countFor(panel)));
                                const box = ownerSize(panel, columns);
                                along += box.nativeWidth;
                                depth = Math.max(depth, box.nativeHeight);
                            }
                            strips[side] = { along: along + Math.max(0, owners.length - 1) * gap, depth };
                        }
                        const width = padding * 2 + Math.max(marketBox.width, strips.top.along, strips.bottom.along) +
                            (strips.left.depth ? strips.left.depth + gap : 0) + (strips.right.depth ? strips.right.depth + gap : 0);
                        const height = padding * 2 + Math.max(marketBox.height, strips.left.along, strips.right.along) +
                            (strips.top.depth ? strips.top.depth + gap : 0) + (strips.bottom.depth ? strips.bottom.depth + gap : 0);
                        const score = Math.min(viewportWidth / width, packingHeight / height);
                        const plan = { market: marketColumns, rows: rowsFor(marketColumns), side: sideColumns, end: endColumns };
                        if (previous && previous.market === plan.market && previous.rows === plan.rows &&
                            previous.side === plan.side && previous.end === plan.end) {
                            previousCandidate = { score, plan };
                        }
                        const previousPlan = marketPlans.get(marketColumns);
                        if (!previousPlan || score > previousPlan.score + 0.0001) marketPlans.set(marketColumns, { score, plan });
                        if (score > bestScore + 0.0001) {
                            bestScore = score;
                            chosen = plan;
                        }
                    }
                }
                chosen = preferMarketPlan(chosen, bestScore, marketPlans, previousCandidate);
                if (!readingSeat) lastOverviewContext = overviewContext;
            }
            // Two opposite seats can spend their unused horizontal space on
            // completed landmarks. Compare measured boxes, never shrink art.
            const railEligible = compactOpponents || (wide && panels.length === 4);
            let landmarkRail = railEligible && !readingSeat && !marketAtHome && chosen.landmarkRail === true;
            if (compactOpponents && !readingSeat && marketAtHome &&
                panels.some(panel => panel.querySelector('.cardboard-landmark-built'))) {
                const marketBox = marketSize(chosen.market, chosen.rows);
                const scoreFor = (columns, rail) => {
                    const boxes = panels.map(panel => ownerSize(panel, Math.min(columns, Math.max(1, countFor(panel))), rail));
                    const width = padding * 2 + Math.max(marketBox.width, ...boxes.map(box => box.nativeWidth));
                    const height = padding * 2 + marketBox.height + gap * 2 + boxes.reduce((sum, box) => sum + box.nativeHeight, 0);
                    return Math.min(viewportWidth / width, packingHeight / height);
                };
                const baseline = scoreFor(chosen.end, false);
                let bestScore = baseline;
                let bestColumns = chosen.end;
                for (const columns of endColumnCandidates({ wide: true, denseFour: false, densePortraitOpponents: false,
                    denseWideOpponents: panels.some(panel => countFor(panel) >= 13) })) {
                    const score = scoreFor(columns, true);
                    if (score > bestScore + 0.0001) {
                        bestScore = score;
                        bestColumns = columns;
                    }
                }
                if (bestScore >= baseline * 1.15) {
                    landmarkRail = true;
                    chosen = { ...chosen, end: bestColumns };
                }
            }
            // Candidate measurements must not leak presentation into reading.
            panels.forEach(panel => delete panel.dataset.tableLandmarkRail);
            // The four corners can be useful even with only a few facilities.
            // Compare the two packings throughout the game, while preserving
            // the established dense-table reading behaviour.
            if (panels.length === 4 && marketAtHome && (!readingSeat || denseFour)) {
                let pinwheel = null;
                let previousPinwheelCandidate = null;
                const crossMarket = marketSize(chosen.market, chosen.rows);
                const crossStrips = {};
                for (const [side, owners] of Object.entries(sides)) {
                    const lateral = side === 'left' || side === 'right';
                    const panel = owners[0];
                    const columns = Math.min(lateral ? chosen.side : chosen.end, Math.max(1, countFor(panel)));
                    const box = ownerSize(panel, columns);
                    crossStrips[side] = { width: lateral ? box.nativeHeight : box.nativeWidth,
                        height: lateral ? box.nativeWidth : box.nativeHeight };
                }
                const crossWidth = padding * 2 + Math.max(crossMarket.width, crossStrips.top.width, crossStrips.bottom.width) +
                    crossStrips.left.width + crossStrips.right.width + gap * 2;
                const crossHeight = padding * 2 + Math.max(crossMarket.height, crossStrips.left.height, crossStrips.right.height) +
                    crossStrips.top.height + crossStrips.bottom.height + gap * 2;
                const crossScore = Math.min(viewportWidth / crossWidth, packingHeight / crossHeight);
                const pinwheelMarkets = wide ? marketColumnCandidates({ wide, shallow, playerCount: panels.length,
                    reading: !!readingSeat, maximumCardCount: Math.max(...panels.map(countFor)), visibleMarketCards }) : [2, 3];
                const pinwheelSides = densePortraitFour ? [3, 4, 6, 8] : [1, 2, 3, 4, 6, 8];
                const pinwheelEnds = denseFour ? [4, 6, 8, 12, 18] : wide ? [1, 2, 3, 4, 6, 8] : [1, 2, 3, 4];
                for (const marketColumns of pinwheelMarkets) {
                    const rows = rowsFor(marketColumns);
                    const marketBox = marketSize(marketColumns, rows);
                    for (const sideColumns of pinwheelSides) for (const endColumns of pinwheelEnds) {
                        /** @type {Record<string, CardTableFootprint>} */
                        const dimensions = {};
                        for (const [side, owners] of Object.entries(sides)) {
                            const lateral = side === 'left' || side === 'right';
                            const panel = owners[0];
                            const columns = Math.min(lateral ? sideColumns : endColumns, Math.max(1, countFor(panel)));
                            const box = ownerSize(panel, columns);
                            dimensions[side] = { width: lateral ? box.nativeHeight : box.nativeWidth,
                                height: lateral ? box.nativeWidth : box.nativeHeight };
                        }
                        const geometry = computePinwheelGeometry({ top: dimensions.top, right: dimensions.right, bottom: dimensions.bottom,
                            left: dimensions.left, market: marketBox, gap, padding });
                        const score = Math.min(viewportWidth / geometry.width, packingHeight / geometry.height);
                        const plan = { packing: 'pinwheel', market: marketColumns, rows, side: sideColumns, end: endColumns };
                        if (previousPinwheel && previousPinwheel.market === marketColumns && previousPinwheel.rows === rows &&
                            previousPinwheel.side === sideColumns && previousPinwheel.end === endColumns) {
                            previousPinwheelCandidate = { score, plan };
                        }
                        if (!pinwheel || score > pinwheel.score + 0.0001) pinwheel = { score, plan };
                    }
                }
                // Only switch arrangements when the visible cards gain at
                // least 5%; dense tables retain the established 8% threshold.
                if (pinwheel && preferPinwheelScore(crossScore, pinwheel.score, Boolean(previousPinwheel),
                    denseFour || densePortraitFour)) {
                    chosen = previousPinwheelCandidate &&
                        retainLayoutScore(previousPinwheelCandidate.score, Math.max(crossScore, pinwheel.score))
                        ? previousPinwheelCandidate.plan : pinwheel.plan;
                }
            }
            // Four-seat landscapes can put the end seats' completed landmarks
            // beside their facilities instead of spending scarce table height.
            // Keep lateral seats unchanged, and adopt only a measured 15% gain.
            if (wide && panels.length === 4 && !readingSeat && marketAtHome &&
                [...sides.top, ...sides.bottom].some(panel => panel.querySelector('.cardboard-landmark-built'))) {
                const marketBox = marketSize(chosen.market, chosen.rows);
                const scoreFor = (endColumns, rail, packing, sideColumns = chosen.side) => {
                    /** @type {Record<string, CardTableFootprint>} */
                    const dimensions = {};
                    for (const [side, owners] of Object.entries(sides)) {
                        const lateral = side === 'left' || side === 'right';
                        const panel = owners[0];
                        const columns = Math.min(lateral ? sideColumns : endColumns, Math.max(1, countFor(panel)));
                        const box = ownerSize(panel, columns, rail && !lateral);
                        dimensions[side] = { width: lateral ? box.nativeHeight : box.nativeWidth,
                            height: lateral ? box.nativeWidth : box.nativeHeight };
                    }
                    let width, height;
                    if (packing === 'pinwheel') {
                        const footprint = computePinwheelGeometry({ top: dimensions.top, right: dimensions.right,
                            bottom: dimensions.bottom, left: dimensions.left, market: marketBox, gap, padding });
                        width = footprint.width;
                        height = footprint.height;
                    } else {
                        width = padding * 2 + Math.max(marketBox.width, dimensions.top.width, dimensions.bottom.width) +
                            dimensions.left.width + dimensions.right.width + gap * 2;
                        height = padding * 2 + Math.max(marketBox.height, dimensions.left.height, dimensions.right.height) +
                            dimensions.top.height + dimensions.bottom.height + gap * 2;
                    }
                    return Math.min(viewportWidth / width, packingHeight / height);
                };
                const baseline = scoreFor(chosen.end, false, chosen.packing);
                // A taller printed footer can change the best facility-only
                // column count. Compare the small existing end-column set with
                // rails too, instead of carrying that unrelated choice forward.
                // Clamp/deduplicate before reading native boxes (five cards need
                // only the four- and five-column rail measurements).
                let railScore = -1;
                let railColumns = chosen.end;
                let railSideColumns = chosen.side;
                // Moving the end landmarks changes the best lateral depth too.
                // Reuse the existing bounded side shapes instead of retaining
                // a facility-only optimum that can hide a genuine rail gain.
                const railSides = denseFour ? [1, 2, 3, 4, 6, 8] : shallow ? [1, 2, 3] : [2, 3, 4, 6];
                for (const sideColumns of railSides) {
                    for (const columns of railColumnCandidates(chosen.end, [...sides.top, ...sides.bottom].map(countFor))) {
                        const score = scoreFor(columns, true, 'cross', sideColumns);
                        if (score > railScore + 0.0001) {
                            railScore = score;
                            railColumns = columns;
                            railSideColumns = sideColumns;
                        }
                    }
                }
                if (railScore >= baseline * 1.15) {
                    landmarkRail = true;
                    chosen = { ...chosen, side: railSideColumns, end: railColumns, packing: 'cross' };
                }
            }
            if (marketAtHome) {
                lastSelection = { ...chosen, landmarkRail };
                if (!readingSeat) lastOverviewSelection = lastSelection;
            }
            if (market.dataset.marketColumns !== String(chosen.market)) market.dataset.marketColumns = String(chosen.market);
            setStyle(market, '--table-market-columns', String(chosen.market));
            setStyle(market, '--table-market-rows', String(chosen.rows));
            setStyle(market, 'width', `${nativeWidthFor(chosen.market)}px`);
            setStyle(market, 'min-height', marketAtHome ? '0px' : `${retainedMarketHeight}px`);
            let readingColumns = null;
            if (readingSeat) {
                const owner = panels.find(panel => Number(panel.dataset.playerIndex) === readingSeat.playerIndex);
                if (owner) {
                    const inset = viewportWidth <= 480 ? 12 : 20;
                    const availableWidth = Math.max(1, viewportWidth - inset * 2);
                    const availableHeight = Math.max(1, viewportHeight - inset * 2);
                    const maximum = Math.min(Math.max(1, countFor(owner)),
                        Math.max(1, Math.floor((availableWidth / readingSeat.minScale - 8) / 168)));
                    readingColumns = maximum;
                    let bestScale = 0;
                    for (let columns = 1; columns <= maximum; columns++) {
                        const box = ownerSize(owner, columns);
                        const fitScale = Math.min(1.6, availableWidth / box.nativeWidth, availableHeight / box.nativeHeight);
                        if (fitScale >= readingSeat.minScale && fitScale > bestScale + 0.0001) {
                            bestScale = fitScale;
                            readingColumns = columns;
                        }
                    }
                    readingSeat.columns = readingColumns;
                } else readingSeat = null;
            }
            if (readingSeat) world.dataset.tableReadingSeat = String(readingSeat.playerIndex);
            else delete world.dataset.tableReadingSeat;
            const sizes = new Map();
            for (const [side, owners] of Object.entries(sides)) {
                for (const panel of owners) {
                    const lateral = side === 'left' || side === 'right';
                    const count = countFor(panel);
                    const columns = readingSeat?.playerIndex === Number(panel.dataset.playerIndex) && readingColumns !== null
                        ? readingColumns : chosen.side === null ? existingColumns(side, count)
                            : Math.min(lateral ? chosen.side : chosen.end, Math.max(1, count));
                    applyOwnerShape(panel, columns, landmarkRail && !lateral);
                }
            }
            // Finish writing all final shapes before forcing layout for dimensions.
            for (const [side, owners] of Object.entries(sides)) {
                const lateral = side === 'left' || side === 'right';
                for (const panel of owners) {
                    const nativeWidth = panel.offsetWidth, nativeHeight = panel.offsetHeight;
                    sizes.set(panel, { nativeWidth, nativeHeight, width: lateral ? nativeHeight : nativeWidth,
                        height: lateral ? nativeWidth : nativeHeight });
                }
            }
            const extent = (owners, vertical) => ({
                along: owners.reduce((sum, panel) => sum + (vertical ? sizes.get(panel).height : sizes.get(panel).width), 0) + Math.max(0, owners.length - 1) * gap,
                depth: Math.max(0, ...owners.map(panel => vertical ? sizes.get(panel).width : sizes.get(panel).height)),
            });
            const left = extent(sides.left, true);
            const right = extent(sides.right, true);
            const top = extent(sides.top, false);
            const bottom = extent(sides.bottom, false);
            const marketWidth = market.offsetWidth;
            const marketHeight = market.offsetHeight;
            if (marketAtHome) retainedMarketHeight = marketHeight;
            const middleWidth = Math.max(marketWidth, top.along, bottom.along);
            const middleHeight = Math.max(marketHeight, left.along, right.along);
            const leftSpace = left.depth ? left.depth + gap : 0;
            const rightSpace = right.depth ? right.depth + gap : 0;
            const topSpace = top.depth ? top.depth + gap : 0;
            const bottomSpace = bottom.depth ? bottom.depth + gap : 0;
            const width = padding * 2 + leftSpace + middleWidth + rightSpace;
            const height = padding * 2 + topSpace + middleHeight + bottomSpace;
            const pinGeometry = chosen.packing === 'pinwheel' ? computePinwheelGeometry({
                top: sizes.get(sides.top[0]), right: sizes.get(sides.right[0]),
                bottom: sizes.get(sides.bottom[0]), left: sizes.get(sides.left[0]),
                market: { width: marketWidth, height: marketHeight }, gap, padding,
            }) : null;
            // Convert both name margins to world coordinates. The market and
            // all four owners move together, so fitting and restoring the view
            // use exactly the same measured bounds, including on a pinwheel.
            const contentHeight = pinGeometry?.height ?? height;
            const insetY = Math.ceil(contentHeight * labelMargin / packingHeight);
            setStyle(world, 'width', `${pinGeometry?.width ?? width}px`);
            setStyle(world, 'height', `${contentHeight + 2 * insetY}px`);
            const centerLeft = padding + leftSpace;
            const centerTop = padding + topSpace;
            const marketX = pinGeometry?.rects.market.x ?? centerLeft + (middleWidth - marketWidth) / 2;
            const marketY = insetY + (pinGeometry?.rects.market.y ?? centerTop + (middleHeight - marketHeight) / 2);
            setStyle(market, 'left', `${marketX}px`);
            setStyle(market, 'top', `${marketY}px`);
            const marketScale = marketAtHome && panels.length <= 4 && !readingSeat
                ? marketScaleWithinHole({ width: marketWidth, height: marketHeight },
                    pinGeometry?.hole ?? { width: middleWidth, height: middleHeight }) : 1;
            setStyle(market, 'transform-origin', 'center center');
            setStyle(market, 'transform', marketScale > 1 ? `scale(${marketScale})` : 'none');
            market.dataset.tableMarketScale = String(marketScale);
            const ownerGeometry = [];
            for (const [side, owners] of Object.entries(sides)) {
                const vertical = side === 'left' || side === 'right';
                const strip = { left, right, top, bottom }[side];
                let offset = (vertical ? middleHeight : middleWidth) / 2 - strip.along / 2;
                for (const panel of owners) {
                    const size = sizes.get(panel);
                    const crossX = vertical ? side === 'left' ? padding + left.depth - size.width : centerLeft + middleWidth + gap
                        : centerLeft + offset;
                    const crossY = vertical ? centerTop + offset
                        : side === 'top' ? padding + top.depth - size.height : centerTop + middleHeight + gap;
                    const x = pinGeometry?.rects[side].x ?? crossX;
                    const y = insetY + (pinGeometry?.rects[side].y ?? crossY);
                    ownerGeometry.push([Number(panel.dataset.playerIndex), x, y, size.nativeWidth, size.nativeHeight, angles[side], panel.style.getPropertyValue('--table-owner-columns')]);
                    const translations = { bottom: [0, 0], left: [size.nativeHeight, 0],
                        top: [size.nativeWidth, size.nativeHeight], right: [0, size.nativeWidth] };
                    const [tx, ty] = translations[side];
                    setStyle(panel, 'left', `${x}px`);
                    setStyle(panel, 'top', `${y}px`);
                    setStyle(panel, 'transform', `translate(${tx}px, ${ty}px) rotate(${angles[side]}deg)`);
                    offset += (vertical ? size.height : size.width) + gap;
                }
            }
            const packing = chosen.packing || 'cross';
            if (world.dataset.tablePacking !== packing) world.dataset.tablePacking = packing;
            const geometryKey = JSON.stringify([packing, chosen.market, chosen.rows, marketX, marketY, marketWidth, marketHeight, marketScale, ownerGeometry]);
            if (world.dataset.tableLayoutKey !== geometryKey) world.dataset.tableLayoutKey = geometryKey;
            onLayout();
        }
        function setReadingSeat(playerIndex, minScale = 0.9) {
            if (destroyed) return null;
            readingSeat = Number.isInteger(playerIndex) && playerIndex >= 0
                ? { playerIndex, minScale: Math.max(0.85, Math.min(1.6, Number(minScale) || 0.9)) } : null;
            if (frame) view.cancelAnimationFrame(frame);
            frame = 0;
            layout();
            return readingSeat ? { ...readingSeat } : null;
        }
        function refresh(nextState = {}) {
            if (destroyed) return;
            if ('session' in nextState && nextState.session !== state.session) {
                lastSelection = null;
                lastOverviewContext = '';
                lastOverviewSelection = null;
                readingSeat = null;
                marketMeasurements = null;
                retainedMarketHeight = 0;
            }
            state = { ...state, ...nextState };
            schedule();
        }
        function syncLayout() {
            if (destroyed) return;
            if (frame) view.cancelAnimationFrame(frame);
            frame = 0;
            layout();
        }
        function destroy() {
            if (destroyed) return;
            destroyed = true;
            if (frame) view.cancelAnimationFrame(frame);
            frame = 0;
            observer?.disconnect();
            observed.clear();
            readingSeat = null;
            delete world.dataset.tableReadingSeat;
        }
        observe(world);
        observe(viewport);
        observe(market);
        return Object.freeze({ refresh, syncLayout, setReadingSeat, destroy });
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

    return Object.freeze({
        create, seatPositions, preferMarketPlan, computePinwheelGeometry, marketScaleWithinHole, endColumnCandidates,
        railColumnCandidates, ownerColumnGap, retainLayoutScore, marketColumnCandidates, preferPinwheelScore,
        ownerGroupBracket, ownerReceiptSpace, ownerReceiptScore, ownerReceiptCandidateClear,
        ownerReceiptSideCandidates, snapOwnerPosition, compareOwnerPlacementScores, buildNoticePosition,
    });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CardTableLayout;
if (typeof window !== 'undefined') window.CardTableLayout = CardTableLayout;
