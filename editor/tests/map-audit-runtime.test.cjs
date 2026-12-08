'use strict';
// The map audit's runtime findings, played in the game's own objects (helpers/fight-real-world.cjs):
//   S1  a prop placed between tiles stands there after a save is loaded, and starts its placement's animations
//       and effects again: once for each set of events (a map set up, a save loaded), not on a return from the menu;
//   S5  a prop whose model failed to load stands in nobody's way; one still loading keeps its square;
//   R3  Change Tileset on a 3D map builds the 3D world again, once, when the new sheets are in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { realWorld, event } = require('./helpers/fight-real-world.cjs');
const { runtimeRoot } = require('./helpers/runtime-source.cjs');

const PROP = { id: 1, name: 'crate', x: 10.4, y: 7.6, z: 0.5, size: 2, animations: ['spin'], repeat: true, effects: ['glow'] };

/** A 3D floor with one prop between tiles and one ordinary event, and the map scene's `onMapLoaded` as the game has it. */
function propWorld() {
    const w = realWorld({ events: [event(3, 20, 12)], sidecar: { props: [PROP] }, prepare: (map, ctx) => ctx.Reactor3D.installProps(map) });
    vm.runInContext(`
        Scene_Map = function Scene_Map() { this._transfer = false; };
        Scene_Map.prototype.onMapLoaded = function() { if (this._transfer) $gamePlayer.performTransfer(); };
        Reactor3D.installPropHooks();
    `, w);
    w.loaded = transfer => { const scene = new w.Scene_Map(); scene._transfer = !!transfer; scene.onMapLoaded(); };
    w.prop = () => w.$gameMap._events[w.Reactor3D.PROP_EVENT_BASE + 1];
    // (Copied into this realm's arrays, to compare.)
    w.plays = () => Array.from((w.Reactor3D._modelActions && w.Reactor3D._modelActions.e10001) || []);
    w.effects = () => (w.Reactor3D._modelEffectQueue && w.Reactor3D._modelEffectQueue.e10001) || [];
    /** What the model's first drawn frame does with them. */
    w.take = () => { delete w.Reactor3D._modelActions.e10001; w.Reactor3D.takeModelEffects(w.prop()); };
    /** A save written and read back, as `DataManager.saveGame` and `loadGame` do. */
    w.saveAndLoad = () => {
        const json = w.JsonEx.stringify(w.DataManager.makeSaveContents());
        w.DataManager.createGameObjects();
        w.DataManager.extractSaveContents(w.JsonEx.parse(json));
        return json;
    };
    return w;
}

test('S1: a prop between tiles stands there after a save is loaded, and plays what its placement names again', () => {
    const w = propWorld(), R = w.Reactor3D;
    w.loaded(false);
    let prop = w.prop();
    assert.deepEqual([prop._x, prop._y, prop._realX, prop._realY, prop._reactorLift], [10, 8, 10.4, 7.6, 0.5]);
    assert.equal(Object.keys(prop).some(key => typeof prop[key] === 'function'), false, 'nothing a save would lose is set on the event');
    assert.equal(prop.isMoving(), false);
    assert.deepEqual(w.plays().map(play => [play.name, play.repeat]), [['spin', true]], 'queued once for a map just set up');
    assert.deepEqual(Array.from(w.effects()), ['glow']);
    w.run(30);
    assert.deepEqual([prop._realX, prop._realY], [10.4, 7.6]);

    // Back from the menu: the same events, and nothing is started over.
    w.take();
    w.loaded(false);
    assert.equal(w.plays().length, 0);
    assert.equal(w.effects().length, 0);

    // A play left waiting for an event of the game played before the load is not the loaded game's.
    R.playModelAnimation({ eventId: () => 3 }, 'old');
    const json = w.saveAndLoad();
    assert.equal(json.includes('isMoving'), false);
    prop = w.prop();
    assert.equal(prop instanceof w.Game_Event, true);
    assert.deepEqual([prop._through, prop._priorityType, prop._direction, prop._reactorLift], [false, 1, 2, 0.5], 'what the page and the placement gave it is in the save');
    w.loaded(false);
    w.run(30);
    assert.deepEqual([prop._realX, prop._realY], [10.4, 7.6], 'it did not glide to its cell');
    assert.equal(prop.isMoving(), false);
    assert.deepEqual(w.plays().map(play => [play.name, play.repeat]), [['spin', true]], 'queued once for the loaded map');
    assert.deepEqual(Array.from(w.effects()), ['glow']);
    assert.equal(R._modelActions.e3, undefined);
    w.loaded(false);
    assert.equal(w.plays().length, 1, 'and not again');
    assert.equal(w.effects().length, 1);

    // An ordinary event still walks: one mid-step is moving and arrives.
    const walker = w.$gameMap.event(3);
    walker._x = 21;
    assert.equal(walker.isMoving(), true);
    w.run(60);
    assert.equal(walker._realX, 21);
    assert.equal(walker.isMoving(), false);
});

