// Pieces: the 3D tileset. Blocks on cells at levels, turned in quarter
// turns, wearing a material; the runtime stands characters on their tops
// and blocks what cannot be stepped onto through the terrain's rise rule.
const { source3D } = require('./helpers/runtime-3d-source.cjs');
const { runtimeSource } = require('./helpers/runtime-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const read = p => fs.readFileSync(path.resolve(__dirname, '..', '..', p), 'utf8');

function loadThree() {
    global.self = global; global.window = global;
    require(path.resolve(__dirname, '..', '..', 'runtime/libs/three.js'));
    return global.THREE;
}
function loadElevation() {
    const context = {}; context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    return context.RRMapElevation;
}
const mapWith = pieces => ({ width: 8, height: 8, reactor3d: { version: 1, elevation: new Array(64).fill(0), pieces } });

test('the editor keeps one piece per cell and level, in a fresh array each time', () => {
    const E = loadElevation();
    const map = { width: 8, height: 8, reactor3d: { version: 1 } };
    assert.equal(E.hasPieces(map), false);
    const id = E.setPiece(map, { kind: 'block', x: 2, y: 3, z: 0, rot: 5, material: ' Stone ' });
    assert.equal(id, 1);
    const first = map.reactor3d.pieces;
    assert.deepEqual({ ...E.pieceAt(map, 2, 3, 0) }, { id: 1, kind: 'block', x: 2, y: 3, z: 0, rot: 1, material: 'Stone' });
    assert.equal(E.setPiece(map, { kind: 'block', x: 2, y: 3, z: 0, rot: 1, material: 'Stone' }), 1, 'the same piece again changes nothing');
    assert.equal(map.reactor3d.pieces, first, 'and writes nothing');
    assert.equal(E.setPiece(map, { kind: 'floor', x: 2, y: 3, z: 0, material: 'Wood' }), 2, 'a floor slab shares a cell and level with what stands on it: another piece');
    assert.notEqual(map.reactor3d.pieces, first, 'every change is a new array, which is what the runtime indexes by');
    assert.equal(E.setPiece(map, { kind: 'wall', x: 2, y: 3, z: 0, material: 'Stone' }), 1, 'a wall on the block\'s slot replaces the block, keeping the id, and the slab stays');
    assert.equal(E.pieces(map).length, 2);
    assert.equal(E.setPiece(map, { kind: 'block', x: 2, y: 3, z: 1, material: 'Stone' }), 3, 'a level up is another piece');
    assert.equal(E.setPiece(map, { kind: 'block', x: 9, y: 3, z: 0 }), 0, 'off the map: nothing');
    assert.equal(E.setPiece(map, { kind: 'castle', x: 1, y: 1, z: 0 }), 0, 'an unknown kind: nothing');
    assert.deepEqual([...E.pieceMaterials(map)], ['Stone', 'Wood']);
    const saved = E.piecesSnapshot(map);
    assert.equal(E.removePiece(map, 2, 3, 1), true);
    assert.equal(E.removePiece(map, 2, 3, 1), false);
    assert.equal(E.pieces(map).length, 2);
    assert.equal(E.removePiece(map, 2, 3, 0), true, 'the wall goes first');
    assert.equal(E.pieces(map)[0].kind, 'floor', 'the slab is still there');
    E.restorePieces(map, saved);
    assert.equal(E.pieces(map).length, 3);
    E.clearPieces(map);
    assert.equal(map.reactor3d.pieces, undefined, 'no pieces: no key');
    // A built map is written even when its ground is flat.
    const source = read('editor/src/utils/MapElevation.js');
    assert.match(source, /!roomed && !propped && !built && !lit/);
});

test('the runtime stands on piece tops, climbs stairs, and blocks what is too tall', () => {
    loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const map = mapWith([
        { id: 1, kind: 'floor', x: 1, y: 1, z: 0, rot: 0, material: 'Wood' },
        { id: 2, kind: 'block', x: 2, y: 1, z: 0, rot: 0, material: 'Stone' },
        { id: 3, kind: 'stair', x: 4, y: 1, z: 0, rot: 0, material: 'Stone' },
        { id: 4, kind: 'floor', x: 4, y: 2, z: 1, rot: 0, material: 'Wood' },
        { id: 9, kind: 'block', x: 4, y: 2, z: 0, rot: 0, material: 'Stone' },
        { id: 10, kind: 'floor', x: 6, y: 6, z: 0, rot: 0, material: 'Wood' },
        { id: 11, kind: 'roof', x: 6, y: 6, z: 2, rot: 0, material: 'RoofTile' },
        { id: 12, kind: 'doorway', x: 7, y: 6, z: 0, rot: 0, material: 'Stone' },
        { id: 13, kind: 'block', x: 7, y: 6, z: 5, rot: 0, material: 'Stone' },
        { id: 14, kind: 'floor', x: 5, y: 7, z: 2, rot: 0, material: 'Wood' },
        { id: 15, kind: 'wall', x: 0, y: 7, z: 0, rot: 0, material: 'Stone' },
        { id: 16, kind: 'stair', x: 2, y: 7, z: 1, rot: 0, material: 'Stone' },
        { id: 17, kind: 'floor', x: 1, y: 6, z: 1, rot: 0, material: 'Wood' },
        { id: 5, kind: 'stair', x: 6, y: 1, z: 0, rot: 2, material: 'Stone' },
        { id: 6, kind: 'doorway', x: 1, y: 4, z: 0, rot: 0, material: 'Stone' },
        { id: 7, kind: 'block', x: 3, y: 5, z: 0, rot: 0, material: 'Stone' },
        { id: 8, kind: 'block', x: 3, y: 5, z: 1, rot: 0, material: 'Stone' }
    ]);
    assert.equal(R.hasPieces(map), true);
    assert.equal(R.piecesOf(map).length, 17);
    assert.equal(R.piecesAt(map, 3, 5).length, 2, 'a stack is two pieces on one cell');
    assert.ok(Math.abs(R.groundHeightAt(map, 1.5, 1.5) - 0.1) < 1e-9, 'a floor slab is a small step up');
    assert.equal(R.groundHeightAt(map, 2.5, 1.5), 1, 'a block\'s top is a level up');
    assert.equal(R.groundHeightAt(map, 3.5, 5.5), 2, 'the top of a stack');
    assert.equal(R.groundHeightAt(map, 1.5, 4.5), 0, 'a doorway is walked through on the ground');
    assert.ok(Math.abs(R.groundHeightAt(map, 4.5, 2.5) - 1.1) < 1e-9, 'a floor on a block is a platform');
    assert.ok(Math.abs(R.groundHeightAt(map, 6.5, 6.5) - 0.1) < 1e-9, 'a roof two levels up leaves the floor under it walkable');
    assert.equal(R.groundHeightAt(map, 7.5, 6.5), 0, 'a block over a storey-tall doorway leaves the doorway open');
    assert.equal(R.groundHeightAt(map, 5.5, 7.5), 0, 'a floor two levels up is a bridge, walked under');
    assert.ok(Math.abs(R.groundHeightAt(map, 1.5, 6.5) - 1.1) < 1e-9, 'a floor one level up is a raised floor');
    assert.equal(R.groundHeightAt(map, 0.5, 7.5), R.PIECE_STOREY, 'a wall is a storey tall');
    assert.equal(R.PIECE_STOREY, 5, 'a 3 m storey: the bundled characters stand three tiles, so a tile is 0.6 m');
    const door = R.pieceGeometry([{ id: 1, kind: 'doorway', x: 0, y: 0, z: 0, rot: 0, material: '' }], mapWith([]));
    assert.ok(new THREE.Box3().setFromBufferAttribute(door.attributes.position).min.y >= R.PIECE_STOREY - 0.6 - 1e-6, 'a doorway is only its lintel: the opening is the whole cell, so two make a wide door');
    assert.ok(Math.abs(R.groundHeightAt(map, 2.5, 7.5) - 1.5) < 1e-9, 'the second stair of a climb, a level up, is still climbed');
    // A staircase up a whole storey, one cell per tile, onto a platform of blocks with a floor on top.
    const climb = [];
    for (let i = 0; i < 5; i++) climb.push({ id: 100 + i, kind: 'stair', x: 3, y: 1 + i, z: i, rot: 0, material: '' });
    for (let z = 0; z < 5; z++) climb.push({ id: 200 + z, kind: 'block', x: 3, y: 6, z, rot: 0, material: '' });
    climb.push({ id: 300, kind: 'floor', x: 3, y: 6, z: 5, rot: 0, material: 'Wood' });
    // A roof of ramps over a floor stays a roof.
    climb.push({ id: 400, kind: 'floor', x: 6, y: 2, z: 0, rot: 0, material: 'Wood' }, { id: 401, kind: 'ramp', x: 6, y: 2, z: 5, rot: 0, material: 'RoofTile' });
    const stairs = mapWith(climb);
    // A walker climbs with the height it has: each step is judged from where the last one left it.
    let standing = 0;
    for (let i = 0; i < 5; i++) {
        assert.equal(R.terrainBlocks(stairs, 3, i, 3, 1 + i, standing), false, 'step ' + i + ' of the climb is open');
        standing = R.groundHeightAt(stairs, 3.5, 1.5 + i, standing);
    }
    assert.equal(R.terrainBlocks(stairs, 3, 5, 3, 6, standing), false, 'the top stair steps onto the platform');
    assert.equal(R.groundHeightAt(stairs, 3.5, 3.5, 0), 0, 'from the ground, a stair two levels up is out of reach: the space under it is walked');
    assert.ok(Math.abs(R.groundHeightAt(stairs, 3.5, 6.5) - 5.1) < 1e-9);
    assert.equal(R.terrainBlocks(stairs, 2, 6, 3, 6), true, 'the platform is a storey up from the ground beside it');
    // A stair is climbed along its run only: its sides are solid, and a raised step has no passage beneath it.
    assert.equal(R.terrainBlocks(stairs, 2, 3, 3, 3, 0.1), true, 'onto a stair from its side: blocked (a camera-relative walk across a hall drifted up the stairs)');
    assert.equal(R.terrainBlocks(stairs, 3, 3, 4, 3, 2.5), true, 'off a stair to its side: blocked');
    assert.equal(R.terrainBlocks(stairs, 3, 4, 3, 3, 3.5), false, 'down the run: fine');
    { const raised = mapWith([{ id: 1, kind: 'stair', x: 3, y: 3, z: 2, rot: 0, material: '' }]); assert.equal(R.terrainBlocks(raised, 3, 2, 3, 3, 0.1), true, 'under a raised step from the ground: its support is solid'); }
    assert.deepEqual([...R.stairAxis(0)], [0, 1]); assert.deepEqual([...R.stairAxis(2)], [0, -1]); assert.deepEqual([...R.stairAxis(3)], [1, 0]);
    assert.ok(Math.abs(R.groundHeightAt(stairs, 6.5, 2.5) - 0.1) < 1e-9, 'a ramp roof five levels up is not walked on');
    // Two floors: a ground-floor slab, an upper floor a storey up, a roof over that. Where you stand decides.
    const house = mapWith([
        { id: 1, kind: 'floor', x: 2, y: 2, z: 0, rot: 0, material: 'Wood' },
        { id: 2, kind: 'floor', x: 2, y: 2, z: 5, rot: 0, material: 'Wood' },
        { id: 3, kind: 'ramp', x: 2, y: 2, z: 10, rot: 0, material: 'RoofTile' },
        { id: 4, kind: 'floor', x: 3, y: 2, z: 5, rot: 0, material: 'Wood' },
        { id: 5, kind: 'stair', x: 4, y: 2, z: 4, rot: 1, material: '' }
    ]);
    assert.ok(Math.abs(R.groundHeightAt(house, 2.5, 2.5) - 0.1) < 1e-9, 'downstairs by default');
    assert.ok(Math.abs(R.groundHeightAt(house, 2.5, 2.5, 0.1) - 0.1) < 1e-9, 'downstairs stays downstairs under the upper floor');
    assert.ok(Math.abs(R.groundHeightAt(house, 2.5, 2.5, 4.6) - 5.1) < 1e-9, 'arriving at the top of the stairs, the upper floor');
    assert.ok(Math.abs(R.groundHeightAt(house, 2.5, 2.5, 5.1) - 5.1) < 1e-9, 'upstairs stays upstairs, and the roof above is not climbed');
    assert.equal(R.terrainBlocks(house, 3, 2, 2, 2, 5.1), false, 'walking the upper floor');
    assert.equal(R.terrainBlocks(house, 4, 2, 3, 2, 4.5), false, 'off the top stair onto the upper floor');
    assert.equal(R.terrainBlocks(house, 2, 2, 3, 2, 0.1), false, 'downstairs, a cell with only an upper floor over it is walked under');
    assert.equal(R.groundHeightAt(house, 3.5, 2.5, 0.1), 0, 'and the ground there is the ground');
    const doors = mapWith([{ id: 1, kind: 'doorway', x: 1, y: 1, z: 0, rot: 0, material: '' }, { id: 2, kind: 'doorway', x: 1, y: 1, z: 5, rot: 0, material: '' }, { id: 3, kind: 'floor', x: 2, y: 1, z: 5, rot: 0, material: '' }]);
    assert.equal(R.groundHeightAt(doors, 1.5, 1.5, 0), 0, 'a ground-floor doorway is the ground');
    assert.equal(R.groundHeightAt(doors, 1.5, 1.5, 5.1), 5, 'an upstairs doorway is its own threshold, level with the floor beside it');
    assert.equal(R.terrainBlocks(doors, 2, 1, 1, 1, 5.1), false, 'walked through from the upper floor');
    // The game keeps the height on the character and forgets it on locate.
    const objects = runtimeSource('reactor_objects.js');
    assert.match(objects, /Reactor3D\.terrainBlocks\(\$dataMap, x, y, x2, y2, this\._reactorGround\)/);
    assert.match(objects, /Game_CharacterBase\.prototype\.locate = function\(x, y\) \{[\s\S]{0,200}this\._reactorGround = undefined;/);
    assert.match(objects, /this\._reactorGround = character\._reactorGround;/, 'a follower copying the leader copies the floor');
    const runtime = source3D();
    assert.match(runtime, /character\._reactorGround = ground;/);
    const walker = { _realX: 2, _realY: 2 };
    R.characterGround(house, walker);
    assert.ok(Math.abs(walker._reactorGround - 0.1) < 1e-9);
    walker._reactorGround = 5.1; walker._realX = 3;
    assert.ok(Math.abs(R.characterGround(house, walker) - 5.1) < 1e-9, 'a character upstairs walks the upper floor');
    assert.equal(R.pieceHeight('doorway'), R.PIECE_STOREY); assert.equal(R.pieceHeight('block'), 1);
    assert.deepEqual(R.piecesAt(map, 3, 5).map(p => p.z), [0, 1], 'a stack is read from the ground up');
    // A stair facing south (rot 0) rises from its north edge to its south edge.
    assert.ok(Math.abs(R.groundHeightAt(map, 4.5, 1.05) - 0.05) < 1e-9);
    assert.ok(Math.abs(R.groundHeightAt(map, 4.5, 1.5) - 0.5) < 1e-9);
    assert.ok(Math.abs(R.groundHeightAt(map, 4.5, 1.95) - 0.95) < 1e-9);
    // Turned twice, it rises the other way.
    assert.ok(Math.abs(R.groundHeightAt(map, 6.5, 1.05) - 0.95) < 1e-9, 'rot 2: high at the north edge');
    assert.ok(Math.abs(R.groundHeightAt(map, 6.5, 1.95) - 0.05) < 1e-9);
    // Passability: onto a floor yes, into a block no, up the stair onto the level-1 floor yes.
    assert.equal(R.terrainBlocks(map, 0, 1, 1, 1), false, 'onto the floor slab');
    assert.equal(R.terrainBlocks(map, 1, 1, 2, 1), true, 'into a block');
    assert.equal(R.terrainBlocks(map, 4, 0, 4, 1), false, 'onto the stair\'s low end');
    assert.equal(R.terrainBlocks(map, 4, 1, 4, 2), false, 'up the stair onto the floor above');
    assert.equal(R.terrainBlocks(map, 3, 2, 4, 2), true, 'from the ground straight onto the level-1 floor');
    assert.equal(R.terrainBlocks(map, 0, 4, 1, 4), false, 'through a doorway');
    assert.equal(R.terrainBlocks(mapWith([]), 0, 0, 1, 0), false, 'no pieces, no terrain: nothing to judge');
    // Bad entries are dropped, not thrown on.
    const messy = mapWith([{ kind: 'block', x: 20, y: 1, z: 0 }, { kind: 'tower', x: 1, y: 1, z: 0 }, null, { kind: 'block', x: 1, y: 1, z: -3, rot: -1 }]);
    assert.deepEqual(R.piecesOf(messy).map(p => [p.kind, p.z, p.rot]), [['block', 0, 3]]);
});

test('every kind makes closed, outward-facing geometry that a turn moves as one', () => {
    const THREE = loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    // A rock is meshed as one mass with its neighbours and reaches past its box (its own test below);
    // a door is its leaves, which swing, and its casing, laid as trims (doors.test.cjs).
    for (const kind of R.PIECE_KINDS.filter(k => k !== 'rock' && k !== 'door')) {
        for (const rot of [0, 1, 2, 3]) {
            const geometry = R.pieceGeometry([{ id: 1, kind, x: 3, y: 4, z: 2, rot, material: '' }], mapWith([]));
            const position = geometry.attributes.position;
            assert.ok(position.count >= 3 && position.count % 3 === 0, kind + ' is triangles');
            assert.equal(geometry.attributes.uv.count, position.count);
            assert.equal(geometry.attributes.color.count, position.count);
            const box = new THREE.Box3().setFromBufferAttribute(position);
            assert.ok(box.min.x >= 3 - 1e-6 && box.max.x <= 4 + 1e-6 && box.min.z >= 4 - 1e-6 && box.max.z <= 5 + 1e-6, kind + ' rot ' + rot + ' stays in its cell');
            assert.ok(box.min.y >= (kind === 'stair' ? 0 : 2) - 1e-6 && box.max.y <= 2 + Math.max(R.pieceHeight(kind), 1.5) + 1e-6, kind + ' stays in its levels (a stair above the ground stands on a solid down to it)');
            if (R.pieceHeight(kind) > 1) assert.ok(box.max.y > 2 + R.pieceHeight(kind) - 0.1, kind + ' stands a storey tall');
            // Every face winds outward: the centroid-to-face dot with the normal is positive.
            const centre = box.getCenter(new THREE.Vector3());
            const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
            let inward = 0;
            for (let i = 0; i < position.count; i += 3) {
                a.fromBufferAttribute(position, i); b.fromBufferAttribute(position, i + 1); c.fromBufferAttribute(position, i + 2);
                n.copy(b).sub(a).cross(c.clone().sub(a));
                const mid = a.clone().add(b).add(c).divideScalar(3);
                if (['wall', 'block', 'floor', 'ramp', 'roof'].includes(kind) && n.dot(mid.sub(centre)) < -1e-6) inward++;
            }
            assert.equal(inward, 0, kind + ' rot ' + rot + ' has no inward face');
        }
    }
    // A stair turned once rises along the cell's east-west axis instead.
    const stair = p => R.pieceGeometry([{ id: 1, kind: 'stair', x: 0, y: 0, z: 0, rot: p, material: '' }], mapWith([]));
    const top = geometry => { const pos = geometry.attributes.position; let best = null; for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.99) { const v = new THREE.Vector3().fromBufferAttribute(pos, i); best = best ? best.add(v) : v; } return best; };
    assert.ok(top(stair(0)).z > 0, 'rot 0: the high step is on the south side');
    assert.ok(top(stair(1)).x < top(stair(0)).x + 1e-6, 'rot 1 turns it');
    // Grounds under pieces: a piece on a raised cell is emitted at that height.
    const raised = mapWith([]); raised.reactor3d.elevation[4 * 8 + 3] = 2;
    const g = R.pieceGeometry([{ id: 1, kind: 'floor', x: 3, y: 4, z: 0, rot: 0, material: '' }], raised);
    assert.ok(Math.abs(new THREE.Box3().setFromBufferAttribute(g.attributes.position).min.y - 2) < 1e-6);
});

test('the scene lays pieces down per material and can lay them again alone', () => {
    const THREE = loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const scene = Object.create(R.MapScene.prototype);
    scene._scene = new THREE.Scene(); scene._meshes = []; scene._materials = []; scene._textures = [];
    const map = mapWith([
        { id: 1, kind: 'block', x: 1, y: 1, z: 0, rot: 0, material: 'Stone' },
        { id: 2, kind: 'block', x: 2, y: 1, z: 0, rot: 0, material: 'Stone' },
        { id: 3, kind: 'floor', x: 3, y: 1, z: 0, rot: 0, material: 'Wood' },
        { id: 4, kind: 'pillar', x: 4, y: 1, z: 0, rot: 0, material: '' }
    ]);
    const canvas = { width: 4, height: 4 };
    const asked = [];
    const load = name => { asked.push(name); return name === 'Stone' ? { image: canvas, width: 4, height: 4 } : null; };
    scene.addPieces(map, load);
    assert.equal(scene._pieceMeshes.length, 3, 'one mesh per material per chunk; these four pieces share one chunk');
    assert.deepEqual(asked.filter(name => !/_(normal|rough)$/.test(name)).sort(), ['Stone', 'Wood']);
    assert.deepEqual(asked.filter(name => /_(normal|rough)$/.test(name)).sort(), ['Stone_normal', 'Stone_rough'], 'only a material with an image is asked for its normal and roughness maps');
    const stone = scene._pieceMeshes.find(m => m.userData.pieceMaterial === 'Stone');
    assert.ok(stone.material.map && stone.material.map.wrapS === THREE.RepeatWrapping, 'a material image repeats');
    assert.equal((stone.geometry.index || stone.geometry.attributes.position).count, 2 * 10 * 3, 'two blocks side by side on the ground: five faces each (a bottom, no shared face), ten triangles');
    if (stone.geometry.index) assert.equal(stone.geometry.attributes.position.count, 2 * 5 * 4, 'indexed quads share vertices per face (4 verts per quad instead of 6)');
    assert.equal(scene._pieceMeshes.find(m => m.userData.pieceMaterial === 'Wood').material.map, null, 'a missing image draws plain');
    assert.equal(stone.matrixAutoUpdate, false, 'still, like the rest of the world');
    assert.equal(scene._meshes.length, 3);
    map.reactor3d.pieces = map.reactor3d.pieces.slice(0, 1);
    const again = scene.updatePieces(map, load);
    assert.equal(again.length, 1);
    assert.equal(scene._meshes.length, 1, 'the old piece meshes left the scene\'s list');
    assert.equal(scene._piecesGroup.children.length, 2, 'the chunk and its see-through twin for the sight corridor');
    assert.equal(asked.length, 4, 'textures (and a material\'s maps) are made once per scene');
    assert.equal(again[0].material, stone.material, 'and so are materials: chunks share them');
    // Chunks: pieces far apart are separate meshes, and an edit relays only its own chunk.
    const wide = { width: 64, height: 64, reactor3d: { version: 1, elevation: new Array(64 * 64).fill(0), pieces: [
        { id: 1, kind: 'block', x: 1, y: 1, z: 0, rot: 0, material: 'Stone' }, { id: 2, kind: 'block', x: 40, y: 40, z: 0, rot: 0, material: 'Stone' }, { id: 3, kind: 'block', x: 41, y: 40, z: 0, rot: 0, material: 'Stone' }
    ] } };
    const chunked = Object.create(R.MapScene.prototype);
    chunked._scene = new THREE.Scene(); chunked._meshes = []; chunked._materials = []; chunked._textures = [];
    chunked.addPieces(wide, load);
    assert.equal(chunked._pieceMeshes.length, 2, 'two chunks, one material');
    const far = chunked._pieceMeshes.find(m => m.userData.pieceChunk === R.pieceChunkKey(40, 40));
    const near = chunked._pieceMeshes.find(m => m.userData.pieceChunk === R.pieceChunkKey(1, 1));
    wide.reactor3d.pieces = wide.reactor3d.pieces.concat([{ id: 4, kind: 'block', x: 2, y: 1, z: 0, rot: 0, material: 'Stone' }]);
    const relaid = chunked.updatePieces(wide, load, { x0: 1, y0: 0, x1: 3, y1: 2 });
    assert.equal(relaid.length, 1, 'one chunk relaid');
    assert.equal(relaid[0].userData.pieceChunk, R.pieceChunkKey(1, 1));
    assert.ok(chunked._pieceMeshes.includes(far), 'the far chunk was left alone');
    assert.ok(!chunked._pieceMeshes.includes(near), 'the edited chunk was replaced');
    assert.equal(chunked._pieceMeshes.length, 2);
    assert.match(read('editor/src/PieceBuilderManager.js'), /this\.announce\(false, this\._withErased\(\{ x0: target\.x - 1, y0: target\.y - 1, x1: target\.x \+ 1, y1: target\.y \+ 1 \}\)\)/, 'a dab names its cells (and the pieces it took)');
    assert.match(read('editor/src/MapEditor3D.js'), /scene\.updatePieces\(mapData, name => materials\[name\] \|\| null, region\);/);
    // The game's default loader asks ImageManager for img/materials.
    assert.match(source3D(), /ImageManager\.loadBitmap\("img\/materials\/", name\)/);
    assert.match(source3D(), /this\.addPieces\(mapData, settings\.loadMaterial \|\| \(name => Reactor3D\.defaultMaterialLoader\(name\)\)\);/);
});

test('building happens in the world: the hammer in the toolbar opens a bar over the 3D view, and the pieces tab is gone', () => {
    const paletteSource = read('editor/src/TilesetPaletteViewer.js');
    assert.doesNotMatch(paletteSource, /createLayerTab\('P'/, 'no pieces tab in the palette');
    const htmlSource = read('editor/index.html');
    assert.match(htmlSource, /data-action="build-tool"/, 'the Build button in the toolbar beside Lighting and Media');
    assert.doesNotMatch(htmlSource, /id="map-build"/, 'no checkbox in the map bar');
    assert.match(htmlSource, /src\/utils\/ShapeGizmo3D\.js/, 'the shared handles are loaded');
    assert.match(read('editor/src/UIManager.js'), /case 'build-tool':\s*window\.reactor\?\.buildHotbar\?\.toggle\(\);/, 'the button toggles the bar');
    assert.match(htmlSource, /src\/BuildHotbar\.js/, 'the bar is loaded');
    assert.match(htmlSource, /src\/PieceBuilderManager\.js/);
    const mainSource = read('editor/src/main.js');
    assert.match(mainSource, /this\.buildHotbar = new BuildHotbar\(this\.projectController\)/);
    assert.match(mainSource, /this\.buildHotbar\.mount\(document\.getElementById\('canvas-container'\)\)/, 'mounted over the map canvas');
    assert.match(mainSource, /\['\.tool-button\[data-action="build-tool"\]','pieces'\]/, 'the button lights while building (the toolbar button, not the Tools menu entry)');
    assert.match(mainSource, /else this\.buildHotbar\?\.hide\(false\);/, 'another owner puts the tool down and the bar away');
    assert.match(mainSource, /new PieceBuilderManager\(this\.projectController\)/);
    const barSource = read('editor/src/BuildHotbar.js');
    assert.match(barSource, /static PIECES = \['floor', 'wall', 'doorway', 'door', 'window', 'glass', 'stair', 'ladder', 'ramp', 'roof', 'pillar', 'fence', 'block'\]/, 'the slots a child reaches for first, by the kinds\' own names');
    assert.match(barSource, /static SLOTS = \['select'\]\.concat/, 'Select comes first');
    // Rock is laid from the Terrain group (ground-types.test.cjs).
    assert.match(barSource, /static EXTRA = \['shape', 'hammer', 'blueprint'\]/);
    // Lighting and Media Surfaces (the Light and Screen slots) are in the Objects group, with the other things set into the world whole (owner, 2026-11-21, 2026-11-22).
    assert.match(barSource, /static MODELS = \['library', 'light', 'particles', 'screen', 'mselect', 'mremove'\]/);
    assert.match(barSource, /if \(\/\^\[0-9\]\$\/\.test\(event\.key\)\)/, 'number keys pick slots');
    const managerSrc = read('editor/src/PieceBuilderManager.js');
    assert.doesNotMatch(managerSrc, /placeEffectAt/, 'the builder places no screens or lights of its own');
    assert.match(barSource, /if \(slot === 'screen'\) \{ if \(this\.docked\(\) !== 'screen'\) window\.reactor\?\.mediaSurfaceManager\?\.open\?\.\(\); return; \}/, 'the Screen slot opens the Media Surfaces panel');
    assert.match(barSource, /if \(slot === 'light'\) \{\s*if \(this\.docked\(\) !== 'light'\) \{ if \(this\.tool\(\) !== 'build'\) this\.manager\(\)\.activate\(\); window\.reactor\?\.lightingManager\?\.setActive\?\.\(true\); \}/, 'the Light slot opens the Lighting panel');
    assert.match(barSource, /if \(this\.docked\(\)\) manager\.activate\(\);/, 'picking a piece again takes the map back from that panel');
    assert.match(mainSource, /if \(this\.buildHotbar\?\.visible && \(owner === 'lighting' \|\| owner === 'media' \|\| owner === 'terrain' \|\| owner === 'models'\)\) this\.buildHotbar\.render\(\);/, 'the bar stays up while Lighting, Media Surfaces, Terrain or Models hold the map');
    assert.match(mainSource, /const building = owner === 'pieces' \|\| \(!!this\.buildHotbar\?\.visible && \(owner === 'lighting' \|\| owner === 'media' \|\| owner === 'terrain' \|\| owner === 'models'\)\);/, 'the Build button stays lit beside theirs');
    assert.match(mainSource, /if \(this\.buildHotbar\?\.visible && \(owner === 'lighting' \|\| owner === 'media'\)\) \{ this\.buildHotbar\.undock\(\); return; \}/, 'closing their panel hands the map back to the bar');
    { const html = read('editor/index.html'); assert.ok(html.includes('tool-button" data-action="build-tool"') && !html.includes('tool-button" data-action="lighting-tool"') && !html.includes('tool-button" data-action="media-surfaces"'), 'Build is the toolbar button; Lighting and Media Surfaces open from its bar and the Tools menu'); }
    // Lighting and Media Surfaces dock beside the map, in a column the map makes room for, not a sheet over it.
    { const html = read('editor/index.html'); assert.match(html, /<div id="map-stage">\s*<div id="canvas-container" class="rr-dark-surface"><\/div>\s*<aside id="map-side-dock" hidden><\/aside>\s*<\/div>/, 'the dock sits beside the canvas');
      assert.match(mainSource, /dockMapPanel\(panel\) \{[\s\S]{0,400}window\.dispatchEvent\(new Event\('resize'\)\);/, 'showing the dock lets the canvases size themselves again');
      assert.match(read('editor/src/LightingManager.js'), /if \(!window\.reactor\?\.dockMapPanel\?\.\(panel\)\) \(workspace \|\| document\.body\)\.appendChild\(panel\);/, 'Lighting mounts in the dock');
      assert.match(read('editor/src/MediaSurfaceManager.js'), /if \(!window\.reactor\?\.dockMapPanel\?\.\(panel\)\) document\.body\.appendChild\(panel\);/, 'Media Surfaces mounts in the dock');
      const css = read('editor/css/styles.css'); assert.match(css, /#map-side-dock \{[\s\S]{0,200}background-color: var\(--color-bg-panel\);/, 'the dock wears the theme'); assert.match(css, /#map-side-dock > \.lighting-panel,\s*#map-side-dock > \.media-surfaces-panel \{[\s\S]{0,300}box-shadow: none;/, 'no floating look inside it'); }
    assert.match(managerSrc, /if \(covering\) return elevation\.restorePieces[^\n]+\n\s+return this\.removeEffectAt\(map, target\);/, 'the hammer takes screens and lights too, where no piece stands');
    // Select: a placed piece is picked up, edited in place, moved, turned and removed; a stair run climbs; a ramp is a sized wedge.
    const ctx2 = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    ctx2.window = ctx2;
    ctx2.Reactor3D = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), ctx2);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), ctx2);
    const map2 = { id: 4, width: 12, height: 12, reactor3d: { version: 1 } };
    const m = new ctx2.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map2 }) });
    const E2 = ctx2.RRMapElevation;
    m.material = 'Stone';
    m.beginStroke({ x: 2, y: 2, z: 0 }); m.endStroke();
    m.setKind('stair'); m.stairSteps = 3; m.rot = 3;
    m.beginStroke({ x: 4, y: 4, z: 0 }); m.endStroke();
    const stairs = E2.pieces(map2).filter(p => p.kind === 'stair');
    assert.equal(JSON.stringify(stairs.map(p => [p.x, p.y, p.z])), JSON.stringify([[4, 4, 0], [5, 4, 1], [6, 4, 2]]), 'three stairs climb east, one cell on and one level up each');
    m.setKind('wedge');
    assert.deepEqual([...m.pieceFor({ x: 0, y: 0, z: 0 }).size], [2, 1, 3], 'the ramp slot is a wedge two wide, one tall, three long');
    m.setSize('wedge', [3, 1.5, 6]);
    assert.deepEqual([...m.pieceFor({ x: 0, y: 0, z: 0 }).size], [3, 1.5, 6], 'the panel sizes it');
    m.beginStroke({ x: 8, y: 8, z: 0 }); m.endStroke();
    m.setMode('select');
    const wall = m.selectAt({ x: 2, y: 2, z: 0, height: 0.5 });
    assert.equal(wall && wall.kind, 'wall', 'the wall is picked up');
    assert.equal(m.updateSelected({ material: 'Steel' }), true);
    assert.equal(E2.pieces(map2).find(p => p.id === wall.id).material, 'Steel', 'painted in place, same id');
    m.turnSelected();
    assert.equal(m.selectedPiece().rot, 1, 'turned');
    m.moveSelectedPieceTo(5.5, 6.5);
    assert.deepEqual([m.selectedPiece().x, m.selectedPiece().y], [5, 6], 'moved to the cell');
    const before = m.undoStack.length;
    m.undo();
    assert.deepEqual([m.pieceById(wall.id).x, m.pieceById(wall.id).y], [2, 2], 'undo brings it back');
    assert.ok(before > 0);
    const ramp = m.selectAt({ x: 8, y: 8, z: 0, height: 0.3 });
    assert.equal(ramp && ramp.kind, 'wedge', 'a shape is picked up through its footprint');
    m.moveSelectedPieceTo(8.25, 9.75, 1);
    assert.deepEqual([m.selectedPiece().x, m.selectedPiece().y, ...m.selectedPiece().offset, m.selectedPiece().z], [8, 9, -0.25, 0.25, 1], 'a shape moves to any quarter tile and height');
    m.removeSelected();
    assert.equal(E2.pieces(map2).some(p => p.kind === 'wedge'), false, 'removed');
    assert.equal(m.selected, 0);
    // A box dragged round pieces selects them all: painted, moved, turned and removed together, one undo step each.
    m.setMode('place'); m.setKind('wall'); m.rot = 0; m.material = 'Stone';
    m.beginStroke({ x: 1, y: 7, z: 0 }); m.endStroke();
    m.beginStroke({ x: 3, y: 7, z: 0 }); m.endStroke();
    m.setKind('block');
    m.beginStroke({ x: 1, y: 9, z: 1 }); m.endStroke();
    m.setMode('select');
    assert.equal(m.selectInBox(3, 9, 1, 7), 3, 'three pieces in the box, any level, corners in any order');
    assert.equal(m.selectionIds().length, 3);
    const boxIds = m.selectionIds().slice();
    assert.equal(m.updateSelection({ material: 'Steel' }), true);
    assert.equal(E2.pieces(map2).filter(p => boxIds.includes(p.id) && p.material === 'Steel').length, 3, 'one swatch paints them all');
    const byCell = (a, b) => a[0] - b[0] || a[1] - b[1];
    m.moveSelectionBy(2, 1);
    assert.equal(JSON.stringify(m.selectionPieces().map(p => [p.x, p.y, p.z]).sort(byCell)), JSON.stringify([[3, 8, 0], [3, 10, 1], [5, 8, 0]]), 'moved together, levels kept');
    m.moveSelectionBy(20, 0);
    assert.equal(Math.max(...m.selectionPieces().map(p => p.x)), 11, 'a move is cut down so nothing leaves the map');
    m.moveSelectionBy(-6, 0);
    m.turnSelection();
    assert.equal(JSON.stringify(m.selectionPieces().map(p => [p.x, p.y, p.rot]).sort(byCell)), JSON.stringify([[3, 8, 1], [5, 8, 1], [5, 10, 1]]), 'a quarter turn carries each piece round the box and turns it');
    const undoDepth = m.undoStack.length;
    m.undo();
    assert.equal(JSON.stringify(m.selectionPieces().map(p => [p.x, p.y]).sort(byCell)), JSON.stringify([[3, 8], [3, 10], [5, 8]]), 'undo takes the turn back in one step');
    assert.equal(m.undoStack.length, undoDepth - 1);
    assert.equal(m.selectAt({ x: 3, y: 8, z: 0, height: 0.5 }).id, boxIds[0], 'a press on one of the box keeps the box');
    assert.equal(m.selectionIds().length, 3);
    m.removeSelection();
    assert.equal(E2.pieces(map2).filter(p => boxIds.includes(p.id)).length, 0, 'all removed');
    assert.equal(m.selectionIds().length, 0);
    m.undo();
    assert.equal(E2.pieces(map2).filter(p => boxIds.includes(p.id)).length, 3, 'and back');
    const viewSource = read('editor/src/MapEditor3D.js');
    assert.match(viewSource, /if \(ground\) this\.pointer\.band = \{ start: ground, end: ground, planeY, started: false \};/, 'a press in select mode arms the box; a drag starts it');
    assert.ok(viewSource.includes("selectInBox(box.x0, box.y0, box.x1, box.y1)"));
    assert.ok(viewSource.includes("manager.moveSelectionBy(dx, dy, false)"), "dragging a selected piece moves the whole box");
    const barSrc2 = read('editor/src/BuildHotbar.js');
    assert.match(barSrc2, /build.selectedMany/);
    for (const key of ['build.selectedMany', 'build.manyHint', 'build.boxHint']) assert.equal((read('editor/src/I18nManager.js').match(new RegExp('"' + key.replace(/\./g, '\\.') + '":', 'g')) || []).length, 18, key + ' in 18 locales');
    assert.match(viewSource, /if \(event\?\.detail\?\.pieces && this\.updatePiecesInPlace\(event\.detail\.region \|\| null\)\) return;/, 'a piece edit never rebuilds the scene');
    assert.match(viewSource, /loadMaterial: name => materials\[name\] \|\| null/);
    assert.match(viewSource, /const target = \{ x, y, z: Math\.min\(max, z\), side: sideName, faceCell, height: Math\.max\(0, rel\), top, pointY: point\.y, point: \{ x: point\.x, z: point\.z \} \};/, 'a target knows the face it points at, and how high');
    const i18n = read('editor/src/I18nManager.js');
    for (const key of ['pieces.hint', 'pieces.piece', 'pieces.kind.wall', 'pieces.kind.block', 'pieces.kind.fence', 'pieces.material', 'pieces.plain', 'pieces.materialsHint', 'pieces.turn', 'pieces.level', 'pieces.place', 'pieces.erase', 'pieces.undo', 'pieces.redo', 'pieces.clear', 'pieces.keys', 'pieces.needs3D', 'pieces.count']) {
        assert.equal((i18n.match(new RegExp('"' + key.replace(/\./g, '\\.') + '": "', 'g')) || []).length, 18, key + ' in 18 locales');
    }
    // The manager's stroke: one piece per new cell or level, undo per stroke, a right-click outside a stroke.
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const map = { id: 3, width: 8, height: 8, reactor3d: { version: 1 } };
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    manager.material = 'Stone';
    assert.equal(manager.beginStroke({ x: 1, y: 1, z: 0 }), true);
    assert.equal(manager.paintAt({ x: 1, y: 1, z: 0 }), false, 'the same cell again lays nothing');
    assert.equal(manager.paintAt({ x: 2, y: 1, z: 0 }), true);
    assert.equal(manager.paintAt({ x: 2, y: 1, z: 1 }), true, 'a level up on the same cell is another piece');
    manager.endStroke();
    assert.equal(context.RRMapElevation.pieces(map).length, 3);
    assert.equal(manager.undoStack.length, 1, 'one stroke, one undo step');
    assert.equal(context.RRMapElevation.pieceAt(map, 1, 1, 0).kind, 'wall', 'the tool starts on the two-tall wall');
    manager.turn(); manager.setKind('floor');
    manager.beginStroke({ x: 5, y: 5, z: 0 }); manager.endStroke();
    assert.deepEqual({ ...context.RRMapElevation.pieceAt(map, 5, 5, 0) }, { id: 4, kind: 'floor', x: 5, y: 5, z: 0, rot: 1, material: 'Stone' });
    assert.equal(manager.removeAt({ x: 2, y: 1, z: 7 }), true, 'a right-click above a stack takes its top piece');
    assert.equal(context.RRMapElevation.pieceAt(map, 2, 1, 1), null);
    assert.equal(context.RRMapElevation.pieceAt(map, 2, 1, 0).kind, 'wall');
    manager.undo();
    assert.equal(context.RRMapElevation.pieces(map).length, 4);
    manager.undo(); manager.undo();
    assert.equal(context.RRMapElevation.hasPieces(map), false);
    manager.redo();
    assert.equal(context.RRMapElevation.pieces(map).length, 3);
    manager.setMode('erase');
    manager.beginStroke({ x: 1, y: 1, z: 0 }); manager.endStroke();
    assert.equal(context.RRMapElevation.pieceAt(map, 1, 1, 0), null, 'erase mode takes the piece under the pointer');
});

