'use strict';
// The vehicle label on the map scene (runtime/reactor_vehicles.js, `ReactorVehicles.Label`): the key and the word of
// `V.prompt()` for its three cases, when it hides, and that its bitmap is drawn again only when what it says changes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boardWorld, bike, event } = require('./helpers/vehicles-board-world.cjs');
const { runtimeRoot } = require('./helpers/runtime-source.cjs');

/** The board world with a sprite and a bitmap that note what is drawn, the keys of a stock game, and a map scene. */
function world(extra = {}) {
    const w = boardWorld(Object.assign({ width: 60, height: 30, vehicles: [bike(31, 10, 10, { yaw: 180 })],
        before(ctx) {
            ctx.Bitmap = class Bitmap {
                constructor(width, height) { Object.assign(this, { width, height, draws: [], clears: 0, fontSize: 0, textColor: '' }); }
                clear() { this.clears++; this.draws = []; }
                measureTextWidth(text) { return String(text).length * 10; }
                drawText(text, x, y, maxWidth, lineHeight, align) { this.draws.push({ text, x, maxWidth, color: this.textColor, align }); }
            };
            ctx.Sprite = class Sprite { constructor(bitmap) { this.bitmap = bitmap; this.anchor = { x: 0, y: 0 }; this.x = 0; this.y = 0; this.visible = true; } };
            ctx.ColorManager.outlineColor = () => 'rgba(0,0,0,0.6)';
            ctx.ColorManager.systemColor = () => '#84aaff';
            ctx.ColorManager.normalColor = () => '#ffffff';
            ctx.Input.keyMapper = { 13: 'ok', 32: 'ok', 90: 'ok', 27: 'escape', 88: 'escape', 45: 'escape' };
            ctx.Input.gamepadMapper = { 0: 'ok', 1: 'cancel', 3: 'menu' };
        } }, extra));
    w.ReactorControls.noteDevice('keys');
    w.scene = { fading: false, active: true, menuCalling: false, isFading() { return this.fading; }, isActive() { return this.active; },
        messageWindowRect: () => ({ x: 0, y: 0, width: 816, height: 168 }) };
    w.sprite = w.V.Label.create(w.scene);
    /** One frame of the label; what it shows as "key|word", or null when hidden. */
    w.label = () => {
        w.V.Label.update(w.sprite, w.scene);
        return w.sprite.visible ? w.sprite.bitmap.draws.map(d => d.text).join('|') : null;
    };
    return w;
}
/** Beside the bike, facing it. */
function beside(w) { w.stand(11, 10, 4); w.run(1); return w; }
/** Aboard, with a press to get off being kept. */
function leaving(w) {
    w.stand(11, 10, 4);
    w.board(31);
    w.$gamePlayer._rrDrive.v = 20;
    w.press('cancel');
    w.run(1);
    assert.equal(w.$gamePlayer._rrDrive.leave, 'ok');
    return w;
}

test('the sprite: centred, its foot over the message window, hidden until there is something to say', () => {
    const w = world();
    const s = w.sprite;
    assert.deepEqual([s.anchor.x, s.anchor.y, s.x, s.visible], [0.5, 1, 408, false]);
    assert.equal(s.y, 624 - 168 - 8, 'eight pixels over a 168 pixel message window on a 624 pixel screen');
    assert.equal(s.bitmap.clears, 0, 'nothing is drawn before the first word');
    w.run(1);
    w.stand(30, 20, 2);
    assert.equal(w.label(), null, 'away from every vehicle there is no label');
    assert.equal(s.bitmap.clears, 0);
});

test('on foot beside a vehicle: the OK key and its boarding word; a gamepad used last names its button', () => {
    const w = beside(world());
    assert.equal(w.label(), 'Enter|Ride');
    const [key, word] = w.sprite.bitmap.draws;
    assert.equal(key.color, '#84aaff', 'the key in the system color');
    assert.equal(word.color, '#ffffff');
    assert.ok(word.x > key.x + key.maxWidth, 'the word after the key, a gap between');
    const total = word.x + word.maxWidth - key.x;
    assert.ok(Math.abs((key.x + total / 2) - w.sprite.bitmap.width / 2) <= 1, 'the line is centred on the bitmap');
    w.ReactorControls.noteDevice('pad');
    assert.equal(w.label(), 'A|Ride');
    w.ReactorControls.noteDevice('keys');
    assert.equal(w.label(), 'Enter|Ride');
});

test('aboard: the Cancel key and the leaving word while a press to get off is kept', () => {
    const w = leaving(world({ drive: false }));
    assert.equal(w.label(), 'Esc|Get off');
    w.ReactorControls.noteDevice('pad');
    assert.equal(w.label(), 'B|Get off');
});

