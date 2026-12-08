'use strict';
// Three decisions of the Database audit of 2026-12-03 about battles on the map (Tactical and Action):
//   3. Reactor's scopes past 14 (one of either side, one whole side, all allies but the user, the random ones of
//      either side) and 14, everyone, land on who the battle screen lets them land on, and each has a reach and an
//      area when its record says none: the game's table (F.tactics) and the Database card's (scopeDefaults) agree.
//   2. While a troop's page runs, an enemy its commands name by number is that troop's own member, not whoever
//      stands at that place among every enemy of the battle.
//  13. The Targeting card says which rows only Tactical battles read; Speed says it is the battle screen's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fightWorld, event } = require('./helpers/fight-world.cjs');
const T = require('../src/database/TacticsSection.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const unit = (id, x, y, text) => event(id, x, y, { note: `<unit: ${text}>` });
const SCOPES = Array.from({ length: 23 }, (_, scope) => scope);
/** A skill of each scope: id 100 + scope, no damage, no hit type (so no weapon lends it a reach). */
function withScopeSkills(w) {
    for (const scope of SCOPES) {
        w.$dataSkills[100 + scope] = Object.assign({}, w.$dataSkills[2], { id: 100 + scope, name: 'Scope ' + scope, scope, hitType: 0, occasion: 1, note: '' });
    }
    w.$dataEnemies[1].params[0] = 5000;
    w.$dataEnemies[2].params[0] = 5000;
    return w;
}
const ids = list => Array.from(list, u => u.id).sort((a, b) => a - b);
/** The same battlers in the same order (the lists come from the game's own world, so they are compared one by one). */
const same = (got, wanted, message) => { assert.ok(got, message); assert.equal(got.length, wanted.length, message); wanted.forEach((one, i) => assert.equal(got[i], one, message)); };

test('decision 3: every scope 0-22 gets the same reach and area from the game and from the Database card', () => {
    const w = withScopeSkills(fightWorld({ tactical: true })), F = w.ReactorFight;
    const battler = w.$gameActors.actor(1);
    for (const scope of SCOPES) {
        const game = F.tactics(battler, w.$dataSkills[100 + scope]), card = T.scopeDefaults(scope);
        assert.deepEqual({ min: game.min, max: game.max, shape: game.area.shape, size: game.area.size },
            { min: card.range.min, max: card.range.max, shape: card.area.shape, size: card.area.size }, 'scope ' + scope);
    }
    // One target of either side: as the side it names first; one whole side as All Enemies; the rest as their stock kin.
    assert.deepEqual(T.scopeDefaults(15), T.scopeDefaults(7));
    assert.deepEqual(T.scopeDefaults(16), T.scopeDefaults(1));
    assert.deepEqual(T.scopeDefaults(17), T.scopeDefaults(2));
    assert.deepEqual(T.scopeDefaults(18), T.scopeDefaults(8));
    for (const scope of [19, 20, 21, 22]) assert.deepEqual(T.scopeDefaults(scope), T.scopeDefaults(14));
    // The stock scopes keep what they had.
    assert.deepEqual(T.scopeDefaults(1), { range: { min: 1, max: 4 }, area: { shape: 'single', size: 0 } });
    assert.deepEqual(T.scopeDefaults(7), { range: { min: 0, max: 3 }, area: { shape: 'single', size: 0 } });
    assert.deepEqual(T.scopeDefaults(11), { range: { min: 0, max: 0 }, area: { shape: 'self', size: 0 } });
    assert.deepEqual(T.scopeDefaults(0), { range: { min: 0, max: 0 }, area: { shape: 'self', size: 0 } });
});

test('decision 3, Tactical: each scope lands on who the battle screen lets it land on', () => {
    // The hero at 2,2; a friend at 2,3; two enemies at 4,2 and 5,2.
    const w = withScopeSkills(fightWorld({ tactical: true, events: [unit(1, 4, 2, 'enemy 1'), unit(2, 5, 2, 'enemy 2'), unit(3, 2, 3, 'ally 3')] }));
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'tactical' }) > 0);
    const hero = fight._units.find(u => u.actorId === 1), friend = fight.unitOfEvent(3), near = fight.unitOfEvent(1), far = fight.unitOfEvent(2);
    // Whoever else of the party stands in the battle is out of the way.
    for (const other of fight._units) if (other !== hero && other.team === hero.team && other !== friend) other.gone = true;
    const at = (u) => { const c = fight.character(u); return [c.x, c.y]; };
    const lands = (scope, on) => ids(fight.targetsOf(hero, 'skill', 100 + scope, ...at(on)));
    // The stock scopes are as they were: one enemy, one ally, the user.
    assert.deepEqual(lands(1, near), [near.id]);
    assert.deepEqual(lands(1, friend), [], 'One Enemy never lands on a friend');
    assert.deepEqual(lands(7, friend), [friend.id]);
    assert.deepEqual(lands(7, near), [], 'One Ally never lands on an enemy');
    assert.deepEqual(lands(11, hero), [hero.id]);
    assert.deepEqual(lands(2, near), ids([near, far]), 'All Enemies: the enemies in its area');
    // One of either side: whoever stands on the cell aimed at.
    for (const scope of [15, 16]) {
        assert.deepEqual(lands(scope, near), [near.id], `scope ${scope} on an enemy`);
        assert.deepEqual(lands(scope, friend), [friend.id], `scope ${scope} on a friend`);
        assert.deepEqual(lands(scope, hero), [hero.id], `scope ${scope} on the user`);
    }
    // One whole side: the side of whoever stands on the cell aimed at, never both.
    assert.deepEqual(lands(17, near), ids([near, far]));
    assert.deepEqual(lands(17, friend), ids([hero, friend]));
    // With nobody on the cell: the enemies in the area (the scope opens on them), else the unit's own side.
    assert.deepEqual(ids(fight.targetsOf(hero, 'skill', 117, 3, 2)), ids([near, far]));
    assert.deepEqual(ids(fight.targetsOf(hero, 'skill', 117, 1, 3)), ids([hero, friend]));
    // All allies but the user: the user is left out, and no enemy is taken.
    assert.deepEqual(lands(18, hero), [friend.id]);
    // Everyone, and the random ones of either side: the living of both sides in the area.
    for (const scope of [14, 19, 20, 21, 22]) assert.deepEqual(lands(scope, hero), ids([hero, friend, near, far]), 'scope ' + scope);
    // The fallen are taken by none of them.
    fight.battler(friend).setHp(0);
    assert.deepEqual(lands(15, friend), []);
    assert.deepEqual(lands(18, hero), []);
    assert.deepEqual(lands(14, hero), ids([hero, near, far]));
});

