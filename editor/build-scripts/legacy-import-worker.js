/**
 * Legacy import worker — runs LegacyImporter.importProject in a
 * worker_threads Worker so the editor stays responsive while a project's
 * pictures and audio are copied. Posts { type: 'log', message, level, phrase } lines,
 * { type: 'progress', fraction, status, statusPhrase } updates (the English, and
 * the phrase the dialog translates when the importer gave one) and one
 * { type: 'done', success, summary | error }.
 *
 * workerData: { source, destination, options }
 */
'use strict';
const path = require('node:path');
const { workerData, parentPort } = require('worker_threads');

// NW.js gives a worker thread no TextDecoder global (plain Node does, which is
// why the CLI never saw this). The reader and font modules quietly fall back
// without one and the importer throws, so the menu import failed at once.
if (typeof TextDecoder === 'undefined') globalThis.TextDecoder = require('node:util').TextDecoder;

// A cancelled import: terminating the worker alone leaves FFmpeg and FluidSynth running.
parentPort.on('message', (msg) => {
    if (!msg || msg.type !== 'cancel') return;
    try { require(path.join(__dirname, '..', 'src', 'legacy', 'LegacyMedia.js')).stopAll(); } catch (_) { /* nothing started */ }
    parentPort.postMessage({ type: 'cancelled' });
});
// Listening must not keep the worker alive once the import is done.
parentPort.unref();

(async function run() {
    try {
        const I = require(path.join(__dirname, '..', 'src', 'legacy', 'LegacyImporter.js'));
        const media = require(path.join(__dirname, '..', 'src', 'legacy', 'LegacyMedia.js'));
        const { source, destination, options } = workerData;
        // The importers hand over the English and, after it, the phrase it came from (src/legacy/Phrases.js),
        // which the dialog renders in the editor's language.
        const log = (message, level, phrase) => parentPort.postMessage({ type: 'log', message: String(message), level: level || 'info', phrase });
        const progress = (fraction, status, phrase) => parentPort.postMessage({ type: 'progress', fraction, status: String(status || ''), statusPhrase: phrase });
        const summary = await I.importProject(source, destination, Object.assign({}, options, { log, progress }));
        // Movies Chromium cannot play become WebM and MIDI becomes Ogg, after the project is written.
        if (summary && summary.destination && media.pendingMedia(summary.destination)) {
            Object.assign(summary, await media.convertMedia(summary.destination, { log, progress }));
        }
        parentPort.postMessage({ type: 'done', success: true, summary });
    } catch (error) {
        parentPort.postMessage({ type: 'done', success: false, error: error && error.message ? error.message : String(error) });
    }
})();
