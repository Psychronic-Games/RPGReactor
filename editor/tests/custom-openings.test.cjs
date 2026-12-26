'use strict';
// Custom openings (owner, 2026-12-07: "custom openings", an opening that comes out "halfway between the ceiling and the
// floor sticking out of the wall", and the Stargate Gun to make them in play). An opening in a floor, a ceiling or a
// wall of a tile leads to a place on the same map or another; one goes in and comes out of the other going on as it
// went. The data rules and where one comes out are reactor_3d_surround.js's (`Reactor3D.Openings`), the crossing and the
// gun Game_Player's (reactor_objects_map.js), the form and the other end written on saving RRMapEdges', the Database
// section RROpeningGun's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { followerWorld } = require('./helpers/follower-world.cjs');

const root = path.resolve(__dirname, '..', '..');
const R = require(path.join(root, 'runtime/reactor_3d.js'));
const plain = value => JSON.parse(JSON.stringify(value));
const O = R.Openings;

function edges() {
    global.Reactor3D = R;
    delete require.cache[require.resolve(path.join(root, 'editor/src/utils/MapEdges.js'))];
    require(path.join(root, 'editor/src/utils/MapEdges.js'));
    return global.RRMapEdges;
}

test('an opening is read as stored: its side, its size, where it leads; what is not said is left out', () => {
    const list = O.normalize([
        { x: 3.4, y: 2, side: 'east', to: { map: 4, x: 1, y: 9, side: 'floor' } },
        { id: 'vent', x: 1, y: 1, z: 6.25, side: 'floor', w: 99, h: 2, color: '#AA00ff', animation: 96, oneWay: true, to: { map: 0 } },
        { id: 'vent', x: -5, y: 0, side: 'sideways' },
        null, 'no'
    ]);
    assert.deepEqual(plain(list), [
        { id: 'o1', x: 3, y: 2, side: 'east', w: 1, h: O.WALL_TALL, to: { x: 1, y: 9, side: 'floor', map: 4 } },
        { id: 'vent', x: 1, y: 1, z: 6.25, side: 'floor', w: O.WIDEST, h: 2, color: '#aa00ff', animation: 96, oneWay: true, to: null },
        { id: 'vent+', x: 0, y: 0, side: 'north', w: 1, h: O.WALL_TALL, to: null }
    ]);
    // Kept with the rest of Beyond the Border: a map with nothing else past its border keeps them.
    assert.deepEqual(plain(R.normalizeSurround({ openings: [{ x: 1, y: 1, side: 'south' }] }).openings), [{ id: 'o1', x: 1, y: 1, side: 'south', w: 1, h: O.WALL_TALL, to: null }]);
    assert.equal(R.normalizeSurround({ openings: [] }), null);
});

test('an opening to a place on the same map leads back from there; one way does not, nor one already made there', () => {
    const list = O.normalize([
        { id: 'a', x: 2, y: 3, side: 'north', to: { map: 1, x: 9, y: 4, z: 2, side: 'west' }, color: '#112233' },
        { id: 'b', x: 5, y: 5, side: 'floor', oneWay: true, to: { map: 1, x: 6, y: 6, side: 'ceiling' } },
        { id: 'c', x: 7, y: 7, side: 'east', to: { map: 2, x: 1, y: 1, side: 'east' } }
    ]);
    const both = O.withBacks(list, 1);
    assert.equal(both.length, 4);
    assert.deepEqual(plain(both[3]), { id: 'a~back', x: 9, y: 4, side: 'west', w: 1, h: O.WALL_TALL, back: true, to: { map: 1, x: 2, y: 3, side: 'north' }, z: 2, color: '#112233' });
    assert.equal(O.withBacks(list, 1), both, 'worked out once for the list');
    assert.equal(O.withBacks(list, 3).length, 3, 'on map 3 none of them leads to a place on it');
    const made = O.normalize([{ id: 'a', x: 2, y: 3, side: 'north', to: { map: 1, x: 9, y: 4, side: 'west' } }, { id: 'z', x: 9, y: 4, side: 'west', to: { map: 1, x: 2, y: 3, side: 'north' } }]);
    assert.equal(O.withBacks(made, 1).length, 2, 'an opening already there is not made twice');
});

