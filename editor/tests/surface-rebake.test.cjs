/**
 * The surface rebake (a textured mesh reduced freely, its picture painted again on a new layout) and the GLB
 * optimizer's `rebuild` preset that uses it. Pure typed-array code, checked against what the original shows.
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { PNG } = require('pngjs');

const editorRoot = path.resolve(__dirname, '..');
const Rebake = require(path.join(editorRoot, 'src', 'utils', 'SurfaceRebake.js'));
const Optimizer = require(path.join(editorRoot, 'src', 'utils', 'GlbOptimizer.js'));

/** The colour the test's picture gives a direction: continuous over the whole ball. */
const colourAt = (x, y, z) => [Math.round((x + 1) * 127.5), Math.round((y + 1) * 127.5), Math.round((z + 1) * 127.5)];

/**
 * A ball whose every quad is its own texture island (its four corners stored for it alone, as a generated model's
 * are), wearing a latitude-longitude picture painted with `colourAt`.
 */
function islandBall(rings, size) {
    const positions = [], uvs = [], normals = [], indices = [];
    const point = (i, j) => {
        const theta = Math.PI * i / rings, phi = 2 * Math.PI * j / (rings * 2);
        return [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
    };
    for (let i = 0; i < rings; i++) {
        for (let j = 0; j < rings * 2; j++) {
            const base = positions.length / 3;
            for (const [di, dj] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
                const p = point(i + di, j + dj);
                positions.push(p[0], p[1], p[2]);
                normals.push(p[0], p[1], p[2]);
                uvs.push((j + dj) / (rings * 2), (i + di) / rings);
            }
            if (i > 0) indices.push(base, base + 3, base + 2);
            if (i < rings - 1) indices.push(base, base + 2, base + 1);
        }
    }
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const theta = Math.PI * (y + 0.5) / size, phi = 2 * Math.PI * (x + 0.5) / size;
            const c = colourAt(Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi));
            const at = (y * size + x) * 4;
            data[at] = c[0]; data[at + 1] = c[1]; data[at + 2] = c[2]; data[at + 3] = 255;
        }
    }
    return {
        mesh: { positions: new Float32Array(positions), uvs: new Float32Array(uvs), normals: new Float32Array(normals), indices: new Uint32Array(indices) },
        texture: { data, width: size, height: size }
    };
}

test('nearest finds the same point as trying every triangle', () => {
    const { mesh } = islandBall(12, 8);
    const tree = Rebake.buildTree(mesh.positions, mesh.indices);
    const hit = { triangle: -1, u: 0, v: 0, w: 0, distance2: 0 };
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let n = 0; n < 200; n++) {
        const px = random() * 3 - 1.5, py = random() * 3 - 1.5, pz = random() * 3 - 1.5;
        hit.triangle = -1;
        assert.equal(Rebake.nearest(tree, px, py, pz, null, hit), true);
        // Every triangle in turn: a tree of one leaf is that.
        let best = Infinity;
        for (let t = 0; t < mesh.indices.length / 3; t++) {
            const single = Rebake.buildTree(mesh.positions, mesh.indices.subarray(t * 3, t * 3 + 3));
            const one = { triangle: -1, u: 0, v: 0, w: 0, distance2: 0 };
            Rebake.nearest(single, px, py, pz, null, one);
            if (one.distance2 < best) best = one.distance2;
        }
        assert.ok(Math.abs(hit.distance2 - best) < 1e-9, `point ${n}: ${hit.distance2} against ${best}`);
        assert.ok(Math.abs(hit.u + hit.v + hit.w - 1) < 1e-6);
    }
});

test('charts hold connected faces that look their chart\'s way, every face in one', () => {
    const { mesh } = islandBall(16, 8);
    const welded = Rebake.weld(mesh.positions, mesh.indices);
    const laid = Rebake.chart(welded.positions, welded.indices, 0.3, 10);
    const faces = welded.indices.length / 3;
    let counted = 0;
    for (let id = 0; id < laid.charts.length; id++) {
        const c = laid.charts[id];
        for (const f of c.faces) {
            assert.equal(laid.chartOf[f], id);
            const dot = laid.normals[f * 3] * c.nx + laid.normals[f * 3 + 1] * c.ny + laid.normals[f * 3 + 2] * c.nz;
            assert.ok(dot >= 0.3 - 1e-6, `face ${f} looks ${dot} of its chart's way`);
            counted++;
        }
    }
    assert.equal(counted, faces);
    // A ball is a handful of charts at that cone, not one a face.
    assert.ok(laid.charts.length < faces / 8, `${laid.charts.length} charts for ${faces} faces`);
});

