'use strict';
// Pre-release audit regression tests for SoundEffectGenerator & AudioExport.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const AudioExport = require(path.join(__dirname, '..', 'src', 'forge', 'SoundEffectGenerator', 'AudioExport.js'));
const audioExportSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'forge', 'SoundEffectGenerator', 'AudioExport.js'), 'utf8');
const sfxSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'forge', 'SoundEffectGenerator', 'SoundEffectGenerator.js'), 'utf8');
const escapeHtml = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

globalThis.rrEscapeHtml = escapeHtml;
globalThis.RRDialog = { confirm: async () => true, prompt: async () => null, alert() {} };
const RRForgeDesigns = require(path.join(__dirname, '..', 'src', 'forge', 'ForgeDesigns.js'));

const SFX_NAMES = [
    'SoundEffectGenerator', 'SfxSynth', 'ARCHETYPES', 'PARAM_SCHEMA', 'SFX_BASE',
    'generateKarplusStrong', 'sfxLevel', 'sfxLimit', 'sfxMakeLoop', 'sfxLoopPad',
    'sfxCleanRecipe', 'sfxCleanPattern', 'sfxCleanBpm', 'sfxSafeFileName',
    'sfxNormalizeSavePath', 'sfxWriteFileAtomicSync', 'sfxRandom'
];

function loadSfx(overrides = {}) {
    const win = overrides.window || { addEventListener() {}, removeEventListener() {}, RRAudioExport: AudioExport };
    const doc = overrides.document || { addEventListener() {}, removeEventListener() {}, body: { appendChild() {} }, createElement() { return {}; } };
    const dialog = overrides.RRDialog || { confirm: async () => true, prompt: async () => null, alert() {} };
    const globals = {
        window: win,
        document: doc,
        require: overrides.require || require,
        RRForgeDesigns,
        RRDialog: dialog,
        rrEscapeHtml: escapeHtml,
        Buffer,
        AudioBuffer: overrides.AudioBuffer,
        console: { ...console, error() {}, warn() {} }
    };
    const names = Object.keys(globals);
    const mod = new Function(...names, `${sfxSource}\n;return { ${SFX_NAMES.join(', ')} };`)(...names.map(n => globals[n]));
    return { ...mod, window: win, document: doc, RRDialog: dialog };
}

function makeBuf(channels, sampleRate = 44100) {
    return {
        numberOfChannels: channels.length,
        length: channels[0].length,
        sampleRate,
        duration: channels[0].length / sampleRate,
        getChannelData: c => channels[c]
    };
}

function tempProject(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-sfx-audit-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return { path: dir, name: 'audit' };
}

function parseOggPages(bytes) {
    const pages = [];
    let offset = 0;
    while (offset + 27 <= bytes.length) {
        assert.equal(String.fromCharCode(...bytes.subarray(offset, offset + 4)), 'OggS');
        const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
        const flags = bytes[offset + 5];
        const granule = view.getBigInt64(6, true);
        const serial = view.getUint32(14, true);
        const sequence = view.getUint32(18, true);
        const storedCrc = view.getUint32(22, true);
        const segCount = bytes[offset + 26];
        let payloadLen = 0;
        for (let i = 0; i < segCount; i++) payloadLen += bytes[offset + 27 + i];
        const totalLen = 27 + segCount + payloadLen;
        const copy = bytes.slice(offset, offset + totalLen);
        new DataView(copy.buffer).setUint32(22, 0, true);
        assert.equal(storedCrc, AudioExport.oggCrc(copy), `page ${sequence} CRC valid`);
        pages.push({ offset, flags, granule, serial, sequence, segCount, payloadLen });
        offset += totalLen;
    }
    assert.equal(offset, bytes.length, 'all bytes consumed by Ogg pages');
    return pages;
}

// ── 1. MP3 NW.js separate-context & Web mode ─────────────────────────────────

