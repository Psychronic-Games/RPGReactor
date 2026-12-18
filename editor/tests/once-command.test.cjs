'use strict';
// Once (Flow Control command + Conditional Branch › Reactor): irreversible
// one-time execution block backed by $gameSystem._rrOnce. Compiles to a stock
// code 111 Script branch with a codec tag so it reopens cleanly in RPG Reactor
// and also executes cleanly in stock RPG Maker MZ without plugins.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const ReactorEventCommandCodec = require('../src/event/commands/ReactorEventCommandCodec.js');
const ConditionalBranchEditor = require('../src/event/commands/ConditionalBranchEditor.js');
const EventCommandList = require('../src/event/EventCommandList.js');
const EventCommandPicker = require('../src/event/EventCommandPicker.js');
const plain = value => JSON.parse(JSON.stringify(value));

function createRuntimeWorld({ includeReactorOnce = true } = {}) {
    const context = { console, Math, JSON };
    vm.createContext(context);
    vm.runInContext('Number.prototype.clamp = function(a, b) { return Math.min(Math.max(this, a), b); };', context);
    vm.runInContext(
        fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_objects_interpreter.js'), 'utf8'),
        context,
        { filename: 'reactor_objects_interpreter.js' }
    );
    if (!includeReactorOnce) {
        vm.runInContext('delete Game_Interpreter.prototype.reactorOnce;', context);
    }
    const log = [];
    vm.runInContext(`
        var $dataSystem = {};
        var $gameSystem = {};
        var ImageManager = { loadFace() {}, loadPicture() {} };
        var $gameSelfSwitches = { _data: {}, clear() { this._data = {}; } };
        var $gameMap = { mapId() { return this._mapId; }, _mapId: 1, refreshIfNeeded() {}, requestRefresh() {} };
        var $gameMessage = {
            isBusy: () => false, setFaceImage() {}, setFacePlay() {}, setBackground() {},
            setPositionType() {}, setSpeakerName() {}, add: text => __log.push(text)
        };
    `, Object.assign(context, { __log: log }));

    const run = (list, { mapId = 1, eventId = 1 } = {}) => {
        log.length = 0;
        context.$gameMap._mapId = mapId;
        const interpreter = new context.Game_Interpreter();
        interpreter.setup(list, eventId);
        for (let steps = 0; interpreter._list; steps++) {
            assert.ok(steps < 500, 'interpreter terminates');
            interpreter.executeCommand();
        }
        return log.slice();
    };
    return { context, run };
}

function onceBlock(scope, key, { withElse = true } = {}) {
    const editor = new ConditionalBranchEditor(null, null);
    Object.assign(editor, { conditionType: 19, onceScope: scope, onceKey: key, createElse: withElse, isNew: false });
    const header = editor.buildCommands()[0];
    const list = [
        header,
        { code: 101, indent: 1, parameters: ['', 0, 0, 2, ''] },
        { code: 401, indent: 1, parameters: ['FIRST'] }
    ];
    if (withElse) {
        list.push(
            { code: 411, indent: 0, parameters: [] },
            { code: 101, indent: 1, parameters: ['', 0, 0, 2, ''] },
            { code: 401, indent: 1, parameters: ['AFTER'] }
        );
    }
    list.push({ code: 412, indent: 0, parameters: [] }, { code: 0, indent: 0, parameters: [] });
    return list;
}

test('Once sits on Conditional Branch Reactor tab and EventCommandPicker Flow Control', () => {
    const reactorTab = ConditionalBranchEditor.TABS.find(tab => tab.label === 'Reactor');
    assert.ok(reactorTab.types.includes(19));

    const picker = new EventCommandPicker();
    const flowControl = picker.commandData.tab1.columns[0].sections.find(s => s.title === 'Flow Control');
    const onceEntry = flowControl.commands.find(c => c.name === 'Once');
    assert.deepEqual(onceEntry, { name: 'Once', code: 111, reactor: 'Once' });
});

test('Once saves as a tagged Script condition and round-trips cleanly', () => {
    for (const [scope, key] of [['event', 'once_1'], ['global', 'intro_cutscene']]) {
        const editor = new ConditionalBranchEditor(null, null);
        Object.assign(editor, { conditionType: 19, onceScope: scope, onceKey: key });
        const command = editor.buildCommands()[0];
        assert.equal(command.code, 111);
        assert.equal(command.parameters.length, 2);
        assert.equal(command.parameters[0], 12);

        const parsed = ReactorEventCommandCodec.parseCommand(command, 'onceCondition');
        assert.deepEqual(plain(parsed.data), { scope, key });

        const reopened = new ConditionalBranchEditor(null, null);
        reopened.parseCommand(command);
        assert.equal(reopened.conditionType, 19);
        assert.equal(reopened.onceScope, scope);
        assert.equal(reopened.onceKey, key);
        assert.deepEqual(reopened.buildCommands()[0], command);
    }
});

