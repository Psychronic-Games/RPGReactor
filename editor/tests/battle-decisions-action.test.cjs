'use strict';
// The battles audit of 2026-12-03, the Action and First Person decisions (docs/AUDIT-2026-12-03-BATTLES.md):
// 3 (confusion and Auto Battle), 6 (a Support member mends and raises; idle members keep up with the leader),
// 7 (the player's attack obeys seals and costs), 8 (the pad's hotbar, look speed and inversion), 9 (a dodge
// pressed in the middle of a step), and cooldowns kept by actor when the lead passes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fightWorld, event, page } = require('./helpers/fight-world.cjs');

const unit = (id, x, y, text, extra = {}) => event(id, x, y, Object.assign({ note: `<unit: ${text}>` }, extra));
const facing = direction => ({ pages: [page({ image: { tileId: 0, characterName: '', characterIndex: 0, direction, pattern: 1 } })] });
const foe = (w, eventId) => w.$gameFight.unitOfEvent(eventId);
const unitOf = (w, actorId) => w.$gameFight._units.find(u => u.actorId === actorId);

/** A world whose skills include one that mends (3), one that raises (4) and a costly blow (5); the enemies take many blows. */
function world(options = {}) {
    const w = fightWorld(Object.assign({ action: true }, options));
    const base = w.$dataSkills[1];
    w.$dataSkills[3] = Object.assign({}, base, { id: 3, name: 'Heal', scope: 7, occasion: 0, mpCost: 4, hitType: 0, stypeId: 1, animationId: 0,
        damage: { critical: false, elementId: 0, formula: '100', type: 3, variance: 0 } });
    w.$dataSkills[4] = Object.assign({}, base, { id: 4, name: 'Raise', scope: 9, occasion: 0, mpCost: 6, hitType: 0, stypeId: 1, animationId: 0,
        effects: [{ code: 22, dataId: 1, value1: 1, value2: 0 }], damage: { critical: false, elementId: 0, formula: '50', type: 3, variance: 0 } });
    w.$dataSkills[5] = Object.assign({}, base, { id: 5, name: 'Heavy Blow', mpCost: 5, stypeId: 1, animationId: 0 });
    // Confusion, by what it makes its bearer attack: an enemy (1), anyone (2), an ally (3).
    for (const level of [1, 2, 3]) w.$dataStates[10 + level] = Object.assign({}, w.$dataStates[1], { id: 10 + level, name: 'Confused ' + level, restriction: level, priority: 50, motion: 0 });
    w.$dataEnemies[1].params[0] = 5000;
    w.$dataEnemies[2].params[0] = 5000;
    return w;
}
function begin(w, options = {}) {
    assert.ok(w.$gameFight.start(Object.assign({ mode: 'action', canLose: true }, options)) > 0);
    w.run(3);
    return w.$gameFight;
}
/** Puts a unit's body on a cell (the party begins a battle spread about the leader). */
const place = (w, u, x, y) => { w.Game_CharacterBase.prototype.locate.call(w.$gameFight.character(u), x, y); };
/** Holds a unit where it stands, doing nothing. */
const hold = (w, u) => { const fight = w.$gameFight, A = w.ReactorFight.Action; fight.act().ai[u.id] = Object.assign(A.aiOf(fight, fight.act(), u, fight.character(u)), { state: 'stagger', timer: 1e6 }); };
const kinds = (w, u, times) => {
    const fight = w.$gameFight, A = w.ReactorFight.Action, seen = new Set();
    for (let i = 0; i < times; i++) { const ai = {}; A.choose(fight, u, fight.battler(u), ai); seen.add(ai.kind + ':' + ai.skillId); }
    return seen;
};

