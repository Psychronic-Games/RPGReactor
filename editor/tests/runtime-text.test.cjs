'use strict';
// RPG Reactor's own words in a game (runtime/reactor_text.js): System.json `locale` picks js/text/<language>.json,
// the project's own words (System.json `reactorTexts`, Database › Terms › RPG Reactor's Words) come first, and
// every word the game's own screens show is in every language (editor/build-scripts/runtime-text.cjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const RuntimeText = require('../build-scripts/runtime-text.cjs');
const ReactorWords = require('../src/database/ReactorWords.js');

const repo = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');

/** reactor_text.js in a context of its own, with a System.json and a DataManager to wrap. */
function load(system, { responses = {} } = {}) {
    const requests = [];
    class XMLHttpRequest {
        open(method, url) { this.url = url; }
        overrideMimeType() {}
        send() {
            requests.push(this);
            const body = responses[this.url];
            this.status = body === undefined ? 404 : 200;
            this.responseText = body === undefined ? '' : body;
            this.onload();
        }
    }
    let databaseLoaded = true;
    const context = { console, $dataSystem: system, XMLHttpRequest, DataManager: { isDatabaseLoaded: () => databaseLoaded } };
    context.globalThis = context;
    vm.runInNewContext(read('runtime/reactor_text.js'), context);
    return { T: context.ReactorText, context, requests, setDatabaseLoaded: value => { databaseLoaded = value; } };
}

test('the game\'s language is its locale: ja_JP is Japanese, zh_TW and zh_HK Traditional Chinese, zh_CN Simplified', () => {
    const { T } = load({ locale: 'en_US' });
    assert.equal(T.languageOf('ja_JP'), 'ja');
    assert.equal(T.languageOf('zh_TW'), 'zh-Hant');
    assert.equal(T.languageOf('zh-HK'), 'zh-Hant');
    assert.equal(T.languageOf('zh_CN'), 'zh-Hans');
    assert.equal(T.languageOf('pt_BR'), 'pt');
    assert.equal(T.languageOf('nl_NL'), '', 'a language js/text/ has no words in');
    for (const [language, locale] of Object.entries(T.LOCALES)) assert.equal(T.languageOf(locale), language);
    assert.deepEqual(JSON.parse(JSON.stringify(T.LOCALES)), ReactorWords.LOCALES, 'the editor writes the locale the game reads');
});

test('the database counts as loaded once the game\'s words are; an English game asks for no file', () => {
    const words = JSON.stringify({ 'Sign in': 'サインイン', 'Welcome back, %1.': 'おかえりなさい、%1。', 'A password needs at least %1 characters.': 'パスワードは%1文字以上必要です。' });
    const ja = load({ locale: 'ja_JP' }, { responses: { 'js/text/ja.json': words } });
    assert.equal(ja.context.DataManager.isDatabaseLoaded(), true);
    assert.deepEqual(ja.requests.map(request => request.url), ['js/text/ja.json']);
    assert.equal(ja.T.t('Sign in'), 'サインイン');
    assert.equal(ja.T.t('Welcome back, %1.', 'Mira'), 'おかえりなさい、Mira。');
    // The server's messages come written out; their numbers are looked up as %1.
    assert.equal(ja.T.t('A password needs at least 8 characters.'), 'パスワードは8文字以上必要です。');
    assert.equal(ja.T.t('Something new'), 'Something new', 'a word the file lacks stays in English');
    ja.setDatabaseLoaded(false);
    assert.equal(ja.context.DataManager.isDatabaseLoaded(), false, 'still waits for the database itself');

    const en = load({ locale: 'en_US' });
    assert.equal(en.context.DataManager.isDatabaseLoaded(), true);
    assert.equal(en.requests.length, 0);
    assert.equal(en.T.t('Welcome back, %1.', 'Mira'), 'Welcome back, Mira.');

    const broken = load({ locale: 'de_DE' }, { responses: { 'js/text/de.json': '{ not json' } });
    const warn = console.warn; console.warn = () => {};
    try { assert.equal(broken.context.DataManager.isDatabaseLoaded(), true, 'a broken file leaves the words in English'); } finally { console.warn = warn; }
    assert.equal(broken.T.t('Sign in'), 'Sign in');
});

