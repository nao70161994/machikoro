'use strict';

const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { runTest } = require('./helpers/test-utils');
const { startGenerationServer, stopGenerationServer } = require('./browser/helpers/generation-server');

function fixture(exitOn = 'SIGTERM') {
    const signals = [];
    const records = [];
    const child = Object.assign(new EventEmitter(), {
        pid: 10, exitCode: null, signalCode: null,
        stdout: new EventEmitter(), stderr: new EventEmitter(),
        kill(signal) {
            signals.push(signal);
            if (signal === exitOn) {
                this.signalCode = signal;
                this.emit('exit', null, signal);
            }
            return true;
        },
    });
    const start = overrides => startGenerationServer(3322, 'v1', {
        launch: () => child, report: record => records.push(record),
        request: async () => ({ status: 200, ok: true, json: async () => ({ hash: 'v1' }) }),
        pause: async () => {},
        ...overrides,
    });
    return { child, signals, records, start };
}

runTest('世代サーバーは80回のハッシュ不一致で一度だけ停止し、終了済みの子を再度待たない', async () => {
    const { child, signals, records, start } = fixture();
    await assert.rejects(start({
        request: async () => ({ status: 200, ok: true, json: async () => ({ hash: 'v0' }) }),
    }), /did not start/);
    assert.strictEqual(records[0].outcome, 'failed');
    assert.strictEqual(records[0].polls.length, 80);
    assert.strictEqual(records[0].polls.at(-1).hash, 'v0');
    assert.strictEqual(child.exitCode, null);
    assert.strictEqual(child.signalCode, 'SIGTERM');
    await stopGenerationServer(child, 5);
    assert.deepStrictEqual(signals, ['SIGTERM']);
});

runTest('世代サーバーは通信・本文の保留を中断して段階を残し、次の成功で起動する', async () => {
    for (const stage of ['headers', 'body']) {
        const { start, records } = fixture();
        let attempts = 0;
        const watchdog = setTimeout(() => {}, 2000);
        try {
            const server = await start({
                pollMs: 5,
                request: async (url, { signal }) => {
                    const stalled = () => new Promise((resolve, reject) => {
                        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                    });
                    if (++attempts === 1) {
                        return stage === 'headers' ? stalled() : { ok: true, status: 200, json: stalled };
                    }
                    return { ok: true, status: 200, json: async () => ({ hash: 'v1' }) };
                },
            });
            assert.strictEqual(records[0].outcome, 'ready');
            assert.strictEqual(records[0].polls[0].stage, stage);
            assert.strictEqual(records[0].polls[0].timedOut, true);
            assert.strictEqual(records[0].polls.length, 2);
            await stopGenerationServer(server);
        } finally {
            clearTimeout(watchdog);
        }
    }
});

runTest('起動失敗ではpidなしの子を停止せず、診断添付の失敗で原因を上書きしない', async () => {
    const { child, signals, start } = fixture();
    child.pid = undefined;
    const failure = new Error('spawn failed');
    await assert.rejects(start({
        request: async () => {
            child.emit('error', failure);
            child.emit('close', -1, null);
            throw failure;
        },
        report: () => { throw new Error('report failed'); },
    }), error => error === failure);
    assert.deepStrictEqual(signals, []);
});

runTest('停止はTERMとKILLのどちらも期限付きで、待機リスナーを残さない', async () => {
    for (const exitOn of ['SIGKILL', null]) {
        const { child, signals } = fixture(exitOn);
        const stopped = stopGenerationServer(child, 5);
        if (exitOn) await stopped;
        else await assert.rejects(stopped, /SIGKILL/);
        assert.deepStrictEqual(signals, ['SIGTERM', 'SIGKILL']);
        assert.strictEqual(child.listenerCount('exit'), 0);
        assert.strictEqual(child.listenerCount('close'), 0);
    }
});
