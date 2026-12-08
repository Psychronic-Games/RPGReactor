/**
 * The 3D Models page, decisions 27 to 32 of the Database audit (2026-12-03): a motion of several parts is
 * copied, pasted and duplicated whole; a rule on "part-1" leaves "part-10" alone; the card's Duration is the
 * real length; slider work on an open animation is unsaved work like the page's other kinds; a spin's Speed
 * and Per tile add; an effect's occlude, a swing's phase and a video's volume have controls; a rule type the
 * page cannot make keeps its type and its name.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..', '..');
const R = require(path.join(root, 'runtime', 'reactor_3d.js'));
global.self = global; global.window = global;
require(path.join(root, 'runtime', 'libs', 'three.js'));
const THREE = global.THREE;
global.Reactor3D = R;
const Editor = require('../src/database/Database3DEditor.js');
const RRMotionEditor = require('../src/database/MotionEditor.js');

const source = fs.readFileSync(path.join(root, 'editor', 'src', 'database', 'Database3DEditor.js'), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const readRule = raw => R.readModelAnimationRules({ animations: [raw] })[0];

/** The page with a model selected and nothing drawn: every render is a no-op, every save is counted. */
function page(animations = [], parts = []) {
    const e = new Editor({}, { currentProject: {} });
    e.selectedName = 'Model'; e._modelSelection = 1;
    e._detail = { isConnected: true, querySelector: () => null };
    e._t = e._k = text => text;
    e._modelRecordStatus = () => {};
    e.saved = 0;
    e.saveRules = () => { e.saved++; };
    for (const name of ['renderRuleList', 'renderEditCard', 'renderPartList', 'renderEffectList', 'renderEffectForm',
        '_refreshPartVisuals', '_refreshHint', '_rebuildInstance', '_setStatus']) e[name] = () => {};
    e.rawAnimations = clone(animations);
    e.customParts = parts.map(name => ({ name }));
    e.partNames = parts.slice();
    return e;
}

// ---- 27: a motion travels whole ----

const WAVE = [
    { name: 'Wave', part: 'Arm', type: 'pose', trigger: 'action', period: 30, keys: [{ at: 0.5, rotate: [0, 0, 90], move: [0, 0, 0] }], effects: [{ at: 0.5, effect: 'Spark' }] },
    { name: 'Turn', part: '', type: 'spin', trigger: 'always', speed: 90 },
    { name: 'Wave', part: 'Hand', type: 'pose', trigger: 'action', period: 30, keys: [{ at: 0.5, rotate: [20, 0, 0], move: [0, 0, 0] }] },
    { name: 'Wave', part: 'Head', type: 'swing', trigger: 'action', axis: 'y', degrees: 10, period: 30 }
];

test('27: a motion of several parts is copied with every rule, and pasted or duplicated under one new name', () => {
    const from = page(WAVE);
    from.rawEffects = [{ name: 'Spark', animation: 3 }];
    from.selectedRule = 0;
    const payload = from._modelRecordPayload('animation');
    assert.deepEqual(payload.records.map(rule => rule.part), ['Arm', 'Hand', 'Head'], 'every rule of the name, in the list\'s order');
    assert.equal(payload.record.part, 'Arm', 'the first rule is still where an older reader looks');
    assert.deepEqual(payload.effects.map(effect => effect.name), ['Spark']);

    // Duplicate on the same model: all three, one new name, each its own part.
    assert.equal(from._pasteModelRecordPayload('animation', payload), true);
    const copy = from.rawAnimations.slice(4);
    assert.deepEqual(copy.map(rule => [rule.name, rule.part, rule.type]), [['Wave (2)', 'Arm', 'pose'], ['Wave (2)', 'Hand', 'pose'], ['Wave (2)', 'Head', 'swing']]);
    assert.deepEqual(copy[0].keys, WAVE[0].keys);
    assert.equal(from.rawAnimations.length, 7);
    assert.deepEqual(from.motionGroup(4), [4, 5, 6], 'the copy is one motion in the list');
    assert.equal(from.selectedRule, 4);
    assert.equal(from.rawEffects.length, 1, 'an identical effect is reused');
    copy[0].keys[0].rotate[2] = 5;
    assert.equal(from.rawAnimations[0].keys[0].rotate[2], 90, 'the copy is its own');

    // Onto a model with none of those parts: the rules are pasted all the same, as a single rule is.
    const to = page([{ name: 'Wave', part: 'Lid', type: 'pose', trigger: 'action', period: 20, rotate: [10, 0, 0] }], ['Lid']);
    assert.equal(to._pasteModelRecordPayload('animation', clone(payload)), true);
    assert.deepEqual(to.rawAnimations.map(rule => [rule.name, rule.part]), [['Wave', 'Lid'], ['Wave (2)', 'Arm'], ['Wave (2)', 'Hand'], ['Wave (2)', 'Head']]);
    assert.deepEqual(to.rawEffects.map(effect => effect.name), ['Spark'], 'the effect it fires came with it');
});

