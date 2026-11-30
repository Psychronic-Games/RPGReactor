'use strict';
// The game's half of prop-weapons-new-20261024.test.cjs: split out on 2026-11-28 so that a change to the game's 3D code reruns these
// round trips alone, not the whole sweep they lived in.
// Forge › Prop Builder's newer weapon kinds (2026-10-24): bows and crossbows, staffs and wands, axes,
// hammers, maces and polearms, shields. Every preset builds whole (finite, outward, closed, on the floor,
// within 25k triangles); its hand rig is where a hand holds it; a seed always rolls the same weapon; a
// recipe survives normalize, JSON and the saved GLB; the page offers styles, Shuffle and a few settings;
// and the runtime's own hold (Reactor3D.MapHeld / Held) takes each in the fist the way it takes a sword.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..'), repo = path.join(root, '..');
global.self = global; global.window = global;
require(path.join(repo, 'runtime', 'libs', 'three.js'));
const THREE = global.THREE;
global.rrEscapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const props = path.join(root, 'src', 'forge', 'Props');
const Model = require(path.join(props, 'PropModel.js'));
const Catalog = require(path.join(props, 'PropCatalog.js'));
const Accessory = require(path.join(props, 'AccessoryProp.js'));
const K = require(path.join(props, 'WeaponKit.js'));
const KINDS = { hafted: require(path.join(props, 'HaftedProp.js')), staff: require(path.join(props, 'StaffProp.js')), bow: require(path.join(props, 'RangedProp.js')), shield: require(path.join(props, 'ShieldProp.js')) };
const Optimizer = require(path.join(root, 'src', 'utils', 'GlbOptimizer.js'));
const { PNG } = require(path.join(root, 'node_modules', 'pngjs'));
const encode = t => { const p = new PNG({ width: t.width, height: t.height }); p.data = Buffer.from(t.data); return PNG.sync.write(p); };

const BUDGET = 25000;
const tris = b => b.parts.reduce((n, p) => n + p.index.length / 3, 0);
const finite = b => b.parts.every(p => p.positions.every(Number.isFinite) && p.normals.every(Number.isFinite) && (!p.uvs || p.uvs.every(Number.isFinite)));
const lowest = b => { let l = Infinity; for (const p of b.parts) for (let i = 1; i < p.positions.length; i += 3) l = Math.min(l, p.positions[i]); return l; };

/**
 * What faces the wrong way: every part welded and split into connected shells; a closed shell (under 8% open
 * edges) must have positive volume and no edge walked the same way twice; an open sheet must be two-sided.
 * (The rule prop-catalog.test.cjs holds every kind to.)
 */
