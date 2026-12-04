const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const commandsRoot = path.join(editorRoot, 'src', 'event', 'commands');
const EventCommandList = require(path.join(editorRoot, 'src', 'event', 'EventCommandList.js'));
const TransferPlayerEditor = require(path.join(commandsRoot, 'TransferPlayerEditor.js'));
const GetLocationInfoEditor = require(path.join(commandsRoot, 'GetLocationInfoEditor.js'));

function cmd(code, parameters) {
    return { code, indent: 0, parameters };
}

/** A Transfer Player dialog with a command loaded and no page: map 7 is the one open in the editor. */
function transfer(command, openMapId = 7) {
    const editor = new TransferPlayerEditor(null, { tilemapManager: { currentMapId: openMapId } });
    editor.load(command);
    return editor;
}

/** A Get Location Info dialog with a command loaded and no page, on a map with events 1 and 3. */
function locationInfo(command) {
    const map = { events: [null, { id: 1, name: 'Door' }, null, { id: 3, name: ' Chest ' }] };
    const editor = new GetLocationInfoEditor(null, { tilemapManager: { currentMap: map } });
    editor.load(command);
    return editor;
}

test('Transfer Player: a transfer by variables opens on its variables and is written back unchanged', () => {
    const editor = transfer(cmd(201, [1, 12, 13, 14, 4, 1]));
    assert.equal(editor.designation, 1);
    assert.deepEqual(editor.variableIds, [12, 13, 14]);
    assert.deepEqual(editor.buildCommand(), cmd(201, [1, 12, 13, 14, 4, 1]));
    // The direct place does not start from the variable numbers.
    assert.deepEqual([editor.mapId, editor.x, editor.y], [7, 0, 0]);
    assert.deepEqual([transfer(cmd(201, [1, 12, 13, 14, 0, 0]), 0).mapId], [1], 'map 1 when no map is open');
});

test('Transfer Player: a new command is direct, and by variables it writes three variable ids', () => {
    const editor = transfer(null);
    assert.deepEqual(editor.buildCommand(), cmd(201, [0, 1, 0, 0, 0, 0]));
    editor.setByVariables(true);
    assert.deepEqual(editor.buildCommand(), cmd(201, [1, 1, 1, 1, 0, 0]));
    editor.variableIds = [5, 6, 7];
    editor.direction = 8;
    editor.fadeType = 2;
    assert.deepEqual(editor.buildCommand(), cmd(201, [1, 5, 6, 7, 8, 2]));
    // Another command's parameters are not read as a transfer.
    assert.deepEqual(transfer(cmd(285, [3, 0, 1, 9, 9])).buildCommand(), cmd(201, [0, 1, 0, 0, 0, 0]));
});

test('Transfer Player: a direct command is written back unchanged', () => {
    assert.deepEqual(transfer(cmd(201, [0, 3, 10, 20, 2, 1])).buildCommand(), cmd(201, [0, 3, 10, 20, 2, 1]));
    assert.deepEqual(transfer(cmd(201, [0, 3, 0, 0, 0, 0])).buildCommand(), cmd(201, [0, 3, 0, 0, 0, 0]));
});

test('Transfer Player: the place and the variables are kept apart across a switch', () => {
    const editor = transfer(cmd(201, [1, 12, 13, 14, 0, 0]));
    editor.setByVariables(false);
    assert.deepEqual(editor.buildCommand(), cmd(201, [0, 7, 0, 0, 0, 0]), 'direct starts on the open map, not on "map 12"');
    Object.assign(editor, { mapId: 2, x: 30, y: 40 });
    editor.setByVariables(true);
    assert.deepEqual(editor.buildCommand(), cmd(201, [1, 12, 13, 14, 0, 0]), 'the variables come back');
    editor.setByVariables(false);
    assert.deepEqual(editor.buildCommand(), cmd(201, [0, 2, 30, 40, 0, 0]), 'and so does the place');

    const direct = transfer(cmd(201, [0, 3, 10, 20, 0, 0]));
    direct.setByVariables(true);
    assert.deepEqual(direct.buildCommand(), cmd(201, [1, 1, 1, 1, 0, 0]), 'variables do not start from the place');
});

test('Transfer Player: variable ids are 1 at least, and what follows the fade is kept in both modes', () => {
    assert.equal(TransferPlayerEditor.variableId(0), 1);
    assert.equal(TransferPlayerEditor.variableId(-4), 1);
    assert.equal(TransferPlayerEditor.variableId(''), 1);
    assert.equal(TransferPlayerEditor.variableId('12'), 12);
    assert.equal(TransferPlayerEditor.variableId(3.9), 3);
    assert.deepEqual(transfer(cmd(201, [1, 0, undefined, -2, 0, 0])).buildCommand().parameters, [1, 1, 1, 1, 0, 0]);
    const editor = transfer(cmd(201, [1, 4, 5, 6, 0, 0]));
    editor.variableIds[1] = 0;
    assert.deepEqual(editor.buildCommand().parameters, [1, 4, 1, 6, 0, 0]);

    const extra = transfer(cmd(201, [0, 3, 10, 20, 2, 1, 'floor', { height: 2 }]));
    assert.deepEqual(extra.buildCommand().parameters, [0, 3, 10, 20, 2, 1, 'floor', { height: 2 }]);
    extra.setByVariables(true);
    assert.deepEqual(extra.buildCommand().parameters, [1, 1, 1, 1, 2, 1, 'floor', { height: 2 }]);
    // A designation the game also reads as "by variables" stays the number it was.
    assert.deepEqual(transfer(cmd(201, [2, 4, 5, 6, 0, 0])).buildCommand().parameters, [2, 4, 5, 6, 0, 0]);
});

