'use strict';
// The battle audit's decisions for every battle on the map and for Tactical (docs/AUDIT-2026-12-03-BATTLES.md,
// 1 to 5, 10 and 11), in runtime/reactor_fight.js and runtime/reactor_fight_tactical.js: the Victory interface
// after a battle on the map, Magic Reflection and a Tactical counter, a confused unit's turn, one-turn states in
// team turns, Enemy Appear, a member leaving the party, and the music of a battle kept across maps.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fightWorld, event } = require('./helpers/fight-world.cjs');

const unit = (id, x, y, text, extra = {}) => event(id, x, y, Object.assign({ note: `<unit: ${text}>` }, extra));
const copy = value => JSON.parse(JSON.stringify(value));
const hero = w => w.$gameFight._units.find(u => u.actorId === 1);
const mira = w => w.$gameFight._units.find(u => u.actorId === 2);
const foe = (w, eventId) => w.$gameFight.unitOfEvent(eventId);
const put = (w, u, x, y) => w.Game_CharacterBase.prototype.locate.call(w.$gameFight.character(u), x, y);
const at = (w, u) => { const c = w.$gameFight.character(u); return [c.x, c.y]; };
/** A Tactical battle run to the player's first decision. */
function begin(w, options = {}) {
    assert.ok(w.$gameFight.start(Object.assign({ mode: 'tactical' }, options)) > 0);
    w.run(600, () => w.$gameFight.awaitsPlayer());
    return w.$gameFight;
}
/** A state of the test database: `extra` over a plain one that ends with a turn. */
const state = (w, id, extra) => { w.$dataStates[id] = Object.assign({}, w.$dataStates[1], { id, name: 'State ' + id, restriction: 0, priority: 50, autoRemovalTiming: 2, minTurns: 1, maxTurns: 1 }, extra); };
// Ex-Parameter traits: Magic Reflection and Counter Attack, always.
const REFLECTS = { code: 22, dataId: 5, value: 1 }, COUNTERS = { code: 22, dataId: 6, value: 1 };

//-----------------------------------------------------------------------------
// 1. The Victory interface after a battle on the map.

/** A battle won at once: every enemy falls and the battle judges it. */
function won(w) {
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'tactical' }) > 0);
    for (const one of fight.units({ team: 'enemy' })) { fight.battler(one).setHp(0); fight.defeat(one); }
    fight.checkOutcome();
    return fight;
}

test('a won battle on the map shows its rewards through the Victory interface when one is in use, and gives them once', () => {
    const w = fightWorld({ events: [unit(1, 8, 2, 'enemy 1')] });
    const runs = [];
    // The interface as reactor_ui.js offers it: `run` gives through the caller's `give` and tells `onClose` when shut.
    w.ReactorVictory = { run(rewards, options) { runs.push(options); options.give(rewards); return true; }, unopened: () => false, isGiving: () => false };
    const fight = won(w);
    w.run(300);
    assert.equal(runs.length, 1, 'run once, not every frame');
    assert.equal(w.$gameParty.gold(), 7, 'the gold given through it');
    assert.equal(w.$gameParty.numItems(w.$dataItems[1]), 1, 'and the drop');
    assert.equal(w.messages.length, 0, 'no line reached the message window');
    assert.equal(fight.isActive(), true, 'the battle waits while the interface is up');
    runs[0].onClose();
    w.run(2);
    assert.equal(fight.isActive(), false, 'closed: the battle is over');
    assert.equal(w.$gameParty.gold(), 7, 'given once');
    assert.equal(fight.resultOf(1), w.ReactorFight.WIN);
});

test('with no Victory interface in use, or one that declines, the plain lines show and the rewards are given once', () => {
    for (const victory of [null, { run: () => false, isGiving: () => false }]) {
        const w = fightWorld({ events: [unit(1, 8, 2, 'enemy 1')] });
        if (victory) w.ReactorVictory = victory;
        const fight = won(w);
        w.run(600, () => !fight.isActive());
        assert.equal(fight.isActive(), false);
        assert.ok(w.messages.some(line => /was victorious/.test(line)) && w.messages.some(line => /7\\G found/.test(line)), 'the stock lines');
        assert.equal(w.$gameParty.gold(), 7);
        assert.equal(w.$gameParty.numItems(w.$dataItems[1]), 1);
    }
});

