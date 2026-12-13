#!/usr/bin/env node
// Makes libs/kokoro/zh's word-cutting data (for src/forge/VoiceoverStudio/g2p/zh.js) from jieba 0.42.1 (pip "jieba",
// the package folder with dict.txt and finalseg/), the word cutter misaki uses for Chinese:
//   jieba-dict.txt.gz   'word frequency' lines for the words made only of U+4E00-U+9FFF (zh.js only cuts runs of
//                       those), part of speech dropped; the first line keeps jieba's total over the whole dictionary,
//                       which every word's probability is divided by.
//   jieba-hmm.json.gz   finalseg's start, transition and emission log probabilities (emissions for U+4E00-U+9FFF).
// The same numbers as jieba's, so zh.js cuts words exactly as jieba.lcut does.
//
// The other files in libs/kokoro/zh are bundled with esbuild (see the first lines of each):
//   pinyin-pro.mjs   from: export { pinyin, customPinyin } from 'pinyin-pro';   (npm pinyin-pro 3.29.5)
//   opencc-t2s.mjs   from: opencc-js 1.4.2's dist/esm-lib/dict/TSCharacters.js and TSPhrases.js
//
//   node editor/build-scripts/make-chinese-dictionary.cjs <site-packages/jieba> [out folder, default: libs/kokoro/zh]
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const HAN_WORD = /^[\u4E00-\u9FFF]+$/;

// finalseg/prob_*.py hold one Python dict literal, P={...}, with '\uXXXX' keys and float values
function readPythonDict(file) {
    const text = fs.readFileSync(file, 'utf8');
    const body = text.slice(text.indexOf('P=') + 2).trim();
    return JSON.parse(body.replace(/'/g, '"'));
}

function sortedKeys(object, keep = () => true) {
    const out = {};
    for (const key of Object.keys(object).filter(keep).sort()) out[key] = object[key];
    return out;
}

function main() {
    const from = process.argv[2];
    const to = process.argv[3] || path.join(__dirname, '..', 'libs', 'kokoro', 'zh');
    if (!from) throw new Error('usage: node make-chinese-dictionary.cjs <site-packages/jieba> [out folder]');

    // jieba Tokenizer.gen_pfdict: a later line for the same word replaces its frequency, the total counts every line
    const freq = new Map();
    let total = 0;
    for (const line of fs.readFileSync(path.join(from, 'dict.txt'), 'utf8').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const [word, count] = trimmed.split(' ');
        const n = Number.parseInt(count, 10);
        freq.set(word, n);
        total += n;
    }
    const words = [...freq].filter(([word, n]) => n > 0 && HAN_WORD.test(word)).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const dictText = [`#jieba-0.42.1 total=${total}`, ...words.map(([word, n]) => `${word} ${n}`)].join('\n') + '\n';
    fs.writeFileSync(path.join(to, 'jieba-dict.txt.gz'), zlib.gzipSync(Buffer.from(dictText, 'utf8'), { level: 9 }));

    const finalseg = path.join(from, 'finalseg');
    const emit = readPythonDict(path.join(finalseg, 'prob_emit.py'));
    const hmm = {
        start: readPythonDict(path.join(finalseg, 'prob_start.py')),
        trans: readPythonDict(path.join(finalseg, 'prob_trans.py')),
        emit: Object.fromEntries('BMES'.split('').map(state => [state, sortedKeys(emit[state], ch => HAN_WORD.test(ch))])),
    };
    fs.writeFileSync(path.join(to, 'jieba-hmm.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify(hmm), 'utf8'), { level: 9 }));
    console.log(`${words.length} words (total ${total}), HMM emissions ${'BMES'.split('').map(s => Object.keys(hmm.emit[s]).length).join('/')} -> ${to}`);
}

main();
