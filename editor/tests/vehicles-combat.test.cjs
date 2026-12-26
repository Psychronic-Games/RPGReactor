'use strict';
// Guns on a flying vehicle and craft that fight back (runtime/reactor_vehicles_combat.js): held fire makes bolts
// from the craft's muzzles in turn, which fly on with its speed added and stop at the first craft, the ground or
// the map's edge; a hit is the stock battle math (Game_Action from the shooter's vehicle battler on the target's);
// a vehicle event on the enemy side by its In battle row (its pilot an enemy) wakes when the player flies near, turns toward where the player will be and
// fires when that is on its nose; shot down it falls and is erased; the player's own craft shot down loses power.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { boardWorld, bike, BIKE_MODEL, DEG } = require('./helpers/vehicles-board-world.cjs');

const combatPath = path.resolve(__dirname, '..', '..', 'runtime', 'reactor_vehicles_combat.js');
const combatSource = fs.readFileSync(combatPath, 'utf8');

/** A shuttle type with a class (Fighter: 400 HP, attack 60, defence 10), as the Demo's has one. */
const shuttle = (id, extra) => Object.assign({ id, name: 'Shuttle ' + id, kind: 'shuttle', medium: 'air', classId: 1, flight: { height: 20 },
    handling: { speed: 30 }, model: { name: BIKE_MODEL, file: 'test-bike', size: 9 } }, extra || {});
const PLAYER = 31, ENEMY = 32;

/**
 * A 400 by 400 floor with the player's shuttle at `at` (heading north) and an enemy one at `enemy`: its event's In
 * battle row on the enemy side, enemy 1 its pilot (`pilot: false`, none). `wake`: how near the player comes before
 * it wakes. The party is aboard with the camera behind, so the shuttle flies freely; nothing is random.
 */
function dogfight({ at = [200, 300], enemy = [200, 250], enemyYaw = 180, pilot = true, wake = null, before = null, types = null, action = false, sidecar = null } = {}) {
    const w = boardWorld({ width: 400, height: 400, action, sidecar, types: types || [null, shuttle(1), shuttle(2)],
        vehicles: [bike(PLAYER, at[0], at[1], { type: 1, yaw: 0 }),
            bike(ENEMY, enemy[0], enemy[1], { type: 2, yaw: enemyYaw }, pilot ? { rrUnit: { team: 'enemy', record: 'enemy', id: 1 } } : {})],
        prepare(map, ctx) {
            if (before) before(ctx);
            vm.runInContext(combatSource, ctx, { filename: 'reactor_vehicles_combat.js' });
            if (wake !== null) ctx.ReactorVehicles.Combat.WAKE = wake;
        } });
    vm.runInContext('Math.random = () => 0.5;', w);
    w.$gameMap._reactorCamera3d = w.Reactor3D.Camera.normalizeState({ mode: 'thirdPerson' });
    w.stand(at[0] + 2, at[1], 4);
    assert.equal(w.board(PLAYER), true, 'aboard');
    w.run(2);
    w.C = w.ReactorVehicles.Combat;
    w.d = () => w.$gamePlayer._rrDrive;
    w.craft = id => w.C.crafts().find(c => c.event === w.vehicle(id));
    w.pad = values => { w.Input.padAnalog = Object.assign({ lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 }, values || {}); };
    w.pad();
    return w;
}

/** In the air at `alt`, level, nose north at `speed` tiles a second with the throttle held there. */
function airborne(w, alt, speed) {
    Object.assign(w.d(), { alt, v: speed, thr: speed / 30, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, air: 1, fly: 1 });
    w.run(1);
}

const angleTo = (P, x, y, z) => {
    const dx = x - P.x, dy = y - (P.alt + 1.7), dz = z - P.z, n = Math.hypot(dx, dy, dz);
    return Math.acos(Math.max(-1, Math.min(1, (dx * P.fx + dy * P.fy + dz * P.fz) / n))) / DEG;
};

test('held fire makes bolts from the two muzzles in turn, at the bolt speed with the craft\'s own added', () => {
    const w = dogfight({ wake: 1 });
    airborne(w, 30, 20);
    w.pad({ rt: 1 });
    w.run(1);
    const first = w.C.bolts().find(b => b.live);
    assert.ok(first, 'the trigger fired at once');
    const p = w.$gamePlayer, mx = p._realX + 0.5;
    w.run(8);
    const live = w.C.bolts().filter(b => b.live);
    assert.equal(live.length, 2, 'two bolts: the craft\'s 7.5 a second, the two muzzles in turn');
    const [a, b] = live.sort((m, n) => m.left - n.left);
    // One from each side of the nose: the muzzles are a tenth of its size either side.
    assert.ok(Math.sign(a.x - mx) !== Math.sign(b.x - mx), 'one each side: ' + a.x + ' ' + b.x + ' about ' + mx);
    assert.ok(Math.abs(b.speed - (150 + 20)) < 1.5, 'the bolt speed and the craft\'s: ' + b.speed);
    const y0 = b.y, z0 = b.z;
    w.run(6);
    assert.ok(Math.abs(z0 - b.z - b.vz / 60 * -6) < 0.01 && b.z < z0 - 15, 'it flies north on: ' + (z0 - b.z));
    assert.ok(Math.abs(b.y - y0) < 0.5, 'level with the nose');
    w.pad({ rt: 0 });
    const fired = w.C.last.fired;
    w.run(30);
    assert.equal(w.C.last.fired, fired, 'let go, it stops');
    w.run(60);
    assert.equal(w.C.bolts().filter(bolt => bolt.live).length, 0, 'gone at the end of the range (120 tiles)');
});

