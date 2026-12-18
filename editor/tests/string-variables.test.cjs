'use strict';
// First-class string storage in Control Variables (Text operand) and string
// comparisons in Conditional Branch (Variable › Text), plus empty-string
// preservation in Game_Variables.prototype.value.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const ReactorEventCommandCodec = require('../src/event/commands/ReactorEventCommandCodec.js');
const ControlVariablesEditor = require('../src/event/commands/ControlVariablesEditor.js');
const ConditionalBranchEditor = require('../src/event/commands/ConditionalBranchEditor.js');
const EventCommandList = require('../src/event/EventCommandList.js');
const SwitchVariableUses = require('../src/database/SwitchVariableUses.js');
const plain = value => JSON.parse(JSON.stringify(value));

function createRuntimeWorld() {
    const context = { console, Math, JSON };
    vm.createContext(context);
    vm.runInContext('Number.prototype.clamp = function(a, b) { return Math.min(Math.max(this, a), b); };', context);
    vm.runInContext(
        fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_objects.js'), 'utf8'),
        context,
        { filename: 'reactor_objects.js' }
    );
    vm.runInContext(
        fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_objects_interpreter.js'), 'utf8'),
        context,
        { filename: 'reactor_objects_interpreter.js' }
    );
    const log = [];
    vm.runInContext(`
        var $dataSystem = { variables: ['', 'Name', 'Title', 'Empty', 'Unset'] };
        var $gameSystem = {};
        var ImageManager = { loadFace() {}, loadPicture() {} };
        var $gameMap = { mapId: () => 1, refreshIfNeeded() {}, requestRefresh() {} };
        var $gameVariables = new Game_Variables();
        var $gameMessage = {
            isBusy: () => false, setFaceImage() {}, setFacePlay() {}, setBackground() {},
            setPositionType() {}, setSpeakerName() {}, add: text => __log.push(text)
        };
    `, Object.assign(context, { __log: log }));

    const run = list => {
        log.length = 0;
        const interpreter = new context.Game_Interpreter();
        interpreter.setup([...list, { code: 0, indent: 0, parameters: [] }], 1);
        for (let steps = 0; interpreter._list; steps++) {
            assert.ok(steps < 500, 'interpreter terminates');
            interpreter.executeCommand();
        }
        return log.slice();
    };
    return { context, run };
}

test('Control Variables Text operand uses stock 7-parameter Script layout and round-trips cleanly', () => {
    for (const text of ['Hero', '', 'Line 1\n"Quoted" \\V[1]', 'こんにちは']) {
        const editor = new ControlVariablesEditor(null, null);
        Object.assign(editor, { startId: 2, endId: 3, singleVariable: false, operationType: 0, operand: 6, textValue: text });
        const cmd = editor.buildCommand();
        assert.equal(cmd.code, 122);
        assert.equal(cmd.parameters.length, 7);
        assert.deepEqual(cmd.parameters.slice(0, 4), [2, 3, 0, 4]);
        assert.equal(ControlVariablesEditor.parseTextCommand(cmd), text);

        const reopened = new ControlVariablesEditor(null, null);
        assert.equal(reopened.loadCommand(cmd), true);
        assert.equal(reopened.operand, 6);
        assert.equal(reopened.textValue, text);
        assert.deepEqual(reopened.buildCommand(), cmd);
    }

    // Hand-edited body reopens as Script without losing text.
    const edited = ControlVariablesEditor.buildTextCommand({ startId: 1, endId: 1, operationType: 0, text: 'Hi' });
    edited.parameters[4] += ' + "!"';
    assert.equal(ControlVariablesEditor.parseTextCommand(edited), null);
    const reopened = new ControlVariablesEditor(null, null);
    reopened.loadCommand(edited);
    assert.equal(reopened.operand, 4);
    assert.equal(reopened.value, edited.parameters[4]);
});

test('Conditional Branch Variable Text serializes cleanly and round-trips all operators', () => {
    for (const operator of ConditionalBranchEditor.VARIABLE_TEXT_OPERATORS) {
        for (const ignoreCase of [false, true]) {
            const editor = new ConditionalBranchEditor(null, null);
            Object.assign(editor, {
                conditionType: 1,
                variableId: 4,
                variableValueType: 2,
                variableTextOperator: operator,
                variableTextValue: 'Fire Sword',
                variableTextIgnoreCase: ignoreCase
            });
            const cmd = editor.buildCommands()[0];
            assert.equal(cmd.code, 111);
            assert.equal(cmd.parameters[0], 12);
            const parsed = ReactorEventCommandCodec.parseCommand(cmd, 'variableTextCondition');
            assert.deepEqual(plain(parsed.data), {
                variableId: 4,
                operator,
                value: 'Fire Sword',
                ignoreCase
            });

            const reopened = new ConditionalBranchEditor(null, null);
            reopened.parseCommand(cmd);
            assert.equal(reopened.conditionType, 1);
            assert.equal(reopened.variableId, 4);
            assert.equal(reopened.variableValueType, 2);
            assert.equal(reopened.variableTextOperator, operator);
            assert.equal(reopened.variableTextValue, 'Fire Sword');
            assert.equal(reopened.variableTextIgnoreCase, ignoreCase);
            assert.deepEqual(reopened.buildCommands()[0], cmd);
        }
    }

    // Hand-edited script falls back to Script conditionType 12.
    const text = ConditionalBranchEditor.createVariableTextText({
        variableId: 1, operator: 'equal', value: 'yes', ignoreCase: false
    }) + ' || true';
    const reopened = new ConditionalBranchEditor(null, null);
    reopened.parseCommand({ code: 111, indent: 0, parameters: [12, text] });
    assert.equal(reopened.conditionType, 12);
    assert.equal(reopened.scriptText, text);
});