test('aboard with no press kept there is no label; a refused get-off is the "no room" word with no key', () => {
    // Somebody on every side of the bike: there is nowhere to stand.
    const w = world({ events: [[11, 10], [9, 10], [10, 7], [10, 13]].map((at, i) => event(50 + i, at[0], at[1])) });
    w.stand(11, 10, 4);
    w.board(31);
    w.run(2);
    assert.equal(w.label(), null);
    w.press('cancel');
    w.run(1);
    assert.equal(w.buzzes, 1);
    assert.equal(w.$gamePlayer._vehicleType, 'reactor');
    assert.equal(w.label(), 'No room to get off here');
    assert.equal(w.sprite.bitmap.draws.length, 1, 'the word alone');
    assert.ok(Math.abs(w.sprite.bitmap.draws[0].x + w.sprite.bitmap.draws[0].maxWidth / 2 - w.sprite.bitmap.width / 2) <= 1, 'centred');
    w.run(w.V.KEEP + 2);
    assert.equal(w.label(), null, 'and it runs out');
});

test('hidden: no prompt, a message, an event that runs, a battle on the map, a fade, the menu, the vehicles switched off', () => {
    const w = beside(world());
    assert.equal(w.label(), 'Enter|Ride');
    const hides = (name, on, off) => {
        on();
        assert.equal(w.label(), null, name);
        off();
        assert.equal(w.label(), 'Enter|Ride', name + ': and back');
    };
    const prompt = w.V.prompt;
    hides('prompt is null', () => { w.V.prompt = () => null; }, () => { w.V.prompt = prompt; });
    const busy = w.$gameMessage.isBusy;
    hides('a message is up', () => { w.$gameMessage.isBusy = () => true; }, () => { w.$gameMessage.isBusy = busy; });
    const interpreter = w.$gameMap._interpreter, running = interpreter.isRunning;
    hides('an event runs', () => { interpreter.isRunning = () => true; }, () => { interpreter.isRunning = running; });
    const here = w.$gameFight.isHere;
    hides('a battle on the map', () => { w.$gameFight.isHere = () => true; }, () => { w.$gameFight.isHere = here; });
    hides('the scene fades', () => { w.scene.fading = true; }, () => { w.scene.fading = false; });
    hides('the scene is leaving', () => { w.scene.active = false; }, () => { w.scene.active = true; });
    hides('the menu is called', () => { w.scene.menuCalling = true; }, () => { w.scene.menuCalling = false; });
    hides('the scene changes', () => { w.SceneManager.isSceneChanging = () => true; }, () => { w.SceneManager.isSceneChanging = () => false; });
    const brightness = w.$gameScreen.brightness;
    hides('the screen is faded out', () => { w.$gameScreen.brightness = () => 0; }, () => { w.$gameScreen.brightness = brightness; });
    hides('the new vehicles are off', () => { w.$dataSystem.reactorVehicles = { free: false }; }, () => { delete w.$dataSystem.reactorVehicles; });
    assert.equal(w.sprite.bitmap.clears, 1, 'hiding and showing the same words draws nothing again');
});

test('the bitmap is drawn again only when the key or the word changes', () => {
    const w = beside(world());
    const bitmap = w.sprite.bitmap;
    for (let i = 0; i < 40; i++) { assert.equal(w.label(), 'Enter|Ride'); w.run(1); }
    assert.equal(bitmap.clears, 1, 'forty frames, one drawing');
    w.ReactorControls.noteDevice('pad');
    w.label(); w.label();
    assert.equal(bitmap.clears, 2, 'another device: the key is another');
    // `V.prompt()` hands out one object: a word changed inside it is still seen.
    const prompt = w.V.prompt, own = { event: w.vehicle(31), word: 'Fly', action: 'ok' };
    w.V.prompt = () => own;
    const before = bitmap.clears;
    assert.equal(w.label(), 'A|Fly');
    own.word = 'Get in';
    assert.equal(w.label(), 'A|Get in');
    own.action = '';
    assert.equal(w.label(), 'Get in');
    w.label();
    assert.equal(bitmap.clears, before + 3);
    w.V.prompt = prompt;
});

test('the scene hooks: made with the scene\'s pictures under its windows, updated each frame, hidden and freed as it ends', () => {
    const source = fs.readFileSync(path.join(runtimeRoot, 'reactor_vehicles.js'), 'utf8');
    const at = source.indexOf('Scene_Map.prototype.createDisplayObjects = function()');
    assert.ok(at > 0);
    const hooks = source.slice(at, source.indexOf('Scene_Map.prototype.updateCallMenu === "function"', at));
    assert.match(hooks, /Label\.create\(this\)/);
    assert.match(hooks, /this\.children\.indexOf\(this\._windowLayer\)/);
    assert.match(hooks, /Label\.update\(this\._rrVehicleLabel, this\)/);
    assert.match(hooks, /sprite\.visible = false;\s+const result = terminate\.apply/);
    assert.match(hooks, /sprite\.bitmap\.destroy\(\)/);
});
