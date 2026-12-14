const fs = require('fs');
const { fileURLToPath } = require('node:url');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

function toFilePath(url) {
    if (!url) return null;
    if (url.startsWith('file://')) {
        return fileURLToPath(url);
    }
    if (path.isAbsolute(url)) return url;
    return null;
}

function formatPct(hit, total) {
    if (!total) return '0.0';
    return ((hit / total) * 100).toFixed(1);
}

function collectCoverageFiles(dir) {
    const result = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            result.push(...collectCoverageFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.json')) {
            result.push(fullPath);
        }
    }
    return result;
}

function* readScripts(files) {
    // Keep only one process report in memory at a time.
    for (const file of files) {
        const report = JSON.parse(fs.readFileSync(file, 'utf8'));
        yield* report.result;
    }
}

function rangeKey(range) {
    return range.startOffset + ':' + range.endOffset;
}

// V8 omits a block when its count matches its parent. In that case use
// the nearest enclosing block from the same function in the other report.
function covered(ranges, block) {
    let parent;
    for (const range of ranges) {
        if (range.startOffset <= block.startOffset && range.endOffset >= block.endOffset &&
                (!parent || range.endOffset - range.startOffset < parent.endOffset - parent.startOffset)) {
            parent = range;
        }
    }
    return !!parent && parent.count > 0;
}

function mergeFunction(blocks, ranges) {
    const previous = [...blocks.values()];
    for (const block of ranges) {
        const key = rangeKey(block);
        if (!blocks.has(key)) {
            blocks.set(key, { ...block, count: block.count || Number(covered(previous, block)) });
        }
    }
    for (const block of previous) {
        if (!block.count && covered(ranges, block)) block.count = 1;
    }
}

function summarizeScripts(resultSets, repoRoot) {
    const files = new Map();
    for (const script of resultSets) {
        const filePath = toFilePath(script.url);
        if (!filePath) continue;
        const file = path.relative(repoRoot, filePath).split(path.sep).join('/');
        if (!/^((js|server|scripts)\/|server\.js$)/.test(file)) continue;
        if (!files.has(file)) files.set(file, new Map());
        const functions = files.get(file);
        for (const fn of script.functions || []) {
            if (fn.functionName === '(empty)' || !fn.ranges?.length) continue;
            const key = rangeKey(fn.ranges[0]);
            if (!functions.has(key)) functions.set(key, new Map());
            mergeFunction(functions.get(key), fn.ranges);
        }
    }
    return [...files.entries()]
        .map(([file, functions]) => {
            let functionsHit = 0;
            let rangesHit = 0;
            let rangesTotal = 0;
            for (const [key, blocks] of functions) {
                if (blocks.get(key).count > 0) functionsHit++;
                rangesTotal += blocks.size;
                for (const block of blocks.values()) if (block.count > 0) rangesHit++;
            }
            return {
                file, functionsHit, functionsTotal: functions.size, rangesHit, rangesTotal,
                functionPct: formatPct(functionsHit, functions.size),
                rangePct: formatPct(rangesHit, rangesTotal),
            };
        })
        .sort((a, b) =>
            filePriority(a.file) - filePriority(b.file) ||
            Number(a.functionPct) - Number(b.functionPct) ||
            a.file.localeCompare(b.file, 'ja')
        );
}

function filePriority(file) {
    if (file.startsWith('js/')) return 0;
    if (file === 'server.js' || file.startsWith('server/')) return 1;
    return 2;
}

function main() {
    const repoRoot = path.join(__dirname, '..');
    const coverageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'machikoro-v8-coverage-'));
    try {
        const result = spawnSync(process.execPath, [path.join(repoRoot, 'tests', 'run-all.js'), 'all'], {
            cwd: repoRoot,
            stdio: 'inherit',
            env: {
                ...process.env,
                NODE_V8_COVERAGE: coverageDir,
            },
        });
        if (result.status !== 0) {
            process.exitCode = result.status || 1;
            return;
        }

        const files = collectCoverageFiles(coverageDir);
        const summary = summarizeScripts(readScripts(files), repoRoot);

        console.log('\n[coverage]');
        for (const entry of summary) {
            console.log(
                `${entry.file} functions ${entry.functionPct}% (${entry.functionsHit}/${entry.functionsTotal}) ` +
                `ranges ${entry.rangePct}% (${entry.rangesHit}/${entry.rangesTotal})`
            );
        }
        if (!summary.some(entry => entry.file.startsWith('js/'))) {
            console.log('note: js/*.js の V8 coverage は今回の実行では取得できませんでした');
        }
    } finally {
        fs.rmSync(coverageDir, { recursive: true, force: true });
    }
}

if (require.main === module) main();
module.exports = { summarizeScripts };
