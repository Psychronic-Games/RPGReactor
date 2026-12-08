/**
 * MeshRepair (filling a mesh's holes) and the optimizer's repair pass, on shapes whose answer is known:
 * a closed cube, a cube missing a face, a flat card, a shallow tray without its lid, an L-shaped opening,
 * a duplicate triangle, and a GLB end to end.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const Repair = require('../src/utils/MeshRepair.js');
const Optimizer = require('../src/utils/GlbOptimizer.js');

// A box from (0,0,0) to (w,h,d) as quads (4 corners each, counter-clockwise seen from outside), each its own vertices
// (as a textured model has them: every face its own UVs).
function box(w, h, d, { skip = [] } = {}) {
    const faces = {
        bottom: [[0, 0, 0], [w, 0, 0], [w, 0, d], [0, 0, d]],
        top: [[0, h, 0], [0, h, d], [w, h, d], [w, h, 0]],
        front: [[0, 0, d], [w, 0, d], [w, h, d], [0, h, d]],
        back: [[0, 0, 0], [0, h, 0], [w, h, 0], [w, 0, 0]],
        left: [[0, 0, 0], [0, 0, d], [0, h, d], [0, h, 0]],
        right: [[w, 0, 0], [w, h, 0], [w, h, d], [w, 0, d]]
    };
    const positions = [], uvs = [], indices = [];
    let face = 0;
    for (const [name, quad] of Object.entries(faces)) {
        if (skip.includes(name)) continue;
        const base = positions.length / 3;
        for (const p of quad) positions.push(...p);
        // Each face its own square of the texture.
        const u = (face % 3) / 3, v = Math.floor(face / 3) / 2;
        uvs.push(u, v, u + 0.3, v, u + 0.3, v + 0.45, u, v + 0.45);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        face++;
    }
    return { positions: Float32Array.from(positions), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices) };
}

const point = (array, i) => [array[i * 3], array[i * 3 + 1], array[i * 3 + 2]];
const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];

/** The triangles the repair added, as points, from its result. */
function patchTriangles(mesh, result) {
    const all = new Float32Array(mesh.positions.length + result.position.length);
    all.set(mesh.positions);
    all.set(result.position, mesh.positions.length);
    const kept = result.indices.length - result.report.added * 3;
    const out = [];
    for (let i = kept; i < result.indices.length; i += 3) out.push([0, 1, 2].map(k => point(all, result.indices[i + k])));
    return out;
}

test('a closed box has no holes, and nothing changes', () => {
    const mesh = box(1, 1, 1);
    assert.deepEqual(Repair.survey(mesh.positions, mesh.indices, 24), { openEdges: 0, holes: 0 });
    const result = Repair.fillHoles({ ...mesh });
    assert.equal(result.report.filled, 0);
    assert.equal(result.copies.length, 0);
    assert.deepEqual(Array.from(result.indices), Array.from(mesh.indices));
});

test('a box missing its top is closed by a patch that faces out, in one colour of the side beside it', () => {
    const mesh = box(2, 1, 1, { skip: ['top'] });
    assert.deepEqual(Repair.survey(mesh.positions, mesh.indices, 20), { openEdges: 4, holes: 1 }, 'the four rim edges: one hole (sides split by their UVs still close)');
    const result = Repair.fillHoles({ ...mesh });
    assert.equal(result.report.filled, 1);
    assert.equal(result.report.added, 2, 'a rectangle is two triangles');
    assert.equal(result.report.openEdgesAfter, 0, 'closed');
    for (const [a, b, c] of patchTriangles(mesh, result)) {
        assert.ok(a[1] === 1 && b[1] === 1 && c[1] === 1, 'the patch lies where the top was');
        assert.ok(cross(sub(b, a), sub(c, a))[1] > 0, 'wound to face up, out of the box, as its neighbours face out');
    }
    for (let j = 0; j < result.copies.length; j++) assert.deepEqual([result.normal[j * 3], result.normal[j * 3 + 1], result.normal[j * 3 + 2]], [0, 1, 0]);
    // One UV for the whole patch, inside a side's own square of the texture (not on its edge, not between squares).
    const uv = [result.uv[0], result.uv[1]];
    for (let j = 1; j < result.copies.length; j++) assert.deepEqual([result.uv[j * 2], result.uv[j * 2 + 1]], uv);
    const inSquare = [0, 1, 2, 3, 4].some(face => {
        const u = (face % 3) / 3, v = Math.floor(face / 3) / 2;
        return uv[0] > u && uv[0] < u + 0.3 && uv[1] > v && uv[1] < v + 0.45;
    });
    assert.ok(inSquare, `UV ${uv} lies inside one side's square`);
});

test('a flat card keeps its open edge: a patch would only lie on top of it', () => {
    const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    const indices = Uint32Array.from([0, 1, 2, 0, 2, 3]);
    const result = Repair.fillHoles({ positions, indices });
    assert.equal(result.report.holes, 1);
    assert.equal(result.report.sheets, 1);
    assert.equal(result.report.filled, 0);
    assert.equal(result.report.openEdgesAfter, 4);
});

test('a shallow tray without its lid is a hole, not a sheet', () => {
    // 10 by 10, 0.3 deep (3% of the lid's size, about the shallowest panel of a generated console).
    const mesh = box(10, 0.3, 10, { skip: ['top'] });
    const result = Repair.fillHoles({ ...mesh });
    assert.equal(result.report.filled, 1);
    assert.equal(result.report.sheets, 0);
    assert.equal(result.report.openEdgesAfter, 0);
});

