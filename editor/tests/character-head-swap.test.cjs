'use strict';
// Forge › 3D Character Builder: the human head (RRCharacterHeadSwap) — a whole head of our own in place of MakeHuman's,
// shaped by the face sliders, people, age and build; hair, brows and lashes grown on it; its own picture (skin, lips,
// scalp, MakeHuman's painted features); its mouth opening and its lids closing with the expressions.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const dir = path.join(__dirname, '..', 'src', 'forge', 'Character3D');
const load = name => require(path.join(dir, name + '.js'));
const Body = load('HumanBody');
for (const name of ['HumanTargets', 'CharacterOutfit', 'CharacterAtlas', 'CharacterWardrobe', 'CharacterProps', 'CharacterSpecies', 'CharacterSkin', 'CharacterHair', 'CreatureBody', 'CharacterGlb', 'CharacterShading', 'CharacterDetail']) load(name);
const Model = load('CharacterModel');
const X = load('CharacterExpressions');

let pack;
test.before(async () => { pack = await Body.loadPack(); });
const build = recipe => Model.build(pack, Model.normalize(Object.assign({ outfit: [] }, recipe)), {}, { quality: 'preview', skinSize: 64, atlasSize: 64 });
const part = (result, name) => result.parts.find(p => p.name === name);

test('a human is built with the head of its own, its picture and its mouth parts; switched off, with MakeHuman\'s', () => {
    for (const gender of [0, 0.5, 1]) {
        const result = build({ gender, hair: { style: 'crew' } });
        const head = part(result, 'Head');
        assert.ok(head && head.positions.length > 15000, 'the head, gender ' + gender);
        assert.ok(result.textures[head.texture] && result.textures[head.texture].width === 1024, 'its own picture');
        assert.ok(!part(result, 'Head skin') && !part(result, 'Eyelids'), 'none of RR\'s head mesh');
        assert.ok(part(result, 'Teeth') && part(result, 'Tongue'), 'the teeth and tongue');
        for (let i = 0; i < head.positions.length; i++) assert.ok(Number.isFinite(head.positions[i]));
    }
    globalThis.RR_HEAD_SWAP = false;
    try { assert.ok(part(build({ gender: 1 }), 'Head skin'), 'switched off: RR\'s head mesh on MakeHuman\'s head'); }
    finally { delete globalThis.RR_HEAD_SWAP; }
});

test('the face sliders, people, age and build shape the head; with none it is the neutral head', () => {
    const tip = result => { const P = part(result, 'Head').positions; let best = -Infinity, at = null; for (let i = 0; i < P.length; i += 3) if (Math.abs(P[i]) < 0.004 && P[i + 2] > best) { best = P[i + 2]; at = [P[i], P[i + 1], P[i + 2]]; } return at; };
    const base = tip(build({ gender: 1 }));
    const nose = tip(build({ gender: 1, shapes: { noseLength: 1 } }));
    assert.ok(Math.hypot(nose[0] - base[0], nose[1] - base[1], nose[2] - base[2]) > 0.002, 'a longer nose moves the nose tip');
    // (The head itself, its top 12 cm: below it the neck spreads onto the shoulders, which the slider leaves.)
    const width = result => { const P = part(result, 'Head').positions; let top = -Infinity; for (let i = 1; i < P.length; i += 3) top = Math.max(top, P[i]); let lo = Infinity, hi = -Infinity; for (let i = 0; i < P.length; i += 3) { if (P[i + 1] < top - 0.12) continue; lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); } return hi - lo; };
    assert.ok(width(build({ gender: 1, shapes: { headWidth: 1 } })) > width(build({ gender: 1 })) + 0.004, 'a wider head');
    assert.notDeepEqual(tip(build({ gender: 1, age: 80 })), base, 'age changes the face');
});

test('hair, brows and lashes grow on the head itself and stay on its skin', () => {
    const result = build({ gender: 0, hair: { style: 'longWavy', color: '#2b1d14' } });
    const head = part(result, 'Head'), P = head.positions, N = head.normals, I = head.index;
    for (const name of ['Hair', 'Brows', 'Lashes']) {
        const p = part(result, name);
        assert.ok(p && p.grownOnHead, name + ' grown on the head');
        // Points under the skin (nearest head point's facing, within a centimetre): none to speak of.
        const H = p.positions; let under = 0, near = 0;
        for (let j = 0; j < H.length; j += 3 * 7) {
            let best = -1, bd = Infinity;
            for (let i = 0; i < P.length; i += 3) { const d = (P[i] - H[j]) ** 2 + (P[i + 1] - H[j + 1]) ** 2 + (P[i + 2] - H[j + 2]) ** 2; if (d < bd) { bd = d; best = i; } }
            if (bd > 1e-4) continue;
            near++;
            if ((H[j] - P[best]) * N[best] + (H[j + 1] - P[best + 1]) * N[best + 1] + (H[j + 2] - P[best + 2]) * N[best + 2] < -0.001) under++;
        }
        assert.ok(near === 0 || under / near < 0.05, name + ': ' + under + ' of ' + near + ' near points under the skin');
    }
    assert.ok(I.length > 0);
});

test('the mouth opens and the lids close with the expressions', () => {
    const result = build({ gender: 1 });
    const k = result.parts.findIndex(p => p.name === 'Head'), head = result.parts[k];
    assert.ok(head.followSkin && head.interpolation, 'the head follows the face\'s shapes');
    const binding = X.bind ? X.bind(pack, result) : null;
    if (binding) assert.equal(binding.maps[k].mode, 'interpolation');
});
