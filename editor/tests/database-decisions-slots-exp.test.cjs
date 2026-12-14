'use strict';

// Database audit 2026-12-03, decisions 8 and 18: starting equipment follows its slots when a slot layout
// or a Slot Type trait changes them, and the EXP Curve dialog shows an imported class's own table.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = (...parts) => path.join(__dirname, '..', 'src', ...parts);
const read = (...parts) => fs.readFileSync(src(...parts), 'utf8');
const S = require(src('utils', 'EquipSlots.js'));

// Types: 1 Weapon, 2 Shield, 3 Head, 4 Body, 5 Accessory. Items are numbered by their type (41 a body armour).
const project = () => ({
    system: {
        equipTypes: ['', 'Weapon', 'Shield', 'Head', 'Body', 'Accessory'],
        rrSlotLayouts: [{ name: 'Knight', slots: [1, 2, 3, 4, 5] }, { name: 'Mage', slots: [1, 5, 5] }],
        testBattlers: [{ actorId: 1, level: 5, equips: [11, 21, 31, 41, 51] }]
    },
    classes: [null,
        { id: 1, name: 'Knight', traits: [{ code: 55, dataId: 2, value: 1 }] },
        { id: 2, name: 'Plain', traits: [] },
        { id: 3, name: 'Own list', traits: [], rrEquipSlots: [1, 4, 4] }],
    actors: [null,
        { id: 1, classId: 1, traits: [], equips: [11, 21, 31, 41, 51] },
        { id: 2, classId: 2, traits: [], equips: [12, 22, 32, 42, 52] },
        { id: 3, classId: 2, traits: [{ code: 55, dataId: 3, value: 1 }], equips: [13, 53, 54] }],
    vehicles: [null, { id: 1, classId: 1, traits: [], equips: [15, 25, 35, 45, 55] }]
});
const withFeatures = (off, run) => {
    globalThis.ReactorFeatures = { on: id => !off.includes(id) };
    try { return run(); } finally { delete globalThis.ReactorFeatures; }
};

test('the slots a record has: a layout by its class or its own Slot Type, the class list, the stock slots', () => {
    const data = project();
    assert.deepEqual(S.slotsOfRecord(data, data.actors[1]), [1, 2, 3, 4, 5], 'the layout its class picks');
    assert.deepEqual(S.slotsOfRecord(data, data.actors[3]), [1, 5, 5], 'the layout its own Slot Type picks');
    assert.deepEqual(S.slotsOfRecord(data, data.actors[2]), [1, 2, 3, 4, 5], 'one slot per equipment type');
    assert.deepEqual(S.slotsOfRecord(data, { classId: 3, traits: [] }), [1, 4, 4], "the class's own list");
    assert.deepEqual(S.slotsOfRecord(data, { classId: 3, traits: [{ code: 55, dataId: 3 }] }), [1, 5, 5], 'a layout comes before the class list');
    assert.deepEqual(S.slotsOfRecord(data, { classId: 2, traits: [{ code: 55, dataId: 1 }] }), [1, 1, 3, 4, 5], 'Dual Wield: a second weapon in the second slot');
    assert.deepEqual(S.slotsOfRecord(data, { classId: 1, traits: [{ code: 55, dataId: 3 }] }), [1, 5, 5], 'the highest Slot Type wins');
    // The same answer as the resolver the pages use.
    const manager = { getSystem: () => data.system, getClass: id => data.classes[id] || null };
    for (const record of [data.actors[1], data.actors[2], data.actors[3], data.vehicles[1]]) {
        assert.deepEqual(S.slotsOfRecord(data, record), S.resolve(manager, null, record, S.isDualWield(record, data.classes[record.classId])));
    }
});