test('where a body comes out: out of a wall walking, out of a ceiling falling as fast as it went in, up out of a floor', () => {
    const wall = { id: 'w', x: 4, y: 4, side: 'north', w: 3, h: 3.5, to: { map: 2, x: 10, y: 20, z: 6, side: 'east' } };
    // Walked into the middle of three, a tile over its bottom: out of the middle of the other, a tile over its bottom, facing away (west).
    assert.deepEqual(plain(O.exit(wall, { x: 5, y: 4, over: 1, vz: 0, d: 8 })), { map: 2, x: 10, y: 21, d: 4, alt: 7, vz: 0, walk: true, side: 'east', base: 6, known: true, from: 'w', turn: 270 });
    // North wall to west wall: a quarter turn right (the view turns with it: Game_Player.turnViewThroughOpening), and
    // the walker's left edge comes out at its left: in at the west end of the north one, out at the north end of the west one.
    const quarter = O.exit({ id: 'q', x: 4, y: 4, side: 'north', w: 3, h: 3.5, to: { map: 2, x: 0, y: 10, z: 0, side: 'west' } }, { x: 4, y: 4, over: 0, vz: 0, d: 8 });
    assert.deepEqual([quarter.d, quarter.turn, quarter.x, quarter.y], [6, 90, 0, 10]);
    // North into north: facing away from the other, its left is the east end (counted from the west, it came out mirrored).
    const same = O.exit({ id: 's', x: 4, y: 4, side: 'north', w: 3, h: 3.5, to: { map: 2, x: 10, y: 10, z: 0, side: 'north' } }, { x: 4, y: 4, over: 0, vz: 0, d: 8 });
    assert.deepEqual([same.d, same.turn, same.x], [2, 180, 12]);
    // Out of a wall from a floor: the view faces out of it.
    assert.equal(O.exit({ id: 'u', x: 0, y: 0, side: 'floor', w: 1, h: 1, to: { map: 1, x: 3, y: 3, z: 0, side: 'west' } }, { x: 0, y: 0, vz: -0.5 }).faceOut, true);
    const floor = { id: 'f', x: 1, y: 1, side: 'floor', w: 2, h: 2, animation: 58, to: { map: 1, x: 8, y: 8, z: 20, side: 'ceiling' } };
    const out = O.exit(floor, { x: 2, y: 2, over: 0, vz: -1.2, d: 2 });
    assert.deepEqual([out.x, out.y, out.vz, out.animation], [9, 9, -1.2, 58], 'the same place across it, still falling');
    assert.ok(Math.abs(out.alt - (20 - 3 - 0.05)) < 1e-9, 'its head under the ceiling');
    const up = O.exit({ id: 'g', x: 0, y: 0, side: 'floor', w: 1, h: 1, to: { map: 1, x: 3, y: 3, z: 0, side: 'floor' } }, { x: 0, y: 0, vz: -0.5 });
    assert.deepEqual([up.vz, up.alt], [0.5, 0.05], 'thrown up as fast as it fell in');
    const walkedUp = O.exit({ id: 'h', x: 0, y: 0, side: 'south', w: 1, h: 3.5, to: { map: 1, x: 3, y: 3, z: 0, side: 'floor' } }, { x: 0, y: 0, vz: 0 });
    assert.equal(walkedUp.vz, O.POP, 'walked in, as high as a jump');
    // A height left to the ground there, the other map unread: worked out on arrival.
    const blind = O.exit({ id: 'k', x: 0, y: 0, side: 'south', w: 1, h: 3.5, to: { map: 7, x: 3, y: 3, side: 'west' } }, { x: 0, y: 0, over: 0.5 });
    assert.deepEqual([blind.known, blind.base, blind.alt], [false, 0, 0.5]);
});

test('a wide wall opening stands on the lowest ground along it: a door frame\'s post over one tile does not lift it', () => {
    const own = R.ownGroundAt, map = { width: 20, height: 20, reactor3d: {} };
    R.ownGroundAt = (data, x) => (Math.floor(x) === 4 ? 6.2 : 0);
    try {
        assert.equal(O.zOf(map, { x: 4, y: 9, side: 'south', w: 4, h: 5 }), 0, 'the post is over its first tile');
        assert.equal(O.zOf(map, { x: 4, y: 9, side: 'south', w: 1, h: 5 }), 6.2, 'an opening wholly on it stands on it');
        assert.equal(O.zOf(map, { x: 4, y: 9, side: 'south', w: 4, h: 5, z: 3 }), 3, 'as said');
    } finally { R.ownGroundAt = own; }
});

test('a floor opening that leads somewhere has nothing under it; one leading nowhere yet is floor', () => {
    const map = { width: 10, height: 10, reactor3d: { surround: { openings: [{ x: 2, y: 2, z: 1, side: 'floor', to: { map: 3, x: 0, y: 0, side: 'floor' } }, { x: 5, y: 5, side: 'floor' }] } } };
    assert.equal(O.groundAt(map, 2.5, 2.5, 1), 1 - O.DEPTH);
    assert.equal(O.groundAt(map, 2.5, 2.5, 1 - O.DEPTH), null, 'asked from deep under it: what is down there is its own');
    assert.equal(O.groundAt(map, 5.5, 5.5, 0), null);
    assert.equal(O.groundAt(map, 3.5, 2.5, 0), null);
    assert.equal(R.groundHeightAt(map, 2.5, 2.5, 1), 1 - O.DEPTH, 'and the ground the game stands on says so');
});

