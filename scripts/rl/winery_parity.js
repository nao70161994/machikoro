'use strict';

const fs = require('fs');
const { loadRuntime } = require('../selfplay');

const { GameManager, createCardByName } = loadRuntime({ includeRL: false });

function resolveWinery({ totalWineries, dormantWineriesBefore, grapes }) {
    const game = new GameManager(2);
    const player = game.currentPlayer();
    for (let index = 0; index < grapes; index++) player.addCard(createCardByName('ブドウ園'));
    const wineries = [];
    for (let index = 0; index < totalWineries; index++) {
        const winery = createCardByName('ワイナリー');
        player.addCard(winery);
        wineries.push(winery);
        if (index < dormantWineriesBefore) player.makeDormant(winery);
    }
    const before = player.coins;
    game.lastDiceResult = 9;
    game.processIncome();
    return {
        gain: player.coins - before,
        dormantAfter: wineries.filter(card => player.isDormant(card)).length,
    };
}

const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(cases.map(resolveWinery)));