test('a bolt strikes the craft in its path through Game_Action, and its HP falls by the stock damage\'s share', () => {
    // On the ground, nose on to a parked enemy that sleeps (it wakes only within a tile).
    const w = dogfight({ enemy: [200, 260], wake: 1 });
    let applied = 0;
    const apply = w.Game_Action.prototype.apply;
    w.Game_Action.prototype.apply = function() { applied++; return apply.apply(this, arguments); };
    const target = w.craft(ENEMY).battler, shooter = w.craft(PLAYER).battler;
    assert.ok(target && shooter, 'both have a battler from their class');
    assert.equal(target.hp, 400);
    w.pad({ rt: 1 });
    w.run(1);
    w.pad({ rt: 0 });
    w.run(40);
    assert.equal(w.C.last.hits, 1, 'one hit');
    assert.equal(applied, 1, 'through Game_Action');
    // Attack: a.atk * 4 - b.def * 2 = 220, and a bolt is ATTACKS_PER_SECOND attacks a second shared over 7.5 shots.
    assert.equal(target.hp, 400 - Math.round((shooter.atk * 4 - target.def * 2) * w.C.ATTACKS_PER_SECOND / 7.5));
    assert.equal(shooter.hp, 400, 'nothing came back');
    assert.equal(w.C.bolts().filter(b => b.live).length, 0, 'the bolt stopped there');
    // Ground and edge: a bolt aimed down meets the floor and makes no hit.
    const hits = w.C.last.hits;
    Object.assign(w.d(), { fx: 0, fy: -0.5, fz: -0.866 });
    w.C.aim.on = false;
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 }); w.run(20);
    assert.equal(w.C.last.hits, hits, 'into the ground: no hit');
    assert.equal(w.C.bolts().filter(b => b.live).length, 0, 'and gone');
});

/** The newest live bolt's flight as a unit direction, and where it is. */
const newest = w => {
    const b = w.C.bolts().filter(bolt => bolt.live).sort((m, n) => m.run - n.run)[0];
    const n = Math.hypot(b.vx, b.vy, b.vz);
    return { b, dx: b.vx / n, dy: b.vy / n, dz: b.vz / n };
};

test('the player\'s bolts fly along the line to the aim cursor\'s point, well off the nose, with the craft\'s speed along it', () => {
    const w = dogfight({ wake: 1 });
    airborne(w, 30, 25);
    const p = w.$gamePlayer, mx = p._realX + 0.5, my = 30 + w.craft(PLAYER).lift, mz = p._realY + 0.5;
    // 25 degrees right of the nose, 60 tiles out: past the old 12 degrees, inside the cursor's reach.
    const at = { x: mx + Math.sin(25 * DEG) * 60, y: my, z: mz - Math.cos(25 * DEG) * 60 };
    Object.assign(w.C.aim, { on: true, ray: false }, at);
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 });
    const { b, dx, dy, dz } = newest(w);
    const tx = at.x - b.x, ty = at.y - b.y, tz = at.z - b.z, tn = Math.hypot(tx, ty, tz);
    const off = Math.acos(Math.min(1, (dx * tx + dy * ty + dz * tz) / tn)) / DEG;
    assert.ok(off < 0.3, 'straight at the aim point, not ahead: ' + off.toFixed(2) + ' degrees off');
    assert.ok(b.speed > 150 && b.speed < 150 + 25, 'its speed the bolt\'s and the craft\'s share along the line: ' + b.speed.toFixed(1));
});

test('an aim point past the guns\' turn: the bolts go as far toward it as they turn, never back to the nose', () => {
    const w = dogfight({ wake: 1 });
    airborne(w, 30, 0);
    const p = w.$gamePlayer, mx = p._realX + 0.5, my = 30 + w.craft(PLAYER).lift, mz = p._realY + 0.5;
    Object.assign(w.C.aim, { on: true, ray: false, x: mx + Math.sin(60 * DEG) * 60, y: my, z: mz - Math.cos(60 * DEG) * 60 });
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 });
    const { dx, dz } = newest(w);
    const turned = Math.atan2(dx, -dz) / DEG;
    // (The turn is the guns' from the craft's middle; a muzzle beside and ahead of it sees the point a little wider.)
    assert.ok(turned > w.C.PLAYER_GIMBAL - 1 && turned < w.C.PLAYER_GIMBAL + 4, 'to the edge of the turn, toward it: ' + turned.toFixed(1));
});

test('a craft on the aim cursor\'s ray is aimed at where it is, not at the fixed point past it', () => {
    // On the ground, an enemy that sleeps 40 tiles north and 12 east; the camera high behind the craft.
    const shoot = ray => {
        const w = dogfight({ enemy: [212, 260], wake: 1 });
        const e = w.vehicle(ENEMY), c = w.craft(ENEMY), p = w.$gamePlayer;
        const ex = e._realX + 0.5, ey = (Number.isFinite(e._reactorAlt) ? e._reactorAlt : c.restY) + c.lift, ez = e._realY + 0.5;
        const ox = p._realX + 0.5, oy = 25, oz = p._realY + 0.5 + 30;
        let dx = ex - ox, dy = ey - oy, dz = ez - oz; const n = Math.hypot(dx, dy, dz); dx /= n; dy /= n; dz /= n;
        Object.assign(w.C.aim, { on: true, ray, ox, oy, oz, dx, dy, dz, x: ox + dx * 60, y: oy + dy * 60, z: oz + dz * 60 });
        w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 }); w.run(40);
        return w.C.last.hits;
    };
    assert.equal(shoot(false), 0, 'at the point 60 tiles along the ray the stream passes the craft by');
    assert.equal(shoot(true), 1, 'at the craft on the ray: struck');
});

test('a parked craft that is no enemy stops a bolt and takes no damage', () => {
    const w = dogfight({ enemy: [200, 260], pilot: false });
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 }); w.run(40);
    assert.equal(w.C.last.hits, 1);
    assert.equal(w.C.last.strikes, 0, 'no action');
    assert.equal(w.craft(ENEMY).battler, null, 'a craft nobody rides and nobody fights is given no battler');
    assert.equal(w.V.battler(w.vehicle(ENEMY)).hp, 400);
});

test('an enemy shot down blows up, falls, and is erased; on the ground at once', () => {
    const w = dogfight({ enemy: [200, 260], wake: 1 });
    w.craft(ENEMY).battler.setHp(1);
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 });
    w.run(120, () => w.vehicle(ENEMY)._erased);
    assert.equal(w.craft(ENEMY).battler.isDead(), true);
    assert.equal(w.vehicle(ENEMY)._erased, true, 'erased');
    assert.equal(w.C.last.destroyed, 1);
});

