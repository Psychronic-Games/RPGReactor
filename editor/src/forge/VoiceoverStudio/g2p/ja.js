// Japanese text to the phoneme string Kokoro-82M v1.0 was trained on.
//
// A port of misaki's first Japanese path (misaki/cutlet.py, the default of JAG2P and what KPipeline(lang_code='j')
// uses; misaki 0.7.4 ships the same code as misaki/ja.py), itself adapted from cutlet (polm/cutlet, MIT), with misaki's
// num2kana (Greatdane/Convert-Numbers-to-Japanese, MIT) and word list (misaki/data/ja_words.txt, Apache-2.0).
// misaki reads words with MeCab and unidic-lite (250 MB); here kuromoji 0.1.2 reads them with its IPADIC, cut down by
// build-scripts/make-japanese-dictionary.cjs to 13 MB (gzip, with the word list), so a few readings and word boundaries
// differ: see tests/voice-g2p-ja.test.cjs. Where this file departs from misaki on purpose, a comment says why.
//
// Works in a module worker (no DOM, no Node) and under Node for tests. The files are fetched from libs/kokoro/ja the
// first time Japanese is spoken (about 250 MB of memory once loaded, in Node), or read through
// options.loadFile(name) -> Promise<ArrayBuffer>.
import { DynamicDictionaries, Tokenizer } from '../../../../libs/kokoro/ja/kuromoji-core.mjs';

const DICT_BASE = new URL('../../../../libs/kokoro/ja/', import.meta.url);
const WORDS_FILE = 'ja_words.txt.gz';

// ---- kana to phonemes (cutlet.py HEPBURN) ----

