/**
 * RRAssemblyVehicleParts - high-detail aircraft and armored-vehicle parts for the 3D Assembly Builder.
 *
 * Each part is drawn at its own real proportions (`dims`: width, height, length in Builder units, the part's default
 * scale) and handed over as a 1x1x1 unit like every other block, so at its default scale a wheel is round and a wing
 * has its true section. Surfaces that curve are lofted with smooth normals; edges that are plate stay hard.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const CM = need('RRContainerMesh', '../Props/ContainerMesh.js');
    const { sub, norm, cross } = CM.vec;
    const TAU = Math.PI * 2, lerp = (a, b, t) => a + (b - a) * t;

    /** The parts, with the scale that gives each its own proportions. */
    const PARTS = [
        { id: 'fighter_body', label: 'Fighter fuselage', cat: 'hulls', icon: 'fuselage', dims: [1.34, 0.72, 4.7], mat: 'aircraft', color: '#8b98a8' },
        { id: 'fighter_intake', label: 'Fighter air intake', cat: 'hulls', icon: 'intake', dims: [0.4, 0.5, 2.1], mat: 'aircraft', color: '#7d8a9b' },
        { id: 'fighter_canopy', label: 'Fighter canopy', cat: 'hulls', icon: 'cockpit', dims: [0.54, 0.42, 1.72], mat: 'glass', color: '#8fd4f2' },
        { id: 'fighter_cockpit', label: 'Fighter cockpit', cat: 'hulls', icon: 'cockpit', dims: [0.42, 0.62, 1.16], mat: 'industrial', color: '#3a424c' },
        { id: 'swept_wing', label: 'Swept airfoil wing', cat: 'wings', icon: 'wing', dims: [1.7, 0.16, 2.05], mat: 'aircraft', color: '#7d8a9b' },
        { id: 'delta_airfoil', label: 'Delta airfoil wing', cat: 'wings', icon: 'wing', dims: [1.65, 0.16, 2.7], mat: 'aircraft', color: '#7d8a9b' },
        { id: 'airfoil_tailplane', label: 'Airfoil tailplane', cat: 'wings', icon: 'wing', dims: [0.95, 0.09, 1.0], mat: 'aircraft', color: '#7d8a9b' },
        { id: 'airfoil_fin', label: 'Airfoil tail fin', cat: 'wings', icon: 'fin', dims: [0.14, 1.12, 1.3], mat: 'aircraft', color: '#7d8a9b' },
        { id: 'petal_nozzle', label: 'Petal jet nozzle', cat: 'energy', icon: 'thruster', dims: [0.54, 0.54, 0.74], mat: 'industrial', color: '#4b4d52' },
        { id: 'guided_missile', label: 'Guided missile', cat: 'tech', icon: 'cyl', dims: [0.3, 0.3, 1.5], mat: 'smooth', color: '#dfe4e8' },
        { id: 'gear_strut', label: 'Landing gear strut', cat: 'vehicle', icon: 'cyl', dims: [0.24, 0.62, 0.36], mat: 'smooth', color: '#c9d0d6' },
        { id: 'aircraft_wheel', label: 'Aircraft wheel', cat: 'vehicle', icon: 'wheel', dims: [0.17, 0.44, 0.44], mat: 'smooth', color: '#22252a' },
        { id: 'offroad_wheel', label: 'Off-road wheel', cat: 'vehicle', icon: 'wheel', dims: [0.4, 0.96, 0.96], mat: 'smooth', color: '#24262a' },
        { id: 'tank_wheel', label: 'Tank road wheel', cat: 'vehicle', icon: 'wheel', dims: [0.36, 0.56, 0.56], mat: 'smooth', color: '#26282a' },
        { id: 'drive_sprocket', label: 'Drive sprocket', cat: 'vehicle', icon: 'wheel', dims: [0.36, 0.56, 0.56], mat: 'smooth', color: '#4d5148' },
        { id: 'linked_track', label: 'Linked track', cat: 'vehicle', icon: 'track', dims: [0.46, 0.82, 3.9], mat: 'smooth', color: '#3a3c3b' },
        { id: 'armored_truck', label: 'Armored truck body', cat: 'vehicle', icon: 'armor', dims: [1.5, 1.72, 3.9], mat: 'camo', color: '#8b7f5c' },
        { id: 'gun_ring', label: 'Shielded gun ring', cat: 'tech', icon: 'turret', dims: [0.86, 0.72, 1.36], mat: 'camo', color: '#8b7f5c' },
        { id: 'tank_chassis', label: 'Battle tank hull', cat: 'vehicle', icon: 'armor', dims: [2.0, 0.78, 4.1], mat: 'camo', color: '#66724f' },
        { id: 'tank_cupola', label: 'Battle tank turret', cat: 'vehicle', icon: 'turret', dims: [1.72, 0.86, 2.5], mat: 'camo', color: '#66724f' },
        { id: 'tank_cannon', label: 'Tank cannon', cat: 'tech', icon: 'cyl', dims: [0.4, 0.36, 2.7], mat: 'smooth', color: '#565f45' }
    ];
    const BY_ID = new Map(PARTS.map(p => [p.id, p]));

    //-------------------------------------------------------------------------
    // Making surfaces

    /** A mesh turned right side out: its volume is positive when its faces look outward. */
    function outward(mesh) {
        const P = mesh.positions, I = mesh.index;
        let volume = 0;
        for (let t = 0; t < I.length; t += 3) {
            const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
            volume += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
        }
        if (volume < 0) for (let t = 0; t < I.length; t += 3) { const k = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = k; }
        return mesh;
    }
    /** Points and triangles as a mesh; normals smooth across edges flatter than `crease` (the cosine between faces). */
    function meshOf(points, tris, crease, whole) {
        const P = new Float32Array(tris.length * 9), T = new Float32Array(tris.length * 6), I = new Uint32Array(tris.length * 3);
        tris.forEach((tri, t) => tri.forEach((v, k) => { P.set(points[v], (t * 3 + k) * 3); I[t * 3 + k] = t * 3 + k; }));
        const mesh = { positions: P, normals: new Float32Array(P.length), uvs: T, index: I };
        if (whole !== false) outward(mesh);
        const face = tris.map((tri, t) => {
            const at = k => { const i = I[t * 3 + k] * 3; return [P[i], P[i + 1], P[i + 2]]; };
            const a = at(0), n = cross(sub(at(1), a), sub(at(2), a)), l = Math.hypot(n[0], n[1], n[2]) || 1;
            return { n, u: [n[0] / l, n[1] / l, n[2] / l] };
        });
        const near = new Map(), keyAt = i => Math.round(P[i] * 5e4) + ',' + Math.round(P[i + 1] * 5e4) + ',' + Math.round(P[i + 2] * 5e4);
        for (let i = 0; i < I.length; i++) { const k = keyAt(I[i] * 3); if (!near.has(k)) near.set(k, []); near.get(k).push(Math.floor(i / 3)); }
        const limit = crease === undefined ? 0.5 : crease;
        for (let i = 0; i < I.length; i++) {
            const own = face[Math.floor(i / 3)], sum = [0, 0, 0];
            for (const f of near.get(keyAt(I[i] * 3))) if (face[f].u[0] * own.u[0] + face[f].u[1] * own.u[1] + face[f].u[2] * own.u[2] >= limit) for (let k = 0; k < 3; k++) sum[k] += face[f].n[k];
            const l = Math.hypot(sum[0], sum[1], sum[2]) || 1;
            mesh.normals.set([sum[0] / l, sum[1] / l, sum[2] / l], I[i] * 3);
        }
        return mesh;
    }
    /** Rings of points joined into a skin. `caps`: whether each end is closed; `skip(ring, side)`: a face left out. */
    function loft(rings, { caps = [true, true], closed = true, crease, skip, whole } = {}) {
        const n = rings[0].length, points = [].concat(...rings), tris = [], last = closed ? n : n - 1;
        for (let r = 0; r + 1 < rings.length; r++) for (let i = 0; i < last; i++) {
            if (skip && skip(r, i)) continue;
            const j = (i + 1) % n, a = r * n + i, b = r * n + j, c = a + n, d = b + n;
            tris.push([a, b, d], [a, d, c]);
        }
        [[0, false], [rings.length - 1, true]].forEach(([r, end], k) => {
            if (!caps[k]) return;
            const mid = points.length, ring = rings[r];
            points.push([0, 1, 2].map(x => ring.reduce((s, p) => s + p[x], 0) / n));
            for (let i = 0; i < n; i++) { const j = (i + 1) % n; tris.push(end ? [r * n + i, r * n + j, mid] : [r * n + j, r * n + i, mid]); }
        });
        return meshOf(points, tris.filter(([a, b, c]) => { const A = points[a], B = points[b], C = points[c], x = cross(sub(B, A), sub(C, A)); return Math.hypot(x[0], x[1], x[2]) > 1e-9; }), crease, whole);
    }
    /** A profile [[radius, along], ...] turned about the x axis ("x") or the z axis ("z"), its middle at `at`. */
    function turned(profile, sides, axis, at, crease) {
        const rings = profile.map(([r, t]) => Array.from({ length: sides }, (_, i) => {
            const a = i / sides * TAU, u = Math.cos(a) * r, v = Math.sin(a) * r;
            return axis === 'x' ? [at[0] + t, at[1] + u, at[2] + v] : axis === 'y' ? [at[0] + u, at[1] + t, at[2] + v] : [at[0] + u, at[1] + v, at[2] + t];
        }));
        return loft(rings, { crease: crease === undefined ? 0.7 : crease });
    }
    /** A closed outline turned into a ring, hollow in the middle: a tyre, a bezel. */
    function ringed(profile, sides, axis, at, crease) {
        const path = profile.concat([profile[0]]), rings = path.map(([r, t]) => Array.from({ length: sides }, (_, i) => { const a = i / sides * TAU, u = Math.cos(a) * r, v = Math.sin(a) * r; return axis === 'x' ? [at[0] + t, at[1] + u, at[2] + v] : axis === 'y' ? [at[0] + u, at[1] + t, at[2] + v] : [at[0] + u, at[1] + v, at[2] + t]; }));
        return loft(rings, { caps: [false, false], crease: crease === undefined ? 0.7 : crease });
    }
    /** A wheel's face: from its rim in to its hub, solid down to `back` behind it. */
    const dished = (profile, back, sides, axis, at, crease) => turned([[0.005, back], [profile[0][0], back]].concat(profile), sides, axis, at, crease);
    const box = (at, size, bevel) => CM.chamferBox(at, size, bevel === undefined ? Math.min(size[0], size[1], size[2]) * 0.16 : bevel);
    /** A mesh moved by `fn`; a turn in the YZ, XZ or XY plane by `a` radians about `at`. */
    function spun(mesh, plane, a, at) {
        const c = Math.cos(a), s = Math.sin(a), [u, v] = plane === 'x' ? [1, 2] : plane === 'y' ? [2, 0] : [0, 1];
        const go = (p, o) => { const q = p.slice(), x = p[u] - o[u], y = p[v] - o[v]; q[u] = o[u] + x * c - y * s; q[v] = o[v] + x * s + y * c; return q; };
        CM.transform(mesh, p => go(p, at || [0, 0, 0]), n => go(n, [0, 0, 0]));
        return mesh;
    }
    /** A round bar along a path, its joints smooth. */
    function tube(path, r, sides = 6) {
        return loft(path.map((p, i) => {
            const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...t) || 1, d = t.map(v => v / l), k = Math.abs(d[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
            const u = [k[1] * d[2] - k[2] * d[1], k[2] * d[0] - k[0] * d[2], k[0] * d[1] - k[1] * d[0]], m = Math.hypot(...u), U = u.map(v => v / m), V = [d[1] * U[2] - d[2] * U[1], d[2] * U[0] - d[0] * U[2], d[0] * U[1] - d[1] * U[0]];
            return Array.from({ length: sides }, (_, j) => { const q = j / sides * TAU; return [0, 1, 2].map(n => p[n] + (U[n] * Math.cos(q) + V[n] * Math.sin(q)) * r); });
        }), { crease: 0.2 });
    }
    /** A rod between two points. */
    function rod(a, b, r, sides) {
        const d = norm(sub(b, a)), u = norm(cross(Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], d)), v = cross(d, u);
        const ring = p => Array.from({ length: sides || 8 }, (_, i) => { const t = i / (sides || 8) * TAU; return [0, 1, 2].map(k => p[k] + (u[k] * Math.cos(t) + v[k] * Math.sin(t)) * r); });
        return loft([ring(a), ring(b)], { crease: 0.6 });
    }
    /**
     * A plate from its corners (in order round it), `thick` deep behind the side it shows, its rim bevelled. The side
     * shown is the one away from `inside`.
     */
    function plate(corners, thick, bevel, inside) {
        const n0 = norm(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0]))), mid = [0, 1, 2].map(k => corners.reduce((s, p) => s + p[k], 0) / corners.length);
        const d = sub(mid, inside || [0, 0, 0]), n = n0[0] * d[0] + n0[1] * d[1] + n0[2] * d[2] < 0 ? n0.map(x => -x) : n0, b = bevel === undefined ? thick * 0.4 : bevel;
        const drawn = (deep, inset) => corners.map(p => { const to = sub(mid, p), l = Math.hypot(...to) || 1; return [0, 1, 2].map(k => p[k] - n[k] * deep + to[k] / l * inset); });
        return loft([drawn(0, b * 1.4), drawn(b, 0), drawn(thick, 0)], { crease: 0.92 });
    }
    /** A curve through table rows [t, a, b, ...] at `t` (first column falling or rising), smooth at each row. */
    function through(rows, t) {
        const up = rows[rows.length - 1][0] > rows[0][0];
        let i = 0;
        while (i + 2 < rows.length && (up ? rows[i + 1][0] < t : rows[i + 1][0] > t)) i++;
        const p1 = rows[i], p2 = rows[i + 1], p0 = rows[i - 1] || p1, p3 = rows[i + 2] || p2, k = Math.max(0, Math.min(1, (t - p1[0]) / (p2[0] - p1[0]))), k2 = k * k, k3 = k2 * k;
        return p1.map((_, c) => c ? 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * k + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * k2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * k3) : t);
    }

    //-------------------------------------------------------------------------
    // Aircraft

    // Along the fuselage from the nose: z, half width, top, bottom, the height of its widest line, how square it is.
    const BODY = [[2.35, 0.012, -0.05, -0.075, -0.062, 2], [2.2, 0.055, -0.015, -0.115, -0.06, 2], [1.9, 0.125, 0.05, -0.175, -0.055, 2], [1.5, 0.195, 0.115, -0.225, -0.045, 2.1],
        [1.05, 0.25, 0.165, -0.265, -0.03, 2.2], [0.6, 0.29, 0.19, -0.29, -0.02, 2.3], [0.2, 0.36, 0.235, -0.305, -0.01, 2.5], [-0.2, 0.49, 0.285, -0.315, 0, 2.9], [-0.7, 0.6, 0.3, -0.32, 0, 3.3],
        [-1.2, 0.62, 0.28, -0.31, 0, 3.4], [-1.7, 0.585, 0.24, -0.28, -0.005, 3.2], [-2.1, 0.53, 0.2, -0.245, -0.01, 3], [-2.35, 0.49, 0.17, -0.22, -0.015, 2.9]];
    const COCKPIT = { from: 0.28, to: 1.26, half: 0.185, floor: -0.2 };
    function bodyRing(z, sides) {
        const [, w, top, bottom, mid, square] = through(BODY, z), e = 2 / square;
        return Array.from({ length: sides }, (_, i) => {
            const a = i / sides * TAU, c = Math.cos(a), s = Math.sin(a), pow = x => Math.sign(x) * Math.pow(Math.abs(x), e);
            return [w * pow(c), mid + (s > 0 ? top - mid : mid - bottom) * pow(s), z];
        });
    }
    function fighterBody(add) {
        const sides = 44, zs = [];
        for (let z = 2.35; z > -2.351;) { zs.push(z); z -= z > 1.9 ? 0.09 : z > 1.3 ? 0.12 : 0.14; }
        for (const z of [COCKPIT.to, COCKPIT.from]) zs[zs.reduce((b, x, i) => (Math.abs(x - z) < Math.abs(zs[b] - z) ? i : b), 0)] = z;
        const rings = zs.map(z => bodyRing(z, sides));
        const open = (r, i) => zs[r] <= COCKPIT.to + 1e-6 && zs[r + 1] >= COCKPIT.from - 1e-6 && i > 0 && i < sides / 2 - 1 && [rings[r][i], rings[r][i + 1], rings[r + 1][i], rings[r + 1][i + 1]].every(p => Math.abs(p[0]) < COCKPIT.half + 0.03 && p[1] > 0.05);
        add('main', loft(rings, { crease: 0.4, skip: open }));
        // The spine behind the canopy, running down to between the engines.
        const spine = [[0.3, 0.17, 0.4], [-0.1, 0.17, 0.4], [-0.6, 0.14, 0.385], [-1.2, 0.1, 0.33], [-1.8, 0.06, 0.26], [-2.2, 0.02, 0.2]];
        add('main', loft(spine.map(([z, w, y]) => { const base = through(BODY, z)[2] - 0.05; return Array.from({ length: 13 }, (_, i) => { const a = Math.PI * i / 12; return [Math.cos(a) * w, base + Math.sin(a) * (y - base), z]; }); }), { closed: true, crease: 0.5 }));
        // Leading-edge root extensions: the sharp shelf from beside the cockpit into the wing.
        for (const s of [1, -1]) {
            const edge = [[1.25, 0.235], [0.85, 0.34], [0.4, 0.46], [0, 0.6], [-0.35, 0.67]];
            add('main', loft(edge.map(([z, x]) => { const [, w] = through(BODY, z), y = 0.035; return [[s * (w - 0.06), y + 0.045, z], [s * x, y + 0.008, z], [s * x, y - 0.008, z], [s * (w - 0.06), y - 0.05, z]]; }), { crease: 0.8 }));
        }
        // Radome seam, air-data probe, gun port, dorsal and belly blades, vents, access doors, gear doors.
        const collar = (z, grow) => bodyRing(z, sides).map(p => { const m = through(BODY, z)[4]; return [p[0] * grow, m + (p[1] - m) * grow, z]; });
        add('trim', loft([collar(1.93, 1.012), collar(1.9, 1.022), collar(1.87, 1.012)], { caps: [false, false], crease: 0.4, whole: true }));
        add('trim', rod([0, -0.062, 2.34], [0, -0.062, 2.62], 0.0075, 6));
        add('trim', spun(box([0.17, 0.115, 1.42], [0.03, 0.03, 0.34], 0.008), 'z', 0.7, [0.17, 0.115, 1.42]));
        for (const [y, z, h] of [[0.385, -0.35, 0.1], [-0.33, 0.45, -0.09], [-0.335, -0.35, -0.09]]) add('trim', loft([[0, 1], [1, 0.45]].map(([t, k]) => [[0.008, y + h * t, z + 0.07 * k], [0, y + h * t, z + 0.085 * k], [-0.008, y + h * t, z + 0.07 * k], [-0.008, y + h * t, z - 0.07], [0.008, y + h * t, z - 0.07]]), { crease: 0.8 }));
        for (const s of [1, -1]) {
            for (let k = 0; k < 5; k++) add('trim', box([s * 0.4, 0.262 - k * 0.003, -0.55 - k * 0.07], [0.17, 0.02, 0.022], 0.004));
            add('trim', box([s * 0.27, -0.316, -0.75], [0.2, 0.016, 0.62], 0.004));
            add('trim', box([s * 0.275, -0.327, -0.75], [0.012, 0.012, 0.62], 0.003));
            add('glow', box([s * 0.232, 0.03, 1.32], [0.012, 0.022, 0.26], 0.003));
        }
        add('trim', box([0, -0.262, 1.16], [0.15, 0.018, 0.5], 0.004));
        add('trim', box([0, 0.3, -1.62], [0.05, 0.05, 0.16], 0.012));
        add('trim', box([0, -0.02, -2.34], [0.12, 0.26, 0.1], 0.02));
    }
    function fighterCockpit(add) {
        // The tub the body is open over: floor, walls, consoles, panel with screens, and an ejection seat.
        const h = 0.2;
        add('main', box([0, -0.29, 0], [0.4, 0.04, 1.14], 0.01));
        for (const s of [1, -1]) { add('main', box([s * h, -0.08, 0], [0.02, 0.42, 1.14], 0.005)); add('trim', box([s * 0.155, -0.08, 0.02], [0.07, 0.1, 0.72], 0.012)); for (let k = 0; k < 6; k++) add(k % 3 ? 'main' : 'glow', box([s * 0.155, -0.026, -0.2 + k * 0.08], [0.018, 0.012, 0.018], 0.003)); }
        add('main', box([0, -0.08, -0.56], [0.4, 0.42, 0.02], 0.005)); add('main', box([0, -0.12, 0.56], [0.4, 0.34, 0.02], 0.005));
        add('trim', spun(box([0, 0.06, 0.4], [0.36, 0.2, 0.1], 0.03), 'x', -0.25, [0, 0.06, 0.4]));
        for (const [x, y, w, t] of [[-0.085, 0.065, 0.11, 0.09], [0.085, 0.065, 0.11, 0.09], [0, 0, 0.09, 0.055]]) add('glow', spun(box([x, y, 0.35], [w, t, 0.008], 0.002), 'x', -0.25, [0, 0.06, 0.4]));
        add('trim', box([0, 0.19, 0.44], [0.075, 0.07, 0.1], 0.012)); add('glass', spun(box([0, 0.27, 0.42], [0.09, 0.1, 0.006], 0.001), 'x', 0.5, [0, 0.27, 0.42]));
        add('trim', spun(box([0, 0, -0.4], [0.25, 0.6, 0.09], 0.025), 'x', 0.2, [0, 0, -0.4]));
        add('main', spun(box([0, -0.02, -0.355], [0.19, 0.46, 0.05], 0.02), 'x', 0.2, [0, 0, -0.4])); add('trim', box([0, 0.27, -0.44], [0.17, 0.12, 0.09], 0.02));
        add('main', box([0, -0.2, -0.18], [0.21, 0.07, 0.34], 0.02)); for (const s of [1, -1]) add('trim', box([s * 0.12, -0.16, -0.2], [0.025, 0.14, 0.36], 0.006));
        add('trim', rod([0, -0.27, 0.1], [0, -0.08, 0.06], 0.012, 6)); add('trim', box([0, -0.05, 0.06], [0.03, 0.08, 0.035], 0.01));
    }
    function fighterCanopy(add) {
        const L = 0.86, W = 0.255, arc = (t, grow) => {
            // Rises fast behind the windscreen, long and low toward the spine.
            const u = Math.max(0, Math.min(1, t)), high = Math.pow(Math.sin(Math.pow(u, 0.74) * Math.PI), 0.72) * 0.39, wide = Math.pow(Math.sin(Math.pow(u, 0.8) * Math.PI), 0.5) * W;
            const z = L - u * L * 2;
            return Array.from({ length: 19 }, (_, i) => { const a = Math.PI * i / 18; return [Math.cos(a) * (wide + grow), -0.2 + Math.sin(a) * (high + grow), z]; });
        };
        const at = Array.from({ length: 25 }, (_, i) => 0.012 + 0.976 * i / 24);
        add('glass', loft(at.map(t => arc(t, 0)), { closed: false, caps: [false, false], crease: 0.2 }));
        for (const [t, w] of [[0.27, 0.014], [0.7, 0.016]]) add('trim', loft([arc(t - w, 0.002), arc(t - w, 0.012), arc(t + w, 0.012), arc(t + w, 0.002)], { closed: false, caps: [false, false], crease: 0.5 }));
        for (const s of [1, -1]) add('trim', loft(at.map(t => { const p = arc(t, 0)[s > 0 ? 0 : 18]; return [[p[0] - s * 0.012, p[1] - 0.012, p[2]], [p[0] + s * 0.014, p[1] - 0.012, p[2]], [p[0] + s * 0.012, p[1] + 0.022, p[2]], [p[0] - s * 0.012, p[1] + 0.022, p[2]]]; }), { crease: 0.7 }));
        for (const s of [1, -1]) add('trim', rod([s * 0.2, 0.05, 0.37], [s * 0.215, -0.09, 0.4], 0.006, 5));
    }
    function fighterIntake(add) {
        const ring = (z, w, h, x, y, rake) => Array.from({ length: 28 }, (_, i) => { const a = i / 28 * TAU, p = v => Math.sign(v) * Math.pow(Math.abs(v), 0.42), py = p(Math.sin(a)) * h; return [x + p(Math.cos(a)) * w, y + py, z + (rake || 0) * py]; });
        add('main', loft([ring(1.0, 0.155, 0.225, 0.03, 0, 0.45), ring(0.95, 0.17, 0.238, 0.03, 0, 0.45), ring(0.4, 0.18, 0.24, 0.015, 0.005, 0.2), ring(-0.2, 0.17, 0.225, -0.01, 0.015), ring(-0.7, 0.13, 0.18, -0.06, 0.02), ring(-1.05, 0.05, 0.09, -0.12, 0.02)], { caps: [false, true], crease: 0.4 }));
        // The dark duct inside the lip, and a fan face at the end of it.
        const duct = loft([ring(1.0, 0.155, 0.225, 0.03, 0, 0.45), ring(0.93, 0.135, 0.2, 0.03, 0, 0.45), ring(0.35, 0.12, 0.17, 0.0, 0)], { caps: [false, true], crease: 0.4 });
        for (let t = 0; t < duct.index.length; t += 3) { const k = duct.index[t + 1]; duct.index[t + 1] = duct.index[t + 2]; duct.index[t + 2] = k; }
        for (let i = 0; i < duct.normals.length; i++) duct.normals[i] *= -1;
        add('trim', duct);
        add('trim', box([-0.155, 0, 0.92], [0.012, 0.44, 0.36], 0.004));
        for (let k = 0; k < 4; k++) add('trim', box([0.02, 0.236 - k * 0.002, 0.34 - k * 0.055], [0.18, 0.012, 0.018], 0.003));
        add('trim', box([0.194, 0.02, 0.1], [0.012, 0.13, 0.2], 0.003));
    }
    /**
     * A wing from its outline: rows [span, leading edge z, trailing edge z, thickness], root first, along +x. The
     * moving surfaces behind `hinge` (a share of the chord) are parted from it by a groove, and split at `cuts`.
     */
    function airfoil(add, rows, { hinge = 0.74, cuts = [], up = false } = {}) {
        const half = 15, points = Array.from({ length: half + 1 }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * i / half));
        const thick = c => 5 * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1036 * c * c * c * c);
        const spans = []; for (let r = 0; r + 1 < rows.length; r++) for (let k = 0; k < 6; k++) spans.push(rows[r].map((v, c) => lerp(v, rows[r + 1][c], k / 6))); spans.push(rows[rows.length - 1]);
        const place = (x, y, z) => (up ? [y, x, z] : [x, y, z]);
        const ring = ([x, lead, trail, t]) => { const chord = lead - trail, groove = c => (Math.abs(c - hinge) < 0.018 ? 0.62 : 1); return points.slice().reverse().map(c => place(x, thick(c) * t * groove(c) + 0.0015, lead - c * chord)).concat(points.slice(1, -1).map(c => place(x, -thick(c) * t * groove(c) * 0.72 - 0.0015, lead - c * chord))); };
        const [last] = rows.slice(-1), tip = [last[0] + 0.02, last[1] - (last[1] - last[2]) * 0.12, last[2] + (last[1] - last[2]) * 0.06, last[3] * 0.35];
        add('main', loft(spans.concat([tip]).map(ring), { crease: 0.55 }));
        const at = share => { const x = lerp(rows[0][0], last[0], share); let i = 0; while (i + 2 < rows.length && rows[i + 1][0] < x) i++; const k = (x - rows[i][0]) / (rows[i + 1][0] - rows[i][0]); return rows[i].map((v, c) => lerp(v, rows[i + 1][c], k)); };
        // The hinge line, the cuts between flap and aileron, their actuator fairings, and the leading edge's metal strip.
        for (const side of [1, -1]) {
            const line = spans.map(([x, lead, trail, t]) => { const c = lead - trail, z = lead - hinge * c, y = side * thick(hinge) * t * (side > 0 ? 1 : 0.72); return [place(x, y + side * 0.001, z + 0.006), place(x, y + side * 0.001, z - 0.006), place(x, y - side * 0.008, z)]; });
            add('trim', loft(line, { crease: 0.9 }));
        }
        for (const cut of cuts) { const [x, lead, trail, t] = at(cut), c = lead - trail, y = thick(hinge) * t; add('trim', CM.chamferBox(place(x, 0, (lead - hinge * c + trail) / 2), up ? [y * 1.9, 0.01, c * (1 - hinge)] : [0.01, y * 1.9, c * (1 - hinge)], 0.002)); }
        if (!up) for (const share of cuts.map(c => c - 0.14)) { const [x, lead, trail, t] = at(share), z = lead - hinge * (lead - trail); add('main', loft([[0.2, 0.006], [0.1, 0.022], [-0.02, 0.03], [-0.16, 0.018], [-0.26, 0.004]].map(([dz, r]) => Array.from({ length: 10 }, (_, i) => { const a = i / 10 * TAU; return [x + Math.cos(a) * r * 0.7, -t * 0.4 + Math.sin(a) * r, z + dz]; })), { crease: 0.3 })); }
        const edge = spans.map(([x, lead, trail, t]) => { const c = lead - trail, e = 0.03; return [place(x, thick(e) * t * 1.04, lead - e * c), place(x, 0, lead + 0.004), place(x, -thick(e) * t * 0.78, lead - e * c)]; });
        add('trim', loft(edge, { closed: true, crease: 0.4 }));
    }
    const sweptWing = add => { airfoil(add, [[-0.85, 1.0, -0.78, 0.15], [-0.1, 0.34, -0.78, 0.1], [0.78, -0.42, -0.94, 0.045]], { cuts: [0.52, 0.93] }); add('trim', turned([[0.004, 0.42], [0.022, 0.36], [0.026, -0.3], [0.014, -0.42]], 10, 'z', [0.82, 0, -0.6], 0.5)); add('trim', box([0.18, -0.066, -0.2], [0.035, 0.085, 0.62], 0.012)); };
    const deltaWing = add => { airfoil(add, [[-0.82, 1.32, -1.02, 0.15], [-0.05, 0.36, -1.08, 0.1], [0.76, -0.72, -1.26, 0.04]], { hinge: 0.8, cuts: [0.45, 0.9] }); add('trim', turned([[0.004, 0.42], [0.022, 0.36], [0.026, -0.3], [0.014, -0.42]], 10, 'z', [0.79, 0, -0.95], 0.5)); add('trim', box([0.12, -0.066, -0.42], [0.035, 0.085, 0.66], 0.012)); };
    const tailplane = add => airfoil(add, [[-0.47, 0.48, -0.36, 0.08], [0.45, -0.16, -0.5, 0.035]], { hinge: 0.7 });
    const tailFin = add => { airfoil(add, [[-0.55, 0.64, -0.5, 0.11], [0.3, -0.06, -0.58, 0.07], [0.53, -0.26, -0.62, 0.045]], { hinge: 0.7, cuts: [0.78], up: true }); add('trim', box([0, 0.36, -0.36], [0.05, 0.045, 0.42], 0.012)); add('glow', box([0, 0.36, -0.59], [0.03, 0.03, 0.03], 0.006)); };
    function petalNozzle(add) {
        const petals = 16;
        add('trim', turned([[0.262, 0.36], [0.27, 0.3], [0.262, 0.05], [0.25, 0.03]], 32, 'z', [0, 0, 0], 0.6));
        for (const z of [0.31, 0.19, 0.07]) add('main', turned([[0.262, 0.012], [0.272, 0.006], [0.272, -0.006], [0.262, -0.012]], 32, 'z', [0, 0, z], 0.4));
        for (let k = 0; k < petals; k++) {
            const a0 = (k + 0.06) / petals * TAU, a1 = (k + 0.94) / petals * TAU, am = (a0 + a1) / 2, on = (a, r, z) => [Math.cos(a) * r, Math.sin(a) * r, z];
            add('main', loft([[0.06, 0.258, 0.232], [-0.12, 0.244, 0.218], [-0.36, 0.192, 0.176]].map(([z, r, inner]) => [on(a0, r, z), on(am, r + 0.012, z), on(a1, r, z), on(a1, inner, z), on(a0, inner, z)]), { crease: 0.8 }));
            add('trim', rod(on(am, 0.272, 0.02), on(am, 0.232, -0.2), 0.0065, 5));
        }
        const inner = loft([[0.225, 0.02], [0.205, -0.12], [0.172, -0.345]].map(([r, z]) => Array.from({ length: 32 }, (_, i) => { const a = i / 32 * TAU; return [Math.cos(a) * r, Math.sin(a) * r, z]; })), { caps: [false, false], crease: 0.3, whole: false });
        for (let i = 0; i < inner.normals.length; i += 3) { const x = inner.positions[i], y = inner.positions[i + 1], l = Math.hypot(x, y) || 1; inner.normals.set([-x / l, -y / l, 0], i); }
        for (let t = 0; t < inner.index.length; t += 3) { const p = inner.positions, a = inner.index[t] * 3, b = inner.index[t + 1] * 3, c = inner.index[t + 2] * 3, n = cross([p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]); if (n[0] * p[a] + n[1] * p[a + 1] > 0) { const k = inner.index[t + 1]; inner.index[t + 1] = inner.index[t + 2]; inner.index[t + 2] = k; } }
        add('trim', inner);
        add('glow', turned([[0.17, 0.004], [0.17, -0.004]], 28, 'z', [0, 0, -0.02], 0.5));
        for (let k = 0; k < 12; k++) { const a = k / 12 * TAU; add('trim', rod([Math.cos(a) * 0.05, Math.sin(a) * 0.05, -0.035], [Math.cos(a) * 0.205, Math.sin(a) * 0.205, -0.035], 0.006, 4)); }
        add('trim', turned([[0.055, 0.02], [0.05, -0.05], [0.012, -0.11]], 14, 'z', [0, 0, -0.02], 0.4));
    }
    function guidedMissile(add) {
        add('main', turned([[0.045, 0.6], [0.05, 0.52], [0.05, -0.68], [0.044, -0.72]], 16, 'z', [0, 0, 0], 0.5));
        add('trim', turned([[0.004, 0.745], [0.02, 0.725], [0.036, 0.675], [0.046, 0.6]], 16, 'z', [0, 0, 0], 0.2));
        for (const z of [0.46, 0.1, -0.28]) add('trim', turned([[0.0505, 0.014], [0.053, 0.01], [0.053, -0.01], [0.0505, -0.014]], 16, 'z', [0, 0, z], 0.3));
        add('trim', turned([[0.036, 0], [0.028, -0.03]], 12, 'z', [0, 0, -0.72], 0.5));
        for (let k = 0; k < 4; k++) for (const [z0, len, span, sweep] of [[0.36, 0.13, 0.085, 0.07], [-0.5, 0.2, 0.098, 0.1]]) {
            const fin = loft([[0.046, z0 + len / 2, z0 - len / 2], [0.046 + span, z0 + len / 2 - sweep, z0 - len / 2 - 0.01]].map(([r, a, b]) => [[0.005, r, (a + b) / 2], [0, r, a], [-0.005, r, (a + b) / 2], [0, r, b]]), { crease: 0.9 });
            add('trim', spun(fin, 'z', TAU * (k + 0.5) / 4));
        }
    }
    function gearStrut(add) {
        add('main', turned([[0.034, 0.31], [0.038, 0.28], [0.038, -0.02], [0.044, -0.04], [0.044, -0.08], [0.036, -0.085]], 14, 'y', [0, 0, 0], 0.5));
        add('trim', turned([[0.022, -0.08], [0.022, -0.27]], 12, 'y', [0, 0, 0], 0.5));
        add('main', box([0, -0.27, 0], [0.1, 0.05, 0.06], 0.012)); add('main', rod([0, 0.08, 0.02], [0, 0.29, 0.17], 0.017, 8)); add('trim', rod([0, 0.02, 0.02], [0, 0.18, 0.11], 0.011, 6));
        for (const [a, b] of [[[0, -0.05, -0.04], [0, -0.15, -0.115]], [[0, -0.15, -0.115], [0, -0.25, -0.03]]]) for (const x of [-0.022, 0.022]) add('main', rod([a[0] + x, a[1], a[2]], [b[0] + x, b[1], b[2]], 0.009, 5));
        add('trim', rod([-0.034, -0.15, -0.115], [0.034, -0.15, -0.115], 0.011, 6)); add('trim', rod([0.04, 0.24, 0], [0.04, -0.24, 0.012], 0.0065, 5));
        add('main', box([-0.105, 0.09, 0], [0.012, 0.36, 0.3], 0.004)); add('trim', box([-0.097, 0.09, 0], [0.008, 0.3, 0.03], 0.002));
    }

    //-------------------------------------------------------------------------
    // Wheels and tracks. Each turns about x; its outer face looks to +x, its inner one is plain.

    function aircraftWheel(add) {
        add('main', ringed([[0.13, 0.055], [0.165, 0.076], [0.195, 0.074], [0.213, 0.06], [0.2195, 0.048], [0.2195, 0.032], [0.212, 0.029], [0.212, 0.021], [0.22, 0.018], [0.22, -0.018], [0.212, -0.021], [0.212, -0.029], [0.2195, -0.032], [0.2195, -0.048], [0.213, -0.06], [0.195, -0.074], [0.165, -0.076], [0.13, -0.055]], 28, 'x', [0, 0, 0], 0.62));
        for (const s of [1, -1]) {
            add('trim', dished([[0.137, s * 0.05], [0.137, s * 0.066], [0.124, s * 0.068], [0.114, s * 0.03], [0.05, s * 0.036], [0.045, s * 0.07], [0.012, s * 0.074]], 0, 24, 'x', [0, 0, 0], 0.6));
            for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; add('main', turned([[0.0165, 0.004], [0.0165, -0.004]], 10, 'x', [s * 0.0335, Math.cos(a) * 0.082, Math.sin(a) * 0.082], 0.5)); if (k % 2) add('trim', turned([[0.009, 0.004], [0.009, -0.003]], 6, 'x', [s * 0.068, Math.cos(a + 0.39) * 0.06, Math.sin(a + 0.39) * 0.06], 0.9)); }
        }
    }
    function offroadWheel(add) {
        // The carcass, then three rows of tread blocks: pairs over each shoulder, staggered, and a broken centre rib.
        add('main', ringed([[0.265, 0.15], [0.3, 0.185], [0.365, 0.2], [0.42, 0.188], [0.442, 0.165], [0.448, 0.08], [0.448, -0.08], [0.442, -0.165], [0.42, -0.188], [0.365, -0.2], [0.3, -0.185], [0.265, -0.15]], 44, 'x', [0, 0, 0], 0.55));
        const lugs = 22;
        for (let k = 0; k < lugs; k++) for (const s of [1, -1]) {
            const a = (k + (s > 0 ? 0 : 0.5)) / lugs * TAU, lug = (deep, r0, r1, x0, x1, lean) => {
                const on = (x, t, r) => [x, Math.cos(a + t) * r, Math.sin(a + t) * r], hw = deep;
                return loft([[r0, 1.12], [r1 - 0.006, 1], [r1, 0.86]].map(([r, w]) => [on(s * x0, -hw * w - lean, r), on(s * x1, -hw * w + lean, r), on(s * x1, hw * w + lean, r), on(s * x0, hw * w - lean, r)]), { caps: [false, true], crease: 0.9 });
            };
            add('main', lug(0.083, 0.438, 0.48, 0.072, 0.17, 0.02));
            add('main', lug(0.072, 0.44, 0.479, 0.008, 0.058, -0.03));
            // Over the shoulder and down the sidewall.
            const on = (x, t, r) => [s * x, Math.cos(a + t) * r, Math.sin(a + t) * r];
            add('main', loft([[0.166, 0.466], [0.196, 0.432], [0.209, 0.386]].map(([x, r]) => [on(x, -0.07, r), on(x, 0.07, r), on(x - 0.03, 0.07, r - 0.02), on(x - 0.03, -0.07, r - 0.02)]), { crease: 0.85 }));
        }
        add('main', ringed([[0.33, 0.194], [0.338, 0.207], [0.346, 0.194]], 44, 'x', [0, 0, 0], 0.3)); add('main', ringed([[0.33, -0.194], [0.338, -0.207], [0.346, -0.194]], 44, 'x', [0, 0, 0], 0.3));
        // Rim: a beadlock ring with bolts, a deep dish, ten holes, the hub with lug nuts and the inflation valve.
        add('trim', dished([[0.292, 0.186], [0.284, 0.204], [0.262, 0.204], [0.246, 0.17], [0.228, 0.08], [0.19, 0.055], [0.12, 0.075], [0.112, 0.12], [0.075, 0.135], [0.07, 0.17], [0.01, 0.176]], 0, 40, 'x', [0, 0, 0], 0.6));
        add('trim', dished([[0.292, -0.186], [0.262, -0.196], [0.24, -0.1], [0.12, -0.08], [0.01, -0.08]], 0, 32, 'x', [0, 0, 0], 0.6));
        for (let k = 0; k < 20; k++) { const a = k / 20 * TAU; add('trim', turned([[0.0085, 0.008], [0.0085, -0.004]], 6, 'x', [0.206, Math.cos(a) * 0.273, Math.sin(a) * 0.273], 0.9)); }
        for (let k = 0; k < 10; k++) { const a = k / 10 * TAU; add('main', turned([[0.021, 0.006], [0.021, -0.01]], 12, 'x', [0.066, Math.cos(a) * 0.17, Math.sin(a) * 0.17], 0.6)); const b = a + 0.31; add('trim', turned([[0.013, 0.022], [0.013, 0]], 6, 'x', [0.12, Math.cos(b) * 0.094, Math.sin(b) * 0.094], 0.9)); }
        add('main', rod([0.12, 0.05, 0.06], [0.2, 0.17, 0.2], 0.007, 5));
    }
    function tankWheel(add) {
        for (const x of [0.1, -0.1]) {
            add('main', ringed([[0.225, 0.062], [0.262, 0.06], [0.272, 0.045], [0.272, -0.045], [0.262, -0.06], [0.225, -0.062]], 36, 'x', [x, 0, 0], 0.7));
            const s = Math.sign(x);
            add('trim', dished([[0.227, s * 0.066], [0.215, s * 0.07], [0.2, s * 0.03], [0.12, s * 0.018], [0.095, s * 0.05], [0.085, s * 0.075], [0.02, s * 0.078]], 0, 32, 'x', [x, 0, 0], 0.6));
            for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; add('trim', spun(box([x + s * 0.03, 0.158, 0], [0.028, 0.088, 0.018], 0.004), 'x', a)); add('trim', turned([[0.011, 0.012], [0.011, -0.012]], 6, 'x', [x + s * 0.062, Math.cos(a + 0.39) * 0.068, Math.sin(a + 0.39) * 0.068], 0.9)); }
        }
        add('trim', turned([[0.06, 0.1], [0.06, -0.1]], 16, 'x', [0, 0, 0], 0.5));
    }
    function driveSprocket(add) {
        const teeth = 11;
        for (const x of [0.115, -0.115]) {
            const rim = [], n = teeth * 4;
            for (let i = 0; i < n; i++) { const a = i / n * TAU, r = [0.272, 0.272, 0.224, 0.224][i % 4]; rim.push([Math.cos(a) * r, Math.sin(a) * r]); }
            add('main', loft([x - 0.02, x + 0.02].map(t => rim.map(([u, v]) => [t, u, v])), { crease: 0.9 }));
            const s = Math.sign(x); add('trim', turned([[0.205, s * 0.022], [0.2, s * 0.045], [0.13, s * 0.03], [0.1, s * 0.055], [0.02, s * 0.06]], 28, 'x', [x, 0, 0], 0.6));
            for (let k = 0; k < 10; k++) { const a = k / 10 * TAU; add('trim', turned([[0.012, 0.01], [0.012, -0.01]], 6, 'x', [x + s * 0.043, Math.cos(a) * 0.168, Math.sin(a) * 0.168], 0.9)); }
        }
        add('trim', turned([[0.12, 0.1], [0.12, -0.1]], 20, 'x', [0, 0, 0], 0.5));
    }
    /** The run of a track (y, z, along its middle line) `s` of the way round: flat on the ground, up to a wheel at each end, back over the top with a little sag. */
    const TRACK = { links: 58, front: [0.08, 1.62, 0.27], rear: [0.08, -1.62, 0.27], low: -0.355, flat: 1.28 };
    let trackLine = null;
    function trackAt(s) {
        if (!trackLine) {
            const p = [], T = TRACK, arc = ([cy, cz, r], a0, a1) => { for (let k = 0; k <= 16; k++) { const a = lerp(a0, a1, k / 16); p.push([cy + Math.sin(a) * r, cz + Math.cos(a) * r]); } };
            p.push([T.low, -T.flat], [T.low, T.flat]);
            arc(T.front, -1.02, Math.PI / 2);
            for (let k = 1; k < 24; k++) { const t = k / 24; p.push([0.35 - Math.sin(t * Math.PI) * 0.035 + Math.sin(t * Math.PI * 4) * 0.006, lerp(T.front[1], T.rear[1], t)]); }
            arc(T.rear, Math.PI / 2, Math.PI + 1.02);
            p.push([T.low, -T.flat]);
            const at = [0]; for (let i = 1; i < p.length; i++) at.push(at[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
            trackLine = { p, at, length: at[at.length - 1] };
        }
        const { p, at, length } = trackLine, d = ((s % 1) + 1) % 1 * length;
        let i = 0; while (i + 2 < at.length && at[i + 1] < d) i++;
        const k = (d - at[i]) / ((at[i + 1] - at[i]) || 1);
        return [lerp(p[i][0], p[i + 1][0], k), lerp(p[i][1], p[i + 1][1], k)];
    }
    /** The links of a track, `phase` of a link further round (0 to 1). Same order of points at every phase, so one runs into the next. */
    function trackLinks(add, phase) {
        const n = TRACK.links, half = 0.5 / n;
        for (let k = 0; k < n; k++) {
            const s = (k + phase) / n, a = trackAt(s - half * 0.92), b = trackAt(s + half * 0.92), dz = b[1] - a[1], dy = b[0] - a[0], l = Math.hypot(dy, dz) || 1, fy = dy / l, fz = dz / l;
            // Out of the belt: down on the ground run, forward round the front.
            const oy = -fz, oz = fy, my = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
            const put = (slot, at, size, bevel) => { const m = CM.chamferBox([0, 0, 0], size, bevel); CM.transform(m, p => { const u = p[1] + at[1], v = p[2] + at[2]; return [-p[0] - at[0], my + oy * u + fy * v, mz + oz * u + fz * v]; }, q => [-q[0], oy * q[1] + fy * q[2], oz * q[1] + fz * q[2]]); add(slot, m); };
            put('main', [0, 0.008, 0], [0.42, 0.034, l * 0.9], 0.007);
            for (const x of [0.115, -0.115]) put('trim', [x, 0.036, 0], [0.165, 0.03, l * 0.62], 0.008);
            put('main', [0, -0.04, 0], [0.034, 0.075, l * 0.5], 0.01);
            for (const x of [0.218, -0.218]) put('main', [x, 0.006, l * 0.45], [0.022, 0.03, 0.03], 0.005);
        }
    }

    //-------------------------------------------------------------------------
    // Armored bodies. Plates on a frame: every face a plate with a bevelled rim, so each edge catches the light.

    const both = (fn) => { fn(1); fn(-1); };
    const bolts = (add, slot, from, to, count, r, axis) => { for (let k = 0; k < count; k++) { const t = count > 1 ? k / (count - 1) : 0.5; add(slot, turned([[r, 0.008], [r * 0.8, 0.012]], 6, axis || 'x', [0, 1, 2].map(i => lerp(from[i], to[i], t)), 0.9)); } };

    function armoredTruck(add) {
        const mid = [0, 0, 0];
        const P = (corners, thick, slot, inside) => add(slot || 'main', plate(corners, thick || 0.05, undefined, inside || mid));
        // V hull and frame rails.
        both(s => { P([[s * 0.06, -0.62, 1.5], [s * 0.6, -0.33, 1.5], [s * 0.6, -0.33, -1.7], [s * 0.06, -0.62, -1.7]], 0.04, 'trim', [0, 0.5, 0]); add('trim', box([s * 0.36, -0.42, 0], [0.09, 0.13, 3.5], 0.02)); });
        P([[-0.6, -0.33, -1.72], [0.6, -0.33, -1.72], [0.06, -0.62, -1.72], [-0.06, -0.62, -1.72]], 0.04, 'trim');
        for (const z of [1.18, -1.12]) { add('trim', rod([-0.62, -0.42, z], [0.62, -0.42, z], 0.05, 10)); add('trim', turned([[0.05, 0.14], [0.12, 0.07], [0.12, -0.07], [0.05, -0.14]], 14, 'x', [0, -0.42, z], 0.5)); both(s => { add('trim', rod([s * 0.42, -0.36, z + 0.08], [s * 0.42, -0.05, z + 0.02], 0.045, 10)); for (let k = 0; k < 6; k++) add('main', turned([[0.05, 0.012], [0.062, 0], [0.05, -0.012]], 12, 'y', [s * 0.42, -0.3 + k * 0.045, z + 0.07 - k * 0.008], 0.4)); }); }
        // The crew box: floor, sides leaning in, roof, back wall; the cab in front of it left hollow behind its glass.
        const lowY = -0.3, beltY = 0.22, topY = 0.7, X0 = 0.66, X1 = 0.68, X2 = 0.56;
        add('trim', box([0, lowY + 0.02, -0.42], [1.26, 0.04, 2.56], 0.01));
        both(s => {
            P([[s * X0, lowY, 0.86], [s * X1, beltY, 0.86], [s * X1, beltY, -1.72], [s * X0, lowY, -1.72]], 0.05);
            // Above the belt: pillars and frames round four windows, the glass set back in them.
            const z = [0.62, 0.1, 0.02, -0.5, -0.62, -1.08, -1.2, -1.66], lean = y => lerp(X1, X2, (y - beltY) / (topY - beltY));
            const quad = (y0, y1, z0, z1, out) => [[s * (lean(y0) + out), y0, z0], [s * (lean(y1) + out), y1, z0], [s * (lean(y1) + out), y1, z1], [s * (lean(y0) + out), y0, z1]];
            P([[s * X1, beltY, 0.86], [s * lean(0.3), 0.3, 0.86], [s * lean(0.3), 0.3, -1.72], [s * X1, beltY, -1.72]], 0.05); P(quad(0.6, topY, 0.7, -1.72, 0), 0.05);
            for (const [a, b] of [[0.86, z[0]], [z[1], z[2]], [z[3], z[4]], [z[5], z[6]], [z[7], -1.72]]) P(quad(0.29, 0.61, a, b, 0), 0.05);
            for (let w = 0; w < 4; w++) {
                const a = z[w * 2], b = z[w * 2 + 1];
                add('glass', plate(quad(0.3, 0.6, a, b, -0.022), 0.02, 0.004, mid));
                for (const [y0, y1, z0, z1] of [[0.285, 0.315, a + 0.015, b - 0.015], [0.585, 0.615, a + 0.015, b - 0.015], [0.3, 0.6, a + 0.015, a - 0.018], [0.3, 0.6, b + 0.018, b - 0.015]]) P(quad(y0, y1, z0, z1, 0.014), 0.03, 'trim');
                bolts(add, 'trim', [s * (lean(0.6) + 0.02), 0.6, a - 0.04], [s * (lean(0.6) + 0.02), 0.6, b + 0.04], 5, 0.0085); bolts(add, 'trim', [s * (lean(0.3) + 0.02), 0.3, a - 0.04], [s * (lean(0.3) + 0.02), 0.3, b + 0.04], 5, 0.0085);
            }
            // Two doors: raised panels, hinges, handles; a step under each; lockers and cans behind.
            for (const [a, b] of [[0.7, 0.03], [-0.03, -0.58]]) {
                P([[s * (X0 + 0.022), lowY + 0.05, a], [s * (X1 + 0.022), beltY + 0.045, a], [s * (X1 + 0.022), beltY + 0.045, b], [s * (X0 + 0.022), lowY + 0.05, b]], 0.03);
                P([[s * (X0 + 0.036), lowY + 0.12, a - 0.09], [s * (X1 + 0.032), beltY - 0.09, a - 0.09], [s * (X1 + 0.032), beltY - 0.09, b + 0.09], [s * (X0 + 0.036), lowY + 0.12, b + 0.09]], 0.02);
                for (const y of [lowY + 0.13, beltY - 0.04]) { add('trim', rod([s * (X1 + 0.03), y - 0.035, a - 0.005], [s * (X1 + 0.03), y + 0.035, a - 0.005], 0.015, 8)); add('trim', box([s * (X1 + 0.03), y, a - 0.06], [0.014, 0.035, 0.1], 0.004)); }
                add('trim', rod([s * (X1 + 0.05), 0.12, b + 0.05], [s * (X1 + 0.05), 0.12, b + 0.15], 0.009, 6)); add('trim', box([s * (X1 + 0.04), 0.12, b + 0.05], [0.03, 0.025, 0.02], 0.004));
                add('trim', box([s * 0.7, -0.47, (a + b) / 2], [0.15, 0.022, 0.36], 0.006)); for (const e of [0.15, -0.15]) add('trim', box([s * 0.67, -0.38, (a + b) / 2 + e], [0.02, 0.18, 0.02], 0.005));
            }
            add('main', box([s * 0.7, -0.14, -0.66], [0.08, 0.26, 0.09], 0.015)); add('trim', box([s * 0.715, 0.1, -1.18], [0.075, 0.16, 0.74], 0.018)); for (let k = 0; k < 3; k++) add('trim', box([s * 0.756, 0.1, -0.95 - k * 0.24], [0.012, 0.1, 0.17], 0.004));
            // Fenders over the wheels, mud flaps behind them.
            for (const c of [1.18, -1.12]) { const R = 0.58, arc = Array.from({ length: 13 }, (_, i) => Math.PI * (0.06 + 0.88 * i / 12)); add('main', loft(arc.map(a => [[s * 0.55, -0.42 + Math.sin(a) * R, c + Math.cos(a) * R], [s * 0.79, -0.42 + Math.sin(a) * R, c + Math.cos(a) * R], [s * 0.8, -0.445 + Math.sin(a) * R, c + Math.cos(a) * R], [s * 0.79, -0.42 + Math.sin(a) * (R - 0.028), c + Math.cos(a) * (R - 0.028)], [s * 0.55, -0.42 + Math.sin(a) * (R - 0.028), c + Math.cos(a) * (R - 0.028)]]), { crease: 0.75 })); add('trim', box([s * 0.67, -0.46, c - R + 0.02], [0.2, 0.2, 0.012], 0.003)); }
            add('trim', rod([s * 0.62, 0.36, 0.84], [s * 0.86, 0.42, 0.92], 0.0095, 6)); add('trim', box([s * 0.87, 0.45, 0.93], [0.09, 0.2, 0.035], 0.012)); add('glass', box([s * 0.87, 0.45, 0.91], [0.076, 0.18, 0.004], 0.001));
            for (const z0 of [0.55, -1.45]) add('trim', rod([s * 0.5, topY + 0.02, z0], [s * 0.5, topY + 0.09, z0], 0.0095, 6)); add('trim', rod([s * 0.5, topY + 0.09, 0.55], [s * 0.5, topY + 0.09, -1.45], 0.0105, 6));
        });
        // Windscreen: two thick panes leaning back in a bolted frame, wipers.
        const sill = 0.86, lean = t => sill - t * 0.24;
        both(s => {
            const pane = (x0, x1, y0, y1, out) => [[s * x0, y0, lean((y0 - beltY) / 0.48) + out], [s * x1, y0, lean((y0 - beltY) / 0.48) + out], [s * x1 * (1 - (y1 - 0.25) * 0.12), y1, lean((y1 - beltY) / 0.48) + out], [s * x0, y1, lean((y1 - beltY) / 0.48) + out]];
            add('glass', plate(pane(0.04, 0.55, 0.28, 0.63, -0.02), 0.02, 0.004, mid));
            for (const q of [pane(0.015, 0.05, 0.25, 0.67, 0.008), pane(0.53, 0.64, 0.25, 0.67, 0.008), pane(0.03, 0.6, 0.63, 0.7, 0.008), pane(0.03, 0.62, 0.22, 0.29, 0.008)]) P(q, 0.05);
            add('trim', rod([s * 0.12, 0.27, 0.87], [s * 0.4, 0.44, 0.785], 0.006, 5));
        });
        // Roof with hatches, back wall with a door and a ladder.
        P([[-0.56, topY, 0.68], [0.56, topY, 0.68], [0.56, topY, -1.72], [-0.56, topY, -1.72]], 0.05);
        for (const [x, z] of [[0.28, 0.35], [-0.28, 0.35], [0, -1.32]]) { add('main', box([x, topY + 0.015, z], [0.36, 0.04, 0.38], 0.012)); add('trim', box([x, topY + 0.045, z + 0.12], [0.1, 0.02, 0.02], 0.004)); both(s => add('trim', box([x + s * 0.12, topY + 0.035, z - 0.2], [0.05, 0.03, 0.05], 0.006))); }
        P([[-X0, lowY, -1.74], [X0, lowY, -1.74], [X1, beltY, -1.74], [X2, topY, -1.74], [-X2, topY, -1.74], [-X1, beltY, -1.74]], 0.05);
        P([[-0.34, lowY + 0.06, -1.765], [0.34, lowY + 0.06, -1.765], [0.34, 0.6, -1.765], [-0.34, 0.6, -1.765]], 0.03); add('glass', box([0, 0.44, -1.772], [0.3, 0.16, 0.012], 0.003)); both(s => { add('trim', box([s * 0.17, 0.44, -1.775], [0.03, 0.22, 0.02], 0.005)); add('glow', box([s * 0.56, 0.02, -1.77], [0.07, 0.11, 0.02], 0.006)); add('trim', box([s * 0.56, 0.02, -1.76], [0.1, 0.15, 0.02], 0.006)); });
        // Bonnet: sloping plates, louvres, a slatted grille between framed lamps.
        P([[-0.52, 0.2, 0.88], [0.52, 0.2, 0.88], [0.46, 0.06, 1.72], [-0.46, 0.06, 1.72]], 0.04);
        P([[-0.4, 0.232, 0.98], [0.4, 0.232, 0.98], [0.36, 0.1, 1.62], [-0.36, 0.1, 1.62]], 0.02, 'main');
        for (let k = 0; k < 6; k++) both(s => add('trim', spun(box([s * 0.18, 0.2 - k * 0.0155, 1.12 + k * 0.075], [0.26, 0.016, 0.04], 0.004), 'x', 0.35, [s * 0.18, 0.2 - k * 0.0155, 1.12 + k * 0.075])));
        both(s => { P([[s * 0.52, 0.2, 0.88], [s * 0.6, -0.25, 0.88], [s * 0.54, -0.25, 1.72], [s * 0.46, 0.06, 1.72]], 0.04); for (let k = 0; k < 4; k++) add('trim', box([s * 0.565, -0.02 - k * 0.045, 1.25], [0.02, 0.016, 0.3], 0.004)); });
        P([[-0.46, 0.06, 1.73], [0.46, 0.06, 1.73], [0.52, -0.34, 1.76], [-0.52, -0.34, 1.76]], 0.05);
        for (let k = 0; k < 9; k++) add('trim', box([-0.2 + k * 0.05, -0.11, 1.765], [0.02, 0.24, 0.03], 0.005)); add('main', box([0, -0.11, 1.75], [0.46, 0.28, 0.02], 0.006));
        both(s => { add('trim', ringed([[0.074, 0.05], [0.088, 0.045], [0.096, 0.03], [0.096, -0.03], [0.074, -0.03]], 22, 'z', [s * 0.37, -0.09, 1.77], 0.5)); add('glow', turned([[0.074, -0.02], [0.074, 0.008], [0.05, 0.02], [0.01, 0.026]], 20, 'z', [s * 0.37, -0.09, 1.778], 0.3)); add('glow', box([s * 0.49, 0.0, 1.745], [0.045, 0.045, 0.02], 0.006)); });
        // Bumper, winch, tow hooks, bull bar, snorkel and exhaust stack, aerial mounts.
        add('trim', box([0, -0.43, 1.84], [1.34, 0.19, 0.14], 0.035)); add('trim', turned([[0.045, 0.13], [0.045, -0.13]], 14, 'x', [0, -0.42, 1.925], 0.5)); add('main', box([0, -0.42, 1.905], [0.34, 0.13, 0.03], 0.008));
        both(s => { add('main', turned([[0.034, 0.011], [0.034, -0.011]], 10, 'x', [s * 0.36, -0.42, 1.93], 0.6)); add('trim', rod([s * 0.27, -0.36, 1.9], [s * 0.25, 0.08, 1.83], 0.02, 8)); add('trim', rod([s * 0.25, 0.08, 1.83], [s * 0.13, 0.12, 1.79], 0.02, 8)); add('trim', rod([s * 0.27, -0.2, 1.88], [s * 0.54, -0.2, 1.84], 0.016, 8)); });
        add('trim', rod([-0.27, -0.08, 1.86], [0.27, -0.08, 1.86], 0.016, 8));
        add('trim', rod([0.64, -0.05, 0.93], [0.64, 0.78, 0.9], 0.035, 12)); add('trim', turned([[0.05, 0.06], [0.062, 0.04], [0.062, -0.05], [0.05, -0.06]], 14, 'y', [0.64, 0.8, 0.9], 0.5));
        add('trim', rod([-0.62, 0.05, -1.62], [-0.62, 0.78, -1.62], 0.03, 12)); for (let k = 0; k < 6; k++) add('main', turned([[0.044, 0.014], [0.044, -0.014]], 14, 'y', [-0.62, 0.22 + k * 0.08, -1.62], 0.5));
    }
    function gunRing(add) {
        add('trim', turned([[0.36, -0.28], [0.4, -0.3], [0.4, -0.35], [0.33, -0.36]], 32, 'y', [0, 0, 0], 0.6)); bolts(add, 'trim', [0.37, -0.29, 0], [0.37, -0.29, 0], 1, 0.01, 'y');
        const around = Array.from({ length: 9 }, (_, i) => TAU * (0.25 + (i - 4) * 0.082));
        for (let i = 0; i + 1 < around.length; i++) { const at = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r], a = around[i], b = around[i + 1], top = Math.abs(i - 3.5) < 1 ? 0.02 : 0.1; add('main', plate([at(a + 0.012, 0.38, -0.27), at(b - 0.012, 0.38, -0.27), at(b - 0.012, 0.36, top), at(a + 0.012, 0.36, top)], 0.025, undefined, [0, -0.1, 0])); if (Math.abs(i - 3.5) > 1) add('glass', plate([at(a + 0.05, 0.379, -0.06), at(b - 0.05, 0.379, -0.06), at(b - 0.05, 0.374, 0.05), at(a + 0.05, 0.374, 0.05)], 0.012, 0.003, [0, -0.1, 0])); }
        add('trim', box([0, -0.12, 0.16], [0.09, 0.22, 0.12], 0.02)); add('main', box([0, 0.06, 0.18], [0.12, 0.12, 0.46], 0.02)); add('trim', rod([0, 0.065, 0.4], [0, 0.065, 0.86], 0.022, 12)); for (let k = 0; k < 7; k++) add('trim', turned([[0.031, 0.007], [0.031, -0.007]], 12, 'z', [0, 0.065, 0.44 + k * 0.045], 0.5)); add('trim', turned([[0.034, 0.05], [0.034, -0.03], [0.022, -0.05]], 12, 'z', [0, 0.065, 0.89], 0.5));
        add('main', box([0.13, 0.03, 0.2], [0.13, 0.15, 0.2], 0.018)); add('trim', rod([0.06, 0.09, 0.2], [0.1, 0.1, 0.2], 0.026, 8)); add('trim', box([0, 0.14, 0.24], [0.04, 0.04, 0.12], 0.008)); both(s => add('trim', rod([s * 0.05, 0.04, -0.05], [s * 0.05, 0.1, -0.12], 0.012, 6)));
    }
    function tankChassis(add) {
        const mid = [0, 0, 0], P = (c, t, slot) => add(slot || 'main', plate(c, t || 0.05, undefined, mid));
        // Tub, sloping nose, sponsons over the tracks, engine deck.
        add('trim', box([0, -0.18, -0.05], [1.02, 0.42, 3.7], 0.05));
        P([[-0.52, -0.36, 1.72], [0.52, -0.36, 1.72], [0.52, -0.02, 2.04], [-0.52, -0.02, 2.04]], 0.06); P([[-0.96, 0.08, 2.0], [0.96, 0.08, 2.0], [0.9, 0.3, 1.02], [-0.9, 0.3, 1.02]], 0.06); P([[-0.96, -0.02, 2.03], [0.96, -0.02, 2.03], [0.96, 0.08, 2.0], [-0.96, 0.08, 2.0]], 0.05);
        P([[-0.9, 0.3, 1.02], [0.9, 0.3, 1.02], [0.9, 0.33, -1.05], [-0.9, 0.33, -1.05]], 0.05); P([[-0.9, 0.33, -1.06], [0.9, 0.33, -1.06], [0.86, 0.27, -2.0], [-0.86, 0.27, -2.0]], 0.05); P([[-0.86, 0.27, -2.02], [0.86, 0.27, -2.02], [0.86, -0.14, -1.94], [-0.86, -0.14, -1.94]], 0.05);
        both(s => {
            P([[s * 0.96, 0.08, 2.0], [s * 0.9, 0.3, 1.02], [s * 0.9, 0.33, -1.05], [s * 0.86, 0.27, -2.0], [s * 0.96, 0.0, -2.0]], 0.05);
            add('trim', box([s * 0.75, 0.035, 0], [0.46, 0.03, 4.0], 0.008));
            // Side skirts: seven hung plates, their bolts and hinge bars; a mud flap at each end.
            for (let k = 0; k < 7; k++) { const z = 1.62 - k * 0.54, low = k === 0 || k === 6 ? -0.13 : -0.2; P([[s * 0.985, 0.075, z + 0.25], [s * 0.985, 0.075, z - 0.27], [s * 0.995, low, z - 0.27], [s * 0.995, low, z + 0.25]], 0.028); bolts(add, 'trim', [s * 0.99, 0.045, z + 0.2], [s * 0.99, 0.045, z - 0.2], 4, 0.013); add('trim', box([s * 0.99, -0.07, z], [0.012, 0.03, 0.4], 0.004)); }
            for (const z of [2.02, -2.02]) add('trim', box([s * 0.76, -0.1, z], [0.42, 0.24, 0.014], 0.004));
            // Lamps in guards, tow shackles and cable, stowage bins, tools, exhaust louvres.
            add('glow', turned([[0.05, 0.01], [0.035, 0.024], [0.008, 0.03]], 16, 'z', [s * 0.72, 0.17, 1.8], 0.3)); add('trim', ringed([[0.052, 0.034], [0.062, 0.03], [0.068, 0.01], [0.062, -0.08], [0.052, -0.08]], 18, 'z', [s * 0.72, 0.17, 1.78], 0.5)); for (const x of [-0.07, 0, 0.07]) add('trim', rod([s * 0.72 + x, 0.1, 1.85], [s * 0.72 + x, 0.25, 1.82], 0.007, 5));
            add('trim', turned([[0.05, 0.016], [0.05, -0.016]], 12, 'x', [s * 0.34, -0.12, 1.98], 0.6)); add('trim', turned([[0.05, 0.016], [0.05, -0.016]], 12, 'x', [s * 0.34, -0.06, -2.02], 0.6));
            for (const [z, l] of [[0.5, 0.62], [-0.25, 0.5]]) { add('main', box([s * 0.78, 0.37, z], [0.2, 0.12, l], 0.02)); add('trim', box([s * 0.885, 0.38, z + l * 0.25], [0.012, 0.05, 0.03], 0.003)); add('trim', box([s * 0.885, 0.38, z - l * 0.25], [0.012, 0.05, 0.03], 0.003)); }
            add('trim', rod([s * 0.62, 0.36, 0.92], [s * 0.62, 0.37, -0.92], 0.017, 8)); add('trim', rod([s * 0.68, 0.36, 0.9], [s * 0.68, 0.37, -0.5], 0.011, 6)); add('trim', box([s * 0.68, 0.37, 0.92], [0.06, 0.02, 0.11], 0.005));
            for (let k = 0; k < 7; k++) add('trim', spun(box([s * 0.42, 0.335 - k * 0.0065, -1.24 - k * 0.095], [0.6, 0.02, 0.06], 0.005), 'x', -0.5, [s * 0.42, 0.335 - k * 0.0065, -1.24 - k * 0.095]));
            add('main', box([s * 0.42, 0.33, -1.53], [0.68, 0.03, 0.74], 0.01)); add('glow', box([s * 0.78, 0.12, -2.035], [0.09, 0.05, 0.015], 0.004)); for (let k = 0; k < 6; k++) add('trim', box([s * 0.42, 0.18 - k * 0.045, -2.035 + k * 0.007], [0.44, 0.018, 0.03], 0.004));
        });
        // Driver's hatch with its periscopes, a splash board across the nose.
        add('main', turned([[0.2, 0], [0.2, 0.03], [0.18, 0.045], [0.02, 0.05]], 24, 'y', [0, 0.29, 1.12], 0.6)); for (const a of [-0.5, 0, 0.5]) add('trim', spun(box([0, 0.345, 1.36], [0.1, 0.05, 0.05], 0.01), 'y', a, [0, 0.345, 1.12])); both(s => add('trim', plate([[0, 0.22, 1.62], [s * 0.8, 0.27, 1.32], [s * 0.8, 0.34, 1.3], [0, 0.3, 1.6]], 0.016, 0.004, [0, 0.2, 0])));
    }
    function tankCupola(add) {
        const mid = [0, -0.05, -0.1], P = (c, t, slot) => add(slot || 'main', plate(c, t || 0.06, undefined, mid));
        const low = -0.28, top = 0.2;
        // Arrow-headed cheeks, slabbed flanks, a bustle behind.
        both(s => {
            P([[s * 0.24, low, 1.14], [s * 0.76, low, 0.42], [s * 0.7, top - 0.02, 0.24], [s * 0.24, top - 0.04, 0.82]], 0.08); P([[s * 0.76, low, 0.42], [s * 0.82, low, -0.62], [s * 0.7, top, -0.62], [s * 0.7, top - 0.02, 0.24]], 0.08); P([[s * 0.82, low, -0.62], [s * 0.72, low + 0.06, -1.16], [s * 0.64, top - 0.02, -1.16], [s * 0.7, top, -0.62]], 0.06);
            P([[s * 0.24, top - 0.04, 0.82], [s * 0.7, top - 0.02, 0.24], [s * 0.7, top, -0.62], [s * 0.64, top - 0.02, -1.16], [0, top, -1.16], [0, top, 0.75]], 0.05);
            P([[s * 0.24, low, 1.14], [s * 0.76, low, 0.42], [s * 0.82, low, -0.62], [s * 0.72, low + 0.06, -1.16], [0, low + 0.06, -1.16], [0, low, 1.1]], 0.05, 'trim');
            // Bolted add-on blocks along the cheek and flank.
            for (let k = 0; k < 3; k++) { const t0 = 0.08 + k * 0.3, t1 = t0 + 0.26, at = (t, y, o) => [s * (lerp(0.24, 0.76, t) + (y > 0 ? -0.045 : 0) + o), y > 0 ? 0.06 : low + 0.06, lerp(1.14, 0.42, t) + (y > 0 ? -0.2 : 0) + o]; P([at(t0, 0, 0.035), at(t1, 0, 0.035), at(t1, 1, 0.035), at(t0, 1, 0.035)], 0.05); }
            for (let k = 0; k < 3; k++) { const z = 0.24 - k * 0.28; P([[s * 0.835, low + 0.06, z], [s * 0.845, low + 0.06, z - 0.25], [s * 0.77, 0.08, z - 0.25], [s * 0.76, 0.08, z]], 0.05); bolts(add, 'trim', [s * 0.79, 0.02, z - 0.04], [s * 0.79, 0.02, z - 0.21], 2, 0.012); }
            // Smoke launchers, lifting eyes, stowage rack round the bustle.
            for (let k = 0; k < 4; k++) add('trim', rod([s * (0.8 - (k % 2) * 0.012), -0.02 + (k > 1 ? 0.075 : 0), 0.02 - (k % 2) * 0.085 - 0.62], [s * 0.93, 0.05 + (k > 1 ? 0.075 : 0), 0.1 - (k % 2) * 0.085 - 0.62], 0.027, 10));
            for (const z of [0.12, -0.9]) add('trim', turned([[0.034, 0.01], [0.034, -0.01]], 10, 'x', [s * 0.62, top + 0.01, z], 0.6));
            for (const y of [-0.16, 0, 0.14]) { add('trim', rod([s * 0.76, y, -0.86], [s * 0.72, y, -1.24], 0.011, 6)); add('trim', rod([s * 0.72, y, -1.24], [0, y, -1.24], 0.011, 6)); } add('trim', rod([s * 0.72, -0.18, -1.24], [s * 0.72, 0.16, -1.24], 0.013, 6)); add('trim', rod([s * 0.36, -0.18, -1.24], [s * 0.36, 0.16, -1.24], 0.011, 6));
        });
        P([[-0.72, low + 0.06, -1.17], [0.72, low + 0.06, -1.17], [0.64, top - 0.02, -1.17], [-0.64, top - 0.02, -1.17]], 0.05); add('main', box([0.3, -0.03, -1.205], [0.4, 0.22, 0.07], 0.02)); add('trim', box([-0.28, -0.06, -1.205], [0.36, 0.2, 0.07], 0.03));
        // Mantlet, commander's cupola with blocks of glass, loader's hatch with a machine gun, sights, aerials, wind mast.
        add('main', box([0, -0.05, 0.98], [0.5, 0.34, 0.34], 0.07)); add('trim', box([0.15, 0.02, 1.155], [0.07, 0.07, 0.02], 0.008));
        add('main', turned([[0.25, top - 0.01], [0.25, top + 0.06], [0.21, top + 0.1], [0.19, top + 0.1]], 28, 'y', [0.34, 0, -0.32], 0.7)); add('main', turned([[0.19, top + 0.09], [0.18, top + 0.125], [0.02, top + 0.135]], 26, 'y', [0.34, 0, -0.32], 0.5)); for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; add('glass', spun(box([0.34, top + 0.055, -0.07], [0.1, 0.045, 0.02], 0.005), 'y', a, [0.34, 0, -0.32])); }
        add('main', turned([[0.21, top - 0.01], [0.21, top + 0.025], [0.19, top + 0.04], [0.02, top + 0.045]], 26, 'y', [-0.34, 0, -0.28], 0.6)); add('trim', box([-0.34, top + 0.06, -0.46], [0.12, 0.03, 0.05], 0.006));
        add('trim', rod([-0.34, top + 0.03, -0.02], [-0.34, top + 0.13, -0.02], 0.02, 8)); add('main', box([-0.34, top + 0.16, -0.04], [0.06, 0.07, 0.34], 0.012)); add('trim', rod([-0.34, top + 0.165, 0.12], [-0.34, top + 0.165, 0.56], 0.013, 8)); add('main', box([-0.42, top + 0.14, -0.02], [0.08, 0.1, 0.13], 0.012));
        add('main', box([0.42, top + 0.06, 0.28], [0.22, 0.16, 0.24], 0.025)); add('glass', box([0.42, top + 0.07, 0.405], [0.15, 0.09, 0.01], 0.003)); add('main', turned([[0.075, top], [0.075, top + 0.15], [0.05, top + 0.19], [0.01, top + 0.2]], 18, 'y', [-0.02, 0, 0.12], 0.5)); add('glass', box([-0.02, top + 0.11, 0.195], [0.07, 0.06, 0.012], 0.003));
        both(s => { add('trim', turned([[0.03, top - 0.01], [0.03, top + 0.05], [0.012, top + 0.07]], 10, 'y', [s * 0.56, 0, -0.98], 0.5)); add('trim', rod([s * 0.56, top + 0.05, -0.98], [s * 0.56, top + 0.225, -1.0], 0.006, 5)); });
    }
    function tankCannon(add) {
        add('main', turned([[0.1, -1.34], [0.115, -1.3], [0.115, -1.12], [0.092, -1.08], [0.082, -0.5], [0.105, -0.44], [0.108, -0.02], [0.082, 0.04], [0.068, 1.16], [0.076, 1.17], [0.076, 1.33], [0.066, 1.345], [0.05, 1.345], [0.047, 1.2]], 28, 'z', [0, 0, 0], 0.65));
        for (const z of [-0.85, -0.3, -0.16, 0.42, 0.8]) add('trim', turned([[0.086, 0.014], [0.112 - Math.max(0, z) * 0.035, 0.01], [0.112 - Math.max(0, z) * 0.035, -0.01], [0.086, -0.014]], 26, 'z', [0, 0, z], 0.4));
        add('trim', turned([[0.046, 1.3], [0.01, 1.2]], 18, 'z', [0, 0, 0], 0.3)); add('trim', box([0, 0.084, 1.24], [0.03, 0.03, 0.07], 0.006)); add('trim', rod([0.15, 0.02, -1.3], [0.15, 0.02, -0.98], 0.018, 8));
    }

    const MAKERS = { fighter_body: fighterBody, fighter_cockpit: fighterCockpit, fighter_canopy: fighterCanopy, fighter_intake: fighterIntake, swept_wing: sweptWing, delta_airfoil: deltaWing, airfoil_tailplane: tailplane,
        airfoil_fin: tailFin, petal_nozzle: petalNozzle, guided_missile: guidedMissile, gear_strut: gearStrut, aircraft_wheel: aircraftWheel, offroad_wheel: offroadWheel, tank_wheel: tankWheel, drive_sprocket: driveSprocket,
        linked_track: add => trackLinks(add, 0), armored_truck: armoredTruck, gun_ring: gunRing, tank_chassis: tankChassis, tank_cupola: tankCupola, tank_cannon: tankCannon };

    /** Draws a part into a block's slots as a unit: its real size divided out, to come back with its scale. */
    function build(id, addM, option) {
        const part = BY_ID.get(id), k = part.dims;
        const add = (slot, mesh) => {
            if (!mesh || !mesh.index || !mesh.index.length) return;
            CM.transform(mesh, p => [p[0] / k[0], p[1] / k[1], p[2] / k[2]], n => { const v = [n[0] * k[0], n[1] * k[1], n[2] * k[2]], l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; });
            addM(slot, mesh);
        };
        if (id === 'linked_track' && option) trackLinks(add, option.phase || 0); else MAKERS[id](add);
    }

    const BLOCKS = PARTS.map(p => ({ id: p.id, label: p.label, cat: p.cat, icon: p.icon, defScale: p.dims.slice(), defMat: p.mat, defColor: p.color }));
    const tools = { meshOf, loft, turned, ringed, dished, rod, plate, spun, box, tube };
    const api = { BLOCKS, tools, has: id => BY_ID.has(id), build, dims: id => BY_ID.get(id).dims.slice(), TRACK_LINKS: TRACK.links, trackLength: () => { trackAt(0); return trackLine.length; } };
    root.RRAssemblyVehicleParts = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
