/**
 * Forge › Music Generator: game music from a description, made on this computer by an open music model run in the
 * Forge's audio engine (src/forge/AudioEngine.js). The user picks the model: each is a pack of gigabytes, downloaded
 * here when chosen and never put in a package (owner, 2026-12-12). Each generation is a take; takes are compared, played
 * from any point, made to loop, and saved into the project's audio (BGM by default) or anywhere.
 *
 * Project storage, in forge/music_generator/: config.json (the settings), styles.json (the user's own styles) and
 * takes/ (each take as FLAC, takes.json listing them; the newest MG_MAX_TAKES are kept), designs/ (pieces kept with
 * Save Music, RRForgeDesigns: the settings, its take named by `audio`; the Steam Workshop's "Music" kind) and audio/
 * (the FLAC of each kept piece, so a piece opens with its music and is shared with it).
 */
/** The model the picker marks Recommended: the best music for the time it takes (owner, 2026-12-12). Change as models do. */
const MG_RECOMMENDED = 'sa3m';
const MG_MODELS = [
    // `title`: a product name, shown as it is. Sliders run 0-100% with the model's own setting (`value`) at 50%: the lower half
    // spans min..value, the upper value..max (owner, 2026-12-12; below 1, Stable Audio and YuE2 still made music, measured). `follow`: how closely the music keeps to the description (sa3: the diffusion's guidance, past 2.5 it squashes
    // and clips, measured; ace: its planner's guidance). `wild`: ace's planner temperature, safe to experimental.
    { id: 'sa3', title: 'Stable Audio 3 Small', note: 'Instrumentals and loops: clean, and fast even on modest computers.', maxSeconds: 120, lyrics: false, keyscale: false,
        follow: { min: 0.4, max: 2.5, value: 1, option: 'guidance_scale' } },
    { id: 'sa3m', title: 'Stable Audio 3 Medium', note: 'Instrumentals and loops, richer and more detailed than Small. About as fast on a graphics card.', maxSeconds: 120, lyrics: false, keyscale: false,
        follow: { min: 0.4, max: 2.5, value: 1, option: 'guidance_scale' } },
    { id: 'ace', title: 'ACE-Step 1.5', note: 'Songs with vocals in 50+ languages, or instrumentals. Larger and slower; best on a graphics card.', maxSeconds: 240, lyrics: true, keyscale: true,
        follow: { min: 1, max: 4, value: 2, option: 'lm_guidance_scale' }, wild: { min: 0.5, max: 1.3, value: 0.85, option: 'lm_temperature' } },
    // Added 2026-12-12 (audio.cpp main): instrumentals from a short style (Magenta), a written description with
    // optional lyrics (ACE-Music), lyrics with tags (HeartMuLa), lyrics with a caption (MiniMax). `request` names how each is asked.
    { id: 'mrt2', title: 'Magenta RealTime 2', note: 'Instrumentals from a short style, by Google. 48 kHz stereo; about 10 seconds for 20 seconds of music on a graphics card.', maxSeconds: 120, lyrics: false, keyscale: false, request: 'magenta',
        follow: { min: 1, max: 6, value: 3, option: 'guidance_scale' }, wild: { min: 0.8, max: 1.8, value: 1.3, option: 'temperature' } },
    { id: 'mrt3', title: 'Magenta RealTime 3', note: 'The newer Magenta: instrumentals from a short style. About 10 seconds for 20 seconds of music on a graphics card.', maxSeconds: 120, lyrics: false, keyscale: false, request: 'magenta',
        follow: { min: 0.4, max: 3, value: 1.4, option: 'guidance_scale' }, wild: { min: 0.6, max: 1.5, value: 1, option: 'temperature' } },
    { id: 'acem', title: 'ACE-Music V1 Flash', note: 'Songs from your lyrics, or instrumentals, from a written description. About 15 to 25 seconds for 30 seconds of music on a graphics card.', maxSeconds: 240, lyrics: true, keyscale: false, request: 'acemusic' },
    // Songs only: it has no instrumental mode (its notes and paper name none), and "[instrumental]" for lyrics came out
    // as sung nonsense (owner, 2026-12-12). `songsOnly`: the Instrumental box is hidden and lyrics are needed.
    { id: 'hm', title: 'HeartMuLa', note: 'Songs from your lyrics and style tags (it always sings). About 20 to 35 seconds for 30 seconds of music on a graphics card.', maxSeconds: 240, lyrics: true, songsOnly: true, keyscale: false, request: 'heartmula' },
    { id: 'mm3', title: 'MiniMax Music 3', note: 'Songs from your lyrics and a description, or instrumentals. Slow: about 80 seconds for 30 seconds of music on a graphics card.', maxSeconds: 240, lyrics: true, keyscale: false, request: 'minimax' },
    // Songs from lyrics and a style; instrumentals through its add-on (in the same download), engine model 'yue2i'.
    { id: 'yue2', title: 'YuE2 3B', note: 'Whole songs with vocals from your lyrics and a style, or instrumentals. Slower: about 20 seconds for a short song on a graphics card.', lyrics: true, keyscale: false, maxSeconds: 240,
        // Its semantic stage's guidance and sampling temperature (both change the take; neither slows it, measured).
        follow: { min: 0.5, max: 2.5, value: 1, option: 'guidance_scale' }, wild: { min: 0.6, max: 1.4, value: 1, option: 'semantic_temperature' } }
];
/**
 * How each model is best described (all were trained on tag-style captions: genre, instruments, mood, tempo; YuE2's
 * own examples start with the language and name the voice). Shown under the description for the model chosen.
 */
const MG_TIPS = {
    stable: ['List the sound, not a story: genre, instruments, mood, tempo, separated by commas.', 'It makes instrumentals only; words about singing are ignored.', 'Example: dark synthwave, distorted guitars, driving drums, tense, 140 BPM'],
    ace: ['Use tags: genre, instruments, mood, and the kind of voice for a song.', 'Write lyrics in sections: [verse], [chorus], [bridge].', 'Example: epic rock anthem, electric guitars, big drums, male vocals, energetic'],
    magenta: ['Keep it short: a genre and its instruments, as in \"disco funk\" or \"ambient piano\".', 'It makes instrumentals only.', 'Example: dark synthwave with distorted guitars and driving drums'],
    acemusic: ['Describe the music in a sentence or two: genre, instruments, mood, and the voice for a song.', 'With lyrics it sings them; with Instrumental ticked it plays only. Lyrics in sections: [verse], [chorus].', 'Example: An energetic sci-fi battle theme with distorted guitars, analog synths and pounding drums.'],
    heartmula: ['Use comma-separated tags: genre, mood, instruments, tempo, and the voice.', 'Write lyrics in sections: [verse], [chorus]. It always sings: for an instrumental choose another model.', 'Example: synthwave, heavy metal, distorted guitars, driving drums, energetic, male vocals'],
    minimax: ['Describe the song in a sentence: genre, mood, instruments and the voice.', 'Write lyrics in sections: [verse], [chorus], [bridge].', 'Example: An epic synthwave metal anthem with distorted guitars and a powerful male vocal.'],
    yue2: ['Start with the language of the lyrics, then genre, instruments, mood and the singer\'s voice.', 'Write lyrics in short sections, [verse] and [chorus], one sung line per line.', 'For an instrumental, list instruments and style only.', 'Example: English, synthwave metal, heavy guitars, driving drums, powerful male vocal']
};
/** Who sings (ACE-Step with lyrics): words added to the description. */
const MG_VOCALS = [
    { id: 'any', name: 'Any voice', words: '' },
    { id: 'female', name: 'Female voice', words: 'female vocals' },
    { id: 'male', name: 'Male voice', words: 'male vocals' },
    { id: 'duet', name: 'Duet', words: 'male and female duet vocals' },
    { id: 'choir', name: 'Choir', words: 'choir vocals' }
];
/** How a take repeats: not at all, all of it, or all after an opening that plays once. */
const MG_LOOPS = [
    { id: 'off', name: 'No loop' },
    { id: 'loop', name: 'Seamless loop' },
    { id: 'intro', name: 'Seamless loop with intro' }
];
/** Starting points: a description, a tempo and a length. `name` is shown (translated); the description stays English (the models read English). */
const MG_STYLES = [
    { id: 'battle', name: 'Battle', prompt: 'epic orchestral battle theme for a fantasy RPG, driving taiko drums, heroic brass, fast strings', bpm: 140, seconds: 60 },
    { id: 'boss', name: 'Boss Battle', prompt: 'intense boss battle music, choir, pounding drums, dark brass, urgent strings, dramatic', bpm: 150, seconds: 60 },
    { id: 'scifi-battle', name: 'Sci-Fi Battle', prompt: 'dark synthwave mixed with heavy metal, sci-fi space battle theme, distorted guitars, driving analog bass, arpeggiated synths, double-kick drums', bpm: 150, seconds: 60 },
    { id: 'overworld', name: 'Overworld', prompt: 'adventurous overworld theme, sweeping strings, french horns, light percussion, hopeful and wide', bpm: 110, seconds: 60 },
    { id: 'town', name: 'Town', prompt: 'cheerful medieval town music, lute, recorder, light percussion, warm and lively', bpm: 100, seconds: 60 },
    { id: 'village', name: 'Peaceful Village', prompt: 'peaceful village theme, acoustic guitar, flute, soft harp, gentle and calm', bpm: 85, seconds: 60 },
    { id: 'forest', name: 'Forest', prompt: 'mystical forest ambience music, soft woodwinds, harp, chimes, airy pads', bpm: 80, seconds: 60 },
    { id: 'dungeon', name: 'Dungeon', prompt: 'dark dungeon exploration music, low drones, sparse percussion, eerie strings, tense', bpm: 75, seconds: 60 },
    { id: 'cave', name: 'Cave', prompt: 'echoing cave ambience music, dripping textures, deep pads, distant bells, mysterious', bpm: 70, seconds: 60 },
    { id: 'castle', name: 'Castle', prompt: 'regal castle theme, harpsichord, strings, brass fanfares, stately', bpm: 95, seconds: 60 },
    { id: 'space', name: 'Space Station', prompt: 'ambient sci-fi space station music, warm synth pads, slow arpeggios, soft pulses', bpm: 90, seconds: 60 },
    { id: 'cyber', name: 'Cyberpunk City', prompt: 'cyberpunk city night music, dark synthwave, gated drums, neon bass, moody', bpm: 105, seconds: 60 },
    { id: 'chase', name: 'Chase', prompt: 'frantic chase music, fast percussion, staccato strings, rising tension', bpm: 165, seconds: 45 },
    { id: 'mystery', name: 'Mystery', prompt: 'mysterious investigation music, pizzicato strings, muted piano, soft clarinet', bpm: 90, seconds: 60 },
    { id: 'horror', name: 'Horror', prompt: 'unsettling horror ambience, dissonant strings, low rumbles, music box, creeping dread', bpm: 60, seconds: 60 },
    { id: 'sad', name: 'Sad Scene', prompt: 'sad emotional piano and strings, slow, tender, heartbroken', bpm: 65, seconds: 60 },
    { id: 'victory', name: 'Victory Fanfare', prompt: 'short triumphant victory fanfare, bright brass, timpani, celebratory', bpm: 120, seconds: 12 },
    { id: 'shop', name: 'Shop', prompt: 'playful shop music, bouncy marimba, pizzicato, light jazz', bpm: 115, seconds: 45 },
    { id: 'title', name: 'Title Theme', prompt: 'grand title screen theme for an RPG, full orchestra, memorable melody, choir', bpm: 100, seconds: 90 },
    { id: 'ending', name: 'Ending', prompt: 'emotional ending credits music, piano, strings swelling, bittersweet and hopeful', bpm: 80, seconds: 90 }
];
const MG_FOLDERS = [{ id: 'bgm', label: 'BGM' }, { id: 'bgs', label: 'BGS' }, { id: 'me', label: 'ME' }, { id: 'se', label: 'SE' }];
const MG_MAX_TAKES = 12;
const MG_DESIGN_VERSION = 1;
/** A kept piece's take: a plain FLAC name (the take's id), as the Workshop carries it. */
const MG_AUDIO_NAME = /^take-[A-Za-z0-9-]{1,40}\.flac$/;
/** A take's album art: a JPEG beside it (takes/, and audio/ for a kept piece), named by the take's id. */
const MG_COVER_NAME = /^take-[A-Za-z0-9-]{1,40}\.jpg$/;
const MG_COVER_MAX = 1000; // the longest side of the album art kept (pixels); players show it far smaller

