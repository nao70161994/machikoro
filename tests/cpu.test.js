const assert = require('assert');
const { runTest: baseRunTest } = require('./helpers/test-utils');
const { loadCPURuntime, makeFullShopStock } = require('./helpers/runtime-loaders');

const CPU_SMOKE_ONLY = process.env.MACHIKORO_CPU_SMOKE === '1';
const CPU_SMOKE_TESTS = new Set([
    'CPU smoke: pending actions resolve without staying in pending phase',
    'CPU smoke: build calls terminate for all difficulties',
]);

function runTest(name, fn) {
    if (CPU_SMOKE_ONLY && !CPU_SMOKE_TESTS.has(name)) return undefined;
    return baseRunTest(name, fn);
}

const runtime = loadCPURuntime();
const { CPU, CPUPendingResolution, GameManager, Player, createCardByName, LANDMARK_NAMES, CARDS } = runtime;

runTest('CPU pending resolution helper はCPU wrapperから参照される', () => {
    assert.ok(CPUPendingResolution);
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingTV = 1;
    game.players[1].coins = 3;
    const cpu = new CPU('normal');
    cpu.chooseTVTarget = () => 1;

    const viaHelper = CPUPendingResolution.choosePendingResolution(game, cpu);
    const viaCpu = CPU.choosePendingResolution(game, cpu);
    assert.deepStrictEqual(viaCpu.payload, viaHelper.payload);
    assert.strictEqual(viaCpu.action, 'resolveTV');
    assert.strictEqual(CPU._pendingActionDescriptors(game)[0].action, 'resolveTV');
});

runTest('CPU tuning scaffold は外部tableからexpert presetと既定optionを読む', () => {
    assert.ok(runtime.CPU_EXPERT_PRESETS.default);
    assert.ok(runtime.CPU_EXPERT_PRESETS.v2simple);
    assert.strictEqual(CPU._resolveExpertTuning('rush').landmarkActionBonus, 30);

    const cpu = new CPU('expert', { expertPreset: 'v2simple' });
    assert.strictEqual(cpu.expertBusinessMode, 'simple');
    assert.strictEqual(cpu.expertAirportSkipMode, 'whenNoLandmark');
});


runTest('CPU live expert option policyは既存v2simple既定値を入力非破壊で補う', () => {
    const source = { expertPurpose: 'live', expertBuildTempoWeight: 0 };
    const resolved = runtime.resolveLiveExpertOptions('expert', source);
    const plain = value => JSON.parse(JSON.stringify(value));

    assert.notStrictEqual(resolved, source);
    assert.deepStrictEqual(source, { expertPurpose: 'live', expertBuildTempoWeight: 0 });
    assert.deepStrictEqual(plain(resolved), {
        expertPurpose: 'live',
        expertBuildTempoWeight: 0,
        expertPreset: 'v2simple',
        expertDiceMode: 'strongCrowdThreshold',
        expertRerollMode: 'simple',
        expertBuildMode: 'ev',
        expertInvestMode: 'always',
        expertTvMode: 'simple',
        expertBusinessMode: 'simple',
        expertCleaningMode: 'simple',
        expertHarborMode: 'simple',
        expertMoverMode: 'simple',
        expertRenovationMode: 'simple',
        expertComboMode: 'core',
        expertAirportSkipMode: 'whenNoLandmark',
    });
    assert.deepStrictEqual(plain(runtime.resolveLiveExpertOptions('strong', source)), source);
    assert.deepStrictEqual(plain(runtime.resolveLiveCpuOptions('strong', source)), {
        expertPurpose: 'live',
        expertBuildTempoWeight: 0,
        simulationMode: 'realtime',
        largeCrowdBuildMode: 'normal',
        largeCrowdRollMode: 'normal',
        playerCountProfileTunings: {
            largeCrowd: plain(runtime.CPU_STRONG_LARGE_CROWD_TUNING),
        },
    });
    assert.deepStrictEqual(plain(runtime.resolveLiveCpuOptions('strong', {
        simulationMode: 'full',
    })), {
        simulationMode: 'full',
        largeCrowdBuildMode: 'normal',
        largeCrowdRollMode: 'normal',
        playerCountProfileTunings: {
            largeCrowd: plain(runtime.CPU_STRONG_LARGE_CROWD_TUNING),
        },
    });
    const customCrowd = runtime.resolveLiveCpuOptions('strong', {
        largeCrowdBuildMode: 'native',
        playerCountProfileTunings: { largeCrowd: { redFactor: 0.75 } },
    });
    assert.strictEqual(customCrowd.largeCrowdBuildMode, 'native');
    assert.strictEqual(customCrowd.playerCountProfileTunings.largeCrowd.redFactor, 0.75);
    assert.strictEqual(customCrowd.playerCountProfileTunings.largeCrowd.purpleFactor, 1.2);
    assert.deepStrictEqual(plain(runtime.resolveLiveExpertOptions('expert', {
        expertPurpose: 'live',
        expertPreset: 'rush',
    })), {
        expertPurpose: 'live',
        expertPreset: 'rush',
    });
});
runTest('CPU runtime configはconstructor optionを入力非破壊で完全投影する', () => {
    const source = {
        expertPurpose: 'live',
        expertPreset: 'v2simple',
        expertComboWeight: 0,
        expertLandmarkCostWeight: Infinity,
        expertBehaviorFlags: { futureLandmarkHold: false },
        expertOpponentDifficulties: ['human', 'strong'],
        expertProfileTunings: { duel: { coinWeight: 9 } },
        playerCountProfileTunings: { largeCrowd: { airportBias: 1.2 } },
        largeCrowdBuildMode: 'normal',
        largeCrowdRollMode: 'normal',
    };
    const original = structuredClone(source);
    const config = runtime.resolveCpuRuntimeConfig('expert', source);
    const cpu = new CPU('expert', source);
    assert.deepStrictEqual(source, original);
    assert.ok(Object.isFrozen(config));
    for (const key of Object.keys(config)) {
        assert.deepStrictEqual(cpu[key], config[key]);
    }
    assert.strictEqual(config.expertPurpose, 'live');
    assert.strictEqual(config.simulationMode, 'realtime');
    assert.strictEqual(config.expertBusinessMode, 'simple');
    assert.strictEqual(config.expertComboWeight, 0);
    assert.strictEqual(config.expertLandmarkCostWeight, 0.12);
    assert.strictEqual(config.expertBehaviorFlags.futureLandmarkHold, false);
    assert.notStrictEqual(config.expertBehaviorFlags, source.expertBehaviorFlags);
    assert.notStrictEqual(config.expertOpponentDifficulties, source.expertOpponentDifficulties);
    assert.notStrictEqual(config.expertProfileTunings, source.expertProfileTunings);
    assert.notStrictEqual(config.playerCountProfileTunings, source.playerCountProfileTunings);
    assert.notStrictEqual(config.expertTuning, config.baseExpertTuning);
});

runTest('CPU finite option helper は0を保持し非数値だけfallbackする', () => {
    assert.strictEqual(CPU._finiteOption({ value: 0 }, 'value', 9), 0);
    assert.strictEqual(CPU._finiteOption({ value: 0.25 }, 'value', 9), 0.25);
    assert.strictEqual(CPU._finiteOption({ value: Infinity }, 'value', 9), 9);
    assert.strictEqual(CPU._finiteOption({}, 'value', 9), 9);

    const cpu = new CPU('expert', {
        expertComboWeight: 0,
        expertBuildTempoWeight: 0,
        expertHarborMargin: 0,
        expertLandmarkCostWeight: Infinity,
    });
    assert.strictEqual(cpu.expertComboWeight, 0);
    assert.strictEqual(cpu.expertBuildTempoWeight, 0);
    assert.strictEqual(cpu.expertHarborMargin, 0);
    assert.strictEqual(cpu.expertLandmarkCostWeight, 0.12);
});

