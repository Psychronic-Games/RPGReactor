/**
 * The 3D map used to reach PIXI by copy: every pass rendered to three's own
 * canvas, drawn onto a 2D canvas, and uploaded as a full-screen texture, up
 * to three times a frame. On a shared context three renders into targets
 * on PIXI's own GL context and PIXI samples them directly. These pin the
 * pieces that make that safe: the availability check and kill switch, the
 * texture adoption (PIXI never uploads to or deletes what it did not
 * create), and the sprite side never copying a shared pass.
 */
const { source3D } = require('./helpers/runtime-3d-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
const r3d = source3D();
const sprites = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_sprites.js'), 'utf8');

function withGlobals(values, fn) {
    const saved = {};
    for (const key of Object.keys(values)) { saved[key] = global[key]; global[key] = values[key]; }
    try { return fn(); } finally {
        for (const key of Object.keys(values)) {
            if (saved[key] === undefined) delete global[key]; else global[key] = saved[key];
        }
    }
}

const fakePixi = () => ({ TextureSource: class {}, Texture: class {}, groupD8: { MIRROR_VERTICAL: 8 } });
const fakeGraphics = (webGLVersion = 2) => ({ _app: { renderer: { gl: {}, context: { webGLVersion }, resetState() {}, texture: {} } } });
const fakeThree = () => ({ WebGLRenderTarget: class {} });

test('the shared context is used only when PIXI 8 has a WebGL2 context, and the kill switch wins', () => {
    const previous = Reactor3D.useSharedContext;
    try {
        Reactor3D.useSharedContext = true;
        assert.equal(withGlobals({ PIXI: fakePixi(), Graphics: fakeGraphics(), THREE: fakeThree() }, () => Reactor3D.sharedContextAvailable()), true);
        assert.equal(withGlobals({ PIXI: fakePixi(), Graphics: fakeGraphics(1), THREE: fakeThree() }, () => Reactor3D.sharedContextAvailable()), false, 'WebGL1 keeps the canvas path');
        assert.equal(withGlobals({ PIXI: { Texture: class {} }, Graphics: fakeGraphics(), THREE: fakeThree() }, () => Reactor3D.sharedContextAvailable()), false, 'PIXI 5-7 keeps the canvas path');
        assert.equal(withGlobals({ PIXI: fakePixi(), Graphics: {}, THREE: fakeThree() }, () => Reactor3D.sharedContextAvailable()), false, 'no renderer yet');
        assert.equal(withGlobals({ PIXI: fakePixi(), Graphics: fakeGraphics(), THREE: fakeThree(), location: { search: '?r3dcopy' } }, () => Reactor3D.sharedContextAvailable()), false, '?r3dcopy restores the copy path');
        Reactor3D.useSharedContext = false;
        assert.equal(withGlobals({ PIXI: fakePixi(), Graphics: fakeGraphics(), THREE: fakeThree() }, () => Reactor3D.sharedContextAvailable()), false, 'useSharedContext = false restores the copy path');
    } finally {
        Reactor3D.useSharedContext = previous;
    }
});

test('an adopted GL texture is bound by PIXI but never uploaded to or deleted by it', () => {
    const calls = { deleteTexture: 0, texImage2D: 0, texSubImage2D: 0 };
    const gl = { TEXTURE_2D: 0x0de1, UNSIGNED_BYTE: 0x1401, RGBA: 0x1908, RGBA8: 0x8058,
        deleteTexture() { calls.deleteTexture++; }, texImage2D() { calls.texImage2D++; }, texSubImage2D() { calls.texSubImage2D++; } };
    const renderer = { gl, uid: 7 };
    const handle = { id: 'three-rt-texture' };
    const source = { _gpuData: {}, pixelWidth: 1280, pixelHeight: 720, uploadMethodId: 'unknown', update() { throw new Error('would upload'); } };
    withGlobals({ PIXI: {} }, () => {
        const glTexture = Reactor3D.adoptGlTexture(renderer, source, handle);
        assert.equal(source._gpuData[7], glTexture, 'the GPU record PIXI looks up first is seeded');
        assert.equal(glTexture.texture, handle);
        assert.equal(glTexture.target, gl.TEXTURE_2D);
        assert.deepEqual([glTexture.width, glTexture.height], [1280, 720], 'sized, so nothing thinks it needs allocating');
        assert.doesNotThrow(() => source.update(), 'update() is disarmed: there is nothing to send');
        assert.equal(source.uploadMethodId, 'external', 'no upload method matches it');
        glTexture.destroy();
        assert.deepEqual(calls, { deleteTexture: 0, texImage2D: 0, texSubImage2D: 0 });
    });
});

test('three renders into targets that hold the same bytes the canvas did, and both sides reset the context', () => {
    const body = r3d.slice(r3d.indexOf('Reactor3D.Viewport.prototype.createTarget = function'), r3d.indexOf('Reactor3D.Viewport.prototype.passTexture'));
    assert.match(body, /colorSpace: THREE\.SRGBColorSpace/);
    assert.match(body, /target\.isXRRenderTarget = true;\s*target\.texture\.internalFormat = "RGBA8";/, 'sRGB encoded in the shader into plain RGBA8, like the canvas, for the texture and the multisample buffer alike');
    assert.match(body, /samples,/);
    assert.match(body, /this\._renderer\.initRenderTarget\(target\)/, 'allocated up front so the GL handle exists to adopt');
    const render = r3d.slice(r3d.indexOf('Reactor3D.Viewport.prototype.renderInto = function'), r3d.indexOf('Reactor3D.Viewport.prototype.createTarget'));
    const calls = [], target = { addEventListener() {} }, original = Reactor3D.renderScene;
    const viewport = { _shared: false, _renderer: {
        resetState() { calls.push('reset three'); }, setRenderTarget(value) { calls.push(value === target ? 'target' : 'canvas'); }
    }, _resetPixi() { calls.push('reset pixi'); } };
    try {
        for (const failure of [false, true]) {
            calls.length = 0;
            Reactor3D.renderScene = () => { calls.push('draw'); if (failure) throw Error('draw interrupted'); };
            const render = () => Reactor3D.Viewport.prototype.renderInto.call(viewport, target, {}, {});
            if (failure) assert.throws(render, /draw interrupted/); else render();
            assert.deepEqual(calls, ['reset three', 'target', 'draw', 'canvas', 'reset pixi']);
        }
    } finally { Reactor3D.renderScene = original; }
    assert.match(r3d, /Reactor3D\.Viewport\.prototype\.render = function\(slot, scene = this\._scene, camera = this\._camera\) \{[\s\S]*?this\.renderInto\(this\._target\(slot \|\| "below"\), scene, camera\);/);
    const pass = r3d.slice(r3d.indexOf('Reactor3D.Viewport.prototype.passTexture'), r3d.indexOf('Reactor3D.adoptGlTexture = function'));
    assert.match(pass, /rotate: PIXI\.groupD8\.MIRROR_VERTICAL/, 'a framebuffer\'s first row is its bottom');
    assert.match(pass, /alphaMode: "premultiplied-alpha"/);
    const dispose = r3d.slice(r3d.indexOf('Reactor3D.Viewport.prototype._disposeTargets'), r3d.indexOf('Reactor3D.Viewport.prototype._target = function'));
    assert.match(dispose, /delete entry\.source\._gpuData\[pixi\.uid\];[\s\S]*?entry\.texture\.destroy\(true\)/, 'the GPU record is dropped before PIXI destroys the source');
});

test('a shared pass is never copied, uploaded, or destroyed by the spriteset', () => {
    const create = sprites.slice(sprites.indexOf('Spriteset_Map.prototype.createReactor3DSprite'), sprites.indexOf('Spriteset_Map.prototype.destroyReactor3DSprite'));
    assert.match(create, /if \(shared\) \{\s*\/\/[^\n]*\n\s*const sprite = viewport\.passSprite \? viewport\.passSprite\(slot\) : new PIXI\.Sprite\(viewport\.passTexture\(slot\)\);/);
    assert.match(create, /return \{ sprite, texture, shared: true, generation: viewport\.generation\(\) \};/);
    assert.match(sprites, /if \(!pass \|\| pass\.shared \|\| pass\.directWebGPU\) return;\s*\/\/ Copied off the three canvas/);
    assert.match(sprites, /if \(!pass\.shared\) pass\.texture\.destroy\(false\);/);
    assert.match(sprites, /this\._reactor3dBelow\.generation !== state\.viewport\.generation\(\)\) \{\s*this\.createReactor3DSprite\(state\.viewport, state\.scene\);/, 'a resize rebuilds the sprites off the new targets');
    for (const slot of ['below', 'above', 'lights']) {
        assert.ok(new RegExp(`renderPass\\(state\\.scene,\\s*[^;]*"${slot}"\\)`).test(sprites), `the ${slot} pass names its target`);
    }
});

test('battlers render into an adopted target on the shared context and release it with the sprite', () => {
    const paint = r3d.slice(r3d.indexOf('Reactor3D.paintBattlerFrame = function'), r3d.indexOf('Reactor3D.releaseBattlerState = function'));
    assert.match(paint, /if \(this\.sharedContextAvailable\(\)\) \{\s*const viewport = this\.acquireViewport\(\);\s*if \(viewport && viewport\.isShared\(\) && this\._paintBattlerShared\(viewport, state, sprite\)\) return;/);
    assert.match(paint, /context\.drawImage\(renderer\.domElement/, 'the copy path survives as the fallback');
    assert.match(paint, /state\.target = viewport\.createTarget\(pixels, pixels, scale, state\.flat \? \{ samples: 4 \} : undefined\);/);
    assert.match(paint, /this\.adoptGlTexture\(viewport\.pixi\(\), source, handle\);/);
    assert.match(paint, /texture\.rotate = PIXI\.groupD8\.MIRROR_VERTICAL;/);
    assert.match(paint, /viewport\.renderInto\(state\.target, state\.scene, state\.camera\);/);
    // Both per-frame sites go through it; no other per-frame drawImage remains.
    const after = r3d.slice(r3d.indexOf('Reactor3D.updateEnemyModelSprite = function'));
    assert.equal((after.match(/this\.paintBattlerFrame\(state, (sprite|main)\);/g) || []).length, 2);
    assert.equal((after.match(/context\.drawImage\(renderer\.domElement/g) || []).length, 1, 'only the one-off face paint still copies');
    assert.match(r3d, /this\.releaseBattlerState\(state\);\s*sprite\._reactorBattler = state = null;/, 'an id change releases the target');
    assert.match(sprites, /Sprite_Battler\.prototype\.destroy = function\(\) \{[\s\S]*?Reactor3D\.releaseBattlerState\(this\._reactorBattler\);[\s\S]*?Reactor3D\.releaseBattlerState\(this\._mainSprite\._reactorBattler\);/);
    assert.ok(sprites.lastIndexOf('Sprite_Battler.prototype.destroy = function') > sprites.lastIndexOf('Sprite_Enemy.prototype = '), 'the wrapper follows the prototype replacement');
});

test('adopting a source PIXI already uploaded frees the texture PIXI made', () => {
    const deleted = [];
    const gl = { TEXTURE_2D: 1, UNSIGNED_BYTE: 2, RGBA: 3, RGBA8: 4, deleteTexture(t) { deleted.push(t); } };
    const renderer = { gl, uid: 3 };
    const pixiMade = { id: 'pixi' };
    const source = { _gpuData: { 3: { texture: pixiMade } }, pixelWidth: 96, pixelHeight: 96, update() {} };
    withGlobals({ PIXI: {} }, () => {
        const handle = { id: 'three' };
        Reactor3D.adoptGlTexture(renderer, source, handle);
        assert.deepEqual(deleted, [pixiMade]);
        assert.equal(source.alphaMode, 'premultiplied-alpha');
        Reactor3D.adoptGlTexture(renderer, source, handle);
        assert.deepEqual(deleted, [pixiMade], 'adopting again never deletes three\'s texture');
    });
});

test('the passes render at an adaptive scale: drop fast when the game cannot hold its refresh, climb back slowly', () => {
    const step = (ema, current, ceiling = 1, floor = 0.5) => Reactor3D.adaptScale({ ema }, current, ceiling, floor);
    assert.equal(step(16.7, 1), 1, 'holding 60 stays put');
    assert.equal(step(7, 1), 1, 'a 144 Hz display running 144 stays put');
    assert.equal(step(25, 1), 0.75, 'a 40 fps average drops a quarter');
    assert.equal(step(25, 0.75), 0.5);
    assert.equal(step(25, 0.5), 0.5, 'never below the floor');
    assert.equal(step(17, 0.5), 0.75, 'comfortable again: one step back up');
    assert.equal(step(20, 0.5), 0.5, '50 fps is neither slow enough to drop nor calm enough to climb');
    assert.equal(step(17, 1), 1, 'never above the ceiling');
    assert.equal(step(17, 0.75, 0.75), 0.75, 'a lower ceiling holds');
    assert.equal(step(0, 1), 1, 'no data, no change');
    assert.equal(Reactor3D.renderTargetSamples, 0, 'no multisampling by default: it smooths every model edge, and enlarged it reads as blur');
    assert.equal(Reactor3D.samplesForScale(1), 0);
    Reactor3D.renderTargetSamples = 4;
    try {
        assert.equal(Reactor3D.samplesForScale(1), 4, 'a project that asks for it gets the full count at full scale');
        assert.equal(Reactor3D.samplesForScale(0.75), 2);
        assert.equal(Reactor3D.samplesForScale(0.5), 0);
    } finally {
        Reactor3D.renderTargetSamples = 0;
    }
    const viewport = r3d.slice(r3d.indexOf('Reactor3D.Viewport.prototype._trackFrame'), r3d.indexOf('Reactor3D.Viewport.prototype._disposeTargets'));
    assert.match(viewport, /if \(next < this\._scale \|\| \(next > this\._scale && stats\.since >= 300\)\)/, 'climbing back needs five calm seconds');
    assert.match(r3d, /Reactor3D\.Viewport\.prototype\.render = function\(slot, scene = this\._scene, camera = this\._camera\) \{[\s\S]*?this\._trackFrame\(\);[\s\S]*?bias\.uniform\.value = bias\.forScale\(this\._scale\);\s*try \{\s*return this\.upscaled\(\)\s*\? this\._renderUpscaled\(slot \|\| "below", scene, camera\)\s*: this\.renderInto[\s\S]*?finally \{ bias\.uniform\.value = 0; \}/);
    assert.match(r3d, /const pixels = Math\.max\(16, Math\.round\(state\.size \* scale\)\);[\s\S]*?state\.target = viewport\.createTarget\(pixels, pixels, scale, state\.flat \? \{ samples: 4 \} : undefined\);/, 'battler targets follow the scale');
    const warm = r3d.slice(r3d.indexOf('Reactor3D.warmLoadedTemplates = function'), r3d.indexOf('Templates live outside any scene'));
    assert.ok(warm.indexOf('if (!pending.length) return;') < warm.indexOf('new THREE.Scene()'), 'the per-frame warm scan allocates nothing on the steady state');
});

// A renderer that outlives battles and map scenes frees nothing on its own:
// what a model copy made for itself must be let go of by whoever drops it.
function fakeNode(extra) {
    const node = Object.assign({ children: [], userData: {} }, extra);
    node.traverse = fn => { fn(node); for (const child of node.children) child.traverse(fn); };
    return node;
}
function fakeGeometry(attributes, index) {
    return { attributes, index, disposedWith: null, dispose() { this.disposedWith = { attributes: Object.keys(this.attributes), index: this.index }; } };
}
function fakeSkeleton() { return { disposed: false, dispose() { this.disposed = true; } }; }

function modelCopy() {
    const position = { name: 'position' }, normal = { name: 'normal' }, shared = { name: 'index' };
    const whole = fakeGeometry({ position, normal }, shared);
    const templateSkeleton = fakeSkeleton();
    const template = fakeNode({ children: [fakeNode({ geometry: whole, skeleton: templateSkeleton })] });
    const ownIndex = { name: 'own index' };
    const carved = fakeGeometry({ position, normal }, ownIndex);
    const copySkeleton = fakeSkeleton();
    const copy = fakeNode({ children: [fakeNode({ geometry: whole, skeleton: copySkeleton }), fakeNode({ geometry: carved })] });
    return { template, copy, whole, carved, ownIndex, templateSkeleton, copySkeleton };
}

test('a dropped model copy frees its carved parts\' own index and its bone textures, never the template\'s buffers', () => {
    const m = modelCopy();
    Reactor3D.releaseModelInstance(m.copy, m.template);
    assert.equal(m.whole.disposedWith, null, 'the template geometry every copy draws stays');
    assert.deepEqual(m.carved.disposedWith, { attributes: [], index: m.ownIndex }, 'the carved part goes without taking the shared vertex buffers');
    assert.equal(m.copySkeleton.disposed, true);
    assert.equal(m.templateSkeleton.disposed, false);
    const unknown = modelCopy();
    Reactor3D.releaseModelInstance(unknown.copy, null);
    assert.equal(unknown.carved.disposedWith, null, 'without its template nothing can be told apart, so nothing goes');
});

test('a battler state takes its model copy with it, except while its target is only being resized', () => {
    const m = modelCopy();
    const target = { disposed: 0, dispose() { this.disposed++; } };
    const state = { object: m.copy, template: m.template, target };
    Reactor3D.releaseBattlerState(state, true);
    assert.equal(target.disposed, 1);
    assert.equal(m.carved.disposedWith, null, 'a resize keeps the model it redraws');
    state.target = target;
    Reactor3D.releaseBattlerState(state);
    assert.ok(m.carved.disposedWith, 'let go for good: its parts go');
    assert.equal(m.copySkeleton.disposed, true);
    const models = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_models.js'), 'utf8');
    assert.equal((models.match(/state\.object = object;\n\s+state\.template = template;/g) || []).length, 3, 'every battler and model sprite keeps its template');
    assert.match(models, /this\.releaseBattlerState\(state, true\);\n\s+const previous = state\.bitmap;/);
});

test('map scenes and battle rooms release their model copies, and a rebuilt map its water sheets', () => {
    const m = modelCopy();
    Reactor3D._glbCache['Test/Model.glb:Model'] = { template: m.template };
    try {
        const holder = { spec: 'Test/Model.glb:Model', object: m.copy };
        const scene = { _modelInstances: new Map([['e1', holder]]), _meshes: [], _materials: [], _textures: [], _pools: {},
            _clearCharacterBillboards() {} };
        const water = { parent: null, geometry: fakeGeometry({}, null) };
        scene._waterMeshes = [water];
        Reactor3D.MapScene.prototype.clear.call(scene);
        assert.ok(m.carved.disposedWith, 'a map scene\'s character copies');
        assert.ok(water.geometry.disposedWith, 'the water sheet geometry is not in _meshes');
        assert.deepEqual(scene._waterMeshes, []);
    } finally {
        delete Reactor3D._glbCache['Test/Model.glb:Model'];
    }
    const room = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_battle_room.js'), 'utf8');
    assert.match(room, /const object = (?:shareKey \? R\.cloneModelTemplate\(template, \{ shareKey \}\) : )?R\.cloneModelTemplate\(template\);\n\s+record\.template = template;/);
    assert.match(room, /if\(r\.object&&r\.template\)root\.Reactor3D\.releaseModelInstance\?\.\(r\.object,r\.template\);/);
});

test('an empty pass says so, and its full-screen sprite is not composited', () => {
    const R = require('../../runtime/reactor_3d.js');
    const E = R.EmptyPass, target = { addEventListener() {} };
    const renderer = { autoClear: true, autoClearColor: true, autoClearDepth: true, autoClearStencil: true, getClearAlpha: () => 0 };
    const viewport = { _renderer: renderer, _shared: true };
    const savedWork = E.hasWork; let draws = 0;
    try {
        E.hasWork = () => false;
        assert.equal(E.render(viewport, target, {}, {}, () => draws++), true, 'cleared once, empty');
        assert.equal(E.render(viewport, target, {}, {}, () => draws++), true, 'still empty, not drawn again');
        assert.equal(draws, 1);
        E.hasWork = () => true;
        assert.equal(E.render(viewport, target, {}, {}, () => draws++), false, 'something to draw');
    } finally { E.hasWork = savedWork; }
    const sprites = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'runtime', 'reactor_sprites.js'), 'utf8');
    assert.match(sprites, /const aboveEmpty = state\.viewport\.renderPass\([\s\S]{0,400}sprite\.renderable = !aboveEmpty;/);
});
