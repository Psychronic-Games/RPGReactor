'use strict';
// Which containers pass the frame's update on to their children (runtime 20261123.2). Under RPG Maker a plain
// PIXI.Container had no update, so nothing in it was updated by the scene. The runtime makes containers where MZ
// made Sprites, and those must pass it on; a plugin's own must not: Hendrix HUD Designer keeps HUD elements with an
// update(elementData) in one, and the call with nothing stopped the game ("Cannot read properties of undefined
// (reading 'type')", Action Combat v200).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const native = require('pixi.js');
const runtime = path.resolve(__dirname, '../../runtime');
const compat = fs.readFileSync(path.join(runtime, 'libs/pixi_compat.js'), 'utf8');

function load() {
    const PIXI = { ...native };
    const context = { PIXI, TypeError, Reflect, Float32Array, Uint8Array, ArrayBuffer, console: { log() {}, warn() {}, error() {} }, window: { location: { search: '' } } };
    vm.runInNewContext(compat, context);
    return PIXI;
}

test('a plugin\'s own container updates nothing in it; one the runtime made updates every child', () => {
    const P = load();
    const element = new P.Container();
    const seen = [];
    // The HUD Designer's element: its update takes the element's data, called by the plugin alone.
    element.update = function(data) { seen.push(data.type); };
    const hud = new P.Container();
    hud.addChild(element);
    assert.doesNotThrow(() => hud.update(), 'the plugin\'s container leaves its element alone');
    assert.deepEqual(seen, []);
    element.update({ type: 'hotbarSlot' });
    assert.deepEqual(seen, ['hotbarSlot'], 'the plugin\'s own call still reaches it');

    const ticks = [];
    const child = new P.Container();
    child.update = () => ticks.push(1);
    const base = new P.Container();
    base.__rrUpdatesChildren = true;
    base.addChild(child);
    base.update();
    assert.equal(ticks.length, 1, 'a runtime container (MZ made a Sprite there) passes the update on');
});

test('every container the runtime makes in place of MZ\'s Sprite is marked to pass the update on', () => {
    const read = name => fs.readFileSync(path.join(runtime, name), 'utf8');
    const sprites = read('reactor_sprites.js'), display = read('reactor_core_display.js');
    for (const name of ['_baseSprite', '_pictureContainer', '_rrCullHolder']) {
        assert.match(sprites, new RegExp(`this\\.${name} = new PIXI\\.Container\\(\\);\\n\\s*this\\.${name}\\.__rrUpdatesChildren = true;`), name);
    }
    for (const name of ['_container', '_frameSprite', '_clientArea', '_cursorSprite']) {
        assert.match(display, new RegExp(`this\\.${name} = new PIXI\\.Container\\(\\);\\n\\s*this\\.${name}\\.__rrUpdatesChildren = true;`), 'Window ' + name);
    }
    for (const name of ['Tilemap', 'Tilemap\\.Layer', 'Tilemap\\.CombinedLayer', 'ScreenSprite', 'Window', 'WindowLayer', 'Weather', 'Stage']) {
        assert.match(display, new RegExp(`\\n${name}\\.prototype = Object\\.create\\(PIXI\\.Container\\.prototype\\);\\n${name}\\.prototype\\.__rrUpdatesChildren = true;`), name);
    }
    // No container in the runtime is made without its mark (pixi_compat's render holder is drawn, never updated).
    for (const file of fs.readdirSync(runtime).filter(name => name.endsWith('.js'))) {
        const lines = read(file).split('\n');
        lines.forEach((line, i) => {
            const made = line.match(/^\s*(?:const )?([\w.$]+) = new PIXI\.Container\(\);$/);
            if (made) assert.ok(lines[i + 1].includes(made[1] + '.__rrUpdatesChildren = true;'), `${file}:${i + 1} ${made[1]}`);
        });
    }
});
