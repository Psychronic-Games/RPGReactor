/**
 * RRElevatorProp - 3D Prop Builder › Furniture & Interiors › Elevators & Lifts:
 * walk-in elevator cabs in Modern, Vintage/Old-school, Industrial/Freight and
 * Sci-fi/Futuristic styles with customizable walls, doors, controls & buttons,
 * floor indicators, overhead rigging and optional interior ceiling lighting.
 */
(function (root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const CM = need('RRContainerMesh', './ContainerMesh.js');
    const CP = need('RRContainerPaint', './ContainerPaint.js');
    const Paint = need('RRPropPaint', './PropPaint.js');
    const Surface = need('RRConstructionSurface', '../Character3D/ConstructionSurface.js');

    const { add, scale } = CM.vec;
    const clamp = (v, a, b, d) => (Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : d);
    const cleanColor = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);
    const pick = (v, list, d) => (list.some(x => x[0] === v) ? v : d);

    const STYLES = [
        ['modern', 'Modern'],
        ['vintage', 'Vintage / Old-school'],
        ['industrial', 'Industrial / Freight'],
        ['scifi', 'Sci-fi / Futuristic']
    ];
    const WALL_STYLES = [
        ['solid', 'Solid cabin'],
        ['panoramic', 'Panoramic glass'],
        ['cage', 'Lattice cage'],
        ['open', 'Open platform']
    ];
    const DOOR_STYLES = [
        ['sliding', 'Sliding doors'],
        ['scissor', 'Scissor gate'],
        ['industrial', 'Industrial gate'],
        ['forcefield', 'Energy barrier'],
        ['none', 'No doors']
    ];
    const CONTROL_STYLES = [
        ['buttons', 'Push buttons'],
        ['touch', 'Touch screen'],
        ['holo', 'Holographic console'],
        ['lever', 'Brass lever'],
        ['industrial', 'Industrial switch box'],
        ['none', 'None']
    ];
    const CONTROL_SIDES = [
        ['right', 'Right wall'],
        ['left', 'Left wall'],
        ['both', 'Both sides'],
        ['pedestal', 'Center pedestal']
    ];
    const INDICATOR_STYLES = [
        ['digital', 'Digital readout'],
        ['dial', 'Brass pointer dial'],
        ['segmented', 'Floor lamps'],
        ['none', 'None']
    ];
    const HOIST_STYLES = [
        ['cables', 'Overhead cables'],
        ['piston', 'Hydraulic guides'],
        ['grav', 'Anti-grav rings'],
        ['none', 'None']
    ];
    const FINISHES = [
        ['metal', 'Brushed metal'],
        ['wood', 'Wood paneled'],
        ['painted', 'Painted steel'],
        ['composite', 'Composite']
    ];

    /** Style archetypes: applied when picking a preset or switching Style (all fields stay editable afterwards). */
    const STYLE_PRESETS = {
        modern: {
            style: 'modern', finish: 'metal', wallStyle: 'solid', doorStyle: 'sliding',
            controlStyle: 'buttons', controlSide: 'right', buttonCount: 6, emergencyStop: true, callPanel: true,
            indicatorStyle: 'digital', floorText: '1F', hoistStyle: 'cables',
            handrail: true, mirror: true, ceilingLight: true, castsLight: true,
            color: '#b4bcc4', trim: '#38424d', floor: '#4c5259', accent: '#48c8e8', roughness: 0.34
        },
        vintage: {
            style: 'vintage', finish: 'wood', wallStyle: 'cage', doorStyle: 'scissor',
            controlStyle: 'lever', controlSide: 'right', buttonCount: 5, emergencyStop: false, callPanel: true,
            indicatorStyle: 'dial', floorText: '1', hoistStyle: 'cables',
            handrail: true, mirror: false, ceilingLight: true, castsLight: true,
            color: '#6e4226', trim: '#b89242', floor: '#4f3320', accent: '#f2c166', roughness: 0.44
        },
        industrial: {
            style: 'industrial', finish: 'painted', wallStyle: 'cage', doorStyle: 'industrial',
            controlStyle: 'industrial', controlSide: 'right', buttonCount: 4, emergencyStop: true, callPanel: true,
            indicatorStyle: 'segmented', floorText: 'B1', hoistStyle: 'cables',
            handrail: true, mirror: false, ceilingLight: true, castsLight: true,
            color: '#5a6168', trim: '#2d3237', floor: '#34383d', accent: '#e8a82e', roughness: 0.62
        },
        scifi: {
            style: 'scifi', finish: 'composite', wallStyle: 'panoramic', doorStyle: 'sliding',
            controlStyle: 'holo', controlSide: 'right', buttonCount: 8, emergencyStop: true, callPanel: true,
            indicatorStyle: 'digital', floorText: 'DECK 04', hoistStyle: 'grav',
            handrail: true, mirror: false, ceilingLight: true, castsLight: true,
            color: '#d8e0e8', trim: '#242d38', floor: '#1d2530', accent: '#3de0ff', roughness: 0.28
        }
    };

    const FORMS = [
        ['modern', 'Modern elevator', 'modern', 2.0, 2.6, 1.9],
        ['vintage', 'Vintage elevator', 'historical', 1.9, 2.7, 1.85],
        ['industrial', 'Industrial lift', 'wasteland', 2.3, 2.7, 2.1],
        ['scifi', 'Sci-fi lift', 'scifi', 2.1, 2.65, 2.0]
    ];
    const FORM_BY_ID = new Map(FORMS.map(f => [f[0], f]));

    function normalize(raw = {}) {
        const form = FORM_BY_ID.has(raw.form) ? raw.form : 'modern';
        const f = FORM_BY_ID.get(form);
        const style = pick(raw.style, STYLES, form);
        const base = STYLE_PRESETS[style] || STYLE_PRESETS.modern;
        return {
            kind: 'elevator',
            form,
            style,
            width: clamp(raw.width, 1.2, 3.6, f[3]),
            height: clamp(raw.height, 2.0, 3.8, f[4]),
            depth: clamp(raw.depth, 1.2, 3.4, f[5]),
            wallStyle: pick(raw.wallStyle, WALL_STYLES, base.wallStyle),
            doorStyle: pick(raw.doorStyle, DOOR_STYLES, base.doorStyle),
            doorOpen: clamp(raw.doorOpen, 0, 1, 1.0),
            animateDoors: raw.animateDoors === true,
            hoistStyle: pick(raw.hoistStyle, HOIST_STYLES, base.hoistStyle),
            controlStyle: pick(raw.controlStyle, CONTROL_STYLES, base.controlStyle),
            controlSide: pick(raw.controlSide, CONTROL_SIDES, base.controlSide),
            buttonCount: Math.round(clamp(raw.buttonCount, 2, 12, base.buttonCount)),
            emergencyStop: raw.emergencyStop !== undefined ? raw.emergencyStop === true : base.emergencyStop,
            callPanel: raw.callPanel !== undefined ? raw.callPanel !== false : base.callPanel,
            indicatorStyle: pick(raw.indicatorStyle, INDICATOR_STYLES, base.indicatorStyle),
            floorText: CP.cleanText(typeof raw.floorText === 'string' ? raw.floorText : base.floorText, 12),
            finish: pick(raw.finish, FINISHES, base.finish),
            color: cleanColor(raw.color, base.color),
            trim: cleanColor(raw.trim, base.trim),
            floor: cleanColor(raw.floor, base.floor),
            accent: cleanColor(raw.accent, base.accent),
            roughness: clamp(raw.roughness, 0.14, 0.92, base.roughness),
            roundness: clamp(raw.roundness, 0.4, 1.6, 1.0),
            handrail: raw.handrail !== undefined ? raw.handrail !== false : base.handrail,
            mirror: raw.mirror !== undefined ? raw.mirror === true : base.mirror,
            ceilingLight: raw.ceilingLight !== undefined ? raw.ceilingLight !== false : base.ceilingLight,
            castsLight: raw.castsLight !== undefined ? raw.castsLight === true : base.castsLight,
            details: raw.details !== false
        };
    }

    function fromPreset(id) {
        const f = FORM_BY_ID.get(id) || FORMS[0];
        return normalize(Object.assign({ form: f[0], width: f[3], height: f[4], depth: f[5] }, STYLE_PRESETS[f[0]] || STYLE_PRESETS.modern));
    }

    function styleLook(style) {
        const src = STYLE_PRESETS[style] || STYLE_PRESETS.modern;
        return Object.assign({}, src);
    }

    /** Crisp glowing digital transom display texture: directional chevron + editable floor text. */
    function paintIndicatorTexture(text, accentHex) {
        const width = 512, height = 160, data = new Uint8Array(width * height * 4);
        const rgb = Paint.hex(accentHex);
        const label = CP.layout(text || '1F');
        const textScale = Math.min(9, (width - 170) / Math.max(1, label.width + 1));
        const textW = label.width * textScale, textH = 7 * textScale;
        const textX = 128 + Math.max(0, (width - 156 - textW) * 0.5);
        const textY = (height - textH) * 0.5;
        for (let py = 0; py < height; py++) {
            for (let px = 0; px < width; px++) {
                let c = [9, 13, 19];
                const border = px < 6 || px >= width - 6 || py < 6 || py >= height - 6;
                if (border) c = [rgb[0] * 0.28, rgb[1] * 0.28, rgb[2] * 0.28];
                else if (py % 8 === 0) c = [12, 18, 25];
                // Upward directional arrow on the left
                const ax = px - 64, ay = py - 80;
                if (ay >= -34 && ay <= 30) {
                    const halfW = ay < 6 ? Math.max(0, (ay + 34) * 0.82) : 11;
                    if (Math.abs(ax) <= halfW && (ay < 6 ? Math.abs(ax) >= Math.max(0, halfW - 14) || ay > -6 : true)) {
                        c = rgb;
                    }
                }
                if (text) {
                    const cov = CP.coverage(label, (px - textX) / textScale, (py - textY) / textScale, 0.9, false, 0, 1 / textScale);
                    if (cov > 0.01) c = c.map((v, k) => v + (rgb[k] - v) * cov);
                }
                const idx = (py * width + px) * 4;
                data[idx] = Math.round(c[0]); data[idx + 1] = Math.round(c[1]); data[idx + 2] = Math.round(c[2]); data[idx + 3] = 255;
            }
        }
        return { name: 'elevator-indicator.png', width, height, data };
    }

    /** Touch-screen / holographic floor selector keypad texture. */
    function paintPanelTexture(text, buttonCount, accentHex) {
        const width = 256, height = 512, data = new Uint8Array(width * height * 4);
        const rgb = Paint.hex(accentHex);
        const head = CP.layout(text || '1F');
        const headScale = Math.min(4.2, (width - 44) / Math.max(1, head.width + 1));
        const headX = (width - head.width * headScale) * 0.5;
        const cols = 2, rows = Math.ceil(buttonCount / cols);
        const topY = 104, botY = 420, cellH = Math.min(54, (botY - topY) / Math.max(1, rows));
        const numLayouts = Array.from({ length: buttonCount }, (_, i) => CP.layout(String(i + 1).padStart(2, '0')));
        for (let py = 0; py < height; py++) {
            for (let px = 0; px < width; px++) {
                let c = [10, 15, 22];
                const edge = px < 5 || px >= width - 5 || py < 5 || py >= height - 5;
                if (edge || (py >= 84 && py <= 87 && px > 16 && px < width - 16)) {
                    c = [rgb[0] * 0.45, rgb[1] * 0.45, rgb[2] * 0.45];
                } else if (py % 10 === 0) {
                    c = [13, 20, 29];
                }
                if (py >= 24 && py <= 76) {
                    const cov = CP.coverage(head, (px - headX) / headScale, (py - 34) / headScale, 0.9, false, 0, 1 / headScale);
                    if (cov > 0.01) c = c.map((v, k) => v + (rgb[k] - v) * cov);
                }
                if (py >= topY && py < topY + rows * cellH && px >= 22 && px <= width - 22) {
                    const row = Math.floor((py - topY) / cellH);
                    const col = px < width / 2 ? 0 : 1;
                    const numIdx = (rows - 1 - row) * cols + col;
                    if (numIdx >= 0 && numIdx < buttonCount) {
                        const cx = col === 0 ? width * 0.29 : width * 0.71;
                        const cy = topY + (row + 0.5) * cellH;
                        const bw = 42, bh = cellH * 0.38;
                        const dx = Math.abs(px - cx), dy = Math.abs(py - cy);
                        const active = numIdx === 0;
                        if (dx <= bw && dy <= bh) {
                            const onRim = dx >= bw - 3 || dy >= bh - 3;
                            if (active) c = onRim ? [255, 255, 255] : [rgb[0] * 0.55, rgb[1] * 0.55, rgb[2] * 0.55];
                            else c = onRim ? [rgb[0] * 0.55, rgb[1] * 0.55, rgb[2] * 0.55] : [18, 28, 40];
                            const nl = numLayouts[numIdx], ns = Math.min(2.6, (bh * 1.1) / 7);
                            const cov = CP.coverage(nl, (px - (cx - nl.width * ns * 0.5)) / ns, (py - (cy - 3.5 * ns)) / ns, 0.88, false, 0, 1 / ns);
                            if (cov > 0.01) c = c.map((v, k) => v + ((active ? 255 : rgb[k]) - v) * cov);
                        }
                    }
                }
                // Door open / close icons at bottom bar
                if (py >= 444 && py <= 486) {
                    const leftBtn = Math.abs(px - 76) <= 34, rightBtn = Math.abs(px - 180) <= 34;
                    if (leftBtn || rightBtn) {
                        const cx = leftBtn ? 76 : 180;
                        const onRim = Math.abs(px - cx) >= 31 || py <= 447 || py >= 483;
                        c = onRim ? [rgb[0] * 0.5, rgb[1] * 0.5, rgb[2] * 0.5] : [17, 26, 36];
                    }
                }
                const idx = (py * width + px) * 4;
                data[idx] = Math.round(c[0]); data[idx + 1] = Math.round(c[1]); data[idx + 2] = Math.round(c[2]); data[idx + 3] = 255;
            }
        }
        return { name: 'elevator-panel.png', width, height, data };
    }

    function build(input, cache = {}, options = {}) {
        const r = normalize(input);
        const W = r.width, H = r.height, D = r.depth;
        const deckH = 0.11, wallT = 0.08, roofT = 0.11;
        const floorY = deckH, ceilY = H - roofT;
        const inW = W - 2 * wallT, inD = D - 2 * wallT, inH = ceilY - floorY;
        const doorW = Math.min(inW - 0.22, Math.max(0.86, W * 0.58));
        const doorH = Math.min(inH - 0.16, Math.max(1.82, inH * 0.88));
        const jambW = (W - doorW) * 0.5;
        const frontZ = D * 0.5, backZ = -D * 0.5;
        const doorZ = frontZ - wallT * 0.52;

        const groups = new Map();
        const partMat = new Map();
        const textures = {};
        const putNamed = (partName, matKind, mesh, bone = 0) => {
            if (!mesh || !mesh.index || !mesh.index.length) return mesh;
            if (bone > 0) CM.skin(mesh, bone);
            if (!groups.has(partName)) { groups.set(partName, []); partMat.set(partName, matKind); }
            groups.get(partName).push(mesh);
            return mesh;
        };
        const put = (kind, mesh, bone = 0) => putNamed(`Elevator ${kind}`, kind, mesh, bone);
        const boxNamed = (partName, matKind, p, s, b = 0.008, bone = 0) => {
            const rad = Math.min(b * r.roundness, Math.min(...s) * 0.42);
            return putNamed(partName, matKind, Math.min(...s) > 0.03 ? CM.roundedBox(p, s, rad) : CM.chamferBox(p, s, rad), bone);
        };
        const barNamed = (partName, matKind, a, b, rad = 0.014, seg = 14, bone = 0) => putNamed(partName, matKind, CM.sweep([a, b], rad, seg, true), bone);
        const box = (kind, p, s, b = 0.008, bone = 0) => boxNamed(`Elevator ${kind}`, kind, p, s, b, bone);
        const bar = (kind, a, b, rad = 0.014, seg = 14, bone = 0) => barNamed(`Elevator ${kind}`, kind, a, b, rad, seg, bone);
        const cyl = (kind, o, u, v, rad, len, seg = 18, bone = 0) => {
            const F = CM.frame(o, u, v);
            return put(kind, CM.revolveOn(F, 0, 0, [[0, 0], [rad, 0], [rad, len], [0, len]], seg), bone);
        };

        // Bones: 0 = Prop root, plus dedicated door bones (DoorLeft/DoorRight for sliding, DoorGate for gates/barriers)
        const bones = [{ name: 'Prop', head: [0, 0, 0], parent: -1 }];
        let doorLeftBone = 0, doorRightBone = 0, doorGateBone = 0;
        if (r.doorStyle === 'sliding') {
            doorLeftBone = bones.length;
            bones.push({ name: 'DoorLeft', head: [-doorW * 0.5, floorY + doorH * 0.5, doorZ], parent: 0 });
            doorRightBone = bones.length;
            bones.push({ name: 'DoorRight', head: [doorW * 0.5, floorY + doorH * 0.5, doorZ], parent: 0 });
        } else if (r.doorStyle === 'scissor') {
            doorGateBone = bones.length;
            bones.push({ name: 'DoorGate', head: [-doorW * 0.5, floorY + doorH * 0.5, doorZ], parent: 0 });
        } else if (r.doorStyle === 'industrial') {
            doorGateBone = bones.length;
            bones.push({ name: 'DoorGate', head: [0, floorY + doorH, doorZ], parent: 0 });
        } else if (r.doorStyle === 'forcefield') {
            doorGateBone = bones.length;
            bones.push({ name: 'DoorGate', head: [0, floorY + doorH - 0.04, doorZ], parent: 0 });
        }

        // ── 1. Floor deck, under-chassis & threshold sill ─────────────────────
        box('trim', [0, deckH * 0.34, 0], [W, deckH * 0.68, D], 0.01);
        box('floor', [0, deckH * 0.84, 0], [W - 0.02, deckH * 0.34, D - 0.02], 0.004);
        // Front grooved threshold sill
        box('metal', [0, floorY + 0.006, frontZ - wallT * 0.45], [doorW + 0.08, 0.012, wallT * 0.92], 0.002);
        if (r.details) {
            box('dark', [0, floorY + 0.012, doorZ], [doorW + 0.04, 0.004, 0.018], 0.001);
            // Under-chassis details by style
            if (r.style === 'scifi' || r.hoistStyle === 'grav') {
                const gr = Math.min(W, D) * 0.38;
                put('trim', CM.revolveOn(CM.frame([0, 0.002, 0], [1, 0, 0], [0, 0, -1]), 0, 0, [[gr * 0.72, 0], [gr, 0], [gr * 0.96, 0.028], [gr * 0.76, 0.028], [gr * 0.72, 0]], 32));
                put('light', CM.revolveOn(CM.frame([0, 0.001, 0], [1, 0, 0], [0, 0, -1]), 0, 0, [[gr * 0.78, 0], [gr * 0.9, 0], [gr * 0.9, 0.012], [gr * 0.78, 0.012], [gr * 0.78, 0]], 32));
                // Floor perimeter glow strip
                for (const sx of [-1, 1]) box('light', [sx * (inW * 0.5 - 0.012), floorY + 0.008, 0], [0.008, 0.008, inD - 0.06], 0.002);
                box('light', [0, floorY + 0.008, backZ + wallT + 0.012], [inW - 0.06, 0.008, 0.008], 0.002);
            } else if (r.style === 'industrial') {
                // Hazard warning stripes along front threshold edge
                const stripes = Math.max(5, Math.round(W * 4));
                const sw = (W - 0.08) / stripes;
                for (let i = 0; i < stripes; i++) {
                    const x = -W * 0.5 + 0.04 + (i + 0.5) * sw;
                    box(i % 2 === 0 ? 'accent' : 'dark', [x, deckH * 0.5, frontZ + 0.004], [sw * 0.96, deckH * 0.58, 0.008], 0.001);
                }
            } else {
                // Corner steel buffer pads underneath
                for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
                    box('dark', [sx * (W * 0.42), 0.014, sz * (D * 0.42)], [0.12, 0.028, 0.12], 0.004);
                }
            }
        }

        // ── 2. Corner posts & structural frame ──────────────────────────────
        const postS = r.wallStyle === 'open' ? 0.07 : wallT * 1.04;
        const postH = r.wallStyle === 'open' ? (r.hoistStyle === 'none' && r.doorStyle === 'none' ? 1.05 : inH) : inH;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            box('trim', [sx * (W * 0.5 - postS * 0.5), floorY + postH * 0.5, sz * (D * 0.5 - postS * 0.5)], [postS, postH, postS], 0.008);
        }

        // ── 3. Left, Right & Back Walls ─────────────────────────────────────
        const buildWall = (side) => {
            const isBack = side === 'back';
            const span = isBack ? inW : inD;
            const cx = isBack ? 0 : (side === 'left' ? -W * 0.5 + wallT * 0.5 : W * 0.5 - wallT * 0.5);
            const cz = isBack ? backZ + wallT * 0.5 : 0;
            const boxAlong = (kind, offAlong, y, offNormal, lenAlong, h, thick, b = 0.006) => {
                if (isBack) box(kind, [cx + offAlong, y, cz + offNormal], [lenAlong, h, thick], b);
                else {
                    const sgn = side === 'left' ? 1 : -1;
                    box(kind, [cx + sgn * offNormal, y, cz + offAlong], [thick, h, lenAlong], b);
                }
            };

            if (r.wallStyle === 'open') {
                // Waist-high safety railing + toe kickboard
                const railY = floorY + 0.96, midY = floorY + 0.52;
                boxAlong('trim', 0, floorY + 0.06, 0, span, 0.12, 0.032, 0.004);
                if (isBack) {
                    bar('trim', [-span * 0.5, railY, cz], [span * 0.5, railY, cz], 0.022, 14);
                    bar('trim', [-span * 0.5, midY, cz], [span * 0.5, midY, cz], 0.015, 12);
                } else {
                    bar('trim', [cx, railY, -span * 0.5], [cx, railY, span * 0.5], 0.022, 14);
                    bar('trim', [cx, midY, -span * 0.5], [cx, midY, span * 0.5], 0.015, 12);
                }
                const balusters = Math.max(2, Math.round(span / 0.45));
                for (let i = 1; i < balusters; i++) {
                    const t = -span * 0.5 + (i / balusters) * span;
                    boxAlong('trim', t, floorY + 0.5, 0, 0.024, 0.92, 0.024, 0.003);
                }
                return;
            }

            if (r.wallStyle === 'cage') {
                // Solid dado kickplate + vertical lattice bars + cross braces
                const dadoH = Math.min(0.68, inH * 0.28);
                boxAlong('cabin', 0, floorY + dadoH * 0.5, 0, span, dadoH, wallT * 0.85, 0.006);
                boxAlong('trim', 0, floorY + dadoH + 0.02, 0, span, 0.04, wallT * 0.95, 0.004);
                boxAlong('trim', 0, ceilY - 0.03, 0, span, 0.06, wallT * 0.95, 0.004);
                const cageBot = floorY + dadoH + 0.04, cageTop = ceilY - 0.06, cageH = cageTop - cageBot;
                const bars = Math.max(5, Math.round(span / 0.16));
                for (let i = 1; i < bars; i++) {
                    const off = -span * 0.5 + (i / bars) * span;
                    boxAlong('trim', off, cageBot + cageH * 0.5, 0, 0.018, cageH, 0.018, 0.002);
                }
                // Horizontal mid-rail + ornamental diamond ring/cross accents
                boxAlong('trim', 0, cageBot + cageH * 0.52, 0, span, 0.028, 0.028, 0.003);
                if (r.details) {
                    const pA = isBack ? [-span * 0.46, cageBot + 0.04, cz] : [cx, cageBot + 0.04, -span * 0.46];
                    const pB = isBack ? [span * 0.46, cageTop - 0.04, cz] : [cx, cageTop - 0.04, span * 0.46];
                    const pC = isBack ? [span * 0.46, cageBot + 0.04, cz] : [cx, cageBot + 0.04, span * 0.46];
                    const pD = isBack ? [-span * 0.46, cageTop - 0.04, cz] : [cx, cageTop - 0.04, -span * 0.46];
                    bar('trim', pA, pB, 0.01, 8);
                    bar('trim', pC, pD, 0.01, 8);
                }
                return;
            }

            if (r.wallStyle === 'panoramic') {
                // Lower wainscot + tall observation glass + slim mullions + upper transom
                const dadoH = Math.min(0.62, inH * 0.25);
                const topBand = 0.14;
                const winBot = floorY + dadoH, winTop = ceilY - topBand, winH = winTop - winBot;
                boxAlong('cabin', 0, floorY + dadoH * 0.5, 0, span, dadoH, wallT * 0.92, 0.006);
                boxAlong('trim', 0, winBot + 0.02, 0, span, 0.04, wallT * 1.02, 0.004);
                boxAlong('trim', 0, winTop + topBand * 0.5, 0, span, topBand, wallT * 0.96, 0.006);
                boxAlong('glass', 0, winBot + winH * 0.5, 0, span - 0.04, winH - 0.02, 0.018, 0.002);
                // Center mullion on wider spans
                if (span > 1.35) boxAlong('trim', 0, winBot + winH * 0.5, 0, 0.036, winH, 0.042, 0.004);
                if (r.style === 'scifi' && r.details) {
                    boxAlong('light', 0, winBot + 0.045, wallT * 0.46, span - 0.1, 0.012, 0.008, 0.002);
                }
                return;
            }

            // Solid enclosed cabin wall with recessed architectural paneling & kickplate
            boxAlong('cabin', 0, floorY + inH * 0.5, 0, span, inH, wallT, 0.008);
            if (r.details) {
                // Baseboard kickplate & crown molding on interior side
                boxAlong('trim', 0, floorY + 0.06, wallT * 0.5 + 0.005, span - 0.04, 0.12, 0.01, 0.002);
                boxAlong('trim', 0, ceilY - 0.045, wallT * 0.5 + 0.006, span - 0.04, 0.09, 0.012, 0.003);
                // Vertical panel seams / wainscot stiles
                const panels = Math.max(2, Math.round(span / 0.65));
                const pw = (span - 0.12) / panels;
                for (let i = 0; i < panels; i++) {
                    const off = -span * 0.5 + 0.06 + (i + 0.5) * pw;
                    boxAlong('trim', off, floorY + inH * 0.48, wallT * 0.5 + 0.004, pw - 0.06, inH * 0.72, 0.008, 0.002);
                    boxAlong('cabin', off, floorY + inH * 0.48, wallT * 0.5 + 0.008, pw - 0.11, inH * 0.67, 0.006, 0.002);
                }
                if (r.style === 'scifi') {
                    boxAlong('light', 0, ceilY - 0.10, wallT * 0.5 + 0.01, span - 0.12, 0.014, 0.008, 0.002);
                }
            }
        };
        buildWall('back');
        buildWall('left');
        buildWall('right');

        // ── 4. Front Entrance Portal (Jambs & Header Transom) ───────────────
        const showPortal = !(r.wallStyle === 'open' && r.doorStyle === 'none' && r.indicatorStyle === 'none');
        if (showPortal) {
            const headerH = ceilY - (floorY + doorH);
            if (jambW > 0.06) {
                for (const sx of [-1, 1]) {
                    const jx = sx * (doorW * 0.5 + jambW * 0.5);
                    if (r.wallStyle === 'cage') {
                        box('trim', [jx, floorY + inH * 0.5, frontZ - wallT * 0.5], [jambW, inH, wallT], 0.006);
                    } else {
                        box('cabin', [jx, floorY + inH * 0.5, frontZ - wallT * 0.5], [jambW, inH, wallT], 0.008);
                    }
                    // Inner doorway trim molding
                    box('trim', [sx * (doorW * 0.5 + 0.018), floorY + doorH * 0.5, frontZ - wallT * 0.5], [0.036, doorH, wallT + 0.016], 0.004);
                }
            }
            if (headerH > 0.04) {
                box('trim', [0, floorY + doorH + headerH * 0.5, frontZ - wallT * 0.5], [W, headerH, wallT + 0.014], 0.006);
            }
        }

        // ── 5. Roof / Ceiling, Lighting & Overhead Hoist Rig ────────────────
        const hasRoof = !(r.wallStyle === 'open' && r.hoistStyle === 'none' && !r.ceilingLight);
        if (hasRoof) {
            box('trim', [0, ceilY + roofT * 0.5, 0], [W + 0.02, roofT, D + 0.02], 0.012);
            if (r.wallStyle === 'panoramic' && r.style === 'scifi') {
                box('glass', [0, ceilY + roofT * 0.52, 0], [inW * 0.64, roofT * 0.72, inD * 0.64], 0.008);
            }
        }
        // Interior Ceiling Light fixture
        if (r.ceilingLight && hasRoof) {
            const ly = ceilY - 0.01;
            if (r.style === 'vintage') {
                // Ornate brass canopy + warm opal glass dome
                put('trim', CM.revolveOn(CM.frame([0, ly, 0], [1, 0, 0], [0, 0, 1]), 0, 0, [[0, 0], [0.16, 0], [0.14, 0.035], [0.11, 0.045], [0, 0.045]], 24));
                put('light', CM.revolveOn(CM.frame([0, ly - 0.04, 0], [1, 0, 0], [0, 0, 1]), 0, 0, [[0, 0], [0.11, 0], [0.125, 0.04], [0.10, 0.095], [0.05, 0.125], [0, 0.135]], 24));
            } else if (r.style === 'industrial') {
                // Caged bulkhead work lamp
                box('trim', [0, ly - 0.025, 0], [0.36, 0.045, 0.18], 0.008);
                box('light', [0, ly - 0.052, 0], [0.28, 0.038, 0.12], 0.012);
                if (r.details) {
                    for (const ox of [-0.11, 0, 0.11]) box('dark', [ox, ly - 0.056, 0], [0.012, 0.046, 0.14], 0.002);
                }
            } else if (r.style === 'scifi') {
                // Glowing recessed halo ring
                const lr = Math.min(inW, inD) * 0.3;
                put('trim', CM.revolveOn(CM.frame([0, ly - 0.022, 0], [1, 0, 0], [0, 0, -1]), 0, 0, [[lr * 0.78, 0], [lr * 1.06, 0], [lr * 1.06, 0.024], [lr * 0.78, 0.024], [lr * 0.78, 0]], 36));
                put('light', CM.revolveOn(CM.frame([0, ly - 0.026, 0], [1, 0, 0], [0, 0, -1]), 0, 0, [[lr * 0.84, 0], [lr, 0], [lr, 0.014], [lr * 0.84, 0.014], [lr * 0.84, 0]], 36));
            } else {
                // Modern flush recessed backlit light panel(s)
                box('trim', [0, ly - 0.012, 0], [inW * 0.68, 0.022, inD * 0.56], 0.006);
                box('light', [0, ly - 0.022, 0], [inW * 0.62, 0.014, inD * 0.50], 0.004);
            }
        }

        // Overhead Hoist Rigging
        const roofTop = H;
        if (r.hoistStyle === 'cables') {
            // Crosshead steel beam + grooved traction pulley sheave + braided hoist cables
            box('trim', [0, roofTop + 0.055, 0], [W * 0.92, 0.09, 0.16], 0.008);
            for (const sx of [-1, 1]) {
                box('metal', [sx * (W * 0.44), roofTop + 0.06, 0], [0.06, 0.12, 0.22], 0.004);
                box('dark', [sx * (W * 0.5 + 0.025), H * 0.5, 0], [0.05, 0.18, 0.10], 0.004); // side guide shoes
            }
            const wheelR = 0.16;
            put('metal', CM.revolveOn(CM.frame([0, roofTop + 0.19, -0.04], [0, 1, 0], [1, 0, 0]), 0, 0, [[0, 0], [wheelR, 0], [wheelR, 0.025], [wheelR * 0.82, 0.04], [wheelR, 0.055], [wheelR, 0.08], [0, 0.08]], 28));
            for (const sz of [-0.055, 0.055]) box('trim', [0, roofTop + 0.14, sz], [0.16, 0.16, 0.022], 0.004);
            for (const cx of [-0.035, 0, 0.035]) {
                bar('metal', [cx, roofTop + 0.22, 0], [cx, roofTop + 0.72, 0], 0.008, 10);
            }
        } else if (r.hoistStyle === 'piston') {
            // Heavy vertical side guide-rail shoes & hydraulic yoke
            for (const sx of [-1, 1]) {
                box('metal', [sx * (W * 0.5 + 0.035), H * 0.5, 0], [0.07, H * 0.92, 0.11], 0.006);
                for (const y of [floorY + 0.12, ceilY - 0.12]) {
                    box('dark', [sx * (W * 0.5 + 0.04), y, 0], [0.09, 0.16, 0.15], 0.006);
                }
            }
            box('trim', [0, roofTop + 0.045, 0], [W + 0.12, 0.08, 0.14], 0.008);
        } else if (r.hoistStyle === 'grav') {
            // Sci-fi magnetic stabilizer fins + glowing roof grav-ring
            const rr = Math.min(W, D) * 0.34;
            put('trim', CM.revolveOn(CM.frame([0, roofTop + 0.01, 0], [1, 0, 0], [0, 0, -1]), 0, 0, [[rr * 0.76, 0], [rr, 0], [rr * 0.94, 0.06], [rr * 0.80, 0.06], [rr * 0.76, 0]], 36));
            put('light', CM.revolveOn(CM.frame([0, roofTop + 0.055, 0], [1, 0, 0], [0, 0, -1]), 0, 0, [[rr * 0.82, 0], [rr * 0.92, 0], [rr * 0.92, 0.018], [rr * 0.82, 0.018], [rr * 0.82, 0]], 36));
            for (const sx of [-1, 1]) {
                box('trim', [sx * (W * 0.5 + 0.03), H * 0.5, 0], [0.05, H * 0.65, 0.14], 0.01);
                box('light', [sx * (W * 0.5 + 0.056), H * 0.5, 0], [0.012, H * 0.56, 0.022], 0.003);
            }
        }

        // ── 6. Doors (Named parts + rigged bones + exportable Doors open / Doors close animations) ──
        const leafW = doorW * 0.5 - 0.004;
        const slideTravel = Math.min(leafW * 0.96, Math.max(0.22, jambW + leafW * 0.55));
        const openNow = r.doorOpen;
        const doorPivots = {};
        const doorPreviewClips = [];
        const SCISSOR_MIN = 0.10, IND_MIN = 0.075, FIELD_MIN = 0.04;
        const doorScaleNow = minFrac => 1 - openNow * (1 - minFrac);

        if (r.doorStyle === 'sliding') {
            const leafT = 0.036;
            const buildLeaf = (sgn, bone, prefix) => {
                const shift = sgn * slideTravel * openNow;
                const cx = sgn * (leafW * 0.5 + 0.002) + shift;
                const cy = floorY + doorH * 0.5;
                doorPivots[prefix] = [sgn * doorW * 0.5, cy, doorZ];
                boxNamed(prefix, 'door', [cx, cy, doorZ], [leafW, doorH - 0.016, leafT], 0.006, bone);
                // Center meeting astragal bumper
                boxNamed(`${prefix} dark`, 'dark', [cx - sgn * (leafW * 0.5 - 0.008), cy, doorZ], [0.016, doorH - 0.02, leafT + 0.004], 0.002, bone);
                // Optional vision window slit in panoramic/scifi/modern doors
                if (r.wallStyle === 'panoramic' || r.style === 'scifi') {
                    const ww = Math.min(leafW * 0.45, 0.22), wh = doorH * 0.58;
                    boxNamed(`${prefix} trim`, 'trim', [cx, cy + 0.08, doorZ], [ww + 0.03, wh + 0.03, leafT + 0.008], 0.004, bone);
                    boxNamed(`${prefix} glass`, 'glass', [cx, cy + 0.08, doorZ], [ww, wh, leafT + 0.012], 0.002, bone);
                }
                if (r.style === 'scifi' && r.details) {
                    boxNamed(`${prefix} light`, 'light', [cx - sgn * (leafW * 0.36), cy, doorZ + leafT * 0.52], [0.012, doorH * 0.76, 0.006], 0.002, bone);
                }
            };
            buildLeaf(-1, doorLeftBone, 'Door left');
            buildLeaf(1, doorRightBone, 'Door right');
        } else if (r.doorStyle === 'scissor') {
            // Classic accordion brass/iron lattice gate collapsing cleanly into the left jamb
            const fracNow = doorScaleNow(SCISSOR_MIN);
            const spanNow = doorW * fracNow;
            const leftX = -doorW * 0.5;
            const pickets = Math.max(5, Math.round(doorW * 6));
            const topY = floorY + doorH - 0.04, botY = floorY + 0.04;
            doorPivots['Door gate'] = [leftX, floorY + doorH * 0.5, doorZ];
            boxNamed('Door gate', 'trim', [leftX + spanNow * 0.5, topY, doorZ], [spanNow, 0.032, 0.032], 0.004, doorGateBone);
            boxNamed('Door gate', 'trim', [leftX + spanNow * 0.5, botY, doorZ], [spanNow, 0.028, 0.028], 0.004, doorGateBone);
            for (let i = 0; i <= pickets; i++) {
                const x = leftX + (i / pickets) * spanNow;
                boxNamed('Door gate', 'trim', [x, floorY + doorH * 0.5, doorZ], [0.016, doorH - 0.08, 0.018], 0.002, doorGateBone);
                if (i < pickets && r.details) {
                    const nx = leftX + ((i + 1) / pickets) * spanNow;
                    for (let tier = 0; tier < 3; tier++) {
                        const y0 = botY + 0.1 + tier * ((doorH - 0.28) / 3);
                        const y1 = y0 + (doorH - 0.28) / 3;
                        barNamed('Door gate', 'trim', [x, y0, doorZ], [nx, y1, doorZ], 0.007, 8, doorGateBone);
                        barNamed('Door gate', 'trim', [x, y1, doorZ], [nx, y0, doorZ], 0.007, 8, doorGateBone);
                    }
                }
            }
            // Brass latch handle on leading edge
            boxNamed('Door gate metal', 'metal', [leftX + spanNow, floorY + 1.02, doorZ + 0.028], [0.028, 0.18, 0.032], 0.006, doorGateBone);
        } else if (r.doorStyle === 'industrial') {
            // Overhead-retracting industrial freight gate: lifts cleanly into the top header so the floor threshold is 100% walk-in clear!
            const fracNow = doorScaleNow(IND_MIN);
            const fullH = doorH - 0.02;
            const gateH = fullH * fracNow;
            const topEdge = floorY + doorH;
            const botEdge = topEdge - gateH;
            doorPivots['Door gate'] = [0, topEdge, doorZ];
            // Upper steel lintel header bar & heavy lower safety bumper beam with hazard stripes
            const lipH = Math.min(0.065, gateH * 0.42);
            boxNamed('Door gate', 'door', [0, topEdge - lipH * 0.5, doorZ], [doorW - 0.02, lipH, 0.044], 0.005, doorGateBone);
            boxNamed('Door gate', 'door', [0, botEdge + lipH * 0.5, doorZ], [doorW - 0.02, lipH, 0.046], 0.005, doorGateBone);
            const stripes = Math.max(4, Math.round(doorW * 4));
            const sw = (doorW - 0.06) / stripes;
            for (let i = 0; i < stripes; i++) {
                const sx = -(doorW - 0.06) * 0.5 + (i + 0.5) * sw;
                boxNamed(i % 2 === 0 ? 'Door gate accent' : 'Door gate dark', i % 2 === 0 ? 'accent' : 'dark', [sx, botEdge + lipH * 0.5, doorZ + 0.024], [sw * 0.94, lipH * 0.72, 0.008], 0.001, doorGateBone);
            }
            // Heavy side stiles & industrial mesh grille bars spanning between top and bottom beams
            const midH = Math.max(0.01, gateH - lipH * 1.4);
            const midY = (topEdge + botEdge) * 0.5;
            for (const sgn of [-1, 1]) {
                boxNamed('Door gate trim', 'trim', [sgn * (doorW * 0.5 - 0.028), midY, doorZ], [0.036, midH, 0.04], 0.004, doorGateBone);
            }
            const bars = Math.max(5, Math.round(doorW / 0.18));
            for (let i = 1; i < bars; i++) {
                const bx = -doorW * 0.5 + (i / bars) * doorW;
                boxNamed('Door gate trim', 'trim', [bx, midY, doorZ], [0.016, midH, 0.022], 0.002, doorGateBone);
            }
            if (midH > 0.25) {
                const rails = Math.max(1, Math.min(4, Math.round(midH / 0.42)));
                for (let j = 1; j <= rails; j++) {
                    const ry = botEdge + lipH * 0.7 + (j / (rails + 1)) * midH;
                    boxNamed('Door gate trim', 'trim', [0, ry, doorZ], [doorW - 0.06, 0.020, 0.028], 0.002, doorGateBone);
                }
            }
        } else if (r.doorStyle === 'forcefield') {
            // Sci-fi emitter pylons + overhead retracting translucent energy barrier
            for (const sx of [-1, 1]) {
                box('trim', [sx * (doorW * 0.5 - 0.02), floorY + doorH * 0.5, doorZ], [0.045, doorH - 0.04, 0.055], 0.008);
                box('light', [sx * (doorW * 0.5 - 0.044), floorY + doorH * 0.5, doorZ], [0.012, doorH - 0.14, 0.018], 0.003);
            }
            const fracNow = doorScaleNow(FIELD_MIN);
            const fullH = doorH - 0.08;
            const fieldH = fullH * fracNow;
            const topEdge = floorY + doorH - 0.04;
            doorPivots['Door barrier'] = [0, topEdge, doorZ];
            boxNamed('Door barrier', 'energy', [0, topEdge - fieldH * 0.5, doorZ], [doorW - 0.1, fieldH, 0.014], 0.002, doorGateBone);
        }

        // Preview-only door open/close loop when "Animate doors" is ticked (exported game uses on-demand Doors open / Doors close rules!)
        if (r.animateDoors && r.doorStyle !== 'none') {
            const LOOP = 3.6, times = Float32Array.from({ length: 73 }, (_, i) => (i / 72) * LOOP);
            const ease = x => x * x * (3 - 2 * x);
            const phaseAt = t => {
                const u = t / LOOP;
                return u < 0.35 ? ease(u / 0.35) : u < 0.55 ? 1 : u < 0.9 ? ease(1 - (u - 0.55) / 0.35) : 0;
            };
            if (r.doorStyle === 'sliding') {
                const baseX = slideTravel * openNow;
                const makeTrack = (boneIdx, sgn) => ({
                    bone: boneIdx,
                    path: 'translation',
                    times,
                    values: Float32Array.from(Array.from(times).flatMap(t => {
                        const dx = sgn * (slideTravel * (1 - phaseAt(t)) - baseX);
                        return [sgn * doorW * 0.5 + dx, floorY + doorH * 0.5, doorZ];
                    }))
                });
                doorPreviewClips.push({ id: 'doorCycle', name: 'Door cycle', times, tracks: [makeTrack(doorLeftBone, -1), makeTrack(doorRightBone, 1)] });
            } else {
                const minFrac = r.doorStyle === 'scissor' ? SCISSOR_MIN : r.doorStyle === 'industrial' ? IND_MIN : FIELD_MIN;
                const nowFrac = doorScaleNow(minFrac);
                const horiz = r.doorStyle === 'scissor';
                doorPreviewClips.push({
                    id: 'doorCycle',
                    name: 'Door cycle',
                    times,
                    tracks: [{
                        bone: doorGateBone,
                        path: 'scale',
                        times,
                        values: Float32Array.from(Array.from(times).flatMap(t => {
                            const targetFrac = minFrac + (1 - minFrac) * phaseAt(t);
                            const ratio = targetFrac / nowFrac;
                            return horiz ? [ratio, 1, 1] : [1, ratio, 1];
                        }))
                    }]
                });
            }
        }

        // ── 7. Interior Controls & Buttons ──────────────────────────────────
        const buildControlStation = (place) => {
            if (r.controlStyle === 'none') return;
            const isPedestal = place === 'pedestal';
            const sideSign = place === 'left' ? -1 : 1;
            const ctrlY = floorY + 1.12;
            const wallInX = sideSign * (W * 0.5 - wallT - 0.016);
            const ctrlZ = isPedestal ? backZ + wallT + 0.38 : frontZ - wallT - 0.28;

            // Frame facing inward toward the rider
            const faceNormal = isPedestal ? [0, 0, 1] : [-sideSign, 0, 0];
            const faceU = isPedestal ? [1, 0, 0] : [0, 0, sideSign];
            const faceV = [0, 1, 0];
            const panelOrigin = isPedestal ? [0, ctrlY, ctrlZ + 0.04] : [wallInX, ctrlY, ctrlZ];

            if (isPedestal) {
                // Sleek freestanding control column rising from the cab floor
                box('trim', [0, floorY + 0.025, ctrlZ], [0.28, 0.05, 0.24], 0.008);
                box('trim', [0, floorY + 0.54, ctrlZ], [0.16, 1.02, 0.12], 0.014);
            }

            const placeBoxOnFace = (kind, offU, offV, offN, su, sv, sn, b = 0.004) => {
                const p = [
                    panelOrigin[0] + faceU[0] * offU + faceV[0] * offV + faceNormal[0] * offN,
                    panelOrigin[1] + faceU[1] * offU + faceV[1] * offV + faceNormal[1] * offN,
                    panelOrigin[2] + faceU[2] * offU + faceV[2] * offV + faceNormal[2] * offN
                ];
                const size = isPedestal ? [su, sv, sn] : [sn, sv, su];
                box(kind, p, size, b);
            };
            const placeCylOnFace = (kind, offU, offV, offN, rad, len, seg = 16) => {
                const o = [
                    panelOrigin[0] + faceU[0] * offU + faceV[0] * offV + faceNormal[0] * offN,
                    panelOrigin[1] + faceU[1] * offU + faceV[1] * offV + faceNormal[1] * offN,
                    panelOrigin[2] + faceU[2] * offU + faceV[2] * offV + faceNormal[2] * offN
                ];
                cyl(kind, o, faceU, faceV, rad, len, seg);
            };

            if (r.controlStyle === 'buttons') {
                const cols = 2, rows = Math.ceil(r.buttonCount / cols);
                const panelW = 0.22, panelH = Math.max(0.42, 0.22 + rows * 0.056 + (r.emergencyStop ? 0.09 : 0));
                placeBoxOnFace('metal', 0, 0, 0.006, panelW, panelH, 0.022, 0.005);
                placeBoxOnFace('dark', 0, 0, 0.016, panelW - 0.024, panelH - 0.024, 0.006, 0.003);
                // Small top status readout slit
                placeBoxOnFace('light', 0, panelH * 0.5 - 0.052, 0.02, panelW * 0.58, 0.036, 0.006, 0.002);
                // Floor push-button grid (collar + glowing center lens)
                const gridTop = panelH * 0.5 - 0.115;
                for (let i = 0; i < r.buttonCount; i++) {
                    const col = i % cols, row = Math.floor(i / cols);
                    const u = (col - 0.5) * 0.068;
                    const v = gridTop - row * 0.054;
                    placeCylOnFace('metal', u, v, 0.017, 0.019, 0.012, 16);
                    placeCylOnFace(i === 0 ? 'light' : 'accent', u, v, 0.026, 0.013, 0.006, 14);
                }
                // Door open / close buttons + optional E-stop mushroom button
                const botV = -panelH * 0.5 + (r.emergencyStop ? 0.115 : 0.055);
                for (const du of [-0.045, 0.045]) {
                    placeCylOnFace('metal', du, botV, 0.017, 0.016, 0.010, 14);
                    placeCylOnFace('light', du, botV, 0.025, 0.010, 0.005, 12);
                }
                if (r.emergencyStop) {
                    const ev = -panelH * 0.5 + 0.052;
                    placeBoxOnFace('accent', 0, ev, 0.018, 0.068, 0.052, 0.008, 0.004);
                    placeCylOnFace('danger', 0, ev, 0.022, 0.018, 0.018, 16);
                }
            } else if (r.controlStyle === 'touch') {
                const pw = 0.24, ph = 0.48;
                placeBoxOnFace('trim', 0, 0, 0.008, pw + 0.028, ph + 0.028, 0.022, 0.008);
                const F = CM.frame(add(panelOrigin, scale(faceNormal, 0.020)), faceU, faceV);
                const plate = CM.plate(F, 0, 0, pw, ph, 0.003);
                put('panelScreen', plate);
                // Side accent light strips
                for (const su of [-1, 1]) placeBoxOnFace('light', su * (pw * 0.5 + 0.01), 0, 0.016, 0.008, ph * 0.86, 0.008, 0.002);
                if (r.emergencyStop) {
                    placeBoxOnFace('trim', 0, -ph * 0.5 - 0.048, 0.008, 0.10, 0.072, 0.02, 0.005);
                    placeCylOnFace('danger', 0, -ph * 0.5 - 0.048, 0.018, 0.020, 0.018, 16);
                }
            } else if (r.controlStyle === 'holo') {
                const pw = 0.26, ph = 0.44;
                // Emitter base bracket projecting floating holographic screen
                placeBoxOnFace('trim', 0, -ph * 0.5 - 0.03, 0.028, pw * 0.78, 0.055, 0.065, 0.01);
                placeBoxOnFace('light', 0, -ph * 0.5, 0.042, pw * 0.62, 0.014, 0.022, 0.004);
                const F = CM.frame(add(panelOrigin, scale(faceNormal, 0.068)), faceU, faceV);
                const holoPlate = CM.plate(F, 0, 0, pw, ph, 0.002);
                put('holoScreen', holoPlate);
                for (const sv of [-1, 1]) placeBoxOnFace('light', 0, sv * (ph * 0.5 + 0.012), 0.068, pw * 0.92, 0.008, 0.006, 0.002);
                if (r.emergencyStop) {
                    placeCylOnFace('danger', 0, -ph * 0.5 - 0.03, 0.060, 0.018, 0.016, 16);
                }
            } else if (r.controlStyle === 'lever') {
                // Classic brass operator quadrant controller + spoked handle + mahogany grip knob
                placeBoxOnFace('trim', 0, 0, 0.018, 0.24, 0.30, 0.045, 0.01);
                placeBoxOnFace('dark', 0, 0.02, 0.040, 0.18, 0.18, 0.010, 0.004);
                // Semicircular brass quadrant arc with notched stops
                for (let k = 0; k < 5; k++) {
                    const a = -0.75 + (k / 4) * 1.5;
                    placeCylOnFace('metal', Math.sin(a) * 0.072, Math.cos(a) * 0.072 - 0.02, 0.044, 0.008, 0.012, 10);
                }
                // Central pivot hub + angled lever arm + turned wooden grip
                placeCylOnFace('metal', 0, -0.02, 0.040, 0.036, 0.036, 20);
                const hub = add(panelOrigin, scale(faceNormal, 0.066));
                const armEnd = [
                    hub[0] + faceU[0] * 0.055 + faceV[0] * 0.145 + faceNormal[0] * 0.035,
                    hub[1] - 0.02 + faceV[1] * 0.145,
                    hub[2] + faceU[2] * 0.055 + faceV[2] * 0.145 + faceNormal[2] * 0.035
                ];
                bar('metal', [hub[0], hub[1] - 0.02, hub[2]], armEnd, 0.011, 12);
                cyl('cabin', armEnd, faceU, faceV, 0.022, 0.055, 16);
                // Antique brass call bell button underneath
                placeCylOnFace('metal', -0.055, -0.105, 0.042, 0.016, 0.014, 14);
                placeCylOnFace('light', 0.055, -0.105, 0.042, 0.014, 0.010, 14);
            } else if (r.controlStyle === 'industrial') {
                // Heavy bolted steel control box + armored conduit + chunky colored switches + oversized E-Stop
                placeBoxOnFace('trim', 0, 0, 0.032, 0.24, 0.36, 0.072, 0.008);
                placeBoxOnFace('dark', 0, 0.04, 0.068, 0.19, 0.20, 0.008, 0.003);
                // Vertical steel conduit pipe rising up the wall
                const topConduit = add(panelOrigin, scale(faceNormal, 0.025));
                bar('metal', [topConduit[0], ctrlY + 0.18, topConduit[2]], [topConduit[0], ceilY - 0.02, topConduit[2]], 0.015, 12);
                // Chunky UP (green/accent) & DOWN (amber) buttons + pilot lamps
                placeCylOnFace('metal', -0.045, 0.09, 0.070, 0.024, 0.014, 14);
                placeCylOnFace('light', -0.045, 0.09, 0.082, 0.017, 0.010, 14);
                placeCylOnFace('metal', 0.045, 0.09, 0.070, 0.024, 0.014, 14);
                placeCylOnFace('accent', 0.045, 0.09, 0.082, 0.017, 0.010, 14);
                // Guarded toggle switches
                for (const su of [-0.045, 0.045]) {
                    placeBoxOnFace('metal', su, 0.00, 0.074, 0.026, 0.042, 0.012, 0.002);
                    placeCylOnFace('trim', su, 0.00, 0.080, 0.006, 0.022, 10);
                }
                if (r.emergencyStop) {
                    placeBoxOnFace('accent', 0, -0.105, 0.070, 0.11, 0.085, 0.012, 0.004);
                    placeCylOnFace('danger', 0, -0.105, 0.080, 0.028, 0.026, 18);
                }
            }
        };

        if (r.controlStyle !== 'none') {
            if (r.controlSide === 'both') { buildControlStation('left'); buildControlStation('right'); }
            else buildControlStation(r.controlSide);
        }

        // Exterior hall call button plate on front right jamb
        if (r.callPanel && showPortal && jambW >= 0.12) {
            const jx = doorW * 0.5 + jambW * 0.5;
            const cy = floorY + 1.12;
            const cz = frontZ + 0.008;
            box('metal', [jx, cy, cz], [0.11, 0.21, 0.018], 0.004);
            box('dark', [jx, cy, cz + 0.008], [0.085, 0.18, 0.006], 0.002);
            for (const dy of [0.042, -0.042]) {
                cyl('metal', [jx, cy + dy, cz + 0.010], [1, 0, 0], [0, 1, 0], 0.020, 0.008, 16);
                cyl(dy > 0 ? 'light' : 'accent', [jx, cy + dy, cz + 0.017], [1, 0, 0], [0, 1, 0], 0.013, 0.005, 14);
            }
        }

        // ── 8. Overhead Floor Indicator (Header Transom) ────────────────────
        if (r.indicatorStyle !== 'none' && showPortal) {
            const iy = Math.min(ceilY - 0.06, floorY + doorH + Math.max(0.09, (ceilY - floorY - doorH) * 0.5));
            const iz = frontZ + 0.014;
            if (r.indicatorStyle === 'digital') {
                const iw = Math.min(doorW * 0.56, 0.54), ih = 0.14;
                box('trim', [0, iy, iz], [iw + 0.036, ih + 0.032, 0.032], 0.006);
                const F = CM.frame([0, iy, iz + 0.018], [1, 0, 0], [0, 1, 0]);
                put('indicatorScreen', CM.plate(F, 0, 0, iw, ih, 0.003));
                textures['elevator-indicator.png'] = paintIndicatorTexture(r.floorText, r.accent);
            } else if (r.indicatorStyle === 'dial') {
                // Iconic vintage brass semicircular mechanical pointer dial
                const rad = Math.min(0.24, Math.max(0.14, (ceilY - floorY - doorH) * 0.65));
                const baseDialY = floorY + doorH + 0.02;
                const steps = 16;
                for (let i = 0; i < steps; i++) {
                    const a0 = (i / steps) * Math.PI, a1 = ((i + 1) / steps) * Math.PI;
                    const p0 = [Math.cos(a0) * rad, baseDialY + Math.sin(a0) * rad, iz + 0.012];
                    const p1 = [Math.cos(a1) * rad, baseDialY + Math.sin(a1) * rad, iz + 0.012];
                    bar('trim', p0, p1, 0.014, 10);
                }
                box('trim', [0, baseDialY, iz + 0.01], [rad * 2.08, 0.028, 0.032], 0.004);
                box('dark', [0, baseDialY + rad * 0.44, iz + 0.004], [rad * 1.72, rad * 0.86, 0.014], 0.006);
                // Radial floor tick studs
                for (let k = 0; k < 5; k++) {
                    const a = 0.25 + (k / 4) * (Math.PI - 0.5);
                    cyl(k === 1 ? 'light' : 'metal', [Math.cos(a) * rad * 0.78, baseDialY + Math.sin(a) * rad * 0.78, iz + 0.012], [1, 0, 0], [0, 1, 0], 0.010, 0.012, 10);
                }
                // Pivot hub + brass pointer arrow
                cyl('metal', [0, baseDialY + 0.016, iz + 0.012], [1, 0, 0], [0, 1, 0], 0.022, 0.024, 16);
                bar('light', [0, baseDialY + 0.016, iz + 0.028], [Math.cos(2.15) * rad * 0.72, baseDialY + Math.sin(2.15) * rad * 0.72, iz + 0.028], 0.008, 10);
            } else if (r.indicatorStyle === 'segmented') {
                // Retro row of numbered floor lamps
                const n = Math.min(8, Math.max(4, r.buttonCount));
                const bw = Math.min(doorW * 0.78, n * 0.095 + 0.06);
                box('trim', [0, iy, iz], [bw, 0.11, 0.032], 0.006);
                for (let i = 0; i < n; i++) {
                    const x = -bw * 0.5 + 0.06 + (i / Math.max(1, n - 1)) * (bw - 0.12);
                    cyl('dark', [x, iy, iz + 0.014], [1, 0, 0], [0, 1, 0], 0.024, 0.010, 14);
                    cyl(i === 0 ? 'light' : 'accent', [x, iy, iz + 0.022], [1, 0, 0], [0, 1, 0], 0.017, 0.008, 14);
                }
            }
        }

        // ── 9. Interior Handrail & Back Mirror ──────────────────────────────
        if (r.handrail && r.wallStyle !== 'open') {
            const ry = floorY + 0.90;
            const off = 0.065;
            const leftX = -inW * 0.5 + off, rightX = inW * 0.5 - off, bZ = backZ + wallT + off;
            const endZ = frontZ - wallT - 0.14;
            bar('metal', [leftX, ry, bZ], [rightX, ry, bZ], 0.018, 14);
            bar('metal', [leftX, ry, bZ], [leftX, ry, endZ], 0.018, 14);
            bar('metal', [rightX, ry, bZ], [rightX, ry, endZ], 0.018, 14);
            if (r.details) {
                for (const bx of [leftX + 0.18, 0, rightX - 0.18]) bar('trim', [bx, ry, bZ], [bx, ry, backZ + wallT], 0.01, 10);
                for (const sz of [bZ + 0.24, endZ - 0.14]) {
                    bar('trim', [leftX, ry, sz], [-inW * 0.5, ry, sz], 0.01, 10);
                    bar('trim', [rightX, ry, sz], [inW * 0.5, ry, sz], 0.01, 10);
                }
            }
        }
        if (r.mirror && r.wallStyle === 'solid') {
            const mw = inW * 0.68, mh = Math.min(1.05, inH * 0.44);
            const my = floorY + 1.02 + mh * 0.5;
            const mz = backZ + wallT + 0.012;
            box('trim', [0, my, mz], [mw + 0.06, mh + 0.06, 0.022], 0.005);
            box('mirror', [0, my, mz + 0.011], [mw, mh, 0.008], 0.002);
        }

        // Paint touch/holo keypad texture if used
        if (groups.has('Elevator panelScreen') || groups.has('Elevator holoScreen')) {
            textures['elevator-panel.png'] = paintPanelTexture(r.floorText, r.buttonCount, r.accent);
        }

        // ── 10. Assemble PBR Parts ──────────────────────────────────────────
        const cabinMetal = r.finish === 'metal' ? 0.78 : r.finish === 'painted' ? 0.28 : r.finish === 'composite' ? 0.18 : 0.04;
        const trimMetal = r.style === 'vintage' ? 0.88 : r.style === 'modern' ? 0.72 : 0.62;
        const MAT = {
            cabin: { color: r.color, roughness: r.roughness, metalness: cabinMetal },
            door: { color: r.style === 'modern' ? '#cfd6dc' : r.color, roughness: Math.max(0.16, r.roughness * 0.85), metalness: r.style === 'vintage' ? 0.55 : Math.max(0.45, cabinMetal) },
            trim: { color: r.trim, roughness: Math.max(0.18, r.roughness * 0.75), metalness: trimMetal },
            floor: { color: r.floor, roughness: Math.min(0.88, r.roughness + 0.22), metalness: r.style === 'industrial' ? 0.55 : 0.08 },
            metal: { color: r.style === 'vintage' ? '#d0a850' : '#c4ccd4', roughness: 0.24, metalness: 0.88 },
            dark: { color: '#1b2027', roughness: 0.52, metalness: 0.35 },
            accent: { color: r.accent, roughness: 0.35, metalness: 0.15, emissive: r.accent, emissiveIntensity: 0.35 },
            light: { color: r.accent, roughness: 0.2, metalness: 0.05, emissive: r.accent, emissiveIntensity: 1.55 },
            danger: { color: '#d83028', roughness: 0.28, metalness: 0.12, emissive: '#a01812', emissiveIntensity: 0.35 },
            glass: { color: '#a8d4e8', roughness: 0.08, metalness: 0.1, alphaMode: 'BLEND', opacity: 0.36 },
            energy: { color: r.accent, roughness: 0.1, metalness: 0, emissive: r.accent, emissiveIntensity: 1.4, alphaMode: 'BLEND', opacity: 0.42 },
            mirror: { color: '#dce6ee', roughness: 0.06, metalness: 0.96 },
            indicatorScreen: { color: '#ffffff', texture: 'elevator-indicator.png', roughness: 0.18, metalness: 0.05, emissive: '#ffffff', emissiveIntensity: 0.85 },
            panelScreen: { color: '#ffffff', texture: 'elevator-panel.png', roughness: 0.2, metalness: 0.05, emissive: '#ffffff', emissiveIntensity: 0.75 },
            holoScreen: { color: '#ffffff', texture: 'elevator-panel.png', roughness: 0.15, metalness: 0, emissive: r.accent, emissiveIntensity: 1.1, alphaMode: 'BLEND', opacity: 0.82, doubleSided: true }
        };

        const parts = [];
        for (const [partName, list] of groups) {
            const matKind = partMat.get(partName) || 'cabin';
            const merged = CM.merge(list);
            parts.push(Object.assign({ name: partName }, merged, MAT[matKind] || MAT.cabin));
        }

        Surface.apply(parts, textures, p => {
            const matKind = partMat.get(p.name);
            if (matKind === 'cabin') return r.finish === 'wood' ? 'wood' : 'metal';
            if (matKind === 'floor') return r.style === 'vintage' ? 'wood' : 'metal';
            if (matKind === 'door' || matKind === 'trim' || matKind === 'metal') return 'metal';
            return null;
        });

        // Ground exact bottom at y = 0
        let low = Infinity, high = -Infinity;
        for (const p of parts) for (let i = 1; i < p.positions.length; i += 3) {
            low = Math.min(low, p.positions[i]);
            high = Math.max(high, p.positions[i]);
        }
        const modelHeight = Math.max(0.5, high - low);
        if (Number.isFinite(low)) {
            for (const p of parts) for (let i = 1; i < p.positions.length; i += 3) p.positions[i] -= low;
            for (const b of bones) b.head[1] -= low;
            for (const clip of doorPreviewClips) for (const tr of clip.tracks) if (tr.path === 'translation') for (let i = 1; i < tr.values.length; i += 3) tr.values[i] -= low;
        }

        // Build model.json sidecar: named door pivots + on-demand "Doors open" / "Doors close" pose rules + ceiling light
        const sidecarExtra = {};
        const pivots = {};
        const animations = [];
        const round4 = v => Math.round(v * 1e4) / 1e4;
        const pivotFor = prefix => {
            const p = doorPivots[prefix];
            return p ? [round4(p[0]), round4(p[1] - (Number.isFinite(low) ? low : 0)), round4(p[2])] : null;
        };
        for (const prefix of Object.keys(doorPivots)) {
            const pv = pivotFor(prefix);
            if (!pv) continue;
            for (const part of parts) if (part.name === prefix || part.name.startsWith(prefix + ' ')) pivots[part.name] = pv;
        }
        if (r.doorStyle === 'sliding') {
            // Runtime pose `move` is authored against the 3-tile reference height (MOVE_REFERENCE_TILES = 3)
            const toMove = meters => round4(meters * (3 / modelHeight));
            for (const [prefix, sgn] of [['Door left', -1], ['Door right', 1]]) {
                const openDx = toMove(sgn * slideTravel * (1 - openNow));
                const closeDx = toMove(-sgn * slideTravel * openNow);
                animations.push(
                    { name: 'Doors open', type: 'pose', trigger: 'action', part: prefix, period: 40, stay: true, keys: [{ at: 0, rotate: [0, 0, 0], move: [closeDx, 0, 0] }, { at: 1, rotate: [0, 0, 0], move: [openDx, 0, 0], ease: 'out' }] },
                    { name: 'Doors close', type: 'pose', trigger: 'action', part: prefix, period: 40, stay: true, keys: [{ at: 0, rotate: [0, 0, 0], move: [openDx, 0, 0] }, { at: 1, rotate: [0, 0, 0], move: [closeDx, 0, 0], ease: 'in' }] }
                );
            }
        } else if (r.doorStyle === 'scissor' || r.doorStyle === 'industrial' || r.doorStyle === 'forcefield') {
            const prefix = r.doorStyle === 'forcefield' ? 'Door barrier' : 'Door gate';
            const minFrac = r.doorStyle === 'scissor' ? SCISSOR_MIN : r.doorStyle === 'industrial' ? IND_MIN : FIELD_MIN;
            const nowFrac = doorScaleNow(minFrac);
            const openRatio = round4(minFrac / nowFrac);
            const closeRatio = round4(1 / nowFrac);
            const openResize = r.doorStyle === 'scissor' ? [openRatio, 1, 1] : [1, openRatio, 1];
            const closeResize = r.doorStyle === 'scissor' ? [closeRatio, 1, 1] : [1, closeRatio, 1];
            animations.push(
                { name: 'Doors open', type: 'pose', trigger: 'action', part: prefix, period: 40, stay: true, keys: [{ at: 0, rotate: [0, 0, 0], resize: closeResize }, { at: 1, rotate: [0, 0, 0], resize: openResize, ease: 'out' }] },
                { name: 'Doors close', type: 'pose', trigger: 'action', part: prefix, period: 40, stay: true, keys: [{ at: 0, rotate: [0, 0, 0], resize: openResize }, { at: 1, rotate: [0, 0, 0], resize: closeResize, ease: 'in' }] }
            );
        }
        if (groups.has('Elevator holoScreen')) {
            animations.push({ name: 'Holo glow', type: 'glow', part: 'Elevator holoScreen', trigger: 'always', mode: 'pulse', period: 90, min: 0.7, max: 1.25 });
        }
        if (Object.keys(pivots).length) sidecarExtra.pivots = pivots;
        if (animations.length) sidecarExtra.animations = animations;

        if (r.ceilingLight && r.castsLight && hasRoof) {
            const lightColor = r.style === 'vintage' ? '#ffd89a' : r.style === 'industrial' ? '#ffdfa0' : r.style === 'scifi' ? r.accent : '#eef6ff';
            sidecarExtra.effects = [{
                type: 'light',
                trigger: 'always',
                anchor: { mode: 'offset', offset: [0, Math.round((ceilY - low - 0.18) * 1000) / 1000, 0] },
                light: { color: lightColor, intensity: 1.1, radius: Math.round(Math.max(W, D) * 2.2 * 100) / 100 }
            }];
        }

        const result = {
            kind: 'elevator',
            recipe: r,
            parts,
            textures,
            triangles: parts.reduce((n, p) => n + p.index.length / 3, 0),
            bones,
            clips: [],
            previewClips: doorPreviewClips,
            height: modelHeight,
            cloth: null,
            sidecarExtra: Object.keys(sidecarExtra).length ? sidecarExtra : undefined
        };
        return result;
    }

    function random(seed, recipe, scope = 'all') {
        const r = normalize(recipe);
        const rand = Paint.random(seed);
        const all = scope === 'all';
        const choose = list => list[Math.floor(rand() * list.length)][0];
        if (all || scope === 'shape') {
            r.width = +(1.5 + rand() * 1.4).toFixed(2);
            r.height = +(2.35 + rand() * 0.85).toFixed(2);
            r.depth = +(1.5 + rand() * 1.2).toFixed(2);
            r.wallStyle = choose(WALL_STYLES);
            r.doorStyle = choose(DOOR_STYLES);
            r.doorOpen = +(0.25 + rand() * 0.75).toFixed(2);
            r.hoistStyle = choose(HOIST_STYLES);
        }
        if (all || scope === 'details') {
            r.style = choose(STYLES);
            if (all) Object.assign(r, styleLook(r.style));
            r.controlStyle = choose(CONTROL_STYLES);
            r.controlSide = choose(CONTROL_SIDES);
            r.buttonCount = 2 + Math.floor(rand() * 10);
            r.emergencyStop = rand() > 0.35;
            r.callPanel = rand() > 0.25;
            r.indicatorStyle = choose(INDICATOR_STYLES);
            r.handrail = rand() > 0.25;
            r.mirror = rand() > 0.55;
            r.ceilingLight = rand() > 0.15;
            r.details = rand() > 0.2;
        }
        if (all || scope === 'colors') {
            r.color = ['#b4bcc4', '#6e4226', '#5a6168', '#d8e0e8', '#7d8a96', '#8d5b34'][Math.floor(rand() * 6)];
            r.trim = ['#38424d', '#b89242', '#2d3237', '#242d38', '#705838'][Math.floor(rand() * 5)];
            r.floor = ['#4c5259', '#4f3320', '#34383d', '#1d2530'][Math.floor(rand() * 4)];
            r.accent = ['#48c8e8', '#f2c166', '#e8a82e', '#3de0ff', '#62e098', '#ff6e5a'][Math.floor(rand() * 6)];
            r.finish = choose(FINISHES);
        }
        return normalize(r);
    }

    const api = { STYLES, WALL_STYLES, DOOR_STYLES, CONTROL_STYLES, CONTROL_SIDES, INDICATOR_STYLES, HOIST_STYLES, FINISHES, FORMS, STYLE_PRESETS, normalize, fromPreset, styleLook, build, random };
    root.RRElevatorProp = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;

    const Model = need('RRPropModel', './PropModel.js');
    const Catalog = need('RRPropCatalog', './PropCatalog.js');
    if (Model && Catalog) {
        Model.register({
            id: 'elevator',
            label: 'Elevator',
            normalize,
            build,
            random,
            randomScopes: [['all', 'Everything'], ['shape', 'Shape'], ['details', 'Details'], ['colors', 'Colors']]
        });
        Catalog.category({ id: 'interiors', label: 'Furniture & Interiors', order: 50 });
        Catalog.category({ id: 'elevators', label: 'Elevators & Lifts', order: 54, parent: 'interiors' });
        for (const f of FORMS) {
            Catalog.add({
                id: 'elevator-' + f[0],
                label: f[1],
                kind: 'elevator',
                genre: f[2],
                category: 'elevators',
                icon: 'elevator',
                keywords: `elevator lift cab hoist platform cabin doors buttons controls ${f[0]} ${f[2]}`,
                start: () => fromPreset(f[0]),
                matches: r => r.form === f[0]
            });
        }
        Catalog.ui('elevator', {
            placeholder: 'Elevator',
            tabs: [['shape', 'Shape'], ['controls', 'Controls'], ['look', 'Look'], ['details', 'Details']],
            panel(tab) {
                const r = this.recipe;
                if (tab === 'shape') {
                    return this._section('Dimensions')
                        + this._slider({ path: 'width', label: 'Width', range: [1.2, 3.6], step: 0.05, format: 'm' })
                        + this._slider({ path: 'height', label: 'Height', range: [2.0, 3.8], step: 0.05, format: 'm' })
                        + this._slider({ path: 'depth', label: 'Depth', range: [1.2, 3.4], step: 0.05, format: 'm' })
                        + this._section('Cabin & Doors')
                        + this._select('wallStyle', 'Wall style', WALL_STYLES)
                        + this._select('hoistStyle', 'Hoist rig', HOIST_STYLES)
                        + this._select('doorStyle', 'Door style', DOOR_STYLES)
                        + (r.doorStyle !== 'none' ? this._slider({ path: 'doorOpen', label: 'Door opening', range: [0, 1], step: 0.05 }) : '')
                        + (r.doorStyle !== 'none' ? this._check('animateDoors', 'Animate doors') : '');
                }
                if (tab === 'controls') {
                    const showButtons = ['buttons', 'touch', 'holo'].includes(r.controlStyle);
                    const showEStop = ['buttons', 'touch', 'holo', 'industrial'].includes(r.controlStyle);
                    const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                    return this._section('Control Panel')
                        + this._select('controlStyle', 'Control style', CONTROL_STYLES)
                        + (r.controlStyle !== 'none' ? this._select('controlSide', 'Placement', CONTROL_SIDES) : '')
                        + (showButtons ? this._slider({ path: 'buttonCount', label: 'Floor buttons', range: [2, 12], step: 1, format: 'int' }) : '')
                        + (showEStop ? this._check('emergencyStop', 'Emergency stop button') : '')
                        + this._check('callPanel', 'Exterior call buttons')
                        + this._section('Floor Indicator')
                        + this._select('indicatorStyle', 'Floor indicator', INDICATOR_STYLES)
                        + (r.indicatorStyle === 'digital' || ['touch', 'holo'].includes(r.controlStyle)
                            ? `<label class="rr-c3d-row"><span class="rr-c3d-label">${this._t('Floor text')}</span><input type="text" class="rr-input rr-prop-text" data-path="floorText" maxlength="12" value="${esc(r.floorText)}" spellcheck="false"></label>`
                            : '');
                }
                if (tab === 'look') {
                    return this._select('style', 'Style', STYLES)
                        + this._select('finish', 'Cabin finish', FINISHES)
                        + this._color('color', 'Cabin color')
                        + this._color('trim', 'Frame & trim')
                        + this._color('floor', 'Floor color')
                        + this._color('accent', 'Accent & glow')
                        + this._slider({ path: 'roughness', label: 'Roughness', range: [0.14, 0.92] })
                        + this._slider({ path: 'roundness', label: 'Edge rounding', range: [0.4, 1.6] });
                }
                return this._section('Interior & Lighting')
                    + this._check('handrail', 'Interior handrail')
                    + (r.wallStyle === 'solid' ? this._check('mirror', 'Back wall mirror') : '')
                    + this._check('ceilingLight', 'Ceiling light')
                    + (r.ceilingLight ? this._check('castsLight', 'Casts light') : '')
                    + this._check('details', 'Details');
            },
            choose(path, value) {
                if (path !== 'style') return false;
                this._set('style', value);
                for (const [k, v] of Object.entries(styleLook(value))) this._set(k, v);
                this._commit();
                this._renderPanel();
                this._queueRebuild();
                return true;
            },
            reset: r => fromPreset(r.form),
            moves: () => false
        });
    }
})(typeof window !== 'undefined' ? window : globalThis);
