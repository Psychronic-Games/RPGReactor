'use strict';
// Tactical battles with plugins that replace what the engine wrapped (runtime/reactor_fight_tactical.js,
// reactor_objects_map.js): a damage or hit calculation put in place of the stock one, as VisuStella's Battle Core and
// Core Engine do, still gets the blow's facing, height and cover, once; and an event list a plugin keeps for itself,
// as VisuStella's Events and Movement Core does, holds the units spawned for a battle.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fightWorld, event } = require('./helpers/fight-world.cjs');

function world() {
    const w = fightWorld({ tactical: true, events: [event(1, 3, 2, { note: '<unit: enemy 1>' })] });
    w.$dataEnemies[1].params[0] = 9000;
    return w;
}
const blow = w => { const a = new w.Game_Action(w.$gameActors.actor(1)); a.setAttack(); return a; };
const during = (w, strike, run) => { w.ReactorFight._strike = strike; try { return run(); } finally { w.ReactorFight._strike = null; } };
const target = w => new w.Game_Enemy(1, 0, 0);

test('a replaced damage calculation gets the facing and height of the blow, once', () => {
    const w = world(), P = w.Game_Action.prototype;
    P.makeDamageValue = () => 200;
    P.itemHit = () => 1.8;
    w.ReactorFight.installStrike();
    const from = { damageRate: 1.5, hitRate: 0.75 };
    assert.equal(during(w, from, () => blow(w).makeDamageValue(target(w), false)), 300);
    assert.equal(during(w, from, () => blow(w).itemHit(target(w))), 0.75, 'cover takes its share of a sure hit');
    assert.equal(blow(w).makeDamageValue(target(w), false), 200, 'nothing outside a blow of the battle');
    assert.equal(blow(w).itemHit(target(w)), 1.8);
    P.makeDamageValue = () => -200;
    w.ReactorFight.installStrike();
    assert.equal(during(w, from, () => blow(w).makeDamageValue(target(w), false)), -200, 'healing is not scaled');
});

test('a plugin that keeps the stock calculation does not make the blow count twice', () => {
    const w = world(), P = w.Game_Action.prototype;
    P.applyVariance = value => value;
    w.$dataSkills[1].damage.formula = '100';
    const plain = blow(w).makeDamageValue(target(w), false), hit = blow(w).itemHit(target(w));
    for (const name of ['makeDamageValue', 'itemHit']) { const inner = P[name]; P[name] = function() { return inner.apply(this, arguments); }; }
    w.ReactorFight.installStrike();
    w.ReactorFight.installStrike();
    const from = { damageRate: 1.5, hitRate: 0.5 };
    for (let i = 0; i < 2; i++) {
        assert.equal(during(w, from, () => blow(w).makeDamageValue(target(w), false)), Math.round(plain * 1.5));
        assert.equal(during(w, from, () => blow(w).itemHit(target(w))), Math.min(hit, 1) * 0.5);
    }
});

test('an event list a plugin keeps for itself is made again when a unit is spawned', () => {
    const w = world(), P = w.Game_Map.prototype, events = P.events;
    P.events = function() { return this._eventCache || (this._eventCache = events.call(this).slice()); };
    P.clearEventCache = function() { this._eventCache = undefined; };
    assert.equal(w.$gameMap.events().length, 1);
    w.$gameFight.spawn({ record: 'enemy', id: 1, team: 'enemy', x: 6, y: 4 });
    assert.equal(w.$gameMap.events().length, 2);
});
