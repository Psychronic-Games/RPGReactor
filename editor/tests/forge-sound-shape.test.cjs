'use strict';
// Sound Effect Generator (src/forge/SoundEffectGenerator/SoundEffectGenerator.js): the list of sounds and its
// sections, sliders that give the low end most of their travel, typed values, layers, loops, the loudness a sound is
// baked at, Quick Shape, undo, and the page in the Forge generators' theme.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/forge/SoundEffectGenerator/SoundEffectGenerator.js'), 'utf8');
const escapeHtml = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
globalThis.rrEscapeHtml = escapeHtml;
globalThis.RRDialog = { confirm: async () => true, prompt: async () => null, alert() {} };
const RRForgeDesigns = require('../src/forge/ForgeDesigns.js');

const NAMES = ['SoundEffectGenerator', 'SfxSynth', 'ARCHETYPES', 'PARAM_SCHEMA', 'SFX_BASE', 'SFX_CATEGORIES', 'SFX_MAX_LAYERS', 'SFX_QUICK',
    'sfxSnap', 'sfxToPos', 'sfxFromPos', 'sfxDigits', 'sfxUnused', 'sfxJitter', 'sfxStarts', 'sfxLevel', 'sfxLimit', 'sfxMakeLoop', 'sfxFFT',
    'sfxSpectrogram', 'sfxCleanRecipe', 'sfxDuration', 'sfxTail', 'sfxRandom', 'sfxFillNoise', 'makeCrushCurve', 'sfxRgb'];
const M = (() => {
    const globals = {
        window: { addEventListener() {}, removeEventListener() {} },
        document: { addEventListener() {}, removeEventListener() {} },
        require, RRForgeDesigns, RRDialog: globalThis.RRDialog, rrEscapeHtml: escapeHtml, Buffer,
        console: { ...console, error() {}, warn() {} }
    };
    const names = Object.keys(globals);
    return new Function(...names, `${source}\n;return { ${NAMES.join(', ')} };`)(...names.map(n => globals[n]));
})();
const schemaOf = key => M.PARAM_SCHEMA.find(s => s.key === key);

function tempProject(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-sfx-shape-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return { path: dir, name: 'p' };
}

/** A generator mounted on a project with its page stubbed. */
function mounted(project) {
    const gen = new M.SoundEffectGenerator();
    gen._render = () => {};
    gen._designPicture = async () => Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    gen.renderInto({ innerHTML: '', querySelector: () => null }, { getCurrentProject: () => project });
    return gen;
}

/** A buffer as the browser's AudioBuffer answers. */
function buffer(channels, sampleRate = 44100) {
    return { numberOfChannels: channels.length, length: channels[0].length, sampleRate, getChannelData: c => channels[c] };
}

test('every sound is whole: a section of the list, values on its sliders, at most four layers, and vehicles are there', () => {
    const ids = new Set();
    for (const a of M.ARCHETYPES) {
        assert.ok(!ids.has(a.id), `${a.id} once`);
        ids.add(a.id);
        assert.ok(M.SFX_CATEGORIES.includes(a.category), `${a.id}: ${a.category}`);
        assert.ok(a.layers.length <= M.SFX_MAX_LAYERS - 1, a.id);
        for (const params of [a.params, ...a.layers]) {
            for (const schema of M.PARAM_SCHEMA) {
                const value = params[schema.key];
                if (schema.type === 'select') assert.ok(schema.options.some(o => o.value === value), `${a.id}.${schema.key} = ${value}`);
                // Two of the first sounds carry a vibrato rate of 0 with no vibrato: opening one holds it to the slider.
                else if (!(schema.key === 'vibratoRate' && params.vibratoDepth === 0)) assert.ok(value >= schema.min && value <= schema.max, `${a.id}.${schema.key} = ${value}`);
            }
            assert.ok(M.sfxDuration(params) > 0.02, `${a.id} lasts`);
        }
        // A loop is cut from the first layer's sustain: there must be enough of it.
        if (a.loop) assert.ok(a.params.sustain >= 1, `${a.id} holds long enough to loop`);
        for (const key of a.lockedParams) assert.ok(schemaOf(key), `${a.id} locks ${key}`);
    }
    const vehicles = M.ARCHETYPES.filter(a => a.category === 'Vehicles');
    assert.ok(vehicles.length >= 15);
    for (const id of ['veh-engine-idle', 'veh-horn', 'veh-helicopter', 'veh-takeoff', 'veh-landing']) assert.ok(ids.has(id), id);
    assert.ok(vehicles.some(a => a.loop) && vehicles.some(a => a.layers.length), 'engine loops and layered vehicles');
    for (const category of M.SFX_CATEGORIES) assert.ok(M.ARCHETYPES.some(a => a.category === category), `${category} has sounds`);
    // The first sounds are still there under their ids: saved designs name them.
    for (const id of ['custom', 'pickup', 'laser', 'explosion', 'hit', 'sword-swing', 'door', 'magic-heal', 'inst-piano']) assert.ok(ids.has(id), id);
    assert.equal(M.ARCHETYPES[0].id, 'custom');
});

