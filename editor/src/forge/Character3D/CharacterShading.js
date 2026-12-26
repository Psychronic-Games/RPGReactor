/**
 * RRCharacterShading - ambient occlusion baked into a character's vertices.
 *
 * Creases, armpits, the eye sockets, under the chin, a collar over the neck,
 * hair over the scalp: places light reaches less are darkened in the
 * vertex colors, which the game's lit materials multiply with the pictures,
 * so the depth shows whatever lights the scene has.
 *
 * Each vertex stands for a small disk of the surface (a third of the area
 * of its triangles). A receiver is shaded by every disk near it that lies
 * in front of it, by the solid angle that disk fills (Bunnell's disk
 * approximation); a second pass lets shaded disks shade less, so deep
 * creases do not go black. Neighbors are found through a grid, so the
 * whole character takes a fraction of a second.
 */
(function(root) {
    'use strict';

    /** Area each vertex stands for: a third of each of its triangles. */
    function vertexAreas(part) {
        const P = part.positions, I = part.index, A = new Float32Array(P.length / 3);
        for (let t = 0; t < I.length; t += 3) {
            const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
            const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
            const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
            const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
            const area = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz) / 3;
            A[I[t]] += area; A[I[t + 1]] += area; A[I[t + 2]] += area;
        }
        return A;
    }

    /**
     * Occlusion per vertex of every part: { [partIndex]: Float32Array (1 lit .. 0 dark) }.
     * `options`: radius (meters reached, 0.12), strength (1), floor (how dark at most, 0.35).
     */
    function ambientOcclusion(parts, options) {
        // Gentle: creases deepen, never go dirty (under a bust, the collarbones, the elbows).
        const o = Object.assign({ radius: 0.08, strength: 0.72, floor: 0.8, step: 4 }, options);
        // Every vertex of every part as one cloud: position, normal, area.
        // Parts that shade nothing and are shaded by nothing (fine body hair) are left out.
        parts = parts.map(p => (p.noShade ? Object.assign({}, p, { positions: new Float32Array(0), normals: new Float32Array(0), index: new Uint32Array(0) }) : p));
        let total = 0;
        for (const p of parts) total += p.positions.length / 3;
        const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), area = new Float32Array(total), two = new Uint8Array(total);
        const starts = [];
        let at = 0;
        for (const p of parts) {
            starts.push(at);
            pos.set(p.positions, at * 3);
            nrm.set(p.normals, at * 3);
            area.set(vertexAreas(p), at);
            // A double-sided sheet (a cape, a skirt, a wing) shades from both its faces.
            if (p.doubleSided) two.fill(1, at, at + p.positions.length / 3);
            at += p.positions.length / 3;
        }
        // The grid.
        const cell = o.radius, inv = 1 / cell;
        // One key per cell, exactly (±4096 cells, ±327 m at the default radius). A hashed key gave most cells' lists to
        // several cells (371 of 399 on one character), and a receiver near two of them read a list, and was shaded by
        // its vertices, twice: creases came out darker than the disks say (owner's ruling B4, 2026-11-07).
        const key = (x, y, z) => ((x + 4096) * 8192 + (y + 4096)) * 8192 + (z + 4096);
        // Every `step`-th vertex shades, standing for the area of the ones it skips: the receivers stay
        // every vertex, the cost falls by the step.
        const grid = new Map();
        for (let i = 0; i < total; i += o.step) {
            const k = key(Math.floor(pos[i * 3] * inv), Math.floor(pos[i * 3 + 1] * inv), Math.floor(pos[i * 3 + 2] * inv));
            let list = grid.get(k);
            if (!list) grid.set(k, list = []);
            list.push(i);
        }
        const r2max = o.radius * o.radius;
        const pass = (weight, step) => {
            const out = new Float32Array(total);
            for (let i = 0; i < total; i += step) {
                const px = pos[i * 3], py = pos[i * 3 + 1], pz = pos[i * 3 + 2];
                const nx = nrm[i * 3], ny = nrm[i * 3 + 1], nz = nrm[i * 3 + 2];
                const cx = Math.floor(px * inv), cy = Math.floor(py * inv), cz = Math.floor(pz * inv);
                let occ = 0;
                for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
                    const list = grid.get(key(cx + a, cy + b, cz + c));
                    if (!list) continue;
                    for (let q = 0; q < list.length; q++) {
                        const j = list[q];
                        if (j === i) continue;
                        const dx = pos[j * 3] - px, dy = pos[j * 3 + 1] - py, dz = pos[j * 3 + 2] - pz;
                        const d2 = dx * dx + dy * dy + dz * dz;
                        if (d2 > r2max || d2 < 1e-10) continue;
                        const d = Math.sqrt(d2);
                        // The disk must lie in front of the receiver.
                        const cr = (nx * dx + ny * dy + nz * dz) / d;
                        if (cr <= 0.05) continue;
                        let ce = -(nrm[j * 3] * dx + nrm[j * 3 + 1] * dy + nrm[j * 3 + 2] * dz) / d;
                        if (two[j]) ce = Math.abs(ce);
                        else ce = Math.max(0, ce) * 0.75 + 0.25;
                        const solid = 1 - 1 / Math.sqrt(1 + area[j] * o.step / (Math.PI * (d2 + 0.00004)));
                        // Fade toward the radius, so the grid's reach leaves no edge.
                        const fade = 1 - d2 / r2max;
                        occ += solid * ce * Math.min(1, 4 * cr) * fade * (weight ? weight[j] : 1);
                    }
                }
                out[i] = occ;
            }
            return out;
        };
        const first = pass(null, o.step);
        const lit = new Float32Array(total);
        for (let i = 0; i < total; i += o.step) lit[i] = Math.max(0, 1 - first[i] * o.strength);
        const second = pass(lit, 1);
        const result = {};
        parts.forEach((p, k) => {
            const n = p.positions.length / 3, ao = new Float32Array(n);
            for (let v = 0; v < n; v++) ao[v] = Math.max(o.floor, Math.min(1, 1 - second[starts[k] + v] * o.strength));
            // Smooth AO across coarse cloth/garment triangles (normal-aware & UV-seam welded) so shadow boundaries
            // under lapels, jacket hems, pockets, and collars transition softly instead of stepping along triangle edges.
            if (p.doubleSided && p.index && p.index.length && n > 3) smoothPartAO(p, ao, 2);
            result[k] = ao;
        });
        return result;
    }

    /** Normal-aware, seam-welded Laplacian AO smoothing for double-sided cloth/garment parts. */
    function smoothPartAO(part, ao, passes) {
        const P = part.positions, N = part.normals, I = part.index, n = ao.length;
        if (!P || !N || !I || n <= 3) return;
        // Weld coincident vertices (UV seams) via 0.2 mm integer buckets so smoothing crosses chart seams cleanly.
        const posKey = new Map();
        const canon = new Int32Array(n);
        let nc = 0;
        for (let v = 0; v < n; v++) {
            const v3 = v * 3;
            const kx = Math.round(P[v3] * 5000), ky = Math.round(P[v3 + 1] * 5000), kz = Math.round(P[v3 + 2] * 5000);
            const k = ((kx + 32768) * 65536 + (ky + 32768)) * 65536 + (kz + 32768);
            let id = posKey.get(k);
            if (id === undefined) { id = nc++; posKey.set(k, id); }
            canon[v] = id;
        }
        // Build unique canonical adjacency edges weighted by vertex normal agreement (keeps sharp folds/hems crisp).
        const cAO = new Float32Array(nc), cCnt = new Float32Array(nc);
        const cNx = new Float32Array(nc), cNy = new Float32Array(nc), cNz = new Float32Array(nc);
        for (let v = 0; v < n; v++) {
            const id = canon[v], v3 = v * 3;
            cAO[id] += ao[v]; cCnt[id]++;
            cNx[id] += N[v3]; cNy[id] += N[v3 + 1]; cNz[id] += N[v3 + 2];
        }
        for (let c = 0; c < nc; c++) {
            const inv = 1 / (cCnt[c] || 1);
            cAO[c] *= inv;
            const nx0 = cNx[c], ny0 = cNy[c], nz0 = cNz[c];
            const nl = Math.sqrt(nx0 * nx0 + ny0 * ny0 + nz0 * nz0) || 1;
            cNx[c] /= nl; cNy[c] /= nl; cNz[c] /= nl;
        }
        const adjCount = new Int32Array(nc);
        const tl = I.length;
        for (let t = 0; t < tl; t += 3) {
            const a = canon[I[t]], b = canon[I[t + 1]], c = canon[I[t + 2]];
            if (a !== b) { adjCount[a]++; adjCount[b]++; }
            if (b !== c) { adjCount[b]++; adjCount[c]++; }
            if (c !== a) { adjCount[c]++; adjCount[a]++; }
        }
        const off = new Int32Array(nc + 1);
        for (let c = 0; c < nc; c++) off[c + 1] = off[c] + adjCount[c];
        const nb = new Int32Array(off[nc]);
        const cur = off.slice(0, nc);
        for (let t = 0; t < tl; t += 3) {
            const a = canon[I[t]], b = canon[I[t + 1]], c = canon[I[t + 2]];
            if (a !== b) { nb[cur[a]++] = b; nb[cur[b]++] = a; }
            if (b !== c) { nb[cur[b]++] = c; nb[cur[c]++] = b; }
            if (c !== a) { nb[cur[c]++] = a; nb[cur[a]++] = c; }
        }
        let src = cAO, dst = new Float32Array(nc);
        for (let pass = 0; pass < passes; pass++) {
            for (let c = 0; c < nc; c++) {
                const s0 = off[c], s1 = off[c + 1];
                const nx = cNx[c], ny = cNy[c], nz = cNz[c];
                let sum = src[c] * 1.25, wsum = 1.25;
                for (let q = s0; q < s1; q++) {
                    const u = nb[q];
                    const nd = nx * cNx[u] + ny * cNy[u] + nz * cNz[u];
                    if (nd <= 0.65) continue;
                    const w = (nd - 0.65) * 2.857;
                    sum += src[u] * w;
                    wsum += w;
                }
                dst[c] = sum / wsum;
            }
            const tmp = src; src = dst; dst = tmp;
        }
        for (let v = 0; v < n; v++) ao[v] = src[canon[v]];
    }

    /**
     * The occlusion laid into the parts' colors: a part with a picture gets
     * gray vertex colors (the picture is multiplied by them), a part with
     * vertex colors has them darkened, a part with one color gets that color
     * shaded per vertex. Returns new parts.
     */
    function applyOcclusion(parts, ao) {
        const linear = hex => {
            const n = parseInt(String(hex || '#bbbbbb').slice(1), 16);
            const f = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
            return [f(((n >> 16) & 255) / 255), f(((n >> 8) & 255) / 255), f((n & 255) / 255)];
        };
        const shaded = parts.map((p, k) => {
            const a = ao[k];
            if (!a || p.noShade || a.length !== p.positions.length / 3) return p;
            const n = p.positions.length / 3, colors = new Float32Array(n * 3);
            const base = p.colors || null, flat = !base && !p.texture ? linear(p.color) : [1, 1, 1];
            for (let v = 0; v < n; v++) for (let c = 0; c < 3; c++) colors[v * 3 + c] = (base ? base[v * 3 + c] : flat[c]) * a[v];
            const out = Object.assign({}, p, { colors, shaded: true });
            if (!p.texture) delete out.color;
            return out;
        });
        // A pigment overlay shares its underlying skin's occlusion, without casting it a second time.
        for (let k = 0; k < shaded.length; k++) if (shaded[k].shadeFrom) {
            const source = shaded.find(p => p.name === shaded[k].shadeFrom);
            if (source?.colors && source.positions.length === shaded[k].positions.length) {
                shaded[k] = Object.assign({}, shaded[k], { colors: Float32Array.from(source.colors), shaded: true });
            }
        }
        return shaded;
    }

    function bodyFirstIdx(pack) {
        if (pack._bodyFirstIdx) return pack._bodyFirstIdx;
        const src = pack.body.source;
        let count = pack.vertexCount;
        if (!(count > 0)) {
            count = 0;
            for (let i = 0; i < src.length; i++) if (src[i] >= count) count = src[i] + 1;
        }
        const first = new Int32Array(count).fill(-1);
        for (let i = 0; i < src.length; i++) { const v = src[i]; if (first[v] < 0) first[v] = i; }
        pack._bodyFirstIdx = first;
        return first;
    }

    /**
     * Smooth and deepen the body's underside shade, whether or not it has a
     * fine chest patch. The patch inherits that same field: shading its
     * denser mesh independently left dark lumps and a hard outside edge.
     */
    function chestFromBody(parts, ao, pack) {
        const bodyAt = parts.findIndex(p => p.name === 'Body'), chestAt = parts.findIndex(p => p.chestDetail && !p.decal);
        // Only a person's own body: an animal's, with fewer points, was filled with shade that is no number and drew black.
        if (!pack || bodyAt < 0 || !ao[bodyAt] || ao[bodyAt].length < pack.body.source.length) return;
        const at = bodyFirstIdx(pack), under = ao[bodyAt];
        // Filter the coarse underside's occlusion before transferring it to
        // the detail patch. Otherwise its alternating dark rows survive the
        // normal smoothing as a segmented band under a fuller bust.
        const Body = root.RRHumanBody;
        if (Body?.bustShadingMask) {
            const field = new Float32Array(pack.vertexCount * 3), mask = Body.bustShadingMask(pack);
            for (let v = 0; v < pack.vertexCount; v++) { const i = at[v]; field[v * 3] = i >= 0 ? under[i] : 1; }
            const soft = Body.bustGradient(pack, Body.relax(pack, field, 6));
            pack.body.source.forEach((v, i) => {
                // Deepen the same continuous field, with extra occlusion on
                // downward-facing skin. Its normals already follow the
                // regional gradient, so this adds no coarse triangle bands.
                const t = Math.max(0, Math.min(1, (-parts[bodyAt].normals[i * 3 + 1] - .10) / .70));
                const down = t * t * (3 - 2 * t), lit = Math.max(.8, Math.min(1, soft[v * 3]));
                const shade = Math.max(.70, 1 - (1 - lit) * 1.6 - .075 * down);
                under[i] += (shade - under[i]) * mask[v];
            });
        }
        if (chestAt < 0 || !ao[chestAt] || !parts[chestAt].interpolation) return;
        const { offsets, vertices, weights } = parts[chestAt].interpolation;
        for (let i = 0; i + 1 < offsets.length; i++) {
            let sum = 0, weight = 0;
            for (let j = offsets[i]; j < offsets[i + 1]; j++) { const k = at[vertices[j]]; if (k >= 0 && k < under.length) { sum += under[k] * weights[j]; weight += weights[j]; } }
            if (weight > 0) ao[chestAt][i] = sum / weight;
        }
    }

    /** The head's mask: toward its edge, the occlusion of the skin it lies on, so the baked shade carries across where the two meet. */
    function headFromBody(parts, ao, pack) {
        swappedHeadFromBody(parts, ao, pack);
        const bodyAt = parts.findIndex(p => p.name === 'Body'), headAt = parts.findIndex(p => p.name === 'Head skin');
        if (!pack || bodyAt < 0 || headAt < 0 || !ao[bodyAt] || !ao[headAt] || !parts[headAt].edge) return;
        const at = bodyFirstIdx(pack), { offsets, vertices, weights } = parts[headAt].interpolation, under = ao[bodyAt], edge = parts[headAt].edge;
        for (let i = 0; i + 1 < offsets.length; i++) {
            let sum = 0, weight = 0;
            for (let j = offsets[i]; j < offsets[i + 1]; j++) { const k = at[vertices[j]]; if (k >= 0 && k < under.length) { sum += under[k] * weights[j]; weight += weights[j]; } }
            // Soften only the sculpt's own shade. Softening the inherited
            // body shade after blending left a lighter, jagged patch edge.
            const own = 1 - (1 - ao[headAt][i]) * 0.45;
            ao[headAt][i] = weight > 0 ? own * edge[i] + (sum / weight) * (1 - edge[i]) : own;
            if (parts[headAt].tone) ao[headAt][i] *= parts[headAt].tone[i];
            const inner = parts[headAt].lidWall ? parts[headAt].lidWall[i] : 0;
            if (inner) ao[headAt][i] *= inner === 2 ? 0.45 : 0.42;     // the lid's wall, and a nostril's dark
        }
    }

    /**
     * A head of its own (RRCharacterHeadSwap's, `seamShade`): near its edge, the shade of the body's skin at the ring it
     * meets, fading to its own up the neck, so the join shows no step in the shade.
     */
    function swappedHeadFromBody(parts, ao, pack) {
        const bodyAt = parts.findIndex(p => p.name === 'Body'), headAt = parts.findIndex(p => p.name === 'Head' && p.seamShade);
        if (!pack || bodyAt < 0 || headAt < 0 || !ao[bodyAt] || !ao[headAt]) return;
        const { offsets, vertices, weights, fade } = parts[headAt].seamShade, under = ao[bodyAt], own = ao[headAt], at = bodyFirstIdx(pack);
        if (offsets.length !== own.length + 1) return;
        for (let i = 0; i < own.length; i++) {
            if (!(fade[i] > 0)) continue;
            let sum = 0, weight = 0;
            for (let j = offsets[i]; j < offsets[i + 1]; j++) { const k = at[vertices[j]]; if (k >= 0 && k < under.length && weights[j] > 0) { sum += under[k] * weights[j]; weight += weights[j]; } }
            if (weight > 0) own[i] += (sum / weight - own[i]) * fade[i];
        }
    }

    const api = { ambientOcclusion, applyOcclusion, vertexAreas, chestFromBody, headFromBody };
    root.RRCharacterShading = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
