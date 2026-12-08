/**
 * Long clothing (owner, 2026-12-05: Carol's coat): found by the rig and hung on chains of bones
 * (ModelRigger.clothChains), weighted to them and not the legs, and swung by the game (Reactor3D.ClothChains).
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const Rig = require('../src/database/ModelRigger.js');

function box(out, [x0, y0, z0], [x1, y1, z1]) {
    const base = out.positions.length / 3;
    for (const [x, y, z] of [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]) out.positions.push(x, y, z);
    for (const [a, b, c] of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5]]) out.index.push(base + a, base + b, base + c);
}
/** An open tube (a skirt) round the y axis from y0 up to y1, radius r. */
function tube(out, r, y0, y1, around = 24, down = 10) {
    const base = out.positions.length / 3;
    for (let j = 0; j <= down; j++) for (let i = 0; i < around; i++) {
        const a = i / around * Math.PI * 2;
        out.positions.push(Math.sin(a) * r, y1 - (y1 - y0) * j / down, Math.cos(a) * r);
    }
    for (let j = 0; j < down; j++) for (let i = 0; i < around; i++) {
        const a = base + j * around + i, b = base + j * around + (i + 1) % around, c = a + around, d = b + around;
        out.index.push(a, c, b, b, c, d);
    }
    return base;
}
/** A figure 10 tall: a torso, two legs, and a skirt round the legs hanging from the waist, apart from them. */
function figure() {
    const model = { positions: [], index: [] };
    box(model, [-1.2, 5, -0.6], [1.2, 9, 0.6]);
    box(model, [-1.0, 0, -0.4], [-0.2, 5.2, 0.4]);
    box(model, [0.2, 0, -0.4], [1.0, 5.2, 0.4]);
    const skirt = tube(model, 1.9, 1.5, 5.2);
    const bones = Rig.bonesFromMarkers(Rig.defaultMarkers({ x: 2.4, y: 10, z: 1.2 }), 'humanoid');
    const set = (name, head, tail) => { const bone = bones.find(b => b.name === name); bone.head = head; bone.tail = tail; };
    set('Hips', [0, 5.2, 0], [0, 6.5, 0]);
    for (const [side, x] of [['Left', 0.6], ['Right', -0.6]]) {
        set(side + 'UpperLeg', [x, 5.2, 0], [x, 2.8, 0]);
        set(side + 'LowerLeg', [x, 2.8, 0], [x, 0.4, 0]);
        set(side + 'Foot', [x, 0.4, 0], [x, 0, 0.3]);
    }
    return { meshes: [{ positions: Float32Array.from(model.positions), index: Uint32Array.from(model.index) }], bones, skirt };
}

test('a skirt round the legs is found, hung on chains all round, and weighed to them, never to the legs', () => {
    const { meshes, bones, skirt } = figure();
    const cloth = Rig.clothChains(meshes, bones, { height: 10 });
    assert.ok(cloth, 'found');
    const loose = cloth.loose[0];
    const skirtCount = 24 * 11;
    let found = 0;
    for (let v = skirt; v < skirt + skirtCount; v++) if (loose[v]) found++;
    assert.ok(found > skirtCount * 0.8, `most of the skirt (${found} of ${skirtCount})`);
    for (let v = 0; v < skirt; v++) assert.equal(loose[v], 0, 'the body and the legs are not clothing');
    assert.equal(cloth.spec.chains.length, 8, 'a chain each eighth of the way round');
    for (const chain of cloth.spec.chains) assert.equal(chain.bones.length, 4);
    for (const collider of cloth.spec.colliders.filter(c => /Leg$/.test(c.bone))) assert.ok(collider.radius >= 0.25 && collider.radius < 0.9, collider.bone + ' as wide as the leg (at least the least a leg is given): ' + collider.radius);
    const hipsCollider = cloth.spec.colliders.find(c => c.bone === 'Hips');
    assert.ok(hipsCollider && hipsCollider.radius > 1 && hipsCollider.radius < 1.6, 'the hips as wide as the body at the waist: ' + (hipsCollider && hipsCollider.radius));
    const all = bones.concat(cloth.bones);
    assert.equal(all[cloth.bones[0].parent].name, 'Hips', 'each chain hangs from the hips');
    const weights = Rig.computeWeights(meshes, all, { height: 10, cloth: { loose: cloth.loose, bones: cloth.clothBones, keep: cloth.keep } })[0];
    for (let v = skirt + 24 * 3; v < skirt + skirtCount; v++) {
        for (let k = 0; k < 4; k++) {
            if (!weights.weights[v * 4 + k]) continue;
            assert.doesNotMatch(all[weights.indices[v * 4 + k]].name, /Leg|Foot/, 'a skirt vertex is never moved by a leg');
        }
    }
    const legVertex = 8 + 4;
    assert.match(all[weights.indices[legVertex * 4]].name, /Leg|Foot/, 'and a leg is still its own');
});

