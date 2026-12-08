'use strict';
// The vehicle decisions of the battles audit (docs/AUDIT-2026-12-03-BATTLES.md, decisions 12, 16, 17, 18, 19 and 20,
// and the hardpoint leftover): the ridden craft destroyed with no battle running is Game Over; an enemy craft
// whose battle ended with it still flying starts no other until the player has been out of its wake once; the
// Boat, Ship and Airship rows of the Vehicles page show no battle sections; the handling rows free flight does
// not read are greyed; a Vehicles-page vehicle nobody touched is not written into the save; a vehicle that
// arrives on a map takes a free event number below the props', clear of a unit that stays there; the ride is
// found by what it is when its number changed; weapon models are mounted on a craft that was seen before it
// was boarded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { boardWorld, bike, talker, BIKE_MODEL } = require('./helpers/vehicles-board-world.cjs');
const { createDocument } = require('./helpers/card-dom.cjs');
const RREquipSlots = require('../src/utils/EquipSlots.js');
const rrEscapeHtml = require('../src/utils/HtmlEscape.js');

const combatSource = fs.readFileSync(path.resolve(__dirname, '..', '..', 'runtime', 'reactor_vehicles_combat.js'), 'utf8');
const shuttle = (id, extra) => Object.assign({ id, name: 'Shuttle ' + id, kind: 'shuttle', medium: 'air', classId: 1, flight: { height: 20 },
    handling: { speed: 30 }, model: { name: BIKE_MODEL, file: 'test-bike', size: 9 } }, extra || {});
const PLAYER = 31, ENEMY = 32;
const GAME_OVER = 'goto:Scene_Gameover';

/** As vehicles-combat's `dogfight`: the party aboard a shuttle that flies freely, an enemy shuttle 50 tiles ahead (`pilot: false`: parked, no enemy). */
function dogfight({ pilot = true, wake = null, action = false, vehicles = null } = {}) {
    const w = boardWorld({ width: 400, height: 400, action, types: [null, shuttle(1), shuttle(2)],
        vehicles: vehicles || [bike(PLAYER, 200, 300, { type: 1, yaw: 0 }),
            bike(ENEMY, 200, 250, { type: 2, yaw: 180 }, pilot ? { rrUnit: { team: 'enemy', record: 'enemy', id: 1 } } : {})],
        prepare(map, ctx) {
            vm.runInContext(combatSource, ctx, { filename: 'reactor_vehicles_combat.js' });
            if (wake !== null) ctx.ReactorVehicles.Combat.WAKE = wake;
        } });
    vm.runInContext('Math.random = () => 0.5;', w);
    w.$gameMap._reactorCamera3d = w.Reactor3D.Camera.normalizeState({ mode: 'thirdPerson' });
    w.C = w.ReactorVehicles.Combat;
    w.d = () => w.$gamePlayer._rrDrive;
    w.craft = id => w.C.crafts().find(c => c.event === w.vehicle(id));
    w.pad = values => { w.Input.padAnalog = Object.assign({ lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 }, values || {}); };
    w.pad();
    w.aboard = () => { w.stand(202, 300, 4); assert.equal(w.board(PLAYER), true, 'aboard'); w.run(2); };
    w.airborne = (alt, speed) => { Object.assign(w.d(), { alt, v: speed, thr: speed / 30, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, air: 1, fly: 1 }); w.run(1); };
    return w;
}

//-----------------------------------------------------------------------------
// Decision 12.

test('the ridden craft destroyed with no battle running: it blows up, is gone, and the game is over', () => {
    const w = dogfight({ pilot: false });
    w.aboard(); w.airborne(30, 10);
    assert.equal(w.$gameFight.isActive(), false, 'no battle');
    w.craft(PLAYER).battler.setHp(0);
    const over = w.run(600, () => w.SceneManager.pushed.includes(GAME_OVER));
    assert.ok(w.SceneManager.pushed.includes(GAME_OVER), 'Game Over');
    assert.ok(over >= w.C.LOSS.boom, 'after the second blast has had its moment: tick ' + over);
    assert.equal(w.vehicle(PLAYER).isTransparent(), true, 'the craft gone from sight');
    // Once: an online game's respawn is that call.
    w.run(120);
    assert.equal(w.SceneManager.pushed.filter(name => name === GAME_OVER).length, 1);
});

