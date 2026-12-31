'use strict';
/**
 * Pokémon Essentials: the game data an Essentials game keeps outside the XP database.
 *
 * An Essentials game leaves RPG Maker XP's own database almost empty. Its types, moves, items,
 * species, trainers and wild Pokémon are compiled into Data/*.dat (Marshal, v19 and later). This
 * reads those files from the author's own copy of the game and writes them as ordinary database
 * records, after the XP ones, so they can be seen and edited in the Database:
 *
 *   type → element            move → skill           item → item
 *   species → class           trainer → troop        wild Pokémon → troop and map encounters
 *   each Pokémon a trainer or a map uses → enemy
 *
 * The key a record had in the game stays in its note (<rrKey: POTION>), which is how
 * RR_PokemonEssentials finds it when an event asks for it by name.
 */
const RubyMarshal = require('./RubyMarshal.js');

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v) => (v === null || v === undefined ? '' : String(v));
const rows = (v) => (Array.isArray(v) ? v : []);
const values = (table) => (table instanceof Map ? Array.from(table.values()) : Object.values(table || {})).filter(v => v && typeof v === 'object');

const STATES = ['poison', 'burn', 'paralysis', 'sleep', 'frozen', 'confusion', 'flinch'];
/** Function-code words → the state they leave. */
const STATUS_WORDS = { Poison: 'poison', BadPoison: 'poison', Burn: 'burn', Paralyze: 'paralysis', Sleep: 'sleep', Freeze: 'frozen', Confuse: 'confusion', Flinch: 'flinch' };
/** The status an item's own check names. */
const STATUS_SYMBOLS = { POISON: 'poison', BURN: 'burn', PARALYSIS: 'paralysis', SLEEP: 'sleep', FROZEN: 'frozen' };
/** Stat words in function codes → MZ parameter ids. */
const STAT_WORDS = { Attack: 2, Atk: 2, Defense: 3, Def: 3, SpAtk: 4, SpDef: 5, Speed: 6, Spd: 6 };
const MAIN_STATS = [2, 3, 4, 5, 6];
const SCOPE = { NearOther: 1, Other: 1, NearFoe: 1, Foe: 1, RandomNearFoe: 3, AllNearFoes: 2, AllFoes: 2, AllNearOthers: 2, AllBattlers: 2, User: 11, NearAlly: 7, UserOrNearAlly: 7, UserAndAllies: 8, AllAllies: 8, UserSide: 8 };
/** Which ball multiplies the catch rate by what; the author edits the note. */
const BALLS = { GREATBALL: 1.5, ULTRABALL: 2, MASTERBALL: 255 };
/** Terrain tags by number, where the game's own script does not say. */
const TERRAIN = { grass: [2, 10, 11, 14], water: [5, 6, 7, 8, 9], ledge: [1], neutral: [13] };
const LAND = ['Land', 'LandDay', 'LandMorning', 'LandAfternoon', 'LandEvening', 'LandNight'];
const REGION = { land: 1, water: 2 };
const FIRST_ICON = 64;   // the sheet's first rows stay free: MZ reads its buff icons from there

/** The game's terrain tags as { grass, water, ledge, neutral } lists of numbers. */
function terrainTags(scripts) {
    const found = { grass: [], water: [], ledge: [], neutral: [] };
    for (const text of scripts) for (const m of text.matchAll(/TerrainTag\.register\(\{([\s\S]*?)\}\)/g)) {
        const id = /:id_number\s*=>\s*(\d+)/.exec(m[1]);
        if (!id) continue;
        const has = (key) => new RegExp(`:${key}\\s*=>\\s*true`).test(m[1]);
        // The importer keeps XP's tags in MZ's four bits.
        if (Number(id[1]) > 15) continue;
        if (has('land_wild_encounters')) found.grass.push(Number(id[1]));
        if (has('can_surf')) found.water.push(Number(id[1]));
        if (has('ledge')) found.ledge.push(Number(id[1]));
        if (has('ignore_passability')) found.neutral.push(Number(id[1]));
    }
    return Object.values(found).some(list => list.length) ? found : TERRAIN;
}

