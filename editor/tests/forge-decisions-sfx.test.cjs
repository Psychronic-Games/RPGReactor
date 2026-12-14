'use strict';
// Regression tests for SoundEffectGenerator decisions:
// - Decision 2 caller: refresh Group dropdown after deleting a design in the Open gallery
// - Decision 4: Web mode audio folder picker (SE / BGS / ME / BGM) & accurate hint
// - Decision 5: Pattern mode disables Loop & Pitch Slide, blocks empty-pattern Play/Bake;
//               Loop mode Make variations uses loop padding/splice & loops preview playback
// - Decision 6: Allow subOsc on noise waveform (Hit/Hurt, Footstep, Magic Fire, Magic Thunder)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const AudioExport = require(path.join(__dirname, '..', 'src', 'forge', 'SoundEffectGenerator', 'AudioExport.js'));
const sfxSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'forge', 'SoundEffectGenerator', 'SoundEffectGenerator.js'), 'utf8');
const escapeHtml = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

globalThis.rrEscapeHtml = escapeHtml;
globalThis.RRDialog = { confirm: async () => true, prompt: async () => null, alert() {} };
const RRForgeDesigns = require(path.join(__dirname, '..', 'src', 'forge', 'ForgeDesigns.js'));

const SFX_NAMES = [
    'SoundEffectGenerator', 'SfxSynth', 'ARCHETYPES', 'PARAM_SCHEMA', 'SFX_BASE',
    'SFX_AUDIO_FOLDERS', 'sfxUnused', 'sfxMakeLoop', 'sfxLoopPad', 'sfxRandom'
];