function world(openings, options = {}) {
    return followerWorld(Object.assign({ width: 12, height: 10, start: [5, 4], party: [1, 2],
        prepare(map, c) {
            map.reactor3d = Object.assign(map.reactor3d || {}, { surround: { style: 'none', openings } });
            c.$dataMapInfos = [null, { id: 1, name: 'Room' }, { id: 2, name: 'Vent' }];
        } }, options));
}

test('walked into a wall opening the party comes out of the other end on the same map, facing out, a step in', () => {
    const ctx = world([{ id: 'door', x: 5, y: 4, side: 'north', to: { map: 1, x: 9, y: 7, side: 'south' } }]);
    const p = ctx.$gamePlayer;
    p.moveStraight(8);
    assert.deepEqual([p.x, p._newMapId || 1, p.direction()], [9, 1, 8], 'out of the south wall of (9, 7), facing north');
    assert.ok(p.y === 6 || p.y === 7, 'and stepping out of it');
    assert.equal(p.isTransferring(), false, 'on the same map: no transfer');
    assert.equal(ctx.Reactor3D.Openings.stats.crossed > 0, true);
    // The way back is the same opening's: into the south wall of (9, 7), out of the north wall of (5, 4).
    p.locate(9, 7); p.setDirection(2);
    p.moveStraight(2);
    assert.deepEqual([p.x, p.direction()], [5, 2]);
    // Into another map: a transfer, and the arrival as the opening says.
    const far = world([{ id: 'vent', x: 5, y: 4, side: 'west', z: 0, to: { map: 2, x: 3, y: 3, z: 4, side: 'ceiling' } }]), q = far.$gamePlayer;
    q._reactorVz = 0;
    q.moveStraight(4);
    assert.equal(q.isTransferring(), true); assert.equal(q.newMapId(), 2);
    assert.deepEqual(plain(q._openingArrival).side, 'ceiling');
    q.reserveTransfer(1, 1, 1, 2, 0);
    assert.equal(q._openingArrival, null, 'a transfer reserved after is a transfer like any other');
});

test('into another map without a fade: once its world stands built, the crossing is one world; until then the party waits at the opening, held', () => {
    // Owner, 2026-12-07: "there shouldn't be any fade".
    const ctx = world([{ id: 'vent', x: 5, y: 4, side: 'west', z: 0, to: { map: 2, x: 3, y: 3, z: 4, side: 'ceiling' } }]), p = ctx.$gamePlayer, O2 = ctx.Reactor3D.Openings;
    let ready = false, began = null;
    O2.ready = () => ready; O2.coming = () => true;
    O2.begin = (to, from) => { began = [to, from]; ctx.Reactor3D.Neighbors.crossing = { to, from, opening: true }; return true; };
    p.moveStraight(4);
    assert.equal(p.isTransferring(), false, 'not built yet: it waits');
    assert.ok(p._openingPending && p._openingPending.waited === 1);
    p._reactorAlt = 0; p._reactorVz = -0.3;
    ctx.ReactorPhysics.update(p);
    assert.deepEqual([p._reactorAlt, p._reactorVz], [0, -0.3], 'held where it went in');
    p.update(true);
    assert.equal(p._openingPending.waited, 2, 'asked again each frame');
    ready = true;
    p.update(true);
    assert.equal(p.isTransferring(), true); assert.equal(p.fadeType(), 2, 'no fade');
    assert.deepEqual(began, [2, 1]); assert.equal(p._openingPending, null);
    // One that never stands built: after the wait, with a fade.
    const late = world([{ id: 'vent', x: 5, y: 4, side: 'west', z: 0, to: { map: 2, x: 3, y: 3, side: 'west' } }]), q = late.$gamePlayer, O3 = late.Reactor3D.Openings;
    O3.ready = () => false; O3.coming = () => true;
    q.moveStraight(4);
    for (let i = 0; i < late.Game_Player.OPENING_WAIT + 1 && !q.isTransferring(); i++) q.update(true);
    assert.equal(q.isTransferring(), true); assert.equal(q.fadeType(), 0);
    const source = fs.readFileSync(path.join(root, 'runtime/reactor_3d_surround.js'), 'utf8');
    assert.match(source, /if \(cross\.opening\) return R\.Openings\.adopt\(mapId, cross, old\);/, 'the map entered takes the world built for it');
});

