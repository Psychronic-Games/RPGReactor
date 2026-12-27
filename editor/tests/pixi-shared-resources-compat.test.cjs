'use strict';
/**
 * A texture destroyed while a shader still names it, on the bundled PIXI: the compat layer puts the empty texture in
 * its place. PIXI 8.23 replaced BindGroup's dirty flag with a key kept as resources are set.
 */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const libs = path.resolve(__dirname, '../../runtime/libs');

function boot() {
    const warnings = [];
    const log = { log() {}, info() {}, groupCollapsed() {}, groupEnd() {}, error() {}, warn: (...args) => warnings.push(args.join(' ')) };
    const context = vm.createContext({ console: log, performance, setTimeout, clearTimeout, navigator: { userAgent: 'Reactor test' } });
    context.window = context; context.location = { search: '' };
    for (const file of ['pixi.js', 'pixi_compat.js']) vm.runInContext(fs.readFileSync(path.join(libs, file), 'utf8'), context, { filename: file });
    return { PIXI: context.PIXI, warnings };
}

test('a texture destroyed while a bind group names it leaves the empty texture there, and the group keyed by it', () => {
    const { PIXI, warnings } = boot();
    const source = new PIXI.TextureSource({ width: 4, height: 4 });
    const group = new PIXI.BindGroup([source, source.style]);
    source.destroy();
    const empty = PIXI.Texture.EMPTY.source;
    assert.equal(group.resources[0], empty);
    assert.equal(group.resources[1], empty.style);
    // WebGPU finds the group's GPU copy by this key: the old one would hand back the destroyed texture.
    const fresh = new PIXI.BindGroup([empty, empty.style]);
    assert.deepEqual([group._keyLow, group._keyHigh], [fresh._keyLow, fresh._keyHigh]);
    assert.equal(group._gpuEntry, null);
    assert.deepEqual(warnings.filter(line => /BindGroup/.test(line)), []);
});