test('the project\'s own words come first, in any language; an empty one is the built-in word', () => {
    const words = JSON.stringify({ 'Sign in': 'サインイン', 'Retreat': '撤退' });
    const { T, context } = load({ locale: 'ja_JP', reactorTexts: { 'Sign in': 'ログイン', 'Retreat': '  ' } }, { responses: { 'js/text/ja.json': words } });
    context.DataManager.isDatabaseLoaded();
    assert.equal(T.t('Sign in'), 'ログイン');
    assert.equal(T.t('Retreat'), '撤退');
    const english = load({ locale: 'en_US', reactorTexts: { 'Sign in': 'Log in' } });
    assert.equal(english.T.t('Sign in'), 'Log in');
    // A plugin's words for a language are kept over the file's.
    const plugin = load({ locale: 'ja_JP' }, { responses: { 'js/text/ja.json': words } });
    Object.assign(plugin.T.table('ja'), { 'Sign in': '入る' });
    plugin.context.DataManager.isDatabaseLoaded();
    assert.equal(plugin.T.t('Sign in'), '入る');
});

test('the game boots reactor_text.js after DataManager, and every build ships it', () => {
    const main = read('runtime/reactor_main.js');
    const at = main.indexOf('"js/reactor_text.js"');
    assert.ok(at > main.indexOf('"js/reactor_managers.js"') && at < main.indexOf('"js/reactor_scenes.js"'));
    for (const file of ['build.js', 'build-worker.js', 'dist-editor-worker.js']) assert.ok(read('editor/build-scripts/' + file).includes("'reactor_text.js'"), file);
    assert.match(read('editor/index.html'), /src\/database\/ReactorWords\.js[\s\S]*src\/DatabaseEditorUI\.js/);
});

test('every word the game\'s own screens show is in every language, with its %1 … and line breaks', () => {
    const collected = RuntimeText.collect();
    assert.ok(collected.words.length > 250 && collected.creator.length > 250, `${collected.words.length} words, ${collected.creator.length} creator labels`);
    const lacking = RuntimeText.missing(collected);
    assert.deepEqual(Object.fromEntries(Object.entries(lacking).map(([language, list]) => [language, list.slice(0, 5)])), {},
        'run node editor/build-scripts/runtime-text.cjs, and add the words it lists');
    const tokens = text => [(String(text).match(/%\d+/g) || []).sort().join(' '), (String(text).match(/\n/g) || []).length].join('|');
    const problems = [];
    for (const language of RuntimeText.LANGUAGES) {
        const table = RuntimeText.readLanguage(language);
        for (const text of collected.words) if (table[text] && tokens(table[text]) !== tokens(text)) problems.push(`${language} ${JSON.stringify(text)}: ${JSON.stringify(table[text])}`);
    }
    assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problems`);
});

test('Terms › RPG Reactor\'s Words lists only words the game shows', () => {
    const words = new Set(RuntimeText.collect().words);
    const listed = ReactorWords.GROUPS.flatMap(([, list]) => list);
    assert.deepEqual(listed.filter(word => !words.has(word)), []);
    assert.equal(new Set(listed).size, listed.length, 'each word once');
    const system = {};
    ReactorWords.setOwn(system, 'Sign in', 'Log in');
    assert.deepEqual(system.reactorTexts, { 'Sign in': 'Log in' });
    ReactorWords.setOwn(system, 'Sign in', ' ');
    assert.equal(system.reactorTexts, undefined, 'an empty word stores nothing');
});

test('the online screens and the creator say their words through rrText; none glues English together', () => {
    for (const file of ['reactor_online_ui.js', 'reactor_online_party.js', 'reactor_online_battle.js', 'reactor_online_voice.js', 'reactor_character_creator.js']) {
        const source = read('runtime/' + file);
        assert.match(source, /^function rrText\(english, \.\.\.args\) \{$/m, file);
        // "Welcome back, " + name: a sentence built from pieces can't be translated.
        assert.doesNotMatch(source, /(?:note|setMessage|status|fail|label:)\(?\s*"[A-Z][^"]*[a-z ]" \+ /, file);
    }
});
