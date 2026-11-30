/**
 * RPG Reactor's own words in a game (runtime/reactor_text.js), for Database › Terms › RPG Reactor's Words:
 * the game's language (System.json `locale`), and the project's own words over the built-in ones
 * (System.json `reactorTexts`, keyed by the English).
 *
 *   GROUPS                          [heading, [English …]] as the page lists them
 *   LOCALES                         language id → the locale written for it
 *   languageOf(locale)              'ja_JP' → 'ja', 'zh_TW' → 'zh-Hant'; '' for one the game has no words in
 *   builtIn(projectPath, language)  the words js/text/<language>.json gives ({} when there is none)
 *   setOwn(system, english, text)   stores a word of the project's own; empty goes back to the built-in one
 *
 * Map battles' words have their own list on the page (Battles on the Map), and a battle interface's words are
 * the Interface designer's (a node's Words): neither is listed here, though the game looks both up the same way.
 */
(function (root) {
    'use strict';

    const GROUPS = [
        ["Signing in", [
            "Online: %1 players here",
            "Online: 1 player here",
            "Connecting…",
            "Connection lost, retrying…",
            "Sign in",
            "An account keeps your character and progress on any device.",
            "This game needs an account. It keeps your character and progress on any device.",
            "Lost your password? The game's owner can reset it.",
            "Wake up",
            "The server could not be reached.",
            "A name of 3 to 20 letters or numbers, and a password of at least %1 characters.",
            "Welcome back, %1.",
            "Your game could not be loaded: %1",
            "Signing in…",
            "Those passwords are not the same.",
            "Creating your account…",
            "Create an account",
            "I have an account",
            "Play as a guest",
            "Name",
            "Password",
            "Choose a name",
            "Password again",
            "Create account",
            "Start over",
            "Sign out"
        ]],
        ["Chat and party", [
            "Party",
            "World",
            "Map",
            "That could not be sent.",
            "You are not in a party. /invite Name asks someone.",
            "You left the party.",
            "That could not be done.",
            "[Party]",
            "[World]",
            "[Server, to you]",
            "[Server]",
            "You were knocked out, and came to here.",
            "Blocked %1.",
            "Unblocked %1.",
            "Following %1. Walk or type /stop to stop.",
            "You stopped following %1.",
            "Join %1's party",
            "Not now",
            "%1 invites you to their party.",
            "Fight %1",
            "You turned down %1.",
            "%1 challenges you to a fight.",
            "You challenged %1.",
            "Invited %1.",
            "Your party: %1",
            "(away)",
            "You are in a party. Its chat is the Party channel beside the chat box.",
            "You are no longer in a party.",
            "Follow whom? /follow Name, someone in your party.",
            "You are not in a party."
        ]],
        ["Online battles", [
            "Join %1",
            "Join %1's side",
            "Join the enemies",
            "Fight for myself",
            "Watch",
            "Player",
            "Waiting for %1 to arrive…",
            "That battle has ended.",
            "You can't start that fight right now.",
            "The host left, so this battle now runs on your game.",
            "The battle ended.",
            "Going to watch…",
            "Joining the battle…",
            "Watching the battle. Press Cancel to leave.",
            "You joined the battle.",
            "There was no room in the battle."
        ]],
        ["Voice", [
            "Allow the microphone",
            "Voice on. Say /voice off to stop.",
            "%1: turn on voice",
            "%1 can hear you",
            "nobody nearby has voice on",
            "Microphone open, %1",
            "Speaking, %1",
            "Hold %1 to speak, %2",
            "Voice on. Hold %1 to speak.",
            "The microphone could not be used. Voice stays off.",
            "Voice off."
        ]],
        ["Messages from the server", [
            "Could not open the map.",
            "You have been banned from this world.",
            "Sign in to play.",
            "This world is full.",
            "Unknown player.",
            "Could not reach the parties.",
            "You are not in this battle.",
            "That is too much to ask.",
            "This battle has said too much.",
            "New accounts are closed.",
            "Too many new accounts from here. Try again later.",
            "A name needs 3 to 20 letters or numbers.",
            "Please choose another name.",
            "That name is taken.",
            "Too many tries. Wait a while and try again.",
            "That name and password do not match.",
            "This account has been banned.",
            "Please sign in again.",
            "This game keeps progress on each device.",
            "That save is too large.",
            "Could not keep the save.",
            "There is nothing to wake up to.",
            "Too many changes at once.",
            "Could not reach the world.",
            "Voice is off in this game.",
            "You are no longer in this world.",
            "Sign in to use voice.",
            "Chat is off in this game.",
            "Sign in to chat.",
            "There is nothing to say.",
            "Slow down a moment.",
            "Unknown upload.",
            "That piece is the wrong size.",
            "That character is too large.",
            "This server has no room for more characters.",
            "Unknown character.",
            "Unknown request.",
            "This server is not configured. Deploy it again from the editor.",
            "This server has no writable data folder.",
            "You have been removed from this world.",
            "You signed in somewhere else.",
            "That value cannot be kept.",
            "Could not reach the player list.",
            "That is not a character.",
            "That character is damaged.",
            "This game does not allow that species.",
            "This game does not allow that setting.",
            "Characters must be adults.",
            "This game needs characters to be dressed.",
            "That model is not valid.",
            "A model must carry its own pictures.",
            "Could not save the account.",
            "Unknown battle.",
            "Could not reach the battle list.",
            "Could not reach the chat.",
            "A password needs at least %1 characters."
        ]],
        ["Character creation", [
            "Choose your character",
            "The character builder could not start: %1",
            "That could not be built: %1",
            "Sending your character… %1%",
            "Create your character",
            "Name: %1",
            "Your character could not be saved: %1",
            "Loading the character builder…",
            "Building…",
            "Finishing your character…",
            "Press Back again to leave without keeping this character.",
            "Hue",
            "Strength",
            "Brightness",
            "The character builder's files did not load."
        ]],
        ["Options", [
            "Graphics",
            "Auto",
            "High",
            "Medium",
            "Low",
            "Frame Rate",
            "Monitor",
            "Unlimited",
            "Battle Camera",
            "Off",
            "Some",
            "Every"
        ]],
        ["Quests", [
            "Quests",
            "All",
            "Objectives",
            "Rewards",
            "Complete",
            "Failed",
            "Tracked"
        ]],
        ["Other", [
            "Yes",
            "No",
            "Do you really want to quit?",
            "Normal",
            "Miss",
            "Retry"
        ]]
    ];

    const LANGUAGES = ['en', 'ja', 'zh-Hant', 'zh-Hans', 'ko', 'es', 'pt', 'fr', 'it', 'de', 'ru', 'pl', 'el', 'ar', 'tr', 'id', 'vi', 'th'];
    const LOCALES = {
        en: 'en_US', ja: 'ja_JP', 'zh-Hant': 'zh_TW', 'zh-Hans': 'zh_CN', ko: 'ko_KR', es: 'es_ES', pt: 'pt_BR', fr: 'fr_FR',
        it: 'it_IT', de: 'de_DE', ru: 'ru_RU', pl: 'pl_PL', el: 'el_GR', ar: 'ar_SA', tr: 'tr_TR', id: 'id_ID', vi: 'vi_VN', th: 'th_TH'
    };

    /** As the game reads it (ReactorText.languageOf). */
    function languageOf(locale) {
        const lower = String(locale || '').trim().replace(/-/g, '_').toLowerCase();
        if (/^zh/.test(lower)) return /^zh_(tw|hk|mo|hant)/.test(lower) ? 'zh-Hant' : 'zh-Hans';
        const prefix = lower.split('_')[0];
        return LANGUAGES.includes(prefix) ? prefix : '';
    }

    const cache = new Map();
    /** The project's own copy of the game's words first (what the game runs), else the editor's runtime folder. */
    function builtIn(projectPath, language) {
        if (!language || language === 'en' || typeof require !== 'function') return {};
        const key = (projectPath || '') + '|' + language;
        if (cache.has(key)) return cache.get(key);
        let words = {};
        try {
            const fs = require('fs'), path = require('path');
            const name = language + '.json';
            const places = [projectPath ? path.join(projectPath, 'js', 'text', name) : null];
            for (const base of [typeof __dirname === 'string' ? path.join(__dirname, '..', '..', '..') : null, process.cwd(), path.join(process.cwd(), '..')]) {
                if (base) places.push(path.join(base, 'runtime', 'text', name));
            }
            const file = places.find(place => place && fs.existsSync(place));
            if (file) words = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
        } catch (error) {
            words = {};
        }
        cache.set(key, words);
        return words;
    }

    function setOwn(system, english, text) {
        const value = String(text || '');
        if (value.trim()) {
            if (!system.reactorTexts || typeof system.reactorTexts !== 'object') system.reactorTexts = {};
            system.reactorTexts[english] = value;
        } else if (system.reactorTexts && typeof system.reactorTexts === 'object') {
            delete system.reactorTexts[english];
            if (!Object.keys(system.reactorTexts).length) delete system.reactorTexts;
        }
    }

    const api = { GROUPS, LANGUAGES, LOCALES, languageOf, builtIn, setOwn, clearCache: () => cache.clear() };
    root.RRReactorWords = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
