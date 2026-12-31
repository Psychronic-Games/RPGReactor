/*:
 * @target MZ
 * @plugindesc Pokémon Essentials events and battles for imported games
 * @author RPG Reactor
 * @url https://github.com/Psychronic-Games/RPG-Reactor
 *
 * @help RR_PokemonEssentials.js
 *
 * Installed by File › Import Project… with a Pokémon Essentials game. The
 * importer writes the game's Pokémon, moves, items and trainers into the
 * database; this plugin runs what the game's events do with them.
 *
 * - Pokémon in the party are actors made from a species' class. The player's
 *   own actor (1) leads the party until the first one joins, and stays the
 *   figure on the map.
 * - Battles are one against one; when a Pokémon faints the next is sent out.
 *   Everybody in the party shares the experience.
 * - Moves have PP. A move of the user's own type does half as much again.
 * - Losing brings the player back to the last Pokémon Center.
 *
 * Notes the importer writes, all of which can be edited:
 *   <rrKey: POTION>          the name the game's events use (moves, items,
 *                            classes, enemies)
 *   <rrPP: 35>               a move's PP
 *   <rrBall: 1.5>            a Poké Ball and how well it catches
 *   <rrTypes: 3, 5>          a Pokémon's own types (Database › Types)
 *   <rrCatch: 45>            how easily it is caught (3 to 255)
 *   <rrGrowth: Medium>       Fast, Medium, Slow, Parabolic, Erratic or
 *                            Fluctuating
 *   <rrEvolve: IVYSAUR, 16>  what it becomes, and at which level
 *   <rrMachines: 12, 40>     skills it can learn from an item
 * On a troop's first page, as a comment:
 *   <rrTrainer: CAMPER, Liam, 0>   <rrLoseText: You win!>
 *   <rrWild: PIDGEY, 3>
 *
 * Turning it off leaves the calls the importer wrote doing nothing.
 *
 * @param battleSize
 * @text Pokémon in battle
 * @type number
 * @min 1
 * @max 4
 * @default 1
 * @desc How many of the party fight at once.
 *
 * @param startMoney
 * @text Starting money
 * @type number
 * @default 0
 *
 * @param startItems
 * @text Starting items
 * @default []
 * @desc Item keys, as ["POTION"].
 *
 * @param home
 * @text Home
 * @default []
 * @desc Where a lost battle leads before any Pokémon Center: [map, x, y, direction].
 *
 * @param players
 * @text Player characters
 * @default {}
 * @desc Each player character's walking sheet, by number.
 *
 * @param storageCreator
 * @text Storage creator
 * @default Bill
 *
 * @param ledgeTags
 * @text Ledge terrain tags
 * @default [1]
 * @desc Tiles with one of these are jumped over.
 *
 * @param scriptSwitches
 * @text Script switches
 * @default {}
 * @desc Switches that are worked out: { "22": "a JavaScript condition" }.
 */
