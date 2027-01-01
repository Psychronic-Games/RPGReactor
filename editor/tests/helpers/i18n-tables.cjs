'use strict';
// The editor's words as they stand once every translation file has loaded. A phrase may be written in more than one
// row (a correction lies over the first), so a test asks which languages have it, never how often a file says it.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let loaded = null;
function tables() {
    if (loaded) return loaded;
    const src = path.resolve(__dirname, '..', '..', 'src');
    const document = { readyState: 'complete', documentElement: {}, addEventListener() {}, querySelectorAll() { return []; } };
    const localStorage = { getItem() { return null; }, setItem() {} };
    const sandbox = { window: { dispatchEvent() {}, document, localStorage }, document, localStorage, console,
        CustomEvent: class { constructor(type) { this.type = type; } } };
    loaded = vm.runInNewContext(['I18nDeepTranslations.js', 'I18nReviewedTranslations.js', 'I18nManager.js']
        .map(file => fs.readFileSync(path.join(src, file), 'utf8')).join('\n')
        + '\n({ keyed: RR_I18N_STRINGS, text: RR_TEXT_TRANSLATIONS, languages: Array.from(RR_LANGUAGES, language => language.id) });', sandbox);
    loaded.languages = [...loaded.languages];   // (an array of this context, for deepEqual)
    return loaded;
}

/** The languages (English among them) with no words for a key, as a list: empty when every one has it. */
const missingKey = key => tables().languages.filter(id => !tables().keyed[id]?.[key]);

/** The languages other than English with no translation of a phrase. */
const missingText = phrase => tables().languages.filter(id => id !== 'en' && !tables().text[id]?.[phrase]);

/** English as the editor shows it: what follows a "¦" only tells the translator which meaning is meant. */
const english = {
    tText: text => String(text).split('¦')[0],
    formatText: (text, params = {}) => english.tText(text).replace(/\{(\w+)\}/g, (token, key) => (key in params ? String(params[key]) : token))
};

module.exports = { tables, missingKey, missingText, english };