test('a slider gives the low end most of its travel, and a point of it is a value on its step', () => {
    for (const schema of M.PARAM_SCHEMA) {
        if (schema.type !== 'slider') continue;
        assert.equal(M.sfxFromPos(schema, 0), schema.min, schema.key);
        assert.ok(Math.abs(M.sfxFromPos(schema, 1) - schema.max) < schema.step, schema.key);
        let last = -Infinity;
        for (let i = 0; i <= 1000; i += 25) {
            const value = M.sfxFromPos(schema, i / 1000);
            assert.ok(value >= last && value >= schema.min && value <= schema.max, `${schema.key} rises along its travel`);
            last = value;
        }
        for (const value of [schema.min, schema.max, (schema.min + schema.max) / 2]) {
            assert.ok(Math.abs(M.sfxFromPos(schema, M.sfxToPos(schema, value)) - value) <= schema.step, `${schema.key} ${value} and back`);
        }
        assert.ok(typeof schema.lo === 'string' && typeof schema.hi === 'string' && schema.lo && schema.hi, `${schema.key} says what its ends sound like`);
        assert.ok(typeof schema.description === 'string' && schema.description.length > 10, schema.key);
    }
    // Half way along Attack is an eighth of its range, half way along the pitch is the range's middle by ear.
    assert.equal(M.sfxFromPos(schemaOf('attack'), 0.5), 0.25);
    assert.ok(Math.abs(M.sfxFromPos(schemaOf('baseFreq'), 0.5) - Math.sqrt(20 * 4000)) < 0.01);
    assert.equal(M.sfxSnap(schemaOf('pitchPeak'), 3.3), 3.5);
    assert.equal(M.sfxSnap(schemaOf('attack'), -4), 0);
    assert.equal(M.sfxSnap(schemaOf('volume'), 9), 1);
    assert.deepEqual(['volume', 'attack', 'baseFreq', 'ksDampening', 'lowpassFreq'].map(key => M.sfxDigits(schemaOf(key))), [2, 3, 2, 4, 0]);
});

test('a parameter that does nothing for the sound as it stands is known, so the page can grey it out', () => {
    const p = { ...M.SFX_BASE, waveform: 'noise' };
    for (const key of ['squareDuty', 'ksDampening', 'subOscLevel', 'fmDepth', 'baseFreq', 'freqSlide', 'pitchPeak', 'vibratoDepth', 'noiseMix', 'delay']) assert.equal(M.sfxUnused(key, p, 1), true, key);
    for (const key of ['volume', 'attack', 'lowpassFreq', 'noiseColor', 'reverb', 'echoMix']) assert.equal(M.sfxUnused(key, p, 1), false, key);
    const square = { ...M.SFX_BASE, waveform: 'square' };
    assert.equal(M.sfxUnused('squareDuty', square, 1), false);
    assert.equal(M.sfxUnused('fmRatio', square, 1), true, 'no FM, so its ratio does nothing');
    assert.equal(M.sfxUnused('fmRatio', { ...square, fmDepth: 1 }, 1), false);
    assert.equal(M.sfxUnused('tremoloShape', square, 1), true);
    assert.equal(M.sfxUnused('tremoloShape', { ...square, tremoloDepth: 0.5 }, 1), false);
    assert.equal(M.sfxUnused('echoTime', { ...square, echoMix: 0.3 }, 1), false);
    assert.equal(M.sfxUnused('delay', square, 2), false, 'a start delay matters once there are two layers');
});

