'use strict';
// Turn toward and away from a character among eight ways where the character can show them (owner, 2026-12-11:
// "It could use 8 directions since we already have upper left/lower right").
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

const slice = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };

function world() {
    const map = runtimeSource('reactor_objects_map.js');
    const box = {};
    vm.runInNewContext('function Game_CharacterBase() {} function Game_Character() {}\n'
        + 'Game_Character.prototype.deltaXFrom = function(x) { return this.x - x; };\n'
        + 'Game_Character.prototype.deltaYFrom = function(y) { return this.y - y; };\n'
        + 'Game_Character.prototype.isDirectionFixed = function() { return !!this.fixed; };\n'
        + 'Game_Character.prototype._reactorCanFace = function(d) { return !this.fourOnly || [2, 4, 6, 8].includes(d); };\n'
        + 'Game_Character.prototype.setDirection = function(d) { if (!this.fixed) { this._direction = d; this._reactorDir8 = d; } };\n'
        + slice(map, 'Game_Character.prototype.turnTowardCharacter = function(character) {', 'Game_Character.prototype.turnTowardPlayer = function() {'), box);
    box.$gameMap = { deltaX: (a, b) => a - b, deltaY: (a, b) => a - b };
    const at = (x, y, extra) => Object.assign(Object.create(box.Game_Character.prototype), { x, y, _realX: x, _realY: y, _direction: 2, _reactorDir8: 2 }, extra || {});
    return { at };
}

test('one faced toward a character on a diagonal faces the diagonal; nearly straight, straight', () => {
    const { at } = world();
    const me = at(10, 10), cases = [[13, 13, 3], [7, 13, 1], [13, 7, 9], [7, 7, 7], [14, 11, 6], [10, 5, 8]];
    for (const [x, y, d8] of cases) {
        me.turnTowardCharacter(at(x, y));
        assert.equal(me._reactorDir8, d8, `toward ${x},${y}`);
        assert.ok([2, 4, 6, 8].includes(me._direction), 'its four-way direction is RPG Maker\'s');
    }
    me.turnAwayFromCharacter(at(13, 13));
    assert.deepEqual([me._reactorDir8, me._direction], [7, 8], 'up and to the left; up among four, as RPG Maker breaks a tie');
});

test('one that shows four ways only, or has Direction Fix, keeps to what it had', () => {
    const { at } = world();
    const four = at(10, 10, { fourOnly: true });
    four.turnTowardCharacter(at(13, 13));
    assert.equal(four._reactorDir8, four._direction);
    const fixed = at(10, 10, { fixed: true });
    fixed.turnTowardCharacter(at(13, 13));
    assert.deepEqual([fixed._direction, fixed._reactorDir8], [2, 2]);
});

test('a move route turns to any of eight ways: the four straight ones RPG Maker\'s own steps, the diagonals a Reactor step', () => {
    const SetMovementRouteEditor = require('../src/event/commands/SetMovementRouteEditor.js');
    const choices = new Map(SetMovementRouteEditor.TURN_CHOICES);
    assert.deepEqual([choices.get(2), choices.get(4), choices.get(6), choices.get(8)], [16, 17, 18, 19]);
    for (const d of [1, 3, 7, 9]) {
        const command = SetMovementRouteEditor.routeCommand('face8', d);
        assert.equal(command.code, 45, 'a Script step: stock RPG Maker runs a guarded nothing');
        assert.match(command.parameters[0], new RegExp(`this\\.reactorFace8\\(${d}\\)`));
        const step = SetMovementRouteEditor.parseRouteCommand(command);
        assert.deepEqual([step.op, step.n], ['face8', d]);
        assert.equal(SetMovementRouteEditor.stepText(step), 'Turn ' + SetMovementRouteEditor.DIRECTION_NAMES[d]);
    }
    // Rotate's direction list has the diagonals too.
    assert.deepEqual([9, 3, 1, 7].map(d => SetMovementRouteEditor.ROTATE_DIRECTIONS[d]), [45, 135, 225, 315]);
});