test('with a battle running the craft\'s end is the battle\'s: lost, and where the battle can be lost the craft is mended and nothing ends', () => {
    const lost = dogfight({ action: true, wake: 60 });
    lost.aboard(); lost.airborne(30, 10);
    lost.run(60, () => lost.$gameFight.isActive());
    const serial = lost.$gameFight.serial();
    lost.craft(PLAYER).battler.setHp(0);
    lost.run(300, () => lost.SceneManager.pushed.includes(GAME_OVER));
    assert.equal(lost.$gameFight.resultOf(serial), 2, 'the battle lost');
    assert.ok(lost.SceneManager.pushed.includes(GAME_OVER), 'by the battle\'s own end');

    const w = dogfight({ action: true, wake: 1 });
    w.aboard(); w.airborne(30, 10);
    const again = w.$gameFight.start({ mode: 'action', who: 'all', canLose: true, canEscape: true });
    assert.ok(again > 0 && w.$gameFight._air, 'in the air');
    // (The enemy's wake as a game has it: the player stays inside it after the battle.)
    w.craft(ENEMY).wake = 200;
    w.run(5);
    w.craft(PLAYER).battler.setHp(0);
    w.run(300, () => !w.$gameFight.isActive());
    assert.equal(w.$gameFight.resultOf(again), 2, 'lost');
    w.run(400);
    assert.ok(!w.SceneManager.pushed.includes(GAME_OVER), 'no Game Over after a battle that play goes on from');
    assert.ok(w.craft(PLAYER).battler.hp >= 1, 'the craft mended');
    assert.equal(w.$gamePlayer._vehicleType, 'reactor');
    assert.equal(w.$gameFight.serial(), again, 'and the enemy it lost to, still near, started no other battle');
});

test('a craft with no battler cannot be destroyed', () => {
    const w = dogfight({ pilot: false });
    w.$dataReactorVehicles[1].classId = 0;
    w.aboard(); w.airborne(30, 10);
    assert.equal(w.craft(PLAYER).battler, null);
    w.run(300);
    assert.ok(!w.SceneManager.pushed.includes(GAME_OVER));
});

//-----------------------------------------------------------------------------
// Decision 16.

test('an enemy craft whose battle ended with it still flying starts no other until the player has been out of its wake once', () => {
    const w = dogfight({ action: true, wake: 100 });
    w.aboard(); w.airborne(30, 0);
    const fight = w.$gameFight, e = w.vehicle(ENEMY), P = () => e._rrPilot;
    // A craft the player has not fought engages as the player comes within its wake.
    w.run(60, () => fight.isActive());
    assert.equal(fight.isActive(), true, 'a fresh craft starts its battle');
    const first = fight.serial();
    assert.notEqual(P().held, true);
    // The battle ends with the craft still flying (as an escape, or a loss the map lets play go on from).
    fight.end(w.ReactorFight.ESCAPE);
    w.run(300, () => !fight.isActive());
    assert.equal(fight.isActive(), false);
    assert.equal(P().held, true, 'held');
    // The player stays inside its wake: nothing starts, and it neither chases nor fires.
    const fired = w.C.last.fired;
    for (let t = 0; t < 400; t++) {
        w.run(1);
        const gap = Math.hypot(P().x - (w.$gamePlayer._realX + 0.5), P().z - (w.$gamePlayer._realY + 0.5));
        assert.ok(gap < 100, 'inside its wake at tick ' + t + ': ' + gap);
        assert.equal(fight.isActive(), false, 'no battle at tick ' + t);
    }
    assert.equal(fight.serial(), first, 'no other battle was started');
    assert.equal(P().mode, 3, 'it circles where it woke');
    assert.equal(w.C.last.fired, fired, 'and holds its fire');
    // The hold is plain data on its event: it is there after a save and a load.
    assert.equal(JSON.parse(JSON.stringify(e._rrPilot)).held, true);
    // Out of its wake once: let go.
    Object.assign(P(), { x: 20, z: 20, hx: 20, hz: 20 });
    w.run(61);
    assert.equal(P().held, false, 'let go once the player is out of its wake');
    assert.equal(fight.isActive(), false, 'far away: no battle');
    // Near again: it starts one.
    const p = w.$gamePlayer;
    Object.assign(P(), { x: p._realX + 0.5, z: p._realY - 39.5, hx: p._realX + 0.5, hz: p._realY - 39.5 });
    w.run(130, () => fight.isActive());
    assert.equal(fight.isActive(), true, 'near again: a new battle');
    assert.notEqual(fight.serial(), first);
});

