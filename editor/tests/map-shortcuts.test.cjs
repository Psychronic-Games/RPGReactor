/**
 * The flat map's keyboard shortcuts.
 *
 * Three layers, each run from the shipped source: the key table
 * (utils/MapShortcuts.js), the view moves it asks TilemapManager for (keyboard
 * zoom, arrow scrolling, Space-drag panning), and UIManager's decision about
 * whether the map has the keys at all.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const editorRoot = path.join(__dirname, '..');
const shortcuts = require(path.join(editorRoot, 'src', 'utils', 'MapShortcuts.js'));
const read = file => fs.readFileSync(path.join(editorRoot, file), 'utf8');

const key = (k, extra = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...extra });

test('each drawing tool has one letter, in either case', () => {
    for (const [letter, tool] of [['b', 'pencil'], ['r', 'rectangle'], ['c', 'circle'], ['f', 'fill']]) {
        assert.deepEqual(shortcuts.resolve(key(letter)), { type: 'tool', tool });
        assert.deepEqual(shortcuts.resolve(key(letter.toUpperCase())), { type: 'tool', tool }, 'Caps Lock does not lose the key');
    }
    assert.deepEqual(shortcuts.resolve(key('e')), { type: 'toggle', action: 'eraser' });
    assert.deepEqual(shortcuts.resolve(key('s')), { type: 'toggle', action: 'shadow-pen' });
});

test('letters with a modifier, and held letters, are left alone', () => {
    // Ctrl+S saves, Ctrl+C copies, Ctrl+R playtests, Ctrl+F finds an event.
    for (const letter of ['s', 'c', 'r', 'f', 'b', 'e']) {
        assert.equal(shortcuts.resolve(key(letter, { ctrlKey: true })), null);
        assert.equal(shortcuts.resolve(key(letter, { metaKey: true })), null);
        assert.equal(shortcuts.resolve(key(letter, { altKey: true })), null);
        assert.equal(shortcuts.resolve(key(letter.toUpperCase(), { shiftKey: true })), null, 'Shift is the pan and exact-autotile key');
    }
    assert.equal(shortcuts.resolve(key('e', { repeat: true })), null, 'a held E does not flicker the eraser');
    for (const other of ['a', 'q', '1', 'Enter', 'Escape', ' ', 'Delete']) assert.equal(shortcuts.resolve(key(other)), null);
});

test('X, Y and Z mirror and turn what is in hand', () => {
    assert.deepEqual(shortcuts.resolve(key('x')), { type: 'flip', op: 'flipH' });
    assert.deepEqual(shortcuts.resolve(key('Y')), { type: 'flip', op: 'flipV' });
    assert.deepEqual(shortcuts.resolve(key('z')), { type: 'flip', op: 'rotateCW' });
    assert.deepEqual(shortcuts.resolve(key('Z', { shiftKey: true })), { type: 'flip', op: 'rotateCCW' });
    assert.deepEqual(shortcuts.resolve(key('z', { repeat: true })), { type: 'flip', op: 'rotateCW' }, 'a held Z keeps turning');
    assert.equal(shortcuts.resolve(key('x', { repeat: true })), null, 'a held X would flicker between two states');
    // Ctrl+Z, Ctrl+Y and Ctrl+X are undo, redo and cut.
    for (const letter of ['x', 'y', 'z']) assert.equal(shortcuts.resolve(key(letter, { ctrlKey: true })), null);
    assert.equal(shortcuts.resolve(key('Z', { ctrlKey: true, shiftKey: true })), null, 'Ctrl+Shift+Z is redo');
    assert.equal(shortcuts.resolve(key('X', { shiftKey: true })), null);
});

test('Ctrl with + - 0 / zooms; the arrows scroll and repeat', () => {
    assert.deepEqual(shortcuts.resolve(key('=', { ctrlKey: true })), { type: 'zoom', to: 'in' });
    assert.deepEqual(shortcuts.resolve(key('+', { ctrlKey: true, shiftKey: true })), { type: 'zoom', to: 'in' }, '+ is Shift+= on most layouts');
    assert.deepEqual(shortcuts.resolve(key('+', { ctrlKey: true })), { type: 'zoom', to: 'in' }, 'the number pad');
    assert.deepEqual(shortcuts.resolve(key('-', { ctrlKey: true })), { type: 'zoom', to: 'out' });
    assert.deepEqual(shortcuts.resolve(key('0', { metaKey: true })), { type: 'zoom', to: 'actual' });
    assert.deepEqual(shortcuts.resolve(key('/', { ctrlKey: true })), { type: 'zoom', to: 'fit' });
    assert.equal(shortcuts.resolve(key('=')), null);
    assert.equal(shortcuts.resolve(key('0')), null);

    assert.deepEqual(shortcuts.resolve(key('ArrowLeft')), { type: 'scroll', dx: -1, dy: 0 });
    assert.deepEqual(shortcuts.resolve(key('ArrowDown', { repeat: true })), { type: 'scroll', dx: 0, dy: 1 });
    assert.equal(shortcuts.resolve(key('ArrowUp', { shiftKey: true })), null);
    assert.equal(shortcuts.resolve(key('ArrowUp', { ctrlKey: true })), null);
});

test('a tooltip gains its key once', () => {
    assert.equal(shortcuts.withKey('Fill Tool', 'fill'), 'Fill Tool (F)');
    assert.equal(shortcuts.withKey('Fill Tool (F)', 'fill'), 'Fill Tool (F)');
    assert.equal(shortcuts.withKey('Playtest', 'playtest'), 'Playtest');
    assert.equal(shortcuts.withKey('', 'fill'), '');
    // Every key in the table is a button: the toolbar's, or under the palette for those that flip and turn the brush.
    const html = read('index.html'), palette = read('src/TilesetPaletteViewer.js');
    for (const name of Object.keys(shortcuts.KEY_OF)) {
        assert.ok(html.includes(`data-tool="${name}"`) || html.includes(`data-action="${name}"`) || palette.includes(`op: '${name}'`), `${name} is a button`);
    }
    assert.ok(html.indexOf('src/utils/MapShortcuts.js') > 0 && html.indexOf('src/utils/MapShortcuts.js') < html.indexOf('src/I18nManager.js'),
        'loaded before the translator that writes the tooltips');
});

/** A TilemapManager with a 25 x 25 map in an 800 x 600 panel, enough of one to move its view. */
function tilemap({ mapWidth = 25, mapHeight = 25 } = {}) {
    const viewport = { left: 0, top: 0, width: 800, height: 600 };
    const listeners = { window: {}, host: {} };
    const on = bag => (type, handler) => { (bag[type] || (bag[type] = [])).push(handler); };
    const host = {
        getBoundingClientRect: () => viewport, addEventListener: on(listeners.host),
        classList: { names: new Set(), add(n) { this.names.add(n); }, remove(n) { this.names.delete(n); } }
    };
    const window = { devicePixelRatio: 1, addEventListener: on(listeners.window), reactor: null };
    const timers = [];
    const Manager = vm.runInNewContext(read('src/TilemapManager.js') + '\nTilemapManager', {
        console, window, document: { getElementById: () => host },
        setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {}
    });
    const manager = Object.create(Manager.prototype);
    manager.currentMap = { width: mapWidth, height: mapHeight };
    manager.TILE_SIZE = manager.TILE_WIDTH = manager.TILE_HEIGHT = 48;
    manager.container = { x: 0, y: 0, scale: { x: 1, y: 1, set(x, y) { this.x = x; this.y = y; } } };
    manager.app = { screen: { width: 800, height: 600 }, renderer: {
        resize(width, height) { manager.app.screen = { width, height }; }
    } };
    manager.usesVirtualViewport = () => false;
    manager.pauseLazyLoading = manager.resumeLazyLoading = manager.updateScrollbars = () => {};
    manager.scheduleVirtualViewportRefresh = () => {};
    const fire = (bag, type, event) => (bag[type] || []).forEach(handler => handler(event));
    return { manager, host, window, listeners, fire };
}

