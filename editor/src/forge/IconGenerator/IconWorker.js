// Pixel-art icons for the Icon Generator, on their own thread (a module worker).
// The model is Solstice 62M (ThalisAI/solstice-62m-pixel-art, release d62-1211, its 20-step student, int8): text in,
// a 32x32 RGBA sprite out, the size of a cell of RPG Maker's IconSet. Its text encoder is Solstice Prism 60M, converted
// to ONNX and quantized to int8 for the editor (~/.cache/rr-icons/solstice/export_prism.py; checked against PyTorch:
// tokens within 3e-5). Both are the Forge pack `icons-solstice` (src/forge/ForgeModels.js), downloaded by the tool; a
// worker has no files, so the tool reads them and hands them over. The ONNX runtime's WebAssembly is libs/kokoro's
// (the same ONNX Runtime Web build as libs/icons/icon-runtime.js).
//
// Sampling is the model's own (generate.py `sample`): a rectified flow from noise at t = 1 to the sprite at t = 0 in
// 20 even Euler steps, x += (t1 - t0) * v, the student taking the guidance strength as its input `w` (no second,
// unconditional pass). A batch of variations runs as one batch, each from its own seeded noise.
//
// Messages in:  {type:'load', id, model: ArrayBuffer, encoder: ArrayBuffer, tokenizer: string, tokenizerConfig: string}
//               {type:'generate', id, prompt, seed, count, guidance}
// Messages out: {type:'loaded', id}  {type:'step', id, step, of}
//               {type:'icons', id, seeds: [n], pixels: [Uint8ClampedArray(32 * 32 * 4)], ms}  {type:'error', id, error}
import { GemmaTokenizer, InferenceSession, Tensor, ortEnv } from '../../../libs/icons/icon-runtime.js';

ortEnv.wasm.wasmPaths = new URL('../../../libs/kokoro/', import.meta.url).href;
const params = new URL(import.meta.url).searchParams;
ortEnv.wasm.numThreads = Number(params.get('threads')) || Math.max(1, Math.min(4, Math.floor((self.navigator.hardwareConcurrency || 2) / 2)));

const SIZE = 32, CHANNELS = 4, TOKENS = 64, WIDTH = 2304, STEPS = 20;
const TEMPLATE = 'pixel art, 32px, ';
let tokenizer = null, encoder = null, model = null;

/** A seeded stream of normal numbers (mulberry32, Box-Muller): the same seed gives the same sprite. */
function gaussian(seed) {
    let a = (seed >>> 0) || 1, spare = null;
    const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return () => {
        if (spare !== null) { const s = spare; spare = null; return s; }
        let u = 0; while (u === 0) u = next();
        const v = next(), r = Math.sqrt(-2 * Math.log(u));
        spare = r * Math.sin(2 * Math.PI * v);
        return r * Math.cos(2 * Math.PI * v);
    };
}

/** The prompt as the model was trained on it: under its template, 64 tokens, padded on the right (pad id 0). */
async function encode(prompt) {
    const ids = tokenizer.encode(TEMPLATE + prompt, { add_special_tokens: true }).slice(0, TOKENS);
    const input = new BigInt64Array(TOKENS), mask = new BigInt64Array(TOKENS), keep = new Uint8Array(TOKENS);
    ids.forEach((id, i) => { input[i] = BigInt(id); mask[i] = 1n; keep[i] = 1; });
    const out = await encoder.run({ input_ids: new Tensor('int64', input, [1, TOKENS]), attention_mask: new Tensor('int64', mask, [1, TOKENS]) });
    return { tokens: out.tokens.data, pool: out.pool.data, mask: keep };
}

/** `count` sprites of one prompt, seeds seed, seed + 1, ...: RGBA pixels, transparent where channel 3 is not over 0. */
async function generate(id, prompt, seed, count, guidance) {
    const started = performance.now();
    const c = await encode(prompt);
    const per = CHANNELS * SIZE * SIZE;
    const x = new Float32Array(count * per);
    for (let b = 0; b < count; b++) { const rand = gaussian(seed + b); for (let i = 0; i < per; i++) x[b * per + i] = rand(); }
    const tokens = new Float32Array(count * TOKENS * WIDTH), pool = new Float32Array(count * WIDTH), mask = new Uint8Array(count * TOKENS);
    for (let b = 0; b < count; b++) { tokens.set(c.tokens, b * TOKENS * WIDTH); pool.set(c.pool, b * WIDTH); mask.set(c.mask, b * TOKENS); }
    const feed = {
        tokens: new Tensor('float32', tokens, [count, TOKENS, WIDTH]), pool: new Tensor('float32', pool, [count, WIDTH]),
        mask: new Tensor('bool', mask, [count, TOKENS]), w: new Tensor('float32', new Float32Array(count).fill(guidance), [count])
    };
    for (let step = 0; step < STEPS; step++) {
        const t0 = 1 - step / STEPS, t1 = 1 - (step + 1) / STEPS;
        const out = await model.run({ ...feed, x: new Tensor('float32', x, [count, CHANNELS, SIZE, SIZE]), t: new Tensor('float32', new Float32Array(count).fill(t0), [count]) });
        const v = out.v.data, dt = t1 - t0;
        for (let i = 0; i < x.length; i++) x[i] += dt * v[i];
        self.postMessage({ type: 'step', id, step: step + 1, of: STEPS });
    }
    const pixels = [], seeds = [];
    for (let b = 0; b < count; b++) {
        const rgba = new Uint8ClampedArray(SIZE * SIZE * 4), base = b * per, plane = SIZE * SIZE;
        for (let p = 0; p < plane; p++) {
            const opaque = x[base + 3 * plane + p] > 0;
            for (let ch = 0; ch < 3; ch++) rgba[p * 4 + ch] = opaque ? Math.round((Math.max(-1, Math.min(1, x[base + ch * plane + p])) + 1) * 127.5) : 0;
            rgba[p * 4 + 3] = opaque ? 255 : 0;
        }
        pixels.push(rgba); seeds.push(seed + b);
    }
    self.postMessage({ type: 'icons', id, seeds, pixels, ms: Math.round(performance.now() - started) }, pixels.map(p => p.buffer));
}

self.onmessage = async event => {
    const m = event.data;
    try {
        if (m.type === 'load') {
            tokenizer = new GemmaTokenizer(JSON.parse(m.tokenizer), JSON.parse(m.tokenizerConfig));
            const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
            [encoder, model] = await Promise.all([InferenceSession.create(new Uint8Array(m.encoder), options), InferenceSession.create(new Uint8Array(m.model), options)]);
            self.postMessage({ type: 'loaded', id: m.id });
        } else if (m.type === 'generate') {
            if (!model) throw new Error('The icon model is not loaded');
            await generate(m.id, String(m.prompt || ''), Math.floor(Number(m.seed) || 0), Math.max(1, Math.min(16, Math.floor(Number(m.count) || 1))), Number(m.guidance) || 4);
        }
    } catch (error) {
        self.postMessage({ type: 'error', id: m.id, error: String(error && error.message || error) });
    }
};
