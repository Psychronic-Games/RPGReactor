'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const Hud = require('../../runtime/reactor_ui_action.js');
const Stock = require('../src/utils/StockInterfaces.js');
const Editor = require('../src/database/DatabaseUserInterfaceEditor.js');

function loadRuntime({ system = {}, interfaces = [], vehicles = [], ride = null, drive = null, armed = false, vehicleType = 'reactor' } = {}) {
    class Bitmap {
        constructor(w, h) { this.width = w; this.height = h; this.context = new Proxy({}, { get: (_, k) => k === 'measureText' ? t => ({ width: String(t).length * 8 }) : () => {} }); }
        clear() {} fillAll() {} isReady() { return true; }
    }
    function Window_Base() { this.initialize(...arguments); }
    Window_Base.prototype.initialize = function(rect) { Object.assign(this, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: true, alpha: 1, children: [] }); this.padding = 12; this.contents = new Bitmap(Math.max(1, rect.width - 24), Math.max(1, rect.height - 24)); };
    Window_Base.prototype.contentsWidth = function() { return Math.max(1, this.width - 24); };
    Window_Base.prototype.contentsHeight = function() { return Math.max(1, this.height - 24); };
    Window_Base.prototype.update = function() {};
    Window_Base.prototype.addChild = function(c) { this.children.push(c); c.parent = this; };
    Window_Base.prototype.addInnerChild = function(c) { this.children.push(c); c.parent = this; };
    Window_Base.prototype.destroy = function() { this.destroyed = true; };
    Window_Base.prototype.textSizeEx = function(t) { return { width: String(t || '').length * 8, height: 24 }; };
    Window_Base.prototype.drawTextEx = function() {};
    Window_Base.prototype.drawText = function() {};
    Window_Base.prototype.resetFontSettings = function() {};
    Window_Base.prototype.changeTextColor = function() {};
    Window_Base.prototype.resetTextColor = function() {};
    Window_Base.prototype.changeOutlineColor = function() {};
    Window_Base.prototype.convertEscapeCharacters = function(t) { return String(t || ''); };
    Window_Base.prototype.lineHeight = function() { return 36; };
    class Sprite {
        constructor(bitmap) { Object.assign(this, { bitmap, x: 0, y: 0, alpha: 1, opacity: 255, rotation: 0, visible: true, children: [], tint: 0xffffff }); this.anchor = { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; } }; this.scale = { x: 1, y: 1, set(x, y) { this.x = x; this.y = y === undefined ? x : y; } }; }
        addChild(c) { this.children.push(c); c.parent = this; }
        addChildAt(c, i) { this.children.splice(i, 0, c); c.parent = this; }
        removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parent = null; }
        destroy() { this.destroyed = true; }
    }
    const stub = () => { const C = function() {}; C.prototype.initialize = function() {}; return C; };
    const layer = { x: 0, y: 0, children: [], addChildAt(c, i) { this.children.splice(i, 0, c); c.parent = this; }, removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); } };
    const scene = { _windowLayer: layer, children: [layer], addWindow(w) { layer.children.push(w); }, addChildAt(c, i) { this.children.splice(i, 0, c); }, removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); } };
    const state = { ride, drive, armed, vehicleType };
    const sandbox = {
        console, location: { search: '' }, nw: { App: { argv: [] } }, process: { platform: 'linux' }, require: () => ({ existsSync: () => false }),
        Rectangle: class { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); } },
        Point: class { constructor(x, y) { this.x = x; this.y = y; } },
        Utils: { isNwjs: () => true }, Bitmap, Sprite, Window_Base, Window_Selectable: stub(),
        Scene_MenuBase: stub(), Scene_Boot: stub(), Scene_Map: stub(), Scene_Battle: stub(), Scene_Title: stub(), Scene_Menu: stub(), Scene_Status: stub(),
        Scene_GameEnd: stub(), Scene_Options: stub(), Scene_Save: stub(), Scene_Load: stub(),
        TouchInput: { isTriggered: () => false, x: 0, y: 0 }, BattleManager: { actor: () => null, isTpb: () => false },
        Graphics: { width: 1280, height: 720, boxWidth: 1280, boxHeight: 720 },
        DataManager: { isTitleSkip: () => false }, ConfigManager: { save() {} }, PluginManager: { registerCommand() {} },
        SceneManager: { _stack: [], _scene: scene, push() {}, goto() {} },
        ColorManager: new Proxy({}, { get: (_, k) => () => '#' + String(k).length.toString(16).padStart(6, '0') }),
        TextManager: { levelA: 'Lv', hpA: 'HP', mpA: 'MP', tpA: 'TP' },
        ImageManager: { iconWidth: 32, faceWidth: 144, loadFace: () => new Bitmap(576, 288), loadCharacter: () => new Bitmap(576, 384), loadSystem: () => new Bitmap(512, 640) },
        Input: { keyMapper: {} },
        ReactorEvents: { on() {}, off() {}, emit() {} },
        ReactorFight: { stockActionHud: undefined },
        ReactorVehicles: {
            ridden: () => state.ride,
            type: id => vehicles[id] || null,
            seatsOf: r => (vehicles[r && r._rrVehicle] && vehicles[r._rrVehicle].seats) || 1,
            Combat: { isArmed: () => state.armed, crafts: () => [] }
        },
        $dataSystem: Object.assign({ variables: [], optDisplayTp: true, reactorFlightInterfaceId: 12 }, system),
        $dataReactorVehicles: vehicles,
        $dataUserInterfaces: interfaces,
        $dataSkills: [], $dataItems: [], $dataWeapons: [],
        $gameSystem: { mainFontFace: () => 'test', mainFontSize: () => 24, windowPadding: () => 12, windowOpacity: () => 192 },
        $gameMap: { mapId: () => 1 }, $gameSwitches: { value: () => false }, $gameVariables: { value: () => 0 },
        $gameActors: { actor: () => null }, $gameParty: { members: () => [{}, {}], leader: () => ({ name: () => 'Hero', hp: 500, mhp: 500, mp: 30, mmp: 50, tp: 10 }), inBattle: () => false },
        $gamePlayer: {
            get _vehicleType() { return state.vehicleType; },
            _rrFree: true,
            get _rrDrive() { return state.drive; }
        },
        XMLHttpRequest: class { open() {} send() {} overrideMimeType() {} }
    };
    sandbox.window = sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(read('runtime/reactor_ui_fight.js'), sandbox);
    vm.runInContext(read('runtime/reactor_ui_action.js'), sandbox);
    vm.runInContext(read('runtime/reactor_ui.js'), sandbox);
    sandbox.$dataUserInterfaces = interfaces;
    return { sandbox, UI: sandbox.ReactorUI, scene, state };
}

