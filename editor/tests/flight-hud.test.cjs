const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// The Flight HUD (Database > User Interfaces, presented as Flight HUD): the shared half's settings, the stock layout,
// the radar's math, the runtime's sprites against stubs, the editor's canvas, the Demo's records.
const repoRoot = path.resolve(__dirname, '..', '..');
const read = relative => fs.readFileSync(path.join(repoRoot, relative), 'utf8');
const Hud = require('../../runtime/reactor_ui_action.js');
const Stock = require('../src/utils/StockInterfaces.js');
const Editor = require('../src/database/DatabaseUserInterfaceEditor.js');

/** A 2D context that only counts what was asked of it. */
function fakeContext() {
    const calls = { fillText: [], drawImage: 0, images: [], paths: 0 };
    const gradient = { addColorStop() {} };
    return new Proxy({ calls }, {
        get(target, key) {
            if (typeof key === 'symbol') return target[key];
            if (key in target) return target[key];
            if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
            if (key === 'fillText') return (text, x, y) => calls.fillText.push([String(text), Math.round(x), Math.round(y)]);
            if (key === 'drawImage') return (...args) => { calls.drawImage++; calls.images.push(args.slice(1)); };
            if (key === 'beginPath') return () => { calls.paths++; };
            if (key === 'measureText') return text => ({ width: String(text).length * 10 });
            return () => {};
        },
        set(target, key, value) { target[key] = value; return true; }
    });
}

const theme = () => ({
    font: (size, bold) => `${bold ? 'bold ' : ''}${size}px test`,
    textColor: '#ffffff', systemColor: '#84aaff', outlineColor: 'rgba(0,0,0,0.6)', outlineWidth: 3, crisisColor: '#ffff40', deathColor: '#ff2020',
    gauge: { hp: ['#e08040', '#f0c040'], mp: ['#4080c0', '#40c0f0'], tp: ['#00a040', '#00e060'], back: '#202040' },
    terms: { level: 'Lv', hp: 'HP', mp: 'MP', tp: 'TP' }, iconSize: 32, faceSize: 144,
    face: () => ({ width: 576, height: 288 }), character: () => false, icons: () => ({ width: 512, height: 640 }), thumbnail: () => false
});

const database = {
    system: { partyMembers: [1], optDisplayTp: true, terms: { basic: ['Level', 'Lv', 'HP', 'HP', 'MP', 'MP', 'TP', 'TP'], commands: [] }, advanced: { screenWidth: 1280, screenHeight: 720 } },
    actors: [null, { id: 1, name: 'Reid', classId: 1, initialLevel: 3, faceName: 'Actor1', faceIndex: 0, characterName: 'Actor1', characterIndex: 0, equips: [2] }],
    classes: [null, { id: 1, name: 'Soldier', params: [0, 1, 2, 3, 4, 5, 6, 7].map(p => [0, 100 + p, 110 + p, 120 + p, 130 + p]) }],
    enemies: [null, { id: 1, name: 'Bat', params: [200, 0, 30, 30, 30, 30, 30, 30] }],
    weapons: [null, { id: 1, name: 'Sword', iconIndex: 97 }, { id: 2, name: 'Rifle', iconIndex: 110 }],
    skills: [null, { id: 1, name: 'Attack', stypeId: 0 }, { id: 2, name: 'Guard', stypeId: 0 }, { id: 3, name: 'Fire', stypeId: 1, iconIndex: 64, mpCost: 5 },
        { id: 4, name: 'Dash', stypeId: 1, iconIndex: 70, tpCost: 10 }, { id: 5, name: 'Heal', stypeId: 1, iconIndex: 72, mpCost: 8 }],
    items: [null, { id: 1, name: 'Potion', itypeId: 1, iconIndex: 176 }],
    states: [null, { id: 1, name: 'KO', iconIndex: 1 }, { id: 2, name: 'Poison', iconIndex: 2 }]
};

