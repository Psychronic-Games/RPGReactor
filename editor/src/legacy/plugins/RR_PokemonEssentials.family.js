'use strict';
// Pokémon Essentials: the calls its events make, as RR_PokemonEssentials' own. EssentialsData.js brings the
// game's Pokémon, moves, items and trainers into the database; these find them there by the game's keys.
// What Essentials has and the port does not (Battle Frontier, contests, Day Care, phone, mini-games) is left
// out here, so those lines stay visible as comments.
const flag = (name) => ({ [`trainer.${name}`]: [`($gameSystem.rrPkFlag?.("${name}") ?? false)`, 'bool'] });
const count = (name) => ({ [`trainer.${name}`]: [`($gameSystem.rrPkCount?.("${name}") ?? 0)`, 'number'] });
const setFlag = (name) => ({ [`trainer.${name}`]: `$gameSystem.rrPkFlag?.("${name}", %v)` });
const setCount = (name) => ({ [`trainer.${name}`]: `$gameSystem.rrPkCount?.("${name}", %v)` });
const each = (names, make) => Object.assign({}, ...names.map(make));

const FLAGS = ['has_pokedex', 'has_pokegear', 'has_running_shoes', 'has_box_link', 'has_exp_all', 'has_snag_machine', 'seen_storage_creator', 'seen_purify_chamber', 'mystery_gift_unlocked'];
const COUNTS = ['coins', 'battle_points', 'soot'];
/** Statistics the kit's events add to. */
const STATS = ['poke_center_count', 'gym_leader_attempts', 'elite_four_attempts', 'hall_of_fame_entry_count', 'revived_fossil_count', 'lottery_prize_count', 'drinks_bought', 'drinks_won',
    'battle_points_won', 'battle_points_spent', 'coins_won', 'coins_lost', 'berry_plants_picked', 'headbutt_count', 'headbutt_battles', 'rock_smash_count', 'rock_smash_battles'];

const battle = (call) => [`(this.${call}?.(%*) ?? true)`, 'bool'];
const weekday = '((v, ...days) => { const d = new Date().getDay(), ok = days.includes(d); if (v > 0) $gameVariables.setValue(v, ok ? days.indexOf(d) : -1); return ok; })(%*)';
const month = '((v, ...months) => { const m = new Date().getMonth() + 1, ok = months.includes(m); if (v > 0) $gameVariables.setValue(v, ok ? months.indexOf(m) : -1); return ok; })(%*)';
const hours = (from, to) => [`((h) => ${from < to ? `h >= ${from} && h < ${to}` : `h >= ${from} || h < ${to}`})(new Date().getHours())`, 'bool'];