test('Finding 1: loadLame installs globals on both Node global and distinct browser window', () => {
    const fakeNodeGlobal = {};
    const fakeWindow = {};
    const sandbox = {
        window: fakeWindow,
        global: fakeNodeGlobal,
        globalThis: fakeWindow,
        Uint8Array, Uint32Array, Int16Array, Float32Array, DataView, ArrayBuffer, BigInt, TextEncoder,
        Math, Object, Array, String, Number, Error
    };
    vm.runInNewContext(audioExportSource, sandbox);
    const loaded = [];
    const fakeRequire = id => {
        loaded.push(id);
        if (id === 'lamejs') {
            // Simulate Node-context lamejs checking Node's `global` for MPEGMode/Lame/BitStream.
            assert.ok(fakeNodeGlobal.MPEGMode && fakeNodeGlobal.Lame && fakeNodeGlobal.BitStream, 'Node global populated before requiring lamejs');
            return { Mp3Encoder: function() {} };
        }
        return { name: id };
    };
    const lame = fakeWindow.RRAudioExport.loadLame(fakeRequire);
    assert.ok(lame && typeof lame.Mp3Encoder === 'function');
    for (const k of ['MPEGMode', 'Lame', 'BitStream']) {
        assert.ok(fakeNodeGlobal[k], `${k} set on Node global`);
        assert.ok(fakeWindow[k], `${k} set on browser window`);
    }
});

test('Finding 1: Web mode hides MP3 format and falls back from saved mp3 config', t => {
    const project = tempProject(t);
    const cfgDir = path.join(project.path, 'forge', 'sound_effect_generator');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ saveFormat: 'mp3', formatChosen: true }));

    const M = loadSfx({ window: { addEventListener() {}, removeEventListener() {}, RRAudioExport: AudioExport, RPGReactorHost: { mode: 'web' } } });
    const gen = new M.SoundEffectGenerator();
    gen._render = () => {};
    gen.renderInto({ innerHTML: '', querySelector: () => null }, { getCurrentProject: () => project });

    assert.deepEqual(gen._availableFormats().map(f => f.id), ['wav', 'flac', 'ogg'], 'FLAC is encoded in JavaScript, so the web editor has it too');
    assert.equal(gen.saveFormat, 'ogg', 'Web mode falls back from mp3 to ogg');
    assert.equal(gen._formatChosen, false, 'Web fallback allows OGG->WAV browser fallback');
});

// ── 2. OGG Opus RFC 7845 granule positions & lacing overflow ─────────────────

test('Finding 2: Ogg Opus sets RFC 7845 granule positions and trims EOS flush padding', async () => {
    // 48,000 source samples (1.0s) + 312 pre-skip = 48,312 -> 51 packets of 960 samples (48,960 decoded).
    const packets = Array.from({ length: 51 }, () => ({ data: new Uint8Array(120), samples: 960 }));
    const bytes = new Uint8Array(AudioExport.oggOpusFile(packets, {
        channels: 1, preSkip: 312, inputSampleRate: 44100, totalSamples: 48000, perPage: 50
    }));
    const pages = parseOggPages(bytes);
    assert.equal(pages.length, 4, 'OpusHead + OpusTags + 2 audio pages');
    assert.equal(pages[2].flags, 0);
    assert.equal(pages[2].granule, 48000n, 'first audio page (50 packets) has cumulative decoded samples 50*960');
    assert.equal(pages[3].flags, 4, 'EOS flag on final page');
    assert.equal(pages[3].granule, 48312n, 'EOS granule trims flush padding to preSkip + totalSamples');
    assert.ok(pages[3].granule >= pages[2].granule, 'granule positions are monotonic');

    // Edge case: 47,900 samples + 312 pre-skip = 48,212 (still 51 packets; previous bug made page 2 < page 1!).
    const bytes2 = new Uint8Array(AudioExport.oggOpusFile(packets, {
        channels: 1, preSkip: 312, inputSampleRate: 48000, totalSamples: 47900, perPage: 50
    }));
    const pages2 = parseOggPages(bytes2);
    assert.equal(pages2[2].granule, 48000n);
    assert.equal(pages2[3].granule, 48212n);
    assert.ok(pages2[3].granule >= pages2[2].granule);

    // Verify encodeOggOpus wires totalSamples through to oggOpusFile.
    const prevEncoder = globalThis.AudioEncoder, prevData = globalThis.AudioData;
    try {
        globalThis.AudioData = class { constructor(init) { this.init = init; } close() {} };
        globalThis.AudioEncoder = class {
            static async isConfigSupported() { return { supported: true }; }
            constructor({ output }) { this._output = output; this._frames = 0; }
            configure() {}
            encode(audio) { this._frames += audio.init.numberOfFrames; }
            async flush() {
                const count = Math.ceil((312 + this._frames) / 960);
                for (let i = 0; i < count; i++) {
                    this._output({ byteLength: 40, duration: 20000, copyTo: dst => dst.fill(i & 0xff) },
                        i === 0 ? { decoderConfig: { description: AudioExport.opusHead(1, 312, 48000) } } : {});
                }
            }
            close() {}
        };
        const src = makeBuf([new Float32Array(1000)], 48000);
        const ogg = new Uint8Array(await AudioExport.encodeOggOpus(src, 96));
        const encPages = parseOggPages(ogg);
        assert.equal(encPages[encPages.length - 1].granule, 1312n, 'encodeOggOpus trims EOS to 312 + 1000');
    } finally {
        globalThis.AudioEncoder = prevEncoder;
        globalThis.AudioData = prevData;
    }
});

