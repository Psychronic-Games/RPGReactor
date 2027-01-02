'use strict';
// Counts, in one test file, the checks that look for wording in our own code: assert.match(source, /some line/) and
// its kin, where `source` was read from a .js, .css or .html file of the project. Such a check breaks when a line is
// reworded and passes when the game is broken. See tests-check-behaviour.test.cjs.
const READ = /\b(?:readFileSync|runtimeSource|read[A-Z]?\w*|source(?:Of)?|[a-z]\w*Source)\s*\(/;
const CODE_FILE = /\.(?:js|css|html)\b['"`]|runtimeSource\(/;

/** From `at` (an opening bracket) to its closing one, strings and regexes stepped over well enough for an argument. */
function argument(text, at) {
    let depth = 0, quote = null;
    for (let i = at; i < text.length; i++) {
        const c = text[i];
        if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
        if (c === '"' || c === "'" || c === '`') quote = c;
        else if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') { if (--depth === 0) return text.slice(at + 1, i); }
        else if (c === ',' && depth === 1) return text.slice(at + 1, i);
    }
    return text.slice(at + 1);
}

/** The names in `text` that hold the wording of a code file, found until no more turn up. */
function sourceNames(text) {
    const names = new Set(), made = [];
    for (const m of text.matchAll(/\b(?:const|let|var)\s+([^;]{0,600})/g)) {
        for (const d of m[1].matchAll(/(?:^|,\s*)([A-Za-z_$][\w$]*)\s*=\s*([^\n]*)/g)) made.push([d[1], d[2]]);
    }
    const readsCode = CODE_FILE.test(text);
    for (let grew = true; grew;) {
        grew = false;
        for (const [name, value] of made) {
            if (names.has(name) || /^(?:\(|[\w$]+\s*=>|function|async|new |require\()/.test(value)) continue;
            const direct = readsCode && READ.test(value) && !/JSON\.parse|\.json\b/.test(value);
            const derived = Array.from(names).some(held => new RegExp('^\\(*' + held.replace(/\$/g, '\\$') + '\\b(?:\\.(?:slice|match|split|replace|substring|trim)\\b|\\s*[;+]|$)').test(value));
            if (direct || derived) { names.add(name); grew = true; }
        }
    }
    return names;
}

/** How many checks in `text` (a test file's own source) look for wording in a code file. */
function sourceMatches(text) {
    const names = sourceNames(text);
    const isSource = value => {
        const head = value.trim(), name = (head.match(/^[A-Za-z_$][\w$]*/) || [''])[0];
        return names.has(name) && !/^[\w$]+\.(?:length|indexOf)/.test(head) || (CODE_FILE.test(head) && READ.test(head) && !/JSON\.parse/.test(head));
    };
    let count = 0;
    for (const m of text.matchAll(/\bassert\.(?:match|doesNotMatch)\(/g)) if (isSource(argument(text, m.index + m[0].length - 1))) count++;
    for (const m of text.matchAll(/\bassert(?:\.ok|\.equal|\.strictEqual)?\(\s*!?\s*([^;\n]*?)\.includes\(/g)) if (isSource(m[1])) count++;
    for (const m of text.matchAll(/\bassert(?:\.ok)?\(\s*!?\s*\/(?:\\.|[^/\\\n])+\/\w*\.test\(/g)) if (isSource(argument(text, m.index + m[0].length - 1))) count++;
    return count;
}

module.exports = { sourceMatches };
