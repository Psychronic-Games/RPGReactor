// What the event command audit of 2026-12-03 fixed, one test per join that was wrong.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const src = (...parts) => path.join(editorRoot, 'src', ...parts);
const runtime = name => fs.readFileSync(path.join(editorRoot, '..', 'runtime', name), 'utf8');
const EventCommandList = require(src('event', 'EventCommandList.js'));
const LoopEditor = require(src('event', 'commands', 'LoopEditor.js'));
const ControlVariablesEditor = require(src('event', 'commands', 'ControlVariablesEditor.js'));

const cmd = (code, indent, parameters = []) => ({ code, indent, parameters });
const body = [cmd(250, 1, [{ name: 'Bell', volume: 90, pitch: 100, pan: 0 }])];
const repeat = () => [...LoopEditor.build({ mode: 'repeatCount', count: { type: 'constant', value: 3 }, counterVariable: 7 }, body, 0), cmd(0, 0)];
const whileLoop = () => [...LoopEditor.build({ mode: 'whileVariable', variableId: 3, comparison: 'less', right: { type: 'constant', value: 5 } }, body, 0), cmd(0, 0)];

test('a row cannot be added among the rows a made loop is built from', () => {
    const list = repeat();
    const loop = list.findIndex(row => row.code === 112);
    assert.equal(list[loop - 1].code, 122, 'the counter starts before the Loop row');
    // After the Loop row, after its check, after the check's Break Loop: all land after the check's End.
    for (const at of [loop + 1, loop + 2, loop + 3]) {
        assert.equal(EventCommandList.safeInsertionIndex(list, at), loop + 4, `row ${at}`);
    }
    // Between the counter and the Loop row: before the counter.
    assert.equal(EventCommandList.safeInsertionIndex(list, loop), loop - 1);
    // After the counter's step: before it, still in the body.
    const close = list.findIndex(row => row.code === 413);
    const step = list.slice(0, close).map(row => row.code).lastIndexOf(122);
    assert.equal(EventCommandList.safeInsertionIndex(list, step + 1), step);
    // A row put where each of those sends it leaves the loop the kind it was made as.
    for (const at of [loop, loop + 1, loop + 2, loop + 3, step + 1]) {
        const edited = repeat();
        const index = EventCommandList.safeInsertionIndex(edited, at);
        const inside = index > loop && index < close;
        edited.splice(index, 0, cmd(230, inside ? 1 : 0, [10]));
        const start = edited.findIndex(row => row.code === 112) - 1;
        const end = edited.findIndex(row => row.code === 413);
        assert.equal(LoopEditor.parse(edited.slice(start, end + 1))?.config?.mode, 'repeatCount', `row ${at}`);
    }
    // An ordinary Loop is untouched.
    const plain = [cmd(112, 0), cmd(230, 1, [5]), cmd(0, 1), cmd(413, 0), cmd(0, 0)];
    assert.equal(EventCommandList.safeInsertionIndex(plain, 1), 1);
});

test('the exit check of a "while a variable" loop goes with its loop', () => {
    const list = whileLoop();
    const loop = list.findIndex(row => row.code === 112);
    const close = list.findIndex(row => row.code === 413);
    for (const index of [loop, loop + 1, loop + 2, loop + 3, close]) {
        assert.deepEqual(EventCommandList.generatedLoopRangeContaining(list, index), { start: loop, end: close }, `row ${index}`);
    }
    assert.equal(EventCommandList.generatedLoopRangeContaining(list, loop + 4), null, 'a body row is its own');
});