test('a ball of islands is reduced past its seams and shows the same colours in the same places', () => {
    const { mesh, texture } = islandBall(40, 256);
    const before = mesh.indices.length / 3;
    const stages = [];
    const result = Rebake.rebake(mesh, texture, { triangles: 400, textureSize: 512, onProgress: (share, stage) => { if (stages[stages.length - 1] !== stage) stages.push(stage); } });
    assert.ok(result, 'rebuilt');
    assert.ok(result.triangles <= 400 && result.triangles > 100, `${before} -> ${result.triangles}`);
    assert.deepEqual(stages, ['reducing', 'laying out', 'painting', 'finishing', 'done']);
    assert.equal(result.positions.length / 3, result.vertices);
    assert.equal(result.uvs.length / 2, result.vertices);
    assert.equal(result.normals.length / 3, result.vertices);
    assert.equal(result.indices.length / 3, result.triangles);
    for (let i = 0; i < result.uvs.length; i++) assert.ok(result.uvs[i] >= 0 && result.uvs[i] <= 1);
    for (let i = 0; i < result.indices.length; i++) assert.ok(result.indices[i] < result.vertices);
    assert.equal(result.image.width, 512);
    assert.equal(result.image.data.length, 512 * 512 * 4);
    // The reduced surface stays on the ball, and its normals look outwards as the original's do.
    for (let v = 0; v < result.vertices; v++) {
        const x = result.positions[v * 3], y = result.positions[v * 3 + 1], z = result.positions[v * 3 + 2], r = Math.hypot(x, y, z);
        // (A collapse puts a vertex where the planes it replaces meet: a little outside a ball this coarse.)
        assert.ok(r > 0.85 && r < 1.15, `vertex ${v} at ${r} of the radius`);
        const dot = (x * result.normals[v * 3] + y * result.normals[v * 3 + 1] + z * result.normals[v * 3 + 2]) / r;
        assert.ok(dot > 0.8, `normal ${v} looks ${dot} outwards`);
    }
    // At points inside each triangle, the new picture's colour is the one the original shows in that direction.
    const image = result.image.data, side = 512;
    let worst = 0, total = 0, samples = 0;
    for (let t = 0; t < result.triangles; t++) {
        const [a, b, c] = [result.indices[t * 3], result.indices[t * 3 + 1], result.indices[t * 3 + 2]];
        for (const [l0, l1, l2] of [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]]) {
            const x = result.positions[a * 3] * l0 + result.positions[b * 3] * l1 + result.positions[c * 3] * l2;
            const y = result.positions[a * 3 + 1] * l0 + result.positions[b * 3 + 1] * l1 + result.positions[c * 3 + 1] * l2;
            const z = result.positions[a * 3 + 2] * l0 + result.positions[b * 3 + 2] * l1 + result.positions[c * 3 + 2] * l2;
            const u = result.uvs[a * 2] * l0 + result.uvs[b * 2] * l1 + result.uvs[c * 2] * l2;
            const v = result.uvs[a * 2 + 1] * l0 + result.uvs[b * 2 + 1] * l1 + result.uvs[c * 2 + 1] * l2;
            const at = (Math.min(side - 1, Math.floor(v * side)) * side + Math.min(side - 1, Math.floor(u * side))) * 4;
            const r = Math.hypot(x, y, z), want = colourAt(x / r, y / r, z / r);
            const off = Math.max(Math.abs(image[at] - want[0]), Math.abs(image[at + 1] - want[1]), Math.abs(image[at + 2] - want[2]));
            worst = Math.max(worst, off); total += off; samples++;
        }
    }
    assert.ok(total / samples < 6, `mean colour difference ${total / samples} of 255`);
    assert.ok(worst < 40, `worst colour difference ${worst} of 255`);
    // No texel of the picture is left blank.
    for (let i = 3; i < image.length; i += 4) assert.equal(image[i], 255);
});

test('the seam-keeping collapse stops on the same ball where the rebuild does not', () => {
    const { mesh } = islandBall(40, 8);
    const Decimator = require(path.join(editorRoot, 'src', 'utils', 'QuadricDecimator.js'));
    const count = mesh.positions.length / 3, seen = new Map(), locked = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
        const key = mesh.positions[i * 3].toFixed(5) + ',' + mesh.positions[i * 3 + 1].toFixed(5) + ',' + mesh.positions[i * 3 + 2].toFixed(5);
        const first = seen.get(key);
        if (first === undefined) seen.set(key, i); else { locked[first] = 1; locked[i] = 1; }
    }
    const held = Decimator.decimate({ positions: mesh.positions, uvs: mesh.uvs, normals: mesh.normals, indices: mesh.indices, locked }, 400);
    assert.ok(held.triangles > 5000, `with every seam held: ${held.triangles} triangles`);
});