/**
 * What a medicine does, from the game's own item script: { POTION: { hp: 20 }, REVIVE: { revive: 0.5 },
 * ANTIDOTE: { cure: ['poison'] } }. `share` is a part of the maximum HP.
 */
function medicine(scripts, constants) {
    const out = {};
    const amount = (text) => {
        const t = text.trim().replace(/^\((.*)\)$/, '$1');
        const choice = /^\(?\s*([\w:]+)\s*\)?\s*\?\s*(.+?)\s*:\s*(.+)$/.exec(t);
        if (choice) return amount(constants[choice[1]] === true ? choice[2] : choice[3]);
        if (/^\d+$/.test(t)) return { hp: Number(t) };
        const part = /\.totalhp\s*\/\s*(\d+)$/.exec(t);
        if (part) return { share: 1 / Number(part[1]) };
        return /\.totalhp/.test(t) ? { share: 1 } : {};
    };
    for (const text of scripts) {
        if (!text.includes('ItemHandlers::UseOnPokemon')) continue;
        // An add ends at a "})" of its own line; a copy is a plain list: the source, then those that act like it.
        for (const m of text.matchAll(/ItemHandlers::UseOnPokemon\.(?:add\(([\s\S]*?)^\}\)|copy\(([^)]*)\))/gm)) {
            if (m[2] !== undefined) {
                const keys = Array.from(m[2].matchAll(/:(\w+)/g), k => k[1]);
                for (const key of keys.slice(1)) if (out[keys[0]]) out[key] = out[keys[0]];
                continue;
            }
            const key = /^\s*:(\w+)/.exec(m[1]);
            if (!key) continue;
            const body = m[1], what = {};
            const hp = /pb(?:HPItem|ItemRestoreHP)\(\s*\w+\s*,\s*(.+?)(?:,\s*\w+\s*)?\)\s*$/m.exec(body);
            if (/!\s*\w+\.fainted\?/.test(body)) what.revive = /heal_HP|\.hp\s*=\s*\w+\.totalhp\s*$/m.test(body) ? 1 : 0.5;
            else if (hp) Object.assign(what, amount(hp[1]));
            const cures = Array.from(body.matchAll(/\.status\s*!=\s*:(\w+)/g), c => STATUS_SYMBOLS[c[1]]).filter(Boolean);
            if (/heal_status/.test(body) && !what.revive) what.cure = cures.length ? cures : ['poison', 'burn', 'paralysis', 'sleep', 'frozen', 'confusion'];
            if (Object.keys(what).length) out[key[1]] = what;
        }
    }
    return out;
}