test('no clothing, no chains: a body without anything hanging from its hips', () => {
    const { meshes, bones } = figure();
    const body = { positions: meshes[0].positions.slice(0, 24 * 3), index: meshes[0].index.slice(0, 36 * 3) };
    assert.equal(Rig.clothChains([body], bones, { height: 10 }), null);
});

test('the game swings the chains: lengths kept, out of the legs, lagging behind a body that moves, still at rest', () => {
    global.self = global;
    global.window = global;
    const root = path.resolve(__dirname, '..', '..');
    require(path.join(root, 'runtime', 'libs', 'three.js'));
    const R = require(path.join(root, 'runtime', 'reactor_3d.js'));
    const bonesDef = [
        { name: 'Hips', parent: -1, head: [0, 5, 0], tail: [0, 6, 0] },
        { name: 'LeftUpperLeg', parent: 0, head: [0.6, 5, 0], tail: [0.6, 2.5, 0] },
        { name: 'LeftLowerLeg', parent: 1, head: [0.6, 2.5, 0], tail: [0.6, 0, 0] },
        { name: 'Cloth0_0', parent: 0, head: [0, 5, 1], tail: [0, 4, 1] },
        { name: 'Cloth0_1', parent: 3, head: [0, 4, 1], tail: [0, 3, 1] },
        { name: 'Cloth0_2', parent: 4, head: [0, 3, 1], tail: [0, 2, 1] }
    ];
    const spec = R.ClothChains.read({ chains: [{ bones: ['Cloth0_0', 'Cloth0_1', 'Cloth0_2'], tip: [0, 2, 1] }], colliders: [{ bone: 'LeftUpperLeg', to: 'LeftLowerLeg', radius: 0.5 }], height: 10 }, bonesDef);
    assert.ok(spec && spec.chains.length === 1);
    assert.equal(R.ClothChains.read({ chains: [{ bones: ['Nobody'], tip: [0, 0, 0] }] }, bonesDef), null, 'a chain of bones the rig lacks is no chain');
    const THREE = global.THREE;
    const model = new THREE.Group(), inner = new THREE.Group();
    model.add(inner);
    const nodes = bonesDef.map(def => { const bone = new THREE.Bone(); bone.name = def.name; return bone; });
    bonesDef.forEach((def, i) => {
        const parent = def.parent >= 0 ? bonesDef[def.parent].head : [0, 0, 0];
        nodes[i].position.set(def.head[0] - parent[0], def.head[1] - parent[1], def.head[2] - parent[2]);
        (def.parent >= 0 ? nodes[def.parent] : inner).add(nodes[i]);
    });
    model.userData.rrCloth = spec;
    const binding = { root: inner, meshes: [] };
    let frame = 0;
    const tip = () => binding.cloth.chains[0].points[3].clone();
    for (; frame < 120; frame++) R.ClothChains.step(binding, { frame });
    const still = tip();
    assert.ok(Math.abs(still.x) < 1e-3 && Math.abs(still.z - 1) < 0.05 && Math.abs(still.y - 2) < 0.05, 'at rest it hangs where it was made: ' + still.toArray().map(v => v.toFixed(3)));
    // The body walks forward (+z): the hem trails behind it.
    for (let k = 0; k < 10; k++, frame++) { model.position.z += 0.08; model.updateMatrixWorld(true); R.ClothChains.step(binding, { frame }); }
    const moving = tip();
    assert.ok(moving.z - model.position.z < 1 - 0.05, 'the hem lags behind a body moving forward');
    const chain = binding.cloth.chains[0];
    for (let j = 1; j <= 3; j++) assert.ok(Math.abs(chain.points[j].distanceTo(chain.points[j - 1]) - 1) < 0.1, 'each link keeps its length, within a tenth');
    // A leg swung into the chain's way pushes it out.
    nodes[1].quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.9);
    for (let k = 0; k < 30; k++, frame++) R.ClothChains.step(binding, { frame });
    const legFrom = nodes[1].getWorldPosition(new THREE.Vector3()), legTo = nodes[2].getWorldPosition(new THREE.Vector3());
    for (const point of chain.points.slice(1)) {
        const line = legTo.clone().sub(legFrom), t = Math.max(0, Math.min(1, point.clone().sub(legFrom).dot(line) / line.lengthSq()));
        assert.ok(point.distanceTo(legFrom.clone().addScaledVector(line, t)) >= 0.5 - 1e-6, 'out of the leg');
    }
    // The bones lie along the joints.
    const head = nodes[5].getWorldPosition(new THREE.Vector3());
    assert.ok(head.distanceTo(chain.points[2]) < 1e-3, 'the last bone starts where its joint is');
});