function loadSfx(overrides = {}) {
    const win = overrides.window || { addEventListener() {}, removeEventListener() {}, RRAudioExport: AudioExport };
    const doc = overrides.document || { addEventListener() {}, removeEventListener() {}, body: { appendChild() {} }, createElement() { return {}; } };
    const dialog = overrides.RRDialog || { confirm: async () => true, prompt: async () => null, alert() {} };
    const forgeDesigns = overrides.RRForgeDesigns || RRForgeDesigns;
    const globals = {
        window: win,
        document: doc,
        require: overrides.require || require,
        RRForgeDesigns: forgeDesigns,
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

function makeBuf(channels, sampleRate = 8000) {
    return {
        numberOfChannels: channels.length,
        length: channels[0].length,
        sampleRate,
        duration: channels[0].length / sampleRate,
        getChannelData: c => channels[c]
    };
}

function tempProject(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-sfx-dec-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return { path: dir, name: 'dec' };
}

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
        const started = [];
        const stopped = [];
        const n = {
            kind, type: 'sine',
            frequency: makeParam(), gain: makeParam(), Q: makeParam(), playbackRate: makeParam(), delayTime: makeParam(),
            connections, started, stopped,
            connect(target) { connections.push(target); return target; },
            start(t) { started.push(t); },
            stop(t) { stopped.push(t); },
            setPeriodicWave() {}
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

// ── Decision 2 caller: Refresh Group dropdown after deleting design ───────────

test('Decision 2 caller: deleting last design in a group resets designGroup and refreshes dropdown', async t => {
    const project = tempProject(t);
    const designsDir = path.join(project.path, 'forge', 'sound_effect_generator', 'designs');
    const groupDir = path.join(designsDir, 'Weapons');
    fs.mkdirSync(groupDir, { recursive: true });
    fs.writeFileSync(path.join(groupDir, 'Slash.json'), JSON.stringify({ builder: 'sound', recipe: { archetype: 'custom' } }));

    // Simulate RRForgeDesigns.remove also pruning empty group folder (Decision 2).
    const mockDesigns = {
        ...RRForgeDesigns,
        async remove(base, group, name, tr) {
            const ok = await RRForgeDesigns.remove(base, group, name, tr);
            if (ok && group) {
                const gd = path.join(base, group);
                if (fs.existsSync(gd) && fs.readdirSync(gd).length === 0) fs.rmdirSync(gd);
            }
            return ok;
        }
    };

    const M = loadSfx({ RRForgeDesigns: mockDesigns });
    const gen = new M.SoundEffectGenerator();
    gen.projectController = { getCurrentProject: () => project };
    gen.designGroup = 'Weapons';
    gen._openedDesign = { group: 'Weapons', name: 'Slash' };

    const groupSelect = { innerHTML: '', value: 'Weapons' };
    const galleryBox = { hidden: true, innerHTML: '', onclick: null };
    gen.root = {
        querySelector: s => (s === '.rr-c3d-gallery' ? galleryBox : s === '.rr-sfx-design-group' ? groupSelect : null)
    };

    gen._showGallery();
    assert.equal(typeof galleryBox.onclick, 'function');

    // Trigger click on the delete button for Weapons/Slash.
    const deleteBtn = { dataset: { delete: 'Slash', group: 'Weapons' } };
    galleryBox.onclick({
        target: { closest: sel => (sel === '[data-delete]' ? deleteBtn : null) }
    });
    await new Promise(r => setTimeout(r, 20));

    assert.equal(gen._openedDesign, null, 'cleared _openedDesign for deleted design');
    assert.equal(gen.designGroup, '', 'reset designGroup when deleted group no longer exists');
    assert.equal(groupSelect.value, '', 'group dropdown reset to No Group');
    assert.doesNotMatch(groupSelect.innerHTML, /Weapons/, 'removed empty group disappeared from dropdown');
});

test('Decision 2 caller: deleting one design from a group with remaining designs keeps designGroup', async t => {
    const project = tempProject(t);
    const designsDir = path.join(project.path, 'forge', 'sound_effect_generator', 'designs');
    const groupDir = path.join(designsDir, 'Magic');
    fs.mkdirSync(groupDir, { recursive: true });
    fs.writeFileSync(path.join(groupDir, 'Fire.json'), JSON.stringify({ builder: 'sound', recipe: { archetype: 'custom' } }));
    fs.writeFileSync(path.join(groupDir, 'Ice.json'), JSON.stringify({ builder: 'sound', recipe: { archetype: 'custom' } }));

    const M = loadSfx();
    const gen = new M.SoundEffectGenerator();
    gen.projectController = { getCurrentProject: () => project };
    gen.designGroup = 'Magic';

    const groupSelect = { innerHTML: '', value: 'Magic' };
    const galleryBox = { hidden: true, innerHTML: '', onclick: null };
    gen.root = {
        querySelector: s => (s === '.rr-c3d-gallery' ? galleryBox : s === '.rr-sfx-design-group' ? groupSelect : null)
    };

    gen._showGallery();
    const deleteBtn = { dataset: { delete: 'Fire', group: 'Magic' } };
    galleryBox.onclick({
        target: { closest: sel => (sel === '[data-delete]' ? deleteBtn : null) }
    });
    await new Promise(r => setTimeout(r, 20));

    assert.equal(gen.designGroup, 'Magic', 'kept designGroup when group still exists');
    assert.equal(groupSelect.value, 'Magic');
    assert.match(groupSelect.innerHTML, /Magic/);
});

// ── Decision 4: Web mode audio folder picker ──────────────────────────────────

test('Decision 4: Web mode renders SE/BGS/ME/BGM picker, defaults to bgs when loop is checked, and updates hint', t => {
    const project = tempProject(t);
    const webM = loadSfx({
        window: { addEventListener() {}, removeEventListener() {}, RRAudioExport: AudioExport, RPGReactorHost: { mode: 'web' } }
    });
    const gen = new webM.SoundEffectGenerator();
    gen._wireEvents = () => {};
    gen._filterSidebar = () => {};
    gen._drawGraphs = () => {};
    gen._drawVariations = () => {};
    gen._refreshVisualizers = () => {};
    gen.root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], contains: () => false };
    gen.projectController = { getCurrentProject: () => project };

    // Non-looping default -> SE
    gen.loop = false;
    gen._render();
    assert.match(gen.root.innerHTML, /class="rr-sfx-folder rr-input"/);
    assert.match(gen.root.innerHTML, /<option value="se" selected>SE<\/option>/);
    assert.match(gen.root.innerHTML, /<option value="bgs">BGS<\/option>/);
    assert.match(gen.root.innerHTML, /<option value="me">ME<\/option>/);
    assert.match(gen.root.innerHTML, /<option value="bgm">BGM<\/option>/);
    assert.match(gen.root.innerHTML, /saves to audio\/se\/ in your project/);
    assert.doesNotMatch(gen.root.innerHTML, /pick any location in the dialog/);

    // Loop checked (without explicit user choice) -> defaults to BGS
    gen.loop = true;
    gen._render();
    assert.equal(gen._effectiveSaveFolder(), 'bgs');
    assert.match(gen.root.innerHTML, /<option value="bgs" selected>BGS<\/option>/);
    assert.match(gen.root.innerHTML, /saves to audio\/bgs\/ in your project/);

    // Explicit user choice persists across loop toggle
    gen.saveFolder = 'me';
    gen._folderChosen = true;
    gen.loop = false;
    assert.equal(gen._effectiveSaveFolder(), 'me');
    gen._render();
    assert.match(gen.root.innerHTML, /<option value="me" selected>ME<\/option>/);
    assert.match(gen.root.innerHTML, /saves to audio\/me\/ in your project/);

    // Desktop has the folder too (owner, 2026-12-13: Save to Project and Save As, as the Music Generator has)
    const deskM = loadSfx();
    const dgen = new deskM.SoundEffectGenerator();
    dgen._wireEvents = () => {};
    dgen._filterSidebar = () => {};
    dgen._drawGraphs = () => {};
    dgen._drawVariations = () => {};
    dgen._refreshVisualizers = () => {};
    dgen.root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], contains: () => false };
    dgen._render();
    assert.match(dgen.root.innerHTML, /class="rr-sfx-folder rr-input"/);
    assert.match(dgen.root.innerHTML, /saves to audio\/se\/ in your project/);
    assert.match(dgen.root.innerHTML, /class="rr-sfx-save-as rr-btn-chip"[^>]*>Save As…</);
    assert.match(dgen.root.innerHTML, /class="rr-sfx-save rr-btn-chip rr-sfx-primary"[^>]*>Save to Project</);
    assert.doesNotMatch(dgen.root.innerHTML, /Bake &amp; Save|Bake & Save/);
});

