'use strict';
// A placed model's collision footprint (reactor_3d_models.js buildModelCollisionMask / blocksTile), 2026-12-06: the
// owner walked through the back of the Reactor room's left computer, to its middle. A lighter model drawn as a shell of
// walls had an outline and no inside, and a model off the grid had the middle of a tile looked for on one side only.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..', '..');
require(path.join(root, 'runtime', 'libs', 'three.js'));
const R = require(path.join(root, 'runtime', 'reactor_3d.js'));
require(path.join(root, 'runtime', 'reactor_3d_lighting.js'));
require(path.join(root, 'runtime', 'reactor_3d_models.js'));
const T = global.THREE;

/** Four walls of a 2 by 2 box, 1 tall, no floor and no lid (open toward `gap` on one side when given), as a template. */
function shell(gap) {
    // Planes only, standing: a box for each wall would give it a top.
    const g = new T.Group();
    const plane = (x0, z0, x1, z1) => {
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.Float32BufferAttribute([x0, 0, z0, x1, 0, z1, x1, 1, z1, x0, 0, z0, x1, 1, z1, x0, 1, z0], 3));
        g.add(new T.Mesh(geo));
    };
    plane(-1, -1, 1, -1); plane(1, -1, 1, 1); plane(-1, 1, -1, -1);
    if (gap) { plane(1, 1, 0.5, 1); plane(-0.5, 1, -1, 1); } else plane(1, 1, -1, 1);
    g.userData.glbSize = { x: 2, y: 1, z: 2 };
    return g;
}

test('a shell of walls is solid inside; one with a doorway stays open inside', () => {
    const spec = { size: 2, scale: 1 };
    const closed = R.buildModelCollisionMask(shell(false), null, spec);
    assert.equal(closed.blocksTile(0, 0), true, 'the middle of a closed shell blocks');
    const open = R.buildModelCollisionMask(shell(true), null, spec);
    assert.equal(open.blocksTile(0, 0), false, 'a shell open to the outside (a doorway) stays walkable inside');
    R.COLLISION_FILL_ENCLOSED = false;
    try { assert.equal(R.buildModelCollisionMask(shell(false), null, spec).blocksTile(0, 0), false, 'switched off: the outline alone, as before'); }
    finally { R.COLLISION_FILL_ENCLOSED = true; }
});

test('a tile\'s middle is looked for on both sides of it alike, a model on the grid or off it', () => {
    const mask = R.buildModelCollisionMask(shell(false), null, { size: 2, scale: 1 });
    // The model's edge 0.01 of a tile from the middle of the tile beside it, on either side.
    assert.equal(mask.blocksTile(-1.01, 0), mask.blocksTile(1.01, 0), 'west as east');
    assert.equal(mask.blocksTile(0, -1.01), mask.blocksTile(0, 1.01), 'north as south');
    assert.equal(mask.blocksTile(-1.01, 0), true, 'a wall a hair from the middle blocks it');
});

test('a solid upper casing hugging the base blocks the tile beside it, while a wide overhang stays walkable under', () => {
    // A console whose base reaches Z = -0.68 below walking height and whose upper CRT back reaches Z = -0.95 at
    // chest/head height (y = 2.1..2.4), plus a distant awning 2 tiles out at the same height.
    const g = new T.Group();
    const box = (w, h, d, y, z) => {
        const geo = new T.BoxGeometry(w, h, d);
        geo.translate(0, y, z);
        g.add(new T.Mesh(geo));
    };
    box(2, 1.0, 1.6, 0.5, 0.12);   // base: Z = [-0.68, +0.92]
    box(2, 0.4, 0.6, 2.2, -0.65);  // CRT upper back hugging base: Z = [-0.95, -0.35]
    box(1, 0.3, 2.0, 2.1, 2.2);    // wide overhang extending far past the base: Z = [1.2, 3.2]
    g.userData.glbSize = { x: 2, y: 2.4, z: 4.15 };
    const mask = R.buildModelCollisionMask(g, null, { size: 4.15, scale: 1 });
    assert.equal(mask.blocksTile(0, -1.01), true, 'upper casing hugging the base blocks an off-grid tile beside it');
    assert.equal(mask.blocksTile(0, 2.5), false, 'a wide overhang stays walkable underneath');
});
