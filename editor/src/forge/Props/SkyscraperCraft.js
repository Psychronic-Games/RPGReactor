/**
 * RRSkyscraperCraft - high-detail modern & futuristic skyscraper generator
 * for 3D Prop Builder › Buildings & Structures (StructureProp).
 *
 * Ten distinct architectural archetypes with real 3D floor-slab ledges,
 * corner megacolumns, mechanical louver decks, diagrid exoskeletons,
 * glazed colonnade lobbies, rooftop penthouses, skybridges, exterior
 * elevators, and integrated holographic billboards.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const CM = need('RRContainerMesh', './ContainerMesh.js');
    const { sub, add, scale, norm, cross } = CM.vec;

    const SILHOUETTES = [
        ['setback', 'Neo-Deco stepped tower'],
        ['shard', 'Crystal glass shard'],
        ['diagrid', 'Diagrid exoskeleton'],
        ['twisted', 'Sculpted helix tower'],
        ['twin', 'Twin skybridge arcology'],
        ['megatower', 'Cyberpunk megablock'],
        ['sail', 'Biomimetic sail tower'],
        ['cantilever', 'Sky-terrace cantilever'],
        ['hex', 'Clustered hex arcology'],
        ['needle', 'Tri-lobe super-tall spire']
    ];

    const CROWNS = [
        ['spire', 'Twin-stage spire'],
        ['helipad', 'Cantilevered helipad'],
        ['holoCrown', 'Holo-billboard crown'],
        ['bevel', 'Sloped glass bevel'],
        ['halo', 'Orbital glow halo'],
        ['dome', 'Penthouse sky-dome'],
        ['skygarden', 'Rooftop sky-garden'],
        ['flat', 'Mechanical penthouse']
    ];

    /** Chamfered rectangle footprint in XZ (8 vertices, CCW from above). */
    function chamferRectPoly(w, d, ch) {
        const hw = w * 0.5, hd = d * 0.5;
        const k = Math.max(0.05, Math.min(ch, hw * 0.42, hd * 0.42));
        return [
            [-hw + k, -hd], [hw - k, -hd], [hw, -hd + k], [hw, hd - k],
            [hw - k, hd], [-hw + k, hd], [-hw, hd - k], [-hw, -hd + k]
        ];
    }

    /** Smooth rounded / lens / airfoil footprint in XZ. */
    function airfoilPoly(w, d, segs) {
        const n = Math.max(12, segs | 0), pts = [];
        const hw = w * 0.5, hd = d * 0.5;
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            const c = Math.cos(a), s = Math.sin(a);
            // Tapered teardrop / yacht-sail lens profile
            const pinch = 0.72 + 0.28 * c;
            pts.push([c * hw, s * hd * pinch]);
        }
        return pts;
    }

    /** Smooth elliptical footprint in XZ. */
    function ellipsePoly(rx, rz, segs) {
        const n = Math.max(10, segs | 0), pts = [];
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            pts.push([Math.cos(a) * rx, Math.sin(a) * rz]);
        }
        return pts;
    }

    /** Regular polygon in XZ. */
    function regularPoly(sides, rx, rz, phase) {
        const pts = [], ph = phase || 0;
        for (let i = 0; i < sides; i++) {
            const a = ph + (i / sides) * Math.PI * 2;
            pts.push([Math.cos(a) * rx, Math.sin(a) * (rz ?? rx)]);
        }
        return pts;
    }

    /** Build an architectural ring of slab ledges + corner mullions around a lofted tower section. */
    function addFloorLedges(c, H, poly, y0, y1, opts, helpers) {
        const { loftPrism, beamBetween } = helpers;
        const o = opts || {};
        const cx = o.cx || 0, cz = o.cz || 0;
        const taper = o.taper || 0;
        const twistDeg = o.twistDeg || 0;
        const stepH = o.stepH || 1.65;
        const bandH = o.bandH || 0.14;
        const outset = o.outset || 0.10;
        const span = y1 - y0;
        const count = Math.min(20, Math.floor(span / stepH));
        const scalePoly = (p, f, addOut) => p.map(([x, z]) => {
            const l = Math.hypot(x, z) || 1;
            return [x * f + (x / l) * addOut, z * f + (z / l) * addOut];
        });
        for (let i = 1; i < count; i++) {
            const t = i / count;
            const y = y0 + span * t;
            const sc = 1 - taper * t;
            const ang = (twistDeg * t) * Math.PI / 180;
            const cs = Math.cos(ang), sn = Math.sin(ang);
            const ringPoly = scalePoly(poly, sc, outset).map(([x, z]) => [x * cs - z * sn, x * sn + z * cs]);
            c.put('trim', loftPrism(ringPoly, y - bandH * 0.5, y + bandH * 0.5, { cx, cz }));
        }
        // Corner vertical megacolumns (on non-twisted or low-twist towers)
        if (o.columns && Math.abs(twistDeg) < 3) {
            const n = poly.length;
            const stride = n > 8 ? Math.max(1, Math.floor(n / 6)) : 1;
            const topSc = 1 - taper;
            for (let i = 0; i < n; i += stride) {
                const [px, pz] = poly[i];
                const l = Math.hypot(px, pz) || 1;
                const ox = (px / l) * 0.08, oz = (pz / l) * 0.08;
                const a = [cx + px + ox, y0, cz + pz + oz];
                const b = [cx + px * topSc + ox, y1, cz + pz * topSc + oz];
                c.put('trim', beamBetween(a, b, o.colSize || 0.18, o.colSize || 0.18));
            }
        }
    }

    /** Insert a recessed dark mechanical / HVAC louver floor belt between tower zones. */
    function addMechanicalDeck(c, poly, y0, y1, cx, cz, sc, neonTrim, helpers) {
        const { loftPrism } = helpers;
        const inset = poly.map(([x, z]) => [x * sc * 0.93, z * sc * 0.93]);
        const outer = poly.map(([x, z]) => [x * sc * 1.03, z * sc * 1.03]);
        c.put('trim', loftPrism(outer, y0, y0 + 0.14, { cx, cz }));
        c.put('louver', loftPrism(inset, y0 + 0.12, y1 - 0.12, { cx, cz }));
        c.put('trim', loftPrism(outer, y1 - 0.14, y1, { cx, cz }));
        if (neonTrim) {
            const glowP = poly.map(([x, z]) => [x * sc * 1.045, z * sc * 1.045]);
            c.put('glow', loftPrism(glowP, y1 - 0.05, y1 + 0.02, { cx, cz }));
        }
    }

    /** Grand multi-story street-level glazed lobby with structural colonnade, canopy & revolving door. */
    function addGrandLobby(c, r, W, D, ph) {
        const pw = W * 1.24, pd = D * 1.24;
        // Ground stone/titanium plinth step
        c.box('trim', [0, 0.10, 0], [pw + 0.5, 0.20, pd + 0.5], 0.04);
        // Inner recessed glazed atrium hall
        c.box('glass', [0, ph * 0.5 + 0.12, 0], [pw * 0.88, ph - 0.14, pd * 0.88], 0.03);
        // Warm illuminated interior core behind glass
        c.box('primary', [0, ph * 0.5 + 0.12, 0], [pw * 0.62, ph - 0.24, pd * 0.62], 0.04);
        // Heavy colonnade structural pillars around perimeter
        const colsX = Math.max(3, Math.round(pw / 1.5));
        const colsZ = Math.max(3, Math.round(pd / 1.5));
        for (let i = 0; i < colsX; i++) {
            const x = (i / (colsX - 1) - 0.5) * (pw - 0.24);
            for (const sz of [-1, 1]) {
                c.box('primary', [x, ph * 0.5 + 0.12, sz * (pd * 0.5 - 0.14)], [0.26, ph, 0.28], 0.03);
            }
        }
        for (let i = 1; i < colsZ - 1; i++) {
            const z = (i / (colsZ - 1) - 0.5) * (pd - 0.24);
            for (const sx of [-1, 1]) {
                c.box('primary', [sx * (pw * 0.5 - 0.14), ph * 0.5 + 0.12, z], [0.28, ph, 0.26], 0.03);
            }
        }
        // Sculpted cantilevered podium roof cornice + glass terrace parapet
        c.box('primary', [0, ph + 0.16, 0], [pw + 0.30, 0.28, pd + 0.30], 0.05);
        c.box('trim', [0, ph + 0.34, 0], [pw + 0.16, 0.10, pd + 0.16], 0.02);
        // Glass rooftop balustrade around podium terrace
        for (const sz of [-1, 1]) c.box('glass', [0, ph + 0.58, sz * (pd * 0.5 + 0.06)], [pw + 0.12, 0.40, 0.04], 0.006);
        for (const sx of [-1, 1]) c.box('glass', [sx * (pw * 0.5 + 0.06), ph + 0.58, 0], [0.04, 0.40, pd + 0.12], 0.006);

        // Grand cantilevered glass & titanium entrance canopy + revolving glass drum (+Z front)
        const cw = Math.min(pw * 0.56, 3.4);
        const canopyY = Math.min(ph * 0.72, 1.85);
        c.box('trim', [0, canopyY, pd * 0.5 + 0.52], [cw, 0.16, 1.15], 0.03);
        c.box('glass', [0, canopyY + 0.06, pd * 0.5 + 0.56], [cw * 0.88, 0.06, 0.96], 0.01);
        // Revolving door cylinder
        c.cyl('glass', 0, 0.18, pd * 0.47, 0.52, 0.52, canopyY - 0.26, 16);
        c.cyl('trim', 0, canopyY - 0.08, pd * 0.47, 0.56, 0.56, 0.08, 16);
        if (r.neonTrim) {
            c.box('glow', [0, canopyY - 0.09, pd * 0.5 + 1.06], [cw * 0.94, 0.06, 0.06], 0.01);
            c.box('glow', [0, ph + 0.22, pd * 0.5 + 0.17], [pw + 0.24, 0.06, 0.05], 0.01);
        }
    }

    /** Rooftop mechanical cooling units, comms dishes, and architectural crowns. */
    function addRooftopCrown(c, r, rx, rz, roofY, cw, cd, H, helpers) {
        const { beamBetween, ringXZ } = helpers;
        const crown = r.crown;

        // Subtle parapet collar & mechanical base
        const minSide = Math.min(cw, cd);
        if (crown === 'spire') {
            // Two-stage futuristic tiered spire with comms rings & glowing beacon
            c.box('louver', [rx, roofY + 0.48, rz], [cw * 0.62, 0.96, cd * 0.62], 0.05);
            c.box('trim', [rx, roofY + 1.02, rz], [cw * 0.66, 0.14, cd * 0.66], 0.03);
            c.box('primary', [rx, roofY + 1.48, rz], [cw * 0.38, 0.82, cd * 0.38], 0.04);
            const spireH = Math.max(2.8, H * 0.26);
            c.cyl('accent', rx, roofY + 1.88, rz, minSide * 0.12, 0.025, spireH, 14);
            // Side stabilizer needles
            for (const s of [-1, 1]) {
                c.cyl('trim', rx + s * cw * 0.24, roofY + 1.08, rz, 0.05, 0.018, spireH * 0.48, 8);
            }
            c.put('trim', ringXZ(rx, roofY + 1.88 + spireH * 0.32, rz, minSide * 0.22, 0.05, 18, 6));
            c.cyl('glow', rx, roofY + 1.88 + spireH, rz, 0.08, 0.04, 0.38, 10);
            if (r.neonTrim) {
                c.put('glow', ringXZ(rx, roofY + 1.88 + spireH * 0.55, rz, minSide * 0.18, 0.045, 18, 6));
                c.box('glow', [rx, roofY + 1.04, rz + cd * 0.34], [cw * 0.56, 0.06, 0.05], 0.01);
            }
        } else if (crown === 'helipad') {
            const padR = Math.max(cw, cd) * 0.58;
            c.box('louver', [rx, roofY + 0.35, rz], [cw * 0.66, 0.70, cd * 0.66], 0.04);
            // Strutted cantilevered octagonal heli-deck
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
                c.put('trim', beamBetween([rx + Math.cos(a) * cw * 0.28, roofY + 0.2, rz + Math.sin(a) * cd * 0.28], [rx + Math.cos(a) * padR * 0.85, roofY + 0.92, rz + Math.sin(a) * padR * 0.85], 0.14, 0.14));
            }
            c.cyl('primary', rx, roofY + 0.90, rz, padR, padR, 0.18, 16);
            c.put('trim', ringXZ(rx, roofY + 1.12, rz, padR * 1.04, 0.05, 16, 6));
            c.put('glow', ringXZ(rx, roofY + 1.10, rz, padR * 0.86, 0.055, 24, 6));
            const hs = padR * 0.44;
            c.box('glow', [rx - hs * 0.52, roofY + 1.11, rz], [0.15, 0.04, hs * 1.4], 0.01);
            c.box('glow', [rx + hs * 0.52, roofY + 1.11, rz], [0.15, 0.04, hs * 1.4], 0.01);
            c.box('glow', [rx, roofY + 1.11, rz], [hs * 1.04, 0.04, 0.15], 0.01);
        } else if (crown === 'holoCrown') {
            // Wrap-around glowing cyberpunk rooftop billboard crown!
            const bh = Math.max(1.6, minSide * 0.46);
            c.box('louver', [rx, roofY + bh * 0.45, rz], [cw * 0.72, bh * 0.88, cd * 0.72], 0.04);
            for (const sz of [-1, 1]) {
                c.box('trim', [rx, roofY + bh * 0.65, rz + sz * (cd * 0.48)], [cw * 0.96, bh, 0.14], 0.02);
                c.box('screen', [rx, roofY + bh * 0.65, rz + sz * (cd * 0.48 + sz * 0.08)], [cw * 0.86, bh * 0.82, 0.03], 0.004);
            }
            for (const sx of [-1, 1]) {
                c.box('trim', [rx + sx * (cw * 0.48), roofY + bh * 0.65, rz], [0.14, bh, cd * 0.96], 0.02);
                c.box('screen', [rx + sx * (cw * 0.48 + sx * 0.08), roofY + bh * 0.65, rz], [0.03, bh * 0.82, cd * 0.86], 0.004);
            }
            c.cyl('accent', rx, roofY + bh * 0.9, rz, 0.08, 0.02, Math.max(2.0, H * 0.14), 10);
        } else if (crown === 'bevel') {
            // Dramatic sloped glass-and-steel sculpted penthouse crown
            const bh = Math.max(1.8, cw * 0.78);
            const g = new CM.Geo();
            const x0 = rx - cw * 0.48, x1 = rx + cw * 0.48, z0 = rz - cd * 0.48, z1 = rz + cd * 0.48;
            const y0 = roofY, y1 = roofY + bh, yLow = roofY + bh * 0.15;
            g.poly([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], null, [0, -1, 0]);
            g.poly([[x0, y0, z1], [x1, y0, z1], [x1, yLow, z1], [x0, yLow, z1]], null, [0, 0, 1]);
            g.poly([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], null, [0, 0, -1]);
            g.poly([[x0, y0, z0], [x0, y0, z1], [x0, yLow, z1], [x0, y1, z0]], null, [-1, 0, 0]);
            g.poly([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, yLow, z1]], null, [1, 0, 0]);
            g.poly([[x0, yLow, z1], [x1, yLow, z1], [x1, y1, z0], [x0, y1, z0]], null, norm([0, cd, bh - bh * 0.15]));
            c.put('glass', g.done());
            // Structural steel sloped ribs over the bevel
            for (let i = 0; i <= 4; i++) {
                const bx = x0 + (i / 4) * (x1 - x0);
                c.put('trim', beamBetween([bx, yLow, z1], [bx, y1, z0], 0.11, 0.14));
            }
            c.box('trim', [rx, y1 + 0.04, z0], [cw * 0.98, 0.14, 0.16], 0.02);
            if (r.neonTrim) c.box('glow', [rx, y1 + 0.13, z0], [cw * 0.96, 0.07, 0.07], 0.01);
        } else if (crown === 'halo') {
            const hr = Math.max(cw, cd) * 0.58;
            c.box('louver', [rx, roofY + 0.35, rz], [cw * 0.56, 0.70, cd * 0.56], 0.04);
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * Math.PI * 2;
                c.put('trim', beamBetween([rx + Math.cos(a) * cw * 0.28, roofY, rz + Math.sin(a) * cd * 0.28], [rx + Math.cos(a) * hr, roofY + 1.85, rz + Math.sin(a) * hr], 0.14, 0.14));
            }
            c.put('accent', ringXZ(rx, roofY + 1.9, rz, hr, 0.16, 28, 8));
            c.put('glow', ringXZ(rx, roofY + 1.9, rz, hr * 0.86, 0.08, 28, 6));
            c.put('glow', ringXZ(rx, roofY + 2.35, rz, hr * 0.55, 0.05, 22, 6));
        } else if (crown === 'dome') {
            const dr = minSide * 0.48, dh = dr * 0.92;
            c.cyl('trim', rx, roofY, rz, dr + 0.10, dr + 0.06, 0.36, 20);
            const prof = [[0, 0]];
            for (let k = 0; k <= 8; k++) {
                const a = (k / 8) * Math.PI * 0.5;
                prof.push([Math.cos(a) * dr, Math.sin(a) * dh]);
            }
            const dm = CM.revolve(prof, 20);
            CM.transform(dm, p => [p[0] + rx, p[1] + roofY + 0.36, p[2] + rz]);
            c.put('glass', dm);
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * Math.PI * 2;
                const pts = [];
                for (let j = 0; j <= 6; j++) {
                    const el = (j / 6) * Math.PI * 0.5;
                    pts.push([rx + Math.cos(a) * Math.cos(el) * (dr + 0.04), roofY + 0.36 + Math.sin(el) * (dh + 0.04), rz + Math.sin(a) * Math.cos(el) * (dr + 0.04)]);
                }
                c.put('trim', CM.sweep(pts, 0.05, 6, true));
            }
            if (r.neonTrim) c.put('glow', ringXZ(rx, roofY + 0.38, rz, dr + 0.08, 0.05, 20, 6));
        } else if (crown === 'skygarden') {
            // Luxurious rooftop glass conservatory & stepped terraced garden
            for (const sz of [-1, 1]) c.box('glass', [rx, roofY + 0.42, rz + sz * (cd * 0.47)], [cw * 0.94, 0.72, 0.05], 0.01);
            for (const sx of [-1, 1]) c.box('glass', [rx + sx * (cw * 0.47), roofY + 0.42, rz], [0.05, 0.72, cd * 0.94], 0.01);
            c.box('primary', [rx, roofY + 0.24, rz], [cw * 0.72, 0.42, cd * 0.72], 0.04);
            c.box('foliage', [rx, roofY + 0.50, rz], [cw * 0.62, 0.14, cd * 0.62], 0.02);
            // Sculpted architectural canopy trees on the roof garden
            for (const [ox, oz, s] of [[-0.22, -0.18, 1.0], [0.20, 0.15, 0.85], [0.02, -0.05, 1.15]]) {
                c.cyl('trim', rx + ox * cw, roofY + 0.52, rz + oz * cd, 0.08 * s, 0.05 * s, 0.75 * s, 8);
                const canopy = CM.revolve([[0, 0], [0.42 * s, 0.18 * s], [0.48 * s, 0.48 * s], [0.28 * s, 0.72 * s], [0, 0.82 * s]], 12);
                CM.transform(canopy, p => [p[0] + rx + ox * cw, p[1] + roofY + 1.02 * s, p[2] + rz + oz * cd]);
                c.put('foliage', canopy);
            }
            if (r.neonTrim) c.box('glow', [rx, roofY + 0.82, rz + cd * 0.47], [cw * 0.92, 0.05, 0.05], 0.01);
        } else { // flat mechanical penthouse
            const ph = 0.48;
            for (const sz of [-1, 1]) c.box('trim', [rx, roofY + ph * 0.5, rz + sz * (cd * 0.46)], [cw, ph, 0.16], 0.02);
            for (const sx of [-1, 1]) c.box('trim', [rx + sx * (cw * 0.46), roofY + ph * 0.5, rz], [0.16, ph, cd], 0.02);
            c.box('louver', [rx - cw * 0.12, roofY + 0.55, rz - cd * 0.10], [cw * 0.46, 1.05, cd * 0.44], 0.04);
            c.box('trim', [rx - cw * 0.12, roofY + 1.12, rz - cd * 0.10], [cw * 0.50, 0.10, cd * 0.48], 0.02);
            // Rooftop chiller fans + comms mast
            c.cyl('accent', rx + cw * 0.24, roofY, rz + cd * 0.18, 0.28, 0.26, 0.52, 12);
            c.cyl('trim', rx + cw * 0.26, roofY, rz - cd * 0.22, 0.05, 0.02, 2.2, 8);
            if (r.neonTrim) c.cyl('glow', rx + cw * 0.26, roofY + 2.2, rz - cd * 0.22, 0.07, 0.07, 0.16, 8);
        }
    }

    /** Main entry: build one of the 10 detailed modern/futuristic skyscrapers. */
    function build(r, c, helpers) {
        const { loftPrism, beamBetween, ringXZ } = helpers;
        const W = r.width, D = r.depth, H = r.height;
        const sil = r.silhouette;
        let baseY = 0;

        if (r.podium) {
            const ph = Math.min(H * 0.16, 2.5);
            addGrandLobby(c, r, W, D, ph);
            baseY = ph + 0.34;
        }

        const shaftH = Math.max(3.5, H - baseY);
        const tiers = Math.max(1, r.tiers);

        // Helper for vertical architectural exo-fins along a tier
        const addFins = (cx, cz, tw, td, y0, y1, taper, count) => {
            if (count <= 0) return;
            const topSc = 1 - taper;
            const perSide = Math.max(1, Math.ceil(count / 4));
            for (let i = 0; i < perSide; i++) {
                const frac = perSide === 1 ? 0 : (i / (perSide - 1) - 0.5) * 0.74;
                for (const s of [-1, 1]) {
                    c.put('accent', beamBetween(
                        [cx + frac * tw, y0, cz + s * (td * 0.5 + 0.09)],
                        [cx + frac * tw * topSc, y1, cz + s * (td * 0.5 * topSc + 0.09)],
                        0.12, 0.24
                    ));
                    c.put('accent', beamBetween(
                        [cx + s * (tw * 0.5 + 0.09), y0, cz + frac * td],
                        [cx + s * (tw * 0.5 * topSc + 0.09), y1, cz + frac * td * topSc],
                        0.24, 0.12
                    ));
                }
            }
        };

        let roofY = H, roofW = W, roofD = D, roofCenters = [[0, 0]];

        if (sil === 'shard') {
            // Iconic faceted crystal glass shard: 4 leaning angled glass blades converging to an open fractured apex!
            const chPoly = chamferRectPoly(W, D, Math.min(W, D) * 0.16);
            const coreH = shaftH * 0.82;
            c.put('facade', loftPrism(chPoly, baseY, baseY + coreH, { taper: Math.max(0.45, r.taper + 0.3), steps: 1 }));
            addFloorLedges(c, H, chPoly, baseY, baseY + coreH, { taper: Math.max(0.45, r.taper + 0.3), stepH: 1.8, columns: true, colSize: 0.14 }, helpers);
            // 4 soaring overlapping crystal glass shard blades rising past the core to different staggered peaks!
            const bladeHeights = [shaftH * 1.08, shaftH * 0.96, shaftH * 1.02, shaftH * 0.90];
            const bladeDirs = [[0, 1], [1, 0], [0, -1], [-1, 0]];
            for (let b = 0; b < 4; b++) {
                const [dx, dz] = bladeDirs[b];
                const bh = bladeHeights[b];
                const bw = (dx === 0 ? W : D) * 0.88;
                const dist0 = (dx === 0 ? D : W) * 0.52;
                const dist1 = dist0 * 0.24;
                const p0 = [dx * dist0, baseY, dz * dist0];
                const p1 = [dx * dist1, baseY + bh, dz * dist1];
                // Structural blade panel
                const right = dx === 0 ? [1, 0, 0] : [0, 0, 1];
                const g = new CM.Geo();
                const hw0 = bw * 0.5, hw1 = bw * 0.14;
                const thick = 0.16;
                const outN = [dx, 0.15, dz];
                const pt = (base, lat, outOff) => [base[0] + right[0] * lat + dx * outOff, base[1], base[2] + right[2] * lat + dz * outOff];
                const fl = pt(p0, -hw0, thick), fr = pt(p0, hw0, thick), tr = pt(p1, hw1, thick), tl = pt(p1, -hw1, thick);
                const bl = pt(p0, -hw0, 0), br = pt(p0, hw0, 0), btr = pt(p1, hw1, 0), btl = pt(p1, -hw1, 0);
                g.poly([fl, fr, tr, tl], [[0, 0], [bw, 0], [bw * 0.3, bh], [0, bh]], norm(outN));
                g.poly([br, bl, btl, btr], [[0, 0], [bw, 0], [bw * 0.3, bh], [0, bh]], scale(norm(outN), -1));
                g.poly([bl, fl, tl, btl], null, scale(right, -1));
                g.poly([fr, br, btr, tr], null, right);
                g.poly([tl, tr, btr, btl], null, [0, 1, 0]);
                g.poly([bl, br, fr, fl], null, [0, -1, 0]);
                c.put('glass', g.done());
                // Crisp metallic edge spines along both edges of each crystal blade
                c.put('trim', beamBetween(fl, tl, 0.12, 0.14));
                c.put('trim', beamBetween(fr, tr, 0.12, 0.14));
                if (r.neonTrim) c.put('glow', beamBetween(pt(p0, 0, thick + 0.04), pt(p1, 0, thick + 0.04), 0.06, 0.06));
            }
            roofY = baseY + coreH;
            roofW = W * (1 - Math.max(0.45, r.taper + 0.3));
            roofD = D * (1 - Math.max(0.45, r.taper + 0.3));
        } else if (sil === 'diagrid') {
            // Sleek elliptical / chamfered body wrapped in a genuine 3D crisscross steel diagrid exoskeleton!
            const segs = 12;
            const ell = ellipsePoly(W * 0.52, D * 0.52, segs);
            const levels = Math.max(6, Math.min(14, Math.round(shaftH / 1.8)));
            // Subtle sculptural bulge in lower-mid third tapering toward top (30 St Mary Axe / cyber-egg!)
            const radAt = t => 0.90 + Math.sin(t * Math.PI * 0.85) * 0.18 - r.taper * 0.65 * Math.pow(t, 1.35);
            for (let lv = 0; lv < levels; lv++) {
                const t0 = lv / levels, t1 = (lv + 1) / levels;
                const y0 = baseY + t0 * shaftH, y1 = baseY + t1 * shaftH;
                const sc0 = radAt(t0), sc1 = radAt(t1);
                const p0 = ell.map(([x, z]) => [x * sc0, z * sc0]);
                const relTaper = 1 - sc1 / sc0;
                c.put('facade', loftPrism(p0, y0, y1, { taper: relTaper }));
                // Real 3D diagrid crisscross steel beams around this level!
                const rOut0 = sc0 * 1.03, rOut1 = sc1 * 1.03;
                for (let i = 0; i < segs; i++) {
                    const j = (i + 1) % segs;
                    const a0 = [ell[i][0] * rOut0, y0, ell[i][1] * rOut0];
                    const b0 = [ell[j][0] * rOut0, y0, ell[j][1] * rOut0];
                    const a1 = [ell[i][0] * rOut1, y1, ell[i][1] * rOut1];
                    const b1 = [ell[j][0] * rOut1, y1, ell[j][1] * rOut1];
                    c.put('trim', beamBetween(a0, b1, 0.12, 0.12));
                    c.put('trim', beamBetween(b0, a1, 0.12, 0.12));
                }
                if (lv % 2 === 0 && lv > 0) {
                    const ringR = Math.max(W, D) * 0.52 * sc0 * 1.035;
                    c.put('accent', ringXZ(0, y0, 0, ringR, 0.08, segs, 6));
                    if (r.neonTrim && lv % 4 === 0) c.put('glow', ringXZ(0, y0, 0, ringR + 0.05, 0.04, segs, 6));
                }
            }
            const topSc = radAt(1);
            roofY = H; roofW = W * topSc; roofD = D * topSc;
        } else if (sil === 'twisted') {
            // Sculpted Helix Tower with real 3D cantilevered floor-slab ribbons spiraling all the way up!
            const chPoly = chamferRectPoly(W, D, Math.min(W, D) * 0.22);
            const twistDeg = Math.max(35, r.twist || 65);
            const steps = Math.max(12, Math.round(shaftH / 1.1));
            c.put('facade', loftPrism(chPoly, baseY, H, { steps, taper: r.taper, twistDeg }));
            addFloorLedges(c, H, chPoly, baseY, H, { taper: r.taper, twistDeg, stepH: 1.25, bandH: 0.16, outset: 0.20 }, helpers);
            // Sweeping helical corner exo-spines
            for (let corner = 0; corner < 4; corner++) {
                const basePt = chPoly[corner * 2];
                const pts = [];
                for (let s = 0; s <= steps; s++) {
                    const t = s / steps;
                    const sc = (1 - r.taper * t) * 1.06;
                    const a = (twistDeg * t) * Math.PI / 180;
                    const cs = Math.cos(a), sn = Math.sin(a);
                    const x = basePt[0] * sc, z = basePt[1] * sc;
                    pts.push([x * cs - z * sn, baseY + t * shaftH, x * sn + z * cs]);
                }
                c.put(corner % 2 === 0 ? 'accent' : 'trim', CM.sweep(pts, 0.11, 6, true));
                if (r.neonTrim && corner % 2 === 0) {
                    const gPts = pts.map(p => [p[0] * 1.03, p[1], p[2] * 1.03]);
                    c.put('glow', CM.sweep(gPts, 0.045, 5, true));
                }
            }
            roofY = H; roofW = W * (1 - r.taper); roofD = D * (1 - r.taper);
        } else if (sil === 'twin') {
            // Twin Faceted Towers with wide open sky-canyon + Double-Deck Trussed Skybridges + Spanning SkyPark!
            const gap = W * 0.58;
            const tw = W * 0.48;
            const td = D * 0.86;
            const xOff = (tw + gap) * 0.5;
            roofCenters = [[-xOff, 0], [xOff, 0]];
            const tPoly = chamferRectPoly(tw, td, Math.min(tw, td) * 0.2);
            let curY = baseY, curW = tw, curD = td;
            for (let t = 0; t < tiers; t++) {
                const th = shaftH / tiers;
                const sc = 1 - t * (0.12 + r.taper * 0.22);
                const pScaled = tPoly.map(([x, z]) => [x * sc, z * sc]);
                const tierTaper = r.taper * 0.15;
                for (const cx of [-xOff, xOff]) {
                    c.put('facade', loftPrism(pScaled, curY, curY + th, { cx, cz: 0, taper: tierTaper }));
                    addFloorLedges(c, H, pScaled, curY, curY + th, { cx, cz: 0, taper: tierTaper, stepH: 1.7, columns: true, colSize: 0.15 }, helpers);
                    if (t < tiers - 1) addMechanicalDeck(c, tPoly, curY + th - 0.72, curY + th, cx, 0, sc * (1 - tierTaper), r.neonTrim, helpers);
                }
                curW = tw * sc * (1 - tierTaper);
                curD = td * sc * (1 - tierTaper);
                // Dramatic double-deck structural skybridges spanning the open canyon!
                if (t === Math.floor(tiers / 2) || (tiers >= 2 && t === 0)) {
                    const by = curY + th * 0.62;
                    const spanW = gap + tw * sc * 0.30;
                    c.box('trim', [0, by - 0.16, 0], [spanW, 0.24, td * 0.58], 0.03);
                    c.box('glass', [0, by + 0.44, 0], [spanW * 0.94, 0.96, td * 0.48], 0.02);
                    c.box('trim', [0, by + 0.44, 0], [spanW, 0.11, td * 0.54], 0.02);
                    c.box('trim', [0, by + 0.98, 0], [spanW, 0.22, td * 0.58], 0.03);
                    for (const sx of [-1, 1]) {
                        for (const sz of [-0.24, 0.24]) {
                            c.put('accent', beamBetween([sx * (xOff - tw * sc * 0.42), by - 2.1, sz * td], [sx * gap * 0.12, by - 0.16, sz * td], 0.15, 0.15));
                        }
                    }
                    if (r.neonTrim) {
                        c.box('glow', [0, by - 0.26, td * 0.29], [spanW * 0.96, 0.07, 0.06], 0.01);
                        c.box('glow', [0, by - 0.26, -td * 0.29], [spanW * 0.96, 0.07, 0.06], 0.01);
                    }
                }
                curY += th;
            }
            if (r.balconies) {
                const deckLen = xOff * 2 + curW * 1.65;
                c.rbox('primary', [0, curY + 0.36, 0], [deckLen, 0.52, curD * 1.18], 0.16);
                c.box('glass', [0, curY + 0.80, curD * 0.56], [deckLen * 0.92, 0.48, 0.05], 0.01);
                c.box('glass', [0, curY + 0.80, -curD * 0.56], [deckLen * 0.92, 0.48, 0.05], 0.01);
                c.box('glow', [0, curY + 0.64, 0], [deckLen * 0.68, 0.07, curD * 0.44], 0.01);
                roofY = curY + 0.62;
                roofCenters = [[0, 0]];
                roofW = curW * 1.2; roofD = curD * 0.9;
            } else {
                roofY = curY; roofW = curW; roofD = curD;
            }
        } else if (sil === 'megatower') {
            // Cyberpunk Corporate Megablock: massive sloped trapezoidal buttress base, flying buttresses,
            // exterior glass express elevator shafts, & towering integrated holographic billboards!
            const baseSplit = baseY + shaftH * 0.42;
            const bw = W * 1.22, bd = D * 1.22;
            const lowerPoly = chamferRectPoly(bw, bd, Math.min(bw, bd) * 0.14);
            c.put('facade', loftPrism(lowerPoly, baseY, baseSplit, { taper: 0.26 }));
            addFloorLedges(c, H, lowerPoly, baseY, baseSplit, { taper: 0.26, stepH: 1.8, columns: true, colSize: 0.22 }, helpers);
            // Heavy armored angled corner flying buttresses gripping the megablock!
            for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
                c.put('primary', beamBetween(
                    [sx * (bw * 0.60), baseY, sz * (bd * 0.60)],
                    [sx * (bw * 0.37), baseSplit + 0.4, sz * (bd * 0.37)],
                    0.46, 0.46
                ));
                if (r.neonTrim) {
                    c.put('glow', beamBetween(
                        [sx * (bw * 0.62), baseY + 0.3, sz * (bd * 0.62)],
                        [sx * (bw * 0.39), baseSplit + 0.3, sz * (bd * 0.39)],
                        0.08, 0.08
                    ));
                }
            }
            // Mechanical HVAC transfer deck
            addMechanicalDeck(c, lowerPoly, baseSplit, baseSplit + 1.0, 0, 0, 0.76, r.neonTrim, helpers);
            // Upper monolithic citadel shaft
            const upperY0 = baseSplit + 1.0;
            const uw = W * 0.84, ud = D * 0.84;
            const upPoly = chamferRectPoly(uw, ud, Math.min(uw, ud) * 0.16);
            c.put('facade', loftPrism(upPoly, upperY0, H, { taper: r.taper * 0.45 }));
            addFloorLedges(c, H, upPoly, upperY0, H, { taper: r.taper * 0.45, stepH: 1.65, columns: true, colSize: 0.18 }, helpers);
            addFins(0, 0, uw, ud, upperY0, H, r.taper * 0.45, r.fins);
            // Exterior glass high-speed express elevator shafts on both flanks!
            for (const sx of [-1, 1]) {
                const ex = sx * (uw * 0.5 + 0.26);
                c.box('trim', [ex, (upperY0 + H) * 0.5, 0], [0.42, H - upperY0 - 0.4, 0.68], 0.03);
                c.box('glass', [ex + sx * 0.16, (upperY0 + H) * 0.5, 0], [0.16, H - upperY0 - 0.6, 0.46], 0.02);
                // Illuminated elevator cab mid-shaft
                c.box('glow', [ex + sx * 0.12, upperY0 + (H - upperY0) * 0.58, 0], [0.22, 0.72, 0.40], 0.02);
            }
            // Giant integrated vertical cyber-billboards on front & back upper facade!
            const scrH = Math.min((H - upperY0) * 0.52, 6.2);
            const scrW = uw * 0.62;
            const scrY = upperY0 + (H - upperY0) * 0.55;
            for (const sz of [-1, 1]) {
                const fz = sz * (ud * 0.5 * (1 - r.taper * 0.24) + 0.18);
                c.box('trim', [0, scrY, fz], [scrW + 0.26, scrH + 0.26, 0.18], 0.03);
                c.box('screen', [0, scrY, fz + sz * 0.10], [scrW, scrH, 0.04], 0.005);
            }
            roofY = H; roofW = uw * (1 - r.taper * 0.45); roofD = ud * (1 - r.taper * 0.45);
        } else if (sil === 'sail') {
            // Sweeping Biomimetic Airfoil / Yacht-Sail Tower with bold billowing profile & curved exoskeleton spine!
            const sailBase = airfoilPoly(W * 1.42, D * 0.92, 16);
            const levels = Math.max(8, Math.min(16, Math.round(shaftH / 1.5)));
            for (let lv = 0; lv < levels; lv++) {
                const t0 = lv / levels, t1 = (lv + 1) / levels;
                const y0 = baseY + t0 * shaftH, y1 = baseY + t1 * shaftH;
                const sc0 = Math.pow(1 - t0 * (0.38 + r.taper * 0.55), 0.72) * (1 + 0.22 * Math.sin(t0 * Math.PI));
                const sc1 = Math.pow(1 - t1 * (0.38 + r.taper * 0.55), 0.72) * (1 + 0.22 * Math.sin(t1 * Math.PI));
                const shiftX0 = -W * 0.28 * (1 - Math.cos(t0 * Math.PI * 0.5));
                const shiftX1 = -W * 0.28 * (1 - Math.cos(t1 * Math.PI * 0.5));
                const p0 = sailBase.map(([x, z]) => [x * sc0 + shiftX0, z * sc0]);
                const p1 = sailBase.map(([x, z]) => [x * sc1 + shiftX1, z * sc1]);
                const g = new CM.Geo();
                const n = p0.length;
                g.poly(p0.map(q => [q[0], y0, q[1]]), null, [0, -1, 0]);
                g.poly(p1.map(q => [q[0], y1, q[1]]), null, [0, 1, 0]);
                for (let i = 0; i < n; i++) {
                    const j = (i + 1) % n;
                    const a = [p0[i][0], y0, p0[i][1]], b = [p0[j][0], y0, p0[j][1]];
                    const cc = [p1[j][0], y1, p1[j][1]], d = [p1[i][0], y1, p1[i][1]];
                    const mx = (a[0] + b[0] + cc[0] + d[0]) * 0.25 - shiftX0;
                    const mz = (a[2] + b[2] + cc[2] + d[2]) * 0.25;
                    g.poly([a, b, cc, d], null, norm([mx, 0, mz]));
                }
                c.put('facade', g.done());
                const finP = p0.map(([x, z]) => [x * 1.05, z * 1.05]);
                c.put('trim', loftPrism(finP, y0 - 0.08, y0 + 0.08, {}));
            }
            // Sweeping sculptural exoskeleton arch ribs gripping the billowing sail!
            const spinePts = [], leadPts = [];
            for (let lv = 0; lv <= levels; lv++) {
                const t = lv / levels;
                const y = baseY + t * shaftH;
                const sc = Math.pow(1 - t * (0.38 + r.taper * 0.55), 0.72) * (1 + 0.22 * Math.sin(t * Math.PI));
                const sx = -W * 0.28 * (1 - Math.cos(t * Math.PI * 0.5));
                spinePts.push([sx + W * 0.76 * sc + 0.28, y, 0]);
                leadPts.push([sx - W * 0.72 * sc - 0.16, y, 0]);
            }
            spinePts.push([spinePts[spinePts.length - 1][0] - 0.25, H + Math.max(2.0, shaftH * 0.15), 0]);
            c.put('accent', CM.sweep(spinePts, 0.24, 10, true));
            c.put('trim', CM.sweep(leadPts, 0.16, 8, true));
            if (r.neonTrim) c.put('glow', CM.sweep(spinePts.map(p => [p[0] + 0.20, p[1], 0]), 0.06, 6, true));
            const topSc = Math.pow(1 - (0.38 + r.taper * 0.55), 0.72);
            const topX = -W * 0.28;
            roofY = H; roofW = W * 1.1 * topSc; roofD = D * 0.85 * topSc; roofCenters = [[topX, 0]];
        } else if (sil === 'cantilever') {
            // Neo-Futurist Sky-Terrace Cantilever (Jenga / stacked glass modules with transfer trusses & sky-gardens!)
            // Central structural elevator/service core running straight up
            c.box('primary', [0, baseY + shaftH * 0.5, 0], [W * 0.44, shaftH, D * 0.44], 0.04);
            let curY = baseY;
            const nBlocks = Math.max(3, Math.min(6, tiers + 1));
            for (let t = 0; t < nBlocks; t++) {
                const bh = shaftH / nBlocks;
                const sc = 1 - t * r.taper * 0.14;
                const bw = W * sc, bd = D * sc;
                const shiftX = t === 0 ? 0 : (t % 2 === 1 ? 1 : -1) * W * 0.26;
                const shiftZ = t === 0 ? 0 : (t % 3 === 0 ? 1 : -1) * D * 0.14;
                const poly = chamferRectPoly(bw, bd, 0.22);
                c.put('facade', loftPrism(poly, curY + 0.18, curY + bh, { cx: shiftX, cz: shiftZ }));
                addFloorLedges(c, H, poly, curY + 0.18, curY + bh, { cx: shiftX, cz: shiftZ, stepH: 1.5, columns: true, colSize: 0.15 }, helpers);
                // Thick cantilevered floor transfer slab + diagonal under-trusses supporting overhang!
                c.box('trim', [shiftX, curY + 0.12, shiftZ], [bw + 0.24, 0.24, bd + 0.24], 0.03);
                if (t > 0 && Math.abs(shiftX) > 0.2) {
                    const dir = Math.sign(shiftX);
                    for (const sz of [-0.36, 0.36]) {
                        c.put('accent', beamBetween([0, curY - 1.25, shiftZ + sz * bd], [shiftX + dir * bw * 0.42, curY + 0.04, shiftZ + sz * bd], 0.16, 0.16));
                    }
                }
                if (r.neonTrim) c.box('glow', [shiftX, curY + 0.02, shiftZ + bd * 0.5 + 0.14], [bw + 0.18, 0.06, 0.05], 0.01);
                // Terraced green sky-garden deck on the exposed roof of each block!
                if (r.balconies && t < nBlocks - 1) {
                    const gx = shiftX + (t % 2 === 1 ? 0.28 : -0.28) * bw;
                    c.box('foliage', [gx, curY + bh + 0.08, shiftZ], [bw * 0.36, 0.12, bd * 0.72], 0.02);
                    c.box('glass', [shiftX, curY + bh + 0.34, shiftZ + bd * 0.5 + 0.06], [bw, 0.44, 0.04], 0.005);
                }
                roofCenters = [[shiftX, shiftZ]];
                roofW = bw; roofD = bd;
                curY += bh;
            }
            roofY = curY;
        } else if (sil === 'hex') {
            // Clustered Triple-Hexagonal Bio-Arcology Modules at Staggered Heights with Sky-Corridors!
            const modR = Math.min(W, D) * 0.36;
            const spread = modR * 1.48;
            const modules = [
                { cx: 0, cz: -spread * 0.42, hFrac: 1.0, sc: 1.04 },
                { cx: -spread * 0.52, cz: spread * 0.44, hFrac: 0.78, sc: 0.90 },
                { cx: spread * 0.52, cz: spread * 0.44, hFrac: 0.62, sc: 0.84 }
            ];
            roofCenters = [];
            for (const mod of modules) {
                const mh = shaftH * mod.hFrac;
                const hPoly = regularPoly(6, modR * mod.sc, modR * mod.sc, Math.PI / 6);
                const subTiers = Math.max(1, Math.min(3, tiers));
                let cy = baseY;
                let topSc = 1;
                for (let t = 0; t < subTiers; t++) {
                    const th = mh / subTiers;
                    const sc = 1 - t * (0.14 + r.taper * 0.22);
                    const pS = hPoly.map(([x, z]) => [x * sc, z * sc]);
                    c.put('facade', loftPrism(pS, cy, cy + th, { cx: mod.cx, cz: mod.cz, taper: r.taper * 0.14 }));
                    addFloorLedges(c, H, pS, cy, cy + th, { cx: mod.cx, cz: mod.cz, taper: r.taper * 0.14, stepH: 1.75, columns: true, colSize: 0.14 }, helpers);
                    if (t < subTiers - 1) addMechanicalDeck(c, hPoly, cy + th - 0.55, cy + th, mod.cx, mod.cz, sc * (1 - r.taper * 0.14), r.neonTrim, helpers);
                    topSc = sc * (1 - r.taper * 0.14);
                    cy += th;
                }
                // Secondary hex towers get glass greenhouse dome roofs!
                if (mod.hFrac < 0.99) {
                    const dr = modR * mod.sc * topSc * 0.82;
                    const prof = [[0, 0]];
                    for (let k = 0; k <= 6; k++) { const a = (k / 6) * Math.PI * 0.5; prof.push([Math.cos(a) * dr, Math.sin(a) * dr * 0.7]); }
                    const dm = CM.revolve(prof, 6, { crease: 0.99 });
                    CM.transform(dm, p => [p[0] + mod.cx, p[1] + cy, p[2] + mod.cz]);
                    c.put('glass', dm);
                    if (r.neonTrim) c.put('glow', ringXZ(mod.cx, cy + 0.05, mod.cz, dr * 1.05, 0.045, 6, 6));
                } else {
                    roofY = cy;
                    roofW = modR * 1.9 * mod.sc * topSc;
                    roofD = modR * 1.9 * mod.sc * topSc;
                    roofCenters.push([mod.cx, mod.cz]);
                }
            }
            // Connecting glazed sky-corridors between the 3 hex modules
            for (const [mA, mB, yf] of [[modules[0], modules[1], 0.48], [modules[0], modules[2], 0.36], [modules[1], modules[2], 0.28]]) {
                const by = baseY + shaftH * yf;
                c.put('glass', beamBetween([mA.cx, by, mA.cz], [mB.cx, by, mB.cz], 0.85, 0.95));
                c.put('trim', beamBetween([mA.cx, by - 0.52, mA.cz], [mB.cx, by - 0.52, mB.cz], 0.96, 0.18));
            }
        } else if (sil === 'needle') {
            // Iconic Burj-style Tri-Lobe Y-Shaped Super-Tall Spire stepping asymmetrically upward!
            const coreR = Math.min(W, D) * 0.28;
            const wingL = Math.min(W, D) * 0.42;
            const wingW = coreR * 1.05;
            // Central hexagonal super-core rising full height
            const corePoly = regularPoly(6, coreR, coreR, 0);
            c.put('facade', loftPrism(corePoly, baseY, H, { taper: Math.max(0.32, r.taper + 0.18) }));
            addFloorLedges(c, H, corePoly, baseY, H, { taper: Math.max(0.32, r.taper + 0.18), stepH: 1.85, columns: true, colSize: 0.14 }, helpers);
            // 3 aerodynamic radial wings stepping down at staggered heights (spiral setback silhouette!)
            const wingFracs = [0.84, 0.68, 0.52];
            for (let w = 0; w < 3; w++) {
                const ang = (w / 3) * Math.PI * 2 + Math.PI / 6;
                const stepsW = Math.max(2, Math.min(4, tiers));
                for (let st = 0; st < stepsW; st++) {
                    const wf = wingFracs[w] * (1 - st * 0.20);
                    const wh = shaftH * wf;
                    const dist = coreR * 0.65 + wingL * (0.45 + (stepsW - 1 - st) * 0.18);
                    const wx = Math.cos(ang) * dist, wz = Math.sin(ang) * dist;
                    const len = wingL * (0.55 + (stepsW - 1 - st) * 0.22);
                    const wRect = chamferRectPoly(len, wingW * (1 - st * 0.14), wingW * 0.35);
                    const cs = Math.cos(ang), sn = Math.sin(ang);
                    const rotPoly = wRect.map(([x, z]) => [x * cs - z * sn, x * sn + z * cs]);
                    c.put('facade', loftPrism(rotPoly, baseY, baseY + wh, { cx: wx, cz: wz, taper: 0.18 }));
                    c.put('trim', loftPrism(rotPoly.map(([x, z]) => [x * 0.85, z * 0.85]), baseY + wh - 0.12, baseY + wh + 0.12, { cx: wx, cz: wz }));
                    if (r.neonTrim) c.put('glow', loftPrism(rotPoly.map(([x, z]) => [x * 0.88, z * 0.88]), baseY + wh + 0.04, baseY + wh + 0.10, { cx: wx, cz: wz }));
                }
            }
            const topSc = 1 - Math.max(0.32, r.taper + 0.18);
            roofY = H; roofW = coreR * 2 * topSc; roofD = coreR * 2 * topSc;
        } else {
            // Neo-Deco / Modern Hudson-Yards Stepped Tower (with chamfered corners, real floor ledges,
            // mechanical louver belts, vertical corner megacolumns & recessed sky-terraces!)
            let curY = baseY;
            for (let t = 0; t < tiers; t++) {
                const th = shaftH / tiers;
                const sc = 1 - (t / Math.max(1, tiers)) * (0.28 + r.taper * 0.45);
                const tw = W * sc, td = D * sc;
                const tierTaper = r.taper * 0.12;
                const poly = chamferRectPoly(tw, td, Math.min(tw, td) * 0.15);
                const mechH = (t < tiers - 1 && th > 3.2) ? 0.72 : 0;
                const bodyTop = curY + th - mechH;
                c.put('facade', loftPrism(poly, curY, bodyTop, { taper: tierTaper }));
                addFloorLedges(c, H, poly, curY, bodyTop, { taper: tierTaper, stepH: 1.65, columns: true, colSize: 0.17 }, helpers);
                addFins(0, 0, tw, td, curY, bodyTop, tierTaper, r.fins);
                if (mechH > 0) {
                    addMechanicalDeck(c, poly, bodyTop, curY + th, 0, 0, 1 - tierTaper, r.neonTrim, helpers);
                } else {
                    const topP = poly.map(([x, z]) => [x * (1 - tierTaper) * 1.03, z * (1 - tierTaper) * 1.03]);
                    c.put('trim', loftPrism(topP, bodyTop - 0.14, bodyTop + 0.14, {}));
                    if (r.neonTrim) {
                        const glowP = poly.map(([x, z]) => [x * (1 - tierTaper) * 1.045, z * (1 - tierTaper) * 1.045]);
                        c.put('glow', loftPrism(glowP, bodyTop - 0.03, bodyTop + 0.04, {}));
                    }
                }
                if (r.balconies && t < tiers - 1) {
                    // Terrace glass guardrails on setback ledge
                    const nextSc = 1 - ((t + 1) / Math.max(1, tiers)) * (0.28 + r.taper * 0.45);
                    if (sc - nextSc > 0.08) {
                        for (const sz of [-1, 1]) c.box('glass', [0, curY + th + 0.28, sz * (td * (1 - tierTaper) * 0.48)], [tw * (1 - tierTaper) * 0.84, 0.42, 0.04], 0.005);
                        for (const sx of [-1, 1]) c.box('glass', [sx * (tw * (1 - tierTaper) * 0.48), curY + th + 0.28, 0], [0.04, 0.42, td * (1 - tierTaper) * 0.84], 0.005);
                    }
                }
                roofW = tw * (1 - tierTaper);
                roofD = td * (1 - tierTaper);
                curY += th;
            }
            roofY = curY;
        }

        for (const [rx, rz] of roofCenters) {
            addRooftopCrown(c, r, rx, rz, roofY, roofW, roofD, H, helpers);
        }
    }

    const api = { SILHOUETTES, CROWNS, build };
    root.RRSkyscraperCraft = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
