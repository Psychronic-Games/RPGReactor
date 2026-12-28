'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
require('../../runtime/libs/three.js');
const Reactor3D = require('../../runtime/reactor_3d.js');
const THREE = global.THREE;
const batches = Reactor3D.DrawBatches;
// No clock in these tests: a merge is never put off because the machine was slow (BUILD_MS is milliseconds a refresh).
batches.BUILD_MS = Infinity;

function fixture(context) {
    const owner = { _scene: new THREE.Scene(), _foliageQueue: [] };
    const group = new THREE.Group(); owner._scene.add(group);
    const material = new THREE.MeshBasicMaterial();
    const template = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3);
    const sources = [];
    const prevRegion = batches.REGION_FOLIAGE;
    batches.REGION_FOLIAGE = 64;
    context.after(() => {
        batches.REGION_FOLIAGE = prevRegion;
        batches.release(owner, true);
        material.dispose();
        for (const mesh of sources) mesh.geometry.dispose();
    });
    const chunk = column => {
        const geometry = new THREE.InstancedBufferGeometry();
        geometry.setAttribute('position', template);
        geometry.setAttribute('aFolShape', new THREE.InstancedBufferAttribute(new Float32Array([1, 1, 1, 0.1, 1, 1, 1, 0.8]), 4));
        geometry.setAttribute('aFolBase', new THREE.InstancedBufferAttribute(new Float32Array([column, 0, 0, 1, column, 0, 1, 1]), 4));
        geometry.instanceCount = 2;
        const start = column * Reactor3D.FOLIAGE_CHUNK;
        geometry.boundingBox = new THREE.Box3(new THREE.Vector3(start, 0, 0), new THREE.Vector3(start + Reactor3D.FOLIAGE_CHUNK, 1, Reactor3D.FOLIAGE_CHUNK));
        const mesh = new THREE.Mesh(geometry, material);
        mesh.matrixAutoUpdate = false;
        mesh.userData.rrFoliageChunk = { count: 2, x0: start, x1: start + Reactor3D.FOLIAGE_CHUNK, z0: 0, z1: Reactor3D.FOLIAGE_CHUNK,
            y0: 0, y1: 1, layer: 0, key: column * 65536 };
        group.add(mesh);
        batches.add(owner, mesh, start, 0, { name: 'aFolShape', component: 3 });
        sources.push(mesh);
        return mesh;
    };
    return { owner, group, chunk, sources, merged: () => group.children.filter(mesh => mesh.userData.rrBatch) };
}

test('streamed chunks remain drawn and merge once when their region finishes, with identical arrays', context => {
    const setup = fixture(context);
    setup.owner._foliageQueue = [[0, 0], [1, 0], [2, 0], [3, 0]];
    while (setup.owner._foliageQueue.length) {
        const [column] = setup.owner._foliageQueue.shift();
        setup.chunk(column);
        batches.flush();
        if (setup.owner._foliageQueue.length) {
            assert.equal(setup.merged().length, 0);
            assert.ok(setup.sources.every(mesh => mesh.visible), 'no holes while waiting for the merge');
        }
    }
    assert.equal(setup.merged().length, 1);
    assert.equal(setup.owner._drawBatches.builds, 1);
    assert.ok(setup.sources.every(mesh => !mesh.visible));
    const expected = batches.mergeInstanced(setup.sources), actual = setup.merged()[0].geometry;
    for (const name of Object.keys(expected.attributes)) assert.deepEqual(actual.attributes[name].array, expected.attributes[name].array);
    assert.ok(actual.boundingBox.equals(expected.boundingBox));
    expected.dispose();
});

test('finished regions merge independently while another region still streams', context => {
    const setup = fixture(context);
    setup.owner._foliageQueue = [[2, 0], [3, 0]];
    setup.chunk(0); setup.chunk(1); setup.chunk(4); setup.chunk(5);
    batches.flush();
    assert.equal(setup.merged().length, 1);
    assert.equal(setup.merged()[0].userData.rrFoliageChunk.x0, 64);
    assert.ok(setup.sources.slice(0, 2).every(mesh => mesh.visible));
    setup.owner._foliageQueue = [];
    batches.flush();
    assert.equal(setup.merged().length, 2);
    assert.equal(setup.owner._drawBatches.builds, 2);
});

