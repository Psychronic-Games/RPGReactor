/**
 * RRCharacterSkin - the body's painted skin and the eyes' irises.
 *
 * The skin is a picture in the body's own UV layout (MakeHuman's), each
 * texel painted from where it lies on the average body: its height, its
 * place along the spine or a limb, which way it faces, and how far the lip
 * and eyelid targets move it there. So a tiger's stripes run round its arms,
 * a lizard's belly is pale, and lipstick stays on the lips, on any body.
 * The picture depends on the skin settings only, never on the body's shape.
 *
 * The eyes are MakeHuman's eye picture with the iris recolored from its own
 * light and dark (its fibers kept) and the pupil reshaped.
 */
(function(root) {
    'use strict';

    const Outfit = root.RRCharacterOutfit || (typeof require === 'function' ? require('./CharacterOutfit.js') : null);
    // Body art hook (RRCharacterBodyArt): tattoos, paint, scars and implant lines painted into the skin.
    const BodyArt = () => root.RRCharacterBodyArt || (typeof require === 'function' ? (() => { try { return require('./CharacterBodyArt.js'); } catch (_) { return null; } })() : null);
    // 4096-entry linear -> sRGB LUT: exact to within 0.5/255, avoids 3x Math.pow per skin texel.
    const SRGB_LUT = new Uint8Array(4097);
    for (let i = 0; i <= 4096; i++) {
        const c = i / 4096;
        SRGB_LUT[i] = Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255);
    }
    const toByte = c => c <= 0 ? 0 : c >= 1 ? 255 : SRGB_LUT[(c * 4096 + 0.5) | 0];
    // 4097-entry pow(x, 2.2) LUT for photo-detail brightness over [0.2, 2.2]: avoids ~700k Math.pow calls per 1024 skin paint.
    const PHOTO_POW_LUT = new Float32Array(4097);
    for (let i = 0; i <= 4096; i++) PHOTO_POW_LUT[i] = Math.pow(0.2 + i / 2048, 2.2);
    const srgb = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const fract = x => x - Math.floor(x);
    const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

    function hash3(x, y, z) { return fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453); }
    /**
     * hash3 at a whole-numbered lattice point, remembered: neighbouring texels read the same corners and cells over and
     * over (the sine was the largest single cost of a skin). A slot is used only for the very same point, so every
     * value is the one hash3 gives.
     */
    const LATTICE = 1 << 15, latticeKeys = new Float64Array(LATTICE * 3).fill(NaN), latticeValues = new Float64Array(LATTICE);
    function lattice(x, y, z) {
        const i = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & (LATTICE - 1), k = i * 3;
        if (latticeKeys[k] === x && latticeKeys[k + 1] === y && latticeKeys[k + 2] === z) return latticeValues[i];
        const h = hash3(x, y, z);
        latticeKeys[k] = x; latticeKeys[k + 1] = y; latticeKeys[k + 2] = z; latticeValues[i] = h;
        return h;
    }
    function noise3(x, y, z) {
        const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
        const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
        let out = 0;
        for (let k = 0; k < 8; k++) {
            const dx = k & 1, dy = (k >> 1) & 1, dz = (k >> 2) & 1;
            out += lattice(ix + dx, iy + dy, iz + dz) * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
        }
        return out;
    }
    /** Distance to the nearest and second nearest cell point (cells of `size` meters). */
    function cells(x, y, z, size) {
        x /= size; y /= size; z /= size;
        const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
        let d1 = 9, d2 = 9;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
            const cx = ix + i + lattice(ix + i, iy + j, iz + k), cy = iy + j + lattice(iy + j, iz + k, ix + i), cz = iz + k + lattice(iz + k, ix + i, iy + j);
            const d = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
            if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
        return [Math.sqrt(d1), Math.sqrt(d2)];
    }
    /** The nearest cell's seed (in cell units) and the point's own, for patterns shaded from the seed. */
    function cellSeed(x, y, z, size) {
        x /= size; y /= size; z /= size;
        const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
        let d1 = 9, d2 = 9, c = null;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
            const cx = ix + i + lattice(ix + i, iy + j, iz + k), cy = iy + j + lattice(iy + j, iz + k, ix + i), cz = iz + k + lattice(iz + k, ix + i, iy + j);
            const d = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
            if (d < d1) { d2 = d1; d1 = d; c = [cx, cy, cz]; } else if (d < d2) d2 = d;
        }
        return { c, p: [x, y, z], d1: Math.sqrt(d1), d2: Math.sqrt(d2) };
    }

    const PATTERNS = [['none', 'None'], ['freckles', 'Freckles'], ['scales', 'Scales'], ['stripes', 'Stripes'], ['spots', 'Spots'], ['fur', 'Fur'], ['feathers', 'Feathers'], ['decay', 'Decay'], ['panels', 'Panels'], ['chitin', 'Chitin plates'], ['tribal', 'Tribal marks'], ['vitiligo', 'Patches'], ['moles', 'Moles'], ['scars', 'Scars'], ['veins', 'Veins'], ['stone', 'Stone'], ['marble', 'Marble'], ['lava', 'Lava cracks']];
    /**
     * Fantasy skins: a skin color and the pattern that belongs with it, set together (the builder's Fantasy skin). Plain
     * markings on any skin (freckles, moles, scars) are the Markings list's, each with its own color (`PATTERN_DEFAULTS`).
     */
    const LOOKS = [
        { id: 'stone', label: 'Stone', skin: '#84827a', settings: { type: 'stone', color: '#353b3a', scale: 1.2 } },
        { id: 'marble', label: 'Marble', skin: '#e0e2dd', settings: { type: 'marble', color: '#52616e', amount: 0.8 } },
        { id: 'lava', label: 'Volcanic', skin: '#292327', settings: { type: 'lava', color: '#ed682a', amount: 1 } },
        { id: 'frost', label: 'Frost', skin: '#8abacc', settings: { type: 'veins', color: '#e7f5fa', amount: 0.85 } },
        { id: 'moss', label: 'Moss', skin: '#65744b', settings: { type: 'stone', color: '#aeb97a', amount: 0.6, scale: 0.6 } }
    ];
    /** Each marking's own color and strength, taken when it is chosen and its color is still a marking's default. */
    const PATTERN_DEFAULTS = {
        freckles: { color: '#8e5032', amount: 0.7 }, moles: { color: '#4b2c24', amount: 0.8 }, scars: { color: '#dfb6aa', amount: 0.7 },
        stone: { color: '#353b3a', scale: 1.2 }, marble: { color: '#52616e', amount: 0.8 }, lava: { color: '#ed682a', amount: 1 }, veins: { color: '#3d4f7a', amount: 0.6 }
    };
    /** The fantasy skin a recipe wears (its skin color and marking as the look sets them), or ''. */
    function lookOf(recipe) {
        const p = (recipe && recipe.skinPattern) || {}, skin = String((recipe && recipe.skin) || '').toLowerCase();
        const look = LOOKS.find(l => l.skin === skin && l.settings.type === p.type && l.settings.color === String(p.color || '').toLowerCase());
        return look ? look.id : '';
    }

    const DEFAULT_SKIN = Object.freeze({ type: 'none', color: '#5a4030', belly: '', amount: 1, scale: 1, lips: '', nose: '', blush: 0, eyeshadow: '', shadowAmount: 0.7 });

    function normalizeSkin(input) {
        const s = Object.assign({}, DEFAULT_SKIN, input || {});
        if (!PATTERNS.some(p => p[0] === s.type)) s.type = 'none';
        for (const k of ['color', 'belly', 'lips', 'nose', 'eyeshadow']) if (s[k] && !/^#[0-9a-f]{6}$/i.test(s[k])) s[k] = '';
        s.amount = Math.max(0, Math.min(1, +s.amount || 0));
        s.scale = Math.max(0.3, Math.min(3, +s.scale || 1));
        s.blush = Math.max(0, Math.min(1, +s.blush || 0));
        s.shadowAmount = Math.max(0, Math.min(1, +(s.shadowAmount ?? 0.7)));
        return s;
    }

    const FINISHES = [
        { id: 'natural', label: 'Natural' },
        { id: 'matte', label: 'Matte', roughness: 0.88, specular: 0.22, sheen: 0.18, coat: 0 },
        { id: 'satin', label: 'Satin', roughness: 0.43, specular: 0.48, sheen: 0.18, coat: 0.12, coatRoughness: 0.35 },
        { id: 'oily', label: 'Oily', roughness: 0.30, specular: 0.62, sheen: 0.08, coat: 0.45, coatRoughness: 0.18 },
        { id: 'wet', label: 'Wet', roughness: 0.23, specular: 0.65, sheen: 0.04, coat: 1, coatRoughness: 0.07 }
    ];
    const SURFACE_TEXTURES = [['natural', 'Natural'], ['smooth', 'Smooth'], ['fine', 'Fine pores'], ['pores', 'Pronounced pores'], ['weathered', 'Weathered']];
    function normalizeSurface(input) {
        const s = input || {}, number = (v, fallback, min, max) => typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
        return { finish: FINISHES.some(f => f.id === s.finish) ? s.finish : 'natural',
            texture: SURFACE_TEXTURES.some(t => t[0] === s.texture) ? s.texture : 'natural',
            strength: number(s.strength, 1, 0, 1), detail: number(s.detail, 1, 0, 3), scale: number(s.scale, 1, 0.5, 2) };
    }

    const surfacePictures = new Map();
    /** Small deterministic, seamless normal tiles; no body-size texture repaint. */
    function surfaceTexture(style) {
        if (surfacePictures.has(style)) return surfacePictures.get(style);
        const size = 256, h = new Float32Array(size * size), data = new Uint8Array(size * size * 4);
        let seed = 917;
        const rand = () => { seed = Math.imul(seed, 1664525) + 1013904223 | 0; return (seed >>> 0) / 4294967296; };
        const at = (x, y) => ((y + size) % size) * size + (x + size) % size;
        if (style !== 'smooth') {
            const count = style === 'fine' || style === 'natural' ? 1500 : 700;
            for (let i = 0; i < count; i++) {
                const cx = rand() * size, cy = rand() * size, radius = (style === 'fine' || style === 'natural' ? 0.8 : 1.3) + rand() * 1.4, depth = 0.25 + rand() * 0.25;
                for (let y = Math.floor(cy - radius); y <= cy + radius; y++) for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
                    const d = Math.hypot(x - cx, y - cy) / radius;
                    if (d < 1) h[at(x, y)] -= depth * (1 - d * d) ** 2;
                }
            }
            if (style === 'weathered') for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                const a = 2 * Math.PI * x / size, b = 2 * Math.PI * y / size;
                h[at(x, y)] += 0.09 * Math.sin(a * 19 + 0.7 * Math.sin(b * 7)) + 0.06 * Math.sin(b * 23 + 0.8 * Math.sin(a * 5));
            }
        }
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const dx = h[at(x + 1, y)] - h[at(x - 1, y)], dy = h[at(x, y + 1)] - h[at(x, y - 1)], length = Math.hypot(dx, dy, 1), o = at(x, y) * 4;
            data[o] = Math.round(127.5 - dx / length * 127.5); data[o + 1] = Math.round(127.5 - dy / length * 127.5);
            data[o + 2] = Math.round(127.5 + 127.5 / length); data[o + 3] = 255;
        }
        const picture = { name: 'skin-surface-' + style + '.png', width: size, height: size, data, repeat: true };
        surfacePictures.set(style, picture);
        return picture;
    }

    /** Apply to exposed skin and its overlays after fitting; clothing keeps its own materials. */
    function applySurface(parts, input, textures) {
        const s = normalizeSurface(input), finish = FINISHES.find(f => f.id === s.finish);
        const detail = s.texture !== 'natural' || s.detail !== 1 || s.scale !== 1;
        for (const p of parts) {
            if (p.kind !== 'skin') continue;
            if (finish.id !== 'natural') {
                const mix = (a, b) => a + (b - a) * s.strength;
                p.skinFinish = { roughness: mix(Math.max(0.52, p.roughness ?? 0.62), finish.roughness),
                    specularIntensity: mix(0.4, finish.specular), sheen: mix(0.3, finish.sheen),
                    clearcoat: finish.coat * s.strength, clearcoatRoughness: finish.coatRoughness ?? 0.4 };
                p.roughness = p.skinFinish.roughness;
                p.wet = finish.id === 'wet' || finish.id === 'oily';
            }
            // Preserve authored scales, scars and lip/areola relief. The pore
            // controls replace the ordinary skin's microdetail only.
            if (!detail || !p.uvs || p.decal || (p.normalTexture && p.normalTexture !== 'face-detail.png')) continue;
            const picture = surfaceTexture(s.texture);
            textures[picture.name] = picture;
            p.normalTexture = picture.name; p.normalTexCoord = 1;
            p.normalScale = s.texture === 'smooth' ? 0 : s.detail * (s.texture === 'pores' ? 0.5 : s.texture === 'weathered' ? 0.65 : 0.18);
            p.uvs1 = Float32Array.from(p.uvs, v => v * 80 / s.scale);
        }
    }

    /** Per pack vertex, how much a set of targets moves it, 0..1 (lips, eyelids). */
    function regionOf(pack, names) {
        const out = new Float32Array(pack.vertexCount);
        let max = 0;
        for (const name of names) {
            const t = pack.targets.get(name);
            if (!t) continue;
            for (let i = 0; i < t.index.length; i++) {
                const m = Math.hypot(t.delta[i * 3], t.delta[i * 3 + 1], t.delta[i * 3 + 2]) * t.scale;
                out[t.index[i]] = Math.max(out[t.index[i]], m);
                max = Math.max(max, m);
            }
        }
        if (max > 0) for (let v = 0; v < out.length; v++) out[v] /= max;
        return out;
    }

    /**
     * The lips' field filled in toward the mouth: the lip targets move the
     * lips' outer faces, not the inner roll where the lips meet, which would
     * otherwise show as a pale band of skin. Skin within a few millimeters of
     * a lip that faces up, down or back (into the mouth's slot, not out onto
     * the face) takes the lip's value.
     */
    function innerLips(pack, lips, R, N) {
        const on = [...new Set(pack.body.source)], core = on.filter(v => lips[v] > 0.45);
        if (!core.length) return lips;
        const U = regionOf(pack, ['shape/upperLip-incr']), upper = core.filter(v => U[v] > 0.3), lower = core.filter(v => !(U[v] > 0.3));
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const v of core) { x0 = Math.min(x0, R[v * 3]); x1 = Math.max(x1, R[v * 3]); y0 = Math.min(y0, R[v * 3 + 1]); y1 = Math.max(y1, R[v * 3 + 1]); }
        const out = Float32Array.from(lips), reach = 0.004;
        for (const v of on) {
            const x = R[v * 3], y = R[v * 3 + 1], z = R[v * 3 + 2];
            if (lips[v] > 0.6 || x < x0 - 0.008 || x > x1 + 0.008 || y < y0 - 0.002 || y > y1 + 0.002 || N[v * 3 + 2] > 0.75) continue;
            // Only between the lips (near both of them), never round their outer edge onto the face.
            const near = list => { let m = Infinity; for (const u of list) m = Math.min(m, Math.hypot(R[u * 3] - x, R[u * 3 + 1] - y, R[u * 3 + 2] - z)); return m; };
            const d = Math.min(near(upper), near(lower));
            if (d < reach && Math.max(near(upper), near(lower)) < 0.006) out[v] = Math.max(out[v], 0.75 * (1 - d / reach) + 0.25);
        }
        // How much of each vertex's value is the filled-in inner roll (in the upper lip's shade).
        out.inner = new Float32Array(out.length);
        for (let v = 0; v < out.length; v++) out.inner[v] = Math.max(0, out[v] - lips[v]);
        return out;
    }

    /**
     * Where the lips meet, 0..1: each lip's skin within a few millimeters of
     * the other lip (the mouth's line, where a closed mouth shows dark).
     */
    function lipSeam(pack) {
        const U = regionOf(pack, ['shape/upperLip-incr']), L = regionOf(pack, ['shape/lowerLip-incr']), P = pack.positions;
        const up = [], low = [], out = new Float32Array(pack.vertexCount);
        for (const v of new Set(pack.body.source)) { if (U[v] > 0.05) up.push(v); else if (L[v] > 0.05) low.push(v); }
        const near = (a, list) => { let m = Infinity; for (const b of list) m = Math.min(m, Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2])); return m; };
        for (const v of up) out[v] = 1 - smooth(0.0012, 0.0034, near(v, low));
        for (const v of low) out[v] = 1 - smooth(0.0012, 0.0034, near(v, up));
        return out;
    }

    function fields(pack) {
        if (pack._skinFields) return pack._skinFields;
        const an = Outfit.anatomy(pack);
        const Body = root.RRHumanBody || require('./HumanBody.js');
        const normals = Body.vertexNormals(pack, an.rest);
        const lips = innerLips(pack, regionOf(pack, ['shape/upperLip-incr', 'shape/lowerLip-incr']), an.rest, normals);
        const lids = regionOf(pack, ['shape/eyeOpen-incr', 'shape/eyeFold-incr']);
        const cheeks = regionOf(pack, ['shape/cheeks-incr']);
        const nose = regionOf(pack, ['shape/noseVolume-incr', 'shape/noseDepth-incr']);
        const bags = regionOf(pack, ['shape/eyeBags-incr']);
        const seam = lipSeam(pack);
        // The tip and the nostrils alone (the nose pad of a muzzle), not the bridge.
        const noseTip = regionOf(pack, ['shape/noseTip-incr', 'shape/nostrils-incr']);
        // The outer ear alone: the ear-size target also moves the cheek in front of the ear.
        const ears = Body.earMask ? Body.earMask(pack) : regionOf(pack, ['shape/earSize-incr']);
        const jaw = regionOf(pack, ['shape/jaw-incr', 'shape/chin-incr', 'shape/chinWidth-incr', 'shape/doubleChin-incr']);
        return (pack._skinFields = { an, normals, lips, innerLip: lips.inner, lids, bags, seam, cheeks, nose, noseTip, ears, jaw, marks: faceMarks(pack, an.rest, lips, noseTip) });
    }

    /**
     * Where a face's lines fall, on the average body (one side; the other is
     * its mirror): the eye's center and outer corner, the nose's wing, the
     * mouth's corner, the brow line.
     */
    function faceMarks(pack, R, lips, noseTip) {
        const mean = list => [0, 1, 2].map(k => list.reduce((a, v) => a + R[v * 3 + k], 0) / Math.max(1, list.length));
        const eyeIds = [...new Set(pack.eyes.refs)].filter(v => R[v * 3] > 0), eye = mean(eyeIds);
        let eyeR = 0;
        for (const v of eyeIds) eyeR = Math.max(eyeR, Math.abs(R[v * 3] - eye[0]));
        const on = [...new Set(pack.body.source)];
        const lipIds = on.filter(v => lips[v] > 0.3 && R[v * 3] >= 0), mouth = mean(lipIds);
        let corner = 0;
        for (const v of lipIds) corner = Math.max(corner, R[v * 3]);
        const tipIds = on.filter(v => noseTip[v] > 0.3 && R[v * 3] >= 0), tip = mean(tipIds);
        let wing = 0;
        for (const v of tipIds) wing = Math.max(wing, R[v * 3]);
        return { eye, eyeR, mouth, corner, tip, wing };
    }

    /**
     * How deep an aged face's lines lie at a place (0..1, darkening): the
     * forehead's level lines, crow's feet fanning from the eye's outer
     * corner, a line under the eye, the folds from the nose's wing to the
     * mouth's corner and on down toward the jaw, and rings round the neck.
     * `a` is the age's strength (0 young .. 1 very old).
     */
    function wrinkles(M, p, a) {
        const [x0, y, z] = p.rest, x = Math.abs(x0), n = p.n;
        if (p.fam !== 0 || a <= 0) return 0;
        const line = (d, w) => Math.max(0, 1 - Math.abs(d) / w);
        const e = M.eye, R = M.eyeR;
        let d = 0;
        if (p.s > 4.6 && n[2] > 0.35) {
            // The forehead: level lines, gently waved, from above the brows to below the hairline.
            const up = y - e[1];
            if (up > R * 2.4 && up < R * 5 && x < e[0] + R * 1.4) {
                const t = up / (R * 0.75) + 0.25 * Math.sin(x * 70);
                d = Math.max(d, line(t - Math.round(t), 0.13) * smooth(R * 2.4, R * 3, up) * (1 - smooth(R * 4.2, R * 5, up)) * (1 - smooth(e[0], e[0] + R * 1.4, x)) * smooth(0.25, 0.75, a));
            }
            // Between the brows: two short upright lines.
            if (up > R * 1.4 && up < R * 2.6) d = Math.max(d, line(x - R * 0.55, R * 0.1) * smooth(0.5, 0.9, a) * 0.8);
        }
        if (p.s > 4.4) {
            // Crow's feet: rays out from the eye's outer corner.
            const cx = e[0] + R * 1.05, dx = x - cx, dy = y - (e[1] - R * 0.1), r = Math.hypot(dx, dy);
            if (dx > -R * 0.15 && r > R * 0.2 && r < R * 1.3 && n[0] * Math.sign(x0 || 1) > 0.1) {
                const ang = Math.atan2(dy, Math.max(1e-5, dx));
                d = Math.max(d, line(Math.sin(ang * 4.5), 0.25) * (1 - smooth(R * 0.7, R * 1.3, r)) * smooth(0.15, 0.6, a));
            }
            // Under the eye: an arc below the lower lid.
            const ux = (x - e[0]) / (R * 1.25), uy = (y - (e[1] - R * 1.05)) / R;
            if (Math.abs(ux) < 1 && n[2] > 0.2) d = Math.max(d, line(uy - 0.3 * ux * ux, 0.12) * (1 - ux * ux) * smooth(0.3, 0.8, a) * 0.8);
            // From the nose's wing round the mouth's corner, and on down toward the jaw.
            const top = [M.wing + R * 0.15, M.tip[1] - R * 0.2], low = [M.corner + R * 0.25, M.mouth[1] - R * 0.15], jaw = [M.corner + R * 0.1, M.mouth[1] - R * 1.7];
            if (n[2] > 0.25 && y < top[1] + R * 0.2 && y > jaw[1]) {
                const fold = (P, Q, w) => {
                    const t = Math.max(0, Math.min(1, (y - P[1]) / (Q[1] - P[1])));
                    const xs = P[0] + (Q[0] - P[0]) * t + Math.sin(t * Math.PI) * R * 0.25;
                    return y <= Math.max(P[1], Q[1]) && y >= Math.min(P[1], Q[1]) ? line(x - xs, w) : 0;
                };
                d = Math.max(d, fold(top, low, R * 0.16) * smooth(0.05, 0.5, a), fold(low, jaw, R * 0.13) * smooth(0.45, 0.9, a) * 0.8);
            }
        }
        // The neck: soft rings in front.
        if (p.s > 4.0 && p.s < 4.4 && n[2] > 0.3) {
            const t = y / 0.012;
            d = Math.max(d, line(t - Math.round(t), 0.12) * smooth(0.4, 0.9, a) * 0.7 * (1 - smooth(0.04, 0.07, x)));
        }
        return d;
    }

    /**
     * How densely a facial hair style grows at each vertex of the average
     * body, 0..1: the style's own zone (RRCharacterHair's), full well inside
     * it and fading over a couple of centimeters at its edge.
     */
    function beardField(pack, style) {
        pack._beardFields = pack._beardFields || new Map();
        if (pack._beardFields.has(style)) return pack._beardFields.get(style);
        // The hair module is loaded after this one (in the editor page and the skin painter alike).
        const Hair = root.RRCharacterHair;
        const Body = root.RRHumanBody || require('./HumanBody.js');
        if (!Hair || !Hair._internal) return null;
        const built = pack._averageBuilt || (pack._averageBuilt = Body.build(pack, Body.DEFAULT_RECIPE));
        const H = Hair._internal.measure(pack, built), field = Hair._internal.facialField(H, style, false);
        const f = new Float32Array(pack.vertexCount * 3);
        for (const v of H.headVerts) f[v * 3] = smooth(-2.5, 6, field(v));
        const eased = Body.relax(pack, f, 3), out = new Float32Array(pack.vertexCount);
        for (let v = 0; v < pack.vertexCount; v++) out[v] = Math.min(1, eased[v * 3]);
        pack._beardFields.set(style, out);
        return out;
    }

    /**
     * Where a hair style covers the scalp, per vertex of the average body
     * (0..1, softened over a few millimeters at the hairline), from the
     * style's own layers: the union of their zones, so a mohawk paints its
     * strip and an undercut its top. `amount`: how much a thin crop colors
     * the scalp (a buzz cut lets skin show through).
     */
    function scalpZone(pack, style, recede) {
        pack._scalpZones = pack._scalpZones || new Map();
        const key = style + '|' + recede;
        if (pack._scalpZones.has(key)) return pack._scalpZones.get(key);
        const Hair = root.RRCharacterHair, Body = root.RRHumanBody || require('./HumanBody.js');
        if (!Hair || !Hair._internal || !Hair._internal.styleLayers) return null;
        const built = pack._averageBuilt || (pack._averageBuilt = Body.build(pack, Body.DEFAULT_RECIPE));
        const I = Hair._internal, H = I.measure(pack, built), hair = Hair.normalizeHair({ style, hairline: recede });
        const layers = I.styleLayers(H, hair);
        if (!layers.length) return null;
        let thick = 0;
        for (const l of layers) if (l.type === 'cap') thick = Math.max(thick, l.thickness / H.scale);
        const fields = layers.map(l => I.scalpField(H, hair, l.zone || null, true));
        const f = new Float32Array(pack.vertexCount * 3);
        for (const v of H.headVerts) { let best = -Infinity; for (const fn of fields) best = Math.max(best, fn(v)); f[v * 3] = smooth(-3.5, 3, best); }
        const eased = Body.relax(pack, f, 2), field = new Float32Array(pack.vertexCount);
        for (let v = 0; v < pack.vertexCount; v++) field[v] = Math.min(1, eased[v * 3]);
        const zone = { field, amount: thick > 0 ? Math.min(1, 0.3 + thick / 0.008) : 1 };
        if (pack._scalpZones.size > 12) pack._scalpZones.clear();
        pack._scalpZones.set(key, zone);
        return zone;
    }

    /** An age in years as the step its skin is painted at: none below 35, then each five years. */
    function ageStep(years) {
        return years < 35 ? 0 : Math.min(90, Math.round(years / 5) * 5);
    }

    /**
     * Where body hair grows, region by region, each 0..1. A pattern is a set
     * of region values (the ones people and furred species show); every
     * region stays its own slider.
     */
    const HAIR_REGIONS = [['face', 'Face'], ['neck', 'Neck'], ['chest', 'Chest'], ['belly', 'Belly'], ['back', 'Back'], ['shoulders', 'Shoulders'],
        ['upperArms', 'Upper arms'], ['forearms', 'Forearms'], ['hands', 'Hands'], ['armpits', 'Armpits'], ['pubic', 'Pubic'], ['buttocks', 'Buttocks'],
        ['thighs', 'Thighs'], ['shins', 'Lower legs'], ['feet', 'Feet']];
    const zero = Object.fromEntries(HAIR_REGIONS.map(r => [r[0], 0]));
    const HAIR_PRESETS = {
        none: zero,
        light: Object.assign({}, zero, { armpits: 0.8, pubic: 0.8, forearms: 0.25, shins: 0.35, thighs: 0.1 }),
        natural: Object.assign({}, zero, { chest: 0.7, belly: 0.65, pubic: 1, armpits: 1, upperArms: 0.3, forearms: 0.8, hands: 0.35, thighs: 0.55, shins: 0.85, feet: 0.45, buttocks: 0.25, back: 0.05, shoulders: 0.05 }),
        hairy: Object.assign({}, zero, { chest: 1, belly: 0.95, pubic: 1, armpits: 1, upperArms: 0.7, forearms: 1, hands: 0.6, thighs: 0.9, shins: 1, feet: 0.7, buttocks: 0.7, back: 0.85, shoulders: 0.8, neck: 0.35 }),
        furry: Object.assign(Object.fromEntries(HAIR_REGIONS.map(r => [r[0], 1])), { face: 0 }),
        // A woman's: fine hair on the forearms and lower legs, the armpits and groin; none on the chest or back.
        naturalFemale: Object.assign({}, zero, { pubic: 1, armpits: 0.9, forearms: 0.2, shins: 0.35, thighs: 0.05, feet: 0.08 }),
        lightFemale: Object.assign({}, zero, { pubic: 0.6, armpits: 0.4, forearms: 0.15, shins: 0.2 }),
        werewolf: Object.fromEntries(HAIR_REGIONS.map(r => [r[0], 1]))
    };
    const BODY_HAIR_PATTERNS = [['none', 'None'], ['light', 'Light'], ['natural', 'Natural'], ['hairy', 'Very hairy'], ['furry', 'Furry body'], ['werewolf', 'Werewolf'], ['custom', 'Custom']];
    const DEFAULT_BODY_HAIR = Object.freeze({ amount: 0, pattern: 'natural', regions: HAIR_PRESETS.natural, color: '', fur: 0, length: 1 });

    function normalizeBodyHair(input) {
        const i = input || {};
        const h = Object.assign({}, DEFAULT_BODY_HAIR, i);
        h.amount = Math.max(0, Math.min(1, +h.amount || 0));
        h.fur = Math.max(0, Math.min(1, +h.fur || 0));
        h.length = Math.max(0.3, Math.min(3, +h.length || 1));
        // Older recipes named 'full', 'arms' and 'back'.
        h.pattern = { full: 'furry', arms: 'light', back: 'hairy' }[h.pattern] || h.pattern;
        if (!BODY_HAIR_PATTERNS.some(p => p[0] === h.pattern)) h.pattern = 'natural';
        const preset = HAIR_PRESETS[h.pattern] || HAIR_PRESETS.natural;
        h.regions = {};
        for (const [key] of HAIR_REGIONS) h.regions[key] = Math.max(0, Math.min(1, +((i.regions && i.regions[key]) ?? preset[key]) || 0));
        if (h.color && !/^#[0-9a-f]{6}$/i.test(h.color)) h.color = '';
        return h;
    }

    /**
     * How thickly body hair grows at a place (0..1): each region's mask on
     * the average body (by chain, place along it, facing) times its value.
     * The palms, the soles, the lips, the lids and the nose tip grow none.
     */
    function hairDensity(regions, p) {
        const R = regions, s = p.s, n = p.n;
        // Each region is a band along its chain; neighbors cross at a shared edge with eased halves, so their
        // shares add to one and equal settings make an even coat without a seam.
        const band = (lo, hi, w = 0.12) => (lo === -Infinity ? 1 : smooth(lo - w, lo + w, s)) * (hi === Infinity ? 1 : 1 - smooth(hi - w, hi + w, s));
        // Below full, a region keeps the shape hair grows in there (a line down the belly, the middle of the
        // chest); toward full it spreads over the whole band.
        const grow = (key, shape) => { const v = R[key] || 0; return v * (shape + (1 - shape) * smooth(0.55, 1, v)); };
        if (p.fam === 0) {
            if (s > 4.35) {
                // The face and head: not on the lips, the lids, the nose's tip; thinner toward the eyes.
                const open = Math.max(smooth(0.06, 0.22, p.lips || 0), smooth(0.04, 0.18, p.lids || 0), smooth(0.2, 0.5, p.nose || 0));
                const face = (R.face || 0) * (1 - open) * (0.55 + 0.45 * smooth(0.2, 0.9, Math.abs(Math.sin(p.ang))));
                // Under the jaw and behind, the neck's hair carries on up.
                const neck = (R.neck || 0) * (1 - smooth(4.35, 4.6, s)) * (0.5 + 0.5 * smooth(0.3, -0.3, Math.cos(p.ang)));
                return Math.min(1, face + neck);
            }
            const c = Math.cos(p.ang), front = smooth(-0.3, 0.3, c), back = 1 - front, x = Math.abs(p.rest[0]);
            const chest = Math.max(smooth(0.2, 0.6, c) * (1 - smooth(0.11, 0.17, x)), (1 - smooth(0.02, 0.045, x)) * smooth(0.3, 0.6, c));
            const belly = Math.max(smooth(0.3, 0.6, c) * (1 - smooth(0.07, 0.14, x)) * smooth(0.4, 0.9, s), (1 - smooth(0.012, 0.03, x)) * smooth(0.3, 0.6, c));
            const pubic = Math.max(smooth(0.2, 0.55, c) * (1 - smooth(0.08, 0.13, x)), smooth(0.2, -0.2, s) * (1 - smooth(0.02, 0.05, x)));
            let d = 0;
            d += grow('pubic', pubic) * band(-Infinity, 0.5) * front;
            d += grow('buttocks', 1) * band(-Infinity, 0.5) * back;
            d += grow('belly', belly) * band(0.5, 2.25) * front;
            d += grow('chest', chest) * band(2.25, 3.75) * front;
            d += grow('back', 1) * band(0.5, 3.75) * back;
            d += grow('shoulders', smooth(0.08, 0.14, x) + 0.8 * back) * band(3.75, 3.95, 0.08);
            d += grow('neck', 0.5 + 0.5 * back) * band(3.95, Infinity, 0.08);
            return Math.min(1, d);
        }
        if (p.fam === 1 || p.fam === 2) {
            const top = smooth(-0.3, 0.5, n[1]);
            let d = grow('shoulders', smooth(0, 0.5, n[1])) * band(-Infinity, 0.95) + grow('upperArms', 0.55 + 0.45 * top) * band(0.95, 1.95) + grow('forearms', 0.45 + 0.55 * top) * band(1.95, 3.0, 0.08);
            // The backs of the hands and fingers; never the palms.
            d += (R.hands || 0) * band(3.0, Infinity, 0.08) * smooth(-0.15, 0.3, n[1]);
            // The armpits: a patch of their own over the top of the arm's inside.
            d = Math.max(d, (R.armpits || 0) * smooth(0.5, 0.75, s) * (1 - smooth(1.05, 1.3, s)) * smooth(0.1, 0.5, -n[1]));
            return Math.min(1, d);
        }
        // Legs: thigh, shin, the tops of the feet and toes; never the soles.
        let d = grow('thighs', 0.6 + 0.4 * smooth(-0.3, 0.6, Math.abs(n[0]) + n[2])) * band(-Infinity, 1.0) + grow('shins', 1) * band(1.0, 2.0, 0.08);
        d += (R.feet || 0) * band(2.0, Infinity, 0.08) * smooth(-0.1, 0.35, n[1]);
        return Math.min(1, d);
    }

    /**
     * How much the skin under body hair takes the hair's color at a place of
     * density `here` (0..1, the regions' field): fully under fur, toward it
     * under thick hair. What the skin painter lays on, without its streaks.
     */
    function hairCover(bh, here) {
        const fur = bh.fur > 0.05 ? Math.min(1, here * Math.max(bh.amount, bh.fur)) * Math.min(1, bh.fur * 1.4) * 0.95 : 0;
        const dens = here * bh.amount, hair = bh.amount > 0.01 && dens > 0.05 ? smooth(0.05, 1, dens) * 0.45 : 0;
        return 1 - (1 - fur) * (1 - hair);
    }

    /**
     * Body hair density at every body vertex (0..1, before the amount), the
     * regions' bands relaxed over the mesh so the chains' joins (hip, shoulder,
     * wrist) blend. The skin's tint and the strands both read it, so they agree.
     */
    function hairField(pack, regions) {
        const key = JSON.stringify(regions);
        pack._hairFields = pack._hairFields || new Map();
        if (pack._hairFields.has(key)) return pack._hairFields.get(key);
        const Body = root.RRHumanBody || require('./HumanBody.js');
        const F = fields(pack), an = F.an, R = an.rest, N = F.normals;
        const famOf = v => { let best = 0; for (let fi = 1; fi < 5; fi++) if (an.member[v * 5 + fi] > an.member[v * 5 + best]) best = fi; return best; };
        let a = new Float32Array(pack.vertexCount);
        const verts = [...new Set(pack.body.source)];
        const p = { rest: [0, 0, 0], n: [0, 0, 0], s: 0, ang: 0, fam: 0, lips: 0, lids: 0, nose: 0 };
        for (const v of verts) {
            const fam = famOf(v);
            p.fam = fam; p.s = an.s[v * 5 + fam]; p.ang = an.angle[v * 5 + fam];
            for (let k = 0; k < 3; k++) { p.rest[k] = R[v * 3 + k]; p.n[k] = N[v * 3 + k]; }
            p.lips = F.lips[v]; p.lids = F.lids[v]; p.nose = F.nose[v];
            a[v] = hairDensity(regions, p);
        }
        const { offsets, flat } = Body.neighbors(pack);
        let b = new Float32Array(a.length);
        for (let pass = 0; pass < 4; pass++) {
            for (const v of verts) {
                const s0 = offsets[v], e = offsets[v + 1];
                let sum = 0;
                for (let i = s0; i < e; i++) sum += a[flat[i]];
                b[v] = e > s0 ? 0.5 * a[v] + 0.5 * sum / (e - s0) : a[v];
            }
            [a, b] = [b, a];
        }
        if (pack._hairFields.size > 6) pack._hairFields.clear();
        pack._hairFields.set(key, a);
        return a;
    }

    /**
     * Hair strands: short tapered lines grown from roots scattered through 3D
     * cells, each laid along the way hair grows at its root (down the limbs,
     * down and in on the chest, out over the face), so they read as hair
     * whatever the picture's layout. Returns how much of a texel at `p` is
     * covered (0..1). `texel` is the texel's size in meters: a strand finer
     * than it is drawn a texel wide and fainter, so it neither vanishes nor
     * swells.
     */
    function strandCover(p, density, length, texel, cells) {
        if (density <= 0.01) return 0;
        const [x, y, z] = p.rest, n = p.n;
        const cell = length * 0.8, inv = 1 / cell;
        const ix = Math.floor(x * inv), iy = Math.floor(y * inv), iz = Math.floor(z * inv);
        const real = 0.0004 + length * 0.006, width = Math.max(real, texel * 0.55), ink = Math.min(1, real / width * 2.6);
        const per = Math.max(1, Math.round(2 + density * 9));
        // Which way the hair lies: mostly down, out to the sides on the limbs and face.
        let flow = [0, -1, 0];
        if (p.fam === 1 || p.fam === 2) flow = [Math.sign(x) * 0.6, -0.8, 0];
        else if (p.fam === 0 && p.s > 4.3) flow = [Math.sign(x) * 0.7, -0.7, 0];
        else if (p.fam === 0 && p.s > 2.2) flow = [-Math.sign(x) * 0.35, -0.95, 0];
        let cover = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
            const cx = ix + a, cy = iy + b, cz = iz + c;
            const key = cx + ',' + cy + ',' + cz + ',' + per;
            // Each cell's roots, lengths and scatter, worked out once per picture.
            let roots = cells && cells.get(key);
            if (!roots) {
                roots = [];
                for (let k = 0; k < per; k++) {
                    roots.push({
                        on: hash3(cx * 7.1 + k * 13.3, cy * 3.7 - k, cz * 5.3 + k * 2.9),
                        r: [(cx + hash3(cx, cy + k, cz)) * cell, (cy + hash3(cy, cz + k, cx)) * cell, (cz + hash3(cz, cx + k, cy)) * cell],
                        j: [(hash3(cx + k, cy, cz * 2) - 0.5) * 0.7, (hash3(cx, cy * 2 + k, cz) - 0.5) * 0.7],
                        L: length * (0.6 + 0.6 * hash3(cz + k, cx, cy))
                    });
                }
                if (cells) cells.set(key, roots);
            }
            for (const root of roots) {
                if (root.on > density * 1.05) continue;
                const w0 = x - root.r[0], w1 = y - root.r[1], w2 = z - root.r[2];
                if (w0 * w0 + w1 * w1 + w2 * w2 > root.L * root.L * 1.2) continue;
                let d0 = flow[0] + root.j[0], d1 = flow[1], d2 = flow[2] + root.j[1];
                // Laid on the skin: the normal's share taken out.
                const dn = d0 * n[0] + d1 * n[1] + d2 * n[2];
                d0 -= n[0] * dn; d1 -= n[1] * dn; d2 -= n[2] * dn;
                const dl = Math.hypot(d0, d1, d2) || 1;
                d0 /= dl; d1 /= dl; d2 /= dl;
                const t = w0 * d0 + w1 * d1 + w2 * d2;
                if (t < 0 || t > root.L) continue;
                const o0 = w0 - d0 * t, o1 = w1 - d1 * t, o2 = w2 - d2 * t;
                const across = Math.abs(o0 * n[0] + o1 * n[1] + o2 * n[2]);
                if (across > cell * 0.6) continue;
                const side = Math.sqrt(Math.max(0, o0 * o0 + o1 * o1 + o2 * o2 - across * across));
                const taper = 1 - t / root.L;
                const reach = width * (0.45 + 0.55 * taper);
                if (side < reach) cover = Math.max(cover, (1 - side / reach) * ink * (0.6 + 0.4 * taper));
            }
        }
        return Math.min(1, cover);
    }

    /** Hair along the body's own grain: streaks running along the limb, or down the trunk. */
    function hairStrands(p, scale) {
        const [x, y, z] = p.rest;
        const along = p.fam === 0 ? y : p.s * 0.3;
        return noise3(x * 420 * scale, along * 70 * scale, z * 420 * scale) * 0.7 + noise3(x * 900, y * 160, z * 900) * 0.3;
    }

    /** Small overlapping scales measured in the body's surface chart, rather than stretched UV cells. */
    function skinScale(p,scale){
        const v=(p.cv??p.rest[1])*scale/.007,row=Math.floor(v),u=(p.cu??p.rest[0])*scale/.009+(row&1)*.5;
        const d=Math.hypot((fract(u)-.5)*1.75,(fract(v)-.43)*1.65),edge=1-smooth(.70,.94,d);
        return {edge,height:edge*(.3+.7*Math.max(0,1-d*d))*.00055};
    }
    /**
     * An insect's armor, laid out on the resting body (so it runs on across
     * the shoulders whichever body part a patch of skin is reckoned to): a
     * shield over each side of the chest and of the upper back, split by a
     * suture down the middle and another toward the armpit; a cap over each
     * shoulder and a lame round it; below, overlapping bands round the belly
     * and the lower back, arched to the middle. Round the limbs, plates
     * between joints, the joints ringed in narrow segments. `pos` runs 0..1
     * down each plate (its lower edge the one that overlaps the next),
     * `groove` marks the sutures, `height` is the relief: each plate swells in
     * its middle, its edge raised in a lip, and the plate under it tucks in.
     */
    function chitinPlate(p, scale) {
        let pos = 0.5, seam = 9, id = 0;
        const [x, y, z] = p.rest, ax = Math.abs(x), k = scale || 1, side = x < 0 ? 1 : 0;
        const dS = Math.hypot(ax - 0.188, (y - 1.338) * 1.15, z - 0.012);
        const torso = p.fam === 0 || (y > 1.2 && ax < 0.2);
        if (dS < 0.104 && y > 1.2) {
            // The shoulder: a round cap and two lames stepping down under it, each overlapping the next and the
            // last the arm's first plate, like a beetle's or a pauldron's.
            const rings = [0, 0.05, 0.078, 0.104];
            let ring = 0; while (ring < 2 && dS >= rings[ring + 1]) ring++;
            const r0 = rings[ring], r1 = rings[ring + 1];
            pos = ring ? (dS - r0) / (r1 - r0) : 0.35 + 0.65 * dS / r1;
            seam = Math.min(ring ? dS - r0 : 9, r1 - dS) / 0.0035; id = 10 + ring * 2 + side;
        } else if (torso && y > 0.86) {
            // Where the shields end: lower at the middle, rising toward the sides.
            const low = 1.165 + 0.55 * x * x, front = z > -0.02;
            if (y > low) {
                pos = Math.max(0, Math.min(1, (1.43 - y) / (1.43 - low)));
                const lateralAt = 0.105 + (1.42 - y) * 0.42, lateral = Math.abs(ax - lateralAt);
                seam = Math.min(ax / 0.0032, (y - low) / 0.0045, lateral / 0.003);
                id = 20 + side * 2 + (ax > lateralAt ? 1 : 0) + (front ? 0 : 4);
                if (!front) pos = 1 - pos * 0.6;
            } else {
                const v = (low - y) / 0.048 * k;
                pos = fract(v); seam = Math.min(pos, 1 - pos) / 0.07;
                id = 40 + Math.floor(v) * 2 + (front ? 0 : 1);
                if (!front) { seam = Math.min(seam, ax / 0.003); id += side * 100; }
            }
        } else if (p.fam !== 0) {
            const joints = p.fam <= 2 ? [2.0, 2.9] : [1.0, 1.95];
            const near = Math.min(...joints.map(j => Math.abs(p.s - j)));
            const step = near < 0.16 ? 0.07 : 0.42;
            pos = fract(p.s / step * k); seam = Math.min(pos, 1 - pos) / (near < 0.16 ? 0.12 : 0.04);
            seam = Math.min(seam, Math.abs(Math.abs(p.ang) - Math.PI / 2) / 0.02);
            id = 200 + p.fam * 50 + Math.floor(p.s / step * k) * 2 + (Math.abs(p.ang) > Math.PI / 2 ? 1 : 0);
        }
        const groove = seam < 0.7 ? 1 : 0;
        // The recess between plates: narrow, deepest at the suture.
        const recess = 1 - smooth(0.15, 1.6, seam);
        // Each plate domes in its middle; its lower edge stands proud in a lip; under the edge above, it tucks in.
        const dome = Math.sin(Math.PI * Math.min(1, pos)), lip = smooth(0.78, 0.95, pos) * (1 - smooth(0.96, 1, pos)), tuck = 1 - smooth(0, 0.2, pos);
        const height = ((0.55 * dome + 0.7 * lip - 0.45 * tuck) * (1 - recess) - 0.9 * recess + 0.9) * 0.0022;
        const tint = Math.sin(id * 12.9898 + 4.1) * 43758.5453;
        return { pos, groove, height, lip, tuck, recess, dome, tint: tint - Math.floor(tint) - 0.5 };
    }
    /** How much paler the front is at a point of a body part (`fam`), at `s` along it, facing `n`. */
    function paleAt(fam, s, n) {
        return fam === 0 ? smooth(0.35, 0.85, n[2]) * smooth(-0.4, 0.2, s) * (1 - smooth(4.4, 4.9, s)) : smooth(0.2, 0.9, -n[1]) * 0.8;
    }
    /** paleAt per skin vertex, eased over its neighbours so its edge runs smooth across the body parts. */
    function paleFront(pack, F, famOf) {
        if (pack._paleFront) return pack._paleFront;
        const Body = root.RRHumanBody || require('./HumanBody.js'), an = F.an, N = F.normals, n = an.rest.length / 3;
        let a = new Float32Array(n);
        for (let v = 0; v < n; v++) { const fam = famOf(v); a[v] = paleAt(fam, an.s[v * 5 + fam], [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]]); }
        const { offsets, flat } = Body.neighbors(pack);
        let b = new Float32Array(n);
        for (let pass = 0; pass < 6; pass++) {
            for (let v = 0; v < n; v++) { const s0 = offsets[v], e = offsets[v + 1]; let sum = 0; for (let i = s0; i < e; i++) sum += a[flat[i]]; b[v] = e > s0 ? 0.5 * a[v] + 0.5 * sum / (e - s0) : a[v]; }
            [a, b] = [b, a];
        }
        return (pack._paleFront = a);
    }
    /** A texel's skin color (linear) from the skin settings and where it lies. */
    function shadeSkin(s, base, p) {
        const accent = s.accent || Outfit.linear(s.color || '#5a4030'), belly = s.bellyRgb || (s.belly ? Outfit.linear(s.belly) : null);
        let rgb = base;
        const [x, y, z] = p.rest;
        // Skin's own unevenness, each in its own hue: broad patches where blood shows more (redder) or less,
        // a finer mottle of pigment (browner), and the grain of the pores.
        const stored = p.noise && !Number.isNaN(p.noise[p.noiseOffset]);
        const blood = stored ? p.noise[p.noiseOffset] : noise3(x * 14, y * 14, z * 14) - 0.5 + (noise3(x * 37 + 5.2, y * 37, z * 37) - 0.5) * 0.5;
        const pigment = stored ? p.noise[p.noiseOffset + 1] : noise3(x * 75 + 3.1, y * 75, z * 75) - 0.5;
        const grain = stored ? p.noise[p.noiseOffset + 2] : noise3(x * 400, y * 400, z * 400) - 0.5;
        if (p.noise && !stored) { p.noise[p.noiseOffset] = blood; p.noise[p.noiseOffset + 1] = pigment; p.noise[p.noiseOffset + 2] = grain; }
        rgb = [base[0] * (1 + 0.06 * blood - 0.05 * pigment + 0.05 * grain), base[1] * (1 - 0.04 * blood - 0.07 * pigment + 0.05 * grain), base[2] * (1 - 0.035 * blood - 0.09 * pigment + 0.05 * grain)];
        // Where blood shows: the nose, the ears, the cheeks; the knuckles, elbows and knees.
        // No ears, no flush where they stood: it read as a stain round an ear hole.
        let warm = p.nose * 0.45 + (s.earHoles ? 0 : p.ears * 0.5) + p.cheeks * 0.32;
        if (p.fam === 1 || p.fam === 2) warm += smooth(0.07, 0, Math.abs(p.s - 3.25)) * 0.35 + smooth(0.12, 0, Math.abs(p.s - 2.0)) * Math.max(0, -p.n[2]) * 0.3;
        if (p.fam === 3 || p.fam === 4) warm += smooth(0.14, 0, Math.abs(p.s - 1.0)) * Math.max(0, p.n[2]) * 0.3;
        if (warm > 0) {
            const wt = Math.min(1, warm) * 0.55;
            rgb[0] *= 1 + 0.12 * wt;
            rgb[1] *= 1 - 0.22 * wt;
            rgb[2] *= 1 - 0.26 * wt;
        }
        // The eyelids a little darker, cooler; under the eyes a faint shadow of the same hue.
        if (p.lids > 0.15) {
            const lt = smooth(0.15, 0.6, p.lids) * 0.1;
            rgb[0] *= 1 - 0.20 * lt; rgb[1] *= 1 - 0.26 * lt; rgb[2] *= 1 - 0.20 * lt;
        }
        if (p.bags > 0.2) {
            const bt = smooth(0.2, 0.7, p.bags) * 0.3 * (1 - smooth(0.15, 0.4, p.lids));
            rgb[0] *= 1 - 0.12 * bt; rgb[1] *= 1 - 0.18 * bt; rgb[2] *= 1 - 0.12 * bt;
        }
        // The palms and soles paler, the more so on deep skin.
        const deep = 1 - Math.min(1, (base[0] * 0.3 + base[1] * 0.55 + base[2] * 0.15) * 2.2);
        const palm = (p.fam === 1 || p.fam === 2) ? smooth(2.9, 3.1, p.s) * smooth(-0.1, -0.5, p.n[1]) : (p.fam === 3 || p.fam === 4) ? smooth(1.9, 2.05, p.s) * smooth(-0.3, -0.7, p.n[1]) : 0;
        if (palm > 0) {
            const pt = palm * (0.15 + 0.45 * deep);
            rgb[0] += (Math.min(1, rgb[0] * 1.7) - rgb[0]) * pt;
            rgb[1] += (Math.min(1, rgb[1] * 1.6) - rgb[1]) * pt;
            rgb[2] += (Math.min(1, rgb[2] * 1.5) - rgb[2]) * pt;
        }
        // Where a beard grows: under facial hair, its color in the skin, a shadow and the grain of its
        // follicles, thinning at a soft edge, so skin shows between the hairs there; on a shaved man the
        // same zone carries a faint cool stubble shadow.
        if (p.beardD > 0.01) {
            // A beard grows right up to the lips' edge.
            const d = p.beardD, lips = 1 - smooth(0.45, 0.62, p.lips);
            const [d1] = cells(x, y, z, 0.0012);
            const grain = (d1 < 0.34 ? 1 - d1 / 0.34 : 0) * (hash3(Math.floor(x * 830), Math.floor(y * 830), Math.floor(z * 830)) < 0.25 + 0.65 * d ? 1 : 0);
            if (s.facial) {
                // The hair's own color laid into the skin, densest well inside the zone; the follicles a
                // fine darker grain over it, so the beard's edge reads as hair thinning, not a cut line.
                // Stubble reads cooler than the hair itself: the hairs under the skin seen through it.
                const under = s.facial.rgb.map((c, i) => Math.min(rgb[i], c * 1.25) * (1 - s.facial.stubble * 0.35) + rgb[i] * [0.62, 0.64, 0.7][i] * s.facial.stubble * 0.35), a = s.facial.amount;
                // Not much darker than skin: under a dark albedo the skin's own shine reads as a grey film.
                rgb = mix(rgb, under, d * (0.45 + 0.3 * s.facial.stubble) * lips * a);
                rgb = mix(rgb, s.facial.rgb, grain * (0.4 + 0.3 * s.facial.stubble) * Math.sqrt(d) * lips * a);
            } else if (s.beard) {
                rgb = mix(rgb, rgb.map((c, i) => c * [0.74, 0.77, 0.84][i]), d * lips * s.beard * (0.3 + 0.25 * grain));
            }
        }
        // A paler front: the belly, the throat, the insides of the limbs.
        let paler = 0;
        if (belly) {
            const front = p.belly != null ? p.belly : paleAt(p.fam, p.s, p.n);
            paler = front * s.amount;
            rgb = mix(rgb, belly, paler);
        }
        const k = s.scale;
        let t = 0;
        switch (s.type) {
            case 'moles': {
                const cell = cellSeed(x, y, z, 0.065 / k);
                t = cell.d1 < 0.065 && hash3(...cell.c) > 0.87 ? 1 : 0;
                break;
            }
            case 'scars': {
                const seam = Math.abs(x + y * 0.18 + Math.sin(z * 14) * 0.012 - 0.31);
                const stitches = Math.abs(fract(y * 65) - 0.5) < 0.08;
                t = seam < 0.0025 / k || (seam < 0.008 / k && stitches) ? smooth(0.1, 0.7, p.n[2]) : 0;
                break;
            }
            case 'veins': {
                const [a, b] = cells(x, y * 0.5, z, 0.055 / k);
                t = (1 - smooth(0.005, 0.025, b - a)) * 0.8;
                break;
            }
            case 'stone': {
                const [a, b] = cells(x, y, z, 0.06 / k);
                t = (1 - smooth(0.01, 0.045, b - a)) * 0.7 + noise3(x * 160, y * 160, z * 160) * 0.3;
                break;
            }
            case 'marble': {
                const v = Math.sin((x * 16 + y * 9 + noise3(x * 8, y * 8, z * 8) * 8) * k);
                t = (1 - smooth(0.02, 0.13, Math.abs(v))) * 0.9;
                break;
            }
            case 'lava': {
                const [a, b] = cells(x, y, z, 0.085 / k);
                t = 1 - smooth(0.01, 0.065, b - a);
                break;
            }
            case 'freckles': {
                const [d1] = cells(x, y, z, 0.006 / k);
                const where = p.fam === 0 ? smooth(4.6, 5.0, p.s) * smooth(0.3, 0.8, p.n[2]) + smooth(3.3, 3.8, p.s) * (1 - smooth(4.0, 4.2, p.s)) * 0.6 : 0.3;
                t = d1 < 0.22 && hash3(Math.floor(x * 500), Math.floor(y * 500), Math.floor(z * 500)) > 0.4 ? where : 0;
                break;
            }
            case 'scales': {
                const cell=skinScale(p,k);t=(1-cell.edge)*.40+.045;
                break;
            }
            case 'feathers': {
                // Overlapping feathers, tips down: each one's upper part lies in the shadow of the one
                // above, its rounded tip catches the light with a fine dark outline, and a shaft runs
                // down its middle.
                const f = cellSeed(x, y * 1.35, z, 0.016 / k);
                const v = f.p[1] - f.c[1], across = Math.hypot(f.p[0] - f.c[0], f.p[2] - f.c[2]);
                const edge = 1 - smooth(0.0, 0.08, f.d2 - f.d1);
                const covered = smooth(-0.15, 0.45, v);
                const tip = edge * smooth(0.05, -0.2, v);
                const shaft = smooth(0.06, 0.02, across) * smooth(0.35, -0.1, v) * 0.5;
                t = covered * 0.55 + tip * 0.7 + shaft - smooth(0.0, -0.35, v) * (1 - edge) * 0.15;
                break;
            }
            case 'stripes': {
                // A tabby's: on the body the stripes run from the spine down and forward round the flanks, dipping
                // a little as they leave the back (a chevron down the spine), broadest across the back and breaking
                // up and narrowing toward the chest and belly; a dark line down the spine. Round the limbs, rings.
                const front = p.fam === 0 ? smooth(-0.2, 0.85, p.n[2]) : 0;
                const along = p.fam === 0 ? y * 9 + Math.abs(x) * 2.6 * (1 - front) : p.s * 2.2;
                const wob = noise3(x * 8, y * 8, z * 8) * 0.9;
                const v = Math.abs(Math.sin((along * k + wob) * Math.PI));
                const broken = smooth(0.25, 0.55, noise3(x * 22 + 3.1, y * 6, z * 22));
                const side = p.fam === 0 ? (1 - front * 0.85) * (1 - front * (1 - broken)) : 1;
                t = smooth(0.86 - 0.14 * (1 - front), 0.94 - 0.1 * (1 - front), v) * side;
                if (p.fam === 0 && p.n[2] < -0.4) t = Math.max(t, (1 - smooth(0.012, 0.03, Math.abs(x))) * smooth(-0.4, -0.75, p.n[2]) * 0.9);
                break;
            }
            case 'spots': {
                const [d1] = cells(x, y, z, 0.035 / k);
                t = (d1 > 0.18 && d1 < 0.34 ? 1 : d1 < 0.12 ? 0.6 : 0);
                break;
            }
            case 'fur': {
                const streak = noise3(x * 40, y * 220, z * 40);
                const back = p.fam === 0 ? smooth(0.1, -0.8, p.n[2]) : smooth(-0.2, 0.6, p.n[1]);
                t = back * 0.75 + (streak - 0.5) * 0.35;
                break;
            }
            case 'decay': {
                const blot = noise3(x * 11, y * 11, z * 11) + noise3(x * 31, y * 31, z * 31) * 0.5;
                const vein = Math.abs(noise3(x * 45, y * 45, z * 45) - 0.5) < 0.025 ? 1 : 0;
                t = Math.max(smooth(0.85, 1.15, blot), vein * 0.8);
                break;
            }
            case 'chitin': {
                // The sutures dark, the edge tucked under the plate above in its shadow, the raised lip catching light.
                // Each plate a little lighter in its glossy middle, and a shade of its own.
                // Each plate a convex shell lit from above: lightest along its upper face, darkening down to the
                // shadow under its lower lip; the top tucked under the plate above in that plate's shadow; a thin,
                // soft suture between; a shade of its own.
                const plate = chitinPlate(p, k), q = Math.min(1, plate.pos);
                const shell = 1.16 - 0.34 * smooth(0.15, 1, q) - 0.12 * smooth(0.9, 1, q) - 0.22 * plate.tuck;
                rgb = rgb.map(c => c * (shell * (1 - 0.25 * plate.recess) + 0.1 * plate.tint));
                t = Math.min(1, plate.recess * 0.55);
                break;
            }
            case 'panels': {
                const along = p.fam === 0 ? y * 5 : p.s * 1.5;
                const line = Math.abs(fract(along * k) - 0.5) > 0.48 || Math.abs(Math.abs(p.ang) - Math.PI / 2) < 0.012;
                t = line ? 1 : 0;
                break;
            }
            case 'tribal': {
                // Bands round the upper arms and forearms, a chevron on the chest.
                if (p.fam === 1 || p.fam === 2) t = (Math.abs(p.s - 1.55) < 0.06 || Math.abs(p.s - 1.72) < 0.03 || Math.abs(p.s - 2.6) < 0.05) ? 1 : 0;
                else if (p.fam === 0 && p.n[2] > 0.3) { const v = p.s - 3.0 + Math.abs(x) * 6; t = Math.abs(v) < 0.08 || Math.abs(v - 0.25) < 0.04 ? 1 : 0; }
                break;
            }
            case 'vitiligo': {
                const v = noise3(x * 7, y * 7, z * 7) + noise3(x * 19, y * 19, z * 19) * 0.4;
                t = smooth(0.92, 0.97, v);
                break;
            }
        }
        const marked = s.type !== 'none' ? Math.max(0, Math.min(1, t)) * s.amount : 0;
        if (s.type !== 'none') rgb = mix(rgb, s.type === 'vitiligo' ? Outfit.linear('#f2e6dc') : accent, marked);
        // A small oval recess with an upper hood. Its landmark is on the rest skin, so
        // pigment stays registered with the modeled navel as the abdomen changes shape.
        if (s.navel && p.fam === 0 && Math.abs(z - s.navel[2]) < 0.025) {
            const nx = (x - s.navel[0]) / 0.0045, ny = (y - s.navel[1]) / 0.007;
            const radius = Math.hypot(nx, ny);
            if (radius < 2.5) {
                const recess = Math.exp(-radius * radius * 1.8);
                const hood = Math.exp(-nx * nx * 1.4 - ((ny - 0.55) / 0.28) ** 2);
                const rim = Math.exp(-(((radius - 1.1) / 0.3) ** 2)) * Math.max(0, -ny);
                rgb = rgb.map(c => c * (1 - 0.58 * recess - 0.16 * hood + 0.09 * rim));
            }
        }
        // Areolas are a patch of their own (RRCharacterDetail); a painted one is kept only when asked.
        if (s.nipples && s.paintAreolas) for (const c of s.nipples) {
            const d = Math.hypot(x - c[0], y - c[1], z - c[2]);
            if (d > s.areola * 1.2) continue;
            const area = 1 - smooth(s.areola * 0.8, s.areola * 1.15, d), tip = 1 - smooth(s.areola * 0.22, s.areola * 0.32, d);
            rgb = mix(rgb, s.areolaRgb || rgb.map((c2, i) => c2 * [0.72, 0.52, 0.5][i]), area * 0.75);
            rgb = mix(rgb, rgb.map((c2, i) => c2 * [0.82, 0.72, 0.72][i]), tip);
        }
        // A woman's crotch: the folds a little darker and warmer along the middle.
        if (s.crotch && p.fam === 0) {
            const dx = Math.abs(x - s.crotch[0]), dy = y - s.crotch[1];
            if (dx < 0.012 && dy > -0.01 && dy < 0.05 && z > s.crotch[2] - 0.03) {
                const fold = (1 - smooth(0.0015, 0.009, dx)) * Math.sin(Math.min(1, Math.max(0, (dy + 0.005) / 0.05)) * Math.PI);
                rgb = mix(rgb, rgb.map((c2, i) => c2 * [0.7, 0.55, 0.55][i]), Math.min(1, fold * 0.8 * s.fold));
            }
        }
        // The dedicated anatomical atlas resolves small pigment folds the whole-body picture cannot.
        // These are color variations; the mesh and actual lights supply the surface relief.
        if (p.genitalProfile) {
            const detail = p.genitalProfile;
            rgb = mix(rgb, rgb.map((c, i) => c * [1.01, 0.68, 0.7][i]), detail.tissue * 0.65);
            rgb = mix(rgb, rgb.map((c, i) => c * [0.76, 0.59, 0.6][i]), Math.min(0.7, detail.crease));
        }
        // Body hair, painted: darker strands thickening with the amount.
        if (s.bodyHair && s.bodyHair.amount > 0) {
            const bh = s.bodyHair, here = p.hair ?? hairDensity(bh.regions, p);
            // The hair itself is strands over the skin (RRCharacterDetail). Under fur the skin takes the fur's
            // color, so none shows between the tufts; under thick hair it darkens a little toward the hair's.
            // A patterned coat keeps its pattern in the fur: the pale front and the markings (a tabby's stripes)
            // laid over the fur's color as they are over the skin's.
            let coat = bh.rgb;
            if (paler) coat = mix(coat, belly, paler);
            if (marked && s.type !== 'vitiligo') coat = mix(coat, accent, marked);
            if (bh.fur > 0.05) rgb = mix(rgb, coat, Math.min(1, here * Math.max(bh.amount, bh.fur)) * Math.min(1, bh.fur * 1.4) * 0.95);
            // Under the locks, as on a scalp, the skin takes on the hair's color in fine streaks along its
            // lie: what thick hair reads as from across a room, where single hairs are too fine to see.
            if (bh.amount > 0.01) {
                const dens = here * bh.amount;
                if (dens > 0.05) {
                    const streak = noise3(x * 420, y * 70, z * 420) * 0.6 + noise3(x * 900, y * 140, z * 900) * 0.4;
                    rgb = mix(rgb, bh.rgb, smooth(0.05, 1, dens) * 0.45 * (0.55 + 0.9 * streak));
                }
            }
        }
        // Under head hair the scalp takes the hair's root color, so nothing pale shows between the locks.
        if (s.scalp && s.scalpField && p.fam === 0) {
            // The scalp under the style's own hair zone (the same one its locks grow from), so paint and hair agree;
            // its edge breaks into fine hairs along their lie, not a band of shade.
            let cover = p.scalpD;
            if (cover > 0 && cover < 1) cover *= Math.min(1, 0.2 + 1.6 * cover * (0.35 + 0.65 * noise3(x * 1100, y * 140, z * 1100)));
            // In fine streaks along the hair's lie, lighter and darker, so the painted roots read as hair, not a cap.
            if (cover > 0) {
                const streak = noise3(x * 700, y * 90, z * 700) * 0.65 + noise3(x * 1500, y * 200, z * 1500) * 0.35;
                rgb = mix(rgb, s.scalp.rgb.map(c => c * (0.78 + 0.4 * streak)), cover * (0.82 + 0.15 * streak) * s.scalp.amount);
            }
        } else if (s.scalp && p.fam === 0 && p.s > 4.6) {
            const front = Math.cos(p.ang), side = Math.abs(Math.sin(p.ang));
            // The hairline: high on the forehead, down over the temples, low at the nape; a little uneven.
            const line = front > 0 ? 5.64 - 0.42 * side * side + s.scalp.recede * 0.25 * (1 - side) : 5.22 - 0.3 * Math.min(1, -front * 1.4);
            const wobble = (noise3(x * 60, y * 60, z * 60) - 0.5) * 0.05;
            let cover = smooth(line - 0.05, line + 0.05, p.s + wobble) * (1 - smooth(0.25, 0.6, p.ears || 0));
            // At its edge the hairline breaks into fine hairs along their lie, not a soft band of shade.
            if (cover > 0 && cover < 1) cover *= Math.min(1, 0.25 + 1.5 * cover * (0.35 + 0.65 * noise3(x * 1100, y * 140, z * 1100)));
            if (cover > 0) rgb = mix(rgb, s.scalp.rgb, cover * 0.95);
        }
        // Round the eye: the caruncle a soft pink at the inner corner, the lower lid's wet rim a little pinker
        // and lighter.
        if (p.fam === 0 && p.s > 4.4 && s.marks) {
            const e = s.marks.eye, R = s.marks.eyeR, dx = Math.abs(x) - e[0], dy = y - e[1];
            if (Math.abs(dx) < R * 1.4 && Math.abs(dy) < R && z > e[2] - R * 0.4) {
                // The lids' margins: an ellipse round the opening.
                const q = Math.hypot(dx / (R * 0.95), dy / (R * 0.46)), band = Math.max(0, 1 - Math.abs(q - 1) / 0.2);
                if (band > 0 && dy < 0) rgb = mix(rgb, rgb.map((c, i) => Math.min(1, c * [1.12, 0.9, 0.9][i])), band * 0.5 * smooth(-0.1, -0.35, dy / R));
                const caruncle = Math.max(0, 1 - Math.hypot((dx + R * 0.86) / (R * 0.16), dy / (R * 0.16)));
                if (caruncle > 0 && !s.noLips) rgb = mix(rgb, rgb.map((c, i) => c * [1.08, 0.7, 0.7][i]), Math.min(1, caruncle * 1.5) * 0.7);
            }
        }
        // An aged face: its lines, darker and a little warmer in their depth; and age spots on the face.
        if (s.ageing > 0 && p.fam === 0 && p.s > 4.0) {
            const w = wrinkles(s.marks, p, s.ageing);
            if (w > 0) rgb = mix(rgb, rgb.map((c, i) => c * [0.74, 0.66, 0.66][i]), w * 0.55);
            if (p.s > 4.4 && s.ageing > 0.4) {
                const [d1] = cells(x, y, z, 0.009);
                if (d1 < 0.16 && hash3(Math.floor(x * 110), Math.floor(y * 110), Math.floor(z * 110)) > 0.82) rgb = mix(rgb, rgb.map((c, i) => c * [0.82, 0.72, 0.62][i]), (s.ageing - 0.4) * 0.5 * (1 - d1 / 0.16));
            }
        }
        // With the ears folded away, the ear's own skin is the inside of the ear hole: dark.
        // Blush, lips and eye shadow on the face.
        // An animal's nose pad: its own color over the tip of the nose, where the nose stands furthest out.
        if (s.nose && p.noseTip > 0.35 && p.n[2] > -0.2) rgb = mix(rgb, Outfit.linear(s.nose), smooth(0.35, 0.7, p.noseTip) * smooth(-0.2, 0.3, p.n[2]));
        // A living face's color, on a head with its own form: warmer over the cheeks and the nose's tip, where the blood lies near the skin.
        if (s.noLips) rgb = mix(rgb, rgb.map((c, i) => c * [1.04, 0.88, 0.86][i]), Math.min(1, p.cheeks * 0.5 + p.noseTip * 0.3));
        if (s.blush) rgb = mix(rgb, mix(rgb, Outfit.linear('#c0484a'), 0.6), p.cheeks * s.blush * 0.6);
        if (p.lips > 0.12 && !s.noLips) {
            // The lip's own color, rosier and deeper than the skin, blending into it over a soft vermilion
            // border (no outline); fine upright lines across the lips, fainter toward their edge.
            const lip = s.lips ? Outfit.linear(s.lips) : rgb.map((c, i) => c * [0.76, 0.5, 0.54][i]);
            // (Under the detailed lip patch, RRCharacterDetail.lipPart, which reaches past this field: it colors the slit and the inner roll.)
            const body = smooth(0.12, 0.62, p.lips);
            const lines = smooth(0.5, 0.9, p.lips) * (0.5 + 0.5 * Math.sin(x * 2600 + noise3(x * 300, y * 900, z * 300) * 5)) * (0.5 + 0.5 * noise3(x * 500, y * 140, z * 500));
            // The inner roll where the lips meet lies in the other lip's shade.
            rgb = mix(rgb, lip.map(c => c * (1 - 0.08 * lines) * (1 - 0.6 * Math.min(1, p.innerLip * 2))), body);
        }
        // The line where the lips meet, in shade.
        if (p.seam > 0.05 && !s.noLips) rgb = mix(rgb, rgb.map((c, i) => c * [0.58, 0.46, 0.48][i]), Math.min(1, p.seam) * 0.6);
        if (s.eyeshadow && p.lids > 0.2) rgb = mix(rgb, Outfit.linear(s.eyeshadow), smooth(0.2, 0.6, p.lids) * s.shadowAmount);
        return rgb;
    }

    /**
     * The fur picture, in the same layout as the skin: color from the hair's,
     * alpha the strands, thinning where body hair thins. Two shells over the
     * body show it, cut at two heights of alpha, so the fur tapers outward.
     */
    function paintFur(pack, bodyHair, options) {
        return paint(pack, '#000000', {}, Object.assign({}, options, { fur: normalizeBodyHair(bodyHair), name: 'fur.png' }));
    }

    /**
     * A furred body's plush at a texel: [brightness about 1, height of the hair there, -1 to 1], short overlapping hairs
     * lying the way the coat does (down the trunk and legs, out along the arms), gathered into small clumps with dark partings.
     */
    const FUR_LIES = [0, 1, -1].map(side => {
        const f = side ? [side * 0.6, -0.8, 0] : [0, -1, 0], a = [f[1], -f[0], 0];
        return { f, a };
    });
    function furGrain(p, length) {
        const [x, y, z] = p.rest, L = FUR_LIES[p.fam === 1 || p.fam === 2 ? (x > 0 ? 1 : 2) : 0], n = (q, r, s) => noise3(q, r, s) * 2 - 1;
        const across = (x * L.a[0] + y * L.a[1]) * 380, over = z * 380, along = (x * L.f[0] + y * L.f[1]) * 46 / Math.sqrt(Math.max(0.5, length));
        const hair = n(across, along, over), stray = n(across * 0.45 + 31, along * 0.8, over * 0.45), sway = 1.4 * n(across * 0.03, along * 0.2, over * 0.03 + 7);
        const clump = Math.abs(n(across * 0.15 + sway, along * 0.36 + 13, over * 0.15)), part = 1 - smooth(0, 0.30, clump);
        return [1 + 0.20 * hair + 0.07 * stray - 0.13 * part, 0.42 * hair + 0.20 * stray - 0.20 * part];
    }

    const rasterCache = new WeakMap();

    function rasterPlan(pack, size) {
        let sizes = rasterCache.get(pack);
        if (sizes?.has(size)) return sizes.get(size);
        const body = pack.body, bIdx = body.index, bUv = body.uv;
        const owners = rasterOwners(bIdx.length / 3, (k, c) => bUv[bIdx[k * 3 + c] * 2], (k, c) => bUv[bIdx[k * 3 + c] * 2 + 1], size, size, k => k * 3);
        const result = { owners, noise: size <= 256 ? new Float64Array(size * size * 3).fill(NaN) : null };
        if (size <= 1024) {
            if (!sizes) { sizes = new Map(); rasterCache.set(pack, sizes); }
            if (sizes.size >= 3) sizes.delete(sizes.keys().next().value);
            sizes.set(size, result);
        }
        return result;
    }
    /** Which triangle paints each texel (its id + 1): `u(k, corner)`, `v(k, corner)` its picture coordinates, `id(k)` what is stored. */
    function rasterOwners(count, u, v, width, height, id) {
        const owners = new Int32Array(width * height), inside = new Uint8Array(width * height);
        for (let k = 0; k < count; k++) {
            const h0 = u(k, 0) * width, h1 = u(k, 1) * width, h2 = u(k, 2) * width;
            const v0 = v(k, 0) * height, v1 = v(k, 1) * height, v2 = v(k, 2) * height;
            const area = (h1 - h0) * (v2 - v0) - (h2 - h0) * (v1 - v0);
            if (Math.abs(area) < 1e-9) continue;
            const minH = h0 < h1 ? (h0 < h2 ? h0 : h2) : (h1 < h2 ? h1 : h2);
            const maxH = h0 > h1 ? (h0 > h2 ? h0 : h2) : (h1 > h2 ? h1 : h2);
            const minV = v0 < v1 ? (v0 < v2 ? v0 : v2) : (v1 < v2 ? v1 : v2);
            const maxV = v0 > v1 ? (v0 > v2 ? v0 : v2) : (v1 > v2 ? v1 : v2);
            const left = Math.max(0, Math.floor(minH) - 1), right = Math.min(width - 1, Math.ceil(maxH) + 1);
            const top = Math.max(0, Math.floor(minV) - 1), bottom = Math.min(height - 1, Math.ceil(maxV) + 1);
            const invArea = 1 / area;
            const tolerance = -0.75 / Math.sqrt(Math.abs(area));
            const ownId = id(k) + 1;
            for (let row = top; row <= bottom; row++) {
                const verticalCenter = row + 0.5, rowOff = row * width;
                for (let column = left; column <= right; column++) {
                    const pixel = rowOff + column;
                    if (inside[pixel]) continue;
                    const horizontalCenter = column + 0.5;
                    const first = ((h1 - horizontalCenter) * (v2 - verticalCenter) - (h2 - horizontalCenter) * (v1 - verticalCenter)) * invArea;
                    const second = ((h2 - horizontalCenter) * (v0 - verticalCenter) - (h0 - horizontalCenter) * (v2 - verticalCenter)) * invArea;
                    const third = 1 - first - second;
                    if (first < tolerance || second < tolerance || third < tolerance) continue;
                    owners[pixel] = ownId;
                    inside[pixel] = first >= 0 && second >= 0 && third >= 0 ? 1 : 0;
                }
            }
        }
        return owners;
    }

    /** External anatomical landmarks in the source frame; shared by shape, pigment and relief. */
    function genitalProfile(x, y, z, female, anatomy) {
        const a = anatomy || {}, gauss = (d, w) => Math.exp(-((d / w) ** 2));
        let height = 0, tissue = 0, crease = 0, micro = 0;
        if (female) {
            const up = y + 0.042, ax = Math.abs(x), inner = a.innerLabia ?? 1, clitoris = a.clitoris ?? 1, fold = a.fold ?? 1;
            const along = smooth(-0.003, 0.008, up) * (1 - smooth(0.05, 0.073, up));
            const width = (0.003 + 0.0035 * Math.sin(Math.max(0, Math.min(1, up / 0.065)) * Math.PI)) * (0.65 + 0.35 * Math.sqrt(inner));
            const lip = gauss(ax - width, 0.0016 + inner * 0.00065) * along;
            const sulcus = gauss(ax - width - 0.0045, 0.0012) * along;
            const cleft = gauss(x, 0.0014) * along;
            const vestibule = gauss(x, 0.0035) * gauss(up - 0.02, 0.016);
            const hood = gauss(x, 0.0038 + 0.001 * Math.sqrt(clitoris)) * gauss(up - 0.058, 0.006);
            const glans = gauss(x, 0.0022 * Math.max(0.5, Math.sqrt(clitoris))) * gauss(up - 0.05, 0.0028);
            const opening = gauss(x, 0.0024) * gauss(up - 0.012, 0.0045);
            height = lip * 0.0025 * inner + hood * 0.002 * Math.sqrt(clitoris) + glans * 0.0012 * clitoris
                - (cleft * 0.0007 + vestibule * 0.001 + sulcus * 0.0005 + opening * 0.0007) * fold;
            tissue = Math.min(1, (lip * 0.6 + vestibule * 0.65 + glans * 0.25) * Math.min(1, inner));
            crease = Math.min(1, (cleft * 0.5 + sulcus * 0.25 + opening * 0.45) * fold);
            micro = (gauss(ax - width - 0.0035, 0.0005) * -0.0002 * fold
                + Math.sin(up * 1900 + Math.sin(x * 700)) * 0.000015 * lip) * Math.min(1, inner);
        } else {
            const shaft = smooth(0.097, 0.117, z), sac = 1 - smooth(0.095, 0.111, z);
            const circumcised = a.foreskin !== 'uncircumcised';
            const corona = gauss(y + 0.080, 0.0028) * shaft;
            const sulcus = gauss(y + 0.075, 0.0011) * shaft;
            const prepuce = gauss(y + 0.091, 0.007) * shaft;
            const rim = gauss(y + 0.096, 0.0015) * shaft;
            const web = gauss(x, 0.018) * gauss(y + 0.041, 0.018) * gauss(z - 0.092, 0.018);
            const root = gauss(y + 0.018, 0.0017) * shaft;
            const opening = gauss(x, 0.0012) * gauss(y + 0.097, 0.0015) * smooth(0.13, 0.138, z);
            const raphe = gauss(x, 0.0012) * sac * smooth(-0.098, -0.075, y) * (1 - smooth(-0.04, -0.025, y));
            height = web * 0.0035 - opening * 0.00035 + (circumcised ? corona * 0.0008 - sulcus * 0.00035 : prepuce * 0.0015 + rim * 0.0003);
            tissue = circumcised ? smooth(-0.075, -0.085, y) * shaft * 0.7 : smooth(-0.094, -0.099, y) * shaft * 0.25;
            crease = opening * 0.5 + root * 0.35 + raphe * 0.2 + (circumcised ? sulcus * 0.4 : rim * 0.25);
            const rugae = Math.sin(y * 1400 + Math.sin(x * 760 + z * 190) * 1.8) * Math.sin(x * 1030 + z * 430);
            micro = sac * (rugae * 0.000004 - raphe * 0.000015) + shaft * Math.sin(y * 2400 + x * 350) * 0.000004
                - (circumcised ? sulcus : rim) * 0.0002 - root * 0.00015;
        }
        return { height, tissue, crease, micro };
    }

    // ── fine detail from photographs ──────────────────────────────────────
    /**
     * The skin's fine detail (data/skin-detail.png, made by build-scripts/build-skin-detail.cjs from MakeHuman's CC0 photo
     * skins): pores, the creases round the eyes, nostrils and lips, the lines of age, on the body's own chart layout, as
     * brightness only (the painted color, tan and makeup stay ours). Six maps side by side: young, middle-aged and old,
     * female then male; 128 for no change, 0 and 255 at -/+ DETAIL_RANGE.
     */
    const DETAIL_COUNT = 6, DETAIL_RANGE = 0.4;
    let detailMaps;
    function loadDetailMaps() {
        if (detailMaps !== undefined) return detailMaps;
        detailMaps = null;
        try {
            if (typeof require !== 'function') return null;
            const fs = require('fs'), path = require('path'), { PNG } = require('pngjs');
            const Body = root.RRHumanBody || require('./HumanBody.js');
            const png = PNG.sync.read(fs.readFileSync(path.join(Body.dataFolder(), 'skin-detail.png')));
            const grey = new Uint8Array(png.width * png.height);
            for (let o = 0; o < grey.length; o++) grey[o] = png.data[o * 4];
            detailMaps = { width: png.width / DETAIL_COUNT, height: png.height, data: grey };
        } catch (_) { detailMaps = null; }
        return detailMaps;
    }
    /** The maps handed in where there are no files to read (the builder's skin painter, a web worker). */
    function setDetailMaps(maps) { detailMaps = maps || null; }
    /** Each map's weight for an age (years) and gender (0 female .. 1 male). */
    function detailWeights(age, gender) {
        const a = Number.isFinite(age) ? age : 30, m = Math.max(0, Math.min(1, Number.isFinite(gender) ? gender : 0.5));
        const young = 1 - smooth(28, 48, a), old = smooth(45, 70, a), mid = Math.max(0, 1 - young - old);
        return [young * (1 - m), young * m, mid * (1 - m), mid * m, old * (1 - m), old * m];
    }

    /** The skin picture: { width, height, data (RGBA bytes), name }. */
    function paint(pack, skinHex, settings, options) {
        const s = normalizeSkin(settings);
        s.accent = Outfit.linear(s.color || '#5a4030');
        s.bellyRgb = s.belly ? Outfit.linear(s.belly) : null;
        // The body's picture spans about 1.8 m of skin: a texel's size, for strands finer than one.
        s.texel = 1.8 / ((options && options.size) || 1024);
        // (A head with its own lips paints them itself, and its skin lies elsewhere in this picture: painted here too they land on the upper lip.)
        s.noLips = !!(options && options.noLips);
        const fur = options && options.fur;
        const furRgb = fur ? Outfit.linear(fur.color || '#2a1d15') : null;
        const size = (options && options.size) || 1024;
        const F = fields(pack), an = F.an, R = an.rest, N = F.normals;
        // Body art: its layers prepared once for this picture; `layout` paints the art's own finer charts instead of the skin's.
        const layout = options && options.layout;
        const Art = BodyArt(), artLayers = options && options.bodyArt;
        const art = Art && artLayers && artLayers.length && !(options && options.fur) ? Art.prepare(pack, artLayers, options.bodyArtPictures instanceof Map ? options.bodyArtPictures : new Map(Object.entries(options.bodyArtPictures || {}))) : null;
        const artOut = art ? { height: 0, glow: [0, 0, 0] } : null;
        const artRelief = !!layout && options?.relief !== false, artGlow = !!(art && art.glow);
        const base = Outfit.linear(skinHex || '#c69c7f');
        const data = new Uint8Array(size * size * 4), filled = new Uint8Array(size * size);
        // Photo detail (`options.photoDetail`: { age, gender, strength }) on plain skin painted on the body's own charts.
        const photo = options && options.photoDetail && !layout && !fur && !['scales', 'chitin', 'panels'].includes(s.type) ? loadDetailMaps() : null;
        const photoW = photo ? detailWeights(options.photoDetail.age, options.photoDetail.gender) : null, photoK = photo ? (options.photoDetail.strength ?? 1) * DETAIL_RANGE / 127 : 0;
        const body = pack.body;
        const raster = layout ? { owners: rasterOwners(layout.tris.length, (k, c) => layout.uv[k * 6 + c * 2], (k, c) => layout.uv[k * 6 + c * 2 + 1], size, size, k => k), noise: null } : rasterPlan(pack, size), owners = raster.owners;
        const p = { rest: [0, 0, 0], n: [0, 0, 0], s: 0, ang: 0, fam: 0, lips: 0, innerLip: 0, lids: 0, bags: 0, seam: 0, beardD: 0, scalpD: 0, cheeks: 0, nose: 0, noseTip: 0, ears: 0, jaw: 0 };
        p.noise = raster.noise;
        s.beard = Math.max(0, Math.min(1, (options && options.beard) || 0));
        s.genitalDetail = options && options.genitalDetail;
        const detailProfile = s.genitalDetail ? genitalProfile : null;
        const scaleRelief=(s.type==='scales'||s.type==='chitin')&&!fur;
        const relief = ((detailProfile||scaleRelief) && options?.relief !== false) || artRelief ? new Float32Array(size * size) : null;
        const glowMap = artGlow ? new Float32Array(size * size * 3) : null;
        const texelMap = artRelief ? new Float32Array(size * size).fill(layout.texel) : null;
        const canonical = detailProfile ? pack.positions : null;
        const genitalPoint = [0, 0, 0];
        s.earHoles = !!(options && options.earHoles);
        // Age (years, from ageStep): the face's lines grow in from 35 and deepen to 85.
        s.ageing = options && options.age ? smooth(35, 85, options.age) : 0;
        // Facial hair: { style, color } paints its zone into the skin; a shaved man's shadow uses a full beard's zone.
        const facial = options && options.facial && options.facial.style && options.facial.style !== 'none' ? options.facial : null;
        if (facial) s.facial = { rgb: Outfit.linear(facial.color || '#2a1d15').map(c => c * 0.85), amount: 1, stubble: facial.style === 'stubble' ? 1 : 0 };
        s.beardField = facial || s.beard ? beardField(pack, facial ? facial.style : 'fullBeard') : null;
        s.marks = F.marks;
        const navel = (root.RRHumanBody || require('./HumanBody.js')).anatomyFields(pack).navel;
        s.navel = [R[navel * 3], R[navel * 3 + 1], R[navel * 3 + 2]];
        if (options && options.scalp) {
            s.scalp = { rgb: Outfit.linear(options.scalp.color).map(c => c * 0.9), recede: options.scalp.recede || 0, amount: 1 };
            const zone = options.scalp.style ? scalpZone(pack, options.scalp.style, s.scalp.recede) : null;
            if (zone) { s.scalpField = zone.field; s.scalp.amount = zone.amount; }
        }
        if (options && options.bodyHair && (options.bodyHair.amount > 0.01 || options.bodyHair.fur > 0.05)) {
            s.bodyHair = Object.assign({}, options.bodyHair, { rgb: Outfit.linear(options.bodyHair.color || '#2a1d15') });
            s.hairField = hairField(pack, s.bodyHair.regions);
        }
        // Under fur the coat is painted hair by hair, and the hairs' heights kept for its relief and its plush layers.
        const furHeight = s.bodyHair && s.bodyHair.fur > 0.05 && !fur && !layout && !relief && !detailProfile && size >= 512 && options?.relief !== false ? new Float32Array(size * size * 2) : null;
        // Anatomy: the areolas (sized by the bust) and a woman's crotch, at their places on the average body.
        const A = options && options.anatomy;
        if (A && A.detail) {
            const Body = root.RRHumanBody || require('./HumanBody.js');
            const AF = Body.anatomyFields(pack), R0 = F.an.rest;
            s.nipples = AF.nipples.map(n => [R0[n.v * 3], R0[n.v * 3 + 1], R0[n.v * 3 + 2]]);
            // Painted on the average body: a bigger bust stretches the skin, and the areola with it.
            s.areola = (A.female ? 0.016 : 0.011) * (A.areola || 1);
            s.areolaRgb = A.areolaColor ? Outfit.linear(A.areolaColor) : null;
            s.fold = A.fold ?? 1;
            s.crotch = A.female ? [R0[AF.low * 3], R0[AF.low * 3 + 1], R0[AF.low * 3 + 2]] : null;
        }
        const famOf = v => { let best = 0; for (let fi = 1; fi < 5; fi++) if (an.member[v * 5 + fi] > an.member[v * 5 + best]) best = fi; return best; };
        // The paler front per vertex, smoothed over the skin: a triangle takes one body part's measures, so
        // reckoned per triangle its edge would step from triangle to triangle where the chest meets the arms.
        const bellyField = s.bellyRgb ? paleFront(pack, F, famOf) : null;
        const triCount = layout ? layout.tris.length : body.index.length / 3;
        const bIdx = body.index, bSrc = body.source, bUv = body.uv;
        const anS = an.s, anAng = an.angle, anRad = an.radius, anUnit = an.unit;
        const fLips = F.lips, fLids = F.lids, fCheeks = F.cheeks, fBags = F.bags, fInnerLip = F.innerLip;
        const fSeam = F.seam, fNose = F.nose, fNoseTip = F.noseTip, fEars = F.ears, fJaw = F.jaw;
        const sHairField = s.hairField, sScalpField = s.scalpField, sBeardField = s.beardField;
        const photoD = photo ? photo.width : 0, photoH = photo ? photo.height : 0, photoData = photo ? photo.data : null;
        for (let k = 0; k < triCount; k++) {
            const t = layout ? layout.tris[k] : k * 3, own = layout ? k : t;
            const r0 = bIdx[t], r1 = bIdx[t + 1], r2 = bIdx[t + 2];
            const v0 = bSrc[r0], v1 = bSrc[r1], v2 = bSrc[r2];
            const fam = famOf(v0);
            const px0 = layout ? layout.uv[k * 6] * size : bUv[r0 * 2] * size;
            const px1 = layout ? layout.uv[k * 6 + 2] * size : bUv[r1 * 2] * size;
            const px2 = layout ? layout.uv[k * 6 + 4] * size : bUv[r2 * 2] * size;
            const py0 = layout ? layout.uv[k * 6 + 1] * size : bUv[r0 * 2 + 1] * size;
            const py1 = layout ? layout.uv[k * 6 + 3] * size : bUv[r1 * 2 + 1] * size;
            const py2 = layout ? layout.uv[k * 6 + 5] * size : bUv[r2 * 2 + 1] * size;
            const area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0);
            if (Math.abs(area) < 1e-9) continue;
            const invArea = 1 / area;
            // The triangle's texel on the skin (meters): soft edges for the art a texel wide wherever the picture is coarser or finer.
            let texel = s.texel;
            if (art) {
                const e1x = R[v1 * 3] - R[v0 * 3], e1y = R[v1 * 3 + 1] - R[v0 * 3 + 1], e1z = R[v1 * 3 + 2] - R[v0 * 3 + 2];
                const e2x = R[v2 * 3] - R[v0 * 3], e2y = R[v2 * 3 + 1] - R[v0 * 3 + 1], e2z = R[v2 * 3 + 2] - R[v0 * 3 + 2];
                const a3 = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x) * 0.5;
                texel = Math.min(0.004, Math.sqrt(a3 / (Math.abs(area) * 0.5)));
            }
            let a0 = anAng[v0 * 5 + fam], a1 = anAng[v1 * 5 + fam], a2 = anAng[v2 * 5 + fam];
            const maxA = a0 > a1 ? (a0 > a2 ? a0 : a2) : (a1 > a2 ? a1 : a2);
            const minA = a0 < a1 ? (a0 < a2 ? a0 : a2) : (a1 < a2 ? a1 : a2);
            if (maxA - minA > Math.PI) {
                if (a0 < 0) a0 += Math.PI * 2;
                if (a1 < 0) a1 += Math.PI * 2;
                if (a2 < 0) a2 += Math.PI * 2;
            }
            const minPx = px0 < px1 ? (px0 < px2 ? px0 : px2) : (px1 < px2 ? px1 : px2);
            const maxPx = px0 > px1 ? (px0 > px2 ? px0 : px2) : (px1 > px2 ? px1 : px2);
            const minPy = py0 < py1 ? (py0 < py2 ? py0 : py2) : (py1 < py2 ? py1 : py2);
            const maxPy = py0 > py1 ? (py0 > py2 ? py0 : py2) : (py1 > py2 ? py1 : py2);
            const x0 = Math.max(0, Math.floor(minPx) - 1), x1 = Math.min(size - 1, Math.ceil(maxPx) + 1);
            const y0 = Math.max(0, Math.floor(minPy) - 1), y1 = Math.min(size - 1, Math.ceil(maxPy) + 1);
            const tol = -0.75 / Math.sqrt(Math.abs(area));
            const v03 = v0 * 3, v13 = v1 * 3, v23 = v2 * 3;
            const s0 = anS[v0 * 5 + fam], s1 = anS[v1 * 5 + fam], s2 = anS[v2 * 5 + fam];
            const radFam = anRad[fam], unitFam = anUnit[fam];
            const own1 = own + 1;
            for (let y = y0; y <= y1; y++) {
                const rowOff = y * size, cy = y + 0.5;
                const photoRow = photo ? Math.min(photoH - 1, Math.floor(cy * photoH / size)) * photoD * DETAIL_COUNT : 0;
                for (let x = x0; x <= x1; x++) {
                    const o = rowOff + x;
                    if (owners[o] !== own1) continue;
                    p.noiseOffset = o * 3;
                    const cx = x + 0.5;
                    let w0 = ((px1 - cx) * (py2 - cy) - (px2 - cx) * (py1 - cy)) * invArea;
                    let w1 = ((px2 - cx) * (py0 - cy) - (px0 - cx) * (py2 - cy)) * invArea;
                    let w2 = 1 - w0 - w1;
                    if (w0 < tol || w1 < tol || w2 < tol) continue;
                    if (filled[o] === 2) continue;
                    const inside = w0 >= 0 && w1 >= 0 && w2 >= 0;
                    if (w0 < 0) w0 = 0; if (w1 < 0) w1 = 0; if (w2 < 0) w2 = 0;
                    const invWs = 1 / (w0 + w1 + w2); w0 *= invWs; w1 *= invWs; w2 *= invWs;
                    p.rest[0] = R[v03] * w0 + R[v13] * w1 + R[v23] * w2;
                    p.rest[1] = R[v03 + 1] * w0 + R[v13 + 1] * w1 + R[v23 + 1] * w2;
                    p.rest[2] = R[v03 + 2] * w0 + R[v13 + 2] * w1 + R[v23 + 2] * w2;
                    p.n[0] = N[v03] * w0 + N[v13] * w1 + N[v23] * w2;
                    p.n[1] = N[v03 + 1] * w0 + N[v13 + 1] * w1 + N[v23 + 1] * w2;
                    p.n[2] = N[v03 + 2] * w0 + N[v13 + 2] * w1 + N[v23 + 2] * w2;
                    if (canonical) {
                        genitalPoint[0] = canonical[v03] * w0 + canonical[v13] * w1 + canonical[v23] * w2;
                        genitalPoint[1] = canonical[v03 + 1] * w0 + canonical[v13 + 1] * w1 + canonical[v23 + 1] * w2;
                        genitalPoint[2] = canonical[v03 + 2] * w0 + canonical[v13 + 2] * w1 + canonical[v23 + 2] * w2;
                    }
                    if (detailProfile) {
                        p.genitalProfile = detailProfile(...genitalPoint, s.genitalDetail.female, options.anatomy);
                        if (relief) relief[o] = p.genitalProfile.micro;
                    }
                    p.fam = fam;
                    p.s = s0 * w0 + s1 * w1 + s2 * w2;
                    p.ang = a0 * w0 + a1 * w1 + a2 * w2;
                    p.cu = p.ang * radFam; p.cv = p.s * unitFam;
                    if (scaleRelief && relief) relief[o] = s.type === 'chitin' ? chitinPlate(p, s.scale).height : skinScale(p, s.scale).height;
                    p.lips = fLips[v0] * w0 + fLips[v1] * w1 + fLips[v2] * w2;
                    p.belly = bellyField ? bellyField[v0] * w0 + bellyField[v1] * w1 + bellyField[v2] * w2 : undefined;
                    p.lids = fLids[v0] * w0 + fLids[v1] * w1 + fLids[v2] * w2;
                    p.cheeks = fCheeks[v0] * w0 + fCheeks[v1] * w1 + fCheeks[v2] * w2;
                    p.bags = fBags[v0] * w0 + fBags[v1] * w1 + fBags[v2] * w2;
                    p.innerLip = fInnerLip[v0] * w0 + fInnerLip[v1] * w1 + fInnerLip[v2] * w2;
                    p.seam = fSeam[v0] * w0 + fSeam[v1] * w1 + fSeam[v2] * w2;
                    p.nose = fNose[v0] * w0 + fNose[v1] * w1 + fNose[v2] * w2;
                    p.noseTip = fNoseTip[v0] * w0 + fNoseTip[v1] * w1 + fNoseTip[v2] * w2;
                    p.ears = fEars[v0] * w0 + fEars[v1] * w1 + fEars[v2] * w2;
                    p.jaw = fJaw[v0] * w0 + fJaw[v1] * w1 + fJaw[v2] * w2;
                    if (sHairField) p.hair = sHairField[v0] * w0 + sHairField[v1] * w1 + sHairField[v2] * w2;
                    p.scalpD = sScalpField ? sScalpField[v0] * w0 + sScalpField[v1] * w1 + sScalpField[v2] * w2 : 0;
                    p.beardD = sBeardField ? sBeardField[v0] * w0 + sBeardField[v1] * w1 + sBeardField[v2] * w2 : 0;
                    let rgb, alpha = 255;
                    if (fur) {
                        const dens = Math.min(1, hairDensity(fur.regions, p) * (0.4 + fur.fur * 0.8));
                        const strand = hairStrands(p, 1.6);
                        // Fur: strands, longer and many, their alpha the fur's coverage; the color varies a little.
                        const cover = strandCover(p, Math.min(1, dens * 1.4), 0.014 * fur.length, s.texel, s.strands || (s.strands = new Map()));
                        alpha = Math.round(Math.min(1, cover * 1.15) * 255);
                        const mul = 0.75 + strand * 0.35;
                        rgb = [furRgb[0] * mul, furRgb[1] * mul, furRgb[2] * mul];
                    } else rgb = shadeSkin(s, base, p);
                    if (furHeight) {
                        const cover = Math.min(1, (p.hair || 0) * Math.max(s.bodyHair.amount, s.bodyHair.fur) * 1.4);
                        if (cover > 0.03) { const g = furGrain(p, s.bodyHair.length || 1), m = 1 + (g[0] - 1) * cover; rgb = [rgb[0] * m, rgb[1] * m, rgb[2] * m]; furHeight[o * 2] = g[1] * cover; furHeight[o * 2 + 1] = cover; }
                    }
                    if (art) {
                        p.texel = texel;
                        rgb = Art.shade(art, rgb, p, artOut);
                        if (relief && artRelief) {
                            // The art's relief, and on the fine charts the skin's own grain (pores the coarse picture cannot hold).
                            relief[o] += artOut.height + (noise3(p.rest[0] * 2400, p.rest[1] * 2400, p.rest[2] * 2400) - 0.5) * 0.000022;
                            texelMap[o] = texel;
                        }
                        if (glowMap) { glowMap[o * 3] = artOut.glow[0]; glowMap[o * 3 + 1] = artOut.glow[1]; glowMap[o * 3 + 2] = artOut.glow[2]; }
                    } else if (relief && artRelief) {
                        relief[o] += (noise3(p.rest[0] * 2400, p.rest[1] * 2400, p.rest[2] * 2400) - 0.5) * 0.000022;
                        texelMap[o] = texel;
                    }
                    if (photo) {
                        const col = Math.min(photoD - 1, Math.floor(cx * photoD / size));
                        let d = 0;
                        const baseIdx = photoRow + col;
                        if (photoW[0]) d += photoW[0] * (photoData[baseIdx] - 128);
                        if (photoW[1]) d += photoW[1] * (photoData[baseIdx + photoD] - 128);
                        if (photoW[2]) d += photoW[2] * (photoData[baseIdx + photoD * 2] - 128);
                        if (photoW[3]) d += photoW[3] * (photoData[baseIdx + photoD * 3] - 128);
                        if (photoW[4]) d += photoW[4] * (photoData[baseIdx + photoD * 4] - 128);
                        if (photoW[5]) d += photoW[5] * (photoData[baseIdx + photoD * 5] - 128);
                        // Brightness in the photo's sRGB, made linear.
                        const px = 1 + d * photoK;
                        const f = px <= 0.2 ? PHOTO_POW_LUT[0] : px >= 2.2 ? Math.pow(px, 2.2) : PHOTO_POW_LUT[((px - 0.2) * 2048 + 0.5) | 0];
                        rgb[0] *= f; rgb[1] *= f; rgb[2] *= f;
                    }
                    const o4 = o * 4;
                    data[o4] = toByte(rgb[0]); data[o4 + 1] = toByte(rgb[1]); data[o4 + 2] = toByte(rgb[2]); data[o4 + 3] = alpha;
                    filled[o] = inside ? 2 : 1;
                }
            }
        }
        // Empty texels take the skin color, so filtering at a seam never reads black.
        const fill = (furRgb || base).map(toByte);
        for (let o = 0; o < size * size; o++) if (!filled[o]) { data[o * 4] = fill[0]; data[o * 4 + 1] = fill[1]; data[o * 4 + 2] = fill[2]; data[o * 4 + 3] = fur ? 0 : 255; }
        const picture = { width: size, height: size, data, name: (options && options.name) || (layout ? 'bodyart.png' : 'skin.png') };
        if (relief) {
            const pixels = new Uint8Array(size * size * 4), fixed = (scaleRelief?1.8:s.genitalDetail?(s.genitalDetail.female ? 0.16 : 0.12):1.8) / size;
            for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                const o = y * size + x, center = relief[o], texel = texelMap ? texelMap[o] : fixed;
                const sample = (x, y) => { const i = y * size + x; return filled[i] ? relief[i] : center; };
                const dx = (sample(Math.min(size - 1, x + 1), y) - sample(Math.max(0, x - 1), y)) / (2 * texel);
                const dy = (sample(x, Math.min(size - 1, y + 1)) - sample(x, Math.max(0, y - 1))) / (2 * texel);
                const length = Math.hypot(dx, dy, 1), at = o * 4;
                pixels[at] = Math.round((0.5 - dx / length * 0.5) * 255);
                pixels[at + 1] = Math.round((0.5 + dy / length * 0.5) * 255);
                pixels[at + 2] = Math.round((0.5 + 0.5 / length) * 255); pixels[at + 3] = 255;
            }
            picture.normal = { width: size, height: size, data: pixels, name: layout ? 'bodyart-relief.png' : scaleRelief?'skin-scales-normal.png':'genital_n.png' };
        }
        if (furHeight) {
            // The relief at half the picture's size, how high the hair stands in its fourth channel.
            const half = size >> 1, pixels = new Uint8Array(half * half * 4), h = (x, y) => { const i = (Math.max(0, Math.min(half - 1, y)) * 2 * size + Math.max(0, Math.min(half - 1, x)) * 2) * 2; return (furHeight[i] + furHeight[i + 2] + furHeight[i + size * 2] + furHeight[i + size * 2 + 2]) / 4; };
            for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
                const dx = (h(x + 1, y) - h(x - 1, y)) * 0.9, dy = (h(x, y + 1) - h(x, y - 1)) * 0.9, l = 1 / Math.sqrt(dx * dx + dy * dy + 1), at = (y * half + x) * 4, i = (y * 2 * size + x * 2) * 2;
                pixels[at] = Math.round((0.5 - dx * l * 0.5) * 255); pixels[at + 1] = Math.round((0.5 + dy * l * 0.5) * 255); pixels[at + 2] = Math.round((0.5 + l * 0.5) * 255);
                pixels[at + 3] = Math.round(255 * Math.max(0, Math.min(1, 0.5 + 1.15 * h(x, y))) * Math.min(1, furHeight[i + 1] * 1.5));
            }
            picture.normal = { width: half, height: half, data: pixels, name: 'skin-fur-relief.png' };
        }
        if (glowMap) {
            const pixels = new Uint8Array(size * size * 4);
            for (let o = 0; o < size * size; o++) { pixels[o * 4] = toByte(Math.min(1, glowMap[o * 3])); pixels[o * 4 + 1] = toByte(Math.min(1, glowMap[o * 3 + 1])); pixels[o * 4 + 2] = toByte(Math.min(1, glowMap[o * 3 + 2])); pixels[o * 4 + 3] = 255; }
            picture.emissive = { width: size, height: size, data: pixels, name: layout ? 'bodyart-glow.png' : 'skin-glow.png' };
        }
        // The art's finer charts, painted the same way (RRCharacterModel lays them on a part of their own).
        if (art && !layout && options.detail && options.detail.size) {
            const L = Art.detailLayout(pack, artLayers, options.bodyArtPictures instanceof Map ? options.bodyArtPictures : new Map(Object.entries(options.bodyArtPictures || {})), options.detail.size);
            if (L) {
                const d = paint(pack, skinHex, settings, Object.assign({}, options, { size: L.size, layout: L, detail: null, name: 'bodyart.png' }));
                d.layout = L;
                picture.detail = d;
            }
        }
        return picture;
    }

    // ── eyes ──────────────────────────────────────────────────────────────
    const PUPILS = [['round', 'Round'], ['slit', 'Slit'], ['goat', 'Bar'], ['none', 'None']];
    // No painted catchlight by default: the eye's wet surface reflects the scene's own lights.
    const DEFAULT_EYES = Object.freeze({ color: '#6a4a2a', innerColor: '', pupil: 'round', sclera: '', size: 1.2, pupilSize: 1, limbal: 0.72, catchlight: false });
    // The picture holds two eyeballs; each iris is centered here, about 0.11 of the picture across.
    const IRIS = [[0.708, 0.259], [0.292, 0.671]], IRIS_R = 0.108, PUPIL_R = 0.042;

    function normalizeEyes(input) {
        const e = Object.assign({}, DEFAULT_EYES, input || {});
        if (!/^#[0-9a-f]{6}$/i.test(e.color || '')) e.color = DEFAULT_EYES.color;
        if (e.innerColor && !/^#[0-9a-f]{6}$/i.test(e.innerColor)) e.innerColor = '';
        if (e.sclera && !/^#[0-9a-f]{6}$/i.test(e.sclera)) e.sclera = '';
        if (!PUPILS.some(p => p[0] === e.pupil)) e.pupil = 'round';
        e.size = Math.max(0.5, Math.min(1.6, +e.size || 1));
        e.pupilSize = Math.max(0.3, Math.min(2.4, +e.pupilSize || 1));
        e.limbal = Math.max(0, Math.min(1, Number.isFinite(+e.limbal) ? +e.limbal : DEFAULT_EYES.limbal));
        e.catchlight = !!e.catchlight;
        return e;
    }

    /** Organic iris fiber height/detail at polar (r, ang), shared by albedo and iris normal map. */
    function irisField(r, ang) {
        const warp = Math.sin(ang * 9 + r * 3.2) * 0.22 + Math.sin(ang * 17 - r * 5.5) * 0.11;
        const coarse = Math.sin(ang * 34 + warp * 4.5 + r * 4.2);
        const medium = Math.sin(ang * 78 + Math.sin(ang * 13) * 2.4 - r * 6.0);
        const fine = Math.sin(ang * 165 + Math.cos(ang * 29) * 1.4);
        const crypt = Math.max(0, Math.sin(ang * 11 + r * 6.5) * Math.cos(ang * 19 - r * 4.0));
        const collarR = 0.44 + 0.055 * Math.sin(ang * 7 + Math.sin(ang * 13) * 0.8);
        const collarRidge = Math.exp(-(((r - collarR) / 0.085) ** 2));
        return { coarse, medium, fine, crypt, collarR, collarRidge };
    }

    /**
     * The eye picture recolored: `src` RGBA bytes of MakeHuman's brown eye
     * (any square size). Paints two-tone iris fibers, organic collarette,
     * crisp limbal ring, antialiased pupil, soft upper-eyelid shadow, and
     * warm-tinted scleral depth.
     */
    function paintEyes(src, size, settings) {
        const e = normalizeEyes(settings);
        const out = Uint8Array.from(src);
        const iris = Outfit.linear(e.color), sclera = e.sclera ? Outfit.linear(e.sclera) : null;
        // Natural central heterochromia: inner ring warms and lifts slightly unless overridden.
        const innerIris = e.innerColor
            ? Outfit.linear(e.innerColor)
            : [Math.min(1, iris[0] * 1.38 + 0.05), Math.min(1, iris[1] * 1.24 + 0.03), Math.min(1, iris[2] * 0.92 + 0.008)];
        const look = !!root.RR_FACE_LOOK;
        const irisR = IRIS_R * e.size * (look ? 1.1 : 1);
        const pxFeather = 2.2 / Math.max(64, size);
        // The eye's plain white: the picture's whites averaged just outside the iris.
        let plain = null;
        const white = () => {
            if (plain) return plain;
            const sum = [0, 0, 0];
            let count = 0;
            for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                const o = (y * size + x) * 4, best = Math.min(...IRIS.map(([cu, cv]) => Math.hypot((x + 0.5) / size - cu, (y + 0.5) / size - cv)));
                if (src[o + 3] < 128 || best < IRIS_R * 1.6 || best > IRIS_R * 2.2) continue;
                for (let k = 0; k < 3; k++) sum[k] += Math.min(1, srgb(src[o + k] / 255) * 1.56);
                count++;
            }
            return (plain = count ? sum.map(v => v / count) : [0.82, 0.80, 0.78]);
        };
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const o = (y * size + x) * 4;
            if (src[o + 3] < 128) continue;
            const u = (x + 0.5) / size, v = (y + 0.5) / size;
            let best = 9, du = 0, dv = 0;
            for (const [cu, cv] of IRIS) { const d = Math.hypot(u - cu, v - cv); if (d < best) { best = d; du = u - cu; dv = v - cv; } }
            const lum = (srgb(src[o] / 255) * 0.3 + srgb(src[o + 1] / 255) * 0.5 + srgb(src[o + 2] / 255) * 0.2);
            // Soft upper-eyelid ambient shadow (dv < 0 is top of eyeball in MakeHuman UV layout).
            const lidShadow = smooth(-irisR * 0.12, -irisR * 1.15, dv);
            const lidMul = [1 - 0.24 * lidShadow, 1 - 0.28 * lidShadow, 1 - 0.26 * lidShadow];
            let rgb = null;
            if (best < irisR * 1.09) {
                const r = best / irisR, ang = Math.atan2(dv, du);
                const f = irisField(r, ang);
                const detail = Math.min(1.55, 0.42 + lum * 7.8);
                const fibers = 0.80 + 0.14 * f.coarse + 0.12 * f.medium * (0.65 + 0.35 * f.coarse) + 0.06 * f.fine - 0.14 * f.crypt * smooth(0.35, 0.78, r);
                const innerMix = 1 - smooth(f.collarR - 0.11, f.collarR + 0.16, r);
                const base = mix(iris, innerIris, innerMix);
                const collar = 1 + 0.24 * f.collarRidge;
                // Crisp dark limbal ring + subtle bright lower-iris caustic scatter.
                const limbal = 1 - e.limbal * 0.78 * smooth(0.74, 0.985, r);
                const scatter = 1 + 0.16 * smooth(0.05, 0.75, dv / irisR) * (1 - smooth(0.7, 0.95, r));
                rgb = base.map((c, k) => c * detail * fibers * collar * limbal * scatter * lidMul[k]);
                // Soft-edged pupil (antialiased over ~2px so close-ups stay crisp).
                const pr = Math.min(irisR * 0.94, PUPIL_R * e.size * e.pupilSize);
                let pupilMask = 0;
                if (e.pupil === 'round') pupilMask = 1 - smooth(pr - pxFeather, pr + pxFeather, best);
                else if (e.pupil === 'slit') {
                    const halfW = pr * 0.28 * Math.sqrt(Math.max(0, 1 - (dv / (irisR * 0.95)) ** 2));
                    pupilMask = halfW > 0 ? 1 - smooth(halfW - pxFeather, halfW + pxFeather, Math.abs(du)) : 0;
                } else if (e.pupil === 'goat') {
                    const mV = 1 - smooth(pr * 0.35 - pxFeather, pr * 0.35 + pxFeather, Math.abs(dv));
                    const mH = 1 - smooth(irisR * 0.75 - pxFeather, irisR * 0.75 + pxFeather, Math.abs(du));
                    pupilMask = mV * mH;
                }
                if (pupilMask > 0) rgb = mix(rgb, [0.004, 0.004, 0.006], pupilMask);
                // Optional stylized painted catchlights.
                if (e.catchlight) {
                    const a = Math.hypot(du + irisR * 0.32, dv + irisR * 0.34), b = Math.hypot(du - irisR * 0.36, dv - irisR * 0.3);
                    if (a < irisR * 0.26) rgb = [1, 1, 1];
                    else if (b < irisR * 0.12) rgb = [0.9, 0.9, 0.92];
                }
                if (r > 0.98) {
                    const edgeBase = sclera
                        ? sclera.map(c => c * Math.min(1.2, 0.4 + lum * 1.2))
                        : [srgb(src[o] / 255), srgb(src[o + 1] / 255), srgb(src[o + 2] / 255)].map((c, k) => Math.min(1, c * [1.56, 1.54, 1.50][k] * lidMul[k]));
                    rgb = mix(rgb, edgeBase, smooth(0.98, 1.09, r));
                }
            } else if (sclera) {
                rgb = sclera.map((c, k) => c * Math.min(1.2, 0.4 + lum * 1.2) * lidMul[k]);
            } else {
                // Living sclera: softly lifted off MakeHuman's beige, with subtle warm corner falloff and upper-lid shadow.
                const src3 = [srgb(src[o] / 255), srgb(src[o + 1] / 255), srgb(src[o + 2] / 255)];
                rgb = src3.map((c, i) => Math.min(1, c * (look ? [1.3, 1.24, 1.2] : [1.58, 1.56, 1.52])[i]));
                const corner = smooth(irisR * 1.35, irisR * 3.1, best);
                rgb = rgb.map((c, i) => c * (1 - (look ? 0.38 : 0.22) * corner) * (1 + corner * [0.06, -0.03, -0.05][i]) * lidMul[i]);
                if (best < IRIS_R * 1.55) rgb = mix(white().map((c, i) => c * lidMul[i]), rgb, smooth(1.3, 1.55, best / IRIS_R));
            }
            if (!rgb) continue;
            out[o] = toByte(rgb[0]); out[o + 1] = toByte(rgb[1]); out[o + 2] = toByte(rgb[2]);
        }
        return out;
    }

    /**
     * Tangent-space normal map for the eyeball: flat smooth sclera and a
     * gently recessed, radially fibrous iris underneath the clearcoat cornea.
     */
    function paintEyeNormal(size, settings) {
        const e = normalizeEyes(settings);
        const look = !!root.RR_FACE_LOOK;
        const irisR = IRIS_R * e.size * (look ? 1.1 : 1);
        const pr = Math.min(irisR * 0.94, PUPIL_R * e.size * e.pupilSize);
        const out = new Uint8Array(size * size * 4);
        const heightAt = (u, v) => {
            let best = 9, du = 0, dv = 0;
            for (const [cu, cv] of IRIS) { const d = Math.hypot(u - cu, v - cv); if (d < best) { best = d; du = u - cu; dv = v - cv; } }
            if (best >= irisR * 1.02) return 0;
            const r = best / irisR, ang = Math.atan2(dv, du);
            const f = irisField(r, ang);
            const bowl = -0.55 * (1 - smooth(0.15, 0.98, r));
            const fiberH = (0.18 * f.coarse + 0.14 * f.medium + 0.08 * f.fine - 0.16 * f.crypt) * smooth(0.18, 0.34, r) * (1 - smooth(0.84, 1.0, r));
            const ridge = 0.22 * f.collarRidge;
            const pupilDip = e.pupil === 'round' ? -0.35 * (1 - smooth(pr * 0.85, pr * 1.15, best)) : 0;
            return (bowl + fiberH + ridge + pupilDip) * (1 - smooth(0.95, 1.02, r));
        };
        const eps = 1 / Math.max(64, size);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const o = (y * size + x) * 4;
            const u = (x + 0.5) / size, v = (y + 0.5) / size;
            let best = 9;
            for (const [cu, cv] of IRIS) { const d = Math.hypot(u - cu, v - cv); if (d < best) best = d; }
            if (best > irisR * 1.05) {
                out[o] = 128; out[o + 1] = 128; out[o + 2] = 255; out[o + 3] = 255;
                continue;
            }
            const hx = (heightAt(u + eps, v) - heightAt(u - eps, v)) * 2.4;
            const hy = (heightAt(u, v + eps) - heightAt(u, v - eps)) * 2.4;
            const inv = 1 / Math.hypot(hx, hy, 1);
            out[o] = Math.max(0, Math.min(255, Math.round((-hx * inv * 0.5 + 0.5) * 255)));
            out[o + 1] = Math.max(0, Math.min(255, Math.round((-hy * inv * 0.5 + 0.5) * 255)));
            out[o + 2] = Math.max(0, Math.min(255, Math.round((inv * 0.5 + 0.5) * 255)));
            out[o + 3] = 255;
        }
        return out;
    }

    const api = { loadDetailMaps, setDetailMaps, detailWeights, ageStep, wrinkles, fieldsOf: fields, HAIR_REGIONS, HAIR_PRESETS, BODY_HAIR_PATTERNS, DEFAULT_BODY_HAIR, normalizeBodyHair, hairDensity, hairField, hairCover, paintFur, PATTERNS, LOOKS, PATTERN_DEFAULTS, lookOf, PUPILS, DEFAULT_SKIN, DEFAULT_EYES, normalizeSkin, normalizeEyes, paint, paintEyes, paintEyeNormal, shadeSkin, genitalProfile, regionOf };
    Object.assign(api, { FINISHES, SURFACE_TEXTURES, normalizeSurface, surfaceTexture, applySurface });
    root.RRCharacterSkin = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
