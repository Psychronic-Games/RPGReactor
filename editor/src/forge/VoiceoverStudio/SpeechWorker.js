// Text to speech for the Voiceover Studio, on its own thread (a module worker).
// The Kokoro model (onnx-community/Kokoro-82M-v1.0-ONNX, full precision, 326 MB) and its 54 voices are the Forge's
// speech pack (src/forge/ForgeModels.js): shipped in libs/kokoro/model, or downloaded by the studio on first use. The ONNX runtime's WebAssembly is in libs/kokoro too. A worker has
// no Node, so the browser build never mistakes NW.js for Node.
//
// Kokoro speaks phonemes. kokoro-js turns English into them itself (its phonemizer is exported from the vendored build
// for this, build-scripts/vendor-onnx.cjs); the other languages Kokoro v1.0 was trained on are
// turned into them here, the way its trainer (misaki) does: Spanish, French, Hindi, Italian and Brazilian Portuguese
// through eSpeak NG (g2p/espeak.js), Japanese (g2p/ja.js) and Mandarin (g2p/zh.js). The language read is the line's,
// not the speaker's: a voice is only how it sounds, so an English speaker reads Japanese with an English accent.
// Languages go by Kokoro's letters (a American English, b British, e f h i p j z), a voice's first letter its own.
//
// Messages in:  {type:'load', id}  {type:'speak', id, text | parts: [text], voice, speed, language}
// Messages out: {type:'progress', file, loaded, total}  {type:'loaded', id}  {type:'sentence', done}
//               {type:'spoken', id, rate, data (Float32Array), bounds: [sample where each part starts..., end]}
//               {type:'error', id, error}
import { KokoroTTS, TextSplitterStream, env, phonemize as phonemizeEnglish, transformersEnv } from '../../../libs/kokoro/kokoro.web.js';

const LIBS = new URL('../../../libs/kokoro/', import.meta.url).href;
const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const REMOTE = `https://huggingface.co/${MODEL}/resolve/main/`;
env.wasmPaths = LIBS;
// The model runs on several threads: half the computer's, at most 4. The ONNX runtime takes one thread when the page
// is not cross-origin isolated; NW.js has SharedArrayBuffer without that, and asked outright it uses them. Measured on
// 36.9 s of speech (32-thread desktop): 1 thread 44.8 s, 4 threads 26.6 s, 8 threads 24.5 s. ?threads=N on the
// worker's URL sets it; ?device=webgpu&dtype=fp32 runs on the graphics card (the studio asks for it when WebGPU has a
// real adapter: 37.1 s of speech in 2.6 s on an RTX 5070; the fp16 model gave NaN there).
const params = new URL(import.meta.url).searchParams;
const threads = Number(params.get('threads')) || Math.max(1, Math.min(4, Math.floor((self.navigator.hardwareConcurrency || 2) / 2)));
transformersEnv.backends.onnx.wasm.numThreads = threads;
// One model for both: the full-precision one (326 MB) is what the graphics card needs, and on the processor it was
// faster than the 8-bit one too (36.9 s of speech on three workers: 11.0 s against 13.7 s), at more memory per worker.
const DEVICE = params.get('device') || 'wasm', DTYPE = params.get('dtype') || 'fp32';

