/**
 * RRAssemblyFinerParts - finer drawings of long-standing parts of the 3D Assembly Builder.
 *
 * Each keeps its id, facing and extents, so a design made with the part still fits together. Drawn at the part's own
 * default scale (`dims`) about its middle, and handed over as a 1x1x1 unit.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const VP = need('RRAssemblyVehicleParts', './AssemblyVehicleParts.js');
    const City = need('RRAssemblyCityParts', './AssemblyCityParts.js');
    const Cars = need('RRAssemblyCarParts', './AssemblyCarParts.js');
    const Kit = need('RRAssemblyPartKit', './AssemblyPartKit.js');
    const { meshOf, turned, ringed, rod, tube, loft, box } = VP.tools, { cushion } = Cars.tools, { steps, both, lerp, unit, dice, blades, TAU } = Kit;

    const DIMS = {
        arch: [1.4, 1.2, 0.5], u_rib: [1.35, 1.05, 0.55], scythe_wing: [1.95, 0.15, 1.5], exhaust: [0.24, 1.0, 0.45], propeller: [1.15, 1.15, 0.36], thruster: [0.7, 0.7, 0.95],
        lamp: [0.34, 0.22, 0.28], sofa: [1.85, 0.88, 0.88], boulder: [1.35, 0.95, 1.2], tree_canopy: [1.65, 1.35, 1.65], tree_trunk: [0.75, 2.0, 0.75], pine_tree: [1.45, 2.6, 1.45], street_hydrant: [0.46, 0.88, 0.46]
    };
    //-------------------------------------------------------------------------

    /** A limb along a path, its radius given at each point, its skin roughened by `bark`. */
    const limb = (path, radii, sides, bark) => Kit.limb(path, radii, sides, bark);
    /** A band over two legs and a half round between them: its middle line, `from`..`to` along it, `thick` by `deep`. */
    function archBand(half, foot, spring, rise, thick, deep, from, to, n) {
        const leg = spring - foot, bow = Math.PI * (half + rise) / 2, total = leg * 2 + bow;
        const at = s => { const d = s * total; if (d <= leg) return [[-half, foot + d], [-1, 0]]; if (d >= leg + bow) return [[half, spring - (d - leg - bow)], [1, 0]]; const a = Math.PI * (1 - (d - leg) / bow), c = Math.cos(a), v = Math.sin(a), l = Math.hypot(c * rise, v * half); return [[c * half, spring + v * rise], [c * rise / l, v * half / l]]; };
        const h = thick / 2, z = deep / 2, b = Math.min(thick, deep) * 0.12;
        return loft(steps(from, to, n).map(s => { const [p, o] = at(s); return [[h, -z + b], [h, z - b], [h - b, z], [-h + b, z], [-h, z - b], [-h, -z + b], [-h + b, -z], [h - b, -z]].map(([u, w]) => [p[0] + o[0] * u, p[1] + o[1] * u, w]); }), { crease: 0.8 });
    }
    function arch(add) {
        const g = [0.532, -0.54, 0.06, 0.4], T = 0.26; add('dark', archBand(...g, T * 0.86, 0.42, 0.02, 0.98, 60));
        // Stone by stone, a dark joint between; the key stone stands proud.
        const cuts = 15; for (let k = 0; k < cuts; k++) { const key = k === 7, a = lerp(0.02, 0.98, k / cuts), b = lerp(0.02, 0.98, (k + 1) / cuts); add(key ? 'trim' : 'main', archBand(...g, T + (key ? 0.05 : 0), key ? 0.5 : 0.455, a + 0.0025, b - 0.0025, 5)); }
        both(s => { add('trim', box([s * 0.532, -0.565, 0], [0.336, 0.07, 0.5], 0.014)); add('trim', box([s * 0.532, -0.51, 0], [0.31, 0.05, 0.48], 0.016)); add('trim', box([s * 0.532, 0.05, 0], [0.31, 0.045, 0.485], 0.014)); });
    }
    function uRib(add) {
        const g = [0.54, -0.52, -0.18, 0.58]; add('main', archBand(...g, 0.2, 0.44, 0.02, 0.98, 72)); add('dark', archBand(...g, 0.215, 0.12, 0.03, 0.97, 60));
        for (let k = 0; k < 9; k++) { const s = lerp(0.1, 0.9, k / 8); add('trim', archBand(...g, 0.25, 0.53, s - 0.011, s + 0.011, 4)); add('trim', archBand(...g, 0.222, 0.47, s - 0.024, s + 0.024, 6)); }
        both(s => { for (const z of [0.236, -0.236]) add('steel', tube(steps(0.08, 0.92, 40).map(t => { const a = Math.PI * (1 - t); return [Math.cos(a) * 0.44, -0.18 + Math.sin(a) * 0.48, z]; }).filter((p, i, L) => (s > 0 ? i >= L.length / 2 - 1 : i <= L.length / 2)), 0.014, 7));
            add('trim', box([s * 0.54, -0.42, 0], [0.33, 0.2, 0.54], 0.03)); add('glow', box([s * 0.4, -0.36, 0.275], [0.08, 0.16, 0.012], 0.005)); add('dark', box([s * 0.4, -0.36, 0.268], [0.11, 0.19, 0.014], 0.006)); for (const z of [0.2, -0.2]) add('steel', turned([[0.024, 0], [0.024, 0.02], [0.002, 0.024]], 6, 'y', [s * 0.63, -0.32, z], 0.3)); });
    }
    function scytheWing(add) {
        // A crescent: each station has its front and back edge, a foil between, thinning to the tip.
        const lead = x => lerp(-0.69, 0.74, Math.pow((x + 0.975) / 1.95, 1.9)), back = x => lerp(0.58, 0.75, (x + 0.975) / 1.95) - 0.42 * Math.sin(Math.pow((x + 0.975) / 1.95, 0.8) * Math.PI), thick = x => lerp(0.066, 0.012, Math.pow((x + 0.975) / 1.95, 0.8));
        const foil = (x, grow = 0) => { const a = lead(x) - grow, b = Math.max(back(x), lead(x) + 0.02) + grow, t = thick(x) + grow * 0.5; return Array.from({ length: 28 }, (_, i) => { const q = i / 28 * TAU, c = (1 - Math.cos(q)) / 2, h = Math.sin(q) * t * Math.pow(1 - c * 0.86, 0.75); return [x, h, lerp(a, b, c)]; }); };
        add('main', loft(steps(-0.9, 0.965, 30).map(x => foil(x)), { crease: 0.4 })); add('trim', loft([-0.975, -0.955, -0.9, -0.885].map((x, i) => foil(x, [0, 0.007, 0.007, 0][i])), { crease: 0.6 }));
        add('glow', tube(steps(-0.86, 0.95, 40).map(x => [x, 0, lead(x) - 0.004]), 0.011, 8)); const top = (x, k, y) => { const f = foil(x), i = Math.round(k * 14); return [x, f[i][1] * y + 0.0015 * y, f[i][2]]; };
        for (const y of [1, -1]) { for (const k of [0.36, 0.7]) add('dark', tube(steps(-0.86, 0.55, 24).map(x => top(x, k, y)), 0.004, 4)); for (const x of [-0.5, -0.1, 0.28]) add('dark', tube(steps(0.12, 0.86, 10).map(k => top(x, k, y)), 0.004, 4)); }
        for (let k = 0; k < 4; k++) add('steel', turned([[0.02, 0], [0.02, 0.012], [0.002, 0.014]], 8, 'x', [-0.975, 0, -0.4 + k * 0.26], 0.3));
    }
    function exhaust(add) {
        const R = 0.052, bendPath = [[0, -0.5, 0.1], [0, -0.2, 0.1], [0, 0.16, 0.1], ...steps(0, 1, 9).map(t => [0, 0.2 + Math.sin(t * Math.PI / 2) * 0.21, 0.1 - (1 - Math.cos(t * Math.PI / 2)) * 0.12]), [0, 0.45, -0.08]];
        add('chrome', tube(bendPath, R, 24)); const end = bendPath[bendPath.length - 1], cut = [0, 0.49, -0.17]; add('chrome', loft([[end, R], [[0, 0.462, -0.11], R * 1.2], [cut, R * 1.24], [cut, R * 1.08], [[0, 0.46, -0.1], R]].map(([p, r]) => Array.from({ length: 24 }, (_, j) => { const q = j / 24 * TAU; return [p[0] + Math.cos(q) * r, p[1] + Math.sin(q) * r * 0.86, p[2] - Math.sin(q) * r * 0.5]; })), { caps: [false, false], crease: 0.4 })); add('dark', turned([[R, 0], [0.002, 0]], 20, 'z', [0, 0.46, -0.105], 0.3));
        // The heat shield: a curved plate pierced by rows of slots, held off the pipe by two clamps.
        const arc = (r, a) => [Math.cos(a) * r, Math.sin(a) * r]; for (let k = 0; k < 11; k++) { const y = -0.36 + k * 0.045; for (const [a0, a1] of [[0.12, 0.44], [0.56, 0.88]].map(p => p.map(v => v * Math.PI))) add('main', loft([y, y + 0.024].map(h => [...steps(a0, a1, 6).map(a => { const p = arc(0.088, a); return [p[0], h, 0.1 + p[1]]; }), ...steps(a1, a0, 6).map(a => { const p = arc(0.081, a); return [p[0], h, 0.1 + p[1]]; })]), { crease: 0.7 })); }
        for (const [a0, a1] of [[0.04, 0.13], [0.43, 0.57], [0.87, 0.96]].map(p => p.map(v => v * Math.PI))) add('main', loft([-0.4, 0.16].map(h => [...steps(a0, a1, 4).map(a => { const p = arc(0.089, a); return [p[0], h, 0.1 + p[1]]; }), ...steps(a1, a0, 4).map(a => { const p = arc(0.08, a); return [p[0], h, 0.1 + p[1]]; })]), { crease: 0.7 }));
        for (const y of [-0.45, -0.2, 0.1, 0.2]) { add('steel', ringed([[R, -0.014], [R + 0.01, -0.014], [R + 0.013, 0], [R + 0.01, 0.014], [R, 0.014]], 28, 'y', [0, y, 0.1], 0.4)); add('steel', rod([0.02, y, 0.1 - R - 0.014], [-0.02, y, 0.1 - R - 0.014], 0.009, 8)); } add('steel', turned([[0.09, 0], [0.09, 0.02], [0.06, 0.03], [0.06, 0]], 28, 'y', [0, -0.5, 0.1], 0.5));
    }
    function propeller(add) {
        add('trim', turned([[0.002, -0.17], [0.19, -0.17], [0.225, -0.155], [0.23, -0.06], [0.22, 0.0], [0.19, 0.06], [0.14, 0.115], [0.08, 0.155], [0.03, 0.17], [0.002, 0.173]], 40, 'z', [0, 0, 0], 0.5)); add('steel', ringed([[0.222, -0.012], [0.237, -0.01], [0.237, 0.01], [0.222, 0.012]], 40, 'z', [0, 0, -0.1], 0.5));
        for (let k = 0; k < 3; k++) { const a = k / 3 * TAU, c = Math.cos(a), s = Math.sin(a), rows = [[0.16, 0.05, 0.05, 0.9], [0.21, 0.056, 0.042, 0.84], [0.27, 0.088, 0.03, 0.72], [0.34, 0.112, 0.022, 0.58], [0.41, 0.118, 0.017, 0.47], [0.47, 0.106, 0.013, 0.39], [0.52, 0.08, 0.01, 0.34], [0.555, 0.048, 0.007, 0.31], [0.572, 0.016, 0.004, 0.3]];
            const ring = ([r, w, t, p]) => Array.from({ length: 22 }, (_, i) => { const q = i / 22 * TAU, u = Math.cos(q) * w + w * 0.12, v = Math.sin(q) * t * (1 - 0.45 * Math.cos(q)), x = u * Math.cos(p) - v * Math.sin(p), z = u * Math.sin(p) + v * Math.cos(p); return [c * r - s * x, s * r + c * x, z * 0.9 - 0.02]; });
            add('main', loft(rows.map(ring), { crease: 0.3 })); const tip = rows.slice(5, 8).map(([r, w, t, p]) => ring([r, w * 1.012, t * 1.25, p])); add('amber', loft(tip, { crease: 0.3 })); add('steel', limb([[c * 0.17, s * 0.17, -0.02], [c * 0.235, s * 0.235, -0.02], [c * 0.25, s * 0.25, -0.02]], [0.062, 0.062, 0.052], 24)); }
        for (let k = 0; k < 6; k++) { const a = (k + 0.5) / 6 * TAU; add('steel', turned([[0.014, 0], [0.014, -0.012], [0.002, -0.014]], 6, 'z', [Math.cos(a) * 0.13, Math.sin(a) * 0.13, -0.17], 0.3)); }
    }
    function thruster(add) {
        // The bell opens to -z; behind it a combustion head with a mounting flange.
        add('main', turned([[0.32, -0.475], [0.335, -0.47], [0.31, -0.36], [0.27, -0.24], [0.22, -0.12], [0.175, -0.02], [0.17, 0.02], [0.2, 0.06], [0.25, 0.1], [0.27, 0.16], [0.27, 0.34], [0.25, 0.4], [0.2, 0.43], [0.2, 0.475], [0.002, 0.475]], 48, 'z', [0, 0, 0], 0.55)); add('dark', loft([[0.32, -0.475], [0.295, -0.36], [0.255, -0.24], [0.2, -0.12], [0.15, -0.02]].map(([r, z]) => Array.from({ length: 48 }, (_, i) => { const a = -i / 48 * TAU; return [Math.cos(a) * r, Math.sin(a) * r, z]; })), { caps: [false, false], crease: 0.3, whole: false }));
        add('glow', turned([[0.002, -0.2], [0.05, -0.16], [0.11, -0.08], [0.15, -0.03], [0.15, 0.0]], 36, 'z', [0, 0, 0], 0.3)); add('steel', ringed([[0.315, -0.02], [0.345, -0.018], [0.348, 0.012], [0.32, 0.016]], 48, 'z', [0, 0, -0.45], 0.5));
        for (let k = 0; k < 9; k++) { const t = k / 8, z = lerp(-0.4, -0.06, t), r = 0.322 - 0.142 * Math.pow(t, 1.05); add('trim', ringed([[r - 0.016, -0.007], [r + 0.006, -0.006], [r + 0.006, 0.006], [r - 0.016, 0.007]], 44, 'z', [0, 0, z], 0.5)); }
        for (const z of [0.15, 0.25, 0.35]) add('trim', ringed([[0.262, -0.018], [0.285, -0.016], [0.29, 0], [0.285, 0.016], [0.262, 0.018]], 44, 'z', [0, 0, z], 0.4)); add('trim', turned([[0.29, 0.415], [0.3, 0.42], [0.3, 0.45], [0.29, 0.455], [0.002, 0.455]], 44, 'z', [0, 0, 0], 0.5));
        for (let k = 0; k < 10; k++) { const a = k / 10 * TAU, c = Math.cos(a), s = Math.sin(a), p = (r, z) => [c * r, s * r, z]; add('steel', turned([[0.02, 0], [0.02, 0.022], [0.002, 0.025]], 6, 'z', p(0.27, 0.45), 0.3)); if (k % 2) continue; add('dark', rod(p(0.31, 0.26), p(0.318, 0.02), 0.024, 14)); add('chrome', rod(p(0.318, 0.03), p(0.335, -0.2), 0.012, 12)); add('steel', rod(p(0.335, -0.19), p(0.32, -0.25), 0.02, 12)); add('trim', box(p(0.29, 0.25), [0.05, 0.05, 0.07], 0.012)); }
        for (const a of [0.3, 2.4, 4.5]) { const c = Math.cos(a), s = Math.sin(a), p = (r, z) => [c * r, s * r, z]; add('steel', tube([p(0.2, 0.44), p(0.3, 0.4), p(0.312, 0.2), p(0.27, 0.06), p(0.2, 0.0)], 0.013, 9)); }
    }
    function lampPod(add) {
        const oval = (w, h, z, q = 0.3) => Array.from({ length: 36 }, (_, i) => { const a = (i + 0.5) / 36 * TAU, c = Math.cos(a), n = Math.sin(a); return [Math.sign(c) * Math.pow(Math.abs(c), q) * w, Math.sign(n) * Math.pow(Math.abs(n), q) * h, z]; });
        add('trim', loft([oval(0.1, 0.06, -0.138), oval(0.135, 0.085, -0.13), oval(0.155, 0.1, -0.09), oval(0.165, 0.107, 0.05), oval(0.168, 0.109, 0.1), oval(0.168, 0.109, 0.125), oval(0.15, 0.092, 0.128), oval(0.142, 0.084, 0.09)], { crease: 0.6 })); add('chrome', loft([oval(0.15, 0.092, 0.126), oval(0.15, 0.092, 0.132), oval(0.138, 0.08, 0.13), oval(0.128, 0.072, 0.09)], { crease: 0.5 }));
        add('main', loft([oval(0.137, 0.079, 0.1), oval(0.134, 0.077, 0.114), oval(0.11, 0.06, 0.128), oval(0.06, 0.03, 0.135), oval(0.01, 0.005, 0.137)], { crease: 0.2 })); for (const y of [-0.045, 0, 0.045]) add('dark', tube([[-0.16, y, 0.11], [-0.14, y, 0.139], [0.14, y, 0.139], [0.16, y, 0.11]], 0.004, 7)); both(s => add('dark', tube([[s * 0.075, -0.1, 0.11], [s * 0.075, -0.08, 0.139], [s * 0.075, 0.08, 0.139], [s * 0.075, 0.1, 0.11]], 0.004, 7)));
        for (let k = 0; k < 7; k++) add('trim', loft([oval(0.163, 0.109, -0.075 + k * 0.018), oval(0.166, 0.11, -0.072 + k * 0.018), oval(0.166, 0.11, -0.068 + k * 0.018), oval(0.163, 0.109, -0.065 + k * 0.018)], { crease: 0.6 })); both(s => { for (const y of [0.075, -0.075]) add('steel', turned([[0.008, 0], [0.007, 0.004], [0.001, 0.005]], 10, 'z', [s * 0.148, y, 0.124], 0.3)); });
    }
    function sofa(add) {
        const soft = (at, size, lean) => add('main', cushion(at, size, lean || 0)); add('trim', box([0, -0.29, 0], [1.74, 0.1, 0.76], 0.02)); soft([0, -0.19, 0.0], [1.7, 0.16, 0.78]);
        for (const x of [-0.5, 0, 0.5]) { soft([x, -0.045, 0.07], [0.49, 0.2, 0.68]); soft([x, 0.17, -0.2], [0.485, 0.4, 0.2], 0.16); add('trim', tube([[x - 0.225, -0.01, 0.4], [x, -0.004, 0.408], [x + 0.225, -0.01, 0.4]], 0.005, 5)); }
        soft([0, 0.12, -0.34], [1.66, 0.6, 0.18], 0.08); both(s => { soft([s * 0.84, -0.06, 0.02], [0.17, 0.42, 0.8]); add('main', loft([[-0.39, 0.55], [-0.375, 0.85], [-0.33, 1], [0.38, 1], [0.415, 0.85], [0.425, 0.5]].map(([z, k]) => Array.from({ length: 24 }, (_, i) => { const a = i / 24 * TAU; return [s * 0.84 + Math.cos(a) * 0.105 * k, 0.17 + Math.sin(a) * 0.09 * k, z]; })), { crease: 0.3 })); add('steel', turned([[0.02, 0], [0.014, 0.006], [0.002, 0.008]], 12, 'z', [s * 0.84, 0.17, 0.425], 0.3));
            for (const z of [0.32, -0.32]) add('dark', turned([[0.024, 0], [0.034, 0.03], [0.045, 0.11], [0.002, 0.11]], 18, 'y', [s * 0.8, -0.44, z], 0.4)); });
        // Two throw cushions with piped edges.
        both(s => { const c = [s * 0.64, 0.14, -0.02], t = s * 0.35, pt = (u, v, d) => { const x = u * Math.cos(t) - d * Math.sin(t), z = u * Math.sin(t) + d * Math.cos(t); return [c[0] + x, c[1] + v, c[2] + z - v * 0.25]; }, R = 0.16, edge = k => Array.from({ length: 32 }, (_, i) => { const a = i / 32 * TAU, q = 0.42; return [Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), q) * R * k, Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), q) * R * k]; });
            add('trim', loft([[0.05, -0.062], [0.5, -0.052], [0.82, -0.034], [1, 0], [0.82, 0.034], [0.5, 0.052], [0.05, 0.062]].map(([k, d]) => edge(k).map(([u, v]) => pt(u, v, d))), { crease: 0.2 })); const rim = edge(1.01).map(([u, v]) => pt(u, v, 0)); rim.push(rim[0]); add('main', tube(rim, 0.007, 5)); });
    }
    function boulder(add) {
        // Rock broken along planes: a ball cut back by a scatter of flats, then worn a little.
        const rock = (slot, c, r, seed, cuts) => { const roll = dice(seed), planes = Array.from({ length: cuts }, () => { const y = roll() * 1.7 - 0.7, a = roll() * TAU, w = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y))); return { n: unit([Math.cos(a) * w, y, Math.sin(a) * w]), d: 0.66 + roll() * 0.24 }; }), U = 44, V = 26;
            add(slot, loft(Array.from({ length: V + 1 }, (_, j) => { const b = j / V * Math.PI; return Array.from({ length: U }, (_, i) => { const a = i / U * TAU, n = [Math.sin(b) * Math.cos(a), -Math.cos(b), Math.sin(b) * Math.sin(a)]; let t = 1; for (const p of planes) { const k = n[0] * p.n[0] + n[1] * p.n[1] + n[2] * p.n[2]; if (k > 0) t = Math.min(t, p.d / k); } t *= 1 + 0.012 * Math.sin(n[0] * 23 + seed) * Math.sin(n[1] * 19) + 0.008 * Math.sin(n[2] * 41 + n[1] * 37); return [c[0] + n[0] * t * r[0], Math.max(-0.47, c[1] + n[1] * t * r[1]), c[2] + n[2] * t * r[2]]; }); }), { crease: 0.93 })); };
        rock('main', [-0.08, -0.02, -0.02], [0.6, 0.52, 0.56], 17, 26); rock('main', [0.4, -0.26, 0.26], [0.3, 0.27, 0.33], 71, 20); rock('main', [-0.42, -0.31, 0.3], [0.24, 0.2, 0.26], 131, 18); rock('trim', [0.34, -0.36, -0.36], [0.2, 0.16, 0.2], 311, 16); rock('main', [0.02, -0.4, 0.53], [0.11, 0.08, 0.1], 419, 14); rock('trim', [-0.55, -0.41, -0.2], [0.11, 0.08, 0.13], 523, 14);
    }
    function treeCanopy(add) {
        const roll = dice(911), clumps = [[0, 0.2, 0, 0.42], [-0.4, 0.0, 0.25, 0.32], [0.4, 0.02, 0.22, 0.33], [0.12, -0.02, -0.42, 0.32], [-0.36, 0.1, -0.3, 0.3], [0.32, 0.27, -0.12, 0.3], [-0.24, 0.32, 0.16, 0.3], [0.04, 0.4, -0.06, 0.27], [0.48, -0.16, -0.18, 0.24], [-0.5, -0.15, -0.04, 0.24], [0.04, -0.08, 0.46, 0.26]], leaves = [];
        for (const [x, y, z, r] of clumps) { add('main', turned(steps(0, 1, 7).map(t => [Math.max(0.002, Math.sin(t * Math.PI) * r * 0.58), -Math.cos(t * Math.PI) * r * 0.58]), 10, 'y', [x, y, z], 0.2)); const n = Math.round(r * 560);
            for (let k = 0; k < n; k++) { const q = 1 - 2 * (k + 0.5) / n, a = k * 2.39996, w = Math.sqrt(1 - q * q), d = [Math.cos(a) * w, q, Math.sin(a) * w], R = r * (0.6 + roll() * 0.38), at = [x + d[0] * R, y + d[1] * R, z + d[2] * R]; if (clumps.some(c => c[3] !== r && Math.hypot(at[0] - c[0], at[1] - c[1], at[2] - c[2]) < c[3] * 0.7)) continue;
                const s = roll() * TAU, t = unit([-d[2], 0.001, d[0]]), b = [d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]], tilt = 0.25 + roll() * 0.5, along = unit([0, 1, 2].map(i => t[i] * Math.cos(s) + b[i] * Math.sin(s) + d[i] * tilt - (i === 1 ? 0.35 : 0))), side = unit([along[1] * d[2] - along[2] * d[1], along[2] * d[0] - along[0] * d[2], along[0] * d[1] - along[1] * d[0]]), long = 0.1 + roll() * 0.06;
                leaves.push({ at, along, side, long, wide: long * 0.62, shade: unit([d[0], d[1] + 0.35, d[2]]) }); } }
        add('main', blades(leaves)); for (let k = 0; k < 6; k++) { const a = k / 6 * TAU + 0.4, r = 0.3 + (k % 2) * 0.12; add('bark', limb([[0, -0.66, 0], [Math.cos(a) * 0.07, -0.46, Math.sin(a) * 0.07], [Math.cos(a) * r * 0.6, -0.26, Math.sin(a) * r * 0.6], [Math.cos(a) * r, -0.02, Math.sin(a) * r]], [0.062, 0.05, 0.034, 0.016], 12)); }
    }
    function treeTrunk(add) {
        const bark = (seed, deep) => (q, t) => 1 + deep * (0.6 * Math.abs(Math.sin(q * 5.5 + Math.sin(t * 9 + seed) * 0.8)) + 0.4 * Math.sin(q * 13 + t * 21 + seed) - 0.3), path = steps(0, 1, 26).map(t => [Math.sin(t * 3.1) * 0.035, -0.98 + t * 1.42, Math.sin(t * 2.3 + 0.6) * 0.03 - 0.017]);
        add('main', limb(path, path.map((_, i) => { const t = i / 26; return 0.175 * (1 - t * 0.42) + 0.11 * Math.pow(Math.max(0, 1 - t * 5.5), 2); }), 44, bark(1, 0.16)));
        for (let k = 0; k < 7; k++) { const a = k / 7 * TAU + 0.3 * Math.sin(k * 7), c = Math.cos(a), s = Math.sin(a), far = 0.33 + 0.035 * Math.sin(k * 3); add('main', limb([[c * 0.08, -0.62, s * 0.08], [c * 0.15, -0.79, s * 0.15], [c * 0.22, -0.91, s * 0.22], [c * far, -0.975, s * far], [c * (far + 0.035), -0.995, s * (far + 0.035)]], [0.075, 0.075, 0.06, 0.034, 0.01], 16, bark(k, 0.14))); }
        [[0.3, 0.98, 0.1], [2.2, 0.9, 0.02], [4.0, 0.99, 0.12], [5.3, 0.84, -0.06]].forEach(([a, top, from], k) => { const c = Math.cos(a), s = Math.sin(a), P = [[0.02, from + 0.18, 0], [c * 0.1, from + 0.38, s * 0.1], [c * 0.2, lerp(from + 0.4, top, 0.55), s * 0.2], [c * 0.33, top, s * 0.33]]; add('main', limb(P, [0.095, 0.078, 0.055, 0.03], 20, bark(k * 2, 0.13))); const m = P[2]; add('main', limb([P[1], [m[0] - s * 0.05, m[1] - 0.02, m[2] + c * 0.05], [m[0] - s * 0.13, Math.min(0.99, m[1] + 0.13), m[2] + c * 0.13]], [0.04, 0.03, 0.013], 12, bark(k, 0.1))); });
        add('dark', limb([[0.13, -0.28, 0.1], [0.148, -0.28, 0.114]], [0.052, 0.036], 18, q => 1 + 0.12 * Math.sin(q * 3))); add('main', tube(Array.from({ length: 21 }, (_, i) => { const q = i / 20 * TAU; return [0.138 + Math.cos(q) * 0.036, -0.28 + Math.sin(q) * 0.062, 0.106 - Math.cos(q) * 0.046]; }), 0.016, 8));
    }
    function pineTree(add) {
        const roll = dice(4177), sprays = []; add('bark', limb(steps(0, 1, 14).map(t => [Math.sin(t * 4) * 0.012, -1.3 + t * 2.4, 0]), steps(0, 1, 14).map(t => 0.075 * (1 - t * 0.9) + 0.05 * Math.pow(Math.max(0, 1 - t * 9), 2)), 20, (q, t) => 1 + 0.12 * Math.abs(Math.sin(q * 5 + t * 12))));
        const tiers = 15; for (let k = 0; k < tiers; k++) { const t = k / (tiers - 1), y = -0.84 + Math.pow(t, 0.92) * 2.0, reach = 0.7 * Math.pow(1 - t, 0.82) + 0.07, n = Math.round(lerp(11, 5, t));
            for (let i = 0; i < n; i++) { const a = (i + (k % 2) * 0.5 + roll() * 0.35) / n * TAU, c = Math.cos(a), s = Math.sin(a), R = reach * (0.86 + roll() * 0.14), drop = lerp(0.3, 0.05, t), at = q => [c * R * q, y + 0.05 - drop * q * q * R * 1.5 + 0.05 * Math.max(0, q - 0.7), s * R * q], m = Math.max(3, Math.round(R * 11));
                for (let j = 0; j <= m; j++) { const q = 0.16 + 0.84 * j / m, p = at(q), f = at(Math.min(1.05, q + 0.05)), d = unit([f[0] - p[0], f[1] - p[1], f[2] - p[2]]), side = [-s, 0, c], w = 0.17 * Math.min(1, R * 2.4) * (1.3 - q * 0.7) + 0.03; if (j === m) { sprays.push({ at: p, along: d, side, long: w * 1.2, wide: w * 0.55, shade: unit([c * 0.7, 0.8, s * 0.7]) }); continue; } for (const e of [1, -1]) { const along = unit([d[0] * 0.75 + side[0] * e, d[1] * 0.75 - 0.22, d[2] * 0.75 + side[2] * e]); sprays.push({ at: p, along, side: unit([along[2], 0, -along[0]]), long: w, wide: w * 0.56, shade: unit([c * 0.7 + side[0] * e * 0.2, 0.85, s * 0.7 + side[2] * e * 0.2]) }); } } } }
        for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; sprays.push({ at: [0, 1.1, 0], along: unit([Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35]), side: [-Math.sin(a), 0, Math.cos(a)], long: 0.18, wide: 0.05, shade: [0, 1, 0] }); }
        add('main', blades(sprays));
    }
    const streetHydrant = add => City.tools.hydrant((slot, m) => { const k = 0.555; for (let i = 0; i < m.positions.length; i += 3) { m.positions[i] *= k; m.positions[i + 1] = m.positions[i + 1] * k - 0.436; m.positions[i + 2] *= k; } add(slot, m); }, 0, 'main');

    const THEMES = [['RRAssemblyFinerHulls', './AssemblyFinerHulls.js'], ['RRAssemblyFinerTech', './AssemblyFinerTech.js'], ['RRAssemblyFinerHomes', './AssemblyFinerHomes.js'], ['RRAssemblyFinerMechs', './AssemblyFinerMechs.js'], ['RRAssemblyFinerProps', './AssemblyFinerProps.js']].map(([n, f]) => need(n, f)).filter(Boolean);
    const MAKERS = { arch, u_rib: uRib, scythe_wing: scytheWing, exhaust, propeller, thruster, lamp: lampPod, sofa, boulder, tree_canopy: treeCanopy, tree_trunk: treeTrunk, pine_tree: pineTree, street_hydrant: streetHydrant };
    const theme = id => THEMES.find(t => Object.prototype.hasOwnProperty.call(t.PARTS, id));
    /** Draws a part at its default `scale` into a block's slots as a unit about its middle. */
    function build(id, addM, scale) {
        const k = scale || DIMS[id], T = theme(id), take = (slot, mesh) => {
            if (!mesh || !mesh.index || !mesh.index.length) return;
            const P = mesh.positions, N = mesh.normals;
            for (let i = 0; i < P.length; i += 3) { P[i] /= k[0]; P[i + 1] /= k[1]; P[i + 2] /= k[2]; const n = unit([N[i] * k[0], N[i + 1] * k[1], N[i + 2] * k[2]]); N[i] = n[0]; N[i + 1] = n[1]; N[i + 2] = n[2]; }
            addM(slot, mesh);
        };
        if (T) T.PARTS[id](Kit.painter(k, take)); else MAKERS[id](take);
    }
    const api = { has: id => !!theme(id) || Object.prototype.hasOwnProperty.call(MAKERS, id), build, glow: id => (theme(id) || { GLOW: {} }).GLOW[id] || null, ids: () => Object.keys(MAKERS).concat(...THEMES.map(t => Object.keys(t.PARTS))) };
    root.RRAssemblyFinerParts = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