test('a rectangle stroke lines its edge with walls, fills it with floors, and follows the pointer', () => {
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const E = context.RRMapElevation;
    const map = { id: 3, width: 8, height: 8, reactor3d: { version: 1 } };
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    manager.material = 'Stone';
    // Ctrl held from the click: the rectangle between the first cell and the pointer, walls round its edge.
    assert.equal(manager.beginStroke({ x: 1, y: 1, z: 0 }, undefined, { rectangle: true }), true);
    assert.equal(manager.paintAt({ x: 4, y: 3, z: 0 }, { rectangle: true }), true);
    assert.equal(E.pieces(map).length, 10, 'a 4 by 3 rectangle: ten cells on its edge, none inside');
    assert.equal(E.pieceAt(map, 2, 2, 0), null, 'the inside is open');
    assert.equal(manager.paintAt({ x: 2, y: 2, z: 0 }), true, 'once a rectangle, the stroke stays one');
    assert.equal(E.pieces(map).length, 4, 'a rectangle that shrinks leaves nothing behind');
    assert.equal(manager.paintAt({ x: 2, y: 2, z: 0 }), false, 'the same corner again lays nothing');
    manager.endStroke();
    assert.equal(manager.undoStack.length, 1, 'one rectangle, one undo step');
    manager.undo();
    assert.equal(E.hasPieces(map), false);
    manager.redo();
    // Ctrl pressed after the click: the run so far becomes a rectangle from where it started. Floors fill.
    manager.setKind('floor');
    manager.beginStroke({ x: 0, y: 0, z: 2 });
    manager.paintAt({ x: 1, y: 0, z: 2 });
    assert.equal(manager.paintAt({ x: 2, y: 2, z: 2 }, { rectangle: true }), true);
    const floors = E.pieces(map).filter(piece => piece.kind === 'floor');
    assert.equal(floors.length, 9, 'a 3 by 3 floor fills its rectangle');
    assert.ok(floors.every(piece => piece.z === 2), 'at the level of the first piece');
    manager.endStroke();
    // An erase rectangle takes everything at that level inside it.
    manager.setMode('erase');
    manager.beginStroke({ x: 0, y: 0, z: 2 }, undefined, { rectangle: true });
    manager.paintAt({ x: 2, y: 2, z: 2 });
    manager.endStroke();
    assert.equal(E.pieces(map).filter(piece => piece.kind === 'floor').length, 0);
    assert.equal(E.pieces(map).length, 4, 'the walls at level 0 were not in its way');
});

