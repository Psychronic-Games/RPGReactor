// Mandarin Chinese text to Kokoro phonemes.
//
// Kokoro-82M v1.0 was trained on phonemes from misaki's ZHG2P with version=None
// (kokoro/pipeline.py picks it for the 'hexgrad/Kokoro-82M' repo), i.e. its
// legacy_call path. This file follows that path step by step:
//   1. cn2an transform(text, 'an2cn'): Arabic numbers, percentages, dates,
//      fractions, ranges and temperatures become Chinese numerals.
//   2. map_punctuation: full-width punctuation becomes ASCII punctuation.
//   3. legacy_call: runs of Han characters (U+4E00-U+9FFF) are cut into words
//      with jieba (a port of jieba 0.42.1's default cut, with its dictionary
//      and HMM data in libs/kokoro/zh/), each word becomes IPA syllable by
//      syllable, words are joined with spaces. Everything else (Latin letters,
//      digits jieba left alone, punctuation, spaces) passes through unchanged.
//   4. pinyin_to_ipa (misaki/transcription.py) and retone, then U+032F removed.
//
// Readings come from pinyin-pro (libs/kokoro/zh/pinyin-pro.mjs), not pypinyin, so
// some syllables differ from misaki: pinyin-pro writes more dictionary neutral
// tones (衣服 yi1 fu5) and gets words pypinyin misreads (很长 chang2, 重试 chong2);
// READING_FIXES and YI_BU_WORDS below bring it back to pypinyin where pypinyin
// is right. Traditional characters are read through their Simplified forms with
// OpenCC's tables (libs/kokoro/zh/opencc-t2s.mjs), so 銀行 and 火車 read as
// 银行 and 火车. Differences found: tests/voice-g2p-zh.test.cjs.
//
// Works in a module Web Worker and under Node 20+. The jieba files (2 MB gzip,
// made by build-scripts/make-chinese-dictionary.cjs, about 40 MB of memory once
// loaded) are fetched from libs/kokoro/zh/ the first time Chinese is spoken, or
// read through options.loadFile(relativePath) -> Promise<ArrayBuffer>.

const DATA_BASE = new URL('../../../../libs/kokoro/zh/', import.meta.url);
const JIEBA_DICT_FILE = 'jieba-dict.txt.gz';
const JIEBA_HMM_FILE = 'jieba-hmm.json.gz';

// ---------------------------------------------------------------------------
// cn2an 0.5.x transform(inputs, 'an2cn')

const MEASURE_WORDS = '斤|克|千克|公斤|吨|米|厘米|毫米|公里|升|毫升|元|角|分|个|只|条|张|块|瓶|杯|份|本|'
    + '辆|台|匹|头|位|亩|小时|分钟|秒|天|半';
const D = '\\p{Nd}'; // Python's \d in a str pattern is any Unicode decimal digit
const RE_RANGE = new RegExp(`${D}+(\\.${D}+)?-${D}+(\\.${D}+)?(?=(${MEASURE_WORDS}))`, 'gu');
const RE_DATE = new RegExp(`(${D}{2,4}年)?(${D}{1,2}月)?(${D}{1,2}日)?`, 'gu');
const RE_FRACTION = new RegExp(`${D}+/${D}+`, 'gu');
const RE_PERCENT = new RegExp(`-?(${D}+\\.)?${D}+%`, 'gu');
const RE_CELSIUS = new RegExp(`${D}+℃`, 'gu');
const RE_NUMBER = new RegExp(`-?(${D}+\\.)?${D}+`, 'gu');
const RE_YEAR_DIGITS = new RegExp(`${D}+(?=年)`, 'gu');
const RE_DIGITS = new RegExp(`${D}+`, 'gu');

const NUMBER_LOW = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const UNIT_LOW_ORDER = ['', '十', '百', '千', '万', '十', '百', '千', '亿', '十', '百', '千', '万', '十', '百', '千'];

class An2CnError extends Error {}

// proces.preprocess(['traditional_to_simplified', 'full_angle_to_half_angle']) only
// matters here for full-width digits; any other character fails the check below.
function an2cnPreprocess(s) {
    return s.replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
}

