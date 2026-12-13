// Spanish, French, Hindi, Italian and Brazilian Portuguese text to the phonemes Kokoro v1.0 was trained on:
// eSpeak NG's IPA, written the way misaki's EspeakG2P (hexgrad/misaki, espeak.py, the version Kokoro v1.0 uses)
// writes it. eSpeak NG comes with the editor (libs/kokoro/espeak, cut down to these five languages).
//
// misaki hands the text to the Python phonemizer (punctuation kept, stress marks on, multi-letter phonemes tied
// with ^), then joins tied pairs into Kokoro's single letters (t^ʃ to ʧ, e^ɪ to A) and drops what is left of the
// ties and hyphens. The build here gives each phoneme separated by _, so the pairs are joined phoneme by phoneme.

/** Kokoro's language letter (the first letter of a voice) to eSpeak NG's voice. */
export const ESPEAK_LANGUAGES = Object.freeze({ e: 'es', f: 'fr', h: 'hi', i: 'it', p: 'pt-br' });

// The Python phonemizer's punctuation marks, kept as they are and as they were spaced.
const MARKS = ';:,.!?¡¿—…"«»“”(){}[]';
const MARK_RUN = new RegExp(`[${MARKS.replace(/[\]\[\\^-]/g, '\\$&')}]+`, 'g');

// misaki's EspeakG2P e2m for Kokoro v1.0 (version None): tied pairs to Kokoro's single letters.
const E2M = [['aɪ', 'I'], ['aʊ', 'W'], ['dz', 'ʣ'], ['dʒ', 'ʤ'], ['eɪ', 'A'], ['oʊ', 'O'], ['əʊ', 'Q'], ['ss', 'S'], ['ts', 'ʦ'], ['tʃ', 'ʧ'], ['ɔɪ', 'Y']];

let engine = null;

async function loadEngine(options) {
    if (!engine) {
        const url = options.moduleUrl || new URL('../../../../libs/kokoro/espeak/espeak-ng.mjs', import.meta.url).href;
        engine = import(url).then(async ({ default: create }) => new (await create()).eSpeakNGWorker())
            .catch(error => { engine = null; throw error; });
    }
    return engine;
}

/** One phoneme as eSpeak wrote it (stress marks and ː included), its tied pair made one letter. */
function joinPair(phoneme) {
    let out = phoneme;
    for (const [pair, letter] of E2M) if (out.includes(pair)) out = out.split(pair).join(letter);
    return out;
}

/** eSpeak's output for a run of words: clauses on lines, words spaced, phonemes joined by _. */
function fromEspeak(ipa) {
    return ipa.split('\n').map(line => line.trim()).filter(Boolean).join(' ')
        .replace(/\([a-z]{2,3}(?:-[a-z]+)?\)/gi, '') // language-switch flags such as (en)
        .split(/\s+/).filter(Boolean)
        .map(word => word.split('_').filter(Boolean).map(joinPair).join(''))
        .join(' ');
}

/**
 * Text to phonemes for one of Kokoro's eSpeak languages ('e', 'f', 'h', 'i', 'p').
 * options.moduleUrl: where espeak-ng.mjs is (tests under Node pass a file URL).
 */
export async function phonemizeEspeak(text, language, options = {}) {
    const voice = ESPEAK_LANGUAGES[language];
    if (!voice) throw new Error(`No eSpeak language for "${language}"`);
    const espeak = await loadEngine(options);
    if (espeak.set_voice(voice) !== 0) throw new Error(`eSpeak NG has no voice "${voice}"`);
    // As misaki does: angle quotes to curly ones, brackets to angle quotes (and back at the end).
    const source = String(text).replace(/«/g, '“').replace(/»/g, '”').replace(/\(/g, '«').replace(/\)/g, '»');
    let out = '';
    let at = 0;
    const speakRun = run => {
        const words = run.trim();
        if (!words) return run.length ? ' ' : '';
        const result = espeak.synthesize_ipa(words);
        const ps = result && result.code === 0 ? fromEspeak(result.ipa) : '';
        return (/^\s/.test(run) ? ' ' : '') + ps + (/\s$/.test(run) ? ' ' : '');
    };
    for (const match of source.matchAll(MARK_RUN)) {
        out += speakRun(source.slice(at, match.index)) + match[0];
        at = match.index + match[0].length;
    }
    out += speakRun(source.slice(at));
    return out.replace(/\s+/g, ' ').trim()
        .replace(/-/g, '')
        .replace(/«/g, '(').replace(/»/g, ')');
}