test('vehicle telemetry resolves {vehicle.*} text tokens and inVehicle visibility conditions', () => {
    const vehicles = [null, { id: 1, name: 'Shadow Bike', kind: 'motorcycle', medium: 'ground', seats: 2, handling: { speed: 40 } }];
    const ride = { _rrVehicle: 1, _realX: 10, _realY: 10, _rrBattler: { hp: 320, mhp: 400, mp: 20, mmp: 50, tp: 35 } };
    const drive = { v: 20, thr: 0.75, alt: 0, air: 0, fly: 0, fx: 1, fz: 0, warn: 0 };
    const { UI } = loadRuntime({ vehicles, ride, drive, armed: true });

    const info = UI.vehicleTelemetry();
    assert.equal(info.active, true);
    assert.equal(info.name, 'Shadow Bike');
    assert.equal(info.heading, 90);
    assert.equal(info.compass, 'E');
    assert.equal(info.speedPct, 50);
    assert.equal(info.riders, 2);
    assert.equal(info.seats, 2);

    const resolved = UI.resolveActorTokens('{vehicle.name} {vehicle.speed}/{vehicle.topSpeed} {vehicle.compass} {vehicle.heading} {vehicle.riders}/{vehicle.seats} {vehicle.armed}', {}, null);
    assert.equal(resolved, 'Shadow Bike 20/40 E 090 2/2 Armed');

    assert.equal(UI.evaluateCondition(UI.normalizeCondition({ type: 'inVehicle', vehicleFilter: 'any' })), true);
    assert.equal(UI.evaluateCondition(UI.normalizeCondition({ type: 'inVehicle', vehicleFilter: 'ground' })), true);
    assert.equal(UI.evaluateCondition(UI.normalizeCondition({ type: 'inVehicle', vehicleFilter: 'motorcycle' })), true);
    assert.equal(UI.evaluateCondition(UI.normalizeCondition({ type: 'inVehicle', vehicleFilter: 'armed' })), true);
    assert.equal(UI.evaluateCondition(UI.normalizeCondition({ type: 'inVehicle', vehicleFilter: 'air' })), false);
    assert.equal(UI.evaluateCondition(UI.normalizeCondition({ type: 'inVehicle', vehicleFilter: 'tank' })), false);
    assert.equal(UI.evaluateCondition(UI.normalizeCondition({ type: 'inVehicle', id: 1 })), true);
    assert.equal(UI.evaluateCondition(UI.normalizeCondition({ type: 'inVehicle', id: 2 })), false);
});

