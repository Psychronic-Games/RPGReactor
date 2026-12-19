const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const TF = require(path.join(root, 'runtime', 'reactor_target_flash.js'));
const sprites = read('runtime', 'reactor_sprites.js');
const plain = value => JSON.parse(JSON.stringify(value));

test('the editor previews with the runtime\'s own file', () => {
    assert.equal(read('editor', 'src', 'utils', 'TargetFlash.js'), read('runtime', 'reactor_target_flash.js'));
    const main = read('runtime', 'reactor_main.js');
    assert.ok(main.indexOf('js/reactor_core_display.js') < main.indexOf('js/reactor_target_flash.js'));
    assert.ok(main.indexOf('js/reactor_target_flash.js') < main.indexOf('js/reactor_sprites.js'));
});

test('every mode gives the colours its formula gives', () => {
    // C the sprite's colour, F the flash's, s its strength, all 0..1.
    const formulas = {
        normal: (C, F, s) => C * (1 - s) + F * s,
        additive: (C, F, s) => C + s * F,
        screen: (C, F, s) => 1 - (1 - C) * (1 - s * F),
        invert: (C, F, s) => C * (1 - s) + (1 - C) * s,
        tintedInvert: (C, F, s) => C * (1 - s) + (1 - C) * F * s,
        contrast: (C, F, s) => C * (1 - s) + ((C - 0.5) * 3 + 0.5) * F * s
    };
    const colors = [[0, 0, 0], [255, 255, 255], [169, 144, 20], [16, 6, 2], [143, 145, 116], [59, 63, 200]];
    for (const [mode, formula] of Object.entries(formulas)) for (const color of colors) for (const strength of [0, 0.25, 0.85, 1]) {
        const flash = { mode, color: [255, 240, 160], strength };
        const wanted = color.map((c, i) => Math.max(0, Math.min(255, Math.round(255 * formula(c / 255, flash.color[i] / 255, strength)))));
        const got = TF.applyToColor(color, flash);
        got.forEach((value, i) => assert.ok(Math.abs(value - wanted[i]) <= 1, `${mode} ${color} at ${strength}: ${got}, not ${wanted}`));
        if (strength === 0) assert.deepEqual(got, color, `${mode} at no strength leaves the colour`);
    }
});

test('a ramp replaces each colour by its brightness, and pixels keep their alpha', () => {
    const flash = { mode: 'ramp', color: [0, 0, 0], strength: 1, ramp: [[0, 255, 255, 255], [0.5, 200, 100, 0], [1, 0, 0, 0]], ring: TF.RINGS.ice, turn: 5 };
    assert.deepEqual(TF.applyToColor([0, 0, 0], flash), [255, 255, 255]);
    assert.deepEqual(TF.applyToColor([255, 255, 255], flash), [0, 0, 0]);
    // Pure green: brightness 0.587, 17.4% of the way from the middle stop to the last.
    assert.deepEqual(TF.applyToColor([0, 255, 0], flash), [165, 83, 0]);
    for (const mode of TF.MODES) {
        const data = new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 90, 0, 0, 0, 0]);
        TF.applyToPixels(data, { ...flash, mode, color: [255, 240, 160], keepHue: mode === 'cycle' });
        assert.deepEqual([data[3], data[7], data[11]], [255, 90, 0], `${mode} keeps alpha`);
        assert.deepEqual([...data.slice(8, 12)], [0, 0, 0, 0], `${mode} leaves clear pixels clear`);
        TF.applyToColor([10, 20, 30], { ...flash, mode, color: [255, 240, 160], keepHue: mode === 'cycle' }).forEach((v, i) => assert.ok(Math.abs(v - data[i]) <= 1));
    }
});

test('a cycle gives an enemy the colours Chrono Trigger gives it, turn by turn', () => {
    // An imp's colours and what two captures of a physical hit and two of an ice spell show in their place (5 bits a channel).
    const measured = [
        [[5, 5, 2], [29, 29, 21], [28, 28, 16], [21, 22, 29], [20, 21, 29]],
        [[7, 7, 5], [28, 28, 16], [28, 27, 13], [20, 21, 29], [19, 19, 28]],
        [[3, 9, 8], [28, 27, 13], [25, 22, 11], [19, 19, 28], [17, 17, 28]],
        [[9, 14, 1], [25, 22, 11], [22, 18, 9], [17, 17, 28], [15, 15, 27]],
        [[10, 20, 0], [20, 14, 6], [17, 10, 4], [27, 28, 31], [31, 31, 31]],
        [[18, 26, 5], [30, 30, 26], [31, 31, 31], [27, 27, 31], [25, 26, 31]],
        [[25, 29, 21], [30, 30, 26], [30, 29, 23], [24, 25, 30], [22, 23, 30]]
    ];
    const eight = color => color.map(value => Math.round(value * 255 / 31));
    const shows = [['physical', 0], ['physical', 1], ['ice', 3], ['ice', 4]];
    for (const [normal, ...captured] of measured) shows.forEach(([colors, turn], i) => {
        const ring = TF.RINGS[colors], wanted = eight(captured[i]);
        const steps = ring.flatMap((color, at) => color.join() === wanted.join() ? [at] : []);
        assert.ok(steps.length, `${captured[i]} is on the ${colors} ring`);
        const got = TF.applyToColor(eight(normal), { mode: 'cycle', color: [0, 0, 0], strength: 1, ring, turn });
        const at = ring.flatMap((color, index) => color.join() === got.join() ? [index] : []);
        const apart = Math.min(...steps.flatMap(a => at.map(b => Math.min((a - b + 12) % 12, (b - a + 12) % 12))));
        assert.ok(apart <= 1, `${normal} at ${colors} turn ${turn}: ${got}, the game has ${wanted}`);
    });
    // White down to a colour: the ice ring from its own darkest one.
    const made = TF.ring('flash', TF.RINGS.ice[10]);
    made.forEach((color, i) => color.forEach((value, c) => assert.ok(Math.abs(value - TF.RINGS.ice[i][c]) <= 11)));
});

