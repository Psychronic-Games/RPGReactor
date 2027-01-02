/**
 * Fit Animations to Target: the size the game gives an animation from the height of the enemy it plays on
 * (Sprite_Animation.reactorFitScale), what is left alone, and the editor's tick, settings and preview. Off by default.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const sprites = read('runtime/reactor_sprites.js');
globalThis.ReactorFeatures = require('../src/ReactorFeatures.js');
const Fit = require('../src/database/AnimationFitField.js');

/** The game's own functions, from the 3D factor to the effect's geometry and the sheet animation's update, on stand-in sprites. */
function game(system = {}) {
    const cut = (from, to) => sprites.slice(sprites.indexOf(from), sprites.indexOf(to, sprites.indexOf(from)));
    const context = vm.createContext({ console, $dataSystem: { rrFeatures: { animationFit: true }, ...system } });
    vm.runInContext(read('runtime/reactor_features.js'), context);
    vm.runInContext(`
        function Sprite_Enemy(height, extra) { this.height = height; this.scale = { x: 1, y: 1 }; Object.assign(this, extra); }
        function Sprite_Actor(height) { this.height = height; this.scale = { x: 1, y: 1 }; }
        function Sprite_Animation(animation, targets) {
            this._animation = { scale: 100, speed: 100, rotation: { x: 0, y: 0, z: 0 }, ...animation };
            this._targets = targets;
            this._handle = { setLocation() {}, setRotation() {}, setSpeed() {}, setScale: x => { this.drawn = x; } };
        }
        function Sprite_AnimationMV(animation, targets) { this._animation = { frames: [], position: 1, ...animation }; this._targets = targets; this.scale = { x: 1, y: 1 }; }
        Sprite_AnimationMV.prototype.update = function() {};
        ${cut('Sprite_Animation.prototype.reactor3DScale = function', '// Target position in overlay-canvas pixels')}
        ${cut('Sprite_Animation.prototype.forEachEffectHandle = function', '\n//---')}
        ${cut('Sprite_AnimationMV.prototype.reactor3DScale = ', 'Sprite_AnimationMV.prototype.processTimingData = ')}
        const effect = (animation, targets) => { const s = new Sprite_Animation(animation, targets); s.updateEffectGeometry(); return s.drawn * (s._reactorFit || 1); };
        const sheet = (animation, targets) => { const s = new Sprite_AnimationMV(animation, targets); s.update(); return s.scale.y; };
    `, context);
    return code => vm.runInContext(code, context);
}

test('a ticked animation is drawn at its own Scale times the enemy height over the reference, between the limits', () => {
    const run = game();
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(128)])'), 1);
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(256)])'), 2);
    assert.equal(run('effect({ rrFitTarget: true, scale: 150 }, [new Sprite_Enemy(256)])'), 3);
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(20)])'), 0.5);
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(2000)])'), 4);
    assert.equal(run('sheet({ rrFitTarget: true }, [new Sprite_Enemy(192)])'), 1.5);
    const own = game({ rrAnimationFit: { reference: 200, min: 80, max: 120 } });
    assert.equal(own('effect({ rrFitTarget: true }, [new Sprite_Enemy(220)])'), 1.1);
    assert.equal(own('effect({ rrFitTarget: true }, [new Sprite_Enemy(20)])'), 0.8);
    assert.equal(own('effect({ rrFitTarget: true }, [new Sprite_Enemy(2000)])'), 1.2);
});

test('nothing else is resized: feature off, not ticked, the whole screen, an actor, a point of the screen, no picture yet', () => {
    const run = game();
    const tall = 'new Sprite_Enemy(512)';
    assert.equal(run(`effect({}, [${tall}])`), 1);
    assert.equal(run(`effect({ rrFitTarget: true, displayType: 2 }, [${tall}])`), 1);
    assert.equal(run(`sheet({ rrFitTarget: true, position: 3 }, [${tall}])`), 1);
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Actor(512)])'), 1);
    assert.equal(run('effect({ rrFitTarget: true }, [{ height: 512 }])'), 1);
    assert.equal(run('effect({ rrFitTarget: true }, [])'), 1);
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(1)])'), 1);
    const off = game({ rrFeatures: {} });
    assert.equal(off(`effect({ rrFitTarget: true }, [${tall}])`), 1);
    assert.equal(off(`sheet({ rrFitTarget: true }, [${tall}])`), 1);
    assert.equal(game({ rrAnimationFit: { actors: true } })('effect({ rrFitTarget: true }, [new Sprite_Actor(64)])'), 0.5);
});