test('EventCommandList formats Control Variables Text and Conditional Branch Variable Text', () => {
    const list = Object.create(EventCommandList.prototype);
    list.eventEditor = {
        databaseManager: {
            getSystem: () => ({ variables: ['', 'HeroName', 'Title'] })
        }
    };

    const setCmd = ControlVariablesEditor.buildTextCommand({ startId: 1, endId: 1, operationType: 0, text: 'Chrono' });
    assert.equal(list.getCommandInfo(setCmd, { list: [] }, 0).description, '#0001 HeroName = "Chrono"');

    const appendCmd = ControlVariablesEditor.buildTextCommand({ startId: 1, endId: 1, operationType: 1, text: ' II' });
    assert.equal(list.getCommandInfo(appendCmd, { list: [] }, 0).description, '#0001 HeroName += " II"');

    const condCmd = {
        code: 111, indent: 0, parameters: [12, ConditionalBranchEditor.createVariableTextText({
            variableId: 1, operator: 'contains', value: 'ron', ignoreCase: true
        })]
    };
    assert.equal(list.getCommandInfo(condCmd, { list: [] }, 0).description,
        'Variable #0001 HeroName Contains "ron" (Ignore Case)');
});

test('SwitchVariableUses detects variable references inside Variable Text branches', () => {
    const condCmd = {
        code: 111, indent: 0, parameters: [12, ConditionalBranchEditor.createVariableTextText({
            variableId: 7, operator: 'startsWith', value: 'Quest_', ignoreCase: false
        })]
    };
    const refs = SwitchVariableUses.commandRefs(condCmd.code, condCmd.parameters);
    assert.ok(refs.some(([kind, id]) => kind === 'variable' && id === 7));
});

test('runtime stores, concatenates, preserves empty strings, and evaluates all text branch operators', () => {
    const { context, run } = createRuntimeWorld();

    // Set string, append string, and store empty string "".
    run([
        ControlVariablesEditor.buildTextCommand({ startId: 1, endId: 1, operationType: 0, text: 'Fire' }),
        ControlVariablesEditor.buildTextCommand({ startId: 1, endId: 1, operationType: 1, text: ' Sword' }),
        ControlVariablesEditor.buildTextCommand({ startId: 3, endId: 3, operationType: 0, text: '' })
    ]);
    assert.equal(context.$gameVariables.value(1), 'Fire Sword');
    assert.strictEqual(context.$gameVariables.value(3), '', 'empty string is preserved rather than coerced to 0');
    assert.strictEqual(context.$gameVariables.value(4), 0, 'unset variables still return 0');

    const checkBranch = (variableId, operator, value, ignoreCase) => {
        const header = {
            code: 111, indent: 0, parameters: [12, ConditionalBranchEditor.createVariableTextText({
                variableId, operator, value, ignoreCase
            })]
        };
        const out = run([
            header,
            { code: 101, indent: 1, parameters: ['', 0, 0, 2, ''] },
            { code: 401, indent: 1, parameters: ['MATCH'] },
            { code: 412, indent: 0, parameters: [] }
        ]);
        return out.includes('MATCH');
    };

    assert.equal(checkBranch(1, 'equal', 'Fire Sword', false), true);
    assert.equal(checkBranch(1, 'equal', 'fire sword', false), false);
    assert.equal(checkBranch(1, 'equal', 'fire sword', true), true);
    assert.equal(checkBranch(1, 'notEqual', 'Ice Sword', false), true);
    assert.equal(checkBranch(1, 'notEqual', 'fire sword', true), false);
    assert.equal(checkBranch(1, 'contains', 'Swor', false), true);
    assert.equal(checkBranch(1, 'contains', 'swor', false), false);
    assert.equal(checkBranch(1, 'contains', 'swor', true), true);
    assert.equal(checkBranch(1, 'startsWith', 'Fire', false), true);
    assert.equal(checkBranch(1, 'startsWith', 'fire', true), true);
    assert.equal(checkBranch(1, 'endsWith', 'Sword', false), true);
    assert.equal(checkBranch(1, 'endsWith', 'SWORD', true), true);

    // Empty string matches "" and does not match "0".
    assert.equal(checkBranch(3, 'equal', '', false), true);
    assert.equal(checkBranch(3, 'equal', '0', false), false);

    // Unset variable (numeric 0) does not falsely match string checks.
    assert.equal(checkBranch(4, 'equal', '0', false), false);
    assert.equal(checkBranch(4, 'equal', '', false), false);
    assert.equal(checkBranch(4, 'contains', '0', false), false);
    assert.equal(checkBranch(4, 'notEqual', '0', false), true);
    assert.equal(checkBranch(4, 'notEqual', '0', true), true);

    // Game_Variables.value still coerces NaN and false to 0 while keeping empty strings.
    context.$gameVariables._data[5] = NaN;
    context.$gameVariables._data[6] = false;
    assert.equal(context.$gameVariables.value(5), 0);
    assert.equal(context.$gameVariables.value(6), 0);
    assert.equal(context.$gameVariables.value(3), '');
});