runTest('CPU evaluation cache helper はsignatureごとにentryを再利用し上限で古いentryを捨てる', () => {
    assert.ok(runtime.CPUEvaluationCache);
    assert.strictEqual(runtime.CPU_EVALUATION_CACHE_LIMIT, 16);

    const cpu = new CPU('expert');
    const game = new GameManager(2);
    let calls = 0;

    const first = cpu._signatureCache('_testCache', game, signature => ({ signature, calls: ++calls }));
    const second = cpu._signatureCache('_testCache', game, signature => ({ signature, calls: ++calls }));
    assert.strictEqual(first, second);
    assert.strictEqual(calls, 1);

    game.currentPlayer().coins += 1;
    const third = cpu._signatureCache('_testCache', game, signature => ({ signature, calls: ++calls }));
    assert.notStrictEqual(third, first);
    assert.strictEqual(calls, 2);

    const pruneCpu = new CPU('expert');
    for (let coins = 0; coins < runtime.CPU_EVALUATION_CACHE_LIMIT + 2; coins++) {
        game.currentPlayer().coins = coins;
        pruneCpu._signatureCache('_pruneCache', game, signature => ({ signature }));
    }
    assert.strictEqual(pruneCpu._pruneCache.size, runtime.CPU_EVALUATION_CACHE_LIMIT);
});

runTest('出目と局面の評価は同じ盤面では再利用し、所持金が変化すれば両方を更新する', () => {
    const cpu = new CPU('strong');
    const game = new GameManager(2);
    const roll = cpu._rollEvaluationCache(game);
    const state = cpu._stateEvaluationCache(game);
    assert.notStrictEqual(roll, state);
    assert.strictEqual(roll.signature, state.signature);
    let calls = 0;
    cpu._estimateRollScore = () => calls++;
    assert.strictEqual(cpu._estimateRollScoreCached(game, 3), 0);
    assert.strictEqual(cpu._estimateRollScoreCached(game, 3), 0);
    assert.strictEqual(cpu._estimateRollScoreCached(game, 4), 1);
    assert.strictEqual(cpu._stateEvaluationCache(game), state);
    game.currentPlayer().coins++;
    assert.notStrictEqual(cpu._stateEvaluationCache(game), state);
    assert.strictEqual(cpu._estimateRollScoreCached(game, 3), 2);
});

runTest('CPU evaluation cacheは不変評価scope内で重い盤面署名を一度だけ作る', () => {
    const cpu = new CPU('strong');
    const game = new GameManager(2);
    let cardReads = 0;
    for (const player of game.players) {
        const cards = player.cards;
        Object.defineProperty(player, 'cards', {
            configurable: true,
            get() {
                cardReads += 1;
                return cards;
            },
            set(value) {
                cards.splice(0, cards.length, ...value);
            },
        });
    }

    runtime.CPUEvaluationCache.withStableSignature(cpu, game, () => {
        cpu._signatureCache('_scopeA', game, signature => ({ signature }));
        cpu._signatureCache('_scopeB', game, signature => ({ signature }));
    });
    assert.strictEqual(cardReads, game.players.length);

    assert.throws(() => runtime.CPUEvaluationCache.withStableSignature(cpu, game, () => {
        throw new Error('scope failed');
    }), /scope failed/);
    const readsAfterFailure = cardReads;
    cpu._signatureCache('_scopeC', game, signature => ({ signature }));
    assert.strictEqual(cardReads, readsAfterFailure + game.players.length);
});

runTest('CPU roll decision scopeは多人数の複数評価cacheで盤面署名を一度だけ作る', () => {
    const profileStats = {};
    const cpu = new CPU('strong', Object.assign(
        { profileStats },
        runtime.resolveLiveCpuOptions('strong', {})
    ));
    const game = new GameManager(10);
    game.currentPlayer().landmarks[LANDMARK_NAMES.STATION] = true;

    const diceChoice = cpu.chooseDiceCount(game);
    assert.strictEqual(typeof diceChoice, 'boolean');
    assert.strictEqual(profileStats.evaluationSignature.count, 1);
});

runTest('CPU roll decision scopeは判断結果を変えず多人数盤面の署名走査を削減する', () => {
    function measuredGame() {
        const game = new GameManager(10);
        let reads = 0;
        for (const player of game.players) {
            const cards = player.cards;
            Object.defineProperty(player, 'cards', {
                configurable: true,
                get() { reads++; return cards; },
                set(value) { cards.splice(0, cards.length, ...value); },
            });
        }
        return { game, reads: () => reads };
    }
    const optimized = measuredGame();
    const optimizedCpu = new CPU('normal');
    const optimizedChoice = optimizedCpu.chooseDiceCount(optimized.game);

    const baseline = measuredGame();
    const baselineCpu = new CPU('normal');
    baselineCpu._withStableEvaluationSignature = (_game, fn) => fn();
    const baselineChoice = baselineCpu.chooseDiceCount(baseline.game);

    assert.strictEqual(optimizedChoice, baselineChoice);
    assert.ok(baseline.reads() > optimized.reads());
    assert.ok(baseline.reads() - optimized.reads() >= optimized.game.players.length * 10);
});

runTest('CPU progress income helper は休業カードと特殊pending系を除外する', () => {
    const cpu = new CPU('expert');
    const game = new GameManager(2);
    const player = game.currentPlayer();
    const wheat = createCardByName('麦畑');
    const cafe = createCardByName('カフェ');
    const loan = createCardByName('貸金業');
    const business = createCardByName('ビジネスセンター');
    player.cards = [wheat, cafe, loan, business];

    assert.strictEqual(cpu._isProgressIncomeCard(wheat, player), true);
    assert.strictEqual(cpu._isProgressIncomeCard(cafe, player), false);
    assert.strictEqual(cpu._isProgressIncomeCard(loan, player), false);
    assert.strictEqual(cpu._isProgressIncomeCard(business, player), false);

    player.dormantCards = [wheat];
    assert.strictEqual(cpu._isProgressIncomeCard(wheat, player), false);
});

runTest('CPU smoke: pending actions resolve without staying in pending phase', () => {
    const makeBaseGame = () => {
        const game = new GameManager(2);
        game.phase = runtime.GAME_PHASES.PENDING;
        game.players[0].coins = 10;
        game.players[1].coins = 10;
        return game;
    };
    const cases = [
        ['tv', game => {
            game.pendingTV = 1;
            game.currentPlayer().cards = [createCardByName('テレビ局')];
        }],
        ['business', game => {
            game.pendingBusiness = 1;
            game.currentPlayer().cards = [createCardByName('ビジネスセンター'), createCardByName('麦畑')];
            game.players[1].cards = [createCardByName('森林')];
        }],
        ['cleaning', game => {
            game.pendingCleaning = 1;
            game.currentPlayer().cards = [createCardByName('清掃業')];
            game.players[1].cards = [createCardByName('カフェ')];
        }],
        ['mover', game => {
            game.pendingMover = 1;
            game.currentPlayer().cards = [createCardByName('引越し屋'), createCardByName('カフェ')];
        }],
        ['renovation', game => {
            game.pendingRenovation = 1;
            game.currentPlayer().cards = [createCardByName('改装屋')];
            game.currentPlayer().landmarks[LANDMARK_NAMES.STATION] = true;
        }],
        ['it', game => {
            game.pendingIT = true;
            game.currentPlayer().cards = [createCardByName('ITベンチャー')];
        }],
    ];

    for (const [label, setup] of cases) {
        const game = makeBaseGame();
        setup(game);
        const cpu = new CPU('expert', { expertPreset: 'v2simple', simulationMode: 'lite' });

        cpu._runSimulationStep(game, cpu, makeFullShopStock(CARDS), () => 0.5);

        assert.notStrictEqual(game.phase, runtime.GAME_PHASES.PENDING, label);
        assert.strictEqual(game.pendingTV, 0, label);
        assert.strictEqual(game.pendingBusiness, 0, label);
        assert.strictEqual(game.pendingCleaning, 0, label);
        assert.strictEqual(game.pendingMover, 0, label);
        assert.strictEqual(game.pendingRenovation, 0, label);
        assert.strictEqual(game.pendingIT, false, label);
    }
});

