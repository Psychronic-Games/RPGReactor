'use strict';
// Runtime 20261228.3: flat battlers in a battle room, and a 3D canvas under a plugin's own centring.
//   the next motion cell     goes to the graphics card at once: queued, the battler sat out a draw and blinked
//   a picture of another size gets a new texture there
//   the 3D canvas            keeps the game's size on the screen whatever size it is drawn at
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');

/** Reactor3D's warm-up with a renderer that keeps what it was sent, as three does. */
function warmUp() {
    global.self = global; global.window = global;
    require(path.resolve(repoRoot, 'runtime/libs/three.js'));
    const R = require('../../runtime/reactor_3d.js');
    const kept = new Map(), sent = [];
    const renderer = {
        properties: { get(key) { if (!kept.has(key)) kept.set(key, {}); return kept.get(key); } },
        initTexture(texture) { const props = this.properties.get(texture); props.__webglInit = true; props.__version = texture.version; sent.push(texture); }
    };
    const W = Object.create(R.ShaderWarmup), asked = [];
    W._picsFrame = 0;
    W.request = (r, texture) => asked.push(texture);
    return { R, W, renderer, sent, asked, props: texture => renderer.properties.get(texture) };
}
const drawnCanvas = () => ({ width: 64, height: 64, getContext() { return {}; } });

test('a flat battler\'s next motion cell is sent at once: it does not sit out a draw', () => {
    const { W, renderer, sent, asked } = warmUp();
    const texture = new THREE.CanvasTexture(drawnCanvas()), material = new THREE.MeshBasicMaterial({ map: texture });
    texture.userData.rrLive = true;
    assert.equal(W.picturesReady(renderer, material), true, 'its first picture');
    for (let cell = 0; cell < 3; cell++) { texture.needsUpdate = true; assert.equal(W.picturesReady(renderer, material), true, 'cell ' + cell); }
    assert.equal(sent.length, 4);
    assert.equal(W.picturesReady(renderer, material), true);
    assert.equal(sent.length, 4, 'nothing sent for the same picture');
    assert.equal(asked.length, 0);
});

test('a canvas shown already is sent at once when drawn on; a new one, and a file\'s picture, still wait their turn', () => {
    const { W, renderer, asked, props } = warmUp();
    const canvas = new THREE.CanvasTexture(drawnCanvas()), file = new THREE.Texture({ tagName: 'IMG', complete: true, width: 64, height: 64 });
    file.needsUpdate = true;
    assert.equal(W.picturesReady(renderer, new THREE.MeshBasicMaterial({ map: canvas })), false);
    assert.equal(W.picturesReady(renderer, new THREE.MeshBasicMaterial({ map: file })), false);
    assert.deepEqual(asked, [canvas, file]);
    Object.assign(props(canvas), { __webglInit: true, __version: canvas.version });
    canvas.needsUpdate = true;
    assert.equal(W.picturesReady(renderer, new THREE.MeshBasicMaterial({ map: canvas })), true);
});

test('a battler that changes to a picture of another size gets a new texture on the graphics card', () => {
    warmUp();
    const View = require('../../runtime/reactor_battle_room.js'), before = global.document;
    global.document = { createElement: () => Object.assign(drawnCanvas(), { getContext: () => ({ clearRect() {}, drawImage() {} }) }) };
    try {
        const view = new View({}, {}, {}, {});
        Object.assign(view, { scene: { add() {} }, camera: { quaternion: new THREE.Quaternion() }, ensureShadow() {}, place() {} });
        const show = (width, height) => view.billboard('enemy:0', {}, { x: 0, y: 0, width, height }, { x: 1, y: 1 }, 2);
        show(388, 268);
        const { texture } = view.billboards.get('enemy:0'); let released = 0;
        texture.addEventListener('dispose', () => released++);
        assert.equal(texture.userData.rrLive, true);
        show(388, 268);
        assert.equal(released, 0, 'the same size keeps it');
        show(121, 124);
        assert.equal(released, 1);
    } finally { global.document = before; }
});

test('the 3D canvas keeps the game\'s size on the screen when a plugin sizes elements from their backing store', () => {
    const { R } = warmUp(), before = global.Graphics;
    const canvas = { width: 384, height: 240, _rrLogicalWidth: 1280, _rrLogicalHeight: 800, style: {} };
    try {
        for (const scale of [1, 1.35]) {
            // VisuMZ_0_CoreEngine's own.
            global.Graphics = { _realScale: scale, _centerElement(element) { element.style.width = element.width * scale + 'px'; element.style.height = element.height * scale + 'px'; } };
            R.centerCanvas(canvas);
            assert.equal(canvas.style.width, 1280 * scale + 'px');
            assert.equal(canvas.style.height, 800 * scale + 'px');
        }
        const plain = { width: 800, height: 600, style: {} };
        R.centerCanvas(plain);
        assert.equal(plain.style.width, 800 * 1.35 + 'px', 'a canvas without a size of its own is left as it was centred');
    } finally { global.Graphics = before; }
    for (const file of ['reactor_3d.js', 'reactor_3d_webgpu.js']) {
        const source = fs.readFileSync(path.join(repoRoot, 'runtime', file), 'utf8').replace(/Reactor3D\.centerCanvas = function[\s\S]*?\n};/, '');
        assert.doesNotMatch(source, /Graphics\._centerElement\(/, file + ' centres its canvas through Reactor3D.centerCanvas');
    }
});
