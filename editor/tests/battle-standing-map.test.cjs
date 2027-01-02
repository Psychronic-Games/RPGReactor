'use strict';
// A battle on the map it starts on is fought in the world that stands there (Reactor3D.StandingMap): lent, given back
// with the party's models in it, and waiting for that map alone. (The battle had built a bare copy with no neighbors
// and blank tunnels. Owner, 2027-01-01.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { followerWorld } = require('./helpers/follower-world.cjs');

function lent() {
    const w = followerWorld({ flat: false, party: [1] }), R = w.Reactor3D, T = w.THREE, S = R.StandingMap, N = R.Neighbors;
    const models = new T.Group(), root = new T.Scene(), prop = R.PROP_EVENT_BASE;
    models.name = 'character-models'; root.add(models);
    const holder = more => { const object = new T.Object3D(); models.add(object); return Object.assign({ object, rules: [], effects: [] }, more); };
    const held = { p: holder(), e1: holder(), tree: holder(), lamp: holder({ effects: [{}] }) };
    const scene = { _scene: root, modelsGroup: () => models, _modelInstances: new Map([['p', held.p], ['e1', held.e1], ['e' + (prop + 1), held.tree], ['e' + (prop + 2), held.lamp]]),
        destroyed: 0, destroy() { this.destroyed++; this._scene = null; } };
    const live = { scene, viewport: {} };
    R._viewport = live.viewport; N.live = live; N.crossing = null;
    w.$dataMap = w.$dataMap || {};
    const map = { id: 8, tileset: 3 };
    w.$gameMap.mapId = () => map.id; w.$gameMap.tilesetId = () => map.tileset;
    w.Scene_Map = function() {}; w.SceneManager = w.SceneManager || {};
    return { w, S, N, scene, live, held, models, map, prop };
}

test('the battle takes the map\'s world, and gives it back to that map as it was', () => {
    const { w, S, scene, live, held, models, map, prop } = lent();
    assert.equal(S.take(), live);
    assert.equal(S.take(), null, 'one battle at a time');
    assert.equal(scene._rrStanding, true, 'the map\'s spriteset leaves it standing');
    assert.deepEqual(Array.from(models.children), [held.tree.object], 'only what stands still is left: the battle stands its own party, events and lamp');
    assert.deepEqual(Array.from(S.ownProps(live)), [2]);
    // What a battle leaves in it goes; what the map came to hold meanwhile stays.
    const flash = new w.THREE.Object3D(), neighbor = new w.THREE.Group(); neighbor.name = 'neighbor:west';
    scene._scene.add(flash, neighbor);
    S.give(live);
    assert.ok(!scene._scene.children.includes(flash) && scene._scene.children.includes(neighbor));
    assert.equal(models.children.length, 4);
    assert.deepEqual(Array.from(scene._modelInstances.keys()).sort(), ['e1', 'e' + (prop + 1), 'e' + (prop + 2), 'p'].sort());
    w.SceneManager._nextScene = new w.Scene_Map(); w.$gamePlayer.isTransferring = () => false;
    S.settle();
    assert.equal(S.adopt(map.id), scene);
    assert.equal(scene._rrStanding, false);
    assert.equal(scene.destroyed, 0);
    assert.equal(S.parked, null);
});

test('it is let go when that map does not come back', () => {
    for (const leave of [
        s => { s.w.SceneManager._nextScene = {}; s.w.$gamePlayer.isTransferring = () => false; s.S.settle(); },
        s => { s.w.SceneManager._nextScene = new s.w.Scene_Map(); s.w.$gamePlayer.isTransferring = () => true; s.S.settle(); },
        s => { s.map.tileset = 4; assert.equal(s.S.adopt(8), null); }
    ]) {
        const s = lent();
        s.S.take(); s.S.give(s.live);
        leave(s);
        assert.equal(s.scene.destroyed, 1);
        assert.equal(s.S.parked, null);
        assert.equal(s.N.live, null);
    }
});

test('a room begun ahead leaves the map its globals, and hands a weapon made for it to the fighter', async () => {
    const was = globalThis.Reactor3D, R = globalThis.Reactor3D = { _surface: 'map', _facade: 'map', _eventProps: 'map', BILLBOARD_TILT: 1, Reflections: { wanted: true } };
    try {
        const Room = require('../../runtime/reactor_battle_room.js'), room = new Room({}, {}, {}, {});
        room.ahead = true;
        room.lay(() => { assert.equal(R.Reflections.wanted, false); R._surface = 'room'; });
        room.lay(() => { assert.equal(R._surface, 'room', 'the room builds on its own'); R.Reflections.wanted = true; });
        assert.deepEqual([R._surface, R.Reflections.wanted, room.shines], ['map', true, true]);
        const made = { spec: { name: 'Axe', size: 1 }, object: { visible: false } };
        room.place = () => {};
        room.models.set('ahead:0', made);
        await room.addModel('extra:sequence:1:0', { name: 'Axe', size: 1 }, { x: 0, y: 0 });
        assert.deepEqual(Array.from(room.models.keys()), ['extra:sequence:1:0']);
        assert.ok(room.models.get('extra:sequence:1:0') === made && made.object.visible);
    } finally { globalThis.Reactor3D = was; }
});
