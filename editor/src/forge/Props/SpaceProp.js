/**
 * RRSpaceProp - the Space family of the 3D Prop Builder: planets, gas
 * giants, stars, moons, asteroids and cloud banks, each from a recipe of
 * sliders, colors and choices, the same model for the same seed.
 *
 *   Planets, moons, asteroids and cloud banks also carry shine (0..1) and shineColor: the whole body glows, its
 *   own picture lighting it (a planet's city lights or lava kept on top); a star glows by its brightness.
 *   planet:    { kind: 'planet', type, seed, size (diameter, m), texture ('generated' | 'picture'), picture,
 *                sea, continents, mountains, caps, lakes, craters, craterSize, glow, bands, turbulence, storms,
 *                colors [5], clouds, cloudColor, atmosphere, atmosphereColor,
 *                rings, ringInner, ringOuter, ringColor, ringOpacity, tilt, spin, turn, detail, resolution }
 *   star:      { kind: 'star', seed, size, texture, picture, kelvin, brightness, corona, granulation, sunspots, spin, turn, detail, resolution }
 *   moon:      { kind: 'moon', seed, size, texture, picture, sea (maria), continents, craters, craterSize, mountains, colors [5],
 *                tilt, spin, turn, detail, resolution }
 *   asteroid:  { kind: 'asteroid', seed, size, count, spread, elongation, lumpiness, ridges, craters, color, variation, veins, veinAmount, detail }
 *   cloudbank: { kind: 'cloudbank', seed, width, height, depth, puffiness, flat, opacity, color, shadow, detail }
 *
 * Sphere bodies are a UV sphere wrapped by an equirectangular picture
 * (RRSpacePaint); a planet's clouds are a second, slightly larger sphere
 * blended by its picture's alpha, its atmosphere three inside-out shells
 * that only show past the planet's edge (a soft rim, stepped), its rings a
 * flat two-sided band. A star glows (glTF emissive over its own picture)
 * within a corona of the same shells. With Spin, the body turns on its
 * tilted axis in a looping clip (Spin) on one bone; the rings stay.
 * Asteroids and cloud banks carry their colors per vertex: cheap enough to
 * place dozens; a cloud bank is clustered soft cards (see buildCloud).
 *
 * The models are in meters and stand on their origin (the lowest point at
 * 0), like every prop. exportToProject (Node) writes a saved prop the way
 * Save does in the editor.
 */
