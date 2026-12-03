'use strict';
delete globalThis.RR_DEFAULT_PICTURES;   // full-size pictures: smaller ones are painted without helpers
// Forge › 3D Character Builder: the outfit's picture and the shoes' are painted on helper threads where a build may wait
// for them (src/forge/HelperThreads.js; the live build's worker): the outfit chart by chart, the shoes in bands of rows.
// They are the same pictures, to the byte, as one thread paints. (Helpers are off under node --test: turned on here, two.)
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'src', 'forge', 'Character3D');
const load = name => require(path.join(dir, name + '.js'));
const Body = load('HumanBody');
for (const name of ['HumanTargets', 'CharacterOutfit', 'CharacterAtlas', 'CharacterWardrobe', 'CharacterProps', 'CharacterSpecies', 'CharacterSkin', 'CharacterHair', 'CreatureBody', 'CharacterGlb', 'CharacterShading', 'CharacterDetail']) load(name);
const Model = load('CharacterModel');
const Threads = require(path.join(root, 'src', 'forge', 'HelperThreads.js'));

const sameBytes = (a, b) => a.byteLength === b.byteLength && Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));

test('a dressed character\'s outfit and shoe pictures painted on helpers are the ones painted on one thread', async () => {
    // A recipe with cut garments and shoes (seed 6: a tunic, trousers and boots).
    const recipe = Model.random(6, { theme: 'Armor' });
    const build = async () => Model.build(await Body.loadPack(), recipe, {}, { quality: 'preview' });
    Threads.force = true; Threads.MOST = 2;
    let helped;
    try {
        helped = await build();
        assert.ok(Threads.runs >= 2, 'painted on helpers: ' + Threads.runs + ' runs ' + Threads.why);
    } finally { Threads.close(); Threads.force = false; }
    const runs = Threads.runs, alone = await build();
    assert.equal(Threads.runs, runs, 'the second build on one thread');
    const names = Object.keys(alone.textures).filter(name => /^outfit|shoe|boot/.test(name));
    assert.ok(names.includes('outfit.png'), 'an outfit picture: ' + Object.keys(alone.textures).join(', '));
    assert.ok(names.length >= 2, 'and a shoe picture: ' + names.join(', '));
    for (const name of names) assert.ok(helped.textures[name] && sameBytes(helped.textures[name].data, alone.textures[name].data), name + ' the same');
});