test('decision 6: a member set to Support raises a fallen friend first, mends one under 70%, and fights otherwise; another member never does', () => {
    const w = world({ system: { partyMembers: [1, 2, 3] }, events: [unit(1, 12, 9, 'enemy 1', facing(8))] });
    w.$dataActors[2].rrBattle = { ai: 'support' };
    for (const id of [2, 3]) { w.$gameActors.actor(id).learnSkill(3); w.$gameActors.actor(id).learnSkill(4); }
    const fight = begin(w), A = w.ReactorFight.Action;
    const mira = unitOf(w, 2), third = unitOf(w, 3), leader = w.$gameActors.actor(1), other = w.$gameActors.actor(3);
    for (const u of fight._units) if (u !== fight.playerUnit()) hold(w, u);
    place(w, mira, 4, 2); place(w, third, 3, 3);
    assert.ok(fight.distance(fight.character(mira), w.$gamePlayer) <= 2 && fight.distance(fight.character(mira), fight.character(third)) <= 2, 'the party stands together');
    // Everyone whole: it fights.
    assert.equal(A.supportAction(fight, mira, fight.battler(mira)), null);
    assert.ok(![...kinds(w, mira, 30)].some(kind => kind.startsWith('support')), 'nothing to mend: an attack');
    // The leader under 70%: the heal.
    leader.setHp(Math.floor(leader.mhp * 0.5));
    assert.equal(A.supportAction(fight, mira, fight.battler(mira)).item().id, 3);
    assert.deepEqual([...kinds(w, mira, 5)], ['support:3']);
    // A friend down as well: the revive comes first.
    other.setHp(0); other.refresh();
    w.run(1);
    assert.equal(other.isDead(), true);
    assert.equal(A.supportAction(fight, mira, fight.battler(mira)).item().id, 4);
    // What it cannot pay for it does not pick.
    const mp = w.$gameActors.actor(2).mp;
    w.$gameActors.actor(2).setMp(5);
    assert.equal(A.supportAction(fight, mira, fight.battler(mira)).item().id, 3, 'no MP for the revive: the heal');
    w.$gameActors.actor(2).setMp(mp);
    // A member not set to Support never mends or raises, with the same skills and the same friends in need.
    assert.equal(A.supportAction(fight, third, fight.battler(third)), null);
    other.setHp(other.mhp); other.refresh();
    w.run(1);
    assert.ok(![...kinds(w, third, 60)].some(kind => kind.startsWith('support')), 'a member that is not Support only attacks');
});

test('decision 6: the Support member\'s revive and heal are carried out as an enemy\'s mending is: cost paid, the fallen stands, the hurt is mended', () => {
    const w = world({ system: { partyMembers: [1, 2, 3] }, events: [unit(1, 5, 2, 'enemy 1', facing(4))] });
    w.$dataActors[2].rrBattle = { ai: 'support' };
    w.$gameActors.actor(2).learnSkill(3); w.$gameActors.actor(2).learnSkill(4);
    const fight = begin(w), st = fight.act();
    const mira = unitOf(w, 2), third = unitOf(w, 3), actor = w.$gameActors.actor(2), other = w.$gameActors.actor(3), leader = w.$gameActors.actor(1);
    hold(w, foe(w, 1)); hold(w, third);
    place(w, mira, 4, 2); place(w, third, 3, 3);
    st.led = true;
    other.setHp(0); other.refresh();
    const mp = actor.mp;
    assert.ok(w.run(900, () => other.isAlive()) < 900, 'the fallen member is raised');
    assert.equal(actor.mp, mp - 6, 'the revive is paid for once');
    assert.equal(fight.isAlive(third), true);
    // Then the leader, hurt: mended.
    other.setHp(other.mhp);
    leader.setHp(Math.floor(leader.mhp * 0.4));
    const hp = leader.hp;
    assert.ok(w.run(900, () => leader.hp > hp) < 900, 'the hurt leader is mended');
    assert.equal(actor.mp, mp - 6 - 4);
});