test('the step faces the diagonal where it can be shown, and an 8-direction sheet ([8D]) draws it, standing or turned to the player', () => {
    const { runtimeSource } = require('./helpers/runtime-source.cjs');
    const map = runtimeSource('reactor_objects_map.js'), sprites = runtimeSource('reactor_sprites.js');
    const box = {};
    vm.runInNewContext('function Game_CharacterBase() {} function Sprite_Character() {}\n'
        + 'Game_CharacterBase.prototype.isDirectionFixed = function() { return !!this.fixed; };\n'
        + 'Game_CharacterBase.prototype._reactorCanFace = function(d) { return !this.fourOnly || [2, 4, 6, 8].includes(d); };\n'
        + 'Game_CharacterBase.prototype.setDirection = function(d) { if (!this.fixed) { this._direction = d; this._reactorDir8 = d; } };\n'
        + 'Game_CharacterBase.prototype.direction = function() { return this._direction; };\n'
        + 'Game_CharacterBase.prototype.isMoving = function() { return false; };\n'
        + 'Game_CharacterBase.prototype.reverseDir = function(d) { return 10 - d; };\n'
        + slice(map, 'Game_CharacterBase.prototype.reactorFace8 = function(d) {', '\n};\n') + '\n};\n'
        + slice(sprites, 'Sprite_Character.RR_DIAGONAL_ROW =', '/** Whether a character is dashing'), box);
    const make = extra => Object.assign(Object.create(box.Game_CharacterBase.prototype), { _direction: 2, _reactorDir8: 2 }, extra || {});
    const sheet = make();
    for (const d of [1, 3, 7, 9]) {
        sheet.reactorFace8(d);
        assert.equal(sheet._reactorDir8, d);
        assert.equal(box.Sprite_Character.rrFacing8(sheet), d, 'the [8D] sheet faces the diagonal');
        assert.equal(box.Sprite_Character.RR_DIAGONAL_ROW[d] !== undefined, true, 'and has a row for it');
    }
    // A four-way sheet: the way it faced decides, as a diagonal step decides it.
    for (const [was, d, four] of [[8, 7, 8], [4, 7, 4], [2, 7, 8], [6, 7, 4], [2, 3, 2], [4, 3, 6], [8, 3, 2]]) {
        const one = make({ _direction: was, _reactorDir8: was });
        one.reactorFace8(d);
        assert.equal(one._direction, four, `facing ${was}, turned to ${d}`);
    }
    sheet.reactorFace8(8);
    assert.equal(box.Sprite_Character.rrFacing8(sheet), 8, 'a straight way is straight');
    const fixed = make({ fixed: true });
    fixed.reactorFace8(3);
    assert.deepEqual([fixed._direction, fixed._reactorDir8], [2, 2], 'Direction Fix holds it');
});

test('Transfer Player and Set Event Location store a diagonal after RPG Maker\'s own direction, which holds its four-way half', () => {
    global.window = global.window || {};
    const TransferPlayerEditor = require('../src/event/commands/TransferPlayerEditor.js');
    global.TransferPlayerEditor = TransferPlayerEditor;
    assert.deepEqual(TransferPlayerEditor.storedDirection(7), [4, { rrDir8: 7 }]);
    assert.deepEqual(TransferPlayerEditor.storedDirection(3), [6, { rrDir8: 3 }]);
    assert.deepEqual(TransferPlayerEditor.storedDirection(8), [8, null]);
    // Read back: the diagonal, and whatever followed it kept.
    const read = TransferPlayerEditor.readParameters([0, 4, 10, 12, 4, 0, { rrDir8: 7 }, 'kept']);
    assert.deepEqual([read.direction, read.extraParams], [7, ['kept']]);
    assert.equal(TransferPlayerEditor.readParameters([0, 4, 10, 12, 6, 0]).direction, 6);
    const editor = Object.create(TransferPlayerEditor.prototype);
    Object.assign(editor, { designation: 0, mapId: 4, x: 10, y: 12, direction: 9, fadeType: 0, extraParams: [] });
    assert.deepEqual(JSON.parse(JSON.stringify(editor.buildCommand().parameters)), [0, 4, 10, 12, 6, 0, { rrDir8: 9 }]);
    const SetEventLocationEditor = require('../src/event/commands/SetEventLocationEditor.js');
    const location = Object.create(SetEventLocationEditor.prototype);
    Object.assign(location, { characterId: 0, type: 0, x: 3, y: 4, direction: 1 });
    assert.deepEqual(JSON.parse(JSON.stringify(location.buildCommand().parameters)), [0, 0, 3, 4, 4, { rrDir8: 1 }]);
});