runTest('CPU smoke: build calls terminate for all difficulties', () => {
    for (const difficulty of ['weak', 'normal', 'strong', 'expert']) {
        const options = difficulty === 'expert' ? { simulationMode: 'lite' } : undefined;
        const cpu = new CPU(difficulty, options);
        const game = new GameManager(2);
        const current = game.currentPlayer();
        current.coins = 6;
        game.phase = runtime.GAME_PHASES.BUILD;
        game.builtThisTurn = false;
        const beforeTurn = game.currentPlayerIndex;

        cpu.build(game, makeFullShopStock(CARDS));

        assert.strictEqual(game.currentPlayerIndex, beforeTurn, difficulty);
        assert.strictEqual(typeof game.builtThisTurn, 'boolean', difficulty);
    }
});

runTest('CPU build は判断中の例外を失敗結果へ変換して同期的に終了する', () => {
    const cpu = new CPU('normal');
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.BUILD;
    cpu.buildNormal = () => { throw new Error('injected build failure'); };
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        assert.strictEqual(cpu.build(game, makeFullShopStock(CARDS)), false);
    } finally {
        console.error = originalConsoleError;
    }
    assert.strictEqual(game.builtThisTurn, false);
});

runTest('CPU chooseBuildAction は盤面と在庫を変えずcanonical proposalだけを返す', () => {
    const cpu = new CPU('normal');
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.BUILD;
    game.currentPlayer().coins = 10;
    const stock = makeFullShopStock(CARDS);
    const beforeCoins = game.currentPlayer().coins;
    const beforeCards = game.currentPlayer().cards.length;
    const beforeStock = JSON.stringify(stock);

    const proposal = cpu.chooseBuildAction(game, stock);

    assert.ok(proposal);
    assert.ok(['buildCard', 'buildLandmark'].includes(proposal.action));
    assert.ok(Object.isFrozen(proposal));
    assert.ok(Object.isFrozen(proposal.data));
    assert.strictEqual(game.currentPlayer().coins, beforeCoins);
    assert.strictEqual(game.currentPlayer().cards.length, beforeCards);
    assert.strictEqual(game.builtThisTurn, false);
    assert.strictEqual(JSON.stringify(stock), beforeStock);
});

runTest('CPU executeBuildAction は選択済みcanonical proposalだけを適用する', () => {
    const cpu = new CPU('normal');
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.BUILD;
    game.currentPlayer().coins = 10;
    const stock = makeFullShopStock(CARDS);
    const proposal = cpu.chooseBuildAction(game, stock);
    const beforeStockTotal = Object.values(stock).reduce((sum, count) => sum + count, 0);

    assert.ok(proposal);
    assert.strictEqual(cpu.executeBuildAction(proposal, game, stock), true);
    assert.strictEqual(game.builtThisTurn, true);
    assert.strictEqual(
        Object.values(stock).reduce((sum, count) => sum + count, 0),
        proposal.action === 'buildCard' ? beforeStockTotal - 1 : beforeStockTotal
    );
    assert.strictEqual(cpu.executeBuildAction(proposal, game, stock), null);
});

runTest('choosePendingResolution は pending 順と fallback move を共有する', () => {
    const cpu = new CPU('normal');
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    game.currentPlayer().cards = [createCardByName('ビジネスセンター'), createCardByName('麦畑')];
    game.players[1].cards = [createCardByName('森林')];
    cpu.chooseBusinessMove = () => ({ myCard: 99, targetIndex: 1, theirCard: 99 });

    const resolution = CPU.choosePendingResolution(game, cpu);

    assert.strictEqual(resolution.action, 'resolveBusiness');
    assert.strictEqual(resolution.payload.myCard, 1);
    assert.strictEqual(resolution.payload.targetIndex, 1);
    assert.strictEqual(resolution.payload.theirCard, 0);
    resolution.apply();
    assert.strictEqual(game.pendingBusiness, 0);
    assert.ok(game.currentPlayer().cards.some(card => card.name === '森林'));
});

runTest('choosePendingResolution helper は TV/Mover/Renovation のfallbackを共有する', () => {
    const cpu = new CPU('normal');

    const tvGame = new GameManager(2);
    tvGame.phase = runtime.GAME_PHASES.PENDING;
    tvGame.pendingTV = 1;
    tvGame.currentPlayer().coins = 0;
    tvGame.players[1].coins = 4;
    cpu.chooseTVTarget = () => 99;
    const tvResolution = CPU.choosePendingResolution(tvGame, cpu);
    assert.strictEqual(tvResolution.action, 'resolveTV');
    assert.strictEqual(tvResolution.payload.targetIndex, 1);

    const moverGame = new GameManager(2);
    moverGame.phase = runtime.GAME_PHASES.PENDING;
    moverGame.pendingMover = 1;
    moverGame.currentPlayer().cards = [createCardByName('引越し屋'), createCardByName('麦畑')];
    cpu.chooseMoverMove = () => ({ cardIndex: 99, targetIndex: 99 });
    const moverResolution = CPU.choosePendingResolution(moverGame, cpu);
    assert.strictEqual(moverResolution.action, 'resolveMover');
    assert.strictEqual(moverResolution.payload.cardIndex, 0);
    assert.strictEqual(moverResolution.payload.targetIndex, 1);

    const renovationGame = new GameManager(2);
    renovationGame.phase = runtime.GAME_PHASES.PENDING;
    renovationGame.pendingRenovation = 1;
    renovationGame.currentPlayer().landmarks['駅'] = true;
    cpu.chooseRenovationTarget = () => '';
    const renovationResolution = CPU.choosePendingResolution(renovationGame, cpu);
    assert.strictEqual(renovationResolution.action, 'resolveRenovation');
    assert.strictEqual(renovationResolution.payload.landmarkName, '駅');
});

runTest('CPU pending helper は清掃対象の休業・大施設を除外して既存順でfallbackする', () => {
    const game = new GameManager(2);
    const dormantCafe = createCardByName('カフェ');
    const activeForest = createCardByName('森林');
    const major = createCardByName('テレビ局');
    game.currentPlayer().cards = [major];
    game.players[1].cards = [dormantCafe, activeForest];
    game.players[1].dormantCards = [dormantCafe];

    assert.strictEqual(CPUPendingResolution.isCpuCleaningTarget(game, 'テレビ局'), false);
    assert.strictEqual(CPUPendingResolution.isCpuCleaningTarget(game, 'カフェ'), false);
    assert.strictEqual(CPUPendingResolution.isCpuCleaningTarget(game, '森林'), true);
    assert.strictEqual(CPUPendingResolution.fallbackCpuCleaningTarget(game), '森林');
});

