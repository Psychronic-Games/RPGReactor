/**
 * RRStructurePaint - procedural architectural PBR texture generator for
 * 3D Prop Builder › Buildings & Structures (StructureProp).
 *
 * Paints repeatable albedo, normal, metallic-roughness and emissive maps
 * directly into RGBA Uint8Arrays so the editor, preview worker and Node
 * tests produce identical materials.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const Paint = need('RRPropPaint', './PropPaint.js');

    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    const lerp = (a, b, t) => a + (b - a) * t;
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a || 1), 0, 1); return t * t * (3 - 2 * t); };

    const SURFACE_STYLES = [
        ['titanium', 'Brushed titanium'],
        ['glass', 'Glass curtain wall'],
        ['concrete', 'Ribbed concrete'],
        ['hex', 'Hex-cell composite'],
        ['fluted', 'Fluted stone'],
        ['industrial', 'Industrial steel'],
        ['mosaic', 'Ceramic mosaic']
    ];

    const WINDOW_STYLES = [
        ['grid', 'Curtain glass grid'],
        ['bands', 'Futuristic ribbon bands'],
        ['diagrid', 'Diagrid lattice'],
        ['slits', 'Cyber vertical slits'],
        ['hex', 'Arcology hex pods'],
        ['panoramic', 'Panoramic sky bays']
    ];

    const SCREEN_PATTERNS = [
        ['horizon', 'Cyber horizon'],
        ['bars', 'City telemetry'],
        ['rings', 'Orbital emblem'],
        ['stripes', 'Kinetic stripes'],
        ['glyphs', 'Neon blocks']
    ];

    function hash2(x, y, seed) {
        let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    /** Distance to nearest hexagon cell edge in tiled (u, v) space. */
    function hexCell(u, v, scale) {
        const s = Math.max(2, Math.round(scale));
        const x = u * s, y = v * s * 1.1547005;
        const row = Math.floor(y);
        const shift = (row & 1) * 0.5;
        const col = Math.floor(x - shift);
        let best = 99, best2 = 99, bx = 0, by = 0;
        for (let dy = -1; dy <= 1; dy++) {
            const ry = row + dy, sh = (ry & 1) * 0.5;
            for (let dx = -1; dx <= 1; dx++) {
                const cx = col + dx + sh + 0.5, cy = ry + 0.5;
                const d = Math.hypot(x - cx, (y - cy) / 1.1547005);
                if (d < best) { best2 = best; best = d; bx = ((col + dx) % s + s) % s; by = ((ry) % (s * 2) + s * 2) % (s * 2); }
                else if (d < best2) best2 = d;
            }
        }
        return { edge: best2 - best, idX: bx, idY: by };
    }

    /** Convert a wrapping height field Float32Array (size x size) into a tangent-space normal map. */
    function normalsFromHeight(height, size, strength) {
        const out = new Uint8Array(size * size * 4);
        const k = strength || 3.0;
        for (let y = 0; y < size; y++) {
            const ym = (y - 1 + size) % size, yp = (y + 1) % size;
            for (let x = 0; x < size; x++) {
                const xm = (x - 1 + size) % size, xp = (x + 1) % size;
                const dx = (height[y * size + xp] - height[y * size + xm]) * k;
                const dy = (height[yp * size + x] - height[ym * size + x]) * k;
                const inv = 1 / Math.hypot(dx, dy, 1);
                const o = (y * size + x) * 4;
                out[o] = clamp(Math.round((0.5 - dx * inv * 0.5) * 255), 0, 255);
                out[o + 1] = clamp(Math.round((0.5 - dy * inv * 0.5) * 255), 0, 255);
                out[o + 2] = clamp(Math.round((0.5 + inv * 0.5) * 255), 0, 255);
                out[o + 3] = 255;
            }
        }
        return out;
    }

    /**
     * General architectural surface maps (albedo + normal + metallicRoughness).
     * Supports SURFACE_STYLES plus `'ballast'`, `'guideway'`, and `'louver'`.
     */
    function surfaceMaps(opts) {
        const style = opts.style || 'titanium';
        const size = clamp(Math.round(opts.size || 256), 64, 512);
        const base = Paint.hex(opts.color || '#6a7482');
        const trim = Paint.hex(opts.trim || '#262d36');
        const wear = clamp(opts.wear ?? 0.2, 0, 1);
        const density = clamp(opts.density ?? 1, 0.4, 2.5);
        const seed = (opts.seed | 0) || 17;

        const albedo = new Uint8Array(size * size * 4);
        const surface = new Uint8Array(size * size * 4);
        const height = new Float32Array(size * size);

        const macro = Paint.fractal(seed + 11, 6, 3);
        const fine = Paint.fractal(seed + 53, 24, 2);
        const streak = Paint.noise(seed + 97, 16);

        const cols = Math.max(2, Math.round(4 * density));
        const rows = Math.max(2, Math.round(4 * density));
        const tiles = Math.max(4, Math.round(8 * density));

        for (let py = 0; py < size; py++) {
            const v = (py + 0.5) / size;
            for (let px = 0; px < size; px++) {
                const u = (px + 0.5) / size;
                const idx = py * size + px;
                const o = idx * 4;

                const nMacro = macro(u, v);
                const nFine = fine(u, v);
                const grime = wear * clamp((nMacro * 0.7 + streak(u, v * 0.25) * 0.5 - 0.35) * 1.9, 0, 1);

                let r = base[0], g = base[1], b = base[2];
                let rough = 0.55, metal = 0.1, h = 0.5;

                if (style === 'titanium') {
                    // Aerospace staggered hull plating: brick-offset panels, recessed channels, corner fasteners, micro-latches & brushed grain
                    const ry = Math.floor(v * rows);
                    const uOff = (u + (ry & 1) * 0.5 / cols) % 1;
                    const cx = Math.floor(uOff * cols);
                    const fx = (uOff * cols) % 1, fy = (v * rows) % 1;
                    const panelVar = (hash2(cx, ry, seed) - 0.5) * 0.19;
                    const seamX = Math.min(fx, 1 - fx), seamY = Math.min(fy, 1 - fy);
                    const seam = Math.min(seamX, seamY);
                    // Sub-panel vertical divider on alternating plates for richer scale detail
                    const hasSub = hash2(cx + 13, ry + 7, seed) > 0.42;
                    const subDist = hasSub ? Math.abs(fx - 0.62) : 1;
                    const subGroove = (1 - smooth(0.008, 0.024, subDist)) * smooth(0.06, 0.11, seamY);
                    const groove = Math.max(1 - smooth(0.012, 0.036, seam), subGroove * 0.78);
                    const bevelHi = smooth(0.032, 0.062, seam) * (1 - smooth(0.062, 0.095, seam)) * 0.14;
                    // Fine anisotropic brushed-metal streaks + secondary micro-scratch
                    const brush = (fine(u * 0.18, v * 7.5) - 0.5) * 0.10 + (fine(u * 1.4, v * 14) - 0.5) * 0.04;
                    // Four corner hex fasteners + tiny recessed service slot near top edge
                    const rivetD = Math.hypot(seamX - 0.078, seamY - 0.088);
                    const rivetRim = smooth(0.016, 0.026, rivetD) * (1 - smooth(0.026, 0.036, rivetD));
                    const rivetCore = 1 - smooth(0.008, 0.017, rivetD);
                    const latch = (Math.abs(fx - 0.30) < 0.085 && Math.abs(fy - 0.14) < 0.022 && hash2(cx, ry, seed + 19) > 0.5) ? 1 : 0;
                    const edgeGlint = bevelHi * (0.65 + wear * 0.85);
                    const shade = 1 + panelVar + brush + edgeGlint - groove * 0.40 - latch * 0.28 - rivetCore * 0.20 + rivetRim * 0.14;
                    r = lerp(base[0], trim[0], Math.min(1, groove * 0.58 + latch * 0.50)) * shade;
                    g = lerp(base[1], trim[1], Math.min(1, groove * 0.58 + latch * 0.50)) * shade;
                    b = lerp(base[2], trim[2], Math.min(1, groove * 0.58 + latch * 0.50)) * shade;
                    rough = clamp(0.28 + groove * 0.42 + grime * 0.36 + (nFine - 0.5) * 0.09 - edgeGlint * 0.25, 0.14, 0.94);
                    metal = clamp(0.56 - groove * 0.26 - grime * 0.30 + edgeGlint * 0.14, 0.10, 0.78);
                    h = 0.68 - groove * 0.46 - latch * 0.26 - rivetCore * 0.20 + rivetRim * 0.18 + bevelHi * 0.45 + brush * 0.55;
                } else if (style === 'glass') {
                    const fx = (u * cols) % 1, fy = (v * rows) % 1;
                    const cx = Math.floor(u * cols), cy = Math.floor(v * rows);
                    const frameX = Math.min(fx, 1 - fx) < 0.055;
                    const frameY = Math.min(fy, 1 - fy) < 0.065;
                    const isFrame = frameX || frameY;
                    const tintVar = (hash2(cx, cy, seed + 5) - 0.5) * 0.18;
                    const skyGrad = 0.84 + 0.28 * (1 - fy) + tintVar;
                    if (isFrame) {
                        r = trim[0] * (0.92 + nFine * 0.14);
                        g = trim[1] * (0.92 + nFine * 0.14);
                        b = trim[2] * (0.92 + nFine * 0.14);
                        rough = 0.38 + grime * 0.25;
                        metal = 0.76;
                        h = 0.88;
                    } else {
                        r = base[0] * skyGrad;
                        g = base[1] * skyGrad;
                        b = base[2] * skyGrad;
                        rough = clamp(0.08 + grime * 0.32 + nFine * 0.03, 0.05, 0.75);
                        metal = 0.30;
                        h = 0.32 + (nFine - 0.5) * 0.03;
                    }
                } else if (style === 'concrete') {
                    // Architectural cast concrete: sharp beveled flutes, lift seams, 4 recessed formwork tie-holes, micro-aggregate & rain streaks
                    const ribPhase = (u * cols * 4) % 1;
                    const flute = smooth(0.12, 0.26, ribPhase) * (1 - smooth(0.74, 0.88, ribPhase));
                    const fy = (v * rows) % 1, fx = (u * Math.max(2, Math.round(cols * 0.5))) % 1;
                    const course = 1 - smooth(0.012, 0.036, Math.min(fy, 1 - fy));
                    const vertJoint = 1 - smooth(0.008, 0.024, Math.min(fx, 1 - fx));
                    const tieD = Math.hypot(Math.min(Math.abs(fx - 0.25), Math.abs(fx - 0.75)), Math.min(Math.abs(fy - 0.28), Math.abs(fy - 0.72)));
                    const tieHole = 1 - smooth(0.018, 0.034, tieD);
                    const aggregate = (nFine - 0.5) * 0.20 + (nMacro - 0.5) * 0.14 + (hash2(px, py, seed + 7) - 0.5) * 0.07;
                    const rainStreak = wear * clamp((streak(u * 2.2, v * 0.18) - 0.45) * 1.4, 0, 0.32);
                    const shade = 0.86 + flute * 0.18 + aggregate - course * 0.32 - vertJoint * 0.22 - tieHole * 0.38 - rainStreak;
                    r = lerp(base[0], trim[0], course * 0.35 + tieHole * 0.45) * shade;
                    g = lerp(base[1], trim[1], course * 0.35 + tieHole * 0.45) * shade;
                    b = lerp(base[2], trim[2], course * 0.35 + tieHole * 0.45) * shade;
                    rough = clamp(0.84 + grime * 0.12 + (nFine - 0.5) * 0.10, 0.58, 0.99);
                    metal = 0.02;
                    h = 0.40 + flute * 0.34 - course * 0.38 - vertJoint * 0.24 - tieHole * 0.40 + (nFine - 0.5) * 0.18;
                } else if (style === 'hex') {
                    // Tactical double-bevel hex armor composite: crisp outer chamfer, carbon micro-weave core & per-cell sheen shift
                    const hx = hexCell(u, v, cols * 1.5);
                    const groove = 1 - smooth(0.025, 0.075, hx.edge);
                    const bevel = smooth(0.065, 0.12, hx.edge) * (1 - smooth(0.12, 0.185, hx.edge));
                    const innerStep = smooth(0.19, 0.24, hx.edge) * (1 - smooth(0.24, 0.29, hx.edge));
                    const weave = (Math.sin((u + v) * 240) * Math.sin((u - v) * 240)) * 0.035;
                    const cellVar = (hash2(hx.idX, hx.idY, seed + 29) - 0.5) * 0.24;
                    const specVar = (hash2(hx.idX + 11, hx.idY + 5, seed + 61) - 0.5) * 0.18;
                    const shade = 1 + cellVar + bevel * 0.17 - innerStep * 0.08 - groove * 0.42 + weave + (nFine - 0.5) * 0.05;
                    r = lerp(base[0], trim[0], Math.min(1, groove * 0.65 + innerStep * 0.20)) * shade;
                    g = lerp(base[1], trim[1], Math.min(1, groove * 0.65 + innerStep * 0.20)) * shade;
                    b = lerp(base[2], trim[2], Math.min(1, groove * 0.65 + innerStep * 0.20)) * shade;
                    rough = clamp(0.32 + groove * 0.40 + specVar + grime * 0.30 - bevel * 0.12, 0.15, 0.94);
                    metal = clamp(0.48 - groove * 0.24 - grime * 0.24 + bevel * 0.12, 0.08, 0.72);
                    h = 0.72 - groove * 0.52 + bevel * 0.22 - innerStep * 0.10 + weave * 1.5 + (nFine - 0.5) * 0.05;
                } else if (style === 'fluted') {
                    const rib = Math.pow(Math.abs(Math.sin(u * Math.PI * cols * 4)), 0.65);
                    const fy = (v * Math.max(2, Math.round(rows * 0.5))) % 1;
                    const band = 1 - smooth(0.02, 0.06, Math.min(fy, 1 - fy));
                    const vein = (nMacro - 0.5) * 0.16 + (nFine - 0.5) * 0.10;
                    const shade = 0.84 + rib * 0.20 + vein - band * 0.22;
                    r = lerp(base[0], trim[0], band * 0.35) * shade;
                    g = lerp(base[1], trim[1], band * 0.35) * shade;
                    b = lerp(base[2], trim[2], band * 0.35) * shade;
                    rough = clamp(0.62 + grime * 0.25 + (nFine - 0.5) * 0.1, 0.35, 0.96);
                    metal = 0.06;
                    h = 0.35 + rib * 0.45 + band * 0.15 + (nFine - 0.5) * 0.08;
                } else if (style === 'industrial') {
                    // Heavy bolted armor steel: diamond-plate tread ribs, perimeter bolts, weld seams & edge wear/rust
                    const fx = (u * cols) % 1, fy = (v * rows) % 1;
                    const cx = Math.floor(u * cols), cy = Math.floor(v * rows);
                    const seamX = Math.min(fx, 1 - fx), seamY = Math.min(fy, 1 - fy);
                    const seam = Math.min(seamX, seamY);
                    const groove = 1 - smooth(0.014, 0.038, seam);
                    const border = smooth(0.035, 0.06, seam) * (1 - smooth(0.11, 0.14, seam));
                    // Raised diamond-plate tread inside plate interior
                    const dpU = (u * cols * 6) % 1, dpV = (v * rows * 6) % 1;
                    const dpCell = (Math.floor(u * cols * 6) + Math.floor(v * rows * 6)) & 1;
                    const d1 = Math.abs(dpU - 0.5), d2 = Math.abs(dpV - 0.5);
                    const lug = dpCell
                        ? (1 - smooth(0.06, 0.14, Math.abs(d1 - d2 * 0.35))) * (1 - smooth(0.24, 0.36, d2))
                        : (1 - smooth(0.06, 0.14, Math.abs(d2 - d1 * 0.35))) * (1 - smooth(0.24, 0.36, d1));
                    const inField = smooth(0.11, 0.16, seam);
                    const tread = lug * inField;
                    // Bold perimeter bolts along panel border
                    const bx = ((fx * 4) % 1) - 0.5, by = ((fy * 4) % 1) - 0.5;
                    const nearEdgeX = Math.abs(seamX - 0.075) < 0.032, nearEdgeY = Math.abs(seamY - 0.075) < 0.032;
                    const boltD = nearEdgeX && nearEdgeY
                        ? Math.hypot(seamX - 0.075, seamY - 0.075)
                        : nearEdgeX ? Math.hypot(seamX - 0.075, by * 0.25)
                        : nearEdgeY ? Math.hypot(bx * 0.25, seamY - 0.075) : 1;
                    const bolt = 1 - smooth(0.015, 0.028, boltD);
                    const panelVar = (hash2(cx, cy, seed + 37) - 0.5) * 0.16;
                    const rustMask = wear > 0.05 ? clamp((nMacro + (1 - seam) * 0.24 - (1 - wear * 0.78)) * 2.6, 0, 1) : 0;
                    const shade = 0.96 + panelVar + tread * 0.15 + bolt * 0.18 + border * 0.08 - groove * 0.36 + (nFine - 0.5) * 0.10;
                    r = lerp(lerp(base[0], trim[0], groove * 0.52) * shade, 152, rustMask * 0.72);
                    g = lerp(lerp(base[1], trim[1], groove * 0.52) * shade, 76, rustMask * 0.72);
                    b = lerp(lerp(base[2], trim[2], groove * 0.52) * shade, 36, rustMask * 0.72);
                    rough = clamp(0.38 - tread * 0.08 + rustMask * 0.45 + grime * 0.24, 0.18, 0.96);
                    metal = clamp(0.52 + bolt * 0.12 - rustMask * 0.42 - grime * 0.22, 0.06, 0.76);
                    h = 0.52 + tread * 0.28 + bolt * 0.34 + border * 0.08 - groove * 0.42 + (nFine - 0.5) * 0.09;
                } else if (style === 'rubber') {
                    // Heavy vulcanized tire & grip tread: chevron blocks, deep water channels & matte pebble micro-grain
                    const bandU = Math.abs(((u * cols * 1.5) % 1) - 0.5) * 2;
                    const chev = ((v * rows * 3.5 + bandU * 0.65) % 1);
                    const centerRib = smooth(0.08, 0.14, bandU);
                    const block = smooth(0.14, 0.24, chev) * (1 - smooth(0.76, 0.86, chev)) * centerRib;
                    const sipe = 1 - smooth(0.02, 0.05, Math.abs(chev - 0.5));
                    const grain = (nFine - 0.5) * 0.14 + (hash2(px, py, seed + 101) - 0.5) * 0.07;
                    const shade = 0.72 + block * 0.30 - sipe * block * 0.18 + grain - grime * 0.15;
                    r = lerp(trim[0], base[0], 0.35 + block * 0.65) * shade;
                    g = lerp(trim[1], base[1], 0.35 + block * 0.65) * shade;
                    b = lerp(trim[2], base[2], 0.35 + block * 0.65) * shade;
                    rough = clamp(0.84 + (1 - block) * 0.10 + (nFine - 0.5) * 0.08, 0.68, 0.99);
                    metal = 0.03;
                    h = 0.24 + block * 0.62 - sipe * block * 0.26 + (nFine - 0.5) * 0.10;
                } else if (style === 'aircraft') {
                    // Aircraft skin: big plates cut into odd shapes by fine lines, a row of rivets along each, tones that
                    // differ a little, small access panels, stencil marks, and soot drawn back along the airflow.
                    const X = u * 3, Y = v * 3, cx = Math.floor(X), cy = Math.floor(Y), r0 = hash2(cx % 3, cy % 3, seed + 3), split = 0.3 + 0.4 * hash2(cx % 3, cy % 3, seed + 9);
                    let fx = X - cx, fy = Y - cy, w = 1, l = 1, id = 0;
                    if (r0 > 0.66) { if (fx < split) { w = split; } else { fx -= split; w = 1 - split; id = 1; } } else if (r0 > 0.3) { if (fy < split) { l = split; } else { fy -= split; l = 1 - split; id = 2; } }
                    const ex = Math.min(fx, w - fx), ey = Math.min(fy, l - fy), edge = Math.min(ex, ey), line = 1 - smooth(0.006, 0.017, edge);
                    const run = ex < ey ? fy : fx, along = Math.abs(((run * 17) % 1) - 0.5) / 17, off = Math.abs(edge - 0.042), dot = 1 - smooth(0.0045, 0.0095, Math.hypot(along, off));
                    const hx = Math.abs(fx - w * 0.5), hy = Math.abs(fy - l * 0.55), door = hash2(cx % 3 + 7, cy % 3 + id, seed + 31) > 0.45 ? Math.max(hx / 0.13, hy / 0.085) : 9;
                    const lid = (1 - smooth(0.03, 0.09, Math.abs(door - 1))) * (door < 9 ? 1 : 0), mark = hash2(cx % 3 + id, cy % 3, seed + 71) > 0.5 && fy > l * 0.16 && fy < l * 0.16 + 0.022 && fx > w * 0.2 && fx < w * 0.2 + 0.14 && hash2(Math.floor(fx * 90), 3, seed) > 0.32 ? 1 : 0;
                    const tone = (hash2(cx % 3 + id * 5, cy % 3, seed + 41) - 0.5) * 0.11, soot = clamp((streak(u, v * 0.2) - 0.46) * 2.1, 0, 1) * (0.1 + wear * 0.5), fade = (nMacro - 0.5) * 0.12;
                    const shade = 1 + tone + fade - soot * 0.34 - Math.max(line, lid * 0.8) * 0.46 - dot * 0.17 + (nFine - 0.5) * 0.035;
                    r = lerp(base[0], 228, mark * 0.45) * shade; g = lerp(base[1], 228, mark * 0.45) * shade; b = lerp(base[2], 226, mark * 0.45) * shade;
                    rough = clamp(0.46 + soot * 0.3 + line * 0.22 + (nFine - 0.5) * 0.1, 0.25, 0.92);
                    metal = clamp(0.3 - line * 0.16 - soot * 0.16, 0.05, 0.5);
                    h = 0.6 - line * 0.42 - lid * 0.26 + dot * 0.1 + (nFine - 0.5) * 0.02;
                } else if (style === 'camo') {
                    // Field paint: two darker shapes over the base colour, edges a hand's breadth soft, dust, chips worn to metal, weld beads.
                    const q = nMacro * 0.78 + streak(u, v) * 0.22, q2 = macro((u + 0.37) % 1, (v + 0.61) % 1) * 0.78 + streak((v + 0.2) % 1, u) * 0.22;
                    const dark = smooth(0.505, 0.522, q), deep = smooth(0.56, 0.577, q2), chipAt = fine((u * 2) % 1, (v * 2) % 1) * 0.6 + hash2(Math.floor(px / 2), Math.floor(py / 2), seed + 5) * 0.4;
                    const chip = smooth(0.8 - wear * 0.22, 0.84 - wear * 0.22, chipAt), dust = clamp((streak(v * 0.9 % 1, u) * 0.6 + nFine * 0.4 - 0.42) * 1.6, 0, 1) * (0.12 + wear * 0.5);
                    const seamAt = Math.min(Math.abs(u - 0.5), Math.min(v, 1 - v)), bead = (1 - smooth(0.004, 0.011, seamAt)) * (0.7 + 0.3 * Math.sin((Math.abs(u - 0.5) < Math.min(v, 1 - v) ? v : u) * Math.PI * 120)), tone = 0.95 + (nFine - 0.5) * 0.12;
                    let c0 = base[0], c1 = base[1], c2 = base[2];
                    c0 = lerp(c0, base[0] * 0.66, dark); c1 = lerp(c1, base[1] * 0.72, dark); c2 = lerp(c2, base[2] * 0.68, dark);
                    c0 = lerp(c0, trim[0], deep * 0.86); c1 = lerp(c1, trim[1], deep * 0.86); c2 = lerp(c2, trim[2], deep * 0.86);
                    r = lerp(lerp(c0 * tone, 150, dust * 0.42), 128, chip * 0.75); g = lerp(lerp(c1 * tone, 136, dust * 0.42), 122, chip * 0.75); b = lerp(lerp(c2 * tone, 108, dust * 0.42), 114, chip * 0.75);
                    rough = clamp(0.74 + dust * 0.2 - chip * 0.3 + (nFine - 0.5) * 0.12, 0.35, 0.97); metal = clamp(0.06 + chip * 0.5, 0.03, 0.6);
                    h = 0.5 + (hash2(px, py, seed + 21) - 0.5) * 0.09 + (nFine - 0.5) * 0.1 - chip * 0.1 + bead * 0.2;
                } else if (style === 'brick') {
                    // Laid brick: courses half a brick over, each its own fired tone, pale mortar set back, soot under the weather.
                    const rowsB = 24, colsB = 8, ry = Math.floor(v * rowsB), X = u * colsB + (ry & 1) * 0.5, cx = Math.floor(X) % colsB, fx = X - Math.floor(X), fy = v * rowsB - ry;
                    const ex = Math.min(fx, 1 - fx) / colsB, ey = Math.min(fy, 1 - fy) / rowsB, joint = 1 - smooth(0.0022, 0.0052, Math.min(ex, ey));
                    const fired = (hash2(cx, ry, seed + 3) - 0.5) * 0.3, burnt = hash2(cx, ry, seed + 17) > 0.9 ? 0.26 : 0, shade = 1 + fired - burnt + (nFine - 0.5) * 0.16 - grime * 0.4;
                    r = lerp(base[0] * shade, 164, joint * 0.72); g = lerp(base[1] * shade, 154, joint * 0.72); b = lerp(base[2] * shade, 140, joint * 0.72);
                    rough = clamp(0.86 + (nFine - 0.5) * 0.12, 0.6, 0.99); metal = 0.02; h = 0.62 - joint * 0.4 + (nFine - 0.5) * 0.12 + fired * 0.1;
                } else if (style === 'mosaic') {
                    const fx = (u * tiles) % 1, fy = (v * tiles) % 1;
                    const cx = Math.floor(u * tiles), cy = Math.floor(v * tiles);
                    const grout = 1 - smooth(0.04, 0.09, Math.min(fx, 1 - fx, fy, 1 - fy));
                    const tileVar = (hash2(cx, cy, seed + 41) - 0.5) * 0.22;
                    const specVar = (hash2(cx, cy, seed + 83) - 0.5) * 0.10;
                    r = lerp(base[0] * (1 + tileVar), trim[0] * 0.85, grout);
                    g = lerp(base[1] * (1 + tileVar), trim[1] * 0.85, grout);
                    b = lerp(base[2] * (1 + tileVar), trim[2] * 0.85, grout);
                    rough = clamp(0.16 + grout * 0.65 + specVar + grime * 0.25, 0.08, 0.95);
                    metal = 0.04;
                    h = 0.78 - grout * 0.52;
                } else if (style === 'ballast') {
                    const pebbles = Math.abs(Math.sin((u * 32 + nMacro * 3) * Math.PI) * Math.cos((v * 32 + nFine * 3) * Math.PI));
                    const shade = 0.68 + nFine * 0.42 + pebbles * 0.22 + (nMacro - 0.5) * 0.25;
                    r = base[0] * shade; g = base[1] * shade; b = base[2] * shade;
                    rough = 0.94;
                    metal = 0.02;
                    h = clamp(0.25 + nFine * 0.45 + pebbles * 0.3, 0, 1);
                } else if (style === 'guideway') {
                    // Path-aligned guideway deck: u runs ALONG the track, v runs ACROSS the track!
                    const jointU = (u * 2) % 1;
                    const expJoint = 1 - smooth(0.015, 0.045, Math.min(jointU, 1 - jointU));
                    const centerTrough = smooth(0.42, 0.45, v) * (1 - smooth(0.55, 0.58, v));
                    const edgeStripe = (v > 0.08 && v < 0.13) || (v > 0.87 && v < 0.92) ? 1 : 0;
                    const coilTick = centerTrough > 0.5 && (((u * 12) % 1) < 0.42) ? 1 : 0;
                    const grit = (nFine - 0.5) * 0.12 + (nMacro - 0.5) * 0.09;
                    let shade = 0.94 + grit - expJoint * 0.34 - centerTrough * 0.22 + coilTick * 0.16;
                    r = lerp(base[0], trim[0], expJoint * 0.65 + centerTrough * 0.45) * shade;
                    g = lerp(base[1], trim[1], expJoint * 0.65 + centerTrough * 0.45) * shade;
                    b = lerp(base[2], trim[2], expJoint * 0.65 + centerTrough * 0.45) * shade;
                    if (edgeStripe) { r = lerp(r, 225, 0.45); g = lerp(g, 232, 0.45); b = lerp(b, 240, 0.45); }
                    rough = clamp(0.74 - coilTick * 0.3 + grime * 0.18, 0.25, 0.98);
                    metal = clamp(0.12 + coilTick * 0.55, 0.02, 0.85);
                    h = 0.65 - expJoint * 0.42 - centerTrough * 0.28 + coilTick * 0.18 + (nFine - 0.5) * 0.08;
                } else if (style === 'wood') {
                    // Rich satin timber planks: staggered horizontal boards, tight crisp seams, fine fibrous wood grain & subtle knots
                    const pRows = Math.max(5, Math.round(7 * density));
                    const ry = Math.floor(v * pRows);
                    const fy = (v * pRows) % 1;
                    const uOff = (u + hash2(0, ry, seed + 29) * 0.7) % 1;
                    const pCols = Math.max(2, Math.round(2 * density));
                    const cx = Math.floor(uOff * pCols);
                    const fx = (uOff * pCols) % 1;
                    const boardVar = (hash2(cx, ry, seed + 37) - 0.5) * 0.18;
                    const seamY = Math.min(fy, 1 - fy);
                    const seamX = Math.min(fx, 1 - fx);
                    const grooveY = 1 - smooth(0.008, 0.032, seamY);
                    const grooveX = 1 - smooth(0.004, 0.014, seamX);
                    const groove = Math.max(grooveY, grooveX * 0.75);
                    const bevelHi = smooth(0.028, 0.068, seamY) * (1 - smooth(0.068, 0.14, seamY)) * 0.07;
                    const warp = (macro(u * 1.4, v * 0.6 + ry * 0.13) - 0.5) * 0.38;
                    const ringPhase = (fy * 6.5 + warp * 4.4 + fine(u * 0.45, v * 2.6) * 1.5) * Math.PI * 2;
                    const grain = (Math.sin(ringPhase) * 0.5 + 0.5) * 0.14 + (fine(u * 0.30, v * 22) - 0.5) * 0.08;
                    const knotX = (hash2(cx, ry, seed + 41) * 0.6 + 0.2), knotY = (hash2(cx, ry, seed + 43) * 0.5 + 0.25);
                    const knotD = Math.hypot((fx - knotX) * 2.0, (fy - knotY) * 1.0);
                    const knot = (hash2(cx + 3, ry, seed + 47) > 0.62) ? (1 - smooth(0.03, 0.11, knotD)) * 0.22 : 0;
                    const shade = 0.98 + boardVar + grain + bevelHi - groove * 0.34 - knot;
                    const seamR = base[0] * 0.44, seamG = base[1] * 0.42, seamB = base[2] * 0.40;
                    r = lerp(base[0], seamR, Math.min(1, groove * 0.75 + knot * 0.45)) * shade;
                    g = lerp(base[1], seamG, Math.min(1, groove * 0.75 + knot * 0.45)) * shade;
                    b = lerp(base[2], seamB, Math.min(1, groove * 0.75 + knot * 0.45)) * shade;
                    rough = clamp(0.62 + groove * 0.24 + grime * 0.18 - grain * 0.16, 0.38, 0.94);
                    metal = 0.02;
                    h = 0.66 - groove * 0.36 + bevelHi * 0.30 + grain * 0.32 - knot * 0.18;
                } else if (style === 'stone') {
                    // Running-bond carved ashlar masonry: varied stone blocks, natural stone-grey mortar, chiseled bevels & mineral grain
                    const sRows = Math.max(5, Math.round(7 * density));
                    const sCols = Math.max(3, Math.round(4 * density));
                    const ry = Math.floor(v * sRows);
                    const fy = (v * sRows) % 1;
                    const uOff = (u + (ry & 1) * 0.5 / sCols) % 1;
                    const cx = Math.floor(uOff * sCols);
                    const fx = (uOff * sCols) % 1;
                    const blockVar = (hash2(cx, ry, seed + 61) - 0.5) * 0.20;
                    const jJitter = (nFine - 0.5) * 0.022;
                    const seamX = Math.min(fx, 1 - fx) + jJitter;
                    const seamY = Math.min(fy, 1 - fy) + jJitter * 1.25;
                    const mortar = Math.max(1 - smooth(0.014, 0.044, seamX), 1 - smooth(0.020, 0.058, seamY));
                    const chisel = (nMacro - 0.5) * 0.18 + (nFine - 0.5) * 0.14;
                    const bevelHi = smooth(0.045, 0.10, Math.min(seamX, seamY)) * (1 - smooth(0.10, 0.20, Math.min(seamX, seamY))) * 0.10;
                    const shade = 0.99 + blockVar + chisel + bevelHi - mortar * 0.22;
                    const mortR = base[0] * 0.56, mortG = base[1] * 0.55, mortB = base[2] * 0.53;
                    r = lerp(base[0], mortR, mortar * 0.72) * shade;
                    g = lerp(base[1], mortG, mortar * 0.72) * shade;
                    b = lerp(base[2], mortB, mortar * 0.72) * shade;
                    rough = clamp(0.80 + mortar * 0.14 + grime * 0.12 + (nFine - 0.5) * 0.08, 0.58, 0.98);
                    metal = 0.02;
                    h = 0.74 - mortar * 0.44 + chisel * 0.34 + bevelHi * 0.26;
                } else if (style === 'louver') {
                    // Mechanical-floor dark architectural ventilation louvers
                    const slat = (v * 18) % 1;
                    const mullion = Math.min((u * 4) % 1, 1 - ((u * 4) % 1)) < 0.06 ? 1 : 0;
                    const shade = mullion ? 1.15 : (0.45 + slat * 0.72);
                    r = trim[0] * shade + (nFine - 0.5) * 10;
                    g = trim[1] * shade + (nFine - 0.5) * 10;
                    b = trim[2] * shade + (nFine - 0.5) * 10;
                    rough = mullion ? 0.38 : 0.58;
                    metal = 0.72;
                    h = mullion ? 0.92 : (0.18 + slat * 0.62);
                }

                if (grime > 0 && style !== 'industrial') {
                    const gFactor = 1 - grime * 0.36;
                    r *= gFactor; g *= gFactor; b *= gFactor;
                }

                albedo[o] = clamp(Math.round(r), 0, 255);
                albedo[o + 1] = clamp(Math.round(g), 0, 255);
                albedo[o + 2] = clamp(Math.round(b), 0, 255);
                albedo[o + 3] = 255;

                surface[o] = 255;
                surface[o + 1] = clamp(Math.round(rough * 255), 0, 255);
                surface[o + 2] = clamp(Math.round(metal * 255), 0, 255);
                surface[o + 3] = 255;
                height[idx] = h;
            }
        }

        const normalData = normalsFromHeight(height, size, style === 'concrete' || style === 'fluted' || style === 'ballast' || style === 'louver' || style === 'stone' ? 4.0 : 2.8);
        const prefix = opts.prefix || ('struct-' + style);
        return {
            albedo: { name: prefix + '-albedo.png', width: size, height: size, data: albedo, repeat: true },
            normal: { name: prefix + '-normal.png', width: size, height: size, data: normalData, repeat: true },
            surface: { name: prefix + '-surface.png', width: size, height: size, data: surface, repeat: true }
        };
    }

    /**
     * High-detail futuristic skyscraper window facade maps (albedo + normal + metallicRoughness + emissive).
     * Paints dark spandrel floor bands, crisp metal mullions, subtle glass sky reflection,
     * interior blinds/ceiling depth, and clustered warm/cool/accent lit offices.
     */
    function facadeMaps(opts) {
        const size = clamp(Math.round(opts.size || 384), 64, 512);
        const style = opts.windowStyle || 'grid';
        const mat = opts.material || 'glass';
        const base = Paint.hex(opts.color || '#3c4c63');
        const trim = Paint.hex(opts.trim || '#1a222d');
        const glow = Paint.hex(opts.lightColor || '#70e8ff');
        const density = clamp(opts.windowDensity ?? 1, 0.4, 2.2);
        const litRatio = clamp(opts.litRatio ?? 0.55, 0, 1);
        const wear = clamp(opts.wear ?? 0.15, 0, 1);
        const seed = (opts.seed | 0) || 42;

        const albedo = new Uint8Array(size * size * 4);
        const surface = new Uint8Array(size * size * 4);
        const emissive = new Uint8Array(size * size * 4);
        const height = new Float32Array(size * size);

        const macro = Paint.fractal(seed + 7, 6, 3);
        const fine = Paint.fractal(seed + 31, 20, 2);

        const cols = Math.max(4, Math.round(12 * density));
        const rows = Math.max(4, Math.round(14 * density));

        for (let py = 0; py < size; py++) {
            const v = (py + 0.5) / size;
            for (let px = 0; px < size; px++) {
                const u = (px + 0.5) / size;
                const idx = py * size + px;
                const o = idx * 4;
                const nMacro = macro(u, v);
                const nFine = fine(u, v);

                let isWindow = false;
                let isSpandrel = false;
                let cellX = 0, cellY = 0, fx = 0, fy = 0;

                if (style === 'grid') {
                    cellX = Math.floor(u * cols); cellY = Math.floor(v * rows);
                    fx = (u * cols) % 1; fy = (v * rows) % 1;
                    isSpandrel = fy < 0.22 || fy > 0.94;
                    isWindow = !isSpandrel && fx > 0.11 && fx < 0.89;
                } else if (style === 'bands') {
                    cellX = Math.floor(u * cols * 1.5); cellY = Math.floor(v * rows);
                    fx = (u * cols * 1.5) % 1; fy = (v * rows) % 1;
                    isSpandrel = fy < 0.28 || fy > 0.92;
                    isWindow = !isSpandrel && fx > 0.04 && fx < 0.96;
                } else if (style === 'diagrid') {
                    const dc = Math.max(4, Math.round(cols * 0.75));
                    const dr = Math.max(4, Math.round(rows * 0.75));
                    const d1 = ((u * dc + v * dr) % 1 + 1) % 1;
                    const d2 = ((u * dc - v * dr) % 1 + 1) % 1;
                    const diagBar = Math.min(d1, 1 - d1, d2, 1 - d2) < 0.085;
                    cellX = Math.floor(u * cols); cellY = Math.floor(v * rows);
                    fx = (u * cols) % 1; fy = (v * rows) % 1;
                    isSpandrel = fy < 0.14;
                    isWindow = !diagBar && !isSpandrel;
                } else if (style === 'slits') {
                    const sc = Math.max(5, Math.round(cols * 1.25));
                    const sr = Math.max(4, Math.round(rows * 0.65));
                    cellX = Math.floor(u * sc); cellY = Math.floor(v * sr);
                    fx = (u * sc) % 1; fy = (v * sr) % 1;
                    isSpandrel = fy < 0.10 || fy > 0.92;
                    isWindow = !isSpandrel && fx > 0.26 && fx < 0.74;
                } else if (style === 'hex') {
                    const hx = hexCell(u, v, cols * 0.78);
                    cellX = hx.idX; cellY = hx.idY;
                    fx = 0.5; fy = (v * rows) % 1;
                    isWindow = hx.edge > 0.14;
                } else { // panoramic
                    const pc = Math.max(3, Math.round(cols * 0.5));
                    const pr = Math.max(4, Math.round(rows * 0.75));
                    cellX = Math.floor(u * pc); cellY = Math.floor(v * pr);
                    fx = (u * pc) % 1; fy = (v * pr) % 1;
                    isSpandrel = fy < 0.18 || fy > 0.94;
                    isWindow = !isSpandrel && fx > 0.08 && fx < 0.92;
                }

                // Cluster lit windows realistically per office zone (2-3 adjacent panes often share lighting!)
                const zoneX = Math.floor(cellX / 2);
                const floorBias = hash2(0, cellY, seed + 13) * 0.55 + 0.25;
                const zoneRoll = hash2(zoneX, cellY, seed + 71) * 0.65 + hash2(cellX, cellY, seed + 113) * 0.35;
                const litThreshold = clamp(litRatio * (0.58 + floorBias * 0.8), 0, 1);
                const isLit = isWindow && litRatio > 0.01 && zoneRoll < litThreshold;
                const warmth = hash2(zoneX, cellY, seed + 137);
                const blindHeight = 0.18 + 0.35 * hash2(cellX, cellY, seed + 223);

                let r, g, b, rough, metal, h;
                let er = 0, eg = 0, eb = 0;

                if (isWindow) {
                    const paneV = clamp((fy - 0.18) / 0.74, 0, 1);
                    const ceilingStrip = paneV > 0.76 && paneV < 0.92 ? 1.28 : 1.0;
                    const deskShadow = paneV < 0.24 ? 0.58 : 1.0;
                    const hasBlind = paneV > (1 - blindHeight * 0.45) && warmth > 0.55;
                    const skyReflect = 0.75 + 0.35 * paneV + 0.12 * Math.sin(u * Math.PI * 2 + v * 4);

                    if (isLit) {
                        // Mix architectural warm tungsten, crisp daylight white, and user's accent glow
                        let lr, lg, lb;
                        if (warmth > 0.64) {
                            lr = lerp(255, glow[0], 0.20); lg = lerp(232, glow[1], 0.20); lb = lerp(186, glow[2], 0.20);
                        } else if (warmth > 0.32) {
                            lr = lerp(218, glow[0], 0.45); lg = lerp(238, glow[1], 0.45); lb = lerp(255, glow[2], 0.45);
                        } else {
                            lr = glow[0]; lg = glow[1]; lb = glow[2];
                        }
                        const bright = (0.42 + 0.48 * hash2(cellX, cellY, seed + 191)) * ceilingStrip * deskShadow * (hasBlind ? 0.50 : 1.0);
                        r = lerp(base[0] * 0.65, lr, 0.78);
                        g = lerp(base[1] * 0.65, lg, 0.78);
                        b = lerp(base[2] * 0.65, lb, 0.78);
                        er = lr * clamp(bright, 0, 0.95);
                        eg = lg * clamp(bright, 0, 0.95);
                        eb = lb * clamp(bright, 0, 0.95);
                    } else {
                        // Rich reflective architectural blue/steel glass instead of black void
                        const darkTint = (0.58 + 0.26 * hash2(cellX, cellY, seed + 59)) * skyReflect;
                        r = lerp(trim[0], base[0], 0.78) * darkTint;
                        g = lerp(trim[1], base[1], 0.78) * darkTint;
                        b = lerp(trim[2], base[2], 0.78) * darkTint + 14;
                    }
                    rough = clamp(0.14 + wear * 0.16, 0.08, 0.5);
                    metal = 0.26;
                    h = 0.22;
                } else {
                    const mullionNoise = (mat === 'concrete' || mat === 'fluted')
                        ? 0.92 + (nFine - 0.5) * 0.16 + (nMacro - 0.5) * 0.10
                        : 0.98 + (nFine - 0.5) * 0.09;
                    const useTrim = isSpandrel ? (mat === 'glass' ? 0.32 : 0.14) : (mat === 'glass' ? 0.46 : 0.22);
                    r = lerp(base[0] * 1.18, trim[0] * 1.25, useTrim) * mullionNoise;
                    g = lerp(base[1] * 1.18, trim[1] * 1.25, useTrim) * mullionNoise;
                    b = lerp(base[2] * 1.18, trim[2] * 1.25, useTrim) * mullionNoise;
                    rough = mat === 'concrete' || mat === 'fluted' ? clamp(0.74 + wear * 0.18, 0.48, 0.98) : clamp(0.36 + wear * 0.28, 0.22, 0.88);
                    metal = mat === 'concrete' || mat === 'fluted' ? 0.08 : 0.44 - wear * 0.18;
                    h = isSpandrel ? 0.70 : 0.88;
                }

                if (wear > 0) {
                    const gMask = wear * clamp((nMacro - 0.42) * 1.4, 0, 1) * (isWindow ? 0.30 : 0.58);
                    r *= (1 - gMask * 0.45); g *= (1 - gMask * 0.45); b *= (1 - gMask * 0.45);
                }

                albedo[o] = clamp(Math.round(r), 0, 255);
                albedo[o + 1] = clamp(Math.round(g), 0, 255);
                albedo[o + 2] = clamp(Math.round(b), 0, 255);
                albedo[o + 3] = 255;

                surface[o] = 255;
                surface[o + 1] = clamp(Math.round(rough * 255), 0, 255);
                surface[o + 2] = clamp(Math.round(metal * 255), 0, 255);
                surface[o + 3] = 255;

                emissive[o] = clamp(Math.round(er), 0, 255);
                emissive[o + 1] = clamp(Math.round(eg), 0, 255);
                emissive[o + 2] = clamp(Math.round(eb), 0, 255);
                emissive[o + 3] = 255;

                height[idx] = h;
            }
        }

        const normalData = normalsFromHeight(height, size, 3.6);
        return {
            albedo: { name: 'struct-facade-albedo.png', width: size, height: size, data: albedo, repeat: true },
            normal: { name: 'struct-facade-normal.png', width: size, height: size, data: normalData, repeat: true },
            surface: { name: 'struct-facade-surface.png', width: size, height: size, data: surface, repeat: true },
            emissive: { name: 'struct-facade-emissive.png', width: size, height: size, data: emissive, repeat: true }
        };
    }

    /** Shimmering swimming-pool water surface with caustics + gentle ripple normal map. */
    function waterMaps(opts) {
        const size = clamp(Math.round(opts.size || 256), 64, 512);
        const base = Paint.hex(opts.color || '#1ec8e8');
        const glow = Paint.hex(opts.lightColor || '#8cf6ff');
        const seed = (opts.seed | 0) || 19;

        const albedo = new Uint8Array(size * size * 4);
        const height = new Float32Array(size * size);
        const n1 = Paint.fractal(seed + 3, 6, 3);
        const n2 = Paint.fractal(seed + 47, 10, 2);

        for (let py = 0; py < size; py++) {
            const v = (py + 0.5) / size;
            for (let px = 0; px < size; px++) {
                const u = (px + 0.5) / size;
                const a = n1(u, v), b = n2(u + 0.17, v + 0.31);
                const wave = Math.sin((u * 6 + a * 1.4) * Math.PI * 2) * 0.25 + Math.cos((v * 5 + b * 1.4) * Math.PI * 2) * 0.25 + 0.5;
                const caustic = Math.pow(1 - Math.min(1, Math.abs(a - b) * 3.8), 3);
                const idx = py * size + px, o = idx * 4;
                albedo[o] = clamp(Math.round(lerp(base[0] * (0.85 + wave * 0.2), glow[0], caustic * 0.55)), 0, 255);
                albedo[o + 1] = clamp(Math.round(lerp(base[1] * (0.85 + wave * 0.2), glow[1], caustic * 0.55)), 0, 255);
                albedo[o + 2] = clamp(Math.round(lerp(base[2] * (0.85 + wave * 0.2), glow[2], caustic * 0.55)), 0, 255);
                albedo[o + 3] = 255;
                height[idx] = clamp(wave * 0.6 + a * 0.4, 0, 1);
            }
        }
        return {
            albedo: { name: 'struct-water-albedo.png', width: size, height: size, data: albedo, repeat: true },
            normal: { name: 'struct-water-normal.png', width: size, height: size, data: normalsFromHeight(height, size, 2.2), repeat: true }
        };
    }

    /** Futuristic glowing digital billboard / signage artwork (albedo + emissive). */
    function screenMaps(opts) {
        const size = clamp(Math.round(opts.size || 256), 64, 512);
        const pattern = opts.pattern || 'horizon';
        const c1 = Paint.hex(opts.lightColor || '#00e5ff');
        const c2 = Paint.hex(opts.accent || '#ff2e97');
        const bg = Paint.hex(opts.trim || '#0b1020');
        const seed = (opts.seed | 0) || 101;

        const data = new Uint8Array(size * size * 4);
        for (let py = 0; py < size; py++) {
            const v = (py + 0.5) / size;
            const scan = 0.86 + 0.14 * Math.sin(py * Math.PI);
            for (let px = 0; px < size; px++) {
                const u = (px + 0.5) / size;
                const o = (py * size + px) * 4;
                const border = u < 0.035 || u > 0.965 || v < 0.05 || v > 0.95;
                let r = bg[0] * 0.55, g = bg[1] * 0.55, b = bg[2] * 0.55;

                if (border) {
                    const corner = (u < 0.12 || u > 0.88) && (v < 0.16 || v > 0.84);
                    const src = corner ? c2 : c1;
                    r = src[0]; g = src[1]; b = src[2];
                } else if (pattern === 'horizon') {
                    const sky = v < 0.55;
                    if (sky) {
                        const d = Math.hypot((u - 0.5) * 1.4, (v - 0.44) * 1.7);
                        const sun = d < 0.34 && (v < 0.36 || ((v * 28) % 1) > 0.35);
                        if (sun) {
                            const t = clamp((v - 0.2) / 0.35, 0, 1);
                            r = lerp(255, c2[0], t); g = lerp(230, c2[1], t); b = lerp(120, c2[2], t);
                        } else {
                            const t = v / 0.55;
                            r = lerp(bg[0], c2[0] * 0.45, t * t);
                            g = lerp(bg[1], c2[1] * 0.35, t * t);
                            b = lerp(bg[2], c1[2] * 0.4, t);
                        }
                    } else {
                        const depth = (v - 0.55) / 0.45;
                        const gx = Math.abs((((u - 0.5) / (0.15 + depth * 0.9)) * 6 + 60) % 1 - 0.5);
                        const gy = Math.abs((Math.pow(depth, 0.55) * 7) % 1 - 0.5);
                        const line = gx > 0.44 || gy > 0.43;
                        if (line) { r = c1[0]; g = c1[1]; b = c1[2]; }
                        else { r = lerp(bg[0], c1[0] * 0.18, depth); g = lerp(bg[1], c1[1] * 0.18, depth); b = lerp(bg[2], c1[2] * 0.25, depth); }
                    }
                } else if (pattern === 'bars') {
                    const col = Math.floor(u * 14);
                    const hBar = 0.2 + 0.65 * hash2(col, 1, seed);
                    const inCol = ((u * 14) % 1) > 0.16 && ((u * 14) % 1) < 0.84;
                    const seg = ((v * 18) % 1) > 0.22;
                    if (inCol && seg && (1 - v) < hBar && v > 0.12 && v < 0.88) {
                        const top = (1 - v) > hBar * 0.72;
                        const src = top ? c2 : c1;
                        r = src[0]; g = src[1]; b = src[2];
                    }
                } else if (pattern === 'rings') {
                    const d = Math.hypot((u - 0.5) * 1.45, v - 0.5);
                    const ring = Math.abs((d * 10) % 1 - 0.5) < 0.11 && d < 0.46;
                    const cross = (Math.abs(u - 0.5) < 0.008 || Math.abs(v - 0.5) < 0.012) && d < 0.48;
                    const core = d < 0.11;
                    if (core) { r = c2[0]; g = c2[1]; b = c2[2]; }
                    else if (ring || cross) { r = c1[0]; g = c1[1]; b = c1[2]; }
                } else if (pattern === 'stripes') {
                    const diag = ((u * 5 + v * 3) % 1);
                    if (diag < 0.22) { r = c1[0]; g = c1[1]; b = c1[2]; }
                    else if (diag > 0.46 && diag < 0.62) { r = c2[0]; g = c2[1]; b = c2[2]; }
                    if (u > 0.22 && u < 0.78 && v > 0.34 && v < 0.66) {
                        const inner = u > 0.26 && u < 0.74 && v > 0.40 && v < 0.60;
                        if (!inner) { r = 245; g = 248; b = 255; }
                        else { r = bg[0] * 0.7; g = bg[1] * 0.7; b = bg[2] * 0.7; }
                    }
                } else { // glyphs
                    const gx = Math.floor(u * 10), gy = Math.floor(v * 6);
                    const fx = (u * 10) % 1, fy = (v * 6) % 1;
                    const on = hash2(gx, gy, seed + 5) > 0.36;
                    if (on && fx > 0.16 && fx < 0.84 && fy > 0.18 && fy < 0.82) {
                        const sub = hash2(gx * 3 + (fx > 0.5 ? 1 : 0), gy * 3 + (fy > 0.5 ? 1 : 0), seed + 19) > 0.32;
                        if (sub) {
                            const src = hash2(gx, gy, seed + 41) > 0.7 ? c2 : c1;
                            r = src[0]; g = src[1]; b = src[2];
                        }
                    }
                }

                data[o] = clamp(Math.round(r * scan), 0, 255);
                data[o + 1] = clamp(Math.round(g * scan), 0, 255);
                data[o + 2] = clamp(Math.round(b * scan), 0, 255);
                data[o + 3] = 255;
            }
        }
        return { name: 'struct-screen.png', width: size, height: size, data, repeat: false };
    }

    /** Diagonal caution hazard stripe band texture (for dumpsters, industrial conduits, safety curbs). */
    function hazardMap(opts) {
        const size = clamp(Math.round(opts.size || 128), 64, 256);
        const c1 = Paint.hex(opts.accent || '#f0b422');
        const c2 = Paint.hex(opts.trim || '#1c2026');
        const wear = clamp(opts.wear ?? 0.2, 0, 1);
        const n = Paint.fractal(((opts.seed | 0) || 13) + 77, 10, 2);
        const data = new Uint8Array(size * size * 4);
        for (let py = 0; py < size; py++) {
            const v = (py + 0.5) / size;
            for (let px = 0; px < size; px++) {
                const u = (px + 0.5) / size;
                const stripe = (((u + v) * 6) % 1) < 0.5;
                const src = stripe ? c1 : c2;
                const grit = 1 - wear * clamp((n(u, v) - 0.35) * 0.9, 0, 0.55);
                const o = (py * size + px) * 4;
                data[o] = clamp(Math.round(src[0] * grit), 0, 255);
                data[o + 1] = clamp(Math.round(src[1] * grit), 0, 255);
                data[o + 2] = clamp(Math.round(src[2] * grit), 0, 255);
                data[o + 3] = 255;
            }
        }
        return { name: 'struct-hazard.png', width: size, height: size, data, repeat: true };
    }

    const api = {
        SURFACE_STYLES, WINDOW_STYLES, SCREEN_PATTERNS,
        surfaceMaps, facadeMaps, waterMaps, screenMaps, hazardMap
    };
    root.RRStructurePaint = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
