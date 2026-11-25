'use strict';
// The Build and Deploy Editor windows' log (build-scripts/*: phrase('…')) and the import dialog's log
// (src/legacy/*: phrase('…')) arrive as phrases the editor translates (BuildManager.workerText,
// LegacyImportDialog's phraseText). Each phrase has an entry in every language, with the same placeholders.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { editorTables, LANGUAGES } = require('../build-scripts/runtime-text.cjs');

const editorRoot = path.resolve(__dirname, '..');
const FOLDERS = ['build-scripts', path.join('src', 'legacy')];

/** The string literals in the first argument of each phrase( … ) call (both sides of a ?: count). */
function phraseLiterals(source) {
    const found = [];
    const calls = /\bphrase\(/g;
    let match;
    while ((match = calls.exec(source))) {
        if (/function\s+$/.test(source.slice(Math.max(0, match.index - 12), match.index))) continue;
        let i = match.index + match[0].length, depth = 0;
        for (; i < source.length; i++) {
            const ch = source[i];
            if (ch === "'" || ch === '"' || ch === '`') {
                let j = i + 1, text = '';
                for (; j < source.length && source[j] !== ch; j++) {
                    if (source[j] === '\\') { text += source[j + 1] === 'n' ? '\n' : source[j + 1]; j++; }
                    else text += source[j];
                }
                // A value compared against (platform === 'mac' ? … : …) is not a phrase.
                const compared = /[=!]==?\s*$/.test(source.slice(Math.max(0, i - 6), i));
                if (!compared && !(ch === '`' && text.includes('${'))) found.push(text);
                i = j;
            } else if (ch === '(' || ch === '[' || ch === '{') depth++;
            else if (ch === ')' || ch === ']' || ch === '}') { if (depth-- === 0) break; }
            else if (ch === ',' && depth === 0) break;
        }
    }
    return found;
}

function collect() {
    const phrases = new Map();
    for (const folder of FOLDERS) {
        const dir = path.join(editorRoot, folder);
        for (const name of fs.readdirSync(dir)) {
            if (!/\.(c?js)$/.test(name) || /^(build-phrases\.cjs|Phrases\.js)$/.test(name)) continue;
            for (const literal of phraseLiterals(fs.readFileSync(path.join(dir, name), 'utf8'))) {
                const text = literal.replace(/^ +/, '');
                if (/[A-Za-z]{2}/.test(text) && !phrases.has(text)) phrases.set(text, path.join(folder, name));
            }
        }
    }
    return phrases;
}

const placeholders = text => (String(text).match(/\{\w+\}/g) || []).sort().join(' ');

test('the build and import logs send their lines as phrases', () => {
    const phrases = collect();
    assert.ok(phrases.size > 200, `only ${phrases.size} phrases found: has phrase() been renamed?`);
});

test('every build and import log phrase is in every language, with its placeholders', () => {
    const tables = editorTables();
    const phrases = collect();
    const problems = [];
    for (const [text, file] of phrases) {
        for (const language of LANGUAGES) {
            const translated = tables[language] && tables[language][text];
            if (!translated) problems.push(`${language} lacks ${JSON.stringify(text)} (${file})`);
            else if (placeholders(translated) !== placeholders(text)) problems.push(`${language} ${JSON.stringify(text)}: ${JSON.stringify(translated)}`);
        }
    }
    assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problems`);
});
