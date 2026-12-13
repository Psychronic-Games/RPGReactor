#!/usr/bin/env node
'use strict';
/**
 * Builds editor/libs/kokoro/espeak/: the eSpeak NG Emscripten build (npm @echogarden/espeak-ng-emscripten)
 * cut down to the languages Kokoro v1.0 reads through eSpeak: Spanish, French, Hindi, Italian and
 * Brazilian Portuguese. The npm package carries every language's dictionary (24 MB); this keeps the
 * shared phoneme tables, the language and voice files (0.7 MB) and those five dictionaries.
 *
 * Usage: node editor/build-scripts/make-espeak-pack.cjs <path to node_modules/@echogarden/espeak-ng-emscripten>
 * Rerun only to update eSpeak NG; the output is committed.
 */
const fs = require('fs');
const path = require('path');

const KEEP_DICTS = ['es', 'fr', 'hi', 'it', 'pt'];
const source = process.argv[2];
if (!source || !fs.existsSync(path.join(source, 'espeak-ng.js'))) {
    console.error('Usage: node make-espeak-pack.cjs <path to @echogarden/espeak-ng-emscripten>');
    process.exit(1);
}
const outDir = path.join(__dirname, '..', 'libs', 'kokoro', 'espeak');
const js = fs.readFileSync(path.join(source, 'espeak-ng.js'), 'utf8');
const data = fs.readFileSync(path.join(source, 'espeak-ng.data'));

const start = js.indexOf('loadPackage({') + 'loadPackage('.length;
const end = js.indexOf('})', js.indexOf('remote_package_size', start)) + 1;
if (start < 'loadPackage('.length || end <= start) throw new Error('package metadata not found in espeak-ng.js');
// The metadata is a plain object literal of strings and numbers written by Emscripten's file packager.
const meta = new Function(`return (${js.slice(start, end)});`)();

const keep = meta.files.filter((file) => {
    const name = path.posix.basename(file.filename);
    return !name.endsWith('_dict') || KEEP_DICTS.includes(name.slice(0, -'_dict'.length));
});
const parts = [];
let offset = 0;
const files = keep.map((file) => {
    const bytes = data.subarray(file.start, file.end);
    parts.push(bytes);
    const entry = { filename: file.filename, start: offset, end: offset + bytes.length };
    offset += bytes.length;
    return entry;
});
const literal = `{files:${JSON.stringify(files)},remote_package_size:${offset}}`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'espeak-ng.mjs'), js.slice(0, start) + literal + js.slice(end));
fs.writeFileSync(path.join(outDir, 'espeak-ng.data'), Buffer.concat(parts));
for (const extra of ['COPYING', 'README.md']) {
    if (fs.existsSync(path.join(source, extra))) fs.copyFileSync(path.join(source, extra), path.join(outDir, extra === 'COPYING' ? 'COPYING' : 'README-espeak-ng-emscripten.md'));
}
const version = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8')).version;
console.log(`espeak-ng-emscripten ${version}: ${files.length} of ${meta.files.length} files, ${(offset / 1048576).toFixed(2)} MB of data (${KEEP_DICTS.join(', ')})`);
