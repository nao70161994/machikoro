const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const contexts = [];
class FakeAudioParam {
    constructor() {
        this.value = 0;
        this.ramps = [];
    }
    setValueAtTime(value, time) { this.ramps.push(['set', value, time]); }
    linearRampToValueAtTime(value, time) { this.ramps.push(['linear', value, time]); }
    exponentialRampToValueAtTime(value, time) { this.ramps.push(['exponential', value, time]); }
}

class FakeAudioContext {
    constructor() {
        this.sampleRate = 48000;
        this.currentTime = 10;
        this.destination = {};
        this.state = 'running';
        this.oscillators = [];
        this.gains = [];
        contexts.push(this);
    }
    createOscillator() {
        const oscillator = {
            frequency: new FakeAudioParam(),
            connect() {},
            disconnect() { this.disconnected = true; },
            start(time) { this.startTime = time; },
            stop(time = 0) { this.stopTime = time; },
        };
        this.oscillators.push(oscillator);
        return oscillator;
    }
    createGain() {
        const gain = { gain: new FakeAudioParam(), connect() {}, disconnect() { this.disconnected = true; } };
        this.gains.push(gain);
        return gain;
    }
}

const sandbox = {
    window: { AudioContext: FakeAudioContext },
    Math,
    Number,
    Object,
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/audio.js'), 'utf8'), sandbox);

sandbox.playSound('coin');
const audioContext = contexts[0];
assert.deepStrictEqual(audioContext.oscillators.map(oscillator => oscillator.frequency.value), [523, 659]);
assert.strictEqual(audioContext.gains.length, 2);

audioContext.oscillators.length = 0;
audioContext.gains.length = 0;
sandbox.playSound('coin', { large: true });
assert.deepStrictEqual(audioContext.oscillators.map(oscillator => oscillator.frequency.value), [523, 659, 784]);
assert.strictEqual(audioContext.gains.length, 3);
assert.ok(audioContext.gains.every(gain => gain.gain.ramps.some(ramp => ramp[0] === 'linear' && ramp[1] === 0.13)));

const beforeDisabled = audioContext.oscillators.length;
assert.ok(audioContext.oscillators[2].startTime > audioContext.currentTime);
sandbox.setSoundEffectEnabled('coin', false);
assert.ok(audioContext.oscillators.every(osc => osc.stopTime === 0 && osc.disconnected));
assert.ok(audioContext.gains.every(gain => gain.disconnected));
sandbox.playSound('coin', { large: true });
assert.strictEqual(audioContext.oscillators.length, beforeDisabled);

sandbox.setSoundEffectEnabled('coin', true);
sandbox.setSoundVolume(0);
sandbox.playSound('coin', { large: true });
assert.strictEqual(audioContext.oscillators.length, beforeDisabled);


const listeners = {};
const musicContext = {
    window: { AudioContext: FakeAudioContext },
    document: { hidden: false, addEventListener(name, callback) { listeners[name] = callback; } },
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/audio.js'), 'utf8'), musicContext);
const sources = [];
const ctx = musicContext.getAudioCtx();
ctx.createBuffer = (_, length, rate) => {
    const data = new Float32Array(length);
    return { getChannelData: () => data, duration: length / rate };
};
ctx.createBufferSource = () => {
    const source = { connect() {}, disconnect() { this.disconnected = true; }, start() {}, stop() { this.stopped = true; } };
    sources.push(source);
    return source;
};
ctx.createGain = () => ({ gain: new FakeAudioParam(), connect() {}, disconnect() {} });
musicContext.setMusicEnabled(true);
assert.strictEqual(sources.length, 0, '保存した設定だけでは音を鳴らさない');
listeners.click();
listeners.keydown();
assert.strictEqual(sources.length, 1);
assert.strictEqual(sources[0].loop, true);
assert.strictEqual(sources[0].buffer.duration, 12);
const samples = sources[0].buffer.getChannelData(0);
assert.ok(samples.some(value => Math.abs(value) > 0.01));
assert.ok(samples.every(value => Math.abs(value) < 1));
musicContext.document.hidden = true;
listeners.visibilitychange();
assert.ok(sources[0].stopped);
musicContext.document.hidden = false;
listeners.visibilitychange();
assert.strictEqual(sources.length, 2);
musicContext.setSoundVolume(0);
assert.ok(sources[1].stopped);
musicContext.setMusicEnabled(false);
musicContext.setSoundVolume(100);
assert.strictEqual(sources.length, 2);
musicContext.playSound('landmark');
assert.deepStrictEqual(ctx.oscillators.map(osc => osc.frequency.value), [392, 587, 740]);
musicContext.playSound('dice');
musicContext.setSoundEffectEnabled('build', false);
assert.ok(ctx.oscillators.every(osc => osc.stopTime === 0 && osc.disconnected));
assert.ok(!sources[2].stopped, '建設音の消音はサイコロ音に影響しない');
musicContext.playSound('landmark');
assert.strictEqual(ctx.oscillators.length, 3);
ctx.state = 'suspended';
let resumeRequested = false;
ctx.resume = () => {
    resumeRequested = true;
    return Promise.reject(new Error('blocked'));
};
musicContext.playSound('win');
assert.ok(resumeRequested);
const notes = ctx.oscillators.slice(3);
assert.strictEqual(notes.length, 4);
notes[0].onended();
assert.ok(notes[0].disconnected);
musicContext.setSoundVolume(0);
assert.ok(notes[0].stopTime > 0, '再生終了したノードは再停止しない');
assert.ok(notes.slice(1).every(osc => osc.stopTime === 0 && osc.disconnected));
assert.ok(sources[2].stopped && sources[2].disconnected);
console.log('audio tests passed');