const HEPBURN = {
    'ぁ': 'a', 'あ': 'a', 'ぃ': 'i', 'い': 'i', 'ぅ': 'ɯ', 'う': 'ɯ', 'ぇ': 'e', 'え': 'e', 'ぉ': 'o', 'お': 'o',
    'か': 'ka', 'が': 'ɡa', 'き': 'kʲi', 'ぎ': 'ɡʲi', 'く': 'kɯ', 'ぐ': 'ɡɯ', 'け': 'ke', 'げ': 'ɡe', 'こ': 'ko', 'ご': 'ɡo',
    'さ': 'sa', 'ざ': 'ʣa', 'し': 'ɕi', 'じ': 'ʥi', 'す': 'sɨ', 'ず': 'zɨ', 'せ': 'se', 'ぜ': 'ʣe', 'そ': 'so', 'ぞ': 'ʣo',
    'た': 'ta', 'だ': 'da', 'ち': 'ʨi', 'ぢ': 'ʥi', 'つ': 'ʦɨ', 'づ': 'zɨ', 'て': 'te', 'で': 'de', 'と': 'to', 'ど': 'do',
    'な': 'na', 'に': 'ɲi', 'ぬ': 'nɯ', 'ね': 'ne', 'の': 'no',
    'は': 'ha', 'ば': 'ba', 'ぱ': 'pa', 'ひ': 'çi', 'び': 'bʲi', 'ぴ': 'pʲi', 'ふ': 'ɸɯ', 'ぶ': 'bɯ', 'ぷ': 'pɯ',
    'へ': 'he', 'べ': 'be', 'ぺ': 'pe', 'ほ': 'ho', 'ぼ': 'bo', 'ぽ': 'po',
    'ま': 'ma', 'み': 'mʲi', 'む': 'mɯ', 'め': 'me', 'も': 'mo',
    'ゃ': 'ja', 'や': 'ja', 'ゅ': 'jɯ', 'ゆ': 'jɯ', 'ょ': 'jo', 'よ': 'jo',
    'ら': 'ɾa', 'り': 'ɾʲi', 'る': 'ɾɯ', 'れ': 'ɾe', 'ろ': 'ɾo',
    'ゎ': 'βa', 'わ': 'βa', 'ゐ': 'i', 'ゑ': 'e', 'を': 'o', 'ゔ': 'vɯ', 'ゕ': 'ka', 'ゖ': 'ke',
    'ヷ': 'va', 'ヸ': 'vʲi', 'ヹ': 've', 'ヺ': 'vo',
    'いぇ': 'je', 'うぃ': 'βi', 'うぇ': 'βe', 'うぉ': 'βo',
    'きぇ': 'kʲe', 'きゃ': 'kʲa', 'きゅ': 'kʲɨ', 'きょ': 'kʲo', 'ぎゃ': 'ɡʲa', 'ぎゅ': 'ɡʲɨ', 'ぎょ': 'ɡʲo',
    'くぁ': 'kᵝa', 'くぃ': 'kᵝi', 'くぇ': 'kᵝe', 'くぉ': 'kᵝo', 'ぐぁ': 'ɡᵝa', 'ぐぃ': 'ɡᵝi', 'ぐぇ': 'ɡᵝe', 'ぐぉ': 'ɡᵝo',
    'しぇ': 'ɕe', 'しゃ': 'ɕa', 'しゅ': 'ɕɨ', 'しょ': 'ɕo', 'じぇ': 'ʥe', 'じゃ': 'ʥa', 'じゅ': 'ʥɨ', 'じょ': 'ʥo',
    'ちぇ': 'ʨe', 'ちゃ': 'ʨa', 'ちゅ': 'ʨɨ', 'ちょ': 'ʨo', 'ぢゃ': 'ʥa', 'ぢゅ': 'ʥɨ', 'ぢょ': 'ʥo',
    'つぁ': 'ʦa', 'つぃ': 'ʦʲi', 'つぇ': 'ʦe', 'つぉ': 'ʦo',
    'てぃ': 'tʲi', 'てゅ': 'tʲɨ', 'でぃ': 'dʲi', 'でゅ': 'dʲɨ', 'とぅ': 'tɯ', 'どぅ': 'dɯ',
    'にぇ': 'ɲe', 'にゃ': 'ɲa', 'にゅ': 'ɲɨ', 'にょ': 'ɲo', 'ひぇ': 'çe', 'ひゃ': 'ça', 'ひゅ': 'çɨ', 'ひょ': 'ço',
    'びゃ': 'bʲa', 'びゅ': 'bʲɨ', 'びょ': 'bʲo', 'ぴゃ': 'pʲa', 'ぴゅ': 'pʲɨ', 'ぴょ': 'pʲo',
    'ふぁ': 'ɸa', 'ふぃ': 'ɸʲi', 'ふぇ': 'ɸe', 'ふぉ': 'ɸo', 'ふゅ': 'ɸʲɨ', 'ふょ': 'ɸʲo',
    'みゃ': 'mʲa', 'みゅ': 'mʲɨ', 'みょ': 'mʲo', 'りゃ': 'ɾʲa', 'りゅ': 'ɾʲɨ', 'りょ': 'ɾʲo',
    'ゔぁ': 'va', 'ゔぃ': 'vʲi', 'ゔぇ': 've', 'ゔぉ': 'vo', 'ゔゅ': 'bʲɨ', 'ゔょ': 'bʲo',
    // symbols
    '。': '.', '、': ',', '？': '?', '！': '!', '「': '\u201C', '」': '\u201D', '『': '\u201C', '』': '\u201D',
    '：': ':', '；': ';', '（': '(', '）': ')', '《': '(', '》': ')', '【': '[', '】': ']', '・': ' ', '，': ',',
    '～': '—', '〜': '—', '—': '—', '«': '\u201C', '»': '\u201D',
    '\u309A': '', '\u3099': '' // combining (han)dakuten on their own
};
const TABLE = new Map(Object.entries(HEPBURN));

const KATAKANA_PHONETIC_EXTENSIONS = { 'ㇰ': 'ク', 'ㇱ': 'シ', 'ㇲ': 'ス', 'ㇳ': 'ト', 'ㇴ': 'ヌ', 'ㇵ': 'ハ', 'ㇶ': 'ヒ', 'ㇷ': 'フ', 'ㇸ': 'ヘ', 'ㇹ': 'ホ', 'ㇺ': 'ム', 'ㇻ': 'ラ', 'ㇼ': 'リ', 'ㇽ': 'ル', 'ㇾ': 'レ', 'ㇿ': 'ロ' };
const SUTEGANA = new Set('ゃゅょぁぃぅぇぉ');
const ODORI = new Set('〃々ゝゞヽ');

