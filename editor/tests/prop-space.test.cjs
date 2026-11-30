'use strict';
// 3D Prop Builder › Space: planets, gas giants, stars, moons, asteroids and cloud banks.
// Every type builds whole and finite within its triangle budget, standing on its origin; a seed gives the
// same model and another seed a different one; a planet's clouds, atmosphere and rings come and go with
// their settings; a custom picture replaces the painted surface; Spin is a looping clip on one bone; the
// GLB carries the blending and glow; a recipe saves into a project from Node; every word is translated.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const props = path.join(root, 'src', 'forge', 'Props');
global.THREE = require(path.join(root, 'node_modules', 'three'));
const Model = require(path.join(props, 'PropModel.js'));
const Catalog = require(path.join(props, 'PropCatalog.js'));
const Space = require(path.join(props, 'SpaceProp.js'));
const Paint = require(path.join(props, 'SpacePaint.js'));
const { PNG } = require(path.join(root, 'node_modules', 'pngjs'));
const encode = t => { const p = new PNG({ width: t.width, height: t.height }); p.data = Buffer.from(t.data); return PNG.sync.write(p); };

const SMALL = { textureSize: 128 };
const tris = b => b.parts.reduce((n, p) => n + p.index.length / 3, 0);
const lowest = b => { let low = Infinity; for (const p of b.parts) for (let i = 1; i < p.positions.length; i += 3) low = Math.min(low, p.positions[i]); return low; };
const hash = b => { let h = 0; for (const p of b.parts) { for (let i = 0; i < p.positions.length; i += 5) h = (h * 31 + Math.round(p.positions[i] * 1000)) | 0; if (p.colors) for (let i = 0; i < p.colors.length; i += 7) h = (h * 31 + Math.round(p.colors[i] * 1000)) | 0; } for (const t of Object.values(b.textures)) for (let i = 0; i < t.data.length; i += 97) h = (h * 31 + t.data[i]) | 0; return h + ':' + tris(b); };
const finite = b => b.parts.every(p => ['positions', 'normals', 'uvs', 'weights'].every(k => !p[k] || p[k].every(Number.isFinite)) && (!p.colors || p.colors.every(Number.isFinite)));
const partNamed = (b, re) => b.parts.filter(p => re.test(p.name));
const SPACE = Catalog.TYPES.filter(t => t.category === 'space');
const BUDGET = { planet: 42000, star: 21000, moon: 20000, asteroid: 16000, cloudbank: 1500 };

test('Space lists its seven types, each starting as itself and building whole within its budget on the floor', () => {
    assert.deepEqual(SPACE.map(t => t.id), ['space-planet', 'space-gas', 'space-star', 'space-moon', 'space-asteroid', 'space-asteroids', 'space-cloud']);
    assert.equal(Catalog.CATEGORIES.find(c => c.id === 'space').label, 'Space');
    for (const t of SPACE) {
        assert.ok(Catalog.ICONS[t.icon] && !/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(Catalog.ICONS[t.icon]), t.id + ' has a line icon');
        const start = Model.normalize(t.start());
        assert.equal(Catalog.typeOf(start).id, t.id, t.id + ' starts as itself');
        const b = Model.build(start, {}, SMALL);
        assert.ok(finite(b), t.id + ' finite');
        assert.ok(tris(b) > 0 && tris(b) <= BUDGET[t.kind], `${t.id}: ${tris(b)} triangles`);
        assert.ok(Math.abs(lowest(b)) < 1e-4, t.id + ' stands on its origin');
        assert.equal(Model.sidecar(b).transform.offset[1], Math.round(lowest(b) * 10000) / 10000);
        for (const p of b.parts) assert.ok(p.index.every(i => i < p.positions.length / 3), t.id + ' ' + p.name + ' indices in range');
        assert.ok(Catalog.grouped(t.label).flatMap(g => g.types).some(x => x.id === t.id), t.id + ' found by its name');
    }
    assert.ok(Catalog.grouped('asteroid belt').flatMap(g => g.types).some(t => t.id === 'space-asteroids'));
});

test('a seed gives the same body every time and another seed a different one', () => {
    const recipes = [{ kind: 'planet', type: 'terran' }, { kind: 'planet', type: 'gas' }, { kind: 'star' }, { kind: 'moon' }, { kind: 'asteroid' }, { kind: 'asteroid', count: 8 }, { kind: 'cloudbank' }];
    for (const r of recipes) {
        const a = hash(Model.build({ ...r, seed: 7 }, {}, SMALL)), again = hash(Model.build({ ...r, seed: 7 }, {}, SMALL)), other = hash(Model.build({ ...r, seed: 8 }, {}, SMALL));
        assert.equal(a, again, r.kind + ' same seed');
        assert.notEqual(a, other, r.kind + ' other seed');
    }
});