test('27: a single rule copies and pastes as before, and a payload from before the change still pastes', () => {
    const e = page(WAVE);
    e.selectedRule = 1;
    const payload = e._modelRecordPayload('animation');
    assert.equal(payload.records, undefined, 'a lone rule carries no list');
    let opened = -1;
    e.editRule = index => { opened = index; };
    assert.equal(e._pasteModelRecordPayload('animation', payload), true);
    assert.deepEqual(e.rawAnimations.map(rule => rule.name), ['Wave', 'Turn', 'Wave', 'Wave', 'Turn (2)']);
    assert.equal(opened, 4, 'a pasted rule opens on the card');
    // What an earlier version put on the clipboard for a motion: its first rule alone.
    assert.equal(e._pasteModelRecordPayload('animation', { version: 1, kind: 'animation', record: clone(WAVE[0]), effects: [] }), true);
    assert.deepEqual(e.rawAnimations.slice(5).map(rule => [rule.name, rule.part]), [['Wave (2)', 'Arm']]);
    assert.equal(e._pasteModelRecordPayload('animation', { version: 1, kind: 'animation', record: null, records: [clone(WAVE[0]), clone(WAVE[2])] }), false, 'a payload with no rule of its own is refused as before');
});

// ---- 28: a rule reaches its part by its whole name where another starts the same way ----

test('28: needsExact is true only for a name that is a part with another part starting the same way', () => {
    const parts = ['part-1', 'part-2', 'part-10', 'Wheel1', 'Wheel2'];
    assert.equal(Editor.needsExact('part-1', parts), true);
    assert.equal(Editor.needsExact('PART-1', parts), true, 'names compare without case, as the game\'s do');
    assert.equal(Editor.needsExact('part-2', parts), false);
    assert.equal(Editor.needsExact('part-10', parts), false);
    assert.equal(Editor.needsExact('Wheel', parts), false, 'a broad name that is no part stays a prefix');
    assert.equal(Editor.needsExact('', parts), false, 'the whole model is no part');
});

test('28: the card writes exact for part-1 beside part-10, not for a prefix, and takes it away when no longer needed', () => {
    const e = page([{ name: 'Lift', part: 'part-1', type: 'swing', trigger: 'always', axis: 'x', degrees: 20, period: 40 }], ['part-1', 'part-2', 'part-10']);
    e.editRule(0);
    assert.equal(e._workValues().exact, true);
    assert.deepEqual(e.pendingKinds(), [], 'a rule that will gain exact when next saved is not unsaved work');
    e.savePose();
    assert.equal(e.rawAnimations[0].exact, true);
    // The game reads it and reaches part-1 alone.
    assert.equal(readRule(e.rawAnimations[0]).exact, true);

    e.selectedPartName = 'part-2';
    assert.equal(e._workValues().exact, undefined);
    e.selectedPartName = 'part';
    assert.equal(e._workValues().exact, undefined, 'a prefix that is not a part is left broad');

    // part-10 goes: part-1 is no longer ambiguous and the next save drops the key.
    e.customParts = [{ name: 'part-1' }, { name: 'part-2' }];
    e.partNames = ['part-1', 'part-2'];
    e.selectedPartName = 'part-1';
    e.savePose();
    assert.equal('exact' in e.rawAnimations[0], false);
});

