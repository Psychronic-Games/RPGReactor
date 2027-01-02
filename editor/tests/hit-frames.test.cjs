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
globalThis.ActionRepeats = require('../src/database/ActionRepeats.js');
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
        var Utils = { extractFileName: name => name };
        function Game_Temp() { this._animationQueue = []; }
        Game_Temp.prototype.requestAnimation = function(targets, id) { this._animationQueue.push({ targets, animationId: id }); if (${core}) spriteset.make(this._animationQueue.shift()); };
        var $gameTemp = new Game_Temp();
        // The interpreter's own loop (reactor_objects_interpreter.js), with the steps of a sequence as its commands.
        function Game_Interpreter(list) { this._list = list; this._index = 0; this._waitCount = 0; this._waitMode = ""; this.done = -1; }
        Game_Interpreter.prototype = {
            currentCommand() { return this._list[this._index]; },
            wait(n) { this._waitCount = n; },
            setWaitMode(mode) { this._waitMode = mode; },
            updateWaitCount() { if (this._waitCount > 0) { this._waitCount--; return true; } return false; },
            updateWaitMode() {
                const waiting = this._waitMode === "battleAnimation" ? spriteset.isAnimationPlaying() : this._waitMode === "battlelog" ? log.isBusy() : false;
                if (!waiting) this._waitMode = "";
                return waiting;
            },
            updateWait() { return this.updateWaitCount() || this.updateWaitMode(); },
            executeCommand() {
                const { code, parameters } = this.currentCommand();
                if (code === 230) this.wait(parameters[0]);
                if (code === 357) this.steps[parameters[1]].call(this, parameters[3]);
                if (code === 0) this.done = frame;
                this._index++;
                return true;
            },
            update() { while (this._index < this._list.length) if (this.updateWait() || !this.executeCommand()) break; },
            steps: {
                ActSeq_Animation_ShowAnimation(args) { $gameTemp.requestAnimation(args.targets, args.id); },
                ActSeq_Animation_WaitForAnimation() { this.setWaitMode("battleAnimation"); },
                ActSeq_Motion_MotionType() { hits.push("motion"); },
                ActSeq_Mechanics_ActionEffect(args) { for (const target of args.targets) log.push("actionEffect", "hero", target); this.setWaitMode("battlelog"); }
            }
        };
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
            isCustomActionSequence: action => !!action.authored,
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

test('Hit Here marks the frame the preview shows, and takes the mark off', () => {
    const element = tag => ({
        tag, style: {}, attributes: {}, listeners: {}, append() {}, after(other) { this.next = other; },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(type, handler) { this.listeners[type] = handler; }
    });
    const animation = { id: 1, rrHitFrames: [6] }, made = [], updates = [], beside = element('button');
    global.document = { createElement: tag => { const el = element(tag); made.push(el); return el; } };
    global.ReactorFeatures = { on: () => true };
    try {
        const field = RRHitFrames.mount({ parentNode: { insertBefore() {} } }, {
            animation, base: 1, beside, databaseManager: { getSystem: () => ({}), updateAnimation: id => updates.push(id) }
        });
        const input = made.find(el => el.tag === 'input'), button = beside.next;
        let changes = 0;
        field.onChange = () => changes++;
        assert.equal(button.disabled, true, 'no frame is shown yet');
        button.listeners.click();
        assert.deepEqual(animation.rrHitFrames, [6]);
        field.show(2);
        assert.equal(button.disabled, false);
        assert.equal(button.attributes['aria-pressed'], 'false');
        button.listeners.click();
        assert.deepEqual(animation.rrHitFrames, [2, 6]);
        assert.equal(input.value, '3, 7', 'the field counts from the page\'s first frame');
        assert.equal(button.attributes['aria-pressed'], 'true');
        button.listeners.click();
        assert.deepEqual(animation.rrHitFrames, [6]);
        assert.deepEqual([changes, updates], [2, [1, 1]]);
        field.show(null);
        assert.equal(button.disabled, true);
    } finally {
        delete global.document;
        delete global.ReactorFeatures;
    }
});

