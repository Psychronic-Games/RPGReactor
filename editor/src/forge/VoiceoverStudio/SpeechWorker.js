// Text to speech for the Voiceover Studio, on its own thread (a module worker).
// The Kokoro model (onnx-community/Kokoro-82M-v1.0-ONNX, q8, about 90 MB) is fetched once from Hugging Face and kept
// in the editor's browser cache; the ONNX runtime's WebAssembly comes with the editor (libs/kokoro). A worker has no
// Node, so the browser build never mistakes NW.js for Node.
//
// Messages in:  {type:'load', id}  {type:'speak', id, text, voice, speed}
// Messages out: {type:'progress', file, loaded, total}  {type:'loaded', id, voices}
//               {type:'spoken', id, rate, data (Float32Array)}  {type:'error', id, error}
import { KokoroTTS, TextSplitterStream, env } from '../../../libs/kokoro/kokoro.web.js';

env.wasmPaths = new URL('../../../libs/kokoro/', import.meta.url).href;
const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let loading = null;

function load() {
    if (!loading) {
        loading = KokoroTTS.from_pretrained(MODEL, {
            dtype: 'q8', device: 'wasm',
            progress_callback: info => {
                if (info && info.status === 'progress') self.postMessage({ type: 'progress', file: info.file, loaded: info.loaded || 0, total: info.total || 0 });
            }
        }).catch(error => { loading = null; throw error; });
    }
    return loading;
}

/**
 * Every sentence spoken in turn and joined: one call stops at 510 sound units. (The library's own stream() leaves its
 * splitter open when handed text, and waits for more after the last sentence: the splitter is closed here.)
 */
async function speak(tts, text, voice, speed) {
    const splitter = new TextSplitterStream();
    splitter.push(text);
    splitter.close();
    const parts = [];
    let rate = 24000;
    for (const sentence of splitter) {
        const audio = await tts.generate(sentence, { voice, speed });
        rate = audio.sampling_rate || rate;
        parts.push(audio.audio);
        self.postMessage({ type: 'sentence', done: parts.length });
    }
    const length = parts.reduce((sum, part) => sum + part.length, 0), out = new Float32Array(length);
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return { rate, data: out };
}

self.onmessage = async event => {
    const message = event.data || {};
    try {
        if (message.type === 'load') {
            const tts = await load();
            self.postMessage({ type: 'loaded', id: message.id, voices: tts.voices });
        } else if (message.type === 'speak') {
            const tts = await load();
            const { rate, data } = await speak(tts, String(message.text || ''), message.voice || 'af_heart', Number(message.speed) || 1);
            self.postMessage({ type: 'spoken', id: message.id, rate, data }, [data.buffer]);
        }
    } catch (error) {
        self.postMessage({ type: 'error', id: message.id, error: String((error && error.message) || error) });
    }
};