test('the Stargate Gun: equipped, its shots open its two ends where they meet a wall, each leading to the other', () => {
    const ctx = world([], { flat: false, width: 14, height: 9, walls: [[2, 1, 11, 1]] }), p = ctx.$gamePlayer;
    const gun = { id: 999, name: 'Stargate Gun', etypeId: 5, atypeId: 1, traits: [], params: [0, 0, 0, 0, 0, 0, 0, 0], note: '', rrOpeningGun: { range: 30 } };
    const shift = on => { ctx.Input.isPressed = on ? (key => key === 'shift') : (() => false); };
    assert.equal(p.openingGun(), null, 'not carried: nothing fires');
    const leader = ctx.$gameParty.leader();
    ctx.$dataArmors[999] = gun;
    leader._equips[4] = leader._equips[4] || new ctx.Game_Item();
    leader._equips[4].setObject(gun);
    assert.equal(p.openingGun(), gun);
    p.setDirection(8);
    const north = p.openingGunTarget(false);
    assert.deepEqual(plain(north), { map: 1, x: 5, y: 2, z: 0, side: 'north', w: 1, h: O.WALL_TALL }, 'the wall a row up');
    assert.equal(p.fireOpeningGun('a'), true);
    p.setDirection(2);
    assert.equal(p.fireOpeningGun('b'), true);
    const ends = plain(ctx.$gameSystem._rrGunOpenings);
    assert.deepEqual([ends.b.x, ends.b.y, ends.b.side], [5, 8, 'south'], 'the map\'s own edge, down');
    const here = ctx.Reactor3D.Openings.here(ctx.$dataMap);
    assert.deepEqual(plain(here.map(e => [e.id, e.to && e.to.side])), [['gun-a', 'south'], ['gun-b', 'north']]);
    // Shift held: upright at the front edge of the player's own tile, facing them, wall or none.
    shift(true);
    p.setDirection(6);
    assert.equal(p.fireOpeningGun('a'), true);
    assert.deepEqual(plain(ctx.$gameSystem._rrGunOpenings.a), { map: 1, x: 5, y: 4, z: 0, side: 'east', w: 1, h: O.WALL_TALL });
    shift(false);
    // An end made where the other is takes its place.
    const at = plain(ctx.$gameSystem._rrGunOpenings.a);
    ctx.$gameSystem._rrGunOpenings = { a: at, b: Object.assign({}, at) };
    shift(true);
    p.fireOpeningGun('b');
    shift(false);
    assert.deepEqual(plain(ctx.$gameSystem._rrGunOpenings.a), null);
});

