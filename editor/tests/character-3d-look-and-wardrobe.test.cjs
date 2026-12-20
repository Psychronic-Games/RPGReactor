'use strict';
// Forge › 3D Character Builder upgrades: procedural eyes + iris normals, anisotropic hair sheen +
// strand normals + rootColor/gloss, skin micro-normal, and new everyday garments & presets.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const dir = path.join(__dirname, '../src/forge/Character3D');
const load = name => require(path.join(dir, name + '.js'));
const Body = load('HumanBody');
for (const name of ['HumanTargets', 'CharacterOutfit', 'CharacterAtlas', 'CharacterFabric', 'CharacterGarmentDetails', 'CharacterWardrobe', 'CharacterProps', 'CharacterSpecies', 'CharacterSkin', 'CharacterHair', 'CreatureBody', 'CharacterGlb', 'CharacterShading', 'CharacterDetail']) load(name);
const Model = load('CharacterModel');
const Skin = load('CharacterSkin');
const Hair = load('CharacterHair');
const Glb = load('CharacterGlb');
const Wardrobe = load('CharacterWardrobe');
const Fabric = load('CharacterFabric');

let pack;
test.before(async () => {
    pack = await Body.loadPack();
});

test('eyes support innerColor, limbal ring, and recessed tangent-space iris normal map', () => {
    const norm = Skin.normalizeEyes({ color: '#3b6ea5', innerColor: '#d49a3a', limbal: 1.4 });
    assert.equal(norm.innerColor, '#d49a3a');
    assert.equal(norm.limbal, 1);
    assert.equal(Skin.normalizeEyes({ innerColor: 'bad', limbal: -2 }).innerColor, '');
    assert.equal(Skin.normalizeEyes({ innerColor: 'bad', limbal: -2 }).limbal, 0);

    const size = 128;
    const src = new Uint8Array(size * size * 4).fill(255);
    const blue = Skin.paintEyes(src, size, { color: '#2b6cb0', innerColor: '', limbal: 0.85 });
    const heterochromia = Skin.paintEyes(src, size, { color: '#2b6cb0', innerColor: '#e0a020', limbal: 0.85 });
    const noLimbal = Skin.paintEyes(src, size, { color: '#2b6cb0', innerColor: '', limbal: 0 });
    // MakeHuman eye UV layout puts the two irises at (0.708, 0.259) and (0.292, 0.671), radius ~0.108 * size.
    const cx = 0.708, cy = 0.259, irisR = 0.108 * 1.2;
    const px = (buf, u, v) => {
        const i = (Math.floor(v * size) * size + Math.floor(u * size)) * 4;
        return [buf[i], buf[i + 1], buf[i + 2]];
    };
    const innerBlue = px(blue, cx + irisR * 0.45, cy);
    const innerGold = px(heterochromia, cx + irisR * 0.45, cy);
    assert.ok(innerGold[0] > innerBlue[0] + 20, 'custom innerColor warms the inner iris ring');
    const rimDark = px(blue, cx + irisR * 0.90, cy);
    const rimNone = px(noLimbal, cx + irisR * 0.90, cy);
    assert.ok(rimDark[2] < rimNone[2] - 12, 'limbal slider darkens the outer iris border');

    const normal = Skin.paintEyeNormal(size, { size: 1.2, pupilSize: 1 });
    assert.equal(normal.length, size * size * 4);
    const scleraN = px(normal, 0.05, 0.05);
    assert.deepEqual(scleraN, [128, 128, 255], 'sclera stays flat tangent normal');
    let varied = 0;
    for (let y = Math.floor((cy - irisR) * size); y < Math.floor((cy + irisR) * size); y++) {
        for (let x = Math.floor((cx - irisR) * size); x < Math.floor((cx + irisR) * size); x++) {
            const i = (y * size + x) * 4;
            if (Math.abs(normal[i] - 128) > 4 || Math.abs(normal[i + 1] - 128) > 4) varied++;
        }
    }
    assert.ok(varied > 80, 'iris carries radial/concave normal relief');
});