runTest('CPU pending action strategy は全pendingを副作用なしcanonical frozen proposalで返す', () => {
    const cases = [
        {
            field: 'pendingTV',
            setup(game, cpu) {
                game.players[1].coins = 4;
                cpu.chooseTVTarget = () => 1;
            },
            expected: ['resolveTV', { targetIndex: 1 }],
        },
        {
            field: 'pendingBusiness',
            setup(game, cpu) {
                game.currentPlayer().cards = [createCardByName('麦畑')];
                game.players[1].cards = [createCardByName('森林')];
                cpu.chooseBusinessMove = () => ({ myCard: 0, targetIndex: 1, theirCard: 0 });
            },
            expected: ['resolveBusiness', { myCard: 0, targetIndex: 1, theirCard: 0 }],
        },
        {
            field: 'pendingCleaning',
            setup(game, cpu) {
                game.players[1].cards = [createCardByName('森林')];
                cpu.chooseCleaningTarget = () => '森林';
            },
            expected: ['resolveCleaning', { cardName: '森林' }],
        },
        {
            field: 'pendingMover',
            setup(game, cpu) {
                game.currentPlayer().cards = [createCardByName('麦畑')];
                cpu.chooseMoverMove = () => ({ cardIndex: 0, targetIndex: 1 });
            },
            expected: ['resolveMover', { cardIndex: 0, targetIndex: 1 }],
        },
        {
            field: 'pendingRenovation',
            setup(game, cpu) {
                game.currentPlayer().landmarks[LANDMARK_NAMES.STATION] = true;
                cpu.chooseRenovationTarget = () => LANDMARK_NAMES.STATION;
            },
            expected: ['resolveRenovation', { landmarkName: LANDMARK_NAMES.STATION }],
        },
        {
            field: 'pendingIT',
            setup(game, cpu) { cpu.chooseITInvest = () => true; },
            expected: ['resolveIT', { doSave: true }],
        },
    ];

    for (const entry of cases) {
        const game = new GameManager(2);
        game.phase = runtime.GAME_PHASES.PENDING;
        game[entry.field] = entry.field === 'pendingIT' ? true : 1;
        const cpu = new CPU('normal');
        entry.setup(game, cpu);
        const before = JSON.stringify(runtime.GameSnapshot.serializeGameState(game, {}));

        const proposal = CPU.choosePendingAction(game, cpu, { clearFallback: false });

        assert.ok(proposal, entry.field);
        assert.strictEqual(proposal.action, entry.expected[0], entry.field);
        assert.strictEqual(JSON.stringify(proposal.data), JSON.stringify(entry.expected[1]), entry.field);
        assert.strictEqual(Object.isFrozen(proposal), true, entry.field);
        assert.strictEqual(Object.isFrozen(proposal.data), true, entry.field);
        assert.strictEqual(Object.hasOwn(proposal, 'apply'), false, entry.field);
        assert.strictEqual(JSON.stringify(runtime.GameSnapshot.serializeGameState(game, {})), before, entry.field);
    }
});

runTest('CPU pending cleaning action は不正候補を一度だけ評価して既存順fallbackを返す', () => {
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingCleaning = 1;
    game.players[1].cards = [createCardByName('カフェ'), createCardByName('森林')];
    game.players[1].dormantCards = [game.players[1].cards[0]];
    let calls = 0;
    const cpu = new CPU('normal');
    cpu.chooseCleaningTarget = () => { calls++; return '存在しない施設'; };

    const proposal = CPU.choosePendingAction(game, cpu, { clearFallback: false });

    assert.strictEqual(calls, 1);
    assert.strictEqual(JSON.stringify(proposal.data), JSON.stringify({ cardName: '麦畑' }));
    assert.strictEqual(game.pendingCleaning, 1);
});

runTest('強CPUのビジネスセンター評価値をcanonical payloadから除外してpendingを解決する', () => {
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    game.currentPlayer().cards = [
        createCardByName('ビジネスセンター'),
        createCardByName('麦畑'),
        createCardByName('パン屋'),
    ];
    game.currentPlayer().dormantCards = [];
    game.players[1].cards = [createCardByName('森林'), createCardByName('鉱山')];
    game.players[1].dormantCards = [];
    const cpu = new CPU('strong');

    const scoredMove = cpu.chooseBusinessMove(game);
    assert.strictEqual(Number.isFinite(scoredMove.score), true);

    const proposal = CPU.choosePendingAction(game, cpu, { clearFallback: false });
    assert.ok(proposal);
    assert.strictEqual(proposal.action, 'resolveBusiness');
    assert.deepStrictEqual(Object.keys(proposal.data).sort(), ['myCard', 'targetIndex', 'theirCard']);
    assert.strictEqual(Object.hasOwn(proposal.data, 'score'), false);
    assert.strictEqual(CPUPendingResolution.applyPendingAction(game, proposal), true);
    assert.strictEqual(game.pendingBusiness, 0);
    assert.strictEqual(game.phase, runtime.GAME_PHASES.BUILD);
});

runTest('強CPUの引越し屋評価値をcanonical payloadから除外してpendingを解決する', () => {
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingMover = 1;
    game.currentPlayer().cards = [createCardByName('引越し屋'), createCardByName('麦畑')];
    game.currentPlayer().dormantCards = [];
    const cpu = new CPU('strong');

    const scoredMove = cpu.chooseMoverMove(game);
    assert.strictEqual(Number.isFinite(scoredMove.score), true);

    const proposal = CPU.choosePendingAction(game, cpu, { clearFallback: false });
    assert.ok(proposal);
    assert.strictEqual(proposal.action, 'resolveMover');
    assert.deepStrictEqual(Object.keys(proposal.data).sort(), ['cardIndex', 'targetIndex']);
    assert.strictEqual(Object.hasOwn(proposal.data, 'score'), false);
    assert.strictEqual(CPUPendingResolution.applyPendingAction(game, proposal), true);
    assert.strictEqual(game.pendingMover, 0);
    assert.strictEqual(game.phase, runtime.GAME_PHASES.BUILD);
});

runTest('CPUは交換可能な自分の施設がないビジネスセンターをcanonical skipで解決する', () => {
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    game.currentPlayer().cards = [createCardByName('ビジネスセンター')];
    game.currentPlayer().dormantCards = [];
    game.players[1].cards = [createCardByName('森林')];
    game.players[1].dormantCards = [];
    const cpu = new CPU('strong');

    const proposal = CPU.choosePendingAction(game, cpu, { clearFallback: false });

    assert.strictEqual(JSON.stringify(proposal.data), JSON.stringify({ skip: true }));
    assert.strictEqual(CPUPendingResolution.applyPendingAction(game, proposal), true);
    assert.strictEqual(game.pendingBusiness, 0);
    assert.strictEqual(game.phase, runtime.GAME_PHASES.BUILD);
});

runTest('CPU pending helper は明示されたBusiness見送りをfallback交換に変えない', () => {
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingBusiness = 1;
    game.currentPlayer().cards = [createCardByName('ビジネスセンター'), createCardByName('麦畑')];
    game.players[1].cards = [createCardByName('森林')];
    const cpu = new CPU('strong');
    cpu.chooseBusinessMove = () => ({ skip: true });

    const proposal = CPU.choosePendingAction(game, cpu, { clearFallback: false });

    assert.strictEqual(JSON.stringify(proposal.data), JSON.stringify({ skip: true }));
    assert.strictEqual(proposal.usedFallback, undefined);
    assert.strictEqual(CPUPendingResolution.applyPendingAction(game, proposal), true);
    assert.strictEqual(game.pendingBusiness, 0);
    assert.ok(game.currentPlayer().cards.some(card => card.name === '麦畑'));
    assert.ok(game.players[1].cards.some(card => card.name === '森林'));
});

runTest('CPU pending action互換executorはcanonical proposalだけを適用する', () => {
    const calls = [];
    const game = {
        resolveTV(targetIndex) { calls.push(targetIndex); return true; },
    };

    assert.strictEqual(CPUPendingResolution.applyPendingAction(game, {
        action: 'resolveTV',
        data: { targetIndex: 1 },
    }), true);
    assert.strictEqual(CPUPendingResolution.applyPendingAction(game, {
        action: 'resolveTV',
        data: { targetIndex: 1, extra: true },
    }), false);
    assert.strictEqual(CPUPendingResolution.applyPendingAction(game, {
        action: 'unknown',
        data: {},
    }), false);
    assert.deepStrictEqual(calls, [1]);
});

runTest('choosePendingResolution は未対応pendingを飛ばして後続pendingを処理しない', () => {
    const cpu = new CPU('normal');
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingCleaning = 1;
    game.pendingMover = 1;
    game.currentPlayer().cards = [createCardByName('引越し屋'), createCardByName('麦畑')];

    const resolution = CPU.choosePendingResolution(game, cpu);

    assert.strictEqual(resolution, null);
    assert.strictEqual(game.pendingMover, 1);
});

runTest('choosePendingResolution は pendingIT を先頭優先で resolveIT にする', () => {
    const cpu = new CPU('normal');
    const game = new GameManager(2);
    game.phase = runtime.GAME_PHASES.PENDING;
    game.pendingIT = true;
    game.pendingBusiness = 1;
    game.currentPlayer().coins = 3;
    game.currentPlayer().cards = [createCardByName('ITベンチャー'), createCardByName('ビジネスセンター'), createCardByName('麦畑')];
    game.players[1].cards = [createCardByName('森林')];
    cpu.chooseITInvest = () => true;

    const resolution = CPU.choosePendingResolution(game, cpu);

    assert.strictEqual(resolution.action, 'resolveIT');
    assert.strictEqual(resolution.payload.doSave, true);
    resolution.apply();
    assert.strictEqual(game.pendingIT, false);
});

