const assert = require('assert');
const path = require('path');
const { runTest } = require('./helpers/test-utils');

const {
    parseArgs,
    parseLineups,
    parseNumberList,
    browserPathForRunLabel,
    modelIdForPath,
    defaultRegistryModelIds,
    resolveModelSpecs,
    scoreSummaries,
    modelSha256,
    buildSignature,
    buildStrategyProfile,
    evaluateModelSpecs,
    evaluateModelSpecsParallel,
    evaluationGate,
    assertEvaluationGateAllowsOutput,
    renderText,
    renderCsv,
    renderMarkdown,
} = require('../scripts/eval-rl-models.js');

runTest('全席RLを順位評価に混入させずキャッシュ再利用前に検出する', () => {
    for (const evaluate of [evaluateModelSpecs, evaluateModelSpecsParallel]) {
        assert.throws(() => evaluate([], { lineups: [['rl', 'rl', 'normal']] }), /exactly one/);
        assert.throws(() => evaluate([], { lineups: [['rl', 'normal'], ['rl', 'rl', 'rl']] }), /self-play/);
        assert.throws(() => evaluate([], { opponents: ['rl'] }), /self-play/);
    }
});

runTest('eval-rl-models は評価モデルのSHA-256を記録する', () => {
    const modelPath = path.join(__dirname, '..', 'models', 'rl_model', 'portfolio', 'seed71-top3.browser.json');
    const hash = modelSha256(modelPath);
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.strictEqual(modelSha256(path.join(__dirname, 'missing-model.json')), null);
});

function entry(opponent, winRate, passRate = 0) {
    const games = 10;
    const rlWins = Math.round(games * winRate);
    return {
        opponent,
        lineup: opponent.includes('+') ? opponent.split('+') : ['rl', opponent],
        modelInfo: { stateDim: 145, hiddenSize: 128, numActions: 1580, schemaVersion: 3 },
        result: {
            games,
            wins: { rl: rlWins, [opponent]: games - rlWins },
            averageTurns: 50,
            exhausted: 0,
            matchLog: Array.from({ length: games }, (_, index) => ({
                lineup: ['rl', opponent],
                winnerDifficulty: index < rlWins ? 'rl' : opponent,
            })),
            buildStats: [
                { total: 100, pass: Math.round(100 * passRate), cards: { 'パン屋': 10 }, landmarks: { '駅': 4 } },
                { total: 100, pass: 0, cards: {}, landmarks: {} },
            ],
        },
    };
}

runTest('eval-rl-models parseArgs は主要CLI引数を解釈する', () => {
    const args = parseArgs([
        '--models', 'a,b',
        '--run-labels', 'run1,run2',
        '--model-paths', 'tmp/a.browser.json,tmp/b.browser.json',
        '--games', '30',
        '--seed', '7',
        '--rank', '3',
        '--run-ranks', '1,2,3',
        '--lineups', 'rl,weak,normal;rl,normal,strong',
        '--csv', 'out.csv',
        '--markdown', 'out.md',
        '--reuse-results', 'previous.json',
        '--progress-every', '10',
        '--parallel-models', '2',
        '--abort-on-exhaustion',
        '--independent-seeds',
        '--paired-seats',
    ]);
    assert.deepStrictEqual(args.models, ['a', 'b']);
    assert.deepStrictEqual(args.runLabels, ['run1', 'run2']);
    assert.deepStrictEqual(args.modelPaths, ['tmp/a.browser.json', 'tmp/b.browser.json']);
    assert.strictEqual(args.games, 30);
    assert.strictEqual(args.seed, 7);
    assert.strictEqual(args.rank, 3);
    assert.deepStrictEqual(args.runRanks, [1, 2, 3]);
    assert.deepStrictEqual(args.lineups, [['rl', 'weak', 'normal'], ['rl', 'normal', 'strong']]);
    assert.strictEqual(args.csv, 'out.csv');
    assert.strictEqual(args.markdown, 'out.md');
    assert.strictEqual(args.reuseResults, 'previous.json');
    assert.strictEqual(args.independentSeeds, true);
    assert.strictEqual(args.pairedSeats, true);
    assert.strictEqual(args.progressEvery, 10);
    assert.strictEqual(args.parallelModels, 2);
    assert.strictEqual(args.abortOnExhaustion, true);
});