test('a Victory interface no scene opens lets the battle end', () => {
    const w = fightWorld({ events: [unit(1, 8, 2, 'enemy 1')] });
    let close = null, asked = 0;
    w.ReactorVictory = {
        isGiving: () => false,
        run(rewards, options) { options.give(rewards); close = options.onClose; return true; },
        // As reactor_ui.js: after a second with no scene, it tells whoever waits and says so.
        unopened() { if (++asked < 60 || !close) return false; const done = close; close = null; done(); return true; }
    };
    const fight = won(w);
    w.run(600, () => !fight.isActive());
    assert.equal(fight.isActive(), false);
    assert.equal(w.$gameParty.gold(), 7);
});

//-----------------------------------------------------------------------------
// 2. Magic Reflection in every mode; Counter Attack in Tactical.

/** A spell: magical, a flat 50. */
const spell = w => { w.$dataSkills[5] = Object.assign({}, w.$dataSkills[1], { id: 5, name: 'Spark', hitType: 2, animationId: 0, damage: { type: 1, formula: '50', variance: 0, critical: false, elementId: -1 } }); };
function cast(w, from, onto, skillId) {
    const fight = w.$gameFight, F = w.ReactorFight;
    const action = new w.Game_Action(fight.battler(from));
    action.setSkill(skillId);
    const run = F.makeRun(fight, from, action, [onto]);
    fight.landHits(run, action, [onto], 1, 1, 1);
    return run;
}

test('a reflected spell lands on its caster, once, in every mode on the map', () => {
    for (const mode of ['tactical', 'action']) {
        const w = fightWorld({ events: [unit(1, 3, 2, 'enemy 1')], tactical: true, action: true });
        spell(w);
        w.$dataEnemies[1].traits = w.$dataEnemies[1].traits.concat([REFLECTS]);
        // The caster reflects magic as well: what comes back is not turned again.
        w.$dataActors[1].traits = [REFLECTS];
        const seen = [];
        w.ReactorEvents.on('fightImpact', payload => seen.push(payload));
        const fight = w.$gameFight;
        assert.ok(fight.start({ mode }) > 0);
        fight._wait = 1e6;
        const me = hero(w), target = foe(w, 1), actor = w.$gameActors.actor(1);
        cast(w, me, target, 5);
        assert.equal(target.enemy.hp, target.enemy.mhp, mode + ': nothing landed on the one who reflects');
        assert.equal(actor.mhp - actor.hp, 50, mode + ': the caster took its own spell, once');
        assert.equal(seen.length, 2, mode + ': the target\'s miss and the caster\'s hit are told');
        assert.equal(seen[0].targetId, target.id);
        assert.equal(seen[0].evaded, true, mode + ': over the target, a blow that missed');
        assert.deepEqual([seen[1].targetId, seen[1].damage], [me.id, 50]);
        // A blow that is not magic is not reflected.
        cast(w, me, target, 1);
        assert.ok(target.enemy.hp < target.enemy.mhp, mode + ': the attack lands');
    }
});

