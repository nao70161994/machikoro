'use strict';

const UiRenderRuntime = (() => {
    const branches = Object.freeze({
        NONE: 'none',
        WINNER: 'winner',
        ACTIVE: 'active',
    });
    const requiredEffects = Object.freeze({
        [branches.WINNER]: Object.freeze(['syncTutorialControls', 'renderWinnerState']),
        [branches.ACTIVE]: Object.freeze(['syncTutorialControls', 'renderActiveGameState', 'persistAfterRender']),
    });

    function plan(facts = {}) {
        if (facts.hasGame !== true) {
            return Object.freeze({ branch: branches.NONE, current: null, winner: null });
        }
        if (facts.winner) {
            return Object.freeze({ branch: branches.WINNER, current: facts.current, winner: facts.winner });
        }
        return Object.freeze({ branch: branches.ACTIVE, current: facts.current, winner: null });
    }

    function execute(renderPlan, effects = {}) {
        if (!renderPlan || !Object.values(branches).includes(renderPlan.branch)) {
            throw new TypeError('valid render plan is required');
        }
        if (renderPlan.branch === branches.NONE) return;
        for (const name of requiredEffects[renderPlan.branch]) {
            if (typeof effects[name] !== 'function') {
                throw new TypeError(`${name} effect is required`);
            }
        }

        effects.syncTutorialControls();
        if (renderPlan.branch === branches.WINNER) {
            effects.renderWinnerState(renderPlan.winner);
            return;
        }
        effects.renderActiveGameState(renderPlan.current);
        effects.persistAfterRender();
    }

    /** @param {{document: Document, snapshotBuildings: Function, animateBuildings: Function, sameMarkup: Function}} dependencies */
    function createPlayerPanels({ document, snapshotBuildings, animateBuildings, sameMarkup }) {
        const panelsByContainer = new WeakMap();
        const boundContainers = new WeakSet();
        const selector = 'details.player-box-compact';

        function renderNavigation(html, promoteNavigation) {
            const navigation = document.getElementById('playerNavigation');
            if (!navigation) return;
            const activeLink = document.activeElement;
            const focusedHref = activeLink && navigation.contains?.(activeLink) ? activeLink.getAttribute('href') : null;
            if (navigation.innerHTML !== html) navigation.innerHTML = html;
            navigation.style.display = html ? 'flex' : 'none';
            const playerArea = document.querySelector('.player-area');
            const gameScreen = document.getElementById('gameScreen');
            const gameLog = document.getElementById('gameLogContainer');
            const navigationParent = promoteNavigation ? gameScreen : playerArea;
            const navigationAnchor = promoteNavigation ? gameLog : document.getElementById('players');
            if (navigationParent && navigationAnchor &&
                    (navigation.parentElement !== navigationParent || navigation.nextElementSibling !== navigationAnchor)) {
                navigationParent.insertBefore(navigation, navigationAnchor);
            }
            if (focusedHref && document.activeElement !== activeLink) {
                Array.from(navigation.querySelectorAll('a')).find(link => link.getAttribute('href') === focusedHref)?.focus();
            }
        }

        function bindDisclosure(container) {
            if (boundContainers.has(container) || typeof container.addEventListener !== 'function') return;
            function remember(panel) {
                const current = panelsByContainer.get(container);
                if (!current) return;
                if (panel.open) current.openPanelIds.add(panel.id);
                else current.openPanelIds.delete(panel.id);
            }
            container.addEventListener('click', event => {
                const target = event.target;
                if (target?.closest('button')) return;
                const panel = target?.closest('summary')?.parentElement;
                if (!panel?.matches?.(selector)) return;
                event.preventDefault();
                panel.open = !panel.open;
                remember(panel);
            }, true);
            container.addEventListener('toggle', event => {
                if (event.target?.matches?.(selector)) remember(event.target);
            }, true);
            boundContainers.add(container);
        }

        function render(container, { players, session, turnCount, html, replaying, animate }) {
            bindDisclosure(container);
            const previous = panelsByContainer.get(container);
            // A new roster starts a new session even at the same turn and seat IDs.
            // Action adoption and Undo may replace the players within one session.
            const sameSession = previous && previous.session === session;
            if (sameSession && previous.replaying && !replaying) {
                // Replay completion establishes the baseline even for unchanged markup.
                previous.buildings = snapshotBuildings(players);
                previous.replaying = false;
            }
            if (sameSession && previous.players === players &&
                    previous.firstChild === container.firstElementChild && sameMarkup(previous.html, html)) {
                previous.html = html;
                return;
            }

            const buildings = snapshotBuildings(players);
            const restoreDisclosure = sameSession && turnCount >= previous.turnCount;
            const openPanelIds = new Set(restoreDisclosure ? previous.openPanelIds : []);
            if (restoreDisclosure) {
                container.querySelectorAll(selector).forEach(panel => {
                    if (panel.open) openPanelIds.add(panel.id);
                });
            }
            const focused = document.activeElement;
            const focusedId = restoreDisclosure && focused?.tagName === 'SUMMARY' &&
                container.contains?.(focused) ? focused.parentElement?.id : null;
            container.innerHTML = html;
            if (animate && !replaying) {
                animateBuildings(container, sameSession ? previous.buildings : null, buildings);
            }
            container.querySelectorAll(selector).forEach(panel => {
                if (openPanelIds.has(panel.id)) panel.open = true;
                if (panel.id === focusedId) panel.querySelector('summary')?.focus({ preventScroll: true });
            });
            panelsByContainer.set(container, {
                players, session, turnCount, openPanelIds, html, replaying, buildings,
                firstChild: container.firstElementChild,
            });
        }

        return Object.freeze({ renderNavigation, render });
    }

    return Object.freeze({ branches, requiredEffects, plan, execute, createPlayerPanels });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiRenderRuntime;
if (typeof window !== 'undefined') window.UiRenderRuntime = UiRenderRuntime;
if (typeof globalThis !== 'undefined') globalThis.UiRenderRuntime = UiRenderRuntime;
