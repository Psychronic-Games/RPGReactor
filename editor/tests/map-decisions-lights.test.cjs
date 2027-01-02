'use strict';
/**
 * The five light decisions of the map audit (docs/AUDIT-2026-12-03-MAPS.md, "For you to decide" 1 to 5):
 * no "Blocked by walls" tick; a 2D map's lights drawn in the editor as its game draws them; a carried light
 * on its carrier and a 3D click placing the light where clicked; a sun's real yaw and pitch; and ticks for
 * the light's source and for turning with the carrier.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = relative => fs.readFileSync(path.join(repoRoot, relative), 'utf8');
global.self = global; global.window = global;
require(path.join(repoRoot, 'runtime', 'libs', 'three.js'));
const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
const L = require(path.join(repoRoot, 'editor', 'src', 'utils', 'MapLights.js'));
const manager = read('editor/src/LightingManager.js');

function withGlobals(globals, body) {
    const saved = {};
    for (const key of Object.keys(globals)) { saved[key] = global[key]; global[key] = globals[key]; }
    try { return body(); } finally {
        for (const key of Object.keys(globals)) { if (saved[key] === undefined) delete global[key]; else global[key] = saved[key]; }
    }
}

test('1: the panel has no "Blocked by walls" tick, and a file\'s occlude stays as stored', () => {
    assert.doesNotMatch(manager, /\['occlude', 'lit\.occlude'\]/);
    assert.match(manager, /for \(const \[key, label\] of \[\['on', 'lit\.on'\], \['shadow', 'lit\.shadow'\]\]\)/);
    assert.doesNotMatch(manager, /commit\(\{ occlude/);
    const map = { reactor3d: { lights: [{ id: 'a', x: 1, y: 1, occlude: false }, { id: 'b', x: 2, y: 2 }] } };
    L.update(map, 'a', { radius: 5 });
    L.update(map, 'b', { radius: 5 });
    assert.equal(L.get(map, 'a').occlude, false);
    assert.equal(L.get(map, 'b').occlude, true);
});

test('2: on a 2D map the editor places each glow as the game\'s flat renderer does', () => {
    const body = manager.slice(manager.indexOf('    _placeFlatLight(sprite, light, tw) {'), manager.indexOf('    /** Handles: a dot per light'));
    const LightingManager = { prototype: {} };
    new Function('LightingManager', 'RRMapLights', 'Reactor3D',
        'LightingManager.prototype._placeFlatLight = function' + body.trim().slice('_placeFlatLight'.length))(LightingManager, L, { flatLightOpacity: () => 0.5 });
    const sprite = () => ({ anchor: { set(x, y) { this.x = x; this.y = y; } }, position: { set(x, y) { this.x = x; this.y = y; } } });
    const self = { _lightTexture: kind => kind };
    const place = light => { const s = sprite(); LightingManager.prototype._placeFlatLight.call(self, s, light, 48); return s; };

    // The game: x * tw, (y - height) * th; round, twice the reach across, centred.
    const lamp = place({ type: 'point', x: 4, y: 6, height: 2, radius: 3, colour: 0xff8800, pitch: -60 });
    assert.deepEqual([lamp.position.x, lamp.position.y], [192, 192]);
    assert.deepEqual([lamp.width, lamp.height, lamp.anchor.x, lamp.anchor.y, lamp.rotation], [288, 288, 0.5, 0.5, 0]);
    assert.equal(lamp.texture, 'round');
    assert.equal(lamp.tint, 0xff8800);
    assert.equal(lamp.alpha, 0.5);
    // A cone: its whole reach long whatever its pitch, from the source; file yaw 0 points south (down the screen).
    const cone = place({ type: 'spot', x: 1, y: 1, height: 0, radius: 5, angle: 90, yaw: 0, pitch: -80 });
    assert.equal(cone.texture, 'cone');
    assert.equal(cone.height, 240);
    assert.ok(Math.abs(cone.width - 480) < 1e-6, 'two tan(45) reaches wide');
    assert.deepEqual([cone.anchor.x, cone.anchor.y, cone.rotation], [0.5, 1, Math.PI]);
    // The game turns by PI minus the scene's yaw, which is the file's yaw negated.
    assert.equal(place({ type: 'spot', x: 0, y: 0, radius: 2, yaw: 90 }).rotation, Math.PI + Math.PI / 2);
    const beam = place({ type: 'beam', x: 0, y: 0, radius: 8, width: 0.5 });
    assert.deepEqual([beam.texture, beam.width, beam.height], ['beam', 24, 384]);

    // The runtime's own lines this mirrors.
    const sprites = read('runtime/reactor_sprites.js');
    assert.match(sprites, /const y = \(\$gameMap\.adjustY\(light\.y\) - \(light\.height \|\| 0\)\) \* th;/);
    assert.match(sprites, /sprite\.rotation = Math\.PI - \(\(light\.yaw \|\| 0\) \* Math\.PI\) \/ 180;/);
    assert.match(sprites, /sprite\.width = sprite\.height = Math\.max\(2, reach \* 2\);/);
    // Drawn so only on a map that is not 3D; the ground field and its prop shadows stay for a 3D map's flat view.
    assert.match(manager, /const flat = !Reactor3D\.isMap3D\?\.\(map\);/);
    assert.match(manager, /if \(flat\) \{[\s\S]{0,700}this\._placeFlatLight\(sprite, light, tw\);[\s\S]{0,120}continue;\s*\}\s*const bounds = FlatLightField2D\.bounds\(light, map\);/);
});

test('3a: a carried light sits on its carrier in 3D, and where it was on a flat map', () => {
    const lights = [{ id: 'torch', type: 'spot', x: 0, y: 0, attach: { player: true } }, { id: 'lamp', x: 2.5, y: 2.5 }];
    const resolve = (map, render3D) => {
        const was = Reactor3D.shouldRender3D;
        Reactor3D.shouldRender3D = () => render3D;
        try {
            return withGlobals({
                $dataMap: map, $gamePlayer: { _realX: 7, _realY: 9, direction: () => 2 },
                $gameMap: { event: () => null, mapId: () => 1, _reactorLightStates: {} }, Graphics: { frameCount: 0 }
            }, () => Reactor3D.nativeLights(map));
        } finally { Reactor3D.shouldRender3D = was; }
    };
    const flat = resolve({ reactor3d: { lights } }, false);
    assert.deepEqual([flat[0].x, flat[0].y], [7.5, 9.5], 'flat: the middle of the carrier\'s tile, as before');
    const world = resolve({ reactor3d: { lights } }, true);
    // The 3D world stands a light at x + 0.5, y + 1; a character stands at _realX + 0.5, _realY + 0.5.
    assert.deepEqual([world[0].x + 0.5, world[0].y + 1], [7.5, 9.5], '3D: on the carrier');
    assert.deepEqual([world[1].x, world[1].y, flat[1].x, flat[1].y], [2.5, 2.5, 2.5, 2.5], 'a placed light stays where it was');
    const scene = read('runtime/reactor_3d.js');
    // What the shaders are handed: the torch stands over the middle of its carrier, at its own height.
    const drawn = Object.create(Reactor3D.MapScene.prototype), facadeAt = Reactor3D.facadeAt, surfaceHeightAt = Reactor3D.surfaceHeightAt;
    drawn.lightBodies = () => ({ place() {}, trim() {} });
    Reactor3D.facadeAt = () => null; Reactor3D.surfaceHeightAt = () => 0;
    try { drawn.syncVolumeLights([{ type: 'point', x: world[0].x, y: world[0].y, height: 2, radius: 3, intensity: 1 }], { x: 7, y: 9 }); }
    finally { Reactor3D.facadeAt = facadeAt; Reactor3D.surfaceHeightAt = surfaceHeightAt; }
    assert.deepEqual(Array.from(Reactor3D.lightUniforms().rrLightPos.value.slice(0, 3)), [7.5, 2, 9.5], 'and is lit from there');
    assert.match(scene, /ground\.z = character\._realY \+ 0\.5;/);
    // The editor's preview and handles use one base, which is the game's.
    assert.match(manager, /return event \? \{ x: event\.x \+ \(world \? 0 : 0\.5\), y: event\.y \+ \(world \? -0\.5 : 0\.5\) \} : \{ x: 0, y: 0 \};/);
    assert.doesNotMatch(manager, /event\.x \+ 0\.5/);
    assert.equal(manager.match(/this\._carrierBase\(light\)/g).length, 4);
});

test('3b: a click on the 3D ground stores the position that stands the light on the click', () => {
    const editor3D = read('editor/src/MapEditor3D.js');
    assert.match(editor3D, /groundPointAt\(clientX, clientY, south = 0\.5\) \{/);
    assert.match(editor3D, /const x = Math\.max\(0, Math\.min\(mapData\.width - 1, point\.x - 0\.5\)\);\s*const y = Math\.max\(0, Math\.min\(mapData\.height - 1, point\.z - south\)\);/);
    // The Lighting tool asks a whole tile south (its world point is x + 0.5, y + 1); nothing else passes one.
    assert.equal(manager.match(/groundPointAt\([^)]*, 1\)/g).length, 2);
    assert.equal(manager.match(/groundPointAt\(/g).length, 2);
    assert.equal((editor3D.match(/groundPointAt\([^)]*, [^)]*, [^)]*\)/g) || []).length, 1, 'only the definition names the third argument');
    assert.match(manager, /return \{ x: anchor\.x \+ 0\.5, y: ground \+ \(Number\(height\) \|\| 0\), z: anchor\.y \+ 1 \};/);
});

test('4: a sun shows and writes the yaw and pitch the game shines it at', () => {
    assert.deepEqual([Reactor3D.SUN_ELEVATION, Reactor3D.SUN_BEARING], [50, 70], 'the numbers MapLights.sunAim holds');
    const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-12);
    // Every stored aim looks the same once read through the panel's numbers.
    for (const [yaw, pitch] of [[0, 0], [30, 0], [0, 40], [-120, 25], [0, -35], [45, -90], [10, -0.5]]) {
        const shown = L.normalize({ type: 'sun', yaw, pitch }, 'sun');
        assert.ok(shown.pitch < 0 && shown.pitch >= -90, `pitch ${pitch} shows inside the slider's range`);
        for (const day of [null, { day: 0.4, night: 0.1, twilight: 0.5 }]) {
            assert.ok(same(Reactor3D.sunDirection(yaw, pitch, day, false, []), Reactor3D.sunDirection(shown.yaw, shown.pitch, day, false, [])), `yaw ${yaw} pitch ${pitch}`);
        }
    }
    assert.deepEqual(L.sunAim({ yaw: 0, pitch: 0 }), { yaw: -70, pitch: -50 });
    // The Sun preset writes real numbers.
    const map = {};
    const sun = L.add(map, L.presetTemplate('sun'));
    assert.deepEqual([sun.yaw, sun.pitch], [-70, -50]);
    // A file's 0 and 0: nudging yaw keeps the height, and setting yaw to 0 means 0 (south), not the default bearing.
    const old = { reactor3d: { lights: [{ id: 'sun', type: 'sun', x: 5, y: 5, yaw: 0, pitch: 0 }] } };
    assert.deepEqual(L.normalize(old.reactor3d.lights[0], 'sun').yaw, -70);
    assert.equal(old.reactor3d.lights[0].yaw, 0, 'reading it does not rewrite the file');
    let next = L.update(old, 'sun', { yaw: -69 });
    assert.deepEqual([next.yaw, next.pitch], [-69, -50]);
    old.reactor3d.lights[0] = { id: 'sun', type: 'sun', x: 5, y: 5, yaw: 0, pitch: 0 };
    next = L.update(old, 'sun', { yaw: 0 });
    assert.deepEqual([next.yaw, next.pitch], [0, -50]);
    // Other kinds are untouched.
    assert.deepEqual([L.normalize({ type: 'spot', yaw: 0, pitch: 0 }, 's').yaw, L.normalize({ type: 'spot', yaw: 0, pitch: 20 }, 's').pitch], [0, 20]);
    // The slider and the 3D ring stop short of level for a sun.
    assert.match(manager, /this\._slider\('pitch', light\.pitch, -90, sun \? -1 : 90, 1\)/);
    assert.match(manager, /pitch: Math\.max\(-90, Math\.min\(hold\.sun \? -1 : 90, Math\.round\(-value\)\)\)/);
});

test('5: ticks for the source and for turning with the carrier, written only off the default', () => {
    assert.match(manager, /const bodyDefault = !attached;/);
    assert.match(manager, /tick\('Show the source', light\.body !== undefined \? light\.body : bodyDefault,\s*checked => commit\(\{ body: checked === bodyDefault \? undefined : checked \}\)\);/);
    assert.match(manager, /if \(attached && \(light\.type === 'spot' \|\| light\.type === 'beam'\)\) \{\s*tick\('Turn with the carrier', light\.followFacing !== false,\s*checked => commit\(\{ followFacing: checked \? undefined : false \}\)\);/);
    // The store keeps both, and drops each when the panel hands back the default.
    const map = { reactor3d: { lights: [
        { id: 'lamp', x: 1, y: 1, body: false },
        { id: 'torch', type: 'spot', x: 0, y: 0, attach: { player: true }, body: true, followFacing: false }
    ] } };
    L.update(map, 'lamp', { radius: 4 });
    L.update(map, 'torch', { radius: 4 });
    assert.equal(L.get(map, 'lamp').body, false);
    assert.deepEqual([L.get(map, 'torch').body, L.get(map, 'torch').followFacing], [true, false]);
    L.update(map, 'lamp', { body: undefined });
    L.update(map, 'torch', { body: undefined, followFacing: undefined });
    assert.equal('body' in L.get(map, 'lamp'), false);
    assert.deepEqual(['body' in L.get(map, 'torch'), 'followFacing' in L.get(map, 'torch')], [false, false]);
    // The game's defaults the ticks start from.
    const read3D = lights => Reactor3D.readMapLights({ reactor3d: { lights } });
    const [lamp, torch] = read3D([{ id: 'a', x: 1, y: 1 }, { id: 'b', type: 'spot', x: 0, y: 0, attach: { player: true } }]);
    assert.deepEqual([lamp.body, torch.body, torch.followFacing], [true, false, true]);
    const demo = JSON.parse(read('template/Demo/data/Map005.r3d.json'));
    const stored = demo.reactor3d ? demo.reactor3d.lights : demo.lights;
    const hidden = stored.filter(light => light.body === false);
    assert.ok(hidden.length > 0);
    assert.ok(hidden.every(light => L.normalize(light, light.id).body === false));
});