test('decision 6: an idle party member far from the leader walks after it and stops near; one within six tiles stays', () => {
    const w = world({ events: [unit(1, 18, 13, 'enemy 1', facing(2))] });
    const fight = begin(w), st = fight.act();
    hold(w, foe(w, 1));
    const mira = unitOf(w, 2), body = fight.character(mira);
    const gap = () => Math.hypot(w.$gamePlayer._realX - body._realX, w.$gamePlayer._realY - body._realY);
    const walk = steps => { for (let i = 0; i < steps; i++) { w.$gamePlayer.moveStraight(6); w.run(18); } };
    place(w, mira, 0, 2);
    // Three tiles on: within six, it stays where it is.
    const at = [body.x, body.y];
    walk(3);
    w.run(60);
    assert.deepEqual([body.x, body.y], at, 'near enough: it has not moved');
    assert.equal(st.ai[mira.id].state, 'idle');
    // Twelve tiles on: it comes after the leader, and stops within about three.
    walk(9);
    assert.ok(gap() > 6, 'the leader has gone on');
    w.run(400);
    assert.ok(gap() <= 3.5, `it caught up (${gap().toFixed(2)} tiles off)`);
    assert.ok(gap() >= 1.8, 'and stands outside the room the party gives the player');
    const rested = [body.x, body.y];
    w.run(120);
    assert.deepEqual([body.x, body.y], rested, 'it stands still once near');
    assert.equal(st.ai[mira.id].state, 'idle', 'it has not gone for the enemy: the leader has not opened the fight');
    assert.equal(st.led, undefined);
    // One that is down does not follow.
    w.$gameActors.actor(2).setHp(0); w.$gameActors.actor(2).refresh();
    w.run(2);
    walk(8);
    w.run(200);
    assert.deepEqual([body.x, body.y], rested, 'a fallen member lies where it fell');
});

test('decision 7: a sealed attack is refused with the buzzer; an attack skill with a cost is refused without it and paid once a swing', () => {
    const w = world({ events: [unit(1, 3, 2, 'enemy 1', facing(4))] });
    w.$gameParty.removeActor(2);
    let buzzes = 0;
    w.SoundManager.playBuzzer = () => { buzzes++; };
    const fight = begin(w), st = fight.act(), actor = w.$gameActors.actor(1), enemy = fight.battler(foe(w, 1));
    hold(w, foe(w, 1));
    w.$gamePlayer.setDirection(6);
    w.run(2);
    // The plain attack: free, as it was.
    const mp = actor.mp;
    assert.equal(fight.actionAttack(), true);
    w.run(60);
    assert.equal(actor.mp, mp);
    assert.ok(enemy.hp < enemy.mhp);
    assert.equal(buzzes, 0);
    // Sealed (Seal Skill: Attack): refused, heard, nothing swung, the fight not opened by it.
    st.led = undefined;
    w.$dataActors[1].traits.push({ code: 44, dataId: 1, value: 1 });
    const hp = enemy.hp;
    assert.equal(fight.actionAttack(), false);
    assert.equal(buzzes, 1);
    assert.equal(st.player.swing, null);
    assert.equal(st.led, undefined, 'a refused attack does not open the fight');
    w.run(40);
    assert.equal(enemy.hp, hp);
    w.$dataActors[1].traits.pop();
    // An Attack Skill trait naming a skill that costs 5 MP: each swing pays it once.
    w.$dataActors[1].traits.push({ code: 35, dataId: 5, value: 1 });
    assert.equal(actor.attackSkillId(), 5);
    assert.equal(fight.actionAttack(), true);
    assert.equal(actor.mp, mp - 5, 'paid as the swing starts');
    w.run(60);
    assert.equal(actor.mp, mp - 5, 'and not again when it lands');
    assert.ok(enemy.hp < hp);
    // A chain's next step is a swing of its own: paid again; with the MP gone it is not taken.
    actor.setMp(7);
    assert.equal(fight.actionAttack(), true);
    assert.equal(actor.mp, 2);
    assert.equal(fight.actionAttack(), true, 'the next step is asked for while the first is in hand');
    const before = buzzes;
    w.run(60);
    assert.equal(actor.mp, 2, 'nothing more was paid');
    assert.equal(st.player.swing, null, 'the step it could not pay for was not swung');
    assert.equal(buzzes, before + 1);
    assert.equal(fight.actionAttack(), false);
    assert.equal(buzzes, before + 2);
});