test('Tactical: a blow from beside the target is countered and not landed; a shot from afar is not', () => {
    const w = fightWorld({ events: [unit(1, 3, 2, 'enemy 1')], tactical: true });
    w.$dataEnemies[1].params[0] = 9000;
    w.$dataEnemies[1].traits = w.$dataEnemies[1].traits.concat([COUNTERS]);
    const fight = begin(w), me = hero(w), actor = w.$gameActors.actor(1), target = foe(w, 1);
    put(w, mira(w), 10, 10);
    assert.ok(fight.commandSelectUnit(me.id));
    fight.commandMoveTo(2, 2);
    assert.ok(fight.commandAttack() && fight.commandTarget(3, 2));
    w.run(300, () => fight.tacticalState() !== 'acting');
    assert.equal(target.enemy.hp, 9000, 'the blow was not landed');
    assert.ok(actor.hp < actor.mhp, 'the target struck back');
    assert.equal(fight.character(target).direction(), 4, 'turned to the attacker');
    assert.equal(fight._run, null);

    // From three cells away the same attack lands and nothing comes back.
    const far = fightWorld({ events: [unit(1, 5, 2, 'enemy 1')], tactical: true });
    far.$dataEnemies[1].params[0] = 9000;
    far.$dataEnemies[1].traits = far.$dataEnemies[1].traits.concat([COUNTERS]);
    far.$dataSkills[1].note = '<range: 1-3>';
    const ranged = begin(far), archer = far.$gameActors.actor(1);
    put(far, mira(far), 10, 10);
    assert.ok(ranged.commandSelectUnit(hero(far).id));
    ranged.commandMoveTo(2, 2);
    assert.ok(ranged.commandAttack() && ranged.commandTarget(5, 2));
    far.run(300, () => ranged.tacticalState() !== 'acting');
    assert.ok(foe(far, 1).enemy.hp < 9000, 'the shot landed');
    assert.equal(archer.hp, archer.mhp, 'and was not countered');
});

test('Action: no counter, whoever stands beside whom', () => {
    const w = fightWorld({ events: [unit(1, 3, 2, 'enemy 1')], tactical: true, action: true });
    w.$dataEnemies[1].params[0] = 9000;
    w.$dataEnemies[1].traits = w.$dataEnemies[1].traits.concat([COUNTERS]);
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'action' }) > 0);
    const actor = w.$gameActors.actor(1), target = foe(w, 1);
    cast(w, hero(w), target, 1);
    assert.ok(target.enemy.hp < 9000, 'the blow lands');
    assert.equal(actor.hp, actor.mhp);
});

test('Tactical: a counter that fells the attacker in its own turn leaves the battle going', () => {
    const w = fightWorld({ events: [unit(1, 3, 2, 'enemy 1')], tactical: true });
    w.$dataEnemies[1].params[0] = 9000;
    w.$dataEnemies[1].traits = w.$dataEnemies[1].traits.concat([COUNTERS]);
    const fight = begin(w), me = hero(w), actor = w.$gameActors.actor(1), other = mira(w);
    put(w, other, 10, 10);
    actor.setHp(1);
    assert.ok(fight.commandSelectUnit(me.id));
    fight.commandMoveTo(2, 2);
    assert.ok(fight.commandAttack() && fight.commandTarget(3, 2));
    w.run(400, () => actor.isDead() && !fight._run && !(fight._act && fight._act.unitId === me.id));
    assert.equal(actor.isDead(), true, 'felled by the counter');
    assert.equal(me.defeated, true);
    assert.equal(fight._run, null, 'its action is over');
    assert.ok(!(fight._act && fight._act.unitId === me.id), 'and so is its turn');
    assert.equal(fight.isActive() && !fight._ending, true, 'the battle goes on with the rest of the party');
    w.run(600, () => fight.awaitsPlayer());
    assert.ok(fight.commandSelectUnit(other.id), 'the next unit takes its turn');
});

//-----------------------------------------------------------------------------
// 3. A confused unit in Tactical.

