'use strict';
// A troop's Battle Room on the map the battle starts on (mapId -1, 2026-12-11).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');
const B = require('../src/battle/BattleData.js');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('the layout puts the party across the spot and the enemies ahead, on the ground', () => {
    const layout = B.hereLayout({ x: 100, y: 80, d: 8, actors: 3, enemySizes: [2, 2], ground: (x, y) => y / 10 });
    assert.deepEqual(layout.actors.map(a => [a.x, a.y]), [[98.4, 80], [100, 80], [101.6, 80]]);
    for (const a of layout.actors) { assert.equal(a.z, 8); assert.equal(Math.round(a.facing), 180); }
    assert.ok(layout.enemies.every(e => e.y === 74 && e.z === 7.4 && Math.round(e.facing) === 0));
    // The view stands behind the party (south of it, facing north: yaw near 0) and looks at the fight.
    assert.ok(Math.abs(layout.camera.yaw) < 30);
    assert.ok(layout.camera.y < 80 && layout.camera.y > 74);
});

test('big enemies stand further off; a hill behind the party lifts the view', () => {
    const small = B.hereLayout({ x: 0, y: 0, d: 2, actors: 1, enemySizes: [2] });
    const big = B.hereLayout({ x: 0, y: 0, d: 2, actors: 1, enemySizes: [9] });
    assert.ok(big.enemies[0].y > small.enemies[0].y);
    const hill = B.hereLayout({ x: 50, y: 50, d: 2, actors: 1, enemySizes: [2], ground: (x, y) => (y < 45 ? 20 : 0) });
    assert.ok(hill.camera.pitch > B.HERE.pitch || hill.camera.distance < B.HERE.distance);
});

test('the game resolves -1 to this map, keeps a place layout, and hides the event that started it', () => {
    const P = read('runtime/reactor_battle_presentation.js');
    assert.match(P, /config=P\.resolveRoom\(P\.settings\.troops\?\.\[\$gameTroop\._troopId\]\)/);
    assert.match(P, /out\.mapId=mapId;out\.here=true/);
    assert.match(P, /config\.places\[mapId\+':'\+\(from\.map===mapId\?from\.event\|\|0:0\)\]/);
    assert.match(P, /gone:!!event\._erased\|\|\(from\.map===mapId&&from\.event===event\.eventId\(\)\)/);
    assert.match(read('runtime/reactor_objects_interpreter.js'), /BattleManager\._rrFromNext = \{ map: \$gameMap\.mapId\(\), event: this\._eventId \|\| 0 \}/);
    assert.match(read('runtime/reactor_battle_events.js'), /if\(live\.gone\)event\.erase\(\)/);
});