test('a fitted effect is the same picture, bigger, at every depth, and its square covers the screen', () => {
    const B = require('../../runtime/reactor_battle_data.js');
    // Where a point of the effect lands on the screen: camera 10 back, row-vector matrices as Effekseer takes them.
    const land = (m, rect, [x, y, z]) => {
        const d = z - 10, w = d * m[11] + m[15];
        return [rect.x + rect.side / 2 * (1 + (x * m[0] + d * m[8] + m[12]) / w), rect.y + rect.side / 2 * (1 + (y * m[5] + d * m[9] + m[13]) / w)];
    };
    for (const [w, h] of [[1280, 800], [1920, 1080], [816, 624], [2560, 1080]]) {
        for (const [cx, cy] of [[w - 100, 200], [60, h - 40], [w / 2, h / 2]]) {
            for (const flip of [1, -1]) {
                for (const zoom of [0, 0.5, 1, 2.25, 4]) {
                    const side = h * 2, bounds = { x: 30, y: 20, w, h };
                    const start = { x: cx + 30 - h, y: cy + 20 - h, side }, rect = { ...start };
                    const plain = B.effekseerProjection(side, side, h), fitted = plain.slice();
                    plain[5] *= flip; fitted[5] *= flip;
                    B.effekseerFit(fitted, rect, zoom, bounds);
                    for (const point of [[0, 0, 0], [3, -2, 0], [-4, 5, 6], [1, 2, -20], [0.2, 0.1, 9.5]]) {
                        const at = land(plain, start, point), got = land(fitted, rect, point);
                        for (const [i, c] of [cx + 30, cy + 20].entries()) {
                            assert.ok(Math.abs(got[i] - (c + (at[i] - c) * (zoom || 1))) < 1e-6, `${w}x${h} at ${cx}, ${cy} x${zoom}: ${got} for ${at}`);
                        }
                    }
                    assert.equal(rect.side, side, 'no bigger square');
                    if (!zoom) assert.deepEqual([rect, fitted], [start, plain], 'an effect that is not fitted stays as it was');
                    else {
                        assert.ok(rect.y <= 20 && rect.y + side >= 20 + h);
                        if (w <= side) assert.ok(rect.x <= 30 && rect.x + side >= 30 + w);
                        else assert.ok(rect.x >= 30 && rect.x + side <= 30 + w, 'a wider screen: all of the square on it');
                    }
                }
            }
        }
    }
});

test('every draw of an effect uses the fit: in the scene, and on the overlay with its viewport and projection together', () => {
    const scene = sprites.slice(sprites.indexOf('    drawHandles(gl'), sprites.indexOf("    /** One animation's draw"));
    assert.ok(scene.indexOf('effekseerFit(projection, rect, sprite._reactorFit') < scene.indexOf('this.captureBackground('), 'before the backdrop is copied');
    const cut = (from, to) => sprites.slice(sprites.indexOf(from), sprites.indexOf(to, sprites.indexOf(from)));
    const context = vm.createContext({ ReactorBattleData: require('../../runtime/reactor_battle_data.js') });
    vm.runInContext(`
        let sent = null, port = null;
        const Graphics = { _effekseerCanvas: { width: 1280, height: 800 }, _effekseerGL: { viewport: (...v) => { port = v; } },
            effekseer: { setProjectionMatrix: m => { sent = m; } } };
        function Sprite_Animation() {}
        Sprite_Animation.prototype.effekseerScreenPosition = () => ({ x: 964, y: 500 });
        ${cut('Sprite_Animation.effekseerViewportSide = ', 'Sprite_Animation.prototype.targetPosition = ')}
        const draw = fit => { const s = new Sprite_Animation(); s._reactorFit = fit; s.setProjectionMatrix({}); s.setViewport({}); return [port, sent]; };
    `, context);
    const plain = JSON.parse(JSON.stringify(vm.runInContext('draw(0)', context)));
    // An effect that is not fitted keeps its size, and its square slides over the screen too: nothing is cut at x 164.
    assert.deepEqual(plain[0], [0, -500, 1600, 1600]);
    assert.equal(plain[1][0], 4096 / 1600);
    assert.ok(Math.abs((-10 * plain[1][8] + plain[1][12]) / (-10 * plain[1][11] + plain[1][15]) - 164 / 800) < 1e-12, 'its middle still on the target');
    const [port, matrix] = JSON.parse(JSON.stringify(vm.runInContext('draw(2)', context)));
    assert.deepEqual(port, [0, -500, 1600, 1600]);
    assert.equal(matrix[0], plain[1][0] * 2);
    assert.ok(Math.abs((-10 * matrix[8] + matrix[12]) / (-10 * matrix[11] + matrix[15]) - 164 / 800) < 1e-12, 'its middle still on the target');
});