test('28: the Motion editor writes the same exact, for its pose rules and the ones riding along', () => {
    const e = page([
        { name: 'Open', part: 'part-1', type: 'pose', trigger: 'action', period: 30, keys: [{ at: 0.5, rotate: [0, 40, 0], move: [0, 0, 0] }] },
        { name: 'Open', part: 'part-2', type: 'pose', trigger: 'action', period: 30, keys: [{ at: 0.5, rotate: [0, 10, 0], move: [0, 0, 0] }], exact: true },
        { name: 'Open', part: 'part-1', type: 'spin', trigger: 'action', axis: 'y', speed: 90 },
        { name: 'Open', part: 'part', type: 'pose', trigger: 'action', period: 30, keys: [{ at: 0.5, rotate: [5, 0, 0], move: [0, 0, 0] }] }
    ], ['part-1', 'part-2', 'part-10']);
    const editor = new RRMotionEditor(e);
    editor.render = () => {};
    editor.open('Open');
    const rules = editor.rulesOf(editor.motion);
    assert.deepEqual(rules.map(rule => [rule.part, rule.type, rule.exact === true]), [['part-1', 'pose', true], ['part-2', 'pose', false], ['part-1', 'spin', true], ['part', 'pose', false]]);
    assert.equal('exact' in rules[1], false, 'an exact no longer needed is taken away');
    // A host that cannot say (a test's stand-in) leaves the rules as they are.
    const bare = new RRMotionEditor({ rawAnimations: e.rawAnimations, _t: text => text, _sim: {}, renderRuleList() {}, saveRules() {} });
    bare.render = () => {};
    bare.open('Open');
    assert.equal(bare.rulesOf(bare.motion)[1].exact, true);
});

test('28: the preview highlights what the game would move, and a renamed part asks again', () => {
    const e = page([{ name: 'Lift', part: 'part-1', type: 'swing', trigger: 'always', exact: true },
        { name: 'Sway', part: 'part-2', type: 'swing', trigger: 'always' }], ['part-1', 'part-2', 'part-10']);
    const mesh = name => ({ parts: [{ name }] });
    e._binding = { meshes: [mesh('part-1'), mesh('part-10'), mesh('part-2'), mesh('Wheel1'), mesh('Wheel2')] };
    assert.deepEqual(e._matchedMeshes('part-1').map(entry => entry.parts[0].name), ['part-1']);
    assert.deepEqual(e._matchedMeshes('Wheel').map(entry => entry.parts[0].name), ['Wheel1', 'Wheel2']);
    // part-1 becomes Door: nothing else starts with "Door", so its rule goes back to a plain name.
    e.renamePart(e.customParts[0], 'Door');
    assert.deepEqual([e.rawAnimations[0].part, 'exact' in e.rawAnimations[0]], ['Door', false]);
    // part-2 becomes part-1 (free now), beside part-10: its rule must not start moving part-10.
    e.renamePart(e.customParts[1], 'part-1');
    assert.deepEqual([e.rawAnimations[1].part, e.rawAnimations[1].exact], ['part-1', true]);
});

// ---- 29: the Duration shown is the real length ----

const LENGTHS = {
    'a pose that returns to rest': { name: 'Nod', part: 'Head', type: 'pose', trigger: 'action', period: 30, rotate: [20, 0, 0] },
    'a keyed pose': { name: 'Wave', part: 'Head', type: 'pose', trigger: 'action', period: 45, keys: [{ at: 0.3, rotate: [0, 0, 50], move: [0, 0, 0] }, { at: 0.7, rotate: [0, 0, 0], move: [0, 0, 0] }] },
    'a keyed pose that ends away from rest': { name: 'Point', part: 'Head', type: 'pose', trigger: 'action', period: 20, keys: [{ at: 1, rotate: [0, 0, 50], move: [0, 0, 0] }] },
    'a pose played twice over': { name: 'Nod2', part: 'Head', type: 'pose', trigger: 'action', period: 30, cycles: 2, rotate: [20, 0, 0] },
    'a held pose': { name: 'Guard', part: 'Head', type: 'pose', trigger: 'action', period: 24, hold: true, rotate: [0, 30, 0] },
    'a swing': { name: 'Sway', part: 'Head', type: 'swing', trigger: 'action', axis: 'z', degrees: 10, period: 50 },
    'a clip': { name: 'Dance', part: '', type: 'clip', trigger: 'action', clip: 'Dance', rate: 2 }
};
const CLIPS = [{ name: 'Dance', duration: 3 }];

