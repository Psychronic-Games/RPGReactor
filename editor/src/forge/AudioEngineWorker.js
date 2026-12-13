// The Forge's audio engine in a browser worker: audio.cpp's WebAssembly build (libs/audiocpp/web) on the graphics card
// through WebGPU, for computers without a native engine build and for the web editor. One run per worker: the module
// is made, the model written into its memory, the command run once, the result sent back, and the worker ended (a
// WebAssembly memory cannot shrink, so a fresh worker gives the gigabytes back).
//
// The model comes in pieces from whoever started the worker, which reads it from disk (the desktop editor) or from the
// browser's own storage (the web editor): handing a 1.35 GB file over whole crashed NW.js (measured 2026-12-12).
//
// In:  {type:'run', args: [cli args], model: {size}, environment}  then  {type:'chunk', offset, data (ArrayBuffer)}
// Out: {type:'chunk', offset, length} (asks for the next piece)  {type:'status', message}  {type:'log', line}
//      {type:'done', wav (ArrayBuffer), ms}  {type:'error', message}
'use strict';
const ENGINE = new URL('../../libs/audiocpp/web/audiocpp_cli.js', self.location.href).href;
importScripts(ENGINE);

const CHUNK = 64 * 1024 * 1024;
let waiting = null;
self.onmessage = async ({ data }) => {
    if (data.type === 'chunk') { const w = waiting; waiting = null; if (w) w(data.data); return; }
    if (data.type !== 'run') return;
    const log = [];
    try {
        const adapter = navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!adapter) throw new Error('this computer offers no WebGPU graphics card');
        if (!adapter.features.has('shader-f16')) throw new Error('the graphics card lacks half precision (shader-f16)');
        self.postMessage({ type: 'status', message: 'starting' });
        const module = await createAudioCpp({
            mainScriptUrlOrBlob: ENGINE,
            locateFile: path => new URL(path, ENGINE).href,
            preRun: [m => Object.assign(m.ENV, data.environment || {})],
            print: line => { log.push(line); self.postMessage({ type: 'log', line }); },
            printErr: line => { log.push(line); self.postMessage({ type: 'log', line }); }
        });
        // The model, piece by piece, into the engine's file system.
        self.postMessage({ type: 'status', message: 'loading' });
        const stream = module.FS.open('/model.gguf', 'w');
        try {
            module.FS.truncate('/model.gguf', data.model.size);
            for (let offset = 0; offset < data.model.size; offset += CHUNK) {
                const length = Math.min(CHUNK, data.model.size - offset);
                const piece = await new Promise(resolve => { waiting = resolve; self.postMessage({ type: 'chunk', offset, length }); });
                if (!piece || piece.byteLength !== length) throw new Error('the model could not be read');
                module.FS.write(stream, new Uint8Array(piece), 0, length, offset);
            }
        } finally { module.FS.close(stream); }
        self.postMessage({ type: 'status', message: 'running' });
        const started = performance.now();
        const status = await module.callMain(data.args);
        if (status !== 0) throw new Error(`the engine stopped (${status}): ${log.slice(-3).join(' | ')}`);
        const wav = module.FS.readFile('/out.wav');
        self.postMessage({ type: 'done', wav: wav.buffer, ms: performance.now() - started }, [wav.buffer]);
    } catch (error) {
        self.postMessage({ type: 'error', message: String((error && (error.message || error)) || error), log: log.slice(-8) });
    }
};