test('bush chunks also defer redundant merges, including the chunk with key zero', context => {
    const setup = fixture(context);
    context.after(() => { for (const mesh of setup.sources) Reactor3D.Shadows._static.delete(mesh); });
    setup.owner._foliageQueue = [[2, 0]];
    for (const column of [0, 1]) {
        const mesh = setup.chunk(column);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', mesh.geometry.attributes.position);
        geometry.setIndex([0, 1, 2]);
        geometry.boundingBox = mesh.geometry.boundingBox.clone();
        mesh.geometry.dispose(); mesh.geometry = geometry;
        delete mesh.userData.rrFoliageChunk;
        mesh.userData.rrBushChunk = column * 65536;
        Reactor3D.Shadows.markCaster(mesh, false);
    }
    batches.flush();
    assert.equal(setup.merged().length, 0);
    assert.ok(setup.sources.every(mesh => mesh.visible));
    assert.ok(setup.sources.every(mesh => Reactor3D.Shadows._static.has(mesh)));
    setup.owner._foliageQueue = [];
    batches.flush();
    assert.equal(setup.merged().length, 1);
    assert.equal(setup.owner._drawBatches.builds, 1);
    assert.ok(Reactor3D.Shadows._static.has(setup.merged()[0]));
    assert.ok(setup.sources.every(mesh => !Reactor3D.Shadows._static.has(mesh)));
});

test('context restoration while streaming keeps source chunks visible until a fresh final batch is ready', context => {
    const setup = fixture(context), listeners = {};
    const renderer = { domElement: { addEventListener(name, listener) { listeners[name] = listener; } } };
    setup.chunk(0); setup.chunk(1); batches.flush(renderer);
    const previous = setup.merged()[0];
    previous.geometry.attributes.aFolBase.onUploadCallback();
    assert.equal(previous.geometry.attributes.aFolBase.array, null);
    setup.owner._foliageQueue = [[3, 0]];
    setup.chunk(2); batches.flush(renderer);
    listeners.webglcontextrestored();
    batches.flush(renderer);
    assert.equal(setup.merged().length, 0);
    assert.ok(setup.sources.every(mesh => mesh.visible && mesh.geometry.attributes.aFolBase.array));
    setup.owner._foliageQueue = [];
    batches.flush(renderer);
    assert.equal(setup.merged().length, 1);
    assert.ok(setup.merged()[0].geometry.attributes.aFolBase.array);
    assert.equal(setup.merged()[0].geometry.instanceCount, 6);
});

test('editing an existing streamed region reveals its chunks, removes stale geometry, and resumes after an empty last job', context => {
    const setup = fixture(context);
    setup.chunk(0); setup.chunk(1); batches.flush();
    const previous = setup.merged()[0];
    setup.owner._foliageQueue = [[3, 0]];
    const changed = setup.sources[0];
    setup.group.remove(changed);
    setup.chunk(0); setup.chunk(2);
    batches.flush();
    assert.equal(previous.parent, null);
    assert.equal(setup.merged().length, 0);
    assert.ok(setup.group.children.every(mesh => mesh.visible));
    setup.owner._foliageQueue.shift();
    batches.flush();
    assert.equal(setup.merged().length, 1, 'queue progress is sufficient even when no new mesh was generated');
    assert.equal(setup.merged()[0].geometry.instanceCount, 6);
    assert.equal(changed.userData.rrBatchedIn, undefined);
});

