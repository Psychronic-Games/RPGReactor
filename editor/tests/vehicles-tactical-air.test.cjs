'use strict';
// Aircraft in a Tactical battle (reactor_vehicles_mount.js, reactor_fight_tactical.js): a battle on the grid that
// starts aboard a flying vehicle keeps the party aboard, and its unit flies. It moves over anything, at heights a
// flying step apart (a move each), its body the aircraft's; its height is where it is drawn and where its reach,
// its sight and the blows it takes are counted from; reach to and from it is the distance in three dimensions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { boardWorld, bike, BIKE_MODEL } = require('./helpers/vehicles-board-world.cjs');

const combatSource = fs.readFileSync(path.resolve(__dirname, '..', '..', 'runtime', 'reactor_vehicles_combat.js'), 'utf8');
const W = 60, H = 40;
// A block of houses six tiles high, x 28 to 31, across the whole map: the ground goes no way round it.
const WALL = (x, y) => x >= 28 && x <= 31;

function world() {
    const elevation = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) elevation.push(WALL(x, y) ? 6 : 0);
    const w = boardWorld({ width: W, height: H, party: [1],
        types: [null, { id: 1, name: 'Shuttle', kind: 'shuttle', medium: 'air', classId: 1, equips: [1], flight: { height: 20 }, handling: { speed: 25 },
            model: { name: BIKE_MODEL, file: 'test-bike', size: 4 } }],
        vehicles: [bike(31, 24, 20, { type: 1, yaw: 90 })],
        events: [{ id: 40, name: 'Raider', note: '', x: 40, y: 20, rrUnit: { team: 'enemy', record: 'enemy', id: 1 },
            pages: [{ conditions: { actorId: 1, actorValid: false, itemId: 1, itemValid: false, selfSwitchCh: 'A', selfSwitchValid: false, switch1Id: 1, switch1Valid: false, switch2Id: 1, switch2Valid: false, variableId: 1, variableValid: false, variableValue: 0 },
                directionFix: false, image: { tileId: 0, characterName: '', characterIndex: 0, direction: 4, pattern: 1 }, list: [{ code: 0, indent: 0, parameters: [] }], moveFrequency: 3,
                moveRoute: { list: [{ code: 0, parameters: [] }], repeat: true, skippable: false, wait: false }, moveSpeed: 4, moveType: 0, priorityType: 1, stepAnime: false, through: false, trigger: 0, walkAnime: true }] }],
        sidecar: { elevation },
        prepare(data, ctx) {
            ctx.$dataSystem.equipTypes = ['', 'Gun'];
            ctx.$dataClasses[1].traits = ctx.$dataClasses[1].traits.concat([{ code: 51, dataId: 1, value: 1 }]);
            // Railguns: a gun whose battle range is 2 to 12.
            ctx.$dataWeapons[1] = { id: 1, name: 'Railguns', wtypeId: 1, etypeId: 1, params: [0, 0, 30, 0, 0, 0, 0, 0], traits: [], note: '<range: 2-12>', iconIndex: 0, animationId: 0 };
            vm.runInContext(combatSource, ctx, { filename: 'reactor_vehicles_combat.js' });
        } });
    if (!w.hasAboard) w.stubAboard();
    w.$gameMap._reactorCamera3d = w.Reactor3D.Camera.normalizeState({ mode: 'thirdPerson' });
    w.F = w.ReactorFight; w.G = w.F.Grid;
    w.stand(25, 20, 4);
    assert.equal(w.board(31), true, 'aboard');
    w.run(2);
    assert.equal(w.$gamePlayer._rrDrive.fly, 1, 'in free flight (the camera behind it)');
    return w;
}

/** The leader's unit. */
const leadOf = (w, fight) => fight._units.find(unit => unit.party && fight.character(unit) === w.$gamePlayer);

function begin(w) {
    assert.ok(w.$gameFight.start({ mode: 'tactical', who: 'all', canLose: true }) > 0);
    w.run(600, () => w.$gameFight.awaitsPlayer());
    assert.equal(w.$gameFight.awaitsPlayer(), true);
    const fight = w.$gameFight;
    if (fight._act.stage === 'pick') assert.equal(fight.commandSelectUnit(leadOf(w, fight).id), true);
    assert.equal(fight._act.stage, 'move');
    return fight;
}