test('per-vehicle interfaceId supports custom Flight/Overlay HUDs, None suppression, Default fallback, and live vehicle switching', () => {
    const uis = [];
    uis[12] = Object.assign(Hud.stockRecord('flight', { width: 1280, height: 720 }), { id: 12, name: 'Flight HUD' });
    uis[13] = Object.assign(Hud.vehiclePresetRecord('vehicleMotorcycle', { width: 1280, height: 720 }), { id: 13 });
    uis[14] = { id: 14, name: 'Custom Overlay', mode: 'overlay', visible: { type: 'always' }, nodes: [{ id: 1, type: 'text', name: 'Readout', text: '{vehicle.name}' }] };

    const vehicles = [
        null,
        { id: 1, name: 'Motorcycle', kind: 'motorcycle', medium: 'ground', interfaceId: 13 },
        { id: 2, name: 'Silent Cart', kind: 'car', medium: 'ground', interfaceId: -1 },
        { id: 3, name: 'Default Jet', kind: 'plane', medium: 'air', interfaceId: 0 },
        { id: 4, name: 'Custom Van', kind: 'car', medium: 'ground', interfaceId: 14 }
    ];
    const ride = { _rrVehicle: 1, _realX: 5, _realY: 5 };
    const drive = { v: 15, thr: 0.5, alt: 0, fx: 0, fz: -1 };
    const { UI, scene, state } = loadRuntime({ interfaces: uis, vehicles, ride, drive });

    // Vehicle 1 -> Motorcycle HUD (#13)
    UI.updateFlightScene(scene);
    assert.equal(UI.flightHudShown(), true);
    assert.equal(UI.vehicleHudSuppressed(), false);
    assert.equal(scene._reactorFlightHud._interface.id, 13);

    // Switch directly to Vehicle 2 -> interfaceId -1 (None) suppresses HUD cleanly
    state.ride = { _rrVehicle: 2, _realX: 6, _realY: 6 };
    UI.updateFlightScene(scene);
    assert.equal(UI.flightHudShown(), false);
    assert.equal(UI.vehicleHudSuppressed(), true);

    // Switch to Vehicle 3 -> interfaceId 0 uses default System Flight HUD (#12)
    state.ride = { _rrVehicle: 3, _realX: 7, _realY: 7 };
    UI.updateFlightScene(scene);
    assert.equal(UI.flightHudShown(), true);
    assert.equal(UI.vehicleHudSuppressed(), false);
    assert.equal(scene._reactorFlightHud._interface.id, 12);

    // Switch to Vehicle 4 -> custom Map overlay (#14) works as a Vehicle HUD too
    state.ride = { _rrVehicle: 4, _realX: 8, _realY: 8 };
    UI.updateFlightScene(scene);
    assert.equal(UI.flightHudShown(), true);
    assert.equal(scene._reactorFlightHud._interface.id, 14);
});

test('Vehicle HUD presets, Editor UI hooks, and Demo vehicle interface bindings stay consistent', () => {
    assert.equal(read('editor/src/utils/ActionHud.js'), read('runtime/reactor_ui_action.js'));

    // StockInterfaces preserves the 18 baseline kinds while offering the 3 vehicle HUD presets via buildOne()
    assert.equal(Stock.KINDS.length, 18);
    assert.deepEqual(Stock.VEHICLE_PRESET_KINDS, ['vehicleMotorcycle', 'vehicleTank', 'vehicleCar']);
    for (const kind of Stock.VEHICLE_PRESET_KINDS) {
        const built = Stock.buildOne(kind, { system: { advanced: { screenWidth: 1920, screenHeight: 1080 } } });
        assert.ok(built && built.mode === 'flight' && built.nodes.length >= 4, kind);
    }

    // UI Editor exposes all 6 vehicle gauges, inVehicle condition, and vehicle preview tokens
    for (const g of ['vehicleHp', 'vehicleMp', 'vehicleTp', 'vehicleSpeed', 'vehicleThrottle', 'vehicleAltitude']) {
        assert.ok(Editor.GAUGE_KINDS.includes(g), `Editor.GAUGE_KINDS includes ${g}`);
    }
    const ed = new Editor({ data: { vehicles: [null, { id: 1, name: 'Test Bike', kind: 'motorcycle', seats: 2 }] } }, null, null, null);
    assert.equal(ed.previewVehicleValue('name'), 'Test Bike');
    assert.equal(ed.previewVehicleValue('compass'), 'NE');

    // Demo UserInterfaces.json has imported #12..#15 and Demo ReactorVehicles.json binds every named vehicle
    const demoUis = JSON.parse(read('template/Demo/data/UserInterfaces.json'));
    const demoVehicles = JSON.parse(read('template/Demo/data/ReactorVehicles.json'));
    assert.equal(demoUis[12].name, 'Flight HUD');
    assert.equal(demoUis[13].name, 'Motorcycle HUD');
    assert.equal(demoUis[14].name, 'Tank Combat HUD');
    assert.equal(demoUis[15].name, 'Car Dashboard HUD');
    for (const v of demoVehicles) {
        if (!v || !v.name) continue;
        assert.ok(Number.isInteger(v.interfaceId) && v.interfaceId >= 12 && v.interfaceId <= 15, `Demo vehicle #${v.id} (${v.name}) bound to a valid HUD`);
        assert.ok(demoUis[v.interfaceId], `Demo vehicle #${v.id} references existing UI #${v.interfaceId}`);
    }

    // DatabaseVehicleEditor exposes the per-vehicle Interface picker
    const vehEdSrc = read('editor/src/database/DatabaseVehicleEditor.js');
    assert.match(vehEdSrc, /class="vehicle-interface"/);
});