function winding(parts) {
    const key = new Map(), tri = [];
    parts.forEach((p, pi) => {
        const P = p.positions, ids = new Int32Array(P.length / 3);
        for (let i = 0; i < ids.length; i++) { const k = Math.round(P[i * 3] / 1e-4) + ',' + Math.round(P[i * 3 + 1] / 1e-4) + ',' + Math.round(P[i * 3 + 2] / 1e-4); let v = key.get(k); if (v === undefined) { v = key.size; key.set(k, v); } ids[i] = v; }
        for (let k = 0; k < p.index.length; k += 3) { const v = [ids[p.index[k]], ids[p.index[k + 1]], ids[p.index[k + 2]]]; if (v[0] !== v[1] && v[1] !== v[2] && v[0] !== v[2]) tri.push({ v, p: [0, 1, 2].map(j => { const i = p.index[k + j]; return [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]; }), part: pi }); }
    });
    const seen = new Set(tri.map(t => { const r = t.v.indexOf(Math.min(...t.v)); return [0, 1, 2].map(i => t.v[(r + i) % 3]).join(); }));
    const list = tri.filter(t => { const v = [t.v[0], t.v[2], t.v[1]], r = v.indexOf(Math.min(...v)); return !seen.has([0, 1, 2].map(i => v[(r + i) % 3]).join()); });
    const par = [...Array(key.size).keys()], find = x => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
    for (const t of list) { par[find(t.v[0])] = find(t.v[1]); par[find(t.v[1])] = find(t.v[2]); }
    const shells = new Map();
    for (const t of list) {
        const r = find(t.v[0]); if (!shells.has(r)) shells.set(r, { n: 0, vol: 0, edges: new Map(), names: new Set() });
        const s = shells.get(r), [a, b, c] = t.p; s.n++; s.names.add(parts[t.part].name);
        s.vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
        for (let e = 0; e < 3; e++) { const x = t.v[e], y = t.v[(e + 1) % 3], k = Math.min(x, y) + ':' + Math.max(x, y), u = s.edges.get(k) || [0, 0]; u[x < y ? 0 : 1]++; s.edges.set(k, u); }
    }
    const problems = [];
    for (const s of shells.values()) {
        let open = 0, flipped = 0;
        for (const [f, b] of s.edges.values()) { if (f + b === 1) open++; else if (f !== b) flipped++; }
        const names = [...s.names].join('+');
        if (open / s.edges.size < 0.08) { if (s.vol < 0) problems.push(names + ': inside out'); if (flipped) problems.push(names + `: ${flipped} edges wound against their neighbors`); }
        else if (![...s.names].every(n => parts.find(p => p.name === n).doubleSided)) problems.push(names + `: an open sheet (${open} open edges)`);
    }
    return problems;
}
const presets = () => Object.entries(KINDS).flatMap(([kind, M]) => M.PRESETS.map(p => ({ kind, M, id: p[0], label: p[1], category: p[2] })));
const RIG = { blade: ['gripBottom', 'gripTop', 'tip', 'edge'], gun: ['gripTop', 'gripBottom', 'trigger', 'muzzle', 'rear', 'stock', 'foreGrip'] };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** The distance from a point to the build's surface (the nearest point of any triangle). */
function nearest(b, q) {
    const P = new THREE.Vector3(...q), tri = new THREE.Triangle(), out = new THREE.Vector3();
    let best = Infinity;
    for (const p of b.parts) {
        const X = p.positions, I = p.index, at = i => new THREE.Vector3(X[i * 3], X[i * 3 + 1], X[i * 3 + 2]);
        for (let k = 0; k < I.length; k += 3) { tri.set(at(I[k]), at(I[k + 1]), at(I[k + 2])); tri.closestPointToPoint(P, out); const d = out.distanceTo(P); if (d < best) best = d; }
    }
    return best;
}

// ── held by a character, through the runtime's own hold ─────────────────────
const Reactor3D = require(path.join(repo, 'runtime', 'reactor_3d.js'));
global.Reactor3D = Reactor3D;
global.ReactorBattleData = require(path.join(root, 'src', 'battle', 'BattleData.js'));
global.ReactorBattleRoomView = require(path.join(repo, 'runtime', 'reactor_battle_room.js'));
/** A body facing +z, both arms hanging, each hand with five marked fingers (as map-held.test.cjs builds it). */
function body() {
    const joint = (name, parent, x, y, z) => { const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b); return b; };
    const rootNode = new THREE.Group(), chest = joint('Chest', rootNode, 0, 1.2, 0), hands = {};
    joint('Head', chest, 0, 0.35, 0);
    for (const [side, sign] of [['Right', -1], ['Left', 1]]) {
        const upper = joint(side + 'UpperArm', chest, sign * 0.2, 0.2, 0), fore = joint(side + 'LowerArm', upper, 0, -0.3, 0), hand = joint(side + 'Hand', fore, 0, -0.3, 0), points = {};
        for (const [name, base, tip] of [['thumb', [0.02, -0.06, 0.05], [0.02, -0.1, 0.07]], ['index', [0, -0.1, 0.03], [0, -0.16, 0.03]], ['middle', [0, -0.1, 0.01], [0, -0.17, 0.01]], ['ring', [0, -0.1, -0.01], [0, -0.16, -0.01]], ['pinky', [0, -0.1, -0.03], [0, -0.15, -0.03]]])
            points[name] = { base: [-sign * base[0], base[1], base[2]], tip: [-sign * tip[0], tip[1], tip[2]] };
        Reactor3D.attachRigFingers(rootNode, hand, side, points, null);
        hands[side] = hand;
    }
    rootNode.userData.glbSize = { x: 0.6, y: 1.8, z: 0.3 };
    rootNode.updateMatrixWorld(true);
    return { root: rootNode, hands };
}
/** The saved GLB as the game has it: its meshes in its own frame. */
async function glbObject(b) {
    const { json, bin } = Optimizer.parseGlb(await Model.toGlb(b, 'held', encode));
    const data = i => { const a = json.accessors[i], v = json.bufferViews[a.bufferView], n = { SCALAR: 1, VEC3: 3 }[a.type], T = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType], off = bin.byteOffset + v.byteOffset + (a.byteOffset || 0); return new T(bin.buffer.slice(off, off + a.count * n * T.BYTES_PER_ELEMENT)); };
    const g = new THREE.Group(), box = new THREE.Box3();
    for (const m of json.meshes) for (const p of m.primitives) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(data(p.attributes.POSITION), 3)); geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(data(p.indices)), 1)); geo.computeBoundingBox(); box.union(geo.boundingBox); g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial())); }
    const size = box.getSize(new THREE.Vector3());
    g.userData.glbSize = { x: size.x, y: size.y, z: size.z };
    return g;
}

