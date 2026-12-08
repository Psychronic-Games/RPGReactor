// A Pixi v5 plugin skips a destroyed sprite by `_destroyed`; Pixi v8 calls it `destroyed` (owner, 2026-12-07:
// Sang Hendrix's 3D Light and Shadow debug view, `if (!s._frame || s._destroyed) continue;`, threw on a destroyed
// sprite's null scale).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const PIXI = require('pixi.js');

const root = path.resolve(__dirname, '../..');
vm.runInNewContext(fs.readFileSync(path.join(root, 'runtime/libs/pixi_compat.js'), 'utf8'),
    { PIXI, console: { log() {}, warn() {}, error() {} }, window: { location: { search: '' } } });

test('a destroyed sprite reads _destroyed true, as under Pixi v5', () => {
    const sprite = new PIXI.Sprite(), box = new PIXI.Container();
    assert.equal(sprite._destroyed, false);
    sprite.destroy(); box.destroy();
    assert.equal(sprite._destroyed, true);
    assert.equal(box._destroyed, true);
    assert.equal(sprite.scale, null, 'the v8 sprite the plugin then read: its scale is gone');
});

test("a plugin's own _destroyed flag is its own and does not destroy the sprite", () => {
    const sprite = new PIXI.Sprite();
    sprite._destroyed = true;
    assert.equal(sprite._destroyed, true);
    assert.equal(sprite.destroyed, false);
    sprite._destroyed = false;
    assert.equal(sprite._destroyed, false);
});
