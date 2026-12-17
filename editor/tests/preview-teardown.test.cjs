'use strict';
// What an editor preview loaded goes when the preview does, and a load that
// finishes after its window closed touches nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

test('the Event Editor gives back its model, shown or still loading', async () => {
    const disposed = [];
    let finish;
    const context = { console, setTimeout, Buffer, module: { exports: {} }, THREE: {}, requestAnimationFrame: f => setTimeout(f, 0), cancelAnimationFrame() {},
        require: name => name === 'fs' ? { existsSync: () => true, readFileSync: () => Buffer.alloc(4) } : require(name),
        window: { addEventListener() {} }, ModelPreview3D: { disposeObject: (...roots) => disposed.push(...roots) } };
    context.window.THREE = context.THREE;
    context.Reactor3D = context.window.Reactor3D = { extensionsLoaded: () => true, readModelAsync: () => new Promise(done => { finish = done; }) };
    vm.createContext(context);
    vm.runInContext(read('event/EventPageEditor.js') + '\nthis.EventPageEditor = EventPageEditor;', context);
    const page = Object.create(context.EventPageEditor.prototype);
    page.projectController = { currentProject: { path: '/p' } };
    const loading = page._renderModelPreview({ isConnected: true }, { name: 'Rat', ext: '.glb' }, {});
    for (let i = 0; i < 500 && !finish; i++) await new Promise(done => setTimeout(done, 1));
    assert.ok(finish, 'control: the load started');
    page._disposeModelPreview();
    const late = { name: 'late' };
    finish(late);
    await loading;
    assert.deepEqual(disposed, [late], 'closed while it loaded');
    const object = {}, template = {};
    page._modelPreviewRoots = [object, template];
    page._disposeModelPreview();
    page._disposeModelPreview();
    assert.deepEqual(disposed, [late, object, template], 'what was shown, once');
});

test('an action sequence preview closed while its pictures load adds nothing to the closed view', async () => {
    let finish, added = 0, closed = 0;
    class View { constructor() { this.scene = { add() { added++; } }; this.camera = {}; } async build() {} dispose() { closed++; } }
    const THREE = { GridHelper: class { constructor() { this.position = { set() {} }; this.geometry = this.material = { dispose() {} }; } } };
    const context = { console, window: { removeEventListener() {} }, cancelAnimationFrame() {}, THREE, ReactorBattleRoomView: View,
        ReactorBattleData: { room: () => ({}), graphic: () => ({}) } };
    vm.createContext(context);
    vm.runInContext(read('database/DatabaseActionSequenceEditor.js') + '\nthis.Editor = DatabaseActionSequenceEditor;', context);
    const ui = { assets: async () => ({ image: folder => folder === 'pictures' ? new Promise(done => { finish = done; }) : Promise.resolve({}) }), settings: () => ({}), setText() {}, message: t => t };
    const editor = new context.Editor({ battlePresentationEditor: ui, databaseManager: {}, currentProject: { path: '/p' } });
    Object.assign(editor, { generation: 0, previewProjection: '3d', controls: { disposeGizmos() {}, resize() {}, dispose() {} }, sequence: { steps: [{ type: 'picture', name: 'Splash' }] },
        sequencePictures: {}, clearPreviewMedia() {}, castKinds: { user: 'actors', target: 'enemies' }, cast: {}, scene: { kind: 'grid' }, endStepDrag() {}, stopPreviewInput() {} });
    editor.parent.databaseManager.getActor = editor.parent.databaseManager.getEnemy = () => null;
    const loading = editor.loadCast();
    for (let i = 0; i < 500 && !finish; i++) await new Promise(done => setTimeout(done, 1));
    assert.ok(finish, 'control: the load started');
    let backdrop = 0;
    editor.backdropTexture = { dispose() { backdrop++; } };
    editor.dispose();
    assert.equal(backdrop, 1, 'the backdrop goes with the preview');
    finish({});
    await loading;
    assert.equal(added, 0);
    assert.ok(!editor.grid, 'no grid left on a closed editor');
    assert.ok(closed >= 1);
});

test('the effect picker plays a finished effect again on the next frame, never from inside the draw', () => {
    const source = read('database/DatabaseAnimationEditor.js');
    assert.match(source, /previewEffekseerContext\.endDraw\(\);(?:\s*\/\/[^\n]*\n)+\s*previewAnimationFrameId = requestAnimationFrame\(alive \? render : startPlayback\);/);
    const draw = source.slice(source.indexOf('const render = () => {', source.indexOf('const playPreview = (effectName)')));
    assert.doesNotMatch(draw.slice(0, draw.indexOf('render();\n            };')), /(?<!requestAnimationFrame\()\bstartPlayback\(\)/);
});

test('a drop the weather drops is destroyed', () => {
    const core = runtimeSource('reactor_core.js'), at = core.indexOf('Weather.prototype._removeSprite = function');
    const context = { Weather: function() {} };
    vm.runInNewContext(core.slice(at, core.indexOf('\n};', at) + 3), context);
    const drop = { destroy() { this.gone = true; } }, removed = [], weather = new context.Weather();
    weather._sprites = [{}, drop]; weather.removeChild = s => removed.push(s);
    weather._removeSprite();
    assert.deepEqual(removed, [drop]); assert.equal(drop.gone, true); assert.equal(weather._sprites.length, 1);
});

test('a tiling sprite whose picture is taken away shows nothing, and a late load does not bring it back', () => {
    const core = runtimeSource('reactor_core.js');
    const cut = head => { const at = core.indexOf(head); return core.slice(at, core.indexOf('\n};', at) + 3); };
    class Rectangle { constructor(x = 0, y = 0, width = 0, height = 0) { Object.assign(this, { x, y, width, height }); } }
    const context = { TilingSprite: function() {}, Rectangle, PIXI: { TextureSource: class {} }, PIXICreateTexture: (source, frame) => ({ source, frame }) };
    vm.runInNewContext("TilingSprite._emptyBaseTexture = 'empty';" + cut('TilingSprite.prototype._onBitmapChange = function') + cut('TilingSprite.prototype._onBitmapLoad = function'), context);
    const tiling = new context.TilingSprite(), old = { source: 'picture', frame: new Rectangle(0, 0, 64, 64), __rrSpriteOwned: true, destroy() { this.destroyed = true; } };
    Object.assign(tiling, { _bitmap: null, texture: old, _rrLeaveBigTiles() {}, _rrUseBigTiles: () => false, _refresh() { throw Error('drawn again'); } });
    tiling._onBitmapChange();
    assert.equal(tiling.texture.source, 'empty');
    assert.equal(old.destroyed, true, 'its own texture, not the picture');
    const empty = tiling.texture;
    tiling._onBitmapChange();
    assert.equal(tiling.texture, empty, 'already empty: kept');
    tiling._onBitmapLoad();
    assert.equal(tiling.texture, empty);
});