test('the page mounts it above the timings, only with the feature on', () => {
    assert.equal(RRHitFrames.on({ getSystem: () => ({}) }), false);
    assert.equal(RRHitFrames.mount({}, { animation: {}, databaseManager: { getSystem: () => ({}) }, base: 0 }), null);
    assert.match(read('editor/src/database/DatabaseAnimationEditor.js'), /RRHitFrames\?\.mount\(container\.querySelector\('#timings-list'\)/);
    assert.match(read('editor/index.html'), /<script src="src\/database\/HitFramesField\.js"><\/script>/);
});

// ---- VisuStella action sequences ----

const show = (id, targets = ['a']) => ({ code: 357, parameters: ['VisuMZ_1_BattleCore', 'ActSeq_Animation_ShowAnimation', '', { id, targets }] });
const effect = (targets = ['a']) => ({ code: 357, parameters: ['VisuMZ_1_BattleCore', 'ActSeq_Mechanics_ActionEffect', '', { targets }] });
const animationWait = { code: 357, parameters: ['VisuMZ_1_BattleCore', 'ActSeq_Animation_WaitForAnimation', '', {}] };
const motion = { code: 357, parameters: ['VisuMZ_1_BattleCore', 'ActSeq_Motion_MotionType', '', {}] };
const wait = frames => ({ code: 230, parameters: [frames] });

/** Runs a sequence; the hits, and the frame its last step ran on. */
function sequence(list, { animation = true, on = true, frames = 200 } = {}) {
    const w = world({ on });
    if (animation) w.$dataSystem.rrSequenceHits = 'animation';
    w.BattleManager._action.authored = true;
    w.list = [...list, { code: 0, parameters: [] }];
    return vm.runInContext(`
        const interpreter = new Game_Interpreter(list);
        for (; frame < ${frames}; frame++) { interpreter.update(); log.update(); spriteset.update(); }
        ({ hits: hits.slice(), end: interpreter.done });
    `, w);
}
const frames = result => [...result.hits].filter(hit => hit !== 'motion').map(hit => Number(hit.split('@')[1]));
/** Each hit within a frame of its mark: the interpreter reaches the battle log's queue on the next one. */
const lands = (result, marks) => {
    const got = frames(result);
    assert.equal(got.length, marks.length);
    got.forEach((frame, i) => assert.ok(Math.abs(frame - marks[i]) <= 1, `${got} against ${marks}`));
};

test('a sequence keeps its own timing until the project says otherwise', () => {
    const steps = [show(MARKED), wait(5), effect(), wait(12), effect(), wait(12), effect()];
    const off = sequence(steps, { on: false }), own = sequence(steps, { animation: false });
    assert.deepEqual([...own.hits], [...off.hits]);
    assert.equal(own.end, off.end);
    // Its Action Set steps queue what an ordinary action does.
    const w = world();
    w.BattleManager._action.authored = true;
    whole(w, MARKED, ['a'], ['a']);
    assert.equal([...w.run(120)][0], 'a@end');
});

test('with the animation deciding, each Action Effect lands on its frame, held back or brought forward', () => {
    lands(sequence([show(MARKED), effect(), effect(), effect()]), [6, 14, 22]);
    lands(sequence([show(MARKED), wait(20), effect(), wait(20), effect(), wait(20), effect()]), [6, 14, 22]);
    lands(sequence([show(MARKED), animationWait, effect(), effect(), effect()]), [6, 14, 22]);
    lands(sequence([show(MARKED, ['a', 'b']), wait(9), effect(['a', 'b']), wait(3), effect(['a', 'b'])]), [6, 6, 14, 14]);
});

test('what follows the hits starts no sooner than the sequence had it', () => {
    for (const steps of [
        [show(MARKED), animationWait, effect(), effect(), motion],
        [show(MARKED), wait(20), effect(), wait(20), effect(), motion],
        [show(MARKED), wait(40), effect(), wait(5), motion]
    ]) {
        const led = sequence(steps), own = sequence(steps, { animation: false });
        assert.equal(led.hits.length, own.hits.length);
        assert.equal(led.hits.at(-1), 'motion');
        assert.ok(led.end >= own.end - 2, `${led.end} against ${own.end}`);
    }
});

test('hits past the last frame, and hits after an unmarked animation, keep the sequence\'s timing', () => {
    const four = [show(MARKED), effect(), effect(), effect(), wait(4), effect()];
    const got = frames(sequence(four));
    assert.ok(got[3] >= got[2] + 4, String(got));
    const plain = [show(PLAIN), wait(9), effect(), wait(9), effect()];
    assert.deepEqual([...sequence(plain).hits], [...sequence(plain, { on: false }).hits]);
    // Another animation on the same target takes over from the marked one.
    const over = [show(MARKED), show(PLAIN), wait(9), effect()];
    assert.deepEqual([...sequence(over).hits], [...sequence(over, { on: false }).hits]);
});

test('a wait is not cut across a branch, a loop or another animation', () => {
    const branch = { code: 111, parameters: [] };
    for (const between of [branch, show(PLAIN, ['z']), wait(1)]) {
        const steps = [show(MARKED), wait(25), between, effect()];
        assert.ok(frames(sequence(steps))[0] >= 24, JSON.stringify(between));
    }
});

test('the setting is stored only while it is not the default', () => {
    const system = {};
    assert.equal(Features.choiceOf('hitFrames', system), 'sequence');
    assert.ok(Features.choose('hitFrames', 'animation', system));
    assert.deepEqual(system, { rrSequenceHits: 'animation' });
    assert.ok(!Features.choose('hitFrames', 'animation', system));
    assert.ok(!Features.choose('hitFrames', 'other', system));
    assert.ok(Features.choose('hitFrames', 'sequence', system));
    assert.deepEqual(system, {});
    assert.equal(Features.choiceOf('hitFrames', { rrSequenceHits: 'nonsense' }), 'sequence');
});

test('a skill whose hits and hit frames differ in number has something to say, and only then', () => {
    const core = { parameters: {} };
    const marked = { displayType: 0, rrHitFrames: [6, 14] };
    const differs = (record, more = {}) => RRHitFrames.countDiffers({ kind: 'skill', animation: marked, core, ...more, record: { id: 5, scope: 1, occasion: 1, repeats: 3, note: '', effects: [], ...record } });
    assert.deepEqual(differs({}), { min: 3, max: 3, frames: 2 });
    assert.deepEqual(differs({ repeats: 1 }), { min: 1, max: 1, frames: 2 });
    assert.deepEqual(differs({ repeats: 2, repeatsMax: 4 }), { min: 2, max: 4, frames: 2 });
    assert.equal(differs({ repeats: 2 }), null);
    assert.equal(differs({ repeats: 1, repeatsMax: 2 }), null, 'a range that ends on the last frame');
    for (const animation of [undefined, {}, { rrHitFrames: [] }]) assert.equal(differs({}, { animation }), null, 'Normal Attack, or no hit frames');
    for (const scope of [0, 3, 6, 19, 22]) assert.equal(differs({ scope }), null, 'no target, or a swing for each hit');
    for (const occasion of [2, 3]) assert.equal(differs({ occasion }), null, 'not used in battle');
    // Without Battle Core an animation shown on each target apart plays again for each hit.
    assert.equal(differs({}, { core: null }), null);
    assert.equal(differs({}, { core: null, animation: { frames: [], position: 1, rrHitFrames: [1, 2] } }), null);
    assert.ok(differs({}, { core: null, animation: { displayType: 1, rrHitFrames: [6, 14] } }));
    assert.ok(differs({}, { core: null, animation: { frames: [], position: 3, rrHitFrames: [1, 2] } }));
});

test('an action sequence of the record\'s own says itself when its hits fall', () => {
    const marked = { displayType: 0, rrHitFrames: [6, 14] };
    const automatic = { parameters: { 'ActionSequence:struct': JSON.stringify({ 'AutoNotetag:eval': 'true' }) } };
    const differs = (record, more = {}) => RRHitFrames.countDiffers({ kind: 'skill', animation: marked, core: { parameters: {} }, ...more, record: { id: 5, scope: 1, occasion: 1, repeats: 3, note: '', effects: [], ...record } });
    const event = { effects: [{ code: 44, dataId: 1 }] };
    assert.equal(differs({ note: '<Custom Action Sequence>' }), null);
    assert.ok(differs(event), 'a common event alone is no sequence');
    assert.equal(differs(event, { core: automatic }), null);
    assert.equal(differs({ note: '<Common Event: Slash>' }, { core: automatic }), null);
    assert.ok(differs({ ...event, note: '<Auto Action Sequence>' }, { core: automatic }));
    assert.equal(differs({}, { presentation: { skills: { 5: { mode: 'sequence', sequenceId: 1 } } } }), null);
    assert.equal(differs({}, { presentation: { skills: { 5: { mode: 'phases', phases: { execute: { mode: 'sequence', sequenceId: 1 } } } } } }), null);
    assert.ok(differs({}, { presentation: { skills: { 5: { mode: 'existing' } }, items: { 5: { mode: 'sequence', sequenceId: 1 } } } }));
});
