'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

function hasExited(child) {
    return child.exitCode != null || child.signalCode != null;
}

async function stopGenerationServer(child, graceMs = 3000) {
    // A signal-terminated process has a null exitCode even after its exit event.
    if (!child || !child.pid || hasExited(child)) return;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        const stopped = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => finish(false), graceMs);
            const done = () => finish(true);
            function finish(success, error) {
                clearTimeout(timer);
                child.off('exit', done);
                child.off('close', done);
                if (error) reject(error);
                else resolve(success);
            }
            child.once('exit', done);
            child.once('close', done);
            try {
                child.kill(signal);
            } catch (error) {
                finish(false, error);
            }
        });
        if (stopped || hasExited(child)) return;
    }
    throw new Error('generation server did not stop after SIGKILL');
}

function errorCodes(error) {
    return {
        name: typeof error?.name === 'string' ? error.name.slice(0, 80) : null,
        code: typeof error?.code === 'string' ? error.code.slice(0, 80) : null,
        causeCode: typeof error?.cause?.code === 'string' ? error.cause.code.slice(0, 80) : null,
    };
}

async function startGenerationServer(port, buildHash, {
    report, launch = spawn, request = fetch, pause = sleep, pollMs = 1000, startupMs = 10000,
}) {
    const startedAt = Date.now();
    const elapsed = () => Date.now() - startedAt;
    const diagnostics = { port, buildHash, lifecycle: [], polls: [], stdoutBytes: 0, stderrBytes: 0 };
    const child = launch(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..', '..', '..'),
        env: { ...process.env, PORT: String(port), BUILD_HASH: buildHash, NODE_ENV: 'test', NTFY_TOPIC: '' },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    diagnostics.pid = child.pid ?? null;
    let launchError = null;
    child.on('spawn', () => diagnostics.lifecycle.push({ event: 'spawn', elapsedMs: elapsed() }));
    child.on('error', error => {
        launchError = error;
        diagnostics.lifecycle.push({ event: 'error', elapsedMs: elapsed(), ...errorCodes(error) });
    });
    for (const event of ['exit', 'close']) {
        child.on(event, (code, signal) => diagnostics.lifecycle.push({ event, elapsedMs: elapsed(), code, signal }));
    }
    child.stdout.on('data', chunk => { diagnostics.stdoutBytes += chunk.length; });
    child.stderr.on('data', chunk => { diagnostics.stderrBytes += chunk.length; });
    const record = async outcome => report({
        ...diagnostics, outcome, elapsedMs: elapsed(), exitCode: child.exitCode, signalCode: child.signalCode,
    });
    try {
        for (let attempt = 0; attempt < 80 && elapsed() < startupMs; attempt++) {
            if (launchError) throw launchError;
            if (hasExited(child)) throw new Error('generation server exited before readiness');
            const poll = { attempt, startedMs: elapsed(), status: null, hash: null, stage: 'headers' };
            const remaining = Math.max(1, startupMs - poll.startedMs);
            const signal = AbortSignal.timeout(Math.min(pollMs, remaining));
            let ready = false;
            try {
                const response = await request(`http://127.0.0.1:${port}/api/version`, { cache: 'no-store', signal });
                poll.status = response.status;
                poll.stage = 'body';
                const payload = response.ok ? await response.json() : null;
                if (!response.ok) await response.body?.cancel();
                poll.hash = typeof payload?.hash === 'string' ? payload.hash.slice(0, 160) : null;
                poll.stage = 'version';
                ready = payload?.hash === buildHash;
            } catch (error) {
                poll.error = errorCodes(error);
                poll.timedOut = signal.aborted;
            }
            poll.elapsedMs = elapsed() - poll.startedMs;
            poll.stdoutBytes = diagnostics.stdoutBytes;
            poll.stderrBytes = diagnostics.stderrBytes;
            diagnostics.polls.push(poll);
            if (launchError) throw launchError;
            if (ready && !hasExited(child)) {
                await record('ready');
                return child;
            }
            if (attempt < 79 && elapsed() < startupMs) await pause(100);
        }
        throw new Error(`generation server did not start on port ${port} (${buildHash})`);
    } catch (error) {
        // A failed attachment or shutdown must not replace the original failure.
        try {
            await stopGenerationServer(child);
        } catch (stopError) {
            diagnostics.shutdownError = stopError.message;
        }
        await record('failed').catch(() => {});
        throw error;
    }
}

module.exports = { startGenerationServer, stopGenerationServer };