test('the game faces the diagonal after Transfer Player and Set Event Location', () => {
    const { runtimeSource } = require('./helpers/runtime-source.cjs');
    const interp = runtimeSource('reactor_objects_interpreter.js');
    const box = { faced: [] };
    vm.runInNewContext('function Game_Interpreter() {}\n'
        + slice(interp, 'Game_Interpreter.prototype.command201 = function(params) {', '// Set Vehicle Location')
        + slice(interp, 'Game_Interpreter.prototype.command203 = function(params) {', '// Scroll Map'), box);
    box.$gameParty = { inBattle: () => false };
    box.$gameMessage = { isBusy: () => false };
    box.$gamePlayer = { reserveTransfer(mapId, x, y, d) { this.d = d; this._rrNewDir8 = 0; } };
    const it = Object.create(box.Game_Interpreter.prototype);
    it.setWaitMode = () => {};
    it.command201([0, 4, 10, 12, 4, 0, { rrDir8: 7 }]);
    assert.deepEqual([box.$gamePlayer.d, box.$gamePlayer._rrNewDir8], [4, 7], 'faced on arrival (Game_Player.performTransfer)');
    it.command201([0, 4, 10, 12, 4, 0]);
    assert.equal(box.$gamePlayer._rrNewDir8, 0);
    const character = { locate() {}, setDirection(d) { this.d = d; }, reactorFace8(d) { box.faced.push(d); } };
    it.character = () => character;
    it.command203([0, 0, 3, 4, 6, { rrDir8: 9 }]);
    assert.deepEqual([character.d, box.faced], [6, [9]]);
    assert.equal(box.Game_Interpreter.diagonalOf({ rrDir8: 5 }), 0);
});

test('on a 3D map or from an 8-direction sheet, toward and away step diagonally when the other is off at an angle; else as RPG Maker does', () => {
    const { runtimeSource } = require('./helpers/runtime-source.cjs');
    const map = runtimeSource('reactor_objects_map.js');
    const box = { threeD: true, sheet8: false };
    vm.runInNewContext('function Game_Character() {}\n'
        + 'Game_Character.DIAGONAL_SHARE = Math.tan(Math.PI / 8);\n'
        + slice(map, 'Game_Character.prototype.rrStepsDiagonally = function() {', 'Game_Character.prototype.turnTowardCharacter = function(character) {'), box);
    box.Reactor3D = { isMap3D: () => box.threeD };
    box.$dataMap = {};
    box.ImageManager = { isEightDirCharacter: () => box.sheet8 };
    const steps = [];
    const make = (x, y) => Object.assign(Object.create(box.Game_Character.prototype), { x, y, _characterName: 'Someone',
        deltaXFrom(tx) { return this.x - tx; }, deltaYFrom(ty) { return this.y - ty; },
        moveDiagonally(h, v) { steps.push('d' + h + v); this.ok = true; }, moveStraight(d) { steps.push('s' + d); this.ok = true; }, isMovementSucceeded() { return this.ok; } });
    const me = make(10, 10);
    me.moveTowardCharacter({ x: 15, y: 15 }); me.moveTowardCharacter({ x: 5, y: 14 }); me.moveTowardCharacter({ x: 20, y: 11 });
    me.moveAwayFromCharacter({ x: 15, y: 15 });
    assert.deepEqual(steps.splice(0), ['d62', 'd42', 's6', 'd48'], 'diagonal where off at an angle; straight where nearly straight');
    box.threeD = false;
    me.moveTowardCharacter({ x: 15, y: 15 });
    assert.deepEqual(steps.splice(0), ['s2'], 'a 2D map\'s four-way sprite goes as RPG Maker goes');
    box.sheet8 = true;
    me.moveTowardCharacter({ x: 15, y: 15 });
    assert.deepEqual(steps.splice(0), ['d62'], 'an 8-direction sheet steps diagonally');
});