test('keyboard zoom steps like the wheel, about the middle of the panel', () => {
    const { manager } = tilemap();
    const zooms = [];
    manager.onZoomChange = scale => zooms.push(scale);
    manager.setViewportTransform(-200, -300, 1);
    const centre = () => ({ x: (400 - manager.container.x) / manager.container.scale.x, y: (300 - manager.container.y) / manager.container.scale.x });
    const before = centre();

    assert.equal(manager.zoomFromKeyboard('in'), true);
    assert.ok(manager.container.scale.x > 1, 'zoomed in');
    assert.ok(Math.abs(centre().x - before.x) < 1e-6 && Math.abs(centre().y - before.y) < 1e-6, 'the tile in the middle stays in the middle');
    assert.equal(Number.isInteger(manager.container.scale.x * 48), true, 'a tile is a whole number of pixels');

    assert.equal(manager.zoomFromKeyboard('out'), true);
    assert.equal(manager.container.scale.x, 1);
    assert.equal(manager.zoomFromKeyboard('fit'), true);
    assert.equal(manager.container.scale.x, manager.fitZoomScale(800, 600), 'the whole map is in the panel');
    assert.ok(25 * 48 * manager.container.scale.x <= 600);
    assert.deepEqual([manager.container.x, manager.container.y], [0, 0], 'from the top-left corner');
    assert.equal(manager.zoomFromKeyboard('fit'), false, 'already there');
    let outs = 0;
    while (manager.zoomFromKeyboard('out')) outs++;
    assert.ok(outs > 0, 'smaller than the whole map, with the panel round it');
    assert.equal(manager.container.scale.x, 0.25, 'as far as a quarter');
    assert.equal(manager.zoomFromKeyboard('actual'), true);
    assert.equal(manager.container.scale.x, 1);
    assert.equal(manager.zoomFromKeyboard('sideways'), false);
    assert.equal(zooms.length, 4 + outs, 'the zoom readout is told each time the scale changes');
});