function loadRuntime({ system = {}, interfaces = [] } = {}) {
    let bitmaps = 0;
    class Bitmap {
        constructor(width, height) { bitmaps++; this.width = width; this.height = height; this.context = fakeContext(); this.clears = 0; }
        clear() { this.clears++; this.context.calls.fillText.length = 0; }
        fillAll() {}
        isReady() { return true; }
    }
    function Window_Base() { this.initialize(...arguments); }
    Window_Base.prototype.initialize = function(rect) {
        Object.assign(this, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: true, alpha: 1, children: [], parent: null });
        this.updatePadding();
        this.createContents();
    };
    Window_Base.prototype.updatePadding = function() { this.padding = 12; };
    Window_Base.prototype.contentsWidth = function() { return this.width - this.padding * 2; };
    Window_Base.prototype.contentsHeight = function() { return this.height - this.padding * 2; };
    Window_Base.prototype.createContents = function() { this.contents = new Bitmap(this.contentsWidth(), this.contentsHeight()); };
    Window_Base.prototype.update = function() {};
    Window_Base.prototype.addChild = function(child) { this.children.push(child); child.parent = this; };
    Window_Base.prototype.destroy = function() { this.destroyed = true; };
    let sprites = 0;
    class Sprite {
        constructor(bitmap) {
            sprites++;
            Object.assign(this, { bitmap, x: 0, y: 0, alpha: 1, opacity: 255, rotation: 0, visible: true, parent: null, children: [], tint: 0xffffff, frame: null });
            this.anchor = { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; } };
            this.scale = { x: 1, y: 1, set(x, y) { this.x = x; this.y = y === undefined ? x : y; } };
        }
        setFrame(x, y, width, height) { this.frame = [x, y, width, height]; }
        addChild(child) { this.children.push(child); child.parent = this; }
        addChildAt(child, index) { this.children.splice(index, 0, child); child.parent = this; }
        removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; }
        destroy() { this.destroyed = true; }
    }
    const stub = () => { const C = function() {}; C.prototype.initialize = function() {}; return C; };
    const SceneBattle = stub();
    SceneBattle.prototype.createDisplayObjects = function() { this.built = (this.built || 0) + 1; };
    SceneBattle.prototype.update = function() { this.frames = (this.frames || 0) + 1; };
    for (const name of ['isTimeActive', 'needsInputWindowChange', 'onEnemyCancel', 'onActorCancel', 'onSkillOk', 'onSkillCancel', 'commandSkill']) SceneBattle.prototype[name] = function() { return true; };
    const layer = { x: 0, y: 0, children: [], addChildAt(child, index) { this.children.splice(index, 0, child); child.parent = this; },
        removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; } };
    const listeners = {};
    const sandbox = {
        console, location: { search: '' }, nw: { App: { argv: [] } }, process: { platform: 'linux' }, require: () => ({ existsSync: () => false }),
        Rectangle: class { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); } },
        Point: class { constructor(x, y) { this.x = x; this.y = y; } },
        Utils: { isNwjs: () => true }, Bitmap, Sprite, Window_Base, Window_Selectable: stub(),
        Scene_MenuBase: stub(), Scene_Boot: stub(), Scene_Map: stub(), Scene_Battle: SceneBattle, Scene_Title: stub(), Scene_Menu: stub(), Scene_Status: stub(),
        Scene_GameEnd: stub(), Scene_Options: stub(), Scene_Save: stub(), Scene_Load: stub(),
        TouchInput: { isTriggered: () => false, x: 0, y: 0 }, BattleManager: { actor: () => null, isTpb: () => false },
        Graphics: { width: 1280, height: 720, boxWidth: 1280, boxHeight: 720 },
        DataManager: { isTitleSkip: () => false }, ConfigManager: { save() {} }, PluginManager: { registerCommand() {} },
        SceneManager: { _stack: [], _scene: null, push() {}, goto() {} },
        ColorManager: new Proxy({}, { get: (_, key) => () => '#' + String(key).length.toString(16).padStart(6, '0') }),
        TextManager: { levelA: 'Lv', hpA: 'HP', mpA: 'MP', tpA: 'TP' },
        ImageManager: { iconWidth: 32, faceWidth: 144, loadFace: () => new Bitmap(576, 288), loadCharacter: () => new Bitmap(576, 384), loadSystem: () => new Bitmap(512, 640) },
        Input: { keyMapper: { 49: 'hotbar1', 50: 'hotbar2', 51: 'hotbar3', 52: 'hotbar4' } },
        ReactorEvents: { on(name, fn) { (listeners[name] || (listeners[name] = [])).push(fn); }, off(name, fn) { listeners[name] = (listeners[name] || []).filter(entry => entry !== fn); },
            emit(name, payload) { for (const fn of listeners[name] || []) fn(payload); } },
        ReactorFight: { stockActionHud: undefined },
        $dataSystem: Object.assign({ variables: [], optDisplayTp: true }, system),
        $dataSkills: database.skills, $dataItems: database.items,
        $gameSystem: { mainFontFace: () => 'test, sans-serif', windowPadding: () => 12, windowOpacity: () => 192 },
        $gameMap: { mapId: () => 1 }, $gameSwitches: { value: () => false }, $gameVariables: { value: () => 0 },
        $gameActors: { actor: () => null }, $gameParty: { members: () => [], inBattle: () => false, numItems: () => 3 },
        $gamePlayer: { isDashing: () => false, isMoving: () => false },
        XMLHttpRequest: class { open() {} send() {} overrideMimeType() {} }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(read('runtime/reactor_ui_fight.js'), sandbox);
    vm.runInContext(read('runtime/reactor_ui_action.js'), sandbox);
    vm.runInContext(read('runtime/reactor_ui.js'), sandbox);
    sandbox.$dataUserInterfaces = interfaces;
    sandbox.__layer = layer;
    sandbox.__listeners = listeners;
    sandbox.__sprites = () => sprites;
    sandbox.__bitmaps = () => bitmaps;
    sandbox.__scene = { _windowLayer: layer, children: [layer], addWindow(window) { layer.children.push(window); },
        addChildAt(child, index) { this.children.splice(index, 0, child); child.parent = this; }, removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; } };
    sandbox.__battleScene = () => Object.assign(new SceneBattle(), { _windowLayer: layer, addWindow(window) { layer.children.push(window); } });
    return sandbox;
}

const anchors = { topLeft: [0, 0], top: [0.5, 0], topRight: [1, 0], center: [0.5, 0.5], bottomLeft: [0, 1], bottom: [0.5, 1], bottomRight: [1, 1] };
function overlaps(a, b) { return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height; }
function stockRects(width, height) {
    const rects = {};
    for (const node of Hud.stockNodes('flight', { width, height })) {
        const [ax, ay] = anchors[node.anchor];
        rects[node.name] = { x: Math.round(width * ax - node.width * ax + node.x), y: Math.round(height * ay - node.height * ay + node.y), width: node.width, height: node.height };
    }
    return rects;
}