test('Randomize moves the sliders within their limits, keeps what is locked, and leaves most effects that are off, off', () => {
    const rand = M.sfxRandom(11);
    const base = { ...M.SFX_BASE, delay: 0.4, volume: 0.37 };
    let effectsOn = 0, runs = 200;
    for (let i = 0; i < runs; i++) {
        const out = M.sfxJitter(base, 0.3, new Set(['baseFreq']), rand);
        assert.equal(out.baseFreq, base.baseFreq);
        assert.equal(out.delay, 0.4, 'when a layer starts is not randomized');
        assert.equal(out.volume, 0.37, 'nor how loud it is');
        assert.equal(out.waveform, base.waveform);
        for (const schema of M.PARAM_SCHEMA) if (schema.type === 'slider') assert.ok(out[schema.key] >= schema.min && out[schema.key] <= schema.max, schema.key);
        if (out.echoMix > 0) effectsOn++;
    }
    assert.ok(effectsOn < runs * 0.2, `echo came on ${effectsOn} times of ${runs}`);
    assert.notDeepEqual(M.sfxJitter(base, 0.3, new Set(), M.sfxRandom(1)), M.sfxJitter(base, 0.3, new Set(), M.sfxRandom(2)));
});

test('every sound starts at full volume, and Randomize keeps the volume the user set', t => {
    for (const a of M.ARCHETYPES) {
        const volumes = [a.params.volume, ...a.layers.map(layer => layer.volume)];
        assert.equal(Math.max(...volumes), 1, `${a.id}: its loudest layer at full volume`);
        assert.ok(volumes.every(v => v > 0.05), `${a.id}: every layer is heard`);
    }
    const gen = mounted(tempProject(t));
    gen._seedFromArchetype('veh-landing');
    assert.equal(gen.layers[2].params.volume, 1, 'the thud is its loudest layer');
    const balance = gen.layers[1].params.volume;
    assert.ok(balance < 1, 'a quieter layer keeps its place under the loudest');
    gen.layers[0].params.volume = 0.3;
    for (let i = 0; i < 6; i++) {
        gen._randomizeFromArchetype();
        assert.equal(gen.layers[0].params.volume, 0.3, 'where the user left it');
        assert.equal(gen.layers[1].params.volume, balance);
    }
    gen._seedFromArchetype('coin');
    assert.equal(Math.max(...gen.layers.map(l => l.params.volume)), 1, 'another sound starts at full volume again');
});

test('layers start together: the earliest at once whatever its delay, and a muted one is not played', () => {
    const layer = (delay, muted) => ({ params: { ...M.SFX_BASE, delay }, seed: 1, muted });
    assert.deepEqual(M.sfxStarts([layer(0.5), layer(0.75), layer(2, true)]).map(s => +s.start.toFixed(3)), [0, 0.25]);
    assert.deepEqual(M.sfxStarts([layer(0.3)]).map(s => s.start), [0], 'one layer never starts with silence');
    assert.deepEqual(M.sfxStarts([layer(0, true)]), []);
    assert.ok(M.sfxTail({ ...M.SFX_BASE, reverb: 0, echoMix: 0 }) === 0);
    assert.ok(M.sfxTail({ ...M.SFX_BASE, reverb: 0, echoMix: 0.5, echoTime: 0.2, echoFeedback: 0.5 }) > 0.5, 'the echo is given time to repeat');
});

