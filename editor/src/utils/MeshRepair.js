/**
 * MeshRepair - closes the holes in a triangle mesh.
 *
 * Generated and scanned models come with gaps: a panel never made, a base
 * left open, a slit where two parts were meant to meet. Each shows as a loop
 * of edges that only one triangle uses. This finds those loops and fills each
 * with a patch of its own:
 *
 *   1. Vertices at one place are taken as one point (texture seams split a
 *      vertex without opening the surface), for finding the shape only:
 *      every vertex keeps its own index, UV and normal.
 *   2. Triangles that fold to a line, and second copies of a triangle, go.
 *   3. Each hole's rim is followed round into a loop; a rim that touches
 *      itself is split into the loops it is made of.
 *   4. Each loop is cut into triangles in its own plane (ear clipping), or
 *      fanned from its middle where that fails. The patch is wound as its
 *      neighbours are, so it faces out with them.
 *
 * Not holes, and left: the edge of a flat sheet (a flag, a card, a decal),
 * known by its whole piece lying in the patch's plane, where a patch would
 * only lie on top of it; and loops longer than `maxEdges`. A shallow tray
 * missing its lid is a hole: its walls stand off the plane (measured on a
 * generated console, the shallowest 2.8% of the patch's size, a card 0).
 *
 * A patch has vertices of its own, copied from the rim: its normal is the
 * patch's, and its UV one point inside the rim's nearest triangle, so the
 * patch takes one colour of the surface beside it and never a piece of some
 * other part of the texture.
 */
