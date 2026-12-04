const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..', '..');
const runtime = require(path.join(root, 'runtime', 'reactor_media_surfaces.js'));
const MediaSurfaceEditor = require(path.join(
    root, 'editor', 'src', 'event', 'commands', 'MediaSurfaceEditor.js'));

// A map with a spriteset, as in a running Scene_Map, and a manager of its own.
function withMap(mapId, run) {
    const previousMap = global.$gameMap;
    const map = { _mapId: mapId, mapId() { return this._mapId; } };
    global.$gameMap = map;
    const manager = new runtime.MediaSurfaceManager();
    const spriteset = {};
    manager._spriteset = spriteset;
    try {
        run({ map, manager, spriteset, saved: () => JSON.parse(JSON.stringify(map[runtime.STORE_KEY])).surfaces });
    } finally {
        global.$gameMap = previousMap;
    }
}

// Stands in for the sprite, mesh and video element of one surface.
function fakeOwner(manager, descriptor, video) {
    const owner = {
        generation: descriptor.generation, descriptor, video: video || null, cleaned: false, isImage: false,
        reasons: [], updates: 0,
        needsRecreate() { return false; },
        captureCurrentTime() {},
        update() { this.updates++; },
        cleanup(reason) { this.cleaned = true; this.reasons.push(reason); }
    };
    manager._owners.set(descriptor.id, owner);
    return owner;
}

const interpreterStub = () => ({ _waitMode: '', setWaitMode(mode) { this._waitMode = mode; } });

test('a video with Loop off is removed when it ends, as Stop would remove it', () => {
    withMap(5, ({ manager, saved }) => {
        const interpreter = interpreterStub();
        const once = manager.show({ id: 1, file: 'once.webm', loop: false, wait: true }, interpreter);
        const owner = fakeOwner(manager, once);
        assert.equal(interpreter._waitMode, runtime.WAIT_MODE);
        assert.equal(manager.isWaiting(interpreter), true);

        manager.ended(once.id, once.generation);

        assert.equal(manager.descriptor(1), null, 'gone from the live records');
        assert.equal(saved()['1'], undefined, 'and from what a save would hold');
        assert.equal(manager._owners.has(1), false);
        assert.deepEqual(owner.reasons, ['stop'], 'cleaned up on the Stop path');
        assert.equal(interpreter._waitMode, '', 'the waiting event goes on');
        assert.equal(interpreter._reactorVideoSurfaceWait, null);
        assert.equal(manager.isWaiting(interpreter), false);
        assert.equal(manager._waiters.size, 0);

        // Later commands for the id that is gone do nothing.
        assert.doesNotThrow(() => assert.equal(manager.transform({ id: 1, x: 4 }, null), null));
        assert.doesNotThrow(() => assert.equal(manager.stop({ id: 1 }), false));
        assert.doesNotThrow(() => manager.ended(once.id, once.generation));
        // The id is free for a new surface.
        assert.ok(manager.show({ id: 1, file: 'again.webm', loop: false }, null));
    });
});

test('a looping video and a picture stay', () => {
    withMap(6, ({ manager, spriteset, saved }) => {
        const loop = manager.show({ id: 2, file: 'loop.webm', loop: true }, null);
        const picture = manager.show({ id: 3, file: 'poster.png', loop: false }, null);
        assert.equal(runtime.isImageFile(picture.file), true);
        const loopOwner = fakeOwner(manager, loop, { ended: true });
        const pictureOwner = fakeOwner(manager, picture);
        pictureOwner.isImage = true;

        manager.ended(loop.id, loop.generation);
        manager.updateSpriteset(spriteset);
        manager.updateSpriteset(spriteset, true);

        assert.deepEqual(Object.keys(saved()).sort(), ['2', '3']);
        assert.equal(manager._owners.get(2), loopOwner);
        assert.equal(manager._owners.get(3), pictureOwner);
        assert.deepEqual(loopOwner.reasons, []);
        assert.deepEqual(pictureOwner.reasons, []);
        assert.ok(loopOwner.updates > 0 && pictureOwner.updates > 0, 'both are still placed each frame');
    });
});

test('the frame walk removes ended surfaces without losing its place', () => {
    withMap(7, ({ map, manager, spriteset, saved }) => {
        const a = manager.show({ id: 1, file: 'a.webm', loop: false }, null);
        const b = manager.show({ id: 2, file: 'b.webm', loop: false }, null);
        const c = manager.show({ id: 3, file: 'c.webm', loop: false }, null);
        const d = manager.show({ id: 4, file: 'd.webm', loop: true }, null);
        // 1: its element is over though no event came. 2: marked ended in an old save. 3 and 4 play on.
        const ownerA = fakeOwner(manager, a, { ended: true });
        map[runtime.STORE_KEY].surfaces['2'] = { ...b, ended: true };
        const ownerC = fakeOwner(manager, c, { ended: false });
        const ownerD = fakeOwner(manager, d, { ended: false });

        assert.doesNotThrow(() => manager.updateSpriteset(spriteset));

        assert.deepEqual(Object.keys(saved()).sort(), ['3', '4']);
        assert.deepEqual(ownerA.reasons, ['stop']);
        assert.deepEqual([...manager._owners.keys()].sort(), [3, 4]);
        assert.equal(ownerC.updates, 1, 'the surfaces after a removed one are still visited');
        assert.equal(ownerD.updates, 1);
    });
});

test('a video that ends while culled is removed too: the end does not depend on being drawn', () => {
    withMap(8, ({ manager, saved }) => {
        const far = manager.show({ id: 9, file: 'far.webm', loop: false, cullingDistance: 1 }, null);
        const owner = fakeOwner(manager, far);
        owner.pixiContainer = { visible: false };
        // The element's own event calls this; no frame update is needed in between.
        manager.ended(far.id, far.generation);
        assert.equal(saved()['9'], undefined);
        assert.deepEqual(owner.reasons, ['stop']);
    });
});

test('an end reported for a surface since replaced leaves the new one alone', () => {
    withMap(9, ({ manager }) => {
        const first = manager.show({ id: 1, file: 'first.webm', loop: false }, null);
        const second = manager.show({ id: 1, file: 'second.webm', loop: false }, null);
        manager.ended(first.id, first.generation);
        assert.equal(manager.descriptor(1), second);
    });
});

test('the Culling Distance hint names the unit of the map being edited', () => {
    const hintFor = (map, target) => {
        const editor = Object.create(MediaSurfaceEditor.prototype);
        editor.context = { currentMap: map };
        editor.data = { target };
        editor.fields = {};
        editor.cullingHint = { textContent: '' };
        editor._syncTargetFields();
        return editor.cullingHint.textContent;
    };
    const tiles = 'In tiles from the camera.', pixels = 'In pixels past the screen edge.';
    assert.equal(hintFor({ note: '<3D>' }, 'map'), tiles);
    assert.equal(hintFor({ note: '<3D>' }, 'thisEvent'), tiles);
    assert.equal(hintFor({ note: '' }, 'map'), pixels);
    assert.equal(hintFor({ note: '' }, 'player'), pixels);
    assert.equal(hintFor({ note: '<3D>', reactor3d: { mode: '2d' } }, 'map'), pixels, 'a 3D map shown flat is drawn in pixels');

    // The runtime reads the same number the way the hint says.
    const source = require('node:fs').readFileSync(path.join(root, 'runtime', 'reactor_media_surfaces.js'), 'utf8');
    assert.match(source, /minX > graphics\.width \+ margin/);
    assert.match(source, /Math\.hypot\(dx, dy, dz\) <= descriptor\.cullDistance \+ radius/);
});
