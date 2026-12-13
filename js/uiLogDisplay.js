'use strict';
/* global GameCoinTransaction, UiPlayerDisplay */

const UiLogDisplay = (() => {
    const MAX_FULL_LOG = 300;
    const LEADING_DECORATIVE_EMOJI = /^(?:🌾|🌽|🏪|🐟|💸|🍸|🍽️|📰|🏛️|📺|🚚|🔄|👤|🏗️|🔨|🧹|🍷|🏢|🎲|📡|🚉|⚓|💤|💰|💳|🏟️|❌|💻|🏆|✈️|🎡|⚠️)\s*/u;
    const LOG_ICON_BY_CLASS = Object.freeze({
        'log-dice': 'dice',
        'log-gain': 'coin',
        'log-lose': 'coin',
        'log-build': 'build',
        'log-special': 'sequence',
        'log-system': 'log',
        'log-error': 'warning',
    });

    function visibleLogMessage(message, options = {}) {
        const value = String(message ?? '');
        return options.stripLeadingEmoji ? value.replace(LEADING_DECORATIVE_EMOJI, '') : value;
    }

    function makeLogTypeDisplay(logTypes) {
        return Object.freeze({
            [logTypes.DICE]:    Object.freeze({ cls: 'log-dice',    label: 'ダイス' }),
            [logTypes.GAIN]:    Object.freeze({ cls: 'log-gain',    label: '収入' }),
            [logTypes.LOSE]:    Object.freeze({ cls: 'log-lose',    label: '支払い' }),
            [logTypes.BUILD]:   Object.freeze({ cls: 'log-build',   label: '建設' }),
            [logTypes.SPECIAL]: Object.freeze({ cls: 'log-special', label: '特殊' }),
            [logTypes.SYSTEM]:  Object.freeze({ cls: 'log-system',  label: '進行' }),
            [logTypes.ERROR]:   Object.freeze({ cls: 'log-error',   label: 'エラー' }),
        });
    }

    function classifyLogEntry(entry, display) {
        return display[entry.type] || { cls: 'log-system', label: '進行' };
    }

    function logTypeIconHtml(logClass, options = {}) {
        if (options.useSunsetIcons !== true) return '';
        const icon = LOG_ICON_BY_CLASS[logClass] || 'log';
        return `<svg class="log-type-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#${icon}"></use></svg>`;
    }

    function extractLogDetails(entry, options = {}) {
        const detail = { actor: '', target: '', amount: '', subject: '' };
        if (!entry) return detail;
        const entryMessage = typeof entry === 'string' ? entry : String(entry.message || '');
        const exchange = entryMessage.match(/^🔄 (.+) ⇔ (.+)の(.+) を交換しました$/u);
        if (exchange) return {
            actor: entry.turnActor || options.turnPlayerName || '', target: exchange[2],
            subject: options.forHighlight ? exchange[1] : exchange[1] + ' ⇔ ' + exchange[3], amount: '',
        };
        const tv = entryMessage.match(/^📺 (.+)から(\d+)コイン奪いました$/u);
        if (tv) return {
            actor: entry.turnActor || options.turnPlayerName || '', target: tv[1],
            subject: 'テレビ局', amount: '+' + tv[2],
        };
        const amounts = Array.from(entryMessage.matchAll(/([+-]?\d+)コイン/g));
        if (amounts.length) detail.amount = amounts[amounts.length - 1][1];

        const activation = entryMessage.match(/^(?:🌾|🏪|🌽|🐟|💸|🍸|🍽️|📰|🏛️)\s+(.+)の([^\s]+)発動/u);
        if (activation) return { ...detail, actor: activation[1], subject: activation[2] };
        const actorPatterns = [
            /^(?:📺|🚚)\s+(.+)から/u,
            /^👤\s+(.+)のターン$/u,
        ];
        for (const pattern of actorPatterns) {
            const match = entryMessage.match(pattern);
            if (match) {
                detail.actor = match[1];
                break;
            }
        }

        const targetPatterns = [
            /^🚚\s+.+?を(.+)に渡して[+]4コイン$/u,
            /^📺\s+.+から(.+)に\d+コイン$/u,
            /^(?:📺|📰|🏛️)\s+(.+)から\d+コイン/u,
        ];
        for (const pattern of targetPatterns) {
            const match = entryMessage.match(pattern);
            if (match) {
                detail.target = match[1];
                break;
            }
        }

        const subjectPatterns = [
            /の([^発動\s]+)発動/,
            /^(?:🏗️|🔨|🚚|🧹|🍷|📺|🏢)\s*([^を⇔ ]+)/,
            /^(?:🌾|🏪|🐟|💸|🍸|🍽️)\s+[^の]+の([^発動\s]+)/,
        ];
        for (const pattern of subjectPatterns) {
            const match = entryMessage.match(pattern);
            if (match) {
                detail.subject = match[1];
                break;
            }
        }
        return detail;
    }

    function buildLogEntriesHtml(entries, display, escapeHtml, options = {}) {
        if (!Array.isArray(entries) || typeof escapeHtml !== 'function') return '';
        let lastEntryIndex = -1;
        for (let index = entries.length - 1; index >= 0; index--) {
            if (entries[index] !== '__SEP__') { lastEntryIndex = index; break; }
        }
        return entries.map((entry, index) => {
            if (entry === '__SEP__') return '<div class="log-separator"></div>';
            const { cls } = classifyLogEntry(entry, display);
            const latestClass = index === lastEntryIndex ? ' log-latest' : '';
            const details = entry.coinEvent
                ? { actor: entry.coinEvent.actor, target: '', subject: entry.coinEvent.subject,
                    amount: `${entry.coinEvent.payment ? '-' : '+'}${entry.coinEvent.amount}` }
                : extractLogDetails(entry, { forHighlight: true });
            if (entry.turnActor) details.actor = entry.turnActor;
            const hasRelatedBoardItem = !!(details.actor || details.target || details.subject);
            const actorPrefix = entry.turnActor && !visibleLogMessage(entry.message,
                { stripLeadingEmoji: true }).startsWith(`${entry.coinEvent?.label || entry.turnActor}の`)
                ? `${entry.turnActor}: ` : '';
            const visibleMessage = escapeHtml(actorPrefix + visibleLogMessage(entry.message, options));
            const iconHtml = logTypeIconHtml(cls, options);
            const messageHtml = iconHtml ? `${iconHtml}<span>${visibleMessage}</span>` : visibleMessage;
            if (!hasRelatedBoardItem) {
                return `<div class="log-item ${cls}${latestClass}${iconHtml ? ' log-item-with-icon' : ''}">${messageHtml}</div>`;
            }
            const accessibleMessage = iconHtml ? visibleMessage : escapeHtml(actorPrefix + entry.message);
            return `<button type="button" class="log-item log-related-action ${cls}${latestClass}${iconHtml ? ' log-item-with-icon' : ''}" data-ui-action="highlightLogEntry" data-player-name="${escapeHtml(details.actor)}" data-target-name="${escapeHtml(details.target)}" data-card-name="${escapeHtml(details.subject)}" data-log-message="${escapeHtml(entry.message)}" aria-label="関連する盤面を表示: ${accessibleMessage}">${messageHtml}</button>`;
        }).join('');
    }

    function projectHistoryActors(entries, display, options = {}) {
        let actor = '';
        let precedingActor = '';
        const players = Array.isArray(options.players) ? options.players : [];
        const history = Array.isArray(entries) ? entries : [];
        return history.map((entry, index) => {
            if (entry === '__SEP__') {
                precedingActor = actor;
                actor = '';
                // Station selection can be rendered before the radio log is
                // appended. Revisit that entire segment once its reroll is known.
                let reroll = false, turnMarker = false;
                for (let next = index + 1; next < history.length && history[next] !== '__SEP__'; next++) {
                    const candidate = history[next];
                    if (typeof candidate?.message !== 'string') continue;
                    if (candidate.message.startsWith('👤')) turnMarker = true;
                    if (classifyLogEntry(candidate, display).cls === 'log-dice' &&
                            /^📡 電波塔で振り直し: .+ → .+$/u.test(candidate.message)) reroll = true;
                }
                if (reroll && !turnMarker) actor = precedingActor;
                return entry;
            }
            if (precedingActor && classifyLogEntry(entry, display).cls === 'log-system' &&
                    entry.message === '🎡 遊園地効果！ゾロ目でもう一度ターン') {
                actor = precedingActor;
            }
            precedingActor = '';
            const marker = typeof entry?.message === 'string'
                ? entry.message.match(/^👤\s+(.+)のターン$/u) : null;
            if (marker) {
                actor = players.filter(player => player?.name === marker[1]).length === 1
                    ? marker[1] : '';
            }
            const cls = classifyLogEntry(entry, display).cls;
            const unnamedGain = cls === 'log-gain' && !coinEvent(entry, display,
                Object.assign({}, options, { turnPlayerName: '' }))?.actor &&
                !/^(.+?)の(.+?)発動/u.test(visibleLogMessage(entry.message, { stripLeadingEmoji: true }));
            return actor && (cls === 'log-dice' || cls === 'log-build' || unnamedGain)
                ? Object.assign({}, entry, { turnActor: actor }) : entry;
        });
    }

    // Projection only: never replace the structured history used by save/replay.
    function coinEvent(entry, display, options = {}) {
        if (!entry || typeof entry.message !== 'string') return null;
        const cls = classifyLogEntry(entry, display).cls;
        if (cls !== 'log-gain' && cls !== 'log-lose') return null;
        const amounts = [...entry.message.matchAll(/([+-]?\d+)コイン/g)];
        if (!amounts.length) return null;
        const amount = Math.abs(Number(amounts[amounts.length - 1][1]));
        if (!Number.isSafeInteger(amount)) return null;
        const message = visibleLogMessage(entry.message, { stripLeadingEmoji: true });
        const named = message.match(/^(.+?)の(.+?)発動/);
        let actor = named ? named[1] : entry.turnActor || options.turnPlayerName || '';
        let subject = named ? named[2] : '';
        const players = Array.isArray(options.players) ? options.players : [];
        const matchingNames = players.filter(player => player && message.startsWith(`${player.name}の`));
        if (matchingNames.length) {
            const longest = Math.max(...matchingNames.map(player => player.name.length));
            const exact = matchingNames.filter(player => player.name.length === longest);
            const name = exact[0].name;
            actor = exact.length === 1 ? name : '';
            subject = message.slice(name.length + 1).split('発動')[0];
        }
        if (!subject) {
            const cause = message.match(/^(.+?)(?:発動|効果|×\d+：)/);
            subject = cause ? cause[1].replace(/[！!：:]+$/, '') : '';
        }
        if (!subject) return null;
        return Object.freeze({ actor, subject, amount, payment: cls === 'log-lose',
            transfer: cls === 'log-lose' && !!named });
    }

    function seatName(players, index) {
        const labels = typeof UiPlayerDisplay !== 'undefined' ? UiPlayerDisplay : require('./uiPlayerDisplay');
        return labels.seatDisplayName(players, index);
    }

    // Keep raw names for board lookups. A seat and payment route, when known,
    // distinguish consecutive activations of the same facility by different owners.
    /** @returns {(ReturnType<typeof coinEvent> & {owner?: number, payer?: number | null, label?: string}) | null} */
    function historyCoinEvent(entry, display, options) {
        const event = coinEvent(entry, display, options);
        const players = options.players;
        if (!event || !entry.coinResolution || !Array.isArray(players)) return event;
        const transactions = typeof GameCoinTransaction !== 'undefined' ? GameCoinTransaction : require('./gameCoinTransaction');
        const resolution = transactions.readResolution(entry.coinResolution, players.length);
        const transfer = resolution?.transfers.length === 1 ? resolution.transfers[0] : null;
        if (!transfer || transfer.to !== resolution.owner || !players[resolution.owner]?.name ||
                (event.payment ? !Number.isInteger(transfer.from) : transfer.from !== null)) return event;
        const owner = resolution.owner;
        return {
            ...event, owner, payer: transfer.from, actor: players[owner].name,
            label: seatName(players, owner), subject: resolution.subject,
            amount: transfer.amount, transfer: event.payment,
        };
    }

    // A fresh session, replay, turn change or rewritten log sets a baseline.
    // A null delta tells the renderer to clear existing effects even when the
    // replacement log is empty. An empty array leaves current effects alone.
    function createTownCoinHistory(display) {
        const townCoinEventCache = new WeakMap();
        /**
         * @param {object} container
         * @param {{log?: Array<{type: string, message: string}>, players: Array<{name: string}>, currentPlayerIndex: number, turnCount: number}} currentGame
         * @param {unknown} session
         * @param {boolean} replaying
         * @returns {Array<{index: number, subject: string, amount: number, transfer: boolean, payment: boolean}> | null}
         */
        function read(container, currentGame, session, replaying) {
            const entries = Array.isArray(currentGame.log) ? currentGame.log : [];
            const signatures = entries.map(entry => `${entry.type}\u0000${entry.message}`);
            const previous = townCoinEventCache.get(container);
            townCoinEventCache.set(container, {
                session, replaying, turnCount: currentGame.turnCount,
                playerIndex: currentGame.currentPlayerIndex, signatures,
            });
            if (!previous || previous.session !== session || replaying || previous.replaying ||
                    previous.turnCount !== currentGame.turnCount ||
                    previous.playerIndex !== currentGame.currentPlayerIndex ||
                    previous.signatures.length > signatures.length ||
                    previous.signatures.some((value, index) => value !== signatures[index])) {
                return null;
            }
            const players = currentGame.players;
            const options = { players, turnPlayerName: players[currentGame.currentPlayerIndex]?.name || '' };
            const grouped = new Map();
            for (const entry of entries.slice(previous.signatures.length)) {
                const event = historyCoinEvent(entry, display, options);
                if (!event || event.amount <= 0) continue;
                const indices = Number.isInteger(event.owner) ? [event.owner]
                    : players.map((player, index) => player.name === event.actor ? index : -1)
                        .filter(index => index >= 0);
                if (indices.length !== 1) continue;
                const key = JSON.stringify([indices[0], event.subject, event.payment, event.transfer]);
                const previousEvent = grouped.get(key);
                const amount = (previousEvent?.amount || 0) + event.amount;
                if (Number.isSafeInteger(amount)) grouped.set(key, { ...event, index: indices[0], amount });
            }
            return Array.from(grouped.values());
        }
        return Object.freeze({ read });
    }

    function groupCoinEvents(entries, display, options = {}) {
        const paymentMessage = (event, count) => {
            const who = event.actor ? `${event.label || event.actor}の` : '';
            const repeats = count > 1 ? `（${count}回）` : '';
            return `${who}${event.subject}${event.transfer ? 'へ' : 'で'}${event.amount}コイン支払い${repeats}`;
        };
        const grouped = [];
        for (const entry of Array.isArray(entries) ? entries : []) {
            const event = historyCoinEvent(entry, display, options);
            const previous = grouped[grouped.length - 1];
            if (event?.actor && previous && previous.coinEvent && previous.type === entry.type &&
                    previous.coinEvent.owner === event.owner && previous.coinEvent.payer === event.payer &&
                    previous.coinEvent.actor === event.actor &&
                    previous.coinEvent.subject === event.subject &&
                    previous.coinEvent.transfer === event.transfer) {
                const amount = previous.coinEvent.amount + event.amount;
                if (Number.isSafeInteger(amount)) {
                    previous.coinEvent = Object.assign({}, event, { amount });
                    previous.count++;
                    const who = `${event.label || event.actor}の`;
                    previous.message = event.payment ? paymentMessage(previous.coinEvent, previous.count)
                        : `${who}${event.subject}発動 → +${amount}コイン（${previous.count}回）`;
                    continue;
                }
            }
            if (!event) {
                grouped.push(entry === '__SEP__' ? entry : { ...entry });
                continue;
            }
            let message = entry.message;
            if (event.payment && event.actor) message = paymentMessage(event, 1);
            else if (event.label && event.label !== event.actor) {
                const prefix = `${event.actor}の${event.subject}発動`;
                message = message.includes(prefix)
                    ? message.replace(prefix, () => `${event.label}の${event.subject}発動`)
                    : `${event.label}の${visibleLogMessage(message, { stripLeadingEmoji: true })}`;
            }
            grouped.push({ ...entry, coinEvent: event, count: 1, message });
        }
        return grouped;
    }

    function turnCoinSummary(entries, display, options = {}) {
        const actor = options.turnPlayerName || '';
        if (!actor) return null;
        const players = Array.isArray(options.players) ? options.players : [];
        if (players.filter(player => player && player.name === actor).length > 1) return null;
        let income = 0, payment = 0;
        for (const entry of Array.isArray(entries) ? entries : []) {
            const event = coinEvent(entry, display, options);
            if (!event) continue;
            if (event.payment) payment += event.amount;
            else if (event.actor === actor) income += event.amount;
        }
        return Object.freeze({ actor, income, payment, net: income - payment });
    }

    function buildRecentEventsHtml(entries, currentEntries, display, escapeHtml, options = {}) {
        const recent = groupCoinEvents(projectHistoryActors(entries, display, options), display,
            Object.assign({}, options, { turnPlayerName: '' }))
            .filter(entry => entry !== '__SEP__').slice(-4);
        const summary = turnCoinSummary(currentEntries, display, options);
        const heading = summary && (summary.income || summary.payment)
            ? `<div class="plaza-event-summary">${escapeHtml(summary.actor)}の施設収支: 収入${summary.income} / 支払い${summary.payment} / ${summary.net >= 0 ? '+' : ''}${summary.net}コイン</div>`
            : '';
        const balance = options.turnBalance;
        const balanceHtml = balance && Number.isSafeInteger(balance.net)
            ? `<div class="plaza-event-summary">${escapeHtml(balance.actor)}のこの手番: ${balance.net >= 0 ? '+' : ''}${balance.net}コイン（建設・特殊効果を含む）</div>`
            : '';
        return balanceHtml + heading + buildLogEntriesHtml(recent, display, escapeHtml, options);
    }

    function summaryDetails(entry, cls, options) {
        const detail = extractLogDetails(entry, options);
        const resolution = entry.coinResolution;
        const transfer = resolution?.transfers?.length === 1 ? resolution.transfers[0] : null;
        const players = options.players;
        if (transfer && players && Number.isInteger(transfer.to) && Number.isSafeInteger(transfer.amount)) {
            const payment = cls === 'log-lose';
            const actor = payment ? transfer.from : transfer.to;
            const other = payment ? transfer.to : transfer.from;
            if (players[actor]) return {
                actor: seatName(players, actor), target: seatName(players, other), subject: resolution.subject,
                amount: (payment ? '-' : '+') + transfer.amount,
            };
        }
        const message = String(entry.message || '');
        if (detail.subject === 'テレビ局' && detail.amount) return detail;
        const amount = detail.amount;
        detail.amount = '';
        if (amount && (cls === 'log-gain' || cls === 'log-lose' ||
                (['log-special', 'log-build'].includes(cls) && /[+-]\d+コイン$/.test(message)))) {
            const sign = cls === 'log-lose' ? '-' : '+';
            detail.amount = /^[+-]/.test(amount) ? amount : sign + amount;
        }
        return detail;
    }

    function buildLogSummaryHtml(currentLog, display, escapeHtml, options = {}) {
        if (!Array.isArray(currentLog) || typeof escapeHtml !== 'function') return '';
        const counts = { "収入": 0, "支払い": 0, "建設": 0, "特殊": 0, "ダイス": 0 };
        currentLog.slice(-8).forEach(entry => {
            const { label } = classifyLogEntry(entry, display);
            if (counts[label] !== undefined) counts[label]++;
        });
        const parts = [];
        const latest = currentLog[currentLog.length - 1];
        if (latest) {
            parts.push(`<span class="log-chip highlight">最新: ${escapeHtml(visibleLogMessage(latest.message, options))}</span>`);
            const details = summaryDetails(latest, classifyLogEntry(latest, display).cls, options);
            const detailCards = [];
            if (details.actor) detailCards.push(`<span class="log-detail-card"><span class="log-detail-label">主体</span><span class="log-detail-value">${escapeHtml(details.actor)}</span></span>`);
            if (details.subject) detailCards.push(`<span class="log-detail-card"><span class="log-detail-label">対象カード</span><span class="log-detail-value">${escapeHtml(details.subject)}</span></span>`);
            if (details.target) detailCards.push(`<span class="log-detail-card"><span class="log-detail-label">相手/対象</span><span class="log-detail-value">${escapeHtml(details.target)}</span></span>`);
            if (details.amount) {
                const amountText = details.amount + 'コイン';
                detailCards.push(`<span class="log-detail-card"><span class="log-detail-label">コイン変動</span><span class="log-detail-value">${escapeHtml(amountText)}</span></span>`);
            }
            if (detailCards.length > 0) parts.push(`<div class="log-detail-row">${detailCards.join('')}</div>`);
        } else {
            parts.push('<span class="log-chip">ログはまだありません</span>');
        }
        Object.entries(counts).forEach(([label, count]) => {
            if (count > 0) parts.push(`<span class="log-chip">${label} ${count}</span>`);
        });
        return parts.join('');
    }

    function sameHistoryEntry(left, right) {
        return left === right || (left?.type === right?.type && left?.message === right?.message &&
            JSON.stringify(left?.diceResolution) === JSON.stringify(right?.diceResolution) &&
            JSON.stringify(left?.coinResolution) === JSON.stringify(right?.coinResolution));
    }

    function updateLogHistory(previousEntries, previousLength, currentEntries, maxEntries = MAX_FULL_LOG, buildType = null) {
        const fullLog = Array.isArray(previousEntries) ? previousEntries.slice() : [];
        const currentLog = Array.isArray(currentEntries) ? currentEntries : [];
        const priorLength = Number.isInteger(previousLength) && previousLength >= 0
            ? previousLength
            : 0;
        // A reroll replaces the entire turn log and can add as many entries as
        // it removed. Only skip a prefix if its retained rows actually match.
        const start = fullLog.length - priorLength;
        const extendsPrevious = currentLog.length >= priorLength &&
            fullLog.slice(Math.max(0, start)).every((entry, index) =>
                sameHistoryEntry(entry, currentLog[index + Math.max(0, -start)]));
        // An Undo snapshot can contain just the last 30 pre-build entries.
        // Keep older history and remove the purchase and its market refill.
        const undoIndex = buildType && currentLog.length < priorLength && currentLog.length > 0
            ? fullLog.findIndex((entry, index) => entry.type === buildType &&
                index - currentLog.length >= Math.max(0, start) && currentLog.every((row, offset) =>
                    sameHistoryEntry(row, fullLog[index - currentLog.length + offset])))
            : -1;
        if (undoIndex >= 0) {
            fullLog.length = undoIndex;
        } else if (!extendsPrevious) {
            const isReroll = currentLog.some(entry => entry &&
                typeof entry.message === 'string' &&
                entry.message.startsWith('📡'));
            if (!isReroll && fullLog.length > 0 && currentLog.length > 0) fullLog.push('__SEP__');
            fullLog.push(...currentLog);
        } else {
            fullLog.push(...currentLog.slice(priorLength));
        }
        const limit = Number.isInteger(maxEntries) && maxEntries >= 0 ? maxEntries : MAX_FULL_LOG;
        let bounded = fullLog;
        if (bounded.length > limit) {
            bounded = bounded.slice(bounded.length - limit);
            while (bounded.length > 0 && bounded[0] === '__SEP__') bounded.shift();
        }
        return Object.freeze({
            entries: Object.freeze(bounded),
            currentLength: currentLog.length,
            entryCount: bounded.filter(entry => entry !== '__SEP__').length,
        });
    }

    function createHistoryController(options = {}) {
        let entries = Array.isArray(options.entries) ? options.entries.slice() : [];
        let currentLength = Number.isInteger(options.currentLength) && options.currentLength >= 0
            ? options.currentLength
            : 0;
        const maxEntries = Number.isInteger(options.maxEntries) && options.maxEntries >= 0
            ? options.maxEntries
            : MAX_FULL_LOG;

        function snapshot() {
            const detachedEntries = Object.freeze(entries.slice());
            return Object.freeze({
                entries: detachedEntries,
                currentLength,
                entryCount: detachedEntries.filter(entry => entry !== '__SEP__').length,
            });
        }

        function append(currentEntries) {
            const history = updateLogHistory(
                entries,
                currentLength,
                currentEntries,
                maxEntries,
                options.buildType
            );
            entries = Array.from(history.entries);
            currentLength = history.currentLength;
            return snapshot();
        }

        function reset() {
            entries = [];
            currentLength = 0;
            return snapshot();
        }

        return Object.freeze({ snapshot, append, reset });
    }

    function buildLogToggleView(collapsed) {
        return Object.freeze({
            collapsed: collapsed === true,
            iconText: collapsed === true ? '▶' : '▼',
            ariaExpanded: collapsed === true ? 'false' : 'true',
        });
    }

    return Object.freeze({
        makeLogTypeDisplay,
        classifyLogEntry,
        extractLogDetails,
        buildLogEntriesHtml,
        buildLogSummaryHtml,
        coinEvent,
        createTownCoinHistory,
        groupCoinEvents,
        projectHistoryActors,
        turnCoinSummary,
        buildRecentEventsHtml,
        buildLogToggleView,
        updateLogHistory,
        createHistoryController,
    });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiLogDisplay;
if (typeof window !== 'undefined') window.UiLogDisplay = UiLogDisplay;
if (typeof globalThis !== 'undefined') globalThis.UiLogDisplay = UiLogDisplay;