runTest('eval-rl-models はモデル単位をworkerへ分けても同一seed scheduleを維持する', async () => {
    const modelPath = path.join(__dirname, '..', 'models', 'rl_model', 'portfolio', 'seed71-top3.browser.json');
    const args = parseArgs(['--games', '0', '--seed', '19', '--parallel-models', '2']);
    const results = await evaluateModelSpecsParallel([
        { id: 'candidate', label: 'candidate', source: 'test', status: 'candidate', path: modelPath },
        { id: 'baseline', label: 'baseline', source: 'test', status: 'adopted', path: modelPath },
    ], args);
    assert.deepStrictEqual(results.map(result => result.id), ['baseline', 'candidate']);
    assert.ok(results.every(result => result.evaluationConfig.seed === 19));
    assert.ok(results.every(result => result.evaluationConfig.sharedSeeds === true));
});

runTest('eval-rl-models parseArgs は数値 CLI の 0 指定を保持する', () => {
    const args = parseArgs(['--games', '0', '--seed', '0', '--max-steps', '0', '--rank', '0']);
    assert.strictEqual(args.games, 0);
    assert.strictEqual(args.seed, 0);
    assert.strictEqual(args.maxSteps, 0);
    assert.strictEqual(args.rank, 0);
});

runTest('eval-rl-models parseNumberList は rank 配列を解釈する', () => {
    assert.deepStrictEqual(parseNumberList('1,2,3'), [1, 2, 3]);
    assert.deepStrictEqual(parseNumberList('1,x,0,4'), [1, 4]);
});

runTest('eval-rl-models は run-label から rank 別モデルパスを作る', () => {
    assert.strictEqual(
        browserPathForRunLabel('abc', 1),
        'models/rl_model/runs/abc/best_model.browser.json'
    );
    assert.strictEqual(
        browserPathForRunLabel('abc', 3),
        'models/rl_model/runs/abc/best_model.top3.browser.json'
    );
});

runTest('eval-rl-models は危険な run-label を拒否する', () => {
    assert.throws(() => browserPathForRunLabel('../abc', 1), /unsafe run-label/);
    assert.throws(() => browserPathForRunLabel('abc/def', 1), /unsafe run-label/);
});

runTest('eval-rl-models はデフォルト評価対象を人数範囲で絞る', () => {
    const registry = {
        portfolioPolicy: {
            recommendedActiveModels: [
                { id: 'multi', role: 'adopted-3p-10p' },
                { id: 'two', role: 'adopted-2p-main' },
            ],
        },
        models: [
            { id: 'multi', training: { players: 4 } },
            { id: 'two', training: { players: 2 } },
        ],
    };

    assert.deepStrictEqual(defaultRegistryModelIds(registry, { lineups: [] }), ['two']);
    assert.deepStrictEqual(defaultRegistryModelIds(registry, { lineups: [['rl', 'weak', 'normal']] }), ['multi']);
});

runTest('eval-rl-models は registry id と run-label を評価対象へ解決する', () => {
    const specs = resolveModelSpecs(
        { models: ['m1'], runLabels: ['run1'], rank: 2, runRanks: [] },
        { models: [{ id: 'm1', status: 'candidate', path: 'p1.json', style: { label: 'style1' } }] }
    );
    assert.deepStrictEqual(specs.map(spec => spec.id), ['m1', 'run1-top2']);
    assert.strictEqual(specs[0].label, 'style1');
    assert.strictEqual(specs[1].path, 'models/rl_model/runs/run1/best_model.top2.browser.json');
});

runTest('eval-rl-models は run-label の top-k を一括展開する', () => {
    const specs = resolveModelSpecs(
        { models: [], runLabels: ['run1'], rank: 1, runRanks: [1, 2, 3] },
        { models: [] }
    );
    assert.deepStrictEqual(specs.map(spec => spec.id), ['run1', 'run1-top2', 'run1-top3']);
    assert.strictEqual(specs[2].path, 'models/rl_model/runs/run1/best_model.top3.browser.json');
});