test('a negative cycle is the target\'s own negative, its light and dark turning; in greys it has no hue', () => {
    const at = (colors, turn) => TF.start([0, 0, 0, 255], 60, { mode: 'cycle', cycle: { colors, step: turn === null ? 0 : 1 }, envelope: 'constant' });
    const shown = (colors, turn, color) => { const player = at(colors, turn); player.age = turn === null ? 1 : turn + 1; return TF.applyToColor(color, TF.current(player)); };
    for (const color of [[0, 0, 0], [255, 255, 255], [40, 120, 30], [200, 60, 40], [90, 90, 200]]) {
        // Standing still it is the plain negative, to within one of the twelve steps of light.
        shown('negative', null, color).forEach((value, i) => assert.ok(Math.abs(value - (255 - color[i])) <= 24, `${color}: ${value}`));
        for (const turn of [0, 4, 9]) assert.equal(new Set(shown('mono', turn, color)).size, 1, 'greys');
    }
    const green = [40, 120, 30], lights = new Set();
    for (let turn = 0; turn < 12; turn++) {
        const [red, g, blue] = shown('negative', turn, green);
        assert.ok(g <= red && g <= blue, 'green stays magenta');
        lights.add(red + g + blue);
    }
    assert.ok(lights.size >= 11, 'and its light moves');
});

test('a blend of two colours is the one Final Fantasy VI\'s Pixel Remaster draws, at any speed, weight and moment', () => {
    // Its shader: light = dot(rgb, luma); k = frac(time * speed + light); rgb += weight * (lerp(one, two, k) - rgb), clamped.
    const game = (color, { dark, light, speed, weight }, seconds) => {
        const rgb = color.map(value => value / 255), k = seconds * speed + rgb[0] * 0.22 + rgb[1] * 0.707 + rgb[2] * 0.071, part = k - Math.floor(k);
        return rgb.map((value, i) => 255 * Math.max(0, Math.min(1, value + weight * ((dark[i] + (light[i] - dark[i]) * part) / 255 - value))));
    };
    const blends = TF.PRESETS.filter(preset => preset.advanced.cycle?.colors === 'two');
    assert.deepEqual(blends.map(preset => preset.id), ['fireCycle', 'blizzardCycle', 'thunderCycle', 'poisonCycle', 'frozen', 'aboutToAct']);
    for (const { id, color, advanced } of blends) for (const scale of [1, 4]) {
        const player = TF.start(color, 40, { ...advanced, pulse: null }, scale);
        for (let frame = 0; frame < 39; frame++) {
            const flash = TF.step(player);
            for (const pixel of [[0, 0, 0], [255, 255, 255], [169, 144, 20], [59, 63, 200], [91, 180, 77]]) {
                const wanted = game(pixel, advanced.cycle, frame / 60);
                TF.applyToColor(pixel, flash).forEach((value, i) => assert.ok(Math.abs(value - wanted[i]) <= 1, `${id} x${scale} frame ${frame} ${pixel}: ${value}, not ${wanted[i]}`));
            }
        }
    }
    // Faded halfway, half as far from the target's own colours.
    const still = { mode: 'cycle', color: [0, 0, 0], two: { dark: [200, 0, 0], light: [200, 0, 0], weight: 1 }, turn: 0, strength: 0.5 };
    assert.deepEqual(TF.applyToColor([100, 100, 100], still), [150, 50, 50]);
});

test('a blend of two colours is stored with its own settings only, and only the same colours carry on', () => {
    const cycle = TF.normalize({ mode: 'cycle', cycle: { colors: 'two', dark: [300, -1, 'x'], speed: 99, weight: 9, step: 4 } }).cycle;
    assert.deepEqual(cycle, { colors: 'two', dark: [255, 0, 0], light: [72, 11, 0], speed: 30, weight: 4 });
    assert.equal(TF.normalizeCycle({ colors: 'two', speed: 0 }).speed, 0);
    assert.deepEqual(TF.normalizeCycle({ colors: 'ice', speed: 3, dark: [1, 2, 3] }), { colors: 'ice', step: 3 });
    const start = dark => TF.start([0, 0, 0, 255], 10, { mode: 'cycle', cycle: { colors: 'two', dark }, retrigger: 'extend' });
    const running = start([1, 2, 3]), same = start([1, 2, 3]), other = start([9, 2, 3]);
    assert.equal(TF.retrigger(running, other), other);
    assert.equal(TF.retrigger(running, same), running);
});