test('the height is the enemy as drawn: several average, one scaled or grown counts so, a sinking boss as its whole picture', () => {
    const run = game();
    assert.equal(run('effect({ rrFitTarget: true, displayType: 1 }, [new Sprite_Enemy(128), new Sprite_Enemy(384)])'), 2);
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(128, { scale: { x: -2, y: 2 } })])'), 2);
    // VisuStella's Battle Core grows a sprite inside the battler's.
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(128, { mainSpriteHeight() { return this.height * 3; } })])'), 3);
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(10, { _effectType: "bossCollapse", bitmap: { height: 256 } })])'), 2);
});

test("it multiplies the 3D map's factor, and a plugin that wraps that factor can leave the engine's alone", () => {
    const run = game();
    run(`Sprite_Enemy.prototype.reactor3DScale = () => ({ x: 1, y: 1.5 });`);
    assert.equal(run('effect({ rrFitTarget: true }, [new Sprite_Enemy(256)])'), 3);
    const plugin = game();
    plugin(`{ const base = Sprite_Animation.prototype.reactor3DScale;
        Sprite_Animation.prototype.reactor3DScale = function() { return base.call(this) * (this.reactorFitsTarget() ? 1 : 2); }; }`);
    assert.equal(plugin('effect({ rrFitTarget: true }, [new Sprite_Enemy(256)])'), 2);
    assert.equal(plugin('effect({}, [new Sprite_Enemy(256)])'), 2);
});

test('actors can have a reference height of their own; until then they use the enemies\'', () => {
    const of = rrAnimationFit => game({ rrAnimationFit: { actors: true, ...rrAnimationFit } });
    assert.equal(of({ reference: 200 })('effect({ rrFitTarget: true }, [new Sprite_Actor(200)])'), 1, 'a project from before keeps its sizes');
    const own = of({ reference: 200, actorReference: 64 });
    assert.equal(own('effect({ rrFitTarget: true }, [new Sprite_Actor(64)])'), 1);
    assert.equal(own('sheet({ rrFitTarget: true }, [new Sprite_Actor(128)])'), 2);
    assert.equal(own('effect({ rrFitTarget: true }, [new Sprite_Enemy(200)])'), 1, 'enemies keep theirs');
    assert.equal(own('effect({ rrFitTarget: true }, [new Sprite_Actor(6400)])'), 4, 'the limits are shared');
    assert.equal(own('effect({ rrFitTarget: true, displayType: 1 }, [new Sprite_Enemy(200), new Sprite_Actor(192)])'), 2, 'the average of x1 and x3');
    assert.equal(game({ rrAnimationFit: { actorReference: 64 } })('effect({ rrFitTarget: true }, [new Sprite_Actor(256)])'), 1, 'actors not fitted');
    const system = {};
    assert.equal(Fit.store(system, 'actorReference', '128'), false);
    Fit.store(system, 'actorReference', '64');
    Fit.store(system, 'reference', '200');
    assert.deepEqual(system, { rrAnimationFit: { actorReference: 64, reference: 200 } });
    Fit.store(system, 'actorReference', '');
    assert.deepEqual(system, { rrAnimationFit: { reference: 200 } }, 'emptied, it follows Reference Height again');
});

test('the editor and the game agree on defaults, stored settings and the size given', () => {
    const plain = value => JSON.parse(JSON.stringify(value));
    assert.deepEqual(plain(game()('Sprite_Animation.FIT_DEFAULTS')), Fit.DEFAULTS);
    for (const rrAnimationFit of [undefined, {}, { reference: 96 }, { min: 200, max: 100 }, { reference: 0, min: 'x' }, { actors: true }, { actors: true, actorReference: 48 }, { reference: 90, actorReference: 0 }]) {
        const system = { rrFeatures: { animationFit: true }, ...(rrAnimationFit ? { rrAnimationFit } : {}) };
        const run = game(system);
        assert.deepEqual(plain(run('Sprite_Animation.fitSettings()')), Fit.settings(system));
        for (const height of [10, 100, 333, 5000]) {
            assert.equal(run(`effect({ rrFitTarget: true }, [new Sprite_Enemy(${height})])`), Fit.scaleFor({ rrFitTarget: true }, system, height));
        }
    }
    const on = { rrFeatures: { animationFit: true } };
    assert.equal(Fit.scaleFor({ rrFitTarget: true, displayType: 2 }, on, 512), 1);
    assert.equal(Fit.scaleFor({ rrFitTarget: true, frames: [], position: 3 }, on, 512), 1);
    assert.equal(Fit.scaleFor({ rrFitTarget: true }, on, undefined), 1);
    assert.equal(Fit.scaleFor({ rrFitTarget: true }, {}, 512), 1);
    assert.equal(ReactorFeatures.on('animationFit', {}), false, 'off by default');
});

