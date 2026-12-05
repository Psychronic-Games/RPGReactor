/**
 * RRSurfaceRebake - a textured mesh rebuilt with far fewer triangles and a new
 * texture layout, its picture painted again from the original.
 *
 * A generated or scanned model is cut into thousands of small texture islands.
 * Each island's border is a seam: the same point stored twice, once per
 * island, so each side can carry its own texture coordinate. A reduction that
 * keeps the texture must keep every seam, and on such a model most vertices
 * are on one (209,128 of a 300,756-vertex prop), so it stops long before its
 * target: 488,186 triangles reached 347,945 and no further. Collapsing across
 * the seams instead makes triangles that span two islands and read the picture
 * between them: patches of another part's colour.
 *
 * So the shape and the picture are taken apart:
 *   1. the vertices are welded by position (the seams close) and the shape is
 *      reduced freely to the target by quadric edge collapse;
 *   2. the reduced shape is cut into a few large charts (faces that look the
 *      same way, each laid flat along its own direction) and the charts are
 *      packed into a square;
 *   3. every texel of that square finds the point of the reduced surface it
 *      covers, then the nearest point of the ORIGINAL surface, and takes the
 *      original picture's colour there;
 *   4. each vertex takes the original's shading normal at its nearest point.
 * The result looks like the original from where a game sees it: the same
 * outline within the reduction's error, the same colours in the same places.
 * What it loses is relief that existed only as triangles and was lit by the
 * game's lights (a bolt head, a groove); the picture of it stays.
 *
 * Opaque, rigid, single-texture surfaces only: a cut-out card (leaves, hair)
 * is its picture's alpha on a flat triangle and would be reduced to nothing,
 * and a skin's weights do not survive a free collapse. The caller checks.
 *
 * Plain typed arrays in and out; runs in the editor page, a worker and node.
 */