(() => {
    'use strict';
    const params = PluginManager.parameters('RR_PokemonEssentials');
    const read = (name, fallback) => { try { return JSON.parse(params[name]) ?? fallback; } catch (_) { return fallback; } };
    const BATTLE_SIZE = Math.max(1, Number(params.battleSize) || 1);
    const HOME = read('home', []), PLAYERS = read('players', {}), LEDGES = read('ledgeTags', [1]), START_ITEMS = read('startItems', []);
    const SCRIPTS = read('scriptSwitches', {});
    const PLAYER = 1, FIRST = 5001, TEAM = 6;

    // ---- the database by the game's own names ------------------------------------
    const note = (record, name) => { const m = record && new RegExp(`<${name}:\\s*([^>]*)>`).exec(record.note || ''); return m ? m[1].trim() : null; };
    const numbers = (text) => String(text || '').split(',').map(Number).filter(n => n > 0);
    const tables = new Map();
    const find = (list, key) => {
        if (!list) return null;
        if (!tables.has(list)) tables.set(list, new Map(list.filter(Boolean).map(r => [note(r, 'rrKey'), r]).filter(([k]) => k)));
        return tables.get(list).get(String(key)) || null;
    };
    const itemOf = (key) => find($dataItems, key);
    const classOf = (key) => find($dataClasses, key) || find($dataClasses, String(key).replace(/_\d+$/, ''));
    /** A trainer's or a wild Pokémon's troop, from the comment on its first page. */
    const tagOf = (troop, name) => {
        for (const c of (troop && troop.pages && troop.pages[0] && troop.pages[0].list) || []) {
            const m = new RegExp(`^<${name}:\\s*([\\s\\S]*)>$`).exec((c.code === 108 || c.code === 408) ? String(c.parameters[0]) : '');
            if (m) return m[1].trim();
        }
        return null;
    };
    const troopWith = (name, text) => $dataTroops.find(t => t && tagOf(t, name) === text) || null;

    // ---- what a save remembers ----------------------------------------------------
    const memory = () => ($gameSystem._rrPk = $gameSystem._rrPk || { badges: [], flags: {}, counts: {}, team: {}, box: [], next: FIRST, center: null, events: {} });
    Game_System.prototype.rrPkFlag = function(name, value) { if (value !== undefined) memory().flags[name] = !!value; return !!memory().flags[name]; };
    Game_System.prototype.rrPkCount = function(name, value) { if (value !== undefined) memory().counts[name] = Number(value) || 0; return memory().counts[name] || 0; };
    Game_System.prototype.rrPkBadges = function() { return memory().badges; };
    Game_System.prototype.rrPkStorageCreator = () => String(params.storageCreator || '');

    // ---- Pokémon as actors ----------------------------------------------------------
    /** The actor record of one Pokémon, made from its species' class. */
    function record(id) {
        const own = memory().team[id], cls = own && $dataClasses[own.classId];
        if (!cls) return;
        $dataActors[id] = { id, name: own.name || cls.name, nickname: '', profile: '', note: '', classId: own.classId, initialLevel: own.level, maxLevel: cls.params[0].length - 1,
            characterName: '', characterIndex: 0, faceName: '', faceIndex: 0, battlerName: '', equips: [0, 0, 0, 0, 0], traits: [] };
    }
    const forget = () => { for (const id of Object.keys($dataActors)) if (Number(id) >= FIRST) delete $dataActors[id]; };

    const isPokemon = (actor) => !!actor && actor.isActor() && actor.actorId() >= FIRST;
    Game_Actor.prototype.rrPkSpecies = function() { return note(this.currentClass(), 'rrKey') || ''; };
    Game_Actor.prototype.rrPkKnows = function(key) { return this.skills().some(s => note(s, 'rrKey') === String(key)); };
    Game_Party.prototype.rrPkTeam = function() { return this._actors.filter(id => id >= FIRST).map(id => $gameActors.actor(id)); };
    Game_Party.prototype.rrPkAble = function() { return this.rrPkTeam().filter(a => a.isAlive()).length; };
    Game_Party.prototype.rrPkMember = function(index) { return this.rrPkTeam()[index] || null; };

    /** A new Pokémon, not yet anywhere: a wild one keeps the HP it was caught with. */
    function create(species, level, { name = '', hp = null } = {}) {
        const cls = classOf(species);
        if (!cls) return null;
        const id = memory().next++;
        memory().team[id] = { classId: cls.id, level: Math.max(1, Number(level) || 1), name: name || '' };
        record(id);
        const actor = $gameActors.actor(id);
        actor._skills = [];
        for (const l of cls.learnings) if (l.level <= actor.level) { actor._skills = actor._skills.filter(s => s !== l.skillId).concat(l.skillId).slice(-4); }
        if (hp !== null) actor.setHp(hp);
        return actor;
    }

    function join(actor, partyOnly) {
        const id = actor.actorId();
        if ($gameParty.rrPkTeam().length < TEAM) {
            $gameParty.addActor(id);
            // The player's own actor only stands in for a team that is not there yet.
            if ($gameParty._actors.includes(PLAYER)) $gameParty.removeActor(PLAYER);
            return 'party';
        }
        if (partyOnly) return null;
        actor.recoverAll();
        memory().box.push(id);
        return 'box';
    }

    // The player stays the figure on the map, whoever leads the party.
    const _refresh = Game_Player.prototype.refresh;
    Game_Player.prototype.refresh = function() {
        _refresh.call(this);
        const actor = $gameParty.rrPkTeam().length ? $gameActors.actor(PLAYER) : null;
        if (actor) this.setImage(actor.characterName(), actor.characterIndex());
    };

    const _createGameObjects = DataManager.createGameObjects;
    DataManager.createGameObjects = function() {
        if ($dataActors) forget();
        _createGameObjects.call(this);
    };
    const _setupNewGame = DataManager.setupNewGame;
    DataManager.setupNewGame = function() {
        _setupNewGame.call(this);
        if (Number(params.startMoney)) $gameParty.gainGold(Number(params.startMoney));
        for (const key of START_ITEMS) $gameParty.rrPkGain(key);
    };
    const _extractSaveContents = DataManager.extractSaveContents;
    DataManager.extractSaveContents = function(contents) {
        _extractSaveContents.call(this, contents);
        forget();
        for (const id of Object.keys(memory().team)) record(Number(id));
    };

    // ---- growing ----------------------------------------------------------------------
    const cube = (n) => n * n * n;
    const GROWTH = {
        Medium: cube, Fast: (n) => 0.8 * cube(n), Slow: (n) => 1.25 * cube(n), Parabolic: (n) => 1.2 * cube(n) - 15 * n * n + 100 * n - 140,
        Erratic: (n) => cube(n) * (n <= 50 ? (100 - n) / 50 : n <= 68 ? (150 - n) / 100 : n <= 98 ? Math.floor((1911 - 10 * n) / 3) / 500 : (160 - n) / 100),
        Fluctuating: (n) => cube(n) * (n <= 15 ? (Math.floor((n + 1) / 3) + 24) / 50 : n <= 36 ? (n + 14) / 50 : (Math.floor(n / 2) + 32) / 50)
    };
    const _expForLevel = Game_Actor.prototype.expForLevel;
    Game_Actor.prototype.expForLevel = function(level) {
        const growth = GROWTH[note(this.currentClass(), 'rrGrowth')];
        if (!growth) return _expForLevel.call(this, level);
        return level <= 1 ? 0 : Math.max(0, Math.floor(growth(level)));
    };
    const _levelUp = Game_Actor.prototype.levelUp;
    Game_Actor.prototype.levelUp = function() {
        const missing = this.mhp - this.hp;
        _levelUp.call(this);
        if (!isPokemon(this)) return;
        // The HP a level adds is there at once.
        const grow = () => { if (this.isAlive()) this.setHp(Math.max(1, this.mhp - missing)); };
        grow();
        const [to, level] = (note(this.currentClass(), 'rrEvolve') || '').split(',').map(s => s.trim());
        const cls = to && this._level >= Number(level) ? classOf(to) : null;
        if (!cls) return;
        const before = this.name(), named = before !== this.currentClass().name;
        this._exp[cls.id] = this._exp[this._classId];
        this._classId = cls.id;
        memory().team[this.actorId()].classId = cls.id;
        if (!named) this.setName(cls.name);
        for (const l of cls.learnings) if (l.level === this._level) this.learnSkill(l.skillId);
        grow();
        $gameMessage.add(`${before} evolved into ${cls.name}!`);
    };

    // ---- PP -----------------------------------------------------------------------------
    const ppOf = (skill) => Number(note(skill, 'rrPP')) || 0;
    Game_Actor.prototype.rrPkPP = function(skill) { return Math.max(0, ppOf(skill) - ((this._rrPkUsed || {})[skill.id] || 0)); };
    const _canPaySkillCost = Game_BattlerBase.prototype.canPaySkillCost;
    Game_BattlerBase.prototype.canPaySkillCost = function(skill) {
        return _canPaySkillCost.call(this, skill) && !(isPokemon(this) && ppOf(skill) && !this.rrPkPP(skill));
    };
    const _paySkillCost = Game_BattlerBase.prototype.paySkillCost;
    Game_BattlerBase.prototype.paySkillCost = function(skill) {
        _paySkillCost.call(this, skill);
        if (isPokemon(this) && ppOf(skill)) { this._rrPkUsed = this._rrPkUsed || {}; this._rrPkUsed[skill.id] = (this._rrPkUsed[skill.id] || 0) + 1; }
    };
    const _recoverAll = Game_BattlerBase.prototype.recoverAll;
    Game_BattlerBase.prototype.recoverAll = function() {
        _recoverAll.call(this);
        if (this._rrPkUsed) this._rrPkUsed = {};
    };
    const _drawSkillCost = Window_SkillList.prototype.drawSkillCost;
    Window_SkillList.prototype.drawSkillCost = function(skill, x, y, width) {
        if (isPokemon(this._actor) && ppOf(skill)) this.drawText(`${this._actor.rrPkPP(skill)}/${ppOf(skill)}`, x, y, width, 'right');
        else _drawSkillCost.call(this, skill, x, y, width);
    };
    const _costWidth = Window_SkillList.prototype.costWidth;
    Window_SkillList.prototype.costWidth = function() {
        return isPokemon(this._actor) ? this.textWidth('00/00') : _costWidth.call(this);
    };

    // ---- moves in battle ------------------------------------------------------------------
    const typesOf = (battler) => numbers(note(battler.isActor() ? battler.currentClass() : battler.enemy(), 'rrTypes'));
    const _calcElementRate = Game_Action.prototype.calcElementRate;
    Game_Action.prototype.calcElementRate = function(target) {
        const rate = _calcElementRate.call(this, target);
        const own = this.isSkill() && this.subject() ? typesOf(this.subject()) : [];
        return own.includes(this.item().damage.elementId) ? rate * 1.5 : rate;
    };
    const isMove = (action) => action.isSkill() && !!ppOf(action.item());
    const _applyCritical = Game_Action.prototype.applyCritical;
    Game_Action.prototype.applyCritical = function(damage) { return isMove(this) ? damage * 1.5 : _applyCritical.call(this, damage); };
    const _gainDrainedHp = Game_Action.prototype.gainDrainedHp;
    Game_Action.prototype.gainDrainedHp = function(value) { _gainDrainedHp.call(this, isMove(this) ? Math.max(1, Math.floor(value / 2)) : value); };
    const _testItemEffect = Game_Action.prototype.testItemEffect;
    Game_Action.prototype.testItemEffect = function(target, effect) {
        if (effect.code === Game_Action.EFFECT_LEARN_SKILL && isPokemon(target) && !numbers(note(target.currentClass(), 'rrMachines')).includes(effect.dataId)) return false;
        return _testItemEffect.call(this, target, effect);
    };
    const _makeCommandList = Window_ActorCommand.prototype.makeCommandList;
    Window_ActorCommand.prototype.makeCommandList = function() {
        if (!isPokemon(this._actor)) { _makeCommandList.call(this); return; }
        // With no PP left anywhere, a plain attack is all there is.
        if (!this._actor.skills().some(s => this._actor.canPaySkillCost(s))) this.addAttackCommand();
        this.addSkillCommands();
        this.addItemCommand();
    };

    // ---- one Pokémon at a time ----------------------------------------------------------------
    const _maxBattleMembers = Game_Party.prototype.maxBattleMembers;
    Game_Party.prototype.maxBattleMembers = function() {
        return this._actors.some(id => id >= FIRST) ? BATTLE_SIZE : _maxBattleMembers.call(this);
    };
    const trainerOf = () => ($gameParty.inBattle() && $gameTroop._troopId ? tagOf($gameTroop.troop(), 'rrTrainer') : null);
    const say = (text) => { if (BattleManager._logWindow) BattleManager._logWindow.push('addText', text); };
    function sendNext() {
        if (trainerOf() && !$gameTroop.aliveMembers().length) {
            const next = $gameTroop.members().find(e => e.isHidden() && e.hp > 0);
            if (next) { next.appear(); say(`${next.name()} was sent out!`); }
        }
        const team = $gameParty._actors, front = $gameParty.allBattleMembers();
        front.forEach((actor, at) => {
            if (!isPokemon(actor) || !actor.isDead()) return;
            const to = team.findIndex((id, i) => i >= front.length && id >= FIRST && $gameActors.actor(id).isAlive());
            if (to < 0) return;
            $gameParty.swapOrder(at, to);
            const next = $gameActors.actor(team[at]);
            next.onBattleStart();
            $gameTemp.requestBattleRefresh();
            say(`Go, ${next.name()}!`);
        });
    }
    const _checkBattleEnd = BattleManager.checkBattleEnd;
    BattleManager.checkBattleEnd = function() {
        if (this._phase && this._phase !== 'battleEnd' && !this.isAborting()) sendNext();
        return _checkBattleEnd.call(this);
    };
    const _displayVictoryMessage = BattleManager.displayVictoryMessage;
    BattleManager.displayVictoryMessage = function() {
        _displayVictoryMessage.call(this);
        const text = tagOf($gameTroop.troop(), 'rrLoseText');
        if (text) { $gameMessage.newPage(); $gameMessage.add(text); }
    };

    // ---- catching --------------------------------------------------------------------------------
    /** Whether a ball holds: four shakes, each likelier the weaker the target. */
    function caught(enemy, ball) {
        const rate = Number(note(enemy.enemy(), 'rrCatch')) || 45;
        const helpless = enemy.states().some(s => s.restriction >= 4) ? 2.5 : enemy.states().length ? 1.5 : 1;
        const a = (3 * enemy.mhp - 2 * enemy.hp) * rate * ball / (3 * enemy.mhp) * helpless;
        if (a >= 255) return true;
        const shake = Math.pow(Math.max(a, 0.01) / 255, 0.1875);
        return [0, 1, 2, 3].every(() => Math.random() < shake);
    }
    const _apply = Game_Action.prototype.apply;
    Game_Action.prototype.apply = function(target) {
        const ball = this.isItem() ? Number(note(this.item(), 'rrBall')) : 0;
        if (!ball || !target.isEnemy()) { _apply.call(this, target); return; }
        target.result().clear();
        target.result().used = target.result().success = true;
        if (trainerOf()) { say('The trainer blocked the ball!'); return; }
        if (!caught(target, ball)) { say(`${target.name()} broke free!`); return; }
        const actor = create(note(target.enemy(), 'rrKey'), target.level || target.enemy().rrLevel, { hp: target.hp });
        if (!actor) return;
        const where = join(actor);
        say(`Gotcha! ${target.name()} was caught!`);
        if (where === 'box') say(`${target.name()} was sent to storage.`);
        target.escape();
    };

    // ---- losing, and wild Pokémon ----------------------------------------------------------------------
    function blackout() {
        // Everybody: during the battle the party's members() are only those fighting.
        $gameParty.allMembers().forEach(a => a.recoverAll());
        const [map, x, y, direction] = memory().center || HOME;
        if (map) $gamePlayer.reserveTransfer(map, x, y, direction || 2, 0);
    }
    const _canEncounter = Game_Player.prototype.canEncounter;
    Game_Player.prototype.canEncounter = function() { return _canEncounter.call(this) && $gameParty.rrPkAble() > 0; };
    const _executeEncounter = Game_Player.prototype.executeEncounter;
    Game_Player.prototype.executeEncounter = function() {
        const met = _executeEncounter.call(this);
        if (met && $gameParty.rrPkTeam().length) {
            BattleManager._canLose = true;
            BattleManager.setEventCallback(result => { if (result === 2) blackout(); });
        }
        return met;
    };

    // ---- battles from events -----------------------------------------------------------------------------
    // A battle inside a Conditional Branch has to be fought before the branch can be decided: the first time
    // round it starts, the command waits, and the answer is there when the command is read again.
    const WAITING = {};
    const _command111 = Game_Interpreter.prototype.command111;
    Game_Interpreter.prototype.command111 = function(args) {
        if (args[0] !== 12 || !/rrPk(Trainer|Wild)Battle/.test(args[1])) return _command111.call(this, args);
        this._rrPkAnswers = this._rrPkAnswers || [];
        this._rrPkAsk = 0;
        try {
            const done = _command111.call(this, args);
            this._rrPkAnswers = null;
            return done;
        } catch (error) {
            if (error === WAITING) return false;
            this._rrPkAnswers = null;
            throw error;
        } finally { this._rrPkAsk = undefined; }
    };
    function ask(interpreter, start) {
        const answers = interpreter._rrPkAsk === undefined ? null : interpreter._rrPkAnswers;
        if (!answers) { start(() => {}); return true; }
        const at = interpreter._rrPkAsk++;
        if (answers[at] === undefined) { answers[at] = null; start(value => { answers[at] = value; }); }
        if (answers[at] === null) throw WAITING;
        return answers[at];
    }
    /** Starts a battle; `done(won)` once it is over. Without a Pokémon to fight there is none, and the event goes on. */
    function battle(interpreter, troops, trainer, done) {
        const rules = $gameTemp._rrPkRules || {};
        $gameTemp._rrPkRules = null;
        if (!troops.length || !$gameParty.rrPkAble()) { done(true); return; }
        BattleManager.setup(troops[0].id, !trainer && !rules.cannotrun, true);
        // More than one trainer: the second one's team follows the first's.
        for (const other of troops.slice(1)) for (const m of other.members) { const e = new Game_Enemy(m.enemyId, m.x, m.y); e.hide(); $gameTroop._enemies.push(e); }
        BattleManager.setEventCallback(result => {
            if (rules.outcome) $gameVariables.setValue(rules.outcome, [1, 3, 2][result]);
            if (result === 2 && !rules.canlose) blackout();
            done(trainer ? result === 0 : result !== 2);
        });
        $gamePlayer.makeEncounterCount();
        SceneManager.push(Scene_Battle);
    }
    Game_Interpreter.prototype.rrPkBattleRule = function(...rules) {
        const own = $gameTemp._rrPkRules = $gameTemp._rrPkRules || {};
        rules.forEach((rule, i) => { const name = String(rule).toLowerCase(); if (name === 'outcome' || name === 'outcomevar') own.outcome = Number(rules[i + 1]) || 0; else own[name] = true; });
    };
    Game_Interpreter.prototype.rrPkTrainerBattle = function(...args) {
        return ask(this, done => {
            // (type, name, version), once per trainer.
            const troops = [];
            for (let i = 0; i < args.length;) {
                const type = args[i++], name = args[i++], version = typeof args[i] === 'number' ? args[i++] : 0;
                const troop = troopWith('rrTrainer', `${type}, ${name}, ${version}`) || troopWith('rrTrainer', `${type}, ${name}, 0`);
                if (troop) troops.push(troop);
            }
            battle(this, troops, true, done);
        });
    };
    Game_Interpreter.prototype.rrPkWildBattle = function(...args) {
        return ask(this, done => {
            const troops = [];
            for (let i = 0; i + 1 < args.length; i += 2) {
                const troop = troopWith('rrWild', `${args[i]}, ${args[i + 1]}`);
                if (troop) troops.push(troop);
            }
            battle(this, troops.slice(0, 1), false, done);
        });
    };
    Game_Interpreter.prototype.rrPkTrainerIntro = function() { const c = this.character(0); if (c) c.lock?.(); };
    Game_Interpreter.prototype.rrPkTrainerEnd = function() { const c = this.character(0); if (c) c.unlock?.(); };
    Game_Interpreter.prototype.rrPkSetCenter = function() { memory().center = [$gameMap.mapId(), $gamePlayer.x, $gamePlayer.y, $gamePlayer.direction()]; };

    // ---- items and shops ------------------------------------------------------------------------------------
    Game_Party.prototype.rrPkGain = function(key, amount = 1) { const item = itemOf(key); if (item) this.gainItem(item, amount); return !!item; };
    Game_Party.prototype.rrPkLose = function(key, amount = 1) { const item = itemOf(key); if (!item || this.numItems(item) < amount) return false; this.loseItem(item, amount); return true; };
    Game_Party.prototype.rrPkQuantity = function(key) { const item = itemOf(key); return item ? this.numItems(item) : 0; };
    Game_Party.prototype.rrPkHas = function(key, amount = 1) { return this.rrPkQuantity(key) >= amount; };
    Game_Interpreter.prototype.rrPkMessage = function(text) { $gameMessage.add(String(text)); this.setWaitMode('message'); };
    Game_Interpreter.prototype.rrPkReceive = function(key, amount = 1) {
        const item = itemOf(key);
        if (!item) return false;
        $gameParty.gainItem(item, amount);
        this.rrPkMessage(`${$gameActors.actor(PLAYER)?.name() || ''} found ${amount > 1 ? amount + ' × ' : ''}\\C[1]${item.name}\\C[0]!`);
        return true;
    };
    Game_Interpreter.prototype.rrPkPickBerry = function(key, amount = 1) { if (this.rrPkReceive(key, amount)) this.rrPkSelfSwitch(this._eventId, 'A', true); };
    Game_Interpreter.prototype.rrPkMart = function(keys) {
        const goods = (Array.isArray(keys) ? keys : []).map(itemOf).filter(Boolean).map(item => [0, item.id, 0, 0]);
        if (!goods.length) return;
        SceneManager.push(Scene_Shop);
        SceneManager.prepareNextScene(goods, false);
    };

    // ---- Pokémon from events ------------------------------------------------------------------------------------
    Game_Interpreter.prototype.rrPkAdd = function(species, level, silent, partyOnly, name) {
        if (partyOnly && $gameParty.rrPkTeam().length >= TEAM) return false;
        const actor = create(species, level, { name });
        if (!actor) return false;
        const where = join(actor);
        if (!silent) this.rrPkMessage(`${$gameActors.actor(PLAYER)?.name() || ''} obtained ${actor.name()}!${where === 'box' ? '\nIt was sent to storage.' : ''}`);
        return true;
    };
    /** A list to pick from; `done(index)`, -1 when nothing was. */
    function pick(interpreter, names, done) {
        $gameMessage.setChoices([...names, 'Cancel'], 0, names.length);
        $gameMessage.setChoiceCallback(n => done(n >= 0 && n < names.length ? n : -1));
        interpreter.setWaitMode('message');
    }
    const label = (actor) => `${actor.name()} Lv. ${actor.level}`;
    Game_Interpreter.prototype.rrPkChoose = function(variable, nameVariable, able) {
        const team = $gameParty.rrPkTeam(), open = able ? team.filter(a => a.isAlive()) : team;
        pick(this, open.map(label), n => {
            $gameVariables.setValue(variable, n < 0 ? -1 : team.indexOf(open[n]));
            if (nameVariable) $gameVariables.setValue(nameVariable, n < 0 ? '' : open[n].name());
        });
    };
    Game_Interpreter.prototype.rrPkStorage = function() {
        const box = memory().box, team = $gameParty.rrPkTeam();
        pick(this, ['Withdraw', 'Deposit'], n => {
            if (n === 0 && box.length && team.length < TEAM) $gameTemp._rrPkNext = () => pick(this, box.map(id => label($gameActors.actor(id))), i => { if (i >= 0) $gameParty.addActor(box.splice(i, 1)[0]); });
            // The last one that can fight stays.
            if (n === 1 && team.length > 1) $gameTemp._rrPkNext = () => pick(this, team.map(label), i => {
                if (i < 0 || !team.some((a, at) => at !== i && a.isAlive())) return;
                team[i].recoverAll();
                $gameParty.removeActor(team[i].actorId());
                box.push(team[i].actorId());
            });
        });
    };
    // The second list opens once the first has closed.
    const _updateWaitMode = Game_Interpreter.prototype.updateWaitMode;
    Game_Interpreter.prototype.updateWaitMode = function() {
        const waiting = _updateWaitMode.call(this);
        const next = $gameTemp._rrPkNext;
        if (waiting || !next) return waiting;
        $gameTemp._rrPkNext = null;
        next();
        return true;
    };
    Game_Interpreter.prototype.rrPkFieldMove = function(key) {
        const actor = $gameParty.rrPkTeam().find(a => a.rrPkKnows(key));
        if (!actor) return false;
        this.rrPkMessage(`${actor.name()} used ${find($dataSkills, key).name}!`);
        return true;
    };
    Game_Interpreter.prototype.rrPkChangePlayer = function(id) {
        const sheet = PLAYERS[id], actor = $gameActors.actor(PLAYER);
        if (!sheet || !actor) return;
        $gameSystem.rrPkCount('character', id);
        actor.setCharacterImage(sheet, 0);
        $gamePlayer.refresh();
    };
    Game_Interpreter.prototype.rrPkNamePlayer = function() {
        SceneManager.push(Scene_Name);
        SceneManager.prepareNextScene(PLAYER, 10);
    };

    // ---- events ---------------------------------------------------------------------------------------------------
    const eventKey = (interpreter) => `${interpreter._mapId},${interpreter._eventId}`;
    /** A switch of the event's own that lasts until the player leaves the map. */
    Game_Interpreter.prototype.rrPkTempSwitch = function(name, value) {
        const event = $gameMap.event(this._eventId);
        if (!event) return false;
        event._rrPkTemp = event._rrPkTemp || {};
        if (value !== undefined) { event._rrPkTemp[name] = value; $gameMap.requestRefresh(); }
        return !!event._rrPkTemp[name];
    };
    Game_Interpreter.prototype.rrPkSelfSwitch = function(eventId, name, value, mapId) {
        $gameSelfSwitches.setValue([mapId > 0 ? mapId : this._mapId, eventId, name], value);
    };
    Game_Interpreter.prototype.rrPkEventVariable = function(...args) {
        if (args.length > 1) $gameVariables.setValue(args[0], args[1]);
        else if (args.length) memory().events[eventKey(this)] = args[0];
        else return memory().events[eventKey(this)] ?? null;
    };
    const seconds = () => Math.floor(Date.now() / 1000);
    Game_Interpreter.prototype.rrPkEventTime = function(...others) {
        for (const id of [this._eventId, ...others]) {
            this.rrPkSelfSwitch(id, 'A', true);
            memory().events[`${this._mapId},${id}`] = seconds();
        }
    };
    Game_Interpreter.prototype.rrPkCooledDown = function(time, days) {
        const since = Number(memory().events[eventKey(this)]) || 0;
        const day = (s) => { const d = new Date(s * 1000); return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86400000 + 0.5); };
        return !!since && (days ? day(seconds()) - day(since) >= time : seconds() - since >= time);
    };
    Game_Interpreter.prototype.rrPkFollowers = function(shown) {
        const followers = $gamePlayer.followers();
        if (!followers.isVisible() && !this._rrPkHid) return;
        if (shown) { followers.synchronize($gamePlayer.x, $gamePlayer.y, $gamePlayer.direction()); $gamePlayer.showFollowers(); } else $gamePlayer.hideFollowers();
        this._rrPkHid = !shown;
        $gamePlayer.refresh();
    };
    /** A trainer spots the player: a "!", then up to the player. */
    Game_Interpreter.prototype.rrPkNotice = function(event) {
        if (!event) return;
        $gameTemp.requestBalloon(event, 1);
        event.turnTowardPlayer();
        const steps = Math.max(0, Math.abs(event.deltaXFrom($gamePlayer.x)) + Math.abs(event.deltaYFrom($gamePlayer.y)) - 1);
        const list = [{ code: Game_Character.ROUTE_WAIT, parameters: [45] }];
        for (let i = 0; i < steps; i++) list.push({ code: Game_Character.ROUTE_MOVE_FORWARD, parameters: [] });
        list.push({ code: Game_Character.ROUTE_END, parameters: [] });
        event.forceMoveRoute({ list, repeat: false, skippable: true, wait: true });
        $gamePlayer.turnTowardCharacter(event);
        this._characterId = event.eventId ? event.eventId() : 0;
        this.setWaitMode('route');
    };

    // Switches named "s:…" in Essentials are worked out each time they are read, for the event that asks.
    let asking = 0;
    const compiled = {}, context = new Game_Interpreter();
    const _meetsConditions = Game_Event.prototype.meetsConditions;
    Game_Event.prototype.meetsConditions = function(page) {
        const before = asking;
        asking = this._eventId;
        try { return _meetsConditions.call(this, page); } finally { asking = before; }
    };
    const _switchValue = Game_Switches.prototype.value;
    Game_Switches.prototype.value = function(id) {
        const script = SCRIPTS[id];
        if (!script) return _switchValue.call(this, id);
        context._mapId = $gameMap.mapId();
        context._eventId = asking;
        try {
            compiled[id] = compiled[id] || new Function(`return (${script});`);
            return !!compiled[id].call(context);
        } catch (error) { console.error(`Script switch ${id}:`, error); SCRIPTS[id] = 'false'; compiled[id] = null; return false; }
    };

    // Ledges are jumped over.
    const _moveStraight = Game_Player.prototype.moveStraight;
    Game_Player.prototype.moveStraight = function(d) {
        const x = $gameMap.roundXWithDirection(this.x, d), y = $gameMap.roundYWithDirection(this.y, d);
        const x2 = $gameMap.roundXWithDirection(x, d), y2 = $gameMap.roundYWithDirection(y, d);
        if (LEDGES.includes($gameMap.terrainTag(x, y)) && this.canPass(this.x, this.y, d) && $gameMap.isValid(x2, y2)) {
            this.setDirection(d);
            this.jump($gameMap.deltaX(x2, this.x), $gameMap.deltaY(y2, this.y));
        } else _moveStraight.call(this, d);
    };

    // ---- the look -----------------------------------------------------------------------------------------------------
    // Essentials' own message codes, before MZ reads the text (its \b would swallow the word after it).
    const _convertEscapeCharacters = Window_Base.prototype.convertEscapeCharacters;
    Window_Base.prototype.convertEscapeCharacters = function(text) {
        const boy = ($gameSystem && $gameSystem.rrPkCount('character') || 1) % 2 === 1;
        return _convertEscapeCharacters.call(this, String(text)
            .replace(/\\PN/gi, () => $gameActors?.actor(PLAYER)?.name() || '').replace(/\\PM/g, () => `$${$gameParty.gold()}`)
            .replace(/\\pog/g, boy ? '\\r' : '\\b').replace(/\\pg/g, boy ? '\\b' : '\\r')
            .replace(/\\wtnp\[\d*\]/gi, '\\|\\^').replace(/\\wt\[\d*\]/gi, '\\|')
            .replace(/\\(?:se|me|sign|ch|cl|op|ff?|w|l|ts|xn)\[[^\]]*\]/gi, '').replace(/\\(?:w[umd]|op|cl|CN)(?![a-z[])/g, '')
            .replace(/^\\G/, '')   // the money window; anywhere else it is MZ's currency sign
            .replace(/\\n(?!\[)/g, '\n').replace(/\\b/g, '\\C[1]').replace(/\\r/g, '\\C[2]'));
    };
    const _startMessage = Window_Message.prototype.startMessage;
    Window_Message.prototype.startMessage = function() {
        for (const m of $gameMessage.allText().matchAll(/\\(se|me)\[([^\]]+)\]/gi)) {
            const sound = { name: m[2], volume: 100, pitch: 100, pan: 0 };
            if (m[1].toLowerCase() === 'me') AudioManager.playMe(sound); else AudioManager.playSe(sound);
        }
        _startMessage.call(this);
    };

    // On a narrow screen the shop's list of goods needs more of it than MZ leaves.
    const _statusWidth = Scene_Shop.prototype.statusWidth;
    Scene_Shop.prototype.statusWidth = function() { return Math.min(_statusWidth.call(this), Math.floor(Graphics.boxWidth * 0.4)); };

    // PP takes the place of MP, so a Pokémon has one gauge.
    const _placeBasicGauges = Window_StatusBase.prototype.placeBasicGauges;
    Window_StatusBase.prototype.placeBasicGauges = function(actor, x, y) {
        if (isPokemon(actor)) this.placeGauge(actor, 'hp', x, y); else _placeBasicGauges.call(this, actor, x, y);
    };

    // Essentials' screen is 512 pixels wide: the menu's rows show the icon, the name, the level and the HP.
    const ICON = 64;
    const _drawItemImage = Window_MenuStatus.prototype.drawItemImage;
    Window_MenuStatus.prototype.drawItemImage = function(index) {
        const actor = this.actor(index), rect = this.itemRect(index);
        if (isPokemon(actor)) this.drawActorFace(actor, rect.x + 1, rect.y + 1, ICON, rect.height - 2); else _drawItemImage.call(this, index);
    };
    const _drawItemStatus = Window_MenuStatus.prototype.drawItemStatus;
    Window_MenuStatus.prototype.drawItemStatus = function(index) {
        const actor = this.actor(index), rect = this.itemRect(index);
        if (!isPokemon(actor)) { _drawItemStatus.call(this, index); return; }
        const x = rect.x + ICON + 8, width = rect.width - ICON - 12, y = rect.y + Math.max(0, Math.floor(rect.height / 2) - this.lineHeight());
        const level = `${TextManager.levelA} ${actor.level}`, levelWidth = this.textWidth(level);
        this.drawText(actor.name(), x, y, width - levelWidth - 6);
        this.drawText(level, x, y, width, 'right');
        this.placeGauge(actor, 'hp', x, y + this.lineHeight());
    };

    // A Pokémon has no face: its icon (two frames, side by side) stands in.
    const _drawActorFace = Window_StatusBase.prototype.drawActorFace;
    Window_StatusBase.prototype.drawActorFace = function(actor, x, y, width, height) {
        if (!isPokemon(actor)) { _drawActorFace.call(this, actor, x, y, width, height); return; }
        const bitmap = ImageManager.loadBitmap('img/Pokemon/Icons/', actor.rrPkSpecies());
        const w = width || ImageManager.faceWidth, h = height || ImageManager.faceHeight, contents = this.contents;
        bitmap.addLoadListener(() => {
            const side = bitmap.height, size = Math.min(side, w, h);
            contents.blt(bitmap, 0, 0, side, side, x + (w - size) / 2, y + (h - size) / 2, size, size);
        });
    };
})();