//-----------------------------------------------------------------------------
// Decisions 17 and 18: the Vehicles page (the harness of vehicles-equipment-ui.test.cjs).

function ui(vehicle, classEntry = null, settings = {}) {
    const { document, window, Element } = createDocument();
    Element.prototype.append = function(...children) { for (const child of children) this.appendChild(child); };
    Element.prototype.replaceChildren = function(...children) { this.innerHTML = ''; for (const child of children) this.appendChild(child); };
    const context = vm.createContext({ document, window, require, process, console, structuredClone,
        rrEscapeHtml, RREquipSlots, RRVehicles: require('../src/event/VehicleSetup.js'), RRDatabase3DBindings: { decorateSlot: () => null },
        TransferPlayerEditor: class { showMapPicker() { return { modal: document.createElement('div'), close() {} }; } },
        DatabaseTraitEditor: class {}, setTimeout: () => {} });
    const load = name => vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/database', name + '.js'), 'utf8') + '\n' + name + ';', context);
    const Actor = load('DatabaseActorEditor'), Class = load('DatabaseClassEditor'), Vehicle = load('DatabaseVehicleEditor');
    const made = { traits: 0, skills: 0 };
    Actor.prototype.createTraitsSection = () => { made.traits++; return document.createElement('div'); };
    Class.prototype.createLearnableSkillsSection = () => {
        made.skills++;
        const section = document.createElement('div');
        section.innerHTML = '<div class="database-section-content"></div>';
        return section;
    };
    const weapons = [{ id: 7, name: 'Gun', etypeId: 1, wtypeId: 1, params: [], traits: [] }];
    const manager = { mutationGeneration: 0, getVehicle: () => vehicle, getClass: id => classEntry?.id === id ? classEntry : null,
        getClasses: () => classEntry ? [classEntry] : [], getSystem: () => settings.system || ({ equipTypes: ['', 'Gun', 'Armor', 'Wheels'] }),
        getMapInfos: () => [null, { id: 1, name: 'North Haven' }], getWeapons: () => weapons, getArmors: () => [] };
    const project = { getCurrentProject: () => ({ path: path.resolve(__dirname, '../../template/Demo') }) };
    const parent = { commonUI: {}, captureDetailContext: () => () => true, showDatabaseDetail: record => show(record), registerDetailModal: () => {} };
    const view = new Vehicle(manager, project, parent), container = document.createElement('div');
    document.body.appendChild(container);
    const show = record => settings.stockKey ? view.showStock(container, settings.stockKey) : view.show(container, record);
    show(vehicle);
    return { container, view, manager, made };
}

const BATTLE_PARTS = ['.vehicle-class', '.vehicle-level', '.vehicle-equipment-rows', '.vehicle-traits-host', '.vehicle-skills-host', '.vehicle-base-stats'];

