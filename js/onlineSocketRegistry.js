'use strict';

const OnlineSocketRegistry = (() => {
    const keys = Object.freeze({
        ROOM_CREATED: 'roomCreated',
        ROOM_JOINED: 'roomJoined',
        PLAYER_LIST: 'playerList',
        GAME_START: 'gameStart',
        GAME_ACTION: 'gameAction',
        ACTION_ACCEPTED: 'actionAccepted',
        TABLE_REACTION: 'tableReaction',
        ONLINE_REMATCH_STATUS: 'onlineRematchStatus',
        ONLINE_REMATCH_IDENTITY: 'onlineRematchIdentity',
        REJOIN_DATA: 'rejoinData',
        HOSTLESS_COLLECT: 'hostlessCollect',
        HOSTLESS_CONFIRMATION: 'hostlessConfirmation',
        HOSTLESS_STATUS: 'hostlessStatus',
        HOSTLESS_APPROVED: 'hostlessApproved',
        PLAYER_REJOINED: 'playerRejoined',
        PLAYER_DISCONNECTED: 'playerDisconnected',
        HOST_CHANGED: 'hostChanged',
        CONNECT: 'connect',
        DISCONNECT: 'disconnect',
        CONNECT_ERROR: 'connectError',
        APP_ERROR: 'appError',
    });
    const order = Object.freeze(Object.values(keys));
    const staticEventNames = Object.freeze({
        [keys.ROOM_CREATED]: 'roomCreated',
        [keys.ROOM_JOINED]: 'roomJoined',
        [keys.PLAYER_LIST]: 'playerList',
        [keys.GAME_START]: 'gameStart',
        [keys.GAME_ACTION]: 'gameAction',
        [keys.ACTION_ACCEPTED]: 'actionAccepted',
        [keys.TABLE_REACTION]: 'tableReaction',
        [keys.ONLINE_REMATCH_STATUS]: 'onlineRematchStatus',
        [keys.ONLINE_REMATCH_IDENTITY]: 'onlineRematchIdentity',
        [keys.REJOIN_DATA]: 'rejoinData',
        [keys.PLAYER_REJOINED]: 'playerRejoined',
        [keys.PLAYER_DISCONNECTED]: 'playerDisconnected',
        [keys.HOST_CHANGED]: 'hostChanged',
        [keys.CONNECT]: 'connect',
        [keys.DISCONNECT]: 'disconnect',
        [keys.CONNECT_ERROR]: 'connect_error',
    });

    function eventNames(dynamicEvents = {}) {
        const names = Object.freeze({
            ...staticEventNames,
            [keys.HOSTLESS_COLLECT]: dynamicEvents.hostlessCollect,
            [keys.HOSTLESS_CONFIRMATION]: dynamicEvents.hostlessConfirmation,
            [keys.HOSTLESS_STATUS]: dynamicEvents.hostlessStatus,
            [keys.HOSTLESS_APPROVED]: dynamicEvents.hostlessApproved,
            [keys.APP_ERROR]: dynamicEvents.appError,
        });
        for (const key of order) {
            if (typeof names[key] !== 'string' || names[key].length === 0) {
                throw new TypeError(`${key} event name is required`);
            }
        }
        if (new Set(Object.values(names)).size !== order.length) {
            throw new TypeError('socket event names must be unique');
        }
        return names;
    }

    function createUnavailableReportController() {
        let reported = false;

        function claim() {
            if (reported) return false;
            reported = true;
            return true;
        }
        function snapshot() { return Object.freeze({ reported }); }

        return Object.freeze({ claim, snapshot });
    }

    function createBinder(socket, dynamicEvents = {}, isCurrentSocket = null) {
        if (!socket || typeof socket.on !== 'function') {
            throw new TypeError('socket.on is required');
        }
        const names = eventNames(dynamicEvents);
        let nextIndex = 0;
        return Object.freeze({
            eventNames: names,
            on(key, handler) {
                const expectedKey = order[nextIndex];
                if (key !== expectedKey) {
                    throw new Error(`socket event registration order mismatch: expected ${expectedKey || 'complete'}, got ${key}`);
                }
                if (typeof handler !== 'function') {
                    throw new TypeError(`${key} handler is required`);
                }
                // Socket.IO may deliver an old listener after the session has been replaced.
                const listener = isCurrentSocket ? (...args) => {
                    if (isCurrentSocket(socket)) return handler(...args);
                } : handler;
                socket.on(names[key], listener);
                nextIndex++;
                return handler;
            },
            assertComplete() {
                if (nextIndex !== order.length) {
                    throw new Error(`socket event registration incomplete: expected ${order[nextIndex]}`);
                }
                return true;
            },
        });
    }

    function registerSession(binder, {
        lobby, syncLobby, resetLobby, restoreHandlers, notices, rejoin, registerHostless,
        connect, disconnect, connectError, appError,
    }) {
        binder.on(keys.ROOM_CREATED, payload => lobby.handleRoomCreated(payload));
        binder.on(keys.ROOM_JOINED, payload => lobby.handleRoomJoined(payload));
        binder.on(keys.PLAYER_LIST, (players, state) => {
            syncLobby(state);
            lobby.handlePlayerList(players, state);
        });
        binder.on(keys.GAME_START, payload => {
            resetLobby();
            return lobby.handle(payload);
        });
        binder.on(keys.GAME_ACTION, restoreHandlers.gameAction);
        binder.on(keys.ACTION_ACCEPTED, restoreHandlers.actionAccepted);
        binder.on(keys.TABLE_REACTION, notices.tableReaction);
        binder.on(keys.ONLINE_REMATCH_STATUS, notices.rematchStatus);
        binder.on(keys.ONLINE_REMATCH_IDENTITY, notices.rematchIdentity);
        binder.on(keys.REJOIN_DATA, rejoin);
        registerHostless(binder, {
            collect: keys.HOSTLESS_COLLECT,
            confirmation: keys.HOSTLESS_CONFIRMATION,
            status: keys.HOSTLESS_STATUS,
            approved: keys.HOSTLESS_APPROVED,
        });
        binder.on(keys.PLAYER_REJOINED, restoreHandlers.playerRejoined);
        binder.on(keys.PLAYER_DISCONNECTED, notices.playerDisconnected);
        binder.on(keys.HOST_CHANGED, restoreHandlers.hostChanged);
        binder.on(keys.CONNECT, connect);
        binder.on(keys.DISCONNECT, disconnect);
        binder.on(keys.CONNECT_ERROR, connectError);
        binder.on(keys.APP_ERROR, appError);
        return binder.assertComplete();
    }

    return Object.freeze({
        keys, order, staticEventNames, eventNames, createUnavailableReportController, createBinder, registerSession,
    });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OnlineSocketRegistry;
if (typeof window !== 'undefined') window.OnlineSocketRegistry = OnlineSocketRegistry;
if (typeof globalThis !== 'undefined') globalThis.OnlineSocketRegistry = OnlineSocketRegistry;