test('decision 3, Tactical: aiming opens on the side the scope names first', () => {
    // A friend one step away and an enemy two steps away: both in reach of either scope.
    const w = withScopeSkills(fightWorld({ tactical: true, events: [unit(1, 4, 2, 'enemy 1'), unit(3, 2, 3, 'ally 3')] }));
    w.$dataSkills[115].note = '<range: 1-4>';
    const actor = w.$gameActors.actor(1);
    actor.learnSkill(115); actor.learnSkill(116);
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'tactical' }) > 0);
    w.run(600, () => fight.awaitsPlayer());
    const hero = fight._units.find(u => u.actorId === 1), own = fight.character(hero);
    assert.ok(fight.commandSelectUnit(hero.id));
    assert.ok(fight.commandMoveTo(own.x, own.y));
    assert.equal(fight.tacticalState(), 'command');
    const sideAtCursor = () => {
        const cursor = fight.cursor();
        const on = fight._units.find(u => !u.gone && fight.character(u).x === cursor.x && fight.character(u).y === cursor.y);
        return on ? on.team === hero.team : null;
    };
    assert.ok(fight.commandSkill(116));
    assert.equal(sideAtCursor(), false, '"One Enemy or Ally" opens on an enemy though a friend is nearer');
    fight.commandCancel();
    assert.ok(fight.commandSkill(115));
    assert.equal(sideAtCursor(), true, '"One Ally or Enemy" opens on a friend');
});

