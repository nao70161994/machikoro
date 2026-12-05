const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runTest } = require('./helpers/test-utils');

const {
    parseArgs,
    buildAudit,
    renderText,
    renderMarkdown,
    validateRuntimeCatalog,
    latestProductionEval,
} = require('../scripts/audit-rl-portfolio.js');

runTest('audit-rl-portfolio parseArgs は主要CLI引数を解釈する', () => {
    const args = parseArgs(['--registry', 'r.json', '--format', 'markdown']);
    assert.strictEqual(args.registryPath, 'r.json');
    assert.strictEqual(args.format, 'markdown');
});

runTest('audit-rl-portfolio は recommended model の評価カバレッジを集計する', () => {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'machikoro-audit-'));
    try {
        const runDir = path.join(repoRoot, 'models', 'rl_model', 'runs', 'm4p-run');
        fs.mkdirSync(runDir, { recursive: true });
        fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify({
            bestRuns: [{ targetPendingRate: 0.08, targetUpdateRate: 0.07, tvTargetRate: 0.03, bcTargetRate: 0.02, moverTargetRate: 0.01 }],
        }), 'utf8');
        const audit = buildAudit({
            updatedAt: '2026-04-21',
            models: [
                {
                    id: 'm2p',
                    status: 'adopted',
                    path: 'models/rl_model/portfolio/m2p.browser.json',
                    style: { label: 'style-2p' },
                    evals: [
                        {
                            type: 'js',
                            gamesPerOpponent: 100,
                            opponents: { weak: {}, normal: {}, strong: {} },
                        },
                    ],
                },
                {
                    id: 'm4p',
                    status: 'adopted',
                    path: 'models/rl_model/portfolio/m4p.browser.json',
                    sourceRun: 'models/rl_model/runs/m4p-run',
                    style: { label: 'style-4p' },
                    evals: [
                        {
                            type: 'js-lineup-stability',
                            gamesPerLineup: 100,
                            lineups: { 'rl+weak+normal+strong': {} },
                        },
                        {
                            type: 'js-lineup-3p-stability',
                            gamesPerLineup: 80,
                            lineups: { 'rl+normal+strong': {} },
                        },
                        {
                            type: 'js-lineup-5p-stability',
                            gamesPerLineup: 60,
                            lineups: { 'rl+weak+normal+strong+expert': {} },
                        },
                        {
                            type: 'js-lineup-10p-stability',
                            gamesPerLineup: 40,
                            lineups: { 'rl+weak+normal+strong+expert+weak+normal+strong+expert+normal': {} },
                        },
                    ],
                },
            ],
            portfolioPolicy: {
                recommendedActiveModels: [
                    { id: 'm2p', role: 'adopted-2p-main' },
                    { id: 'm4p', role: 'adopted-3p-10p' },
                ],
            },
        }, { repoRoot });
        assert.strictEqual(audit.recommended.length, 2);
        assert.strictEqual(audit.recommended[0].has2pOpponents, true);
        assert.strictEqual(audit.recommended[1].has3pLineups, true);
        assert.strictEqual(audit.recommended[1].has4pLineups, true);
        assert.strictEqual(audit.recommended[1].has5pLineups, true);
        assert.strictEqual(audit.recommended[1].best5pGames, 60);
        assert.strictEqual(audit.recommended[1].has10pLineups, true);
        assert.strictEqual(audit.recommended[1].best10pGames, 40);
        assert.strictEqual(audit.recommended[1].targetDiagnostics.pendingRate, 0.08);
    } finally {
        fs.rmSync(repoRoot, { recursive: true, force: true });
    }
});

runTest('audit-rl-portfolio renderText/renderMarkdown は推奨モデル表を出力する', () => {
    const audit = {
        updatedAt: '2026-04-21',
        warnings: ['warn-a'],
        errors: [],
        recommended: [
            {
                id: 'm1',
                role: 'adopted-2p-main',
                status: 'adopted',
                style: 'style-a',
                portfolioPath: true,
                best2pGames: 100,
                has2pOpponents: true,
                best3pGames: 0,
                has3pLineups: false,
                best4pGames: 0,
                has4pLineups: false,
                best5pGames: 0,
                has5pLineups: false,
                best10pGames: 0,
                has10pLineups: false,
                targetDiagnostics: { pendingRate: 0.08, updateRate: 0.07, tvRate: 0.03, bcRate: 0.02, moverRate: 0.01 },
            },
        ],
    };
    const text = renderText(audit);
    const markdown = renderMarkdown(audit);
    assert.ok(text.includes('recommended:'));
    assert.ok(text.includes('m1 [adopted-2p-main]'));
    assert.ok(text.includes('target=p=8.0%'));
    assert.ok(markdown.includes('# RL Portfolio Audit'));
    assert.ok(markdown.includes('| id | role | status | style | portfolio | 2p | 3p | 4p | 5p | 10p | target |'));
    assert.ok(markdown.includes('p=8.0%'));
});