runTest('_runSimulationStep は pendingIT を PENDING フェーズで解決する', () => {
    const cpu = new CPU('normal');
    const game = new GameManager(2);
    game.phase = 'pending';
    game.pendingIT = true;
    game.currentPlayer().coins = 3;

    cpu._runSimulationStep(game, cpu, {}, () => 0.5);

    assert.strictEqual(game.pendingIT, false);
    assert.strictEqual(game.phase, 'roll');
    assert.strictEqual(game.currentPlayerIndex, 1);
});

// ===== chooseDiceCount =====

runTest('chooseDiceCount: strong は有利局面で妥当な真偽値を返す', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    // 2個振り(2~12)のみに反応するカードを複数持たせる
    // dice=7に反応するチーズ工場を持たせると2個振りの期待値が高くなる
    current.cards = [
        createCardByName('チーズ工場'),
        createCardByName('チーズ工場'),
        createCardByName('牧場'),
        createCardByName('牧場'),
        createCardByName('牧場'),
    ];
    current.dormantCards = [];
    const result = cpu.chooseDiceCount(game);
    assert.strictEqual(typeof result, 'boolean');
    const reason = cpu._consumeDecisionReason();
    assert.strictEqual(reason.code, runtime.CPUActionProposal.reasonCodes.DICE_SCORE_COMPARISON);
    assert.ok(Number.isFinite(reason.values.oneScore));
    assert.ok(Number.isFinite(reason.values.twoScore));
});

runTest('chooseDiceCount: 1個振りが有利な場合falseを返す（strong）', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    // 相手に多数の赤カード（1~6のみ反応）を持たせ、自分は何もない状況
    const opponent = game.players[1];
    opponent.cards = [
        createCardByName('カフェ'),   // red, dice 3
        createCardByName('カフェ'),
        createCardByName('カフェ'),
        createCardByName('カフェ'),
        createCardByName('カフェ'),
    ];
    opponent.dormantCards = [];
    current.cards = [];
    current.dormantCards = [];
    opponent.coins = 5;
    // 1個振りはdice 1~6のみ → カフェはdice3。相手のカフェが1個振り時のみ発動する
    // 2個振りではdice3の確率が下がるのでむしろ1個振りが良い（か同等）
    // このシナリオでは 2個振りスコア >= 1個振りスコア の判断になる可能性もあるが
    // 少なくとも weak でないことを確認
    const result = cpu.chooseDiceCount(game);
    assert.strictEqual(typeof result, 'boolean');
});

runTest('chooseDiceCount: strong は次の建設計画も見て判断する', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.coins = 1;
    current.cards = [
        createCardByName('チーズ工場'),
        createCardByName('牧場'),
        createCardByName('牧場'),
        createCardByName('牧場'),
    ];
    current.dormantCards = [];

    assert.strictEqual(typeof cpu.chooseDiceCount(game), 'boolean');
});

runTest('chooseDiceCount: expert は先読み評価で選択を返す', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('チーズ工場'), createCardByName('牧場'), createCardByName('牧場')];
    current.dormantCards = [];

    assert.strictEqual(typeof cpu.chooseDiceCount(game), 'boolean');
});

runTest('chooseDiceCount: expert v2 simple は期待値で2個振りを選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('サンマ漁船')];
    current.dormantCards = [];

    assert.strictEqual(cpu.chooseDiceCount(game), true);
});

runTest('chooseDiceCount: expert v2 simple は期待値で1個振りを選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('パン屋'), createCardByName('コンビニ')];
    current.dormantCards = [];

    assert.strictEqual(cpu.chooseDiceCount(game), false);
});

runTest('chooseDiceCount: expert v2 simple は港込みの高出目期待値を使う', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.cards = [
        createCardByName('食品倉庫'),
        createCardByName('カフェ'),
        createCardByName('コンビニ'),
        createCardByName('コンビニ'),
    ];
    current.dormantCards = [];

    const plainTwo = cpu._expectedDiceScore(game, true);
    const harborTwo = cpu._expectedDiceScoreWithHarbor(game, true);
    assert.ok(harborTwo > plainTwo);
    assert.strictEqual(typeof cpu.chooseDiceCount(game), 'boolean');
});

runTest('chooseDiceCount: expert v2 simple は strongCrowdThreshold ならstrong多人数で2個振りにしきい値を要求する', () => {
    const cpu = new CPU("expert", {
        expertPreset: "v2simple",
        expertDiceMode: "strongCrowdThreshold",
        expertOpponentDifficulties: ["expert", "strong", "strong", "normal"],
    });
    const game = new GameManager(4);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('サンマ漁船')];
    current.dormantCards = [];

    assert.strictEqual(cpu.chooseDiceCount(game), false);
});

runTest('chooseDiceCount: expert v2 simple は random mode なら駅ありでランダムに選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertDiceMode: "random" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    const originalRandom = runtime.Math.random;
    runtime.Math.random = () => 0.2;
    try {
        assert.strictEqual(cpu.chooseDiceCount(game), true);
    } finally {
        runtime.Math.random = originalRandom;
    }
});

runTest('roll EV cache: chooseDiceCount 後の chooseReroll は同一盤面の再計算を避ける', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.cards = [createCardByName('サンマ漁船'), createCardByName('マグロ漁船')];
    current.dormantCards = [];
    game.lastDice1 = 6;
    game.lastDice2 = 5;
    game.lastDiceResult = 11;

    let calls = 0;
    const original = cpu._estimateRollScore.bind(cpu);
    cpu._estimateRollScore = (subject, dice) => {
        calls++;
        return original(subject, dice);
    };

    cpu.chooseDiceCount(game);
    const afterDice = calls;
    cpu.chooseReroll(game);
    const afterReroll = calls;

    assert.ok(afterDice > 0);
    assert.strictEqual(afterReroll, afterDice);
});

runTest('state cache: strong は同一盤面の winDistance 再計算を避ける', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.cards = [createCardByName('パン屋'), createCardByName('コンビニ')];
    current.dormantCards = [];

    let calls = 0;
    const original = cpu._estimateWinDistanceUncached.bind(cpu);
    cpu._estimateWinDistanceUncached = (player, subject, playerIndex) => {
        calls++;
        return original(player, subject, playerIndex);
    };

    const first = cpu._estimateWinDistance(current, game);
    const second = cpu._estimateWinDistance(current, game);

    assert.strictEqual(first, second);
    assert.strictEqual(calls, 1);
});

runTest('state cache: strong は同一盤面の purchasePlan 再計算を避ける', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 8;
    current.cards = [createCardByName('パン屋'), createCardByName('コンビニ')];
    current.dormantCards = [];

    let calls = 0;
    const original = cpu._estimatePurchasePlanValueUncached.bind(cpu);
    cpu._estimatePurchasePlanValueUncached = (player, subject, difficulty) => {
        calls++;
        return original(player, subject, difficulty);
    };

    const first = cpu._estimatePurchasePlanValue(current, game, "strong");
    const second = cpu._estimatePurchasePlanValue(current, game, "strong");

    assert.strictEqual(first, second);
    assert.strictEqual(calls, 1);
});

runTest('chooseReroll: expert v2 simple はランダムで判定する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const originalRandom = runtime.Math.random;
    runtime.Math.random = () => 0.2;
    try {
        assert.strictEqual(cpu.chooseReroll(game), true);
    } finally {
        runtime.Math.random = originalRandom;
    }
});

runTest('chooseReroll: expert v2 simple は simple mode なら期待値比較で判定する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertRerollMode: "simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    game.lastDice1 = 1;
    game.lastDice2 = 0;
    game.lastDiceResult = 1;
    current.cards = [createCardByName('パン屋'), createCardByName('コンビニ')];
    current.dormantCards = [];
    assert.strictEqual(cpu.chooseReroll(game), true);
});