test('a cycle stays on each step its frames, can stand still, and keeps its place', () => {
    const turns = (player, frames) => Array.from({ length: frames }, () => TF.step(player).turn);
    const start = (cycle, duration = 60, scale = 1, more = {}) => TF.start([0, 0, 0, 255], duration, { mode: 'cycle', cycle, envelope: 'constant', ...more }, scale);
    assert.deepEqual(turns(start({ step: 2 }), 5), [0, 0, 1, 1, 2]);
    assert.deepEqual(turns(start({ step: 1 }, 10, 4), 9), [0, 0, 0, 0, 1, 1, 1, 1, 2], 'a sheet animation\'s step is four game frames');
    assert.equal(turns(start({ step: 1 }), 13).at(-1), 0, 'twelve steps are a whole turn');
    assert.deepEqual(new Set(turns(start({ step: 0 }), 20)), new Set([TF.RING_STILL]));
    assert.deepEqual(TF.normalize({ mode: 'cycle' }).cycle, { colors: 'physical', step: 3 });
    assert.equal(TF.normalize({ mode: 'invert', cycle: { step: 5 } }).cycle, null);
    const running = start({ step: 2 }, 10);
    turns(running, 6);
    assert.equal(TF.retrigger(running, start({ step: 2 }, 10, 1, { retrigger: 'extend' })), running);
    assert.deepEqual(turns(running, 2), [3, 3], 'a chained hit carries on turning');
    const ice = start({ colors: 'ice', step: 2 }, 10, 1, { retrigger: 'extend' });
    assert.equal(TF.retrigger(running, ice), ice, 'other colours take over');
});

test('strength: linear is the stock fade, and the rest keep to their shape', () => {
    const at = (advanced, age, duration = 12) => TF.strengthAt(TF.normalize(advanced), age, duration);
    let stock = 1;
    for (let d = 12, age = 1; d > 0; d--, age++) { stock *= (d - 1) / d; assert.ok(Math.abs(at({}, age) - stock) < 1e-9); }
    assert.equal(at({ envelope: 'constant' }, 11), 1);
    assert.equal(at({ envelope: 'constant' }, 12), 0, 'gone at its end');
    assert.deepEqual([0, 3, 6, 9].map(age => at({ envelope: 'steps' }, age)), [1, 0.75, 0.5, 0.25]);
    assert.equal(at({ envelope: 'constant', fadeIn: 4 }, 1), 0.25);
    const pulse = { envelope: 'constant', pulse: { period: 4, minimum: 0.2, waveform: 'square', count: 1 } };
    assert.deepEqual([0, 1, 2, 3, 4, 6].map(age => at(pulse, age)), [1, 1, 0.2, 0.2, 1, 1], 'one pulse, then steady');
    assert.ok(Math.abs(at({ envelope: 'constant', pulse: { period: 4, minimum: 0.2 } }, 2) - 0.2) < 1e-9);
});

test('only what differs from the stock flash is stored, and it comes back the same', () => {
    assert.equal(TF.pack(null), null);
    assert.equal(TF.pack({ mode: 'normal' }), null);
    assert.equal(TF.pack({ mode: 'nonsense', envelope: 'linear' }), null);
    assert.deepEqual(TF.pack({ mode: 'invert' }), { version: 1, mode: 'invert' });
    for (const preset of TF.PRESETS) {
        const stored = plain(TF.pack(preset.advanced));
        assert.deepEqual(TF.normalize(stored), TF.normalize(preset.advanced), preset.id);
        assert.deepEqual(plain(TF.pack(stored)), stored);
    }
});

// The engine gives every array a clone(); the stand-ins' arrays need it too.
Object.defineProperty(Array.prototype, 'clone', { configurable: true, value() { return this.slice(); } });

/** Real methods of the runtime's animation sprites on stand-in targets. */
function animationFixture() {
    const method = (owner, name) => {
        const start = sprites.indexOf(`${owner}.prototype.${name} = function(`);
        return sprites.slice(start, sprites.indexOf('\n};\n', start) + 4);
    };
    const context = vm.createContext({ ReactorTargetFlash: TF, AudioManager: {} });
    vm.runInContext(`
        function Sprite() {} Sprite.prototype.destroy = function() {};
        function Sprite_Animation() {} function Sprite_AnimationMV() {}
        Sprite_Animation.SceneLayer = { release() {} };
        ${method('Sprite_Animation', 'destroy')}${method('Sprite_AnimationMV', 'destroy')}
        ${method('Sprite_AnimationMV', 'startHiding')}${method('Sprite_AnimationMV', 'updateHiding')}
        ${method('Sprite_Animation', 'processFlashTimings')}${method('Sprite_Animation', 'updateFlash')}
        ${method('Sprite_AnimationMV', 'processTimingData')}${method('Sprite_AnimationMV', 'startFlash')}${method('Sprite_AnimationMV', 'updateFlash')}
        ${method('Sprite_AnimationMV', 'onEnd')}`, context);
    const target = () => ({
        blends: [], layers: [],
        setBlendColor(color) { this.blends.push([...color]); },
        setHitFlash(flash, owner) { const layer = this.layers.find(item => item.owner === owner); if (layer) layer.flash = flash; else this.layers.push({ owner, flash }); },
        clearHitFlash(owner) { this.layers = this.layers.filter(item => item.owner !== owner); },
        hitFlashOwner() { return this.layers.at(-1)?.owner || null; },
        show() {}
    });
    const play = (timings, targets) => Object.assign(new context.Sprite_Animation(), { _animation: { flashTimings: timings }, _targets: targets,
        _flashColor: [0, 0, 0, 0], _flashDuration: 0, _frameIndex: 0,
        tick() { this.processFlashTimings(); this._frameIndex++; this.updateFlash(); } });
    return { context, target, play };
}

test('a stock flash is still the stock flash', () => {
    const { target, play } = animationFixture(), one = target();
    const animation = play([{ frame: 0, color: [255, 0, 0, 200], duration: 4 }], [one]);
    for (let i = 0; i < 6; i++) animation.tick();
    assert.deepEqual(one.blends.map(color => Math.round(color[3])), [150, 100, 50, 0]);
    assert.equal(one.layers.length, 0);
});

