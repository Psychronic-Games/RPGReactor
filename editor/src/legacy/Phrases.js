/**
 * Phrases - the import log's lines and progress messages as phrases the
 * editor translates, the same shape as the Build window's
 * (build-scripts/build-phrases.cjs).
 *
 * A phrase is an English sentence with named placeholders,
 * `{ text: 'Converting {count} movies to WebM…', values: { count: 3 } }`; a
 * value is data (a name, a path, a count, an error's message) or itself a
 * phrase. Leading spaces, the log's indentation, are kept out of the text a
 * translator sees (`indent`).
 *
 * The importers call log(phrase, level) and progress(fraction, phrase)
 * through logger() and reporter(), which hand the caller's callback the
 * English first, as before, and the phrase after it:
 * log(english, level, phrase) and progress(fraction, english, phrase). The
 * CLI, the tests and import-report.json keep the English; the import worker
 * forwards the phrase to the dialog, which renders it with I18n.formatText.
 * No I18n here: the importers run under Node (the worker, the CLI, tests).
 */
'use strict';

function phrase(text, values) {
    const indent = /^ */.exec(text)[0];
    const made = { text: text.slice(indent.length) };
    if (values && Object.keys(values).length) made.values = values;
    if (indent) made.indent = indent;
    return made;
}

function isPhrase(value) {
    return !!value && typeof value === 'object' && typeof value.text === 'string';
}

/** The English line: placeholders filled from the values, nested phrases rendered the same way. */
function render(value) {
    if (!isPhrase(value)) return value == null ? '' : String(value);
    const values = value.values || {};
    return (value.indent || '') + value.text.replace(/\{(\w+)\}/g,
        (token, key) => Object.prototype.hasOwnProperty.call(values, key) ? render(values[key]) : token);
}

/** The phrase a call carries: its message when that is one, else the phrase passed after it. */
function carried(message, extra) {
    return isPhrase(message) ? message : isPhrase(extra) ? extra : null;
}

/** log(message, level) taking a phrase or a string; the callback gets (english, level, phrase). Wrapping twice is harmless. */
function logger(callback) {
    if (typeof callback !== 'function') return () => {};
    return (message, level, extra) => {
        const p = carried(message, extra);
        return p ? callback(render(p), level, p) : callback(message, level);
    };
}

/** progress(fraction, status) taking a phrase or a string; the callback gets (fraction, english, phrase). */
function reporter(callback) {
    if (typeof callback !== 'function') return () => {};
    return (fraction, status, extra) => {
        const p = carried(status, extra);
        return p ? callback(fraction, render(p), p) : callback(fraction, status);
    };
}

module.exports = { phrase, isPhrase, render, logger, reporter };