test('Finding 2: oggOpusFile flushes pages dynamically before exceeding 255 lacing segments', () => {
    // 50 packets of 1500 bytes = 6 lacing segments each = 300 segments (> 255).
    const packets = Array.from({ length: 50 }, (_, i) => ({ data: new Uint8Array(1500).fill(i & 0xff), samples: 960 }));
    const bytes = new Uint8Array(AudioExport.oggOpusFile(packets, { preSkip: 312, totalSamples: 47000 }));
    const pages = parseOggPages(bytes);
    assert.ok(pages.length >= 4, 'split across at least 2 audio pages');
    for (const p of pages) assert.ok(p.segCount <= 255, `page ${p.sequence} has ${p.segCount} <= 255 segments`);
    assert.equal(pages[pages.length - 1].flags, 4);
    assert.equal(pages[pages.length - 1].granule, 47312n);

    // Single huge packet (> 65025 bytes) spans continuation pages cleanly.
    const huge = [{ data: new Uint8Array(70000).fill(7), samples: 960 }];
    const hugeBytes = new Uint8Array(AudioExport.oggOpusFile(huge, { preSkip: 312, totalSamples: 500 }));
    const hugePages = parseOggPages(hugeBytes);
    assert.equal(hugePages.length, 4);
    assert.equal(hugePages[2].granule, -1n, 'continued page has granule -1');
    assert.equal(hugePages[3].flags, 5, 'final page has continuation (1) | EOS (4)');
    assert.equal(hugePages[3].granule, 812n);
});

// ── 3. Loop LFO cycle alignment ──────────────────────────────────────────────

test('Finding 3: looped _renderSound preserves sustain length and integer LFO cycles', async () => {
    class MockAudioBuffer {
        constructor({ numberOfChannels, length, sampleRate }) {
            this.numberOfChannels = numberOfChannels;
            this.length = length;
            this.sampleRate = sampleRate;
            this.duration = length / sampleRate;
            this._ch = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
        }
        getChannelData(c) { return this._ch[c]; }
    }
    const M = loadSfx({ AudioBuffer: MockAudioBuffer });
    const gen = new M.SoundEffectGenerator();

    for (const [id, lfoHz] of [['alarm', 2.5], ['siren', 0.6], ['veh-helicopter', 12]]) {
        const arch = M.ARCHETYPES.find(a => a.id === id);
        gen.layers = [arch.params, ...arch.layers].map(p => ({ params: { ...p }, seed: 1, muted: false }));
        gen.loop = true;
        gen.mode = 'sound';
        const rate = 8000;
        // Stub renderOffline to output a sine wave at lfoHz during sustain so we can verify phase alignment!
        gen.synth.renderOffline = async layers => {
            const p = layers[0].params;
            const total = Math.ceil((p.attack + p.decay + p.sustain + p.release + 0.05) * rate);
            const ch = new Float32Array(total);
            for (let i = 0; i < total; i++) ch[i] = Math.sin(2 * Math.PI * lfoHz * (i / rate)) * 0.5;
            return makeBuf([ch], rate);
        };
        const res = await gen._renderSound();
        assert.equal(res.looped, true, `${id} looped`);
        const expectedLen = Math.floor(arch.params.sustain * rate);
        assert.equal(res.buffer.length, expectedLen, `${id} loop length equals sustain (${arch.params.sustain}s)`);
        // Verify start and end are phase-continuous (siren 3.33*0.6 = 1.998 cycles, alarm/heli exact integer).
        const d = res.buffer.getChannelData(0);
        const jump = Math.abs(d[0] - d[d.length - 1]);
        assert.ok(jump < 0.05, `${id} splice jump is tiny (${jump.toFixed(4)})`);
    }
});

// ── 4. Synth graph AudioParam bugs ───────────────────────────────────────────

