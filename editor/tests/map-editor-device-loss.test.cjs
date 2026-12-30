'use strict';
// The editor's 3D map view after its WebGPU device is lost (MapEditor3D.recoverDevice). On a real card: smoke/nw-device-loss.cjs --editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'MapEditor3D.js'), 'utf8');
const body = /    async recoverDevice\(renderer\) \{([\s\S]*?)\n    \}/.exec(source)[1];
const Async = Object.getPrototypeOf(async function() {}).constructor;

function view(options = {}) {
    const calls = [], renderer = {}, timers = [];
    const self = { enabled: true, renderer, _lifecycleGeneration: 1, requestRender() { calls.push('draw'); }, lost: options.lost || 0,
        projectController: { app: { renderer: { gl: { isContextLost: () => self.lost-- > 0 } } } },
        async setEnabled(on) { calls.push(on ? 'on' : 'off'); self.enabled = on; self._lifecycleGeneration++; return on; } };
    const Reactor3D = { LayeredParts: { restored() { calls.push('refill'); } }, WebGPU: { _recoveries: 0,
        async nextDevice(make, wanted) { while (wanted()) { calls.push('ask'); options.asked?.(self); if (wanted() && make()) return true; } return null; } } };
    const wait = (run, ms) => { calls.push('wait'); options.waited?.(self); run(); };
    const run = new Async('renderer', 'Reactor3D', 'setTimeout', body).bind(self);
    return { calls, self, Reactor3D, recover: (r = renderer) => run(r, Reactor3D, wait) };
}

test('the view is switched off and on again, the 2D map given its moment between', async () => {
    const v = view();
    assert.equal(await v.recover(), true);
    assert.deepEqual(v.calls, ['ask', 'off', 'wait', 'on', 'refill', 'draw']);
    assert.equal(v.Reactor3D.WebGPU._recoveries, 1);
});

test('it waits for the 2D map\'s own context, lost in the same crash', async () => {
    const v = view({ lost: 2 });
    assert.equal(await v.recover(), true);
    assert.deepEqual(v.calls.slice(0, 4), ['ask', 'ask', 'ask', 'off']);
});

test('a view the author has switched meanwhile is left alone', async () => {
    const off = view({ asked: self => { self.enabled = false; } });
    assert.equal(await off.recover(), false);
    assert.deepEqual(off.calls, ['ask']);
    const between = view({ waited: self => { self._lifecycleGeneration++; } });
    assert.equal(await between.recover(), false);
    assert.deepEqual(between.calls, ['ask', 'off', 'wait']);
    const other = view();
    assert.equal(await other.recover({}), false);
    assert.deepEqual(other.calls, []);
});