test('a character holds them as it holds a sword: in the fist by the grip, the edge (a bow\'s back, a shield\'s face) toward the knuckles', async () => {
    const M = Reactor3D.MapHeld, kept = {};
    for (const name of ['characterModelSpec', 'databaseModelSpec', 'loadModel', 'loadModelSidecar', 'characterGround']) kept[name] = Reactor3D[name];
    global.$gameMap = { mapId: () => 5 }; global.Graphics = { frameCount: 0 };
    try {
        for (const [kind, recipe, attachment, hands] of [['bow', { preset: 'recurve' }, 'leftHand', 'one'], ['staff', { preset: 'wizard' }, 'rightHand', 'one'], ['hafted', { preset: 'handaxe' }, 'rightHand', 'one'], ['hafted', { preset: 'halberd' }, 'rightHand', 'both'], ['shield', { preset: 'heater' }, 'leftHand', 'one'], ['bow', { preset: 'crossbow' }, 'rightHand', 'both']]) {
            const b = Model.build(KINDS[kind].normalize(recipe)), sidecar = JSON.parse(JSON.stringify(Model.sidecar(b))), object = await glbObject(b), what = kind + ' ' + recipe.preset;
            const rig = Reactor3D.readHeldRig(sidecar);
            assert.ok(rig, what + ': the runtime reads its rig');
            Reactor3D.characterModelSpec = () => ({ name: 'Actors/Unit', size: 1.8, scale: 1 });
            Reactor3D.databaseModelSpec = () => ({ name: 'Weapons/' + what, ext: '.glb', file: '', size: Math.max(object.userData.glbSize.x, object.userData.glbSize.z), scale: 1 });
            Reactor3D.loadModel = async () => object; Reactor3D.loadModelSidecar = async () => sidecar; Reactor3D.characterGround = () => 0;
            const unit = { _realX: 4, _realY: 4, _x: 4, _y: 4, eventId: () => 1, direction: () => 2, isMoving: () => false };
            const who = body(); who.root.position.set(4.5, 0, 4.5); who.root.updateMatrixWorld(true);
            assert.equal(M.show(unit, { battler: { weapons: () => [{ id: 1 }] }, hold: 'fist', attachment, hands, gripY: 0, duration: 0 }), true, what);
            await new Promise(r => setImmediate(r));
            Graphics.frameCount++; M.update({ object: who.root, character: unit }, unit, null, false);
            const held = M.states.get('e1').record.object, hand = who.hands[attachment === 'leftHand' ? 'Left' : 'Right'];
            assert.equal(held.parent, hand, what + ' rides the hand');
            held.updateWorldMatrix(true, true);
            const w = k => held.localToWorld(new THREE.Vector3(...rig.markers[k])), wrist = hand.getWorldPosition(new THREE.Vector3());
            const grip = w('gripTop').add(w('gripBottom')).multiplyScalar(0.5);
            assert.ok(grip.distanceTo(wrist) < 0.2, `${what}: the grip is in the hand (${grip.distanceTo(wrist).toFixed(3)} m from the wrist)`);
            const tip = w(rig.template === 'gun' ? 'muzzle' : 'tip');
            assert.ok(tip.distanceTo(wrist) > grip.distanceTo(wrist) + 0.1, what + ': its business end out beyond the hand');
            if (rig.template === 'blade') {
                const L = Reactor3D._handGrips.get(hand).layout, q = hand.getWorldQuaternion(new THREE.Quaternion());
                const axis = w('gripTop').sub(w('gripBottom')).normalize(), off = w('edge').sub(w('gripTop'));
                off.addScaledVector(axis, -off.dot(axis)).normalize();
                assert.ok(off.dot(new THREE.Vector3(...L.along).applyQuaternion(q)) > 0.8, what + ': its edge faces the way the knuckles do');
                assert.ok(Math.abs(axis.dot(new THREE.Vector3(...L.across).applyQuaternion(q))) > 0.8, what + ': its handle lies across the palm');
            }
            M.clear();
        }
    } finally {
        M.clear();
        Object.assign(Reactor3D, kept);
        delete global.$gameMap; delete global.Graphics;
    }
});
