'use strict';
// The effects a battle can play load while its scene opens (EffectManager.preloadBattle), from the battle
// as it stands: what the map's guess (preloadMap) leaves out. And an HDR effect brings the companion and
// the fallback twin its sidecar names (preloadHdrExtras), which the overlay otherwise loaded mid-cast.
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

const managers = runtimeSource('reactor_managers.js'), scenes = runtimeSource('reactor_scenes.js');
const between = (source, from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, 'found ' + from);
    return source.slice(start, end);
};

const animation = (id, effectName) => ({ id, name: 'A' + id, effectName });
const skill = (id, animationId) => ({ id, animationId });

/** EffectManager on an Effekseer stand-in whose loads finish when the test says, with a party, a troop and a clock. */
function effects({ party = [], items = [], troop = null, enemies = [], hdr = null } = {}) {
    const loads = [], timers = [];
    let now = 1000;
    const $dataAnimations = [null];
    for (let id = 1; id <= 40; id++) $dataAnimations.push(animation(id, 'fx' + id));
    $dataAnimations[30] = animation(30, '');
    const $dataSkills = [null, skill(1, -1), skill(2, 2)];
    for (let id = 3; id <= 40; id++) $dataSkills.push(skill(id, id));
    const context = {
        console, $dataAnimations, $dataSkills,
        Graphics: { effekseer: { loadEffect(url, scale, onLoad, onError) { const effect = { url, isLoaded: false, onLoad, onError }; loads.push(effect); return effect; }, releaseEffect() {} } },
        Utils: { encodeURI: str => encodeURIComponent(str).replace(/%2F/g, '/') },
        setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
        performance: { now: () => now },
        $gameParty: { battleMembers: () => party, leader: () => party[0] || null, items: () => items },
        $gameTroop: { members: () => enemies, troop: () => troop },
        ReactorHdrOverlay: hdr || undefined
    };
    vm.createContext(context);
    vm.runInContext(between(managers, 'function EffectManager()', '//-----------------------------------------------------------------------------\n// AudioManager'), context);
    const E = vm.runInContext('EffectManager', context);
    const finish = () => { for (const effect of loads) if (!effect.isLoaded) { effect.isLoaded = true; effect.onLoad(); } };
    return { E, loads, timers, context, finish, tick: ms => { now += ms; }, urls: () => loads.map(effect => effect.url) };
}

const actor = (skills, { attack1 = 21, attack2 = 22 } = {}) => ({
    attackSkillId: () => 1, guardSkillId: () => 2,
    attackAnimationId1: () => attack1, attackAnimationId2: () => attack2,
    skills: () => skills.map(id => skill(id, id))
});
const enemy = (actions, { attackSkill = 1, weapon = 0 } = {}) => ({
    enemy: () => ({ actions: actions.map(skillId => ({ skillId })) }),
    attackSkillId: () => attackSkill, rrWeaponAnimationId: () => weapon
});
const command = (code, parameters) => ({ code, indent: 0, parameters });

test('the animations a battle can show: every member\'s attack, guard and skill, battle items, the troop\'s actions and battle events', () => {
    // Fifteen skills: past the twelve preloadMap reads.
    const skills = Array.from({ length: 15 }, (_, i) => i + 3);
    const items = [{ occasion: 0, animationId: 25 }, { occasion: 1, animationId: 26 }, { occasion: 2, animationId: 27 }, { occasion: 3, animationId: 28 }, null];
    const troop = { pages: [{ list: [command(337, [0, 33, false]), command(212, [-1, 34, false]), command(212, [-1, 0, false]), command(0, [])] }, null] };
    const { E } = effects({
        party: [actor(skills), null], items, troop,
        enemies: [enemy([35, 1], { weapon: 36 }), enemy([37], { attackSkill: 38 }), null]
    });
    const ids = Array.from(E.battleAnimationIds()).sort((a, b) => a - b);
    // 2 guard; 3-17 skills; 21, 22 the actor's weapons (the attack skill plays -1); 25, 26 items usable in battle;
    // 33, 34 the troop's commands; 35, 37 enemy actions; 36 an enemy's weapon (its -1 attack); 38 an attack skill.
    assert.deepEqual(ids, [2, ...skills, 21, 22, 25, 26, 33, 34, 35, 36, 37, 38]);
    assert.ok(!ids.includes(27) && !ids.includes(28), 'an item usable only from the menu, or never, is not read');
    // No party, no troop: nothing, and no error.
    const bare = effects({ party: [], enemies: [] });
    assert.deepEqual(Array.from(bare.E.battleAnimationIds()), []);
});

test('each file loads once, what the map loaded is not loaded again, and the battle waits for them', () => {
    const { E, loads, urls, finish } = effects({ party: [actor([3, 4, 30], { attack1: 4, attack2: 0 })], enemies: [enemy([5])] });
    E.preload('fx3');
    assert.equal(E.preloadBattle(), 3, 'fx4 the attack and a skill, fx2 guard, fx5 the enemy; fx3 loaded with the map, 30 has no file');
    assert.deepEqual(urls(), ['effects/fx3.efkefc', 'effects/fx4.efkefc', 'effects/fx2.efkefc', 'effects/fx5.efkefc']);
    assert.equal(E.isReady(), false, 'the battle waits');
    finish();
    assert.equal(E.isReady(), true);
    assert.equal(E.preloadBattle(), 0, 'loaded already');
    assert.equal(loads.length, 4);
    // Turned off, or no Effekseer: nothing ahead.
    const off = effects({ party: [actor([3])] });
    off.E.preloadWithBattle = false;
    assert.equal(off.E.preloadBattle(), 0);
    assert.equal(off.loads.length, 0);
    const none = effects({ party: [actor([3])] });
    none.context.Graphics.effekseer = null;
    assert.equal(none.E.preloadBattle(), 0);
});

