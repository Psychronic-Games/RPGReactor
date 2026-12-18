/*
 * Forge model packs: the large AI models some Forge tools run (the Voiceover Studio's speech model now; a music
 * model later). Each pack is a list of files with sizes and SHA-256 (its manifest, in libs/), found in one of two
 * places: shipped with the editor (`shipped`, inside libs/, filled by the build when the package includes the pack),
 * or downloaded once into this user's own models folder (`userDir`) when a lighter package left it out. Downloads come
 * from our own server first and the model's home (Hugging Face) second, each file checked against the manifest.
 *
 * Runs in the editor (NW.js, with Node) and in the build worker (Node). The web editor has no files of its own: its
 * tools fetch the packs from the mirrors directly.
 */
(function(root) {
    'use strict';
    const isNode = typeof process !== 'undefined' && !!(process.versions && process.versions.node);
    const req = name => (isNode && typeof require === 'function' ? require(name) : null);
    const path = req('path'), fs = req('fs'), os = req('os'), crypto = req('crypto');

    /** The editor's own folder (editor/): the first place that holds this file, looked for from wherever this runs. */
    let foundRoot = null;
    function editorRoot() {
        if (foundRoot) return foundRoot;
        const candidates = [];
        if (typeof __dirname === 'string') candidates.push(path.join(__dirname, '..', '..'), __dirname);
        if (typeof nw !== 'undefined' && nw.App) { if (nw.App.startPath) candidates.push(nw.App.startPath, path.join(nw.App.startPath, 'editor')); }
        if (typeof process !== 'undefined' && process.cwd) candidates.push(process.cwd(), path.join(process.cwd(), 'editor'));
        foundRoot = candidates.find(dir => { try { return fs.existsSync(path.join(dir, 'src', 'forge', 'ForgeModels.js')); } catch (_) { return false; } }) || candidates[0];
        return foundRoot;
    }

    const Models = {};
    Models.editorRoot = () => editorRoot();

    /** This computer's platform as the engine's builds name it: linux-x64, win32-x64, darwin-arm64. */
    Models.platform = () => (typeof process !== 'undefined' ? `${process.platform}-${process.arch}` : 'web');
    const OUR_MIRROR = 'https://rpgreactor.org/downloads/models/';
    // A file may come from another repository than the pack's (YuE2's instrumental add-on): its own repo and revision.
    const hf = (manifest, entry) => `https://huggingface.co/${entry.repo || manifest.repo}/resolve/${entry.revision || manifest.revision}/${entry.source || entry.path}`;

    /**
     * The packs. `name` is shown (translated); `usedBy` is the tool's menu key; `manifest` (with {platform} for a
     * per-computer pack) and `shipped` are inside the editor folder; `urls(manifest, entry)` lists where a file can be
     * downloaded, in order. `ship: false` keeps a pack out of the editor build's choices (it is always downloaded).
     */
    Models.PACKS = [
        {
            id: 'speech',
            ship: false, // downloaded by the Voiceover Studio when chosen, never in a package (owner, 2026-12-16: no bloat)
            name: 'Speech model',
            usedBy: 'menu.voiceoverStudio',
            manifest: 'libs/kokoro/model-files.json',
            shipped: 'libs/kokoro/model',
            urls: (manifest, entry) => [`${OUR_MIRROR}kokoro-82m-v1.0/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'audio-engine',
            name: 'Audio engine',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/engine-{platform}.json',
            shipped: 'libs/audiocpp/{platform}',
            ship: false, // one build per platform: a package for several platforms would need each one's (not yet)
            urls: (manifest, entry) => [`${OUR_MIRROR}audiocpp-engine/${manifest.version}-${manifest.commit}/${Models.platform()}/${entry.path}`]
        },
        {
            id: 'music-sa3',
            ship: false, // gigabytes: downloaded by the Music Generator when chosen, never in a package (owner)
            name: 'Stable Audio 3 Small (music)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-sa3-files.json',
            shipped: 'libs/music/sa3',
            urls: (manifest, entry) => [`${OUR_MIRROR}audio.cpp-gguf/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'music-sa3m',
            ship: false,
            name: 'Stable Audio 3 Medium (music)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-sa3m-files.json',
            shipped: 'libs/music/sa3m',
            urls: (manifest, entry) => [`${OUR_MIRROR}audio.cpp-gguf/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'music-yue2',
            ship: false,
            name: 'YuE2 3B (songs)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-yue2-files.json',
            shipped: 'libs/music/yue2',
            urls: (manifest, entry) => [`${OUR_MIRROR}Yue2-3B-GGUF/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'music-mrt2',
            ship: false,
            name: 'Magenta RealTime 2 (instrumentals)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-mrt2-files.json',
            shipped: 'libs/music/mrt2',
            urls: (manifest, entry) => [`${OUR_MIRROR}Magenta-RealTime-2-GGUF/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'music-mrt3',
            ship: false,
            name: 'Magenta RealTime 3 (instrumentals)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-mrt3-files.json',
            shipped: 'libs/music/mrt3',
            urls: (manifest, entry) => [`${OUR_MIRROR}Magenta-RealTime-3-GGUF/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'music-acem',
            ship: false,
            name: 'ACE-Music V1 Flash (songs and instrumentals)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-acem-files.json',
            shipped: 'libs/music/acem',
            urls: (manifest, entry) => [`${OUR_MIRROR}ACE-Music-V1-Flash-GGUF/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'music-hm',
            ship: false,
            name: 'HeartMuLa (songs)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-hm-files.json',
            shipped: 'libs/music/hm',
            urls: (manifest, entry) => [`${OUR_MIRROR}audio.cpp-gguf/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'music-mm3',
            ship: false,
            name: 'MiniMax Music 3 (songs)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-mm3-files.json',
            shipped: 'libs/music/mm3',
            urls: (manifest, entry) => [`${OUR_MIRROR}MiniMax-Music3-GGUF/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            id: 'voice-omni',
            ship: false, // gigabytes: downloaded by the Voiceover Studio when chosen, never in a package (owner)
            name: 'OmniVoice (voices in every language)',
            usedBy: 'menu.voiceoverStudio',
            manifest: 'libs/audiocpp/voice-omni-files.json',
            shipped: 'libs/voice/omni',
            urls: (manifest, entry) => [`${OUR_MIRROR}audio.cpp-gguf/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            // The Voiceover Studio's voice changer (owner, 2026-12-16): a recorded or opened line re-voiced as another
            // voice, its timing and feeling kept. MioCodec v2 (audio.cpp family miocodec, task vc), 285 MB, chosen from
            // five measured on the desktop (docs/VOICEOVER-STUDIO.md).
            id: 'voice-mio',
            ship: false, // downloaded by the Voiceover Studio when wanted, never in a package (owner)
            name: 'MioCodec (voice changer)',
            usedBy: 'menu.voiceoverStudio',
            manifest: 'libs/audiocpp/voice-mio-files.json',
            shipped: 'libs/voice/mio',
            urls: (manifest, entry) => [`${OUR_MIRROR}audio.cpp-gguf/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            // The voice changer's accent mode (owner, 2026-12-16): the line spoken again in the chosen voice and accent,
            // the recording guiding its feeling. IndexTTS 2.5 (audio.cpp family index_tts2), 3.5 GB; picked by ear
            // over every voice-conversion route tried (docs/VOICEOVER-STUDIO.md).
            id: 'voice-itts',
            ship: false, // downloaded by the Voiceover Studio when wanted, never in a package (owner)
            name: 'IndexTTS 2.5 (accents)',
            usedBy: 'menu.voiceoverStudio',
            manifest: 'libs/audiocpp/voice-itts-files.json',
            shipped: 'libs/voice/itts',
            urls: (manifest, entry) => [`${OUR_MIRROR}audio.cpp-gguf/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            // What the accent mode is told to say: the recording's words, um and uh included. Cohere Transcribe 2 Nano
            // (audio.cpp family cohere_asr2), 544 MB, 14 languages among them IndexTTS's five; chosen over SenseVoice
            // (which missed words in English and failed in Spanish and Arabic) and Qwen3-ASR 0.6B (twice the size).
            id: 'asr-cohere',
            ship: false,
            name: 'Cohere Transcribe 2 Nano (speech to text)',
            usedBy: 'menu.voiceoverStudio',
            manifest: 'libs/audiocpp/asr-cohere-files.json',
            shipped: 'libs/voice/cohere',
            urls: (manifest, entry) => [`${OUR_MIRROR}audio.cpp-gguf/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        },
        {
            // Real accented speakers for the voice changer (v2, 2026-12-17): 522 clean, F0-verified, pitch/age-diverse
            // speakers across 30 accents (up to 10 men and 10 women per accent) curated from CSTR VCTK (CC-BY-4.0),
            // GLOBE_V2 (CC0), VoxPopuli en_accented (CC0), and Google FLEURS (CC-BY-4.0), in voices.bin + voices.json (~42 MB).
            id: 'voice-accents',
            ship: false,
            name: 'Accent voices (real speakers)',
            usedBy: 'menu.voiceoverStudio',
            manifest: 'libs/audiocpp/voice-accents-files.json',
            shipped: 'libs/voice/accents',
            urls: (manifest, entry) => [`${OUR_MIRROR}accent-voices/${manifest.version}/${entry.path}`]
        },
        {
            id: 'icons-solstice',
            ship: false, // downloaded by the Icon Generator when wanted, never in a package (owner, 2026-12-16)
            name: 'Solstice 62M (pixel-art icons)',
            usedBy: 'menu.iconGenerator',
            manifest: 'libs/icons/icons-solstice-files.json',
            shipped: 'libs/icons/solstice',
            // Its text encoder is converted to ONNX here (`ours`): on our mirror only.
            urls: (manifest, entry) => [`${OUR_MIRROR}solstice-62m-pixel-art/${manifest.revision}/${entry.path}`].concat(entry.ours ? [] : [hf(manifest, entry)])
        },
        {
            id: 'music-ace',
            ship: false, // gigabytes: downloaded by the Music Generator when chosen, never in a package (owner)
            name: 'ACE-Step 1.5 (songs)',
            usedBy: 'menu.musicGenerator',
            manifest: 'libs/audiocpp/music-ace-files.json',
            shipped: 'libs/music/ace',
            urls: (manifest, entry) => [`${OUR_MIRROR}audio.cpp-gguf/${manifest.revision}/${entry.path}`, hf(manifest, entry)]
        }
    ];
    Models.pack = id => Models.PACKS.find(p => p.id === id) || null;

    const fill = text => text.split('{platform}').join(Models.platform());
    /** Whether this computer has a build of the pack (an engine is per platform). */
    Models.available = function(pack, root = editorRoot()) { return fs.existsSync(path.join(root, fill(pack.manifest))); };
    Models.manifest = function(pack, root = editorRoot()) {
        return JSON.parse(fs.readFileSync(path.join(root, fill(pack.manifest)), 'utf8'));
    };
    Models.shippedDir = (pack, root = editorRoot()) => path.join(root, fill(pack.shipped));
    /** The pack's size in bytes. */
    Models.bytes = function(pack, root) {
        return Models.manifest(pack, root).files.reduce((sum, f) => sum + f.size, 0);
    };

    /** This user's models folder: one for every copy and profile of the editor. */
    Models.userDir = function(pack) {
        const home = os.homedir();
        const base = process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'RPGReactor', 'models')
            : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'RPGReactor', 'models')
                : path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'rpg-reactor', 'models');
        return path.join(base, pack.id === 'audio-engine' ? `${pack.id}-${Models.platform()}` : pack.id);
    };

    const sizeIs = (file, size) => { try { return fs.statSync(file).size === size; } catch (_) { return false; } };

    /** Where a file of the pack is on this computer (shipped, else downloaded), or null. Sizes are checked here, hashes on download. */
    Models.locate = function(pack, relPath, root = editorRoot()) {
        const entry = Models.manifest(pack, root).files.find(f => f.path === relPath);
        if (!entry) return null;
        for (const dir of [Models.shippedDir(pack, root), Models.userDir(pack)]) {
            const file = path.join(dir, ...relPath.split('/'));
            if (sizeIs(file, entry.size)) return file;
        }
        return null;
    };

    /** `{ installed, missing: [entries], missingBytes, bytes }`. */
    Models.status = function(pack, root = editorRoot()) {
        const manifest = Models.manifest(pack, root);
        const missing = manifest.files.filter(f => !Models.locate(pack, f.path, root));
        return { installed: !missing.length, missing, missingBytes: missing.reduce((s, f) => s + f.size, 0), bytes: manifest.files.reduce((s, f) => s + f.size, 0) };
    };

    function get(url, target, onBytes, signal, redirects = 0) {
        const client = req(url.startsWith('http:') ? 'http' : 'https');
        return new Promise((resolve, reject) => {
            const request = client.get(url, { headers: { 'User-Agent': 'RPGReactor' } }, res => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 8) {
                    res.resume();
                    resolve(get(new URL(res.headers.location, url).href, target, onBytes, signal, redirects + 1));
                    return;
                }
                if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
                const out = fs.createWriteStream(target);
                res.on('data', chunk => onBytes(chunk.length));
                res.pipe(out);
                out.on('finish', () => out.close(resolve));
                out.on('error', reject); res.on('error', reject);
            });
            request.on('error', reject);
            if (signal) signal.addEventListener('abort', () => { request.destroy(new Error('Stopped')); });
        });
    }
    function sha256(file) {
        return new Promise((resolve, reject) => {
            const hash = crypto.createHash('sha256'), stream = fs.createReadStream(file);
            stream.on('data', d => hash.update(d)); stream.on('end', () => resolve(hash.digest('hex'))); stream.on('error', reject);
        });
    }

    /**
     * Downloads what is missing into `dir` (the user's folder by default; the build passes the shipped one), each file
     * from the first mirror that gives it whole and right. `onProgress({ done, total, file })` in bytes.
     */
    /**
     * A downloaded pack taken off this computer (owner: these are large; let people get the space back). Only the
     * user's models folder is touched, never a copy shipped inside the editor. Resolves to the bytes freed.
     */
    Models.remove = function(pack) {
        const dir = Models.userDir(pack);
        if (!fs.existsSync(dir)) return 0;
        let bytes = 0;
        const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else bytes += fs.statSync(f).size; } };
        walk(dir);
        fs.rmSync(dir, { recursive: true, force: true });
        return bytes;
    };
    /** Whether a pack's files are in this user's models folder (so Delete can take them off). */
    Models.removable = function(pack) {
        try { return fs.existsSync(Models.userDir(pack)) && fs.readdirSync(Models.userDir(pack)).length > 0; } catch (_) { return false; }
    };

    Models.download = async function(pack, { dir = Models.userDir(pack), onProgress = () => {}, signal, root = editorRoot(), log = () => {} } = {}) {
        const manifest = Models.manifest(pack, root);
        const wanted = manifest.files.filter(f => !sizeIs(path.join(dir, ...f.path.split('/')), f.size) && !(dir === Models.userDir(pack) && Models.locate(pack, f.path, root)));
        const total = wanted.reduce((s, f) => s + f.size, 0);
        let done = 0;
        for (const entry of wanted) {
            const target = path.join(dir, ...entry.path.split('/')), partial = target + '.part';
            fs.mkdirSync(path.dirname(target), { recursive: true });
            let ok = false, last = null;
            for (const url of pack.urls(manifest, entry)) {
                if (signal && signal.aborted) throw new Error('Stopped');
                const mirror = url;
                let got = 0;
                try {
                    await get(url, partial, n => { got += n; onProgress({ done: done + got, total, file: entry.path }); }, signal);
                    if (fs.statSync(partial).size === entry.size && await sha256(partial) === entry.sha256) { ok = true; break; }
                    last = new Error(`${entry.path}: not the file expected from ${mirror}`);
                } catch (error) { last = error; }
                log(`${entry.path}: ${mirror} failed (${last && last.message})`);
                fs.rmSync(partial, { force: true });
            }
            if (!ok) { fs.rmSync(partial, { force: true }); throw last || new Error(`${entry.path} could not be downloaded`); }
            fs.renameSync(partial, target);
            if (entry.executable) fs.chmodSync(target, 0o755);
            done += entry.size;
            onProgress({ done, total, file: entry.path });
        }
        return { files: wanted.length, bytes: total };
    };

    if (typeof module !== 'undefined' && module.exports) module.exports = Models;
    root.RRForgeModels = Models;
})(typeof window !== 'undefined' ? window : globalThis);
