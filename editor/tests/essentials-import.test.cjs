const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

// A Pokémon Essentials game (RPG Maker XP): its Data/*.dat becomes database records, and its events' calls run in
// RR_PokemonEssentials. The creatures, moves and trainers here are made up.
const legacy = path.resolve(__dirname, '..', 'src', 'legacy');
const C = require(path.join(legacy, 'RgssConvert.js'));
const E = require(path.join(legacy, 'EssentialsData.js'));
const { marshal } = require('./helpers/ruby-marshal.cjs');
const { fightWorld } = require('./helpers/fight-world.cjs');

const SCRIPT = `module Essentials
  VERSION = "21.1"
end
module Settings
  SCREEN_WIDTH = 512
  SCREEN_HEIGHT = 384
  MAX_COINS = 99_999
  NEW_AMOUNTS = false
end
GameData::TerrainTag.register({
  :id                   => :Meadow,
  :id_number            => 2,
  :land_wild_encounters => true
})
GameData::TerrainTag.register({
  :id        => :Step,
  :id_number => 1,
  :ledge     => true
})
GameData::TerrainTag.register({
  :id                 => :Nothing,
  :id_number          => 13,
  :ignore_passability => true
})
ItemHandlers::UseOnPokemon.add(:SALVE, proc { |item, qty, pkmn, screen|
  next pbHPItem(pkmn, 20, screen)
})

ItemHandlers::UseOnPokemon.copy(:SALVE, :HONEYDEW)
ItemHandlers::UseOnPokemon.add(:TONIC, proc { |item, qty, pkmn, screen|
  next pbHPItem(pkmn, (Settings::NEW_AMOUNTS) ? 60 : 50, screen)
})
ItemHandlers::UseOnPokemon.add(:BALM, proc { |item, qty, pkmn, screen|
  if pkmn.fainted? || pkmn.status != :BURN
    next false
  end
  pkmn.heal_status
})
ItemHandlers::UseOnPokemon.add(:SPARK, proc { |item, qty, pkmn, screen|
  if !pkmn.fainted?
    next false
  end
  pkmn.hp = (pkmn.totalhp / 2).floor
})
`;

const own = (kind, fields) => Object.assign({ __class: 'GameData::' + kind }, fields);
const table = (kind, records) => ({ __hash: records.map(r => [r.id, own(kind, r)]) });
const stats = (HP, ATTACK, DEFENSE, SPECIAL_ATTACK, SPECIAL_DEFENSE, SPEED) => ({ __hash: Object.entries({ HP, ATTACK, DEFENSE, SPECIAL_ATTACK, SPECIAL_DEFENSE, SPEED }) });
const move = (id, real_name, type, category, power, extra = {}) => Object.assign({ id, real_name, type, category, power, accuracy: 100, total_pp: 20, target: 'NearOther', priority: 0, function_code: 'None', effect_chance: 0, real_description: 'A move.' }, extra);
const item = (id, real_name, pocket, extra = {}) => Object.assign({ id, real_name, pocket, price: 100, flags: [], consumable: true, move: null, real_description: 'An item.' }, extra);