test('the Boat, Ship and Airship rows show no Class, Level, Equipment, Traits, Skills or Parameters, and what is stored of them stays', () => {
    const stored = { classId: 1, initialLevel: 12, equips: [7], traits: [{ code: 51, dataId: 1, value: 1 }], learnings: [{ level: 1, skillId: 3 }] };
    for (const key of ['boat', 'ship', 'airship']) {
        const system = { equipTypes: ['', 'Gun'], [key]: { startMapId: 1, startX: 3, startY: 4, characterName: '', characterIndex: 0, reactorVehicle: structuredClone(stored) } };
        const before = structuredClone(system);
        const { container, made, manager } = ui(null, { id: 1, name: 'Pilot', traits: [], params: [] }, { system, stockKey: key });
        for (const part of BATTLE_PARTS) assert.equal(container.querySelector(part), null, key + ': no ' + part);
        assert.deepEqual(made, { traits: 0, skills: 0 }, key + ': no Traits or Skills section is made');
        const line = container.querySelector('.vehicle-no-battle');
        assert.ok(line && line.textContent.includes('do not fight'), key + ': one line says so');
        assert.deepEqual(system, before, key + ': showing the row writes nothing');
        assert.equal(manager.mutationGeneration, 0);
        // The rest of the row is there, and an edit of it keeps what was stored.
        assert.ok(container.querySelector('.vehicle-name') && container.querySelector('.vehicle-ridable') && container.querySelector('.vehicle-sound-rows') && container.querySelector('.vehicle-note'));
        container.querySelector('.vehicle-name').oninput({ target: { value: 'Skiff' } });
        const kept = system[key].reactorVehicle;
        assert.equal(kept.name, 'Skiff');
        for (const field of Object.keys(stored)) assert.deepEqual(kept[field], stored[field], key + ': ' + field + ' kept');
    }
    // A vehicle of the page's own list shows them all.
    const own = ui({ id: 1, name: 'Bike', kind: 'motorcycle', classId: 1, traits: [], equips: [] }, { id: 1, name: 'Pilot', traits: [], params: [] });
    for (const part of BATTLE_PARTS) assert.ok(own.container.querySelector(part), 'a Reactor vehicle has ' + part);
    assert.equal(own.container.querySelector('.vehicle-no-battle'), null);
    assert.deepEqual(own.made, { traits: 1, skills: 1 });
});

test('Turn circle, Coast, Lean and Jump are greyed for a vehicle that flies freely, and only for one', () => {
    const greyed = record => {
        const { container } = ui(record);
        const rows = container.querySelectorAll('.vehicle-handling-input');
        assert.equal(rows.length, 8, 'all eight fields are there');
        const note = container.querySelector('.vehicle-handling-note');
        return { keys: container.querySelectorAll('.vehicle-field-unused').map(label => label.querySelector('input').dataset.handling).sort(),
            locked: rows.filter(input => input.disabled).length, note: note.hidden ? '' : note.textContent };
    };
    const free = greyed({ id: 1, name: 'Shuttle', kind: 'shuttle', medium: 'air', flight: { free: true }, traits: [], equips: [] });
    assert.deepEqual(free.keys, ['coast', 'jump', 'lean', 'turnCircle']);
    assert.equal(free.locked, 0, 'greyed, not locked: they steer it under a camera that looks down');
    assert.equal(free.note, 'Not used while flying freely.');
    for (const record of [
        { id: 1, name: 'Airship', kind: 'shuttle', medium: 'air', flight: { free: false }, traits: [], equips: [] },
        { id: 1, name: 'Bike', kind: 'motorcycle', traits: [], equips: [] },
        { id: 1, name: 'Raft', kind: 'boat', traits: [], equips: [] }]) {
        const other = greyed(record);
        assert.deepEqual(other.keys, [], record.name + ': none greyed');
        assert.equal(other.note, '', record.name + ': no line');
    }
});

//-----------------------------------------------------------------------------
// Decisions 19 and 20: the world.

/** A world on map 1 whose data can be read again (`w.read(mapId)`: the map's file as it was, before anything was added to it), with map 2 an empty floor. */
function mapsWorld(options = {}) {
    let file = '';
    const w = boardWorld(Object.assign({ width: 60, height: 30, vehicles: [] }, options, { prepare(map, ctx) {
        if (options.prepare) options.prepare(map, ctx);
        file = JSON.stringify(map);
    } }));
    w.read = (mapId, change) => {
        const data = vm.runInContext('(text => JSON.parse(text))', w)(file);
        if (mapId !== 1) data.reactor3d = Object.assign({}, data.reactor3d, { props: [] });
        if (mapId !== 1) data.events = vm.runInContext('[null]', w);
        if (change) change(data);
        if (data.reactor3d && data.reactor3d.props && data.reactor3d.props.length) w.Reactor3D.installProps(data);
        w.$dataMap = data;
        return data;
    };
    /** The party goes to map `mapId` (on foot, or as it is): the map's file read, then the map set up. */
    w.go = (mapId, change) => { w.read(mapId, change); w.$gameMap.setup(mapId); w.run(1); };
    w.at = identity => (w.$gameMap._rrVehicles && w.$gameMap._rrVehicles.at[identity]) || null;
    w.find = identity => w.V.list().find(e => w.V.idOf(e) === identity) || null;
    return w;
}
const record = (x, y, extra) => Object.assign({ id: 1, name: 'Motorcycle', kind: 'motorcycle', model: { name: BIKE_MODEL, file: 'test-bike', size: 3.5 },
    startMapId: 1, startX: x, startY: y, startDirection: 6 }, extra || {});

