/**
 * Skin weights measured through the model (ModelRigger.computeWeights, owner 2026-12-05: Carol's long coat followed
 * her hands and legs). A sheet hanging from a torso, with an arm hanging beside it and not touching it: by straight
 * distance the arm is nearest the sheet's edge, through the model the torso is, since the arm reaches it only across air.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const Rig = require('../src/database/ModelRigger.js');

/** A closed box's twelve triangles, appended to positions/index. */
function box(out, [x0, y0, z0], [x1, y1, z1]) {
    const base = out.positions.length / 3;
    for (const [x, y, z] of [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]) out.positions.push(x, y, z);
    for (const [a, b, c] of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5]]) out.index.push(base + a, base + b, base + c);
}
/** A sheet of quads in the x-y plane at depth z, from its top edge down. */
function sheet(out, x0, x1, y0, y1, z, steps = 8) {
    const base = out.positions.length / 3;
    for (let j = 0; j <= steps; j++) for (let i = 0; i <= steps; i++) out.positions.push(x0 + (x1 - x0) * i / steps, y1 - (y1 - y0) * j / steps, z);
    for (let j = 0; j < steps; j++) for (let i = 0; i < steps; i++) {
        const a = base + j * (steps + 1) + i, b = a + 1, c = a + steps + 1, d = c + 1;
        out.index.push(a, c, b, b, c, d);
    }
    return base;
}

test('a hanging sheet follows the torso it hangs from, not the arm beside it', () => {
    const model = { positions: [], index: [] };
    box(model, [-1, 4, -0.5], [1, 8, 0.5]);                 // the torso
    const first = sheet(model, -1, 1, 0.5, 4, -0.5);       // the coat's back, hanging from the torso's lower edge
    box(model, [1.3, 1, -0.2], [1.7, 7, 0.2]);              // the arm, apart from both
    const bones = [
        { name: 'Hips', parent: -1, head: [0, 4, 0], tail: [0, 8, 0] },
        { name: 'RightArm', parent: 0, head: [1.5, 7, 0], tail: [1.5, 1, 0] }
    ];
    const meshes = [{ positions: Float32Array.from(model.positions), index: Uint32Array.from(model.index) }];
    // The sheet's corner nearest the arm, low down.
    const corner = first + 6 * 9 + 8;
    assert.deepEqual(Array.from(meshes[0].positions.slice(corner * 3, corner * 3 + 3)).map(v => Math.round(v * 100) / 100), [1, 1.38, -0.5]);
    const top = (result, v) => result.indices[v * 4];
    const straight = Rig.computeWeights(meshes, bones, { height: 8, geodesic: false, smoothPasses: 0 })[0];
    assert.equal(bones[top(straight, corner)].name, 'RightArm', 'by straight distance the arm is nearer');
    const through = Rig.computeWeights(meshes, bones, { height: 8, smoothPasses: 0 })[0];
    assert.equal(bones[top(through, corner)].name, 'Hips', 'through the model the torso is: the arm reaches the sheet only across air');
    // The arm's own surface stays the arm's.
    const armVertex = model.positions.length / 3 - 1;
    assert.equal(bones[top(through, armVertex)].name, 'RightArm');
});

test('the front/rear gate is a long body\'s (a quadruped\'s), not an upright one\'s: legs ahead of the middle still claim the back', () => {
    const model = { positions: [], index: [] };
    box(model, [-0.3, 0, -0.4], [0.3, 4, 0.2]);
    const bones = [
        { name: 'Hips', parent: -1, head: [0, 4, 0.3], tail: [0, 6, 0.3] },
        { name: 'Leg', parent: 0, head: [0, 4, 0.3], tail: [0, 0, 0.3] },
        { name: 'LeftArm', parent: 0, head: [2, 7, 0], tail: [3, 4, 0] },
        { name: 'RightArm', parent: 0, head: [-2, 7, 0], tail: [-3, 4, 0] }
    ];
    const meshes = [{ positions: Float32Array.from(model.positions), index: Uint32Array.from(model.index) }];
    const result = Rig.computeWeights(meshes, bones, { height: 7, geodesic: false, smoothPasses: 0 })[0];
    // The box's back lower corner (z -0.4) is the leg's, though the leg stands ahead of the middle (z 0.3).
    assert.equal(bones[result.indices[0]].name, 'Leg');
});

test('a bone inside a hollow body (a coat open at the neck and sleeves) reaches its walls: the back is the chest\'s, not the arm\'s', () => {
    // An open tube for the torso: four walls, no top or bottom, so its inside is the outside's air. The chest bone runs
    // up its middle, a tile from each wall; an arm stands against the right wall. (Owner, 2026-12-06: Fleagus's chest
    // bone never reached his coat across the air inside it, and his arms took his whole upper back.)
    const model = { positions: [], index: [] };
    const wall = (corners, steps = 16) => {
        const [a, b, c] = corners, base = model.positions.length / 3;
        for (let j = 0; j <= steps; j++) for (let i = 0; i <= steps; i++)
            for (let k = 0; k < 3; k++) model.positions.push(a[k] + (b[k] - a[k]) * i / steps + (c[k] - a[k]) * j / steps);
        for (let j = 0; j < steps; j++) for (let i = 0; i < steps; i++) {
            const p = base + j * (steps + 1) + i, q = p + 1, r = p + steps + 1, s = r + 1;
            model.index.push(p, r, q, q, r, s);
        }
        return base;
    };
    const back = wall([[-1, 4, -1], [1, 4, -1], [-1, 8, -1]]);
    wall([[-1, 4, 1], [1, 4, 1], [-1, 8, 1]]);
    wall([[-1, 4, -1], [-1, 4, 1], [-1, 8, -1]]);
    wall([[1, 4, -1], [1, 4, 1], [1, 8, -1]]);
    box(model, [1, 2, -0.3], [1.4, 8, 0.3]);
    const bones = [
        { name: 'Chest', parent: -1, head: [0, 4, 0], tail: [0, 8, 0] },
        { name: 'RightUpperArm', parent: 0, head: [1.2, 8, 0], tail: [1.2, 2, 0] }
    ];
    const meshes = [{ positions: Float32Array.from(model.positions), index: Uint32Array.from(model.index) }];
    // The middle of the back wall, three quarters of the way up.
    const middle = back + 12 * 17 + 8;
    assert.deepEqual(Array.from(meshes[0].positions.slice(middle * 3, middle * 3 + 3)), [0, 7, -1]);
    const through = Rig.computeWeights(meshes, bones, { height: 8, smoothPasses: 0 })[0];
    assert.equal(bones[through.indices[middle * 4]].name, 'Chest', 'the chest reaches the wall behind it across the air inside');
    assert.ok(through.weights[middle * 4] > 200, 'and holds it: ' + through.weights[middle * 4] + ' of 255');
    // The arm keeps its own surface.
    const armVertex = model.positions.length / 3 - 1;
    assert.equal(bones[through.indices[armVertex * 4]].name, 'RightUpperArm');
});