test('S1: a save made while props still glided to their cells comes right on load', () => {
    const w = propWorld();
    w.loaded(false);
    // As such a save holds it: on its cell, the place between tiles lost.
    w.prop()._realX = 10; w.prop()._realY = 8;
    w.saveAndLoad();
    assert.deepEqual([w.prop()._realX, w.prop()._realY], [10, 8]);
    w.loaded(false);
    assert.deepEqual([w.prop()._realX, w.prop()._realY], [10.4, 7.6]);
    // One something moved to another cell is where it was put.
    w.prop().locate(4, 4);
    w.loaded(false);
    assert.deepEqual([w.prop()._realX, w.prop()._realY], [4, 4]);
});

test('S1: a map entered by a transfer starts its props after the map\'s setup has let go of the plays queued for events', () => {
    const w = propWorld();
    w.loaded(false);
    w.take();
    const before = w.$gameMap._events;
    w.$gamePlayer.reserveTransfer(1, 2, 2, 2, 0);
    w.$gamePlayer.requestMapReload();
    w.loaded(true);
    assert.notEqual(w.$gameMap._events, before, 'the map was set up again');
    assert.deepEqual(w.plays().map(play => play.name), ['spin']);
    assert.deepEqual(Array.from(w.effects()), ['glow']);
    assert.deepEqual([w.prop()._realX, w.prop()._realY], [10.4, 7.6]);
});

test('S5: a prop whose model failed to load is in nobody\'s way; one still loading keeps its square', () => {
    const w = propWorld(), R = w.Reactor3D, prop = w.prop();
    const key = R.modelCacheKey(PROP.name, '', '');
    const covers = () => { w.Graphics.frameCount++; return [R.eventBodyCovers(prop, 10, 8), R.eventBodyCovers(prop, 11, 8), R.bodyBlocksTile(w.$gamePlayer, 10, 8, true), prop.pos(10, 8)]; };
    w.Graphics.frameCount = 10;
    // Not asked for yet, then asked for and on its way: the square its size gives it.
    assert.deepEqual(covers(), [true, true, true, true]);
    R._glbCache[key] = { promise: null, template: null, failed: false };
    assert.deepEqual(covers(), [true, true, true, true]);
    assert.equal(R.eventBody(prop).count > 1, true);
    // Every file asked for and none read.
    R._glbCache[key].failed = true;
    assert.deepEqual(covers(), [false, false, false, false]);
    assert.equal(R.eventBody(prop), R.BODY_NONE);
    assert.equal(R.eventBodyGap(prop, 10.5, 8.5), Infinity);
    // Asked for again and loading (another map's visit let the failed one go): it stands in the way again.
    R._glbCache[key] = { promise: null, template: null, failed: false };
    assert.deepEqual(covers(), [true, true, true, true]);
    // An ordinary event bound to a model that failed is still an event on its tile.
    w.$dataMap.reactor3d.events['3'] = { '0': { name: 'crate', size: 2 } };
    R._glbCache[key].failed = true;
    w.Graphics.frameCount++;
    assert.equal(w.$gameMap.event(3).pos(20, 12), true);
});