test('29: the card shows the game\'s own length for every kind of rule', () => {
    for (const [what, raw] of Object.entries(LENGTHS)) {
        const e = page([raw], ['Head']);
        e._binding = { meshes: [], clips: CLIPS, angles: [] };
        e.editRule(0);
        const real = R.modelRuleDuration(readRule(raw), CLIPS);
        assert.equal(e._shownFrames(), real, what);
        assert.equal(e._durationLabel(e._shownFrames()), (real / 60 < 1 ? (real / 60).toFixed(2) : (real / 60).toFixed(1)) + ' s', what);
    }
    // 30 frames there and 30 back is one second, not half of one; the Motion editor says the same.
    const e = page([LENGTHS['a pose that returns to rest']], ['Head']);
    e.editRule(0);
    assert.equal(e._durationLabel(e._shownFrames()), '1.0 s');
    const motion = new RRMotionEditor(e);
    motion.render = () => {};
    motion.open('Nod');
    assert.equal(motion.motion.frames, e._shownFrames());
});

test('29: a pose that plays while a state lasts shows its way in, and a kept stance its timeline', () => {
    const e = page([{ name: 'Lean', part: 'Head', type: 'pose', trigger: 'moving', period: 18, rotate: [10, 0, 0] },
        { name: 'Aim', part: 'Head', type: 'pose', trigger: 'action', period: 20, stay: true, keys: [{ at: 1, rotate: [0, 0, 50], move: [0, 0, 0] }] }], ['Head']);
    e.editRule(0);
    assert.equal(e._shownFrames(), 18);
    e.editRule(1);
    assert.equal(e._shownFrames(), 40);
});

