'use strict';
// The end of a turn of the player's in a Tactical battle (runtime/reactor_fight_tactical.js, the "face" stage): the
// unit is turned the way the player chooses before its turn passes, unless the project says not
// (`reactorBattle.chooseFacing: false`); and what a blow from the side or from behind deals, the project's own
// (`reactorBattle.flank`, Database › System 1 › Battles) or the game's 1.2 and 1.5. With the flyers' rule that
// what sticks out of a big body (a craft's nose) needs room too (`flyFits`), and the party set down beside a
// vehicle as a battle begins aboard it (reactor_vehicles_mount.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fightWorld, event } = require('./helpers/fight-world.cjs');

const unit = (id, x, y, text) => event(id, x, y, { note: `<unit: ${text}>` });
const world = (battle = {}) => fightWorld({ tactical: true, events: [unit(1, 15, 8, 'enemy 1')], system: { reactorBattle: Object.assign({ hints: false }, battle) } });
const hero = w => w.$gameFight._units.find(u => u.actorId === 1);
function begin(w) {
    w.$dataEnemies[1].note = '<move: 0>';
    assert.ok(w.$gameFight.start({ mode: 'tactical' }) > 0);
    w.run(600, () => w.$gameFight.awaitsPlayer());
    return w.$gameFight;
}

test('Wait: the player turns the unit, Cancel is back to the menu, OK ends the turn facing that way', () => {
    const w = world({ chooseFacing: true }), fight = begin(w), me = hero(w), c = fight.character(me);
    assert.equal(fight.commandSelectUnit(me.id), true);
    assert.equal(fight.commandMoveTo(c.x, c.y), true);
    assert.equal(fight._act.stage, 'command');
    assert.equal(fight.commandWait(), true);
    assert.deepEqual([fight._act.stage, fight.tacticalState(), fight.awaitsPlayer()], ['face', 'facing', true], 'the turn waits for a facing');
    const started = c.direction();
    assert.equal(fight.commandFace(started === 4 ? 6 : 4), true);
    assert.notEqual(c.direction(), started);
    assert.equal(fight.commandCancel(), true);
    assert.deepEqual([fight._act.stage, c.direction()], ['command', started], 'back to the menu, facing as before');
    assert.equal(fight.commandWait(), true);
    assert.equal(fight.commandFace(8), true);
    // The pointer turns it toward a cell: the way from its nearest cell, the longer step.
    assert.equal(fight.facingToward(c.x + 5, c.y + 1), 6);
    assert.equal(fight.facingToward(c.x, c.y), 0, 'not on its own cell');
    assert.equal(fight.commandFaceDone(), true);
    assert.equal(c.direction(), 8, 'the turn ended facing the way chosen');
    assert.equal(fight.tac().acted[me.id], true);
    assert.notEqual(fight._act && fight._act.unitId === me.id && fight._act.stage, 'face');
});

test('after an attack the facing step comes once the blow has landed; Cancel there does not take the turn back', () => {
    const w = fightWorld({ tactical: true, events: [unit(1, 6, 2, 'enemy 1')], system: { reactorBattle: { hints: false, chooseFacing: true } } });
    w.$dataEnemies[1].params[0] = 500;
    const fight = begin(w), me = hero(w), c = fight.character(me);
    assert.ok(fight.commandSelectUnit(me.id));
    assert.ok(fight.commandMoveTo(5, 2));
    w.run(200, () => fight.tacticalState() === 'command');
    assert.ok(fight.commandAttack());
    assert.ok(fight.commandTarget(6, 2));
    assert.equal(fight.tacticalState(), 'acting');
    w.run(400, () => fight.tacticalState() === 'facing');
    assert.deepEqual([fight._act.stage, fight._act.unitId, c.direction()], ['face', me.id, 6], 'the blow played; it still faces its target');
    assert.equal(fight.commandCancel(), false, 'nothing to go back to after an action');
    assert.equal(fight._act.stage, 'face');
    assert.ok(fight.commandFace(8));
    assert.ok(fight.commandFaceDone());
    assert.equal(c.direction(), 8);
    assert.equal(fight.unitInfo(me).acted, true);
});

test('a project that turns it off: Wait ends the turn at once, facing the nearest enemy', () => {
    const w = world({ chooseFacing: false }), fight = begin(w), me = hero(w), c = fight.character(me);
    assert.equal(w.ReactorFight.choosesFacing(), false);
    fight.commandSelectUnit(me.id);
    fight.commandMoveTo(c.x, c.y);
    assert.equal(fight.commandWait(), true);
    assert.equal(fight.tac().acted[me.id], true);
    assert.equal(c.direction(), 6, 'toward the enemy, east of it');
});

test('a blow from the side or behind deals the project\'s share of the damage, else 1.2 and 1.5', () => {
    let F = world().ReactorFight;
    assert.deepEqual([F.flankRate('front'), F.flankRate('side'), F.flankRate('back')], [1, 1.2, 1.5]);
    F = world({ flank: { side: 1.35, back: 2 } }).ReactorFight;
    assert.deepEqual([F.flankRate('front'), F.flankRate('side'), F.flankRate('back')], [1, 1.35, 2]);
    F = world({ flank: { side: 0, back: 99 } }).ReactorFight;
    assert.deepEqual([F.flankRate('side'), F.flankRate('back')], [0.5, 5], 'within the limits');
    const source = fs.readFileSync(path.join(__dirname, '../../runtime/reactor_fight_tactical.js'), 'utf8');
    assert.match(source, /strike\.damageRate = F\.flankRate\(strike\.flank\)/, 'the damage takes it');
});