/** What a move does besides its damage: { effects, repeats, drain, whole }. `whole` is false when part of it has no MZ form. */
function moveEffects(move, stateIds, scope) {
    const code = str(move.function_code), damaging = num(move.category) !== 2;
    const chance = damaging && num(move.effect_chance) ? num(move.effect_chance) / 100 : 1;
    const out = { effects: [], repeats: 1, drain: false, whole: code === 'None' || code === '' };
    const onUser = scope === 11 || scope === 7 || scope === 8;
    let m;
    if ((m = /^((?:BadPoison|Poison|Burn|Paralyze|Sleep|Freeze|Confuse|Flinch)+)Target$/.exec(code)) && !onUser) {
        for (const word of m[1].match(/BadPoison|Poison|Burn|Paralyze|Sleep|Freeze|Confuse|Flinch/g)) out.effects.push({ code: 21, dataId: stateIds[STATUS_WORDS[word]], value1: chance, value2: 0 });
        out.whole = true;
    } else if ((m = /^(Raise|Lower)(User|Target)((?:MainStats|Attack|Defense|SpAtk|SpDef|Speed|Atk|Def|Spd)+)(\d)$/.exec(code))) {
        // MZ's buff effects land on the move's target, always: a stat change of the user's by a move aimed at a
        // foe, or one that only sometimes happens, has no effect of its own.
        if ((m[2] === 'User') === onUser && chance === 1) {
            const words = m[3].match(/MainStats|SpAtk|SpDef|Attack|Defense|Speed|Atk|Def|Spd/g);
            const stats = words.flatMap(w => (w === 'MainStats' ? MAIN_STATS : [STAT_WORDS[w]]));
            for (const dataId of stats) for (let i = 0; i < Math.min(2, Number(m[4])); i++) out.effects.push({ code: m[1] === 'Raise' ? 31 : 32, dataId, value1: 99, value2: 0 });
            out.whole = true;
        }
    } else if (code === 'HealUserHalfOfTotalHP') {
        out.effects.push({ code: 11, dataId: 0, value1: 0.5, value2: 0 });
        out.whole = true;
    } else if (/^HealUserBy\w*OfDamageDone$/.test(code)) {
        out.drain = true;
        out.whole = true;
    } else if ((m = /^Hit(Two|Three|TwoToFive)Times(\w*)$/.exec(code))) {
        out.repeats = m[1] === 'Two' ? 2 : 3;
        out.whole = !m[2];
    } else if (code === 'AlwaysCriticalHit' || /^FixedDamage(\d+|UserLevel)$/.test(code)) out.whole = true;
    return out;
}

/** A move's damage formula. Any battler works in it; `level` is the actor's, or the enemy's own. */
function moveFormula(move) {
    const fixed = /^FixedDamage(\d+|UserLevel)$/.exec(str(move.function_code));
    if (fixed) return fixed[1] === 'UserLevel' ? '(a.level || 1)' : fixed[1];
    // A power of 1 marks one the game works out as it goes: an ordinary 60 stands in.
    const power = num(move.power, num(move.base_damage)) > 1 ? num(move.power, num(move.base_damage)) : 60;
    const [hit, guard] = num(move.category) === 1 ? ['mat', 'mdf'] : ['atk', 'def'];
    return `(2 * (a.level || 1) / 5 + 2) * ${power} * a.${hit} / Math.max(1, b.${guard}) / 50 + 2`;
}

/** One stat at one level (individual value 15, no effort values): [HP, 0, attack, defense, sp. atk, sp. def, speed, 10]. */
function statsAt(base, level) {
    const b = base || {};
    const other = (key) => Math.floor((2 * num(b[key], 1) + 15) * level / 100) + 5;
    // Shedinja's rule: a base HP of 1 is 1 HP at every level.
    const hp = num(b.HP, 1) === 1 ? 1 : Math.floor((2 * num(b.HP, 1) + 15) * level / 100) + level + 10;
    return [hp, 0, other('ATTACK'), other('DEFENSE'), other('SPECIAL_ATTACK'), other('SPECIAL_DEFENSE'), other('SPEED'), 10];
}

const damageOf = (type, elementId, formula) => ({ critical: type === 1 || type === 5, elementId, formula, type, variance: type ? 8 : 0 });
/** A description in lines the help window has room for: it does not wrap text itself. */
function wrap(text, width) {
    const lines = [''];
    for (const word of str(text).split(/\s+/).filter(Boolean)) {
        const last = lines[lines.length - 1];
        if (last && last.length + 1 + word.length > width) lines.push(word); else lines[lines.length - 1] = last ? last + ' ' + word : word;
    }
    return lines.join('\n');
}

const byKey = (table) => new Map(values(table).map(record => [str(record.id), record]));

/**
 * The game's data, or null when `read` finds none of Essentials' own.
 * `read(relative)` gives a file's bytes; `scripts` the game's scripts; `constants` theirs; `characterName` a
 * walking sheet's name as the importer writes it.
 */