test('the runtime and the editor share one file; Flight is a third presentation with its own field, four nodes of its own and two shared', () => {
    assert.equal(read('editor/src/utils/ActionHud.js'), read('runtime/reactor_ui_action.js'));
    assert.deepEqual(Hud.MODES.flight, { role: 'flight', field: 'reactorFlightInterfaceId', name: 'Flight HUD' });
    assert.deepEqual([Hud.boundId({ reactorFlightInterfaceId: 12 }, 'flight'), Hud.boundId({ reactorActionInterfaceId: 12 }, 'flight')], [12, 0]);
    assert.deepEqual(Hud.FLIGHT_TYPES, ['flightReticle', 'flightHull', 'flightTargets', 'flightRadar', 'flightWeapons']);
    for (const type of Hud.FLIGHT_TYPES) {
        assert.ok(Hud.isHudNode(type) && !Hud.isActionNode(type) && Hud.fitsMode(type, 'flight') && !Hud.fitsMode(type, 'action'), type);
        const defaults = Hud.defaultProps(type);
        assert.deepEqual([defaults.width, defaults.height, defaults.fill], [...Hud.SIZES[type], 'none']);
        for (const [key, kind, label, value] of Hud.SETTINGS[type]) {
            assert.ok(['select', 'check', 'number', 'color'].includes(kind) && typeof label === 'string' && label, `${type}.${key}`);
            assert.deepEqual(defaults[key], value);
        }
        assert.deepEqual(Hud.normalizeProps({}, type), Object.assign(Object.fromEntries(Hud.SETTINGS[type].map(setting => [setting[0], setting[3]])), { actionLabels: {} }));
    }
    // What a Flight HUD holds besides its own: Damage Marks and Action Text, and none of the Action HUD's panels.
    assert.deepEqual(Hud.NODE_TYPES.filter(type => Hud.fitsMode(type, 'flight')), ['actionDamage', 'actionInfo']);
    assert.ok(Hud.NODE_TYPES.every(type => Hud.fitsMode(type, 'action') && Hud.fitsMode(type, 'firstPerson')));
    const radar = Hud.normalizeProps({ radarStyle: 'cube', radarRange: 99999, radarTurn: 'west', radarBlips: 1, enemyColor: 'red', radarRim: 0, actionLabels: { speed: 'SPD', x: 'y' } }, 'flightRadar');
    assert.deepEqual([radar.radarStyle, radar.radarRange, radar.radarTurn, radar.radarBlips, radar.enemyColor, radar.radarRim], ['disc', 2000, 'heading', 4, Hud.ENEMY_COLOR, false]);
    assert.deepEqual(radar.actionLabels, { speed: 'SPD' });
    assert.equal(Hud.label({ actionLabels: {} }, 'altitude'), 'Altitude');
});

test('the stock Flight HUD keeps every node on the screen and off the middle, at 640x480 to 1920x1080', () => {
    for (const [width, height] of [[640, 480], [816, 624], [1024, 768], [1280, 720], [1920, 1080]]) {
        const rects = stockRects(width, height), at = `${width}x${height}`;
        for (const [name, rect] of Object.entries(rects)) assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width && rect.y + rect.height <= height, `${at}: ${name} leaves the screen`);
        const reticle = rects.Reticle;
        assert.deepEqual([reticle.x + reticle.width / 2, reticle.y + reticle.height / 2], [width / 2, height / 2]);
        const middle = { x: width * 0.3, y: height * 0.22, width: width * 0.4, height: height * 0.56 };
        const panels = ['Hull and Flight', 'Radar', 'Weapons', 'Targets', 'Objective', 'Notices'];
        for (const name of panels) assert.ok(!overlaps(rects[name], middle), `${at}: ${name} covers the middle`);
        for (const a of panels) for (const b of panels) if (a < b) assert.ok(!overlaps(rects[a], rects[b]), `${at}: ${a} on ${b}`);
        assert.ok(rects.Radar.width === rects.Radar.height && rects.Radar.width >= 150, `${at}: the radar is a square big enough to read`);
        assert.deepEqual([rects.Damage.width, rects.Damage.height], [width, height]);
    }
    const record = Hud.stockRecord('flight', { width: 1280, height: 720 });
    assert.deepEqual([record.name, record.mode, record.stock, record.roles], ['Flight HUD', 'flight', 'flight', ['flight']]);
    assert.ok(record.nodes.every(node => Hud.fitsMode(node.type, 'flight')), 'only nodes a Flight HUD draws');
});

test('no stock map HUD draws under the map name, which shows at the top left as a map is entered (a 360-wide window, a line high)', () => {
    for (const mode of ['action', 'firstPerson', 'flight']) {
        for (const [width, height] of [[640, 480], [816, 624], [1024, 768], [1280, 720], [1920, 1080]]) {
            const band = { x: 0, y: 0, width: 360, height: 60 };
            for (const node of Hud.stockNodes(mode, { width, height })) {
                if (node.name === 'Damage' || node.name === 'Reticle' || node.name === 'Crosshair' || node.name === 'Enemy Bars') continue;
                const [ax, ay] = anchors[node.anchor];
                const rect = { x: Math.round(width * ax - node.width * ax + node.x), y: Math.round(height * ay - node.height * ay + node.y), width: node.width, height: node.height };
                assert.ok(!overlaps(rect, band), `${mode} ${width}x${height}: ${node.name} under the map name`);
            }
        }
    }
    // A taller window (a larger line or padding in System) moves them further down.
    const objective = nodes => nodes.find(node => node.name === 'Objective').y;
    assert.ok(objective(Hud.stockNodes('flight', { width: 1280, height: 720, mapNameHeight: 90 })) > objective(Hud.stockNodes('flight', { width: 1280, height: 720 })));
});