test('decision 3, Action: actionTargets sends each scope to the side the one aimed at is on', () => {
    const w = withScopeSkills(fightWorld({ action: true, events: [unit(1, 3, 2, 'enemy 1'), unit(2, 4, 2, 'enemy 2'), unit(3, 2, 3, 'ally 3')] }));
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'action' }) > 0);
    w.run(3);
    const hero = fight.playerUnit(), friend = fight.unitOfEvent(3), near = fight.unitOfEvent(1), far = fight.unitOfEvent(2);
    const battler = fight.battler(hero);
    const use = (scope, target) => { const action = new w.Game_Action(battler); action.setSkill(100 + scope); return fight.actionTargets(hero, action, target); };
    const close = (from, team) => fight.units({ alive: true }).filter(u => u.team === team && fight.distance(fight.character(from), fight.character(u)) <= 2);
    const friends = close(hero, hero.team), foes = close(near, near.team);
    assert.ok(friends.includes(hero) && friends.includes(friend) && foes.includes(near) && foes.includes(far), 'the field is as the test needs it');
    fight.battler(friend).setHp(1);
    // The stock scopes are as they were.
    assert.deepEqual(ids(use(1, near)), [near.id]);
    assert.deepEqual(ids(use(7, hero)), [friend.id], 'One Ally: the friend most hurt');
    assert.deepEqual(ids(use(11, near)), [hero.id]);
    assert.deepEqual(ids(use(8, hero)), ids(friends));
    assert.deepEqual(ids(use(2, near)), ids(foes));
    // One of either side: the opponent aimed at, else the friend most hurt.
    for (const scope of [15, 16]) {
        assert.deepEqual(ids(use(scope, near)), [near.id], `scope ${scope} on the opponent aimed at`);
        assert.deepEqual(ids(use(scope, hero)), [friend.id], `scope ${scope} with no opponent: the friend most hurt`);
    }
    // One whole side.
    assert.deepEqual(ids(use(17, near)), ids(foes));
    assert.deepEqual(ids(use(17, hero)), ids(friends));
    // All allies but the user, wherever it was aimed.
    assert.deepEqual(ids(use(18, hero)), ids(friends.filter(u => u !== hero)));
    assert.deepEqual(ids(use(18, near)), ids(friends.filter(u => u !== hero)));
    // Everyone: both sides (it landed on friends only).
    assert.deepEqual(ids(use(14, near)), ids(friends.concat(foes)));
    assert.ok(use(14, hero).includes(hero) && use(14, hero).includes(near), 'used with nobody aimed at, it takes those round the user');
    // The random ones of either side: as many draws as the scope says, each from one side or the other, nobody twice.
    const sides = new Set();
    for (let round = 0; round < 60; round++) {
        for (const scope of [19, 20, 21, 22]) {
            const drawn = use(scope, near);
            assert.ok(drawn.length >= 1 && drawn.length <= scope - 18, 'scope ' + scope);
            assert.equal(new Set(drawn).size, drawn.length);
            for (const one of drawn) { assert.ok(friends.includes(one) || foes.includes(one)); sides.add(one.team === hero.team); }
        }
    }
    assert.equal(sides.size, 2, 'both sides come up');
});