function addDakuten(kk) {
    const i = 'かきくけこさしすせそたちつてとはひふへほ'.indexOf(kk);
    return i < 0 ? null : 'がぎぐげござじずぜぞだぢづでどばびぶべぼ'[i];
}

/** jaconv.kata2hira: ァ..ヶ and ヽヾ to hiragana; ヷヸヹヺ and ー stay. */
function kata2hira(text) {
    let out = '';
    for (const ch of text) {
        const c = ch.codePointAt(0);
        out += (c >= 0x30A1 && c <= 0x30F6) || c === 0x30FD || c === 0x30FE ? String.fromCodePoint(c - 0x60) : ch;
    }
    return out;
}

/** cutlet's _get_single_mapping: one kana with its neighbours. */
function singleMapping(pk, kk, nk) {
    if (ODORI.has(kk)) {
        if ('ゝヽ'.includes(kk)) return pk || '';
        if ('ゞヾ'.includes(kk)) {
            if (!pk) return '';
            const vv = addDakuten(pk);
            return vv ? TABLE.get(vv) : '';
        }
        return '';
    }
    if (pk && TABLE.has(pk + kk)) return TABLE.get(pk + kk);
    if (nk && TABLE.has(kk + nk)) return '';
    if (nk && SUTEGANA.has(nk)) {
        if (kk === 'っ') return '';
        // misaki raises here when kk has no entry (e.g. ーゃ); an empty start is kept instead.
        return (TABLE.get(kk) || ' ').slice(0, -1) + TABLE.get(nk);
    }
    if (SUTEGANA.has(kk)) return '';
    if (kk === 'ー') return 'ː';
    if (kk === 'っ') return 'ʔ';
    if (kk === 'ん') {
        const tnk = TABLE.get(nk);
        if (tnk) {
            if ('mpb'.includes(tnk[0])) return 'm';
            if ('kɡ'.includes(tnk[0])) return 'ŋ';
            if (tnk.startsWith('ɲ') || tnk.startsWith('ʨ') || tnk.startsWith('ʥ')) return 'ɲ';
            if ('ntdɾz'.includes(tnk[0])) return 'n';
        }
        return 'ɴ';
    }
    return TABLE.has(kk) ? TABLE.get(kk) : '';
}

function hira2kata(text) {
    let out = '';
    for (const ch of text) {
        const c = ch.codePointAt(0);
        out += (c >= 0x3041 && c <= 0x3096) || c === 0x309D || c === 0x309E ? String.fromCodePoint(c + 0x60) : ch;
    }
    return out;
}

const isAscii = s => /^[\x00-\x7F]*$/.test(s);

/** cutlet's _romaji_word. charType follows MeCab: 3 symbol, 6 a known word or katakana, others not read. */
function romajiWord(word) {
    if (isAscii(word.surface)) return word.surface;
    if (word.charType === 3) return [...word.surface].map(c => (TABLE.has(c) ? TABLE.get(c) : c)).join('');
    if (word.charType !== 6) return '';
    const hira = [...word.hira];
    let out = '';
    for (let i = 0; i < hira.length; i++) out += singleMapping(i > 0 ? hira[i - 1] : null, hira[i], i < hira.length - 1 ? hira[i + 1] : null);
    return out;
}

// ---- numbers (misaki num2kana, hiragana) ----

const NUM = { '.': 'てん', '0': 'ゼロ', '1': 'いち', '2': 'に', '3': 'さん', '4': 'よん', '5': 'ご', '6': 'ろく', '7': 'なな', '8': 'はち', '9': 'きゅう', '10': 'じゅう', '100': 'ひゃく', '1000': 'せん', '10000': 'まん', '100000000': 'おく', '300': 'さんびゃく', '600': 'ろっぴゃく', '800': 'はっぴゃく', '3000': 'さんぜん', '8000': 'はっせん', '01000': 'いっせん' };

