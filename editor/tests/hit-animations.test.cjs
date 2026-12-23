/**
 * Hit Animations: the game's side run on the shipped objects (fightWorld) with a stand-in battle log, and the
 * editor's model and reference discovery. Off by default, so a project that never turns it on plays as before.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const { fightWorld } = require('./helpers/fight-world.cjs');
const Features = require('../src/ReactorFeatures.js');
const RRHitAnimations = require('../src/database/HitAnimationsSection.js');
const DatabaseReferenceFinder = require('../src/database/DatabaseReferenceFinder.js');

const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const featuresSource = read('runtime/reactor_features.js');
const HIT = 11, CRITICAL = 12, DRAIN = 13, ABSORB = 14, BARRIER = 15, SWING = 16;

/** A battle of one enemy against the party's leader; `played` lists what was asked for, as [kind, id, targets]. */
function world({ on = true, barrier = false } = {}) {
    const w = fightWorld({ prepare: ctx => vm.runInContext(featuresSource, ctx) });
    w.$dataSystem.rrFeatures = on ? { hitAnimations: true } : {};
    w.$dataAnimations = Array.from({ length: 30 }, (_, id) => (id ? { id, name: `A${id}` } : null));
    const played = w.played = [];
    w.$gameTemp.requestAnimation = (targets, id) => played.push(['hit', id, targets.length]);
    vm.runInContext(`
        if (typeof Scene_Battle === "undefined") globalThis.Scene_Battle = function() {};
        SceneManager._scene = Object.create(Scene_Battle.prototype);
        globalThis.Window_BattleLog = function() {};
        Window_BattleLog.prototype.showAttackAnimation = function(subject, targets) { played.push(["usual", 0, targets.length]); };
        Window_BattleLog.prototype.showNormalAnimation = function(targets, id) { played.push(["swing", id, targets.length]); };
        Window_BattleLog.prototype.endAction = function() {};
        if (${barrier}) Game_Battler.prototype.onAntiDamageNullificationBarrier = function() {};
    `, w);
    vm.runInContext(read('runtime/reactor_hit_animations.js'), w, { filename: 'reactor_hit_animations.js' });
    w.ReactorHitAnimations.install();
    w.enemy = new w.Game_Enemy(1, 0, 0);
    w.$gameTroop._enemies = [w.enemy];
    w.$gameParty._inBattle = true;
    w.hero = w.$gameParty.battleMembers()[0];
    w.log = new w.Window_BattleLog();
    return w;
}

/** `played` as plain arrays: the stand-in log pushes the game context's own. */
const shown = w => w.played.map(entry => [...entry]);

/** An action by `subject` whose damage and rolls are fixed. */
function action(w, subject, { value = 10, type = 1, hit = 1, animationId = -1, own } = {}) {
    const skill = Object.assign({}, w.$dataSkills[1], { id: 900, animationId, effects: [], damage: { type, critical: true, elementId: 0, formula: '0', variance: 0 } });
    if (own) skill.rrHitAnimations = own;
    w.$dataSkills[900] = skill;
    const a = new w.Game_Action(subject);
    a.setSkill(900);
    a.testApply = () => true;
    a.itemHit = () => hit;
    a.itemEva = () => 0;
    a.makeDamageValue = () => value;
    w.BattleManager._action = a;
    return a;
}

/** The chance of a critical, counted at the method the feature wraps. */
function criticalChance(w, chance) {
    const base = { calls: 0 };
    Object.defineProperty(w.Game_BattlerBase.prototype, 'cri', { get() { base.calls++; return chance; }, configurable: true });
    Object.defineProperty(w.Game_BattlerBase.prototype, 'cev', { get() { return 0; }, configurable: true });
    return base;
}

test('the feature is registered in both tables, off by default', () => {
    const record = Features.FEATURES.find(f => f.id === 'hitAnimations');
    assert.equal(record.default, false);
    assert.equal(record.flag, 'rrFeatures.hitAnimations');
    assert.ok(!record.pending);
    assert.match(featuresSource, /hitAnimations: \["rrFeatures\.hitAnimations", false\]/);
});

test('off: nothing plays, nothing is rolled early and the attack animation is the usual one', () => {
    const w = world({ on: false });
    w.$dataSystem.rrHitAnimations = { hit: HIT, critical: CRITICAL, attackCritical: SWING };
    const chance = criticalChance(w, 1);
    const a = action(w, w.enemy);
    w.log.showAttackAnimation(w.enemy, [w.hero]);
    assert.equal(chance.calls, 0);
    a.apply(w.hero);
    assert.deepEqual(shown(w), [['usual', 0, 1]]);
    assert.equal(chance.calls, 1, 'the hit rolls its own critical');
    assert.equal(w.ReactorHitAnimations.battleAnimationIds().length, 0);
});

