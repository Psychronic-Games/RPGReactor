const { source3D } = require('./helpers/runtime-3d-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const read = relativePath => fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
require(path.join(editorRoot, 'src', 'utils', 'MapElevation.js'));
const Elevation = globalThis.RRMapElevation;

test('props are validated and held to the map', () => {
    const map = { id: 1, width: 10, height: 8, note: '<3d>' };
    const id = Elevation.addProp(map, { name: 'Props/console', ext: '.glb', x: 12, y: -3, z: 999, yaw: 400, direction: 5, size: '3', scale: 0, passable: 'true' });
    assert.equal(id, 1);
    const prop = Elevation.propById(map, 1);
    assert.deepEqual(prop, {
        id: 1, name: 'Props/console', ext: '.glb', file: '', texture: '',
        x: 9, y: 0, z: 512, yaw: 40, pitch: 0, roll: 0, direction: 2, size: 3, scale: 1, passable: true,
        animations: [], animation: '', repeat: false, effects: [], effect: ''
    });
    // Several animations in order and several effects at once; older files with one of each read as lists of one.
    const lists = { id: 2, width: 10, height: 8, note: '<3d>' };
    const many = Elevation.propById(lists, Elevation.addProp(lists, { name: 'Props/door', x: 1, y: 1, animations: ['open', ' settle ', 'open'], effects: ['glow', 'hum'] }));
    assert.deepEqual(many.animations, ['open', 'settle'], 'trimmed, each once, in order');
    assert.equal(many.animation, 'open', 'the singular field is the first');
    assert.deepEqual(many.effects, ['glow', 'hum']);
    assert.equal(many.effect, 'glow');
    const old = Elevation.propById(lists, Elevation.addProp(lists, { name: 'Props/lamp', x: 2, y: 2, animation: 'flicker', effect: 'shine' }));
    assert.deepEqual([old.animations, old.effects], [['flicker'], ['shine']], "an older file's single fields read as lists");
    assert.equal(Elevation.addProp(map, { name: 'Props/crate', x: 2.37, y: 4.5 }), 2);
    assert.equal(Elevation.updateProp(map, 2, { x: 2.37 }), false, 'same values are not a change');
    assert.equal(Elevation.updateProp(map, 2, { yaw: -190, z: 1.5 }), true);
    assert.equal(Elevation.propById(map, 2).yaw, 170);
    assert.equal(Elevation.removeProp(map, 1), true);
    assert.equal(Elevation.props(map).length, 1);
    assert.equal(Elevation.removeProp(map, 2), true);
    assert.equal('props' in map.reactor3d, false, 'an empty list leaves the sidecar');
});

test('a sidecar holding only props is written, and an empty one is not', () => {
    const writes = [];
    const fakeFs = { existsSync: () => false, unlinkSync: () => {}, writeFileSync: (file, data) => writes.push(data) };
    const map = { id: 2, width: 2, height: 2, note: '<3d>' };
    Elevation.addProp(map, { name: 'Props/crate', x: 1, y: 1 });
    assert.equal(Elevation.save(fakeFs, path, '/project', map), true);
    assert.equal(JSON.parse(writes[0]).props.length, 1);
});

test('the runtime stands each prop in the map as a model-bound event', () => {
    const map = {
        width: 20, height: 20,
        events: [null, { id: 1, x: 1, y: 1, pages: [] }],
        reactor3d: { props: [
            { id: 4, name: 'Props/console', ext: '.glb', x: 4.25, y: 5.5, z: 0.5, yaw: 30, direction: 4, size: 3, scale: 1 },
            { id: 5, name: 'Props/crate', ext: '.glb', x: 1, y: 1, passable: true }
        ] }
    };
    assert.equal(Reactor3D.installProps(map), 2);
    const event = map.events[Reactor3D.PROP_EVENT_BASE + 4];
    assert.ok(event, 'placed above every authored id');
    assert.deepEqual([event.x, event.y], [4, 6], 'the tile it stands on');
    assert.equal(event.pages[0].through, false);
    assert.equal(event.pages[0].directionFix, true);
    assert.equal(event.pages[0].image.direction, 4);
    assert.equal(event.pages[0].list.length, 1);
    assert.equal(event.reactorProp.x, 4.25);
    assert.equal(map.events[Reactor3D.PROP_EVENT_BASE + 5].pages[0].through, true, 'a passable prop is walked through');
    const spec = Reactor3D.eventModelSpec(map, Reactor3D.PROP_EVENT_BASE + 4, 0);
    assert.equal(spec.size, 3);
    assert.ok(Math.abs(spec.yaw - 30 * Math.PI / 180) < 1e-9);
    assert.equal(Reactor3D.installProps(map), 0, 'installed once');
    assert.equal(Reactor3D.characterModelSpec({ event: () => event, eventId: () => event.id, _pageIndex: 0 }) === null, true,
        'no $dataMap in a test: the lookup needs the loaded map, which is what the game has');
});

test('runtime hooks lift props and read their free position after the events are set up', () => {
    const runtime = source3D();
    assert.match(runtime, /Game_Map\.prototype\.setupEvents = function\(\) \{[\s\S]*?event\._realX = prop\.x;[\s\S]*?event\._reactorLift = prop\.z;/);
    // On the class and from the map's data (a save keeps no functions): map-audit-runtime.test.cjs plays it.
    assert.match(runtime, /Game_Event\.prototype\.isMoving = function\(\) \{\s*return Reactor3D\.propOf\(this\) \? false : Game_Character\.prototype\.isMoving\.call\(this\);/,
        'a prop between tiles is not a character mid-step');
    assert.match(runtime, /ground \+ \(character\._reactorLift \|\| 0\)/);
    const managers = read('runtime/reactor_managers.js');
    assert.match(managers, /if \(Reactor3D\.installProps\) Reactor3D\.installProps\(mapData\);/);
    const sprites = read('runtime/reactor_sprites.js');
    assert.match(sprites, /Reactor3D\.installPropHooks\(\)/);
    assert.match(sprites, /this\.y -= this\._character\._reactorLift \* \$gameMap\.tileHeight\(\);/);
    assert.match(read('runtime/reactor_main.js'), /runtime revision: \d{8}\.\d+/);
});

test('the editor has a props tab, a manager, and 3D placement with pose rings', () => {
    const palette = read('editor/src/TilesetPaletteViewer.js');
    assert.doesNotMatch(palette, /createLayerTab\('M'/, 'the Build bar\'s Models group replaced the 3D-M tab');
    assert.match(palette, /id="model-props-ui-container"/);
    assert.match(palette, /this\.onModelPropsTabSelected\?\.\(\);/);
    const main = read('editor/src/main.js');
    assert.match(main, /new ModelPropsManager\(this\.projectController\)/);
    assert.match(main, /onModelPropsTabSelected = \(\) => \{/);
    assert.match(main, /onModelPropsTabLeft = \(\) => \{/);
    const editor3d = read('editor/src/MapEditor3D.js');
    for (const method of ['buildProps(', 'refreshProps(ids)', 'propAt(', 'groundPointAt(', 'selectProp(', 'pickPropRing(', 'dragPropRing(', 'dragPropTo(', 'finishPropDrag(drag = null)', 'pickPropSize(', 'dragPropSize(']) {
        assert.ok(editor3d.includes('    ' + method), method);
    }
    assert.match(editor3d, /this\.buildProps\(mapData, request\);/);
    assert.match(editor3d, /this\.disposeProps\(\);\s*if \(this\.eventGroup\)/);
    const html = read('editor/index.html');
    assert.match(html, /src\/utils\/PoseRings3D\.js/);
    assert.match(html, /src\/ModelPropsManager\.js/);
    const rings = require(path.join(editorRoot, 'src', 'utils', 'PoseRings3D.js'));
    assert.deepEqual(rings.AXES, ['yaw', 'pitch', 'roll']);
});

test('Play Model Animation offers the actions of the target model', () => {
    const os = require('node:os');
    const PlayModelAnimationEditor = require(path.join(editorRoot, 'src', 'event', 'commands', 'PlayModelAnimationEditor.js'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pma-'));
    const modelDir = path.join(root, '3d', 'Props', 'console');
    fs.mkdirSync(modelDir, { recursive: true });
    fs.writeFileSync(path.join(modelDir, 'model.json'), JSON.stringify({
        animations: [{ name: 'idle', trigger: 'always' }, { name: 'boot', trigger: 'action' }, { name: 'boot', trigger: 'action' }, { name: 'alarm', trigger: 'action' }]
    }));
    assert.deepEqual(PlayModelAnimationEditor.modelActionNames(root, 'Props/console'), ['boot', 'alarm']);
    assert.deepEqual(PlayModelAnimationEditor.modelActionNames(root, 'Props/missing'), []);

    const map = { reactor3d: { events: { '7': { '0': { name: 'Props/console' }, '1': { name: 'Props/console' } } } } };
    assert.deepEqual(PlayModelAnimationEditor.eventModelNames(map, { id: 7, note: '' }), ['Props/console']);
    assert.deepEqual(PlayModelAnimationEditor.eventModelNames(map, { id: 8, note: '<r3d: model: Props/lamp>' }), ['Props/lamp']);
    assert.deepEqual(PlayModelAnimationEditor.eventModelNames(map, { id: 9, note: '' }), []);

    const source = read('editor/src/event/commands/PlayModelAnimationEditor.js');
    assert.match(source, /<select class="pma-animation"/);
    assert.doesNotMatch(source, /datalist/, 'the free-text list is gone');
    assert.match(source, /RRDatabase3DBindings\.read\(project\.path\)/, 'the player reads the actor binding');
    fs.rmSync(root, { recursive: true, force: true });
});

test('props are chosen in the model picker and can start with an animation or effect', () => {
    const manager = read('editor/src/ModelPropsManager.js');
    assert.match(manager, /openModelPicker\(\) \{/);
    assert.match(manager, /new ModelGraphicPicker\(this\.projectController\)/);
    assert.match(manager, /id="model-props-choose"/);
    assert.match(manager, /dropdown\('model-props-animations'/, 'animations are a checkbox list');
    assert.match(manager, /dropdown\('model-props-effects'/, 'effects are a checkbox list');
    assert.doesNotMatch(manager, /model-props-list/, 'the inline model list is gone');
    const map = { id: 1, width: 4, height: 4 };
    Elevation.addProp(map, { name: 'Props/console', animation: 'boot', effect: 'alarm', yaw: 30 });
    assert.equal(Elevation.propById(map, 1).animation, 'boot');
    assert.equal(Elevation.propById(map, 1).effect, 'alarm');
    const installed = { width: 4, height: 4, events: [null], reactor3d: { props: [{ id: 1, name: 'Props/console', x: 1, y: 1, animation: 'boot', effect: 'alarm' }] } };
    Reactor3D.installProps(installed);
    assert.equal(installed.events[Reactor3D.PROP_EVENT_BASE + 1].reactorProp.animation, 'boot');
    const runtime = source3D();
    assert.match(runtime, /const animations = Reactor3D\.propAnimationList\(prop\);\s*if \(animations\.length\) Reactor3D\.playModelSequence\(event, animations, !!prop\.repeat\);/, 'the list plays in order, looping as a whole');
    assert.match(runtime, /for \(const name of Reactor3D\.propEffectList\(prop\)\) Reactor3D\.playModelEffect\(event, name\);/, 'every chosen effect fires');
    assert.deepEqual(Reactor3D.propAnimationList({ animation: 'boot' }), ['boot']);
    assert.deepEqual(Reactor3D.propAnimationList({ animations: ['a', 'b'], animation: 'a' }), ['a', 'b']);
    assert.deepEqual(Reactor3D.propEffectList({ effects: ['x', '', 'y'] }), ['x', 'y']);
    assert.match(read('runtime/reactor_main.js'), /runtime revision: \d{8}\.\d+/);
});

test('editing a placed prop re-poses its instance instead of rebuilding the set', () => {
    // Owner: "instead of destroying and recreating with each tick, it should transform".
    // A rebuild per slider step made and lost a WebGL context each time and restarted the effect.
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'MapEditor3D.js'), 'utf8');
    const start = source.indexOf('\n    refreshProps(ids) {');
    const end = source.indexOf('\n    }\n', start);
    const body = source.slice(start, end);
    assert.match(body, /object\.userData\.propIdentity !== MapEditor3D\.propIdentity\(prop\)/, 'same model, animation and effect');
    assert.match(body, /this\.poseProp\(object, prop, mapData\)/, 'pose in place');
    assert.match(body, /this\.syncPropRings\(\);\s*this\.refreshPassage\(\);\s*return;/, 'rings and passage marks follow, no rebuild');
    assert.match(body, /this\.buildProps\(mapData, this\._rebuildGeneration\)/, 'otherwise rebuild');
    const pose = source.slice(source.indexOf('\n    poseProp('), source.indexOf('\n    }\n', source.indexOf('\n    poseProp(')));
    assert.match(pose, /object\.scale\.set\(uniform \* stretch\[0\], uniform \* stretch\[1\], uniform \* stretch\[2\]\)/, 'size, scale and per-axis stretch, as instance() does');
    assert.match(pose, /Reactor3D\.applyEventModelPose\(object, spec, prop\.direction \|\| 2\)/, 'facing and turn');
    assert.match(pose, /this\.placeProp\(object, prop, mapData\)/, 'lift and position');
    assert.match(source, /object\.userData\.propIdentity = MapEditor3D\.propIdentity\(prop\);/, 'stamped at build');
    const identity = source.slice(source.indexOf('static propIdentity(prop) {'), source.indexOf('\n    }', source.indexOf('static propIdentity(prop) {')));
    for (const field of ['name', 'ext', 'file', 'texture', 'animation', 'repeat', 'effect']) assert.match(identity, new RegExp(`prop\\.${field}`), `${field} is identity`);
    for (const field of ['size', 'scale', 'direction', 'yaw', 'x', 'z', 'passable']) assert.doesNotMatch(identity, new RegExp(`prop\\.${field}\\b`), `${field} is a pose`);
});

test('picking the same model again keeps the chosen animation and effect; the effect list shows triggers', () => {
    // Owner: consoles placed after re-picking the model came out with Effect "(none)".
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'ModelPropsManager.js'), 'utf8');
    const choose = source.slice(source.indexOf('\n    chooseModel(model) {'), source.indexOf('\n    }\n', source.indexOf('\n    chooseModel(model) {')));
    assert.match(choose, /const same = this\.model && model && this\.model\.name === model\.name && this\.model\.file === model\.file;/);
    assert.match(choose, /if \(!same\) \{\s*this\.fields\.animations = \[\];\s*this\.fields\.effects = \[\];/);
    assert.match(source, /const effects = ModelPropsManager\.modelEffectNames\(project\.path, name\);/, 'effects carry their trigger');
    assert.match(source, /names\.push\(\{ name: String\(effect\.name\), trigger: effect\.trigger \|\| 'action' \}\);/);
});

test('the props panel has one Size, the longest side in tiles; an old scale folds into it', () => {
    // Owner: Size (squares) and Scale both resized the model - "we need a more coherent way".
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'ModelPropsManager.js'), 'utf8');
    assert.doesNotMatch(source, /stepper\('model-props-scale'/, 'no Scale stepper');
    assert.match(source, /size: Math\.max\(0\.1, number\('model-props-size', 2\)\),\s*scale: 1,/, 'an edit writes size with scale 1');
    assert.match(source, /put\('model-props-size', Math\.round\(this\.fields\.size \* \(this\.fields\.scale \|\| 1\) \* 100\) \/ 100\);/, 'shown as size times scale');
});

test('a themed dropdown shows a value set by code, not the label it had', () => {
    // Owner: the 3D-M Facing dropdown read "Down" for a prop facing right; the setting was right, the label stale.
    const shim = fs.readFileSync(path.join(editorRoot, 'src', 'utils', 'SelectThemingShim.js'), 'utf8');
    assert.match(shim, /for \(const name of \['value', 'selectedIndex'\]\) \{[\s\S]*?set\(next\) \{ native\.set\.call\(this, next\); refreshLabel\(\); \}/, 'own accessors over the native setters refresh the label');
});

test('the flat map leaves the placement ghost to the 3D view while it is up', () => {
    // Owner: the ghost flickered on and off while hovering in 3D.
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'ModelPropsManager.js'), 'utf8');
    assert.match(source, /if \(this\.mapEditor3D\(\)\?\.isEnabled\?\.\(\)\) return;\s*\/\/ Hovering with a model in hand/, 'no 2D hover ghost logic under the 3D view');
    assert.match(source, /_hideGhost\(also3D = false\) \{[\s\S]*?if \(also3D\) this\.mapEditor3D\(\)\?\.hidePlacementGhost\?\.\(\);/, 'the 3D ghost is hidden only on purpose');
    assert.match(source, /this\.active = false;\s*this\._hideGhost\(true\);/, 'deactivate hides both');
});

test('the inspector refreshes after libraries already requested by map sprites finish loading', async () => {
    const vm = require('node:vm');
    const context = vm.createContext({ clearTimeout, RREventPreviewModels: {} });
    vm.runInContext(read('editor/src/ModelPropsManager.js') + '\nthis.Manager = ModelPropsManager;', context);
    const manager = Object.create(context.Manager.prototype);
    let resolveLibraries, refreshes = 0;
    const pending = new Promise(resolve => { resolveLibraries = resolve; });
    manager.active = true;
    manager._loadingLibraries = pending;
    manager.panel = { querySelector: () => ({ innerHTML: '' }) };
    manager.mapEditor3D = () => ({ ensureLibraries: () => pending });
    manager._syncPanel = () => { refreshes++; };
    manager._syncPreview({ name: 'Props/reactor' }, 2);
    manager._syncPreview({ name: 'Props/reactor' }, 2);
    assert.equal(refreshes, 0);
    resolveLibraries(true);
    await manager._previewLibraries;
    assert.equal(refreshes, 1, 'the inspector refreshes once without requiring another selection');
});

test('changing maps rebinds prop picking and clears selection, drags, and map-local history', () => {
    const vm = require('node:vm');
    const { EventEmitter } = require('node:events');
    const context = vm.createContext({ window: { reactor: {} } });
    vm.runInContext(read('editor/src/ModelPropsManager.js') + '\nthis.Manager = ModelPropsManager;', context);
    const manager = Object.create(context.Manager.prototype);
    const oldContainer = new EventEmitter(), newContainer = new EventEmitter();
    Object.assign(manager, { active: true, _listeners: [], tilemapManager: { container: oldContainer },
        selectedId: 7, drag: { id: 7 }, _undo: [1], _redo: [2],
        preview2D: { bind() {} }, mapEditor3D: () => ({ selectProp() {}, hidePlacementGhost() {} }) });
    for (const name of ['_ensureContainer', 'render', '_syncPanel']) manager[name] = () => {};
    let picked = 0;
    manager._pointerDown = () => { picked++; };
    manager._bindPointer();
    manager.setMap({ id: 2 }, { container: newContainer });
    oldContainer.emit('pointerdown', {});
    assert.equal(picked, 0);
    newContainer.emit('pointerdown', {});
    assert.equal(picked, 1);
    manager._bindPointer();
    assert.equal(newContainer.listenerCount('pointerdown'), 1);
    assert.equal(manager.selectedId, null);
    assert.equal(manager.drag, null);
    assert.equal(manager._undo.length + manager._redo.length, 0);
});

test('a right-click or Escape lets go of the selected model, in 3D and on the flat map', () => {
    const view = fs.readFileSync(path.join(editorRoot, 'src', 'MapEditor3D.js'), 'utf8');
    const menu = view.slice(view.indexOf('this._onContextMenu = event =>'), view.indexOf('const cube = this.eventAt(event.clientX, event.clientY);'));
    assert.match(menu, /if \(this\.canEditProps\(\)\) \{[\s\S]*manager\.select\(null, \{ fromThree: true \}\);[\s\S]*this\.selectProp\(null\);[\s\S]*return;/, 'a right-click with the models tool up deselects before the event menu is considered');
    assert.ok(menu.indexOf('this.canEditProps()') < menu.indexOf('this.canSelectEvents()'), 'models before events');
    const manager = fs.readFileSync(path.join(editorRoot, 'src', 'ModelPropsManager.js'), 'utf8');
    assert.match(manager, /else if \(event\.key === 'Escape'\) \{\s*event\.preventDefault\(\);\s*if \(this\.selectedId\) \{\s*this\.select\(null\);/);
    assert.match(manager, /if \(event\.data\.button === 2\) \{\s*if \(this\.selectedId\) this\.select\(null\);\s*return;/, 'the flat map answers the right button the same way');
    const i18n = fs.readFileSync(path.join(editorRoot, 'src', 'I18nManager.js'), 'utf8');
    assert.equal((i18n.match(/'props\.hintPlace': '/g) || []).length, 18);
    assert.match(i18n, /'props\.hintPlace': 'Click the map to place it\. Click a placed model to select it, drag to move, Delete to remove, right-click or Esc to deselect\.'/);
});

test('a model grows under the pointer while its size handle is dragged', () => {
    const view = fs.readFileSync(path.join(editorRoot, 'src', 'MapEditor3D.js'), 'utf8');
    const source = view.match(/\n    dragPropSize\(state, clientX, clientY\) \{[\s\S]*?\n    \}\n/);
    assert.ok(source, 'dragPropSize is in MapEditor3D.js');
    const drag = new Function('return function ' + source[0].trim())();
    const prop = { id: 7, size: 2, scale: 1.5 };
    const calls = [];
    const editor = {
        propSizeHandle: { userData: { reach: 1.54 } },
        propsManager: () => ({
            currentMap: {},
            elevation: () => ({ updateProp: (map, id, patch) => Object.assign(prop, patch) }),
            prop: () => prop,
            _syncCard: () => calls.push('card')
        }),
        propObject: () => ({ name: 'model' }),
        poseProp(object, posed) { calls.push(['pose', posed.size, posed.scale]); },
        placeProp() { calls.push('place'); },
        syncPropRings() { calls.push('rings'); },
        requestRender() { calls.push('render'); }
    };
    // Pulled out by half the handle's reach: half as large again.
    drag.call(editor, { id: 7, startSize: 3, start: 0, reach: 2, travel: () => 1 }, 0, 0);
    assert.deepEqual(calls[0], ['pose', 4.5, 1], 'the model is scaled, not only placed');
    assert.ok(!calls.includes('place'), 'placing alone would leave it its old size until the drag ends');
    assert.ok(calls.includes('rings') && calls.includes('render') && calls.includes('card'));
    assert.ok(Math.abs(editor.propSizeHandle.userData.reach - (4.5 * 0.6 + 0.2) * 1.1) < 1e-9, 'the handle stays on the corner of the grown model');
    assert.equal(editor._propMoved, true);
    // A pointer that left the handle's line changes nothing.
    calls.length = 0;
    drag.call(editor, { id: 7, startSize: 3, start: 0, reach: 2, travel: () => null }, 0, 0);
    assert.deepEqual(calls, []);
});

test('leaving a transform number for another one keeps the field clicked; leaving the card rebuilds it', async () => {
    const vm = require('node:vm');
    const makeInput = (cls, key) => {
        const handlers = {};
        return { className: cls, dataset: { key }, value: '0', max: '10',
            addEventListener(type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
            fire(type) { (handlers[type] || []).forEach(fn => fn({})); } };
    };
    let inputs = [];
    const body = { isConnected: true,
        set innerHTML(_) { inputs = ['yaw', 'size'].flatMap(key => [makeInput('mp-card-slider', key), makeInput('mp-card-num', key)]); },
        querySelectorAll: sel => inputs.filter(i => sel.split(',').some(s => s.trim() === '.' + i.className)),
        querySelector: sel => inputs.find(i => sel === `.${i.className}[data-key="${i.dataset.key}"]`) || null,
        contains: el => inputs.includes(el) };
    const tabs = { style: {}, innerHTML: '' };
    const document = { activeElement: null };
    const context = vm.createContext({ setTimeout, document, window: {} });
    vm.runInContext(read('editor/src/ModelPropsManager.js') + '\nthis.Manager = ModelPropsManager;', context);
    const manager = Object.create(context.Manager.prototype);
    const prop = { id: 1, x: 3, y: 4, z: 0, yaw: 0, pitch: 0, roll: 0, size: 2, scale: 1 };
    Object.assign(manager, { selectedId: 1, model: null, fields: {}, _t: k => k, _tx: k => k,
        panel: { querySelector: sel => sel === '#model-props-card-tabs' ? tabs : sel === '#model-props-card-body' ? body : null, querySelectorAll: sel => body.querySelectorAll(sel) },
        prop: () => prop });
    let builds = 0;
    const render = manager._renderCard;
    manager._renderCard = function () { builds++; return render.call(this); };
    manager._renderCard();
    const yaw = inputs.find(i => i.className === 'mp-card-num' && i.dataset.key === 'yaw');
    const size = inputs.find(i => i.className === 'mp-card-num' && i.dataset.key === 'size');
    // Typed into Yaw, then a click on Size: Size takes the focus as 'change' fires on Yaw.
    yaw.fire('change');
    document.activeElement = size;
    await new Promise(r => setTimeout(r, 5));
    assert.equal(builds, 1, 'the card is not rebuilt under the field just clicked');
    assert.ok(inputs.includes(size), 'the clicked field is still in the card');
    // Leaving the card altogether (Enter, a click on the map) rebuilds it.
    document.activeElement = null;
    size.fire('change');
    await new Promise(r => setTimeout(r, 5));
    assert.equal(builds, 2);
});

test('a model chosen from the Library lights its own slot on the Build bar', () => {
    const vm = require('node:vm');
    let syncs = 0;
    const context = vm.createContext({ window: { reactor: { buildHotbar: { sync: () => { syncs++; } } } } });
    vm.runInContext(read('editor/src/ModelPropsManager.js') + '\nthis.Manager = ModelPropsManager;', context);
    const manager = Object.create(context.Manager.prototype);
    Object.assign(manager, { model: null, recent: [], fields: { animations: [], effects: [] }, tool: 'select', render() {}, _syncPanel() {}, mapEditor3D: () => null });
    manager.chooseModel({ name: 'Props/tree', file: 'tree' });
    assert.equal(manager.tool, 'place');
    assert.equal(syncs, 1, 'the bar is told, so it shows the model in hand instead of Select');
});

test('a different model starts at the default size and turn; the same model again keeps them', () => {
    const vm = require('node:vm');
    const context = vm.createContext({ window: {} });
    vm.runInContext(read('editor/src/ModelPropsManager.js') + '\nthis.Manager = ModelPropsManager;', context);
    const manager = Object.create(context.Manager.prototype);
    Object.assign(manager, { model: { name: 'Props/tree', file: 'tree' }, recent: [], tool: 'place', render() {}, _syncPanel() {}, mapEditor3D: () => null,
        fields: { size: 2.8, scale: 1, stretch: [1, 2, 1], direction: 4, z: 1, yaw: 45, pitch: 5, roll: 0, passable: true, animations: [], effects: [] } });
    manager.chooseModel({ name: 'Props/tree', file: 'tree' });
    assert.deepEqual([manager.fields.size, manager.fields.yaw], [2.8, 45], 'another of the same tree, sized and turned alike');
    manager.chooseModel({ name: 'Actors/vay', file: 'vay' });
    const f = manager.fields;
    assert.deepEqual([f.size, f.scale, Array.from(f.stretch), f.direction, f.z, f.yaw, f.pitch, f.roll], [2, 1, [1, 1, 1], 2, 0, 0, 0, 0]);
});

test('a placed model is hit where its picture is drawn, not where its unscaled texture would reach', () => {
    const vm = require('node:vm');
    const context = vm.createContext({ window: {} });
    vm.runInContext(read('editor/src/ModelPropsManager.js') + '\nthis.Manager = ModelPropsManager;', context);
    const manager = Object.create(context.Manager.prototype);
    const tree = { id: 3, name: 'tree', x: 5, y: 5 };
    // A 512px picture drawn at a quarter size, anchored at its foot, standing on tile 5,5 (48px tiles).
    const sprite = { x: 5 * 48 + 24, y: 6 * 48, scale: { x: 0.25, y: 0.25 }, getBounds() {}, getLocalBounds: () => ({ x: -256, y: -512, width: 512, height: 512 }) };
    Object.assign(manager, { _sprites: new Map([[3, sprite]]), prop: id => (id === 3 ? tree : null) });
    assert.equal(manager.propAtPoint(5 * 48 + 24, 6 * 48 - 40), tree, 'on the tree');
    assert.equal(manager.propAtPoint(8 * 48 + 24, 3 * 48 + 24), null, 'tile 8,3: empty ground');
    sprite.scale.x = -0.25;
    assert.equal(manager.propAtPoint(5 * 48 + 30, 6 * 48 - 40), tree, 'flipped, still hit');
});

test('a new map starts on the tileset of the map it is made from in the tree, else the first one with a picture', () => {
    const vm = require('node:vm');
    const source = read('editor/src/ProjectController.js');
    const start = source.indexOf('    newMapTilesetId(sourceMapId = null) {');
    const body = source.slice(start, source.indexOf('\n    }\n', start) + 6);
    const Probe = vm.runInNewContext(`(class { ${body} })`);
    const probe = new Probe();
    probe.databaseManager = { data: { tilesets: [null, { id: 1, tilesetNames: ['', '', ''] }, { id: 2, tilesetNames: ['Outside_A1', ''] }, { id: 3, tilesetNames: ['Inside_A2'] }, { id: 4, tilesetNames: ['Dungeon_A2'] }] } };
    probe.mapFileTilesetId = id => ({ 7: 4, 8: 9 })[id] || null;
    probe.tilemapManager = { currentMap: { id: 2, tilesetId: 3 } };
    assert.equal(probe.newMapTilesetId(), 3, 'from the empty part of the tree: the open map');
    assert.equal(probe.newMapTilesetId(2), 3, 'the open map named in the tree');
    assert.equal(probe.newMapTilesetId(7), 4, 'another map named in the tree: its own tileset, read from its file');
    assert.equal(probe.newMapTilesetId(8), 2, 'a map naming a missing tileset: the first with a picture');
    probe.tilemapManager = null;
    assert.equal(probe.newMapTilesetId(), 2, 'tileset 1 is empty: the first with a picture');
    assert.match(source, /tilesetId: this\.newMapTilesetId\(afterMapId\),/);
});

test('a rig on a model with its own skeleton says so, not "0 vertices"', () => {
    const source = read('editor/src/database/Database3DEditor.js');
    assert.match(source, /total > 0\s*\? this\._t\('Rig bound — \{bones\} bones, \{vertices\} vertices'[\s\S]{0,160}: this\._t\("Rig bound to the model's own skeleton — \{bones\} joints"/);
    const i18n = read('editor/src/I18nManager.js');
    for (const locale of ['ja', 'zh-Hant', 'zh-Hans', 'ko', 'es', 'pt', 'fr', 'it', 'de', 'ru', 'pl', 'el', 'ar', 'tr', 'id', 'vi', 'th']) {
        assert.ok(i18n.includes(`RR_TEXT_TRANSLATIONS["${locale}"], {"Rig bound to the model's own skeleton — {bones} joints":`), locale);
    }
});
