/**
 * RRSalvageDystopia - high-detail post-apocalyptic & cyberpunk hell-hole
 * clutter builders for 3D Prop Builder › Wasteland & Salvage (SalvageProp).
 *
 * Adds 10 recognizable, richly detailed salvage props:
 *   burnbarrel, toxicdrums, cart, rubble, barricade, ewaste,
 *   vending, botwreck, cablesnarl, brokensign
 */
(function(root) {
    'use strict';

    const CM = root.RRContainerMesh || (typeof require === 'function' ? require('./ContainerMesh.js') : null);
    const { add, sub, scale, norm, cross } = CM.vec;
    const TAU = Math.PI * 2;

    const IDS = new Set([
        'burnbarrel', 'toxicdrums', 'cart', 'rubble', 'barricade',
        'ewaste', 'vending', 'botwreck', 'cablesnarl', 'brokensign'
    ]);

    function beamBetween(a, b, w, h) {
        const d = sub(b, a), len = Math.hypot(d[0], d[1], d[2]);
        if (len < 1e-5) return null;
        const dir = scale(d, 1 / len);
        const up = Math.abs(dir[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
        const right = norm(cross(up, dir));
        const realUp = norm(cross(dir, right));
        const mid = scale(add(a, b), 0.5);
        const m = CM.chamferBox([0, 0, 0], [w, h, len], Math.min(w, h) * 0.14);
        CM.transform(
            m,
            p => [
                mid[0] + right[0] * p[0] + realUp[0] * p[1] + dir[0] * p[2],
                mid[1] + right[1] * p[0] + realUp[1] * p[1] + dir[1] * p[2],
                mid[2] + right[2] * p[0] + realUp[2] * p[1] + dir[2] * p[2]
            ],
            nv => [
                right[0] * nv[0] + realUp[0] * nv[1] + dir[0] * nv[2],
                right[1] * nv[0] + realUp[1] * nv[1] + dir[1] * nv[2],
                right[2] * nv[0] + realUp[2] * nv[1] + dir[2] * nv[2]
            ]
        );
        return m;
    }

    function rotateZ(m, angle, pivot) {
        const c = Math.cos(angle), s = Math.sin(angle), o = pivot || [0, 0, 0];
        return CM.transform(
            m,
            p => { const x = p[0] - o[0], y = p[1] - o[1]; return [o[0] + x * c - y * s, o[1] + x * s + y * c, p[2]]; },
            n => [n[0] * c - n[1] * s, n[0] * s + n[1] * c, n[2]]
        );
    }

    function rotateX(m, angle, pivot) {
        const pt = CM.pitch(angle, pivot || [0, 0, 0]);
        return CM.transform(m, pt.point, pt.normal);
    }

    function rotateY(m, angle, offset) {
        const yw = CM.yaw(angle, offset || [0, 0, 0]);
        return CM.transform(m, yw.point, yw.normal);
    }

    /** Irregular jagged concrete slab / rock chunk centered at origin. */
    function jaggedSlab(rx, ry, rz, seedVal, rand) {
        const sides = 7;
        const bot = [], top = [];
        for (let i = 0; i < sides; i++) {
            const a = (i / sides) * TAU + (rand() - 0.5) * 0.25;
            const rB = 0.72 + rand() * 0.42;
            const rT = rB * (0.68 + rand() * 0.34);
            bot.push([Math.cos(a) * rx * rB, 0, Math.sin(a) * rz * rB]);
            top.push([Math.cos(a) * rx * rT, ry * (0.72 + rand() * 0.45), Math.sin(a) * rz * rT]);
        }
        const g = new CM.Geo();
        g.poly(bot, null, [0, -1, 0]);
        g.poly(top, null, [0, 1, 0]);
        for (let i = 0; i < sides; i++) {
            const j = (i + 1) % sides;
            const mx = (bot[i][0] + bot[j][0] + top[i][0] + top[j][0]) * 0.25;
            const mz = (bot[i][2] + bot[j][2] + top[i][2] + top[j][2]) * 0.25;
            g.poly([bot[i], bot[j], top[j], top[i]], null, norm([mx, 0.15, mz]));
        }
        return g.done();
    }

    /** Corrugated sheet metal panel centered at origin, lying upright in XY. */
    function corrugatedSheet(w, h, waves) {
        const g = new CM.Geo(), segs = Math.max(10, (waves || 8) * 2), amp = 0.018, thick = 0.008;
        for (let i = 0; i < segs; i++) {
            const u0 = (i / segs - 0.5) * w, u1 = ((i + 1) / segs - 0.5) * w;
            const z0 = Math.sin((i / segs) * Math.PI * (waves || 8) * 2) * amp;
            const z1 = Math.sin(((i + 1) / segs) * Math.PI * (waves || 8) * 2) * amp;
            g.poly([[u0, 0, z0], [u1, 0, z1], [u1, h, z1], [u0, h, z0]], null, [0, 0, 1]);
            g.poly([[u1, 0, z1 - thick], [u0, 0, z0 - thick], [u0, h, z0 - thick], [u1, h, z1 - thick]], null, [0, 0, -1]);
            // Top & bottom edges to stay solid
            g.poly([[u0, h, z0], [u1, h, z1], [u1, h, z1 - thick], [u0, h, z0 - thick]], null, [0, 1, 0]);
            g.poly([[u1, 0, z1], [u0, 0, z0], [u0, 0, z0 - thick], [u1, 0, z1 - thick]], null, [0, -1, 0]);
        }
        // Left & right end caps
        const zL = 0, zR = Math.sin(Math.PI * (waves || 8) * 2) * amp;
        g.poly([[-w * 0.5, 0, zL - thick], [-w * 0.5, 0, zL], [-w * 0.5, h, zL], [-w * 0.5, h, zL - thick]], null, [-1, 0, 0]);
        g.poly([[w * 0.5, 0, zR], [w * 0.5, 0, zR - thick], [w * 0.5, h, zR - thick], [w * 0.5, h, zR]], null, [1, 0, 0]);
        return g.done();
    }

    /** Detailed dented industrial steel drum (standing at origin or rotated). */
    function detailedDrum(R, H, seed, openTop) {
        const parts = [];
        const prof = openTop
            ? [[R * 0.96, 0], [R, 0], [R, H], [R * 0.93, H], [R * 0.93, 0.04], [0, 0.04], [0, 0]]
            : [[0, 0], [R, 0], [R, H], [R * 0.94, H], [R * 0.94, H - 0.035], [0, H - 0.035]];
        parts.push(CM.revolve(prof, 40, {
            radius: (a, y, rr) => rr * (1 - 0.05 * Math.exp(-(((y - H * 0.52) / (H * 0.22)) ** 2)) * Math.max(0, Math.sin(a * 2 + seed * 0.13)))
        }));
        return CM.merge(parts);
    }

    function build(c) {
        const { r, put, box, tube, rand, helpers } = c;
        const f = r.form;
        const dmg = r.damage ?? 0.5;
        const glowOn = r.glow !== false;

        if (f === 'burnbarrel') {
            // Rusted 55-gallon hobo/slum burn barrel with glowing coals, charred timber, wire grate & soot!
            const R = 0.32, H = 0.90;
            put('rust', detailedDrum(R, H, r.seed, true));
            for (const y of [0.07, 0.31, 0.61, 0.86]) {
                put('metal', CM.revolve([[R * 0.99, y], [R * 1.03, y + 0.012], [R * 1.03, y + 0.026], [R * 0.99, y + 0.038], [R * 0.99, y]], 40));
            }
            // Punched circular air-vent holes around lower barrel (flush ember glow peeking inside dark rims)
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * TAU + 0.2;
                const vx = Math.cos(a) * R * 0.985, vz = Math.sin(a) * R * 0.985;
                const y = 0.24 + (k % 2) * 0.22;
                const F = CM.frame([vx, y, vz], [-Math.sin(a), 0, Math.cos(a)], [0, 1, 0]);
                put('dark', CM.revolveOn(F, 0, 0, [[0.028, 0], [0.044, 0], [0.044, 0.014], [0.028, 0.014]], 10, 0.5));
                put(glowOn ? 'glow' : 'dark', CM.revolveOn(F, 0, 0, [[0, 0], [0.028, 0], [0.028, 0.010], [0, 0.010]], 10, 0.5));
            }
            // Ash bed & glowing hot ember coals inside top
            put('dark', CM.revolve([[0, 0.55], [R * 0.91, 0.55], [R * 0.91, 0.72], [0, 0.76]], 20));
            if (glowOn) {
                put('glow', CM.revolve([[0, 0.72], [R * 0.80, 0.72], [R * 0.72, 0.77], [0, 0.79]], 16));
                for (let k = 0; k < 12; k++) {
                    const a = rand() * TAU, d = rand() * R * 0.68;
                    box('glow', [Math.cos(a) * d, 0.77 + rand() * 0.05, Math.sin(a) * d], [0.09 + rand() * 0.06, 0.06, 0.08 + rand() * 0.06], 0.018);
                }
            }
            // Charred wooden pallets/planks sticking out at jagged angles
            for (let k = 0; k < 5; k++) {
                const a = (k / 5) * TAU + rand() * 0.4;
                const plank = beamBetween(
                    [Math.cos(a) * 0.06, 0.62, Math.sin(a) * 0.06],
                    [Math.cos(a) * (R * 1.15), 1.05 + rand() * 0.28, Math.sin(a) * (R * 1.15)],
                    0.075, 0.025
                );
                put('dark', plank);
            }
            // Broken rebar grill bars laid across half the rim
            for (let k = -2; k <= 2; k++) {
                put('metal', beamBetween([-R * 0.95, H + 0.015, k * 0.07], [R * 0.95, H + 0.015, k * 0.07], 0.016, 0.016));
            }
            // Scattered trash, firewood & cans around base
            for (let k = 0; k < Math.min(10, Math.round(r.clutter * 0.5)); k++) {
                const a = rand() * TAU, dist = R + 0.16 + rand() * 0.48 * r.spread;
                const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
                if (k % 3 === 0) helpers.can([x, 0, z], 0.12, 0.042);
                else if (k % 3 === 1) put('cardboard', rotateY(CM.chamferBox([0, 0.018, 0], [0.36, 0.028, 0.09], 0.004), rand() * TAU, [x, 0, z]));
                else put('concrete', rotateY(jaggedSlab(0.10, 0.07, 0.09, k, rand), rand() * TAU, [x, 0, z]));
            }
            return true;
        }

        if (f === 'toxicdrums') {
            // Cluster of upright + tipped leaking hazmat drums with glowing chemical sludge puddle!
            const R = 0.29, H = 0.88;
            // 2 upright corroded drums
            const spots = [[-0.24, 0, -0.18], [0.30, 0, -0.26]];
            for (let i = 0; i < spots.length; i++) {
                const [dx, , dz] = spots[i];
                const d = detailedDrum(R, H, r.seed + i * 17, false);
                CM.transform(d, p => [p[0] + dx, p[1], p[2] + dz]);
                put('rust', d);
                // Caution hazard band wrapped around middle
                const hz = CM.revolve([[R * 1.005, H * 0.38], [R * 1.022, H * 0.38], [R * 1.022, H * 0.56], [R * 1.005, H * 0.56]], 36);
                CM.transform(hz, p => [p[0] + dx, p[1], p[2] + dz]);
                put('hazard', hz);
                for (const y of [0.06, 0.30, 0.62, 0.84]) {
                    const hoop = CM.revolve([[R * 0.99, y], [R * 1.03, y + 0.015], [R * 1.03, y + 0.03], [R * 0.99, y + 0.04]], 36);
                    CM.transform(hoop, p => [p[0] + dx, p[1], p[2] + dz]);
                    put('metal', hoop);
                }
                // Bung caps on top
                put('metal', rotateY(CM.chamferBox([0.11, H + 0.015, 0.06], [0.06, 0.04, 0.06], 0.008), i, [dx, 0, dz]));
            }
            // Tipped-over leaking drum lying on its side in foreground!
            const tipped = detailedDrum(R, H, r.seed + 91, true);
            rotateX(tipped, Math.PI * 0.5 + 0.06, [0, 0, 0]);
            rotateY(tipped, 0.38, [-0.08, R + 0.01, 0.16]);
            put('rust', tipped);
            const tipHz = CM.revolve([[R * 1.006, H * 0.38], [R * 1.024, H * 0.38], [R * 1.024, H * 0.56], [R * 1.006, H * 0.56]], 36);
            rotateX(tipHz, Math.PI * 0.5 + 0.06, [0, 0, 0]);
            rotateY(tipHz, 0.38, [-0.08, R + 0.01, 0.16]);
            put('hazard', tipHz);
            // Organic glowing toxic chemical puddle oozing out of the tipped drum mouth (center-fanned so wavy lobes never self-intersect!)
            const cxP = 0.16, czP = 0.68, segsP = 24;
            const puddlePts = [];
            for (let k = 0; k < segsP; k++) {
                const a = (k / segsP) * TAU;
                const pr = (0.46 + 0.14 * Math.sin(a * 3 + r.seed) + 0.07 * Math.cos(a * 5)) * r.spread;
                puddlePts.push([cxP + Math.cos(a) * pr * 1.15, 0.020, czP + Math.sin(a) * pr * 0.88]);
            }
            const pud = new CM.Geo();
            for (let k = 0; k < segsP; k++) {
                const j = (k + 1) % segsP;
                const a = puddlePts[k], b = puddlePts[j];
                pud.poly([[cxP, 0.022, czP], a, b], null, [0, 1, 0]);
                pud.poly([[cxP, 0.002, czP], [b[0], 0.002, b[2]], [a[0], 0.002, a[2]]], null, [0, -1, 0]);
                pud.poly([[a[0], 0.002, a[2]], [b[0], 0.002, b[2]], b, a], null, norm([a[0] - cxP, 0, a[2] - czP]));
            }
            put(glowOn ? 'glow' : 'oil', pud.done());
            // Bubbling toxic domes in puddle
            for (let k = 0; k < 5; k++) {
                const a = rand() * TAU, d = rand() * 0.36;
                const bR = 0.04 + rand() * 0.045;
                const bub = CM.revolve([[0, 0], [bR, 0], [bR * 0.9, bR * 0.45], [0, bR * 0.65]], 12);
                CM.transform(bub, p => [p[0] + 0.18 + Math.cos(a) * d, p[1] + 0.016, p[2] + 0.72 + Math.sin(a) * d]);
                put(glowOn ? 'glow' : 'oil', bub);
            }
            // Small knocked-over hazmat canister & bent warning post
            const post = beamBetween([-0.68, 0, 0.25], [-0.55 - dmg * 0.22, 0.76, 0.42], 0.045, 0.045);
            put('metal', post);
            box('hazard', [-0.55 - dmg * 0.22, 0.78, 0.42], [0.28, 0.22, 0.025], 0.004);
            return true;
        }

        if (f === 'cart') {
            // Rusted wire-mesh urban shopping / salvage trolley overflowing with bags & junk!
            const W = 0.58, L = 0.92, basketY0 = 0.44, basketY1 = 0.92;
            const tilt = dmg * 0.22; // slight crooked lean when damaged
            const cartParts = { metal: [], rust: [], trim: [], plastic: [] };
            const push = (role, m) => { if (m) cartParts[role].push(m); };
            // Lower chassis frame + 4 caster wheels
            for (const sx of [-1, 1]) {
                push('metal', beamBetween([sx * W * 0.44, 0.14, -L * 0.46], [sx * W * 0.44, 0.14, L * 0.46], 0.028, 0.028));
                // Rear upright handle posts
                push('metal', beamBetween([sx * W * 0.44, 0.14, -L * 0.44], [sx * W * 0.46, basketY1 + 0.14, -L * 0.54], 0.026, 0.026));
                // Diagonal support strut to front basket
                push('metal', beamBetween([sx * W * 0.42, 0.14, -L * 0.25], [sx * W * 0.42, basketY0, L * 0.34], 0.024, 0.024));
                for (const sz of [-1, 1]) {
                    const F = CM.frame([sx * W * 0.44, 0.06, sz * L * 0.40], [0, 0, 1], [0, 1, 0]);
                    push('trim', CM.revolveOn(F, 0, 0, [[0, -0.022], [0.06, -0.022], [0.06, 0.022], [0, 0.022]], 14, 0.5));
                    push('metal', CM.chamferBox([sx * W * 0.44, 0.10, sz * L * 0.40], [0.05, 0.07, 0.05], 0.008));
                }
            }
            // Push handle bar
            push('plastic', beamBetween([-W * 0.48, basketY1 + 0.14, -L * 0.54], [W * 0.48, basketY1 + 0.14, -L * 0.54], 0.036, 0.036));
            // Lower rack bars
            for (let i = 0; i < 5; i++) {
                const z = -L * 0.38 + (i / 4) * L * 0.76;
                push('metal', beamBetween([-W * 0.44, 0.14, z], [W * 0.44, 0.14, z], 0.016, 0.016));
            }
            // Tapered wire-grid basket cage
            const xB0 = W * 0.42, xB1 = W * 0.48, zF0 = L * 0.42, zF1 = L * 0.50, zR = -L * 0.44;
            // Top & bottom rim hoops
            for (const [y, xw, zf] of [[basketY0, xB0, zF0], [basketY1, xB1, zF1]]) {
                push('rust', beamBetween([-xw, y, zR], [xw, y, zR], 0.022, 0.022));
                push('rust', beamBetween([-xw, y, zf], [xw, y, zf], 0.022, 0.022));
                push('rust', beamBetween([-xw, y, zR], [-xw, y, zf], 0.022, 0.022));
                push('rust', beamBetween([xw, y, zR], [xw, y, zf], 0.022, 0.022));
            }
            // Vertical wire grid ribs around sides & front
            for (let i = 0; i <= 6; i++) {
                const t = i / 6, z0 = zR + t * (zF0 - zR), z1 = zR + t * (zF1 - zR);
                for (const sx of [-1, 1]) push('metal', beamBetween([sx * xB0, basketY0, z0], [sx * xB1, basketY1, z1], 0.011, 0.011));
            }
            for (let i = 0; i <= 5; i++) {
                const t = (i / 5 - 0.5) * 2;
                push('metal', beamBetween([t * xB0, basketY0, zF0], [t * xB1, basketY1, zF1], 0.011, 0.011));
                push('metal', beamBetween([t * xB0, basketY0, zR], [t * xB1, basketY1, zR], 0.011, 0.011));
                push('metal', beamBetween([t * xB0, basketY0, zR], [t * xB0, basketY0, zF0], 0.011, 0.011));
            }
            // Horizontal mid-wire
            const yM = (basketY0 + basketY1) * 0.5, xM = (xB0 + xB1) * 0.5, zM = (zF0 + zF1) * 0.5;
            for (const sx of [-1, 1]) push('metal', beamBetween([sx * xM, yM, zR], [sx * xM, yM, zM], 0.011, 0.011));
            push('metal', beamBetween([-xM, yM, zM], [xM, yM, zM], 0.011, 0.011));

            for (const [role, list] of Object.entries(cartParts)) {
                for (const m of list) {
                    if (tilt > 0.02) rotateZ(m, tilt, [W * 0.44, 0, 0]);
                    put(role, m);
                }
            }
            // Overflowing salvage pile inside the basket: bulging trash bags, pipes, cardboard & dangling wire!
            helpers.bag([-0.08, basketY0 + 0.04, -0.08], 0.92);
            helpers.bag([0.10, basketY0 + 0.08, 0.14], 0.84);
            put('cardboard', rotateY(CM.chamferBox([0, basketY1 + 0.06, -0.14], [0.34, 0.22, 0.26], 0.01), 0.3));
            put('rust', beamBetween([-0.15, basketY0 + 0.25, -0.20], [0.22, basketY1 + 0.38, 0.52], 0.055, 0.055));
            tube('wire', [[0.20, basketY1, 0.15], [0.34, basketY0 + 0.15, 0.25], [0.38, 0.08, 0.38]], 0.010);
            return true;
        }

        if (f === 'rubble') {
            // Shattered architectural concrete slabs, hollow cinder blocks, jagged asphalt & twisted rusty rebar!
            const nSlabs = Math.max(5, Math.min(18, Math.round(r.clutter * 0.75)));
            // Central heaped fractured concrete slab pyramid
            for (let i = 0; i < nSlabs; i++) {
                const layer = i < 4 ? 0 : i < 9 ? 1 : 2;
                const dist = layer === 0 ? (0.15 + rand() * 0.65) * r.spread : layer === 1 ? (0.05 + rand() * 0.42) * r.spread : rand() * 0.24 * r.spread;
                const a = (i / Math.max(1, nSlabs)) * TAU + rand() * 0.5;
                const rx = (0.28 + rand() * 0.34) * (1 - layer * 0.18);
                const ry = 0.10 + rand() * 0.14;
                const rz = (0.24 + rand() * 0.30) * (1 - layer * 0.18);
                const slab = jaggedSlab(rx, ry, rz, r.seed + i * 7, rand);
                rotateX(slab, (rand() - 0.5) * 0.65 * (0.5 + dmg), [0, 0, 0]);
                rotateZ(slab, (rand() - 0.5) * 0.65 * (0.5 + dmg), [0, 0, 0]);
                rotateY(slab, rand() * TAU, [Math.cos(a) * dist, layer * 0.16, Math.sin(a) * dist]);
                put('concrete', slab);
                // Twisted rusty rebar rods erupting from major slabs!
                if (i < 6) {
                    const bx = Math.cos(a) * dist, by = layer * 0.16 + ry * 0.5, bz = Math.sin(a) * dist;
                    const dirA = rand() * TAU;
                    tube('rust', [
                        [bx, by, bz],
                        [bx + Math.cos(dirA) * 0.25, by + 0.18 + rand() * 0.22, bz + Math.sin(dirA) * 0.25],
                        [bx + Math.cos(dirA + 0.4) * 0.48, by + 0.30 + rand() * 0.34, bz + Math.sin(dirA + 0.4) * 0.48]
                    ], 0.014);
                }
            }
            // Broken hollow cinder blocks scattered around perimeter
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU + 0.4, dist = (0.52 + rand() * 0.42) * r.spread;
                const cx = Math.cos(a) * dist, cz = Math.sin(a) * dist;
                const blk = CM.merge([
                    CM.chamferBox([0, 0.09, -0.075], [0.36, 0.18, 0.04], 0.008),
                    CM.chamferBox([0, 0.09, 0.075], [0.36, 0.18, 0.04], 0.008),
                    CM.chamferBox([-0.16, 0.09, 0], [0.04, 0.18, 0.19], 0.008),
                    CM.chamferBox([0, 0.09, 0], [0.04, 0.18, 0.19], 0.008),
                    CM.chamferBox([0.16, 0.09, 0], [0.04, 0.18, 0.19], 0.008)
                ]);
                rotateY(blk, rand() * TAU, [cx, 0, cz]);
                put('concrete', blk);
            }
            // Broken concrete pillar stump in center
            const stump = jaggedSlab(0.24, 0.56 + dmg * 0.2, 0.24, r.seed + 303, rand);
            put('concrete', stump);
            return true;
        }

        if (f === 'barricade') {
            // Post-apocalyptic / slum defensive junk barricade: concrete Jersey base, welded corrugated
            // iron panels, spiked steel I-beam cross-braces, sandbags, road-sign armor & warning beacon!
            const W = 2.4 * Math.max(0.7, Math.min(1.4, r.spread)), H = 1.48;
            // Cracked concrete Jersey barrier base
            const g = new CM.Geo();
            const hw = W * 0.5;
            const prof = [[-0.32, 0], [0.32, 0], [0.22, 0.18], [0.14, 0.58], [-0.14, 0.58], [-0.22, 0.18]];
            g.poly(prof.map(([z, y]) => [-hw, y, z]), null, [-1, 0, 0]);
            g.poly(prof.map(([z, y]) => [hw, y, z]).reverse(), null, [1, 0, 0]);
            for (let i = 0; i < prof.length; i++) {
                const j = (i + 1) % prof.length;
                const a = prof[i], b = prof[j];
                const fn = norm([0, -(b[0] - a[0]), b[1] - a[1]]);
                g.poly([[-hw, a[1], a[0]], [hw, a[1], a[0]], [hw, b[1], b[0]], [-hw, b[1], b[0]]], null, fn);
            }
            put('concrete', g.done());
            // Welded corrugated scrap iron shield sheets bolted to barrier
            const sheet1 = corrugatedSheet(W * 0.52, H * 0.72, 7);
            rotateZ(sheet1, -0.05, [0, 0, 0]);
            rotateY(sheet1, 0.06, [-W * 0.22, 0.36, 0.06]);
            put('rust', sheet1);
            const sheet2 = corrugatedSheet(W * 0.48, H * 0.66, 6);
            rotateZ(sheet2, 0.07, [0, 0, 0]);
            rotateY(sheet2, -0.08, [W * 0.24, 0.42, 0.10]);
            put('rust', sheet2);
            // Heavy diagonal steel I-beam posts & angled spikes jutting forward!
            for (const sx of [-0.42, 0, 0.42]) {
                const px = sx * W;
                put('metal', beamBetween([px, 0.04, -0.45], [px, H * 1.15, 0.02], 0.08, 0.08));
                put('metal', beamBetween([px, 0.55, 0.04], [px + sx * 0.2, H * 1.05, 0.62], 0.055, 0.055));
            }
            // Horizontal caution hazard beam bolted across front
            box('hazard', [0, 0.88, 0.16], [W * 0.84, 0.16, 0.05], 0.008);
            // Stacked sandbags tucked against front left base
            for (let k = 0; k < 5; k++) {
                const row = k < 3 ? 0 : 1;
                const bx = -W * 0.34 + ((k - row * 3) * 0.34) + row * 0.16;
                const sb = CM.roundedBox([bx, 0.09 + row * 0.16, 0.44 - row * 0.04], [0.34, 0.16, 0.22], 0.06, 3);
                put('cardboard', sb);
            }
            // Coiled razor-wire / jagged pipe loop along top edge
            const wirePts = [];
            for (let k = 0; k <= 36; k++) {
                const t = k / 36, a = t * TAU * 6;
                wirePts.push([(t - 0.5) * W * 0.96, H + 0.12 + Math.sin(a) * 0.14, 0.06 + Math.cos(a) * 0.14]);
            }
            tube('metal', wirePts, 0.010);
            // Optional jury-rigged glowing hazard beacon light on top right post
            if (glowOn) {
                box('trim', [W * 0.42, H * 1.16, 0.02], [0.12, 0.08, 0.12], 0.01);
                box('glow', [W * 0.42, H * 1.24, 0.02], [0.09, 0.11, 0.09], 0.02);
            }
            return true;
        }

        if (f === 'ewaste') {
            // Cyberpunk alley e-waste & tech graveyard: busted CRT/flat monitors, server blades,
            // exposed green PCBs, cooling fans, dead cells & glowing tangled fiber cables!
            const nItems = Math.max(6, Math.min(18, Math.round(r.clutter * 0.75)));
            // Central leaning wrecked server rack chassis
            const rack = CM.chamferBox([0, 0.32, 0], [0.64, 0.62, 0.50], 0.025);
            rotateZ(rack, 0.28 + dmg * 0.35, [0, 0, 0]);
            put('rust', rack);
            // Tilted CRT / cyberpunk monitor resting atop the pile (with flickering cracked screen!)
            const mon = CM.merge([
                CM.chamferBox([0, 0.22, 0], [0.48, 0.38, 0.38], 0.03),
                CM.chamferBox([0, 0.22, -0.22], [0.32, 0.26, 0.14], 0.02)
            ]);
            const scr = CM.chamferBox([0, 0.22, 0.20], [0.38, 0.28, 0.02], 0.004);
            const monOff = [-0.22, 0.38, 0.12];
            rotateX(mon, -0.25, [0, 0, 0]); rotateY(mon, 0.42, monOff);
            rotateX(scr, -0.25, [0, 0, 0]); rotateY(scr, 0.42, monOff);
            put('trim', mon);
            put(glowOn ? 'screen' : 'glass', scr);
            // Second smashed flatscreen lying face-up in debris
            const flat = CM.chamferBox([0.46, 0.04, 0.24], [0.56, 0.045, 0.34], 0.01);
            const flatScr = CM.chamferBox([0.46, 0.066, 0.24], [0.48, 0.012, 0.27], 0.002);
            rotateY(flat, -0.5, [0, 0, 0]); rotateY(flatScr, -0.5, [0, 0, 0]);
            put('trim', flat);
            put(glowOn ? 'screen' : 'glass', flatScr);
            // Scattered PCBs, busted server blades, batteries & tangled neon/copper cable snakes!
            for (let i = 0; i < nItems; i++) {
                const a = (i / nItems) * TAU + rand() * 0.4;
                const d = (0.28 + rand() * 0.72) * r.spread;
                const x = Math.cos(a) * d, z = Math.sin(a) * d;
                if (i % 4 === 0) {
                    // Server blade housing
                    put('metal', rotateY(CM.chamferBox([0, 0.05, 0], [0.44, 0.09, 0.28], 0.01), rand() * TAU, [x, 0, z]));
                } else if (i % 4 === 1) {
                    // Exposed circuit board with IC chips
                    const pcb = CM.chamferBox([0, 0.016, 0], [0.28, 0.014, 0.22], 0.002);
                    rotateY(pcb, rand() * TAU, [x, 0, z]);
                    put('plastic', pcb);
                    box('dark', [x, 0.032, z], [0.09, 0.018, 0.09], 0.002);
                } else if (i % 4 === 2) {
                    // Tangled power / glowing fiber cable snarl
                    const pts = [];
                    for (let k = 0; k < 5; k++) {
                        pts.push([x + (rand() - 0.5) * 0.55, 0.02 + rand() * 0.14, z + (rand() - 0.5) * 0.55]);
                    }
                    tube(glowOn && i % 8 === 2 ? 'glow' : 'wire', pts, 0.012);
                } else {
                    // Busted fan / casing scrap
                    box('dark', [x, 0.07, z], [0.16, 0.14, 0.06], 0.01);
                }
            }
            return true;
        }

        if (f === 'vending') {
            // Tilted, smashed futuristic cyberpunk vending machine with cracked glass, flickering neon header & spilled cans!
            const W = 1.06, H = 2.02, D = 0.84;
            const tilt = (dmg - 0.15) * 0.26; // leans drunkenly as damage increases
            const parts = [];
            const addP = (role, m) => parts.push([role, m]);
            // Main battered armored cabinet body
            addP('rust', CM.chamferBox([0, H * 0.5, -0.04], [W, H, D * 0.88], 0.035));
            // Recessed dark interior shelving bay
            addP('dark', CM.chamferBox([-0.10, H * 0.52, D * 0.36], [W * 0.64, H * 0.58, 0.14], 0.01));
            for (let sh = 0; sh < 4; sh++) {
                const sy = H * 0.28 + sh * 0.27;
                const shelf = CM.chamferBox([-0.10, sy, D * 0.38], [W * 0.62, 0.025, 0.22], 0.004);
                if (sh === 2) rotateZ(shelf, -0.18, [-0.10, sy, D * 0.38]);
                addP('metal', shelf);
                // Stocked drink cans remaining inside the shelves!
                for (let ci = 0; ci < 3; ci++) {
                    if ((sh + ci) % 4 === 1) continue;
                    const cx = -0.30 + ci * 0.16;
                    const cMesh = CM.revolve([[0, 0], [0.032, 0], [0.032, 0.11], [0, 0.11]], 12);
                    CM.transform(cMesh, p => [p[0] + cx, p[1] + sy + 0.015, p[2] + D * 0.36]);
                    addP(ci % 2 === 0 ? 'plastic' : 'label', cMesh);
                }
            }
            // Cracked jagged glass window shards around frame
            const g = new CM.Geo();
            g.poly([[-0.42, H * 0.80, D * 0.44], [-0.42, H * 0.42, D * 0.44], [-0.18, H * 0.58, D * 0.44], [-0.08, H * 0.80, D * 0.44]], null, [0, 0, 1]);
            g.poly([[0.22, H * 0.80, D * 0.44], [0.22, H * 0.26, D * 0.44], [0.02, H * 0.26, D * 0.44], [0.10, H * 0.52, D * 0.44]], null, [0, 0, 1]);
            addP('glass', g.done());
            // Side control keypad panel + pried-open access door
            addP('trim', CM.chamferBox([W * 0.34, H * 0.52, D * 0.42], [0.26, 0.68, 0.06], 0.015));
            addP(glowOn ? 'glow' : 'dark', CM.chamferBox([W * 0.34, H * 0.66, D * 0.46], [0.18, 0.14, 0.02], 0.004));
            // Glowing flickering top cyber-marquee header!
            addP('trim', CM.chamferBox([0, H * 0.90, D * 0.42], [W * 0.94, 0.28, 0.10], 0.02));
            addP(glowOn ? 'screen' : 'dark', CM.chamferBox([0, H * 0.90, D * 0.48], [W * 0.84, 0.20, 0.02], 0.004));
            // Lower dispensing chute (pried open)
            addP('dark', CM.chamferBox([-0.10, 0.26, D * 0.41], [W * 0.62, 0.26, 0.08], 0.01));
            // Heavy feet
            for (const sx of [-1, 1]) for (const sz of [-1, 1]) addP('metal', CM.chamferBox([sx * W * 0.40, 0.04, sz * D * 0.34], [0.12, 0.08, 0.12], 0.01));

            for (const [role, m] of parts) {
                if (Math.abs(tilt) > 0.01) rotateZ(m, tilt, [W * 0.48, 0, 0]);
                put(role, m);
            }
            // Dangling severed power cable & spilled soda cans + glass shards on the ground!
            tube('wire', [[W * 0.46, 0.65, 0.1], [W * 0.72, 0.24, 0.28], [W * 0.92, 0.02, 0.52]], 0.014);
            for (let k = 0; k < Math.min(10, Math.round(r.clutter * 0.6)); k++) {
                const cx = (rand() - 0.5) * 1.4 * r.spread, cz = D * 0.55 + rand() * 0.72 * r.spread;
                if (k % 2 === 0) helpers.can([cx, 0, cz], 0.12, 0.036);
                else box('glass', [cx, 0.01, cz], [0.10 + rand() * 0.08, 0.012, 0.08 + rand() * 0.08], 0.002);
            }
            return true;
        }

        if (f === 'botwreck') {
            // Crashed futuristic security quad-drone / spider-bot carcass lying in oil slick & tangled wires!
            // Cracked hexagonal armored carapace tilted on the ground
            const body = CM.merge([
                CM.revolve([[0, 0], [0.46, 0.02], [0.54, 0.14], [0.42, 0.30], [0.18, 0.34], [0, 0.34]], 6, { crease: 0.99 }),
                CM.chamferBox([0, 0.18, 0.46], [0.28, 0.16, 0.18], 0.03) // busted sensor turret visor
            ]);
            rotateZ(body, 0.24 + dmg * 0.25, [0, 0, 0]);
            CM.transform(body, p => [p[0], p[1] + 0.14, p[2]]);
            put('rust', body);
            // Cracked glowing cyclops sensor optic & exposed power core cell!
            box(glowOn ? 'glow' : 'glass', [0.02, 0.32, 0.54], [0.22, 0.07, 0.04], 0.01);
            const core = CM.revolve([[0, 0], [0.14, 0], [0.14, 0.14], [0, 0.14]], 14);
            rotateZ(core, 0.24 + dmg * 0.25, [0, 0, 0]);
            CM.transform(core, p => [p[0] - 0.04, p[1] + 0.38, p[2] - 0.05]);
            put(glowOn ? 'glow' : 'metal', core);
            // 4 articulated snapped spider/rotor legs sprawled asymmetrically across the dirt!
            for (let leg = 0; leg < 4; leg++) {
                const a = (leg / 4) * TAU + Math.PI * 0.25;
                const sx = Math.cos(a), sz = Math.sin(a);
                const rootP = [sx * 0.44, 0.24, sz * 0.44];
                const kneeP = [sx * (0.76 + rand() * 0.16), leg === 2 ? 0.56 : 0.32 + rand() * 0.14, sz * (0.76 + rand() * 0.16)];
                const footP = [sx * (1.12 + rand() * 0.22), leg === 2 ? 0.44 : 0.03, sz * (1.12 + rand() * 0.22)];
                put('metal', beamBetween(rootP, kneeP, 0.08, 0.08));
                if (leg !== 3) put('trim', beamBetween(kneeP, footP, 0.055, 0.055));
                else {
                    // Leg 3 is snapped off and lying detached nearby!
                    put('trim', beamBetween([sx * 0.95, 0.04, sz * 0.95], [sx * 1.45, 0.04, sz * 1.15], 0.055, 0.055));
                }
                // Hydraulic hose dangling from joint
                tube('wire', [rootP, [kneeP[0], kneeP[1] * 0.5, kneeP[2]], [kneeP[0] * 1.15, 0.02, kneeP[2] * 1.15]], 0.011);
            }
            // Dark glossy oil puddle seeping beneath carcass
            put('oil', CM.revolve([[0, 0.002], [0.78 * r.spread, 0.002], [0.76 * r.spread, 0.014], [0, 0.014]], 18));
            return true;
        }

        if (f === 'cablesnarl') {
            // Cyberpunk hell-hole utility gore: smashed steel junction box, severed armored conduits,
            // tangled glowing fiber cables & broken concrete curb!
            box('concrete', [0, 0.08, 0], [1.45 * r.spread, 0.16, 1.05 * r.spread], 0.03);
            // Tilted busted street utility cabinet with pried-open door hinged cleanly at its left edge
            const cab = CM.chamferBox([-0.24, 0.62, -0.14], [0.58, 0.96, 0.42], 0.03);
            rotateZ(cab, -0.14 * dmg, [-0.24, 0.16, -0.14]);
            put('rust', cab);
            const door = CM.chamferBox([0.24, 0, 0], [0.48, 0.86, 0.035], 0.01);
            rotateY(door, -1.95, [-0.51, 0.62, 0.06]);
            put('rust', door);
            box('hazard', [-0.24, 0.98, 0.08], [0.46, 0.12, 0.02], 0.004);
            // Exposed circuit backplane inside cabinet
            box('dark', [-0.22, 0.62, 0.06], [0.44, 0.72, 0.06], 0.01);
            if (glowOn) {
                box('glow', [-0.30, 0.78, 0.10], [0.10, 0.05, 0.02], 0.004);
                box('glow', [-0.12, 0.66, 0.10], [0.06, 0.18, 0.02], 0.004);
            }
            // Thick severed ribbed conduits erupting from pavement & arcing out of box
            for (let k = 0; k < 4; k++) {
                const x0 = 0.20 + k * 0.14;
                tube('metal', [
                    [x0, 0.12, -0.20 + (k % 2) * 0.18],
                    [x0 + 0.06, 0.52 + rand() * 0.35, -0.05 + k * 0.08],
                    [x0 + 0.28 + rand() * 0.3, 0.24 + rand() * 0.25, 0.22 + rand() * 0.25]
                ], 0.038 + (k % 2) * 0.014);
            }
            // Wild snarl of loose power & glowing fiber-optic cables spilling onto street!
            const nWires = Math.max(6, Math.min(18, Math.round(r.clutter * 0.8)));
            for (let k = 0; k < nWires; k++) {
                const sx = -0.24 + (rand() - 0.5) * 0.36;
                const sy = 0.32 + rand() * 0.58;
                const ex = (rand() - 0.3) * 1.45 * r.spread;
                const ez = 0.25 + rand() * 0.85 * r.spread;
                const isGlow = glowOn && k % 3 === 0;
                tube(isGlow ? 'glow' : (k % 2 === 0 ? 'wire' : 'trim'), [
                    [sx, sy, 0.08],
                    [(sx + ex) * 0.5, 0.18 + rand() * 0.28, (0.1 + ez) * 0.55],
                    [ex, 0.025, ez],
                    [ex + (rand() - 0.5) * 0.35, 0.02, ez + rand() * 0.28]
                ], isGlow ? 0.009 : 0.014);
            }
            return true;
        }

        if (f === 'brokensign') {
            // Bent street pole holding a tilted, cracked cyberpunk neon/holo sign in fractured concrete footing!
            put('concrete', jaggedSlab(0.42, 0.24, 0.42, r.seed + 5, rand));
            const bend = 0.24 + dmg * 0.36;
            const topP = [Math.sin(bend) * 2.15, 0.18 + Math.cos(bend) * 2.15, 0];
            put('rust', CM.sweep([[0, 0.12, 0], [Math.sin(bend * 0.45) * 1.05, 1.15, 0], topP], 0.068, 12, true));
            // Bent support cross-arm + tilted cracked cyber neon sign frame!
            const signCenter = [topP[0] + 0.52, topP[1] - 0.18, 0.06];
            const signTilt = -0.28 - dmg * 0.30;
            const frame = CM.chamferBox([0, 0, 0], [1.28, 0.68, 0.12], 0.02);
            const litHalf = CM.chamferBox([-0.26, 0, 0.068], [0.62, 0.52, 0.02], 0.004);
            const deadHalf = CM.chamferBox([0.32, -0.02, 0.064], [0.46, 0.44, 0.02], 0.004);
            const neonRim = CM.chamferBox([-0.26, 0.36, 0.02], [0.68, 0.05, 0.06], 0.008);
            for (const [role, m] of [['trim', frame], [glowOn ? 'screen' : 'dark', litHalf], ['dark', deadHalf], [glowOn ? 'glow' : 'trim', neonRim]]) {
                rotateZ(m, signTilt, [0, 0, 0]);
                CM.transform(m, p => [p[0] + signCenter[0], p[1] + signCenter[1], p[2] + signCenter[2]]);
                put(role, m);
            }
            // Dangling broken power wire swinging from dead side of sign
            tube('wire', [
                [signCenter[0] + 0.48, signCenter[1] - 0.34, 0.06],
                [signCenter[0] + 0.55, signCenter[1] - 0.95, 0.14],
                [signCenter[0] + 0.38, 0.04, 0.22]
            ], 0.011);
            // Scattered shattered sign glass & concrete chunks at base
            for (let k = 0; k < 6; k++) {
                const a = rand() * TAU, d = 0.28 + rand() * 0.45 * r.spread;
                put(k % 2 === 0 ? 'concrete' : 'glass', rotateY(jaggedSlab(0.11, 0.05, 0.09, k + 20, rand), rand() * TAU, [Math.cos(a) * d, 0, Math.sin(a) * d]));
            }
            return true;
        }

        return false;
    }

    const api = { IDS, build };
    root.RRSalvageDystopia = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