test('each planet type paints its pictures: albedo always, relief on solid worlds, a gloss map with seas, a glow for lava and city lights', () => {
    for (const [type] of Space.PLANET_TYPES) {
        const b = Model.build({ kind: 'planet', type, glow: type === 'terran' ? 0.6 : undefined }, {}, SMALL), surface = partNamed(b, /^Surface$/)[0];
        const tex = b.textures[surface.texture];
        assert.ok(tex && tex.width === 128 && tex.height === 64 && tex.data.length === 128 * 64 * 4, type + ' albedo');
        assert.equal(!!surface.normalTexture, type !== 'gas', type + ' relief');
        assert.equal(!!surface.metallicRoughnessTexture, ['terran', 'ocean', 'toxic'].includes(type), type + ' gloss over seas');
        assert.equal(!!surface.emissiveTexture, ['lava', 'terran'].includes(type), type + ' glow');
        // Not a flat color: the picture varies.
        const seen = new Set(); for (let i = 0; i < tex.data.length; i += 4 * 37) seen.add(tex.data[i] >> 3 | (tex.data[i + 1] >> 3) << 5);
        assert.ok(seen.size > 8, type + ' varies');
    }
    // Sea is the share of the surface under the sea line: more sea, more water-colored texels.
    const water = sea => { const b = Model.build({ kind: 'planet', type: 'terran', sea, caps: 0, clouds: 0 }, {}, SMALL), t = b.textures['planet-orm.png']; let n = 0; for (let i = 1; i < t.data.length; i += 4) if (t.data[i] < 128) n++; return n / (t.data.length / 4); };
    assert.ok(water(0.2) < water(0.5) && water(0.5) < water(0.85), 'sea share');
    assert.ok(Math.abs(water(0.5) - 0.5) < 0.15, 'about half under water at 0.5: ' + water(0.5));
    // The coast is antialiased: texels part land, part sea, between the two colors along it.
    { const b = Model.build({ kind: 'planet', type: 'terran', caps: 0, clouds: 0, lakes: 0 }, {}, { textureSize: 256 }), t = b.textures['planet-orm.png'];
      let mid = 0; for (let i = 1; i < t.data.length; i += 4) if (t.data[i] > 0.35 * 255 && t.data[i] < 0.85 * 255) mid++;
      assert.ok(mid > 200, 'texels between sea and land along the coast: ' + mid); }
    // Lakes and rivers add water on land; none without them.
    const wetLand = lakes => { const b = Model.build({ kind: 'planet', type: 'terran', sea: 0.3, caps: 0, clouds: 0, lakes }, {}, { textureSize: 256 }), t = b.textures['planet-orm.png']; let n = 0; for (let i = 1; i < t.data.length; i += 4) if (t.data[i] < 128) n++; return n; };
    assert.ok(wetLand(1) > wetLand(0) * 1.01, 'lakes and rivers: ' + wetLand(0) + ' -> ' + wetLand(1));
});

test('clouds, atmosphere and rings come and go with their settings; the atmosphere is inside out', () => {
    const bare = Model.build({ kind: 'planet', type: 'terran', clouds: 0, atmosphere: 0, rings: false }, {}, SMALL);
    assert.deepEqual(bare.parts.map(p => p.name), ['Surface']);
    const full = Model.build({ kind: 'planet', type: 'terran', clouds: 0.5, atmosphere: 0.6, rings: true, tilt: 0 }, {}, SMALL);
    assert.deepEqual(full.parts.map(p => p.name), ['Surface', 'Clouds', ...Array.from({ length: 10 }, (_, k) => 'Atmosphere ' + (k + 1)), 'Rings']);
    const clouds = partNamed(full, /^Clouds$/)[0], rings = partNamed(full, /^Rings$/)[0];
    assert.ok(clouds.blend && full.textures[clouds.texture].data.some((v, i) => i % 4 === 3 && v < 40), 'clouds blend by their alpha, clear between');
    assert.ok(rings.blend && rings.doubleSided, 'rings are two-sided and blended');
    const R = full.recipe.size / 2;
    // Centered on the body: the surface's middle. Shells face in, their radius past the surface.
    const s = partNamed(full, /^Surface$/)[0];
    let mid = [0, 0, 0]; for (let i = 0; i < s.positions.length; i += 3) for (let d = 0; d < 3; d++) mid[d] += s.positions[i + d] / (s.positions.length / 3);
    for (const shell of partNamed(full, /^Atmosphere/)) {
        assert.ok(shell.opacity > 0 && shell.opacity < 1 && shell.emissive, shell.name + ' glows, see-through');
        let inward = 0, n = 0, far = 0;
        for (let i = 0; i < shell.positions.length; i += 3) {
            const d = [0, 1, 2].map(k => shell.positions[i + k] - mid[k]), r = Math.hypot(...d);
            far = Math.max(far, r);
            if (d[0] * shell.normals[i] + d[1] * shell.normals[i + 1] + d[2] * shell.normals[i + 2] < 0) inward++;
            n++;
        }
        assert.equal(inward, n, shell.name + ' normals point in');
        assert.ok(far > R * 1.01, shell.name + ' sits past the surface');
        // Wound inside out: the first face's winding normal points toward the middle.
        const I = shell.index, P = shell.positions, p = k => [P[I[k] * 3], P[I[k] * 3 + 1], P[I[k] * 3 + 2]];
        let checked = 0;
        for (let t = 0; t < I.length && checked < 50; t += 3 * 37, checked++) {
            const a = p(t), b = p(t + 1), c = p(t + 2), u = [0, 1, 2].map(k => b[k] - a[k]), v = [0, 1, 2].map(k => c[k] - a[k]);
            const nrm = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            assert.ok(nrm[0] * (a[0] - mid[0]) + nrm[1] * (a[1] - mid[1]) + nrm[2] * (a[2] - mid[2]) < 0, shell.name + ' winds inward');
        }
    }
    // The rings' extent follows their edges.
    const wide = Model.build({ kind: 'planet', type: 'gas', rings: true, ringOuter: 3.5, tilt: 0 }, {}, SMALL), narrow = Model.build({ kind: 'planet', type: 'gas', rings: true, ringOuter: 1.6, tilt: 0 }, {}, SMALL);
    const span = b => { const p = partNamed(b, /^Rings$/)[0].positions; let m = 0; for (let i = 0; i < p.length; i += 3) m = Math.max(m, Math.hypot(p[i], p[i + 2])); return m; };
    assert.ok(Math.abs(span(wide) - 3.5 * 4) < 0.05 && Math.abs(span(narrow) - 1.6 * 4) < 0.05);
});

