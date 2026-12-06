'use strict';
// A big vehicle's deck in a Tactical battle (runtime/reactor_vehicles_mount.js, Decks): the top of a vehicle whose
// body covers two cells or more both ways is a place to stand while the battle lasts. The world reads it as a
// surface (Reactor3D.groundDeck, a level in ReactorPhysics.levelsAt); a grapple takes hold of its edge; whoever
// stands on it is carried as it flies and turned as it turns; when it is wrecked they fall, and when the battle
// ends they are put on the ground. The owner, 2026-11-29: "some of the other characters can grapple up to the
// shuttle and stand on its roof".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { boardWorld, bike, BIKE_MODEL } = require('./helpers/vehicles-board-world.cjs');

const combatSource = fs.readFileSync(path.resolve(__dirname, '..', '..', 'runtime', 'reactor_vehicles_combat.js'), 'utf8');
const W = 60, H = 40;

/** The party aboard a Shuttle five cells long and three wide (a typed size), a raider far off; the battle begun. */
function world() {
    const w = boardWorld({ width: W, height: H, party: [1, 2],
        types: [null, { id: 1, name: 'Shuttle', kind: 'shuttle', medium: 'air', classId: 1, flight: { height: 20 }, handling: { speed: 25 },
            model: { name: BIKE_MODEL, file: 'test-bike', size: 4 } }],
        vehicles: [bike(31, 24, 20, { type: 1, yaw: 90 })],
        events: [{ id: 40, name: 'Raider', note: '', x: 50, y: 30, rrUnit: { team: 'enemy', record: 'enemy', id: 1 },
            pages: [{ conditions: { actorId: 1, actorValid: false, itemId: 1, itemValid: false, selfSwitchCh: 'A', selfSwitchValid: false, switch1Id: 1, switch1Valid: false, switch2Id: 1, switch2Valid: false, variableId: 1, variableValid: false, variableValue: 0 },
                directionFix: false, image: { tileId: 0, characterName: '', characterIndex: 0, direction: 4, pattern: 1 }, list: [{ code: 0, indent: 0, parameters: [] }], moveFrequency: 3,
                moveRoute: { list: [{ code: 0, parameters: [] }], repeat: true, skippable: false, wait: false }, moveSpeed: 4, moveType: 0, priorityType: 1, stepAnime: false, through: false, trigger: 0, walkAnime: true }] }],
        sidecar: { eventSize: { 31: [5, 3] }, eventSizeAnchor: 'center' },
        prepare(data, ctx) { vm.runInContext(combatSource, ctx, { filename: 'reactor_vehicles_combat.js' }); } });
    if (!w.hasAboard) w.stubAboard();
    w.$gameMap._reactorCamera3d = w.Reactor3D.Camera.normalizeState({ mode: 'thirdPerson' });
    w.F = w.ReactorFight; w.G = w.F.Grid; w.M = w.V.Mount; w.D = w.M.Decks;
    w.stand(25, 20, 4);
    assert.equal(w.board(31), true, 'aboard');
    w.run(2);
    assert.ok(w.$gameFight.start({ mode: 'tactical', who: 'all', canLose: true }) > 0);
    w.run(600, () => w.$gameFight.awaitsPlayer());
    w.fight = w.$gameFight;
    w.lead = w.fight._units.find(unit => unit.party && w.fight.character(unit) === w.$gamePlayer);
    w.other = w.fight._units.find(unit => unit.party && unit !== w.lead);
    w.run(2);
    w.deck = () => w.D.list.find(deck => deck.event === w.vehicle(31));
    // Up two flying steps, where it is: a deck well off the ground.
    const fight = w.fight, p = w.$gamePlayer;
    if (fight._act.stage === 'pick') assert.equal(fight.commandSelectUnit(w.lead.id), true);
    const up = fight.moveCells().find(cell => cell.x === p.x && cell.y === p.y && cell.h > w.G.heightOf(p) + w.F.FLY_STEP * 1.5);
    assert.ok(up, 'two flying steps up');
    assert.equal(fight.commandMoveTo(up.x, up.y, up.h, true), true);
    w.run(600, () => fight._act && fight._act.stage === 'command');
    w.run(30);
    return w;
}