/** A stand-in for ReactorHdrOverlay.request: sidecars by effect name, read at once or when the test says. */
function overlay(sidecars, { async = false } = {}) {
    const asked = [], pending = [];
    const cache = new Map();
    return {
        asked, pending,
        request(name) {
            if (cache.has(name)) return cache.get(name);
            asked.push(name);
            const entry = { ready: false, sidecar: null, error: null };
            cache.set(name, entry);
            const read = () => { entry.sidecar = sidecars[name] || null; entry.ready = true; };
            if (async) {
                let resolve;
                entry.promise = new Promise(r => { resolve = r; });
                pending.push(() => { read(); resolve(); });
            } else { read(); entry.promise = Promise.resolve(); }
            return entry;
        }
    };
}

test('an HDR effect brings its companion and its fallback twin, resolved as the overlay resolves them', () => {
    const hdr = overlay({ 'Folder/Ruin-hdr': { companion: 'Ruin-body', fallback: 'Other/Ruin-twin' } });
    const { E, urls } = effects({ hdr });
    assert.equal(E.preload('Folder/Ruin-hdr'), true);
    assert.deepEqual(urls(), ['effects/Folder/Ruin-hdr.efkefc', 'effects/Folder/Ruin-body.efkefc', 'effects/Other/Ruin-twin.efkefc']);
    assert.deepEqual(hdr.asked, ['Folder/Ruin-hdr', 'Folder/Ruin-body', 'Other/Ruin-twin'], 'each sidecar read once, through the overlay\'s cache');
    // Asked again: nothing more is read or loaded.
    assert.equal(E.preload('Folder/Ruin-hdr'), false);
    assert.equal(urls().length, 3);
    assert.equal(hdr.asked.length, 3);
});

test('an effect loaded already still has its extras followed, once a map; a twin naming its own effect ends there', () => {
    const hdr = overlay({ 'A-hdr': { companion: 'A-body', fallback: 'B' }, B: { companion: 'A-hdr', fallback: 'B' } });
    const { E, urls, context } = effects({ hdr });
    context.ReactorHdrOverlay = undefined;
    E.preload('A-hdr');
    assert.deepEqual(urls(), ['effects/A-hdr.efkefc'], 'no overlay: the effect alone');
    context.ReactorHdrOverlay = hdr;
    assert.equal(E.preload('A-hdr'), false, 'the file is in already');
    assert.deepEqual(urls(), ['effects/A-hdr.efkefc', 'effects/A-body.efkefc', 'effects/B.efkefc'], 'its extras are not');
    assert.deepEqual(hdr.asked, ['A-hdr', 'A-body', 'B'], 'a cycle between sidecars stops at what was followed');
    // A new map follows them again.
    E.clear();
    E.preload('A-hdr');
    assert.equal(urls().length, 6);
});

test('the scene waits while a sidecar is read, up to PRELOAD_WAIT_MS, then for the extras it names', async () => {
    const hdr = overlay({ 'Big-hdr': { companion: 'Big-body', fallback: 'Big-twin' } }, { async: true });
    const { E, urls, finish } = effects({ hdr });
    E.preload('Big-hdr');
    finish();
    assert.equal(E.isReady(), false, 'the effect is in, its sidecar is not read yet');
    hdr.pending.shift()();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(urls().slice(1), ['effects/Big-body.efkefc', 'effects/Big-twin.efkefc']);
    assert.equal(E.isReady(), false, 'and now waits for the two it named');
    // The extras' own sidecars are read too; nothing is named there.
    for (const read of hdr.pending.splice(0)) read();
    await new Promise(resolve => setImmediate(resolve));
    finish();
    assert.equal(E.isReady(), true);
    // A read that never ends holds the scene only until the wait is over.
    const stuck = effects({ hdr: overlay({}, { async: true }) });
    stuck.E.preload('Slow-hdr');
    stuck.finish();
    assert.equal(stuck.E.isReady(), false);
    stuck.tick(stuck.E.PRELOAD_WAIT_MS);
    assert.equal(stuck.E.isReady(), true);
});

test('the battle scene asks once its display is made, outside a 3D battle room, and a failure leaves the battle as it was', () => {
    const create = between(scenes, 'Scene_Battle.prototype.create = function', 'Scene_Battle.prototype.start = function');
    assert.ok(create.indexOf('this.createDisplayObjects()') < create.indexOf('EffectManager.preloadBattle()'), 'after the display is made');
    assert.match(create, /if \(!this\._reactorUsesBattleRoom\) \{\s*try \{ EffectManager\.preloadBattle\(\); \} catch/);
    assert.match(between(scenes, 'Scene_Base.prototype.isReady = function', 'Scene_Base.prototype.start'), /EffectManager\.isReady\(\)/, 'the scene waits for the effects');
});