test('the slots a record has with Equipment Slot Layouts or Class Equipment Slots off', () => {
    const data = project();
    withFeatures(['equipSlotLayouts'], () => {
        assert.deepEqual(S.slotsOfRecord(data, data.actors[3]), [1, 2, 3, 4, 5], 'no layouts: the Slot Type is Normal');
        assert.deepEqual(S.slotsOfRecord(data, { classId: 3, traits: [{ code: 55, dataId: 3 }] }), [1, 4, 4], 'the class list stands');
    });
    withFeatures(['classEquipSlots'], () => {
        assert.deepEqual(S.slotsOfRecord(data, { classId: 3, traits: [] }), [1, 2, 3, 4, 5]);
        assert.deepEqual(S.slotsOfRecord(data, data.actors[3]), [1, 5, 5]);
    });
});

test('who keeps equipment by slot position: actors, vehicles and battle-test members', () => {
    const data = project();
    const holders = S.slotHolders(data);
    assert.deepEqual(holders.map(entry => entry.holder), [data.actors[1], data.actors[2], data.actors[3], data.vehicles[1], data.system.testBattlers[0]]);
    assert.equal(holders[4].record, data.actors[1], "a battle-test member has its actor's slots");
});

test('a slot removed from a layout: an actor never opened keeps its body armour, and the Head item is dropped', () => {
    const data = project();
    const untouched = JSON.stringify([data.actors[2], data.actors[3]]);
    S.changeSlots(data, () => { data.system.rrSlotLayouts[0].slots.splice(2, 1); });
    assert.deepEqual(data.actors[1].equips, [11, 21, 41, 51]);
    assert.deepEqual(data.vehicles[1].equips, [15, 25, 45, 55], 'a vehicle of the class too');
    assert.deepEqual(data.system.testBattlers[0].equips, [11, 21, 41, 51], "and the battle test's copy of the actor");
    assert.equal(JSON.stringify([data.actors[2], data.actors[3]]), untouched, 'those with other slots are as they were');
});

test('a slot of a layout given another type: what no slot has room for is dropped', () => {
    const data = project();
    S.changeSlots(data, () => { data.system.rrSlotLayouts[0].slots[1] = 5; });
    assert.deepEqual(data.actors[1].equips, [11, 51, 31, 41, 0], 'the accessory takes the first slot of its type; the shield has none');
});

test('a layout reordered: each item moves with its slot', () => {
    const data = project();
    const equipsBefore = data.actors[2].equips;
    S.changeSlots(data, () => { data.system.rrSlotLayouts[0].slots = S.moveSlot(data.system.rrSlotLayouts[0].slots, 3, 0); });
    assert.deepEqual(data.system.rrSlotLayouts[0].slots, [4, 1, 2, 3, 5]);
    assert.deepEqual(data.actors[1].equips, [41, 11, 21, 31, 51]);
    assert.deepEqual(data.vehicles[1].equips, [45, 15, 25, 35, 55]);
    assert.equal(data.actors[2].equips, equipsBefore, 'an actor without the layout keeps its very array');
});

test('a layout deleted: its actors fall back to the slots the game gives them', () => {
    const data = project();
    // Actor 3 picked "Mage" (weapon and two accessories); without it, one slot per type.
    S.changeSlots(data, () => { S.removeLayout(data, 1); });
    assert.deepEqual(data.actors[3].traits, [{ code: 55, dataId: 0, value: 1 }]);
    assert.deepEqual(data.actors[3].equips, [13, 0, 0, 0, 53], 'one accessory slot left: the second accessory is dropped');
    assert.deepEqual(data.actors[1].equips, [11, 21, 31, 41, 51], 'the other layout and its actors are as they were');
    // A class with a list of its own: the list is what is left.
    const own = project();
    own.actors[3].classId = 3;
    S.changeSlots(own, () => { S.removeLayout(own, 1); });
    assert.deepEqual(own.actors[3].equips, [13, 0, 0]);
    // The first layout deleted: the later one's traits follow it down, and its actors are not touched.
    const first = project(), kept = JSON.stringify(first.actors[3].equips);
    S.changeSlots(first, () => { S.removeLayout(first, 0); });
    assert.equal(first.actors[3].traits[0].dataId, 2);
    assert.equal(JSON.stringify(first.actors[3].equips), kept);
    assert.deepEqual(first.actors[1].equips, [11, 21, 31, 41, 51], 'the same five slots without the layout: nothing moves');
});

