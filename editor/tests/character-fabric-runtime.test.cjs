'use strict';
// The game's half of character-fabric-materials-20261024.test.cjs: split out on 2026-11-28 so that a change to the game's 3D code reruns these
// round trips alone, not the whole sweep they lived in.
// Clothing material uplift (2026-10-24): each cut garment's cloth is a fine repeating tile on its own
// coordinates (TEXCOORD_1) instead of a weave baked into the millimeter-a-texel outfit picture; trims,
// hems and prints are painted per texel from the finished cloth; hair's blended twin shares its geometry
// in the file; and the humanoid presets' triangles are held to a budget (a ratchet until it is met).
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const root = path.join(__dirname, '..', '..'), C3 = path.join(__dirname, '../src/forge/Character3D/');
const Body = require(C3 + 'HumanBody.js'), Model = require(C3 + 'CharacterModel.js'), Wardrobe = require(C3 + 'CharacterWardrobe.js');
const Glb = require(C3 + 'CharacterGlb.js'), Fabric = require(C3 + 'CharacterFabric.js'), Atlas = require(C3 + 'CharacterAtlas.js');
const Optimizer = require('../src/utils/GlbOptimizer.js');

let pack;
test.before(async () => { pack = await Body.loadPack(); });
const glbJson = glb => { const len = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true); return JSON.parse(Buffer.from(glb.subarray(20, 20 + len)).toString()); };
const stubPng = t => new Uint8Array([137, 80, 78, 71, t.width & 255, t.height & 255]);
const small = { quality: 'save', skinSize: 64, atlasSize: 64 };
// A build made only to count triangles: the occlusion shading changes colours, never a shape, and was a quarter of this file's time.
const counted = { ...small, shade: false };

test('the game reads a tile on TEXCOORD_1 and lights it through its own coordinates', async () => {
    require(path.join(root, 'runtime', 'libs', 'three.js'));
    const THREE = global.THREE, R = require(path.join(root, 'runtime', 'reactor_3d.js'));
    require(path.join(root, 'runtime', 'reactor_3d_models.js'));
    const built = Model.build(pack, { gender: 1, outfit: [{ id: 'jeans' }], hair: { style: 'bald' } }, {}, { quality: 'save', skinSize: 64 });
    built.clips = null; built.cloth = null;
    const bytes = await Model.toGlb(built, 'Jeans', stubPng), { json, bin } = R.readGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const load = R._loadGlbTexture;
    R._loadGlbTexture = () => new THREE.Texture();
    let root3;
    try { root3 = R.buildGlbTemplate(json, bin, '', null); } finally { R._loadGlbTexture = load; }
    const tiled = [];
    root3.traverse(o => { if (o.isMesh && o.material.userData.rrNormalUv1) tiled.push(o); });
    assert.ok(tiled.length >= 1, 'the trousers take their weave');
    for (const mesh of tiled) {
        assert.ok(mesh.geometry.attributes.uv1, 'with their second coordinates');
        assert.equal(mesh.material.userData.rrNormalMap.wrapS, THREE.RepeatWrapping);
        assert.ok(R.normalOnUv1(mesh.material));
    }
    assert.match(R.faceGlsl(true, true), /texture2D\(rrNormalMap, vRRUv1\)/);
    const shader = { vertexShader: 'void main() {\n}', fragmentShader: 'void main() {}' };
    R.injectUv1(shader);
    assert.match(shader.vertexShader, /vRRUv1 = uv1;\n}$/); assert.match(shader.fragmentShader, /^varying vec2 vRRUv1;/);
});
