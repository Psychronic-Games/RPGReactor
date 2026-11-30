/**
 * RRCharacterHeadSwap (a test while it is judged): MakeHuman's head replaced from the neck up by a whole head of our
 * own, kept as it was shaped, not fitted through MakeHuman's face.
 *
 * `root.RR_HEAD_SWAP` holds the head (made by scratchpad/face-avg/make_head_swap.py): one triangle list, and a female,
 * an in-between and a male version of its points, each in its own frame (origin between the eyes' centres, eye to chin
 * 1, y up, z toward the viewer), with each eye's centre and radius. On a body:
 *   - the head is blended by gender, sized by the body's own eye-to-chin and set on the body's eyes;
 *   - its neck blends into the body's neck below the chin, and the body's skin above that is hidden;
 *   - each point takes the bone weights of the body's nearest point (the head and neck bones);
 *   - MakeHuman's eyeballs are moved into its eye openings, sized to them; MakeHuman's own face parts are dropped.
 * Not yet: lashes, brows, the face picture, face sliders and expressions on this head.
 */
(function(root) {
    'use strict';

    // MakeHuman's face parts (the hair builder's own brows and lashes stay; its teeth, tongue and mouth's inside are moved
    // whole into this head's mouth, `MOUTH_PARTS`).
    const DROP = new Set(['Head skin', 'Eyelids', 'Lips']);
    /** MakeHuman's mouth parts (RRCharacterExpressions'), moved whole into this head's mouth. */
    const MOUTH_PARTS = new Set(['Teeth', 'Tongue', 'Mouth inside']);
    const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

    /**
     * One eye fitted to its opening, and the lids folded over it (`pos`, the head's points, changed in place): the eye in the
     * middle of the opening between both lids, its size the eyeball's (`R`, up and down and in depth), its depth where the
     * upper lid's middle rests on it, as wide as the corners ask; then the lid's edge laid on it (GAP proud) and the skin
     * near the opening brought forward over it wherever it was behind (fading out over BAND), so the lids wrap the eye and
     * never cut through it. Gives the eye's shape for the parts made later.
     */
    function fitEye(lid, pos, n, R) {
        const GAP = 0.0004, BAND = 0.005, ring = lid.ring, rim = ring.map(v => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
        const xs = rim.map(p => p[0]), ys = rim.map(p => p[1]);
        const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
        const a = (Math.max(...xs) - Math.min(...xs)) / 2;
        const ry = R, rz = R, upper = rim.filter(p => p[1] > cy), mid = upper.filter(p => Math.abs(p[0] - cx) < a * 0.45);
        let rx = R, cz = 0;
        const value = (p, z0) => ((p[0] - cx) / rx) ** 2 + ((p[1] - cy) / ry) ** 2 + ((p[2] - z0) / rz) ** 2;
        for (let pass = 0; pass < 4; pass++) {
            const target = (1 + GAP / ry) ** 2, front = Math.max(...mid.map(p => p[2])); let best = 0, bestErr = Infinity;
            for (let k = 0; k <= 400; k++) { const z0 = front - rz * (0.2 + 1.6 * k / 400); let err = 0; for (const p of mid) err += (value(p, z0) - target) ** 2; if (err < bestErr) { bestErr = err; best = z0; } }
            cz = best;
            let need = ry; for (const p of rim) { const rest = 1 - ((p[1] - cy) / ry) ** 2 - ((p[2] - cz) / rz) ** 2; if (rest > 0.05) need = Math.max(need, Math.abs(p[0] - cx) / Math.sqrt(rest)); }
            rx = Math.min(need, a * 1.15);
        }
        let frontAt = (x, y) => { const e = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2; return e < 1 ? cz + rz * Math.sqrt(1 - e) : -Infinity; };
        const inside = (x, y) => { let hit = false; for (let i = 0, j = rim.length - 1; i < rim.length; j = i++) { const [xi, yi] = rim[i], [xj, yj] = rim[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi) hit = !hit; } return hit; };
        const onRim = new Set(ring), rimXY = ring.map(v => [pos[v * 3], pos[v * 3 + 1]]);
        const fromRim = (x, y) => { let d = Infinity; for (const q of rimXY) d = Math.min(d, Math.hypot(q[0] - x, q[1] - y)); return d; };
        // The eye behind all the skin further than BAND from the opening (it never pokes out anywhere).
        let back = 0;
        for (let v = 0; v < n; v++) {
            if (onRim.has(v)) continue;
            const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
            if (Math.abs(x - cx) > rx || Math.abs(y - cy) > ry || inside(x, y)) continue;
            const f = frontAt(x, y); if (f === -Infinity || z >= f + GAP) continue;
            if (fromRim(x, y) > BAND) back = Math.max(back, f + GAP - z);
        }
        cz -= back;
        frontAt = (x, y) => { const e = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2; return e < 1 ? cz + rz * Math.sqrt(1 - e) : -Infinity; };
        // The skin near the opening over it, never behind it (fading out over BAND).
        for (let v = 0; v < n; v++) {
            if (onRim.has(v)) continue;
            const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
            if (Math.abs(x - cx) > rx || Math.abs(y - cy) > ry || inside(x, y)) continue;
            const f = frontAt(x, y); if (f === -Infinity || z >= f + GAP) continue;
            const d = fromRim(x, y); if (d > BAND) continue;
            const w = 1 - d / BAND;
            pos[v * 3 + 2] = z + (f + GAP - z) * (d < 0.0015 ? 1 : w * w * (3 - 2 * w));
        }
        // The lid's edge onto the eye where it stands in front of it (resting on it); where it lies behind, deep in the
        // lower lid's fold, it stays, hidden behind the eye.
        for (const v of ring) { const f = frontAt(pos[v * 3], pos[v * 3 + 1]); if (f > -Infinity && pos[v * 3 + 2] > f + GAP) pos[v * 3 + 2] = f + GAP; }
        return { cx, cy, cz, rx, ry, rz, a, frontAt, inside: (x, y) => inside(x, y) };
    }

    /**
     * The face's landmarks for a head placed with its eyes' middle at `origin` and eye-to-chin `E`.
     * profile(count, at): on the midline, the nose tip (its frontmost point below the eyes) and a first guess at the
     * mouth line (the deepest point 0.27 to 0.43 eye-to-chin under the tip, often the fold under the lower lip), as
     * heights from `origin`, with the profile's bins; or null.
     * findMouth(noseY, P, eachEdge): the points along the lips' inner edge, where the lips' front turns into the mouth
     * (a neighbour 2.5 mm deeper at about the same height), between 0.2 and 0.45 eye-to-chin under the nose tip; the
     * line where the lips meet a curve through those near the middle's height (y = y0 + c x^2, x from the middle),
     * the corners its ends: { y0, c, half }, or null.
     */
    function landmarkTools(origin, E) {
        const profile = (count, at) => { const bins = new Map();
            for (let i = 0; i < count; i++) { const p = at(i); if (!p || Math.abs(p[0] - origin[0]) > 0.004 || p[2] < origin[2]) continue; const k = Math.round((p[1] - origin[1]) / 0.001); const z = bins.get(k); if (z === undefined || p[2] > z) bins.set(k, p[2]); }
            let nose = null; for (const [k, z] of bins) if (k * 0.001 < -0.2 * E && k * 0.001 > -0.6 * E && (!nose || z > nose[1])) nose = [k * 0.001, z];
            let mouth = null; if (nose) for (const [k, z] of bins) { const y = k * 0.001; if (y < nose[0] - 0.27 * E && y > nose[0] - 0.43 * E && (!mouth || z < mouth[1])) mouth = [y, z]; }
            if (!nose || !mouth) return null;
            const r2 = [nose[0], mouth[0]]; r2.bins = bins; return r2; };
        const findMouth = (noseY, P, eachEdge) => {
            const top = origin[1] + noseY - 0.2 * E, bottom = origin[1] + noseY - 0.45 * E, deeper = new Set();
            eachEdge((v, w) => { const p = P(v), q = P(w); if (p[1] < top && p[1] > bottom && Math.abs(p[0] - origin[0]) < 0.32 * E && p[2] - q[2] > 0.0025 && Math.abs(p[1] - q[1]) < 0.003) deeper.add(v); });
            const edge = [...deeper].map(v => { const p = P(v); return [p[0] - origin[0], p[1]]; });
            const middle = edge.filter(p => Math.abs(p[0]) < 0.06 * E).map(p => p[1]).sort((a, b) => a - b);
            if (middle.length < 3) return null;
            // The middle's height: the top of the cluster of the middle's edge points nearest where a mouth sits (0.31
            // eye-to-chin under the nose tip), the upper lip's inner edge (lower in it the lower lip's, 1.7 mm under the
            // crease; over it the nostrils' edges, under it, on some faces, the fold under the lower lip).
            const groups = []; for (const y of middle) { const g = groups[groups.length - 1]; if (g && y - g[g.length - 1] < 0.02 * E) g.push(y); else groups.push([y]); }
            const want = origin[1] + noseY - 0.31 * E;
            let cluster = groups[0]; for (const g of groups) if (Math.abs(g[g.length - 1] - want) < Math.abs(cluster[cluster.length - 1] - want)) cluster = g;
            const y0 = cluster[cluster.length - 1], band = edge.filter(p => Math.abs(p[1] - y0) < 0.025 * E);
            // The corners: as far out as the edge runs on unbroken from the middle (stray deep points on the cheeks made the
            // mouth a third too wide on some faces).
            const xs = band.map(p => Math.abs(p[0])).sort((a, b) => a - b);
            let half = 0; for (const x of xs) { if (x - half > 0.03 * E) break; half = x; }
            const lip = band.filter(p => Math.abs(p[0]) <= half);
            let sxx = 0, sxy = 0; for (const p of lip) { const x2 = p[0] * p[0]; sxx += x2 * x2; sxy += x2 * (p[1] - y0); }
            return half > 0.12 * E ? { y0, c: sxx > 0 ? sxy / sxx : 0, half: half * 1.02 } : null;
        };
        return { profile, findMouth };
    }
    /** Every directed edge of a triangle list, for findMouth. */
    const eachHeadEdge = index => cb => { for (let t = 0; t < index.length; t += 3) for (let j = 0; j < 3; j++) { const a = index[t + j], b = index[t + (j + 1) % 3]; cb(a, b); cb(b, a); } };

    /**
     * The head bound to the body: each point takes the bone weights of the body's nearest point (head, neck, and the jaw
     * where there is one); `near` is that point.
     */
    function bindToBody(pack, S, F, origin, E, pos, n) {
        const ids = [...new Set(pack.body.source)];
        const cell = 0.01, grid = new Map(), key = (x, y, z) => x * 73856093 ^ y * 19349663 ^ z * 83492791;
        for (const v of ids) { if (S[v * 3 + 1] < origin[1] - 2.2 * E) continue; const k = key(Math.floor(S[v * 3] / cell), Math.floor(S[v * 3 + 1] / cell), Math.floor(S[v * 3 + 2] / cell)); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(v); }
        const joints = new Uint8Array(n * 4), weights = new Float32Array(n * 4), near = new Int32Array(n).fill(-1);
        for (let i = 0; i < n; i++) {
            const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
            let best = -1, bd = Infinity;
            for (let rr = 1; rr <= 8 && best < 0; rr++) for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) {
                const l = grid.get(key(cx + a, cy + b, cz + c)); if (!l) continue;
                for (const v of l) { const d = (S[v * 3] - x) ** 2 + (S[v * 3 + 1] - y) ** 2 + (S[v * 3 + 2] - z) ** 2; if (d < bd) { bd = d; best = v; } }
            }
            near[i] = best;
            if (best < 0) { joints[i * 4] = F.head; weights[i * 4] = 1; continue; }
            joints.set(pack.skinJoints.subarray(best * 4, best * 4 + 4), i * 4);
            weights.set(pack.skinWeights.subarray(best * 4, best * 4 + 4), i * 4);
        }
        return { joints, weights, near };
    }

    /**
     * Which of the body's points this head hides: above the join (`cutY`), those inside this head's neck, measured at each
     * height from the neck's own axis and size, and everything higher up. (A fixed column cut into the shoulders where
     * they rise beside the neck, square notches in a broad man's outline.)
     */
    function coveredBy(S, pos, n, origin, E, cutY, lift = 0, headW = null) {
        const rings = new Map(), RB = 0.003;
        for (let i = 0; i < n; i++) { const y = pos[i * 3 + 1]; if (y > origin[1] - 0.9 * E || y < origin[1] - 1.5 * E) continue; const k = Math.round(y / RB); let r2 = rings.get(k); if (!r2) rings.set(k, r2 = { x: 0, z: 0, c: 0, pts: [] }); r2.x += pos[i * 3]; r2.z += pos[i * 3 + 2]; r2.c++; r2.pts.push(i); }
        // This neck's reach in each direction from its middle (24 sectors, each the widest of itself and its neighbours):
        // by its widest reach all round, front to back, the body's shoulders beside a thick neck were cut away in steps
        // with nothing over them.
        const SEC = 24, secOf = (dx, dz) => ((Math.round(Math.atan2(dz, dx) / (2 * Math.PI) * SEC) % SEC) + SEC) % SEC;
        for (const r2 of rings.values()) { r2.x /= r2.c; r2.z /= r2.c; r2.r = 0; const sec = new Float32Array(SEC);
            for (const i of r2.pts) { const dx = pos[i * 3] - r2.x, dz = pos[i * 3 + 2] - r2.z, d = Math.hypot(dx, dz); r2.r = Math.max(r2.r, d); const k = secOf(dx, dz); sec[k] = Math.max(sec[k], d); }
            // (A direction with none of this neck's points, nor beside it, covers nothing: by the row's widest reach there,
            // a heavy body's upper back behind the neck was hidden with no head over it, a notch out of the shoulder.)
            r2.sec = Float32Array.from(sec, (_, k) => Math.max(sec[k], sec[(k + 1) % SEC], sec[(k + SEC - 1) % SEC])); }
        // Up to 0.9 eye-to-chin under the eyes by that reach (6 mm over it above the neck, where MakeHuman's jaw lies
        // within it): a heavy body's shoulders and upper back rise that high beside and behind the neck, and by the
        // head's width and depth there, a box round a round neck, they lost their tops. Above that, by this head's own
        // width (and 4 mm): no shoulder rises there, and MakeHuman's head lies within it.
        const wide = new Map(); for (let i = 0; i < n; i++) { const k = Math.round(pos[i * 3 + 1] / RB), w = Math.abs(pos[i * 3] - origin[0]), z = pos[i * 3 + 2]; const m = wide.get(k); if (!m) wide.set(k, [w, z, z]); else { m[0] = Math.max(m[0], w); m[1] = Math.min(m[1], z); m[2] = Math.max(m[2], z); } }
        const widthAt = y => { const k = Math.round(y / RB); let w = -1, z0 = Infinity, z1 = -Infinity; for (let d = -2; d <= 2; d++) { const m = wide.get(k + d); if (m) { w = Math.max(w, m[0]); z0 = Math.min(z0, m[1]); z1 = Math.max(z1, m[2]); } } return [w, z0, z1]; };
        // (The body's own skin, its shoulders and back, not MakeHuman's head and neck, `headW`: hidden only where this
        // neck reaches over it, and never above the neck. On a heavy body the shoulders rise nearly to the ears behind
        // the neck, and by the head's width there a hand's breadth of shoulder was gone.)
        return v => { const y = S[v * 3 + 1]; if (y <= cutY) return false;
            const r2 = rings.get(Math.round(y / RB));
            // (The shoulder itself, hardly the head's at all: MakeHuman's nape, part head, lies a little behind this one
            // and is hidden as the head's.)
            if (headW && headW[v] < 0.1 && (!r2 || y > origin[1] - (1.1 - lift) * E)) { if (!r2) return false; const dx = S[v * 3] - r2.x, dz = S[v * 3 + 2] - r2.z; return Math.hypot(dx, dz) < r2.sec[secOf(dx, dz)] + 0.0015; }
            if (!r2) { const [w] = widthAt(y); return w < 0 ? y > origin[1] && Math.abs(S[v * 3] - origin[0]) < 0.62 * E : Math.abs(S[v * 3] - origin[0]) < w + 0.004; }
            // (Within 1.5 mm of this neck's surface that way (it lies 0.4 mm outside the body's): a thick-necked body's own neck lies a little outside it, and
            // kept, it stood up past the shoulders in spikes; the shoulders lie further out.)
            const dx = S[v * 3] - r2.x, dz = S[v * 3 + 2] - r2.z;
            return Math.hypot(dx, dz) < r2.sec[secOf(dx, dz)] + (y > origin[1] - (1.1 - lift) * E ? 0.006 : 0.0015); };
    }

    /**
     * The head as the hair builder (RRCharacterHair) sees it, so hair, brows, lashes and facial hair grow on this head's
     * own skin, fitted to it whatever the sliders made of it: MakeHuman's pack and build with the body below the join
     * and this head's points after MakeHuman's own, its triangles in the body's; the shape targets the builder reads
     * for the ears, the lips and the chin made from this head's (the ears marked in the head's data, the lips found
     * from where they meet, the chin under the mouth); its bone weights; its mouth for the builder's `mouth`.
     */
    function standIn(pack, built, data, S, origin, E, pos, n, bind, lift = 0, headW = null) {
        const NM = pack.vertexCount, cutY = origin[1] - (1.36 - lift) * E, src = pack.body.source, I0 = pack.body.index;
        const shaped = new Float32Array(NM * 3 + n * 3); shaped.set(built.shaped); shaped.set(pos, NM * 3);
        const J = new Uint8Array((NM + n) * 4); J.set(pack.skinJoints); J.set(bind.joints, NM * 4);
        const W = new Float32Array((NM + n) * 4); W.set(pack.skinWeights); W.set(bind.weights, NM * 4);
        const covered = coveredBy(S, pos, n, origin, E, cutY, lift, headW);
        const keep = []; for (let t = 0; t < I0.length; t += 3) { const a = src[I0[t]], b = src[I0[t + 1]], c = src[I0[t + 2]]; if (covered(a) && covered(b) && covered(c)) continue; keep.push(I0[t], I0[t + 1], I0[t + 2]); }
        const slot = src.length, source = new Int32Array(slot + n), index = new Uint32Array(keep.length + data.index.length);
        source.set(src); for (let i = 0; i < n; i++) source[slot + i] = NM + i;
        index.set(keep); for (let t = 0; t < data.index.length; t++) index[keep.length + t] = slot + data.index[t];
        const N = new Float32Array(n * 3);
        for (let t = 0; t < data.index.length; t += 3) { const a = data.index[t], b = data.index[t + 1], c = data.index[t + 2];
            const e1 = [0, 1, 2].map(k => pos[b * 3 + k] - pos[a * 3 + k]), e2 = [0, 1, 2].map(k => pos[c * 3 + k] - pos[a * 3 + k]);
            const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; for (const v of [a, b, c]) for (let k = 0; k < 3; k++) N[v * 3 + k] += f[k]; }
        for (let i = 0; i < n; i++) { const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1; for (let k = 0; k < 3; k++) N[i * 3 + k] /= l; }
        const T = landmarkTools(origin, E), at = i => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], prof = T.profile(n, at);
        const mouth = prof ? T.findMouth(prof[0], at, eachHeadEdge(data.index)) : null;
        const upper = [], lower = [], chin = [];
        if (mouth) for (let i = 0; i < n; i++) {
            if (N[i * 3 + 2] < 0.2) continue;
            const dx = pos[i * 3] - origin[0], u = dx / mouth.half, y = pos[i * 3 + 1] - (mouth.y0 + mouth.c * dx * dx), v = y > 0 ? y / (0.072 * E) : y / (0.095 * E);
            if (inLips(u, v)) (v > 0 ? upper : lower).push(i);
        }
        // (The chin itself: the skin facing forward near the middle, from a quarter eye-to-chin under the mouth down. By a
        // fixed band under the eyes, a chin the sliders had lowered fell out of it, measured 25 mm too high.)
        const chinTop = mouth ? mouth.y0 - 0.25 * E : origin[1] - 0.85 * E;
        // Its front only (within 8 mm of its most forward point), as MakeHuman's chin shape marks it: by its whole front
        // down to under it a goatee ran on down the neck.
        { const cand = []; let zf = -Infinity;
          for (let i = 0; i < n; i++) if (Math.abs(pos[i * 3] - origin[0]) < 0.12 * E && pos[i * 3 + 1] < chinTop && pos[i * 3 + 1] > origin[1] - 1.25 * E && N[i * 3 + 2] > 0.3) { cand.push(i); zf = Math.max(zf, pos[i * 3 + 2]); }
          for (const i of cand) if (pos[i * 3 + 2] > zf - 0.008) chin.push(i); }
        if (typeof process !== 'undefined' && process.env && process.env.RR_EYE_DEBUG) { const yr = l => l.length ? [Math.min(...l.map(i => pos[i * 3 + 1])), Math.max(...l.map(i => pos[i * 3 + 1]))].map(y => ((y - origin[1]) / E).toFixed(3)).join('..') : 'none'; console.log('stand-in: nose', prof && (prof[0] / E).toFixed(3), 'mouth', mouth && ((mouth.y0 - origin[1]) / E).toFixed(3), 'half', mouth && (mouth.half / E).toFixed(3), 'upper lip', upper.length, yr(upper), 'lower lip', lower.length, yr(lower), 'chin', chin.length, yr(chin)); }
        const made = list => ({ index: Int32Array.from(list, i => NM + i), delta: Float32Array.from({ length: list.length * 3 }, (_, k) => k % 3 === 2 ? 0.001 : 0) });
        const own = new Map([['shape/upperLip-incr', made(upper)], ['shape/lowerLip-incr', made(lower)], ['shape/earSize-incr', made(data.ears || [])], ['shape/earHeight-incr', made(data.ears || [])], ['shape/chin-incr', made(chin)]]);
        const targets = { get: name => own.has(name) ? own.get(name) : pack.targets.get(name), has: name => own.has(name) || pack.targets.has(name) };
        let zl = -Infinity; if (mouth) for (let i = 0; i < n; i++) if (Math.abs(pos[i * 3] - origin[0]) < 0.004 && Math.abs(pos[i * 3 + 1] - mouth.y0) < 0.01 * E) zl = Math.max(zl, pos[i * 3 + 2]);
        // For the hair builder's tests of hair against the body (its `hairSolidFaces`): the body below the join and a
        // coarser copy of this head, a point to each 4 mm cell (the fine scan triangles made those tests slow).
        const CL = 0.004, rep = new Map(), repOf = new Int32Array(n);
        for (let i = 0; i < n; i++) { const k = Math.floor(pos[i * 3] / CL) * 73856093 ^ Math.floor(pos[i * 3 + 1] / CL) * 19349663 ^ Math.floor(pos[i * 3 + 2] / CL) * 83492791; let r2 = rep.get(k); if (r2 === undefined) rep.set(k, r2 = i); repOf[i] = r2; }
        const solid = []; for (let t = 0; t < keep.length; t++) solid.push(src[keep[t]]);
        const seenTri = new Set();
        for (let t = 0; t < data.index.length; t += 3) {
            const a = repOf[data.index[t]], b = repOf[data.index[t + 1]], c = repOf[data.index[t + 2]];
            if (a === b || b === c || a === c) continue;
            const k = [a, b, c].sort((x, y) => x - y).join(); if (seenTri.has(k)) continue; seenTri.add(k);
            solid.push(NM + a, NM + b, NM + c);
        }
        // MakeHuman's own triangle size about each place of the face (its hidden triangles, by 15 mm cells): the hair
        // builder counts its hairs by triangles, and this head's, finer, gave a moustache twice the hairs, a slab.
        const TC = 0.015, triArea = new Map(); let areaSum = 0, areaN = 0;
        for (let t = 0; t < I0.length; t += 3) { const a = src[I0[t]], b = src[I0[t + 1]], c = src[I0[t + 2]]; if (!(covered(a) && covered(b) && covered(c))) continue;
            const e1 = [0, 1, 2].map(k => S[b * 3 + k] - S[a * 3 + k]), e2 = [0, 1, 2].map(k => S[c * 3 + k] - S[a * 3 + k]);
            const ar = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 2;
            const key = [0, 1, 2].map(k => Math.floor((S[a * 3 + k] + S[b * 3 + k] + S[c * 3 + k]) / 3 / TC)).join(); const m = triArea.get(key) || [0, 0]; m[0] += ar; m[1]++; triArea.set(key, m); areaSum += ar; areaN++; }
        const meanArea = areaN ? areaSum / areaN : 0;
        const hairTriArea = p => { if (!meanArea) return 0; const g = p.map(x => Math.floor(x / TC)); let sa = 0, sn = 0;
            for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const m = triArea.get((g[0] + a) + ',' + (g[1] + b) + ',' + (g[2] + c)); if (m) { sa += m[0]; sn += m[1]; } }
            return sn ? sa / sn : meanArea; };
        const vpack = Object.assign(Object.create(pack), {
            hairSolidFaces: Int32Array.from(solid), hairTriArea,
            vertexCount: NM + n, positions: shaped, skinJoints: J, skinWeights: W, targets,
            body: Object.assign(Object.create(pack.body), { source, index }),
            _lipShare: null, _browPatch: null,
            // (Inside the mouth, as MakeHuman's mouth point is, 40 mm behind the lips' front: hairs round the lips face away
            // from it, and from a point on the lips a moustache's cards stood on edge, a dark slab.)
            headMouth: mouth && zl > -Infinity ? [origin[0], mouth.y0, zl - 0.33 * E] : null,
            // Where the nose meets the upper lip (the midline profile's deepest point between the lips and the nose's
            // tip): the hair builder's own guess from the tip, for MakeHuman's proportions, set a moustache's top 5 mm
            // up under this head's nostrils, a tall slab.
            noseBase: (() => {
                if (!mouth) return null;
                const bins = new Map(); let tipY = null, tipZ = -Infinity;
                for (let i = 0; i < n; i++) { if (Math.abs(pos[i * 3] - origin[0]) > 0.0025) continue; const y = pos[i * 3 + 1], z = pos[i * 3 + 2];
                    if (y <= mouth.y0 || y >= origin[1]) continue; if (z > tipZ) { tipZ = z; tipY = y; }
                    const k = Math.round((y - mouth.y0) / 0.002); bins.set(k, Math.max(bins.get(k) ?? -Infinity, z)); }
                if (tipY === null) return null;
                let best = null, bz = Infinity;
                for (const [k, z] of bins) { const y = mouth.y0 + k * 0.002; if (y < mouth.y0 + 0.06 * E || y > tipY - 0.04 * E) continue; if (z < bz) { bz = z; best = y; } }
                return best;
            })()
        });
        return { pack: vpack, built: Object.assign(Object.create(built), { shaped }), NM, mouth, lips: upper.length + lower.length };
    }

    /** Smooth value noise in 0..1 (a hash on the integer lattice, eased between). */
    function vnoise(x, y, z) {
        const h = (i, j, k) => { let n = (i * 374761393 + j * 668265263 + k * 1274126177) | 0; n = (n ^ (n >>> 13)) * 1274126177 | 0; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
        const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
        const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf), L = (a, b, t) => a + (b - a) * t;
        return L(L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v), L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
    }

    /** The recipe's face sliders (RRCharacterModel's `shapes` that shape the head and face). */
    const FACE_KEYS = new Set(['neck', 'doubleChin', 'headFat', 'headWidth', 'headHeight', 'headDepth', 'headAge', 'headBack', 'foreheadHeight', 'browRidge', 'temples', 'browHeight', 'browAngle', 'eyeSize', 'eyeHeight', 'eyeSpacing', 'eyeSlant', 'eyeOpen', 'eyeBags', 'eyeFold', 'noseWidth', 'noseLength', 'noseHump', 'noseDepth', 'noseTip', 'noseCurve', 'nostrils', 'noseVolume', 'mouthWidth', 'mouthHeight', 'upperLip', 'lowerLip', 'mouthCorners', 'cheekBones', 'cheeks', 'jaw', 'chin', 'chinWidth', 'chinHeight', 'underbite', 'chinCleft', 'earSize', 'earOut', 'earLobe', 'earHeight', 'earAngle', 'earsPointed', 'earsRound', 'headRound', 'headOval', 'headSquare', 'headTriangle', 'headPear', 'headDiamond', 'chinPointed']);

    /**
     * The face sliders on this head: it is the neutral face, and each of its points moves as the matching point of
     * MakeHuman's face moves between the character with no face sliders (`SN`) and with its own (`S`), the body the
     * same in both. Points are matched through the face's landmarks (the nose tip and the mouth line on each, the
     * eyes' middle and the chin shared), each to its four nearest points of MakeHuman's face, and the moves eased over
     * this head's own neighbours so nothing comes out lumpy. `pos` changed in place.
     */
    function faceMove(pack, F, DM, SN, origin, E, pos, n, data) {
        const T = landmarkTools(origin, E);
        const skin = [...new Set(pack.body.source)].filter(v => F.w[v] > 0.3 && SN[v * 3 + 1] > origin[1] - 1.5 * E);
        const moved = skin.filter(v => Math.abs(DM[v * 3]) + Math.abs(DM[v * 3 + 1]) + Math.abs(DM[v * 3 + 2]) > 1e-6);
        if (!moved.length) return 0;
        // The landmarks: this head's from its own shape, MakeHuman's from its neutral face (its lips where its lip
        // shape targets meet, as in `finish`).
        const at = i => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], nw = T.profile(n, at), mh = T.profile(skin.length, i => [SN[skin[i] * 3], SN[skin[i] * 3 + 1], SN[skin[i] * 3 + 2]]);
        const nwMouth = nw ? T.findMouth(nw[0], at, eachHeadEdge(data.index)) : null;
        const pick = name => { const t = pack.targets && pack.targets.get(name); if (!t) return []; let max = 0; const m = []; for (let i = 0; i < t.index.length; i++) { m[i] = Math.hypot(t.delta[i * 3], t.delta[i * 3 + 1], t.delta[i * 3 + 2]); max = Math.max(max, m[i]); } const out = []; for (let i = 0; i < t.index.length; i++) if (m[i] >= max * 0.1 && Math.abs(SN[t.index[i] * 3] - origin[0]) < 0.01) out.push(t.index[i]); return out; };
        const up = pick('shape/upperLip-incr'), low = pick('shape/lowerLip-incr');
        let mhMouth = null; if (up.length && low.length) { let a = Infinity, b = -Infinity; for (const v of up) a = Math.min(a, SN[v * 3 + 1]); for (const v of low) b = Math.max(b, SN[v * 3 + 1]); mhMouth = (a + b) / 2 - origin[1]; }
        const knots = [[0, 0], [-E, -E]];
        if (nw && mh) knots.splice(1, 0, [nw[0], mh[0]], ...(nwMouth && mhMouth !== null ? [[nwMouth.y0 - origin[1], mhMouth]] : []));
        const toMH = y => { const d = y - origin[1]; if (d >= 0) return y; for (let k = 1; k < knots.length; k++) if (d >= knots[k][0]) { const [a0, b0] = knots[k - 1], [a1, b1] = knots[k]; return origin[1] + b0 + (b1 - b0) * (d - a0) / ((a1 - a0) || 1e-9); } return y; };
        const cell = 0.01, grid = new Map(), key = (x, y, z) => x * 73856093 ^ y * 19349663 ^ z * 83492791;
        for (const v of skin) { const k = key(Math.floor(SN[v * 3] / cell), Math.floor(SN[v * 3 + 1] / cell), Math.floor(SN[v * 3 + 2] / cell)); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(v); }
        let D = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
            const x = pos[i * 3], y = toMH(pos[i * 3 + 1]), z = pos[i * 3 + 2], cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell), near = [];
            for (let rr = 1; rr <= 4 && near.length < 4; rr++) { near.length = 0; for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) { const l = grid.get(key(cx + a, cy + b, cz + c)); if (l) for (const v of l) near.push([(SN[v * 3] - x) ** 2 + (SN[v * 3 + 1] - y) ** 2 + (SN[v * 3 + 2] - z) ** 2, v]); } }
            if (!near.length) continue;
            near.sort((p, q) => p[0] - q[0]);
            let wsum = 0; for (const [d, v] of near.slice(0, 4)) { const w = 1 / (Math.sqrt(d) + 0.001); for (let k = 0; k < 3; k++) D[i * 3 + k] += DM[v * 3 + k] * w; wsum += w; }
            for (let k = 0; k < 3; k++) D[i * 3 + k] /= wsum;
        }
        const nbs = Array.from({ length: n }, () => []);
        for (let t = 0; t < data.index.length; t += 3) for (let j = 0; j < 3; j++) { const a = data.index[t + j], b = data.index[t + (j + 1) % 3]; nbs[a].push(b); nbs[b].push(a); }
        for (let pass = 0; pass < 4; pass++) { const nx = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const l = nbs[i]; for (let k = 0; k < 3; k++) { let m = D[i * 3 + k]; for (const w of l) m += D[w * 3 + k]; nx[i * 3 + k] = m / (l.length + 1); } } D = nx; }
        let most = 0; for (let i = 0; i < n * 3; i++) { pos[i] += D[i]; most = Math.max(most, Math.abs(D[i])); }
        return most;
    }

    /**
     * The lips' picture, multiplied onto the skin's color, in lip space: across the mouth u (-1 and 1 the corners) and
     * up from the line where the lips meet v (1 the upper lip's height, -1 the lower's), u from -2 to 2 left to right and
     * v from 3 at the top to -3 at the bottom. A cupid's bow and a fuller lower lip, a soft edge, the lips redder and
     * darker toward where they meet and toward the corners, fine lines across them, the lower lip's middle a little
     * lighter; a pale rim just over the upper lip's edge. Elsewhere white (the skin unchanged).
     */
    const LIP = { U: 2, V: 3, W: 512, H: 384 };
    // The lips' outline in lip space: the upper lip's edge over the line where they meet (a cupid's bow) and the lower's.
    const lipUp = u => { const au = Math.abs(u); return Math.pow(Math.max(0, 1 - Math.pow(au, 2.2)), 0.5) * (1 - 0.2 * Math.exp(-((u / 0.08) ** 2))) * (1 + 0.1 * Math.exp(-(((au - 0.22) / 0.1) ** 2))); };
    const lipLow = u => Math.pow(Math.max(0, 1 - u * u), 0.6);
    const inLips = (u, v) => Math.abs(u) < 1 && (v >= 0 ? v < lipUp(u) : -v < lipLow(u));
    let lipPicture = null;
    /** The lips' picture on a skin color (the builder takes a skin part's color from its picture alone). */
    const lipCache = new Map();
    function lipsOn(skin) {
        const hex = /^#?[0-9a-f]{6}$/i.test(skin || '') ? skin.replace('#', '') : 'c69c7f';
        let pic = lipCache.get(hex);
        if (pic) return pic;
        const base = lips(), c = [0, 2, 4].map(k => parseInt(hex.slice(k, k + 2), 16)), data = new Uint8Array(base.data.length);
        for (let o = 0; o < data.length; o += 4) { for (let k = 0; k < 3; k++) data[o + k] = Math.round(base.data[o + k] * c[k] / 255); data[o + 3] = 255; }
        pic = { width: base.width, height: base.height, data, name: 'head-' + hex + '.png' };
        if (lipCache.size > 8) lipCache.delete(lipCache.keys().next().value);
        lipCache.set(hex, pic);
        return pic;
    }
    function lips() {
        if (lipPicture) return lipPicture;
        const { U, V, W, H } = LIP, data = new Uint8Array(W * H * 4), sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
        for (let row = 0; row < H; row++) for (let col = 0; col < W; col++) {
            const u = ((col + 0.5) / W * 2 - 1) * U, v = V - (row + 0.5) / H * 2 * V, au = Math.abs(u);
            let f = [1, 1, 1];
            if (au < 1.05) {
                const up = lipUp(u), low = lipLow(u);
                // (Natural lips: only a little redder than the skin, the color fading out over their edge and toward the
                // corners. A strong, even color with a sharp outline read as lipstick or filler.)
                const edge = v >= 0 ? up - v : low + v, a = sm(-0.06, 0.3, edge) * (1 - 0.6 * sm(0.55, 1, au)) * sm(1.02, 0.85, au);
                // The lips' own color: deeper where they meet and at the corners, lines across them, the lower lip's middle lighter.
                // (No darker color where the lips meet: any, however narrow, ran along the fitted line, not the real
                // opening, a line across the upper lip. The opening's own shape shades it.)
                const meet = 1, corner = 1 - 0.1 * sm(0.55, 1, au);
                const lines = 1 - 0.02 * Math.pow(0.5 + 0.5 * Math.sin(u * 150 + 2.5 * Math.sin(u * 17) + v * 3), 4) * sm(0.08, 0.35, Math.abs(v));
                // (The lower lip's top faces the light and its lower half away: lit as it is it read bright at the top
                // and dark below, the wrong way round. Its lower half a little lighter, no patch in its middle.)
                const light = (v < 0 ? 0.95 : 1) * (1 + 0.05 * sm(-0.45, -0.9, v));
                const lip = [0.96, 0.82, 0.81].map((c, k) => c * meet * corner * lines * light * (k ? 1 : 1.02));
                // The pale rim over the upper lip's edge.
                const rim = v > 0 && edge < 0 ? 1 + 0.025 * Math.exp(-((edge / 0.08) ** 2)) : 1;
                f = lip.map(c => (c * a + (1 - a)) * rim);
            }
            const o = (row * W + col) * 4;
            for (let k = 0; k < 3; k++) data[o + k] = Math.max(0, Math.min(255, Math.round(f[k] * 255)));
            data[o + 3] = 255;
        }
        return lipPicture = { width: W, height: H, data, name: 'head-lips.png' };
    }

    /** Least-squares sphere through points: |x|^2 = 2 c.x + (r^2 - |c|^2), solved for c and the constant. */
    function sphereOf(pts) {
        const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], b = [0, 0, 0, 0];
        for (const p of pts) { const row = [2 * p[0], 2 * p[1], 2 * p[2], 1], y = p[0] * p[0] + p[1] * p[1] + p[2] * p[2]; for (let i = 0; i < 4; i++) { b[i] += row[i] * y; for (let j = 0; j < 4; j++) A[i][j] += row[i] * row[j]; } }
        for (let i = 0; i < 4; i++) { let m = i; for (let k = i + 1; k < 4; k++) if (Math.abs(A[k][i]) > Math.abs(A[m][i])) m = k; [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]];
            for (let k = i + 1; k < 4; k++) { const f = A[k][i] / A[i][i]; for (let j = i; j < 4; j++) A[k][j] -= f * A[i][j]; b[k] -= f * b[i]; } }
        const x = [0, 0, 0, 0]; for (let i = 3; i >= 0; i--) { let t = b[i]; for (let j = i + 1; j < 4; j++) t -= A[i][j] * x[j]; x[i] = t / A[i][i]; }
        const c = x.slice(0, 3); return { c, r: Math.sqrt(Math.max(1e-12, x[3] + c[0] * c[0] + c[1] * c[1] + c[2] * c[2])) };
    }

    function active(r, data) { return !!data && (!r.species || r.species === 'human') && !(r.head && r.head.kind); }

    /** The head's points for a gender (0 female, 0.5 in between, 1 male), in its frame. */
    function blended(data, g) {
        const H = data.heads, [a, b, t] = g <= 0.5 ? [H.F, H.S, g * 2] : [H.S, H.M, (g - 0.5) * 2];
        const n = a.positions.length, P = new Float64Array(n);
        for (let i = 0; i < n; i++) P[i] = a.positions[i] + (b.positions[i] - a.positions[i]) * t;
        const eyes = [0, 1].map(k => a.eyes[k].center.map((v, i) => v + (b.eyes[k].center[i] - v) * t));
        return { P, eyes, radius: a.eyeRadius + (b.eyeRadius - a.eyeRadius) * t };
    }

    /**
     * Swaps the head on a built human: `parts` (the build's list, the body first and the eyes second) are changed in place.
     * `built` is HumanBody.build's result, `Body` RRHumanBody, `data` the head (the caller's RR_HEAD_SWAP: in NW.js a
     * module required from the page has Node's global, not the page's).
     */
    function prepare(pack, built, r, Body, data) {
        if (!active(r, data)) return null;
        const S = built.shaped, F = Body.headFields(pack);
        // The face is shaped as MakeHuman's is, this head its neutral: the character with no face sliders (the body the
        // same, SB) carries it, and it moves as MakeHuman's face moves from there to the character's own (the face
        // sliders: S - SB) and from a face of no particular people and age to this character's people and age (both
        // measured in each face's own frame, its eyes and chin, so the body's own changes with age and people do not
        // count). `faceMove`.
        const shapes = r.shapes || {}, anc = r.ancestry || {};
        const faceOn = Object.keys(shapes).some(k => FACE_KEYS.has(k) && Math.abs(shapes[k]) > 1e-4);
        const NEUTRAL = { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 };
        const peopleOn = ['african', 'asian', 'caucasian'].some(k => Math.abs((anc[k] ?? 1 / 3) - NEUTRAL[k]) > 0.02), ageOn = Math.abs((r.age ?? 25) - 25) > 1;
        // (And build: a heavy or muscular body's fuller face and thicker neck, as MakeHuman's; the head kept the scan's
        // slim neck and the body's thick one stood out past it in spikes.)
        const buildOn = Math.abs((r.weight ?? 0.5) - 0.5) > 0.02 || Math.abs((r.muscle ?? 0.5) - 0.5) > 0.02;
        let SB = S, rB = r;
        if (data.eyeIndex && faceOn) {
            rB = Object.assign({}, r, { shapes: Object.assign({}, shapes) });
            for (const k of Object.keys(rB.shapes)) if (FACE_KEYS.has(k)) rB.shapes[k] = 0;
            SB = Body.build(pack, rB).shaped;
        }
        const frameOf = X => {
            const eyeC = [1, -1].map(side => { const own = F.eyeIds.filter(v => Math.sign(X[v * 3]) === side), c = [0, 0, 0]; for (const v of own) for (let k = 0; k < 3; k++) c[k] += X[v * 3 + k] / own.length; return c; });
            const o = [0, 1, 2].map(k => (eyeC[0][k] + eyeC[1][k]) / 2);
            let chin = Infinity; for (const v of pack.body.source) if (F.w[v] > 0.3 && Math.abs(X[v * 3]) < 0.012 && X[v * 3 + 2] > o[2]) chin = Math.min(chin, X[v * 3 + 1]);
            return { o, E: o[1] - chin };
        };
        const fB = frameOf(SB), origin = fB.o, E = fB.E;
        // The join's lift (eye-to-chin): on a heavy or muscular body the necks join higher, just under the jaw, where both
        // are smooth (lower, its neck is lumpy and wider than this one, and the join showed in streaks and flaps). Up to
        // 0.12: higher, at the front the join would reach the chin.
        const lift = 0.12 * smooth(0.4, 1, Math.max(((r.muscle ?? 0.5) - 0.5) * 2, ((r.weight ?? 0.5) - 0.9) * 1.5));
        const g = Math.max(0, Math.min(1, r.gender ?? 0.5)), head = blended(data, g);
        const n = head.P.length / 3, pos = new Float32Array(n * 3);
        for (let i = 0; i < n * 3; i++) pos[i] = origin[i % 3] + head.P[i] * E;
        let DM = null;
        if (SB !== S) { DM = new Float32Array(S.length); for (let i = 0; i < S.length; i++) DM[i] = S[i] - SB[i]; }
        if (data.eyeIndex && (peopleOn || ageOn || buildOn)) {
            const rN = Object.assign({}, rB, { ancestry: Object.assign({}, NEUTRAL, { people: '' }), age: 25, weight: 0.5, muscle: 0.5 });
            const SP = Body.build(pack, rN).shaped, fN = frameOf(SP);
            if (!DM) DM = new Float32Array(S.length);
            for (const v of pack.body.source) if (F.w[v] > 0.3) for (let k = 0; k < 3; k++) {
                const own = (SB[v * 3 + k] - origin[k]) / E, neutral = (SP[v * 3 + k] - fN.o[k]) / fN.E;
                DM[v * 3 + k] += (own - neutral) * E;
            }
        }
        const faceMoved = DM ? faceMove(pack, F, DM, SB, origin, E, pos, n, data) : 0;
        if (typeof process !== 'undefined' && process.env && process.env.RR_EYE_DEBUG) console.log('face sliders: largest move mm', (faceMoved * 1000).toFixed(1));

        // The neck: from under the chin it blends onto the body's own neck, its distance from the neck's axis at each
        // height and angle that of the body's surface there (cast out from the axis onto the body's triangles: from the
        // nearest single point the neck came out rippled). Down to 1.37 eye-to-chin it ends 0.4 mm outside the body's
        // neck, over the body's cut edge; from 1.445 down 0.4 mm inside it (crossing more steeply, the bend caught the light), its own cut edge hidden under the body's
        // skin; the two smooth surfaces cross in one even line between.
        const ids = [...new Set(pack.body.source)];
        const BI = pack.body.index, bsrc = pack.body.source, ntri = [];
        for (let t = 0; t < BI.length; t += 3) {
            const a = bsrc[BI[t]], b = bsrc[BI[t + 1]], c = bsrc[BI[t + 2]], ys = [a, b, c].map(v => S[v * 3 + 1]);
            if (Math.max(...ys) < origin[1] - 1.6 * E || Math.min(...ys) > origin[1] - 1.0 * E) continue;
            if ([a, b, c].some(v => Math.abs(S[v * 3]) > 0.9 * E)) continue;
            ntri.push(a, b, c);
        }
        const ring = y => { let ax = 0, az = 0, k = 0; for (const v of ids) if (Math.abs(S[v * 3 + 1] - y) < 0.004 && Math.abs(S[v * 3]) < 0.9 * E && S[v * 3 + 1] < origin[1] - 0.85 * E) { ax += S[v * 3]; az += S[v * 3 + 2]; k++; } return k >= 8 ? [ax / k, az / k] : null; };
        const axes = new Map(), neckMiss = new Uint8Array(n);
        // The body's surface out from the axis (ax, y, az) at angle `ang` (y level): the nearest hit, or null.
        const outTo = (ax, y, az, ang) => { const d = [Math.cos(ang), 0, Math.sin(ang)]; let best = null;
            for (let t = 0; t < ntri.length; t += 3) {
                const A = ntri[t] * 3, B = ntri[t + 1] * 3, C = ntri[t + 2] * 3;
                if (Math.min(S[A + 1], S[B + 1], S[C + 1]) > y || Math.max(S[A + 1], S[B + 1], S[C + 1]) < y) continue;
                const e1 = [S[B] - S[A], S[B + 1] - S[A + 1], S[B + 2] - S[A + 2]], e2 = [S[C] - S[A], S[C + 1] - S[A + 1], S[C + 2] - S[A + 2]];
                const pv = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2]; if (Math.abs(det) < 1e-14) continue;
                const tv = [ax - S[A], y - S[A + 1], az - S[A + 2]], u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) / det; if (u < 0 || u > 1) continue;
                const qv = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]], w = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) / det; if (w < 0 || u + w > 1) continue;
                const s1 = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det; if (s1 > 0 && (best === null || s1 < best)) best = s1;
            }
            return best; };
        // The rays' middle: this neck's own, from the top of the band, where its rings are whole. (By the body's points
        // at each height, which on a heavy body take in the shoulders, the back and MakeHuman's jaw, the middle wandered
        // centimetres from row to row, and the neck came out in streaks.)
        let mx = 0, mz = 0, mc = 0; for (let i = 0; i < n; i++) { const q = head.P[i * 3 + 1]; if (q > -1.2 && q < -1.15) { mx += pos[i * 3]; mz += pos[i * 3 + 2]; mc++; } }
        for (let i = 0; i < n; i++) {
            const q = head.P[i * 3 + 1], t = smooth(-1.03 + lift * 0.3, -1.36 + lift, q);   // (from just under the chin: over 0.24 eye-to-chin the bend from this neck's own shape onto the body's made a fold that shaded dark)
            if (t <= 0) continue;
            const y = pos[i * 3 + 1], ky = Math.round(y / 0.002);
            let axis = mc >= 8 ? [mx / mc, mz / mc] : axes.get(ky); if (axis === undefined) axes.set(ky, axis = ring(ky * 0.002));
            if (!axis) { if (q < -1.3 + lift) neckMiss[i] = 1; continue; }
            const [ax, az] = axis, ang = Math.atan2(pos[i * 3 + 2] - az, pos[i * 3] - ax), r0 = Math.hypot(pos[i * 3] - ax, pos[i * 3 + 2] - az);
            // (Not a surface far past this neck: low at the sides a ray ran on to the shoulder, the neck spread out under
            // the skin there in a skirt, and the body's shoulder over it was hidden, a notch out of its top.)
            let hit = outTo(ax, y, az, ang); if (hit !== null && hit > Math.max(r0 * 1.35, r0 + 0.015)) hit = null;
            // (Where no body surface is found, low on the neck, the point goes a little in, under the body's skin: left
            // as it was it stuck out at the shoulder line as a point, and left out of the drawn head it opened a hole.)
            if (hit === null) { if (q < -1.3 + lift) { const k = 1 - 0.2 * t; pos[i * 3] = ax + (pos[i * 3] - ax) * k; pos[i * 3 + 2] = az + (pos[i * 3 + 2] - az) * k; } continue; }
            const rad = hit + 0.0004 - 0.0008 * smooth(-1.37 + lift, -1.445 + lift, q);
            pos[i * 3] += (ax + Math.cos(ang) * rad - pos[i * 3]) * t;
            pos[i * 3 + 2] += (az + Math.sin(ang) * rad - pos[i * 3 + 2]) * t;
        }
        // The eyes fitted to their openings and the lids folded over them (before the lashes, which grow on the lids).
        // (Painted eyes, `data.eyeIndex`: the eye is the head's own closed surface, nothing to fit or fold.)
        const eyeFits = data.lids && !data.eyeIndex ? data.lids.map(lid => fitEye(lid, pos, n, head.radius * E)) : null;
        // The lids' edges for the hair builder's lashes (RRCharacterHair's `lashRim`): 17 points along each edge, each with
        // its outward direction (from the eye's centre through the edge).
        const eyeAt = k => head.eyes[k].map((v, a) => origin[a] + v * E);
        const lashRim = { low: {} };
        for (const lid of data.lids || []) {
            const c = eyeAt(lid.side === 1 ? 0 : 1);
            const edge = (ids, up) => {
                const pts = ids.map(v => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]), along = [0];
                for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
                const len = along[along.length - 1], line = [];
                for (let j = 0, i = 0; j <= 16; j++) {
                    const at = len * j / 16;
                    while (i + 2 < pts.length && along[i + 1] < at) i++;
                    const f = (at - along[i]) / Math.max(1e-6, along[i + 1] - along[i]), q = [0, 1, 2].map(a => pts[i][a] + (pts[i + 1][a] - pts[i][a]) * f);
                    let o = q.map((v, a) => v - c[a]);
                    // (Straight forward, a little down for the lower lid: just above its edge the upper lid comes forward 1 mm
                    // for every 0.7 mm it rises, and a lash leaving upward runs inside it. The hair builder curls them up.)
                    if (data.eyeIndex) o = [0, up ? 0.05 : -0.3, 1];
                    const l = Math.hypot(...o) || 1; q.out = o.map(v => v / l);
                    line.push(q);
                }
                return line;
            };
            lashRim[lid.side] = edge(lid.upper, true); lashRim.low[lid.side] = edge(lid.lower, false);
        }
        const bind = bindToBody(pack, S, F, origin, E, pos, n);
        const stand = data.eyeIndex ? standIn(pack, built, data, S, origin, E, pos, n, bind, lift, F.w) : null;
        return { pack, built, r, Body, data, S, F, origin, E, lift, head, n, pos, eyeFits, bind, stand, neckMiss, lashRim: data.lids ? lashRim : null };
    }

    /** The swap's second half, once every part is made: `parts` (the body first and the eyes second) changed in place. */
    function finish(st, parts, textures, HairModule) {
        if (!st) return false;
        let TM = null; if (typeof process !== 'undefined' && process.env && process.env.RR_TIMING) { let t0 = Date.now(), last = 'start'; TM = name => { const t = Date.now(); console.log('swap timing', last, t - t0, 'ms'); t0 = t; last = name; }; }
        const { pack, r, Body, data, S, F, origin, E, head, n, pos } = st, lift = st.lift || 0;
        const GAP = 0.0004;
        const ids = [...new Set(pack.body.source)];
        // The body's skin above the blend is hidden (its cut edge lies where the head's neck is just outside it).
        const cutY = origin[1] - (1.36 - lift) * E;
        const body = parts[0], src = pack.body.source, I = body.index, keep = [];
        const covered = coveredBy(S, pos, n, origin, E, cutY, lift, F && F.w);
        for (let t = 0; t < I.length; t += 3) {
            const a = src[I[t]], b = src[I[t + 1]], c = src[I[t + 2]];
            if (covered(a) && covered(b) && covered(c)) continue;
            keep.push(I[t], I[t + 1], I[t + 2]);
        }
        parts[0] = Object.assign({}, body, { index: Uint32Array.from(keep) });
        // And the skin's detail parts riding it (body art's detail charts: `source`, MakeHuman's points), the same.
        for (let k = 1; k < parts.length; k++) {
            const p = parts[k]; if (!p.artDetail || !p.source || !p.index) continue;
            const J = p.index, S2 = p.source, kept = [];
            for (let t = 0; t < J.length; t += 3) { if (covered(S2[J[t]]) && covered(S2[J[t + 1]]) && covered(S2[J[t + 2]])) continue; kept.push(J[t], J[t + 1], J[t + 2]); }
            if (kept.length < J.length) parts[k] = Object.assign({}, p, { index: Uint32Array.from(kept) });
        }

        // Bone weights: the body's nearest point's (bindToBody, in prepare).
        const cell = 0.01, key = (x, y, z) => x * 73856093 ^ y * 19349663 ^ z * 83492791;
        const { joints, weights } = st.bind;
        const index = Uint32Array.from(data.index);
        const N = new Float32Array(n * 3);
        for (let t = 0; t < index.length; t += 3) {
            const a = index[t], b = index[t + 1], c = index[t + 2];
            const e1 = [0, 1, 2].map(k => pos[b * 3 + k] - pos[a * 3 + k]), e2 = [0, 1, 2].map(k => pos[c * 3 + k] - pos[a * 3 + k]);
            const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            for (const v of [a, b, c]) for (let k = 0; k < 3; k++) N[v * 3 + k] += f[k];
        }
        for (let i = 0; i < n; i++) { const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1; for (let k = 0; k < 3; k++) N[i * 3 + k] /= l; }
        // Near the join the neck shades as the body's skin there (its nearest point's normal), so no line shows where
        // the two surfaces cross.
        {
            const BN = new Map(), I0 = pack.body.index;
            // (The body's skin that is drawn: its hidden neck and MakeHuman's double chin under this head face otherwise.)
            for (let t = 0; t < I0.length; t += 3) { const tri = [src[I0[t]], src[I0[t + 1]], src[I0[t + 2]]]; if (tri.some(v => S[v * 3 + 1] > origin[1] - (1.25 - lift) * E || S[v * 3 + 1] < origin[1] - 1.6 * E)) continue; if (tri.every(v => covered(v))) continue;
                const e1 = [0, 1, 2].map(k => S[tri[1] * 3 + k] - S[tri[0] * 3 + k]), e2 = [0, 1, 2].map(k => S[tri[2] * 3 + k] - S[tri[0] * 3 + k]);
                const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
                for (const v of tri) { let m = BN.get(v); if (!m) BN.set(v, m = [0, 0, 0]); for (let k = 0; k < 3; k++) m[k] += f[k]; } }
            const bv = [...BN.keys()];
            for (let i = 0; i < n; i++) {
                const q = (pos[i * 3 + 1] - origin[1]) / E, w = smooth(-1.28 + lift, -1.37 + lift, q); if (w <= 0) continue;
                // (The drawn body's normals round it, within 12 mm, by nearness: by its single nearest point, on a muscular
                // neck neighbouring points took the normals of different cords, dark spikes up the neck.)
                let best = -1, bd = Infinity; const m = [0, 0, 0];
                for (const v of bv) { const d = (S[v * 3] - pos[i * 3]) ** 2 + (S[v * 3 + 1] - pos[i * 3 + 1]) ** 2 + (S[v * 3 + 2] - pos[i * 3 + 2]) ** 2; if (d < bd) { bd = d; best = v; }
                    if (d < 0.012 * 0.012) { const b = BN.get(v), lb = Math.hypot(...b) || 1, g = Math.exp(-d / (2 * 0.006 * 0.006)); for (let k = 0; k < 3; k++) m[k] += b[k] / lb * g; } }
                if (best < 0) continue;
                if (!(Math.hypot(...m) > 1e-9)) { const b = BN.get(best); for (let k = 0; k < 3; k++) m[k] = b[k]; }
                const l = Math.hypot(...m) || 1, sg = (m[0] * N[i * 3] + m[1] * N[i * 3 + 1] + m[2] * N[i * 3 + 2]) < 0 ? -1 : 1;
                const v3 = [0, 1, 2].map(k => N[i * 3 + k] * (1 - w) + sg * m[k] / l * w), l2 = Math.hypot(...v3) || 1;
                for (let k = 0; k < 3; k++) N[i * 3 + k] = v3[k] / l2;
            }
        }
        const swap = { name: 'Head', positions: pos, normals: N, index, joints, weights, color: r.skin || '#c69c7f', roughness: 0.55, kind: 'skin', headSwap: true };

        // The eyes, fitted to the lids as they stand on this character (whatever shapes them): each a smooth, slightly
        // flattened ball sized to its opening, set so the lid's whole edge lies just in front of it, on a regular grid
        // of its own, its normals the shape's own; the iris on its front. A lining from each edge straight back closes the
        // way past the eye into the head. MakeHuman's eyeballs go (their bone binding kept, for gaze).
        if (TM) TM('eyes');
        // The eyes, painted: the head's own surface inside each lid's edge (smoothed, sharing that edge with the lids, so
        // nothing can show through or clip), with the eye picture (MakeHuman's eye material) and its painted shading (a
        // shadow under the upper lid, darker toward the lid's edge, warmer at the corners). MakeHuman's eyeballs go;
        // their bone binding stays, for gaze.
        const eyes = parts[1];
        if (eyes && data.eyeIndex) {
            const ids2 = [...new Set(data.eyeIndex)], at = new Map(ids2.map((v, i) => [v, i])), m = ids2.length;
            const P = new Float32Array(m * 3), U = new Float32Array(m * 2), C = new Float32Array(m * 3), J = new Uint8Array(m * 4), W = new Float32Array(m * 4), NN = new Float32Array(m * 3);
            const Pin = eyes.positions, bindOf = side => { for (let i = 0; i < Pin.length / 3; i++) if (Math.sign(Pin[i * 3]) === side) return [eyes.joints.subarray(i * 4, i * 4 + 4), eyes.weights.subarray(i * 4, i * 4 + 4)]; return null; };
            const bind = { 1: bindOf(1), '-1': bindOf(-1) };
            ids2.forEach((v, i) => {
                for (let k = 0; k < 3; k++) P[i * 3 + k] = pos[v * 3 + k];
                const uv = data.eyeUV[v], c = data.eyeColor[v]; U[i * 2] = uv[0]; U[i * 2 + 1] = uv[1]; C.set(c, i * 3);
                const b = bind[pos[v * 3] > origin[0] ? 1 : -1];
                if (b) { J.set(b[0], i * 4); W.set(b[1], i * 4); } else { J.set(joints.subarray(v * 4, v * 4 + 4), i * 4); W.set(weights.subarray(v * 4, v * 4 + 4), i * 4); }
            });
            const EI = Uint32Array.from(data.eyeIndex, v => at.get(v));
            // Shaded as the front of a ball: each point's normal from a centre an eyeball's radius behind the eye's front
            // (taken from its own uneven triangles, the light picked out every unevenness as streaks).
            for (const side of [1, -1]) {
                const own = []; for (let i = 0; i < m; i++) if ((P[i * 3] > origin[0] ? 1 : -1) === side) own.push(i);
                let cx = 0, cy = 0, front = -Infinity; for (const i of own) { cx += P[i * 3] / own.length; cy += P[i * 3 + 1] / own.length; front = Math.max(front, P[i * 3 + 2]); }
                const c = [cx, cy, front - head.radius * E];
                let half = 0; for (const i of own) half = Math.max(half, Math.abs(P[i * 3] - cx));
                // (Toward the corners turned forward: there the ball faces sideways and the corner went black.)
                for (const i of own) {
                    const d = [P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]], l = Math.hypot(...d) || 1;
                    const u = Math.min(1, Math.max(0, (Math.abs(P[i * 3] - cx) / half - 0.55) / 0.4)), t = 0.75 * u * u * (3 - 2 * u);
                    const v = [d[0] / l * (1 - t), d[1] / l * (1 - t), d[2] / l * (1 - t) + t], m2 = Math.hypot(...v) || 1;
                    for (let k = 0; k < 3; k++) NN[i * 3 + k] = v[k] / m2;
                }
            }
            parts[1] = Object.assign({}, eyes, { positions: P, normals: NN, uvs: U, colors: C, keepColors: false, index: EI, joints: J, weights: W, source: undefined, interpolation: undefined, cutout: false, doubleSided: false, roughness: 0.2, stillEyes: true });
        }
        for (let k = parts.length - 1; k >= 2; k--) if (DROP.has(parts[k].name)) parts.splice(k, 1);

        if (TM) TM('worn setup');
        // Everything else worn on the head (hair, brows and facial hair grown with it, hats, glasses) was made on
        // MakeHuman's head. Each of its points keeps its place over the skin under it: its height above that skin and
        // its offset along it. That skin point is carried onto this head by the face's landmarks (MakeHuman's nose tip
        // and mouth line set at this head's, a stretch up and down, so a moustache stays over this head's lip) and
        // then along the way the skin faces onto this head's surface. Worked out on this character's shapes as built,
        // whatever the sliders made of either head.
        const skin = ids.filter(v => F.w[v] > 0.3 && S[v * 3 + 1] > cutY);
        const skinSet = new Set(skin);
        // MakeHuman's skin normals (its body triangles, by source point).
        const SN = new Map(); for (const v of skin) SN.set(v, [0, 0, 0]);
        { const I0 = pack.body.index; for (let t = 0; t < I0.length; t += 3) { const tri = [src[I0[t]], src[I0[t + 1]], src[I0[t + 2]]]; if (!tri.some(v => skinSet.has(v))) continue;
            const e1 = [0, 1, 2].map(k => S[tri[1] * 3 + k] - S[tri[0] * 3 + k]), e2 = [0, 1, 2].map(k => S[tri[2] * 3 + k] - S[tri[0] * 3 + k]);
            const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            for (const v of tri) { const m = SN.get(v); if (m) for (let k = 0; k < 3; k++) m[k] += f[k]; } } }
        for (const m of SN.values()) { const l = Math.hypot(...m) || 1; for (let k = 0; k < 3; k++) m[k] /= l; }
        // The landmarks on each head (landmarkTools).
        const { profile, findMouth } = landmarkTools(origin, E);
        const mh = profile(skin.length, i => [S[skin[i] * 3], S[skin[i] * 3 + 1], S[skin[i] * 3 + 2]]);
        const nw = profile(n, i => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
        const mouth = nw ? findMouth(nw[0], i => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], eachHeadEdge(swap.index)) : null;
        const mhMouth = mh ? findMouth(mh[0], v => [S[v * 3], S[v * 3 + 1], S[v * 3 + 2]], cb => { const I0 = pack.body.index; for (let t = 0; t < I0.length; t += 3) for (let j = 0; j < 3; j++) { const a = src[I0[t + j]], b = src[I0[t + (j + 1) % 3]]; if (skinSet.has(a) && skinSet.has(b)) { cb(a, b); cb(b, a); } } }) : null;
        const mouthY = (m, prof) => m ? m.y0 - origin[1] : prof[1];
        // MakeHuman's own: where the points of its upper-lip and lower-lip shape targets meet (the finder above put it at
        // the fold under the lower lip, 0.69 eye-to-chin, and a moustache went 8 mm too high on this head).
        const lipsMeet = (() => {
            const pick = name => { const t = pack.targets && pack.targets.get(name); if (!t) return []; let max = 0; const m = []; for (let i = 0; i < t.index.length; i++) { m[i] = Math.hypot(t.delta[i * 3], t.delta[i * 3 + 1], t.delta[i * 3 + 2]); max = Math.max(max, m[i]); } const out = []; for (let i = 0; i < t.index.length; i++) if (m[i] >= max * 0.1) out.push(t.index[i]); return out; };
            const up = pick('shape/upperLip-incr').filter(v => Math.abs(S[v * 3] - origin[0]) < 0.01), low = pick('shape/lowerLip-incr').filter(v => Math.abs(S[v * 3] - origin[0]) < 0.01);
            if (!up.length || !low.length) return null;
            let a = Infinity, b = -Infinity; for (const v of up) a = Math.min(a, S[v * 3 + 1]); for (const v of low) b = Math.max(b, S[v * 3 + 1]);
            return (a + b) / 2 - origin[1];
        })();
        const knots = [[0, 0], [-E, -E]];
        if (mh && nw) {
            // (The nose's base as a third: too unsteady on the scan's sparse profile, 0.455 on one face and 0.526 on the next.)
            knots.splice(1, 0, [mh[0], nw[0]], [lipsMeet !== null && lipsMeet < mh[0] ? lipsMeet : mouthY(mhMouth, mh), mouthY(mouth, nw)]);
        }
        // MakeHuman's teeth, tongue and mouth's inside, moved whole (without bending: carried point by point they came out
        // as shards between the lips) so its mouth comes to this head's: its lips' meeting at their front to this head's,
        // scaled by the two mouths' widths. They move with the jaw as before (RRCharacterExpressions).
        if (mouth && lipsMeet !== null) {
            const tl = pack.targets && pack.targets.get('shape/upperLip-incr'), bl = pack.targets && pack.targets.get('shape/lowerLip-incr');
            let mhHalf = 0, mhFront = -Infinity;
            for (const t of [tl, bl]) if (t) for (let i = 0; i < t.index.length; i++) { const v = t.index[i]; mhHalf = Math.max(mhHalf, Math.abs(S[v * 3] - origin[0])); if (Math.abs(S[v * 3] - origin[0]) < 0.004) mhFront = Math.max(mhFront, S[v * 3 + 2]); }
            let nwFront = -Infinity; for (let i = 0; i < n; i++) if (Math.abs(pos[i * 3] - origin[0]) < 0.004 && Math.abs(pos[i * 3 + 1] - mouth.y0) < 0.012 * E) nwFront = Math.max(nwFront, pos[i * 3 + 2]);
            if (mhHalf > 0 && Number.isFinite(mhFront) && Number.isFinite(nwFront)) {
                const k = Math.max(0.7, Math.min(1.4, mouth.half / mhHalf)), from = [origin[0], origin[1] + lipsMeet, mhFront], to = [origin[0], mouth.y0, nwFront];
                for (let j = 2; j < parts.length; j++) { const part = parts[j]; if (!MOUTH_PARTS.has(part.name) || !part.positions) continue;
                    const P = Float32Array.from(part.positions); for (let i = 0; i < P.length; i += 3) for (let c = 0; c < 3; c++) P[i + c] = to[c] + (P[i + c] - from[c]) * k;
                    parts[j] = Object.assign({}, part, { positions: P, headSwap: true }); }
                if (typeof process !== 'undefined' && process.env && process.env.RR_EYE_DEBUG) console.log('mouth parts moved: scale', k.toFixed(2), 'by mm', [0, 1, 2].map(c => ((to[c] - from[c]) * 1000).toFixed(1)).join(','));
            }
        }
        if (typeof process !== 'undefined' && process.env && process.env.RR_EYE_DEBUG) console.log('knots', JSON.stringify(knots.map(k => k.map(v => +(v / E).toFixed(3)))), 'landmarks (eye-to-chin) nose', mh && (mh[0] / E).toFixed(3), nw && (nw[0] / E).toFixed(3), 'mouth', mhMouth ? ((mhMouth.y0 - origin[1]) / E).toFixed(3) + ' found' : mh && (mh[1] / E).toFixed(3) + ' profile', mouth ? ((mouth.y0 - origin[1]) / E).toFixed(3) + ' found' : 'none');
        const mapY = y => { const d = y - origin[1]; if (d >= 0) return y; for (let k = 1; k < knots.length; k++) if (d >= knots[k][0]) { const [a0, b0] = knots[k - 1], [a1, b1] = knots[k]; return origin[1] + b0 + (b1 - b0) * (d - a0) / ((a1 - a0) || 1e-9); } return y + (knots[knots.length - 1][1] - knots[knots.length - 1][0]); };
        // This head's skin triangles in a grid, for casting along a normal.
        const hidx = swap.index, tg = new Map();
        for (let t = 0; t < hidx.length; t += 3) { let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
            for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) { const v = pos[hidx[t + j] * 3 + k]; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }
            for (let x = Math.floor(lo[0] / cell); x <= Math.floor(hi[0] / cell); x++) for (let y = Math.floor(lo[1] / cell); y <= Math.floor(hi[1] / cell); y++) for (let z = Math.floor(lo[2] / cell); z <= Math.floor(hi[2] / cell); z++) { const k = key(x, y, z); let l = tg.get(k); if (!l) tg.set(k, l = []); l.push(t); } }
        const cast = (o, d, reach) => { const seen = new Set(); let best = null;
            for (let s0 = -reach; s0 <= reach; s0 += cell * 0.5) { const k = key(Math.floor((o[0] + d[0] * s0) / cell), Math.floor((o[1] + d[1] * s0) / cell), Math.floor((o[2] + d[2] * s0) / cell)), l = tg.get(k); if (!l) continue;
                for (const t of l) { if (seen.has(t)) continue; seen.add(t);
                    const A = hidx[t] * 3, B = hidx[t + 1] * 3, C = hidx[t + 2] * 3, e1 = [pos[B] - pos[A], pos[B + 1] - pos[A + 1], pos[B + 2] - pos[A + 2]], e2 = [pos[C] - pos[A], pos[C + 1] - pos[A + 1], pos[C + 2] - pos[A + 2]];
                    const pv = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2]; if (Math.abs(det) < 1e-14) continue;
                    const tv = [o[0] - pos[A], o[1] - pos[A + 1], o[2] - pos[A + 2]], u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) / det; if (u < 0 || u > 1) continue;
                    const qv = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]], w = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) / det; if (w < 0 || u + w > 1) continue;
                    const s1 = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det; if (Math.abs(s1) > reach || (best && Math.abs(s1) >= Math.abs(best.s))) continue;
                    const a = hidx[t], b = hidx[t + 1], c = hidx[t + 2], nn = [0, 1, 2].map(k2 => N[a * 3 + k2] * (1 - u - w) + N[b * 3 + k2] * u + N[c * 3 + k2] * w), l2 = Math.hypot(...nn) || 1;
                    // (Only skin facing about the same way: from the upper lip the nearest surface was often the nose's
                    // underside, and a moustache went there.)
                    if ((nn[0] * d[0] + nn[1] * d[1] + nn[2] * d[2]) / l2 < 0.3) continue;
                    best = { s: s1, p: [o[0] + d[0] * s1, o[1] + d[1] * s1, o[2] + d[2] * s1], n: nn.map(x => x / l2) }; } }
            return best; };
        const hg = new Map(); for (let i = 0; i < n; i++) { const k = key(Math.floor(pos[i * 3] / cell), Math.floor(pos[i * 3 + 1] / cell), Math.floor(pos[i * 3 + 2] / cell)); let l = hg.get(k); if (!l) hg.set(k, l = []); l.push(i); }
        const nearestHead = (x, y, z) => { const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell); let best = -1, bd = Infinity;
            for (let rr = 1; rr <= 6 && best < 0; rr++) for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) { const l = hg.get(key(cx + a, cy + b, cz + c)); if (!l) continue; for (const i of l) { const d = (pos[i * 3] - x) ** 2 + (pos[i * 3 + 1] - y) ** 2 + (pos[i * 3 + 2] - z) ** 2; if (d < bd) { bd = d; best = i; } } }
            return best; };
        // Each MakeHuman skin point's place on this head (and the way this head's skin faces there), as a move
        // smoothed over MakeHuman's skin so neighbouring points never part.
        // (Worked out only when some part is to be carried, a hat or glasses: hair, brows and lashes grow on this head.)
        const move = new Map(), face = new Map(), earMove = new Map(), earFace = new Map();
        const carryMaps = () => { if (move.size) return;
            for (const v of skin) {
                const o = [S[v * 3], mapY(S[v * 3 + 1]), S[v * 3 + 2]], nv = SN.get(v);
                let hit = cast(o, nv, 0.03);
                if (!hit) { const i = nearestHead(...o); hit = i < 0 ? { p: o, n: nv } : { p: [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], n: [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]] }; }
                move.set(v, [hit.p[0] - S[v * 3], hit.p[1] - S[v * 3 + 1], hit.p[2] - S[v * 3 + 2]]); face.set(v, hit.n);
            }
            const nb = new Map(); { const I0 = pack.body.index; for (let t = 0; t < I0.length; t += 3) { const tri = [src[I0[t]], src[I0[t + 1]], src[I0[t + 2]]]; for (const a of tri) { if (!move.has(a)) continue; let l = nb.get(a); if (!l) nb.set(a, l = new Set()); for (const b of tri) if (b !== a && move.has(b)) l.add(b); } } }
            for (const map of [move, face]) for (let pass = 0; pass < 4; pass++) { const next = new Map(); for (const [v, d] of map) { const l = nb.get(v); if (!l || !l.size) { next.set(v, d); continue; } const m = [0, 0, 0]; for (const w of l) { const e = map.get(w); for (let k = 0; k < 3; k++) m[k] += e[k] / l.size; } next.set(v, d.map((x, k) => x * 0.5 + m[k] * 0.5)); } for (const [v, d] of next) map.set(v, d); }
            for (const m of face.values()) { const l = Math.hypot(...m) || 1; for (let k = 0; k < 3; k++) m[k] /= l; }
            // MakeHuman's ears (the points its ear-size shape target moves) onto this head's (marked in its data), side
            // by side: each by its place in its ear's box, then onto this ear's nearest point. (Cast along MakeHuman's
            // ear's facing they found this head's side, and an ear's rings hung 20 to 40 mm off this head's ear.) Kept
            // apart from the skin's own moves: only what is worn on the ear itself takes them (`carry`), a beanie's cuff
            // passing over the ears, carried by them, flared out in a jagged step.
            const et = data.ears && data.ears.length && pack.targets && pack.targets.get('shape/earSize-incr');
            if (et) {
                let max = 0; const mag = []; for (let i = 0; i < et.index.length; i++) { mag[i] = Math.hypot(et.delta[i * 3], et.delta[i * 3 + 1], et.delta[i * 3 + 2]); max = Math.max(max, mag[i]); }
                const mhEar = []; for (let i = 0; i < et.index.length; i++) if (mag[i] >= max * 0.1 && move.has(et.index[i])) mhEar.push(et.index[i]);
                const box = (L, P) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const v of L) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[v * 3 + k]); hi[k] = Math.max(hi[k], P[v * 3 + k]); } return { lo, hi }; };
                for (const sd of [1, -1]) {
                    const A = mhEar.filter(v => (S[v * 3] - origin[0]) * sd > 0), B = data.ears.filter(v => (pos[v * 3] - origin[0]) * sd > 0);
                    if (A.length < 8 || B.length < 8) continue;
                    const a = box(A, S), b = box(B, pos);
                    for (const v of A) {
                        const q = [0, 1, 2].map(k => b.lo[k] + (S[v * 3 + k] - a.lo[k]) / Math.max(1e-6, a.hi[k] - a.lo[k]) * (b.hi[k] - b.lo[k]));
                        let best = -1, bd = Infinity;
                        for (const w of B) { const d = (pos[w * 3] - q[0]) ** 2 + (pos[w * 3 + 1] - q[1]) ** 2 + (pos[w * 3 + 2] - q[2]) ** 2; if (d < bd) { bd = d; best = w; } }
                        earMove.set(v, [pos[best * 3] - S[v * 3], pos[best * 3 + 1] - S[v * 3 + 1], pos[best * 3 + 2] - S[v * 3 + 2]]);
                        earFace.set(v, [N[best * 3], N[best * 3 + 1], N[best * 3 + 2]]);
                    }
                }
            }
        };
        const sg = new Map(); for (const v of skin) { const k = key(Math.floor(S[v * 3] / cell), Math.floor(S[v * 3 + 1] / cell), Math.floor(S[v * 3 + 2] / cell)); let l = sg.get(k); if (!l) sg.set(k, l = []); l.push(v); }
        // How points on this head follow MakeHuman's skin when expressions, talking and blinking move it
        // (RRCharacterExpressions' `interpolation`): each its four nearest skin points, matched through the face's
        // landmarks, weighted by nearness. About the mouth each lip follows its own: a point over this head's crease only
        // MakeHuman's points over its crease, and under it under (mixing both, the lips tore open in a sawtooth).
        // MakeHuman's lips by its own upper-lip and lower-lip shape targets (by a flat line through its crease, points of
        // its curved lips near the corners fell to the wrong lip, and the open mouth's edge came out in spikes).
        const mhLip = new Map();
        for (const [name, sd] of [['shape/upperLip-incr', 1], ['shape/lowerLip-incr', -1]]) { const t = pack.targets && pack.targets.get(name); if (!t) continue; let max = 0; for (let i = 0; i < t.index.length; i++) max = Math.max(max, Math.hypot(t.delta[i * 3], t.delta[i * 3 + 1], t.delta[i * 3 + 2])); for (let i = 0; i < t.index.length; i++) if (Math.hypot(t.delta[i * 3], t.delta[i * 3 + 1], t.delta[i * 3 + 2]) >= max * 0.05 && !mhLip.has(t.index[i])) mhLip.set(t.index[i], sd); }
        const followMap = (P, sides) => {
            const inv = knots.map(([a, b]) => [b, a]), mhCrease = knots.length >= 4 ? origin[1] + knots[2][0] : null;
            const toMH = y => { const d = y - origin[1]; if (d >= 0) return y; for (let k = 1; k < inv.length; k++) if (d >= inv[k][0]) { const [a0, b0] = inv[k - 1], [a1, b1] = inv[k]; return origin[1] + b0 + (b1 - b0) * (d - a0) / ((a1 - a0) || 1e-9); } return y; };
            const m = P.length / 3, offsets = new Uint32Array(m + 1), vlist = [], wlist = [];
            for (let i = 0; i < m; i++) {
                const dx = P[i * 3] - origin[0], x = P[i * 3], y = toMH(P[i * 3 + 1]), z = P[i * 3 + 2], gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell), near = [];
                let side = 0;
                if (mouth && mhCrease !== null && Math.abs(dx) < mouth.half * 1.4) { const rel = P[i * 3 + 1] - (mouth.y0 + mouth.c * dx * dx); if (Math.abs(rel) < 0.12 * E) side = rel >= 0 ? 1 : -1; }
                // (Points on the lips' cut, both copies at one place, take the side the head's data gives them.)
                if (sides && sides[i]) side = sides[i];
                for (let rr = 1; rr <= 4 && near.length < 4; rr++) { near.length = 0; for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) { const l = sg.get(key(gx + a, gy + b, gz + c)); if (l) for (const v of l) {
                    // (MakeHuman's points inside its mouth, off its lip targets, by their side of its crease too, over a
                    // wider band: matched to them, the lower lip's middle stayed up with the upper jaw as the mouth opened.)
                    if (side) { const ms = mhLip.has(v) ? mhLip.get(v) : Math.abs(S[v * 3] - origin[0]) < mouth.half * 1.4 && Math.abs(S[v * 3 + 1] - mhCrease) < 0.3 * E ? (S[v * 3 + 1] >= mhCrease ? 1 : -1) : 0; if (ms && ms !== side) continue; }
                    near.push([(S[v * 3] - x) ** 2 + (S[v * 3 + 1] - y) ** 2 + (S[v * 3 + 2] - z) ** 2, v]); } } }
                // (The best four kept as found: sorting every candidate was most of the time this took.)
                const use = []; for (const e of near) { if (use.length < 4) { use.push(e); use.sort((p, q) => p[0] - q[0]); } else if (e[0] < use[3][0]) { use[3] = e; use.sort((p, q) => p[0] - q[0]); } }
                let ws = 0; const w = use.map(([d]) => { const x2 = 1 / (Math.sqrt(d) + 0.0015); ws += x2; return x2; });
                use.forEach(([, v], k) => { vlist.push(v); wlist.push(w[k] / ws); });
                offsets[i + 1] = vlist.length;
            }
            return { offsets, vertices: Int32Array.from(vlist), weights: Float32Array.from(wlist) };
        };
        // A point worn over MakeHuman's skin, placed over this head's: from its four nearest skin points, each giving
        // the point at the same height over its carried place, blended by nearness.
        const carry = (x, y, z) => { carryMaps(); const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell), near = [];
            for (let rr = 1; rr <= 8 && near.length < 4; rr++) { near.length = 0; for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) { const l = sg.get(key(cx + a, cy + b, cz + c)); if (l) for (const v of l) near.push([(S[v * 3] - x) ** 2 + (S[v * 3 + 1] - y) ** 2 + (S[v * 3 + 2] - z) ** 2, v]); } }
            if (!near.length) return null; near.sort((p, q) => p[0] - q[0]);
            const o = [0, 0, 0]; let wsum = 0;
            for (const [d, v] of near.slice(0, 4)) {
                const rel = [x - S[v * 3], y - S[v * 3 + 1], z - S[v * 3 + 2]], w = 1 / (Math.sqrt(d) + 0.002), nv = SN.get(v);
                let fv = face.get(v), mv = move.get(v);
                // (On the ear, the ear's own move: within 4 mm of it wholly, past 12 mm not at all.)
                if (earMove.has(v)) { const t = 1 - smooth(0.004, 0.012, Math.hypot(...rel)), em = earMove.get(v), ef = earFace.get(v); if (t > 0) { mv = mv.map((m, k) => m + (em[k] - m) * t); fv = fv.map((f, k) => f + (ef[k] - f) * t); } }
                // (Turned with the skin's facing only near it: a long strand 20 cm out swung round by the turn, a spike.)
                const h = rel[0] * nv[0] + rel[1] * nv[1] + rel[2] * nv[2], turn = h * (1 - smooth(0.008, 0.025, Math.hypot(...rel)));
                for (let k = 0; k < 3; k++) o[k] += (S[v * 3 + k] + mv[k] + rel[k] + (fv[k] - nv[k]) * turn) * w;
                wsum += w;
            }
            return [o[0] / wsum, o[1] / wsum, o[2] / wsum]; };
        if (TM) TM('lip coords');
        // The lips: each point of this head given its place in the lips' picture (`lips`). Where the lips meet and how wide
        // the mouth is are found on this head as built: the points along the lips' inner edge, where the lips' front turns
        // into the mouth (a neighbour 2.5 mm deeper at about the same height), between 0.2 and 0.45 eye-to-chin under the
        // nose tip; the line where the lips meet is a curve through those near the middle's height, the corners its ends.
        // (Found once above, `mouth`.) The upper lip 0.072 eye-to-chin high, the lower 0.095 (down to the fold under it). Points deep in the mouth take the color where the lips
        // meet; the rest of the head the plain skin.
        if (mouth && textures) {
            const HALF = mouth.half, HU = 0.072 * E, HL = 0.095 * E, my = x => mouth.y0 + mouth.c * x * x;
            // The face's front round the mouth, seen from the front (the frontmost point in each 1.5 mm square): a point
            // more than 3 mm behind it is inside the mouth (or behind the face) and takes the color where the lips meet,
            // or the plain skin away from the lips. Points behind the face are moved to the picture's plain margin
            // smoothly, never in one jump (a triangle across a jump smeared the whole picture over it).
            const SQ = 0.0015, frontAt = new Map(), sq = (x, y) => Math.floor(x / SQ) * 100003 + Math.floor(y / SQ);
            for (let i = 0; i < n; i++) { const k = sq(pos[i * 3], pos[i * 3 + 1]), z = pos[i * 3 + 2], f = frontAt.get(k); if (f === undefined || z > f) frontAt.set(k, z); }
            // (Its own square only: over the neighbours' the upper lip, which juts out further, put the lower lip's top
            // 'inside the mouth', a dark strip across it.)
            const front = (x, y) => frontAt.get(sq(x, y));
            // (For the mouth's inside, the squares round it too: in its own square a fold at the middle of the mouth had
            // no point of the lips in front of it and counted as front, light and lip-colored.)
            const frontWide = (x, y) => { let f = -Infinity; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const z = frontAt.get(sq(x + a * SQ, y + b * SQ)); if (z !== undefined && z > f) f = z; } return f; };
            // How much each point faces up, eased over its neighbours (point by point the lip's top came out scalloped).
            let UPW = new Float32Array(n), DNW = new Float32Array(n); for (let i = 0; i < n; i++) { UPW[i] = smooth(0.3, 0.65, N[i * 3 + 1]); DNW[i] = smooth(0.45, 0.8, -N[i * 3 + 1]); }
            { const I2 = swap.index, nbs = Array.from({ length: n }, () => []);
              for (let t = 0; t < I2.length; t += 3) for (let j = 0; j < 3; j++) { const a = I2[t + j], b = I2[t + (j + 1) % 3]; nbs[a].push(b); nbs[b].push(a); }
              const ease = A => { for (let pass = 0; pass < 3; pass++) { const nx = new Float32Array(n); for (let i = 0; i < n; i++) { let m = A[i]; for (const w of nbs[i]) m += A[w]; nx[i] = m / (nbs[i].length + 1); } A = nx; } return A; };
              UPW = ease(UPW); DNW = ease(DNW); }
            const UV = new Float32Array(n * 2), INSIDE = new Float32Array(n), BEH = new Float32Array(n);
            for (let i = 0; i < n; i++) {
                const dx = pos[i * 3] - origin[0];
                let u = dx / HALF, y = pos[i * 3 + 1] - my(dx), v = y > 0 ? y / HU : y / HL;
                if (Math.abs(u) < LIP.U && Math.abs(v) < LIP.V) {
                    const behind = front(pos[i * 3], pos[i * 3 + 1]) - pos[i * 3 + 2];
                    BEH[i] = behind;
                    // The mouth's inside (seen when it opens): dark, more so further in.
                    // (From a millimetre behind the front: the lips' inner faces and the mouth's walls, hidden while it is
                    // shut, showed pink and spiky as it opened.)
                    // (Within the lips' outline seen from the front, where the mouth's inside lies: the skin round the lips
                    // lies behind their front too, and came out in dark blotches.)
                    // Behind its own square's front, or well behind the front round it (a fold at the mouth's middle with
                    // no lip in its own square; a little behind the bulges of the lips round it, the lips' visible edges
                    // came out speckled dark).
                    // (And no deeper than a mouth, 0.45 eye-to-chin behind the front round it: the back of the neck lies within
                    // that outline too, its own square nothing in front of it, and came out dark marks at the nape.)
                    const deep = Math.max(behind, frontWide(pos[i * 3], pos[i * 3 + 1]) - pos[i * 3 + 2]);
                    if (deep < 0.45 * E && inLips(u * 0.97, v * 0.95)) INSIDE[i] = Math.max(smooth(0.001, 0.0035, behind), smooth(0.004, 0.007, frontWide(pos[i * 3], pos[i * 3 + 1]) - pos[i * 3 + 2]));
                    // Inside the mouth: toward where the lips meet, over 3 to 6 mm behind, only within the lips' outline
                    // (the nostrils and the fold under the lower lip lie behind the face's front too); well behind (more
                    // than 30 mm), toward the margin's top.
                    if (deep < 0.45 * E && inLips(u, v)) v *= 1 - smooth(0.003, 0.006, behind);
                    // The lower lip's top, where it rolls into the mouth, faces up into the light: it takes the color
                    // where the lips meet (left as it was it was the brightest part of the mouth, like a tongue).
                    if (deep < 0.45 * E && Math.abs(v) < 0.6 && inLips(u, v)) {
                        // (No color painted along the crease, by the fitted line or by snapping points to it: either way the
                        // dark line lay on the upper lip, not in the opening. The opening's own shape shades it.)
                        const upward = UPW[i];
                        // (And shaded as if half turned toward the viewer: on a face the upper lip shades it; here the
                        // light from above lit it brightest of all.)
                        if (upward > 0) { const f = [N[i * 3], N[i * 3 + 1] * (1 - 0.5 * upward), N[i * 3 + 2] + 0.9 * upward], l = Math.hypot(...f) || 1; for (let k = 0; k < 3; k++) N[i * 3 + k] = f[k] / l; }
                    }
                    v += (LIP.V - v) * smooth(0.025, 0.035, behind);
                }
                u = Math.max(-LIP.U, Math.min(LIP.U, u)); v = Math.max(-LIP.V, Math.min(LIP.V, v));
                UV[i * 2] = (u / LIP.U + 1) / 2; UV[i * 2 + 1] = (LIP.V - v) / (2 * LIP.V);
            }
            // (The skin's color from the body's own picture just under the join, so the neck shows no line where they
            // meet: the painted skin there is a shade off the plain color.)
            let tone = r.skin;
            const bt = body.texture && textures[body.texture], buv = body.uvs;
            if (bt && bt.data && buv) {
                // (The neck's own skin, not the band's whole width, and its lighter middle: on a heavy body the band took in
                // the shoulders and the folds beside the neck, and the head came out a shade darker than the body.)
                const got = [];
                for (let i = 0; i < src.length; i++) { const v = src[i], y = S[v * 3 + 1]; if (y > cutY - 0.02 && y < cutY - 0.005 && Math.abs(S[v * 3] - origin[0]) < 0.55 * E) {
                    const x0 = Math.min(bt.width - 1, Math.max(0, Math.floor(buv[i * 2] * bt.width))), y0 = Math.min(bt.height - 1, Math.max(0, Math.floor(buv[i * 2 + 1] * bt.height))), o = (y0 * bt.width + x0) * 4;
                    got.push([bt.data[o], bt.data[o + 1], bt.data[o + 2]]); } }
                if (got.length > 20) {
                    got.sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
                    const part = got.slice(Math.floor(got.length * 0.4), Math.ceil(got.length * 0.9)), sum = [0, 0, 0];
                    for (const g of part) for (let c = 0; c < 3; c++) sum[c] += g[c];
                    tone = '#' + sum.map(c => Math.round(c / part.length).toString(16).padStart(2, '0')).join('');
                }
            }
            // The head's own picture (the scan's layout, `data.uv`), painted for this character: the skin's color, the
            // lips (their picture in lip space, at each pixel from the lip coordinates above), and under head hair the
            // scalp in the hair's color in fine streaks along its lie, its edge (the hairline, the sideburns) broken into
            // single hairs: worked out pixel by pixel, so the hairline is as fine as the picture, not the triangles.
            const hex = c => /^#?[0-9a-f]{6}$/i.test(c || '') ? [0, 2, 4].map(k => parseInt(c.replace('#', '').slice(k, k + 2), 16) / 255) : null;
            const sc = hex(tone) || [0.78, 0.61, 0.5];
            // (Handed in by RRCharacterModel: loaded by require in NW.js this module sees Node's global, not the page's.)
            const HairM = HairModule || root.RRCharacterHair, hr = r.hair;
            let F = null, amount = 0, hc = null;
            if (st.stand && HairM && HairM._internal && hr && hr.style && hr.style !== 'bald') {
                const I2 = HairM._internal, H2 = I2.measure(st.stand.pack, st.stand.built), hair2 = HairM.normalizeHair(hr), layers = I2.styleLayers(H2, hair2);
                if (layers.length) {
                    let thick = 0; for (const l of layers) if (l.type === 'cap') thick = Math.max(thick, l.thickness / H2.scale);
                    amount = thick > 0 ? Math.min(1, 0.3 + thick / 0.008) : 1;
                    const fields = layers.map(l => I2.scalpField(H2, hair2, l.zone || null, true)), NM = st.stand.NM;
                    hc = hex(hair2.color || hr.color) || [0.17, 0.11, 0.08];
                    F = new Float32Array(n); for (let i = 0; i < n; i++) { let best = -Infinity; for (const fn of fields) best = Math.max(best, fn(NM + i)); F[i] = Math.max(-12, best); }
                    // Never in the ears (the style's zone reaches into their bowls), eased off round them (set point by
                    // point, the hair's edge round the ear came out in steps).
                    let ear = new Float32Array(n); for (const v of data.ears || []) ear[v] = 1;
                    const nb2 = Array.from({ length: n }, () => []); for (let t = 0; t < index.length; t += 3) for (let j = 0; j < 3; j++) { const a = index[t + j], b = index[t + (j + 1) % 3]; nb2[a].push(b); nb2[b].push(a); }
                    for (let pass = 0; pass < 3; pass++) { const nx = new Float32Array(n); for (let i = 0; i < n; i++) { let m = ear[i]; for (const w of nb2[i]) m += ear[w]; nx[i] = Math.max(ear[i] * 0.85, m / (nb2[i].length + 1)); } ear = nx; }
                    for (let i = 0; i < n; i++) F[i] -= 16 * Math.min(1, ear[i] * 1.6);
                }
            }
            // Where hair actually lies on the skin (any head-worn hair within 6 mm over a point, nearer counting more):
            // there the skin takes the hair's shaded color, so locks ending on it, along the temples and the hairline,
            // sit on hair's shade, not bare skin.
            let UNDER = null;
            const hairParts = parts.filter(p => p.grownOnHead && /^Hair/.test(p.name) && p.name !== 'Hair soft' && p.positions);
            if (hairParts.length) {
                const hcol = hex(hr && hr.color) || [0.17, 0.11, 0.08]; if (!hc) hc = hcol;
                const cellU = 0.008, hgU = new Map(), kU = (x, y, z) => Math.floor(x / cellU) * 73856093 ^ Math.floor(y / cellU) * 19349663 ^ Math.floor(z / cellU) * 83492791;
                for (let i = 0; i < n; i++) { const k = kU(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); let l = hgU.get(k); if (!l) hgU.set(k, l = []); l.push(i); }
                UNDER = new Float32Array(n);
                // (Each triangle's corners, middle and edge middles: a lock's card is a few large triangles, and the skin
                // under its middle lay out of reach of its corners.)
                const mark = (x, y, z) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const l = hgU.get(kU(x + a * cellU, y + b * cellU, z + c * cellU)); if (!l) continue;
                    for (const i of l) { const d = Math.hypot(pos[i * 3] - x, pos[i * 3 + 1] - y, pos[i * 3 + 2] - z); if (d < 0.008) UNDER[i] = Math.max(UNDER[i], 1 - smooth(0.002, 0.008, d)); } } };
                // (Each point once and each triangle's middle: its corners, shared, were marked over and over.)
                const low = origin[1] - 1.45 * E;
                for (const part of hairParts) { const P = part.positions, PI = part.index;
                    for (let j = 0; j < P.length; j += 3) if (P[j + 1] > low) mark(P[j], P[j + 1], P[j + 2]);
                    for (let t = 0; t < PI.length; t += 3) { const A = PI[t] * 3, B = PI[t + 1] * 3, C = PI[t + 2] * 3;
                        if (P[A + 1] < low && P[B + 1] < low) continue;
                        for (const w of [[1 / 3, 1 / 3, 1 / 3]]) mark(P[A] * w[0] + P[B] * w[1] + P[C] * w[2], P[A + 1] * w[0] + P[B + 1] * w[1] + P[C + 1] * w[2], P[A + 2] * w[0] + P[B + 2] * w[1] + P[C + 2] * w[2]); } }
                const nb3 = Array.from({ length: n }, () => []); for (let t = 0; t < index.length; t += 3) for (let j = 0; j < 3; j++) { const a = index[t + j], b = index[t + (j + 1) % 3]; nb3[a].push(b); nb3[b].push(a); }
                for (let pass = 0; pass < 2; pass++) { const nx = new Float32Array(n); for (let i = 0; i < n; i++) { let m = UNDER[i]; for (const w of nb3[i]) m += UNDER[w]; nx[i] = Math.max(UNDER[i] * 0.7, m / (nb3[i].length + 1)); } UNDER = nx; }
                for (const v of data.ears || []) UNDER[v] *= 0.3;
            }
        if (TM) TM('under-hair marks');
            // Creases in shade: how far each point lies below the surface smoothed round it (about a centimetre across),
            // along its normal. The insides of the nostrils, the ears' bowls, the mouth's corners and the folds round the
            // eyes darken (lit as evenly as the cheek, the nostrils' insides read lighter than the face round them).
            const CAV = new Float32Array(n);
            {
                // The surface smoothed round each point by distance, each point weighted by its share of the surface
                // (a Gaussian of 5 mm): by its mesh neighbours, 30 times over, the kept seam points' dense column on the
                // head's simplified back read as a crease, dark marks behind the ears.
                const AR = new Float32Array(n);
                for (let t = 0; t < index.length; t += 3) { const a = index[t], b = index[t + 1], c = index[t + 2], e1 = [0, 1, 2].map(k => pos[b * 3 + k] - pos[a * 3 + k]), e2 = [0, 1, 2].map(k => pos[c * 3 + k] - pos[a * 3 + k]);
                    const ar = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 6; AR[a] += ar; AR[b] += ar; AR[c] += ar; }
                const SIG = 0.005, RC = 0.012, cg = new Map(), ck = (x, y, z) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
                for (let i = 0; i < n; i++) { if (!AR[i]) continue; const k = ck(Math.floor(pos[i * 3] / RC), Math.floor(pos[i * 3 + 1] / RC), Math.floor(pos[i * 3 + 2] / RC)); let l = cg.get(k); if (!l) cg.set(k, l = []); l.push(i); }
                const Q = Float32Array.from(pos);
                for (let i = 0; i < n; i++) {
                    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], gx = Math.floor(x / RC), gy = Math.floor(y / RC), gz = Math.floor(z / RC);
                    let sw = 0, qx = 0, qy = 0, qz = 0;
                    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const l = cg.get(ck(gx + a, gy + b, gz + c)); if (!l) continue;
                        for (const j of l) { const d2 = (pos[j * 3] - x) ** 2 + (pos[j * 3 + 1] - y) ** 2 + (pos[j * 3 + 2] - z) ** 2; if (d2 > RC * RC) continue; const w = AR[j] * Math.exp(-d2 / (2 * SIG * SIG)); sw += w; qx += w * pos[j * 3]; qy += w * pos[j * 3 + 1]; qz += w * pos[j * 3 + 2]; } }
                    if (sw > 0) { Q[i * 3] = qx / sw; Q[i * 3 + 1] = qy / sw; Q[i * 3 + 2] = qz / sw; }
                }
                // (Not on the neck: the head's open edge there counted as a crease and showed dark where the two necks
                // meet.)
                for (let i = 0; i < n; i++) CAV[i] = (1 - smooth(origin[1] - (1.05 - lift) * E, origin[1] - (1.2 - lift) * E, pos[i * 3 + 1])) * smooth(0.0008, 0.006, (Q[i * 3] - pos[i * 3]) * N[i * 3] + (Q[i * 3 + 1] - pos[i * 3 + 1]) * N[i * 3 + 1] + (Q[i * 3 + 2] - pos[i * 3 + 2]) * N[i * 3 + 2]);
            }
        if (TM) TM('crease shade');
            // MakeHuman's own skin picture carried over (RRCharacterSkin paints the face's features into it: stubble,
            // freckles and other patterns, makeup, age, body art): each point of this head takes the place in that picture
            // of MakeHuman's skin point matched to it (through the face's landmarks), and the head's picture reads it there.
            const skinTx = body.texture && textures[body.texture];
            let hUV = null;
            if (skinTx && skinTx.data && body.uvs) {
                const mhUV = new Float32Array(pack.vertexCount * 2).fill(-1);
                for (let i = 0; i < src.length; i++) { const v = src[i]; if (mhUV[v * 2] < 0) { mhUV[v * 2] = body.uvs[i * 2]; mhUV[v * 2 + 1] = body.uvs[i * 2 + 1]; } }
                const inv = knots.map(([a, b]) => [b, a]);
                const toMH = y => { const d = y - origin[1]; if (d >= 0) return y; for (let k = 1; k < inv.length; k++) if (d >= inv[k][0]) { const [a0, b0] = inv[k - 1], [a1, b1] = inv[k]; return origin[1] + b0 + (b1 - b0) * (d - a0) / ((a1 - a0) || 1e-9); } return y; };
                // (The place on MakeHuman's nearest triangle, not its nearest point: taken point by point, the head's points
                // shared places and freckles came out as little blocks.)
                const BI0 = pack.body.index, triOf = new Map();
                for (let t = 0; t < BI0.length; t += 3) for (let j = 0; j < 3; j++) { const v = src[BI0[t + j]]; let l = triOf.get(v); if (!l) triOf.set(v, l = []); l.push(t); }
                const closest = (q, A, B, C) => { // closest point on triangle ABC to q: barycentric weights
                    const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], ac = [C[0] - A[0], C[1] - A[1], C[2] - A[2]], ap = [q[0] - A[0], q[1] - A[1], q[2] - A[2]];
                    const d1 = ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2], d2 = ac[0] * ap[0] + ac[1] * ap[1] + ac[2] * ap[2];
                    if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
                    const bp = [q[0] - B[0], q[1] - B[1], q[2] - B[2]], d3 = ab[0] * bp[0] + ab[1] * bp[1] + ab[2] * bp[2], d4 = ac[0] * bp[0] + ac[1] * bp[1] + ac[2] * bp[2];
                    if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
                    const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v2 = d1 / (d1 - d3); return [1 - v2, v2, 0]; }
                    const cp = [q[0] - C[0], q[1] - C[1], q[2] - C[2]], d5 = ab[0] * cp[0] + ab[1] * cp[1] + ab[2] * cp[2], d6 = ac[0] * cp[0] + ac[1] * cp[1] + ac[2] * cp[2];
                    if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
                    const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w2 = d2 / (d2 - d6); return [1 - w2, 0, w2]; }
                    const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w2 = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return [0, 1 - w2, w2]; }
                    const den = 1 / (va + vb + vc), v3 = vb * den, w3 = vc * den; return [1 - v3 - w3, v3, w3]; };
                hUV = new Float32Array(n * 2).fill(-1);
                for (let i = 0; i < n; i++) {
                    const x = pos[i * 3], y = toMH(pos[i * 3 + 1]), z = pos[i * 3 + 2], gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
                    let best = -1, bd = Infinity;
                    for (let rr = 1; rr <= 3 && best < 0; rr++) for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) { const l = sg.get(key(gx + a, gy + b, gz + c)); if (!l) continue; for (const v of l) { const d = (S[v * 3] - x) ** 2 + (S[v * 3 + 1] - y) ** 2 + (S[v * 3 + 2] - z) ** 2; if (d < bd && mhUV[v * 2] >= 0) { bd = d; best = v; } } }
                    if (best < 0) continue;
                    let bt = -1, bw = null, bdd = Infinity; const q = [x, y, z];
                    for (const t of triOf.get(best) || []) {
                        const vs3 = [src[BI0[t]], src[BI0[t + 1]], src[BI0[t + 2]]], P3 = vs3.map(v => [S[v * 3], S[v * 3 + 1], S[v * 3 + 2]]), w = closest(q, P3[0], P3[1], P3[2]);
                        const cpt = [0, 1, 2].map(k => P3[0][k] * w[0] + P3[1][k] * w[1] + P3[2][k] * w[2]), dd = (cpt[0] - x) ** 2 + (cpt[1] - y) ** 2 + (cpt[2] - z) ** 2;
                        if (dd < bdd) { bdd = dd; bt = t; bw = w; } }
                    if (bt >= 0) { for (let k = 0; k < 2; k++) hUV[i * 2 + k] = body.uvs[BI0[bt] * 2 + k] * bw[0] + body.uvs[BI0[bt + 1] * 2 + k] * bw[1] + body.uvs[BI0[bt + 2] * 2 + k] * bw[2]; }
                    else { hUV[i * 2] = mhUV[best * 2]; hUV[i * 2 + 1] = mhUV[best * 2 + 1]; }
                }
            }
        if (TM) TM('skin transfer map');
            if (data.uv && data.uvIndex) {
                const W = 1024, Hh = 1024, img = new Uint8Array(W * Hh * 4), done = new Uint8Array(W * Hh), lp = lips().data;
                const UVd = data.uv, UI = data.uvIndex;
                const lipstick = r.skinPattern && r.skinPattern.lips ? hex(r.skinPattern.lips) : null;
                const lipFront = new Uint8Array(n); for (let i = 0; i < n; i++) lipFront[i] = pos[i * 3 + 2] > origin[2] && Math.abs(pos[i * 3] - origin[0]) < mouth.half * 1.6 ? 1 : 0;
                // (Each triangle's values taken once and each pixel worked in plain numbers: allocating per pixel this took
                // three times as long.)
                const SW = skinTx ? skinTx.width : 0, SH = skinTx ? skinTx.height : 0, SD = skinTx ? skinTx.data : null;
                const sInv = [1 / Math.max(0.02, sc[0]), 1 / Math.max(0.02, sc[1]), 1 / Math.max(0.02, sc[2])];
                const DK0 = 0.085, DK1 = 0.032, DK2 = 0.03;
                for (let t = 0; t < index.length; t += 3) {
                    const v0 = index[t], v1 = index[t + 1], v2 = index[t + 2], c0 = UI[t], c1 = UI[t + 1], c2 = UI[t + 2];
                    const px0 = UVd[c0 * 2] * W, px1 = UVd[c1 * 2] * W, px2 = UVd[c2 * 2] * W, py0 = (1 - UVd[c0 * 2 + 1]) * Hh, py1 = (1 - UVd[c1 * 2 + 1]) * Hh, py2 = (1 - UVd[c2 * 2 + 1]) * Hh;
                    const area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0);
                    if (Math.abs(area) < 1e-9) continue;
                    const x0 = Math.max(0, Math.floor(Math.min(px0, px1, px2)) - 1), x1 = Math.min(W - 1, Math.ceil(Math.max(px0, px1, px2)) + 1), y0 = Math.max(0, Math.floor(Math.min(py0, py1, py2)) - 1), y1 = Math.min(Hh - 1, Math.ceil(Math.max(py0, py1, py2)) + 1);
                    const onLipsTri = lipFront[v0] && lipFront[v1] && lipFront[v2];
                    const lu0 = UV[v0 * 2], lu1 = UV[v1 * 2], lu2 = UV[v2 * 2], lv0 = UV[v0 * 2 + 1], lv1 = UV[v1 * 2 + 1], lv2 = UV[v2 * 2 + 1];
                    const hasH = hUV && hUV[v0 * 2] >= 0 && hUV[v1 * 2] >= 0 && hUV[v2 * 2] >= 0;
                    const hu0 = hasH ? hUV[v0 * 2] : 0, hu1 = hasH ? hUV[v1 * 2] : 0, hu2 = hasH ? hUV[v2 * 2] : 0, hv0 = hasH ? hUV[v0 * 2 + 1] : 0, hv1 = hasH ? hUV[v1 * 2 + 1] : 0, hv2 = hasH ? hUV[v2 * 2 + 1] : 0;
                    const hClose = hasH && Math.max(hu0, hu1, hu2) - Math.min(hu0, hu1, hu2) < 0.03 && Math.max(hv0, hv1, hv2) - Math.min(hv0, hv1, hv2) < 0.03;
                    const F0 = F ? F[v0] + 3 : 0, F1 = F ? F[v1] + 3 : 0, F2 = F ? F[v2] + 3 : 0, anyHair = F && Math.max(F0, F1, F2) > -3.5;
                    const I0 = INSIDE[v0], I1 = INSIDE[v1], I2 = INSIDE[v2], anyIn = I0 > 0 || I1 > 0 || I2 > 0;
                    const K0 = CAV[v0], K1 = CAV[v1], K2 = CAV[v2], anyCav = K0 > 0 || K1 > 0 || K2 > 0;
                    const U0 = UNDER ? UNDER[v0] : 0, U1 = UNDER ? UNDER[v1] : 0, U2 = UNDER ? UNDER[v2] : 0, anyUnder = U0 > 0 || U1 > 0 || U2 > 0;
                    const X0 = pos[v0 * 3], X1 = pos[v1 * 3], X2 = pos[v2 * 3], Y0 = pos[v0 * 3 + 1], Y1 = pos[v1 * 3 + 1], Y2 = pos[v2 * 3 + 1], Z0 = pos[v0 * 3 + 2], Z1 = pos[v1 * 3 + 2], Z2 = pos[v2 * 3 + 2];
                    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
                        const qx = xx + 0.5, qy = yy + 0.5;
                        const w0 = ((px1 - qx) * (py2 - qy) - (px2 - qx) * (py1 - qy)) / area, w1 = ((px2 - qx) * (py0 - qy) - (px0 - qx) * (py2 - qy)) / area, w2 = 1 - w0 - w1;
                        if (w0 < -0.01 || w1 < -0.01 || w2 < -0.01) continue;
                        const o = yy * W + xx; if (done[o]) continue; done[o] = 1;
                        let r0 = sc[0], r1 = sc[1], r2 = sc[2], f0 = 1, f1 = 1, f2 = 1;
                        // The lips: their picture's factor at this pixel's lip coordinates (front of the face only: points
                        // round the back and the ears took the lips' color where their coordinates came out near them).
                        if (onLipsTri) {
                            const lu = lu0 * w0 + lu1 * w1 + lu2 * w2, lv = lv0 * w0 + lv1 * w1 + lv2 * w2;
                            const lx = Math.min(LIP.W - 1, Math.max(0, Math.floor(lu * LIP.W))), ly = Math.min(LIP.H - 1, Math.max(0, Math.floor(lv * LIP.H))), lo = (ly * LIP.W + lx) * 4;
                            f0 = lp[lo] / 255; f1 = lp[lo + 1] / 255; f2 = lp[lo + 2] / 255;
                        }
                        const fMin = Math.min(f0, f1, f2);
                        // MakeHuman's skin picture at this pixel's matched place (between the three points' places, or the
                        // nearest point's where they lie apart in that picture), as a factor on the plain skin; not on the
                        // lips, which are this head's own.
                        if (hasH) {
                            let mu, mv;
                            if (hClose) { mu = hu0 * w0 + hu1 * w1 + hu2 * w2; mv = hv0 * w0 + hv1 * w1 + hv2 * w2; }
                            else if (w0 >= w1 && w0 >= w2) { mu = hu0; mv = hv0; } else if (w1 >= w2) { mu = hu1; mv = hv1; } else { mu = hu2; mv = hv2; }
                            const sx = Math.min(SW - 1, Math.max(0, Math.floor(mu * SW))), sy = Math.min(SH - 1, Math.max(0, Math.floor(mv * SH))), so = (sy * SW + sx) * 4;
                            // (Not from the empty space between that picture's charts, black: where this head's points fell on a
                            // chart's edge, behind the ears, it painted dark marks.)
                            const keep = SD[so + 3] < 128 || SD[so] + SD[so + 1] + SD[so + 2] < 24 ? 0 : 1 - Math.min(1, (1 - fMin) * 12);
                            if (keep > 0) {
                                r0 *= 1 + (Math.max(0.35, Math.min(1.6, SD[so] / 255 * sInv[0])) - 1) * keep;
                                r1 *= 1 + (Math.max(0.35, Math.min(1.6, SD[so + 1] / 255 * sInv[1])) - 1) * keep;
                                r2 *= 1 + (Math.max(0.35, Math.min(1.6, SD[so + 2] / 255 * sInv[2])) - 1) * keep;
                            }
                        }
                        r0 *= f0; r1 *= f1; r2 *= f2;
                        // Lipstick (the makeup's lip color, RRCharacterSkin's `skinPattern.lips`) on this head's own lips.
                        if (lipstick && fMin < 0.985) { const on = smooth(0.985, 0.9, fMin) * 0.85; r0 += (lipstick[0] * (0.75 + 0.25 * f0) - r0) * on; r1 += (lipstick[1] * (0.75 + 0.25 * f1) - r1) * on; r2 += (lipstick[2] * (0.75 + 0.25 * f2) - r2) * on; }
                        // The scalp under the hair (a little past where the locks root, about 3 degrees: their roots along
                        // the hairline ended on bare skin in a row of dark teeth; over fine short hairs they blend in).
                        if (anyHair) {
                            let cover = smooth(-3.5, 3, F0 * w0 + F1 * w1 + F2 * w2);
                            if (cover > 0) {
                                const X = X0 * w0 + X1 * w1 + X2 * w2, Y = Y0 * w0 + Y1 * w1 + Y2 * w2, Z = Z0 * w0 + Z1 * w1 + Z2 * w2;
                                if (cover < 1) cover *= Math.min(1, 0.2 + 1.6 * cover * (0.35 + 0.65 * vnoise(X * 1100, Y * 140, Z * 1100)));
                                const streak = vnoise(X * 700, Y * 90, Z * 700) * 0.65 + vnoise(X * 1500, Y * 200, Z * 1500) * 0.35, m = cover * (0.82 + 0.15 * streak) * amount, g = 0.78 + 0.4 * streak;
                                r0 += (hc[0] * g - r0) * m; r1 += (hc[1] * g - r1) * m; r2 += (hc[2] * g - r2) * m;
                            }
                        }
                        // (A deep, fixed dark: scaled to the skin, folds inside the mouth facing the light read as copper.)
                        if (anyIn) { const ins = (I0 * w0 + I1 * w1 + I2 * w2) * 0.97; if (ins > 0) { r0 += (DK0 - r0) * ins; r1 += (DK1 - r1) * ins; r2 += (DK2 - r2) * ins; } }
                        if (anyCav) { const cv = K0 * w0 + K1 * w1 + K2 * w2; if (cv > 0) { const k2 = 1 - 0.5 * cv; r0 *= k2; r1 *= k2; r2 *= k2; } }
                        if (anyUnder) { const u2 = U0 * w0 + U1 * w1 + U2 * w2; if (u2 > 0) { const m = u2 * 0.85; r0 += (hc[0] * 0.62 - r0) * m; r1 += (hc[1] * 0.62 - r1) * m; r2 += (hc[2] * 0.62 - r2) * m; } }
                        const ob = o * 4;
                        img[ob] = r0 <= 0 ? 0 : r0 >= 1 ? 255 : Math.round(r0 * 255); img[ob + 1] = r1 <= 0 ? 0 : r1 >= 1 ? 255 : Math.round(r1 * 255); img[ob + 2] = r2 <= 0 ? 0 : r2 >= 1 ? 255 : Math.round(r2 * 255); img[ob + 3] = 255;
                    }
                }
        if (TM) TM('paint pixels');
                // Past the layout's edges, its neighbours' color (so no seam shows where the picture is sampled).
                // (Grown out from the painted edge only, four steps: four passes over every pixel took 50 ms.)
                { let front = []; for (let o = 0; o < W * Hh; o++) { if (done[o]) continue; const xx = o % W, yy = (o / W) | 0; if ((xx > 0 && done[o - 1]) || (xx < W - 1 && done[o + 1]) || (yy > 0 && done[o - W]) || (yy < Hh - 1 && done[o + W])) front.push(o); }
                  for (let pass = 0; pass < 4 && front.length; pass++) {
                      const add = [];
                      for (const o of front) { if (done[o]) continue; const xx = o % W, yy = (o / W) | 0; const from = xx > 0 && done[o - 1] ? o - 1 : xx < W - 1 && done[o + 1] ? o + 1 : yy > 0 && done[o - W] ? o - W : yy < Hh - 1 && done[o + W] ? o + W : -1; if (from >= 0) add.push(o, from); }
                      const next = [];
                      for (let k = 0; k < add.length; k += 2) { const o = add[k]; img.copyWithin(o * 4, add[k + 1] * 4, add[k + 1] * 4 + 4); done[o] = 2; }
                      for (let k = 0; k < add.length; k += 2) { const o = add[k], xx = o % W, yy = (o / W) | 0; if (xx > 0 && !done[o - 1]) next.push(o - 1); if (xx < W - 1 && !done[o + 1]) next.push(o + 1); if (yy > 0 && !done[o - W]) next.push(o - W); if (yy < Hh - 1 && !done[o + W]) next.push(o + W); }
                      front = next;
                  } }
                textures['head.png'] = { width: W, height: Hh, data: img, name: 'head.png' };
                // The head drawn with its own layout: a point on a seam of the picture once for each side of it (and which
                // lip each point belongs to, `data.lipSide`, for the expressions).
        if (TM) TM('pad + texture');
                // The mouth's inside in front of the teeth is left out: the scan's mouth has folds there, where a mouth has
                // none, and they stood in front of the teeth as it opened.
                let teethFront = -Infinity;
                for (const part of parts) if (part.name === 'Teeth' && part.positions) { const T = part.positions; for (let i = 0; i < T.length; i += 3) if (Math.abs(T[i] - origin[0]) < 0.012) teethFront = Math.max(teethFront, T[i + 2]); }
                // (Only what is hidden while the mouth is shut: left out where seen, a fleck of tooth showed through the lips.)
                const beforeTeeth = v => INSIDE[v] > 0.6 && BEH[v] > 0.001 && pos[v * 3 + 2] > teethFront - 0.003;
                const corner = new Map(), cP = [], cN = [], cU = [], cJ = [], cW = [], cI = [], cS = [];
                for (let t = 0; t < index.length; t += 3) {
                    // (All three corners: by two, triangles where the closed lips meet went, and tooth tips showed through.)
                    if (Number.isFinite(teethFront) && beforeTeeth(index[t]) && beforeTeeth(index[t + 1]) && beforeTeeth(index[t + 2])) continue;
                    if ([index[t], index[t + 1], index[t + 2]].every(v => pos[v * 3 + 1] < origin[1] - (1.42 - lift) * E)) continue;
                    if (st.neckMiss && (st.neckMiss[index[t]] || st.neckMiss[index[t + 1]] || st.neckMiss[index[t + 2]])) continue;   // (below where the necks cross, inside the body's: its ragged edge stuck out at the sides)
                    for (let j = 0; j < 3; j++) {
                        const v = index[t + j], c = UI[t + j], key = v * 65536 + c;
                        let at = corner.get(key);
                        if (at === undefined) { at = cP.length / 3; corner.set(key, at); cS.push(data.lipSide ? data.lipSide[v] || 0 : 0); cP.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); { // (Inside the mouth lit as facing into the head: a fold there facing the light shone copper through any paint.)
                            const ins = INSIDE[v]; if (ins > 0) { const inw = [origin[0] - pos[v * 3], origin[1] - 0.55 * E - pos[v * 3 + 1], origin[2] - 0.6 * E - pos[v * 3 + 2]], il = Math.hypot(...inw) || 1; const m = [0, 1, 2].map(k => N[v * 3 + k] * (1 - ins) + inw[k] / il * ins * 1.5), ml = Math.hypot(...m) || 1; cN.push(m[0] / ml, m[1] / ml, m[2] / ml); } else cN.push(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]); } cU.push(UVd[c * 2], 1 - UVd[c * 2 + 1]); for (let k = 0; k < 4; k++) { cJ.push(joints[v * 4 + k]); cW.push(weights[v * 4 + k]); } }
                        cI.push(at);
                    }
                }
                Object.assign(swap, { positions: Float32Array.from(cP), normals: Float32Array.from(cN), uvs: Float32Array.from(cU), joints: Uint8Array.from(cJ), weights: Float32Array.from(cW), index: Uint32Array.from(cI), texture: 'head.png', colors: undefined, keepColors: false });
                // Expressions, talking and blinking (RRCharacterExpressions): `followMap`.
                swap.interpolation = followMap(swap.positions, data.lipSide ? cS : null); swap.followSkin = true;
                // The mouth's lining moves with its own lip: each point inside the mouth (the lips' cut through it too)
                // follows what the nearest point of its lip's cut at the front follows, more so further in. (By the
                // MakeHuman points nearest it, its mouth's lining shaped otherwise, the cut inside the lower lip spiked up
                // between the lower teeth as the mouth opened.)
                if (data.lipSide && mouth) {
                    const m = cP.length / 3, dataOf = new Int32Array(m);
                    for (const [k, at] of corner) dataOf[at] = Math.floor(k / 65536);
                    const edge = [[], []];
                    for (let i = 0; i < m; i++) if (cS[i] && INSIDE[dataOf[i]] < 0.05) edge[cS[i] > 0 ? 0 : 1].push(i);
                    const Fm = swap.interpolation, offs = [0], vs = [], ws = [];
                    for (let i = 0; i < m; i++) {
                        const own = []; for (let j = Fm.offsets[i]; j < Fm.offsets[i + 1]; j++) own.push([Fm.vertices[j], Fm.weights[j]]);
                        const t = smooth(0.05, 0.4, INSIDE[dataOf[i]]);
                        let out = own;
                        if (t > 0) {
                            const dx = cP[i * 3] - origin[0], side = cS[i] ? (cS[i] > 0 ? 0 : 1) : cP[i * 3 + 1] >= mouth.y0 + mouth.c * dx * dx ? 0 : 1;
                            let best = -1, bd = Infinity;
                            for (const e of edge[side]) { const d = (cP[e * 3] - cP[i * 3]) ** 2 + (cP[e * 3 + 1] - cP[i * 3 + 1]) ** 2 + (cP[e * 3 + 2] - cP[i * 3 + 2]) ** 2; if (d < bd) { bd = d; best = e; } }
                            if (best >= 0) { out = own.map(([v, w]) => [v, w * (1 - t)]); for (let j = Fm.offsets[best]; j < Fm.offsets[best + 1]; j++) out.push([Fm.vertices[j], Fm.weights[j] * t]); }
                        }
                        for (const [v, w] of out) { vs.push(v); ws.push(w); }
                        offs.push(vs.length);
                    }
                    swap.interpolation = { offsets: Uint32Array.from(offs), vertices: Int32Array.from(vs), weights: Float32Array.from(ws) };
                }
                // Under a garment that hides the skin (a closed helmet, a mask), this head's skin there too: a triangle whose
                // corners follow only hidden MakeHuman points is left out (the whole head was drawn inside a power
                // helmet), and the painted eyes when all of theirs are.
                if (st.hidden && st.hidden.size) {
                    const goneBy = Fm => { const g = new Uint8Array(Fm.offsets.length - 1); for (let i = 0; i < g.length; i++) { let all = Fm.offsets[i + 1] > Fm.offsets[i]; for (let j = Fm.offsets[i]; j < Fm.offsets[i + 1] && all; j++) if (!st.hidden.has(Fm.vertices[j])) all = false; g[i] = all ? 1 : 0; } return g; };
                    const g = goneBy(swap.interpolation), J = swap.index, kept = [];
                    for (let t = 0; t < J.length; t += 3) if (!(g[J[t]] && g[J[t + 1]] && g[J[t + 2]])) kept.push(J[t], J[t + 1], J[t + 2]);
                    if (kept.length < J.length) swap.index = Uint32Array.from(kept);
                    const eyesPart = parts[1];
                    if (eyesPart && eyesPart.stillEyes && eyesPart.positions && goneBy(followMap(eyesPart.positions)).every(x => x)) parts[1] = Object.assign({}, eyesPart, { index: new Uint32Array(0) });
                }
                if (typeof process !== 'undefined' && process.env && process.env.RR_EYE_DEBUG) { const ids = new Int32Array(cP.length / 3); for (const [k, at] of corner) ids[at] = Math.floor(k / 65536); swap._dataIds = ids; swap._sides = cS; }
            } else {
                const pic = lipsOn(tone); textures[pic.name] = pic;
                swap.uvs = UV; swap.texture = pic.name;
            }
        }
        if (TM) TM('draw arrays + follow');
        // Over the skin, never under it: a worn point at least `least` proud of this head (the tangent plane at its
        // nearest point).
        const proud = (P, i, least) => { const h = nearestHead(P[i], P[i + 1], P[i + 2]); if (h < 0) return false;
            const nx = N[h * 3], ny = N[h * 3 + 1], nz = N[h * 3 + 2], d = (P[i] - pos[h * 3]) * nx + (P[i + 1] - pos[h * 3 + 1]) * ny + (P[i + 2] - pos[h * 3 + 2]) * nz;
            if (d >= least) return false; P[i] += nx * (least - d); P[i + 1] += ny * (least - d); P[i + 2] += nz * (least - d); return true; };
        // The ears' outer faces seen from the side: per 2 mm square (and its neighbours), how far out the ear reaches.
        const EC = 0.002, earKey = (sd, y, z) => (sd > 0 ? 1 : 2) * 1e10 + Math.floor(y / EC) * 100003 + Math.floor(z / EC);
        let earOut = null;
        if (data.ears && data.ears.length) {
            earOut = new Map();
            for (const v of data.ears) { const dx = pos[v * 3] - origin[0], sd = Math.sign(dx);
                for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = earKey(sd, pos[v * 3 + 1] + a * EC, pos[v * 3 + 2] + b * EC), o = earOut.get(k); if (o === undefined || Math.abs(dx) > o) earOut.set(k, Math.abs(dx)); } }
        }
        for (let k = 2; k < parts.length; k++) {
            let part = parts[k]; if (!part.positions || part.headSwap) continue;   // (this head's own parts are made on it already)
            // Grown on this head by the hair builder (its stand-in, `standIn`): nothing to carry. Its links to this head's
            // points (for expressions and posing, which know MakeHuman's points) go to the body's nearest point.
            if (part.grownOnHead) {
                // (Brows and lashes follow the skin as the head does: by a single nearest point each they drifted off it
                // as the face moved.)
                if ((part.name === 'Brows' || part.name === 'Lashes') && part.positions) { parts[k] = part = Object.assign({}, part, { interpolation: followMap(part.positions), followSkin: true }); }
                // Over the ears, never through them: a hair point within an ear's outline seen from the side, between the
                // ear's outer face and 25 mm inside it, goes out to 2 mm over that face (locks laid for MakeHuman's flatter
                // ears passed through these).
                if (earOut && part.name !== 'Lashes' && part.name !== 'Brows' && part.positions) {
                    const P = Float32Array.from(part.positions); let pushed = 0;
                    for (let i = 0; i < P.length; i += 3) {
                        const dx = P[i] - origin[0], o = earOut.get(earKey(Math.sign(dx), P[i + 1], P[i + 2]));
                        if (o === undefined) continue;
                        const ax = Math.abs(dx);
                        if (ax < o + 0.002 && ax > o - 0.025) { P[i] = origin[0] + Math.sign(dx) * (o + 0.002); pushed++; }
                    }
                    if (pushed) parts[k] = part = Object.assign({}, part, { positions: P });
                }
                if (part.source && st.stand) { const NM = st.stand.NM, s2 = Int32Array.from(part.source); for (let i = 0; i < s2.length; i++) if (s2[i] >= NM) s2[i] = Math.max(0, st.bind.near[s2[i] - NM]); parts[k] = Object.assign({}, part, { source: s2 }); }
                continue;
            }
            const P = Float32Array.from(part.positions); let moved = 0;
            for (let i = 0; i < P.length; i += 3) {
                // (Only above the chin, fading out down the upper neck: below it the neck is the body's own, and carried,
                // a cape's print and lining near the shoulders moved apart and lost their shared cloth bindings.)
                const y = P[i + 1]; if (y < origin[1] - 1.2 * E) continue;
                const fade = smooth(origin[1] - 1.2 * E, origin[1] - 1.0 * E, y), q = carry(P[i], y, P[i + 2]); if (!q) continue;
                P[i] += (q[0] - P[i]) * fade; P[i + 1] += (q[1] - y) * fade; P[i + 2] += (q[2] - P[i + 2]) * fade; moved++;
            }
            // (The brows' and the facial hair's coarse cards span the skin between their points, which curves more on
            // this head: 0.7 mm.)
            const least = part.name === 'Brows' || part.name === 'Facial hair' || part.name === 'Facial hair soft' ? 0.0007 : 0;
            if (least) for (let i = 0; i < P.length; i += 3) if (P[i + 1] > cutY && proud(P, i, least)) moved++;
            if (typeof process !== 'undefined' && process.env && process.env.RR_EYE_DEBUG && /Facial/.test(part.name)) {
                const rng = A => { let lo = Infinity, hi = -Infinity, zl = Infinity, zh = -Infinity; for (let i = 0; i < A.length; i += 3) { lo = Math.min(lo, A[i + 1]); hi = Math.max(hi, A[i + 1]); zl = Math.min(zl, A[i + 2]); zh = Math.max(zh, A[i + 2]); } return 'y ' + ((lo - origin[1]) / E).toFixed(3) + '..' + ((hi - origin[1]) / E).toFixed(3) + ' z ' + ((zl - origin[2]) / E).toFixed(3) + '..' + ((zh - origin[2]) / E).toFixed(3); };
                console.log(part.name, 'before', rng(part.positions), 'after', rng(P));
            }
            if (moved) parts[k] = Object.assign({}, part, { positions: P });
        }
        if (TM) TM('carry parts');
        parts.splice(2, 0, swap);
        return true;
    }

    /** Both halves at once (no lashes from the head's own lids). */
    function apply(pack, built, r, parts, Body, data) { return finish(prepare(pack, built, r, Body, data), parts); }

    /**
     * The head's data (data/head-swap.json, made by build-scripts/head-swap/make_head_swap.py), kept on the pack: read
     * from disk where there is one (the editor, its build worker, Node), else as `preload` left it; null without it.
     */
    function dataFor(pack) {
        if (pack && pack.headSwap !== undefined) return pack.headSwap;
        let data = null;
        try {
            if (typeof require === 'function') {
                // (Beside this file; in the editor's page, which has no __dirname, the body's data folder.)
                const fs = require('fs'), path = require('path'), Body = root.RRHumanBody;
                const folder = typeof __dirname === 'string' && fs.existsSync(path.join(__dirname, 'data', 'head-swap.json')) ? path.join(__dirname, 'data') : Body && Body.dataFolder ? Body.dataFolder() : null;
                if (folder) data = JSON.parse(fs.readFileSync(path.join(folder, 'head-swap.json'), 'utf8'));
            }
        } catch (_) { data = null; }
        if (pack) pack.headSwap = data;
        return data;
    }
    /** The head's data fetched ahead for the browser (RRHumanBody.prepareAuthoring). */
    async function preload(pack, dir) {
        if (pack.headSwap !== undefined) return pack.headSwap;
        try { const response = await fetch(dir + '/head-swap.json'); pack.headSwap = response.ok ? await response.json() : null; }
        catch (_) { pack.headSwap = null; }
        return pack.headSwap;
    }

    const api = { apply, prepare, finish, active, dataFor, preload };
    root.RRCharacterHeadSwap = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