test('Tactical: a confused unit has its attack only, on the side its state names', () => {
    const w = fightWorld({ events: [unit(1, 3, 2, 'enemy 1')], tactical: true });
    w.$dataEnemies[1].params[0] = 9000;
    state(w, 2, { restriction: 1, autoRemovalTiming: 0 });
    state(w, 3, { restriction: 2, autoRemovalTiming: 0 });
    state(w, 4, { restriction: 3, autoRemovalTiming: 0 });
    // A blast worth far more than the attack: what the unit uses while it decides for itself with a clear head.
    w.$dataSkills[6] = Object.assign({}, w.$dataSkills[1], { id: 6, name: 'Blast', animationId: 0, damage: { type: 1, formula: '5000', variance: 0, critical: false, elementId: -1 } });
    const actor = w.$gameActors.actor(1);
    actor.learnSkill(6);
    const fight = begin(w), F = w.ReactorFight, AI = F.AI, me = hero(w), friend = mira(w), enemy = foe(w, 1);
    put(w, me, 2, 2);
    put(w, friend, 2, 3);
    const think = () => {
        AI.forget();
        fight.beginUnit(me);
        let plan = null;
        for (let i = 0; i < 2000 && !plan; i++) plan = AI.think(fight, me, fight.character(me));
        return plan;
    };
    const aimedAt = plan => Array.from(fight.targetsOf(me, plan.kind, plan.id, plan.cx, plan.cy), one => one.id);
    // Deciding for itself, not confused (Auto Battle): everything it has.
    F.autoBattle = true;
    assert.equal(think().id, 6, 'the unit plays at full strength');
    F.autoBattle = false;
    // Level 1, "attack an enemy": the attack, on the other side.
    actor.addState(2);
    assert.equal(fight.isPlayerUnit(me), false, 'taken from the player');
    let plan = think();
    assert.deepEqual([plan.kind, plan.id], ['skill', 1], 'its attack and nothing else');
    assert.deepEqual(aimedAt(plan), [enemy.id]);
    actor.removeState(2);
    // Level 3, "attack an ally": its own side, never itself, though an enemy stands beside it.
    actor.addState(4);
    plan = think();
    assert.deepEqual([plan.kind, plan.id], ['skill', 1]);
    assert.deepEqual(aimedAt(plan), [friend.id], 'the friend beside it');
    // Nobody of its own side in reach: it walks toward the nearest.
    put(w, friend, 2, 9);
    plan = think();
    assert.equal(plan.kind, '', 'no blow from here, and no watch');
    assert.ok(plan.steps.length > 0, 'it closes in on its friend');
    const last = plan.steps[plan.steps.length - 1];
    assert.ok(Math.abs(last.x - 2) + Math.abs(last.y - 9) < 7, 'toward the friend, not the enemy beside it');
    actor.removeState(4);
    // Level 2, "attack anyone": whoever is in reach, friend or not; here only the friend is.
    actor.addState(3);
    put(w, friend, 2, 3);
    put(w, enemy, 12, 12);
    plan = think();
    assert.deepEqual([plan.kind, plan.id], ['skill', 1]);
    assert.deepEqual(aimedAt(plan), [friend.id]);
    // And the other side when that is who is beside it.
    put(w, friend, 12, 2);
    put(w, enemy, 3, 2);
    plan = think();
    assert.deepEqual(aimedAt(plan), [enemy.id]);
});

//-----------------------------------------------------------------------------
// 4. One-turn states in team turns.

/** The queue run by hand up to (and with) the entry asked for; the units' own turns are passed over. */
function upTo(fight, kind, team) {
    for (let i = 0; i < 100; i++) {
        if (fight._phase === 'round' || !fight._queue.length) fight.startRound();
        const entry = fight._queue[0];
        if (entry.kind === 'unit') { fight._queue.shift(); continue; }
        fight.nextInQueue();
        if (entry.kind === kind && (!team || entry.team === team)) return;
    }
    assert.fail('the queue never reached ' + kind);
}

function teamWorld(options = {}) {
    const w = fightWorld({ events: [unit(1, 12, 8, 'enemy 1')] });
    w.$dataEnemies[1].params[0] = 60;
    state(w, 2, { name: 'Stunned', restriction: 4 });
    state(w, 3, { name: 'Guarding' });
    state(w, 4, { name: 'Poison', minTurns: 3, maxTurns: 3, traits: [{ code: 22, dataId: 7, value: -0.1 }] });
    const fight = w.$gameFight;
    assert.ok(fight.start(Object.assign({ mode: 'tactical', turns: 'team', canLose: true }, options)) > 0);
    fight._phase = 'round';
    return w;
}