/** A saved piece's settings, checked (it may come from the Steam Workshop): what Open puts back. */
function mgCleanRecipe(recipe) {
    const r = recipe && typeof recipe === 'object' ? recipe : {};
    const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
    const model = MG_MODELS.some(m => m.id === r.model) ? r.model : null;
    const tune = {};
    for (const key of ['follow', 'wild']) { const v = num(r.tune && r.tune[key], 0, 100); if (v !== null) tune[key] = Math.round(v); }
    return {
        model, prompt: str(r.prompt, 2000), lyrics: str(r.lyrics, 6000), instrumental: r.instrumental !== false,
        vocals: MG_VOCALS.some(v => v.id === r.vocals) ? r.vocals : 'any', seconds: num(r.seconds, 5, 360), bpm: num(r.bpm, 30, 240),
        keyscale: str(r.keyscale, 20), seed: Number.isInteger(r.seed) ? r.seed : null, loopMode: MG_LOOPS.some(l => l.id === r.loopMode) ? r.loopMode : 'loop',
        tune, audio: typeof r.audio === 'string' && MG_AUDIO_NAME.test(r.audio) ? r.audio : '',
        cover: typeof r.cover === 'string' && MG_COVER_NAME.test(r.cover) ? r.cover : '',
        coverSize: r.coverSize && Number.isInteger(r.coverSize.width) && Number.isInteger(r.coverSize.height) ? { width: r.coverSize.width, height: r.coverSize.height } : null,
        track: mgCleanTrack(r.track)
    };
}
/**
 * A finished track's loop, in samples: { loops, start, end } (start 0 and end the length loop it whole). A kept piece's
 * audio is the track as exported, so it is played and saved as it is and never cut again (owner, 2026-12-12: a
 * generation kept or shared must not change later, whatever the models or the loop finder become).
 */
function mgCleanTrack(track) {
    if (!track || typeof track !== 'object') return null;
    const { start, end } = track;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return null;
    return { loops: track.loops === true, start, end };
}
const MG_MAX_STYLES = 200;
const mgTime = s => { const v = Math.max(0, s || 0), m = Math.floor(v / 60); return `${m}:${(v - m * 60).toFixed(1).padStart(4, '0')}`; };

class MusicGenerator {
    constructor() {
        this.model = 'sa3';
        this.styleId = 'battle';
        this.prompt = MG_STYLES[0].prompt;
        this.lyrics = '';
        this.instrumental = true;
        this.seconds = 60;
        this.bpm = 140;
        this.keyscale = '';
        this.seed = '';            // '' picks a new one for each take
        this.loopMode = 'loop';    // MG_LOOPS: the track made: game music repeats without the player noticing
        this.repeat = true;        // listening here: over and over, or once (whatever the track is)
        this.tune = Object.fromEntries(MG_MODELS.map(m => [m.id, {}])); // per model: { follow, wild } as 0-100 (50: the model's own)
        this.vocals = 'any';
        this.myStyles = [];        // the user's own: [{ id, name, prompt, bpm, seconds, keyscale }]
        this.search = '';
        this.takes = [];           // [{ id, buffer: AudioBuffer, model, prompt, seed, seconds, ms, backend }], newest first
        this.picked = -1;
        this.head = 0;
        this.name = '';
        this.folder = 'bgm';
        this.format = 'ogg';
        this.designGroup = '';     // where Save Music keeps a piece
        this._openedDesign = null; // { group, name } of the piece opened, saved over without asking
        this.quality = 8; // music: Opus 128 kbps, MP3 192 kbps (6, 80 kbps Opus, was thin for busy tracks)
    }

    _t(text, params) {
        let out = window.I18n ? window.I18n.tText(text) : text;
        if (params) for (const k in params) out = out.split('{' + k + '}').join(params[k]);
        return out;
    }
    _dialogTitle() { return window.I18n ? window.I18n.t('menu.musicGenerator') : 'Music Generator'; }
    _syncProjectPath() {
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        this.projectPath = project?.path || null;
        return this.projectPath;
    }
    _requireProjectPath() {
        const p = this._syncProjectPath();
        if (!p) RRDialog.alert(this._t('Open a project to use Forge tools.'), { title: this._dialogTitle(), kind: 'warning' });
        return p;
    }
    _dir(...parts) { const p = this._syncProjectPath(); return p ? require('path').join(p, 'forge', 'music_generator', ...parts) : null; }
    _designsDir() { return this._dir('designs'); }
    _modelInfo(id = this.model) { return MG_MODELS.find(m => m.id === id) || MG_MODELS[0]; }

