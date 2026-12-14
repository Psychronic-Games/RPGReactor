'use strict';
// A cinematic shot's eye stands in front of what is between it and the action (reactor_battle_room.js,
// distanceInsideRoom). It was held by each object's box alone: a tree's is ten tiles across and mostly air, and on a
// forest map the eye was pulled in to its least, three tiles, in a third of the close shots, the picture a chest (troop
// 9 on Open Road: Forest, 2026-12-13). The box is now the first test and the ray is cast at the shapes inside it. The
// shadow casters that stand in for the cast are battlers, never in the way (and measuring them cost 51 ms).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const runtime = path.join(__dirname, '..', '..', 'runtime');
require(path.join(runtime, 'libs/three.js'));
const T = globalThis.THREE;

function view(build) {
    const scope = { THREE: T, Reactor3D: {}, effekseer: {}, document: {} };
    vm.runInNewContext(fs.readFileSync(path.join(runtime, 'reactor_battle_room.js'), 'utf8'), scope);
    const room = Object.create(scope.ReactorBattleRoomView.prototype);
    const scene = new T.Scene();
    Object.assign(room, { scene, models: new Map(), billboards: new Map(), frame: 0, cinematicShot: {}, settings: {}, map: { width: 40, height: 40, reactor3d: {} } });
    build(scene);
    scene.updateMatrixWorld(true);
    return room;
}

// A tree at tile (x, 17): a thin trunk, a wide crown from three tiles up. Its box spans eight tiles.
function tree(scene, x, { caster = false } = {}) {
    const group = new T.Group();
    const trunk = new T.Mesh(new T.CylinderGeometry(.3, .3, 6, 8), new T.MeshBasicMaterial());
    trunk.position.set(x + .5, 3, 17.5);
    const crown = new T.Mesh(new T.ConeGeometry(4, 9, 12), new T.MeshBasicMaterial());
    crown.position.set(x + .5, 7.5, 17.5);
    group.add(trunk, crown);
    if (caster) group.userData.rrCasterGroup = true;
    scene.add(group);
}

// The shot looks at (10, 13) a tile up, its eye 12 tiles back toward +y, low (pitch 10): it passes the tree under its crown.
const shot = { x: 10, y: 13, z: 1, yaw: 0, pitch: 10, distance: 12 };

test('the eye is held by what the ray meets, not by the box round it', () => {
    const beside = view(scene => tree(scene, 11.6));
    assert.equal(beside.distanceInsideRoom({ ...shot }), 12, 'the ray passes inside the tree\'s box but misses its trunk and crown');
    const inLine = view(scene => tree(scene, 10));
    const held = inLine.distanceInsideRoom({ ...shot });
    assert.ok(held > 3 && held < 4, `a trunk in line holds the eye in front of it (${held.toFixed(2)})`);
});

test('the shadow casters standing in for the cast never hold the eye', () => {
    const room = view(scene => tree(scene, 10, { caster: true }));
    assert.equal(room.distanceInsideRoom({ ...shot }), 12);
    assert.equal(room.eyeBlockers().length, 0);
});

// The actor's command window ("commandWindow": "battler") stands where the actor is in the battle's resting picture:
// placed through the moving cinematic camera it flew across the screen with each swoop and stuck to its edges (troop 9,
// 2026-12-13), and once chosen it closes where it stood (it jumped to the screen's corner).
test('the command window is placed by the resting picture and closes where it stood', () => {
    const presentation = fs.readFileSync(path.join(runtime, 'reactor_battle_presentation.js'), 'utf8');
    const anchor = presentation.slice(presentation.indexOf('    P.anchorCommandWindow=function(window){'), presentation.indexOf('    P.installCommandWindowAnchor='));
    assert.match(anchor, /P\.battlerScreenBox\(actor,\{atRest:true\}\)/);
    assert.match(anchor, /if\(!actor\)\{const kept=window\._rrAnchored;if\(kept&&window\.openness>0\)\{window\.x=kept\.x;window\.y=kept\.y;\}return;\}/);
    // The resting picture is the camera as set for the battle, a cinematic shot left out.
    const scope = { THREE: T, Reactor3D: { aimCamera: (camera, target, { yaw, pitch, distance }) => {
        const y = yaw * Math.PI / 180, p = pitch * Math.PI / 180;
        camera.position.set(target.x + .5 - Math.sin(y) * Math.cos(p) * distance, target.y + Math.sin(p) * distance, target.z + .5 + Math.cos(y) * Math.cos(p) * distance);
        camera.lookAt(target.x + .5, target.y, target.z + .5);
    }, Camera: { normalizeState: s => s, MODES: { fixed: { yaw: 0, pitch: 30, fov: 40, distance: 20 } } } }, effekseer: {}, document: {} };
    vm.runInNewContext(fs.readFileSync(path.join(runtime, 'reactor_battle_room.js'), 'utf8'), scope);
    const room = Object.create(scope.ReactorBattleRoomView.prototype);
    const camera = new T.PerspectiveCamera(40, 16 / 9, .1, 2000);
    Object.assign(room, { camera, width: 1600, height: 900, models: new Map(), billboards: new Map(), assets: {},
        settings: { cameraSource: 'custom', camera: { mode: 'cinematic', x: 10, y: 10, z: 0, yaw: 0, pitch: 30, distance: 20, fov: 40 } } });
    // The shown camera is somewhere else entirely (a close shot): the resting picture is unchanged by it.
    camera.position.set(30, 2, 30); camera.lookAt(60, 2, 30); camera.updateMatrixWorld(true);
    const centre = room.projectAtRest({ x: 10, y: 10, z: 0 });
    assert.ok(Math.abs(centre.x - 800) < 1 && Math.abs(centre.y - 450) < 1, `what the overview looks at is mid-screen (${centre.x.toFixed(1)}, ${centre.y.toFixed(1)})`);
    const shown = room.project({ x: 10, y: 10, z: 0 });
    assert.ok(!shown.visible || Math.abs(shown.x - 800) > 50, "the shown camera puts it elsewhere");
});