test('a flash with a mode runs its length, ends by itself and holds the animation open until then', () => {
    const { target, play } = animationFixture(), one = target();
    const animation = play([{ frame: 1, color: [255, 240, 160, 255], duration: 4, advancedFlash: { mode: 'invert' } }], [one]);
    const seen = [];
    for (let i = 0; i < 6; i++) { animation.tick(); seen.push([one.layers[0]?.flash.strength ?? null, animation._flashDuration]); }
    assert.deepEqual(seen, [[null, 0], [0.75, 3], [0.5, 2], [0.25, 1], [null, 0], [null, 0]]);
    assert.equal(one.blends.length, 0, 'the blend colour is left to its owners');
});

test('a mode taking over from a stock flash leaves no colour behind, and the other way round', () => {
    const { target, play } = animationFixture(), one = target();
    const animation = play([{ frame: 0, color: [255, 0, 0, 200], duration: 8 }, { frame: 2, color: [0, 0, 0, 255], duration: 8, advancedFlash: { mode: 'invert' } },
        { frame: 4, color: [0, 0, 255, 200], duration: 2 }], [one]);
    for (let i = 0; i < 3; i++) animation.tick();
    assert.deepEqual(one.blends.at(-1), [0, 0, 0, 0]);
    assert.equal(one.layers.length, 1);
    for (let i = 0; i < 4; i++) animation.tick();
    assert.equal(one.layers.length, 0);
    assert.equal(one.blends.at(-1)[3], 0);
});

test('two animations on one target: each ends its own flash only', () => {
    const { target, play } = animationFixture(), one = target();
    const timing = (duration, retrigger) => [{ frame: 0, color: [1, 2, 3, 255], duration, advancedFlash: { mode: 'invert', envelope: 'constant', retrigger } }];
    const first = play(timing(10), [one]), second = play(timing(3), [one]);
    first.tick(); second.tick();
    assert.equal(one.hitFlashOwner(), second, 'the newer one shows');
    first.tick(); second.tick(); first.tick(); second.tick();
    assert.equal(one.hitFlashOwner(), first, 'and gives way to the older when it ends');
    const third = play(timing(5, 'extend'), [one]);
    const before = first._flashDuration;
    third.tick();
    assert.equal(first._flashDuration, before + 5, 'a chained hit lengthens the flash already running');
    assert.ok(!third._targetFlash);
    TF.endAnimation(first);
    assert.equal(one.layers.length, 0, 'an animation cut short takes its flash with it');
});

test('Extend hands the running cycle to the longer sheet without changing either wait', () => {
    const { context, target } = animationFixture(), one = target();
    const sheet = duration => Object.assign(new context.Sprite_AnimationMV(), {
        _targets: [one], _rate: 4, _animation: {frames: []}, _duration: duration, _flashDuration: 0
    });
    const first = sheet(2), second = sheet(24);
    const timing = { flashScope: 1, flashColor: [255,255,255,255], flashDuration: 3,
        advancedFlash: { mode: 'cycle', retrigger: 'extend' } };
    first.processTimingData(timing);
    const running = first._targetFlash;
    const previous = global.Graphics;
    try {
        global.Graphics = {frameCount: 99};
        first.updateFlash();
        second.processTimingData(timing);
        second.updateFlash();
        assert.equal(running.age, 1, 'the handoff tick advances only once');
        global.Graphics.frameCount++;
        second.updateFlash();
        assert.equal(running.age, 2);
    } finally {
        if (previous === undefined) delete global.Graphics;
        else global.Graphics = previous;
    }
    first.onEnd();
    assert.equal(one.hitFlashOwner(), second);
    assert.equal(second._targetFlash, running);
    assert.equal(running.total, 24);
    assert.equal(second._duration, 24);
    second.destroy();
    assert.equal(one.layers.length, 0);
});

test('cancelling stock effects respects other owners and the original hidden state', () => {
    const {context, target, play} = animationFixture(), one = target();
    one.hide = () => one._hidden = true;
    one.show = () => one._hidden = false;
    const first = play([{frame:0,scope:3,duration:5},{frame:0,color:[255,0,0,200],duration:5}], [one]);
    first.tick();
    const second = Object.assign(new context.Sprite_AnimationMV(), {_targets:[one]});
    second.startHiding(4);
    second.startFlash([0,255,0,200], 4);
    second.updateFlash();
    first.destroy();
    assert.equal(one._hidden, true);
    assert.deepEqual(one.blends.at(-1), [0,255,0,150]);
    second.destroy();
    assert.equal(one._hidden, false);
    assert.deepEqual(one.blends.at(-1), [0,0,0,0]);
    one.hide();
    const third = play([{frame:0,scope:3,duration:2}], [one]);
    third.tick(); third.tick();
    assert.equal(one._hidden, true);
});

test('a sheet animation counts in its own frames', () => {
    const { context, target } = animationFixture(), one = target();
    const animation = Object.assign(new context.Sprite_AnimationMV(), { _targets: [one], _rate: 4, _flashColor: [0, 0, 0, 0], _flashDuration: 0 });
    animation.processTimingData({ frame: 0, flashScope: 1, flashColor: [255, 255, 255, 255], flashDuration: 3,
        advancedFlash: { mode: 'invert', envelope: 'constant', pulse: { period: 2, minimum: 0, waveform: 'square' } } });
    const seen = [];
    for (let i = 0; i < 12; i++) { animation.updateFlash(); seen.push(one.layers[0]?.flash.strength ?? null); }
    assert.deepEqual(seen, [1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, null], 'a pulse of two animation frames is eight game frames');
    animation.processTimingData({ frame: 0, flashScope: 1, flashColor: [255, 255, 255, 255], flashDuration: 3, advancedFlash: { mode: 'invert' } });
    animation.updateFlash();
    animation.onEnd();
    assert.equal(one.layers.length, 0);
});