// Each returns the number's parts, the units of num2kana's dictionary (num2kana joins them with spaces, then drops them).
function lenOne(n) { return [NUM[n]]; }
function lenTwo(n) {
    if (n[0] === '0') return lenOne(n[1]);
    if (n === '10') return [NUM['10']];
    if (n[0] === '1') return [NUM['10'], ...lenOne(n[1])];
    if (n[1] === '0') return [...lenOne(n[0]), NUM['10']];
    return [NUM[n[0]], NUM['10'], NUM[n[1]]];
}
function lenThree(n) {
    const out = [];
    if (n[0] === '1') out.push(NUM['100']);
    else if (n[0] === '3') out.push(NUM['300']);
    else if (n[0] === '6') out.push(NUM['600']);
    else if (n[0] === '8') out.push(NUM['800']);
    else out.push(NUM[n[0]], NUM['100']);
    if (!(n.slice(1) === '00' && n.length === 3)) out.push(...(n[1] === '0' ? [NUM[n[2]]] : lenTwo(n.slice(1))));
    return out;
}
function lenFour(n, standAlone) {
    if (n === '0000') return [];
    while (n[0] === '0') n = n.slice(1);
    if (n.length === 1) return lenOne(n);
    if (n.length === 2) return lenTwo(n);
    if (n.length === 3) return lenThree(n);
    const out = [];
    if (n[0] === '1') out.push(standAlone ? NUM['1000'] : NUM['01000']);
    else if (n[0] === '3') out.push(NUM['3000']);
    else if (n[0] === '8') out.push(NUM['8000']);
    else out.push(NUM[n[0]], NUM['1000']);
    if (!(n.slice(1) === '000' && n.length === 4)) out.push(...(n[1] === '0' ? lenTwo(n.slice(2)) : lenThree(n.slice(1))));
    return out;
}
function lenX(n) {
    const head = n.slice(0, -4), out = [];
    if (head.length === 1) out.push(NUM[head], NUM['10000']);
    else if (head.length === 2) out.push(...lenTwo(n.slice(0, 2)), NUM['10000']);
    else if (head.length === 3) out.push(...lenThree(n.slice(0, 3)), NUM['10000']);
    else if (head.length === 4) out.push(...lenFour(n.slice(0, 4), false), NUM['10000']);
    else {
        out.push(NUM[n[0]], NUM['100000000'], ...lenFour(n.slice(1, 5), false));
        if (n.slice(1, 5) !== '0000') out.push(NUM['10000']);
    }
    out.push(...lenFour(n.slice(-4), false));
    return out;
}

/** num2kana's Convert(digits) as its parts. Past nine digits num2kana returns an English error message: the digits are read one by one instead. */
function numberParts(digits) {
    let n = String(digits);
    if (n.length > 9) return [...n].map(d => NUM[d]);
    while (n[0] === '0' && n.length > 1) n = n.slice(1);
    if (n.length === 1) return lenOne(n);
    if (n.length === 2) return lenTwo(n);
    if (n.length === 3) return lenThree(n);
    if (n.length === 4) return lenFour(n, true);
    return lenX(n);
}

/** misaki num2kana Convert(digits) in hiragana: '2024' -> 'にせんにじゅうよん'. */
export function numberToKana(digits) {
    return numberParts(digits).join('');
}

/** A run of Unicode decimal digits (Python's \d) as ASCII digits: each Nd block runs 0 to 9 on consecutive code points. */
function asciiDigits(run) {
    let out = '';
    for (const ch of run) {
        const c = ch.codePointAt(0);
        if (c >= 48 && c <= 57) { out += ch; continue; }
        let zero = c;
        while (zero > c - 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
        out += String((c - zero) % 10);
    }
    return out;
}

// ---- normalising (cutlet's _normalize_text) ----

// mojimoji.zen_to_han(kana=False) then han_to_zen(digit=False, ascii=False) after NFKC change only these.
const MOJIMOJI_AFTER_NFKC = { '\u2018': '`', '\u2019': "'", '\u201D': '"' };

function normalizeText(text) {
    text = text.replace(/[〜～](?=\p{Nd})/gu, 'から');
    for (const [k, v] of Object.entries(KATAKANA_PHONETIC_EXTENSIONS)) text = text.split(k).join(v);
    text = text.normalize('NFKC');
    text = text.replace(/[\u2018\u2019\u201D]/g, c => MOJIMOJI_AFTER_NFKC[c]);
    return text; // numbers are read in analyse()
}

// ---- the dictionary ----

const DICT_FILES = ['base.dat.gz', 'check.dat.gz', 'tid.dat.gz', 'tid_pos.dat.gz', 'tid_map.dat.gz', 'cc.dat.gz', 'unk.dat.gz', 'unk_pos.dat.gz', 'unk_map.dat.gz', 'unk_char.dat.gz', 'unk_compat.dat.gz', 'unk_invoke.dat.gz'];

async function gunzip(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes[0] !== 0x1F || bytes[1] !== 0x8B) return buffer; // served already unpacked
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).arrayBuffer();
}