// The model's and the voices' files (kokoro-js asks Hugging Face for them): from the editor's own copy when the package
// ships the speech pack (libs/kokoro/model), else from the copy downloaded into the user's models folder (the studio
// reads it: a worker has no files), else from our server and then Hugging Face, at the pinned revision.
const remoteFetch = self.fetch.bind(self);
const asked = new Map();
let nextAsk = 1, manifest = null;
function askStudio(file) {
    return new Promise(resolve => {
        const id = nextAsk++;
        asked.set(id, resolve);
        self.postMessage({ type: 'file', ask: id, path: file });
        setTimeout(() => { if (asked.delete(id)) resolve(null); }, 30000);
    });
}
async function modelFiles() {
    return manifest || (manifest = await (await remoteFetch(LIBS + 'model-files.json')).json());
}
async function mirrorList() {
    const { repo, revision } = await modelFiles();
    return [`https://rpgreactor.org/downloads/models/kokoro-82m-v1.0/${revision}/`, `https://huggingface.co/${repo}/resolve/${revision}/`];
}
self.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (!url.startsWith(REMOTE)) return remoteFetch(input, init);
    const file = url.slice(REMOTE.length).split('?')[0];
    // Transformers.js 4 asks for one byte of each file first, for its size: the manifest has it, and the model stays put.
    if (new Headers(init && init.headers).get('Range') === 'bytes=0-0') {
        const known = (await modelFiles()).files.find(f => f.path === file);
        return known ? new Response(new Uint8Array(1), { status: 206, headers: { 'Content-Range': `bytes 0-0/${known.size}` } }) : new Response(null, { status: 404 });
    }
    if (params.get('shipped') !== '0') { // ?shipped=0 (tests): as a package without the speech pack
        try {
            const local = await remoteFetch(LIBS + 'model/' + file, init);
            if (local.ok) return local;
        } catch (_) { /* not shipped with this package */ }
    }
    const downloaded = await askStudio(file);
    if (downloaded) return new Response(downloaded, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(downloaded.byteLength) } });
    let last = null;
    for (const base of await mirrorList()) {
        try {
            const response = await remoteFetch(base + file, init);
            if (response.ok) return response;
            last = response;
        } catch (error) { last = error; }
    }
    if (last instanceof Response) return last;
    throw last || new Error(`${file} could not be fetched`);
};
transformersEnv.fetch = self.fetch; // Transformers.js 4 kept the browser's own when it was imported

let loading = null;
function load() {
    if (!loading) {
        loading = KokoroTTS.from_pretrained(MODEL, {
            dtype: DTYPE, device: DEVICE,
            progress_callback: info => {
                if (info && info.status === 'progress') self.postMessage({ type: 'progress', file: info.file, loaded: info.loaded || 0, total: info.total || 0 });
            }
        }).catch(error => { loading = null; throw error; });
    }
    return loading;
}

// Text to phonemes for the languages kokoro-js does not read itself, loaded when first needed.
const PHONEMIZERS = {
    a: text => phonemizeEnglish(text, 'a'),
    b: text => phonemizeEnglish(text, 'b'),
    j: async text => (await import('./g2p/ja.js')).phonemizeJapanese(text),
    z: async text => (await import('./g2p/zh.js')).phonemizeChinese(text)
};
for (const letter of ['e', 'f', 'h', 'i', 'p']) {
    PHONEMIZERS[letter] = async text => (await import('./g2p/espeak.js')).phonemizeEspeak(text, letter);
}
// Latin words in a Japanese or Mandarin line (HP, iPhone): misaki for v1.0 passes them through as letters, which Kokoro
// mostly drops; read here as English instead, in the same voice.
const LATIN_WORDS = /[A-Za-z][A-Za-z0-9'’.-]*(?:\s+[A-Za-z][A-Za-z0-9'’.-]*)*/g;
for (const letter of ['j', 'z']) {
    const own = PHONEMIZERS[letter];
    PHONEMIZERS[letter] = async text => {
        text = String(text).normalize('NFKC');
        const parts = [];
        let at = 0;
        for (const match of text.matchAll(LATIN_WORDS)) {
            if (match.index > at) parts.push(await own(text.slice(at, match.index)));
            parts.push(await phonemizeEnglish(match[0], 'a'));
            at = match.index + match[0].length;
        }
        if (at < text.length) parts.push(await own(text.slice(at)));
        return parts.map(part => part.trim()).filter(Boolean).join(' ');
    };
}

// Kokoro reads at most 510 phonemes at once: a sentence, or if one runs longer, its clauses.
const MAX_PHONEMES = 500;

