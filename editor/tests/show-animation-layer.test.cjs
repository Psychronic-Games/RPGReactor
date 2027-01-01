/** Show Animation's Layer: kept by the editor only when chosen, and over the event's note in the game. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { missingText } = require('./helpers/i18n-tables.cjs');

const root = path.resolve(__dirname, '..', '..');
const ShowAnimationEditor = require('../src/event/commands/ShowAnimationEditor.js');
const runtime = (file, from, to) => {
    const source = fs.readFileSync(path.join(root, 'runtime', file), 'utf8');
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return source.slice(start, end);
};

test('the command keeps a layer only when one is chosen, and the list names it', () => {
    const editor = new ShowAnimationEditor(null, null);
    assert.deepEqual(editor.buildCommand().parameters, [-1, 1, false]);
    editor.layer = 2;
    assert.deepEqual(editor.buildCommand().parameters, [-1, 1, false, 2]);
    assert.equal(ShowAnimationEditor.layerName(undefined), '');
    assert.equal(ShowAnimationEditor.layerName(2), 'On the floor');
    assert.equal(ShowAnimationEditor.layerName(0), 'Layer 0');
});

test('the window reads a note tag as the game does, and every language has its words', () => {
    assert.equal(ShowAnimationEditor.noteLayer('<animation z: 2>'), 2);
    assert.equal(ShowAnimationEditor.noteLayer('<anim over>'), 8);
    assert.equal(ShowAnimationEditor.noteLayer(''), null);
    const source = fs.readFileSync(path.join(root, 'editor/src/event/commands/ShowAnimationEditor.js'), 'utf8');
    const phrases = [...source.matchAll(/\btt\((['"])(.+?)\1\)/g)].map(match => match[2]);
    for (const layer of ShowAnimationEditor.LAYERS) phrases.push(...layer.slice(1));
    for (const [, name] of ShowAnimationEditor.STACK) phrases.push(name);
    for (const phrase of phrases) assert.deepEqual(missingText(phrase), [], phrase);
});

test('in the game the command wins over the note, for its own animation only', () => {
    const made = [];
    const sandbox = {
        $dataAnimations: { 5: {} }, Game_Interpreter: function() {}, Spriteset_Base: function() {}, Game_Temp: function() { this._animationQueue = []; }
    };
    vm.createContext(sandbox);
    vm.runInContext(runtime('reactor_objects.js', 'Game_Temp.prototype.requestAnimation = function', 'Game_Temp.prototype.requestBalloon'), sandbox);
    vm.runInContext(runtime('reactor_objects_interpreter.js', 'Game_Interpreter.prototype.command212 = function', '// Show Balloon Icon'), sandbox);
    vm.runInContext(runtime('reactor_sprites.js', 'Spriteset_Base.prototype.createAnimation = function', '// prettier-ignore'), sandbox);
    vm.runInContext(runtime('reactor_sprites.js', 'Spriteset_Base.prototype.authoredAnimationZ = function', 'Spriteset_Base.prototype.isMVAnimation'), sandbox);
    sandbox.$gameTemp = new sandbox.Game_Temp();
    const target = { event: () => ({ note: '<animation z: 6>' }) };
    const interpreter = new sandbox.Game_Interpreter();
    interpreter.character = () => target;
    interpreter.command212([0, 5, false, 2]);
    interpreter.command212([0, 99, false, 3.5]); // no such animation: nothing is queued, nothing is marked
    interpreter.command212([0, 5, false]);
    interpreter.command212([0, 5, false, 0]);
    const spriteset = new sandbox.Spriteset_Base();
    Object.assign(spriteset, {
        _animationSprites: [], animationBaseDelay: () => 0, animationNextDelay: () => 0, isAnimationForEach: () => false,
        createAnimationSprite(targets) { made.push(this.authoredAnimationZ(targets)); }
    });
    for (const request of sandbox.$gameTemp._animationQueue) spriteset.createAnimation(request);
    assert.deepEqual(made, [2, 6, 0]);
    assert.equal(spriteset.authoredAnimationZ([target]), 6);
});
