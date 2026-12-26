/**
 * RRAssemblyCityParts - city buildings and street pieces at real size for the 3D Assembly Builder.
 *
 * Drawn in tiles (about 0.6 m each: a storey is 6 tiles, a car 7.5 long) and handed over as 1x1x1 units; the default
 * scale is a tenth of the real size, so a design's exported model stands right at ten tiles to the Builder's unit.
 * Windows are openings with depth, a sill and a frame, not a picture of them.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const VP = need('RRAssemblyVehicleParts', './AssemblyVehicleParts.js');
    const { meshOf, turned, ringed, rod, tube, loft, box } = VP.tools;
    const TAU = Math.PI * 2;

    /** Sizes in tiles. */
    const PARTS = [
        { id: 'glass_tower', label: 'Glass office tower', cat: 'arch', icon: 'panel', size: [26, 100, 21], mat: 'concrete', color: '#aab3ba' },
        { id: 'deco_tower', label: 'Stepped stone tower', cat: 'arch', icon: 'stepped', size: [26, 122, 21], mat: 'stone', color: '#c2b49a' },
        { id: 'ribbon_tower', label: 'Ribbon window tower', cat: 'arch', icon: 'panel', size: [26, 78, 21], mat: 'concrete', color: '#c9c5ba' },
        { id: 'brick_midrise', label: 'Brick apartment block', cat: 'arch', icon: 'window', size: [12.6, 44, 21], mat: 'brick', color: '#94513c' },
        { id: 'corner_shops', label: 'Row of shops', cat: 'arch', icon: 'awning', size: [26, 17, 13], mat: 'brick', color: '#a9795a' },
        { id: 'street_mast', label: 'City street lamp', cat: 'props', icon: 'lamppost', size: [4.6, 13.5, 1], mat: 'smooth', color: '#3a4046' },
        { id: 'signal_mast', label: 'Traffic signal', cat: 'props', icon: 'lamppost', size: [7.4, 10.4, 1.2], mat: 'smooth', color: '#3a4046' },
        { id: 'pavement_set', label: 'Bench, bin and hydrant', cat: 'props', icon: 'chair', size: [7.5, 2.2, 1.6], mat: 'smooth', color: '#6d5a42' }
    ];
    const BY_ID = new Map(PARTS.map(p => [p.id, p]));

    /** Quads gathered into one mesh, flat shaded: [a, b, c, d] each, facing `out`. */
    function sheet() {
        const points = [], tris = [];
        const quad = (a, b, c, d, out) => {
            const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
            const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], at = points.length, flip = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
            points.push(a, b, c, d);
            tris.push(flip ? [at, at + 2, at + 1] : [at, at + 1, at + 2], flip ? [at, at + 3, at + 2] : [at, at + 2, at + 3]);
        };
        return { quad, tris, mesh: () => (tris.length ? meshOf(points, tris, 0.98, false) : null) };
    }
    /** A plain block into a sheet, by its lowest and highest corners; `skip` names sides nobody sees. */
    function block(s, lo, hi, skip) {
        const [x0, y0, z0] = lo, [x1, y1, z1] = hi, no = skip || '';
        if (!no.includes('l')) s.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
        if (!no.includes('r')) s.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0]);
        if (!no.includes('b')) s.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1]);
        if (!no.includes('f')) s.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
        if (!no.includes('t')) s.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]);
        if (!no.includes('d')) s.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
    }
    /**
     * The four walls of a floor plan `w` by `d` tiles about (0, cz), each as a face with its own along, up and out:
     * `draw(face, length)`, where `face.at(along, up, out)` is a point (along from its middle).
     */
    function walls(w, d, cx, cz, draw) {
        for (const [ux, uz, nx, nz, long, half] of [[1, 0, 0, 1, w, d / 2], [-1, 0, 0, -1, w, d / 2], [0, -1, 1, 0, d, w / 2], [0, 1, -1, 0, d, w / 2]]) {
            const at = (u, y, o) => [cx + ux * u + nx * (half + o), y, cz + uz * u + nz * (half + o)];
            draw({ at, out: [nx, 0, nz], along: [ux, 0, uz], quad: (s, u0, u1, y0, y1, o) => s.quad(at(u0, y0, o), at(u1, y0, o), at(u1, y1, o), at(u0, y1, o), [nx, 0, nz]),
                block: (s, u0, u1, y0, y1, o0, o1) => { const a = at(u0, y0, o0), b = at(u1, y1, o1); block(s, [0, 1, 2].map(k => Math.min(a[k], b[k])), [0, 1, 2].map(k => Math.max(a[k], b[k])), nz > 0 ? 'b' : nz < 0 ? 'f' : nx > 0 ? 'l' : 'r'); } }, long);
        }
    }
    /** An opening in a wall cell with its reveals, glass, frame, a crossbar or two and a sill. */
    function opening(S, f, u0, u1, y0, y1, a0, a1, b0, b1, { deep = 0.42, bars = 1, cross = 0.6, sill = true, lintel = false } = {}) {
        // The wall round it: [u0..u1] by [y0..y1], the hole [a0..a1] by [b0..b1].
        f.quad(S.main, u0, u1, y0, b0, 0); f.quad(S.main, u0, u1, b1, y1, 0); f.quad(S.main, u0, a0, b0, b1, 0); f.quad(S.main, a1, u1, b0, b1, 0);
        const al = f.along, neg = al.map(x => -x), at = f.at;
        S.main.quad(at(a0, b0, 0), at(a0, b0, -deep), at(a0, b1, -deep), at(a0, b1, 0), al); S.main.quad(at(a1, b0, 0), at(a1, b0, -deep), at(a1, b1, -deep), at(a1, b1, 0), neg);
        S.main.quad(at(a0, b1, 0), at(a1, b1, 0), at(a1, b1, -deep), at(a0, b1, -deep), [0, -1, 0]); S.main.quad(at(a0, b0, 0), at(a1, b0, 0), at(a1, b0, -deep), at(a0, b0, -deep), [0, 1, 0]);
        f.quad(S.glass, a0, a1, b0, b1, -deep);
        for (let k = 1; k <= bars; k++) { const u = a0 + (a1 - a0) * k / (bars + 1); f.quad(S.trim, u - 0.07, u + 0.07, b0, b1, -deep + 0.09); }
        if (cross) { const y = b0 + (b1 - b0) * cross; f.quad(S.trim, a0, a1, y - 0.07, y + 0.07, -deep + 0.1); }
        for (const [p, q, r, t] of [[a0, a0 + 0.12, b0, b1], [a1 - 0.12, a1, b0, b1], [a0, a1, b0, b0 + 0.12], [a0, a1, b1 - 0.12, b1]]) f.quad(S.trim, p, q, r, t, -deep + 0.08);
        if (sill) f.block(S.ledge, a0 - 0.22, a1 + 0.22, b0 - 0.28, b0, -0.1, 0.24);
        if (lintel) f.block(S.ledge, a0 - 0.18, a1 + 0.18, b1, b1 + 0.42, -0.05, 0.12);
    }
    const sheets = () => ({ main: sheet(), trim: sheet(), glass: sheet(), glow: sheet(), ledge: sheet() });
    function finish(add, S) { for (const [name, slot] of [['main', 'main'], ['ledge', 'main'], ['trim', 'trim'], ['glass', 'glass'], ['glow', 'glow']]) add(slot, S[name].mesh()); }
    /** A small settled choice from two numbers. */
    const roll = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

    /** Shops along the foot of a building: glazed fronts between piers, doors, signs over them, awnings, light inside. */
    function shopfront(add, S, w, d, cz, high, { awnings = true, seed = 1, sides = 4 } = {}) {
        let n = 0;
        walls(w, d, 0, cz, (f, long) => {
            n++;
            if (n > sides) { f.quad(S.main, -long / 2, long / 2, 0, high, 0); return; }
            const bays = Math.max(1, Math.round(long / 5.2)), b = long / bays, top = high - 2.3, deep = 0.7;
            for (let k = 0; k < bays; k++) {
                const u0 = -long / 2 + k * b, u1 = u0 + b, a0 = u0 + 0.5, a1 = u1 - 0.5, door = roll(k + n * 7, seed) > 0.62, at = f.at;
                f.quad(S.main, u0, a0, 0, high, 0); f.quad(S.main, a1, u1, 0, high, 0); f.quad(S.main, a0, a1, top, high, 0);
                f.block(S.ledge, u0 - 0.02, u0 + 0.5, 0, 0.9, 0, 0.16); f.block(S.ledge, a1, u1 + 0.02, 0, 0.9, 0, 0.16);
                S.main.quad(at(a0, 0, 0), at(a0, 0, -deep), at(a0, top, -deep), at(a0, top, 0), f.along); S.main.quad(at(a1, 0, 0), at(a1, 0, -deep), at(a1, top, -deep), at(a1, top, 0), f.along.map(x => -x));
                S.trim.quad(at(a0, top, 0), at(a1, top, 0), at(a1, top, -deep), at(a0, top, -deep), [0, -1, 0]);
                const kick = door ? 0 : 0.75; if (kick) f.block(S.trim, a0, a1, 0, kick, -deep, -deep + 0.12);
                f.quad(S.glass, a0, a1, kick, top, -deep);
                for (const u of door ? [a0 + (a1 - a0) * 0.3, a0 + (a1 - a0) * 0.5, a0 + (a1 - a0) * 0.7] : [a0 + (a1 - a0) / 2]) f.block(S.trim, u - 0.06, u + 0.06, kick, top, -deep, -deep + 0.12);
                f.block(S.trim, a0, a1, top - 1.15, top - 1.0, -deep, -deep + 0.12); f.block(S.trim, a0, a0 + 0.13, 0, top, -deep, -deep + 0.12); f.block(S.trim, a1 - 0.13, a1, 0, top, -deep, -deep + 0.12);
                if (door) for (const u of [0.46, 0.54]) f.block(S.trim, a0 + (a1 - a0) * u - 0.03, a0 + (a1 - a0) * u + 0.03, 1.4, 2.3, -deep + 0.1, -deep + 0.2);
                // A sign board with lit letters, a lamp strip, an awning over some.
                f.block(S.trim, a0 - 0.1, a1 + 0.1, top + 0.45, top + 1.65, 0, 0.18);
                const letters = 4 + Math.floor(roll(k, n + seed) * 4), wide = (a1 - a0 - 1) / letters; for (let q = 0; q < letters; q++) if (roll(q + k * 5, n * 3 + seed) > 0.12) f.quad(S.glow, a0 + 0.5 + q * wide, a0 + 0.5 + q * wide + wide * 0.62, top + 0.75, top + 1.35, 0.2);
                if (awnings && roll(k * 3 + n, seed + 4) > 0.45) { const out = 1.9, y0 = top + 0.35, y1 = top - 0.75; for (let q = 0; q < 6; q++) { const p = a0 + (a1 - a0) * q / 6, r = a0 + (a1 - a0) * (q + 1) / 6, s = q % 2 ? S.glow : S.trim; s.quad(at(p, y0, 0.02), at(r, y0, 0.02), at(r, y1, out), at(p, y1, out), [f.out[0], 1, f.out[2]]); s.quad(at(p, y1, out), at(r, y1, out), at(r, y1 - 0.35, out), at(p, y1 - 0.35, out), f.out); s.quad(at(p, y0 - 0.05, 0.02), at(r, y0 - 0.05, 0.02), at(r, y1 - 0.05, out), at(p, y1 - 0.05, out), [-f.out[0], -1, -f.out[2]]); } }
            }
            f.block(S.ledge, -long / 2 - 0.25, long / 2 + 0.25, high - 0.55, high, -0.1, 0.45);
        });
    }
    /** What stands on a flat roof `w` by `d` at `y`: gravel deck, parapet with a cap, stair hut, air units with fans, ducts, tank, aerials. */
    function roof(add, S, w, d, cx, cz, y, seed, { tank = false, mast = 0, wall = 1.5 } = {}) {
        S.trim.quad([cx - w / 2, y, cz - d / 2], [cx + w / 2, y, cz - d / 2], [cx + w / 2, y, cz + d / 2], [cx - w / 2, y, cz + d / 2], [0, 1, 0]);
        walls(w, d, cx, cz, (f, long) => { f.quad(S.main, -long / 2, long / 2, y, y + wall, 0); S.main.quad(f.at(-long / 2 + 0.4, y, -0.4), f.at(long / 2 - 0.4, y, -0.4), f.at(long / 2 - 0.4, y + wall, -0.4), f.at(-long / 2 + 0.4, y + wall, -0.4), f.out.map(v => -v)); f.block(S.ledge, -long / 2 - 0.15, long / 2 + 0.15, y + wall, y + wall + 0.22, -0.55, 0.15); });
        const spots = [[-0.27, -0.2], [0.24, -0.26], [-0.22, 0.26], [0.27, 0.22]], hut = Math.floor(roll(seed, 3) * 4);
        spots.forEach(([a, b], i) => {
            const x = cx + a * w, z = cz + b * d;
            if (i === hut) { block(S.main, [x - 2, y, z - 1.7], [x + 2, y + 4.4, z + 1.7], 'd'); block(S.ledge, [x - 2.25, y + 4.4, z - 1.95], [x + 2.25, y + 4.65, z + 1.95]); block(S.trim, [x - 0.75, y, z + 1.7], [x + 0.75, y + 3.3, z + 1.78], 'b'); return; }
            if (tank && i === (hut + 2) % 4) {
                for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) add('trim', rod([x + p * 1.25, y, z + q * 1.25], [x + p, y + 4, z + q], 0.13, 6));
                add('main', turned([[1.9, 4], [2, 4.1], [2, 7.6], [1.9, 7.7], [0.1, 9]], 20, 'y', [x, y, z], 0.6)); for (const h of [4.7, 5.7, 6.7]) add('trim', ringed([[1.98, h], [2.07, h + 0.06], [2.07, h + 0.14], [1.98, h + 0.2]], 20, 'y', [x, y, z], 0.5)); return;
            }
            // An air unit on a frame: louvred sides, two fans under guards.
            block(S.ledge, [x - 1.9, y + 0.3, z - 1.2], [x + 1.9, y + 2.4, z + 1.2]); for (let k = 0; k < 6; k++) for (const s of [1, -1]) { const h = y + 0.55 + k * 0.28; block(S.trim, [x - 1.7, h, s > 0 ? z + 1.2 : z - 1.26], [x + 1.7, h + 0.12, s > 0 ? z + 1.26 : z - 1.2]); }
            for (const s of [-0.95, 0.95]) { add('trim', ringed([[0.62, 0], [0.76, 0], [0.76, 0.3], [0.62, 0.3]], 16, 'y', [x + s, y + 2.4, z], 0.7)); for (let k = 0; k < 4; k++) { const t = k / 4 * TAU + 0.4; add('trim', rod([x + s, y + 2.55, z], [x + s + Math.cos(t) * 0.62, y + 2.55, z + Math.sin(t) * 0.62], 0.07, 4)); } }
        });
        block(S.trim, [cx - w * 0.2, y + 0.4, cz - 0.35], [cx + w * 0.22, y + 1.15, cz + 0.35]);
        add('trim', rod([cx + w * 0.1, y, cz + d * 0.05], [cx + w * 0.1, y + 1.9, cz + d * 0.05], 0.22, 8));
        if (mast) { add('trim', rod([cx, y, cz], [cx, y + mast * 0.62, cz], 0.32, 8)); add('trim', rod([cx, y + mast * 0.6, cz], [cx, y + mast, cz], 0.13, 6)); for (let k = 1; k < 5; k++) add('trim', rod([cx - 0.9, y + mast * k * 0.13, cz], [cx + 0.9, y + mast * k * 0.13, cz], 0.07, 5)); add('glow', box([cx, y + mast, cz], [0.4, 0.4, 0.4], 0.08)); }
    }

    function glassTower(add) {
        const S = sheets(), w = 25, d = 20, foot = 9, floors = 14, storey = 6, top = foot + floors * storey;
        shopfront(add, S, w - 1.4, d - 1.4, 0, foot, { awnings: false, seed: 11 });
        walls(w - 1.4, d - 1.4, 0, 0, (f, long) => { for (const u of [-long / 2 + 0.5, -long / 6, long / 6, long / 2 - 0.5]) f.block(S.ledge, u - 0.45, u + 0.45, 0, foot, -0.2, 0.72); });
        walls(w, d, 0, 0, (f, long) => {
            const bays = Math.round(long / 3.1), b = long / bays;
            for (let k = 0; k < floors; k++) {
                const y = foot + k * storey, plant = k === 7;
                for (let i = 0; i < bays; i++) { const u = -long / 2 + i * b; if (plant) { for (let q = 0; q < 6; q++) f.block(S.trim, u, u + b, y + 0.7 + q * 0.85, y + 1.2 + q * 0.85, -0.3, -0.05); continue; } f.quad(S.glass, u, u + b, y + 1.5, y + storey - 0.2, -0.12); f.quad(S.glass, u, u + b, y + 0.2, y + 1.3, -0.12); }
                f.block(S.ledge, -long / 2, long / 2, y - 0.2, y + 0.2, -0.3, 0.12); if (!plant) f.block(S.trim, -long / 2, long / 2, y + 1.3, y + 1.5, -0.3, 0.02);
            }
            for (let i = 0; i <= bays; i++) { const u = -long / 2 + i * b; f.block(S.ledge, u - 0.11, u + 0.11, foot, top, -0.2, 0.34); }
            f.block(S.ledge, -long / 2 - 0.1, long / 2 + 0.1, top - 0.2, top + 0.8, -0.4, 0.36);
        });
        S.main.quad([-w / 2, foot, -d / 2], [w / 2, foot, -d / 2], [w / 2, foot, d / 2], [-w / 2, foot, d / 2], [0, -1, 0]);
        roof(add, S, w - 0.6, d - 0.6, 0, 0, top + 0.4, 5, { wall: 1.8 });
        finish(add, S);
    }
    function decoTower(add) {
        const S = sheets(), foot = 9, storey = 6; let y = foot;
        shopfront(add, S, 25, 20, 0, foot, { seed: 23, awnings: false });
        for (const [w, d, floors] of [[25, 20, 6], [19, 15, 6], [13, 10.5, 4]]) {
            const top = y + floors * storey;
            walls(w, d, 0, 0, (f, long) => {
                const bays = Math.max(2, Math.round(long / 4.2)), b = long / bays;
                for (let i = 0; i < bays; i++) for (let k = 0; k < floors; k++) { const u = -long / 2 + i * b, v = y + k * storey; opening(S, f, u, u + b, v, v + storey, u + b * 0.24, u + b * 0.76, v + 1.5, v + 5.1, { deep: 0.62, sill: false, cross: 0.55 }); f.block(S.trim, u + b * 0.24, u + b * 0.76, v + 0.35, v + 1.3, -0.3, -0.06); }
                // Piers running the whole height between the windows, their heads standing over the edge.
                for (let i = 0; i <= bays; i++) { const u = -long / 2 + i * b, wide = i === 0 || i === bays ? 0.75 : 0.42; f.block(S.ledge, u - wide, u + wide, y, top + (i % 2 ? 1.6 : 2.5), -0.1, 0.42); }
                f.block(S.ledge, -long / 2 - 0.3, long / 2 + 0.3, y - 0.1, y + 0.5, -0.2, 0.55); f.block(S.ledge, -long / 2, long / 2, top - 0.5, top + 0.9, -0.3, 0.22);
            });
            if (floors > 4) { S.trim.quad([-w / 2, top + 0.02, -d / 2], [w / 2, top + 0.02, -d / 2], [w / 2, top + 0.02, d / 2], [-w / 2, top + 0.02, d / 2], [0, 1, 0]); for (const [p, q] of [[-1, -1], [1, 1]]) block(S.ledge, [p * (w / 2 - 1.6) - 1, top, q * (d / 2 - 1.3) - 0.7], [p * (w / 2 - 1.6) + 1, top + 1.6, q * (d / 2 - 1.3) + 0.7]); }
            y = top;
        }
        // The crown: three shrinking steps, lit slots, a spire.
        for (const [w, d, h] of [[10.5, 8.4, 4], [7.4, 6, 3.6], [4.4, 3.6, 3]]) { block(S.main, [-w / 2, y, -d / 2], [w / 2, y + h, d / 2], 'd'); walls(w, d, 0, 0, (f, long) => { for (let k = 0; k < 3; k++) { const u = (k - 1) * long * 0.28; f.quad(S.glow, u - long * 0.05, u + long * 0.05, y + 0.6, y + h - 0.7, 0.03); f.block(S.ledge, u - long * 0.12, u - long * 0.07, y, y + h + 0.5, 0, 0.25); f.block(S.ledge, u + long * 0.07, u + long * 0.12, y, y + h + 0.5, 0, 0.25); } }); y += h; }
        add('trim', turned([[0.9, 0], [0.55, 1.5], [0.16, 5], [0.03, 9.5]], 10, 'y', [0, y, 0], 0.5)); add('glow', box([0, y + 9.6, 0], [0.35, 0.35, 0.35], 0.08));
        finish(add, S);
    }
    function ribbonTower(add) {
        const S = sheets(), w = 25, d = 20, foot = 9, floors = 11, storey = 6, top = foot + floors * storey;
        shopfront(add, S, w - 0.6, d - 0.6, 0, foot, { seed: 37 });
        walls(w, d, 0, 0, (f, long) => {
            const core = long > 22 ? 4 : 0;
            for (let k = 0; k < floors; k++) {
                const y = foot + k * storey, at = f.at; f.quad(S.main, -long / 2, long / 2, y, y + 2.1, 0); f.quad(S.main, -long / 2, long / 2, y + 5.3, y + storey, 0);
                S.main.quad(at(-long / 2, y + 2.1, 0), at(long / 2, y + 2.1, 0), at(long / 2, y + 2.1, -0.7), at(-long / 2, y + 2.1, -0.7), [0, 1, 0]); S.main.quad(at(-long / 2, y + 5.3, 0), at(long / 2, y + 5.3, 0), at(long / 2, y + 5.3, -0.7), at(-long / 2, y + 5.3, -0.7), [0, -1, 0]);
                const panes = Math.round(long / 2.6), b = long / panes; for (let i = 0; i < panes; i++) { const u = -long / 2 + i * b; f.quad(S.glass, u, u + b, y + 2.1, y + 5.3, -0.6); f.block(S.trim, u - 0.07, u + 0.07, y + 2.1, y + 5.3, -0.7, -0.44); }
                f.block(S.ledge, -long / 2 - 0.05, long / 2 + 0.05, y + 1.9, y + 2.14, -0.05, 0.22);
                for (let i = 1; i < 5; i++) { const u = -long / 2 + long * i / 5; f.block(S.trim, u - 0.03, u + 0.03, y, y + 1.9, -0.02, 0.012); }
            }
            if (core) { f.block(S.ledge, -core / 2, core / 2, foot, top + 3, -0.8, 0.9); for (let k = 0; k < floors; k++) f.quad(S.glass, -0.55, 0.55, foot + k * storey + 1.6, foot + k * storey + 4.8, 0.92); }
            for (const u of [-long / 2 + 0.6, long / 2 - 0.6]) f.block(S.ledge, u - 0.6, u + 0.6, foot, top, -0.75, 0.1);
        });
        roof(add, S, w, d, 0, 0, top, 9, { mast: 13, wall: 1.4 });
        finish(add, S);
    }
    function brickMidrise(add) {
        const S = sheets(), w = 12, d = 20, foot = 8.4, floors = 5, storey = 6, top = foot + floors * storey;
        shopfront(add, S, w, d, 0, foot, { seed: 53 });
        walls(w, d, 0, 0, (f, long) => {
            const bays = Math.max(2, Math.round(long / 4)), b = long / bays;
            for (let k = 0; k < floors; k++) for (let i = 0; i < bays; i++) { const u = -long / 2 + i * b, y = foot + k * storey; opening(S, f, u, u + b, y, y + storey, u + b * 0.26, u + b * 0.74, y + 1.5, y + 4.9, { lintel: true, bars: 1, cross: 0.5 }); if (roll(i + k * 5, long) > 0.8) { f.block(S.ledge, u + b * 0.32, u + b * 0.68, y + 1.5, y + 2.6, -0.3, 0.75); f.block(S.trim, u + b * 0.35, u + b * 0.65, y + 1.65, y + 2.45, 0.7, 0.8); } }
            f.block(S.ledge, -long / 2 - 0.1, long / 2 + 0.1, foot + storey * 4 - 0.25, foot + storey * 4 + 0.15, -0.1, 0.2);
            // Cornice on brackets.
            f.block(S.ledge, -long / 2 - 0.5, long / 2 + 0.5, top + 0.4, top + 0.95, -0.2, 0.85); f.block(S.ledge, -long / 2 - 0.2, long / 2 + 0.2, top - 0.35, top + 0.4, -0.2, 0.4); for (let i = 0; i <= bays * 2; i++) { const u = -long / 2 + i * long / (bays * 2); f.block(S.ledge, u - 0.16, u + 0.16, top - 0.5, top + 0.4, 0.1, 0.7); }
        });
        // The fire escape down one side: landings, rails, stairs between them.
        const X = w / 2; for (let k = 0; k < floors; k++) { const y = foot + k * storey + 1.2; block(S.trim, [X + 0.1, y, -4], [X + 1.7, y + 0.12, 4]); for (const h of [0.8, 1.6]) add('trim', rod([X + 1.65, y + h, -4], [X + 1.65, y + h, 4], 0.05, 4)); for (let q = 0; q <= 6; q++) add('trim', rod([X + 1.65, y, -4 + q * 8 / 6], [X + 1.65, y + 1.6, -4 + q * 8 / 6], 0.04, 4)); if (k < floors - 1) { const s = k % 2 ? 1 : -1; for (const x of [X + 0.5, X + 1.3]) add('trim', rod([x, y, -3 * s], [x, y + storey, 3 * s], 0.07, 4)); for (let q = 1; q < 10; q++) block(S.trim, [X + 0.5, y + storey * q / 10, -3 * s + 6 * s * q / 10 - 0.2], [X + 1.3, y + storey * q / 10 + 0.06, -3 * s + 6 * s * q / 10 + 0.2]); } }
        roof(add, S, w, d, 0, 0, top + 0.5, 21, { tank: true, wall: 1.3 });
        finish(add, S);
    }
    function cornerShops(add) {
        const S = sheets(), w = 25, d = 12, foot = 8, top = 14;
        shopfront(add, S, w, d, 0, foot, { seed: 71 });
        walls(w, d, 0, 0, (f, long) => {
            const bays = Math.max(2, Math.round(long / 4.2)), b = long / bays; for (let i = 0; i < bays; i++) { const u = -long / 2 + i * b; opening(S, f, u, u + b, foot, top, u + b * 0.2, u + b * 0.8, foot + 1.2, foot + 4.8, { lintel: true, bars: 2, cross: 0.62 }); }
            f.block(S.ledge, -long / 2 - 0.4, long / 2 + 0.4, top + 0.2, top + 0.7, -0.2, 0.65); for (let i = 0; i <= bays; i++) { const u = -long / 2 + i * b; f.block(S.ledge, u - 0.35, u + 0.35, foot, top + 0.2, -0.05, 0.2); }
        });
        roof(add, S, w, d, 0, 0, top + 0.3, 33, { wall: 1.4 });
        finish(add, S);
    }

    //-------------------------------------------------------------------------
    // The street

    function streetMast(add) {
        // A cast foot with an access door and bolts, a tapering pole with collars, a swept arm, a flat lamp head with its lens and fins.
        const x = -1.7; add('main', turned([[0.44, 0], [0.44, 0.14], [0.4, 0.2], [0.3, 0.26], [0.27, 0.42], [0.25, 1.75], [0.28, 1.8], [0.28, 1.9], [0.2, 1.98], [0.175, 2.1], [0.13, 7], [0.095, 12.3]], 28, 'y', [x, 0, 0], 0.55));
        for (const y of [0.56, 1.66, 7.0, 11.4]) { const r = y < 2 ? 0.285 : y < 8 ? 0.15 : 0.12; add('dark', ringed([[r - 0.04, -0.05], [r, -0.05], [r + 0.012, 0], [r, 0.05], [r - 0.04, 0.05]], 28, 'y', [x, y, 0], 0.4)); }
        for (let k = 0; k < 4; k++) { const a = (k + 0.5) / 4 * TAU; add('steel', turned([[0.045, 0], [0.045, 0.06], [0.02, 0.08], [0.002, 0.08]], 6, 'y', [x + Math.cos(a) * 0.37, 0.2, Math.sin(a) * 0.37], 0.3)); }
        add('main', box([x, 1.1, 0.25], [0.24, 0.72, 0.05], 0.02)); add('steel', turned([[0.025, 0], [0.025, 0.02], [0.002, 0.02]], 8, 'z', [x + 0.07, 1.1, 0.275], 0.3)); add('main', turned([[0.1, 0], [0.12, 0.04], [0.09, 0.12], [0.002, 0.17]], 18, 'y', [x, 12.3, 0], 0.3));
        const arm = Array.from({ length: 15 }, (_, i) => { const t = i / 14; return [x + t * 2.55, 11.75 + Math.sin(t * Math.PI / 2) * 1.45, 0]; }); add('main', tube(arm, 0.07, 14)); add('main', tube([[x, 12.2, 0], [x + 0.55, 12.62, 0], [x + 1.05, 12.78, 0]], 0.032, 8));
        const head = (u, w, y0, y1) => [[u, y0, -w], [u, y0, w], [u, (y0 + y1) / 2, w * 1.04], [u, y1 - 0.02, w * 0.7], [u, y1, 0], [u, y1 - 0.02, -w * 0.7], [u, (y0 + y1) / 2, -w * 1.04]];
        add('main', loft([head(0.75, 0.08, 13.12, 13.28), head(0.95, 0.2, 13.11, 13.33), head(1.3, 0.3, 13.1, 13.36), head(2.05, 0.3, 13.09, 13.33), head(2.25, 0.22, 13.1, 13.28), head(2.3, 0.12, 13.12, 13.22)], { crease: 0.3 }));
        for (let k = 0; k < 6; k++) add('main', box([1.15 + k * 0.1, 13.38, 0], [0.022, 0.09, 0.34], 0.006)); add('dark', box([1.62, 13.085, 0], [0.98, 0.04, 0.46], 0.012)); add('lamp', box([1.62, 13.066, 0], [0.88, 0.03, 0.38], 0.01)); add('dark', turned([[0.05, 0], [0.05, 0.08], [0.002, 0.1]], 12, 'y', [1.95, 13.33, 0], 0.3));
    }
    function signalMast(add) {
        const x = -3.3; add('main', turned([[0.44, 0], [0.44, 0.12], [0.38, 0.2], [0.27, 0.26], [0.24, 0.5], [0.17, 0.7], [0.14, 9.4], [0.17, 9.44], [0.17, 9.56], [0.002, 9.68]], 28, 'y', [x, 0, 0], 0.5)); add('main', tube(Array.from({ length: 13 }, (_, i) => { const t = i / 12; return [x + t * 6.75, 8.75 + Math.sin(t * Math.PI / 2) * 0.6, 0]; }), 0.085, 14));
        for (let k = 0; k < 4; k++) { const a = (k + 0.5) / 4 * TAU; add('steel', turned([[0.045, 0], [0.045, 0.06], [0.02, 0.08], [0.002, 0.08]], 6, 'y', [x + Math.cos(a) * 0.37, 0.2, Math.sin(a) * 0.37], 0.3)); }
        // Heads on a backplate, each lens under its own hood; red over amber over green.
        for (const [u, y, lit] of [[3.2, 8.3, 2], [0.6, 8.15, 2], [x + 0.62, 5.6, 0]]) {
            add('dark', box([u, y, 0.02], [0.64, 1.94, 0.42], 0.09)); add('dark', box([u, y, -0.16], [0.98, 2.28, 0.03], 0.012)); for (const [w, h, ox, oy] of [[0.98, 0.05, 0, 1.115], [0.98, 0.05, 0, -1.115], [0.05, 2.28, 0.465, 0], [0.05, 2.28, -0.465, 0]]) add('amber', box([u + ox, y + oy, -0.142], [w, h, 0.012], 0.003));
            for (let k = 0; k < 3; k++) { const c = [u, y + 0.6 - k * 0.6, 0.24]; add(k === lit ? ['redglow', 'amber', 'green'][k] : ['red', 'dark', 'dark'][k], turned([[0.215, 0], [0.19, 0.03], [0.12, 0.055], [0.002, 0.066]], 24, 'z', c, 0.2)); add('dark', ringed([[0.215, -0.02], [0.215, 0.035], [0.245, 0.035], [0.25, -0.02]], 24, 'z', c, 0.4));
                const hood = Array.from({ length: 13 }, (_, i) => (-0.12 + i / 12 * 1.24) * Math.PI); for (const [r0, face] of [[0.25, 1], [0.236, -1]]) { const P = [], t = []; hood.forEach(a => { const deep = 0.04 + 0.3 * Math.pow(Math.max(0, Math.sin(a)), 0.5) + 0.03; P.push([c[0] + Math.cos(a) * r0, c[1] + Math.sin(a) * r0, c[2]], [c[0] + Math.cos(a) * r0, c[1] + Math.sin(a) * r0, c[2] + deep]); }); for (let i = 0; i < 12; i++) { const q = i * 2; t.push(...(face > 0 ? [[q, q + 1, q + 3], [q, q + 3, q + 2]] : [[q, q + 3, q + 1], [q, q + 2, q + 3]])); } add('dark', meshOf(P, t, 0.3, false)); } }
            if (u > x + 1) { add('steel', rod([u, y + 1.0, -0.03], [u, y + 1.42, -0.03], 0.045, 10)); } else for (const o of [0.7, -0.7]) add('steel', rod([u - 0.3, y + o, 0], [x, y + o, 0], 0.04, 8));
        }
        // A walk sign and its push button, and a street name blade.
        add('dark', box([x, 4.4, 0.28], [0.56, 0.6, 0.26], 0.06)); add('lamp', box([x, 4.4, 0.415], [0.42, 0.46, 0.012], 0.004)); add('redglow', box([x, 4.33, 0.424], [0.2, 0.22, 0.01], 0.003)); for (let k = 0; k < 4; k++) add('redglow', box([x - 0.075 + k * 0.05, 4.5, 0.424], [0.034, 0.13, 0.01], 0.003)); add('amber', box([x, 1.9, 0.18], [0.2, 0.34, 0.1], 0.03)); add('steel', turned([[0.055, 0], [0.05, 0.03], [0.002, 0.036]], 16, 'z', [x, 1.94, 0.23], 0.3));
        add('dark', box([-1.6, 8.75, 0.02], [1.5, 0.36, 0.03], 0.01)); add('lamp', box([-1.6, 8.75, 0.038], [1.06, 0.1, 0.006], 0.002));
    }
    function hydrant(add, h, slot) {
        // Hydrant: flanges with bolts, a ribbed bonnet, capped outlets on chains.
        add(slot, turned([[0.3, 0], [0.3, 0.09], [0.2, 0.12], [0.185, 0.2], [0.185, 0.3], [0.24, 0.32], [0.24, 0.4], [0.19, 0.43], [0.185, 1.0], [0.25, 1.03], [0.25, 1.12], [0.23, 1.15], [0.21, 1.28], [0.14, 1.4], [0.07, 1.46], [0.002, 1.47]], 28, 'y', [h, 0, 0], 0.45)); add('steel', turned([[0.06, 1.44], [0.06, 1.55], [0.002, 1.56]], 5, 'y', [h, 0, 0], 0.3));
        for (const [y, r] of [[0.4, 0.215], [1.12, 0.222]]) for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; add('steel', turned([[0.022, 0], [0.022, 0.03], [0.002, 0.032]], 6, 'y', [h + Math.cos(a) * r, y, Math.sin(a) * r], 0.3)); } for (let k = 0; k < 10; k++) { const a = k / 10 * TAU, c = Math.cos(a), n = Math.sin(a); add(slot, tube([[h + c * 0.225, 1.17, n * 0.225], [h + c * 0.2, 1.3, n * 0.2], [h + c * 0.1, 1.43, n * 0.1]], 0.014, 5)); }
        for (const [axis, s, r] of [['x', 1, 0.1], ['x', -1, 0.1], ['z', 1, 0.14]]) { add(slot, turned([[r * 0.85, 0.12 * s], [r * 0.85, 0.26 * s], [r * 1.15, 0.27 * s], [r * 1.15, 0.35 * s], [r * 0.9, 0.38 * s], [0.002, 0.39 * s]], 20, axis, [h, 0.82, 0], 0.4)); add('steel', turned([[0.035, 0.38 * s], [0.035, 0.43 * s], [0.002, 0.432 * s]], 5, axis, [h, 0.82, 0], 0.3)); }
    }
    function pavementSet(add) {
        // Bench: shaped slats on cast frames with arms.
        const at = -1.6; for (let k = 0; k < 5; k++) add('main', box([at, 0.86 - Math.abs(k - 2) * 0.008 + (k === 4 ? -0.02 : 0), -0.38 + k * 0.19], [3.6, 0.075, 0.155], 0.025)); for (let k = 0; k < 4; k++) add('main', box([at, 1.12 + k * 0.215, -0.54 - k * 0.055], [3.6, 0.16, 0.06], 0.022));
        for (const x of [-3.1, -1.6, -0.1]) { add('dark', tube([[x, 0.02, 0.5], [x, 0.4, 0.4], [x, 0.78, 0.42], [x, 0.8, 0.0], [x, 0.78, -0.46], [x, 1.2, -0.6], [x, 1.86, -0.77]], 0.045, 8)); add('dark', tube([[x, 0.78, -0.3], [x, 0.4, -0.44], [x, 0.02, -0.66]], 0.045, 8)); for (const z of [0.5, -0.66]) add('dark', turned([[0.09, 0], [0.08, 0.05], [0.002, 0.06]], 12, 'y', [x, 0, z], 0.4)); if (x !== -1.6) add('dark', tube([[x, 0.8, 0.42], [x, 1.12, 0.46], [x, 1.24, 0.34], [x, 1.24, -0.2], [x, 1.2, -0.58]], 0.042, 8)); for (let k = 0; k < 5; k++) add('steel', turned([[0.02, 0], [0.014, 0.012], [0.002, 0.014]], 8, 'y', [x, 0.9 - Math.abs(k - 2) * 0.008, -0.38 + k * 0.19], 0.3)); }
        // Bin: steel staves round a dark can, a rolled rim, a hooded lid.
        const b = 1.4; add('dark', turned([[0.38, 0], [0.42, 0.06], [0.45, 1.36], [0.002, 1.36]], 28, 'y', [b, 0, 0], 0.5)); for (let k = 0; k < 26; k++) { const a = k / 26 * TAU, c = Math.cos(a), n = Math.sin(a); add('steel', tube([[b + c * 0.44, 0.1, n * 0.44], [b + c * 0.475, 0.7, n * 0.475], [b + c * 0.5, 1.2, n * 0.5], [b + c * 0.54, 1.36, n * 0.54]], 0.024, 5)); }
        for (const [y, r] of [[0.12, 0.45], [0.72, 0.482], [1.37, 0.54]]) add('steel', ringed([[r - 0.02, -0.03], [r + 0.022, -0.03], [r + 0.03, 0], [r + 0.022, 0.03], [r - 0.02, 0.03]], 32, 'y', [b, y, 0], 0.4)); add('dark', turned([[0.52, 1.42], [0.54, 1.46], [0.5, 1.56], [0.36, 1.72], [0.16, 1.8], [0.002, 1.82]], 28, 'y', [b, 0.12, 0], 0.3)); for (let k = 0; k < 4; k++) { const a = (k + 0.5) / 4 * TAU; add('steel', rod([b + Math.cos(a) * 0.47, 1.36, Math.sin(a) * 0.47], [b + Math.cos(a) * 0.47, 1.6, Math.sin(a) * 0.47], 0.024, 6)); }
        hydrant(add, 3.1, 'red');
    }

    const MAKERS = { glass_tower: glassTower, deco_tower: decoTower, ribbon_tower: ribbonTower, brick_midrise: brickMidrise, corner_shops: cornerShops, street_mast: streetMast, signal_mast: signalMast, pavement_set: pavementSet };
    /** Draws a part into a block's slots as a unit about its middle: its real size divided out, to come back with its scale. */
    function build(id, addM) {
        const k = BY_ID.get(id).size;
        MAKERS[id]((slot, mesh) => {
            if (!mesh || !mesh.index || !mesh.index.length) return;
            const P = mesh.positions, N = mesh.normals;
            for (let i = 0; i < P.length; i += 3) {
                P[i] /= k[0]; P[i + 1] = P[i + 1] / k[1] - 0.5; P[i + 2] /= k[2];
                const x = N[i] * k[0], y = N[i + 1] * k[1], z = N[i + 2] * k[2], l = Math.hypot(x, y, z) || 1; N[i] = x / l; N[i + 1] = y / l; N[i + 2] = z / l;
            }
            addM(slot, mesh);
        });
    }

    const BLOCKS = PARTS.map(p => ({ id: p.id, label: p.label, cat: p.cat, icon: p.icon, defScale: p.size.map(v => v / 10), defMat: p.mat, defColor: p.color }));
    const api = { BLOCKS, tools: { hydrant }, has: id => BY_ID.has(id), build, size: id => BY_ID.get(id).size.slice() };
    root.RRAssemblyCityParts = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