test('Decision 4: Web mode _saveSfx saves into audio/${folder}/${safeName}.${ext} for se, bgs, me, bgm', async t => {
    const project = tempProject(t);
    const saved = [];
    const statusEl = { textContent: '', style: {} };
    const webM = loadSfx({
        window: {
            addEventListener() {}, removeEventListener() {},
            RRAudioExport: AudioExport,
            RPGReactorHost: {
                mode: 'web',
                fs,
                async saveFile(args) { saved.push(args); return { path: args.projectPath, project: true }; }
            }
        }
    });
    const gen = new webM.SoundEffectGenerator();
    gen.projectController = { getCurrentProject: () => project };
    gen.saveFormat = 'wav';
    gen._formatChosen = true;
    gen._renderSound = async () => ({ buffer: makeBuf([new Float32Array(100)], 8000), peak: 0.5, looped: gen.loop });
    gen.root = {
        querySelector: s => (s === '.rr-sfx-name' ? { value: 'RainLoop' } : s === '.rr-sfx-save-status' ? statusEl : null)
    };

    // Loop on -> saves to audio/bgs/
    gen.loop = true;
    await gen._saveSfx();
    assert.equal(saved[0].projectPath, path.join(project.path, 'audio', 'bgs', 'RainLoop.wav'));
    assert.match(statusEl.textContent, /Saved: audio\/bgs\/RainLoop\.wav/);

    // Explicit BGM -> saves to audio/bgm/
    gen.saveFolder = 'bgm';
    gen._folderChosen = true;
    await gen._saveSfx();
    assert.equal(saved[1].projectPath, path.join(project.path, 'audio', 'bgm', 'RainLoop.wav'));
    assert.match(statusEl.textContent, /Saved: audio\/bgm\/RainLoop\.wav/);

    // Explicit ME -> saves to audio/me/
    gen.saveFolder = 'me';
    await gen._saveSfx();
    assert.equal(saved[2].projectPath, path.join(project.path, 'audio', 'me', 'RainLoop.wav'));
    assert.match(statusEl.textContent, /Saved: audio\/me\/RainLoop\.wav/);
    clearTimeout(gen._saveStatusTimer);
});

// ── Decision 5: Pattern mode controls & empty-pattern guards ──────────────────