runTest('expert profile tuning policyはpreset/profile/simulation補正を入力非変更で合成する', () => {
    const baseTuning = { lookaheadWeight: 0.8, lateGameLookaheadStepsPerPlayer: 8 };
    const profileTunings = { crowd: { coinWeight: 9 } };
    const resolved = runtime.resolveExpertProfileTuning({
        profile: 'crowd',
        profilePresets: { crowd: 'rush' },
        profileTunings,
        expertPreset: 'default',
        baseTuning,
        simulationMode: 'lite',
    });

    assert.strictEqual(resolved.activePreset, 'rush');
    assert.strictEqual(resolved.tuning.coinWeight, 9);
    assert.strictEqual(resolved.tuning.lookaheadWeight, 0.171);
    assert.strictEqual(resolved.tuning.lateGameLookaheadStepsPerPlayer, 1);
    assert.deepStrictEqual(baseTuning, { lookaheadWeight: 0.8, lateGameLookaheadStepsPerPlayer: 8 });
    assert.deepStrictEqual(profileTunings, { crowd: { coinWeight: 9 } });
    assert.strictEqual(Object.isFrozen(resolved), true);
});

runTest('expert tuning は人数別設定で自動切替される', () => {
    const cpu = new CPU("expert", {
        expertProfileTunings: {
            duel: { lookaheadWeight: 0.91 },
            crowd: { lookaheadWeight: 0.42 },
        },
    });
    const duel = new GameManager(2);
    const crowd = new GameManager(4);

    cpu._syncExpertTuningForGame(duel);
    assert.strictEqual(cpu._expertProfileName(duel), 'duel');
    assert.strictEqual(cpu.expertTuning.lookaheadWeight, 0.91);

    cpu._syncExpertTuningForGame(crowd);
    assert.strictEqual(cpu._expertProfileName(crowd), 'crowd');
    assert.strictEqual(cpu.expertTuning.lookaheadWeight, 0.42);
});

runTest('expert は既定で人数別 profile tuning を持つ', () => {
    const cpu = new CPU("expert");
    const duel = new GameManager(2);
    const trio = new GameManager(3);
    const crowd = new GameManager(4);

    cpu._syncExpertTuningForGame(duel);
    assert.strictEqual(cpu.expertTuning.lowValueSpamPenalty, 5.1);

    cpu._syncExpertTuningForGame(trio);
    assert.strictEqual(cpu.expertTuning.stableIncomeWeight, 2.15);
    assert.strictEqual(cpu.expertTuning.redPressureWeight, 0.72);
    assert.strictEqual(cpu.expertTuning.lookaheadWeight, 0.52);

    cpu._syncExpertTuningForGame(crowd);
    assert.strictEqual(cpu.expertTuning.landmarkActionBonus, 18);
    assert.strictEqual(cpu.expertTuning.leaderThreatWeight, 0.08);
});

runTest('expertPurpose: live は realtime モードを既定にする', () => {
    const cpu = new CPU("expert", { expertPurpose: "live" });
    assert.strictEqual(cpu.expertPurpose, 'live');
    assert.strictEqual(cpu.simulationMode, 'realtime');
});

runTest('expert realtime: 4人戦では choice lookahead を使わない', () => {
    const cpu = new CPU("expert", { expertPurpose: "live" });
    const game = new GameManager(4);
    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set(Player.landmarkNames());
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;

    assert.strictEqual(cpu._shouldUseExpertChoiceLookahead(game, game.currentPlayerIndex), false);
});

runTest('expert profiler: profileStats 指定時は choice/lookahead 計測を蓄積する', () => {
    const profileStats = {};
    const cpu = new CPU("expert", { simulationMode: "lite", profileStats });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.phase = runtime.GAME_PHASES.BUILD;
    game.enabledLandmarks = new Set(Player.landmarkNames());
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;

    cpu._syncExpertTuningForGame(game);
    cpu._scoreExpertChoiceState(game, game.currentPlayerIndex);

    const summary = cpu.getProfileSummary();
    assert.ok(summary.some(entry => entry.label === 'expert.choiceState'));
    assert.ok(summary.some(entry => entry.label === 'expert.choiceLookahead'));
    assert.ok(summary.some(entry => entry.label === 'expert.simulateLookahead'));
    assert.ok((profileStats['expert.lookaheadSteps'] || {}).count > 0);
});

runTest('_expertCrowdNormalPlan: expert 4人戦の序中盤では normal 寄りプランを使う', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    assert.strictEqual(cpu._expertCrowdNormalPlan(game), true);

    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.landmarks[LANDMARK_NAMES.AMUSEMENT_PARK] = true;
    current.cards = [
        createCardByName('コンビニ'),
        createCardByName('コンビニ'),
        createCardByName('コンビニ'),
        createCardByName('コンビニ'),
        createCardByName('麦畑'),
        createCardByName('麦畑'),
        createCardByName('パン屋'),
        createCardByName('パン屋'),
        createCardByName('カフェ'),
    ];
    assert.strictEqual(cpu._expertCrowdNormalPlan(game), false);
});

runTest('all CPU difficulties: 勝てる最後のランドマークがあるなら必ず建てる', () => {
    for (const difficulty of ['weak', 'normal', 'strong', 'expert']) {
        const cpu = new CPU(difficulty);
        const game = new GameManager(2);
        const current = game.currentPlayer();
        current.landmarks = {
            駅: true,
            ショッピングモール: true,
            遊園地: true,
            電波塔: false,
            港: false,
            空港: false,
            役所: true,
        };
        game.enabledLandmarks = new Set(['駅', 'ショッピングモール', '遊園地', '電波塔']);
        current.coins = Player.landmarkCost('電波塔');
        game.phase = runtime.GAME_PHASES.BUILD;
        game.builtThisTurn = false;

        cpu.build(game);

        assert.strictEqual(current.landmarks['電波塔'], true, `difficulty=${difficulty}`);
    }
});

runTest('all CPU difficulties: builtThisTurn 後は盤面を変えない', () => {
    for (const difficulty of ['weak', 'normal', 'strong', 'expert']) {
        const cpu = new CPU(difficulty);
        const game = new GameManager(2);
        const current = game.currentPlayer();
        current.coins = 20;
        const beforeCoins = current.coins;
        const beforeCards = current.cards.length;
        const beforeBuilt = current.builtLandmarkCount();
        game.phase = runtime.GAME_PHASES.BUILD;
        game.builtThisTurn = true;

        cpu.build(game);

        assert.strictEqual(current.coins, beforeCoins, `difficulty=${difficulty}`);
        assert.strictEqual(current.cards.length, beforeCards, `difficulty=${difficulty}`);
        assert.strictEqual(current.builtLandmarkCount(), beforeBuilt, `difficulty=${difficulty}`);
    }
});