test('a target that can only blend gets the colour faded, and what waits on it ends', () => {
    const { play } = animationFixture(), blends = [];
    const animation = play([{ frame: 0, color: [10, 20, 30, 255], duration: 2, advancedFlash: { mode: 'ramp' } }], [{ setBlendColor: color => blends.push(color) }]);
    animation.tick(); animation.tick();
    assert.deepEqual(blends, [[10, 20, 30, 127.5], [0, 0, 0, 0]]);
});

/** The sprite half of the module on a stand-in Sprite, as the runtime's: a colour filter made when first needed. */
function spriteFixture() {
    const context = vm.createContext({ console });
    vm.runInContext(`globalThis.PIXI = { defaultFilterVert: 'v', GlProgram: { from: options => options },
            Filter: class { constructor(options) { this.resources = { rrFlash: { updates: 0, update() { this.updates++; }, uniforms: {} } };
                for (const [name, uniform] of Object.entries(options.resources.rrFlash)) this.resources.rrFlash.uniforms[name] = uniform.value; } } };
        globalThis.ColorFilter = class { constructor() { this.matrix = null; this._blendColor = [0, 0, 0, 0]; } setHitFlash(matrix) { this.matrix = matrix; }
            setBlendMoved(moved) { this.moved = moved; } setBlendColor(color) { this._blendColor = [...color]; this.moved?.(); } };
        globalThis.Sprite = function() { this.filters = null; this._colorFilter = null; this.blendMode = 'normal'; };
        Sprite.prototype.update = function() {};
        Sprite.prototype._createColorFilter = function() { this._colorFilter = new ColorFilter(); this.filters = [...(this.filters || []), this._colorFilter]; };
        Sprite.prototype._updateColorFilter = function() { if (!this._colorFilter) this._createColorFilter(); };`, context);
    vm.runInContext(read('runtime', 'reactor_target_flash.js'), context);
    return context;
}

test('a sprite shows its newest flash, plays one given a length, and is as it was afterwards', () => {
    const { Sprite } = spriteFixture(), sprite = new Sprite();
    sprite.update();
    assert.equal(sprite.filters, null, 'a sprite never flashed gets no filter');
    assert.equal(sprite.getHitFlash(), null);
    sprite.setHitFlash({ mode: 'invert', color: [255, 255, 255], intensity: 0.5 });
    assert.equal(sprite.filters.length, 1, 'a matrix mode uses the sprite\'s own pass');
    assert.equal(sprite._colorFilter.matrix[0], 0);
    sprite.setHitFlash({ mode: 'ramp', duration: 2, envelope: 'constant' }, 'other');
    assert.equal(sprite.hitFlashOwner(), 'other');
    assert.equal(sprite._colorFilter.matrix, null);
    assert.equal(sprite.filters.length, 2);
    assert.equal(sprite.filters[0], sprite._colorFilter);
    sprite.update(); sprite.update();
    assert.equal(sprite.getHitFlash().strength, 0.5, 'the one under it is still there');
    assert.equal(sprite.filters.length, 1);
    sprite.clearHitFlash('nobody');
    assert.ok(sprite.getHitFlash());
    sprite.clearHitFlash();
    assert.equal(sprite.getHitFlash(), null);
    assert.equal(sprite._colorFilter.matrix, null);
});

test('a cycle held by a script turns until it is cleared, and the shader gets the ring the preview draws', () => {
    const { Sprite, ReactorTargetFlash: game } = spriteFixture(), sprite = new Sprite();
    sprite.setHitFlash({ mode: 'cycle', cycle: { colors: 'ice', step: 1 } });
    const seen = [];
    for (let i = 0; i < 14; i++) { sprite.update(); seen.push(sprite.getHitFlash().turn); }
    assert.deepEqual(seen.slice(10), [10, 11, 0, 1]);
    assert.equal(sprite.getHitFlash().strength, 1);
    const { uStops, uCount } = sprite.filters[0].resources.rrFlash.uniforms, flash = sprite.getHitFlash();
    assert.equal(uCount, 0);
    for (const [, index] of read('runtime', 'reactor_target_flash.js').matchAll(/(?<!uniforms\.)uStops\[([^\]$]+)\]\.(?:rgb|a)/g))
        assert.match(index, /^(\d+|i|i - 1)$/, 'a shader that indexes by anything but its loop does not compile in the game');
    for (let band = 0; band < 12; band++) game.ringColor(flash.ring, flash.turn, (band + 0.5) / 12)
        .forEach((value, c) => assert.ok(Math.abs(uStops[band * 4 + c] * 255 - value) < 0.01));
    assert.equal(sprite.filters[0].resources.rrFlash.uniforms.uKeepHue, 0);
    sprite.setHitFlash({ mode: 'cycle', cycle: { colors: 'negative' } });
    assert.equal(sprite.filters[0].resources.rrFlash.uniforms.uKeepHue, 1);
    sprite.setHitFlash({ mode: 'cycle', cycle: { colors: 'two', dark: [255, 0, 0], light: [0, 0, 255], speed: 3, weight: 2 }, intensity: 0.5 });
    for (let i = 0; i < 6; i++) sprite.update();
    const two = sprite.filters[0].resources.rrFlash.uniforms;
    assert.equal(two.uCount, -1);
    assert.equal(two.uAmount, 1, 'half of a weight of two');
    assert.equal(two.uKeepHue, 0);
    [1, 0, 0, 0.25, 0, 0, 1].forEach((value, i) => assert.ok(Math.abs(two.uStops[i] - value) < 1e-6, 'held, it slides: a quarter of the way after five frames at three a second'));
    sprite.setHitFlash({ mode: 'ramp' });
    assert.equal(sprite.filters[0].resources.rrFlash.uniforms.uKeepHue, 0);
    assert.equal(sprite.filters[0].resources.rrFlash.uniforms.uCount, 6, 'the same pass serves a ramp');
    sprite.clearHitFlash();
    assert.equal(sprite.filters.length, 0);
});

