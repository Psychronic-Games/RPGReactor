/**
 * Hit Frames: the two ways a battle gets from an animation to its hits (VisuStella's queue in the battle log, and the
 * engine's own battle), each stepped with stand-in sprites, and the editor's field. Off by default.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const Features = require('../src/ReactorFeatures.js');
const RRHitFrames = require('../src/database/HitFramesField.js');

const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const featuresSource = read('runtime/reactor_features.js');
const MARKED = 6, PLAIN = 7, SHEET = 8, LENGTH = 30;

/**
 * A battle of one action. `core`: a battle log with Battle Core's queue (its action sets are written by each test);
 * otherwise the engine's update order. `hits` lists each hit as "target@frames since its animation began".
 */
function world({ core = true, on = true } = {}) {
    const context = vm.createContext({ console });
    vm.runInContext(featuresSource, context);
    vm.runInContext(`
        var hits = [], frame = 0;
        var $dataSystem = { rrFeatures: ${on ? '{ hitFrames: true }' : '{}'} };
        var $dataAnimations = [];
        $dataAnimations[${MARKED}] = { id: ${MARKED}, rrHitFrames: [6, 14, 22] };
        $dataAnimations[${PLAIN}] = { id: ${PLAIN} };
        $dataAnimations[${SHEET}] = { id: ${SHEET}, frames: new Array(10).fill([]), rrHitFrames: [2] };
        var $gameTemp = { _animationQueue: [] };
        var $gameMessage = { isBusy: () => false };
        function Scene_Battle() {}
        var SceneManager = { _scene: new Scene_Battle() };
        class Sprite {
            constructor(targets, animation) { this.targetObjects = targets; this._animation = animation; this._frameIndex = 0; this._started = false; this.age = -1; }
            isPlaying() { return this._frameIndex < ${LENGTH}; }
            currentFrameIndex() { return Math.floor(this.age / 4); }
            update() { this.age++; if (this._started) this._frameIndex++; this._started = true; }
        }
        var spriteset = {
            _animationSprites: [],
            isAnimationPlaying() { return this._animationSprites.length > 0; },
            isAnyoneMoving: () => false,
            isBusy() { return this.isAnimationPlaying(); },
            update() {
                for (const sprite of this._animationSprites) sprite.update();
                this._animationSprites = this._animationSprites.filter(sprite => sprite.isPlaying());
                for (const request of $gameTemp._animationQueue.splice(0)) this.make(request);
            },
            make(request) { for (const target of request.targets) this._animationSprites.push(new Sprite([target], $dataAnimations[request.animationId])); }
        };
        const hit = target => { const own = spriteset._animationSprites.filter(s => s.targetObjects.includes(target)); hits.push(target + "@" + (own.length ? own.at(-1)._frameIndex : "end")); };
        function Window_BattleLog() { this._methods = []; this._waitMode = ""; this._waitCount = 0; this._spriteset = spriteset; }
        Window_BattleLog.prototype = {
            push(name, ...params) { this._methods.push({ name, params }); },
            callNextMethod() { if (this._methods.length) { const m = this._methods.shift(); this[m.name](...m.params); } },
            setWaitMode(mode) { this._waitMode = mode; },
            updateWaitMode() { const waiting = this._waitMode === "animation" && spriteset.isAnimationPlaying(); if (!waiting) this._waitMode = ""; return waiting; },
            updateWait() { if (this._waitCount > 0) { this._waitCount--; return true; } return this.updateWaitMode(); },
            update() { if (!this.updateWait()) this.callNextMethod(); },
            isBusy() { return this._waitCount > 0 || !!this._waitMode || this._methods.length > 0; },
            showAnimation(subject, targets, id) { $gameTemp._animationQueue.push({ targets, animationId: id }); if (${core}) spriteset.make($gameTemp._animationQueue.shift()); },
            waitForAnimation() { this.setWaitMode("animation"); },
            waitCount(n) { this._waitCount = n; },
            performAction() {}, finish() { hits.push("finish"); }
        };
        if (${core}) Window_BattleLog.prototype.actionEffect = function(subject, target) { hit(target); this.callNextMethod(); };
        var log = new Window_BattleLog();
        var BattleManager = {
            _phase: "action", _action: {}, _targets: [], _logWindow: log, _spriteset: spriteset,
            isBusy() { return spriteset.isBusy() || log.isBusy(); },
            update() { if (!this.isBusy() && this._phase === "action") this.updateAction(); },
            updateAction() { const target = this._targets.shift(); if (target) hit(target); else { this._phase = "turn"; hits.push("finish"); } }
        };
        function run(frames) { for (let i = 0; i < frames; i++) { log.update(); if (${!core}) BattleManager.update(); spriteset.update(); } return hits.slice(); }
    `, context);
    vm.runInContext(read('runtime/reactor_hit_frames.js'), context, { filename: 'reactor_hit_frames.js' });
    context.ReactorHitFrames.install();
    return context;
}

/** Battle Core's queue for an action whose animation plays on every target before all of its hits. */
function whole(w, id, targets, hits, swings = 1) {
    for (let i = 0; i < swings; i++) {
        w.log.push('performAction');
        w.log.push('waitCount', 4);
        w.log.push('showAnimation', 'user', targets, id);
        w.log.push('waitForAnimation');
    }
    for (const target of hits) w.log.push('actionEffect', 'user', target);
    w.log.push('finish');
}

const ran = (w, frames = 400) => [...w.run(frames)];

test('the feature is registered in both tables, off by default', () => {
    const record = Features.FEATURES.find(f => f.id === 'hitFrames');
    assert.equal(record.default, false);
    assert.equal(record.flag, 'rrFeatures.hitFrames');
    assert.match(featuresSource, /hitFrames: \["rrFeatures\.hitFrames", false\]/);
});