module.exports = {
    key: 'pokemonEssentials', detect: /^\s*module Essentials\b|^\s*ESSENTIALS_?VERSION\b/m, plugin: 'RR_PokemonEssentials',
    event: {
        // Text, variables, switches.
        _I: ['%0', 'string'], _INTL: [(a) => a[0] + a.slice(1).map((v, i) => `.replace("{${i + 1}}", ${v})`).join(''), 'string'],
        pbGet: ['$gameVariables.value(%0)', 'any'], pbSet: '$gameVariables.setValue(%0, %1)',
        setTempSwitchOn: 'this.rrPkTempSwitch?.(%0, true)', setTempSwitchOff: 'this.rrPkTempSwitch?.(%0, false)',
        'tsOn?': ['(this.rrPkTempSwitch?.(%0) ?? false)', 'bool'], 'isTempSwitchOn?': ['(this.rrPkTempSwitch?.(%0) ?? false)', 'bool'],
        'tsOff?': ['!this.rrPkTempSwitch?.(%0)', 'bool'], 'isTempSwitchOff?': ['!this.rrPkTempSwitch?.(%0)', 'bool'],
        pbSetSelfSwitch: 'this.rrPkSelfSwitch?.(%*)', setVariable: 'this.rrPkEventVariable?.(%*)', getVariable: ['this.rrPkEventVariable?.()', 'any'],
        pbSetEventTime: 'this.rrPkEventTime?.(%*)', 'cooledDown?': ['(this.rrPkCooledDown?.(%0) ?? false)', 'bool'], 'cooledDownDays?': ['(this.rrPkCooledDown?.(%0, true) ?? false)', 'bool'],
        'pbIsWeekday': [weekday, 'bool'], pbIsMonth: [month, 'bool'],
        pbMessage: 'this.rrPkMessage?.(%0)',
        // Events.
        get_self: ['this.character(0)', 'character'], get_event: ['this.character(%0)', 'character'], get_player: ['$gamePlayer', 'character'],
        pbExclaim: '$gameTemp.requestBalloon(%0, 1)', pbNoticePlayer: 'this.rrPkNotice?.(%*)', pbEraseThisEvent: '$gameMap.eraseEvent(this._eventId)', pbSmashThisEvent: '$gameMap.eraseEvent(this._eventId)',
        pbPushThisBoulder: 'this.character(0)?.moveStraight($gamePlayer.direction())', pbPushThisEvent: 'this.character(0)?.moveStraight($gamePlayer.direction())',
        pbTurnTowardEvent: '((c, to) => c && to && c.turnTowardCharacter(to))(%0, %1)',
        pbCut: ['(this.rrPkFieldMove?.("CUT") ?? false)', 'bool'], pbRockSmash: ['(this.rrPkFieldMove?.("ROCKSMASH") ?? false)', 'bool'], pbStrength: ['(this.rrPkFieldMove?.("STRENGTH") ?? false)', 'bool'],
        pbToneChangeAll: '$gameScreen.startTint(%0, Math.max(1, (%1) * 3))',
        pbSEPlay: 'AudioManager.playSe({ name: %0, volume: %1 || 100, pitch: %2 || 100, pan: 0 })', pbMEPlay: 'AudioManager.playMe({ name: %0, volume: %1 || 100, pitch: %2 || 100, pan: 0 })',
        pbBGMPlay: 'AudioManager.playBgm({ name: %0, volume: %1 || 100, pitch: %2 || 100, pan: 0 })', pbBGMFade: 'AudioManager.fadeOutBgm(%0 || 1)',
        // Items and shops.
        pbReceiveItem: ['(this.rrPkReceive?.(%*) ?? true)', 'bool'], pbItemBall: ['(this.rrPkReceive?.(%*) ?? true)', 'bool'], pbPickBerry: 'this.rrPkPickBerry?.(%*)',
        pbPokemonMart: 'this.rrPkMart?.(%*)', 'pbHasItem?': ['($gameParty.rrPkHas?.(%0) ?? false)', 'bool'],
        // Pokémon.
        pbAddPokemon: ['(this.rrPkAdd?.(%0, %1) ?? true)', 'bool'], pbAddPokemonSilent: ['(this.rrPkAdd?.(%0, %1, true) ?? true)', 'bool'],
        pbAddToParty: ['(this.rrPkAdd?.(%0, %1, false, true) ?? true)', 'bool'], pbAddToPartySilent: ['(this.rrPkAdd?.(%0, %1, true, true) ?? true)', 'bool'],
        pbAddForeignPokemon: ['(this.rrPkAdd?.(%0, %1, false, true, %3) ?? true)', 'bool'],
        pbGetPokemon: ['$gameParty.rrPkMember?.($gameVariables.value(%0))', 'pokemon'],
        pbChoosePokemon: 'this.rrPkChoose?.(%0, %1)', pbChooseNonEggPokemon: 'this.rrPkChoose?.(%0, %1)', pbChooseAblePokemon: 'this.rrPkChoose?.(%0, %1, true)',
        pbPokeCenterPC: 'this.rrPkStorage?.()', pbTrainerPC: 'this.rrPkStorage?.()', pbSetPokemonCenter: 'this.rrPkSetCenter?.()', 'pbBoxesFull?': ['false', 'bool'],
        pbChangePlayer: 'this.rrPkChangePlayer?.(%0)', pbTrainerName: 'this.rrPkNamePlayer?.(%0)', pbGetStorageCreator: ['($gameSystem.rrPkStorageCreator?.() ?? "")', 'string'],
        // Battles.
        pbTrainerIntro: 'this.rrPkTrainerIntro?.(%0)', pbTrainerEnd: 'this.rrPkTrainerEnd?.()', setBattleRule: 'this.rrPkBattleRule?.(%*)', 'pbCanDoubleBattle?': ['(($gameParty.rrPkAble?.() ?? 0) >= 2)', 'bool'],
        pbTrainerBattle: battle('rrPkTrainerBattle'), pbWildBattle: battle('rrPkWildBattle'),
        // Places and records the port does not have are never under way.
        'pbInSafari?': ['false', 'bool'], 'pbInBugContest?': ['false', 'bool'], 'pbBugContestUndecided?': ['false', 'bool'], 'pbBugContestDecided?': ['false', 'bool'], 'pbInChallenge?': ['false', 'bool'],
        'pbPokerus?': ['false', 'bool'], pbNextMysteryGiftID: ['0', 'number'], pbRecordLastBattle: '0'
    },
    globals: {
        $player: ['$gameSystem', 'trainer'], $Trainer: ['$gameSystem', 'trainer'], $bag: ['$gameParty', 'bag'], $PokemonBag: ['$gameParty', 'bag'], $stats: ['$gameSystem', 'stats'],
        $PokemonGlobal: ['$gameSystem', 'pkGlobal']
    },
    members: Object.assign({
        'character.onEvent?': ['((c) => !!c && $gamePlayer.pos(c.x, c.y))($)', 'bool'],
        'temp.last_battle_record': ['null', 'nil'], 'pkGlobal.lastbattle': ['null', 'nil'],
        'bag.add': ['($.rrPkGain?.(%*) ?? true)', 'bool'], 'bag.remove': ['($.rrPkLose?.(%*) ?? true)', 'bool'], 'bag.has?': ['($.rrPkHas?.(%*) ?? false)', 'bool'], 'bag.can_add?': ['true', 'bool'],
        'bag.quantity': ['($.rrPkQuantity?.(%0) ?? 0)', 'number'], 'bag.pbHasItem?': ['($.rrPkHas?.(%*) ?? false)', 'bool'], 'bag.pbQuantity': ['($.rrPkQuantity?.(%0) ?? 0)', 'number'],
        'bag.pbStoreItem': ['($.rrPkGain?.(%*) ?? true)', 'bool'], 'bag.pbDeleteItem': ['($.rrPkLose?.(%*) ?? true)', 'bool'], 'bag.pbCanStore?': ['true', 'bool'],
        'trainer.badges': ['($.rrPkBadges?.() ?? [])', 'array'], 'trainer.badge_count': ['($.rrPkBadges?.().filter(Boolean).length ?? 0)', 'number'], 'trainer.numbadges': ['($.rrPkBadges?.().filter(Boolean).length ?? 0)', 'number'],
        'trainer.name': ['($gameActors.actor(1)?.name() ?? "")', 'string'], 'trainer.money': ['$gameParty.gold()', 'number'],
        'trainer.male?': ['(($.rrPkCount?.("character") || 1) % 2 === 1)', 'bool'], 'trainer.female?': ['(($.rrPkCount?.("character") || 1) % 2 === 0)', 'bool'],
        'trainer.party': ['($gameParty.rrPkTeam?.() ?? [])', 'array:pokemon'], 'trainer.pokemon_party': ['($gameParty.rrPkTeam?.() ?? [])', 'array:pokemon'], 'trainer.able_party': ['($gameParty.rrPkTeam?.() ?? []).filter((p) => p.isAlive())', 'array:pokemon'],
        'trainer.first_pokemon': ['$gameParty.rrPkMember?.(0)', 'pokemon'], 'trainer.first_able_pokemon': ['($gameParty.rrPkTeam?.() ?? []).find((p) => p.isAlive())', 'pokemon'],
        'trainer.party_count': ['($gameParty.rrPkTeam?.().length ?? 0)', 'number'], 'trainer.pokemon_count': ['($gameParty.rrPkTeam?.().length ?? 0)', 'number'], 'trainer.able_pokemon_count': ['($gameParty.rrPkAble?.() ?? 0)', 'number'],
        'trainer.party_full?': ['(($gameParty.rrPkTeam?.().length ?? 0) >= 6)', 'bool'], 'trainer.all_fainted?': ['(($gameParty.rrPkAble?.() ?? 1) === 0)', 'bool'],
        'trainer.has_species?': ['($gameParty.rrPkTeam?.().some((p) => p.rrPkSpecies() === %0) ?? false)', 'bool'],
        'trainer.has_other_able_pokemon?': ['($gameParty.rrPkTeam?.().some((p, i) => i !== %0 && p.isAlive()) ?? true)', 'bool'],
        'trainer.heal_party': ['$gameParty.members().forEach((a) => a.recoverAll())', 'any'],
        'pokemon.name': ['($?.name() ?? "")', 'string'], 'pokemon.level': ['($?.level ?? 0)', 'number'], 'pokemon.species': ['($?.rrPkSpecies?.() ?? "")', 'string'],
        'pokemon.isSpecies?': ['($?.rrPkSpecies?.() === %0)', 'bool'], 'pokemon.hasMove?': ['($?.rrPkKnows?.(%0) ?? false)', 'bool'], 'pokemon.numMoves': ['($?.skills().length ?? 0)', 'number'],
        'pokemon.fainted?': ['($?.isDead() ?? true)', 'bool'], 'pokemon.able?': ['($?.isAlive() ?? false)', 'bool'], 'pokemon.heal': ['$?.recoverAll()', 'any'],
        'pokemon.egg?': ['false', 'bool'], 'pokemon.shadowPokemon?': ['false', 'bool'], 'pokemon.foreign?': ['false', 'bool'], 'pokemon.cannot_store': ['false', 'bool'],
        // Essentials names its weather; XP's own call gives a number.
        'screen.weather': ['$.changeWeather({ Rain: "rain", HeavyRain: "storm", Storm: "storm", Snow: "snow", Blizzard: "snow", 1: "rain", 2: "storm", 3: "snow" }[%0] || "none", %1 || 0, Math.max(1, (%2 || 0) * 3))', 'any']
    }, each(FLAGS, flag), each(COUNTS, count), each(STATS, (name) => ({ [`stats.${name}`]: [`($.rrPkCount?.("stat ${name}") ?? 0)`, 'number'] }))),
    setters: Object.assign({
        'character.pattern': '$.setPattern(%v)', 'trainer.money': '$gameParty.gainGold((%v) - $gameParty.gold())', 'trainer.name': '$gameActors.actor(1)?.setName(%v)', 'pokemon.name': '$?.setName(%v)'
    }, each(FLAGS, setFlag), each(COUNTS, setCount), each(STATS, (name) => ({ [`stats.${name}`]: `$.rrPkCount?.("stat ${name}", %v)` }))),
    modules: {
        TrainerBattle: { start: battle('rrPkTrainerBattle') },
        WildBattle: { start: battle('rrPkWildBattle') },
        // The game's own followers are the party's in MZ: they keep to the player through doors.
        Followers: {
            follow_into_door: '$gamePlayer.followers().isVisible() && $gamePlayer.gatherFollowers()', hide_followers: 'this.rrPkFollowers?.(false)', show_followers: 'this.rrPkFollowers?.(true)',
            put_followers_on_player: 'this.rrPkFollowers?.(true)'
        },
        PBDayNight: { 'isDay?': hours(5, 20), 'isNight?': hours(20, 5), 'isMorning?': hours(5, 10), 'isAfternoon?': hours(14, 17), 'isEvening?': hours(17, 20) }
    }
};