const DATA = {
    types: table('Type', [
        { id: 'PLAIN', real_name: 'Plain', weaknesses: [], resistances: [], immunities: ['GLOOM'], pseudo_type: false },
        { id: 'MOSS', real_name: 'Moss', weaknesses: ['EMBER'], resistances: ['MOSS'], immunities: [], pseudo_type: false },
        { id: 'EMBER', real_name: 'Ember', weaknesses: [], resistances: ['EMBER', 'MOSS'], immunities: [], pseudo_type: false },
        { id: 'GLOOM', real_name: 'Gloom', weaknesses: ['EMBER'], resistances: [], immunities: ['PLAIN'], pseudo_type: false },
        { id: 'WHAT', real_name: '???', weaknesses: [], resistances: [], immunities: [], pseudo_type: true }]),
    moves: table('Move', [
        move('NUDGE', 'Nudge', 'PLAIN', 0, 40), move('SPRIG', 'Sprig', 'MOSS', 1, 50, { function_code: 'BurnTarget', effect_chance: 30 }), move('SULK', 'Sulk', 'PLAIN', 2, 0, { function_code: 'LowerTargetAttack1' }),
        move('SIP', 'Sip', 'MOSS', 1, 60, { function_code: 'HealUserByHalfOfDamageDone', total_pp: 5 }), move('BULKUP', 'Bulk', 'PLAIN', 2, 0, { function_code: 'RaiseUserDefense2', target: 'User', accuracy: 0, priority: 1 }),
        move('ODDITY', 'Oddity', 'PLAIN', 2, 0, { function_code: 'StartSomethingOdd', target: 'BothSides' }), move('CUT', 'Cut', 'PLAIN', 0, 50)]),
    items: table('Item', [
        item('SALVE', 'Salve', 'Medicine'), item('TONIC', 'Tonic', 'Medicine'), item('HONEYDEW', 'Honeydew', 'Berries'), item('BALM', 'Balm', 'Medicine'), item('SPARK', 'Spark', 'Medicine'),
        item('POKEBALL', 'Ball', 'PokeBalls', { flags: ['PokeBall'] }), item('ATLAS', 'Atlas', 'KeyItems', { flags: ['KeyItem'], consumable: false }), item('TM01', 'TM01', 'Machines', { move: 'SIP' })]),
    species: table('Species', [
        { id: 'SPROUTLE', species: 'SPROUTLE', form: 0, real_name: 'Sproutle', types: ['MOSS'], base_stats: stats(45, 49, 49, 65, 65, 45), base_exp: 64, growth_rate: 'Medium', catch_rate: 255,
            moves: [[1, 'NUDGE'], [3, 'SULK'], [5, 'SPRIG'], [7, 'BULKUP'], [9, 'CUT'], [16, 'ODDITY']], tutor_moves: ['SIP'], egg_moves: [], evolutions: [['SPROUTREE', 'Level', 16, false]] },
        { id: 'SPROUTREE', species: 'SPROUTREE', form: 0, real_name: 'Sproutree', types: ['MOSS', 'GLOOM'], base_stats: stats(60, 62, 63, 80, 80, 60), base_exp: 142, growth_rate: 'Medium', catch_rate: 45,
            moves: [[1, 'NUDGE'], [16, 'SIP']], tutor_moves: [], egg_moves: [], evolutions: [['SPROUTLE', 'Level', 16, true]] },
        { id: 'CINDER', species: 'CINDER', form: 0, real_name: 'Cinder', types: ['EMBER'], base_stats: stats(39, 52, 43, 60, 50, 65), base_exp: 70, growth_rate: 'Fast', catch_rate: 190, moves: [[1, 'NUDGE']], tutor_moves: [], egg_moves: [], evolutions: [] },
        { id: 'CINDER_1', species: 'CINDER', form: 1, real_name: 'Cinder', real_form_name: 'Cold', types: ['PLAIN'], base_stats: stats(39, 52, 43, 60, 50, 65), base_exp: 70, growth_rate: 'Fast', catch_rate: 190, moves: [[1, 'NUDGE']], evolutions: [] }]),
    trainer_types: table('TrainerType', [{ id: 'RAMBLER', real_name: 'Rambler', base_money: 16 }]),
    trainers: { __hash: [[['RAMBLER', 'Bo', 0], own('Trainer', { id: ['RAMBLER', 'Bo', 0], trainer_type: 'RAMBLER', real_name: 'Bo', version: 0, items: [], real_lose_text: 'Well walked!',
        pokemon: [{ __hash: [['species', 'CINDER'], ['level', 4]] }, { __hash: [['species', 'SPROUTLE'], ['level', 5], ['moves', ['SULK', 'SIP']]] }] })]] },
    encounters: table('Encounter', [{ id: '1_0', map: 1, version: 0, step_chances: { __hash: [['Land', 20]] }, types: { __hash: [['Land', [[60, 'SPROUTLE', 2, 3], [20, 'CINDER', 3, 3]]]] } }]),
    metadata: { __hash: [[0, own('Metadata', { id: 0, start_money: 500, home: [1, 2, 0, 2], real_storage_creator: 'Kim' })]] },
    player_metadata: { __hash: [[1, own('PlayerMetadata', { id: 1, trainer_type: 'RAMBLER', walk_charset: 'walker', home: null })]] }
};
const files = Object.fromEntries(Object.entries(DATA).map(([name, value]) => [`Data/${name}.dat`, marshal(value)]));
const read = (rel) => files[rel] || null;
const constants = C.scriptConstants([SCRIPT]);
const keyed = (list, key) => list.find(r => r && String(r.note || '').includes(`<rrKey: ${key}>`));