test('the radar puts a craft ahead, behind, to the side, above and below where it should be, in each style and turn', () => {
    const heading = Hud.radarHeading(0, 0, -1, 0, 0, {});
    assert.deepEqual(heading, { hx: 0, hz: -1 }, 'nose north');
    const node = Object.assign(Hud.defaultProps('flightRadar'), { radarRange: 100 });
    const layout = Hud.radarLayout(node, 220, 220, {});
    const at = (dx, dy, dz, style = 'disc', head = heading, turn = 'heading') => {
        const n = Object.assign({}, node, { radarStyle: style, radarTurn: turn });
        const l = Hud.radarLayout(n, 220, 220, {}), rel = Hud.radarRelative(n, dx, dy, dz, head, {});
        return Hud.radarPoint(n, l, rel.r, rel.f, rel.u, {});
    };
    const { cx, cy } = layout;
    // Ahead is up the radar, behind down it, east (to the right of a ship flying north) right.
    assert.ok(at(0, 0, -50).y < cy - 5 && Math.abs(at(0, 0, -50).x - cx) < 1e-9);
    assert.ok(at(0, 0, 50).y > cy + 5);
    assert.ok(at(50, 0, 0).x > cx + 5 && Math.abs(at(50, 0, 0).y - cy) < 1e-9);
    assert.ok(at(-50, 0, 0).x < cx - 5);
    // The disc: a height line from the plane; above is drawn over its foot, below under it.
    const above = at(0, 30, -50), below = at(0, -30, -50);
    assert.ok(above.y < above.baseY && below.y > below.baseY && above.baseY === below.baseY);
    assert.equal(above.height, 0);
    // Flat: no height on the picture, a tick says above or below; level within a few tiles.
    assert.deepEqual([at(0, 30, -50, 'flat').height, at(0, -30, -50, 'flat').height, at(0, 2, -50, 'flat').height], [1, -1, 0]);
    assert.equal(at(0, 30, -50, 'flat').y, at(0, -30, -50, 'flat').y);
    // The globe: the far side (ahead and under) dimmer than the near side (behind and over).
    assert.ok(at(0, -20, -60, 'globe').depth > 0.5 && at(0, 20, 60, 'globe').depth < 0.5);
    // Past the range: pinned to the rim, and only an enemy is shown there (when the node asks).
    const far = at(0, 0, -400);
    assert.equal(far.edge, 1);
    assert.ok(Math.abs(cy - far.y - layout.radius * layout.squash) < 1e-6);
    assert.deepEqual([Hud.radarShows(node, Hud.SIDE.enemy, 1, true), Hud.radarShows(node, Hud.SIDE.neutral, 1, true), Hud.radarShows(Object.assign({}, node, { radarRim: false }), Hud.SIDE.enemy, 1, true)], [true, false, false]);
    assert.deepEqual([Hud.radarShows(node, Hud.SIDE.prop, 0, true), Hud.radarShows(node, Hud.SIDE.prop, 0, false), Hud.radarShows(Object.assign({}, node, { radarProps: 'all' }), Hud.SIDE.prop, 0, false)], [true, false, true]);
    // Turned with the ship: flying east, a craft to the east is ahead; north up, it is to the right whatever the heading.
    const east = Hud.radarHeading(1, 0, 0, 0, 0, {});
    assert.ok(at(50, 0, 0, 'disc', east).y < cy - 5 && Math.abs(at(50, 0, 0, 'disc', east).x - cx) < 1e-9);
    assert.ok(at(50, 0, 0, 'disc', east, 'north').x > cx + 5);
    // Nose straight up, its top pointing south (it pitched up from flying north): the heading is still north.
    const up = Hud.radarHeading(0, 1, 0, 0, 1, {});
    assert.ok(Math.abs(up.hx) < 1e-9 && Math.abs(up.hz + 1) < 1e-9);
    // A map edge: a chord of the rim, both ends on it; past the range, none.
    const chord = {};
    assert.equal(Hud.radarChord(layout, 0, 1, 0.5, chord), true);
    for (const [x, y] of [[chord.x1, chord.y1], [chord.x2, chord.y2]]) assert.ok(Math.abs(((x - cx) / layout.radius) ** 2 + ((y - cy) / (layout.radius * layout.squash)) ** 2 - 1) < 1e-9);
    assert.ok(chord.y1 < cy && Math.abs(chord.y1 - chord.y2) < 1e-9, 'the edge ahead runs across the top half');
    assert.equal(Hud.radarChord(layout, 0, 1, 1.2, chord), false);
    // The ways up and down: a ring at their height (none on the flat scope, none out of range).
    const plane = {};
    assert.ok(Hud.radarPlane(node, layout, 40, plane) && plane.y < cy && plane.rx === layout.radius);
    assert.ok(Hud.radarPlane(Object.assign({}, node, { radarStyle: 'globe' }), layout, 60, plane) && plane.rx < layout.radius);
    assert.equal(Hud.radarPlane(node, layout, 140, plane), false);
    assert.equal(Hud.radarPlane(Object.assign({}, node, { radarStyle: 'flat' }), layout, 40, plane), false);
});

test('an arrow to a craft off the screen sits at the edge, pointing at it; the cursor reaches its share of the screen', () => {
    const out = {};
    assert.deepEqual(Hud.edgePoint(5000, 360, 1280, 720, 20, out), { x: 1260, y: 360, angle: 0 });
    Hud.edgePoint(640, -900, 1280, 720, 20, out);
    assert.deepEqual([out.x, out.y, out.angle], [640, 20, -Math.PI / 2]);
    Hud.edgePoint(-4000, 4000, 1280, 720, 20, out);
    assert.ok(out.y === 700 && out.x > 20 && out.x < 640);
    const node = Hud.defaultProps('flightReticle');
    assert.deepEqual(Hud.cursorAt(node, 1280, 720, 1, 0, {}), { x: 640 + 720 * 0.3, y: 360 });
    assert.deepEqual(Hud.cursorAt(Object.assign({}, node, { cursorReach: 50 }), 1280, 720, 0, -3, {}), { x: 640, y: 0 });
});

