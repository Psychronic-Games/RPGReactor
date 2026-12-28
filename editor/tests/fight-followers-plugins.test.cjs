'use strict';
// The party in a battle on the map with a plugin that replaces the followers' own movement outright, as DotMoveSystem
// does (runtime/reactor_fight.js, `F.installFollowers`; reactor_fight_tactical.js): nobody trails the leader while the
// battle stands, each starts on its own cell, and the walk back afterwards still ends.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fightWorld, event } = require('./helpers/fight-world.cjs');

function world() {
    const w = fightWorld({ tactical: true, events: [event(1, 3, 2, { note: '<unit: enemy 1>' })] });
    const P = w.Game_Followers.prototype;
    w.trailed = 0;
    // What DotMoveSystem does: both methods are its own, and neither calls the one before it.
    P.updateMove = function() { w.trailed++; };
    P.update = function() { if (this.areGathering()) this.updateGather(); else this.updateMove(); for (const follower of this._data) follower.update(); };
    return w;
}

test('with the movement replaced nobody trails the leader in a battle, and everybody does outside one', () => {
    const w = world(), followers = w.$gamePlayer.followers();
    w.ReactorFight.installFollowers();
    followers.update();
    assert.equal(w.trailed, 1, 'no battle: the plugin moves them');
    w.$gameFight.start({ mode: 'tactical' });
    assert.equal(w.$gameFight.isHere(), true);
    followers.update();
    followers.updateMove();
    assert.equal(w.trailed, 1, 'a battle: they stay on their cells');
});

test('the walk back after a battle is taken once a frame, and hands the followers back to the plugin', () => {
    const w = world(), F = w.ReactorFight, followers = w.$gamePlayer.followers();
    F.installFollowers();
    F.installFollowers();
    let steps = 0;
    F.updateRegroup = f => { steps++; if (steps === 2) f._rrRegroup = null; };
    followers._rrRegroup = { frames: 10, members: 1 };
    followers.update();
    assert.equal(steps, 1);
    assert.equal(w.trailed, 0, 'nobody trails while the walk back lasts');
    followers.update();
    assert.equal(steps, 2);
    followers.update();
    assert.equal(steps, 2);
    assert.ok(w.trailed > 0, 'they trail again afterwards');
});

test('with a plugin that keeps the engine\'s update the walk back is still taken once a frame', () => {
    const w = fightWorld({ tactical: true, events: [event(1, 3, 2, { note: '<unit: enemy 1>' })] });
    const F = w.ReactorFight, P = w.Game_Followers.prototype, followers = w.$gamePlayer.followers();
    for (const name of ['update', 'updateMove']) { const inner = P[name]; P[name] = function() { return inner.apply(this, arguments); }; }
    F.installFollowers();
    let steps = 0;
    F.updateRegroup = () => { steps++; };
    followers._rrRegroup = { frames: 10, members: 1 };
    followers.update();
    assert.equal(steps, 1);
});

test('one who stood between two cells starts a Tactical battle on its own cell', () => {
    for (const partyStart of ['', 'line']) {
        const w = world();
        w.ReactorFight.installFollowers();
        w.$gamePlayer._realX = w.$gamePlayer.x + 0.375;
        w.$gamePlayer.isMoving = () => false;
        w.$gameFight.start({ mode: 'tactical', partyStart });
        assert.equal(w.$gamePlayer._realX, w.$gamePlayer.x, partyStart);
    }
});
