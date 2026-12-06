'use strict';
// The pre-release audit of saving (2026-12-06): what the game keeps through a save and a load.
const test = require('node:test');
const assert = require('node:assert/strict');
const { followerWorld } = require('./helpers/follower-world.cjs');

test('a save loaded after the game\'s data changed keeps the player and the party on the floor they stood on', () => {
    const ctx = followerWorld({ width: 12, height: 10, start: [5, 4], party: [1, 2] });
    const p = ctx.$gamePlayer, mapId = ctx.$gameMap.mapId();
    p._reactorGround = 3;
    // As Scene_Load.reloadMapIfUpdated asks it.
    p.reserveTransfer(mapId, p.x, p.y, p.direction(), 0);
    p.requestMapReload();
    p.performTransfer();
    assert.equal(p._reactorGround, 3, 'on the roof, not dropped into the room under it');
    for (const follower of p._followers._data) assert.equal(follower._reactorGround, 3);
    // A transfer to another tile still starts on its ground floor.
    p.reserveTransfer(mapId, 2, 2, 2, 0);
    p.performTransfer();
    assert.equal(p._reactorGround, undefined);
});

test('a battle\'s map set up again (a load after an update) puts its units back on the cells they stood on, not their editor tiles', () => {
    const { fightWorld, event } = require('./helpers/fight-world.cjs');
    const w = fightWorld({ events: [event(3, 8, 4, { rrUnit: { team: 'enemy', record: 'enemy', id: 1 } })] });
    const fight = w.$gameFight;
    assert.ok(fight.start({ mode: 'tactical', canEscape: true }) > 0);
    w.run(3);
    const unit = fight._units.find(u => u.eventId === 3), raider = w.$gameMap.event(3);
    w.Game_CharacterBase.prototype.locate.call(raider, 12, 6);
    fight._inside[String(unit.id)] = [12, 6];
    const p = w.$gamePlayer;
    p.reserveTransfer(w.$gameMap.mapId(), p.x, p.y, p.direction(), 0);
    p.requestMapReload();
    p.performTransfer();
    const again = w.$gameMap.event(3);
    assert.notEqual(again, raider, 'the events were made anew');
    assert.deepEqual([again.x, again.y], [12, 6]);
});