test('a custom picture replaces the painted surface and keeps clouds, atmosphere and rings; a missing one is asked for', () => {
    const img = { width: 64, height: 32, data: new Uint8Array(64 * 32 * 4).fill(200) };
    const r = { kind: 'planet', type: 'terran', texture: 'picture', picture: 'world', rings: true };
    const b = Model.build(r, {}, { ...SMALL, images: { world: img } }), surface = partNamed(b, /^Surface$/)[0];
    assert.equal(b.textures[surface.texture].data, img.data, 'the picture itself');
    assert.ok(!surface.normalTexture && !surface.emissiveTexture);
    assert.ok(partNamed(b, /^Clouds$/).length && partNamed(b, /^Atmosphere/).length === 10 && partNamed(b, /^Rings$/).length);
    assert.equal(b.imageMissing, false);
    const missing = Model.build(r, {}, SMALL);
    assert.equal(missing.imageMissing, true); assert.equal(missing.imageName, 'world');
    assert.ok(missing.textures['planet-albedo.png'], 'painted until the picture is in');
    const moon = Model.build({ kind: 'moon', texture: 'picture', picture: 'world' }, {}, { ...SMALL, images: { world: img } });
    assert.equal(moon.textures[moon.parts[0].texture].data, img.data);
    assert.deepEqual(Model.kindOf(Model.normalize(r)).pictures(Model.normalize(r)), ['world'], 'Save loads the picture first');
});

test('Spin turns the body (and its clouds) once a loop on one bone; the rings stay', () => {
    const b = Model.build({ kind: 'planet', type: 'gas', spin: true, turn: 90, tilt: 25, rings: true, clouds: 0.3 }, {}, SMALL);
    assert.deepEqual(b.bones.map(x => x.name), ['Prop', 'Spin']);
    const c = b.clips[0];
    assert.equal(c.name, 'Spin'); assert.equal(c.tracks[0].bone, 1); assert.equal(c.times[1], 90);
    const q = c.tracks[0].values, last = q.length - 4;
    assert.ok(Math.abs(q[last + 3] + 1) < 1e-6, 'a full turn by the last key');
    const axis = [q[4], q[5], q[6]], l = Math.hypot(...axis);
    assert.ok(Math.abs(axis[0] / l + Math.sin(25 * Math.PI / 180)) < 1e-4, 'about the tilted axis');
    for (const p of b.parts) assert.equal(p.joints[0], /^(Surface|Clouds)$/.test(p.name) ? 1 : 0, p.name);
    const surface = partNamed(b, /^Surface$/)[0];
    let lo = Infinity, hi = -Infinity; for (let i = 1; i < surface.positions.length; i += 3) { lo = Math.min(lo, surface.positions[i]); hi = Math.max(hi, surface.positions[i]); }
    assert.ok(Math.abs(b.bones[1].head[1] - (lo + hi) / 2) < 0.02, 'the bone at the body\'s middle');
    // A 4096 picture asks the game to keep it (model.json textureCap); 2048 and below clear the key.
    assert.equal(Model.sidecar(Model.build({ kind: 'planet', type: 'gas', resolution: 4096 }, {}, SMALL)).textureCap, 4096);
    const kept = Object.assign({ textureCap: 4096, scale: 2 }, Model.sidecar(Model.build({ kind: 'planet', type: 'gas', resolution: 2048 }, {}, SMALL)));
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(kept))).sort(), ['colliders', 'scale', 'transform']);
    assert.equal(Model.sidecar(Model.build({ kind: 'asteroid' }, {}, SMALL)).textureCap, undefined);
    const still = Model.build({ kind: 'planet', type: 'gas' }, {}, SMALL);
    assert.equal(still.clips.length, 0); assert.equal(still.bones.length, 1);
    assert.equal(Model.sidecar(b).animations[0].clip, 'Spin');
});

test('stars glow by their temperature; moons are cratered', () => {
    const cool = Model.build({ kind: 'star', kelvin: 3000 }, {}, SMALL), hot = Model.build({ kind: 'star', kelvin: 20000 }, {}, SMALL);
    const avg = b => { const t = Object.values(b.textures)[0].data; const s = [0, 0, 0]; for (let i = 0; i < t.length; i += 4) for (let d = 0; d < 3; d++) s[d] += t[i + d]; return s; };
    assert.ok(avg(cool)[0] > avg(cool)[2] * 2 && avg(hot)[2] > avg(hot)[0], 'red dwarf, blue giant');
    const face = cool.parts[0];
    assert.ok(face.emissive && face.emissiveTexture === face.texture && face.emissiveIntensity > 0, 'the face glows with its own picture');
    assert.equal(partNamed(cool, /^Corona/).length, 5);
    assert.equal(partNamed(Model.build({ kind: 'star', corona: 0 }, {}, SMALL), /^Corona/).length, 0);
    const some = Paint.craterList(3, 400, 0.2), plain = Model.build({ kind: 'moon', craters: 0 }, {}, SMALL), pitted = Model.build({ kind: 'moon', craters: 1 }, {}, SMALL);
    assert.ok(some.every(c => c.a >= 0.012 && c.a <= 0.2 + 1e-9) && some.filter(c => c.a < 0.05).length > some.length / 2, 'mostly small craters');
    assert.notEqual(hash(plain), hash(pitted));
});

