/**
 * Build log lines and progress messages as phrases the editor translates.
 *
 * A worker (build-worker.js, dist-editor-worker.js) posts each line twice: the English, as before
 * (`message`, `status`), and the phrase it came from (`phrase`, `statusPhrase`), which the Build and
 * Deploy Editor windows render with I18n.formatText. A phrase is an English sentence with named
 * placeholders, `{ text: 'Game title: {title}', values: { title } }`; a value is data (a path, a
 * version, a count, an error's message) or itself a phrase ('enabled', 'disabled').
 *
 * Leading spaces, the log's indentation, are kept out of the text a translator sees (`indent`).
 * The modules the workers log through pass a phrase as a second argument to their callbacks
 * (`onWarning(english, phrase)`), so a caller that takes only the first still gets the English.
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

/** For a callback that may be handed (english, phrase): the phrase when there is one, else the first argument. */
function pick(message, carried) {
    return isPhrase(carried) ? carried : message;
}

module.exports = { phrase, isPhrase, render, pick };