test('a small map opens fitted, and then its zoom is the author\'s: 100%, out past fit, kept when the window grows (issue 112)', () => {
    const { manager } = tilemap({ mapWidth: 5, mapHeight: 5 });
    const fitted = manager.fitZoomScale(800, 600);
    assert.ok(fitted > 1);
    assert.equal(manager.fitSmallMap(), true);
    assert.equal(manager.container.scale.x, fitted, 'opens filling the panel');
    manager.zoomFromKeyboard('actual');
    assert.equal(manager.container.scale.x, 1, '100% is 100%');
    manager.zoomFromKeyboard('out');
    assert.ok(manager.container.scale.x < 1);
    // The issue's example: a 12 by 10 map of 32-pixel tiles may be shown at 25% whatever the window's size.
    manager.currentMap = { width: 12, height: 10 };
    manager.TILE_SIZE = manager.TILE_WIDTH = manager.TILE_HEIGHT = 32;
    for (const [width, height] of [[640, 320], [860, 400], [1200, 800], [1920, 1040]]) {
        assert.equal(manager.minimumZoomScale(width, height), 0.25, `${width}x${height}`);
    }
    // A window resize leaves the zoom alone; only opening a map fits it.
    const source = read('src/TilemapManager.js');
    const resize = source.slice(source.indexOf('const onResize = () => {'), source.indexOf('window.__rrTilemapResizeHandler = () => {'));
    assert.ok(resize.length > 0);
    assert.doesNotMatch(resize, /fitSmallMap|scale\.set|container\.x = 0/);
});

test('the arrows scroll a tile at a time and stop at the map edge', () => {
    const { manager } = tilemap();
    assert.equal(manager.scrollByTiles(-1, 0), false, 'already at the left edge');
    assert.equal(manager.scrollByTiles(1, 0), true);
    assert.equal(manager.container.x, -48);
    assert.equal(manager.scrollByTiles(0, 2), true);
    assert.equal(manager.container.y, -96);
    manager.container.scale.set(2, 2);
    manager.scrollByTiles(1, 0);
    assert.equal(manager.container.x, -48 - 96, 'a tile is a tile at any zoom');
    for (let i = 0; i < 100; i++) manager.scrollByTiles(1, 1);
    const bounds = manager.panBounds();
    assert.equal(manager.container.x, bounds.minX);
    assert.equal(manager.container.y, bounds.minY);
});