test('team turns: a one-turn state lasts until its bearer\'s side has had the turn it was meant for', () => {
    const w = teamWorld(), fight = w.$gameFight;
    const actor = w.$gameActors.actor(1), friend = w.$gameActors.actor(2), enemy = foe(w, 1).enemy;
    // Round 1, the party's turn: it stuns the enemy, and one of it guards.
    upTo(fight, 'turnStart', 'ally');
    enemy.addState(2);
    friend.addState(3);
    upTo(fight, 'turnEnd', 'ally');
    upTo(fight, 'turnStart', 'enemy');
    assert.equal(enemy.isStateAffected(2), true, 'the enemy is stunned through its turn');
    assert.equal(friend.isStateAffected(3), true, 'the guard covers the enemy\'s turn');
    // The enemy's turn: it stuns a member of the party.
    actor.addState(2);
    upTo(fight, 'roundEnd');
    assert.equal(fight.turn(), 1);
    assert.equal(actor.isStateAffected(2), true, 'the round\'s end no longer takes the stun off');
    // Round 2, the party's turn: the stun holds through it; last turn's guard has ended.
    upTo(fight, 'turnStart', 'ally');
    assert.equal(actor.isStateAffected(2), true, 'stunned for the turn it was meant to cost');
    assert.equal(actor.canMove(), false);
    assert.equal(friend.isStateAffected(3), false, 'the guard ended as its side\'s next turn began');
    upTo(fight, 'turnStart', 'enemy');
    assert.equal(enemy.isStateAffected(2), false, 'the enemy\'s stun cost it one turn');
    upTo(fight, 'roundEnd');
    assert.equal(actor.isStateAffected(2), true);
    // Round 3: gone.
    upTo(fight, 'turnStart', 'ally');
    assert.equal(actor.isStateAffected(2), false, 'and gone after it');
    assert.equal(fight.turn(), 3, 'the rounds count as before');
});

test('team turns: slip damage once a round for each unit, not in the first round, and one it leaves with nothing falls', () => {
    const w = teamWorld(), fight = w.$gameFight, target = foe(w, 1), enemy = target.enemy;
    upTo(fight, 'turnStart', 'ally');
    enemy.addState(4);
    upTo(fight, 'roundEnd');
    assert.equal(enemy.hp, 60, 'nothing in the first round');
    upTo(fight, 'turnStart', 'ally');
    assert.equal(enemy.hp, 60, 'the other side\'s turn is not its own');
    upTo(fight, 'turnStart', 'enemy');
    assert.equal(enemy.hp, 54, 'once, as its side\'s turn begins');
    upTo(fight, 'roundEnd');
    assert.equal(enemy.hp, 54, 'and not again at the round\'s end');
    upTo(fight, 'turnStart', 'enemy');
    assert.equal(enemy.hp, 48);
    // Slip damage that kills (the project lets it): the unit is defeated there, and the battle judged.
    w.$dataSystem.optSlipDeath = true;
    enemy.setHp(3);
    upTo(fight, 'roundEnd');
    upTo(fight, 'turnStart', 'enemy');
    assert.equal(enemy.isDead(), true);
    assert.equal(target.defeated, true, 'defeated as the round\'s end used to defeat it');
    assert.ok(fight._ending && fight._ending.result === w.ReactorFight.WIN, 'the last enemy fell: won');
});

test('team turns: "survive N turns" still counts rounds; turns one by one still end with the round', () => {
    const w = teamWorld({ objective: { type: 'survive', turns: 2 } }), fight = w.$gameFight;
    upTo(fight, 'roundEnd');
    assert.equal(fight._ending, null, 'one round is not two');
    upTo(fight, 'roundEnd');
    assert.ok(fight._ending && fight._ending.result === w.ReactorFight.WIN);

    const each = teamWorld({ turns: 'initiative' }), battle = each.$gameFight, enemy = foe(each, 1).enemy;
    enemy.addState(4);
    upTo(battle, 'roundEnd');
    assert.equal(enemy.hp, 54, 'initiative order: everyone\'s turn ends with the round, the first included');
});

//-----------------------------------------------------------------------------
// 5. Enemy Appear.

const troopPage = (conditions, list, span = 0) => ({
    conditions: Object.assign({ actorHp: 50, actorId: 1, actorValid: false, enemyHp: 50, enemyIndex: 0, enemyValid: false, switchId: 1, switchValid: false,
        turnA: 0, turnB: 0, turnEnding: false, turnValid: false }, conditions),
    span, list: list.concat([{ code: 0, indent: 0, parameters: [] }])
});
const APPEAR = index => ({ code: 335, indent: 0, parameters: [index] });