test('asteroids: one rock is cheap, a cluster scatters smaller ones, elongation stretches them', () => {
    const one = Model.build({ kind: 'asteroid', detail: 3 }, {}, SMALL), rockPart = one.parts[0];
    assert.equal(tris(one), 1280); assert.ok(rockPart.colors, 'tinted per point');
    assert.equal(tris(Model.build({ kind: 'asteroid' }, {}, SMALL)), 5120, 'one rock: 5,120 by default');
    // A rock picture and its relief, mapped with no face wrapping round the map's seam.
    assert.ok(one.textures[rockPart.texture] && one.textures[rockPart.normalTexture], 'rock picture and relief');
    for (let t = 0; t < rockPart.index.length; t += 3) { const us = [0, 1, 2].map(q => rockPart.uvs[rockPart.index[t + q] * 2]), vs = [0, 1, 2].map(q => rockPart.uvs[rockPart.index[t + q] * 2 + 1]); if (Math.min(...vs) < 0.08 || Math.max(...vs) > 0.92) continue; assert.ok(Math.max(...us) - Math.min(...us) < 0.5, 'face ' + t / 3 + ' wraps the seam'); }
    const veined = Model.build({ kind: 'asteroid', veins: 'metal', veinAmount: 1 }, {}, SMALL).parts[0];
    assert.ok(veined.metallicRoughnessTexture && !rockPart.metallicRoughnessTexture, 'metal veins shine; plain rock does not');
    // Ridges change the shape.
    assert.notEqual(hash(Model.build({ kind: 'asteroid', ridges: 0 }, {}, SMALL)), hash(Model.build({ kind: 'asteroid', ridges: 1 }, {}, SMALL)));
    assert.equal(tris(Model.build({ kind: 'asteroid', detail: 1 }, {}, SMALL)), 80);
    const cluster = Model.build({ kind: 'asteroid', count: 24, spread: 6, size: 1 }, {}, SMALL);
    assert.equal(tris(cluster), 24 * 1280, 'a cluster cuts its rocks once less');
    const box = b => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const p of b.parts) for (let i = 0; i < p.positions.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], p.positions[i + d]); hi[d] = Math.max(hi[d], p.positions[i + d]); } return hi.map((h, d) => h - lo[d]); };
    const c = box(cluster);
    assert.ok(Math.max(c[0], c[2]) > 3 * Math.max(...box(Model.build({ kind: 'asteroid', size: 1 }, {}, SMALL))), 'spread out');
    const ratio = b => { const s = box(b).sort((x, y) => y - x); return s[0] / s[2]; };
    assert.ok(ratio(Model.build({ kind: 'asteroid', elongation: 1, seed: 4 }, {}, SMALL)) > ratio(Model.build({ kind: 'asteroid', elongation: 0, seed: 4 }, {}, SMALL)) + 0.4);
});

test('collision spheres in model.json: one a rock (two or three along a long one) the size of its body, one for a body, none for a cloud', () => {
    const inside = (b, c) => { let n = 0, all = 0; for (const p of b.parts) for (let i = 0; i < p.positions.length; i += 3) { all++; if (Math.hypot(p.positions[i] - c.at[0], p.positions[i + 1] - c.at[1], p.positions[i + 2] - c.at[2]) < c.r) n++; } return n / all; };
    const one = Model.build({ kind: 'asteroid', elongation: 0, seed: 4 }, {}, SMALL), side = Model.sidecar(one);
    assert.equal(side.colliders.length, 1, 'one sphere for a round rock');
    const c = side.colliders[0];
    assert.ok(Array.isArray(c.at) && c.at.length === 3 && c.r > 0 && Object.keys(c).sort().join() === 'at,r', 'format { at: [x, y, z], r }');
    const share = inside(one, c);
    assert.ok(share > 0.4 && share < 0.75, 'the rock\'s body, its higher bumps out of it: ' + share.toFixed(2) + ' of its points inside');
    const long = Model.sidecar(Model.build({ kind: 'asteroid', elongation: 1, seed: 4 }, {}, SMALL)).colliders;
    assert.ok(long.length >= 2 && long.length <= 3, 'a long rock: ' + long.length);
    { const b = Model.build({ kind: 'asteroid', elongation: 1, seed: 4 }, {}, SMALL); let n = 0, all = 0;
      for (const p of b.parts) for (let i = 0; i < p.positions.length; i += 3) { all++; if (long.some(c => Math.hypot(p.positions[i] - c.at[0], p.positions[i + 1] - c.at[1], p.positions[i + 2] - c.at[2]) < c.r)) n++; }
      assert.ok(n / all > 0.4 && n / all < 0.75, 'a long rock covered along its length: ' + (n / all).toFixed(2)); }
    // A cluster: one (or more) per rock, every sphere within the model's bounds, at the drawn mesh's own coordinates.
    const field = Model.build({ kind: 'asteroid', count: 9, elongation: 0, seed: 6 }, {}, SMALL), spheres = Model.sidecar(field).colliders;
    assert.equal(spheres.length, 9);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of field.parts) for (let i = 0; i < p.positions.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], p.positions[i + d]); hi[d] = Math.max(hi[d], p.positions[i + d]); }
    for (const s of spheres) for (let d = 0; d < 3; d++) { assert.ok(s.at[d] > lo[d] && s.at[d] < hi[d], 'centered inside'); assert.ok(s.at[d] - s.r >= lo[d] - s.r * 0.25 && s.at[d] + s.r <= hi[d] + s.r * 0.25, 'within the bounds but for a little where a flat rock is thin'); }
    // Bodies: one sphere at the body's middle, the surface's radius (not the atmosphere, corona or rings).
    for (const r of [{ kind: 'planet', type: 'gas', rings: true, size: 10 }, { kind: 'star', size: 10 }, { kind: 'moon', size: 10 }]) {
        const b = Model.build(r, {}, SMALL), cs = Model.sidecar(b).colliders, s = partNamed(b, /^(Surface|Photosphere)$/)[0];
        let y0 = Infinity, y1 = -Infinity; for (let i = 1; i < s.positions.length; i += 3) { y0 = Math.min(y0, s.positions[i]); y1 = Math.max(y1, s.positions[i]); }
        assert.equal(cs.length, 1, r.kind);
        assert.ok(Math.abs(cs[0].r - 5 * 0.995) < 1e-3 && Math.abs(cs[0].at[1] - (y0 + y1) / 2) < 0.02, r.kind + ' sphere ' + JSON.stringify(cs[0]));
    }
    // A cloud bank has none, and saving one clears what the file had.
    const cloud = Model.sidecar(Model.build({ kind: 'cloudbank' }, {}, SMALL));
    assert.equal(cloud.colliders, undefined);
    assert.equal(JSON.parse(JSON.stringify(Object.assign({ colliders: [{ at: [0, 0, 0], r: 1 }] }, cloud))).colliders, undefined);
});