/** The records on an otherwise empty XP database. */
function records() {
    const db = { actors: [null, { id: 1, name: 'Player', characterName: '' }], classes: [null], skills: [null, { id: 1, name: 'Attack', note: '' }], items: [null], enemies: [null], states: [null, { id: 1, name: 'Knockout', note: '', restriction: 4, priority: 100, traits: [], autoRemovalTiming: 0, minTurns: 1, maxTurns: 1 }] };
    const troops = [null], sys = { elements: ['', 'Fire'], skillTypes: ['', 'Skill'] };
    const game = E.open({ read, scripts: [SCRIPT], constants });
    game.apply(db, troops, { elements: ['', 'Fire'] });
    game.applySystem(sys);
    return { game, db, troops, sys };
}

test('types, moves, items, species and trainers become database records after XP\'s own', () => {
    const { game, db, troops, sys } = records();
    assert.deepEqual(sys.elements, ['', 'Fire', 'Plain', 'Moss', 'Ember', 'Gloom']);
    assert.deepEqual([sys.skillTypes[2], sys.rrFeatures.enemyLevels], ['Moves', true]);
    assert.deepEqual(db.states.slice(2).map(s => s.name), ['Poison', 'Burn', 'Paralysis', 'Sleep', 'Frozen', 'Confusion', 'Flinch']);

    const nudge = keyed(db.skills, 'NUDGE'), sprig = keyed(db.skills, 'SPRIG'), sip = keyed(db.skills, 'SIP'), bulk = keyed(db.skills, 'BULKUP');
    assert.deepEqual([nudge.id, nudge.damage.elementId, nudge.hitType, nudge.scope, nudge.stypeId], [2, 2, 1, 1, 2]);
    // Level 10, power 40, attack 20 against defense 10.
    assert.equal(vm.runInNewContext(nudge.damage.formula, { a: { level: 10, atk: 20, mat: 1 }, b: { def: 10, mdf: 1 } }), (2 * 10 / 5 + 2) * 40 * 20 / 10 / 50 + 2);
    assert.deepEqual([sprig.hitType, sprig.effects], [2, [{ code: 21, dataId: 3, value1: 0.3, value2: 0 }]]);
    assert.deepEqual([sip.damage.type, /<rrPP: 5>/.test(sip.note)], [5, true]);
    assert.deepEqual([bulk.scope, bulk.speed, bulk.successRate, bulk.effects.map(e => [e.code, e.dataId])], [11, 2000, 100, [[31, 3], [31, 3]]]);
    assert.equal(game.counts.movesSimplified, 1);

    const effects = (key) => keyed(db.items, key).effects;
    assert.deepEqual(effects('SALVE'), [{ code: 11, dataId: 0, value1: 0, value2: 20 }]);
    assert.deepEqual(effects('HONEYDEW'), effects('SALVE'));
    assert.equal(effects('TONIC')[0].value2, 50);
    assert.deepEqual(effects('BALM'), [{ code: 22, dataId: 3, value1: 1, value2: 0 }]);
    assert.deepEqual([keyed(db.items, 'SPARK').scope, effects('SPARK').map(e => e.code)], [9, [22, 11]]);
    assert.deepEqual([keyed(db.items, 'ATLAS').itypeId, keyed(db.items, 'ATLAS').occasion, keyed(db.items, 'POKEBALL').scope], [2, 3, 1]);
    assert.deepEqual([keyed(db.items, 'TM01').name, effects('TM01')], ['TM01 Sip', [{ code: 43, dataId: sip.id, value1: 0, value2: 0 }]]);

    // The stat formula at level 50 for a base of 49 and one of 45 HP; the unused form is left out.
    const sproutle = keyed(db.classes, 'SPROUTLE');
    assert.deepEqual([sproutle.params[0][50], sproutle.params[2][50], sproutle.params[0].length], [112, 61, 101]);
    assert.deepEqual(db.classes.filter(Boolean).map(c => c.name), ['Sproutle', 'Sproutree', 'Cinder']);
    const rate = (cls, element) => (cls.traits.find(t => t.code === 11 && t.dataId === element) || { value: 1 }).value;
    const tree = keyed(db.classes, 'SPROUTREE');
    assert.deepEqual([rate(sproutle, 4), rate(sproutle, 3), rate(tree, 4), rate(tree, 2)], [2, 0.5, 4, 0]);

    assert.equal(troops.length, 2);
    assert.deepEqual([troops[1].name, troops[1].members.map(m => m.hidden)], ['Rambler Bo', [false, true]]);
    assert.deepEqual(troops[1].pages[0].list.map(c => c.parameters[0]).slice(0, 2), ['<rrTrainer: RAMBLER, Bo, 0>', '<rrLoseText: Well walked!>']);
    const team = troops[1].members.map(m => db.enemies[m.enemyId]);
    assert.deepEqual(team.map(e => [e.name, e.rrLevel, e.gold]), [['Cinder', 4, 0], ['Sproutle', 5, 80]]);
    assert.deepEqual(team[1].actions.map(a => a.skillId), [keyed(db.skills, 'SULK').id, sip.id]);
    assert.equal(db.actors[1].characterName, 'walker');
});