test('a sound is baked at the loudness its Volume asks for, layers keeping their balance; too loud is turned down', () => {
    const quiet = new Float32Array(1000).map((_, i) => Math.sin(i / 5) * 0.05);
    const b = buffer([quiet, Float32Array.from(quiet, v => v * 0.5)]);
    const layers = [{ params: { ...M.SFX_BASE, volume: 0.4 } }, { params: { ...M.SFX_BASE, volume: 0.2 } }, { params: { ...M.SFX_BASE, volume: 1 }, muted: true }];
    const peak = M.sfxLevel(b, layers);
    assert.ok(Math.abs(peak - 0.4) < 1e-6, 'the loudest playing layer\'s Volume, 0.4');
    const top = data => data.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    assert.ok(Math.abs(top(b.getChannelData(0)) - 0.4) < 1e-3);
    assert.ok(Math.abs(top(b.getChannelData(1)) - 0.2) < 1e-3, 'the channels keep their balance');
    assert.ok(M.sfxLevel(buffer([new Float32Array(100).fill(0.3)]), [{ params: { ...M.SFX_BASE, volume: 1 } }]) <= 0.98, 'never past what a file holds');
    const silent = buffer([new Float32Array(50)]);
    assert.equal(M.sfxLevel(silent, layers), 0);
    assert.ok(silent.getChannelData(0).every(v => v === 0), 'silence stays silence');
    const loud = buffer([new Float32Array(100).map((_, i) => (i % 2 ? 3 : -3))]);
    assert.equal(M.sfxLimit(loud), 3);
    assert.ok(Math.abs(top(loud.getChannelData(0)) - 0.98) < 1e-6);
});

test('a loop runs from its end into its beginning without a jump', () => {
    const rate = 8000, data = new Float32Array(rate * 3).map((_, i) => Math.sin(i * 2 * Math.PI * 97 / rate) * (1 + 0.3 * Math.sin(i / 900)));
    const make = (channels, length, sampleRate) => buffer(Array.from({ length: channels }, () => new Float32Array(length)), sampleRate);
    const loop = M.sfxMakeLoop(buffer([data], rate), 0.5, 2, make);
    assert.ok(loop && loop.length < rate * 2 && loop.length > rate, 'two seconds less the part that is faded over');
    const out = loop.getChannelData(0), from = Math.floor(0.5 * rate);
    // The loop's first sample is the one that followed its last in the sound: playing round again continues it.
    assert.ok(Math.abs(out[0] - data[from + loop.length]) < 1e-6);
    assert.ok(Math.abs(out[loop.length - 1] - data[from + loop.length - 1]) < 1e-6);
    assert.equal(M.sfxMakeLoop(buffer([data], rate), 0.5, 0.05, make), null, 'too short to loop');
});

test('the tone picture puts a pitch on its row, and the noise colours differ where they should', () => {
    const rate = 44100, rows = 60, cols = 8;
    const rowOf = hz => Math.floor(Math.log(hz / 40) / Math.log(18000 / 40) * rows);
    const loudestRow = data => {
        const levels = M.sfxSpectrogram(data, rate, cols, rows);
        let best = 0;
        for (let r = 1; r < rows; r++) if (levels[4 * rows + r] > levels[4 * rows + best]) best = r;
        return best;
    };
    for (const hz of [110, 1000, 6000]) {
        const tone = new Float32Array(rate / 2).map((_, i) => Math.sin(i * 2 * Math.PI * hz / rate) * 0.5);
        assert.ok(Math.abs(loudestRow(tone) - rowOf(hz)) <= 1, `${hz} Hz on its row`);
    }
    assert.ok(M.sfxSpectrogram(new Float32Array(0), rate, cols, rows).every(v => v === 0));
    const re = new Float32Array(8), im = new Float32Array(8);
    re[0] = 1;
    M.sfxFFT(re, im);
    assert.ok(re.every(v => Math.abs(v - 1) < 1e-6) && im.every(v => Math.abs(v) < 1e-6), 'a click holds every pitch alike');
    // Brown noise is mostly low, white is even: the share of loudness in the changes from sample to sample tells them apart.
    const rough = color => {
        const data = new Float32Array(20000);
        M.sfxFillNoise(data, color, M.sfxRandom(5));
        let diff = 0, sum = 0;
        for (let i = 1; i < data.length; i++) { diff += (data[i] - data[i - 1]) ** 2; sum += data[i] ** 2; }
        assert.ok(data.every(v => Number.isFinite(v) && Math.abs(v) < 4), color);
        return diff / sum;
    };
    assert.ok(rough('white') > rough('pink') && rough('pink') > rough('brown') * 5);
    assert.deepEqual(M.sfxRgb('#fd0', null), [255, 221, 0]);
    assert.deepEqual(M.sfxRgb('rgb(10, 20, 30)', null), [10, 20, 30]);
    assert.equal(M.sfxRgb('', 'none'), 'none');
    const curve = M.makeCrushCurve(1);
    assert.equal(new Set(curve).size, 3, 'the heaviest crush leaves the fewest steps');
    assert.ok(new Set(M.makeCrushCurve(0.1)).size > 30);
});