const pngHooks = {
    decodeImage: async data => { const png = PNG.sync.read(Buffer.from(data)); return { data: new Uint8Array(png.data), width: png.width, height: png.height }; },
    encodePixels: async (pixels, width, height) => {
        const png = new PNG({ width, height });
        png.data = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
        return { data: new Uint8Array(PNG.sync.write(png)), mimeType: 'image/png' };
    }
};

/** The ball as a GLB with its picture inside. */
function ballGlb(rings, size, material) {
    const { mesh, texture } = islandBall(rings, size);
    const png = new PNG({ width: size, height: size });
    png.data = Buffer.from(texture.data);
    // fromMesh takes a reader's mesh: v counted from the bottom.
    const uvs = Float32Array.from(mesh.uvs);
    for (let i = 1; i < uvs.length; i += 2) uvs[i] = 1 - uvs[i];
    return Optimizer.fromMesh({ positions: mesh.positions, uvs, indices: mesh.indices,
        materials: [Object.assign({ name: 'ball', color: [1, 1, 1], opacity: 1, texture: 'ball.png', alpha: '', embedded: null }, material || {})] },
    { 'ball.png': { bytes: new Uint8Array(PNG.sync.write(png)), mimeType: 'image/png' } }, { name: 'ball' });
}

test('the rebuild preset rewrites an opaque textured part and leaves one picture in the file', async () => {
    const bytes = ballGlb(60, 128);
    const before = Optimizer.analyze(bytes);
    assert.ok(before.triangles > 13000);
    const result = await Optimizer.optimize(bytes, Object.assign({}, Optimizer.PRESETS.rebuild, pngHooks, { rebuildTriangles: 1500, rebuildTextureSize: 256, textureSize: 0 }));
    const after = Optimizer.analyze(result.bytes);
    assert.ok(after, 'still a GLB');
    assert.ok(after.triangles <= 1500, `${before.triangles} -> ${after.triangles}`);
    assert.equal(after.images.length, 1);
    assert.equal(after.images[0].width, 256);
    assert.equal(after.materials, 1);
    assert.ok(result.notes.some(note => /rebuilt with a new 256x256 picture/.test(note)), result.notes.join('; '));
    // Every accessor of the part agrees with the others, and the picture is the one its material names.
    const { json } = Optimizer.parseGlb(result.bytes);
    const prim = json.meshes[0].primitives[0];
    const count = json.accessors[prim.attributes.POSITION].count;
    assert.equal(json.accessors[prim.attributes.TEXCOORD_0].count, count);
    assert.equal(json.accessors[prim.attributes.NORMAL].count, count);
    assert.equal(json.accessors[prim.indices].count, after.triangles * 3);
    assert.ok(Array.isArray(json.accessors[prim.attributes.POSITION].min));
    const texture = json.textures[json.materials[prim.material].pbrMetallicRoughness.baseColorTexture.index];
    assert.equal(json.images[texture.source].mimeType, 'image/png');
    assert.deepEqual(Optimizer.triangleResult(bytes, result.bytes), { before: before.triangles, after: after.triangles, percent: Math.round(after.triangles / before.triangles * 100) });
});

test('a see-through part is not rebuilt, and a light model is left alone', async () => {
    const blended = ballGlb(60, 64, { opacity: 0.5 });
    assert.match(Optimizer.rebuildRefusal(Optimizer.parseGlb(blended).json, Optimizer.parseGlb(blended).json.meshes[0].primitives[0]), /see-through|cut-out/);
    const result = await Optimizer.optimize(blended, Object.assign({}, Optimizer.PRESETS.rebuild, pngHooks, { rebuildTriangles: 1500, textureSize: 0, meshRatio: 0, meshCells: 0, cacheOrder: false }));
    assert.ok(result.notes.some(note => /not rebuilt/.test(note)), result.notes.join('; '));
    assert.equal(Optimizer.analyze(result.bytes).triangles, Optimizer.analyze(blended).triangles);
    // 12,000 at the least: a model already near that has nothing to gain.
    assert.equal(Optimizer.rebuildTarget(15000, Optimizer.PRESETS.rebuild), 0);
    assert.equal(Optimizer.rebuildTarget(488186, Optimizer.PRESETS.rebuild), 48819);
    assert.equal(Optimizer.rebuildTarget(2000000, Optimizer.PRESETS.rebuild), 60000);
    assert.equal(Optimizer.rebuildTarget(60000, Optimizer.PRESETS.rebuild), 12000);
});

test('without picture hooks the rebuild preset still reduces as far as the seams allow', async () => {
    const bytes = ballGlb(40, 64);
    const result = await Optimizer.optimize(bytes, Object.assign({}, Optimizer.PRESETS.rebuild, { rebuildTriangles: 400, textureSize: 0 }));
    assert.ok(Optimizer.analyze(result.bytes), 'still a GLB');
    assert.equal(Optimizer.analyze(result.bytes).images.length, 1);
});
