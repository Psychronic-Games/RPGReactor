/**
 * RRAssemblyPartKit - the drawing tools the finer 3D Assembly Builder parts share.
 *
 * `painter(scale, add)` draws in a part's own 1x1x1 space (the coordinates its extents are given in) while every
 * bevel, bar and seam is worked out at its real proportions, so an edge is as round on a long plate as on a short one.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const CM = need('RRContainerMesh', '../Props/ContainerMesh.js');
    const VP = need('RRAssemblyVehicleParts', './AssemblyVehicleParts.js');
    const Cars = need('RRAssemblyCarParts', './AssemblyCarParts.js');
    const { meshOf, loft } = VP.tools, { curve } = Cars.tools;
    const TAU = Math.PI * 2, lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
    const both = fn => { fn(1); fn(-1); };
    const unit = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    /** Settled numbers in 0..1, the same every time a part is drawn. */
    const dice = seed => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

    /** Leaves (or needle sprays) as folded blades seen from both sides, shaded along the crown they grow on. */
    function blades(list) {
        const P = [], N = [], I = [];
        for (const { at, along, side, long, wide, shade, fold = 0.25 } of list) {
            const up = unit(cross(along, side)), pt = (a, s, h) => [0, 1, 2].map(k => at[k] + along[k] * a * long + side[k] * s * wide + up[k] * h * wide);
            const q = [pt(0, 0, 0), pt(0.45, 0.5, fold), pt(1, 0, -fold * 0.4), pt(0.45, -0.5, fold)];
            for (const [flip, tris] of [[1, [[0, 1, 2], [0, 2, 3]]], [-1, [[0, 2, 1], [0, 3, 2]]]]) { const base = P.length / 3; for (const p of q) { P.push(...p); N.push(...unit(shade.map((v, k) => v + up[k] * 0.25 * flip))); } for (const t of tris) I.push(base + t[0], base + t[1], base + t[2]); }
        }
        return { positions: Float32Array.from(P), normals: Float32Array.from(N), uvs: new Float32Array(P.length / 3 * 2), index: Uint32Array.from(I) };
    }
    /** A bar along a path (real sizes), its radius given at each point or once, its skin roughened by `bark`. */
    function limb(path, radii, sides = 12, bark, crease = 0.55) {
        const R = i => (Array.isArray(radii) ? radii[i] : radii); let last = null;
        return loft(path.map((p, i) => {
            const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
            // (Each ring is turned as little as can be from the one before, so the skin does not twist.)
            const k = last || (Math.abs(d[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0]), V = unit(cross(d, last ? cross(k, d) : k)), U = last ? V : unit(cross(k, d)), W = cross(d, U); last = U;
            return Array.from({ length: sides }, (_, j) => { const q = j / sides * TAU, r = R(i) * (bark ? bark(q, i / (path.length - 1)) : 1); return [0, 1, 2].map(n => p[n] + (U[n] * Math.cos(q) + W[n] * Math.sin(q)) * r); });
        }), { crease });
    }

    const area2 = P => P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
    /** Triangles over an outline that may bend inward (ears cut one by one). */
    function ears(P) {
        const idx = P.map((_, i) => i), out = [], turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        let guard = P.length * P.length;
        while (idx.length > 3 && guard-- > 0) {
            let cut = false;
            for (let i = 0; i < idx.length; i++) {
                const a = P[idx[(i + idx.length - 1) % idx.length]], b = P[idx[i]], c = P[idx[(i + 1) % idx.length]]; if (turn(a, b, c) <= 1e-12) continue;
                if (idx.some(j => { const p = P[j]; return p !== a && p !== b && p !== c && turn(a, b, p) > -1e-12 && turn(b, c, p) > -1e-12 && turn(c, a, p) > -1e-12; })) continue;
                out.push([idx[(i + idx.length - 1) % idx.length], idx[i], idx[(i + 1) % idx.length]]); idx.splice(i, 1); cut = true; break;
            }
            if (!cut) { let best = 0; for (let i = 1; i < idx.length; i++) if (Math.abs(turn(P[idx[(i + idx.length - 1) % idx.length]], P[idx[i]], P[idx[(i + 1) % idx.length]])) < Math.abs(turn(P[idx[(best + idx.length - 1) % idx.length]], P[idx[best]], P[idx[(best + 1) % idx.length]]))) best = i; idx.splice(best, 1); }
        }
        if (idx.length === 3) out.push(idx); return out;
    }
    /** An outline drawn in by `d`, its corners mitred. */
    function inset(P, d) {
        const n = P.length; return P.map((p, i) => {
            const a = P[(i + n - 1) % n], b = P[(i + 1) % n], u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(...u) || 1, lv = Math.hypot(...v) || 1, nu = [-u[1] / lu, u[0] / lu], nv = [-v[1] / lv, v[0] / lv], m = [nu[0] + nv[0], nu[1] + nv[1]], q = m[0] * m[0] + m[1] * m[1], k = q < 0.4 ? 1.6 / Math.sqrt(q || 1) : 2 / q;
            return [p[0] + m[0] * d * k, p[1] + m[1] * d * k];
        });
    }
    /** Corners of an outline rounded by `r` with `n` steps. */
    function rounded(P, r, n = 3) {
        const out = [], N = P.length; P.forEach((p, i) => {
            const a = P[(i + N - 1) % N], b = P[(i + 1) % N], la = Math.hypot(a[0] - p[0], a[1] - p[1]) || 1, lb = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1, ra = Math.min(r, la * 0.45), rb = Math.min(r, lb * 0.45), A = [p[0] + (a[0] - p[0]) / la * ra, p[1] + (a[1] - p[1]) / la * ra], B = [p[0] + (b[0] - p[0]) / lb * rb, p[1] + (b[1] - p[1]) / lb * rb];
            for (let k = 0; k <= n; k++) { const t = k / n; out.push([0, 1].map(j => A[j] * (1 - t) * (1 - t) + 2 * p[j] * t * (1 - t) + B[j] * t * t)); }
        });
        return out;
    }

    function painter(k, add) {
        const U = v => [v[0] * k[0], v[1] * k[1], v[2] * k[2]], small = Math.min(k[0], k[1], k[2]);
        const turn = (mesh, at, [ax, a]) => VP.tools.spun(mesh, ax, a, at);
        const P = {
            k, U, add, both, steps, lerp, TAU, dice,
            raw: (slot, mesh) => add(slot, mesh),
            /** A block with rounded edges: centre and size in the part's space, `r` real (0: a plain cut edge, for small stones and links); `spin`: ['x'|'y'|'z', radians]. */
            box(slot, at, size, r, spin) { const S = U(size).map(Math.abs), c = U(at), m = Math.min(...S), q = Math.min(r === undefined ? m * 0.2 : r, m * 0.48); let mesh = r === 0 || m < 0.03 * small || q < 0.0015 ? CM.chamferBox(c, S, m * 0.12) : CM.roundedBox(c, S, q, q < 0.022 ? 1 : 2); if (spin) mesh = turn(mesh, c, spin); add(slot, mesh); },
            /** A bar of rounded section between two points; `w` across and `h` up are real. */
            beam(slot, a, b, w, h, r) { const A = U(a), B = U(b), d = unit([B[0] - A[0], B[1] - A[1], B[2] - A[2]]), x = Math.abs(d[1]) > 0.92 ? [1, 0, 0] : unit(cross([0, 1, 0], d)), y = unit(cross(d, x)), q = Math.min(r === undefined ? Math.min(w, h) * 0.25 : r, Math.min(w, h) * 0.45), sec = rounded([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], q, 2), len = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), e = Math.min(q * 0.6, len * 0.2);
                add(slot, loft([[0, 1 - q * 1.2 / Math.min(w, h)], [e, 1], [len - e, 1], [len, 1 - q * 1.2 / Math.min(w, h)]].map(([t, f]) => sec.map(([u, v]) => [0, 1, 2].map(i => A[i] + d[i] * t + x[i] * u * f + y[i] * v * f))), { crease: 0.72 })); },
            /** A round bar through points; radius real, one or one a point. */
            tube(slot, pts, r, sides = 10, bark) { add(slot, limb(pts.map(U), r, sides, bark)); },
            /** A smooth round bar through few points. */
            hose(slot, pts, r, sides = 10, n = 8) { const Q = pts.map(U), out = []; for (let i = 0; i + 1 < Q.length; i++) { const a = Q[Math.max(0, i - 1)], b = Q[i], c = Q[i + 1], d = Q[Math.min(Q.length - 1, i + 2)]; for (let j = 0; j < n; j++) { const t = j / n; out.push([0, 1, 2].map(m => 0.5 * (2 * b[m] + (c[m] - a[m]) * t + (2 * a[m] - 5 * b[m] + 4 * c[m] - d[m]) * t * t + (3 * b[m] - a[m] - 3 * c[m] + d[m]) * t * t * t))); } } out.push(Q[Q.length - 1]); add(slot, limb(out, Array.isArray(r) ? out.map((_, i) => { const u = i / (out.length - 1) * (r.length - 1), f = Math.floor(u); return lerp(r[f], r[Math.min(r.length - 1, f + 1)], u - f); }) : r, sides)); },
            /** A profile [[radius, along]...] turned about an axis; both in the part's space. `even`: the real size of radius 1, for a true circle on a part that is not square. */
            lathe(slot, prof, axis = 'y', at = [0, 0, 0], sides = 40, crease = 0.62, even) { const c = U(at), [a, b, t] = axis === 'x' ? [1, 2, 0] : axis === 'y' ? [2, 0, 1] : [0, 1, 2]; add(slot, loft(prof.map(([r, s]) => Array.from({ length: sides }, (_, i) => { const q = i / sides * TAU, p = c.slice(); p[a] += Math.cos(q) * r * (even || k[a]); p[b] += Math.sin(q) * r * (even || k[b]); p[t] += s * k[t]; return p; })), { crease })); },
            /** A rounded hoop at radius `r` (part's space) about an axis: `w` along it and `t` thick, real. */
            hoop(slot, r, w, t, axis = 'y', at = [0, 0, 0], sides = 40, even) { const c = U(at), [a, b, n] = axis === 'x' ? [1, 2, 0] : axis === 'y' ? [2, 0, 1] : [0, 1, 2], sec = rounded([[-t / 2, -w / 2], [t / 2, -w / 2], [t / 2, w / 2], [-t / 2, w / 2]], Math.min(w, t) * 0.32, 2); sec.push(sec[0]); add(slot, loft(sec.map(([d, s]) => Array.from({ length: sides }, (_, i) => { const q = i / sides * TAU, p = c.slice(); p[a] += Math.cos(q) * (r * (even || k[a]) + d); p[b] += Math.sin(q) * (r * (even || k[b]) + d); p[n] += s; return p; })), { caps: [false, false], crease: 0.5 })); },
            /** An outline pushed out along an axis from `a` to `b`, its edges rounded by `r` (real). 'x': [y, z]; 'y': [x, z]; 'z': [x, y]. */
            prism(slot, poly, axis, a, b, r, corner) {
                const [i, j, n] = axis === 'x' ? [1, 2, 0] : axis === 'y' ? [2, 0, 1] : [0, 1, 2]; let Q = poly.map(p => (axis === 'y' ? [p[1] * k[2], p[0] * k[0]] : [p[0] * k[i], p[1] * k[j]])); if (area2(Q) < 0) Q.reverse(); if (corner) Q = rounded(Q, corner, 3);
                const lo = Math.min(a, b) * k[n], hi = Math.max(a, b) * k[n], q = Math.min(r === undefined ? 0.012 : r, (hi - lo) * 0.45), rows = q < 0.0008 ? [[0, lo], [0, hi]] : [[q, lo], [q * 0.3, lo + q * 0.3], [0, lo + q], [0, hi - q], [q * 0.3, hi - q * 0.3], [q, hi]], pts = [], tris = [], N = Q.length, put = (p, s) => { const v = [0, 0, 0]; v[i] = p[0]; v[j] = p[1]; v[n] = s; pts.push(v); };
                rows.forEach(([d, s]) => (d ? inset(Q, d) : Q).forEach(p => put(p, s))); for (let u = 0; u + 1 < rows.length; u++) for (let e = 0; e < N; e++) { const f = (e + 1) % N, A = u * N + e, B = u * N + f; tris.push([A, B, B + N], [A, B + N, A + N]); }
                const cap = ears(rows[0][0] ? inset(Q, rows[0][0]) : Q), top = (rows.length - 1) * N; for (const [x, y, z] of cap) { tris.push([x, z, y]); tris.push([top + x, top + y, top + z]); }
                add(slot, meshOf(pts, tris.filter(([x, y, z]) => { const c = cross([0, 1, 2].map(m => pts[y][m] - pts[x][m]), [0, 1, 2].map(m => pts[z][m] - pts[x][m])); return Math.hypot(...c) > 1e-10; }), 0.72, true));
            },
            /** Rings of points (the part's space) joined into a skin. */
            skin(slot, rings, crease = 0.55, opt) { add(slot, loft(rings.map(r => r.map(U)), { crease, ...opt })); },
            /** A hull along z from rows [z, half width, half height, cut corner (share), lift]: smooth between rows, its corners rounded. */
            hull(slot, rows, { n = 20, soft = 0.04, crease = 0.72, axis } = {}) { const f = [1, 2, 3, 4].map(c => curve(rows.map(r => [r[0], r[c] || 0]))), z0 = rows[0][0], z1 = rows[rows.length - 1][0], zs = [...new Set([...steps(z0, z1, n), ...rows.map(r => r[0])])].sort((a, b) => a - b);
                add(slot, loft(zs.map(z => { const [rx, ry, b, up] = f.map(q => q(z)), w = rx * k[0], h = ry * k[1], c = b, S = rounded([[-w * (1 - c), -h], [w * (1 - c), -h], [w, -h * (1 - c)], [w, h * (1 - c)], [w * (1 - c), h], [-w * (1 - c), h], [-w, h * (1 - c)], [-w, -h * (1 - c)]], soft, 3); return S.map(([x, y]) => [x, y + up * k[1], z * k[2]]); }), { crease })); },
            /** Fine dark lines sunk along the surface. */
            seam(pts, r = 0.004) { add('dark', limb(pts.map(U), r, 5)); },
            /** A bolt head on a face: `n` is its axis with a sign, '+y'. */
            bolt(at, n = '+y', r = 0.014, slot = 'steel') { const s = n[0] === '-' ? -1 : 1, ax = n[1]; add(slot, VP.tools.turned([[r, -r * 0.3 * s], [r, r * 0.55 * s], [r * 0.7, r * 0.8 * s], [0.0005, r * 0.85 * s]], 6, ax, U(at), 0.35)); },
            /** A plate standing on a dark gap. */
            plate(slot, at, size, n = 'z', r) { const i = 'xyz'.indexOf(n), g = size.map((v, m) => (m === i ? v * 0.7 : v + 0.012 / k[m])); P.box('dark', at, g, 0.004); P.box(slot, at, size, r); },
            /** A light in a dark frame. */
            light(slot, at, size, n = 'z', rim = 0.012) { const i = 'xyz'.indexOf(n), g = size.map((v, m) => (m === i ? v * 0.8 : v + rim * 2 / k[m])); P.box('dark', at, g, rim * 0.5); P.box(slot, at, size, rim * 0.35); },
            /** Louvres across a face: `count` slats between two heights. */
            louvres(slot, at, size, count, n = '+z', tilt = 0.6) { const ax = n[1], s = n[0] === '-' ? -1 : 1; P.box('dark', at, size, 0.004); for (let q = 0; q < count; q++) { const y = at[1] - size[1] / 2 + size[1] * (q + 0.5) / count, c = at.slice(); c[1] = y; const m = ax === 'z' ? [size[0] * 0.96, size[1] / count * 0.34, size[2] * 1.5] : [size[0] * 1.5, size[1] / count * 0.34, size[2] * 0.96]; P.box(slot, c, m, 0.003, ax === 'z' ? ['x', tilt * s] : ['z', -tilt * s]); } }
        };
        return P;
    }

    const api = { painter, blades, limb, dice, steps, both, lerp, clamp, unit, cross, rounded, curve, TAU };
    root.RRAssemblyPartKit = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