(function(root) {
    'use strict';

    function quadricDecimator() {
        if (root.RRQuadricDecimator) return root.RRQuadricDecimator;
        if (typeof require === 'function') {
            try { return require('./QuadricDecimator.js'); } catch (error) { return null; }
        }
        return null;
    }

    /** Vertices at the same position become one; triangles left with fewer than three corners go. */
    function weld(positions, indices) {
        const count = (positions.length / 3) | 0;
        const remap = new Uint32Array(count);
        const seen = new Map();
        const out = [];
        for (let i = 0; i < count; i++) {
            const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
            const key = x + ',' + y + ',' + z;
            let at = seen.get(key);
            if (at === undefined) { at = out.length / 3; seen.set(key, at); out.push(x, y, z); }
            remap[i] = at;
        }
        const tris = [];
        for (let t = 0; t + 2 < indices.length; t += 3) {
            const a = remap[indices[t]], b = remap[indices[t + 1]], c = remap[indices[t + 2]];
            if (a !== b && b !== c && a !== c) tris.push(a, b, c);
        }
        return { positions: new Float32Array(out), indices: new Uint32Array(tris) };
    }

    /**
     * A tree of boxes over a mesh's triangles, for nearest-point questions.
     * Split at the middle of the longest side of the triangles' centres (at
     * their median when that leaves a side empty); leaves of a few triangles.
     */
    function buildTree(positions, indices) {
        const triCount = (indices.length / 3) | 0;
        const order = new Uint32Array(triCount);
        const cx = new Float32Array(triCount), cy = new Float32Array(triCount), cz = new Float32Array(triCount);
        const normals = new Float32Array(triCount * 3);
        for (let t = 0; t < triCount; t++) {
            order[t] = t;
            const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3;
            cx[t] = (positions[a] + positions[b] + positions[c]) / 3;
            cy[t] = (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3;
            cz[t] = (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3;
            const abx = positions[b] - positions[a], aby = positions[b + 1] - positions[a + 1], abz = positions[b + 2] - positions[a + 2];
            const acx = positions[c] - positions[a], acy = positions[c + 1] - positions[a + 1], acz = positions[c + 2] - positions[a + 2];
            const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
            const len = Math.hypot(nx, ny, nz) || 1;
            normals[t * 3] = nx / len; normals[t * 3 + 1] = ny / len; normals[t * 3 + 2] = nz / len;
        }
        const LEAF = 6;
        const capacity = Math.max(1, 2 * Math.ceil(triCount / 2) + 8);
        const boxes = new Float32Array(capacity * 6);
        const left = new Int32Array(capacity), right = new Int32Array(capacity);
        const start = new Int32Array(capacity), size = new Int32Array(capacity);
        let nodes = 0;
        const stack = [[0, triCount, -1, 0]];
        while (stack.length) {
            const [from, to, parent, side] = stack.pop();
            const node = nodes++;
            if (parent >= 0) { if (side) right[parent] = node; else left[parent] = node; }
            let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
            let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity, cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;
            for (let i = from; i < to; i++) {
                const t = order[i];
                for (let k = 0; k < 3; k++) {
                    const v = indices[t * 3 + k] * 3, x = positions[v], y = positions[v + 1], z = positions[v + 2];
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
                }
                if (cx[t] < cMinX) cMinX = cx[t]; if (cx[t] > cMaxX) cMaxX = cx[t];
                if (cy[t] < cMinY) cMinY = cy[t]; if (cy[t] > cMaxY) cMaxY = cy[t];
                if (cz[t] < cMinZ) cMinZ = cz[t]; if (cz[t] > cMaxZ) cMaxZ = cz[t];
            }
            const o = node * 6;
            boxes[o] = minX; boxes[o + 1] = minY; boxes[o + 2] = minZ; boxes[o + 3] = maxX; boxes[o + 4] = maxY; boxes[o + 5] = maxZ;
            if (to - from <= LEAF) { left[node] = -1; right[node] = -1; start[node] = from; size[node] = to - from; continue; }
            const ex = cMaxX - cMinX, ey = cMaxY - cMinY, ez = cMaxZ - cMinZ;
            const centre = ex >= ey && ex >= ez ? cx : ey >= ez ? cy : cz;
            const middle = ex >= ey && ex >= ez ? (cMinX + cMaxX) / 2 : ey >= ez ? (cMinY + cMaxY) / 2 : (cMinZ + cMaxZ) / 2;
            let i = from, j = to - 1;
            while (i <= j) {
                if (centre[order[i]] < middle) i++;
                else { const swap = order[i]; order[i] = order[j]; order[j] = swap; j--; }
            }
            let cut = i;
            if (cut === from || cut === to) {
                // Every centre on one side (coincident triangles): halves by count.
                cut = (from + to) >> 1;
            }
            size[node] = 0; start[node] = 0;
            stack.push([cut, to, node, 1]);
            stack.push([from, cut, node, 0]);
        }
        return { positions, indices, order, normals, boxes, left, right, start, size, nodes };
    }

    /**
     * The nearest point of the tree's surface to (px,py,pz), into `hit`: {triangle, u, v, w, distance2} (the point is
     * u*A + v*B + w*C). `facing` (a unit normal, or null): triangles facing away from it are passed over, so a thin
     * shell's far side is not taken for its near one. `hit.triangle` on entry (>= 0) is tried first: neighbouring
     * questions have neighbouring answers. False when nothing was found (only with `facing`).
     */
    function nearest(tree, px, py, pz, facing, hit) {
        const positions = tree.positions, indices = tree.indices, normals = tree.normals, boxes = tree.boxes;
        let best = Infinity, bestTriangle = -1, bu = 0, bv = 0, bw = 0;
        const test = t => {
            if (facing && normals[t * 3] * facing[0] + normals[t * 3 + 1] * facing[1] + normals[t * 3 + 2] * facing[2] < 0) return;
            const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3;
            const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
            const abx = positions[b] - ax, aby = positions[b + 1] - ay, abz = positions[b + 2] - az;
            const acx = positions[c] - ax, acy = positions[c + 1] - ay, acz = positions[c + 2] - az;
            const apx = px - ax, apy = py - ay, apz = pz - az;
            // Ericson, Real-Time Collision Detection 5.1.5: the nearest point of a triangle, by its regions.
            const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
            let u, v, w;
            if (d1 <= 0 && d2 <= 0) { u = 1; v = 0; w = 0; }
            else {
                const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
                const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
                if (d3 >= 0 && d4 <= d3) { u = 0; v = 1; w = 0; }
                else {
                    const vc = d1 * d4 - d3 * d2;
                    if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3); u = 1 - v; w = 0; }
                    else {
                        const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
                        const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
                        if (d6 >= 0 && d5 <= d6) { u = 0; v = 0; w = 1; }
                        else {
                            const vb = d5 * d2 - d1 * d6;
                            if (vb <= 0 && d2 >= 0 && d6 <= 0) { w = d2 / (d2 - d6); u = 1 - w; v = 0; }
                            else {
                                const va = d3 * d6 - d5 * d4;
                                if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); v = 1 - w; u = 0; }
                                else { const denom = 1 / (va + vb + vc); v = vb * denom; w = vc * denom; u = 1 - v - w; }
                            }
                        }
                    }
                }
            }
            const qx = ax + abx * v + acx * w - px, qy = ay + aby * v + acy * w - py, qz = az + abz * v + acz * w - pz;
            const d = qx * qx + qy * qy + qz * qz;
            if (d < best) { best = d; bestTriangle = t; bu = u; bv = v; bw = w; }
        };
        if (hit.triangle >= 0) test(hit.triangle);
        const boxDistance = node => {
            const o = node * 6;
            const dx = px < boxes[o] ? boxes[o] - px : px > boxes[o + 3] ? px - boxes[o + 3] : 0;
            const dy = py < boxes[o + 1] ? boxes[o + 1] - py : py > boxes[o + 4] ? py - boxes[o + 4] : 0;
            const dz = pz < boxes[o + 2] ? boxes[o + 2] - pz : pz > boxes[o + 5] ? pz - boxes[o + 5] : 0;
            return dx * dx + dy * dy + dz * dz;
        };
        const stack = nearest._stack || (nearest._stack = new Int32Array(256));
        let top = 0;
        stack[top++] = 0;
        while (top) {
            const node = stack[--top];
            if (boxDistance(node) >= best) continue;
            if (tree.left[node] < 0) {
                const from = tree.start[node], to = from + tree.size[node];
                for (let i = from; i < to; i++) test(tree.order[i]);
                continue;
            }
            const l = tree.left[node], r = tree.right[node];
            const dl = boxDistance(l), dr = boxDistance(r);
            // The nearer child last, so it is looked into first.
            if (dl < dr) { if (dr < best) stack[top++] = r; if (dl < best) stack[top++] = l; }
            else { if (dl < best) stack[top++] = l; if (dr < best) stack[top++] = r; }
        }
        if (bestTriangle < 0) return false;
        hit.triangle = bestTriangle; hit.u = bu; hit.v = bv; hit.w = bw; hit.distance2 = best;
        return true;
    }

    /**
     * The reduced shape cut into charts: connected faces within `cone` of their first face's direction, no chart
     * wider than `reach`, each laid flat along that direction. Returns per face its chart, and per chart its two
     * axes, its bounds along them and its faces.
     */
    function chart(positions, indices, cone, reach) {
        const faces = (indices.length / 3) | 0, vertices = (positions.length / 3) | 0;
        const normals = new Float32Array(faces * 3), areas = new Float32Array(faces);
        for (let f = 0; f < faces; f++) {
            const a = indices[f * 3] * 3, b = indices[f * 3 + 1] * 3, c = indices[f * 3 + 2] * 3;
            const abx = positions[b] - positions[a], aby = positions[b + 1] - positions[a + 1], abz = positions[b + 2] - positions[a + 2];
            const acx = positions[c] - positions[a], acy = positions[c + 1] - positions[a + 1], acz = positions[c + 2] - positions[a + 2];
            const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
            const len = Math.hypot(nx, ny, nz);
            areas[f] = len / 2;
            if (len > 0) { normals[f * 3] = nx / len; normals[f * 3 + 1] = ny / len; normals[f * 3 + 2] = nz / len; }
        }
        // Faces across each edge: the first two that share it.
        const across = new Int32Array(faces * 3).fill(-1);
        const edges = new Map();
        for (let f = 0; f < faces; f++) {
            for (let k = 0; k < 3; k++) {
                const a = indices[f * 3 + k], b = indices[f * 3 + (k + 1) % 3];
                const key = a < b ? a * vertices + b : b * vertices + a;
                const other = edges.get(key);
                if (other === undefined) edges.set(key, f * 3 + k);
                else if (other >= 0) { across[f * 3 + k] = (other / 3) | 0; across[other] = f; edges.set(key, -1); }
            }
        }
        const order = Array.from({ length: faces }, (_, f) => f).sort((a, b) => areas[b] - areas[a]);
        const chartOf = new Int32Array(faces).fill(-1);
        const charts = [];
        const queue = new Int32Array(faces);
        for (const seed of order) {
            if (chartOf[seed] >= 0 || !(areas[seed] > 0)) continue;
            const nx = normals[seed * 3], ny = normals[seed * 3 + 1], nz = normals[seed * 3 + 2];
            // Two axes across the direction the chart faces.
            let ux, uy, uz;
            if (Math.abs(ny) < 0.9) { ux = nz; uy = 0; uz = -nx; } else { ux = 0; uy = -nz; uz = ny; }
            const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
            const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
            const id = charts.length;
            let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
            const span = f => {
                let lo0 = minU, lo1 = minV, hi0 = maxU, hi1 = maxV;
                for (let k = 0; k < 3; k++) {
                    const p = indices[f * 3 + k] * 3;
                    const pu = positions[p] * ux + positions[p + 1] * uy + positions[p + 2] * uz;
                    const pv = positions[p] * vx + positions[p + 1] * vy + positions[p + 2] * vz;
                    if (pu < lo0) lo0 = pu; if (pu > hi0) hi0 = pu; if (pv < lo1) lo1 = pv; if (pv > hi1) hi1 = pv;
                }
                return [lo0, lo1, hi0, hi1];
            };
            const list = [];
            let head = 0, tail = 0;
            queue[tail++] = seed; chartOf[seed] = id;
            [minU, minV, maxU, maxV] = span(seed);
            while (head < tail) {
                const f = queue[head++];
                list.push(f);
                for (let k = 0; k < 3; k++) {
                    const g = across[f * 3 + k];
                    if (g < 0 || chartOf[g] >= 0 || !(areas[g] > 0)) continue;
                    if (normals[g * 3] * nx + normals[g * 3 + 1] * ny + normals[g * 3 + 2] * nz < cone) continue;
                    const grown = span(g);
                    if (grown[2] - grown[0] > reach || grown[3] - grown[1] > reach) continue;
                    [minU, minV, maxU, maxV] = grown;
                    chartOf[g] = id; queue[tail++] = g;
                }
            }
            charts.push({ ux, uy, uz, vx, vy, vz, nx, ny, nz, minU, minV, maxU, maxV, faces: list });
        }
        return { chartOf, charts, normals, areas };
    }

    /** Shelves: the charts' rectangles at `scale` texels a unit into a square of `side`; null when they do not fit. */
    function pack(charts, order, scale, side, pad) {
        const place = new Int32Array(charts.length * 4);
        let x = 0, y = 0, shelf = 0;
        for (const i of order) {
            const c = charts[i];
            const w = Math.ceil((c.maxU - c.minU) * scale) + 2 * pad + 1, h = Math.ceil((c.maxV - c.minV) * scale) + 2 * pad + 1;
            if (w > side || h > side) return null;
            if (x + w > side) { x = 0; y += shelf; shelf = 0; }
            if (y + h > side) return null;
            place[i * 4] = x; place[i * 4 + 1] = y; place[i * 4 + 2] = w; place[i * 4 + 3] = h;
            x += w; if (h > shelf) shelf = h;
        }
        return place;
    }

    /**
     * mesh: { positions, indices, uvs, normals? } (typed arrays, a triangle list, the original).
     * texture: { data (RGBA bytes, row 0 at the top), width, height }: the original's picture.
     * options: triangles (the target), textureSize (the new picture's side, default 2048), padding (texels kept
     * round each chart, default 3), cone (the cosine a chart's faces keep to its direction, default 0.3: measured on a
     * 488k-triangle prop at 30k, 0.5 made 4,515 charts using 31% of the picture, 0.3 3,389 using 38%),
     * onProgress(share 0..1, stage).
     * Returns { positions, normals, uvs, indices, image: { data, width, height }, triangles, vertices, charts,
     * texelsPerUnit, covered (share of the picture in use) }, or null when the mesh cannot be reduced this way.
     */
    function rebake(mesh, texture, options) {
        const settings = options || {};
        const decimator = quadricDecimator();
        if (!decimator || !mesh || !mesh.positions || !mesh.indices || !mesh.uvs || !texture || !texture.data) return null;
        const side = Math.max(64, Math.round(settings.textureSize || 2048));
        const pad = settings.padding === undefined ? 3 : Math.max(1, settings.padding | 0);
        const cone = settings.cone === undefined ? 0.3 : settings.cone;
        const progress = typeof settings.onProgress === 'function' ? settings.onProgress : () => {};
        const sourceTriangles = (mesh.indices.length / 3) | 0;
        const target = Math.max(4, Math.floor(settings.triangles || sourceTriangles * 0.1));

        progress(0, 'reducing');
        const welded = weld(mesh.positions, mesh.indices);
        if (welded.indices.length < 12) return null;
        // Seams are gone from the welded shape, so the collapse is free; open edges (a real border) keep their penalty.
        // (No face may turn right over on the way down: a fold shows as a dark patch, and as a hole from its other side.)
        const low = decimator.decimate({ positions: welded.positions, indices: welded.indices }, target, { keepFacing: 0.25 });
        if (!low || !low.triangles || low.triangles >= sourceTriangles) return null;
        const lowPositions = low.positions, lowIndices = low.indices, lowFaces = low.triangles;

        progress(0.2, 'laying out');
        let total = 0;
        for (let f = 0; f < lowFaces; f++) {
            const a = lowIndices[f * 3] * 3, b = lowIndices[f * 3 + 1] * 3, c = lowIndices[f * 3 + 2] * 3;
            const abx = lowPositions[b] - lowPositions[a], aby = lowPositions[b + 1] - lowPositions[a + 1], abz = lowPositions[b + 2] - lowPositions[a + 2];
            const acx = lowPositions[c] - lowPositions[a], acy = lowPositions[c + 1] - lowPositions[a + 1], acz = lowPositions[c + 2] - lowPositions[a + 2];
            total += Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx) / 2;
        }
        if (!(total > 0)) return null;
        // No chart wider than about two fifths of the square's side, so one long strip does not shrink all the rest.
        const laid = chart(lowPositions, lowIndices, cone, Math.sqrt(total) * 0.6);
        const charts = laid.charts;
        if (!charts.length) return null;
        const byHeight = charts.map((_, i) => i).sort((a, b) => (charts[b].maxV - charts[b].minV) - (charts[a].maxV - charts[a].minV));
        let widest = 0;
        for (const c of charts) widest = Math.max(widest, c.maxU - c.minU, c.maxV - c.minV);
        let lo = 0, hi = (side - 2 * pad - 1) / Math.max(widest, 1e-12), place = null, scale = 0;
        for (let i = 0; i < 28; i++) {
            const mid = (lo + hi) / 2, fit = pack(charts, byHeight, mid, side, pad);
            if (fit) { lo = mid; place = fit; scale = mid; } else hi = mid;
        }
        if (!place) return null;

        // The new vertices: one per chart a welded vertex stands in.
        const outPositions = [], outUvs = [], outChart = [];
        const stamp = new Int32Array(lowPositions.length / 3).fill(-1), slot = new Int32Array(lowPositions.length / 3);
        const outIndices = new Uint32Array(lowFaces * 3);
        const texel = [];   // per new vertex, its place in the picture, in texels
        let w = 0;
        for (let id = 0; id < charts.length; id++) {
            const c = charts[id], x0 = place[id * 4], y0 = place[id * 4 + 1];
            for (const f of c.faces) {
                for (let k = 0; k < 3; k++) {
                    const v = lowIndices[f * 3 + k];
                    if (stamp[v] !== id) {
                        stamp[v] = id; slot[v] = outPositions.length / 3;
                        const px = lowPositions[v * 3], py = lowPositions[v * 3 + 1], pz = lowPositions[v * 3 + 2];
                        const tx = x0 + pad + 0.5 + (px * c.ux + py * c.uy + pz * c.uz - c.minU) * scale;
                        const ty = y0 + pad + 0.5 + (px * c.vx + py * c.vy + pz * c.vz - c.minV) * scale;
                        outPositions.push(px, py, pz);
                        outUvs.push(tx / side, ty / side);
                        texel.push(tx, ty);
                        outChart.push(id);
                    }
                    outIndices[w++] = slot[v];
                }
            }
        }
        const vertexCount = outPositions.length / 3;

        progress(0.25, 'painting');
        const tree = buildTree(mesh.positions, mesh.indices);
        const image = new Uint8ClampedArray(side * side * 4);
        const filled = new Uint8Array(side * side);   // 2: a texel inside a triangle, 1: within a texel of one
        const src = texture.data, sw = texture.width, sh = texture.height, uvs = mesh.uvs, sourceIndices = mesh.indices;
        const hit = { triangle: -1, u: 0, v: 0, w: 0, distance2: 0 };
        const facing = [0, 0, 0];
        const paint = (at, px, py, pz) => {
            if (!nearest(tree, px, py, pz, facing, hit)) { hit.triangle = -1; if (!nearest(tree, px, py, pz, null, hit)) return false; }
            const t = hit.triangle, a = sourceIndices[t * 3] * 2, b = sourceIndices[t * 3 + 1] * 2, c = sourceIndices[t * 3 + 2] * 2;
            let u = uvs[a] * hit.u + uvs[b] * hit.v + uvs[c] * hit.w, v = uvs[a + 1] * hit.u + uvs[b + 1] * hit.v + uvs[c + 1] * hit.w;
            u -= Math.floor(u); v -= Math.floor(v);
            // Between the four nearest texels of the original.
            const fx = u * sw - 0.5, fy = v * sh - 0.5;
            let x0 = Math.floor(fx), y0 = Math.floor(fy);
            const ax = fx - x0, ay = fy - y0;
            let x1 = x0 + 1, y1 = y0 + 1;
            if (x0 < 0) x0 += sw; if (y0 < 0) y0 += sh; if (x1 >= sw) x1 -= sw; if (y1 >= sh) y1 -= sh;
            const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
            const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
            for (let k = 0; k < 4; k++) image[at * 4 + k] = src[i00 + k] * w00 + src[i10 + k] * w10 + src[i01 + k] * w01 + src[i11 + k] * w11;
            return true;
        };
        const faceNormals = laid.normals;
        // Face by face in the order the indices were written (chart by chart).
        let face = 0;
        for (let id = 0; id < charts.length; id++) {
            const c = charts[id], rx0 = place[id * 4], ry0 = place[id * 4 + 1], rx1 = rx0 + place[id * 4 + 2], ry1 = ry0 + place[id * 4 + 3];
            for (const f of c.faces) {
                const i0 = outIndices[face * 3], i1 = outIndices[face * 3 + 1], i2 = outIndices[face * 3 + 2];
                face++;
                if ((face & 511) === 0) progress(0.25 + 0.65 * face / lowFaces, 'painting');
                facing[0] = faceNormals[f * 3]; facing[1] = faceNormals[f * 3 + 1]; facing[2] = faceNormals[f * 3 + 2];
                const ax = texel[i0 * 2], ay = texel[i0 * 2 + 1], bx = texel[i1 * 2], by = texel[i1 * 2 + 1], cx = texel[i2 * 2], cy = texel[i2 * 2 + 1];
                const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
                if (Math.abs(det) < 1e-12) continue;
                const Ax = outPositions[i0 * 3], Ay = outPositions[i0 * 3 + 1], Az = outPositions[i0 * 3 + 2];
                const Bx = outPositions[i1 * 3], By = outPositions[i1 * 3 + 1], Bz = outPositions[i1 * 3 + 2];
                const Cx = outPositions[i2 * 3], Cy = outPositions[i2 * 3 + 1], Cz = outPositions[i2 * 3 + 2];
                const x0 = Math.max(rx0, Math.floor(Math.min(ax, bx, cx)) - 1), x1 = Math.min(rx1 - 1, Math.ceil(Math.max(ax, bx, cx)) + 1);
                const y0 = Math.max(ry0, Math.floor(Math.min(ay, by, cy)) - 1), y1 = Math.min(ry1 - 1, Math.ceil(Math.max(ay, by, cy)) + 1);
                for (let y = y0; y <= y1; y++) {
                    for (let x = x0; x <= x1; x++) {
                        const at = y * side + x;
                        if (filled[at] === 2) continue;
                        const qx = x + 0.5, qy = y + 0.5;
                        let l1 = ((qx - ax) * (cy - ay) - (cx - ax) * (qy - ay)) / det;
                        let l2 = ((bx - ax) * (qy - ay) - (qx - ax) * (by - ay)) / det;
                        let l0 = 1 - l1 - l2;
                        const inside = l0 >= 0 && l1 >= 0 && l2 >= 0;
                        if (!inside) {
                            if (filled[at]) continue;
                            // Just outside: the triangle's nearest point, if it is within a texel.
                            if (l0 < 0) l0 = 0; if (l1 < 0) l1 = 0; if (l2 < 0) l2 = 0;
                            const sum = l0 + l1 + l2; l0 /= sum; l1 /= sum; l2 /= sum;
                            const nxp = l0 * ax + l1 * bx + l2 * cx - qx, nyp = l0 * ay + l1 * by + l2 * cy - qy;
                            if (nxp * nxp + nyp * nyp > 1) continue;
                        }
                        if (paint(at, l0 * Ax + l1 * Bx + l2 * Cx, l0 * Ay + l1 * By + l2 * Cy, l0 * Az + l1 * Bz + l2 * Cz)) filled[at] = inside ? 2 : 1;
                    }
                }
            }
        }

        progress(0.9, 'finishing');
        // Round each chart the colours spread outwards, so the picture's smaller copies and the filter read no blank.
        let covered = 0;
        for (let i = 0; i < filled.length; i++) if (filled[i]) covered++;
        let frontier = new Uint8Array(filled);
        for (let pass = 0; pass < pad; pass++) {
            const next = new Uint8Array(frontier);
            for (let y = 0; y < side; y++) {
                for (let x = 0; x < side; x++) {
                    const at = y * side + x;
                    if (frontier[at]) continue;
                    let r = 0, g = 0, b = 0, a = 0, n = 0;
                    for (let dy = -1; dy <= 1; dy++) {
                        const yy = y + dy; if (yy < 0 || yy >= side) continue;
                        for (let dx = -1; dx <= 1; dx++) {
                            const xx = x + dx; if (xx < 0 || xx >= side) continue;
                            const o = yy * side + xx;
                            if (!frontier[o]) continue;
                            r += image[o * 4]; g += image[o * 4 + 1]; b += image[o * 4 + 2]; a += image[o * 4 + 3]; n++;
                        }
                    }
                    if (!n) continue;
                    image[at * 4] = r / n; image[at * 4 + 1] = g / n; image[at * 4 + 2] = b / n; image[at * 4 + 3] = a / n;
                    next[at] = 1;
                }
            }
            frontier = next;
        }
        // What is left takes the picture's average: flat, and no dark fringe in the smallest copies.
        let ar = 0, ag = 0, ab = 0, an = 0;
        for (let i = 0; i < frontier.length; i++) if (frontier[i]) { ar += image[i * 4]; ag += image[i * 4 + 1]; ab += image[i * 4 + 2]; an++; }
        if (an) { ar /= an; ag /= an; ab /= an; }
        for (let i = 0; i < frontier.length; i++) if (!frontier[i]) { image[i * 4] = ar; image[i * 4 + 1] = ag; image[i * 4 + 2] = ab; image[i * 4 + 3] = 255; }

        // Shading normals from the original where it has them, else from the reduced faces.
        const outNormals = new Float32Array(vertexCount * 3);
        for (let fIndex = 0, f0 = 0; fIndex < charts.length; fIndex++) {
            for (const f of charts[fIndex].faces) {
                const area = laid.areas[f];
                for (let k = 0; k < 3; k++) {
                    const v = outIndices[f0 * 3 + k] * 3;
                    outNormals[v] += faceNormals[f * 3] * area; outNormals[v + 1] += faceNormals[f * 3 + 1] * area; outNormals[v + 2] += faceNormals[f * 3 + 2] * area;
                }
                f0++;
            }
        }
        const sourceNormals = mesh.normals || null;
        hit.triangle = -1;
        for (let v = 0; v < vertexCount; v++) {
            let nx = outNormals[v * 3], ny = outNormals[v * 3 + 1], nz = outNormals[v * 3 + 2];
            const len = Math.hypot(nx, ny, nz) || 1; nx /= len; ny /= len; nz /= len;
            if (sourceNormals) {
                facing[0] = nx; facing[1] = ny; facing[2] = nz;
                if (nearest(tree, outPositions[v * 3], outPositions[v * 3 + 1], outPositions[v * 3 + 2], facing, hit)) {
                    const t = hit.triangle, a = sourceIndices[t * 3] * 3, b = sourceIndices[t * 3 + 1] * 3, c = sourceIndices[t * 3 + 2] * 3;
                    const sx = sourceNormals[a] * hit.u + sourceNormals[b] * hit.v + sourceNormals[c] * hit.w;
                    const sy = sourceNormals[a + 1] * hit.u + sourceNormals[b + 1] * hit.v + sourceNormals[c + 1] * hit.w;
                    const sz = sourceNormals[a + 2] * hit.u + sourceNormals[b + 2] * hit.v + sourceNormals[c + 2] * hit.w;
                    const sl = Math.hypot(sx, sy, sz);
                    // The original's, unless it looks the other way from the faces here (a fold the reduction closed).
                    if (sl > 1e-6 && sx * nx + sy * ny + sz * nz > 0) { nx = sx / sl; ny = sy / sl; nz = sz / sl; }
                } else hit.triangle = -1;
            }
            outNormals[v * 3] = nx; outNormals[v * 3 + 1] = ny; outNormals[v * 3 + 2] = nz;
        }
        progress(1, 'done');
        return {
            positions: new Float32Array(outPositions), normals: outNormals, uvs: new Float32Array(outUvs),
            indices: vertexCount < 65536 ? Uint16Array.from(outIndices) : outIndices,
            image: { data: image, width: side, height: side },
            triangles: lowFaces, vertices: vertexCount, charts: charts.length, texelsPerUnit: scale, covered: covered / (side * side)
        };
    }

    const api = { rebake, weld, buildTree, nearest, chart };
    root.RRSurfaceRebake = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