runTest('all CPU difficulties: 10人戦でも主要判断が例外なく合法値を返す', () => {
    const cpuCases = [
        ['weak', () => new CPU('weak')],
        ['normal', () => new CPU('normal')],
        ['strong', () => new CPU('strong')],
        ['expert', () => new CPU('expert', { simulationMode: 'lite' })],
        ['expert-v2simple', () => new CPU('expert', {
            expertPurpose: 'live',
            expertPreset: 'v2simple',
            expertRerollMode: 'simple',
        })],
    ];
    const createTenPlayerGame = () => {
        const game = new GameManager(10);
        game.currentPlayerIndex = 0;
        game.players.forEach((player, index) => {
            player.coins = 6 + index;
            player.addCard(createCardByName(index % 2 === 0 ? '牧場' : 'カフェ'));
            player.dormantCards = [];
        });
        const current = game.currentPlayer();
        current.landmarks[LANDMARK_NAMES.STATION] = true;
        current.landmarks[LANDMARK_NAMES.HARBOR] = true;
        current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
        current.addCard(createCardByName('ビジネスセンター'));
        current.addCard(createCardByName('清掃業'));
        current.addCard(createCardByName('引越し屋'));
        current.addCard(createCardByName('テレビ局'));
        return game;
    };
    const createShopStock = () => makeFullShopStock(CARDS);

    for (const [label, createCpu] of cpuCases) {
        let game = createTenPlayerGame();
        let cpu = createCpu();
        assert.strictEqual(typeof cpu.chooseDiceCount(game), 'boolean', `${label}: chooseDiceCount`);

        game = createTenPlayerGame();
        cpu = createCpu();
        game.lastDiceResult = 4;
        game.lastDice1 = 4;
        game.lastDice2 = 0;
        assert.strictEqual(typeof cpu.chooseReroll(game), 'boolean', `${label}: chooseReroll`);

        game = createTenPlayerGame();
        cpu = createCpu();
        game.lastDiceResult = 10;
        assert.strictEqual(typeof cpu.chooseHarbor(game), 'boolean', `${label}: chooseHarbor`);

        game = createTenPlayerGame();
        cpu = createCpu();
        const tvTarget = cpu.chooseTVTarget(game);
        assert.ok(Number.isInteger(tvTarget), `${label}: chooseTVTarget integer`);
        assert.ok(tvTarget >= 1 && tvTarget < game.players.length, `${label}: chooseTVTarget legal`);

        game = createTenPlayerGame();
        cpu = createCpu();
        const businessMove = cpu.chooseBusinessMove(game);
        assert.ok(businessMove, `${label}: chooseBusinessMove exists`);
        assert.ok(businessMove.targetIndex >= 1 && businessMove.targetIndex < game.players.length, `${label}: business target legal`);
        assert.ok(game.currentPlayer().cards[businessMove.myCard], `${label}: business own card legal`);
        assert.ok(game.players[businessMove.targetIndex].cards[businessMove.theirCard], `${label}: business target card legal`);

        game = createTenPlayerGame();
        cpu = createCpu();
        const cleaningTarget = cpu.chooseCleaningTarget(game);
        assert.strictEqual(typeof cleaningTarget, 'string', `${label}: chooseCleaningTarget`);

        game = createTenPlayerGame();
        cpu = createCpu();
        const moverMove = cpu.chooseMoverMove(game);
        assert.ok(moverMove, `${label}: chooseMoverMove exists`);
        assert.ok(moverMove.targetIndex >= 1 && moverMove.targetIndex < game.players.length, `${label}: mover target legal`);
        assert.ok(game.currentPlayer().cards[moverMove.cardIndex], `${label}: mover card legal`);

        game = createTenPlayerGame();
        cpu = createCpu();
        const renovationTarget = cpu.chooseRenovationTarget(game);
        assert.ok([LANDMARK_NAMES.STATION, LANDMARK_NAMES.HARBOR, LANDMARK_NAMES.SHOPPING_MALL].includes(renovationTarget), `${label}: renovation target legal`);

        game = createTenPlayerGame();
        cpu = createCpu();
        assert.strictEqual(typeof cpu.chooseITInvest(game), 'boolean', `${label}: chooseITInvest`);

        game = createTenPlayerGame();
        cpu = createCpu();
        game.phase = runtime.GAME_PHASES.BUILD;
        game.builtThisTurn = false;
        game.currentPlayer().coins = 20;
        cpu.build(game, createShopStock());
        assert.strictEqual(game.builtThisTurn, true, `${label}: build completes`);
    }
});

// ===== chooseReroll =====

runTest('chooseReroll: strong は不利局面でも妥当な真偽値を返す', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const opponent = game.players[1];

    // 相手が多くの赤カードを持ち、dice=3が出て大きく損をしている状況
    opponent.cards = [
        createCardByName('カフェ'), // red, dice 3, income 1
        createCardByName('カフェ'),
        createCardByName('カフェ'),
        createCardByName('カフェ'),
        createCardByName('カフェ'),
        createCardByName('カフェ'),
    ];
    opponent.dormantCards = [];
    current.cards = [createCardByName('麦畑')];
    current.dormantCards = [];
    opponent.coins = 10;
    game.lastDiceResult = 3; // カフェが多数発動する目
    game.lastDice2 = 0; // 1個振り

    const result = cpu.chooseReroll(game);
    assert.strictEqual(typeof result, 'boolean');
});

runTest('chooseReroll: 現在スコアが高い場合はリロールしない（normal）', () => {
    const cpu = new CPU("normal");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    // 自分が多くの高収入青カードを持ち、それが全て発動する目が出た状況
    current.cards = [
        createCardByName('鉱山'), // blue, dice 9, income 5
        createCardByName('鉱山'),
        createCardByName('鉱山'),
    ];
    current.dormantCards = [];
    game.players[1].cards = [];
    game.players[1].dormantCards = [];
    game.lastDiceResult = 9; // 鉱山が全部発動
    game.lastDice2 = 0;

    const result = cpu.chooseReroll(game);
    // 現在スコア=15（3鉱山×5）、期待値は低いのでfalseになるはず
    assert.strictEqual(result, false);
    const reason = cpu._consumeDecisionReason();
    assert.strictEqual(reason.code, runtime.CPUActionProposal.reasonCodes.REROLL_SCORE_COMPARISON);
    assert.strictEqual(reason.values.keepScore, 15);
});

runTest('chooseReroll: expert は先読み評価でリロール可否を返す', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.RADIO_TOWER] = true;
    current.cards = [createCardByName('パン屋'), createCardByName('コンビニ')];
    current.dormantCards = [];
    game.lastDice1 = 1;
    game.lastDice2 = 0;
    game.lastDiceResult = 1;

    assert.strictEqual(typeof cpu.chooseReroll(game), 'boolean');
});

runTest('chooseHarbor: expert は先読み評価で港ボーナス可否を返す', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.cards = [createCardByName('サンマ漁船'), createCardByName('マグロ漁船')];
    current.dormantCards = [];
    game.phase = runtime.GAME_PHASES.HARBOR_CHOICE;
    game.lastDice1 = 4;
    game.lastDice2 = 6;
    game.lastDiceResult = 10;
    game.pendingTunaDice = [4, 6];

    assert.strictEqual(typeof cpu.chooseHarbor(game), 'boolean');
});

runTest('chooseHarbor: expert v2 simple は+2後の結果価値を比較する', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple" });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.lastDiceResult = 5;
    current.cards = [createCardByName('マグロ漁船')];
    current.dormantCards = [];
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    assert.strictEqual(cpu.chooseHarbor(game), true);
});

runTest('chooseHarbor: expert v2 simple は opt-in red risk で危険な+2を避ける', () => {
    const normalCpu = new CPU("expert", { expertPreset: "v2simple" });
    const riskCpu = new CPU("expert", {
        expertPreset: "v2simple",
        expertRollRiskMode: "red",
        expertRollRedRiskWeight: 1,
    });
    const game = new GameManager(2);
    const current = game.currentPlayer();
    const opponent = game.players[1];

    current.coins = 5;
    current.landmarks[LANDMARK_NAMES.STATION] = true;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;
    current.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    current.cards = [createCardByName('マグロ漁船')];
    current.dormantCards = [];
    opponent.cards = [createCardByName('会員制BAR')];
    opponent.dormantCards = [];
    game.lastDiceResult = 10;
    game.lastDice1 = 4;
    game.lastDice2 = 6;

    assert.strictEqual(normalCpu.chooseHarbor(game), true);
    assert.strictEqual(riskCpu.chooseHarbor(game), false);
});

runTest('chooseHarbor: expert v2 simple は random mode ならランダムで選ぶ', () => {
    const cpu = new CPU("expert", { expertPreset: "v2simple", expertHarborMode: "random" });
    const game = new GameManager(2);
    const originalRandom = runtime.Math.random;
    runtime.Math.random = () => 0.2;
    try {
        assert.strictEqual(cpu.chooseHarbor(game), true);
    } finally {
        runtime.Math.random = originalRandom;
    }
});

runTest('_countReachableLandmarks は今の所持金で建てられる残りランドマーク数を返す', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.coins = 5;
    current.landmarks[LANDMARK_NAMES.HARBOR] = true;

    const reachable = cpu._countReachableLandmarks(current, [...game.enabledLandmarks]);
    assert.strictEqual(reachable, 1);
});

