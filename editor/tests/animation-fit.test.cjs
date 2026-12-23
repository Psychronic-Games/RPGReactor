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
        const effect = (animation, targets) => { const s = new Sprite_Animation(animation, targets); s.updateEffectGeometry(); return s.drawn; };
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

test('the editor and the game agree on defaults, stored settings and the size given', () => {
    const plain = value => JSON.parse(JSON.stringify(value));
    assert.deepEqual(plain(game()('Sprite_Animation.FIT_DEFAULTS')), Fit.DEFAULTS);
    for (const rrAnimationFit of [undefined, {}, { reference: 96 }, { min: 200, max: 100 }, { reference: 0, min: 'x' }, { actors: true }]) {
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
    const field = (setting, value) => ({ dataset: { setting }, value, addEventListener(type, heard) { this.edit = heard; } });
    const fields = [field('reference', '128'), field('min', '60'), field('max', '400')];
    page.wire({ querySelectorAll: query => (query === '.rr-fit-setting' ? fields : []) }, system);
    fields[1].value = '500';
    fields[1].edit();
    assert.equal(databaseManager.mutationGeneration, 1);
    assert.deepEqual(system.rrAnimationFit, { min: 500 });
    assert.equal(fields[2].value, '500', 'a Largest under Smallest shows what is in force');
});

test('the preview draws an effect at the size its target gives it', () => {
    const source = read('editor/src/database/DatabaseAnimationEditor.js');
    assert.equal((source.match(/100 \* editorSelf\._previewFitScale\(animation\);/g) || []).length, 2, 'a play, and an edit while it plays');
    const Editor = vm.runInNewContext(`${source}\nDatabaseAnimationEditor;`, { console, window: { RRAnimationFit: Fit } });
    const editor = Object.create(Editor.prototype);
    editor.databaseManager = { getSystem: () => ({ rrFeatures: { animationFit: true } }) };
    editor._previewTargetRect = () => ({ height: 256 });
    assert.equal(editor._previewFitScale({ rrFitTarget: true }), 2);
    assert.equal(editor._previewFitScale({}), 1);
    editor._previewTargetRect = () => null;
    assert.equal(editor._previewFitScale({ rrFitTarget: true }), 1);
});
