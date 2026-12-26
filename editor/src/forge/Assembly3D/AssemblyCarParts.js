/**
 * RRAssemblyCarParts - road cars for the 3D Assembly Builder, drawn in tiles (about 0.6 m) like the city parts.
 *
 * One maker draws them all from a table of outlines: a skinned body with true wheel arches and rounded ends, a cabin of
 * pillars and set-in panes over real seats and a dashboard, and lamps, shut lines and trim laid on the skin itself.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const VP = need('RRAssemblyVehicleParts', './AssemblyVehicleParts.js');
    const { meshOf, turned, ringed, rod, tube, loft, box } = VP.tools;
    const TAU = Math.PI * 2, lerp = (a, b, t) => a + (b - a) * t, both = fn => { fn(1); fn(-1); };

    /** Sizes in tiles: width with mirrors, height, length. */
    const PARTS = [
        { id: 'city_sedan', label: 'City car', icon: 'car', size: [3.6, 2.56, 7.8], color: '#a8261f' },
        { id: 'city_hatch', label: 'Hatchback', icon: 'car', size: [3.5, 2.62, 6.9], color: '#2f6fa8' },
        { id: 'city_suv', label: 'Family SUV', icon: 'car', size: [3.8, 2.95, 7.9], color: '#59636b' },
        { id: 'sports_coupe', label: 'Sports coupe', icon: 'car', size: [3.7, 2.24, 7.5], color: '#e0a21a' },
        { id: 'pickup_truck', label: 'Pickup truck', icon: 'cargo', size: [4.0, 3.1, 9.1], color: '#33465c' },
        { id: 'delivery_van', label: 'Delivery van', icon: 'cargo', size: [4.0, 4.3, 9.7], color: '#e4e6e6' },
        { id: 'alloy_wheel', label: 'Alloy road wheel', icon: 'wheel', size: [0.5, 1.14, 1.14], color: '#b9c0c6' },
        { id: 'car_seat', label: 'Car seat', icon: 'chair', size: [0.95, 1.5, 1.15], color: '#33363c' }
    ].map(p => ({ cat: 'vehicle', mat: p.id === 'car_seat' ? 'smooth' : 'gloss', ...p }));
    const BY_ID = new Map(PARTS.map(p => [p.id, p]));

    //-------------------------------------------------------------------------
    // Surfaces

    /** A smooth curve through [at, value] rows, flat past its ends, never past its own points. */
    function curve(rows) {
        const R = rows.slice().sort((a, b) => a[0] - b[0]), n = R.length, d = [], m = [];
        for (let i = 0; i + 1 < n; i++) d.push((R[i + 1][1] - R[i][1]) / (R[i + 1][0] - R[i][0]));
        for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]));
        return x => {
            if (x <= R[0][0]) return R[0][1];
            if (x >= R[n - 1][0]) return R[n - 1][1];
            let i = 0; while (x > R[i + 1][0]) i++;
            const h = R[i + 1][0] - R[i][0], t = (x - R[i][0]) / h, t2 = t * t, t3 = t2 * t;
            return (2 * t3 - 3 * t2 + 1) * R[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * R[i + 1][1] + (t3 - t2) * h * m[i + 1];
        };
    }
    /** A sheet over us x vs, its faces turned to look along `out` (a direction), `inward` to a line along x or `away` from a point. */
    function grid(us, vs, at, { out, inward, away, keep, crease, normal, polish } = {}) {
        const points = [], norms = [], tris = [], w = vs.length;
        for (const u of us) for (const v of vs) { points.push(at(u, v)); if (normal) norms.push(normal(u, v)); }
        for (let i = 0; i + 1 < us.length; i++) for (let j = 0; j + 1 < w; j++) {
            if (keep && !keep((us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2)) continue;
            const q = [i * w + j, i * w + j + 1, (i + 1) * w + j + 1, (i + 1) * w + j];
            for (const t of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) {
                const [a, b, c] = t.map(k => points[k]), x = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], y = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
                const n = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
                if (Math.hypot(n[0], n[1], n[2]) < 1e-8) continue;
                const o = out || (away ? [a[0] - away[0], a[1] - away[1], a[2] - lerp(away[2], a[2], 0.55)] : null) || [0, inward[1] - (a[1] + c[1]) / 2, inward[2] - (a[2] + c[2]) / 2];
                tris.push(n[0] * o[0] + n[1] * o[1] + n[2] * o[2] < 0 ? [t[0], t[2], t[1]] : t);
            }
        }
        if (!tris.length) return null;
        const mesh = meshOf(points, tris, crease === undefined ? 0.6 : crease, false); return normal ? polish(mesh, tris, norms) : mesh;
    }
    const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
    /** Sorted numbers without near twins. */
    const sorted = list => list.slice().sort((a, b) => a - b).filter((v, i, L) => !i || v - L[i - 1] > 1e-4);
    /** A soft cushion: a block with its long edges rounded off, tipped back by `lean`. */
    function cushion([x, y, z], [w, h, d], lean = 0) {
        const r = Math.min(h, d) * 0.42, c = Math.cos(lean), s = Math.sin(lean), ring = k => {
            const pts = [], hw = w / 2 * (k === 0 || k === 3 ? 0.97 : 1), pull = k === 0 || k === 3 ? r * 0.55 : 0, X = [-hw, -hw + r * 0.5, hw - r * 0.5, hw][k];
            for (const [sy, sz, a0] of [[1, 1, 0], [1, -1, 1], [-1, -1, 2], [-1, 1, 3]]) for (let q = 0; q <= 3; q++) {
                const a = (a0 + q / 3) * Math.PI / 2, py = sy * (h / 2 - r) + Math.sin(a) * (r - pull), pz = sz * (d / 2 - r) + Math.cos(a) * (r - pull);
                pts.push([x + X, y + py * c + pz * s, z - py * s + pz * c]);
            }
            return pts;
        };
        return loft([0, 1, 2, 3].map(ring), { crease: 0.45 });
    }

    //-------------------------------------------------------------------------
    // Pieces

    /** A road wheel of radius `r` about (x, r, z), its face on the side of `s`. */
    function wheel(add, x, z, r, s, { spokes = 5, wide = 0.42, rim = 'chrome', steel = false } = {}) {
        const h = wide / 2, k = r / 0.56, R = 0.395 * k, at = [x, r, z];
        // Tyre: beads, sidewalls that bulge, shoulders, three grooves round the tread.
        add('rubber', ringed([[R, -h * 0.8], [R + 0.03, -h * 0.98], [r * 0.86, -h * 1.04], [r * 0.955, -h * 0.94], [r * 0.99, -h * 0.76], [r, -h * 0.55], [r * 0.97, -h * 0.5], [r * 0.97, -h * 0.42], [r, -h * 0.37], [r, -h * 0.06], [r * 0.97, 0], [r, h * 0.06], [r, h * 0.37], [r * 0.97, h * 0.42], [r * 0.97, h * 0.5], [r, h * 0.55], [r * 0.99, h * 0.76], [r * 0.955, h * 0.94], [r * 0.86, h * 1.04], [R + 0.03, h * 0.98], [R, h * 0.8]], 44, 'x', at, 0.55));
        for (const q of [0.74, 0.8]) add('rubber', ringed([[r * q, s * h * 1.0], [r * q + 0.012, s * h * 1.0], [r * q + 0.006, s * (h * 1.0 + 0.016)]], 44, 'x', at, 0.2));
        // Rim: lip, barrel, a brake disc with its caliper, spokes, hub and nuts.
        add(rim, ringed([[R + 0.012, s * h * 0.86], [R + 0.012, s * h * 0.99], [R - 0.022, s * h * 0.99], [R - 0.04, s * h * 0.78], [R - 0.045, -s * h * 0.7], [R + 0.005, -s * h * 0.8]], 44, 'x', at, 0.5));
        add('steel', turned([[0.01, s * h * 0.04], [R * 0.78, s * h * 0.04], [R * 0.78, -s * h * 0.12], [0.01, -s * h * 0.12]], 32, 'x', at, 0.5));
        add('dark', turned([[R - 0.04, -s * h * 0.6], [0.01, -s * h * 0.6]], 20, 'x', at, 0.5));
        add('red', box([x + s * h * 0.05, r + R * 0.12, z - R * 0.62], [h * 0.42, R * 0.62, R * 0.28], 0.02));
        const face = s * h * 0.72, arms = steel ? 8 : spokes;
        for (let i = 0; i < arms; i++) for (const o of steel ? [0] : [-0.13, 0.13]) {
            const a = i / arms * TAU + Math.PI / 2, ring = (q, w, t, out) => { const c = Math.cos(a + o * (1.25 - q / R)), n = Math.sin(a + o * (1.25 - q / R)); return [[-w, 0], [-w * 0.6, t], [w * 0.6, t], [w, 0], [w, -t * 1.6], [-w, -t * 1.6]].map(([u, d]) => [x + face + s * (d + out), r + n * q + c * u, z + c * q - n * u]); };
            add(rim, loft([ring(R * 0.16, 0.05 * k, 0.022, 0.01), ring(R * 0.55, (steel ? 0.07 : 0.034) * k, 0.02, -0.004), ring(R * 0.97, (steel ? 0.06 : 0.042) * k, 0.016, 0.012)], { crease: 0.4 }));
        }
        add(rim, turned([[0.01, s * 0.03], [R * 0.17, s * 0.03], [R * 0.26, s * 0.012], [R * 0.28, -s * 0.05], [0.01, -s * 0.05]], 18, 'x', [x + face, r, z], 0.5));
        add('dark', turned([[0.01, s * 0.04], [R * 0.13, s * 0.036], [R * 0.13, s * 0.02]], 14, 'x', [x + face, r, z], 0.5));
        for (let i = 0; i < 5; i++) { const a = (i + 0.5) / 5 * TAU; add('steel', turned([[0.022 * k, 0], [0.018 * k, s * 0.03], [0.002, s * 0.034]], 6, 'x', [x + face + s * 0.01, r + Math.sin(a) * R * 0.21, z + Math.cos(a) * R * 0.21], 0.3)); }
    }
    /**
     * Where someone `tall` tiles sits on a seat at (x, y floor, z): balls [x, y, z, radius] from hips to head to feet,
     * the back tipped by `lean`. The seats are drawn round this, and the cabins are measured against it.
     */
    function sitter(x, y, z, lean = 0.33, tall = 2.9) {
        const k = tall / 2.9, up = (d, l, from) => [from[0], from[1] + Math.cos(l) * d * k, from[2] - Math.sin(l) * d * k], hip = [x, y + 0.42, z - 0.2], chest = up(0.86, lean, hip), head = up(0.42, lean * 0.45, chest), knee = 0.3, balls = [[...hip, 0.17], [...up(0.45, lean, hip), 0.17], [...head, 0.2 * k]];
        for (const s of [1, -1]) balls.push([x + s * 0.24 * k, chest[1] - 0.05, chest[2], 0.13], [x + s * 0.32 * k, chest[1] - 0.45 * k, chest[2] + 0.2, 0.08], [x + s * 0.15, hip[1] + 0.35 * k * Math.sin(knee), hip[2] + 0.35 * k * Math.cos(knee), 0.1], [x + s * 0.17, hip[1] + 0.7 * k * Math.sin(knee), hip[2] + 0.7 * k * Math.cos(knee), 0.09], [x + s * 0.15, y + 0.12, hip[2] + 1.02 * k, 0.09]);
        return balls;
    }
    /** A front seat standing on (x, y, z), facing forward, its back tipped by `lean`. */
    function seat(add, x, y, z, w = 0.82, slot = 'cloth', lean = 0.33) {
        const up = (d, o = 0) => [y + 0.32 + Math.cos(lean) * d - Math.sin(lean) * o, z - 0.42 - Math.sin(lean) * d - Math.cos(lean) * o], b = up(0.5), h = up(1.2, -0.02), put = (at, size, l = 0) => add(slot, cushion(at, size, l), 'inside');
        put([x, y + 0.24, z + 0.02], [w * 0.72, 0.2, 0.92]); put([x, b[0], b[1]], [w * 0.7, 0.96, 0.18], lean); put([x, h[0], h[1]], [w * 0.4, 0.24, 0.13], lean * 0.8);
        both(s => { put([x + s * w * 0.41, y + 0.27, z + 0.02], [w * 0.2, 0.24, 0.86]); const e = up(0.46, -0.05); put([x + s * w * 0.4, e[0], e[1]], [w * 0.18, 0.78, 0.24], lean); const p = up(0.92), q = up(1.14); add('steel', rod([x + s * 0.07, p[0], p[1]], [x + s * 0.07, q[0], q[1]], 0.014, 5), 'inside'); });
        add('dark', box([x, y + 0.07, z], [w * 0.7, 0.13, 0.76], 0.03), 'inside');
    }
    /** A bench across `w`, for two or three. */
    function bench(add, y, z, w, lean = 0.33) {
        const up = d => [y + 0.32 + Math.cos(lean) * d, z - 0.42 - Math.sin(lean) * d], b = up(0.46), h = up(1.06), put = (at, size, l = 0) => add('cloth', cushion(at, size, l), 'inside');
        both(s => { put([s * w * 0.25, y + 0.22, z + 0.02], [w * 0.49, 0.22, 0.88]); put([s * w * 0.25, b[0], b[1]], [w * 0.49, 0.92, 0.18], lean); put([s * w * 0.27, h[0], h[1]], [0.34, 0.2, 0.12], lean * 0.8); });
    }

    //-------------------------------------------------------------------------
    // The car

    /** How wide the side stands at each part of its height, sill (0) to shoulder (1): a tucked sill, a hollow, a crease, a shoulder that rolls in. */
    const FLANK = curve([[0, 0.925], [0.06, 0.955], [0.14, 0.972], [0.3, 0.974], [0.46, 0.982], [0.58, 0.994], [0.635, 1], [0.66, 0.996], [0.74, 0.984], [0.86, 0.972], [0.94, 0.955], [1, 0.922]]);
    const SIDE = [0, 0.04, 0.07, 0.089, 0.0935, 0.1045, 0.109, 0.14, 0.2, 0.28, 0.36, 0.44, 0.52, 0.58, 0.612, 0.632, 0.652, 0.7, 0.77, 0.84, 0.9, 0.945, 0.975, 1];
    const TOP = [1, 1.012, 1.032, 1.06, 1.088, 1.0935, 1.1045, 1.11, 1.14, 1.2, 1.28, 1.4, 1.55, 1.7, 1.85, 2];
    /** Letters and figures for a number plate, as strokes in a 1 by 1 box. */
    const GLYPH = { R: [[0, 0, 0, 1, 0.8, 1, 1, 0.85, 1, 0.65, 0.8, 0.5, 0, 0.5], [0.5, 0.5, 1, 0]], P: [[0, 0, 0, 1, 0.8, 1, 1, 0.85, 1, 0.6, 0.8, 0.45, 0, 0.45]], G: [[1, 0.8, 0.8, 1, 0.2, 1, 0, 0.8, 0, 0.2, 0.2, 0, 0.8, 0, 1, 0.2, 1, 0.5, 0.55, 0.5]], 2: [[0, 0.8, 0.2, 1, 0.8, 1, 1, 0.8, 1, 0.6, 0, 0, 1, 0]], 4: [[0.75, 0, 0.75, 1, 0, 0.3, 1, 0.3]], 7: [[0, 1, 1, 1, 0.35, 0]] };
    const PLATE = 'RPG 247';

    function car(add, K) {
        const W = curve(K.wide), T = curve(K.top), L = curve(K.low), Rail = curve(K.rail), mid = K.mid || 0.72, C = K.cabin, xb = K.xb, xr = K.xr, crown = K.crown || 0.07, [a0, a1] = K.axles, CUT = 0.034;
        const ease = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
        /** How much of its full section is left at `z`: 1 along the car, 0 at the tip of its nose and tail. */
        const left = (z, p, most = 1) => { const q = z > K.nose - K.noseDeep ? (z - K.nose + K.noseDeep) / K.noseDeep : z < K.tail + K.tailDeep ? (K.tail + K.tailDeep - z) / K.tailDeep : 0; return q <= 0 ? 1 : Math.pow(Math.max(0, 1 - Math.pow(Math.min(most, q), p)), 1 / p); };
        const sx = z => left(z, K.boxX || 2.7), sy = z => left(z, K.boxY || 3.3), sl = z => left(z, 8, 0.96);
        // (Above its middle an end rounds off; below, it runs almost square down to the bumper's foot.)
        const tall = (y, z) => mid + (y - mid) * (y < mid ? sl(z) : sy(z));
        /** The wheel opening over `z`, or null. */
        const arch = z => { for (const a of K.axles) { const d = z - a; if (Math.abs(d) < K.arch - 1e-6) return K.r + Math.sqrt(K.arch * K.arch - d * d); } return null; };
        const swell = K.flare === undefined ? 0.05 : K.flare, flare = (z, y) => { let f = 0; for (const a of K.axles) { const d = Math.hypot(z - a, y - K.r) - K.arch; if (d > -0.05 && d < 0.4) f = Math.max(f, 1 - ease(-0.02, 0.44, d)); } return f * swell; };
        /** The skin: `t` runs 0 to 1 up the side and on to 2 at the middle of the top; `off` stands proud of it. */
        const skin = (z, t, s = 1, off = 0) => {
            const w = W(z), top = T(z), low = L(z), x1 = FLANK(1) * w; let x, y;
            if (t <= 1) { y = lerp(low, top, t); x = w * FLANK(t) + flare(z, y) + off; } else { const q = 2 - t; x = x1 * q; y = top + crown * (1 - Math.pow(q, 2.2)) + (K.ribs ? K.ribs(z, q) : 0) + off; }
            return [s * x * sx(z), tall(y, z), z];
        };

        /** The skin's own normal, so its shading is as smooth as its shape however its rings run. */
        const facing = (z, t, s) => {
            if (Math.abs(t - 1) < 0.012) { const a = facing(z, 0.985, s), b = facing(z, 1.015, s), n = a.map((v, i) => v + b[i]), l = Math.hypot(...n) || 1; return n.map(v => v / l); }
            const h = 0.006, zc = Math.max(K.tail + 0.012, Math.min(K.nose - 0.012, z)), tc = Math.max(h, Math.min(1.99, t)), p = skin(zc + h, tc, s), q = skin(zc - h, tc, s), u = skin(zc, tc + h, s), v = skin(zc, tc - h, s), a = [p[0] - q[0], p[1] - q[1], p[2] - q[2]], b = [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
            const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...n) || 1, way = t < 1 ? n[0] * s : n[1]; return n.map(k => k / l * (way < 0 ? -1 : 1));
        };
        /** Gives a mesh made of `tris` over `points` those normals where no corner of a face lies in a groove. */
        const polish = (mesh, tris, at) => { tris.forEach((tri, i) => { const N3 = tri.map(k => at[k]); if (N3.some(n => !n)) return; const f = [0, 1, 2].map(k => mesh.normals[i * 9 + k]); N3.forEach((n, k) => { if (n[0] * f[0] + n[1] * f[1] + n[2] * f[2] > 0.3) mesh.normals.set(n, (i * 3 + k) * 3); }); }); return mesh; };

        // Shut lines are cut into the skin: the rings that make it follow each line, and dip into a narrow groove there.
        const lines = [...K.doors.map(([a, b]) => ({ z: a, at: t => lerp(a, b, Math.pow(t, 1.25)), lo: 0.0933, hi: 1.1 })), ...(K.work ? [] : [a0 + K.arch + 0.15, a1 - K.arch - 0.15]).map(z => ({ z, at: () => z, lo: -1, hi: 0.72 }))].sort((a, b) => b.z - a.z);
        const knots = [{ z: K.nose, at: () => K.nose }, { z: a0, at: () => a0 }, { z: a1, at: () => a1 }, { z: K.tail, at: () => K.tail }, ...lines].sort((a, b) => b.z - a.z);
        const bent = (z, t) => { for (let i = 0; i + 1 < knots.length; i++) if (z <= knots[i].z + 1e-9 && z >= knots[i + 1].z - 1e-9) { const p = knots[i], q = knots[i + 1]; return lerp(q.at(t), p.at(t), (z - q.z) / (p.z - q.z)); } return z; };
        const first = K.doors[0][0], last = K.doors[K.doors.length - 1][0], hoodAt = K.nose - K.noseDeep * 0.4, bootAt = K.boot ? K.tail + K.tailDeep * 0.5 : null;
        const sideCut = (z, t, e = 0) => lines.some(l => Math.abs(z - l.z) < 0.0105 - e && t > l.lo + e && t < l.hi) || (t > 0.092 + e && t < 0.106 - e && z < first + 0.011 && z > last - 0.011);
        const topCut = (z, t, e = 0) => { const col = t > 1.092 + e && t < 1.106 - e; return (col && z < hoodAt + 0.0105 - e && z > C.f0 - 0.1) || (t > 1.092 + e && Math.abs(z - hoodAt) < 0.0105 - e) || (bootAt !== null && ((col && z > bootAt - 0.0105 + e && z < C.r0 + 0.1) || (t > 1.092 + e && Math.abs(z - bootAt) < 0.0105 - e))); };

        const zs = []; for (let k = 0; k <= 16; k++) { const q = 1 - Math.pow(1 - k / 16, 2.3); zs.push(K.nose - K.noseDeep + K.noseDeep * q, K.tail + K.tailDeep - K.tailDeep * q); }
        for (const a of K.axles) for (let k = 0; k <= 22; k++) zs.push(a + Math.cos(k / 22 * Math.PI) * K.arch); for (const z of [C.f0, C.r0, ...(K.bed || [])]) zs.push(z);
        for (let z = K.tail + K.tailDeep; z < K.nose - K.noseDeep; z += 0.2) if (!K.axles.some(a => Math.abs(z - a) < K.arch + 0.06)) zs.push(z);
        const rib = z => [-0.04, -0.0135, -0.0095, 0.0095, 0.0135, 0.04].map(d => z + d), cutZ = lines.map(l => l.z), plain = sorted(zs);
        const Z = sorted([...plain.filter(z => !cutZ.some(c => Math.abs(z - c) < 0.045)), ...cutZ.flatMap(rib)]), cutTop = [hoodAt, ...(bootAt === null ? [] : [bootAt])], ZT = sorted([...plain.filter(z => !cutTop.some(c => Math.abs(z - c) < 0.045)), ...cutTop.flatMap(rib)]), open = [C.r0, C.f0];
        both(s => {
            // Side: up from the sill, or from the wheel opening's edge.
            const points = [], norms = [], skinT = [], cutT = [], n = SIDE.length, put = (list, a, b, c) => { const A = points[a], B = points[b], D = points[c], u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [D[0] - A[0], D[1] - A[1], D[2] - A[2]]; if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) > 1e-7) list.push(s > 0 ? [a, b, c] : [a, c, b]); };
            const ring = (z, foot) => { const at = points.length, low = L(z), t0 = foot === null ? 0 : (foot - low) / (T(z) - low); for (const k of SIDE) { const t = Math.max(t0, k), zz = foot === null ? bent(z, t) : lerp(z, bent(z, t), (t - t0) / (1 - t0)), deep = foot === null && sideCut(z, t); points.push(skin(zz, t, s, deep ? -CUT : 0)); norms.push(deep ? null : facing(zz, t, s)); } return at; };
            for (let i = 0; i + 1 < Z.length; i++) {
                const m = (Z[i] + Z[i + 1]) / 2, over = arch(m) !== null, foot = z => over ? Math.max(K.r, arch(z) || K.r) : null, a = ring(Z[i], foot(Z[i])), b = ring(Z[i + 1], foot(Z[i + 1]));
                for (let j = 0; j + 1 < n; j++) { const list = !over && sideCut(m, (SIDE[j] + SIDE[j + 1]) / 2, 0.001) ? cutT : skinT; put(list, a + j, a + j + 1, b + j + 1); put(list, a + j, b + j + 1, b + j); }
            }
            add('main', polish(meshOf(points, skinT, 0.8, false), skinT, norms)); if (cutT.length) add('dark', meshOf(points, cutT, 0.8, false));
            // Wheel openings: a rolled edge, a dark liner and its back.
            for (const a of K.axles) {
                const edge = q => { const leg = q < 0 || q > Math.PI, z = a + (q < 0 ? 1 : q > Math.PI ? -1 : Math.cos(q)) * K.arch, y = leg ? L(z) : K.r + Math.sin(q) * K.arch; return skin(z, (y - L(z)) / (T(z) - L(z)), s); }, ang = [-0.5, ...steps(0, Math.PI, 24), Math.PI + 0.5], inner = xb * (K.inner || 0.62);
                add(K.cladding ? 'dark' : 'main', tube(ang.map(edge), K.cladding ? 0.055 : 0.018, 8));
                add('dark', grid(ang, [0, 1], (q, v) => { const e = edge(q); return [lerp(e[0] - s * 0.01, s * inner, v), e[1], e[2]]; }, { inward: [0, K.r, a] })); add('dark', grid(ang, [0, 1], (q, v) => [s * inner, lerp(0.3, edge(q)[1], v), edge(q)[2]], { out: [s, 0, 0] }));
                // (The same housing from inside the cabin.)
                add('dark', grid(ang, [0, 1], (q, v) => { const e = edge(q); return [lerp(e[0] - s * 0.05, s * inner, v), e[1] + 0.012, a + (e[2] - a) * 1.015]; }, { away: [0, K.r - 0.6, a], keep: q => q > 0.05 && q < Math.PI - 0.05 })); add('dark', grid(ang, [0, 1], (q, v) => [s * (inner - 0.012), lerp(0.3, edge(q)[1], v), edge(q)[2]], { out: [-s, 0, 0] }));
            }
        });
        // Top: hood, deck and the shelf round the cabin; open where the cabin (or a load bed) is.
        const inBed = z => K.bed && z < K.bed[1] && z > K.bed[0], kept = (z, t) => !(z > open[0] && z < open[1] && t > 1.107) && !(inBed(z) && t > 1.107);
        both(s => { const at = (z, t) => skin(z, t, s, topCut(z, t) ? -CUT * 0.8 : 0); add('main', grid(ZT, TOP, at, { out: [0, 1, 0], crease: 0.8, normal: (z, t) => topCut(z, t) ? null : facing(z, t, s), polish, keep: (z, t) => kept(z, t) && !topCut(z, t, 0.001) })); add('dark', grid(ZT, TOP, at, { out: [0, 1, 0], keep: (z, t) => kept(z, t) && topCut(z, t, 0.001) })); });
        add('dark', grid(plain.filter(z => z < K.nose - 0.08 && z > K.tail + 0.08), [-1, 1], (z, x) => { const p = skin(z, 0, 1); return [x * p[0], p[1] + 0.01, z]; }, { out: [0, -1, 0], keep: z => arch(z) === null }));

        // Cabin. `u` runs back along the side, `v` up from the shoulder to the roof's edge.
        const edgeF = v => lerp(C.f0, C.f1, v) + (C.fb || 0.06) * Math.sin(v * Math.PI), edgeR = v => lerp(C.r0, C.r1, v) - (C.rb === undefined ? 0.06 : C.rb) * Math.sin(v * Math.PI);
        // (The slant of each end dies out along the car, over a share `square` of it, so middle pillars stand near upright.)
        const sq = C.square || 1, zAt = (u, v) => lerp(C.f0, C.r0, u) + (edgeF(v) - C.f0) * Math.max(0, 1 - u / sq) + (edgeR(v) - C.r0) * Math.max(0, 1 - (1 - u) / sq);
        const foot = z => W(z) * FLANK(1) - 0.028 - (K.haunch || 0) * ease(-0.2, -1.9, z);
        const side = (u, v, s, inset = 0) => {
            const z = zAt(u, v), z0 = zAt(u, 0), z1 = zAt(u, 1), taper = 1 - (C.taper || 0.05) * Math.pow(Math.abs(u * 2 - 1), 3);
            return [s * (lerp(foot(z0), xr, Math.pow(v, C.curve || 1.45)) * taper - inset), lerp(T(z0) - 0.012, Rail(z1), v), z];
        };
        const roofY = 0.085, front = (a, v, off = 0) => { const e = side(0, v, 1), k = 1 - a * a; return [a * e[0], e[1] + k * lerp(0.05, roofY, v) + off * 0.5, e[2] + k * lerp(C.bow || 0.26, 0.14, v) + off]; };
        const rear = (a, v, off = 0) => { const e = side(1, v, 1), k = 1 - a * a; return [a * e[0], e[1] + k * lerp(0.05, roofY, v) + off * 0.4, e[2] - k * lerp(C.rbow || 0.2, 0.12, v) - off]; };
        const wins = C.windows, v0 = 0.05, v1 = 0.9, uA = wins[0][0], uB = wins[wins.length - 1][1], glassBack = C.glassBack !== false;
        // One shell round the whole cabin, its corners rounded, running over the cant rail into the roof.
        const TURN = 0.93, bend = (a, c, b, k) => [0, 1, 2].map(i => a[i] * (1 - k) * (1 - k) + 2 * c[i] * k * (1 - k) + b[i] * k * k), around = [];
        { const A = [0, 0.2, 0.4, 0.58, 0.72, 0.82, 0.88, TURN], U = sorted([0.024, 0.05, 0.08, ...steps(0.12, 0.88, 20), 0.92, 0.95, 0.976, ...wins.flat()]), F = [0.2, 0.4, 0.6, 0.8];
            const half = s => [...A.map(a => ({ k: 'f', a: s * a })), ...F.map(k => ({ k: 'x', at: v => bend(front(s * TURN, v), side(0, v, s), side(0.024, v, s), k) })), ...U.map(u => ({ k: 's', u, s })), ...F.map(k => ({ k: 'x', at: v => bend(side(0.976, v, s), side(1, v, s), rear(s * TURN, v), k) })), ...A.slice().reverse().map(a => ({ k: 'r', a: s * a }))];
            around.push(...half(1), ...half(-1).reverse().slice(1)); }
        const place = (e, v) => e.k === 'f' ? front(e.a, v) : e.k === 'r' ? rear(e.a, v) : e.k === 's' ? side(e.u, v, e.s) : e.at(v), middle = (C.f1 + C.r1) / 2;
        const roofAt = (x, z) => { const zz = Math.max(C.r1, Math.min(C.f1, z)); return Rail(zz) + roofY * (1 - Math.pow(Math.min(1, Math.abs(x) / xr), 2)); };
        const VS = [0, 0.02, v0, 0.15, 0.27, 0.4, 0.53, 0.66, 0.79, v1, 0.93, 0.955], shell = [...VS.map(v => ({ v })), ...[0.25, 0.5, 0.75, 1].map(b => ({ b })), ...[0.12, 0.3, 0.5, 0.75, 1].map(r => ({ r }))];
        const seat3 = (e, w) => {
            if (w.v !== undefined) return place(e, w.v);
            const c = place(e, 1), q = [0, 0, lerp(middle, c[2], 0.72)], d = Math.hypot(q[0] - c[0], q[2] - c[2]) || 1, k = Math.min(0.16 / d, 0.5), r = [lerp(c[0], 0, k), 0, lerp(c[2], q[2], k)]; r[1] = roofAt(r[0], r[2]);
            if (w.b !== undefined) return bend(place(e, 0.955), [c[0], c[1] + 0.012, c[2]], r, w.b);
            const x = lerp(r[0], 0, w.r), z = lerp(r[2], q[2], w.r); return [x, roofAt(x, z), z];
        };
        const J = around.map((_, i) => i), R = shell.map((_, i) => i);
        add('main', grid(J, R, (i, j) => seat3(around[Math.round(i)], shell[Math.round(j)]), { crease: 0.55, away: [0, 1.2, middle], keep: (i, j) => {
            const a = around[Math.floor(i)], b = around[Math.ceil(i)], lo = shell[Math.floor(j)].v, hi = shell[Math.ceil(j)].v; if (hi === undefined) return true;
            if (a.k === 's' && b.k === 's') { const u = (a.u + b.u) / 2; return !(lo >= v0 - 1e-6 && hi <= v1 + 1e-6 && u > uA && u < uB); }
            if (a.k === 'f' && b.k === 'f' || (glassBack && a.k === 'r' && b.k === 'r')) return !(lo >= 0.02 - 1e-6 && hi <= 0.93 + 1e-6); return true;
        } }));
        both(s => {
            // Between the panes the pillars are gloss black; each pane is set in, with a soft seal round it and one slim bright strip below.
            for (let k = 0; k + 1 < wins.length; k++) add('dark', grid([wins[k][1], wins[k + 1][0]], steps(v0, v1, 8), (u, v) => side(u, v, s, 0.004), { out: [s, 0.2, 0] }));
            for (const [a, b] of wins) {
                const du = 0.02 / (C.f0 - C.r0) * 1.5, dv = 0.032;
                add('dark', grid(sorted([a, a + du, ...steps(a + du, b - du, 10), b]), sorted([v0, v0 + dv, ...steps(v0 + dv, v1 - dv, 8), v1]), (u, v) => side(u, v, s, u > a + 1e-4 && u < b - 1e-4 && v > v0 + 1e-4 && v < v1 - 1e-4 ? 0.03 : 0), { out: [s, 0.2, 0], crease: 0.3, keep: (u, v) => u < a + du || u > b - du || v < v0 + dv || v > v1 - dv }));
                add('pane', grid(steps(a + du * 0.8, b - du * 0.8, 10), steps(v0 + dv * 0.8, v1 - dv * 0.8, 8), (u, v) => side(u, v, s, 0.029), { out: [s, 0.2, 0] }));
            }
            add(K.sport || K.work ? 'dark' : 'chrome', tube(steps(uA, uB, 24).map(u => side(u, v0 - 0.002, s, -0.004)), 0.0115, 8));
            const row = around.map((e, i) => [e, i]).filter(([e]) => e.k === 's' && e.s === s).map(([e]) => { const p = seat3(e, { r: 0 }); return [p[0], p[1] + 0.002, p[2]]; }); add('dark', tube(row, 0.0085, 5));
        });
        for (const [fn, dir, glazed] of [[front, 1, true], [rear, -1, glassBack]]) if (glazed) {
            const pane = (a, v) => Math.abs(a) < 0.885 && v > 0.075 && v < 0.89, A = sorted([-TURN, -0.885, ...steps(-0.885, 0.885, 16), 0.885, TURN]), V = sorted([0.02, 0.075, ...steps(0.075, 0.89, 9), 0.93]), out = [0, 0.5, dir];
            add('dark', grid(A, V, (a, v) => fn(a, v, -0.004), { out, keep: (a, v) => !pane(a, v) })); add('pane', grid(A, V, (a, v) => fn(a, v, -0.003), { out, keep: pane }));
        }
        add('cloth', grid(steps(0.03, 0.97, 8), steps(-0.94, 0.94, 6), (u, a) => { const e = side(u, 1, 1), x = a * e[0], z = e[2]; return [x, roofAt(x, z) - 0.05, z]; }, { out: [0, -1, 0] }));

        // Under the glass where it bows out over the hood and the deck, and a shelf from the last seats to the rear glass.
        const topY = (x, z) => T(z) + crown * (1 - Math.pow(Math.min(1, Math.abs(x) / (W(z) * FLANK(1))), 2.2)) + (K.ribs ? K.ribs(z, Math.min(1, Math.abs(x) / (W(z) * FLANK(1)))) : 0) + 0.014;
        both(s => add('cloth', grid(steps(0.03, 0.97, 14), [0, 1], (u, k) => { const p = side(u, 0.03, s), x = lerp(Math.abs(p[0]) - 0.02, xb * 0.84, k); return [s * x, topY(x, p[2]), p[2]]; }, { out: [0, 1, 0] })));
        for (const [fn, z0, dir] of [[front, C.f0 - 0.03, 1], ...(glassBack ? [[rear, C.r0 + 0.03, -1]] : [])]) add('dark', grid(steps(-0.92, 0.92, 12), [0, 0.5, 1], (a, k) => { const p = fn(a, 0.02), z = lerp(z0, p[2] - dir * 0.012, k); return [p[0], topY(p[0], z), z]; }, { out: [0, 1, 0] }));
        if (!C.inside && !K.bed) { const from = K.rows[K.rows.length - 1] - 0.55 - Math.sin(K.lean || 0.33) * 0.95; add('cloth', grid(steps(C.r0 - 0.02, from, 4), [-1, 1], (z, x) => [x * xb * 0.97, T(z) - 0.03, z], { out: [0, 1, 0] })); add('cloth', grid([-1, 1], [0, 1], (x, v) => [x * xb * 0.97, lerp(0.5, T(from) - 0.03, v), from], { out: [0, 0, 1] })); }
        const f = C.f0, floor = K.floor || 0.5, belt = T(lerp(C.f0, C.r0, 0.4)), back = Math.max(C.r0 + 0.05, C.inside || -99);
        add('cloth', grid([back, f], [-1, 1], (z, x) => [x * xb * 0.94, floor, z], { out: [0, 1, 0] })); both(s => add('cloth', grid(steps(back, f, 6), [floor, 1], (z, y) => [s * xb * 0.94, y === 1 ? T(z) - 0.02 : y, z], { out: [-s, 0, 0] })));
        add('cloth', grid([-1, 1], [0, 1], (x, v) => [x * xb * 0.94, lerp(floor, T(back) - 0.02, v), back], { out: [0, 0, 1] })); add('cloth', grid([-1, 1], [0, 1], (x, v) => [x * xb * 0.94, lerp(floor, T(f), v), f - 0.02], { out: [0, 0, -1] }));
        if (C.inside) add('cloth', grid([-1, -0.5, 0.5, 1], [0, 0.5, 1], (x, v) => { const y = lerp(T(back) - 0.05, Rail(back) - 0.02, v); return [x * lerp(xb * 0.96, xr * 0.97, v * v), y, back]; }, { out: [0, 0, 1] }));
        const dash = K.dash; add('cloth', loft([-1, 1].map(x => [[-0.1, 0], [0.05, 0.16], [0.4, 0.13], [f - dash - 0.03, 0.05], [f - dash - 0.03, -0.34], [0.12, -0.18]].map(([z, y]) => [x * xb * 0.92, belt + y - 0.06, dash + z])), { crease: 0.3 }));
        add('dark', box([0.02, belt - 0.0, dash - 0.09], [0.5, 0.2, 0.05], 0.02)); add('amber', box([0.02, belt + 0.01, dash - 0.118], [0.4, 0.012, 0.01], 0.002));
        const lean = K.lean || 0.33, sx0 = xb * 0.46, sw = [sx0, belt + 0.02, dash - 0.3]; add('dark', loft(steps(0, TAU, 18).map(a => Array.from({ length: 6 }, (_, i) => { const b = i / 6 * TAU, R = 0.24 + Math.cos(b) * 0.022; return [sw[0] + Math.cos(a) * R, sw[1] + Math.sin(a) * R * 0.9 + Math.sin(b) * 0.01, sw[2] + Math.sin(a) * R * 0.36 + Math.sin(b) * 0.022]; })), { caps: [false, false], crease: 0.3 }), 'inside');
        for (const a of [0, Math.PI, -Math.PI / 2]) add('dark', rod(sw, [sw[0] + Math.cos(a) * 0.23, sw[1] + Math.sin(a) * 0.2, sw[2] + Math.sin(a) * 0.08], 0.022, 5), 'inside'); add('dark', rod(sw, [sw[0], sw[1] - 0.06, dash + 0.02], 0.045, 6), 'column');
        const rows = K.rows, seats = []; rows.forEach((z, i) => { if (i === 0) both(s => seat(add, s * sx0, floor, z, 0.8, 'cloth', lean)); else bench(add, floor, z, xb * (K.bench || 1.7), lean); both(s => seats.push(sitter(s * sx0, floor, z, lean))); });
        add('dark', box([0, floor + 0.17, rows[0] + 0.12], [0.2, 0.32, 0.9], 0.05), 'inside'); { const m = front(0, 0.86); add('dark', box([0, m[1] - 0.06, m[2] - 0.12], [0.42, 0.12, 0.05], 0.02)); }

        both(s => {
            // Handles: a bowed bar over a hollow. Sill covers that taper out before the wheels. Mirrors.
            for (const z of K.handles) { const at = (d, o) => { const p = skin(z + d, 0.85, s, o); return p; }; add('dark', grid(steps(-0.15, 0.15, 6), [-1, 0, 1], (d, k) => { const p = skin(z + d, 0.845 + k * 0.032 * Math.sqrt(Math.max(0, 1 - Math.pow(d / 0.15, 4))), s, 0.004); return p; }, { out: [s, 0, 0] })); add(K.sport || K.work ? 'dark' : 'chrome', tube([at(-0.17, 0.004), at(-0.15, 0.026), at(-0.07, 0.036), at(0.07, 0.036), at(0.15, 0.026), at(0.17, 0.004)], 0.02, 8)); }
            const s0 = a1 + K.arch + 0.02, s1 = a0 - K.arch - 0.02, fade = z => Math.min(1, ease(s0, s0 + 0.3, z), ease(s1, s1 - 0.3, z));
            add('dark', grid(steps(s0, s1, 22), [0, 0.3, 0.75, 1], (z, v) => { const p = skin(z, 0, s), f = fade(z); return [p[0] + s * [0.0, 0.05, 0.055, 0.012][Math.round(v * 3 + 0.05)] * f - s * 0.004, p[1] - 0.04 * f + v * (0.04 * f + 0.075), z]; }, { out: [s, -0.2, 0], crease: 0.3 }));
            if (K.cladding) add('dark', grid(steps(s0, s1, 22), [0, 0.03, 0.17, 0.2], (z, t) => { const p = skin(z, t + 0.02, s, t > 0 && t < 0.2 ? 0.026 : -0.004); return p; }, { out: [s, 0, 0], crease: 0.3 }));
            const m = side(uA + 0.012, 0.08, s), big = K.mirror || 1, M = [m[0] + s * 0.25, m[1] + 0.1 + (big - 1) * 0.08, m[2] + 0.03];
            const oval = (z, w, h, dx = 0, dy = 0) => Array.from({ length: 20 }, (_, i) => { const a = i / 20 * TAU, c = Math.cos(a), n = Math.sin(a), X = Math.sign(c) * Math.pow(Math.abs(c), big > 1 ? 0.36 : 0.62) * w, out2 = X * s > 0 && big === 1 ? 1 - 0.22 * Math.abs(X) / w : 1; return [M[0] + X + dx * s, M[1] + dy + Math.sign(n) * Math.pow(Math.abs(n), big > 1 ? 0.36 : 0.68) * h * out2 * big, M[2] + z]; });
            add('main', loft([oval(0.15, 0.03, 0.02, -0.02), oval(0.14, 0.085, 0.052, -0.015), oval(0.115, 0.125, 0.078, -0.008), oval(0.07, 0.155, 0.098), oval(0.01, 0.17, 0.106), oval(-0.06, 0.172, 0.108)], { caps: [true, false], crease: 0.3 })); add('dark', loft([oval(-0.06, 0.172, 0.108), oval(-0.075, 0.168, 0.105), oval(-0.075, 0.155, 0.094), oval(-0.05, 0.15, 0.09)], { crease: 0.5 })); add('chrome', loft([oval(-0.05, 0.15, 0.09), oval(-0.058, 0.149, 0.0895)], { crease: 0.5 }));
            add('amber', tube([[M[0] + s * 0.02, M[1] - 0.01, M[2] + 0.118], [M[0] + s * 0.08, M[1] - 0.008, M[2] + 0.1], [M[0] + s * 0.135, M[1] - 0.004, M[2] + 0.055]], 0.009, 6)); add('dark', loft([[0, 0.055, 0.045], [0.5, 0.04, 0.03], [1, 0.05, 0.035]].map(([k, d, h]) => { const x = lerp(m[0] - s * 0.03, M[0] - s * 0.09, k), y = lerp(m[1] - 0.0, M[1] - 0.075 * big, k), z = lerp(m[2] - 0.02, M[2], k); return [[x, y - h, z - d], [x, y - h, z + d], [x, y + h, z + d], [x, y + h, z - d]]; }), { crease: 0.3 }));
            for (const z of K.axles) wheel(add, s * (W(z) + swell - (K.tyre || 0.42) / 2 - 0.05), z, K.r, s, { spokes: K.spokes || 7, wide: K.tyre || 0.42, rim: K.rim || 'chrome', steel: K.steel });
        });
        if (!K.bed) { const z = a1 - K.arch * 0.35, p = skin(z, 0.9, 1); if (p[1] - 0.12 > (arch(z) || 0)) add('dark', ringed([[0.105, 0.001], [0.105, 0.005], [0.097, 0.005], [0.097, 0.001]], 28, 'x', p, 0.3)); }

        // The ends. `end(x, y, dir)` is where the nose or tail stands at a point seen from in front of it.
        const end = (x, y, dir) => {
            const deep = dir > 0 ? K.noseDeep : K.tailDeep, tip = dir > 0 ? K.nose : K.tail, at = q => tip - dir * deep * (1 - q);
            const inside = z => { const Y = mid + (y - mid) / Math.max(1e-4, y < mid ? sl(z) : sy(z)), top = T(z), low = L(z), w = W(z); if (Y < low || Y > top + crown) return false; const hw = Y <= top ? w * FLANK((Y - low) / (top - low)) : w * FLANK(1) * Math.pow(Math.max(0, 1 - (Y - top) / crown), 1 / 2.2); return Math.abs(x) <= hw * sx(z); };
            let a = 0, b = 1; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (inside(at(m))) a = m; else b = m; } return at(a);
        };
        const on = (x, y, dir, off) => [x * (1 + off * 0.35), y, end(x, y, dir) + dir * off];
        /** A panel on the nose or tail over x0..x1 between two heights, standing `off` proud (a number, or by its own k and v). */
        const panel = (slot, dir, x0, x1, lo, hi, off = 0.01, n = 12, m = 4) => add(slot, grid(steps(0, 1, n), steps(0, 1, m), (k, v) => on(lerp(x0, x1, k), lerp(lo, hi, v), dir, typeof off === 'function' ? off(k, v) : off), { out: [0, 0, dir], crease: 0.4 }));
        /** A lamp's outline: from `x0` in to `x1` out, rising by `rise`, its corners rounded; `at(k, v, off)` is a point in it. */
        const lamp = (dir, s, [x0, x1, y0, y1, rise], up) => { const at = (k, v, off) => { const r = up ? 1 : Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * k - 1), 7)), 0.42), c = (y0 + y1) / 2 + rise * k, h = (y1 - y0) / 2 * r * (dir > 0 ? 0.82 + 0.3 * k : 1), xk = up ? (1 - (1 - Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * v - 1), 7)), 0.42)) * 0.12) : 1; return on(s * lerp(x0, x1, up ? 0.5 + (k - 0.5) * xk : k), c + (v * 2 - 1) * h, dir, off); };
            const round = n => steps(0, 1, n).map(k => 0.5 - 0.498 * Math.cos(k * Math.PI)), fill = (slot, off, n = 24, m = 6) => add(slot, grid(round(n), steps(0, 1, m), (k, v) => at(k, v, typeof off === 'function' ? off(k, v) : off), { out: [0, 0, dir], crease: 0.2 })), rim = [...round(30).map(k => at(k, 1, 0.006)), ...round(30).reverse().map(k => at(k, 0, 0.006))]; rim.push(rim[0]);
            return { at, fill, rim: slot => add(slot, tube(rim, 0.0085, 6)), bar: (slot, path, off, r) => add(slot, tube(path.map(([k, v]) => at(k, v, off)), r, 7)) }; };
        const dome = (low, high) => (k, v) => low + high * (1 - Math.pow(Math.abs(2 * k - 1), 5)) * (1 - Math.pow(Math.abs(2 * v - 1), 3));
        /** A number plate on a holder, its letters raised strokes. */
        const plate = (y, dir) => {
            const z = Math.max(...[-0.4, 0, 0.4].map(x => dir * end(x, y, dir))) * dir + dir * 0.012, slab = (slot, w, h, d, t) => add(slot, loft([d, d + t].map(o => Array.from({ length: 24 }, (_, i) => { const a = (i + 0.5) / 24 * TAU, c = Math.cos(a), n = Math.sin(a), q = 0.16; return [Math.sign(c) * Math.pow(Math.abs(c), q) * w, y + Math.sign(n) * Math.pow(Math.abs(n), q) * h, z + dir * o]; })), { crease: 0.7 }));
            slab('dark', 0.44, 0.115, -0.05, 0.062); slab('lamp', 0.41, 0.09, 0.012, 0.006); const w = 0.068, gap = 0.1; [...PLATE].forEach((c, i) => { for (const line of GLYPH[c] || []) { const P = []; for (let k = 0; k < line.length; k += 2) P.push([dir * -1 * ((3 - i) * gap + w / 2 - line[k] * w), y - 0.052 + line[k + 1] * 0.104, z + dir * 0.0195]); for (let k = 0; k + 1 < P.length; k++) add('dark', rod(P[k], P[k + 1], 0.0072, 4)); } });
        };
        const N = K.face, E = K.stern, [gw, g0, g1] = N.grille;
        // Grille: a hollow behind blades, in a bright rounded frame; the lower intake; a badge.
        panel('dark', 1, -gw, gw, g0, g1, 0.004, 20, 4); const frame = Array.from({ length: 49 }, (_, i) => { const a = i / 48 * TAU, c = Math.cos(a), n = Math.sin(a); return on(Math.sign(c) * Math.pow(Math.abs(c), 0.22) * (gw + 0.01), (g0 + g1) / 2 + Math.sign(n) * Math.pow(Math.abs(n), 0.3) * ((g1 - g0) / 2 + 0.008), 1, 0.022); }); add(K.sport ? 'dark' : 'chrome', tube(frame, 0.017, 8));
        for (let k = 1; k <= N.slats * 2 - 1; k++) { const y = lerp(g0, g1, k / (N.slats * 2)); add(N.bright && k % 2 === 0 ? 'chrome' : 'dark', loft(steps(-gw * 0.985, gw * 0.985, 18).map(x => { const p = on(x, y, 1, 0.006); return [[p[0], y - 0.004, p[2]], [p[0], y - 0.008, p[2] + 0.02], [p[0], y + 0.004, p[2] + 0.02], [p[0], y + 0.008, p[2]]]; }), { crease: 0.3 })); }
        { const y = (g0 + g1) / 2, p = on(0, y, 1, 0.03), r = Math.min(0.085, (g1 - g0) * 0.36); add('chrome', ringed([[r * 0.78, 0], [r * 0.82, 0.02], [r * 0.94, 0.026], [r, 0.014], [r, -0.03], [r * 0.78, -0.03]], 28, 'z', p, 0.3)); add('dark', turned([[r * 0.8, 0.004], [0.002, 0.004]], 24, 'z', p, 0.3)); for (const line of GLYPH.R) for (let k = 0; k + 3 < line.length; k += 2) add('chrome', rod(...[0, 2].map(o => [(line[k + o] - 0.5) * r * 0.75, y + (line[k + o + 1] - 0.5) * r * 0.95, p[2] + 0.012]), r * 0.1, 6)); }
        panel('dark', 1, -N.intake[0], N.intake[0], N.intake[1], N.intake[2], 0.006, 20, 2); for (let k = 1; k < 5; k++) { const y = lerp(N.intake[1], N.intake[2], k / 5); add('dark', tube(steps(-N.intake[0], N.intake[0], 14).map(x => on(x, y, 1, 0.012)), 0.006, 5)); } plate(N.plate, 1);
        both(s => {
            // Headlamps: a dark housing, two projectors in bright bowls, a running light that hooks down, an indicator, a domed cover.
            const h = lamp(1, s, N.lamp), [x0, x1, y0, y1] = N.lamp; h.fill('dark', 0.005); h.bar('lamp', [[0.05, 0.3], [0.055, 0.62], [0.09, 0.84], ...steps(0.16, 0.93, 12).map(k => [k, 0.86])], 0.013, 0.0105); h.bar('amber', steps(0.7, 0.95, 5).map(k => [k, 0.22]), 0.013, 0.0095);
            for (const k of [0.27, 0.52]) { const p = h.at(k, 0.46, 0), r = (y1 - y0) * 0.29; add('chrome', ringed([[r * 0.62, -0.02], [r * 0.98, 0.026], [r * 1.08, 0.028], [r * 1.08, -0.03], [r * 0.62, -0.03]], 28, 'z', p, 0.4)); add('lamp', turned([[r * 0.66, -0.004], [r * 0.58, 0.014], [r * 0.36, 0.026], [r * 0.14, 0.031], [0.002, 0.032]], 20, 'z', p, 0.2)); }
            for (let k = 0; k < 5; k++) h.bar('chrome', [[0.68 + k * 0.05, 0.36], [0.68 + k * 0.05, 0.72]], 0.01, 0.006);
            h.fill('clear', dome(0.012, 0.034)); h.rim('dark');
            const fx = N.intake[0] + 0.14, fy = (N.intake[1] + N.intake[2]) / 2 + 0.02, f = on(s * fx, fy, 1, 0); add('dark', ringed([[0.05, -0.02], [0.062, 0.01], [0.078, 0.012], [0.082, -0.03], [0.05, -0.03]], 22, 'z', f, 0.4)); add('lamp', turned([[0.05, -0.006], [0.036, 0.006], [0.002, 0.01]], 18, 'z', f, 0.2));
            // Tail lamps: a glossy domed lens over glowing guides, with a reversing lamp in it.
            const up = E.lamp[3] - E.lamp[2] > E.lamp[1] - E.lamp[0], b = lamp(-1, s, E.lamp, up), D = dome(0.006, 0.026), lay = (k, v) => D(k, v) + 0.002; b.fill('red', D); b.rim('dark'); const guide = path => add('redglow', tube(path.map(([k, v]) => b.at(k, v, lay(k, v))), 0.0125, 7));
            if (up) { guide(steps(0.06, 0.94, 14).map(v => [0.3, v])); guide([[0.3, 0.94], [0.72, 0.94]]); guide([[0.3, 0.06], [0.72, 0.06]]); add('lamp', grid(steps(0.46, 0.86, 4), steps(0.38, 0.56, 4), (k, v) => b.at(k, v, lay(k, v) + 0.003), { out: [0, 0, -1] })); }
            else { guide([...steps(0.04, 0.93, 16).map(k => [k, 0.78]), [0.955, 0.6], [0.955, 0.36], [0.92, 0.22], ...steps(0.88, 0.62, 5).map(k => [k, 0.22])]); add('lamp', grid(steps(0.08, 0.42, 6), steps(0.18, 0.44, 3), (k, v) => b.at(k, v, lay(k, v) + 0.003), { out: [0, 0, -1] })); }
            const x = E.pipe; if (x) { const z = end(x, E.valance[1] + 0.05, -1), p = [s * x, E.valance[1] + 0.05, z + 0.06]; add('chrome', ringed([[0.066, -0.14], [0.07, -0.16], [0.08, -0.16], [0.084, -0.14], [0.084, 0.2], [0.066, 0.2]], 24, 'z', p, 0.4)); add('dark', turned([[0.067, -0.06], [0.002, -0.06]], 18, 'z', p, 0.3)); }
        });
        if (E.bar) { const y = lerp(E.lamp[2], E.lamp[3], 0.78), x = E.lamp[0] + 0.03; panel('dark', -1, -x, x, y - 0.03, y + 0.03, 0.005, 14, 1); add('redglow', tube(steps(-x, x, 14).map(q => on(q, y, -1, 0.012)), 0.0105, 7)); }
        plate(E.plate, -1); add('dark', tube(steps(-E.seam[0], E.seam[0], 22).map(x => on(x, E.seam[1], -1, 0)), 0.0075, 5));
        panel('dark', -1, -E.valance[0], E.valance[0], E.valance[1], E.valance[2], 0.01, 20, 2); if (E.step) add('dark', box([0, E.step, K.tail - 0.06], [E.valance[0] * 2, 0.13, 0.26], 0.04));
        // Wipers and an aerial.
        for (const x0 of [-0.82, -0.02]) { add('dark', tube(steps(0, 1, 6).map(k => front(x0 + k * 0.68, 0.125 - k * 0.045, 0.02)), 0.011, 5)); add('dark', rod(front(x0 + 0.76, 0.01, 0.026), front(x0 + 0.32, 0.112, 0.032), 0.015, 6)); }
        if (!K.work) { const z = lerp(C.f1, C.r1, 0.9), y = roofAt(0, z) - 0.01; add('main', loft([[0.13, 0.008, 0.002], [0.08, 0.032, 0.03], [0, 0.04, 0.075], [-0.08, 0.034, 0.115], [-0.13, 0.02, 0.12], [-0.14, 0.012, 0.1]].map(([d, w, h]) => [[-w, 0], [-w * 0.75, h * 0.5], [-w * 0.2, h], [w * 0.2, h], [w * 0.75, h * 0.5], [w, 0]].map(([x, q]) => [x, y + q, z + d])), { crease: 0.3 })); }
        if (K.extra) K.extra({ add, skin, side, front, rear, end, panel, T, W, Rail, roofY, roofAt });
        return { seats, floor };
    }

    //-------------------------------------------------------------------------
    // The models

    const SPECS = {
        city_sedan: { nose: 3.86, tail: -3.86, noseDeep: 0.8, tailDeep: 0.55, wide: [[3.86, 1.36], [2.9, 1.45], [2, 1.49], [0, 1.5], [-2.2, 1.5], [-3.2, 1.46], [-3.86, 1.4]], top: [[3.86, 1.06], [3.1, 1.22], [2.36, 1.33], [1.6, 1.38], [0, 1.42], [-2, 1.48], [-3.2, 1.48], [-3.86, 1.41]], low: [[3.86, 0.36], [2.8, 0.31], [-2.8, 0.31], [-3.86, 0.4]],
            axles: [2.36, -2.28], r: 0.55, arch: 0.635, xb: 1.33, xr: 1.0, floor: 0.45, rail: [[0.62, 2.32], [-0.3, 2.42], [-1.3, 2.42], [-1.98, 2.3]], bench: 1.5, dash: 1.2, cabin: { f0: 1.86, f1: 0.62, r0: -3.0, r1: -1.98, fb: 0.09, rb: 0.08, square: 0.6, windows: [[0.13, 0.43], [0.455, 0.76]], bow: 0.3, rbow: 0.2 }, rows: [0.55, -0.84],
            doors: [[1.28, 1.36], [-0.22, -0.24], [-1.42, -1.72]], handles: [0.12, -1.24], boot: true, face: { grille: [0.62, 0.7, 0.94], slats: 5, intake: [0.86, 0.38, 0.52], plate: 0.58, lamp: [0.72, 1.36, 0.8, 0.98, 0.08] }, stern: { bar: true, lamp: [0.6, 1.39, 1.04, 1.24, 0.03], plate: 0.82, seam: [0.98, 0.64], valance: [1.05, 0.4, 0.54], pipe: 0.78 } },
        city_hatch: { nose: 3.42, tail: -3.42, noseDeep: 0.72, tailDeep: 0.42, wide: [[3.42, 1.34], [2.5, 1.43], [1.6, 1.46], [-2, 1.47], [-3.42, 1.4]], top: [[3.42, 1.1], [2.7, 1.27], [2.1, 1.36], [1.5, 1.41], [0, 1.45], [-2, 1.52], [-3.42, 1.5]], low: [[3.42, 0.36], [2.4, 0.31], [-2.4, 0.31], [-3.42, 0.42]],
            axles: [2.12, -2.14], r: 0.55, arch: 0.635, xb: 1.3, xr: 1.0, floor: 0.46, rail: [[0.62, 2.36], [-0.4, 2.48], [-1.4, 2.47], [-2.55, 2.32]], dash: 1.08, cabin: { f0: 1.74, f1: 0.62, r0: -3.12, r1: -2.55, fb: 0.08, rb: 0.06, square: 0.6, windows: [[0.13, 0.425], [0.45, 0.7], [0.73, 0.86]], bow: 0.28, rbow: 0.14 }, inner: 0.72, bench: 1.4, rows: [0.42, -0.9],
            doors: [[1.12, 1.2], [-0.32, -0.34], [-1.3, -1.6]], handles: [0.0, -1.14], face: { grille: [0.56, 0.8, 0.98], slats: 3, intake: [0.9, 0.4, 0.58], plate: 0.68, lamp: [0.66, 1.33, 0.78, 0.98, 0.08] }, stern: { lamp: [0.82, 1.36, 0.98, 1.3, 0], plate: 0.86, seam: [1.0, 0.66], valance: [1.05, 0.42, 0.58], pipe: 0.72 },
            extra: ({ add, rear }) => { const a = [-0.92, -0.5, 0, 0.5, 0.92].map(x => rear(x, 1)); add('main', loft(a.map(p => [[p[0], p[1] - 0.03, p[2] + 0.12], [p[0], p[1] + 0.03, p[2] + 0.1], [p[0], p[1] - 0.01, p[2] - 0.2], [p[0], p[1] - 0.05, p[2] - 0.18]]), { crease: 0.4 })); add('redglow', box([0, a[2][1] - 0.045, a[2][2] - 0.17], [0.5, 0.025, 0.03], 0.006)); } },
        city_suv: { nose: 3.92, tail: -3.92, noseDeep: 0.72, tailDeep: 0.42, wide: [[3.92, 1.46], [2.9, 1.55], [2, 1.58], [-2.4, 1.59], [-3.92, 1.52]], top: [[3.92, 1.36], [3.1, 1.52], [2.4, 1.62], [1.7, 1.66], [0, 1.69], [-2.5, 1.74], [-3.92, 1.71]], low: [[3.92, 0.52], [2.8, 0.44], [-2.8, 0.44], [-3.92, 0.56]], mid: 0.95, cladding: true, flare: 0.06,
            axles: [2.42, -2.36], r: 0.66, arch: 0.755, tyre: 0.48, spokes: 6, xb: 1.42, xr: 1.12, floor: 0.68, rail: [[0.75, 2.62], [-0.4, 2.74], [-3.0, 2.62]], dash: 1.24, cabin: { f0: 1.9, f1: 0.8, r0: -3.6, r1: -3.05, fb: 0.08, rb: 0.05, square: 0.6, windows: [[0.12, 0.39], [0.412, 0.64], [0.668, 0.87]], bow: 0.28, rbow: 0.14 }, rows: [0.58, -0.92],
            doors: [[1.24, 1.3], [-0.3, -0.32], [-1.42, -1.76]], handles: [0.04, -1.26], face: { grille: [0.66, 0.92, 1.24], slats: 4, bright: true, intake: [0.9, 0.55, 0.69], plate: 0.79, lamp: [0.78, 1.45, 1.02, 1.21, 0.06] }, stern: { bar: true, lamp: [0.78, 1.5, 1.24, 1.44, 0.02], plate: 1.08, seam: [1.08, 0.84], valance: [1.2, 0.56, 0.74], pipe: 0.86 },
            extra: ({ add, side, rear }) => { for (const s of [1, -1]) { const at = u => { const p = side(u, 1, s); return [p[0] * 0.86, p[1] + 0.15, p[2]]; }; for (let k = 0; k < 8; k++) add('steel', rod(at(0.1 + k * 0.1), at(0.2 + k * 0.1), 0.026, 6)); for (const u of [0.1, 0.5, 0.9]) { const p = at(u); add('dark', rod([p[0], p[1] - 0.12, p[2]], p, 0.03, 5)); } } const a = [-0.92, 0, 0.92].map(x => rear(x, 1)); add('main', loft(a.map(p => [[p[0], p[1] - 0.03, p[2] + 0.12], [p[0], p[1] + 0.03, p[2] + 0.1], [p[0], p[1] - 0.01, p[2] - 0.2], [p[0], p[1] - 0.05, p[2] - 0.18]]), { crease: 0.4 })); } },
        sports_coupe: { nose: 3.72, tail: -3.72, noseDeep: 0.95, tailDeep: 0.5, sport: true, wide: [[3.72, 1.4], [2.7, 1.5], [1.9, 1.52], [0.2, 1.47], [-1.6, 1.54], [-2.6, 1.56], [-3.72, 1.46]], top: [[3.72, 0.88], [3.0, 1.1], [2.34, 1.27], [1.6, 1.22], [0.4, 1.17], [-0.8, 1.22], [-2.26, 1.38], [-3.1, 1.34], [-3.72, 1.24]], low: [[3.72, 0.26], [2.6, 0.24], [-2.6, 0.24], [-3.72, 0.34]], mid: 0.62, flare: 0.07,
            axles: [2.34, -2.26], r: 0.56, arch: 0.625, tyre: 0.5, rim: 'steel', spokes: 5, haunch: 0.13, xb: 1.27, xr: 0.92, floor: 0.31, crown: 0.09, rail: [[0.3, 2.0], [-0.4, 2.1], [-1.3, 1.99]], dash: 1.02, lean: 0.62, cabin: { f0: 1.7, f1: 0.3, r0: -3.0, r1: -1.3, fb: 0.1, rb: 0.06, windows: [[0.15, 0.62]], bow: 0.34, rbow: 0.24, taper: 0.08 }, rows: [0.32],
            ribs: (z, q) => z > 1.5 ? 0.045 * Math.exp(-Math.pow((q - 0.55) / 0.16, 2)) * Math.min(1, (z - 1.5) / 0.5) * Math.min(1, Math.max(0, (3.4 - z) / 0.6)) : 0,
            doors: [[1.12, 1.2], [-0.8, -0.92]], handles: [-0.52], boot: true, face: { grille: [0.5, 0.6, 0.72], slats: 3, intake: [0.98, 0.27, 0.42], plate: 0.49, lamp: [0.76, 1.38, 0.68, 0.81, 0.08] }, stern: { bar: true, lamp: [0.56, 1.43, 0.93, 1.05, 0.01], plate: 0.7, seam: [1.0, 0.54], valance: [1.2, 0.33, 0.52], pipe: 0.7 },
            extra: ({ add, T, skin, axles }) => { const y = T(-3.35) + 0.25, w = [-1.34, -0.7, 0, 0.7, 1.34]; add('dark', loft(w.map(x => [[x, y, -3.1], [x, y + 0.035, -3.2], [x, y + 0.05, -3.62], [x, y + 0.02, -3.62], [x, y - 0.015, -3.25]]), { crease: 0.4 })); for (const s of [1, -1]) { add('dark', loft([[0, 0.05], [1, 0.035]].map(([k, t]) => [[s * 0.86 - t, T(-3.3) + 0.03 + k * 0.22, -3.14 - k * 0.04], [s * 0.86 + t, T(-3.3) + 0.03 + k * 0.22, -3.14 - k * 0.04], [s * 0.86 + t, T(-3.3) + 0.03 + k * 0.22, -3.46], [s * 0.86 - t, T(-3.3) + 0.03 + k * 0.22, -3.46]]), { crease: 0.4 })); add('dark', box([s * 1.35, y + 0.02, -3.36], [0.03, 0.2, 0.56], 0.01)); const p = skin(-1.22, 0.62, s); add('dark', loft([[-1.0, 0.03], [-1.2, 0.13], [-1.42, 0.17]].map(([z, h]) => { const q = skin(z, 0.62, s); return [[q[0] + s * 0.006, p[1] - h, z], [q[0] + s * 0.012, p[1] + h, z], [q[0] - s * 0.05, p[1] + h, z], [q[0] - s * 0.05, p[1] - h, z]]; }), { crease: 0.4 })); } } },
        pickup_truck: { nose: 4.5, tail: -4.42, noseDeep: 0.6, tailDeep: 0.24, boxX: 3.6, boxY: 4.2, wide: [[4.5, 1.58], [3.6, 1.66], [2, 1.68], [-3, 1.68], [-4.42, 1.65]], top: [[4.5, 1.58], [3.8, 1.72], [2.4, 1.8], [0.6, 1.83], [-1, 1.84], [-4.42, 1.86]], low: [[4.5, 0.62], [3.4, 0.56], [-3.4, 0.56], [-4.42, 0.68]], mid: 1.1, cladding: true, flare: 0.09,
            axles: [2.94, -2.72], r: 0.74, arch: 0.88, tyre: 0.54, spokes: 6, rim: 'steel', mirror: 1.4, xb: 1.5, xr: 1.22, floor: 0.82, rail: [[1.25, 2.78], [0.2, 2.86], [-1.05, 2.8]], dash: 1.62, lean: 0.26, cabin: { f0: 2.26, f1: 1.3, r0: -1.34, r1: -1.14, fb: 0.07, rb: 0.02, square: 0.7, windows: [[0.15, 0.5], [0.535, 0.88]], bow: 0.26, rbow: 0.06, taper: 0.03 }, rows: [0.98, -0.42], bed: [-4.2, -1.5],
            doors: [[1.72, 1.78], [0.22, 0.2], [-1.16, -1.18]], handles: [0.54, -0.84], face: { grille: [0.82, 1.06, 1.5], slats: 3, bright: true, intake: [0.95, 0.68, 0.82], plate: 0.93, lamp: [0.92, 1.56, 1.18, 1.44, 0.02] }, stern: { lamp: [1.3, 1.56, 1.12, 1.68, 0], plate: 0.94, seam: [1.26, 0.9], valance: [1.4, 0.64, 0.74], step: 0.78, pipe: 0 },
            extra: ({ add, T, skin }) => { const z0 = -4.2, z1 = -1.5, w = 1.4, f = 1.12; add('dark', grid([z0, z1], [-w, w], (z, x) => [x, f, z], { out: [0, 1, 0] })); for (let k = 0; k < 9; k++) add('dark', box([-1.2 + k * 0.3, f + 0.02, (z0 + z1) / 2], [0.12, 0.04, z1 - z0 - 0.1], 0.01)); both(s => { add('dark', grid([z0, z1], [f, 1], (z, y) => [s * w, y === 1 ? T(z) + 0.01 : y, z], { out: [-s, 0, 0] })); add('dark', loft(steps(z0 - 0.08, z1 + 0.03, 10).map(z => { const p = skin(z, 1, 1), x = p[0] + 0.006, y = p[1]; return [[s * (w - 0.02), y, z], [s * x, y, z], [s * (x - 0.012), y + 0.045, z], [s * (w - 0.02), y + 0.045, z]]; }), { crease: 0.4 })); add('dark', loft([-3.45, -3.2, -2.25, -2.0].map((z, i) => { const h = i % 3 ? 0.42 : 0.02; return [[s * w, f, z], [s * 1.02, f, z], [s * 1.02, f + h, z], [s * w, f + h, z]]; }), { crease: 0.4 })); });
                for (const [z, d] of [[z0, 1], [z1, -1]]) add('dark', grid([-w, w], [f, 1], (x, y) => [x, y === 1 ? T(z) + 0.05 : y, z], { out: [0, 0, d] })); add('dark', box([0, 1.7, -4.4], [0.5, 0.08, 0.05], 0.02)); } },
        delivery_van: { nose: 4.75, tail: -4.75, noseDeep: 0.62, tailDeep: 0.16, boxX: 3.4, boxY: 3.6, work: true, wide: [[4.75, 1.5], [3.8, 1.64], [2.6, 1.68], [-4.75, 1.67]], top: [[4.75, 1.62], [4.1, 1.86], [3.4, 2.06], [2.4, 2.12], [-4.75, 2.14]], low: [[4.75, 0.52], [3.8, 0.46], [-3.8, 0.46], [-4.75, 0.56]], mid: 1.1, flare: 0.04,
            axles: [3.22, -2.86], r: 0.64, arch: 0.76, tyre: 0.46, steel: true, rim: 'steel', mirror: 1.8, xb: 1.54, xr: 1.4, floor: 0.8, crown: 0.05, rail: [[2.0, 3.98], [1.0, 4.1], [-4.6, 4.1]], inner: 0.76, dash: 2.98, lean: 0.16, cabin: { f0: 3.5, f1: 2.02, r0: -4.62, r1: -4.52, fb: 0.1, rb: 0.01, square: 0.24, windows: [[0.1, 0.262]], bow: 0.28, rbow: 0.03, taper: 0.02, curve: 2.6, glassBack: false, inside: 1.0 }, rows: [2.2],
            doors: [[2.38, 2.42], [1.18, 1.18], [-1.2, -1.2]], handles: [1.42, 0.9], face: { grille: [0.74, 1.06, 1.38], slats: 4, intake: [0.95, 0.58, 0.76], plate: 0.91, lamp: [0.86, 1.48, 1.22, 1.54, 0.06] }, stern: { lamp: [1.38, 1.58, 1.1, 1.86, 0], plate: 1.1, seam: [1.36, 0.84], valance: [1.4, 0.54, 0.66], step: 0.68, pipe: 0 },
            extra: ({ add, side, rear }) => {
                // Load side: a sliding door on its rail, pressed ribs; the back doors' windows, hinges and latch; a roof hatch.
                both(s => { const at = (z, v, o) => { const u = (3.5 - z) / 8.1, p = side(u, v, s); return [p[0] + s * o, p[1], z]; }; for (const z of [1.18, -1.2]) for (let k = 0; k < 6; k++) add('dark', rod(at(z, k * 0.15, 0.002), at(z, (k + 1) * 0.15, 0.002), 0.012, 4)); add('dark', rod(at(1.18, 0.9, 0.002), at(-1.2, 0.9, 0.002), 0.012, 4)); for (let k = 0; k < 8; k++) add('dark', rod(at(-1.0 - k * 0.42, 0.06, 0.012), at(-1.0 - (k + 1) * 0.42, 0.06, 0.012), 0.024, 5)); for (const [a, b] of [[0.8, -0.9], [-1.5, -4.2]]) for (const [v0, v1] of [[0.14, 0.44], [0.5, 0.82]]) add('main', grid([a, a - 0.08, b + 0.08, b], [v0, v0 + 0.02, v1 - 0.02, v1], (z, v) => at(z, v, z < a && z > b && v > v0 && v < v1 ? 0.03 : 0.001), { out: [s, 0, 0], crease: 0.8 })); });
                const back = (x, v, o) => { const p = rear(x, v); return [p[0], p[1], p[2] - o]; }; both(s => { add('dark', grid(steps(0.12, 0.8, 4), steps(0.38, 0.8, 3), (x, v) => back(s * x, v, 0.012), { out: [0, 0, -1] })); add('pane', grid(steps(0.15, 0.77, 4), steps(0.41, 0.77, 3), (x, v) => back(s * x, v, 0.018), { out: [0, 0, -1] })); for (const v of [0.15, 0.55, 0.88]) { const p = back(s * 0.95, v, 0.03); add('dark', box(p, [0.1, 0.14, 0.08], 0.02)); } }); add('dark', rod(back(0, 0.02, 0.004), back(0, 0.96, 0.004), 0.014, 4)); { const p = back(0.09, 0.16, 0.04); add('dark', box(p, [0.09, 0.36, 0.06], 0.02)); }
                add('redglow', box([0, 4.12, -4.6], [0.5, 0.05, 0.06], 0.01)); add('dark', box([0, 4.2, -1.4], [0.9, 0.06, 0.9], 0.03)); } }
    };

    const MAKERS = {
        alloy_wheel: add => { const one = (slot, m) => add(slot === 'chrome' ? 'main' : slot, m); wheel(one, 0, 0, 0.56, 1, { wide: 0.42 }); },
        car_seat: add => seat((slot, m) => add(slot === 'cloth' ? 'main' : slot, m), 0, 0, 0.1, 0.92)
    };
    for (const id of Object.keys(SPECS)) MAKERS[id] = add => car(add, SPECS[id]);

    /** Draws a part into a block's slots as a unit about its middle: its real size divided out, to come back with its scale. */
    function build(id, addM) {
        const k = BY_ID.get(id).size, by = new Map();
        MAKERS[id]((slot, mesh) => { if (mesh && mesh.index && mesh.index.length) { if (!by.has(slot)) by.set(slot, []); by.get(slot).push(mesh); } });
        for (const [slot, list] of by) for (const mesh of list) {
            const P = mesh.positions, N = mesh.normals;
            for (let i = 0; i < P.length; i += 3) {
                P[i] /= k[0]; P[i + 1] = P[i + 1] / k[1] - 0.5; P[i + 2] /= k[2];
                const x = N[i] * k[0], y = N[i + 1] * k[1], z = N[i + 2] * k[2], l = Math.hypot(x, y, z) || 1; N[i] = x / l; N[i + 1] = y / l; N[i + 2] = z / l;
            }
            addM(slot, mesh);
        }
    }

    const BLOCKS = PARTS.map(p => ({ id: p.id, label: p.label, cat: p.cat, icon: p.icon, defScale: p.size.map(v => v / 10), defMat: p.mat, defColor: p.color, defRough: 0.36, defMetal: 0.8 }));
    /** The seats' places in a car, for a check that people fit, and every mesh as it is drawn (`add(slot, mesh, 'inside')` for what stands in the cabin). */
    const draw = (id, add) => MAKERS[id](add);
    const api = { BLOCKS, SPECS, draw, tools: { grid, steps, curve, cushion, wheel, seat }, has: id => BY_ID.has(id), build, size: id => BY_ID.get(id).size.slice() };
    root.RRAssemblyCarParts = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
