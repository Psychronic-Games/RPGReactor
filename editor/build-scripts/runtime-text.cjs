#!/usr/bin/env node
/**
 * The words of RPG Reactor's own game screens, in runtime/text/<language>.json (runtime/reactor_text.js reads them).
 *
 *   node editor/build-scripts/runtime-text.cjs           refresh the Character Creation labels from the editor's tables
 *   node editor/build-scripts/runtime-text.cjs --check   only report: exit 1 when a language lacks a word
 *
 * What the game shows, by its English (collect()):
 *   - the stock word lists: map battles (F.TERMS, F.FIELD_TERMS), the battle and victory interfaces (H/A/V.LABELS),
 *     the quest log, and the options RPG Reactor adds (Window_Options.*_TEXT)
 *   - rrText("…") in the runtime, and the literals given to the online screens' and the creator's message lines
 *   - what the online server tells a player (api.php and common.php: fail(status, '…'))
 *   - the Character Creation labels (the Forge's CharacterControls): these are the editor's own words, so their
 *     translations are copied from the editor's tables rather than kept by hand
 * Everything else in the files is written by hand: add a word to every language when the runtime gains one.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repo = path.resolve(__dirname, '..', '..');
const runtimeRoot = path.join(repo, 'runtime');
const textRoot = path.join(runtimeRoot, 'text');
const LANGUAGES = ['ja', 'zh-Hant', 'zh-Hans', 'ko', 'es', 'pt', 'fr', 'it', 'de', 'ru', 'pl', 'el', 'ar', 'tr', 'id', 'vi', 'th'];

const read = file => fs.readFileSync(path.join(repo, file), 'utf8');

/** An object literal assigned in a runtime file (`name = { … }`), evaluated. */
function objectLiteral(file, name) {
    const source = read(file);
    const at = source.indexOf(name + ' = {');
    if (at < 0) throw new Error(`${name} is not in ${file}`);
    const open = source.indexOf('{', at);
    let depth = 0, close = open;
    for (; close < source.length; close++) {
        if (source[close] === '{') depth++;
        else if (source[close] === '}' && --depth === 0) break;
    }
    return vm.runInNewContext('(' + source.slice(open, close + 1) + ')');
}

const DICTIONARIES = [
    ['runtime/reactor_fight.js', 'F.TERMS'],
    ['runtime/reactor_fight_tactical.js', 'F.FIELD_TERMS'],
    ['runtime/reactor_ui_fight.js', 'H.LABELS'],
    ['runtime/reactor_ui_action.js', 'A.LABELS'],
    ['runtime/reactor_ui_victory.js', 'V.LABELS'],
    ['runtime/reactor_quests.js', 'ReactorQuests.LABELS'],
    ['runtime/reactor_windows.js', 'Window_Options.FRAME_TEXT'],
    ['runtime/reactor_windows.js', 'Window_Options.CAMERA_TEXT'],
    ['runtime/reactor_windows.js', 'Window_Options.GRAPHICS_TEXT']
];
/** Words written in place, each behind a stockWord(…) or Window_Base.rrText(…) that a literal search would not tell apart. */
const IN_PLACE = ['Quests', 'All', 'Yes', 'No', 'Normal', 'Do you really want to quit?', 'Miss', 'Retry', 'World', 'Map'];
/** The files whose message lines translate what they are given (note, setMessage, status, tell, fail). */
const SCREEN_FILES = ['reactor_online.js', 'reactor_online_ui.js', 'reactor_online_party.js', 'reactor_online_battle.js', 'reactor_online_classic.js',
    'reactor_online_action.js', 'reactor_online_voice.js', 'reactor_character_creator.js'];
/** What those lines are given that is a value, not a word. */
const NOT_WORDS = /^(username|password|repeat|new|old|guest|back|login|start|register|wake|enter|over|signout|ally|enemy|self|watch|current-password|new-password)$/;

function creatorLabels() {
    const Controls = require(path.join(repo, 'editor', 'src', 'forge', 'Character3D', 'CharacterControls.js'));
    const tabs = Controls.tabs({ species: 'all', body: true, face: true, hair: true, outfit: true, colors: true, extreme: true, anatomy: true });
    const labels = new Set();
    for (const tab of tabs) {
        labels.add(tab.label);
        for (const control of tab.controls) {
            for (const text of [control.label, control.group, ...(control.ends || [])]) if (text) labels.add(text);
            for (const option of control.options || []) for (const text of [option.label, option.group]) if (text) labels.add(text);
        }
    }
    return [...labels];
}