function integerConvert(integerData) {
    // str(int(integer_data)) drops leading zeros
    integerData = integerData.replace(/^0+(?=\d)/, '');
    const len = integerData.length;
    if (len > UNIT_LOW_ORDER.length) throw new An2CnError(`too long: ${integerData}`);
    let out = '';
    for (let i = 0; i < len; i++) {
        const d = integerData.charCodeAt(i) - 48;
        if (d) {
            out += NUMBER_LOW[d] + UNIT_LOW_ORDER[len - i - 1];
        } else {
            if (!((len - i - 1) % 4)) out += NUMBER_LOW[d] + UNIT_LOW_ORDER[len - i - 1];
            if (i > 0 && out[out.length - 1] !== '零') out += NUMBER_LOW[d];
        }
    }
    out = out.replaceAll('零零', '零').replaceAll('零万', '万').replaceAll('零亿', '亿').replaceAll('亿万', '亿');
    out = out.replace(/^零+|零+$/g, '');
    out = out.replace(/([万亿])零([一二三四五六七八九壹贰叁肆伍陆柒捌玖][千仟])/g, '$1$2');
    if (out.slice(0, 2) === '一十') out = out.slice(1);
    if (!out) out = '零';
    return out;
}

function decimalConvert(decimalData) {
    if (decimalData.length > 16) decimalData = decimalData.slice(0, 16);
    let out = decimalData.length ? '点' : '';
    for (const ch of decimalData) out += NUMBER_LOW[ch.charCodeAt(0) - 48];
    return out;
}

// An2Cn().an2cn(inputs, mode) for string input, modes 'low' and 'direct'
export function an2cn(inputs, mode = 'low') {
    if (inputs == null || inputs === '') throw new An2CnError('empty');
    inputs = an2cnPreprocess(String(inputs));
    for (const ch of inputs) {
        if (!'0123456789.-'.includes(ch)) throw new An2CnError(`not a number: ${ch}`);
    }
    let sign = '';
    if (inputs[0] === '-') {
        sign = '负';
        inputs = inputs.slice(1);
    }
    let output;
    if (mode === 'direct') {
        output = '';
        for (const ch of inputs) output += ch === '.' ? '点' : NUMBER_LOW[ch.charCodeAt(0) - 48];
    } else {
        const parts = inputs.split('.');
        // int('') and int('-') raise in Python
        if (!/^\d+$/.test(parts[0])) throw new An2CnError(`bad integer: ${inputs}`);
        if (parts.length === 1) output = integerConvert(parts[0]);
        else if (parts.length === 2) {
            if (!/^\d*$/.test(parts[1])) throw new An2CnError(`bad decimal: ${inputs}`);
            output = integerConvert(parts[0]) + decimalConvert(parts[1]);
        } else throw new An2CnError(`bad format: ${inputs}`);
    }
    return sign + output;
}

// Transform.__sub_util for method 'an2cn': a failure leaves the match as it was
function subAn2cn(inputs, subMode) {
    if (!inputs) return '';
    try {
        switch (subMode) {
            case 'date':
                inputs = inputs.replace(RE_YEAR_DIGITS, m => an2cn(m, 'direct'));
                return inputs.replace(RE_DIGITS, m => an2cn(m, 'low'));
            case 'fraction': {
                const frac = inputs.replace(RE_DIGITS, m => an2cn(m, 'low'));
                const [numerator, denominator] = frac.split('/');
                return `${denominator}分之${numerator}`;
            }
            case 'celsius':
                return an2cn(inputs.slice(0, -1), 'low') + '摄氏度';
            case 'percent':
                return '百分之' + an2cn(inputs.slice(0, -1), 'low');
            case 'range': {
                const [start, end] = inputs.split('-');
                return `${an2cn(start, 'low')}到${an2cn(end, 'low')}`;
            }
            default:
                return an2cn(inputs, 'low');
        }
    } catch (err) {
        if (err instanceof An2CnError) return inputs;
        throw err;
    }
}

export function an2cnTransform(text) {
    text = text.replace(RE_RANGE, m => subAn2cn(m, 'range'));
    text = text.replace(RE_DATE, m => subAn2cn(m, 'date'));
    text = text.replace(RE_FRACTION, m => subAn2cn(m, 'fraction'));
    text = text.replace(RE_PERCENT, m => subAn2cn(m, 'percent'));
    text = text.replace(RE_CELSIUS, m => subAn2cn(m, 'celsius'));
    return text.replace(RE_NUMBER, m => subAn2cn(m, 'number'));
}