test('a cloud bank is soft cards: each laid both ways with the bank\'s own normals, a soft puff picture, a flat base', () => {
    // In the game a closed see-through mesh showed as shards (its back faces, lit the other way, blended over its front in any order).
    const b = Model.build({ kind: 'cloudbank', detail: 3000, flat: 1, seed: 3 }, {}, SMALL), p = b.parts[0], P = p.positions, N = p.normals, I = p.index;
    assert.equal(tris(b), 75 * 4, '75 cards, two faces each way');
    assert.ok(p.blend && !p.doubleSided && !p.cutout, 'blended by its picture, one side drawn at a time');
    // Every face has its twin wound the other way on the same corners.
    const faces = new Set(); for (let t = 0; t < I.length; t += 3) faces.add(I[t] + ',' + I[t + 1] + ',' + I[t + 2]);
    for (let t = 0; t < I.length; t += 3) assert.ok(faces.has(I[t] + ',' + I[t + 2] + ',' + I[t + 1]) || faces.has(I[t + 2] + ',' + I[t + 1] + ',' + I[t]) || faces.has(I[t + 1] + ',' + I[t] + ',' + I[t + 2]), 'face ' + t / 3 + ' has its twin');
    // Normals point out of the bank (as one body), whatever way a card faces: upper points lean up.
    let y0 = Infinity, y1 = -Infinity; for (let i = 1; i < P.length; i += 3) { y0 = Math.min(y0, P[i]); y1 = Math.max(y1, P[i]); }
    for (let i = 0; i < P.length; i += 3) { assert.ok(Math.abs(Math.hypot(N[i], N[i + 1], N[i + 2]) - 1) < 1e-5); if (P[i + 1] > y0 + (y1 - y0) * 0.85) assert.ok(N[i + 1] > 0, 'top leans up'); }
    // The picture: clear at its edge, soft in its middle.
    const pic = b.textures[p.texture], at = (x, y) => pic.data[(y * pic.width + x) * 4 + 3], c = pic.width >> 1;
    assert.equal(at(0, 0), 0); assert.equal(at(c, 0), 0);
    // The edge is an even ramp, not a wide plateau of alpha 1 or 2 (stacked over many cards it read as a disc with a hard edge).
    const count = (lo, hi) => { let n = 0; for (let i = 3; i < pic.data.length; i += 4) if (pic.data[i] >= lo && pic.data[i] <= hi) n++; return n; };
    assert.ok(count(1, 2) < 1.5 * count(3, 4), 'no faint plateau: ' + count(1, 2) + ' vs ' + count(3, 4)); assert.ok(at(c, c) > 60 && at(c, c) < 200, 'soft middle: ' + at(c, c));
    // Colors from the shadow below to the cloud's color on top.
    let lowC = 0, highC = 0, nl = 0, nh = 0; for (let i = 0; i < P.length; i += 3) { const s = p.colors[i] + p.colors[i + 1] + p.colors[i + 2]; if (P[i + 1] < y0 + (y1 - y0) * 0.2) { lowC += s; nl++; } else if (P[i + 1] > y0 + (y1 - y0) * 0.8) { highC += s; nh++; } }
    assert.ok(highC / nh > lowC / nl + 0.3, 'lighter on top');
    // Flat bottom: cards lying flat along the base; none without it.
    const flatCards = q => { let n = 0; for (let k = 0; k < q.positions.length; k += 12) { const ys = [0, 1, 2, 3].map(m => q.positions[k + m * 3 + 1]), xs = [0, 1, 2, 3].map(m => q.positions[k + m * 3]); if (Math.max(...ys) - Math.min(...ys) < 0.3 * (Math.max(...xs) - Math.min(...xs))) n++; } return n; };
    const none = flatCards(Model.build({ kind: 'cloudbank', flat: 0, seed: 3 }, {}, SMALL).parts[0]);
    assert.ok(flatCards(p) >= none + 8, 'cards lying along the base: ' + flatCards(p) + ' against ' + none);
    assert.ok(!p.opacity && p.emissive, 'opaque cards still soft; a little of its own light');
    assert.equal(Model.build({ kind: 'cloudbank', opacity: 0.6 }, {}, SMALL).parts[0].opacity, 0.6);
    const wide = Model.build({ kind: 'cloudbank', width: 60 }, {}, SMALL);
    let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < wide.parts[0].positions.length; i += 3) { x0 = Math.min(x0, wide.parts[0].positions[i]); x1 = Math.max(x1, wide.parts[0].positions[i]); }
    assert.ok(x1 - x0 > 45 && x1 - x0 < 85, 'about its width: ' + (x1 - x0));
});

