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
    /** The point of triangle abc nearest p (Ericson, Real-Time Collision Detection 5.1.5). */
    function closestOnTri(p, a, b, c) {
        const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        const at = (u, f, v, g) => [u[0] + f * v[0] + (g ? g[0] : 0), u[1] + f * v[1] + (g ? g[1] : 0), u[2] + f * v[2] + (g ? g[2] : 0)];
        const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap); if (d1 <= 0 && d2 <= 0) return a;
        const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return b;
        const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(a, d1 / (d1 - d3), ab);
        const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return c;
        const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(a, d2 / (d2 - d6), ac);
        const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return at(b, (d4 - d3) / ((d4 - d3) + (d5 - d6)), sub(c, b));
        const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; return at(a, v, ab, [ac[0] * w, ac[1] * w, ac[2] * w]);
    }

    /**
     * The head's neck thickened as MakeHuman's neck is by this build: each of its points tied to its nearest place on the
     * hidden neck and head of the same character at middling weight and muscle (a triangle and the place in it), and moved
     * as that place moves from there to this character, as far as the place is neck and not head (MakeHuman's own head
     * weight there); the face's own move (`faceMove`, by the head's skin) for the rest. So the scan's neck keeps its shape
     * and grows as the body's does, fading into the skull with no edge. (On the scan's slim neck a heavy or muscular body's
     * shoulders stood round it in a shelf; pulled onto the body's neck itself, the points piled into creases, and where the
     * pull began under the skull it showed as a line.)
     */
    function neckOnBody(pack, F, X, SP, fN, pos0, pos, n, origin, E, index) {
        const seam = neckSeam(pack, F), BI = pack.body.index, src = pack.body.source, cell = 0.01, grid = new Map(), key = (x, y, z) => x + ',' + y + ',' + z;
        const Q = v => [0, 1, 2].map(k => origin[k] + (SP[v * 3 + k] - fN.o[k]) / fN.E * E);
        const tris = [];
        for (let t = 0; t < BI.length; t += 3) {
            const a = src[BI[t]], b = src[BI[t + 1]], c = src[BI[t + 2]];
            if (!(seam.removed[a] || seam.removed[b] || seam.removed[c])) continue;
            const A = Q(a), B = Q(b), C = Q(c); if ((A[1] + B[1] + C[1]) / 3 > origin[1] - 0.3 * E) continue;
            const id = tris.length; tris.push([a, b, c, A, B, C]);
            const lo = [0, 1, 2].map(k => Math.floor(Math.min(A[k], B[k], C[k]) / cell)), hi = [0, 1, 2].map(k => Math.floor(Math.max(A[k], B[k], C[k]) / cell));
            for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = key(x, y, z); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(id); }
        }
        if (!tris.length) return;
        const ease = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const g = smooth(0.4, 0.7, (origin[1] - pos0[i * 3 + 1]) / E); if (g <= 0) continue;
            const q = [pos0[i * 3], pos0[i * 3 + 1], pos0[i * 3 + 2]], c0 = q.map(v => Math.floor(v / cell));
            let best = -1, bp = null, bd = Infinity;
            for (let r = 1; r <= 6 && best < 0; r++) for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) { const l = grid.get(key(c0[0] + x, c0[1] + y, c0[2] + z)); if (!l) continue;
                for (const id of l) { const T = tris[id], p = closestOnTri(q, T[3], T[4], T[5]), d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (d < bd) { bd = d; best = id; bp = p; } } }
            if (best < 0) continue;
            const [a, b, c, A, B, C] = tris[best], v0 = [0, 1, 2].map(k => B[k] - A[k]), v1 = [0, 1, 2].map(k => C[k] - A[k]), v2 = [0, 1, 2].map(k => bp[k] - A[k]);
            const d00 = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2], d01 = v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2], d11 = v1[0] * v1[0] + v1[1] * v1[1] + v1[2] * v1[2];
            const d20 = v2[0] * v0[0] + v2[1] * v0[1] + v2[2] * v0[2], d21 = v2[0] * v1[0] + v2[1] * v1[1] + v2[2] * v1[2], den = d00 * d11 - d01 * d01 || 1e-12;
            const wb = (d11 * d20 - d01 * d21) / den, wc = (d00 * d21 - d01 * d20) / den, wa = 1 - wb - wc, W3 = [wa, wb, wc], V3 = [a, b, c], P3 = [A, B, C];
            // How far the place is neck (MakeHuman's head weight there, 0.3 and over all head, as `faceMove` takes it).
            let head = 0; for (let m = 0; m < 3; m++) head += F.w[V3[m]] * W3[m];
            // (Handed over from the face's move to the neck's over head weights from 0.02 to 0.6: over 0.05 to 0.3, under a heavy
            // jaw the two met in a narrow band and the double chin showed a ridge along the jaw.)
            const h = g * (1 - smooth(0.02, 0.6, head)); if (h <= 0) continue;
            const move = [0, 0, 0]; for (let m = 0; m < 3; m++) for (let k = 0; k < 3; k++) move[k] += (X[V3[m] * 3 + k] - P3[m][k]) * W3[m];
            // In place of the face's move, which reached the neck only by the head's skin nearest it.
            for (let k = 0; k < 3; k++) { const face = pos[i * 3 + k] - pos0[i * 3 + k]; pos[i * 3 + k] = pos0[i * 3 + k] + face * (1 - h) + move[k] * h; }
            ease[i] = Math.min(1, h + 2 * h * (1 - h));   // (most where the two moves meet)
        }
        // Then evened where it moved (eight rounds, each a step in and a step back out), the scan's seam points as one.
        const rep = new Int32Array(n), at = new Map();
        for (let i = 0; i < n; i++) { const k = pos0[i * 3].toFixed(6) + ',' + pos0[i * 3 + 1].toFixed(6) + ',' + pos0[i * 3 + 2].toFixed(6); const o = at.get(k); rep[i] = o === undefined ? (at.set(k, i), i) : o; }
        const nb = Array.from({ length: n }, () => new Set());
        for (let t = 0; t < index.length; t += 3) for (let j = 0; j < 3; j++) { const a = rep[index[t + j]]; nb[a].add(rep[index[t + (j + 1) % 3]]); nb[a].add(rep[index[t + (j + 2) % 3]]); }
        for (let i = 0; i < n; i++) nb[i].delete(i);
        const step = k => { const nx = Float32Array.from(pos); for (let i = 0; i < n; i++) { const w = ease[i]; if (rep[i] !== i || !(w > 0) || !nb[i].size) continue;
            for (let c = 0; c < 3; c++) { let m = 0; for (const j of nb[i]) m += pos[j * 3 + c]; nx[i * 3 + c] = pos[i * 3 + c] + (m / nb[i].size - pos[i * 3 + c]) * k * w; } } pos.set(nx); };
        for (let round = 0; round < 8; round++) { step(0.5); step(-0.53); }
        for (let i = 0; i < n; i++) if (rep[i] !== i) for (let c = 0; c < 3; c++) pos[i * 3 + c] = pos[rep[i] * 3 + c];
    }

    /**
     * The head's neck below 1.15 eye-to-chin laid on the body's hidden neck as one surface. Both bands, the head's (from that
     * line in its own shape down to its open edge) and the body's (its points `neckSeam` removes, below the same line on the
     * base mesh, down to the ring), are spread flat on one ring (Tutte's way: each inner point the mean of its neighbours,
     * the edge on a circle of 2 by where it lies on the ring, the top line on a circle of 1 by its angle round the neck),
     * and each of the head's points goes to the body's at its place there, so the band is the body's own neck, meeting
     * the body's shoulders as MakeHuman's does. Near the top line it keeps its own offset from there, fading out by the
     * ring. Returns, per head point in the band, its new place, the body's triangle and weights there and how far it
     * is the body's own (`f`, 0 at the top line, 1 at the ring), or null when either band is not a ring. (Dragged down to the ring with the moves evened round
     * the neck, the band folded where the ring runs out over the shoulders and back, and on a muscular body the shoulders
     * stood beside it in a ledge.)
     */
    function crossBand(pack, seam, S, pos, n, index, HP, edge, placeRaw, ringSeq, angOf, dir) {
        // The band's top line, eye-to-chin under the eyes, by how far front or back of the neck's middle (in eye-to-chin): 1.0 at
        // the back, 1.15 at the front. (At 1.15 all round, the back of a muscular neck turned into the shoulders in a crease;
        // at 1.05 all round, the top line ran just under the jaw in front and showed there in a jagged line.)
        const topAt = dz => 1.0 + 0.15 * smooth(-0.3, 0.3, dz);
        const B = pack.positions, BI = pack.body.index, src = pack.body.source, L = ringSeq.length, TAU = 2 * Math.PI;
        const wrap = d => { while (d > Math.PI) d -= TAU; while (d <= -Math.PI) d += TAU; return d; };
        const dist = (a, b) => Math.hypot(S[a * 3] - S[b * 3], S[a * 3 + 1] - S[b * 3 + 1], S[a * 3 + 2] - S[b * 3 + 2]);
        // The ring by length along it, and from an angle round the neck to that.
        const cum = [0]; for (let k = 0; k < L; k++) cum.push(cum[k] + dist(ringSeq[k], ringSeq[(k + 1) % L]));
        const total = cum[L] || 1, sRing = new Map(); ringSeq.forEach((v, k) => sRing.set(v, cum[k] / total));
        const angV = v => angOf(S[v * 3], S[v * 3 + 2]), A0 = angV(ringSeq[0]), phi = [0];
        for (let k = 1, prev = A0, acc = 0; k <= L; k++) { const a = angV(ringSeq[k % L]); acc += wrap(a - prev) * dir; prev = a; phi.push(Math.max(phi[k - 1], acc / TAU)); }
        const sOfAng = ang => { let f = (wrap(ang - A0) * dir) / TAU; if (f < 0) f += 1; f *= phi[L];
            let k = 0; while (k < L - 1 && phi[k + 1] <= f) k++; const span = phi[k + 1] - phi[k]; return (cum[k] + (cum[k + 1] - cum[k]) * (span > 1e-9 ? (f - phi[k]) / span : 0)) / total; };
        // A band spread flat: `tris` its triangles (point ids), `outer`/`inner` its two edges' points with their s.
        // (Mean value weights, Floater's: each neighbour by the angles at the point and the distance, so the flat ring keeps
        // the band's proportions. By its neighbours counted alike, the head's points crowded where the band is narrow and
        // spread thin over a muscular body's shoulders, and the head's skin there showed in facets.)
        const flatten = (tris, outerS, innerS, start, X) => {
            const wt = new Map(), wk = (a, b) => a + ',' + b, P = v => X(v);
            for (const [a, b, c] of tris) for (const [o, u, v] of [[a, b, c], [b, c, a], [c, a, b]]) {
                const po = P(o), pu = P(u), pv = P(v), du = [0, 1, 2].map(k => pu[k] - po[k]), dv = [0, 1, 2].map(k => pv[k] - po[k]), lu = Math.hypot(...du) || 1e-9, lv = Math.hypot(...dv) || 1e-9;
                const ang = Math.acos(Math.max(-1, Math.min(1, (du[0] * dv[0] + du[1] * dv[1] + du[2] * dv[2]) / (lu * lv)))), t = Math.tan(ang / 2);
                wt.set(wk(o, u), (wt.get(wk(o, u)) || 0) + t / lu); wt.set(wk(o, v), (wt.get(wk(o, v)) || 0) + t / lv); }
            const nb = new Map(), add = (a, b) => { let l = nb.get(a); if (!l) nb.set(a, l = new Set()); l.add(b); };
            const ec = new Map(), ek = (a, b) => a < b ? a + ',' + b : b + ',' + a;
            for (const [a, b, c] of tris) for (const [x, y] of [[a, b], [b, c], [c, a]]) { add(x, y); add(y, x); ec.set(ek(x, y), (ec.get(ek(x, y)) || 0) + 1); }
            const rim = new Set(); for (const [k, c] of ec) if (c === 1) for (const v of k.split(',').map(Number)) rim.add(v);
            for (const v of rim) if (!outerS.has(v) && !innerS.has(v)) return null;   // an edge of a third kind: not a ring
            const uv = new Map();
            for (const v of nb.keys()) {
                if (outerS.has(v)) { const a = outerS.get(v) * TAU; uv.set(v, [2 * Math.cos(a), 2 * Math.sin(a)]); }
                else if (innerS.has(v)) { const a = innerS.get(v) * TAU; uv.set(v, [Math.cos(a), Math.sin(a)]); }
                else { const a = start(v) * TAU; uv.set(v, [1.5 * Math.cos(a), 1.5 * Math.sin(a)]); }
            }
            const free = [...nb.keys()].filter(v => !outerS.has(v) && !innerS.has(v)), lists = new Map(free.map(v => [v, [...nb.get(v)].map(w => [w, wt.get(wk(v, w)) || 1e-6])]));
            for (let it = 0; it < 1500; it++) { let moved = 0;
                for (const v of free) { const l = lists.get(v), p = uv.get(v); let x = 0, y = 0, sw = 0; for (const [w, c] of l) { const q = uv.get(w); x += q[0] * c; y += q[1] * c; sw += c; } x /= sw; y /= sw;
                    const nx = p[0] + (x - p[0]) * 1.7, ny = p[1] + (y - p[1]) * 1.7; moved = Math.max(moved, Math.abs(nx - p[0]) + Math.abs(ny - p[1])); p[0] = nx; p[1] = ny; }
                if (moved < 1e-6) break; }
            return uv;
        };
        // The body's band.
        let bz = 0, bc = 0; for (const v of ringSeq) { bz += B[v * 3 + 2]; bc++; } bz /= bc || 1;
        const inBody = v => seam.removed[v] && B[v * 3 + 1] < seam.o[1] - topAt((B[v * 3 + 2] - bz) / seam.E) * seam.E;
        const bodyTris = [], seen = new Set();
        for (let t = 0; t < BI.length; t += 3) { const tri = [src[BI[t]], src[BI[t + 1]], src[BI[t + 2]]];
            if (!tri.every(v => inBody(v) || seam.ring[v]) || !tri.some(inBody)) continue;
            const key = [...tri].sort((a, b) => a - b).join(); if (seen.has(key)) continue; seen.add(key); bodyTris.push(tri); }
        const bodyOuter = new Map(), bodyInner = new Map();
        for (const tri of bodyTris) for (const v of tri) { if (seam.ring[v]) { if (sRing.has(v)) bodyOuter.set(v, sRing.get(v)); } }
        { const ec = new Map(), ek = (a, b) => a < b ? a + ',' + b : b + ',' + a; for (const [a, b, c] of bodyTris) for (const [x, y] of [[a, b], [b, c], [c, a]]) ec.set(ek(x, y), (ec.get(ek(x, y)) || 0) + 1);
          for (const [k, c] of ec) if (c === 1) for (const v of k.split(',').map(Number)) if (!seam.ring[v]) bodyInner.set(v, sOfAng(angV(v))); }
        const bodyUV = flatten(bodyTris, bodyOuter, bodyInner, v => sOfAng(angV(v)), v => [S[v * 3], S[v * 3 + 1], S[v * 3 + 2]]);
        if (!bodyUV) return null;
        // The head's band, its points at one place taken as one (the scan's seam down the back of the neck).
        const weld = new Int32Array(n), at = new Map();
        for (let i = 0; i < n; i++) { const k = HP[i * 3].toFixed(6) + ',' + HP[i * 3 + 1].toFixed(6) + ',' + HP[i * 3 + 2].toFixed(6); const o = at.get(k); weld[i] = o === undefined ? (at.set(k, i), i) : o; }
        let hz = 0; for (const i of edge) hz += HP[i * 3 + 2]; hz /= edge.length || 1;
        const inHead = i => HP[i * 3 + 1] < -topAt(HP[i * 3 + 2] - hz), headTris = [], hseen = new Set();
        for (let t = 0; t < index.length; t += 3) { const a = index[t], b = index[t + 1], c = index[t + 2]; if (!inHead(a) || !inHead(b) || !inHead(c)) continue;
            const tri = [weld[a], weld[b], weld[c]]; if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue; const key = [...tri].sort((x, y) => x - y).join(); if (hseen.has(key)) continue; hseen.add(key); headTris.push(tri); }
        const headOuter = new Map();
        for (const i of edge) { const p = placeRaw.get(i); if (!p) continue; const sa = sRing.get(p[0]); let sb = sRing.get(p[1]); if (sa === undefined || sb === undefined) continue; if (sb < sa - 0.5) sb += 1; headOuter.set(weld[i], (sa + (sb - sa) * p[2]) % 1); }
        const headInner = new Map();
        { const ec = new Map(), ek = (a, b) => a < b ? a + ',' + b : b + ',' + a; for (const [a, b, c] of headTris) for (const [x, y] of [[a, b], [b, c], [c, a]]) ec.set(ek(x, y), (ec.get(ek(x, y)) || 0) + 1);
          for (const [k, c] of ec) if (c === 1) for (const v of k.split(',').map(Number)) if (!headOuter.has(v)) headInner.set(v, sOfAng(angOf(pos[v * 3], pos[v * 3 + 2]))); }
        const headUV = flatten(headTris, headOuter, headInner, v => sOfAng(angOf(pos[v * 3], pos[v * 3 + 2])), v => [HP[v * 3], HP[v * 3 + 1], HP[v * 3 + 2]]);
        if (!headUV) return null;
        // Each head point's place on the body's band: the body's triangle there (by a grid over the flat ring).
        const cell = 0.08, grid = new Map(), gk = (x, y) => x + ',' + y;
        const T = bodyTris.map(tri => tri.map(v => bodyUV.get(v)));
        T.forEach((q, t) => { const x0 = Math.floor(Math.min(q[0][0], q[1][0], q[2][0]) / cell), x1 = Math.floor(Math.max(q[0][0], q[1][0], q[2][0]) / cell), y0 = Math.floor(Math.min(q[0][1], q[1][1], q[2][1]) / cell), y1 = Math.floor(Math.max(q[0][1], q[1][1], q[2][1]) / cell);
            for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = gk(x, y); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(t); } });
        const bary = (p, q) => { const d = (q[1][1] - q[2][1]) * (q[0][0] - q[2][0]) + (q[2][0] - q[1][0]) * (q[0][1] - q[2][1]) || 1e-12;
            const a = ((q[1][1] - q[2][1]) * (p[0] - q[2][0]) + (q[2][0] - q[1][0]) * (p[1] - q[2][1])) / d, b = ((q[2][1] - q[0][1]) * (p[0] - q[2][0]) + (q[0][0] - q[2][0]) * (p[1] - q[2][1])) / d; return [a, b, 1 - a - b]; };
        const locate = p => { let best = -1, bw = null, bm = -Infinity; const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
            for (let r = 0; r <= 3 && bm < -1e-6; r++) for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) { const l = grid.get(gk(cx + x, cy + y)); if (!l) continue;
                for (const t of l) { const w = bary(p, T[t]), m = Math.min(w[0], w[1], w[2]); if (m > bm) { bm = m; best = t; bw = w; } } }
            if (best < 0) return null; const c = bw.map(x => Math.max(0, x)), sum = c[0] + c[1] + c[2] || 1; return [best, c.map(x => x / sum)]; };
        // The body's surface there curved by its own normals (Phong's tessellation, 3/4 of the way): flat on the body's
        // triangles, few and large down the neck, the head's finer skin showed them as facets in the light.
        const NB = new Map(), want = new Set(); for (const tri of bodyTris) for (const v of tri) want.add(v);
        for (let t = 0; t < BI.length; t += 3) { const a = src[BI[t]], b = src[BI[t + 1]], c = src[BI[t + 2]]; if (!want.has(a) && !want.has(b) && !want.has(c)) continue;
            const u = [0, 1, 2].map(k => S[b * 3 + k] - S[a * 3 + k]), w = [0, 1, 2].map(k => S[c * 3 + k] - S[a * 3 + k]), f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
            for (const v of [a, b, c]) { if (!want.has(v)) continue; const m = NB.get(v) || [0, 0, 0]; for (let k = 0; k < 3; k++) m[k] += f[k]; NB.set(v, m); } }
        for (const [v, m] of NB) { const l = Math.hypot(...m) || 1; NB.set(v, m.map(x => x / l)); }
        const phong = (tri, w) => { const p = [0, 1, 2].map(k => S[tri[0] * 3 + k] * w[0] + S[tri[1] * 3 + k] * w[1] + S[tri[2] * 3 + k] * w[2]), q = [0, 0, 0];
            for (let m = 0; m < 3; m++) { const v = tri[m], nn = NB.get(v) || [0, 0, 0], d = (p[0] - S[v * 3]) * nn[0] + (p[1] - S[v * 3 + 1]) * nn[1] + (p[2] - S[v * 3 + 2]) * nn[2]; for (let k = 0; k < 3; k++) q[k] += (p[k] - d * nn[k]) * w[m]; }
            return p.map((x, k) => x + (q[k] - x) * 0.75); };
        const place = new Map();
        for (const [v, p] of headUV) { const hit = locate(p); if (!hit) return null; const [t, w] = hit, tri = bodyTris[t];
            const nn = [0, 0, 0]; for (let m = 0; m < 3; m++) { const q = NB.get(tri[m]) || [0, 0, 0]; for (let k = 0; k < 3; k++) nn[k] += q[k] * w[m]; } const nl = Math.hypot(...nn) || 1;
            place.set(v, { tri, w, at: phong(tri, w), n: nn.map(x => x / nl), r: Math.hypot(p[0], p[1]) }); }
        // The top line's own offset from there, round the neck by s, fading out toward the ring.
        const tops = [...headInner].map(([v, sv]) => [sv, [0, 1, 2].map(k => pos[v * 3 + k] - place.get(v).at[k])]).sort((a, b) => a[0] - b[0]);
        const offAt = sv => { if (!tops.length) return [0, 0, 0]; let k = tops.findIndex(e => e[0] >= sv); if (k < 0) k = 0; const j = (k + tops.length - 1) % tops.length; let span = tops[k][0] - tops[j][0]; if (span <= 0) span += 1; let e = sv - tops[j][0]; if (e < 0) e += 1; const f = Math.min(1, e / span); return [0, 1, 2].map(c => tops[j][1][c] + (tops[k][1][c] - tops[j][1][c]) * f); };
        const out = new Map();
        for (let i = 0; i < n; i++) { const v = weld[i], pl = place.get(v); if (!pl) continue;
            // (`f`, how far it is the body's own: none at the top line, wholly at the ring; its own offset the other way.)
            const p = headUV.get(v), sv = ((Math.atan2(p[1], p[0]) / TAU) % 1 + 1) % 1, f = smooth(1, 2, pl.r), d = offAt(sv);
            out.set(i, { at: pl.at.map((x, k) => x + d[k] * (1 - f)), tri: pl.tri, w: pl.w, f }); }
        // How much each head point is evened afterwards across the top line (most on it, none 0.12 eye-to-chin above it or
        // 40 % of the way down the band): the neck above it and the body's below meet there at different slopes, and on a
        // lean muscular neck the line showed as a ridge.
        out.ease = new Float32Array(n);
        for (let i = 0; i < n; i++) { const c = out.get(i);
            out.ease[i] = c ? 1 - smooth(0, 0.4, headUV.has(weld[i]) ? Math.hypot(...headUV.get(weld[i])) - 1 : 1) : 1 - smooth(0, 0.12, HP[i * 3 + 1] + topAt(HP[i * 3 + 2] - hz)); }
        out.weld = weld;
        return out;
    }

    /**
     * Where the body ends under this head, the same for every character: MakeHuman's points connected to its head
     * above a level on the neck of its base mesh (1.38 eye-to-chin under the eyes there), `removed`, and the ring of
     * points just under them, `ring`, where the body's skin now ends. Its layout never changes, so neither does this.
     */
    function neckSeam(pack, F, level = 1.38) {
        const key = '_neckSeam' + level; if (pack[key]) return pack[key];
        const B = pack.positions, nv = pack.vertexCount, src = pack.body.source, I = pack.body.index;
        const eyeC = [1, -1].map(side => { const own = F.eyeIds.filter(v => Math.sign(B[v * 3]) === side), c = [0, 0, 0]; for (const v of own) for (let k = 0; k < 3; k++) c[k] += B[v * 3 + k] / own.length; return c; });
        const o = [0, 1, 2].map(k => (eyeC[0][k] + eyeC[1][k]) / 2);
        let chin = Infinity; for (const v of src) if (F.w[v] > 0.3 && Math.abs(B[v * 3]) < 0.012 && B[v * 3 + 2] > o[2]) chin = Math.min(chin, B[v * 3 + 1]);
        const E = o[1] - chin, Y0 = o[1] - level * E;
        const nb = new Map(); for (let t = 0; t < I.length; t += 3) for (let j = 0; j < 3; j++) { const a = src[I[t + j]]; let l = nb.get(a); if (!l) nb.set(a, l = new Set()); l.add(src[I[t + (j + 1) % 3]]); l.add(src[I[t + (j + 2) % 3]]); }
        const removed = new Uint8Array(nv), q = [];
        for (const v of nb.keys()) if (B[v * 3 + 1] > o[1] && Math.abs(B[v * 3] - o[0]) < 0.3 * E) { removed[v] = 1; q.push(v); }
        // (Below the jaw only within 0.52 eye-to-chin to either side of the neck's middle, front and back as they come: the
        // tops of the shoulders rise above that level beside the neck, and taken with it they left pockets the head's edge did not cover, holes by the neck.)
        let cx = 0, cz = 0, cc = 0; for (const v of nb.keys()) if (Math.abs(B[v * 3 + 1] - Y0) < 0.03 * E && Math.abs(B[v * 3] - o[0]) < 0.45 * E) { cx += B[v * 3]; cz += B[v * 3 + 2]; cc++; } cx = cc ? cx / cc : o[0]; cz = cc ? cz / cc : o[2] - 0.4 * E;
        const inNeck = b => B[b * 3 + 1] > o[1] - 1.1 * E || Math.abs(B[b * 3] - cx) < 0.52 * E;
        for (let k = 0; k < q.length; k++) for (const b of nb.get(q[k]) || []) if (!removed[b] && B[b * 3 + 1] > Y0 && inNeck(b)) { removed[b] = 1; q.push(b); }
        // A point above the level with more than half its neighbours taken goes with them. (One stood just outside that
        // width at the back of each side, a tooth in the ring; the head's edge laid on it stood out of the neck as a flake.)
        for (let changed = true; changed;) { changed = false;
            for (const [v, l] of nb) { if (removed[v] || B[v * 3 + 1] <= Y0) continue; let c = 0; for (const b of l) if (removed[b]) c++; if (c * 2 > l.size) { removed[v] = 1; q.push(v); changed = true; } } }
        const ring = new Uint8Array(nv); for (const v of q) for (const b of nb.get(v) || []) if (!removed[b]) ring[b] = 1;
        return (pack[key] = { removed, ring, o, E });
    }

    /**
     * The head as the hair builder (RRCharacterHair) sees it, so hair, brows, lashes and facial hair grow on this head's
     * own skin, fitted to it whatever the sliders made of it: MakeHuman's pack and build with the body below the join
     * and this head's points after MakeHuman's own, its triangles in the body's; the shape targets the builder reads
     * for the ears, the lips and the chin made from this head's (the ears marked in the head's data, the lips found
     * from where they meet, the chin under the mouth); its bone weights; its mouth for the builder's `mouth`.
     */
    function standIn(pack, built, data, S, origin, E, pos, n, bind, lift = 0, F = null) {
        const NM = pack.vertexCount, cutY = origin[1] - (1.36 - lift) * E, src = pack.body.source, I0 = pack.body.index;
        const shaped = new Float32Array(NM * 3 + n * 3); shaped.set(built.shaped); shaped.set(pos, NM * 3);
        const J = new Uint8Array((NM + n) * 4); J.set(pack.skinJoints); J.set(bind.joints, NM * 4);
        const W = new Float32Array((NM + n) * 4); W.set(pack.skinWeights); W.set(bind.weights, NM * 4);
        const seam = neckSeam(pack, F), hid = (a, b, c) => !!(seam.removed[a] || seam.removed[b] || seam.removed[c]);
        const keep = []; for (let t = 0; t < I0.length; t += 3) { const a = src[I0[t]], b = src[I0[t + 1]], c = src[I0[t + 2]]; if (hid(a, b, c)) continue; keep.push(I0[t], I0[t + 1], I0[t + 2]); }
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
        for (let t = 0; t < I0.length; t += 3) { const a = src[I0[t]], b = src[I0[t + 1]], c = src[I0[t + 2]]; if (!(hid(a, b, c))) continue;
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
        // Where the lips meet they stay met: a point at that line moves neither up nor down, more so the nearer it is (over
        // 4 mm), so fuller lips grow away from it (before the moves are eased, and fading out past the corners, so the corners do
        // not crease). (Moved as MakeHuman's lips move, the upper lip's edge rose and the
        // lower's fell, and fuller lips stood apart at rest with the teeth showing between them.)
        if (nwMouth) for (let i = 0; i < n; i++) { const dx = pos[i * 3] - origin[0], u = Math.abs(dx) / nwMouth.half; if (u > 1.5) continue;
            const dy = Math.abs(pos[i * 3 + 1] - (nwMouth.y0 + nwMouth.c * dx * dx)); D[i * 3 + 1] *= smooth(0, 0.004, dy) + (1 - smooth(0, 0.004, dy)) * smooth(1.1, 1.5, u); }
        for (let pass = 0; pass < 4; pass++) { const nx = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const l = nbs[i]; for (let k = 0; k < 3; k++) { let m = D[i * 3 + k]; for (const w of l) m += D[w * 3 + k]; nx[i * 3 + k] = m / (l.length + 1); } } D = nx; }
        // And twenty passes more under the chin (from 0.95 eye-to-chin under the eyes in front, wholly 0.15 lower), each half its own and
        // half its neighbours': there the head's skin nearest each point lies along the throat's middle, and a heavy body's
        // move came out with a crease down the front of the neck.
        // (Up to the jaw's line at the sides and the back, from 0.75 eye-to-chin behind the chin's front: there under a heavy
        // jaw the head's skin nearest the points changes from the jaw's to the neck's, and the move folded the skin under
        // the ear into a ridge along the jaw.)
        { const cw = new Float32Array(n); for (let i = 0; i < n; i++) { const back = 1 - smooth(origin[2] - 0.1 * E, origin[2] + 0.15 * E, pos[i * 3 + 2]), top = 0.95 - 0.2 * back;
            cw[i] = smooth(origin[1] - top * E, origin[1] - (top + 0.15) * E, pos[i * 3 + 1]); }
          for (let pass = 0; pass < 20; pass++) { const nx = Float32Array.from(D); for (let i = 0; i < n; i++) { const a = cw[i], l = nbs[i]; if (a <= 0 || !l.length) continue; for (let k = 0; k < 3; k++) { let m = 0; for (const w of l) m += D[w * 3 + k]; nx[i * 3 + k] = D[i * 3 + k] * (1 - 0.5 * a) + m / l.length * 0.5 * a; } } D = nx; } }
        // (Points at one place, the scan's seams, take one move: each copy evened alone, they parted along the seam in a crease.)
        { const at = new Map(); for (let i = 0; i < n; i++) { const k = pos[i * 3].toFixed(6) + ',' + pos[i * 3 + 1].toFixed(6) + ',' + pos[i * 3 + 2].toFixed(6); let l = at.get(k); if (!l) at.set(k, l = []); l.push(i); }
          for (const l of at.values()) { if (l.length < 2) continue; const m = [0, 0, 0]; for (const i of l) for (let k = 0; k < 3; k++) m[k] += D[i * 3 + k] / l.length; for (const i of l) for (let k = 0; k < 3; k++) D[i * 3 + k] = m[k]; } }
        // And twelve passes more round the mouth's corners (each half its own and half its neighbours'), where the two
        // lips join: there neighbouring points took very different moves, and fuller lips opened the corner in a jagged
        // gash with a tooth showing.
        if (nwMouth) { const cw = new Float32Array(n); for (let i = 0; i < n; i++) { const dx = pos[i * 3] - origin[0], u = Math.abs(dx) / nwMouth.half, dy = Math.abs(pos[i * 3 + 1] - (nwMouth.y0 + nwMouth.c * dx * dx)); cw[i] = smooth(0.8, 1.0, u) * (1 - smooth(1.35, 1.6, u)) * (1 - smooth(0.1 * E, 0.2 * E, dy)); }
            for (let pass = 0; pass < 12; pass++) { const nx = Float32Array.from(D); for (let i = 0; i < n; i++) { const a = cw[i], l = nbs[i]; if (a <= 0 || !l.length) continue; for (let k = 0; k < 3; k++) { let m = 0; for (const w of l) m += D[w * 3 + k]; nx[i * 3 + k] = D[i * 3 + k] * (1 - 0.5 * a) + m / l.length * 0.5 * a; } } D = nx; } }
        // Where the lips touch at rest they stay touching: each point of the upper lip within 2 mm of the lower lip moves
        // as its nearest lower-lip point does, both by their mean (which lip a point is on: which side of the line where
        // they meet it connects to over this head's surface, within 15 mm). (Moved each by its own lip, an East Asian
        // face's thinner lips stood apart at rest with the teeth showing.)
        // And fifteen passes more along the line where the lips meet (within 6 mm of it, across the mouth's width), each
        // half its own and half its neighbours': a people's fuller lips (a Sub-Saharan African face's) took moves that
        // differed point to point there, and the line came out jagged, folds at the corners and the mouth a little open.
        if (nwMouth) { const lw = new Float32Array(n); for (let i = 0; i < n; i++) { const dx = pos[i * 3] - origin[0], u = Math.abs(dx) / nwMouth.half; if (u > 1.4) continue;
                lw[i] = (1 - smooth(0.003, 0.006, Math.abs(pos[i * 3 + 1] - (nwMouth.y0 + nwMouth.c * dx * dx)))) * (1 - smooth(1.15, 1.4, u)); }
            for (let pass = 0; pass < 15; pass++) { const nx = Float32Array.from(D); for (let i = 0; i < n; i++) { const a = lw[i], l = nbs[i]; if (a <= 0 || !l.length) continue; for (let k = 0; k < 3; k++) { let m = 0; for (const w of l) m += D[w * 3 + k]; nx[i * 3 + k] = D[i * 3 + k] * (1 - 0.5 * a) + m / l.length * 0.5 * a; } } D = nx; } }
        if (data.lipSide) {
            const side = new Int8Array(n), nb = Array.from({ length: n }, () => []);
            for (let t = 0; t < data.index.length; t += 3) for (let j = 0; j < 3; j++) { const a = data.index[t + j], b = data.index[t + (j + 1) % 3]; nb[a].push(b); nb[b].push(a); }
            for (const sd of [1, -1]) { const seen = new Map(), q = []; for (let i = 0; i < n; i++) if (data.lipSide[i] === sd) { seen.set(i, i); q.push(i); }
                for (let k = 0; k < q.length; k++) { const a = q[k], o = seen.get(a); for (const b of nb[a]) { if (seen.has(b) || (data.lipSide[b] && data.lipSide[b] !== sd)) continue; if (Math.hypot(pos[b * 3] - pos[o * 3], pos[b * 3 + 1] - pos[o * 3 + 1], pos[b * 3 + 2] - pos[o * 3 + 2]) > 0.015) continue; seen.set(b, o); q.push(b); } }
                for (const i of seen.keys()) side[i] = side[i] && side[i] !== sd ? 2 : sd; }
            const lows = []; for (let i = 0; i < n; i++) if (side[i] === -1) lows.push(i);
            for (let i = 0; i < n; i++) { if (side[i] !== 1) continue; let best = -1, bd = 0.002 * 0.002;
                for (const j of lows) { const d = (pos[i * 3] - pos[j * 3]) ** 2 + (pos[i * 3 + 1] - pos[j * 3 + 1]) ** 2 + (pos[i * 3 + 2] - pos[j * 3 + 2]) ** 2; if (d < bd) { bd = d; best = j; } }
                if (best >= 0) for (let k = 0; k < 3; k++) { const m = (D[i * 3 + k] + D[best * 3 + k]) / 2; D[i * 3 + k] = m; D[best * 3 + k] = m; } }
        }
        // Points at one place (the copies along the line where the lips meet, one each lip's) move as one, by their mean:
        // each by its own lip, fuller lips (a people's, the lip sliders) parted at rest, a jagged slit with the teeth in it.
        { const at = new Map(); for (let i = 0; i < n; i++) { const k = pos[i * 3].toFixed(5) + ',' + pos[i * 3 + 1].toFixed(5) + ',' + pos[i * 3 + 2].toFixed(5); const l = at.get(k); if (l) l.push(i); else at.set(k, [i]); }
            for (const l of at.values()) if (l.length > 1) for (let k = 0; k < 3; k++) { let m = 0; for (const i of l) m += D[i * 3 + k]; m /= l.length; for (const i of l) D[i * 3 + k] = m; } }
        let most = 0; for (let i = 0; i < n * 3; i++) { pos[i] += D[i]; most = Math.max(most, Math.abs(D[i])); }
        return most;
    }

    /** The lips closed at rest (`prepare`): see there. `pos` changed in place. */
    function closeLips(pos, n, data, origin, E) {
        const T = landmarkTools(origin, E), at = i => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], nw = T.profile(n, at);
        const mouth = nw ? T.findMouth(nw[0], at, eachHeadEdge(data.index)) : null; if (!mouth) return;
        const I = data.index, C = 0.002, cells = new Map();
        for (let t = 0; t < I.length; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
            if (Math.min(pos[a + 1], pos[b + 1], pos[c + 1]) > mouth.y0 + 0.12 * E || Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) < mouth.y0 - 0.15 * E) continue;
            const x0 = Math.floor(Math.min(pos[a], pos[b], pos[c]) / C), x1 = Math.floor(Math.max(pos[a], pos[b], pos[c]) / C), y0 = Math.floor(Math.min(pos[a + 1], pos[b + 1], pos[c + 1]) / C), y1 = Math.floor(Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) / C);
            if (x1 - x0 > 8 || y1 - y0 > 8) continue;
            for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = x * 100003 + y; let l = cells.get(k); if (!l) cells.set(k, l = []); l.push(t); } }
        const depth = (x, y) => { let z = -Infinity; for (const t of cells.get(Math.floor(x / C) * 100003 + Math.floor(y / C)) || []) {
            const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3, den = (pos[b + 1] - pos[c + 1]) * (pos[a] - pos[c]) + (pos[c] - pos[b]) * (pos[a + 1] - pos[c + 1]); if (Math.abs(den) < 1e-14) continue;
            const w0 = ((pos[b + 1] - pos[c + 1]) * (x - pos[c]) + (pos[c] - pos[b]) * (y - pos[c + 1])) / den, w1 = ((pos[c + 1] - pos[a + 1]) * (x - pos[c]) + (pos[a] - pos[c]) * (y - pos[c + 1])) / den, w2 = 1 - w0 - w1;
            if (w0 < 0 || w1 < 0 || w2 < 0) continue; z = Math.max(z, w0 * pos[a + 2] + w1 * pos[b + 2] + w2 * pos[c + 2]); } return z; };
        const down = new Float32Array(n), up = new Float32Array(n), STEP = 0.0002;
        for (let x = origin[0] - mouth.half * 0.95; x <= origin[0] + mouth.half * 0.95; x += 0.001) {
            const ym = mouth.y0 + mouth.c * (x - origin[0]) ** 2; let front = -Infinity; const col = [];
            for (let y = ym - 0.006; y <= ym + 0.006; y += STEP) { const z = depth(x, y); col.push([y, z]); front = Math.max(front, z); }
            let top = null, bot = null; for (let k = 0; k < col.length; k++) { if (front - col[k][1] > 0.006) { if (bot === null) bot = col[Math.max(0, k - 1)][0]; top = col[Math.min(col.length - 1, k + 1)][0]; } }
            if (bot === null) continue; const mid = (top + bot) / 2, g = top - bot;
            for (let i = 0; i < n; i++) { if (Math.abs(pos[i * 3] - x) > 0.0012 || pos[i * 3 + 2] < front - 0.006) continue; const y = pos[i * 3 + 1];
                if (y >= mid && y < top + 0.003) down[i] = Math.max(down[i], (y - mid + 0.0002) * (1 - Math.max(0, y - top) / 0.003));
                else if (y < mid && y > bot - 0.003) up[i] = Math.max(up[i], (mid - y + 0.0002) * (1 - Math.max(0, bot - y) / 0.003)); }
        }
        for (let i = 0; i < n; i++) pos[i * 3 + 1] += up[i] - down[i];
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
        let neckRef = null, faceRef = SB;
        if (data.eyeIndex && (peopleOn || ageOn || buildOn)) {
            const rN = Object.assign({}, rB, { ancestry: Object.assign({}, NEUTRAL, { people: '' }), age: 25, weight: 0.5, muscle: 0.5 });
            const SP = Body.build(pack, rN).shaped, fN = frameOf(SP);
            // (The face's moves found by its place on that neutral body, in this frame: by the body as built, a heavy body's
            // double chin hung lower than the head's own chin, its points were taken for the jaw's, and the chin folded in a V.)
            // Only under the chin (from 0.95 eye-to-chin under the eyes, wholly by 1.05): above it the face is found as before.
            faceRef = Float32Array.from(SB); for (let v = 0; v < SP.length / 3; v++) { const w = smooth(origin[1] - 0.95 * E, origin[1] - 1.05 * E, SB[v * 3 + 1]); if (w <= 0) continue;
                for (let k = 0; k < 3; k++) faceRef[v * 3 + k] += (origin[k] + (SP[v * 3 + k] - fN.o[k]) / fN.E * E - SB[v * 3 + k]) * w; }
            // (From the same character, its weight and muscle no more than middling: the neck takes only what makes a heavier or
            // more muscular body's neck thicker; its people and age it keeps as the face does, and the scan's neck is already
            // slim. From the middle of everything, or thinned too, an old thin man's neck bulged under the jaw.)
            const wR = Math.min(r.weight ?? 0.5, 0.5), mR = Math.min(r.muscle ?? 0.5, 0.5);
            if (Math.abs((r.weight ?? 0.5) - wR) > 0.02 || Math.abs((r.muscle ?? 0.5) - mR) > 0.02) { const SW = Body.build(pack, Object.assign({}, rB, { weight: wR, muscle: mR })).shaped; neckRef = { SP: SW, fN: frameOf(SW) }; }
            if (!DM) DM = new Float32Array(S.length);
            // (Round the lips, 25 % of it, for every people alike: MakeHuman's ancestry blends overdraw the lips, and on
            // this head's own, already a real mouth's, a Sub-Saharan African face came out with an upper lip twice as
            // thick as any other people's. The lips' area: MakeHuman's own lip shape targets.)
            const lipMask = new Float32Array(pack.vertexCount);
            for (const name of ['shape/upperLip-incr', 'shape/lowerLip-incr']) { const t = pack.targets && pack.targets.get(name); if (!t) continue; let max = 0; for (let i = 0; i < t.index.length; i++) max = Math.max(max, Math.hypot(t.delta[i * 3], t.delta[i * 3 + 1], t.delta[i * 3 + 2]));
                for (let i = 0; i < t.index.length; i++) lipMask[t.index[i]] = Math.max(lipMask[t.index[i]], smooth(0, 0.35, Math.hypot(t.delta[i * 3], t.delta[i * 3 + 1], t.delta[i * 3 + 2]) / (max || 1))); }
            // (And the skin round them likewise, fading out over about a centimetre: held back on the lips alone, a
            // Sub-Saharan African face's mouth came forward round lips that stayed, the upper lip a bulge of skin with no
            // edge and the lip color a thin line where they meet.)
            { const BI = pack.body.index, src = pack.body.source, nb = new Map();
              for (let t = 0; t < BI.length; t += 3) for (let j = 0; j < 3; j++) { const a = src[BI[t + j]]; let l = nb.get(a); if (!l) nb.set(a, l = new Set()); l.add(src[BI[t + (j + 1) % 3]]); l.add(src[BI[t + (j + 2) % 3]]); }
              for (let round = 0; round < 4; round++) { const nx = Float32Array.from(lipMask); for (const [v, l] of nb) for (const w of l) if (lipMask[w] * 0.75 > nx[v]) nx[v] = lipMask[w] * 0.75; lipMask.set(nx); } }
            for (const v of pack.body.source) if (F.w[v] > 0.3) for (let k = 0; k < 3; k++) {
                const own = (SB[v * 3 + k] - origin[k]) / E, neutral = (SP[v * 3 + k] - fN.o[k]) / fN.E;
                DM[v * 3 + k] += (own - neutral) * E * (1 - 0.75 * lipMask[v]);
            }
        }
        const pos0 = neckRef ? Float32Array.from(pos) : null;
        const faceMoved = DM ? faceMove(pack, F, DM, faceRef, origin, E, pos, n, data) : 0;
        // The mouth shut at rest: looking straight in at the lips in 1 mm columns across the mouth, where a gap opens
        // between them (a ray passing more than 6 mm in between the upper lip's front and the lower's), both edges are
        // brought to meet in the middle of it (0.2 mm past), easing out over 3 mm. (The scan's lips part a hair at their
        // middle; thinner lips, an East or Southeast Asian face's, opened it into a slit with the teeth showing.)
        closeLips(pos, n, data, origin, E);
        if (neckRef) neckOnBody(pack, F, SB, neckRef.SP, neckRef.fN, pos0, pos, n, origin, E, data.index);
        // On a heavier or more muscular body, the scan's small crease down the middle of the throat under the chin evened out
        // (six rounds, each a step in and a step back out; its points at one place as one): the fuller chin brought it into
        // the light as a dent.
        if (neckRef) {
            const HP = head.P, rep = new Int32Array(n), at = new Map(), w = new Float32Array(n);
            for (let i = 0; i < n; i++) { const k = HP[i * 3].toFixed(6) + ',' + HP[i * 3 + 1].toFixed(6) + ',' + HP[i * 3 + 2].toFixed(6); const o = at.get(k); rep[i] = o === undefined ? (at.set(k, i), i) : o;
                w[i] = (1 - smooth(0.03, 0.08, Math.abs(HP[i * 3]))) * smooth(-0.97, -1.03, HP[i * 3 + 1]) * (1 - smooth(-1.3, -1.4, HP[i * 3 + 1])) * smooth(-0.45, -0.3, HP[i * 3 + 2]); }
            const nb = Array.from({ length: n }, () => new Set()), DI = data.index;
            for (let t = 0; t < DI.length; t += 3) for (let j = 0; j < 3; j++) { const a = rep[DI[t + j]]; nb[a].add(rep[DI[t + (j + 1) % 3]]); nb[a].add(rep[DI[t + (j + 2) % 3]]); }
            for (let i = 0; i < n; i++) nb[i].delete(i);
            const step = k => { const nx = Float32Array.from(pos); for (let i = 0; i < n; i++) { const a = w[i]; if (rep[i] !== i || !(a > 0) || !nb[i].size) continue;
                for (let c = 0; c < 3; c++) { let m = 0; for (const j of nb[i]) m += pos[j * 3 + c]; nx[i * 3 + c] = pos[i * 3 + c] + (m / nb[i].size - pos[i * 3 + c]) * k * a; } } pos.set(nx); };
            for (let round = 0; round < 6; round++) { step(0.5); step(-0.53); }
            for (let i = 0; i < n; i++) if (rep[i] !== i) for (let c = 0; c < 3; c++) pos[i * 3 + c] = pos[rep[i] * 3 + c];
        }
        if (typeof process !== 'undefined' && process.env && process.env.RR_EYE_DEBUG) console.log('face sliders: largest move mm', (faceMoved * 1000).toFixed(1));

        // The neck joined to the body on one line: the body ends at a fixed ring of its own points (`neckSeam`), and this
        // head's open bottom edge is laid exactly on that ring, each of the ring's points taken by the edge point nearest
        // it round the neck and the rest set along the ring's edges between them; the head above follows that move,
        // fading out over 0.3 eye-to-chin up the neck. No overlap, no gap: the two meet edge to edge. (Laid over one
        // another, the body's skin hidden by rules and the two surfaces crossing, the join showed as lumps and lines.)
        const seam = neckSeam(pack, F), BI = pack.body.index, bsrc = pack.body.source, hid = (a, b, c) => !!(seam.removed[a] || seam.removed[b] || seam.removed[c]);
        const seamOn = [];   // per head edge point: [i, ring point a, ring point b, s]
        let onBody = null;   // per head point in the neck's band laid on the body's (crossBand): its place, the body's triangle and weights there
        let bandOf = null;   // per head point: how much it follows the edge laid on the ring (1 at the edge, 0 from 0.3 eye-to-chin up)
        {
            // The ring in order: the body's kept triangles' edges along it.
            const edgeCount = new Map(), ek = (a, b) => a < b ? a + ',' + b : b + ',' + a;
            for (let t = 0; t < BI.length; t += 3) { const tri = [bsrc[BI[t]], bsrc[BI[t + 1]], bsrc[BI[t + 2]]]; if (hid(...tri)) continue;
                for (let j = 0; j < 3; j++) { const a = tri[j], b = tri[(j + 1) % 3]; if (seam.ring[a] && seam.ring[b]) edgeCount.set(ek(a, b), (edgeCount.get(ek(a, b)) || 0) + 1); } }
            const nb = new Map(); for (const [k, c] of edgeCount) { if (c !== 1) continue; const [a, b] = k.split(',').map(Number); (nb.get(a) || nb.set(a, []).get(a)).push(b); (nb.get(b) || nb.set(b, []).get(b)).push(a); }
            let loop = []; for (const start of nb.keys()) { const l = [start]; let prev = -1, cur = start; for (;;) { const next = (nb.get(cur) || []).find(x => x !== prev); if (next === undefined || next === start) break; if (l.includes(next)) break; l.push(next); prev = cur; cur = next; } if (l.length > loop.length) loop = l; }
            let ax = 0, az = 0; for (const v of loop) { ax += S[v * 3]; az += S[v * 3 + 2]; } ax /= loop.length || 1; az /= loop.length || 1;
            const angOf = (x, z) => Math.atan2(z - az, x - ax), ringAng = loop.map(v => angOf(S[v * 3], S[v * 3 + 2]));
            // The head's open bottom edge: its edges used by one triangle, below 1.15 eye-to-chin in its own shape (as it
            // stands, the neck carried onto a muscular body's lifted part of it over that line, and only part was laid on the ring).
            const hc = new Map(); const DI = data.index; for (let t = 0; t < DI.length; t += 3) for (let j = 0; j < 3; j++) { const k = ek(DI[t + j], DI[t + (j + 1) % 3]); hc.set(k, (hc.get(k) || 0) + 1); }
            const edge = new Set(); for (const [k, c] of hc) { if (c !== 1) continue; const [a, b] = k.split(',').map(Number); if (head.P[a * 3 + 1] < -1.15 && head.P[b * 3 + 1] < -1.15) { edge.add(a); edge.add(b); } }
            if (loop.length >= 8 && edge.size >= loop.length) {
                const L = loop.length, onRing = ang => { // the ring's point at angle `ang`: [a, b, s]
                    for (let k = 0; k < L; k++) { const a0 = ringAng[k], a1 = ringAng[(k + 1) % L]; let d = a1 - a0; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; let e = ang - a0; if (e > Math.PI) e -= 2 * Math.PI; if (e < -Math.PI) e += 2 * Math.PI;
                        if (Math.abs(d) > 1e-9 && e / d >= 0 && e / d <= 1) return [loop[k], loop[(k + 1) % L], e / d]; }
                    let best = 0, bd = Infinity; for (let k = 0; k < L; k++) { let e = Math.abs(ang - ringAng[k]); if (e > Math.PI) e = 2 * Math.PI - e; if (e < bd) { bd = e; best = k; } } return [loop[best], loop[best], 0]; };
                // (The edge walked in its own order and laid along the ring by the distance walked, its start where it
                // lies round the neck: matched point by point by angle, its ragged run came out of order and folded.)
                const enb = new Map(); for (const [k, c] of hc) { if (c !== 1) continue; const [a, b] = k.split(',').map(Number); if (!edge.has(a) || !edge.has(b)) continue; (enb.get(a) || enb.set(a, []).get(a)).push(b); (enb.get(b) || enb.set(b, []).get(b)).push(a); }
                let walk = []; for (const st0 of enb.keys()) { const l = [st0]; let prev = -1, cur = st0; for (;;) { const nx = (enb.get(cur) || []).find(x => x !== prev && !l.includes(x)); if (nx === undefined) break; l.push(nx); prev = cur; cur = nx; } if (l.length > walk.length) walk = l; }
                const E2 = walk.length >= L ? walk : [...edge], eAng = E2.map(i => angOf(pos[i * 3], pos[i * 3 + 2])), place = new Map();
                const placeRaw = new Map(); let ringOrder = null, ringDir = 1;
                if (E2 === walk) {
                    // Both loops the same way round; each edge point by how far round the neck it has come along the edge,
                    // never back (a ragged run's ups and downs land on one place), and each of the ring's points taken by
                    // the edge point that comes nearest to it that way: so the edge keeps its order on the ring.
                    const wrap = d => d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
                    let tr = 0; for (let k = 0; k < L; k++) tr += wrap(ringAng[(k + 1) % L] - ringAng[k]); const dir = Math.sign(tr) || 1;
                    let te = 0; for (let j = 0; j < E2.length; j++) te += wrap(eAng[(j + 1) % E2.length] - eAng[j]);
                    if (Math.sign(te) !== dir) { E2.reverse(); eAng.reverse(); }
                    const prog = [0]; for (let j = 1; j < E2.length; j++) prog.push(Math.max(prog[j - 1], prog[j - 1] + wrap(eAng[j] - eAng[j - 1]) * dir));
                    const full = prog[E2.length - 1] + Math.max(0, wrap(eAng[0] - eAng[E2.length - 1]) * dir) || 2 * Math.PI;
                    const angAt = j => eAng[0] + dir * prog[j] / full * 2 * Math.PI;
                    // Each of the ring's points, in order round the neck, given an edge point further along the edge than
                    // the last one's, the nearest round the neck that way (the least mismatch over the whole ring, worked
                    // out in one pass); the edge points between two of them spread evenly along the ring between those two
                    // (by how far round they had come, a ragged run's points piled onto one place and pinched a dimple). Nothing can cross or skip. (By each ring point's nearest free edge point
                    // alone, the edge ran backwards in places and jumped a segment in others: folds and holes by the neck.)
                    // (The ring in its own order, not by angle: where it hooks round by the shoulders the two differ.)
                    let k0 = 0, b0 = Infinity; for (let k = 0; k < L; k++) { const e = Math.abs(wrap(ringAng[k] - eAng[0])); if (e < b0) { b0 = e; k0 = k; } }
                    const M = E2.length, ringSeq = Array.from({ length: L }, (_, k) => dir * tr > 0 ? (k0 + k) % L : (k0 - k + L) % L);
                    const cost = (k, j) => Math.abs(wrap(angAt(j) - ringAng[ringSeq[k]]));
                    const best = Array.from({ length: L }, () => new Float64Array(M).fill(Infinity)), from = Array.from({ length: L }, () => new Int32Array(M).fill(-1));
                    for (let j = 0; j < M; j++) best[0][j] = cost(0, j);
                    for (let k = 1; k < L; k++) { let m = Infinity, mj = -1; for (let j = 0; j < M; j++) { if (j > 0 && best[k - 1][j - 1] < m) { m = best[k - 1][j - 1]; mj = j - 1; } if (mj >= 0) { best[k][j] = m + cost(k, j); from[k][j] = mj; } } }
                    let jEnd = -1, bEnd = Infinity; for (let j = 0; j < M; j++) if (best[L - 1][j] < bEnd) { bEnd = best[L - 1][j]; jEnd = j; }
                    const pick = new Int32Array(L); for (let k = L - 1, j = jEnd; k >= 0; k--) { pick[k] = j; j = from[k][j]; }
                    for (let k = 0; k < L; k++) {
                        const j0 = pick[k], j1 = k + 1 < L ? pick[k + 1] : pick[0] + M, ra = loop[ringSeq[k]], rb = loop[ringSeq[(k + 1) % L]];
                        const p0 = prog[j0], p1 = j1 < M ? prog[j1] : prog[j1 - M] + full;
                        for (let j = j0; j < j1; j++) { const jj = j % M, sv = (j - j0) / ((j1 - j0) || 1); place.set(E2[jj], sv < 0.5 ? [ra, ra, 0] : [rb, rb, 0]); placeRaw.set(E2[jj], [ra, rb, sv]); }
                    ringOrder = ringSeq.map(k => loop[k]); ringDir = dir;
                    }
                } else {
                    for (let j = 0; j < E2.length; j++) place.set(E2[j], onRing(eAng[j]));
                    for (let k = 0; k < L; k++) { let best = -1, bd = Infinity; for (let j = 0; j < E2.length; j++) { let e = Math.abs(eAng[j] - ringAng[k]); if (e > Math.PI) e = 2 * Math.PI - e; if (e < bd) { bd = e; best = j; } } if (best >= 0) place.set(E2[best], [loop[k], loop[k], 0]); }
                }
                const move = new Map(); for (const [i, [a, b, sv]] of place) { const t3 = [0, 1, 2].map(k => S[a * 3 + k] + (S[b * 3 + k] - S[a * 3 + k]) * sv); move.set(i, t3.map((v, k) => v - pos[i * 3 + k])); seamOn.push([i, a, b, sv]); }
                const crossed = ringOrder ? crossBand(pack, seam, S, pos, n, data.index, head.P, E2, placeRaw, ringOrder, angOf, ringDir) : null;
                if (crossed) {
                    for (const [i, c] of crossed) for (let k = 0; k < 3; k++) pos[i * 3 + k] = c.at[k];
                    { const rep = crossed.weld, ease = crossed.ease, DI = data.index, nb = Array.from({ length: n }, () => new Set());
                      for (let t = 0; t < DI.length; t += 3) for (let j = 0; j < 3; j++) { const a = rep[DI[t + j]]; nb[a].add(rep[DI[t + (j + 1) % 3]]); nb[a].add(rep[DI[t + (j + 2) % 3]]); }
                      for (let i = 0; i < n; i++) nb[i].delete(i);
                      const fixed = new Set([...place.keys()].map(i => rep[i]));
                      const step = k => { const nx = Float32Array.from(pos); for (let i = 0; i < n; i++) { const w = ease[i]; if (rep[i] !== i || !(w > 0) || fixed.has(i) || !nb[i].size) continue;
                          for (let c = 0; c < 3; c++) { let m = 0; for (const j of nb[i]) m += pos[j * 3 + c]; nx[i * 3 + c] = pos[i * 3 + c] + (m / nb[i].size - pos[i * 3 + c]) * k * w; } } pos.set(nx); };
                      for (let round = 0; round < 10; round++) { step(0.5); step(-0.53); }
                      for (let i = 0; i < n; i++) if (rep[i] !== i) for (let k = 0; k < 3; k++) pos[i * 3 + k] = pos[rep[i] * 3 + k]; }
                    for (const [i, [a]] of place) for (let k = 0; k < 3; k++) pos[i * 3 + k] = S[a * 3 + k];
                    onBody = crossed;
                } else {
                // The head above follows by its angle round the neck, fading over 0.3 eye-to-chin above the edge there.
                const order = E2.map((i, j) => [eAng[j], i]).sort((p, q) => p[0] - q[0]);
                // (For the head above the edge, the edge's moves evened round the neck, five points either side: by each
                // edge point's own, a ragged run of the edge dented the skin above it in a dimple.)
                const soft = new Map(); for (let k = 0; k < order.length; k++) { const m = [0, 0, 0]; let c = 0; for (let d = -5; d <= 5; d++) { const mv = move.get(order[(k + d + order.length) % order.length][1]); for (let a = 0; a < 3; a++) m[a] += mv[a]; c++; } soft.set(order[k][1], m.map(x => x / c)); }
                const at = ang => { let k = order.findIndex(e => e[0] >= ang); if (k < 0) k = 0; const j = (k + order.length - 1) % order.length, [a0, i0] = order[j], [a1, i1] = order[k]; let span = a1 - a0; if (span <= 0) span += 2 * Math.PI; let e = ang - a0; if (e < 0) e += 2 * Math.PI; const f = Math.min(1, e / span), m0 = soft.get(i0), m1 = soft.get(i1);
                    return { d: [0, 1, 2].map(c => m0[c] + (m1[c] - m0[c]) * f), y: pos[i0 * 3 + 1] + (pos[i1 * 3 + 1] - pos[i0 * 3 + 1]) * f }; };
                const shift = new Float32Array(n * 3), band = new Float32Array(n);
                for (let i = 0; i < n; i++) { if (move.has(i)) { const m = move.get(i); for (let c = 0; c < 3; c++) shift[i * 3 + c] = m[c]; continue; } if (pos[i * 3 + 1] > origin[1] - 0.9 * E) continue;
                    const r = at(angOf(pos[i * 3], pos[i * 3 + 2])), f = 1 - smooth(0, 0.3 * E, pos[i * 3 + 1] - r.y); if (f <= 0) continue; for (let c = 0; c < 3; c++) shift[i * 3 + c] = r.d[c] * f; band[i] = f; }
                bandOf = band;
                for (let i = 0; i < n * 3; i++) pos[i] += shift[i];
                // The stretched band eased over its own surface, by how far it was stretched, its edge on the ring left
                // as it is: twelve rounds, each a step in and a step back out (so the neck keeps its size). (Stretched down
                // to the ring, the cords at the sides of the scan's neck came out as long pale streaks, and on a heavy
                // body the neck folded where it comes into the shoulders.)
                { const nb = Array.from({ length: n }, () => new Set()); const DI = data.index;
                  for (let t = 0; t < DI.length; t += 3) for (let j = 0; j < 3; j++) { nb[DI[t + j]].add(DI[t + (j + 1) % 3]); nb[DI[t + j]].add(DI[t + (j + 2) % 3]); }
                  const step = k => { const nx = Float32Array.from(pos); for (let i = 0; i < n; i++) { const w = band[i]; if (w <= 0 || move.has(i) || !nb[i].size) continue;
                      for (let c = 0; c < 3; c++) { let m = 0; for (const j of nb[i]) m += pos[j * 3 + c]; nx[i * 3 + c] = pos[i * 3 + c] + (m / nb[i].size - pos[i * 3 + c]) * k * w; } } pos.set(nx); };
                  for (let round = 0; round < 12; round++) { step(0.5); step(-0.53); } }
                // The edge exactly on the ring's points, to the last digit (added as a move, some came out a hair off, and
                // posed the hair opened to a pixel's crack).
                for (const [i, [a, b, sv]] of place) if (a === b || sv === 0) for (let c = 0; c < 3; c++) pos[i * 3 + c] = S[a * 3 + c];
                }
            }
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
        // The edge laid on the ring moves with it: its bone weights the ring's, between its two points by where it lies.
        // (On one of the ring's points, that point's own, as the body holds them: worked out again, the sum came out a hair
        // off, and so did the point once posed.)
        for (const [i, a, b, sv] of seamOn) { if (a === b || sv === 0) { for (let k = 0; k < 4; k++) { bind.joints[i * 4 + k] = pack.skinJoints[a * 4 + k]; bind.weights[i * 4 + k] = pack.skinWeights[a * 4 + k]; } continue; }
            const w = new Map(); for (const [v, f] of [[a, 1 - sv], [b, sv]]) for (let k = 0; k < 4; k++) { const j = pack.skinJoints[v * 4 + k], x = pack.skinWeights[v * 4 + k] * f; if (x > 0) w.set(j, (w.get(j) || 0) + x); }
            const top = [...w].sort((p, q) => q[1] - p[1]).slice(0, 4), sum = top.reduce((m, e) => m + e[1], 0) || 1;
            for (let k = 0; k < 4; k++) { bind.joints[i * 4 + k] = top[k] ? top[k][0] : 0; bind.weights[i * 4 + k] = top[k] ? top[k][1] / sum : 0; } }
        // Above the edge, the band's bone weights eased from the ring's at its place round the neck (between the edge's two
        // points either side by angle) to its own, as its shape is. (Each taking the nearest hidden neck point's, the band
        // turned with the neck as the shoulders moved and the body under it did not: posed, the join showed as a paler band.)
        // (Laid on the body's band, `onBody`: the body's own weights at its place there, as far as it follows the body.)
        const onEdge0 = new Set(seamOn.map(e => e[0]));
        if (onBody) for (const [i, c] of onBody) { if (onEdge0.has(i)) continue;
            const w = new Map(), add = (j, x) => { if (x > 0) w.set(j, (w.get(j) || 0) + x); };
            for (let q = 0; q < 4; q++) add(bind.joints[i * 4 + q], bind.weights[i * 4 + q] * (1 - c.f));
            for (let m = 0; m < 3; m++) for (let q = 0; q < 4; q++) add(pack.skinJoints[c.tri[m] * 4 + q], pack.skinWeights[c.tri[m] * 4 + q] * c.w[m] * c.f);
            const top = [...w].sort((p, q) => q[1] - p[1]).slice(0, 4), sum = top.reduce((m, x) => m + x[1], 0) || 1;
            for (let q = 0; q < 4; q++) { bind.joints[i * 4 + q] = top[q] ? top[q][0] : 0; bind.weights[i * 4 + q] = top[q] ? top[q][1] / sum : 0; } }
        else if (bandOf && seamOn.length > 8) {
            let ax = 0, az = 0; for (const [i] of seamOn) { ax += pos[i * 3]; az += pos[i * 3 + 2]; } ax /= seamOn.length; az /= seamOn.length;
            const ring = seamOn.map(([i]) => [Math.atan2(pos[i * 3 + 2] - az, pos[i * 3] - ax), i]).sort((p, q) => p[0] - q[0]), L = ring.length, onEdge = new Set(seamOn.map(e => e[0]));
            for (let i = 0; i < n; i++) { const b = bandOf[i]; if (!(b > 0) || onEdge.has(i)) continue;
                const ang = Math.atan2(pos[i * 3 + 2] - az, pos[i * 3] - ax); let k = ring.findIndex(e => e[0] >= ang); if (k < 0) k = 0;
                const j = (k + L - 1) % L; let span = ring[k][0] - ring[j][0]; if (span <= 0) span += 2 * Math.PI; let e = ang - ring[j][0]; if (e < 0) e += 2 * Math.PI; const f = Math.min(1, e / span);
                const w = new Map(), add = (v, x) => { for (let q = 0; q < 4; q++) { const jt = bind.joints[v * 4 + q], y = bind.weights[v * 4 + q] * x; if (y > 0) w.set(jt, (w.get(jt) || 0) + y); } };
                add(i, 1 - b); add(ring[j][1], b * (1 - f)); add(ring[k][1], b * f);
                const top = [...w].sort((p, q) => q[1] - p[1]).slice(0, 4), sum = top.reduce((m, x) => m + x[1], 0) || 1;
                for (let q = 0; q < 4; q++) { bind.joints[i * 4 + q] = top[q] ? top[q][0] : 0; bind.weights[i * 4 + q] = top[q] ? top[q][1] / sum : 0; } }
        }
        const stand = data.eyeIndex ? standIn(pack, built, data, S, origin, E, pos, n, bind, lift, F) : null;
        return { pack, built, r, Body, data, S, F, origin, E, lift, head, n, pos, eyeFits, bind, stand, seamOn, onBody, lashRim: data.lids ? lashRim : null };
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
        const seam = neckSeam(pack, F), hid = (a, b, c) => !!(seam.removed[a] || seam.removed[b] || seam.removed[c]);   // (the body ends at its fixed ring: `neckSeam`)
        for (let t = 0; t < I.length; t += 3) {
            const a = src[I[t]], b = src[I[t + 1]], c = src[I[t + 2]];
            if (hid(a, b, c)) continue;
            keep.push(I[t], I[t + 1], I[t + 2]);
        }
        parts[0] = Object.assign({}, body, { index: Uint32Array.from(keep) });
        // And the skin's detail parts riding it (body art's detail charts: `source`, MakeHuman's points), the same.
        for (let k = 1; k < parts.length; k++) {
            const p = parts[k]; if (!p.artDetail || !p.source || !p.index) continue;
            const J = p.index, S2 = p.source, kept = [];
            for (let t = 0; t < J.length; t += 3) { if (hid(S2[J[t]], S2[J[t + 1]], S2[J[t + 2]])) continue; kept.push(J[t], J[t + 1], J[t + 2]); }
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
        // (Its points at one place, the scan's seam down the back of the head, shade as one: each side alone, where the neck
        // is carried onto a muscular body's the two sides turned apart and the seam showed as a line.)
        { const at = new Map(); for (let i = 0; i < n; i++) { const k = pos[i * 3].toFixed(6) + ',' + pos[i * 3 + 1].toFixed(6) + ',' + pos[i * 3 + 2].toFixed(6); let l = at.get(k); if (!l) at.set(k, l = []); l.push(i); }
          // (Only behind the face, the seam's place, and only copies that face alike: where the lips touch, the upper lip's
          // underside and the lower lip's top lie at one place, and shaded as one they showed dark spikes along the mouth.)
          for (const l of at.values()) { if (l.length < 2) continue; const f = l[0]; if (pos[f * 3 + 2] > origin[2] - 0.3 * E) continue;
              const alike = l.filter(i => N[i * 3] * N[f * 3] + N[i * 3 + 1] * N[f * 3 + 1] + N[i * 3 + 2] * N[f * 3 + 2] > 0.5 * Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) * Math.hypot(N[f * 3], N[f * 3 + 1], N[f * 3 + 2]));
              if (alike.length < 2) continue; const m = [0, 0, 0]; for (const i of alike) for (let k = 0; k < 3; k++) m[k] += N[i * 3 + k]; for (const i of alike) for (let k = 0; k < 3; k++) N[i * 3 + k] = m[k]; } }
        for (let i = 0; i < n; i++) { const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1; for (let k = 0; k < 3; k++) N[i * 3 + k] /= l; }
        // At the join it shades as the body does there: on the ring, the ring's own normal (between its two points by
        // where it lies), fading to its own over 20 % eye-to-chin up the neck, by its angle round the neck. (Over 8 %, the
        // neck turned from the body's shading to its own so soon that the join showed as a dark curve.)
        if (st.seamOn && st.seamOn.length && body.normals) {
            const partOf = new Map(); for (let i = 0; i < src.length; i++) if (!partOf.has(src[i])) partOf.set(src[i], i);
            const nOf = v => { const i = partOf.get(v); return i === undefined ? [0, 0, 1] : [body.normals[i * 3], body.normals[i * 3 + 1], body.normals[i * 3 + 2]]; };
            let ax = 0, az = 0; for (const [i] of st.seamOn) { ax += pos[i * 3]; az += pos[i * 3 + 2]; } ax /= st.seamOn.length; az /= st.seamOn.length;
            const ring = st.seamOn.map(([i, a, b, sv]) => { const na = nOf(a), nb = nOf(b), m = [0, 1, 2].map(k => na[k] + (nb[k] - na[k]) * sv), l = Math.hypot(...m) || 1; return [Math.atan2(pos[i * 3 + 2] - az, pos[i * 3] - ax), pos[i * 3 + 1], m.map(x => x / l)]; }).sort((p, q) => p[0] - q[0]);
            const at = ang => { let k = ring.findIndex(e => e[0] >= ang); if (k < 0) k = 0; const j = (k + ring.length - 1) % ring.length, r0 = ring[j], r1 = ring[k]; let span = r1[0] - r0[0]; if (span <= 0) span += 2 * Math.PI; let e = ang - r0[0]; if (e < 0) e += 2 * Math.PI; const f = Math.min(1, e / span);
                return { y: r0[1] + (r1[1] - r0[1]) * f, n: [0, 1, 2].map(c => r0[2][c] + (r1[2][c] - r0[2][c]) * f) }; };
            for (let i = 0; i < n; i++) { if (pos[i * 3 + 1] > origin[1] - 1.0 * E) continue; const r2 = at(Math.atan2(pos[i * 3 + 2] - az, pos[i * 3] - ax)), w = 1 - smooth(0, 0.2 * E, pos[i * 3 + 1] - r2.y); if (w <= 0) continue;
                const v3 = [0, 1, 2].map(k => N[i * 3 + k] * (1 - w) + r2.n[k] * w), l = Math.hypot(...v3) || 1; for (let k = 0; k < 3; k++) N[i * 3 + k] = v3[k] / l; }
        }
        // (Laid on the body's band, `onBody`: the body's own normals at its place there, as far as it follows the body. By the
        // ring's normal at its angle round the neck, where the ring runs up beside the shoulders the neck showed creases.)
        if (st.onBody && body.normals) {
            const partOf = new Map(); for (let i = 0; i < src.length; i++) if (!partOf.has(src[i])) partOf.set(src[i], i);
            for (const [i, c] of st.onBody) { const m = [0, 0, 0]; let ok = true;
                for (let j = 0; j < 3; j++) { const pv = partOf.get(c.tri[j]); if (pv === undefined) { ok = false; break; } for (let k = 0; k < 3; k++) m[k] += body.normals[pv * 3 + k] * c.w[j]; }
                if (!ok) continue; const v3 = [0, 1, 2].map(k => N[i * 3 + k] * (1 - c.f) + m[k] * c.f), l = Math.hypot(...v3) || 1; for (let k = 0; k < 3; k++) N[i * 3 + k] = v3[k] / l; }
        }
        // The edge's points on one of the ring's points shade as that point of the body does, exactly. (Several lie on one
        // point, each with the normal of its place along the ring before it was laid there, and the light showed a wedge.)
        if (st.seamOn && body.normals) {
            const partOf = new Map(); for (let i = 0; i < src.length; i++) if (!partOf.has(src[i])) partOf.set(src[i], i);
            for (const [i, a, b, sv] of st.seamOn) { if (!(a === b || sv === 0)) continue; const pv = partOf.get(a); if (pv === undefined) continue;
                const m = [body.normals[pv * 3], body.normals[pv * 3 + 1], body.normals[pv * 3 + 2]], l = Math.hypot(...m) || 1; for (let k = 0; k < 3; k++) N[i * 3 + k] = m[k] / l; }
        }
        const swap = { name: 'Head', positions: pos, normals: N, index, joints, weights, color: r.skin || '#c69c7f', roughness: Number.isFinite(body.roughness) ? body.roughness : 0.55, kind: 'skin', headSwap: true };   // (the body's own finish: glossier than it, the head's edge showed where they cross)
        // For the baked shade (RRCharacterShading.headFromBody): near its edge the head takes the body's at the ring, round
        // the neck by angle, fading to its own over 0.3 eye-to-chin up, as its color does. (Shaded on its own, the neck's
        // lowest band came out lighter than the body under it, a pale band over the ring's zigzag.)
        if (st.seamOn && st.seamOn.length > 8) {
            let ax = 0, az = 0; for (const [i] of st.seamOn) { ax += pos[i * 3]; az += pos[i * 3 + 2]; } ax /= st.seamOn.length; az /= st.seamOn.length;
            const ring = st.seamOn.map(e => [Math.atan2(pos[e[0] * 3 + 2] - az, pos[e[0] * 3] - ax), pos[e[0] * 3 + 1], e]).sort((p, q) => p[0] - q[0]), L = ring.length;
            const offsets = [0], vertices = [], wts = [], fade = new Float32Array(n);
            for (let i = 0; i < n; i++) {
                if (pos[i * 3 + 1] <= origin[1] - 0.9 * E) {
                    const ang = Math.atan2(pos[i * 3 + 2] - az, pos[i * 3] - ax); let k = ring.findIndex(e => e[0] >= ang); if (k < 0) k = 0;
                    const j = (k + L - 1) % L; let span = ring[k][0] - ring[j][0]; if (span <= 0) span += 2 * Math.PI; let e = ang - ring[j][0]; if (e < 0) e += 2 * Math.PI; const f = Math.min(1, e / span);
                    const w = 1 - smooth(0, 0.3 * E, pos[i * 3 + 1] - (ring[j][1] + (ring[k][1] - ring[j][1]) * f));
                    if (w > 0) { fade[i] = w; for (const [[, a, b, sv], g] of [[ring[j][2], 1 - f], [ring[k][2], f]]) { vertices.push(a, b); wts.push(g * (1 - sv), g * sv); } }
                }
                offsets.push(vertices.length);
            }
            // (Laid on the body's band, `onBody`: the body's shade at its very place, as far as it follows the body.)
            if (st.onBody) { const offs = [0], vs = [], ws = [], fd = new Float32Array(n);
                for (let i = 0; i < n; i++) { const c = st.onBody.get(i);
                    if (c && c.f >= fade[i]) { fd[i] = c.f; for (let m = 0; m < 3; m++) { vs.push(c.tri[m]); ws.push(c.w[m]); } }
                    else { fd[i] = fade[i]; for (let j = offsets[i]; j < offsets[i + 1]; j++) { vs.push(vertices[j]); ws.push(wts[j]); } }
                    offs.push(vs.length); }
                swap.seamShade = { offsets: Uint32Array.from(offs), vertices: Int32Array.from(vs), weights: Float32Array.from(ws), fade: fd };
            } else swap.seamShade = { offsets: Uint32Array.from(offsets), vertices: Int32Array.from(vertices), weights: Float32Array.from(wts), fade };
        }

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
        // scaled by the two mouths' widths. (Scaled no more than 0.9 to 1.08: teeth hardly differ with the lips' width, and
        // by a wide mouth's 1.2 they came out a size too big, past its corners.) They move with the jaw as before (RRCharacterExpressions).
        if (mouth && lipsMeet !== null) {
            const tl = pack.targets && pack.targets.get('shape/upperLip-incr'), bl = pack.targets && pack.targets.get('shape/lowerLip-incr');
            let mhHalf = 0, mhFront = -Infinity;
            for (const t of [tl, bl]) if (t) for (let i = 0; i < t.index.length; i++) { const v = t.index[i]; mhHalf = Math.max(mhHalf, Math.abs(S[v * 3] - origin[0])); if (Math.abs(S[v * 3] - origin[0]) < 0.004) mhFront = Math.max(mhFront, S[v * 3 + 2]); }
            let nwFront = -Infinity; for (let i = 0; i < n; i++) if (Math.abs(pos[i * 3] - origin[0]) < 0.004 && Math.abs(pos[i * 3 + 1] - mouth.y0) < 0.012 * E) nwFront = Math.max(nwFront, pos[i * 3 + 2]);
            if (mhHalf > 0 && Number.isFinite(mhFront) && Number.isFinite(nwFront)) {
                const k = Math.max(0.9, Math.min(1.08, mouth.half / mhHalf)), from = [origin[0], origin[1] + lipsMeet, mhFront], to = [origin[0], mouth.y0, nwFront];
                for (let j = 2; j < parts.length; j++) { const part = parts[j]; if (!MOUTH_PARTS.has(part.name) || !part.positions) continue;
                    const P = Float32Array.from(part.positions); for (let i = 0; i < P.length; i += 3) for (let c = 0; c < 3; c++) P[i + c] = to[c] + (P[i + c] - from[c]) * k;
                    parts[j] = Object.assign({}, part, { positions: P, headSwap: true }); }
                // The arch wider at the side teeth (by 5 % from 6 to 20 mm behind the front teeth, easing back by 30 mm, so
                // the back teeth stay inside the cheeks; by 10 %, a laughing mouth's corner showed a tooth's tip over the lip), the front teeth as they are: so the side teeth stand just behind the corners of the mouth. (Narrow at the back, the open mouth
                // showed a dark gap between the front teeth and its corners from any angle but the front.)
                { let front = -Infinity; for (const part of parts) if (part.name === 'Teeth' && part.positions && part.headSwap) for (let i = 2; i < part.positions.length; i += 3) front = Math.max(front, part.positions[i]);
                  if (Number.isFinite(front)) for (let j = 2; j < parts.length; j++) { const part = parts[j]; if (!MOUTH_PARTS.has(part.name) || !part.positions || !part.headSwap) continue;
                      const P = Float32Array.from(part.positions); for (let i = 0; i < P.length; i += 3) P[i] = origin[0] + (P[i] - origin[0]) * (1 + 0.05 * smooth(0.006, 0.014, front - P[i + 2]) * (1 - smooth(0.02, 0.03, front - P[i + 2])));
                      parts[j] = Object.assign({}, part, { positions: P }); } }
                // Then kept behind this head's skin: looking straight forward from each tooth, this head's surface (its lips,
                // its mouth's lining) at least 1.5 mm in front, the teeth pushed back where it is nearer, by a smooth push
                // across the mouth's width (2 mm strips, evened with their neighbours), so the arch bends and never breaks.
                // (Placed by the lips' front alone, the teeth came through the corners of the mouth as it opened, and
                // between fuller lips at rest, a white line.)
                const ti = parts.findIndex((p, j) => j >= 2 && p.name === 'Teeth' && p.positions);
                if (ti >= 0) {
                    // (The arch's corners a little further back too, up to 1.5 mm from halfway out: a mouth's corner can stand a
                    // hair open, and the canine showed white in it.)
                    { const P3 = Float32Array.from(parts[ti].positions); for (let i = 0; i < P3.length; i += 3) P3[i + 2] -= 0.0015 * smooth(0.55, 0.9, Math.abs(P3[i] - origin[0]) / mouth.half); parts[ti] = Object.assign({}, parts[ti], { positions: P3 }); }
                    const T = parts[ti].positions, HI = data.index, C2 = 0.004, cells = new Map();
                    for (let t = 0; t < HI.length; t += 3) { const a = HI[t] * 3, b = HI[t + 1] * 3, c = HI[t + 2] * 3;
                        const x0 = Math.floor(Math.min(pos[a], pos[b], pos[c]) / C2), x1 = Math.floor(Math.max(pos[a], pos[b], pos[c]) / C2), y0 = Math.floor(Math.min(pos[a + 1], pos[b + 1], pos[c + 1]) / C2), y1 = Math.floor(Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) / C2);
                        if (x1 - x0 > 6 || y1 - y0 > 6) continue;
                        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k2 = x * 100003 + y; let l = cells.get(k2); if (!l) cells.set(k2, l = []); l.push(t); } }
                    // The nearest surface straight in front (+z) of (x, y, z), or Infinity.
                    const ahead = (x, y, z) => { let best = Infinity; for (const t of cells.get(Math.floor(x / C2) * 100003 + Math.floor(y / C2)) || []) {
                        const a = HI[t] * 3, b = HI[t + 1] * 3, c = HI[t + 2] * 3, ax = pos[a], ay = pos[a + 1], bx = pos[b], by = pos[b + 1], cx = pos[c], cy = pos[c + 1];
                        const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(den) < 1e-14) continue;
                        const w0 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, w1 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den, w2 = 1 - w0 - w1;
                        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
                        const zz = w0 * pos[a + 2] + w1 * pos[b + 2] + w2 * pos[c + 2]; if (zz > z && zz - z < best) best = zz - z; }
                        return best; };
                    const BW = 0.002, push = new Map();
                    for (let i = 0; i < T.length; i += 3) { const d = ahead(T[i], T[i + 1], T[i + 2]); if (!(d < 0.0015)) continue; const kx = Math.round((T[i] - origin[0]) / BW); push.set(kx, Math.max(push.get(kx) || 0, 0.0015 - d)); }
                    if (push.size) {
                        const keys = [...push.keys()], lo = Math.min(...keys) - 4, hi = Math.max(...keys) + 4, even = new Map();
                        for (let kx = lo; kx <= hi; kx++) { let m = 0; for (let j = -3; j <= 3; j++) m = Math.max(m, (push.get(kx + j) || 0) * (1 - Math.abs(j) / 4)); even.set(kx, m); }
                        const P2 = Float32Array.from(T); for (let i = 0; i < P2.length; i += 3) P2[i + 2] -= even.get(Math.round((P2[i] - origin[0]) / BW)) || 0;
                        parts[ti] = Object.assign({}, parts[ti], { positions: P2 });
                        if (typeof process !== 'undefined' && process.env && process.env.RR_EYE_DEBUG) console.log('teeth pushed back, most mm', (Math.max(...even.values()) * 1000).toFixed(1));
                    }
                }
                // Further back, darker (from 12 mm behind the teeth's front to 40 % darker at 35 mm; darker sooner, the side teeth
                // went black against the mouth's inside and the open mouth looked empty beside the front teeth); and toward the
                // mouth's sides, by up to 45 % from 45 % of the way out, as a mouth's corners are in its own shadow (lit as the front teeth, a
                // canine in a laughing mouth's corner showed as a white wedge): nothing shades the inside of a mouth here,
                // and the back teeth and the tongue's root came out as bright as the front teeth, white through the corners.
                { let front = -Infinity; for (const part of parts) if (part.name === 'Teeth' && part.positions) for (let i = 2; i < part.positions.length; i += 3) front = Math.max(front, part.positions[i]);
                  if (Number.isFinite(front)) for (let j = 2; j < parts.length; j++) { const part = parts[j]; if ((part.name !== 'Teeth' && part.name !== 'Tongue') || !part.colors || !part.positions) continue;
                      const C = Float32Array.from(part.colors), cn = C.length / (part.positions.length / 3);
                      for (let i = 0; i < part.positions.length / 3; i++) { const f = (1 - 0.4 * smooth(0.012, 0.035, front - part.positions[i * 3 + 2])) * (1 - 0.45 * smooth(0.45, 0.8, Math.abs(part.positions[i * 3] - origin[0]) / mouth.half)); for (let c = 0; c < Math.min(3, cn); c++) C[i * cn + c] *= f; }
                      parts[j] = Object.assign({}, part, { colors: C }); } }
                // A mouth of its own behind the teeth: the back half of a dark ellipsoid, open toward the lips, as wide as the
                // teeth and 2 mm more each side or the mouth's own width, the wider (narrower than the mouth, its corners
                // showed through to the background), from a little over the upper teeth to well under the lower (the jaw drops),
                // 42 mm deep, fixed to the head
                // (hidden by the face while the mouth is shut). The scan's own mouth, a closed pocket, is cut back to its
                // first 8 mm behind the lips below. (Its deep lining joined the upper lip to the lower at the back and
                // stretched across the open mouth like a curtain, dark shards over the side teeth.)
                { const TT = parts.find((p, j) => j >= 2 && p.name === 'Teeth' && p.positions);
                  if (TT) { let half = 0, tf = -Infinity, ty0 = Infinity, ty1 = -Infinity; const T = TT.positions;
                      for (let i = 0; i < T.length; i += 3) { half = Math.max(half, Math.abs(T[i] - origin[0])); tf = Math.max(tf, T[i + 2]); ty0 = Math.min(ty0, T[i + 1]); ty1 = Math.max(ty1, T[i + 1]); }
                      const cx = origin[0], cy = (ty0 + ty1) / 2, cz = tf - 0.006, rx = Math.max(half + 0.002, mouth.half), ryUp = (ty1 - cy) + 0.03 * E, ryDown = (cy - ty0) + 0.16 * E, rz = 0.042, NU = 24, NV = 14;
                      const BP = [], BN = [], BI = [], BJ = [], BW = [], BC = [];
                      for (let a = 0; a <= NV; a++) for (let b = 0; b <= NU; b++) {
                          const th = Math.PI * a / NV, ph = Math.PI * b / NU, d = [Math.cos(ph) * Math.sin(th), Math.cos(th), -Math.sin(ph) * Math.sin(th)];
                          const ry = d[1] > 0 ? ryUp : ryDown, x = cx + rx * d[0], y = cy + ry * d[1], z = cz + rz * d[2] - 0.012 * d[0] * d[0]; BP.push(x, y, z);   // (its sides 12 mm further back: level with its front at the mouth's corners, it came through the cheeks there as a smile drew them back, a dark line from each corner)
                          const nn = [-d[0] / rx, -d[1] / ry, -d[2] / rz], l = Math.hypot(...nn) || 1; BN.push(nn[0] / l, nn[1] / l, nn[2] / l);
                          BC.push(0.09, 0.022, 0.025);
                          let best = 0, bd = Infinity; for (let i = 0; i < n; i++) { const dd = (pos[i * 3] - x) ** 2 + (pos[i * 3 + 1] - y) ** 2 + (pos[i * 3 + 2] - z) ** 2; if (dd < bd) { bd = dd; best = i; } }
                          for (let k2 = 0; k2 < 4; k2++) { BJ.push(st.bind.joints[best * 4 + k2]); BW.push(st.bind.weights[best * 4 + k2]); } }
                      for (let a = 0; a < NV; a++) for (let b = 0; b < NU; b++) { const i0 = a * (NU + 1) + b, i1 = i0 + 1, i2 = i0 + NU + 1, i3 = i2 + 1; BI.push(i0, i2, i1, i1, i2, i3); }
                      parts.push({ name: 'Mouth', positions: Float32Array.from(BP), normals: Float32Array.from(BN), index: Uint32Array.from(BI), colors: Float32Array.from(BC), keepColors: true, joints: Uint8Array.from(BJ), weights: Float32Array.from(BW), roughness: 1, envMapIntensity: 0.15, kind: 'teeth', mouth: true, doubleSided: true, noShade: true, headSwap: true });
                  } }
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
            // (Taller on fuller lips: by African ancestry and the lip sliders. At one height for all, a Sub-Saharan African
            // face's upper lip was a pad of skin color over a thin painted lip.)
            const af = Math.max(0, Math.min(1, (r.ancestry && r.ancestry.african) || 0)), sh = r.shapes || {};
            const HALF = mouth.half, HU = 0.072 * E * (1 + 0.35 * af + 0.15 * Math.max(-1, Math.min(2, sh.upperLip || 0))), HL = 0.095 * E * (1 + 0.2 * af + 0.12 * Math.max(-1, Math.min(2, sh.lowerLip || 0))), my = x => mouth.y0 + mouth.c * x * x;
            // The face's front round the mouth, seen from the front (the frontmost point in each 1.5 mm square): a point
            // more than 3 mm behind it is inside the mouth (or behind the face) and takes the color where the lips meet,
            // or the plain skin away from the lips. Points behind the face are moved to the picture's plain margin
            // smoothly, never in one jump (a triangle across a jump smeared the whole picture over it).
            const SQ = 0.0015, frontAt = new Map(), sq = (x, y) => Math.floor(x / SQ) * 100003 + Math.floor(y / SQ);
            for (let i = 0; i < n; i++) { const k = sq(pos[i * 3], pos[i * 3 + 1]), z = pos[i * 3 + 2], f = frontAt.get(k); if (f === undefined || z > f) frontAt.set(k, z); }
            // The same for the points below the line where the lips meet alone: a point of the lower lip is measured from
            // the lower lip's own front. (Under a full upper lip jutting over it, the lower lip's top shared a square
            // with the upper lip's front, lay a few millimetres 'behind' it and came out in grey notches along the
            // line, one a square.)
            const lowAt = new Map();
            for (let i = 0; i < n; i++) { if (pos[i * 3 + 1] >= my(pos[i * 3] - origin[0])) continue; const k = sq(pos[i * 3], pos[i * 3 + 1]), z = pos[i * 3 + 2], f = lowAt.get(k); if (f === undefined || z > f) lowAt.set(k, z); }
            // (Its own square only: over the neighbours' the upper lip, which juts out further, put the lower lip's top
            // 'inside the mouth', a dark strip across it.)
            const front = (x, y) => (y < my(x - origin[0]) ? lowAt.get(sq(x, y)) : undefined) ?? frontAt.get(sq(x, y));
            // (For the mouth's inside, the squares round it too: in its own square a fold at the middle of the mouth had
            // no point of the lips in front of it and counted as front, light and lip-colored.)
            const frontWide = (x, y) => { const low = y < my(x - origin[0]); let f = -Infinity; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = sq(x + a * SQ, y + b * SQ), z = (low ? lowAt.get(k) : undefined) ?? frontAt.get(k); if (z !== undefined && z > f) f = z; } return f; };
            // How much each point faces up, eased over its neighbours (point by point the lip's top came out scalloped).
            let UPW = new Float32Array(n), DNW = new Float32Array(n); for (let i = 0; i < n; i++) { UPW[i] = smooth(0.3, 0.65, N[i * 3 + 1]); DNW[i] = smooth(0.45, 0.8, -N[i * 3 + 1]); }
            { const I2 = swap.index, nbs = Array.from({ length: n }, () => []);
              for (let t = 0; t < I2.length; t += 3) for (let j = 0; j < 3; j++) { const a = I2[t + j], b = I2[t + (j + 1) % 3]; nbs[a].push(b); nbs[b].push(a); }
              const ease = A => { for (let pass = 0; pass < 3; pass++) { const nx = new Float32Array(n); for (let i = 0; i < n; i++) { let m = A[i]; for (const w of nbs[i]) m += A[w]; nx[i] = m / (nbs[i].length + 1); } A = nx; } return A; };
              UPW = ease(UPW); DNW = ease(DNW); }
            const UV = new Float32Array(n * 2), INSIDE = new Float32Array(n), BEH = new Float32Array(n), LIN = new Float32Array(n);   // (LIN: inside the lips' outline only, for how the lining moves)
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
                    if (deep < 0.45 * E && inLips(u * 0.97, v * 0.95)) LIN[i] = INSIDE[i] = Math.max(smooth(0.001, 0.0035, behind), smooth(0.004, 0.007, frontWide(pos[i * 3], pos[i * 3 + 1]) - pos[i * 3 + 2]));
                    // (And outside the lips' outline: near the line where they meet, well behind the face's front, and within
                    // the mouth's width a centimetre or more behind it (no outside skin there lies that deep; out past it the
                    // face's sides do): the mouth's floor and the
                    // inside of the cheeks, below the lower lip's outline and past the corners, came out lit skin behind the teeth as the mouth opened.)
                    // (Not a point under the lower lip that faces down: the underside of the jaw, which seen from the front lies
                    // a centimetre and more behind the chin; marked as the mouth's inside, it showed grey patches from below.)
                    else if (deep < 0.45 * E && Math.abs(u) < (Math.abs(v) < 0.9 ? 1.08 : 1.2) && v < 1.2 && v > -2.8 && !(v < -0.9 && N[i * 3 + 1] < -0.3)) INSIDE[i] = Math.abs(v) < 0.9 ? smooth(0.003, 0.006, behind) : smooth(0.006, 0.01, deep);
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
            // The mouth's inside widened to the teeth: a point of its lining that lies nearer the middle than the teeth at
            // its height and depth (their outline in 2 mm rows of depth and 4 mm of height) goes out to 1 mm beyond them,
            // by no more than 5 mm. (The scan's mouth is narrower than any teeth: its walls ran inside them, and from the
            // side the open mouth showed its dark wall where the side teeth should be.)
            {
                const TP = parts.filter((p, j) => j >= 2 && p.name === 'Teeth' && p.positions).map(p => p.positions)[0];
                if (TP) {
                    const out = new Map(), RZ = 0.002, RY = 0.004, key2 = (y, z) => Math.round(y / RY) * 100003 + Math.round(z / RZ);
                    for (let i = 0; i < TP.length; i += 3) { const k = key2(TP[i + 1], TP[i + 2]); out.set(k, Math.max(out.get(k) || 0, Math.abs(TP[i] - origin[0]))); }
                    const archAt = (y, z) => { let w = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) w = Math.max(w, out.get(key2(y + a * RY, z + b * RZ)) || 0); return w; };
                    for (let i = 0; i < n; i++) { if (INSIDE[i] < 0.3) continue;
                        const dx = pos[i * 3] - origin[0], w = archAt(pos[i * 3 + 1], pos[i * 3 + 2]); if (!w || Math.abs(dx) > w + 0.001 || Math.abs(dx) < 0.004) continue;
                        const to = Math.min(w + 0.001, Math.abs(dx) + 0.005) * Math.sign(dx);
                        pos[i * 3] += (origin[0] + to - pos[i * 3]) * smooth(0.3, 0.6, INSIDE[i]); }
                }
            }
            // (The skin's color from the body's own picture just under the join, so the neck shows no line where they
            // meet: the painted skin there is a shade off the plain color.)
            let tone = r.skin;
            const bt = body.texture && textures[body.texture], buv = body.uvs;
            if (bt && bt.data && buv) {
                // (The neck's own skin, not the band's whole width, and its lighter middle: on a heavy body the band took in
                // the shoulders and the folds beside the neck, and the head came out a shade darker than the body.)
                const got = [];
                for (let i = 0; i < src.length; i++) { const v = src[i]; if (seam.ring[v]) {   // (on the ring, where this head meets the body)
                    const x0 = Math.min(bt.width - 1, Math.max(0, Math.floor(buv[i * 2] * bt.width))), y0 = Math.min(bt.height - 1, Math.max(0, Math.floor(buv[i * 2 + 1] * bt.height))), o = (y0 * bt.width + x0) * 4;
                    got.push([bt.data[o], bt.data[o + 1], bt.data[o + 2]]); } }
                if (got.length > 12) {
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
                // (Down the neck, from 1.1 eye-to-chin to the join, by its place as it stands, so the join takes the body's
                // picture just where the body shows it: by MakeHuman's head's proportions all the way, it came out a shade off.)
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
                    const x = pos[i * 3], y0 = pos[i * 3 + 1], y = y0 + (toMH(y0) - y0) * smooth(origin[1] - (1.42 - lift) * E, origin[1] - (1.1 - lift) * E, y0), z = pos[i * 3 + 2], gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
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
            // At the join the body's own color there, round the neck by angle (each of the ring's places from the body's picture,
            // evened with its neighbours), fading to the plain skin over 0.3 eye-to-chin up. (In one plain tone the neck met the
            // body's painted shading in a line, a paler band with the ring's zigzag under it.)
            let NC = null, NW = null;
            if (skinTx && skinTx.data && body.uvs && st.seamOn && st.seamOn.length > 8) {
                const partOf = new Map(); for (let i = 0; i < src.length; i++) if (!partOf.has(src[i])) partOf.set(src[i], i);
                const SWd = skinTx.width, SHd = skinTx.height, SDd = skinTx.data;
                const texel = (u, v) => { const c = [0, 0, 0]; let m = 0; const x = Math.floor(u * SWd), y = Math.floor(v * SHd);
                    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = Math.min(SWd - 1, Math.max(0, x + dx)), yy = Math.min(SHd - 1, Math.max(0, y + dy)), o = (yy * SWd + xx) * 4; if (SDd[o + 3] < 128) continue; for (let k = 0; k < 3; k++) c[k] += SDd[o + k] / 255; m++; }
                    return m ? c.map(x => x / m) : null; };
                const colorOf = v => { const i = partOf.get(v); return i === undefined ? null : texel(body.uvs[i * 2], body.uvs[i * 2 + 1]); };
                let ax = 0, az = 0; for (const [i] of st.seamOn) { ax += pos[i * 3]; az += pos[i * 3 + 2]; } ax /= st.seamOn.length; az /= st.seamOn.length;
                let ring = st.seamOn.map(([i, a, b, sv]) => { const ca = colorOf(a), cb = colorOf(b); const c = ca && cb ? ca.map((x, k) => x + (cb[k] - x) * sv) : ca || cb; return c ? [Math.atan2(pos[i * 3 + 2] - az, pos[i * 3] - ax), pos[i * 3 + 1], c] : null; }).filter(Boolean).sort((p, q) => p[0] - q[0]);
                const L = ring.length;
                if (L > 8) {
                    ring = ring.map((e, k) => { const c = [0, 0, 0]; for (let d = -2; d <= 2; d++) { const o = ring[(k + d + L) % L][2]; for (let j = 0; j < 3; j++) c[j] += o[j] / 5; } return [e[0], e[1], c]; });
                    const at = ang => { let k = ring.findIndex(e => e[0] >= ang); if (k < 0) k = 0; const j = (k + L - 1) % L, r0 = ring[j], r1 = ring[k]; let span = r1[0] - r0[0]; if (span <= 0) span += 2 * Math.PI; let e = ang - r0[0]; if (e < 0) e += 2 * Math.PI; const f = Math.min(1, e / span);
                        return { y: r0[1] + (r1[1] - r0[1]) * f, c: [0, 1, 2].map(k2 => r0[2][k2] + (r1[2][k2] - r0[2][k2]) * f) }; };
                    NC = new Float32Array(n * 3); NW = new Float32Array(n);
                    for (let i = 0; i < n; i++) { if (pos[i * 3 + 1] > origin[1] - 0.9 * E) continue; const g = at(Math.atan2(pos[i * 3 + 2] - az, pos[i * 3] - ax)), w = 1 - smooth(0, 0.3 * E, pos[i * 3 + 1] - g.y); if (w <= 0) continue;
                        NW[i] = w; for (let k = 0; k < 3; k++) NC[i * 3 + k] = g.c[k] * w; }
                }
            }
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
                    const lipFrontTri = lipFront[v0] || lipFront[v1] || lipFront[v2];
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
                            let keep = SD[so + 3] < 128 || SD[so] + SD[so + 1] + SD[so + 2] < 24 ? 0 : 1 - Math.min(1, (1 - fMin) * 12);
                            // (Not round the mouth, on the face's front: MakeHuman's picture has its own lips painted, and where they
                            // fell off this head's, the upper lip's edge came out mottled, pink patches over it. This head's own
                            // lips' picture alone draws them there.)
                            // (Not below the jaw: the neck in the plain skin tone, measured at the ring. MakeHuman's picture
                            // there has its own neck's and collarbone's painted shading, which on this neck, stretched down to
                            // the ring, came out in pale streaks.)
                            // (By its height in the head's own shape: as it stands, where the neck is carried onto a muscular body's the
                            // fade was pressed thin and showed as a jagged line round the back of the neck.)
                            if (keep > 0) keep *= smooth(-1.12, -1.0, head.P[v0 * 3 + 1] * w0 + head.P[v1 * 3 + 1] * w1 + head.P[v2 * 3 + 1] * w2);
                            // (Below the lower lip further, to 2.6 lip heights: on a face whose lips lie higher than MakeHuman's,
                            // an East Asian man's, MakeHuman's painted lower lip fell on the chin under ours in a red band.)
                            if (keep > 0 && lipFrontTri) { const u = Math.abs(((lu0 * w0 + lu1 * w1 + lu2 * w2) * 2 - 1) * LIP.U), sv = LIP.V - (lv0 * w0 + lv1 * w1 + lv2 * w2) * 2 * LIP.V, v = Math.abs(sv);
                                keep *= 1 - (1 - smooth(1.15, 1.5, u)) * (1 - (sv < 0 ? smooth(2.6, 2.95, v) : smooth(1.3, 1.8, v))); }
                            if (keep > 0) {
                                r0 *= 1 + (Math.max(0.35, Math.min(1.6, SD[so] / 255 * sInv[0])) - 1) * keep;
                                r1 *= 1 + (Math.max(0.35, Math.min(1.6, SD[so + 1] / 255 * sInv[1])) - 1) * keep;
                                r2 *= 1 + (Math.max(0.35, Math.min(1.6, SD[so + 2] / 255 * sInv[2])) - 1) * keep;
                            }
                        }
                        r0 *= f0; r1 *= f1; r2 *= f2;
                        // On dark skin the lips toward a muted rose-brown, the more the darker the skin (their picture darkens the skin's
                        // own color, and on a Sub-Saharan African face the lips came out the skin's brown, hard to tell from it).
                        if (fMin < 0.985) { const dark = 1 - smooth(0.22, 0.48, 0.3 * sc[0] + 0.55 * sc[1] + 0.15 * sc[2]), a = smooth(0.985, 0.86, fMin) * dark * 0.45;
                            if (a > 0) { r0 += (0.5 * (0.7 + 0.3 * f0) - r0) * a; r1 += (0.29 * (0.7 + 0.3 * f1) - r1) * a; r2 += (0.27 * (0.7 + 0.3 * f2) - r2) * a; } }
                        if (NW) { const nw = NW[v0] * w0 + NW[v1] * w1 + NW[v2] * w2;
                            if (nw > 0) { r0 = r0 * (1 - nw) + NC[v0 * 3] * w0 + NC[v1 * 3] * w1 + NC[v2 * 3] * w2; r1 = r1 * (1 - nw) + NC[v0 * 3 + 1] * w0 + NC[v1 * 3 + 1] * w1 + NC[v2 * 3 + 1] * w2; r2 = r2 * (1 - nw) + NC[v0 * 3 + 2] * w0 + NC[v1 * 3 + 2] * w1 + NC[v2 * 3 + 2] * w2; } }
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
                        if (anyIn) { const ins = smooth(0.1, 0.55, I0 * w0 + I1 * w1 + I2 * w2) * 0.97;   // (darker sooner: the lips' inner faces lip-colored up to where the mouth's inside is cut off, its edge showed in steps)
                           if (ins > 0) { r0 += (DK0 - r0) * ins; r1 += (DK1 - r1) * ins; r2 += (DK2 - r2) * ins; } }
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
                // The mouth's inside in front of the teeth is left out (the scan's mouth has folds there, where a mouth has
                // none, and they stood in front of the teeth as it opened), at each place across the mouth by the teeth's
                // front there (2 mm strips), and its deep pocket past 8 mm (the mouth of its own behind the teeth stands in).
                const frontAt = new Map(), TB = 0.002;
                for (const part of parts) if (part.name === 'Teeth' && part.positions) { const T = part.positions; for (let i = 0; i < T.length; i += 3) { const k = Math.round((T[i] - origin[0]) / TB); frontAt.set(k, Math.max(frontAt.get(k) ?? -Infinity, T[i + 2])); } }
                const teethAt = x => { const k = Math.round((x - origin[0]) / TB); let f = -Infinity; for (let j = -1; j <= 1; j++) f = Math.max(f, frontAt.get(k + j) ?? -Infinity); return f; };
                // (Only what is hidden while the mouth is shut: left out where seen, a fleck of tooth showed through the lips.)
                const deepIn = v => INSIDE[v] > 0.6 && BEH[v] > 0.008;
                const beforeTeeth = v => INSIDE[v] > 0.6 && BEH[v] > 0.001 && pos[v * 3 + 2] > teethAt(pos[v * 3]) - 0.003;
                // (Never what shows from the front with the mouth shut, looking straight in: the scan's lips barely part at
                // the middle, and with thinner lips, an East Asian face's, the slit showed straight through where the
                // lining behind it was left out.)
                const SC = 0.002, front2 = new Map();
                for (let t = 0; t < index.length; t += 3) { const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3; if (Math.min(pos[a + 1], pos[b + 1], pos[c + 1]) > mouth.y0 + 0.1 * E || Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) < mouth.y0 - 0.12 * E) continue;
                    const x0 = Math.floor(Math.min(pos[a], pos[b], pos[c]) / SC), x1 = Math.floor(Math.max(pos[a], pos[b], pos[c]) / SC), y0 = Math.floor(Math.min(pos[a + 1], pos[b + 1], pos[c + 1]) / SC), y1 = Math.floor(Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) / SC);
                    if (x1 - x0 > 8 || y1 - y0 > 8) continue;
                    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = x * 100003 + y; let l = front2.get(k); if (!l) front2.set(k, l = []); l.push(t); } }
                const firstHit = (x, y) => { let best = -1, bz = -Infinity; for (const t of front2.get(Math.floor(x / SC) * 100003 + Math.floor(y / SC)) || []) {
                    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3, den = (pos[b + 1] - pos[c + 1]) * (pos[a] - pos[c]) + (pos[c] - pos[b]) * (pos[a + 1] - pos[c + 1]); if (Math.abs(den) < 1e-14) continue;
                    const w0 = ((pos[b + 1] - pos[c + 1]) * (x - pos[c]) + (pos[c] - pos[b]) * (y - pos[c + 1])) / den, w1 = ((pos[c + 1] - pos[a + 1]) * (x - pos[c]) + (pos[a] - pos[c]) * (y - pos[c + 1])) / den, w2 = 1 - w0 - w1;
                    if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue; const z = w0 * pos[a + 2] + w1 * pos[b + 2] + w2 * pos[c + 2]; if (z > bz) { bz = z; best = t; } } return best; };
                const seenShut = t => { const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
                    for (const [wa, wb, wc] of [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]]) if (firstHit(pos[a] * wa + pos[b] * wb + pos[c] * wc, pos[a + 1] * wa + pos[b + 1] * wb + pos[c + 1] * wc) === t) return true;
                    return false; };
                const corner = new Map(), cP = [], cN = [], cU = [], cJ = [], cW = [], cI = [], cS = [];
                for (let t = 0; t < index.length; t += 3) {
                    // (All three corners: by two, triangles where the closed lips meet went, and tooth tips showed through.)
                    if (((beforeTeeth(index[t]) && beforeTeeth(index[t + 1]) && beforeTeeth(index[t + 2])) || (deepIn(index[t]) && deepIn(index[t + 1]) && deepIn(index[t + 2]))) && !seenShut(t)) continue;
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
                // Which lip each point near the mouth follows: the lip whose copy of the line where they meet it reaches over
                // this head's own surface (within 1 cm), never across that line; reached from both (round the corners), or
                // from neither, as before. (By a curve fitted to that line, points of the lower lip near the corners fell on
                // the upper lip's side, rose with it as the face smiled, and the lower lip's inner edge folded into steps.)
                let lipSides = data.lipSide ? Int8Array.from(cS) : null;
                if (lipSides) {
                    const m = cP.length / 3, at = new Map(), same = new Int32Array(m);
                    for (let i = 0; i < m; i++) { const k = cP[i * 3].toFixed(5) + ',' + cP[i * 3 + 1].toFixed(5) + ',' + cP[i * 3 + 2].toFixed(5) + ',' + (cS[i] || 0); const o = at.get(k); same[i] = o === undefined ? (at.set(k, i), i) : o; }
                    const nb = new Map(); for (let t = 0; t < cI.length; t += 3) for (let j = 0; j < 3; j++) { const a = same[cI[t + j]]; let l = nb.get(a); if (!l) nb.set(a, l = new Set()); l.add(same[cI[t + (j + 1) % 3]]); l.add(same[cI[t + (j + 2) % 3]]); }
                    const reach = sd => { const seen = new Map(), queue = []; for (let i = 0; i < m; i++) if (cS[i] === sd && same[i] === i) { seen.set(i, i); queue.push(i); }
                        for (let qi = 0; qi < queue.length; qi++) { const a = queue[qi], o = seen.get(a); for (const b of nb.get(a) || []) { if (seen.has(b) || (cS[b] && cS[b] !== sd)) continue;
                            if (Math.hypot(cP[b * 3] - cP[o * 3], cP[b * 3 + 1] - cP[o * 3 + 1], cP[b * 3 + 2] - cP[o * 3 + 2]) > 0.01) continue; seen.set(b, o); queue.push(b); } }
                        return seen; };
                    const up = reach(1), low = reach(-1);
                    for (let i = 0; i < m; i++) { if (cS[i]) continue; const r = same[i], a = up.has(r), b = low.has(r); lipSides[i] = a && !b ? 1 : b && !a ? -1 : 0; }
                }
                swap.interpolation = followMap(swap.positions, lipSides); swap.followSkin = true;
                // Where expressions even its move over the surface (RRCharacterExpressions' `evenMove`): under the jaw, down
                // to well above the join (from 0.78 eye-to-chin at the sides and back, where the jaw's line is higher, 0.88 in front; to 1.3: to 1.2, a heavy double chin, lower, folded in a sharp line as the mouth opened); and where they keep its shading as built (`keepShade`): its lowest band, by the join (evened at the join, it parted from the body's skin there in a line).
                { const m = cP.length / 3, em = new Float32Array(m); const ks = new Float32Array(m); for (let i = 0; i < m; i++) { const q = (cP[i * 3 + 1] - origin[1]) / E; const bk = 1 - smooth(origin[2] - 0.1 * E, origin[2] + 0.15 * E, cP[i * 3 + 2]), t0 = -0.88 + 0.1 * bk; em[i] = smooth(t0, t0 - 0.1, q) * (1 - smooth(-1.26 + lift, -1.36 + lift, q)); ks[i] = smooth(-1.18 + lift, -1.3 + lift, q); } swap.evenMove = em; swap.keepShade = ks; }
                // The mouth's lining moves with its own lip: each point inside the mouth (the lips' cut through it too)
                // follows what the nearest point of its lip's cut at the front follows, more so further in. (By the
                // MakeHuman points nearest it, its mouth's lining shaped otherwise, the cut inside the lower lip spiked up
                // between the lower teeth as the mouth opened.)
                if (data.lipSide && mouth) {
                    const m = cP.length / 3, dataOf = new Int32Array(m);
                    for (const [k, at] of corner) dataOf[at] = Math.floor(k / 65536);
                    const edge = [[], []];
                    for (let i = 0; i < m; i++) if (cS[i] && LIN[dataOf[i]] < 0.05) edge[cS[i] > 0 ? 0 : 1].push(i);
                    const Fm = swap.interpolation, offs = [0], vs = [], ws = [];
                    for (let i = 0; i < m; i++) {
                        const own = []; for (let j = Fm.offsets[i]; j < Fm.offsets[i + 1]; j++) own.push([Fm.vertices[j], Fm.weights[j]]);
                        const t = smooth(0.05, 0.4, LIN[dataOf[i]]);   // (by the lips' outline alone: by the wider darkening round it, the lower lip's inner edge followed the lips' line point by point and folded into steps)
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
                // Down the neck it moves as the body's skin under it moves: from 1.05 eye-to-chin under the eyes to the join
                // each point follows more of the body's points at its nearest place on the drawn body (their triangle,
                // by its place in it), wholly at the join. (By MakeHuman's head skin alone, the neck under the jaw went
                // with the jaw as the mouth opened while the body's neck stayed, and a ragged step opened between them.)
                {
                    const m = cP.length / 3, BI0 = pack.body.index, G = 0.01, grid = new Map(), gk = (x, y, z) => x * 73856093 ^ y * 19349663 ^ z * 83492791;
                    const top = origin[1] - (1.05 - lift * 0.3) * E, low = origin[1] - (1.3 - lift) * E;
                    for (let t = 0; t < BI0.length; t += 3) { const a = src[BI0[t]], b = src[BI0[t + 1]], c = src[BI0[t + 2]];
                        if (Math.max(S[a * 3 + 1], S[b * 3 + 1], S[c * 3 + 1]) < origin[1] - 1.7 * E || Math.min(S[a * 3 + 1], S[b * 3 + 1], S[c * 3 + 1]) > top + 0.03) continue;
                        if (hid(a, b, c)) continue;
                        const k = gk(Math.floor((S[a * 3] + S[b * 3] + S[c * 3]) / 3 / G), Math.floor((S[a * 3 + 1] + S[b * 3 + 1] + S[c * 3 + 1]) / 3 / G), Math.floor((S[a * 3 + 2] + S[b * 3 + 2] + S[c * 3 + 2]) / 3 / G));
                        let l = grid.get(k); if (!l) grid.set(k, l = []); l.push([a, b, c]); }
                    const ar = (u, v, w) => Math.hypot((v[1] - u[1]) * (w[2] - u[2]) - (v[2] - u[2]) * (w[1] - u[1]), (v[2] - u[2]) * (w[0] - u[0]) - (v[0] - u[0]) * (w[2] - u[2]), (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]));
                    const Fm = swap.interpolation, offs = [0], vs = [], ws = [];
                    for (let i = 0; i < m; i++) {
                        const own = []; for (let j = Fm.offsets[i]; j < Fm.offsets[i + 1]; j++) own.push([Fm.vertices[j], Fm.weights[j]]);
                        const px = cP[i * 3], py = cP[i * 3 + 1], pz = cP[i * 3 + 2], t = smooth(top, low, py);
                        let out = own;
                        if (t > 0) {
                            let best = null, bd = Infinity, bq = null;
                            const gx = Math.floor(px / G), gy = Math.floor(py / G), gz = Math.floor(pz / G);
                            for (let rr = 1; rr <= 3 && !best; rr++) for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) for (const tri of grid.get(gk(gx + a, gy + b, gz + c)) || []) {
                                const A = tri.map(v => [S[v * 3], S[v * 3 + 1], S[v * 3 + 2]]), q = closestOnTri([px, py, pz], A[0], A[1], A[2]), d = (q[0] - px) ** 2 + (q[1] - py) ** 2 + (q[2] - pz) ** 2;
                                if (d < bd) { bd = d; best = tri; bq = q; } }
                            if (best) {
                                const A = best.map(v => [S[v * 3], S[v * 3 + 1], S[v * 3 + 2]]), tot = ar(A[0], A[1], A[2]) || 1e-12;
                                const w = [ar(bq, A[1], A[2]) / tot, ar(A[0], bq, A[2]) / tot, ar(A[0], A[1], bq) / tot], wsum = w[0] + w[1] + w[2] || 1;
                                out = own.map(([v, x]) => [v, x * (1 - t)]); for (let j = 0; j < 3; j++) out.push([best[j], w[j] / wsum * t]);
                            }
                        }
                        for (const [v, x] of out) { vs.push(v); ws.push(x); }
                        offs.push(vs.length);
                    }
                    swap.interpolation = { offsets: Uint32Array.from(offs), vertices: Int32Array.from(vs), weights: Float32Array.from(ws) };
                }
                // Each point's following evened with its neighbours' (eight passes, each half its own and half theirs, the
                // eight strongest kept), where `band` says: under the jaw and down the neck, so the throat stretches evenly
                // from the jaw that moves to the neck that stays; the lips themselves, each
                // on its own side of the line where they meet (along the lower lip's inner edge neighbouring points 2 mm
                // apart moved 4 and 8 mm, a sawtooth of folds as the face laughed); at the corners of the mouth near where
                // the lips meet, and up and down the mouth's inside walls toward the corners, so they stretch smoothly as the mouth opens. (Each by its own four nearest points, the skin under
                // the chin bunched in lumps, and points at the corners, some following the upper lip and some the lower,
                // tore the corners into a sawtooth.)
                {
                    const m = cP.length / 3, I = Uint32Array.from(cI), nb = Array.from({ length: m }, () => new Set());
                    for (let t = 0; t < I.length; t += 3) for (let j = 0; j < 3; j++) { nb[I[t + j]].add(I[t + (j + 1) % 3]); nb[I[t + j]].add(I[t + (j + 2) % 3]); }
                    // (Copies of one point, split for the picture, as one.)
                    const at = new Map(); for (let i = 0; i < m; i++) { const k = cP[i * 3].toFixed(5) + ',' + cP[i * 3 + 1].toFixed(5) + ',' + cP[i * 3 + 2].toFixed(5) + ',' + (cS[i] || 0); const o = at.get(k); if (o === undefined) at.set(k, i); else { for (const x of nb[i]) nb[o].add(x); nb[i] = nb[o]; } }   // (never the two lips' copies of the line where they meet as one: evened across it, the lips would close)
                    const dataOfC = new Int32Array(m); for (const [k, at] of corner) dataOfC[at] = Math.floor(k / 65536);
                    const band = new Float32Array(m); for (let i = 0; i < m; i++) { const q = (cP[i * 3 + 1] - origin[1]) / E; band[i] = smooth(-0.85, -1.0, q) * (1 - smooth(-1.2 + lift, -1.3 + lift, q));
                        if (mouth) { const dx = cP[i * 3] - origin[0], u = Math.abs(dx) / mouth.half, dy = Math.abs(cP[i * 3 + 1] - (mouth.y0 + mouth.c * dx * dx)) / (0.08 * E); band[i] = Math.max(band[i], (1 - smooth(1.0, 1.25, u)) * (1 - smooth(1.5, 2.5, dy)) * 0.8, smooth(0.75, 0.95, u) * (1 - smooth(1.3, 1.6, u)) * (1 - smooth(0.5, 1, dy)), INSIDE[dataOfC[i]] > 0.5 ? smooth(0.55, 0.8, u) * (1 - smooth(1.5, 2.5, dy)) : 0); } }
                    let maps = Array.from({ length: m }, (_, i) => { const o = new Map(); for (let j = swap.interpolation.offsets[i]; j < swap.interpolation.offsets[i + 1]; j++) o.set(swap.interpolation.vertices[j], (o.get(swap.interpolation.vertices[j]) || 0) + swap.interpolation.weights[j]); return o; });
                    for (let pass = 0; pass < 8; pass++) {
                        maps = maps.map((own, i) => {
                            const a = band[i]; if (a <= 0 || !nb[i].size) return own;
                            const o = new Map(); for (const [v, w] of own) o.set(v, w * (1 - 0.5 * a));
                            const k = 0.5 * a / nb[i].size; for (const j of nb[i]) for (const [v, w] of maps[j]) o.set(v, (o.get(v) || 0) + w * k);
                            const top = [...o].sort((p, q) => q[1] - p[1]).slice(0, 8), sum = top.reduce((x, e) => x + e[1], 0) || 1;
                            return new Map(top.map(([v, w]) => [v, w / sum]));
                        });
                    }
                    const offs = [0], vs = [], ws = []; for (const o of maps) { for (const [v, w] of o) { vs.push(v); ws.push(w); } offs.push(vs.length); }
                    swap.interpolation = { offsets: Uint32Array.from(offs), vertices: Int32Array.from(vs), weights: Float32Array.from(ws) };
                }
                // Under a garment that hides the skin (a closed helmet, a mask), this head's skin there too: a triangle whose
                // corners follow only hidden MakeHuman points is left out (the whole head was drawn inside a power
                // helmet), and the painted eyes when all of theirs are.
                if (st.hidden && st.hidden.size) {
                    const goneBy = Fm => { const g = new Uint8Array(Fm.offsets.length - 1); for (let i = 0; i < g.length; i++) { let all = Fm.offsets[i + 1] > Fm.offsets[i]; for (let j = Fm.offsets[i]; j < Fm.offsets[i + 1] && all; j++) if (!st.hidden.has(Fm.vertices[j])) all = false; g[i] = all ? 1 : 0; } return g; };
                    const g = goneBy(swap.interpolation), J = swap.index, kept = [];
                    // (Not an ear that can be seen: MakeHuman's are smaller and flatter, hidden under a hood that leaves
                    // these in its opening, and left out they showed the hood's inside through holes. Seen: from some of
                    // its points a line forward, outward or between escapes the garments worn; a closed helmet's ears,
                    // sealed in, still go.)
                    if (data.ears && data.ears.length) {
                        const G = []; for (let k = 2; k < parts.length; k++) { const p = parts[k]; if (!p.positions || !p.index || p.headSwap || p.grownOnHead || p.kind === 'teeth' || p.kind === 'eye') continue; G.push(p); }
                        const blocked = (o, d) => { for (const p of G) { const P = p.positions, I = p.index; for (let t = 0; t < I.length; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
                            const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]], pv = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2]; if (Math.abs(det) < 1e-12) continue;
                            const tv = [o[0] - P[a], o[1] - P[a + 1], o[2] - P[a + 2]], u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) / det; if (u < 0 || u > 1) continue;
                            const qv = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]], w = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) / det; if (w < 0 || u + w > 1) continue;
                            if ((e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det > 0.001) return true; } } return false; };
                        const earSet = new Set(data.ears), seen = { 1: false, '-1': false };
                        for (const sd of [1, -1]) { const pts = data.ears.filter(v => Math.sign(pos[v * 3] - origin[0]) === sd); for (let j = 0; j < pts.length && !seen[sd]; j += 6) { const v = pts[j], o = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
                            for (const d of [[0, 0, 1], [sd, 0, 0], [sd * 0.7071, 0, 0.7071]]) if (!blocked(o, d)) { seen[sd] = true; break; } } }
                        for (const [k, at] of corner) { const v = Math.floor(k / 65536); if (earSet.has(v) && seen[Math.sign(pos[v * 3] - origin[0])]) g[at] = 0; }
                    }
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
            // Over the ears, never through them, as for the hair above: a worn point within an ear's outline seen from the
            // side, between the ear's outer face and 25 mm inside it, goes out to 3 mm over that face. (Made over
            // MakeHuman's flatter ears, a hood's sides passed through these, an ear showing in its opening with the cloth
            // coming through it.)
            if (earOut) for (let i = 0; i < P.length; i += 3) { const dx = P[i] - origin[0], o = earOut.get(earKey(Math.sign(dx), P[i + 1], P[i + 2])); if (o === undefined) continue;
                const ax = Math.abs(dx); if (ax < o + 0.003 && ax > o - 0.025) { P[i] = origin[0] + Math.sign(dx) * (o + 0.003); moved++; } }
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
    api._neckSeam = neckSeam;
    root.RRCharacterHeadSwap = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
