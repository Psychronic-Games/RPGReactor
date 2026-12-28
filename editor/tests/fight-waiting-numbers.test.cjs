'use strict';
// A damage number that a note's code asks for on the map, as on the battle screen (VisuStella's Battle Core keeps a list
// of them on the battler): it must not wait there until the next Classic battle, whose screen shows waiting numbers
// while it is still being made (runtime/reactor_fight.js, `popup`; reactor_managers.js, `dropWaitingNumbers`).
const test = require('node:test');
const assert = require('node:assert/strict');
const { fightWorld, event } = require('./helpers/fight-world.cjs');

function world() {
    const w = fightWorld({ tactical: true, events: [event(1, 3, 2, { note: '<unit: enemy 1>' })] });
    const P = w.Game_Battler.prototype, clear = P.clearDamagePopup;
    // What Battle Core does with them.
    P.clearDamagePopup = function() { clear.call(this); this._damagePopupArray = []; };
    P.isDamagePopupRequested = function() { return !!this._damagePopupArray && this._damagePopupArray.length > 0; };
    P.queueNumber = function() { (this._damagePopupArray = this._damagePopupArray || []).push({}); };
    return w;
}

test('a number asked for by a blow in a battle on the map does not stay on the battler', () => {
    const w = world(), fight = w.$gameFight;
    fight.start({ mode: 'tactical' });
    const unit = fight.units({ team: 'ally' })[0], battler = fight.battler(unit);
    battler.queueNumber();
    assert.equal(battler.isDamagePopupRequested(), true);
    fight.popup(unit, battler);
    assert.equal(battler.isDamagePopupRequested(), false);
});

test('a Classic battle starts with no number waiting on anybody in the party', () => {
    const w = world(), actors = w.$gameParty.allMembers();
    assert.ok(actors.length > 1);
    for (const actor of actors) actor.queueNumber();
    w.BattleManager.setup(1, true, true);
    for (const actor of actors) assert.equal(actor.isDamagePopupRequested(), false);
});

test('a battle set up from the battle screen itself keeps the numbers it is about to show', () => {
    const w = world(), actor = w.$gameParty.allMembers()[0];
    w.Scene_Battle = function() {};
    w.SceneManager._scene = new w.Scene_Battle();
    actor.queueNumber();
    w.BattleManager.dropWaitingNumbers();
    assert.equal(actor.isDamagePopupRequested(), true);
});