test('Space pans only while the pointer is over the map', () => {
    const { manager, host, listeners, fire } = tilemap();
    manager.installSpacePan(host);
    manager.installSpacePan(host);
    assert.equal(listeners.window.keydown.length, 1, 'installed once however many maps load');

    const press = (extra = {}) => {
        const event = { key: ' ', target: { tagName: 'BUTTON' }, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
        fire(listeners.window, 'keydown', event);
        return event;
    };
    assert.equal(press().prevented, false, 'elsewhere Space still presses the focused button');
    assert.ok(!manager.spacePanHeld);

    fire(listeners.host, 'pointerenter', {});
    assert.equal(press({ target: { tagName: 'INPUT' } }).prevented, false, 'a space typed in a field is a space');
    assert.equal(press({ ctrlKey: true }).prevented, false);
    assert.equal(press().prevented, true);
    assert.equal(manager.spacePanHeld, true);
    assert.ok(host.classList.names.has('rr-space-pan'), 'the cursor shows the hand');
    assert.equal(press({ repeat: true }).prevented, true, 'a repeat never reaches the toolbar button clicked last');

    fire(listeners.window, 'keyup', { key: ' ', preventDefault() {} });
    assert.equal(manager.spacePanHeld, false);
    assert.ok(!host.classList.names.has('rr-space-pan'));

    press();
    fire(listeners.window, 'blur', {});
    assert.equal(manager.spacePanHeld, false, 'a window that loses focus never sees the key come up');

    fire(listeners.host, 'pointerleave', {});
    assert.equal(press().prevented, false);
});

test('a Space drag scrolls instead of painting', () => {
    const tilemapSource = read('src/TilemapManager.js'), editorSource = read('src/MapEditor.js');
    assert.match(tilemapSource, /const spacePan = this\.spacePanHeld === true && event\.data\.button === 0;/);
    assert.match(tilemapSource, /\(shiftPressed && !shiftClaimedByPainter\) \|\| spacePan\) \{/);
    assert.match(editorSource, /if \(this\.tilemapManager\.spacePanHeld\) return;/, 'the painter stands down for the drag');
});

/** UIManager.handleMapShortcut against a stub editor: which keys it takes, and what it calls. */
function uiFixture({ threeD = false, map = true, popup = false } = {}) {
    const calls = [];
    const tilemapManager = {
        currentMap: map ? {} : null,
        zoomFromKeyboard: to => calls.push(['zoom', to]),
        scrollByTiles: (dx, dy) => calls.push(['scroll', dx, dy])
    };
    const window = { reactor: {
        projectController: { getTilemapManager: () => tilemapManager },
        mapEditor3D: { isEnabled: () => threeD },
        syncMapToolButtons: () => calls.push(['sync'])
    } };
    const document = { querySelector: selector => (selector === '.rr-shim-popup' && popup ? { getClientRects: () => [1] } : null) };
    const Manager = vm.runInNewContext(read('src/UIManager.js') + '\nUIManager', { console, window, document, RRMapShortcuts: shortcuts });
    const ui = Object.create(Manager.prototype);
    ui.setDrawTool = tool => calls.push(['tool', tool]);
    ui.handleToolbarAction = action => calls.push(['action', action]);
    return { ui, calls };
}
const target = inside => ({ closest: selector => (inside && selector.includes(inside) ? {} : null) });

test('the map takes its keys and routes them like the toolbar buttons', () => {
    const { ui, calls } = uiFixture();
    assert.equal(ui.handleMapShortcut(key('f', { target: target() })), true);
    assert.equal(ui.handleMapShortcut(key('e', { target: target() })), true);
    assert.equal(ui.handleMapShortcut(key('-', { ctrlKey: true, target: target() })), true);
    assert.equal(ui.handleMapShortcut(key('ArrowRight', { target: target() })), true);
    assert.equal(ui.handleMapShortcut(key('q', { target: target() })), false);
    assert.deepEqual(calls.filter(c => c[0] !== 'sync'), [['tool', 'fill'], ['action', 'eraser'], ['zoom', 'out'], ['scroll', 1, 0]]);
});

test('X, Y and Z and the buttons under the palette turn the brush, or say why not', () => {
    const { ui } = uiFixture();
    const notes = [], turned = [];
    let problem = null;
    const editor = { enabled: true, brushTurnProblem: () => problem, transformBrush: op => { turned.push(op); return true; } };
    ui.callbacks = { getMapEditor: () => editor };
    ui.showMapNote = text => notes.push(text);
    assert.equal(ui.handleMapShortcut(key('x', { target: target() })), true);
    assert.equal(ui.handleMapShortcut(key('Z', { shiftKey: true, target: target() })), true);
    assert.equal(ui.turnBrush('flipV', true), true);
    assert.deepEqual(turned, ['flipH', 'rotateCCW', 'flipV']);
    assert.deepEqual(notes, []);

    problem = 'autotile';
    assert.equal(ui.handleMapShortcut(key('x', { target: target() })), true);
    assert.match(notes.pop(), /^Autotiles /, 'an autotile took the key and did nothing, without a word');
    problem = 'nothing';
    assert.equal(ui.handleMapShortcut(key('x', { target: target() })), false);
    assert.deepEqual(notes, [], 'a letter with nothing in hand is nobody\'s business');
    ui.turnBrush('flipH', true);
    assert.match(notes.pop(), /^Pick a tile first/);

    problem = null;
    editor.enabled = false;
    assert.equal(ui.turnBrush('flipH'), false, 'Event mode');
    const flying = uiFixture({ threeD: true }).ui;
    flying.callbacks = { getMapEditor: () => ({ ...editor, enabled: true }) };
    flying.showMapNote = text => notes.push(text);
    assert.equal(flying.turnBrush('flipH', true), false);
    assert.match(notes.pop(), /flat view only/);
    assert.equal(turned.length, 3);
});

test('the buttons that turn the brush name their keys', () => {
    const buttons = {}, texts = [];
    const document = { querySelector: selector => {
        const op = /data-turn="(\w+)"/.exec(selector)[1];
        return buttons[op] || (buttons[op] = { setAttribute(name, value) { this[name] = value; } });
    } };
    const Viewer = vm.runInNewContext(read('src/TilesetPaletteViewer.js') + '\nTilesetPaletteViewer', { console, document, RRMapShortcuts: shortcuts,
        window: { I18n: { tText: text => { texts.push(text); return text; } } } });
    Viewer.prototype.labelTurnButtons();
    assert.deepEqual(Object.fromEntries(Object.entries(buttons).map(([op, button]) => [op, button.title])), {
        flipH: 'Flip Horizontally (X)', flipV: 'Flip Vertically (Y)', rotateCCW: 'Rotate Counterclockwise (Shift+Z)', rotateCW: 'Rotate Clockwise (Z)'
    });
    assert.equal(buttons.flipH['aria-label'], buttons.flipH.title);
    assert.equal(texts.length, 4, 'each goes through the translator');
    assert.equal((Viewer.turnButtonsHtml().match(/class="rr-brush-turn"/g) || []).length, 4);
});

test('the keys stay with whoever else needs them', () => {
    assert.equal(uiFixture({ threeD: true }).ui.handleMapShortcut(key('e', { target: target() })), false, 'the 3D camera flies on E and the arrows');
    assert.equal(uiFixture({ threeD: true }).ui.handleMapShortcut(key('ArrowUp', { target: target() })), false);
    assert.equal(uiFixture({ map: false }).ui.handleMapShortcut(key('b', { target: target() })), false, 'no map open');
    for (const list of ['#maps-list', '#events-list', '.rr-shim-popup']) {
        const { ui, calls } = uiFixture();
        assert.equal(ui.handleMapShortcut(key('b', { target: target(list) })), false, `${list} finds a row by its letter`);
        assert.equal(ui.handleMapShortcut(key('ArrowDown', { target: target(list) })), false);
        assert.equal(ui.handleMapShortcut(key('=', { ctrlKey: true, target: target(list) })), true, 'zoom works from anywhere');
        assert.deepEqual(calls, [['zoom', 'in']]);
    }
    assert.equal(uiFixture({ popup: true }).ui.handleMapShortcut(key('c', { target: target() })), false, 'an open dropdown has the letters');
});

test('the key handler asks the map before undo, and never behind a dialog or in a text field', () => {
    const source = read('src/UIManager.js');
    const guard = source.indexOf('if (this.isEditorModalOpenForGlobalShortcuts()) {');
    const call = source.indexOf('!isTextInput && !eventEditorOpen && !objectTool && !building && this.handleMapShortcut(e)');
    const eventArrows = source.indexOf('eventManager.moveEventSelection(...arrowDelta)');
    assert.ok(guard > 0 && call > guard, 'after the dialog guard');
    assert.ok(eventArrows > 0 && call > eventArrows, 'Event mode keeps the arrows for its own cursor');
});