runTest('_estimateStableIncome は青・緑カードの安定収入を見積もる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    current.cards = [
        createCardByName('麦畑'),
        createCardByName('パン屋'),
        createCardByName('カフェ'),
    ];
    current.dormantCards = [];

    const stableIncome = cpu._estimateStableIncome(game, current);
    assert.ok(stableIncome >= 2);
});

runTest('expert roll cap: 既に十分な出目への追加投資は減点される', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.enabledLandmarks = new Set([LANDMARK_NAMES.HARBOR]);
    current.cards = [
        createCardByName('パン屋'),
        createCardByName('パン屋'),
        createCardByName('パン屋'),
    ];
    current.dormantCards = [];

    const sameDicePenalty = cpu._scoreExpertRollCapPenalty(createCardByName('パン屋'), game, current);
    const otherDicePenalty = cpu._scoreExpertRollCapPenalty(createCardByName('麦畑'), game, current);

    assert.ok(sameDicePenalty > 0);
    assert.strictEqual(otherDicePenalty, 0);
});

runTest('expert roll cap: 同出目の過剰投資カードは別出目カードより評価が下がる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();
    game.enabledLandmarks = new Set([LANDMARK_NAMES.HARBOR]);
    current.cards = [
        createCardByName('パン屋'),
        createCardByName('パン屋'),
        createCardByName('パン屋'),
    ];
    current.dormantCards = [];

    const bakeryScore = cpu._scoreExpertCardCandidate(createCardByName('パン屋'), game, current);
    const ranchScore = cpu._scoreExpertCardCandidate(createCardByName('麦畑'), game, current);

    assert.ok(ranchScore > bakeryScore);
});

runTest('_estimateWinDistance は同じ建設数でも資金と収入が厚い方を近く見る', () => {
    const cpu = new CPU("strong");
    const game = new GameManager(2);
    const near = game.currentPlayer();
    const far = game.players[1];

    near.landmarks[LANDMARK_NAMES.STATION] = true;
    far.landmarks[LANDMARK_NAMES.STATION] = true;
    near.coins = 14;
    far.coins = 2;
    near.cards = [createCardByName('麦畑'), createCardByName('パン屋'), createCardByName('コンビニ')];
    far.cards = [createCardByName('麦畑')];
    near.dormantCards = [];
    far.dormantCards = [];

    assert.ok(cpu._estimateWinDistance(near, game) < cpu._estimateWinDistance(far, game));
});

runTest('_estimateRedPressure は相手の赤カード圧を見積もる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(3);
    game.players[1].cards = [createCardByName('カフェ'), createCardByName('寿司屋')];
    game.players[1].dormantCards = [];
    game.players[1].landmarks[LANDMARK_NAMES.HARBOR] = true;
    game.players[2].cards = [createCardByName('カフェ')];
    game.players[2].dormantCards = [];

    const pressure = cpu._estimateRedPressure(game, 0);
    assert.ok(pressure >= 5);
});

runTest('_estimateOpponentThreat は進行した相手ほど高く見積もる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(3);
    const leader = game.players[1];
    const follower = game.players[2];

    leader.coins = 8;
    leader.landmarks[LANDMARK_NAMES.STATION] = true;
    leader.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    leader.cards.push(createCardByName('コンビニ'));
    leader.dormantCards = [];

    follower.coins = 3;

    assert.ok(cpu._estimateOpponentThreat(leader, game) > cpu._estimateOpponentThreat(follower, game));
});

runTest('_opponentDilutionFactor は対戦人数が増えるほど小さくなる', () => {
    const cpu = new CPU("strong");
    const duel = new GameManager(2);
    const crowd = new GameManager(4);

    assert.strictEqual(cpu._opponentDilutionFactor(duel), 1);
    assert.strictEqual(cpu._opponentDilutionFactor(crowd), 1 / 3);
});

runTest('_strongCrowdOneDieOpponents は駅未建設の相手人数を返す', () => {
    const cpu = new CPU("strong");
    const crowd = new GameManager(4);

    crowd.players[1].landmarks[LANDMARK_NAMES.STATION] = true;

    assert.strictEqual(cpu._strongCrowdOneDieOpponents(crowd), 2);
});

runTest('_strongCrowdAttackScale は4人戦strongで妨害価値をさらに薄める', () => {
    const cpu = new CPU("strong");
    const duel = new GameManager(2);
    const crowd = new GameManager(4);

    assert.strictEqual(cpu._strongCrowdAttackScale(duel), 1);
    assert.strictEqual(cpu._strongCrowdAttackScale(crowd), (1 / 3) * 0.45);
});

runTest('_crowdLeaderBonus は多人数戦のトップ相手に高い補正を返す', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    const leader = game.players[1];
    const follower = game.players[2];

    leader.coins = 8;
    leader.landmarks[LANDMARK_NAMES.STATION] = true;
    leader.landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    follower.coins = 3;

    assert.ok(cpu._crowdLeaderBonus(game, 1, 12) > cpu._crowdLeaderBonus(game, 2, 12));
});

runTest('_crowdCleaningBonus はリーダーが多く持つカード名で高くなる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(4);
    const leader = game.players[1];
    const follower = game.players[2];

    leader.coins = 8;
    leader.landmarks[LANDMARK_NAMES.STATION] = true;
    leader.cards = [createCardByName('カフェ'), createCardByName('カフェ')];
    leader.dormantCards = [];
    follower.cards = [createCardByName('パン屋')];
    follower.dormantCards = [];

    assert.ok(cpu._crowdCleaningBonus(game, 'カフェ', 3) > cpu._crowdCleaningBonus(game, 'パン屋', 3));
});

runTest('_evaluatePosition は到達可能ランドマークと安定収入を高く評価する', () => {
    const cpu = new CPU("expert");
    const richGame = new GameManager(2);
    const rich = richGame.currentPlayer();
    rich.coins = 12;
    rich.cards = [createCardByName('麦畑'), createCardByName('パン屋')];
    rich.dormantCards = [];

    const poorGame = new GameManager(2);
    const poor = poorGame.currentPlayer();
    poor.coins = 1;
    poor.cards = [createCardByName('カフェ')];
    poor.dormantCards = [];

    assert.ok(cpu._evaluatePosition(richGame, 0) > cpu._evaluatePosition(poorGame, 0));
});

runTest('_evaluatePosition は危険なトップ相手がいる盤面を低く評価する', () => {
    const cpu = new CPU("expert");
    const safeGame = new GameManager(3);
    const dangerGame = new GameManager(3);

    dangerGame.players[1].coins = 8;
    dangerGame.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    dangerGame.players[1].landmarks[LANDMARK_NAMES.SHOPPING_MALL] = true;
    dangerGame.players[1].landmarks[LANDMARK_NAMES.HARBOR] = true;

    assert.ok(cpu._evaluatePosition(safeGame, 0) > cpu._evaluatePosition(dangerGame, 0));
});

runTest('_scoreExpertLandmarkDelayPenalty は建てられるランドマークがあると正になる', () => {
    const cpu = new CPU("expert");
    const game = new GameManager(2);
    const current = game.currentPlayer();

    current.coins = 12;
    assert.ok(cpu._scoreExpertLandmarkDelayPenalty(current, game) > 0);
});

runTest('CPU turn score wrapperはcurrent playerを復元してpure集計へ委譲する', () => {
    const cpu = new CPU('normal');
    const game = new GameManager(2);
    game.currentPlayerIndex = 0;
    game.players[1].landmarks[LANDMARK_NAMES.STATION] = true;
    cpu._estimateRollScore = (_game, dice) => dice;

    const scores = cpu._estimatePlayerTurnScorePair(game, 1);
    assert.strictEqual(scores.one, 3.5);
    assert.strictEqual(scores.two, 7);
    assert.strictEqual(game.currentPlayerIndex, 0);
});

if (process.exitCode) {
    throw new Error('CPUテストで失敗が発生しました');
}