test('a Slot Type trait put on, changed or taken off moves the equipment of everyone it gives other slots', () => {
    const data = project();
    // On the class: every actor and vehicle of it.
    S.changeSlots(data, () => { data.classes[1].traits[0] = { code: 55, dataId: 3, value: 1 }; });
    assert.deepEqual(data.actors[1].equips, [11, 51, 0]);
    assert.deepEqual(data.vehicles[1].equips, [15, 55, 0]);
    // Taken off the actor.
    S.changeSlots(data, () => { data.actors[3].traits.splice(0, 1); });
    assert.deepEqual(data.actors[3].equips, [13, 0, 0, 0, 53]);
    // Put on an actor.
    S.changeSlots(data, () => { data.actors[2].traits.push({ code: 55, dataId: 3, value: 1 }); });
    assert.deepEqual(data.actors[2].equips, [12, 52, 0]);
});

test('a record whose slots did not change is left byte-identical', () => {
    const data = project();
    data.actors[2].equips = [12, 0, 32];   // shorter than its slots, as an older project has it
    const before = JSON.stringify(data), arrays = [data.actors[1].equips, data.actors[2].equips, data.vehicles[1].equips];
    // A layout renamed, a slot set to the type it has, a layout nobody picks added.
    const moved = S.followSlots(data, (() => {
        const snapshot = S.slotSnapshot(data);
        data.system.rrSlotLayouts[0].slots[0] = 1;
        return snapshot;
    })());
    assert.deepEqual(moved, []);
    assert.equal(JSON.stringify(data), before);
    S.changeSlots(data, () => { data.system.rrSlotLayouts.push({ name: 'New', slots: [1] }); });
    assert.deepEqual([data.actors[1].equips, data.actors[2].equips, data.vehicles[1].equips].map((list, i) => list === arrays[i]), [true, true, true]);
    // Dual Wield alone keeps the places RPG Maker MZ gives it: no layout before or after.
    const plain = project();
    S.changeSlots(plain, () => { plain.actors[2].traits.push({ code: 55, dataId: 1, value: 1 }); });
    assert.deepEqual(plain.actors[2].equips, [12, 22, 32, 42, 52]);
});