test('a hand with spread fingers beside the skirt is the hand\'s, not clothing: the mesh joins the fingers to the hand, not to the skirt (owner, 2026-12-05)', () => {
    const { meshes, bones, skirt } = figure();
    const model = { positions: Array.from(meshes[0].positions), index: Array.from(meshes[0].index) };
    // A palm low beside the skirt and three fingers below it, apart from each other by air, joined to the palm.
    const handFrom = model.positions.length / 3;
    const joinedBox = ([x0, y0, z0], [x1, y1, z1]) => box(model, [x0, y0, z0], [x1, y1, z1]);
    joinedBox([2.3, 3.2, -0.3], [2.9, 4.0, 0.3]);
    for (const z of [-0.25, 0, 0.25]) {
        const base = model.positions.length / 3;
        joinedBox([2.5, 2.4, z - 0.06], [2.7, 3.2, z + 0.06]);
        // Each finger shares the palm's lower face corners where they meet (a joined mesh), by a triangle to the palm.
        model.index.push(handFrom + 1, base + 2, base + 3);
    }
    const hand = { name: 'RightHand', parent: 0, head: [2.6, 4.4, 0], tail: [2.6, 2.4, 0] };
    const arm = { name: 'RightLowerArm', parent: 0, head: [2.6, 6.5, 0], tail: [2.6, 4.4, 0] };
    const all = bones.filter(b => !/Hand$|LowerArm$/.test(b.name) || !b.name.startsWith('Right')).concat([arm, hand]);
    const mesh = { positions: Float32Array.from(model.positions), index: Uint32Array.from(model.index) };
    const cloth = Rig.clothChains([mesh], all, { height: 10 });
    assert.ok(cloth, 'the skirt is still found');
    for (let v = handFrom; v < mesh.positions.length / 3; v++) assert.equal(cloth.loose[0][v], 0, 'no part of the hand or its fingers is clothing');
    let skirtFound = 0;
    for (let v = skirt; v < skirt + 24 * 11; v++) skirtFound += cloth.loose[0][v];
    assert.ok(skirtFound > 24 * 11 * 0.8, 'and the skirt still is');
});

test('the clothing push in the shader names nothing GLSL keeps for itself (a variable called "out" left Carol undrawn)', () => {
    const source = require('node:fs').readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_3d_models.js'), 'utf8');
    const start = source.indexOf('shader.vertexShader = "attribute float rrCloth;');
    const glsl = source.slice(start, source.indexOf('].join(', start));
    assert.ok(start > 0 && glsl.includes('#include <skinning_vertex>'), 'the push follows the skinning');
    const reserved = ['in', 'out', 'inout', 'input', 'output', 'sample', 'filter', 'common', 'partition', 'active', 'smooth', 'flat', 'centroid', 'layout', 'uniform', 'varying', 'attribute', 'precision', 'invariant', 'discard', 'return', 'struct', 'void', 'const', 'buffer', 'shared', 'texture', 'mix', 'step', 'length', 'dot', 'cross', 'max', 'min', 'clamp'];
    const declared = [];
    for (const match of glsl.matchAll(/\b(?:vec[234]|float|int|bool)\s+([a-zA-Z_]\w*)/g)) declared.push(match[1]);
    for (const match of glsl.matchAll(/,\s*([a-zA-Z_]\w*)\s*=/g)) declared.push(match[1]);
    assert.ok(declared.length >= 6, 'its names were read: ' + declared.join(' '));
    for (const name of declared) assert.ok(!reserved.includes(name), name + ' is GLSL\'s own word');
});