function makeRecordingCtx(sampleRate = 8000) {
    const created = { oscillators: [], bufferSources: [], gains: [], buffers: [] };
    const makeParam = () => {
        const events = [];
        return {
            value: 0,
            events,
            setValueAtTime(v, t) { events.push({ op: 'set', v, t }); },
            linearRampToValueAtTime(v, t) { events.push({ op: 'lin', v, t }); },
            exponentialRampToValueAtTime(v, t) { events.push({ op: 'exp', v, t }); }
        };
    };
    const makeNode = (kind) => {
        const connections = [];
        const n = {
            kind, type: 'sine',
            frequency: makeParam(), gain: makeParam(), Q: makeParam(), playbackRate: makeParam(), delayTime: makeParam(),
            connections,
            connect(target) { connections.push(target); return target; },
            start() {}, stop() {}, setPeriodicWave() {}
        };
        if (kind === 'osc') created.oscillators.push(n);
        if (kind === 'buf') created.bufferSources.push(n);
        if (kind === 'gain') created.gains.push(n);
        return n;
    };
    const ctx = {
        sampleRate,
        createBuffer(ch, len) {
            const data = Array.from({ length: ch }, () => new Float32Array(len));
            const b = { numberOfChannels: ch, length: len, sampleRate, getChannelData: c => data[c] };
            created.buffers.push(b);
            return b;
        },
        createOscillator: () => makeNode('osc'),
        createBufferSource: () => makeNode('buf'),
        createGain: () => makeNode('gain'),
        createBiquadFilter: () => makeNode('filter'),
        createWaveShaper: () => makeNode('shaper'),
        createConvolver: () => makeNode('conv'),
        createDelay: () => makeNode('delay'),
        createPeriodicWave: () => ({})
    };
    return { ctx, created };
}

test('Finding 4: ADSR with sustain=0 && release=0 has monotonic timestamps and no snap-back', () => {
    const M = loadSfx();
    const { ctx, created } = makeRecordingCtx();
    const p = { ...M.SFX_BASE, waveform: 'sine', reverb: 0, volume: 0.8, attack: 0.01, decay: 0.05, sustain: 0, release: 0, sustainLevel: 0.7, endLevel: 0 };
    new M.SfxSynth()._buildGraph(ctx, p, 0.2, ctx.createGain(), M.sfxRandom(1));
    const env = created.gains.find(g => g.gain.events.length >= 3);
    assert.ok(env, 'found envelope gain node');
    const evs = env.gain.events;
    for (let i = 1; i < evs.length; i++) {
        assert.ok(evs[i].t >= evs[i - 1].t, `timestamps non-decreasing: ${evs[i - 1].t} -> ${evs[i].t}`);
    }
    assert.equal(evs[evs.length - 1].v, 0.0001, 'final envelope value closes to silence without snapping back up');
});

test('Finding 4: Karplus-Strong anchors playbackRate at t0 > 0 and scales buffer for upward pitch slide', () => {
    const M = loadSfx();
    const { ctx, created } = makeRecordingCtx(8000);
    const p = { ...M.SFX_BASE, waveform: 'karplus', reverb: 0, attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.39, baseFreq: 220, freqSlide: 2, pitchPeak: 0 };
    new M.SfxSynth()._buildGraph(ctx, p, 0.5, ctx.createGain(), M.sfxRandom(1));
    const src = created.bufferSources[0];
    assert.equal(src.playbackRate.events[0].op, 'set');
    assert.equal(src.playbackRate.events[0].v, 1);
    assert.equal(src.playbackRate.events[0].t, 0.5, 'anchored at t0 = 0.5');
    assert.equal(src.playbackRate.events[1].op, 'exp');
    assert.equal(src.playbackRate.events[1].t, 1.5);
    // Upward +2 octave (4x rate) scales buffer well past default (noiseDuration + 0.5 = 1.55s).
    assert.ok(src.buffer.length >= 8000 * 4, `KS buffer scaled for 4x upward slide (${src.buffer.length} samples)`);

    // Flat pitch KS keeps original buffer size.
    const flat = makeRecordingCtx(8000);
    const ksFlat = M.generateKarplusStrong(flat.ctx, { ...p, freqSlide: 0, pitchPeak: 0 }, 1.0, M.sfxRandom(1));
    assert.equal(ksFlat.length, Math.ceil(8000 * 1.5));
});