test('an event page keeps a diagonal beside RPG Maker\'s direction, and the game starts the event facing it', () => {
    const EventPageEditor = require('../src/event/EventPageEditor.js');
    const image = { characterName: 'Hero[8D]', characterIndex: 0, direction: 2, pattern: 1 };
    for (const [d, four] of [[1, 4], [7, 4], [3, 6], [9, 6]]) {
        EventPageEditor.setDirection8(image, d);
        assert.deepEqual([image.direction, image.rrDir8, EventPageEditor.direction8(image)], [four, d, d]);
    }
    EventPageEditor.setDirection8(image, 8);
    assert.deepEqual(image, { characterName: 'Hero[8D]', characterIndex: 0, direction: 8, pattern: 1 }, 'a straight way is plain MZ data');

    const map = runtimeSource('reactor_objects_map.js'), box = {};
    vm.runInNewContext('function Game_CharacterBase() {} function Game_Event() {}\n'
        + slice(map, 'Game_CharacterBase.prototype.reactorFace8 = function(d) {', '\n};\n') + '\n};\n'
        + slice(map, 'Game_Event.prototype.lock = function() {', 'Game_Event.prototype.updateStop')
        + slice(map, 'Game_Event.prototype.setupPageSettings = function() {', '\n};\n') + '\n};\n'
        + 'Game_Event.touchRangeOf = () => 0;', box);
    const proto = box.Game_Event.prototype;
    for (const name of ['setImage', 'setTileImage', 'setPattern', 'setMoveSpeed', 'setMoveFrequency', 'setPriorityType', 'setWalkAnime', 'setStepAnime', 'setThrough', 'setMoveRoute', 'reactorSetupPageImage', 'setupInterpreter', 'refreshBushDepth']) proto[name] = () => {};
    Object.assign(proto, {
        reactorFace8: box.Game_CharacterBase.prototype.reactorFace8, _reactorCanFace: () => true, reverseDir: d => 10 - d,
        direction() { return this._direction; }, isDirectionFixed() { return !!this.fixed; }, setDirectionFix(on) { this.fixed = on; },
        setDirection(d) { if (!this.fixed && d) { this._direction = d; this._reactorDir8 = d; } },
        turnTowardPlayer() { this.setDirection(8); }, page() { return this.now; }
    });
    const event = Object.assign(Object.create(proto), { _direction: 2, _reactorDir8: 2, _originalDirection: 2, _prelockDirection: 0 });
    const show = (direction, rrDir8, directionFix = false) => { event.now = { image: { direction, ...(rrDir8 ? { rrDir8 } : {}) }, directionFix, trigger: 0 }; event.setupPageSettings(); return [event._direction, event._reactorDir8]; };
    assert.deepEqual(show(4, 7), [4, 7]);
    event.lock(); assert.equal(event._reactorDir8, 8);
    event.unlock(); assert.deepEqual([event._direction, event._reactorDir8], [4, 7], 'after talking it faces its diagonal again');
    assert.deepEqual(show(4, 1), [4, 1], 'another diagonal with the same four-way half');
    assert.deepEqual(show(4), [4, 4], 'and back to straight');
    assert.deepEqual(show(6, 9, true), [6, 9], 'Direction Fix holds the page\'s diagonal');
    event.fixed = false; event.setDirection(8);
    assert.deepEqual(show(6, 9), [8, 8], 'the same page set up again leaves a turned event alone, as in RPG Maker');
});

test('a quick event\'s transfer keeps a diagonal the way Transfer Player does', () => {
    const EventManager = require('../src/EventManager.js');
    const manager = Object.create(EventManager.prototype);
    manager.getNextEventId = () => 1;
    const params = direction => manager.buildQuickEvent('transfer', 0, 0, { direction }).pages[0].list[0].parameters;
    assert.deepEqual(params(7), [0, 1, 0, 0, 4, 0, { rrDir8: 7 }]);
    assert.deepEqual(params(6), [0, 1, 0, 0, 6, 0]);
});
