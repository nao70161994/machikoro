'use strict';

const OnlineDomEffects = (() => {
    const roomShare = typeof module !== 'undefined' && module.exports
        ? require('./onlineRoomShare')
        : globalThis.OnlineRoomShare;
    const ids = Object.freeze({
        createButton: 'onlineCreateSubmitButton',
        entry: 'tabContentOnline',
        cpuSpeed: 'onlineCpuSpeed',
        connectivityPanel: 'gameConnectivityPanel',
        gameStatus: 'onlineGameStatus',
        gameScreen: 'gameScreen',
        joinButton: 'onlineJoinSubmitButton',
        playerCount: 'onlinePlayerCount',
        playerName: 'playerNameInput',
        playerSettings: 'onlinePlayerSettings',
        readiness: 'onlineReadinessStatus',
        readinessSummary: 'onlineReadinessSummary',
        rlStatus: 'onlineRlModelStatus',
        setupCountSummary: 'onlineSetupCountSummary',
        rematchStatus: 'winnerRematchStatus',
        rematchButton: 'winnerRematchButton',
        rematchDecline: 'winnerDeclineButton',
        roomId: 'roomIdInput',
        status: 'onlineStatus',
        titleScreen: 'titleScreen',
        waitingPanel: 'onlineWaitingPanel',
    });

    function createRuntime(options = {}) {
        const getDocument = typeof options.getDocument === 'function' ? options.getDocument : () => null;
        let waitingCountdownTimer = null;
        let waitingCopyGeneration = 0;
        let pendingApproval = null;

        function element(id) {
            const documentRef = getDocument();
            return documentRef && typeof documentRef.getElementById === 'function'
                ? documentRef.getElementById(id) : null;
        }

        function text(id) {
            const target = element(id);
            return target && typeof target.textContent === 'string' ? target.textContent : '';
        }

        function setText(id, value) {
            const target = element(id);
            if (!target) return false;
            target.textContent = value;
            return true;
        }

        function setHtml(id, value) {
            const target = element(id);
            if (!target) return false;
            target.innerHTML = value;
            return true;
        }

        function statusKind(value) {
            const message = String(value || '').trim();
            if (!message) return 'neutral';
            if (/^(?:❌|⚠️|🚫)/u.test(message)) return 'error';
            if (/^(?:♻️|🔄)/u.test(message)) return 'restore';
            if (/^(?:⏳|⌛)/u.test(message) || /接続中|待機|待っています|確認しています/u.test(message)) return 'waiting';
            if (/^(?:✅|🎉)/u.test(message) || /参加しました|開始します|成功しました/u.test(message)) return 'success';
            return 'neutral';
        }

        function setStatusKind(target, value) {
            if (target && typeof target.setAttribute === 'function') {
                target.setAttribute('data-status-kind', statusKind(value));
            }
        }

        function setGameStatusText(value) {
            const target = element(ids.gameStatus);
            if (!target) return false;
            const message = String(value || '');
            target.textContent = message;
            setStatusKind(target, message);
            if (target.style) target.style.display = message ? 'block' : 'none';
            const panel = element(ids.connectivityPanel);
            if (message && panel && panel.style) panel.style.display = 'grid';
            return true;
        }

        function setLobbyStatusText(value) {
            const changed = setText(ids.status, value);
            setStatusKind(element(ids.status), value);
            return changed;
        }

        function stopWaitingReservationCountdown() {
            if (waitingCountdownTimer !== null && typeof clearTimeout === 'function') {
                clearTimeout(waitingCountdownTimer);
                waitingCountdownTimer = null;
            }
        }

        function setStatusText(value) {
            stopWaitingReservationCountdown();
            setHtml(ids.waitingPanel, '');
            const lobbyChanged = setLobbyStatusText(value);
            const gameChanged = setGameStatusText(value);
            return lobbyChanged || gameChanged;
        }

        function refreshWaitingReservationCountdowns(now = Date.now()) {
            const panel = element(ids.waitingPanel);
            if (!panel || typeof panel.querySelectorAll !== 'function') return 0;
            let active = 0;
            for (const target of Array.from(panel.querySelectorAll('[data-reserved-until]'))) {
                const reservedUntil = Number(target.getAttribute('data-reserved-until'));
                const playerName = target.getAttribute('data-player-name');
                const { seconds, label } = roomShare.reservationDisplay(playerName, reservedUntil, now);
                target.textContent = label;
                target.title = label;
                if (seconds > 0) active++;
            }
            return active;
        }

        function scheduleWaitingReservationCountdown() {
            stopWaitingReservationCountdown();
            if (refreshWaitingReservationCountdowns() === 0 || typeof setTimeout !== 'function') return false;
            waitingCountdownTimer = setTimeout(() => {
                waitingCountdownTimer = null;
                scheduleWaitingReservationCountdown();
            }, 1000);
            if (waitingCountdownTimer && typeof waitingCountdownTimer.unref === 'function') {
                waitingCountdownTimer.unref();
            }
            return true;
        }

        function focusedControlIdentity(container, documentRef) {
            const active = documentRef && documentRef.activeElement;
            if (!active || !container || typeof container.contains !== 'function' || !container.contains(active)) {
                return null;
            }
            const attributeNames = [
                'data-ui-action', 'data-player-index', 'data-delta', 'data-room-id',
                'data-room-id-value', 'data-waiting-focus', 'id',
            ];
            const attributes = {};
            for (const name of attributeNames) {
                const value = typeof active.getAttribute === 'function' ? active.getAttribute(name) : null;
                if (value !== null) attributes[name] = value;
            }
            return Object.keys(attributes).length > 0 ? attributes : null;
        }

        function focusWithoutScroll(target) {
            if (!target || target.disabled || typeof target.focus !== 'function') return false;
            try {
                target.focus({ preventScroll: true });
            } catch (_) {
                target.focus();
            }
            return true;
        }

        function restoreWaitingControlFocus(container, identity, status) {
            if (!identity || !container || typeof container.querySelectorAll !== 'function') return false;
            const controls = Array.from(container.querySelectorAll(
                '[data-ui-action], [data-room-id-value], [data-waiting-focus], [id]'
            ));
            const exact = controls.find(control => Object.entries(identity).every(([name, value]) =>
                typeof control.getAttribute === 'function' && control.getAttribute(name) === value));
            if (focusWithoutScroll(exact)) return true;
            const safeHostControl = controls.find(control => {
                const action = typeof control.getAttribute === 'function'
                    ? control.getAttribute('data-ui-action') : '';
                return !control.disabled && (action === 'changeOnlineLobbySlots' || action === 'startOnlineLobbyNow');
            });
            return focusWithoutScroll(safeHostControl) || focusWithoutScroll(status);
        }

        function beginWaitingCopy(roomId) {
            const currentField = () => element(ids.waitingPanel)?.querySelector?.('.room-invite-fallback');
            const field = currentField();
            if (!field || field.dataset.roomId !== roomId) return null;
            const generation = ++waitingCopyGeneration;
            // The field is retained across seat updates but replaced on re-entry,
            // even if the new room has the same ID.
            return {
                isCurrent: () => generation === waitingCopyGeneration && field === currentField(),
                showLink(link) {
                    field.value = link;
                    field.hidden = false;
                    field.focus();
                    field.select();
                },
            };
        }

        function renderWaitingLobby(statusText, html) {
            const documentRef = getDocument();
            const panel = element(ids.waitingPanel);
            const status = element(ids.status);
            if (!panel || !status) return false;
            const identity = focusedControlIdentity(panel, documentRef);
            const entering = !panel.innerHTML && documentRef && !documentRef.hidden &&
                (documentRef.activeElement === documentRef.body || element(ids.entry)?.contains?.(documentRef.activeElement));
            const disclosureStates = new Map(Array.from(panel.querySelectorAll?.('[data-waiting-details]') || [])
                .map(details => [details.getAttribute('data-waiting-details'), details.open === true]));
            const oldInvite = panel.querySelector?.('.room-invite-fallback');
            const selection = oldInvite && documentRef?.activeElement === oldInvite
                ? [oldInvite.selectionStart, oldInvite.selectionEnd, oldInvite.selectionDirection] : null;
            const oldQrButton = panel.querySelector?.('.room-qr-toggle');
            const oldQrContainer = panel.querySelector?.('[data-room-qr-container]');
            const oldQrRoomId = oldQrButton?.getAttribute?.('data-room-id');
            const oldQrWasVisible = oldQrContainer?.classList?.contains?.('is-visible') === true;
            const oldQrNodes = oldQrWasVisible
                ? Array.from(oldQrContainer.childNodes || []).map(child => child.cloneNode?.(true)).filter(Boolean)
                : [];
            status.textContent = String(statusText || '');
            setStatusKind(status, statusText);
            setGameStatusText('');
            panel.innerHTML = String(html || '');
            for (const details of panel.querySelectorAll?.('[data-waiting-details]') || []) {
                const key = details.getAttribute('data-waiting-details');
                if (disclosureStates.has(key)) details.open = disclosureStates.get(key);
            }
            const nextInvite = panel.querySelector?.('.room-invite-fallback');
            const keepInvite = oldInvite?.dataset?.roomId && oldInvite.dataset.roomId === nextInvite?.dataset?.roomId;
            if (keepInvite) nextInvite.replaceWith(oldInvite);
            const nextQrButton = panel.querySelector?.('.room-qr-toggle');
            const nextQrContainer = panel.querySelector?.('[data-room-qr-container]');
            if (oldQrWasVisible && oldQrNodes.length && nextQrButton && nextQrContainer &&
                    nextQrButton.getAttribute('data-room-id') === oldQrRoomId) {
                nextQrContainer.replaceChildren(...oldQrNodes);
                nextQrContainer.classList.toggle('is-visible', true);
                nextQrButton.setAttribute('aria-expanded', 'true');
                nextQrButton.textContent = 'QRを隠す';
            }
            scheduleWaitingReservationCountdown();
            // A long setup may have been scrolled to its last setting. Begin at
            // the room announcement, then let Tab reach readiness. Later seat
            // updates must preserve the exact control in use.
            if (entering && status.getClientRects?.().length) {
                focusWithoutScroll(status);
                status.scrollIntoView?.({ block: 'nearest' });
            } else restoreWaitingControlFocus(panel, identity, status);
            if (keepInvite && selection) oldInvite.setSelectionRange(...selection);
            return true;
        }

        function setDisplay(id, value) {
            const target = element(id);
            if (!target || !target.style) return false;
            target.style.display = value;
            return true;
        }

        function inputValue(id) {
            const target = element(id);
            return target && target.value !== undefined ? String(target.value) : '';
        }

        function clearInputError(target) {
            const error = element(target.id + 'Error');
            if (error) error.textContent = '';
            target.removeAttribute?.('aria-invalid');
        }

        function handleCorrection(event) {
            clearInputError(event.currentTarget);
        }

        function showInputError(id, message) {
            const target = element(id);
            const error = element(id + 'Error');
            if (!target?.addEventListener || !error) return false;
            target.setAttribute('aria-invalid', 'true');
            error.textContent = message;
            target.addEventListener('input', handleCorrection, { once: true });
            focusWithoutScroll(target);
            target.scrollIntoView?.({ block: 'center' });
            return true;
        }

        function setInputValue(id, value) {
            const target = element(id);
            if (!target) return false;
            target.value = String(value || '');
            clearInputError(target);
            return true;
        }

        function focus(id) {
            return focusWithoutScroll(element(id));
        }

        function applyButtonView(id, view = {}) {
            const target = element(id);
            if (!target) return false;
            if (view.disabled !== undefined) target.disabled = !!view.disabled;
            if (view.textContent !== undefined) target.textContent = view.textContent;
            return true;
        }

        function showGame() {
            stopWaitingReservationCountdown();
            setGameStatusText('');
            const titleChanged = setDisplay(ids.titleScreen, 'none');
            const gameChanged = setDisplay(ids.gameScreen, 'block');
            return titleChanged || gameChanged;
        }

        let reactionTimer = null;
        function showTableReaction(message) {
            const notice = element('reactionNotice');
            if (!notice) return;
            clearTimeout(reactionTimer);
            notice.textContent = message;
            reactionTimer = setTimeout(() => { notice.textContent = ''; }, 1800);
        }

        function receiveTableReaction(kind, seat, name) {
            const menu = element('tableReactions');
            if (!menu || getDocument().hidden || element('muteReactions')?.checked) return;
            const button = Array.from(menu.querySelectorAll('button[data-reaction]'))
                .find(item => item.getAttribute('data-reaction') === kind);
            if (button) showTableReaction(`席${seat + 1}・${name}　${button.textContent}`);
        }

        function bindTableReactions(send) {
            const menu = element('tableReactions');
            if (!menu?.addEventListener) return;
            let readyAt = 0;
            menu.addEventListener('click', event => {
                const button = event.target.closest('button[data-reaction]');
                if (!button) return;
                if (Date.now() < readyAt) return showTableReaction('少し待ってから送れます');
                if (!send(button.dataset.reaction)) return showTableReaction('接続後に送れます');
                readyAt = Date.now() + 1800;
                menu.open = false;
                const parent = menu.parentElement?.closest('details');
                if (parent) parent.open = false;
                (parent || menu).querySelector('summary')?.focus();
            });
        }

        return Object.freeze({
            beginWaitingCopy,
            bindTableReactions,
            receiveTableReaction,
            applyButtonView,
            element,
            focus,
            inputValue,
            isStatusWaiting: () => text(ids.status).startsWith('⏳'),
            refreshWaitingReservationCountdowns,
            renderWaitingLobby,
            setHtml,
            setInputValue,
            setGameStatusText,
            setStatusHtml: value => setHtml(ids.status, value),
            setLobbyStatusText,
            hasApprovedRematch: () => element(ids.rematchButton)?.getAttribute?.('aria-disabled') === 'true',
            isRematchPending: () => pendingApproval !== null,
            beginRematchApproval() {
                pendingApproval = {};
                return pendingApproval;
            },
            finishRematchApproval(request, proposalId, timedOut = false) {
                if (!request || pendingApproval !== request) return;
                pendingApproval = null;
                if (timedOut) {
                    setText(ids.rematchStatus, '再戦の回答を確認できませんでした。もう一度お試しください。');
                    return;
                }
                const decline = element(ids.rematchDecline);
                const agree = element(ids.rematchButton);
                if (!agree || !proposalId || !decline || decline.hidden ||
                        decline.dataset?.proposalId !== proposalId) return;
                agree.textContent = '再戦に同意済み';
                agree.setAttribute('aria-disabled', 'true');
            },
            canDeclineRematch: () => element(ids.rematchDecline)?.hidden === false,
            rematchProposalId: () => element(ids.rematchDecline)?.dataset?.proposalId || null,
            setRematchStatusText(message, voting, proposalId = null) {
                const decline = element(ids.rematchDecline);
                if (voting === false || (voting && decline?.dataset?.proposalId &&
                        decline.dataset.proposalId !== proposalId)) pendingApproval = null;
                if (decline && typeof voting === 'boolean') {
                    const agree = element(ids.rematchButton);
                    if (agree && (!voting || !proposalId || decline.dataset?.proposalId !== proposalId)) {
                        agree.removeAttribute?.('aria-disabled');
                        agree.textContent = voting ? '再戦に同意する' : '再戦を提案する';
                    }
                    if (!voting && getDocument()?.activeElement === decline) focus(ids.rematchButton);
                    decline.hidden = !voting;
                    if (decline.dataset) {
                        if (voting && proposalId) decline.dataset.proposalId = proposalId;
                        else delete decline.dataset.proposalId;
                    }
                }
                return setText(ids.rematchStatus, message) || setStatusText(message);
            },
            setStatusText,
            setText,
            showGame,
            showInputError,
            statusText: () => text(ids.status),
        });
    }

    return Object.freeze({ createRuntime, ids });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OnlineDomEffects;
if (typeof window !== 'undefined') window.OnlineDomEffects = OnlineDomEffects;
if (typeof globalThis !== 'undefined') globalThis.OnlineDomEffects = OnlineDomEffects;