test('a Vehicles-page vehicle nobody touched is not written into the save on leaving its map, and follows its record\'s start', () => {
    const w = mapsWorld({ types: [null, record(10, 10)] });
    w.$gameMap.setupEvents();
    const parked = w.find('0:1');
    assert.ok(parked, 'it stands on its start');
    assert.deepEqual([parked._realX, parked._realY], [10, 10]);
    w.go(2);
    assert.equal(w.at('0:1'), null, 'nothing written of it');
    assert.deepEqual([w.V.where('0:1').map, w.V.where('0:1').x, w.V.where('0:1').y], [1, 10, 10], 'asked where it is: at its record\'s start');
    // An update moves its start: it stands there for this save.
    Object.assign(w.$dataReactorVehicles[1], { startX: 20, startY: 12 });
    w.go(1);
    assert.deepEqual([w.find('0:1')._realX, w.find('0:1')._realY], [20, 12]);
    w.go(2);
    assert.equal(w.at('0:1'), null);
});

test('an entry an earlier version wrote for an untouched vehicle is dropped; one for a vehicle that was moved or ridden is kept', () => {
    // As 0.99 wrote it on leaving the map: where it stood, which was its start.
    const old = w => ({ map: 1, x: 10, y: 10, z: 0, yaw: 90, type: 1, home: [10, 10], event: JSON.parse(JSON.stringify(w.Reactor3D.Vehicles.placementOf(w.$dataReactorVehicles, '0:1'))) });
    const w = mapsWorld({ types: [null, record(10, 10)] });
    w.go(2);
    w.$gameMap._rrVehicles = { v: 1, at: { '0:1': old(w) } };
    Object.assign(w.$dataReactorVehicles[1], { startX: 20, startY: 12 });
    w.go(1);
    assert.equal(w.at('0:1'), null, 'the old entry is dropped');
    assert.deepEqual([w.find('0:1')._realX, w.find('0:1')._realY], [20, 12], 'and the vehicle follows its record');

    // Moved by an event (Set Vehicle Location): kept where it was put, whatever its record says since.
    const moved = mapsWorld({ types: [null, record(10, 10)] });
    moved.$gameMap.setupEvents();
    assert.equal(moved.V.moveTo('0:1', 1, 30, 12), true);
    moved.go(2);
    assert.ok(moved.at('0:1'), 'written');
    Object.assign(moved.$dataReactorVehicles[1], { startX: 20, startY: 12 });
    moved.go(1);
    assert.deepEqual([moved.find('0:1')._realX, moved.find('0:1')._realY], [30, 12], 'where it was put');

    // Ridden and left where it started: its entry is kept too (it is not as its start put it any more).
    const ridden = mapsWorld({ types: [null, record(10, 10)] });
    ridden.$gameMap.setupEvents();
    ridden.stand(10, 12, 8);
    assert.equal(ridden.V.getOn(ridden.find('0:1'), { instant: true }), true);
    assert.equal(ridden.V.getOff({ instant: true }), true);
    ridden.run(10);
    const stood = [ridden.find('0:1')._realX, ridden.find('0:1')._realY];
    ridden.go(2);
    assert.ok(ridden.at('0:1'), 'a ridden one is written');
    Object.assign(ridden.$dataReactorVehicles[1], { startX: 20, startY: 12 });
    ridden.go(1);
    assert.deepEqual([ridden.find('0:1')._realX, ridden.find('0:1')._realY], stood, 'and stands where it was left');

    // An old entry of a vehicle that was away from its start is no "untouched" entry.
    const away = mapsWorld({ types: [null, record(10, 10)] });
    away.go(2);
    away.$gameMap._rrVehicles = { v: 1, at: { '0:1': Object.assign(old(away), { x: 14.25, y: 10 }) } };
    away.go(1);
    assert.ok(away.at('0:1'));
    assert.deepEqual([away.find('0:1')._realX, away.find('0:1')._realY], [14.25, 10]);
});