test('a placing stroke stays on the plane of its first piece; an erasing one follows the pieces', () => {
    const THREE = loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const source = read('editor/src/MapEditor3D.js');
    const MapEditor3D = vm.runInNewContext(source + '\nMapEditor3D;', {
        console: Object.assign(Object.create(console), { warn() {}, error() {} }), window: {},
        document: { addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [] },
        Reactor3D: R, THREE, require, setTimeout, clearTimeout
    });
    const view = new MapEditor3D({});
    const map = mapWith([]);
    view.currentMap = () => map;
    view.canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) };
    view.pieceManager = () => ({ level: 0, mode: 'place' });
    view.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    view.camera.position.set(5.5, 12, 5.5); view.camera.lookAt(5.5, 0, 5.5);
    view.camera.updateProjectionMatrix(); view.camera.updateMatrixWorld();
    // The stroke began three levels up on cell (5,5): its plane is three tiles above that cell's ground.
    view.pointer = { pieceStroke: view.pieceStrokePlane({ x: 5, y: 5, z: 3 }) };
    assert.deepEqual({ ...view.pointer.pieceStroke }, { z: 3, planeY: 3 });
    assert.deepEqual({ ...view.pieceStrokeTargetAt(100, 100) }, { x: 5, y: 5, z: 3 }, 'straight down from the camera: the anchor cell, at the stroke\'s level');
    const moved = view.pieceStrokeTargetAt(140, 100);
    assert.equal(moved.z, 3, 'the drag stays at the level whatever it crosses');
    assert.ok(moved.x > 5 && moved.y === 5, 'and moves with the pointer along the plane');
    view.camera.lookAt(5.5, 40, 5.5); view.camera.updateMatrixWorld();
    assert.equal(view.pieceStrokeTargetAt(100, 100), null, 'a camera looking up never meets the plane: the drag lands nowhere');
    view.pieceManager = () => ({ level: 0, mode: 'erase' });
    assert.deepEqual({ ...view.pieceStrokePlane({ x: 5, y: 5, z: 3 }) }, { erase: true }, 'erasing keeps following the pieces themselves');
});