test('a Show Choices choice keeps its own commands when a choice before it is cleared', () => {
    const before = () => [
        cmd(102, 0, [['A', 'B', 'C'], -1, 0, 2, 0]),
        cmd(402, 0, [0, 'A']), cmd(230, 1, [1]), cmd(0, 1),
        cmd(402, 0, [1, 'B']), cmd(230, 1, [2]), cmd(0, 1),
        cmd(402, 0, [2, 'C']), cmd(230, 1, [3]), cmd(0, 1),
        cmd(404, 0), cmd(0, 0)
    ];
    const edited = [cmd(102, 0, [['A', 'C'], -1, 0, 2, 0]), cmd(402, 0, [0, 'A']), cmd(0, 1), cmd(402, 0, [1, 'C']), cmd(0, 1), cmd(404, 0)];
    assert.deepEqual(EventCommandList.lostChoiceBranches(before(), 0, edited), [{ code: 402, label: 'B', count: 1 }]);
    const list = before();
    EventCommandList.replaceChoiceStructure(list, 0, JSON.parse(JSON.stringify(edited)));
    const waits = list.filter(row => row.code === 230).map(row => row.parameters[0]);
    assert.deepEqual(waits, [1, 3], 'A and C keep theirs; B\'s go');
    const afterC = list.findIndex(row => row.code === 402 && row.parameters[1] === 'C');
    assert.equal(list[afterC + 1].parameters[0], 3);
    // A renamed choice keeps the commands of the choice it replaced.
    assert.deepEqual(EventCommandList.matchChoiceBodies(['A', 'B', 'C'], ['A', 'X', 'C']), [0, 1, 2]);
    assert.deepEqual(EventCommandList.matchChoiceBodies(['A', 'B'], ['A', 'B', 'New']), [0, 1, -1]);
});

test('Control Variables Random takes its two numbers in either order', () => {
    const editor = Object.create(ControlVariablesEditor.prototype);
    Object.assign(editor, { startId: 4, endId: 4, singleVariable: true, operationType: 0, operand: 2, value: 10, param1: 5, param2: 0 });
    assert.deepEqual(editor.buildCommand().parameters.slice(3, 6), [2, 5, 10]);
    Object.assign(editor, { value: 5, param1: 10 });
    assert.deepEqual(editor.buildCommand().parameters.slice(3, 6), [2, 5, 10]);
    Object.assign(editor, { operand: 0, value: 10, param1: 5 });
    assert.deepEqual(editor.buildCommand().parameters.slice(3, 6), [0, 10, 5], 'only Random is reordered');
});

test('the list shows a stored 0 as 0, and a missing Wait as no wait', () => {
    const list = fs.readFileSync(src('event', 'EventCommandList.js'), 'utf8');
    for (const stale of ['params[2] || 60', 'params[10] || 60', 'params[1] || 60', 'params[0] || 60']) {
        assert.ok(!list.includes(stale), stale);
    }
    assert.match(list, /tt\(itemTypes\[params\[1\]\] \|\| 'Key Item'\)/, 'Select Item with no type is a key item, as in the game');
    for (const [file, index] of [['ShowBalloonIconEditor', 2], ['TintScreenEditor', 2], ['FlashScreenEditor', 2], ['ShakeScreenEditor', 3],
        ['SetWeatherEffectEditor', 3], ['TintPictureEditor', 3], ['MovePictureEditor', 11]]) {
        const source = fs.readFileSync(src('event', 'commands', file + '.js'), 'utf8');
        assert.ok(source.includes(`!!params[${index}]`), file);
        assert.ok(!source.includes(`params[${index}] !== undefined ? params[${index}] : true`), file);
    }
});