function troopWorld(pages) {
    const w = fightWorld();
    w.$dataEnemies[1].params[0] = 9000;
    w.$dataEnemies[2].params[0] = 9000;
    w.$dataSkills[1].damage.formula = '1';
    w.$dataTroops[1] = { id: 1, name: 'Raiders', members: [{ enemyId: 1, x: 0, y: 0, hidden: false }, { enemyId: 2, x: 0, y: 0, hidden: true }], pages };
    return w;
}
const bats = fight => fight._units.filter(one => !one.gone && one.enemy && one.enemy.enemyId() === 2);

test('Enemy Appear in a troop page brings the Appear Halfway member onto the map, once, into its place in the troop', () => {
    // The battle's start: Enemy Appear #2, twice; then the member's HP is changed by its number.
    const w = troopWorld([troopPage({ turnValid: true }, [APPEAR(1), APPEAR(1), { code: 331, indent: 0, parameters: [1, 1, 0, 100, false] }])]);
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'tactical', troopId: 1 }) > 0);
    const entry = fight._troopPages[0];
    assert.equal(entry.members[0] > 0 && entry.members[1] === 0, true, 'the hidden member did not come with the troop');
    assert.equal(bats(fight).length, 0);
    w.run(3);
    const came = bats(fight);
    assert.equal(came.length, 1, 'it came, and only once');
    assert.equal(came[0].team, 'enemy');
    assert.equal(fight.isAlive(came[0]), true, 'a unit of the battle, on the map');
    assert.equal(entry.members[1], came[0].id, 'in its own place in the troop');
    assert.equal(came[0].enemy.hp, 8900, 'a later command that names #2 finds it');
    const first = fight.character(fight.unit(entry.members[0])), own = fight.character(came[0]);
    assert.ok(Math.abs(first.x - own.x) + Math.abs(first.y - own.y) <= 3, 'near where the troop\'s other member stands');
    assert.ok(Array.from(w.$gameTroop.members()).includes(came[0].enemy), 'among the battle\'s enemies');
});

test('a battle saved before the member appeared can still make it appear after a load', () => {
    const w = troopWorld([troopPage({ switchValid: true, switchId: 4 }, [APPEAR(-1)])]);
    let fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'tactical', troopId: 1 }) > 0);
    w.run(3);
    assert.equal(bats(fight).length, 0);
    // Saved and loaded: the battle is plain data, and the troop is rebuilt from it.
    fight = w.$gameFight = w.JsonEx.parse(w.JsonEx.stringify(fight));
    fight.syncTroop();
    w.$gameSwitches.setValue(4, true);
    w.run(600, () => bats(fight).length > 0);
    assert.equal(bats(fight).length, 1, 'Enemy Appear for the whole troop brought the hidden member');
    assert.equal(fight._troopPages[0].members[1], bats(fight)[0].id);
    assert.equal(fight.units({ team: 'enemy', alive: true }).length, 2);
});

test('a troop of Appear Halfway members only still starts no battle on the map, and Enemy Appear outside a troop page does nothing here', () => {
    const w = troopWorld([]);
    w.$dataTroops[1].members[0].hidden = true;
    assert.equal(w.ReactorFight.troopComes(1), false);
    const fight = w.$gameFight;
    w.$dataTroops[1].members[0].hidden = false;
    assert.ok(fight.start({ mode: 'tactical', troopId: 1 }) > 0);
    fight.troopMemberAppears(1);
    assert.equal(bats(fight).length, 0, 'no troop page is running');
});

//-----------------------------------------------------------------------------
// 10. A member leaves the party in a battle.