/** Puts a character on a deck's cell, standing at its top (as a grapple or a step onto it leaves one). */
function standOnDeck(w, character, x, y) {
    const deck = w.deck();
    w.Game_CharacterBase.prototype.locate.call(character, x, y);
    character._reactorGround = character._reactorAlt = deck.top;
    w.run(3);
}

const cellsOf = deck => Array.from(deck.cells.keys(), key => [key % 65536, Math.floor(key / 65536)]);

test('a vehicle two cells or more across both ways has a deck at its top, which the world reads as a surface and a level', () => {
    const w = world(), deck = w.deck(), R = w.Reactor3D, P = w.ReactorPhysics;
    assert.ok(deck, 'the shuttle has a deck');
    assert.equal(deck.cells.size, 15, 'five by three cells');
    assert.ok(deck.top > deck.base + 0.2, 'its top over its base: ' + deck.base + ' to ' + deck.top);
    const [x, y] = cellsOf(deck)[0];
    assert.equal(R.groundHeightAt(w.$dataMap, x + 0.5, y + 0.5, deck.top), deck.top, 'at its top: the deck');
    assert.ok(R.groundHeightAt(w.$dataMap, x + 0.5, y + 0.5, 0) < deck.base, 'at the ground: the ground under it');
    const levels = P.levelsAt(w.$dataMap, x, y);
    const top = levels.find(level => level.kind === 'deck');
    assert.ok(top && top.stand && Math.abs(top.top - deck.top) < 1e-9, 'a level to stand on');
    assert.ok(levels[0].ceiling <= deck.base + 1e-9, 'the ground under it roofed by its keel');
    assert.ok(!P.levelsAt(w.$dataMap, 5, 5).some(level => level.kind === 'deck'), 'nowhere else');
});

test('a grapple from the ground beside the deck takes hold of its edge', () => {
    const w = world(), deck = w.deck(), P = w.ReactorPhysics;
    const xs = cellsOf(deck).map(c => c[0]), ys = cellsOf(deck).map(c => c[1]);
    const from = { x: Math.min(...xs) - 2, y: ys[0] };
    const targets = P.grappleTargets(w.$dataMap, from.x, from.y, 0, 8, deck.top + 2);
    assert.ok(targets.some(t => deck.cells.has(t.y * 65536 + t.x) && Math.abs(t.to - deck.top) < 1e-6), 'an edge of the deck: ' + JSON.stringify(targets.slice(0, 3)));
});

test('one standing on the deck is carried as the shuttle flies and turned with it as it turns', () => {
    const w = world(), fight = w.fight, p = w.$gamePlayer, c = fight.character(w.other);
    const deck = w.deck();
    standOnDeck(w, c, p.x - 1, p.y);
    assert.ok(Math.abs(c._reactorGround - deck.top) < 1e-6, 'it stays on the deck');
    // The leader's next turn (it moved already this one).
    assert.equal(fight.commandWait(), true);
    for (let i = 0; i < 20 && !(fight.awaitsPlayer() && fight._act.player && fight._act.unitId === w.lead.id && fight._act.stage === 'move'); i++) {
        w.run(600, () => fight.awaitsPlayer());
        if (fight._act.stage === 'pick') fight.commandSelectUnit(fight.pendingUnits().includes(w.lead) ? w.lead.id : fight.pendingUnits()[0].id);
        else if (fight._act.unitId !== w.lead.id) fight.commandWait();
    }
    const to = fight.moveCells().find(cell => cell.x === p.x + 3 && cell.y === p.y && Math.abs(cell.h - w.G.heightOf(p)) < 0.5);
    assert.ok(to, 'three cells east at its height');
    const off = [c.x - p.x, c.y - p.y];
    assert.equal(fight.commandMoveTo(to.x, to.y, to.h, true), true);
    w.run(600, () => fight._act && fight._act.stage === 'command');
    w.run(10);
    assert.deepEqual([c.x - p.x, c.y - p.y], off, 'where it stood on the deck: ' + [c.x, c.y] + ' by ' + [p.x, p.y]);
    assert.ok(Math.abs(c._reactorGround - w.deck().top) < 1e-6, 'at the deck\'s top');
    assert.ok(w.D.stats.carried > 0);
    // A half turn: the other side of the shuttle's cell.
    assert.equal(fight.commandFace(4), true);
    w.run(10);
    assert.deepEqual([c.x - p.x, c.y - p.y], [-off[0] || 0, -off[1] || 0], 'turned about the shuttle: ' + [c.x, c.y] + ' by ' + [p.x, p.y]);
    assert.ok(w.deck().cells.has(c.y * 65536 + c.x), 'still on the deck');
});