test('Decision 5: Pattern mode disables Loop checkbox and Pitch Slide slider in sfxUnused and rendered UI', () => {
    const M = loadSfx();
    const sine = { ...M.SFX_BASE, waveform: 'sine' };
    assert.equal(M.sfxUnused('freqSlide', sine, 1, 'sound'), false);
    assert.equal(M.sfxUnused('freqSlide', sine, 1, 'pattern'), true);

    const gen = new M.SoundEffectGenerator();
    gen._wireEvents = () => {};
    gen._filterSidebar = () => {};
    gen._drawGraphs = () => {};
    gen._drawVariations = () => {};
    gen._refreshVisualizers = () => {};
    gen.root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], contains: () => false };

    gen.mode = 'pattern';
    gen._render();
    assert.match(gen.root.innerHTML, /class="rr-sfx-loop"[^>]*disabled/, 'Loop checkbox disabled in Pattern mode');
    assert.match(gen.root.innerHTML, /class="rr-sfx-check is-off"/, 'Loop label greyed out in Pattern mode');
    assert.match(gen.root.innerHTML, /class="rr-gen-param rr-sfx-p is-off" data-key="freqSlide"/, 'Pitch Slide row marked is-off in Pattern mode');
    assert.match(gen.root.innerHTML, /class="rr-sfx-param rr-range" data-key="freqSlide"[^>]*disabled/, 'Pitch Slide slider disabled in Pattern mode');

    // Sound mode keeps them enabled
    gen.mode = 'sound';
    gen._render();
    assert.doesNotMatch(gen.root.innerHTML, /class="rr-sfx-loop"[^>]*disabled/);
    assert.match(gen.root.innerHTML, /class="rr-gen-param rr-sfx-p" data-key="freqSlide"/);
    assert.doesNotMatch(gen.root.innerHTML, /class="rr-sfx-param rr-range" data-key="freqSlide"[^>]*disabled/);
});

test('Decision 5: Pattern mode with 0 notes shows status message instead of playing or baking single-sound mode', async t => {
    const project = tempProject(t);
    const M = loadSfx();
    const gen = new M.SoundEffectGenerator();
    gen.projectController = { getCurrentProject: () => project };
    gen.mode = 'pattern';
    gen.pattern.clear();

    let rendered = 0, played = 0, stopped = 0;
    gen._renderSound = async () => { rendered++; return { buffer: makeBuf([new Float32Array(100)]), peak: 0.5, looped: false }; };
    gen.synth.playBuffer = () => { played++; };
    gen.synth.stop = () => { stopped++; };

    const statusEl = { textContent: '', style: {} };
    gen.root = {
        querySelector: s => (s === '.rr-sfx-play' ? {} : s === '.rr-sfx-save-status' ? statusEl : s === '.rr-sfx-name' ? { value: 'EmptyPat' } : null),
        querySelectorAll: () => []
    };

    await gen._play();
    assert.equal(rendered, 0, 'Play did not render single sound when pattern is empty');
    assert.equal(played, 0, 'Play did not start audio when pattern is empty');
    assert.equal(stopped, 1, 'Play stopped any existing playback');
    assert.match(statusEl.textContent, /Place at least one note in the pattern first\./);

    statusEl.textContent = '';
    await gen._saveSfx();
    assert.equal(rendered, 0, 'Bake did not render single sound when pattern is empty');
    assert.match(statusEl.textContent, /Place at least one note in the pattern first\./);
    clearTimeout(gen._saveStatusTimer);
});

// ── Decision 5: Loop mode Make variations & preview playback ──────────────────

test('Decision 5: Loop mode _makeVariations uses sfxLoopPad + sfxMakeLoop and _playVariation loops preview', async () => {
    const M = loadSfx({ AudioBuffer: MockAudioBuffer });
    const gen = new M.SoundEffectGenerator();
    const arch = M.ARCHETYPES.find(a => a.id === 'alarm');
    gen.layers = [arch.params, ...arch.layers].map(p => ({ params: { ...p }, seed: 1, muted: false }));
    gen.loop = true;
    gen.revRate = 1.25;
    gen.root = { querySelector: () => null };

    const rate = 8000;
    const observedSustains = [];
    gen.synth.renderOffline = async layers => {
        const p = layers[0].params;
        observedSustains.push(p.sustain);
        const total = Math.ceil((p.attack + p.decay + p.sustain + p.release + 0.05) * rate);
        const ch = new Float32Array(total);
        // Sine wave at 2.5 Hz (alarm LFO rate) to verify seamless loop splicing.
        for (let i = 0; i < total; i++) ch[i] = Math.sin(2 * Math.PI * 2.5 * (i / rate)) * 0.5;
        return makeBuf([ch], rate);
    };

    await gen._makeVariations();
    assert.equal(gen._variations.length, 8, 'generated 8 looped variations');
    const expectedLen = Math.floor(arch.params.sustain * rate);
    for (let i = 0; i < 8; i++) {
        const v = gen._variations[i];
        assert.ok(observedSustains[i] > arch.params.sustain, `variation ${i} rendered with sfxLoopPad padding`);
        assert.equal(v.layers[0].params.sustain, arch.params.sustain, `variation ${i} keeps unpadded sustain for Use`);
        assert.equal(v.looped, true, `variation ${i} marked looped`);
        assert.equal(v.buffer.length, expectedLen, `variation ${i} spliced to exact sustain length`);
        const d = v.buffer.getChannelData(0);
        assert.ok(Math.abs(d[0] - d[d.length - 1]) < 0.05, `variation ${i} is phase-continuous across loop splice`);
    }

    const playCalls = [];
    gen.synth.playBuffer = (buf, opts) => playCalls.push({ buf, opts });
    gen._playVariation(0);
    assert.equal(playCalls.length, 1);
    assert.equal(playCalls[0].buf, gen._variations[0].buffer);
    assert.deepEqual(playCalls[0].opts, { loop: true, rate: 1.25 }, 'looped variation preview passes { loop: true, rate }');

    // Non-loop mode plays without looping
    gen.loop = false;
    gen._playVariation(0);
    assert.deepEqual(playCalls[1].opts, { loop: false, rate: 1 });
});

