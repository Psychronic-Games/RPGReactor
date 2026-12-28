'use strict';
/**
 * Closed and hidden windows rest.
 *
 * The shipped installer runs in a vm over stand-ins for the three stock
 * window classes, built the way the runtime builds them (each update calls
 * the one above), and for what plugins do to them: wrap a stock update before
 * the installer runs, subclass with an update of their own, override a step.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = name => fs.readFileSync(path.join(repoRoot, 'runtime', name), 'utf8');
const windows = read('reactor_windows.js');
const start = windows.indexOf('Window_Base.REST_CLOSED = true;');
const installer = windows.slice(start, windows.indexOf('\n};\n', windows.indexOf('Window_Base.installClosedWindowRest = function', start)) + 4);

function world() {
    const ctx = vm.createContext({ console });
    vm.runInContext(`
        var log = [];
        function Window_Base() { this.initialize(...arguments); }
        Window_Base.prototype.initialize = function(name) {
            this.name = name; this.visible = true; this.active = false; this._openness = 255; this._opening = false; this._closing = false;
            this._width = 100; this._height = 100; this.counts = {};
        };
        const count = (w, what) => { w.counts[what] = (w.counts[what] || 0) + 1; };
        Window_Base.prototype.update = function() { count(this, 'base'); this.updateTone(); this.updateOpen(); this.updateClose(); };
        Window_Base.prototype.updateTone = function() { count(this, 'tone'); };
        Window_Base.prototype.updateOpen = function() { if (this._opening) { this._openness += 32; if (this._openness >= 255) this._opening = false; } };
        Window_Base.prototype.updateClose = function() { if (this._closing) { this._openness -= 32; if (this._openness <= 0) { this._openness = 0; this._closing = false; } } };
        Window_Base.prototype.open = function() { if (this._openness < 255) this._opening = true; this._closing = false; };
        Window_Base.prototype.close = function() { if (this._openness > 0) this._closing = true; this._opening = false; };
        Window_Base.prototype.show = function() { this.visible = true; };
        Window_Base.prototype.hide = function() { this.visible = false; };
        function Window_Scrollable() { this.initialize(...arguments); }
        Window_Scrollable.prototype = Object.create(Window_Base.prototype);
        Window_Scrollable.prototype.initialize = function(name) { Window_Base.prototype.initialize.call(this, name); this._scrollX = 0; this._scrollY = 0; this._scrollDuration = 0; };
        Window_Scrollable.prototype.update = function() { Window_Base.prototype.update.call(this); count(this, 'scroll'); this.updateArrows(); this.updateOrigin(); };
        Window_Scrollable.prototype.updateArrows = function() { count(this, 'arrows'); };
        Window_Scrollable.prototype.updateOrigin = function() { count(this, 'origin'); };
        function Window_Selectable() { this.initialize(...arguments); }
        Window_Selectable.prototype = Object.create(Window_Scrollable.prototype);
        Window_Selectable.prototype.initialize = function(name) { Window_Scrollable.prototype.initialize.call(this, name); this._index = -1; };
        Window_Selectable.prototype.update = function() { this.processCursorMove(); Window_Scrollable.prototype.update.call(this); };
        Window_Selectable.prototype.processCursorMove = function() { count(this, 'cursor'); };
        // A plugin's wrap of a stock update, in place before the installer runs.
        const pluginBase = Window_Base.prototype.update;
        Window_Base.prototype.update = function() { count(this, 'plugin'); return pluginBase.apply(this, arguments); };
        // A list with an update of its own, and one that changes a step.
        function Window_Own() { this.initialize(...arguments); }
        Window_Own.prototype = Object.create(Window_Selectable.prototype);
        Window_Own.prototype.update = function() { Window_Selectable.prototype.update.call(this); count(this, 'own'); };
        function Window_Custom() { this.initialize(...arguments); }
        Window_Custom.prototype = Object.create(Window_Selectable.prototype);
        Window_Custom.prototype.processCursorMove = function() { count(this, 'cursor'); };
    `, ctx);
    vm.runInContext(installer, ctx);
    const make = (klass, name) => new ctx[klass](name);
    const run = (list, n) => { for (let i = 0; i < n; i++) for (const w of list) w.update(); };
    return { ctx, make, run };
}

test('a window in sight updates every time, exactly as without the installer', () => {
    const w = world();
    assert.equal(w.ctx.Window_Base.installClosedWindowRest(), true);
    assert.equal(w.ctx.Window_Base.installClosedWindowRest(), false, 'a second boot does not wrap twice');
    const list = w.make('Window_Selectable', 'list');
    w.run([list], 60);
    assert.deepEqual({ ...list.counts }, { cursor: 60, plugin: 60, base: 60, tone: 60, scroll: 60, arrows: 60, origin: 60 });
    assert.equal(list._rrRest, undefined);
});

test('a hidden or closed window runs its shared update once in fifteen, plugin wraps included', () => {
    const w = world();
    w.ctx.Window_Base.installClosedWindowRest();
    const hidden = w.make('Window_Selectable', 'hidden');
    hidden.hide();
    const closed = w.make('Window_Base', 'closed');
    closed._openness = 0;
    w.run([hidden, closed], 30);
    const first = [hidden.counts.base, closed.counts.base];
    w.run([hidden, closed], 300);
    assert.equal(hidden.counts.base - first[0], 10);
    assert.equal(closed.counts.base - first[1], 10);
    assert.equal(hidden.counts.plugin, hidden.counts.base, 'the plugin wrap rests with it');
    assert.equal(hidden.counts.cursor, hidden.counts.base);
});

test('a scene\'s windows do not all come due in the same update', () => {
    const w = world();
    w.ctx.Window_Base.installClosedWindowRest();
    const list = Array.from({ length: 28 }, (_, i) => { const x = w.make('Window_Base', 'w' + i); x.hide(); return x; });
    w.run(list, 30);
    let most = 0;
    for (let i = 0; i < 30; i++) {
        const before = list.map(x => x.counts.base);
        w.run(list, 1);
        most = Math.max(most, list.filter((x, k) => x.counts.base !== before[k]).length);
    }
    assert.equal(most, 1, '28 windows staggered over 30 updates');
});

test('opening, showing, activating, closing and scrolling all wake a window at once', () => {
    const w = world();
    w.ctx.Window_Base.installClosedWindowRest();
    const rested = name => { const x = w.make('Window_Selectable', name); x._openness = 0; w.run([x], 40); return x; };
    const opens = rested('opens');
    let tone = opens.counts.tone, arrows = opens.counts.arrows, origin = opens.counts.origin;
    opens.open();
    assert.deepEqual([opens.counts.tone - tone, opens.counts.arrows - arrows, opens.counts.origin - origin], [1, 1, 1], 'brought up to date by open()');
    let base = opens.counts.base;
    w.run([opens], 20);
    assert.equal(opens.counts.base - base, 20);
    assert.equal(opens._openness >= 255, true, 'it opened at full speed');
    opens.close();
    base = opens.counts.base;
    w.run([opens], 8);
    assert.equal(opens.counts.base - base, 8, 'every update while it closes');
    assert.equal(opens._openness, 0);

    const shown = rested('shown');
    shown.hide();
    shown._openness = 255;
    w.run([shown], 20);
    tone = shown.counts.tone;
    shown.show();
    assert.equal(shown.counts.tone - tone, 1);
    base = shown.counts.base;
    w.run([shown], 5);
    assert.equal(shown.counts.base - base, 5);

    const direct = rested('direct');
    direct.visible = false; direct._openness = 255;
    w.run([direct], 20);
    direct.visible = true;
    base = direct.counts.base;
    w.run([direct], 3);
    assert.equal(direct.counts.base - base, 3, 'visible set without show()');

    const active = rested('active');
    active.active = true;
    base = active.counts.base;
    w.run([active], 5);
    assert.equal(active.counts.base - base, 5, 'an active window takes input even while closed');

    const scrolled = rested('scrolled');
    w.run([scrolled], 3);
    base = scrolled.counts.base;
    scrolled._scrollY = 48;
    w.run([scrolled], 1);
    assert.equal(scrolled.counts.base - base, 1, 'a change of scroll position is picked up in the next update');
    scrolled._index = 3;
    w.run([scrolled], 1);
    assert.equal(scrolled.counts.base - base, 2);
});

test('a class with an update of its own keeps it every frame; one that changes a step never rests', () => {
    const w = world();
    w.ctx.Window_Base.installClosedWindowRest();
    const own = w.make('Window_Own', 'own');
    const custom = w.make('Window_Custom', 'custom');
    own.hide(); custom.hide();
    w.run([own, custom], 150);
    assert.equal(own.counts.own, 150);
    assert.ok(own.counts.base <= 11, `shared update ran ${own.counts.base} times`);
    assert.equal(custom.counts.base, 150);
});

test('the switch updates every window every time, and can be thrown mid-game', () => {
    const w = world();
    w.ctx.Window_Base.installClosedWindowRest();
    const hidden = w.make('Window_Selectable', 'hidden');
    hidden.hide();
    w.run([hidden], 30);
    const base = hidden.counts.base;
    w.ctx.Window_Base.REST_CLOSED = false;
    w.run([hidden], 30);
    assert.equal(hidden.counts.base - base, 30);
});

test('an update that throws leaves the window able to update again', () => {
    const w = world();
    w.ctx.Window_Base.installClosedWindowRest();
    const list = w.make('Window_Selectable', 'list');
    list.updateTone = () => { throw new Error('stop'); };
    assert.throws(() => list.update(), /stop/);
    delete list.updateTone;
    list.update();
    assert.equal(list.counts.scroll, 1);
});

test('installed where a game boots, after its plugins', () => {
    assert.match(read('reactor_scenes.js'), /\n    Window_Base\.installClosedWindowRest\(\);\n/);
    assert.match(read('reactor_fight_flow.js'), /if \(typeof Window_Base === "function"\) Window_Base\.installClosedWindowRest\(\);/);
    // Every step named is a step of the stock update, or a plugin's addition to it.
    const steps = vm.runInNewContext('(' + windows.slice(windows.indexOf('[', windows.indexOf('Window_Base.REST_CLOSED_STEPS = ')), windows.indexOf('];', windows.indexOf('Window_Base.REST_CLOSED_STEPS = ')) + 1) + ')');
    for (const step of ['updateOpen', 'updateClose', 'updateTone', 'updateBackgroundDimmer', 'processWheelScroll', 'processTouchScroll', 'updateSmoothScroll', 'updateScrollAccel', 'updateArrows', 'updateOrigin', 'processCursorMove', 'processHandling', 'processTouch']) {
        assert.ok(steps.includes(step), step);
        assert.match(windows, new RegExp(`\\n    this\\.${step}\\(\\);`), step + ' is called by a stock update');
    }
});