test('an L-shaped opening is cut into triangles that cover exactly its area', () => {
    // A floor of a 4 by 4 grid of unit squares with an L of three inner squares missing (an opening that is not convex).
    const positions = [], indices = [];
    const missing = new Set(['1,1', '2,1', '1,2']);
    const at = new Map();
    const vertex = (x, z) => { const key = x + ',' + z; if (!at.has(key)) { at.set(key, positions.length / 3); positions.push(x, 0, z); } return at.get(key); };
    for (let x = 0; x < 4; x++) for (let z = 0; z < 4; z++) {
        if (missing.has(x + ',' + z)) continue;
        const a = vertex(x, z), b = vertex(x, z + 1), c = vertex(x + 1, z + 1), d = vertex(x + 1, z);
        indices.push(a, b, c, a, c, d);
    }
    // Walls round the outside, so the floor is not a flat sheet: a box 4 by 1 by 4 without its top whose floor has the L.
    const wall = (p, q) => {
        const a = vertex(...p), b = vertex(...q);
        const top = positions.length / 3;
        positions.push(p[0], 1, p[1], q[0], 1, q[1]);
        indices.push(a, b, top + 1, a, top + 1, top);
    };
    // Each wall's foot runs against the floor's edge beside it, as a closed surface's neighbours do.
    for (let i = 0; i < 4; i++) { wall([i, 0], [i + 1, 0]); wall([4, i], [4, i + 1]); wall([i + 1, 4], [i, 4]); wall([0, i + 1], [0, i]); }
    const mesh = { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
    const result = Repair.fillHoles(mesh);
    const patches = patchTriangles(mesh, result).filter(tri => tri.every(p => p[1] === 0));
    assert.ok(patches.length >= 4, 'the L, triangulated');
    const area = patches.reduce((sum, [a, b, c]) => sum + Math.abs(cross(sub(b, a), sub(c, a))[1]) / 2, 0);
    assert.ok(Math.abs(area - 3) < 1e-6, `the patches cover the three squares (${area}), no more`);
    for (const [a, b, c] of patches) assert.ok(cross(sub(b, a), sub(c, a))[1] > 0, 'faces up into the tray, as the floor round it does');
    assert.equal(result.report.openEdgesAfter, 0, 'the L and the open top, both closed');
});

test('a second copy of a triangle is removed', () => {
    const mesh = box(1, 1, 1);
    const indices = Uint32Array.from([...mesh.indices, ...mesh.indices.slice(0, 3)]);
    const result = Repair.fillHoles({ positions: mesh.positions, indices });
    assert.equal(result.report.duplicate, 1);
    assert.equal(result.indices.length, mesh.indices.length);
});

test('a GLB\'s holes are filled in place; a cut-out material\'s are left; the optimizer can fill them before reducing', async () => {
    const open = box(2, 1, 1, { skip: ['top', 'front'] });
    const glb = Optimizer.fromMesh({ positions: open.positions, uvs: open.uvs, indices: open.indices,
        groups: [{ name: 'Crate', material: 0, start: 0, count: open.indices.length }],
        materials: [{ name: 'Crate', color: [1, 1, 1], opacity: 1, texture: '', alpha: '', embedded: null }] }, {}, { name: 'crate' });
    assert.deepEqual(Optimizer.holeCount(glb), { holes: 1, openEdges: 6 }, 'top and front missing together: one opening round both');
    const repaired = Optimizer.repairHoles(glb);
    assert.equal(repaired.repair.filled, 1);
    assert.deepEqual(Optimizer.holeCount(repaired.bytes), { holes: 0, openEdges: 0 });
    const { json } = Optimizer.parseGlb(repaired.bytes);
    const position = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
    assert.ok(Array.isArray(position.min) && Array.isArray(position.max), 'positions keep their bounds, as glTF requires');
    assert.equal(Optimizer.repairHoles(repaired.bytes).bytes, repaired.bytes, 'a closed model comes back as it was');

    const cutout = Optimizer.parseGlb(glb).json;
    cutout.materials[0].alphaMode = 'MASK';
    const again = Optimizer.repairHoles(rebuilt(glb, cutout));
    assert.equal(again.repair.filled, 0, 'a cut-out picture\'s holes are meant');
    assert.equal(again.repair.cutout, 1);

    const optimized = await Optimizer.optimize(glb, { repairHoles: true });
    assert.equal(optimized.repair.filled, 1);
    assert.equal(Optimizer.holeCount(optimized.bytes).holes, 0);
});

/** A GLB with its JSON chunk replaced (same binary chunk). */
function rebuilt(bytes, json) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const jsonLength = view.getUint32(12, true);
    const bin = bytes.subarray(20 + jsonLength);
    let text = JSON.stringify(json);
    while (text.length % 4) text += ' ';
    const head = new TextEncoder().encode(text);
    const out = new Uint8Array(20 + head.length + bin.length);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, 0x46546C67, true);
    outView.setUint32(4, 2, true);
    outView.setUint32(8, out.length, true);
    outView.setUint32(12, head.length, true);
    outView.setUint32(16, 0x4E4F534A, true);
    out.set(head, 20);
    out.set(bin, 20 + head.length);
    return out;
}