test('a Tactical battle begun aboard an aircraft is fought on the grid, the party aboard, its unit a flyer', () => {
    const w = world(), fight = begin(w), p = w.$gamePlayer, unit = leadOf(w, fight);
    assert.equal(fight.mode(), 'tactical');
    assert.equal(fight._air, null, 'not turned into a battle in the air (Action)');
    assert.deepEqual([p._vehicleType, unit.mount, w.vehicle(31)._rrBoarded], ['reactor', 31, true], 'aboard, riding the shuttle');
    assert.equal(w.F.isFlyer(unit), true);
    assert.ok(Number.isFinite(p._rrTacFly), 'held at its height');
    // 25 tiles a second at 0.4 a tile: 10.
    assert.equal(w.F.moveOf(unit), 10);
    assert.equal(w.F.isBig(unit), true, 'its body is the shuttle\'s, more than one cell');
});

test('a flyer goes over what the ground cannot, a flying step up or down a move, never through a wall at its height', () => {
    const w = world(), fight = begin(w), G = w.G, p = w.$gamePlayer, unit = leadOf(w, fight);
    const h0 = w.G.heightOf(p), step = w.F.FLY_STEP;
    fight.ensureFlood(unit, 10);
    assert.equal(G.costAt(p.x, p.y, h0 + step), 1, 'a step up where it is costs a move');
    // Over the houses (6 high) only from 6 up: two flying steps up, the rest of the moves across.
    const cells = fight.moveCells();
    const over = cells.filter(cell => cell.x === 30 && cell.y === p.y);
    assert.ok(over.length && over.every(cell => cell.h >= 6 - 0.25), 'over the houses, only above their tops: ' + JSON.stringify(over));
    const beyond = cells.filter(cell => cell.x > 31);
    assert.ok(beyond.length > 0, 'and on beyond them, where no walker gets');
    assert.ok(!cells.some(cell => cell.x >= 28 && cell.x <= 31 && cell.h < 6 - 0.25), 'never into the houses');
    const heights = new Set(cells.filter(cell => cell.x === p.x - 2 && cell.y === p.y).map(cell => Math.round(cell.h - h0)));
    assert.ok(heights.has(0) && heights.has(step), 'two heights on a cell: ' + Array.from(heights));
});

test('moved up and across, it is drawn at its new height, its shuttle and rider with it', () => {
    const w = world(), fight = begin(w), p = w.$gamePlayer, e = w.vehicle(31), G = w.G;
    const h0 = G.heightOf(p), step = w.F.FLY_STEP;
    const to = fight.moveCells().find(cell => cell.x === p.x + 3 && cell.y === p.y && Math.abs(cell.h - (h0 + step * 2)) < 0.5);
    assert.ok(to, 'three across and two flying steps up is in reach');
    assert.equal(fight.commandMoveTo(to.x, to.y, to.h, true), true);
    w.run(600, () => fight._act && fight._act.stage === 'command');
    w.run(60);
    assert.deepEqual([p.x, p.y], [to.x, to.y]);
    assert.ok(Math.abs(G.heightOf(p) - to.h) < 0.01, 'the rider\'s height: ' + G.heightOf(p));
    assert.ok(Math.abs(e._reactorAlt - to.h) < 0.01 && Math.abs(e._reactorGround - to.h) < 0.01, 'the shuttle drawn there: ' + e._reactorAlt);
    assert.equal(p._rrTacFly, to.h);
});

test('reach to and from a flyer is the distance in three dimensions; a blow from beside does not climb to it', () => {
    const w = world(), F = w.F;
    const gun = { min: 2, max: 12, heightReach: { levels: 2, most: 0 } }, blade = { min: 1, max: 1, heightReach: { levels: 2, most: 0 } };
    assert.equal(F.withinReach(gun, 10, 6, 0, true), true, 'ten across, six up: 11.7');
    assert.equal(F.withinReach(gun, 11, 6, 0, true), false, 'eleven across, six up: 12.5');
    assert.equal(F.withinReach(blade, 1, 6, 0, true), false, 'a blade does not reach up six');
    assert.equal(F.withinReach(blade, 1, 1, 0, true), true, 'but one step up, it does');
    // From the air the shuttle's guns reach the raider standing below, as the range the player is shown.
    const fight = begin(w), p = w.$gamePlayer;
    const raider = fight.units({ team: 'enemy' })[0], rc = fight.character(raider);
    w.G.heightOf(p);
    const cells = fight.reachCells(leadOf(w, fight), (() => { const a = new w.Game_Action(w.V.battler(w.vehicle(31))); a.setAttack(); return a; })(), p.x, p.y, w.G.heightOf(p));
    const across = Math.abs(rc.x - p.x) + Math.abs(rc.y - p.y);
    assert.ok(across > 12 ? !cells.some(c => c.x === rc.x && c.y === rc.y) : cells.some(c => c.x === rc.x && c.y === rc.y), 'the raider ' + across + ' away');
});