test('decision 7: a shot pays its attack skill\'s cost once a trigger pull, not once a pellet', () => {
    const w = world({ events: [unit(1, 5, 2, 'enemy 1', facing(4))] });
    w.$gameParty.removeActor(2);
    w.$dataSystem.weaponTypes = ['', 'Shotgun'];
    w.$dataWeapons.push({ id: 1, name: 'Scattergun', wtypeId: 1, etypeId: 1, params: [0, 0, 0, 0, 0, 0, 0, 0], traits: [], note: '<spread: 0>', iconIndex: 0, animationId: 0, price: 0, description: '' });
    w.$dataClasses[1].traits.push({ code: 51, dataId: 1, value: 1 });
    w.$dataActors[1].traits.push({ code: 35, dataId: 5, value: 1 });
    const actor = w.$gameActors.actor(1);
    actor.forceChangeEquip(0, w.$dataWeapons[1]);
    const fight = begin(w), A = w.ReactorFight.Action, enemy = fight.battler(foe(w, 1));
    hold(w, foe(w, 1));
    w.$gamePlayer.setDirection(6);
    w.run(2);
    assert.equal(A.profile(actor).pellets, 6);
    const mp = actor.mp;
    assert.equal(fight.actionAttack(), true);
    assert.equal(actor.mp, mp - 5, 'six pellets, one cost');
    assert.ok(enemy.hp < enemy.mhp);
    actor.setMp(0);
    w.run(60);
    const hp = enemy.hp;
    assert.equal(fight.actionAttack(), false, 'no MP: no shot');
    assert.equal(enemy.hp, hp);
});

test('decision 9: a dodge pressed in the middle of a step hops from the cell the step ends on, the way held at the press; the safe frames start with the hop', () => {
    const w = world({ events: [unit(1, 15, 12, 'enemy 1', facing(2))] });
    w.$gameParty.removeActor(2);
    const fight = begin(w), st = fight.act(), p = st.player, A = w.ReactorFight.Action;
    hold(w, foe(w, 1));
    const dodges = [];
    w.ReactorEvents.on('fightDodge', payload => dodges.push(payload.unitId));
    w.$gamePlayer.moveStraight(2);
    w.run(4);
    assert.equal(w.$gamePlayer.isMoving(), true);
    // Down is held as the dodge is pressed.
    w.Input.dir4 = 2;
    assert.equal(fight.actionDodge(), true);
    assert.equal(p.hop, 2, 'remembered, with the way held');
    assert.equal(p.safe, 0, 'not safe yet');
    assert.equal(p.rest, 0);
    assert.equal(dodges.length, 0);
    assert.equal(fight.actionDodge(), false, 'not asked for twice');
    assert.equal(w.$gamePlayer.canMove(), false, 'no other step is begun meanwhile');
    // Another way is held by the time the step ends: the hop goes the way held at the press.
    w.Input.dir4 = 6;
    assert.ok(w.run(40, () => !p.hop) < 40, 'the step ends and the hop is taken');
    assert.equal(p.safe > A.DODGE_SAFE - 3, true, 'the safe frames began with the hop');
    assert.equal(p.rest > 0, true);
    assert.equal(dodges.length, 1);
    w.Input.dir4 = 0;
    w.run(40);
    assert.deepEqual([w.$gamePlayer.x, w.$gamePlayer.y], [2, 5], 'from (2, 3), where the step ended, two cells down');
    assert.equal(w.$gamePlayer.canMove(), true);
    // Standing still it is as it was: at once.
    w.run(A.DODGE_REST);
    assert.equal(fight.actionDodge(), true);
    assert.equal(p.hop || 0, 0);
    assert.equal(p.safe, A.DODGE_SAFE);
});