test('removing the second of four members leaves the third and fourth where they stood, and takes the removed unit out', () => {
    for (const mode of ['tactical', 'action']) {
        const w = fightWorld({ events: [unit(1, 12, 8, 'enemy 1')], system: { partyMembers: [1, 2, 3] }, tactical: true, action: true });
        w.$dataEnemies[1].params[0] = 9000;
        w.$dataActors[4] = Object.assign({}, w.$dataActors[3], { id: 4, name: 'Fourth', characterIndex: 3 });
        w.$gameParty.addActor(4);
        const fight = w.$gameFight;
        assert.ok(fight.start({ mode }) > 0);
        fight._wait = 1e6;
        const of = id => fight._units.find(one => one.party && one.actorId === id);
        put(w, of(2), 3, 2); put(w, of(3), 4, 2); put(w, of(4), 5, 2);
        // The third has fallen where it stands.
        w.$gameActors.actor(3).addState(1);
        fight.defeat(of(3));
        const fallen = fight.character(of(3));
        assert.equal(fallen._reactorKnockedOut, true);
        const second = of(2);
        w.$gameParty.removeActor(2);
        assert.deepEqual(at(w, of(3)), [4, 2], mode + ': the third is where it stood');
        assert.deepEqual(at(w, of(4)), [5, 2], mode + ': and the fourth');
        assert.equal(fight.character(of(3))._reactorKnockedOut, true, mode + ': still lying there');
        assert.ok(!fight.character(of(4))._reactorKnockedOut, mode + ': the fourth still stands');
        assert.notEqual(fight.character(of(3)), fallen, mode + ': shown by the follower before');
        assert.equal(second.gone, true, mode + ': the one who left is out of the battle');
        assert.equal(fight.units({ team: 'ally' }).some(one => one.actorId === 2), false);
        assert.equal(fight.isActive() && !fight._ending, true);
        // Back in the party: the same unit, in the battle again, on a cell of its own.
        w.$gameParty.addActor(2);
        assert.equal(fight._units.filter(one => one.actorId === 2).length, 1, mode + ': one unit for Mira');
        assert.equal(second.gone, false);
        assert.equal(fight.isAlive(second), true);
        const cells = fight.units({ team: 'ally' }).map(one => at(w, one).join());
        assert.equal(new Set(cells).size, cells.length, mode + ': nobody shares a cell');
    }
});

test('Tactical: the unit whose turn it is leaves the party, and the turn passes on', () => {
    const w = fightWorld({ events: [unit(1, 12, 8, 'enemy 1')], tactical: true });
    w.$dataEnemies[1].params[0] = 9000;
    const fight = begin(w), second = mira(w);
    assert.ok(fight.commandSelectUnit(second.id));
    assert.equal(fight._act.unitId, second.id);
    w.$gameParty.removeActor(2);
    w.run(30, () => fight.awaitsPlayer() && !(fight._act && fight._act.unitId === second.id));
    assert.ok(!(fight._act && fight._act.unitId === second.id), 'its turn is over');
    assert.equal(fight.isActive() && !fight._ending, true);
    assert.ok(fight.commandSelectUnit(hero(w).id), 'the leader takes its turn');
});

//-----------------------------------------------------------------------------
// 11. A battle kept across maps, and the music.

const TOWN = { name: 'Town', volume: 90, pitch: 100, pan: 0 }, CAVE = { name: 'Cave', volume: 90, pitch: 100, pan: 0 };
const BATTLE = { name: 'Battle1', volume: 90, pitch: 100, pan: 0 };

/** A world whose music is one name at a time, as the audio would play it; Town plays as it begins. */
function musicWorld() {
    const w = fightWorld({ system: { battleBgm: BATTLE }, events: [unit(1, 12, 8, 'enemy 1')] });
    w.$dataEnemies[1].params[0] = 9000;
    w.playing = 'Town';
    w.AudioManager.playBgm = bgm => { w.playing = (bgm && bgm.name) || ''; };
    w.AudioManager.replayBgm = bgm => { w.playing = (bgm && bgm.name) || ''; };
    w.AudioManager.stopBgm = () => { w.playing = ''; };
    w.AudioManager.saveBgm = () => ({ name: w.playing, volume: 90, pitch: 100, pan: 0, pos: 0 });
    return w;
}
/** A transfer to another map and the arrival's autoplay, as Scene_Map does them. `bgm`: the music that map plays by itself. */
function travel(w, pristine, mapId, bgm) {
    const data = copy(pristine);
    if (mapId !== 1) data.events = [null];
    data.autoplayBgm = !!bgm;
    data.bgm = bgm || { name: '' };
    w.$dataMap = data;
    w.$gamePlayer.reserveTransfer(mapId, 3, 3, 2, 0);
    w.$gamePlayer.performTransfer();
    w.$gameMap.autoplay();
}