test('each result plays its own animation, and a miss or a recovery none', () => {
    const w = world();
    w.$dataSystem.rrHitAnimations = { hit: HIT, critical: CRITICAL, drain: DRAIN, absorb: ABSORB, barrier: BARRIER };
    const plays = (chance, options) => {
        criticalChance(w, chance);
        w.played.length = 0;
        w.hero.recoverAll();
        action(w, w.enemy, options).apply(w.hero);
        return w.played.map(entry => entry[1]);
    };
    assert.deepEqual(plays(0), [HIT]);
    assert.deepEqual(plays(1), [CRITICAL]);
    assert.deepEqual(plays(0, { type: 5 }), [DRAIN]);
    assert.deepEqual(plays(0, { value: -10 }), [ABSORB]);
    assert.deepEqual(plays(0, { value: 0 }), [], 'an immune target');
    assert.deepEqual(plays(1, { hit: 0 }), [], 'a miss');
    assert.deepEqual(plays(0, { type: 3, value: -10 }), [], 'a recovery');
    w.$dataSystem.rrHitAnimations = { hit: HIT };
    assert.deepEqual(plays(1), [HIT], 'a critical with none of its own');
    assert.deepEqual(plays(0, { type: 5 }), [HIT], 'a drain with none of its own');
    assert.deepEqual(plays(0, { value: -10 }), [], 'an absorbed hit is not a hit');
});

test('a barrier that takes all of the damage is told from an immune target', () => {
    const w = world({ barrier: true });
    w.$dataSystem.rrHitAnimations = { hit: HIT, barrier: BARRIER };
    criticalChance(w, 0);
    const guarded = action(w, w.enemy, { value: 0 });
    guarded.makeDamageValue = target => { target.onAntiDamageNullificationBarrier(); return 0; };
    guarded.apply(w.hero);
    action(w, w.enemy, { value: 0 }).apply(w.hero);
    assert.deepEqual(w.played.map(entry => entry[1]), [BARRIER]);
});

test('the skill comes first, then the enemy, its weapon and the project; a weapon only for the normal attack', () => {
    const w = world();
    criticalChance(w, 0);
    const weapon = { id: 5, animationId: 3, traits: [], params: [0, 0, 0, 0, 0, 0, 0, 0], rrHitAnimations: { hit: 21 } };
    w.enemy.weapons = () => [weapon];
    const id = options => w.ReactorHitAnimations.outcomeAnimationId(action(w, w.enemy, options), 'hit');
    w.$dataSystem.rrHitAnimations = { hit: 23 };
    assert.equal(id({ own: { hit: 20 } }), 20);
    assert.equal(id(), 21);
    assert.equal(id({ animationId: 7 }), 23);
    w.$dataEnemies[1].rrHitAnimations = { hit: 22 };
    assert.equal(id(), 22);
    delete w.$dataEnemies[1].rrHitAnimations;
});

test('a critical attack shows its animation, and the hit goes by the same roll', () => {
    const w = world();
    w.$dataSystem.rrHitAnimations = { attackCritical: SWING, critical: CRITICAL, hit: HIT };
    const dice = vm.runInContext('Math', w), random = dice.random;
    try {
        // Rolled critical at the animation; every later roll would say no.
        criticalChance(w, 0.5);
        let a = action(w, w.enemy);
        dice.random = () => 0.1;
        w.log.showAttackAnimation(w.enemy, [w.hero]);
        dice.random = () => 0.9;
        w.log.showAttackAnimation(w.enemy, [w.hero]);
        a.apply(w.hero);
        assert.deepEqual(shown(w), [['swing', SWING, 1], ['swing', SWING, 1], ['hit', CRITICAL, 1]]);
        a.apply(w.hero);
        assert.equal(w.played.at(-1)[1], HIT, 'the next hit rolls for itself');

        // Rolled normal: the usual animation, and no critical.
        w.played.length = 0;
        a = action(w, w.enemy);
        w.log.showAttackAnimation(w.enemy, [w.hero]);
        dice.random = () => 0.1;
        a.apply(w.hero);
        assert.deepEqual(shown(w), [['usual', 0, 1], ['hit', HIT, 1]]);

        // A roll no hit took does not reach the next action.
        w.log.showAttackAnimation(w.enemy, [w.hero]);
        w.log.endAction(w.enemy);
        dice.random = () => 0.9;
        w.played.length = 0;
        a.apply(w.hero);
        assert.deepEqual(shown(w), [['hit', HIT, 1]]);
    } finally {
        dice.random = random;
    }
});

