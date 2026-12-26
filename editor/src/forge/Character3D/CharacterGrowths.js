/**
 * RRCharacterGrowths - what grows out of a body: horns, leather wings,
 * feathered wings and the skin they grow from.
 *
 * One rule for all of them. A growth has a seat: a place on the body's own
 * skin, found by a ray through its triangles, never a guess beside it. It
 * starts below the skin and leaves it near square, and where the body has a
 * picture of its own a collar of that skin (`BodySkin.collar`) runs from the
 * body up to the growth and tucks in under it, on the same picture and the
 * same bones as the skin round it, so no cut end and no gap shows.
 *
 * People (RRCharacterSpecies) and the four-legged bodies (RRCreatureBody)
 * share the wings and the horns. No DOM and no three.js here.
 */
(function(root) {
    'use strict';

    const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = a => Math.sqrt(dot(a, a));
    const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
    const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
    const TAU = Math.PI * 2;
    const toLinear = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

    /** A point on a smooth curve through `points` (Catmull-Rom), t from 0 to 1. */
    function through(points, t) {
        const x = clamp(t, 0, 1) * (points.length - 1), i = Math.min(points.length - 2, Math.floor(x)), u = x - i;
        const p1 = points[i], p2 = points[i + 1], p0 = points[i - 1] || add(p1, sub(p1, p2)), p3 = points[i + 2] || add(p2, sub(p2, p1));
        return [0, 1, 2].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u * u + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u * u * u));
    }

    /** `count` + 1 points spread evenly along a curve, its corners eased: what a horn or a limb is drawn on. */
    function evenly(path, count, ease = 24) {
        const N = 240; let pts = Array.from({ length: N + 1 }, (_, k) => path(k / N));
        const along = list => { const at = [0]; for (let k = 1; k < list.length; k++) at.push(at[k - 1] + len(sub(list[k], list[k - 1]))); return at; };
        const spread = (list, n) => { const at = along(list), total = at[at.length - 1], out = []; let i = 0; for (let k = 0; k <= n; k++) { const d = total * k / n; while (i < list.length - 2 && at[i + 1] < d) i++; out.push(lerp(list[i], list[i + 1], clamp((d - at[i]) / ((at[i + 1] - at[i]) || 1), 0, 1))); } return out; };
        pts = spread(pts, N);
        for (let pass = 0; pass < ease * 8; pass++) pts = pts.map((p, k) => (k < 2 || k > N - 2 ? p : lerp(p, mul(add(pts[k - 1], pts[k + 1]), 0.5), 0.7)));
        return spread(pts, count);
    }

    // ── a mesh with pictures ──────────────────────────────────────────────
    class Sheet {
        constructor() { this.p = []; this.u = []; this.c = []; this.j = []; this.w = []; this.i = []; this.keep = new Map(); }
        get empty() { return !this.i.length; }
        get count() { return this.p.length / 3; }
        vertex(p, uv, rgb, skin, normal) {
            const k = this.count;
            this.p.push(p[0], p[1], p[2]); this.u.push(uv[0], uv[1]); this.c.push(rgb[0], rgb[1], rgb[2]);
            for (let q = 0; q < 4; q++) { this.j.push(skin.joints[q] || 0); this.w.push(skin.weights[q] || 0); }
            if (normal) this.keep.set(k, normal);
            return k;
        }
        /** A triangle, left out when it has no area. */
        tri(a, b, c) {
            const P = this.p, u = [0, 1, 2].map(k => P[b * 3 + k] - P[a * 3 + k]), v = [0, 1, 2].map(k => P[c * 3 + k] - P[a * 3 + k]), n = cross(u, v);
            if (dot(n, n) > 1e-22) this.i.push(a, b, c);
        }
        /** Rows of the same count joined up; `turn` flips the way they face. */
        weave(rows, turn) {
            for (let r = 0; r + 1 < rows.length; r++) for (let k = 0; k + 1 < rows[r].length; k++) {
                const a = rows[r][k], b = rows[r][k + 1], c = rows[r + 1][k], d = rows[r + 1][k + 1];
                if (turn) { this.tri(a, b, c); this.tri(b, d, c); } else { this.tri(a, c, b); this.tri(b, c, d); }
            }
        }
        /** Smooth normals, the same for every vertex in one place (a picture's seam does not show in the light). */
        normals() {
            const P = this.p, n = this.count, sum = new Map(), key = v => Math.round(P[v * 3] * 1e5) + ',' + Math.round(P[v * 3 + 1] * 1e5) + ',' + Math.round(P[v * 3 + 2] * 1e5);
            const keys = Array.from({ length: n }, (_, v) => key(v));
            for (let t = 0; t < this.i.length; t += 3) {
                const [a, b, c] = [this.i[t], this.i[t + 1], this.i[t + 2]];
                const f = cross([0, 1, 2].map(k => P[b * 3 + k] - P[a * 3 + k]), [0, 1, 2].map(k => P[c * 3 + k] - P[a * 3 + k]));
                for (const v of [a, b, c]) { const s = sum.get(keys[v]) || sum.set(keys[v], [0, 0, 0]).get(keys[v]); s[0] += f[0]; s[1] += f[1]; s[2] += f[2]; }
            }
            const N = new Float32Array(P.length);
            for (let v = 0; v < n; v++) {
                const s = this.keep.get(v) || sum.get(keys[v]) || [0, 1, 0], l = len(s);
                N.set(l > 0 ? [s[0] / l, s[1] / l, s[2] / l] : [0, 1, 0], v * 3);
            }
            return N;
        }
        part(name, extra) {
            return Object.assign({ name, positions: Float32Array.from(this.p), normals: this.normals(), uvs: Float32Array.from(this.u), colors: Float32Array.from(this.c),
                joints: Uint8Array.from(this.j), weights: Float32Array.from(this.w), index: Uint32Array.from(this.i), keepColors: true }, extra);
        }
    }

    // ── the skin things grow from ─────────────────────────────────────────
    /**
     * A body's skin as a place to grow from: `ray` through its triangles, the
     * color its picture has at a point, and the collar round a root. `skip(v)`
     * leaves vertices out (the ears, which are no part of the skull).
     */
    class BodySkin {
        constructor(body, options = {}) {
            this.body = body; this.index = options.index || body.index; this.picture = options.picture || null;
            this.skip = options.skip || null;
        }
        /** The triangles with a corner within `reach` of a point. */
        near(at, reach) {
            const P = this.body.positions, I = this.index, r2 = reach * reach, out = [];
            const close = v => (P[v * 3] - at[0]) ** 2 + (P[v * 3 + 1] - at[1]) ** 2 + (P[v * 3 + 2] - at[2]) ** 2 < r2;
            for (let t = 0; t < I.length; t += 3) {
                const a = I[t], b = I[t + 1], c = I[t + 2];
                if (!close(a) && !close(b) && !close(c)) continue;
                if (this.skip && (this.skip(a) || this.skip(b) || this.skip(c))) continue;
                out.push(t);
            }
            return out;
        }
        /** Where a ray meets the skin: the first hit, or with `last` the one furthest along it. */
        ray(from, dir, list, last) {
            const P = this.body.positions, I = this.index;
            let best = null, bt = last ? -Infinity : Infinity;
            for (const t of list) {
                const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
                const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
                const px = dir[1] * e2z - dir[2] * e2y, py = dir[2] * e2x - dir[0] * e2z, pz = dir[0] * e2y - dir[1] * e2x;
                const det = e1x * px + e1y * py + e1z * pz;
                if (Math.abs(det) < 1e-14) continue;
                const sx = from[0] - P[a], sy = from[1] - P[a + 1], sz = from[2] - P[a + 2];
                const u = (sx * px + sy * py + sz * pz) / det;
                if (u < -1e-5 || u > 1.00001) continue;
                const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
                const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) / det;
                if (v < -1e-5 || u + v > 1.00001) continue;
                const d = (e2x * qx + e2y * qy + e2z * qz) / det;
                if (d < 0 || (last ? d <= bt : d >= bt)) continue;
                bt = d; best = [t, u, v];
            }
            if (!best) return null;
            const [t, u, v] = best, w = 1 - u - v, ids = [I[t], I[t + 1], I[t + 2]], k3 = [w, u, v], B = this.body;
            const mix = (arr, size) => Array.from({ length: size }, (_, k) => ids.reduce((s, id, q) => s + arr[id * size + k] * k3[q], 0));
            const bones = new Map();
            if (B.joints) ids.forEach((id, q) => { for (let k = 0; k < 4; k++) { const x = B.weights[id * 4 + k] * k3[q]; if (x > 0) bones.set(B.joints[id * 4 + k], (bones.get(B.joints[id * 4 + k]) || 0) + x); } });
            return { p: add(from, mul(dir, bt)), n: norm(mix(B.normals, 3)), uv: B.uvs ? mix(B.uvs, 2) : [0, 0], bones, corners: ids };
        }
        /** The skin's own color (linear) at a hit, from its picture. */
        color(hit) {
            const t = this.picture;
            if (!t || !hit) return null;
            const x = clamp(Math.floor(hit.uv[0] * t.width), 0, t.width - 1), y = clamp(Math.floor(hit.uv[1] * t.height), 0, t.height - 1);
            const sum = [0, 0, 0]; let n = 0;
            for (let dy = -3; dy <= 3; dy += 3) for (let dx = -3; dx <= 3; dx += 3) {
                const o = (clamp(y + dy, 0, t.height - 1) * t.width + clamp(x + dx, 0, t.width - 1)) * 4;
                for (let k = 0; k < 3; k++) sum[k] += toLinear(t.data[o + k] / 255); n++;
            }
            return sum.map(v => v / n);
        }
        /**
         * A collar of skin round a root into `sheet`: on the body's skin at its
         * outer edge, sweeping up onto the growth and turned in under its own
         * surface, so it closes on it whichever way the growth leans. `seat` is
         * the hit it sits on; `neck` the growth a little way out: its middle
         * there (`at`), the way it runs (`axis`) and its `radius` (a number,
         * or by angle from `x`). `spread` is the outer edge in radii; `bone`
         * holds the growth, and the collar passes from the skin's bones to it.
         */
        collar(sheet, seat, neck, options = {}) {
            const n = seat.n, axis = norm(neck.axis), rAt = typeof neck.radius === 'function' ? neck.radius : () => neck.radius, big = Math.max(...Array.from({ length: 12 }, (_, k) => rAt(k / 12 * TAU)));
            const spread = options.spread ?? 1.9, SIDES = options.sides || 32, ROWS = 9, dark = options.dark ?? 0.62;
            const hint = neck.x || cross(Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], axis);
            const x2 = norm(sub(hint, mul(axis, dot(hint, axis)))), y2 = cross(axis, x2), x = norm(sub(x2, mul(n, dot(x2, n)))), y = cross(n, x);
            const list = this.near(seat.p, big * spread * 1.8 + 0.02), up = Math.max(big * 1.6, 0.012), rows = [];
            // Onto the skin under (or over) a point near it.
            const onto = p => {
                const hit = this.ray(add(p, mul(n, up)), mul(n, -1), list);
                return hit && Math.abs(dot(sub(hit.p, p), n)) < big * 1.3 + up * 0.5 ? hit : { p: sub(p, mul(n, dot(sub(p, seat.p), n))), n, uv: seat.uv, bones: seat.bones };
            };
            for (let r = 0; r <= ROWS + 1; r++) rows.push([]);
            for (let k = 0; k <= SIDES; k++) {
                const a = (k % SIDES) / SIDES * TAU, c = Math.cos(a), d = Math.sin(a), own = rAt(a), dir = add(mul(x, c), mul(y, d)), round = add(mul(x2, c), mul(y2, d));
                const wobble = 1 + 0.08 * Math.sin(a * 3 + 1.3) + 0.05 * Math.sin(a * 5 + 0.4);
                const A = onto(add(seat.p, mul(dir, own * spread * wobble))), B = onto(add(seat.p, mul(dir, own * 1.1))).p, C = add(neck.at, mul(round, own * 1.012));
                for (let r = 0; r <= ROWS + 1; r++) {
                    const s = Math.min(1, r / ROWS), q = 1 - s;
                    let p = r > ROWS ? add(neck.at, add(mul(round, own * 0.8), mul(axis, own * 0.12))) : r ? add(add(mul(A.p, q * q), mul(B, 2 * s * q)), mul(C, s * s)) : A.p;
                    const under = r ? onto(p) : A, lift = 0.00015 + big * 0.035 * smooth(0, 0.35, s), h = dot(sub(p, under.p), n);
                    if (r <= ROWS && h < lift && s < 0.85) p = add(p, mul(n, lift - h));
                    rows[r].push({ p, uv: under.uv, shade: 1 - (1 - dark) * smooth(0.6, 1, s), n: A.n, s, bones: under.bones });
                }
            }
            const vertex = (v, uv) => sheet.vertex(v.p, uv, [v.shade, v.shade, v.shade], this.bind(v.bones, options.bone, v.s), v.s === 0 ? v.n : null);
            // Faces outward: judged on one quad near the rim.
            const probe = cross(sub(rows[1][0].p, rows[0][0].p), sub(rows[0][1].p, rows[0][0].p)), turn = dot(probe, n) < 0;
            // Each face by itself where its corners lie in different islands of the picture.
            const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.06;
            const shared = rows.map(row => row.map(() => -1));
            const get = (r, k) => shared[r][k] >= 0 ? shared[r][k] : (shared[r][k] = vertex(rows[r][k], rows[r][k].uv));
            for (let r = 0; r + 1 < rows.length; r++) for (let k = 0; k < SIDES; k++) for (const tri of [[[r, k], [r + 1, k], [r, k + 1]], [[r, k + 1], [r + 1, k], [r + 1, k + 1]]]) {
                const v = tri.map(([i, j]) => rows[i][j]), split = far(v[0].uv, v[1].uv) || far(v[1].uv, v[2].uv) || far(v[0].uv, v[2].uv);
                const ids = split ? v.map(q => vertex(q, v[0].uv)) : tri.map(([i, j]) => get(i, j));
                if (turn) sheet.tri(ids[0], ids[2], ids[1]); else sheet.tri(...ids);
            }
        }
        /** Four bone weights: the skin's own, passing to `bone` as `s` goes to 1. */
        bind(bones, bone, s) {
            const map = new Map([...bones].map(([b, w]) => [b, w * (bone == null ? 1 : 1 - s)]));
            if (bone != null) map.set(bone, (map.get(bone) || 0) + s);
            const top = [...map].filter(([, w]) => w > 1e-5).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((t, [, w]) => t + w, 0) || 1;
            return { joints: [0, 1, 2, 3].map(k => (top[k] ? top[k][0] : 0)), weights: [0, 1, 2, 3].map(k => (top[k] ? top[k][1] / sum : 0)) };
        }
        /** The collars as a part drawn as the skin is: its picture, its relief and its finish. */
        part(sheet, name) {
            const keep = {};
            for (const k of ['kind', 'texture', 'normalTexture', 'normalScale', 'roughness', 'metalness', 'skinFinish', 'emissive', 'emissiveTexture', 'emissiveIntensity', 'sheen']) if (this.body[k] !== undefined) keep[k] = this.body[k];
            return sheet.part(name, Object.assign(keep, { kind: 'skin' }));
        }
    }

    // ── tubes: horns, wing bones ──────────────────────────────────────────
    /** Frames carried along a path so that nothing twists: forward, side, up. */
    function frames(points, side) {
        const out = []; let x = side || null;
        for (let k = 0; k < points.length; k++) {
            const d = norm(sub(points[Math.min(points.length - 1, k + 1)], points[Math.max(0, k - 1)]));
            if (!x) x = cross(Math.abs(d[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0], d);
            x = norm(sub(x, mul(d, dot(x, d))));
            out.push({ d, x, y: cross(d, x) });
        }
        return out;
    }

    /**
     * A tube of any section into `sheet`: `points` its middle, `radius(t, a)`
     * its own at a share of its length and an angle, `flat` its depth over its
     * width, `side` the way its width runs, `uv(t, a, along)` its place on its
     * picture. Closed on a point at the end; open at the root, which is in the
     * body. Returns the vertex rows.
     */
    function tube(sheet, o) {
        const pts = o.points, n = pts.length, F = frames(pts, o.side), SIDES = o.sides || 16, rows = [];
        let along = 0;
        for (let k = 0; k < n; k++) {
            if (k) along += len(sub(pts[k], pts[k - 1]));
            const t = k / (n - 1), row = [];
            for (let q = 0; q <= SIDES; q++) {
                const share = q / SIDES, a = (q % SIDES) / SIDES * TAU, r = o.radius(t, a);
                const p = add(pts[k], add(mul(F[k].x, Math.cos(a) * r), mul(F[k].y, Math.sin(a) * r * (typeof o.flat === 'function' ? o.flat(t) : o.flat ?? 1))));
                row.push(sheet.vertex(p, o.uv ? o.uv(t, share, along) : [share, along], typeof o.color === 'function' ? o.color(t, a, p) : o.color, typeof o.skin === 'function' ? o.skin(p, t) : o.skin));
            }
            rows.push(row);
        }
        sheet.weave(rows, true);
        const d = F[n - 1].d, end = add(pts[n - 1], mul(d, o.radius(1, 0) * 0.9));
        for (let q = 0; q < SIDES; q++) {
            const tip = sheet.vertex(end, o.uv ? o.uv(1, (q + 0.5) / SIDES, along) : [0.5, along], typeof o.color === 'function' ? o.color(1, 0, end) : o.color, typeof o.skin === 'function' ? o.skin(end, 1) : o.skin);
            sheet.tri(rows[n - 1][q], rows[n - 1][q + 1], tip);
        }
        return rows;
    }

    /**
     * Where a growth drawn on `points` has come clear of its seat all the way round, or as clear as it gets close
     * by (a growth leaves its seat near square, so that is within its own thickness): what its collar closes on. `radius` is its own there (by angle, and by share of its length where it takes both), `x` the side
     * its angles are counted from.
     */
    function neckOf(points, seat, big, radius, x) {
        let best = 1, most = -Infinity;
        for (let k = 1; k < points.length - 1; k++) {
            const axis = norm(sub(points[k + 1], points[k - 1])), out = sub(points[k], seat.p), up = dot(axis, seat.n), clear = dot(out, seat.n) - big * Math.sqrt(Math.max(0, 1 - up * up));
            if (len(out) > big * 1.7 && dot(out, seat.n) > 0) break;
            if (clear > most) { most = clear; best = k; }
            if (clear > big * 0.16) break;
        }
        const t = best / (points.length - 1);
        return { at: points[best], axis: sub(points[best + 1], points[best - 1]), radius: typeof radius === 'function' && radius.length > 1 ? a => radius(a, t) : radius, x };
    }

    /**
     * A horn: a core of keratin along `path(t)`, thickest at the root, its
     * growth rings raised (`rings` of them, `depth` of its thickness) and
     * dying out toward a smooth tip, with an optional keel down its front and
     * a twist. `base` and `tip` are its colors, linear. Returns its outline (angle, share of its length).
     */
    function horn(sheet, o) {
        const rows = o.rows || 48, points = o.points || evenly(o.path, rows, o.ease);
        const rings = o.rings || 0, depth = o.depth ?? 0.09, taper = o.taper ?? 0.9, twist = o.twist || 0;
        const ridge = (t, a) => { if (!rings) return 0; const x = t * rings + 0.07 * Math.sin(a * 2 + t * 9) + 0.04 * Math.sin(a * 5), f = x - Math.floor(x); return Math.pow(Math.sin(Math.PI * Math.pow(f, 0.7)), 0.7) * smooth(o.clear ?? 0.92, (o.clear ?? 0.92) - 0.35, t); };
        const radius = (t, a) => o.radius * (Math.pow(1 - t, taper) * (1 - 0.06) + 0.06 * Math.sqrt(1 - t) + 0.012) * (1 - depth * (rings ? 1 : 0) + depth * 1.6 * ridge(t, a))
            * (1 + (o.keel || 0) * Math.pow(Math.max(0, Math.cos(a + twist * t)), 6) * (1 - t)) * (1 + (o.groove || 0) * (Math.cos((a + twist * t) * (o.flutes || 4)) - 1) * 0.5 * (1 - t * t));
        const tile = o.radius * TAU, f = o.flat ?? 1;
        tube(sheet, { points, sides: o.sides || 20, side: o.side, flat: o.flat, radius, skin: o.skin,
            uv: (t, share, along) => [share * 2, along / tile * 2],
            color: (t, a) => { const dip = rings ? 1 - 0.38 * (1 - ridge(t, a)) * smooth(0.95, 0.55, t) : 1, m = Math.pow(t, o.fade ?? 1.7); return lerp(o.base, o.tip, m).map(v => v * dip * (0.72 + 0.28 * smooth(0, 0.14, t))); } });
        // How far its surface is from its middle, looking out at an angle: what a collar closes on.
        return (angle, t) => { const c = Math.cos(angle), d = Math.sin(angle) / f; return radius(t, Math.atan2(d, c)) / Math.hypot(c, d) * 0.985; };
    }

    // ── leather wings ─────────────────────────────────────────────────────
    /**
     * A wing of skin, as a bat's: the arm (upper arm, forearm, a hooked thumb
     * at the wrist), the long finger bones fanned from the wrist, each bowed
     * and knuckled, and the membrane between them, from the last finger to the
     * body and in the fold before the elbow; it bellies between the bones and
     * its free edge is cut in curves.
     *
     * o: arm [root, elbow, wrist], tips (leading finger first), hem [points
     * down the body the membrane runs to, from the root], thick (the arm at its
     * root), bow, belly, scallop (shares), up (the way the bones bow), detail,
     * skin(p, bodyShare) the weights, paint {hide(t), membrane(u, v), claw}.
     * Returns the arm just clear of the body, for its collar.
     */
    function membraneWing(sheet, o) {
        const [rootAt, elbow, wrist] = o.arm, up = norm(o.up || [0, 1, 0]), thick = o.thick, size = len(sub(wrist, rootAt)) + len(sub(o.tips[0], wrist));
        const D = o.detail || 1, HIDE = [0.52, 0.46];
        const flip = o.mirrored ? -1 : 1;
        // The hide's lane is walked once along each bone, so its picture never wraps inside a face.
        const lane = total => (t, share) => [HIDE[0] + HIDE[1] * (share < 0.5 ? share * 2 : 2 - share * 2), 0.02 + 0.96 * Math.min(1, t * Math.min(1, total / (size * 0.3)))];
        // The arm: heavy at the shoulder, the biceps and the forearm's belly, bony at the elbow and the wrist.
        const under = sub(elbow, rootAt), start = add(rootAt, mul(norm(o.inward || mul(under, -1)), thick * 1.6)), first = add(rootAt, mul(norm(o.out || under), thick * 1.5));
        const armPts = evenly(t => through([start, rootAt, first, elbow, wrist], t), Math.round(40 * D), 14), armAt = t => through(armPts, t);
        const bump = (t, at, w) => Math.exp(-(((t - at) / w) ** 2));
        const armR = t => thick * ((1 - 0.6 * smooth(0.2, 0.62, t)) + 0.2 * bump(t, 0.47, 0.1) - 0.1 * bump(t, 0.6, 0.05) + 0.17 * bump(t, 0.76, 0.1) + 0.12 * bump(t, 0.99, 0.04)) * (1 - 0.18 * smooth(0.7, 1, t));
        tube(sheet, { points: armPts, sides: Math.round(14 * D), side: up, flat: 0.82, radius: (t, a) => armR(t) * (1 + 0.05 * Math.cos(a * 3 + t * 6)), uv: lane(size * 0.6),
            skin: (p, t) => o.skin(p, smooth(0.45, 0.2, t)), color: t => o.paint.hide(t * 0.5) });
        // The arm just clear of the skin, for the collar.
        const neck = neckOf(armPts, { p: rootAt, n: norm(mul(o.inward || mul(under, -1), -1)) }, thick, thick * 0.97, up);
        // The bones of the hand.
        const fingers = o.tips.map((tip, k) => {
            const span = sub(tip, wrist), L = len(span), bow = (o.bow ?? 0.1) * L * (1 - 0.18 * k), side = norm(cross(cross(span, up), span)), wave = [0.34, 0.68];
            const lead = o.lead && k === 0 ? o.lead : null;
            const knots = [wrist, add(lerp(wrist, tip, wave[0]), mul(side, bow * 0.85)), add(lerp(wrist, tip, wave[1]), mul(side, bow)), tip];
            if (lead) knots.splice(1, 2, ...lead);
            return t => through(knots, t);
        });
        const B = Math.round(22 * D);
        fingers.forEach((f, k) => {
            const r0 = thick * (k ? 0.25 : 0.33), pts = Array.from({ length: B + 1 }, (_, q) => f(q / B));
            tube(sheet, { points: pts, sides: Math.max(6, Math.round(8 * D)), radius: t => r0 * (1 - 0.8 * t) * (1 + 0.42 * bump(t, 0.34, 0.035) + 0.36 * bump(t, 0.68, 0.03) + 0.5 * bump(t, 0, 0.05)) + thick * 0.012, uv: lane(size * 0.4),
                skin: p => o.skin(p, 0), color: t => o.paint.hide(0.5 + t * 0.5) });
            // A small claw at each finger's end, carrying its line on past the skin.
            if (o.claws !== false && o.paint.claw) {
                const d = norm(sub(f(1), f(0.93))), c = f(0.985), L = thick * (k ? 0.75 : 1.05);
                tube(sheet, { points: [0, 0.35, 0.7, 1].map(t => add(c, add(mul(d, L * t), mul(up, -L * 0.22 * t * t)))), sides: 7, radius: t => thick * 0.115 * (1 - 0.86 * t), uv: lane(L), skin: p => o.skin(p, 0), color: o.paint.claw });
            }
        });
        // The thumb: a hooked claw standing forward off the wrist.
        if (o.thumb !== false) {
            const out = norm(sub(wrist, elbow)), fwd = norm(o.forward || cross(out, up)), L = thick * (o.thumb || 3.1), at = lerp(armPts[armPts.length - 1], elbow, 0.02);
            const pts = Array.from({ length: 11 }, (_, k) => { const t = k / 10; return add(at, add(mul(up, L * (0.75 * t - 0.12 * t * t)), add(mul(fwd, L * 0.62 * t * t), mul(out, L * 0.22 * t)))); });
            tube(sheet, { points: pts, sides: 10, radius: t => thick * 0.42 * Math.pow(1 - t, 0.75) + thick * 0.02, uv: lane(L), skin: p => o.skin(p, 0), color: t => (t > 0.3 ? lerp(o.paint.hide(0.5), o.paint.claw || o.paint.hide(0.5), smooth(0.3, 0.45, t)) : o.paint.hide(0.5)) });
        }
        // The membrane. Each panel runs from the wrist out along two bones; its free edge is drawn back between them.
        const face = norm(cross(sub(o.tips[0], wrist), sub(o.tips[o.tips.length - 1], wrist))), belly = o.belly ?? 0.09, R = Math.round(20 * D), K = Math.round(14 * D);
        const panel = (A, C, cut, sag, shareAt, seed) => {
            const rows = [];
            for (let r = 0; r <= R; r++) {
                const row = [], out = r / R;
                for (let k = 0; k <= K; k++) {
                    const v = k / K, arch = Math.sin(Math.PI * v);
                    // Cut in a hollow curve, with two small tucks that keep it from looking stamped.
                    const u = out * (1 - cut * Math.pow(arch, 0.72) - cut * 0.13 * Math.sin(v * TAU * 1.5 + seed) * arch * smooth(0.6, 1, out));
                    let p = lerp(A(u), C(u), v);
                    const w = len(sub(A(u), C(u)));
                    p = add(p, mul(face, (sag * w * arch * (0.35 + 0.65 * u) + w * 0.012 * Math.sin(u * 17 + v * 3 + seed) * arch) * flip));
                    row.push(sheet.vertex(p, [0.01 + 0.48 * v, 0.01 + 0.98 * out], o.paint.membrane(out, v), o.skin(p, shareAt ? shareAt(u, v) : 0)));
                }
                rows.push(row);
            }
            sheet.weave(rows, false);
        };
        for (let k = 0; k + 1 < fingers.length; k++) panel(fingers[k], fingers[k + 1], (o.scallop ?? 0.2) * (1 - 0.08 * k), belly * (k % 2 ? 0.85 : 1), null, k * 1.7);
        // From the last finger in to the body: one side the last finger, the other the arm back to the root and down the hem.
        const inner = t => {
            // Along the forearm and the upper arm first, then down the body.
            const cutAt = 0.42;
            return t < cutAt ? through([wrist, elbow, rootAt], t / cutAt) : through(o.hem, (t - cutAt) / (1 - cutAt));
        };
        panel(fingers[fingers.length - 1], inner, (o.scallop ?? 0.2) * 0.9, belly * 0.75, (u, v) => smooth(0.72, 1, v) * smooth(0.3, 0.5, u), 5.1);
        // The fold before the elbow: from the shoulder's front straight to the wrist, hollowed a little.
        {
            const rows = [], P = Math.round(16 * D), Q = 6, a0 = armPts[Math.round((armPts.length - 1) * 0.36)], top = t => add(lerp(a0, wrist, t), mul(up, -len(sub(wrist, a0)) * 0.05 * Math.sin(Math.PI * t)));
            const arm = t => armAt(0.36 + 0.63 * t);
            for (let r = 0; r <= Q; r++) {
                const row = [];
                for (let k = 0; k <= P; k++) {
                    const t = k / P, p = add(lerp(arm(t), top(t), r / Q), mul(face, 0.03 * size * Math.sin(Math.PI * t) * Math.sin(Math.PI * r / Q) * flip));
                    row.push(sheet.vertex(p, [0.01 + 0.48 * t, 0.3 + 0.6 * r / Q], o.paint.membrane(0.35 + 0.5 * r / Q, t), o.skin(p, smooth(0.25, 0, t))));
                }
                rows.push(row);
            }
            sheet.weave(rows, true);
        }
        return neck;
    }

    // ── feathered wings ───────────────────────────────────────────────────
    /**
     * A feathered wing as a bird's: along the arm (`knots`, root to hand) hang
     * the flight feathers (primaries fanned from the hand, secondaries along
     * the forearm, tertials by the body) under rows of coverts, shorter toward
     * the leading edge, on both faces, and small feathers wrap the edge itself.
     * Each feather is a card with a ridge at its shaft, on `feather.png`.
     *
     * o: knots, size, side, hang (the way feathers hang by the body), back (off
     * the wing's outer face), main, second (linear), skin(p, bodyShare).
     */
    function featherWing(sheet, o) {
        const s = o.size, side = o.side, back = norm(o.back || [0, 0, -1]), hang = norm(o.hang || [side * 0.12, -1, -0.12]);
        const armAt = t => through(o.knots, t), alongAt = t => norm(sub(armAt(Math.min(1, t + 0.01)), armAt(Math.max(0, t - 0.01))));
        const mix = (a, b, t) => lerp(a, b, clamp(t, 0, 1));
        const card = (from, dir, across, length, width, bend, tint, lane, share, cup = 0.16) => {
            const out = norm(cross(dir, across)), off = dot(out, back) < 0 ? mul(out, -1) : out, rows = [], S = length > 0.25 * s ? 6 : 3;
            for (let k = 0; k <= S; k++) {
                const t = k / S, c = add(add(from, mul(dir, length * t)), mul(off, bend * length * t * t)), w = width * (k === 0 ? 0.55 : 1), row = [];
                for (const e of [-1, 0, 1]) {
                    const p = add(add(c, mul(across, e * w * 0.5)), mul(off, e ? 0 : w * cup));
                    const shade = tint * (e ? 0.97 : 1.03);
                    row.push(sheet.vertex(p, [lane * 0.5 + (e + 1) * 0.25 * 0.996 + 0.001, 1 - t], mix(o.second, o.main, t * 1.3).map(x => x * shade), o.skin(p, share), norm(add(off, mul(across, e * 0.45)))));
                }
                rows.push(row);
            }
            sheet.weave(rows, dot(cross(across, dir), off) > 0);
        };
        const hangAt = t => { const fan = Math.pow(clamp((t - 0.55) / 0.45, 0, 1), 1.35); return norm(add(mul(hang, 1 - fan), mul(alongAt(t), fan * 1.15))); };
        const acrossAt = (t, dir) => { const a = alongAt(t), q = sub(a, mul(dir, dot(a, dir))); return len(q) > 1e-3 ? norm(q) : norm(cross(dir, back)); };
        const lay = (t, length, width, depth, tint, lane, face = 1, bend = 0.06) => {
            const dir = hangAt(t);
            card(add(armAt(t), mul(back, depth * face)), dir, acrossAt(t, dir), length, width, bend, tint, lane, smooth(0.2, 0.02, t), 0.12 * face);
        };
        const flight = [];
        for (let k = 0; k < 6; k++) flight.push([0.08 + k * 0.05, 0.34 + k * 0.03, 0.13]);
        for (let k = 0; k < 14; k++) flight.push([0.37 + k * 0.033, 0.5 + k * 0.012, 0.145]);
        for (let k = 0; k < 11; k++) flight.push([0.83 + k * 0.0172, 0.72 + Math.sin(Math.min(1, k / 7) * Math.PI * 0.5) * 0.24 - (k > 7 ? (k - 7) * 0.1 : 0), 0.118]);
        flight.forEach(([t, length, w], k) => lay(t, length * s, w * s, (0.002 + k * 0.0006) * s, 0.9 + 0.1 * ((k * 7) % 5) / 4, 0));
        const rows = [[0.33, 0.115, 26, 0.011], [0.21, 0.09, 32, 0.019], [0.125, 0.066, 40, 0.026], [0.07, 0.045, 52, 0.031]];
        rows.forEach(([length, w, count, depth], q) => { for (let k = 0; k < count; k++) { const t = 0.03 + 0.965 * (k + (q % 2) * 0.5) / count; lay(t, length * s * (1 - 0.25 * t), w * s, (depth + k * 0.0002) * s, 0.94 + 0.06 * ((k * 5) % 7) / 6, 1); } });
        // The under face: two rows of its own, paler, lying close under the flight feathers' roots.
        for (const [length, w, count, depth] of [[0.27, 0.1, 24, 0.006], [0.13, 0.066, 36, 0.013]]) for (let k = 0; k < count; k++) { const t = 0.05 + 0.94 * k / (count - 1); lay(t, length * s * (1 - 0.25 * t), w * s, depth * s, 0.98, 1, -1, 0.02); }
    }

    // ── pictures ──────────────────────────────────────────────────────────
    const hash = (x, y, s) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
    /** Value noise that repeats every `px` by `py` cells. */
    function noise(x, y, px, py, s) {
        const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = (a, p) => ((a % p) + p) % p;
        const h = (a, b) => hash(w(a, px), w(b, py), s);
        return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
    }
    /** A gray picture and its relief from a function giving [light, height] at (u, v). */
    function pictures(name, W, H, at, strength, repeat) {
        const light = new Uint8Array(W * H * 4), height = new Float32Array(W * H), normal = new Uint8Array(W * H * 4);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const [l, h] = at((x + 0.5) / W, (y + 0.5) / H), o = y * W + x, g = Math.round(255 * clamp(l, 0, 1));
            height[o] = h; light[o * 4] = light[o * 4 + 1] = light[o * 4 + 2] = g; light[o * 4 + 3] = 255;
        }
        const h = (x, y) => height[(repeat ? (y + H) % H : clamp(y, 0, H - 1)) * W + (repeat ? (x + W) % W : clamp(x, 0, W - 1))];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const dx = (h(x + 1, y) - h(x - 1, y)) * strength * W / 256, dy = (h(x, y + 1) - h(x, y - 1)) * strength * H / 256, l = Math.hypot(dx, dy, 1), o = (y * W + x) * 4;
            normal[o] = Math.round(127.5 - dx / l * 127.5); normal[o + 1] = Math.round(127.5 + dy / l * 127.5); normal[o + 2] = Math.round(127.5 + 127.5 / l); normal[o + 3] = 255;
        }
        const extra = repeat ? { repeat: true } : {};
        return { [name + '.png']: { width: W, height: H, data: light, name: name + '.png', ...extra }, [name + '-normal.png']: { width: W, height: H, data: normal, name: name + '-normal.png', ...extra } };
    }
    let hornPics = null, wingPics = null;
    /** Keratin: fibers down the horn, faint uneven rings across it. Repeats. */
    function hornPictures() {
        return hornPics || (hornPics = pictures('horn', 256, 256, (u, v) => {
            const fiber = 0.6 * noise(u * 48, v * 3, 48, 3, 1) + 0.4 * noise(u * 96, v * 6, 96, 6, 2), ring = noise(u * 4, v * 22, 4, 22, 3), pit = noise(u * 14, v * 10, 14, 10, 4);
            const h = 0.55 * fiber + 0.35 * ring + 0.1 * pit;
            return [0.74 + 0.26 * (0.5 * fiber + 0.3 * ring + 0.2 * pit) + 0.05 * (ring - 0.5), h];
        }, 5, true));
    }
    /** A leather wing: on the left a membrane panel, wrist at the top, its veins and tension folds; on the right hide. */
    function wingPictures() {
        if (wingPics) return wingPics;
        const veins = [];
        // Each vein leaves the wrist, wanders out toward the edge, and branches as it goes.
        const grow = (x, y, dir, width, seed, depth) => {
            const pts = [[x, y]]; let a = dir;
            for (let k = 0; k < 40 && y < 1.02 && x > -0.02 && x < 1.02; k++) {
                a += (hash(k, seed, 5) - 0.5) * 0.34 + (dir - a) * 0.12;
                x += Math.sin(a) * 0.028; y += Math.cos(a) * 0.028; pts.push([x, y]);
                if (depth < 3 && hash(k, seed, 9) > 0.86 && y > 0.12) grow(x, y, a + (hash(k, seed, 12) > 0.5 ? 1 : -1) * (0.5 + 0.35 * hash(k, seed, 13)), width * 0.62, seed * 3 + k + 1, depth + 1);
            }
            veins.push([pts, width]);
        };
        for (const [x, d, s] of [[0.3, -0.06, 11], [0.52, 0.02, 23], [0.72, 0.07, 37]]) grow(x, 0, d, 0.011, s, 0);
        const W = 512, H = 512, field = new Float32Array(W / 2 * H);
        for (const [pts, w] of veins) for (let k = 0; k + 1 < pts.length; k++) {
            const [ax, ay] = pts[k], [bx, by] = pts[k + 1], wide = w * (1 - 0.6 * k / pts.length), rx = wide * 2.6;
            for (let y = Math.max(0, Math.floor((Math.min(ay, by) - rx) * H)); y < Math.min(H, (Math.max(ay, by) + rx) * H); y++) for (let x = Math.max(0, Math.floor((Math.min(ax, bx) - rx) * W / 2)); x < Math.min(W / 2, (Math.max(ax, bx) + rx) * W / 2); x++) {
                const px = (x + 0.5) / (W / 2), py = (y + 0.5) / H, dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1), d = Math.hypot(px - ax - dx * t, py - ay - dy * t);
                const o = y * W / 2 + x; field[o] = Math.max(field[o], Math.exp(-((d / wide) ** 2)) * Math.min(1, wide / 0.007));
            }
        }
        return wingPics = pictures('wing-hide', W, H, (u, v) => {
            if (u < 0.5) {
                const x = u * 2, vein = field[Math.min(H - 1, Math.floor(v * H)) * W / 2 + Math.min(W / 2 - 1, Math.floor(x * W / 2))];
                // Folds of slack skin hang between the bones, fine near the wrist.
                const arc = v + 0.09 * Math.sin(Math.PI * x), fold = 0.5 + 0.5 * Math.sin(arc * 46 + 3 * noise(x * 5, v * 5, 5, 5, 21)), grain = noise(x * 60, v * 90, 60, 90, 22), blotch = noise(x * 6, v * 8, 6, 8, 23);
                const rim = smooth(0.965, 1, v);
                return [0.86 - 0.36 * vein + 0.07 * (fold - 0.5) + 0.12 * (grain - 0.5) + 0.22 * (blotch - 0.5) - 0.2 * rim, 0.6 * vein + 0.3 * fold + 0.09 * grain + 0.4 * rim];
            }
            // Hide: small pebbles in wrinkled skin.
            const x = (u - 0.5) * 2; let d1 = 9, d2 = 9;
            const cx = x * 26, cy = v * 52, xi = Math.floor(cx), yi = Math.floor(cy);
            for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const d = Math.hypot(xi + i + hash(xi + i, yi + j, 31) - cx, yi + j + hash(xi + i, yi + j, 32) - cy); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
            const edge = smooth(0, 0.35, d2 - d1), wrinkle = noise(x * 5, v * 34, 5, 34, 33);
            return [0.68 + 0.24 * edge + 0.14 * (wrinkle - 0.5), 0.6 * edge + 0.5 * wrinkle];
        }, 4, false);
    }
    const HORN = { texture: 'horn.png', normalTexture: 'horn-normal.png', normalScale: 0.4, roughness: 0.5, metalness: 0 };
    const HIDE = { texture: 'wing-hide.png', normalTexture: 'wing-hide-normal.png', normalScale: 0.55, roughness: 0.66, metalness: 0, doubleSided: true };
    /** The pictures the given parts draw with, of those made here. */
    function texturesFor(parts) {
        const out = {};
        if (parts.some(p => p.texture === 'horn.png')) Object.assign(out, hornPictures());
        if (parts.some(p => p.texture === 'wing-hide.png')) Object.assign(out, wingPictures());
        return out;
    }

    /**
     * How many rows and sides a round piece needs to look round: a trunk (its widest half .14 of the body's
     * length) gets the full count, a knuckle a third of it.
     */
    function roundness(size, save) {
        const sides = clamp(Math.round((save ? 32 : 24) * Math.pow(size / 0.14, 0.45) / 2) * 2, 8, save ? 32 : 24);
        return [Math.max(5, Math.round(sides * 0.6)), sides];
    }

    /**
     * Thins the seams a picture's pieces are cut along: a seam point lying near the line between its two neighbors goes,
     * from both sides of the seam at once and to the same neighbor, so the skin stays closed. `I` is changed in place.
     */
    function thinSeams(part, I, within) {
        const P = part.positions, N = part.normals, count = P.length / 3, at = v => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
        const place = new Map(), group = new Int32Array(count);
        for (let v = 0; v < count; v++) { const key = P[v * 3] + ':' + P[v * 3 + 1] + ':' + P[v * 3 + 2]; if (!place.has(key)) place.set(key, place.size); group[v] = place.get(key); }
        for (let pass = 0; pass < 6; pass++) {
            const faces = Array.from({ length: count }, () => []), edges = new Map();
            for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) { const a = I[t + k], b = I[t + (k + 1) % 3], key = a < b ? a * count + b : b * count + a; faces[a].push(t); edges.set(key, (edges.get(key) || 0) + 1); }
            // The open edges at each point, and the copies of it along the seam.
            const open = Array.from({ length: count }, () => []), copies = new Map();
            for (const [key, n] of edges) if (n === 1) { const a = Math.floor(key / count), b = key % count; open[a].push(b); open[b].push(a); }
            for (let v = 0; v < count; v++) if (faces[v].length) { const g = group[v]; if (!copies.has(g)) copies.set(g, []); copies.get(g).push(v); }
            const still = new Uint8Array(place.size), into = new Map(); let gone = 0;
            for (const [g, vs] of copies) {
                if (still[g] || vs.length !== 2 || vs.some(v => open[v].length !== 2)) continue;
                const [v, w] = vs, ends = open[v].map(u => group[u]), others = open[w].map(u => group[u]);
                if (ends[0] === ends[1] || !ends.every(e => others.includes(e)) || ends.some(e => still[e] === 2)) continue;
                const a = at(open[v][0]), b = at(open[v][1]), p = at(v), ab = sub(b, a), u = clamp(dot(sub(p, a), ab) / (dot(ab, ab) || 1), 0, 1);
                if (len(sub(p, add(a, mul(ab, u)))) > within) continue;
                const goal = ends[u < 0.5 ? 0 : 1], moves = vs.map(x => [x, open[x].find(y => group[y] === goal)]);
                // No face may turn over or close up by it.
                const fits = moves.every(([x, to]) => faces[x].every(t => {
                    const ids = [I[t], I[t + 1], I[t + 2]]; if (ids.includes(to)) return true;
                    const was = ids.map(at), now = ids.map(i => at(i === x ? to : i)), n0 = cross(sub(was[1], was[0]), sub(was[2], was[0])), n1 = cross(sub(now[1], now[0]), sub(now[2], now[0]));
                    return dot(n0, n1) > 0.5 * len(n0) * len(n1) && len(n1) > 1e-9;
                }));
                if (!fits) continue;
                for (const [x, to] of moves) into.set(x, to);
                // Everything round it rests until the next pass.
                for (const x of vs) for (const t of faces[x]) for (let k = 0; k < 3; k++) still[group[I[t + k]]] = 2;
                gone++;
            }
            if (!gone) break;
            let w = 0;
            for (let t = 0; t < I.length; t += 3) { const [a, b, c] = [I[t], I[t + 1], I[t + 2]].map(i => (into.has(i) ? into.get(i) : i)); if (a === b || b === c || a === c) continue; I[w++] = a; I[w++] = b; I[w++] = c; }
            I.length = w;
        }
    }

    /**
     * The most look for the fewest triangles: a finished piece loses the ones that change nothing you can see.
     * Faces with no area go; then edges fold up, flattest first, until the next would move the skin by more
     * than `fine`. What shows stays: open and shared edges, places where the color turns, and enough points
     * wherever two bones pull that a bend stays round. Every point left keeps its own normal, color, picture
     * place and bones, so the shading is the full piece's.
     */
    function economise(part, length, fine = length * 0.0006, loose = 1, seams = 0) {
        const P = part.positions, count = P.length / 3, I = [];
        const same = (a, b) => P[a * 3] === P[b * 3] && P[a * 3 + 1] === P[b * 3 + 1] && P[a * 3 + 2] === P[b * 3 + 2];
        for (let t = 0; t < part.index.length; t += 3) {
            const [a, b, c] = part.index.subarray(t, t + 3), at = v => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
            if (same(a, b) || same(b, c) || same(a, c) || len(cross(sub(at(b), at(a)), sub(at(c), at(a)))) < length * length * 1e-10) continue;
            I.push(a, b, c);
        }
        if (seams > 0) thinSeams(part, I, seams);
        const Decimator = root.RRQuadricDecimator || (typeof require === 'function' ? require('../../utils/QuadricDecimator.js') : null);
        const locked = new Uint8Array(count), edges = new Map(), C = part.colors, J = part.joints, W = part.weights;
        const sum = new Float32Array(count * 3), met = new Uint16Array(count);
        for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
            const a = I[t + k], b = I[t + (k + 1) % 3], key = a < b ? a * count + b : b * count + a;
            edges.set(key, (edges.get(key) || 0) + 1);
            for (let q = 0; q < 3; q++) { sum[a * 3 + q] += C[b * 3 + q]; sum[b * 3 + q] += C[a * 3 + q]; }
            met[a]++; met[b]++;
        }
        for (const [key, times] of edges) if (times !== 2) { locked[Math.floor(key / count)] = 1; locked[key % count] = 1; }
        const cells = new Map();
        for (let v = 0; v < count; v++) {
            if (!met[v]) continue;
            for (let q = 0; q < 3; q++) if (Math.abs(sum[v * 3 + q] / met[v] - C[v * 3 + q]) > 0.03) locked[v] = 1;
            // Points kept a hand's breadth apart, closer together where the piece bends.
            const bends = Math.max(W[v * 4], W[v * 4 + 1], W[v * 4 + 2], W[v * 4 + 3]) < 0.98, step = length * (bends ? 0.022 : 0.05) * loose;
            const key = (bends ? 'b' : 'r') + Math.floor(P[v * 3] / step) + ':' + Math.floor(P[v * 3 + 1] / step) + ':' + Math.floor(P[v * 3 + 2] / step);
            if (!cells.has(key)) { cells.set(key, v); locked[v] = 1; }
        }
        // The reducer carries each point's own number along as its picture place.
        const own = new Float32Array(count * 2); for (let v = 0; v < count; v++) own[v * 2] = v;
        const d = I.length / 3 > 200 && Decimator ? Decimator.decimate({ positions: P, uvs: own, indices: Uint32Array.from(I), locked }, 60, { maxCost: fine * fine, keepFacing: 0.5 }) : { positions: P, uvs: own, indices: I };
        const map = new Map(), from = [], index = Uint32Array.from(d.indices, v => { if (!map.has(v)) { map.set(v, from.length); from.push(v); } return map.get(v); });
        for (const field of ['normals', 'colors', 'joints', 'weights', 'uvs', 'uvs1', 'tangents', 'lies']) {
            const old = part[field]; if (!old || old.length % count) continue;
            const wide = old.length / count, out = new old.constructor(from.length * wide);
            from.forEach((v, i) => { const o = d.uvs[v * 2]; for (let q = 0; q < wide; q++) out[i * wide + q] = old[o * wide + q]; });
            part[field] = out;
        }
        const moved = new P.constructor(from.length * 3); from.forEach((v, i) => { for (let q = 0; q < 3; q++) moved[i * 3 + q] = d.positions[v * 3 + q]; });
        part.positions = moved; part.index = index;
        return part;
    }

    /**
     * The layers of a plush coat as one piece, so however deep it stands it is drawn once: layer k's hairs are cut at
     * `cuts[k]` of the picture's alpha, which the piece holds as a strength at each point (`alphas`) against one cutoff.
     */
    function plush(base, layers, cuts) {
        const n = base.uvs.length / 2, L = layers.length, out = { alphas: new Float32Array(n * L), positions: new Float32Array(n * 3 * L), index: new Uint32Array(base.index.length * L), alphaCutoff: cuts[0] };
        for (const [field, wide] of [['normals', 3], ['colors', 3], ['uvs', 2], ['joints', 4], ['weights', 4]]) { const from = base[field]; out[field] = new from.constructor(n * wide * L); for (let k = 0; k < L; k++) out[field].set(from, n * wide * k); }
        for (let k = 0; k < L; k++) { out.positions.set(layers[k], n * 3 * k); out.alphas.fill(cuts[0] / cuts[k], n * k, n * (k + 1)); for (let i = 0; i < base.index.length; i++) out.index[base.index.length * k + i] = base.index[i] + n * k; }
        return out;
    }

    const api = { roundness, economise, plush, Sheet, BodySkin, through, evenly, frames, tube, horn, neckOf, membraneWing, featherWing, hornPictures, wingPictures, texturesFor, HORN, HIDE };
    root.RRCharacterGrowths = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
