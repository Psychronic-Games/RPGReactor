/**
 * RRStructureProp - 3D Prop Builder › Buildings & Structures:
 * High-detail customizable architectural structures and futuristic city props:
 *   Buildings:      Skyscraper (10 archetypes), Futuristic Dome, Skywalk / Overpass, Transit Kiosk
 *   Infrastructure: Water Pipes, Train Tracks (curve-following UVs), Swimming Pool
 *   Street & City:  Dumpster, Garbage Can, Streetlight, Holo-Billboard, Plaza Planter
 *
 * All dimensions are in tiles (1 unit = 1 tile), standing on y = 0, centered
 * horizontally around the origin, front facing +z.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const CM = need('RRContainerMesh', './ContainerMesh.js');
    const Paint = need('RRPropPaint', './PropPaint.js');
    const SP = need('RRStructurePaint', './StructurePaint.js');
    const Sky = need('RRSkyscraperCraft', './SkyscraperCraft.js');
    const { sub, add, scale, norm, cross } = CM.vec;

    const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
    const pick = (v, list, d) => (list.some(x => x[0] === v) ? v : d);
    const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : d);

    // ── Option Lists ────────────────────────────────────────────────────────
    const FORMS = [
        ['skyscraper', 'Skyscraper', 'buildings-towers', 'skyscraper', 'building tower highrise city futuristic cyberpunk arcology office'],
        ['dome', 'Futuristic dome', 'buildings-towers', 'dome', 'building dome geodesic biodome observatory habitat glass sphere'],
        ['skywalk', 'Skywalk / Overpass', 'buildings-towers', 'skywalk', 'bridge overpass skybridge walkway tunnel pedestrian city futuristic'],
        ['kiosk', 'Transit kiosk', 'buildings-towers', 'kiosk', 'bus stop transit shelter booth stall shop newsstand futuristic city'],
        ['pipes', 'Water pipes', 'buildings-infra', 'pipes', 'water pipe conduit plumbing coolant industrial valve manifold sewer'],
        ['tracks', 'Train tracks', 'buildings-infra', 'tracks', 'train track railway monorail maglev subway tram station transit rail'],
        ['pool', 'Swimming pool', 'buildings-infra', 'pool', 'swimming pool water resort spa rooftop plaza infinity lap'],
        ['dumpster', 'Dumpster', 'buildings-street', 'dumpster', 'dumpster skip bin trash garbage waste alley industrial city'],
        ['trashcan', 'Garbage can', 'buildings-street', 'trashcan', 'garbage can trash bin waste recycling street litter futuristic'],
        ['streetlight', 'Streetlight', 'buildings-street', 'streetlight', 'streetlight lamp post bollard lighting neon pole city road'],
        ['billboard', 'Holo-billboard', 'buildings-street', 'billboard', 'billboard hologram neon sign display screen ad cyber city'],
        ['planter', 'Plaza planter', 'buildings-street', 'planter', 'planter bench plaza urban seat garden futuristic street']
    ];
    const FORM_MAP = new Map(FORMS.map(f => [f[0], f]));

    const SILHOUETTES = Sky.SILHOUETTES;
    const CROWNS = Sky.CROWNS;
    const DOME_STYLES = [
        ['geodesic', 'Geodesic glass'],
        ['observatory', 'Observatory'],
        ['bunker', 'Armored habitat'],
        ['biodome', 'Bio-dome conservatory'],
        ['pavilion', 'Energy pavilion']
    ];
    const DOME_CORES = [
        ['none', 'Open floor'],
        ['planter', 'Bio-garden canopy'],
        ['core', 'Plasma energy core'],
        ['plaza', 'Stepped atrium dais']
    ];
    const WALK_STYLES = [
        ['tube', 'Glass sky-tube'],
        ['truss', 'Truss bridge'],
        ['cantilever', 'Cable-stayed deck'],
        ['arcade', 'Covered arcade']
    ];
    const KIOSK_STYLES = [
        ['shelter', 'Transit shelter'],
        ['newsstand', 'Holo newsstand'],
        ['foodstall', 'Street food stall'],
        ['checkpoint', 'Security booth']
    ];
    const PIPE_LAYOUTS = [
        ['straight', 'Straight run'],
        ['elbow', '90° elbow'],
        ['tee', 'T-junction'],
        ['bridge', 'Overhead arch'],
        ['riser', 'Vertical riser'],
        ['manifold', 'Manifold bank']
    ];
    const TRACK_STYLES = [
        ['maglev', 'Maglev guideway'],
        ['monorail', 'Elevated monorail'],
        ['rail', 'Heavy steel railway'],
        ['tram', 'Urban tramway']
    ];
    const TRACK_LAYOUTS = [
        ['straight', 'Straight'],
        ['curveLeft', 'Curve left'],
        ['curveRight', 'Curve right'],
        ['switch', 'Y-switch turnout'],
        ['station', 'Station platform']
    ];
    const POOL_SHAPES = [
        ['rect', 'Rectangular lap'],
        ['rounded', 'Infinity glass edge'],
        ['hex', 'Hexagonal spa'],
        ['lshape', 'L-shaped resort'],
        ['round', 'Circular plunge']
    ];
    const DUMPSTER_STYLES = [
        ['skip', 'Industrial skip'],
        ['compactor', 'Sci-fi compactor'],
        ['openBin', 'Open rubble bin'],
        ['biowaste', 'Containment bin']
    ];
    const BIN_STYLES = [
        ['smart', 'Futuristic smart bin'],
        ['cylinder', 'Urban cylinder'],
        ['dual', 'Dual recycling station'],
        ['domeTop', 'Dome-top push bin']
    ];
    const LAMP_STYLES = [
        ['arch', 'Arched cyber pole'],
        ['double', 'Double highway mast'],
        ['bollard', 'Pathway bollard'],
        ['solar', 'Solar-fin tower']
    ];
    const BOARD_STYLES = [
        ['pylon', 'City ad pylon'],
        ['rooftop', 'Rooftop truss sign'],
        ['curved', 'Curved cyber screen'],
        ['totem', 'Holo-totem pillar']
    ];
    const PLANTER_SHAPES = [
        ['square', 'Square plaza'],
        ['long', 'Linear boulevard'],
        ['hex', 'Hexagonal pod'],
        ['round', 'Circular court']
    ];

    // ── Per-Form Defaults ───────────────────────────────────────────────────
    const PRESETS = {
        skyscraper: {
            width: 5.0, depth: 5.0, height: 20, tiers: 3, taper: 0.22, twist: 0,
            silhouette: 'diagrid', crown: 'spire', fins: 4, podium: true, balconies: true,
            windowStyle: 'grid', windowDensity: 1.15, litRatio: 0.64, screenPattern: 'horizon',
            surface: 'glass', textureScale: 1.0,
            color: '#465d78', trim: '#1b222e', accent: '#2f82b8', lightColor: '#6beeff',
            neonTrim: true, wear: 0.14
        },
        dome: {
            width: 7.4, depth: 7.4, height: 4.4, baseHeight: 0.85,
            domeStyle: 'geodesic', ribs: 10, rings: 3, strutThickness: 0.11,
            entrances: 1, glassOpacity: 0.40, interiorCore: 'planter',
            surface: 'titanium', textureScale: 1.0,
            color: '#cfd8e3', trim: '#293340', accent: '#4ea8de', lightColor: '#48f0ff',
            neonTrim: true, wear: 0.12
        },
        skywalk: {
            length: 9.0, width: 2.5, height: 3.4, deckHeight: 2.6,
            walkStyle: 'tube', ribs: 6, pylons: 2, glassOpacity: 0.36,
            surface: 'titanium', textureScale: 1.0,
            color: '#c4cdd8', trim: '#252c36', accent: '#3d8bc9', lightColor: '#3ee8ff',
            neonTrim: true, wear: 0.14
        },
        kiosk: {
            width: 3.6, depth: 2.1, height: 2.9, canopyTilt: 6,
            kioskStyle: 'shelter', screenPattern: 'bars', glassOpacity: 0.38,
            surface: 'titanium', textureScale: 1.0,
            color: '#bac6d4', trim: '#232a34', accent: '#ff3b8d', lightColor: '#3ef0ff',
            neonTrim: true, wear: 0.16
        },
        pipes: {
            length: 6.0, pipeRadius: 0.28, pipeCount: 2, height: 0.65,
            pipeLayout: 'straight', flanges: 4, valves: 1, supports: true, hazardBand: true,
            surface: 'industrial', textureScale: 1.0,
            color: '#4e738c', trim: '#2c3238', accent: '#e8a825', lightColor: '#39e5ff',
            neonTrim: true, wear: 0.32
        },
        tracks: {
            length: 8.5, width: 2.5, height: 2.4, curveAngle: 45,
            trackStyle: 'maglev', trackLayout: 'straight', pylons: 2, ribs: 12, barriers: true,
            surface: 'concrete', textureScale: 1.0,
            color: '#aeb6c2', trim: '#2b323d', accent: '#3694d6', lightColor: '#42ecff',
            neonTrim: true, wear: 0.18
        },
        pool: {
            width: 7.4, depth: 5.0, basinDepth: 1.25, deckWidth: 0.80, waterLevel: 0.84,
            poolShape: 'rect', glassOpacity: 0.60, ladder: true, divingBoard: true, laneLines: true,
            surface: 'fluted', textureScale: 1.0,
            color: '#d8dde3', trim: '#1d769c', accent: '#1ecce8', lightColor: '#66f7ff',
            neonTrim: true, wear: 0.06
        },
        dumpster: {
            width: 2.1, depth: 1.38, height: 1.28, lidOpen: 14,
            dumpsterStyle: 'skip', casters: true, hazardBand: true, filled: false,
            surface: 'industrial', textureScale: 1.0,
            color: '#2e6b4f', trim: '#1f2429', accent: '#e8b322', lightColor: '#4dff88',
            neonTrim: false, wear: 0.42
        },
        trashcan: {
            width: 0.62, height: 1.08,
            binStyle: 'smart', pedestal: false, hazardBand: false,
            surface: 'titanium', textureScale: 1.0,
            color: '#627080', trim: '#212730', accent: '#2ec4b6', lightColor: '#3ef0ff',
            neonTrim: true, wear: 0.18
        },
        streetlight: {
            height: 5.0, armReach: 1.5, lampHeads: 1,
            lampStyle: 'arch',
            surface: 'titanium', textureScale: 1.0,
            color: '#5a6675', trim: '#1f262e', accent: '#3588c8', lightColor: '#9cf4ff',
            neonTrim: true, wear: 0.14
        },
        billboard: {
            width: 5.0, height: 2.8, baseHeight: 2.5,
            boardStyle: 'pylon', screenPattern: 'horizon',
            surface: 'titanium', textureScale: 1.0,
            color: '#414b59', trim: '#141923', accent: '#ff2e97', lightColor: '#00e5ff',
            neonTrim: true, wear: 0.16
        },
        planter: {
            width: 3.6, depth: 2.4, height: 0.75, tiers: 1,
            planterShape: 'square', seating: true,
            surface: 'concrete', textureScale: 1.0,
            color: '#b7c0cb', trim: '#323a44', accent: '#3d7a47', lightColor: '#58f0ff',
            neonTrim: true, wear: 0.12
        }
    };

    const BASE_DEFAULT = {
        kind: 'structure', form: 'skyscraper',
        width: 5.0, depth: 5.0, length: 8.5, height: 20, baseHeight: 0.85, deckHeight: 2.6,
        basinDepth: 1.25, deckWidth: 0.80, waterLevel: 0.84, pipeRadius: 0.28, pipeCount: 2,
        armReach: 1.5, lampHeads: 1, tiers: 3, taper: 0.22, twist: 0, fins: 4,
        ribs: 10, rings: 3, pylons: 2, flanges: 4, valves: 1, entrances: 1,
        strutThickness: 0.11, curveAngle: 45, canopyTilt: 6, lidOpen: 14,
        silhouette: 'diagrid', crown: 'spire', domeStyle: 'geodesic', interiorCore: 'planter',
        walkStyle: 'tube', kioskStyle: 'shelter', pipeLayout: 'straight',
        trackStyle: 'maglev', trackLayout: 'straight', poolShape: 'rect',
        dumpsterStyle: 'skip', binStyle: 'smart', lampStyle: 'arch',
        boardStyle: 'pylon', planterShape: 'square',
        windowStyle: 'grid', windowDensity: 1.15, litRatio: 0.64, screenPattern: 'horizon',
        podium: true, balconies: true, supports: true, barriers: true,
        ladder: true, divingBoard: true, laneLines: true, casters: true,
        filled: false, pedestal: false, seating: true, hazardBand: false, neonTrim: true,
        glassOpacity: 0.45, surface: 'titanium', textureScale: 1.0,
        color: '#6a7482', trim: '#222a34', accent: '#3d8bc9', lightColor: '#52ecff',
        wear: 0.18, seed: 101
    };

    function fromPreset(formId) {
        const form = FORM_MAP.has(formId) ? formId : 'skyscraper';
        return normalize(Object.assign({ kind: 'structure', form }, PRESETS[form]));
    }

    function normalize(input) {
        const r = input && typeof input === 'object' ? input : {};
        const form = FORM_MAP.has(r.form) ? r.form : 'skyscraper';
        const d = Object.assign({}, BASE_DEFAULT, PRESETS[form]);
        const bool = (v, def) => (typeof v === 'boolean' ? v : def);
        const wRange = form === 'trashcan' ? [0.35, 1.4] : form === 'dumpster' ? [1.2, 3.6] : form === 'skywalk' ? [1.2, 5.0] : form === 'tracks' ? [1.2, 4.5] : form === 'kiosk' ? [1.8, 6.0] : form === 'billboard' ? [1.5, 10] : form === 'planter' ? [1.2, 8.0] : [2.0, 16.0];
        const hRange = form === 'skyscraper' ? [6, 36] : form === 'dome' ? [1.2, 12] : form === 'dumpster' ? [0.9, 2.2] : form === 'trashcan' ? [0.65, 1.6] : form === 'planter' ? [0.35, 1.8] : form === 'streetlight' ? [1.0, 9.0] : form === 'billboard' ? [1.0, 6.5] : form === 'kiosk' ? [2.0, 4.5] : [0, 8.0];
        return {
            kind: 'structure',
            form,
            width: clamp(r.width, wRange[0], wRange[1], d.width),
            depth: clamp(r.depth, form === 'dumpster' ? 0.85 : 1.2, 16.0, d.depth),
            length: clamp(r.length, 2.0, 18.0, d.length),
            height: clamp(r.height, hRange[0], hRange[1], d.height),
            baseHeight: clamp(r.baseHeight, 0, 6.0, d.baseHeight),
            deckHeight: clamp(r.deckHeight, 1.6, 4.2, d.deckHeight),
            basinDepth: clamp(r.basinDepth, 0.45, 2.4, d.basinDepth),
            deckWidth: clamp(r.deckWidth, 0.25, 2.2, d.deckWidth),
            waterLevel: clamp(r.waterLevel, 0.45, 0.95, d.waterLevel),
            pipeRadius: clamp(r.pipeRadius, 0.10, 0.75, d.pipeRadius),
            pipeCount: Math.round(clamp(r.pipeCount, 1, 4, d.pipeCount)),
            armReach: clamp(r.armReach, 0.35, 3.2, d.armReach),
            lampHeads: Math.round(clamp(r.lampHeads, 1, 4, d.lampHeads)),
            tiers: Math.round(clamp(r.tiers, 1, form === 'planter' ? 3 : 5, d.tiers)),
            taper: clamp(r.taper, 0, 0.65, d.taper),
            twist: Math.round(clamp(r.twist, 0, 90, d.twist)),
            fins: Math.round(clamp(r.fins, 0, 8, d.fins)),
            ribs: Math.round(clamp(r.ribs, 2, 20, d.ribs)),
            rings: Math.round(clamp(r.rings, 1, 6, d.rings)),
            pylons: Math.round(clamp(r.pylons, 0, 5, d.pylons)),
            flanges: Math.round(clamp(r.flanges, 0, 8, d.flanges)),
            valves: Math.round(clamp(r.valves, 0, 3, d.valves)),
            entrances: Math.round(clamp(r.entrances, 0, 4, d.entrances)),
            strutThickness: clamp(r.strutThickness, 0.04, 0.28, d.strutThickness),
            curveAngle: Math.round(clamp(r.curveAngle, 15, 90, d.curveAngle)),
            canopyTilt: Math.round(clamp(r.canopyTilt, -15, 20, d.canopyTilt)),
            lidOpen: Math.round(clamp(r.lidOpen, 0, 85, d.lidOpen)),
            silhouette: pick(r.silhouette, SILHOUETTES, d.silhouette),
            crown: pick(r.crown, CROWNS, d.crown),
            domeStyle: pick(r.domeStyle, DOME_STYLES, d.domeStyle),
            interiorCore: pick(r.interiorCore, DOME_CORES, d.interiorCore),
            walkStyle: pick(r.walkStyle, WALK_STYLES, d.walkStyle),
            kioskStyle: pick(r.kioskStyle, KIOSK_STYLES, d.kioskStyle),
            pipeLayout: pick(r.pipeLayout, PIPE_LAYOUTS, d.pipeLayout),
            trackStyle: pick(r.trackStyle, TRACK_STYLES, d.trackStyle),
            trackLayout: pick(r.trackLayout, TRACK_LAYOUTS, d.trackLayout),
            poolShape: pick(r.poolShape, POOL_SHAPES, d.poolShape),
            dumpsterStyle: pick(r.dumpsterStyle, DUMPSTER_STYLES, d.dumpsterStyle),
            binStyle: pick(r.binStyle, BIN_STYLES, d.binStyle),
            lampStyle: pick(r.lampStyle, LAMP_STYLES, d.lampStyle),
            boardStyle: pick(r.boardStyle, BOARD_STYLES, d.boardStyle),
            planterShape: pick(r.planterShape, PLANTER_SHAPES, d.planterShape),
            windowStyle: pick(r.windowStyle, SP.WINDOW_STYLES, d.windowStyle),
            windowDensity: clamp(r.windowDensity, 0.4, 2.2, d.windowDensity),
            litRatio: clamp(r.litRatio, 0, 1, d.litRatio),
            screenPattern: pick(r.screenPattern, SP.SCREEN_PATTERNS, d.screenPattern),
            podium: bool(r.podium, d.podium),
            balconies: bool(r.balconies, d.balconies),
            supports: bool(r.supports, d.supports),
            barriers: bool(r.barriers, d.barriers),
            ladder: bool(r.ladder, d.ladder),
            divingBoard: bool(r.divingBoard, d.divingBoard),
            laneLines: bool(r.laneLines, d.laneLines),
            casters: bool(r.casters, d.casters),
            filled: bool(r.filled, d.filled),
            pedestal: bool(r.pedestal, d.pedestal),
            seating: bool(r.seating, d.seating),
            hazardBand: bool(r.hazardBand, d.hazardBand),
            neonTrim: bool(r.neonTrim, d.neonTrim),
            glassOpacity: clamp(r.glassOpacity, 0.18, 0.96, d.glassOpacity),
            surface: pick(r.surface, SP.SURFACE_STYLES, d.surface),
            textureScale: clamp(r.textureScale, 0.4, 2.5, d.textureScale),
            color: hex(r.color, d.color),
            trim: hex(r.trim, d.trim),
            accent: hex(r.accent, d.accent),
            lightColor: hex(r.lightColor, d.lightColor),
            wear: clamp(r.wear, 0, 1, d.wear),
            seed: Math.max(1, Math.round(clamp(r.seed, 1, 999999, d.seed)))
        };
    }

    // ── Geometry Helpers ────────────────────────────────────────────────────
    /** Closed extruded vertical prism with optional top taper & twist (guaranteed outward normals). */
    function loftPrism(poly, y0, y1, opts) {
        const o = opts || {};
        const steps = Math.max(1, o.steps | 0 || 1);
        const taper = o.taper || 0;
        const twistRad = (o.twistDeg || 0) * Math.PI / 180;
        const cx = o.cx || 0, cz = o.cz || 0;
        const n = poly.length;
        const rings = [];
        for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const sc = 1 - taper * t;
            const ang = twistRad * t;
            const c = Math.cos(ang), sn = Math.sin(ang);
            const y = y0 + (y1 - y0) * t;
            rings.push(poly.map(([px, pz]) => {
                const x = px * sc, z = pz * sc;
                return [cx + x * c - z * sn, y, cz + x * sn + z * c];
            }));
        }
        const g = new CM.Geo();
        g.poly(rings[0], rings[0].map(p => [p[0], p[2]]), [0, -1, 0]);
        g.poly(rings[steps], rings[steps].map(p => [p[0], p[2]]), [0, 1, 0]);
        let perim = 0;
        const edgeU = [0];
        for (let i = 0; i < n; i++) {
            const a = poly[i], b = poly[(i + 1) % n];
            perim += Math.hypot(b[0] - a[0], b[1] - a[1]);
            edgeU.push(perim);
        }
        for (let s = 0; s < steps; s++) {
            const r0 = rings[s], r1 = rings[s + 1];
            const v0 = r0[0][1], v1 = r1[0][1];
            for (let i = 0; i < n; i++) {
                const j = (i + 1) % n;
                const a = r0[i], b = r0[j], c = r1[j], d = r1[i];
                const midX = (a[0] + b[0] + c[0] + d[0]) * 0.25 - cx;
                const midZ = (a[2] + b[2] + c[2] + d[2]) * 0.25 - cz;
                g.poly([a, b, c, d], [[edgeU[i], v0], [edgeU[i + 1], v0], [edgeU[i + 1], v1], [edgeU[i], v1]], norm([midX, 0, midZ]));
            }
        }
        return g.done();
    }

    /** Closed box placed along a 3D segment from `a` to `b` with cross-section (w, h). */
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

    /** Closed torus/ring lying in XZ plane at height `y`, major radius `R`, tube radius `r`. */
    function ringXZ(cx, y, cz, R, r, segs, tubeSegs) {
        const n = Math.max(8, segs | 0), pts = [];
        for (let i = 0; i <= n; i++) {
            const a = (i / n) * Math.PI * 2;
            pts.push([cx + Math.cos(a) * R, y, cz + Math.sin(a) * R]);
        }
        return CM.sweep(pts, r, tubeSegs || 8, false);
    }

    /**
     * Closed custom 2D cross-section `profile` (`[[lat, up], ...]`, CCW) swept along path `pts`.
     * Produces genuine curve-following UVs: u = arc length * uScale, v = lateral fraction 0..1 across width!
     */
    function sweepProfile(pts, profile, opts) {
        const n = pts.length, m = profile.length;
        if (n < 2 || m < 3) return null;
        const o = opts || {};
        const uScale = o.uScale ?? 0.35;
        const up0 = o.upHint || [0, 1, 0];
        let minLat = Infinity, maxLat = -Infinity;
        for (const [lat] of profile) { if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat; }
        const latSpan = Math.max(1e-4, maxLat - minLat);

        const rings = [];
        const dists = [0];
        for (let i = 0; i < n; i++) {
            if (i > 0) dists.push(dists[i - 1] + Math.hypot(...sub(pts[i], pts[i - 1])));
            const prev = i > 0 ? norm(sub(pts[i], pts[i - 1])) : null;
            const next = i + 1 < n ? norm(sub(pts[i + 1], pts[i])) : null;
            const t = prev && next ? norm(add(prev, next)) : (next || prev);
            const right = norm(cross(t, up0));
            const u = norm(cross(right, t));
            const p = pts[i];
            rings.push({
                t, right, u,
                c: profile.map(([lat, up]) => add(add(p, scale(right, lat)), scale(u, up)))
            });
        }

        // Compute outward 2D edge normals in (right, u) plane assuming CCW profile
        let area2 = 0;
        for (let k = 0; k < m; k++) {
            const a = profile[k], b = profile[(k + 1) % m];
            area2 += a[0] * b[1] - b[0] * a[1];
        }
        const signOut = area2 >= 0 ? 1 : -1;

        const g = new CM.Geo();
        // End caps
        g.poly(rings[0].c, profile.map(([lat, up]) => [(lat - minLat) / latSpan, up * uScale]), scale(rings[0].t, -1));
        g.poly(rings[n - 1].c, profile.map(([lat, up]) => [(lat - minLat) / latSpan, up * uScale]), rings[n - 1].t);

        for (let i = 0; i + 1 < n; i++) {
            const rA = rings[i], rB = rings[i + 1];
            const u0 = dists[i] * uScale, u1 = dists[i + 1] * uScale;
            for (let k = 0; k < m; k++) {
                const k1 = (k + 1) % m;
                const pa = profile[k], pb = profile[k1];
                const el = pb[0] - pa[0], eu = pb[1] - pa[1];
                const outLat = signOut * eu, outUp = -signOut * el;
                const fn = norm(add(scale(rA.right, outLat), scale(rA.u, outUp)));
                const v0 = (pa[0] - minLat) / latSpan;
                const v1 = (pb[0] - minLat) / latSpan;
                // If face is mostly vertical, map v using vertical height so side walls don't stretch
                const vA = Math.abs(el) > Math.abs(eu) * 0.4 ? v0 : pa[1] * uScale;
                const vB = Math.abs(el) > Math.abs(eu) * 0.4 ? v1 : pb[1] * uScale;
                g.poly([rA.c[k], rA.c[k1], rB.c[k1], rB.c[k]], [[u0, vA], [u0, vB], [u1, vB], [u1, vA]], fn);
            }
        }
        return g.done();
    }

    /** Convenience wrapper for rectangular swept beam with curve-following UVs. */
    function sweepRect(pts, width, height, uScale) {
        const hw = width * 0.5, hh = height * 0.5;
        return sweepProfile(pts, [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]], { uScale: uScale ?? 0.35 });
    }

    /** Assign world-space planar UVs scaled by `uvScale` (tiles per texture repeat). */
    function applyWorldUv(mesh, uvScale) {
        const P = mesh.positions, N = mesh.normals, T = mesh.uvs;
        const s = uvScale || 0.5;
        for (let i = 0; i < P.length / 3; i++) {
            const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
            const ax = Math.abs(N[i * 3]), ay = Math.abs(N[i * 3 + 1]), az = Math.abs(N[i * 3 + 2]);
            let u, v;
            if (ay >= ax && ay >= az) { u = x * s; v = z * s; }
            else if (ax >= az) { u = z * s; v = y * s; }
            else { u = x * s; v = y * s; }
            T[i * 2] = u; T[i * 2 + 1] = v;
        }
        return mesh;
    }

    function makeCollector() {
        const map = new Map();
        const put = (role, mesh) => {
            if (!mesh || !mesh.index || !mesh.index.length) return;
            if (!map.has(role)) map.set(role, []);
            map.get(role).push(mesh);
        };
        const box = (role, center, size, bevel) => put(role, CM.chamferBox(center, size, bevel ?? Math.min(...size) * 0.08));
        const rbox = (role, center, size, rad) => put(role, CM.roundedBox(center, size, rad ?? Math.min(...size) * 0.14, 3));
        const cyl = (role, cx, y0, cz, r0, r1, h, segs) => {
            const m = CM.revolve([[0, 0], [r0, 0], [r1, h], [0, h]], segs || 16);
            CM.transform(m, p => [p[0] + cx, p[1] + y0, p[2] + cz]);
            put(role, m);
        };
        return { map, put, box, rbox, cyl };
    }

    const HELPERS = { loftPrism, beamBetween, ringXZ, sweepProfile, sweepRect };

    // ── 1. SKYSCRAPER (delegated to RRSkyscraperCraft) ──────────────────────
    function buildSkyscraper(r, c) {
        Sky.build(r, c, HELPERS);
    }

    // ── 2. FUTURISTIC DOME (upgraded with hub nodes, buttress ribs & portholes)
    function buildDome(r, c) {
        const R = r.width * 0.5, H = r.height, baseH = r.baseHeight;
        const ribs = Math.max(4, Math.min(16, r.ribs));
        const rings = Math.max(1, r.rings);
        const st = r.strutThickness;
        const style = r.domeStyle;
        const segs = style === 'geodesic' ? ribs : Math.max(16, ribs * 2);

        // Stepped foundation plinth + recessed viewing portholes + gripping exterior buttress fins!
        if (baseH > 0.05) {
            c.cyl('trim', 0, 0, 0, R + 0.36, R + 0.28, Math.min(0.18, baseH * 0.3), segs);
            c.cyl('primary', 0, 0, 0, R + 0.24, R + 0.08, baseH, segs);
            c.put('trim', ringXZ(0, baseH, 0, R + 0.14, 0.11, segs, 8));
            if (r.neonTrim) c.put('glow', ringXZ(0, baseH * 0.48, 0, R + 0.20, 0.045, segs, 6));
            // Exterior structural buttress anchors & portholes around plinth
            for (let i = 0; i < ribs; i++) {
                const a = (i / ribs) * Math.PI * 2;
                const bx0 = Math.cos(a) * (R + 0.42), bz0 = Math.sin(a) * (R + 0.42);
                const bx1 = Math.cos(a) * (R + 0.04), bz1 = Math.sin(a) * (R + 0.04);
                c.put('accent', beamBetween([bx0, 0.08, bz0], [bx1, baseH + 0.18, bz1], st * 1.4, st * 1.8));
                if (baseH >= 0.6 && i % 2 === 0) {
                    const am = a + Math.PI / ribs;
                    const px = Math.cos(am) * (R + 0.18), pz = Math.sin(am) * (R + 0.18);
                    const F = CM.frame([px, baseH * 0.55, pz], [-Math.sin(am), 0, Math.cos(am)], [0, 1, 0]);
                    c.put('trim', CM.revolveOn(F, 0, 0, [[0.14, 0], [0.22, 0], [0.22, 0.06], [0.14, 0.06]], 12, 0.5));
                    c.put('glass', CM.revolveOn(F, 0, 0, [[0, 0], [0.14, 0], [0.14, 0.04], [0, 0.04]], 12, 0.5));
                }
            }
        }

        // Main dome shell
        const latSteps = style === 'geodesic' ? Math.max(3, rings + 1) : 12;
        const shellRole = (style === 'bunker' || style === 'observatory') ? 'primary' : 'glass';
        const prof = [];
        const wall = Math.min(0.14, R * 0.06);
        const topStop = style === 'pavilion' ? 0.78 : 1.0;
        for (let k = 0; k <= latSteps; k++) {
            const a = (k / latSteps) * Math.PI * 0.5 * topStop;
            prof.push([Math.max(0, Math.cos(a) * R), Math.sin(a) * H]);
        }
        if (style === 'pavilion') {
            for (let k = latSteps; k >= 0; k--) {
                const a = (k / latSteps) * Math.PI * 0.5 * topStop;
                prof.push([Math.max(0.05, Math.cos(a) * (R - wall)), Math.max(0, Math.sin(a) * (H - wall))]);
            }
            prof.push([R, 0]);
        } else {
            prof.push([0, 0]);
        }
        const shell = CM.revolve(prof, segs, { crease: style === 'geodesic' ? 0.99 : 0.45 });
        CM.transform(shell, p => [p[0], p[1] + baseH, p[2]]);
        c.put(shellRole, shell);

        // Meridian structural ribs
        for (let i = 0; i < ribs; i++) {
            const a = (i / ribs) * Math.PI * 2;
            const pts = [];
            for (let k = 0; k <= latSteps; k++) {
                const el = (k / latSteps) * Math.PI * 0.5 * topStop;
                const rr = Math.cos(el) * (R + st * 0.35);
                pts.push([Math.cos(a) * rr, baseH + Math.sin(el) * (H + st * 0.35), Math.sin(a) * rr]);
            }
            c.put('trim', CM.sweep(pts, st * 0.56, 6, true));
        }

        // Latitude rings + geodesic diagonal triangulation + 3D hub connector nodes!
        for (let j = 1; j <= rings; j++) {
            const el = (j / (rings + 1)) * Math.PI * 0.5 * topStop;
            const rr = Math.cos(el) * (R + st * 0.32);
            const ry = baseH + Math.sin(el) * (H + st * 0.32);
            c.put('trim', ringXZ(0, ry, 0, rr, st * 0.50, segs, 6));
            // 3D geodesic hub nodes at every rib-ring intersection
            for (let i = 0; i < ribs; i++) {
                const a = (i / ribs) * Math.PI * 2;
                c.box('accent', [Math.cos(a) * rr, ry, Math.sin(a) * rr], [st * 1.45, st * 1.45, st * 1.45], st * 0.35);
            }
            if (style === 'geodesic') {
                const elPrev = ((j - 1) / (rings + 1)) * Math.PI * 0.5 * topStop;
                const rr0 = Math.cos(elPrev) * (R + st * 0.25);
                const ry0 = baseH + Math.sin(elPrev) * (H + st * 0.25);
                for (let i = 0; i < ribs; i++) {
                    const a0 = (i / ribs) * Math.PI * 2, a1 = ((i + 1) / ribs) * Math.PI * 2;
                    c.put('trim', beamBetween([Math.cos(a0) * rr0, ry0, Math.sin(a0) * rr0], [Math.cos(a1) * rr, ry, Math.sin(a1) * rr], st * 0.52, st * 0.52));
                }
            }
        }

        // Apex structure
        if (style === 'observatory') {
            const slitPts = [];
            for (let k = 0; k <= 8; k++) {
                const el = (k / 8) * Math.PI * 0.5;
                slitPts.push([0, baseH + Math.sin(el) * (H + 0.14), Math.cos(el) * (R + 0.14)]);
            }
            for (const s of [-0.30, 0.30]) c.put('accent', CM.sweep(slitPts.map(p => [p[0] + s, p[1], p[2]]), 0.085, 6, true));
            c.put('trim', beamBetween([0, baseH + H * 0.45, R * 0.28], [0, baseH + H * 0.84, R * 1.15], 0.50, 0.50));
            c.put('chrome', beamBetween([0, baseH + H * 0.78, R * 0.96], [0, baseH + H * 0.88, R * 1.24], 0.38, 0.38));
            if (r.neonTrim) c.put('glow', ringXZ(0, baseH + H * 0.96, 0, R * 0.22, 0.05, 16, 6));
        } else if (style === 'pavilion') {
            const ocR = Math.cos(Math.PI * 0.5 * topStop) * R;
            const ocY = baseH + Math.sin(Math.PI * 0.5 * topStop) * H;
            c.put('accent', ringXZ(0, ocY, 0, ocR, st * 0.95, segs, 8));
            if (r.neonTrim) c.put('glow', ringXZ(0, ocY - 0.04, 0, ocR * 0.9, 0.065, segs, 6));
        } else {
            c.cyl('trim', 0, baseH + H - 0.06, 0, R * 0.19, R * 0.14, 0.30, 16);
            c.cyl('accent', 0, baseH + H + 0.24, 0, R * 0.08, 0.03, 0.65, 12);
            if (r.neonTrim) c.put('glow', ringXZ(0, baseH + H + 0.12, 0, R * 0.18, 0.05, 16, 6));
        }

        // Interior floor & rich centerpiece
        c.cyl('trim', 0, 0.02, 0, R * 0.96, R * 0.96, Math.max(0.08, baseH * 0.85), segs);
        const floorY = Math.max(0.10, baseH * 0.87);
        if (r.interiorCore === 'planter') {
            c.cyl('primary', 0, floorY, 0, R * 0.58, R * 0.54, 0.38, 16);
            c.cyl('foliage', 0, floorY + 0.38, 0, R * 0.50, R * 0.50, 0.10, 16);
            // Sculpted central canopy tree + surrounding shrubs inside the bio-dome!
            const trH = Math.min(H * 0.52, 2.2);
            c.cyl('trim', 0, floorY + 0.44, 0, R * 0.07, R * 0.04, trH * 0.55, 10);
            const crown = CM.revolve([[0, 0], [R * 0.30, trH * 0.16], [R * 0.34, trH * 0.40], [R * 0.18, trH * 0.58], [0, trH * 0.66]], 14);
            CM.transform(crown, p => [p[0], p[1] + floorY + 0.44 + trH * 0.38, p[2]]);
            c.put('foliage', crown);
            if (r.neonTrim) c.put('glow', ringXZ(0, floorY + 0.38, 0, R * 0.56, 0.04, 18, 6));
        } else if (r.interiorCore === 'core') {
            const coreH = Math.min(H * 0.68, 2.8);
            c.cyl('trim', 0, floorY, 0, R * 0.32, R * 0.24, 0.48, 14);
            c.cyl('glow', 0, floorY + 0.48, 0, R * 0.14, R * 0.14, coreH, 14);
            for (const f of [0.28, 0.56, 0.82]) {
                c.put('accent', ringXZ(0, floorY + 0.48 + coreH * f, 0, R * 0.30, 0.065, 18, 6));
            }
        } else if (r.interiorCore === 'plaza') {
            c.cyl('primary', 0, floorY, 0, R * 0.66, R * 0.62, 0.22, 16);
            c.cyl('accent', 0, floorY + 0.22, 0, R * 0.42, R * 0.38, 0.22, 16);
            c.cyl('glow', 0, floorY + 0.44, 0, R * 0.18, R * 0.18, 0.12, 14);
        }

        // Stepped Beveled Airlock Entrances (0..4)
        const entH = Math.min(baseH + H * 0.44, 2.4);
        const entW = Math.min(R * 0.58, 2.3);
        const entLen = Math.min(R * 0.48, 1.9);
        for (let e = 0; e < r.entrances; e++) {
            const ang = (e / Math.max(1, r.entrances)) * Math.PI * 2;
            const rot = CM.yaw(ang);
            const parts = [
                ['primary', CM.chamferBox([0, entH * 0.5, R + entLen * 0.38], [entW, entH, entLen], 0.10)],
                ['trim', CM.chamferBox([0, entH + 0.09, R + entLen * 0.42], [entW + 0.26, 0.18, entLen + 0.16], 0.04)],
                ['trim', CM.chamferBox([0, entH * 0.5, R + entLen * 0.86], [entW * 0.84, entH * 0.86, 0.16], 0.04)],
                ['glass', CM.chamferBox([0, entH * 0.45, R + entLen * 0.94], [entW * 0.64, entH * 0.72, 0.06], 0.01)],
                ['trim', CM.chamferBox([0, entH * 0.45, R + entLen * 0.96], [0.06, entH * 0.72, 0.08], 0.01)]
            ];
            if (r.neonTrim) parts.push(['glow', CM.chamferBox([0, entH - 0.04, R + entLen * 0.96], [entW * 0.82, 0.07, 0.06], 0.01)]);
            for (const [role, m] of parts) { CM.transform(m, rot.point, rot.normal); c.put(role, m); }
        }
    }

    // ── 3. SKYWALK / OVERPASS (upgraded with box-girder spine & cable stays) ─
    function buildSkywalk(r, c) {
        const L = r.length, W = r.width, elev = r.height, H = r.deckHeight;
        const style = r.walkStyle;
        const ribs = Math.max(2, Math.min(14, r.ribs));
        const deckT = 0.28;

        // Deck slab + structural box-girder belly spine
        c.box('primary', [0, elev, 0], [L, deckT, W], 0.04);
        c.box('trim', [0, elev - deckT * 0.78, 0], [L * 0.96, 0.26, W * 0.52], 0.04);
        for (const s of [-1, 1]) {
            c.box('trim', [0, elev + 0.06, s * (W * 0.5 + 0.06)], [L + 0.1, deckT + 0.18, 0.14], 0.02);
            if (r.neonTrim) c.box('glow', [0, elev - 0.08, s * (W * 0.5 + 0.12)], [L, 0.06, 0.05], 0.01);
        }

        // End portal frames
        for (const sx of [-1, 1]) {
            const x = sx * (L * 0.5 - 0.12);
            for (const sz of [-1, 1]) c.box('trim', [x, elev + H * 0.5, sz * (W * 0.5 - 0.04)], [0.24, H, 0.22], 0.03);
            if (style !== 'cantilever') c.box('trim', [x, elev + H + 0.08, 0], [0.28, 0.22, W + 0.18], 0.03);
        }

        if (style === 'tube') {
            const archPts = (xPos, radW, radH) => {
                const pts = [];
                for (let k = 0; k <= 12; k++) {
                    const a = (k / 12) * Math.PI;
                    pts.push([xPos, elev + deckT * 0.4 + Math.sin(a) * radH, -Math.cos(a) * radW]);
                }
                return pts;
            };
            for (let i = 0; i <= ribs; i++) {
                const x = -L * 0.5 + (i / ribs) * L;
                c.put('accent', CM.sweep(archPts(x, W * 0.53, H), 0.08, 8, true));
            }
            const g = new CM.Geo();
            const segs = 12;
            for (let k = 0; k < segs; k++) {
                const a0 = (k / segs) * Math.PI, a1 = ((k + 1) / segs) * Math.PI;
                const y0 = elev + deckT * 0.4 + Math.sin(a0) * (H - 0.04), z0 = -Math.cos(a0) * (W * 0.49);
                const y1 = elev + deckT * 0.4 + Math.sin(a1) * (H - 0.04), z1 = -Math.cos(a1) * (W * 0.49);
                const am = (a0 + a1) * 0.5;
                g.poly([[-L * 0.5, y0, z0], [L * 0.5, y0, z0], [L * 0.5, y1, z1], [-L * 0.5, y1, z1]], [[0, k / segs], [L, k / segs], [L, (k + 1) / segs], [0, (k + 1) / segs]], [0, Math.sin(am), -Math.cos(am)]);
            }
            c.put('glassSheet', g.done());
            c.box('trim', [0, elev + deckT * 0.4 + H + 0.04, 0], [L, 0.15, 0.24], 0.02);
            if (r.neonTrim) c.box('glow', [0, elev + deckT * 0.4 + H - 0.06, 0], [L * 0.94, 0.05, 0.12], 0.01);
        } else if (style === 'truss') {
            const step = L / ribs;
            for (const sz of [-1, 1]) {
                const z = sz * (W * 0.5);
                c.box('trim', [0, elev + H, z], [L, 0.16, 0.16], 0.02);
                for (let i = 0; i <= ribs; i++) {
                    const x = -L * 0.5 + i * step;
                    c.box('accent', [x, elev + H * 0.5, z], [0.12, H, 0.12], 0.02);
                    if (i < ribs) {
                        const xNext = x + step;
                        const a = [x, i % 2 === 0 ? elev + 0.1 : elev + H - 0.1, z];
                        const b = [xNext, i % 2 === 0 ? elev + H - 0.1 : elev + 0.1, z];
                        c.put('accent', beamBetween(a, b, 0.09, 0.09));
                    }
                }
                c.box('glass', [0, elev + H * 0.46, z], [L - 0.2, H * 0.72, 0.04], 0.005);
            }
            for (let i = 0; i <= ribs; i++) c.box('trim', [-L * 0.5 + i * step, elev + H, 0], [0.12, 0.12, W], 0.02);
        } else if (style === 'cantilever') {
            // Cable-stayed futuristic pedestrian bridge with dramatic leaning mast & tension cables!
            for (const sz of [-1, 1]) {
                const z = sz * (W * 0.5 - 0.04);
                c.box('glass', [0, elev + 0.65, z], [L, 0.92, 0.05], 0.01);
                c.box('trim', [0, elev + 1.14, z], [L + 0.06, 0.08, 0.10], 0.02);
                for (let i = 0; i <= ribs; i++) c.box('accent', [-L * 0.5 + (i / ribs) * L, elev + 0.62, sz * (W * 0.5 + 0.02)], [0.10, 1.05, 0.12], 0.02);
            }
            const mastTop = [0, elev + H * 1.85, -W * 0.78];
            c.put('accent', beamBetween([-0.25, elev - 0.1, -W * 0.52], mastTop, 0.24, 0.26));
            c.put('accent', beamBetween([0.25, elev - 0.1, -W * 0.52], mastTop, 0.24, 0.26));
            for (let i = 1; i < ribs; i++) {
                const x = -L * 0.46 + (i / ribs) * L * 0.92;
                c.put('chrome', beamBetween(mastTop, [x, elev + 0.12, W * 0.48], 0.035, 0.035));
                c.put('chrome', beamBetween(mastTop, [x, elev + 0.12, -W * 0.48], 0.035, 0.035));
            }
        } else { // arcade
            c.box('primary', [0, elev + H, 0], [L + 0.2, 0.24, W + 0.5], 0.04);
            for (let i = 0; i <= ribs; i++) {
                const x = -L * 0.5 + (i / ribs) * L;
                for (const sz of [-1, 1]) c.box('accent', [x, elev + H * 0.5, sz * (W * 0.5 - 0.06)], [0.16, H, 0.18], 0.02);
            }
            for (const sz of [-1, 1]) c.box('glass', [0, elev + 0.65, sz * (W * 0.5 - 0.06)], [L - 0.1, 0.96, 0.05], 0.01);
            if (r.neonTrim) c.box('glow', [0, elev + H - 0.13, 0], [L * 0.92, 0.06, 0.18], 0.01);
        }

        // Sculpted Y-branch support pylons when elevated
        if (elev > 0.4 && r.pylons > 0) {
            for (let p = 0; p < r.pylons; p++) {
                const frac = r.pylons === 1 ? 0 : (p / (r.pylons - 1) - 0.5) * 0.72;
                const px = frac * L;
                const splitY = elev * 0.55;
                c.box('trim', [px, 0.18, 0], [0.92, 0.36, W * 0.65], 0.05);
                c.box('primary', [px, splitY * 0.5, 0], [0.56, splitY, 0.56], 0.06);
                for (const sz of [-1, 1]) {
                    c.put('primary', beamBetween([px, splitY - 0.1, 0], [px, elev - 0.18, sz * W * 0.36], 0.36, 0.36));
                }
                c.box('trim', [px, elev - 0.20, 0], [0.80, 0.22, W * 0.92], 0.04);
            }
        }
    }

    // ── 4. TRANSIT KIOSK / SHELTER ──────────────────────────────────────────
    function buildKiosk(r, c) {
        const W = r.width, D = r.depth, H = r.height;
        const style = r.kioskStyle;
        const tiltRad = r.canopyTilt * Math.PI / 180;

        c.box('trim', [0, 0.07, 0], [W + 0.34, 0.14, D + 0.34], 0.03);

        // Angled ribbed futuristic roof canopy
        const pt = CM.pitch(tiltRad, [0, 0, 0]);
        const liftTilt = m => { CM.transform(m, p => { const q = pt.point(p); return [q[0], q[1] + H, q[2]]; }, pt.normal); return m; };
        c.put('primary', liftTilt(CM.chamferBox([0, 0, 0], [W + 0.58, 0.18, D + 0.68], 0.04)));
        for (let i = 0; i < 4; i++) {
            const rx = (i / 3 - 0.5) * (W + 0.2);
            c.put('trim', liftTilt(CM.chamferBox([rx, -0.09, 0], [0.09, 0.12, D + 0.58], 0.02)));
        }
        if (r.neonTrim) c.put('glow', liftTilt(CM.chamferBox([0, 0, (D + 0.68) * 0.5], [W + 0.48, 0.07, 0.07], 0.01)));

        if (style === 'shelter') {
            c.box('trim', [0, H * 0.5, -D * 0.42], [W, H - 0.16, 0.12], 0.02);
            c.box('glass', [0, H * 0.52, -D * 0.37], [W * 0.86, H * 0.74, 0.05], 0.01);
            for (const sx of [-1, 1]) c.box('accent', [sx * (W * 0.46), H * 0.5, -D * 0.42], [0.16, H, 0.18], 0.02);
            // Illuminated transit schedule totem on right wing
            c.box('trim', [W * 0.48, H * 0.48, 0.05], [0.18, H * 0.86, D * 0.78], 0.02);
            c.box('screen', [W * 0.48 + 0.10, H * 0.50, 0.05], [0.02, H * 0.68, D * 0.64], 0.004);
            // Slatted cantilevered bench with armrests
            for (let s = 0; s < 4; s++) {
                c.box('accent', [-W * 0.06, 0.52, -D * 0.26 + s * 0.10], [W * 0.66, 0.045, 0.075], 0.01);
            }
            for (const sx of [-0.36, 0.24]) c.box('chrome', [sx * W, 0.62, -D * 0.12], [0.05, 0.22, 0.38], 0.01);
            for (const sx of [-0.28, 0.16]) c.box('trim', [sx * W, 0.28, -D * 0.22], [0.10, 0.44, 0.28], 0.02);
        } else if (style === 'newsstand' || style === 'foodstall') {
            const ch = 0.98;
            c.box('primary', [0, ch * 0.5 + 0.12, 0], [W * 0.92, ch, D * 0.84], 0.05);
            c.box('trim', [0, ch + 0.16, 0.08], [W * 0.98, 0.09, D * 0.96], 0.02);
            for (const sx of [-1, 1]) for (const sz of [-1, 1]) c.box('trim', [sx * W * 0.43, H * 0.5, sz * D * 0.39], [0.14, H - 0.1, 0.14], 0.02);
            c.box('primary', [0, H * 0.56, -D * 0.40], [W * 0.88, H * 0.82, 0.10], 0.02);
            c.box('screen', [0, H * 0.64, -D * 0.34], [W * 0.72, H * 0.36, 0.04], 0.005);
            c.box('trim', [0, H - 0.36, D * 0.44], [W * 0.94, 0.42, 0.12], 0.02);
            c.box('screen', [0, H - 0.36, D * 0.51], [W * 0.84, 0.30, 0.02], 0.004);
            if (style === 'foodstall') {
                const stools = Math.max(2, Math.min(5, Math.floor(W / 0.85)));
                for (let k = 0; k < stools; k++) {
                    const sx = (k / Math.max(1, stools - 1) - 0.5) * (W * 0.72);
                    c.cyl('trim', sx, 0.12, D * 0.66, 0.16, 0.06, 0.56, 12);
                    c.cyl('accent', sx, 0.68, D * 0.66, 0.20, 0.20, 0.08, 14);
                }
            }
        } else { // checkpoint
            c.box('primary', [0, 0.58, 0], [W * 0.78, 1.0, D * 0.82], 0.06);
            c.box('glass', [0, 1.56, 0], [W * 0.74, 1.0, D * 0.78], 0.03);
            for (const sx of [-1, 1]) for (const sz of [-1, 1]) c.box('trim', [sx * W * 0.38, H * 0.5, sz * D * 0.40], [0.16, H - 0.1, 0.16], 0.02);
            c.box('accent', [W * 0.58, 0.55, 0], [0.42, 0.95, 0.42], 0.04);
            c.box('hazard', [W * 0.58 + 1.15, 0.86, 0], [2.2, 0.10, 0.08], 0.01);
            c.box('screen', [0, 1.56, D * 0.41], [W * 0.46, 0.36, 0.03], 0.005);
        }
    }

    // ── 5. WATER PIPES (path-following UVs + 3D flange bolts + gauges + sight-glass)
    function buildPipes(r, c) {
        const L = r.length, rad = r.pipeRadius, count = r.pipeCount, elev = r.height;
        const layout = r.pipeLayout;
        const spacing = rad * 2.55;
        const baseY = elev + rad + (r.supports ? 0.18 : 0.02);

        const addPipePath = (pts, role) => {
            const pipeMesh = CM.sweep(pts, rad, 18, true);
            CM.mapUv(pipeMesh, (u, v) => [u * 0.55 * r.textureScale, v * 2.0 * r.textureScale]);
            c.put(role || 'pipeCurve', pipeMesh);

            if (r.flanges > 0 && pts.length >= 2) {
                const segLens = [];
                let total = 0;
                for (let i = 1; i < pts.length; i++) { const d = Math.hypot(...sub(pts[i], pts[i - 1])); segLens.push(d); total += d; }
                const sampleAt = dist => {
                    let acc = 0;
                    for (let i = 0; i < segLens.length; i++) {
                        if (acc + segLens[i] >= dist || i === segLens.length - 1) {
                            const t = segLens[i] > 1e-5 ? clamp((dist - acc) / segLens[i], 0, 1, 0) : 0;
                            const dir = norm(sub(pts[i + 1], pts[i]));
                            return { p: add(pts[i], scale(sub(pts[i + 1], pts[i]), t)), dir };
                        }
                        acc += segLens[i];
                    }
                    return { p: pts[0], dir: [1, 0, 0] };
                };
                for (let f = 0; f < r.flanges; f++) {
                    const frac = r.flanges === 1 ? 0.5 : (f + 0.5) / r.flanges;
                    const s = sampleAt(frac * total);
                    const up = Math.abs(s.dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
                    const u = norm(cross(up, s.dir));
                    const v = norm(cross(s.dir, u));
                    const F = CM.frame(sub(s.p, scale(s.dir, 0.075)), u, v);
                    c.put('trim', CM.revolveOn(F, 0, 0, [[rad * 0.96, 0], [rad * 1.32, 0], [rad * 1.32, 0.15], [rad * 0.96, 0.15]], 18, 0.5));
                    // 3D hex bolts around the flange collar!
                    for (let b = 0; b < 6; b++) {
                        const ba = (b / 6) * Math.PI * 2;
                        const br = rad * 1.18;
                        const bp = add(s.p, add(scale(u, Math.cos(ba) * br), scale(v, Math.sin(ba) * br)));
                        c.box('chrome', bp, [0.05, 0.05, 0.05], 0.008);
                    }
                    if (r.neonTrim && f % 2 === 0) {
                        const glowF = CM.frame(sub(s.p, scale(s.dir, 0.025)), u, v);
                        c.put('glow', CM.revolveOn(glowF, 0, 0, [[rad * 1.28, 0], [rad * 1.37, 0], [rad * 1.37, 0.05], [rad * 1.28, 0.05]], 16, 0.5));
                    }
                }
            }
        };

        const addValve = (x, y, z) => {
            const vr = Math.max(0.18, rad * 0.85);
            c.cyl('trim', x, y, z, rad * 0.28, rad * 0.22, rad * 0.95, 10);
            const wheelY = y + rad * 0.95;
            c.put('accent', ringXZ(x, wheelY, z, vr, Math.max(0.032, vr * 0.14), 18, 8));
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * Math.PI * 2;
                c.put('accent', beamBetween([x, wheelY, z], [x + Math.cos(a) * vr, wheelY, z + Math.sin(a) * vr], 0.04, 0.04));
            }
            c.cyl('chrome', x, wheelY - 0.04, z, 0.06, 0.06, 0.11, 10);
            // Pressure gauge stem beside valve
            c.cyl('chrome', x + rad * 0.9, y, z, 0.025, 0.025, rad * 0.72, 8);
            const gF = CM.frame([x + rad * 0.9, y + rad * 0.82, z], [1, 0, 0], [0, 1, 0]);
            c.put('trim', CM.revolveOn(gF, 0, 0, [[0, -0.04], [0.11, -0.04], [0.11, 0.04], [0, 0.04]], 14, 0.5));
            c.put('glow', CM.revolveOn(gF, 0, 0, [[0, 0.04], [0.08, 0.04], [0.08, 0.055], [0, 0.055]], 12, 0.5));
        };

        const addSupport = (x, zSpan) => {
            if (!r.supports || baseY < 0.2) return;
            const sw = zSpan + rad * 2.5;
            c.box('trim', [x, baseY - rad - 0.08, 0], [0.30, 0.16, sw], 0.02);
            for (const sz of [-1, 1]) {
                const pz = sz * (sw * 0.42);
                c.box('trim', [x, (baseY - rad - 0.14) * 0.5, pz], [0.22, Math.max(0.1, baseY - rad - 0.12), 0.22], 0.02);
                c.box('trim', [x, 0.06, pz], [0.46, 0.12, 0.46], 0.02);
            }
            if (r.hazardBand) c.box('hazard', [x, 0.16, 0], [0.32, 0.14, sw * 0.96], 0.01);
        };

        const zOffsets = Array.from({ length: count }, (_, i) => (i - (count - 1) * 0.5) * spacing);
        const totalZ = (count - 1) * spacing;

        if (layout === 'straight') {
            for (const z of zOffsets) addPipePath([[-L * 0.5, baseY, z], [L * 0.5, baseY, z]]);
            const supN = Math.max(2, Math.round(L / 3));
            for (let s = 0; s < supN; s++) addSupport(-L * 0.38 + (s / Math.max(1, supN - 1)) * L * 0.76, totalZ);
            for (let v = 0; v < r.valves; v++) {
                const vx = r.valves === 1 ? 0 : (v / (r.valves - 1) - 0.5) * L * 0.55;
                addValve(vx, baseY + rad * 0.7, zOffsets[v % count]);
            }
        } else if (layout === 'elbow') {
            const arm = L * 0.5;
            for (let i = 0; i < count; i++) {
                const off = zOffsets[i];
                const bendR = Math.max(rad * 1.8, arm * 0.55) + off;
                const cleanPts = [[-arm, baseY, off]];
                const cx = -arm + bendR, cz = off + bendR;
                for (let k = 0; k <= 12; k++) {
                    const a = -Math.PI * 0.5 + (k / 12) * Math.PI * 0.5;
                    cleanPts.push([cx + Math.cos(a) * bendR, baseY, cz + Math.sin(a) * bendR]);
                }
                cleanPts.push([cx + bendR, baseY, cz + arm * 0.45]);
                addPipePath(cleanPts);
            }
            addSupport(-arm * 0.72, totalZ);
            if (r.valves > 0) addValve(-arm * 0.5, baseY + rad * 0.7, zOffsets[0]);
        } else if (layout === 'tee') {
            for (const z of zOffsets) {
                addPipePath([[-L * 0.5, baseY, z], [L * 0.5, baseY, z]]);
                c.cyl('trim', 0, baseY - rad * 1.15, z, rad * 1.28, rad * 1.28, rad * 2.3, 16);
            }
            for (const z of zOffsets) addPipePath([[0, baseY, z], [0, baseY, z + L * 0.45]]);
            addSupport(-L * 0.34, totalZ);
            addSupport(L * 0.34, totalZ);
            for (let v = 0; v < r.valves; v++) addValve((v - (r.valves - 1) * 0.5) * L * 0.35, baseY + rad * 0.7, zOffsets[0]);
        } else if (layout === 'bridge') {
            const archH = Math.max(2.4, elev + 2.2);
            for (const z of zOffsets) {
                const pts = [
                    [-L * 0.5, 0.1, z], [-L * 0.5, archH - rad * 2, z],
                    [-L * 0.5 + rad * 1.4, archH, z], [L * 0.5 - rad * 1.4, archH, z],
                    [L * 0.5, archH - rad * 2, z], [L * 0.5, 0.1, z]
                ];
                addPipePath(pts);
            }
            for (const sx of [-1, 1]) {
                c.box('trim', [sx * L * 0.5, 0.16, 0], [rad * 3.4, 0.32, totalZ + rad * 3.4], 0.04);
                if (r.hazardBand) c.box('hazard', [sx * L * 0.5, 0.36, 0], [rad * 3.2, 0.14, totalZ + rad * 3.2], 0.01);
            }
            if (r.valves > 0) addValve(0, archH + rad * 0.7, zOffsets[0]);
        } else if (layout === 'riser') {
            const topH = Math.max(3.5, L * 0.85);
            for (const z of zOffsets) addPipePath([[0, 0.05, z], [0, topH, z]]);
            c.box('trim', [0, 0.16, 0], [rad * 3.6, 0.32, totalZ + rad * 3.6], 0.04);
            for (let k = 1; k <= 3; k++) {
                const cy = (k / 3.5) * topH;
                c.box('trim', [-rad * 0.9, cy, 0], [rad * 1.8, 0.18, totalZ + rad * 2.8], 0.02);
            }
            if (r.valves > 0) addValve(rad * 0.5, topH * 0.4, zOffsets[0]);
        } else { // manifold
            const drumR = rad * 1.85;
            const drumLen = Math.max(2.2, totalZ + drumR * 2.4);
            const F = CM.frame([0, baseY + drumR * 0.35, -drumLen * 0.5], [1, 0, 0], [0, 1, 0]);
            c.put('accent', CM.revolveOn(F, 0, 0, [[0, 0], [drumR, 0], [drumR, drumLen], [0, drumLen]], 18, 0.5));
            for (const z of zOffsets) {
                addPipePath([[-L * 0.48, baseY, z], [L * 0.48, baseY, z]]);
                addValve(L * 0.22, baseY + rad * 0.7, z);
            }
            addSupport(-L * 0.36, totalZ);
            addSupport(L * 0.36, totalZ);
        }
    }

    // ── 6. TRAIN TRACKS (TRUE CURVE-FOLLOWING UVS + SCULPTED PROFILES!) ─────
    function buildTracks(r, c) {
        const L = r.length, W = r.width, elev = r.height;
        const style = r.trackStyle, layout = r.trackLayout;
        const isCurved = layout === 'curveLeft' || layout === 'curveRight' || layout === 'switch';
        const steps = isCurved ? 20 : 8;
        const angleRad = r.curveAngle * Math.PI / 180;
        const uScale = 0.28 * r.textureScale;

        const makeCurve = (sign, ang) => {
            const R = L / Math.max(0.2, ang);
            const pts = [];
            for (let i = 0; i <= steps; i++) {
                const t = (i / steps - 0.5) * ang;
                pts.push([Math.sin(t) * R, elev, sign * (R - Math.cos(t) * R)]);
            }
            return pts;
        };

        const paths = [];
        if (layout === 'curveLeft') paths.push(makeCurve(-1, angleRad));
        else if (layout === 'curveRight') paths.push(makeCurve(1, angleRad));
        else if (layout === 'switch') {
            const straight = [], branch = [];
            for (let i = 0; i <= 16; i++) {
                const t = i / 16;
                const x = (t - 0.5) * L;
                straight.push([x, elev, 0]);
                const bend = t > 0.18 ? Math.pow((t - 0.18) / 0.82, 2) * (W * 1.18) : 0;
                branch.push([x, elev, bend]);
            }
            paths.push(straight, branch);
        } else {
            const straight = [];
            for (let i = 0; i <= steps; i++) straight.push([(i / steps - 0.5) * L, elev, 0]);
            paths.push(straight);
        }

        const offsetPath = (pts, lat, dy) => pts.map((p, i) => {
            const prev = i > 0 ? norm(sub(pts[i], pts[i - 1])) : null;
            const next = i + 1 < pts.length ? norm(sub(pts[i + 1], pts[i])) : null;
            const t = prev && next ? norm(add(prev, next)) : (next || prev);
            const right = norm(cross(t, [0, 1, 0]));
            return [p[0] + right[0] * lat, p[1] + (dy || 0), p[2] + right[2] * lat];
        });

        const samplePath = (pts, f) => {
            const idxF = f * (pts.length - 1);
            const i0 = Math.min(pts.length - 2, Math.floor(idxF));
            const frac = idxF - i0;
            const p = add(pts[i0], scale(sub(pts[i0 + 1], pts[i0]), frac));
            const dir = norm(sub(pts[i0 + 1], pts[i0]));
            const right = norm(cross(dir, [0, 1, 0]));
            return { p, dir, right };
        };

        for (const pts of paths) {
            if (style === 'maglev') {
                // Sculpted chamfered U-channel concrete/titanium maglev guideway (curve-following UVs!)
                const hw = W * 0.5;
                const deckProf = [
                    [-hw * 0.72, -0.44], [hw * 0.72, -0.44],
                    [hw * 1.02, -0.14], [hw * 1.02, 0.22],
                    [hw * 0.84, 0.22], [hw * 0.84, 0.08],
                    [-hw * 0.84, 0.08], [-hw * 0.84, 0.22],
                    [-hw * 1.02, 0.22], [-hw * 1.02, -0.14]
                ];
                c.put('guideway', sweepProfile(pts, deckProf, { uScale }));
                // Twin electromagnetic levitation stator rails & glowing plasma guidance strips
                for (const s of [-1, 1]) {
                    c.put('accent', sweepRect(offsetPath(pts, s * W * 0.30, 0.15), 0.20, 0.12, uScale));
                    if (r.neonTrim) c.put('glow', sweepRect(offsetPath(pts, s * W * 0.21, 0.16), 0.075, 0.06, uScale));
                    if (r.barriers) {
                        // Sculpted angled aero side fairing wall
                        const bProf = [[-0.08, 0], [0.08, 0], [0.05, 0.44], [-0.05, 0.44]];
                        c.put('trim', sweepProfile(offsetPath(pts, s * (hw + 0.06), 0.16), bProf, { uScale }));
                    }
                }
                // Sleek flush electromagnetic stator pads nestled strictly inside the twin glow rails
                const coils = Math.max(4, Math.min(20, r.ribs));
                for (let k = 0; k < coils; k++) {
                    const { p, right } = samplePath(pts, (k + 0.5) / coils);
                    const bar = beamBetween(add(p, scale(right, -W * 0.11)), add(p, scale(right, W * 0.11)), 0.14, 0.04);
                    if (bar) { CM.transform(bar, q => [q[0], q[1] + 0.10, q[2]]); c.put('trim', bar); }
                }
            } else if (style === 'monorail') {
                // Beveled trapezoidal straddle beam with dual copper/steel conductor rails (curve-following UVs!)
                const bw = W * 0.48;
                const beamProf = [
                    [-bw * 0.42, -0.44], [bw * 0.42, -0.44],
                    [bw * 0.54, 0.02], [bw * 0.50, 0.36],
                    [-bw * 0.50, 0.36], [-bw * 0.54, 0.02]
                ];
                c.put('guideway', sweepProfile(pts, beamProf, { uScale }));
                c.put('trim', sweepRect(offsetPath(pts, 0, 0.40), bw * 1.04, 0.09, uScale));
                for (const s of [-1, 1]) {
                    c.put('accent', sweepRect(offsetPath(pts, s * (bw * 0.56), 0.06), 0.09, 0.14, uScale));
                    if (r.neonTrim) c.put('glow', sweepRect(offsetPath(pts, s * (bw * 0.56), -0.14), 0.05, 0.07, uScale));
                }
            } else if (style === 'rail') {
                // True trapezoidal sloped gravel ballast embankment (curve-following ballast UVs!)
                const hw = W * 0.5;
                const balProf = [[-hw * 1.48, 0], [hw * 1.48, 0], [hw * 1.12, 0.28], [-hw * 1.12, 0.28]];
                c.put('ballastCurve', sweepProfile(pts, balProf, { uScale: 0.42 * r.textureScale }));
                // Profiled steel I-rails (foot + web + head) curving smoothly along the track!
                const railOff = W * 0.32;
                const railProf = [[-0.08, 0], [0.08, 0], [0.08, 0.04], [0.035, 0.06], [0.035, 0.14], [0.06, 0.16], [0.06, 0.21], [-0.06, 0.21], [-0.06, 0.16], [-0.035, 0.14], [-0.035, 0.06], [-0.08, 0.04]];
                for (const s of [-1, 1]) {
                    c.put('chrome', sweepProfile(offsetPath(pts, s * railOff, 0.32), railProf, { uScale }));
                }
                if (r.neonTrim) c.put('glow', sweepRect(offsetPath(pts, 0, 0.30), 0.07, 0.04, uScale));
                // Cross ties / concrete sleepers tangent to the curve
                const ties = Math.max(4, r.ribs);
                for (let k = 0; k < ties; k++) {
                    const { p, right } = samplePath(pts, (k + 0.5) / ties);
                    const tie = beamBetween(add(p, scale(right, -W * 0.56)), add(p, scale(right, W * 0.56)), 0.18, 0.11);
                    if (tie) { CM.transform(tie, q => [q[0], q[1] + 0.27, q[2]]); c.put('trim', tie); }
                }
                // Optional electrified overhead catenary gantries & contact wire!
                if (r.barriers) {
                    const gantries = Math.max(2, Math.min(4, Math.round(L / 4.5)));
                    const wirePts = [];
                    for (let g = 0; g < gantries; g++) {
                        const { p, right } = samplePath(pts, (g + 0.5) / gantries);
                        const postH = 2.6;
                        for (const s of [-1, 1]) {
                            const baseP = add(p, scale(right, s * (hw * 1.18)));
                            c.put('trim', beamBetween([baseP[0], baseP[1] + 0.1, baseP[2]], [baseP[0], baseP[1] + postH, baseP[2]], 0.12, 0.12));
                        }
                        const lTop = add(p, scale(right, -hw * 1.18));
                        const rTop = add(p, scale(right, hw * 1.18));
                        c.put('accent', beamBetween([lTop[0], lTop[1] + postH - 0.1, lTop[2]], [rTop[0], rTop[1] + postH - 0.1, rTop[2]], 0.10, 0.12));
                        wirePts.push([p[0], p[1] + postH - 0.35, p[2]]);
                    }
                    if (wirePts.length >= 2) c.put('chrome', CM.sweep(wirePts, 0.022, 6, true));
                }
            } else { // tram
                // Flush curved urban concrete tram slab with curved lane markings & grooved rails!
                const hw = W * 0.5;
                const slabProf = [[-hw * 1.24, 0], [hw * 1.24, 0], [hw * 1.20, 0.18], [-hw * 1.20, 0.18]];
                c.put('guideway', sweepProfile(pts, slabProf, { uScale }));
                for (const s of [-1, 1]) {
                    c.put('chrome', sweepRect(offsetPath(pts, s * W * 0.30, 0.19), 0.09, 0.05, uScale));
                    if (r.neonTrim) c.put('glow', sweepRect(offsetPath(pts, s * W * 0.56, 0.19), 0.06, 0.04, uScale));
                }
            }
        }

        // Sculpted Flared Architectural Viaduct Piers down to y = 0
        if (elev > 0.35 && r.pylons > 0) {
            const mainPts = paths[0];
            for (let p = 0; p < r.pylons; p++) {
                const f = r.pylons === 1 ? 0.5 : (p + 0.5) / r.pylons;
                const { p: pos, right } = samplePath(mainPts, f);
                const pierH = Math.max(0.2, elev - 0.32);
                const foot = beamBetween(add(pos, scale(right, -W * 0.38)), add(pos, scale(right, W * 0.38)), 1.05, 0.36);
                if (foot) { CM.transform(foot, q => [q[0], q[1] - elev + 0.18, q[2]]); c.put('trim', foot); }
                c.box('primary', [pos[0], pierH * 0.5, pos[2]], [0.68, pierH, 0.68], 0.07);
                // Flared capital cross-head aligned perpendicular to track curve!
                const cap = beamBetween(add(pos, scale(right, -W * 0.50)), add(pos, scale(right, W * 0.50)), 0.86, 0.28);
                if (cap) { CM.transform(cap, q => [q[0], q[1] - 0.34, q[2]]); c.put('trim', cap); }
            }
        }

        // Upgraded Futuristic Boarding Station Platform
        if (layout === 'station') {
            const platW = 2.8, platZ = -(W * 0.5 + platW * 0.5 + 0.18);
            const platY = elev + 0.34;
            c.box('primary', [0, platY * 0.5, platZ], [L, platY, platW], 0.04);
            c.box('hazard', [0, platY + 0.02, platZ + platW * 0.44], [L, 0.04, 0.24], 0.005);
            for (const sx of [-0.30, 0.30]) {
                c.box('glass', [sx * L, platY + 0.72, platZ + platW * 0.46], [L * 0.28, 1.35, 0.06], 0.01);
                c.box('trim', [sx * L, platY + 1.42, platZ + platW * 0.46], [L * 0.29, 0.08, 0.10], 0.01);
            }
            const canY = platY + 2.8;
            c.box('primary', [0, canY, platZ], [L * 0.96, 0.20, platW + 0.7], 0.04);
            for (const sx of [-0.34, 0, 0.34]) {
                c.box('trim', [sx * L, platY + 1.4, platZ - platW * 0.35], [0.22, 2.8, 0.24], 0.03);
                c.put('accent', beamBetween([sx * L, platY + 2.1, platZ - platW * 0.32], [sx * L, canY - 0.06, platZ + platW * 0.38], 0.12, 0.12));
            }
            // Overhead illuminated departure board
            c.box('trim', [0, canY - 0.46, platZ + 0.25], [2.2, 0.52, 0.14], 0.02);
            c.box('screen', [0, canY - 0.46, platZ + 0.33], [1.96, 0.38, 0.02], 0.004);
            if (r.neonTrim) c.box('glow', [0, canY - 0.12, platZ + platW * 0.48], [L * 0.92, 0.07, 0.07], 0.01);
        }
    }

    // ── 7. SWIMMING POOL (underwater steps, porthole lights, waterfall edge) ─
    function buildPool(r, c) {
        const W = r.width, D = r.depth, dep = r.basinDepth, deck = r.deckWidth;
        const shape = r.poolShape;
        const waterY = dep * r.waterLevel;
        const wallH = dep + 0.08;

        const addRectBasin = (cx, cz, bw, bd) => {
            const outerW = bw + deck * 2, outerD = bd + deck * 2;
            c.box('basin', [cx, 0.08, cz], [outerW, 0.16, outerD], 0.02);
            c.box('primary', [cx, wallH * 0.5, cz - (bd + deck) * 0.5], [outerW, wallH, deck], 0.04);
            c.box('primary', [cx, wallH * 0.5, cz + (bd + deck) * 0.5], [outerW, wallH, deck], 0.04);
            c.box('primary', [cx - (bw + deck) * 0.5, wallH * 0.5, cz], [deck, wallH, bd], 0.04);
            c.box('primary', [cx + (bw + deck) * 0.5, wallH * 0.5, cz], [deck, wallH, bd], 0.04);
            // Basin mosaic tile liner walls
            c.box('basin', [cx, dep * 0.5, cz - bd * 0.5 + 0.02], [bw, dep, 0.04], 0.005);
            c.box('basin', [cx, dep * 0.5, cz + bd * 0.5 - 0.02], [bw, dep, 0.04], 0.005);
            c.box('basin', [cx - bw * 0.5 + 0.02, dep * 0.5, cz], [0.04, dep, bd], 0.005);
            c.box('basin', [cx + bw * 0.5 - 0.02, dep * 0.5, cz], [0.04, dep, bd], 0.005);
            // Beveled coping rim
            c.box('trim', [cx, wallH + 0.03, cz - (bd + deck * 0.35) * 0.5], [bw + deck * 0.5, 0.07, deck * 0.35], 0.015);
            c.box('trim', [cx, wallH + 0.03, cz + (bd + deck * 0.35) * 0.5], [bw + deck * 0.5, 0.07, deck * 0.35], 0.015);
            c.box('trim', [cx - (bw + deck * 0.35) * 0.5, wallH + 0.03, cz], [deck * 0.35, 0.07, bd], 0.015);
            c.box('trim', [cx + (bw + deck * 0.35) * 0.5, wallH + 0.03, cz], [deck * 0.35, 0.07, bd], 0.015);
            // Underwater recessed entry steps at shallow corner
            for (let st = 0; st < 3; st++) {
                const sh = 0.22 + st * ((dep - 0.36) / 3);
                const sw = 0.32 * (3 - st);
                c.box('basin', [cx + bw * 0.5 - sw * 0.5, sh * 0.5, cz - bd * 0.5 + 0.65], [sw, sh, 1.2], 0.015);
            }
            // Water surface
            c.box('water', [cx, waterY, cz], [bw - 0.04, 0.06, bd - 0.04], 0.005);
            // Underwater perimeter LED strip + glowing circular porthole floodlights
            if (r.neonTrim) {
                const gy = Math.max(0.24, waterY - 0.14);
                c.box('glow', [cx, gy, cz - bd * 0.5 + 0.05], [bw - 0.12, 0.06, 0.03], 0.005);
                c.box('glow', [cx, gy, cz + bd * 0.5 - 0.05], [bw - 0.12, 0.06, 0.03], 0.005);
                c.box('glow', [cx - bw * 0.5 + 0.05, gy, cz], [0.03, 0.06, bd - 0.12], 0.005);
                c.box('glow', [cx + bw * 0.5 - 0.05, gy, cz], [0.03, 0.06, bd - 0.12], 0.005);
                // Corner architectural deck light bollards
                for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
                    const bx = cx + sx * (bw * 0.5 + deck * 0.65), bz = cz + sz * (bd * 0.5 + deck * 0.65);
                    c.cyl('trim', bx, wallH, bz, 0.09, 0.08, 0.38, 10);
                    c.cyl('glow', bx, wallH + 0.38, bz, 0.075, 0.075, 0.10, 10);
                }
            }
            if (r.laneLines && bd > 2.2) {
                const lanes = Math.max(1, Math.min(4, Math.floor(bd / 1.4)));
                for (let l = 0; l < lanes; l++) {
                    const lz = cz + ((l + 1) / (lanes + 1) - 0.5) * bd;
                    c.box('glow', [cx, 0.18, lz], [bw * 0.84, 0.03, 0.12], 0.005);
                }
            }
        };

        if (shape === 'round' || shape === 'hex') {
            const segs = shape === 'hex' ? 6 : 24;
            const ir = Math.min(W, D) * 0.5, or = ir + deck;
            const prof = [[0, 0], [or, 0], [or, wallH], [ir, wallH], [ir, 0.16], [0, 0.16]];
            c.put('primary', CM.revolve(prof, segs, { crease: shape === 'hex' ? 0.99 : 0.6 }));
            c.cyl('basin', 0, 0.16, 0, ir - 0.01, ir - 0.01, 0.04, segs);
            c.cyl('water', 0, waterY - 0.03, 0, ir - 0.02, ir - 0.02, 0.06, segs);
            c.put('trim', ringXZ(0, wallH + 0.03, 0, ir + deck * 0.18, 0.06, segs, 8));
            if (r.neonTrim) c.put('glow', ringXZ(0, Math.max(0.24, waterY - 0.14), 0, ir - 0.05, 0.04, segs, 6));
        } else if (shape === 'rounded') {
            addRectBasin(0, 0, W, D);
            c.box('glass', [0, wallH * 0.56, D * 0.5 + deck * 0.5], [W * 0.86, wallH * 0.88, 0.14], 0.02);
        } else if (shape === 'lshape') {
            addRectBasin(-W * 0.16, -D * 0.16, W * 0.68, D * 0.68);
            addRectBasin(W * 0.24, D * 0.16, W * 0.42, D * 0.46);
        } else {
            addRectBasin(0, 0, W, D);
        }

        if (r.ladder) {
            const lx = (shape === 'round' || shape === 'hex') ? Math.min(W, D) * 0.5 - 0.12 : W * 0.5 - 0.12;
            for (const sz of [-0.24, 0.24]) {
                const pts = [[lx, 0.22, sz], [lx, wallH + 0.58, sz], [lx + 0.28, wallH + 0.58, sz], [lx + 0.34, wallH, sz]];
                c.put('chrome', CM.sweep(pts, 0.032, 8, true));
            }
            for (let s = 0; s < 3; s++) c.box('chrome', [lx, 0.32 + s * ((wallH - 0.36) / 3), 0], [0.08, 0.03, 0.48], 0.008);
        }

        if (r.divingBoard) {
            const bx = -((shape === 'round' || shape === 'hex') ? Math.min(W, D) * 0.5 : W * 0.5);
            c.box('trim', [bx - deck * 0.45, wallH + 0.28, 0], [0.46, 0.56, 0.64], 0.04);
            c.box('accent', [bx + 0.38, wallH + 0.58, 0], [1.75, 0.09, 0.54], 0.02);
            // Cascading translucent waterfall curtain under cantilevered board/ledge
            c.box('water', [bx + 0.28, (wallH + 0.54 + waterY) * 0.5, 0], [0.05, Math.max(0.2, wallH + 0.54 - waterY), 0.44], 0.005);
            if (r.neonTrim) c.box('glow', [bx + 0.38, wallH + 0.52, 0], [1.65, 0.04, 0.42], 0.005);
        }
    }

    // ── 8. DUMPSTER (tapered hopper body, bumper guards, ribbed twin lids) ──
    function buildDumpster(r, c) {
        const W = r.width, D = r.depth, H = r.height;
        const style = r.dumpsterStyle;
        const wheelH = r.casters ? 0.18 : 0.06;
        const bodyH = H - wheelH;

        if (r.casters) {
            for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
                const cx = sx * (W * 0.40), cz = sz * (D * 0.38);
                const F = CM.frame([cx, 0.085, cz], [0, 0, 1], [0, 1, 0]);
                c.put('trim', CM.revolveOn(F, 0, 0, [[0, -0.04], [0.085, -0.04], [0.085, 0.04], [0, 0.04]], 12, 0.5));
                c.box('chrome', [cx, 0.145, cz], [0.11, 0.08, 0.13], 0.01);
            }
        } else {
            for (const sz of [-1, 1]) c.box('trim', [0, 0.04, sz * D * 0.38], [W * 0.96, 0.08, 0.14], 0.015);
        }

        const wt = 0.07;
        const frontH = style === 'skip' ? bodyH * 0.80 : bodyH;
        c.box('primary', [0, wheelH + 0.05, 0], [W * 0.96, 0.10, D * 0.94], 0.02);
        c.box('primary', [0, wheelH + bodyH * 0.5, -D * 0.5 + wt * 0.5], [W, bodyH, wt], 0.02);
        c.box('primary', [0, wheelH + frontH * 0.5, D * 0.5 - wt * 0.5], [W, frontH, wt], 0.02);
        for (const sx of [-1, 1]) {
            c.box('primary', [sx * (W * 0.5 - wt * 0.5), wheelH + bodyH * 0.5, 0], [wt, bodyH, D], 0.02);
            // Side forklift sleeve pockets + lifting trunnion bar
            c.box('trim', [sx * (W * 0.5 + 0.07), wheelH + bodyH * 0.46, 0], [0.15, 0.18, D * 0.82], 0.02);
            c.cyl('chrome', sx * (W * 0.5 + 0.12), wheelH + bodyH * 0.72, 0, 0.035, 0.035, 0.14, 10);
            // Corner bumper guards
            for (const sz of [-1, 1]) c.box('trim', [sx * (W * 0.5 + 0.01), wheelH + frontH * 0.5, sz * (D * 0.5 + 0.01)], [0.09, frontH, 0.09], 0.02);
        }
        const ribCount = Math.max(3, Math.round(W * 2.4));
        for (let i = 0; i < ribCount; i++) {
            const rx = ((i + 0.5) / ribCount - 0.5) * (W * 0.82);
            c.box('primary', [rx, wheelH + frontH * 0.5, D * 0.5 + 0.02], [0.07, frontH * 0.86, 0.05], 0.01);
            c.box('primary', [rx, wheelH + bodyH * 0.5, -D * 0.5 - 0.02], [0.07, bodyH * 0.86, 0.05], 0.01);
        }
        c.box('trim', [0, wheelH + bodyH, -D * 0.5], [W + 0.08, 0.07, 0.12], 0.015);
        c.box('trim', [0, wheelH + frontH, D * 0.5], [W + 0.08, 0.07, 0.12], 0.015);
        // Rear steel hinge rod
        c.put('chrome', beamBetween([-W * 0.52, wheelH + bodyH + 0.05, -D * 0.52], [W * 0.52, wheelH + bodyH + 0.05, -D * 0.52], 0.04, 0.04));

        if (r.hazardBand) c.box('hazard', [0, wheelH + frontH * 0.24, D * 0.5 + 0.038], [W * 0.90, 0.14, 0.02], 0.005);

        if (style === 'compactor') {
            c.box('accent', [0, wheelH + bodyH * 0.6, D * 0.5 + 0.05], [W * 0.36, bodyH * 0.44, 0.09], 0.02);
            c.box('glow', [0, wheelH + bodyH * 0.72, D * 0.5 + 0.11], [W * 0.26, 0.07, 0.03], 0.005);
        } else if (style === 'biowaste') {
            for (const sx of [-0.32, 0.32]) c.box('accent', [sx * W, wheelH + bodyH * 0.84, D * 0.5 + 0.04], [0.10, 0.28, 0.08], 0.015);
            if (r.neonTrim) c.box('glow', [0, wheelH + bodyH * 0.84, D * 0.5 + 0.04], [W * 0.28, 0.07, 0.04], 0.005);
        } else if (r.neonTrim) {
            c.box('glow', [0, wheelH + frontH - 0.10, D * 0.5 + 0.04], [W * 0.45, 0.05, 0.03], 0.005);
        }

        if (style !== 'openBin') {
            const pivotY = wheelH + bodyH + 0.04, pivotZ = -D * 0.5;
            const openRad = -(r.lidOpen * Math.PI / 180);
            const slope = style === 'skip' ? Math.atan2(bodyH - frontH, D) : 0;
            const lidLen = Math.hypot(D, bodyH - frontH) + 0.06;
            const pt = CM.pitch(slope + openRad, [0, 0, 0]);
            for (const sx of [-1, 1]) {
                const parts = [
                    CM.chamferBox([sx * W * 0.245, 0.04, lidLen * 0.5], [W * 0.47, 0.07, lidLen], 0.02),
                    CM.chamferBox([sx * W * 0.245, 0.085, lidLen * 0.5], [W * 0.34, 0.03, lidLen * 0.78], 0.01),
                    CM.chamferBox([sx * W * 0.245, 0.06, lidLen - 0.06], [0.22, 0.04, 0.08], 0.01)
                ];
                for (const lid of parts) {
                    CM.transform(lid, p => { const q = pt.point(p); return [q[0], q[1] + pivotY, q[2] + pivotZ]; }, pt.normal);
                    c.put('trim', lid);
                }
            }
        }

        if (r.filled) {
            const rand = Paint.random(r.seed + 17);
            for (let i = 0; i < 6; i++) {
                const bx = (rand() - 0.5) * W * 0.65, bz = (rand() - 0.5) * D * 0.55;
                const br = 0.18 + rand() * 0.14, by = wheelH + frontH * 0.68 + rand() * 0.22;
                const bag = CM.revolve([[0, 0], [br * 0.8, 0.03], [br, br * 0.6], [br * 0.7, br * 1.2], [0.05, br * 1.45], [0, br * 1.5]], 12);
                CM.transform(bag, p => [p[0] + bx, p[1] + by, p[2] + bz]);
                c.put('trim', bag);
            }
        }
    }

    // ── 9. GARBAGE CAN ──────────────────────────────────────────────────────
    function buildTrashcan(r, c) {
        const W = r.width, H = r.height, style = r.binStyle, baseY = r.pedestal ? 0.24 : 0;
        if (r.pedestal) {
            c.cyl('trim', 0, 0, 0, W * 0.26, W * 0.18, 0.08, 14);
            c.cyl('trim', 0, 0.08, 0, W * 0.10, W * 0.10, 0.22, 12);
        }
        if (style === 'smart') {
            const bh = H - baseY;
            c.box('trim', [0, baseY + 0.04, 0], [W * 1.06, 0.08, W * 0.92], 0.02);
            c.rbox('primary', [0, baseY + bh * 0.44, 0], [W, bh * 0.82, W * 0.86], W * 0.14);
            c.rbox('trim', [0, baseY + bh * 0.88, -W * 0.06], [W * 1.02, bh * 0.24, W * 0.90], W * 0.12);
            c.box('trim', [0, baseY + bh * 0.78, W * 0.41], [W * 0.66, bh * 0.18, 0.08], 0.015);
            c.box('glass', [0, baseY + bh * 0.99, -W * 0.05], [W * 0.74, 0.04, W * 0.56], 0.01); // solar cell top
            if (r.neonTrim) {
                c.box('glow', [0, baseY + bh * 0.66, W * 0.44], [W * 0.68, 0.045, 0.03], 0.005);
                c.box('glow', [0, baseY + bh * 0.88, W * 0.42], [W * 0.56, 0.035, 0.03], 0.005);
            }
            if (r.hazardBand) c.box('hazard', [0, baseY + bh * 0.16, W * 0.44], [W * 0.82, 0.10, 0.02], 0.004);
        } else if (style === 'dual') {
            const bh = H - baseY, tw = W * 1.88;
            c.rbox('primary', [0, baseY + bh * 0.46, 0], [tw, bh * 0.92, W * 0.82], 0.06);
            c.box('trim', [0, baseY + bh * 0.95, 0], [tw + 0.08, 0.09, W * 0.88], 0.02);
            for (const [sx, role] of [[-0.26, 'accent'], [0.26, 'trim']]) {
                c.box(role, [sx * tw, baseY + bh * 0.72, W * 0.42], [tw * 0.36, bh * 0.22, 0.06], 0.015);
                if (r.neonTrim) c.box('glow', [sx * tw, baseY + bh * 0.86, W * 0.43], [tw * 0.32, 0.04, 0.03], 0.005);
            }
        } else if (style === 'domeTop') {
            const rad = W * 0.5, bh = (H - baseY) * 0.68;
            c.cyl('primary', 0, baseY, 0, rad * 0.88, rad, bh, 20);
            c.put('trim', ringXZ(0, baseY + bh, 0, rad * 1.02, 0.035, 20, 8));
            const domeH = (H - baseY) * 0.32, prof = [[0, 0]];
            for (let k = 0; k <= 8; k++) { const a = (k / 8) * Math.PI * 0.5; prof.push([Math.cos(a) * rad, Math.sin(a) * domeH]); }
            const dm = CM.revolve(prof, 20);
            CM.transform(dm, p => [p[0], p[1] + baseY + bh, p[2]]);
            c.put('accent', dm);
            c.box('trim', [0, baseY + bh + domeH * 0.44, rad * 0.82], [rad * 0.92, domeH * 0.52, 0.09], 0.02);
            if (r.neonTrim) c.put('glow', ringXZ(0, baseY + bh - 0.05, 0, rad * 1.03, 0.025, 20, 6));
        } else {
            const rad = W * 0.5, bh = H - baseY;
            c.cyl('primary', 0, baseY, 0, rad * 0.86, rad, bh * 0.92, 18);
            c.put('trim', ringXZ(0, baseY + bh * 0.94, 0, rad * 1.02, 0.045, 18, 8));
            c.put('trim', ringXZ(0, baseY + bh * 0.14, 0, rad * 0.90, 0.035, 18, 8));
            if (r.neonTrim) c.put('glow', ringXZ(0, baseY + bh * 0.84, 0, rad * 1.01, 0.028, 18, 6));
        }
    }

    // ── 10. STREETLIGHT (ribbed heatsink head, fluted base & optical lens) ──
    function buildStreetlight(r, c) {
        const H = r.height, reach = r.armReach, style = r.lampStyle;
        if (style === 'bollard') {
            const bh = Math.min(H, 1.8), rad = 0.16;
            c.cyl('trim', 0, 0, 0, rad * 1.38, rad * 1.15, 0.14, 14);
            c.cyl('primary', 0, 0.14, 0, rad, rad * 0.94, bh * 0.64, 14);
            c.cyl('glow', 0, 0.14 + bh * 0.64, 0, rad * 0.88, rad * 0.88, bh * 0.22, 14);
            c.cyl('trim', 0, 0.14 + bh * 0.86, 0, rad * 1.12, rad * 0.88, 0.11, 14);
            return;
        }
        c.cyl('trim', 0, 0, 0, 0.30, 0.22, 0.52, 14);
        c.box('accent', [0, 0.28, 0.23], [0.16, 0.28, 0.05], 0.01); // service hatch
        c.cyl('primary', 0, 0.52, 0, 0.14, 0.08, H - 0.62, 14);
        if (r.neonTrim) c.box('glow', [0, H * 0.52, 0.12], [0.04, H * 0.65, 0.04], 0.005);

        const addHead = (hx, hy, hz, yawAng) => {
            const rot = CM.yaw(yawAng);
            const parts = [
                ['accent', CM.chamferBox([0, 0.04, 0], [0.38, 0.11, 0.68], 0.03)],
                ['trim', CM.chamferBox([0, 0.11, -0.06], [0.28, 0.05, 0.44], 0.01)],
                ['glow', CM.chamferBox([0, -0.025, 0.04], [0.26, 0.04, 0.52], 0.01)]
            ];
            for (const [role, m] of parts) {
                CM.transform(m, p => { const q = rot.point(p); return [q[0] + hx, q[1] + hy, q[2] + hz]; }, rot.normal);
                c.put(role, m);
            }
        };

        if (style === 'arch') {
            const heads = Math.min(r.lampHeads, 4);
            for (let i = 0; i < heads; i++) {
                const a = (i / heads) * Math.PI * 2, pts = [];
                for (let k = 0; k <= 10; k++) {
                    const t = k / 10, dist = t * reach;
                    pts.push([Math.sin(a) * dist, H - 0.1 + Math.sin(t * Math.PI * 0.72) * 0.48, Math.cos(a) * dist]);
                }
                c.put('trim', CM.sweep(pts, 0.055, 8, true));
                const tip = pts[pts.length - 1];
                addHead(tip[0], tip[1], tip[2], a);
            }
        } else if (style === 'double') {
            for (const s of [-1, 1]) {
                c.put('trim', beamBetween([0, H - 0.25, 0], [s * reach, H + 0.24, 0], 0.09, 0.09));
                addHead(s * reach, H + 0.24, 0, s > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
            }
        } else {
            c.box('trim', [0, H + 0.15, 0], [0.18, 0.25, 0.18], 0.02);
            const panel = CM.chamferBox([0, 0, 0], [1.15, 0.06, 0.68], 0.015);
            const pt = CM.pitch(0.32, [0, 0, 0]);
            CM.transform(panel, p => { const q = pt.point(p); return [q[0], q[1] + H + 0.34, q[2]]; }, pt.normal);
            c.put('glass', panel);
            for (let k = 0; k < Math.max(2, r.lampHeads); k++) {
                const a = (k / Math.max(2, r.lampHeads)) * Math.PI * 2;
                c.put('accent', beamBetween([0, H - 0.35, 0], [Math.sin(a) * reach * 0.65, H - 0.18, Math.cos(a) * reach * 0.65], 0.07, 0.07));
                addHead(Math.sin(a) * reach * 0.65, H - 0.18, Math.cos(a) * reach * 0.65, a);
            }
        }
    }

    // ── 11. HOLO-BILLBOARD (space-frame truss, catwalk railing, spotlights) ─
    function buildBillboard(r, c) {
        const W = r.width, H = r.height, poleH = r.baseHeight, style = r.boardStyle, centerY = poleH + H * 0.5;
        if (style === 'pylon') {
            if (poleH > 0.1) {
                c.box('trim', [0, 0.24, 0], [Math.min(W * 0.55, 1.85), 0.48, 0.98], 0.05);
                c.box('primary', [0, poleH * 0.5, 0], [Math.min(W * 0.28, 0.85), poleH, 0.50], 0.04);
                c.put('accent', beamBetween([-Math.min(W * 0.18, 0.5), poleH * 0.45, 0], [-W * 0.36, poleH + 0.05, 0], 0.12, 0.12));
                c.put('accent', beamBetween([Math.min(W * 0.18, 0.5), poleH * 0.45, 0], [W * 0.36, poleH + 0.05, 0], 0.12, 0.12));
            }
            c.box('trim', [0, centerY, 0], [W + 0.28, H + 0.28, 0.28], 0.04);
            c.box('screen', [0, centerY, 0.15], [W, H, 0.03], 0.004);
            c.box('screen', [0, centerY, -0.15], [W, H, 0.03], 0.004);
            if (r.neonTrim) {
                c.box('glow', [0, centerY + H * 0.5 + 0.17, 0], [W + 0.30, 0.08, 0.14], 0.01);
                c.box('glow', [0, centerY - H * 0.5 - 0.17, 0], [W + 0.30, 0.08, 0.14], 0.01);
            }
        } else if (style === 'rooftop') {
            const legs = Math.max(2, Math.round(W / 2.0));
            for (let i = 0; i < legs; i++) {
                const lx = legs === 1 ? 0 : (i / (legs - 1) - 0.5) * (W * 0.84);
                c.box('accent', [lx, (poleH + H) * 0.5, -0.22], [0.14, poleH + H, 0.14], 0.02);
                c.put('accent', beamBetween([lx, 0, -1.25], [lx, poleH + H * 0.72, -0.22], 0.11, 0.11));
                if (i + 1 < legs) {
                    const lx2 = ((i + 1) / (legs - 1) - 0.5) * (W * 0.84);
                    c.put('trim', beamBetween([lx, poleH, -0.22], [lx2, poleH + H * 0.85, -0.22], 0.08, 0.08));
                    c.put('trim', beamBetween([lx2, poleH, -0.22], [lx, poleH + H * 0.85, -0.22], 0.08, 0.08));
                }
            }
            // Maintenance catwalk + handrail
            c.box('trim', [0, poleH - 0.12, 0.38], [W + 0.22, 0.10, 0.76], 0.02);
            c.box('chrome', [0, poleH + 0.42, 0.72], [W + 0.22, 0.04, 0.04], 0.008);
            c.box('trim', [0, centerY, 0], [W + 0.22, H + 0.22, 0.20], 0.03);
            c.box('screen', [0, centerY, 0.12], [W, H, 0.03], 0.004);
            if (r.neonTrim) {
                for (let s = 0; s < 3; s++) {
                    const sx = (s - 1) * W * 0.32;
                    c.put('trim', beamBetween([sx, poleH - 0.10, 0.72], [sx, poleH - 0.02, 0.96], 0.05, 0.05));
                    c.box('glow', [sx, poleH - 0.02, 0.96], [0.24, 0.07, 0.08], 0.01);
                }
            }
        } else if (style === 'curved') {
            const segs = 14, arcAng = Math.PI * 0.42, R = W / arcAng, pts = [];
            for (let i = 0; i <= segs; i++) {
                const a = (i / segs - 0.5) * arcAng;
                pts.push([Math.sin(a) * R, centerY, Math.cos(a) * R - R]);
            }
            c.put('trim', sweepRect(pts, 0.24, H + 0.28, 0.35));
            const g = new CM.Geo();
            for (let i = 0; i < segs; i++) {
                const a0 = (i / segs - 0.5) * arcAng, a1 = ((i + 1) / segs - 0.5) * arcAng;
                const rOut = R + 0.14;
                const x0 = Math.sin(a0) * rOut, z0 = Math.cos(a0) * rOut - R;
                const x1 = Math.sin(a1) * rOut, z1 = Math.cos(a1) * rOut - R;
                const am = (a0 + a1) * 0.5;
                g.poly(
                    [[x0, centerY - H * 0.5, z0], [x1, centerY - H * 0.5, z1], [x1, centerY + H * 0.5, z1], [x0, centerY + H * 0.5, z0]],
                    [[i / segs, 1], [(i + 1) / segs, 1], [(i + 1) / segs, 0], [i / segs, 0]],
                    [Math.sin(am), 0, Math.cos(am)]
                );
            }
            c.put('screenCurved', g.done());
            if (poleH > 0.1) {
                for (const sx of [-0.35, 0.35]) {
                    const a = sx * arcAng;
                    c.box('primary', [Math.sin(a) * R, poleH * 0.5, Math.cos(a) * R - R], [0.38, poleH, 0.38], 0.04);
                }
            }
            if (r.neonTrim) c.put('glow', sweepRect(pts.map(p => [p[0], centerY + H * 0.5 + 0.17, p[2]]), 0.10, 0.08, 0.35));
        } else {
            const tw = Math.min(W, 2.2), th = Math.max(H, 3.2);
            c.box('trim', [0, 0.20, 0], [tw * 1.25, 0.40, 0.85], 0.05);
            c.box('primary', [0, th * 0.5 + 0.4, 0], [tw, th, 0.38], 0.06);
            c.box('screen', [0, th * 0.54 + 0.4, 0.20], [tw * 0.82, th * 0.78, 0.03], 0.004);
            c.box('screen', [0, th * 0.54 + 0.4, -0.20], [tw * 0.82, th * 0.78, 0.03], 0.004);
            if (r.neonTrim) for (const sx of [-1, 1]) c.box('glow', [sx * (tw * 0.5 + 0.03), th * 0.5 + 0.4, 0], [0.05, th * 0.92, 0.12], 0.01);
        }
    }

    // ── 12. PLAZA PLANTER (slatted benches + sculpted urban accent trees) ───
    function buildPlanter(r, c) {
        const W = r.width, D = r.planterShape === 'long' ? Math.min(r.depth, W * 0.48) : r.depth, H = r.height;
        const shape = r.planterShape, tiers = Math.max(1, r.tiers);

        const addTree = (tx, ty, tz, s) => {
            c.cyl('trim', tx, ty, tz, 0.07 * s, 0.045 * s, 0.65 * s, 8);
            const canopy = CM.revolve([[0, 0], [0.36 * s, 0.15 * s], [0.42 * s, 0.42 * s], [0.24 * s, 0.66 * s], [0, 0.76 * s]], 12);
            CM.transform(canopy, p => [p[0] + tx, p[1] + ty + 0.52 * s, p[2] + tz]);
            c.put('foliage', canopy);
        };

        if (shape === 'round' || shape === 'hex') {
            const segs = shape === 'hex' ? 6 : 22, R = Math.min(W, D) * 0.5;
            for (let t = 0; t < tiers; t++) {
                const tr = R * (1 - t * 0.28), ty0 = t * (H * 0.55), th = H * (t === 0 ? 1 : 0.65);
                const prof = [[0, 0], [tr, 0], [tr, th], [tr - 0.18, th], [tr - 0.18, th - 0.16], [0, th - 0.16]];
                const m = CM.revolve(prof, segs, { crease: shape === 'hex' ? 0.99 : 0.55 });
                CM.transform(m, p => [p[0], p[1] + ty0, p[2]]);
                c.put('primary', m);
                c.cyl('foliage', 0, ty0 + th - 0.16, 0, tr - 0.19, tr - 0.19, 0.08, segs);
                if (t === 0 && r.seating) c.put('trim', ringXZ(0, H * 0.62, 0, R + 0.22, 0.14, segs, 6));
                if (t === 0 && r.neonTrim) c.put('glow', ringXZ(0, 0.14, 0, R + 0.04, 0.035, segs, 6));
                if (t === tiers - 1) addTree(0, ty0 + th - 0.10, 0, Math.min(1.4, tr * 0.85));
            }
        } else {
            for (let t = 0; t < tiers; t++) {
                const tw = W * (1 - t * 0.28), td = D * (1 - t * 0.28);
                const ty0 = t * (H * 0.55), th = H * (t === 0 ? 1 : 0.65);
                c.box('primary', [0, ty0 + th * 0.5, 0], [tw, th, td], 0.04);
                c.box('foliage', [0, ty0 + th + 0.01, 0], [tw - 0.26, 0.06, td - 0.26], 0.01);
                if (t === 0 && r.seating) {
                    const seatY = Math.min(0.52, H * 0.72);
                    for (const sz of [-1, 1]) {
                        for (let s = 0; s < 3; s++) {
                            c.box('trim', [0, seatY, sz * (td * 0.5 + 0.14 + s * 0.12)], [tw * 0.88, 0.06, 0.09], 0.01);
                        }
                    }
                }
                if (t === 0 && r.neonTrim) {
                    c.box('glow', [0, 0.12, td * 0.5 + 0.03], [tw * 0.94, 0.05, 0.04], 0.005);
                    c.box('glow', [0, 0.12, -td * 0.5 - 0.03], [tw * 0.94, 0.05, 0.04], 0.005);
                }
                if (t === tiers - 1) {
                    const trees = tw > 3.6 ? [-tw * 0.26, 0, tw * 0.26] : [0];
                    for (const tx of trees) addTree(tx, ty0 + th + 0.02, 0, Math.min(1.2, Math.min(tw, td) * 0.45));
                }
            }
        }
    }

    // ── Main Build + PBR Texture Caching ────────────────────────────────────
    const BUILDERS = {
        skyscraper: buildSkyscraper, dome: buildDome, skywalk: buildSkywalk, kiosk: buildKiosk,
        pipes: buildPipes, tracks: buildTracks, pool: buildPool, dumpster: buildDumpster,
        trashcan: buildTrashcan, streetlight: buildStreetlight, billboard: buildBillboard, planter: buildPlanter
    };

    // Roles whose UVs are path-aligned / explicitly authored and MUST NOT be overwritten by planar world UVs!
    const PRESERVE_UV_ROLES = new Set(['guideway', 'ballastCurve', 'pipeCurve', 'screenCurved']);

    function build(input, cache, options) {
        const r = normalize(input);
        const c = cache || {};
        const opt = options || {};
        const baseTexSize = clamp(opt.textureSize || 256, 64, 512);
        const facadeTexSize = clamp(opt.textureSize || 512, 64, 512);

        const col = makeCollector();
        (BUILDERS[r.form] || buildSkyscraper)(r, col);

        const textures = {};

        const surfKey = JSON.stringify([r.surface, r.color, r.trim, r.wear, r.textureScale, r.seed, baseTexSize]);
        if (c.surfKey !== surfKey) {
            c.surfMaps = SP.surfaceMaps({ style: r.surface, color: r.color, trim: r.trim, wear: r.wear, density: r.textureScale, seed: r.seed, size: baseTexSize, prefix: 'struct-primary' });
            c.surfKey = surfKey;
        }
        textures[c.surfMaps.albedo.name] = c.surfMaps.albedo;
        textures[c.surfMaps.normal.name] = c.surfMaps.normal;
        textures[c.surfMaps.surface.name] = c.surfMaps.surface;

        let facadeMaps = null;
        if (col.map.has('facade')) {
            const fKey = JSON.stringify([r.windowStyle, r.surface, r.color, r.trim, r.lightColor, r.windowDensity, r.litRatio, r.wear, r.seed, facadeTexSize]);
            if (c.facadeKey !== fKey) {
                c.facadeMaps = SP.facadeMaps({ windowStyle: r.windowStyle, material: r.surface, color: r.color, trim: r.trim, lightColor: r.lightColor, windowDensity: r.windowDensity, litRatio: r.litRatio, wear: r.wear, seed: r.seed, size: facadeTexSize });
                c.facadeKey = fKey;
            }
            facadeMaps = c.facadeMaps;
            textures[facadeMaps.albedo.name] = facadeMaps.albedo;
            textures[facadeMaps.normal.name] = facadeMaps.normal;
            textures[facadeMaps.surface.name] = facadeMaps.surface;
            textures[facadeMaps.emissive.name] = facadeMaps.emissive;
        }

        let guidewayMaps = null;
        if (col.map.has('guideway')) {
            const gKey = JSON.stringify([r.color, r.trim, r.wear, r.textureScale, r.seed, baseTexSize]);
            if (c.guidewayKey !== gKey) {
                c.guidewayMaps = SP.surfaceMaps({ style: 'guideway', color: r.color, trim: r.trim, wear: r.wear, density: r.textureScale, seed: r.seed, size: baseTexSize, prefix: 'struct-guideway' });
                c.guidewayKey = gKey;
            }
            guidewayMaps = c.guidewayMaps;
            textures[guidewayMaps.albedo.name] = guidewayMaps.albedo;
            textures[guidewayMaps.normal.name] = guidewayMaps.normal;
            textures[guidewayMaps.surface.name] = guidewayMaps.surface;
        }

        let louverMaps = null;
        if (col.map.has('louver')) {
            const lKey = JSON.stringify([r.trim, r.wear, r.seed, Math.min(baseTexSize, 256)]);
            if (c.louverKey !== lKey) {
                c.louverMaps = SP.surfaceMaps({ style: 'louver', color: r.trim, trim: r.trim, wear: r.wear, density: 1.0, seed: r.seed, size: Math.min(baseTexSize, 256), prefix: 'struct-louver' });
                c.louverKey = lKey;
            }
            louverMaps = c.louverMaps;
            textures[louverMaps.albedo.name] = louverMaps.albedo;
            textures[louverMaps.normal.name] = louverMaps.normal;
            textures[louverMaps.surface.name] = louverMaps.surface;
        }

        let waterMaps = null;
        if (col.map.has('water')) {
            const wKey = JSON.stringify([r.accent, r.lightColor, r.seed, baseTexSize]);
            if (c.waterKey !== wKey) {
                c.waterMaps = SP.waterMaps({ color: r.accent, lightColor: r.lightColor, seed: r.seed, size: baseTexSize });
                c.waterKey = wKey;
            }
            waterMaps = c.waterMaps;
            textures[waterMaps.albedo.name] = waterMaps.albedo;
            textures[waterMaps.normal.name] = waterMaps.normal;
        }

        let basinMaps = null;
        if (col.map.has('basin')) {
            const bKey = JSON.stringify([r.trim, r.color, r.wear, r.textureScale, r.seed, baseTexSize]);
            if (c.basinKey !== bKey) {
                c.basinMaps = SP.surfaceMaps({ style: 'mosaic', color: r.trim, trim: '#d8e4ec', wear: r.wear * 0.5, density: r.textureScale * 1.3, seed: r.seed + 5, size: baseTexSize, prefix: 'struct-basin' });
                c.basinKey = bKey;
            }
            basinMaps = c.basinMaps;
            textures[basinMaps.albedo.name] = basinMaps.albedo;
            textures[basinMaps.normal.name] = basinMaps.normal;
            textures[basinMaps.surface.name] = basinMaps.surface;
        }

        let ballastMaps = null;
        if (col.map.has('ballastCurve')) {
            const balKey = JSON.stringify([r.trim, r.seed, baseTexSize]);
            if (c.balKey !== balKey) {
                c.balMaps = SP.surfaceMaps({ style: 'ballast', color: '#6b6762', trim: r.trim, wear: 0.25, density: 1.5, seed: r.seed + 19, size: baseTexSize, prefix: 'struct-ballast' });
                c.balKey = balKey;
            }
            ballastMaps = c.balMaps;
            textures[ballastMaps.albedo.name] = ballastMaps.albedo;
            textures[ballastMaps.normal.name] = ballastMaps.normal;
            textures[ballastMaps.surface.name] = ballastMaps.surface;
        }

        let screenTex = null;
        if (col.map.has('screen') || col.map.has('screenCurved')) {
            const sKey = JSON.stringify([r.screenPattern, r.lightColor, r.accent, r.trim, r.seed, baseTexSize]);
            if (c.screenKey !== sKey) {
                c.screenTex = SP.screenMaps({ pattern: r.screenPattern, lightColor: r.lightColor, accent: r.accent, trim: r.trim, seed: r.seed, size: baseTexSize });
                c.screenKey = sKey;
            }
            screenTex = c.screenTex;
            textures[screenTex.name] = screenTex;
        }

        let hazardTex = null;
        if (col.map.has('hazard')) {
            const hKey = JSON.stringify([r.accent, r.trim, r.wear, r.seed, Math.min(baseTexSize, 128)]);
            if (c.hazardKey !== hKey) {
                c.hazardTex = SP.hazardMap({ accent: r.accent, trim: r.trim, wear: r.wear, seed: r.seed, size: Math.min(baseTexSize, 128) });
                c.hazardKey = hKey;
            }
            hazardTex = c.hazardTex;
            textures[hazardTex.name] = hazardTex;
        }

        const uvScale = r.form === 'skyscraper' ? 0.22 * r.textureScale : 0.45 * r.textureScale;
        const materialOf = role => {
            if (role === 'primary' || role === 'pipeCurve') return {
                texture: c.surfMaps.albedo.name, normalTexture: c.surfMaps.normal.name, normalScale: 0.72,
                metallicRoughnessTexture: c.surfMaps.surface.name, roughness: 1, metalness: 1
            };
            if (role === 'guideway' && guidewayMaps) return {
                texture: guidewayMaps.albedo.name, normalTexture: guidewayMaps.normal.name, normalScale: 0.75,
                metallicRoughnessTexture: guidewayMaps.surface.name, roughness: 1, metalness: 1
            };
            if (role === 'louver' && louverMaps) return {
                texture: louverMaps.albedo.name, normalTexture: louverMaps.normal.name, normalScale: 0.85,
                metallicRoughnessTexture: louverMaps.surface.name, roughness: 1, metalness: 1
            };
            if (role === 'facade' && facadeMaps) return {
                texture: facadeMaps.albedo.name, normalTexture: facadeMaps.normal.name, normalScale: 0.78,
                metallicRoughnessTexture: facadeMaps.surface.name, roughness: 1, metalness: 1,
                emissive: '#ffffff', emissiveTexture: facadeMaps.emissive.name, emissiveIntensity: r.litRatio > 0.01 ? 1.15 : 0
            };
            if (role === 'trim') return { color: r.trim, roughness: clamp(0.40 + r.wear * 0.35, 0.18, 0.95), metalness: 0.58 };
            if (role === 'accent') return { color: r.accent, roughness: clamp(0.36 + r.wear * 0.32, 0.16, 0.92), metalness: 0.64 };
            if (role === 'foliage') return { color: r.form === 'planter' ? r.accent : '#2f7a44', roughness: 0.82, metalness: 0.02 };
            if (role === 'chrome') return { color: '#dce4ec', roughness: 0.15, metalness: 0.95 };
            if (role === 'glass' || role === 'glassSheet') return { color: r.accent, roughness: 0.09, metalness: 0.22, opacity: r.glassOpacity, doubleSided: true };
            if (role === 'glow') return { color: r.lightColor, roughness: 0.2, metalness: 0.1, emissive: r.lightColor, emissiveIntensity: 1.85 };
            if (role === 'water' && waterMaps) return {
                texture: waterMaps.albedo.name, normalTexture: waterMaps.normal.name, normalScale: 0.55,
                roughness: 0.08, metalness: 0.08, opacity: r.glassOpacity, doubleSided: true
            };
            if (role === 'basin' && basinMaps) return {
                texture: basinMaps.albedo.name, normalTexture: basinMaps.normal.name, normalScale: 0.65,
                metallicRoughnessTexture: basinMaps.surface.name, roughness: 1, metalness: 1
            };
            if (role === 'ballastCurve' && ballastMaps) return {
                texture: ballastMaps.albedo.name, normalTexture: ballastMaps.normal.name, normalScale: 0.9,
                metallicRoughnessTexture: ballastMaps.surface.name, roughness: 1, metalness: 1
            };
            if ((role === 'screen' || role === 'screenCurved') && screenTex) return {
                texture: screenTex.name, roughness: 0.24, metalness: 0.05,
                emissive: '#ffffff', emissiveTexture: screenTex.name, emissiveIntensity: 1.35,
                doubleSided: role === 'screenCurved'
            };
            if (role === 'hazard' && hazardTex) return { texture: hazardTex.name, roughness: 0.55, metalness: 0.25 };
            return { color: r.color, roughness: 0.5, metalness: 0.2 };
        };

        const parts = [];
        for (const [role, list] of col.map) {
            const m = CM.merge(list);
            CM.skin(m, 0);
            if (role === 'screen') {
                // Map each screen box cleanly 0..1 across its own face dimensions
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
                for (let i = 0; i < m.positions.length; i += 3) {
                    minX = Math.min(minX, m.positions[i]); maxX = Math.max(maxX, m.positions[i]);
                    minY = Math.min(minY, m.positions[i + 1]); maxY = Math.max(maxY, m.positions[i + 1]);
                    minZ = Math.min(minZ, m.positions[i + 2]); maxZ = Math.max(maxZ, m.positions[i + 2]);
                }
                const sx = Math.max(1e-4, maxX - minX), sy = Math.max(1e-4, maxY - minY), sz = Math.max(1e-4, maxZ - minZ);
                for (let i = 0; i < m.positions.length / 3; i++) {
                    const useZ = Math.abs(m.normals[i * 3]) > Math.abs(m.normals[i * 3 + 2]);
                    m.uvs[i * 2] = useZ ? (m.positions[i * 3 + 2] - minZ) / sz : (m.positions[i * 3] - minX) / sx;
                    m.uvs[i * 2 + 1] = 1 - (m.positions[i * 3 + 1] - minY) / sy;
                }
            } else if (!PRESERVE_UV_ROLES.has(role)) {
                applyWorldUv(m, role === 'hazard' ? 1.2 : role === 'water' ? 0.35 : uvScale);
            }
            parts.push(Object.assign(m, materialOf(role), { name: 'Structure ' + role }));
        }

        let low = Infinity, high = -Infinity;
        for (const p of parts) {
            for (let i = 1; i < p.positions.length; i += 3) {
                if (p.positions[i] < low) low = p.positions[i];
                if (p.positions[i] > high) high = p.positions[i];
            }
        }
        if (Number.isFinite(low) && Math.abs(low) > 1e-6) {
            for (const p of parts) for (let i = 1; i < p.positions.length; i += 3) p.positions[i] -= low;
            high -= low;
        }

        return {
            kind: 'structure',
            recipe: r,
            parts,
            textures,
            triangles: parts.reduce((n, p) => n + p.index.length / 3, 0),
            bones: [{ name: 'Prop', head: [0, 0, 0], parent: -1 }],
            clips: [],
            height: Number.isFinite(high) ? high : 1
        };
    }

    // ── Randomizer ──────────────────────────────────────────────────────────
    const PALETTES = [
        { color: '#465d78', trim: '#1b222e', accent: '#2f82b8', lightColor: '#58ecff' },
        { color: '#c8d2de', trim: '#27303d', accent: '#ff3b8d', lightColor: '#3ef0ff' },
        { color: '#6b727d', trim: '#1e2228', accent: '#f0a828', lightColor: '#ffcb52' },
        { color: '#2e3c4f', trim: '#141a24', accent: '#2ec4b6', lightColor: '#48ffbe' },
        { color: '#9aa4b0', trim: '#2b323b', accent: '#8e54e9', lightColor: '#c074ff' },
        { color: '#395a4e', trim: '#1d2624', accent: '#e09f3e', lightColor: '#72f29b' },
        { color: '#b5ada3', trim: '#302d2a', accent: '#d9534f', lightColor: '#ff8a5c' }
    ];

    function random(seed, recipe, scope) {
        const sc = scope || 'all';
        const r = normalize(recipe);
        const rand = Paint.random(seed);
        const one = list => list[Math.floor(rand() * list.length)][0];
        if (sc === 'all' || sc === 'shape') {
            r.seed = 1 + Math.floor(rand() * 999998);
            if (r.form === 'skyscraper') {
                r.silhouette = one(SILHOUETTES);
                r.crown = one(CROWNS);
                r.width = +(3.4 + rand() * 5.4).toFixed(1);
                r.depth = +(3.4 + rand() * 5.4).toFixed(1);
                r.height = +(12 + rand() * 20).toFixed(1);
                r.tiers = 1 + Math.floor(rand() * 4);
                r.taper = +(rand() * 0.42).toFixed(2);
                r.twist = r.silhouette === 'twisted' ? Math.round(35 + rand() * 50) : 0;
                r.fins = Math.floor(rand() * 7);
                r.podium = rand() > 0.2;
                r.balconies = rand() > 0.35;
            } else if (r.form === 'dome') {
                r.domeStyle = one(DOME_STYLES);
                r.interiorCore = one(DOME_CORES);
                r.width = +(4.5 + rand() * 8).toFixed(1);
                r.height = +(2.4 + rand() * 5.5).toFixed(1);
                r.ribs = 6 + Math.floor(rand() * 9);
                r.rings = 2 + Math.floor(rand() * 4);
                r.entrances = Math.floor(rand() * 4);
            } else if (r.form === 'skywalk') {
                r.walkStyle = one(WALK_STYLES);
                r.length = +(5 + rand() * 9).toFixed(1);
                r.width = +(1.8 + rand() * 2.2).toFixed(1);
                r.height = +(2.0 + rand() * 4.5).toFixed(1);
                r.ribs = 4 + Math.floor(rand() * 8);
                r.pylons = 1 + Math.floor(rand() * 3);
            } else if (r.form === 'kiosk') {
                r.kioskStyle = one(KIOSK_STYLES);
                r.width = +(2.4 + rand() * 2.8).toFixed(1);
                r.canopyTilt = Math.round(-10 + rand() * 25);
            } else if (r.form === 'pipes') {
                r.pipeLayout = one(PIPE_LAYOUTS);
                r.pipeCount = 1 + Math.floor(rand() * 4);
                r.pipeRadius = +(0.14 + rand() * 0.35).toFixed(2);
                r.flanges = 2 + Math.floor(rand() * 5);
                r.valves = Math.floor(rand() * 4);
                r.hazardBand = rand() > 0.35;
            } else if (r.form === 'tracks') {
                r.trackStyle = one(TRACK_STYLES);
                r.trackLayout = one(TRACK_LAYOUTS);
                r.height = r.trackStyle === 'tram' || r.trackStyle === 'rail' ? (rand() > 0.6 ? +(1.5 + rand() * 3).toFixed(1) : 0) : +(1.8 + rand() * 4.5).toFixed(1);
                r.curveAngle = Math.round(25 + rand() * 60);
                r.barriers = rand() > 0.3;
            } else if (r.form === 'pool') {
                r.poolShape = one(POOL_SHAPES);
                r.width = +(4.5 + rand() * 7).toFixed(1);
                r.depth = +(3.5 + rand() * 6).toFixed(1);
                r.ladder = rand() > 0.2;
                r.divingBoard = rand() > 0.35;
                r.laneLines = rand() > 0.4;
            } else if (r.form === 'dumpster') {
                r.dumpsterStyle = one(DUMPSTER_STYLES);
                r.lidOpen = Math.round(rand() * 55);
                r.filled = rand() > 0.5;
                r.hazardBand = rand() > 0.3;
            } else if (r.form === 'trashcan') {
                r.binStyle = one(BIN_STYLES);
                r.pedestal = rand() > 0.5;
            } else if (r.form === 'streetlight') {
                r.lampStyle = one(LAMP_STYLES);
                r.height = +(2.6 + rand() * 4.5).toFixed(1);
                r.armReach = +(0.8 + rand() * 1.8).toFixed(1);
                r.lampHeads = 1 + Math.floor(rand() * 3);
            } else if (r.form === 'billboard') {
                r.boardStyle = one(BOARD_STYLES);
                r.width = +(2.4 + rand() * 5.2).toFixed(1);
                r.height = +(1.6 + rand() * 3.0).toFixed(1);
            } else if (r.form === 'planter') {
                r.planterShape = one(PLANTER_SHAPES);
                r.tiers = 1 + Math.floor(rand() * 3);
                r.seating = rand() > 0.25;
            }
        }
        if (sc === 'all' || sc === 'surface') {
            r.surface = one(SP.SURFACE_STYLES);
            r.windowStyle = one(SP.WINDOW_STYLES);
            r.screenPattern = one(SP.SCREEN_PATTERNS);
            r.textureScale = +(0.6 + rand() * 1.2).toFixed(2);
            r.wear = +(rand() * 0.55).toFixed(2);
        }
        if (sc === 'all' || sc === 'colors') {
            const pal = PALETTES[Math.floor(rand() * PALETTES.length)];
            r.color = pal.color;
            r.trim = pal.trim;
            r.accent = r.form === 'pool' ? ['#1ecce8', '#22b8cf', '#20c997', '#339af0'][Math.floor(rand() * 4)] : pal.accent;
            r.lightColor = pal.lightColor;
            r.neonTrim = rand() > 0.15;
            r.litRatio = +(0.25 + rand() * 0.65).toFixed(2);
        }
        return normalize(r);
    }

    // ── Registration (Model + Catalog + UI) ─────────────────────────────────
    const api = { FORMS, PRESETS, fromPreset, normalize, build, random };
    root.RRStructureProp = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;

    const Model = need('RRPropModel', './PropModel.js');
    const Catalog = need('RRPropCatalog', './PropCatalog.js');
    if (Model) {
        Model.register({
            id: 'structure',
            label: 'Buildings & Structures',
            normalize,
            build,
            random,
            randomScopes: [
                ['all', 'Everything'],
                ['shape', 'Shape & layout'],
                ['surface', 'Texture & pattern'],
                ['colors', 'Colors & lights']
            ]
        });
    }
    if (Catalog) {
        Catalog.category({ id: 'buildings', label: 'Buildings & Structures', order: 48 });
        Catalog.category({ id: 'buildings-towers', label: 'Buildings & Landmarks', order: 1, parent: 'buildings' });
        Catalog.category({ id: 'buildings-infra', label: 'Infrastructure', order: 2, parent: 'buildings' });
        Catalog.category({ id: 'buildings-street', label: 'City & Street Props', order: 3, parent: 'buildings' });
        for (const [id, label, group, icon, keywords] of FORMS) {
            Catalog.add({
                id: 'structure-' + id,
                label,
                kind: 'structure',
                category: group,
                icon,
                keywords: 'building structure city architecture futuristic sci-fi ' + keywords,
                start: () => fromPreset(id),
                matches: rec => rec.form === id
            });
        }

        const SWATCH_BODY = ['#465d78', '#c8d2de', '#6b727d', '#2e3c4f', '#2e6b4f', '#b5ada3', '#8c4a32', '#262b33'];
        const SWATCH_LIGHT = ['#58ecff', '#ff2e97', '#48ffbe', '#ffcb52', '#c074ff', '#ff6b4a', '#ffffff'];

        Catalog.ui('structure', {
            placeholder: 'Structure',
            tabs: [
                ['shape', 'Shape'],
                ['details', 'Details'],
                ['look', 'Textures & Colors']
            ],
            reset: rec => fromPreset(rec.form),
            panel(tab) {
                const r = this.recipe, f = r.form;
                if (tab === 'shape') {
                    let html = this._section('Form & Dimensions');
                    if (f === 'skyscraper') {
                        html += this._select('silhouette', 'Architecture style', SILHOUETTES);
                        html += this._slider({ path: 'width', label: 'Width', range: [2, 12], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'depth', label: 'Depth', range: [2, 12], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Height', range: [6, 36], step: 0.5, format: 'tiles' });
                        html += this._slider({ path: 'tiers', label: 'Setback tiers', range: [1, 5], step: 1, format: 'int' });
                        html += this._slider({ path: 'taper', label: 'Taper', range: [0, 0.65], step: 0.01 });
                        if (r.silhouette === 'twisted') {
                            html += this._slider({ path: 'twist', label: 'Twist angle', range: [0, 90], step: 1, format: 'deg' });
                        }
                    } else if (f === 'dome') {
                        html += this._select('domeStyle', 'Dome style', DOME_STYLES);
                        html += this._slider({ path: 'width', label: 'Diameter', range: [2, 16], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Dome height', range: [1.2, 12], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'baseHeight', label: 'Base plinth', range: [0, 3.0], step: 0.05, format: 'tiles' });
                        html += this._slider({ path: 'ribs', label: 'Ribs / facets', range: [4, 16], step: 1, format: 'int' });
                        html += this._slider({ path: 'rings', label: 'Horizontal rings', range: [1, 6], step: 1, format: 'int' });
                    } else if (f === 'skywalk') {
                        html += this._select('walkStyle', 'Bridge style', WALK_STYLES);
                        html += this._slider({ path: 'length', label: 'Span length', range: [3, 18], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'width', label: 'Deck width', range: [1.2, 5.0], step: 0.1, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Elevation', range: [0, 8], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'deckHeight', label: 'Roof height', range: [1.6, 4.2], step: 0.1, format: 'tiles' });
                    } else if (f === 'kiosk') {
                        html += this._select('kioskStyle', 'Kiosk type', KIOSK_STYLES);
                        html += this._slider({ path: 'width', label: 'Width', range: [1.8, 6.0], step: 0.1, format: 'tiles' });
                        html += this._slider({ path: 'depth', label: 'Depth', range: [1.4, 4.5], step: 0.1, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Height', range: [2.0, 4.5], step: 0.1, format: 'tiles' });
                        html += this._slider({ path: 'canopyTilt', label: 'Canopy angle', range: [-15, 20], step: 1, format: 'deg' });
                    } else if (f === 'pipes') {
                        html += this._select('pipeLayout', 'Configuration', PIPE_LAYOUTS);
                        html += this._slider({ path: 'length', label: 'Length / span', range: [2, 16], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'pipeRadius', label: 'Pipe radius', range: [0.10, 0.75], step: 0.02, format: 'tiles' });
                        html += this._slider({ path: 'pipeCount', label: 'Parallel pipes', range: [1, 4], step: 1, format: 'int' });
                        if (r.pipeLayout !== 'riser') html += this._slider({ path: 'height', label: 'Stand elevation', range: [0, 6], step: 0.1, format: 'tiles' });
                    } else if (f === 'tracks') {
                        html += this._select('trackStyle', 'Rail system', TRACK_STYLES);
                        html += this._select('trackLayout', 'Segment layout', TRACK_LAYOUTS);
                        html += this._slider({ path: 'length', label: 'Segment length', range: [4, 18], step: 0.5, format: 'tiles' });
                        html += this._slider({ path: 'width', label: 'Track gauge', range: [1.2, 4.5], step: 0.1, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Viaduct height', range: [0, 8], step: 0.2, format: 'tiles' });
                        if (r.trackLayout === 'curveLeft' || r.trackLayout === 'curveRight') {
                            html += this._slider({ path: 'curveAngle', label: 'Curve angle', range: [15, 90], step: 1, format: 'deg' });
                        }
                    } else if (f === 'pool') {
                        html += this._select('poolShape', 'Pool shape', POOL_SHAPES);
                        html += this._slider({ path: 'width', label: 'Width', range: [3, 14], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'depth', label: 'Length', range: [3, 14], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'basinDepth', label: 'Basin depth', range: [0.45, 2.4], step: 0.05, format: 'tiles' });
                        html += this._slider({ path: 'deckWidth', label: 'Deck rim width', range: [0.25, 2.2], step: 0.05, format: 'tiles' });
                        html += this._slider({ path: 'waterLevel', label: 'Water level', range: [0.45, 0.95], step: 0.01 });
                    } else if (f === 'dumpster') {
                        html += this._select('dumpsterStyle', 'Dumpster style', DUMPSTER_STYLES);
                        html += this._slider({ path: 'width', label: 'Width', range: [1.2, 3.6], step: 0.1, format: 'tiles' });
                        html += this._slider({ path: 'depth', label: 'Depth', range: [0.85, 2.4], step: 0.05, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Height', range: [0.9, 2.2], step: 0.05, format: 'tiles' });
                        if (r.dumpsterStyle !== 'openBin') html += this._slider({ path: 'lidOpen', label: 'Lid open angle', range: [0, 85], step: 1, format: 'deg' });
                    } else if (f === 'trashcan') {
                        html += this._select('binStyle', 'Bin style', BIN_STYLES);
                        html += this._slider({ path: 'width', label: 'Width', range: [0.35, 1.4], step: 0.03, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Height', range: [0.65, 1.6], step: 0.03, format: 'tiles' });
                    } else if (f === 'streetlight') {
                        html += this._select('lampStyle', 'Lamp style', LAMP_STYLES);
                        html += this._slider({ path: 'height', label: 'Pole height', range: [1.0, 9.0], step: 0.1, format: 'tiles' });
                        if (r.lampStyle !== 'bollard') {
                            html += this._slider({ path: 'armReach', label: 'Arm reach', range: [0.35, 3.2], step: 0.05, format: 'tiles' });
                            if (r.lampStyle !== 'double') html += this._slider({ path: 'lampHeads', label: 'Lamp heads', range: [1, 4], step: 1, format: 'int' });
                        }
                    } else if (f === 'billboard') {
                        html += this._select('boardStyle', 'Sign structure', BOARD_STYLES);
                        html += this._slider({ path: 'width', label: 'Screen width', range: [1.5, 10], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Screen height', range: [1.0, 6.5], step: 0.1, format: 'tiles' });
                        if (r.boardStyle !== 'totem') html += this._slider({ path: 'baseHeight', label: 'Mast height', range: [0, 6.0], step: 0.1, format: 'tiles' });
                    } else if (f === 'planter') {
                        html += this._select('planterShape', 'Planter shape', PLANTER_SHAPES);
                        html += this._slider({ path: 'width', label: 'Width', range: [1.2, 8.0], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'depth', label: 'Depth', range: [1.2, 8.0], step: 0.2, format: 'tiles' });
                        html += this._slider({ path: 'height', label: 'Height', range: [0.35, 1.8], step: 0.05, format: 'tiles' });
                        html += this._slider({ path: 'tiers', label: 'Stepped tiers', range: [1, 3], step: 1, format: 'int' });
                    }
                    return html;
                }

                if (tab === 'details') {
                    let html = this._section('Architectural Features');
                    if (f === 'skyscraper') {
                        html += this._select('crown', 'Rooftop crown', CROWNS);
                        html += this._slider({ path: 'fins', label: 'Vertical exo-fins', range: [0, 8], step: 1, format: 'int' });
                        html += this._check('podium', 'Grand colonnade lobby');
                        html += this._check('balconies', r.silhouette === 'twin' ? 'Rooftop SkyPark deck' : 'Sky-terraces & gardens');
                        if (r.silhouette === 'megatower' || r.crown === 'holoCrown') {
                            html += this._select('screenPattern', 'Billboard artwork', SP.SCREEN_PATTERNS);
                        }
                        html += this._section('Windows & Lighting');
                        html += this._select('windowStyle', 'Window layout', SP.WINDOW_STYLES);
                        html += this._slider({ path: 'windowDensity', label: 'Window grid density', range: [0.4, 2.2], step: 0.05, format: 'x' });
                        html += this._slider({ path: 'litRatio', label: 'Lit windows', range: [0, 1], step: 0.02 });
                    } else if (f === 'dome') {
                        html += this._slider({ path: 'strutThickness', label: 'Frame thickness', range: [0.04, 0.28], step: 0.01, format: 'tiles' });
                        html += this._slider({ path: 'entrances', label: 'Airlock entrances', range: [0, 4], step: 1, format: 'int' });
                        html += this._select('interiorCore', 'Interior centerpiece', DOME_CORES);
                        html += this._slider({ path: 'glassOpacity', label: 'Glass opacity', range: [0.18, 0.96], step: 0.02 });
                    } else if (f === 'skywalk') {
                        html += this._slider({ path: 'ribs', label: 'Arches / cables', range: [2, 14], step: 1, format: 'int' });
                        html += this._slider({ path: 'pylons', label: 'Support pylons', range: [0, 5], step: 1, format: 'int' });
                        html += this._slider({ path: 'glassOpacity', label: 'Glass opacity', range: [0.18, 0.96], step: 0.02 });
                    } else if (f === 'kiosk') {
                        html += this._select('screenPattern', 'Display artwork', SP.SCREEN_PATTERNS);
                        html += this._slider({ path: 'glassOpacity', label: 'Glass opacity', range: [0.18, 0.96], step: 0.02 });
                    } else if (f === 'pipes') {
                        html += this._slider({ path: 'flanges', label: 'Bolted flanges', range: [0, 8], step: 1, format: 'int' });
                        html += this._slider({ path: 'valves', label: 'Valves & gauges', range: [0, 3], step: 1, format: 'int' });
                        html += this._check('supports', 'Support cradles');
                        html += this._check('hazardBand', 'Caution hazard stripe');
                    } else if (f === 'tracks') {
                        html += this._slider({ path: 'pylons', label: 'Viaduct piers', range: [0, 5], step: 1, format: 'int' });
                        if (r.trackStyle === 'rail' || r.trackStyle === 'maglev') {
                            html += this._slider({ path: 'ribs', label: r.trackStyle === 'rail' ? 'Sleeper ties' : 'Stator coils', range: [4, 20], step: 1, format: 'int' });
                        }
                        html += this._check('barriers', r.trackStyle === 'rail' ? 'Overhead catenary gantries' : 'Side aero barriers');
                        if (r.trackLayout === 'station') html += this._select('screenPattern', 'Station sign artwork', SP.SCREEN_PATTERNS);
                    } else if (f === 'pool') {
                        html += this._slider({ path: 'glassOpacity', label: 'Water opacity', range: [0.25, 0.94], step: 0.02 });
                        html += this._check('ladder', 'Chrome entry ladder');
                        html += this._check('divingBoard', 'Diving board & waterfall');
                        html += this._check('laneLines', 'Underwater lane lines');
                    } else if (f === 'dumpster') {
                        html += this._check('casters', 'Heavy caster wheels');
                        html += this._check('hazardBand', 'Caution hazard stripe');
                        html += this._check('filled', 'Overflowing trash fill');
                    } else if (f === 'trashcan') {
                        html += this._check('pedestal', 'Pedestal mount');
                        html += this._check('hazardBand', 'Caution band');
                    } else if (f === 'billboard') {
                        html += this._select('screenPattern', 'Screen artwork', SP.SCREEN_PATTERNS);
                    } else if (f === 'planter') {
                        html += this._check('seating', 'Slatted bench seating');
                    }
                    html += this._check('neonTrim', 'Neon accent strips');
                    html += this._slider({ path: 'seed', label: 'Pattern seed', range: [1, 999999], step: 1, format: 'int' });
                    return html;
                }

                let html = this._section('Surface Material');
                html += this._select('surface', 'Texture style', SP.SURFACE_STYLES);
                html += this._slider({ path: 'textureScale', label: 'Texture detail scale', range: [0.4, 2.5], step: 0.05, format: 'x' });
                html += this._slider({ path: 'wear', label: 'Weathering & grime', range: [0, 1], step: 0.02 });
                html += this._section('Colors & Glow');
                html += this._color('color', f === 'pool' ? 'Deck color' : 'Main body', SWATCH_BODY);
                html += this._color('trim', f === 'pool' ? 'Basin tile' : 'Frame & trim', SWATCH_BODY);
                html += this._color('accent', f === 'pool' ? 'Water color' : 'Accent / glass', SWATCH_LIGHT);
                html += this._color('lightColor', 'Neon / light color', SWATCH_LIGHT);
                return html;
            }
        });
    }
})(typeof window !== 'undefined' ? window : globalThis);