// ── Decision 6: Allow subOsc on noise waveform ────────────────────────────────

test('Decision 6: SfxSynth._buildGraph plays subOsc on noise waveform for Hit/Hurt, Footstep, Magic Fire, Magic Thunder', () => {
    const M = loadSfx();
    const synth = new M.SfxSynth();

    for (const id of ['hit', 'footstep', 'magic-fire', 'magic-thunder']) {
        const arch = M.ARCHETYPES.find(a => a.id === id);
        assert.equal(arch.params.waveform, 'noise', `${id} uses noise waveform`);
        assert.ok(arch.params.subOscLevel > 0, `${id} configures subOscLevel > 0`);

        const { ctx, created } = makeRecordingCtx();
        synth._buildGraph(ctx, arch.params, 0, ctx.createGain(), M.sfxRandom(1));

        // 1 noise BufferSource + 1 sine subOscillator (plus optional tremolo LFO for magic-fire).
        const subOsc = created.oscillators.find(o => o.type === 'sine' && o.frequency.events.length > 0);
        assert.ok(subOsc, `${id} builds sine subOsc with pitch envelope on noise waveform`);
        const expectedRatio = Math.pow(2, arch.params.subOscDetune / 12);
        const expectedBase = arch.params.baseFreq * expectedRatio;
        const expectedStart = Math.max(20, expectedBase * Math.pow(2, (arch.params.pitchPeak || 0) / 12));
        assert.ok(Math.abs(subOsc.frequency.events[0].v - expectedStart) < 1e-6, `${id} subOsc starts at ${expectedStart} Hz`);
        assert.ok(subOsc.started.length === 1 && subOsc.stopped.length === 1, `${id} subOsc started and stopped`);

        // sfxUnused must not grey out subOscLevel / subOscDetune / baseFreq / freqSlide on these archetypes.
        assert.equal(M.sfxUnused('subOscLevel', arch.params, 1), false, `${id} subOscLevel active`);
        assert.equal(M.sfxUnused('subOscDetune', arch.params, 1), false, `${id} subOscDetune active`);
        assert.equal(M.sfxUnused('baseFreq', arch.params, 1), false, `${id} baseFreq active`);
        assert.equal(M.sfxUnused('freqSlide', arch.params, 1, 'sound'), false, `${id} freqSlide active in sound mode`);
        assert.equal(M.sfxUnused('freqSlide', arch.params, 1, 'pattern'), true, `${id} freqSlide greyed out in pattern mode`);
    }

    // Pure noise (subOscLevel === 0) still creates zero oscillators, and karplus still ignores subOscLevel.
    const pureNoise = makeRecordingCtx();
    synth._buildGraph(pureNoise.ctx, { ...M.SFX_BASE, waveform: 'noise', subOscLevel: 0, reverb: 0 }, 0, pureNoise.ctx.createGain(), M.sfxRandom(1));
    assert.equal(pureNoise.created.oscillators.length, 0, 'noise with subOscLevel=0 creates no oscillator');

    const karplus = makeRecordingCtx();
    synth._buildGraph(karplus.ctx, { ...M.SFX_BASE, waveform: 'karplus', subOscLevel: 0.5, reverb: 0 }, 0, karplus.ctx.createGain(), M.sfxRandom(1));
    assert.equal(karplus.created.oscillators.length, 0, 'karplus still does not create subOsc');
    assert.equal(M.sfxUnused('subOscLevel', { ...M.SFX_BASE, waveform: 'karplus', subOscLevel: 0.5 }, 1), true);
});