test('decision 3: a confused unit uses only its attack and goes for the side its state names', () => {
    const w = world({ events: [unit(1, 10, 8, 'enemy 1', facing(2)), unit(2, 12, 8, 'enemy 2', facing(2))] });
    // The first enemy's pattern is a skill; confused, it only attacks.
    w.$dataSkills[5].mpCost = 0;
    w.$dataEnemies[1].actions = [{ skillId: 5, rating: 5, conditionType: 0, conditionParam1: 0, conditionParam2: 0 }];
    const fight = begin(w), st = fight.act(), A = w.ReactorFight.Action, F = w.ReactorFight;
    const one = foe(w, 1), two = foe(w, 2), first = fight.battler(one), second = fight.battler(two);
    hold(w, two);
    for (const u of fight._units) if (u.party && u !== fight.playerUnit()) hold(w, u);
    assert.equal(A.foesOf(one, first), F.oppose('enemy'));
    assert.deepEqual([...kinds(w, one, 5)].map(kind => kind.split(':')[1]), ['5'], 'its own pattern while it is itself');
    // Attack an ally: its own side, never itself.
    first.addState(13);
    assert.equal(first.confusionLevel(), 3);
    assert.equal(A.foesOf(one, first), 'enemy');
    assert.deepEqual([...kinds(w, one, 5)].map(kind => kind.split(':')[1]), ['1'], 'confused: the plain attack only');
    assert.equal(A.nearest(fight, one, fight.character(one), A.foesOf(one, first), 30), two);
    st.ai[one.id] = Object.assign(A.aiOf(fight, st, one, fight.character(one)), { alert: true });
    const party = fight._units.filter(u => u.party).map(u => fight.battler(u));
    assert.ok(w.run(900, () => second.hp < second.mhp) < 900, 'it strikes the enemy beside it');
    assert.ok(party.every(battler => battler.hp === battler.mhp), 'and nobody of the party');
    assert.equal(first.hp, first.mhp, 'nor itself');
    // Attack anyone: whoever is nearest, of either side.
    first.removeState(13); first.addState(12);
    assert.equal(first.confusionLevel(), 2);
    for (const team of ['ally', 'enemy']) assert.equal(F.isSide(team, A.foesOf(one, first)), true);
    assert.equal(A.nearest(fight, one, fight.character(one), A.foesOf(one, first), 30), two, 'the nearest is its own kind');
    // Attack an enemy: its foes, as ever, with the attack only.
    first.removeState(12); first.addState(11);
    assert.equal(A.foesOf(one, first), F.oppose('enemy'));
    assert.deepEqual([...kinds(w, one, 5)].map(kind => kind.split(':')[1]), ['1']);
    const target = A.nearest(fight, one, fight.character(one), A.foesOf(one, first), 30);
    assert.equal(target.team, 'ally');
});

test('decision 3: a confused party member turns on its own side', () => {
    const w = world({ events: [unit(1, 18, 13, 'enemy 1', facing(2))] });
    const fight = begin(w), st = fight.act();
    hold(w, foe(w, 1));
    st.led = true;
    const leader = w.$gameActors.actor(1), mira = w.$gameActors.actor(2), enemy = fight.battler(foe(w, 1));
    mira.addState(13);
    assert.ok(w.run(900, () => leader.hp < leader.mhp) < 900, 'the confused member strikes the leader');
    assert.equal(enemy.hp, enemy.mhp);
});