runTest('eval-rl-models は任意の model path を評価対象へ解決する', () => {
    const specs = resolveModelSpecs(
        { models: [], runLabels: [], modelPaths: ['tmp/candidate-1250.browser.json'], rank: 1, runRanks: [] },
        { models: [{ id: 'registry-default', status: 'adopted', path: 'default.json' }] }
    );
    assert.deepStrictEqual(specs.map(spec => spec.id), ['candidate-1250']);
    assert.strictEqual(specs[0].source, 'path');
    assert.strictEqual(specs[0].path, 'tmp/candidate-1250.browser.json');
});

runTest('eval-rl-models は run 配下の汎用ファイル名を監査可能なモデルIDへ変換する', () => {
    assert.strictEqual(
        modelIdForPath('models/rl_model/runs/strategy-2p-commercial-engine-seed227/model.browser.json'),
        'strategy-2p-commercial-engine-seed227'
    );
    assert.strictEqual(
        modelIdForPath('models/rl_model/runs/strategy-2p-commercial-engine-seed227/best_model.top3.browser.json'),
        'strategy-2p-commercial-engine-seed227-top3'
    );
    assert.strictEqual(modelIdForPath('models/rl_model/portfolio/seed71-top3.browser.json'), 'seed71-top3');
    for (const rank of [1, 2, 9, 10, 19, 20, 100]) {
        const file = browserPathForRunLabel('rank-sample', rank);
        assert.strictEqual(modelIdForPath(file), rank === 1 ? 'rank-sample' : 'rank-sample-top' + rank);
    }
});

runTest('eval-rl-models scoreSummaries は strong を重く見る', () => {
    const score = scoreSummaries([
        { opponent: 'weak', rlWinRate: 1 },
        { opponent: 'normal', rlWinRate: 0.5 },
        { opponent: 'strong', rlWinRate: 0 },
    ]);
    assert.strictEqual(score, (1 + 1 + 0) / 6);
});

runTest('eval-rl-models buildSignature は相手別の構築傾向を集約する', () => {
    const signature = buildSignature([
        {
            rlBuildStats: {
                topCards: [{ name: 'パン屋', count: 10 }, { name: '麦畑', count: 3 }],
                topLandmarks: [{ name: '駅', count: 2 }],
            },
        },
        {
            rlBuildStats: {
                topCards: [{ name: 'パン屋', count: 5 }, { name: '寿司屋', count: 8 }],
                topLandmarks: [{ name: '港', count: 4 }],
            },
        },
    ]);
    assert.strictEqual(signature.cardKey, 'パン屋/寿司屋/麦畑');
    assert.strictEqual(signature.landmarkKey, '港/駅');
});

runTest('eval-rl-models buildStrategyProfile は全建設から戦略3軸を分類する', () => {
    const catalog = new Map([
        ['カフェ', { name: 'カフェ', color: 'red' }],
        ['パン屋', { name: 'パン屋', color: 'green' }],
        ['テレビ局', { name: 'テレビ局', color: 'purple' }],
    ]);
    const profile = buildStrategyProfile([{
        games: 10,
        averageTurns: 50,
        rlBuildStats: {
            total: 30,
            pass: 2,
            cards: { 'カフェ': 4, 'パン屋': 6, 'テレビ局': 2, '未知': 1 },
            landmarks: { '駅': 5, '遊園地': 3 },
        },
    }], catalog);
    assert.deepStrictEqual(profile.axes, {
        interaction: 0.5,
        engine: 0.5,
        landmarkTempo: 0.381,
    });
    assert.strictEqual(profile.primary, 'ランドマーク速攻型');
    assert.strictEqual(profile.totals.unknownCardBuilds, 1);
    assert.strictEqual(profile.method, 'observed-build-v1');
});

runTest('eval-rl-models buildStrategyProfile は対戦数で平均ターンを加重する', () => {
    const profile = buildStrategyProfile([
        { games: 10, averageTurns: 40, rlBuildStats: { total: 0, pass: 0, cards: {}, landmarks: {} } },
        { games: 30, averageTurns: 80, rlBuildStats: { total: 0, pass: 0, cards: {}, landmarks: {} } },
    ], new Map());
    assert.strictEqual(profile.averageTurns, 70);
});