const ROCK = 'Props/TestRock';
/** Map 1 with a prop (so its events run past 10000), no authored event, and a vehicle of the Vehicles page that starts on map 99. */
function propsWorld() {
    const w = mapsWorld({ types: [null, record(4, 4, { startMapId: 99 })], sidecar: { props: [{ id: 1, name: ROCK, size: 2, x: 40, y: 20, z: 0 }] },
        prepare(map, ctx) { ctx.Reactor3D.installProps(map); } });
    const base = w.Reactor3D.PROP_EVENT_BASE;
    assert.ok(w.$dataMap.events.length > base, 'the map has props: its events run past ' + base);
    return w;
}

test('a vehicle that arrives on a map with props takes a free number below the props\', clear of a unit that stays there', () => {
    const w = propsWorld(), base = w.Reactor3D.PROP_EVENT_BASE;
    // A unit spawned to stay: it takes the first number after the map's own events.
    w.$gameFight.spawn({ team: 'enemy', record: 'enemy', id: 1, x: 6, y: 6, stay: true });
    const unitId = Number(Object.keys(w.$gameMap._rrSpawned)[0]);
    assert.ok(unitId > 0 && unitId < base);
    w.go(2);
    assert.ok(w.$gameSystem._rrStayingUnits[1][unitId], 'kept for map 1 while the party is away');
    // The vehicle is sent to map 1 and waits there.
    assert.equal(w.V.moveTo('0:1', 1, 15, 15), true);
    w.go(1);
    const vehicle = w.find('0:1');
    assert.ok(vehicle && w.V.isVehicle(vehicle), 'the vehicle arrived');
    assert.ok(vehicle._eventId < base, 'below the props\' numbers: ' + vehicle._eventId);
    assert.notEqual(vehicle._eventId, unitId, 'not the staying unit\'s number');
    const unit = w.$gameMap.event(unitId);
    assert.ok(unit && unit !== vehicle && w.$dataMap.events[unitId].rrSpawned, 'the unit is back under its own number');
    assert.equal(w.$dataMap.events[vehicle._eventId]._rrVehicleIdentity, '0:1');
    // A unit spawned now takes a number neither has.
    w.$gameFight.spawn({ team: 'enemy', record: 'enemy', id: 1, x: 8, y: 8 });
    const ids = Object.keys(w.$gameMap._rrSpawned).map(Number);
    assert.equal(ids.length, 2);
    assert.ok(!ids.includes(vehicle._eventId) && ids.every(id => id < base));
    // Brought onto the map while the party is on it (Set Vehicle Location): the same rule.
    const live = propsWorld();
    live.$gameFight.spawn({ team: 'enemy', record: 'enemy', id: 1, x: 6, y: 6, stay: true });
    assert.equal(live.V.moveTo('0:1', 1, 15, 15), true);
    const brought = live.find('0:1');
    assert.ok(brought && brought._eventId < base && !live.$gameMap._rrSpawned[brought._eventId], 'number ' + (brought && brought._eventId));
});

test('a staying unit whose number an arrived vehicle holds is put back under a free number: neither is lost', () => {
    const w = propsWorld(), base = w.Reactor3D.PROP_EVENT_BASE;
    assert.equal(w.V.moveTo('0:1', 1, 15, 15), true);
    const vehicle = w.find('0:1'), taken = vehicle._eventId, data = w.$dataMap.events[taken];
    // As a save made before the rule can have it: a staying unit under the vehicle's number.
    const unitData = w.ReactorFight.spawnData(taken, w.ReactorFight.normalizeUnit({ team: 'enemy', record: 'enemy', id: 1 }), { x: 6, y: 6, stay: true });
    w.$gameMap._rrSpawned = vm.runInContext('({})', w);
    w.$gameMap._rrSpawned[taken] = unitData;
    w.$gameSystem._rrStayingUnits = { 1: { [taken]: unitData } };
    w.ReactorFight.reinstateSpawned(w.$gameMap);
    assert.equal(w.$gameMap.event(taken), vehicle, 'the vehicle keeps its event');
    assert.equal(w.$dataMap.events[taken], data, 'and its data');
    const ids = Object.keys(w.$gameMap._rrSpawned).map(Number);
    assert.equal(ids.length, 1);
    assert.ok(ids[0] !== taken && ids[0] < base, 'the unit under a free number: ' + ids[0]);
    assert.equal(unitData.id, ids[0]);
    assert.equal(w.$dataMap.events[ids[0]], unitData);
    assert.ok(w.$gameMap.event(ids[0]) && w.$gameMap.event(ids[0]) !== vehicle, 'its event made');
    assert.deepEqual(Object.keys(w.$gameSystem._rrStayingUnits[1]).map(Number), ids, 'kept under that number from now on');
});

