'use strict';
// Damage numbers of a battle on the map with VisuStella's Battle Core, which empties `Sprite_Damage.setup` and draws in
// `setupBattleCore` from a list of results on the battler (runtime/reactor_fight.js, `F.numberSprites`).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { runtimeRoot } = require('./helpers/runtime-source.cjs');

/** The damage-number code of reactor_fight.js with sprites that note what they draw. */
function world({ battleCore }) {
    const text = fs.readFileSync(path.join(runtimeRoot, 'reactor_fight.js'), 'utf8');
    const from = text.indexOf('    // Damage numbers over units, and spawned units\' sprites.');
    const to = text.indexOf('    // A unit event with no model of its own wears the one the Database binds to its record.');
    assert.ok(from > 0 && to > from, 'the damage-number section is where it was');
    const w = { console, Math, Number };
    vm.createContext(w);
    vm.runInContext(`
        root = globalThis; F = {}; made = [];
        Graphics = { width: 1280, height: 720, frameCount: 0 };
        Spriteset_Map = function() { this.children = []; };
        Spriteset_Map.prototype.update = function() {};
        Spriteset_Map.prototype.addChild = function(child) { this.children.push(child); };
        Spriteset_Map.prototype.removeChild = function(child) { this.children.splice(this.children.indexOf(child), 1); };
        Sprite_Character = function() {};
        Sprite_Damage = function() { this.children = []; this._duration = 90; made.push(this); };
        Sprite_Damage.prototype.draw = function(target, result) {
            const text = result.missed || result.evaded ? "Miss" : result.hpAffected ? "HP " + result.hpDamage
                : target.isAlive() && result.mpDamage ? "MP " + result.mpDamage : "";
            if (text) this.children.push(text);
        };
        Sprite_Damage.prototype.setup = function(target) { this.draw(target, target.result()); };
        Sprite_Damage.prototype.isPlaying = function() { return --this._duration > 0; };
        Sprite_Damage.prototype.destroy = function() { this.destroyed = true; };
    `, w);
    if (battleCore) vm.runInContext(`
        VisuMZ = { BattleCore: { Settings: { Damage: { PopupDuration: 128 } } } };
        Sprite_Damage.prototype.setup = function() {};
        Sprite_Damage.prototype.setupBattleCore = function(target) { this.draw(target, target._damagePopupArray.shift() || target.result()); };
    `, w);
    vm.runInContext('(function() {\n' + text.slice(from, to) + '\n})();', w, { filename: 'reactor_fight.js (damage numbers)' });
    w.F.placePopup = () => {};
    w.spriteset = new w.Spriteset_Map();
    w.unit = {};
    /** What a blow shows over the unit, from the first place up. */
    w.show = (result, waiting, lost) => {
        const all = Object.assign({ missed: false, evaded: false, hpAffected: false, hpDamage: 0, mpDamage: 0 }, result);
        const battler = { result: () => all, isAlive: () => true };
        if (waiting) battler._damagePopupArray = waiting;
        const before = w.spriteset.children.length;
        w.spriteset.rrFightPopup(w.unit, battler, lost);
        w.battler = battler;
        return Array.from(w.spriteset.children.slice(before), sprite => sprite.children.join(' '));
    };
    return w;
}

test('with Battle Core a hit, a heal and a miss each show their number, for as long as its settings say', () => {
    const w = world({ battleCore: true });
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: 120 }), ['HP 120']);
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: -500 }), ['HP -500']);
    assert.deepEqual(w.show({ missed: true }), ['Miss']);
    assert.deepEqual(Array.from(w.spriteset.children, s => s._duration), [128, 128, 128]);
    assert.deepEqual(Array.from(w.spriteset.children, s => s._rrSlot), [0, 1, 2], 'numbers of one unit stand apart');
});

test('with Battle Core the blow\'s own number comes first, then its MP and what a note asked for', () => {
    const w = world({ battleCore: true });
    const heal = { hpAffected: true, hpDamage: -18, mpDamage: 0 };
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: 120, mpDamage: 7 }, [heal]), ['HP 120', 'MP 7', 'HP -18']);
    assert.equal(w.battler._damagePopupArray.length, 0, 'nothing waits on the battler');
});

test('HP a blow cost beyond what its numbers say shows as one more number', () => {
    const w = world({ battleCore: true });
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: 120 }, null, 200), ['HP 120', 'HP 80'], 'a plugin\'s second hit');
    assert.deepEqual(w.show({ missed: true }, null, 30), ['Miss', 'HP 30']);
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: 120 }, null, 120), ['HP 120']);
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: 3000 }, null, 170), ['HP 3000'], 'more than was left');
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: -500 }, null, 0), ['HP -500'], 'a heal at full HP');
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: 120 }, [{ hpAffected: true, hpDamage: -18, mpDamage: 0 }], 102), ['HP 120', 'HP -18']);
});

test('a result with nothing to show makes no number, and no sprite is left behind', () => {
    const w = world({ battleCore: true });
    assert.deepEqual(w.show({}), []);
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: 0 }), ['HP 0']);
    const loose = w.made.filter(sprite => !w.spriteset.children.includes(sprite));
    assert.ok(loose.length > 0 && loose.every(sprite => sprite.destroyed));
});

test('numbers go when their time is over', () => {
    const w = world({ battleCore: true });
    w.show({ hpAffected: true, hpDamage: 120, mpDamage: 7 });
    for (let i = 0; i < 128; i++) w.spriteset.update();
    assert.equal(w.spriteset.children.length, 0);
});

test('without Battle Core the engine\'s own number shows once, as before', () => {
    const w = world({ battleCore: false });
    assert.deepEqual(w.show({ hpAffected: true, hpDamage: 120, mpDamage: 7 }), ['HP 120']);
    assert.equal(w.spriteset.children[0]._duration, 90);
    assert.equal(w.made.length, 1);
});