test('Beyond the Border keeps the custom openings, and a save writes the other end into the other map, leading back', () => {
    const E = edges();
    const stored = E.patch({ style: 'none' }, { openings: [{ id: 'v', x: 2, y: 2, side: 'east', to: { map: 2, x: 1, y: 1, z: 6, side: 'west' }, animation: 96 }] });
    assert.deepEqual(plain(stored), { style: 'none', openings: [{ id: 'v', x: 2, y: 2, side: 'east', w: 1, h: O.WALL_TALL, animation: 96, to: { x: 1, y: 1, side: 'west', z: 6, map: 2 } }] });
    assert.deepEqual(plain(E.read({ reactor3d: { surround: stored } }).openings[0].to), { x: 1, y: 1, side: 'west', z: 6, map: 2 });
    assert.equal(E.patch(stored, { openings: [] }), null, 'none left, nothing past the border');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-openings-'));
    try {
        fs.mkdirSync(path.join(dir, 'data'));
        const file = name => path.join(dir, 'data', name);
        for (const id of ['002', '003']) fs.writeFileSync(file(`Map${id}.json`), '{}');
        fs.writeFileSync(file('Map002.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'ocean', openings: [{ id: 'own', x: 0, y: 0, side: 'floor' }] } }));
        const map = { id: 1, reactor3d: { surround: { style: 'none', openings: [
            { id: 'v', x: 2, y: 2, side: 'east', to: { map: 2, x: 1, y: 1, z: 6, side: 'west' }, animation: 96 },
            { id: 'one', x: 3, y: 3, side: 'floor', oneWay: true, to: { map: 3, x: 1, y: 1, side: 'ceiling' } },
            { id: 'here', x: 4, y: 4, side: 'north', to: { map: 1, x: 6, y: 6, side: 'south' } }
        ] } } };
        assert.deepEqual(plain(E.linkBack(fs, path, dir, map)), [2], 'one way and the same map write nothing');
        const two = JSON.parse(fs.readFileSync(file('Map002.r3d.json'), 'utf8'));
        assert.equal(two.surround.style, 'ocean');
        assert.deepEqual(two.surround.openings, [{ id: 'own', x: 0, y: 0, side: 'floor' }, { id: 'v', x: 1, y: 1, z: 6, side: 'west', w: 1, h: O.WALL_TALL, animation: 96, to: { map: 1, x: 2, y: 2, side: 'east' } }]);
        assert.deepEqual(plain(E.linkBack(fs, path, dir, map)), [], 'written once');
        assert.equal(JSON.parse(fs.readFileSync(file('Map003.r3d.json'), 'utf8') || '{}').surround, undefined);
    } catch (error) {
        if (error.code === 'ENOENT') { /* Map003.r3d.json is never written */ } else throw error;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the Database\'s Opening Gun section reads and writes a record\'s gun; the panel and the Demo have theirs', () => {
    const S = require(path.join(root, 'editor', 'src', 'database', 'OpeningGunSection.js'));
    const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(S.read({}), null);
    assert.deepEqual(S.read({ rrOpeningGun: true }), { range: 40 });
    const record = { id: 1 };
    assert.deepEqual(S.write(record, { range: 500, fireAnimation: 124, fire: { name: 'beam', volume: 300 } }), { range: 99, fire: { name: 'beam', volume: 100, pitch: 100, pan: 0 }, fireAnimation: 124 });
    assert.deepEqual(S.write(record, { fireAnimation: null }), { range: 99, fire: { name: 'beam', volume: 100, pitch: 100, pan: 0 } });
    assert.equal(S.write(record, null, false), null); assert.equal('rrOpeningGun' in record, false);
    // The size and the glow of its openings (owner, 2026-12-08: "there's no specs for the size of the opening").
    assert.deepEqual(S.read({ rrOpeningGun: { width: 30, height: 0.2, colorA: '#ABCDEF', colorB: 'red' } }), { range: 40, width: 16, height: 1, colorA: '#abcdef' });
    assert.deepEqual(S.read({ rrOpeningGun: { width: 2.6, height: 4.25 } }), { range: 40, width: 3, height: 4.25 });
    const target = read('runtime/reactor_objects_map.js');
    assert.match(target, /const from = \(at, size\) => Math\.max\(0, Math\.min\(size - wide, at - Math\.floor\(\(wide - 1\) \/ 2\)\)\);/, 'centred on the tile met, held to the map');
    assert.match(target, /side, w: wide, h: tall \}\);/);
    assert.match(read('runtime/reactor_3d_surround.js'), /color: end\.color \|\| O\.COLORS\[key\]/);
    assert.match(read('editor/index.html'), /<script src="src\/database\/OpeningGunSection\.js"><\/script>/);
    assert.match(read('editor/src/database/DatabaseArmorEditor.js'), /window\.RROpeningGun\?\.createSection\(\{ kind: 'armor', record: armor/);
    assert.match(read('editor/src/database/DatabaseWeaponEditor.js'), /window\.RROpeningGun\?\.createSection\(\{ kind: 'weapon', record: weapon/);
    const bar = read('editor/src/BuildHotbar.js');
    assert.match(bar, /data-more="customs"[^\n]*tt\('Custom Openings'\)/);
    assert.match(bar, /commit\(\{ openings: list \}, focus\)/);
    // The Demo: the gun, and where it is picked up in the Reactor room.
    const armors = JSON.parse(read('template/Demo/data/Armors.json'));
    const gun = armors.find(a => a && a.name === 'Stargate Gun');
    assert.ok(gun && gun.etypeId === 5 && gun.rrOpeningGun && gun.rrOpeningGun.fireAnimation > 0);
    const room = JSON.parse(read('template/Demo/data/Map001.json'));
    const pickup = room.events.find(e => e && e.name === 'Stargate Gun');
    assert.ok(pickup.pages[0].list.some(c => c.code === 128 && c.parameters[0] === gun.id), 'it gives the gun');
    assert.ok(pickup.pages[0].list.some(c => c.code === 319 && c.parameters[2] === gun.id), 'and equips it');
});

// Owner, 2026-12-14: the portal look optional, round, square or triangular openings, and each end placed in the map picker.
test('an opening keeps its shape and a plain look, and its way back wears the same; a pick on an edge takes that wall', () => {
    const list = O.normalize([
        { id: 's', x: 1, y: 1, side: 'north', shape: 'square', plain: true, to: { map: 1, x: 5, y: 5, side: 'south' } },
        { id: 't', x: 2, y: 2, side: 'floor', shape: 'triangle' },
        { id: 'r', x: 3, y: 3, side: 'east', shape: 'round', plain: 'yes' },
        { id: 'x', x: 4, y: 4, side: 'east', shape: 'hexagon' }
    ]);
    assert.deepEqual(list.map(o => [o.shape, o.plain]), [['square', true], ['triangle', undefined], [undefined, undefined], [undefined, undefined]], 'round is left unsaid; only true is plain');
    const back = O.withBacks(list, 1).find(o => o.back);
    assert.deepEqual([back.shape, back.plain], ['square', true]);
    assert.deepEqual(O.SHAPES.map(O.shapeIndex), [0, 1, 2]);
    // The surface: the shape picked in its shader, and a plain one has no sparks.
    const src = fs.readFileSync(path.join(root, 'runtime/reactor_3d_surround.js'), 'utf8');
    assert.match(src, /O\.material\(color, !!end\.to, end\.shape, end\.plain\)/);
    assert.match(src, /if \(end\.to && !end\.plain\) mesh\.add\(O\.sparks\(color, at\.w, at\.h, end\.shape\)\)/);
    // The other end written into the other map on saving wears them too.
    assert.match(fs.readFileSync(path.join(root, 'editor/src/utils/MapEdges.js'), 'utf8'), /\['color', 'animation', 'name', 'shape', 'plain', 'sound'\]/);
    // The panel: Shape, Show the portal, and a map picker for each end.
    const hotbar = fs.readFileSync(path.join(root, 'editor/src/BuildHotbar.js'), 'utf8');
    for (const name of ['rr-build-copen-shape', 'rr-build-copen-portal', 'rr-build-copen-pick']) assert.ok(hotbar.includes(name), name);
    global.window = global.window || {};
    const BuildHotbar = require(path.join(root, 'editor/src/BuildHotbar.js'));
    const size = { width: 10, height: 8 };
    assert.equal(BuildHotbar.edgeWall(4, 0, size, 'south'), 'north');
    assert.equal(BuildHotbar.edgeWall(9, 3, size, 'north'), 'east');
    assert.equal(BuildHotbar.edgeWall(0, 7, size, 'south'), 'south', 'a corner keeps a wall it is on');
    assert.equal(BuildHotbar.edgeWall(0, 7, size, 'north'), 'south');
    assert.equal(BuildHotbar.edgeWall(4, 4, size, 'north'), null, 'not on an edge');
    assert.equal(BuildHotbar.edgeWall(0, 0, size, 'floor'), null, 'a floor stays a floor');
});

test('the view through each opening is drawn from where its own far end stands, not the first one worked out', () => {
    const vm = require('node:vm');
    const ctx = { console, module: { exports: {} }, require, process, setTimeout, performance: { now: () => 0 } };
    ctx.globalThis = ctx; ctx.self = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'runtime', 'libs', 'three.js'), 'utf8'), ctx);
    const was = global.THREE;
    global.THREE = ctx.THREE || ctx.module.exports;
    try {
        const at = pose => Array.from(new global.THREE.Vector3().setFromMatrixPosition(O.poseMatrix(pose, new global.THREE.Matrix4())).toArray(), n => +n.toFixed(4));
        // The Demo's pair: Map002's west wall, then Map001's north wall (the way back, after going through).
        assert.deepEqual(at({ x: 0.03, y: 2.5, z: 8.5, rx: 0, ry: Math.PI / 2 }), [0.03, 2.5, 8.5]);
        assert.deepEqual(at({ x: 46.5, y: 2.5, z: 0.03, rx: 0, ry: 0 }), [46.5, 2.5, 0.03]);
    } finally { global.THREE = was; }
});

test('a custom opening plays its own sound going through, and never the opening gun\'s; the editor sees through it', () => {
    const [one] = O.normalize([{ x: 1, y: 0, side: 'north', sound: { name: 'Door1', volume: 300, pitch: 20 }, to: { map: 2, x: 0, y: 7, side: 'west' } }]);
    assert.deepEqual(plain(one.sound), { name: 'Door1', volume: 100, pitch: 50 });
    assert.equal(O.normalize([{ x: 1, y: 0, side: 'north', sound: { name: '' } }])[0].sound, undefined, 'no file: no sound');
    const back = O.withBacks(O.normalize([{ x: 1, y: 0, side: 'north', sound: { name: 'Door1' }, to: { map: 7, x: 4, y: 4, side: 'south' } }]), 7).find(end => end.back);
    assert.equal(back.sound.name, 'Door1', 'the way back sounds the same');
    assert.equal(O.exit(one, { x: 1, y: 0, d: 8 }, null).sound.name, 'Door1');
    const game = fs.readFileSync(path.join(root, 'runtime/reactor_objects_map.js'), 'utf8');
    assert.match(game, /const spec = end\.gun \? this\.openingGunSpec\(\) : null;/, 'the gun\'s sound and animation only through its own ends');
    assert.match(fs.readFileSync(path.join(root, 'editor/src/utils/MapEdges.js'), 'utf8'), /'plain', 'sound'\]/);
    const panel = fs.readFileSync(path.join(root, 'editor/src/BuildHotbar.js'), 'utf8');
    for (const name of ['rr-build-copen-sound', 'rr-build-copen-play', 'rr-build-copen-mute']) assert.ok(panel.includes(name), name);
    assert.match(fs.readFileSync(path.join(root, 'editor/index.html'), 'utf8'), /src\/utils\/MapOpeningView\.js/);
    const view = require(path.join(root, 'editor/src/utils/MapOpeningView.js'));
    // (Its `root` is the window where there is one: an earlier test made one.)
    const host = global.window || global, was = host.Reactor3D;
    host.Reactor3D = R;
    try {
        assert.deepEqual(view.targets({ id: 1, reactor3d: { surround: { openings: [{ x: 1, y: 0, side: 'north', to: { map: 2, x: 0, y: 7, side: 'west' } }, { x: 3, y: 0, side: 'north', to: { map: 1, x: 9, y: 9, side: 'south' } }] } } }), [2], 'another map, not this one');
    } finally { host.Reactor3D = was; }
});

test('opening views do not cache an empty warmup frame and editor marks openings urgent while warming', () => {
    const surroundSrc = fs.readFileSync(path.join(root, 'runtime/reactor_3d_surround.js'), 'utf8');
    const editorSrc = fs.readFileSync(path.join(root, 'editor/src/MapEditor3D.js'), 'utf8');
    const coreSrc = fs.readFileSync(path.join(root, 'runtime/reactor_3d.js'), 'utf8');
    assert.match(surroundSrc, /if \(hiddenPortal && hiddenPortal\.length\) anyHidden = true;/);
    assert.match(surroundSrc, /if \(anyHidden\) \{\s*O\._viewWarming = true;\s*if \(editor\) O\._edViewSig = "";/);
    assert.match(surroundSrc, /O\._edViewSig = "";\s*editor\._rrOpenings = O\.build\(map, list\);/);
    assert.match(editorSrc, /if \(this\._warmupPending\) return true;/);
    assert.match(editorSrc, /if \(typeof Reactor3D !== 'undefined' && Reactor3D\.Openings\?\._viewWarming\) this\._warmupPending = true;/);
    assert.match(coreSrc, /if \(update === null \|\| this\._hiddenFrame !== update\)/);

    const vm = require('node:vm');
    const ctx = { console, module: { exports: {} }, require, process, setTimeout, performance: { now: () => 0 } };
    ctx.globalThis = ctx; ctx.self = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'runtime', 'libs', 'three.js'), 'utf8'), ctx);
    const wasThree = global.THREE, wasPassHide = R.ShaderWarmup.passHide, wasShow = R.ShaderWarmup.show;
    global.THREE = ctx.THREE || ctx.module.exports;
    try {
        const T = global.THREE;
        const mat = O.material('#46e0d0', true, 'triangle', false);
        assert.equal(mat.__rrUrgent, true, 'opening material compiles urgently');
        const sparks = O.sparks('#46e0d0', 3, 5, 'triangle');
        assert.equal(sparks.material.__rrUrgent, true, 'opening sparks compile urgently');

        // Exercise O.prepareViews when ShaderWarmup.passHide hides a mesh on the first frame:
        // _edViewSig must be cleared and _viewWarming set so the next frame re-renders the portal.
        const map = { id: 1, width: 20, height: 20, reactor3d: { surround: { openings: [{ id: 'o1', x: 5, y: 0, side: 'north', w: 3, h: 5, to: { map: 1, x: 10, y: 0, side: 'north' } }] } } };
        const scene = new T.Scene();
        const group = O.build(map, O.of(map));
        scene.add(group);
        scene.updateMatrixWorld(true);
        const cam = new T.PerspectiveCamera(45, 1.5, 0.1, 100);
        cam.position.set(6.5, 2.5, 10);
        cam.lookAt(6.5, 2.5, 0);
        cam.updateMatrixWorld(true);
        let renderCalls = 0;
        const renderer = {
            getDrawingBufferSize: v => v.set(600, 400),
            getRenderTarget: () => null,
            setRenderTarget: () => {},
            resetState: () => {},
            clear: () => {},
            render: () => { renderCalls++; }
        };
        O.dropViews();
        let hideOnce = true;
        R.ShaderWarmup.passHide = () => (hideOnce ? (hideOnce = false, [{ visible: false }]) : null);
        R.ShaderWarmup.show = list => { for (const o of list) o.visible = true; };

        O.prepareViews(renderer, null, scene, cam, { group, mapData: map });
        assert.equal(renderCalls, 1);
        assert.equal(O._viewWarming, true, 'warming flagged when passHide hid meshes');
        assert.equal(O._edViewSig, '', 'editor portal cache cleared when passHide hid meshes');

        O.prepareViews(renderer, null, scene, cam, { group, mapData: map });
        assert.equal(renderCalls, 2, 'second frame re-renders instead of reusing empty portal target');
        assert.equal(O._viewWarming, false, 'warming cleared once passHide hides nothing');
        assert.notEqual(O._edViewSig, '', 'editor portal signature cached once complete');

        O.prepareViews(renderer, null, scene, cam, { group, mapData: map });
        assert.equal(renderCalls, 2, 'steady frame reuses cached portal target');
    } finally {
        O.dropViews();
        R.ShaderWarmup.passHide = wasPassHide;
        R.ShaderWarmup.show = wasShow;
        global.THREE = wasThree;
    }
});