test('Get Location Info: a command by character opens on its character and is written back unchanged', () => {
    for (const characterId of [-1, 0, 3, 42]) {
        const editor = locationInfo(cmd(285, [9, 6, 2, characterId, 0]));
        assert.equal(editor.designType, 2);
        assert.equal(editor.characterId, characterId);
        assert.deepEqual(editor.buildCommand(), cmd(285, [9, 6, 2, characterId, 0]));
    }
    assert.deepEqual(locationInfo(cmd(285, [9, 6, 0, 4, 5])).buildCommand(), cmd(285, [9, 6, 0, 4, 5]), 'direct');
    assert.deepEqual(locationInfo(cmd(285, [9, 6, 1, 4, 5])).buildCommand(), cmd(285, [9, 6, 1, 4, 5]), 'variables');
    assert.deepEqual(locationInfo(null).buildCommand(), cmd(285, [1, 0, 0, 0, 0]), 'new');
});

test('Get Location Info: the character list is the player, this event, the map\'s events and a stored event of another map', () => {
    const editor = locationInfo(cmd(285, [1, 0, 2, 42, 0]));
    assert.deepEqual(editor.characterChoices(), [
        { id: -1, name: '' }, { id: 0, name: '' },
        { id: 1, name: 'EV001: Door' }, { id: 3, name: 'EV003: Chest' }, { id: 42, name: 'EV042' }
    ]);
    editor.characterId = 3;
    assert.equal(editor.characterChoices().length, 4);
});

test('Get Location Info: a tile, two variables and a character each keep their own numbers', () => {
    const editor = locationInfo(cmd(285, [1, 0, 0, 17, 0]));
    editor.setDesignation(1);
    assert.deepEqual(editor.buildCommand().parameters, [1, 0, 1, 1, 1], 'variables do not start from the tile, and are 1 at least');
    editor.x = 8;
    editor.y = 9;
    editor.setDesignation(2);
    assert.deepEqual(editor.buildCommand().parameters, [1, 0, 2, -1, 0], 'the character starts as the player, not as event 8');
    editor.characterId = 3;
    editor.setDesignation(0);
    assert.deepEqual(editor.buildCommand().parameters, [1, 0, 0, 17, 0], 'the tile comes back');
    editor.setDesignation(1);
    assert.deepEqual(editor.buildCommand().parameters, [1, 0, 1, 8, 9], 'the variables come back');
    editor.setDesignation(2);
    assert.deepEqual(editor.buildCommand().parameters, [1, 0, 2, 3, 0], 'the character comes back');

    // Opened by character: neither the tile nor the variables start from the character's id.
    const byCharacter = locationInfo(cmd(285, [1, 0, 2, 3, 0]));
    byCharacter.setDesignation(0);
    assert.deepEqual(byCharacter.buildCommand().parameters, [1, 0, 0, 0, 0]);
    byCharacter.setDesignation(1);
    assert.deepEqual(byCharacter.buildCommand().parameters, [1, 0, 1, 1, 1]);

    // A variable left at 0 in the form is still written as variable 1.
    const zero = locationInfo(cmd(285, [1, 0, 1, 0, 0]));
    assert.deepEqual(zero.buildCommand().parameters, [1, 0, 1, 1, 1]);
});

test('the command list reads a transfer by variables and a location by character as what they are', () => {
    const list = Object.create(EventCommandList.prototype);
    list.eventEditor = {
        databaseManager: { getSystem: () => ({ variables: ['', 'Map', '', ''] }) },
        projectController: { eventManager: { currentMap: { events: [null, null, null, { id: 3, name: 'Chest' }] } } }
    };
    const describe = (code, parameters) => list.getCommandInfo(cmd(code, parameters), { list: [] }, 0).description;
    assert.equal(describe(201, [1, 1, 2, 3, 0, 0]), 'V[0001 Map], V[0002], V[0003]');
    assert.equal(describe(201, [0, 5, 2, 3, 0, 0]), 'Map005 (2, 3)');
    assert.equal(describe(285, [2, 0, 2, -1, 0]), '#0002 Variable 0002 = Terrain Tag, Player');
    assert.equal(describe(285, [2, 6, 2, 0, 0]), '#0002 Variable 0002 = Region ID, This Event');
    assert.equal(describe(285, [2, 0, 2, 3, 0]), '#0002 Variable 0002 = Terrain Tag, Event 003: Chest');
    assert.equal(describe(285, [2, 0, 1, 1, 3]), '#0002 Variable 0002 = Terrain Tag, V[0001 Map], V[0003]');
    assert.equal(describe(285, [2, 0, 0, 4, 5]), '#0002 Variable 0002 = Terrain Tag (4, 5)');
});