test('commands that ran where they should not are refused in the game', () => {
    const fight = runtime('reactor_fight.js');
    const start = fight.slice(fight.indexOf('"StartMapBattle", function(args)'));
    assert.match(start.slice(0, 500), /if \(\$gameParty\.inBattle\(\)\) return;/);
    const remove = fight.slice(fight.indexOf('"RemoveUnit", function(args)'));
    assert.match(remove.slice(0, 500), /if \(!\(eventId > 0\)\) return;/);
    assert.match(fight, /if \(target && !target\.gone && this\.character\(target\) && !this\.character\(target\)\._erased\) return;/, 'a goal unit that is no unit is won as defeat-all');
    const quests = runtime('reactor_quests.js');
    const log = quests.slice(quests.indexOf('"OpenQuestLog", function(args)'));
    assert.match(log.slice(0, 400), /\$gameParty\.inBattle\(\)\) return;/);
    assert.match(log.slice(0, 900), /if \(!ReactorQuests\.featureOn\(\)\) return;/);
    assert.match(runtime('reactor_objects_interpreter.js'), /const tileset = \$dataTilesets\[params\[0\]\];\n[^\n]*\n    if \(!tileset\) return true;/);
    assert.match(runtime('reactor_vehicles.js'), /riding === "boat" \|\| riding === "ship" \|\| riding === "airship"\) \{ player\(\)\.getOffVehicle\(\); return; \}/);
});

test('Character Creation sets its switch when nothing is asked', () => {
    const source = runtime('reactor_character_creator.js');
    const open = source.slice(source.indexOf('    open(options = {}) {'), source.indexOf('    /** Whether the player must finish'));
    const calls = [];
    const make = config => new Function('$gameSwitches', '$gameParty', 'SceneManager', 'Scene_CharacterCreator', 'Scene_CharacterChoice',
        `const host = { config() { return ${JSON.stringify(config)}; }, current() { return null; }, settle() {}, ${open.trim().replace(/,\s*$/, '')} }; return host;`)(
        { setValue: (id, value) => calls.push([id, value]) }, { inBattle: () => false }, { push: () => calls.push('scene') }, 1, 2);
    assert.equal(make(null).open({ switchId: 9 }), false);
    assert.deepEqual(calls, [[9, false]]);
    calls.length = 0;
    assert.equal(make({ mode: 'build' }).open({ switchId: 9 }), true);
    assert.deepEqual(calls, ['scene']);
});

test('a pose that stays gives way to the next play, and waits pass over plays that never end', () => {
    const models = runtime('reactor_3d_models.js');
    assert.match(models, /\} else if \(!holder\.action \|\| !Number\.isFinite\(holder\.action\.until\)\) \{/);
    const effects = runtime('reactor_3d_effects.js');
    const at = effects.indexOf('Reactor3D.modelAnimationsBusy = function');
    const busy = effects.slice(at, effects.indexOf('\n};\n', at) + 4);
    const host = { modelInstanceKey: () => 'e1', _modelActions: {}, modelHolderFor() { return this.holder; } };
    new Function('Reactor3D', 'SceneManager', busy)(host, undefined);
    const who = {};
    host.holder = { action: { name: 'Spin', until: 500, repeat: true }, rules: [] };
    assert.equal(host.modelAnimationsBusy(who), false, 'a repeating play');
    host.holder = { action: { name: 'Spin', until: 500 }, rules: [{ trigger: 'action', name: 'Spin', repeat: true }] };
    assert.equal(host.modelAnimationsBusy(who), false, 'a rule that repeats');
    host.holder = { action: { name: 'Gear up', until: Infinity }, rules: [] };
    assert.equal(host.modelAnimationsBusy(who), false, 'a pose that stays');
    host.holder = { action: { name: 'Wave', until: 500 }, rules: [] };
    assert.equal(host.modelAnimationsBusy(who), true, 'a play that ends');
    host.holder = null;
    host._modelActions = { e1: [{ name: 'A', loops: true }] };
    assert.equal(host.modelAnimationsBusy(who), false, 'a queued play of a list that goes round');
    host._modelActions = { e1: [{ name: 'A' }] };
    assert.equal(host.modelAnimationsBusy(who), true);
    assert.match(effects, /Reactor3D\._modelEffectQueue = \{\};/, 'effects asked for are not kept for the next map');
});