test('removing, retargeting, or making a custom opening one-way cleans up its return end on the other map without touching unrelated ends', () => {
    global.Reactor3D = R;
    const E = require(path.join(root, 'editor', 'src', 'utils', 'MapEdges.js'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-open-orphan-'));
    try {
        fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
        const file = name => path.join(dir, 'data', name);
        fs.writeFileSync(file('Map001.json'), '{}');
        fs.writeFileSync(file('Map002.json'), '{}');
        fs.writeFileSync(file('Map003.json'), '{}');
        // Map 2 starts with its own unrelated opening (and a one-way to Map 1 that Map 1 does not own).
        fs.writeFileSync(file('Map002.r3d.json'), JSON.stringify({
            version: 1,
            surround: {
                style: 'none',
                openings: [
                    { id: 'm2_own', x: 1, y: 1, side: 'floor' },
                    { id: 'm2_oneway', x: 2, y: 2, side: 'south', oneWay: true, to: { map: 1, x: 5, y: 5, side: 'north' } }
                ]
            }
        }));
        const initialOpenings = [
            { id: 'a', x: 1, y: 0, side: 'north', to: { map: 2, x: 0, y: 7, side: 'west' } },
            { id: 'b', x: 3, y: 0, side: 'north', to: { map: 2, x: 0, y: 9, side: 'west' } },
            { id: 'c', x: 5, y: 0, side: 'north', to: { map: 2, x: 0, y: 11, side: 'west' } }
        ];
        fs.writeFileSync(file('Map001.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', openings: initialOpenings } }));
        assert.deepEqual(plain(E.linkBack(fs, path, dir, { id: 1, reactor3d: { surround: { openings: initialOpenings } } })), [2]);
        let two = JSON.parse(fs.readFileSync(file('Map002.r3d.json'), 'utf8'));
        assert.deepEqual(two.surround.openings.map(o => o.id), ['m2_own', 'm2_oneway', 'a', 'b', 'c']);

        // Now remove `a`, make `b` one-way, and retarget `c` to Map 3.
        const prev = E.readSavedOpenings(fs, file('Map001.r3d.json'));
        const nextOpenings = [
            { id: 'b', x: 3, y: 0, side: 'north', oneWay: true, to: { map: 2, x: 0, y: 9, side: 'west' } },
            { id: 'c', x: 5, y: 0, side: 'north', to: { map: 3, x: 2, y: 2, side: 'east' } }
        ];
        const linked = plain(E.linkBack(fs, path, dir, { id: 1, reactor3d: { surround: { openings: nextOpenings } } }, null, prev));
        assert.deepEqual(linked.sort((x, y) => x - y), [2, 3], 'both Map 2 (cleaned) and Map 3 (linked) updated');

        two = JSON.parse(fs.readFileSync(file('Map002.r3d.json'), 'utf8'));
        assert.deepEqual(two.surround.openings.map(o => o.id), ['m2_own', 'm2_oneway'], 'a, b, c removed from Map 2; Map 2 own openings kept');
        const three = JSON.parse(fs.readFileSync(file('Map003.r3d.json'), 'utf8'));
        assert.deepEqual(three.surround.openings.map(o => o.id), ['c'], 'c return end written to Map 3');

        // Removing the last opening on Map 3 leaves no dangling empty surround object on Map 3.
        const prev2 = O.normalize(nextOpenings);
        E.linkBack(fs, path, dir, { id: 1, reactor3d: {} }, null, prev2);
        const threeAfter = JSON.parse(fs.readFileSync(file('Map003.r3d.json'), 'utf8'));
        assert.equal(threeAfter.surround, undefined, 'empty surround cleaned up when last return end is removed');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