// ---------------------------------------------------------------------------
// misaki ZHG2P.map_punctuation

export function mapPunctuation(text) {
    text = text.replaceAll('、', ', ').replaceAll('，', ', ');
    text = text.replaceAll('。', '. ').replaceAll('．', '. ');
    text = text.replaceAll('！', '! ');
    text = text.replaceAll('：', ': ');
    text = text.replaceAll('；', '; ');
    text = text.replaceAll('？', '? ');
    text = text.replaceAll('«', ' “').replaceAll('»', '” ');
    text = text.replaceAll('《', ' “').replaceAll('》', '” ');
    text = text.replaceAll('「', ' “').replaceAll('」', '” ');
    text = text.replaceAll('【', ' “').replaceAll('】', '” ');
    text = text.replaceAll('（', ' (').replaceAll('）', ') ');
    return text.trim();
}

// ---------------------------------------------------------------------------
// misaki transcription.pinyin_to_ipa (first variant of each mapping, which is
// the one ZHG2P.py2ipa takes) with the strict initial/final split of pypinyin

const INITIAL_MAPPING = {
    b: ['p'], c: ['ʦʰ'], ch: ['\uAB67ʰ'], d: ['t'], f: ['f'], g: ['k'], h: ['x'],
    j: ['ʨ'], k: ['kʰ'], l: ['l'], m: ['m'], n: ['n'], p: ['pʰ'], q: ['ʨʰ'],
    r: ['ɻ'], s: ['s'], sh: ['ʂ'], t: ['tʰ'], x: ['ɕ'], z: ['ʦ'], zh: ['\uAB67'],
};
const SYLLABIC_CONSONANT_MAPPINGS = {
    hm: ['h', 'm0'], hng: ['h', 'ŋ0'], m: ['m0'], n: ['n0'], ng: ['ŋ0'],
};
const INTERJECTION_MAPPINGS = {
    io: ['j', 'ɔ0'], ê: ['ɛ0'], er: ['ɚ0'], o: ['ɔ0'],
};
const FINAL_MAPPING = {
    a: ['a0'], ai: ['ai̯0'], an: ['a0', 'n'], ang: ['a0', 'ŋ'], ao: ['au̯0'],
    e: ['ɤ0'], ei: ['ei̯0'], en: ['ə0', 'n'], eng: ['ə0', 'ŋ'],
    i: ['i0'], ia: ['j', 'a0'], ian: ['j', 'ɛ0', 'n'], iang: ['j', 'a0', 'ŋ'],
    iao: ['j', 'au̯0'], ie: ['j', 'e0'], in: ['i0', 'n'], iou: ['j', 'ou̯0'],
    ing: ['i0', 'ŋ'], iong: ['j', 'ʊ0', 'ŋ'], ong: ['ʊ0', 'ŋ'], ou: ['ou̯0'],
    u: ['u0'], uei: ['w', 'ei̯0'], ua: ['w', 'a0'], uai: ['w', 'ai̯0'],
    uan: ['w', 'a0', 'n'], uen: ['w', 'ə0', 'n'], uang: ['w', 'a0', 'ŋ'],
    ueng: ['w', 'ə0', 'ŋ'], uo: ['w', 'o0'], o: ['w', 'o0'],
    ü: ['y0'], üe: ['ɥ', 'e0'], üan: ['ɥ', 'ɛ0', 'n'], ün: ['y0', 'n'],
};
const FINAL_AFTER_ZH_CH_SH_R = { i: ['ɻ̩0'] };
const FINAL_AFTER_Z_C_S = { i: ['ɹ̩0'] };
const TONE_MAPPING = { 1: '˥', 2: '˧˥', 3: '˧˩˧', 4: '˥˩', 5: '' };

// pypinyin style/_constants.py
const PY_INITIALS = ['b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x',
    'zh', 'ch', 'sh', 'r', 'z', 'c', 's'];