test('Finding 4: pitchDecayTime > duration clamps timestamps and matches _pitchAt', () => {
    const M = loadSfx();
    const { ctx, created } = makeRecordingCtx();
    const p = { ...M.SFX_BASE, waveform: 'sine', reverb: 0, attack: 0.01, decay: 0.02, sustain: 0.01, release: 0.01, baseFreq: 400, pitchPeak: 12, pitchDecayTime: 0.5, freqSlide: -1 };
    new M.SfxSynth()._buildGraph(ctx, p, 0.1, ctx.createGain(), M.sfxRandom(1));
    const freqEvents = created.oscillators[0].frequency.events;
    for (let i = 1; i < freqEvents.length; i++) {
        assert.ok(freqEvents[i].t >= freqEvents[i - 1].t, 'pitch timestamps monotonic');
    }
    assert.ok(freqEvents[freqEvents.length - 1].t <= 0.15 + 1e-9, 'clamped to t0 + duration');
    const gen = new M.SoundEffectGenerator();
    assert.ok(Math.abs(gen._pitchAt(p, 0) - 800) < 1e-6);
    assert.ok(Math.abs(gen._pitchAt(p, 1) - 400) < 1e-6, '_pitchAt matches clamped decay end');
});

test('Finding 4: subOscDetune=0 is unison and sub-oscillator tracks pitch bends & vibrato', () => {
    const M = loadSfx();
    const { ctx, created } = makeRecordingCtx();
    const p = {
        ...M.SFX_BASE, waveform: 'sawtooth', reverb: 0, baseFreq: 440,
        freqSlide: 1, pitchPeak: 12, pitchDecayTime: 0.05,
        vibratoDepth: 10, vibratoRate: 6,
        subOscLevel: 0.5, subOscDetune: 0
    };
    new M.SfxSynth()._buildGraph(ctx, p, 0, ctx.createGain(), M.sfxRandom(1));
    // Oscillators: [mainOsc, vibLfo, subOsc]
    const subOsc = created.oscillators[2];
    assert.ok(subOsc, 'subOsc created');
    assert.equal(subOsc.frequency.events[0].v, 880, 'subOscDetune=0 starts at unison peak 880 Hz (not 440 Hz)');
    assert.equal(subOsc.frequency.events[1].v, 440, 'subOsc decays to unison baseFreq 440 Hz');
    assert.equal(subOsc.frequency.events[2].v, 880, 'subOsc slides +1 octave with main osc');
    const vibLfo = created.oscillators[1];
    assert.equal(vibLfo.connections.length, 2, 'vibrato LFO feeds both mainOsc and subOsc');
    assert.equal(vibLfo.connections[1].connections[0], subOsc.frequency);
    assert.equal(vibLfo.connections[1].gain.value, 10, 'sub vibrato depth scaled by subRatio (1.0)');
});

// ── 5. Pattern Mode "Notes placed" counter ───────────────────────────────────

test('Finding 5: Pattern Mode notes-placed counter updates on paint/erase and _syncControls', () => {
    const M = loadSfx();
    const gen = new M.SoundEffectGenerator();
    gen.mode = 'pattern';
    gen.bpm = 120;
    const html = gen._renderCenter();
    assert.match(html, /rr-sfx-pattern-status/);
    const statusEl = { textContent: '' };
    gen.root = {
        querySelector: s => (s === '.rr-sfx-pattern-status' ? statusEl : null),
        querySelectorAll: () => []
    };
    const cell = { style: {} };
    gen._paintCell(cell, '2,4', true);
    assert.match(statusEl.textContent, /Notes placed: 1\./);
    gen._paintCell(cell, '2,4', false);
    assert.match(statusEl.textContent, /Notes placed: 0\./);
    gen.pattern.add('0,0'); gen.pattern.add('1,1');
    gen._syncControls();
    assert.match(statusEl.textContent, /Notes placed: 2\./);
});

// ── 6. Randomize preserves delay & custom Loop sustain ───────────────────────

