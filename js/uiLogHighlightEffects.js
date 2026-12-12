'use strict';

const UiLogHighlightEffects = (() => {
    /**
     * @typedef {HTMLElement & { open?: boolean }} HighlightElement
     * @typedef {{ name?: string } | null} Player
     * @typedef {{ players?: Player[] } | null} Game
     * @typedef {{
     *   document: Pick<Document, 'querySelectorAll' | 'getElementById'> & { body: HTMLElement | null, defaultView?: Window | null },
     *   getGame: () => Game,
     *   getTimer: () => number | null,
     *   setTimer: (timer: number | null) => void,
     *   clearTimeout: (timer: number) => void,
     *   schedule: (callback: () => void, delay: number) => number,
     * }} Dependencies
     */

    /**
     * @param {Dependencies} dependencies
     */
    function create(dependencies) {
        if (!dependencies || !dependencies.document ||
                typeof dependencies.document.querySelectorAll !== 'function' ||
                typeof dependencies.document.getElementById !== 'function' ||
                typeof dependencies.getGame !== 'function' ||
                typeof dependencies.getTimer !== 'function' ||
                typeof dependencies.setTimer !== 'function' ||
                typeof dependencies.clearTimeout !== 'function' ||
                typeof dependencies.schedule !== 'function') {
            throw new TypeError('UI log highlight dependencies are required');
        }

        /**
         * @param {string} playerName
         * @param {string} targetName
         * @param {string} cardName
         * @param {string} logMessage
         * @returns {boolean}
         */
        function highlight(playerName = '', targetName = '', cardName = '', logMessage = '') {
            const { document } = dependencies;
            Array.from(document.querySelectorAll('.log-related-highlight'))
                .forEach(element => element.classList.remove('log-related-highlight'));
            const previousTimer = dependencies.getTimer();
            if (previousTimer !== null) {
                dependencies.clearTimeout(previousTimer);
                dependencies.setTimer(null);
            }

            const game = dependencies.getGame();
            if (!game || !Array.isArray(game.players)) return false;
            const relatedNames = new Set([playerName, targetName].filter(Boolean));
            if ([...relatedNames].some(name =>
                game.players.filter(player => player && player.name === name).length > 1)) return false;
            const matches = [];
            game.players.forEach((player, index) => {
                if (!player || game.players.filter(candidate => candidate && candidate.name === player.name).length !== 1) return;
                if (relatedNames.size > 0 ? !relatedNames.has(player.name) : !String(logMessage).includes(player.name)) return;
                const box = /** @type {HighlightElement | null} */ (
                    document.getElementById(`playerBox${index}`)
                );
                if (!box) return;
                if (box.tagName === 'DETAILS') box.open = true;
                box.classList.add('log-related-highlight');
                matches.push(box);
            });
            if (cardName) {
                const playerRoot = document.getElementById('players');
                const roots = matches.length > 0 ? matches : [playerRoot];
                roots.filter(Boolean).forEach(root => {
                    Array.from(root.querySelectorAll('[data-card-name]')).forEach(card => {
                        if (card.dataset.cardName !== cardName) return;
                        card.classList.add('log-related-highlight');
                        matches.push(card);
                    });
                });
            }

            const first = matches[0];
            if (!first) return false;
            if (typeof first.scrollIntoView === 'function') {
                const reduceMotion = document.body?.classList.contains('accessibility-reduced-motion') ||
                    document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                first.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
            }
            dependencies.setTimer(dependencies.schedule(() => {
                matches.forEach(element => element.classList.remove('log-related-highlight'));
                dependencies.setTimer(null);
            }, 2200));
            return true;
        }

        return Object.freeze({ highlight });
    }

    /**
     * @param {{
     *   document: Document,
     *   getView: () => Window,
     *   Observer: typeof MutationObserver | null,
     *   schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>,
     *   cancel: (timer: ReturnType<typeof setTimeout>) => void,
     * }} options
     */
    function createTownCoinEffects({ document, getView, Observer, schedule, cancel }) {
        const townCoinEffects = new Set();
        const townCoinPulses = new Set();
        let townCoinVisibilityObserver = null;

        function clearTownCoinEffects() {
            for (const effect of townCoinEffects) {
                cancel(effect.timer);
                effect.clear();
            }
            townCoinEffects.clear();
            for (const effect of townCoinPulses) {
                cancel(effect.timer);
                effect.clear();
            }
            townCoinPulses.clear();
        }

        function showTownCoinAmount(source, wallet, amount, payment) {
            if (townCoinEffects.size >= 6 || !wallet?.getBoundingClientRect || !document.body?.appendChild) return;
            const target = wallet.getBoundingClientRect();
            const origin = source?.getBoundingClientRect?.();
            const hud = document.getElementById('plazaPlayerHud')?.getBoundingClientRect?.();
            const opponentBounds = wallet.closest?.('.plaza-hud-opponents')?.getBoundingClientRect?.();
            const walletViewport = opponentBounds?.width > 0 && opponentBounds?.height > 0
                ? opponentBounds : hud;
            const viewport = document.getElementById('plazaViewport')?.getBoundingClientRect?.();
            const screen = document.getElementById('gameScreen');
            const visible = (rect, bounds) => rect && bounds && rect.width > 0 && rect.height > 0 &&
                rect.left < bounds.right && rect.right > bounds.left &&
                rect.top < bounds.bottom && rect.bottom > bounds.top;
            const view = getView();
            const screenBounds = { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight };
            if (!visible(target, hud) || !visible(target, walletViewport) ||
                    !visible(target, screenBounds) || screen?.style.display === 'none') return;
            const reduced = document.body.classList?.contains('accessibility-reduced-motion') ||
                view.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            const staticAmount = reduced || payment || !visible(origin, viewport) || !visible(origin, screenBounds);
            const marker = document.createElement('span');
            marker.className = `plaza-coin-amount${staticAmount ? ' plaza-coin-static' : ''}${payment ? ' plaza-coin-payment' : ''}`;
            marker.textContent = `${payment ? '-' : '+'}${amount}`;
            marker.setAttribute('aria-hidden', 'true');
            const start = staticAmount ? target : origin;
            marker.style.left = `${start.left + start.width / 2}px`;
            marker.style.top = `${start.top + start.height / 2}px`;
            marker.style.setProperty('--coin-dx', `${target.left + target.width / 2 - start.left - start.width / 2}px`);
            marker.style.setProperty('--coin-dy', `${target.top + target.height / 2 - start.top - start.height / 2}px`);
            document.body.appendChild(marker);
            const effect = { clear: () => marker.remove(), timer: null };
            effect.timer = schedule(() => { effect.clear(); townCoinEffects.delete(effect); }, 900);
            townCoinEffects.add(effect);
            if (!townCoinVisibilityObserver && Observer && screen) {
                townCoinVisibilityObserver = new Observer(() => {
                    if (document.documentElement?.dataset?.design !== 'plaza' || screen.style.display === 'none') {
                        clearTownCoinEffects();
                    }
                });
                townCoinVisibilityObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-design'] });
                townCoinVisibilityObserver.observe(screen, { attributes: true, attributeFilter: ['style'] });
            }
        }

        function pulse(container, index, subject, cls, amount) {
            const panel = container.querySelector(`#playerBox${index}`);
            if (!panel) return;
            const targets = Array.from(panel.querySelectorAll('[data-town-building]'))
                .filter(element => element.dataset.townBuilding === `card:${subject}` ||
                    element.dataset.townBuilding === `landmark:${subject}`);
            if (cls === 'town-payment-pulse') {
                const coins = panel.querySelector('.player-coins');
                if (coins) targets.push(coins);
            }
            if (document.documentElement?.dataset?.design === 'plaza') {
                const hudCoins = document.getElementById('plazaPlayerHud')?.querySelector(
                    `[data-player-index="${index}"] .plaza-player-coins`);
                if (hudCoins) targets.push(hudCoins);
                if (hudCoins) showTownCoinAmount(targets[0] || hudCoins, hudCoins, amount,
                    cls === 'town-payment-pulse');
            }
            for (const element of targets) {
                element.classList.add(cls);
                const effect = { clear: () => element.classList.remove(cls), timer: null };
                effect.timer = schedule(() => { effect.clear(); townCoinPulses.delete(effect); }, 1200);
                townCoinPulses.add(effect);
            }
        }

        return Object.freeze({ pulse, clear: clearTownCoinEffects, showAmount: showTownCoinAmount });
    }

    function createLogPanel({ document, buildLogToggleView, closeDisclosures, isMobile }) {
        let gameLogPresentationInitialized = false;

        function setLogCollapsed(collapsed) {
            const log = document.getElementById('log');
            const icon = document.getElementById('logToggleIcon');
            const header = document.querySelector('.log-header');
            if (!log || !icon || !header || !log.classList || !header.classList) return false;
            if (log.classList.contains('collapsed') !== (collapsed === true)) {
                log.classList.toggle('collapsed');
            }
            if (document.documentElement?.dataset?.design === 'cardboard') {
                document.getElementById('gameLogContainer')?.classList.toggle('cardboard-panel-open', !collapsed);
                if (!collapsed) closeDisclosures();
                document.getElementById('cardboardLogToggle')?.setAttribute('aria-expanded', String(!collapsed));
            }
            const view = buildLogToggleView(collapsed);
            icon.textContent = view.iconText;
            header.classList.toggle('collapsed', view.collapsed);
            if (typeof header.setAttribute === 'function') header.setAttribute('aria-expanded', view.ariaExpanded);
            return true;
        }

        function syncInitialGameLogPresentation() {
            const gameScreen = document.getElementById('gameScreen');
            if (!gameScreen || gameScreen.style?.display !== 'block') {
                gameLogPresentationInitialized = false;
                return;
            }
            if (gameLogPresentationInitialized) return;
            gameLogPresentationInitialized = true;
            const isSunsetMobile = ['sunset', 'plaza'].includes(document.documentElement?.dataset?.design) &&
                isMobile();
            setLogCollapsed(isSunsetMobile || document.documentElement?.dataset?.design === 'cardboard');
        }

        function toggleLog() {
            if (document.documentElement?.dataset?.design === 'cardboard') {
                const open = document.getElementById('gameLogContainer')?.classList.contains('cardboard-panel-open');
                if (!setLogCollapsed(Boolean(open))) return false;
                const target = document.querySelector(open ? '#cardboardMoreMenu > summary' : '#gameLogContainer .log-header');
                target?.focus?.({ preventScroll: true });
                return true;
            }
            const log = document.getElementById("log");
            if (!log || !log.classList) return false;
            const collapsed = log.classList.toggle("collapsed");
            return setLogCollapsed(collapsed);
        }

        return Object.freeze({ setLogCollapsed, syncInitialGameLogPresentation, toggleLog });
    }

    return Object.freeze({ create, createTownCoinEffects, createLogPanel });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiLogHighlightEffects;
if (typeof window !== 'undefined') Object.assign(window, { UiLogHighlightEffects });
if (typeof globalThis !== 'undefined') globalThis.UiLogHighlightEffects = UiLogHighlightEffects;