test('decision 3: a confused or Auto Battle leader is played by the battle until the state ends', () => {
    const w = world({ events: [unit(1, 4, 2, 'enemy 1', facing(4))] });
    w.$gameParty.removeActor(2);
    const fight = begin(w), st = fight.act(), p = st.player, actor = w.$gameActors.actor(1), enemy = fight.battler(foe(w, 1));
    hold(w, foe(w, 1));
    w.run(2);
    assert.equal(!!p.driven, false);
    assert.equal(w.$gamePlayer.canMove(), true);
    // Auto Battle (a trait): the leader fights by itself.
    w.$dataActors[1].traits.push({ code: 62, dataId: 0, value: 1 });
    assert.equal(actor.isAutoBattle(), true);
    w.run(2);
    assert.equal(p.driven, true);
    assert.equal(w.$gamePlayer.canMove(), false, 'the player does not walk it');
    assert.equal(fight.actionAttack(), false, 'nor swing for it');
    assert.equal(fight.actionDodge(), false);
    assert.equal(fight.actionUse(1), false);
    assert.ok(w.run(900, () => enemy.hp < enemy.mhp) < 900, 'it goes for the enemy and strikes it');
    assert.equal(st.led, true);
    // The trait gone: the player has it back.
    w.$dataActors[1].traits.pop();
    w.run(60, () => !p.driven && w.$gamePlayer.canMove());
    assert.equal(p.driven, false);
    assert.equal(w.$gamePlayer.canMove(), true);
    w.run(40);
    assert.equal(fight.actionAttack(), true, 'and swings again');
});

test('decision 3: a leader confused to attack allies strikes its own party, and is the player\'s again when it wears off', () => {
    const w = world({ events: [unit(1, 18, 13, 'enemy 1', facing(2))] });
    const fight = begin(w), st = fight.act(), p = st.player;
    hold(w, foe(w, 1));
    for (const u of fight._units) if (u.party && u !== fight.playerUnit()) hold(w, u);
    const leader = w.$gameActors.actor(1), mira = w.$gameActors.actor(2), enemy = fight.battler(foe(w, 1));
    leader.addState(13);
    w.run(2);
    assert.equal(p.driven, true);
    assert.ok(w.run(900, () => mira.hp < mira.mhp) < 900, 'the confused leader strikes its own member');
    assert.equal(enemy.hp, enemy.mhp);
    leader.removeState(13);
    w.run(60, () => !p.driven && w.$gamePlayer.canMove());
    assert.equal(p.driven, false);
    assert.equal(w.$gamePlayer.canMove(), true);
});

test('decision 8: the pad has hotbar rows on the Controls page, two slots by default, and the game takes a project\'s own', () => {
    global.window = global.window || {};
    const Editor = require('../src/database/DatabaseControlsEditor.js');
    const rows = Editor.BATTLE_PAD_ACTIONS.map(([name]) => name);
    for (let slot = 1; slot <= 8; slot++) {
        assert.ok(rows.includes('hotbar' + slot), `the pad has a row for slot ${slot}`);
        assert.ok(Editor.BATTLE_ACTIONS.some(([name]) => name === 'hotbar' + slot), `and the keyboard for slot ${slot}`);
        assert.equal(Editor.DEFAULT_ACTION_KEYS[48 + slot], 'hotbar' + slot, 'the number keys');
    }
    assert.equal(Editor.BATTLE_PAD_ACTIONS.find(([name]) => name === 'hotbar3')[1], 'Hotbar {n}', 'worded as the keyboard\'s rows are');
    // The game's defaults and the page's are the same, and leave the D-pad (the left stick's four buttons) alone.
    const file = path.join(__dirname, '..', '..', 'runtime', 'reactor_controls.js');
    const ctx = { Input: { keyMapper: {}, gamepadMapper: { 0: 'ok', 8: 'own', 12: 'up', 13: 'down', 14: 'left', 15: 'right' } }, $dataSystem: {} };
    vm.createContext(ctx);
    vm.runInContext('window = globalThis;', ctx);
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: 'reactor_controls.js' });
    const C = ctx.ReactorControls;
    assert.deepEqual({ ...C.DEFAULT_ACTION_BUTTONS }, { ...Editor.DEFAULT_ACTION_BUTTONS });
    assert.deepEqual({ ...C.DEFAULT_ACTION_KEYS }, { ...Editor.DEFAULT_ACTION_KEYS });
    for (const button of [0, 2, 12, 13, 14, 15]) assert.equal(C.DEFAULT_ACTION_BUTTONS[button], undefined, `button ${button} keeps what it does`);
    assert.equal(C.DEFAULT_ACTION_BUTTONS[8], 'hotbar1');
    assert.equal(C.DEFAULT_ACTION_BUTTONS[10], undefined, 'L3 is left unbound');
    C.setAction(true);
    assert.equal(ctx.Input.gamepadMapper[8], 'hotbar1');
    assert.notEqual(ctx.Input.gamepadMapper[10], 'hotbar2');
    assert.equal(ctx.Input.gamepadMapper[12], 'up', 'the stick still walks');
    C.setAction(false);
    assert.deepEqual({ ...ctx.Input.gamepadMapper }, { 0: 'ok', 8: 'own', 12: 'up', 13: 'down', 14: 'left', 15: 'right' });
    // A project's own: any slot on any button.
    ctx.$dataSystem.reactorControls = { actionButtons: { 7: 'attack', 2: 'hotbar5', 10: 'hotbar8' } };
    C.setAction(true);
    assert.equal(ctx.Input.gamepadMapper[2], 'hotbar5');
    assert.equal(ctx.Input.gamepadMapper[10], 'hotbar8');
    C.setAction(false);
    // And the battle reads a slot by that name, whichever device gave it.
    const w = world({ events: [unit(1, 12, 9, 'enemy 1', facing(2))] });
    begin(w);
    const In = w.ReactorFight.Action.Input;
    In.reset(); In.held.fill(false);
    w.Input.isPressed = name => name === 'hotbar5';
    assert.equal(In.slot(5), true);
    assert.equal(In.slot(4), false);
});

