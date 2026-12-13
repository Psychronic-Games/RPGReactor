#!/usr/bin/env node
// Makes libs/kokoro/ja's word dictionary (for src/forge/VoiceoverStudio/g2p/ja.js) from kuromoji 0.1.2's IPADIC (npm "kuromoji", its dict/ folder), smaller in
// download and in memory: each word keeps only what src/forge/VoiceoverStudio/g2p/ja.js reads (part of speech and
// pronunciation, written once and shared, in place of every word's ten fields), and the unknown-word files lose the
// empty space kuromoji's builder leaves at their ends. The trie, connection costs and character classes are copied
// unchanged, so words are found and chosen exactly as with kuromoji's own files.
//
//   node editor/build-scripts/make-japanese-dictionary.cjs <kuromoji/dict> [out folder, default: libs/kokoro/ja]
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SAME = ['base.dat.gz', 'check.dat.gz', 'tid_map.dat.gz', 'cc.dat.gz', 'unk_char.dat.gz', 'unk_compat.dat.gz', 'unk_invoke.dat.gz'];
const field = value => (value && value !== '*' ? value : '');

function read(dir, name) {
    const bytes = zlib.gunzipSync(fs.readFileSync(path.join(dir, name)));
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function write(dir, name, bytes) {
    fs.writeFileSync(path.join(dir, name), zlib.gzipSync(bytes, { level: 9 }));
}
const int32 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
function setInt32(bytes, at, value) {
    bytes[at] = value & 0xFF; bytes[at + 1] = (value >> 8) & 0xFF; bytes[at + 2] = (value >> 16) & 0xFF; bytes[at + 3] = (value >>> 24) & 0xFF;
}
function cString(bytes, at) {
    let end = at;
    while (end < bytes.length && bytes[end] !== 0) end++;
    return { text: Buffer.from(bytes.subarray(at, end)).toString('utf8'), end: end + 1 };
}

/** A target map (kuromoji TokenInfoDictionary#targetMapToBuffer): its used length and every token id it names. */
function readTargetMap(bytes) {
    const ids = new Set();
    const keys = int32(bytes, 0);
    let at = 4;
    for (let k = 0; k < keys; k++) {
        const count = int32(bytes, at + 4);
        at += 8;
        for (let v = 0; v < count; v++, at += 4) ids.add(int32(bytes, at));
    }
    return { length: at, ids: [...ids].sort((a, b) => a - b) };
}

function main() {
    const from = process.argv[2];
    const to = process.argv[3] || path.join(__dirname, '..', 'libs', 'kokoro', 'ja');
    if (!from) throw new Error('usage: node make-japanese-dictionary.cjs <kuromoji/dict> [out folder]');
    for (const name of SAME) fs.copyFileSync(path.join(from, name), path.join(to, name));

    // Known words: tid holds 10 bytes a word (left id, right id, cost, offset of its features in tid_pos).
    const tid = read(from, 'tid.dat.gz'), tidPos = read(from, 'tid_pos.dat.gz');
    const { ids } = readTargetMap(read(from, 'tid_map.dat.gz'));
    const used = ids[ids.length - 1] + 10;
    const newTid = tid.slice(0, used);
    const strings = new Map(), parts = [];
    let size = 0;
    for (const id of ids) {
        const features = cString(tidPos, int32(tid, id + 6)).text.split(',');
        // surface, pos, pos1..3, conjugation type, form, base form, reading, pronunciation -> "pos,pronunciation"
        const short = `${features[1] || ''},${field(features[9]) || field(features[8])}`;
        if (!strings.has(short)) {
            const bytes = Buffer.from(short + '\0', 'utf8');
            strings.set(short, size);
            parts.push(bytes);
            size += bytes.length;
        }
        setInt32(newTid, id + 6, strings.get(short));
    }
    write(to, 'tid.dat.gz', newTid);
    write(to, 'tid_pos.dat.gz', Buffer.concat(parts));

    // Unknown words: same layout, a few hundred entries in buffers kuromoji's builder left at 10 MB.
    const unk = read(from, 'unk.dat.gz'), unkPos = read(from, 'unk_pos.dat.gz'), unkMapBytes = read(from, 'unk_map.dat.gz');
    const unkMap = readTargetMap(unkMapBytes);
    let posEnd = 0;
    for (const id of unkMap.ids) posEnd = Math.max(posEnd, cString(unkPos, int32(unk, id + 6)).end);
    write(to, 'unk.dat.gz', unk.slice(0, unkMap.ids[unkMap.ids.length - 1] + 10));
    write(to, 'unk_pos.dat.gz', unkPos.slice(0, posEnd));
    write(to, 'unk_map.dat.gz', unkMapBytes.slice(0, unkMap.length));

    console.log(`${ids.length} words, ${strings.size} distinct feature strings (${size} bytes, was ${tidPos.length})`);
}

main();