test('settings are stored only while they differ from the default, and kept within their limits', () => {
    const system = {};
    assert.equal(Fit.store(system, 'reference', '128'), false);
    assert.deepEqual(system, {});
    assert.equal(Fit.store(system, 'reference', '200'), true);
    assert.equal(Fit.store(system, 'actors', true), true);
    assert.deepEqual(system, { rrAnimationFit: { reference: 200, actors: true } });
    assert.equal(Fit.store(system, 'max', '999999'), true);
    assert.equal(system.rrAnimationFit.max, 1000);
    Fit.store(system, 'max', '');
    Fit.store(system, 'actors', false);
    Fit.store(system, 'reference', 128);
    assert.deepEqual(system, {});
    assert.equal(Fit.store(system, 'somethingElse', 3), false);
});

test("the feature's row shows the settings while it is on, and an edit is saved", () => {
    globalThis.window = {};
    globalThis.rrEscapeHtml = String;
    globalThis.RRAnimationFit = Fit;
    const Page = require('../src/database/DatabaseFeaturesEditor.js');
    const databaseManager = { mutationGeneration: 0 };
    const page = new Page(databaseManager, null, null, null);
    const feature = ReactorFeatures.get('animationFit');
    const system = { rrFeatures: { animationFit: true }, rrAnimationFit: { min: 60 } };
    assert.doesNotMatch(page.rowHtml(feature, {}, []), /rr-fit-setting/);
    assert.match(page.rowHtml(feature, system, []), /data-setting="min" value="60"/);
    assert.doesNotMatch(page.rowHtml(ReactorFeatures.get('quests'), system, []), /rr-fit-setting/);
    assert.match(page.rowHtml(feature, system, []), /display: none;[^>]*title="An actor this tall/, 'only while actors are fitted');
    assert.match(page.rowHtml(feature, { ...system, rrAnimationFit: { actors: true } }, []), /display: flex;[^>]*title="An actor this tall/);
    assert.match(page.rowHtml(feature, system, []), /Battle screen only/);
    const field = (setting, value) => ({ dataset: { setting }, value, label: { style: {} }, closest() { return this.label; }, addEventListener(type, heard) { this.edit = heard; } });
    const fields = [field('reference', '128'), field('min', '60'), field('max', '400'), field('actors'), field('actorReference', '128')];
    page.wire({ querySelectorAll: query => (query === '.rr-fit-setting' ? fields : []) }, system);
    fields[1].value = '500';
    fields[1].edit();
    assert.equal(databaseManager.mutationGeneration, 1);
    assert.deepEqual(system.rrAnimationFit, { min: 500 });
    assert.equal(fields[2].value, '500', 'a Largest under Smallest shows what is in force');
    fields[0].value = '200';
    fields[0].edit();
    assert.equal(fields[4].value, '200', 'the actors\' follows');
    assert.equal(fields[4].label.style.display, 'none');
    fields[3].checked = true;
    fields[3].edit();
    assert.equal(fields[4].label.style.display, 'flex');
});

test('the preview draws an effect at the size its target gives it', () => {
    const source = read('editor/src/database/DatabaseAnimationEditor.js');
    assert.match(source, /effekseerFit\(projection, view, editorSelf\._previewFitScale\(animation\),/);
    const Editor = vm.runInNewContext(`${source}\nDatabaseAnimationEditor;`, { console, window: { RRAnimationFit: Fit } });
    const editor = Object.create(Editor.prototype);
    editor.databaseManager = { getSystem: () => ({ rrFeatures: { animationFit: true } }) };
    editor._previewTargetRect = () => ({ height: 256 });
    assert.equal(editor._previewFitScale({ rrFitTarget: true }), 2);
    assert.equal(editor._previewFitScale({}), 0, 'not fitted: drawn as before');
    assert.equal(editor._previewFitScale({ rrFitTarget: true, displayType: 2 }), 0);
    editor._previewTargetRect = () => null;
    assert.equal(editor._previewFitScale({ rrFitTarget: true }), 1);
});