test('a battler keeps the flash of its state under every other, until the state goes', () => {
    const context = spriteFixture(), { Sprite, ReactorTargetFlash: game } = context, sprite = new Sprite();
    const flash = (color, advancedFlash) => ({ color, advancedFlash });
    const frozen = flash([40, 40, 200, 255], { mode: 'cycle', cycle: { colors: 'two', dark: [40, 40, 200], light: [226, 221, 208], speed: 0 } });
    const weak = { id: 1, priority: 10, rrFlash: flash([0, 255, 0, 128]) }, strong = { id: 2, priority: 90, rrFlash: frozen }, plain = { id: 3, priority: 99 };
    let asked = 0, states = [];
    sprite._battler = { states() { asked++; return states; } };
    const tick = () => { sprite.update(); game.updateState(sprite); };
    context.$dataStates = [null, plain];
    states = [plain];
    tick();
    assert.equal(asked, 0, 'a game without such a state looks at no battler');
    assert.equal(sprite.filters, null);
    context.$dataStates = [null, weak, strong, plain];
    states = [weak, plain, strong];
    tick();
    assert.equal(sprite.hitFlashOwner(), 'state');
    assert.equal(sprite.getHitFlash().two.dark[2], 200, 'the first by priority, in whatever order they come');
    assert.equal(sprite.hitFlashBlendColor()[3], 127.5, 'a model under it is still to be seen');
    const entry = sprite._hitFlashes[0];
    sprite.setHitFlash({ mode: 'invert', duration: 2, envelope: 'constant' }, 'hit');
    tick();
    assert.equal(sprite.getHitFlash().mode, 'invert', 'a hit shows over it');
    tick();
    assert.equal(sprite.hitFlashOwner(), 'state', 'and gives way to it again');
    assert.equal(sprite._hitFlashes[0], entry, 'it was never begun anew');
    // Added while another flash runs, it still goes under.
    states = [];
    tick();
    assert.equal(sprite.getHitFlash(), null);
    sprite.setHitFlash({ mode: 'invert', duration: 5 }, 'hit');
    states = [weak];
    tick();
    assert.equal(sprite.hitFlashOwner(), 'hit');
    sprite.clearHitFlash('hit');
    assert.deepEqual([sprite.getHitFlash().mode, Math.round(sprite.getHitFlash().strength * 255)], ['normal', 128]);
    sprite.clearHitFlash(null);
    tick();
    assert.equal(sprite.hitFlashOwner(), 'state', 'a script that clears every flash does not take the state\'s');
    // One that pulses does so for as long as it lasts.
    weak.rrFlash = flash([0, 255, 0, 255], { pulse: { period: 4, minimum: 0, waveform: 'square' } });
    const seen = [];
    for (let i = 0; i < 9; i++) { tick(); seen.push(sprite.getHitFlash().strength); }
    assert.deepEqual(seen, [1, 1, 0, 0, 1, 1, 0, 0, 1]);
});

test('a hit on a battler in a state\'s colours shows over them, the stock flash too', () => {
    const context = spriteFixture(), { Sprite } = context, sprite = new Sprite(), glow = { glow: true };
    const frozen = { mode: 'cycle', cycle: { colors: 'two', dark: [40, 40, 200], light: [226, 221, 208], speed: 0 }, duration: 0, lasting: true };
    sprite.filters = [glow];
    sprite.setHitFlash(frozen, 'state');
    const state = sprite._stateFlashFilter, names = () => sprite.filters.map(item => item === state ? 'state' : item === glow ? 'glow' : item === sprite._colorFilter ? 'own' : item === sprite._hitFlashFilter ? 'lookup' : 'over').join(' ');
    assert.equal(names(), 'state glow');
    // The sprite's own pass, made later, still comes before it.
    sprite._createColorFilter();
    assert.equal(names(), 'glow own state');
    sprite._colorFilter.setBlendColor([255, 255, 255, 170]);
    assert.equal(names(), 'glow own state over', 'the stock flash moves above the state');
    assert.equal(typeof sprite._colorFilter.moved, 'function', 'and is not drawn under it as well');
    assert.deepEqual([...sprite._overStateFilter._blendColor], [255, 255, 255, 170]);
    sprite._colorFilter.setBlendColor([255, 255, 255, 0]);
    assert.equal(names(), 'glow own state');
    sprite.setHitFlash({ mode: 'invert', duration: 2, envelope: 'constant' }, 'hit');
    assert.equal(names(), 'glow own state over');
    assert.equal(sprite._overStateFilter.matrix[0], -1);
    assert.equal(sprite._colorFilter.matrix, null);
    sprite.setHitFlash({ mode: 'cycle', cycle: { colors: 'fire' }, duration: 2, envelope: 'constant' }, 'hit');
    assert.equal(names(), 'glow own state lookup');
    sprite.update(); sprite.update();
    assert.equal(names(), 'glow own state');
    sprite._colorFilter.setBlendColor([255, 0, 0, 90]);
    sprite.clearHitFlash('state');
    assert.equal(names(), 'glow own', 'and back below once the state is gone');
    assert.equal(sprite._colorFilter.moved, null);
    assert.deepEqual([...sprite._colorFilter._blendColor], [255, 0, 0, 90]);
});