    // ── Opening and closing ───────────────────────────────────────────────────
    renderInto(containerEl, projectController) {
        this._shown = true; // false once the Forge moves to another tool: nothing may start playing after that
        this.projectController = projectController;
        this.root = containerEl;
        if (!this._syncProjectPath()) {
            this.root.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--color-text-muted); font-size: 12px;">${this._t('Open a project to use Forge tools.')}</div>`;
            return;
        }
        if (this._loadedProjectPath !== this.projectPath) {
            Object.assign(this, new MusicGenerator(), { projectController, root: containerEl });
            this._loadedProjectPath = this.projectPath;
            this._loadConfig();
            this._loadStyles();
            this._loadTakes();
        }
        this._render();
    }
    detach() {
        this._shown = false;
        this._stop();
        if (this._wiring) { this._wiring.abort(); this._wiring = null; }
        // The engine holds a model of up to gigabytes in memory: let it go with the tool.
        if (window.RRAudioEngine) RRAudioEngine.stop();
    }
    _loadConfig() {
        try {
            const cfg = JSON.parse(require('fs').readFileSync(this._dir('config.json'), 'utf8'));
            if (MG_MODELS.some(m => m.id === cfg.model)) this.model = cfg.model;
            if (typeof cfg.styleId === 'string') this.styleId = cfg.styleId;
            if (typeof cfg.prompt === 'string') this.prompt = cfg.prompt.slice(0, 2000);
            if (typeof cfg.lyrics === 'string') this.lyrics = cfg.lyrics.slice(0, 6000);
            this.instrumental = cfg.instrumental !== false;
            if (Number.isFinite(cfg.seconds)) this.seconds = Math.min(240, Math.max(5, cfg.seconds));
            this.bpm = Number.isFinite(cfg.bpm) ? Math.min(240, Math.max(30, cfg.bpm)) : '';
            if (typeof cfg.keyscale === 'string') this.keyscale = cfg.keyscale.slice(0, 20);
            this.seed = Number.isInteger(cfg.seed) ? cfg.seed : '';
            this.loopMode = MG_LOOPS.some(l => l.id === cfg.loopMode) ? cfg.loopMode : cfg.loop === false ? 'off' : 'loop';
            this.repeat = cfg.repeat !== false;
            for (const m of MG_MODELS) {
                const saved = (cfg.tune || {})[m.id] || {};
                for (const key of ['follow', 'wild']) if (m[key] && Number.isFinite(saved[key])) this.tune[m.id][key] = Math.min(100, Math.max(0, Math.round(saved[key])));
            }
            if (MG_VOCALS.some(v => v.id === cfg.vocals)) this.vocals = cfg.vocals;
            if (typeof cfg.name === 'string') this.name = sfxSafeFileName(cfg.name) || '';
            if (MG_FOLDERS.some(f => f.id === cfg.folder)) this.folder = cfg.folder;
            if (['ogg', 'wav', 'flac', 'mp3'].includes(cfg.format)) this.format = cfg.format;
            if (Number.isInteger(cfg.quality) && cfg.quality >= 1 && cfg.quality <= 10) this.quality = cfg.quality;
        } catch (e) { /* first run */ }
    }
    _saveConfig() {
        const fs = require('fs'), file = this._dir('config.json'); if (!file) return;
        try {
            fs.mkdirSync(this._dir(), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({ model: this.model, styleId: this.styleId, prompt: this.prompt, lyrics: this.lyrics, instrumental: this.instrumental, seconds: this.seconds,
                bpm: this.bpm === '' ? null : this.bpm, keyscale: this.keyscale, seed: this.seed === '' ? null : this.seed, loopMode: this.loopMode, repeat: this.repeat,
                tune: this.tune, vocals: this.vocals, name: this.name, folder: this.folder, format: this.format, quality: this.quality }, null, 2));
        } catch (e) { console.error('MusicGenerator: save config', e); }
    }
    _saveConfigSoon() { clearTimeout(this._configTimer); this._configTimer = setTimeout(() => this._saveConfig(), 400); }
    /** The user's own styles, kept with the project. */
    _loadStyles() {
        try {
            const list = JSON.parse(require('fs').readFileSync(this._dir('styles.json'), 'utf8'));
            this.myStyles = (Array.isArray(list) ? list : []).filter(s => s && typeof s.name === 'string' && typeof s.prompt === 'string').slice(0, MG_MAX_STYLES)
                .map(s => ({ id: String(s.id || 'my-' + Math.random().toString(36).slice(2, 8)), name: s.name.slice(0, 60), prompt: s.prompt.slice(0, 2000),
                    bpm: Number.isFinite(s.bpm) ? s.bpm : '', seconds: Number.isFinite(s.seconds) ? s.seconds : 60, keyscale: typeof s.keyscale === 'string' ? s.keyscale.slice(0, 20) : '' }));
        } catch (e) { this.myStyles = []; }
    }
    _saveStyles() {
        const fs = require('fs'), file = this._dir('styles.json'); if (!file) return;
        try { fs.mkdirSync(this._dir(), { recursive: true }); sfxWriteFileAtomicSync(fs, file, Buffer.from(JSON.stringify(this.myStyles, null, 2))); }
        catch (e) { console.error('MusicGenerator: save styles', e); }
    }
    /** A style by id: the user's own first, then the built-in ones. */
    _style(id) { return this.myStyles.find(s => s.id === id) || MG_STYLES.find(s => s.id === id) || null; }

    /**
     * The takes kept from earlier sessions (takes/takes.json and a FLAC for each), newest first. A take.wav from
     * before takes were kept (2026-12-12) becomes the first of them.
     */
    async _loadTakes() {
        const fs = require('fs'), path = require('path'), project = this.projectPath;
        let list = [];
        try { list = JSON.parse(fs.readFileSync(this._dir('takes', 'takes.json'), 'utf8')); } catch (e) { list = []; }
        if (!Array.isArray(list)) list = [];
        const old = this._dir('take.wav');
        if (!list.length && fs.existsSync(old)) {
            try {
                const id = 'take-' + Date.now().toString(36);
                fs.mkdirSync(this._dir('takes'), { recursive: true });
                fs.renameSync(old, this._dir('takes', id + '.wav'));
                list = [{ id, file: id + '.wav', model: this.model, prompt: this.prompt, seed: null, ms: 0, backend: '' }];
                fs.writeFileSync(this._dir('takes', 'takes.json'), JSON.stringify(list, null, 2));
            } catch (e) { console.warn('MusicGenerator: the old take', e); }
        }
        this._audio = this._audio || new AudioContext();
        const takes = [];
        for (const entry of list.slice(0, MG_MAX_TAKES)) {
            if (!entry || typeof entry.file !== 'string' || path.basename(entry.file) !== entry.file) continue;
            try {
                const bytes = fs.readFileSync(this._dir('takes', entry.file));
                const buffer = await this._audio.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
                const take = { id: String(entry.id), file: entry.file, buffer, model: MG_MODELS.some(m => m.id === entry.model) ? entry.model : 'sa3', prompt: String(entry.prompt || ''),
                    seed: Number.isInteger(entry.seed) ? entry.seed : null, seconds: buffer.duration, ms: Number(entry.ms) || 0, backend: String(entry.backend || ''), stored: true,
                    finished: mgCleanTrack(entry.finished) };
                const c = entry.cover;
                if (c && typeof c.file === 'string' && MG_COVER_NAME.test(c.file) && fs.existsSync(this._dir('takes', c.file))) this._showCover(take, { file: c.file, width: c.width | 0, height: c.height | 0 }, fs.readFileSync(this._dir('takes', c.file)));
                takes.push(take);
            } catch (e) { console.warn('MusicGenerator: a kept take could not be read', entry.file, e); }
        }
        if (this.projectPath !== project || this.takes.length) return; // another project opened, or a take made meanwhile
        this.takes = takes; this.picked = takes.length ? 0 : -1;
        if (this.root) { this._renderTakes(); this._drawWave(); }
    }
    /** The takes list as kept on disk; files of takes no longer listed are removed. */
    _writeTakeList() {
        const fs = require('fs'), dir = this._dir('takes'); if (!dir) return;
        try {
            fs.mkdirSync(dir, { recursive: true });
            const listed = this.takes.filter(t => t.stored);
            fs.writeFileSync(require('path').join(dir, 'takes.json'), JSON.stringify(listed.map(t => ({ id: t.id, file: t.file, model: t.model, prompt: t.prompt, seed: t.seed, ms: t.ms, backend: t.backend,
                cover: t.cover ? { file: t.cover.file, width: t.cover.width, height: t.cover.height } : undefined, finished: t.finished || undefined })), null, 2));
            const keep = new Set(listed.map(t => t.file).concat(listed.filter(t => t.cover).map(t => t.cover.file), 'takes.json'));
            for (const name of fs.readdirSync(dir)) if (!keep.has(name) && /^take-[\w-]+\.(flac|wav|jpg)$/.test(name)) fs.rmSync(require('path').join(dir, name), { force: true });
        } catch (e) { console.error('MusicGenerator: keep takes', e); }
    }
    /** A new take, written as FLAC (on a worker thread) and listed. */
    async _storeTake(take) {
        if (!window.RRAudioExport || !this._dir()) return;
        try {
            const bytes = await RRAudioExport.encodeOffThread(take.buffer, 'flac');
            if (!this.takes.includes(take)) return; // removed meanwhile
            const fs = require('fs');
            fs.mkdirSync(this._dir('takes'), { recursive: true });
            take.file = take.id + '.flac';
            sfxWriteFileAtomicSync(fs, this._dir('takes', take.file), Buffer.from(bytes));
            take.stored = true;
            this._writeTakeList();
        } catch (e) { console.error('MusicGenerator: keep take', e); }
    }

    // ── The page ──────────────────────────────────────────────────────────────
    _render() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s));
        const formats = (window.RRAudioExport ? window.RRAudioExport.FORMATS : [{ id: 'wav', label: 'WAV (lossless)' }]).filter(f => window.RPGReactorHost?.mode !== 'web' || f.id !== 'mp3');
        const supported = !!window.RRAudioEngine && MG_MODELS.some(m => RRAudioEngine.supported(m.id));
        this.root.innerHTML = `
            <div class="rr-gen rr-gen-sfx rr-mg" tabindex="-1">
                <div class="rr-sfx-toolbar">
                    <button class="rr-sfx-play rr-btn-chip rr-sfx-primary rr-mg-play" title="${t('Play the chosen take (Space)')}">${SFX_ICONS.play} ${t('Play')}</button>
                    <button class="rr-sfx-stop rr-btn-chip rr-mg-stop">${SFX_ICONS.stop} ${t('Stop')}</button>
                    <label class="rr-sfx-check" title="${t('Play the take over and over while you listen (Space plays and stops). The track saved is the same either way.')}"><input type="checkbox" class="rr-mg-repeat"${this.repeat ? ' checked' : ''}> ${t('Repeat')}</label>
                    <button class="rr-btn-chip rr-mg-open" title="${t('Open a piece kept with Save Music')}">${t('Open')}</button>
                    <label class="rr-c3d-name rr-c3d-group-pick"><span>${t('Group')}</span><select class="rr-select rr-mg-design-group" title="${t('Where Save Music keeps this piece')}"></select></label>
                    <button class="rr-btn-chip rr-mg-keep" title="${t('Keep the chosen take and its settings in the Forge, to open again or share on the Steam Workshop')}">${t('Save Music')}</button>
                </div>
                <div class="rr-sfx-body rr-mg-body">
                    <div class="rr-sfx-archetypes rr-mg-styles-col">
                        <input type="search" class="rr-input rr-mg-search" placeholder="${t('Search styles')}" value="${esc(this.search)}" aria-label="${t('Search styles')}">
                        <div class="rr-mg-styles rr-accent-scrollbar">${this._renderStyles()}</div>
                    </div>
                    <div class="rr-sfx-center rr-mg-center rr-accent-scrollbar">
                        ${supported ? '' : `<div class="rr-mg-note">${t('The Music Generator needs a graphics card with WebGPU, or its engine for this computer (Linux so far).')}</div>`}
                        <section class="rr-mg-section">
                            <div class="rr-sfx-cat lit-section-header rr-gen-cat rr-mg-head"><span>${t('Model')}</span></div>
                            <div class="rr-mg-section-body"><div class="rr-mg-picker">${this._renderPicker()}</div></div>
                        </section>
                        <section class="rr-mg-section">
                            <div class="rr-sfx-cat lit-section-header rr-gen-cat rr-mg-head"><span>${t('Music')}</span></div>
                            <div class="rr-mg-section-body">
                                <textarea class="rr-input rr-mg-prompt" rows="3" spellcheck="false" aria-label="${t('Describe the music')}" placeholder="${t('Describe the music: instruments, mood, genre')}">${esc(this.prompt)}</textarea>
                                <div class="rr-mg-desc-row">
                                    <button type="button" class="rr-mg-tips-toggle" aria-expanded="false">${t('Prompt tips')}</button>
                                    <label class="rr-sfx-check rr-mg-instrumental-box"${this._modelInfo().lyrics && !this._modelInfo().songsOnly ? '' : ' hidden'}><input type="checkbox" class="rr-mg-instrumental"${this.instrumental ? ' checked' : ''}> ${t('Instrumental (no vocals)')}</label>
                                    <label class="rr-mg-vocals-box"${this._sings() ? '' : ' hidden'}>${t('Voice')}
                                        <select class="rr-input rr-mg-vocals">${MG_VOCALS.map(v => `<option value="${v.id}"${v.id === this.vocals ? ' selected' : ''}>${rrEscapeHtml(this._t(v.name))}</option>`).join('')}</select></label>
                                    <button class="rr-btn-chip rr-sfx-primary rr-mg-action rr-mg-keep-style" title="${t('Keep this description, tempo, length and key as a style of your own')}">${t('Save as Style')}</button>
                                </div>
                                <div class="rr-mg-tips-body" hidden>${this._renderTips()}</div>
                                <textarea class="rr-input rr-mg-lyrics" rows="4" spellcheck="false" placeholder="${t('[verse] Lyrics to sing… [chorus] …')}"${this._sings() ? '' : ' hidden'}>${esc(this.lyrics)}</textarea>
                                <div class="rr-mg-tuning"${this._renderTuning() ? '' : ' hidden'}>${this._renderTuning()}</div>
                            </div>
                        </section>
                        <section class="rr-mg-section">
                            <div class="rr-sfx-cat lit-section-header rr-gen-cat rr-mg-head"><span>${t('Track')}</span></div>
                            <div class="rr-mg-section-body">
                                <div class="rr-vo-row rr-mg-row">
                                    <label class="rr-mg-seconds-box"${this._modelInfo().noLength ? ' hidden' : ''}>${t('Length (s)')}<input type="number" class="rr-input rr-mg-seconds" min="5" max="${this._modelInfo().maxSeconds}" step="1" value="${this.seconds}"></label>
                                    <label>${t('Tempo (BPM)')}<input type="number" class="rr-input rr-mg-bpm" min="30" max="240" step="1" value="${this.bpm}" placeholder="${t('Any')}"></label>
                                    <label class="rr-mg-key-box"${this._modelInfo().keyscale ? '' : ' hidden'}>${t('Key')}<input type="text" class="rr-input rr-mg-key" value="${esc(this.keyscale)}" placeholder="${t('e.g. D minor')}"></label>
                                    <label title="${t('A seamless loop is cut from the take where its end leads back into its start the way the music itself goes on, so a player never hears it restart. With intro, the opening plays once first.')}">${t('Loop')}<select class="rr-input rr-mg-loop">${MG_LOOPS.map(l => `<option value="${l.id}"${l.id === this.loopMode ? ' selected' : ''}>${rrEscapeHtml(this._t(l.name))}</option>`).join('')}</select></label>
                                    <label>${t('Seed')}<input type="number" class="rr-input rr-mg-seed" min="0" step="1" value="${this.seed}" placeholder="${t('Random')}" title="${t('Empty: a new track each time. A number: the same track again, for the same description and settings (each take shows its seed).')}"></label>
                                    <button class="rr-btn-chip rr-sfx-primary rr-mg-action rr-mg-generate"${supported ? '' : ' disabled'}>${t('Generate')}</button>
                                </div>
                                <div class="rr-mg-progress" hidden><div class="rr-vo-meter rr-mg-progress-bar"><span></span></div></div>
                                <div class="rr-mg-status" role="status"></div>
                            </div>
                        </section>
                        <section class="rr-mg-section rr-mg-takes-section">
                            <div class="rr-sfx-cat lit-section-header rr-gen-cat rr-mg-head"><span>${t('Takes')}</span><span class="rr-gen-head-meta rr-mg-takes-count"></span><span class="rr-vo-time rr-mg-time"></span></div>
                            <div class="rr-mg-section-body">
                                <canvas class="rr-vo-wave rr-mg-wave" width="900" height="110" title="${t('Click to play from there')}"></canvas>
                                <div class="rr-mg-takes"></div>
                            </div>
                        </section>
                    </div>
                    <div class="rr-c3d-gallery" hidden style="z-index: 2;"></div>
                </div>
                <div class="rr-sfx-footer">
                    <label>${t('Name:')}</label>
                    <input type="text" class="rr-sfx-name rr-input rr-mg-name" placeholder="${t('MyTrack')}" value="${rrEscapeHtml(this.name)}" style="width: 170px; min-width: 110px; flex: 0 1 170px; padding: 4px 8px; font-size: 12px;">
                    <label>${t('Folder:')}</label>
                    <select class="rr-input rr-mg-folder" style="padding: 4px 6px; font-size: 12px;" title="${t('The project audio folder Save to Project writes into')}">${MG_FOLDERS.map(f => `<option value="${f.id}"${f.id === this.folder ? ' selected' : ''}>${f.label}</option>`).join('')}</select>
                    <label>${t('Format:')}</label>
                    <select class="rr-input rr-mg-format" style="padding: 4px 6px; font-size: 12px;">${formats.map(f => `<option value="${f.id}"${f.id === this.format ? ' selected' : ''}>${esc(this._t(f.label))}</option>`).join('')}</select>
                    <label class="rr-sfx-quality-row rr-mg-quality-row"${this._lossless() ? ' hidden' : ''} title="${t('Higher is closer to the original and a bigger file. WAV and FLAC are lossless and need none.')}">${t('Quality:')}<input type="range" class="rr-mg-quality" min="1" max="10" step="1" value="${this.quality}"><span class="rr-sfx-quality-label rr-mg-quality-label">${this._qualityLabel()}</span></label>
                    <div class="rr-sfx-save-status"></div>
                    <button class="rr-btn-chip rr-mg-save-as" style="margin-left: auto;" title="${t('Save the take to any folder on this computer')}">${t('Save As…')}</button>
                    <button class="rr-sfx-save rr-btn-chip rr-sfx-primary rr-mg-save">${t('Save to Project')}</button>
                </div>
            </div>`;
        this._wire();
        if (window.RRForgeDesigns) RRForgeDesigns.renderGroups(this.root.querySelector('.rr-mg-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
        this._renderTakes();
        this._drawWave();
    }

    /** The styles list, the user's own first, filtered by the search (name or description). */
    _renderStyles() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), q = this.search.trim().toLowerCase();
        const hits = s => !q || this._t(s.name).toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || s.prompt.toLowerCase().includes(q);
        const mine = this.myStyles.filter(hits), stock = MG_STYLES.filter(hits);
        const row = (s, own) => `<div class="rr-sfx-arch${s.id === this.styleId ? ' is-active' : ''}" data-style="${esc(s.id)}" title="${esc(s.prompt)}"><span class="rr-sfx-arch-name">${own ? esc(s.name) : t(s.name)}</span>${own ? `<button class="rr-mg-style-remove" data-remove-style="${esc(s.id)}" title="${t('Remove this style')}" aria-label="${t('Remove this style')}">×</button>` : ''}</div>`;
        let html = '';
        if (this.myStyles.length) html += `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t('My Styles')}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${mine.length}</span></div>${mine.map(s => row(s, true)).join('')}`;
        html += `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t('Styles')}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${stock.length}</span></div>${stock.map(s => row(s, false)).join('')}`;
        if (q && !mine.length && !stock.length) html += `<div class="rr-sfx-hint rr-mg-no-styles">${t('No style matches.')}</div>`;
        return html;
    }
    /** How to describe music for the chosen model. */
    _renderTips() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), id = this.model;
        const kind = this._modelInfo(id).request;
        const tips = MG_TIPS[id === 'yue2' ? 'yue2' : id === 'ace' ? 'ace' : kind || 'stable'];
        return `<ul>${tips.map(s => `<li${/^Example:/.test(s) ? ' class="rr-mg-tip-example"' : ''}>${t(s)}</li>`).join('')}</ul>`;
    }
    /** The chosen model's fine-tuning: how closely it follows the description, and (ACE-Step) how safe or experimental. */
    _renderTuning() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), m = this._modelInfo(), mine = this.tune[m.id] || {};
        const slider = (key, label, low, high, tip) => {
            if (!m[key]) return '';
            const pct = mine[key] !== undefined ? mine[key] : 50;
            return `<div class="rr-mg-tune" title="${t(tip)}">
                <div class="rr-mg-tune-top"><span class="rr-mg-tune-name">${t(label)}</span><output class="rr-mg-tune-value">${pct}%</output></div>
                <input type="range" data-tune="${key}" min="0" max="100" step="1" value="${pct}" aria-label="${t(label)}">
                <div class="rr-mg-tune-ends"><span>${t(low)}</span><span>${t(high)}</span></div>
            </div>`;
        };
        const sliders = slider('follow', 'Follow the description', 'Loosely', 'Closely', 'Higher keeps closer to the description; lower gives the model more room. 50% is the model\'s own setting; double-click to return to it.')
            + slider('wild', 'Style', 'Safe', 'Experimental', 'Safe makes conventional choices; experimental takes more chances, and misses more often. 50% is the model\'s own setting; double-click to return to it.');
        return sliders ? sliders + `<button class="rr-btn-chip rr-mg-tune-reset" title="${t('Back to the model\'s own settings')}">${t('Reset')}</button>` : '';
    }
    /**
     * A slider's 0-100 as the model's own value: 50 is the model's setting; below it, evenly down to `min`; above
     * it, evenly up to `max`.
     */
    static valueAt(pct, spec) {
        const p = Math.min(100, Math.max(0, Number(pct)));
        const v = p <= 50 ? spec.min + (spec.value - spec.min) * p / 50 : spec.value + (spec.max - spec.value) * (p - 50) / 50;
        return Math.round(v * 1000) / 1000;
    }

    /** Where a model stands here: { runs, missing (bytes to download), onDisk (bytes in the models folder), removable }. */
    _modelState(m) {
        const state = { runs: !!window.RRAudioEngine && RRAudioEngine.supported(m.id), missing: 0, onDisk: 0, removable: false };
        try {
            if (state.runs) state.missing = RRAudioEngine.needs(m.id).packs.filter(p => p.id !== 'audio-engine').reduce((s, p) => s + RRForgeModels.status(p).missingBytes, 0);
            const pack = RRForgeModels.pack(RRAudioEngine.MODELS[m.id].pack);
            state.removable = RRForgeModels.removable(pack);
            if (!state.missing) state.onDisk = RRForgeModels.bytes(pack);
        } catch (e) { /* shown as missing */ }
        return state;
    }
    /**
     * The model, chosen from a list: each with what it is good for, its size, and Download (not on this computer) or
     * Delete (on it), so people get the space back (owner: "it would take up quite a bit of space").
     */
    _renderPicker() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), gb = b => (b / 1073741824).toFixed(1), m = this._modelInfo(), now = this._modelState(m);
        const badge = o => o.id === MG_RECOMMENDED ? ` <span class="rr-mg-recommended" title="${t('Our pick: the best music for the time it takes')}">${t('Recommended')}</span>` : '';
        const option = o => {
            const st = this._modelState(o);
            const right = !st.runs ? `<span class="rr-mg-ready">${t('Not on this computer yet')}</span>`
                : st.missing ? `<button class="rr-btn-chip rr-mg-get" data-get="${o.id}" title="${t('Download it to this computer, once')}">${t('Download')} (${gb(st.missing)} GB)</button>`
                : `<span class="rr-mg-ready">${gb(st.onDisk)} GB</span>${st.removable ? `<button class="rr-btn-chip rr-mg-delete" data-delete="${o.id}" title="${t('Delete it from this computer to free the space (it can be downloaded again)')}">${t('Delete')}</button>` : ''}`;
            return `<div class="rr-mg-option${o.id === this.model ? ' is-on' : ''}" role="option" aria-selected="${o.id === this.model}" data-model="${o.id}" tabindex="-1">
                <div class="rr-mg-option-text"><span class="rr-mg-model-name">${esc(o.title)}${badge(o)}</span><span class="rr-mg-model-note">${t(o.note)}</span></div>
                <div class="rr-mg-option-state">${right}</div></div>`;
        };
        const label = !now.runs ? t('Not on this computer yet') : now.missing ? `${t('Not downloaded')} (${gb(now.missing)} GB)` : '';
        return `<div class="rr-mg-pick-wrap"><button class="rr-input rr-mg-pick" aria-haspopup="listbox" aria-expanded="false"><span class="rr-mg-model-name">${esc(m.title)}${badge(m)}</span>${label ? `<span class="rr-mg-pick-state">${label}</span>` : ''}<span class="rr-mg-pick-arrow">▾</span></button>
            <div class="rr-mg-menu" role="listbox" aria-label="${t('Model')}" hidden>${MG_MODELS.map(option).join('')}</div></div>
            <div class="rr-mg-model-note rr-mg-pick-note">${t(m.note)}</div>
            <div class="rr-vo-meter rr-mg-model-bar" hidden><span></span></div>`;
    }
    /** Whether the chosen model will sing: it takes lyrics, and Instrumental is off or it only makes songs. */
    _sings() { const info = this._modelInfo(); return !!info.lyrics && (!!info.songsOnly || !this.instrumental); }
    _refreshModels() {
        const box = this.root && this.root.querySelector('.rr-mg-picker'); if (!box) return;
        const open = !box.querySelector('.rr-mg-menu')?.hidden;
        box.innerHTML = this._renderPicker();
        if (open) this._openPicker(true);
        const info = this._modelInfo();
        const instrumental = this.root.querySelector('.rr-mg-instrumental-box'); if (instrumental) instrumental.hidden = !info.lyrics || !!info.songsOnly;
        const sung = this._sings();
        for (const sel of ['.rr-mg-lyrics', '.rr-mg-vocals-box']) { const el = this.root.querySelector(sel); if (el) el.hidden = !sung; }
        const length = this.root.querySelector('.rr-mg-seconds-box'); if (length) length.hidden = !!info.noLength;
        const key = this.root.querySelector('.rr-mg-key-box'); if (key) key.hidden = !info.keyscale;
        const seconds = this.root.querySelector('.rr-mg-seconds'); if (seconds) seconds.max = info.maxSeconds;
        const tuning = this.root.querySelector('.rr-mg-tuning'); if (tuning) { tuning.innerHTML = this._renderTuning(); tuning.hidden = !tuning.innerHTML.trim(); }
        const tips = this.root.querySelector('.rr-mg-tips-body'); if (tips) tips.innerHTML = this._renderTips();
    }
    _openPicker(open) {
        const menu = this.root.querySelector('.rr-mg-menu'), button = this.root.querySelector('.rr-mg-pick'); if (!menu || !button) return;
        menu.hidden = !open; button.setAttribute('aria-expanded', String(open));
        if (open) (menu.querySelector('.is-on') || menu.firstElementChild)?.focus();
    }
    /** A downloaded model taken off this computer, after asking. */
    async _deleteModel(modelId) {
        const m = this._modelInfo(modelId), pack = RRForgeModels.pack(RRAudioEngine.MODELS[modelId].pack), gb = (RRForgeModels.bytes(pack) / 1073741824).toFixed(1);
        if (!(await RRDialog.confirm(this._t('Delete {name} from this computer? It frees {gb} GB; you can download it again whenever you want it.', { name: m.title, gb }), { title: this._dialogTitle(), ok: this._t('Delete'), kind: 'warning' }))) return;
        RRAudioEngine.stop(); // the engine may hold the file open
        try {
            const freed = RRForgeModels.remove(pack);
            this._status(this._t('{name} deleted: {gb} GB freed.', { name: m.title, gb: (freed / 1073741824).toFixed(1) }));
        } catch (error) { this._status(this._t('Could not delete it: {error}', { error: error.message })); }
        this._refreshModels();
    }

    _wire() {
        if (this._wiring) this._wiring.abort();
        this._wiring = new AbortController();
        const signal = this._wiring.signal, q = s => this.root.querySelector(s);
        const on = (s, type, fn) => q(s)?.addEventListener(type, fn, { signal });
        on('.rr-mg-play', 'click', () => this._play());
        on('.rr-mg-stop', 'click', () => this._stop());
        on('.rr-mg-generate', 'click', () => (this._generating ? this._cancel() : this._generate()));
        on('.rr-mg-save', 'click', () => this._save(false));
        on('.rr-mg-save-as', 'click', () => this._save(true));
        on('.rr-mg-open', 'click', () => this._showGallery());
        on('.rr-mg-keep', 'click', () => this.saveDesign());
        on('.rr-mg-design-group', 'change', async e => {
            this.designGroup = await RRForgeDesigns.chooseGroup(e.target.value, this.designGroup, (text, v) => this._t(text, v));
            RRForgeDesigns.renderGroups(q('.rr-mg-design-group'), this._designsDir(), this.designGroup, text => this._t(text));
        });
        on('.rr-mg-repeat', 'change', e => { this.repeat = e.target.checked; this._saveConfig(); if (this._playing) this._play(this.head); });
        on('.rr-mg-loop', 'change', e => { const playing = !!this._playing; this._stop(); this.loopMode = e.target.value; this._saveConfig(); this._drawWave(); if (playing) this._play(); });
        on('.rr-mg-search', 'input', e => { this.search = e.target.value; q('.rr-mg-styles').innerHTML = this._renderStyles(); });
        on('.rr-mg-styles', 'click', async e => {
            const remove = e.target.closest('[data-remove-style]');
            if (remove) {
                e.stopPropagation();
                const style = this.myStyles.find(s => s.id === remove.dataset.removeStyle); if (!style) return;
                if (!(await RRDialog.confirm(this._t('Remove the style {name}?', { name: style.name }), { title: this._dialogTitle(), ok: this._t('Remove'), kind: 'warning' }))) return;
                this.myStyles = this.myStyles.filter(s => s !== style); this._saveStyles();
                q('.rr-mg-styles').innerHTML = this._renderStyles();
                return;
            }
            const row = e.target.closest('[data-style]'); if (!row) return;
            const style = this._style(row.dataset.style); if (!style) return;
            Object.assign(this, { styleId: style.id, prompt: style.prompt, bpm: style.bpm, seconds: Math.min(style.seconds, this._modelInfo().maxSeconds) });
            if (style.keyscale !== undefined) this.keyscale = style.keyscale;
            for (const r of this.root.querySelectorAll('[data-style]')) r.classList.toggle('is-active', r === row);
            q('.rr-mg-prompt').value = this.prompt; q('.rr-mg-bpm').value = this.bpm; q('.rr-mg-seconds').value = this.seconds; q('.rr-mg-key').value = this.keyscale;
            this._saveConfig();
        });
        on('.rr-mg-keep-style', 'click', () => this._keepStyle());
        on('.rr-mg-tips-toggle', 'click', e => { const body = q('.rr-mg-tips-body'), open = body.hidden; body.hidden = !open; e.currentTarget.setAttribute('aria-expanded', String(open)); });
        on('.rr-mg-vocals', 'change', e => { this.vocals = e.target.value; this._saveConfig(); });
        on('.rr-mg-tuning', 'input', e => {
            const key = e.target.dataset.tune; if (!key) return;
            (this.tune[this.model] = this.tune[this.model] || {})[key] = Number(e.target.value);
            e.target.closest('.rr-mg-tune').querySelector('.rr-mg-tune-value').textContent = `${e.target.value}%`;
            this._saveConfigSoon();
        });
        // Double-click a slider: back to the model's own setting (50%).
        on('.rr-mg-tuning', 'dblclick', e => { const key = e.target.dataset && e.target.dataset.tune; if (!key) return; e.target.value = 50; e.target.dispatchEvent(new Event('input', { bubbles: true })); });
        on('.rr-mg-tuning', 'click', e => { if (!e.target.closest('.rr-mg-tune-reset')) return; this.tune[this.model] = {}; q('.rr-mg-tuning').innerHTML = this._renderTuning(); this._saveConfig(); });
        on('.rr-mg-picker', 'click', e => {
            if (e.target.closest('.rr-mg-pick')) { this._openPicker(q('.rr-mg-menu').hidden); return; }
            const get = e.target.closest('[data-get]'); if (get) { e.stopPropagation(); this._download(get.dataset.get); return; }
            const del = e.target.closest('[data-delete]'); if (del) { e.stopPropagation(); this._deleteModel(del.dataset.delete); return; }
            const row = e.target.closest('[data-model]'); if (!row) return;
            this.model = row.dataset.model;
            this._openPicker(false);
            this._refreshModels();
            this._saveConfig();
            q('.rr-mg-pick')?.focus();
        });
        on('.rr-mg-picker', 'keydown', e => {
            const menu = q('.rr-mg-menu'); if (!menu) return;
            if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); this._openPicker(false); q('.rr-mg-pick')?.focus(); return; }
            const rows = [...menu.querySelectorAll('[data-model]')], at = rows.indexOf(document.activeElement && document.activeElement.closest ? document.activeElement.closest('[data-model]') : null);
            if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !menu.hidden) { e.preventDefault(); rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus(); }
            if ((e.key === 'Enter' || e.key === ' ') && at >= 0 && e.target === rows[at]) { e.preventDefault(); rows[at].click(); }
        });
        // A click outside the open list closes it.
        this.root.ownerDocument.addEventListener('pointerdown', e => { const menu = q('.rr-mg-menu'); if (menu && !menu.hidden && !e.target.closest('.rr-mg-picker')) this._openPicker(false); }, { signal });
        on('.rr-mg-prompt', 'input', e => { this.prompt = e.target.value; this._saveConfigSoon(); });
        on('.rr-mg-lyrics', 'input', e => { this.lyrics = e.target.value; this._saveConfigSoon(); });
        on('.rr-mg-instrumental', 'change', e => { this.instrumental = e.target.checked; this._refreshModels(); this._saveConfig(); });
        on('.rr-mg-seconds', 'change', e => { this.seconds = Math.min(this._modelInfo().maxSeconds, Math.max(5, Math.round(Number(e.target.value) || 30))); e.target.value = this.seconds; this._saveConfig(); });
        on('.rr-mg-bpm', 'change', e => { const v = Number(e.target.value); this.bpm = e.target.value === '' || !v ? '' : Math.min(240, Math.max(30, Math.round(v))); e.target.value = this.bpm; this._saveConfig(); });
        on('.rr-mg-key', 'change', e => { this.keyscale = e.target.value.trim().slice(0, 20); this._saveConfig(); });
        on('.rr-mg-seed', 'change', e => { const v = Number(e.target.value); this.seed = e.target.value === '' || !Number.isFinite(v) ? '' : Math.max(0, Math.floor(v)); e.target.value = this.seed; this._saveConfig(); });
        on('.rr-mg-name', 'change', e => { this.name = sfxSafeFileName(e.target.value) || ''; e.target.value = this.name; this._saveConfig(); });
        on('.rr-mg-folder', 'change', e => { this.folder = e.target.value; this._saveConfig(); });
        const showQuality = () => { const row = q('.rr-mg-quality-row'); if (row) row.hidden = this._lossless(); const label = q('.rr-mg-quality-label'); if (label) label.textContent = this._qualityLabel(); };
        on('.rr-mg-format', 'change', e => { this.format = e.target.value; showQuality(); this._saveConfig(); });
        on('.rr-mg-quality', 'input', e => { this.quality = Math.min(10, Math.max(1, Math.round(Number(e.target.value)))); showQuality(); this._saveConfigSoon(); });
        on('.rr-mg-takes', 'click', e => {
            const row = e.target.closest('[data-take]'); if (!row) return;
            const index = Number(row.dataset.take);
            if (e.target.closest('.rr-mg-take-cover-clear')) { this._setCover(this.takes[index], null); return; }
            if (e.target.closest('.rr-mg-take-cover')) { this._chooseCover(this.takes[index]); return; }
            if (e.target.closest('.rr-mg-take-remove')) { this.takes.splice(index, 1); if (this.picked >= this.takes.length) this.picked = this.takes.length - 1; this._stop(); this._writeTakeList(); this._renderTakes(); this._drawWave(); return; }
            this._pick(index); this._play(0);
        });
        // A picture dropped on a take is its album art.
        on('.rr-mg-takes', 'dragover', e => { if (e.target.closest('[data-take]') && [...(e.dataTransfer?.items || [])].some(i => i.kind === 'file')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
        on('.rr-mg-takes', 'drop', e => {
            const row = e.target.closest('[data-take]'), file = [...(e.dataTransfer?.files || [])].find(f => /^image\//.test(f.type));
            if (!row || !file) return;
            e.preventDefault();
            this._setCover(this.takes[Number(row.dataset.take)], file);
        });
        const wave = q('.rr-mg-wave');
        // Click to play from there.
        wave.addEventListener('pointerdown', e => {
            const looped = this._loopedTake(); if (!looped) return;
            const r = wave.getBoundingClientRect();
            this._play(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * looped.buffer.duration);
        }, { signal });
        this.root.querySelector('.rr-gen').addEventListener('keydown', e => {
            if (e.key === ' ' && !e.target.closest('textarea, input, select, button')) { e.preventDefault(); if (this._playing) this._stop(); else this._play(); }
        }, { signal });
        const sizes = setInterval(() => { if (this.root && this.root.isConnected && this._waveSize && Math.abs(wave.getBoundingClientRect().width - this._waveSize) > 1) this._drawWave(); }, 500);
        signal.addEventListener('abort', () => clearInterval(sizes));
    }

    // ── Models ────────────────────────────────────────────────────────────────
    async _download(modelId) {
        if (this._downloading) return;
        const bar = this.root.querySelector('.rr-mg-model-bar'), button = this.root.querySelector(`[data-get="${modelId}"]`);
        const { packs } = RRAudioEngine.needs(modelId);
        this._downloading = true; if (button) button.disabled = true; if (bar) bar.hidden = false;
        try {
            const total = packs.reduce((s, p) => s + RRForgeModels.status(p).missingBytes, 0);
            let before = 0;
            for (const pack of packs) {
                const size = RRForgeModels.status(pack).missingBytes;
                await RRForgeModels.download(pack, {
                    onProgress: p => {
                        const done = before + p.done;
                        if (bar) bar.querySelector('span').style.width = (100 * done / Math.max(1, total)).toFixed(1) + '%';
                        this._status(this._t('Downloading {name}: {a} of {b} MB', { name: this._modelInfo(modelId).title, a: Math.round(done / 1048576), b: Math.round(total / 1048576) }), true);
                    }
                });
                before += size;
            }
            this._status(this._t('{name} is ready.', { name: this._modelInfo(modelId).title }));
            this.model = modelId; this._saveConfig();
        } catch (error) {
            this._status(this._t('The download stopped: {error}', { error: error.message }));
        } finally {
            this._downloading = false;
            this._refreshModels();
        }
    }

    // ── Making music ──────────────────────────────────────────────────────────
    /** The request audio.cpp takes for the chosen model. */
    _request(seed) {
        const info = this._modelInfo(), prompt = this.prompt.trim(), mine = this.tune[info.id] || {};
        // A loop is cut from inside the take (after its opening, before its ending): the take is made half as long again.
        const seconds = this.loopMode === 'off' ? this.seconds : Math.round(this.seconds * 1.5 + 6);
        const fields = { text: prompt, duration_seconds: Math.min(info.maxSeconds, seconds), seed };
        const options = {};
        // Only what the user moved from the model's own setting is sent.
        for (const key of ['follow', 'wild']) if (info[key] && mine[key] !== undefined && mine[key] !== 50) options[info[key].option] = String(MusicGenerator.valueAt(mine[key], info[key]));
        if (this.model === 'yue2') {
            // YuE2: the lyrics are the words to sing, the description its style. An instrumental runs with its add-on,
            // which plans the music first (cot=full) and takes [instrumental] for lyrics (as its notes say).
            const style = this.bpm !== '' && !/\bbpm\b/i.test(prompt) ? `${prompt}, ${this.bpm} BPM` : prompt;
            const sung = !this.instrumental && this.lyrics.trim();
            const vocals = MG_VOCALS.find(v => v.id === this.vocals);
            options.style = sung && vocals && vocals.words && !/\b(vocals?|voice|singer|choir|duet)\b/i.test(style) ? `${style}, ${vocals.words}` : style;
            options.cot = sung ? 'off' : 'full';
            // Its length is how many musical tokens it may write: 25 a second (1500 made exactly 60.0 s, measured).
            // At least 90% of them, so short lyrics do not end the song early; the most it takes is 9000 (6 minutes).
            const tokens = Math.min(9000, Math.round(Math.min(info.maxSeconds * 1.5 + 6, seconds) * MusicGenerator.YUE2_TOKENS_PER_SECOND));
            options.semantic_max_tokens = String(tokens);
            options.semantic_min_tokens = String(Math.min(tokens, Math.max(200, Math.round(tokens * 0.9))));
            const words = sung ? this.lyrics : '[instrumental]';
            return { text: words, lyrics: words, seed, options };
        }
        if (info.request) {
            // The models added from audio.cpp main take their length as `duration_sec`.
            options.duration_sec = String(fields.duration_seconds);
            const sung = this._sings() && this.lyrics.trim();
            const style = this.bpm !== '' && !/\bbpm\b/i.test(prompt) ? `${prompt}, ${this.bpm} BPM` : prompt;
            const vocals = MG_VOCALS.find(v => v.id === this.vocals);
            const voiced = sung && vocals && vocals.words && !/\b(vocals?|voice|singer|choir|duet)\b/i.test(style) ? `${style}, ${vocals.words}` : style;
            if (info.request === 'magenta') return { text: style, seed, options };
            if (info.request === 'acemusic') { if (sung) options.lyrics = this.lyrics; return { text: sung ? voiced : `${style}, instrumental`, seed, options }; }
            // HeartMuLa: the lyrics with the description as its tags (songs only: _generate asks for lyrics first).
            if (info.request === 'heartmula') { options.tags = voiced; return { text: this.lyrics, lyrics: this.lyrics, seed, options }; }
            if (info.request === 'minimax') { options.lyrics = sung ? this.lyrics : '[instrumental]'; return { text: sung ? voiced : `${style}, instrumental`, seed, options }; }
        }
        if (this.model === 'sa3' || this.model === 'sa3m') {
            if (this.bpm !== '' && !/\bbpm\b/i.test(prompt)) fields.text = `${prompt}, ${this.bpm} BPM`;
            if (Object.keys(options).length) fields.options = options;
            return fields;
        }
        if (this.bpm !== '') options.bpm = String(this.bpm);
        if (this.keyscale) options.keyscale = this.keyscale;
        if (this.instrumental || !this.lyrics.trim()) fields.lyrics = '[Instrumental]';
        else {
            fields.lyrics = this.lyrics;
            options.use_cot_caption = 'false'; // keep the description as written for a sung track
            const vocals = MG_VOCALS.find(v => v.id === this.vocals);
            if (vocals && vocals.words && !/\b(vocals?|voice|singer|choir|duet)\b/i.test(prompt)) fields.text = `${prompt}, ${vocals.words}`;
        }
        if (Object.keys(options).length) fields.options = options;
        return fields;
    }
    /**
     * How long a take should take here: ms per second of music, learned from the takes made on this computer (per
     * model, card or processor), and the model's loading the first time in a session. Starting guesses are from the
     * desktop's RTX 5070 (YuE2 about 0.4 s a second on the card; the processor about eight times slower).
     */
    /** The engine's model for what is asked: YuE2's instrumental add-on when Instrumental is ticked. */
    _engineModel() { return this.model === 'yue2' && (this.instrumental || !this.lyrics.trim()) ? 'yue2i' : this.model; }
    _speeds() { try { return JSON.parse(localStorage.getItem('rr.musicGenerator.pace') || '{}'); } catch (_) { return {}; } }
    _expected(seconds, onCard) {
        const id = this._engineModel(), where = onCard ? 'card' : 'cpu', speeds = this._speeds();
        const guess = { sa3: 40, sa3m: 70, ace: 350, yue2: 300, yue2i: 600, mrt2: 470, mrt3: 540, acem: 700, hm: 900, mm3: 2700 }[id] || 200;
        const perSecond = speeds[`${id}:${where}`] || guess * (onCard ? 1 : 8);
        const loading = this._loadedModel === id ? 0 : speeds[`${id}:${where}:load`] ?? ({ sa3: 2000, sa3m: 3000, ace: 10000, yue2: 3000, yue2i: 4000 }[id] || 3000);
        return loading + perSecond * seconds;
    }
    /**
     * What a take teaches: its pace from a take whose model was already loaded (the whole time is the work), and the
     * loading from a session's first take, less that pace. (Subtracting a guessed load instead made the pace nearly
     * nothing when the load was quicker than the guess, and the next take's bar ran to 97% at once; 2026-12-12.)
     */
    _learnSpeed(ms, seconds, onCard, loaded) {
        if (!(seconds > 0)) return;
        const id = this._engineModel(), key = `${id}:${onCard ? 'card' : 'cpu'}`, speeds = this._speeds();
        const blend = (k, now) => { speeds[k] = speeds[k] !== undefined ? speeds[k] * 0.6 + now * 0.4 : now; };
        if (loaded) blend(key, Math.max(5, ms / seconds));
        else if (speeds[key] !== undefined) blend(`${key}:load`, Math.max(0, ms - speeds[key] * seconds));
        else blend(key, Math.max(5, ms / seconds)); // nothing known yet: the whole time, load and all, as the pace
        try { localStorage.setItem('rr.musicGenerator.pace', JSON.stringify(speeds)); } catch (_) { /* no storage */ }
    }
    /** Where the stage the engine reports puts a take, at least (YuE2: planning is most of the time). */
    static stageFloor(stage) {
        if (/^yue2\.vae_decode/.test(stage)) return 0.93;
        if (/^yue2\.nar\./.test(stage)) return 0.8;
        if (/^yue2\.semantic\.tokens/.test(stage)) return 0.72;
        if (/^stable_audio\.rf_dit/.test(stage)) return 0.85;
        if (/^stable_audio\.conditioner/.test(stage)) return 0.15;
        return 0;
    }
    _cancel() {
        if (!this._generating) return;
        this._cancelled = true;
        RRAudioEngine.cancel();
        this._status(this._t('Stopping…'), true);
    }
    async _generate() {
        if (this._generating) return;
        if (!this.prompt.trim()) { this._status(this._t('Describe the music first.')); return; }
        // Tags alone ([verse], [instrumental]) are no words to sing: it sang "[instrumental]" as nonsense.
        if (this._modelInfo().songsOnly && !this.lyrics.replace(/\[[^\]]*\]/g, '').trim()) { this._status(this._t('{name} always sings: write lyrics for it, or choose another model for an instrumental.', { name: this._modelInfo().title })); return; }
        if (!RRAudioEngine.supported(this.model)) { this._status(this._t('{name} does not run on this computer yet.', { name: this._modelInfo().title })); return; }
        if (RRAudioEngine.needs(this.model).packs.length) { this._status(this._t('Download {name} first (beside it in the Model list).', { name: this._modelInfo().title })); return; }

        const seed = this.seed === '' ? Math.floor(Math.random() * 2147483647) : this.seed;
        const button = this.root.querySelector('.rr-mg-generate'), request = this._request(seed);
        this._generating = true; this._cancelled = false;
        if (button) { button.textContent = this._t('Cancel'); button.classList.add('is-cancel'); }
        // How far along: the time against what takes have taken here, moved on by the engine's stage markers;
        // never full until it is done, and a note when it runs past the estimate.
        const outSeconds = request.duration_seconds || (request.options && request.options.semantic_max_tokens ? request.options.semantic_max_tokens / MusicGenerator.YUE2_TOKENS_PER_SECOND : 90);
        const engineModel = this._engineModel(), wasLoaded = this._loadedModel === engineModel;
        let onCard = true, expected = this._expected(outSeconds, onCard), shown = 0;
        const box = this.root.querySelector('.rr-mg-progress'), fill = box && box.querySelector('span');
        if (box) box.hidden = false;
        const started = performance.now(), logMark = RRAudioEngine.logMark ? RRAudioEngine.logMark() : 0;
        const tick = () => {
            const elapsed = performance.now() - started, s = Math.round(elapsed / 1000);
            const byTime = 1 - Math.exp(-2.2 * elapsed / Math.max(1000, expected)); // 89% at the estimate, then creeping
            // (after a fallback, `expected` includes the time already spent, so the bar resumes from that share of it)
            shown = Math.max(shown, Math.min(0.97, Math.max(byTime, MusicGenerator.stageFloor(RRAudioEngine.stage(logMark)))));
            if (fill) fill.style.width = (100 * shown).toFixed(1) + '%';
            const left = Math.round((expected - elapsed) / 1000), where = onCard ? '' : ' ' + this._t('(on the processor: the graphics card had no room)');
            this._status((left > 1 ? this._t('Making music… {s} s, about {left} s left', { s, left }) : this._t('Making music… {s} s, nearly done', { s })) + where, true);
        };
        const timer = setInterval(tick, 400); tick();
        try {
            const { wav, backend, cardFailed } = await RRAudioEngine.run(engineModel, request, {
                // On the processor the take starts over at its pace: the bar too (it had run on at the card's and then
                // sat at 91% for a minute).
                onFallback: () => { onCard = false; expected = (performance.now() - started) + this._expected(outSeconds, false); shown = 0; }
            });
            this._loadedModel = engineModel;
            this._audio = this._audio || new AudioContext();
            const buffer = await this._audio.decodeAudioData(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength));
            const ms = Math.round(performance.now() - started);
            const take = { id: 'take-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), buffer, model: this.model, prompt: this.prompt.trim(), seed, seconds: buffer.duration, ms, backend };
            this.takes.unshift(take);
            this.takes.length = Math.min(this.takes.length, MG_MAX_TAKES);
            this._pick(0);
            this._storeTake(take);
            this._learnSpeed(ms, buffer.duration, backend !== 'cpu', wasLoaded);
            let note = this._t('Made {s} s of music in {t} s on the {where}.', { s: buffer.duration.toFixed(0), t: (ms / 1000).toFixed(1), where: this._t(backend === 'cpu' ? 'processor' : 'graphics card') });
            const looped = this.loopMode === 'off' ? null : this._loopedTake();
            if (looped && looped.found) note += ' ' + this._t('Seamless loop: {s} s, {bars} bars at {bpm} BPM.', { s: ((looped.found.end - looped.found.start) / buffer.sampleRate).toFixed(1), bars: looped.found.bars, bpm: Math.round(looped.found.bpm) });
            else if (looped) note += ' ' + this._t('No steady stretch to loop: its end is blended into its start instead.');
            if (cardFailed === 'memory') note += ' ' + this._t('The graphics card had too little free memory for {name}, so the processor made it, more slowly. Closing programs that use the card (another editor, a game) gives it the room.', { name: this._modelInfo().title });
            // The same seed with the same description and settings makes the same track (owner thought the model had few to give).
            if (this.seed !== '') note += ' ' + this._t('Seed {seed} is set, so Generate makes this same track again; empty the Seed box for a new one each time.', { seed: this.seed });
            this._status(note);
            this._play(0);
        } catch (error) {
            this._loadedModel = null;
            if (this._cancelled) this._status(this._t('Stopped. Nothing was made.'));
            else { console.error('[MusicGenerator] generate', error); this._status(this._t('Could not make music: {error}', { error: error.message })); }
        } finally {
            clearInterval(timer);
            if (box) box.hidden = true; if (fill) fill.style.width = '0%';
            this._generating = false; this._cancelled = false;
            if (button && button.isConnected) { button.textContent = this._t('Generate'); button.classList.remove('is-cancel'); }
        }
    }
    _pick(index) {
        this.picked = index; this.head = 0;
        this._renderTakes(); this._drawWave();
    }
    _renderTakes() {
        const box = this.root && this.root.querySelector('.rr-mg-takes'); if (!box) return;
        const esc = rrEscapeHtml, t = s => esc(this._t(s));
        const count = this.root.querySelector('.rr-mg-takes-count'); if (count) count.textContent = this.takes.length ? String(this.takes.length) : '';
        const chip = (text, cls = '') => `<span class="rr-mg-chip${cls}">${esc(text)}</span>`;
        box.innerHTML = this.takes.length ? this.takes.map((take, i) => `
            <div class="rr-mg-take${i === this.picked ? ' is-on' : ''}" data-take="${i}">
                <span class="rr-mg-take-play" aria-hidden="true">${SFX_ICONS.play}</span>
                <div class="rr-mg-take-main">
                    <div class="rr-mg-take-text">${esc(take.prompt)}</div>
                    <div class="rr-mg-take-meta">${chip(this._modelInfo(take.model).title, ' is-model')}${chip(mgTime(take.seconds))}${take.seed !== null ? chip(`${this._t('seed')} ${take.seed}`) : ''}${take.ms ? chip(`${(take.ms / 1000).toFixed(1)} s`) : ''}</div>
                </div>
                <span class="rr-mg-take-cover${take.cover ? ' has-art' : ''}" role="button" tabindex="0" title="${t(take.cover ? 'Album art: click to choose another picture, or drop one here' : 'Add album art: click to choose a picture (PNG, JPEG or WebP), or drop one here. OGG, FLAC and MP3 files carry it.')}">${take.cover ? `<img src="${take.cover.url}" alt="">` : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>'}${take.cover ? `<button class="rr-mg-take-cover-clear" title="${t('Remove the album art')}" aria-label="${t('Remove the album art')}"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : ''}</span>
                <button class="rr-mg-take-remove" title="${t('Remove this take')}" aria-label="${t('Remove this take')}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
            </div>`).join('') : `<div class="rr-mg-empty">${t('Pick a style or describe the music, then Generate.')}</div>`;
    }

    /** The description, tempo, length and key as a style of the user's own, named by them. */
    async _keepStyle() {
        if (!this.prompt.trim()) { this._status(this._t('Describe the music first.')); return; }
        if (!this._requireProjectPath()) return;
        const name = await RRDialog.prompt(this._t('Name the style:'), { title: this._dialogTitle(), value: '' });
        const clean = String(name || '').trim().slice(0, 60); if (!clean) return;
        const existing = this.myStyles.find(s => s.name.toLowerCase() === clean.toLowerCase());
        const style = { id: existing ? existing.id : 'my-' + Date.now().toString(36), name: clean, prompt: this.prompt.trim(), bpm: this.bpm, seconds: this.seconds, keyscale: this.keyscale };
        if (existing) Object.assign(existing, style); else this.myStyles.unshift(style);
        this.myStyles.length = Math.min(this.myStyles.length, MG_MAX_STYLES);
        this.styleId = style.id; this.search = '';
        this._saveStyles(); this._saveConfig();
        const search = this.root.querySelector('.rr-mg-search'); if (search) search.value = '';
        this.root.querySelector('.rr-mg-styles').innerHTML = this._renderStyles();
        this._status(this._t('Kept as a style: {name}', { name: clean }));
    }

    // ── Playing ───────────────────────────────────────────────────────────────
    /** Where the chosen take loops seamlessly (RRLoopFinder), found once per take and tempo. */
    _loopPoints(take) {
        const key = `${this.bpm}:${this.seconds}`;
        if (take.loopKey !== key) {
            const b = take.buffer, channels = []; for (let c = 0; c < b.numberOfChannels; c++) channels.push(b.getChannelData(c));
            take.loopPoints = window.RRLoopFinder ? window.RRLoopFinder.find(channels, b.sampleRate, { bpm: this.bpm === '' ? 0 : this.bpm, seconds: this.seconds }) : null;
            take.loopKey = key;
        }
        return take.loopPoints;
    }
    /**
     * The chosen take as heard and saved: `{ buffer, start, end, loops, found }` (seconds). Seamless loop: only the
     * stretch where the end leads back into the start (RRLoopFinder), its last 30 ms blended into what came just before
     * the start, so the jump is the music going on. With intro: the take from its beginning to the loop's end, looping
     * back to the loop's start. When no loop is found (a take too short or with no steady part), the end is
     * cross-faded into the start (LOOP_FADE seconds).
     */
    _loopedTake() {
        const take = this.takes[this.picked]; if (!take) return null;
        const b = take.buffer, rate = b.sampleRate;
        if (take.finished) {
            const end = Math.min(take.finished.end, b.length), start = Math.min(take.finished.start, end - 1);
            return { buffer: b, start: start / rate, end: end / rate, loops: take.finished.loops, startSample: start, endSample: end, finished: true };
        }
        if (this.loopMode === 'off') return { buffer: b, start: 0, end: b.duration, loops: false };
        const points = this._loopPoints(take), intro = this.loopMode === 'intro';
        const key = `${this.loopMode}:${take.loopKey}`;
        if (take.looped && take.loopedKey === key) return take.looped;
        let out, S, E;
        if (points) {
            ({ start: S, end: E } = points);
            const f = Math.min(Math.round(rate * 0.03), S), from = intro ? 0 : S;
            out = new AudioBuffer({ length: E - from, sampleRate: rate, numberOfChannels: b.numberOfChannels });
            for (let c = 0; c < b.numberOfChannels; c++) {
                const src = b.getChannelData(c), dst = out.getChannelData(c);
                dst.set(src.subarray(from, E));
                for (let i = 0; i < f; i++) { const k = i / f; dst[E - from - f + i] = src[E - f + i] * (1 - k) + src[S - f + i] * k; }
            }
            if (!intro) { E -= S; S = 0; }
        } else {
            const fade = Math.min(Math.floor(rate * MusicGenerator.LOOP_FADE), Math.floor(b.length / 3));
            S = 0; E = b.length - fade;
            out = new AudioBuffer({ length: E, sampleRate: rate, numberOfChannels: b.numberOfChannels });
            for (let c = 0; c < b.numberOfChannels; c++) {
                const src = b.getChannelData(c), dst = out.getChannelData(c);
                dst.set(src.subarray(0, E));
                for (let i = 0; i < fade; i++) { const k = i / fade; dst[i] = src[i] * Math.sin(k * Math.PI / 2) + src[E + i] * Math.cos(k * Math.PI / 2); }
            }
        }
        take.looped = { buffer: out, start: S / rate, end: E / rate, loops: true, startSample: S, endSample: E, found: points };
        take.loopedKey = key;
        return take.looped;
    }
    _playBuffer() { const looped = this._loopedTake(); return looped ? looped.buffer : null; }
    async _play(from) {
        this._stop();
        const looped = this._loopedTake(); if (!looped) { this._status(this._t('Generate a take first.')); return; }
        const buffer = looped.buffer;
        this._audio = this._audio || new AudioContext();
        if (this._audio.state === 'suspended') await this._audio.resume().catch(() => {});
        let offset = from === undefined ? this.head : from;
        if (offset >= buffer.duration - 0.02) offset = 0;
        // A take finished, or a voice made, after the tool was left: not played over the next tool.
        if (!this._shown) return;
        const node = this._audio.createBufferSource(); node.buffer = buffer; node.connect(this._audio.destination);
        // Repeat: a looping track goes round its loop (the intro once); any other, round the whole take.
        if (this.repeat) { node.loop = true; if (looped.loops) { node.loopStart = looped.start; node.loopEnd = looped.end; } }
        const playing = { node, offset, startedAt: this._audio.currentTime, duration: buffer.duration, looped };
        node.onended = () => { if (this._playing === playing) { this._playing = null; this.head = 0; this._drawOverlay(); } };
        node.start(0, offset);
        this._playing = playing;
        const tick = () => {
            if (this._playing !== playing) return;
            this.head = this._headAt(playing);
            this._drawOverlay();
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }
    _stop() {
        const playing = this._playing; this._playing = null;
        if (!playing) return;
        try { playing.node.stop(); } catch (e) { /* stopped */ }
        this.head = this._headAt(playing);
        this._drawOverlay();
    }
    /** Where in the take a playing source is: past the loop's end it is back in the loop. */
    _headAt(playing) {
        const t = playing.offset + this._audio.currentTime - playing.startedAt, { looped } = playing;
        if (!playing.node.loop) return Math.min(playing.duration, t);
        if (!looped.loops) return t % playing.duration;
        if (t < looped.end) return t;
        return looped.start + (t - looped.start) % (looped.end - looped.start);
    }

    // ── The waveform ──────────────────────────────────────────────────────────
    _drawWave() {
        const canvas = this.root && this.root.querySelector('.rr-mg-wave'); if (!canvas) return;
        const box = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
        const w = Math.max(120, Math.round(box.width || 900)), h = Math.max(60, Math.round(box.height || 110));
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); this._waveSize = box.width;
        const cache = document.createElement('canvas'); cache.width = canvas.width; cache.height = canvas.height;
        const g = cache.getContext('2d'), css = getComputedStyle(this.root), ruler = 16, mid = (h - ruler) / 2;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = css.getPropertyValue('--color-surface-sunken').trim() || 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, w, h);
        const muted = css.getPropertyValue('--color-text-muted').trim() || '#888', buffer = this._playBuffer();
        if (!buffer) {
            g.fillStyle = muted; g.font = '12px sans-serif'; g.textAlign = 'center'; g.fillText(this._t('No take yet'), w / 2, h / 2 + 4);
        } else {
            const data = buffer.getChannelData(0), per = data.length / (w * dpr);
            g.fillStyle = css.getPropertyValue('--color-accent').trim() || '#d4af37';
            for (let x = 0; x < w * dpr; x++) {
                let lo = 0, hi = 0;
                for (let i = Math.floor(x * per), end = Math.min(data.length, Math.floor((x + 1) * per) + 1); i < end; i += 4) { const v = data[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
                g.fillRect(x / dpr, mid - hi * mid, 1 / dpr, Math.max(1 / dpr, (hi - lo) * mid));
            }
            const seconds = buffer.duration, { step, label, text } = rrWaveRuler(seconds, w);
            g.fillStyle = css.getPropertyValue('--color-bg-panel').trim() || '#222'; g.fillRect(0, h - ruler, w, ruler);
            g.strokeStyle = muted; g.fillStyle = muted; g.font = '10px sans-serif'; g.textAlign = 'left';
            for (let k = 0; k * step <= seconds + 1e-6; k++) {
                const s = k * step, x = Math.round(s / seconds * (w - 1)) + 0.5, major = Math.abs(s / label - Math.round(s / label)) < 1e-6;
                g.beginPath(); g.moveTo(x, h - ruler); g.lineTo(x, h - ruler + (major ? 7 : 4)); g.stroke();
                if (major && x < w - 30) g.fillText(text(s), x + 2, h - 3);
            }
        }
        this._waveCache = { canvas: cache, w, h, dpr };
        this._drawOverlay();
    }
    _drawOverlay() {
        const canvas = this.root && this.root.querySelector('.rr-mg-wave'), cache = this._waveCache; if (!canvas || !cache) return;
        const g = canvas.getContext('2d'), buffer = this._playBuffer();
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.drawImage(cache.canvas, 0, 0);
        const time = this.root.querySelector('.rr-mg-time');
        if (!buffer) { if (time) time.textContent = ''; return; }
        g.setTransform(cache.dpr, 0, 0, cache.dpr, 0, 0);
        const css = getComputedStyle(this.root);
        if (this.loopMode === 'intro' && this._loopedTake().start > 0) {
            // The loop point: the opening before it plays once, shaded.
            const from = this._loopedTake().start;
            const lx = Math.round(from / buffer.duration * cache.w) + 0.5;
            g.fillStyle = 'rgba(0, 0, 0, 0.35)'; g.fillRect(0, 0, lx, cache.h - 16);
            g.strokeStyle = css.getPropertyValue('--color-success').trim() || '#5c5'; g.lineWidth = 2; g.setLineDash([5, 3]);
            g.beginPath(); g.moveTo(lx, 0); g.lineTo(lx, cache.h - 16); g.stroke(); g.setLineDash([]);
            g.fillStyle = g.strokeStyle; g.beginPath(); g.moveTo(lx - 6, 0); g.lineTo(lx + 6, 0); g.lineTo(lx, 8); g.closePath(); g.fill();
            const label = this._t('Loop from here'); g.font = '11px sans-serif'; g.textAlign = 'left';
            const tw = g.measureText(label).width, tx = Math.min(lx + 8, cache.w - tw - 12);
            g.fillStyle = css.getPropertyValue('--color-bg-panel').trim() || '#222'; g.fillRect(tx - 4, 2, tw + 8, 16);
            g.fillStyle = css.getPropertyValue('--color-text').trim() || '#eee'; g.fillText(label, tx, 14);
        }
        const px = Math.round(this.head / buffer.duration * cache.w) + 0.5;
        g.strokeStyle = css.getPropertyValue('--color-accent-bright').trim() || '#fff'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(px, 0); g.lineTo(px, cache.h - 16); g.stroke();
        if (time) time.textContent = `${mgTime(this.head)} / ${mgTime(buffer.duration)}`;
    }

    // ── Saving ────────────────────────────────────────────────────────────────
    async _save(anywhere) {
        const projectPath = this._requireProjectPath(); if (!projectPath) return;
        const looped = this._loopedTake(); if (!looped) { this._status(this._t('Generate a take first.')); return; }
        const buffer = looped.buffer, style = this._style(this.styleId);
        // The loop where the game reads it (FLAC and OGG comments, a WAV sampler chunk); MP3 carries none, and loops whole.
        const loop = looped.loops && looped.startSample > 0 ? { start: looped.startSample, length: looped.endSample - looped.startSample } : null;
        const name = sfxSafeFileName(this.name) || sfxSafeFileName(style ? style.name : '') || 'Music';
        const exporter = window.RRAudioExport;
        let format = (exporter ? exporter.FORMATS : []).find(f => f.id === this.format) || { id: 'wav', extension: '.wav' }, data;
        try {
            let lame = null;
            if (format.id === 'mp3') lame = exporter.loadLame(typeof require === 'function' ? require : null);
            const cover = this._coverBytes(this.takes[this.picked]);
            try { data = await exporter.encode(buffer, format.id, this.quality, lame, loop, cover); }
            catch (e) { if (format.id !== 'ogg') throw e; format = exporter.FORMATS.find(f => f.id === 'wav'); data = await exporter.encode(buffer, 'wav', this.quality, null, loop); }
        } catch (error) { RRDialog.alert(`${this._t('Failed to encode:')} ${error.message}`, { title: this._dialogTitle(), kind: 'error' }); return; }
        const fs = require('fs'), path = require('path'), file = name + format.extension, dir = path.join(projectPath, 'audio', this.folder);
        const write = target => {
            try {
                fs.mkdirSync(path.dirname(target), { recursive: true });
                sfxWriteFileAtomicSync(fs, target, Buffer.from(data));
                const inProject = path.relative(projectPath, target);
                this._status(`${this._t('Saved:')} ${inProject.startsWith('..') ? target : inProject.split(path.sep).join('/')}` + (loop && format.id === 'mp3' ? ' ' + this._t('(MP3 cannot hold a loop point: the game loops it from the start. Use OGG or FLAC for an intro.)') : ''));
                window.RRAchievements?.earn?.('FORGE_SOUND');
            } catch (error) { RRDialog.alert(`${this._t('Failed to save:')} ${error.message}`, { title: this._dialogTitle(), kind: 'error' }); }
        };
        if (!anywhere) {
            const target = path.join(dir, file);
            if (fs.existsSync(target) && !(await RRDialog.confirm(this._t('Overwrite existing file {name}?', { name: file }), { title: this._dialogTitle(), ok: this._t('Overwrite'), kind: 'warning' }))) return;
            write(target);
            return;
        }
        RRForgeSaveAs.pick(file, this._lastSaveDir || dir, format.extension, target => { this._lastSaveDir = path.dirname(target); write(target); });
    }

    // ── Album art ─────────────────────────────────────────────────────────────
    /** Show `cover` ({ file, width, height }) on `take` from its JPEG bytes. */
    _showCover(take, cover, bytes) {
        if (take.cover && take.cover.url) URL.revokeObjectURL(take.cover.url);
        take.cover = cover ? Object.assign({}, cover, { url: URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) }) : null;
    }
    /** The take's album art for a saved file: { bytes, mime, width, height }, or null. */
    _coverBytes(take) {
        if (!take || !take.cover) return null;
        try { return { bytes: new Uint8Array(require('fs').readFileSync(this._dir('takes', take.cover.file))), mime: 'image/jpeg', width: take.cover.width, height: take.cover.height }; }
        catch (e) { console.warn('[MusicGenerator] album art', e); return null; }
    }
    _chooseCover(take) {
        if (!take) return;
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/bmp';
        input.addEventListener('change', () => { if (input.files && input.files[0]) this._setCover(take, input.files[0]); }, { once: true });
        input.click();
    }
    /**
     * A picture as the take's album art (null removes it): made a JPEG of at most MG_COVER_MAX on its longest side,
     * kept beside the take in takes/, and written into what Save to Project and Save As make (OGG, FLAC, MP3).
     */
    async _setCover(take, file) {
        if (!take) return;
        const fs = require('fs');
        if (!file) { this._showCover(take, null); this._writeTakeList(); this._renderTakes(); this._status(this._t('Album art removed.')); return; }
        try {
            const bitmap = await createImageBitmap(file);
            const scale = Math.min(1, MG_COVER_MAX / Math.max(bitmap.width, bitmap.height));
            const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
            const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
            const g = canvas.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, width, height); g.drawImage(bitmap, 0, 0, width, height);
            bitmap.close && bitmap.close();
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const name = take.id + '.jpg';
            fs.mkdirSync(this._dir('takes'), { recursive: true });
            sfxWriteFileAtomicSync(fs, this._dir('takes', name), Buffer.from(bytes));
            this._showCover(take, { file: name, width, height }, bytes);
            this._writeTakeList(); this._renderTakes();
            this._status(this._t('Album art set ({w} × {h}). Saved OGG, FLAC and MP3 files carry it; WAV has no place for it.', { w: width, h: height }));
        } catch (error) { console.error('[MusicGenerator] album art', error); this._status(this._t('That picture could not be read: {error}', { error: error.message })); }
    }

    // ── Kept pieces (Save Music, Open; the Steam Workshop's Music) ─────────────
    /** The chosen take's settings as a piece keeps them; `audio` names its FLAC in audio/. */
    designRecipe(take = this.takes[this.picked]) {
        const model = take ? take.model : this.model;
        return mgCleanRecipe({ model, prompt: take ? take.prompt : this.prompt, lyrics: this.lyrics, instrumental: this.instrumental, vocals: this.vocals,
            seconds: this.seconds, bpm: this.bpm === '' ? null : this.bpm, keyscale: this.keyscale, seed: take ? take.seed : null, loopMode: this.loopMode,
            tune: this.tune[model] || {}, audio: take ? take.id + '.flac' : '', cover: take && take.cover ? take.cover.file : '',
            coverSize: take && take.cover ? { width: take.cover.width, height: take.cover.height } : null });
    }
    /** The piece's picture: the take's waveform, the accent's note over it. */
    async _designPicture(take) {
        const size = 256, canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
        const g = canvas.getContext('2d');
        if (take.cover) {
            // The album art, filling the square (cut to its middle).
            const bitmap = await createImageBitmap(new Blob([require('fs').readFileSync(this._dir('takes', take.cover.file))], { type: 'image/jpeg' }));
            const s = Math.min(bitmap.width, bitmap.height);
            g.drawImage(bitmap, (bitmap.width - s) / 2, (bitmap.height - s) / 2, s, s, 0, 0, size, size);
            return Buffer.from(canvas.toDataURL('image/png').split(',')[1], 'base64');
        }
        g.fillStyle = '#15171c'; g.fillRect(0, 0, size, size);
        if (typeof sfxDrawPicture === 'function') { const pic = document.createElement('canvas'); pic.width = pic.height = size; sfxDrawPicture(pic.getContext('2d'), take.buffer.getChannelData(0)); g.globalAlpha = 0.6; g.drawImage(pic, 0, 0); g.globalAlpha = 1; }
        g.strokeStyle = '#d4af37'; g.fillStyle = '#d4af37'; g.lineWidth = 10; g.lineCap = 'round';
        g.beginPath(); g.moveTo(104, 172); g.lineTo(104, 74); g.lineTo(176, 60); g.lineTo(176, 156); g.stroke();
        g.beginPath(); g.arc(88, 174, 20, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(160, 158, 20, 0, Math.PI * 2); g.fill();
        return Buffer.from(canvas.toDataURL('image/png').split(',')[1], 'base64');
    }
    /** Keep the chosen take and its settings as a piece (forge/music_generator/designs, its FLAC in audio/). */
    async saveDesign() {
        if (!this._requireProjectPath()) return false;
        const take = this.takes[this.picked]; if (!take) { this._status(this._t('Generate a take first.')); return false; }
        const t = (s, v) => this._t(s, v), fs = require('fs'), path = require('path');
        let name = RRForgeDesigns.folderName(this.name);
        if (!name) {
            const style = this._style(this.styleId);
            name = RRForgeDesigns.folderName(await RRDialog.prompt(this._t('Name this music:'), { title: this._t('Save Music'), value: style ? this._t(style.name) : this._t('MyTrack') }));
            if (!name) return false;
            this.name = name; const input = this.root && this.root.querySelector('.rr-mg-name'); if (input) input.value = name;
            this._saveConfig();
        }
        const group = this.designGroup || '', recipe = this.designRecipe(take);
        try {
            // The track as Save to Project makes it (the loop cut, its loop points and album art written in), lossless,
            // under a name of its own: what is kept never changes, and a piece saved again gets a new file.
            const looped = this._loopedTake();
            const stem = take.id.slice(0, 26) + '-' + Date.now().toString(36);
            recipe.audio = stem + '.flac';
            recipe.track = looped.loops ? { loops: true, start: looped.startSample, end: looped.endSample } : { loops: false, start: 0, end: looped.buffer.length };
            const loop = looped.loops && looped.startSample > 0 ? { start: looped.startSample, length: looped.endSample - looped.startSample } : null;
            const bytes = Buffer.from(await RRAudioExport.encodeOffThread(looped.buffer, 'flac', loop, this._coverBytes(take)));
            fs.mkdirSync(this._dir('audio'), { recursive: true });
            sfxWriteFileAtomicSync(fs, this._dir('audio', recipe.audio), bytes);
            if (recipe.cover) { recipe.cover = stem + '.jpg'; fs.copyFileSync(this._dir('takes', take.cover.file), this._dir('audio', recipe.cover)); }
            let picture = null; try { picture = await this._designPicture(take); } catch (e) { console.warn('[MusicGenerator] picture', e); }
            const kept = await RRForgeDesigns.save(this._designsDir(), group, name, { builder: 'music', version: MG_DESIGN_VERSION, recipe }, picture, this._openedDesign, t);
            if (!kept) return false;
            this._openedDesign = { group, name };
            if (this.root) RRForgeDesigns.renderGroups(this.root.querySelector('.rr-mg-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
            this._sweepAudio();
            this._status(this._t('Music {name} saved. Open brings it back; the Steam Workshop can share it.', { name }));
            return true;
        } catch (error) { console.error('[MusicGenerator] save music', error); this._status(this._t('{name} could not be saved.', { name })); return false; }
    }
    /** Every kept piece's recipe (loose and one level of groups). */
    _keptRecipes() {
        const fs = require('fs'), path = require('path'), base = this._designsDir(), out = [];
        const scan = dir => { try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory() && dir === base) scan(path.join(dir, e.name));
            else if (e.isFile() && /\.json$/i.test(e.name)) { try { out.push(JSON.parse(fs.readFileSync(path.join(dir, e.name), 'utf8')).recipe || {}); } catch (_) { /* not a piece */ } }
        } } catch (_) { /* none yet */ } };
        if (base) scan(base);
        return out;
    }
    /** A kept take's FLAC no piece names any more (removed or saved over) is deleted. */
    _sweepAudio() {
        const fs = require('fs'), dir = this._dir('audio'); if (!dir || !fs.existsSync(dir)) return;
        const used = new Set(this._keptRecipes().flatMap(r => [r.audio, r.cover]));
        try { for (const f of fs.readdirSync(dir)) if ((MG_AUDIO_NAME.test(f) || MG_COVER_NAME.test(f)) && !used.has(f)) fs.rmSync(require('path').join(dir, f), { force: true }); } catch (e) { console.warn('[MusicGenerator] audio sweep', e); }
    }
    /** Open the piece `name` of `group` ('' for none): its settings, and its take first in Takes. Public: the Workshop calls it. */
    async openDesign(group, name) {
        group = typeof group === 'string' ? group : '';
        const plain = v => typeof v === 'string' && v === RRForgeDesigns.folderName(v) && v !== '.' && v !== '..';
        try {
            const dir = this._designsDir();
            if (!dir || (group && !plain(group)) || !plain(name) || !name) throw new Error('no such piece');
            const data = RRForgeDesigns.read(dir, group, name);
            if (!data || typeof data !== 'object' || data.builder !== 'music') throw new Error('not a piece of music');
            const r = mgCleanRecipe(data.recipe);
            if (r.model) { this.model = r.model; Object.assign(this.tune[r.model], r.tune); }
            Object.assign(this, { prompt: r.prompt, lyrics: r.lyrics, instrumental: r.instrumental, vocals: r.vocals, keyscale: r.keyscale, loopMode: r.loopMode, styleId: '', name, designGroup: group, _openedDesign: { group, name } });
            if (r.seconds !== null) this.seconds = r.seconds;
            this.bpm = r.bpm === null ? '' : r.bpm;
            let note = this._t('Opened {name}.', { name });
            const file = r.audio && this._dir('audio', r.audio), fs = require('fs');
            if (file && fs.existsSync(file)) {
                const id = r.audio.replace(/\.flac$/, '');
                if (r.track) note += ' ' + this._t('This is the track as it was made. Generate makes a new one from the same description.');
                let index = this.takes.findIndex(take => take.id === id);
                if (index < 0) {
                    const bytes = fs.readFileSync(file);
                    this._audio = this._audio || new AudioContext();
                    const buffer = await this._audio.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
                    const take = { id, buffer, model: r.model || this.model, prompt: r.prompt, seed: r.seed, seconds: buffer.duration, ms: 0, backend: '', finished: r.track };
                    const art = r.cover && this._dir('audio', r.cover);
                    if (art && fs.existsSync(art)) {
                        const cover = id + '.jpg', artBytes = fs.readFileSync(art);
                        fs.mkdirSync(this._dir('takes'), { recursive: true }); fs.writeFileSync(this._dir('takes', cover), artBytes);
                        this._showCover(take, { file: cover, width: r.coverSize ? r.coverSize.width : 0, height: r.coverSize ? r.coverSize.height : 0 }, artBytes);
                    }
                    this.takes.unshift(take); this.takes.length = Math.min(this.takes.length, MG_MAX_TAKES);
                    this._storeTake(take); index = 0;
                }
                this.picked = index; this.head = 0;
            } else note += ' ' + this._t('Its music is missing: Generate makes it again{seed}.', { seed: r.seed !== null ? ' ' + this._t('(seed {seed})', { seed: r.seed }) : '' });
            if (r.seed !== null && !(file && fs.existsSync(file))) this.seed = r.seed;
            this._saveConfig();
            if (this.root && this.root.querySelector('.rr-mg')) this._render();
            this._status(note);
            return true;
        } catch (error) { console.error('[MusicGenerator] open music', error); this._status(this._t('{name} could not be opened.', { name: String(name || '') })); return false; }
    }
    _showGallery() {
        const box = this.root && this.root.querySelector('.rr-c3d-gallery');
        if (!box || !this._requireProjectPath()) return;
        const t = (s, v) => this._t(s, v);
        box.innerHTML = `<div class="rr-c3d-gallery-head"><span>${rrEscapeHtml(this._t('Open saved music'))}</span><button class="rr-c3d-remove" data-close title="${rrEscapeHtml(this._t('Close'))}">✕</button></div>
            <div class="rr-c3d-gallery-scroll">${RRForgeDesigns.gallery(this._designsDir(), null, { noDesigns: this._t('No music kept yet. Save Music keeps the chosen take and its settings here.') }, t)}</div>`;
        box.hidden = false;
        if (this._closeGallery) this._closeGallery();
        const close = () => { box.hidden = true; document.removeEventListener('keydown', onKey, true); if (this._closeGallery === close) this._closeGallery = null; };
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        document.addEventListener('keydown', onKey, true);
        this._closeGallery = close;
        box.onclick = e => {
            if (e.target.closest('[data-close]')) { close(); return; }
            const remove = e.target.closest('[data-delete]');
            if (remove) { RRForgeDesigns.remove(this._designsDir(), remove.dataset.group || '', remove.dataset.delete, t).then(done => { if (done) { this._sweepAudio(); this._showGallery(); } }); return; }
            const card = e.target.closest('.rr-c3d-saved');
            if (!card || card.dataset.kind !== 'design') return;
            close();
            this.openDesign(card.dataset.group || '', card.dataset.name);
        };
    }

    /** Whether the chosen format keeps everything (no quality to choose). */
    _lossless() { return this.format === 'wav' || this.format === 'flac'; }
    /** What the quality step means for the chosen format: as the Sound Effect Generator shows it. */
    _qualityLabel() {
        const exporter = window.RRAudioExport;
        if (!exporter || this._lossless()) return this._t('lossless');
        return `${this.quality}/10 · ${exporter.bitrateFor(this.format, this.quality)} kbps`;
    }
    _status(text, keep) {
        const box = this.root && this.root.querySelector('.rr-mg-status'); if (box) box.textContent = text;
        const footer = this.root && this.root.querySelector('.rr-sfx-save-status');
        if (footer) { footer.textContent = text; footer.style.opacity = '1'; clearTimeout(this._saveStatusTimer); if (!keep) this._saveStatusTimer = setTimeout(() => { footer.style.opacity = '0'; }, 5000); }
    }
}
/** Seconds cross-faded where a loop joins. */
MusicGenerator.LOOP_FADE = 2;
MusicGenerator.MODELS = MG_MODELS;
MusicGenerator.STYLES = MG_STYLES;
MusicGenerator.VOCALS = MG_VOCALS;
MusicGenerator.LOOPS = MG_LOOPS;
/** YuE2 writes 25 musical tokens a second of audio. */
MusicGenerator.YUE2_TOKENS_PER_SECOND = 25;

window.MusicGenerator = MusicGenerator;
