/**
 * Database › 3D Models: the Door card. One choice in the Animate chooser makes a model a door that opens and closes:
 * it carves the part that moves (one leaf, or two either side of a middle line) out of the area drawn on the model,
 * hinges or slides it, and writes two animations played on demand ("open" and "close", by default). Every change is
 * written at once, as Swing, Spin and Bob are.
 *
 * Owner, 2026-12-14: animating Door-01 "taking like 30 minutes" in the part and pose tools (selecting the rectangles,
 * animating each side). The card does the whole of it from the model's shape: the moving area is guessed from the
 * model (the largest piece that does not reach the outside, which on a framed door is its leaves), and its edges and
 * middle line are dragged on the model to change it.
 *
 * What it keeps, in model.json:
 *   door: { kind, side, swing, far, degrees, frames, across, area: [h0, y0, h1, y1], split, open, close, picked }
 * `across` is the model axis the door is wide along ('x' or 'z'); `area` and `split` are in model space along it and up.
 * The parts it makes are "door" (one leaf) or "door-left" and "door-right" (left and right as seen from the front the
 * card turns the view to); its animations are held poses on those parts: "open" stays open until "close" is played.
 *
 * A door the outline can't fit (an arch, a door set in a wall of the same mesh): each leaf's triangles are picked by
 * hand with the selection tools, from the card or the Parts list. From then on (`picked`) the card keeps those leaves
 * and reads the hinge and the slide from where they are; Fit again goes back to the outline.
 */
