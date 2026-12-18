'use strict';

const LocalGameRestartRuntime = (() => {
    const ONLINE_STORAGE_KEYS = Object.freeze([
        'onlineSession',
        'onlineGameStart',
        'onlineActionLog',
        'onlineStateSnapshot',
        'onlinePendingAction',
    ]);
    const CONFIRM_MESSAGE = '対戦を終了してタイトルへ戻りますか？\nこの端末の対戦の保存データと履歴がすべて消えます。\n中断する場合はキャンセルして、自動保存後に画面を閉じてください。';

    function createRuntime(dependencies = {}) {
        const required = [
            'cancelAutoSkip', 'cancelCpuSchedule', 'cancelDelayedHumanAction',
            'checkpoint', 'drawSkyline', 'focusTitle', 'getClearOnlineSessionStorage',
            'refreshPwaUpdateState', 'removeStorage', 'renderPlayerSettings',
            'resetFullLog', 'resetLifecycle', 'resetOnline', 'resetUiLocks',
            'setWinSoundPlayed', 'showConfirm', 'stopConfetti', 'updateResumeButton',
        ];
        for (const name of required) {
            if (typeof dependencies[name] !== 'function') {
                throw new TypeError(`local game restart dependency is required: ${name}`);
            }
        }
        if (!dependencies.document || !dependencies.gameRuntime || !dependencies.setupRuntime ||
                !dependencies.playerCount ||
                typeof dependencies.playerCount.buildView !== 'function' ||
                typeof dependencies.playerCount.applyView !== 'function') {
            throw new TypeError('local game restart runtime dependencies are required');
        }

        function clearOnlineStorage() {
            const clear = dependencies.getClearOnlineSessionStorage();
            if (typeof clear === 'function') {
                clear();
                return 'facade';
            }
            for (const key of ONLINE_STORAGE_KEYS) dependencies.removeStorage(key);
            return 'fallback';
        }

        function execute(isOnline = false) {
            dependencies.checkpoint('restart-game-confirmed-start');
            if (isOnline) {
                clearOnlineStorage();
            } else {
                dependencies.removeStorage('savedGame');
                dependencies.removeStorage('savedGameV1');
                dependencies.removeStorage('savedGameHistoryV1');
            }
            dependencies.cancelCpuSchedule('restart-game-cancel-cpu');
            dependencies.cancelDelayedHumanAction();
            dependencies.cancelAutoSkip();
            dependencies.stopConfetti();
            dependencies.resetOnline(isOnline);
            dependencies.resetUiLocks('restart-game-reset-ui-locks');
            dependencies.resetLifecycle('restart-game-lifecycle-reset');
            dependencies.gameRuntime.setGame(null);
            dependencies.gameRuntime.setPreviousCoins(null);
            dependencies.setWinSoundPlayed(false);
            dependencies.gameRuntime.setUndoState(null);
            dependencies.resetFullLog();
            dependencies.document.getElementById('gameScreen').style.display = 'none';
            dependencies.document.getElementById('titleScreen').style.display = 'block';
            dependencies.setupRuntime.replace({ selectedCount: 2, playerSettings: [] });
            dependencies.gameRuntime.setCpuPlayers([]);
            dependencies.playerCount.applyView(
                dependencies.document.getElementById('playerCount'),
                dependencies.playerCount.buildView(2)
            );
            dependencies.renderPlayerSettings();
            dependencies.updateResumeButton();
            dependencies.drawSkyline();
            dependencies.refreshPwaUpdateState();
            dependencies.focusTitle();
            dependencies.checkpoint('restart-game-confirmed-complete');
            return Object.freeze({ ok: true });
        }

        function restart(isOnline = false) {
            const message = isOnline
                ? '対戦から退出しますか？\n再接続情報が削除され、この対戦へ戻れなくなります。相手はあなたの手番から進めなくなるため、退出前に相手と相談してください。\n一時中断する場合はキャンセルして、この画面を閉じてください。'
                : CONFIRM_MESSAGE;
            return dependencies.showConfirm(message, () => execute(isOnline));
        }

        return Object.freeze({ clearOnlineStorage, execute, restart });
    }

    return Object.freeze({ CONFIRM_MESSAGE, ONLINE_STORAGE_KEYS, createRuntime });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LocalGameRestartRuntime;
if (typeof window !== 'undefined') Object.assign(window, { LocalGameRestartRuntime });
if (typeof globalThis !== 'undefined') Object.assign(globalThis, { LocalGameRestartRuntime });