test('decision 3, Action: an either-side skill that mends goes to the unit\'s own side', () => {
    const w = withScopeSkills(fightWorld({ action: true })), F = w.ReactorFight, battler = w.$gameActors.actor(1);
    const action = (patch) => { w.$dataSkills[150] = Object.assign({}, w.$dataSkills[115], { id: 150 }, patch); const a = new w.Game_Action(battler); a.setSkill(150); return a; };
    assert.equal(F.mends(action({ damage: { type: 3, formula: '50', variance: 0, critical: false, elementId: 0 } })), true);
    assert.equal(F.mends(action({ damage: { type: 0 }, effects: [{ code: 11, dataId: 0, value1: 0.5, value2: 0 }] })), true);
    assert.equal(F.mends(action({ damage: { type: 1, formula: '50', variance: 0, critical: false, elementId: 0 } })), false);
    assert.equal(F.mends(action({ damage: { type: 0 }, effects: [{ code: 21, dataId: 1, value1: 1, value2: 0 }] })), false);
    const source = read('../runtime/reactor_fight_action.js');
    assert.match(source, /else if \(action\.isForFriend\(\) && !action\.isForOpponent\(\)\) targets = this\.actionTargets\(unit, action, unit\);/,
        'only a scope for the unit\'s own side alone takes the friendly path');
    assert.match(source, /const friendly = action\.isForUser\(\) \|\| \(action\.isForOpponent\(\) \? action\.isForFriend\(\) && F\.mends\(action\) : action\.isForFriend\(\)\);/);
});

// Change Enemy HP: [enemy number, 1 = decrease, 0 = a constant, amount, may it kill].
const hurt = (index, amount) => ({ code: 331, indent: 0, parameters: [index, 1, 0, amount, false] });
function troopWorld(list) {
    // An enemy of the map's own stands in the battle too: it is the first of every enemy of the battle.
    const w = fightWorld({ events: [unit(1, 6, 2, 'enemy 1')] });
    w.$dataEnemies[1].params[0] = 9000;
    w.$dataEnemies[2].params[0] = 9000;
    w.$dataTroops = [null, { id: 1, name: 'Raiders', pages: [{
        conditions: { actorHp: 50, actorId: 1, actorValid: false, enemyHp: 50, enemyIndex: 0, enemyValid: false, switchId: 1, switchValid: false, turnA: 0, turnB: 0, turnEnding: false, turnValid: true },
        span: 0, list: list.concat([{ code: 0, indent: 0, parameters: [] }])
    }], members: [{ enemyId: 2, x: 0, y: 0, hidden: false }, { enemyId: 2, x: 0, y: 0, hidden: true }, { enemyId: 2, x: 0, y: 0, hidden: false }] }];
    return w;
}

test('decision 2: a troop page\'s enemy number is the troop\'s own member, with another enemy in the battle', () => {
    // #1 loses 10, #2 (hidden: never came) 7, #3 loses 20, then the entire troop 5.
    const w = troopWorld([hurt(0, 10), hurt(1, 7), hurt(2, 20), hurt(-1, 5)]);
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'tactical', troopId: 1, canEscape: true, canLose: true }) > 0);
    const members = fight._troopPages[0].members, outsider = fight.unitOfEvent(1);
    assert.ok(outsider && outsider.enemy, 'the map\'s own enemy is in the battle');
    assert.equal(members.length, 3);
    assert.ok(members[0] > 0 && members[1] === 0 && members[2] > 0, 'the hidden member keeps its place, empty');
    assert.equal(w.$gameTroop.members()[0], outsider.enemy, 'and is the first of every enemy of the battle');
    const lost = id => { const enemy = fight.battler(fight.unit(id)); return enemy.mhp - enemy.hp; };
    assert.equal(fight.troopPageEnemies(0), null, 'with no troop page running the battle has no answer');
    w.run(4);
    assert.equal(lost(members[0]), 15, '#1 is the troop\'s first member: its 10 and the entire troop\'s 5');
    assert.equal(lost(members[2]), 25, '#3 is the troop\'s third: the hidden second does not move it up');
    assert.equal(outsider.enemy.mhp - outsider.enemy.hp, 0, 'the map\'s own enemy is no member: neither #1 nor of "entire troop"');
    assert.equal(fight.troopPageEnemies(0), null, 'the page is over');
});