test('a game without Essentials\' data, or with the plain arrays of versions before 19, is left alone', () => {
    assert.equal(E.open({ read: () => null }), null);
    assert.equal(E.open({ read: (rel) => (rel === 'Data/species.dat' ? marshal([[1, 2], [3]]) : null) }), null);
    assert.equal(C.scriptFamilies(['class Scene_Map\nend']).has('pokemonEssentials'), false);
});

test('wild Pokémon become encounters on the grass, painted as a region', () => {
    const { game, db, troops } = records();
    const flags = new Array(20).fill(0);
    flags[5] = 2 << 12; flags[6] = 13 << 12; flags[7] = 1 << 12;
    game.applyTileset(flags);
    assert.deepEqual([flags[5] & 0x10, flags[6] & 0x10], [0, 0x10]);
    // Ground, grass, grass under a tile that does not count, a ledge over grass.
    const map = { width: 4, height: 1, data: [0, 5, 5, 5, 0, 0, 6, 7, ...new Array(16).fill(0)], encounterList: [], encounterStep: 30 };
    game.applyMap(map, 1, flags);
    assert.deepEqual(map.data.slice(20), [0, 1, 1, 0]);
    assert.deepEqual(map.encounterList.map(e => [troops[e.troopId].name, e.regionSet, e.weight]), [['Sproutle Lv. 2', [1], 100], ['Sproutle Lv. 3', [1], 100], ['Cinder Lv. 3', [1], 67]]);
    assert.equal(map.encounterStep, 11);
    const before = troops.length;
    game.scan([{ code: 355, parameters: ['(this.rrPkWildBattle?.("CINDER", 9) ?? true)'] }, { code: 355, parameters: ['(this.rrPkWildBattle?.("CINDER", 3) ?? true)'] }]);
    assert.equal(troops.length, before + 1);
    assert.equal(db.enemies[troops[before].members[0].enemyId].rrLevel, 9);
});

const families = C.scriptFamilies([SCRIPT]);
const js = (source, kind = 'statement') => C.ruby(source, kind, { constants, families, engine: 'xp' });

