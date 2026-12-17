/*
 * The Forge's audio engine: audio.cpp (github.com/0xShug0/audio.cpp, built with the music and voice families the Forge
 * uses), in one of two forms:
 *  - native: a build for this platform run as a hidden local server, so a model stays loaded between requests. A
 *    Forge model pack ('audio-engine', downloaded on first use); Linux so far.
 *  - web: the WebAssembly build in libs/audiocpp/web, run in a worker on the graphics card through WebGPU
 *    (AudioEngineWorker.js), on every platform and in the web editor; about eight times slower on the same card.
 * The native one is used where it is installed, the web one otherwise. The models are packs too (music-sa3,
 * music-ace, voice-omni); ACE-Step's 6 GB file is beyond the web build, so it needs the native engine.
 *
 * The server listens on a Unix socket in the user's cache (mode 600) on Linux and macOS, or on 127.0.0.1 at a free port
 * on Windows; it runs on the graphics card through Vulkan when one is there, else on the processor. When the card has too
 * little free memory for a model, the part that does not fit is kept in system memory and the card still does the work
 * (slower, far faster than the processor); the processor is the fallback only when the card fails outright. It is started when
 * a tool first asks, with every installed model registered (each loaded on its first request, one in memory at a
 * time), and stopped when the tool closes.
 *
 * Measured on the desktop (RTX 5070, Vulkan): Stable Audio 3 Small, 30 s of music in 0.7 s from the command line,
 * 20 s in 0.24 s from a warm server; ACE-Step 1.5 Turbo, 45 s in about 10 s.
 */
