'use strict';
// Random min-max range operand (operandType === 2) for Change HP/MP/TP/EXP/Level,
// Change Enemy HP/MP/TP, and Wait (code 230).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const EventCommandList = require('../src/event/EventCommandList.js');
const SwitchVariableUses = require('../src/database/SwitchVariableUses.js');

const ChangeHPEditor = require('../src/event/commands/ChangeHPEditor.js');
const ChangeMPEditor = require('../src/event/commands/ChangeMPEditor.js');
const ChangeTPEditor = require('../src/event/commands/ChangeTPEditor.js');
const ChangeEXPEditor = require('../src/event/commands/ChangeEXPEditor.js');
const ChangeLevelEditor = require('../src/event/commands/ChangeLevelEditor.js');
const ChangeEnemyHPEditor = require('../src/event/commands/ChangeEnemyHPEditor.js');
const ChangeEnemyMPEditor = require('../src/event/commands/ChangeEnemyMPEditor.js');
const ChangeEnemyTPEditor = require('../src/event/commands/ChangeEnemyTPEditor.js');
const WaitCommandEditor = require('../src/event/commands/WaitCommandEditor.js');

function createRuntime() {
    const context = { console, Math: Object.create(Math), JSON };
    let nextRoll = 0;
    context.Math.randomInt = max => Math.min(Math.max(0, nextRoll), Math.max(0, max - 1));
    vm.createContext(context);
    vm.runInContext('Number.prototype.clamp = function(a, b) { return Math.min(Math.max(this, a), b); };', context);
    vm.runInContext(
        fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_objects_interpreter.js'), 'utf8'),
        context,
        { filename: 'reactor_objects_interpreter.js' }
    );

    const state = { hp: 100, mp: 50, tp: 20, exp: 100, level: 5, enemyHp: 200, enemyMp: 80, enemyTp: 10, waited: 0 };
    const actor = {
        get hp() { return state.hp; },
        isAlive: () => state.hp > 0,
        isDead: () => state.hp <= 0,
        performCollapse() {},
        gainHp: v => { state.hp += v; },
        gainMp: v => { state.mp += v; },
        gainTp: v => { state.tp += v; },
        currentExp: () => state.exp,
        changeExp: v => { state.exp = v; },
        get level() { return state.level; },
        changeLevel: v => { state.level = v; }
    };
    const enemy = {
        get hp() { return state.enemyHp; },
        isAlive: () => state.enemyHp > 0,
        isDead: () => state.enemyHp <= 0,
        performCollapse() {},
        gainHp: v => { state.enemyHp += v; },
        gainMp: v => { state.enemyMp += v; },
        gainTp: v => { state.enemyTp += v; }
    };

    context.$gameActors = { actor: () => actor };
    context.$gameParty = { members: () => [actor] };
    context.$gameTroop = { members: () => [enemy] };
    context.$gameVariables = { value: id => id * 10 };
    context.$gameMap = { mapId: () => 1 };

    const interp = new context.Game_Interpreter();
    interp.wait = frames => { state.waited = frames; };

    return {
        state,
        interp,
        setRoll: n => { nextRoll = n; }
    };
}

test('all 8 Change stat editors build stock arrays for Constant/Variable and append max for Random', () => {
    const cases = [
        { Editor: ChangeHPEditor, code: 311, stock: [0, 1, 0, 0, 50, false], random: [0, 1, 1, 2, 10, true, 25] },
        { Editor: ChangeMPEditor, code: 312, stock: [0, 1, 0, 0, 20], random: [0, 1, 1, 2, 5, 15] },
        { Editor: ChangeTPEditor, code: 326, stock: [0, 1, 0, 0, 10], random: [0, 1, 0, 2, 3, 9] },
        { Editor: ChangeEXPEditor, code: 315, stock: [0, 1, 0, 0, 100, true], random: [0, 1, 0, 2, 50, true, 120] },
        { Editor: ChangeLevelEditor, code: 316, stock: [0, 1, 0, 0, 1, false], random: [0, 1, 0, 2, 1, true, 3] },
        { Editor: ChangeEnemyHPEditor, code: 331, stock: [0, 0, 0, 40, false], random: [-1, 1, 2, 20, true, 60] },
        { Editor: ChangeEnemyMPEditor, code: 332, stock: [0, 0, 0, 15], random: [0, 1, 2, 4, 12] },
        { Editor: ChangeEnemyTPEditor, code: 342, stock: [0, 0, 0, 5], random: [0, 0, 2, 10, 30] }
    ];

    for (const { Editor, code, stock, random } of cases) {
        const editor = new Editor(null, null);
        // Load without DOM by reading parameters directly via stubbed render/modal.
        editor.modal = { style: {} };
        editor.renderContent = () => {};

        editor.show({ code, indent: 0, parameters: stock }, null);
        assert.deepEqual(editor.buildCommand(), { code, indent: 0, parameters: stock }, `stock ${code}`);

        editor.show({ code, indent: 0, parameters: random }, null);
        assert.deepEqual(editor.buildCommand(), { code, indent: 0, parameters: random }, `random ${code}`);

        // Random operandType === 2 must not be treated as a variable reference.
        assert.deepEqual(SwitchVariableUses.commandRefs(code, random), [], `no var ref for random ${code}`);
    }
});