test('a deck that is gone lets its standers fall, a fall\'s share of HP taken; the battle\'s end puts them on the ground', () => {
    const w = world(), fight = w.fight, p = w.$gamePlayer, c = fight.character(w.other), battler = fight.battler(w.other);
    const deck = w.deck();
    standOnDeck(w, c, p.x + 1, p.y);
    const hp = battler.hp;
    // Wrecked: it has no deck any more.
    const unit = fight.vehicleUnits().find(u => u.eventId === 31);
    w.V.battler(w.vehicle(31)).setHp(0);
    fight.wreckVehicle(unit);
    w.run(3);
    assert.equal(w.deck(), undefined, 'no deck on a wreck');
    assert.ok(c._reactorGround < deck.base, 'on the ground: ' + c._reactorGround);
    assert.ok(w.D.stats.dropped > 0);
    if (deck.top - c._reactorGround > w.ReactorPhysics.settings().fallFrom) assert.ok(battler.hp < hp, 'the fall hurt: ' + hp + ' to ' + battler.hp);
    // A new battle aboard another deck would end the same way; here the end puts nobody wrongly.
    fight.end(0);
    w.run(300, () => !fight.isActive());
    assert.equal(w.D.list.length, 0, 'no decks once the battle is over');
});

test('the battle\'s end puts whoever stands on a deck on the ground beside the vehicle', () => {
    const w = world(), fight = w.fight, p = w.$gamePlayer, c = fight.character(w.other);
    standOnDeck(w, c, p.x - 1, p.y);
    fight.end(0);
    w.run(300, () => !fight.isActive());
    w.run(3);
    assert.ok(c._reactorGround < 1, 'on the ground: ' + c._reactorGround);
    assert.equal(w.D.list.length, 0);
});

test('a vehicle wrecked in a battle is mended when it is won though a load or a return lost the session\'s units; a wreck lies wrecked on the map again (audit 2026-12-06)', () => {
    const w = world(), fight = w.fight;
    const unit = fight.vehicleUnits().find(u => u.eventId === 31), battler = w.V.battler(w.vehicle(31));
    battler.setHp(0);
    fight.wreckVehicle(unit);
    assert.deepEqual(JSON.parse(JSON.stringify(fight._rrWrecked.events)), { [w.$gameMap.mapId() + ':31']: true }, 'kept on the battle, which a save keeps');
    // What a load or a map change does to the session's units: made again, knowing nothing of the wreck.
    unit.defeated = false;
    fight.end(0);
    w.run(300, () => !fight.isActive());
    assert.equal(battler.hp, 1, 'got up as far as the fallen');
    assert.equal(w.vehicle(31)._rrWreck, false);
    assert.equal(fight._rrWrecked, null);
    // Down outside a battle and the map set up again: its event is made anew, and lies wrecked.
    battler.setHp(0);
    const event = w.vehicle(31);
    event._rrWreck = false;
    w.V.refresh();
    assert.equal(event._rrWreck, true);
});
