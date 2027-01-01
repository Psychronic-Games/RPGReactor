/**
 * RRLampProp - Light fittings: what the light in a room comes from. A lit panel,
 * a downlight, a strip, a ring, a pendant and a caged bulkhead for the ceiling;
 * an up-and-down light, a light bar, a spotlight on an arm and a lantern for the
 * wall; a floor uplight and a warning beacon.
 *
 * Each carries its own light in model.json (its kind, aim, reach and beam), so a
 * lamp put on a map lights it, and where it hangs ("mount": "wall" or
 * "ceiling"). The glow it throws on the surface it is fixed to is a picture laid
 * there, which costs the game no light of its own.
 *
 * Built y up: a ceiling lamp's top is its ceiling, a wall lamp's back is at z = 0.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const Rand = need('RRPropRandom', './PropRandom.js');
    const Mesh = need('RRPropMesh', './PropMesh.js');
    const Paint = need('RRPropPaint', './PropPaint.js');
    const HS = need('RRHardSurface', './HardSurface.js');
    const K = need('RRWeaponKit', './WeaponKit.js');
    const { clamp, color, pick } = K;

    // w, h, d in meters (a round lamp is w across); hang is its cord; reach in tiles at its own size; spread the cone's width in degrees.
    const BASE = { w: 1, h: 0.3, d: 0.3, hang: 0, count: 3, tilt: 0, body: '#39434f', trim: '#8b98a6', glow: '#fff0d4', lit: true, reach: 11, spread: 80, power: 1.5, beam: true, haze: 0.6, shadow: false, spill: true, mood: 'steady', wear: 0.25, seed: 7 };
    const PRESETS = [
        ['panel', 'Ceiling panel', 'ceiling', { w: 1.7, d: 0.8, h: 0.13, count: 3, spread: 105, glow: '#e4f0ff' }],
        ['downlight', 'Downlight', 'ceiling', { w: 0.62, h: 0.34, count: 8, spread: 46, power: 2, reach: 14 }],
        ['strip', 'Strip light', 'ceiling', { w: 2.4, d: 0.26, h: 0.17, count: 2, spread: 118, power: 1.4, glow: '#dcecff' }],
        ['ring', 'Ring light', 'ceiling', { w: 2, h: 0.14, hang: 0.9, count: 4, spread: 110, power: 1.8, reach: 13, glow: '#e4f0ff' }],
        ['pendant', 'Hanging lamp', 'ceiling', { w: 0.8, h: 0.42, hang: 1.1, spread: 82, power: 1.8, glow: '#ffd9a0' }],
        ['cage', 'Caged lamp', 'ceiling', { w: 0.42, h: 0.42, count: 6, reach: 7, power: 1.1, glow: '#ffdca8' }],
        ['updown', 'Up and down light', 'wall', { w: 0.34, h: 0.62, d: 0.26, count: 4, spread: 62, reach: 8, power: 1.5, glow: '#ffe2b8' }],
        ['bar', 'Light bar', 'wall', { w: 0.3, h: 1.9, d: 0.17, count: 5, reach: 5, power: 0.9, beam: false, glow: '#8fe4ff' }],
        ['arm', 'Spotlight on an arm', 'wall', { w: 0.36, h: 0.5, d: 0.85, tilt: 25, spread: 48, power: 2, reach: 12 }],
        ['lantern', 'Wall lantern', 'wall', { w: 0.34, h: 0.55, d: 0.5, count: 4, reach: 6, power: 1.1, beam: false, mood: 'flicker', body: '#2b2622', trim: '#6b5a3c', glow: '#ffb860' }],
        ['uplight', 'Floor uplight', 'floor', { w: 0.7, h: 0.32, d: 0.5, count: 5, tilt: 20, spread: 50, power: 1.8, reach: 10, glow: '#cfe6ff' }],
        ['beacon', 'Warning beacon', 'wall', { w: 0.3, h: 0.34, d: 0.3, count: 6, reach: 5, power: 1.2, beam: false, mood: 'pulse', glow: '#ff4030' }]
    ];
    const IDS = PRESETS.map(p => p[0]), MOUNT = new Map(PRESETS.map(p => [p[0], p[2]])), BY_ID = new Map(PRESETS.map(p => [p[0], Object.assign({}, BASE, p[3])]));
    const ROUND = new Set(['downlight', 'ring', 'pendant', 'cage']), HUNG = new Set(['ring', 'pendant']), TILTED = new Set(['arm', 'uplight']), GLOBE = new Set(['cage', 'bar', 'lantern', 'beacon']);
    const COUNTS = { panel: ['Louvers', 0, 9], downlight: ['Cooling fins', 4, 16], strip: ['Brackets', 2, 6], ring: ['Cords', 3, 8], cage: ['Cage bars', 4, 12], updown: ['Grooves', 0, 9], bar: ['Clasps', 2, 12], lantern: ['Panes', 4, 8], uplight: ['Cooling fins', 0, 12], beacon: ['Cage bars', 4, 10] };
    const MOODS = [['steady', 'Steady'], ['pulse', 'Pulses'], ['flicker', 'Flickers']];

    function normalize(input) {
        const r = input && typeof input === 'object' ? input : {}, preset = pick(r.preset, IDS, 'panel'), base = BY_ID.get(preset), v = k => (r[k] !== undefined ? r[k] : base[k]), n = COUNTS[preset] || ['', 0, 16];
        return {
            kind: 'lamp', preset, w: clamp(v('w'), 0.12, 6, base.w), h: clamp(v('h'), 0.06, 4, base.h), d: clamp(v('d'), 0.06, 3, base.d), hang: clamp(v('hang'), 0, 6, base.hang), count: Math.round(clamp(v('count'), n[1], n[2], base.count)), tilt: clamp(v('tilt'), -60, 80, base.tilt),
            body: color(v('body'), base.body), trim: color(v('trim'), base.trim), glow: color(v('glow'), base.glow), lit: !!v('lit'),
            reach: clamp(v('reach'), 1, 40, base.reach), spread: clamp(v('spread'), 10, 160, base.spread), power: clamp(v('power'), 0.1, 4, base.power), beam: !!v('beam'), haze: clamp(v('haze'), 0.02, 1, base.haze), shadow: !!v('shadow'), spill: !!v('spill'),
            mood: pick(v('mood'), MOODS.map(m => m[0]), 'steady'), wear: clamp(v('wear'), 0, 1, base.wear), seed: Math.round(clamp(v('seed'), 0, 99999, 7))
        };
    }

    /** Brushed, slightly worn metal: a tileable picture of one color. */
    function metalPicture(name, hex, wear, seed) {
        const c = Paint.hex(hex), n1 = Paint.fractal(seed + 3, 5, 4), n2 = Paint.fractal(seed + 19, 48, 2);
        const pic = Paint.paint(128, 128, (u, v, out) => {
            const k = 1 - wear * 0.6 * Math.max(0, n1(u, v) - 0.45) * 2 + (n2(u * 0.15, v) - 0.5) * 0.16;
            for (let i = 0; i < 3; i++) out[i] = Math.max(0, Math.min(255, c[i] * k));
            out[3] = 255;
        }, 1);
        pic.name = name; pic.repeat = true;
        return pic;
    }
    /** What light falls on the surface a lamp is fixed to: a round pool, or the arch a lamp close to a wall throws. */
    function spillPicture(name, hex, arch) {
        const N = 128, c = Paint.hex(hex), data = new Uint8Array(N * N * 4);
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const u = (x + 0.5) / N * 2 - 1, v = (y + 0.5) / N;
            let a;
            if (arch) { const w = 0.16 + 0.78 * Math.sqrt(v); a = Math.exp(-Math.pow(Math.abs(u) / w, 3.2) * 2.4) * Math.pow(1 - v, 1.7) * Math.min(1, v / 0.05) * Math.min(1, (1 - Math.abs(u)) / 0.12); }
            else { const d = Math.min(1, Math.hypot(u, v * 2 - 1)); a = Math.pow(1 - d, 1.5) * 0.85; }
            data.set([c[0], c[1], c[2], Math.round(240 * a)], (y * N + x) * 4);
        }
        return { name, width: N, height: N, data };
    }
    function lay(mesh, size) {
        const P = mesh.positions, N = mesh.normals, uv = new Float32Array(P.length / 3 * 2);
        for (let i = 0; i < uv.length / 2; i++) {
            const nx = Math.abs(N[i * 3]), ny = Math.abs(N[i * 3 + 1]), nz = Math.abs(N[i * 3 + 2]);
            uv[i * 2] = (nx > nz && nx > ny ? P[i * 3 + 2] : P[i * 3]) / size; uv[i * 2 + 1] = (ny > nz && ny > nx ? P[i * 3 + 2] : P[i * 3 + 1]) / size;
        }
        mesh.uvs = uv;
        return mesh;
    }

    function build(recipe) {
        const r = normalize(recipe), { w, h, d, preset: p } = r, H = { Body: [], Trim: [], Dark: [], Glow: [], Lens: [] }, lights = [], spills = [];
        const box = (to, x, y, z, sx, sy, sz, c) => { const m = HS.chamferedBox([x, y, z], [sx, sy, sz], Math.min(c ?? 0.014, Math.min(sx, sy, sz) * 0.32)); H[to].push(m); return m; };
        const turned = (to, profile, sides, base, dir, hollow) => { if (hollow) profile = profile.concat([profile[0]]); const shut = profile[0][0] === profile[profile.length - 1][0] && profile[0][1] === profile[profile.length - 1][1]; const m = Mesh.lathe(profile, sides, { base, dir: dir || [0, -1, 0], sharp: 0.5, caps: !shut }); H[to].push(m); return m; };
        const tube = (to, pts, rad, sides) => { const m = K.tube(pts, rad, sides || 7); H[to].push(m); return m; };
        const screw = (x, y, z, dir) => turned('Trim', [[0.016, 0], [0.016, 0.006], [0.008, 0.011], [0, 0.011]], 6, [x, y, z], dir);
        const lit = r.lit ? 'Glow' : 'Lens';
        /** A light at a place, aimed `pitch` degrees up (-90 is down); a lamp with no aim shines all round. */
        const shine = (at, pitch, more) => lights.push(Object.assign(GLOBE.has(p) ? { at, type: 'point' } : { at, type: 'spot', yaw: 0, pitch, angle: r.spread }, { radius: r.reach, intensity: r.power }, more));
        /** A four-cornered picture: a corner, its u side and its v side. */
        const card = (arch, o, u, v) => {
            const n = K.vec.norm(K.vec.cross(u, v)), P = [o, K.vec.add(o, u), K.vec.add(K.vec.add(o, u), v), K.vec.add(o, v)];
            spills.push({ arch, mesh: { positions: Float32Array.from(P.flat()), normals: Float32Array.from([...n, ...n, ...n, ...n]), uvs: Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1]), index: Uint32Array.from([0, 1, 2, 0, 2, 3]) } });
        };
        /** The pool of light on the ceiling round a lamp, or on the wall behind one. */
        const pool = (sx, sy, on, cy) => on === 'wall' ? card(false, [-sx / 2, cy - sy / 2, 0.012], [sx, 0, 0], [0, sy, 0]) : card(false, [-sx / 2, -0.012, -sy / 2], [sx, 0, 0], [0, 0, sy]);
        // A hung lamp's canopy and cord, from the ceiling down to `y`.
        const canopy = (rad, y) => { turned('Trim', [[0, 0], [rad, 0], [rad, 0.02], [rad * 0.7, 0.05], [0.02, 0.06], [0, 0.06]], 16, [0, 0, 0]); tube('Dark', [[0, -0.05, 0], [0, y, 0]], 0.012, 6); };

        if (p === 'panel') {
            const t = Math.min(w, d) * 0.08;
            box('Body', 0, -h * 0.28, 0, w, h * 0.56, d, 0.02);
            for (const s of [-1, 1]) { box('Trim', 0, -h * 0.72, s * (d - t) / 2, w, h * 0.56, t, 0.012); box('Trim', s * (w - t) / 2, -h * 0.72, 0, t, h * 0.56, d - t * 2, 0.012); }
            box(lit, 0, -h * 0.66, 0, w - t * 2.2, h * 0.2, d - t * 2.2, 0.008);
            for (let i = 0; i < r.count; i++) box('Trim', (i - (r.count - 1) / 2) * (w - t * 2) / (r.count + 1 || 1), -h * 0.86, 0, 0.022, h * 0.24, d - t * 2, 0.005);
            if (r.count) box('Trim', 0, -h * 0.84, 0, w - t * 2, h * 0.18, 0.018, 0.004);
            for (const a of [-1, 1]) { box('Body', a * (w / 2 + 0.05), -h * 0.24, 0, 0.11, h * 0.46, d * 0.5, 0.012); for (const b of [-1, 1]) screw(a * (w - t) / 2, -h, b * (d - t) / 2); }
            shine([0, -h - 0.02, 0], -90); pool(w * 2.1, d * 2.9);
        } else if (p === 'downlight') {
            const R = w / 2;
            turned('Body', [[0, 0], [R * 0.86, 0], [R * 0.86, h * 0.2], [R * 0.7, h * 0.24], [R * 0.7, h * 0.78], [R * 0.78, h * 0.82]], 20, [0, 0, 0]);
            for (let i = 0; i < r.count; i++) { const a = i / r.count * Math.PI * 2; H.Body.push(HS.turn(HS.chamferedBox([R * 0.76, -h * 0.5, 0], [R * 0.16, h * 0.46, 0.018], 0.004), 'y', a, [0, 0, 0])); }
            turned('Trim', [[R * 0.62, h * 0.8], [R, h * 0.8], [R, h * 0.93], [R * 0.9, h], [R * 0.76, h], [R * 0.58, h * 0.72]], 24, [0, 0, 0], null, true);
            turned(lit, [[0, h * 0.8], [R * 0.36, h * 0.79], [R * 0.6, h * 0.73], [R * 0.6, h * 0.68]].reverse(), 20, [0, 0, 0]);
            shine([0, -h, 0], -90); pool(w * 3, w * 3);
        } else if (p === 'strip') {
            box('Body', 0, -h * 0.34, 0, w, h * 0.44, d * 0.6, 0.016);
            for (const s of [-1, 1]) H.Trim.push(HS.turn(HS.chamferedBox([0, -h * 0.6, s * d * 0.4], [w * 0.985, 0.014, d * 0.34], 0.004), 'x', s * 0.5, [0, -h * 0.6, s * d * 0.4]));
            const rad = Math.min(h * 0.2, d * 0.17); tube(lit, [[-w / 2 + 0.07, -h + rad, 0], [w / 2 - 0.07, -h + rad, 0]], rad, 10);
            for (const s of [-1, 1]) { box('Dark', s * (w / 2 - 0.035), -h + rad, 0, 0.07, rad * 2.5, rad * 2.5, 0.01); box('Trim', s * w / 2, -h * 0.4, 0, 0.03, h * 0.6, d * 0.68, 0.008); }
            for (let i = 0; i < r.count; i++) { const x = (i / (r.count - 1) - 0.5) * w * 0.7; box('Trim', x, -h * 0.07, 0, 0.09, h * 0.14, d * 0.9, 0.006); for (const s of [-1, 1]) screw(x, -h * 0.13, s * d * 0.38); }
            shine([0, -h - 0.02, 0], -90); pool(w * 1.5, Math.max(d * 7, 1));
        } else if (p === 'ring') {
            const R = w / 2, y = -r.hang, n = 40, t = Math.min(0.09, R * 0.16);
            // (Mesh.lathe from the axis: the ring's section, out, down, in and up again.)
            turned('Body', [[R - t, -y], [R, -y], [R, -y + h], [R - t, -y + h], [R - t, -y]], n, [0, 0, 0]);
            turned(lit, [[R - t * 0.84, -y + h - 0.004], [R - t * 0.84, -y + h + 0.018], [R - t * 0.16, -y + h + 0.018], [R - t * 0.16, -y + h - 0.004]].reverse(), n, [0, 0, 0], null, true);
            turned('Trim', [[R + 0.008, -y + h * 0.4], [R + 0.008, -y + h * 0.56], [R - 0.01, -y + h * 0.56]], n, [0, 0, 0], null, true);
            turned('Trim', [[0, 0], [R * 0.24, 0], [R * 0.24, 0.035], [R * 0.15, 0.07], [0, 0.07]], 20, [0, 0, 0]);
            for (let i = 0; i < r.count; i++) { const a = (i + 0.5) / r.count * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); tube('Dark', [[c * R * 0.17, -0.05, s * R * 0.17], [c * (R - t / 2), y + 0.01, s * (R - t / 2)]], 0.009, 5); box('Trim', c * (R - t / 2), y + 0.015, s * (R - t / 2), 0.05, 0.05, 0.05, 0.01); }
            box(lit, 0, -0.072, 0, R * 0.16, 0.012, R * 0.16, 0.004); shine([0, -0.085, 0], -90); pool(w * 1.5, w * 1.5);
        } else if (p === 'pendant') {
            const R = w / 2, y = -r.hang; canopy(0.11, y);
            turned('Trim', [[0, -y - 0.05], [0.05, -y - 0.05], [0.055, -y + h * 0.16], [0.09, -y + h * 0.2]], 14, [0, 0, 0]);
            turned('Body', [[0.085, -y + h * 0.14], [R * 0.34, -y + h * 0.22], [R * 0.72, -y + h * 0.46], [R * 0.95, -y + h * 0.8], [R, -y + h], [R * 0.965, -y + h], [R * 0.9, -y + h * 0.8], [R * 0.66, -y + h * 0.5], [R * 0.3, -y + h * 0.28], [0, -y + h * 0.24]], 28, [0, 0, 0]);
            turned('Trim', [[R * 0.99, -y + h - 0.012], [R * 1.02, -y + h - 0.012], [R * 1.02, -y + h + 0.014], [R * 0.95, -y + h + 0.014], [R * 0.95, -y + h - 0.006]], 28, [0, 0, 0], null, true);
            turned(lit, [[0.05, -y + h * 0.26], [0.06, -y + h * 0.4], [0.115, -y + h * 0.62], [0.09, -y + h * 0.84], [0, -y + h * 0.94]], 14, [0, 0, 0]);
            shine([0, y - h * 0.9, 0], -90);
        } else if (p === 'cage' || p === 'beacon') {
            // The same lamp hung from a ceiling, or standing out of a wall on its plate.
            const wall = p === 'beacon', R = w / 2, L = wall ? d : h, o = wall ? [0, h / 2, 0] : [0, 0, 0], dir = wall ? [0, 0, 1] : [0, -1, 0];
            const on = ([a, b, k]) => wall ? [a, h / 2 + b, k] : [a, -k, b];
            turned('Body', [[0, 0], [R, 0], [R, L * 0.1], [R * 0.84, L * 0.18], [R * 0.8, L * 0.3], [R * 0.66, L * 0.32]], 18, o, dir);
            turned(lit, [[R * 0.6, L * 0.3], [R * 0.6, L * 0.66], [R * 0.44, L * 0.84], [0, L * 0.9]], 16, o, dir);
            for (let i = 0; i < r.count; i++) { const a = i / r.count * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); tube('Trim', [[c * R * 0.84, s * R * 0.84, L * 0.2], [c * R * 0.82, s * R * 0.82, L * 0.66], [c * R * 0.5, s * R * 0.5, L * 0.93], [c * R * 0.14, s * R * 0.14, L * 0.98]].map(on), 0.011, 5); }
            turned('Trim', [[R * 0.84, L * 0.5], [R * 0.9, L * 0.5], [R * 0.9, L * 0.55], [R * 0.84, L * 0.55]], 18, o, dir, true);
            turned('Trim', [[0, L * 0.96], [R * 0.22, L * 0.96], [R * 0.22, L], [0, L]], 10, o, dir);
            for (const a of [-1, 1]) for (const b of [-1, 1]) { const q = on([a * R * 0.64, b * R * 0.64, L * 0.16]); screw(q[0], q[1], q[2], dir); }
            shine(on([0, 0, L * 1.1]), 0);
            if (wall) pool(w * 4, w * 4, 'wall', h / 2); else pool(w * 4, w * 4);
        } else if (p === 'updown') {
            box('Trim', 0, h / 2, d * 0.1, w * 0.72, h * 0.62, d * 0.2, 0.012);
            for (const s of [-1, 1]) box('Body', s * (w - 0.03) / 2, h / 2, d * 0.55, 0.03, h, d * 0.9, 0.01);
            box('Body', 0, h / 2, d * 0.93, w - 0.03, h, 0.035, 0.012); box('Body', 0, h / 2, d * 0.3, w - 0.05, h * 0.94, 0.03, 0.006);
            for (const s of [-1, 1]) { box(lit, 0, h / 2 + s * h * 0.4, d * 0.6, w - 0.075, 0.025, d * 0.56, 0.004); box('Trim', 0, h / 2 + s * h * 0.47, d * 0.965, w * 0.96, h * 0.045, 0.03, 0.006); }
            for (let i = 0; i < r.count; i++) box('Dark', 0, h * (0.5 + (i - (r.count - 1) / 2) * 0.52 / Math.max(1, r.count)), d * 0.95, w * 0.7, 0.016, 0.02, 0.003);
            // (One light, downward: upward its arch on the wall says it, at no cost.)
            shine([0, -h * 0.02, d * 0.6], -90);
            card(true, [-w * 2, h * 0.96, 0.012], [w * 4, 0, 0], [0, h * 2.3, 0]); card(true, [w * 2, h * 0.04, 0.012], [-w * 4, 0, 0], [0, -h * 2.3, 0]);
        } else if (p === 'bar') {
            box('Body', 0, h / 2, d * 0.18, w, h, d * 0.36, 0.02);
            for (const s of [-1, 1]) { box('Trim', s * (w * 0.42), h / 2, d * 0.5, w * 0.12, h * 0.96, d * 0.66, 0.01); box('Body', 0, h / 2 + s * (h / 2 - h * 0.03), d * 0.52, w, h * 0.06, d * 0.92, 0.014); }
            tube(lit, [[0, h * 0.06, d * 0.56], [0, h * 0.94, d * 0.56]], Math.min(w * 0.24, d * 0.3), 10);
            for (let i = 0; i < r.count; i++) { const y = h * (0.06 + 0.88 * (i + 0.5) / r.count); box('Trim', 0, y, d * 0.88, w * 0.86, 0.028, 0.02, 0.006); for (const s of [-1, 1]) box('Trim', s * w * 0.33, y, d * 0.72, 0.022, 0.028, d * 0.34, 0.005); }
            shine([0, h / 2, d + 0.16], 0); pool(w * 5, h * 1.5, 'wall', h / 2);
        } else if (p === 'arm') {
            box('Body', 0, h / 2, 0.02, w * 0.7, h, 0.04, 0.012); for (const s of [-1, 1]) screw(0, h / 2 + s * h * 0.4, 0.04, [0, 0, 1]);
            const L = d * 0.62, top = h * 0.92, rad = w * 0.42, a = (90 - r.tilt) * Math.PI / 180, dir = [0, -Math.sin(a), Math.cos(a)];
            tube('Trim', [[0, h * 0.3, 0.03], [0, h * 0.42, L * 0.5], [0, top, L * 0.86], [0, top, L]], 0.022, 8); tube('Trim', [[0, h * 0.78, 0.03], [0, h * 0.74, L * 0.62]], 0.014, 6);
            const c = [0, top, L], long = Math.max(0.2, w * 0.9);
            turned('Dark', [[0, -0.06], [0.05, -0.06], [0.05, 0.02], [0, 0.02]], 12, c, dir);
            turned('Body', [[0, 0], [rad * 0.5, 0.01], [rad * 0.62, long * 0.3], [rad, long * 0.72], [rad, long], [rad * 0.94, long], [rad * 0.9, long * 0.76], [rad * 0.5, long * 0.5], [0, long * 0.46]], 22, c, dir);
            turned('Trim', [[rad * 0.98, long * 0.88], [rad * 1.07, long * 0.88], [rad * 1.07, long * 0.97], [rad * 0.98, long * 0.97]], 22, c, dir, true);
            turned(lit, [[rad * 0.84, long * 0.78], [rad * 0.6, long * 0.84], [0, long * 0.88]], 20, c, dir);
            shine(K.vec.add(c, K.vec.mul(dir, long)), -90 + r.tilt); if (r.spill) card(true, [w * 2.4, h * 0.2, 0.012], [-w * 4.8, 0, 0], [0, -h * 3.4, 0]);
        } else if (p === 'lantern') {
            const z = d * 0.62, R = w / 2, n = r.count, y0 = 0.06, y1 = h * 0.62;
            box('Body', 0, h * 0.55, 0.015, w * 0.34, h * 0.8, 0.03, 0.008);
            tube('Trim', [[0, h * 0.5, 0.02], [0, h * 0.86, z * 0.35], [0, h * 1.02, z * 0.75], [0, h * 0.96, z]], 0.016, 7); tube('Trim', [[0, h * 0.97, z], [0, h * 0.84, z]], 0.01, 6);
            turned('Body', [[0, 0], [R * 0.4, 0], [R * 0.84, y0 * 0.6], [R * 0.84, y0]], n * 2, [0, y0 * 0, z], [0, 1, 0]); turned('Body', [[R * 1.06, 0], [R * 0.98, 0.02], [R * 0.3, h * 0.17], [R * 0.16, h * 0.23], [0, h * 0.24]], n * 2, [0, y1, z], [0, 1, 0]);
            for (let i = 0; i < n; i++) { const a = (i + 0.5) / n * Math.PI * 2, c = Math.cos(a) * R * 0.8, s = Math.sin(a) * R * 0.8; box('Body', c, (y0 + y1) / 2, z + s, 0.026, y1 - y0, 0.026, 0.005); }
            for (const k of [0.12, 0.88]) turned('Trim', [[R * 0.8, 0], [R * 0.86, 0], [R * 0.86, 0.022], [R * 0.8, 0.022]], n * 2, [0, y0 + (y1 - y0) * k, z], [0, 1, 0], true);
            turned(lit, [[0, 0], [R * 0.3, 0.01], [R * 0.34, (y1 - y0) * 0.5], [R * 0.16, (y1 - y0) * 0.8], [0, (y1 - y0) * 0.92]], 10, [0, y0 + 0.01, z], [0, 1, 0]);
            shine([0, (y0 + y1) / 2, z], 0); pool(w * 5, h * 3.2, 'wall', h * 0.4);
        } else {
            const a = (90 - r.tilt) * Math.PI / 180, turn = m => HS.turn(m, 'x', a - Math.PI / 2, [0, h * 0.5, 0]);
            box('Dark', 0, 0.02, 0, w * 0.8, 0.04, d, 0.01); for (const s of [-1, 1]) { box('Trim', s * w * 0.46, h * 0.3, 0, 0.03, h * 0.58, 0.09, 0.008); tube('Trim', [[s * w * 0.48, h * 0.5, 0], [s * w * 0.42, h * 0.5, 0]], 0.035, 10); }
            const head = [HS.chamferedBox([0, h * 0.5, 0], [w * 0.84, h * 0.5, d * 0.7], 0.03), HS.chamferedBox([0, h * 0.77, 0], [w * 0.76, 0.04, d * 0.6], 0.008)];
            H.Body.push(turn(head[0])); H[lit].push(turn(head[1]));
            for (const s of [-1, 1]) { H.Trim.push(turn(HS.chamferedBox([0, h * 0.78, s * d * 0.33], [w * 0.88, 0.07, 0.035], 0.008))); H.Trim.push(turn(HS.chamferedBox([s * w * 0.41, h * 0.78, 0], [0.035, 0.07, d * 0.63], 0.008))); }
            for (let i = 0; i < r.count; i++) H.Body.push(turn(HS.chamferedBox([(i - (r.count - 1) / 2) * w * 0.7 / Math.max(1, r.count), h * 0.22, 0], [0.018, h * 0.12, d * 0.56], 0.004)));
            const dir = [0, Math.sin(a), Math.cos(a) * -1]; dir[2] = -Math.cos(a);
            shine([0, h * 0.5 + dir[1] * h * 0.34, dir[2] * h * 0.34], 90 - r.tilt, { yaw: 180 });
        }

        const textures = {}, P = {}, metal = (key, hex) => { const name = 'lamp-' + key + '.png'; textures[name] = metalPicture(name, hex, r.wear, r.seed); return name; };
        for (const key of ['Body', 'Trim']) for (const m of H[key]) lay(m, 0.7);
        if (H.Body.length) P.Body = { meshes: H.Body, look: { texture: metal('body', r.body), roughness: 0.45, metalness: 0.5 } };
        if (H.Trim.length) P.Trim = { meshes: H.Trim, look: { texture: metal('trim', r.trim), roughness: 0.3, metalness: 0.8 } };
        if (H.Dark.length) P.Dark = { meshes: H.Dark, look: { color: '#15191f', roughness: 0.6, metalness: 0.3 } };
        if (H.Glow.length) P.Glow = { meshes: H.Glow, look: { color: r.glow, emissive: r.glow, emissiveIntensity: 2.2, roughness: 0.3, metalness: 0 } };
        if (H.Lens.length) P.Lens = { meshes: H.Lens, look: { color: '#c8d0d8', roughness: 0.2, metalness: 0.1 } };
        if (r.lit && r.spill) for (const arch of [false, true]) {
            const meshes = spills.filter(s => s.arch === arch).map(s => s.mesh); if (!meshes.length) continue;
            const name = arch ? 'lamp-arch.png' : 'lamp-pool.png'; textures[name] = spillPicture(name, r.glow, arch);
            P[arch ? 'Soft arch' : 'Soft pool'] = { meshes, look: { texture: name, emissive: '#ffffff', emissiveTexture: name, emissiveIntensity: 0.9, roughness: 1, metalness: 0, blend: true, doubleSided: true } };
        }
        const marks = {}; if (r.lit) lights.forEach((l, i) => { marks['l' + i] = l.at; });
        const model = K.finish('lamp', r, P, marks, textures, { template: null, toWorld: q => q }), extra = {}, mount = MOUNT.get(p);
        const size = [0, 1, 2].map(k => { let lo = Infinity, hi = -Infinity; for (const part of model.parts) for (let i = k; i < part.positions.length; i += 3) { lo = Math.min(lo, part.positions[i]); hi = Math.max(hi, part.positions[i]); } return hi - lo; });
        const longest = Math.max(...size), round = v => Math.round(v * 1000) / 1000;
        if (mount !== 'floor') extra.mount = mount;
        // How much of its longest side a ceiling lamp hangs down: where it is put under a ceiling goes by it.
        if (mount === 'ceiling') extra.hang = round(size[1] / longest);
        if (r.lit) extra.effects = lights.map((l, i) => ({
            name: lights.length > 1 ? 'Light ' + (i + 1) : 'Light', type: 'light', trigger: 'always', occlude: false, anchor: { part: '', offset: model.markers['l' + i] },
            light: Object.assign({ type: l.type, color: r.glow, intensity: l.intensity, body: r.beam, haze: r.haze }, l.type === 'spot' ? { angle: l.angle, yaw: l.yaw, pitch: l.pitch } : {},
                // (A model's light grows with the model: two tiles long is its own size, a meter 1.6 tiles.)
                { radius: round(l.radius * 2 / (longest * 1.6)) }, r.shadow ? { shadow: true } : {}, r.mood === 'pulse' ? { pulse: { min: 0.15, max: 1, period: 80 } } : r.mood === 'flicker' ? { flicker: 0.25 } : {})
        }));
        model.markers = {};
        // Shown as it will be seen: a ceiling lamp from below, a wall lamp on its wall.
        const shown = mount === 'ceiling' ? { previewPitch: -0.42, previewHung: true } : mount === 'wall' ? { wall: { normal: [0, 0, 1], at: 0 } } : {};
        return Object.assign(model, shown, { sidecarExtra: extra, height: Math.max(0.05, size[1]) });
    }

    function random(seed, recipe, scope, keep) {
        const R = Rand.roll(seed), out = Object.assign({}, normalize(recipe)), all = !scope || scope === 'all', has = part => all || scope === part;
        if (all && !keep) { const preset = R.pick(IDS); Object.assign(out, BY_ID.get(preset), { preset }); }
        const base = BY_ID.get(out.preset), n = COUNTS[out.preset];
        if (has('shape')) { for (const k of ['w', 'h', 'd']) out[k] = +(base[k] * R.range(0.8, 1.3)).toFixed(2); if (base.hang) out.hang = +(base.hang * R.range(0.5, 1.6)).toFixed(2); if (n) out.count = R.int(Math.max(1, n[1]), n[2]); out.seed = Math.floor(R.range(0, 99999)); }
        if (has('details')) { out.wear = +R.range(0, 0.8).toFixed(2); out.spread = Math.round(base.spread * R.range(0.75, 1.25)); }
        if (has('colors')) { out.body = R.pick(['#39434f', '#22272e', '#59636f', '#8a8f96', '#2b2622', '#6a4a2c', '#e0e4e8']); out.trim = R.pick(['#8b98a6', '#c0a058', '#3a424c', '#b0703c']); out.glow = R.pick(['#fff0d4', '#ffd9a0', '#e4f0ff', '#8fe4ff', '#ffb860', '#cfe6ff']); }
        return normalize(out);
    }

    const api = { PRESETS, COUNTS, MOODS, normalize, build, random };
    root.RRLampProp = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    const Model = root.RRPropModel || (typeof require === 'function' ? require('./PropModel.js') : null);
    const Catalog = root.RRPropCatalog || (typeof require === 'function' ? require('./PropCatalog.js') : null);
    if (Model && Model.register) Model.register({ id: 'lamp', label: 'Light fitting', normalize, build, random, randomScopes: [Rand.SCOPES.all, Rand.SCOPES.shape, Rand.SCOPES.details, Rand.SCOPES.colors] });
    if (Catalog) {
        if (!Catalog.ICONS.lamp) Catalog.ICONS.lamp = '<path d="M12 2v5M6 14a6 6 0 0 1 12 0z"/><path d="M10 14a2 2 0 0 0 4 0M7 18l-1 3M12 18v3M17 18l1 3"/>';
        Catalog.category({ id: 'lightfittings', label: 'Light Fittings', order: 70, parent: 'gear' });
        for (const [id, label, mount] of PRESETS) Catalog.add({ id: 'lamp-' + id, category: 'lightfittings', label, icon: 'lamp', kind: 'lamp', keywords: 'lamp light fitting fixture lighting ' + mount + ' ' + label.toLowerCase(), start: () => normalize({ preset: id }), matches: r => r.preset === id });
        Catalog.ui('lamp', K.page({
            placeholder: 'Light fitting', PRESETS: PRESETS.map(p => [p[0], p[1]]), normalize, random, keep: ['wear', 'glow'], tabs: [['shape', 'Shape'], ['light', 'Light'], ['look', 'Look']],
            shape(r) {
                const n = COUNTS[r.preset], s = (path, label, range, step, format) => this._slider({ path, label, range, step, format: format || 'm' });
                let html = s('w', 'Width', [0.12, 6], 0.02) + s('h', 'Height', [0.06, 4], 0.02);
                if (!ROUND.has(r.preset)) html += s('d', 'Depth', [0.06, 3], 0.02);
                if (HUNG.has(r.preset)) html += s('hang', 'Cord length', [0.1, 6], 0.05);
                if (TILTED.has(r.preset)) html += s('tilt', 'Tilt', [-60, 80], 1, 'deg');
                if (n) html += s('count', n[0], [n[1], n[2]], 1, 'int');
                return html;
            },
            look(r, tab) {
                if (tab === 'look') return this._section('Materials') + this._color('body', 'Body') + this._color('trim', 'Trim') + this._slider({ path: 'wear', label: 'Wear', range: [0, 1] });
                let html = this._check('lit', 'Lights on');
                if (!r.lit) return html;
                html += this._color('glow', 'Light color') + this._slider({ path: 'power', label: 'Brightness', range: [0.1, 4], step: 0.1 }) + this._slider({ path: 'reach', label: 'Reach', range: [1, 40], step: 0.5, format: 'tiles' });
                if (!GLOBE.has(r.preset)) html += this._slider({ path: 'spread', label: 'Beam width', range: [10, 160], step: 1, format: 'deg' });
                html += this._section('Light') + this._tiles('lamp-mood', MOODS.map(([id, label]) => ({ id, label })), r.mood, 3);
                return html + this._check('beam', 'Visible beam') + (r.beam ? this._slider({ path: 'haze', label: 'Beam strength', range: [0.02, 1], step: 0.01 }) : '') + this._check('spill', 'Glow on the wall or ceiling') + this._check('shadow', 'Casts shadows');
            }
        }));
        const page = Catalog.UI && Catalog.UI.lamp, act = page && page.act;
        if (page) page.act = function(name, b) { if (name === 'lamp-mood') { this._replace(normalize(Object.assign({}, this.recipe, { mood: b.dataset.id }))); return; } return act.call(this, name, b); };
    }
})(typeof window !== 'undefined' ? window : globalThis);