test('off, or with no marks, hits land where they did', () => {
    for (const [on, id] of [[false, MARKED], [true, PLAIN]]) {
        const w = world({ on });
        whole(w, id, ['A'], ['A', 'A']);
        assert.deepEqual(ran(w), ['A@end', 'A@end', 'finish']);
        assert.ok(!w.log._rrHitSwings);
    }
});

test('Battle Core: each hit lands on its own mark, extra ones on the last, and the action ends as before', () => {
    const w = world();
    whole(w, MARKED, ['A'], ['A', 'A', 'A', 'A']);
    assert.deepEqual(ran(w, 33), ['A@6', 'A@14', 'A@22', 'A@22'], 'not finished while the animation plays');
    assert.deepEqual(ran(w).at(-1), 'finish');
});

test('Battle Core: every target is hit on the same marks', () => {
    const w = world();
    whole(w, MARKED, ['A', 'B'], ['A', 'A', 'B', 'B']);
    assert.deepEqual(ran(w), ['A@6', 'B@6', 'A@14', 'B@14', 'finish']);
});

test('Battle Core: an attack that swings several times lands each hit with its swing', () => {
    const w = world();
    whole(w, MARKED, ['A'], ['A', 'A', 'A'], 3);
    assert.deepEqual(ran(w), ['A@6', 'A@6', 'A@6', 'finish']);
});

test('Battle Core: a swing for each hit, with a fixed wait, waits for its first mark instead', () => {
    const queue = (w, ids) => {
        for (const id of ids) {
            w.log.push('performAction');
            w.log.push('showAnimation', 'user', ['A'], id);
            w.log.push('waitCount', 10);
            w.log.push('actionEffect', 'user', 'A');
        }
        w.log.push('finish');
    };
    const w = world();
    queue(w, [MARKED, PLAIN]);
    const [first, second] = ran(w);
    assert.equal(first, 'A@6');
    const plain = world({ on: false });
    queue(plain, [PLAIN]);
    assert.equal(second, ran(plain)[0], 'an unmarked one keeps its fixed wait');
});

test('Battle Core: a queue that is not its own is left alone', () => {
    const [w, off] = [world(), world({ on: false })];
    for (const { log } of [w, off]) {
        log.push('showAnimation', 'user', ['A'], MARKED);
        log.push('waitCount', 3);
        log.push('performAction');
        log.push('actionEffect', 'user', 'A');
    }
    const [first] = ran(w);
    assert.equal(first, ran(off)[0]);
    assert.notEqual(first, 'A@6');
    const other = [{ name: 'waitForAnimation', params: [] }, { name: 'performJump', params: [] }, { name: 'actionEffect', params: ['user', 'A'] }];
    assert.equal(w.ReactorHitFrames.takeHits(other.slice(), {}), false);
    assert.equal(w.ReactorHitFrames.takeHits([{ name: 'waitForAnimation', params: [] }], {}), false);
});

test('a sprite sheet animation counts its own frames', () => {
    const w = world();
    whole(w, SHEET, ['A'], ['A']);
    // Four game frames to a cell: the third cell begins on the ninth.
    assert.deepEqual(ran(w), ['A@8', 'finish']);
});

test('the engine\'s own battle lands hits on the marks while the animation plays', () => {
    const start = (w, id, targets) => {
        w.BattleManager._targets = vm.runInContext(JSON.stringify(targets), w);
        w.log.push('showAnimation', 'user', [...new Set(targets)], id);
        return ran(w);
    };
    assert.deepEqual(start(world({ core: false }), MARKED, ['A', 'A', 'B', 'B']), ['A@6', 'B@7', 'A@14', 'B@15', 'finish']);
    assert.deepEqual(start(world({ core: false }), PLAIN, ['A', 'A']), ['A@end', 'A@end', 'finish']);
    assert.deepEqual(start(world({ core: false, on: false }), MARKED, ['A']), ['A@end', 'finish']);
});

test('the game boots the file and installs it after the plugins', () => {
    const main = read('runtime/reactor_main.js');
    assert.match(main, /"js\/reactor_hit_frames\.js"/);
    assert.ok(main.indexOf('ReactorHitFrames?.install()') < main.indexOf('SceneManager.run(Scene_Boot)'));
    for (const file of ['build.js', 'build-worker.js', 'dist-editor-worker.js']) {
        assert.match(read(`editor/build-scripts/${file}`), /'reactor_hit_frames\.js'/, file);
    }
});

// ---- the editor ----

test('the field reads any list of numbers, counted from the page\'s first frame', () => {
    const animation = { id: 1 };
    RRHitFrames.write(animation, '22, 6;14 6');
    assert.deepEqual(animation.rrHitFrames, [6, 14, 22]);
    assert.equal(RRHitFrames.text(animation), '6, 14, 22');
    RRHitFrames.write(animation, '1 5', 1);
    assert.deepEqual(animation.rrHitFrames, [0, 4]);
    assert.equal(RRHitFrames.text(animation, 1), '1, 5');
    RRHitFrames.write(animation, 'none');
    assert.ok(!('rrHitFrames' in animation));
});

test('the page mounts it above the timings, only with the feature on', () => {
    assert.equal(RRHitFrames.on({ getSystem: () => ({}) }), false);
    assert.equal(RRHitFrames.mount({}, { animation: {}, databaseManager: { getSystem: () => ({}) }, base: 0 }), null);
    assert.match(read('editor/src/database/DatabaseAnimationEditor.js'), /RRHitFrames\?\.mount\(container\.querySelector\('#timings-list'\)/);
    assert.match(read('editor/index.html'), /<script src="src\/database\/HitFramesField\.js"><\/script>/);
});
