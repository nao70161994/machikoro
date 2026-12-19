'use strict';

const vm = require('vm');
const { loadScript } = require('./test-utils');

function loadPortfolio(overrides = {}) {
    const context = Object.assign({ console, Math: Object.create(Math) }, overrides);
    if (!context.RLCPU) {
        context.RLCPU = class FakeRLCPU {
            constructor(modelData) { this.modelData = modelData; }
            static validateModelData(modelData) { return modelData; }
        };
    }
    vm.createContext(context);
    loadScript(context, 'js/rlModelCatalog.js');
    loadScript(context, 'js/RLModelPortfolio.js');
    vm.runInContext(
        'this.RLModelCatalog = RLModelCatalog; this.RLModelPortfolio = RLModelPortfolio; this.RL_MODEL_PORTFOLIO = RL_MODEL_PORTFOLIO;',
        context
    );
    return context;
}

module.exports = { loadPortfolio };