test('an enemy about to act flashes as the project says, or in the stock white', () => {
    const names = ['startEffect', 'startWhiten', 'updateEffect', 'updateWhiten', 'revertToNormal', 'isEffecting'];
    const run = system => {
        const context = spriteFixture();
        context.$dataSystem = system;
        vm.runInContext(`globalThis.Sprite_Enemy = function() { Sprite.call(this); this.blends = []; this._effectDuration = 0; this._effectType = null; };
            Sprite_Enemy.prototype = Object.create(Sprite.prototype);
            Object.assign(Sprite_Enemy.prototype, { destroyParticleCollapse() {}, setupEffect() {}, startCollapse() { this._effectDuration = 3; }, updateCollapse() {}, setBlendColor(color) { this.blends.push(color[3]); } });
            ${names.map(name => { const start = sprites.indexOf(`Sprite_Enemy.prototype.${name} = function(`); return sprites.slice(start, sprites.indexOf('\n};\n', start) + 4); }).join('')}`, context);
        const enemy = new context.Sprite_Enemy();
        enemy.startEffect('whiten');
        return { enemy, frame() { enemy.update(); enemy.updateEffect(); return enemy.getHitFlash()?.strength ?? null; } };
    };
    for (const system of [{}, { rrEnemyActFlash: null }, { rrEnemyActFlash: { color: [1, 2, 3, 255], duration: 0 } }]) {
        const { enemy, frame } = run(system);
        for (let i = 0; i < 16; i++) { assert.equal(enemy.isEffecting(), true); assert.equal(frame(), null); }
        assert.equal(enemy.isEffecting(), false);
        assert.deepEqual([...enemy.blends], [0, 120, 112, 104, 96, 88, 80, 72, 64, 56, 48, 40, 32, 24, 16, 8, 0], 'the stock white');
    }
    const preset = TF.PRESETS.find(item => item.id === 'aboutToAct');
    const own = () => run({ rrEnemyActFlash: { color: preset.color, duration: preset.duration, advancedFlash: TF.pack(preset.advanced) } });
    const { enemy, frame } = own();
    const seen = Array.from({ length: 24 }, () => { assert.equal(enemy.isEffecting(), true, 'the battle waits for it'); return frame(); });
    assert.equal(seen.map(value => value === null ? '-' : value).join(''), '111110000001111110000' + '00-');
    assert.equal(enemy.isEffecting(), false);
    assert.deepEqual([...enemy.blends], [0], 'and no white');
    const cut = own();
    cut.frame();
    cut.enemy.startEffect('collapse');
    assert.equal(cut.enemy.getHitFlash(), null, 'felled in the middle of it, the flash goes');
});

test('a battler whose colours a plugin moved to an inner sprite is flashed there', () => {
    const { Sprite } = spriteFixture(), battler = new Sprite(), inner = new Sprite();
    battler._distortionSprite = inner;
    battler._updateColorFilter = () => { if (!inner._colorFilter) inner._createColorFilter(); };
    battler.setHitFlash({ mode: 'invert' });
    assert.equal(battler.filters, null, 'its shadow and icons are left alone');
    assert.equal(inner._colorFilter.matrix[0], -1);
    battler.setHitFlash({ mode: 'ramp' });
    assert.equal(inner.filters.length, 2);
    battler.clearHitFlash();
    assert.deepEqual([...inner.filters], [inner._colorFilter]);
    assert.equal(inner._colorFilter.matrix, null);
});

/** The shipped editor class with the shared maths beside it. */
function loadEditor() {
    const sandbox = { console: { debug() {}, warn() {}, log() {} }, require, window: {}, ReactorTargetFlash: TF,
        document: { createElement: () => ({ style: {}, appendChild() {} }), getElementById: () => null }, rrEscapeHtml: String };
    const Editor = vm.runInNewContext(`${read('editor', 'src', 'database', 'DatabaseAnimationEditor.js')}\nDatabaseAnimationEditor;`, sandbox);
    return { Editor, editor: Object.create(Editor.prototype) };
}
const advancedFlash = { version: 1, mode: 'ramp', pulse: { period: 6, minimum: 0.3, waveform: 'sine' }, ramp: [[0, 255, 255, 255], [1, 0, 0, 0]] };

test('editor: rows, copy and paste, and both conversions keep the mode; a stock timing gains nothing', () => {
    const { Editor, editor } = loadEditor();
    const effect = () => ({ id: 1, effectName: 'Hit', soundTimings: [], flashTimings: [
        { frame: 2, color: [1, 2, 3, 4], duration: 9, advancedFlash }, { frame: 5, color: [5, 6, 7, 8], duration: 3 }] });
    const animation = effect();
    const [first, second] = editor._collectMergedTimings(animation);
    assert.deepEqual(plain(first.advancedFlash), advancedFlash);
    assert.equal('advancedFlash' in second, false);
    editor._appendTiming(animation, plain(first));
    editor._appendTiming(animation, plain(second));
    assert.deepEqual(plain(animation.flashTimings.slice(2)), plain(effect().flashTimings));

    const converted = effect();
    Editor.convertAnimationFormat(converted, 'mv');
    assert.deepEqual(plain(converted.timings.map(timing => timing.advancedFlash ?? null)), [advancedFlash, null]);
    assert.equal('advancedFlash' in converted.timings[1], false);
    Editor.convertAnimationFormat(converted, 'effekseer');
    assert.deepEqual(plain(converted.flashTimings), plain(effect().flashTimings));
});

for (const own of [{}, { mode: 'cycle', cycle: { colors: 'physical', step: 2 } }, { mode: 'cycle', cycle: { colors: 'two', speed: -3 } }]) test(`editor: the preview's ${own.cycle?.colors || 'ramp'} is the game's, frame for frame, however the frame was reached`, () => {
    const { target, play } = animationFixture(), { editor } = loadEditor(), one = target();
    const timing = { frame: 0, color: [255, 240, 160, 220], duration: 14, advancedFlash: { ...advancedFlash, fadeIn: 3, ...own } };
    const animation = play([timing], [one]);
    editor._resetPreviewFlash();
    for (let frame = 0; frame < 16; frame++) {
        animation.tick();
        if (frame === 0) editor._firePreviewFlashTiming({ flashScope: 1, flashColor: timing.color, flashDuration: timing.duration, advancedFlash: timing.advancedFlash }, 1);
        editor._stepPreviewFlash();
        const mode = editor._previewFlash.targetMode;
        assert.equal(mode ? TF.current(mode).strength : null, one.layers[0]?.flash.strength ?? null, `frame ${frame}`);
        assert.equal(mode ? TF.current(mode).turn : undefined, one.layers[0]?.flash.turn);
        assert.equal(editor._previewFlashActive(), animation._flashDuration > 0);
    }
    // A sheet animation stopped on a later frame shows the flash that began earlier.
    const sheet = { frames: [[], [], [], []], timings: [{ frame: 0, flashScope: 1, flashColor: [0, 0, 0, 255], flashDuration: 4, advancedFlash: { mode: 'invert' } }] };
    editor._seedSpritePreviewFlash(sheet, 2);
    assert.equal(TF.current(editor._previewFlash.targetMode).strength, 0.5);
});

test('the presets\' names and the section\'s words are in every language', () => {
    const sandbox = { globalThis: null, console }; sandbox.globalThis = sandbox;
    vm.runInNewContext(read('editor', 'src', 'I18nReviewedTranslations.js'), sandbox);
    const text = sandbox.RR_REVIEWED_TRANSLATIONS.text;
    assert.equal(Object.keys(text).length, 17);
    for (const [locale, words] of Object.entries(text)) for (const preset of TF.PRESETS) assert.ok(words[preset.label], `${locale}: ${preset.label}`);
    // What the two buttons hand the dialog, which the source audit does not see.
    const handed = ['DatabaseSystem1Editor.js', 'DatabaseStateEditor.js'].flatMap(file => [...read('editor', 'src', 'database', file).matchAll(/TargetFlashDialog\.button\(([\s\S]*?)get:/g)]
        .flatMap(([, options]) => [...options.matchAll(/(title|none|help): '([^']+)'/g)].map(match => match[2])));
    assert.equal(handed.length, 6);
    const labels = [...read('editor', 'src', 'database', 'TargetFlashDialog.js').matchAll(/field\('([^']+)'/g)].map(match => match[1]);
    assert.equal(labels.length, 3);
    handed.push(...labels);
    for (const [locale, words] of Object.entries(text)) for (const phrase of handed) if (phrase !== 'None') assert.ok(words[phrase], `${locale}: ${phrase}`);
});

test('static lasting flashes (such as Frozen) hold without a per-frame player, and TargetFlash helpers guard malformed input', () => {
    const { Sprite } = spriteFixture();
    const frozen = TF.PRESETS.find(preset => preset.id === 'frozen');
    const sprite = new Sprite();
    sprite.setHitFlash({ ...TF.options({ color: frozen.color, duration: 0, advancedFlash: frozen.advanced }), duration: 0, lasting: true }, 'state');
    assert.equal(sprite._hitFlashes.length, 1);
    assert.equal(sprite._hitFlashes[0].player, null, 'static Frozen state flash should not step every frame');
    assert.equal(sprite._hitFlashes[0].flash.lasting, true);
    assert.ok(sprite._hitFlashes[0].flash.two);

    // Moving lasting flashes still step per frame.
    const poison = TF.PRESETS.find(preset => preset.id === 'poisonCycle');
    const moving = new Sprite();
    moving.setHitFlash({ ...TF.options({ color: poison.color, duration: 0, advancedFlash: poison.advanced }), duration: 0, lasting: true }, 'state');
    assert.ok(moving._hitFlashes[0].player, 'moving Poison Cycle state flash should keep a player');
    assert.equal(moving._hitFlashes[0].flash.lasting, true);

    // TargetFlashSection.hex rounds floats and TargetFlashDialog.swatches tolerates missing color arrays.
    const sandbox = { window: {}, console, ReactorTargetFlash: TF };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(read('editor', 'src', 'database', 'TargetFlashSection.js'), sandbox);
    vm.runInNewContext(read('editor', 'src', 'database', 'TargetFlashDialog.js'), sandbox);
    assert.equal(sandbox.window.TargetFlashSection.hex([12.4, 255.8, -3]), '#0cff00');
    assert.deepEqual(JSON.parse(JSON.stringify(sandbox.window.TargetFlashDialog.swatches({ color: null }))), [[255, 255, 255]]);
});