test('shot down in the air, an enemy falls tumbling until it meets the ground, then is erased', () => {
    const w = dogfight({ enemy: [200, 200], wake: 60 });
    airborne(w, 30, 10);
    assert.equal(w.C.wake(ENEMY), true);
    w.run(10);
    // Put it head-on ahead of the player at its height, coming at the nose.
    const e = w.vehicle(ENEMY), P = e._rrPilot, p = w.$gamePlayer;
    Object.assign(P, { x: p._realX + 0.5, z: p._realY + 0.5 - 30, alt: 30, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0, wx: 0, wy: 0, wz: 0, vel: 9, t: 200 });
    w.craft(ENEMY).battler.setHp(1);
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 });
    w.run(15, () => P.mode === 4);
    assert.equal(P.mode, 4, 'a wreck');
    const alt = P.alt;
    w.run(45);
    assert.ok(P.alt < alt - 2, 'it falls: ' + alt + ' to ' + P.alt);
    assert.ok(Math.abs(e._rrLean) > 0.05 || Math.abs(e._rrPitch) > 0.05, 'tumbling');
    assert.equal(e._erased, false, 'not yet down');
    w.run(240, () => e._erased);
    assert.equal(e._erased, true, 'erased once down');
    assert.ok(P.alt < 0.5, 'on the ground');
});

test('an enemy wakes as the player flies near, turns toward the player and fires when lined up, and the player\'s HP falls', () => {
    const w = dogfight({ at: [200, 300], enemy: [250, 250], enemyYaw: 270, wake: 60 });
    airborne(w, 30, 12);
    const e = w.vehicle(ENEMY), P = e._rrPilot, player = w.craft(PLAYER).battler;
    assert.equal(P.mode, 0, 'asleep while the player is far (over 60 tiles)');
    w.run(400, () => P.mode !== 0);
    assert.equal(P.mode, 1, 'awake within 60 tiles');
    let best = 180, enemyShots = 0;
    for (let t = 0; t < 600 && player.hp === player.mhp; t++) {
        const p = w.$gamePlayer, before = w.C.last.fired;
        w.run(1);
        if (w.C.last.fired > before) enemyShots += w.C.last.fired - before;
        best = Math.min(best, angleTo(P, p._realX + 0.5, w.d().alt + 1.7, p._realY + 0.5));
    }
    assert.ok(best < 8, 'its nose came round onto the player: ' + best);
    assert.ok(enemyShots > 0, 'it fired');
    assert.ok(player.hp < player.mhp, 'and hit: ' + player.hp);
    // Its flight is drawn as the ride's is: in the air, about its middle.
    assert.ok(e._reactorAlt > 1 && e._reactorAir > 1 && e._rrFlyLift > 0 && e._rrFree === 1);
});

test('an enemy keeps over the ground and inside the map', () => {
    const w = dogfight({ at: [380, 380], enemy: [370, 360] });
    airborne(w, 2, 0);
    // (Its own rule only: no meeting the player hovering low to push it down.)
    w.C.COLLIDE_SHARE = 0;
    w.C.wake(ENEMY);
    const P = w.vehicle(ENEMY)._rrPilot;
    let low = Infinity, edge = 0;
    for (let t = 0; t < 900; t++) {
        w.run(1);
        if (t > 120) low = Math.min(low, P.alt);
        edge = Math.max(edge, P.x, P.z);
    }
    assert.ok(low > 3, 'never down at the floor once up: ' + low);
    assert.ok(edge <= 399.5, 'inside the map: ' + edge);
});

/** The player flying north at `speed` and the enemy awake, `ahead` tiles north and `aside` east, flying south at `its`, both at 30 up. */
function headOn(w, speed, its, ahead, aside) {
    airborne(w, 30, speed);
    w.C.AI.avoid = 0;
    w.C.wake(ENEMY);
    // Flown straight: it does not turn after the player.
    w.craft(ENEMY).turn = 0;
    const P = w.vehicle(ENEMY)._rrPilot, p = w.$gamePlayer;
    Object.assign(P, { x: p._realX + 0.5 + aside, z: p._realY + 0.5 - ahead, alt: 30, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0, wx: 0, wy: 0, wz: 0, vel: its, t: 10000, age: 0 });
    return P;
}

test('two craft flown into each other stop apart and both lose HP by how fast they met; a graze does less', () => {
    const lost = aside => {
        const w = dogfight({ wake: 1 });
        const P = headOn(w, 30, 27, 40, aside), p = w.$gamePlayer;
        const mine = w.craft(PLAYER), theirs = w.craft(ENEMY);
        const reach = (mine.radius + theirs.radius) * w.C.COLLIDE_SHARE;
        let closest = Infinity, met = false, first = -1, firstAt = -1, secondAt = -1;
        for (let t = 0; t < 120; t++) {
            w.run(1);
            const gap = Math.hypot(p._realX + 0.5 - P.x, w.d().alt + 1.7 - (P.alt + 1.7), p._realY + 0.5 - P.z);
            closest = Math.min(closest, gap);
            if (w.C.last.bumps > 0) met = true;
            if (w.C.last.bumps === 1 && first < 0) { first = mine.battler.mhp - mine.battler.hp; firstAt = t; }
            if (w.C.last.bumps === 2 && secondAt < 0) secondAt = t;
            // Never through each other: the enemy stays on its own side of the player.
            if (aside === 0) assert.ok(P.z < p._realY + 0.5, 'not passed through at tick ' + t);
        }
        assert.ok(met, 'they met');
        assert.ok(closest > reach * 0.9, 'kept apart: ' + closest + ' of ' + reach);
        // Any scrape after the blow comes no sooner than the pair's rest.
        if (secondAt >= 0) assert.ok(secondAt - firstAt >= w.C.COLLIDE_REST, 'a scrape waits its rest: ' + (secondAt - firstAt));
        return { mine: first, theirs: theirs.battler.mhp - theirs.battler.hp, v: w.d().v, reach, after: mine.battler.mhp - mine.battler.hp };
    };
    const hard = lost(0);
    // Head-on, both near their top speed (30 and up to 30 of 30 each): 35% of max HP by 57 to 60 of 60 tiles a second.
    assert.ok(hard.mine >= Math.round(400 * 0.35 * 55 / 60) && hard.mine <= 140, 'the player\'s: ' + hard.mine);
    assert.ok(hard.theirs >= hard.mine, 'as much to the enemy: ' + hard.theirs);
    assert.ok(hard.after - hard.mine < hard.mine / 2, 'what scrapes after is little: ' + (hard.after - hard.mine));
    const graze = lost(hard.reach * 0.9);
    assert.ok(graze.mine > 0 && graze.mine < hard.mine / 2, 'a graze does less: ' + graze.mine + ' against ' + hard.mine);
});