test('Transform Light keeps what an earlier Transform Light set', () => {
    const lighting = runtime('reactor_3d_lighting.js');
    const from = lighting.indexOf('Reactor3D.transformLight = function');
    const body = lighting.slice(from, lighting.indexOf('\n};\n', from) + 4);
    const store = {};
    const host = {
        LIGHT_OVERRIDE_FIELDS: ['radius', 'intensity', 'color'],
        currentLightOverrides: () => store, currentLightMapId: () => 3, lightsTargeted: () => [],
        liveLightValues: () => ({}), parseColour: value => Number(value), overrideProgress: () => 1,
        mixColour: (a, b, t) => (t >= 1 ? b : a)
    };
    new Function('Reactor3D', 'Graphics', body)(host, { frameCount: 100 });
    host.transformLight('#lamps', { color: 0xff0000 }, 0);
    host.transformLight('#lamps', { intensity: 2 }, 30);
    assert.deepEqual(store['#lamps'].to, { intensity: 2, color: 0xff0000 });
    assert.equal(store['#lamps'].from.color, 0xff0000, 'the kept field stays where it had got to');
    host.transformLight('#lamps', null);
    assert.equal(store['#lamps'], undefined);
});

test('editor forms: the small joins', () => {
    const read = name => fs.readFileSync(src('event', 'commands', name), 'utf8');
    assert.match(read('PlayModelEffectEditor.js'), /own\.indexOf\(effect\.trigger\) < 0/, 'only effects the game fires by name');
    assert.match(read('Camera3DEditor.js'), /!events\.some\(event => String\(event\.id\) === eventId\)/, 'a stored event not on this map stays');
    assert.match(read('WaitForModel3DEditor.js'), /command \? 'all' : '0'/);
    assert.match(read('GetLocationInfoEditor.js'), /if \(!\(this\.x > 0\)\) this\.x = 1;/);
    assert.match(read('ShowBattleAnimationEditor.js'), /select\.disabled = !!this\.targetAll;/);
    assert.match(read('BattleProcessingEditor.js'), /missing\.selected = true;/);
    assert.match(read('QuestCommandEditor.js'), /questSelect\.value === String\(currentQuest\)\) list\.push\(\[current,/);
    const LightCommandEditor = require(src('event', 'commands', 'LightCommandEditor.js'));
    const saved = global.window;
    global.window = undefined;
    try {
        const line = LightCommandEditor.summary('TransformLight', { target: 'lamp', reset: 'true', duration: '60' });
        assert.ok(!/60f/.test(line), line);
        assert.match(LightCommandEditor.summary('TransformLight', { target: 'lamp', intensity: '2', duration: '60' }), /60f$/);
    } finally {
        global.window = saved;
    }
    const manager = fs.readFileSync(src('EventManager.js'), 'utf8');
    const inn = manager.slice(manager.indexOf("if (kind === 'inn')"), manager.indexOf("'Inn', [page]"));
    assert.equal((inn.match(/code: 0, indent/g) || []).length, 4, 'each body of the Inn ends on its own empty row');
});

test('Reactor commands with their own dialog read as a line, not as stored settings', () => {
    const context = {
        events: [{ id: 3, name: 'Guard' }], interfaces: [{ id: 4, name: 'Shop Menu' }],
        key: name => ({ 'cam3d.mode.thirdPerson': 'Third person', 'cam3d.pitch': 'Pitch (blank = unchanged)', 'cam3d.distance': 'Distance:', 'cam3d.focus.player': 'The player' }[name] || name),
        switchName: id => `S[${id}]`, variableName: id => `V[${id}]`
    };
    const line = (name, args) => EventCommandList.reactorSummary(name, args, context);
    assert.equal(line('PlayModelAnimation', { target: '0', animation: 'Wave', wait: 'true' }), 'This Event → Wave (Wait)');
    assert.equal(line('PlayModelAnimation', { target: '3', animation: '', wait: 'true' }), 'EV003: Guard → Stop');
    assert.equal(line('SetModelAnimationSpeed', { target: '-1', speed: '50' }), 'Player → 50%');
    assert.equal(line('PlayModelEffect', { target: '9', effect: 'Sparks' }), 'Target 9 → Sparks');
    assert.equal(line('SpeakModel3D', { operation: 'speak', target: '3', audio: 'voice/hello', wait: 'false' }), 'EV003: Guard → hello');
    assert.equal(line('SpeakModel3D', { operation: 'stop', target: '0' }), 'This Event → Stop');
    assert.equal(line('ChangeCamera3D', { mode: 'thirdPerson', pitch: '25', yaw: '', distance: '6', fov: '', focus: 'player', duration: '60', wait: 'true' }),
        'Third person, Pitch 25°, Distance 6, The player · 60 frames (Wait)');
    assert.equal(line('TransformModel3D', { target: '0', offsetX: '0', offsetY: '-1', offsetZ: '0.5', yaw: '90', pitch: '0', roll: '0', scaleX: '2', scaleY: '2', scaleZ: '2', duration: '30', wait: 'false' }),
        'This Event → (+0, -1, +0.5), Rotate 90°, 0°, 0°, Scale ×2 · 30 frames');
    assert.equal(line('TransformModel3D', { target: '0', scaleX: '1', scaleY: '1', scaleZ: '1' }), 'This Event → Reset');
    assert.equal(line('ScopedWait', { target: 'all', mode: 'actions' }), 'Everything: Last action');
    assert.equal(line('ScopedWait', { target: '0', mode: 'duration', duration: '45' }), 'This Event: 45 frames');
    assert.equal(line('ScopedWait', { target: '0', mode: 'switch', switchId: '7', switchValue: 'true' }), 'This Event: Switch S[7] = ON');
    assert.equal(line('ScopedWait', { target: '0', mode: 'variable', variableId: '2', op: '>=', value: '5' }), 'This Event: Variable V[2] >= 5');
    assert.equal(line('CallUserInterface', { interfaceId: '4' }), '0004: Shop Menu');
    assert.equal(line('ShowVideoSurface', { id: 2, movie: 'movies/intro.webm', target: 'event', eventId: 3, wait: 'true', corners: [{ x: 0, y: 0 }] }), '#2: intro.webm, EV003: Guard (Wait)');
    assert.equal(line('TransformVideoSurface', { id: 2, width: 320, opacity: 128 }), '#2: width 320, opacity 128');
    assert.equal(line('StopVideoSurface', { id: 2 }), '#2');
    assert.equal(line('SomethingElse', {}), null);
    // And the list uses it before the fallback that lists the settings.
    const source = fs.readFileSync(src('event', 'EventCommandList.js'), 'utf8');
    assert.ok(source.indexOf('EventCommandList.reactorSummary(params[1]') < source.indexOf('// 357: append args object'));
});

// The owner's decisions on the audit's open questions (2026-12-03).

test('a light switched by its tag takes the lights switched by name with it', () => {
    const lighting = runtime('reactor_3d_lighting.js');
    const from = lighting.indexOf('Reactor3D.setLightOn = function');
    const body = lighting.slice(from, lighting.indexOf('\n};\n', from) + 4);
    const map = {};
    const host = { currentLightMapId: () => 5, lightsTargeted: key => (key === '#lamps' ? [{ id: 'lamp', tag: 'lamps' }, { id: 'other', tag: 'lamps' }] : []) };
    new Function('Reactor3D', '$gameMap', body)(host, map);
    host.setLightOn('lamp', false);
    host.setLightOn('porch', false);
    host.setLightOn('#lamps', true);
    assert.deepEqual(map._reactorLightStates[5], { porch: false, '#lamps': true });
    host.setLightOn('lamp', false);
    assert.equal(map._reactorLightStates[5].lamp, false, 'and a later switch by name still wins');
});

test('an event names its highest switch and variable, for the offer to raise the maximum', () => {
    const EventEditor = require(src('event', 'EventEditor.js'));
    const uses = require(src('database', 'SwitchVariableUses.js'));
    const event = { pages: [
        { conditions: { switch1Valid: true, switch1Id: 12, switch2Valid: false, switch2Id: 99, variableValid: true, variableId: 7 },
            list: [cmd(121, 0, [30, 34, 0]), cmd(122, 0, [150, 150, 0, 0, 5]), cmd(0, 0)] },
        { conditions: {}, list: [cmd(103, 0, [40, 3]), cmd(0, 0)] }
    ] };
    assert.deepEqual(EventEditor.highestNumbers(event, uses), { switch: 34, variable: 150 });
    assert.deepEqual(EventEditor.highestNumbers({ pages: [] }, uses), { switch: 0, variable: 0 });
    const source = fs.readFileSync(src('event', 'EventEditor.js'), 'utf8');
    assert.match(source, /if \(changed\) this\._offerMaximums\(committed\);/);
    const SwitchVariablePicker = require(src('event', 'SwitchVariablePicker.js'));
    assert.equal(typeof SwitchVariablePicker.applyMaximum, 'function');
    assert.deepEqual(SwitchVariablePicker.resizeNames(['', 'a', 'b'], 4), ['', 'a', 'b', '', '']);
});

test('a troop page is not offered the commands that only act on the map', () => {
    const EventCommandPicker = require(src('event', 'EventCommandPicker.js'));
    const picker = Object.create(EventCommandPicker.prototype);
    picker.context = 'troop';
    assert.equal(picker._available({ name: 'Play Model Animation', code: 357, reactor: 'PlayModelAnimation' }), false);
    assert.equal(picker._available({ name: 'Start Battle on Map', code: 357, reactor: 'StartMapBattle' }), false);
    assert.equal(picker._available({ name: 'Speak 3D Dialogue', code: 357, reactor: 'SpeakModel3D' }), true);
    assert.equal(picker._available({ name: 'Show Text', code: 101 }), true);
    picker.context = 'map';
    assert.equal(picker._available({ name: 'Play Model Animation', code: 357, reactor: 'PlayModelAnimation' }), true);
    assert.match(fs.readFileSync(src('database', 'DatabaseTroopEditor.js'), 'utf8'), /this\.commandPicker\.fixedContext = 'troop';/);
});

test('the decisions: the joins that are read from the source', () => {
    const read = name => fs.readFileSync(src('event', 'commands', name), 'utf8');
    // One list of followers and props for every 3D command.
    for (const file of ['PlayModelAnimationEditor.js', 'SpeakModel3DEditor.js', 'TransformModel3DEditor.js', 'WaitForModel3DEditor.js', 'PlayModelEffectEditor.js']) {
        assert.match(read(file), /extraTargets\(\)/, file);
    }
    const editor = fs.readFileSync(src('event', 'EventEditor.js'), 'utf8');
    assert.match(editor, /Paste over this page\?/, 'Paste Page asks before it replaces a page with commands');
    assert.match(editor, /JSON\.stringify\(spec \|\| null\) === JSON\.stringify\(opened \|\| null\)\) return;/, 'a model this window did not change is not written back');
    assert.match(fs.readFileSync(src('event', 'BattleSetup.js'), 'utf8'), /Number\.isFinite\(verdict\.height\) \? \{ height: verdict\.height, z: verdict\.z \} : \{\}/, 'a tile pick says its floor');
    assert.match(runtime('reactor_3d.js'), /parsed\.state\.pitch !== undefined\) look\.pitch = null;/, 'a pitch the camera command gives is used');
    assert.match(runtime('reactor_3d_effects.js'), /if \(!Reactor3D\.modelHolderFor\(character\)\n\s*&& !\(Reactor3D\.characterModelSpec && Reactor3D\.characterModelSpec\(character\)\)\) return;/, 'no play is queued where nothing shows a model');
    assert.match(runtime('reactor_3d_models.js'), /if \(character\._reactorTransform \|\| state\.liveBase\) \{/, 'Transform 3D Model reaches a model drawn flat');
});