test('the GLB carries blended clouds, see-through rings, the glow and the Spin clip', async () => {
    const parse = glb => { const len = glb.readUInt32LE(12); return JSON.parse(glb.subarray(20, 20 + len).toString('utf8')); };
    const planet = Model.build({ kind: 'planet', type: 'lava', spin: true, rings: true }, {}, SMALL);
    const json = parse(Buffer.from(await Model.toGlb(planet, 'Lava', encode)));
    const mat = name => json.materials.find(m => m.name === name);
    assert.equal(mat('Clouds').alphaMode, 'BLEND');
    assert.equal(mat('Rings').alphaMode, 'BLEND'); assert.equal(mat('Rings').doubleSided, true);
    assert.equal(mat('Atmosphere 1').alphaMode, 'BLEND'); assert.ok(mat('Atmosphere 1').emissiveFactor.some(v => v > 0));
    assert.ok(mat('Surface').emissiveTexture && mat('Surface').normalTexture && mat('Surface').pbrMetallicRoughness.baseColorTexture, 'lava glows over its picture');
    assert.ok(json.animations.some(a => a.name === 'Spin'));
    const star = parse(Buffer.from(await Model.toGlb(Model.build({ kind: 'star', brightness: 3 }, {}, SMALL), 'Sun', encode)));
    assert.equal(star.materials[0].extensions.KHR_materials_emissive_strength.emissiveStrength, 3);
});

test('a recipe saves into a project from Node: the GLB, prop.json, model.json and a thumbnail', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-space-export-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, '3d', 'Props', 'Belt'), { recursive: true });
    fs.writeFileSync(path.join(dir, '3d', 'Props', 'Belt', 'model.json'), JSON.stringify({ scale: 3, transform: { rotation: [0, 1, 0] } }));
    const folder = await Space.exportToProject(dir, 'Belt', { kind: 'asteroid', count: 6 }, { textureSize: 128 });
    assert.equal(folder, path.join(dir, '3d', 'Props', 'Belt'));
    const glb = fs.readFileSync(path.join(folder, 'source', 'Belt.glb'));
    assert.equal(glb.toString('ascii', 0, 4), 'glTF');
    assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'prop.json'), 'utf8')).recipe.count, 6);
    const side = JSON.parse(fs.readFileSync(path.join(folder, 'model.json'), 'utf8'));
    assert.equal(side.scale, 3, 'what was there stays'); assert.deepEqual(side.transform.rotation, [0, 1, 0]); assert.equal(side.transform.offset[1], 0);
    const thumb = PNG.sync.read(fs.readFileSync(path.join(folder, 'thumbnail.png')));
    assert.equal(thumb.width, 256);
    let solid = 0; for (let i = 3; i < thumb.data.length; i += 4) if (thumb.data[i] === 255) solid++;
    assert.ok(solid > 2000 && solid < 256 * 256 * 0.9, 'the rocks drawn on a clear ground: ' + solid);
    const planet = await Space.exportToProject(dir, 'World', { kind: 'planet', type: 'ocean', spin: true }, { textureSize: 128 });
    assert.ok(JSON.parse(fs.readFileSync(path.join(planet, 'model.json'), 'utf8')).animations[0].clip === 'Spin');
});

test('the pages: each tab draws, the type list resets the colors, Shuffle changes only the seed, a picture can be chosen', () => {
    const box = { console, Math, JSON, Map, Set, Promise, Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, Uint8ClampedArray, setTimeout, clearTimeout };
    box.window = box; box.globalThis = box;
    for (const name of ['THREE', 'RRPropCatalog', 'RRPropModel']) box[name] = globalThis[name];
    const store = new Map();
    box.sessionStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
    box.rrEscapeHtml = globalThis.rrEscapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    box.document = { createElement: () => ({ getContext: () => null, style: {} }) };
    vm.createContext(box);
    vm.runInContext(fs.readFileSync(path.join(props, 'PropBuilder.js'), 'utf8') + '\n;globalThis.PB = PropBuilder;', box, { filename: 'PropBuilder.js' });
    const builder = new box.PB();
    for (const t of SPACE) {
        const ui = Catalog.UI[t.kind];
        builder.recipe = Model.normalize(t.start());
        builder._result = Model.build(builder.recipe, {}, SMALL);
        for (const [tab] of ui.tabs) {
            const html = String(ui.panel.call(builder, tab));
            assert.ok(html.includes('data-path='), t.id + ' ' + tab + ' has controls');
            for (const m of html.matchAll(/data-path="([^"]+)"/g)) assert.notEqual(builder._get(m[1]), undefined, `${t.id} ${tab}: ${m[1]} is in the recipe`);
        }
    }
    const ui = Catalog.UI.planet, seen = [];
    builder._replace = r => seen.push(Model.normalize(r));
    builder.recipe = Model.normalize({ kind: 'planet', type: 'terran', seed: 5, size: 30 });
    assert.equal(ui.choose.call(builder, 'type', 'lava'), true);
    assert.equal(seen[0].type, 'lava'); assert.equal(seen[0].seed, 5); assert.equal(seen[0].size, 30); assert.deepEqual(seen[0].colors, Space.TYPE.lava.colors);
    ui.act.call(builder, 'space-shuffle', { dataset: {} });
    assert.notEqual(seen[1].seed, 5); assert.equal(seen[1].type, 'terran');
    builder._project = () => ({ path: '/p' });
    builder._choosePicture = (current, pick) => pick('earth-map');
    ui.act.call(builder, 'space-picture', { dataset: {} });
    assert.equal(seen[2].texture, 'picture'); assert.equal(seen[2].picture, 'earth-map');
    builder.recipe = seen[2];
    const html = String(ui.panel.call(builder, 'surface'));
    assert.ok(html.includes('earth-map') && html.includes('data-act="space-picture"') && !html.includes('data-path="sea"'), 'a picture hides the painted surface\'s sliders');
    // Randomize keeps the type and changes what its scope says.
    for (const kind of ['planet', 'star', 'moon', 'asteroid', 'cloudbank']) {
        const k = Model.BY_ID.get(kind), r = Model.normalize({ kind, type: 'ice' });
        const rolled = k.random(42, r, 'colors');
        assert.equal(rolled.seed, r.seed, kind + ' colors keep the shape');
        assert.ok(finite(Model.build(k.random(43, r, 'all'), {}, SMALL)), kind + ' rolls build');
        if (kind === 'planet') assert.equal(rolled.type, 'ice');
    }
});