test('an enemy on a course to ram the player breaks away before they meet', () => {
    const w = dogfight({ wake: 1 });
    const P = headOn(w, 20, 20, 70, 0);
    w.C.AI.avoid = 1.5;
    w.craft(ENEMY).turn = 60 * DEG;
    w.run(120);
    assert.equal(w.C.last.bumps, 0, 'no collision');
});

/** An Action battle in the air begun: the player at 30 up, flying north, the enemy woken 50 tiles ahead. */
function airBattle(extra) {
    const w = dogfight(Object.assign({ action: true, wake: 60, enemy: [200, 250] }, extra || {}));
    airborne(w, 30, 10);
    w.run(60, () => w.$gameFight.isActive());
    return w;
}

test('an enemy craft waking starts an Action battle in the air: the party aboard its craft, the enemy craft its pilot\'s unit', () => {
    const w = airBattle();
    const fight = w.$gameFight;
    assert.equal(fight.isActive(), true, 'a battle');
    assert.equal(fight.mode(), 'action');
    assert.equal(fight._air.craft, PLAYER, 'in the air, in the player\'s craft');
    assert.equal(fight._air.asked, 'classic', 'the mode the project asked for kept (this world\'s game is Classic): fought as Action for now');
    const enemy = fight.units({ team: 'enemy' });
    assert.equal(enemy.length, 1);
    assert.equal(enemy[0].eventId, ENEMY, 'the enemy craft\'s event is its unit');
    assert.equal(enemy[0].enemy.enemyId(), 1, 'its battler the enemy its In battle row names: its pilot');
    assert.equal(enemy[0].flyer, true);
    assert.ok(enemy[0].body && enemy[0].body.length === 9 && enemy[0].body.radius > 2, 'its body: a capsule from its model\'s size');
    const leader = fight.playerUnit();
    assert.ok(leader && leader.party && leader.rides === PLAYER && leader.flyer, 'the leader flies in the craft');
    const craftUnit = w.craft(PLAYER).unit;
    assert.ok(craftUnit && craftUnit.vehicle && craftUnit.id === -PLAYER, 'the craft is the party\'s vehicle unit');
    assert.equal(fight.battler(craftUnit), w.craft(PLAYER).battler, 'whose battler is the vehicle\'s');
    w.run(5);
    assert.ok(Math.abs(leader.z - w.d().alt) < 1e-9 && craftUnit.z > 20 && enemy[0].z >= 0, 'each carries its height');
    // Still aboard and flying: the battle neither halted the ride nor put the party on foot.
    assert.equal(w.$gamePlayer._vehicleType, 'reactor');
    assert.equal(w.d().fly, 1);
    assert.ok(w.d().alt > 25 && w.d().v > 5, 'flying on: ' + w.d().alt + ' ' + w.d().v);
});

test('shooting the enemy craft down wins the battle, with its pilot\'s rewards, and its wreck falls', () => {
    const w = airBattle();
    const fight = w.$gameFight, serial = fight.serial(), unit = fight.units({ team: 'enemy' })[0];
    const gold = w.$gameParty.gold();
    let applied = 0;
    const apply = w.Game_Action.prototype.apply;
    w.Game_Action.prototype.apply = function() { applied++; return apply.apply(this, arguments); };
    // Head-on ahead of the guns, at their height.
    const P = w.vehicle(ENEMY)._rrPilot, p = w.$gamePlayer;
    Object.assign(P, { x: p._realX + 0.5, z: p._realY + 0.5 - 30, alt: 30, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0, wx: 0, wy: 0, wz: 0, vel: 9, t: 500 });
    w.craft(ENEMY).turn = 0;
    unit.enemy.setHp(1);
    w.pad({ rt: 1 }); w.run(2); w.pad({ rt: 0 });
    w.run(40, () => unit.defeated);
    assert.ok(applied > 0, 'through Game_Action, in the fight\'s damage path');
    assert.equal(unit.defeated, true, 'the pilot\'s unit fell');
    assert.equal(P.mode, 4, 'its craft a wreck');
    w.run(400, () => !fight.isActive());
    assert.equal(fight.isActive(), false);
    assert.equal(fight.resultOf(serial), 0, 'a victory');
    assert.equal(w.$gameParty.gold(), gold + 7, 'the pilot\'s gold');
    assert.ok(w.$gameParty.numItems(w.$dataItems[1]) >= 1, 'and its drop');
    assert.equal(w.$gamePlayer._vehicleType, 'reactor', 'still flying after it');
    assert.ok(w.d().alt > 20, 'in the air: ' + w.d().alt);
});

test('the party\'s craft down loses the battle: Game Over, after the craft blows up and is gone', () => {
    const w = airBattle();
    const fight = w.$gameFight, serial = fight.serial(), craft = w.craft(PLAYER), e = w.vehicle(PLAYER);
    craft.battler.setHp(0);
    let hidden = false;
    for (let t = 0; t < 200 && !w.SceneManager.pushed.includes('goto:Scene_Gameover'); t++) { w.run(1); hidden = hidden || e.isTransparent(); }
    assert.equal(fight.resultOf(serial), 2, 'lost');
    assert.ok(w.SceneManager.pushed.includes('goto:Scene_Gameover'), w.SceneManager.pushed.join(','));
    assert.equal(w.C.last.destroyed, 1, 'it blew up');
    assert.ok(hidden || e.isTransparent(), 'and is gone from sight');
});