test('the Types page and the trait pages make their changes through changeSlots', () => {
    const section = read('database', 'SlotLayoutsSection.js');
    assert.match(section, /const edit = change => \(S && S\.changeSlots \? S\.changeSlots\(data, change\) : change\(\)\);/);
    assert.match(section, /edit\(\(\) => \{ slotsOf\(Number\(select\.dataset\.layout\)\)\[Number\(select\.dataset\.index\)\] = Number\(select\.value\); \}\);/);
    assert.match(section, /edit\(\(\) => \{ slotsOf\(Number\(button\.dataset\.layout\)\)\.splice\(Number\(button\.dataset\.index\), 1\); \}\);/);
    assert.match(section, /edit\(\(\) => \{ layouts\[index\]\.slots = next; \}\);/);
    assert.match(section, /edit\(\(\) => \{\s+if \(S\) S\.removeLayout\(data, index\);/);
    // No slot list is changed outside it.
    const bare = section.split('\n').filter(line => /\.splice\(|\.slots = next|\] = Number\(select\.value\)|removeLayout\(/.test(line) && !/edit\(|layouts\.splice\(index, 1\)|S\.removeLayout\(data, index\)/.test(line));
    assert.deepEqual(bare, []);
    const traits = read('database', 'DatabaseTraitEditor.js');
    assert.match(traits, /if \(slotType && slots\?\.changeSlots && data\) slots\.changeSlots\(data, store\);\s+else store\(\);/);
    assert.match(traits, /_missingOption\(code, trait, found\)/, "the day's other edits stand");
    const classes = read('database', 'DatabaseClassEditor.js');
    assert.match(classes, /this\._changeTraits\(classEntry\.traits\[traitIndex\], \(\) => classEntry\.traits\.splice\(traitIndex, 1\)\);/);
    assert.match(classes, /this\._changeTraits\(newTrait, \(\) => DatabaseRowClipboard\.insertPasted\(classEntry\.traits, traitIndex, newTrait\)\);/);
    assert.match(classes, /if \(trait\?\.code === 55 && slots\?\.changeSlots && data\) slots\.changeSlots\(data, change\);/);
});

// The Classes page is a classic script: its statics are read out of a sandbox.
const classEditor = () => {
    const sandbox = { globalThis: null, console };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(read('utils', 'DataLimits.js'), sandbox);
    return { C: vm.runInNewContext(read('database', 'DatabaseClassEditor.js') + '\nDatabaseClassEditor;', sandbox), formula: sandbox.rrExpForLevel };
};

test('the EXP Curve dialog lists the table of a class that has one, and the formula otherwise', () => {
    const { C, formula } = classEditor();
    const params = [30, 20, 30, 30];
    // As the importers write it and the game reads it: expTable[level] is the total EXP that reaches the level.
    const D = require(src('legacy', 'LegacyDatabase.js'));
    const table = D.expTable({ exp_base: 30, exp_inflation: 30, exp_correction: 0 }, false, 4);
    assert.deepEqual(table, [0, 0, 60, 150, 270]);
    assert.equal(C.hasExpTable({ expTable: table }), true);
    assert.equal(C.hasExpTable({ expParams: params }), false);
    assert.deepEqual([1, 2, 3, 4].map(level => C.expTotalFor(params, table, level)), [0, 60, 150, 270]);
    assert.equal(C.expTotalFor(params, table, 5), formula(params, 5), 'past the table the game falls back to the formula');
    assert.deepEqual([1, 2, 3, 4].map(level => C.expTotalFor(params, null, level)), [1, 2, 3, 4].map(level => formula(params, level)));
    assert.notEqual(C.expTotalFor(params, null, 3), 150);
    const runtime = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_objects_legacy.js'), 'utf8');
    assert.match(runtime, /if \(c && Array\.isArray\(c\.expTable\) && c\.expTable\[level\] !== undefined\) return c\.expTable\[level\];/);
});

test('"Use the formula instead" drops the table only on OK', () => {
    const { C } = classEditor();
    const table = [0, 0, 60, 150];
    // OK while the dialog still has the table: kept.
    const kept = C.storeExpCurve({ id: 1, expParams: [30, 20, 30, 30], expTable: table }, [30, 20, 30, 30], table);
    assert.equal(kept.expTable, table);
    // OK after the button: gone, with the numbers the sliders were left at.
    const dropped = C.storeExpCurve({ id: 1, expParams: [30, 20, 30, 30], expTable: table }, [40, 10, 30, 30], null);
    assert.equal('expTable' in dropped, false);
    assert.deepEqual(Array.from(dropped.expParams), [40, 10, 30, 30]);
    const source = read('database', 'DatabaseClassEditor.js');
    // The button changes the dialog's copy alone; the class is written in OK, and Cancel only closes.
    assert.match(source, /let table = DatabaseClassEditor\.hasExpTable\(classEntry\) \? classEntry\.expTable : null;/);
    assert.match(source, /\.exp-use-formula'\)\.addEventListener\('click', \(\) => \{\s+table = null;\s+syncTableState\(\);\s+scheduleTabDisplay\(\);\s+\}\);/);
    assert.match(source, /'\.ok-btn'\)\.addEventListener\('click', \(\) => \{\s+DatabaseClassEditor\.storeExpCurve\(classEntry, params, table\);/);
    assert.match(source, /'\.cancel-btn'\)\.addEventListener\('click', closeExpModal\);/);
    assert.equal((source.match(/delete classEntry\.expTable/g) || []).length, 1, 'removed in one place');
    assert.match(source, /input\.disabled = !!table;/);
    assert.match(source, /return DatabaseClassEditor\.expTotalFor\(\[basis, extra, accelA, accelB\], table, level\);/);
    // The page's summary: no formula numbers for a class with a table.
    assert.match(source, /\$\{DatabaseClassEditor\.hasExpTable\(classEntry\) \? `\s+<div class="form-row exp-curve-trigger database-class-exp-table"/);
    // The day's other edits stand.
    assert.match(source, /createSliderControl\(tt\('Acceleration B'\), params\[3\], 3, 1, 100\)/);
});

// Owner, 2026-12-13: Fleagus, a Swordsman (the class lists its own slots), given Dual Wield kept one sword: a class's
// own list ignored it. Under Dual Wield its first Shield slot holds a second weapon, as the stock slots do, unless the
// list has two Weapon slots already.
test('Dual Wield turns a class list\'s first Shield slot into a second Weapon slot', () => {
    const fs = require('node:fs'), path = require('node:path');
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime/reactor_objects_battlers.js'), 'utf8');
    const start = source.indexOf('Game_Actor.prototype.equipSlots = function');
    const Game_Actor = function() {}, $dataSystem = { equipTypes: ['', 'Weapon', 'Shield', 'Head', 'Body', 'Accessory'] };
    new Function('Game_Actor', '$dataSystem', source.slice(start, source.indexOf('\n};', start) + 3))(Game_Actor, $dataSystem);
    const actor = (own, dual) => Object.assign(new Game_Actor(), { ownEquipSlots: () => own, isDualWield: () => dual });
    assert.deepEqual(actor([1, 2, 3, 4, 5, 6], true).equipSlots(), [1, 1, 3, 4, 5, 6]);
    assert.deepEqual(actor([1, 2, 3, 4, 5, 6], false).equipSlots(), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(actor([1, 1, 2, 3], true).equipSlots(), [1, 1, 2, 3], 'two Weapon slots already');
    assert.deepEqual(actor([1, 3, 4], true).equipSlots(), [1, 3, 4], 'no Shield slot to give');
    assert.deepEqual(actor(null, true).equipSlots(), [1, 1, 3, 4, 5], 'the stock slots, as before');
});

// The editor answers as the game does: Fleagus's Equipment section showed no second weapon slot under Dual Wield, set on
// him or on his class (owner, 2026-12-13), nor did Change Equipment read his Shield slot's item as a weapon.
test('the editor gives a class list\'s Dual Wield actor its second weapon slot, as the game does', () => {
    const path = require('node:path');
    const slots = require(path.join(__dirname, '..', 'src/utils/EquipSlots.js'));
    const RREquipSlots = slots && slots.dualWieldList ? slots : globalThis.RREquipSlots;
    assert.deepEqual(RREquipSlots.dualWieldList([1, 2, 3, 4, 5, 6], true), [1, 1, 3, 4, 5, 6]);
    assert.deepEqual(RREquipSlots.dualWieldList([1, 1, 2], true), [1, 1, 2]);
    const system = { equipTypes: ['', 'Weapon', 'Shield', 'Head', 'Body', 'Accessory', 'Wheels'] };
    const swordsman = { id: 1, rrEquipSlots: [1, 2, 3, 4, 5, 6], traits: [] };
    const data = { system, classes: [null, swordsman] };
    const fleagus = { id: 1, classId: 1, traits: [{ code: 55, dataId: 1, value: 1 }] };
    assert.deepEqual(RREquipSlots.slotsOfRecord(data, fleagus), [1, 1, 3, 4, 5, 6], 'Dual Wield on the actor');
    assert.deepEqual(RREquipSlots.slotsOfRecord(data, { id: 2, classId: 1, traits: [] }), [1, 2, 3, 4, 5, 6]);
    const manager = { getSystem: () => system, getClass: () => ({ ...swordsman, traits: [{ code: 55, dataId: 1 }] }) };
    assert.deepEqual(RREquipSlots.resolve(manager, null, { id: 2, classId: 1, traits: [] }, true), [1, 1, 3, 4, 5, 6], 'Dual Wield on the class');
});