/** `Spriteset_Map`'s two tileset functions on a spriteset of counters. */
function tilesetSpriteset() {
    const source = fs.readFileSync(path.join(runtimeRoot, 'reactor_sprites.js'), 'utf8');
    const body = name => {
        const start = source.indexOf(`Spriteset_Map.prototype.${name} = function(`);
        assert.ok(start >= 0, name);
        return source.slice(start, source.indexOf('\n};', start) + 3);
    };
    const ctx = vm.createContext({
        Spriteset_Map: function() {}, tileset: { id: 1 }, ready: true, log: [],
        Reactor3D: { Neighbors: { crossing: null } },
        RPGReactorMediaSurfaces: { manager: { _spriteset: null, teardownRuntime(why) { ctx.log.push('media:' + why); } } }
    });
    vm.runInContext(`$gameMap = { tileset: () => tileset };` + body('updateTileset') + body('retileReactor3D') + `
        Spriteset_Map.prototype.loadTileset = function() { this._tileset = $gameMap.tileset(); log.push("sheets:" + this._tileset.id); };
        Spriteset_Map.prototype.isReactor3DTilesetReady = () => ready;
        Spriteset_Map.prototype.releaseReactor3D = function(now) { log.push("release:" + now); this._reactor3d = null; };
        Spriteset_Map.prototype.createReactor3D = function() { log.push("create"); this._reactor3d = { scene: {}, arrival: null }; };
        // As \`updateReactor3D\` asks, then the rest of the frame.
        Spriteset_Map.prototype.frame = function() { if (this._reactor3dRetile) this.retileReactor3D(); this.updateTileset(); };
        spriteset = new Spriteset_Map(); spriteset._tileset = tileset;
    `, ctx);
    ctx.RPGReactorMediaSurfaces.manager._spriteset = ctx.spriteset;
    return ctx;
}

test('R3: Change Tileset on a 3D map builds its world again once, when the new sheets are in', () => {
    const ctx = tilesetSpriteset(), spriteset = ctx.spriteset;
    spriteset._reactor3d = { scene: {}, arrival: null };
    spriteset.frame();
    assert.deepEqual(ctx.log, [], 'no change, nothing done');
    const old = spriteset._reactor3d;
    ctx.tileset = { id: 2 }; ctx.ready = false;
    spriteset.frame(); spriteset.frame(); spriteset.frame();
    assert.deepEqual(ctx.log, ['sheets:2'], 'the sheets are asked for once');
    assert.equal(spriteset._reactor3d, old, 'and the old world is drawn while they load');
    ctx.ready = true;
    spriteset.frame();
    assert.deepEqual(ctx.log, ['sheets:2', 'media:suspend', 'release:true', 'create']);
    assert.notEqual(spriteset._reactor3d, old);
    spriteset.frame(); spriteset.frame();
    assert.equal(ctx.log.length, 4, 'built once');

    // Held while its pieces are laid or a border is crossed, then done.
    ctx.tileset = { id: 3 };
    spriteset._reactor3d.arrival = {};
    spriteset.frame(); spriteset.frame();
    assert.deepEqual(ctx.log.slice(4), ['sheets:3']);
    spriteset._reactor3d.arrival = null;
    ctx.Reactor3D.Neighbors.crossing = {};
    spriteset.frame();
    assert.equal(ctx.log.length, 5);
    ctx.Reactor3D.Neighbors.crossing = null;
    spriteset.frame();
    assert.deepEqual(ctx.log.slice(5), ['media:suspend', 'release:true', 'create']);
});

test('R3: a flat map, and a 3D world still waiting for its first sheets, only take the new sheets', () => {
    const ctx = tilesetSpriteset(), spriteset = ctx.spriteset;
    spriteset._reactor3d = null; spriteset._reactor3dPending = true;
    ctx.tileset = { id: 2 };
    spriteset.frame(); spriteset.frame();
    assert.deepEqual(ctx.log, ['sheets:2']);
    assert.equal(!!spriteset._reactor3dRetile, false);
});

test('R3: the world is built again before the frame is drawn, after a world that waited for its sheets', () => {
    const source = fs.readFileSync(path.join(runtimeRoot, 'reactor_sprites.js'), 'utf8');
    const start = source.indexOf('Spriteset_Map.prototype.updateReactor3D = function(');
    const head = source.slice(start, source.indexOf('const state = this._reactor3d;', start));
    assert.match(head, /if \(this\._reactor3dPending && !this\._reactor3dFailed\) \{\s*this\.createReactor3D\(\);\s*\}[\s\S]*if \(this\._reactor3dRetile\) this\.retileReactor3D\(\);/);
});