test('waiting batches do not repeatedly rescan unchanged chunks, and can disable coalescing or cancel safely', context => {
    const setup = fixture(context);
    const coalesce = batches.COALESCE_STREAMING, leave = batches.leave;
    context.after(() => { batches.COALESCE_STREAMING = coalesce; batches.leave = leave; });
    setup.owner._foliageQueue = [[2, 0]];
    setup.chunk(0); setup.chunk(1); batches.flush();
    let scans = 0;
    const batch = [...setup.owner._drawBatches.batches.values()][0];
    const originalMembers = batch.members;
    batch.members = new Proxy(originalMembers, { get(target, key) { if (key === 'length') scans++; return Reflect.get(target, key); } });
    for (let frame = 0; frame < 10; frame++) batches.flush();
    assert.equal(scans, 0);
    batch.members = originalMembers;
    batches.COALESCE_STREAMING = false; batches.flush();
    assert.equal(setup.merged().length, 1);
    batches.COALESCE_STREAMING = true;
    setup.chunk(3); batches.flush();
    assert.equal(setup.merged().length, 0);
    setup.group.clear(); setup.owner._foliageQueue = [];
    batches.flush();
    assert.equal(setup.owner._drawBatches.batches.size, 0);
});

test('stepPieceIndex incrementally builds the same piece index as pieceIndex and caches it', () => {
    const pieces = [];
    for (let i = 0; i < 1500; i++) {
        pieces.push({ kind: 'block', x: i % 40, y: Math.floor(i / 40), z: 0, h: 1, material: 'stone' });
    }
    const mapA = { width: 40, height: 40, reactor3d: { pieces } };
    const mapB = { width: 40, height: 40, reactor3d: { pieces: pieces.map(p => ({ ...p })) } };
    let steps = 0;
    while (!Reactor3D.stepPieceIndex(mapA, 0.0001)) {
        steps++;
        assert.ok(steps < 200, 'stepPieceIndex must terminate');
    }
    assert.ok(steps >= 2, 'tiny budget slices indexing across multiple steps');
    assert.equal(Reactor3D._pieceIndexMemo.has(mapA.reactor3d.pieces), true);
    const inc = Reactor3D.pieceIndex(mapA);
    const full = Reactor3D.pieceIndex(mapB);
    assert.equal(inc.list.length, full.list.length);
    assert.equal(inc.cells.size, full.cells.size);
    assert.equal(inc.groups.size, full.groups.size);
});

test('DrawBatches coalesces piece chunks while _pieceQueue is active and merges once finished', context => {
    const setup = fixture(context);
    const mat = new THREE.MeshBasicMaterial();
    context.after(() => mat.dispose());
    const makePiece = (key) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
        g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
        g.setIndex([0, 1, 2]);
        const mesh = new THREE.Mesh(g, mat);
        mesh.matrixAutoUpdate = false;
        mesh.userData = { pieces: true, pieceChunk: key };
        setup.group.add(mesh);
        batches.add(setup.owner, mesh, key, 0);
        setup.sources.push(mesh);
        return mesh;
    };
    setup.owner._pieceQueue = { chunks: [[1, new Map()]], rocks: [] };
    makePiece(0); makePiece(1);
    batches.flush();
    assert.equal(setup.merged().length, 0, 'piece batches wait while _pieceQueue is streaming');
    setup.owner._pieceQueue = null;
    batches.flush();
    assert.equal(setup.merged().length, 1, 'piece batches merge once _pieceQueue completes');
});

test('addWater(..., true) and layQueuedWater stage water regions incrementally', () => {
    const laid = [];
    const scene = Object.create(Reactor3D.MapScene.prototype);
    scene._scene = {};
    scene.addWaterRegion = (region) => laid.push(region.id);
    const map = { width: 10, height: 10, reactor3d: { water: [
        { id: 'w1', x0: 0, y0: 0, x1: 2, y1: 2, level: 0, material: 'water' },
        { id: 'w2', x0: 4, y0: 4, x1: 6, y1: 6, level: 0, material: 'water' }
    ] } };
    scene.addWater(map, null, true);
    assert.equal(laid.length, 0, 'deferred addWater queues regions without laying immediately');
    assert.equal(scene.layQueuedWater(0), false, 'first slice lays one region and yields');
    assert.equal(laid.length, 1);
    assert.equal(scene.layQueuedWater(0), true, 'second slice finishes the queue');
    assert.equal(laid.length, 2);
    assert.equal(scene._waterQueue, null);
});