test('after the map changed since the save, the ride is found by what it is, not by its number alone', () => {
    const w = mapsWorld({ types: [null, record(10, 10)] });
    w.$gameMap.setupEvents();
    const before = w.find('0:1'), number = before._eventId;
    w.stand(10, 12, 8);
    assert.equal(w.V.getOn(before, { instant: true }), true);
    assert.equal(w.$gamePlayer._rrRide.identity, '0:1', 'the ride names its vehicle');
    // The map's file now has an event of its own under that number, a vehicle event at that (a load reads the map again).
    w.go(1, data => { data.events[number] = bike(number, 40, 20, { type: 1 }); });
    const ride = w.V.ridden();
    assert.ok(ride, 'still aboard');
    assert.equal(w.V.idOf(ride), '0:1', 'the same vehicle');
    assert.notEqual(ride._eventId, number, 'under another number now');
    assert.equal(w.$gamePlayer._rrRide.id, ride._eventId);
    assert.equal(w.$gameMap.event(number)._rrBoarded, undefined, 'the event that has its old number is not ridden');
    // A save from before the ride named its vehicle goes by the number, as it did.
    const old = mapsWorld({ vehicles: [bike(31, 10, 10)] });
    old.stand(10, 12, 8);
    assert.equal(old.V.getOn(31, { instant: true }), true);
    delete old.$gamePlayer._rrRide.identity;
    old.saveAndLoad();
    assert.equal(old.V.bind(), old.vehicle(31));
});

//-----------------------------------------------------------------------------
// The leftover: hardpoint weapons on a craft seen before it was boarded.

test('weapon models are mounted on a craft that was looked at before anyone boarded it', () => {
    const w = dogfight({ vehicles: [bike(PLAYER, 200, 300, { type: 1, yaw: 0 })] });
    const R = w.Reactor3D, event = w.vehicle(PLAYER);
    const object = { __reactorVehicle: { hardpoints: [{ slot: 0, at: [0.3, 0.5, 1] }], f: [0, 0, 1], left: [1, 0, 0] }, userData: { glbSize: { x: 1, y: 1, z: 3 } }, updateMatrixWorld() {} };
    // (Only the combat's looks see this stand-in: the ride reads the real model for its own shape.)
    const holderFor = R.modelHolderFor, seen = character => character === event ? { object } : null;
    const during = run => function() { R.modelHolderFor = seen; try { return run.apply(this, arguments); } finally { R.modelHolderFor = holderFor; } };
    w.C.lookGuns = during(w.C.lookGuns); w.C.remount = during(w.C.remount);
    const asked = [];
    R.databaseModelSpec = (kind, id) => { asked.push(kind + ':' + id); return null; };
    for (const name of ['loadModel', 'MapHeld']) if (!R[name]) R[name] = {};
    // Its battler carries a weapon in the hardpoint's slot.
    const weapon = { id: 900, name: 'Cannons', note: '', animationId: 0, wtypeId: 9, params: [0, 0, 10, 0, 0, 0, 0, 0], traits: [] };
    w.$dataWeapons[900] = weapon;
    w.V.battler(event).equips = () => [weapon];
    // Parked, the craft is looked at: it has no battler yet, and nothing is mounted.
    w.run(2);
    const craft = w.craft(PLAYER);
    if (!craft.guns.model) w.C.lookGuns(craft);
    assert.equal(craft.battler, null, 'parked: its battler is not asked for');
    assert.equal(craft.mounted, true, 'looked at');
    assert.deepEqual(asked, [], 'with nothing to mount');
    // Boarded and flown: its battler is found, and its weapons are mounted on the model that is there.
    w.aboard(); w.airborne(20, 10);
    w.run(5);
    assert.ok(w.craft(PLAYER).battler, 'aboard: its battler');
    assert.deepEqual(asked, ['weapons:900'], 'the hardpoint\'s weapon is mounted');
    assert.equal(w.craft(PLAYER).mountedOn, object);
});