async function defaultLoadFile(name) {
    const response = await fetch(new URL(name, DICT_BASE));
    if (!response.ok) throw new Error(`Japanese dictionary file ${name}: ${response.status} ${response.statusText}`);
    return response.arrayBuffer();
}

const loaded = new Map();

/** Loads (once per loader) the word dictionary and misaki's word list. Resolves to {tokenizer, words}. */
export function loadJapanese(options = {}) {
    const loadFile = options.loadFile || defaultLoadFile;
    if (!loaded.has(loadFile)) {
        const promise = (async () => {
            const [base, check, tid, tidPos, tidMap, cc, unk, unkPos, unkMap, unkChar, unkCompat, unkInvoke, words] =
                await Promise.all([...DICT_FILES, WORDS_FILE].map(async name => gunzip(await loadFile(name))));
            const dic = new DynamicDictionaries();
            dic.loadTrie(new Int32Array(base), new Int32Array(check));
            dic.loadTokenInfoDictionaries(new Uint8Array(tid), new Uint8Array(tidPos), new Uint8Array(tidMap));
            dic.loadConnectionCosts(new Int16Array(cc));
            dic.loadUnknownDictionaries(new Uint8Array(unk), new Uint8Array(unkPos), new Uint8Array(unkMap), new Uint8Array(unkChar), new Uint32Array(unkCompat), new Uint8Array(unkInvoke));
            const list = new TextDecoder().decode(words).split('\n').map(line => line.trim()).filter(Boolean);
            return { tokenizer: new Tokenizer(dic), words: new Set(list), longest: list.reduce((most, w) => Math.max(most, w.length), 0) };
        })();
        promise.catch(() => loaded.delete(loadFile));
        loaded.set(loadFile, promise);
    }
    return loaded.get(loadFile);
}

// MeCab's char_type numbers in unidic's char.def, by kuromoji/IPADIC class name (only 3 and 6 matter to cutlet).
const CHAR_TYPE = { DEFAULT: 0, SPACE: 1, KANJI: 2, SYMBOL: 3, NUMERIC: 4, ALPHA: 5, HIRAGANA: 6, KATAKANA: 7, KANJINUMERIC: 8, GREEK: 9, CYRILLIC: 10 };
const field = value => (value && value !== '*' ? value : '');

// unidic's pronunciation field writes long vowels as ー (センセー, イー, イコー); IPADIC's writes only some (トーキョー)
// and spells the rest (センセイ, イイ). On misaki's 147,570-word list these, with the volitional う below, lift the words
// whose reading agrees with unidic-lite's from 82.6% to 87.4%; a long a or o (アア, オオ) is left spelled, as adding
// those made fewer agree.
const VOWEL_OF = {};
for (const [vowel, kana] of Object.entries({ a: 'アカガサザタダナハバパマヤラワァャヮ', i: 'イキギシジチヂニヒビピミリィ', u: 'ウクグスズツヅヌフブプムユルゥュヴ', e: 'エケゲセゼテデネヘベペメレェ', o: 'オコゴソゾトドノホボポモヨロヲォョ' })) {
    for (const k of kana) VOWEL_OF[k] = vowel;
}
const LENGTHENS = { i: 'イ', u: 'ウ', e: 'イエ', o: 'ウ' };