test('only the targets hit critically get the critical attack animation', () => {
    const w = world();
    w.$dataSystem.rrHitAnimations = { attackCritical: SWING };
    action(w, w.enemy);
    const targets = [w.hero, new w.Game_Enemy(1, 0, 0), new w.Game_Enemy(1, 0, 0)];
    Object.defineProperty(w.Game_BattlerBase.prototype, 'cri', { get() { return 1; }, configurable: true });
    Object.defineProperty(w.Game_BattlerBase.prototype, 'cev', { get() { return this === w.hero ? 0 : 1; }, configurable: true });
    w.log.showAttackAnimation(w.enemy, targets);
    assert.deepEqual(shown(w), [['swing', SWING, 1], ['usual', 0, 2]]);
});

test('an enemy with an attack animation of its own does not show its weapon\'s critical one', () => {
    const w = world();
    w.enemy.weapons = () => [{ id: 5, animationId: 3, rrHitAnimations: { attackCritical: SWING } }];
    const id = () => w.ReactorHitAnimations.criticalAttackId(w.enemy);
    assert.equal(id(), SWING, 'the engine\'s own enemies have no attackAnimationId1');
    w.enemy.attackAnimationId1 = () => 3;
    assert.equal(id(), SWING);
    w.enemy.attackAnimationId1 = () => 9;
    assert.equal(id(), 0);
    w.$dataEnemies[1].rrHitAnimations = { attackCritical: 17 };
    assert.equal(id(), 17);
    delete w.$dataEnemies[1].rrHitAnimations;
});

test('the game boots the file, installs it after the plugins and preloads its animations', () => {
    const main = read('runtime/reactor_main.js');
    assert.match(main, /"js\/reactor_hit_animations\.js"/);
    assert.ok(main.indexOf('ReactorHitAnimations?.install()') < main.indexOf('SceneManager.run(Scene_Boot)'));
    assert.match(read('runtime/reactor_managers.js'), /ReactorHitAnimations\.battleAnimationIds\(\)/);
    for (const file of ['build.js', 'build-worker.js', 'dist-editor-worker.js']) {
        assert.match(read(`editor/build-scripts/${file}`), /'reactor_hit_animations\.js'/, file);
    }
    const w = world();
    w.$dataSystem.rrHitAnimations = { hit: HIT };
    w.$dataEnemies[1].rrHitAnimations = { attackCritical: SWING };
    assert.deepEqual([...w.ReactorHitAnimations.battleAnimationIds()].sort(), [HIT, SWING]);
    delete w.$dataEnemies[1].rrHitAnimations;
});

// ---- the editor ----

test('a record keeps only what is set, and loses the field with the last one', () => {
    const record = { id: 1 };
    RRHitAnimations.write(record, 'hit', 4);
    RRHitAnimations.write(record, 'attackCritical', '5');
    RRHitAnimations.write(record, 'unknown', 6);
    assert.deepEqual(record.rrHitAnimations, { hit: 4, attackCritical: 5 });
    RRHitAnimations.write(record, 'hit', 0);
    assert.deepEqual(record.rrHitAnimations, { attackCritical: 5 });
    RRHitAnimations.write(record, 'attackCritical', 0);
    assert.ok(!('rrHitAnimations' in record));
    assert.deepEqual(RRHitAnimations.read({ rrHitAnimations: { hit: -1, drain: 'x', absorb: 3 } }), { absorb: 3 });
    assert.ok(!RRHitAnimations.keys('skill').includes('attackCritical'));
    assert.ok(RRHitAnimations.keys('weapon').includes('attackCritical'));
});

test('the sections are on the five pages, and hidden while the feature is off', () => {
    assert.equal(RRHitAnimations.on({ getSystem: () => ({}) }), false);
    const pages = { Skill: 'skill', Item: 'item', Weapon: 'weapon', Enemy: 'enemy', System1: 'system' };
    for (const [page, kind] of Object.entries(pages)) {
        assert.ok(read(`editor/src/database/Database${page}Editor.js`).includes(`RRHitAnimations?.createSection({ kind: '${kind}'`), page);
    }
    assert.match(read('editor/index.html'), /<script src="src\/database\/HitAnimationsSection\.js"><\/script>/);
});

test('its animations are found as references and follow a renumbering', () => {
    const system = { rrHitAnimations: { hit: 2 } };
    const weapon = { id: 3, name: 'Sword', animationId: 1, traits: [], rrHitAnimations: { critical: 2, attackCritical: 1 } };
    const finder = new DatabaseReferenceFinder({
        getSystem: () => system,
        data: { system, animations: [null, { id: 1, name: 'Slash' }, { id: 2, name: 'Spark' }], weapons: [null, weapon] }
    });
    const found = id => finder.findReferences('animations', id).map(r => `${r.type}#${r.id} ${r.where}`).sort();
    assert.deepEqual(found(2), ['system#0 Hit Animations', 'weapons#3 Hit Animations']);
    finder.remapReferences('animations', 2, 5);
    assert.equal(system.rrHitAnimations.hit, 5);
    assert.deepEqual(weapon.rrHitAnimations, { critical: 5, attackCritical: 1 });
});