test('Finding 6: Randomize preserves layer delay and keeps custom Loop sustain loopable', t => {
    const M = loadSfx();
    const gen = new M.SoundEffectGenerator();
    gen._render = () => {}; gen._saveConfig = () => {};
    gen._seedFromArchetype('veh-landing');
    gen.layers[1].params.delay = 0.77;
    gen.layers[2].params.delay = 1.42;
    gen.layers[1].params.volume = 0.33;
    for (let i = 0; i < 5; i++) {
        gen._randomizeFromArchetype();
        assert.equal(gen.layers[1].params.delay, 0.77, 'layer 2 delay preserved');
        assert.equal(gen.layers[2].params.delay, 1.42, 'layer 3 delay preserved');
        assert.equal(gen.layers[1].params.volume, 0.33, 'layer 2 volume preserved');
    }

    // Custom Loop: Randomize must not shrink sustain below loopable length.
    gen._seedFromArchetype('custom');
    gen.loop = true;
    gen.jitterStrength = 'wild';
    gen.layers[0].params.sustain = 1.25;
    for (let i = 0; i < 10; i++) {
        gen._randomizeFromArchetype();
        assert.equal(gen.layers[0].params.sustain, 1.25, 'custom loop sustain stays locked across Randomize');
    }
    // Even if sustain started short (0.05), enabling loop + Randomize clamps it above minimum loop length.
    gen.layers[0].params.sustain = 0.05;
    gen._randomizeFromArchetype();
    assert.ok(gen.layers[0].params.sustain >= 0.2, 'short custom loop sustain clamped to >= 0.2s');
});

// ── 7. Switching layers / re-rendering stops ghost audio & syncs Rev ─────────

test('Finding 7: _render stops active synth playback and resets revRate', () => {
    const M = loadSfx();
    const gen = new M.SoundEffectGenerator();
    let stopped = 0;
    gen.synth.stop = () => { stopped++; };
    gen._wireEvents = () => {};
    gen._filterSidebar = () => {};
    gen._drawGraphs = () => {};
    gen._drawVariations = () => {};
    gen._refreshVisualizers = () => {};
    gen.root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], contains: () => false };
    gen.revRate = 1.75;
    gen._render();
    assert.equal(stopped, 1, '_render stops playing audio');
    assert.equal(gen.revRate, 1, 'revRate reset to 1 in sync with UI');
});

// ── 8. Lifecycle, async races, validation, muted persistence & file safety ───

test('Finding 8: detach closes liveCtx and invalidates pending variations & visualizers', async () => {
    const M = loadSfx();
    const gen = new M.SoundEffectGenerator();
    let closed = 0;
    gen.synth.liveCtx = { close: () => { closed++; return Promise.resolve(); } };
    const beforeVary = gen._varyToken || 0;
    const beforeViz = gen._vizToken || 0;
    gen.detach();
    assert.equal(closed, 1, 'liveCtx.close() called on detach');
    assert.equal(gen.synth.liveCtx, null, 'liveCtx nulled so next Play recreates it');
    assert.ok(gen._varyToken > beforeVary, '_varyToken bumped on detach');
    assert.ok(gen._vizToken > beforeViz, '_vizToken bumped on detach');

    // _seedFromArchetype and _applyRecipe clear stale variations and bump _varyToken.
    gen._render = () => {}; gen._saveConfig = () => {};
    gen._variations = [{ layers: [], buffer: null }];
    const vt1 = gen._varyToken;
    gen._seedFromArchetype('pickup');
    assert.deepEqual(gen._variations, []);
    assert.ok(gen._varyToken > vt1);

    gen._variations = [{ layers: [], buffer: null }];
    const vt2 = gen._varyToken;
    gen._applyRecipe({ archetype: 'laser' });
    assert.deepEqual(gen._variations, []);
    assert.ok(gen._varyToken > vt2);
});

test('Finding 8: _currentSound evicts rejected renders and _refreshVisualizers drops stale draws', async () => {
    const M = loadSfx();
    const gen = new M.SoundEffectGenerator();
    let calls = 0;
    gen._renderSound = async () => {
        calls++;
        if (calls === 1) throw new Error('transient');
        return { buffer: makeBuf([new Float32Array(10)], 8000), peak: 0.5, looped: false };
    };
    await assert.rejects(() => gen._currentSound(), /transient/);
    assert.equal(gen._sound, null, 'failed render promise evicted from cache');
    const ok = await gen._currentSound();
    assert.equal(ok.peak, 0.5, 'subsequent call retries and succeeds');

    // Stale visualizer render does not overwrite newer one.
    const drawn = [];
    let resolveFirst;
    gen._drawWaveform = buf => drawn.push(buf.tag);
    gen._drawSpectrum = () => {};
    gen.root = { querySelector: s => (s === '.rr-sfx-toolbar' ? {} : null) };
    let renderCall = 0;
    gen._currentSound = () => {
        renderCall++;
        if (renderCall === 1) return new Promise(r => { resolveFirst = r; });
        return Promise.resolve({ buffer: { tag: 'new', length: 8000, sampleRate: 8000 }, peak: 0.5 });
    };
    gen._refreshVisualizers();
    await new Promise(r => setTimeout(r, 100)); // triggers first timer, awaiting resolveFirst
    gen._refreshVisualizers();
    await new Promise(r => setTimeout(r, 100)); // triggers second timer, finishes 'new'
    resolveFirst({ buffer: { tag: 'old', length: 8000, sampleRate: 8000 }, peak: 0.5 });
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(drawn, ['new'], 'stale visualizer render ignored');
});