test('a battle that can be lost goes on after the craft is down: the craft mended, still flying, no Game Over', () => {
    const w = dogfight({ action: true, wake: 1 });
    airborne(w, 30, 10);
    // A Start Battle on Map while flying: fought in the air with the same units.
    const serial = w.$gameFight.start({ mode: 'action', who: 'all', canLose: true, canEscape: true });
    assert.ok(serial > 0 && w.$gameFight._air, 'in the air');
    assert.equal(w.$gameFight.units({ team: 'enemy' })[0].eventId, ENEMY);
    w.run(5);
    w.craft(PLAYER).battler.setHp(0);
    w.run(200, () => !w.$gameFight.isActive());
    assert.equal(w.$gameFight.resultOf(serial), 2, 'lost');
    assert.ok(!w.SceneManager.pushed.includes('goto:Scene_Gameover'), 'no Game Over');
    assert.ok(w.craft(PLAYER).battler.hp >= 1, 'the craft mended as the fallen get up');
    w.run(10);
    assert.equal(w.$gamePlayer._vehicleType, 'reactor', 'still aboard');
    assert.equal(w.vehicle(PLAYER).isTransparent(), false, 'and seen again');
});

test('flying out of every enemy\'s reach for a while escapes the battle', () => {
    const w = airBattle();
    const fight = w.$gameFight, serial = fight.serial();
    const P = w.vehicle(ENEMY)._rrPilot;
    Object.assign(P, { x: 20, z: 20, alt: 30, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, wx: 0, wy: 0, wz: 0, vel: 9, t: 500 });
    w.craft(ENEMY).turn = 0;
    w.run(w.C.ESCAPE_TICKS + 60, () => !fight.isActive());
    assert.equal(fight.resultOf(serial), 1, 'an escape');
});

test('a map with no ground (reactor3d.noGround): a wreck falls through and is gone in time, and bolts fly on below the floor', () => {
    const w = dogfight({ enemy: [200, 200], wake: 60, sidecar: { noGround: true } });
    airborne(w, 30, 10);
    w.C.wake(ENEMY);
    w.run(10);
    const e = w.vehicle(ENEMY), P = e._rrPilot, p = w.$gamePlayer;
    Object.assign(P, { x: p._realX + 0.5, z: p._realY + 0.5 - 30, alt: 30, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0, wx: 0, wy: 0, wz: 0, vel: 9, t: 200 });
    w.craft(ENEMY).battler.setHp(1);
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 });
    w.run(15, () => P.mode === 4);
    assert.equal(P.mode, 4, 'a wreck');
    w.run(150);
    assert.ok(P.alt < -10 && !e._erased, 'it falls on past where a floor would be: ' + P.alt);
    w.run(w.C.WRECK_MOST, () => e._erased);
    assert.equal(e._erased, true, 'gone after WRECK_MOST');
    // A bolt aimed down flies on below 0.
    Object.assign(w.d(), { fx: 0, fy: -0.6, fz: -0.8 });
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 }); w.run(30);
    assert.ok(w.C.bolts().some(b => b.live && b.y < -2), 'under the floor and still flying');
});

/**
 * A rock: a prop of model 'Props/TestRock' (a box 2 units on a side, drawn 10 tiles: 5 tiles a unit) whose model.json
 * has one collider of radius 1 at its middle: a sphere of radius 5 at (x + 0.5, z + 5, y + 0.5).
 */
const ROCK = 'Props/TestRock';
function rockWorld(rock, extra) {
    return dogfight(Object.assign({ sidecar: { props: [Object.assign({ id: 1, name: ROCK, size: 10 }, rock)] }, before(ctx) {
        const R = ctx.Reactor3D;
        R.installProps(ctx.$dataMap);
        const template = vm.runInContext('(() => { const t = new THREE.Group(); t.userData.glbSize = { x: 2, y: 2, z: 2 }; return t; })()', ctx);
        R._glbCache[R.modelCacheKey(ROCK, '.glb', '')] = { promise: Promise.resolve(template), template, failed: false };
        if (!R._sidecarJson) R._sidecarJson = {};
        R._sidecarJson[ROCK] = { colliders: [{ at: [0, 1, 0], r: 1 }] };
    } }, extra || {}));
}

test('a prop\'s colliders are spheres in the world where its model stands, scaled as it is drawn', () => {
    const w = rockWorld({ x: 200, y: 260, z: 25 }, { wake: 1 });
    w.run(40);
    const rocks = w.C.rocks();
    assert.equal(rocks.n, 1);
    assert.deepEqual([rocks.x[0], rocks.y[0], rocks.z[0], rocks.r[0]], [200.5, 30, 260.5, 5]);
});

test('flown into a rock: pushed out, never through it, slowed, and hurt by how fast; a graze does less', () => {
    const ram = aside => {
        const w = rockWorld({ x: 200 + aside, y: 260, z: 25 }, { wake: 1 });
        airborne(w, 28.3, 30);
        w.run(40);
        const p = w.$gamePlayer, rocks = w.C.rocks(), craft = w.craft(PLAYER), reach = craft.radius * w.C.COLLIDE_SHARE + rocks.r[0];
        let first = -1;
        for (let t = 0; t < 120; t++) {
            w.run(1);
            if (first < 0 && w.C.last.rocks > 0) first = craft.battler.mhp - craft.battler.hp;
            // Its length, tail to nose, never further into the rock than a step of a tick.
            const mx = p._realX + 0.5, mz = p._realY + 0.5, h = craft.half;
            const nz = Math.max(mz - h, Math.min(mz + h, rocks.z[0]));
            const gap = Math.hypot(rocks.x[0] - mx, rocks.y[0] - (w.d().alt + 1.7), rocks.z[0] - nz);
            assert.ok(gap > reach - 0.6, 'kept out of it at tick ' + t + ': ' + gap + ' of ' + reach);
        }
        assert.ok(first > 0, 'it met the rock and was hurt');
        return { first, v: w.d().v };
    };
    const hard = ram(0);
    // Head-on at its top speed: COLLIDE_DAMAGE of its max HP (140 of 400).
    assert.ok(hard.first >= 120 && hard.first <= 140, 'head-on: ' + hard.first);
    assert.ok(hard.v < 15, 'its speed into it taken off: ' + hard.v);
    const graze = ram(7);
    assert.ok(graze.first > 0 && graze.first < hard.first / 2, 'a graze does less: ' + graze.first);
});