(function(root) {
    'use strict';

    /** One number per vertex for its place: vertices within `epsilon` of each other on every axis share it. */
    function weldIds(positions, count, epsilon) {
        const ids = new Uint32Array(count);
        const map = new Map();
        const inv = 1 / epsilon;
        let next = 0;
        for (let i = 0; i < count; i++) {
            const key = Math.round(positions[i * 3] * inv) + ',' + Math.round(positions[i * 3 + 1] * inv) + ',' + Math.round(positions[i * 3 + 2] * inv);
            let id = map.get(key);
            if (id === undefined) { id = next++; map.set(key, id); }
            ids[i] = id;
        }
        return { ids, distinct: next };
    }

    /** The weld distance for a mesh: a millionth of its size, so only vertices meant to be one are taken as one. */
    function weldEpsilon(positions, count) {
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < count; i++) {
            for (let k = 0; k < 3; k++) {
                const v = positions[i * 3 + k];
                if (v < min[k]) min[k] = v;
                if (v > max[k]) max[k] = v;
            }
        }
        const size = count ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 0;
        return size > 0 ? size * 1e-6 : 1e-9;
    }

    /** Triangles worth keeping: not folded to a line, and each shape once. Returns the triangle numbers. */
    function keptTriangles(indices, ids) {
        const kept = [];
        const seen = new Set();
        let degenerate = 0, duplicate = 0;
        for (let t = 0; t < indices.length / 3; t++) {
            const a = ids[indices[t * 3]], b = ids[indices[t * 3 + 1]], c = ids[indices[t * 3 + 2]];
            if (a === b || b === c || a === c) { degenerate++; continue; }
            const sorted = [a, b, c].sort((x, y) => x - y).join(',');
            if (seen.has(sorted)) { duplicate++; continue; }
            seen.add(sorted);
            kept.push(t);
        }
        return { kept, degenerate, duplicate };
    }

    /**
     * The rim edges: each edge of a kept triangle (as a -> b, by place) that no
     * triangle runs the other way (b -> a). `from` and `to` are the vertices
     * themselves, `t` the triangle the edge belongs to.
     */
    function rimEdges(indices, ids, kept) {
        const half = new Map();
        const key = (a, b) => a + ':' + b;
        for (const t of kept) {
            for (let e = 0; e < 3; e++) {
                const from = indices[t * 3 + e], to = indices[t * 3 + (e + 1) % 3];
                const k = key(ids[from], ids[to]);
                const list = half.get(k);
                if (list) list.push({ t, from, to }); else half.set(k, [{ t, from, to }]);
            }
        }
        const rim = [];
        for (const [k, list] of half) {
            const [a, b] = k.split(':').map(Number);
            if (half.has(key(b, a))) continue;
            for (const edge of list) rim.push({ a, b, t: edge.t, from: edge.from, to: edge.to, used: false });
        }
        return rim;
    }

    /** The rim edges followed round into closed loops; a loop that passes one place twice is split there. */
    function traceLoops(rim) {
        const out = new Map();
        for (const edge of rim) {
            const list = out.get(edge.a);
            if (list) list.push(edge); else out.set(edge.a, [edge]);
        }
        const loops = [];
        let open = 0;
        for (const first of rim) {
            if (first.used) continue;
            first.used = true;
            let path = [first];
            const startAt = new Map([[first.a, 0]]);
            let current = first;
            for (;;) {
                if (current.b === path[0].a) { loops.push(path); break; }
                if (startAt.has(current.b)) {
                    // Back at a place already passed: the stretch since then is a loop of its own.
                    const at = startAt.get(current.b);
                    const cycle = path.splice(at);
                    for (const edge of cycle) startAt.delete(edge.a);
                    loops.push(cycle);
                    if (!path.length) break;
                }
                const choices = (out.get(current.b) || []).filter(edge => !edge.used);
                if (!choices.length) { open += path.length; break; }
                const next = choices.find(edge => path.length && edge.b === path[0].a) || choices[0];
                next.used = true;
                startAt.set(next.a, path.length);
                path.push(next);
                current = next;
            }
        }
        return { loops, open };
    }

    const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
    const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const length = p => Math.hypot(p[0], p[1], p[2]);

    /** A polygon's normal by Newell's method: its length is twice the polygon's area, its way by the right hand round the points. */
    function newell(points) {
        const n = [0, 0, 0];
        for (let i = 0; i < points.length; i++) {
            const p = points[i], q = points[(i + 1) % points.length];
            n[0] += (p[1] - q[1]) * (p[2] + q[2]);
            n[1] += (p[2] - q[2]) * (p[0] + q[0]);
            n[2] += (p[0] - q[0]) * (p[1] + q[1]);
        }
        return n;
    }

    /**
     * Ear clipping of a polygon laid flat (counter-clockwise points), as triangles of its point numbers in its
     * own order, or null when no ear can be found (the polygon crosses itself as laid flat).
     */
    function earClip(flat) {
        const n = flat.length;
        const left = [];
        for (let i = 0; i < n; i++) left.push(i);
        const triangles = [];
        const turn = (a, b, c) => (flat[b][0] - flat[a][0]) * (flat[c][1] - flat[a][1]) - (flat[b][1] - flat[a][1]) * (flat[c][0] - flat[a][0]);
        let scale = 0;
        for (const p of flat) scale = Math.max(scale, Math.abs(p[0]), Math.abs(p[1]));
        const tiny = scale * scale * 1e-12;
        const inside = (p, a, b, c) => {
            const d1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
            const d2 = (c[0] - b[0]) * (p[1] - b[1]) - (c[1] - b[1]) * (p[0] - b[0]);
            const d3 = (a[0] - c[0]) * (p[1] - c[1]) - (a[1] - c[1]) * (p[0] - c[0]);
            return d1 >= -tiny && d2 >= -tiny && d3 >= -tiny;
        };
        let guard = n * n + 10;
        while (left.length > 3 && guard-- > 0) {
            let clipped = false;
            for (let i = 0; i < left.length; i++) {
                const a = left[(i + left.length - 1) % left.length], b = left[i], c = left[(i + 1) % left.length];
                if (turn(a, b, c) <= tiny) continue;
                let blocked = false;
                for (const other of left) {
                    if (other === a || other === b || other === c) continue;
                    const p = flat[other];
                    // A point at one of the ear's corners (the rim touching itself) does not block it.
                    if ((p[0] === flat[a][0] && p[1] === flat[a][1]) || (p[0] === flat[c][0] && p[1] === flat[c][1])) continue;
                    if (inside(p, flat[a], flat[b], flat[c])) { blocked = true; break; }
                }
                if (blocked) continue;
                triangles.push([a, b, c]);
                left.splice(i, 1);
                clipped = true;
                break;
            }
            if (!clipped) return null;
        }
        if (left.length === 3) {
            if (turn(left[0], left[1], left[2]) <= tiny) return null;
            triangles.push([left[0], left[1], left[2]]);
        }
        return triangles;
    }

    /** The connected piece each place belongs to (pieces joined at shared places), and each piece's vertices. */
    function pieces(indices, ids, kept, distinct, count) {
        const parent = new Int32Array(distinct);
        for (let i = 0; i < distinct; i++) parent[i] = i;
        const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
        for (const t of kept) {
            const a = find(ids[indices[t * 3]]), b = find(ids[indices[t * 3 + 1]]), c = find(ids[indices[t * 3 + 2]]);
            parent[b] = a;
            parent[find(c)] = a;
        }
        const members = new Map();
        for (let i = 0; i < count; i++) {
            const piece = find(ids[i]);
            const list = members.get(piece);
            if (list) list.push(i); else members.set(piece, [i]);
        }
        return { pieceOf: id => find(id), members };
    }

    /** How many edges are open and how many holes they make, without changing anything. */
    function survey(positions, indices, count) {
        const ids = weldIds(positions, count, weldEpsilon(positions, count)).ids;
        const { kept } = keptTriangles(indices, ids);
        const rim = rimEdges(indices, ids, kept);
        const { loops } = traceLoops(rim);
        return { openEdges: rim.length, holes: loops.filter(loop => loop.length >= 3).length };
    }

    /**
     * Fill the holes of one mesh. `positions` (3 a vertex) and `indices` (3 a triangle) are read, never
     * changed; `uvs` (2 a vertex) is optional. `flatness`: how far from its patch's plane (a share of the
     * patch's size) a piece may reach and still be a flat sheet, whose edge is left open. Returns:
     *   indices    the new triangle list: the kept triangles, then the patches
     *   copies     for each new vertex, the vertex it was copied from (its other attributes are that one's)
     *   position, normal, uv   the new vertices' own values (3, 3 and 2 a vertex; uv null without uvs)
     *   report     { openEdges, holes, filled, sheets, tooLong, failed, degenerate, duplicate, added, openEdgesAfter }
     */
    function fillHoles({ positions, indices, uvs = null, count, maxEdges = 2000, flatness = 0.01 }) {
        const vertexCount = count != null ? count : positions.length / 3;
        const { ids, distinct } = weldIds(positions, vertexCount, weldEpsilon(positions, vertexCount));
        const { kept, degenerate, duplicate } = keptTriangles(indices, ids);
        const rim = rimEdges(indices, ids, kept);
        const { loops } = traceLoops(rim);
        const report = { openEdges: rim.length, holes: 0, filled: 0, sheets: 0, tooLong: 0, failed: 0, degenerate, duplicate, added: 0, openEdgesAfter: 0 };
        const out = [];
        for (const t of kept) out.push(indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
        const copies = [], position = [], normal = [], uv = uvs ? [] : null;
        const at = i => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
        const shape = loops.length ? pieces(indices, ids, kept, distinct, vertexCount) : null;
        for (const loop of loops) {
            if (loop.length < 3) continue;
            report.holes++;
            if (loop.length > maxEdges) { report.tooLong++; continue; }
            // The patch runs the rim backwards, so each of its edges meets a rim edge running the other way.
            const corners = loop.map(edge => edge.to).reverse();
            const points = corners.map(at);
            const n = newell(points);
            const area = length(n) / 2;
            if (!(area > 0)) { report.failed++; continue; }
            const unit = [n[0] / (2 * area), n[1] / (2 * area), n[2] / (2 * area)];
            // A flat sheet: every vertex of its piece within `flatness` of the patch's size from the patch's plane.
            const reach = flatness * Math.sqrt(area);
            const flat = shape.members.get(shape.pieceOf(ids[loop[0].from])).every(i => Math.abs(dot(sub(at(i), points[0]), unit)) <= reach);
            if (flat) { report.sheets++; continue; }
            // Laid flat in the patch's own plane, counter-clockwise as seen from the side it faces.
            const helper = Math.abs(unit[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
            const u = cross(helper, unit), ul = length(u);
            u[0] /= ul; u[1] /= ul; u[2] /= ul;
            const v = cross(unit, u);
            let triangles = earClip(points.map(p => [dot(p, u), dot(p, v)]));
            const centre = points.reduce((sum, p) => [sum[0] + p[0], sum[1] + p[1], sum[2] + p[2]], [0, 0, 0]).map(value => value / points.length);
            if (!triangles) triangles = points.map((p, i) => [i, (i + 1) % points.length, points.length]);
            // One colour of the surface beside it: the middle of the rim triangle nearest the patch's middle.
            let patchUv = null;
            if (uvs) {
                let best = null, bestDistance = Infinity;
                for (const edge of loop) {
                    const d = length(sub(at(edge.from), centre));
                    if (d < bestDistance) { bestDistance = d; best = edge; }
                }
                const t = best.t;
                patchUv = [0, 1].map(k => (uvs[indices[t * 3] * 2 + k] + uvs[indices[t * 3 + 1] * 2 + k] + uvs[indices[t * 3 + 2] * 2 + k]) / 3);
            }
            const base = vertexCount + copies.length;
            const add = (source, p) => {
                copies.push(source);
                position.push(p[0], p[1], p[2]);
                normal.push(unit[0], unit[1], unit[2]);
                if (uv) uv.push(patchUv[0], patchUv[1]);
            };
            corners.forEach((corner, i) => add(corner, points[i]));
            if (triangles.some(tri => tri.includes(points.length))) add(corners[0], centre);
            for (const tri of triangles) out.push(base + tri[0], base + tri[1], base + tri[2]);
            report.filled++;
            report.added += triangles.length;
        }
        const result = {
            indices: Uint32Array.from(out),
            copies: Uint32Array.from(copies),
            position: Float32Array.from(position),
            normal: Float32Array.from(normal),
            uv: uv ? Float32Array.from(uv) : null,
            report
        };
        // What is left open, counted on the result as the next repair would see it.
        const all = new Float32Array(positions.length + result.position.length);
        all.set(positions.subarray ? positions.subarray(0, vertexCount * 3) : positions.slice(0, vertexCount * 3));
        all.set(result.position, vertexCount * 3);
        report.openEdgesAfter = survey(all, result.indices, vertexCount + copies.length).openEdges;
        return result;
    }

    const api = { fillHoles, survey, earClip, newell, weldIds, traceLoops };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.RRMeshRepair = api;
})(typeof window !== 'undefined' ? window : globalThis);
