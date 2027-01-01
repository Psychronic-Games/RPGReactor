// Database › 3D Models › Door (ModelDoorPanel): one choice makes a model a door that opens and closes. Owner, 2026-12-14:
// animating Door-01 by hand took half an hour of selecting and posing each side. Also the lassos: the freehand one draws
// only its line until it closes, and the polygon lasso clicks corners.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('../../runtime/reactor_3d.js');
global.Reactor3D = global.Reactor3D || R;
const Door = require('../src/database/ModelDoorPanel.js');
const Editor = require('../src/database/Database3DEditor.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

/** A model's facts (ModelDoorPanel.facts) from boxes: each box its 12 triangles, one mesh. */
function factsOf(boxes) {
    const corners = [], index = [];
    for (const [x0, y0, z0, x1, y1, z1] of boxes) {
        const base = corners.length / 3;
        for (const [x, y, z] of [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]) corners.push(x, y, z);
        for (const [a, b, c] of [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [0, 4, 5], [0, 5, 1], [3, 2, 6], [3, 6, 7], [0, 3, 7], [0, 7, 4], [1, 5, 6], [1, 6, 2]]) index.push(base + a, base + b, base + c);
    }
    const count = index.length / 3;
    const middles = new Float32Array(count * 3);
    for (let t = 0; t < count; t++) for (let c = 0; c < 3; c++) for (let a = 0; a < 3; a++) middles[t * 3 + a] += corners[index[t * 3 + c] * 3 + a] / 3;
    const min = [0, 1, 2].map(a => Math.min(...corners.filter((_, i) => i % 3 === a)));
    const max = [0, 1, 2].map(a => Math.max(...corners.filter((_, i) => i % 3 === a)));
    return { meshes: [{ count, middles, corners: Float32Array.from(corners), at: n => index[n] }], min, max };
}

// A framed door: two posts and a lintel and a sill reaching the outside, a leaf panel inside them.
const framed = factsOf([
    [-0.5, 0, -0.05, -0.4, 1, 0.05], [0.4, 0, -0.05, 0.5, 1, 0.05],
    [-0.4, 0.9, -0.05, 0.4, 1, 0.05], [-0.4, 0, -0.05, 0.4, 0.05, 0.05],
    [-0.38, 0.06, -0.02, 0.38, 0.88, 0.02]
]);

test('the area that opens is guessed from the model: the leaves inside a frame, or the whole of a door without one', () => {
    assert.equal(Door.acrossOf(framed.min, framed.max), 'x');
    assert.equal(Door.acrossOf([0, 0, -1], [0.1, 2, 1]), 'z');
    const area = Door.guessArea(framed, 'x').map(n => +n.toFixed(3));
    assert.deepEqual(area, [-0.38, 0.06, 0.38, 0.88]);
    const slab = factsOf([[-0.4, 0, -0.03, 0.4, 1, 0.03]]);
    assert.deepEqual(Door.guessArea(slab, 'x').map(n => +n.toFixed(3)), [-0.4, 0, 0.4, 1]);
});

test('two leaves split at the middle line; what is outside the area stays with the model', () => {
    const door = Door.normalize({ kind: 'apart', area: [-0.385, 0.055, 0.385, 0.885], split: 0 });
    const leaves = Door.leafTriangles(framed, door);
    const ids = runs => R.expandTriRanges(runs || []);
    // The frame is the first 48 triangles; the leaf panel is 48..59, its middles either side of 0 only at its ends.
    const left = ids(leaves['door-left'][0]), right = ids(leaves['door-right'][0]);
    assert.ok(left.length && right.length);
    assert.ok([...left, ...right].every(t => t >= 48), 'no frame triangle moves');
    assert.equal(new Set([...left, ...right]).size, left.length + right.length, 'no triangle is in both');
    const one = Door.leafTriangles(framed, Door.normalize({ kind: 'swing', area: [-0.385, 0.055, 0.385, 0.885] }));
    assert.deepEqual(Object.keys(one), ['door']);
    assert.equal(ids(one.door[0]).length, 12);
});

test('each kind opens the way its name says: slides by the leaf\'s width, swings about the hinge edge, away or toward the front', () => {
    const area = [-0.4, 0, 0.4, 1];
    const motions = kind => Door.leafMotions(Door.normalize({ kind, area, split: 0, far: 1, side: 'left', swing: 'away', degrees: 90 }), framed);
    const apart = motions('apart');
    assert.deepEqual(apart.map(m => m.name), ['door-left', 'door-right']);
    assert.ok(Math.abs(apart[0].move[0] + 0.4) < 1e-9 && Math.abs(apart[1].move[0] - 0.4) < 1e-9);
    assert.deepEqual(motions('up')[0].move.map(n => +n.toFixed(3)), [0, 1, 0]);
    const aside = Door.leafMotions(Door.normalize({ kind: 'aside', area, side: 'right', far: 0.5 }), framed)[0];
    assert.ok(Math.abs(aside.move[0] - 0.4) < 1e-9, 'slides right by half its width');
    // Seen from the front (+Z for a door wide along X), a leaf hinged on the left opening away turns its free edge to -Z.
    const swing = motions('swing')[0];
    assert.equal(swing.pivot[0], -0.4);
    const turnFree = (pivotX, deg) => { const r = 0.8 * Math.sign(-pivotX), a = deg * Math.PI / 180; return -r * Math.sin(a); };
    assert.ok(turnFree(swing.pivot[0], swing.turn) < 0, 'away from the front');
    const toward = Door.leafMotions(Door.normalize({ kind: 'swing', area, side: 'left', swing: 'toward', degrees: 90 }), framed)[0];
    assert.ok(turnFree(toward.pivot[0], toward.turn) > 0, 'toward the front');
    const both = motions('swingApart');
    assert.equal(both[0].pivot[0], -0.4);
    assert.equal(both[1].pivot[0], 0.4);
    assert.equal(Math.sign(both[0].turn), -Math.sign(both[1].turn), 'the two leaves turn opposite ways');
});

test('the settings read leniently, and model.json keeps them while there is a door', () => {
    const n = Door.normalize({ kind: 'nonsense', far: 9, degrees: -5, frames: 1, area: [0.4, 1, -0.4, 0], split: 3, open: '  ', close: 'shut' });
    assert.equal(n.kind, 'apart');
    assert.equal(n.far, 1.2);
    assert.equal(n.degrees, 10);
    assert.equal(n.frames, 6);
    assert.deepEqual(n.area, [-0.4, 0, 0.4, 1]);
    assert.equal(n.split, 0.4);
    assert.equal(n.open, 'open');
    assert.equal(n.close, 'shut');
    assert.equal(Door.normalize(null), null);
    const kept = JSON.parse(Editor.mergeSidecar('{"door":{"kind":"up"},"other":1}', [], [], {}, [], undefined, undefined, undefined, undefined));
    assert.deepEqual(kept.door, { kind: 'up' }, 'undefined leaves it');
    const gone = JSON.parse(Editor.mergeSidecar('{"door":{"kind":"up"},"other":1}', [], [], {}, [], undefined, undefined, undefined, null));
    assert.equal(gone.door, undefined);
    assert.equal(gone.other, 1);
});

test('leaves picked by hand are kept as they are, and the hinge and the slide follow them', () => {
    // An arch the outline can't fit: the leaf (48..59) and a wall piece (0..11) inside the same rectangle. Only the leaf
    // is picked, split by hand into its own two halves.
    const ids = runs => R.expandTriRanges(runs || []);
    const leftHalf = [48, 49, 50, 51, 52, 53], rightHalf = [54, 55, 56, 57, 58, 59];
    const parts = [{ name: 'door-left', meshes: { 0: R.compressTriRanges(leftHalf) } }, { name: 'door-right', meshes: { 0: R.compressTriRanges(rightHalf) } }, { name: 'lamp', meshes: { 0: [[0, 12]] } }];
    const door = Door.normalize({ kind: 'apart', area: [-0.5, 0, 0.5, 1], split: 0.3, picked: true });
    assert.equal(door.picked, true);
    const picked = Door.pickedTriangles(framed, door, parts);
    assert.deepEqual(ids(picked['door-left'][0]), leftHalf, 'kept as picked');
    assert.deepEqual(ids(picked['door-right'][0]), rightHalf);
    // The area is the leaves' own, not the outline's.
    assert.deepEqual(door.area.map(n => +n.toFixed(3)), [-0.38, 0.06, 0.38, 0.88]);
    // One leaf from two: every picked triangle, and only those.
    const one = Door.normalize({ kind: 'swing', picked: true });
    assert.deepEqual(ids(Door.pickedTriangles(framed, one, parts).door[0]), [...leftHalf, ...rightHalf]);
    assert.equal(one.area[0].toFixed(2), '-0.38', 'the hinge is at the leaf\'s edge');
    // Two from one: cut at the leaf's middle.
    const two = Door.normalize({ kind: 'swingApart', picked: true });
    const cut = Door.pickedTriangles(framed, two, [{ name: 'door', meshes: { 0: [[48, 12]] } }]);
    assert.ok(ids(cut['door-left'][0]).length && ids(cut['door-right'][0]).length);
    assert.equal(ids(cut['door-left'][0]).length + ids(cut['door-right'][0]).length, 12);
    // Nothing picked: the card goes back to the outline.
    assert.equal(Door.pickedTriangles(framed, Door.normalize({ kind: 'apart' }), [{ name: 'door-left', meshes: {} }]), null);
    assert.equal(Door.normalize({ picked: 'yes' }).picked, undefined);
    // The selection tools hand the leaf back to the Door card.
    const editor = read('src/database/Database3DEditor.js');
    assert.match(editor, /if \(this\.doorPanel && this\.doorPanel\.leafPicked\(part\.name, doorPick\)\) return;/);
    assert.match(read('src/database/ModelDoorPanel.js'), /host\._doorPick = true;\s*this\.hideArea\(\);\s*host\.setTool\('select'\);/);
});

test('the door is a choice of the Animate chooser, its card and area wired into the 3D Models page', () => {
    const editor = read('src/database/Database3DEditor.js');
    assert.match(editor, /id: 'door', label: this\._t\('Door'\)/);
    assert.match(editor, /if \(kind === 'door'\) \{\s*if \(this\.doorPanel\) this\.doorPanel\.open\(\);/);
    assert.match(editor, /this\.doorPanel\.renderCard\(card\)/);
    assert.match(editor, /this\.doorPanel && this\.doorPanel\.press\(event\)/);
    assert.match(editor, /this\.doorPanel\?\.frame\(\);/);
    assert.match(editor, /this\.rawSurface, this\.rawDoor, this\.rawShading\)\);/);
    assert.match(read('index.html'), /src="src\/database\/ModelDoorPanel\.js"/);
    // The door's animations are held poses: open stays open until close.
    const panel = read('src/database/ModelDoorPanel.js');
    assert.match(panel, /type: 'pose', trigger: 'action', resize: \[1, 1, 1\], period: door\.frames, hold: true, exact: true/);
});

test('the lasso draws only its line until it closes; the polygon lasso clicks corners that snap to the model', () => {
    const editor = read('src/database/Database3DEditor.js');
    assert.match(editor, /<polyline class="r3d-lasso-shape"\/>/);
    assert.doesNotMatch(editor, /<polygon class="r3d-lasso-shape"/);
    assert.match(editor, /\['polygon', this\._t\('Polygon lasso'\)/);
    assert.match(editor, /} else if \(shape === 'polygon'\) \{\s*\/\/ A corner a click/);
    assert.match(editor, /_polygonPoint\(x, y, free\) \{/);
    assert.match(read('css/styles.css'), /\.r3d-lasso-shape \{ fill: none;/);
});