test('the flight nodes draw from a flight object: the hull\'s words, the target panel, the radar\'s blips', () => {
    const flight = Hud.sampleFlight({ enemies: database.enemies, vehicles: [null, { id: 1, name: 'Shuttle' }] }, { width: 1280, height: 720 });
    const hull = Hud.defaultProps('flightHull');
    let ctx = fakeContext();
    Hud.drawFlightHull(ctx, 340, 112, hull, flight, theme());
    const words = ctx.calls.fillText.map(call => call[0]);
    for (const word of ['Shuttle', 'HP', '720/1000', 'MP', 'Speed', '34', 'Throttle', '60%', 'Altitude', '42']) assert.ok(words.includes(word), `missing ${word} in ${words}`);
    ctx = fakeContext();
    Hud.drawFlightHull(ctx, 340, 112, Object.assign({}, hull, { showCraftName: false, showMp: false, showSpeed: false, showThrottle: false, actionLabels: { altitude: 'ALT' } }), Object.assign({}, flight, { hull: 0 }), theme());
    assert.deepEqual(ctx.calls.fillText.map(call => call[0]), ['ALT', '42'], 'no HP without a battler; a word of the maker\'s own');
    ctx = fakeContext();
    Hud.drawFlightTarget(ctx, 360, 54, Hud.defaultProps('flightTargets'), flight.marks[0], theme());
    assert.deepEqual(ctx.calls.fillText.map(call => call[0]), ['81', 'Bat']);
    // The radar: every blip it shows is a path; the two props are there on a map with no ground and gone when the node says none.
    const radar = Hud.defaultProps('flightRadar');
    const paths = node => { const c = fakeContext(); Hud.drawRadar(c, 220, 220, node, flight); return c.calls.paths; };
    assert.ok(paths(radar) > paths(Object.assign({}, radar, { radarProps: 'none' })));
    for (const radarStyle of Hud.RADAR_STYLES) assert.ok(paths(Object.assign({}, radar, { radarStyle })) > 10, radarStyle);
    for (const style of ['ring', 'cross', 'dot', 'chevrons', 'circle']) { const c = fakeContext(); Hud.drawFlightMark(c, 64, style, 28, '#ffffff', 2); assert.ok(c.calls.paths > 0, style); }
    const none = fakeContext(); Hud.drawFlightMark(none, 64, 'none', 28, '#ffffff', 2); assert.equal(none.calls.paths, 0);
});

test('the guns as rows: one weapon once with its count, rounds and magazines added, the reload the least done; a weapon no gun fires dimmed', () => {
    const guns = { n: 3, weapon: [2, 2, 1], on: [1, 1, 0], left: [12, 0, 0], magazine: [40, 40, 0], reload: [0, 0.25, 0], spread: [0.6, 0.6, 3], spare: [1], spareN: 1 };
    const flight = Hud.newFlight(), out = {};
    Hud.groupGuns(guns, database.weapons, flight, out);
    assert.equal(flight.armCount, 2);
    const [arm, spare] = flight.arms;
    assert.deepEqual([arm.name, arm.count, arm.left, arm.capacity, arm.reload, arm.spare], ['Rifle', 2, 12, 80, 0.25, 0]);
    assert.deepEqual([spare.name, spare.count, spare.capacity, spare.spare], ['Sword', 1, 0, 1]);
    assert.deepEqual(out, { reload: 0.25, spread: 0.6 }, 'a gun that does not fire adds no spread');
    const node = Hud.defaultProps('flightWeapons');
    const ctx = fakeContext();
    Hud.drawFlightWeapons(ctx, 240, 120, node, flight, theme());
    const words = ctx.calls.fillText.map(call => call[0]);
    for (const word of ['Rifle \u00d72', 'Reloading', '12', 'Sword']) assert.ok(words.includes(word), `missing ${word} in ${words}`);
    // The cursor is the crosshair: None leaves the markers and the ring alone; a kill is drawn apart from a hit.
    const look = Hud.cursorNode(Hud.defaultProps('flightReticle'), {});
    const paths = (changes, style) => { const c = fakeContext(); Hud.drawCrosshair(c, Hud.cursorBox(Hud.defaultProps('flightReticle')), Object.assign({}, look, style ? { crossStyle: style } : {}),
        Object.assign({ gap: 7, onTarget: 0, hit: 0, kill: 0, aiming: 0, reload: 0, sprinting: 0, ranged: 1 }, changes)); return c.calls.paths; };
    assert.ok(paths({ kill: 1 }) > paths({ hit: 1 }) && paths({ hit: 1 }) > paths({}));
    assert.equal(paths({}, 'none'), 0);
    assert.ok(paths({ hit: 1 }, 'none') > 0 && paths({ reload: 5 }, 'none') > 0);
    assert.equal(Hud.cursorGap(Hud.defaultProps('flightReticle'), 30), 30, 'the spread opens the cursor');
    assert.equal(Hud.cursorGap(Object.assign(Hud.defaultProps('flightReticle'), { showSpread: false }), 30), 7);
});

//-----------------------------------------------------------------------------
// The runtime.

