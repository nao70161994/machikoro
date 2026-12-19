'use strict';

// Adapt the logical buildMenu contract to the current device-local presentation.
const UiMarketTarget = (() => {
    function id(documentRef) {
        return documentRef?.documentElement?.dataset?.design === 'cardboard' &&
            typeof documentRef.getElementById === 'function' && documentRef.getElementById('cardboardMarket')
            ? 'cardboardMarket' : 'buildMenu';
    }
    function fromSnapshot(snapshot) {
        return snapshot?.ui?.buildMenu?.id === 'cardboardMarket' ? 'cardboardMarket' : 'buildMenu';
    }
    function adaptSpec(spec, documentRef, action, snapshot, hasUndo) {
        if (spec?.targetId !== 'buildMenu' || id(documentRef) !== 'cardboardMarket') return spec;
        const dialogOpen = documentRef.getElementById('cardboardMarketDialog')?.open;
        // allowedActions describes the phase. Only one purchase is possible,
        // and restored local games may have no corresponding undo snapshot.
        if (action === 'undoBuild') {
            if (!snapshot?.builtThisTurn || !hasUndo) return null;
            if (!dialogOpen) return { ...spec, targetId: 'btnUndoShortcut', requiresContent: false };
        } else if (action === 'buildCard' || action === 'buildLandmark') {
            if (snapshot?.builtThisTurn) return null;
            // The portrait self view intentionally hides the shelf. Validate
            // its entry point here, then validate the shelf inside the dialog.
            if (!dialogOpen && documentRef.getElementById('cardboardTableViewport')?.dataset?.tableOwnView === 'true' &&
                documentRef.defaultView?.matchMedia?.('(max-width: 480px) and (orientation: portrait)').matches) {
                return { ...spec, targetId: 'btnBuildShortcut', requiresContent: false };
            }
        }
        return { ...spec, targetId: 'cardboardMarket' };
    }
    return Object.freeze({ id, fromSnapshot, adaptSpec });
})();
if (typeof module !== 'undefined' && module.exports) module.exports = UiMarketTarget;