test('WaitCommandEditor round-trips fixed and random frame durations', () => {
    const editor = new WaitCommandEditor(null, null);
    editor.modal = { style: {} };
    editor.renderContent = () => {};

    editor.show({ code: 230, indent: 0, parameters: [45] }, null);
    assert.equal(editor.random, false);
    assert.deepEqual(editor.buildCommand(), { code: 230, indent: 0, parameters: [45] });

    editor.show({ code: 230, indent: 0, parameters: [30, 90] }, null);
    assert.equal(editor.random, true);
    assert.equal(editor.duration, 30);
    assert.equal(editor.durationMax, 90);
    assert.deepEqual(editor.buildCommand(), { code: 230, indent: 0, parameters: [30, 90] });
});

test('EventCommandList formats Random ranges cleanly across all 9 commands', () => {
    const list = Object.create(EventCommandList.prototype);
    list.eventEditor = { databaseManager: { data: { actors: [null, { id: 1, name: 'Harold' }] } } };
    const desc = (code, parameters) => list.getCommandInfo({ code, indent: 0, parameters }, { list: [] }, 0).description;

    assert.equal(desc(230, [30, 90]), '30–90 frames (0.50–1.50s)');
    assert.equal(desc(230, [60]), '60 frames (1.00s)');
    assert.equal(desc(311, [0, 1, 1, 2, 10, true, 25]), 'Harold, -10–25 (Allow Death)');
    assert.equal(desc(312, [0, 1, 0, 2, 5, 15]), 'Harold, +5–15');
    assert.equal(desc(326, [0, 1, 0, 2, 3, 9]), 'Harold, +3–9');
    assert.equal(desc(315, [0, 1, 0, 2, 50, true, 120]), 'Harold, +50–120 (Show)');
    assert.equal(desc(316, [0, 1, 0, 2, 1, false, 3]), 'Harold, +1–3');
    assert.equal(desc(331, [0, 1, 2, 20, false, 60]), '#1 -20–60');
    assert.equal(desc(332, [-1, 0, 2, 4, 12]), 'Entire Troop +4–12');
    assert.equal(desc(342, [0, 0, 2, 10, 30]), '#1 +10–30');
});

test('runtime Game_Interpreter executes Random ranges for all 9 commands including reversed bounds', () => {
    const { state, interp, setRoll } = createRuntime();

    // Roll minimum (0 offset) and maximum (999 clamped to range).
    setRoll(0);
    interp.command311([0, 1, 1, 2, 10, false, 25]); // -10
    assert.equal(state.hp, 90);

    setRoll(999);
    interp.command311([0, 1, 0, 2, 25, false, 10]); // reversed bounds -> +25
    assert.equal(state.hp, 115);

    setRoll(5);
    interp.command312([0, 1, 0, 2, 10, 20]); // +15
    assert.equal(state.mp, 65);

    setRoll(999);
    interp.command326([0, 1, 0, 2, 5, 12]); // +12
    assert.equal(state.tp, 32);

    setRoll(10);
    interp.command315([0, 1, 0, 2, 50, false, 70]); // +60
    assert.equal(state.exp, 160);

    setRoll(2);
    interp.command316([0, 1, 0, 2, 1, false, 4]); // +3
    assert.equal(state.level, 8);

    setRoll(15);
    interp.command331([0, 1, 2, 20, false, 50]); // -35
    assert.equal(state.enemyHp, 165);

    setRoll(0);
    interp.command332([0, 1, 2, 10, 30]); // -10
    assert.equal(state.enemyMp, 70);

    setRoll(999);
    interp.command342([0, 0, 2, 5, 15]); // +15
    assert.equal(state.enemyTp, 25);

    // Wait fixed & random (including reversed bounds).
    interp.command230([45]);
    assert.equal(state.waited, 45);
    setRoll(0);
    interp.command230([30, 90]);
    assert.equal(state.waited, 30);
    setRoll(999);
    interp.command230([90, 30]);
    assert.equal(state.waited, 90);
    // Wait with null second param is treated as fixed duration, not 0..N random.
    interp.command230([45, null]);
    assert.equal(state.waited, 45);
});

test('DatabaseTroopEditor enemySlotDescription formats Random ranges for 331/332/342', () => {
    const src = fs.readFileSync(path.join(editorRoot, 'src', 'database', 'DatabaseTroopEditor.js'), 'utf8');
    const DatabaseTroopEditor = vm.runInNewContext(`${src}\nDatabaseTroopEditor;`, { window: {}, console });
    const ed = Object.create(DatabaseTroopEditor.prototype);
    ed.databaseManager = {};
    ed.enemySlotLabel = idx => (idx === -1 ? 'Entire Troop' : `#${idx + 1} Slime`);
    assert.equal(ed.enemySlotDescription({ code: 331, parameters: [0, 1, 2, 20, false, 50] }), '#1 Slime: -20–50');
    assert.equal(ed.enemySlotDescription({ code: 332, parameters: [0, 0, 2, 5, 15] }), '#1 Slime: +5–15');
    assert.equal(ed.enemySlotDescription({ code: 342, parameters: [-1, 0, 2, 10, 25] }), 'Entire Troop: +10–25');
});