/** A player flying the Shuttle north at (100, 40, 100) with an enemy ahead and a freighter to the east; a 3D view that projects simply. */
function flyingWorld(sandbox) {
    const ride = { _eventId: 1, _realX: 99.5, _realY: 99.5 };
    const own = { event: ride, battler: { hp: 800, mhp: 1000, mp: 0, mmp: 0, tp: 0, name: () => 'Shuttle' }, lift: 1, top: 60, size: 4, radius: 1.2, gun: { speed: 150 } };
    const pilot = { mode: 1, x: 100, alt: 45, z: 60, fx: 0, fy: 0, fz: 1, vel: 20 };
    const enemy = { event: { _eventId: 2, _rrPilot: pilot, _realX: 99.5, _realY: 59.5 }, hostile: true, lift: 1, radius: 1.2, size: 4, restY: 0,
        battler: { hp: 150, mhp: 200, name: () => 'Raider' }, unit: null };
    const freighter = { event: { _eventId: 3, _realX: 139.5, _realY: 99.5, _reactorAlt: 40 }, hostile: false, lift: 1, radius: 2, size: 8, restY: 0, battler: null, unit: null };
    const crafts = [own, enemy, freighter];
    sandbox.$gamePlayer = { _vehicleType: 'reactor', _rrFree: 1, _rrDrive: { fly: 1, v: 30, thr: 0.5, alt: 40, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0 }, isDashing: () => false, isMoving: () => false };
    // Two guns firing one weapon (a magazine of 40, the second reloading), as reactor_vehicles_combat.js hands them over.
    const guns = { left: [31, 0], reload: [0, 0.5] };
    const Combat = { crafts: () => crafts, BOLT_SPEED: 150, feedback: { hits: 0, kills: 0 },
        newGunsView: () => ({ n: 0, weapon: new Int32Array(8), left: new Int32Array(8), magazine: new Int32Array(8), reload: new Float64Array(8), spread: new Float64Array(8), on: new Uint8Array(8), spare: new Int32Array(8), spareN: 0, firing: false }),
        playerGuns(out) {
            out.n = 2;
            for (let i = 0; i < 2; i++) { out.weapon[i] = 2; out.magazine[i] = 40; out.left[i] = guns.left[i]; out.reload[i] = guns.reload[i]; out.spread[i] = 0.6; out.on[i] = 1; }
            out.spareN = 1; out.spare[0] = 1;
            return out;
        } };
    sandbox.ReactorVehicles = { ridden: () => ride, Drive: { aim: { x: 0.2, y: -0.1 } }, Combat };
    sandbox.$dataWeapons = database.weapons;
    sandbox.$dataMap = { width: 240, height: 240, reactor3d: { space: true, props: [{ name: 'Rock', x: 120, y: 100, z: 50, size: 10, scale: 1 }] } };
    sandbox.$gameMap = { mapId: () => 13, _mapId: 13, isLoopHorizontal: () => false, isLoopVertical: () => false };
    sandbox.$gameMessage = { isBusy: () => false };
    const camera = {};
    sandbox.Reactor3D = {
        viewport: () => ({ camera: () => camera }),
        projectToScreen(cam, x, y, z, out) { out.x = 640 + (x - 100) * 12; out.y = 360 - (y - 41) * 12; out.visible = z < 100; return out; },
        levelsOf: () => ({ below: { map: 14 } }), levelMiddle: () => -60, neighborsOf: () => ({ north: { map: 12 } })
    };
    sandbox.SceneManager._scene = sandbox.__scene;
    return { ride, own, pilot, enemy, crafts, guns, Combat };
}