test('a flyer turns in the air: Left and Right turn its body over the ground below, and the shuttle is drawn that way', () => {
    // The owner, 2026-11-29: the shuttle always faced the same way. Its turn was asked of the ground under it, which
    // a body held in the air never fitted.
    const w = world(), fight = begin(w), p = w.$gamePlayer, e = w.vehicle(31), G = w.G, unit = leadOf(w, fight);
    const h0 = G.heightOf(p), step = w.F.FLY_STEP;
    const to = fight.moveCells().find(cell => cell.x === p.x && cell.y === p.y && Math.abs(cell.h - (h0 + step * 2)) < 0.5);
    assert.ok(to, 'two flying steps up where it is');
    assert.equal(fight.commandMoveTo(to.x, to.y, to.h, true), true);
    w.run(600, () => fight._act && fight._act.stage === 'command');
    for (const d of [2, 4, 8, 6]) {
        assert.equal(fight.commandFace(d), true, 'turned to ' + d);
        w.run(40);
        assert.equal(p.direction(), d);
        const yaw = { 8: 0, 6: Math.PI / 2, 2: Math.PI, 4: Math.PI * 1.5 }[d];
        assert.ok(Math.abs(Math.atan2(Math.sin(e._rrYaw - yaw), Math.cos(e._rrYaw - yaw))) < 0.05, 'the shuttle drawn facing ' + d + ': ' + e._rrYaw);
    }
});

test('a blow from beside aimed at the ground under a flyer does not reach the flyer or its craft', () => {
    // The owner, 2026-11-29: enemies struck the shuttle in melee while it flew well off the ground.
    const w = world(), fight = begin(w), p = w.$gamePlayer, G = w.G, unit = leadOf(w, fight), F = w.F;
    const raider = fight.units({ team: 'enemy' })[0], rc = fight.character(raider), foot = F.footprint(unit);
    // Under the hull, beside the rider's own cell (where a vehicle is struck): the ground there is free while it flies.
    const under = { x: p.x, y: p.y };
    w.Game_CharacterBase.prototype.locate.call(rc, p.x, p.y + foot.oy + foot.h);
    const attack = fight.battler(raider).attackSkillId();
    assert.ok(F.tactics(fight.battler(raider), w.$dataSkills[attack]).max < 2, 'the raider strikes in melee');
    const hits = () => fight.targetsOf(raider, 'skill', attack, under.x, under.y).filter(t => t === unit || t.vehicle).length;
    p._rrTacFly = p._reactorGround = G.heightOf(rc);
    assert.ok(hits() > 0, 'at the raider\'s own height the flyer\'s body is struck');
    p._rrTacFly = p._reactorGround = G.heightOf(rc) + 6;
    w.run(2);
    assert.equal(hits(), 0, 'six up: neither the rider nor the shuttle');
});

test('the shuttle\'s attack in a battle on the grid is played from its gun muzzles, ahead of its middle, in turn', () => {
    // The owner, 2026-11-29: no shot was seen leaving the shuttle (the stage had no character for the vehicle's own attack).
    const w = world(), fight = begin(w), e = w.vehicle(31), C = w.V.Combat;
    const a = C.muzzleWorld(e, {}), b = C.muzzleWorld(e, {});
    assert.ok(a && b, 'a point for each muzzle');
    const yaw = e._rrYaw, ahead = p => (p.x - e._realX) * Math.sin(yaw) - (p.y - e._realY) * Math.cos(yaw);
    assert.ok(ahead(a) > 0.5 && ahead(b) > 0.5, 'ahead of its middle: ' + ahead(a).toFixed(2));
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0.1, 'the two muzzles in turn');
    assert.ok(a.z > w.G.heightOf(w.$gamePlayer), 'over the ground it flies at');
});

test('after the battle the craft flies on from the height it was left at', () => {
    const w = world(), fight = begin(w), p = w.$gamePlayer, G = w.G;
    const h0 = G.heightOf(p), step = w.F.FLY_STEP;
    const to = fight.moveCells().find(cell => cell.x === p.x && cell.y === p.y + 1 && cell.h > h0 + step - 0.5);
    assert.ok(to);
    assert.equal(fight.commandMoveTo(to.x, to.y, to.h, true), true);
    w.run(600, () => fight._act && fight._act.stage === 'command');
    fight.end(0);
    w.run(300, () => !fight.isActive());
    assert.equal(fight.isActive(), false);
    w.run(5);
    const d = p._rrDrive;
    assert.equal(p._vehicleType, 'reactor', 'still aboard');
    assert.equal(p._rrFree, 1, 'driven again');
    assert.equal(p._rrTacFly, undefined);
    assert.ok(d.alt > to.h - 1, 'flying on at about its height: ' + d.alt);
});