runTest('audit-rl-portfolio は本番catalogのstatus・path・評価鮮度を検証する', () => {
    const registry = {
        evaluationPolicy: {
            minimumAdoptionGamesPerOpponent: 50,
            maxProductionEvaluationAgeDays: 180,
        },
        models: [{
            id: 'active-model',
            status: 'adopted',
            path: 'models/active.json',
            evals: [{ date: '2026-08-01', type: 'js', gamesPerOpponent: 100 }],
        }],
    };
    const catalog = [{
        id: 'active-model',
        registryStatus: 'adopted',
        productionActive: true,
        path: 'models/active.json',
    }];
    assert.deepStrictEqual(
        validateRuntimeCatalog(registry, { catalog, now: new Date('2026-08-22T00:00:00Z') }).errors,
        []
    );

    const stale = validateRuntimeCatalog(registry, {
        catalog: [Object.assign({}, catalog[0], { registryStatus: 'candidate' })],
        now: new Date('2027-03-01T00:00:00Z'),
    });
    assert.ok(stale.errors.some(error => error.includes('registryStatus')));
    assert.ok(stale.errors.some(error => error.includes('評価が古すぎます')));

    const candidate = validateRuntimeCatalog({
        evaluationPolicy: registry.evaluationPolicy,
        models: [Object.assign({}, registry.models[0], { status: 'candidate' })],
    }, {
        catalog: [Object.assign({}, catalog[0], { registryStatus: 'candidate' })],
        now: new Date('2026-08-22T00:00:00Z'),
    });
    assert.ok(candidate.errors.some(error => error.includes('adopted status')));
});

runTest('audit-rl-portfolio は新しいsmoke評価で本番評価の古さを隠さない', () => {
    const model = {
        evals: [
            { date: '2026-01-01', type: 'js', gamesPerOpponent: 100 },
            { date: '2026-08-20', type: 'js', gamesPerOpponent: 20 },
        ],
    };
    assert.strictEqual(latestProductionEval(model, 50).date, '2026-01-01');
    const result = validateRuntimeCatalog({
        evaluationPolicy: {
            minimumAdoptionGamesPerOpponent: 50,
            maxProductionEvaluationAgeDays: 180,
        },
        models: [Object.assign({
            id: 'active-model',
            status: 'adopted',
            path: 'models/active.json',
        }, model)],
    }, {
        catalog: [{
            id: 'active-model',
            registryStatus: 'adopted',
            productionActive: true,
            path: 'models/active.json',
        }],
        now: new Date('2026-08-22T00:00:00Z'),
    });
    assert.ok(result.errors.some(error => error.includes('評価が古すぎます')));
});

runTest('audit-rl-portfolio は存在しない日付や未来の評価を本番の鮮度として認めない', () => {
    const catalog = [{
        id: 'active-model',
        registryStatus: 'adopted',
        productionActive: true,
        path: 'models/active.json',
    }];
    const check = (date, now, maxAge = 180) => validateRuntimeCatalog({
        evaluationPolicy: { minimumAdoptionGamesPerOpponent: 50, maxProductionEvaluationAgeDays: maxAge },
        models: [{
            id: 'active-model', status: 'adopted', path: 'models/active.json',
            evals: [
                { date: '2025-08-01', type: 'js', gamesPerOpponent: 100 },
                { date, type: 'js', gamesPerOpponent: 100 },
            ],
        }],
    }, { catalog, now: new Date(now) }).errors;
    assert.ok(check('2026-02-30', '2026-03-02T12:00:00Z').some(error => error.includes('無効な日付')));
    assert.ok(check('2027-01-01', '2026-12-05T12:00:00Z').some(error => error.includes('未来')));
    assert.ok(check('2027-01-01', '2026-12-05T12:00:00Z', 0).some(error => error.includes('未来')));
    assert.deepStrictEqual(check('2026-12-05', '2026-12-05T00:00:00Z'), []);
    assert.deepStrictEqual(check('2028-02-29', '2028-02-29T23:59:59Z'), []);
});
