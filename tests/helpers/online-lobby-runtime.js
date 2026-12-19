'use strict';
const OnlineLobbyRequestRuntime = require('../../js/onlineLobbyRequestRuntime');
const OnlineLobbyRequestState = require('../../js/onlineLobbyRequestState');
const OnlineRuntimeState = require('../../js/onlineRuntimeState');
const OnlinePlayerSettings = require('../../js/onlinePlayerSettings');
const { OnlinePayload } = require('../../js/onlinePayload');

function createLobbyHarness(options = {}, overrides = {}) {
    const calls = [];
    const timers = [];
    let setup = {
        selectedCount: options.playerCount || 2,
        cpuSpeed: 1500,
        playerSettings: options.playerSettings || [
            { type: 'human' },
            { type: 'human' },
        ],
    };
    const values = {
        createButton: '',
        cpuSpeed: '1200',
        joinButton: '',
        playerName: options.playerName === undefined ? ' Alice ' : options.playerName,
        rlStatus: '',
        roomId: options.roomId === undefined ? ' ab12cd ' : options.roomId,
    };
    const portfolio = options.portfolio || null;
    const runtime = OnlineLobbyRequestRuntime.createRuntime({
        getSession: () => options.session || {},
        hasActiveContext: OnlineRuntimeState.hasActiveContext,
        confirmLeave: onOk => onOk(),
        leaveWaitingRoom: (roomId, socket, acknowledge) => calls.push(['leave', roomId, socket, acknowledge]),
        completeLeave: roomId => calls.push(['completeLeave', roomId]),
        applyButtonView: (id, view) => calls.push(['button', id, view]),
        clearTimer: timer => calls.push(['clearTimer', timer]),
        controller: OnlineLobbyRequestState.createController(),
        createRoom: payload => calls.push(['createRoom', payload]),
        freezeSettings: (settings, count) => settings.slice(0, count).map(value => ({ ...value })),
        getCapabilities: () => ({ actionVersions: [0, 1] }),
        getClientVersion: () => 'v-test',
        getModelPortfolio: () => portfolio,
        getSelection: () => ({
            enabledCards: new Set(['麦畑']),
            enabledLandmarks: new Set(['駅']),
            marketRule: options.marketRule || 'standard',
        }),
        hostlessRestoreVersion: 1,
        ids: {
            createButton: 'createButton', cpuSpeed: 'cpuSpeed', joinButton: 'joinButton',
            playerName: 'playerName', rlStatus: 'rlStatus', roomId: 'roomId',
        },
        initSocket: () => options.socketReady !== false,
        ensureSocketReady: options.ensureSocketReady,
        inputValue: id => values[id],
        joinRoom: payload => calls.push(['joinRoom', payload]),
        normalizePlayerName: OnlinePayload.normalizePlayerName,
        playerSettings: OnlinePlayerSettings,
        requestTimeoutMs: 15000,
        schedulePwaRefresh: () => calls.push(['schedulePwaRefresh']),
        setHost: value => calls.push(['setHost', value]),
        setPlayerName: value => calls.push(['setPlayerName', value]),
        setStatusText: value => calls.push(['status', value]),
        setLobbyStatusText: value => calls.push(['lobby-status', value]),
        setText: (id, value) => calls.push(['text', id, value]),
        setTimer: (callback, delay) => {
            const timer = { callback, delay, id: timers.length + 1 };
            timers.push(timer);
            calls.push(['setTimer', delay]);
            return timer;
        },
        setupRuntime: {
            snapshot: () => ({
                ...setup,
                playerSettings: setup.playerSettings.map(value => ({ ...value })),
            }),
            setCpuSpeed: value => {
                setup = { ...setup, cpuSpeed: value };
                calls.push(['cpuSpeed', value]);
                return setup;
            },
            replaceSettings: settings => {
                setup = {
                    ...setup,
                    playerSettings: Array.from(settings, value => ({ ...value })),
                };
                calls.push(['replaceSettings', setup.playerSettings]);
                return setup;
            },
        },
        showNotice: (...args) => calls.push(['notice', ...args]),
        warn: (...args) => calls.push(['warn', ...args]),
        withCapabilities: (payload, capabilities) => ({ ...payload, capabilities }),
        ...overrides,
    });
    return { calls, runtime, timers };
}

module.exports = { createLobbyHarness };