function open({ read, scripts = [], constants = {}, skipped = [], characterName = (name) => name }) {
    const load = (name) => {
        const bytes = read(`Data/${name}.dat`);
        if (!bytes) return null;
        try { return RubyMarshal.load(bytes); }
        catch (error) { skipped.push(`Data/${name}.dat: ${error.message}`); return null; }
    };
    const species = byKey(load('species'));
    // Before v19 the same file names held plain arrays; those have no keys to go by.
    if (![...species.values()].some(s => s.base_stats && s.real_name !== undefined)) return null;
    const data = {
        species, types: byKey(load('types')), moves: byKey(load('moves')), items: byKey(load('items')), trainers: values(load('trainers')),
        trainerTypes: byKey(load('trainer_types')), encounters: values(load('encounters')), metadata: values(load('metadata')), players: values(load('player_metadata'))
    };
    const terrain = terrainTags(scripts);
    const screen = [num(constants['Settings::SCREEN_WIDTH'], 512), num(constants['Settings::SCREEN_HEIGHT'], 384)];
    const line = Math.floor((screen[0] - 40) / 11);   // characters across, at XP's 22 px font
    const maxLevel = num(constants['Settings::MAXIMUM_LEVEL'], 100);

    let database = null, troops = null, firstElement = 0, skillType = 2;
    const elementIds = new Map(), skillIds = new Map(), itemIds = new Map(), classIds = new Map(), stateIds = {};
    const enemyIds = new Map(), wildTroops = new Map(), sprites = new Set();
    const counts = { species: 0, moves: 0, items: 0, trainers: 0, encounterMaps: 0, movesSimplified: 0 };
    const typesOf = (s) => [...new Set(rows(s.types).length ? s.types : [s.type1, s.type2])].filter(t => elementIds.has(t));
    const add = (list, record) => { record.id = Math.max(1, list.length); list[record.id] = record; return record.id; };

    /** How much a battler of these types takes from each type, as element-rate traits. */
    function chart(own) {
        const traits = [];
        for (const [type, dataId] of elementIds) {
            let rate = 1;
            for (const key of own) {
                const t = data.types.get(key);
                if (rows(t.immunities).includes(type)) rate = 0;
                else if (rows(t.weaknesses).includes(type)) rate *= 2;
                else if (rows(t.resistances).includes(type)) rate /= 2;
            }
            if (rate !== 1) traits.push({ code: 11, dataId, value: rate });
        }
        return traits;
    }

    /** Traits every Pokémon has: it hits, now and then critically, and what its types resist. */
    const battlerTraits = (s) => [{ code: 22, dataId: 0, value: 1 }, { code: 22, dataId: 2, value: 0.04 }, ...chart(typesOf(s))];
    const noteOf = (key, s) => [`<rrKey: ${key}>`, `<rrTypes: ${typesOf(s).map(t => elementIds.get(t)).join(', ')}>`, `<rrCatch: ${num(s.catch_rate, 45)}>`];

    function addTypes(elements) {
        firstElement = Math.max(1, elements.length);
        let id = firstElement;
        for (const [key, t] of data.types) if (!t.pseudo_type) elementIds.set(key, id++);
    }

    function addStates(states) {
        const state = (name, extra) => Object.assign({
            autoRemovalTiming: 0, chanceByDamage: 100, iconIndex: 0, maxTurns: 1, message1: '', message2: '', message3: '', message4: '', minTurns: 1, motion: 0, name, note: '', overlay: 0, priority: 60,
            releaseByDamage: false, removeAtBattleEnd: false, removeByDamage: false, removeByRestriction: false, removeByWalking: false, restriction: 0, stepsToRemove: 100, traits: []
        }, extra);
        const made = {
            poison: state('Poison', { message1: ' was poisoned!', message2: ' was poisoned!', message4: ' is no longer poisoned.', traits: [{ code: 22, dataId: 7, value: -0.125 }] }),
            burn: state('Burn', { message1: ' was burned!', message2: ' was burned!', message4: ' is no longer burned.', traits: [{ code: 22, dataId: 7, value: -0.0625 }, { code: 21, dataId: 2, value: 0.5 }] }),
            paralysis: state('Paralysis', { message1: ' is paralyzed!', message2: ' is paralyzed!', message4: ' is no longer paralyzed.', traits: [{ code: 21, dataId: 6, value: 0.5 }] }),
            sleep: state('Sleep', { message1: ' fell asleep!', message2: ' fell asleep!', message3: ' is fast asleep.', message4: ' woke up!', restriction: 4, autoRemovalTiming: 1, minTurns: 1, maxTurns: 3, priority: 80 }),
            frozen: state('Frozen', { message1: ' was frozen solid!', message2: ' was frozen solid!', message3: ' is frozen solid!', message4: ' thawed out!', restriction: 4, autoRemovalTiming: 1, minTurns: 1, maxTurns: 5, priority: 80 }),
            confusion: state('Confusion', { message1: ' became confused!', message2: ' became confused!', message3: ' is confused!', message4: ' snapped out of its confusion.', restriction: 2, autoRemovalTiming: 2, minTurns: 2, maxTurns: 5, removeAtBattleEnd: true }),
            flinch: state('Flinch', { message1: ' flinched!', message2: ' flinched!', restriction: 4, autoRemovalTiming: 2, removeAtBattleEnd: true, priority: 90 })
        };
        for (const key of STATES) stateIds[key] = add(states, made[key]);
    }

    function addMoves(skills) {
        for (const [key, move] of data.moves) {
            const scope = SCOPE[move.target] || 0, category = num(move.category);
            const extra = moveEffects(move, stateIds, scope);
            if (!extra.whole) counts.movesSimplified++;
            const accuracy = num(move.accuracy);
            skillIds.set(key, add(skills, {
                animationId: 0, damage: damageOf(category === 2 ? 0 : extra.drain ? 5 : 1, elementIds.get(move.type) || 0, category === 2 ? '0' : moveFormula(move)),
                description: wrap(move.real_description, line), effects: extra.effects, hitType: category === 2 ? 0 : category + 1, iconIndex: 0, message1: '%1 used %2!', message2: '', messageType: 1, mpCost: 0,
                name: str(move.real_name), note: `<rrKey: ${key}>\n<rrPP: ${num(move.total_pp, 1)}>`, occasion: 1, repeats: extra.repeats, requiredWtypeId1: 0, requiredWtypeId2: 0, scope, speed: num(move.priority) * 2000,
                stypeId: skillType, successRate: accuracy > 0 ? accuracy : 100, tpCost: 0, tpGain: 0
            }));
            counts.moves++;
        }
    }

    function addItems(items, icons) {
        const heals = medicine(scripts, constants);
        for (const [key, item] of data.items) {
            const what = heals[key] || {}, effects = [];
            const ball = item.pocket === 'PokeBalls' || rows(item.flags).includes('PokeBall');
            const note = [`<rrKey: ${key}>`];
            let scope = 0, occasion = 3;
            if (what.revive) { effects.push({ code: 22, dataId: 1, value1: 1, value2: 0 }, { code: 11, dataId: 0, value1: what.revive, value2: 0 }); scope = 9; occasion = 0; }
            else if (what.hp || what.share || what.cure) {
                if (what.hp || what.share) effects.push({ code: 11, dataId: 0, value1: what.share || 0, value2: what.hp || 0 });
                for (const s of what.cure || []) effects.push({ code: 22, dataId: stateIds[s], value1: 1, value2: 0 });
                scope = 7; occasion = 0;
            } else if (ball) { note.push(`<rrBall: ${BALLS[key] || 1}>`); scope = 1; occasion = 1; }
            else if (item.move && skillIds.has(item.move)) { effects.push({ code: 43, dataId: skillIds.get(item.move), value1: 0, value2: 0 }); scope = 7; occasion = 2; }
            const keyItem = item.pocket === 'KeyItems' || rows(item.flags).includes('KeyItem');
            itemIds.set(key, add(items, {
                animationId: 0, consumable: item.consumable !== false && !keyItem, damage: damageOf(0, 0, '0'), description: wrap(item.real_description, line), effects, hitType: 0, iconIndex: icons ? icons(key) : 0,
                itypeId: keyItem ? 2 : 1, name: item.move && data.moves.has(item.move) ? `${str(item.real_name)} ${str(data.moves.get(item.move).real_name)}` : str(item.real_name),
                note: note.join('\n'), occasion, price: num(item.price), repeats: 1, scope, speed: 0, successRate: 100, tpGain: 0
            }));
            counts.items++;
        }
    }

    const learnings = (s) => rows(s.moves).filter(([level, move]) => level > 0 && skillIds.has(move)).map(([level, move]) => ({ level, note: '', skillId: skillIds.get(move) }));

    function addSpecies(classes) {
        // Every species, and of the other forms those a trainer or a map uses.
        const used = new Set();
        for (const t of data.trainers) for (const p of rows(t.pokemon)) used.add(p.form ? `${p.species}_${p.form}` : p.species);
        for (const e of data.encounters) for (const slots of Object.values(e.types || {})) for (const slot of rows(slots)) used.add(slot[1]);
        for (const [key, s] of data.species) {
            if (num(s.form) && !used.has(key)) continue;
            const params = Array.from({ length: 8 }, () => [0]);
            for (let level = 1; level <= maxLevel; level++) statsAt(s.base_stats, level).forEach((v, i) => params[i].push(v));
            const machines = [...new Set([...rows(s.tutor_moves), ...rows(s.egg_moves)])].filter(m => skillIds.has(m)).map(m => skillIds.get(m));
            const note = [...noteOf(key, s), `<rrGrowth: ${str(s.growth_rate) || 'Medium'}>`];
            for (const [to, method, level, previous] of rows(s.evolutions)) if (method === 'Level' && !previous && data.species.has(to)) note.push(`<rrEvolve: ${to}, ${num(level)}>`);
            if (machines.length) note.push(`<rrMachines: ${machines.join(', ')}>`);
            classIds.set(key, add(classes, {
                expParams: [30, 20, 30, 30], learnings: learnings(s), name: str(s.real_name) + (num(s.form) && s.real_form_name ? ` (${s.real_form_name})` : ''), note: note.join('\n'), params,
                traits: [...battlerTraits(s), { code: 41, dataId: skillType, value: 1 }]
            }));
            counts.species++;
        }
    }

    /** The enemy record for one Pokémon: a species at a level, with its own moves and prize money when it is a trainer's. */
    function enemy(species, level, { moves = null, money = 0 } = {}) {
        const s = data.species.get(species) || data.species.get(species.replace(/_\d+$/, ''));
        if (!s) return 0;
        const known = moves && moves.length ? moves.filter(m => skillIds.has(m)).map(m => skillIds.get(m))
            : [...new Set(learnings(s).filter(l => l.level <= level).map(l => l.skillId).reverse())].slice(0, 4);
        const id = [species, level, known.join('.'), money].join('|');
        if (enemyIds.has(id)) return enemyIds.get(id);
        const sprite = [species, str(s.species)].find(name => read(`Graphics/Pokemon/Front/${name}.png`)) || '';
        if (sprite) sprites.add(sprite);
        const made = add(database.enemies, {
            actions: (known.length ? known : [1]).map(skillId => ({ conditionParam1: 0, conditionParam2: 0, conditionType: 0, rating: 5, skillId })), battlerHue: 0, battlerName: sprite,
            dropItems: [1, 2, 3].map(() => ({ dataId: 1, denominator: 1, kind: 0 })), exp: Math.floor(num(s.base_exp) * level / 7), gold: money, name: str(s.real_name),
            note: noteOf(species, s).join('\n'), params: statsAt(s.base_stats, level), rrLevel: level, traits: battlerTraits(s)
        });
        enemyIds.set(id, made);
        return made;
    }

    // A single foe stands in the middle of the screen, above the battle windows.
    const member = (enemyId, hidden) => ({ enemyId, hidden, x: Math.round(screen[0] / 2), y: Math.round(screen[1] * 0.58) });
    const page = (lines) => ({
        conditions: { actorHp: 50, actorId: 1, actorValid: false, enemyHp: 50, enemyIndex: 0, enemyValid: false, switchId: 1, switchValid: false, turnA: 0, turnB: 0, turnEnding: false, turnValid: false },
        list: [...lines.map((text, i) => ({ code: i ? 408 : 108, indent: 0, parameters: [text] })), { code: 0, indent: 0, parameters: [] }], span: 0
    });

    function addTrainers() {
        for (const t of data.trainers) {
            const type = data.trainerTypes.get(str(t.trainer_type)) || {}, team = rows(t.pokemon);
            if (!team.length) continue;
            const money = num(type.base_money) * num(team[team.length - 1].level, 1);
            const members = team.map((p, i) => enemy(p.form ? `${p.species}_${p.form}` : p.species, num(p.level, 1), { moves: rows(p.moves), money: i === team.length - 1 ? money : 0 })).filter(Boolean);
            const version = num(t.version);
            const lines = [`<rrTrainer: ${t.trainer_type}, ${t.real_name}, ${version}>`];
            if (t.real_lose_text && t.real_lose_text !== '...') lines.push(`<rrLoseText: ${t.real_lose_text}>`);
            // One Pokémon at a time: the rest wait hidden, and RR_PokemonEssentials sends out the next.
            add(troops, { members: members.map((id, i) => member(id, i > 0)), name: `${str(type.real_name)} ${str(t.real_name)}${version ? ` (${version})` : ''}`.trim(), pages: [page(lines)] });
            counts.trainers++;
        }
    }

    /** The troop of one wild Pokémon, made the first time something asks for it. */
    function wild(species, level) {
        const key = `${species}|${level}`;
        if (!wildTroops.has(key)) {
            const id = enemy(species, level);
            wildTroops.set(key, id ? add(troops, { members: [member(id, false)], name: `${database.enemies[id].name} Lv. ${level}`, pages: [page([`<rrWild: ${species}, ${level}>`])] }) : 0);
        }
        return wildTroops.get(key);
    }

    /** Each item's key and the names its picture may have under Graphics/Items: a machine's is its move's type. */
    const itemPictures = () => [...data.items].map(([key, item]) => [key, [key, ...(data.moves.has(item.move) ? [`machine_${data.moves.get(item.move).type}`] : [])]]);

    /** Adds the records to the XP database's own (`db` from XpDatabase, `list` the troops). `icons(key)` is an item's icon. */
    function apply(db, list, system, icons) {
        database = db; troops = list;
        skillType = 2;   // XP has one skill type; Moves comes after it
        addTypes(rows(system.elements));
        addStates(db.states);
        addMoves(db.skills);
        addItems(db.items, icons);
        addSpecies(db.classes);
        addTrainers();
        const player = data.players.find(p => num(p.id) === 1) || data.players[0];
        if (player && player.walk_charset && db.actors[1] && !db.actors[1].characterName) db.actors[1].characterName = characterName(player.walk_charset);
    }

    /** The parts of System.json the records count on. */
    function applySystem(sys) {
        while (sys.elements.length < firstElement) sys.elements.push('');
        for (const key of elementIds.keys()) sys.elements.push(str(data.types.get(key).real_name));
        sys.skillTypes[skillType] = 'Moves';
        sys.rrFeatures = Object.assign({}, sys.rrFeatures, { enemyLevels: true });   // the damage formulas read a foe's level
    }

    /** One tileset's flags: a "neutral" tile never decides whether a square can be walked on. */
    function applyTileset(flags) {
        for (let i = 0; i < flags.length; i++) if (flags[i] >> 12 && terrain.neutral.includes(flags[i] >> 12)) flags[i] |= 0x10;
    }

    /** A map's wild Pokémon: MZ encounters, on the grass and the water by region (1 and 2) painted here. */
    function applyMap(json, id, flags) {
        const table = data.encounters.find(e => num(e.map) === id && !num(e.version));
        if (!table) return;
        const types = table.types || {};
        const land = LAND.find(kind => rows(types[kind]).length), cave = rows(types.Cave).length ? 'Cave' : null;
        const slots = [];
        const list = (kind, regionSet) => {
            const weights = new Map();
            for (const [weight, species, min, max] of rows(types[kind])) {
                const low = num(min, 1), high = Math.max(low, num(max, low));
                for (let level = low; level <= high; level++) {
                    const troopId = wild(str(species), level);
                    if (troopId) weights.set(troopId, (weights.get(troopId) || 0) + num(weight, 1) / (high - low + 1));
                }
            }
            const top = Math.max(...weights.values());
            for (const [troopId, weight] of weights) slots.push({ regionSet, troopId, weight: Math.max(1, Math.round(weight / top * 100)) });
        };
        if (cave) list(cave, []);
        if (land) list(land, [REGION.land]);
        if (rows(types.Water).length) list('Water', [REGION.water]);
        if (!slots.length) return;
        counts.encounterMaps++;
        json.encounterList = slots;
        // The first steps after a battle are nearly safe, then each step has the table's chance.
        const chance = Math.max(1, num((table.step_chances || {})[land || cave || 'Water'], 21));
        json.encounterStep = Math.round(Math.max(0, 8 - chance / 10) + 100 / chance);
        const { width: w, height: h, data: cells } = json;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            // The uppermost tile with a terrain tag of its own says what the square is.
            for (let z = 3; z >= 0; z--) {
                const tag = (flags[cells[(z * h + y) * w + x]] || 0) >> 12;
                if (!tag || terrain.neutral.includes(tag)) continue;
                const region = land && terrain.grass.includes(tag) ? REGION.land : types.Water && terrain.water.includes(tag) ? REGION.water : 0;
                if (region) cells[(5 * h + y) * w + x] = region;
                break;
            }
        }
    }

    /** Makes the troops the wild battles in translated events ask for. */
    function scan(records) {
        for (const m of JSON.stringify(records).matchAll(/rrPkWildBattle\?\.\(\\"(\w+)\\", (\d+)/g)) wild(m[1], Number(m[2]));
    }

    /** RR_PokemonEssentials' settings. `translate(ruby)` gives the JS of a script switch's name, or null. */
    function settings(switches, translate) {
        const meta = data.metadata.find(m => num(m.id) === 0) || data.metadata[0] || {};
        const scripted = {};
        rows(switches).forEach((name, id) => {
            const m = /^s:(.+)$/s.exec(str(name));
            const js = m && translate(m[1]);
            if (js) scripted[id] = js;
        });
        return {
            startMoney: String(num(meta.start_money)), startItems: JSON.stringify(rows(meta.start_items)), home: JSON.stringify(rows(meta.home)), ledgeTags: JSON.stringify(terrain.ledge),
            players: JSON.stringify(Object.fromEntries(data.players.filter(p => p.walk_charset).map(p => [num(p.id), characterName(p.walk_charset)]))), storageCreator: str(meta.real_storage_creator) || 'Bill', scriptSwitches: JSON.stringify(scripted)
        };
    }

    return { apply, applySystem, applyTileset, applyMap, scan, settings, itemPictures, sprites: () => [...sprites], counts, screen, FIRST_ICON };
}

module.exports = { open, medicine, terrainTags, moveEffects, moveFormula, statsAt, FIRST_ICON };