function unidicLongVowels(pron) {
    let out = '', vowel = null;
    for (const k of pron) {
        if (vowel && LENGTHENS[vowel] && LENGTHENS[vowel].includes(k)) { out += 'ー'; continue; }
        out += k;
        if (k !== 'ー') vowel = VOWEL_OF[k] || null;
    }
    return out;
}

/**
 * The best path through the text as {surface, known, pos, pron}: kuromoji's Tokenizer#tokenizeForSentence, reading
 * the shortened features make-japanese-dictionary.cjs writes ("pos,pronunciation"; kuromoji's own ten-field files work too).
 */
function tokenize(tokenizer, text) {
    if (!text) return [];
    const path = tokenizer.viterbi_searcher.search(tokenizer.viterbi_builder.build(text));
    return path.map(node => {
        if (node.type !== 'KNOWN') return { surface: node.surface_form, known: false, pos: '', pron: '' };
        const features = (tokenizer.token_info_dictionary.getFeatures(node.name) || '').split(',');
        const long = features.length >= 10;
        return {
            surface: node.surface_form, known: true,
            pos: long ? features[1] : features[0],
            pron: long ? field(features[9]) || field(features[8]) : field(features[1])
        };
    });
}

/** One kuromoji token as MeCab words {surface, hira, charType}; none for white space, which MeCab skips. */
function wordsOf(tokenizer, token) {
    const surface = token.surface;
    if (!surface || !surface.trim()) return [];
    if (token.known) {
        return [{ surface, hira: kata2hira(token.pron ? unidicLongVowels(token.pron) : surface), charType: 6 }];
    }
    const cls = tokenizer.unknown_dictionary.lookup(String.fromCodePoint(surface.codePointAt(0)));
    const type = cls ? CHAR_TYPE[cls.class_name] ?? 0 : 0;
    // unidic knows each symbol on its own (…… is six words .), where IPADIC makes one unknown word of a run.
    if (type === 3) return [...surface].map(c => ({ surface: c, hira: c, charType: 3 }));
    // Hiragana IPADIC does not know (ぎゅうにゅう) is mostly a word unidic knows, with its long vowels (ギューニュー):
    // +347 agreeing words of 147,570; katakana it does not know is mostly unknown to unidic too, and left spelled.
    if (type === 6) return [{ surface, hira: kata2hira(unidicLongVowels(hira2kata(surface))), charType: 6 }];
    return [{ surface, hira: kata2hira(surface), charType: type === 7 ? 6 : type }];
}

const DIGITS = /^\p{Nd}+$/u;
const VOLITIONAL = token => token.known && token.pos === '助動詞' && token.surface === 'う';

/**
 * A number as words, one per part of num2kana's reading, with unidic's long vowels (じゅう ジュー). misaki hands the
 * kana to MeCab, which splits them its own way, sometimes mid-part (さん|び|ゃ|く, read saɴ bʲija kɯ).
 */
function numberWords(digits) {
    return numberParts(digits).map(part => ({ surface: part, hira: kata2hira(unidicLongVowels(hira2kata(part))), charType: 6 }));
}

/**
 * The text as MeCab words. Numbers: misaki writes them in kana before analysis (2024年 as にせんにじゅうよん年), which
 * leaves IPADIC no number before the counter (年 read トシ, 日 ヒ). Here digits are analysed in place, so a counter
 * gets its counter reading (ネン, ニチ, ニン, ジ, フン), and the number is read in num2kana's kana.
 */