test('a bolt stops on a rock, and nothing beyond it is struck', () => {
    // The enemy parked beyond the rock, in the guns' line.
    const w = rockWorld({ x: 200, y: 280, z: -5 }, { wake: 1, enemy: [200, 250] });
    airborne(w, 0, 0);
    w.pad({ rt: 1 }); w.run(30); w.pad({ rt: 0 }); w.run(30);
    assert.ok(w.C.last.fired > 1);
    assert.equal(w.C.last.hits, 0, 'no bolt got through to the craft beyond');
    assert.equal(w.C.bolts().filter(b => b.live).length, 0, 'every bolt stopped');
});

test('an enemy steers round a rock in its path to the player; with no look ahead it flies into it', () => {
    const run = avoid => {
        const w = rockWorld({ x: 200, y: 240, z: 23 }, { action: false, wake: 1, enemy: [200, 180] });
        airborne(w, 28.3, 0);
        w.C.AI.avoid = avoid;
        w.C.wake(ENEMY);
        const P = w.vehicle(ENEMY)._rrPilot, p = w.$gamePlayer;
        Object.assign(P, { x: 200.5, z: 200.5, alt: 28.3, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0, wx: 0, wy: 0, wz: 0, vel: 25, t: 10000, age: 0 });
        const hit = w.C.last.rocks;
        w.run(90);
        return w.C.last.rocks - hit;
    };
    assert.ok(run(0) > 0, 'flown straight on, it meets the rock');
    assert.equal(run(1.5), 0, 'looking ahead, it goes round');
});

test('a click aboard never sends the party walking to where it points', () => {
    const w = dogfight({ before(ctx) {
        ctx.Scene_Map = function() {};
        ctx.Scene_Map.prototype.isMapTouchOk = function() { return true; };
    } });
    const scene = new w.Scene_Map();
    assert.equal(scene.isMapTouchOk(), false, 'aboard');
    w.$gamePlayer._vehicleType = 'walk'; w.$gamePlayer._rrFree = 0;
    assert.equal(scene.isMapTouchOk(), true, 'on foot as before');
});

test('the guns read the equipped weapon\'s Combat settings, an enemy is the In battle row\'s, and the model\'s own muzzles', () => {
    const w = dogfight({ wake: 1, action: true });
    assert.equal(w.C.hostileOf(w.vehicle(ENEMY)), 1, 'on the enemy side: an enemy craft, waking within WAKE');
    assert.equal(w.C.pilotOf(w.vehicle(ENEMY)), w.$dataEnemies[1], 'flown by the enemy its row names');
    assert.equal(w.C.hostileOf(w.vehicle(PLAYER)), 0);
    const craft = w.craft(PLAYER);
    assert.equal(craft.gun.every, 16, 'no weapon: the defaults, the craft\'s rate shared by its two muzzles');
    assert.equal(craft.gun.range, 120);
    // A weapon whose Action and First Person Battles card sets its fire, and whose attack animation plays a sound.
    w.$dataAnimations[900] = { id: 900, soundTimings: [{ frame: 0, se: { name: 'blaster-03', volume: 90, pitch: 100, pan: 0 } }] };
    const weapon = { id: 900, name: 'Cannons', note: '', animationId: 900, wtypeId: 9, params: [0, 0, 10, 0, 0, 0, 0, 0], traits: [],
        rrBattle: { fireRate: 4, projectile: 'arrow', spread: 2, magazine: 3, reload: 1, range: { min: 1, max: 12 } } };
    craft.battler.weapons = () => [weapon];
    w.C.gunOf(craft);
    assert.equal(craft.gun.every, 15, 'four a second, each muzzle firing the weapon');
    assert.equal(craft.gun.speed, w.C.BOLT_SPEEDS.arrow, 'its projectile\'s speed');
    assert.equal(craft.gun.range, 12 * w.C.RANGE_SCALE, 'its battle range');
    assert.equal(craft.gun.spread, 2);
    assert.equal(craft.gun.sound, 'blaster-03', 'its attack animation\'s sound');
    assert.equal(craft.gun.magazine, 3);
    // Three shots, then the reload.
    airborne(w, 20, 20);
    w.pad({ rt: 1 });
    const fired = w.C.last.fired;
    w.run(50);
    w.pad();
    // Two muzzles with no hardpoint slot of their own each fire the vehicle's weapon: two magazines of three.
    assert.equal(w.C.last.fired - fired, 6, 'a magazine of three a muzzle, then a second of reload: ' + (w.C.last.fired - fired));
    w.C.gunOf(craft);
    // model.json > vehicle.hardpoints (the block's), in model space: one hardpoint a third along on the left side,
    // half up a model 3 long, holding slot 2 (empty here: silent), and one with no slot (the weapons in turn).
    w.Reactor3D.modelHolderFor = character => character === w.vehicle(PLAYER) ? { object: {
        __reactorVehicle: { hardpoints: [{ slot: 2, at: [0.3, 0.5, 1] }, { slot: -1, at: [-0.3, 0.5, 1] }], f: [0, 0, 1], left: [1, 0, 0] },
        userData: { glbSize: { x: 1, y: 1, z: 3 } } } } : null;
    craft.battler.equips = () => [weapon, null, null];
    assert.equal(craft.guns.model, false);
    assert.equal(w.C.lookGuns(craft), true);
    // Drawn 9 tiles long: 3 tiles a model unit. Right is the left's opposite; up is from the middle (half its 3.4 height).
    assert.equal(craft.guns.n, 2);
    assert.deepEqual(Array.from(craft.guns.at.slice(0, 3)).map(v => Math.round(v * 1000) / 1000), [-0.9, -0.2, 3]);
    assert.equal(craft.guns.slot[0], 2);
    assert.equal(craft.gunsBy[0].on, false, 'its slot holds no weapon: silent');
    assert.equal(craft.gunsBy[1].on, true, 'no slot: the vehicle\'s weapon');
    assert.equal(craft.gun.weapon, 900, 'the craft\'s gun is the first that fires');
});