/** Sentences of any script: ends at . ! ? … their full-width forms and the Devanagari stop, and at line breaks. */
function sentences(text) {
    return (String(text).match(/[^.!?…。！？।\n]+(?:[.!?…。！？।]+["'”’」』)）]*|\n|$)/g) || [])
        .map(s => s.trim()).filter(Boolean);
}

/** A sentence too long to speak at once, cut at its commas and semicolons (and, failing those, its spaces). */
function clauses(sentence) {
    const parts = sentence.match(/[^,;:、，；：]+[,;:、，；：]*/g) || [sentence];
    return parts.map(s => s.trim()).filter(Boolean);
}

async function speakPhonemes(tts, phonemes, voice, speed) {
    const { input_ids } = tts.tokenizer(phonemes, { truncation: true });
    return tts.generate_from_ids(input_ids, { voice, speed });
}

/** One sentence in a language spoken through PHONEMIZERS: its audio parts (one, or one per clause if long). */
async function speakOther(tts, phonemize, sentence, voice, speed) {
    const phonemes = await phonemize(sentence);
    if (phonemes.length <= MAX_PHONEMES) return phonemes.trim() ? [await speakPhonemes(tts, phonemes, voice, speed)] : [];
    const parts = [];
    for (const clause of clauses(sentence)) {
        const ps = await phonemize(clause);
        if (ps.trim()) parts.push(await speakPhonemes(tts, ps.slice(0, MAX_PHONEMES), voice, speed));
    }
    return parts;
}

/**
 * Every sentence spoken in turn and joined. English in an English speaker's own accent goes through kokoro-js as it
 * comes (its stream() leaves its splitter open when handed text and waits for more after the last sentence: the text
 * is split here with the splitter closed); every other pairing through the phonemes made here.
 */
async function speak(tts, texts, voice, speed, language) {
    const own = (language === 'a' || language === 'b') && voice.charAt(0) === language;
    const phonemize = own ? null : PHONEMIZERS[language];
    if (!own && !phonemize) throw new Error(`No language "${language}"`);
    const chunks = [], bounds = [];
    let rate = 24000, done = 0, at = 0;
    for (const text of texts) {
        bounds.push(at);
        let pieces;
        if (phonemize) {
            pieces = sentences(text);
        } else {
            const splitter = new TextSplitterStream();
            splitter.push(text);
            splitter.close();
            pieces = [...splitter];
        }
        for (const sentence of pieces) {
            const audios = phonemize ? await speakOther(tts, phonemize, sentence, voice, speed) : [await tts.generate(sentence, { voice, speed })];
            for (const audio of audios) {
                rate = audio.sampling_rate || rate;
                chunks.push(audio.audio);
                at += audio.audio.length;
            }
            self.postMessage({ type: 'sentence', done: ++done });
        }
    }
    bounds.push(at);
    const out = new Float32Array(at);
    let to = 0;
    for (const chunk of chunks) { out.set(chunk, to); to += chunk.length; }
    return { rate, data: out, bounds };
}

self.onmessage = async event => {
    const message = event.data || {};
    if (message.type === 'file') { const resolve = asked.get(message.ask); if (resolve) { asked.delete(message.ask); resolve(message.data || null); } return; }
    try {
        if (message.type === 'load') {
            await load();
            self.postMessage({ type: 'loaded', id: message.id });
        } else if (message.type === 'speak') {
            const tts = await load();
            const voice = String(message.voice || 'af_heart');
            const texts = Array.isArray(message.parts) ? message.parts.map(String) : [String(message.text || '')];
            const { rate, data, bounds } = await speak(tts, texts, voice, Number(message.speed) || 1, String(message.language || voice.charAt(0)));
            self.postMessage({ type: 'spoken', id: message.id, rate, data, bounds }, [data.buffer]);
        }
    } catch (error) {
        self.postMessage({ type: 'error', id: message.id, error: String((error && error.message) || error) });
    }
};