test('decision 8: look speed and inverted look are fields of the Controls page, written only when they are not the game\'s own', () => {
    global.window = global.window || {};
    const Editor = require('../src/database/DatabaseControlsEditor.js');
    const system = {};
    const editor = new Editor({ data: { system }, getSystem: () => system }, null, null, null);
    editor.render = () => {};
    let c = editor.controls();
    assert.deepEqual([c.lookSensitivity, c.lookInvert], [1, false]);
    editor.saveControls(c);
    assert.equal(system.reactorControls, undefined, 'the stock look writes nothing');
    c.lookSensitivity = 2.5;
    editor.saveControls(c);
    assert.deepEqual(system.reactorControls, { lookSensitivity: 2.5 });
    c = editor.controls();
    c.lookInvert = true;
    editor.saveControls(c);
    assert.deepEqual(system.reactorControls, { lookSensitivity: 2.5, lookInvert: true });
    c = editor.controls();
    c.lookSensitivity = 1; c.lookInvert = false;
    editor.saveControls(c);
    assert.equal(system.reactorControls, undefined, 'back at the defaults: nothing is kept');
    // The game's own range (0.1 to 5), and a hand-written key beside them is kept.
    assert.deepEqual([Editor.lookSpeedOf(9), Editor.lookSpeedOf(0), Editor.lookSpeedOf(''), Editor.lookSpeedOf('fast'), Editor.lookSpeedOf('0.75')], [5, 0.1, 1, 1, 0.75]);
    system.reactorControls = { lookSensitivity: 3, custom: 'kept' };
    c = editor.controls();
    assert.equal(c.lookSensitivity, 3);
    c.lookInvert = true;
    editor.saveControls(c);
    assert.deepEqual(system.reactorControls, { custom: 'kept', lookSensitivity: 3, lookInvert: true });
    for (const key of ['lookSensitivity', 'lookInvert']) assert.ok(Editor.MANAGED.includes(key) && Editor.LOOK.includes(key));
    // The page has the two fields, in the game's range, and the reset of keys and buttons leaves them.
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'DatabaseControlsEditor.js'), 'utf8');
    assert.match(source, /class="database-field-value rr-controls-look-speed" min="\$\{DatabaseControlsEditor\.LOOK_SPEED\.min\}" max="\$\{DatabaseControlsEditor\.LOOK_SPEED\.max\}"/);
    assert.match(source, /class="rr-controls-look-invert"/);
    assert.match(source, /!DatabaseControlsEditor\.MANAGED\.includes\(key\) \|\| DatabaseControlsEditor\.LOOK\.includes\(key\)\) kept\[key\] = value;/);
    assert.deepEqual([Editor.LOOK_SPEED.min, Editor.LOOK_SPEED.max], [0.1, 5]);
    // The game reads those two names, within that range.
    const game = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_3d.js'), 'utf8');
    assert.match(game, /Math\.max\(0\.1, Math\.min\(5, Number\(lookSetting\("sensitivity", 1\)\) \|\| 1\)\)/);
    assert.match(game, /const name = key === "sensitivity" \? "lookSensitivity" : "lookInvert";/);
});