const PY_INITIALS_NOT_STRICT = [...PY_INITIALS, 'y', 'w'];
const PY_FINALS = new Set(['i', 'u', 'ü', 'a', 'ia', 'ua', 'o', 'uo', 'e', 'ie', 'üe', 'ai', 'uai',
    'ei', 'uei', 'ao', 'iao', 'ou', 'iou', 'an', 'ian', 'uan', 'üan', 'en', 'in', 'uen', 'ün',
    'ang', 'iang', 'uang', 'eng', 'ing', 'ueng', 'ong', 'iong', 'er', 'ê']);

function pyGetInitials(pinyin, strict) {
    for (const i of strict ? PY_INITIALS : PY_INITIALS_NOT_STRICT) {
        if (pinyin.startsWith(i)) return i;
    }
    return '';
}

// pypinyin standard.convert_finals (toneless input)
function pyConvertFinals(pinyin) {
    // convert_zero_consonant
    const raw = pinyin;
    if (raw.startsWith('y')) {
        const rest = pinyin.slice(1);
        const first = rest[0];
        if (first === 'u') pinyin = 'ü' + pinyin.slice(2);
        else if (first === 'i') pinyin = rest;
        else pinyin = 'i' + rest;
    }
    if (raw.startsWith('w')) {
        const rest = pinyin.slice(1);
        const first = rest[0];
        if (first === 'u') pinyin = rest;
        else pinyin = 'u' + pinyin.slice(1);
    }
    if (!PY_FINALS.has(pinyin)) pinyin = raw;
    // convert_uv, convert_iou, convert_uei, convert_uen
    pinyin = pinyin.replace(/^([jqx])u(.*)$/, '$1ü$2');
    pinyin = pinyin.replace(/^([a-z]+)iu$/, '$1iou');
    pinyin = pinyin.replace(/([a-z]+)ui$/, '$1uei');
    pinyin = pinyin.replace(/([a-z]+)un$/, '$1uen');
    return pinyin;
}

// pypinyin get_finals(pinyin, strict=True)
function pyGetFinalsStrict(pinyin) {
    pinyin = pyConvertFinals(pinyin);
    let initials = pyGetInitials(pinyin, true);
    let finals = pinyin.slice(initials.length);
    if (!PY_FINALS.has(finals)) {
        initials = pyGetInitials(pinyin, false);
        finals = pinyin.slice(initials.length);
        return PY_FINALS.has(finals) ? finals : '';
    }
    return finals;
}

function applyTone(variant, tone) {
    const t = TONE_MAPPING[tone];
    return variant.map(p => p.replace('0', t));
}

// ZHG2P.retone
function retone(p) {
    p = p.replaceAll('˧˩˧', '↓');
    p = p.replaceAll('˧˥', '↗');
    p = p.replaceAll('˥˩', '↘');
    p = p.replaceAll('˥', '→');
    p = p.replaceAll('\u027B\u0329', 'ɨ').replaceAll('\u0279\u0329', 'ɨ');
    return p;
}

// Phonemes for one TONE3 syllable ("zhong1", "lv3", "lü3", "ma5"), before retone.
// Returns null when the syllable cannot be read (misaki would raise).
export function pinyinToIpa(tone3) {
    const m = /^([a-zêüv]+)([0-5])?$/.exec(tone3);
    if (!m) return null;
    const tone = m[2] && m[2] !== '0' ? Number(m[2]) : 5;
    const normal = m[1].replaceAll('ü', 'v'); // to_normal(v_to_u=False)
    if (INTERJECTION_MAPPINGS[normal]) return applyTone(INTERJECTION_MAPPINGS[normal], tone);
    if (SYLLABIC_CONSONANT_MAPPINGS[normal]) return applyTone(SYLLABIC_CONSONANT_MAPPINGS[normal], tone);
    const initial = pyGetInitials(normal, true) || null;
    const final = pyGetFinalsStrict(normal.replaceAll('v', 'ü'));
    if (!final || !FINAL_MAPPING[final]) return null;
    let finalPhonemes;
    if (['zh', 'ch', 'sh', 'r'].includes(initial) && FINAL_AFTER_ZH_CH_SH_R[final]) finalPhonemes = FINAL_AFTER_ZH_CH_SH_R[final];
    else if (['z', 'c', 's'].includes(initial) && FINAL_AFTER_Z_C_S[final]) finalPhonemes = FINAL_AFTER_Z_C_S[final];
    else finalPhonemes = FINAL_MAPPING[final];
    return [...(initial ? INITIAL_MAPPING[initial] : []), ...applyTone(finalPhonemes, tone)];
}