test('a big flyer\'s body fits only where what sticks out of it has room too; a battle begun aboard sets the party down outside the vehicle, seen', () => {
    const runtime = name => fs.readFileSync(path.join(__dirname, '../../runtime', name), 'utf8');
    const tactical = runtime('reactor_fight_tactical.js');
    const fits = tactical.slice(tactical.indexOf('    function flyFits('), tactical.indexOf('    function bodyTop('));
    assert.match(fits, /bodyHulls\[at >> 2\][\s\S]*hull\.over[\s\S]*flyOpen\(ax \+ over\[i\], ay \+ over\[i \+ 1\], h\)/, 'the hull\'s overhang is asked at the flight\'s height');
    const settle = tactical.slice(tactical.indexOf('    function settleFlyer('), tactical.indexOf('F.settleOut = function'));
    assert.match(settle, /bodyAs\(entry\.tall, entry\.hulls\)/, 'a flyer settled at the start is measured with its own hulls');
    // Begun in the air with its body in a house taller than it may fly: put beside it, not left in the wall (the owner, 2026-12-03).
    assert.match(settle, /const room = flyRoom\(x, y, rects, i \* 4, h0, ceilingAt\(x, y\)\);[\s\S]*placeUnit\(fight, unit, character, put\.x, put\.y, put\.d, put\.h\)/, 'no height has room where it is: the nearest place that does');
    const mount = runtime('reactor_vehicles_mount.js');
    const begin = mount.slice(mount.indexOf('M.begin = function'), mount.indexOf('const follow = function'));
    assert.ok(begin.indexOf('forgetFootprints') < begin.indexOf('freeSpotNear'), 'the riders\' bodies are known before anyone is set down beside them');
    assert.match(begin, /freeSpotNear\(p\.x, p\.y, 1, Number\.isFinite\(ground\) \? ground : undefined\)/, 'on the ground, not on the craft\'s deck');
    assert.match(begin, /follower\._rrPassenger = 0;/, 'off its passenger seat');
    const followers = runtime('reactor_objects_followers.js');
    assert.match(followers, /if \(\$gamePlayer\._rrWas && fightHere\(\)\) return unseen\(this\) \|\| !!\$gamePlayer\._rrWas\.transparent;/, 'a leader hidden in its vehicle hides no follower in a battle');
});

test('a big unit is aimed with its body; a one-tile unit is not snapped; a refused turn is said', () => {
    const w = world({ chooseFacing: true }), fight = begin(w), me = hero(w), c = fight.character(me);
    fight.commandSelectUnit(me.id);
    assert.equal(w.ReactorFight.Input.bigStop(fight, c.x + 9, c.y + 9), null, 'one tile: the cursor goes where it is pointed');
    assert.equal(w.ReactorFight.term('whyNoTurn'), 'No room to turn that way');
    const source = fs.readFileSync(path.join(__dirname, '../../runtime/reactor_fight_tactical.js'), 'utf8');
    assert.match(source, /const snap = act\.stage === "move" \? In\.bigStop\(fight, cell\.x, cell\.y\) : null;/);
    assert.match(source, /if \(fight\.announce\) fight\.announce\(F\.term \? F\.term\("whyNoTurn"\) : ""\);/);
});

test('the facing step reads the keys as the battle runs: the arrows turn the unit, OK ends its turn; an arrow shows the way', () => {
    // The battle's update had no branch for the facing step: the keys and the pointer were never read there, and the
    // turn waited for ever (the owner, 2026-12-03: Overwatch on the Shuttle's roof, "a soft lock").
    const w = world({ chooseFacing: true }), fight = begin(w), me = hero(w), c = fight.character(me);
    fight.commandSelectUnit(me.id);
    fight.commandMoveTo(c.x, c.y);
    assert.equal(fight.commandWait(), true);
    assert.equal(fight._act.stage, 'face');
    let held = '';
    w.Input.isRepeated = name => name === held;
    w.Input.isTriggered = name => name === held;
    w.Graphics.frameCount += 5;
    const press = (name, d) => { held = name; w.Graphics.frameCount++; w.run(1); held = ''; w.Graphics.frameCount++; w.run(1); if (d) assert.equal(c.direction(), d, name); };
    press('left', 4);
    press('up', 8);
    press('right', 6);
    const M = w.ReactorFight.Marks;
    M.collect(fight);
    assert.equal(M.facing && M.facing.d, 6, 'the arrow points the way the unit faces');
    assert.ok(M.facing.x > c.x + 1 && Math.abs(M.facing.y - (c.y + 0.5)) < 1e-9, 'just past the side it faces');
    press('ok');
    assert.notEqual(fight._act && fight._act.unitId === me.id && fight._act.stage, 'face', 'OK ended the turn');
    assert.equal(c.direction(), 6);
    M.collect(fight);
    assert.equal(M.facing, null, 'no arrow outside the facing step');
    const source = fs.readFileSync(path.join(__dirname, '../../runtime/reactor_fight_tactical.js'), 'utf8');
    assert.match(source, /again\("left"\) \|\| again\(F\.key\("panLeft"\)\) \? 4/, 'the view\'s keys (W A S D) turn it too');
    assert.match(source, /const slideX = facing \|\|/, 'and do not slide the view meanwhile');
});
