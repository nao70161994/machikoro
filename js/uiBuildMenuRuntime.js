'use strict';

/* global UiBuildMenu, UiMarketTarget */
const UiBuildMenuRuntime = (() => {
    function create(dependencies) {
        const {
            document, market, filter, getGame, getCardBoard, isSmallScreen,
            getShortcutView, canRestoreActionFocus, buildHtml, isDisabled, focusGame,
        } = dependencies;
        const buildActionFocusController = UiBuildMenu.createActionFocusController();

        function renderBuildShortcut(forceHidden = false) {
            const button = document.getElementById('btnBuildShortcut');
            const compact = UiMarketTarget.id(document) === 'cardboardMarket';
            const undo = document.getElementById('btnUndoShortcut');
            if (undo) {
                const available = !forceHidden && compact && dependencies.getUndoView().enabled;
                UiBuildMenu.applyBuildShortcutView(undo, {
                    display: available ? 'block' : 'none', disabled: !available,
                    ariaHidden: available ? 'false' : 'true',
                });
            }
            if (button) {
                button.setAttribute('aria-controls', compact ? 'cardboardMarketDialog' : 'buildMenu');
                button.setAttribute('aria-haspopup', compact ? 'dialog' : 'false');
            }
            return UiBuildMenu.applyBuildShortcutView(button, getShortcutView(forceHidden));
        }

        function focusBuildMenu() {
            const id = UiMarketTarget.id(document);
            if (id === 'cardboardMarket' && getCardBoard()?.openMarket()) return true;
            return UiBuildMenu.focusAndScrollToBuildMenu(document.getElementById(id));
        }

        function renderBuildMenu() {
            const id = UiMarketTarget.id(document);
            const compact = id === 'cardboardMarket';
            const buildMenu = document.getElementById(id);
            const currentGame = getGame();
            renderBuildShortcut();
            if (!buildMenu || !currentGame) return;
            UiBuildMenu.bindBuildMenuPointerCapture(buildMenu);
            const activeElement = document.activeElement;
            let activeWithinBuildMenu = false;
            let ancestor = activeElement;
            while (ancestor) {
                if (ancestor === buildMenu) {
                    activeWithinBuildMenu = true;
                    break;
                }
                ancestor = ancestor.parentElement;
            }
            const actionElement = activeWithinBuildMenu && typeof activeElement?.closest === 'function'
                ? /** @type {HTMLElement | null} */ (activeElement.closest('[data-action]'))
                : /** @type {HTMLElement | null} */ (activeElement);
            const focusPlan = buildActionFocusController.plan(activeWithinBuildMenu ? {
                action: actionElement?.dataset?.action,
                cardName: actionElement?.dataset?.cardName,
                landmarkName: actionElement?.dataset?.landmarkName,
            } : {}, canRestoreActionFocus());
            const current = currentGame.currentPlayer();
            const compactMarketViewport = document.documentElement?.dataset?.design === 'plaza' ||
                isSmallScreen();
            const actionState = market.prepareActions(currentGame, compactMarketViewport);
            const marketHtml = buildHtml(current, actionState.canBuildCardAction, actionState.canBuildLandmarkAction, compact);
            const board = compact && getCardBoard();
            if (board) {
                // A completed purchase restores focus on the board. Do not
                // reopen a disclosure or focus the now disabled buy button.
                if (board.updateMarket(marketHtml) === true) return;
            } else UiBuildMenu.updateBuildMenuHtml(buildMenu, marketHtml);
            UiBuildMenu.applyBuildActionFocusPlan(focusPlan, {
                findIdentity(identity) {
                    if (!identity || typeof buildMenu.querySelectorAll !== 'function') return null;
                    const market = document.getElementById('cardboardMarket');
                    const elements = Array.from(new Set([buildMenu, market].filter(Boolean))).flatMap(container => Array.from(
                        /** @type {NodeListOf<HTMLElement>} */ (container.querySelectorAll(`[data-action="${identity.action}"]`))
                    ));
                    return Array.from(elements)
                        .find(element => identity.action === 'buildCard'
                            ? element.dataset?.cardName === identity.name
                            : element.dataset?.landmarkName === identity.name) || null;
                },
                focusIdentity: focusBuildActionElement,
                focusFallback() {
                    const marketDialog = /** @type {HTMLDialogElement | null} */ (document.getElementById('cardboardMarketDialog'));
                    if (marketDialog?.open) {
                        const marketAction = /** @type {HTMLElement | null} */ (
                            document.querySelector('#cardboardMarket .compact-market-buy:not(:disabled), #cardboardMarket .compact-market-detail') ||
                            document.getElementById('cardboardMarketClose')
                        );
                        if (focusBuildActionElement(marketAction)) return true;
                    }
                    const btnSkip = /** @type {HTMLButtonElement} */ (document.getElementById('btnSkip'));
                    return focusBuildActionElement(btnSkip) || focusGame();
                },
            });
        }

        /** @param {HTMLElement | null} element */
        function focusBuildActionElement(element) {
            for (let parent = element?.parentElement; parent; parent = parent.parentElement) {
                if (parent.tagName === 'DETAILS') (/** @type {HTMLDetailsElement} */ (parent)).open = true;
            }
            if (!focusMarketElement(element)) return false;
            element.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
            return true;
        }

        /** @param {HTMLElement | null} element */
        function focusMarketElement(element) {
            if (!element || typeof element.focus !== 'function' ||
                    !UiBuildMenu.canRestoreCardFilterFocus(cardFilterFocusFacts(element))) return false;
            try {
                element.focus({ preventScroll: true });
            } catch (_) {
                try {
                    element.focus();
                } catch (_) {
                    return false;
                }
            }
            return true;
        }

        /** @param {HTMLElement} element */
        function cardFilterFocusFacts(element) {
            let ancestor = element;
            let ancestorHidden = false;
            while (ancestor) {
                const style = /** @type {CSSStyleDeclaration} */ (ancestor.style);
                /** @type {Window | null} */
                const view = document.defaultView;
                const computed = view && typeof view.getComputedStyle === 'function'
                    ? view.getComputedStyle(ancestor)
                    : null;
                if (ancestor.hidden || ancestor.inert || ancestor.getAttribute?.('aria-hidden') === 'true' ||
                    style.display === 'none' || style.visibility === 'hidden' ||
                    computed?.display === 'none' || computed?.visibility === 'hidden') {
                    ancestorHidden = true;
                    break;
                }
                ancestor = ancestor.parentElement;
            }
            return {
                connected: element?.isConnected !== false,
                hidden: !!element?.hidden,
                disabled: isDisabled(element),
                ancestorHidden,
            };
        }

        function restoreCardFilterFocus(plan) {
            if (!plan.restore) return false;
            const buildMenu = document.getElementById(UiMarketTarget.id(document));
            if (!buildMenu || typeof buildMenu.querySelectorAll !== 'function') return false;
            const targets = /** @type {NodeListOf<HTMLElement>} */ (
                buildMenu.querySelectorAll('[data-action="setCardFilter"]')
            );
            const target = Array.from(targets)
                .find(button => button.dataset?.cardFilter === plan.cardFilter);
            return focusMarketElement(target || null);
        }

        function setCardFilter(color, sourceElement = null) {
            const focusPlan = UiBuildMenu.cardFilterFocusPlan(color, {
                action: sourceElement?.dataset?.action,
                cardFilter: sourceElement?.dataset?.cardFilter,
            });
            const transition = filter.set(color);
            if (transition.shouldRender) renderBuildMenu();
            restoreCardFilterFocus(focusPlan);
        }

        return Object.freeze({
            renderBuildShortcut, focusBuildMenu, renderBuildMenu, setCardFilter,
            resetFocus: () => buildActionFocusController.reset(),
        });
    }

    return Object.freeze({ create });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiBuildMenuRuntime;
if (typeof window !== 'undefined') Object.assign(window, { UiBuildMenuRuntime });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { UiBuildMenuRuntime });