runTest('eval-rl-models は複数モデルをスコア順に並べる', () => {
    const specs = [
        { id: 'low', label: 'low', path: 'low.json', source: 'test', status: '' },
        { id: 'high', label: 'high', path: 'high.json', source: 'test', status: '' },
    ];
    const results = evaluateModelSpecs(specs, { games: 10, seed: 1, maxSteps: 100, opponents: ['weak', 'normal', 'strong'], lineups: [] }, ({ modelPath }) => {
        if (modelPath === 'high.json') return [entry('weak', 1), entry('normal', 1), entry('strong', 0.5)];
        return [entry('weak', 1), entry('normal', 0), entry('strong', 0)];
    });
    assert.deepStrictEqual(results.map(result => result.id), ['high', 'low']);
    assert.strictEqual(results[0].summaries.length, 3);
    assert.strictEqual(results[0].buildSignature.cardKey, 'パン屋');
});

runTest('eval-rl-models は複数モデルを同一seed scheduleで評価する', () => {
    const specs = [
        { id: 'a', label: 'a', path: 'a.json', source: 'test', status: '' },
        { id: 'b', label: 'b', path: 'b.json', source: 'test', status: '' },
    ];
    const calls = [];

    const results = evaluateModelSpecs(
        specs,
        { games: 10, seed: 5, maxSteps: 100, opponents: ['normal'], lineups: [], independentSeeds: false },
        (options) => {
            calls.push(options);
            return [entry('normal', options.modelPath === 'a.json' ? 0.6 : 0.5)];
        }
    );

    assert.deepStrictEqual(calls.map(call => call.seed), [5, 5]);
    assert.deepStrictEqual(calls.map(call => call.sharedSeeds), [true, true]);
    assert.deepStrictEqual(results.map(result => result.evaluationConfig.seed), [5, 5]);
    assert.deepStrictEqual(results.map(result => result.evaluationConfig.sharedSeeds), [true, true]);
});