test('a vehicle block reads hardpoints (and an older model\'s guns) as named points it binds', () => {
    const w = dogfight({ wake: 1 });
    const V = w.Reactor3D.Vehicles;
    const block = V.read({ vehicle: { forward: '+z', hardpoints: [{ slot: 0, at: [1, 0.5, 2] }, { at: [-1, 0.5, 2] }, { slot: 'x', at: [0, 0, 0] }, { slot: 1 }] } }, null, 'shuttle');
    assert.equal(JSON.stringify(block.hardpoints), JSON.stringify([{ slot: 0, at: [1, 0.5, 2] }, { slot: -1, at: [-1, 0.5, 2] }, { slot: -1, at: [0, 0, 0] }]));
    const old = V.read({ vehicle: { forward: '+z', guns: [{ at: [0, 1, 3] }] } }, null, 'shuttle');
    assert.equal(JSON.stringify(old.hardpoints), JSON.stringify([{ slot: -1, at: [0, 1, 3] }]));
});

test('nothing is created per tick: no three.js object, no sprite, and no object, array or closure in the tick\'s path', () => {
    let sprites = 0;
    // (With the Action battles loaded, so the dogfight is a battle in the air all the while.)
    const w = dogfight({ action: true, at: [200, 300], enemy: [230, 260], enemyYaw: 270, before(ctx) {
        // A stand-in for PIXI: counts what is made.
        ctx.PIXI = {
            Texture: { WHITE: {} },
            Container: function() { this.children = []; this.visible = true; this.addChild = c => this.children.push(c); },
            Sprite: function() { sprites++; this.x = 0; this.y = 0; this.width = 1; this.height = 1; this.visible = true; this.tint = 0; this.anchor = { set() {} }; }
        };
    } });
    // A map scene to hold the bodies, as the game's 3D view has.
    const group = new w.THREE.Group();
    const layers = [];
    w.SceneManager._scene = { _spriteset: { _reactor3d: { scene: { modelsGroup: () => group } } }, children: [], addChild: c => layers.push(c) };
    airborne(w, 30, 12);
    w.C.wake(ENEMY);
    w.pad({ rt: 1 });
    w.run(120);
    assert.equal(group.children.filter(mesh => mesh.geometry && mesh.geometry.isInstancedBufferGeometry).length, 2, 'every shot, spark and flash in one draw, every puff of fire and smoke in another');
    assert.equal(layers.length, 1, 'the HUD is made once');
    const made = {}, bodies = group.children.length, madeSprites = sprites;
    for (const name of ['Vector2', 'Vector3', 'Vector4', 'Quaternion', 'Euler', 'Matrix3', 'Matrix4', 'Box3', 'Sphere', 'Ray', 'Color', 'Mesh', 'Group', 'MeshBasicMaterial']) {
        const Base = w.THREE[name];
        if (typeof Base !== 'function') continue;
        w.THREE[name] = new Proxy(Base, { construct(target, args, fresh) { made[name] = (made[name] || 0) + 1; return Reflect.construct(target, args, fresh); } });
    }
    const P = w.vehicle(ENEMY)._rrPilot, keys = Object.keys(P).sort().join(','), pool = w.C.bolts(), first = pool[0];
    const fired = w.C.last.fired;
    const mine = w.craft(PLAYER).battler, theirs = w.craft(ENEMY).battler;
    for (let t = 0; t < 600; t++) {
        // Both kept whole, so the fight goes on all the while.
        mine.setHp(mine.mhp); theirs.setHp(theirs.mhp);
        w.pad({ rt: t % 120 < 80 ? 1 : 0 });
        w.run(1);
    }
    assert.ok(w.C.last.fired > fired + 40, 'it fought all the while: ' + (w.C.last.fired - fired));
    assert.ok(P.mode >= 1, 'awake');
    assert.ok(w.$gameFight.isActive() && w.$gameFight._air, 'a battle in the air');
    assert.deepEqual(made, {}, 'three.js objects made while fighting');
    assert.equal(sprites, madeSprites, 'no sprite made after the first');
    assert.equal(group.children.length, bodies, 'no body added');
    assert.equal(w.vehicle(ENEMY)._rrPilot, P, 'the pilot is one object, changed in place');
    assert.equal(Object.keys(P).sort().join(','), keys, 'and gains no field');
    assert.equal(w.C.bolts(), pool); assert.equal(pool[0], first);
    // The source of the tick's path: from its banner to its end.
    const from = combatSource.indexOf('// The tick\'s path. Nothing from here to the end of `Combat.tick` creates an object.');
    const to = combatSource.indexOf('// (The end of the tick\'s path.)');
    assert.ok(from > 0 && to > from);
    const code = combatSource.slice(from, to).split('\n').map(line => line.replace(/\/\/.*$/, '')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const makes = [
        [/\bnew\s+[A-Za-z_$]/, 'new'], [/=>/, 'an arrow function'], [/\bfunction\s*\(/, 'a function expression'], [/(^|[=(,:?]|return)\s*\{\s*[A-Za-z_$"']+\s*:/m, 'an object literal'],
        [/(^|[=(,:?]|return)\s*\{\s*\}/m, 'an empty object'], [/([=(,:?]|return)\s*\[/, 'an array literal'], [/`/, 'a template string'], [/\.\.\./, 'a spread'],
        [/\.(map|filter|slice|concat|split|join|keys|values|entries|assign|from|push|find|indexOf)\(/, 'an array or object helper'], [/\barguments\b/, 'arguments'], [/"\s*\+|\+\s*"/, 'a string built']
    ];
    for (const [pattern, what] of makes) {
        const hit = code.match(pattern);
        assert.equal(hit, null, 'the tick\'s path has ' + what + (hit ? ' near: ' + code.slice(Math.max(0, hit.index - 60), hit.index + 60).replace(/\s+/g, ' ') : ''));
    }
    assert.ok(/Combat\.tick = function tick\(sceneActive\)/.test(code), 'the tick is in the audited part');
    for (const name of ['gather', 'afterDrive', 'noteTarget', 'pilotTick', 'wreckTick', 'steer', 'writeCraft', 'spawn', 'stepBolts', 'enters', 'spark', 'drawFx', 'drawHud', 'bodyOf', 'shove', 'collide', 'lossTick', 'rocksNear', 'collideRocks', 'underCursor', 'aimAt']) {
        assert.ok(new RegExp('function ' + name + '\\(').test(code), name + ' is in the audited part');
    }
});

test('a map with no enemy craft and no bolt in flight: the combat asks the world for nothing', () => {
    const w = dogfight({ pilot: false });
    airborne(w, 30, 20);
    const R = w.Reactor3D, ground = R.groundHeightAt, tick = w.C.tick;
    let asked = 0, ticks = 0;
    w.C.tick = function(active) {
        ticks++;
        R.groundHeightAt = function() { asked++; return ground.apply(this, arguments); };
        try { return tick.call(this, active); } finally { R.groundHeightAt = ground; }
    };
    w.run(60);
    assert.equal(ticks, 60);
    assert.equal(asked, 0);
});

/** The ridden craft as an airplane in the air. */
function airplane() {
    const flight = { fixedWing: true, takeoffSpeed: 10, stallSpeed: 7, steer: 'keys', eject: true, crash: 'pilot', ceiling: 200 };
    const w = dogfight({ pilot: false, types: [null, shuttle(1, { kind: 'plane', flight }), shuttle(2)] });
    airborne(w, 40, 15);
    w.run(1);
    return w;
}

test('an airplane lost with its pilot in it: the pilot is dead and the rest go on from where it was boarded', () => {
    const w = airplane(), pilot = w.$gameParty.leader(), e = w.vehicle(PLAYER), others = w.$gameParty.allMembers().length > 1;
    w.ReactorVehicles.Drive.crashed(e, 1);
    w.run(260, () => w.$gamePlayer._vehicleType === 'walk' || w.SceneManager.pushed.length > 0);
    assert.equal(pilot.hp, 0);
    if (!others) { assert.ok(w.SceneManager.pushed.includes('goto:Scene_Gameover'), 'nobody left'); return; }
    assert.equal(w.$gamePlayer._vehicleType, 'walk', 'on foot, not held in the wreck');
    assert.ok(w.$gameParty.leader().isAlive(), 'the next of the party in front');
    assert.ok(e._erased, 'the craft gone');
});

test('the parachute is an accessory: put on as the pilot ejects, their own back on once down, and kept when it was theirs', () => {
    const CHUTE = { id: 2, etypeId: 5, rrParachute: true }, RING = { id: 1, etypeId: 5 };
    for (const theirs of ['none', 'bag', 'worn']) {
        const w = airplane(), p = w.$gamePlayer, pilot = w.$gameParty.leader(), worn = [null, theirs === 'worn' ? CHUTE : RING], bag = new Map(theirs === 'bag' ? [[CHUTE, 1]] : []);
        w.$dataArmors = [null, RING, CHUTE];
        const give = (item, n) => { const have = (bag.get(item) || 0) + n; if (have > 0) bag.set(item, have); else bag.delete(item); };
        Object.assign(pilot, { actorId: () => 1, armors: () => worn.filter(Boolean), equips: () => worn, equipSlots: () => [1, 5], isEquipChangeOk: () => true, canEquip: () => true,
            changeEquip(slot, item) { if (item) give(item, -1); if (worn[slot]) give(worn[slot], 1); worn[slot] = item; } });
        Object.assign(w.$gameParty, { armors: () => [...bag.keys()], gainItem: give, loseItem: (item, n) => give(item, -n), hasItem: item => bag.has(item) });
        w.$gameActors = { actor: () => pilot };
        w.ReactorVehicles.getOff(); w.ReactorVehicles.getOff();
        assert.equal(worn[1], CHUTE, theirs + ': worn on the way down');
        for (let i = 0; i < 1500 && p._rrChute; i++) w.run(1);
        w.run(2);
        assert.equal(worn[1], theirs === 'worn' ? CHUTE : RING, theirs + ': what they wore before');
        assert.deepEqual([...bag], theirs === 'bag' ? [[CHUTE, 1]] : [], theirs + ': nothing gained or lost');
        assert.ok(!p._rrPackWas);
    }
});

test('left in time by the ejection seat: a second press, a slow fall, no harm; the empty craft crashes', () => {
    const w = airplane(), p = w.$gamePlayer, e = w.vehicle(PLAYER), hp = w.$gameParty.leader().hp;
    w.ReactorVehicles.getOff();
    assert.equal(p._vehicleType, 'reactor', 'one press only asks');
    assert.equal(w.ReactorVehicles.prompt().word, w.ReactorVehicles.term('ejectAgain'));
    w.ReactorVehicles.getOff();
    assert.equal(p._vehicleType, 'walk');
    assert.ok(p._reactorAlt > 40 && p._rrChute, 'thrown clear of it');
    let fastest = 0;
    for (let i = 0; i < 1500 && p._rrChute; i++) { w.run(1); if (p._rrChute && p._rrChute.open) fastest = Math.max(fastest, -(p._reactorVz || 0)); }
    assert.ok(fastest > 0 && fastest <= w.C.EJECT.fall + 1e-9, 'let down slowly: ' + fastest);
    assert.ok(!(p._reactorAir > 0.02) && w.$gameParty.leader().hp === hp, 'down, unhurt');
    assert.ok(e._erased, 'the craft flew on to its crash');
});