test('the Flight HUD is up while the player flies freely, in place of the Action HUD, and says so to the ride\'s sights and the dogfight\'s bars', () => {
    const sandbox = loadRuntime();
    const UI = sandbox.ReactorUI, scene = sandbox.__scene;
    UI.updateFlightScene(scene);
    assert.equal(scene._reactorFlightHud, null);
    const world = flyingWorld(sandbox);
    assert.equal(UI.flightNow(), world.ride);
    assert.equal(UI.actionNow(), null, 'no Action HUD while flying');
    UI.updateFlightScene(scene);
    const hud = scene._reactorFlightHud;
    assert.ok(hud && UI.flightHudShown());
    assert.deepEqual([hud._interface.mode, hud._interface.name], ['flight', 'Flight HUD']);
    assert.deepEqual(Array.from(hud._nodeWindows, window => window.node().type), ['actionInfo', 'actionInfo']);
    assert.deepEqual(Array.from(hud._actionNodes, entry => entry.node.type), ['actionDamage', 'flightReticle', 'flightTargets', 'flightHull', 'flightRadar', 'flightWeapons']);
    assert.equal(UI.flightReach(), 0.3);
    for (let i = 0; i < 30; i++) UI.updateFlightScene(scene);
    const data = hud._flight, view = type => hud._actionNodes.find(entry => entry.node.type === type).view;
    assert.deepEqual([data.hp, data.mhp, data.speed, data.alt, data.markCount, data.target, data.name], [800, 1000, 30, 40, 1, 0, 'Shuttle']);
    assert.deepEqual([data.edges[2], data.open[2], data.down], [100, 1, 100], 'the north edge leads to another map; the way down 100 tiles under');
    // The enemy ahead is on the radar above the middle; the freighter to the right; the rock too (a map with no ground).
    assert.equal(data.blipCount, 3);
    const radar = view('flightRadar'), shown = radar.blips.filter(blip => blip.visible);
    assert.equal(shown.length, 3);
    assert.ok(shown[0].y < radar.layout.cy && shown[1].x > radar.layout.cx);
    assert.deepEqual(shown[0].frame.slice(0, 2), [0, 4 * radar.cell], 'the target enemy wears the ringed blip');
    // The mark over it, its bar at its HP, the cursor where the aim has it, the lead mark ahead of the enemy.
    const targets = view('flightTargets');
    assert.ok(targets.items[0].corners.every(corner => corner.visible) && !targets.items[1].corners[0].visible && targets.focus.visible);
    // The corners round the craft as it is drawn: its middle at 640, 5 tiles over the ship (300), its top a radius (1.2 tiles, 12 px a tile) over that.
    const half = Hud.markHalf(Hud.defaultProps('flightTargets'), 1.2 * 12, 720);
    assert.deepEqual(Array.from(targets.items[0].corners, corner => corner.x + ',' + corner.y), [[640 - half, 300 - half], [640 + half, 300 - half], [640 + half, 300 + half], [640 - half, 300 + half]].map(p => p.join(',')));
    assert.equal(view('flightReticle').cursor.x, Math.round(640 + 0.2 * 0.3 * 720));
    assert.ok(targets.lead.visible);
    // The guns: one row, two guns, the rounds of both, the second reloading (the cursor's ring); the spare weapon dimmed under it.
    assert.deepEqual([data.armCount, data.arms[0].name, data.arms[0].count, data.arms[0].left, data.arms[0].capacity, data.arms[1].spare], [2, 'Rifle', 2, 31, 80, 1]);
    assert.equal(data.cross.reload, 1 + Math.floor(0.5 * 12));
    const weapons = view('flightWeapons').sprite.bitmap.context.calls.fillText.map(call => call[0]);
    assert.ok(weapons.includes('Rifle \u00d72') && weapons.includes('Reloading'), weapons.join('|'));
    // A hit, then a kill: each marker for a moment, the cursor drawn again for each.
    const cursor = view('flightReticle').cursor.bitmap, drawn = cursor.clears;
    world.Combat.feedback.hits++;
    UI.updateFlightScene(scene);
    assert.deepEqual([data.cross.hit, data.cross.kill], [1, 0]);
    world.Combat.feedback.kills++;
    UI.updateFlightScene(scene);
    assert.equal(data.cross.kill, 1);
    for (let i = 0; i < UI.FLIGHT_KILL_FRAMES; i++) UI.updateFlightScene(scene);
    assert.deepEqual([data.cross.hit, data.cross.kill], [0, 0]);
    assert.ok(cursor.clears >= drawn + 3, 'drawn again for the hit, the kill and after');
    // The cursor over the enemy craft: the target color.
    assert.equal(data.cross.onTarget, 0);
    sandbox.ReactorVehicles.Drive.aim.x = 0; sandbox.ReactorVehicles.Drive.aim.y = (300 - 360) / (0.3 * 720);
    UI.updateFlightScene(scene);
    assert.equal(data.cross.onTarget, 1);
    // A battle on the map that is not in the air (Tactical, aboard): its own HUD, not this one.
    sandbox.$gameFight = { _active: true, _air: null, isHere: () => true };
    assert.equal(UI.flightNow(), null);
    sandbox.$gameFight._air = { craft: 1 };
    assert.equal(UI.flightNow(), world.ride, 'a battle in the air keeps it');
    sandbox.$gameFight = null;
    // Flying/driving stops: the HUD goes, and the sights come back.
    sandbox.$gamePlayer._rrFree = 0;
    sandbox.$gamePlayer._rrDrive.fly = 0;
    UI.updateFlightScene(scene);
    assert.equal(scene._reactorFlightHud, null);
    assert.equal(UI.flightHudShown(), false);
    assert.deepEqual([sandbox.__layer.children.length, scene.children.length], [0, 1]);
});

test('a frame of the Flight HUD makes nothing: no sprite, no picture; the hull is drawn again a few times a second at most', () => {
    const sandbox = loadRuntime();
    const UI = sandbox.ReactorUI, scene = sandbox.__scene;
    const world = flyingWorld(sandbox);
    for (let i = 0; i < 10; i++) UI.updateFlightScene(scene);
    const sprites = sandbox.__sprites(), bitmaps = sandbox.__bitmaps();
    const hull = scene._reactorFlightHud._actionNodes.find(entry => entry.node.type === 'flightHull').view.sprite.bitmap;
    const before = hull.clears;
    for (let i = 0; i < 120; i++) {
        // Everything moves: the ride speeds up and turns, the enemy closes and is hit, the cursor wanders.
        const d = sandbox.$gamePlayer._rrDrive;
        d.v += 0.37; d.alt += 0.11; d.fx = Math.sin(i * 0.02); d.fz = -Math.cos(i * 0.02);
        world.pilot.z += 0.2; world.pilot.x += Math.sin(i * 0.1);
        if (i % 30 === 0) world.enemy.battler.hp -= 10;
        sandbox.ReactorVehicles.Drive.aim.x = Math.sin(i * 0.05) * 0.8;
        UI.updateFlightScene(scene);
    }
    assert.equal(sandbox.__sprites(), sprites, 'no sprite made after the first frames');
    assert.equal(sandbox.__bitmaps(), bitmaps, 'no picture made after the first frames');
    const redraws = hull.clears - before;
    assert.ok(redraws > 5 && redraws <= 120 / UI.FLIGHT_REDRAW + 1, `the hull drawn ${redraws} times in 120 frames`);
    // Hit: the low-HP edge and the pulse come from the hull.
    world.own.battler.hp = 100;
    UI.updateFlightScene(scene);
    assert.equal(scene._reactorFlightHud._flight.damage.pulse, 1);
});