test('Finding 8: _loadConfig clamps bpm/pattern and persists muted state across config & designs', t => {
    const project = tempProject(t);
    const M = loadSfx();
    const cfgDir = path.join(project.path, 'forge', 'sound_effect_generator');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({
        activeArchetypeId: 'coin',
        bpm: 0,
        pattern: ['0,0', '99,99', 'bad', null, '2,15', '0,0'],
        muted: true,
        layers: [{ params: { baseFreq: 1319 }, seed: 7, muted: true }]
    }));
    const gen = new M.SoundEffectGenerator();
    gen._render = () => {};
    gen.renderInto({ innerHTML: '', querySelector: () => null }, { getCurrentProject: () => project });
    assert.equal(gen.bpm, 40, 'bpm clamped to min 40');
    assert.deepEqual([...gen.pattern], ['0,0', '2,15'], 'invalid pattern entries stripped');
    assert.equal(gen.layers[0].muted, true, 'layer 0 muted restored from config');
    assert.equal(gen.layers[1].muted, true, 'layer 1 muted restored from config');

    // Design recipe round-trip preserves muted state for layer 0 and layers 1..3.
    const recipe = gen.designRecipe();
    assert.equal(recipe.muted, true);
    assert.equal(recipe.layers[0].muted, true);
    const fresh = new M.SoundEffectGenerator();
    fresh._render = () => {}; fresh._saveConfig = () => {};
    fresh._applyRecipe(recipe);
    assert.equal(fresh.layers[0].muted, true);
    assert.equal(fresh.layers[1].muted, true);
});

test('Finding 8: sfxLimit/sfxLevel sanitize NaN/Infinity and cap noise-floor makeup gain', () => {
    const M = loadSfx();
    const layers = [{ params: { ...M.SFX_BASE, volume: 1 } }];
    const bad = makeBuf([new Float32Array([0.1, NaN, Infinity, -Infinity, -0.2])]);
    const p1 = M.sfxLimit(bad);
    assert.ok(Math.abs(p1 - 0.2) < 1e-6);
    assert.ok(Array.from(bad.getChannelData(0)).every(Number.isFinite), 'sfxLimit zeroed non-finite samples');

    const bad2 = makeBuf([new Float32Array([NaN, Infinity, 0.25, -0.25])]);
    M.sfxLevel(bad2, layers);
    assert.ok(Array.from(bad2.getChannelData(0)).every(Number.isFinite), 'sfxLevel zeroed non-finite samples');

    // Tiny filter-crossover leakage (2e-5) must NOT be amplified to 0.98!
    const leak = makeBuf([new Float32Array([2e-5, -2e-5, 1e-5])]);
    const outPeak = M.sfxLevel(leak, layers);
    assert.ok(outPeak < 0.01, `makeup gain capped (peak ${outPeak} << 0.98)`);
});

