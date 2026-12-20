'use strict';

const OnlineLobbySelectionRuntime = (() => {
    /** @typedef {{ enabledCards: string[], enabledLandmarks: string[], marketRule?: string }} Selection */
    /**
     * @typedef {{
     *   isOnlineGame: boolean, isRoomHost: boolean, isReconnectingOnline: boolean,
     *   myRoomId: string | null, myOriginalPlayerIndex: number, reconnectToken: string,
     *   socket: { connected?: boolean } | null,
     * }} Session
     */
    /**
     * @typedef {{
     *   getSession: () => Session,
     *   getSelection: () => Selection,
     *   setReady: (ready: boolean) => boolean,
     *   showNotice: (message: string) => void,
     *   replaceCards: (cards: string[]) => void,
     *   replaceLandmarks: (landmarks: string[]) => void,
     *   replaceMarketRule: (rule: string | undefined) => void,
     *   updateSummary: () => void,
     *   manageWaitingRoom: (payload: Record<string, unknown>, socket: Session['socket']) => boolean,
     *   setStatus: (message: string) => void,
     * }} Dependencies
     */

    /** @param {Dependencies} dependencies */
    function createRuntime(dependencies) {
        const required = [
            'getSession', 'getSelection', 'setReady', 'showNotice', 'replaceCards',
            'replaceLandmarks', 'replaceMarketRule', 'updateSummary', 'manageWaitingRoom',
            'setStatus',
        ];
        if (!dependencies || required.some(name => typeof dependencies[name] !== 'function')) {
            throw new TypeError('online lobby selection dependencies are required');
        }

        let selectionBeforeEdit = null;
        /** @type {Session | null} */
        let startableSession = null;
        /** @type {Map<number, { name: string, participantId: string, session: Session }>} */
        const removalTargets = new Map();

        function invalidateLobby() {
            invalidateStart();
            removalTargets.clear();
        }

        function removalTarget(index) {
            const target = removalTargets.get(index);
            const session = dependencies.getSession();
            if (!target || !session.isRoomHost || session.isOnlineGame || session.isReconnectingOnline ||
                !session.socket || session.socket.connected === false || session.socket !== target.session.socket ||
                !session.myRoomId || session.myRoomId !== target.session.myRoomId ||
                session.myOriginalPlayerIndex !== target.session.myOriginalPlayerIndex ||
                session.reconnectToken !== target.session.reconnectToken) return null;
            return target;
        }

        function invalidateStart() {
            startableSession = null;
        }

        function canStart() {
            const session = dependencies.getSession();
            return !!startableSession && !!session.socket && session.socket.connected !== false &&
                !session.isOnlineGame && session.isRoomHost && !!session.myRoomId && !selectionBeforeEdit &&
                session.myRoomId === startableSession.myRoomId && session.socket === startableSession.socket;
        }

        function begin() {
            selectionBeforeEdit = null;
            const session = dependencies.getSession();
            if (!session.myRoomId) return true;
            if (session.isOnlineGame || !session.isRoomHost) {
                dependencies.showNotice('使用カードは対戦開始前にホストが設定します。待機室の設定を確認してください。');
                return false;
            }
            if (!session.socket || session.socket.connected === false) {
                dependencies.showNotice('再接続してから使用カードを変更してください。');
                return false;
            }
            selectionBeforeEdit = { roomId: session.myRoomId, selection: dependencies.getSelection() };
            invalidateStart();
            dependencies.setReady(false);
            return true;
        }

        function save() {
            if (!selectionBeforeEdit) return true;
            const session = dependencies.getSession();
            if (session.myRoomId !== selectionBeforeEdit.roomId || session.isOnlineGame ||
                    !session.isRoomHost || !session.socket || session.socket.connected === false) {
                if (!session.isOnlineGame && session.myRoomId === selectionBeforeEdit.roomId) {
                    dependencies.replaceCards(selectionBeforeEdit.selection.enabledCards);
                    dependencies.replaceLandmarks(selectionBeforeEdit.selection.enabledLandmarks);
                }
                selectionBeforeEdit = null;
                dependencies.showNotice('使用カードを反映できなかったため変更を戻しました。待機室への接続を確認してください。');
                return true;
            }

            const selection = dependencies.getSelection();
            const sent = dependencies.manageWaitingRoom({
                roomId: session.myRoomId,
                action: 'selection',
                enabledCards: [...selection.enabledCards],
                enabledLandmarks: [...selection.enabledLandmarks],
            }, session.socket);
            if (sent) {
                selectionBeforeEdit = null;
                dependencies.setStatus('使用カードを反映しています。設定を確認して、全員がもう一度「準備完了にする」を押してください。');
            }
            return sent;
        }

        function sync(lobbyState, startable = false) {
            const session = dependencies.getSession();
            startableSession = startable && session.isRoomHost && !session.isOnlineGame ? session : null;
            // Seat numbers and names can both be reused. Each list supersedes all pending confirmations.
            removalTargets.clear();
            if (session.isRoomHost && !session.isOnlineGame && lobbyState?.hostPlayerIndex === session.myOriginalPlayerIndex &&
                Array.isArray(lobbyState?.participants)) {
                for (const { index, name, participantId } of lobbyState.participants) {
                    if (Number.isInteger(index) && index >= 0 && index !== session.myOriginalPlayerIndex && name &&
                        typeof participantId === 'string' && participantId) {
                        removalTargets.set(index, { name, participantId, session });
                    }
                }
            }
            const selection = lobbyState && lobbyState.setupSummary;
            if (session.isOnlineGame || !selection || selectionBeforeEdit) return;
            if (Array.isArray(selection.enabledCards)) dependencies.replaceCards(selection.enabledCards);
            if (Array.isArray(selection.enabledLandmarks)) dependencies.replaceLandmarks(selection.enabledLandmarks);
            dependencies.replaceMarketRule(selection.marketRule);
            dependencies.updateSummary();
        }

        function reset() {
            invalidateLobby();
            selectionBeforeEdit = null;
        }

        return Object.freeze({ begin, save, sync, reset, canStart, invalidateStart, invalidateLobby, removalTarget });
    }

    return Object.freeze({ createRuntime });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OnlineLobbySelectionRuntime;
if (typeof window !== 'undefined') Object.assign(window, { OnlineLobbySelectionRuntime });
if (typeof globalThis !== 'undefined') globalThis.OnlineLobbySelectionRuntime = OnlineLobbySelectionRuntime;