test('every word the Space pages show is translated in every language', () => {
    const src = ['I18nDeepTranslations.js', 'I18nReviewedTranslations.js', 'I18nManager.js'].map(f => path.join(root, 'src', f)).filter(p => fs.existsSync(p)).map(p => fs.readFileSync(p, 'utf8')).join('\n');
    const sandbox = { window: { dispatchEvent() {} }, document: { readyState: 'complete', documentElement: {}, addEventListener() {}, querySelectorAll() { return []; } }, localStorage: { getItem: () => null, setItem() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    Object.assign(sandbox.window, { document: sandbox.document, localStorage: sandbox.localStorage, CustomEvent: sandbox.CustomEvent });
    const { languages, text } = vm.runInNewContext(`${src}\n({ languages: RR_LANGUAGES, text: RR_TEXT_TRANSLATIONS });`, sandbox);
    const codes = (Array.isArray(languages) ? languages.map(l => l.code || l.id || l) : Object.keys(languages)).filter(c => c !== 'en');
    assert.equal(codes.length, 17);
    const missing = [];
    for (const code of codes) for (const s of new Set(Space.STRINGS)) if (!text[code] || !text[code][s]) missing.push(code + ': ' + s);
    assert.deepEqual(missing, []);
    // The source lists every label it hands the page.
    const source = fs.readFileSync(path.join(props, 'SpaceProp.js'), 'utf8');
    for (const m of source.matchAll(/label: '([^']+)'/g)) assert.ok(Space.STRINGS.includes(m[1]) || ['Everything', 'Details'].includes(m[1]), 'listed: ' + m[1]);
    for (const m of source.matchAll(/this\._(?:section|check)\('([^']+)'(?:, '([^']+)')?/g)) for (const s of [m[1], m[2]].filter(Boolean)) if (!/^[a-z]/.test(s)) assert.ok(Space.STRINGS.includes(s), 'listed: ' + s);
});

test('Ocean at 100% paints a world all water, and none at 0% (the line under everything is a line, not none)', () => {
    const W = 64, H = 32, values = new Float32Array(W * H).map((_, k) => Math.sin(k));
    const sr = new Float32Array(H).fill(1);
    const all = Paint.quantile(values, W, H, sr, 1);
    assert.ok(Number.isFinite(all) && values.every(v => v < all), 'everything under it: ' + all);
    assert.equal(Paint.quantile(values, W, H, sr, 0), -Infinity);
    const seaColor = (sea) => {
        const b = Model.build({ kind: 'planet', type: 'ocean', sea, clouds: 0, atmosphere: 0, caps: 0, lakes: 0 }, {}, SMALL), A = b.textures['planet-albedo.png'].data;
        // The share of texels nearer the deep or shallow water's blue than the land's green.
        let wet = 0;
        for (let k = 0; k < A.length; k += 4) if (A[k + 2] > A[k + 1]) wet++;
        return wet / (A.length / 4);
    };
    assert.ok(seaColor(1) > 0.97, 'all water at 100%: ' + seaColor(1));
    assert.ok(seaColor(0) < 0.2, 'land at 0%: ' + seaColor(0));
});

test('Randomize rolls a planet\'s type too (Everything, or Type alone); a gas giant stays a gas giant', () => {
    const kind = Model.kindOf({ kind: 'planet' });
    assert.ok(kind.randomScopes.some(s => s[0] === 'type'), 'a Type box');
    const start = Model.normalize({ kind: 'planet', type: 'terran' });
    const types = new Set();
    for (let s = 1; s <= 12; s++) types.add(kind.random(s * 7919, start, 'all', true).type);
    assert.ok(types.size > 2 && !types.has('gas'), 'other solid worlds: ' + [...types]);
    const typed = kind.random(42, start, 'type');
    assert.notEqual(typed.type, 'terran');
    assert.deepEqual(typed.colors, Space.TYPE[typed.type].colors, 'that type\'s own colors to start from');
    assert.equal(kind.random(5, start, 'shape').type, 'terran', 'Shape alone keeps the type');
    const gas = Model.normalize({ kind: 'planet', type: 'gas' });
    for (let s = 1; s <= 6; s++) assert.equal(kind.random(s * 31, gas, 'all', true).type, 'gas');
});

test('a star takes a custom picture as its glowing photosphere; a missing one is asked for', () => {
    const img = { width: 64, height: 32, data: new Uint8Array(64 * 32 * 4).fill(180) };
    const r = { kind: 'star', texture: 'picture', picture: 'sun' };
    const b = Model.build(r, {}, { ...SMALL, images: { sun: img } }), body = partNamed(b, /^Photosphere$/)[0];
    assert.equal(b.textures[body.texture].data, img.data);
    assert.equal(body.emissiveTexture, body.texture, 'it glows with its own picture');
    const missing = Model.build(r, {}, SMALL);
    assert.equal(missing.imageMissing, true); assert.equal(missing.imageName, 'sun');
    assert.deepEqual(Model.kindOf(Model.normalize(r)).pictures(Model.normalize(r)), ['sun']);
});

test('Glow lights a planet, moon, asteroid or cloud bank in its color; a planet\'s city lights are kept under it', () => {
    for (const [r, name] of [[{ kind: 'planet', type: 'barren' }, /^Surface$/], [{ kind: 'moon' }, /^Surface$/], [{ kind: 'asteroid' }, /^Asteroid$/], [{ kind: 'cloudbank' }, /^Cloud$/]]) {
        const off = partNamed(Model.build(r, {}, SMALL), name)[0];
        const on = partNamed(Model.build({ ...r, shine: 0.8, shineColor: '#7dffb0' }, {}, SMALL), name)[0];
        assert.equal(on.emissive, '#7dffb0', r.kind + ': its glow color');
        assert.ok(on.emissiveIntensity > (off.emissiveIntensity || 0), r.kind + ': brighter with Glow');
    }
    // City lights and Glow together: one glow picture holding both.
    const lit = { kind: 'planet', type: 'terran', glow: 0.9, clouds: 0, atmosphere: 0 };
    const plain = Model.build(lit, {}, SMALL), both = Model.build({ ...lit, shine: 0.5, shineColor: '#ffd27a' }, {}, SMALL);
    const a = partNamed(plain, /^Surface$/)[0], b = partNamed(both, /^Surface$/)[0];
    assert.ok(a.emissiveTexture && b.emissiveTexture && b.emissiveTexture !== a.emissiveTexture, 'a merged glow picture');
    const lights = plain.textures[a.emissiveTexture].data, merged = both.textures[b.emissiveTexture].data;
    let kept = true;
    for (let k = 0; k < lights.length; k += 4) if (merged[k] < lights[k]) { kept = false; break; }
    assert.ok(kept, 'every light is still there');
});

test('a big picture builds off the page in two passes: a quarter-wide picture first, then the whole one', () => {
    const src = fs.readFileSync(path.join(props, 'PropBuilder.js'), 'utf8');
    assert.match(src, /const big = !warm && textureSize >= 1024 && Number\(recipe && recipe\.resolution\) >= 2048/);
    assert.match(src, /view\.camera\.far = Math\.max\(200, extent \* 8 \+ 50\)/, 'the preview\'s far plane follows the prop\'s size');
});

test('the noise is the original gradient noise to the bit, only quicker, and helper threads paint the same picture as one thread', () => {
    // The original n3 (NatureKit before 2026-11-29): a closure per call, nested arrays, a modulo per corner.
    const Kit = require(path.join(props, 'NatureKit.js'));
    const reference = seed => {
        const R = require(path.join(props, 'PropRandom.js')).roll((seed >>> 0) * 2654435761 + 1013904223), perm = new Uint8Array(512), p = [...Array(256).keys()];
        for (let i = 255; i > 0; i--) { const j = Math.floor(R.next() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
        for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
        const G3 = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
        const fade = t => t * t * t * (t * (t * 6 - 15) + 10), lerp = (a, b, t) => a + (b - a) * t;
        return (x, y, z) => {
            const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
            x -= X; y -= Y; z -= Z;
            const xi = X & 255, yi = Y & 255, zi = Z & 255, u = fade(x), v = fade(y), w = fade(z);
            const g = (i, j, k, dx, dy, dz) => { const h = G3[perm[i + perm[j + perm[k]]] % 12]; return h[0] * dx + h[1] * dy + h[2] * dz; };
            const a = lerp(g(xi, yi, zi, x, y, z), g(xi + 1, yi, zi, x - 1, y, z), u), b = lerp(g(xi, yi + 1, zi, x, y - 1, z), g(xi + 1, yi + 1, zi, x - 1, y - 1, z), u);
            const c = lerp(g(xi, yi, zi + 1, x, y, z - 1), g(xi + 1, yi, zi + 1, x - 1, y, z - 1), u), d = lerp(g(xi, yi + 1, zi + 1, x, y - 1, z - 1), g(xi + 1, yi + 1, zi + 1, x - 1, y - 1, z - 1), u);
            return lerp(lerp(a, b, v), lerp(c, d, v), w);
        };
    };
    for (const seed of [1, 77, 4242]) {
        const ours = Kit.noise(seed).n3, theirs = reference(seed);
        let s = seed;
        const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
        for (let i = 0; i < 20000; i++) { const x = (r() - 0.5) * 900, y = (r() - 0.5) * 900, z = (r() - 0.5) * 900; assert.equal(ours(x, y, z), theirs(x, y, z)); }
    }
    // Helper threads at a small size (the size they start at, lowered): the same pictures to the byte.
    const pictures = b => Object.keys(b.textures).sort().map(k => Buffer.from(b.textures[k].data).toString('base64')).join('|');
    const r = { kind: 'planet', type: 'terran', resolution: 1024, seed: 31, clouds: 0.5 };
    const one = pictures(Model.build(r, {}, { textureSize: 256 }));
    const least = Paint.Rows.LEAST;
    try {
        Paint.Rows.LEAST = 0;
        const many = pictures(Model.build(r, {}, { textureSize: 256 }));
        if (Paint.Rows._pool) assert.equal(many, one, 'helpers paint what one thread paints');
    } finally { Paint.Rows.LEAST = least; Paint.Rows.close(); }
});