test('the synth builds what the newer parameters ask for: a pulse off its even duty, FM, echo, a bit crusher', () => {
    const synth = new M.SfxSynth();
    const build = params => {
        const made = { oscillators: 0, delays: 0, shapers: 0, periodic: 0, types: [] };
        const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
        const node = () => ({ frequency: param(), gain: param(), Q: param(), playbackRate: param(), delayTime: param(), connect: target => target, start() {}, stop() {},
            setPeriodicWave() { made.periodic++; }, set type(v) { made.types.push(v); } });
        const ctx = {
            sampleRate: 8000,
            createBuffer: (channels, length) => { const data = Array.from({ length: channels }, () => new Float32Array(length)); return { getChannelData: c => data[c] }; },
            createBufferSource: node, createGain: node, createBiquadFilter: node, createConvolver: node,
            createOscillator: () => { made.oscillators++; return node(); },
            createWaveShaper: () => { made.shapers++; return node(); },
            createDelay: () => { made.delays++; return node(); },
            createPeriodicWave: () => ({})
        };
        synth._buildGraph(ctx, { ...M.SFX_BASE, ...params }, 0, node(), M.sfxRandom(3));
        return made;
    };
    const plain = build({ waveform: 'square', reverb: 0 });
    assert.deepEqual([plain.oscillators, plain.delays, plain.shapers, plain.periodic], [1, 0, 1, 0]);
    assert.equal(build({ waveform: 'square', squareDuty: 0.25 }).periodic, 1, 'a square off its even duty is a pulse wave');
    assert.equal(build({ waveform: 'sine', fmDepth: 2 }).oscillators, 2, 'FM is a second oscillator on the first one\'s pitch');
    assert.equal(build({ waveform: 'noise', fmDepth: 2 }).oscillators, 0, 'noise has no pitch to shake');
    assert.equal(build({ echoMix: 0.4 }).delays, 1);
    assert.equal(build({ bitCrush: 0.5 }).shapers, 2);
    assert.ok(build({ tremoloDepth: 0.5, tremoloShape: 'sawtooth' }).types.includes('sawtooth'));
});

test('a layered sound survives Save Design and Open, and a preset can be added as a layer', async t => {
    const project = tempProject(t), gen = mounted(project);
    gen._seedFromArchetype('veh-landing');
    assert.equal(gen.layers.length, 3);
    assert.equal(gen.layers[2].params.delay, 2.7);
    assert.equal(gen.loop, false);
    gen._addArchetypeLayers('ui-click');
    assert.equal(gen.layers.length, 4);
    assert.equal(gen.activeLayer, 3, 'the added layer is the one being edited');
    assert.equal(gen.params.waveform, 'noise');
    gen._addArchetypeLayers('ui-click');
    assert.equal(gen.layers.length, 4, 'four layers at most');
    gen._removeLayer(3);
    assert.equal(gen.layers.length, 3);
    assert.equal(gen.activeLayer, 2);
    gen.loop = true;
    gen.name = 'Touchdown';
    assert.equal(await gen.saveDesign(), true);
    const record = JSON.parse(fs.readFileSync(path.join(project.path, 'forge', 'sound_effect_generator', 'designs', 'Touchdown.json'), 'utf8'));
    assert.equal(record.recipe.layers.length, 2);
    assert.equal(record.recipe.loop, true);
    const other = mounted(project);
    assert.equal(other.openDesign('', 'Touchdown'), true);
    assert.deepEqual(other.layers.map(l => [l.params, l.seed]), gen.layers.map(l => [l.params, l.seed]));
    assert.equal(other.loop, true);
    // A recipe from another author: more layers than the tool has, and one that is not a layer.
    const clean = M.sfxCleanRecipe({ archetype: 'custom', layers: [{ params: { volume: 9 }, seed: 4 }, 'x', null, {}, {}, {}, {}], loop: 'yes' });
    assert.equal(clean.layers.length, M.SFX_MAX_LAYERS - 1);
    assert.equal(clean.layers[0].params.volume, 1);
    assert.equal(clean.layers[0].seed, 4);
    assert.equal(clean.loop, false);
    assert.deepEqual(M.sfxCleanRecipe({ archetype: 'custom' }).layers, []);
});