(function(root) {
    'use strict';
    const req = name => require(name);
    const Engine = {};

    /** The models the engine can run, by the request's model id: its pack, the family audio.cpp knows it by, its task. */
    Engine.MODELS = {
        sa3: { pack: 'music-sa3', family: 'stable_audio', task: 'gen', web: true },
        sa3m: { pack: 'music-sa3m', family: 'stable_audio', task: 'gen', web: false },
        ace: { pack: 'music-ace', family: 'ace_step', task: 'gen', web: false },
        // A folder of files (main model, sound decoder, settings), given to the engine as the folder.
        yue2: { pack: 'music-yue2', family: 'yue2', task: 'gen', web: false, folder: true },
        // YuE2 with its instrumental add-on (a LoRA on its planning stage, in the same pack): the Instrumental box.
        yue2i: { pack: 'music-yue2', family: 'yue2', task: 'gen', web: false, folder: true,
            sessionOptions: { 'yue2.ar_lora': 'lora/ar_lora_inst_v3abc.bf16.safetensors', 'yue2.ar_lora_scale': '1.0' } },
        omni: { pack: 'voice-omni', family: 'omnivoice', task: 'tts', web: true },
        // The voice changer: `audio` (the line) and `voice_ref` (a few seconds of the voice to become), both WAV paths.
        mio: { pack: 'voice-mio', family: 'miocodec', task: 'vc', web: false },
        // The voice changer's accent mode: `text` spoken in the voice of `voice_ref`, `audio` (the recording) guiding
        // its feeling, `options.language`. Small arenas for the emotion-from-text stage, which is not used.
        itts: { pack: 'voice-itts', family: 'index_tts2', task: 'tts', web: false, sessionOptions: { 'index_tts2.mem_saver': 'true',
            'index_tts2.emotion_text_prefill_graph_arena_mb': '64', 'index_tts2.emotion_text_decode_graph_arena_mb': '64' } },
        // Speech to text for the accent mode: `audio` in, `text` out.
        asr: { pack: 'asr-cohere', family: 'cohere_asr2', task: 'asr', web: false },
        // Added 2026-12-12 from audio.cpp main (b3195ac): all made music on the RTX 5070, measured.
        mrt2: { pack: 'music-mrt2', family: 'magenta_realtime_2', task: 'gen', web: false },
        mrt3: { pack: 'music-mrt3', family: 'magenta_realtime_3', task: 'gen', web: false },
        acem: { pack: 'music-acem', family: 'ace_music', task: 'gen', web: false },
        hm: { pack: 'music-hm', family: 'heartmula', task: 'gen', web: false },
        mm3: { pack: 'music-mm3', family: 'minimax_music3', task: 'gen', web: false, folder: true }
    };

    let current = null; // { child, ready (Promise), models: string, address, close() }

    /** Whether this computer has a native engine build (and Node, which the web editor has not). */
    Engine.nativeAvailable = function() {
        if (typeof require !== 'function' || !root.RRForgeModels) return false;
        try { return RRForgeModels.available(RRForgeModels.pack('audio-engine')); } catch (_) { return false; }
    };
    /** Whether a model can run here: natively, or (for the models the web build holds) in the browser engine. */
    Engine.supported = function(modelId = 'sa3') {
        if (Engine.nativeAvailable()) return true;
        return !!(Engine.MODELS[modelId] && Engine.MODELS[modelId].web && typeof navigator !== 'undefined' && navigator.gpu);
    };
    /**
     * Which form runs a model here: 'native' (installed, or available to download), else 'web'. Set
     * Engine.forceWeb to try the web one where the native one exists (tests).
     */
    Engine.formFor = function(modelId) {
        return Engine.nativeAvailable() && !(Engine.forceWeb && Engine.MODELS[modelId].web) ? 'native' : 'web';
    };

    /**
     * Whether this platform's engine build has a model's family (its manifest's `families`; a manifest without the
     * list is taken to have them all). The accent mode's families (index_tts2, cohere_asr2) came with main.4, on Linux first (2026-12-16).
     */
    Engine.builds = function(modelId) {
        const m = Engine.MODELS[modelId]; if (!m) return false;
        try { const families = RRForgeModels.manifest(RRForgeModels.pack('audio-engine')).families; return !Array.isArray(families) || families.includes(m.family); }
        catch (_) { return false; }
    };

    /** The packs a model needs here and which of them are missing: `{ packs: [pack], missingBytes }`. */
    Engine.needs = function(modelId) {
        const packs = [RRForgeModels.pack(Engine.MODELS[modelId].pack)];
        if (Engine.formFor(modelId) === 'native') packs.unshift(RRForgeModels.pack('audio-engine'));
        const missing = packs.filter(p => !RRForgeModels.status(p).installed);
        return { packs: missing, missingBytes: missing.reduce((s, p) => s + RRForgeModels.status(p).missingBytes, 0) };
    };

    /** The engine's program name on this platform. */
    Engine.binaryName = (platform = typeof process !== 'undefined' ? process.platform : '') => platform === 'win32' ? 'audiocpp_server.exe' : 'audiocpp_server';

    /** The graphics card when the engine sees one (Metal on a Mac, Vulkan elsewhere), else the processor. */
    function pickBackend(binary) {
        try {
            const out = req('child_process').execFileSync(binary, ['--list-devices', '--json'], { timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
            const listed = JSON.parse(out), devices = Array.isArray(listed) ? listed : listed.devices || [];
            for (const gpu of ['metal', 'vulkan']) if (devices.some(d => d.backend === gpu)) return gpu;
        } catch (_) { /* an engine that cannot list its devices still runs on the processor */ }
        return 'cpu';
    }

    /** Whether a process is alive. */
    function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
    /**
     * Engines whose editor is gone (it crashed or was ended without stopping them): ended, with their files. Only
     * processes that are the engine are touched (on Linux, checked by their command line).
     */
    function sweepOrphans(base) {
        const fs = req('fs'), path = req('path');
        let names = [];
        try { names = fs.readdirSync(base); } catch (_) { return; }
        for (const name of names) {
            const m = /^engine-(\d+)\.pid$/.exec(name); if (!m) continue;
            const editor = Number(m[1]); if (editor === process.pid || alive(editor)) continue;
            try {
                const engine = Number(fs.readFileSync(path.join(base, name), 'utf8'));
                let isEngine = alive(engine);
                if (isEngine && process.platform === 'linux') { try { isEngine = fs.readFileSync(`/proc/${engine}/cmdline`, 'utf8').includes('audiocpp_server'); } catch (_) { isEngine = false; } }
                if (isEngine) process.kill(engine, 'SIGKILL');
            } catch (_) { /* gone */ }
            for (const ext of ['pid', 'json', 'log', 'sock']) fs.rmSync(path.join(base, `engine-${editor}.${ext}`), { force: true });
        }
    }

    Engine.sweepOrphans = sweepOrphans; // for tests

    function freePort() {
        return new Promise((resolve, reject) => {
            const server = req('net').createServer();
            server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
            server.on('error', reject);
        });
    }

    function request(address, method, route, body, timeout = 600000) {
        const http = req('http');
        return new Promise((resolve, reject) => {
            const options = { method, path: route, headers: { 'Content-Type': 'application/json' }, timeout };
            if (address.socket) options.socketPath = address.socket; else { options.host = '127.0.0.1'; options.port = address.port; }
            const r = http.request(options, res => {
                const chunks = [];
                res.on('data', c => chunks.push(c));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    let json = null; try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
                    if (res.statusCode >= 400) reject(new Error((json && (json.error && (json.error.message || json.error) || json.message)) || `HTTP ${res.statusCode}`));
                    else resolve(json || text);
                });
            });
            r.on('timeout', () => r.destroy(new Error('the audio engine took too long')));
            r.on('error', reject);
            if (body) r.write(JSON.stringify(body));
            r.end();
        });
    }

    /** The server, started (or restarted, when the installed models changed). Resolves to its address. */
    Engine.start = async function({ backend = null } = {}) {
        const fs = req('fs'), path = req('path'), os = req('os'), { spawn } = req('child_process');
        const binary = RRForgeModels.locate(RRForgeModels.pack('audio-engine'), Engine.binaryName());
        if (!binary) throw new Error('the audio engine is not installed');
        try { fs.accessSync(binary, fs.constants.X_OK); } catch (_) { try { fs.chmodSync(binary, 0o755); } catch (e) { /* read-only package: it shipped executable */ } }
        const models = Object.entries(Engine.MODELS).map(([id, m]) => {
            const pack = RRForgeModels.pack(m.pack); if (!RRForgeModels.available(pack) || !Engine.builds(id)) return null;
            const manifest = RRForgeModels.manifest(pack), first = manifest.files[0].path, file = RRForgeModels.locate(pack, first);
            if (!file || (m.folder && !RRForgeModels.status(pack).installed)) return null;
            // A folder model: the folder that holds its files (the first file's, less its own subfolders).
            const where = m.folder ? file.slice(0, file.length - first.length).replace(/[\\/]$/, '') : file;
            return { id, family: m.family, path: where, task: m.task, mode: 'offline', ...(m.sessionOptions ? { session_options: m.sessionOptions } : {}) };
        }).filter(Boolean);
        const key = JSON.stringify([binary, models, backend]);
        if (current && current.key === key) return current.ready;
        Engine.stop();
        // A stopped engine still holds the card until it exits: a new one started at once found no room (2026-12-12).
        if (exiting) await exiting;
        const base = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'rpg-reactor', 'audio-engine');
        fs.mkdirSync(base, { recursive: true });
        const windows = process.platform === 'win32';
        const address = windows ? { port: await freePort() } : { socket: path.join(base, `engine-${process.pid}.sock`) };
        if (address.socket) fs.rmSync(address.socket, { force: true });
        const chosen = backend || pickBackend(binary);
        const config = {
            host: address.socket ? `unix:${address.socket}` : '127.0.0.1', ...(address.port ? { port: address.port } : {}),
            backend: chosen, device: 0, threads: Math.max(2, Math.min(8, Math.floor((os.cpus().length || 4) / 2))),
            lazy_load: true, max_loaded_models: 1, max_request_body_bytes: 268435456, models
        };
        const configPath = path.join(base, `engine-${process.pid}.json`);
        fs.writeFileSync(configPath, JSON.stringify(config));
        // The engine's own progress log, read for which stage a request is at (Engine.stage); started empty each time.
        const logPath = path.join(base, `engine-${process.pid}.log`);
        try { fs.writeFileSync(logPath, ''); } catch (_) { /* best effort */ }
        // The engine unpacks each model's settings and tokenizer into the temp folder (750 MB on the desktop after a
        // day of models, 2026-12-12): in the cache, not /tmp, which is memory on Linux.
        const tmp = path.join(base, 'tmp');
        fs.mkdirSync(tmp, { recursive: true });
        // GGML_VK_ALLOW_SYSMEM_FALLBACK: on Vulkan, a model larger than the card's free memory keeps what fits on the card
        // and the rest in system memory, still worked by the card, where it failed and ran on the processor. A model that
        // fits is placed as before. MiniMax Music 3, 30 s, RTX 5070 (2026-12-12): 82 s all on the card (6.6 GB); 187 s
        // with 5.2 GB free (the rest in system memory); on the processor over 25 minutes (stopped).
        const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp, GGML_VK_ALLOW_SYSMEM_FALLBACK: '1' };
        sweepOrphans(base);
        const child = spawn(binary, ['--config', configPath, '--no-ui', '--log-file', logPath], { stdio: 'ignore', windowsHide: true, env });
        Engine.logPath = logPath;
        // Which engine this editor started, so a later editor can end it if this one closed without doing so.
        const pidPath = path.join(base, `engine-${process.pid}.pid`);
        try { fs.writeFileSync(pidPath, String(child.pid)); } catch (_) { /* best effort */ }
        const started = Date.now();
        const ready = (async () => {
            let exited = null;
            child.on('exit', code => { exited = code; if (current && current.child === child) current = null; });
            for (;;) {
                if (exited !== null) throw new Error(`the audio engine stopped (${exited})`);
                if (Date.now() - started > 30000) throw new Error('the audio engine did not start');
                if (!address.socket || fs.existsSync(address.socket)) {
                    try { const health = await request(address, 'GET', '/health', null, 3000); if (health && health.status === 'ok') break; } catch (_) { /* not yet */ }
                }
                await new Promise(r => setTimeout(r, 200));
            }
            if (address.socket) try { fs.chmodSync(address.socket, 0o600); } catch (_) { /* best effort */ }
            return { address, backend: chosen, models: models.map(m => m.id) };
        })();
        current = {
            key, child, ready,
            // Ended outright: a busy engine ignored the polite signal and ran on (holding the card and gigabytes of
            // memory) after a cancel or the editor closing (2026-12-12).
            close: () => { try { child.kill('SIGKILL'); } catch (_) { /* gone */ } fs.rmSync(pidPath, { force: true }); if (address.socket) fs.rmSync(address.socket, { force: true }); fs.rmSync(configPath, { force: true }); fs.rmSync(logPath, { force: true }); }
        };
        ready.catch(() => Engine.stop());
        return ready;
    };

    /**
     * One generation: `modelId` (Engine.MODELS) with audio.cpp's request fields (text, lyrics, duration_seconds, seed,
     * options). Resolves to the WAV as a Buffer and the backend it ran on. On the graphics card a failure is retried
     * once on the processor.
     */
    /**
     * The stage the running request has reached, from the engine's log: the last stage marker written (for YuE2,
     * 'yue2.semantic.tokens' once the song is planned, then 'yue2.nar.graph.frames', then 'yue2.vae_decode...'), or ''.
     * The engine writes nothing inside a stage, so this marks stage ends, not steps.
     */
    Engine.stage = function(since = 0) {
        try {
            // Only what was written since the request began (`since`, from Engine.logMark): the last take's final
            // stage read as this one's put a second take at 93% from its start (owner, 2026-12-12).
            const fs = req('fs'), fd = fs.openSync(Engine.logPath, 'r'), size = fs.fstatSync(fd).size;
            const from = since > size ? 0 : since, n = Math.min(size - from, 16384), buf = Buffer.alloc(Math.max(0, n));
            if (n > 0) fs.readSync(fd, buf, 0, n, size - n);
            fs.closeSync(fd);
            const marks = buf.toString('utf8').match(/\] ((?:yue2|stable_audio|ace_step|omnivoice)\.[\w.]+)/g) || [];
            return marks.length ? marks[marks.length - 1].slice(2) : '';
        } catch (_) { return ''; }
    };
    /**
     * Stops a request in progress: the engine is ended (the request fails, and the next one starts it again). Marked
     * first, so the failure is not taken for the card's and the request run again on the processor (it was: Cancel
     * moved a take to the slow path instead of stopping it).
     */
    /** Where the engine's log ends now: given to Engine.stage, only stages written after it count. */
    Engine.logMark = function() {
        try { return req('fs').statSync(Engine.logPath).size; } catch (_) { return 0; }
    };
    Engine.cancel = function() { Engine.cancelled = true; Engine.stop(); };

    // A request's answer: the WAV (most models), or the text and language (speech to text).
    const answer = (result, backend) => ({ wav: result.audio ? Buffer.from(result.audio, 'base64') : null,
        ...(typeof result.text === 'string' ? { text: result.text, language: result.language || '' } : {}), backend });

    Engine.run = async function(modelId, fields, hooks = {}) {
        if (Engine.formFor(modelId) === 'web') return Engine.runWeb(modelId, fields);
        Engine.cancelled = false;
        let started = await Engine.start();
        if (!started.models.includes(modelId)) throw new Error('that model is not installed');
        try {
            const result = await request(started.address, 'POST', '/v1/tasks/run', { model: modelId, request: fields });
            return answer(result, started.backend);
        } catch (error) {
            if (Engine.cancelled) { Engine.cancelled = false; throw new Error('cancelled'); }
            if (started.backend === 'cpu') throw error;
            console.warn('[AudioEngine] on the graphics card failed; on the processor instead:', error);
            if (hooks.onFallback) hooks.onFallback(error);
            started = await Engine.start({ backend: 'cpu' });
            const result = await request(started.address, 'POST', '/v1/tasks/run', { model: modelId, request: fields });
            // Why it was slow: most often the card's memory, taken by another program or a larger model.
            return { ...answer(result, started.backend), cardFailed: /memory|allocate/i.test(String(error.message)) ? 'memory' : 'other' };
        }
    };

    /** A request's fields as the engine's command line (the web build runs the command-line program). */
    Engine.commandLine = function(modelId, fields) {
        const m = Engine.MODELS[modelId], args = ['--task', m.task, '--family', m.family, '--model', '/model.gguf', '--backend', 'webgpu',
            '--threads', String(Math.max(1, Math.min(4, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4))), '--out', '/out.wav'];
        const flags = { text: '--text', lyrics: '--lyrics', duration_seconds: '--duration-seconds', seed: '--seed', instruct: '--instruct', language: '--language', reference_text: '--reference-text' };
        for (const [key, flag] of Object.entries(flags)) if (fields[key] !== undefined && fields[key] !== '') args.push(flag, String(fields[key]));
        for (const [key, value] of Object.entries(fields.options || {})) args.push('--request-option', `${key}=${value}`);
        return args;
    };

    /**
     * One generation in the browser engine: a worker per run, fed the model from this user's models folder in
     * pieces. Resolves like run(). (The web editor, with no files of its own, will read the model from the browser's
     * storage instead: not yet.)
     */
    Engine.runWeb = function(modelId, fields) {
        const m = Engine.MODELS[modelId];
        if (!m.web) return Promise.reject(new Error('this model needs the native engine'));
        const pack = RRForgeModels.pack(m.pack), entry = RRForgeModels.manifest(pack).files[0], file = RRForgeModels.locate(pack, entry.path);
        if (!file) return Promise.reject(new Error('that model is not installed'));
        const fs = req('fs');
        return new Promise((resolve, reject) => {
            const worker = new Worker('src/forge/AudioEngineWorker.js'), fd = fs.openSync(file, 'r');
            const finish = () => { try { fs.closeSync(fd); } catch (_) { /* closed */ } worker.terminate(); };
            worker.onmessage = ({ data }) => {
                if (data.type === 'chunk') {
                    const piece = Buffer.alloc(data.length);
                    fs.readSync(fd, piece, 0, data.length, data.offset);
                    const ab = piece.buffer.slice(piece.byteOffset, piece.byteOffset + piece.byteLength);
                    worker.postMessage({ type: 'chunk', offset: data.offset, data: ab }, [ab]);
                } else if (data.type === 'done') { finish(); resolve({ wav: Buffer.from(data.wav), backend: 'webgpu' }); }
                else if (data.type === 'error') { finish(); reject(new Error(data.message)); }
            };
            worker.onerror = e => { finish(); reject(new Error(e.message || 'the audio engine stopped')); };
            worker.postMessage({ type: 'run', args: Engine.commandLine(modelId, fields), model: { size: entry.size } });
        });
    };

    /** The last engine stopped, until it has exited (it frees the card's memory only then). */
    let exiting = null;
    Engine.stop = function() {
        if (!current) return;
        const c = current; current = null;
        if (c.child && c.child.exitCode === null) exiting = new Promise(done => { c.child.once('exit', done); setTimeout(done, 5000); }).then(() => { exiting = null; });
        c.close();
    };

    if (typeof window !== 'undefined') window.addEventListener('beforeunload', () => Engine.stop());
    root.RRAudioEngine = Engine;
    if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
