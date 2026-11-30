/**
 * RRSpacePaint - the pictures of the Prop Builder's space bodies (SpaceProp),
 * painted over the sphere they wrap.
 *
 * Every sphere picture is equirectangular: u runs once round the equator
 * from the seam, v from the north pole (row 0) to the south. Each texel is
 * painted from the point of the sphere it covers (`dir`, the same point
 * the mesh puts there), so nothing seams at u = 0 or pinches at a pole.
 * Pictures are { name, width, height, data } (RGBA bytes, sRGB colors).
 *
 * rocky(o) paints a solid world (water, land, caps, craters, lava, city
 * lights) and gives its albedo, a normal map from its heights, a surface
 * map (red occlusion, green roughness, blue metal) for worlds with seas,
 * and a glow picture for city lights or lava. gas(o) paints bands and
 * storms, clouds(o) a cloud layer by its alpha, star(o) a granulated
 * photosphere, rings(o) the strip a ring's radius reads.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const Kit = need('RRNatureKit', './NatureKit.js');
    const { clamp, smooth, lerp } = Kit.vec;

    const TAU = Math.PI * 2;
    /** The point of the unit sphere at (u, v): longitude u * 2π, polar angle v * π (three.js SphereGeometry's own). */
    function dir(u, v) {
        const phi = u * TAU, theta = v * Math.PI, s = Math.sin(theta);
        return [-Math.cos(phi) * s, Math.cos(theta), Math.sin(phi) * s];
    }

    function picture(name, W, H) { return { name, width: W, height: H, data: new Uint8Array(W * H * 4) }; }

    /** Per column and row, the sphere's point pieces: x = cx[i] * sr[j], y = cy[j], z = sx[i] * sr[j]. */
    function grid(W, H) {
        const cx = new Float64Array(W), sx = new Float64Array(W), sr = new Float64Array(H), cy = new Float64Array(H);
        for (let i = 0; i < W; i++) { const phi = (i + 0.5) / W * TAU; cx[i] = -Math.cos(phi); sx[i] = Math.sin(phi); }
        for (let j = 0; j < H; j++) { const theta = (j + 0.5) / H * Math.PI; sr[j] = Math.sin(theta); cy[j] = Math.cos(theta); }
        return { cx, sx, sr, cy };
    }

    /**
     * The value under which `share` of the sphere's area lies (rows weighted by the area they cover). None of it
     * (`share` 0) is -Infinity; all of it is just over the highest value, a finite line everything lies under: an
     * Infinity there read as no line at all, and an Ocean of 100% painted a world with no sea.
     */
    function quantile(values, W, H, sr, share) {
        if (share <= 0) return -Infinity;
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < values.length; k++) { const v = values[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (share >= 1) return hi + Math.max(1e-6, (hi - lo) * 0.01);
        if (!(hi > lo)) return lo;
        const BINS = 1024, hist = new Float64Array(BINS), span = hi - lo;
        let total = 0;
        for (let j = 0; j < H; j++) {
            const w = sr[j];
            for (let i = 0, k = j * W; i < W; i++, k++) { hist[Math.min(BINS - 1, Math.floor((values[k] - lo) / span * BINS))] += w; }
            total += w * W;
        }
        let run = 0;
        for (let b = 0; b < BINS; b++) { run += hist[b]; if (run >= share * total) return lo + span * (b + 1) / BINS; }
        return hi;
    }

    const hex = c => Kit.rgb(c);
    const mix3 = (a, b, t, out) => { out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = a[2] + (b[2] - a[2]) * t; return out; };
    const put = (data, k, c, a = 255) => { data[k] = clamp(c[0] * 255, 0, 255); data[k + 1] = clamp(c[1] * 255, 0, 255); data[k + 2] = clamp(c[2] * 255, 0, 255); data[k + 3] = a; };

    // ── craters ────────────────────────────────────────────────────────────
    /**
     * Craters for a sphere: { c (unit center), a (angular radius), depth },
     * `count` of them, most of them small, the largest about `largest`
     * radians across its rim.
     */
    function craterList(seed, count, largest, smallest = 0.012) {
        const R = Kit.roll(seed * 7 + 3), out = [];
        for (let n = 0; n < count; n++) {
            const z = R.next() * 2 - 1, phi = R.next() * TAU, s = Math.sqrt(1 - z * z);
            const a = smallest * Math.pow(Math.max(largest / smallest, 1), Math.pow(R.next(), 2.6));
            out.push({ c: [s * Math.cos(phi), z, s * Math.sin(phi)], a, depth: 0.55 + R.next() * 0.45, fresh: R.next() < 0.25 });
        }
        return out;
    }

    /** A crater's height at `x` (distance from its center over its radius): a bowl, and a rim that rises past its edge. */
    function craterShape(x) {
        const bowl = x < 1 ? x * x - 1 : 0, rim = Math.exp(-((x - 1) / 0.24) * ((x - 1) / 0.24));
        return bowl + 0.38 * rim;
    }

    /**
     * Every crater added into an equirectangular height field (`scale` its
     * depth per radian of radius) and into a brightness field (floors darker,
     * fresh rims lighter). Each crater only visits the texels it can reach.
     */
    function stampCraters(list, heights, shade, W, H, g, scale) {
        for (const cr of list) {
            const reach = cr.a * 1.7, lat = Math.asin(clamp(cr.c[1], -1, 1)), lon = Math.atan2(cr.c[2], -cr.c[0]);
            const theta = Math.PI / 2 - lat;
            const j0 = Math.max(0, Math.floor((theta - reach) / Math.PI * H)), j1 = Math.min(H - 1, Math.ceil((theta + reach) / Math.PI * H));
            const cosReach = Math.cos(reach), depth = cr.a * scale * cr.depth;
            for (let j = j0; j <= j1; j++) {
                const s = g.sr[j];
                const wide = s < 1e-3 || reach / s >= Math.PI;
                const half = wide ? W / 2 : Math.ceil(Math.asin(Math.min(1, Math.sin(reach) / Math.max(s, 1e-6))) / TAU * W) + 1;
                const ic = Math.round(((lon / TAU) % 1 + 1) % 1 * W - 0.5);
                for (let di = -half; di <= half; di++) {
                    const i = ((ic + di) % W + W) % W;
                    const d = g.cx[i] * s * cr.c[0] + g.cy[j] * cr.c[1] + g.sx[i] * s * cr.c[2];
                    if (d < cosReach) continue;
                    const x = Math.acos(Math.min(1, d)) / cr.a, k = j * W + i;
                    heights[k] += depth * craterShape(x);
                    if (shade) shade[k] *= x < 0.85 ? 0.9 : (cr.fresh && x < 1.25 ? 1.12 : 1);
                }
            }
        }
    }

    /** A normal map (tangent space: red along +u, green up the picture) from an equirectangular height field. */
    function normalMap(name, heights, W, H, g, strength) {
        const pic = picture(name, W, H), D = pic.data, du = TAU / W, dv = Math.PI / H;
        for (let j = 0; j < H; j++) {
            const up = Math.max(0, j - 1), down = Math.min(H - 1, j + 1), across = Math.max(g.sr[j], 0.08) * du;
            for (let i = 0; i < W; i++) {
                const k = j * W + i, l = j * W + (i + W - 1) % W, r = j * W + (i + 1) % W;
                const gx = (heights[r] - heights[l]) / (2 * across), gy = (heights[down * W + i] - heights[up * W + i]) / ((down - up) * dv || 1);
                let x = -gx * strength, y = gy * strength, z = 1;
                const n = 1 / Math.hypot(x, y, z);
                x *= n; y *= n; z *= n;
                D[k * 4] = (x * 0.5 + 0.5) * 255; D[k * 4 + 1] = (y * 0.5 + 0.5) * 255; D[k * 4 + 2] = (z * 0.5 + 0.5) * 255; D[k * 4 + 3] = 255;
            }
        }
        return pic;
    }

    // ── solid worlds ───────────────────────────────────────────────────────
    /**
     * A solid world. `o`: { seed, style (terran, ocean, desert, ice, lava,
     * barren, toxic, moon), W, H, sea (share of the surface under the sea
     * line), continents (0 few large masses .. 1 many small), mountains,
     * caps, craters, craterSize, glow (city lights or lava), colors (five
     * hex: deep, shallow, low, high, peak), prefix (picture names) }.
     */
    /**
     * A solid world's noise over rows `j0` to `j1` (its first pass, nearly all of the time it takes): the ground's
     * height (`base`), the ridges, the wetness and the fine grain. On its own so helper threads paint bands of rows
     * (Rows), each with the same sums as one thread would: the same picture to the bit.
     */
    function rockyFields(o, W, H, j0, j1, base, ridge, wetness, fine, grain) {
        const g = grid(W, H), N = Kit.noise(o.seed), n3 = N.n3, fbm3 = N.fbm3;
        const oct = W >= 3072 ? 9 : W >= 1536 ? 8 : W >= 768 ? 7 : 6, freq = lerp(0.7, 3.4, o.continents), ridges = W >= 1536 ? 5 : 4;
        for (let j = j0; j < j1; j++) for (let i = 0; i < W; i++) {
            const s = g.sr[j], x = g.cx[i] * s, y = g.cy[j], z = g.sx[i] * s, k = j * W + i;
            const wx = fbm3(x * 1.3 + 5.1, y * 1.3, z * 1.3, 2) * 0.35, wy = fbm3(x * 1.3 - 9.4, y * 1.3 + 3.3, z * 1.3, 2) * 0.35;
            base[k] = fbm3((x + wx) * freq, (y + wy) * freq, (z - wx) * freq, oct);
            let r = 0, a = 0.5, f = freq * 2.3;
            for (let q = 0; q < ridges; q++) { const v = 1 - Math.abs(n3(x * f + 7.7, y * f, z * f - 3.1)); r += a * v * v * v; a *= 0.5; f *= 2.1; }
            ridge[k] = r;
            wetness[k] = fbm3(x * 1.7 + 40, y * 1.7, z * 1.7, 3);
            fine[k] = n3(x * 26 + 11, y * 26, z * 26);
            // Fine grain, finer than the relief's own noise: what a close look at a big planet shows.
            grain[k] = n3(x * 110 + 3, y * 110, z * 110) * 0.6 + n3(x * 260, y * 260 + 7, z * 260) * 0.4;
        }
    }

    /** A cloud layer's noise over rows `j0` to `j1`: its cloud systems (`values`) and its high streaks (`wisp`). */
    function cloudFields(o, W, H, j0, j1, values, wisp) {
        const g = grid(W, H), N = Kit.noise(o.seed + 17), fbm3 = N.fbm3, oct = W >= 2048 ? 8 : W >= 1024 ? 7 : 6;
        for (let j = j0; j < j1; j++) for (let i = 0; i < W; i++) {
            const s = g.sr[j], x = g.cx[i] * s, y = g.cy[j], z = g.sx[i] * s, k = j * W + i;
            const w = fbm3(x * 1.4, y * 1.4, z * 1.4, 2) * 0.4;
            // Cloud systems, broken at their edges by a finer layer; and thin streaks of high cloud stretched east to west.
            values[k] = fbm3((x + w) * 2.6, (y - w) * 4.2, (z + w) * 2.6, oct) + fbm3(x * 16 + 5, y * 22, z * 16, 3) * 0.12;
            wisp[k] = fbm3(x * 4 + w * 2, y * 26, z * 4, 3);
        }
    }

    /**
     * Helper threads for big pictures (Node and NW.js, from a thread that may wait: the Prop Builder's preview
     * worker, Node; never a page's own thread, which may not). A picture of 2048 by 1024 or more is painted in bands
     * of rows, one per helper, into shared memory, and the caller waits for them all. One less than the processor's
     * threads, at most six; let go after twenty seconds unused. Anything that goes wrong paints on one thread as before.
     */
    const Rows = { LEAST: 2048 * 1024, MOST: 6, IDLE_MS: 20000, TIMEOUT_MS: 60000, _pool: undefined, _idle: null, why: '' };
    /**
     * Memory the helpers share, `bytes` long or more. In NW.js a worker thread has no SharedArrayBuffer constructor
     * (Chromium keeps it from a context that is not cross-origin isolated) while a WebAssembly memory made shared still
     * is one: its buffer, in 64 KiB pages. Read with views of the length wanted.
     */
    Rows.shared = bytes => (typeof SharedArrayBuffer !== 'undefined' ? new SharedArrayBuffer(bytes)
        : new WebAssembly.Memory({ initial: Math.ceil(bytes / 65536), maximum: Math.ceil(bytes / 65536), shared: true }).buffer);
    Rows.pool = function() {
        if (Rows._pool !== undefined) return Rows._pool;
        Rows._pool = null;
        try {
            if (typeof require !== 'function' || typeof __filename === 'undefined' || typeof Atomics === 'undefined') { Rows.why = 'no ' + (typeof require !== 'function' ? 'require' : typeof __filename === 'undefined' ? '__filename' : 'Atomics'); return null; }
            // Shared memory, on a thread that may wait (a page's own thread throws).
            try { Atomics.wait(new Int32Array(Rows.shared(8), 0, 2), 0, 1, 0); } catch (e) { Rows.why = 'may not wait: ' + (e && e.message); return null; }
            const { Worker } = require('worker_threads'), os = require('os');
            const n = Math.min(Rows.MOST, (os.availableParallelism ? os.availableParallelism() : os.cpus().length) - 1);
            if (n < 2) return null;
            const code = "const { parentPort, workerData } = require('worker_threads'); const Paint = require(workerData.paint);"
                + "parentPort.on('message', m => { try { Paint.rowTasks[m.task](m.o, m.W, m.H, m.j0, m.j1, ...m.fields.map((b, i) => m.wide[i] ? new Float64Array(b, 0, m.W * m.H) : new Float32Array(b, 0, m.W * m.H))); }"
                + " catch (e) { Atomics.store(m.done, 1, 1); } Atomics.add(m.done, 0, 1); Atomics.notify(m.done, 0); });";
            Rows._pool = Array.from({ length: n }, () => { const w = new Worker(code, { eval: true, workerData: { paint: __filename } }); w.unref(); w.on('error', () => Rows.close()); return w; });
        } catch (e) { Rows._pool = null; Rows.why = 'pool: ' + (e && e.message); }
        return Rows._pool;
    };
    Rows.close = function() {
        if (Rows._pool) for (const w of Rows._pool) w.terminate().catch(() => {});
        Rows._pool = undefined;
    };
    /**
     * Fields of W by H painted by `task` (a rowTasks name) on the helpers, one per entry of `wide` (true: a
     * Float64Array, as a field kept at full precision must be; else a Float32Array): the arrays, or null where they can't.
     */
    Rows.run = function(task, o, W, H, wide) {
        if (W * H < Rows.LEAST) return null;
        const pool = Rows.pool();
        if (!pool) return null;
        clearTimeout(Rows._idle);
        const fields = wide.map(w => Rows.shared(W * H * (w ? 8 : 4))), done = new Int32Array(Rows.shared(8), 0, 2);
        const band = Math.ceil(H / pool.length);
        let parts = 0;
        for (let k = 0; k < pool.length; k++) {
            const j0 = k * band, j1 = Math.min(H, j0 + band);
            if (j0 >= j1) break;
            pool[k].postMessage({ task, o, W, H, j0, j1, fields, wide, done });
            parts++;
        }
        const until = Date.now() + Rows.TIMEOUT_MS;
        let ok = true;
        for (let now = Atomics.load(done, 0); now < parts; now = Atomics.load(done, 0)) {
            if (Date.now() >= until) { ok = false; break; }
            Atomics.wait(done, 0, now, Math.max(1, until - Date.now()));
        }
        if (!ok || Atomics.load(done, 1)) { Rows.why = ok ? 'a helper failed' : 'timed out'; Rows.close(); return null; }
        Rows._idle = setTimeout(Rows.close, Rows.IDLE_MS);
        if (Rows._idle && Rows._idle.unref) Rows._idle.unref();
        return fields.map((b, i) => (wide[i] ? new Float64Array(b, 0, W * H) : new Float32Array(b, 0, W * H)));
    };
    const rowTasks = { rockyFields, cloudFields };

    function rocky(o) {
        const W = o.W, H = o.H, g = grid(W, H), N = Kit.noise(o.seed), n3 = N.n3, fbm3 = N.fbm3;
        const style = o.style, wet = style === 'terran' || style === 'ocean' || style === 'toxic';
        const mountains = o.mountains;
        // (The grain is kept at full precision, as it was worked out in place: the colors are the same to the bit.)
        const wide = [false, false, false, false, true];
        let fields = Rows.run('rockyFields', { seed: o.seed, continents: o.continents }, W, H, wide);
        if (!fields) { fields = wide.map(w => (w ? new Float64Array(W * H) : new Float32Array(W * H))); rockyFields(o, W, H, 0, H, ...fields); }
        const [base, ridge, wetness, fine, grains] = fields;
        const sea = quantile(base, W, H, g.sr, o.sea);
        let top = -Infinity, bottom = Infinity;
        for (let k = 0; k < base.length; k++) { if (base[k] > top) top = base[k]; if (base[k] < bottom) bottom = base[k]; }
        const span = Math.max(1e-6, top - bottom), above = Math.max(1e-6, top - (Number.isFinite(sea) ? sea : bottom)), below = Math.max(1e-6, (Number.isFinite(sea) ? sea : top) - bottom);
        // Heights in units of the world's span: the sea line is 0 below it, the land rises with its ridges.
        const heights = new Float32Array(W * H), shade = new Float32Array(W * H).fill(1);
        for (let k = 0; k < base.length; k++) {
            const b = base[k], land = Number.isFinite(sea) ? smooth(sea, sea + span * 0.12, b) : 1;
            heights[k] = (b - bottom) / span + mountains * 0.45 * ridge[k] * land;
        }
        const craterCount = Math.round(Math.pow(o.craters || 0, 1.5) * 700);
        if (craterCount) stampCraters(craterList(o.seed, craterCount, lerp(0.05, 0.34, o.craterSize ?? 0.5)), heights, shade, W, H, g, 0.9);
        const C = o.colors.map(hex), albedo = picture(o.prefix + '-albedo.png', W, H), A = albedo.data;
        const surface = wet ? picture(o.prefix + '-orm.png', W, H) : null, S = surface && surface.data;
        const glowOn = (o.glow || 0) > 0.01 && (style === 'terran' || style === 'ocean' || style === 'toxic' || style === 'lava');
        const glow = glowOn ? picture(o.prefix + '-glow.png', W, H) : null, G = glow && glow.data;
        const cap = o.caps > 0.01 ? 1 - o.caps * 0.38 : 2, col = [0, 0, 0], colW = [0, 0, 0], tmp = [0, 0, 0];
        const seaHeight = Number.isFinite(sea) ? (sea - bottom) / span : -1;
        const lava = style === 'lava', ice = style === 'ice', city = glowOn && !lava;
        const lights = city ? Kit.noise(o.seed + 91) : null, water = Kit.noise(o.seed + 53);
        // Biomes (Earth-like and ocean worlds): forest where it is wet, sand where it is warm and dry, tundra and snow where cold.
        const biomes = style === 'terran' || style === 'ocean', lakes = wet ? (o.lakes ?? 0) : 0;
        const forest = [C[2][0] * 0.55, C[2][1] * 0.68, C[2][2] * 0.5], sand = [Math.min(1, C[3][0] * 1.25 + 0.12), Math.min(1, C[3][1] * 1.15 + 0.1), Math.min(1, C[3][2] * 0.95 + 0.05)];
        const tundra = [C[3][0] * 0.6 + 0.2, C[3][1] * 0.6 + 0.21, C[3][2] * 0.6 + 0.2], lakeColor = [C[1][0] * 0.7 + C[0][0] * 0.3, C[1][1] * 0.7 + C[0][1] * 0.3, C[1][2] * 0.7 + C[0][2] * 0.3];
        const riverWidth = 0.004 + lakes * 0.008;
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
            const k = j * W + i, b = base[k], y = g.cy[j], h = heights[k], lat = Math.abs(y);
            const sj = g.sr[j], px = g.cx[i] * sj, pz = g.sx[i] * sj;
            const grain = grains[k];
            // How much of the texel is land: across the sea line over about a texel and a half (by how fast the
            // height changes here), so a coast is antialiased and the beach and colors follow it, not a stair of texels.
            let share = 1;
            if (Number.isFinite(sea)) {
                const l = base[j * W + (i + W - 1) % W], r = base[j * W + (i + 1) % W], up = base[Math.max(0, j - 1) * W + i], dn = base[Math.min(H - 1, j + 1) * W + i];
                share = clamp(0.5 + (b - sea) / (Math.max(Math.abs(r - l), Math.abs(dn - up)) * 0.75 + 1e-9), 0, 1);
            }
            const under = share < 0.5;
            let rough = 0.92, roughW = 0.92;
            if (share < 1) {
                const depth = clamp((sea - b) / below, 0, 1);
                mix3(C[1], C[0], smooth(0, wet ? 0.16 : 0.7, depth), colW);
                roughW = wet ? 0.28 : ice ? 0.55 : 0.85;
            }
            if (share <= 0) { /* open water */ } else if (biomes) {
                const e = clamp((h - seaHeight) / Math.max(1e-6, 1 + mountains * 0.45 - seaHeight), 0, 1);
                const temp = 1 - lat * 0.9 - e * 0.55 + wetness[k] * 0.15 + fine[k] * 0.05, moist = wetness[k] * 2.4 + fine[k] * 0.12;
                mix3(C[2], forest, smooth(-0.05, 0.4, moist), col);
                mix3(col, sand, smooth(0.5, 0.72, temp) * smooth(0.05, -0.3, moist) * 0.9, col);
                mix3(col, C[3], smooth(0.1, 0.55, e), col);
                // Cold country is tundra and bare rock; snow only where it is coldest (high and far north) and on the peaks.
                mix3(col, tundra, smooth(0.4, 0.18, temp), col);
                mix3(col, C[4], Math.max(smooth(-0.02, -0.14, temp + wetness[k] * 0.12 + grain * 0.06), smooth(0.62, 0.86, e) * Math.min(1, mountains * 1.6) * smooth(-0.3, 0.2, grain + fine[k])), col);
                // A thin beach at the water line, then lakes and rivers in the wet lowlands.
                mix3(col, sand, (1 - smooth(0.003, 0.014, e)) * 0.55, col);
                if (lakes > 0.01 && e < 0.5 && temp > 0.12) {
                    const lake = water.n3(px * 34, y * 34, pz * 34) + moist * 0.15, river = 1 - Math.abs(water.fbm3(px * 4.2 + 9, y * 4.2, pz * 4.2, 4));
                    const wetHere = smooth(0.62 - lakes * 0.1, 0.74 - lakes * 0.1, lake) + smooth(1 - riverWidth * 1.8, 1 - riverWidth * 0.3, river) * smooth(-0.35, 0, moist) * (1 - smooth(0.3, 0.5, e));
                    if (wetHere > 0) { mix3(col, lakeColor, Math.min(1, wetHere), col); rough = lerp(rough, 0.28, Math.min(1, wetHere)); }
                }
            } else {
                const e = clamp((h - seaHeight) / Math.max(1e-6, 1 + mountains * 0.45 - seaHeight), 0, 1);
                mix3(C[2], C[3], smooth(0.04, 0.55, e), col);
                if (style === 'toxic') {
                    // Dry country away from the poles: the lowland's color toward the highland's, lightened.
                    const dry = clamp(-wetness[k] * 3 + (1 - lat) * 0.35 - 0.25, 0, 1) * 0.75;
                    mix3(col, [Math.min(1, C[3][0] * 1.25 + 0.08), Math.min(1, C[3][1] * 1.18 + 0.06), Math.min(1, C[3][2] * 1.05 + 0.03)], dry, col);
                }
                const peak = smooth(0.6, 0.88, e) * Math.min(1, mountains * 1.6);
                if (peak > 0) mix3(col, C[4], peak, col);
            }
            if (share <= 0) { col[0] = colW[0]; col[1] = colW[1]; col[2] = colW[2]; rough = roughW; }
            else if (share < 1) { mix3(colW, col, share, col); rough = lerp(roughW, rough, share); }
            // The caps over land and sea alike, their edge broken by noise.
            if (cap < 2) { const c = smooth(cap - 0.025, cap + 0.025, lat + wetness[k] * 0.08); if (c > 0) { mix3(col, ice ? [1, 1, 1] : C[4], c, col); rough = lerp(rough, 0.6, c); } }
            if (ice && !under) {
                const crack = 1 - Math.abs(fine[k]);
                if (crack > 0.93) mix3(col, C[0], (crack - 0.93) / 0.07 * 0.6, col);
            }
            const v = shade[k] * (1 + fine[k] * (under && wet ? 0.025 : 0.07) + grain * (under && wet ? 0.012 : 0.06));
            tmp[0] = col[0] * v; tmp[1] = col[1] * v; tmp[2] = col[2] * v;
            put(A, k * 4, tmp);
            if (S) { S[k * 4] = 255; S[k * 4 + 1] = rough * 255; S[k * 4 + 2] = 0; S[k * 4 + 3] = 255; }
            if (G) {
                let gl = 0, gc = C[0];
                if (lava) {
                    // Lava seas, and cracks of it across the rock.
                    if (under) gl = 0.55 + 0.45 * smooth(0, 0.3, (sea - b) / below);
                    else { const crack = 1 - Math.abs(fine[k]); gl = crack > 0.9 ? (crack - 0.9) / 0.1 * 0.8 * (1 - smooth(0.2, 0.7, ridge[k])) : 0; }
                    gl *= o.glow;
                } else if (!under && lat < cap - 0.04) {
                    // City lights on low ground near the coasts, in clusters.
                    const e = (h - seaHeight) / Math.max(1e-6, 1 - seaHeight);
                    const near = 1 - smooth(0.02, 0.35, e);
                    const s = g.sr[j], x = g.cx[i] * s, z = g.sx[i] * s;
                    const cl = lights.fbm3(x * 9, y * 9, z * 9, 3) * 0.5 + 0.5, sparkle = lights.n3(x * 140, y * 140, z * 140);
                    gl = smooth(1 - o.glow * 0.7, 1.05 - o.glow * 0.5, cl * (0.6 + near * 0.6)) * (sparkle > -0.1 ? 1 : 0.3);
                    gc = [1, 0.82, 0.5];
                }
                put(G, k * 4, [gc[0] * gl, gc[1] * gl, gc[2] * gl]);
            }
        }
        // Relief: the land's heights, the sea held flat at its line.
        const relief = new Float32Array(W * H);
        for (let k = 0; k < relief.length; k++) relief[k] = Number.isFinite(sea) && base[k] < sea && (wet || lava) ? seaHeight : heights[k];
        const normal = normalMap(o.prefix + '-normal.png', relief, W, H, g, 0.05 + mountains * 0.22 + (o.craters || 0) * 0.12);
        return { albedo, normal, surface, glow };
    }

    // ── gas giants ─────────────────────────────────────────────────────────
    /** Bands of a gas giant: `o` { seed, W, H, bands, turbulence, storms, colors (four bands and the storms), prefix }. */
    function gas(o) {
        const W = o.W, H = o.H, g = grid(W, H), N = Kit.noise(o.seed), n3 = N.n3, fbm3 = N.fbm3, R = Kit.roll(o.seed * 5 + 1);
        const C = o.colors.map(hex), count = lerp(4, 18, o.bands), t = o.turbulence, albedo = picture(o.prefix + '-albedo.png', W, H), A = albedo.data;
        const offsets = [0, 1, 2, 3].map(() => R.next() * 0.6 - 0.3);
        const storms = [];
        for (let n = Math.round(o.storms * 7); n > 0; n--) {
            const lat = (R.next() * 2 - 1) * 0.8, lon = R.next() * TAU, size = lerp(0.04, 0.22, Math.pow(R.next(), 1.8)) * (n === Math.round(o.storms * 7) ? 1.5 : 1);
            storms.push({ y: Math.sin(lat), c: [Math.cos(lat) * -Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)], a: size });
        }
        const col = [0, 0, 0];
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
            const s = g.sr[j], x = g.cx[i] * s, y = g.cy[j], z = g.sx[i] * s, k = j * W + i;
            const q = y + t * 0.16 * fbm3(x * 2.2, y * 7, z * 2.2, 4) + t * 0.05 * n3(x * 9, y * 22, z * 9);
            const b = (q * 0.5 + 0.5) * count, band = Math.floor(b), f = b - band;
            const c0 = C[((band % 4) + 4) % 4], c1 = C[(((band + 1) % 4) + 4) % 4];
            mix3(c0, c1, smooth(0.3 + offsets[((band % 4) + 4) % 4] * 0.3, 0.7, f), col);
            let v = 1 + 0.07 * n3(x * 3, y * 60, z * 3) + 0.04 * n3(x * 14, y * 30, z * 14);
            for (const st of storms) {
                const d = x * st.c[0] + y * st.c[1] + z * st.c[2];
                if (d < Math.cos(st.a * 2.2)) continue;
                // An oval swirl, wider east to west: its color at the eye, a lighter ring about it.
                const dy = (y - st.y) / st.a, dl = Math.acos(Math.min(1, d)) / st.a, r = Math.sqrt(Math.max(0, dl * dl * 0.5 + dy * dy * 0.5) * (1 + dy * dy));
                const eye = 1 - smooth(0.45, 1, r);
                if (eye > 0) mix3(col, C[4], eye * (0.75 + 0.25 * Math.sin(r * 9 + Math.atan2(dy, dl) * 2)), col);
                v *= 1 + 0.12 * Math.exp(-((r - 1.05) / 0.15) * ((r - 1.05) / 0.15));
            }
            put(A, k * 4, [col[0] * v, col[1] * v, col[2] * v]);
        }
        return { albedo, normal: null, surface: null, glow: null };
    }

    // ── clouds ─────────────────────────────────────────────────────────────
    /** A cloud layer: white where `cover` of the sky is clouded, clear (alpha 0) between. `o` { seed, W, H, cover, color, name }. */
    function clouds(o) {
        const W = o.W, H = o.H, g = grid(W, H), N = Kit.noise(o.seed + 17), n3 = N.n3, fbm3 = N.fbm3;
        let fields = Rows.run('cloudFields', { seed: o.seed }, W, H, [false, false]);
        if (!fields) { fields = [new Float32Array(W * H), new Float32Array(W * H)]; cloudFields(o, W, H, 0, H, ...fields); }
        const [values, wisp] = fields;
        const th = quantile(values, W, H, g.sr, 1 - o.cover), pic = picture(o.name, W, H), D = pic.data, c = hex(o.color);
        for (let k = 0; k < values.length; k++) {
            const v = values[k];
            let a = Number.isFinite(th) ? smooth(th - 0.012, th + 0.045, v) * (0.72 + 0.28 * smooth(th, th + 0.18, v)) : (th > 0 ? 0 : 1);
            if (Number.isFinite(th)) a = Math.max(a, smooth(0.18, 0.42, wisp[k]) * smooth(th - 0.16, th - 0.01, v) * 0.32 * Math.min(1, o.cover * 2.5));
            const l = 0.84 + 0.16 * a;
            put(D, k * 4, [c[0] * l, c[1] * l, c[2] * l], clamp(a * 255, 0, 255));
        }
        return pic;
    }

    // ── stars ──────────────────────────────────────────────────────────────
    /** The color of a star at `kelvin` (a blackbody's, fitted), 0..1 sRGB. */
    function starColor(kelvin) {
        const t = clamp(kelvin, 1000, 40000) / 100;
        const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
        const gr = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
        const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
        return [clamp(r, 0, 255) / 255, clamp(gr, 0, 255) / 255, clamp(b, 0, 255) / 255];
    }
    /**
     * The color a star is painted: deeper than its blackbody color (which is
     * nearly white from 4500 K up), as games show them, so a sun reads
     * yellow, a dwarf red and a hot star blue under a bright glow.
     */
    const TINTS = [[2000, [1, 0.24, 0.06]], [3000, [1, 0.42, 0.12]], [4200, [1, 0.62, 0.22]], [5800, [1, 0.82, 0.36]], [7500, [1, 0.95, 0.82]], [10000, [0.8, 0.88, 1]], [20000, [0.55, 0.69, 1]], [30000, [0.42, 0.58, 1]]];
    function starTint(kelvin) {
        const k = clamp(kelvin, TINTS[0][0], TINTS[TINTS.length - 1][0]);
        let n = 1;
        while (n < TINTS.length - 1 && TINTS[n][0] < k) n++;
        const [k0, a] = TINTS[n - 1], [k1, b] = TINTS[n], t = (k - k0) / (k1 - k0);
        return [0, 1, 2].map(d => lerp(a[d], b[d], t));
    }
    const starHex = kelvin => '#' + starTint(kelvin).map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('');

    /** A star's face: `o` { seed, W, H, kelvin, granulation, sunspots, prefix }. */
    function star(o) {
        const W = o.W, H = o.H, g = grid(W, H), N = Kit.noise(o.seed + 5), n3 = N.n3, fbm3 = N.fbm3;
        const c = starTint(o.kelvin), hot = c.map(v => Math.min(1, v * 1.12 + 0.1));
        const pic = picture(o.prefix + '-albedo.png', W, H), D = pic.data, col = [0, 0, 0], spots = o.sunspots;
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
            const s = g.sr[j], x = g.cx[i] * s, y = g.cy[j], z = g.sx[i] * s, k = j * W + i;
            // Granules: bright cells with dark lanes between (a ridged noise), and slow brighter patches.
            const cell = 1 - Math.abs(n3(x * 34, y * 34, z * 34)), cell2 = 1 - Math.abs(n3(x * 71 + 3, y * 71, z * 71));
            const gran = cell * 0.65 + cell2 * 0.35, patch = fbm3(x * 3, y * 3, z * 3, 3);
            let v = 1 - o.granulation * 0.38 * (1 - gran * gran) + patch * 0.12;
            mix3(c, hot, clamp(patch * 1.5 + 0.3, 0, 1) * 0.6, col);
            if (spots > 0.01 && Math.abs(y) < 0.62) {
                const m = fbm3(x * 4.5 + 20, y * 4.5, z * 4.5, 4), edge = 0.42 - spots * 0.22;
                const umbra = smooth(edge + 0.02, edge + 0.07, m), pen = smooth(edge - 0.02, edge + 0.02, m);
                v *= 1 - pen * 0.35 - umbra * 0.35;
            }
            put(D, k * 4, [col[0] * v, col[1] * v, col[2] * v]);
        }
        return { albedo: pic, normal: null, surface: null, glow: null };
    }

    // ── rings ──────────────────────────────────────────────────────────────
    /** A ring's strip (u from its inner to its outer edge): bands and gaps by alpha. `o` { seed, W, color, opacity, name }. */
    function rings(o) {
        const W = o.W, H = 4, N = Kit.noise(o.seed + 29), pic = picture(o.name, W, H), D = pic.data, c = hex(o.color);
        for (let i = 0; i < W; i++) {
            const t = (i + 0.5) / W;
            const bands = 0.55 + 0.3 * N.n3(t * 9, 0.5, 0.5) + 0.25 * N.n3(t * 37, 1.5, 0.5) + 0.15 * N.n3(t * 120, 2.5, 0.5);
            const gaps = smooth(-0.55, -0.35, N.n3(t * 14, 3.5, 0.5)) * (1 - 0.85 * smooth(0.28, 0.32, Math.abs(N.n3(t * 5, 4.5, 0.5))));
            const edges = smooth(0, 0.06, t) * (1 - smooth(0.9, 1, t));
            const a = clamp(bands * gaps * edges * o.opacity * 1.25, 0, 1), l = 0.8 + 0.35 * N.n3(t * 23, 5.5, 0.5);
            for (let j = 0; j < H; j++) put(D, (j * W + i) * 4, [c[0] * l, c[1] * l, c[2] * l], a * 255);
        }
        return pic;
    }

    // ── asteroid rock ──────────────────────────────────────────────────────
    /**
     * A rock's surface over its own sphere (asteroids map it by the direction
     * each point has from the rock's middle): grain, strata and pits in its
     * color and relief, patches of a second tone, and veins of ice or metal.
     * `o` { seed, W, H, color, variation, veins ('none' | 'ice' | 'metal'),
     * veinAmount, prefix }. Gives { albedo, normal, surface (veins only) }.
     */
    function rock(o) {
        const W = o.W, H = o.H, g = grid(W, H), N = Kit.noise(o.seed + 41), n3 = N.n3, fbm3 = N.fbm3, heights = new Float32Array(W * H);
        const base = hex(o.color), other = Kit.shift(base, 0.04 * o.variation, 0.5 * o.variation, -0.1 * o.variation), vein = o.veins === 'ice' ? [0.82, 0.92, 0.98] : [0.86, 0.74, 0.42];
        const veins = o.veins === 'ice' || o.veins === 'metal', albedo = picture(o.prefix + '-albedo.png', W, H), A = albedo.data;
        const surface = veins ? picture(o.prefix + '-orm.png', W, H) : null, S = surface && surface.data, col = [0, 0, 0];
        const oct = W >= 1024 ? 6 : 5, edge = 1 - (0.02 + o.veinAmount * 0.05);
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
            const s = g.sr[j], x = g.cx[i] * s, y = g.cy[j], z = g.sx[i] * s, k = j * W + i;
            const grain = fbm3(x * 9, y * 9, z * 9, oct), fine = n3(x * 60, y * 60, z * 60), strata = Math.sin((y * 0.8 + x * 0.3) * 26 + fbm3(x * 2, y * 2, z * 2, 3) * 6);
            const pits = smooth(0.45, 0.6, n3(x * 24 + 4, y * 24, z * 24));
            let hgt = grain * 0.6 + fine * 0.08 + strata * 0.04 - pits * 0.12;
            mix3(base, other, smooth(-0.2, 0.3, fbm3(x * 2.2 + 8, y * 2.2, z * 2.2, 4)), col);
            let l = 0.82 + grain * 0.35 + fine * 0.08 + strata * 0.03 - pits * 0.18, vm = 0;
            if (veins) {
                vm = smooth(edge, edge + 0.012, 1 - Math.abs(fbm3(x * 3.2 + 2, y * 3.2, z * 3.2, 4)));
                if (vm > 0) { mix3(col, vein, vm, col); l = lerp(l, 1, vm); hgt += vm * 0.05; }
                S[k * 4] = 255; S[k * 4 + 1] = lerp(0.92, o.veins === 'ice' ? 0.25 : 0.3, vm) * 255; S[k * 4 + 2] = o.veins === 'metal' ? vm * 255 : 0; S[k * 4 + 3] = 255;
            }
            heights[k] = hgt;
            put(A, k * 4, [col[0] * l, col[1] * l, col[2] * l]);
        }
        return { albedo, normal: normalMap(o.prefix + '-normal.png', heights, W, H, g, 0.25), surface };
    }

    const api = { Rows, rowTasks, rockyFields, dir, grid, quantile, craterList, craterShape, stampCraters, normalMap, rocky, gas, clouds, star, starColor, starTint, starHex, rings, rock };
    root.RRSpacePaint = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