test('the project keeps the layers, the loop and what was chosen; OGG is the format unless one was chosen', t => {
    const project = tempProject(t), gen = mounted(project);
    assert.equal(gen.saveFormat, 'ogg');
    assert.equal(gen.autoPlay, true);
    gen._seedFromArchetype('veh-helicopter');
    gen.autoPlay = false;
    gen._collapsed.add('Filter');
    gen._saveConfig();
    const again = mounted(project);
    assert.equal(again.layers.length, 2);
    assert.deepEqual(again.layers[1].params, gen.layers[1].params);
    assert.equal(again.loop, true, 'an engine preset loops');
    assert.equal(again.autoPlay, false);
    assert.ok(again._collapsed.has('Filter'));
    assert.equal(again.saveFormat, 'ogg');
    // A config from before OGG was the default carries the old default, not a choice.
    const configPath = path.join(project.path, 'forge', 'sound_effect_generator', 'config.json');
    const old = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    delete old.formatChosen; delete old.layers; delete old.loop; old.saveFormat = 'wav';
    for (const key of ['delay', 'bitCrush', 'fmDepth', 'fmRatio', 'tremoloShape', 'noiseColor', 'echoMix', 'echoTime', 'echoFeedback']) delete old.params[key];
    fs.writeFileSync(configPath, JSON.stringify(old));
    const upgraded = mounted(project);
    assert.equal(upgraded.saveFormat, 'ogg');
    assert.equal(upgraded.layers.length, 1);
    assert.equal(upgraded.params.fmDepth, 0, 'a newer parameter an old config lacks is off');
    assert.equal(upgraded.params.noiseColor, gen.layers[0].params.noiseColor, 'or the archetype\'s own');
    old.saveFormat = 'mp3'; old.formatChosen = true;
    fs.writeFileSync(configPath, JSON.stringify(old));
    assert.equal(mounted(project).saveFormat, 'mp3');
});

test('Quick Shape nudges every layer in plain words, and Undo takes a change back', t => {
    const gen = mounted(tempProject(t));
    gen._seedFromArchetype('veh-landing');
    const length = () => gen.layers.map(l => M.sfxDuration(l.params));
    const before = length(), delay = gen.layers[2].params.delay, snapshot = gen._snapshot();
    gen._nudge('length', 1);
    length().forEach((d, i) => assert.ok(d > before[i] * 1.1, `layer ${i + 1} is longer`));
    assert.ok(gen.layers[2].params.delay > delay, 'and the late layer starts later, in step');
    gen._undoStep(-1);
    assert.equal(gen._snapshot(), snapshot);
    gen._undoStep(1);
    assert.ok(length()[0] > before[0] * 1.1, 'redo');
    assert.deepEqual(M.SFX_QUICK.map(q => q.id), ['length', 'pitch', 'tone', 'body', 'punch', 'grit', 'wobble', 'sweep', 'space']);
    // Every nudge, both ways, many times over: the sound stays on its sliders, and a tiny value is not stuck.
    for (const quick of M.SFX_QUICK) {
        for (const direction of [1, -1]) {
            const p = { ...M.SFX_BASE, waveform: 'sine', attack: 0.001, sustain: 0.01, distortion: 0.5, noiseMix: 0.3, tremoloDepth: 0.5, vibratoDepth: 10, reverb: 0.5 };
            const first = JSON.stringify(p);
            for (let i = 0; i < 40; i++) quick.apply(p, direction);
            for (const schema of M.PARAM_SCHEMA) if (schema.type === 'slider') assert.ok(p[schema.key] >= schema.min && p[schema.key] <= schema.max, `${quick.id} ${direction}: ${schema.key} = ${p[schema.key]}`);
            assert.notEqual(JSON.stringify(p), first, `${quick.id} ${direction} changes the sound`);
        }
    }
    const p = { ...M.SFX_BASE, sustain: 0.01 };
    M.SFX_QUICK[0].apply(p, 1);
    assert.ok(p.sustain > 0.01, 'a hundredth of a second still lengthens');
    const tone = { ...M.SFX_BASE };
    M.SFX_QUICK.find(q => q.id === 'pitch').apply(tone, 1);
    assert.ok(Math.abs(tone.baseFreq / M.SFX_BASE.baseFreq - Math.pow(2, 2 / 12)) < 0.001, 'Higher is two semitones');
});