runTest('eval-rl-models はSHAと評価条件が一致する結果だけを再利用する', () => {
    const fs = require('fs');
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-eval-reuse-'));
    const modelPath = path.join(dir, 'model.browser.json');
    const cachePath = path.join(dir, 'results.json');
    fs.writeFileSync(modelPath, '{"model":1}');
    const spec = { id: 'candidate', label: 'candidate', path: modelPath, source: 'test', status: '' };
    const args = {
        games: 10,
        seed: 5,
        maxSteps: 100,
        opponents: ['normal'],
        lineups: [],
        independentSeeds: false,
        pairedSeats: true,
        abortOnExhaustion: true,
        progressEvery: 0,
        reuseResults: '',
    };
    try {
        const initial = evaluateModelSpecs([spec], args, () => [entry('normal', 0.6)]);
        fs.writeFileSync(cachePath, JSON.stringify(initial));
        let calls = 0;
        const reused = evaluateModelSpecs(
            [{ ...spec, id: 'renamed', label: 'renamed' }],
            { ...args, reuseResults: cachePath },
            () => {
                calls++;
                return [entry('normal', 0.1)];
            }
        );
        assert.strictEqual(calls, 0);
        assert.strictEqual(reused[0].id, 'renamed');
        assert.strictEqual(reused[0].reusedFrom, cachePath);
        fs.writeFileSync(cachePath, JSON.stringify([{ ...initial[0], evaluatorSha256: 'old' }]));
        const updated = evaluateModelSpecs([spec], { ...args, reuseResults: cachePath }, () => [entry('normal', 0.8)]);
        assert.strictEqual(updated[0].reusedFrom, undefined);
        fs.writeFileSync(cachePath, JSON.stringify(initial));

        fs.writeFileSync(modelPath, '{"model":2}');
        evaluateModelSpecs([spec], { ...args, reuseResults: cachePath }, () => {
            calls++;
            return [entry('normal', 0.7)];
        });
        assert.strictEqual(calls, 1);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

runTest('eval-rl-models は並列指定でも全件一致する結果をworkerなしで再利用する', async () => {
    const fs = require('fs');
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-eval-reuse-parallel-'));
    const modelPath = path.join(dir, 'model.browser.json');
    const cachePath = path.join(dir, 'results.json');
    fs.writeFileSync(modelPath, '{"model":1}');
    const args = parseArgs(['--games', '10', '--seed', '5', '--parallel-models', '2']);
    const spec = { id: 'cached', label: 'cached', path: modelPath, source: 'test', status: '' };
    try {
        const initial = evaluateModelSpecs([spec], args, () => [
            entry('weak', 0.5), entry('normal', 0.5), entry('strong', 0.5),
        ]);
        fs.writeFileSync(cachePath, JSON.stringify(initial));
        const reused = await evaluateModelSpecsParallel(
            [spec, { ...spec, id: 'cached-copy', label: 'cached-copy' }],
            { ...args, reuseResults: cachePath }
        );
        assert.strictEqual(reused.length, 2);
        assert.ok(reused.every(result => result.reusedFrom === cachePath));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

runTest('eval-rl-models はpaired seat方針を評価器とartifactへ伝える', () => {
    const specs = [{ id: 'a', label: 'a', path: 'a.json', source: 'test', status: '' }];
    const calls = [];
    const results = evaluateModelSpecs(
        specs,
        { games: 20, seed: 5, maxSteps: 100, opponents: ['normal'], lineups: [], pairedSeats: true },
        (options) => {
            calls.push(options);
            return [entry('normal', 0.5)];
        }
    );
    assert.strictEqual(calls[0].pairedSeats, true);
    assert.strictEqual(results[0].evaluationConfig.pairedSeats, true);
});

runTest('eval-rl-models は明示指定時だけモデルごとにseed windowを分ける', () => {
    const specs = [
        { id: 'a', label: 'a', path: 'a.json', source: 'test', status: '' },
        { id: 'b', label: 'b', path: 'b.json', source: 'test', status: '' },
    ];
    const calls = [];

    evaluateModelSpecs(
        specs,
        { games: 10, seed: 5, maxSteps: 100, opponents: ['normal'], lineups: [], independentSeeds: true },
        (options) => {
            calls.push(options);
            return [entry('normal', 0.5)];
        }
    );

    assert.deepStrictEqual(calls.map(call => call.seed), [5, 105]);
    assert.deepStrictEqual(calls.map(call => call.sharedSeeds), [false, false]);
});

runTest('eval-rl-models は5人以上のlineupを評価へ渡せる', () => {
    const specs = [{ id: 'm1', label: 'm1', path: 'm1.json', source: 'test', status: '' }];
    let called = false;
    const results = evaluateModelSpecs(
        specs,
        {
            games: 10,
            seed: 1,
            maxSteps: 100,
            opponents: ['normal'],
            lineups: [['rl', 'weak', 'normal', 'strong', 'expert']],
        },
        () => {
            called = true;
            return [entry('rl+weak+normal+strong+expert', 0.5)];
        }
    );
    assert.strictEqual(called, true);
    assert.strictEqual(results[0].summaries.length, 1);
});

runTest('eval-rl-models は4人lineupの既存挙動を維持する', () => {
    const specs = [{ id: 'm1', label: 'm1', path: 'm1.json', source: 'test', status: '' }];
    const results = evaluateModelSpecs(
        specs,
        {
            games: 10,
            seed: 1,
            maxSteps: 100,
            opponents: ['normal'],
            lineups: [['rl', 'weak', 'normal', 'strong']],
        },
        () => [entry('rl+weak+normal+strong', 0.5)]
    );
    assert.strictEqual(results.length, 1);
    assert.deepStrictEqual(results[0].summaries[0].lineup, ['rl', 'weak', 'normal', 'strong']);
});

runTest('eval-rl-models renderCsv は集計行を出力する', () => {
    const csv = renderCsv([
        {
            id: 'm1',
            score: 0.5,
            summaries: [
                {
                    opponent: 'weak',
                    games: 10,
                    rlWinRate: 0.8,
                    rlSeatWinRateRange: { min: 0.4, max: 0.9, gap: 0.5 },
                    averageTurns: 50,
                    rlBuildStats: {
                        passRate: 0.1,
                        topCards: [{ name: 'パン屋', count: 10 }],
                        topLandmarks: [{ name: '駅', count: 4 }],
                    },
                    rlBusinessStats: {
                        total: 2,
                        skipRate: 0,
                        topGiveCards: [{ name: '麦畑', count: 2 }],
                        topTakeCards: [{ name: 'パン屋', count: 2 }],
                        topExchanges: [{ name: '麦畑->パン屋', count: 2 }],
                    },
                },
            ],
        },
    ]);
    assert.ok(csv.includes('rank,id,score'));
    assert.ok(csv.includes('buildSignatureCards'));
    assert.ok(csv.includes('m1'));
    assert.ok(csv.includes('パン屋x10'));
    assert.ok(csv.includes('businessTotal'));
    assert.ok(csv.includes('seatMinWinRate,seatMaxWinRate,seatGap'));
    assert.ok(csv.includes('0.400000,0.900000,0.500000'));
    assert.ok(csv.includes('麦畑->パン屋x2'));
});

runTest('eval-rl-models renderText は5人lineupの人数と席別指標を出力する', () => {
    const text = renderText([
        {
            id: 'm1',
            score: 0.4,
            summaries: [
                {
                    opponent: 'rl+weak+normal+strong+expert',
                    lineup: ['rl', 'weak', 'normal', 'strong', 'expert'],
                    games: 5,
                    rlWinRate: 0.4,
                    averageTurns: 24,
                    rlSeatWinRatesByIndex: [1, 0, 0, 1, 0],
                    rlSeatWinRateRange: { min: 0, max: 1, gap: 1 },
                    rlBuildStats: { passRate: 0, topCards: [], topLandmarks: [] },
                },
            ],
        },
    ]);
    assert.ok(text.includes('players=5'));
    assert.ok(text.includes('seat(0=100.0%,1=0.0%,2=0.0%,3=100.0%,4=0.0%)'));
    assert.ok(text.includes('seatGap=100.0pt'));
});

runTest('eval-rl-models renderMarkdown は貼り付け用の順位表を出力する', () => {
    const markdown = renderMarkdown([
        {
            id: 'm1',
            score: 0.5,
            summaries: [
                {
                    opponent: 'weak',
                    games: 10,
                    rlWinRate: 0.8,
                    averageTurns: 50.25,
                    rlBuildStats: { passRate: 0.1 },
                },
                {
                    opponent: 'strong',
                    games: 10,
                    rlWinRate: 0.2,
                    averageTurns: 60,
                    rlBuildStats: { passRate: 0 },
                },
            ],
        },
    ]);
    assert.ok(markdown.includes('| rank | id | score | archetype | style | opponents | seat gap | pass | avgTurns |'));
    assert.ok(markdown.includes('- gate: smokeOnly'));
    assert.ok(markdown.includes('not adoption candidates'));
    assert.ok(markdown.includes('`m1`'));
    assert.ok(markdown.includes('weak 80.0%'));
    assert.ok(markdown.includes('strong 20.0%'));
    assert.ok(markdown.includes('weak 10.0%'));
});

runTest('eval-rl-models evaluationGate/renderText は短期評価を smokeOnly と表示する', () => {
    const results = [{
        id: 'm1',
        score: 0.5,
        summaries: [{
            opponent: 'weak',
            games: 20,
            rlWinRate: 0.8,
            averageTurns: 50,
            rlBuildStats: { passRate: 0 },
        }],
    }];
    assert.deepStrictEqual(evaluationGate(results), {
        minGames: 20,
        smokeOnly: true,
        candidateReady: false,
        mainSampleReady: false,
        pairedSeats: false,
        exhaustedGames: 0,
        runtimeStable: true,
        mainAdoptionReady: false,
        highConfidence: false,
        name: 'smokeOnly',
    });
    const text = renderText(results);
    assert.ok(text.includes('gate=smokeOnly'));
    assert.ok(text.includes('not for adoption'));
});

runTest('eval-rl-models evaluationGate は50/100/300戦の審査段階を区別する', () => {
    const gate = evaluationGate([{
        summaries: [{ games: 50 }, { games: 100 }],
    }]);
    assert.deepStrictEqual(gate, {
        minGames: 50,
        smokeOnly: false,
        candidateReady: true,
        mainSampleReady: false,
        pairedSeats: false,
        exhaustedGames: 0,
        runtimeStable: true,
        mainAdoptionReady: false,
        highConfidence: false,
        name: 'candidateGate',
    });
    assert.strictEqual(evaluationGate([{ summaries: [{ games: 100 }], evaluationConfig: { pairedSeats: false } }]).name, 'candidateGate');
    assert.strictEqual(evaluationGate([{ summaries: [{ games: 100 }], evaluationConfig: { pairedSeats: true } }]).name, 'mainAdoptionReview');
    assert.strictEqual(evaluationGate([{ summaries: [{ games: 300 }], evaluationConfig: { pairedSeats: true } }]).name, 'highConfidence');
    const unstable = evaluationGate([{
        summaries: [{ games: 300, exhausted: 1 }],
        evaluationConfig: { pairedSeats: true },
    }]);
    assert.strictEqual(unstable.name, 'runtimeUnstable');
    assert.strictEqual(unstable.mainAdoptionReady, false);
});

runTest('eval-rl-models write gate は短期評価artifactを明示なしで拒否する', () => {
    const shortResults = [{ summaries: [{ games: 20 }] }];
    assert.throws(() => assertEvaluationGateAllowsOutput(shortResults, {}), /smokeOnly/);
    assert.doesNotThrow(() => assertEvaluationGateAllowsOutput(shortResults, { allowSmoke: true }));
});

runTest('eval-rl-models evaluationGate はgames不明を smokeOnly と表示する', () => {
    const gate = evaluationGate([{ summaries: [{}] }]);
    assert.deepStrictEqual(gate, {
        minGames: null,
        smokeOnly: true,
        candidateReady: false,
        mainSampleReady: false,
        pairedSeats: false,
        exhaustedGames: 0,
        runtimeStable: true,
        mainAdoptionReady: false,
        highConfidence: false,
        name: 'smokeOnly',
    });
});

runTest('eval-rl-models は順位外の旧ファイル、公開途中の順位、再利用前のハッシュ不一致を拒否する', () => {
    const fs = require('fs');
    const { loadModel } = require('../scripts/eval-rl-vs-js.js');
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'rl-ranked-'));
    try {
        const base = path.join(dir, 'best_model');
        const model = base + '.top2.browser.json';
        const meta = base + '.top2.meta.json';
        const ranking = base + '.ranking.json';
        const spec = { id: 'test-top2', path: model };
        const args = parseArgs(['--games', '10', '--opponents', 'normal']);
        const first = { checkpointSha256: '1'.repeat(64) };
        const second = { checkpointSha256: '2'.repeat(64) };
        fs.writeFileSync(model, '{"candidate":2}');
        const browserSha256 = modelSha256(model);
        assert.deepStrictEqual(loadModel(model), { candidate: 2 });
        fs.writeFileSync(meta, JSON.stringify({ ...second, rank: 2, browserSha256 }));
        fs.writeFileSync(ranking, JSON.stringify([first, second]));
        const initial = evaluateModelSpecs([spec], args, options => {
            assert.deepStrictEqual(options.rlModelData, { candidate: 2 });
            return [entry('normal', 0.6)];
        });
        assert.strictEqual(initial[0].modelSha256, browserSha256);
        args.reuseResults = path.join(dir, 'results.json');
        fs.writeFileSync(args.reuseResults, JSON.stringify(initial));
        fs.writeFileSync(ranking, JSON.stringify([first]));
        assert.throws(() => evaluateModelSpecs([spec], args), /missing checkpoint rank 2/);
        fs.writeFileSync(ranking, JSON.stringify([second, first]));
        assert.throws(() => loadModel(model), /does not match rank 2/);
        fs.writeFileSync(ranking, JSON.stringify([first, second]));
        fs.writeFileSync(model, '{"candidate":3}');
        assert.throws(() => evaluateModelSpecs([spec], args), /does not match rank 2/);
        assert.strictEqual(fs.readFileSync(model, 'utf8'), '{"candidate":3}');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