(function(root) {
    'use strict';

    const KINDS = ['apart', 'aside', 'up', 'swing', 'swingApart'];
    const TWO = kind => kind === 'apart' || kind === 'swingApart';
    const SWINGS = kind => kind === 'swing' || kind === 'swingApart';
    const PART_NAMES = ['door', 'door-left', 'door-right'];

    class ModelDoorPanel {
        constructor(host) {
            this.host = host;
            this._facts = null;
        }

        static get KINDS() { return KINDS.slice(); }
        static get PART_NAMES() { return PART_NAMES.slice(); }

        _t(text, params) { return this.host._t(text, params); }

        static defaults() {
            return { kind: 'apart', side: 'left', swing: 'away', far: 0.95, degrees: 90, frames: 45, open: 'open', close: 'close' };
        }

        /** The stored settings, read leniently: what is missing or wrong takes its default. */
        static normalize(raw) {
            const d = ModelDoorPanel.defaults();
            if (!raw || typeof raw !== 'object') return null;
            const num = (v, lo, hi, def) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : def);
            const out = {
                kind: KINDS.includes(raw.kind) ? raw.kind : d.kind,
                side: raw.side === 'right' ? 'right' : 'left',
                swing: raw.swing === 'toward' ? 'toward' : 'away',
                far: num(raw.far, 0.1, 1.2, d.far),
                degrees: num(raw.degrees, 10, 170, d.degrees),
                frames: Math.round(num(raw.frames, 6, 600, d.frames)),
                across: raw.across === 'z' ? 'z' : 'x',
                open: typeof raw.open === 'string' && raw.open.trim() ? raw.open.trim().slice(0, 60) : d.open,
                close: typeof raw.close === 'string' && raw.close.trim() ? raw.close.trim().slice(0, 60) : d.close
            };
            // The leaves' triangles were picked by hand (the lassos): kept as they are, the outline unused.
            if (raw.picked === true) out.picked = true;
            if (Array.isArray(raw.area) && raw.area.length === 4 && raw.area.every(v => Number.isFinite(Number(v)))) {
                const [a, b, c, e] = raw.area.map(Number);
                out.area = [Math.min(a, c), Math.min(b, e), Math.max(a, c), Math.max(b, e)];
                const split = Number(raw.split);
                out.split = Number.isFinite(split) ? Math.min(out.area[2], Math.max(out.area[0], split)) : (out.area[0] + out.area[2]) / 2;
            }
            return out;
        }

        // ------------------------------------------------------------------
        // What the model is made of: every triangle's middle, in model space, measured once per model.

        /**
         * Triangle middles and bounds of the uncarved model, as the carve numbers them (carveTargetMeshes over a fresh
         * clone, the base transform applied, as a part's pivot is measured). `islands` are pieces joined at shared corners.
         */
        facts() {
            const host = this.host;
            const key = host.selectedName + '|' + (host._template && host._template.uuid) + '|' + JSON.stringify(host.rawTransform || null);
            if (this._facts && this._facts.key === key) return this._facts;
            if (!host._template || typeof THREE === 'undefined' || typeof Reactor3D === 'undefined') return null;
            const scratch = Reactor3D.cloneModelTemplate ? Reactor3D.cloneModelTemplate(host._template) : host._template.clone(true);
            if (Reactor3D.applyModelTransform) Reactor3D.applyModelTransform(scratch, host._baseShape());
            const meshes = Reactor3D.carveTargetMeshes(scratch);
            const box = new THREE.Box3();
            const point = new THREE.Vector3();
            const list = [];
            for (const mesh of meshes) {
                const relative = new THREE.Matrix4();
                for (let node = mesh; node && node !== scratch; node = node.parent) { node.updateMatrix(); relative.premultiply(node.matrix); }
                const geometry = mesh.geometry;
                const position = geometry.getAttribute('position');
                if (!position) { list.push(null); continue; }
                const index = geometry.getIndex();
                const at = index ? (n => index.array[n]) : (n => n);
                const count = Math.floor((index ? index.array.length : position.count) / 3);
                // Each corner in model space, kept for the islands; the middles for the carve.
                const corners = new Float32Array(position.count * 3);
                for (let v = 0; v < position.count; v++) {
                    point.fromBufferAttribute(position, v).applyMatrix4(relative);
                    corners[v * 3] = point.x; corners[v * 3 + 1] = point.y; corners[v * 3 + 2] = point.z;
                    box.expandByPoint(point);
                }
                const middles = new Float32Array(count * 3);
                for (let t = 0; t < count; t++) {
                    for (let c = 0; c < 3; c++) {
                        const v = at(t * 3 + c);
                        middles[t * 3] += corners[v * 3] / 3;
                        middles[t * 3 + 1] += corners[v * 3 + 1] / 3;
                        middles[t * 3 + 2] += corners[v * 3 + 2] / 3;
                    }
                }
                list.push({ count, middles, corners, at });
            }
            if (box.isEmpty()) return null;
            this._facts = { key, meshes: list, min: box.min.toArray(), max: box.max.toArray() };
            return this._facts;
        }

        /** The axis the door is wide along: the wider of X and Z. */
        static acrossOf(min, max) {
            return (max[0] - min[0]) >= (max[2] - min[2]) ? 'x' : 'z';
        }

        /**
         * The area that opens, guessed: the largest piece of the model (triangles joined at shared corners) that does
         * not reach the model's outside edges, where it is a fair share of the front (a framed door's leaves, inside
         * their frame); else the whole front (a door with no frame). [h0, y0, h1, y1] in model space.
         */
        static guessArea(facts, across) {
            const h = across === 'z' ? 2 : 0;
            const min = facts.min, max = facts.max;
            const whole = [min[h], min[1], max[h], max[1]];
            const width = max[h] - min[h], height = max[1] - min[1];
            if (!(width > 0) || !(height > 0)) return whole;
            const total = facts.meshes.reduce((n, mesh) => n + (mesh ? mesh.count : 0), 0);
            // Joining corners costs a pass over every triangle: a model this large keeps the whole front.
            if (total > 400000) return whole;
            const quantum = Math.max(width, height, max[2 - h] - min[2 - h]) / 20000;
            let best = null;
            for (const mesh of facts.meshes) {
                if (!mesh) continue;
                const parent = new Int32Array(mesh.corners.length / 3);
                // Corners at one place are one corner (a model's seams split them for their texture).
                const same = new Map();
                for (let v = 0; v < parent.length; v++) {
                    const k = Math.round(mesh.corners[v * 3] / quantum) + ',' + Math.round(mesh.corners[v * 3 + 1] / quantum) + ',' + Math.round(mesh.corners[v * 3 + 2] / quantum);
                    const first = same.get(k);
                    parent[v] = first === undefined ? v : first;
                    if (first === undefined) same.set(k, v);
                }
                const find = v => { while (parent[v] !== v) { parent[v] = parent[parent[v]]; v = parent[v]; } return v; };
                for (let t = 0; t < mesh.count; t++) {
                    const a = find(mesh.at(t * 3)), b = find(mesh.at(t * 3 + 1)), c = find(mesh.at(t * 3 + 2));
                    if (b !== a) parent[b] = a;
                    if (c !== a && find(c) !== a) parent[find(c)] = a;
                }
                const pieces = new Map();
                for (let t = 0; t < mesh.count; t++) {
                    const r = find(mesh.at(t * 3));
                    let piece = pieces.get(r);
                    if (!piece) pieces.set(r, piece = [Infinity, Infinity, -Infinity, -Infinity]);
                    for (let c = 0; c < 3; c++) {
                        const v = mesh.at(t * 3 + c);
                        const x = mesh.corners[v * 3 + h], y = mesh.corners[v * 3 + 1];
                        if (x < piece[0]) piece[0] = x; if (y < piece[1]) piece[1] = y;
                        if (x > piece[2]) piece[2] = x; if (y > piece[3]) piece[3] = y;
                    }
                }
                const ew = width * 0.02, eh = height * 0.02;
                for (const piece of pieces.values()) {
                    const outside = piece[0] <= min[h] + ew || piece[2] >= max[h] - ew || piece[1] <= min[1] + eh || piece[3] >= max[1] - eh;
                    if (outside) continue;
                    const size = (piece[2] - piece[0]) * (piece[3] - piece[1]);
                    if (!best || size > best.size) best = { size, piece };
                }
            }
            if (!best || best.size < width * height * 0.15) return whole;
            return best.piece.slice();
        }

        /**
         * Which triangles each leaf takes: those whose middle is in the area (through the whole depth), split at the
         * middle line for two leaves. { name: { meshIndex: [[start, count], ...] } }.
         */
        static leafTriangles(facts, door) {
            const h = door.across === 'z' ? 2 : 0;
            const [h0, y0, h1, y1] = door.area;
            const two = TWO(door.kind);
            const out = {};
            const names = two ? ['door-left', 'door-right'] : ['door'];
            for (const name of names) out[name] = {};
            facts.meshes.forEach((mesh, meshIndex) => {
                if (!mesh) return;
                const left = [], right = [];
                for (let t = 0; t < mesh.count; t++) {
                    const x = mesh.middles[t * 3 + h], y = mesh.middles[t * 3 + 1];
                    if (x < h0 || x > h1 || y < y0 || y > y1) continue;
                    (two && x >= door.split ? right : left).push(t);
                }
                if (left.length) out[names[0]][meshIndex] = Reactor3D.compressTriRanges(left);
                if (two && right.length) out[names[1]][meshIndex] = Reactor3D.compressTriRanges(right);
            });
            return out;
        }

        /** [h0, y0, h1, y1] of the corners of some triangles ({ meshIndex: Set|Array of triangles }), or null. */
        static trianglesBounds(facts, across, sets) {
            const h = across === 'z' ? 2 : 0;
            const b = [Infinity, Infinity, -Infinity, -Infinity];
            for (const key of Object.keys(sets)) {
                const mesh = facts.meshes[key];
                if (!mesh) continue;
                for (const t of sets[key]) {
                    if (t >= mesh.count) continue;
                    for (let c = 0; c < 3; c++) {
                        const v = mesh.at(t * 3 + c);
                        const x = mesh.corners[v * 3 + h], y = mesh.corners[v * 3 + 1];
                        if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y;
                        if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
                    }
                }
            }
            return b[0] <= b[2] ? b : null;
        }

        /**
         * The leaves as they were picked by hand (`parts`: the model's parts). The leaves this kind needs, where they
         * are all there; else every picked triangle, as one leaf or cut in two at its middle. The area and the middle
         * line follow the leaves, so the hinge and the slide are where they are. Null when no leaf has a triangle.
         */
        static pickedTriangles(facts, door, parts) {
            const two = TWO(door.kind);
            const names = two ? ['door-left', 'door-right'] : ['door'];
            const have = {};
            for (const part of parts || []) {
                if (!part || !PART_NAMES.includes(part.name)) continue;
                const sets = {};
                for (const key of Object.keys(part.meshes || {})) {
                    const list = Reactor3D.expandTriRanges(part.meshes[key]);
                    if (list.length) sets[key] = list;
                }
                if (Object.keys(sets).length) have[part.name] = sets;
            }
            if (!Object.keys(have).length) return null;
            let leaves;
            if (names.every(name => have[name])) {
                leaves = {};
                for (const name of names) leaves[name] = have[name];
            } else {
                const pool = {};
                for (const sets of Object.values(have)) {
                    for (const key of Object.keys(sets)) {
                        if (!pool[key]) pool[key] = new Set();
                        for (const t of sets[key]) pool[key].add(t);
                    }
                }
                if (!two) leaves = { door: pool };
                else {
                    const box = ModelDoorPanel.trianglesBounds(facts, door.across, pool);
                    const cut = box ? (box[0] + box[2]) / 2 : 0, h = door.across === 'z' ? 2 : 0;
                    leaves = { 'door-left': {}, 'door-right': {} };
                    for (const key of Object.keys(pool)) {
                        const mesh = facts.meshes[key];
                        if (!mesh) continue;
                        for (const t of pool[key]) {
                            const side = mesh.middles[t * 3 + h] >= cut ? 'door-right' : 'door-left';
                            (leaves[side][key] || (leaves[side][key] = [])).push(t);
                        }
                    }
                }
            }
            const boxes = names.map(name => leaves[name] ? ModelDoorPanel.trianglesBounds(facts, door.across, leaves[name]) : null);
            const all = boxes.filter(Boolean);
            if (!all.length) return null;
            door.area = [Math.min(...all.map(b => b[0])), Math.min(...all.map(b => b[1])), Math.max(...all.map(b => b[2])), Math.max(...all.map(b => b[3]))];
            door.split = two && boxes[0] && boxes[1] ? Math.min(door.area[2], Math.max(door.area[0], (boxes[0][2] + boxes[1][0]) / 2)) : (door.area[0] + door.area[2]) / 2;
            const out = {};
            for (const name of names) {
                out[name] = {};
                for (const key of Object.keys(leaves[name] || {})) {
                    const list = Array.from(leaves[name][key]);
                    if (list.length) out[name][key] = Reactor3D.compressTriRanges(list);
                }
            }
            return out;
        }

        /**
         * Each leaf's pivot (model space) and the way it opens in model space: a slide (`move`, model units) or a turn
         * about the upright through its hinge (`turn`, degrees). Left and right are as seen from the front view.
         */
        static leafMotions(door, facts) {
            const h = door.across === 'z' ? 2 : 0, depth = 2 - h;
            const [h0, y0, h1, y1] = door.area;
            const mid = (facts.min[depth] + facts.max[depth]) / 2, ym = (y0 + y1) / 2;
            const at = (hv, yv) => { const p = [0, yv, 0]; p[h] = hv; p[depth] = mid; return p; };
            const along = d => { const v = [0, 0, 0]; v[h] = d; return v; };
            // The front is the side the front view looks from: +Z for a door wide along X, -X for one wide along Z.
            const front = h === 0 ? [0, 0, 1] : [-1, 0, 0];
            const far = door.far;
            const swingSign = (hinge, free) => {
                // A turn about +Y by a positive angle carries the free edge toward -sin along the depth axis;
                // which way that is from the front decides the sign.
                const r = [0, 0, 0]; r[h] = free - hinge;
                const turned = [r[2] * 1, 0, -r[0] * 1]; // d/dθ of the turn at 0: (z, 0, -x)
                const toward = turned[0] * front[0] + turned[2] * front[2];
                const want = door.swing === 'toward' ? 1 : -1;
                return Math.sign(toward) === want ? 1 : -1;
            };
            const list = [];
            if (door.kind === 'apart') {
                list.push({ name: 'door-left', pivot: at((h0 + door.split) / 2, ym), move: along(-(door.split - h0) * far) });
                list.push({ name: 'door-right', pivot: at((door.split + h1) / 2, ym), move: along((h1 - door.split) * far) });
            } else if (door.kind === 'aside') {
                const sign = door.side === 'right' ? 1 : -1;
                list.push({ name: 'door', pivot: at((h0 + h1) / 2, ym), move: along(sign * (h1 - h0) * far) });
            } else if (door.kind === 'up') {
                list.push({ name: 'door', pivot: at((h0 + h1) / 2, ym), move: [0, (y1 - y0) * far, 0] });
            } else if (door.kind === 'swing') {
                const hinge = door.side === 'right' ? h1 : h0, free = door.side === 'right' ? h0 : h1;
                list.push({ name: 'door', pivot: at(hinge, ym), turn: door.degrees * swingSign(hinge, free) });
            } else {
                list.push({ name: 'door-left', pivot: at(h0, ym), turn: door.degrees * swingSign(h0, door.split) });
                list.push({ name: 'door-right', pivot: at(h1, ym), turn: door.degrees * swingSign(h1, door.split) });
            }
            return list;
        }

        // ------------------------------------------------------------------
        // The card

        /** The card opens: the door's settings (or a first guess), the view turned to its front. */
        open() {
            const host = this.host;
            if (host._rigHasBones && host._rigHasBones()) {
                host._log(this._t('This model is rigged — remove the rig to carve parts.'), 'warn');
                return false;
            }
            const facts = this.facts();
            if (!facts) return false;
            if (host._cardMode === 'effect') host._leaveEffectMode();
            else if (host._cardMode === 'look' && host.variantsPanel) host.variantsPanel.closeCard();
            if (host.motionEditor && host.motionEditor.active) host.motionEditor.close();
            host.selectedPartName = null;
            host._editingRule = -1;
            host.selectedRule = -1;
            host._resetWork();
            host._cardMode = 'door';
            host._cardCollapsed = false;
            let door = ModelDoorPanel.normalize(host.rawDoor);
            const fresh = !door || !door.area;
            if (fresh) {
                door = Object.assign(ModelDoorPanel.normalize(Object.assign(ModelDoorPanel.defaults(), door || {})), { across: ModelDoorPanel.acrossOf(facts.min, facts.max) });
                door.area = ModelDoorPanel.guessArea(facts, door.across);
                door.split = (door.area[0] + door.area[2]) / 2;
            }
            this.door = door;
            this.faceFront();
            host.renderPartList();
            host.renderRuleList();
            host._refreshPartVisuals();
            host._refreshHint();
            // A first door is made at once, so the parts and animations are there to see; it plays open.
            if (fresh) this.apply({ play: true });
            else host.renderEditCard();
            return true;
        }

        close() {
            const host = this.host;
            if (host._cardMode !== 'door') return;
            host._cardMode = 'part';
            this.hideArea();
            host.renderEditCard();
            host._refreshHint();
        }

        /** The view straight at the door's front, where its area is drawn as it is. */
        faceFront() {
            const host = this.host;
            const yaw = this.door && this.door.across === 'z' ? 90 : 0;
            host._viewGoal.yaw = yaw + Math.round((host._viewGoal.yaw - yaw) / 360) * 360;
            host._viewGoal.pitch = 0;
            // Moved left of the card, so its top edge is not under it: the view's centre goes right by half the card.
            const canvas = host._detail && host._detail.querySelector('.r3d-db-canvas');
            const rect = canvas && canvas.getBoundingClientRect();
            const facts = this._facts;
            if (rect && rect.height && host._camera && facts) {
                // Near enough to see it whole in the room beside the card (the card is 300 pixels and its margins).
                const h = this.door && this.door.across === 'z' ? 2 : 0;
                const tan = Math.tan((host._camera.fov * Math.PI) / 360);
                const room = rect.width - 330 >= 160 ? rect.width - 330 : rect.width;
                const scale = host._scale || 1;
                const wide = (facts.max[h] - facts.min[h]) * scale, tall = (facts.max[1] - facts.min[1]) * scale;
                const distance = Math.max(wide * rect.height / (0.7 * room), tall / 0.75) / (2 * tan);
                if (Number.isFinite(distance) && distance > 0) host._viewGoal.distance = distance;
                const perPixel = 2 * host._viewGoal.distance * tan / rect.height;
                host._viewGoal.pan = { x: 0, y: 0, z: 0 };
                host._viewGoal.pan[h === 2 ? 'z' : 'x'] = (rect.width - room) / 2 * perPixel;
            }
            host._lastInputAt = performance.now();
        }

        /** The door's parts and animations, written: what it made before is taken away first. */
        apply({ play = false } = {}) {
            const host = this.host;
            const facts = this.facts();
            const door = this.door;
            if (!facts || !door) return;
            // Leaves picked by hand are read before they are taken away; none left goes back to the outline.
            let triangles = door.picked ? ModelDoorPanel.pickedTriangles(facts, door, host.customParts) : null;
            if (!triangles) { delete door.picked; triangles = ModelDoorPanel.leafTriangles(facts, door); }
            const before = host.rawAnimations;
            const oldParts = new Set(PART_NAMES);
            host.rawAnimations = before.filter(raw => !(raw && oldParts.has(raw.part)));
            if (host._followRuleIndexes) host._followRuleIndexes(before);
            host.customParts = host.customParts.filter(part => !(part && oldParts.has(part.name)));
            for (const name of PART_NAMES) if (host.customPivots) delete host.customPivots[name];
            const motions = ModelDoorPanel.leafMotions(door, facts).filter(motion => Object.keys(triangles[motion.name] || {}).length);
            for (const motion of motions) host.customParts.push({ name: motion.name, pivot: motion.pivot, meshes: triangles[motion.name] });
            host.selectedPart = -1;
            // Moves are in the part's own frame and the game's units: measured on the instance carved with the new parts.
            host._rebuildInstance();
            const rad = Math.PI / 180;
            for (const motion of motions) {
                let move = [0, 0, 0], rotate = [0, 0, 0];
                const frame = host._motionPartFrame ? host._motionPartFrame(motion.name, true) : null;
                const scale = host._scale || 1;
                if (motion.move && frame && typeof THREE !== 'undefined') {
                    const v = new THREE.Vector3().fromArray(motion.move).multiplyScalar(scale).applyQuaternion(frame.turn.clone().invert()).divideScalar(frame.unit || 1);
                    move = v.toArray().map(n => Math.round(n * 1000) / 1000 + 0);
                }
                if (motion.turn && typeof THREE !== 'undefined') {
                    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), motion.turn * rad);
                    const local = frame ? frame.turn.clone().invert().multiply(q).multiply(frame.turn) : q;
                    const e = new THREE.Euler().setFromQuaternion(local, 'XYZ');
                    rotate = [e.x, e.y, e.z].map(n => Math.round(n / rad * 10) / 10 + 0);
                }
                const base = { part: motion.name, type: 'pose', trigger: 'action', resize: [1, 1, 1], period: door.frames, hold: true, exact: true };
                host.rawAnimations.push(Object.assign({ name: door.open }, base, { rotate, move }));
                host.rawAnimations.push(Object.assign({ name: door.close }, base, { rotate: [0, 0, 0], move: [0, 0, 0] }));
            }
            host.rawDoor = Object.assign({}, door, { area: door.area.map(n => Math.round(n * 10000) / 10000), split: Math.round(door.split * 10000) / 10000 });
            host.saveRules();
            host.renderPartList();
            host.renderRuleList();
            host.renderEditCard();
            if (play) this.play(door.open);
        }

        /** A leaf's triangles picked by hand, from the card: the door stands closed, the selection tools take over. */
        pick(name) {
            const host = this.host;
            const at = host.customParts.findIndex(part => part && part.name === name);
            if (at < 0) return;
            host._releaseLatches(null);
            host._sim.action = null;
            host.selectedPart = at;
            host._doorPick = true;
            this.hideArea();
            host.setTool('select');
        }

        /**
         * A door's part was given its triangles in the selection tools (from the card, or from the Parts list): the
         * other leaves give up what it took, the door keeps the pick, and its hinge and slide follow the leaves. True
         * when the Door card is back up (the pick came from it).
         */
        leafPicked(name, fromCard) {
            const host = this.host;
            if (!PART_NAMES.includes(name) || !host.rawDoor) return false;
            const picked = host.customParts.find(part => part && part.name === name);
            const taken = {};
            for (const key of Object.keys((picked && picked.meshes) || {})) taken[key] = new Set(Reactor3D.expandTriRanges(picked.meshes[key]));
            for (const part of host.customParts) {
                if (!part || part === picked || !PART_NAMES.includes(part.name)) continue;
                for (const key of Object.keys(part.meshes || {})) {
                    if (!taken[key]) continue;
                    const left = Reactor3D.expandTriRanges(part.meshes[key]).filter(t => !taken[key].has(t));
                    if (left.length) part.meshes[key] = Reactor3D.compressTriRanges(left);
                    else delete part.meshes[key];
                }
            }
            this.door = Object.assign(ModelDoorPanel.normalize(host.rawDoor), { picked: true });
            if (fromCard) {
                host.selectedPartName = null;
                host._cardMode = 'door';
                this.apply({ play: true });
                return true;
            }
            this.apply({ play: false });
            return false;
        }

        /** Play one of the door's animations in the preview, as an event would. */
        play(name) {
            const host = this.host;
            host.rebuildPlayback();
            if (host.playRuleAction) host.playRuleAction(name);
            host._lastInputAt = performance.now();
        }

        /** The door as it was before the card: its parts, its animations and its settings taken away. */
        remove() {
            const host = this.host;
            const before = host.rawAnimations;
            const names = new Set(PART_NAMES);
            host.rawAnimations = before.filter(raw => !(raw && names.has(raw.part)));
            if (host._followRuleIndexes) host._followRuleIndexes(before);
            host.customParts = host.customParts.filter(part => !(part && names.has(part.name)));
            for (const name of PART_NAMES) if (host.customPivots) delete host.customPivots[name];
            host.rawDoor = null;
            host.selectedPart = -1;
            host.saveRules();
            host._rebuildInstance();
            host.renderPartList();
            host.renderRuleList();
            this.close();
        }

        /** Back to the guess: the area the model's shape suggests, the middle line in its middle. */
        refit() {
            const facts = this.facts();
            if (!facts || !this.door) return;
            delete this.door.picked;
            this.door.area = ModelDoorPanel.guessArea(facts, this.door.across);
            this.door.split = (this.door.area[0] + this.door.area[2]) / 2;
            this.apply({ play: false });
        }

        static kindPicture(kind) {
            const frame = '<rect x="3" y="3" width="26" height="22" rx="1"/>';
            const body = {
                apart: frame + '<path d="M16 6v16"/><path d="M12 14H6M8 12l-2 2 2 2M20 14h6M24 12l2 2-2 2"/>',
                aside: frame + '<path d="M22 6v16"/><path d="M18 14H7M9 12l-2 2 2 2"/>',
                up: frame + '<path d="M7 20h18"/><path d="M16 18V7M14 9l2-2 2 2"/>',
                swing: '<path d="M4 23h24"/><circle cx="6" cy="23" r="1.4" fill="currentColor" stroke="none"/><path d="M6 23l14-14"/><path d="M26 23a20 20 0 0 0-6-14" stroke-dasharray="2 2"/>',
                swingApart: '<path d="M3 23h26"/><circle cx="5" cy="23" r="1.4" fill="currentColor" stroke="none"/><circle cx="27" cy="23" r="1.4" fill="currentColor" stroke="none"/><path d="M5 23l8-9M27 23l-8-9"/><path d="M16 23a11 11 0 0 0-3-9M16 23a11 11 0 0 1 3-9" stroke-dasharray="2 2"/>'
            }[kind] || frame;
            return `<svg viewBox="0 0 32 28" width="32" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
        }

        static icon() {
            return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 14.5h10M4 14.5V2h8v12.5"/><path d="M4 2l5 1.5v12L4 14.5"/><circle cx="7.4" cy="8.8" r="0.6" fill="currentColor" stroke="none"/></svg>';
        }

        renderCard(card) {
            const host = this.host;
            const door = this.door;
            if (!door) { this.close(); return; }
            const e = text => rrEscapeHtml(text);
            const row = (label, body) => host._cardRow(label, body);
            const labels = { apart: this._t('Slide apart'), aside: this._t('Slide aside'), up: this._t('Slide up'), swing: this._t('Swing'), swingApart: this._t('Swing apart') };
            const seg = (cls, value, options) => `<div class="r3d-fseg">${options.map(([v, label]) => `<button type="button" class="${cls}" data-value="${v}" aria-pressed="${v === value}">${e(label)}</button>`).join('')}</div>`;
            let rows = '';
            if (door.kind === 'aside') rows += row(e(this._t('Slides to')), seg('r3d-door-side', door.side, [['left', this._t('Left')], ['right', this._t('Right')]]));
            if (door.kind === 'swing') rows += row(e(this._t('Hinge')), seg('r3d-door-side', door.side, [['left', this._t('Left')], ['right', this._t('Right')]]));
            if (SWINGS(door.kind)) rows += row(e(this._t('Opens')), seg('r3d-door-swing', door.swing, [['away', this._t('Away from you')], ['toward', this._t('Toward you')]]));
            if (SWINGS(door.kind)) {
                rows += row(e(this._t('How far')), `<input type="range" class="r3d-door-far" min="10" max="170" step="1" value="${Math.round(door.degrees)}"><span class="r3d-fvalue r3d-door-far-value">${Math.round(door.degrees)}°</span>`);
            } else {
                rows += row(e(this._t('How far')), `<input type="range" class="r3d-door-far" min="10" max="120" step="1" value="${Math.round(door.far * 100)}"><span class="r3d-fvalue r3d-door-far-value">${Math.round(door.far * 100)}%</span>`);
            }
            const raw = host._durationToRaw(door.frames);
            rows += row(e(this._t('Duration')), `<input type="range" class="r3d-door-duration" min="0" max="100" step="1" value="${raw}"><span class="r3d-fvalue r3d-door-duration-value">${host._durationLabel(door.frames)}</span>`);
            rows += row(e(this._t('Names')), `<div class="r3d-door-names"><input type="text" class="r3d-door-open-name" value="${rrEscapeHtml(door.open)}" aria-label="${e(this._t('Open'))}" data-rr-i18n-skip="1"><input type="text" class="r3d-door-close-name" value="${rrEscapeHtml(door.close)}" aria-label="${e(this._t('Close'))}" data-rr-i18n-skip="1"></div>`);
            const made = host.customParts.some(part => part && PART_NAMES.includes(part.name));
            const leaves = TWO(door.kind) ? [['door-left', this._t('Left leaf')], ['door-right', this._t('Right leaf')]] : [['door', this._t('Door')]];
            if (made) rows += row(e(this._t('Pick by hand')), `<div class="r3d-door-picks">${leaves.map(([name, label]) =>
                `<button type="button" class="rr-btn-secondary r3d-door-pick" data-part="${name}"${host.customParts.some(part => part && part.name === name) ? '' : ' disabled'}>${e(label)}</button>`).join('')}</div>`);
            const note = door.picked ? this._t('The leaves are picked by hand. Fit again cuts them from the outline instead.')
                : this._t('Drag the yellow edges on the model to fit the part that opens. What is outside them stays still.');
            card.innerHTML = `<div class="r3d-fcard r3d-door-card">
                <div class="r3d-fcard-head lit-section-header"><span class="r3d-row-icon">${ModelDoorPanel.icon()}</span>
                    <span class="r3d-choose-title">${e(this._t('Door'))}</span>
                    <button type="button" class="r3d-card-close" title="${e(this._t('Close'))}">×</button></div>
                <div class="r3d-door-kinds" role="group">${KINDS.map(kind => `<button type="button" class="r3d-door-kind" data-kind="${kind}" aria-pressed="${kind === door.kind}" title="${e(labels[kind])}">
                    ${ModelDoorPanel.kindPicture(kind)}<span>${e(labels[kind])}</span></button>`).join('')}</div>
                <div class="r3d-fgrid r3d-door-form">${rows}
                    <div class="r3d-fnote">${e(note)}</div>
                </div>
                <div class="r3d-door-play">
                    <button type="button" class="rr-btn-secondary r3d-door-play-open"${made ? '' : ' disabled'}>${Database3DEditor.icon('play')}<span data-rr-i18n-skip="1">${rrEscapeHtml(door.open)}</span></button>
                    <button type="button" class="rr-btn-secondary r3d-door-play-close"${made ? '' : ' disabled'}>${Database3DEditor.icon('play')}<span data-rr-i18n-skip="1">${rrEscapeHtml(door.close)}</span></button>
                </div>
                <div class="r3d-door-note">${e(this._t('An event plays them with Play Model Animation. Open stays open until Close is played.'))}</div>
                <div class="r3d-door-foot">
                    <button type="button" class="rr-btn-secondary r3d-door-refit">${e(this._t('Fit again'))}</button>
                    <button type="button" class="rr-btn-secondary r3d-door-remove">${e(this._t('Remove door'))}</button>
                </div>
            </div>`;
            const q = selector => card.querySelector(selector);
            q('.r3d-card-close').addEventListener('click', () => this.close());
            card.querySelectorAll('.r3d-door-kind').forEach(button => button.addEventListener('click', () => {
                if (door.kind === button.dataset.kind) return;
                door.kind = button.dataset.kind;
                this.apply({ play: true });
            }));
            card.querySelectorAll('.r3d-door-side').forEach(button => button.addEventListener('click', () => { door.side = button.dataset.value; this.apply({ play: true }); }));
            card.querySelectorAll('.r3d-door-swing').forEach(button => button.addEventListener('click', () => { door.swing = button.dataset.value; this.apply({ play: true }); }));
            const far = q('.r3d-door-far'), farValue = q('.r3d-door-far-value');
            far.addEventListener('input', () => { farValue.textContent = SWINGS(door.kind) ? far.value + '°' : far.value + '%'; });
            far.addEventListener('change', () => {
                if (SWINGS(door.kind)) door.degrees = Number(far.value); else door.far = Number(far.value) / 100;
                this.apply({ play: true });
            });
            const duration = q('.r3d-door-duration'), durationValue = q('.r3d-door-duration-value');
            duration.addEventListener('input', () => { durationValue.textContent = host._durationLabel(host._rawToDuration(Number(duration.value))); });
            duration.addEventListener('change', () => { door.frames = host._rawToDuration(Number(duration.value)); this.apply({ play: true }); });
            const rename = (input, key) => input.addEventListener('change', () => {
                const value = input.value.trim().slice(0, 60);
                const other = key === 'open' ? door.close : door.open;
                if (!value || value === other) { input.value = door[key]; return; }
                door[key] = value;
                this.apply();
            });
            rename(q('.r3d-door-open-name'), 'open');
            rename(q('.r3d-door-close-name'), 'close');
            q('.r3d-door-play-open').addEventListener('click', () => this.play(door.open));
            q('.r3d-door-play-close').addEventListener('click', () => this.play(door.close));
            card.querySelectorAll('.r3d-door-pick').forEach(button => button.addEventListener('click', () => this.pick(button.dataset.part)));
            q('.r3d-door-refit').addEventListener('click', () => this.refit());
            q('.r3d-door-remove').addEventListener('click', () => this.remove());
        }

        // ------------------------------------------------------------------
        // The area on the model: a rectangle on the door's front, its edges and middle line dragged to fit.

        _svg() {
            const wrap = this.host._detail && this.host._detail.querySelector('.r3d-canvas-wrap');
            if (!wrap) return null;
            let svg = wrap.querySelector('.r3d-door-area');
            if (!svg) {
                svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                svg.setAttribute('class', 'r3d-door-area');
                svg.innerHTML = '<polygon class="r3d-door-rect"/><line class="r3d-door-split"/><g class="r3d-door-grips"></g>';
                const card = wrap.querySelector('.r3d-card');
                wrap.insertBefore(svg, card || null);
            }
            return svg;
        }

        hideArea() {
            this._shown = false;
            const svg = this.host._detail && this.host._detail.querySelector('.r3d-door-area');
            if (svg) svg.style.display = 'none';
        }

        /** From the preview's frame loop: the area follows the view while the card is up, and goes when it is not. */
        frame() {
            if (this.host._cardMode === 'door') this.drawArea();
            else if (this._shown) this.hideArea();
        }

        /** The area's corners and middle line where they are on the canvas, in its pixels; null when it can't be drawn. */
        _screen() {
            const host = this.host, door = this.door, facts = this._facts;
            if (!door || !facts || !host._object || !host._camera || typeof THREE === 'undefined') return null;
            const canvas = host._detail.querySelector('.r3d-db-canvas');
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return null;
            const h = door.across === 'z' ? 2 : 0, depth = 2 - h;
            // Drawn on the front face, so it sits on the door, not inside it.
            const face = h === 0 ? facts.max[depth] : facts.min[depth];
            host._object.updateWorldMatrix(true, false);
            host._camera.updateMatrixWorld(true);
            const project = (hv, yv) => {
                const p = [0, yv, 0]; p[h] = hv; p[depth] = face;
                const v = host._object.localToWorld(new THREE.Vector3().fromArray(p)).project(host._camera);
                return [(v.x + 1) / 2 * rect.width, (1 - v.y) / 2 * rect.height];
            };
            const [h0, y0, h1, y1] = door.area;
            return {
                rect,
                corners: [project(h0, y0), project(h1, y0), project(h1, y1), project(h0, y1)],
                split: TWO(door.kind) ? [project(door.split, y0), project(door.split, y1)] : null,
                face, h, depth
            };
        }

        /** Redrawn as the view moves (the preview's frame loop), and hidden when the card is not up. */
        drawArea() {
            const host = this.host;
            if (host._cardMode !== 'door' || host._selectMode || (this.door && this.door.picked)) { this.hideArea(); return; }
            const svg = this._svg();
            const screen = svg && this._screen();
            if (!screen) { if (svg) svg.style.display = 'none'; return; }
            svg.style.display = 'block';
            this._shown = true;
            const c = screen.corners;
            svg.querySelector('.r3d-door-rect').setAttribute('points', c.map(p => p.map(n => n.toFixed(1)).join(',')).join(' '));
            const line = svg.querySelector('.r3d-door-split');
            if (screen.split) {
                line.style.display = '';
                line.setAttribute('x1', screen.split[0][0]); line.setAttribute('y1', screen.split[0][1]);
                line.setAttribute('x2', screen.split[1][0]); line.setAttribute('y2', screen.split[1][1]);
            } else line.style.display = 'none';
            const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            const grips = [mid(c[0], c[3]), mid(c[1], c[2]), mid(c[0], c[1]), mid(c[2], c[3])];
            if (screen.split) grips.push(mid(screen.split[0], screen.split[1]));
            svg.querySelector('.r3d-door-grips').innerHTML = grips.map((p, i) => `<rect class="r3d-door-grip${i === this._hot ? ' is-hot' : ''}" x="${(p[0] - 4).toFixed(1)}" y="${(p[1] - 4).toFixed(1)}" width="8" height="8"/>`).join('');
        }

        /** Which edge is under the pointer: 0 left, 1 right, 2 bottom, 3 top, 4 the middle line; -1 none. */
        _edgeAt(clientX, clientY) {
            const screen = this._screen();
            if (!screen) return -1;
            const x = clientX - screen.rect.left, y = clientY - screen.rect.top;
            const c = screen.corners;
            const segments = [[c[0], c[3]], [c[1], c[2]], [c[0], c[1]], [c[3], c[2]]];
            if (screen.split) segments.push(screen.split);
            let best = -1, near = 7;
            segments.forEach(([a, b], i) => {
                const dx = b[0] - a[0], dy = b[1] - a[1];
                const len = dx * dx + dy * dy;
                const t = len ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
                const d = Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
                // The middle line wins a tie: it sits inside the edges.
                if (d < near || (i === 4 && d <= near)) { near = d; best = i; }
            });
            return best;
        }

        /** Where the pointer is on the door's front, in model space along its width and up: [h, y], or null. */
        _frontPoint(clientX, clientY) {
            const host = this.host, screen = this._screen();
            if (!screen) return null;
            const ndc = new THREE.Vector2((clientX - screen.rect.left) / screen.rect.width * 2 - 1, -((clientY - screen.rect.top) / screen.rect.height) * 2 + 1);
            const ray = new THREE.Raycaster();
            ray.setFromCamera(ndc, host._camera);
            const local = new THREE.Ray(host._object.worldToLocal(ray.ray.origin.clone()),
                host._object.worldToLocal(ray.ray.origin.clone().add(ray.ray.direction)).sub(host._object.worldToLocal(ray.ray.origin.clone())).normalize());
            const normal = new THREE.Vector3(); normal.setComponent(screen.depth, 1);
            const plane = new THREE.Plane(normal, -screen.face);
            const hit = local.intersectPlane(plane, new THREE.Vector3());
            return hit ? [hit.getComponent(screen.h), hit.y] : null;
        }

        /** The preview's hover: a pointer over an edge says it can be dragged. */
        hover(event, canvas) {
            if (this.host._cardMode !== 'door' || this.host._selectMode || (this.door && this.door.picked) || this._held >= 0) return false;
            const edge = this._edgeAt(event.clientX, event.clientY);
            if (edge !== this._hot) { this._hot = edge; this.drawArea(); }
            if (edge < 0) return false;
            canvas.style.cursor = edge === 2 || edge === 3 ? 'ns-resize' : 'ew-resize';
            return true;
        }

        /** A press on an edge starts dragging it; the door stands closed while its area is fitted. True when taken. */
        press(event) {
            const host = this.host;
            if (host._cardMode !== 'door' || host._selectMode || (this.door && this.door.picked) || event.button !== 0 || event.ctrlKey) return false;
            const edge = this._edgeAt(event.clientX, event.clientY);
            if (edge < 0) return false;
            this._held = edge;
            host._releaseLatches(null);
            host._sim.action = null;
            const move = e => {
                const point = this._frontPoint(e.clientX, e.clientY);
                if (!point) return;
                const door = this.door, area = door.area;
                const facts = this._facts, h = door.across === 'z' ? 2 : 0;
                const lo = [facts.min[h], facts.min[1]], hi = [facts.max[h], facts.max[1]];
                const gap = Math.max(hi[0] - lo[0], hi[1] - lo[1]) * 0.02;
                const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
                if (edge === 0) area[0] = clamp(point[0], lo[0], area[2] - gap);
                else if (edge === 1) area[2] = clamp(point[0], area[0] + gap, hi[0]);
                else if (edge === 2) area[1] = clamp(point[1], lo[1], area[3] - gap);
                else if (edge === 3) area[3] = clamp(point[1], area[1] + gap, hi[1]);
                else door.split = clamp(point[0], area[0] + gap / 2, area[2] - gap / 2);
                if (edge !== 4) door.split = clamp(door.split, area[0], area[2]);
                host._lastInputAt = performance.now();
                this.drawArea();
            };
            const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                this._held = -1;
                this.apply({ play: false });
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            return true;
        }
    }

    root.ModelDoorPanel = ModelDoorPanel;
    if (typeof module !== 'undefined' && module.exports) module.exports = ModelDoorPanel;
})(typeof window !== 'undefined' ? window : globalThis);