test('edited or malformed Once scripts reopen as plain Script without data loss', () => {
    const editor = new ConditionalBranchEditor(null, null);
    Object.assign(editor, { conditionType: 19, onceScope: 'event', onceKey: 'chest_1' });
    const edited = editor.buildCommands()[0];
    edited.parameters[1] += ' || true';

    const reopened = new ConditionalBranchEditor(null, null);
    reopened.parseCommand(edited);
    assert.equal(reopened.conditionType, 12);
    assert.equal(reopened.scriptText, edited.parameters[1]);
    assert.deepEqual(reopened.buildCommands()[0].parameters, edited.parameters);

    for (const bad of [
        { scope: 'map', key: 'once_1' },
        { scope: 'event', key: '' },
        { scope: 'event', key: '   ' },
        { scope: 'event', key: 'x'.repeat(65) },
        { scope: 'event', key: 'once_1', extra: 1 }
    ]) {
        const text = ReactorEventCommandCodec.createText('onceCondition', bad, 'true');
        const other = new ConditionalBranchEditor(null, null);
        other.parseCommand({ code: 111, indent: 0, parameters: [12, text] });
        assert.equal(other.conditionType, 12, JSON.stringify(bad));
    }
    assert.throws(() => ConditionalBranchEditor.createOnceText({ scope: 'event', key: '   ' }));
});

test('nextOnceKey picks the next unused key in a command list', () => {
    const mk = key => ({ code: 111, indent: 0, parameters: [12, ConditionalBranchEditor.createOnceText({ scope: 'event', key })] });
    assert.equal(ConditionalBranchEditor.nextOnceKey([]), 'once_1');
    assert.equal(ConditionalBranchEditor.nextOnceKey([mk('once_1'), mk('once_2')]), 'once_3');
    assert.equal(ConditionalBranchEditor.nextOnceKey([mk('once_1'), mk('once_3')]), 'once_2');
});

test('EventCommandList displays Once cleanly and falls back to Script when edited', () => {
    const list = Object.create(EventCommandList.prototype);
    list.eventEditor = {};

    const evInfo = list.getCommandInfo({
        code: 111, indent: 0, parameters: [12, ConditionalBranchEditor.createOnceText({ scope: 'event', key: 'once_1' })]
    }, { list: [] }, 0);
    assert.equal(evInfo.name, 'Once');
    assert.equal(evInfo.description, 'This Event: once_1');

    const glInfo = list.getCommandInfo({
        code: 111, indent: 0, parameters: [12, ConditionalBranchEditor.createOnceText({ scope: 'global', key: 'tutorial' })]
    }, { list: [] }, 0);
    assert.equal(glInfo.name, 'Once');
    assert.equal(glInfo.description, 'Global: tutorial');

    const altered = ConditionalBranchEditor.createOnceText({ scope: 'global', key: 'tutorial' }) + ' && true';
    const scriptInfo = list.getCommandInfo({ code: 111, indent: 0, parameters: [12, altered] }, { list: [] }, 0);
    assert.equal(scriptInfo.name, 'Conditional Branch');
    assert.match(scriptInfo.description, /^Script: /);
});

for (const includeReactorOnce of [true, false]) {
    const mode = includeReactorOnce ? 'RPG Reactor runtime' : 'stock MZ fallback';

    test(`Once runs body once, skips afterwards, isolates events, survives saves, and ignores self-switch clears (${mode})`, () => {
        const { context, run } = createRuntimeWorld({ includeReactorOnce });
        const listA = onceBlock('event', 'once_1');
        const listB = onceBlock('event', 'once_2');
        const listGlobal = onceBlock('global', 'boss_intro');

        // First run executes body; second enters Else.
        assert.deepEqual(run(listA, { mapId: 1, eventId: 5 }), ['FIRST']);
        assert.deepEqual(run(listA, { mapId: 1, eventId: 5 }), ['AFTER']);

        // Another Once key in the same event is independent.
        assert.deepEqual(run(listB, { mapId: 1, eventId: 5 }), ['FIRST']);
        assert.deepEqual(run(listB, { mapId: 1, eventId: 5 }), ['AFTER']);

        // Same event-scoped key on another event or map runs independently.
        assert.deepEqual(run(listA, { mapId: 1, eventId: 6 }), ['FIRST']);
        assert.deepEqual(run(listA, { mapId: 2, eventId: 5 }), ['FIRST']);
        assert.deepEqual(run(listA, { mapId: 2, eventId: 5 }), ['AFTER']);

        // Global scope runs only once across all maps and events.
        assert.deepEqual(run(listGlobal, { mapId: 1, eventId: 1 }), ['FIRST']);
        assert.deepEqual(run(listGlobal, { mapId: 9, eventId: 42 }), ['AFTER']);

        // Clearing self-switches does not reverse Once.
        context.$gameSelfSwitches.clear();
        assert.deepEqual(run(listA, { mapId: 1, eventId: 5 }), ['AFTER']);
        assert.deepEqual(run(listGlobal, { mapId: 1, eventId: 1 }), ['AFTER']);

        // Save/load round-trip of $gameSystem preserves Once state.
        const saved = JSON.stringify(context.$gameSystem);
        context.$gameSystem = JSON.parse(saved);
        assert.deepEqual(run(listA, { mapId: 1, eventId: 5 }), ['AFTER']);
        assert.deepEqual(run(listGlobal, { mapId: 1, eventId: 1 }), ['AFTER']);

        // Without Else branch, second run simply skips.
        const noElse = onceBlock('event', 'solo', { withElse: false });
        assert.deepEqual(run(noElse, { mapId: 3, eventId: 1 }), ['FIRST']);
        assert.deepEqual(run(noElse, { mapId: 3, eventId: 1 }), []);
    });
}