test('the Troops screen offers the map the battle starts on and lists where the troop is fought', () => {
    const E = read('editor/src/battle/BattlePresentationEditor.js');
    assert.match(E, /\['-1','The map the battle starts on'\]/);
    assert.match(E, /async troopUses\(troopId\)/);
    assert.match(E, /command\.code===301&&command\.parameters&&command\.parameters\[0\]===0/);
    assert.match(E, /config\.places\[key\]=\{type:'room',mapId:use\.mapId/);
    // Rooms with a real map only: the action sequence's room list skips -1.
    assert.match(read('editor/src/database/DatabaseActionSequenceEditor.js'), /t\.mapId>0/);
});

test('the preview places the party as well as the enemies, by drag, keys or typed numbers', () => {
    const E = read('editor/src/battle/BattlePresentationEditor.js');
    assert.match(E, /for\(const side of \['enemies','actors'\]\)for\(let i=0;i<counts\[side\];i\+\+\)/);
    assert.match(E, /\(side==='actors'\?'P':'E'\)\+\(i\+1\)/);
    assert.match(E, /ArrowLeft:\{x:p\.x-step\}/);
    assert.match(E, /k==='q'\?\{facing:\(p\.facing\|\|0\)-turn\}/, 'Q turns the picked units (one, or a group: 2026-12-13)');
    // On the map the battle starts on, a moved unit stays on the ground under it.
    assert.match(E, /if\(groundAt&&\('x' in change\|\|'y' in change\)&&!\('z' in change\)\)/);
    assert.match(E, /unitPanel\(details,troopEditor\)\{/);
    assert.match(E, /this\.button\('Stand on Ground'/);
});

test('a room draws with its own map\'s level cuts and puts the shared ones back', () => {
    const src = read('runtime/reactor_battle_room.js');
    const start = src.indexOf('        ownLevelCuts(hideQuads=false){');
    assert.ok(start > 0);
    const body = src.slice(start, src.indexOf('\n        }', start) + 10).replace(/^ {8}/, '');
    const view = { map: { id: 8 }, effectPlays: new Map() };
    const L = { NO_CROP: 1e9, cut: { rrLvlCount: { value: 3 }, rrLvlOver: { value: new Float32Array([4, 6]) }, rrLvlTop: { value: 2 },
        rrLvlRoom: { value: new Float32Array([1, 2, 3, 4]) }, rrLvlRock: { value: new Float32Array([5, 6]) } }, rock: (cut, map) => { if (map.id === 4) cut.rrLvlRock.value.set([-0.5, 3]); } };
    const fn = new Function('root', 'return {' + body + '}.ownLevelCuts')({ Reactor3D: { Levels: L } });
    const restore = fn.call(view);
    assert.equal(L.cut.rrLvlCount.value, 0);
    assert.equal(L.cut.rrLvlOver.value[0], 1e9);
    assert.deepEqual([...L.cut.rrLvlRock.value], [0, 0]);
    restore();
    assert.equal(L.cut.rrLvlCount.value, 3);
    assert.deepEqual([...L.cut.rrLvlOver.value], [4, 6]);
    assert.deepEqual([...L.cut.rrLvlRoom.value], [1, 2, 3, 4]);
    // A closed room keeps its own rock.
    fn.call({ map: { id: 4 } });
    assert.deepEqual([...L.cut.rrLvlRock.value], [-0.5, 3]);
    assert.equal((src.match(/this\.ownLevelCuts\((?:true)?\)/g) || []).length, 3);
});

test('updateRoomEvents tolerates 3D event models whose GLB object is still loading (null record.object)', () => {
    const vm = require('node:vm');
    const P = {};
    const ctx = vm.createContext({
        ReactorBattlePresentation: P,
        Reactor3D: {
            eventModelSpec: () => ({ name: 'Props/Door-01', file: 'Door-01', ext: '.glb' }),
            modelSpecFromNote: () => null,
        },
        Game_Character: function() {},
        Sprite_Character: function() {},
    });
    ctx.Game_Character.prototype = {};
    ctx.Sprite_Character.prototype = {};
    vm.runInContext(read('runtime/reactor_battle_events.js'), ctx, { filename: 'reactor_battle_events.js' });

    const models = new Map();
    const event = {
        _realX: 4, _realY: 5, _pageIndex: 0,
        refresh() {}, update() {},
        jumpHeight: () => 0, direction: () => 2,
        event: () => ({ id: 1, note: '' }),
        isTransparent: () => false,
    };
    const room = {
        map: { id: 2 },
        assets: { tileSize: 48 },
        events: new Map([[1, event]]),
        eventSprites: new Map([[1, {}]]),
        models,
        billboards: new Map(),
        settings: {},
        addModel(key) { if (!models.has(key)) models.set(key, { object: null, loading: true }); },
        place() {},
    };

    // Frame 1: model record exists in room.models with object: null while GLB loads — must not throw.
    assert.doesNotThrow(() => P.updateRoomEvents(room));

    // Later frame: GLB finishes loading and populates record.object — visibility updates cleanly.
    models.get('event:1').object = { visible: false };
    P.updateRoomEvents(room);
    assert.equal(models.get('event:1').object.visible, true);

    event.isTransparent = () => true;
    P.updateRoomEvents(room);
    assert.equal(models.get('event:1').object.visible, false);
});
