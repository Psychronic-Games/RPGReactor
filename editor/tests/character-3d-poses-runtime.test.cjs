'use strict';
// The game's half of character-3d-poses.test.cjs: split out on 2026-11-28 so that a change to the game's 3D code reruns these
// round trips alone, not the whole sweep they lived in.
// Forge › 3D Character Builder, the poses (RRCharacterPoses): no bone spins or flips from one frame to the next in
// any clip, on any body; every finger joint stays within its range and curls in its own plane; fingertips stop at
// the palm; hands hang in line with the forearms.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'src', 'forge', 'Character3D');
const load = name => require(path.join(dir, name + '.js'));
const Body = load('HumanBody');
for (const name of ['HumanTargets', 'CharacterOutfit', 'CharacterAtlas', 'CharacterWardrobe', 'CharacterProps', 'CharacterSpecies', 'CharacterSkin', 'CharacterHair', 'CreatureBody', 'CharacterGlb', 'CharacterShading', 'CharacterDetail']) load(name);
const Model = load('CharacterModel');
const Poses = load('CharacterPoses');

const DEG = 180 / Math.PI;
const dot4 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const rot = (q, v) => { const c = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], u = [q[0], q[1], q[2]], t = c(u, v).map(x => 2 * x), t2 = c(u, t); return [v[0] + q[3] * t[0] + t2[0], v[1] + q[3] * t[1] + t2[1], v[2] + q[3] * t[2] + t2[2]]; };
const key = (t, f) => Array.from(t.values.slice(f * 4, f * 4 + 4));
/** The angle a turn makes about a unit axis (signed, degrees), and what is left of it off that axis (degrees). */
function about(q, axis) {
    const a = dot(q, axis), w = q[3], l = Math.hypot(a, w) || 1;
    const swing = mul(q, [-axis[0] * a / l, -axis[1] * a / l, -axis[2] * a / l, w / l]);
    return { angle: 2 * Math.atan2(a, w) * DEG, off: 2 * Math.acos(Math.min(1, Math.abs(swing[3]))) * DEG };
}

const BODIES = [
    ['man', { gender: 1 }], ['woman', { gender: 0 }], ['heavy man', { gender: 1, extreme: true, weight: 4 }],
    ['tiny woman', { gender: 0, extreme: true, height: -3 }], ['long-limbed man', { gender: 1, extreme: true, height: 3, muscle: 1 }]
];
let pack;
const built = new Map();
const bodyOf = name => {
    if (!built.has(name)) { const b = Model.build(pack, BODIES.find(x => x[0] === name)[1], {}, { quality: 'preview' }); built.set(name, { bones: b.bones, body: b.parts.find(p => p.name === 'Body') }); }
    return built.get(name);
};
test.before(async () => { pack = await Body.loadPack(); });

test('a saved character carries its motions as clips the game plays by name, keyed lean', () => {
    const runtime = path.join(root, '..', 'runtime');
    const R = require(path.join(runtime, 'reactor_3d.js'));
    const { bones, body } = bodyOf('man');
    const clips = Poses.gameClips(bones, body);
    const names = clips.map(c => c.name);
    // The movement states the game plays a model's own clips for, without anyone setting them up.
    const states = Object.fromEntries(R.ownClipAnimations([], names.map(name => ({ name })), null).map(rule => [rule.trigger, rule.clip]));
    assert.deepEqual(states, { walking: 'Walk', dashing: 'Run', jumping: 'Jump', swimming: 'Swim', treading: 'Tread Water', climbing: 'Climb', crouchWalking: 'Crouch Walk' });
    for (const n of ['Sword Swing', 'Guard', 'Hit', 'Death', 'Cast Spell', 'Throw', 'Dodge', 'Pistol Aim', 'Rifle Aim', 'Fight Stance']) assert.ok(names.includes(n), n);
    assert.deepEqual(Poses.gameClips(bones, body, 'none'), []);
    assert.ok(Poses.gameClips(bones, body, 'all').length === Poses.GAME_CLIPS.length, 'all the motions');
    let bytes = 0;
    const hips = bones.findIndex(b => b.parent < 0);
    for (const c of clips) {
        const end = c.times[c.times.length - 1];
        assert.ok(c.tracks.some(t => t.bone === hips && t.path === 'translation'), `${c.name} carries the hips' height`);
        for (const t of c.tracks) {
            const d = t.path ? 3 : 4;
            assert.equal(t.values.length, t.times.length * d, `${c.name}: ${bones[t.bone].name} keys`);
            assert.ok(t.times[0] === 0 && Math.abs(t.times[t.times.length - 1] - end) < 1e-6, `${c.name}: ${bones[t.bone].name} spans the clip`);
            for (let i = 1; i < t.times.length; i++) assert.ok(t.times[i] > t.times[i - 1], `${c.name}: keys in order`);
            bytes += t.values.length * 4 + t.times.length * 4;
        }
    }
    assert.ok(bytes < 400 * 1024, `the motions' keys come to ${(bytes / 1024).toFixed(0)} KB`);
    // A body lying down lies on the floor: its lowest skin at the floor when the fall has ended.
    const death = clips.find(c => c.name === 'Death'), t = death.tracks.find(x => x.path === 'translation');
    assert.ok(t.values[t.values.length - 2] < bones[hips].head[1] * 0.45, 'the fallen body lies low');
});

test('Save to Project builds a humanoid rig sidecar and maps the saved mocap clips to game slots', async () => {
    const Glb = load('CharacterGlb');
    const Optimizer = require(path.join(root, 'src/utils/GlbOptimizer.js'));
    const R = require(path.join(root, '..', 'runtime/reactor_3d.js'));
    require(path.join(root, '..', 'runtime/reactor_3d_models.js'));
    const { bones, body } = bodyOf('man'), result = { bones, parts: [body], clips: [{ name: 'Idle', ...Glb.idleClip(bones, {}) }] };
    const ready = Poses.savedModel(result, 'useful');
    assert.equal(ready.sidecar.rig.template, 'humanoid');
    assert.ok(ready.rigBinary.byteLength > 0);
    const sidecar = structuredClone(ready.sidecar);
    sidecar.rig.weightsBin = R.decodeRigWeightsBinary(ready.rigBinary);
    const rig = R.readModelRig(sidecar);
    assert.ok(rig && rig.bones.length >= 17, 'the game reads the saved rig without rigging it again');
    const bytes = Glb.toGlb(result, { name: 'Saved mocap', clips: result.clips.concat(ready.clips) });
    const { json } = Optimizer.parseGlb(bytes);
    const animations = json.animations.map(a => ({ name: a.name }));
    const rules = R.readModelAnimationRules(sidecar, animations);
    for (const [state, clip] of Object.entries({ walking: 'Walk', dashing: 'Run', jumping: 'Jump', swimming: 'Swim', treading: 'Tread Water', climbing: 'Climb' })) {
        const rule = rules.find(r => r.trigger === state);
        assert.equal(rule?.type, 'clip', state + ' uses the saved mocap');
        assert.equal(rule.clip, clip);
        assert.ok(json.animations.some(a => a.name === clip && a.channels.length > 20), clip + ' carries skeletal keys');
    }
    const none = Poses.savedModel(result, 'none');
    assert.equal(none.clips.length, 0);
    assert.equal(none.sidecar.rig.template, 'humanoid', 'rigging remains automatic with motion export disabled');
});
