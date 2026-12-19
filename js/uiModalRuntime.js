'use strict';

const UiModalRuntime = (() => {
    const TRACE_MODAL_IDS = Object.freeze(['rulesModal', 'cardSelectModal']);

    function createConfirmRuntime({ controller, getDocument, canOpen, open, close,
        closeMarket, showNotice, ensureScreenFocus }) {
        /** @type {ResizeObserver | null} */
        let messageObserver = null;

        function stopObservingMessage() {
            messageObserver?.disconnect();
            messageObserver = null;
        }

        function closeConfirm(accepted) {
            stopObservingMessage();
            const suspend = getDocument().getElementById('confirmSuspendBtn');
            if (suspend) {
                suspend.onclick = null;
                suspend.hidden = true;
            }
            const transition = controller.close(accepted);
            close('confirmModal');
            if (transition.cancelHandler) transition.cancelHandler();
        }

        function show(message, onOk, onCancel, options = {}) {
            const documentRef = getDocument();
            const modal = documentRef.getElementById('confirmModal');
            const messageEl = documentRef.getElementById('confirmMessage');
            const okBtn = documentRef.getElementById('confirmOkBtn');
            const cancelBtn = documentRef.getElementById('confirmCancelBtn');
            const suspendBtn = documentRef.getElementById('confirmSuspendBtn');
            if (!modal || !messageEl || !okBtn || !cancelBtn) {
                showNotice('確認ダイアログを表示できません');
                return false;
            }
            if (!canOpen('confirmModal')) return false;
            if (documentRef.getElementById('cardboardMarketDialog')?.open) closeMarket();
            messageEl.textContent = message;
            okBtn.textContent = options.okLabel || 'はい';
            modal.setAttribute('data-confirm-intent', options.intent || 'default');
            if (suspendBtn) {
                suspendBtn.hidden = !options.onSuspend;
                suspendBtn.onclick = null;
            }
            // Keep the initial focus on Cancel, then allow keyboard scrolling of long text.
            messageEl.tabIndex = -1;
            if (!open('confirmModal')) return false;
            messageEl.scrollTop = 0;
            const updateMessageTabIndex = () => {
                const scrollable = messageEl.scrollHeight > messageEl.clientHeight;
                if (!scrollable && documentRef.activeElement === messageEl) cancelBtn.focus();
                messageEl.tabIndex = scrollable ? 0 : -1;
            };
            updateMessageTabIndex();
            stopObservingMessage();
            if (typeof globalThis.ResizeObserver === 'function') {
                messageObserver = new globalThis.ResizeObserver(updateMessageTabIndex);
                messageObserver.observe(messageEl);
            }
            controller.open(onCancel);

            // A previous choice must not act on a later confirmation.
            function bindChoice(button, handler) {
                button.onclick = function accept() {
                    if (button.onclick !== accept || !controller.snapshot().awaiting) return;
                    closeConfirm(true);
                    try {
                        handler();
                    } finally {
                        ensureScreenFocus();
                    }
                };
            }
            bindChoice(okBtn, onOk);
            if (suspendBtn && options.onSuspend) bindChoice(suspendBtn, options.onSuspend);
            cancelBtn.onclick = function cancel() {
                if (cancelBtn.onclick !== cancel || !controller.snapshot().awaiting) return;
                closeConfirm(false);
            };
            return true;
        }

        function reset() {
            // A game reset discards the pending choice without accepting or cancelling it.
            stopObservingMessage();
            controller.close(true);
            for (const id of ['confirmOkBtn', 'confirmCancelBtn', 'confirmSuspendBtn']) {
                const button = getDocument().getElementById(id);
                if (button) button.onclick = null;
            }
        }

        function dismissSuspension() {
            if (controller.snapshot().awaiting && getDocument().getElementById('confirmSuspendBtn')?.onclick) {
                closeConfirm(true);
            }
        }

        return Object.freeze({ show, close: closeConfirm, reset, dismissSuspension });
    }

    function createRuntime(dependencies = {}) {
        const requiredObjects = [
            'closePlan', 'controller', 'domEffects', 'openPlan', 'policy',
        ];
        for (const name of requiredObjects) {
            if (!dependencies[name]) {
                throw new TypeError(`ui modal runtime dependency is required: ${name}`);
            }
        }
        const requiredFunctions = [
            'appendViolation', 'buildSnapshot', 'canRenderPending', 'canTrace',
            'getCloseHandler', 'getDocument', 'isCloseAuthorityEnabled',
            'isOpenAuthorityEnabled', 'nowIso', 'recordTrace', 'renderPending', 'warn',
        ];
        for (const name of requiredFunctions) {
            if (typeof dependencies[name] !== 'function') {
                throw new TypeError(`ui modal runtime effect is required: ${name}`);
            }
        }

        function recordViolation(type, details = {}) {
            const entry = {
                type,
                timestamp: dependencies.nowIso(),
                activeModalId: dependencies.controller.getActiveModalId(),
                ...details,
            };
            dependencies.appendViolation(entry);
            try {
                dependencies.recordTrace('modal-policy-violation', entry);
            } catch (_) {}
            dependencies.warn('[machikoro-modal-policy]', type, entry);
            return entry;
        }

        function visibleBlockingIds() {
            const currentDocument = dependencies.getDocument();
            if (!currentDocument ||
                    typeof currentDocument.getElementById !== 'function') return [];
            return dependencies.policy.visibleBlockingIds(
                id => dependencies.domEffects.isModalVisible(id)
            );
        }

        function canOpen(id) {
            const decision = dependencies.policy.canOpen(id, {
                activeModalId: dependencies.controller.getActiveModalId(),
                isVisible: modalId => dependencies.domEffects.isModalVisible(modalId),
            });
            if (decision.ok) return true;
            recordViolation(decision.reason, {
                parentModalId: decision.parentId,
                childModalId: decision.childId,
                visibleBlockingModalIds: decision.blockingIds,
            });
            return false;
        }

        function legacyOpenPlan(id) {
            return Object.freeze({ modalId: id });
        }

        function selectOpenPlan(id) {
            return dependencies.openPlan.selectPlan(
                { modalId: id },
                legacyOpenPlan(id),
                { authorityEnabled: dependencies.isOpenAuthorityEnabled() }
            );
        }

        function captureFocus() {
            const currentDocument = dependencies.getDocument();
            if (currentDocument) {
                dependencies.controller.rememberFocus(currentDocument.activeElement);
            }
        }

        function addBodyClass() {
            const currentDocument = dependencies.getDocument();
            if (currentDocument && currentDocument.body &&
                    currentDocument.body.classList) {
                currentDocument.body.classList.add('modal-open');
            }
        }

        function setDialogAttributes(modal) {
            if (!modal || typeof modal.setAttribute !== 'function') return;
            modal.setAttribute('role', modal.getAttribute('role') || 'dialog');
            modal.setAttribute('aria-modal', 'true');
        }

        function runOpenLegacy(modal, id) {
            captureFocus();
            dependencies.controller.setActiveModalId(id);
            addBodyClass();
            dependencies.domEffects.normalizeForOpen(modal);
            setDialogAttributes(modal);
            dependencies.domEffects.focusModal(modal);
            dependencies.domEffects.setAppInert(true);
        }

        function runOpen(modal, id) {
            const selection = selectOpenPlan(id);
            if (selection.source !== 'pure-plan') {
                runOpenLegacy(modal, id);
                return selection;
            }
            dependencies.openPlan.execute(selection.plan, {
                captureFocus,
                setActiveModal(modalId) {
                    dependencies.controller.setActiveModalId(modalId);
                },
                addBodyClass,
                normalizeVisualState() {
                    dependencies.domEffects.normalizeForOpen(modal);
                },
                setDialogAttributes() { setDialogAttributes(modal); },
                focusModal() { dependencies.domEffects.focusModal(modal); },
                setAppInert() { dependencies.domEffects.setAppInert(true); },
            });
            return selection;
        }

        function open(id) {
            const currentDocument = dependencies.getDocument();
            const modal = currentDocument &&
                    typeof currentDocument.getElementById === 'function'
                ? currentDocument.getElementById(id)
                : null;
            if (!modal || !canOpen(id)) return false;
            runOpen(modal, id);
            return true;
        }

        function closePlanInput(id, options, blockingIds, nextActiveModalId) {
            const lastFocus = dependencies.controller.getLastFocus();
            return {
                modalId: id,
                nextActiveModalId,
                visibleBlockingIds: blockingIds,
                restoreFocus: options.restoreFocus,
                hasRestorableFocus: !!(lastFocus && typeof lastFocus.focus === 'function'),
                canRenderPending: dependencies.canRenderPending(),
                canTrace: dependencies.canTrace(),
            };
        }

        function legacyClosePlan(id, options, blockingIds, nextActiveModalId) {
            const shouldUnlockApp = blockingIds.length <= 0;
            const lastFocus = dependencies.controller.getLastFocus();
            return Object.freeze({
                modalId: id,
                nextActiveModalId: shouldUnlockApp ? null : (nextActiveModalId || null),
                visibleBlockingIds: Object.freeze(blockingIds.slice()),
                shouldUnlockApp,
                shouldRenderPending: shouldUnlockApp && id !== 'pendingModal' &&
                    dependencies.canRenderPending(),
                shouldRestoreFocus: options.restoreFocus !== false &&
                    !!lastFocus && typeof lastFocus.focus === 'function',
                shouldTrace: TRACE_MODAL_IDS.includes(id) && dependencies.canTrace(),
            });
        }

        function selectClosePlan(id, options, blockingIds, nextActiveModalId) {
            return dependencies.closePlan.selectPlan(
                closePlanInput(id, options, blockingIds, nextActiveModalId),
                legacyClosePlan(id, options, blockingIds, nextActiveModalId),
                { authorityEnabled: dependencies.isCloseAuthorityEnabled() }
            );
        }

        function renderPendingSafely() {
            try { dependencies.renderPending(); } catch (_) {}
        }

        function pendingHasFocus() {
            const currentDocument = dependencies.getDocument();
            const active = currentDocument?.activeElement;
            if (!active || !dependencies.domEffects.isModalVisible('pendingModal')) return false;
            return !!currentDocument.getElementById('pendingModal')?.contains?.(active);
        }

        function restoreFocus() {
            // Rendering a newly eligible pending action can move focus during close.
            const lastFocus = dependencies.controller.getLastFocus();
            if (typeof lastFocus?.focus === 'function' && !pendingHasFocus()) lastFocus.focus();
        }

        function recordCloseTrace(id, beforeSnapshot) {
            dependencies.recordTrace('modal-close-ui-state', {
                modalId: id,
                before: beforeSnapshot,
                after: dependencies.buildSnapshot('modal-close-after-' + id),
            });
        }

        function runCloseLegacy(id, options, beforeSnapshot, blockingIds,
                nextActiveModalId) {
            dependencies.controller.setActiveModalId(nextActiveModalId);
            if (blockingIds.length <= 0) {
                dependencies.controller.setActiveModalId(null);
                dependencies.domEffects.setAppInert(false);
                dependencies.domEffects.clearOrphanLocks();
                if (id !== 'pendingModal' && dependencies.canRenderPending()) {
                    renderPendingSafely();
                }
            }
            if (options.restoreFocus !== false) restoreFocus();
            dependencies.controller.clearLastFocus();
            if (TRACE_MODAL_IDS.includes(id) && dependencies.canTrace()) {
                recordCloseTrace(id, beforeSnapshot);
            }
        }

        function runClose(id, options, beforeSnapshot, blockingIds, nextActiveModalId) {
            const selection = selectClosePlan(
                id,
                options,
                blockingIds,
                nextActiveModalId
            );
            if (selection.source !== 'pure-plan') {
                runCloseLegacy(id, options, beforeSnapshot, blockingIds, nextActiveModalId);
                return selection;
            }
            dependencies.closePlan.execute(selection.plan, {
                setActiveModal(plan) {
                    dependencies.controller.setActiveModalId(plan.nextActiveModalId);
                },
                restoreAppInert() { dependencies.domEffects.setAppInert(false); },
                clearOrphanLocks() { dependencies.domEffects.clearOrphanLocks(); },
                renderPending: renderPendingSafely,
                restoreFocus,
                clearLastFocus() { dependencies.controller.clearLastFocus(); },
                recordTrace(plan) { recordCloseTrace(plan.modalId, beforeSnapshot); },
            });
            return selection;
        }

        function close(id, options = {}) {
            const beforeSnapshot = dependencies.buildSnapshot('modal-close-before-' + id);
            const currentDocument = dependencies.getDocument();
            const modal = currentDocument &&
                    typeof currentDocument.getElementById === 'function'
                ? currentDocument.getElementById(id)
                : null;
            if (modal) modal.style.display = 'none';
            const blockingIds = visibleBlockingIds();
            const nextActiveModalId = dependencies.policy.activeAfterClose(
                id,
                dependencies.controller.getActiveModalId(),
                blockingIds,
                modalId => dependencies.domEffects.isModalVisible(modalId)
            );
            runClose(id, options, beforeSnapshot, blockingIds, nextActiveModalId);
        }

        function handleKeydown(event) {
            const activeModalId = dependencies.controller.getActiveModalId();
            if (!activeModalId) return;
            const currentDocument = dependencies.getDocument();
            const modal = currentDocument &&
                    typeof currentDocument.getElementById === 'function'
                ? currentDocument.getElementById(activeModalId)
                : null;
            if (!modal || modal.style.display === 'none') return;
            const closeHandler = event.key === 'Escape'
                ? dependencies.getCloseHandler(activeModalId)
                : null;
            const state = {
                active: true,
                visible: true,
                key: event.key,
                hasCloseHandler: !!closeHandler,
            };
            let focusable = [];
            if (event.key === 'Tab') {
                focusable = dependencies.domEffects.focusableElements(modal);
                state.containsActive = typeof modal.contains !== 'function' ||
                    modal.contains(currentDocument.activeElement);
                state.focusableCount = focusable.length;
                state.activeIndex = focusable.indexOf(currentDocument.activeElement);
                state.shiftKey = !!event.shiftKey;
            }
            const action = dependencies.policy.keydownAction(state);
            if (action === 'close') {
                event.preventDefault();
                closeHandler();
                return;
            }
            if (action === 'focus-modal') {
                event.preventDefault();
                dependencies.domEffects.focusModal(modal);
                return;
            }
            if (action === 'focus-last') {
                event.preventDefault();
                focusable[focusable.length - 1].focus();
                return;
            }
            if (action === 'focus-first') {
                event.preventDefault();
                focusable[0].focus();
            }
        }

        return Object.freeze({
            canOpen,
            close,
            closePlanInput,
            handleKeydown,
            legacyClosePlan,
            legacyOpenPlan,
            open,
            pendingHasFocus,
            recordViolation,
            runClose,
            runCloseLegacy,
            runOpen,
            runOpenLegacy,
            selectClosePlan,
            selectOpenPlan,
            visibleBlockingIds,
        });
    }

    return Object.freeze({ TRACE_MODAL_IDS, createRuntime, createConfirmRuntime });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiModalRuntime;
if (typeof window !== 'undefined') Object.assign(window, { UiModalRuntime });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { UiModalRuntime });