test('a structure plan builds rooms, walls, doors on shared walls, a stairwell and a roof, and the engine can walk it', () => {
    const THREE = loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const SP = require(path.resolve(__dirname, '..', '..', 'editor/src/utils/StructurePlan.js'));
    const plan = {
        name: 'Cottage', size: [14, 10], storey: 5,
        materials: { wall: 'Stone', inner: 'Plaster', floor: 'Wood', wet: 'Stone', roof: 'RoofTile', stair: 'Wood' },
        floors: [
            { rooms: { hall: [1, 1, 6, 8], kitchen: [8, 1, 12, 8] }, doors: [['hall', 'outside', 2], ['hall', 'kitchen', 2]], wet: ['kitchen'] },
            { rooms: { landing: [1, 1, 6, 8], bedroom: [8, 1, 12, 8] }, doors: [['landing', 'bedroom', 2]] }
        ],
        stairs: [{ floor: 0, from: [5, 7], dir: 'north', width: 1 }],
        roof: { pitch: 2 }, windows: { every: 6, width: 2 }
    };
    assert.deepEqual(SP.sharedWall(plan.floors[0].rooms, plan.size, 'hall', 'kitchen').map(c => c.join(',')), ['7,1', '7,2', '7,3', '7,4', '7,5', '7,6', '7,7', '7,8'], 'the wall column between the two rooms');
    assert.deepEqual(SP.doorCells(plan.floors[0].rooms, plan.size, ['hall', 'kitchen', 2]).map(c => c.join(',')), ['7,4', '7,5'], 'a two-wide door centred on it');
    assert.deepEqual(SP.doorCells(plan.floors[0].rooms, plan.size, ['hall', 'outside', 2]).map(c => c.join(',')), ['3,9', '4,9'], 'the front door on the south wall');
    // A two-thick wall gets a door two deep.
    const thick = { hall: [1, 1, 6, 8], kitchen: [9, 1, 12, 8] };
    assert.deepEqual(SP.doorCells(thick, [14, 10], ['hall', 'kitchen', 2]).map(c => c.join(',')).sort(), ['7,4', '7,5', '8,4', '8,5']);
    assert.deepEqual({ ...SP.entrance(plan) }, { door: [4, 9], outside: [4, 10] });
    const pieces = SP.build(plan, 10, 10, 7);
    assert.equal(pieces[0].id, 7, 'ids continue from the map\'s');
    const at = (x, y, z) => pieces.filter(p => p.x === 10 + x && p.y === 10 + y && p.z === z).map(p => p.kind).sort().join('+');
    assert.equal(at(0, 0, 0), 'floor+wall'); assert.equal(at(7, 4, 0), 'doorway+floor'); assert.equal(at(7, 2, 0), 'floor+wall'); assert.equal(at(3, 9, 0), 'door+doorway+floor');
    // The door hangs from the first cell along its across: the front door faces south, the kitchen's east.
    assert.deepEqual(pieces.filter(p => p.kind === 'door' && p.z === 0).map(p => [p.x - 10, p.y - 10, p.rot, p.width, p.style]), [[3, 9, 0, 2, 'plank'], [7, 5, 3, 2, 'panelled']]);
    assert.equal(at(9, 3, 0), 'floor'); assert.equal(pieces.find(p => p.x === 19 && p.y === 13 && p.z === 0).material, 'Stone', 'a wet room has the wet floor');
    assert.equal(at(5, 7, 0), 'stair'); assert.equal(at(5, 3, 4), 'stair', 'five steps north');
    assert.equal(at(5, 5, 5), '', 'the floor above the stairs is open');
    assert.equal(at(5, 8, 5), 'floor', 'and closed beside them');
    assert.equal(at(7, 4, 5), 'doorway+floor', 'an upstairs door, with a threshold under it');
    assert.equal(at(3, 0, 10), 'ramp'); assert.equal(at(3, 9, 10), 'ramp'); assert.equal(at(3, 4, 12), 'floor', 'a flat top between the pitches');
    assert.equal(at(3, 4, 10), 'floor', 'a ceiling over the top-floor room, under the roof');
    assert.equal(at(7, 4, 10), '', 'none over a wall');
    assert.equal(at(0, 3, 10), 'block', 'a gable closes the end');
    assert.equal(at(0, 3, 11), 'block'); assert.equal(at(0, 1, 10), 'block'); assert.equal(at(0, 1, 11), 'box+ramp', 'and steps with the pitch: one block under the second row of ramps (the verge\'s slab rides over it)');
    // Turned a quarter: the size swaps, the rooms turn, the stair runs east, doors still land on shared walls.
    const turned = SP.transform(plan, 1, 1);
    assert.deepEqual(turned.size, [10, 14]);
    assert.deepEqual(turned.floors[0].rooms.hall, [1, 1, 8, 6]);
    assert.deepEqual(turned.floors[0].rooms.kitchen, [1, 8, 8, 12]);
    assert.equal(turned.stairs[0].dir, 'east'); assert.deepEqual(turned.stairs[0].from, [2, 5]);
    assert.equal(SP.doorCells(turned.floors[0].rooms, turned.size, ['hall', 'kitchen', 2]).map(c => c.join(',')).join(' '), '4,7 5,7');
    const turnedPieces = SP.build(turned, 0, 0, 1, 3);
    assert.ok(turnedPieces.every(p => p.group === 3), 'stamped pieces carry the group');
    const turnedWalk = SP.validate(turned, turnedPieces, 0, 0, 30, 30, R);
    assert.deepEqual(Object.values(turnedWalk.report).map(r => r.reached), [true, true, true, true], 'the turned house is walked to every room');
    // Grown twice: rooms twice as big, walls two thick, doors twice as wide, the storey unchanged.
    const grown = SP.transform(plan, 0, 2);
    assert.deepEqual(grown.size, [28, 20]); assert.deepEqual(grown.floors[0].rooms.hall, [2, 2, 13, 17]); assert.equal(grown.floors[0].doors[1][2], 4);
    assert.equal(grown.storey, 5);
    assert.deepEqual(Object.values(SP.validate(grown, SP.build(grown, 0, 0), 0, 0, 40, 40, R).report).map(r => r.reached), [true, true, true, true]);
    // Groups: a stamped building moves, turns and grows as one; a tree on its footprint is set down beside it.
    const context = {}; context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    const E = context.RRMapElevation;
    const map = { width: 40, height: 40, reactor3d: { version: 1 } };
    E.addProp(map, { name: 'Tree', ext: '.glb', file: 'Tree.glb', x: 12, y: 12, z: 0 });
    E.restorePieces(map, SP.build(plan, 10, 10, 1, E.nextPieceGroup(map)));
    E.setStructure(map, { group: 1, plan: 'Cottage.json', x: 10, y: 10, rot: 0, scale: 1 });
    assert.deepEqual({ ...E.pieceGroupBounds(map, 1) }, { x0: 10, y0: 10, x1: 23, y1: 19 });
    assert.equal(E.relocatePropsOff(map, 10, 10, 14, 10), 1);
    assert.deepEqual([E.props(map)[0].x, E.props(map)[0].y], [8, 12], 'the tree stands two cells clear of the nearest wall (left and top tie; left wins)');
    assert.equal(E.movePieceGroup(map, 1, 20, 20), true);
    assert.deepEqual({ ...E.pieceGroupBounds(map, 1) }, { x0: 20, y0: 20, x1: 33, y1: 29 });
    assert.equal(E.movePieceGroup(map, 1, 30, 30), false, 'off the map: refused');
    assert.equal(E.rotatePieceGroup(map, 1), true);
    assert.deepEqual({ ...E.pieceGroupBounds(map, 1) }, { x0: 20, y0: 20, x1: 29, y1: 33 }, 'turned about its corner');
    assert.equal(E.structureOf(map, 1).plan, 'Cottage.json');
    const records = E.structures(map);
    assert.equal(E.restoreStructures(map, []), true); assert.equal(E.structureOf(map, 1), null);
    assert.equal(E.restoreStructures(map, records), true); assert.equal(E.structureOf(map, 1).x, 10, 'records restore with an undo');
    assert.match(read('editor/src/PieceBuilderManager.js'), /elevation\.restoreStructures\(map, entry\.structures\);/);
    // A hand-built house: the loose pieces touching one become a building.
    const loose = { width: 20, height: 20, reactor3d: { version: 1 } };
    for (let x = 2; x <= 5; x++) { E.setPiece(loose, { kind: 'wall', x, y: 2, z: 0 }); E.setPiece(loose, { kind: 'wall', x, y: 6, z: 0 }); }
    for (let y = 3; y <= 5; y++) { E.setPiece(loose, { kind: 'wall', x: 2, y, z: 0 }); E.setPiece(loose, { kind: 'wall', x: 5, y, z: 0 }); E.setPiece(loose, { kind: 'floor', x: 3, y, z: 0 }); E.setPiece(loose, { kind: 'floor', x: 4, y, z: 0 }); }
    E.setPiece(loose, { kind: 'block', x: 3, y: 3, z: 1 });
    E.setPiece(loose, { kind: 'fence', x: 12, y: 12, z: 0 });
    assert.equal(E.pieceGroupAt(loose, 3, 3), 0);
    const made = E.groupConnectedPieces(loose, 4, 2);
    assert.equal(made, 1);
    assert.equal(E.pieceGroup(loose, 1).length, 8 + 6 + 6 + 1, 'walls, floors and the stacked block, all touching');
    assert.equal(E.pieceAt(loose, 12, 12, 0).group, undefined, 'the fence across the yard is not part of it');
    assert.equal(E.pieceGroupAt(loose, 3, 4), 1, 'a cell inside the footprint belongs to the building');
    assert.equal(E.groupConnectedPieces(loose, 15, 15), 0, 'nothing there: nothing grouped');
    const manager2 = read('editor/src/PieceBuilderManager.js');
    assert.match(manager2, /const group = elevation\.groupConnectedPieces\(map, target\.x, target\.y\);/, 'Move mode on a loose piece groups its neighbours');
    assert.match(manager2, /if \(changed && group && elevation\.structureOf\(map, group\)\) \{\s*elevation\.removeStructure\(map, group\);/, 'a hand edit detaches the plan');
    assert.match(manager2, /if \(group\) piece\.group = group;/, 'and the new piece joins the building');
    E.setStructure(map, { group: 9, plan: 'Gone.json', x: 0, y: 0, rot: 0, scale: 1 });
    E.setPiece(map, { kind: 'block', x: 30, y: 30, z: 0 });
    assert.equal(E.structureOf(map, 9), null, 'a record with no pieces is dropped on the next write');
    assert.equal(E.removePieceGroup(map, 1), true);
    assert.equal(E.structureOf(map, 1), null, 'the record goes with the pieces');
    const managerSource = read('editor/src/PieceBuilderManager.js');
    assert.match(managerSource, /if \(record && !orphan\) return this\._restamp\(map, \{ x: Math\.floor\(x\), y: Math\.floor\(y\) \}\);/, 'a stamped building is built again where it goes');
    assert.match(managerSource, /const shaped = SP\.transform\(plan, record\.rot, record\.scale, name => this\.resolvePlan\(name\)\);/);
    assert.match(managerSource, /elevation\.relocatePropsOff\(map, X0, Y0, W, H, orphan \? orphan\.group : 0\);/);
    const report = SP.validate(plan, pieces, 10, 10, 40, 40, R);
    assert.deepEqual(Object.fromEntries(Object.entries(report.report).map(([k, v]) => [k, v.reached])), { hall: true, kitchen: true, 'landing (2)': true, 'bedroom (2)': true }, 'every room on both floors is walked to from the front door');
    assert.ok(report.report['bedroom (2)'].steps > report.report['landing (2)'].steps);
    // A plan whose rooms do not touch has no door between them, and the walk says so.
    const broken = JSON.parse(JSON.stringify(plan)); broken.floors[0].doors = [['hall', 'outside', 2]];
    const walk = SP.validate(broken, SP.build(broken, 0, 0), 0, 0, 30, 30, R);
    assert.equal(walk.report.kitchen.reached, false);
    // The panel offers the plans and stamps one on a click; the CLI stamps one on a project.
    const manager = read('editor/src/PieceBuilderManager.js');
    assert.match(manager, /path\.join\(projectPath, '3d', 'Structures'\)/);
    assert.match(managerSource, /elevation\.restorePieces\(map, kept\.concat\(SP\.keepPieceIds\(SP\.build\(shaped, X0, Y0, firstId, record\.group, name => this\.resolvePlan\(name\)\), had\)\)\);/, 'a stamp keeps what stands off the footprint, tags its own pieces, and resolves its parts');
    assert.match(manager, /stampAt\(x, y\) \{[\s\S]{0,400}const saved = this\._snapshot\(map, \{ ground: true, effects: true, events: true, props: this\._bringsProps\(plan\) \}\);/, 'one undo step: pieces, ground, building records, lights, screens, the building\'s people and (a saved structure\'s) models');
    assert.match(read('editor/src/MapEditor3D.js'), /if \(target && this\.pieceManager\(\)\.mode === 'stamp'\) \{[\s\S]{0,300}this\.pieceManager\(\)\.stampAt\(target\.x, target\.y\);/);
    assert.match(read('editor/index.html'), /src\/utils\/StructurePlan\.js/);
    assert.ok(fs.existsSync(path.resolve(__dirname, '..', '..', 'editor/build-scripts/build-structure.cjs')));
    const demo = JSON.parse(read('template/Demo/3d/Structures/Manor.json'));
    // The Demo's Manor is a real building's plot (its owner resizes it; no exact size is pinned).
    assert.ok(demo.size[0] >= 40 && demo.size[1] >= 40, 'the Manor plan is building-sized: ' + demo.size);
    const i18n = read('editor/src/I18nManager.js');
    for (const key of ['pieces.structure', 'pieces.stamp', 'pieces.stampHint', 'pieces.structureNone', 'pieces.noStructures', 'pieces.move', 'pieces.moveHint', 'pieces.removeStructure', 'pieces.notStructure', 'pieces.structureSelected', 'pieces.rotate', 'pieces.scale', 'pieces.detached', 'pieces.grouped']) {
        assert.equal((i18n.match(new RegExp('"' + key.replace(/\./g, '\\.') + '": "', 'g')) || []).length, 18, key + ' in 18 locales');
    }
});

test('inside a building the roof and the wall in the camera\'s way are cut around the player', () => {
    const THREE = loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const runtime = source3D();
    assert.match(runtime, /Reactor3D\.injectCutaway\(this, shader\);/, 'every lit material asks; only piece materials answer');
    assert.match(runtime, /"if \(vRRWorldPos\.x >= rrCutBox\.x && vRRWorldPos\.z >= rrCutBox\.y && vRRWorldPos\.x <= rrCutBox\.z && vRRWorldPos\.z <= rrCutBox\.w\) \{ float rrCutLim = rrCutTop;[^\n]*if \(vRRWorldPos\.y > rrCutLim\) discard; \}"/, 'pieces over the cut are left out, inside its box only');
    assert.match(runtime, /if \(rrCutGround\.w > 0\.0\) \{[^\n]*rrCutLim \+= rrCutGround\.z/, 'the editor\'s Open Roof cut follows the ground');
    assert.deepEqual([...R.cutawayUniforms().rrCutGround.value], [0, 0, 0, 0], 'and is off unless asked for');
    // Faces between touching walls are not emitted: a row of three walls has no inner faces.
    const row = mapWith([1, 2, 3].map(i => ({ id: i, kind: 'wall', x: i, y: 1, z: 0, rot: 0, material: '' })));
    const rowTris = R.pieceGeometry(R.piecesOf(row), row).attributes.position.count / 3;
    const lone = R.pieceGeometry([{ id: 1, kind: 'wall', x: 1, y: 1, z: 0, rot: 0, material: '' }], mapWith([])).attributes.position.count / 3;
    assert.equal(lone, 12, 'a lone wall on the ground: six faces (the bottom is what a cut wall shows from above)');
    assert.equal(rowTris, 3 * 12 - 4 * 2, 'three in a row: the four faces they press together are gone');
    // On a shaped map too, wherever the neighbours stand on the same ground; a step in the ground between them keeps the faces (no seam).
    const shaped = mapWith([1, 2, 3].map(i => ({ id: i, kind: 'wall', x: i, y: 1, z: 0, rot: 0, material: '' })));
    shaped.reactor3d.terrain = new Array((shaped.width + 1) * (shaped.height + 1)).fill(1.5); shaped.reactor3d.terrainWidth = shaped.width;
    assert.ok(R.hasTerrain(shaped));
    assert.equal(R.pieceGeometry(R.piecesOf(shaped), shaped).attributes.position.count / 3, 3 * 12 - 4 * 2, 'a shaped map that is level under the row hides the same faces (they were a sawtooth through every cut wall)');
    const winRow = mapWith([{ id: 1, kind: 'wall', x: 1, y: 1, z: 0, rot: 0, material: '' }, { id: 2, kind: 'window', x: 2, y: 1, z: 0, rot: 0, material: '' }, { id: 3, kind: 'wall', x: 3, y: 1, z: 0, rot: 0, material: '' }]);
    const winAlone = R.pieceGeometry([{ id: 2, kind: 'window', x: 2, y: 1, z: 0, rot: 0, material: '' }], mapWith([])).attributes.position.count / 3;
    assert.equal(winAlone, 2 * 12, 'a lone window: a sill and a header, six faces each');
    assert.equal(R.pieceGeometry(R.piecesOf(winRow), winRow).attributes.position.count / 3, 2 * 12 + winAlone - 2 * 2 * 2 + 2 * 2 - 2 * 2, 'a window set between walls: each wall keeps the part of its face beside the hole (the side of the opening) and drops the parts behind the sill and header; the sill and header drop theirs against each wall; the faces round the hole stay');
    { const doorRow = mapWith([{ id: 1, kind: 'wall', x: 1, y: 1, z: 0, rot: 0, material: '' }, { id: 2, kind: 'doorway', x: 2, y: 1, z: 0, rot: 0, material: '' }]);
      const wallOnly = R.pieceGeometry(R.piecesOf(doorRow).filter(q => q.kind === 'wall'), doorRow).attributes.position.count / 3;
      assert.equal(wallOnly, 12, 'a wall beside a doorway keeps its face there but for the header: the jamb the door is walked past');
      assert.deepEqual(R.visibleSpans(0, 5, [[0, 1.5], [3.6, 5]]), [[1.5, 3.6]]); assert.deepEqual(R.visibleSpans(0, 5, true), []); assert.deepEqual(R.visibleSpans(0, 5, false), [[0, 5]]); assert.deepEqual(R.mergeRanges([[3, 5], [0, 1], [1, 2]]), [[0, 2], [3, 5]]); }
    const stepped = mapWith([1, 2, 3].map(i => ({ id: i, kind: 'wall', x: i, y: 1, z: 0, rot: 0, material: '' })));
    stepped.reactor3d.terrain = new Array((stepped.width + 1) * (stepped.height + 1)).fill(0).map((v, i) => (i % (stepped.width + 1)) >= 4 ? 1 : 0); stepped.reactor3d.terrainWidth = stepped.width;
    assert.equal(R.pieceGeometry(R.piecesOf(stepped), stepped).attributes.position.count / 3, 3 * 12 - 2 * 2, 'a step under the third keeps the two faces on either side of that step, and no others');
    assert.match(runtime, /if \(rrBayer < rrThin\) discard;/, 'a model in the way is dithered thin');
    assert.match(runtime, /if \(rrOff2 < rrGhostWidth \* \(rrAlong2 \/ rrSight2Length\) && rrLineY - 1\.0 < rrF\.y \+ 3\.5\) \{ rrInWay = true; break; \}/, 'a wall in the way is what a corridor narrowing from a character to the camera holds, where the sight line passes through a storey');
    assert.match(runtime, /for \(int rrI = 0; rrI < " \+ Reactor3D\.CUTAWAY_FOCI \+ "; rrI\+\+\) \{/, 'one corridor per character: the player, the followers, the nearest events');
    assert.match(read('runtime/reactor_sprites.js'), /state\.scene\.updateCutaway\([^\n]*\$gamePlayer, this\.reactor3DCompany\(\)\);/, 'the game names the company');
    assert.match(read('runtime/reactor_sprites.js'), /visibleFollowers\(\)\) list\.push\(follower\);/, 'followers first');
    assert.ok(R.GHOST_WIDTH > 0.4 && R.GHOST_WIDTH < 1, 'the corridor is the body\'s width at the party, so a wall beside the party is not in the way');
    assert.match(runtime, /if \(!this\._cutLook\) this\.setCutLook\(true\);/, 'the see-through pass stays live, so nothing a corridor takes is ever simply missing');
    assert.match(runtime, /if \(rrGhost > 0\.5\) \{ if \(!rrInWay\) discard; \} else if \(rrInWay\) discard;/, 'the solid pass leaves it out and the ghost pass draws only it');
    assert.match(source3D(), /transparent: true, opacity: Reactor3D\.GHOST_OPACITY, depthWrite: false/, 'the ghost pass is translucent');
    assert.match(runtime, /material\.__reactorPieces \? "\\tif \(false\) \{"/, 'pieces never dither');
    { const run = R.pieceShapes('stair', { kind: 'stair', z: 3 }); assert.equal(run.length, 5); assert.deepEqual(run[4].box, [0, -3, 0, 1, 0, 1], 'a stair above the ground stands on a solid down to it'); assert.equal(R.pieceShapes('stair', { kind: 'stair', z: 0 }).length, 4); }
    { const map = mapWith([{ id: 1, kind: 'wall', x: 4, y: 4, z: 0, rot: 0, material: '', group: 3 }, { id: 2, kind: 'floor', x: 4, y: 4, z: 5, rot: 0, material: '', group: 3 }]); const cover = R.pieceCoverAt(map, 4.5, 4.5, 0); assert.ok(cover.x0 === 4 - R.CUTAWAY_MARGIN && cover.x1 === 5 + R.CUTAWAY_MARGIN, 'the cut box reaches a hair past this building, without opening neighboring houses'); }
    assert.match(runtime, /this\.updateCutCaps\(mapData, shared\.rrCutTop\.value, cutState === "none" \? null : shared\.rrCutBox\.value\);/, 'the cut lays caps over the walls it passes through');
    { const capMap = mapWith([{ id: 1, kind: 'wall', x: 2, y: 2, z: 0, rot: 0, material: 'Stone' }, { id: 2, kind: 'window', x: 3, y: 2, z: 0, rot: 0, material: 'Stone' }, { id: 3, kind: 'doorway', x: 4, y: 2, z: 0, rot: 0, material: 'Stone' }, { id: 4, kind: 'wall', x: 2, y: 2, z: 5, rot: 0, material: 'Stone' }, { id: 5, kind: 'block', x: 6, y: 6, z: 0, rot: 0, material: 'Stone' }]);
      const capScene = Object.create(R.MapScene.prototype); capScene._scene = new THREE.Scene(); capScene._meshes = []; capScene._materials = []; capScene._textures = [];
      capScene.updateCutCaps(capMap, 4.35, [0, 0, 10, 10]);
      assert.equal(capScene._cutCaps.length, 1, 'one cap mesh per material');
      assert.equal(capScene._cutCaps[0].geometry.attributes.position.count, 2 * 6, 'a cap over the wall and the window the plane passes through: not the doorway (its header is under the plane), not the wall above, not a block on the ground');
      assert.ok(Math.abs(capScene._cutCaps[0].geometry.attributes.position.getY(0) - 4.34) < 1e-6, 'a hair under the plane');
      capScene.updateCutCaps(capMap, 1e9, null); assert.equal(capScene._cutCaps.length, 0, 'no cut, no caps'); }
    assert.ok(R.CUTAWAY_DROP > 0.6 && R.CUTAWAY_DROP < 1, 'the cut plane sits under a doorway header');
    assert.match(runtime, /if \(vRRCutPos\.y > rrCutTop && vRRCutPos\.x >= rrCutBox\.x[^\n]*discard;\\n\\t#include <alphatest_fragment>/, 'the shadow pass takes the storey cut too: a cut roof casts no shadow into the room');
    assert.match(runtime, /if \(cutState !== this\._cutState\) \{\n\s*this\._cutState = cutState;\n\s*const S = Reactor3D\.Shadows;[\s\S]{0,500}?const region = Reactor3D\.cutRegion\(was, now\);\n\s*if \(S\) \{ if \(S\.cutChanged\) S\.cutChanged\(region\); else if \(S\.invalidate\) S\.invalidate\(\); \}/, 'the static shadows are drawn again, at once, when the cut changes');
    { const THREEx = loadThree(); const stone = new THREEx.MeshBasicMaterial(); stone.__reactorPieces = true; const caster = R.Shadows.casterMaterialFor(stone, false); assert.ok(caster.__rrCaster && typeof caster.onBeforeCompile === 'function' && caster.customProgramCacheKey() === 'reactor3d-caster-pieces', 'pieces get their own caster material'); assert.equal(R.Shadows.casterMaterialFor(new THREEx.MeshBasicMaterial(), false).customProgramCacheKey, THREEx.Material.prototype.customProgramCacheKey, 'other casters are unchanged'); }
    // A floor slab shows only the faces that can be seen: none inside a
    // wall's cell, no seam against the slab next door, and its underside
    // only where nothing stands beneath (the ceiling of the room below).
    const tris = (pieces, map) => R.pieceGeometry(pieces, map).attributes.position.count / 3;
    const loneFloor = mapWith([{ id: 1, kind: 'floor', x: 1, y: 1, z: 0, rot: 0, material: '' }]);
    assert.equal(tris(R.piecesOf(loneFloor), loneFloor), 10, 'a lone slab on the ground: top and four sides');
    const underWall = mapWith([{ id: 1, kind: 'floor', x: 1, y: 1, z: 0, rot: 0, material: '' }, { id: 2, kind: 'wall', x: 1, y: 1, z: 0, rot: 0, material: '' }]);
    assert.equal(tris(R.piecesOf(underWall).filter(q => q.kind === 'floor'), underWall), 0, 'a slab under a wall is never seen: no band of floor round the foot of a building');
    const pair = mapWith([{ id: 1, kind: 'floor', x: 1, y: 1, z: 0, rot: 0, material: '' }, { id: 2, kind: 'floor', x: 2, y: 1, z: 0, rot: 0, material: '' }]);
    assert.equal(tris(R.piecesOf(pair), pair), 2 * 10 - 2 * 2, 'two slabs side by side: the seam between them is gone');
    const ceiling = mapWith([{ id: 1, kind: 'floor', x: 1, y: 1, z: 5, rot: 0, material: '' }]);
    assert.equal(tris(R.piecesOf(ceiling), ceiling), 12, 'a slab over an open room keeps its underside: it is the ceiling');
    const overWall = mapWith([{ id: 1, kind: 'wall', x: 1, y: 1, z: 0, rot: 0, material: '' }, { id: 2, kind: 'floor', x: 1, y: 1, z: 5, rot: 0, material: '' }]);
    assert.equal(tris(R.piecesOf(overWall).filter(q => q.kind === 'floor'), overWall), 10, 'a slab resting on a wall has no underside to show');
    assert.match(runtime, /!\(material\.__reactorPieces \|\| material\.__reactorModel\)/, 'placed models thin in the sight line too');
    assert.match(runtime, /material\.__reactorPieces \? "if \(vRRWorldPos\.x >= rrCutBox\.x[^\n]*float rrCutLim = rrCutTop;/, 'but only pieces lose their storey');
    assert.match(runtime, /rrAlong < rrSightLength - rrStop && vRRWorldPos\.y >= rrLineY - 0\.6\) \{"/, 'a model stops thinning well before the party, so the party never dissolves');
    assert.match(runtime, /vRRWorldPos\.y > rrCutFocus\.y - 0\.85/, 'floors under the player are never thinned');
    assert.match(read('runtime/reactor_sprites.js'), /state\.scene\.updateCutaway\(state\.viewport\.camera \? state\.viewport\.camera\(\) : null, \$dataMap, \$gamePlayer, this\.reactor3DCompany\(\)\);/);
    const house = mapWith([
        { id: 1, kind: 'floor', x: 2, y: 2, z: 0, rot: 0, material: 'Wood' },
        { id: 2, kind: 'floor', x: 2, y: 2, z: 5, rot: 0, material: 'Wood' },
        { id: 3, kind: 'ramp', x: 2, y: 2, z: 10, rot: 0, material: 'RoofTile' },
        { id: 4, kind: 'doorway', x: 3, y: 2, z: 0, rot: 0, material: '' }
    ]);
    assert.ok(R.pieceCoverAt(house, 2.5, 2.5, 0.1), 'downstairs, the upper floor is overhead');
    assert.ok(R.pieceCoverAt(house, 2.5, 2.5, 5.1), 'upstairs, the roof is overhead');
    assert.equal(R.pieceCoverAt(house, 3.5, 2.5, 0), null, 'a doorway lintel alone is not a roof');
    assert.equal(R.pieceCoverAt(house, 6.5, 6.5, 0), null, 'open ground');
    assert.deepEqual({ ...R.pieceCoverAt(house, 2.5, 2.5, 0.1) }, { x0: 2 - R.CUTAWAY_REACH, y0: 2 - R.CUTAWAY_REACH, x1: 3 + R.CUTAWAY_REACH, y1: 3 + R.CUTAWAY_REACH }, 'hand-laid: a stretch around the cell');
    const grouped = mapWith([{ id: 1, kind: 'floor', x: 4, y: 4, z: 5, rot: 0, material: '', group: 7 }, { id: 2, kind: 'wall', x: 6, y: 7, z: 0, rot: 0, material: '', group: 7 }]);
    { const m = R.CUTAWAY_MARGIN; assert.deepEqual({ ...R.pieceCoverAt(grouped, 4.5, 4.5, 0) }, { x0: 4 - m, y0: 4 - m, x1: 7 + m, y1: 8 + m }, 'stamped: only this building opens; surrounding houses remain whole'); }
    const scene = Object.create(R.MapScene.prototype);
    const camera = new THREE.PerspectiveCamera(); camera.position.set(10, 8, 12); camera.updateMatrixWorld();
    const shared = R.cutawayUniforms();
    scene.updateCutaway(camera, house, { _realX: 2, _realY: 2 });
    assert.ok(Math.abs(shared.rrCutTop.value - (R.PIECE_STOREY - R.CUTAWAY_DROP)) < 1e-9, 'downstairs: cut under the upper floor and under the door headers');
    // A camera under that ceiling (first person, a low orbit) keeps it:
    // cutting it from there shows the sky through the room.
    camera.position.set(3, 2.5, 4); camera.updateMatrixWorld();
    scene.updateCutaway(camera, house, { _realX: 2, _realY: 2 });
    assert.equal(shared.rrCutTop.value, 1e9, 'a camera under the ceiling sees the ceiling');
    assert.equal(shared.rrCutRadius.value, R.CUTAWAY_RADIUS, 'the wall in its way still thins');
    camera.position.set(10, 8, 12); camera.updateMatrixWorld();
    scene.updateCutaway(camera, house, { _realX: 2, _realY: 2 });
    assert.ok(Math.abs(shared.rrCutTop.value - (R.PIECE_STOREY - R.CUTAWAY_DROP)) < 1e-9, 'and from above, the cut returns');
    assert.deepEqual(shared.rrCutBox.value, [2 - R.CUTAWAY_REACH, 2 - R.CUTAWAY_REACH, 3 + R.CUTAWAY_REACH, 3 + R.CUTAWAY_REACH]);
    assert.deepEqual(shared.rrCutEye.value, [10, 8, 12]);
    assert.ok(Math.abs(shared.rrCutFocus.value[1] - 1.6) < 1e-9, 'the sight line ends at chest height');
    assert.equal(shared.rrCutRadius.value, R.CUTAWAY_RADIUS);
    camera.position.set(10, 12, 12); camera.updateMatrixWorld();
    scene.updateCutaway(camera, house, { _realX: 2, _realY: 2, _reactorGround: 5.1 });
    assert.ok(Math.abs(shared.rrCutTop.value - (2 * R.PIECE_STOREY - R.CUTAWAY_DROP)) < 1e-9, 'upstairs, seen from above the roof: the roof goes, the storey stays');
    scene.updateCutaway(camera, house, { _realX: 6, _realY: 6 });
    assert.equal(shared.rrCutTop.value, 1e9, 'outside: nothing overhead is cut');
    assert.equal(shared.rrCutRadius.value, R.CUTAWAY_RADIUS, 'but a wall in the way still opens');
    scene.updateCutaway(null, house, null);
    assert.equal(shared.rrCutRadius.value, 0, 'no player, no cut: the editor');
    const materialSource = runtime.slice(runtime.indexOf('Reactor3D.MapScene.prototype.pieceMaterial'), runtime.indexOf('Reactor3D.MapScene.prototype.layPieceChunks'));
    assert.match(materialSource, /material\.__reactorPieces = true;/);
});

test('the flat map shows a building as a plan from above', () => {
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const M = context.PieceBuilderManager;
    const cells = M.cellSummary([
        { x: 1, y: 1, z: 0, kind: 'floor' }, { x: 1, y: 1, z: 0, kind: 'wall' },
        { x: 2, y: 1, z: 0, kind: 'floor' }, { x: 2, y: 1, z: 5, kind: 'floor' }, { x: 2, y: 1, z: 10, kind: 'ramp' },
        { x: 3, y: 1, z: 0, kind: 'doorway' }, { x: 3, y: 1, z: 0, kind: 'floor' }
    ]);
    assert.deepEqual([...cells.map(c => [c.x, c.y, c.kind, c.z].join(':'))], ['1:1:wall:0', '2:1:floor:0', '3:1:doorway:0'], 'the ground storey is the plan: a roof over a floor is not shown, and on one level a wall or door beats the slab under it');
    assert.deepEqual([...M.cellSummary([{ x: 5, y: 5, z: 10, kind: 'ramp' }, { x: 5, y: 5, z: 5, kind: 'floor' }]).map(c => c.kind + ':' + c.z)], ['ramp:10'], 'nothing in the ground storey: the topmost piece');
    for (const kind of ['wall', 'block', 'floor', 'pillar', 'stair', 'ramp', 'roof', 'doorway', 'window', 'fence']) assert.ok(M.OVERLAY_COLOURS[kind] > 0, kind + ' has a colour');
    // Drawn on the tilemap's container, whichever tab is up, and after every edit.
    const drawn = [];
    context.PIXI = { Container: class { constructor() { this.children = []; this.destroyed = false; } addChild(c) { this.children.push(c); c.parent = this; } removeChildren() { const c = this.children; this.children = []; return c; } removeChild() {} destroy() { this.destroyed = true; } },
        Graphics: class { constructor() { this.rects = []; } rect(x, y, w, h) { this.rects.push([x, y, w, h]); return this; } fill(style) { this.style = style; drawn.push(this); return this; } destroy() {} } };
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    const map = { id: 1, width: 8, height: 8, reactor3d: { version: 1, pieces: [{ id: 1, kind: 'wall', x: 2, y: 3, z: 0, rot: 0, material: '' }, { id: 2, kind: 'floor', x: 3, y: 3, z: 0, rot: 0, material: '' }] } };
    const stage = new context.PIXI.Container();
    const manager = new M({ getTilemapManager: () => ({ currentMap: map, container: stage, TILE_WIDTH: 48, TILE_HEIGHT: 48 }) });
    manager.setMap(map, { currentMap: map, container: stage, TILE_WIDTH: 48, TILE_HEIGHT: 48 });
    assert.equal(stage.children.length, 1, 'one overlay container on the map');
    assert.equal(drawn.length, 2, 'one graphics per kind');
    assert.deepEqual(drawn.find(g => g.style.color === M.OVERLAY_COLOURS.wall).rects, [[2 * 48 + 1, 3 * 48 + 1, 46, 46]]);
    assert.match(read('editor/src/main.js'), /this\.pieceBuilderManager\?\.setMap\(/, 'every loaded map hands itself to the overlay');
    assert.match(read('editor/src/PieceBuilderManager.js'), /announce\(terrainToo = false, region = null\) \{\s*this\.render2D\(\);/, 'every edit redraws it');
});

test('the camera never stands inside a wall or roof, and a cut roof does not stop it', () => {
    const THREE = loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const house = mapWith([
        { id: 1, kind: 'wall', x: 4, y: 2, z: 0, rot: 0, material: '' },
        { id: 2, kind: 'floor', x: 2, y: 2, z: 0, rot: 0, material: '' },
        { id: 3, kind: 'ramp', x: 2, y: 2, z: 5, rot: 0, material: '', group: 3 },
        { id: 4, kind: 'doorway', x: 3, y: 2, z: 0, rot: 0, material: '' },
        { id: 5, kind: 'stair', x: 6, y: 2, z: 0, rot: 0, material: '' }
    ]);
    assert.equal(R.pieceSolidAt(house, 4.5, 2.5, 2.5), true, 'inside a wall');
    assert.equal(R.pieceSolidAt(house, 4.5, 2.5, 5.5), false, 'above it');
    assert.equal(R.pieceSolidAt(house, 2.5, 0.05, 2.5), false, 'a floor is open');
    assert.equal(R.pieceSolidAt(house, 3.5, 2.5, 2), false, 'a doorway is open');
    assert.equal(R.pieceSolidAt(house, 2.5, 5.5, 2.5), true, 'inside a roof ramp');
    assert.equal(R.pieceSolidAt(house, 2.5, 5.5, 2.5, { top: 4.5, box: [2, 2, 3, 3] }), false, 'a cut-away roof is not solid');
    assert.equal(R.pieceSolidAt(house, 6.5, 0.1, 2.2), true, 'inside a stair\'s low step');
    assert.equal(R.pieceSolidAt(house, 6.5, 0.4, 2.2), false, 'just over the low end of the slope');
    assert.equal(R.pieceSolidAt(house, 6.5, 0.5, 2.8), true, 'inside the stair\'s high end');
    const camera = new THREE.PerspectiveCamera();
    const focus = { x: 2.5, y: 1.3, z: 2.5 };
    camera.position.set(8.5, 2.5, 2.5); camera.updateMatrixWorld();
    assert.equal(R.clearCameraPath(camera, focus, house), false, 'a wall between camera and player is left to the fade');
    assert.equal(camera.position.x, 8.5);
    camera.position.set(4.5, 2.5, 2.5); camera.updateMatrixWorld();
    assert.equal(R.clearCameraPath(camera, focus, house), true, 'a camera inside the wall comes out of it');
    assert.ok(camera.position.x < 4 && camera.position.x > 2.5, 'on the player\'s side of the wall at x 4: ' + camera.position.x.toFixed(2));
    camera.position.set(2.5, 8, 6.5); camera.updateMatrixWorld();
    assert.equal(R.clearCameraPath(camera, focus, house), false, 'a clear line is left alone');
    assert.equal(R.clearCameraPath(camera, focus, mapWith([])), false, 'no pieces: nothing to do');
    assert.equal((source3D().match(/keepOutOfWalls\(camera, resolved\);/g) || []).length, 2, 'the game camera asks after aiming, on both paths');
});

test('a plan of plans: parts, paths and named spots stamp as one and walk as one', () => {
    loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const SP = require(path.resolve(__dirname, '..', '..', 'editor/src/utils/StructurePlan.js'));
    const cottage = JSON.parse(read('template/Demo/3d/Structures/Cottage.json'));
    const hamlet = JSON.parse(read('template/Demo/3d/Structures/Hamlet.json'));
    const resolve = name => (name === 'Cottage.json' ? cottage : null);
    const pieces = SP.build(hamlet, 100, 100, 1, 9, resolve);
    assert.ok(pieces.length > 4 * 600, 'four cottages and the paths');
    assert.ok(pieces.every(p => p.group === 9), 'one building: the hamlet');
    assert.ok(pieces.some(p => p.kind === 'floor' && p.material === 'Sand' && p.x === 109 && p.y === 120), 'a sand path');
    const ids = new Set(pieces.map(p => p.id));
    assert.equal(ids.size, pieces.length, 'ids stay unique across parts');
    const spots = SP.spots(hamlet, 100, 100, resolve);
    assert.deepEqual([...spots.start], [109, 120]); assert.deepEqual([...spots['north.bed']], [106, 106]);
    assert.deepEqual([...spots['east.bed']], [149, 108], 'a part turned once carries its spots turned');
    const walk = SP.validate(hamlet, pieces, 100, 100, 200, 200, R, resolve);
    assert.ok(walk, 'a plan of parts starts from its start spot');
    assert.deepEqual([...walk.start && [walk.start.x, walk.start.y]], [109, 120]);
    const missed = Object.entries(walk.report).filter(([, r]) => !r.reached).map(([k]) => k);
    assert.deepEqual(missed, [], 'every room of every cottage is walked to from the start');
    assert.ok('north.room' in walk.report && 'west.kitchen' in walk.report);
    // Turning the hamlet turns its parts about the whole.
    const turned = SP.transform(hamlet, 1, 1);
    assert.deepEqual(turned.size, [48, 64]);
    assert.equal(turned.parts[0].rot, 1); assert.deepEqual([...turned.spots.start], [48 - 1 - 20, 9]);
    // The editor: the stamp ghost is the building itself, records keep spots, sibling plans resolve by name.
    const manager = read('editor/src/PieceBuilderManager.js');
    assert.match(manager, /ghostGeometryFor\(plan, rot = 0, scale = 1\)/);
    assert.match(manager, /record\.spots = SP\.spots\(shaped, X0, Y0, name => this\.resolvePlan\(name\)\);/);
    assert.match(read('editor/src/MapEditor3D.js'), /const silhouette = stamp && !bounds \? manager\.ghostGeometryFor\(stamp, turn, manager\.stampScale \|\| 1\) : null;/);
    const context = {}; context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    const E = context.RRMapElevation;
    const map = { width: 10, height: 10, reactor3d: { version: 1 } };
    E.setPiece(map, { kind: 'wall', x: 1, y: 1, z: 0 }); map.reactor3d.pieces[0].group = 1;
    E.setStructure(map, { group: 1, plan: 'Hamlet.json', x: 0, y: 0, rot: 0, scale: 1, spots: { well: [3, 4] } });
    assert.deepEqual({ ...E.structureOf(map, 1).spots }, { well: [3, 4] });
});

test('a plan places events at its spots; a hand-edited event survives a re-stamp; a removed building takes its events', () => {
    const SP = require(path.resolve(__dirname, '..', '..', 'editor/src/utils/StructurePlan.js'));
    const cottage = JSON.parse(read('template/Demo/3d/Structures/Cottage.json'));
    const hamlet = JSON.parse(read('template/Demo/3d/Structures/Hamlet.json'));
    const resolve = name => (name === 'Cottage.json' ? cottage : null);
    const wanted = SP.eventsOf(hamlet, 100, 100, resolve);
    assert.equal(wanted.length, 4, 'one villager per cottage');
    assert.deepEqual([...wanted.map(w => w.key)], ['north.table', 'east.table', 'south.table', 'west.table']);
    assert.deepEqual([...wanted[0].at], [109, 110]);
    const template = JSON.parse(read('template/Demo/3d/Structures/events/villager.json'));
    const map = { width: 200, height: 200, events: [null, { id: 1, name: 'Existing', note: '', x: 5, y: 5, pages: [] }] };
    const placed = SP.placeEvents(map, 8, wanted, name => (name === 'villager' ? template : null));
    assert.equal(placed.length, 4);
    assert.equal(placed[0].id, 2, 'ids continue after the map\'s own');
    assert.equal(placed[0].name, 'Villager'); assert.equal(placed[0].note, '<structure:8><spot:north.table>');
    assert.equal(placed[0].pages[0].list[1].parameters[0], 'Welcome to North Haven.', 'the template\'s page');
    assert.notEqual(placed[0].pages, template.pages, 'a copy, not the template itself');
    assert.equal(map.events.filter(Boolean).length, 5);
    // A person edits the villager's page by hand; the building is moved and stamped again: the event moves, the page stays.
    placed[0].pages[0].list[1].parameters[0] = 'Mind the well.';
    const moved = SP.placeEvents(map, 8, SP.eventsOf(hamlet, 120, 100, resolve), () => template);
    assert.equal(moved.length, 4); assert.equal(map.events.filter(Boolean).length, 5, 'no duplicates');
    assert.deepEqual([map.events[2].x, map.events[2].y], [129, 110], 'moved with the building');
    assert.equal(map.events[2].pages[0].list[1].parameters[0], 'Mind the well.', 'the hand edit survives');
    // A spot the plan drops loses its event; a removed building loses them all; the map's own event stays.
    const fewer = JSON.parse(JSON.stringify(hamlet)); fewer.parts = fewer.parts.slice(0, 2);
    SP.placeEvents(map, 8, SP.eventsOf(fewer, 120, 100, resolve), () => template);
    assert.equal(map.events.filter(Boolean).length, 3);
    assert.equal(SP.removeGroupEvents(map, 8), 2);
    assert.deepEqual([...map.events.filter(Boolean).map(e => e.name)], ['Existing']);
    // A missing template still makes a plain event; a spot off the map is skipped.
    const small = { width: 4, height: 4, events: [null] };
    const plain = SP.placeEvents(small, 1, [{ key: 'a', name: 'A', template: 'nope', direction: 8, at: [1, 1] }, { key: 'b', name: 'B', template: '', direction: 2, at: [9, 9] }], () => null);
    assert.equal(plain.length, 1); assert.equal(plain[0].pages[0].image.direction, 8);
    // The editor and the CLI both place, and the Manor's Steward is on North Haven.
    assert.match(read('editor/src/PieceBuilderManager.js'), /SP\.placeEvents\(map, record\.group, wanted, name => this\.loadEventTemplate\(name\)\);/);
    assert.match(read('editor/src/PieceBuilderManager.js'), /RRStructurePlan\.removeGroupEvents\(map, this\.selectedGroup\)/);
    assert.match(read('editor/build-scripts/build-structure.cjs'), /SP\.placeEvents\(map, group, SP\.eventsOf\(plan, X0, Y0, resolve\)\.concat\(effectEvents\), loadTemplate\)/);
    const north = JSON.parse(read('template/Demo/data/Map005.json'));
    const steward = north.events.find(e => e && e.name === 'Steward');
    assert.ok(steward && /<structure:\d+><spot:desk>/.test(steward.note), 'the Steward is tagged with his building and spot');
});

test('the round pieces: a shape has a size and a turn, blocks its round footprint, and builds as a mesh', () => {
    const THREE = loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const map = { width: 20, height: 20, reactor3d: { version: 1, elevation: new Array(400).fill(0), pieces: [
        { id: 1, kind: 'cylinder', x: 5, y: 5, z: 0, rot: 0, material: 'Stone', size: [5, 8, 5] },
        { id: 2, kind: 'dome', x: 5, y: 5, z: 8, rot: 0, material: 'RoofTile', size: [5, 2.5, 5] },
        { id: 3, kind: 'cone', x: 12, y: 5, z: 0, rot: 0, material: 'Thatch', size: [3, 4, 3], angle: 30 },
        { id: 4, kind: 'dome', x: 12, y: 12, z: 0, rot: 0, material: '' } ] } };
    const list = R.piecesOf(map);
    assert.equal(list.length, 4);
    assert.deepEqual([...list[0].size], [5, 8, 5], 'a shape keeps its size');
    assert.equal(list[2].angle, 30, 'and its turn');
    assert.deepEqual([...list[3].size], [1, 1, 1], 'a shape with no size is one cell');
    assert.equal(R.pieceFootprint(list[0]).length, 21, 'a five-wide cylinder covers a round footprint, not a square');
    assert.equal(R.pieceFootprint(list[3]).length, 1);
    assert.ok(Math.abs(R.pieceSurfaceAt(map, 5.5, 5.5, 0) - 10.5) < 1e-9, 'the tower with its dome is ten and a half tiles tall');
    assert.ok(Math.abs(R.pieceSurfaceAt(map, 7.5, 5.5, 0) - 10.5) < 1e-9, 'and just as tall at its rim');
    assert.equal(R.pieceSurfaceAt(map, 9.5, 5.5, 0), 0, 'the ground beside it is the ground');
    assert.equal(R.terrainBlocks(map, 8, 5, 7, 5, 0), true, 'a step into the tower is blocked');
    assert.equal(R.terrainBlocks(map, 2, 3, 3, 3, 0), false, 'the corner outside the round footprint is walkable');
    const geometry = R.pieceGeometry(list, map);
    assert.ok(geometry.attributes.position.count / 3 > 600, 'domes, a cylinder and a cone are many triangles');
    // Every shape is a closed solid wound outward: its signed volume (the divergence theorem over
    // its triangles) is the true solid's, within the rounding of its segments. A dome wound the
    // other way showed its inside from outside, and came out with a negative volume here.
    const arch = 1 - (0.7 * 0.5 + Math.PI * 0.35 * 0.35 / 2);
    // An octagon fitted to the cell has apothem one half; a hexagon fitted to it is three quarters of the cell.
    const octagon = 8 * 0.25 * Math.tan(Math.PI / 8);
    // Default beveled viewport: unit cube minus chamfered octagon hole (m=0.12, c0=0.24-0.12*(sqrt(2)-1)).
    const vpC0 = 0.24 - 0.12 * (Math.SQRT2 - 1);
    const viewport = 1 - (0.76 * 0.76 - 2 * vpC0 * vpC0);
    // Default spiral staircase: 12 steps sweeping 270 deg (rIn=0.14) plus central pole.
    const spiral = 0.5 * (1.5 * Math.PI / 12) * (0.25 - 0.14 * 0.14) + Math.PI * 0.14 * 0.14;
    const volumes = { box: 1, wedge: 0.5, pyramid: 1 / 3, prism: 0.5, cylinder: Math.PI / 4, tube: Math.PI / 4 * (1 - 0.49), cone: Math.PI / 12, dome: Math.PI / 6, sphere: Math.PI / 6, arch, tunnel: arch, ring: 2 * Math.PI * Math.PI * 0.4 * 0.1 * 0.5,
        hull: (octagon + octagon * 0.64 + octagon * 0.8) / 3, spike: 0.75 / 3, capsule: Math.PI / 8 + 2 * (2 / 3 * Math.PI * 0.25 * 0.25), dish: 0.0886, fin: 0.7, viewport, spiral, rock: 1 };
    assert.deepEqual(Object.keys(volumes).sort(), [...R.SHAPE_KINDS].sort(), 'every shape kind has a known volume');
    for (const kind of R.SHAPE_KINDS) {
        const out = { positions: [], uvs: [], colors: [] };
        R.emitPiece({ kind, x: 2, y: 2, z: 0, rot: 0, material: '', size: [1, 1, 1] }, 0, out, null);
        const P = out.positions;
        let volume = 0;
        for (let i = 0; i + 8 < P.length; i += 9) {
            const a = [P[i] - 2.5, P[i + 1], P[i + 2] - 2.5], b = [P[i + 3] - 2.5, P[i + 4], P[i + 5] - 2.5], c = [P[i + 6] - 2.5, P[i + 7], P[i + 8] - 2.5];
            volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
        }
        assert.ok(Math.abs(volume - volumes[kind]) / volumes[kind] < 0.05, `${kind}: volume ${volume.toFixed(4)} is the solid's ${volumes[kind].toFixed(4)}`);
    }
    // A hull's settings: four sides and no taper is a box; a spike with sides is a tapered prism; a plain shape carries none.
    const square = R.normalizePiece({ kind: 'hull', x: 1, y: 1, size: [1, 1, 1], sides: 4, taper: 1 }, map);
    assert.deepEqual([square.sides, square.taper], [4, 1]);
    const boxy = { positions: [], uvs: [], colors: [] };
    R.emitPiece(square, 0, boxy, null);
    assert.equal(boxy.positions.length / 9, 8 + 4 + 4, 'four sides: four quads and two caps of four triangles');
    boxy.positions.forEach((v, i) => { if (i % 3 !== 1) assert.ok(v >= 1 - 1e-9 && v <= 2 + 1e-9, 'a four-sided hull fills its cell exactly, like a box'); });
    assert.deepEqual({ ...R.shapeParams({ kind: 'hull' }) }, { sides: 8, taper: 0.8 }, 'a hull wears eight sides and a slight taper until told otherwise');
    assert.equal('sides' in R.normalizePiece({ kind: 'box', x: 1, y: 1, sides: 9 }, map), false, 'a box has no sides setting');
    // Round shapes go part way round: a half cylinder is half the volume, a horseshoe tube opens forward.
    const half = { positions: [], uvs: [], colors: [] };
    R.emitPiece(R.normalizePiece({ kind: 'cylinder', x: 2, y: 2, size: [1, 1, 1], sweep: 180 }, map), 0, half, null);
    let halfVolume = 0;
    for (let i = 0; i + 8 < half.positions.length; i += 9) { const P = half.positions; const a = [P[i] - 2.5, P[i + 1], P[i + 2] - 2.5], b = [P[i + 3] - 2.5, P[i + 4], P[i + 5] - 2.5], c = [P[i + 6] - 2.5, P[i + 7], P[i + 8] - 2.5]; halfVolume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }
    assert.ok(Math.abs(halfVolume - Math.PI / 8) < 0.01, 'a cylinder swept half way is half a cylinder, closed by two flat faces');
    const horseshoe = R.pieceFootprint(R.normalizePiece({ kind: 'tube', x: 10, y: 10, size: [10, 1, 8], sweep: 220 }, map));
    assert.ok(!horseshoe.some(c => c[1] < 8), 'a horseshoe swept 220 degrees is open at the front (north)');
    assert.ok(horseshoe.some(c => c[1] > 12), 'and solid at the back');
    // A hollow shape's wall can be thin: a rail ring blocks a narrow band, not a quarter of its width.
    const fat = R.pieceFootprint(R.normalizePiece({ kind: 'ring', x: 10, y: 10, size: [20, 1, 20] }, map)).length;
    const thin = R.pieceFootprint(R.normalizePiece({ kind: 'ring', x: 10, y: 10, size: [20, 1, 20], thick: 0.04 }, map)).length;
    assert.ok(thin < fat / 2, `a thin ring blocks far fewer cells (${thin}) than a fat one (${fat})`);
    assert.equal(R.normalizePiece({ kind: 'ring', x: 1, y: 1, thick: 0.04 }, map).thick, 0.04);
    // Glass is a see-through pane the height of a wall; a Glow material is lit from within.
    assert.ok(R.PIECE_KINDS.includes('glass'));
    assert.equal(R.pieceHeight('glass'), R.PIECE_STOREY);
    assert.deepEqual({ ...R.materialLook('Glass') }, { glass: true, glow: false });
    assert.deepEqual({ ...R.materialLook('ConsoleGlow') }, { glass: false, glow: true });
    assert.deepEqual({ ...R.materialLook('Stone') }, { glass: false, glow: false });
    assert.match(read('runtime/reactor_3d_lighting.js'), /mix\(rrLight\(vRRWorldPos\), vec3\(1\.0\), rrSelfLit\)/, 'the lit shader lets a self-lit material ignore the lights');
    // Hollow shapes block only their walls: a tube's middle, an arch's opening, are walked into.
    const tube = R.normalizePiece({ kind: 'tube', x: 10, y: 10, size: [6, 5, 6] }, map);
    const tubeCells = R.pieceFootprint(tube).map(c => c.join(','));
    assert.ok(!tubeCells.includes('10,10'), 'the middle of a tube is open');
    assert.ok(tubeCells.includes('7,10') || tubeCells.includes('8,10'), 'its wall blocks');
    const archway = R.normalizePiece({ kind: 'arch', x: 10, y: 10, size: [3, 4, 1] }, map);
    assert.deepEqual(R.pieceFootprint(archway).map(c => c.join(',')).sort(), ['11,10', '9,10'], 'an arch is its two posts; the way through is open');
    assert.equal(R.pieceFootprint(R.normalizePiece({ kind: 'box', x: 10, y: 10, size: [2, 1, 2], offset: [0.5, 0.5] }, map)).length, 4, 'a two-tile box with its middle on a cell corner covers its four cells');
    assert.equal(R.pieceFootprint(R.normalizePiece({ kind: 'box', x: 10, y: 10, size: [2, 1, 2] }, map)).length, 9, 'centred on a cell it overhangs half of each neighbour, and those block too');
    // A long low wedge is a ramp: its top rises along its length, in steps under the walking limit.
    const rampMap = { width: 20, height: 20, reactor3d: { version: 1, elevation: new Array(400).fill(0), pieces: [{ id: 1, kind: 'wedge', x: 5, y: 5, z: 0, rot: 0, size: [2, 1, 4], angle: 0 }] } };
    assert.deepEqual([3, 4, 5, 6, 7].map(y => Math.round(R.pieceSurfaceAt(rampMap, 5.5, y + 0.5, 0) * 100) / 100), [0, 0.25, 0.5, 0.75, 1], 'the surface rises a quarter per cell');
    assert.equal(R.terrainBlocks(rampMap, 5, 3, 5, 4, 0), false, 'walked up');
    const steepMap = { width: 20, height: 20, reactor3d: { version: 1, elevation: new Array(400).fill(0), pieces: [{ id: 1, kind: 'wedge', x: 5, y: 5, z: 0, rot: 0, size: [2, 3, 2], angle: 0 }] } };
    assert.equal(R.terrainBlocks(steepMap, 5, 4, 5, 5, 0.75), true, 'a steep one blocks');
    // A rolled column lies along the ground, resting on it, and its footprint is long.
    const lying = R.normalizePiece({ kind: 'cylinder', x: 5, y: 5, z: 0, size: [2, 8, 2], roll: 90 }, map);
    assert.equal(lying.roll, 90, 'the roll is kept');
    const lyingCells = R.pieceFootprint(lying);
    assert.equal(Math.max(...lyingCells.map(c => c[0])) - Math.min(...lyingCells.map(c => c[0])), 8, 'eight tiles long across the ground');
    assert.ok(Math.abs(R.pieceTop(lying) - 2) < 1e-9, 'and two tiles tall, on the ground rather than floating at its pivot');
    // A shape stands at a quarter tile, nudged by an offset; a plain shape carries neither field.
    const nudged = R.normalizePiece({ kind: 'dome', x: 1, y: 1, z: 10.5, size: [4, 2], offset: [0.3, -0.25], tilt: 0 }, map);
    assert.equal(nudged.z, 10.5);
    assert.deepEqual([...nudged.offset], [0.3, -0.25]);
    assert.deepEqual([...R.shapeCentre(nudged)], [1.8, 1.25]);
    assert.equal('tilt' in nudged, false);
    assert.equal(R.normalizePiece({ kind: 'wall', x: 1, y: 1, z: 2.5 }, map).z, 2, 'a cell piece still stands on a whole level');
    geometry.computeBoundingBox();
    assert.ok(Math.abs(geometry.boundingBox.max.y - 10.5) < 1e-6, 'the mesh reaches the dome\'s top');
    assert.ok(geometry.boundingBox.min.x >= 2.9 && geometry.boundingBox.min.x <= 3.1, 'the cylinder spans its width about its cell');
    // The palette lists the kinds with their own icons and names in every locale.
    const palette = read('editor/src/PieceBuilderManager.js');
    for (const kind of ['dome', 'cylinder', 'cone']) assert.match(palette, new RegExp(`\\b${kind}: '`), kind + ' has an icon');
    assert.match(read('editor/src/utils/MapElevation.js'), /'window', 'fence', 'glass', 'ladder', 'door'\]/, 'the editor keeps the same kinds');
});

test('Stamp puts a plan down turned by the turn in hand, one undo step', () => {
    const context = { console, JSON, Math, Object, Array, Number, String, Set, Map };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/utils/StructurePlan.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js') + '\nwindow.PieceBuilderManager = PieceBuilderManager;', context);
    const plan = JSON.parse(read('template/Demo/3d/Structures/Cottage.json'));
    const stampWith = rot => {
        const map = { width: 40, height: 40, reactor3d: { version: 1 } };
        const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
        manager.structures = () => [{ file: 'Cottage.json', name: 'Cottage', plan }];
        manager.structure = 'Cottage.json';
        manager.announce = () => {};
        manager.rot = rot;
        assert.equal(manager.stampAt(2, 3), true);
        assert.equal(manager.undoStack.length, 1);
        const pieces = context.RRMapElevation.pieces(map);
        const xs = pieces.map(p => p.x), ys = pieces.map(p => p.y);
        return [Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1];
    };
    const [w0, h0] = stampWith(0), [w1, h1] = stampWith(1);
    assert.notEqual(w0, h0, 'the Cottage is not square, so a turn shows');
    assert.deepEqual([w1, h1], [h0, w0]);
    // A model standing where the plan goes is pushed aside; the undo puts it back, the redo aside again.
    const map = { width: 40, height: 40, reactor3d: { version: 1 } };
    const E = context.RRMapElevation;
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    Object.assign(manager, { structures: () => [{ file: 'Cottage.json', name: 'Cottage', plan }], structure: 'Cottage.json', announce() {} });
    const id = E.addProp(map, { name: 'Tree', file: 'Tree', ext: '.glb', x: 5.5, y: 5.5, size: 1, scale: 1 });
    manager.stampAt(2, 3);
    const aside = [E.propById(map, id).x, E.propById(map, id).y];
    assert.notDeepEqual(aside, [5.5, 5.5], 'pushed off the footprint');
    manager.undo();
    assert.deepEqual([E.propById(map, id).x, E.propById(map, id).y], [5.5, 5.5], 'undone, it stands where it stood');
    manager.redo();
    assert.deepEqual([E.propById(map, id).x, E.propById(map, id).y], aside);
});

test('window glass runs along its wall, whichever way the wall runs', () => {
    const SP = require(path.resolve(__dirname, '..', '..', 'editor/src/utils/StructurePlan.js'));
    const dir = path.resolve(__dirname, '..', '..', 'template/Demo/3d/Structures');
    const plans = Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))]));
    const resolve = name => plans[name] || plans[name + '.json'] || null;
    let checked = 0;
    for (const [file, plan] of Object.entries(plans)) {
        const pieces = SP.build(plan, 0, 0, 1, 0, resolve);
        const wallish = new Set(pieces.filter(p => ['wall', 'window', 'doorway'].includes(p.kind)).map(p => `${p.x},${p.y},${p.z}`));
        for (const glass of pieces.filter(p => p.kind === 'glass')) {
            // Rot 0 spans x, rot 1 spans y: the cells either side along the pane are its wall.
            const [dx, dy] = glass.rot % 2 ? [0, 1] : [1, 0];
            const along = [[glass.x - dx, glass.y - dy], [glass.x + dx, glass.y + dy]].filter(([x, y]) => wallish.has(`${x},${y},${glass.z}`));
            assert.equal(along.length, 2, `${file}: the pane at ${glass.x},${glass.y} stands across its wall`);
            checked++;
        }
    }
    assert.ok(checked > 0);
});

test('a plan roof lays its gable-end columns in the wall material', () => {
    const SP = require(path.resolve(__dirname, '..', '..', 'editor/src/utils/StructurePlan.js'));
    const plan = JSON.parse(read('template/Demo/3d/Structures/Cottage.json'));
    const pieces = SP.build(plan, 0, 0, 1, 0, () => null);
    const ramps = pieces.filter(p => p.kind === 'ramp');
    const xs = ramps.map(p => p.x), x0 = Math.min(...xs), x1 = Math.max(...xs);
    const wall = pieces.find(p => p.kind === 'wall').material;
    assert.ok(ramps.filter(p => p.x === x0 || p.x === x1).every(p => p.material === wall));
    assert.ok(ramps.filter(p => p.x > x0 && p.x < x1).every(p => p.material !== wall));
});

test('a crooked wedge is still a ramp, and a ramp laid over a hill is walked from its own base', () => {
    require(path.join(repoRootForRamp(), 'runtime', 'libs', 'three.js'));
    const R = require(path.join(repoRootForRamp(), 'runtime', 'reactor_3d.js'));
    const wedge = { id: 1, kind: 'wedge', x: 10, y: 10, z: 0, rot: 0, material: '', size: [6, 4, 8], angle: 0 };
    const rolled = Object.assign({}, wedge, { roll: 5 });
    const tops = piece => [7, 9, 11, 13].map(y => R.pieceTop(y === 10 ? piece : Object.assign({}, piece, { y, standIn: true, anchor: [10, 10] }), 0.5, 0.5));
    const flat = tops(wedge), crooked = tops(rolled);
    for (let i = 1; i < flat.length; i++) assert.ok(flat[i] > flat[i - 1] && crooked[i] > crooked[i - 1], 'both rise along the run');
    assert.ok(Math.max(...crooked) < 4.6, 'a 5° roll is not a 4-high block');
    // A hill under the ramp: its top is read from the base it is drawn on.
    const width = 20, height = 20, grid = new Array((width + 1) * (height + 1)).fill(0);
    for (let y = 0; y <= height; y++) for (let x = 0; x <= width; x++) grid[y * (width + 1) + x] = y >= 12 ? (y - 12) * 0.6 : 0;
    const map = { width, height, reactor3d: { version: 1, pieces: [Object.assign({}, wedge, { angle: 180 })], terrain: grid } };
    assert.ok(R.terrainOf(map), 'the hill is read');
    let alt = R.groundHeightAt(map, 10.5, 14.5, 0);
    for (let y = 14; y > 7; y--) {
        assert.equal(R.terrainBlocks(map, 10, y, 10, y - 1, alt), false, 'walked up from ' + y);
        alt = R.groundHeightAt(map, 10.5, y - 0.5, alt);
    }
});
function repoRootForRamp() { return path.resolve(__dirname, '..', '..'); }

test('a stair on a roof stands on the roof, not on a pillar down to the ground; a placed flight can be resized', () => {
    require(path.join(repoRootForRamp(), 'runtime', 'libs', 'three.js'));
    const R = require(path.join(repoRootForRamp(), 'runtime', 'reactor_3d.js'));
    const pieces = [{ id: 1, kind: 'block', x: 5, y: 5, z: 120, rot: 0, material: '' }, { id: 2, kind: 'stair', x: 5, y: 5, z: 121, rot: 0, material: '' }, { id: 3, kind: 'stair', x: 6, y: 5, z: 12, rot: 0, material: '' }];
    const map = { width: 20, height: 20, reactor3d: { version: 1, pieces } };
    const low = piece => { const g = R.pieceGeometry([piece], map); g.computeBoundingBox(); return g.boundingBox.min.y; };
    const list = R.pieceIndex(map).list;
    assert.equal(low(list.find(p => p.id === 2)), 121, 'on the roof: nothing hangs below it');
    assert.equal(low(list.find(p => p.id === 3)), 0, 'over open ground: its support still reaches the ground');
    const manager = read('editor/src/PieceBuilderManager.js');
    assert.match(manager, /stairFlight\(piece\) \{/);
    assert.match(manager, /setStairFlight\(piece, steps, width, record = true\) \{/);
    assert.match(read('editor/src/BuildHotbar.js'), /manager\.setStairFlight\(s\.piece, steps, f \? f\.width : 1\)/, 'Steps on a placed stair lays its flight again');
    assert.match(read('runtime/reactor_physics.js'), /Straight steps only: a follower that came at the ladder diagonally went up it askew\./);
});

test('ladders side by side are one wide ladder, and a placed ladder takes a width', () => {
    require(path.join(repoRootForRamp(), 'runtime', 'libs', 'three.js'));
    const R = require(path.join(repoRootForRamp(), 'runtime', 'reactor_3d.js'));
    const pieces = [0, 1, 2].map(k => ({ id: k + 1, kind: 'ladder', x: 5 + k, y: 5, z: 0, rot: 0, material: '' }));
    const map = { width: 20, height: 20, reactor3d: { version: 1, pieces } };
    const span = piece => { const g = R.pieceGeometry([piece], map); g.computeBoundingBox(); return [g.boundingBox.min.x, g.boundingBox.max.x].map(v => Math.round(v * 100) / 100); };
    const list = R.pieceIndex(map).list;
    assert.deepEqual(list.map(span), [[5.14, 6], [6, 7], [7, 7.86]], 'rails only at the outer edges, rungs across');
    const manager = read('editor/src/PieceBuilderManager.js');
    assert.match(manager, /ladderFlight\(piece\) \{/);
    assert.match(manager, /setLadderSize\(piece, height, width, record = true\) \{/);
    assert.match(read('editor/src/BuildHotbar.js'), /rr-build-ladderwidth/);
});

test('a ladder widens around its middle column, a column each side in turn', () => {
    const vm = require('node:vm');
    const context = { console, Math, Number, String, Array, Object, JSON, Set, Map };
    context.window = context; context.document = { addEventListener() {}, removeEventListener() {} };
    vm.createContext(context);
    vm.runInContext(read('editor/src/PieceBuilderManager.js') + '\nwindow.PieceBuilderManager = PieceBuilderManager;', context);
    const map = { width: 40, height: 40, reactor3d: { pieces: [{ id: 1, kind: 'ladder', x: 10, y: 5, z: 0, rot: 0, material: '' }] } };
    const elevation = { PIECE_MAX_LEVEL: 240, pieces: m => m.reactor3d.pieces, restorePieces: (m, list) => { m.reactor3d.pieces = list; } };
    const manager = new context.PieceBuilderManager(null);
    Object.assign(manager, { currentMap: () => map, elevation: () => elevation, announce() {}, _syncPanel() {}, _ghostChanged() {}, _snapshot: () => null, undoStack: [], redoStack: [] });
    const columns = () => [...new Set(map.reactor3d.pieces.map(p => p.x))].sort((a, b) => a - b);
    const widen = width => { const piece = map.reactor3d.pieces[0]; manager.setLadderSize(piece, manager.ladderFlight(piece).height, width); return columns(); };
    const [, dy] = context.PieceBuilderManager.stepOf(0), side = -dy;
    const at = ks => ks.map(k => 10 + side * k).sort((a, b) => a - b);
    assert.deepEqual(widen(2), at([0, 1]));
    assert.deepEqual(widen(3), at([-1, 0, 1]), 'the third column goes on the other side');
    assert.deepEqual(widen(5), at([-2, -1, 0, 1, 2]), 'the first column stays the middle');
    assert.deepEqual(widen(1), [10], 'and narrowing comes back to it');
    manager.ladderHeight = 1;
    const laid = width => { manager.ladderWidth = width; return Array.from(manager.ladderRun({ id: 0, kind: "ladder", x: 10, y: 5, z: 0, rot: 0 }), p => p.x).sort((a, b) => a - b); };
    assert.deepEqual(laid(3), at([-1, 0, 1]), 'a new ladder is laid around the clicked column too');
    assert.deepEqual(laid(2), at([0, 1]), 'its even width grown the same way as a placed one');
    const shifts = () => [...new Set(map.reactor3d.pieces.map(p => JSON.stringify(p.offset || null)))];
    widen(2);
    const half = JSON.stringify(Array.from(manager._layLadder({ x: 0, y: 0, z: 0, rot: 0 }, 2, 1, 0)[0].piece.offset));
    assert.deepEqual(shifts(), [half], 'an even width is drawn half a tile over');
    widen(3);
    assert.deepEqual(shifts(), ['null'], 'an odd one on whole tiles');
    // Drawn: the 2-wide ladder's middle is the column it grew from.
    require(path.join(repoRootForRamp(), 'runtime', 'libs', 'three.js'));
    const R = require(path.join(repoRootForRamp(), 'runtime', 'reactor_3d.js'));
    const middle = pieces => { const m = { width: 40, height: 40, reactor3d: { version: 1, pieces } }; const g = R.pieceGeometry(R.pieceIndex(m).list, m); g.computeBoundingBox(); return Math.round((g.boundingBox.min.x + g.boundingBox.max.x) * 50) / 100; };
    const lone = middle([{ id: 1, kind: 'ladder', x: 10, y: 5, z: 0, rot: 0, material: '' }]);
    const two = middle(Array.from(laid(2), (x, i) => ({ id: i + 1, kind: 'ladder', x, y: 5, z: 0, rot: 0, material: '', offset: JSON.parse(half) })));
    assert.equal(two, lone, 'centred where the one column stood');
});

test('a piece\'s surface is kept at no reflection: the other sliders hold, and raising it brings them back', () => {
    const E = require(path.join(__dirname, '..', 'src', 'utils', 'MapElevation.js'));
    const map = { width: 10, height: 10, reactor3d: { pieces: [{ id: 1, kind: 'block', x: 1, y: 1, z: 0, rot: 0, material: '', surface: { reflect: 0, gloss: 0.3, metal: 1, tint: '#ffcc55', texture: 0.2 } }] } };
    assert.deepEqual({ ...E.pieces(map)[0].surface }, { reflect: 0, gloss: 0.3, metal: 1, tint: '#ffcc55', texture: 0.2 });
    const bar = read('editor/src/BuildHotbar.js');
    assert.match(bar, /const value = \{ finish: '', surface: plain \? null : surface \};/, 'only an all-default surface is dropped');
    assert.match(bar, /\.rr-surface-row:not\(\[data-surface="reflect"\]\)'\)\.forEach\(row => row\.classList\.toggle\('is-dimmed', !\(surface\.reflect > 0\)\)\)/, 'the rest dim while nothing reflects');
});

test('a ladder takes fractions: 1.5 wide and 2.5 tall, centred, the top cut short, and climbed to where it ends', () => {
    const vm = require('node:vm');
    const context = { console, Math, Number, String, Array, Object, JSON, Set, Map };
    context.window = context; context.document = { addEventListener() {}, removeEventListener() {} };
    vm.createContext(context);
    vm.runInContext(read('editor/src/PieceBuilderManager.js') + '\nwindow.PieceBuilderManager = PieceBuilderManager;', context);
    const map = { width: 40, height: 40, reactor3d: { version: 1, pieces: [{ id: 1, kind: 'ladder', x: 10, y: 5, z: 0, rot: 0, material: '' }] } };
    const elevation = { PIECE_MAX_LEVEL: 240, pieces: m => m.reactor3d.pieces, restorePieces: (m, list) => { m.reactor3d.pieces = list; } };
    const manager = new context.PieceBuilderManager(null);
    Object.assign(manager, { currentMap: () => map, elevation: () => elevation, announce() {}, _syncPanel() {}, _ghostChanged() {}, _snapshot: () => null, undoStack: [], redoStack: [] });
    assert.equal(manager.setLadderSize(map.reactor3d.pieces[0], 2.5, 1.5), true);
    const flight = manager.ladderFlight(map.reactor3d.pieces[0]);
    assert.deepEqual([flight.columns, flight.levels, flight.width, flight.height], [2, 3, 1.5, 2.5], 'whole cells to climb on, the size as typed');
    const pieces = JSON.parse(JSON.stringify(map.reactor3d.pieces));
    assert.ok(pieces.every(p => p.span === 0.75), 'each column drawn three quarters of a tile');
    assert.deepEqual(pieces.filter(p => p.rise).map(p => [p.z, p.rise]), [[2, 0.5], [2, 0.5]], 'the top level half way up');
    require(path.join(repoRootForRamp(), 'runtime', 'libs', 'three.js'));
    const R = require(path.join(repoRootForRamp(), 'runtime', 'reactor_3d.js'));
    const drawn = { width: 40, height: 40, reactor3d: { version: 1, pieces } };
    const g = R.pieceGeometry(R.pieceIndex(drawn).list, drawn); g.computeBoundingBox();
    const box = g.boundingBox, lone = R.pieceGeometry([{ id: 1, kind: 'ladder', x: 10, y: 5, z: 0, rot: 0, material: '' }], null); lone.computeBoundingBox();
    const r2 = n => Math.round(n * 100) / 100;
    assert.equal(r2((box.min.x + box.max.x) / 2), r2((lone.boundingBox.min.x + lone.boundingBox.max.x) / 2), 'centred where it stood');
    assert.equal(r2(box.max.x - box.min.x), r2(1.5 - 2 * 0.14 * 0.75), 'a tile and a half across, less its rails\' inset');
    assert.equal(r2(box.max.y - box.min.y), 2.5, 'two and a half levels up');
    const ladder = R.ladderAt(drawn, pieces[0].x, pieces[0].y);
    assert.equal(r2(ladder.top - ladder.bottom), 2.5, 'climbed to where it ends');
    const back = R.normalizePiece(pieces.find(p => p.rise));
    assert.deepEqual([back.span, back.rise], [0.75, 0.5], 'both survive a save');
});

test('a builder undo brings back the building record and the hammered light, and leaves the ground and lights edited since alone', () => {
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const E = context.RRMapElevation;
    const map = { id: 3, width: 8, height: 8, reactor3d: { version: 1 } };
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    // A stamped building: its pieces share group 1, and the record says which plan it came from.
    for (const x of [2, 3, 4]) E.setPiece(map, { kind: 'wall', x, y: 2, z: 0, group: 1 });
    E.setStructure(map, { group: 1, plan: 'House.json', x: 2, y: 2, rot: 0, scale: 1 });
    manager.setKind('floor');
    manager.beginStroke({ x: 3, y: 2, z: 0 }); manager.endStroke();
    assert.equal(E.structureOf(map, 1), null, 'a hand edit inside the building detaches it from its plan');
    manager.undo();
    assert.equal(E.structureOf(map, 1)?.plan, 'House.json', 'and the undo attaches it again');
    manager.redo();
    assert.equal(E.structureOf(map, 1), null);
    manager.undo();
    // The hammer takes a light when no piece is there; the undo puts it back.
    map.reactor3d.lights = [{ id: 'light1', x: 6.5, y: 6.5, height: 48 }];
    manager.setMode('erase');
    manager.beginStroke({ x: 6, y: 6, z: 0 }); manager.endStroke();
    assert.equal(map.reactor3d.lights, undefined);
    manager.undo();
    assert.equal(map.reactor3d.lights?.length, 1, 'the light is back');
    assert.equal(manager.removeAt({ x: 6, y: 6, z: 0 }), true, 'a right-click takes it too');
    manager.undo();
    assert.equal(map.reactor3d.lights?.length, 1, 'and its undo brings it back');
    // A piece edit, then the ground raised and a light added with their own tools: undoing the edit keeps both.
    manager.setMode('select');
    manager.selectAt({ x: 2, y: 2, z: 0 });
    manager.updateSelected({ material: 'Brick' });
    const ground = new Array(81).fill(0); ground[40] = 2;
    E.restoreTerrain(map, ground);
    map.reactor3d.lights.push({ id: 'light2', x: 1.5, y: 1.5, height: 48 });
    manager.undo();
    assert.equal(E.pieceAt(map, 2, 2, 0).material, '', 'the edit is undone');
    assert.equal(E.terrain(map)[40], 2, 'the hill raised since stays');
    assert.equal(map.reactor3d.lights.length, 2, 'the light added since stays');
    manager.redo();
    assert.equal(E.pieceAt(map, 2, 2, 0).material, 'Brick');
    assert.equal(E.terrain(map)[40], 2);
});

test('the terrain tool keeps its history per map and takes Ctrl+Z through the editor\'s one shortcut', () => {
    const context = { console, Math, Number, Object, Array, String, JSON, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } },
        document: { dispatchEvent() {}, addEventListener() { throw new Error('the terrain tool listens for no keys of its own'); }, removeEventListener() {}, getElementById: () => null } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/TerrainManager.js'), context);
    const E = context.RRMapElevation;
    let map = { id: 1, width: 6, height: 6, note: '<3d>', reactor3d: { version: 1 } };
    const manager = new context.TerrainManager({ getTilemapManager: () => ({ currentMap: map }) });
    manager.activate();
    manager.beginStroke({ x: 2, y: 2 }); manager.endStroke();
    assert.equal(manager.canUndo(), true);
    // Another map: the last map's height field must not land on this one.
    map = { id: 2, width: 6, height: 6, note: '<3d>', reactor3d: { version: 1 } };
    manager.setMap();
    assert.equal(manager.canUndo(), false);
    manager.undo();
    assert.equal(E.hasTerrain(map), false);
    assert.match(read('editor/src/main.js'), /this\.terrainManager\?\.setMap\?\.\(\);/, 'every map load resets it');
});

test('a wide ladder is selected whole: material, turn, move and Delete take every column', () => {
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const E = context.RRMapElevation;
    const map = { id: 3, width: 20, height: 20, reactor3d: { version: 1, pieces: [{ id: 1, kind: 'ladder', x: 10, y: 5, z: 0, rot: 0, material: '' }] } };
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    manager.setLadderSize(E.pieces(map)[0], 3, 3);
    const ladders = () => E.pieces(map).filter(p => p.kind === 'ladder');
    assert.equal(ladders().length, 9, 'three columns, three levels');
    manager.mode = 'select'; manager.selected = manager.selected || ladders()[0].id;
    manager.updateSelected({ material: 'Iron' });
    assert.ok(ladders().every(p => p.material === 'Iron'), 'every column takes the material');
    manager.turnSelected();
    const turned = manager.ladderFlight(manager.selectedPiece());
    assert.deepEqual([ladders().length, turned.columns, turned.levels], [9, 3, 3], 'turned, still one ladder three wide');
    assert.ok(ladders().every(p => p.rot === 1 && p.material === 'Iron'));
    manager.moveSelectedPieceTo(4.5, 12.5);
    assert.equal(manager.ladderFlight(manager.selectedPiece()).columns, 3, 'moved whole');
    manager.removeSelected();
    assert.equal(ladders().length, 0, 'Delete takes it all');
    manager.undo();
    assert.equal(ladders().length, 9);
    manager.selectAt({ x: ladders()[0].x, y: ladders()[0].y, z: 0 });
    assert.equal(manager.duplicateSelection(), true);
    assert.equal(ladders().length, 18, 'a duplicate is the whole ladder, not the one level clicked');
});

test('another map lets go of the selection: its ids name the new map\'s pieces', () => {
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const E = context.RRMapElevation;
    let map = { id: 1, width: 8, height: 8, reactor3d: { version: 1 } };
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    E.setPiece(map, { kind: 'wall', x: 1, y: 1, z: 0 }); E.setPiece(map, { kind: 'wall', x: 2, y: 1, z: 0 });
    manager.selectInBox(0, 0, 3, 3);
    assert.equal(manager.selectionIds().length, 2);
    map = { id: 2, width: 8, height: 8, reactor3d: { version: 1 } };
    E.setPiece(map, { kind: 'block', x: 5, y: 5, z: 0 });
    manager.setMap(map, null);
    assert.equal(manager.selectionIds().length, 0);
    assert.equal(manager.removeSelection(), false, 'Delete takes nothing on the new map');
    assert.equal(E.pieces(map).length, 1);
});

test('an edit in Select detaches a stamped building from its plan, so moving it later keeps the edit', () => {
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const E = context.RRMapElevation;
    const map = { id: 3, width: 12, height: 12, reactor3d: { version: 1 } };
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    for (const x of [2, 3, 4]) E.setPiece(map, { kind: 'wall', x, y: 2, z: 0, material: 'Stone', group: 1 });
    E.setStructure(map, { group: 1, plan: 'House.json', x: 2, y: 2, rot: 0, scale: 1 });
    manager.mode = 'select';
    manager.selectAt({ x: 3, y: 2, z: 0 });
    manager.updateSelected({ x: 3, y: 2 }, false);
    assert.ok(E.structureOf(map, 1), 'a drag that stays on its cell changes nothing');
    manager.updateSelected({ material: 'Brick' });
    assert.equal(E.structureOf(map, 1), null, 'a changed piece: the building no longer follows its plan');
    manager.undo();
    assert.equal(E.structureOf(map, 1)?.plan, 'House.json', 'undo attaches it again');
    manager.selectInBox(2, 2, 4, 2);
    manager.updateSelection({ material: 'Stone' });
    assert.ok(E.structureOf(map, 1), 'the same material again is no edit');
    manager.removeSelection();
    assert.equal(E.structureOf(map, 1), null);
});

test('the Blueprint slot stamps a plan that exists, not one left from another project or a renamed file', () => {
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {} } };
    context.window = context;
    vm.runInNewContext(read('editor/src/BuildHotbar.js') + '\nwindow.BuildHotbar = BuildHotbar;', context);
    const manager = { structure: 'Old.json', mode: 'select', structures: () => [{ file: 'Cottage.json' }, { file: 'Tower.json' }], setMode(mode) { this.mode = mode; }, activate() {} };
    const bar = new context.BuildHotbar({ pieceBuilderManager: manager });
    bar.pick('blueprint');
    assert.equal(manager.structure, 'Cottage.json');
    assert.equal(manager.mode, 'stamp');
    manager.structure = 'Tower.json';
    bar.pick('blueprint');
    assert.equal(manager.structure, 'Tower.json', 'a plan still there stays chosen');
});

test('rocks: one craggy mass from boxes, the same across chunk edges, stood on as their boxes', () => {
    loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const E = loadElevation();
    assert.ok(R.SHAPE_KINDS.includes('rock') && E.SHAPE_KINDS.includes('rock'), 'a shape kind in the runtime and the editor');
    const rock = (x, y, z, size, extra) => R.normalizePiece(Object.assign({ id: 1, kind: 'rock', x, y, z, rot: 0, material: 'Rock', size }, extra || {}));
    assert.equal(rock(1, 1, 0, [2, 2, 2], { rough: 0.83 }).rough, 0.83, 'its roughness is kept');
    assert.equal(E.normalizePiece({ kind: 'rock', x: 1, y: 1, z: 0, size: [2, 2, 2], rough: 2 }).rough, 1, 'and clamped by the editor alike');
    assert.equal('rough' in rock(1, 1, 0, [2, 2, 2]), false, 'a plain rock carries no setting');
    // A cliff of two rocks side by side and one stacked on them.
    const frames = [rock(10, 10, 0, [4, 6, 4]), rock(13, 10, 0, [4, 3, 4]), rock(10, 10, 6, [3, 3, 3])].map(p => R.rockFrame(p, 0));
    const mesh = box => { const out = { positions: [], uvs: [], colors: [] }; R.rockMesh(frames, box, () => out); return out; };
    const area = P => { let sum = 0; for (let i = 0; i < P.length; i += 9) { const u = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]], v = [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]]; sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return sum; };
    const whole = mesh({ x0: 0, z0: 0, x1: 32, z1: 32 });
    const west = mesh({ x0: 0, z0: 0, x1: 12, z1: 32 }), east = mesh({ x0: 12, z0: 0, x1: 32, z1: 32 });
    assert.ok(whole.positions.length / 9 > 500, 'a craggy surface, not a box');
    assert.equal(west.positions.length + east.positions.length, whole.positions.length, 'split across a chunk edge: the same faces');
    assert.ok(Math.abs(area(west.positions) + area(east.positions) - area(whole.positions)) < 1e-3, 'and the same surface');
    assert.equal(whole.uvs.length / 2, whole.positions.length / 3);
    assert.equal(whole.colors.length, whole.positions.length);
    // Faces look out of the rock: the field rises across nearly every one.
    let outward = 0, total = 0;
    const P = whole.positions;
    for (let i = 0; i < P.length; i += 9) {
        const u = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]], v = [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const c = [(P[i] + P[i + 3] + P[i + 6]) / 3, (P[i + 1] + P[i + 4] + P[i + 7]) / 3, (P[i + 2] + P[i + 5] + P[i + 8]) / 3];
        const e = 0.05, f = (x, y, z) => R.rockField(frames, x, y, z);
        const g = [f(c[0] + e, c[1], c[2]) - f(c[0] - e, c[1], c[2]), f(c[0], c[1] + e, c[2]) - f(c[0], c[1] - e, c[2]), f(c[0], c[1], c[2] + e) - f(c[0], c[1], c[2] - e)];
        total++; if (n[0] * g[0] + n[1] * g[1] + n[2] * g[2] > 0) outward++;
    }
    assert.ok(outward / total > 0.95, `faces look out (${outward} of ${total})`);
    // Its top is walkable: the stacked rock's top is near level 9, and the ground rock reaches into the ground.
    let top = -Infinity, bottom = Infinity;
    for (let i = 1; i < P.length; i += 3) { top = Math.max(top, P[i]); bottom = Math.min(bottom, P[i]); }
    assert.ok(Math.abs(top - 9) < 0.6, 'the top stands where the stack ends: ' + top.toFixed(2));
    assert.ok(bottom < -0.5, 'a rock on the ground reaches into it');
    // It is stood on and blocks where its drawn surface is: each cell reads the top of the rock over its middle.
    const map = mapWith([{ id: 1, kind: 'rock', x: 5, y: 5, z: 0, rot: 0, material: 'Rock', size: [3, 4, 3] }]);
    assert.equal(R.pieceFootprint(R.piecesOf(map)[0]).length, 9, 'its box still covers three by three cells (selection, plans)');
    const stood = R.pieceSurfaceAt(map, 5.5, 5.5, 4);
    const column = R.rockColumns(map, R.piecesOf(map)).find(c => c.x === 5 && c.y === 5);
    let surface = -Infinity;
    for (let wy = 6; wy > -2; wy -= 0.01) if (R.rockField([R.rockFrame(R.piecesOf(map)[0], 0)], 5.5, wy, 5.5) < 0) { surface = wy; break; }
    assert.ok(Math.abs(stood - surface) < 0.05, `stood on at the drawn top (${stood} against ${surface.toFixed(2)})`);
    assert.equal(column.z, 0, 'a rock on the ground is solid down to it');
    assert.equal(R.pieceSurfaceAt(map, 12.5, 12.5, 0), 0, 'the ground beside it is the ground');
    // An arch: a rock held up off the ground over a cell is walked under.
    const arch = mapWith([{ id: 1, kind: 'rock', x: 5, y: 5, z: 5, rot: 0, material: 'Rock', size: [3, 2, 3], rough: 0 }]);
    const under = R.rockColumns(arch, R.piecesOf(arch)).find(c => c.x === 5 && c.y === 5);
    assert.ok(under.z > 3, 'a raised rock starts above the ground: ' + under.z);
    assert.equal(R.pieceSurfaceAt(arch, 5.5, 5.5, 0), 0, 'and is walked under from the ground');
    // The bend shapes a rock's outline but leaves it where it was laid: its middle is rock.
    for (const [x, y, size] of [[20, 20, [2, 2, 2]], [40, 12, [4, 6, 4]], [9, 30, [3, 1, 3]]]) {
        const lone = { width: 64, height: 64, reactor3d: { version: 1, pieces: [{ id: 1, kind: 'rock', x, y, z: 0, rot: 0, material: 'Rock', size }] } };
        assert.ok(R.pieceSurfaceAt(lone, x + 0.5, y + 0.5, 0) > size[1] * 0.6, `a rock at ${x},${y} stands where it was laid`);
    }
    // The piece geometry of a lone rock (the ghost, a plan's preview) is the rock too.
    const lone = R.pieceGeometry([{ id: 1, kind: 'rock', x: 0, y: 0, z: 0, rot: 0, material: '', size: [2, 2, 2] }], null);
    assert.ok(lone.attributes.position.count / 3 > 100);
    // The Build bar: a Rock slot beside Shape with sizes to start from and its roughness in percent.
    const bar = read('editor/src/BuildHotbar.js');
    assert.match(bar, /static ROCK_PRESETS = \{ boulder: \[3, 2, 3\], rock: \[4, 4, 4\], cliff: \[4, 8, 4\], spire: \[2, 8, 2\], ledge: \[6, 2, 3\], slab: \[6, 1, 6\] \};/);
    assert.match(bar, /if \(key === 'taper' \|\| key === 'thick' \|\| key === 'rough'\) v = Math\.max\(0, Math\.min\(1, Math\.round\(v\) \/ 100\)\);/);
    assert.match(bar, /\.filter\(k => k !== 'rock'\); \}/, 'the Shape slot leaves rocks to their own slot');
});

test('rock tops, tints and the rock brush: rows, filled areas, each rock its own', () => {
    loadThree();
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const rock = (x, y, z, size, extra) => R.normalizePiece(Object.assign({ id: 1, kind: 'rock', x, y, z, rot: 0, material: 'Rock', size }, extra || {}));
    const capped = rock(10, 10, 0, [6, 4, 6], { cap: 'Moss', tint: '#C8B49A' });
    assert.deepEqual([capped.cap, capped.tint], ['Moss', '#c8b49a'], 'a top and a tint are kept');
    assert.equal('tint' in rock(1, 1, 0, [2, 2, 2], { tint: '#ffffff' }), false, 'white is no tint');
    assert.equal('cap' in R.normalizePiece({ kind: 'box', x: 1, y: 1, cap: 'Moss' }), false, 'only a rock has a top');
    // The top goes to faces turned up near the rock's top; the sides keep the rock and its tint.
    const buckets = new Map();
    R.rockMesh([R.rockFrame(capped, 0)], { x0: 0, z0: 0, x1: 32, z1: 32 }, (frame, isCap) => {
        const key = isCap ? 'cap' : 'rock';
        if (!buckets.has(key)) buckets.set(key, { positions: [], uvs: [], colors: [], normals: [] });
        return buckets.get(key);
    });
    const cap = buckets.get('cap'), body = buckets.get('rock');
    assert.ok(cap && cap.positions.length > 90 && body && body.positions.length > 90, 'both a top and sides');
    // Up top, bar a little at the foot where the rock flares onto the ground.
    let high = 0;
    for (let i = 1; i < cap.positions.length; i += 3) if (cap.positions[i] > 2.5) high++;
    assert.ok(high / (cap.positions.length / 3) > 0.85, 'the top stays up top: ' + (high / (cap.positions.length / 3)).toFixed(2));
    assert.equal(cap.normals.length, cap.positions.length, 'each vertex has the field\'s slope for the image blend');
    assert.ok(body.colors[0] > body.colors[2], 'the sides wear the warm tint');
    // "ground" is the map's floor, not a material file; any other top is one to load.
    const E = loadElevation();
    const map = { id: 1, width: 40, height: 40, reactor3d: { version: 1, pieces: [
        { id: 1, kind: 'rock', x: 5, y: 5, z: 0, rot: 0, material: 'Rock', size: [3, 3, 3], cap: 'ground' },
        { id: 2, kind: 'rock', x: 9, y: 5, z: 0, rot: 0, material: 'Rock', size: [3, 3, 3], cap: 'Snow' }] } };
    assert.deepEqual([...E.pieceMaterials(map)], ['Rock', 'Snow']);
    // A rock's image is laid from three sides by world position, blended by the surface.
    const shaded = {}; R.triplanarMaterial(shaded, 5);
    const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>' };
    shaded.onBeforeCompile(shader);
    // (Each lookup takes the view's mip bias: Reactor3D.MipBias, zero at full size.)
    // A side turned almost away is not looked up at all (TRIPLANAR_FAST, explicit gradients before the branch).
    assert.match(shader.fragmentShader, /vec3 rrTriDx = dFdx\(rrTriP\) \* rrTriMip, rrTriDy = dFdy\(rrTriP\) \* rrTriMip;\n\tvec4 sampledDiffuseColor = vec4\(0\.0\);\n\tif \(rrTriW\.x > 0\.02\) sampledDiffuseColor \+= textureGrad\(map, rrTriP\.zy, rrTriDx\.zy, rrTriDy\.zy\) \* rrTriW\.x;\n\tif \(rrTriW\.y > 0\.02\) sampledDiffuseColor \+= textureGrad\(map, rrTriP\.xz, rrTriDx\.xz, rrTriDy\.xz\) \* rrTriW\.y;/);
    R.TRIPLANAR_FAST = false;
    try {
        const plain = {}; R.triplanarMaterial(plain, 5);
        const old = { uniforms: {}, vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>' };
        plain.onBeforeCompile(old);
        assert.match(old.fragmentShader, /texture2D\(map, vRRTriPos\.zy \* rrTriScale, rrMipBias\) \* rrTriW\.x \+ texture2D\(map, vRRTriPos\.xz \* rrTriScale, rrMipBias\) \* rrTriW\.y/, 'switched off: all three, as before');
    } finally { R.TRIPLANAR_FAST = true; }
    assert.equal(shader.uniforms.rrTriScale.value, 0.2);
    assert.match(shaded.customProgramCacheKey(), /\|triplanar$/);
    // The brush: a drag lays one rock each spacing, a Ctrl rectangle fills a grid, each rock varies by its seed.
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const P = context.PieceBuilderManager;
    assert.deepEqual({ ...P.rockVariation(7) }, { ...P.rockVariation(7) }, 'a seed is always the same rock');
    assert.notDeepEqual({ ...P.rockVariation(7) }, { ...P.rockVariation(8) });
    const field = { id: 2, width: 40, height: 40, reactor3d: { version: 1 } };
    const manager = new P({ getTilemapManager: () => ({ currentMap: field }) });
    manager.setKind('rock'); manager.setSize('rock', [4, 8, 4]); manager.rockCap = 'ground';
    const rocks = () => context.RRMapElevation.pieces(field).filter(p => p.kind === 'rock');
    const next = manager.pieceFor({ x: 0, y: 0, z: 0 });
    manager.beginStroke({ x: 2, y: 10, z: 0 });
    for (let x = 3; x <= 14; x++) manager.paintAt({ x, y: 10, z: 0 });
    manager.endStroke();
    assert.deepEqual([...rocks().map(p => p.x)], [2, 5, 8, 11, 14], 'a row of rocks three cells apart (three quarters of four wide)');
    assert.deepEqual([...rocks()[0].size], [...next.size], 'the first rock is the one the ghost showed');
    assert.ok(new Set(rocks().map(p => p.size.join(','))).size > 1, 'and they are not all alike');
    assert.ok(rocks().every(p => p.cap === 'ground'), 'each wears the top in hand');
    assert.equal(manager.undoStack.length, 1, 'one stroke, one undo step');
    manager.setSize('rock', [3, 2, 3]);
    manager.beginStroke({ x: 2, y: 20, z: 0 }, undefined, { rectangle: true });
    manager.paintAt({ x: 9, y: 25, z: 0 }, { rectangle: true });
    const grid = rocks().filter(p => p.y >= 20);
    manager.paintAt({ x: 10, y: 25, z: 0 }, { rectangle: true });
    manager.endStroke();
    assert.equal(grid.length, 4 * 3, 'a filled rectangle: a rock every two cells across and along');
    const again = rocks().filter(p => p.y >= 20 && p.x <= 9);
    assert.deepEqual([...again.map(p => p.size.join(','))], [...grid.map(p => p.size.join(','))], 'dragged bigger, the rectangle keeps its rocks');
    manager.rockVary = false;
    assert.deepEqual([...manager.pieceFor({ x: 0, y: 0, z: 0 }).size], [3, 2, 3], 'Vary off lays the size in hand');
    // The hammer takes a rock struck anywhere on it, not only on the cell it stands on.
    context.Reactor3D = R;
    const before = rocks().length, anchor = rocks().find(p => p.x === 2 && p.y === 10);
    manager.setMode('erase');
    manager.beginStroke({ x: 1, y: 11, z: 0, height: 1 }); manager.endStroke();
    assert.equal(rocks().length, before - 1);
    assert.equal(rocks().some(p => p.id === anchor.id), false, 'the rock the cell belongs to');
});

test('out of order: Ctrl+Z mid-drag takes back the drag, a turn at the map edge slides, a struck rock goes before the floor under it', () => {
    const context = { console, window: {}, document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } } };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js'), context);
    const E = context.RRMapElevation;
    const map = { id: 3, width: 12, height: 12, reactor3d: { version: 1 } };
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    manager.setKind('wall');
    manager.beginStroke({ x: 0, y: 0, z: 0 }); manager.endStroke();
    // A row, Ctrl+Z halfway: the row goes, the wall before it stays, and the rest of the drag lays nothing.
    manager.beginStroke({ x: 2, y: 2, z: 0 }); manager.paintAt({ x: 3, y: 2, z: 0 });
    manager.undo();
    assert.equal(E.pieces(map).length, 1, 'the row so far is taken back, not the wall laid before it');
    assert.equal(manager.paintAt({ x: 4, y: 2, z: 0 }), false, 'the drag lays nothing more');
    manager.endStroke();
    assert.deepEqual([manager.undoStack.length, manager.redoStack.length], [1, 1]);
    manager.redo();
    assert.equal(E.pieces(map).length, 3, 'redo brings the row back');
    // The same for a Ctrl-rectangle (Z pressed with Ctrl still held).
    manager.setKind('floor');
    manager.beginStroke({ x: 6, y: 6, z: 0 }, undefined, { rectangle: true });
    manager.paintAt({ x: 9, y: 9, z: 0 }, { rectangle: true });
    manager.undo();
    manager.paintAt({ x: 10, y: 10, z: 0 }, { rectangle: true });
    manager.endStroke();
    assert.equal(E.pieces(map).length, 3, 'no rectangle laid after the undo');
    manager.undo();
    assert.equal(E.pieces(map).length, 1, 'the next undo takes the row, one step each');
    // A row along the bottom edge turned: it stands up inside the map, one wall a cell, not stacked on one.
    E.restorePieces(map, []);
    for (let x = 2; x <= 6; x++) E.setPiece(map, { kind: 'wall', x, y: 11, z: 0 });
    manager.mode = 'select'; manager.selectInBox(0, 11, 11, 11);
    manager.turnSelection();
    assert.equal(new Set(E.pieces(map).map(p => p.x + ',' + p.y)).size, 5, 'five cells');
    assert.ok(E.pieces(map).every(p => p.x === 2 && p.y >= 7 && p.y <= 11 && p.rot === 1));
    // A hand-built group turned in Move: a shape's shift in its cell turns with it.
    E.restorePieces(map, [{ id: 1, kind: 'floor', x: 1, y: 1, z: 0, group: 2 }, { id: 2, kind: 'floor', x: 2, y: 1, z: 0, group: 2 }, { id: 3, kind: 'box', x: 1, y: 1, z: 0, size: [1, 1, 1], offset: [0.25, 0], group: 2 }]);
    E.rotatePieceGroup(map, 2);
    const box = E.pieces(map).find(p => p.kind === 'box');
    assert.deepEqual([box.x, box.y, box.rot, box.angle, ...box.offset], [1, 1, 1, 0, 0, 0.25]);
    // The hammer strikes a rock's side over a floor cell: the rock goes, the floor stays.
    loadThree();
    context.Reactor3D = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    E.restorePieces(map, [{ id: 1, kind: 'floor', x: 4, y: 4, z: 0 }, { id: 2, kind: 'floor', x: 5, y: 4, z: 0 }, { id: 3, kind: 'rock', x: 5, y: 4, z: 0, size: [3, 3, 3], material: 'Rock' }]);
    manager.setMode('erase');
    assert.equal(manager.removeAt({ x: 4, y: 4, z: 1, height: 1.5 }), true);
    assert.deepEqual(E.pieces(map).map(p => p.kind), ['floor', 'floor']);
    // Ctrl+D lays a rock's copy clear of it, not a cell over inside it.
    E.restorePieces(map, [{ id: 1, kind: 'rock', x: 3, y: 3, z: 0, size: [3, 3, 3], material: 'Rock' }]);
    manager.mode = 'select'; manager.selected = 1; manager.selectedIds = [];
    assert.equal(manager.duplicateSelection(), true);
    const cells = E.pieces(map).map(p => context.Reactor3D.pieceFootprint(p).map(c => c[0]));
    assert.ok(Math.min(...cells[1]) > Math.max(...cells[0]), 'the copy starts east of the rock\'s last cell');
    // A selected piece taken off (a right-click with a slot in hand, or undone) lets go: the next piece laid takes its id, unselected.
    E.restorePieces(map, []);
    manager.setKind('wall');
    manager.beginStroke({ x: 1, y: 1, z: 0 }); manager.endStroke();
    manager.beginStroke({ x: 3, y: 1, z: 0 }); manager.endStroke();
    manager.mode = 'select'; manager.selectAt({ x: 3, y: 1, z: 0 });
    manager.setKind('wall');
    manager.removeAt({ x: 3, y: 1, z: 0 });
    manager.beginStroke({ x: 6, y: 6, z: 0 }); manager.endStroke();
    assert.equal(E.pieceAt(map, 6, 6, 0).id, 2, 'the id comes round again');
    assert.deepEqual([...manager.selectionIds()], [], 'and the new wall is not selected');
    manager.mode = 'select'; manager.selectAt({ x: 6, y: 6, z: 0 });
    manager.undo();
    assert.deepEqual([...manager.selectionIds()], [], 'undone, it lets go too');
    // A paste takes the slots it lands on, as laying there would: one wall on the cell, not two inside each other.
    manager.redo();
    manager.mode = 'select'; manager.selectAt({ x: 1, y: 1, z: 0 });
    manager.copySelection();
    manager.pasteAt({ x: 6, y: 6, z: 0 });
    assert.deepEqual([...E.pieces(map).filter(p => p.x === 6 && p.y === 6).map(p => p.kind)], ['wall'], 'the pasted wall replaced the one there');
    manager.undo();
    assert.equal(E.pieces(map).filter(p => p.x === 6 && p.y === 6).length, 1, 'and the undo brings the old one back');
    // The panel follows what an undo changes under the same selection, and a drag ends as one step on an undo.
    const bar = read('editor/src/BuildHotbar.js'), view = read('editor/src/MapEditor3D.js');
    assert.match(bar, /const shape = JSON\.stringify\(\[manager\.selected, manager\.selectedIds, manager\.selectedGroup,[^\n]*flight && \[flight\.steps, flight\.width, flight\.height\]\]\)/);
    assert.match(view, /if \(drag && \(drag\.gizmo \|\| drag\.pieceMove\)\) \{\s+this\.endPieceDrag\(drag\);/);
    // R, Delete, Ctrl+V or Ctrl+D while pieces are carried: the carry so far is a step of its own first.
    const builder = read('editor/src/PieceBuilderManager.js');
    for (const name of ['turnSelection\\(steps = 1\\)', 'removeSelection\\(\\)', 'pasteAt\\(target\\)', 'duplicateSelection\\(\\)']) assert.match(builder, new RegExp('    ' + name + ' \\{\\s+this\\._settleCarry\\(\\);'), name);
    assert.match(view, /if \(carryOn && drag\.pieceMove\) \{ record\.snapshot = null; record\.moved = false; record\.split = true; return changed; \}/);
    assert.match(view, /manager\._takeSlots\(this\.currentMap\(\), new Set\(carried\.map\(piece => piece\.id\)\)\)/, 'a carry set down takes its cells');
    assert.equal((view.match(/if \(!move\.snapshot\) move\.snapshot = manager\._snapshot\(this\.currentMap\(\)\);/g) || []).length, 2, 'the carry after a split starts its step on its next move');
    // Building keeps Ctrl+C/V/D in every slot (a wall in hand once copied and pasted the whole map), and a double-click keeps the camera.
    assert.match(read('editor/src/UIManager.js'), /const worldTool = window\.reactor\?\.modelPropsManager\?\.active \|\| window\.reactor\?\.pieceBuilderManager\?\.active \|\| window\.reactor\?\.buildHotbar\?\.visible;/);
    assert.match(view, /handleDoubleClick\(event\) \{[\s\S]{0,700}if \(this\.canEditPieces\(\) \|\| this\.canEditTerrain\(\) \|\| this\.canEditProps\(\)\) return;/);
    // A slider moved by its arrow keys, and the surface tint's popup, are undo steps too.
    assert.match(bar, /if \(!snapshot && \(placed \|\| s\.kind === 'many'\)\) snapshot = manager\._snapshot\(manager\.currentMap\(\)\);/);
    assert.match(bar, /RRColorPopup\.bind\(surfaceTint, hex => \{ setSurface\(\{ tint: hex \}, !recorded\); recorded = true; \}\);/);
    assert.match(view, /'move:' \+ manager\.selectedGroup \+ ':' \+ stamp\.size\.join\('x'\)/);
});

test('each fence face shows the whole assigned texture on posts and joined rails', () => {
    loadThree();
    const R = require('../../runtime/reactor_3d.js');
    const fence = { id: 1, kind: 'fence', x: 2, y: 2, z: 0, rot: 0, material: 'Wood' };
    const neighbors = [{ ...fence, id: 2, x: 3 }, { ...fence, id: 3, x: 1, y: 1 }];
    for (const pieces of [[fence], [fence, ...neighbors]]) {
        for (const indexed of [false, true]) {
            const uv = R.pieceGeometry([fence], mapWith(pieces), indexed).attributes.uv.array;
            const expected = indexed ? [0, 0, 1, 0, 1, 1, 0, 1] : [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
            assert.ok(uv.length > 0 && uv.length % expected.length === 0);
            for (let i = 0; i < uv.length; i += expected.length) {
                assert.deepEqual(Array.from(uv.subarray(i, i + expected.length)), expected);
            }
        }
    }
});