test('the page wears the Forge generators\' theme: section headers, a search, typed slider values, line icons', () => {
    assert.match(source, /class="rr-gen rr-gen-sfx"/);
    assert.match(source, /rr-sfx-cat lit-section-header rr-gen-cat/, 'the list\'s sections under the app\'s section header');
    assert.match(source, /lit-section-header rr-gen-head rr-sfx-head/, 'and the parameters\' groups');
    assert.match(source, /class="rr-sfx-search rr-input rr-gen-search"/);
    assert.match(source, /class="rr-gen-param-val rr-slider-num rr-sfx-val"/, 'a slider\'s value is a number box');
    assert.match(source, /sfxSnap\(schema, typed\)/, 'a typed value is held to the slider');
    assert.match(source, /class="rr-sfx-ends"/);
    assert.doesNotMatch(source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ''), /[\u{1F300}-\u{1FAFF}▶■↻]/u, 'line icons, not emoji');
    assert.match(source, /this\.saveFormat = 'ogg';/);
    const css = fs.readFileSync(path.join(__dirname, '../css/styles.css'), 'utf8');
    for (const cls of ['.rr-gen-sfx', '.rr-sfx-arch.is-active', '.rr-sfx-p.is-off', '.rr-sfx-group.is-collapsed', '.rr-sfx-playhead', '.rr-sfx-layer.is-active']) assert.ok(css.includes(cls), cls);
});

test('a sound can end above silence, and the envelope picture holds still while a dot is dragged', t => {
    // The envelope's last ramp goes to End Level, then closes at once.
    const ramps = [];
    const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime(v, at) { ramps.push([+v.toFixed(4), +at.toFixed(3)]); }, exponentialRampToValueAtTime() {} });
    const node = () => ({ frequency: param(), gain: param(), Q: param(), playbackRate: param(), connect: target => target, start() {}, stop() {} });
    const ctx = { sampleRate: 8000, createBuffer: (c, n) => ({ getChannelData: () => new Float32Array(n) }), createBufferSource: node, createOscillator: node, createGain: node, createBiquadFilter: node, createWaveShaper: node, createConvolver: node };
    const p = { ...M.SFX_BASE, waveform: 'sine', reverb: 0, volume: 1, attack: 0.1, decay: 0.1, sustain: 0.1, release: 0.1, sustainLevel: 0.5 };
    new M.SfxSynth()._buildGraph(ctx, { ...p, endLevel: 0.4 }, 0, node(), M.sfxRandom(1));
    assert.deepEqual(ramps.slice(-2), [[0.4, 0.4], [0.0001, 0.403]], 'down to End Level at the end, then shut');
    ramps.length = 0;
    new M.SfxSynth()._buildGraph(ctx, p, 0, node(), M.sfxRandom(1));
    assert.deepEqual(ramps.slice(-1), [[0.0001, 0.4]], 'End Level 0 fades to silence as before');
    assert.equal(M.SFX_BASE.endLevel, 0);
    assert.ok(M.ARCHETYPES.every(a => a.params.endLevel === 0), 'no sound of the list changed');

    const gen = mounted(tempProject(t));
    gen._seedFromArchetype('custom');
    const canvas = { width: 480, height: 140 };
    const idle = gen._envGeo(canvas), release = idle.handles[3];
    assert.equal(release.y, idle.base, 'the end dot on the floor');
    // A drag: the time across the picture is the same before, during and after, so the dot stays under the pointer.
    gen._graphDrag = '.rr-sfx-envelope';
    const span = gen._envSpan;
    gen._envMove('release', release.x + 30, idle.base - 60, gen._envGeo(canvas));
    const during = gen._envGeo(canvas), moved = during.handles[3];
    assert.equal(gen._envSpan, span);
    assert.ok(Math.abs(moved.x - (release.x + 30)) < 3, 'the dot is where it was pulled to');
    assert.ok(Math.abs(moved.y - (idle.base - 60)) < 2, 'and as high: the sound ends above silence');
    assert.ok(gen.params.endLevel > 0.4 && gen.params.endLevel < 0.7);
    gen._graphDrag = null;
    assert.equal(gen._envGeo(canvas).handles[3].x, moved.x, 'letting go moves nothing');
    assert.equal(gen._envSpan, span);
    // Pulled back to the floor, it is silence again, not a hair above it.
    gen._envMove('release', moved.x, idle.base - 2, gen._envGeo(canvas));
    assert.equal(gen.params.endLevel, 0);
    // Past the right edge the picture makes room.
    gen._graphDrag = '.rr-sfx-envelope';
    gen._envMove('release', canvas.width + 40, idle.base, gen._envGeo(canvas));
    assert.ok(gen._envSpan > span);
    gen._graphDrag = null;
    assert.doesNotMatch(source, /_envSpan = null|_pitchRange = null/, 'no scale is thrown away when a drag begins or ends');
});