/** Every word the game's own screens show, by its English: { words: [...], creator: [...] }. */
function collect() {
    const words = new Set();
    const add = text => { if (typeof text === 'string' && /[A-Za-z]{2}/.test(text)) words.add(text); };
    for (const [file, name] of DICTIONARIES) Object.values(objectLiteral(file, name)).forEach(add);
    IN_PLACE.forEach(add);
    const literal = String.raw`"((?:[^"\\]|\\.)*)"`;
    const patterns = [
        new RegExp(String.raw`rrText\(\s*` + literal, 'g'),
        new RegExp(String.raw`rrText\([^"()]*\?\s*` + literal + String.raw`\s*:\s*` + literal, 'g'),
        new RegExp(String.raw`\b(?:note|setMessage|status|tell|fail)\(\s*` + literal, 'g'),
        new RegExp(String.raw`\b(?:note|setMessage|status|fail)\([^;]*?\?\s*` + literal + String.raw`\s*:\s*` + literal, 'g'),
        new RegExp(String.raw`label:\s*` + literal, 'g'),
        new RegExp(String.raw`why:\s*` + literal, 'g'),
        new RegExp(String.raw`\bsend\(\{[^}]*\},\s*[^;]*?` + literal + String.raw`\s*\)`, 'g'),
        new RegExp(String.raw`new Error\(\s*[^;]*?\|\|\s*` + literal, 'g')
    ];
    for (const file of SCREEN_FILES) {
        const source = read('runtime/' + file);
        for (const pattern of patterns) {
            for (const match of source.matchAll(pattern)) {
                for (const group of match.slice(1)) {
                    if (group === undefined) continue;
                    const text = group.replace(/\\(.)/g, '$1');
                    if (/^[a-z-]+$/.test(text) && NOT_WORDS.test(text)) continue;
                    add(text);
                }
            }
        }
    }
    const server = read('editor/build-scripts/online-server/api.php') + read('editor/build-scripts/online-server/common.php');
    for (const match of server.matchAll(/fail\(\s*\d+\s*,\s*'((?:[^'\\]|\\.)*)'/g)) add(match[1].replace(/\\'/g, "'"));
    // A message the server writes with a number in it is looked up with the number as %1 (ReactorText.t).
    for (const match of server.matchAll(/fail\(\s*\d+\s*,\s*"((?:[^"\\]|\\.)*)"/g)) add(match[1].replace(/\$\w+/g, '%1'));
    const creator = creatorLabels().filter(text => !words.has(text));
    return { words: [...words], creator };
}

/** The editor's tables, as tests/i18n.test.cjs loads them: { language: { English: text } }. */
function editorTables() {
    const source = ['I18nDeepTranslations.js', 'I18nReviewedTranslations.js', 'I18nManager.js']
        .map(file => fs.readFileSync(path.join(repo, 'editor', 'src', file), 'utf8')).join('\n');
    const store = new Map();
    const doc = { readyState: 'complete', documentElement: {}, addEventListener() {}, querySelectorAll() { return []; } };
    const sandbox = {
        window: { dispatchEvent() {}, document: doc }, document: doc,
        localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) },
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
    };
    sandbox.window.localStorage = sandbox.localStorage;
    sandbox.window.CustomEvent = sandbox.CustomEvent;
    return vm.runInNewContext(source + '\n({ text: RR_TEXT_TRANSLATIONS })', sandbox).text;
}

function readLanguage(language) {
    const file = path.join(textRoot, language + '.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/** What each language lacks: { language: [English …] }. */
function missing(collected = collect()) {
    const out = {};
    for (const language of LANGUAGES) {
        const table = readLanguage(language);
        const lacking = [...collected.words, ...collected.creator].filter(text => typeof table[text] !== 'string' || !table[text]);
        if (lacking.length) out[language] = lacking;
    }
    return out;
}

function writeLanguage(language, table) {
    const sorted = {};
    for (const key of Object.keys(table).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) sorted[key] = table[key];
    fs.mkdirSync(textRoot, { recursive: true });
    fs.writeFileSync(path.join(textRoot, language + '.json'), JSON.stringify(sorted, null, 1) + '\n');
}

function main() {
    const check = process.argv.includes('--check');
    const collected = collect();
    if (!check) {
        const tables = editorTables();
        for (const language of LANGUAGES) {
            const table = readLanguage(language);
            for (const text of collected.creator) {
                const translated = tables[language] && tables[language][text];
                if (translated) table[text] = translated;
            }
            writeLanguage(language, table);
        }
    }
    const lacking = missing(collected);
    const count = Object.values(lacking).reduce((sum, list) => sum + list.length, 0);
    console.log(`${collected.words.length} words and ${collected.creator.length} Character Creation labels; ${count ? count + ' missing' : 'every language has every one'}.`);
    for (const [language, list] of Object.entries(lacking)) console.log(`  ${language}: ${list.slice(0, 8).map(text => JSON.stringify(text)).join(', ')}${list.length > 8 ? ` … (${list.length})` : ''}`);
    if (check && count) process.exitCode = 1;
}

module.exports = { LANGUAGES, collect, missing, readLanguage, writeLanguage, editorTables, creatorLabels };
if (require.main === module) main();