test('Finding 8: _saveSfx sanitizes Web names, confirms overwrite, normalizes Desktop extension & writes atomically', async t => {
    const project = tempProject(t);
    const M = loadSfx();
    assert.equal(M.sfxSafeFileName('../../evil/name:*.wav'), 'evilname');
    assert.equal(M.sfxSafeFileName('../..'), '');
    assert.equal(M.sfxNormalizeSavePath('/tmp/boom.WAV', '.ogg'), '/tmp/boom.ogg');
    assert.equal(M.sfxNormalizeSavePath('/tmp/boom.OGG', '.ogg'), '/tmp/boom.ogg');
    assert.equal(M.sfxNormalizeSavePath('/tmp/boom', '.wav'), '/tmp/boom.wav');

    // Web mode: sanitizes traversal name and asks confirm before overwriting existing file.
    const seDir = path.join(project.path, 'audio', 'se');
    fs.mkdirSync(seDir, { recursive: true });
    fs.writeFileSync(path.join(seDir, 'zap.wav'), 'old');
    let confirmCalls = 0, savedPayload = null;
    let confirmAnswer = false;
    const webM = loadSfx({
        RRDialog: { confirm: async () => { confirmCalls++; return confirmAnswer; }, alert() {} },
        window: {
            addEventListener() {}, removeEventListener() {},
            RRAudioExport: AudioExport,
            RPGReactorHost: {
                mode: 'web',
                fs,
                async saveFile(args) { savedPayload = args; return { path: args.projectPath, project: true }; }
            }
        }
    });
    const wgen = new webM.SoundEffectGenerator();
    wgen.projectController = { getCurrentProject: () => project };
    wgen.saveFormat = 'wav';
    wgen._formatChosen = true;
    wgen._renderSound = async () => ({ buffer: makeBuf([new Float32Array(100)], 8000), peak: 0.5, looped: false });
    wgen.root = { querySelector: s => (s === '.rr-sfx-name' ? { value: '../../zap.wav' } : null) };
    await wgen._saveSfx();
    assert.equal(confirmCalls, 1, 'confirmed overwrite in Web mode');
    assert.equal(savedPayload, null, 'aborted save when overwrite declined');

    confirmAnswer = true;
    await wgen._saveSfx();
    assert.equal(savedPayload.projectPath, path.join(seDir, 'zap.wav'), 'sanitized path stayed inside audio/se/');

    // Desktop mode: normalizes uppercase .WAV to .wav and writes atomically via RRWriteFileAtomicSync.
    const atomicWrites = [];
    let changeHandler = null;
    const fakePicker = {
        style: {},
        setAttribute() {},
        addEventListener(ev, fn) { if (ev === 'change') changeHandler = fn; },
        remove() {},
        click() { changeHandler({ target: { files: [{ path: path.join(seDir, 'Hero.WAV') }] } }); }
    };
    const deskM = loadSfx({
        window: {
            addEventListener() {}, removeEventListener() {},
            RRAudioExport: AudioExport,
            RRWriteFileAtomicSync: (io, target, data) => { atomicWrites.push(target); io.writeFileSync(target, data); }
        },
        document: {
            addEventListener() {}, removeEventListener() {},
            body: { appendChild() {} },
            createElement: () => fakePicker
        }
    });
    const dgen = new deskM.SoundEffectGenerator();
    dgen.projectController = { getCurrentProject: () => project };
    dgen.saveFormat = 'wav';
    dgen._formatChosen = true;
    dgen._renderSound = async () => ({ buffer: makeBuf([new Float32Array(100)], 8000), peak: 0.5, looped: false });
    dgen.root = { querySelector: s => (s === '.rr-sfx-name' ? { value: 'Hero' } : null) };
    await dgen._saveSfx(true);
    assert.deepEqual(atomicWrites, [path.join(seDir, 'Hero.wav')], 'Save As: normalized .WAV -> .wav and wrote atomically');
    assert.ok(fs.existsSync(path.join(seDir, 'Hero.wav')));
    // Save to Project: straight into audio/se/ under the name, no dialog; asks before overwriting.
    let asked = 0;
    dgen.root = { querySelector: s => (s === '.rr-sfx-name' ? { value: 'Shatter' } : null) };
    await dgen._saveSfx(false);
    assert.deepEqual(atomicWrites.slice(1), [path.join(seDir, 'Shatter.wav')]);
    const deskAsk = loadSfx({
        RRDialog: { confirm: async () => { asked++; return false; }, alert() {} },
        window: { addEventListener() {}, removeEventListener() {}, RRAudioExport: AudioExport, RRWriteFileAtomicSync: (io, target, data) => { atomicWrites.push(target); io.writeFileSync(target, data); } }
    });
    const again = new deskAsk.SoundEffectGenerator();
    Object.assign(again, { projectController: dgen.projectController, saveFormat: 'wav', _formatChosen: true, _renderSound: dgen._renderSound, root: dgen.root });
    await again._saveSfx(false);
    assert.equal(asked, 1, 'asked before overwriting');
    assert.equal(atomicWrites.length, 2, 'declined: nothing written');
});

test('Finding 8: every archetype has all numeric params strictly within PARAM_SCHEMA bounds', () => {
    const M = loadSfx();
    for (const a of M.ARCHETYPES) {
        for (const p of [a.params, ...a.layers]) {
            for (const s of M.PARAM_SCHEMA) {
                if (s.type !== 'slider') continue;
                assert.ok(p[s.key] >= s.min && p[s.key] <= s.max, `${a.id}.${s.key} = ${p[s.key]} within [${s.min}, ${s.max}]`);
            }
        }
    }
});