test('a kept battle: its music stops with the party\'s leaving and comes back with its return', () => {
    const w = musicWorld(), pristine = copy(w.$dataMap), fight = w.$gameFight;
    fight.start({ mode: 'tactical', onTransfer: 'keep' });
    fight._wait = 1e6;
    assert.equal(w.playing, 'Battle1');
    // To a map with no music of its own: what the battle interrupted plays again.
    travel(w, pristine, 2, null);
    assert.equal(fight.isActive() && !fight.isHere(), true, 'the battle is kept');
    assert.equal(w.playing, 'Town', 'the map\'s music is back, not the battle\'s');
    // On to a map that plays its own.
    travel(w, pristine, 3, CAVE);
    assert.equal(w.playing, 'Cave');
    // Back to the battle: its music again, and what played on the way is what it gives back.
    travel(w, pristine, 1, null);
    assert.equal(fight.isHere(), true);
    assert.equal(w.playing, 'Battle1', 'the battle\'s music resumes');
    fight.end(w.ReactorFight.ESCAPE, true);
    w.run(200, () => !fight.isActive());
    assert.equal(fight.isActive(), false);
    assert.equal(w.playing, 'Cave', 'the battle\'s end gives back what played when the party came back');
});

test('a kept battle: straight to a map with its own music, silence where nothing played, and an end away changes nothing', () => {
    const w = musicWorld(), pristine = copy(w.$dataMap), fight = w.$gameFight;
    fight.start({ mode: 'tactical', onTransfer: 'keep' });
    travel(w, pristine, 2, CAVE);
    assert.equal(w.playing, 'Cave', 'the map arrived on plays its own');
    // It ends while the party is away (another battle begins, the battle screen opens): no music changes.
    assert.equal(fight.endKept(), true);
    assert.equal(w.playing, 'Cave');

    const quiet = musicWorld(), plain = copy(quiet.$dataMap);
    quiet.playing = '';
    quiet.$gameFight.start({ mode: 'tactical', onTransfer: 'keep' });
    assert.equal(quiet.playing, 'Battle1');
    travel(quiet, plain, 2, null);
    assert.equal(quiet.playing, '', 'nothing played before the battle: nothing plays after leaving it');
});

test('the next battle never takes a kept battle\'s music for the map\'s', () => {
    // The party left a kept battle and starts another on the map it walked to.
    const w = musicWorld(), pristine = copy(w.$dataMap), fight = w.$gameFight;
    fight.start({ mode: 'tactical', onTransfer: 'keep' });
    travel(w, pristine, 2, null);
    w.$dataMap.events[1] = copy(pristine.events[1]);
    w.$gameMap.setup(2);
    assert.ok(fight.start({ mode: 'tactical' }) > 0, 'the kept battle gave way');
    assert.equal(w.playing, 'Battle1');
    fight.end(w.ReactorFight.ESCAPE, true);
    w.run(200, () => !fight.isActive());
    assert.equal(w.playing, 'Town', 'its end plays the map\'s music');

    // A game saved before this, away from a kept battle with the battle's music still playing: what that battle
    // had kept is what the next one gives back.
    const old = musicWorld(), plain = copy(old.$dataMap), battle = old.$gameFight;
    battle.start({ mode: 'tactical', onTransfer: 'keep' });
    travel(old, plain, 2, null);
    old.playing = 'Battle1';
    old.$dataMap.events[1] = copy(plain.events[1]);
    old.$gameMap.setup(2);
    assert.ok(battle.start({ mode: 'tactical' }) > 0);
    battle.end(old.ReactorFight.ESCAPE, true);
    old.run(200, () => !battle.isActive());
    assert.equal(old.playing, 'Town', 'never the battle music as "the map\'s"');
});
