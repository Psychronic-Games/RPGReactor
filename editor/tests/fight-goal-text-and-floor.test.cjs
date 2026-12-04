'use strict';
// Two things a battle command's dialog writes and the game reads:
// - a goal's Shown as (`goalText`): the goal keeps the words with it (`text`), the goal line, the Goal page and the
//   banner show them as written, a goal with none is worded as before, and a save keeps them;
// - Spawn Unit's floor (`height`, tiles over the map's zero): written for a tile when one is set, left out on the
//   ground and for the other places, kept when the command is opened and stored again.
const assert = require('node:assert/strict');
const test = require('node:test');
const { fightWorld, event } = require('./helpers/fight-world.cjs');
const FightCommandEditor = require('../src/event/commands/FightCommandEditor.js');

const plain = value => JSON.parse(JSON.stringify(value));
/** A Tactical battle under way against one enemy that does not fall. */
function battle(options = {}) {
    const w = fightWorld(Object.assign({ events: [event(2, 15, 10, { note: '<unit: enemy 1>' })] }, options));
    w.$dataEnemies[1].params[0] = 9999;
    return w;
}
const command = (w, name, args) => w.PluginManager.callCommand({ _eventId: 1 }, 'RPGReactor', name, FightCommandEditor.build(name, args).parameters[3]);

test('a goal keeps the words typed for it, trimmed, and one with none has none', () => {
    const F = battle().ReactorFight;
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'switch', goalSwitchId: 9, goalText: '  Hold the gate  ' })), { type: 'switch', switchId: 9, text: 'Hold the gate' });
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'variable', goalVariableId: 3, goalValue: 5, goalText: 'Light five beacons' })), { type: 'variable', variableId: 3, value: 5, text: 'Light five beacons' });
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'survive', turnsToSurvive: 4, goalText: 'Wait for the tide' })), { type: 'survive', turns: 4, text: 'Wait for the tide' });
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'defeatAll', goalText: 'Clear the hall' })), { type: 'defeatAll', text: 'Clear the hall' });
    // Blank, only spaces, or not words at all: the goal is as it was before there were words.
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'switch', goalSwitchId: 9, goalText: '' })), { type: 'switch', switchId: 9 });
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'switch', goalSwitchId: 9, goalText: '   ' })), { type: 'switch', switchId: 9 });
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'survive', turnsToSurvive: 4 })), { type: 'survive', turns: 4 });
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'survive', turnsToSurvive: 4, goalText: 7 })), { type: 'survive', turns: 4 });
    assert.deepEqual(plain(F.objectiveOfArgs({})), { type: 'defeatAll' });
    // A goal that cannot be kept is the plain one, in its own words.
    assert.deepEqual(plain(F.objectiveOfArgs({ objective: 'switch', goalSwitchId: 0, goalText: 'Hold the gate' })), { type: 'defeatAll' });
    // A goal handed over whole (a battle's start, a save read back) keeps them the same way.
    assert.deepEqual(plain(F.normalizeObjective({ type: 'switch', switchId: 2, text: ' Hold ' })), { type: 'switch', switchId: 2, text: 'Hold' });
    assert.deepEqual(plain(F.normalizeObjective({ type: 'switch', switchId: 2, text: ' ' })), { type: 'switch', switchId: 2 });
});