// Owner, 2026-12-13: "I don't see anything for breaking, shattering or cracking". Scatter plays a layer again as
// Fragments at random times (within Scatter Time, most early) and pitches (Pitch Spread), quieter later (Fragment
// Fade), from the layer's own seed: none at 0, the same shower from the same seed.
test('Scatter plays a layer again as fragments, and Breaking & Debris has the sounds made with it', () => {
    const synth = new M.SfxSynth(), calls = [], effects = [];
    synth._buildGraph = (ctx, p, t0) => calls.push({ t0, freq: p.baseFreq, volume: p.volume, wet: p.reverb + p.echoMix });
    synth._effects = (ctx, p) => effects.push(p.reverb);
    const ctx = { createGain: () => ({}) };
    const run = (params, seed) => { calls.length = 0; effects.length = 0; synth._buildLayer(ctx, { ...M.SFX_BASE, baseFreq: 1000, volume: 1, ...params }, 0.5, {}, M.sfxRandom(seed)); return calls.map(c => ({ ...c })); };
    assert.equal(run({}, 1).length, 1, 'no fragments: the layer once, as before');
    const shower = run({ scatterCount: 20, scatterTime: 0.8, scatterPitch: 12, scatterFade: 1 }, 7);
    assert.equal(shower.length, 21);
    assert.deepEqual(shower[0], { t0: 0.5, freq: 1000, volume: 1, wet: M.SFX_BASE.reverb }, 'the first strike is the layer itself');
    // The fragments are dry, and go through the layer's echo and reverb once, together (one convolver, not 20).
    assert.ok(shower.slice(1).every(f => f.wet === 0));
    assert.deepEqual(effects, [M.SFX_BASE.reverb]);
    for (const f of shower.slice(1)) {
        assert.ok(f.t0 >= 0.5 && f.t0 <= 1.3, 'within Scatter Time');
        assert.ok(f.freq >= 499 && f.freq <= 2001, 'within an octave either way');
        assert.ok(f.volume <= 1);
    }
    assert.ok(shower.slice(1).filter(f => f.t0 < 0.9).length > 10, 'most fragments fall early');
    assert.deepEqual(run({ scatterCount: 20, scatterTime: 0.8, scatterPitch: 12, scatterFade: 1 }, 7), shower, 'one seed, one shower');
    assert.ok(M.sfxUnused('scatterTime', { ...M.SFX_BASE }, 1) && !M.sfxUnused('scatterTime', { ...M.SFX_BASE, scatterCount: 3 }, 1));
    assert.ok(M.SFX_CATEGORIES.includes('Breaking & Debris'));
    const breaking = M.ARCHETYPES.filter(a => a.category === 'Breaking & Debris').map(a => a.id);
    assert.deepEqual(breaking, ['glass-shatter', 'digital-shatter', 'crack', 'crumble', 'wood-splinter']);
    for (const a of M.ARCHETYPES.filter(a => a.category === 'Breaking & Debris')) assert.ok([a.params, ...a.layers].some(p => p.scatterCount >= 1), a.id);
});
