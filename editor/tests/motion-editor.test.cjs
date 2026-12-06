/**
 * The Motion editor: every pose rule sharing a name edited as one motion,
 * saved back as the same rules the game plays.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const RRMotionEditor = require('../src/database/MotionEditor.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const hostWith = animations => {
    const host = {
        rawAnimations: JSON.parse(JSON.stringify(animations)),
        partNames: ['Head', 'LeftUpperArm'],
        saved: 0,
        _t: text => text,
        saveRules() { this.saved++; },
        renderRuleList() {},
        _sim: { action: null },
        _detail: null
    };
    return host;
};

test('a motion opens as one track per part and saves back unchanged', () => {
    const wave = [
        { name: 'Wave', part: 'RightUpperArm', type: 'pose', trigger: 'action', period: 45, keys: [{ at: 0.15, rotate: [-10, 0, -120], move: [0, 0, 0] }, { at: 0.85, rotate: [-10, 0, -120], move: [0, 0, 0] }] },
        { name: 'Idle', part: '', type: 'spin', trigger: 'always', speed: 90 },
        { name: 'Wave', part: 'Head', type: 'pose', trigger: 'action', period: 45, keys: [{ at: 0.5, rotate: [0, -8, 0], move: [0, 0, 0] }], effects: [{ at: 0.5, se: { name: 'Cursor1' } }] }
    ];
    const host = hostWith(wave);
    const editor = new RRMotionEditor(host);
    editor.open('Wave');
    assert.equal(editor.motion.frames, 90);
    assert.deepEqual(editor.motion.tracks.map(t => t.part), ['RightUpperArm', 'Head']);
    editor.commit();
    assert.equal(host.saved, 1);
    // Positions and every other rule are kept, and fields the editor does not own ride along.
    assert.deepEqual(host.rawAnimations.map(r => r.name), ['Wave', 'Wave', 'Idle']);
    assert.deepEqual(host.rawAnimations[1].effects, wave[2].effects);
    assert.deepEqual(host.rawAnimations[0].keys, wave[0].keys);
});

test('a pose\'s Scale, set on the classic card, is kept by a save here', () => {
    const host = hostWith([
        { name: 'Swell', part: 'Head', type: 'pose', trigger: 'action', period: 30, keys: [{ at: 0.2, rotate: [0, 0, 0], move: [0, 0, 0], resize: [1.5, 1.5, 1.5] }, { at: 0.8, rotate: [0, 0, 0], move: [0, 0, 0] }] },
        { name: 'Swell', part: 'LeftUpperArm', type: 'pose', trigger: 'action', period: 30, rotate: [10, 0, 0], move: [0, 0, 0], resize: [2, 2, 2] }
    ]);
    const editor = new RRMotionEditor(host);
    editor.open('Swell');
    editor.commit();
    const [head, arm] = host.rawAnimations;
    assert.deepEqual(head.keys.map(k => k.resize), [[1.5, 1.5, 1.5], undefined], 'a key keeps its own size, and one without gains none');
    // A pose without keys becomes one key, and a keyed pose is sized by its keys alone: the rule's size moves onto it.
    assert.deepEqual(arm.keys, [{ at: 0.5, rotate: [10, 0, 0], move: [0, 0, 0], resize: [2, 2, 2] }]);
    assert.equal(arm.resize, undefined);
});

test('renaming, retiming and a stance write every part of the motion', () => {
    const host = hostWith([
        { name: 'Guard', part: 'LeftUpperArm', type: 'pose', trigger: 'action', period: 15, hold: true, rotate: [-40, 0, 20], move: [0, 0, 0] },
        { name: 'Guard', part: 'Head', type: 'pose', trigger: 'action', period: 15, hold: true, rotate: [5, 0, 0], move: [0, 0, 0] }
    ]);
    const editor = new RRMotionEditor(host);
    editor.open('Guard');
    assert.equal(editor.motion.hold, true);
    editor.motion.name = 'Block';
    editor.motion.frames = 20;
    editor.commit();
    assert.deepEqual(host.rawAnimations.map(r => [r.name, r.period, r.hold, r.rotate]), [['Block', 10, true, [-40, 0, 20]], ['Block', 10, true, [5, 0, 0]]]);
});

test('saving replaces only the motion\'s own rules, and the list selection follows it', () => {
    const host = hostWith([
        { name: 'Spin', part: '', type: 'spin', trigger: 'always', speed: 90 },
        { name: 'Nod', part: 'Head', type: 'pose', trigger: 'action', period: 20, keys: [{ at: 0.9, rotate: [5, 0, 0] }, { at: 0.2, rotate: [20, 0, 0] }] },
        { name: 'Wave', part: 'LeftUpperArm', type: 'pose', trigger: 'action', period: 30, keys: [{ at: 0.5, rotate: [0, 0, 90] }] }
    ]);
    const editor = new RRMotionEditor(host);
    editor.open('Nod');
    assert.deepEqual(editor.motion.tracks[0].keys.map(k => k.at), [0.2, 0.9], 'keys open in order');
    // A name another motion has must not take that motion's rules with it.
    editor.motion.name = 'Wave';
    editor.commit();
    assert.equal(host.rawAnimations.filter(r => r.part === 'LeftUpperArm').length, 1);
    assert.equal(host.selectedRule, 1);
    // A new motion appends; with every track removed it leaves nothing selected.
    editor.open(null);
    editor.motion.tracks.push({ part: 'Head', keys: [{ at: 0.5, rotate: [1, 0, 0], move: [0, 0, 0] }] });
    editor.commit();
    assert.equal(host.selectedRule, 3);
    editor.motion.tracks.length = 0;
    editor.commit();
    assert.equal(host.selectedRule, -1);
    assert.equal(host.rawAnimations.length, 3);
});

test('an unnamed motion saves over its rules, not beside them', () => {
    const host = hostWith([{ part: 'Head', type: 'pose', trigger: 'action', period: 20, keys: [{ at: 0.5, rotate: [20, 0, 0] }] }]);
    const editor = new RRMotionEditor(host);
    editor.open(undefined);
    editor.commit();
    assert.equal(host.rawAnimations.length, 1);
    assert.equal(host.rawAnimations[0].name, editor.motion.name);
});

test('a slider keys the selected part at the playhead, between keys included', () => {
    global.Reactor3D = { sampleModelKeys: () => ({ rotate: [1, 2, 3], move: [0, 0, 0] }) };
    try {
        const host = hostWith([{ name: 'Nod', part: 'Head', type: 'pose', trigger: 'action', period: 20, keys: [{ at: 0.5, rotate: [20, 0, 0], move: [0, 0, 0] }] }]);
        const editor = new RRMotionEditor(host);
        editor.open('Nod');
        editor.playhead = 0.25;
        const stop = editor.keyAtPlayhead(editor.motion.tracks[0], true);
        assert.deepEqual([stop.at, stop.rotate], [0.25, [1, 2, 3]], 'a new key starts from the pose already there');
        assert.deepEqual(editor.motion.tracks[0].keys.map(k => k.at), [0.25, 0.5]);
        editor.playhead = 0.5;
        assert.equal(editor.keyAtPlayhead(editor.motion.tracks[0], false).rotate[0], 20);
    } finally {
        delete global.Reactor3D;
    }
});

test('the 3D Models page lists a motion as one row and previews it through the editor', () => {
    const db = read('src/database/Database3DEditor.js');
    assert.match(db, /const group = this\.motionGroup\(index\);\n\s*if \(group && group\[0\] !== index\) return;/);
    assert.match(db, /if \(this\.motionEditor && this\.motionEditor\.active\) rules = this\.motionEditor\.previewRules\(this\.playRules, frame\);/);
    assert.match(read('index.html'), /<script src="src\/database\/MotionEditor\.js"><\/script>\n\s*<script src="src\/utils\/AnimationPreviewLayer\.js">/);
});

test('a preset or a motion save keeps the card\'s rule and remembered work on the same rules', () => {
    const Database3DEditor = require('../src/database/Database3DEditor.js');
    const editor = Object.create(Database3DEditor.prototype);
    Object.assign(editor, {
        rawAnimations: [
            { name: 'Rifle', type: 'clip', trigger: 'action', clip: 'Rifle' },
            { name: 'Wave', part: 'Head', type: 'pose', trigger: 'action', period: 30, keys: [] },
            { name: 'Wave', part: 'Arm', type: 'pose', trigger: 'action', period: 30, keys: [] },
            { name: 'Sneak', type: 'clip', trigger: 'walking', clip: 'Sneak' }
        ],
        _editingRule: 3, selectedRule: 3, _poses: { '': { editingRule: 3 } },
        motionEditor: null, _detail: { querySelector: () => null }, _t: text => text,
        saveRules() {}, renderRuleList() {}
    });
    // Reapplying Wave moves its rules to the end: the card must still point at Sneak.
    editor.applyMotionPreset({ name: 'Wave', rules: [{ name: 'Wave', part: 'Head', type: 'pose', trigger: 'action', keys: [] }] });
    assert.equal(editor.rawAnimations[editor._editingRule].name, 'Sneak');
    assert.equal(editor.rawAnimations[editor._poses[''].editingRule].name, 'Sneak');
    // A motion saved with a part added shifts the rules after it.
    const host = Object.assign(editor, { rawAnimations: [editor.rawAnimations[0], editor.rawAnimations[2], editor.rawAnimations[1]], partNames: [], _t: text => text, _sim: { action: null } });
    host._editingRule = 2;
    const motion = new RRMotionEditor(host);
    motion.open('Wave');
    motion.motion.tracks.push({ part: 'Arm', keys: [{ at: 0.5, rotate: [1, 0, 0], move: [0, 0, 0] }] });
    motion.commit();
    assert.deepEqual(host.rawAnimations.map(r => r.name), ['Rifle', 'Wave', 'Wave', 'Sneak']);
    assert.equal(host.rawAnimations[host._editingRule].name, 'Sneak');
});

test('▶ with the Motion editor open plays its own motion there and closes it for any other', () => {
    const Database3DEditor = require('../src/database/Database3DEditor.js');
    const editor = Object.create(Database3DEditor.prototype);
    let closed = 0;
    editor.motionEditor = { active: true, motion: { original: 'Wave', name: 'Wave' }, playing: false, playhead: 0.6,
        renderPlayButton() {}, close() { closed++; this.active = false; } };
    assert.equal(editor._motionEditorTakesPlay('Wave'), true);
    assert.deepEqual([editor.motionEditor.playing, editor.motionEditor.playhead, closed], [true, 0, 0]);
    assert.equal(editor._motionEditorTakesPlay('Rifle'), false);
    assert.equal(closed, 1);
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'src/database/Database3DEditor.js'), 'utf8'),
        /playRuleAction\(name\) \{\n\s*if \(this\._motionEditorTakesPlay\(name\)\) return;/);
});

test('Escape on the 3D Models page closes the Motion editor or a dialog over it, not the database', () => {
    const Database3DEditor = require('../src/database/Database3DEditor.js');
    const editor = Object.create(Database3DEditor.prototype);
    let closed = 0;
    Object.assign(editor, { _detail: { isConnected: true }, _selectMode: false, selectedPartName: null, _modelRecordListKind: () => null,
        motionEditor: { active: true, close() { closed++; this.active = false; } } });
    const press = target => { const e = { key: 'Escape', target, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} }; editor._onKeyDown(e); return e; };
    const inDialog = { closest: selector => selector === '.rr-modal-overlay' ? {} : null };
    assert.equal(press(inDialog).prevented, false, 'the dialog handles its own Escape');
    assert.equal(closed, 0);
    assert.equal(press({ closest: () => null }).prevented, true);
    assert.equal(closed, 1);
    const source = fs.readFileSync(path.join(__dirname, '..', 'src/database/Database3DEditor.js'), 'utf8');
    assert.match(source, /RRKeyboardNavigation\.modal\(overlay, \{ onEscape: \(\) => close\(\) \}\)/, 'Preset Motions closes on its own Escape');
});

test('the play button keeps its pause glyph while playing: the language pass leaves it alone', () => {
    assert.match(read('src/database/MotionEditor.js'), /<button type="button" class="rr-btn-chip r3d-motion-play" data-rr-i18n-skip="1"><\/button>/);
});

test('a motion played once starts at rest: its lead-in to pose 1 is a step with its own seconds (owner, 2026-12-05)', () => {
    const fs = require('fs'), path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'MotionEditor.js'), 'utf8');
    const Editor = new Function(source + '\nreturn RRMotionEditor;')();
    const e = Object.create(Editor.prototype);
    // One part, one pose at the very start of 0.3 s (the MonitorArm's Motion 1, made before the Rest card): no lead-in.
    e.motion = { name: 'Swing out', trigger: 'action', repeat: false, hold: false, frames: 18, tracks: [{ part: 'arm', keys: [{ at: 0, rotate: [0, 0, 40], move: [0, 0, 0] }] }] };
    assert.equal(e.startsAtRest(), true);
    assert.equal(e.gapAfter(-1), 0, 'pose 1 at the start: it begins bent');
    assert.equal(e.setGap(-1, 0.5), true);
    assert.equal(e.gapAfter(-1), 0.5, 'half a second from rest to pose 1');
    assert.equal(Math.round(e.seconds() * 100) / 100, 0.8, 'the motion grows by the lead-in');
    assert.equal(e.gapAfter(0), 0.3, 'the time after pose 1 is kept');
    e.setGap(-1, 0);
    assert.equal(e.gapAfter(-1), 0);
    // A held stance and a looping motion have no Rest card.
    e.motion.hold = true;
    assert.equal(e.startsAtRest(), false);
    e.motion.hold = false; e.motion.repeat = true;
    assert.equal(e.startsAtRest(), false);
    // The storyboard: Rest first, every step's seconds typed on its card, Play from rest, nothing bent at rest.
    assert.match(source, /class="r3d-motion-card r3d-motion-rest/);
    assert.match(source, /<input type="number" class="r3d-motion-step-input" data-no-stepper data-step="\$\{i\}"/);
    assert.match(source, /this\.playhead = this\.perPart \|\| this\.startsAtRest\(\) \? 0 :/);
    assert.match(source, /bending\(\) \{ return !!this\.motion && \(this\.perPart \|\| \(this\.step === null && !this\.restShown\)\); \}/);
    assert.match(source, /this\.playhead = this\.poseTimes\(\)\[0\] \?\? \(this\.startsAtRest\(\) \? 1 : 0\);/, 'a new motion bends its first pose 0.3 s after rest');
});

test('a motion played once ends back at rest or stays in its last pose, as chosen; Rest shows the motion off', () => {
    const fs = require('fs'), path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'MotionEditor.js'), 'utf8');
    const Editor = new Function(source + '\nreturn RRMotionEditor;')();
    const e = Object.create(Editor.prototype);
    const motion = stay => ({ name: 'Extend', trigger: 'action', repeat: false, hold: false, stay, frames: 30, tracks: [{ part: 'arm', keys: [{ at: 1, rotate: [0, 0, 40], move: [0, 0, 0] }] }] });
    assert.equal(e.rulesOf(motion(true))[0].stay, true, 'one-way: written as the runtime\'s stay');
    assert.equal('stay' in e.rulesOf(motion(false))[0], false, 'back to rest: no stay');
    assert.equal('stay' in e.rulesOf(Object.assign(motion(true), { repeat: true }))[0], false, 'a repeating motion never stays');
    assert.ok(Editor.MANAGED.includes('stay'), 'the editor owns it, so a file\'s own stay is read and written back');
    // Rest: the motion's action let go, whatever pose 1's time.
    e.motion = motion(false);
    e.host = { _sim: { action: { name: '__motion' } } };
    e.restShown = true;
    e.playing = false;
    e._previewBuilt = null;
    e._previewStamp = () => 1;
    e.previewRules([], 100);
    assert.equal(e.host._sim.action, null);
    assert.match(source, /if \(this\.startsAtRest\(\) && !motion\.stay\) this\.restShown = true;/, 'played to its end, a motion that goes back shows Rest');
});

test('a motion that stays holds its last pose through any time after it, in the game and the editor (owner, 2026-12-05: it snapped back, then to the pose)', () => {
    const path = require('path'), fs = require('fs');
    global.self = global; global.window = global;
    require(path.join(__dirname, '..', '..', 'runtime', 'libs', 'three.js'));
    const R = require(path.join(__dirname, '..', '..', 'runtime', 'reactor_3d.js'));
    // The MonitorArm's Motion 1: rest, pose 1 two thirds in, then a tenth of a second left.
    const keys = [{ at: 0.667, rotate: [0, 0, 40], move: [0, 0, 0] }];
    const at = (stay, p) => R.sampleModelKeys({ keys, trigger: 'action', stay }, p).rotate[2];
    assert.ok(Math.abs(at(false, 1)) < 1e-6, 'without stay, the time after the last pose goes back to rest');
    assert.equal(at(true, 0.9), 40, 'staying: held through it');
    assert.equal(at(true, 1), 40);
    const out = { rotate: [0, 0, 0], move: [0, 0, 0], resize: [1, 1, 1] };
    R._sampleModelKeysInto({ keys, trigger: 'action', stay: true }, 0.95, out);
    assert.equal(out.rotate[2], 40, 'the game\'s own sampler agrees');
    R._sampleModelKeysInto({ keys, trigger: 'action', stay: false }, 1, out);
    assert.ok(Math.abs(out.rotate[2]) < 1e-6);
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'MotionEditor.js'), 'utf8');
    assert.match(source, /if \(m\.stay && times\.length && this\.gapAfter\(times\.length - 1\) > 0\) this\.setGap\(times\.length - 1, 0\);/, 'choosing Stay leaves no time after the last pose');
});