test('the goal line shows the typed words, and the battle\'s own where there are none', () => {
    const w = battle();
    const fight = w.$gameFight;
    fight.start({ mode: 'tactical' });
    assert.equal(fight.goalText(), 'Defeat all enemies');
    assert.equal(fight.objectiveText(), 'Enemies left: 1');

    command(w, 'ChangeBattleGoal', { objective: 'switch', goalSwitchId: 9 });
    assert.equal(fight.goalText(), 'Complete the objective', 'a switch goal with no words');
    assert.equal(fight.objectiveText(), 'Complete the objective');
    command(w, 'ChangeBattleGoal', { objective: 'switch', goalSwitchId: 9, goalText: ' Hold the gate until dawn ' });
    assert.equal(fight.goalText(), 'Hold the gate until dawn');
    assert.equal(fight.objectiveText(), 'Hold the gate until dawn', 'the HUD\'s line too');

    command(w, 'ChangeBattleGoal', { objective: 'variable', goalVariableId: 3, goalValue: 5 });
    assert.equal(fight.goalText(), 'Complete the objective');
    command(w, 'ChangeBattleGoal', { objective: 'variable', goalVariableId: 3, goalValue: 5, goalText: 'Light %1 beacons \\V[3]' });
    assert.equal(fight.goalText(), 'Light %1 beacons \\V[3]', 'as written: nothing is put into the words');
    assert.equal(fight.objectiveText(), 'Light %1 beacons \\V[3]');

    // A goal the battle words and counts by itself, with and without words of its author's.
    command(w, 'ChangeBattleGoal', { objective: 'survive', turnsToSurvive: 50 });
    assert.equal(fight.goalText(), 'Survive 50 turns');
    assert.match(fight.objectiveText(), /^Survive: \d+ turns left$/);
    command(w, 'ChangeBattleGoal', { objective: 'survive', turnsToSurvive: 50, goalText: 'Wait for the tide' });
    assert.equal(fight.goalText(), 'Wait for the tide');
    assert.equal(fight.objectiveText(), 'Wait for the tide');
    assert.ok(fight.isActive(), 'the words change what is shown, not what wins');
    command(w, 'ChangeBattleGoal', { objective: 'defeatAll' });
    assert.equal(fight.goalText(), 'Defeat all enemies', 'the next goal does not keep the last one\'s words');
});

test('a battle started with words for its goal shows them, announces a change in them and keeps them through a save', () => {
    const w = battle({ tactical: true });
    const fight = w.$gameFight;
    command(w, 'StartMapBattle', { mode: 'tactical', troopId: 0, objective: 'switch', goalSwitchId: 9, goalText: 'Hold the gate' });
    assert.ok(fight.isActive());
    assert.deepEqual(plain(fight.objective()), { type: 'switch', switchId: 9, text: 'Hold the gate' });
    assert.equal(fight.goalText(), 'Hold the gate');
    assert.equal(fight.objectiveText(), 'Hold the gate');
    // What a save writes and reads back.
    const saved = plain(fight);
    assert.deepEqual(saved._options.objective, { type: 'switch', switchId: 9, text: 'Hold the gate' });
    assert.deepEqual(plain(w.ReactorFight.normalizeObjective(saved._options.objective)), saved._options.objective);
    fight._options.objective = saved._options.objective;
    assert.equal(fight.goalText(), 'Hold the gate');
    // The banner says the new goal in its author's words.
    command(w, 'ChangeBattleGoal', { objective: 'variable', goalVariableId: 3, goalValue: 5, goalText: 'Light the beacons' });
    assert.equal(fight.notice(), 'New goal: Light the beacons');
});

const context = { map: { id: 1, width: 30, height: 30, note: '', events: [null] }, event: { id: 1, x: 3, y: 3 }, enemies: [null, { id: 1, name: 'Slime' }], actors: [null, { id: 1, name: 'Ann' }] };
const trip = stored => FightCommandEditor.argsOf('SpawnUnit', stored, FightCommandEditor.formOf('SpawnUnit', stored, context), context);

test('Spawn Unit stores the floor of its tile, and nothing for the ground or the other places', () => {
    const F = FightCommandEditor;
    const onBridge = { record: 'enemy', id: 1, team: 'enemy', at: 'cell', x: 7, y: 4, height: 2 };
    const onGround = { record: 'enemy', id: 1, team: 'enemy', at: 'cell', x: 7, y: 4 };
    assert.equal(F.formOf('SpawnUnit', onBridge, context).height, 2);
    assert.equal(F.formOf('SpawnUnit', onGround, context).height, '');
    assert.equal(F.formOf('SpawnUnit', null, context).height, '', 'a new command names no floor');
    assert.deepEqual(trip(onBridge), onBridge, 'opened and stored again, the floor stays');
    assert.deepEqual(trip(onGround), onGround);
    assert.equal('height' in trip(onGround), false);
    assert.deepEqual(trip(Object.assign({}, onBridge, { height: '2.5' })), Object.assign({}, onBridge, { height: 2.5 }), 'a number, as the game reads it');
    assert.equal(trip(Object.assign({}, onBridge, { height: 0 })).height, 0, 'the map\'s zero is a floor like any other');
    assert.equal('height' in trip(Object.assign({}, onBridge, { height: '' })), false, 'a blank stored by hand is the ground');
    assert.equal('height' in trip(Object.assign({}, onBridge, { height: 'up' })), false);

    // The field as the dialog reads it: text.
    const form = F.formOf('SpawnUnit', onGround, context);
    form.height = ' 1.256 ';
    assert.equal(F.argsOf('SpawnUnit', onGround, form, context).height, 1.26);
    form.height = '';
    assert.equal('height' in F.argsOf('SpawnUnit', onBridge, form, context), false, 'cleared: back on the ground');
    form.height = '   ';
    assert.equal('height' in F.argsOf('SpawnUnit', onBridge, form, context), false);

    // The other places name no floor, whatever was stored or typed.
    for (const at of ['event', 'variables']) {
        const stored = Object.assign({}, onBridge, { at, eventId: 0 });
        assert.equal(F.formOf('SpawnUnit', stored, context).height, '', at);
        assert.equal('height' in trip(stored), false, at);
        const moved = F.formOf('SpawnUnit', onBridge, context);
        moved.at = at; moved.varX = 3; moved.varY = 4;
        assert.equal('height' in F.argsOf('SpawnUnit', onBridge, moved, context), false, at + ', changed in the dialog');
    }
});