test('29: moving the slider stores the period that plays the chosen length, and an untouched rule keeps its own', () => {
    const cases = [['a pose that returns to rest', 120, 60], ['a keyed pose', 120, 60], ['a keyed pose that ends away from rest', 132, 60],
        ['a pose played twice over', 120, 30], ['a held pose', 120, 120], ['a swing', 120, 120]];
    for (const [what, frames, period] of cases) {
        const e = page([LENGTHS[what]], ['Head']);
        e.editRule(0);
        const before = clone(e.rawAnimations[0]);
        e.savePose();
        assert.equal(e.rawAnimations[0].period, before.period, what + ': opened and saved, the period is as it was');
        e._work.period = e._periodForFrames(frames);
        assert.equal(e._work.period, period, what);
        // The length is read from the rule as Update would leave it: the copy and the save agree.
        const asSaved = e._mergeWorkValues(clone(e.rawAnimations[0]), Object.assign(e._workValues(), { name: e._work.name }));
        assert.equal(e._shownFrames(), frames, what);
        e.savePose();
        assert.equal(R.modelRuleDuration(readRule(e.rawAnimations[0]), CLIPS), frames, what + ': the game plays it that long');
        assert.deepEqual(e.rawAnimations[0], asSaved, what);
    }
    assert.match(source, /this\._work\.period = this\._periodForFrames\(this\._rawToDuration\(Number\(speed\.value\)\)\)/, 'the slider chooses the length');
    assert.match(source, /class="r3d-card-seconds"[^`]*\$\{this\._durationLabel\(this\._shownFrames\(\)\)\}/, 'the label is the real length');
});

// ---- 30: slider work on an open animation is unsaved work ----

test('30: an open animation is unsaved once changed, never when merely opened, and saving or letting go clears it', async () => {
    // Rules as files spell them: one the card wrote, one written by hand with most keys left out.
    const e = page([{ name: 'Fan', part: 'Blade', type: 'spin', trigger: 'always', axis: 'y', speed: 120, perTile: 0 },
        { name: 'Sway', part: 'Blade', type: 'swing' },
        { name: 'Guard', part: 'Blade', type: 'pose', trigger: 'always', hold: true, rotate: [0, 30, 0] }], ['Blade']);
    assert.deepEqual(e.pendingKinds(), [], 'nothing open');
    for (const index of [0, 1, 2]) {
        e.editRule(index);
        assert.deepEqual(e.pendingKinds(), [], 'opened, untouched: rule ' + index);
    }
    e.editRule(0);
    e._work.speed = 300;
    assert.deepEqual(e.pendingKinds(), ['animation']);
    assert.equal(e.hasPending(), true);
    assert.equal(e._pendingName('animation'), 'Animation');
    e._work.speed = 120;
    assert.deepEqual(e.pendingKinds(), [], 'put back, it is not unsaved');

    // OK and Apply save it, as they do the page's other kinds.
    e._work.speed = 300; e._work.trigger = 'moving';
    assert.equal(await e.savePending(), true);
    assert.deepEqual([e.rawAnimations[0].speed, e.rawAnimations[0].trigger, e.saved], [300, 'moving', 1]);
    assert.deepEqual(e.pendingKinds(), []);

    // A name typed is a change too.
    e._work.name = 'Rotor';
    assert.deepEqual(e.pendingKinds(), ['animation']);
    // Let go (the answer "Don't save" on leaving): the card is the stored rule again and nothing is written.
    e.discardPending();
    assert.deepEqual(e.pendingKinds(), []);
    assert.deepEqual([e._work.name, e._work.speed, e.rawAnimations[0].name, e.saved], ['Fan', 300, 'Fan', 1]);

    // Leaving saves what is waiting (an animation is saved as it is changed, owner 2026-12-05): nothing is asked.
    e._work.speed = 45;
    assert.equal(await e.settlePending(['effect']), true);
    assert.equal(e.rawAnimations[0].speed, 45, 'saved, not asked about');
    assert.deepEqual(e.pendingKinds(), []);

    // A new animation not yet saved is not this kind; an animation that exists is saved whatever its values, a spin
    // stood still included (owner, 2026-12-05: a swing turned into a pose not yet bent came back a swing).
    e._editingRule = -1;
    e._work.speed = 10;
    assert.deepEqual(e.pendingKinds(), []);
    e.editRule(0);
    e._work.speed = 0;
    assert.deepEqual(e.pendingKinds(), ['animation']);
    e.savePose({ quiet: true });
    assert.equal(e.rawAnimations[0].speed, 0);
});

test('30: the animation card is one of the page\'s kinds wherever they are consulted', () => {
    assert.match(source, /if \(this\._animationPending\(\)\) kinds\.push\('animation'\)/);
    assert.match(source, /if \(kinds\.includes\('animation'\)\) this\.savePose\(\)/);
    assert.match(source, /if \(kinds\.includes\('animation'\)\) \{ this\._revertWorkToRule\(\)/);
    assert.doesNotMatch(source, /r3d-card-save/, 'no Update button: it is saved a moment after each change (_liveSave)');
    assert.match(source, /if \(kinds\.includes\('animation'\)\) this\.savePose\(\{ quiet: true \}\);/);
    // The Database's OK and Apply save the page as a whole, and Cancel's question counts it as a whole: no list of kinds to fall out of.
    const ui = fs.readFileSync(path.join(root, 'editor', 'src', 'DatabaseEditorUI.js'), 'utf8');
    assert.match(ui, /models\._detail && models\.hasPending && models\.hasPending\(\)/);
    // (Through `savePendingPageWork`, which Ctrl+S and Playtest use too since 2026-12-06.)
    assert.match(ui, /if \(models && !\(await models\.savePending\(\)\)\) return false;/);
});

// ---- 31: a spin's Speed and Per tile add ----

/** A one-part model and the angle its only rule has turned to after `frames` calls, each covering `distance` tiles. */
function spun(raw, frames, state) {
    const object = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial());
    mesh.userData.parts = [{ name: 'Blade', pivot: [0, 0, 0] }];
    object.add(mesh);
    const binding = R.prepareModelInstance(object, null);
    const rules = R.readModelAnimationRules({ animations: [Object.assign({ name: 'Fan', part: 'Blade', type: 'spin', axis: 'y' }, raw)] });
    for (let frame = 0; frame < frames; frame++) R.applyModelAnimation(binding, rules, Object.assign({ frame, scale: 1, distance: 0, moving: false }, state));
    return binding.angles[0] || 0;
}
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} against ${expected}`);

test('31: a spin with both turns at its speed standing still and by the tile on top while moving', () => {
    const still = { distance: 0, moving: false }, moving = { distance: 0.05, moving: true };
    close(spun({ trigger: 'always', speed: 120, perTile: 360 }, 60, still), 120, 'standing: its speed alone');
    close(spun({ trigger: 'always', speed: 120, perTile: 360 }, 60, moving), 120 + 0.05 * 360 * 60, 'moving: both');
    // One of the two alone is as it always was.
    close(spun({ trigger: 'always', speed: 120 }, 60, moving), 120, 'speed alone ignores travel');
    close(spun({ trigger: 'always', speed: 120, perTile: 0 }, 60, moving), 120, 'speed with Per tile at 0');
    close(spun({ trigger: 'always', perTile: 360 }, 60, still), 0, 'by the tile alone, standing: no turn');
    close(spun({ trigger: 'always', perTile: 360 }, 60, moving), 0.05 * 360 * 60, 'by the tile alone, moving');
    close(spun({ trigger: 'always', perTile: 360, speed: 0 }, 60, still), 0, 'Speed at 0 is no speed');
    close(spun({ trigger: 'always' }, 60, still), 90, 'neither named: the stock quarter turn a second');
    // A wheel that knows its radius rolls with the road, whatever else it names.
    close(spun({ trigger: 'always', radius: 0.5, speed: 120, perTile: 360 }, 60, moving), 0.05 / 0.5 * 180 / Math.PI * 60, 'by its radius');
    close(spun({ trigger: 'always', radius: 0.5, speed: 120, perTile: 360 }, 60, still), 0, 'by its radius, standing');
});

test('31: a spin for a state it is not in gains nothing from its speed, and keeps rolling by the tile', () => {
    const still = { distance: 0, moving: false }, moving = { distance: 0.05, moving: true };
    close(spun({ trigger: 'moving', speed: 120, perTile: 360 }, 60, still), 0, 'not moving: no speed, no travel');
    close(spun({ trigger: 'moving', speed: 120, perTile: 360 }, 60, moving), 120 + 0.05 * 360 * 60, 'moving: both');
    close(spun({ trigger: 'moving', speed: 120 }, 60, still), 0, 'speed alone, not moving');
    assert.equal(readRule({ type: 'spin', perTile: 120 }).speed, 0, 'a rule by the tile alone has no speed to add');
    assert.equal(readRule({ type: 'spin' }).speed, 90);
});

test('31: the card saves both and its preview is the game\'s own rule', () => {
    const e = page([], ['Blade']);
    e.selectedPartName = 'Blade';
    Object.assign(e._work, { motion: 'spin', axis: 'y', speed: 120, perTile: 360, trigger: 'always' });
    assert.deepEqual([e._workValues().speed, e._workValues().perTile], [120, 360]);
    e._syncWorkRule();
    assert.deepEqual([e._workRule.type, e._workRule.speed, e._workRule.perTile], ['spin', 120, 360]);
});

// ---- 32: occlude, phase and volume; a type the page cannot make ----

test('32: a swing\'s and a bob\'s phase is written only when not 0 and read back', () => {
    const e = page([{ name: 'Left leg', part: 'Leg', type: 'swing', trigger: 'walking', axis: 'x', degrees: 25, period: 40 },
        { name: 'Right leg', part: 'Leg', type: 'swing', trigger: 'walking', axis: 'x', degrees: 25, period: 40, phase: 0.5 },
        { name: 'Float', part: 'Leg', type: 'bob', trigger: 'always', axis: 'y', amount: 0.1, period: 60, phase: 0.25 }], ['Leg']);
    e.editRule(0);
    assert.equal(e._work.phase, 0);
    assert.equal('phase' in e._workValues(), false);
    e.editRule(1);
    assert.equal(e._work.phase, 0.5);
    assert.equal(e._workValues().phase, 0.5);
    assert.deepEqual(e.pendingKinds(), []);
    // It is part of the card's undo snapshot.
    const snapshot = e._poseSnapshot();
    e._work.phase = 0.75;
    assert.deepEqual(e.pendingKinds(), ['animation']);
    e._applySnapshot(snapshot);
    assert.equal(e._work.phase, 0.5);
    // Back to 0, the key leaves the file.
    e._work.phase = 0;
    e.savePose();
    assert.equal('phase' in e.rawAnimations[1], false);
    e.editRule(2);
    assert.equal(e._workValues().phase, 0.25);
    assert.equal(readRule(e.rawAnimations[2]).phase, 0.25);
    // A pose has none, and a swing turned into one loses it.
    e._work.motion = 'pose'; e._work.rotate = [10, 0, 0];
    e.savePose();
    assert.equal('phase' in e.rawAnimations[2], false);
    assert.match(source, /sliderRow\('r3d-card-phase', '', this\._t\('Phase'\),\s*0, 1, 0\.05/);
    assert.match(source, /bindSlider\('r3d-card-phase', v => \{ this\._work\.phase = v; \}/);
});

test('32: an effect\'s occlude and a video\'s volume are written only when not the default, as the game reads them', () => {
    // The game: occlude unless false; a video's volume 0 to 100, full when none is named.
    const effects = R.readModelEffects({ effects: [{ name: 'A', animation: 1 }, { name: 'B', animation: 1, occlude: false },
        { name: 'C', type: 'video', video: { file: 'a.webm', audio: true } }, { name: 'D', type: 'video', video: { file: 'a.webm', audio: true, volume: 40 } }] });
    assert.deepEqual(effects.map(effect => effect.occlude), [true, false, true, true]);
    assert.deepEqual([effects[2].video.volume, effects[3].video.volume], [100, 40]);
    assert.equal(Editor.videoVolume({ file: 'a.webm' }), 100);
    assert.equal(Editor.videoVolume({ volume: 40 }), 40);
    assert.equal(Editor.videoVolume({ volume: 0 }), 0);
    assert.equal(Editor.videoVolume({ volume: 250 }), 100);
    assert.equal(Editor.videoVolume(null), 100);
    // The tick is the animation kind's (the only one whose drawing the game hides by it); a light has its own.
    assert.match(source, /class="r3d-fx-occlude"\$\{work\.occlude !== false \? ' checked' : ''\}/);
    assert.match(source, /if \(event\.target\.checked\) delete work\.occlude; else work\.occlude = false;/);
    // The slider sits with Audio, dead while Audio is off, and full volume is not written.
    assert.match(source, /class="r3d-fx-vvolume" min="0" max="100" step="1" value="\$\{videoVolume\}"\$\{work\.video\.audio \? '' : ' disabled'\}/);
    assert.match(source, /if \(value === 100\) delete work\.video\.volume; else work\.video\.volume = value;/);
    // A new effect's working copy names no volume, so saving one writes none.
    const e = page();
    const work = e._normalizeEffectWork({ name: 'Screen', type: 'video' });
    assert.equal('volume' in work.video, false);
    assert.equal('occlude' in work, false);
});

test('32: a rule type the page cannot make goes by its own name and is never rewritten', async () => {
    const glow = { name: 'Lamps', part: 'Lamp', type: 'glow', trigger: 'always', color: [255, 200, 0], strength: 2 };
    const drive = { name: 'Bars', part: 'Fork', type: 'drive', input: 'steer', degrees: -30, axisVector: [0.4, 0.9, 0], exact: true };
    const e = page([glow, drive, { name: 'Odd', part: 'Lamp', type: 'wobble' }], ['Lamp', 'Fork']);
    assert.match(e.ruleSummary(glow), / — glow · Lamp · /);
    assert.match(e.ruleSummary(drive), / — drive · Fork · /);
    assert.match(e.ruleSummary(e.rawAnimations[2]), / — Spin · /, 'a type the game does not know plays as a spin');
    for (const index of [0, 1]) {
        e.editRule(index);
        assert.equal(e._cardCanSave(), false);
        assert.deepEqual(e.pendingKinds(), []);
        e._work.trigger = 'action'; e._work.clip = 'x';
        e.savePose();
        assert.equal(await e.savePending(), true);
    }
    assert.deepEqual(e.rawAnimations.slice(0, 2), [glow, drive], 'neither is touched');
    assert.equal(e.saved, 0);
    // Copied from the card, it travels as stored.
    e.selectedRule = 1;
    assert.deepEqual(e._modelRecordPayload('animation').record, drive);
    assert.match(source, /if \(!this\._cardCanSave\(\)\) \{[\s\S]{0,400}This type of animation is not edited here\./, 'the card says so in place of offering Update');
});
