/**
 * Solid rock and the tunnels dug through it (`solidRock` in a 3D map's sidecar; the runtime draws it and walks it,
 * reactor_3d_world.js, "Solid rock and tunnels"). For the Build bar's Tunnel tool.
 *
 *   solidRock: { material, tint?, runs: [{ points: [[x, y, floor, wide], ...], width, height, rough, slope, room? }] }
 *
 * A run is a tunnel, or a room when it has one point. Every change writes a new `solidRock`, so what the runtime
 * keeps of the old one is left behind, and an undo step is the old object itself. A tunnel's floor is the map's
 * terrain: shape() lays it.
 */
(function(root) {
    'use strict';

    const FLOOR_MAX = 58;
    /** The steepest a floor may climb and still be walked (the runtime's TERRAIN_SLOPE_LIMIT is 0.75 a tile). */
    const WALK_SLOPE = 0.6;
    /** How far past its walls a tunnel's floor is laid, for the rock's own bumps. */
    const FLOOR_MARGIN = 2.5;
    const round = v => Math.round(v * 100) / 100;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    const get = map => (map && map.reactor3d && map.reactor3d.solidRock) || null;
    const runs = map => { const solid = get(map); return solid && Array.isArray(solid.runs) ? solid.runs : []; };
    /** Put a solid rock (or none, null) on a map. */
    const set = (map, solid) => {
        if (!map || !map.reactor3d) return;
        if (solid) map.reactor3d.solidRock = solid; else delete map.reactor3d.solidRock;
    };
    const change = (map, patch) => set(map, Object.assign({}, get(map), patch));

    /** Points about a tile apart along [x, y] or [x, y, floor] points, interpolating floor when present. */
    const resample = (points, spacing = 1) => {
        const hasZ = points.length > 0 && Number.isFinite(Number(points[0][2]));
        const copy = p => (hasZ ? [p[0], p[1], Number(p[2]) || 0] : p.slice(0, 2));
        const out = points.length ? [copy(points[0])] : [];
        let left = spacing;
        for (let i = 0; i + 1 < points.length; i++) {
            const a = points[i], b = points[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            let at = left;
            while (at < len) {
                const t = at / len;
                out.push(hasZ
                    ? [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (Number(a[2]) || 0) + ((Number(b[2]) || 0) - (Number(a[2]) || 0)) * t]
                    : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
                at += spacing;
            }
            left = at - len;
        }
        const end = points[points.length - 1], last = out[out.length - 1];
        if (end && last && Math.hypot(end[0] - last[0], end[1] - last[1]) > spacing * 0.3) out.push(copy(end));
        return out;
    };

    /** A slow wave of a few lengths, about -1 to 1. */
    const wave = (s, seed) => (Math.sin(s + seed * 1.7) + 0.6 * Math.sin(s * 0.53 + seed * 4.1) + 0.4 * Math.sin(s * 1.9 + seed * 2.3)) / 2;

    /** A course with twists: it swings to either side, and still starts and ends where it was drawn. */
    const twist = (points, amount, width, seed) => {
        const line = resample(points);
        if (!(amount > 0) || line.length < 5) return line;
        const swing = amount * Math.min(2 + width * 0.9, line.length * 0.18), length = width * 0.7 + 3.5;
        return line.map((p, i) => {
            const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], run = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            const ends = Math.min(1, i / 5, (line.length - 1 - i) / 5), off = swing * ends * wave(i / length, seed);
            const nx = p[0] - (b[1] - a[1]) / run * off, ny = p[1] + (b[0] - a[0]) / run * off;
            return Number.isFinite(Number(p[2])) ? [nx, ny, Number(p[2])] : [nx, ny];
        });
    };

    /** The nearest place on a run's middle to a point: { d, floor, half }. */
    const nearest = (run, x, y) => {
        let best = null;
        const points = run.points, w = run.width / 2;
        for (let i = 0; i < points.length; i++) {
            const a = points[i], b = points[i + 1] || a;
            if (b === a && i > 0) break;
            const vx = b[0] - a[0], vy = b[1] - a[1], len = vx * vx + vy * vy;
            const t = len > 0 ? clamp(((x - a[0]) * vx + (y - a[1]) * vy) / len, 0, 1) : 0;
            const d = Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t);
            if (!best || d < best.d) best = { d, index: i, floor: a[2] + (b[2] - a[2]) * t, half: w * ((a[3] || 1) + ((b[3] || 1) - (a[3] || 1)) * t), height: run.height || 5 };
        }
        return best;
    };

    /**
     * A run's floor along it: it leaves from `start`, falls or climbs by the run's slope, and where it crosses a
     * tunnel already dug (`others`) at a similar vertical level it meets that floor evenly. When a rising/falling
     * tunnel crosses OVER or UNDER another tunnel at a clearly different elevation, it stays on its own grade
     * instead of slamming into the other level.
     */
    const level = (run, others, start) => {
        const points = run.points, pins = [];
        const along = [0];
        for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
        const runHeight = run.height || 5;
        points.forEach((p, i) => {
            const natural = clamp(start + (run.slope || 0) * along[i], -FLOOR_MAX, FLOOR_MAX);
            let near = null;
            for (const other of others) {
                const n = nearest(other, p[0], p[1]);
                if (!n || n.d >= n.half) continue;
                // Only join vertically when the two tunnels' 3D cavities actually overlap;
                // when separated vertically by solid rock clearance (an overpass or underpass), stay on grade!
                const otherTop = n.floor + (n.height || 5);
                if (natural >= otherTop + 0.5 || natural + runHeight + 0.5 <= n.floor) continue;
                if (!near || n.d < near.d) near = n;
            }
            if (near) pins.push([i, near.floor]);
        });
        if (!pins.length || pins[0][0] > 0) pins.unshift([0, start]);
        let k = 0;
        const next = points.map((p, i) => {
            while (k + 1 < pins.length && pins[k + 1][0] <= i) k++;
            const [from, base] = pins[k], to = pins[k + 1];
            const floor = to ? base + (to[1] - base) * (along[i] - along[from]) / Math.max(1e-6, along[to[0]] - along[from]) : base + (run.slope || 0) * (along[i] - along[from]);
            return [p[0], p[1], round(clamp(floor, -FLOOR_MAX, FLOOR_MAX)), p[3] || 1];
        });
        return Object.assign({}, run, { points: next });
    };

    /** Whether a run climbs or falls too steeply somewhere to be walked. */
    const steep = run => run.points.some((p, i) => i > 0 && Math.abs(p[2] - run.points[i - 1][2]) > WALK_SLOPE * Math.max(0.3, Math.hypot(p[0] - run.points[i - 1][0], p[1] - run.points[i - 1][1])));

    /** The cells a run and its walls lie in, as the map-edited event names them. */
    const boundsOf = list => {
        let box = null;
        for (const run of list) for (const p of run.points) {
            const pad = run.width / 2 * (p[3] || 1) * 1.4 + 5;
            const b = { x0: Math.floor(p[0] - pad), y0: Math.floor(p[1] - pad), x1: Math.ceil(p[0] + pad), y1: Math.ceil(p[1] + pad) };
            box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
        }
        return box;
    };

    /** The cells that differ between two solid rocks; null for the whole map. */
    const changedRegion = (a, b) => {
        if (!a || !b || a.material !== b.material || a.tint !== b.tint) return null;
        return boundsOf(a.runs.filter(run => !b.runs.includes(run)).concat(b.runs.filter(run => !a.runs.includes(run))));
    };

    /**
     * Lay the map's ground as the floor of a run, eased into same-level tunnels it meets and turned up a little at the
     * foot of cave walls. Where two tunnels (or a self-crossing spiral) stack at different elevations, the base terrain
     * heightmap strictly follows the LOWER tunnel so no rock/floor wall rises up to block the lower path; the upper
     * tunnel rides cleanly on its 3D overpass rock bridge & floor strip.
     */
    const shape = (map, elevation, run) => {
        const box = boundsOf([run]), grid = box && elevation.ensureTerrain(map);
        if (!grid) return null;
        const W = map.width, H = map.height, all = runs(map), moved = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
        // Collect per-segment hits across all runs (handles both crossing runs AND self-crossing spiral tunnels).
        const hitsAt = (x, y) => {
            const hits = [];
            for (const each of all) {
                const pts = each.points || [], w = (each.width || 5) / 2;
                const dep = each.room && Number.isFinite(Number(each.depth)) ? Number(each.depth) / 2 : w;
                // Group hits on the same run into distinct vertical bands (so a spiral over itself yields both levels).
                const bands = [];
                for (let i = 0; i < pts.length; i++) {
                    const a = pts[i], b = pts[i + 1] || a;
                    if (b === a && i > 0) break;
                    const vx = b[0] - a[0], vy = b[1] - a[1], len = vx * vx + vy * vy;
                    const t = len > 0 ? clamp(((x - a[0]) * vx + (y - a[1]) * vy) / len, 0, 1) : 0;
                    const d = Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t);
                    const half = Math.max(w, dep) * ((a[3] || 1) + ((b[3] || 1) - (a[3] || 1)) * t);
                    const reach = half * 1.15 + FLOOR_MARGIN;
                    if (d > reach) continue;
                    const floor = a[2] + (b[2] - a[2]) * t;
                    let slot = bands.find(s => Math.abs(s.floor - floor) < 2.5);
                    if (!slot) { slot = { d, floor, half, reach, run: each }; bands.push(slot); }
                    else if (d < slot.d) { slot.d = d; slot.floor = floor; slot.half = half; slot.reach = reach; }
                }
                for (const b of bands) hits.push(b);
            }
            return hits;
        };
        for (let y = Math.max(0, box.y0); y <= Math.min(H, box.y1); y++) for (let x = Math.max(0, box.x0); x <= Math.min(W, box.x1); x++) {
            const own = nearest(run, x, y);
            if (own.d > own.half * 1.15 + FLOOR_MARGIN) continue;
            const hits = hitsAt(x, y);
            if (!hits.length) continue;
            // Find the lowest tunnel actually occupying this cell (cavity + 1.25 wall lip) so an overpass
            // NEVER pulls the lower tunnel's floor upward into a blocking wall!
            let minFloor = Infinity;
            for (const h of hits) if (h.d <= h.half + 1.25 && h.floor < minFloor) minFloor = h.floor;
            if (!Number.isFinite(minFloor)) {
                for (const h of hits) if (h.floor < minFloor) minFloor = h.floor;
            }
            let sum = 0, weight = 0, edge = Infinity, rough = 0;
            for (const h of hits) {
                if (h.floor > minFloor + 2.5) continue;
                const w = Math.max(1e-3, (1 - h.d / h.reach) * (1 - h.d / h.reach));
                sum += w * h.floor; weight += w;
                edge = Math.min(edge, (h.d - h.half * 0.55) / (h.half * 0.45 + 1));
                rough = Math.max(rough, h.run.profile === 'hall' ? 0 : (h.run.rough || 0));
            }
            if (!(weight > 0)) continue;
            const t = clamp(edge, 0, 1), foot = rough * 0.7 * t * t * (3 - 2 * t);
            const under = Number(elevation.at(map, Math.min(W - 1, x), Math.min(H - 1, y))) || 0;
            const value = Math.round((sum / weight + foot - under) * 1000) / 1000, i = y * (W + 1) + x;
            if (grid[i] === value) continue;
            grid[i] = value;
            moved.x0 = Math.min(moved.x0, x); moved.x1 = Math.max(moved.x1, x); moved.z0 = Math.min(moved.z0, y); moved.z1 = Math.max(moved.z1, y);
        }
        if (moved.x0 > moved.x1) return null;
        return { x0: Math.max(0, moved.x0 - 1), x1: Math.min(W, moved.x1 + 1), z0: Math.max(0, moved.z0 - 1), z1: Math.min(H, moved.z1 + 1) };
    };

    /**
     * Dig a tunnel along `line` ([x, y] points in tiles; one point for a circular room, or two points with `options.room`
     * for a stretched oval cavern): `options` are width, height, slope, twists, rough, seed, room, and optional `startFloor`/`endFloor`.
     * Returns { index, run, region, moved }.
     */
    const dig = (map, elevation, line, options) => {
        const solid = get(map);
        if (!solid || !line.length) return null;
        const profile = options.profile === 'hall' || options.profile === 'vault' || options.profile === 'cave'
            ? options.profile
            : (solid.profile === 'hall' || solid.profile === 'vault' ? solid.profile : 'cave');
        const seed = Number(options.seed) || 0, width = clamp(Number(options.width) || 5, 2, 40);
        const rough = profile === 'hall' ? 0 : clamp(Number(options.rough) || 0, 0, 1);
        const isRoom = !!options.room || line.length === 1;
        const followHeights = !isRoom && !!options.followHeights && line.every(p => Array.isArray(p) && Number.isFinite(Number(p[2])));
        const twistAmount = isRoom || profile === 'hall' ? 0 : (Number(options.twists) || 0);
        const course = line.length > 1 ? twist(line, twistAmount, width, seed) : [line[0].slice(0, followHeights ? 3 : 2)];
        const points = course.map((p, i) => [
            round(clamp(p[0], 0, map.width)),
            round(clamp(p[1], 0, map.height)),
            followHeights ? round(clamp(Number(p[2]) || 0, -FLOOR_MAX, FLOOR_MAX)) : 0,
            !isRoom && profile !== 'hall' && course.length > 1 ? round(1 + 0.3 * rough * wave(i / 4, seed + 9)) : 1
        ]);
        const groundStart = (Number(elevation.at(map, clamp(Math.floor(points[0][0]), 0, map.width - 1), clamp(Math.floor(points[0][1]), 0, map.height - 1))) || 0) + elevation.terrainHeightAt(map, points[0][0], points[0][1]);
        const start = Number.isFinite(Number(options.startFloor)) ? Number(options.startFloor) : groundStart;
        const slope = isRoom ? 0 : (Number(options.slope) || 0);
        const baseRun = Object.assign(
            { points, width, height: clamp(Number(options.height) || 5, 3.5, 30), rough, slope },
            profile !== 'cave' ? { profile } : {},
            isRoom && Number.isFinite(Number(options.depth)) ? { depth: clamp(Number(options.depth), 2, 40) } : {},
            isRoom ? { room: true } : {}
        );
        let run = followHeights ? baseRun : level(baseRun, runs(map), start);
        if (!followHeights && Number.isFinite(Number(options.endFloor)) && run.points.length > 1) {
            const targetEnd = round(clamp(Number(options.endFloor), -FLOOR_MAX, FLOOR_MAX));
            const firstZ = run.points[0][2], lastIdx = run.points.length - 1;
            const along = [0];
            for (let i = 1; i <= lastIdx; i++) along.push(along[i - 1] + Math.hypot(run.points[i][0] - run.points[i - 1][0], run.points[i][1] - run.points[i - 1][1]));
            const total = Math.max(1e-6, along[lastIdx]);
            run = Object.assign({}, run, {
                points: run.points.map((p, i) => [p[0], p[1], round(firstZ + (targetEnd - firstZ) * (along[i] / total)), p[3]])
            });
        }
        change(map, { runs: runs(map).concat([run]) });
        return { index: runs(map).length - 1, run, region: boundsOf([run]), moved: shape(map, elevation, run) };
    };

    /**
     * Dig a walkable tunnel connecting a map Custom Opening (`{ x, y, z, side, w, h }`) to the nearest existing
     * tunnel/room (or straight inward from the opening mouth when nothing is dug yet), pinning the mouth floor to `opening.z`.
     */
    const connectOpening = (map, elevation, opening, options = {}) => {
        const solid = get(map);
        if (!solid || !opening) return null;
        const w = clamp(Number(opening.w) || Number(options.width) || 5, 3, 40);
        const h = clamp(Number(opening.h) || Number(options.height) || 5, 3.5, 30);
        const side = String(opening.side || '').toLowerCase();
        const W = map.width, H = map.height;
        const horiz = side === 'north' || side === 'south';
        const mx = clamp((Number(opening.x) || 0) + (horiz ? w * 0.5 : 0.5), 0.5, W - 0.5);
        const my = clamp((Number(opening.y) || 0) + (horiz ? 0.5 : w * 0.5), 0.5, H - 0.5);
        const mouthZ = Number.isFinite(Number(opening.z)) ? Number(opening.z) : null;
        // Find the nearest existing dug tunnel/room point to join cleanly.
        let target = null, bestD = Infinity, targetFloor = null;
        for (const existing of runs(map)) {
            for (const p of existing.points || []) {
                const d = Math.hypot(p[0] - mx, p[1] - my);
                if (d < bestD) { bestD = d; target = [p[0], p[1]]; targetFloor = p[2]; }
            }
        }
        if (!target || bestD < 2) {
            const reach = Math.min(16, Math.max(8, Math.min(W, H) * 0.25));
            const dir = side === 'north' ? [0, 1] : side === 'south' ? [0, -1] : side === 'west' ? [1, 0] : side === 'east' ? [-1, 0]
                : [mx < W / 2 ? 1 : -1, my < H / 2 ? 1 : -1];
            target = [clamp(mx + dir[0] * reach, 2, W - 2), clamp(my + dir[1] * reach, 2, H - 2)];
            targetFloor = mouthZ;
        }
        return dig(map, elevation, [[mx, my], target], {
            width: w, height: h, slope: 0, twists: Number(options.twists) || 0.2,
            rough: Number(options.rough) ?? 0.45, seed: Number(options.seed) || 17,
            startFloor: mouthZ, endFloor: targetFloor
        });
    };

    /** Change a run (`patch`: width, height, rough, slope, points, startFloor). Returns { run, region, moved }. */
    const update = (map, elevation, index, patch) => {
        const list = runs(map).slice(), was = list[index];
        if (!was) return null;
        const hasStartFloor = 'startFloor' in patch && Number.isFinite(Number(patch.startFloor));
        const cleanPatch = Object.assign({}, patch);
        delete cleanPatch.startFloor;
        let run = Object.assign({}, was, cleanPatch);
        const startZ = hasStartFloor ? round(clamp(Number(patch.startFloor), -FLOOR_MAX, FLOOR_MAX)) : was.points[0][2];
        if ('slope' in cleanPatch || 'points' in cleanPatch) {
            run = level(run, list.filter((_, i) => i !== index), startZ);
        } else if (hasStartFloor) {
            const delta = startZ - (was.points[0][2] || 0);
            run = Object.assign({}, run, {
                points: run.points.map(p => [p[0], p[1], round(clamp((p[2] || 0) + delta, -FLOOR_MAX, FLOOR_MAX)), p[3] || 1])
            });
        }
        list[index] = run;
        change(map, { runs: list });
        return { run, region: boundsOf([was, run]), moved: shape(map, elevation, run) };
    };

    const remove = (map, index) => {
        const was = runs(map)[index];
        if (!was) return null;
        change(map, { runs: runs(map).filter((_, i) => i !== index) });
        return { run: was, region: boundsOf([was]) };
    };

    /** The run under a point, the one whose middle is nearest; -1 when it is in the rock. */
    const at = (map, x, y) => {
        let best = -1, least = Infinity;
        runs(map).forEach((run, i) => { const n = nearest(run, x, y); if (n.d <= n.half + 0.5 && n.d / n.half < least) { least = n.d / n.half; best = i; } });
        return best;
    };

    /** A run's points pulled by (dx, dy) from the place `grab` ([x, y]) on it, less the farther from there. */
    const bend = (run, grab, dx, dy) => {
        const middle = nearest(run, grab[0], grab[1]).index, reach = Math.max(4, Math.hypot(dx, dy) * 1.6);
        return run.points.map((p, i) => {
            const t = Math.max(0, 1 - Math.abs(i - middle) / reach), w = run.points.length === 1 ? 1 : t * t * (3 - 2 * t);
            return [round(p[0] + dx * w), round(p[1] + dy * w), p[2], p[3]];
        });
    };

    const length = run => run.points.reduce((sum, p, i) => i ? sum + Math.hypot(p[0] - run.points[i - 1][0], p[1] - run.points[i - 1][1]) : 0, 0);

    /** The map was resized: its tunnels move with its cells. */
    const resize = (map, dx, dy) => {
        if (get(map)) change(map, { runs: runs(map).map(run => Object.assign({}, run, { points: run.points.map(p => [p[0] + dx, p[1] + dy, p[2], p[3]]) }))
            .filter(run => run.points.some(p => p[0] >= 0 && p[1] >= 0 && p[0] <= map.width && p[1] <= map.height)) });
    };

    const api = { WALK_SLOPE, get, runs, set, change, resample, twist, nearest, level, steep, boundsOf, changedRegion, shape, dig, connectOpening, update, remove, at, bend, length, resize };
    root.RRMapTunnels = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