test('hair generates wispy card atlas, strand normal map, rootColor tinting, and anisotropic glTF sheen', () => {
    const h = Hair.normalizeHair({ style: 'long', color: '#d8b46a', rootColor: '#2a1c12', gloss: 0.8 });
    assert.equal(h.rootColor, '#2a1c12');
    assert.equal(h.gloss, 0.8);
    assert.equal(Hair.normalizeHair({ gloss: 5 }).gloss, 1);

    const tex = Hair.hairTexture(512);
    const norm = Hair.hairNormalTexture(512);
    assert.equal(tex.width, 512);
    assert.equal(norm.width, 512);
    assert.equal(norm.name, 'hair_n.png');
    let normalSlope = 0;
    for (let i = 0; i < norm.data.length; i += 4) {
        if (Math.abs(norm.data[i] - 128) > 12) normalSlope++;
    }
    assert.ok(normalSlope > 512 * 32, 'hair normal map encodes cylindrical strand curvature');

    const eyeSource = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(255) };
    const built = Model.build(pack, Model.normalize({
        gender: 0.25,
        hair: { style: 'long', color: '#d8b46a', rootColor: '#2a1c12', gloss: 0.75 },
        eyes: { color: '#3b6ea5', innerColor: '#c9933a', limbal: 0.8 },
        outfit: []
    }), {}, { eyeSource });
    assert.ok(built.textures['hair_n.png'], 'hair_n.png texture is attached');
    assert.ok(built.textures['eyes_n.png'], 'eyes_n.png texture is attached');
    const hairPart = built.parts.find(p => p.name === 'Hair');
    const eyesPart = built.parts.find(p => p.name === 'Eyes');
    assert.equal(hairPart.normalTexture, 'hair_n.png');
    assert.equal(eyesPart.normalTexture, 'eyes_n.png');

    const hairLook = Glb.materialLook(hairPart);
    assert.ok(hairLook.anisotropy > 0.5, 'head hair enables anisotropy');
    assert.ok(Math.abs(hairLook.anisotropyRotation - Math.PI / 2) < 1e-6, 'anisotropy aligns across strand V axis');
    const browsPart = built.parts.find(p => p.name === 'Brows');
    assert.equal(Glb.materialLook(browsPart).anisotropy, undefined, 'brows do not enable head-hair anisotropy');

    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const images = {};
    for (const key of Object.keys(built.textures)) images[key] = fakePng;
    const glb = Glb.toGlb(built, { images, characterMaterials: true });
    const jsonLen = new DataView(glb.buffer, glb.byteOffset + 12, 4).getUint32(0, true);
    const json = JSON.parse(Buffer.from(glb.buffer, glb.byteOffset + 20, jsonLen).toString('utf8'));
    assert.ok((json.extensionsUsed || []).includes('KHR_materials_anisotropy'), 'GLB declares KHR_materials_anisotropy');
    const hairMat = json.materials.find(m => m.name === 'Hair');
    const eyesMat = json.materials.find(m => m.name === 'Eyes');
    assert.ok(hairMat.extensions?.KHR_materials_anisotropy?.anisotropyStrength > 0.5, 'Hair GLB material carries anisotropy strength');
    assert.ok(hairMat.normalTexture != null, 'Hair GLB material carries normalTexture');
    assert.ok(eyesMat.normalTexture != null, 'Eyes GLB material carries normalTexture');
});

test('new everyday garments and outfit presets build cleanly on female and male bodies', () => {
    const prevStrict = globalThis.RR_DETAILS_STRICT;
    globalThis.RR_DETAILS_STRICT = true;
    try {
        const newGarments = ['foldoverSweater', 'motoJacket', 'bomberJacket', 'overshirt', 'slipDress', 'highTops'];
        assert.equal(Fabric.kindFor('knit', 'foldoverSweater'), 'rib');
        assert.equal(Fabric.kindFor('leather', 'motoJacket'), 'leather');
        assert.equal(Fabric.kindFor('cloth', 'bomberJacket'), 'ripstop');
        assert.equal(Fabric.kindFor('cloth', 'overshirt'), 'felt');
        assert.equal(Fabric.kindFor('silk', 'slipDress'), 'satin');
        assert.equal(Fabric.kindFor('canvas', 'highTops'), 'canvas');

        for (const id of newGarments) {
            const def = Wardrobe.BY_ID.get(id);
            assert.ok(def, `garment ${id} is registered`);
            assert.ok((def.details || []).length <= 3, `garment ${id} has at most 3 detail controls`);
            for (const gender of [0.2, 0.8]) {
                const res = Model.build(pack, Model.normalize({ gender, hair: { style: 'bald' }, outfit: [{ id }] }));
                assert.ok(res.parts.length >= 6, `${id} (gender=${gender}) produces garment geometry`);
                for (const p of res.parts) {
                    assert.ok(p.positions.length > 0 && p.index.length > 0, `${id}:${p.name} has non-empty mesh`);
                    for (let i = 0; i < Math.min(30, p.positions.length); i++) assert.ok(Number.isFinite(p.positions[i]), `${id}:${p.name} has finite coords`);
                }
            }
        }
        for (const pid of ['streetwear', 'biker', 'flannel']) {
            const preset = Wardrobe.PRESETS.find(p => p.id === pid);
            assert.ok(preset, `preset ${pid} exists`);
            const res = Model.build(pack, Model.normalize({ gender: 0.4, hair: { style: 'bald' }, outfit: preset.items }));
            assert.ok(res.parts.length >= 10, `preset ${pid} builds full outfit`);
        }
    } finally {
        globalThis.RR_DETAILS_STRICT = prevStrict;
    }
});