// ZHG2P.py2ipa, plus the U+032F removal legacy_call does on the whole result
export function syllableToPhonemes(tone3) {
    const phonemes = pinyinToIpa(tone3);
    if (!phonemes) return '';
    return phonemes.map(retone).join('').replaceAll('\u032F', '');
}

// ---------------------------------------------------------------------------
// jieba 0.42.1: Tokenizer.cut(sentence, cut_all=False, HMM=True)

const MIN_FLOAT = -3.14e100;
const PREV_STATUS = { B: 'ES', M: 'MB', S: 'SE', E: 'BM' };
const RE_JIEBA_HAN = /([\u4E00-\u9FD5a-zA-Z0-9+#&._%-]+)/;
const RE_JIEBA_SKIP = /(\r\n|\s)/;
const RE_FINALSEG_HAN = /([\u4E00-\u9FD5]+)/;
const RE_FINALSEG_SKIP = /([a-zA-Z0-9]+(?:\.\d+)?%?)/;

class Jieba {
    constructor(dictText, hmm) {
        this.freq = new Map();
        this.total = 0;
        this.maxLen = 1;
        let start = 0;
        const firstEnd = dictText.indexOf('\n');
        const header = /total=(\d+)/.exec(dictText.slice(0, firstEnd));
        if (header) {
            this.total = Number(header[1]);
            start = firstEnd + 1;
        }
        let sum = 0;
        while (start < dictText.length) {
            let end = dictText.indexOf('\n', start);
            if (end < 0) end = dictText.length;
            const space = dictText.indexOf(' ', start);
            if (space > start && space < end) {
                const word = dictText.slice(start, space);
                const f = Number(dictText.slice(space + 1, end));
                this.freq.set(word, f);
                sum += f;
                if (word.length > this.maxLen) this.maxLen = word.length;
            }
            start = end + 1;
        }
        if (!this.total) this.total = sum;
        this.logTotal = Math.log(this.total);
        this.hmm = hmm;
    }

    // get_DAG: freq-0 prefixes only stop the scan early in jieba; checking
    // every length up to the longest word finds the same words.
    getDag(sentence) {
        const N = sentence.length;
        const dag = new Array(N);
        for (let k = 0; k < N; k++) {
            const list = [];
            const last = Math.min(N, k + this.maxLen);
            for (let i = k; i < last; i++) {
                if (this.freq.get(sentence.slice(k, i + 1))) list.push(i);
            }
            if (!list.length) list.push(k);
            dag[k] = list;
        }
        return dag;
    }

    calc(sentence, dag) {
        const N = sentence.length;
        const route = new Array(N + 1);
        route[N] = [0, 0];
        for (let idx = N - 1; idx >= 0; idx--) {
            let best = null;
            for (const x of dag[idx]) {
                const p = Math.log(this.freq.get(sentence.slice(idx, x + 1)) || 1) - this.logTotal + route[x + 1][0];
                // Python max() on (prob, x) tuples: ties go to the larger x
                if (!best || p > best[0] || (p === best[0] && x > best[1])) best = [p, x];
            }
            route[idx] = best;
        }
        return route;
    }

    viterbi(obs) {
        const { start, trans, emit } = this.hmm;
        const states = 'BMES';
        let V = {};
        let path = {};
        for (const y of states) {
            V[y] = start[y] + (emit[y][obs[0]] ?? MIN_FLOAT);
            path[y] = [y];
        }
        for (let t = 1; t < obs.length; t++) {
            const nextV = {};
            const newPath = {};
            for (const y of states) {
                const emP = emit[y][obs[t]] ?? MIN_FLOAT;
                let bestP = null;
                let bestS = null;
                for (const y0 of PREV_STATUS[y]) {
                    const p = V[y0] + (trans[y0][y] ?? MIN_FLOAT) + emP;
                    if (bestP === null || p > bestP || (p === bestP && y0 > bestS)) {
                        bestP = p;
                        bestS = y0;
                    }
                }
                nextV[y] = bestP;
                newPath[y] = [...path[bestS], y];
            }
            V = nextV;
            path = newPath;
        }
        // max((prob, state) for state in 'ES'): a tie goes to 'S'
        return path[V.E > V.S ? 'E' : 'S'];
    }

    hmmCutBlock(sentence, out) {
        const posList = this.viterbi(sentence);
        let begin = 0;
        let nexti = 0;
        for (let i = 0; i < sentence.length; i++) {
            const pos = posList[i];
            if (pos === 'B') begin = i;
            else if (pos === 'E') {
                out.push(sentence.slice(begin, i + 1));
                nexti = i + 1;
            } else if (pos === 'S') {
                out.push(sentence[i]);
                nexti = i + 1;
            }
        }
        if (nexti < sentence.length) out.push(sentence.slice(nexti));
    }

    // finalseg.cut
    hmmCut(sentence, out) {
        for (const blk of sentence.split(RE_FINALSEG_HAN)) {
            if (RE_FINALSEG_HAN.exec(blk)?.index === 0) {
                this.hmmCutBlock(blk, out);
            } else {
                for (const x of blk.split(RE_FINALSEG_SKIP)) if (x) out.push(x);
            }
        }
    }

    flushBuf(buf, out) {
        if (!buf) return;
        if (buf.length === 1) out.push(buf);
        else if (!this.freq.get(buf)) this.hmmCut(buf, out);
        else for (const ch of buf) out.push(ch);
    }

    // __cut_DAG
    cutDag(sentence, out) {
        const dag = this.getDag(sentence);
        const route = this.calc(sentence, dag);
        let x = 0;
        let buf = '';
        const N = sentence.length;
        while (x < N) {
            const y = route[x][1] + 1;
            const word = sentence.slice(x, y);
            if (y - x === 1) {
                buf += word;
            } else {
                this.flushBuf(buf, out);
                buf = '';
                out.push(word);
            }
            x = y;
        }
        this.flushBuf(buf, out);
    }

    cut(sentence) {
        const out = [];
        for (const blk of sentence.split(RE_JIEBA_HAN)) {
            if (!blk) continue;
            if (RE_JIEBA_HAN.exec(blk)?.index === 0) {
                this.cutDag(blk, out);
            } else {
                for (const x of blk.split(RE_JIEBA_SKIP)) {
                    if (RE_JIEBA_SKIP.exec(x)?.index === 0) out.push(x);
                    else for (const xx of x) out.push(xx);
                }
            }
        }
        return out;
    }
}

// ---------------------------------------------------------------------------
// Loading

let libsPromise = null;
let jiebaPromise = null;

// OpenCC's t2s: longest phrase match (TSPhrases) first, then single characters
// (TSCharacters). Only same-length pairs inside the BMP are kept, so the output
// lines up with the input character by character.
function makeToSimplified(tsCharacters, tsPhrases) {
    const chars = new Map();
    for (const entry of tsCharacters.split('|')) {
        const [from, to] = entry.split(' ');
        if (from && to && from.length === 1 && to.length === 1) chars.set(from, to);
    }
    const phrases = new Map();
    let maxLen = 0;
    for (const entry of tsPhrases.split('|')) {
        const [from, to] = entry.split(' ');
        if (from && to && from.length === to.length && from.length > 1) {
            phrases.set(from, to);
            if (from.length > maxLen) maxLen = from.length;
        }
    }
    return run => {
        let out = '';
        for (let i = 0; i < run.length;) {
            let matched = false;
            for (let len = Math.min(maxLen, run.length - i); len > 1; len--) {
                const hit = phrases.get(run.slice(i, i + len));
                if (hit) {
                    out += hit;
                    i += len;
                    matched = true;
                    break;
                }
            }
            if (!matched) {
                out += chars.get(run[i]) || run[i];
                i++;
            }
        }
        return out;
    };
}

function loadLibs() {
    if (!libsPromise) {
        libsPromise = Promise.all([
            import('../../../../libs/kokoro/zh/pinyin-pro.mjs'),
            import('../../../../libs/kokoro/zh/opencc-t2s.mjs'),
        ]).then(([pinyinPro, opencc]) => {
            pinyinPro.customPinyin(READING_FIXES);
            return {
                pinyin: pinyinPro.pinyin,
                toSimplified: makeToSimplified(opencc.tsCharacters, opencc.tsPhrases),
            };
        }).catch(err => {
            libsPromise = null;
            throw err;
        });
    }
    return libsPromise;
}

async function defaultLoadFile(relativePath) {
    const url = new URL(relativePath, DATA_BASE);
    let response;
    try {
        response = await fetch(url);
    } catch (err) {
        // Node's fetch does not read file: URLs
        if (url.protocol !== 'file:' || !globalThis.process?.versions?.node) throw err;
        const fs = await import('node:fs/promises');
        const buf = await fs.readFile(url);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    }
    if (!response.ok) throw new Error(`Could not load ${url.href}: ${response.status}`);
    return response.arrayBuffer();
}

async function gunzipText(arrayBuffer) {
    const stream = new Blob([arrayBuffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
}

function loadJieba(options) {
    if (!jiebaPromise) {
        const loadFile = options.loadFile || defaultLoadFile;
        jiebaPromise = (async () => {
            const [dictBuf, hmmBuf] = await Promise.all([loadFile(JIEBA_DICT_FILE), loadFile(JIEBA_HMM_FILE)]);
            const [dictText, hmmText] = await Promise.all([gunzipText(dictBuf), gunzipText(hmmBuf)]);
            return new Jieba(dictText, JSON.parse(hmmText));
        })().catch(err => {
            jiebaPromise = null;
            throw err;
        });
    }
    return jiebaPromise;
}

// ---------------------------------------------------------------------------
// Readings

// pinyin-pro misreadings found while checking against misaki/pypinyin; each
// reading here is the dictionary one. Keys are Simplified (lookups are).
const READING_FIXES = {
    舰长: 'jiàn zhǎng',
    船长: 'chuán zhǎng',
    文件夹: 'wén jiàn jiā',
    资料夹: 'zī liào jiā',
    伺服: 'cì fú',
    载入: 'zài rù',
    还给: 'huán gěi',
    橘子: 'jú zi',
    好好学习: 'hǎo hǎo xué xí',
    理发: 'lǐ fà',
    妳: 'nǐ',
};

// Words where pypinyin's phrase list gives 一 or 不 its changed tone (一个 yi2,
// 不是 bu2, 差不多 bu5): the frequent ones (jieba frequency 100 or more) where
// that is the only difference from pinyin-pro, without ordinals and dates
// (第一个, 一月), which pypinyin also changes but speakers do not. Read per
// jieba word, as pypinyin reads them. Format 'word:tone,tone' in text order.
const YI_BU_WORDS = new Map((
    '一不小心:yi2,bu4 一个:yi2 一个个:yi2 一个劲儿:yi2 一个劲地:yi2 一个半:yi2 一个多:yi2 一个多月:yi2 一个月:yi2 一代:yi2 一倍:yi2 '
    + '一分钟:yi4 一匹:yi4 一半:yi2 一口气:yi4 一向:yi2 一命呜呼:yi2 一声不响:yi4,bu4 一如既往:yi4 一定:yi2 一定量:yi2 一幕:yi2 一度:yi2 '
    + '一心一意:yi4,yi2 一怒之下:yi2 一成:yi4 一方面:yi4 一旦:yi2 一次性:yi2 一步步:yi2 一流:yi4 一清二楚:yi4 一点:yi4 一点一点:yi4,yi4 '
    + '一点儿:yi4 一点多:yi4 一点点:yi4 一生一世:yi4,yi2 一百:yi4 一百万:yi4 一百两:yi4 一百个:yi4 一百多年:yi4 一百年:yi4 一直:yi4 '
    + '一致:yi2 一致性:yi2 一般:yi4 一般来说:yi4 一般说来:yi4 一贯:yi2 一起:yi4 一隅:yi4 一面:yi2 下一代:yi2 不会:bu2 不住:bu2 不到:bu2 '
    + '不对:bu2 不悦:bu2 不是:bu2 不要:bu2 不要紧:bu2 不要脸:bu2 不见:bu2 乱成一团:yi4 付之一炬:yi2 保不住:bu2 另一方面:yi4 可不是:bu2 '
    + '告一段落:yi2 多一点:yi4 嫣然一笑:yi2 对不住:bu2 差一点:yi4 差不多:bu5 得不到:bu2 忍不住:bu2 想不到:bu2 日复一日:yi2 是不是:bu2 '
    + '更进一步:yi2 止不住:bu2 焕然一新:yi4 看不到:bu2 禁不住:bu2 莫不是:bu2 要不是:bu2 进一步:yi2 靠不住:bu2 '
    ).trim().split(' ').map(entry => {
        const [word, tones] = entry.split(':');
        return [word, tones.split(',')];
    }));

// The word itself, or the longest listed word it starts with (一百三十八 reads
// 一百 as pypinyin's forward matching inside a word does).
function yiBuTones(word) {
    const whole = YI_BU_WORDS.get(word);
    if (whole) return whole;
    for (let len = Math.min(word.length - 1, 4); len > 1; len--) {
        const tones = YI_BU_WORDS.get(word.slice(0, len));
        if (tones) return tones;
    }
    return null;
}

const PINYIN_OPTIONS = { toneType: 'num', type: 'array', toneSandhi: false };

// pinyin-pro writes the neutral tone as 0, pypinyin (neutral_tone_with_five) as 5
function toTone3(p) {
    const syl = p.toLowerCase();
    return /[0-5]$/.test(syl) ? syl.replace(/0$/, '5') : `${syl}5`;
}

// Traditional characters with one reading whose Simplified form has two
// (髮 fa4 and 發 fa1 are both 发): outside a word that makes them neutral they
// keep their own reading.
const TRADITIONAL_OWN_READING = { 髮: 'fa4', 隻: 'zhi1', 幹: 'gan4', 鬥: 'dou4', 係: 'xi4', 捨: 'she3' };

// TONE3 syllables for each character of a run of Han characters, null where
// pinyin-pro has no reading. 一 and 不 keep their own tones (toneSandhi off),
// as pypinyin gives them outside its phrase list. Traditional characters are
// read through their Simplified forms, so word readings (銀行 yin2 hang2) apply
// to both scripts.
function readRun(lib, run) {
    const lookup = lib.toSimplified(run);
    let list = lib.pinyin(lookup, PINYIN_OPTIONS);
    if (list.length !== run.length) list = Array.from(lookup, ch => lib.pinyin(ch, PINYIN_OPTIONS)[0]);
    return list.map((p, i) => {
        if (!p || p === lookup[i]) return null;
        const syl = toTone3(p);
        const own = TRADITIONAL_OWN_READING[run[i]];
        return own && !syl.endsWith('5') ? own : syl;
    });
}

// ---------------------------------------------------------------------------
// misaki ZHG2P.legacy_call

function legacyCall(text, lib, jieba) {
    let isZh = /[\u4E00-\u9FFF]/.test(text[0]);
    let result = '';
    for (const segment of text.match(/[\u4E00-\u9FFF]+|[^\u4E00-\u9FFF]+/g) || []) {
        if (isZh) {
            const readings = readRun(lib, segment);
            const words = jieba.cut(segment);
            let pos = 0;
            const parts = [];
            for (const w of words) {
                const yiBu = w.length > 1 ? yiBuTones(lib.toSimplified(w)) : null;
                let k = 0;
                let ipa = '';
                for (let i = 0; i < w.length; i++) {
                    let syl = readings[pos + i];
                    if (yiBu && (w[i] === '一' || w[i] === '不')) syl = yiBu[k++] || syl;
                    if (syl) ipa += syllableToPhonemes(syl);
                }
                pos += w.length;
                parts.push(ipa);
            }
            result += parts.join(' ');
        } else {
            result += segment;
        }
        isZh = !isZh;
    }
    return result.replaceAll('\u032F', '');
}

/**
 * Phonemes for Mandarin text, as Kokoro v1.0 expects them (misaki ZHG2P, version None).
 * @param {string} text
 * @param {{ loadFile?: (relativePath: string) => Promise<ArrayBuffer> }} [options]
 * @returns {Promise<string>}
 */
export async function phonemizeChinese(text, options = {}) {
    if (typeof text !== 'string' || !text.trim()) return '';
    const [lib, jieba] = await Promise.all([loadLibs(), loadJieba(options)]);
    let t = an2cnTransform(text);
    t = mapPunctuation(t);
    if (!t) return '';
    return legacyCall(t, lib, jieba);
}

/** Loads the dictionaries ahead of the first call. */
export async function preloadChinese(options = {}) {
    await Promise.all([loadLibs(), loadJieba(options)]);
}