test('a pick on the map sets the floor it names and keeps a typed one only on its own tile', () => {
    const F = FightCommandEditor;
    const form = F.formOf('SpawnUnit', { record: 'enemy', id: 1, team: 'enemy', at: 'cell', x: 7, y: 4, height: 2 }, context);
    // The pickers of today name a tile and a facing.
    F.picked(form, { x: 7, y: 4, direction: 6 });
    assert.deepEqual([form.tileX, form.tileY, form.height, form.direction], [7, 4, 2, 6], 'the same tile: its floor stays');
    F.picked(form, { x: 8, y: 4 });
    assert.deepEqual([form.tileX, form.tileY, form.height], [8, 4, ''], 'another tile: on its ground until a floor is typed');
    F.picked(form, null);
    assert.deepEqual([form.tileX, form.tileY, form.height], [8, 4, '']);
    // A pick that names where the unit would stand.
    F.picked(form, { x: 9, y: 4, height: 3.004, z: 3 });
    assert.equal(form.height, 3);
    F.picked(form, { x: 9, y: 5, height: 0.5, z: 0 });
    assert.equal(form.height, '', 'the tile\'s own ground is no floor to store');
    F.picked(form, { x: 9, y: 6, height: 1.5 });
    assert.equal(form.height, 1.5);
});

test('the list line names the floor of a unit on one', () => {
    const line = args => FightCommandEditor.summary('SpawnUnit', args, context);
    assert.equal(line({ record: 'enemy', id: 1, team: 'enemy', at: 'cell', x: 7, y: 4 }), 'Slime (enemy) at (7, 4)');
    assert.equal(line({ record: 'enemy', id: 1, team: 'enemy', at: 'cell', x: 7, y: 4, height: 2 }), 'Slime (enemy) at (7, 4) · Height: 2');
    assert.equal(line({ record: 'enemy', id: 1, team: 'enemy', at: 'cell', x: 7, y: 4, height: '' }), 'Slime (enemy) at (7, 4)');
    assert.equal(line({ record: 'enemy', id: 1, team: 'enemy', at: 'cell', x: 7, y: 4, direction: 4, height: 2.5, stay: true }), 'Slime (enemy) at (7, 4), facing left · Height: 2.5 · stays after the battle');
    assert.equal(line({ record: 'enemy', id: 1, team: 'enemy', at: 'event', eventId: 0, height: 2 }), 'Slime (enemy) next to this event');
});

test('the game puts a spawned unit on the tile whether or not the command names a floor', () => {
    const w = battle();
    w.$gameFight.start({ mode: 'tactical' });
    const spawn = args => {
        const before = new Set(w.$gameFight.units({ team: 'enemy' }).map(unit => unit.id));
        command(w, 'SpawnUnit', args);
        const unit = w.$gameFight.units({ team: 'enemy' }).find(made => !before.has(made.id));
        const at = w.$gameMap.event(unit.eventId);
        return [at.x, at.y];
    };
    // This world's map has one level: the floor asked for changes nothing here, and the command still runs.
    assert.deepEqual(spawn(trip({ record: 'enemy', id: 2, team: 'enemy', at: 'cell', x: 10, y: 10 })), [10, 10]);
    assert.deepEqual(spawn(trip({ record: 'enemy', id: 2, team: 'enemy', at: 'cell', x: 12, y: 10, height: 2 })), [12, 10]);
});