function analyse(tokenizer, text) {
    const words = [];
    if (!text) return words;
    const tokens = tokenize(tokenizer, text);
    for (let i = 0; i < tokens.length; i++) {
        const surface = tokens[i].surface;
        if (DIGITS.test(surface)) {
            let run = surface;
            while (i + 1 < tokens.length && DIGITS.test(tokens[i + 1].surface)) run += tokens[++i].surface;
            words.push(...numberWords(asciiDigits(run)));
            // IPADIC reads 月 after a number as ツキ (as misaki does): a month is ガツ (3月 さんがつ).
            if (i + 1 < tokens.length && tokens[i + 1].known && tokens[i + 1].surface === '月') {
                words.push({ surface: '月', hira: 'がつ', charType: 6 });
                i++;
            }
        } else if (/\p{Nd}/u.test(surface)) {
            // a word with digits inside (rare in IPADIC): its digit runs as numbers, the rest analysed apart
            for (const part of surface.match(/\p{Nd}+|\P{Nd}+/gu)) {
                if (DIGITS.test(part)) words.push(...numberWords(asciiDigits(part)));
                else for (const token of tokenize(tokenizer, part)) words.push(...wordsOf(tokenizer, token));
            }
        } else if (/^(ー+|[ぁぃぅぇぉァィゥェォ]+)$/u.test(surface) && words.length && words[words.length - 1].charType === 6) {
            // A drawn-out word IPADIC cuts apart (すご|ー|い, うわ|ぁぁぁ), which unidic mostly keeps whole (すごーい, うわぁ ウワー).
            words[words.length - 1].surface += surface;
            words[words.length - 1].hira += surface[0] === 'ー' ? surface : 'ー';
        } else if (VOLITIONAL(tokens[i]) && words.length && words[words.length - 1].charType === 6) {
            // The volitional う is a word of its own in IPADIC (行こ|う) and the end of the verb in unidic (行こう, イコー).
            words[words.length - 1].surface += surface;
            words[words.length - 1].hira += 'ー';
        } else {
            words.push(...wordsOf(tokenizer, tokens[i]));
        }
    }
    return words;
}

/** cutlet's _romaji_tokens: words merged by misaki's word list, then spaced. */
function romajiTokens(words, wordList, longest) {
    const groups = [];
    for (let i = 0; i < words.length;) {
        let z = i + 1;
        while (z < words.length && words[z].charType === words[i].charType) z++;
        // the longest run of words that is one entry of the list; runs longer than its longest entry are skipped
        let k = i, length = 0;
        while (k < z && length + words[k].surface.length <= longest) length += words[k++].surface.length;
        let j = null;
        for (; k > i; k--) {
            if (wordList.has(words.slice(i, k).map(w => w.surface).join(''))) { j = k; break; }
        }
        if (j === null) { groups.push([words[i]]); i++; } else { groups.push(words.slice(i, j)); i = j; }
    }
    const merged = groups.map(g => ({ surface: g.map(w => w.surface).join(''), hira: g.map(w => w.hira).join(''), charType: g[0].charType }));
    const out = [];
    for (const word of merged) {
        const po = out.length ? out[out.length - 1] : null;
        const roma = romajiWord(word);
        const tok = { surface: roma, space: false };
        // Python's `a in 'xyz'` is a substring test (true for ''), kept as includes().
        if ('「『«'.includes(word.surface) || '(['.includes(roma)) {
            if (po) po.space = true;
        } else if ('」』»'.includes(word.surface) || ']).,?!:'.includes(roma)) {
            if (po) po.space = false;
            tok.space = true;
        } else if (roma === ' ') {
            tok.space = false;
        } else {
            tok.space = true;
        }
        out.push(tok);
    }
    for (const tok of out) tok.surface = tok.surface.split('っ').join('');
    return out;
}

/** Python's str.strip() and re \s: Unicode white space. */
const pyStrip = s => s.replace(/^\s+|\s+$/gu, '');

/**
 * The phoneme string Kokoro v1.0 expects for Japanese text (misaki JAG2P, cutlet path).
 * options.loadFile(name) -> Promise<ArrayBuffer> reads a file of libs/kokoro/ja; by default it is fetched.
 */
export async function phonemizeJapanese(text, options = {}) {
    text = String(text ?? '');
    if (!text) return '';
    const { tokenizer, words: wordList, longest } = await loadJapanese(options);
    const words = analyse(tokenizer, normalizeText(text));
    const out = romajiTokens(words, wordList, longest).map(tok => tok.surface + (tok.space ? ' ' : '')).join('');
    let ps = pyStrip(out).replace(/\s+/gu, ' ').replace(/\(/g, '«').replace(/\)/g, '»');
    ps = ps.replace(/(?<![!",.:;?»—…”]) (?=ʔ)|(?<=ʔ) (?!["«“])/g, '');
    return ps;
}
