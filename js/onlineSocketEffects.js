'use strict';

const OnlineSocketEffects = (() => {
    const events = Object.freeze({
        createRoom: 'createRoom',
        gameAction: 'gameAction',
        tableReaction: 'tableReaction',
        joinRoom: 'joinRoom',
        leaveWaitingRoom: 'leaveWaitingRoom',
        recreateRoom: 'recreateRoom',
        rejoinRoom: 'rejoinRoom',
        removeWaitingPlayer: 'removeWaitingPlayer',
        manageWaitingRoom: 'manageWaitingRoom',
        setWaitingReady: 'setWaitingReady',
        requestOnlineRematch: 'requestOnlineRematch',
    });

    function createRuntime(options = {}) {
        const getSocket = typeof options.getSocket === 'function' ? options.getSocket : () => null;
        const hostlessEvents = options.hostlessEvents || {};

        function emit(event, payload, socketOverride = null) {
            const socket = socketOverride || getSocket();
            if (!socket || typeof socket.emit !== 'function') {
                throw new TypeError(`Socket emit unavailable for ${event}`);
            }
            socket.emit(event, payload);
            return true;
        }

        function hostlessEvent(name) {
            const event = hostlessEvents[name];
            if (typeof event !== 'string' || !event) {
                throw new TypeError(`hostless event ${name} is unavailable`);
            }
            return event;
        }

        return Object.freeze({
            confirmHostlessRestore: (payload, socket) => emit(hostlessEvent('CONFIRM'), payload, socket),
            createRoom: payload => emit(events.createRoom, payload),
            gameAction: (payload, socket = null) => emit(events.gameAction, payload, socket),
            joinRoom: payload => emit(events.joinRoom, payload),
            leaveWaitingRoom: (payload = {}, socket = null, callback = null) => {
                const targetSocket = socket || getSocket();
                if (!targetSocket || typeof targetSocket.emit !== 'function') {
                    throw new TypeError(`Socket emit unavailable for ${events.leaveWaitingRoom}`);
                }
                targetSocket.emit(events.leaveWaitingRoom, payload, callback);
                return true;
            },
            recreateRoom: payload => emit(events.recreateRoom, payload),
            rejoinRoom: payload => emit(events.rejoinRoom, payload),
            tableReaction(payload) {
                const socket = getSocket();
                if (!socket?.connected || !socket.volatile) return false;
                return emit(events.tableReaction, payload, socket.volatile);
            },
            requestOnlineRematch(payload = {}, socket = null, onApproval = null) {
                const target = socket || getSocket();
                if (typeof onApproval !== 'function') return emit(events.requestOnlineRematch, payload, target);
                if (typeof target?.timeout !== 'function') {
                    const sent = emit(events.requestOnlineRematch, payload, target);
                    onApproval(null, false);
                    return sent;
                }
                target.timeout(10000).emit(events.requestOnlineRematch, payload, (error, proposalId) => {
                    onApproval(!error && typeof proposalId === 'string' ? proposalId : null, Boolean(error));
                });
                return true;
            },
            removeWaitingPlayer: (payload = {}, socket = null) =>
                emit(events.removeWaitingPlayer, payload, socket),
            manageWaitingRoom: (payload = {}, socket = null) =>
                emit(events.manageWaitingRoom, payload, socket),
            setWaitingReady: (payload = {}, socket = null) =>
                emit(events.setWaitingReady, payload, socket),
            requestHostlessRestore: (payload, socket = null) => emit(hostlessEvent('REQUEST'), payload, socket),
            submitHostlessRestoreCandidate: (payload, socket = null) => emit(hostlessEvent('CANDIDATE'), payload, socket),
        });
    }

    return Object.freeze({ createRuntime, events });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OnlineSocketEffects;
if (typeof window !== 'undefined') window.OnlineSocketEffects = OnlineSocketEffects;
if (typeof globalThis !== 'undefined') globalThis.OnlineSocketEffects = OnlineSocketEffects;
