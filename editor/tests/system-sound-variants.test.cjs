const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const modal = require(path.join(editorRoot, 'src', 'utils', 'SystemSoundSlotModal.js'));

const runtimeSource = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_managers.js'), 'utf8');

function slice(from, to, label) {
    const start = runtimeSource.indexOf(from);
    const end = runtimeSource.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${label} is still where the test expects`);
    return runtimeSource.slice(start, end);
}

/**
 * The real SoundManager over the real AudioManager SE players, both lifted out
 * of the shipped runtime. Variant and pitch resolution lives in AudioManager,
 * so a harness that stubs it out would assert nothing about what actually
 * plays -- which is the whole point of resolving at that depth.
 */
function soundManager(system, randomValues = [0]) {
    const loaded = [];
    const played = [];
    let randomIndex = 0;
    let randomCalls = 0;
    const math = Object.create(Math);
    math.random = () => {
        randomCalls += 1;
        return randomValues[Math.min(randomIndex++, randomValues.length - 1)];
    };
    const audio = {
        _seBuffers: [],
        _staticBuffers: [],
        createBuffer: (folder, name) => ({ name, frameCount: 0, play() {}, stop() {}, isPlaying: () => false, destroy() {} }),
        isStaticSe: se => audio._staticBuffers.some(buffer => buffer.name === se.name)
    };
    audio.loadStaticSe = se => {
        if (!se.name) return;
        loaded.push(se);
        if (!audio.isStaticSe(se)) audio._staticBuffers.push(audio.createBuffer('se/', se.name));
    };
    const sandbox = {
        $dataSystem: system,
        AudioManager: audio,
        Graphics: { frameCount: 0 },
        Error,
        Math: math,
        Number
    };
    // Ends before loadStaticSe so the stub above survives: the real one wants a
    // WebAudio buffer, and what it would load is what this harness records.
    const audioSection = slice('AudioManager.seVariantPool = function',
        'AudioManager.loadStaticSe = function', 'the AudioManager SE players');
    const soundSection = slice('function SoundManager()',
        '//-----------------------------------------------------------------------------\n// TextManager',
        'SoundManager');
    vm.runInNewContext(`${audioSection}\n${soundSection}\nthis.SoundManager = SoundManager;`, sandbox);
    // What reaches a buffer is what the player resolved, so recording here
    // records exactly what a listener would hear.
    audio.updateSeParameters = (buffer, se) => played.push(se);
    audio.cleanupSe = () => {};
    return {
        SoundManager: sandbox.SoundManager, AudioManager: audio,
        loaded, played, randomCalls: () => randomCalls
    };
}

test('all 24 stock system sound slots are authorable, plus the two typed recovery slots', () => {
    assert.equal(modal.SOUND_LABELS.length, 26);
    assert.deepEqual(modal.SOUND_LABELS.slice(17, 24), [
        'Miss', 'Evasion', 'Magic Evasion', 'Reflection', 'Shop', 'Use Item', 'Use Skill'
    ]);
    assert.deepEqual(modal.SOUND_LABELS.slice(24), ['MP Recovery', 'TP Recovery']);
});

test('the two typed recovery rows render directly under Recovery', () => {
    // Display order is deliberately not slot order. MP and TP Recovery are
    // appended at 24-25 so every older slot keeps the index a saved project
    // already wrote it at, but on screen they belong beside Recovery (16),
    // which is where anyone setting up healing audio looks for them.
    assert.deepEqual([...modal.SOUND_ORDER].sort((a, b) => a - b),
        Array.from({ length: 26 }, (unused, i) => i),
        'SOUND_ORDER is a permutation of every slot, so none is dropped or shown twice');
    assert.deepEqual(modal.SOUND_ORDER.slice(16, 19), [16, 24, 25]);
});

test('slot drafts are isolated and preserve unknown keys when applied', () => {
    const slot = {
        name: 'Cursor1', volume: 90, pitch: 100, pan: 0,
        variants: [{ name: 'Cursor2', volume: 80, pitch: 110, pan: -10, futureVariant: 9 }],
        pitchRandom: { min: 95, max: 105 }, pluginValue: 7
    };
    const draft = modal.draftFor(slot);
    draft.sounds[0].name = 'Cursor3';
    assert.equal(slot.name, 'Cursor1', 'editing the draft does not mutate System.json');
    const result = modal.applyDraft(slot, draft);
    assert.equal(result.name, 'Cursor3');
    assert.equal(result.pluginValue, 7);
    assert.deepEqual(result.variants, [{ name: 'Cursor2', volume: 80, pitch: 110, pan: -10, futureVariant: 9 }]);
    assert.deepEqual(result.pitchRandom, { min: 95, max: 105 });
});

test('clearing optional controls removes only the known extension keys', () => {
    const slot = { name: 'Ok1', volume: 90, pitch: 100, pan: 0, variants: [{}], pitchRandom: {}, future: true };
    const result = modal.applyDraft(slot, { sounds: [slot], pitchRandom: null });
    assert.equal('variants' in result, false);
    assert.equal('pitchRandom' in result, false);
    assert.equal(result.future, true);
});

test('blank variant rows are not persisted as playable pool entries', () => {
    const slot = { name: 'Ok1', volume: 90, pitch: 100, pan: 0 };
    const result = modal.applyDraft(slot, {
        sounds: [slot, { name: '', volume: 90, pitch: 100, pan: 0 }],
        pitchRandom: null
    });
    assert.equal('variants' in result, false);
});

test('runtime resolves the primary and valid variants and preloads the complete pool', () => {
    const primary = { name: 'Cursor1', volume: 90, pitch: 100, pan: 0 };
    primary.variants = [
        { name: '', volume: 90, pitch: 100, pan: 0 },
        { name: 'Cursor2', volume: 80, pitch: 95, pan: 10 }
    ];
    const runtime = soundManager({ sounds: [primary] });
    assert.equal(runtime.SoundManager.systemSoundVariants(0).length, 2);
    runtime.SoundManager.loadSystemSound(0);
    assert.deepEqual(runtime.loaded.map(se => se.name), ['Cursor1', 'Cursor2']);
});

test('runtime uniformly selects candidates while preserving authored levels', () => {
    const primary = { name: 'Cursor1', volume: 90, pitch: 100, pan: 0 };
    primary.variants = [{ name: 'Cursor2', volume: 65, pitch: 87, pan: -20 }];
    const runtime = soundManager({ sounds: [primary] }, [0.999]);
    runtime.SoundManager.playSystemSound(0);
    // Spread to re-home the object: the resolver builds it inside the vm realm,
    // so deepStrictEqual would compare prototypes and fail on structure it likes.
    assert.deepEqual({ ...runtime.played[0] }, primary.variants[0]);
    assert.equal(primary.variants[0].pitch, 87, 'the live database entry is untouched');
});

test('pitch randomization is inclusive, clamped, and never mutates database sounds', () => {
    const primary = { name: 'Cursor1', volume: 75, pitch: 91, pan: 12, pitchRandom: { min: 0, max: 200 } };
    const low = soundManager({ sounds: [primary] }, [0, 0]);
    low.SoundManager.playSystemSound(0);
    assert.equal(low.played[0].pitch, 50);

    const high = soundManager({ sounds: [primary] }, [0.999999]);
    high.SoundManager.playSystemSound(0);
    assert.equal(high.played[0].pitch, 150);
    assert.equal(high.played[0].volume, 75);
    assert.equal(high.played[0].pan, 12);
    assert.equal(primary.pitch, 91);
});

test('absent or malformed ranges preserve exact stock pitch behavior without consuming RNG', () => {
    for (const pitchRandom of [undefined, null, { min: '', max: 100 }, { min: '  ', max: 100 }, { min: 110, max: 90 }, { min: 'bad', max: 100 }]) {
        const primary = { name: 'Ok1', volume: 90, pitch: 83, pan: 0, pitchRandom };
        const runtime = soundManager({ sounds: [primary] });
        runtime.SoundManager.playSystemSound(0);
        assert.equal(runtime.played[0], primary);
        assert.equal(runtime.played[0].pitch, 83);
        assert.equal(runtime.randomCalls(), 0);
    }
});

test('missing system sound data is a safe no-op', () => {
    for (const system of [null, {}, { sounds: [] }]) {
        const runtime = soundManager(system);
        runtime.SoundManager.loadSystemSound(0);
        runtime.SoundManager.playSystemSound(0);
        assert.equal(runtime.loaded.length, 0);
        assert.equal(runtime.played.length, 0);
    }
});

test('System 1 loads the slot modal after its dependencies and merges legacy picker results', () => {
    const html = fs.readFileSync(path.join(editorRoot, 'index.html'), 'utf8');
    assert.ok(html.indexOf('src/utils/AudioPickerModal.js') < html.indexOf('src/utils/SystemSoundSlotModal.js'));
    assert.ok(html.indexOf('src/utils/SystemSoundSlotModal.js') < html.indexOf('src/database/DatabaseSystem1Editor.js'));
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'database', 'DatabaseSystem1Editor.js'), 'utf8');
    // The slot modal is opened on the slot as stored (a legacy one too) and answers with the whole
    // slot, which replaces it; the music picker no longer has a sound half that could write one.
    assert.match(source, /const current = system\.sounds\?\.\[soundIndex\] \|\| \{\};\s+RRSystemSoundSlotModal\.open\(\{[\s\S]{0,200}?slot: current,[\s\S]{0,200}?system\.sounds\[soundIndex\] = result;/);
    assert.doesNotMatch(source, /system\.sounds\[identifier\]/);
});

// Renders the real createColumn3 rather than asserting on its source, so the
// row a user actually sees is what gets checked.
function renderSoundTable(sounds) {
    const system1Source = fs.readFileSync(
        path.join(editorRoot, 'src', 'database', 'DatabaseSystem1Editor.js'), 'utf8');
    const newElement = () => ({
        style: {}, className: '', innerHTML: '', children: [],
        appendChild(child) { this.children.push(child); }
    });
    const sandbox = {
        console,
        require,
        window: {},
        RRSystemSoundSlotModal: modal,
        rrEscapeHtml: value => String(value),
        document: { createElement: newElement }
    };
    const Editor = vm.runInNewContext(`${system1Source}\nDatabaseSystem1Editor;`, sandbox);
    const editor = Object.create(Editor.prototype);
    const column = editor.createColumn3({ sounds });
    // Column 3 is Music then Sound; the sound table is the second section.
    return column.children[1].innerHTML;
}

const stockSounds = () => Array.from({ length: 24 },
    (unused, i) => ({ name: `Slot${i}`, volume: 90, pitch: 100, pan: 0 }));

test('an untouched MP or TP recovery row names the slot it borrows, not "(None)"', () => {
    // The runtime falls back to Recovery while 24-25 are absent, so a row
    // reading `(None)` there would describe a silence that does not happen.
    const html = renderSoundTable(stockSounds());

    for (const idx of [24, 25]) {
        const row = html.split('<tr').find(chunk => chunk.includes(`data-sound-index="${idx}"`));
        assert.ok(row, `slot ${idx} has a row`);
        assert.ok(row.includes('(Recovery)'), `slot ${idx} says it borrows Recovery`);
        assert.ok(!row.includes('(None)'), `slot ${idx} does not claim to be silent`);
    }

    assert.ok(html.includes('MP Recovery'));
    assert.ok(html.includes('TP Recovery'));
});

test('a picked-then-blanked MP recovery row reads as silent, because it is', () => {
    const sounds = stockSounds().concat([{ name: '', volume: 90, pitch: 100, pan: 0 }]);
    const html = renderSoundTable(sounds);
    const row = html.split('<tr').find(chunk => chunk.includes('data-sound-index="24"'));
    assert.ok(row.includes('(None)'), 'a written-but-blank slot is a real silence');
    assert.ok(!row.includes('(Recovery)'));
});

test('MP and TP recovery fall back to Recovery only when their slot is absent', () => {
    // Slots 24-25 postdate the 24-slot MZ schema, so a project last saved
    // before they existed has no entry at them and has to keep playing the
    // chime its heals already played. A slot that is present with a blank name
    // is a deliberate silence and must not fall back.
    const namesFor = sounds => {
        const { SoundManager, played } = soundManager({ sounds });
        SoundManager.playMpRecovery();
        SoundManager.playTpRecovery();
        return played.map(se => se.name);
    };

    assert.deepEqual(namesFor(stockSounds()), ['Slot16', 'Slot16'],
        'a 24-slot project keeps the generic chime');
    assert.deepEqual(namesFor(stockSounds().concat([{ name: 'MpHeal', volume: 90, pitch: 100, pan: 0 }])),
        ['MpHeal', 'Slot16'], 'MP set, TP still absent');
    assert.deepEqual(namesFor(stockSounds().concat([null, null])), ['Slot16', 'Slot16'],
        'a JSON hole reads as absent');
    assert.deepEqual(namesFor(stockSounds().concat([{ name: '' }, { name: '' }])), [],
        'a present-but-blank slot is a deliberate silence, not a fallback');
});

test('both SE players resolve the variant pool before they look at the name', () => {
    // The depth is the feature. Resolving inside SoundManager reaches only the
    // 26 system sound slots; resolving here reaches every SE the engine plays.
    // Each plays the takes resolveSeTakes gives (one, or all of a slot that plays them together), and each take is
    // what resolveSeVariant picked.
    for (const [player, one] of [['playSe', 'playOneSe'], ['playStaticSe', 'playOneStaticSe']]) {
        const body = slice(`AudioManager.${player} = function(se) {`, '\n};', player);
        assert.match(body, new RegExp(`for \\(const take of this\\.resolveSeTakes\\(se\\)\\) this\\.${one}\\(take\\);`));
    }
    const takes = slice('AudioManager.resolveSeTakes = function(se) {', '\n};', 'resolveSeTakes');
    assert.match(takes, /return \[this\.resolveSeVariant\(se\)\];/);
});

test('an animation timing SE draws from its pool, not only a system slot', () => {
    // $dataAnimations soundTimings[i].se and the Play SE event command both go
    // straight to AudioManager.playSe and never touch SoundManager, so before
    // this they could not carry a pool at all.
    const timing = {
        name: 'Fire1', volume: 90, pitch: 100, pan: 0,
        variants: [{ name: 'Fire2', volume: 80, pitch: 105, pan: 5 }]
    };
    const runtime = soundManager({ sounds: [] }, [0.999]);
    runtime.AudioManager.playSe(timing);
    assert.deepEqual({ ...runtime.played[0] }, timing.variants[0]);
    assert.equal(timing.name, 'Fire1', 'the live database entry is untouched');
});

test('a timing with a pitch range but one take still varies', () => {
    const timing = { name: 'Hit1', volume: 90, pitch: 100, pan: 0, pitchRandom: { min: 95, max: 105 } };
    const runtime = soundManager({ sounds: [] }, [0.999999]);
    runtime.AudioManager.playSe(timing);
    assert.equal(runtime.played[0].pitch, 105);
    assert.equal(timing.pitch, 100, 'the rolled pitch is not written back');
});

test('an ordinary SE is passed through untouched, allocating nothing', () => {
    const plain = { name: 'Ok1', volume: 90, pitch: 100, pan: 0 };
    const runtime = soundManager({ sounds: [] });
    runtime.AudioManager.playSe(plain);
    assert.equal(runtime.played[0], plain, 'same object: no pool, no range, no work');
    assert.equal(runtime.randomCalls(), 0);
});

test('a system slot resolves once, not twice', () => {
    // SoundManager used to pick the take and roll the pitch itself and then
    // hand the result to playStaticSe. Now it hands over the slot whole, so the
    // two layers cannot both roll.
    const primary = {
        name: 'Cursor1', volume: 90, pitch: 100, pan: 0,
        variants: [{ name: 'Cursor2', volume: 90, pitch: 100, pan: 0 }]
    };
    const runtime = soundManager({ sounds: [primary] }, [0]);
    runtime.SoundManager.playSystemSound(0);
    assert.equal(runtime.played.length, 1);
    assert.equal(runtime.randomCalls(), 1, 'one roll for the take, and no second resolution');
});

test('an animation timing keeps its pool across a save, and shows it in the list', () => {
    // The timing modal rebuilds the SE from the four fields its sliders own, so
    // a pool set through the slot modal has to be carried alongside them or it
    // is dropped the next time the timing is saved.
    const source = fs.readFileSync(
        path.join(editorRoot, 'src', 'database', 'DatabaseAnimationEditor.js'), 'utf8');

    assert.match(source, /RRSystemSoundSlotModal\.open\(\{/,
        'the timing modal opens the same slot modal System 1 uses, not a second one');

    // Anchored on the field that precedes them in the two save literals, so the
    // preview handler -- which reads the same extras, to roll what it plays --
    // is not counted as a third save path.
    const saveSites = source.match(/volume: seVolume,\s*\.\.\.\(this\._timingSeExtras \|\| \{\}\)/g) || [];
    assert.equal(saveSites.length, 2,
        'both save paths -- Effekseer soundTimings and sprite timings -- carry the extras');

    // seExtras is the one place that decides what "beyond the four fields" means.
    const Editor = { seExtras: null };
    const at = source.indexOf('static seExtras(se) {');
    assert.ok(at >= 0, 'seExtras is still declared');
    const body = source.slice(at, source.indexOf('\n    }', at));
    vm.runInNewContext(`${body.replace('static seExtras', 'this.seExtras = function seExtras')}\n}`, Editor);

    // JSON round-trip to re-home the vm realm's objects: deepStrictEqual
    // compares prototypes and would reject structure it otherwise likes.
    const extras = se => JSON.parse(JSON.stringify(Editor.seExtras(se)));
    assert.deepEqual(extras({ name: 'Fire1', volume: 90 }), {},
        'an ordinary SE carries nothing extra');
    assert.deepEqual(extras({ name: 'Fire1', variants: [] }), {},
        'an emptied pool is not stored as a pool');
    assert.deepEqual(
        extras({ name: 'Fire1', variants: [{ name: 'Fire2' }], pitchRandom: { min: 95, max: 105 } }),
        { variants: [{ name: 'Fire2' }], pitchRandom: { min: 95, max: 105 } });
});

test('every animation SE preview turns preservesPitch off', () => {
    // Chromium time-stretches by default, which preserves pitch and so makes a
    // pitch setting inaudible -- the preview would disagree with the game.
    const source = fs.readFileSync(
        path.join(editorRoot, 'src', 'database', 'DatabaseAnimationEditor.js'), 'utf8');
    const rates = source.match(/\.playbackRate = /g) || [];
    const preserves = source.match(/\.preservesPitch = false/g) || [];
    assert.equal(preserves.length, rates.length,
        'every path that sets a playback rate also turns off pitch preservation');
});

// Owner, 2026-12-13: Battle Start with two sounds played one of them, and both were wanted at once. A slot's sounds
// play one at random (as before), each in turn, or all at once (`variantPlay`), chosen beside the dialog's Play.
test('a slot plays its sounds one at random, each in turn, or all at once', () => {
    const slot = mode => ({ name: 'A', volume: 90, pitch: 100, pan: 0, variants: [{ name: 'B', volume: 80, pitch: 100, pan: 0 }], ...(mode ? { variantPlay: mode } : {}) });
    const run = (mode, presses) => {
        const harness = soundManager({ sounds: [null, null, null, null, null, null, null, slot(mode)] }, [0.9]);
        for (let i = 0; i < presses; i++) harness.SoundManager.playSystemSound(7);
        return harness.played.map(se => se.name);
    };
    assert.deepEqual(run(undefined, 2), ['B', 'B'], 'one at random (the draw pinned)');
    assert.deepEqual(run('turns', 3), ['A', 'B', 'A'], 'each in turn');
    assert.deepEqual(run('together', 2), ['A', 'B', 'A', 'B'], 'both at once, every time');
    // The dialog keeps the choice only where there is a second sound, and auditions it the same way.
    const draft = modal.draftFor(slot('together'));
    assert.equal(draft.play, 'together');
    assert.equal(modal.applyDraft(slot(), draft).variantPlay, 'together');
    assert.equal('variantPlay' in modal.applyDraft(slot(), { ...draft, play: 'random' }), false);
    assert.equal('variantPlay' in modal.applyDraft({ name: 'A' }, { sounds: [{ name: 'A' }], play: 'together' }), false);
    assert.deepEqual(modal.auditionTakes(draft.sounds, null, 'together', 0).map(t => t.sound.name), ['A', 'B']);
    assert.deepEqual([0, 1, 2].map(turn => modal.auditionTakes(draft.sounds, null, 'turns', turn)[0].sound.name), ['A', 'B', 'A']);
});
