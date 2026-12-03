// Where switches and variables are used (src/database/SwitchVariableUses.js), for the Database's Switches & Variables
// page, and the event command list's "Go to Switch / Variable" entries.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Uses = require('../src/database/SwitchVariableUses.js');

const cmd = (code, parameters) => ({ code, indent: 0, parameters });

test('commands name their switches and variables as the runtime reads them', () => {
    assert.deepEqual(Uses.commandRefs(111, [0, 7, 0]), [['switch', 7]]);
    assert.deepEqual(Uses.commandRefs(111, [1, 3, 0, 5, 0]), [['variable', 3]], 'a constant compared');
    assert.deepEqual(Uses.commandRefs(111, [1, 3, 1, 5, 0]), [['variable', 3], ['variable', 5]], 'a variable compared');
    assert.deepEqual(Uses.commandRefs(121, [2, 4, 0]), [['switch', 2], ['switch', 3], ['switch', 4]]);
    assert.deepEqual(Uses.commandRefs(122, [6, 6, 0, 1, 9]), [['variable', 6], ['variable', 9]]);
    assert.deepEqual(Uses.commandRefs(122, [6, 6, 0, 0, 9]), [['variable', 6]], 'a constant operand names no variable');
    assert.deepEqual(Uses.commandRefs(201, [1, 1, 2, 3, 0, 0]), [['variable', 1], ['variable', 2], ['variable', 3]]);
    assert.deepEqual(Uses.commandRefs(201, [0, 1, 2, 3, 0, 0]), [], 'a transfer to a fixed place');
    assert.deepEqual(Uses.commandRefs(285, [4, 0, 1, 7, 8]), [['variable', 4], ['variable', 7], ['variable', 8]]);
    assert.deepEqual(Uses.commandRefs(311, [1, 2, 0, 1, 3, false]), [['variable', 2], ['variable', 3]]);
    assert.deepEqual(Uses.commandRefs(355, ['$gameSwitches.setValue(12, true); $gameVariables.value(4)']), [['switch', 12], ['variable', 4]]);
    assert.deepEqual(Uses.commandRefs(355, ['$gameVariables.value(id)']), [], 'a number not written out is not guessed');
    assert.ok(Uses.commandRefs(121, [1, 999999, 0]).length <= Uses.RANGE_LIMIT + 1, 'a slip of the range is read only so far');
});

test('every use is found: map event conditions and commands, common event triggers and commands, troop conditions', () => {
    const map = { events: [null, { id: 1, name: 'Door', pages: [
        { conditions: { switch1Valid: true, switch1Id: 3, switch2Valid: false, switch2Id: 9, variableValid: true, variableId: 2 }, list: [cmd(121, [3, 3, 0]), cmd(0, [])] },
        { conditions: {}, list: [cmd(201, [1, 2, 2, 5, 0, 0])] }
    ] }] };
    const index = Uses.scan({
        maps: [{ id: 4, name: 'Town', data: map }],
        commonEvents: [null, { id: 1, name: 'Clock', trigger: 2, switchId: 3, list: [cmd(122, [2, 2, 1, 0, 1])] },
            { id: 2, name: 'Idle', trigger: 0, switchId: 8, list: [] }],
        troops: [null, { id: 1, name: 'Bats', pages: [{ conditions: { switchValid: true, switchId: 3 }, list: [] }] }]
    });
    const where = (kind, id) => index.uses(kind, id).map(u => `${u.area}:${u.what}${u.page != null ? `:p${u.page}` : ''}${u.command != null ? `:c${u.command}` : ''}`);
    assert.deepEqual(where('switch', 3), ['commonEvent:trigger', 'troop:condition:p0', 'map:condition:p0', 'map:command:p0:c0']);
    assert.deepEqual(where('switch', 9), [], 'a condition not ticked is not a use');
    assert.deepEqual(where('switch', 8), [], 'a common event that runs on a call needs no switch');
    assert.deepEqual(where('variable', 2), ['commonEvent:command:c0', 'map:condition:p0', 'map:command:p1:c0'], 'Transfer by variables 2, 2, 5 is one use of variable 2');
    const use = index.uses('variable', 5)[0];
    assert.equal(use.mapName, 'Town');
    assert.equal(use.eventName, 'Door');
});

test('the page lists the numbers with a search and a filter, and shows where the chosen one is used', () => {
    const page = fs.readFileSync(path.join(__dirname, '../src/database/DatabaseSwitchVariableNames.js'), 'utf8');
    assert.match(page, /rr-plugin-tabs rr-db-sv-tabs/, 'the app\'s tabs');
    assert.match(page, /rr-plugin-tab rr-db-sv-tab/);
    assert.match(page, /\['all', 'All'\], \['named', 'Named'\], \['unused', 'Unused'\]/);
    assert.match(page, /RRSwitchVariableUses\.collect\(/);
    assert.match(page, /RRGlobalSearch\?\.navigate/, 'a place it is used opens there');
    const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    assert.ok(html.indexOf('src/database/SwitchVariableUses.js') > 0 && html.indexOf('src/database/SwitchVariableUses.js') < html.indexOf('src/database/DatabaseSwitchVariableNames.js'));
});

test('an event command\'s menu goes to the switches and variables it names', () => {
    global.window = { RRSwitchVariableUses: Uses, reactor: { databaseManager: { getSystem: () => ({ switches: ['', 'Door Open'], variables: ['', 'Gold', 'Steps'] }) } } };
    try {
        const List = require('../src/event/EventCommandList.js');
        assert.deepEqual(List.switchVariableLinks(cmd(111, [0, 1, 0])).map(l => l.label), ['Go to Switch 0001: Door Open']);
        assert.deepEqual(List.switchVariableLinks(cmd(122, [1, 40, 0, 1, 2])).map(l => [l.kind, l.id]), [['variable', 1], ['variable', 40], ['variable', 2]], 'a range gives its ends');
        assert.deepEqual(List.switchVariableLinks(cmd(101, ['', 0, 0, 2])), []);
        const source = fs.readFileSync(path.join(__dirname, '../src/event/EventCommandList.js'), 'utf8');
        assert.match(source, /openDatabase\?\.\('switchVariableNames', \{ select: link\.id, nameKind: link\.kind \}\)/);
    } finally {
        delete global.window;
    }
});