(function(root) {
    'use strict';

    const need = (name, file) => { if (root[name]) return root[name]; try { return typeof require === 'function' ? require(file) : null; } catch (e) { return null; } };
    const Kit = need('RRNatureKit', './NatureKit.js');
    const Paint = need('RRSpacePaint', './SpacePaint.js');
    const { clamp, smooth, lerp } = Kit.vec;

    const TILE = 0.6;
    const LABEL_OF = list => new Map(list.map(x => [x[0], x[1]]));

    // ── the recipes ────────────────────────────────────────────────────────
    const PLANET_TYPES = [['terran', 'Earth-like'], ['ocean', 'Ocean world'], ['desert', 'Desert'], ['ice', 'Ice world'], ['lava', 'Lava world'], ['barren', 'Barren rock'], ['toxic', 'Toxic world'], ['gas', 'Gas giant']];
    /** Each type's starting look: its five colors (deep, shallow, low, high, peak; a gas giant's four bands and storms) and sliders. */
    const TYPE = {
        terran: { colors: ['#0b2a5a', '#1f6f9a', '#3f7a32', '#8a7a52', '#f2f4f6'], sea: 0.64, continents: 0.35, mountains: 0.5, caps: 0.3, craters: 0, glow: 0, clouds: 0.4, cloudColor: '#ffffff', atmosphere: 0.55, atmosphereColor: '#6fb4ff', rings: false },
        ocean: { colors: ['#06204f', '#1781b5', '#d8c890', '#3a8a3a', '#f0f0f0'], sea: 0.88, continents: 0.65, mountains: 0.35, caps: 0.22, craters: 0, glow: 0, clouds: 0.55, cloudColor: '#ffffff', atmosphere: 0.6, atmosphereColor: '#7ac0ff', rings: false },
        desert: { colors: ['#7a4a26', '#a8703c', '#d9a95e', '#b5753c', '#f0dfbc'], sea: 0.2, continents: 0.5, mountains: 0.45, caps: 0.1, craters: 0.1, glow: 0, clouds: 0.08, cloudColor: '#f3e6d0', atmosphere: 0.4, atmosphereColor: '#ffb070', rings: false },
        ice: { colors: ['#3c6a9a', '#7eaed2', '#dce8f2', '#b5c9de', '#ffffff'], sea: 0.3, continents: 0.55, mountains: 0.3, caps: 0, craters: 0.05, glow: 0, clouds: 0.2, cloudColor: '#ffffff', atmosphere: 0.35, atmosphereColor: '#bfe4ff', rings: false },
        lava: { colors: ['#ff5a0a', '#ffb040', '#2a1e1a', '#4a3a32', '#120e0c'], sea: 0.35, continents: 0.55, mountains: 0.6, caps: 0, craters: 0.05, glow: 0.8, clouds: 0.15, cloudColor: '#5a4a44', atmosphere: 0.35, atmosphereColor: '#ff6a30', rings: false },
        barren: { colors: ['#4e4844', '#6a625a', '#8a8078', '#a89c90', '#c8beb2'], sea: 0.25, continents: 0.5, mountains: 0.4, caps: 0, craters: 0.55, glow: 0, clouds: 0, cloudColor: '#ffffff', atmosphere: 0, atmosphereColor: '#c8c0b8', rings: false },
        toxic: { colors: ['#3e4a0c', '#86a020', '#6a6a30', '#9a8a40', '#d8d070'], sea: 0.5, continents: 0.45, mountains: 0.4, caps: 0, craters: 0, glow: 0, clouds: 0.6, cloudColor: '#d8e070', atmosphere: 0.6, atmosphereColor: '#b8e040', rings: false },
        gas: { colors: ['#d8b98a', '#a8784a', '#efe2c8', '#7a5a3a', '#c0583a'], sea: 0, continents: 0.5, mountains: 0, caps: 0, craters: 0, glow: 0, clouds: 0, cloudColor: '#ffffff', atmosphere: 0.35, atmosphereColor: '#f0d8b0', rings: true }
    };
    /** What each type calls its five colors and its sea. */
    const COLOR_LABELS = {
        wet: ['Deep water', 'Shallow water', 'Lowland', 'Highland', 'Peaks'],
        dry: ['Basin floor', 'Basin edge', 'Lowland', 'Highland', 'Peaks'],
        lava: ['Lava', 'Lava edge', 'Lowland', 'Highland', 'Peaks'],
        ice: ['Frozen sea', 'Frozen sea edge', 'Lowland', 'Highland', 'Peaks'],
        gas: ['Band 1', 'Band 2', 'Band 3', 'Band 4', 'Storms'],
        moon: ['Maria', 'Maria edge', 'Lowland', 'Highland', 'Peaks']
    };
    const familyOf = type => (type === 'terran' || type === 'ocean' || type === 'toxic' ? 'wet' : type === 'desert' || type === 'barren' ? 'dry' : type);
    const SEA_LABEL = { wet: 'Ocean', dry: 'Basins', lava: 'Lava seas', ice: 'Frozen seas', moon: 'Maria' };
    const TEXTURES = [['generated', 'Generated'], ['picture', 'Custom picture']];
    const RESOLUTIONS = [[1024, '1024 × 512'], [2048, '2048 × 1024'], [4096, '4096 × 2048']];
    const VEINS = [['none', 'None'], ['ice', 'Ice'], ['metal', 'Metal']];
    const MOON_COLORS = ['#4a4a4c', '#5e5e60', '#8a8a88', '#a8a6a2', '#c8c6c0'];

    const num = (v, lo, hi, def) => (v !== null && v !== '' && v !== undefined && Number.isFinite(+v) ? clamp(+v, lo, hi) : def);
    const pick = (v, list, def) => (list.some(x => x[0] === v) ? v : def);
    const hexOr = (v, def) => (/^#[0-9a-f]{6}$/i.test(v || '') ? String(v).toLowerCase() : def);
    const seedOf = v => (Number.isFinite(+v) && +v >= 1 ? Math.floor(+v) % 100000 || 1 : 1);
    const flag = (v, def) => (typeof v === 'boolean' ? v : def);
    const even = (v, lo, hi, def) => Math.round(num(v, lo, hi, def) / 8) * 8;

    function normalizePlanet(r = {}) {
        const type = pick(r.type, PLANET_TYPES, 'terran'), d = TYPE[type], colors = Array.isArray(r.colors) ? r.colors : [];
        return {
            kind: 'planet', type, seed: seedOf(r.seed), size: Math.round(num(r.size, 0.5, 400, 8) * 100) / 100,
            texture: pick(r.texture, TEXTURES, 'generated'), picture: typeof r.picture === 'string' ? r.picture : '',
            sea: num(r.sea, 0, 1, d.sea), continents: num(r.continents, 0, 1, d.continents), mountains: num(r.mountains, 0, 1, d.mountains),
            caps: num(r.caps, 0, 1, d.caps), lakes: num(r.lakes, 0, 1, { terran: 0.5, ocean: 0.4, toxic: 0.3 }[type] || 0), craters: num(r.craters, 0, 1, d.craters), craterSize: num(r.craterSize, 0, 1, 0.5), glow: num(r.glow, 0, 1, d.glow),
            bands: num(r.bands, 0, 1, 0.5), turbulence: num(r.turbulence, 0, 1, 0.5), storms: num(r.storms, 0, 1, type === 'gas' ? 0.35 : 0),
            colors: d.colors.map((c, k) => hexOr(colors[k], c)),
            clouds: num(r.clouds, 0, 1, d.clouds), cloudColor: hexOr(r.cloudColor, d.cloudColor),
            atmosphere: num(r.atmosphere, 0, 1, d.atmosphere), atmosphereColor: hexOr(r.atmosphereColor, d.atmosphereColor),
            rings: flag(r.rings, d.rings), ringInner: num(r.ringInner, 1.05, 3, 1.35), ringOuter: num(r.ringOuter, 1.1, 4, 2.3),
            ringColor: hexOr(r.ringColor, type === 'gas' ? '#d8c4a0' : '#b8b0a4'), ringOpacity: num(r.ringOpacity, 0, 1, 0.8),
            tilt: num(r.tilt, 0, 90, 18), spin: flag(r.spin, false), turn: Math.round(num(r.turn, 10, 600, 120)),
            detail: even(r.detail, 32, 192, 128), resolution: [2048, 4096].includes(+r.resolution) ? +r.resolution : 1024,
            shine: num(r.shine, 0, 1, 0), shineColor: hexOr(r.shineColor, '#ffffff')
        };
    }

    function normalizeStar(r = {}) {
        return {
            kind: 'star', seed: seedOf(r.seed), size: Math.round(num(r.size, 0.5, 400, 12) * 100) / 100,
            texture: pick(r.texture, TEXTURES, 'generated'), picture: typeof r.picture === 'string' ? r.picture : '',
            kelvin: Math.round(num(r.kelvin, 2000, 30000, 5800) / 50) * 50, brightness: num(r.brightness, 0.5, 8, 1.25),
            corona: num(r.corona, 0, 1, 0.5), granulation: num(r.granulation, 0, 1, 0.6), sunspots: num(r.sunspots, 0, 1, 0.25),
            spin: flag(r.spin, false), turn: Math.round(num(r.turn, 10, 600, 180)), detail: even(r.detail, 32, 192, 96), resolution: [2048, 4096].includes(+r.resolution) ? +r.resolution : 1024
        };
    }

    function normalizeMoon(r = {}) {
        const colors = Array.isArray(r.colors) ? r.colors : [];
        return {
            kind: 'moon', seed: seedOf(r.seed), size: Math.round(num(r.size, 0.2, 200, 3) * 100) / 100,
            texture: pick(r.texture, TEXTURES, 'generated'), picture: typeof r.picture === 'string' ? r.picture : '',
            sea: num(r.sea, 0, 1, 0.25), continents: num(r.continents, 0, 1, 0.45), craters: num(r.craters, 0, 1, 0.75), craterSize: num(r.craterSize, 0, 1, 0.5), mountains: num(r.mountains, 0, 1, 0.15),
            colors: MOON_COLORS.map((c, k) => hexOr(colors[k], c)),
            tilt: num(r.tilt, 0, 90, 6), spin: flag(r.spin, false), turn: Math.round(num(r.turn, 10, 600, 240)), detail: even(r.detail, 32, 192, 96), resolution: [2048, 4096].includes(+r.resolution) ? +r.resolution : 1024,
            shine: num(r.shine, 0, 1, 0), shineColor: hexOr(r.shineColor, '#ffffff')
        };
    }

    function normalizeAsteroid(r = {}) {
        return {
            kind: 'asteroid', seed: seedOf(r.seed), size: Math.round(num(r.size, 0.1, 100, 2) * 100) / 100,
            count: Math.round(num(r.count, 1, 40, 1)), spread: num(r.spread, 0.5, 12, 4),
            elongation: num(r.elongation, 0, 1, 0.35), lumpiness: num(r.lumpiness, 0, 1, 0.5), ridges: num(r.ridges, 0, 1, 0.5), craters: num(r.craters, 0, 1, 0.4),
            color: hexOr(r.color, '#7a7068'), variation: num(r.variation, 0, 1, 0.35), veins: pick(r.veins, VEINS, 'none'), veinAmount: num(r.veinAmount, 0, 1, 0.5), detail: Math.round(num(r.detail, 1, 5, 4)),
            shine: num(r.shine, 0, 1, 0), shineColor: hexOr(r.shineColor, '#ffffff')
        };
    }

    function normalizeCloud(r = {}) {
        return {
            kind: 'cloudbank', seed: seedOf(r.seed), width: Math.round(num(r.width, 1, 400, 20) * 100) / 100,
            height: num(r.height, 0.1, 1, 0.35), depth: num(r.depth, 0.2, 1, 0.55), puffiness: num(r.puffiness, 0, 1, 0.55),
            flat: num(r.flat, 0, 1, 0.6), opacity: num(r.opacity, 0.1, 1, 1), color: hexOr(r.color, '#ffffff'), shadow: hexOr(r.shadow, '#9aa6b8'),
            detail: Math.round(num(r.detail, 1000, 12000, 5000) / 500) * 500,
            shine: num(r.shine, 0, 1, 0), shineColor: hexOr(r.shineColor, '#ffffff')
        };
    }

    /** A planet of `type`, its colors and sliders that type's; `keep` carries the seed, size, picture and motion over. */
    function planetOf(type, keep = {}) {
        const k = keep || {};
        return normalizePlanet({ type, seed: k.seed, size: k.size, texture: k.texture, picture: k.picture, tilt: k.tilt, spin: k.spin, turn: k.turn, detail: k.detail, resolution: k.resolution, shine: k.shine, shineColor: k.shineColor });
    }

    // ── geometry ───────────────────────────────────────────────────────────
    /**
     * A UV sphere of `radius`: `seg` round, `seg / 2` pole to pole, its uv
     * the equirectangular picture's (RRSpacePaint.dir). Inside out (faces
     * and normals turned in) when `inside`.
     */
    function sphere(seg, radius, inside) {
        const rings = Math.max(4, seg >> 1), P = [], N = [], T = [], I = [];
        for (let j = 0; j <= rings; j++) for (let i = 0; i <= seg; i++) {
            const u = i / seg, v = j / rings, d = Paint.dir(u, v);
            P.push(d[0] * radius, d[1] * radius, d[2] * radius);
            N.push(inside ? -d[0] : d[0], inside ? -d[1] : d[1], inside ? -d[2] : d[2]);
            T.push(u, v);
        }
        const at = (i, j) => j * (seg + 1) + i;
        for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
            const a = at(i + 1, j), b = at(i, j), c = at(i, j + 1), d = at(i + 1, j + 1);
            if (j !== 0) { if (inside) I.push(a, d, b); else I.push(a, b, d); }
            if (j !== rings - 1) { if (inside) I.push(b, d, c); else I.push(b, c, d); }
        }
        return { P, N, T, I };
    }

    /** A flat band round the y axis from `inner` to `outer`, faces up (shown from both sides); u runs across it. */
    function annulus(inner, outer, seg) {
        const P = [], N = [], T = [], I = [];
        for (let i = 0; i <= seg; i++) {
            const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
            P.push(c * inner, 0, s * inner, c * outer, 0, s * outer);
            N.push(0, 1, 0, 0, 1, 0);
            T.push(0, i / seg, 1, i / seg);
        }
        for (let i = 0; i < seg; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; I.push(a, c, b, b, c, d); }
        return { P, N, T, I };
    }

    /** An icosahedron cut `level` times, on the unit sphere (welded: each point once). */
    function icosphere(level) {
        const t = (1 + Math.sqrt(5)) / 2, P = [], I = [], cache = new Map();
        const add = (x, y, z) => { const l = Math.hypot(x, y, z); P.push(x / l, y / l, z / l); return P.length / 3 - 1; };
        [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].forEach(v => add(...v));
        let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
        const mid = (a, b) => {
            const key = a < b ? a * 65536 + b : b * 65536 + a;
            if (cache.has(key)) return cache.get(key);
            const v = add((P[a * 3] + P[b * 3]) / 2, (P[a * 3 + 1] + P[b * 3 + 1]) / 2, (P[a * 3 + 2] + P[b * 3 + 2]) / 2);
            cache.set(key, v);
            return v;
        };
        for (let l = 0; l < level; l++) {
            const next = [];
            for (const [a, b, c] of faces) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
            faces = next;
        }
        for (const f of faces) I.push(f[0], f[1], f[2]);
        return { P, I };
    }

    /** Normals by the faces around each point. */
    function faceNormals(P, I) {
        const N = new Float64Array(P.length);
        for (let t = 0; t < I.length; t += 3) {
            const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
            const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            for (const k of [a, b, c]) { N[k] += nx; N[k + 1] += ny; N[k + 2] += nz; }
        }
        for (let k = 0; k < N.length; k += 3) { const l = Math.hypot(N[k], N[k + 1], N[k + 2]) || 1; N[k] /= l; N[k + 1] /= l; N[k + 2] /= l; }
        return Array.from(N);
    }

    /** Points and normals turned by `tilt` (radians) about z, then raised by `lift`. */
    function place(g, tilt, lift) {
        const c = Math.cos(tilt), s = Math.sin(tilt);
        for (let k = 0; k < g.P.length; k += 3) {
            const x = g.P[k], y = g.P[k + 1];
            g.P[k] = x * c - y * s; g.P[k + 1] = x * s + y * c + lift;
            const nx = g.N[k], ny = g.N[k + 1];
            g.N[k] = nx * c - ny * s; g.N[k + 1] = nx * s + ny * c;
        }
    }

    /** A part from a mesh { P, N, T?, C?, I }, all of it on bone `bone`. */
    function part(g, material, bone = 0) {
        const n = g.P.length / 3, joints = new Uint16Array(n * 4), weights = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) { joints[i * 4] = bone; weights[i * 4] = 1; }
        const out = Object.assign({ positions: Float32Array.from(g.P), normals: Float32Array.from(g.N), uvs: Float32Array.from(g.T || new Array(n * 2).fill(0)), index: Uint32Array.from(g.I), joints, weights, metalness: 0 }, material);
        if (g.C) out.colors = Float32Array.from(g.C);
        return out;
    }

    // ── pictures, kept between builds ──────────────────────────────────────
    /** A few big pictures kept by what made them (a slider elsewhere does not paint them again). */
    function kept(cache, key, make) {
        const store = cache.spacePictures || (cache.spacePictures = new Map());
        if (store.has(key)) { const v = store.get(key); store.delete(key); store.set(key, v); return v; }
        const v = make();
        store.set(key, v);
        while (store.size > 10) store.delete(store.keys().next().value);
        return v;
    }

    /** The picture width a build paints at: the recipe's size, scaled as the builder asks (a quick preview paints a quarter). */
    function widthOf(r, options) {
        const asked = options && options.textureSize ? options.textureSize : 1024;
        return Math.max(64, Math.min(4096, Math.round(r.resolution * asked / 1024 / 2) * 2));
    }

    /** A picture at half its size (each texel the mean of four): gloss and glow maps need no more than 2048 across. */
    function halved(pic) {
        const w = pic.width >> 1, h = pic.height >> 1, out = { name: pic.name, width: w, height: h, data: new Uint8Array(w * h * 4) }, D = pic.data, W = pic.width;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) for (let c = 0; c < 4; c++) {
            const a = ((j * 2) * W + i * 2) * 4 + c, b = a + W * 4;
            out.data[(j * w + i) * 4 + c] = (D[a] + D[a + 4] + D[b] + D[b + 4] + 2) >> 2;
        }
        return out;
    }

    /** A recipe's own picture from the project (`options.images`), as a part's picture; null when it is not there. */
    function customPicture(r, options, prefix) {
        if (r.texture !== 'picture' || !r.picture) return null;
        const img = options && options.images && options.images[r.picture];
        if (!img || !img.data || !img.width || !img.height) return null;
        return { name: prefix + '-picture.png', width: img.width, height: img.height, data: img.data };
    }

    // ── glow ───────────────────────────────────────────────────────────────
    /** The glow a recipe's Glow gives a body's surface: its shine color over its own picture. Null with none. */
    const SHINE = 2.2;
    function shineOf(r) { return r.shine > 0.005 ? { emissive: r.shineColor, emissiveIntensity: r.shine * SHINE } : null; }
    /**
     * One glow picture from a body's surface picture and the glow it already has (city lights, lava): the larger of
     * the two over each texel, the surface's taken at `share` (the shine's part of the two strengths) so both keep their
     * look under one emissive color and strength. At the glow picture's size; kept.
     */
    function mergedGlow(cache, albedo, glow, share, key) {
        return kept(cache, 'shineglow|' + key + '|' + share.toFixed(3), () => {
            const w = glow.width, h = glow.height, out = { name: glow.name.replace(/\.png$/, '-shine.png'), width: w, height: h, data: new Uint8Array(w * h * 4) };
            const sx = albedo.width / w, sy = albedo.height / h, A = albedo.data, G = glow.data, O = out.data;
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
                const a = (Math.min(albedo.height - 1, Math.floor(j * sy)) * albedo.width + Math.min(albedo.width - 1, Math.floor(i * sx))) * 4, g = (j * w + i) * 4;
                for (let c = 0; c < 3; c++) O[g + c] = Math.max(G[g + c], Math.round(A[a + c] * share));
                O[g + 3] = 255;
            }
            return out;
        });
    }

    // ── the spin ───────────────────────────────────────────────────────────
    /** One turn about `axis` every `seconds`, on bone 1: thirteen keys a turn, so each step is a twelfth of it. */
    function spinClip(seconds, axis) {
        const keys = 13, times = new Float32Array(keys), values = new Float32Array(keys * 4);
        for (let k = 0; k < keys; k++) {
            const a = k / (keys - 1) * Math.PI * 2, s = Math.sin(a / 2);
            times[k] = k / (keys - 1) * seconds;
            values.set([axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(a / 2)], k * 4);
        }
        return { name: 'Spin', times: Float32Array.from([0, seconds]), tracks: [{ bone: 1, path: 'rotation', times, values }] };
    }

    /** The parts stood on y = 0, the spin bone at the body's center, and the build's frame. */
    function finish(kind, r, parts, textures, o = {}) {
        let low = Infinity, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (const p of parts) for (let i = 1; i < p.positions.length; i += 3) low = Math.min(low, p.positions[i]);
        if (!Number.isFinite(low)) low = 0;
        for (const p of parts) for (let i = 0; i < p.positions.length; i += 3) {
            p.positions[i + 1] -= low;
            for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], p.positions[i + d]); hi[d] = Math.max(hi[d], p.positions[i + d]); }
        }
        const spin = !!o.axis && r.spin;
        const bones = spin ? [{ name: 'Prop', head: [0, 0, 0], parent: -1 }, { name: 'Spin', head: [0, -low, 0], parent: 0 }] : [{ name: 'Prop', head: [0, 0, 0], parent: -1 }];
        if (!spin) for (const p of parts) p.joints.fill(0);
        const longest = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
        return {
            kind, recipe: r, parts, textures, bones, clips: spin ? [spinClip(r.turn, o.axis)] : [], loop: null, cloth: null,
            height: hi[1] - lo[1], placeSize: Math.round(longest / TILE * 10) / 10,
            imageName: o.imageName || '', imageMissing: !!o.imageMissing,
            // model.json: a 4096 picture is kept at 4096 by the game only when the file allows it (Reactor3D.modelCap); the
            // collision spheres, `colliders: [{ at, r }]` in model space (the GLB's own units and frame, as vehicle hardpoints).
            // A key a build has none of is undefined: Save's merge then drops it from what the file had.
            sidecarExtra: Object.assign(r.resolution ? { textureCap: r.resolution >= 4096 ? 4096 : undefined } : {}, {
                colliders: o.colliders && o.colliders.length ? o.colliders.map(c => ({ at: [c.at[0], c.at[1] - low, c.at[2]].map(v => Math.round(v * 1e4) / 1e4), r: Math.round(c.r * 1e4) / 1e4 })) : undefined
            })
        };
    }

    /**
     * `count` inside-out shells from just past `radius` to `radius * (1 + reach)`, each `opacity`: past the
     * edge every shell further in adds to the ones outside it, so the rim fades outward in as many steps.
     */
    function shells(radius, reach, seg, color, opacity, glow, name, count = 3) {
        const out = [];
        for (let k = 1; k <= count; k++) {
            const g = sphere(seg, radius * (1 + reach * k / count), true);
            out.push([g, { name: name + ' ' + k, color, opacity: clamp(opacity, 0.01, 0.95), blend: true, roughness: 1, emissive: color, emissiveIntensity: glow }]);
        }
        return out;
    }

    // ── planets and moons ──────────────────────────────────────────────────
    function surfacePictures(r, style, W, cache, prefix) {
        const H = W / 2, key = [prefix, style, r.seed, W, r.sea, r.continents, r.mountains, r.caps, r.lakes, r.craters, r.craterSize, r.glow, r.bands, r.turbulence, r.storms, r.colors.join()].join('|');
        return kept(cache, key, () => (style === 'gas'
            ? Paint.gas({ seed: r.seed, W, H, bands: r.bands, turbulence: r.turbulence, storms: r.storms, colors: r.colors, prefix })
            : Paint.rocky({ seed: r.seed, style, W, H, sea: r.sea, continents: r.continents, mountains: r.mountains, caps: r.caps || 0, lakes: r.lakes || 0, craters: r.craters, craterSize: r.craterSize, glow: r.glow || 0, colors: r.colors, prefix })));
    }

    function buildPlanet(input, cache = {}, options = {}) {
        const r = normalizePlanet(input), R = r.size / 2, seg = r.detail, W = widthOf(r, options), textures = {}, list = [];
        const own = customPicture(r, options, 'planet'), missing = r.texture === 'picture' && !!r.picture && !own;
        const ground = { name: 'Surface', roughness: 0.9 };
        if (own) { textures[own.name] = own; ground.texture = own.name; }
        else {
            const pics = surfacePictures(r, r.type, W, cache, 'planet');
            textures[pics.albedo.name] = pics.albedo; ground.texture = pics.albedo.name;
            if (pics.normal) { textures[pics.normal.name] = pics.normal; ground.normalTexture = pics.normal.name; ground.normalScale = 1; }
            // Over 2048 the gloss and glow maps are halved: color and relief keep the full size.
            const lean = pic => (pic && pic.width > 2048 ? kept(cache, 'half|' + pic.name + '|' + W + '|' + r.seed, () => halved(pic)) : pic);
            const surface = lean(pics.surface), glow = lean(pics.glow);
            if (surface) { textures[surface.name] = surface; ground.metallicRoughnessTexture = surface.name; ground.roughness = 1; }
            const shine = shineOf(r), lights = r.type === 'lava' ? 1.6 : 1;
            if (glow && shine) {
                // Both: one picture lights both, each at its own share of the stronger strength.
                const top = Math.max(lights, shine.emissiveIntensity), both = mergedGlow(cache, pics.albedo, glow, shine.emissiveIntensity / top, [W, r.seed, r.type, r.sea, r.continents, r.colors.join(), r.glow].join('|'));
                textures[both.name] = both; Object.assign(ground, { emissive: r.shineColor, emissiveTexture: both.name, emissiveIntensity: top });
            } else if (glow) { textures[glow.name] = glow; Object.assign(ground, { emissive: '#ffffff', emissiveTexture: glow.name, emissiveIntensity: lights }); }
            else if (shine) Object.assign(ground, shine, { emissiveTexture: pics.albedo.name });
        }
        if (own && shineOf(r)) Object.assign(ground, shineOf(r), { emissiveTexture: own.name });
        list.push([sphere(seg, R), ground, 1]);
        if (r.clouds > 0.01) {
            const cw = Math.max(64, W >> (W > 2048 ? 1 : 0)), pic = kept(cache, ['clouds', r.seed, cw, r.clouds, r.cloudColor].join('|'), () => Paint.clouds({ seed: r.seed, W: cw, H: cw / 2, cover: r.clouds, color: r.cloudColor, name: 'planet-clouds.png' }));
            textures[pic.name] = pic;
            list.push([sphere(Math.max(32, Math.round(seg * 0.75 / 8) * 8), R * 1.012), { name: 'Clouds', texture: pic.name, blend: true, roughness: 1 }, 1]);
        }
        if (r.atmosphere > 0.01) for (const [g, m] of shells(R, 0.018 + r.atmosphere * 0.07, Math.max(32, Math.round(seg * 0.3125 / 8) * 8), r.atmosphereColor, 0.02 + r.atmosphere * 0.06, 0.45, 'Atmosphere', 10)) list.push([g, m, 0]);
        if (r.rings) {
            const inner = Math.min(r.ringInner, r.ringOuter - 0.05), pic = kept(cache, ['rings', r.seed, r.ringColor, r.ringOpacity, Math.min(1024, W / 2)].join('|'), () => Paint.rings({ seed: r.seed, W: Math.max(64, Math.min(1024, W / 2)), color: r.ringColor, opacity: r.ringOpacity, name: 'planet-rings.png' }));
            textures[pic.name] = pic;
            list.push([annulus(R * inner, R * r.ringOuter, Math.max(48, seg)), { name: 'Rings', texture: pic.name, blend: true, doubleSided: true, roughness: 0.9 }, 0]);
        }
        const tilt = r.tilt * Math.PI / 180;
        for (const [g] of list) place(g, tilt, 0);
        const parts = list.map(([g, m, bone]) => part(g, m, bone));
        return finish('planet', r, parts, textures, { axis: [-Math.sin(tilt), Math.cos(tilt), 0], imageName: r.picture, imageMissing: missing, colliders: [{ at: [0, 0, 0], r: R * 0.995 }] });
    }

    function buildMoon(input, cache = {}, options = {}) {
        const r = normalizeMoon(input), R = r.size / 2, W = widthOf(r, options), textures = {};
        const own = customPicture(r, options, 'moon'), missing = r.texture === 'picture' && !!r.picture && !own;
        const ground = { name: 'Surface', roughness: 0.95 };
        if (own) { textures[own.name] = own; ground.texture = own.name; }
        else {
            const pics = surfacePictures(Object.assign({ caps: 0, glow: 0 }, r), 'moon', W, cache, 'moon');
            textures[pics.albedo.name] = pics.albedo; textures[pics.normal.name] = pics.normal;
            Object.assign(ground, { texture: pics.albedo.name, normalTexture: pics.normal.name, normalScale: 1 });
        }
        if (shineOf(r)) Object.assign(ground, shineOf(r), { emissiveTexture: ground.texture });
        const g = sphere(r.detail, R), tilt = r.tilt * Math.PI / 180;
        place(g, tilt, 0);
        return finish('moon', r, [part(g, ground, 1)], textures, { axis: [-Math.sin(tilt), Math.cos(tilt), 0], imageName: r.picture, imageMissing: missing, colliders: [{ at: [0, 0, 0], r: R * 0.995 }] });
    }

    // ── stars ──────────────────────────────────────────────────────────────
    function buildStar(input, cache = {}, options = {}) {
        const r = normalizeStar(input), R = r.size / 2, W = widthOf(r, options), textures = {};
        // Its own picture, glowing as the painted one does; else the painted photosphere.
        const own = customPicture(r, options, 'star'), missing = r.texture === 'picture' && !!r.picture && !own;
        const pics = own ? { albedo: own } : kept(cache, ['star', r.seed, W, r.kelvin, r.granulation, r.sunspots].join('|'), () => Paint.star({ seed: r.seed, W, H: W / 2, kelvin: r.kelvin, granulation: r.granulation, sunspots: r.sunspots, prefix: 'star' }));
        textures[pics.albedo.name] = pics.albedo;
        const list = [[sphere(r.detail, R), { name: 'Photosphere', texture: pics.albedo.name, roughness: 1, emissive: '#ffffff', emissiveTexture: pics.albedo.name, emissiveIntensity: r.brightness }, 1]];
        if (r.corona > 0.01) {
            const c = Paint.starTint(r.kelvin).map(v => Math.min(1, v * 0.7 + 0.3)), hex = '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
            for (const [g, m] of shells(R, 0.06 + r.corona * 0.5, Math.max(32, Math.round(r.detail * 0.5 / 8) * 8), hex, 0.07 + r.corona * 0.1, Math.max(1, r.brightness * 0.6), 'Corona', 5)) list.push([g, m, 0]);
        }
        const parts = list.map(([g, m, bone]) => part(g, m, bone));
        return finish('star', r, parts, textures, { axis: [0, 1, 0], imageName: r.picture, imageMissing: missing, colliders: [{ at: [0, 0, 0], r: R * 0.995 }] });
    }

    // ── asteroids ──────────────────────────────────────────────────────────
    /** A ridged sum: sharp crests where the noise crosses zero, about 0 on average. */
    function ridged(N, x, y, z, octaves) {
        let s = 0, a = 0.5, f = 1;
        for (let o = 0; o < octaves; o++) { const v = 1 - Math.abs(N.n3(x * f + o * 5.3, y * f, z * f)); s += a * (v * v - 0.45); a *= 0.5; f *= 2.13; }
        return s;
    }

    /**
     * One rock: a lumpy, ridged, cratered, stretched icosphere of about
     * `size` across. Its picture is mapped by the direction each point has
     * from the rock's middle (RRSpacePaint.dir's equirectangular map), the
     * points along the map's seam doubled so no face wraps round it; its
     * colors per point are a tint of its own and darker crater floors.
     */
    function rock(r, seed, size, level, at, R) {
        const ico = icosphere(level), N = Kit.noise(seed), P = ico.P, n = P.length / 3, U = P.slice();
        const craters = Paint.craterList(seed, Math.round(r.craters * 26), 0.6, 0.12);
        const stretch = [1 + r.elongation * 1.4, 1 - r.elongation * 0.15, 1 - r.elongation * 0.3];
        const shadeOf = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
            let k = 1 + r.lumpiness * 0.42 * N.fbm3(x * 1.1, y * 1.1, z * 1.1, 4) + r.lumpiness * 0.1 * N.n3(x * 4.5, y * 4.5, z * 4.5)
                + r.ridges * 0.2 * ridged(N, x * 1.7 + 3, y * 1.7, z * 1.7, 3) + 0.025 * N.n3(x * 13, y * 13, z * 13);
            let shade = 1;
            for (const c of craters) {
                const d = x * c.c[0] + y * c.c[1] + z * c.c[2];
                if (d < Math.cos(c.a * 1.7)) continue;
                const t = Math.acos(Math.min(1, d)) / c.a;
                k += Paint.craterShape(t) * c.a * 0.55 * c.depth;
                if (t < 0.85) shade *= 0.86; else if (t < 1.25) shade *= 1.06;
            }
            shadeOf[i] = shade;
            const s = size / 2 * Math.max(0.35, k);
            P[i * 3] = x * s * stretch[0]; P[i * 3 + 1] = y * s * stretch[1]; P[i * 3 + 2] = z * s * stretch[2];
        }
        // A tumble of its own, then where it sits.
        const ax = R.range(0, Math.PI * 2), ay = R.range(0, Math.PI * 2), az = R.range(0, Math.PI * 2), turn = (v, a, i, j) => { const c = Math.cos(a), s = Math.sin(a), p = v[i], q = v[j]; v[i] = p * c - q * s; v[j] = p * s + q * c; };
        for (let i = 0; i < n; i++) { const v = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]; turn(v, ax, 1, 2); turn(v, ay, 0, 2); turn(v, az, 0, 1); P[i * 3] = v[0] + at[0]; P[i * 3 + 1] = v[1] + at[1]; P[i * 3 + 2] = v[2] + at[2]; }
        const Nn = faceNormals(P, ico.I);
        // Its collision: one sphere, or two or three along a long rock, each the size of the rock's body around it as a
        // player sees it (the mean distance of its surface points from the sphere's center), so about half its points, the higher
        // bumps, stand a little out of it and the silhouette is otherwise covered.
        const axis = [1, 0, 0]; turn(axis, ax, 1, 2); turn(axis, ay, 0, 2); turn(axis, az, 0, 1);
        const mid = [0, 1, 2].map(d => { let sum = 0; for (let i = 0; i < n; i++) sum += P[i * 3 + d]; return sum / n; });
        const along = [], across = [];
        for (let i = 0; i < n; i++) {
            const d = [P[i * 3] - mid[0], P[i * 3 + 1] - mid[1], P[i * 3 + 2] - mid[2]], t = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
            along.push(t); across.push(Math.sqrt(Math.max(0, d[0] * d[0] + d[1] * d[1] + d[2] * d[2] - t * t)));
        }
        const share = (list, q) => list.slice().sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))];
        // Its reach each way along its long axis (all but its farthest points), and its thickness in the middle.
        const lo = share(along.map(t => -t), 0.95), hi = share(along, 0.95), middle = across.filter((v, i) => Math.abs(along[i] - (hi - lo) / 2) < (hi + lo) / 4);
        const mean = list => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length), thick = mean(middle.length > 8 ? middle : across);
        const long = (lo + hi) / Math.max(thick * 2, 1e-6), spheres = long < 1.45 ? 1 : long < 2.4 ? 2 : 3;
        const colliders = [];
        if (spheres === 1) colliders.push({ at: mid, r: mean(along.map((t, i) => Math.hypot(t, across[i]))) });
        else for (let k = 0; k < spheres; k++) {
            // The end spheres reach the rock's tips; any between sit evenly along it. Each is sized to its own section.
            const t = -lo + thick + (hi + lo - 2 * thick) * (k / (spheres - 1)), reach = (hi + lo) / spheres / 2;
            const section = []; along.forEach((a, i) => { if (Math.abs(a - t) < reach) section.push(Math.hypot(a - t, across[i])); });
            colliders.push({ at: mid.map((v, d) => v + axis[d] * t), r: Math.max(thick * 0.6, section.length > 8 ? mean(section) : thick) });
        }
        // A tint of its own (the picture holds the rock's color), and the crater floors darker.
        const tint = [0, 1, 2].map(() => 1 + (R.next() - 0.5) * 0.16 * r.variation), bright = 1 - R.next() * 0.18 * r.variation;
        const color = i => Kit.linear([clamp(tint[0] * bright * shadeOf[i], 0, 1), clamp(tint[1] * bright * shadeOf[i], 0, 1), clamp(tint[2] * bright * shadeOf[i], 0, 1)]);
        // The map's coordinates from each point's own direction; faces across the seam take copies on its far side.
        const uv = i => { const x = U[i * 3], y = U[i * 3 + 1], z = U[i * 3 + 2]; return [((Math.atan2(z, -x) / (Math.PI * 2)) % 1 + 1) % 1, Math.acos(clamp(y, -1, 1)) / Math.PI]; };
        const out = { P: [], N: [], T: [], C: [], I: [] }, made = new Map();
        const take = (i, u, v) => {
            const key = i + '|' + u.toFixed(6);
            if (made.has(key)) return made.get(key);
            const c = color(i);
            out.P.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); out.N.push(Nn[i * 3], Nn[i * 3 + 1], Nn[i * 3 + 2]); out.T.push(u, v); out.C.push(c[0], c[1], c[2]);
            made.set(key, out.P.length / 3 - 1);
            return out.P.length / 3 - 1;
        };
        for (let t = 0; t < ico.I.length; t += 3) {
            const ids = [ico.I[t], ico.I[t + 1], ico.I[t + 2]], m = ids.map(uv), us = m.map(q => q[0]);
            const wrap = Math.max(...us) - Math.min(...us) > 0.5;
            for (let q = 0; q < 3; q++) out.I.push(take(ids[q], wrap && us[q] < 0.5 ? us[q] + 1 : us[q], m[q][1]));
        }
        out.colliders = colliders;
        return out;
    }

    function buildAsteroid(input, cache = {}, options = {}) {
        const r = normalizeAsteroid(input), R = Kit.roll(r.seed * 11 + 7), g = { P: [], N: [], T: [], C: [], I: [] }, colliders = [];
        // A cluster keeps each rock one cut below a single one.
        const level = r.count === 1 ? r.detail : Math.max(1, r.detail - (r.count > 3 ? 1 : 0));
        for (let n = 0; n < r.count; n++) {
            let at = [0, 0, 0], size = r.size;
            if (r.count > 1) {
                const a = R.next() * Math.PI * 2, d = Math.sqrt(R.next()) * r.spread * r.size / 2;
                at = [Math.cos(a) * d, (R.next() - 0.5) * r.spread * r.size * 0.25, Math.sin(a) * d];
                size = r.size * (n === 0 ? 1 : lerp(0.2, 0.85, Math.pow(R.next(), 1.6)));
            }
            const one = rock(r, r.seed * 31 + n * 977, size, level, at, R), o = g.P.length / 3;
            for (const key of ['P', 'N', 'T', 'C']) for (const v of one[key]) g[key].push(v);
            for (const i of one.I) g.I.push(i + o);
            colliders.push(...one.colliders);
        }
        // One picture for every rock of the model: its color, grain, strata and veins, and its relief.
        const W = Math.max(64, Math.min(2048, Math.round((options.textureSize || 1024) / 2) * 2)), textures = {};
        const pics = kept(cache, ['rock', r.seed, W, r.color, r.variation, r.veins, r.veinAmount].join('|'), () => Paint.rock({ seed: r.seed, W, H: W / 2, color: r.color, variation: r.variation, veins: r.veins, veinAmount: r.veinAmount, prefix: 'asteroid' }));
        const material = { name: r.count > 1 ? 'Asteroids' : 'Asteroid', roughness: 0.95, texture: pics.albedo.name, normalTexture: pics.normal.name, normalScale: 1 };
        textures[pics.albedo.name] = pics.albedo; textures[pics.normal.name] = pics.normal;
        if (pics.surface) { textures[pics.surface.name] = pics.surface; Object.assign(material, { metallicRoughnessTexture: pics.surface.name, roughness: 1, metalness: r.veins === 'metal' ? 1 : 0 }); }
        if (shineOf(r)) Object.assign(material, shineOf(r), { emissiveTexture: pics.albedo.name });
        return finish('asteroid', r, [part(g, material)], textures, { colliders });
    }

    // ── cloud banks ────────────────────────────────────────────────────────
    /**
     * A soft round puff (white, its alpha falling to nothing at the edge,
     * broken by noise): the picture every card of a cloud bank shows.
     */
    function puffPicture(size) {
        const N = Kit.noise(77), pic = { name: 'cloud-puff.png', width: size, height: size, data: new Uint8Array(size * size * 4) };
        for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
            const x = (i + 0.5) / size * 2 - 1, y = (j + 0.5) / size * 2 - 1, d = Math.hypot(x, y);
            // The edge broken by a finer noise too, and the faint tail cut to a clean ramp: a tail of
            // alpha 1/255 over many stacked cards added up to a faint disc with a hard round edge.
            const n = N.fbm3(x * 2.2, y * 2.2, 0.5, 4) * 0.3 + N.fbm3(x * 6 + 3, y * 6, 1.5, 3) * 0.18;
            const soft = Math.pow(1 - smooth(0, 1, d + n), 1.4) * (0.38 + 0.12 * smooth(-0.3, 0.3, N.n3(x * 7, y * 7, 3.5))), a = Math.max(0, soft - 0.03) / 0.97;
            const k = (j * size + i) * 4;
            pic.data[k] = pic.data[k + 1] = pic.data[k + 2] = 255;
            pic.data[k + 3] = clamp(Math.round(a * 255), 0, 255);
        }
        return pic;
    }

    /**
     * A cloud bank as clustered soft cards: puffs (spheres) laid out over
     * the bank, each filled with a few cards facing every way, each card the
     * soft puff picture. Seen from anywhere, outside or flown through, the
     * cards overlap into a soft cloud with no hard edge. Every card is laid
     * twice, wound both ways, so the side facing the eye is always a front
     * face (one side drawn at a time, no flipped normal); all of them take
     * their normal and color from where they sit in the bank (out from its
     * middle, light on top, the shadow color below), so the light falls on
     * the cloud as on one soft body and cards blended in any order agree.
     * Flat bottom lays cards flat along the base and keeps the rest above it.
     */
    function buildCloud(input, cache = {}) {
        const r = normalizeCloud(input), R = Kit.roll(r.seed * 13 + 1);
        const W = r.width, D = W * r.depth, Hh = W * r.height, puffs = [];
        const count = Math.round(lerp(6, 26, r.puffiness));
        for (let n = 0; n < count; n++) {
            const a = R.next() * Math.PI * 2, d = Math.sqrt(R.next()) * 0.8, x = Math.cos(a) * d * W / 2, z = Math.sin(a) * d * D / 2;
            const dome = 1 - d * d, rad = Math.min(W, D) * lerp(0.16, 0.3, R.next()) * (0.6 + 0.6 * dome);
            puffs.push([x, rad * 0.35 + dome * Math.max(0, Hh - rad * 1.2) * R.range(0.5, 1), z, rad]);
        }
        let top = 0;
        for (const p of puffs) top = Math.max(top, p[1] + p[3]);
        const lift = Hh / Math.max(top, 1e-3);
        for (const p of puffs) { p[1] *= lift; p[3] *= Math.sqrt(lift); }
        const avg = puffs.reduce((s, p) => s + p[3], 0) / puffs.length, bottom = lerp(-avg, Hh * 0.3, r.flat);
        const mid = [0, Hh * 0.4, 0], half = [W / 2, Math.max(Hh * 0.6, 1e-3), D / 2];
        const light = Kit.rgb(r.color), dark = Kit.rgb(r.shadow);
        const g = { P: [], N: [], T: [], C: [], I: [] };
        const vertex = (p, u, v) => {
            // Out from the bank's middle (on its own proportions), leaning well up: one soft body's normal, lit from above, so its thin edge is never a dark rim.
            const q = [(p[0] - mid[0]) / half[0], (p[1] - mid[1]) / half[1] + 0.8, (p[2] - mid[2]) / half[2]], l = Math.hypot(...q) || 1;
            const t = clamp(smooth(bottom, bottom + Hh * 0.8, p[1]) * 0.75 + (q[1] / l * 0.5 + 0.5) * 0.25, 0, 1);
            const c = Kit.linear([lerp(dark[0], light[0], t), lerp(dark[1], light[1], t), lerp(dark[2], light[2], t)]);
            g.P.push(p[0], p[1], p[2]); g.N.push(q[0] / l, q[1] / l, q[2] / l); g.T.push(u, v); g.C.push(c[0], c[1], c[2]);
            return g.P.length / 3 - 1;
        };
        const card = (center, axis, size, spin, keepAbove) => {
            const b = Kit.vec.basis(axis), u = b[0], w = b[1], cs = Math.cos(spin), sn = Math.sin(spin);
            const e1 = [0, 1, 2].map(k => (u[k] * cs + w[k] * sn) * size), e2 = [0, 1, 2].map(k => (w[k] * cs - u[k] * sn) * size);
            // Kept above the base whole (moved up, not squashed: a squashed card shows as a sliver).
            const reach = Math.abs(e1[1]) + Math.abs(e2[1]), c = keepAbove ? [center[0], Math.max(center[1], bottom + reach * 0.8), center[2]] : center;
            const ids = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]].map(([s, t, uu, vv]) => vertex([0, 1, 2].map(k => c[k] + e1[k] * s + e2[k] * t), uu, vv));
            const [a, bb, cc, d] = ids;
            g.I.push(a, bb, cc, a, cc, d, a, cc, bb, a, d, cc);
        };
        const cards = Math.max(puffs.length, Math.round(r.detail / 40)), base = r.flat > 0.05 ? Math.round(cards * 0.16) : 0, each = (cards - base) / puffs.length;
        let made = 0;
        puffs.forEach((p, k) => {
            const own = Math.round((k + 1) * each) - Math.round(k * each);
            for (let n = 0; n < own; n++, made++) {
                const z = R.next() * 2 - 1, phi = R.next() * Math.PI * 2, s = Math.sqrt(1 - z * z), off = p[3] * 0.4;
                const at = [p[0] + (R.next() - 0.5) * off * 2, Math.max(bottom + p[3] * 0.3, p[1] + (R.next() - 0.5) * off * 2), p[2] + (R.next() - 0.5) * off * 2];
                card(at, [s * Math.cos(phi), z, s * Math.sin(phi)], p[3] * R.range(1, 1.35), R.next() * Math.PI * 2, true);
            }
        });
        // The flat base: smaller cards lying along it, scattered under the puffs that reach it at a few
        // heights and tilts, so from below it is a ragged patch and not one disc.
        const low = puffs.filter(p => p[1] - p[3] < bottom + avg * 0.5);
        for (let n = 0; n < base && low.length; n++) {
            const p = low[n % low.length], a = R.next() * Math.PI * 2, d = Math.sqrt(R.next()) * p[3] * 0.9, tilt = R.range(-0.25, 0.25);
            card([p[0] + Math.cos(a) * d, bottom + avg * R.range(0.2, 0.45), p[2] + Math.sin(a) * d], Kit.vec.norm([Math.sin(tilt), 1, Math.cos(a) * tilt]), p[3] * R.range(0.5, 0.85), R.next() * Math.PI * 2, false);
        }
        const pic = kept(cache, 'cloud-puff', () => puffPicture(128));
        const material = { name: 'Cloud', texture: pic.name, blend: true, roughness: 1, emissive: r.color, emissiveIntensity: 0.45 };
        // Glow: lit from within in its own color (a nebula, a storm cloud's light), over the soft light it always has.
        if (r.shine > 0.005) Object.assign(material, { emissive: r.shineColor, emissiveIntensity: 0.45 + r.shine * SHINE });
        if (r.opacity < 1) material.opacity = r.opacity;
        return finish('cloudbank', r, [part(g, material)], { [pic.name]: pic }, {});
    }

    // ── Randomize ──────────────────────────────────────────────────────────
    const covers = (scope, part) => !scope || scope === 'all' || scope === part;
    const jitterHex = (R, hex, amount) => { const c = Kit.shift(Kit.rgb(hex), (R.next() - 0.5) * amount * 0.25, (R.next() - 0.5) * amount, (R.next() - 0.5) * amount * 0.4); return '#' + c.map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join(''); };

    function randomPlanet(seed, recipe, scope = 'all') {
        let r = normalizePlanet(recipe);
        const R = Kit.roll(seed);
        // Its type (Everything rolls it too): another solid world's, with that type's colors and sliders to start from.
        // A gas giant stays one (it is its own entry in the catalog).
        if (covers(scope, 'type') && r.type !== 'gas') {
            const others = PLANET_TYPES.map(t => t[0]).filter(t => t !== 'gas' && t !== r.type);
            r = planetOf(R.pick(others), r);
        }
        const out = Object.assign({}, r);
        if (covers(scope, 'shape')) {
            out.seed = 1 + Math.floor(R.next() * 99999);
            out.sea = r.type === 'gas' ? r.sea : clamp(TYPE[r.type].sea + (R.next() - 0.5) * 0.3, 0, 1);
            out.continents = R.next(); out.mountains = clamp(R.range(0.15, 0.85), 0, 1); out.craters = r.type === 'barren' ? R.range(0.3, 0.9) : r.craters;
            out.bands = R.next(); out.turbulence = R.range(0.2, 0.9); out.storms = R.range(0, 0.8); out.tilt = R.range(0, 35);
        }
        if (covers(scope, 'colors')) {
            out.colors = TYPE[r.type].colors.map(c => jitterHex(R, c, 0.45));
            out.cloudColor = r.type === 'terran' || r.type === 'ocean' ? '#ffffff' : jitterHex(R, TYPE[r.type].cloudColor, 0.3);
            out.atmosphereColor = jitterHex(R, TYPE[r.type].atmosphereColor, 0.5); out.ringColor = jitterHex(R, r.ringColor, 0.4);
        }
        if (covers(scope, 'details')) {
            out.clouds = r.type === 'gas' || r.type === 'barren' ? 0 : R.range(0.1, 0.8); out.atmosphere = r.type === 'barren' ? 0 : R.range(0.2, 0.9);
            out.rings = R.chance(r.type === 'gas' ? 0.7 : 0.2); out.ringInner = R.range(1.2, 1.6); out.ringOuter = out.ringInner + R.range(0.4, 1.2); out.ringOpacity = R.range(0.4, 0.95);
        }
        return normalizePlanet(out);
    }

    function randomStar(seed, recipe, scope = 'all') {
        const r = normalizeStar(recipe), R = Kit.roll(seed), out = Object.assign({}, r);
        if (covers(scope, 'shape')) { out.seed = 1 + Math.floor(R.next() * 99999); out.corona = R.range(0.2, 0.9); out.granulation = R.range(0.3, 0.9); out.sunspots = R.range(0, 0.6); }
        if (covers(scope, 'colors')) { out.kelvin = R.weighted([[R.range(2800, 4000), 3], [R.range(4800, 6500), 4], [R.range(7000, 12000), 2], [R.range(14000, 28000), 1]]); out.brightness = R.range(1, 2.5); }
        return normalizeStar(out);
    }

    function randomMoon(seed, recipe, scope = 'all') {
        const r = normalizeMoon(recipe), R = Kit.roll(seed), out = Object.assign({}, r);
        if (covers(scope, 'shape')) { out.seed = 1 + Math.floor(R.next() * 99999); out.sea = R.range(0, 0.45); out.craters = R.range(0.35, 1); out.craterSize = R.next(); out.mountains = R.range(0, 0.4); }
        if (covers(scope, 'colors')) { const warm = R.range(-0.04, 0.06); out.colors = MOON_COLORS.map(c => { const v = Kit.shift(Kit.rgb(c), warm, R.range(0, 0.6), R.range(-0.08, 0.08)); return '#' + v.map(x => Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, '0')).join(''); }); }
        return normalizeMoon(out);
    }

    const ROCK_COLORS = ['#7a7068', '#5a5550', '#8a7a64', '#6a5a4a', '#4a4440', '#9a8a7a', '#5a4a40', '#706a66'];
    function randomAsteroid(seed, recipe, scope = 'all') {
        const r = normalizeAsteroid(recipe), R = Kit.roll(seed), out = Object.assign({}, r);
        if (covers(scope, 'shape')) { out.seed = 1 + Math.floor(R.next() * 99999); out.elongation = R.range(0, 0.8); out.lumpiness = R.range(0.2, 0.9); out.ridges = R.range(0.2, 0.9); out.craters = R.range(0, 0.8); }
        if (covers(scope, 'colors')) { out.color = R.pick(ROCK_COLORS); out.variation = R.range(0.1, 0.6); }
        return normalizeAsteroid(out);
    }

    function randomCloud(seed, recipe, scope = 'all') {
        const r = normalizeCloud(recipe), R = Kit.roll(seed), out = Object.assign({}, r);
        if (covers(scope, 'shape')) { out.seed = 1 + Math.floor(R.next() * 99999); out.height = R.range(0.2, 0.6); out.depth = R.range(0.35, 0.9); out.puffiness = R.range(0.25, 0.95); out.flat = R.range(0.2, 0.9); }
        if (covers(scope, 'colors')) { out.color = R.pick(['#ffffff', '#f4f6fa', '#fff2e6', '#eef0f4']); out.shadow = R.pick(['#9aa6b8', '#8a94a4', '#b0a4a8', '#7a8494', '#c0a8a0']); }
        return normalizeCloud(out);
    }

    // ── saving from Node ───────────────────────────────────────────────────
    /**
     * A small picture of a build (`size` square, RGBA, clear around it) for
     * thumbnail.png where no view can draw one: each triangle filled through a
     * depth buffer, lit from above left, its picture sampled; blended parts
     * after the solid ones.
     */
    function snapshot(result, size = 256) {
        const out = new Uint8Array(size * size * 4), depth = new Float32Array(size * size).fill(Infinity);
        let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (const p of result.parts) for (let i = 0; i < p.positions.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], p.positions[i + d]); hi[d] = Math.max(hi[d], p.positions[i + d]); }
        const mid = [0, 1, 2].map(d => (lo[d] + hi[d]) / 2), radius = Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
        // The camera: a little above and to the right, looking at the middle (orthographic).
        const yaw = 0.55, pitch = 0.28, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
        const view = (x, y, z) => { x -= mid[0]; y -= mid[1]; z -= mid[2]; const a = x * cy - z * sy, b = x * sy + z * cy; return [a, y * cp - b * sp, y * sp + b * cp]; };
        const light = (() => { const l = [-0.45, 0.75, 0.5], n = Math.hypot(...l); return l.map(v => v / n); })();
        const toByte = c => clamp(Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255), 0, 255);
        const toLinear = b => { const c = b / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
        const k = size / 2 / radius / 1.04;
        const order = result.parts.map((p, i) => i).sort((a, b) => (isBlend(result.parts[a]) ? 1 : 0) - (isBlend(result.parts[b]) ? 1 : 0));
        function isBlend(p) { return !!p.blend || (p.opacity ?? 1) < 1; }
        for (const pi of order) {
            const p = result.parts[pi], P = p.positions, Nn = p.normals, T = p.uvs, I = p.index, blend = isBlend(p);
            const tex = p.texture && result.textures[p.texture], glow = p.emissiveTexture && result.textures[p.emissiveTexture];
            const base = p.colors ? null : Kit.linear(Kit.rgb(p.color || '#ffffff')), emissive = p.emissive ? Kit.linear(Kit.rgb(p.emissive)) : null, ei = p.emissiveIntensity ?? 1;
            const sample = (t, u, v) => { const x = clamp(Math.floor(((u % 1) + 1) % 1 * t.width), 0, t.width - 1), y = clamp(Math.floor(clamp(v, 0, 1) * t.height), 0, t.height - 1), o = (y * t.width + x) * 4; return [toLinear(t.data[o]), toLinear(t.data[o + 1]), toLinear(t.data[o + 2]), t.data[o + 3] / 255]; };
            const V = [];
            for (let i = 0; i < P.length / 3; i++) { const q = view(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); V.push([size / 2 + q[0] * k, size / 2 - q[1] * k, -q[2]]); }
            for (let t = 0; t < I.length; t += 3) {
                const a = I[t], b = I[t + 1], c = I[t + 2], A = V[a], B = V[b], Cc = V[c];
                const area = (B[0] - A[0]) * (Cc[1] - A[1]) - (B[1] - A[1]) * (Cc[0] - A[0]);
                if (Math.abs(area) < 1e-9 || (area > 0 && !p.doubleSided)) continue;
                const x0 = Math.max(0, Math.floor(Math.min(A[0], B[0], Cc[0]))), x1 = Math.min(size - 1, Math.ceil(Math.max(A[0], B[0], Cc[0])));
                const y0 = Math.max(0, Math.floor(Math.min(A[1], B[1], Cc[1]))), y1 = Math.min(size - 1, Math.ceil(Math.max(A[1], B[1], Cc[1])));
                for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
                    const px = x + 0.5, py = y + 0.5;
                    const w0 = ((B[0] - px) * (Cc[1] - py) - (B[1] - py) * (Cc[0] - px)) / area, w1 = ((Cc[0] - px) * (A[1] - py) - (Cc[1] - py) * (A[0] - px)) / area, w2 = 1 - w0 - w1;
                    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
                    const z = w0 * A[2] + w1 * B[2] + w2 * Cc[2], o = y * size + x;
                    if (z >= depth[o]) continue;
                    const nrm = [0, 1, 2].map(d => w0 * Nn[a * 3 + d] + w1 * Nn[b * 3 + d] + w2 * Nn[c * 3 + d]), nl = Math.hypot(...nrm) || 1;
                    let lit = 0.22 + 0.9 * Math.max(0, (nrm[0] * light[0] + nrm[1] * light[1] + nrm[2] * light[2]) / nl);
                    if (area > 0) lit = 0.22 + 0.9 * Math.max(0, -(nrm[0] * light[0] + nrm[1] * light[1] + nrm[2] * light[2]) / nl);
                    let col = base ? base.slice() : [0, 1, 2].map(d => w0 * p.colors[a * 3 + d] + w1 * p.colors[b * 3 + d] + w2 * p.colors[c * 3 + d]), alpha = blend ? (p.opacity ?? 1) : 1;
                    const u = w0 * T[a * 2] + w1 * T[b * 2] + w2 * T[c * 2], v = w0 * T[a * 2 + 1] + w1 * T[b * 2 + 1] + w2 * T[c * 2 + 1];
                    if (tex) { const s = sample(tex, u, v); col = [col[0] * s[0], col[1] * s[1], col[2] * s[2]]; if (blend && p.blend) alpha *= s[3]; }
                    col = col.map(cv => cv * lit);
                    if (emissive) { const e = glow ? sample(glow, u, v) : [1, 1, 1]; for (let d = 0; d < 3; d++) col[d] += emissive[d] * e[d] * Math.min(ei, 2) * 0.3; }
                    const q = o * 4;
                    if (blend) {
                        const keep = 1 - alpha, had = out[q + 3] / 255;
                        for (let d = 0; d < 3; d++) out[q + d] = toByte(toLinear(out[q + d]) * keep + Math.min(1, col[d]) * alpha);
                        out[q + 3] = Math.round((alpha + had * keep) * 255);
                    } else {
                        depth[o] = z;
                        for (let d = 0; d < 3; d++) out[q + d] = toByte(Math.min(1, col[d]));
                        out[q + 3] = 255;
                    }
                }
            }
        }
        return { width: size, height: size, data: out };
    }

    /**
     * A recipe saved into a project as Save does in the editor (Node only):
     * <project>/3d/Props/<name>/<name>.glb, prop.json (the recipe),
     * model.json (merged with what is there) and thumbnail.png. Works for any
     * Prop Builder recipe; `options.images` ({ name: { width, height, data } })
     * holds pictures a recipe names, `options.encode(picture)` gives PNG bytes
     * (pngjs when left out). Gives the folder.
     */
    async function exportToProject(projectDir, name, recipe, options = {}) {
        const fs = require('fs'), path = require('path'), Model = need('RRPropModel', './PropModel.js');
        const encode = options.encode || (() => { const { PNG } = require('pngjs'); return t => { const p = new PNG({ width: t.width, height: t.height }); p.data = Buffer.from(t.data.buffer, t.data.byteOffset, t.data.byteLength); return PNG.sync.write(p); }; })();
        const clean = String(name || '').replace(/[\x00-\x1f\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').trim().slice(0, 48).replace(/\.+$/g, '').trim();
        if (!clean) throw new Error('A prop needs a name.');
        const normalized = Model.normalize(recipe), kind = Model.kindOf(normalized);
        if (kind.prepare) await kind.prepare();
        let result = Model.build(normalized, {}, { textureSize: options.textureSize || 1024, images: options.images || {} });
        if (Model.moves(result)) throw new Error('A prop whose cloth or rope moves is saved from the editor (its loop is baked there).');
        // A model is its folder: the GLB beside its recipe, thumbnail and settings (an old source/ folder moved over first).
        const folder = path.join(projectDir, '3d', 'Props', clean), file = path.join(folder, clean + '.glb');
        if (typeof RRModelFolders !== 'undefined' && fs.existsSync(path.join(folder, 'source'))) RRModelFolders.flatten(folder);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.from(await Model.toGlb(result, clean, encode)));
        fs.writeFileSync(path.join(folder, 'prop.json'), JSON.stringify({ builder: 'prop', version: 1, recipe: normalized }, null, 2) + '\n');
        fs.writeFileSync(path.join(folder, 'thumbnail.png'), Buffer.from(encode(snapshot(result, 256))));
        const sidecarFile = path.join(folder, 'model.json');
        let had = {};
        try { had = JSON.parse(fs.readFileSync(sidecarFile, 'utf8')); } catch (_) { had = {}; }
        const own = Model.sidecar(result);
        for (const key of ['animations', 'effects', 'wear', 'vehicle', 'rig', 'parts', 'pivots', 'span']) {
            if (!Object.hasOwn(own, key)) delete had[key];
        }
        // (Replaced whole or not at all: a crash mid-write leaves the old model.json, FsAtomic.js.)
        const RRWriteFileAtomicSync = need('RRWriteFileAtomicSync', '../../utils/FsAtomic.js');
        RRWriteFileAtomicSync(fs, sidecarFile, JSON.stringify(Object.assign(had, own, { transform: Object.assign({}, had.transform || {}, own.transform) }), null, 2) + '\n');
        return folder;
    }

    /** Every word the Space pages show, for the translation check. */
    const STRINGS = [
        'Space', 'Planet', 'Gas giant', 'Star', 'Moon', 'Asteroid', 'Asteroid cluster', 'Cloud bank',
        ...PLANET_TYPES.map(t => t[1]), ...Object.values(COLOR_LABELS).flat(), ...Object.values(SEA_LABEL), ...TEXTURES.map(t => t[1]),
        'Surface', 'Sky', 'Rings', 'Body', 'Type', 'Colors', 'Clouds', 'Atmosphere', 'Motion', 'Shape', 'Look', 'Rock', 'Cloud', 'Picture',
        'Seed', 'Shuffle', 'A new take on the same kind', 'Landmass scale', 'Few large', 'Many small', 'Mountains', 'Polar caps', 'Craters', 'Crater size',
        'City lights', 'Lava glow', 'Bands', 'Turbulence', 'Storms', 'Cloud color', 'Atmosphere color', 'Show rings', 'Inner edge', 'Outer edge',
        'Ring color', 'Ring opacity', 'Diameter', 'Axial tilt', 'Spin', 'Seconds per turn', 'Detail', 'Picture size', 'Choose…', 'None',
        'Temperature (K)', 'Brightness', 'Corona', 'Granulation', 'Sunspots', 'Rocks', 'Spread', 'Size', 'Elongation', 'Lumpiness', 'Ridges', 'Veins', 'Vein amount', 'Lakes & rivers', ...VEINS.map(v => v[1]), 'Rock color', 'Color variation',
        'Width', 'Height', 'Depth', 'Puffiness', 'Flat bottom', 'Opacity', 'Shadow color', 'Triangles', 'Glow', 'Glow color',
        'The picture wraps the sphere: a 2:1 world map (equirectangular) fits it best.', 'Choose a picture to use it here.'
    ];

    const api = { PLANET_TYPES, TYPE, COLOR_LABELS, SEA_LABEL, TEXTURES, RESOLUTIONS, STRINGS, TILE, familyOf,
        normalizePlanet, normalizeStar, normalizeMoon, normalizeAsteroid, normalizeCloud, planetOf,
        buildPlanet, buildStar, buildMoon, buildAsteroid, buildCloud, randomPlanet, randomStar, randomMoon, randomAsteroid, randomCloud,
        sphere, annulus, icosphere, spinClip, snapshot, exportToProject };
    root.RRSpaceProp = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;

    // ── the catalog and the pages ──────────────────────────────────────────
    const Model = need('RRPropModel', './PropModel.js'), Catalog = need('RRPropCatalog', './PropCatalog.js');
    const SCOPES = [['all', 'Everything'], ['shape', 'Shape'], ['colors', 'Colors']];
    Model.register({ id: 'planet', label: 'Planet', normalize: normalizePlanet, build: buildPlanet, random: randomPlanet, randomScopes: [['all', 'Everything'], ['type', 'Type'], ['shape', 'Shape'], ['colors', 'Colors'], ['details', 'Details']], pictures: r => (r.texture === 'picture' && r.picture ? [r.picture] : []) });
    Model.register({ id: 'star', label: 'Star', normalize: normalizeStar, build: buildStar, random: randomStar, randomScopes: SCOPES, pictures: r => (r.texture === 'picture' && r.picture ? [r.picture] : []) });
    Model.register({ id: 'moon', label: 'Moon', normalize: normalizeMoon, build: buildMoon, random: randomMoon, randomScopes: SCOPES, pictures: r => (r.texture === 'picture' && r.picture ? [r.picture] : []) });
    Model.register({ id: 'asteroid', label: 'Asteroid', normalize: normalizeAsteroid, build: buildAsteroid, random: randomAsteroid, randomScopes: SCOPES });
    Model.register({ id: 'cloudbank', label: 'Cloud bank', normalize: normalizeCloud, build: buildCloud, random: randomCloud, randomScopes: SCOPES });

    Object.assign(Catalog.ICONS, {
        planet: '<circle cx="12" cy="12" r="6"/><path d="M6.3 10.3C3 11.6 1.6 13 2.1 14.2c.8 1.9 6.1 1.3 11.7-1.4S22.7 7 21.9 5.1c-.4-1-2-1.3-4.3-.9"/>',
        gasgiant: '<circle cx="12" cy="12" r="9"/><path d="M4 8.5h16M3.2 12.5h17.6M4.5 16.5h15"/><ellipse cx="15" cy="14.5" rx="2" ry="1"/>',
        star: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9L7 7m10 10l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
        moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/><circle cx="9" cy="14" r="1.2"/><circle cx="13" cy="17.5" r=".8"/>',
        asteroid: '<path d="M7 5l6-2 6 4 2 6-3 6-7 2-6-4-1-6z"/><circle cx="10" cy="10" r="1.6"/><circle cx="15" cy="15" r="1.2"/>',
        asteroids: '<path d="M4 9l3-3 4 1 1 4-3 3-4-1z"/><path d="M14 13l3-2 4 2v4l-3 3-4-2z"/><path d="M15 4l2-1 2 2-1 2h-2z"/>',
        cloudbank: '<path d="M6.5 18a4 4 0 0 1-.6-8 6 6 0 0 1 11.4-1.5A4.5 4.5 0 0 1 18 18z"/><path d="M3 21h18"/>'
    });
    Catalog.category({ id: 'space', label: 'Space', order: 35 });
    Catalog.add({ id: 'space-planet', label: 'Planet', kind: 'planet', category: 'space', icon: 'planet', keywords: 'space planet world globe terran earth ocean desert ice lava toxic barren rings sky orbit', start: () => planetOf('terran'), matches: r => r.type !== 'gas' });
    Catalog.add({ id: 'space-gas', label: 'Gas giant', kind: 'planet', category: 'space', icon: 'gasgiant', keywords: 'space planet gas giant jupiter saturn bands storms rings', start: () => planetOf('gas'), matches: r => r.type === 'gas' });
    Catalog.add({ id: 'space-star', label: 'Star', kind: 'star', category: 'space', icon: 'star', keywords: 'space star sun stellar corona glow', start: () => normalizeStar({}) });
    Catalog.add({ id: 'space-moon', label: 'Moon', kind: 'moon', category: 'space', icon: 'moon', keywords: 'space moon satellite craters lunar', start: () => normalizeMoon({}) });
    Catalog.add({ id: 'space-asteroid', label: 'Asteroid', kind: 'asteroid', category: 'space', icon: 'asteroid', keywords: 'space asteroid rock meteor debris', start: () => normalizeAsteroid({}), matches: r => r.count === 1 });
    Catalog.add({ id: 'space-asteroids', label: 'Asteroid cluster', kind: 'asteroid', category: 'space', icon: 'asteroids', keywords: 'space asteroids belt field debris orbit rocks cluster', start: () => normalizeAsteroid({ count: 12, size: 1.5 }), matches: r => r.count > 1 });
    Catalog.add({ id: 'space-cloud', label: 'Cloud bank', kind: 'cloudbank', category: 'space', icon: 'cloudbank', keywords: 'space sky cloud clouds cumulus fog weather fly', start: () => normalizeCloud({}) });

    // The page's shared rows: the seed with its Shuffle, a body's own picture, and how it turns.
    function seedRow() {
        return this._slider({ path: 'seed', label: 'Seed', range: [1, 9999], step: 1, format: 'int' })
            + `<div class="rr-c3d-row"><button class="rr-btn-chip" data-act="space-shuffle" title="${rrEscapeHtml(this._t('A new take on the same kind'))}">${this._t('Shuffle')}</button></div>`;
    }
    function pictureRows() {
        const r = this.recipe;
        let html = this._select('texture', 'Surface', TEXTURES);
        if (r.texture !== 'picture') return html;
        const name = r.picture, img = name && this._images[name];
        const thumb = img && window.PropBuilder && PropBuilder.imagePicture ? this._mini('picture:' + name, () => PropBuilder.imagePicture(img, 80)) : '';
        html += `<div class="rr-c3d-row rr-prop-picturerow"><span class="rr-c3d-label">${this._t('Picture')}</span>`
            + `<span class="rr-prop-picturename">${thumb ? `<img class="rr-prop-pictureimg" src="${thumb}" alt="">` : ''}${rrEscapeHtml(name || this._t('None'))}</span><button class="rr-btn-chip" data-act="space-picture">${this._t('Choose…')}</button></div>`;
        html += `<p class="rr-c3d-note">${this._t(name ? 'The picture wraps the sphere: a 2:1 world map (equirectangular) fits it best.' : 'Choose a picture to use it here.')}</p>`;
        return html;
    }
    function motionRows(withTilt) {
        const r = this.recipe;
        let html = this._section('Motion');
        if (withTilt) html += this._slider({ path: 'tilt', label: 'Axial tilt', range: [0, 90], step: 1, format: 'deg' });
        html += this._check('spin', 'Spin');
        if (r.spin) html += this._slider({ path: 'turn', label: 'Seconds per turn', range: [10, 600], step: 5, format: 'int' });
        return html;
    }
    function detailRows(withPicture) {
        let html = this._slider({ path: 'detail', label: 'Detail', range: [32, 192], step: 8, format: 'int' });
        if (withPicture) html += this._select('resolution', 'Picture size', RESOLUTIONS);
        return html + triangles.call(this);
    }
    function triangles() {
        const res = this._result;
        if (!res || !res.parts) return '';
        const n = res.parts.reduce((s, p) => s + p.index.length / 3, 0);
        return `<p class="rr-c3d-note">${this._t('Triangles')}: ${n.toLocaleString()}</p>`;
    }
    function shared(act) {
        const r = this.recipe;
        if (act === 'space-shuffle') { this._replace(Object.assign({}, r, { seed: 1 + Math.floor(Math.random() * 9999) })); return true; }
        if (act === 'space-picture') {
            const project = this._project()?.path, before = r;
            this._choosePicture(r.picture, name => {
                if (this._project()?.path !== project || this.recipe !== before) return;
                this._replace(Object.assign({}, this.recipe, { texture: 'picture', picture: name }));
            });
            return true;
        }
        return false;
    }
    /** Glow: the whole body lit from within, in a color. */
    function glowRows(swatches) {
        const r = this.recipe;
        return this._section('Glow') + this._slider({ path: 'shine', label: 'Glow', range: [0, 1] })
            + (r.shine > 0.005 ? this._color('shineColor', 'Glow color', swatches || ['#ffffff', '#9fd8ff', '#ffd27a', '#b48cff', '#7dffb0']) : '');
    }
    function colorRows(labels, colors, swatches) {
        return labels.map((label, k) => this._color('colors.' + k, label, swatches ? [colors[k]] : [])).join('');
    }

    Catalog.ui('planet', {
        placeholder: 'Planet',
        tabs: [['surface', 'Surface'], ['sky', 'Sky'], ['rings', 'Rings'], ['body', 'Body']],
        panel(tab) {
            const r = this.recipe, fam = familyOf(r.type), gas = r.type === 'gas';
            if (tab === 'sky') {
                return this._section('Clouds') + this._slider({ path: 'clouds', label: 'Clouds', range: [0, 1] }) + this._color('cloudColor', 'Cloud color', ['#ffffff', '#f3e6d0', '#d8e070', '#5a4a44'])
                    + this._section('Atmosphere') + this._slider({ path: 'atmosphere', label: 'Atmosphere', range: [0, 1] }) + this._color('atmosphereColor', 'Atmosphere color', ['#6fb4ff', '#ffb070', '#b8e040', '#ff6a30', '#c8a0ff'])
                    + glowRows.call(this);
            }
            if (tab === 'rings') {
                let html = this._section('Rings') + this._check('rings', 'Show rings');
                if (r.rings) html += this._slider({ path: 'ringInner', label: 'Inner edge', range: [1.05, 3], step: 0.01, format: 'x' }) + this._slider({ path: 'ringOuter', label: 'Outer edge', range: [1.1, 4], step: 0.01, format: 'x' })
                    + this._color('ringColor', 'Ring color', ['#d8c4a0', '#b8b0a4', '#a8c0d8', '#c89878']) + this._slider({ path: 'ringOpacity', label: 'Ring opacity', range: [0, 1] });
                return html;
            }
            if (tab === 'body') {
                return this._section('Shape') + this._slider({ path: 'size', label: 'Diameter', range: [0.5, 400], step: 0.5, format: 'm' }) + detailRows.call(this, r.texture !== 'picture') + motionRows.call(this, true);
            }
            let html = this._section('Type') + this._select('type', 'Type', PLANET_TYPES) + pictureRows.call(this);
            const own = r.texture === 'picture';
            html += this._section('Shape') + seedRow.call(this);
            if (!own) {
                if (gas) html += this._slider({ path: 'bands', label: 'Bands', range: [0, 1] }) + this._slider({ path: 'turbulence', label: 'Turbulence', range: [0, 1] }) + this._slider({ path: 'storms', label: 'Storms', range: [0, 1] });
                else {
                    html += this._slider({ path: 'sea', label: SEA_LABEL[fam], range: [0, 1] })
                        + this._slider({ path: 'continents', label: 'Landmass scale', range: [0, 1], ends: ['Few large', 'Many small'] })
                        + this._slider({ path: 'mountains', label: 'Mountains', range: [0, 1] })
                        + this._slider({ path: 'caps', label: 'Polar caps', range: [0, 1] })
                        + (fam === 'wet' ? this._slider({ path: 'lakes', label: 'Lakes & rivers', range: [0, 1] }) : '')
                        + this._slider({ path: 'craters', label: 'Craters', range: [0, 1] });
                    if (r.craters > 0.01) html += this._slider({ path: 'craterSize', label: 'Crater size', range: [0, 1] });
                    if (fam === 'wet' || fam === 'lava') html += this._slider({ path: 'glow', label: fam === 'lava' ? 'Lava glow' : 'City lights', range: [0, 1] });
                }
                html += this._section('Colors') + colorRows.call(this, COLOR_LABELS[fam], TYPE[r.type].colors, true);
            }
            return html;
        },
        choose(path, value) {
            if (path !== 'type') return false;
            this._replace(planetOf(value, this.recipe));
            return true;
        },
        act(act) { shared.call(this, act); },
        reset: r => planetOf(r.type, { seed: r.seed }),
        moves: () => false
    });

    Catalog.ui('star', {
        placeholder: 'Star',
        tabs: [['star', 'Star'], ['body', 'Body']],
        panel(tab) {
            if (tab === 'body') return this._section('Shape') + this._slider({ path: 'size', label: 'Diameter', range: [0.5, 400], step: 0.5, format: 'm' }) + detailRows.call(this, this.recipe.texture !== 'picture') + motionRows.call(this, false);
            return this._section('Look') + this._slider({ path: 'kelvin', label: 'Temperature (K)', range: [2000, 30000], step: 50, format: 'int' })
                + this._slider({ path: 'brightness', label: 'Brightness', range: [0.5, 8], step: 0.1, format: 'x' })
                + this._slider({ path: 'corona', label: 'Corona', range: [0, 1] })
                + this._section('Surface') + pictureRows.call(this)
                + (this.recipe.texture === 'picture' ? '' : this._slider({ path: 'granulation', label: 'Granulation', range: [0, 1] }) + this._slider({ path: 'sunspots', label: 'Sunspots', range: [0, 1] }) + seedRow.call(this));
        },
        act(act) { shared.call(this, act); },
        reset: r => normalizeStar({ seed: r.seed }),
        moves: () => false
    });

    Catalog.ui('moon', {
        placeholder: 'Moon',
        tabs: [['surface', 'Surface'], ['body', 'Body']],
        panel(tab) {
            const r = this.recipe;
            if (tab === 'body') return this._section('Shape') + this._slider({ path: 'size', label: 'Diameter', range: [0.2, 200], step: 0.1, format: 'm' }) + detailRows.call(this, r.texture !== 'picture') + motionRows.call(this, true);
            let html = this._section('Type') + pictureRows.call(this) + this._section('Shape') + seedRow.call(this);
            if (r.texture !== 'picture') {
                html += this._slider({ path: 'sea', label: 'Maria', range: [0, 1] }) + this._slider({ path: 'craters', label: 'Craters', range: [0, 1] })
                    + this._slider({ path: 'craterSize', label: 'Crater size', range: [0, 1] }) + this._slider({ path: 'mountains', label: 'Mountains', range: [0, 1] })
                    + this._section('Colors') + colorRows.call(this, COLOR_LABELS.moon, MOON_COLORS, true);
            }
            return html + glowRows.call(this);
        },
        act(act) { shared.call(this, act); },
        reset: r => normalizeMoon({ seed: r.seed }),
        moves: () => false
    });

    Catalog.ui('asteroid', {
        placeholder: 'Asteroid',
        tabs: [['rock', 'Rock']],
        panel() {
            const r = this.recipe;
            let html = this._section('Shape') + this._slider({ path: 'size', label: 'Size', range: [0.1, 100], step: 0.1, format: 'm' })
                + this._slider({ path: 'count', label: 'Rocks', range: [1, 40], step: 1, format: 'int' });
            if (r.count > 1) html += this._slider({ path: 'spread', label: 'Spread', range: [0.5, 12], step: 0.1, format: 'x' });
            html += this._slider({ path: 'elongation', label: 'Elongation', range: [0, 1] }) + this._slider({ path: 'lumpiness', label: 'Lumpiness', range: [0, 1] }) + this._slider({ path: 'ridges', label: 'Ridges', range: [0, 1] })
                + this._slider({ path: 'craters', label: 'Craters', range: [0, 1] }) + seedRow.call(this)
                + this._section('Look') + this._color('color', 'Rock color', ROCK_COLORS.slice(0, 5)) + this._slider({ path: 'variation', label: 'Color variation', range: [0, 1] })
                + this._select('veins', 'Veins', VEINS) + (r.veins !== 'none' ? this._slider({ path: 'veinAmount', label: 'Vein amount', range: [0, 1] }) : '')
                + this._slider({ path: 'detail', label: 'Detail', range: [1, 5], step: 1, format: 'int' }) + triangles.call(this) + glowRows.call(this, ['#ffffff', '#7dffb0', '#9fd8ff', '#ff8a4a', '#b48cff']);
            return html;
        },
        act(act) { shared.call(this, act); },
        reset: r => normalizeAsteroid({ seed: r.seed, count: r.count > 1 ? 12 : 1, size: r.count > 1 ? 1.5 : 2 }),
        moves: () => false
    });

    Catalog.ui('cloudbank', {
        placeholder: 'Cloud bank',
        tabs: [['cloud', 'Cloud']],
        panel() {
            return this._section('Shape') + this._slider({ path: 'width', label: 'Width', range: [1, 400], step: 0.5, format: 'm' })
                + this._slider({ path: 'height', label: 'Height', range: [0.1, 1] }) + this._slider({ path: 'depth', label: 'Depth', range: [0.2, 1] })
                + this._slider({ path: 'puffiness', label: 'Puffiness', range: [0, 1] }) + this._slider({ path: 'flat', label: 'Flat bottom', range: [0, 1] }) + seedRow.call(this)
                + this._section('Look') + this._color('color', 'Cloud color', ['#ffffff', '#fff2e6', '#eef0f4', '#f8d8c8']) + this._color('shadow', 'Shadow color', ['#9aa6b8', '#7a8494', '#b0a4a8', '#5a6070'])
                + this._slider({ path: 'opacity', label: 'Opacity', range: [0.1, 1] })
                + this._slider({ path: 'detail', label: 'Detail', range: [1000, 12000], step: 500, format: 'int' }) + triangles.call(this) + glowRows.call(this, ['#ffffff', '#ff9ad8', '#9fd8ff', '#b48cff', '#ffd27a']);
        },
        act(act) { shared.call(this, act); },
        reset: r => normalizeCloud({ seed: r.seed }),
        moves: () => false
    });
})(typeof window !== 'undefined' ? window : globalThis);
