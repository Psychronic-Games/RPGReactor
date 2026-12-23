/**
 * RRSalvageProp - 3D Prop Builder › Wasteland & Salvage:
 * Seeded post-apocalyptic & cyberpunk hell-hole clutter, trash, scrap,
 * ruined machinery and dystopian street ruins with original PBR materials.
 */
(function(root) {
    'use strict';

    const need = (n, f) => root[n] || (typeof require === 'function' ? require(f) : null);
    const CM = need('RRContainerMesh', './ContainerMesh.js');
    const P = need('RRPropPaint', './PropPaint.js');
    const S = need('RRConstructionSurface', '../Character3D/ConstructionSurface.js');
    const Craft = need('RRSalvageCraft', './SalvageCraft.js');
    const Dystopia = need('RRSalvageDystopia', './SalvageDystopia.js');
    const { norm } = CM.vec;

    const FORMS = [
        // Garbage & Trash
        ['garbage', 'Garbage pile', 'trash', 'trashcan'],
        ['bags', 'Trash bags', 'trash', 'crate'],
        ['burnbarrel', 'Burn barrel', 'trash', 'burnbarrel'],
        ['toxicdrums', 'Leaking toxic drums', 'trash', 'toxic'],
        ['cart', 'Wrecked junk cart', 'trash', 'dumpster'],
        // Scrap & Rust
        ['scrap', 'Scrap heap', 'scrap', 'crate'],
        ['drum', 'Rusted drum cluster', 'scrap', 'drum'],
        ['tires', 'Discarded tires', 'scrap', 'car'],
        ['rubble', 'Concrete rubble & rebar', 'scrap', 'rubble'],
        ['barricade', 'Scrap barricade', 'scrap', 'barricade'],
        // Broken Machinery
        ['generator', 'Broken generator', 'machines', 'server'],
        ['console', 'Ruined console', 'machines', 'console'],
        ['engine', 'Wrecked engine', 'machines', 'server'],
        ['ewaste', 'Cyberpunk e-waste pile', 'machines', 'ewaste'],
        // Cyberpunk Slum & Ruins
        ['vending', 'Smashed vending machine', 'cyber', 'vending'],
        ['botwreck', 'Crashed drone carcass', 'cyber', 'botwreck'],
        ['cablesnarl', 'Severed conduit snarl', 'cyber', 'pipes'],
        ['brokensign', 'Broken neon sign', 'cyber', 'neonsign']
    ];

    const BY_ID = new Map(FORMS.map(f => [f[0], f]));
    const clamp = (v, a, b, d) => (Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : d);
    const hex = (v, d) => (/^#[\da-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : d);

    const DEFAULT_PAINT = {
        bags: '#242a24', tires: '#252722', burnbarrel: '#3d3936', toxicdrums: '#3d6636',
        cart: '#5d666e', rubble: '#7a7873', barricade: '#5e554c', ewaste: '#3a424d',
        vending: '#3a5d7c', botwreck: '#4a5562', cablesnarl: '#4c545c', brokensign: '#3c4552'
    };
    const DEFAULT_GLOW = {
        burnbarrel: '#ff5e1a', toxicdrums: '#52ff38', barricade: '#ffaa1d',
        vending: '#ff2e97', botwreck: '#ff3b30', cablesnarl: '#38ecff',
        brokensign: '#ff2e97', ewaste: '#38f0ff', console: '#38f0ff', generator: '#ffb02e'
    };
    const GLOW_FORMS = new Set(Object.keys(DEFAULT_GLOW));
    const SPREAD_FORMS = new Set(['bags', 'garbage', 'scrap', 'rubble', 'barricade', 'toxicdrums', 'ewaste', 'cablesnarl', 'burnbarrel', 'vending', 'botwreck', 'brokensign']);
    const DAMAGE_FORMS = new Set(['cart', 'rubble', 'ewaste', 'vending', 'botwreck', 'cablesnarl', 'brokensign', 'toxicdrums', 'drum']);

    function normalize(r = {}) {
        const form = BY_ID.has(r.form) ? r.form : 'garbage';
        return {
            kind: 'salvage',
            form,
            seed: Math.round(clamp(r.seed, 1, 999999, 708)),
            scale: clamp(r.scale, 0.3, 3, 1),
            spread: clamp(r.spread, 0.4, 2, 1),
            clutter: Math.round(clamp(r.clutter, 4, 36, 16)),
            damage: clamp(r.damage, 0, 1, 0.55),
            rust: clamp(r.rust, 0, 1, 0.72),
            paint: hex(r.paint, DEFAULT_PAINT[form] || '#46616a'),
            accent: hex(r.accent, '#a16b3d'),
            glow: typeof r.glow === 'boolean' ? r.glow : GLOW_FORMS.has(form),
            glowColor: hex(r.glowColor, DEFAULT_GLOW[form] || '#38ecff')
        };
    }

    function coating(r, texSize) {
        const width = texSize || 512, height = texSize || 512;
        const data = new Uint8Array(width * height * 4), surface = new Uint8Array(data.length);
        const main = P.hex(r.paint), rust = P.hex(r.accent);
        const broad = P.fractal(17, 8, 4), grain = P.noise(4, 96);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const noise = broad(x / width, y / height), pits = grain(x / width, y / height);
                const blend = Math.max(0, Math.min(1, (noise - (1 - r.rust) * 0.85) * 3));
                const at = (y * width + x) * 4;
                for (let k = 0; k < 3; k++) {
                    data[at + k] = Math.round((main[k] * (1 - blend) + rust[k] * blend) * (0.76 + 0.18 * pits + 0.06 * Math.sin(x * 1.73 + y * 0.37)));
                }
                data[at + 3] = 255;
                surface.set([255, Math.round(170 + blend * 75), Math.round(180 * (1 - blend)), 255], at);
            }
        }
        return [
            { name: 'salvage-coating.png', width, height, data, repeat: true },
            { name: 'salvage-surface.png', width, height, data: surface, repeat: true }
        ];
    }

    function concreteMaps(r, texSize) {
        const n = Math.min(256, texSize || 256);
        const albedo = new Uint8Array(n * n * 4), normal = new Uint8Array(n * n * 4);
        const hField = new Float32Array(n * n);
        const macro = P.fractal(31, 6, 3), fine = P.fractal(79, 24, 2);
        const base = [132, 130, 124];
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                const u = x / n, v = y / n, a = macro(u, v), b = fine(u, v);
                const crack = Math.abs(a - 0.52) < 0.018 ? 0.55 : 1.0;
                const shade = (0.72 + a * 0.28 + (b - 0.5) * 0.22) * crack * (1 - r.rust * 0.14);
                const idx = y * n + x, o = idx * 4;
                albedo[o] = Math.min(255, Math.max(0, Math.round(base[0] * shade)));
                albedo[o + 1] = Math.min(255, Math.max(0, Math.round(base[1] * shade)));
                albedo[o + 2] = Math.min(255, Math.max(0, Math.round(base[2] * shade)));
                albedo[o + 3] = 255;
                hField[idx] = (a * 0.5 + b * 0.5) * crack;
            }
        }
        for (let y = 0; y < n; y++) {
            const ym = (y - 1 + n) % n, yp = (y + 1) % n;
            for (let x = 0; x < n; x++) {
                const xm = (x - 1 + n) % n, xp = (x + 1) % n;
                const dx = (hField[y * n + xp] - hField[y * n + xm]) * 4.0;
                const dy = (hField[yp * n + x] - hField[ym * n + x]) * 4.0;
                const inv = 1 / Math.hypot(dx, dy, 1), o = (y * n + x) * 4;
                normal[o] = Math.round((0.5 - dx * inv * 0.5) * 255);
                normal[o + 1] = Math.round((0.5 - dy * inv * 0.5) * 255);
                normal[o + 2] = Math.round((0.5 + inv * 0.5) * 255);
                normal[o + 3] = 255;
            }
        }
        return [
            { name: 'salvage-concrete.png', width: n, height: n, data: albedo, repeat: true },
            { name: 'salvage-concrete-normal.png', width: n, height: n, data: normal, repeat: true }
        ];
    }

    function hazardTex(r) {
        const n = 128, data = new Uint8Array(n * n * 4), noise = P.fractal(91, 8, 2);
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                const u = x / n, v = y / n, stripe = (((u + v) * 6) % 1) < 0.5;
                const grit = 0.72 + 0.28 * noise(u, v) - r.rust * 0.28 * Math.max(0, noise(u * 2, v * 2) - 0.3);
                const c = stripe ? [232, 178, 32] : [26, 28, 32];
                const o = (y * n + x) * 4;
                data[o] = Math.max(0, Math.min(255, Math.round(c[0] * grit)));
                data[o + 1] = Math.max(0, Math.min(255, Math.round(c[1] * grit)));
                data[o + 2] = Math.max(0, Math.min(255, Math.round(c[2] * grit)));
                data[o + 3] = 255;
            }
        }
        return { name: 'salvage-hazard.png', width: n, height: n, data, repeat: true };
    }

    function glitchScreenTex(r) {
        const n = 128, data = new Uint8Array(n * n * 4);
        const gc = P.hex(r.glowColor), n1 = P.noise(r.seed + 33, 18);
        for (let y = 0; y < n; y++) {
            const v = y / n, band = ((y * 3) % 7) < 2 ? 0.55 : 1.0;
            const glitchShift = Math.sin(v * 28 + r.seed) > 0.78 ? 0.22 : 0;
            for (let x = 0; x < n; x++) {
                const u = x / n;
                const crack = Math.abs((u - 0.35) * 1.3 - (v - 0.5)) < 0.035 || Math.abs((u - 0.65) + (v - 0.4) * 0.7) < 0.025;
                const deadCorner = u > 0.72 && v < 0.48;
                const bar = ((Math.floor((u + glitchShift) * 10) + Math.floor(v * 6)) % 3 === 0) ? 1.0 : 0.42;
                const val = (crack || deadCorner) ? 0.08 : (bar * band * (0.7 + 0.3 * n1(u, v)));
                const o = (y * n + x) * 4;
                data[o] = Math.min(255, Math.round(gc[0] * val));
                data[o + 1] = Math.min(255, Math.round(gc[1] * val));
                data[o + 2] = Math.min(255, Math.round(gc[2] * val));
                data[o + 3] = 255;
            }
        }
        return { name: 'salvage-screen.png', width: n, height: n, data, repeat: false };
    }

    function build(input, cache = {}, options = {}) {
        const r = normalize(input);
        const rand = P.random(r.seed);
        const groups = new Map();
        const put = (kind, m) => {
            if (!m || !m.index || !m.index.length) return m;
            if (!groups.has(kind)) groups.set(kind, []);
            groups.get(kind).push(m);
            return m;
        };
        const box = (kind, p, s, b = 0.01) => put(kind, CM.chamferBox(p, s, b));
        const tube = (kind, p, rad = 0.012) => put(kind, CM.sweep(p, rad, 12, true));
        const spin = (m, a) => CM.transform(m, CM.yaw(a).point, CM.yaw(a).normal);
        const scatter = (m, x, z) => CM.transform(m, p => [p[0] + x, p[1], p[2] + z]);

        const layoutKey = JSON.stringify([r.form, r.seed, r.spread, r.clutter, r.damage]);
        if (cache.layout?.key !== layoutKey) cache.layout = { key: layoutKey, drops: [] };
        let dropIndex = 0;

        // Drop loose pieces onto existing geometry rather than leaving their randomized heights suspended.
        const drop = (kind, m) => {
            const slot = dropIndex++, kept = cache.layout.drops[slot];
            if (kept !== undefined) { CM.transform(m, p => [p[0], p[1] + kept, p[2]]); return put(kind, m); }
            let shift = Infinity;
            for (let k = 1; k < m.positions.length; k += 3) shift = Math.min(shift, m.positions[k]);
            shift = -shift;
            const sample = (x, y, z) => {
                for (const [supportRole, list] of groups) {
                    for (const other of list) {
                        if (r.form === 'garbage' && supportRole !== 'bag' && supportRole !== 'cardboard') continue;
                        const P = other.positions, I = other.index;
                        for (let k = 0; k < I.length; k += 3) {
                            const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
                            const den = (P[b + 2] - P[c + 2]) * (P[a] - P[c]) + (P[c] - P[b]) * (P[a + 2] - P[c + 2]);
                            if (Math.abs(den) < 1e-9) continue;
                            const u = ((P[b + 2] - P[c + 2]) * (x - P[c]) + (P[c] - P[b]) * (z - P[c + 2])) / den;
                            const v = ((P[c + 2] - P[a + 2]) * (x - P[c]) + (P[a] - P[c]) * (z - P[c + 2])) / den;
                            const w = 1 - u - v;
                            if (Math.min(u, v, w) < -1e-5) continue;
                            shift = Math.max(shift, u * P[a + 1] + v * P[b + 1] + w * P[c + 1] - y);
                        }
                    }
                }
            };
            if (r.form === 'garbage') {
                let x = 0, z = 0, n = 0;
                for (let k = 0; k < m.positions.length; k += 3) { x += m.positions[k]; z += m.positions[k + 2]; n++; }
                sample(x / n, -shift, z / n);
                cache.layout.drops[slot] = shift;
                CM.transform(m, p => [p[0], p[1] + shift, p[2]]);
                return put(kind, m);
            }
            for (let k = 0; k < m.positions.length; k += 3) sample(m.positions[k], m.positions[k + 1], m.positions[k + 2]);
            for (let k = 0; k < m.index.length; k += 3) {
                const ids = [m.index[k] * 3, m.index[k + 1] * 3, m.index[k + 2] * 3];
                sample(ids.reduce((n, i) => n + m.positions[i], 0) / 3, ids.reduce((n, i) => n + m.positions[i + 1], 0) / 3, ids.reduce((n, i) => n + m.positions[i + 2], 0) / 3);
            }
            cache.layout.drops[slot] = shift;
            CM.transform(m, p => [p[0], p[1] + shift, p[2]]);
            return put(kind, m);
        };

        const can = (at, height = 0.30, radius = 0.10) => {
            const m = CM.revolve([[0, 0], [radius * 0.88, 0], [radius, height * 0.035], [radius * 0.98, height * 0.08], [radius * 0.98, height * 0.92], [radius, height * 0.96], [radius * 0.93, height], [radius * 0.82, height * 0.98], [0, height * 0.98]], 32, { radius: (a, y, rr) => rr * (1 + 0.025 * Math.sin(a * 7 + y * 18)) });
            CM.transform(m, p => [p[0] + at[0], p[1] + at[1], p[2] + at[2]]);
            const tab = CM.chamferBox([at[0], at[1] + height + 0.002, at[2]], [radius * 0.45, 0.003, radius * 0.16], 0.001);
            const whole = CM.merge([m, tab]);
            return r.form === 'garbage' ? drop('rust', whole) : put('rust', whole);
        };

        const bag = (at, scale = 1, lean = 0) => {
            const m = CM.revolve([[0, 0], [0.14, 0.01], [0.22, 0.08], [0.24, 0.21], [0.19, 0.35], [0.09, 0.42], [0.028, 0.47], [0.042, 0.50], [0.020, 0.53], [0, 0.54]], 36, {
                radius: (a, y, rr) => rr * (1 + (0.03 + 0.13 * Math.exp(-(((y - 0.39) / 0.12) ** 2))) * Math.sin(a * 11 + y * 3) + 0.03 * Math.sin(a * 19 - y * 12))
            });
            if (lean) {
                const c = Math.cos(lean), s = Math.sin(lean);
                CM.transform(m, p => [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]], n => [n[0] * c - n[1] * s, n[0] * s + n[1] * c, n[2]]);
            }
            CM.transform(m, p => [p[0] * scale + at[0], p[1] * scale + at[1], p[2] * scale + at[2]]);
            put('bag', m);
            // Knotted tie ears at top
            tube('bag', [[at[0] - 0.04 * scale, at[1] + 0.48 * scale, at[2]], [at[0] + 0.05 * scale, at[1] + 0.50 * scale, at[2] + 0.04 * scale]], 0.010 * scale);
        };

        const tire = (p, R = 0.28, w = 0.14, angle = 0, upright = false, withRim = false) => {
            const profile = [[R * 0.57, 0.012], [R * 0.67, 0], [R * 0.87, 0.008], [R * 0.97, 0.025], [R, w * 0.32], [R, w * 0.68], [R * 0.97, w - 0.025], [R * 0.87, w - 0.008], [R * 0.67, w], [R * 0.57, w - 0.012], [R * 0.57, 0.012]];
            const list = [CM.revolve(profile, 64)];
            for (let j = 0; j < 36; j++) {
                for (const side of [-1, 1]) {
                    const a = j / 36 * Math.PI * 2 + angle, tangent = [-Math.sin(a), 0, Math.cos(a)], radial = [Math.cos(a), 0, Math.sin(a)];
                    const m = CM.chamferBox([0, 0, 0], [R * 0.074, w * 0.36, 0.008], 0.002);
                    CM.transform(m, q => [radial[0] * (R - 0.001 + q[2]) + tangent[0] * (q[0] + side * q[1] * 0.48), w * 0.5 + side * w * 0.19 + q[1], radial[2] * (R - 0.001 + q[2]) + tangent[2] * (q[0] + side * q[1] * 0.48)], n => norm([tangent[0] * n[0] + radial[0] * n[2], n[1], tangent[2] * n[0] + radial[2] * n[2]]));
                    list.push(m);
                }
            }
            const whole = CM.merge(list);
            if (upright) {
                const pt = CM.pitch(Math.PI * 0.5 - 0.14, [0, 0, 0]);
                CM.transform(whole, pt.point, pt.normal);
                spin(whole, angle);
                CM.transform(whole, q => [q[0] + p[0], q[1] + p[1] + R * 0.96, q[2] + p[2]]);
            } else {
                CM.transform(whole, q => [q[0] + p[0], q[1] + p[1], q[2] + p[2]]);
            }
            put('rubber', whole);
            if (withRim && !upright) {
                const rim = CM.revolve([[0, 0.02], [R * 0.58, 0.02], [R * 0.58, w - 0.02], [R * 0.46, w - 0.02], [R * 0.46, 0.05], [0, 0.05]], 24);
                CM.transform(rim, q => [q[0] + p[0], q[1] + p[1], q[2] + p[2]]);
                put('rust', rim);
            }
        };

        const paper = (x, z, j) => {
            const a = rand() * Math.PI * 2, w = 0.12 + rand() * 0.16, d = 0.09 + rand() * 0.14, g = new CM.Geo();
            const at = (u, v) => [Math.cos(a) * u + Math.sin(a) * v + x, 0.012 + 0.014 * Math.sin(u * 35 + j) + 0.009 * Math.cos(v * 43 - j), -Math.sin(a) * u + Math.cos(a) * v + z];
            for (let y = 0; y < 3; y++) for (let k = 0; k < 4; k++) g.poly([at((k / 4 - 0.5) * w, (y / 3 - 0.5) * d), at(((k + 1) / 4 - 0.5) * w, (y / 3 - 0.5) * d), at(((k + 1) / 4 - 0.5) * w, ((y + 1) / 3 - 0.5) * d), at((k / 4 - 0.5) * w, ((y + 1) / 3 - 0.5) * d)], null, [0, 1, 0]);
            drop('paper', g.done());
        };

        const bottle = (x, z) => {
            const R = 0.026 + rand() * 0.01, H = 0.14 + rand() * 0.10;
            const m = CM.revolve([[0, 0], [R * 0.7, 0], [R, 0.01], [R, H * 0.65], [R * 0.92, H * 0.72], [R * 0.38, H * 0.83], [R * 0.38, H], [0, H]], 32);
            CM.transform(m, q => [q[0] + x, q[1], q[2] + z]);
            drop('bottle', m);
            let baseY = Infinity;
            for (let k = 1; k < m.positions.length; k += 3) baseY = Math.min(baseY, m.positions[k]);
            put('plastic', CM.revolveOn(CM.frame([x, baseY + H - 0.006, z], [1, 0, 0], [0, 0, -1]), 0, 0, [[0, 0], [R * 0.42, 0], [R * 0.42, 0.012], [0, 0.012]], 24));
            box('label', [x, baseY + H * 0.46, z + R + 0.001], [R * 1.25, H * 0.28, 0.002], 0.001);
        };

        const carton = (x, z) => {
            const W = 0.17 + rand() * 0.12, H = 0.10 + rand() * 0.11, D = 0.13 + rand() * 0.10, a = rand() * Math.PI, parts = [];
            for (const side of [-1, 1]) {
                parts.push(CM.chamferBox([side * W * 0.5, H * 0.5, 0], [0.006, H, D], 0.001));
                parts.push(CM.chamferBox([0, H * 0.5, side * D * 0.5], [W, H, 0.006], 0.001));
            }
            parts.push(CM.chamferBox([0, 0.004, 0], [W, 0.008, D], 0.001));
            for (const side of [-1, 1]) {
                const m = CM.chamferBox([side * W * 0.25, H + 0.01, 0], [W * 0.48, 0.005, D], 0.001);
                const t = CM.pitch(side * 0.32, [0, H, 0]);
                CM.transform(m, t.point, t.normal);
                parts.push(m);
            }
            const main = CM.merge(parts);
            spin(main, a); scatter(main, x, z);
            drop('cardboard', main);
        };

        if (Dystopia && Dystopia.IDS.has(r.form)) {
            Dystopia.build({ r, put, box, tube, rand, helpers: { can, bag, bottle, carton, paper } });
        } else if (Craft && Craft.IDS.has(r.form)) {
            Craft.build({ r, put, box, tube, rand });
            if (r.glow && r.form === 'console') box('glow', [-0.24, 0.58, -0.17], [0.16, 0.09, 0.02], 0.004);
            if (r.glow && r.form === 'generator') box('glow', [0.10, 0.59, 0.422], [0.04, 0.04, 0.015], 0.004);
            if (r.form === 'engine') put('oil', CM.revolve([[0, 0.002], [0.58, 0.002], [0.56, 0.012], [0, 0.012]], 18));
        } else if (r.form === 'garbage') {
            // Broken weathered wooden pallet base + stacked bulging bags + cartons + cans + bottles + loose wire!
            const pal = CM.merge([
                ...[-0.36, 0, 0.36].map(z => CM.chamferBox([0, 0.035, z], [0.95, 0.05, 0.09], 0.005)),
                ...[-0.38, -0.18, 0.04, 0.24, 0.40].map(x => CM.chamferBox([x, 0.072, 0], [0.14, 0.022, 0.85], 0.004))
            ]);
            spin(pal, 0.35);
            put('cardboard', pal);
            const bagCount = Math.max(3, Math.round(r.clutter / 4));
            for (let j = 0; j < bagCount; j++) {
                const a = j / bagCount * Math.PI * 2;
                bag([Math.cos(a) * r.spread * 0.24, 0.06, Math.sin(a) * r.spread * 0.22], 0.80 + rand() * 0.35, (rand() - 0.5) * 0.24);
            }
            bag([0, 0.28, 0], 0.85, 0.14); // top bag crowning the mound
            for (let j = 0; j < Math.min(20, r.clutter + 4); j++) {
                const x = (rand() + rand() - 1) * r.spread * 0.82, z = (rand() + rand() - 1) * r.spread * 0.72;
                if (j % 3 === 0) carton(x, z);
                else if (j % 3 === 1) bottle(x, z);
                else paper(x, z, j);
            }
            for (let j = 0; j < Math.min(12, Math.round(r.clutter * 0.6)); j++) {
                const x = (rand() - 0.5) * r.spread * 1.7, z = (rand() - 0.5) * r.spread * 1.5;
                if (j % 3 === 0) can([x, 0, z], 0.08 + rand() * 0.14, 0.036 + rand() * 0.032);
                else paper(x, z, j + 30);
            }
            tube('wire', [[-0.4, 0.15, 0.2], [0.1, 0.25, 0.48], [0.55, 0.03, 0.65]], 0.009);
        } else if (r.form === 'bags') {
            // Organic leaning cluster of bulging garbage bags + stray spilled cans & bottles!
            const nBags = Math.max(3, Math.round(r.clutter / 3.5));
            bag([0, 0, 0], 1.05, 0.06);
            for (let j = 1; j < nBags; j++) {
                const a = (j / (nBags - 1)) * Math.PI * 2 + rand() * 0.4;
                const d = (0.28 + rand() * 0.38) * r.spread;
                bag([Math.cos(a) * d, 0, Math.sin(a) * d], 0.72 + rand() * 0.42, (rand() - 0.5) * 0.32);
            }
            for (let k = 0; k < 5; k++) {
                const a = rand() * Math.PI * 2, d = (0.45 + rand() * 0.45) * r.spread;
                if (k % 2 === 0) can([Math.cos(a) * d, 0, Math.sin(a) * d], 0.11, 0.038);
                else bottle(Math.cos(a) * d, Math.sin(a) * d);
            }
        } else if (r.form === 'scrap') {
            for (let j = 0; j < r.clutter; j++) {
                const x = (rand() - 0.5) * r.spread * 1.5, z = (rand() - 0.5) * r.spread * 1.15, a = rand() * Math.PI;
                let m;
                if (j % 5 === 0) {
                    const g = new CM.Geo();
                    for (let k = 0; k < 20; k++) {
                        const u = k / 20 - 0.5, v = (k + 1) / 20 - 0.5, y = t => 0.025 + Math.sin(t * Math.PI * 10) * 0.018;
                        const q = [[u * 0.68, y(u), -0.20], [v * 0.68, y(v), -0.20], [v * 0.68, y(v), 0.20], [u * 0.68, y(u), 0.20]];
                        g.poly(q, null, [0, 1, 0]);
                        g.poly(q.map(p => [p[0], p[1] - 0.005, p[2]]).reverse(), null, [0, -1, 0]);
                    }
                    m = g.done();
                } else if (j % 5 === 1) {
                    m = CM.revolve([[0.036, 0], [0.048, 0], [0.048, 0.46], [0.036, 0.46], [0.036, 0]], 28);
                    CM.transform(m, p => [p[0], p[2] + 0.06, p[1] - 0.22], n => [n[0], n[2], n[1]]);
                } else if (j % 5 === 2) {
                    m = CM.merge([CM.chamferBox([0, 0.035, 0], [0.58, 0.018, 0.14], 0.003), CM.chamferBox([0, 0.10, -0.06], [0.58, 0.13, 0.016], 0.003), CM.chamferBox([0, 0.10, 0.06], [0.58, 0.13, 0.016], 0.003)]);
                } else if (j % 5 === 3) {
                    // Toothed salvage gear wheel!
                    m = CM.revolve([[0.05, 0], [0.16, 0], [0.16, 0.03], [0.05, 0.03], [0.05, 0]], 20);
                } else {
                    m = CM.merge([CM.chamferBox([0, 0.08, 0], [0.26, 0.16, 0.22], 0.025), CM.revolveOn(CM.frame([0, 0.08, 0.11], [1, 0, 0], [0, 1, 0]), 0, 0, [[0.035, 0], [0.078, 0], [0.078, 0.028], [0.035, 0.028], [0.035, 0]], 28)]);
                }
                spin(m, a);
                drop(j % 3 ? 'rust' : 'metal', scatter(m, x, z));
            }
            // Coiled scrap rebar wire accent
            tube('wire', [[-0.5, 0.05, -0.2], [-0.1, 0.22, 0.1], [0.35, 0.14, 0.35], [0.65, 0.03, 0.15]], 0.013);
        } else if (r.form === 'drum') {
            // Rusted drum cluster (main dented drum + optional tipped side drum + oil spill & tools!)
            const R = 0.30, H = 0.87;
            put('rust', CM.revolve([[R * 0.98, 0], [R, 0], [R, H], [R * 0.94, H], [R * 0.94, 0.03], [0, 0.03], [0, 0]], 48, { radius: (a, y, rr) => rr * (1 - 0.055 * Math.exp(-(((y - H * 0.56) / (H * 0.2)) ** 2)) * Math.max(0, Math.sin(a * 2 + r.seed * 0.013))) }));
            for (const y of [0.07, 0.30, 0.60, 0.82]) put('metal', CM.revolve([[R * 0.99, y], [R * 1.025, y + 0.012], [R * 1.025, y + 0.025], [R * 0.99, y + 0.035], [R * 0.99, y]], 48));
            if (r.damage > 0.25) {
                const sideDrum = CM.revolve([[0, 0], [R, 0], [R, H], [R * 0.94, H], [R * 0.94, H - 0.03], [0, H - 0.03]], 40);
                const pt = CM.pitch(Math.PI * 0.5, [0, 0, 0]);
                CM.transform(sideDrum, pt.point, pt.normal);
                spin(sideDrum, 0.6);
                CM.transform(sideDrum, p => [p[0] + 0.52, p[1] + R, p[2] + 0.18]);
                put('rust', sideDrum);
                put('oil', CM.revolve([[0, 0.002], [0.48, 0.002], [0.46, 0.012], [0, 0.012]], 16));
            }
            can([0.10, 0.035, 0.08], 0.10, 0.08);
        } else if (r.form === 'tires') {
            // Mixed stacked tires (one with rusted wheel rim!) + upright leaning tires!
            const count = Math.max(3, Math.round(r.clutter / 4));
            for (let j = 0; j < count; j++) {
                if (j === count - 1) tire([0.46, 0, 0.12], 0.29, 0.14, 0.5, true, false);
                else tire([(j % 2 ? 1 : -1) * 0.16, j * 0.135, (rand() - 0.5) * 0.16], 0.28, 0.14, j * 0.7, false, j === 0);
            }
            box('concrete', [-0.46, 0.09, 0.22], [0.34, 0.18, 0.18], 0.012);
        }

        const texSize = options.textureSize ? Math.min(512, options.textureSize) : 512;
        const key = JSON.stringify([r.paint, r.accent, r.rust, r.glowColor, texSize]);
        if (cache.key !== key) {
            cache.maps = coating(r, texSize);
            cache.concreteMaps = concreteMaps(r, texSize);
            cache.hazardMap = hazardTex(r);
            cache.screenMap = glitchScreenTex(r);
            cache.key = key;
        }
        const textures = Object.fromEntries(cache.maps.map(t => [t.name, t]));
        if (groups.has('concrete')) for (const t of cache.concreteMaps) textures[t.name] = t;
        if (groups.has('hazard')) textures[cache.hazardMap.name] = cache.hazardMap;
        if (groups.has('screen')) textures[cache.screenMap.name] = cache.screenMap;

        const materials = {
            rust: { texture: 'salvage-coating.png', metallicRoughnessTexture: 'salvage-surface.png', roughness: 1, metalness: 0.8 },
            metal: { color: '#5e6260', roughness: 0.72, metalness: 0.68 },
            bag: { color: r.form === 'bags' ? r.paint : '#242a24', roughness: 0.68 },
            rubber: { color: r.form === 'tires' ? r.paint : '#222422', roughness: 0.92 },
            paper: { color: '#b3aa90', roughness: 1, doubleSided: true },
            plastic: { color: '#4c7566', roughness: 0.82, doubleSided: true },
            dark: { color: '#141a1d', roughness: 0.90 },
            trim: { color: '#2f3939', roughness: 0.78, metalness: 0.35 },
            glass: { color: '#2b5058', roughness: 0.18, opacity: 0.58, doubleSided: true },
            wire: { color: '#8a6c3e', roughness: 0.68, metalness: 0.45 },
            cardboard: { color: '#8c7048', roughness: 0.95 },
            bottle: { color: '#405d43', roughness: 0.22, metalness: 0.05 },
            label: { color: '#e0d8b7', roughness: 0.89 },
            concrete: { texture: 'salvage-concrete.png', normalTexture: 'salvage-concrete-normal.png', normalScale: 0.85, roughness: 0.92, metalness: 0.02 },
            hazard: { texture: 'salvage-hazard.png', roughness: 0.65, metalness: 0.25 },
            oil: { color: '#0c1014', roughness: 0.12, metalness: 0.15 },
            glow: { color: r.glowColor, roughness: 0.25, metalness: 0.05, emissive: r.glowColor, emissiveIntensity: 1.85 },
            screen: { texture: 'salvage-screen.png', roughness: 0.24, metalness: 0.08, emissive: '#ffffff', emissiveTexture: 'salvage-screen.png', emissiveIntensity: 1.55 }
        };

        const parts = [];
        for (const [role, list] of groups) {
            const m = CM.merge(list);
            CM.skin(m, 0);
            for (let i = 0; i < m.positions.length; i++) m.positions[i] *= r.scale;
            if (role === 'screen') {
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                for (let i = 0; i < m.positions.length; i += 3) {
                    minX = Math.min(minX, m.positions[i]); maxX = Math.max(maxX, m.positions[i]);
                    minY = Math.min(minY, m.positions[i + 1]); maxY = Math.max(maxY, m.positions[i + 1]);
                }
                const sx = Math.max(1e-4, maxX - minX), sy = Math.max(1e-4, maxY - minY);
                CM.mapUv(m, (_, __, v) => [(m.positions[v * 3] - minX) / sx, 1 - (m.positions[v * 3 + 1] - minY) / sy]);
            } else {
                CM.mapUv(m, (_, __, v) => [m.positions[v * 3] * 3.2, m.positions[v * 3 + 1] * 3.2 + m.positions[v * 3 + 2] * 2.5]);
            }
            const mat = materials[role] || materials.rust;
            parts.push(Object.assign(m, mat, { name: 'Salvage ' + role, metalness: mat.metalness || 0 }));
        }

        S.apply(parts, textures, p => (
            p.name === 'Salvage bag' || p.name === 'Salvage rubber' ? 'rubber'
                : p.name === 'Salvage cardboard' ? 'wood'
                    : p.name === 'Salvage metal' ? 'metal' : null
        ));
        const relief = S.maps('metal').normal;
        textures[relief.name] = relief;
        for (const p of parts) {
            if (p.name === 'Salvage rust') {
                p.normalTexture = relief.name;
                p.normalScale = 0.65;
                delete p.uvs;
                delete p.uvs1;
                S.ensureUvs(p);
                if (p.uvs1) {
                    for (let i = 0; i < p.uvs1.length; i++) p.uvs1[i] /= 3;
                    p.uvs = Float32Array.from(p.uvs1);
                    p.normalTexCoord = 1;
                    p.metallicRoughnessTexCoord = 1;
                }
            }
        }

        let low = Infinity, high = -Infinity;
        for (const p of parts) {
            for (let i = 1; i < p.positions.length; i += 3) {
                if (p.positions[i] < low) low = p.positions[i];
                if (p.positions[i] > high) high = p.positions[i];
            }
        }
        if (Number.isFinite(low)) {
            for (const p of parts) for (let i = 1; i < p.positions.length; i += 3) p.positions[i] -= low;
            high -= low;
        }

        return {
            kind: 'salvage',
            recipe: r,
            parts,
            textures,
            triangles: parts.reduce((n, p) => n + p.index.length / 3, 0),
            bones: [{ name: 'Prop', head: [0, 0, 0], parent: -1 }],
            clips: [],
            height: Number.isFinite(high) ? high : 0.5
        };
    }

    function random(seed, recipe, scope = 'all') {
        const r = normalize(recipe), rand = P.random(seed);
        if (scope === 'all' || scope === 'shape') {
            r.seed = 1 + Math.floor(rand() * 999998);
            r.spread = +(0.6 + rand() * 1.1).toFixed(2);
            r.clutter = 8 + Math.floor(rand() * 24);
            r.damage = +(0.15 + rand() * 0.85).toFixed(2);
        }
        if (scope === 'all' || scope === 'colors') {
            r.rust = +(0.25 + rand() * 0.75).toFixed(2);
            r.paint = ['#46616a', '#756b43', '#5d6350', '#745448', '#3c4d63', '#4e3f4d'][Math.floor(rand() * 6)];
            r.accent = ['#a16b3d', '#8c4927', '#6e4e35', '#b0642c'][Math.floor(rand() * 4)];
            r.glowColor = ['#ff5e1a', '#52ff38', '#ff2e97', '#38ecff', '#ffaa1d', '#c052ff'][Math.floor(rand() * 6)];
        }
        return normalize(r);
    }

    const api = { FORMS, normalize, build, random };
    root.RRSalvageProp = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;

    const Model = need('RRPropModel', './PropModel.js');
    const C = need('RRPropCatalog', './PropCatalog.js');
    if (Model) {
        Model.register({
            id: 'salvage',
            label: 'Salvage',
            ...api,
            randomScopes: [['all', 'Everything'], ['shape', 'Shape'], ['colors', 'Colors & glow']]
        });
    }
    if (C) {
        C.category({ id: 'salvage', label: 'Wasteland & Salvage', order: 59 });
        for (const [id, label, order] of [
            ['trash', 'Garbage & Trash', 1],
            ['scrap', 'Scrap & Rust', 2],
            ['machines', 'Broken machinery', 3],
            ['cyber', 'Cyberpunk Slum & Ruins', 4]
        ]) {
            C.category({ id: 'salvage-' + id, label, parent: 'salvage', order });
        }
        for (const [id, label, group, icon] of FORMS) {
            C.add({
                id: 'salvage-' + id,
                label,
                kind: 'salvage',
                category: 'salvage-' + group,
                icon: icon || (group === 'machines' ? 'server' : 'crate'),
                keywords: 'wasteland post-apocalyptic cyberpunk slum dystopia ruin junk garbage trash rusty scrap broken clutter ' + id + ' ' + label.toLowerCase(),
                start: () => normalize({ form: id }),
                matches: rec => rec.form === id
            });
        }
        const SWATCH_RUST = ['#a16b3d', '#8c4927', '#6e4e35', '#b8682a', '#4a3a2f'];
        const SWATCH_GLOW = ['#ff5e1a', '#52ff38', '#ff2e97', '#38ecff', '#ffaa1d', '#c052ff'];
        C.ui('salvage', {
            placeholder: 'Salvage',
            tabs: [['shape', 'Shape'], ['look', 'Look & Glow']],
            reset: rec => normalize({ form: rec.form }),
            panel(tab) {
                const f = this.recipe.form;
                if (tab === 'shape') {
                    let html = this._section('Layout & Damage');
                    html += this._slider({ path: 'scale', label: 'Size', range: [0.3, 3], format: 'x' });
                    if (SPREAD_FORMS.has(f)) html += this._slider({ path: 'spread', label: 'Spread', range: [0.4, 2] });
                    if (f !== 'drum') html += this._slider({ path: 'clutter', label: 'Clutter density', range: [4, 36], step: 1, format: 'int' });
                    if (DAMAGE_FORMS.has(f)) html += this._slider({ path: 'damage', label: 'Damage & tilt', range: [0, 1], step: 0.02 });
                    html += this._slider({ path: 'seed', label: 'Variation', range: [1, 999999], step: 1, format: 'int' });
                    return html;
                }
                let html = this._section('Surface & Corrosion');
                html += this._color('paint', 'Base paint');
                if (!['bags', 'tires'].includes(f)) {
                    html += this._color('accent', 'Rust color', SWATCH_RUST);
                    html += this._slider({ path: 'rust', label: 'Corrosion', range: [0, 1] });
                }
                if (GLOW_FORMS.has(f)) {
                    html += this._section('Embers, Toxic & Neon');
                    html += this._check('glow', f === 'burnbarrel' ? 'Glowing embers' : f === 'toxicdrums' ? 'Glowing toxic sludge' : 'Neon / flicker glow');
                    html += this._color('glowColor', 'Glow color', SWATCH_GLOW);
                }
                return html;
            }
        });
    }
})(typeof window !== 'undefined' ? window : globalThis);
