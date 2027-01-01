/**
 * ModelRigger - fit a humanoid skeleton to a static mesh and bind skin
 * weights, entirely in the editor. Pure math, no three.js: positions come
 * in as arrays, weights go out as quantized bytes, so the solver is
 * testable headless and the runtime replays the result without solving.
 *
 * The rig lives in model.json as
 *   rig: {
 *     markers: { headTop:[x,y,z], chin:[...], ... },       // editor fit points
 *     bones:   [{ name, parent, head:[x,y,z], tail:[x,y,z] }, ...],
 *     weights: { "<meshIndex>": { count, indices, weights } }   // base64
 *   }
 * with every position in model space — the same space carve pivots use —
 * and mesh indices counted by Reactor3D.carveTargetMeshes' enumeration.
 * A model uses a rig OR carved parts, never both: both key mesh indices
 * and geometry against the uncarved model.
 */
(function(root) {
    'use strict';

    const lerp3 = (a, b, t) => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t
    ];

    function boneBuilder(bones) {
        return (name, parentName, head, tail) => {
            const parent = bones.findIndex(bone => bone.name === parentName);
            bones.push({ name, parent, head: head.slice(), tail: tail.slice() });
        };
    }

    /**
     * Rig templates: each fits a family of models. Markers are what the
     * user drags (mirrored pairs move together); bones derive from them.
     * Preset motions target these standard bone names, so a correctly
     * fitted rig gets the whole motion library plug-and-play.
     */
    /**
     * The five fingers of a hand, each with a base (its knuckle) and a tip.
     * A held handle sits at the palm centre; the bases say which way the
     * fingers close and the tips where the hand ends.
     */
    const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
    const FINGER_LABELS = { thumb: 'thumb', index: 'index finger', middle: 'middle finger', ring: 'ring finger', pinky: 'pinky' };
    // Sideways spread of each finger as a fraction of the forearm, thumb first; the thumb sits nearer the wrist.
    const FINGER_SPREAD = { thumb: 0.14, index: 0.07, middle: 0, ring: -0.07, pinky: -0.14 };
    const FINGER_ALONG = { base: 1.5, tip: 1.66 };
    const THUMB_ALONG = { base: 1.32, tip: 1.48 };
    const fingerKey = (finger, end, side) => finger + (end === 'base' ? 'Base' : 'Tip') + side;
    const capital = word => word.charAt(0).toUpperCase() + word.slice(1);
    function fingerMarkers() {
        const out = [];
        for (const finger of FINGERS) for (const end of ['base', 'tip']) for (const side of ['L', 'R']) {
            const label = (side === 'L' ? 'Left ' : 'Right ') + FINGER_LABELS[finger] + ' ' + end;
            // The viewport shows the short name: the marker's colour already says which side.
            const short = capital(finger) + ' ' + end;
            out.push({ key: fingerKey(finger, end, side), label, short, mirror: fingerKey(finger, end, side === 'L' ? 'R' : 'L'), fine: true });
        }
        return out;
    }
    function fingerDefaults(h, halfW, halfD) {
        const out = {};
        for (const finger of FINGERS) {
            const spread = FINGER_SPREAD[finger] * 2.6, thumb = finger === 'thumb';
            for (const side of ['L', 'R']) {
                const sign = side === 'L' ? 1 : -1;
                out[fingerKey(finger, 'base', side)] = [sign * halfW * (thumb ? 0.70 : 0.73), h * (thumb ? 0.405 : 0.385), halfD * spread];
                out[fingerKey(finger, 'tip', side)] = [sign * halfW * (thumb ? 0.72 : 0.75), h * (thumb ? 0.38 : 0.355), halfD * (thumb ? spread + 0.2 : spread)];
            }
        }
        return out;
    }
    /** A finger point past the wrist along the forearm, spread sideways (model depth) so the fingers do not stack. */
    function fingerFromForearm(elbow, wrist, finger, end) {
        const along = (finger === 'thumb' ? THUMB_ALONG : FINGER_ALONG)[end];
        const point = lerp3(elbow, wrist, along);
        const forearm = Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1], wrist[2] - elbow[2]);
        point[2] += forearm * FINGER_SPREAD[finger];
        return point;
    }

    const TEMPLATES = {
        humanoid: {
            label: 'Humanoid',
            markers: [
                { key: 'headTop', label: 'Head top' },
                { key: 'chin', label: 'Chin' },
                { key: 'hips', label: 'Hips' },
                { key: 'shoulderL', label: 'Left shoulder', mirror: 'shoulderR' },
                { key: 'shoulderR', label: 'Right shoulder', mirror: 'shoulderL' },
                { key: 'elbowL', label: 'Left elbow', mirror: 'elbowR' },
                { key: 'elbowR', label: 'Right elbow', mirror: 'elbowL' },
                { key: 'wristL', label: 'Left wrist', mirror: 'wristR' },
                { key: 'wristR', label: 'Right wrist', mirror: 'wristL' },
                { key: 'palmL', label: 'Left palm', mirror: 'palmR' },
                { key: 'palmR', label: 'Right palm', mirror: 'palmL' },
                ...fingerMarkers(),
                { key: 'kneeL', label: 'Left knee', mirror: 'kneeR' },
                { key: 'kneeR', label: 'Right knee', mirror: 'kneeL' },
                { key: 'ankleL', label: 'Left ankle', mirror: 'ankleR' },
                { key: 'ankleR', label: 'Right ankle', mirror: 'ankleL' },
                // The ball of the foot, where the toes bend: which way the foot points, and where it meets the floor.
                { key: 'toeL', label: 'Left toes', mirror: 'toeR' },
                { key: 'toeR', label: 'Right toes', mirror: 'toeL' }
            ],
            defaults(h, halfW, halfD) {
                const at = (fx, fy) => [halfW * fx, h * fy, 0];
                return {
                    headTop: at(0, 1.0), chin: at(0, 0.86), hips: at(0, 0.51),
                    shoulderL: at(0.42, 0.8), shoulderR: at(-0.42, 0.8),
                    elbowL: at(0.62, 0.62), elbowR: at(-0.62, 0.62),
                    wristL: at(0.68, 0.45), wristR: at(-0.68, 0.45),
                    palmL: at(0.71, 0.41), palmR: at(-0.71, 0.41),
                    ...fingerDefaults(h, halfW, halfD),
                    kneeL: at(0.2, 0.27), kneeR: at(-0.2, 0.27),
                    ankleL: at(0.22, 0.05), ankleR: at(-0.22, 0.05),
                    toeL: [halfW * 0.22, h * 0.02, halfD * 0.55], toeR: [-halfW * 0.22, h * 0.02, halfD * 0.55]
                };
            },
            bones(m) {
                const bones = [];
                const add = boneBuilder(bones);
                const neckBase = lerp3(m.shoulderL, m.shoulderR, 0.5);
                add('Hips', null, m.hips, lerp3(m.hips, neckBase, 0.33));
                add('Spine', 'Hips', lerp3(m.hips, neckBase, 0.33), lerp3(m.hips, neckBase, 0.66));
                add('Chest', 'Spine', lerp3(m.hips, neckBase, 0.66), neckBase);
                add('Neck', 'Chest', neckBase, m.chin);
                add('Head', 'Neck', m.chin, m.headTop);
                for (const side of ['L', 'R']) {
                    const name = part => (side === 'L' ? 'Left' : 'Right') + part;
                    add(name('UpperArm'), 'Chest', m['shoulder' + side], m['elbow' + side]);
                    add(name('LowerArm'), name('UpperArm'), m['elbow' + side], m['wrist' + side]);
                    // The hand bone runs from the wrist to the middle fingertip; a rig without that marker reaches past the wrist as before.
                    add(name('Hand'), name('LowerArm'), m['wrist' + side],
                        m['middleTip' + side] || lerp3(m['elbow' + side], m['wrist' + side], 1.35));
                    const knee = m['knee' + side];
                    const ankle = m['ankle' + side];
                    add(name('UpperLeg'), 'Hips', [knee[0], m.hips[1], knee[2]], knee);
                    add(name('LowerLeg'), name('UpperLeg'), knee, ankle);
                    // The foot runs from the ankle to the ball of the foot and the toes on past it, as the motion
                    // library's skeleton has them (Foot, ToeBase): the foot then points where the model's does. A rig
                    // saved without toe markers keeps its foot bone straight down to the floor.
                    const toe = m['toe' + side];
                    if (toe) {
                        add(name('Foot'), name('LowerLeg'), ankle, toe);
                        const reach = [toe[0] - ankle[0], 0, toe[2] - ankle[2]], length = Math.hypot(reach[0], reach[2]) || 1;
                        const tip = [toe[0] + reach[0] / length * length * 0.45, toe[1], toe[2] + reach[2] / length * length * 0.45];
                        add(name('Toes'), name('Foot'), toe, tip);
                    } else {
                        add(name('Foot'), name('LowerLeg'), ankle, [ankle[0], 0, ankle[2]]);
                    }
                }
                return bones;
            }
        },
        quadruped: {
            label: 'Quadruped',
            markers: [
                { key: 'head', label: 'Head' },
                { key: 'neck', label: 'Neck base' },
                { key: 'hips', label: 'Hips' },
                { key: 'tailTip', label: 'Tail tip' },
                { key: 'frontLegL', label: 'Left front leg top', mirror: 'frontLegR' },
                { key: 'frontLegR', label: 'Right front leg top', mirror: 'frontLegL' },
                { key: 'frontKneeL', label: 'Left front knee', mirror: 'frontKneeR' },
                { key: 'frontKneeR', label: 'Right front knee', mirror: 'frontKneeL' },
                { key: 'frontAnkleL', label: 'Left front ankle', mirror: 'frontAnkleR' },
                { key: 'frontAnkleR', label: 'Right front ankle', mirror: 'frontAnkleL' },
                { key: 'rearLegL', label: 'Left rear leg top', mirror: 'rearLegR' },
                { key: 'rearLegR', label: 'Right rear leg top', mirror: 'rearLegL' },
                { key: 'rearKneeL', label: 'Left rear knee', mirror: 'rearKneeR' },
                { key: 'rearKneeR', label: 'Right rear knee', mirror: 'rearKneeL' },
                { key: 'rearAnkleL', label: 'Left rear ankle', mirror: 'rearAnkleR' },
                { key: 'rearAnkleR', label: 'Right rear ankle', mirror: 'rearAnkleL' }
            ],
            // Body along z: head toward +z, tail toward -z.
            defaults(h, halfW, halfD) {
                return {
                    head: [0, h * 0.85, halfD * 0.75],
                    neck: [0, h * 0.72, halfD * 0.45],
                    hips: [0, h * 0.68, -halfD * 0.5],
                    tailTip: [0, h * 0.62, -halfD * 0.95],
                    frontLegL: [halfW * 0.4, h * 0.55, halfD * 0.45],
                    frontLegR: [-halfW * 0.4, h * 0.55, halfD * 0.45],
                    frontKneeL: [halfW * 0.42, h * 0.3, halfD * 0.45],
                    frontKneeR: [-halfW * 0.42, h * 0.3, halfD * 0.45],
                    frontAnkleL: [halfW * 0.42, h * 0.08, halfD * 0.45],
                    frontAnkleR: [-halfW * 0.42, h * 0.08, halfD * 0.45],
                    rearLegL: [halfW * 0.4, h * 0.55, -halfD * 0.5],
                    rearLegR: [-halfW * 0.4, h * 0.55, -halfD * 0.5],
                    rearKneeL: [halfW * 0.42, h * 0.3, -halfD * 0.52],
                    rearKneeR: [-halfW * 0.42, h * 0.3, -halfD * 0.52],
                    rearAnkleL: [halfW * 0.42, h * 0.08, -halfD * 0.52],
                    rearAnkleR: [-halfW * 0.42, h * 0.08, -halfD * 0.52]
                };
            },
            bones(m) {
                const bones = [];
                const add = boneBuilder(bones);
                add('Hips', null, m.hips, lerp3(m.hips, m.neck, 0.4));
                add('Spine', 'Hips', lerp3(m.hips, m.neck, 0.4), lerp3(m.hips, m.neck, 0.75));
                add('Chest', 'Spine', lerp3(m.hips, m.neck, 0.75), m.neck);
                add('Neck', 'Chest', m.neck, lerp3(m.neck, m.head, 0.7));
                add('Head', 'Neck', lerp3(m.neck, m.head, 0.7), m.head);
                add('Tail', 'Hips', m.hips, m.tailTip);
                for (const side of ['L', 'R']) {
                    const name = part => (side === 'L' ? 'Left' : 'Right') + part;
                    add(name('FrontUpperLeg'), 'Chest', m['frontLeg' + side], m['frontKnee' + side]);
                    add(name('FrontLowerLeg'), name('FrontUpperLeg'), m['frontKnee' + side], m['frontAnkle' + side]);
                    add(name('FrontFoot'), name('FrontLowerLeg'), m['frontAnkle' + side],
                        [m['frontAnkle' + side][0], 0, m['frontAnkle' + side][2]]);
                    add(name('RearUpperLeg'), 'Hips', m['rearLeg' + side], m['rearKnee' + side]);
                    add(name('RearLowerLeg'), name('RearUpperLeg'), m['rearKnee' + side], m['rearAnkle' + side]);
                    add(name('RearFoot'), name('RearLowerLeg'), m['rearAnkle' + side],
                        [m['rearAnkle' + side][0], 0, m['rearAnkle' + side][2]]);
                }
                return bones;
            }
        },
        plant: {
            label: 'Plant / Tree',
            markers: [
                { key: 'base', label: 'Base' },
                { key: 'trunkTop', label: 'Trunk top' },
                { key: 'crownTop', label: 'Crown top' }
            ],
            defaults(h) {
                return {
                    base: [0, 0, 0],
                    trunkTop: [0, h * 0.55, 0],
                    crownTop: [0, h * 0.98, 0]
                };
            },
            bones(m) {
                const bones = [];
                const add = boneBuilder(bones);
                add('Base', null, m.base, lerp3(m.base, m.trunkTop, 0.5));
                add('Trunk', 'Base', lerp3(m.base, m.trunkTop, 0.5), m.trunkTop);
                add('Crown', 'Trunk', m.trunkTop, m.crownTop);
                return bones;
            }
        },
        vehicle: {
            label: 'Vehicle',
            markers: [
                { key: 'wheelFrontL', label: 'Left front wheel', mirror: 'wheelFrontR' },
                { key: 'wheelFrontR', label: 'Right front wheel', mirror: 'wheelFrontL' },
                { key: 'wheelRearL', label: 'Left rear wheel', mirror: 'wheelRearR' },
                { key: 'wheelRearR', label: 'Right rear wheel', mirror: 'wheelRearL' }
            ],
            defaults(h, halfW, halfD) {
                return {
                    wheelFrontL: [halfW * 0.7, h * 0.18, halfD * 0.6],
                    wheelFrontR: [-halfW * 0.7, h * 0.18, halfD * 0.6],
                    wheelRearL: [halfW * 0.7, h * 0.18, -halfD * 0.6],
                    wheelRearR: [-halfW * 0.7, h * 0.18, -halfD * 0.6]
                };
            },
            bones(m) {
                const bones = [];
                const add = boneBuilder(bones);
                const center = lerp3(lerp3(m.wheelFrontL, m.wheelFrontR, 0.5),
                    lerp3(m.wheelRearL, m.wheelRearR, 0.5), 0.5);
                const body = [center[0], center[1] * 2.2, center[2]];
                add('Body', null, body,
                    [body[0], body[1], lerp3(m.wheelFrontL, m.wheelFrontR, 0.5)[2]]);
                // Point-like wheel bones: each claims the sphere around its
                // hub, which is exactly what a tire is.
                add('FrontLeftWheel', 'Body', m.wheelFrontL, m.wheelFrontL);
                add('FrontRightWheel', 'Body', m.wheelFrontR, m.wheelFrontR);
                add('RearLeftWheel', 'Body', m.wheelRearL, m.wheelRearL);
                add('RearRightWheel', 'Body', m.wheelRearR, m.wheelRearR);
                return bones;
            }
        },
        // Where a rider sits on a vehicle, and what its hands and feet rest on. Markers only, and not a rig: they
        // are the first seat of the model's `vehicle` block (model.json > vehicle > seats), which the game seats a
        // rider by, so a vehicle keeps its carved parts (the wheels, the handlebars). Left and right mirror across
        // the vehicle's own middle, whichever way its file faces.
        rider: {
            label: 'Vehicle rider',
            markersOnly: true,
            vehicle: true,
            markers: [
                { key: 'seat', label: 'Seat', surface: true },
                { key: 'handL', label: 'Left grip', mirror: 'handR', surface: true },
                { key: 'handR', label: 'Right grip', mirror: 'handL', surface: true },
                { key: 'footL', label: 'Left footrest', mirror: 'footR', surface: true },
                { key: 'footR', label: 'Right footrest', mirror: 'footL', surface: true }
            ],
            // (The editor starts from where the game itself would seat a rider on this model; these stand in
            // when the game's own guess cannot be read: a saddle two thirds up, grips ahead, rests below.)
            defaults(h, halfW, halfD) {
                const alongX = halfW >= halfD, long = alongX ? halfW : halfD, wide = alongX ? halfD : halfW;
                const at = (ahead, up, side) => (alongX ? [long * ahead, h * up, wide * side] : [wide * side, h * up, long * ahead]);
                return { seat: at(-0.15, 0.7, 0), handL: at(0.45, 0.85, 0.6), handR: at(0.45, 0.85, -0.6), footL: at(0, 0.3, 0.55), footR: at(0, 0.3, -0.55) };
            },
            bones() { return []; }
        },
        // Where a person sits on a chair, a bench or a bed (model.json > furniture > seats), placed with the rider's
        // own dots, arrows and fields (`vehicle`). The cushion alone will do: hands then rest on the thighs and feet on
        // the floor; armrests and footrests are added where the furniture has them.
        sitter: {
            label: 'Furniture seat',
            markersOnly: true,
            vehicle: true,
            furniture: true,
            markers: [
                { key: 'seat', label: 'Seat', surface: true },
                { key: 'handL', label: 'Left hand', mirror: 'handR', surface: true },
                { key: 'handR', label: 'Right hand', mirror: 'handL', surface: true },
                { key: 'footL', label: 'Left foot', mirror: 'footR', surface: true },
                { key: 'footR', label: 'Right foot', mirror: 'footL', surface: true }
            ],
            defaults(h) { return { seat: [0, h * 0.45, 0] }; },
            bones() { return []; }
        },
        // Things held in a hand carry markers only: they say which part is which (the grip, the tip, the
        // barrel), and a hand reads them. Nothing is bound: no bones, no weights. `surface` markers snap
        // onto the surface under the pointer; the rest into the middle of the model there (a muzzle picked on
        // the barrel's side would sit half its thickness off the bore, and skew the aim line).
        blade: {
            label: 'Blade or tool',
            markersOnly: true,
            markers: [
                { key: 'gripTop', label: 'Grip top' },
                { key: 'gripBottom', label: 'Grip bottom' },
                { key: 'tip', label: 'Tip', surface: true },
                { key: 'edge', label: 'Edge', surface: true }
            ],
            defaults(h, halfW, halfD) {
                const at = heldLine(h, halfW, halfD);
                return { gripBottom: at(0.03, 0), gripTop: at(0.2, 0), tip: at(1, 0), edge: at(0.6, 0.5) };
            },
            bones() { return []; }
        },
        gun: {
            label: 'Gun',
            markersOnly: true,
            markers: [
                { key: 'gripTop', label: 'Grip top' },
                { key: 'gripBottom', label: 'Grip bottom' },
                { key: 'trigger', label: 'Trigger finger', surface: true },
                { key: 'muzzle', label: 'Muzzle' },
                { key: 'rear', label: 'Rear' },
                { key: 'foreGrip', label: 'Fore grip' },
                { key: 'stock', label: 'Stock' }
            ],
            defaults(h, halfW, halfD) {
                const at = heldLine(h, halfW, halfD);
                return { gripTop: at(0.15, -0.2), gripBottom: at(0.12, -0.9), trigger: at(0.25, -0.2), muzzle: at(1, 0.4), rear: at(0, 0.4), foreGrip: at(0.5, 0), stock: at(0, 0.4) };
            },
            bones() { return []; }
        }
    };

    /**
     * Points along a held thing's longest side when only its size is known: `along` 0 to 1 from one end, `off`
     * -1 to 1 across its second longest side. The editor starts from the thing's own shape instead when it can.
     */
    function heldLine(h, halfW, halfD) {
        const half = [halfW, h / 2, halfD], centre = [0, h / 2, 0];
        const long = half.indexOf(Math.max(...half)), rest = [0, 1, 2].filter(i => i !== long), wide = half[rest[0]] >= half[rest[1]] ? rest[0] : rest[1];
        return (along, off) => { const p = centre.slice(); p[long] += half[long] * (along * 2 - 1); p[wide] += half[wide] * off; return p; };
    }

    function templates() {
        return Object.keys(TEMPLATES).map(id => ({ id, label: TEMPLATES[id].label, bones: !TEMPLATES[id].markersOnly, vehicle: !!TEMPLATES[id].vehicle }));
    }

    function markersFor(template) {
        return (TEMPLATES[template] || TEMPLATES.humanoid).markers;
    }

    /**
     * First-guess marker positions from the model's bounds (model space:
     * feet on y=0, centred on x/z). The user drags them onto the model.
     */
    function defaultMarkers(size, template) {
        const h = Math.max(0.0001, Number(size && size.y) || 1);
        const halfW = Math.max(0.0001, (Number(size && size.x) || 0.5) / 2);
        const halfD = Math.max(0.0001, (Number(size && size.z) || 0.5) / 2);
        return (TEMPLATES[template] || TEMPLATES.humanoid).defaults(h, halfW, halfD);
    }

    /**
     * A saved marker set brought up to the template: what was placed is kept,
     * anything the template gained since is derived from the joints around
     * it (a palm a third of a forearm past the wrist, finger bases half, tips two thirds, spread sideways),
     * else taken from the defaults for the model's size.
     */
    function completeMarkers(saved, template, size) {
        const out = defaultMarkers(size, template);
        for (const key of Object.keys(saved || {})) if (Array.isArray(saved[key]) && saved[key].length === 3) out[key] = saved[key].slice();
        if ((template || 'humanoid') === 'humanoid') {
            for (const side of ['L', 'R']) {
                const wrist = saved && saved['wrist' + side], elbow = saved && saved['elbow' + side];
                if (!Array.isArray(wrist) || !Array.isArray(elbow)) continue;
                if (!(saved && Array.isArray(saved['palm' + side]))) out['palm' + side] = lerp3(elbow, wrist, 1.33);
                for (const finger of FINGERS) for (const end of ['base', 'tip']) {
                    const key = fingerKey(finger, end, side);
                    if (!(saved && Array.isArray(saved[key]))) out[key] = fingerFromForearm(elbow, wrist, finger, end);
                }
            }
        }
        return out;
    }

    /** Derive the template's skeleton from its fitted markers. */
    function bonesFromMarkers(markers, template) {
        return (TEMPLATES[template] || TEMPLATES.humanoid).bones(markers);
    }

    /**
     * The joint chain to draw while placing markers: every segment runs from
     * one marker to the next, so the skeleton reads as connected and ends at
     * the joints. The skinning bones differ on purpose (a hand bone reaches
     * past the wrist for the fingers, a foot bone to the floor, a thigh
     * starts at hip height beside the hips) and stay as they are; this is
     * only what the preview shows. Templates without a chain fall back to
     * their bones.
     */
    const PREVIEW_LINKS = {
        humanoid(m) {
            const neckBase = lerp3(m.shoulderL, m.shoulderR, 0.5);
            const links = [[m.hips, neckBase], [neckBase, m.chin], [m.chin, m.headTop]];
            for (const side of ['L', 'R']) {
                links.push([neckBase, m['shoulder' + side]], [m['shoulder' + side], m['elbow' + side]], [m['elbow' + side], m['wrist' + side]]);
                // The hand: wrist to palm centre, then each finger from the palm through its base to its tip.
                if (m['palm' + side]) {
                    links.push([m['wrist' + side], m['palm' + side]]);
                    for (const finger of FINGERS) {
                        const base = m[fingerKey(finger, 'base', side)], tip = m[fingerKey(finger, 'tip', side)];
                        if (base) links.push([m['palm' + side], base]);
                        if (base && tip) links.push([base, tip]);
                    }
                }
                links.push([m.hips, m['knee' + side]], [m['knee' + side], m['ankle' + side]]);
                if (m['toe' + side]) links.push([m['ankle' + side], m['toe' + side]]);
            }
            return links;
        },
        quadruped(m) {
            const links = [[m.hips, m.neck], [m.neck, m.head], [m.hips, m.tailTip]];
            for (const side of ['L', 'R']) {
                links.push([m.neck, m['frontLeg' + side]], [m['frontLeg' + side], m['frontKnee' + side]], [m['frontKnee' + side], m['frontAnkle' + side]]);
                links.push([m.hips, m['rearLeg' + side]], [m['rearLeg' + side], m['rearKnee' + side]], [m['rearKnee' + side], m['rearAnkle' + side]]);
            }
            return links;
        },
        // A held thing's skeleton: the handle, then out to the tip; a gun's grip and its barrel line.
        blade(m) {
            const links = [[m.gripBottom, m.gripTop], [m.gripTop, m.tip]];
            // The edge stands off the blade: a spur from the nearest point of the grip-to-tip line.
            if (m.edge && m.gripTop && m.tip) {
                const line = [0, 1, 2].map(i => m.tip[i] - m.gripTop[i]), size = line[0] * line[0] + line[1] * line[1] + line[2] * line[2];
                const t = size > 1e-12 ? Math.max(0, Math.min(1, [0, 1, 2].reduce((sum, i) => sum + (m.edge[i] - m.gripTop[i]) * line[i], 0) / size)) : 0;
                links.push([lerp3(m.gripTop, m.tip, t), m.edge]);
            }
            return links;
        },
        gun(m) {
            return [[m.gripBottom, m.gripTop], [m.rear, m.muzzle], [m.stock, m.rear]];
        },
        // A rider as a stick figure: from the seat to each hand and each foot.
        rider(m) {
            return [[m.seat, m.handL], [m.seat, m.handR], [m.seat, m.footL], [m.seat, m.footR]];
        },
        sitter(m) { return PREVIEW_LINKS.rider(m); }
    };
    function previewLinks(markers, template) {
        const build = PREVIEW_LINKS[template in TEMPLATES ? template : 'humanoid'];
        if (build && Object.keys(markers || {}).length) {
            try {
                const links = build(markers).filter(([a, b]) => Array.isArray(a) && Array.isArray(b));
                if (links.length) return links.map(([a, b]) => ({ head: a.slice(), tail: b.slice() }));
            } catch (error) { /* a marker set this template does not know: draw its bones */ }
        }
        return bonesFromMarkers(markers, template);
    }

    const MARKERS = TEMPLATES.humanoid.markers;

    // Semantic points can be fitted to imported rigs without rebinding skin.
    const FACE_MARKERS = [
        { key: 'eyes', label: 'Eyes / camera' },
        { key: 'mouth', label: 'Mouth' },
        { key: 'upperLip', label: 'Upper lip' },
        { key: 'lowerLip', label: 'Lower lip' }
    ];
    function defaultFaceMarkers(size) {
        const h = Math.max(0.0001, Number(size && size.y) || 1);
        const z = (Number(size && size.z) || 0) * 0.45;
        return { eyes: [0, h * 0.92, z], mouth: [0, h * 0.87, z],
            upperLip: [0, h * 0.878, z], lowerLip: [0, h * 0.862, z] };
    }

    function distanceSqToSegment(px, py, pz, a, b) {
        const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
        const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
        const len2 = abx * abx + aby * aby + abz * abz;
        let t = len2 > 0 ? (apx * abx + apy * aby + apz * abz) / len2 : 0;
        t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
        return dx * dx + dy * dy + dz * dz;
    }

    /**
     * The model as a grid of small cubes (voxels), for weights that travel through the body and not through the air.
     * Every triangle of every mesh marks the cubes it passes through (the surface); the cubes the outside cannot reach
     * are inside it (filled where the surface is closed). `cell` is the cube's side in the model's units. Null for a
     * model with no triangles.
     */
    function voxelizeMeshes(meshes, bones, height, options) {
        const opts = options || {};
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        const grow = (x, y, z) => { if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z; if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z; };
        for (const mesh of meshes) for (let i = 0; i + 2 < mesh.positions.length; i += 3) grow(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]);
        for (const bone of bones) { grow(...bone.head); grow(...bone.tail); }
        if (!Number.isFinite(min[0])) return null;
        // About 1/128 of the height a cube (1.3 cm on a 1.7 m body), larger where the grid would pass its cap.
        let cell = Math.max(1e-6, height / (opts.resolution || 128));
        const cap = opts.cap || 3000000, pad = 2;
        const dims = () => [0, 1, 2].map(a => Math.max(1, Math.ceil((max[a] - min[a]) / cell)) + pad * 2);
        let d = dims();
        while (d[0] * d[1] * d[2] > cap) { cell *= 1.12; d = dims(); }
        const [nx, ny, nz] = d, n = nx * ny * nz;
        const ox = min[0] - pad * cell, oy = min[1] - pad * cell, oz = min[2] - pad * cell;
        const cellOf = (x, y, z) => {
            const i = Math.floor((x - ox) / cell), j = Math.floor((y - oy) / cell), k = Math.floor((z - oz) / cell);
            return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : i + nx * (j + ny * k);
        };
        // 1 surface, 2 inside, 0 air (inside or out).
        const kind = new Uint8Array(n);
        for (const mesh of meshes) {
            const p = mesh.positions, index = mesh.index, count = index ? index.length : p.length / 3;
            for (let t = 0; t + 2 < count; t += 3) {
                const a = (index ? index[t] : t) * 3, b = (index ? index[t + 1] : t + 1) * 3, c = (index ? index[t + 2] : t + 2) * 3;
                const edge = Math.max(Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]), Math.hypot(p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]),
                    Math.hypot(p[c] - p[b], p[c + 1] - p[b + 1], p[c + 2] - p[b + 2]));
                // Points every half cube over the triangle: the surface it marks has no gaps for the paths to slip through.
                const steps = Math.min(400, Math.max(1, Math.ceil(edge / (cell * 0.5))));
                for (let u = 0; u <= steps; u++) {
                    for (let v = 0; u + v <= steps; v++) {
                        const fu = u / steps, fv = v / steps, fw = 1 - fu - fv;
                        const at = cellOf(p[a] * fw + p[b] * fu + p[c] * fv, p[a + 1] * fw + p[b + 1] * fu + p[c + 1] * fv, p[a + 2] * fw + p[b + 2] * fu + p[c + 2] * fv);
                        if (at >= 0) kind[at] = 1;
                    }
                }
            }
        }
        // The outside: every air cube the grid's border reaches. What it does not reach is inside.
        const outside = new Uint8Array(n), stack = new Int32Array(n);
        let top = 0;
        const push = at => { if (!outside[at] && kind[at] === 0) { outside[at] = 1; stack[top++] = at; } };
        for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { push(i + nx * j); push(i + nx * (j + ny * (nz - 1))); }
        for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) { push(i + nx * ny * k); push(i + nx * ((ny - 1) + ny * k)); }
        for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) { push(nx * (j + ny * k)); push((nx - 1) + nx * (j + ny * k)); }
        while (top) {
            const at = stack[--top], i = at % nx, j = Math.floor(at / nx) % ny, k = Math.floor(at / (nx * ny));
            if (i > 0) push(at - 1); if (i < nx - 1) push(at + 1);
            if (j > 0) push(at - nx); if (j < ny - 1) push(at + nx);
            if (k > 0) push(at - nx * ny); if (k < nz - 1) push(at + nx * ny);
        }
        for (let at = 0; at < n; at++) if (kind[at] === 0 && !outside[at]) kind[at] = 2;
        return { nx, ny, nz, n, cell, ox, oy, oz, kind, cellOf };
    }

    /**
     * How far each cube is from a bone, travelling through the model: a step through the surface or the inside
     * costs 1, a step through air AIR_STEP, so a path takes the body where there is one and crosses a gap only
     * when nothing else reaches (a hand beside a coat reaches the coat by the shoulder, not across the air).
     * The first solid cube a bone reaches counts as nought, so a bone inside an open (unfilled) limb is not held
     * back by the air around it. Cubes past `limit` are left unreached (Infinity).
     */
    const AIR_STEP = 24;
    function boneDistanceField(grid, bone, limit, out) {
        const { nx, ny, n, cell, kind } = grid;
        out.fill(Infinity);
        // A bucket per distance: steps cost 1 or AIR_STEP, so the queue stays in order without a heap. A bone in a
        // hollow body (a coat open at the neck and sleeves: the inside is air) crosses air to its first solid cube,
        // which counts as nought: the reach runs on from there (`limit` past the escape), and the way out may take up
        // to `limit` cubes of air (owner, 2026-12-06: Fleagus's chest bone never reached his coat, and his arms took
        // his upper back).
        const size = Math.ceil(limit) * (AIR_STEP + 1) + AIR_STEP + 2;
        const buckets = [];
        const bucket = at => buckets[at] || (buckets[at] = []);
        const length = Math.hypot(bone.tail[0] - bone.head[0], bone.tail[1] - bone.head[1], bone.tail[2] - bone.head[2]);
        const samples = Math.max(1, Math.ceil(length / (cell * 0.5)));
        for (let s = 0; s <= samples; s++) {
            const f = s / samples;
            const at = grid.cellOf(bone.head[0] + (bone.tail[0] - bone.head[0]) * f, bone.head[1] + (bone.tail[1] - bone.head[1]) * f, bone.head[2] + (bone.tail[2] - bone.head[2]) * f);
            if (at >= 0 && out[at] !== 0) { out[at] = 0; bucket(0).push(at); }
        }
        let escape = Infinity;
        for (let dist = 0; dist < size; dist++) {
            const list = buckets[dist];
            if (!list) {
                if (dist >= buckets.length) break;
                continue;
            }
            for (let q = 0; q < list.length; q++) {
                const at = list[q];
                if (out[at] !== dist) continue;
                if (kind[at] && dist < escape) escape = dist;
                const i = at % nx, j = Math.floor(at / nx) % ny;
                const k = Math.floor(at / (nx * ny));
                const visit = next => {
                    const step = kind[next] ? 1 : AIR_STEP, total = dist + step;
                    const cap = Number.isFinite(escape) ? escape + limit + AIR_STEP + 2 : size;
                    if (total < out[next] && total < cap) { out[next] = total; bucket(total).push(next); }
                };
                if (i > 0) visit(at - 1); if (i < grid.nx - 1) visit(at + 1);
                if (j > 0) visit(at - nx); if (j < ny - 1) visit(at + nx);
                if (k > 0) visit(at - nx * ny); if (k < grid.nz - 1) visit(at + nx * ny);
            }
            buckets[dist] = null;
            if (Number.isFinite(escape) && dist > limit + escape) break;
        }
        return Number.isFinite(escape) ? escape : 0;
    }

    /**
     * Long clothing that hangs from the hips (a coat's tails, a skirt, a robe), found and given chains of bones to
     * swing on (owner, 2026-12-05). A vertex below the waist is the clothing's when the straight way out to it from the
     * nearest leg bone leaves the leg and crosses air before reaching it; one on the leg's own skin is not. Around the
     * hips, each eighth of a turn that holds enough of it gets a chain of three bones from its top to its hem, at the
     * clothing itself; the legs become capsules (their radius measured off their own skin) that the game pushes the
     * chains out of. Returns { loose: [Uint8Array per mesh], bones: [new bone defs], spec: the rig's `cloth` } with the
     * new bones' parents counted after `bones`, or null when there is no such clothing or no legs to hang it by.
     */
    const CLOTH_SECTORS = 8, CLOTH_LINKS = 4;
    function clothChains(meshes, bones, options) {
        const opts = options || {};
        const height = Math.max(0.0001, Number(opts.height) || boneSpanHeight(bones));
        const indexOf = name => bones.findIndex(bone => bone.name === name);
        const hipsAt = indexOf('Hips');
        const legNames = [['LeftUpperLeg', 'LeftLowerLeg'], ['LeftLowerLeg', 'LeftFoot'], ['RightUpperLeg', 'RightLowerLeg'], ['RightLowerLeg', 'RightFoot']];
        const legs = legNames.map(([name, to]) => ({ name, to, at: indexOf(name), toAt: indexOf(to) })).filter(leg => leg.at >= 0 && leg.toAt >= 0);
        if (hipsAt < 0 || legs.length < 4) return null;
        const grid = opts.grid || voxelizeMeshes(meshes, bones, height, opts);
        if (!grid) return null;
        const hips = bones[hipsAt], waist = hips.head[1];
        const segmentOf = leg => [bones[leg.at].head, bones[leg.toAt].head];
        const nearestOn = (x, y, z, [a, b]) => {
            const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
            const len2 = abx * abx + aby * aby + abz * abz;
            let t = len2 > 0 ? ((x - a[0]) * abx + (y - a[1]) * aby + (z - a[2]) * abz) / len2 : 0;
            t = t < 0 ? 0 : (t > 1 ? 1 : t);
            return [a[0] + abx * t, a[1] + aby * t, a[2] + abz * t];
        };
        // The arms (and hands) hang below the waist too: a vertex on their own skin is not clothing.
        const arms = bones.map((bone, i) => ({ bone, i })).filter(entry => /Arm|Hand|Thumb|Index|Middle|Ring|Pinky/.test(entry.bone.name))
            .map(entry => [entry.bone.head, entry.bone.tail]);
        const radii = legs.map(() => []);
        let total = 0;
        // The arms and hands, by the mesh's own connections (owner, 2026-12-05: Carol's hands are apart from her coat,
        // and her fingers were taken for clothing): from the skin right on an arm bone, every vertex joined to it that
        // is nearer an arm bone than any other bone. A coat beside a hand is not joined to it, so it is not the hand's.
        const armBone = bones.map(bone => /Arm|Hand|Thumb|Index|Middle|Ring|Pinky/.test(bone.name));
        const armRegion = meshes.map(mesh => {
            const p = mesh.positions, count = p.length / 3, out = new Uint8Array(count);
            const q = 1e4 / height, groupOf = new Int32Array(count), byKey = new Map();
            for (let v = 0; v < count; v++) {
                const key = Math.round(p[v * 3] * q) + ',' + Math.round(p[v * 3 + 1] * q) + ',' + Math.round(p[v * 3 + 2] * q);
                let g = byKey.get(key);
                if (g === undefined) { g = byKey.size; byKey.set(key, g); }
                groupOf[v] = g;
            }
            const groups = byKey.size, nearArm = new Uint8Array(groups), seed = new Uint8Array(groups), seen = new Uint8Array(groups);
            for (let v = 0; v < count; v++) {
                const g = groupOf[v];
                if (seen[g]) continue;
                seen[g] = 1;
                const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
                let best = Infinity, arm = false;
                for (let b = 0; b < bones.length; b++) {
                    const c = nearestOn(x, y, z, [bones[b].head, bones[b].tail]), d = Math.hypot(x - c[0], y - c[1], z - c[2]);
                    if (d < best) { best = d; arm = armBone[b]; }
                }
                if (arm) { nearArm[g] = 1; if (best < height * 0.04) seed[g] = 1; }
            }
            const near = Array.from({ length: groups }, () => []);
            const index = mesh.index, triangles = index ? index.length : count;
            for (let t = 0; t + 2 < triangles; t += 3) {
                const a = groupOf[index ? index[t] : t], b = groupOf[index ? index[t + 1] : t + 1], c = groupOf[index ? index[t + 2] : t + 2];
                near[a].push(b, c); near[b].push(a, c); near[c].push(a, b);
            }
            const inArm = new Uint8Array(groups), queue = [];
            for (let g = 0; g < groups; g++) if (seed[g]) { inArm[g] = 1; queue.push(g); }
            for (let i = 0; i < queue.length; i++) for (const n of near[queue[i]]) if (!inArm[n] && nearArm[n]) { inArm[n] = 1; queue.push(n); }
            for (let v = 0; v < count; v++) out[v] = inArm[groupOf[v]];
            return out;
        });
        // Whether the straight way out from a point on a bone to (x, y, z) leaves the limb and crosses air (a cube and a
        // half of it) before arriving: the air inside an open limb, before its surface, does not count.
        const beyondAir = (from, x, y, z, distance) => {
            const steps = Math.max(1, Math.ceil(distance / (grid.cell * 0.5)));
            let phase = 0, air = 0;
            for (let s = 1; s < steps; s++) {
                const f = s / steps, at = grid.cellOf(from[0] + (x - from[0]) * f, from[1] + (y - from[1]) * f, from[2] + (z - from[2]) * f);
                const solid = at >= 0 && grid.kind[at] !== 0;
                if (phase === 0 && solid) phase = 1;
                else if (phase === 1 && !solid) { phase = 2; air = 1; }
                else if (phase === 2) { if (solid) { if (air >= 3) return true; phase = 1; air = 0; } else air++; }
            }
            return phase === 2 && air >= 3;
        };
        const loose = meshes.map(mesh => {
            const p = mesh.positions, count = p.length / 3, out = new Uint8Array(count), arm = armRegion[meshes.indexOf(mesh)];
            for (let v = 0; v < count; v++) {
                const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
                if (y > waist || arm[v]) continue;
                let best = Infinity, from = null, which = -1;
                legs.forEach((leg, i) => {
                    const q = nearestOn(x, y, z, segmentOf(leg)), d = Math.hypot(x - q[0], y - q[1], z - q[2]);
                    if (d < best) { best = d; from = q; which = i; }
                });
                // A leg's own skin is reached from its bone without crossing air; clothing beyond it is not.
                const crossed = beyondAir(from, x, y, z, best);
                if (crossed) { out[v] = 1; total++; }
                else if (!crossed && y < waist - height * 0.05) radii[which].push(best);
            }
            return out;
        });
        const vertexCount = meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0);
        if (total < Math.max(60, vertexCount * 0.01)) return null;
        // A vertex with no loose neighbour is a speck, not clothing.
        meshes.forEach((mesh, m) => {
            const index = mesh.index, count = index ? index.length : mesh.positions.length / 3, flags = loose[m], near = new Uint8Array(flags.length);
            for (let t = 0; t + 2 < count; t += 3) {
                const a = index ? index[t] : t, b = index ? index[t + 1] : t + 1, c = index ? index[t + 2] : t + 2;
                if (flags[a] && (flags[b] || flags[c])) near[a] = 1;
                if (flags[b] && (flags[a] || flags[c])) near[b] = 1;
                if (flags[c] && (flags[a] || flags[b])) near[c] = 1;
            }
            for (let v = 0; v < flags.length; v++) if (flags[v] && !near[v]) flags[v] = 0;
        });
        // Where the clothing is joined to a hand or an arm in the mesh (a model made in one piece), it cannot swing free
        // of it without stretching the triangles between: there, a little way into it, it is weighed by every bone as
        // the body is (`free`), so it blends from the hand into the chains (owner, 2026-12-05: Carol's coat stretched to
        // her hands when she ran).
        const nearestArm = (x, y, z) => {
            let best = Infinity;
            for (const segment of arms) { const q = nearestOn(x, y, z, segment); best = Math.min(best, Math.hypot(x - q[0], y - q[1], z - q[2])); }
            return best;
        };
        const nearestLeg = (x, y, z) => {
            let best = Infinity;
            for (const leg of legs) { const q = nearestOn(x, y, z, segmentOf(leg)); best = Math.min(best, Math.hypot(x - q[0], y - q[1], z - q[2])); }
            return best;
        };
        const reach = height * 0.06;
        const free = meshes.map((mesh, m) => {
            const p = mesh.positions, flags = loose[m], count = flags.length, out = new Uint8Array(count);
            // Welded by position, so a seam in the picture is no seam here.
            const q = 1e4 / height, groupOf = new Int32Array(count), byKey = new Map();
            for (let v = 0; v < count; v++) {
                const key = Math.round(p[v * 3] * q) + ',' + Math.round(p[v * 3 + 1] * q) + ',' + Math.round(p[v * 3 + 2] * q);
                let g = byKey.get(key);
                if (g === undefined) { g = byKey.size; byKey.set(key, g); }
                groupOf[v] = g;
            }
            const groups = byKey.size, near = Array.from({ length: groups }, () => []), looseGroup = new Uint8Array(groups), armGroup = new Uint8Array(groups);
            for (let v = 0; v < count; v++) {
                if (flags[v]) looseGroup[groupOf[v]] = 1;
                else if (nearestArm(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]) < nearestLeg(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])) armGroup[groupOf[v]] = 1;
            }
            const seat = new Float32Array(groups * 3);
            for (let v = 0; v < count; v++) { const g = groupOf[v]; seat[g * 3] = p[v * 3]; seat[g * 3 + 1] = p[v * 3 + 1]; seat[g * 3 + 2] = p[v * 3 + 2]; }
            const index = mesh.index, triangles = index ? index.length : count;
            for (let t = 0; t + 2 < triangles; t += 3) {
                const a = groupOf[index ? index[t] : t], b = groupOf[index ? index[t + 1] : t + 1], c = groupOf[index ? index[t + 2] : t + 2];
                near[a].push(b, c); near[b].push(a, c); near[c].push(a, b);
            }
            // Out from where the clothing meets an arm, along its own surface, as far as `reach`.
            const dist = new Float32Array(groups).fill(Infinity), queue = [];
            for (let g = 0; g < groups; g++) if (looseGroup[g] && near[g].some(n => armGroup[n])) { dist[g] = 0; queue.push(g); }
            for (let i = 0; i < queue.length; i++) {
                const g = queue[i];
                for (const n of near[g]) {
                    if (!looseGroup[n]) continue;
                    const d = dist[g] + Math.hypot(seat[n * 3] - seat[g * 3], seat[n * 3 + 1] - seat[g * 3 + 1], seat[n * 3 + 2] - seat[g * 3 + 2]);
                    if (d < dist[n] && d <= reach) { dist[n] = d; queue.push(n); }
                }
            }
            for (let v = 0; v < count; v++) if (flags[v] && dist[groupOf[v]] <= reach) out[v] = 1;
            return out;
        });

        // The chains: each eighth of a turn round the hips that holds enough of it.
        const cx = hips.head[0], cz = hips.head[2];
        const sectors = Array.from({ length: CLOTH_SECTORS }, () => []);
        meshes.forEach((mesh, m) => {
            const p = mesh.positions;
            for (let v = 0; v < loose[m].length; v++) {
                if (!loose[m][v]) continue;
                const angle = Math.atan2(p[v * 3] - cx, p[v * 3 + 2] - cz);
                const s = ((Math.round(angle / (Math.PI * 2 / CLOTH_SECTORS)) % CLOTH_SECTORS) + CLOTH_SECTORS) % CLOTH_SECTORS;
                sectors[s].push([p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
            }
        });
        const loosePoints = sectors.reduce((sum, list) => sum + list.length, 0);
        const added = [], chains = [];
        sectors.forEach((points, s) => {
            if (points.length < Math.max(20, loosePoints * 0.03)) return;
            let top = -Infinity, bottom = Infinity;
            for (const point of points) { if (point[1] > top) top = point[1]; if (point[1] < bottom) bottom = point[1]; }
            top = Math.min(top, waist);
            if (top - bottom < height * 0.08) return;
            const band = (top - bottom) / (CLOTH_LINKS * 2);
            const joints = [];
            for (let k = 0; k <= CLOTH_LINKS; k++) {
                const y = top - (top - bottom) * k / CLOTH_LINKS;
                let sx = 0, sz = 0, n = 0;
                for (const point of points) if (Math.abs(point[1] - y) <= band) { sx += point[0]; sz += point[2]; n++; }
                const previous = joints[k - 1];
                joints.push(n ? [sx / n, y, sz / n] : previous ? [previous[0], y, previous[2]] : [cx, y, cz]);
            }
            const names = [];
            for (let k = 0; k < CLOTH_LINKS; k++) {
                const name = 'Cloth' + s + '_' + k;
                added.push({ name, parent: k === 0 ? hipsAt : bones.length + added.length - 1, head: joints[k], tail: joints[k + 1] });
                names.push(name);
            }
            chains.push({ bones: names, tip: joints[CLOTH_LINKS] });
        });
        if (!chains.length) return null;
        // Each leg as a capsule as wide as its own skin (a little more: the cloth hangs outside it).
        const median = list => { if (!list.length) return 0; const sorted = list.slice().sort((a, b) => a - b); return sorted[Math.floor(sorted.length * 0.6)]; };
        const colliders = legs.map((leg, i) => ({ bone: leg.name, to: leg.to,
            radius: Math.min(height * 0.1, Math.max(height * 0.025, median(radii[i]) * 1.15)) }));
        // The feet too, ankle to toes, where the rig has toes: a boot kicked back up into a coat.
        for (const side of ['Left', 'Right']) {
            if (indexOf(side + 'Toes') < 0 || indexOf(side + 'Foot') < 0) continue;
            const lower = colliders.find(c => c.bone === side + 'LowerLeg');
            colliders.push({ bone: side + 'Foot', to: side + 'Toes', radius: lower ? lower.radius * 0.9 : height * 0.03 });
        }
        // The hips and the seat as a capsule too (the back of a coat lies over them), as wide as the body there.
        const spineAt = indexOf('Spine');
        if (spineAt >= 0) {
            const segment = [hips.head, bones[spineAt].head], widths = [];
            meshes.forEach((mesh, m) => {
                const p = mesh.positions;
                for (let v = 0; v < loose[m].length; v++) {
                    const y = p[v * 3 + 1];
                    if (loose[m][v] || y > waist + height * 0.04 || y < waist - height * 0.08) continue;
                    if (nearestArm(p[v * 3], y, p[v * 3 + 2]) < height * 0.06) continue;
                    const q = nearestOn(p[v * 3], y, p[v * 3 + 2], segment);
                    widths.push(Math.hypot(p[v * 3] - q[0], y - q[1], p[v * 3 + 2] - q[2]));
                }
            });
            const width = median(widths);
            if (width > 0) colliders.push({ bone: 'Hips', to: 'Spine', radius: Math.min(height * 0.14, Math.max(height * 0.04, width)) });
        }
        const clothBones = added.map((_, i) => bones.length + i);
        return { loose, free, bones: added, clothBones, keep: [hipsAt], spec: { chains, colliders, height, stiffness: 0.5 } };
    }

    /**
     * Skin-weight solve for one or more meshes against a bone list.
     *
     * meshes: [{ positions: Float32Array (model space, xyz triplets),
     *            index: array-like of vertex indices or null }]
     * Returns per mesh { indices: Uint8Array(4N), weights: Uint8Array(4N) },
     * four influences per vertex, weights quantized to sum 255.
     *
     * Method (owner, 2026-12-05: a long coat followed the hands and the legs): how far a bone is from a vertex is
     * measured through the model (voxelizeMeshes, boneDistanceField), so a hand hanging beside a coat is far from
     * it and a coat's back is as near the hips as the legs; the falloff (d^-4) and a side gate (a left thigh barely
     * claims the right leg) follow, then Laplacian smoothing over the mesh's edges. A vertex no bone reaches through
     * the model (a floating piece) is weighed by straight distance, as every vertex was before (options.geodesic
     * false keeps that for all). Vertices are welded by position first so UV-seam duplicates get identical weights
     * and posing never cracks the skin open.
     */
    function computeWeights(meshes, bones, options) {
        const opts = options || {};
        const height = Math.max(0.0001, Number(opts.height) || boneSpanHeight(bones));
        const eps2 = Math.pow(0.02 * height, 2);
        const smoothPasses = opts.smoothPasses != null ? opts.smoothPasses : 6;
        const boneCount = bones.length;
        // Side gates on x (left/right) and z (front/rear): a bone clearly
        // living on one side barely claims vertices on the other, which
        // keeps a left thigh off the right leg and a quadruped's front leg
        // off its rear. The threshold is a share of the skeleton's own
        // spread on that axis, so a spine marker nudged slightly off
        // centre never gates the torso against half the body.
        const spread = axis => {
            let min = Infinity, max = -Infinity;
            for (const bone of bones) {
                min = Math.min(min, bone.head[axis], bone.tail[axis]);
                max = Math.max(max, bone.head[axis], bone.tail[axis]);
            }
            return max > min ? max - min : 0;
        };
        // The front/rear gate is for a body long from front to back (a quadruped): on an upright one the legs and hips
        // stand a little ahead of the middle, and gating them let the arms take the whole back of a coat (owner,
        // 2026-12-05: Carol's coat streaked from her hands).
        const gateAxes = [0, 2].filter(axis => axis === 0 || spread(2) > spread(0)).map(axis => {
            const span = spread(axis);
            return {
                axis,
                threshold: span * 0.12,
                margin: span * 0.06,
                sides: bones.map(bone => {
                    const mid = (bone.head[axis] + bone.tail[axis]) / 2;
                    return span > 0 && Math.abs(mid) > span * 0.12 ? Math.sign(mid) : 0;
                })
            };
        });

        // Weld duplicate positions (UV seams) into groups, mesh by mesh.
        const welded = meshes.map(mesh => {
            const positions = mesh.positions;
            const vertexCount = Math.floor(positions.length / 3);
            const groupOf = new Int32Array(vertexCount);
            const groupSeed = [];
            const byKey = new Map();
            const q = 1e4 / height;
            for (let v = 0; v < vertexCount; v++) {
                const key = Math.round(positions[v * 3] * q) + ','
                    + Math.round(positions[v * 3 + 1] * q) + ','
                    + Math.round(positions[v * 3 + 2] * q);
                let group = byKey.get(key);
                if (group === undefined) {
                    group = groupSeed.length;
                    byKey.set(key, group);
                    groupSeed.push(v);
                }
                groupOf[v] = group;
            }
            return { vertexCount, groupOf, groupSeed, groupCount: groupSeed.length };
        });

        // Long clothing (clothChains): its vertices are moved by its own chains and the hips, never the legs; the
        // rest of the body never by the chains.
        const cloth = opts.cloth || null;
        const clothBone = new Uint8Array(boneCount), keepOnCloth = new Uint8Array(boneCount);
        if (cloth) {
            for (const b of cloth.bones) clothBone[b] = 1;
            for (const b of cloth.keep || []) keepOnCloth[b] = 1;
        }

        // How far each group is from each bone through the model, in model units (Infinity where unreached).
        let through = null;
        if (opts.geodesic !== false && boneCount) {
            const grid = opts.grid || voxelizeMeshes(meshes, bones, height, opts);
            if (grid) {
                through = welded.map(w => new Float32Array(w.groupCount * boneCount).fill(Infinity));
                const field = new Float32Array(grid.n);
                const cellsOf = welded.map((w, m) => {
                    const p = meshes[m].positions, cells = new Int32Array(w.groupCount);
                    for (let g = 0; g < w.groupCount; g++) { const v = w.groupSeed[g]; cells[g] = grid.cellOf(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]); }
                    return cells;
                });
                const { nx, ny } = grid, layer = nx * ny;
                for (let b = 0; b < boneCount; b++) {
                    const bone = bones[b];
                    const length = Math.hypot(bone.tail[0] - bone.head[0], bone.tail[1] - bone.head[1], bone.tail[2] - bone.head[2]);
                    // A finger's or a toe's reach is short; a trunk bone's runs the length of a coat.
                    const reach = Math.max(length * 4, height * (length < height * 0.06 ? 0.12 : 0.7));
                    const escape = boneDistanceField(grid, bone, reach / grid.cell, field);
                    for (let m = 0; m < welded.length; m++) {
                        const cells = cellsOf[m], out = through[m];
                        for (let g = 0; g < cells.length; g++) {
                            const at = cells[g];
                            if (at < 0) continue;
                            // A vertex on the surface's edge may fall in the air cube beside it: its nearest neighbour then.
                            let best = field[at];
                            if (!Number.isFinite(best)) {
                                for (const step of [1, -1, nx, -nx, layer, -layer]) {
                                    const next = at + step;
                                    if (next >= 0 && next < grid.n && field[next] < best) best = field[next];
                                }
                            }
                            if (Number.isFinite(best)) out[g * boneCount + b] = Math.max(0, best - escape) * grid.cell;
                        }
                    }
                }
            }
        }

        return meshes.map((mesh, meshIndex) => {
            const positions = mesh.positions;
            const { vertexCount, groupOf, groupSeed, groupCount } = welded[meshIndex];
            const reached = through && through[meshIndex];
            const loose = cloth && cloth.loose ? cloth.loose[meshIndex] : null;
            const free = cloth && cloth.free ? cloth.free[meshIndex] : null;

            // Dense group × bone scores.
            const dense = new Float32Array(groupCount * boneCount);
            for (let g = 0; g < groupCount; g++) {
                const v = groupSeed[g];
                const px = positions[v * 3], py = positions[v * 3 + 1], pz = positions[v * 3 + 2];
                const p = [px, py, pz];
                let any = false;
                if (reached) for (let b = 0; b < boneCount; b++) if (Number.isFinite(reached[g * boneCount + b])) { any = true; break; }
                const onCloth = !!(loose && loose[v]), blended = !!(free && free[v]);
                for (let b = 0; b < boneCount; b++) {
                    if (cloth && !blended && (onCloth ? !clothBone[b] && !keepOnCloth[b] : clothBone[b])) { dense[g * boneCount + b] = 0; continue; }
                    let d2;
                    if (any && !(onCloth && clothBone[b])) {
                        const d = reached[g * boneCount + b];
                        if (!Number.isFinite(d)) { dense[g * boneCount + b] = 0; continue; }
                        // Through the model, never nearer than straight: a vertex right on a bone is as near as it is.
                        const straight = distanceSqToSegment(px, py, pz, bones[b].head, bones[b].tail);
                        d2 = Math.max(d * d, straight);
                    } else {
                        d2 = distanceSqToSegment(px, py, pz, bones[b].head, bones[b].tail);
                    }
                    let score = 1 / ((d2 + eps2) * (d2 + eps2));
                    for (const gate of gateAxes) {
                        const side = gate.sides[b];
                        if (side !== 0 && p[gate.axis] * side < -gate.margin) score *= 0.02;
                    }
                    dense[g * boneCount + b] = score;
                }
            }
            normalizeRows(dense, groupCount, boneCount);

            // Neighbour groups from triangle edges (sequential triples
            // when the geometry is unindexed).
            const index = mesh.index;
            const triVertices = index ? index.length : vertexCount;
            const neighbours = Array.from({ length: groupCount }, () => new Set());
            for (let t = 0; t + 2 < triVertices; t += 3) {
                const a = groupOf[index ? index[t] : t];
                const b = groupOf[index ? index[t + 1] : t + 1];
                const c = groupOf[index ? index[t + 2] : t + 2];
                if (a !== b) { neighbours[a].add(b); neighbours[b].add(a); }
                if (b !== c) { neighbours[b].add(c); neighbours[c].add(b); }
                if (a !== c) { neighbours[a].add(c); neighbours[c].add(a); }
            }

            let current = dense;
            let next = new Float32Array(groupCount * boneCount);
            for (let pass = 0; pass < smoothPasses; pass++) {
                for (let g = 0; g < groupCount; g++) {
                    const near = neighbours[g];
                    const base = g * boneCount;
                    if (!near.size) {
                        for (let b = 0; b < boneCount; b++) next[base + b] = current[base + b];
                        continue;
                    }
                    for (let b = 0; b < boneCount; b++) {
                        let sum = 0;
                        for (const n of near) sum += current[n * boneCount + b];
                        next[base + b] = current[base + b] * 0.5 + (sum / near.size) * 0.5;
                    }
                }
                const swap = current; current = next; next = swap;
            }
            normalizeRows(current, groupCount, boneCount);

            // Top four influences per group, quantized; every duplicate
            // vertex copies its group's result.
            const outIndices = new Uint8Array(vertexCount * 4);
            const outWeights = new Uint8Array(vertexCount * 4);
            const groupIndices = new Uint8Array(groupCount * 4);
            const groupWeights = new Uint8Array(groupCount * 4);
            for (let g = 0; g < groupCount; g++) {
                const base = g * boneCount;
                const order = [];
                for (let b = 0; b < boneCount; b++) order.push(b);
                order.sort((a, b) => current[base + b] - current[base + a]);
                let total = 0;
                for (let k = 0; k < 4 && k < boneCount; k++) total += current[base + order[k]];
                let assigned = 0;
                for (let k = 0; k < 4; k++) {
                    const bone = k < boneCount ? order[k] : 0;
                    const share = k < boneCount && total > 0
                        ? Math.round(current[base + bone] / total * 255) : 0;
                    groupIndices[g * 4 + k] = bone;
                    groupWeights[g * 4 + k] = k === 0 ? 0 : Math.min(share, 255 - assigned);
                    if (k > 0) assigned += groupWeights[g * 4 + k];
                }
                groupWeights[g * 4] = 255 - assigned; // dominant bone absorbs rounding
            }
            for (let v = 0; v < vertexCount; v++) {
                const g = groupOf[v];
                for (let k = 0; k < 4; k++) {
                    outIndices[v * 4 + k] = groupIndices[g * 4 + k];
                    outWeights[v * 4 + k] = groupWeights[g * 4 + k];
                }
            }
            return { indices: outIndices, weights: outWeights };
        });
    }

    function normalizeRows(matrix, rows, cols) {
        for (let r = 0; r < rows; r++) {
            let sum = 0;
            const base = r * cols;
            for (let c = 0; c < cols; c++) sum += matrix[base + c];
            if (sum > 0) for (let c = 0; c < cols; c++) matrix[base + c] /= sum;
        }
    }

    function boneSpanHeight(bones) {
        let min = Infinity, max = -Infinity;
        for (const bone of bones || []) {
            min = Math.min(min, bone.head[1], bone.tail[1]);
            max = Math.max(max, bone.head[1], bone.tail[1]);
        }
        return Number.isFinite(max - min) && max > min ? max - min : 1;
    }

    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

    function encodeBytes(bytes) {
        let out = '';
        for (let i = 0; i < bytes.length; i += 3) {
            const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0,
                c = i + 2 < bytes.length ? bytes[i + 2] : 0;
            out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)]
                + (i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=')
                + (i + 2 < bytes.length ? B64[c & 63] : '=');
        }
        return out;
    }

    function decodeBytes(text) {
        const clean = String(text || '').replace(/[^A-Za-z0-9+/]/g, '');
        const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
        let o = 0;
        for (let i = 0; i + 1 < clean.length; i += 4) {
            const a = B64.indexOf(clean[i]), b = B64.indexOf(clean[i + 1]),
                c = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : -1,
                d = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : -1;
            out[o++] = (a << 2) | (b >> 4);
            if (c >= 0) out[o++] = ((b & 15) << 4) | (c >> 2);
            if (d >= 0) out[o++] = ((c & 3) << 6) | d;
        }
        return out;
    }

    /** Assemble the model.json rig block from solve results. */
    function buildRig(markers, bones, weightResults, template) {
        const weights = {};
        weightResults.forEach((result, meshIndex) => {
            if (!result) return;
            weights[String(meshIndex)] = {
                count: result.indices.length / 4,
                indices: encodeBytes(result.indices),
                weights: encodeBytes(result.weights)
            };
        });
        return { template: TEMPLATES[template] ? template : 'humanoid', markers, bones, weights };
    }

    /**
     * Skin weights as a compact binary sidecar (model.rig.bin) instead of
     * base64 inside model.json — a big rig made the JSON tens of
     * megabytes and its parse a visible stall. Layout, little-endian:
     *   u32 magic 0x42575252 ("RRWB")  u32 version  u32 meshCount
     *   per mesh: u32 meshIndex  u32 vertexCount
     *             vertexCount*4 bytes indices  vertexCount*4 bytes weights
     */
    const WEIGHTS_MAGIC = 0x42575252;

    function encodeWeightsBinary(weightResults) {
        const entries = [];
        weightResults.forEach((result, meshIndex) => {
            if (!result || !result.indices || !result.indices.length) return;
            entries.push({ meshIndex, indices: result.indices, weights: result.weights });
        });
        let size = 12;
        for (const entry of entries) size += 8 + entry.indices.length + entry.weights.length;
        const buffer = new ArrayBuffer(size);
        const view = new DataView(buffer);
        const bytes = new Uint8Array(buffer);
        view.setUint32(0, WEIGHTS_MAGIC, true);
        view.setUint32(4, 1, true);
        view.setUint32(8, entries.length, true);
        let at = 12;
        for (const entry of entries) {
            view.setUint32(at, entry.meshIndex, true);
            view.setUint32(at + 4, entry.indices.length / 4, true);
            at += 8;
            bytes.set(entry.indices, at);
            at += entry.indices.length;
            bytes.set(entry.weights, at);
            at += entry.weights.length;
        }
        return buffer;
    }

    function decodeWeightsBinary(buffer) {
        const view = new DataView(buffer);
        if (view.byteLength < 12 || view.getUint32(0, true) !== WEIGHTS_MAGIC) return null;
        if (view.getUint32(4, true) !== 1) return null;
        const meshCount = view.getUint32(8, true);
        const out = {};
        let at = 12;
        for (let i = 0; i < meshCount; i++) {
            if (at + 8 > view.byteLength) return null;
            const meshIndex = view.getUint32(at, true);
            const count = view.getUint32(at + 4, true);
            at += 8;
            const span = count * 4;
            if (at + span * 2 > view.byteLength) return null;
            out[String(meshIndex)] = {
                count,
                indices: new Uint8Array(buffer, at, span).slice(),
                weights: new Uint8Array(buffer, at + span, span).slice()
            };
            at += span * 2;
        }
        return out;
    }

    /**
     * The rig for the binary era: the JSON carries markers, bones and a
     * pointer to the weights file; the weights travel beside it.
     */
    function buildRigBinary(markers, bones, weightResults, template) {
        return {
            rig: {
                template: TEMPLATES[template] ? template : 'humanoid',
                markers,
                bones,
                weightsFile: 'model.rig.bin'
            },
            binary: encodeWeightsBinary(weightResults)
        };
    }

    const api = {
        MARKERS,
        FACE_MARKERS,
        defaultFaceMarkers,
        TEMPLATES,
        templates,
        markersFor,
        defaultMarkers,
        completeMarkers,
        FINGERS,
        fingerKey,
        bonesFromMarkers,
        previewLinks,
        computeWeights,
        clothChains,
        voxelizeMeshes,
        encodeBytes,
        decodeBytes,
        buildRig,
        encodeWeightsBinary,
        decodeWeightsBinary,
        buildRigBinary
    };

    root.ModelRigger = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
