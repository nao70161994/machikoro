// サウンド
let audioCtx = null;
let winSoundPlayed = false;
let soundVolume = 1;
const soundEffectEnabled = { dice: true, coin: true, build: true, win: true };
const activeSoundEffects = new Set();

function stopSoundEffects(type) {
    for (const effect of activeSoundEffects) {
        if (type && effect.type !== type) continue;
        effect.release();
        effect.source.stop();
    }
}

function setSoundVolume(value) {
    const normalized = Math.min(100, Math.max(0, Number(value) || 0));
    soundVolume = normalized / 100;
    if (!soundVolume) stopSoundEffects();
    if (musicRequested) syncMusic();
    return normalized;
}

function setSoundEffectEnabled(type, enabled) {
    if (!Object.prototype.hasOwnProperty.call(soundEffectEnabled, type)) return false;
    soundEffectEnabled[type] = enabled === true;
    if (!soundEffectEnabled[type]) stopSoundEffects(type);
    return soundEffectEnabled[type];
}

function getAudioCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
}

function playSound(type, options = {}) {
    try {
        const category = type === 'landmark' ? 'build' : type;
        if (soundVolume <= 0 || soundEffectEnabled[category] === false) return;
        const ctx = getAudioCtx();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        function startEffect(source, gain, time = 0) {
            source.connect(gain);
            gain.connect(ctx.destination);
            const effect = {
                type: category,
                source,
                release() {
                    activeSoundEffects.delete(effect);
                    source.onended = null;
                    source.disconnect();
                    gain.disconnect();
                },
            };
            source.onended = effect.release;
            source.start(time);
            activeSoundEffects.add(effect);
        }
        switch (type) {
            case 'dice': {
                const bufferSize = Math.floor(ctx.sampleRate * 0.08);
                const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
                const data = buffer.getChannelData(0);
                for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * 0.5;
                const src = ctx.createBufferSource();
                src.buffer = buffer;
                const g = ctx.createGain();
                g.gain.setValueAtTime(0.5 * soundVolume, ctx.currentTime);
                g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
                startEffect(src, g);
                break;
            }
            case 'coin': {
                const notes = options.large === true ? [523, 659, 784] : [523, 659];
                notes.forEach((freq, i) => {
                    const osc = ctx.createOscillator();
                    const g = ctx.createGain();
                    osc.type = 'sine';
                    const t = ctx.currentTime + i * 0.08;
                    osc.frequency.value = freq;
                    g.gain.setValueAtTime(0, t);
                    g.gain.linearRampToValueAtTime((options.large === true ? 0.13 : 0.15) * soundVolume, t + 0.02);
                    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
                    startEffect(osc, g, t); osc.stop(t + 0.2);
                });
                break;
            }
            case 'build': {
                const osc = ctx.createOscillator();
                const g = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(392, ctx.currentTime);
                osc.frequency.exponentialRampToValueAtTime(523, ctx.currentTime + 0.1);
                g.gain.setValueAtTime(0.2 * soundVolume, ctx.currentTime);
                g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
                startEffect(osc, g); osc.stop(ctx.currentTime + 0.35);
                break;
            }
            case 'landmark':
            case 'win': {
                const notes = type === 'landmark' ? [392, 587, 740] : [523, 659, 784, 1047];
                notes.forEach((freq, i) => {
                    const osc = ctx.createOscillator();
                    const g = ctx.createGain();
                    osc.frequency.value = freq;
                    const t = ctx.currentTime + i * 0.12;
                    g.gain.setValueAtTime(0, t);
                    g.gain.linearRampToValueAtTime(0.2 * soundVolume, t + 0.04);
                    g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
                    startEffect(osc, g, t); osc.stop(t + 0.5);
                });
                break;
            }
        }
    } catch(e) {}
}

// A single mono loop avoids timers and repeated oscillator allocation on phones.
let musicRequested = false;
let musicUnlocked = false;
let musicTrack = null;

function createTownLoop(ctx) {
    const rate = 16000;
    const beat = 0.375;
    const melody = [76, 0, 72, 74, 79, 0, 76, 0, 74, 71, 0, 74, 67, 0, 0, 0,
        69, 72, 76, 0, 79, 81, 0, 76, 74, 0, 71, 67, 72, 0, 0, 0];
    const bass = [48, 55, 47, 55, 45, 53, 43, 48];
    const buffer = ctx.createBuffer(1, rate * beat * melody.length, rate);
    const samples = buffer.getChannelData(0);
    function note(step, pitch, level, duration) {
        const offset = step * beat * rate;
        const phase = 2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12) / rate;
        const length = rate * duration;
        for (let i = 0; i < length; i++) {
            const envelope = Math.min(1, i / 240) * (1 - i / length) ** 3;
            samples[offset + i] += level * envelope * (Math.sin(i * phase) + 0.16 * Math.sin(i * phase * 2));
        }
    }
    melody.forEach((pitch, step) => { if (pitch) note(step, pitch, 0.055, 0.68); });
    bass.forEach((pitch, bar) => note(bar * 4, pitch, 0.065, 1.4));
    return buffer;
}

function stopMusic() {
    if (!musicTrack) return;
    musicTrack.source.stop();
    musicTrack.gain.disconnect();
    musicTrack = null;
}

function syncMusic() {
    if (!musicRequested || !musicUnlocked || !soundVolume || document.hidden) {
        stopMusic();
        return;
    }
    try {
        const ctx = getAudioCtx();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        if (!musicTrack) {
            const source = ctx.createBufferSource();
            const gain = ctx.createGain();
            source.buffer = createTownLoop(ctx);
            source.loop = true;
            source.connect(gain);
            gain.connect(ctx.destination);
            gain.gain.value = soundVolume;
            source.start();
            musicTrack = { source, gain };
        }
        musicTrack.gain.gain.value = soundVolume;
    } catch {
        // Web Audio may be unavailable in embedded browsers.
        stopMusic();
    }
}

function setMusicEnabled(enabled) {
    musicRequested = enabled === true;
    syncMusic();
}

if (typeof document !== 'undefined' && document.addEventListener) {
    const unlockMusic = () => {
        musicUnlocked = true;
        if (musicRequested && (!musicTrack || audioCtx?.state === 'suspended')) syncMusic();
    };
    document.addEventListener('click', unlockMusic, true);
    document.addEventListener('keydown', unlockMusic, true);
    document.addEventListener('visibilitychange', syncMusic);
    window.addEventListener?.('pagehide', stopMusic);
    window.addEventListener?.('pageshow', syncMusic);
}
