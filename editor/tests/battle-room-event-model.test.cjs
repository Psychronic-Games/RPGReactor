const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '..', '..', 'runtime', 'reactor_battle_events.js'), 'utf8');

test('a room event whose 3D model is still loading waits for it, and takes its visibility once it is in', () => {
    const context = vm.createContext({ console, ReactorBattlePresentation: {}, Sprite_Character: function() {}, Game_Character: function() {}, Game_Interpreter: function() {},
        Reactor3D: { eventModelSpec: () => ({ name: 'door' }), modelSpecFromNote: () => null } });
    vm.runInContext(source, context);
    const event = { _realX: 1, _realY: 2, _pageIndex: 0, refresh() {}, update() {}, jumpHeight: () => 0, direction: () => 2, event: () => ({ note: '' }), isTransparent: () => true };
    const room = { events: new Map([[2, event]]), eventSprites: new Map([[2, {}]]), models: new Map(), billboards: new Map(), settings: {}, assets: {}, map: {},
        // As the room's own: the record is there at once, its object when the file has loaded (or never, if it is missing).
        addModel(key) { if (!this.models.has(key)) this.models.set(key, { object: null }); }, place() {} };
    const update = () => context.ReactorBattlePresentation.updateRoomEvents(room);
    update();
    room.models.get('event:2').object = { visible: true };
    update();
    assert.equal(room.models.get('event:2').object.visible, false);
});