test('a bound Flight HUD record is drawn in place of the stock one; one that is not a Flight HUD is not', () => {
    const record = Object.assign({ id: 12 }, Hud.stockRecord('flight', { width: 1280, height: 720 }));
    record.nodes = record.nodes.filter(node => node.type !== 'flightRadar');
    record.nodes.push(Object.assign({ id: 50, type: 'actionVitals', name: 'Vitals', parent: 0, anchor: 'topLeft', x: 0, y: 0, opacity: 255, visible: { type: 'always' } }, Hud.defaultProps('actionVitals')));
    const sandbox = loadRuntime({ system: { reactorFlightInterfaceId: 12 }, interfaces: [null, ...Array(11).fill(null), record] });
    flyingWorld(sandbox);
    const UI = sandbox.ReactorUI, scene = sandbox.__scene;
    UI.updateFlightScene(scene);
    const hud = scene._reactorFlightHud;
    assert.equal(hud._interface.id, 12);
    assert.ok(!hud._actionNodes.some(entry => entry.node.type === 'flightRadar'));
    assert.ok(!hud._nodeWindows.some(window => window.node().type === 'actionVitals'), 'an Action panel is nothing in a Flight HUD');
    for (let i = 0; i < 5; i++) UI.updateFlightScene(scene);
    const other = loadRuntime({ system: { reactorFlightInterfaceId: 12 }, interfaces: [null, ...Array(11).fill(null), Object.assign({}, record, { mode: 'action' })] });
    flyingWorld(other);
    other.ReactorUI.updateFlightScene(other.__scene);
    assert.equal(other.__scene._reactorFlightHud._interface.name, 'Flight HUD', 'a record of another presentation: the stock layout');
});

//-----------------------------------------------------------------------------
// The editor and the Demo.

test('the editor offers Flight as a presentation and a role, its nodes in a Flight HUD alone, and its stock layout', () => {
    for (const type of Hud.FLIGHT_TYPES) {
        assert.ok(Editor.NODE_TYPES.includes(type) && Editor.isActionNode(type) && Editor.isFlightNode(type), type);
        const node = Editor.defaultNode(type, 4);
        assert.deepEqual([node.id, node.type, node.width, node.height, node.fill], [4, type, Hud.SIZES[type][0], Hud.SIZES[type][1], 'none']);
    }
    assert.ok(Editor.HUD_MODES.includes('flight'));
    assert.deepEqual(Editor.REPLACEMENT_ROLES.find(role => role[0] === 'flight'), ['flight', 'Flight', 'reactorFlightInterfaceId']);
    assert.deepEqual([Editor.actionFitsMode('flightRadar', 'flight'), Editor.actionFitsMode('flightRadar', 'action'), Editor.actionFitsMode('actionVitals', 'flight'), Editor.actionFitsMode('actionInfo', 'flight')], [true, false, false, true]);
    assert.equal(Stock.KINDS[Stock.KINDS.length - 1], 'flight', 'appended: earlier baselines keep their ids');
    const built = Stock.buildOne('flight', { system: database.system });
    assert.deepEqual(built.nodes, Hud.stockNodes('flight', { width: 1280, height: 720 }));
    const editor = new Editor({ data: database }, null, null, null);
    editor.current = { mode: 'flight' };
    assert.deepEqual(['menu', 'action', 'flight'].filter(role => editor.roleFitsMode(role)), ['flight']);
    const record = editor.normalizeInterface(JSON.parse(JSON.stringify(Object.assign({ id: 12 }, built))));
    assert.deepEqual([record.mode, record.nodes.length, record.roles], ['flight', 8, ['flight']]);
});

test('the editor canvas draws the Flight HUD with the game\'s own drawing', () => {
    const editor = new Editor({ data: Object.assign({}, database, { vehicles: [null, { id: 1, name: 'Shuttle' }] }) }, null, null, null);
    editor._t = text => text;
    const record = editor.normalizeInterface(Object.assign({ id: 12 }, Hud.stockRecord('flight', { width: 1280, height: 720 })));
    editor.current = record;
    editor.scale = 1;
    editor.ctx = fakeContext();
    editor.skin = { image: null };
    editor.image = () => ({ image: null, failed: true });
    editor.drawSurface = () => {};
    const draw = name => {
        editor.ctx.calls.fillText.length = 0;
        const before = editor.ctx.calls.paths, node = record.nodes.find(entry => entry.name === name);
        editor.drawActionNode(node, { x: 0, y: 0, width: node.width, height: node.height });
        return { words: editor.ctx.calls.fillText.map(call => call[0]), paths: editor.ctx.calls.paths - before };
    };
    assert.ok(['Shuttle', 'Speed', 'Throttle', 'Altitude'].every(word => draw('Hull and Flight').words.includes(word)));
    assert.ok(draw('Targets').words.includes('Bat') && draw('Targets').paths > 3);
    assert.ok(draw('Radar').paths > 10 && draw('Reticle').paths > 2);
    assert.deepEqual(draw('Objective').words, ['Defeat all enemies']);
    record.mode = 'action';
    assert.deepEqual(draw('Radar').words, [], 'outside a Flight HUD: an outline alone');
});

test('the Demo lists its three map HUDs in Database > User Interfaces, bound in System', () => {
    const list = JSON.parse(read('template/Demo/data/UserInterfaces.json'));
    const system = JSON.parse(read('template/Demo/data/System.json'));
    const bound = [['reactorActionInterfaceId', 'Action HUD', 'action'], ['reactorFirstPersonInterfaceId', 'First Person HUD', 'firstPerson'], ['reactorFlightInterfaceId', 'Flight HUD', 'flight']];
    for (const [field, name, mode] of bound) {
        const record = list[system[field]];
        assert.ok(record, field);
        assert.deepEqual([record.id, record.name, record.mode, record.stock, record.roles], [system[field], name, mode, mode, [mode]]);
        assert.deepEqual(record.design, { width: system.advanced.screenWidth, height: system.advanced.screenHeight });
        assert.ok(record.nodes.length >= 7 && record.nodes.every(node => Hud.fitsMode(node.type, mode) || !Hud.isHudNode(node.type)), name);
    }
    // One record a line, as the editor writes the list.
    assert.equal(read('template/Demo/data/UserInterfaces.json').split('\n').length, list.length + 2);
});