test('the calls events make translate, and the ones without a port do not', () => {
    assert.equal(constants['Settings::MAX_COINS'], 99999);
    assert.equal(js('TrainerBattle.start(:RAMBLER, "Bo", 1)', 'expression'), '(this.rrPkTrainerBattle?.("RAMBLER", "Bo", 1) ?? true)');
    assert.equal(js('$player.badge_count >= 2', 'expression'), '(($gameSystem.rrPkBadges?.().filter(Boolean).length ?? 0) >= 2)');
    assert.equal(js('$bag.has?(:SALVE) && !$player.party_full?', 'expression'), '(($gameParty.rrPkHas?.("SALVE") ?? false) && !((($gameParty.rrPkTeam?.().length ?? 0) >= 6)))');
    assert.equal(js('pbPokemonMart([\n  :SALVE,\n  :BALM\n])'), 'this.rrPkMart?.(["SALVE", "BALM"]);');
    assert.equal(js('$player.coins += 5'), '$gameSystem.rrPkCount?.("coins", ($gameSystem.rrPkCount?.("coins") ?? 0) + (5));');
    assert.equal(js('setTempSwitchOn("A")'), 'this.rrPkTempSwitch?.("A", true);');
    for (const source of ['pbBattleChallenge.pbGoOn', 'pbSlotMachine(1)', 'Phone.add(get_self, :RAMBLER, "Bo", 3)']) assert.equal(js(source), null, source);
    // Without the game's scripts nothing is guessed at.
    assert.equal(C.ruby('setTempSwitchOn("A")', 'statement', { constants: {}, families: new Set(), engine: 'xp' }), null);
});