test('cooldowns and magazines are the actor\'s: the one who takes the lead has its own, and the first has its own back, less the time gone by', () => {
    const w = world({ events: [unit(1, 4, 2, 'enemy 1', facing(4))] });
    for (const id of [1, 2]) w.$gameActors.actor(id).learnSkill(5);
    const fight = begin(w), st = fight.act(), p = st.player, A = w.ReactorFight.Action;
    hold(w, foe(w, 1));
    for (const u of fight._units) if (u.party && u !== fight.playerUnit()) hold(w, u);
    w.$gamePlayer.setDirection(6);
    w.run(2);
    assert.equal(p.actorId, 1);
    assert.equal(fight.actionUse(1), true);
    w.run(40);
    const left = p.hot.s5;
    assert.ok(left > 0, 'the leader\'s skill rests');
    p.mags[7] = 3;
    // The leader falls: the next member leads, with nothing resting and its own magazines.
    const ren = w.$gameActors.actor(1), mira = w.$gameActors.actor(2);
    ren.setHp(0); ren.refresh();
    w.run(2);
    assert.equal(w.$gameParty.leader(), mira);
    assert.equal(p.actorId, 2);
    assert.deepEqual({ ...p.hot }, {}, 'the new leader\'s skill is not on the fallen one\'s cooldown');
    assert.deepEqual({ ...p.mags }, {});
    assert.equal(fight.actionHud().hotbar[0].cooldown, 0);
    assert.ok(p.kept[1].hot.s5 <= left && p.kept[1].hot.s5 >= left - 2, 'the fallen one keeps its own');
    const keptLeft = p.kept[1].hot.s5;
    p.mags[9] = 1;
    // What is kept is plain data: it goes through a save as it is.
    assert.deepEqual(JSON.parse(JSON.stringify(p.kept)), JSON.parse(JSON.stringify({ 1: { hot: { s5: keptLeft }, hotTotal: { s5: p.kept[1].hotTotal.s5 }, mags: { 7: 3 }, at: p.kept[1].at } })));
    // The first leads again (Formation): its cooldown is as it left it, less the frames since.
    ren.setHp(ren.mhp); ren.refresh();
    w.run(20);
    w.$gameParty.swapOrder(0, 1);
    w.run(1);
    assert.equal(w.$gameParty.leader(), ren);
    assert.equal(p.actorId, 1);
    assert.ok(p.hot.s5 > 0 && p.hot.s5 < left && p.hot.s5 >= left - 30, `its own cooldown, run on (${p.hot.s5} of ${left})`);
    assert.deepEqual({ ...p.mags }, { 7: 3 });
    assert.deepEqual({ ...p.kept[2].mags }, { 9: 1 });
    assert.equal(p.kept[1], undefined);
    // A battle saved before this had no owner noted: what is there stays the leader's.
    delete p.actorId; delete p.kept;
    p.hot = { s5: 50 };
    A.ownHot(st, ren);
    assert.equal(p.actorId, 1);
    assert.equal(p.hot.s5, 50);
});

test('the dead names are gone and nothing reads them', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_fight_action.js'), 'utf8');
    assert.doesNotMatch(source, /A\.FALL_REST|A\.fallPitch|auto: false/);
    const w = world();
    assert.equal(w.ReactorFight.Action.FALL_REST, undefined);
    assert.equal(typeof w.ReactorFight.FALL_REST, 'number', 'the battle\'s own stands');
});