test('decision 2: while the page runs the battle answers by the troop\'s list, and one that is gone is nobody', () => {
    // The page waits, so it is still running when the test asks.
    const w = troopWorld([{ code: 230, indent: 0, parameters: [600] }]);
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'tactical', troopId: 1, canEscape: true, canLose: true }) > 0);
    const members = fight._troopPages[0].members, first = fight.unit(members[0]), third = fight.unit(members[2]);
    w.run(4);
    assert.ok(fight._hookInterpreter && fight._hookInterpreter.isRunning(), 'the page is running');
    same(fight.troopPageEnemies(0), [first.enemy]);
    same(fight.troopPageEnemies(1), [], 'the hidden member is nobody');
    same(fight.troopPageEnemies(2), [third.enemy]);
    same(fight.troopPageEnemies(-1), [first.enemy, third.enemy], 'the entire troop: its own members only');
    // What the Change Enemy Equipment and Change Enemy Items commands look their enemy up with.
    assert.equal(w.rrTroopMemberAt(0), first.enemy);
    assert.equal(w.rrTroopMemberAt(1), undefined);
    assert.equal(w.rrTroopMemberAt(2), third.enemy);
    // The commands of the interpreter, as a common event the page calls would run them.
    const seen = [];
    new w.Game_Interpreter().iterateEnemyIndex(2, enemy => seen.push(enemy));
    same(seen, [third.enemy]);
    // One that is gone is nobody, and the others keep their places.
    first.gone = true;
    same(fight.troopPageEnemies(0), []);
    same(fight.troopPageEnemies(2), [third.enemy]);
    same(fight.troopPageEnemies(-1), [third.enemy]);
});

test('decision 2: outside a troop page an enemy number means what it always did', () => {
    const w = troopWorld([hurt(0, 10)]);
    const fight = w.$gameFight;
    // No battle on the map: the troop of the battle screen, by its place.
    w.$gameTroop.setup(1);
    const seen = [];
    new w.Game_Interpreter().iterateEnemyIndex(0, enemy => seen.push(enemy));
    same(seen, [w.$gameTroop.members()[0]]);
    new w.Game_Interpreter().iterateEnemyIndex(-1, enemy => seen.push(enemy));
    assert.equal(seen.length, 1 + w.$gameTroop.members().length);
    assert.equal(w.rrTroopMemberAt(0), w.$gameTroop.members()[0]);
    assert.equal(fight.troopPageEnemies(0), null);
    const source = read('../runtime/reactor_objects_battlers.js');
    assert.equal((source.match(/const enemy = rrTroopMemberAt\(parseInt\(args\.enemyIndex, 10\)\);/g) || []).length, 2, 'both commands look the enemy up the same way');
});

test('decision 13: the Targeting card says which rows only Tactical reads, and Speed says it is the battle screen\'s', () => {
    const html = T.cardHtml('shared', 'skill');
    assert.ok(html.includes('How far away you can select a target. The shortest distance is used by Tactical battles only.'));
    assert.ok(html.includes('this sets the shape of the area. Tactical battles only.'));
    assert.ok(html.includes('0 extra tiles turns it off. Tactical battles only.'));
    assert.equal(T.CARD_HINTS.shared, 'Used by Tactical, Action and First Person battles.');
    // What an Action battle reads of a skill's reach: the farthest range and the line of sight, nothing else.
    const action = read('../runtime/reactor_fight_action.js');
    const read_ = Array.from(action.matchAll(/\btactics\.(\w+)/g), m => m[1]);
    assert.deepEqual([...new Set(read_)].sort(), ['los', 'max']);
    const tip = 'Turn order on the battle screen. Battles on the map go by Agility alone.';
    for (const file of ['src/database/DatabaseSkillEditor.js', 'src/database/DatabaseItemEditor.js']) {
        const source = read(file);
        assert.ok(source.includes(`<label title="\${rrEscapeHtml(tt('${tip}'))}">\${tt('Speed')}</label>`), file);
    }
    // A map battle's order is by agility alone.
    assert.match(read('../runtime/reactor_fight.js'), /const order = unit => this\.battler\(unit\)\.agi;/);
});