/** The runtime's own objects with the plugin and the records above. */
function world(parameters = {}) {
    const { db, troops } = records();
    const ctx = fightWorld({ system: { partyMembers: [1] } });
    Object.assign(ctx, { $dataClasses: db.classes, $dataSkills: db.skills, $dataItems: db.items, $dataEnemies: db.enemies, $dataTroops: troops, $dataStates: db.states });
    db.classes[4] = { id: 4, name: 'Hero', expParams: [30, 20, 30, 30], learnings: [], note: '', traits: [], params: Array.from({ length: 8 }, () => new Array(100).fill(10)) };
    ctx.$dataActors[1].classId = 4;
    ctx.parameters = Object.fromEntries(Object.entries(parameters).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    vm.runInContext(`
        PluginManager.parameters = () => parameters;
        for (const name of ['Window_Base', 'Window_StatusBase', 'Window_MenuStatus', 'Window_SkillList', 'Window_ActorCommand', 'Window_Message', 'Scene_Shop', 'Scene_Map', 'Scene_Name']) globalThis[name] = globalThis[name] || { [name]: function() {} }[name];
        SceneManager.prepareNextScene = (...args) => { SceneManager.prepared = args; };
        SceneManager.pushed.length = 0;
        Window_Base.prototype.convertEscapeCharacters = (text) => text;
        Game_Enemy.installLevel();
        for (const enemy of $dataEnemies) if (enemy) enemy.level = enemy.rrLevel;
    `, ctx);
    vm.runInContext(fs.readFileSync(path.join(legacy, 'plugins', 'RR_PokemonEssentials.js'), 'utf8'), ctx, { filename: 'RR_PokemonEssentials.js' });
    vm.runInContext('DataManager.createGameObjects(); $gameParty.setupStartingMembers(); $gameMap.setup(1); $gamePlayer.locate(2, 2); interpreter = new Game_Interpreter(); interpreter._mapId = 1; interpreter._eventId = 1;', ctx);
    return { ctx, run: (source) => vm.runInContext(source, ctx) };
}

test('Pokémon join, learn, evolve, use PP and come back from a save', () => {
    const { run } = world();
    run('interpreter.rrPkAdd("SPROUTLE", 9, true); pal = $gameParty.rrPkTeam()[0]');
    assert.equal(run('[$gameParty._actors.length, $gameParty.members().includes($gameActors.actor(1)), $gamePlayer.characterName()].join()'), '1,false,Actor1');
    // The four latest moves.
    assert.equal(run('pal.skills().map(s => s.name).sort().join()'), 'Bulk,Cut,Sprig,Sulk');
    assert.equal(run('[pal.currentExp(), pal.nextLevelExp()].join()'), '729,1000');
    run('cut = $dataSkills.find(s => s && s.name === "Cut"); for (let i = 0; i < 20; i++) pal.paySkillCost(cut)');
    assert.equal(run('[pal.rrPkPP(cut), pal.canPaySkillCost(cut)].join()'), '0,false');
    run('pal.recoverAll()');
    assert.equal(run('pal.canPaySkillCost(cut)'), true);
    run('pal.changeExp(pal.expForLevel(16), false)');
    assert.equal(run('[pal.name(), pal.level, pal.rrPkSpecies(), pal.hp === pal.mhp, pal.isLearnedSkill($dataSkills.find(s => s && s.name === "Sip").id)].join()'), 'Sproutree,16,SPROUTREE,true,true');
    run('for (let i = 0; i < 6; i++) interpreter.rrPkAdd("CINDER", 3, true)');
    assert.equal(run('[$gameParty.rrPkTeam().length, $gameSystem._rrPk.box.length, interpreter.rrPkAdd("CINDER", 3, true, true)].join()'), '6,1,false');
    run('saved = JsonEx.stringify({ system: $gameSystem, actors: $gameActors, party: $gameParty, player: $gamePlayer, map: $gameMap, switches: $gameSwitches, variables: $gameVariables, selfSwitches: $gameSelfSwitches, screen: $gameScreen, timer: $gameTimer }); DataManager.createGameObjects()');
    assert.equal(run('Object.keys($dataActors).some(id => id > 5000)'), false);
    run('DataManager.extractSaveContents(JsonEx.parse(saved))');
    assert.equal(run('$gameParty.rrPkTeam()[0].actor().name + $gameParty.rrPkTeam()[0].level'), 'Sproutree16');
});

test('a battle in a Conditional Branch is fought before the branch is decided', () => {
    const { ctx, run } = world({ home: [7, 3, 4, 8] });
    const branch = 'interpreter._list = [{ code: 111, indent: 0, parameters: [12, \'(this.rrPkTrainerBattle?.("RAMBLER", "Bo") ?? true)\'] }, { code: 0, indent: 0, parameters: [] }]; interpreter._indent = 0; interpreter._branch = {};';
    // Nobody to fight with: the event goes on.
    run(branch);
    assert.equal(run('interpreter.command111(interpreter._list[0].parameters) && interpreter._branch[0]'), true);
    assert.equal(ctx.pushed.length, 0);

    run('interpreter.rrPkAdd("SPROUTLE", 9, true); interpreter.rrPkAdd("CINDER", 9, true);' + branch);
    assert.equal(run('interpreter.command111(interpreter._list[0].parameters)'), false);
    assert.equal(run('interpreter.command111(interpreter._list[0].parameters)'), false);
    assert.deepEqual([...ctx.pushed], ['Scene_Battle'], 'started once');
    assert.equal(run('[$gameTroop.troop().name, BattleManager.canEscape(), $gameParty.battleMembers().length].join()'), 'Rambler Bo,false,1');

    // One at a time on both sides.
    run('BattleManager._phase = "turn"; $gameParty.onBattleStart(); $gameTroop.onBattleStart(); $gameTroop.members()[0].setHp(0); $gameTroop.members()[0].refresh(); BattleManager.checkBattleEnd()');
    assert.equal(run('$gameTroop.aliveMembers().map(e => e.name()).join()'), 'Sproutle');
    run('front = $gameParty.battleMembers()[0]; front.setHp(0); front.refresh(); BattleManager.checkBattleEnd()');
    assert.equal(run('$gameParty.battleMembers()[0].name() + BattleManager._phase'), 'Cinderturn');

    // Both down: healed, and home.
    run('BattleManager._eventCallback(2); $gameParty._inBattle = false');
    assert.equal(run('interpreter.command111(interpreter._list[0].parameters) + "," + interpreter._branch[0]'), 'true,false');
    assert.equal(run('[$gamePlayer._newMapId, $gamePlayer._newX, $gamePlayer._newY, $gameParty.rrPkAble()].join()'), '7,3,4,2');
});

test('a ball catches a wild Pokémon, never a trainer\'s', () => {
    const { run } = world();
    run('interpreter.rrPkAdd("SPROUTLE", 9, true); Math.random = () => 0; ball = $dataItems.find(i => i && i.name === "Ball"); $gameParty._inBattle = true');
    const throwAt = (troop) => run(`$gameTroop.setup(${troop}); foe = $gameTroop.members()[0]; action = new Game_Action($gameParty.rrPkTeam()[0]); action.setItem(ball.id); action.apply(foe); [$gameParty.rrPkTeam().length, foe.isHidden()].join()`);
    assert.equal(throwAt(1), '1,false');
    run('$dataTroops[2] = { id: 2, name: "Wild", members: [{ enemyId: 1, x: 0, y: 0, hidden: false }], pages: [] }');
    assert.equal(throwAt(2), '2,true');
    assert.equal(run('$gameParty.rrPkTeam()[1].name() + $gameParty.rrPkTeam()[1].level'), 'Cinder4');
});

test('moves of the user\'s own type hit harder, and a machine teaches only what a species can learn', () => {
    const { run } = world();
    run('interpreter.rrPkAdd("SPROUTLE", 9, true); interpreter.rrPkAdd("CINDER", 9, true); [leaf, coal] = $gameParty.rrPkTeam(); $gameTroop.setup(1); act = (name) => { const a = new Game_Action(leaf); a.setSkill($dataSkills.find(s => s && s.name === name).id); return a; }');
    // Moss on Ember is halved, and half as much again for the user's own type.
    assert.equal(run('[act("Sprig").calcElementRate($gameTroop.members()[0]), act("Cut").calcElementRate($gameTroop.members()[0])].join()'), '0.75,1');
    run('machine = new Game_Action(leaf); machine.setItem($dataItems.find(i => i && i.name === "TM01 Sip").id); effect = machine.item().effects[0]');
    assert.equal(run('[machine.testItemEffect(leaf, effect), machine.testItemEffect(coal, effect)].join()'), 'true,false');
});

test('bags, shops, script switches, temporary switches and message codes', () => {
    const { ctx, run } = world({ scriptSwitches: { 22: '!this.rrPkTempSwitch?.("A")' }, startMoney: '500' });
    run('interpreter.rrPkReceive("SALVE", 2)');
    assert.equal(run('[$gameParty.rrPkHas("SALVE", 2), $gameParty.rrPkHas("BALM"), $gameParty.rrPkLose("SALVE", 3), $gameParty.rrPkQuantity("SALVE")].join()'), 'true,false,false,2');
    run('interpreter.rrPkMart(["SALVE", "NOTHING", "BALM"])');
    assert.deepEqual(JSON.parse(run('JSON.stringify(SceneManager.prepared[0])')).length, 2);
    assert.deepEqual([...ctx.pushed], ['Scene_Shop']);
    run('spot = { _eventId: 1 }; $gameMap.event = (id) => (id === 1 ? spot : null); met = () => Game_Event.prototype.meetsConditions.call(spot, { conditions: { switch1Valid: true, switch1Id: 22 } })');
    assert.equal(run('met()'), true);
    run('interpreter.rrPkTempSwitch("A", true)');
    assert.equal(run('met()'), false);
    assert.equal(run('new Window_Base().convertEscapeCharacters("\\\\bHello \\\\PN\\\\wtnp[10]")'), '\\C[1]Hello Ren\\|\\^');
});

test('an Essentials game imports whole', async () => {
    const { PNG } = require('pngjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-essentials-'));
    try {
        const source = path.join(dir, 'source'), game = path.join(dir, 'game');
        const write = (rel, bytes) => { const file = path.join(source, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); };
        const picture = (width, height, colour) => { const p = new PNG({ width, height }); for (let i = 0; i < p.data.length; i += 4) p.data.set(colour, i); return PNG.sync.write(p); };
        for (const [rel, bytes] of Object.entries(files)) write(rel, bytes);
        write('Graphics/Items/SALVE.png', picture(48, 48, [200, 10, 20, 255]));
        write('Graphics/Pokemon/Front/CINDER.png', picture(160, 160, [1, 2, 3, 255]));
        write('Data/Scripts.rxdata', marshal([[1, 'Settings', zlib.deflateSync(Buffer.from(SCRIPT))], [2, 'Main', zlib.deflateSync(Buffer.from('begin\nend'))]]));
        const command = (code, indent, parameters) => ({ __class: 'RPG::EventCommand', code, indent, parameters });
        const page = { __class: 'RPG::Event::Page', graphic: { __class: 'RPG::Event::Page::Graphic', tile_id: 0, character_name: '' }, list: [
            command(355, 0, ['pbPokemonMart([']), command(655, 0, ['  :SALVE, :BALM']), command(655, 0, ['])']), command(355, 0, ['WildBattle.start(:CINDER, 12)']), command(355, 0, ['pbSlotMachine(1)']), command(0, 0, [])] };
        write('Data/Map001.rxdata', marshal({ __class: 'RPG::Map', tileset_id: 1, width: 2, height: 1, encounter_list: [], data: { __table: { xsize: 2, ysize: 1, zsize: 3, data: [385, 386, 0, 0, 0, 0] } },
            events: { __hash: [[1, { __class: 'RPG::Event', id: 1, name: 'Shop', x: 0, y: 0, pages: [page] }]] } }));
        const perTile = (value) => ({ __table: { xsize: 392, data: Array.from({ length: 392 }, (_, id) => value(id)) } });
        write('Data/Tilesets.rxdata', marshal([null, { __class: 'RPG::Tileset', id: 1, name: 'Outside', tileset_name: 'Outside', autotile_names: ['', '', '', '', '', '', ''], passages: perTile(() => 0), priorities: perTile(() => 0), terrain_tags: perTile(id => (id === 386 ? 2 : 0)) }]));
        write('Graphics/Tilesets/Outside.png', picture(256, 32, [9, 9, 9, 255]));
        write('Data/MapInfos.rxdata', marshal({ __hash: [[1, { __class: 'RPG::MapInfo', name: 'Field', parent_id: 0, order: 1 }]] }));
        write('Data/System.rxdata', marshal({ __class: 'RPG::System', elements: ['', ''], switches: [null, 's:tsOff?("A")', 'Plain'] }));
        for (const name of ['Actors', 'Classes', 'Skills', 'Items', 'Weapons', 'Armors', 'Enemies', 'Troops', 'States', 'Animations', 'CommonEvents']) write(`Data/${name}.rxdata`, marshal([null]));
        write('Game.ini', '[Game]\r\nTitle=Tiny\r\n');

        const summary = await require(path.join(legacy, 'XpImporter.js')).importProject(source, game, {});
        const json = (name) => JSON.parse(fs.readFileSync(path.join(game, 'data', name + '.json'), 'utf8'));
        assert.deepEqual([summary.essentials.species, summary.essentials.trainers, summary.essentials.encounterMaps], [3, 1, 1]);
        const map = json('Map001'), sys = json('System');
        assert.deepEqual([map.data.slice(10), map.encounterList.length, sys.advanced.screenWidth, sys.skillTypes[2]], [[0, 1], 3, 512, 'Moves']);
        const list = map.events[1].pages[0].list;
        assert.equal(list[0].parameters[0], 'this.rrPkMart?.(["SALVE", "BALM"]);');
        assert.ok(json('Troops').some(t => t && t.name === 'Cinder Lv. 12'));
        assert.ok(list.some(c => c.code === 408 && c.parameters[0] === 'pbSlotMachine(1)'), 'what has no port stays readable');
        // The 48-pixel item picture as a 24-pixel icon past the rows MZ keeps for itself.
        const icon = keyed(json('Items'), 'SALVE').iconIndex, sheet = PNG.sync.read(fs.readFileSync(path.join(game, 'img', 'system', 'IconSet.png')));
        assert.equal(icon, 64);
        assert.deepEqual([...sheet.data.subarray((96 * sheet.width) * 4, (96 * sheet.width) * 4 + 4)], [200, 10, 20, 255]);
        assert.ok(fs.existsSync(path.join(game, 'img', 'enemies', 'CINDER.png')));
        const plugin = JSON.parse(/\$plugins\s*=\s*(\[[\s\S]*\]);/.exec(fs.readFileSync(path.join(game, 'js', 'reactor_plugins.js'), 'utf8'))[1]).find(p => p.name === 'RR_PokemonEssentials');
        assert.deepEqual([plugin.status, plugin.parameters.startMoney, plugin.parameters.home, plugin.parameters.ledgeTags, plugin.parameters.scriptSwitches], [true, '500', '[1,2,0,2]', '[1]', '{"1":"!this.rrPkTempSwitch?.(\\"A\\")"}']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
