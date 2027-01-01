/**
 * RRWallProp - Wall fittings: what makes a plain wall look used. A maintenance
 * hatch, a power relay, an opened service panel, runs of cable and pipe, a
 * vent, a junction box, an emergency locker, a lamp, an intercom, a grab rail.
 *
 * Built standing against a wall: x along it, y up, z out of it, the back flat
 * at z = 0. Few triangles (150 to 1,500), since a corridor holds dozens: every
 * solid is a chamfered box or a short tube, and paint and scuffs are a picture.
 * Cable and pipe runs end square at the same heights at both ends, so one put
 * beside another reads as one long run.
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

    // [id, label, defaults]: w, h, d in meters; count is its pipes, cables, slats, fuses or lights.
    const BASE = { w: 1, h: 1, d: 0.14, count: 4, body: '#3d4856', trim: '#707e8e', accent: '#d08a2c', glow: '#46d8ff', lit: true, stripes: false, loose: false, upright: false, bolts: true, wear: 0.45, seed: 7 };
    const PRESETS = [
        ['hatch', 'Maintenance hatch', { w: 1.1, h: 1.3, d: 0.15, stripes: true, glow: '#ffb040' }],
        ['relay', 'Power relay', { w: 0.95, h: 1.35, d: 0.26, count: 3, glow: '#46d8ff' }],
        ['service', 'Open service panel', { w: 1.15, h: 0.95, d: 0.2, count: 6, loose: true, glow: '#5cf0a0' }],
        ['cables', 'Cable run', { w: 2, h: 0.42, d: 0.14, count: 5, bolts: false }],
        ['pipes', 'Pipe run', { w: 2, h: 0.55, d: 0.2, count: 3, body: '#5a6878', accent: '#b8542c' }],
        ['vent', 'Air vent', { w: 1.2, h: 0.7, d: 0.12, count: 6, lit: false }],
        ['junction', 'Junction box', { w: 0.5, h: 0.6, d: 0.2, count: 3, loose: true, glow: '#ff5040' }],
        ['locker', 'Emergency locker', { w: 0.75, h: 1.1, d: 0.28, body: '#a8322c', trim: '#d8dde4', stripes: true, glow: '#ff5040' }],
        ['lamp', 'Wall lamp', { w: 0.7, h: 0.2, d: 0.2, body: '#2c343e', glow: '#ffe2b0' }],
        ['intercom', 'Intercom', { w: 0.34, h: 0.5, d: 0.1, count: 6, glow: '#46d8ff' }],
        ['rail', 'Grab rail', { w: 1.6, h: 0.12, d: 0.16, body: '#c89a30', bolts: true, lit: false }]
    ];
    const IDS = PRESETS.map(p => p[0]), BY_ID = new Map(PRESETS.map(p => [p[0], Object.assign({}, BASE, p[2])]));
    /** What `count` counts in each, and how many: none where a style has nothing to count. */
    const COUNTS = { relay: ['Fuses', 1, 6], service: ['Wires in it', 2, 12], cables: ['Cables', 1, 10], pipes: ['Pipes', 1, 6], vent: ['Slats', 3, 14], junction: ['Cables', 1, 5], intercom: ['Buttons', 3, 12] };
    /** Cable colors: mostly dark, a coded one here and there. */
    const WIRES = ['#1f2329', '#2b323b', '#b8542c', '#1f2329', '#2e6e9e', '#c89a30', '#2b323b', '#8a2c2c', '#1f2329', '#3c7a50'];

    function normalize(input) {
        const r = input && typeof input === 'object' ? input : {}, preset = pick(r.preset, IDS, 'hatch'), base = BY_ID.get(preset), v = k => (r[k] !== undefined ? r[k] : base[k]);
        const n = COUNTS[preset] || ['', 1, 14];
        return {
            kind: 'wall', preset, w: clamp(v('w'), 0.2, 6, base.w), h: clamp(v('h'), 0.08, 4, base.h), d: clamp(v('d'), 0.05, 0.8, base.d), count: Math.round(clamp(v('count'), n[1], n[2], base.count)),
            body: color(v('body'), base.body), trim: color(v('trim'), base.trim), accent: color(v('accent'), base.accent), glow: color(v('glow'), base.glow),
            lit: !!v('lit'), stripes: !!v('stripes'), loose: !!v('loose'), upright: !!v('upright'), bolts: !!v('bolts'), wear: clamp(v('wear'), 0, 1, base.wear), seed: Math.round(clamp(v('seed'), 0, 99999, 7))
        };
    }

    /** Scuffed paint: a tileable picture of one color, its chips and streaks as strong as `wear`. */
    function paintPicture(name, hex, wear, seed) {
        const c = Paint.hex(hex), n1 = Paint.fractal(seed + 3, 6, 4), n2 = Paint.fractal(seed + 11, 24, 3), n3 = Paint.fractal(seed + 23, 40, 2);
        const pic = Paint.paint(256, 256, (u, v, out) => {
            const grime = n1(u, v), fine = n3(u, v * 0.4), chip = Math.max(0, n2(u, v) - (0.74 - wear * 0.12)) * 9 * wear;
            const k = 1 - wear * 0.5 * Math.max(0, grime - 0.42) * 2 + (fine - 0.5) * 0.14, b = Math.min(1, chip);
            for (let i = 0; i < 3; i++) out[i] = Math.max(0, Math.min(255, c[i] * k * (1 - b) + 148 * b));
            out[3] = 255;
        }, 1);
        pic.name = name; pic.repeat = true;
        return pic;
    }
    /** Hazard stripes at 45 degrees, tileable, scuffed. */
    function stripePicture(name, hex, wear, seed) {
        const c = Paint.hex(hex), n = Paint.fractal(seed + 31, 20, 3);
        const pic = Paint.paint(128, 128, (u, v, out) => {
            const on = ((u + v) * 2) % 1 < 0.5, k = 1 - wear * 0.7 * Math.max(0, n(u, v) - 0.45) * 2;
            for (let i = 0; i < 3; i++) out[i] = (on ? c[i] : 26) * k;
            out[3] = 255;
        }, 1);
        pic.name = name; pic.repeat = true;
        return pic;
    }
    /** The uvs of a mesh spread over the wall's face, `size` meters to a picture. */
    function lay(mesh, size) {
        const P = mesh.positions, N = mesh.normals, uv = new Float32Array(P.length / 3 * 2);
        for (let i = 0; i < uv.length / 2; i++) {
            const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], nx = Math.abs(N[i * 3]), ny = Math.abs(N[i * 3 + 1]), nz = Math.abs(N[i * 3 + 2]);
            uv[i * 2] = (nx > nz && nx > ny ? z : x) / size; uv[i * 2 + 1] = (ny > nz && ny > nx ? z : y) / size;
        }
        mesh.uvs = uv;
        return mesh;
    }

    function build(recipe) {
        const r = normalize(recipe), rnd = Rand.roll(r.seed * 13 + 5), { w, h, d } = r;
        const H = { Body: [], Trim: [], Accent: [], Stripe: [], Dark: [], Glow: [], Steel: [] }, wires = new Map();
        const box = (to, x, y, z, sx, sy, sz, c) => { const m = HS.chamferedBox([x, y, z], [sx, sy, sz], Math.min(c ?? 0.012, Math.min(sx, sy, sz) * 0.32)); H[to].push(m); return m; };
        /** A box standing off the wall from `z0` to `z1`. */
        const slab = (to, x, y, sx, sy, z0, z1, c) => box(to, x, y, (z0 + z1) / 2, sx, sy, z1 - z0, c);
        const tube = (pts, rad, sides) => K.tube(pts, rad, sides || 7);
        const bolt = (x, y, z, s) => H.Steel.push(Mesh.lathe([[s || 0.018, 0], [s || 0.018, 0.008], [(s || 0.018) * 0.6, 0.014], [0, 0.014]], 6, { base: [x, y, z], dir: [0, 0, 1] }));
        const corners = (x, y, sx, sy, z, s) => { if (r.bolts) for (const a of [-1, 1]) for (const b of [-1, 1]) bolt(x + a * sx / 2, y + b * sy / 2, z, s); };
        /** Four bars round an opening. */
        const frame = (to, x, y, sx, sy, t, z0, z1) => { for (const a of [-1, 1]) { slab(to, x + a * (sx - t) / 2, y, t, sy, z0, z1); slab(to, x, y + a * (sy - t) / 2, sx - t * 2, t, z0, z1); } };
        const wire = (i, pts, rad, sides) => { const c = WIRES[(i + r.seed) % WIRES.length]; if (!wires.has(c)) wires.set(c, []); wires.get(c).push(tube(pts, rad, sides || 6)); };
        const lamp = (x, y, z, sx, sy) => { slab('Dark', x, y, sx + 0.025, sy + 0.025, z - 0.012, z + 0.006, 0.004); if (r.lit) slab('Glow', x, y, sx, sy, z, z + 0.014, 0.004); };
        /** A cable hanging out of (x, y, z) and back in at (x2, y2), sagging and standing off the wall. */
        const droop = (i, x, y, x2, y2, z, sag, rad) => { const n = 8, pts = []; for (let k = 0; k <= n; k++) { const t = k / n, s = 4 * t * (1 - t); pts.push([x + (x2 - x) * t, y + (y2 - y) * t - sag * s, z + 0.09 * s]); } wire(i, pts, rad); };
        let light = null;
        const p = r.preset;

        if (p === 'hatch') {
            const t = Math.min(w, h) * 0.1;
            frame('Trim', 0, h / 2, w, h, t, 0, d * 0.62);
            slab('Body', 0, h / 2, w - t * 2.1, h - t * 2.1, 0, d * 0.42, 0.02);
            slab('Body', 0, h * 0.62, w - t * 4, h * 0.34, d * 0.42, d * 0.56, 0.014);
            corners(0, h / 2, w - t, h - t, d * 0.62);
            for (const y of [0.28, 0.76]) slab('Steel', -w / 2 + t * 1.05, h * y, t * 0.7, h * 0.12, d * 0.4, d * 0.78, 0.008);
            // The handle: a bar on two feet, and the lock's lamp over it.
            const hx = w / 2 - t * 2.3; for (const s of [-1, 1]) slab('Steel', hx, h * 0.34 + s * h * 0.075, 0.035, 0.035, d * 0.4, d * 0.86, 0.005);
            H.Steel.push(tube([[hx, h * 0.34 - h * 0.1, d * 0.88], [hx, h * 0.34 + h * 0.1, d * 0.88]], 0.017, 8));
            lamp(hx, h * 0.5, d * 0.42, 0.05, 0.022);
            if (r.stripes) slab('Stripe', -w * 0.06, h * 0.21, w - t * 5.6, h * 0.1, d * 0.4, d * 0.45, 0.002);
            for (let i = 0; i < 3; i++) slab('Dark', 0, h * (0.55 + i * 0.07), w * 0.42, h * 0.026, d * 0.55, d * 0.57, 0.002);
        } else if (p === 'relay') {
            const t = 0.05, ih = h * 0.62, y0 = h * 0.58;
            slab('Body', 0, h / 2, w, h, 0, d * 0.45, 0.025);
            frame('Trim', 0, y0, w * 0.88, ih, t, d * 0.45, d * 0.8);
            slab('Dark', 0, y0, w * 0.8, ih - t, d * 0.45, d * 0.49, 0.004);
            // Fuses: a lit tube between two turned caps, one beside another.
            for (let i = 0; i < r.count; i++) {
                const pitch = w * 0.72 / r.count, x = (i - (r.count - 1) / 2) * pitch, rad = Math.min(0.07, pitch * 0.27), yb = y0 - ih * 0.33, yt = y0 + ih * 0.33;
                for (const [y, s] of [[yb, 1], [yt, -1]]) H.Steel.push(Mesh.lathe([[0, 0], [rad * 1.35, 0], [rad * 1.35, 0.05], [rad * 1.05, 0.07], [0, 0.07]], 10, { base: [x, y, d * 0.72], dir: [0, s, 0], sharp: 0.5 }));
                H[r.lit ? 'Glow' : 'Dark'].push(tube([[x, yb + 0.06, d * 0.72], [x, yt - 0.06, d * 0.72]], rad * 0.8, 10));
                for (const f of [-0.12, 0.12]) H.Steel.push(tube([[x, y0 + ih * f - 0.008, d * 0.72], [x, y0 + ih * f + 0.008, d * 0.72]], rad * 0.95, 10));
            }
            slab('Trim', -w * 0.16, h * 0.13, w * 0.42, h * 0.13, d * 0.45, d * 0.55, 0.008);
            for (let i = 0; i < 4; i++) slab('Dark', -w * 0.31 + i * w * 0.1, h * 0.13, w * 0.05, h * 0.07, d * 0.55, d * 0.58, 0.003);
            slab('Accent', w * 0.27, h * 0.14, 0.05, h * 0.12, d * 0.45, d * 0.75, 0.01);
            corners(0, h / 2, w * 0.94, h * 0.95, d * 0.45, 0.014);
            if (r.stripes) slab('Stripe', 0, h * 0.94, w * 0.8, h * 0.04, d * 0.44, d * 0.47, 0.002);
            for (let i = 0; i < 3; i++) H.Dark.push(tube([[(i - 1) * w * 0.2, h - 0.02, d * 0.22], [(i - 1) * w * 0.2, h + 0.12, d * 0.22]], 0.032, 8));
        } else if (p === 'service') {
            const t = 0.05;
            frame('Trim', 0, h / 2, w, h, t, 0, d * 0.55);
            slab('Dark', 0, h / 2, w - t * 2, h - t * 2, 0, 0.012, 0.002);
            // The boards inside, some lit, and the door swung open beside them.
            const cols = 4, rows = 3;
            for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
                const cw = (w - t * 2) / cols, ch = (h - t * 2) / rows, x = -w / 2 + t + cw * (i + 0.5), y = t + ch * (j + 0.5), q = rnd.range(0, 1);
                if (q < 0.18) continue;
                slab(q > 0.72 ? 'Accent' : 'Body', x, y, cw * 0.78, ch * 0.7, 0.012, 0.03 + 0.05 * q, 0.006);
                if (r.lit) for (let e = 0; e < 3; e++) if (rnd.chance(0.55)) slab('Glow', x + (e - 1) * cw * 0.2, y - ch * 0.2, cw * 0.09, ch * 0.09, 0.03 + 0.05 * q, 0.036 + 0.05 * q, 0.001);
            }
            const door = [HS.chamferedBox([-(w - t) / 2, h / 2, 0.012], [w - t, h - t, 0.024], 0.006), HS.chamferedBox([-(w - t) * 0.86, h / 2, 0.045], [0.03, h * 0.2, 0.04], 0.006)];
            const a = -1.9, c = Math.cos(a), s = Math.sin(a), at = q => [q[0] * c + q[2] * s - w / 2 + t * 0.4 + 0, q[1], -q[0] * s + q[2] * c + d * 0.5], spin = q => [q[0] * c + q[2] * s, q[1], -q[0] * s + q[2] * c];
            // (Hinged on the left edge: turned about it, so it stands out into the room.)
            for (const m of door) { Mesh.transform(m, q => at([q[0] + (w - t), q[1], q[2]]).map((v, i) => i === 0 ? v - (w - t) * c : i === 2 ? v + (w - t) * s : v), spin); }
            H.Body.push(door[0]); H.Steel.push(door[1]);
            for (let i = 0; i < r.count; i++) { // (Its ends stand apart: a wire that came back to where it began folded through itself.)
                const x = rnd.range(-0.38, 0.38) * w, way = rnd.range(-0.3, 0.3), x2 = x + (Math.abs(way) < 0.1 ? (x > 0 ? -0.1 : 0.1) : x + way * w > w * 0.42 || x + way * w < -w * 0.42 ? -way : way) * w; droop(i, x, h * rnd.range(0.45, 0.85), x2, h * rnd.range(0.2, 0.6), 0.05, r.loose ? rnd.range(0.12, 0.4) * h : 0.05, 0.011); }
            corners(0, h / 2, w - t, h - t, d * 0.55, 0.012);
        } else if (p === 'cables' || p === 'pipes') {
            const pipe = p === 'pipes', n = r.count, pitch = h / n, rad = pipe ? Math.min(pitch * 0.36, d * 0.42) : Math.min(pitch * 0.3, 0.03), z = pipe ? Math.max(rad + 0.02, d * 0.55) : d * 0.5, clamps = Math.max(2, Math.round(w / 0.9) + 1);
            const cx = k => -w / 2 + w * (k + 0.5) / clamps;
            for (let i = 0; i < n; i++) {
                const y = pitch * (i + 0.5);
                if (pipe) {
                    const m = tube([[-w / 2, y, z], [w / 2, y, z]], rad * (i % 2 ? 0.72 : 1), 10); H[i % 3 === 1 ? 'Accent' : 'Body'].push(m);
                    // A flange where two lengths meet.
                    const fx = cx(i % clamps) + w * 0.25 / clamps, fr = rad * (i % 2 ? 0.72 : 1); H.Steel.push(tube([[fx - 0.022, y, z], [fx + 0.022, y, z]], fr * 1.32, 10));
                } else {
                    // Slack between its clamps, each cable its own; level at both ends, so runs join.
                    const pts = [[-w / 2, y, z]], sag = [];
                    for (let k = 0; k <= clamps; k++) sag.push(k === 0 || k === clamps ? 0 : rnd.range(0.01, 0.05) * (r.loose ? 2.4 : 1));
                    for (let k = 0; k < clamps; k++) { pts.push([cx(k), y, z]); if (k + 1 < clamps) for (const t of [0.25, 0.5, 0.75]) pts.push([cx(k) + (cx(k + 1) - cx(k)) * t, y - sag[k + 1] * 4 * t * (1 - t), z + 0.012 * Math.sin(i * 2 + k)]); }
                    pts.push([w / 2, y, z]); wire(i, pts, rad * rnd.range(0.7, 1.1), 7);
                }
            }
            for (let k = 0; k < clamps; k++) {
                slab('Trim', cx(k), h / 2, 0.07, h + 0.05, 0, Math.max(0.02, z - rad * 1.05), 0.006);
                if (!pipe) slab('Trim', cx(k), h / 2, 0.045, h + 0.02, z + rad * 0.75, z + rad * 1.35, 0.004);
                else for (let i = 0; i < n; i++) H.Trim.push(tube([[cx(k) - 0.02, pitch * (i + 0.5), z], [cx(k) + 0.02, pitch * (i + 0.5), z]], rad * (i % 2 ? 0.72 : 1) * 1.14, 10));
                if (r.bolts) for (const b of [-0.006, h + 0.006]) bolt(cx(k), b, Math.max(0.02, z - rad * 1.05), 0.012);
            }
            if (r.lit && !pipe) lamp(cx(0) + 0.1, h + 0.005, 0.02, 0.06, 0.02);
        } else if (p === 'vent') {
            const t = Math.min(w, h) * 0.1;
            frame('Trim', 0, h / 2, w, h, t, 0, d);
            slab('Dark', 0, h / 2, w - t * 1.6, h - t * 1.6, 0, d * 0.2, 0.002);
            for (let i = 0; i < r.count; i++) { const ih = h - t * 2, y = t + ih * (i + 0.5) / r.count; H.Body.push(HS.turn(HS.chamferedBox([0, y, d * 0.55], [w - t * 2, ih / r.count * 0.86, 0.014], 0.004), 'x', 0.62, [0, y, d * 0.55])); }
            slab('Trim', 0, h / 2, 0.03, h - t * 2, d * 0.7, d * 0.95, 0.005);
            corners(0, h / 2, w - t, h - t, d);
            if (r.lit) lamp(w / 2 - t * 1.8, t * 0.5, d, 0.05, 0.02);
        } else if (p === 'junction') {
            slab('Body', 0, h / 2, w, h, 0, d * 0.75, 0.025); slab('Trim', 0, h * 0.54, w * 0.8, h * 0.7, d * 0.75, d * 0.88, 0.014);
            if (r.stripes) slab('Stripe', 0, h * 0.27, w * 0.66, h * 0.09, d * 0.86, d * 0.9, 0.002);
            lamp(-w * 0.22, h * 0.76, d * 0.88, 0.04, 0.04); slab('Accent', w * 0.18, h * 0.6, 0.05, h * 0.2, d * 0.88, d, 0.008);
            corners(0, h * 0.54, w * 0.68, h * 0.6, d * 0.88, 0.012);
            // Conduits in at the top, cables out at the foot.
            for (let i = 0; i < r.count; i++) {
                const x = (i - (r.count - 1) / 2) * w * 0.8 / r.count;
                H.Steel.push(tube([[x, h - 0.01, d * 0.38], [x, h + 0.05, d * 0.38]], 0.032, 8));
                H.Trim.push(tube([[x, h + 0.04, d * 0.38], [x, h + 0.55, d * 0.38]], 0.022, 8));
                if (r.loose) wire(i, [[x, 0.01, d * 0.4], [x, -0.1, d * 0.42], [x + rnd.range(-0.05, 0.05), -0.26 - i * 0.05, d * 0.45], [x + rnd.range(-0.12, 0.12), -0.42 - i * 0.08, d * 0.3]], 0.013);
            }
        } else if (p === 'locker') {
            slab('Body', 0, h / 2, w, h, 0, d * 0.8, 0.03); slab('Body', 0, h / 2, w * 0.86, h * 0.88, d * 0.8, d * 0.92, 0.02);
            // A white cross plate, the window and the latch.
            slab('Trim', 0, h * 0.68, w * 0.44, w * 0.44, d * 0.92, d * 0.95, 0.004);
            slab('Accent', 0, h * 0.68, w * 0.32, w * 0.1, d * 0.94, d * 0.97, 0.002); slab('Accent', 0, h * 0.68, w * 0.1, w * 0.32, d * 0.94, d * 0.972, 0.002);
            slab('Steel', w * 0.33, h * 0.36, 0.05, h * 0.16, d * 0.92, d, 0.008);
            if (r.stripes) slab('Stripe', 0, h * 0.12, w * 0.76, h * 0.07, d * 0.91, d * 0.94, 0.002);
            for (const y of [0.25, 0.75]) slab('Steel', -w * 0.46, h * y, 0.04, h * 0.1, d * 0.78, d * 0.94, 0.006);
            lamp(-w * 0.28, h * 0.36, d * 0.92, 0.05, 0.05);
        } else if (p === 'lamp') {
            slab('Body', 0, h / 2, w, h, 0, d * 0.35, 0.015); slab('Body', 0, h * 0.86, w, h * 0.22, d * 0.3, d, 0.012);
            for (const s of [-1, 1]) slab('Trim', s * w * 0.47, h * 0.5, w * 0.05, h, d * 0.1, d * 0.96, 0.01);
            slab(r.lit ? 'Glow' : 'Dark', 0, h * 0.62, w * 0.86, h * 0.2, d * 0.42, d * 0.86, 0.012);
            if (r.lit) light = { at: [0, h * 0.35, d + 0.12], color: r.glow, radius: 3.2, intensity: 0.9 };
        } else if (p === 'intercom') {
            slab('Body', 0, h / 2, w, h, 0, d * 0.7, 0.02); slab('Dark', 0, h * 0.72, w * 0.76, h * 0.3, d * 0.7, d * 0.76, 0.004);
            if (r.lit) { slab('Glow', 0, h * 0.74, w * 0.62, h * 0.03, d * 0.76, d * 0.79, 0.001); slab('Glow', -w * 0.12, h * 0.67, w * 0.38, h * 0.02, d * 0.76, d * 0.79, 0.001); }
            for (let i = 0; i < r.count; i++) { const row = Math.floor(i / 3), x = (i % 3 - 1) * w * 0.25, rows = Math.ceil(r.count / 3); slab(i === r.count - 1 ? 'Accent' : 'Trim', x, h * (0.46 - 0.36 * (row + 0.5) / rows), w * 0.18, h * 0.26 / rows, d * 0.7, d, 0.006); }
        } else {
            const rad = Math.min(h * 0.24, d * 0.2), z = d - rad;
            H.Body.push(tube([[-w / 2 + 0.05, h / 2, z], [w / 2 - 0.05, h / 2, z]], rad, 10));
            const feet = Math.max(2, Math.round(w / 1.4) + 1);
            for (let i = 0; i < feet; i++) { const x = -w / 2 + 0.09 + (w - 0.18) * i / (feet - 1); slab('Trim', x, h / 2, h * 0.9, h, 0, 0.022, 0.006); H.Steel.push(tube([[x, h / 2, 0.02], [x, h / 2, z]], rad * 0.8, 8)); if (r.bolts) for (const s of [-1, 1]) bolt(x, h / 2 + s * h * 0.34, 0.022, 0.01); }
            if (r.lit) slab('Glow', 0, h / 2, w * 0.8, 0.02, 0, 0.02, 0.004);
        }

        const textures = {}, P = {}, picture = (key, hex) => { const name = 'wall-' + key + '.png'; textures[name] = paintPicture(name, hex, r.wear, r.seed); return name; };
        const put = (name, look, size) => { if (!H[name].length) return; if (size) for (const m of H[name]) lay(m, size); P[name] = { meshes: H[name], look }; };
        put('Body', { texture: H.Body.length ? picture('body', r.body) : '', roughness: 0.5, metalness: 0.45 }, 0.9);
        put('Trim', { texture: H.Trim.length ? picture('trim', r.trim) : '', roughness: 0.38, metalness: 0.7 }, 0.9);
        put('Accent', { color: r.accent, roughness: 0.5, metalness: 0.2 });
        if (H.Stripe.length) { textures['wall-stripe.png'] = stripePicture('wall-stripe.png', r.accent, r.wear, r.seed); put('Stripe', { texture: 'wall-stripe.png', roughness: 0.6, metalness: 0.1 }, 0.24); }
        put('Dark', { color: '#14181e', roughness: 0.7, metalness: 0.3 });
        put('Steel', { color: '#9aa4b0', roughness: 0.32, metalness: 0.85 });
        put('Glow', { color: r.glow, emissive: r.glow, emissiveIntensity: 1.6, roughness: 0.3, metalness: 0 });
        let i = 0;
        for (const [c, meshes] of wires) P['Wire' + (++i)] = { meshes, look: { color: c, roughness: 0.55, metalness: 0.05 } };
        // Upright: a run that climbs the wall in place of lying along it.
        const up = r.upright && (p === 'cables' || p === 'pipes' || p === 'rail'), toWorld = up ? ([x, y, z]) => [-y, x, z] : q => q;
        // model.json says it hangs on a wall: the 3D view puts it flat against the one pointed at.
        return Object.assign(K.finish('wall', r, P, {}, textures, { template: null, toWorld, light }), { sidecarExtra: { mount: 'wall' } });
    }

    function random(seed, recipe, scope, keep) {
        const R = Rand.roll(seed), out = Object.assign({}, normalize(recipe)), all = !scope || scope === 'all', has = part => all || scope === part;
        if (all && !keep) { const preset = R.pick(IDS); Object.assign(out, BY_ID.get(preset), { preset }); }
        const base = BY_ID.get(out.preset), n = COUNTS[out.preset];
        if (has('shape')) { out.w = +(base.w * R.range(0.75, 1.4)).toFixed(2); out.h = +(base.h * R.range(0.8, 1.3)).toFixed(2); if (n) out.count = R.int(n[1], n[2]); out.seed = Math.floor(R.range(0, 99999)); }
        if (has('details')) { out.stripes = R.chance(0.45); out.loose = R.chance(0.5); out.bolts = R.chance(0.8); out.lit = R.chance(0.8); out.wear = +R.range(0.1, 0.9).toFixed(2); }
        if (has('colors')) { out.body = R.pick(['#3d4856', '#59636f', '#2c343e', '#6d6a60', '#8a8f96', '#4a5548', '#a8322c', '#b08a30']); out.trim = R.pick(['#707e8e', '#9aa4b0', '#3a424c', '#c0a058']); out.accent = R.pick(['#d08a2c', '#b8322c', '#e0c030', '#2e7ea8']); out.glow = R.pick(Rand.PALETTES.glow); }
        return normalize(out);
    }

    const api = { PRESETS, COUNTS, normalize, build, random };
    root.RRWallProp = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    const Model = root.RRPropModel || (typeof require === 'function' ? require('./PropModel.js') : null);
    const Catalog = root.RRPropCatalog || (typeof require === 'function' ? require('./PropCatalog.js') : null);
    if (Model && Model.register) Model.register({ id: 'wall', label: 'Wall fitting', normalize, build, random, randomScopes: [Rand.SCOPES.all, Rand.SCOPES.shape, Rand.SCOPES.details, Rand.SCOPES.colors] });
    if (Catalog) {
        if (!Catalog.ICONS.wallfit) Catalog.ICONS.wallfit = '<rect x="4" y="3" width="16" height="18" rx="1.5"/><rect x="7" y="6" width="10" height="7" rx="1"/><path d="M8 17h5M16 16v3"/>';
        Catalog.category({ id: 'wallfittings', label: 'Wall Fittings', order: 71, parent: 'gear' });
        for (const [id, label] of PRESETS) Catalog.add({ id: 'wall-' + id, category: 'wallfittings', label, icon: 'wallfit', kind: 'wall', keywords: 'wall fitting panel ship station sci-fi industrial greeble ' + label.toLowerCase(), start: () => normalize({ preset: id }), matches: r => r.preset === id });
        Catalog.ui('wall', K.page({
            placeholder: 'Wall fitting', PRESETS: PRESETS.map(p => [p[0], p[1]]), normalize, random, keep: ['wear'],
            shape(r) {
                const n = COUNTS[r.preset], run = r.preset === 'cables' || r.preset === 'pipes' || r.preset === 'rail';
                let html = this._slider({ path: 'w', label: run ? 'Length' : 'Width', range: [0.2, 6], step: 0.05, format: 'm' }) + this._slider({ path: 'h', label: 'Height', range: [0.1, 4], step: 0.05, format: 'm' }) + this._slider({ path: 'd', label: 'Depth', range: [0.05, 0.8], step: 0.01, format: 'm' });
                if (n) html += this._slider({ path: 'count', label: n[0], range: [n[1], n[2]], step: 1, format: 'int' });
                if (run) html += this._check('upright', 'Climbs the wall');
                return html;
            },
            look(r) {
                let html = this._section('Materials') + this._color('body', 'Body') + this._color('trim', 'Trim') + this._color('accent', 'Accent') + this._check('lit', 'Lights on');
                if (r.lit) html += this._color('glow', 'Glow');
                html += this._slider({ path: 'wear', label: 'Wear', range: [0, 1] }) + this._check('bolts', 'Bolts');
                if (['hatch', 'relay', 'junction', 'locker'].includes(r.preset)) html += this._check('stripes', 'Warning stripes');
                if (['service', 'cables', 'junction'].includes(r.preset)) html += this._check('loose', 'Loose cables');
                return html;
            }
        }));
    }
})(typeof window !== 'undefined' ? window : globalThis);
