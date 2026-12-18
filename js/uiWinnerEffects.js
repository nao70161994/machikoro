'use strict';

const UiWinnerEffects = (() => {
    const REQUIRED_EFFECTS = Object.freeze([
        'setStatusHtml',
        'announceWinner',
        'markPresented',
        'playWinSound',
        'recordStats',
        'notifyFinish',
        'clearSavedGame',
        'refreshPwaUpdateState',
        'updateResumeButton',
        'startConfetti',
        'applyTerminalControls',
        'renderTutorial',
        'renderLog',
        'renderPlayers',
        'focusWinnerAction',
    ]);

    const TERMINAL_CONTROLS = Object.freeze({
        rollDisabled: true,
        skipDisabled: true,
        skipText: '建設しないでターン終了',
        rerollDisplay: 'none',
        diceChooseHtml: '',
        buildMenuHtml: '',
    });

    /**
     * @param {Document} document
     * @param {(previous: string, next: string) => boolean} sameMarkup
     */
    function createDomEffects(document, sameMarkup) {
        let previousHtml = null;
        let previousScreen = null;

        function showFinished() {
            document.body?.classList?.add('game-finished');
            const timeline = document.getElementById('turnTimeline');
            if (timeline) timeline.style.display = 'none';
        }

        function clearFinished() {
            previousHtml = null;
            previousScreen = null;
            document.body?.classList?.remove('game-finished');
            document.getElementById('status')?.classList.remove('game-winner');
        }

        function setStatusHtml(html, firstPresentation = false) {
            const status = document.getElementById('status');
            status.classList.add('game-winner');
            // DOM serialization normalizes inline SVG and includes live details.open.
            // Compare the render input and keep focus on the same result screen.
            if (!firstPresentation && previousScreen && previousScreen === status.firstElementChild &&
                    sameMarkup(previousHtml, html)) {
                previousHtml = html;
                return;
            }
            const focused = firstPresentation ? '' : document.activeElement?.id;
            const vote = firstPresentation ? '' : document.getElementById('winnerRematchStatus')?.textContent;
            const previousDecline = document.getElementById('winnerDeclineButton');
            const voting = !firstPresentation && previousDecline?.hidden === false;
            const proposalId = voting && previousDecline.dataset?.proposalId;
            const previousAgree = voting && document.getElementById('winnerRematchButton');
            status.innerHTML = html;
            previousHtml = html;
            previousScreen = status.firstElementChild;
            const rematch = document.getElementById('winnerRematchStatus');
            if (rematch) rematch.textContent = vote || '';
            const decline = document.getElementById('winnerDeclineButton');
            if (decline) {
                decline.hidden = !voting;
                if (proposalId) decline.dataset.proposalId = proposalId;
                const agree = document.getElementById('winnerRematchButton');
                if (agree && previousAgree) {
                    agree.textContent = previousAgree.textContent;
                    if (previousAgree.getAttribute?.('aria-disabled') === 'true') agree.setAttribute('aria-disabled', 'true');
                }
            }
            if (focused === 'winnerRematchButton' || (voting && focused === 'winnerDeclineButton')) {
                document.getElementById(focused)?.focus({ preventScroll: true });
            }
        }

        function announceWinner(text) {
            const announcer = document.getElementById('turnStatusAnnouncer');
            if (announcer) announcer.textContent = text;
        }

        function focusWinnerAction() {
            /** @type {HTMLElement | null} */
            const heading = document.querySelector('.winner-title');
            if (heading && typeof heading.focus === 'function') {
                heading.focus({ preventScroll: true });
                heading.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            }
        }

        return Object.freeze({
            showFinished,
            clearFinished,
            setStatusHtml,
            announceWinner,
            focusWinnerAction,
        });
    }

    function execute(plan = {}, effects = {}) {
        for (const name of REQUIRED_EFFECTS) {
            if (typeof effects[name] !== 'function') {
                throw new TypeError(`${name} effect is required`);
            }
        }
        effects.setStatusHtml(typeof plan.statusHtml === 'string' ? plan.statusHtml : '');
        if (plan.firstPresentation === true) {
            effects.markPresented();
            effects.announceWinner(
                typeof plan.winnerStatusText === 'string' ? plan.winnerStatusText : ''
            );
            effects.playWinSound();
            effects.recordStats();
            effects.notifyFinish();
        }
        effects.clearSavedGame();
        effects.refreshPwaUpdateState();
        effects.updateResumeButton();
        if (plan.firstPresentation === true) effects.startConfetti();
        effects.applyTerminalControls(TERMINAL_CONTROLS);
        effects.renderTutorial();
        effects.renderLog();
        effects.renderPlayers();
        if (plan.firstPresentation === true) effects.focusWinnerAction();
    }

    return Object.freeze({ REQUIRED_EFFECTS, TERMINAL_CONTROLS, execute, createDomEffects });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiWinnerEffects;
if (typeof window !== 'undefined') window.UiWinnerEffects = UiWinnerEffects;
if (typeof globalThis !== 'undefined') globalThis.UiWinnerEffects = UiWinnerEffects;
