/*
 * Voiceover Studio (Forge): a line of dialogue from the microphone, a sound file or text to speech, made into another
 * voice (RRVoiceDSP: pitch and size apart, speed, expression, colour; then tone and space on the Web Audio graph),
 * and saved into the project's audio, anywhere on disk, or as a voice (a recipe) to use again and share.
 *
 * Project data: forge/voiceover_studio/
 *   config.json       the voice, the script, the speaker and the save choices
 *   take.wav          the last take, so the tool opens with it
 *   designs/          voices kept with Save Voice (RRForgeDesigns; the Steam Workshop's "Voice" kind)
 */
const VO_DESIGN_VERSION = 1;
const VO_PICTURE_SIZE = 256;
const VO_FOLDERS = [{ id: 'se', label: 'SE' }, { id: 'me', label: 'ME' }, { id: 'bgs', label: 'BGS' }, { id: 'bgm', label: 'BGM' }];
/**
 * The text-to-speech models, as the picker lists them: neither comes with the editor; each is downloaded the first time
 * it is wanted (ForgeModels packs `voice-omni` and `speech`; owner, 2026-12-16).
 */
const VO_ENGINES = [
    { id: 'omni', title: 'OmniVoice', pack: 'voice-omni', note: 'Natural voices you describe in words, in 600+ languages. Runs in the Forge\'s audio engine.' },
    { id: 'kokoro', title: 'Kokoro', pack: 'speech', note: 'Quick and small: 54 voices, nine languages, on any computer.' }
];
/** The model the picker marks Recommended (owner, 2026-12-16). */
const VO_RECOMMENDED = 'omni';
/**
 * The voice changers (Record, Sound File): a line re-voiced, its timing and feeling kept. Picked from a list as the
 * voice models are, so more can join it (owner, 2026-12-16: "keep things consistent").
 */
const VO_CHANGERS = [
    { id: 'mio', title: 'MioCodec', pack: 'voice-mio', note: 'Your line in another voice, your timing and feeling kept. Small and quick, on any computer.' },
    // Accents (owner, 2026-12-16): no voice changer could change an accent and keep the delivery; IndexTTS saying the
    // line again, the recording guiding its feeling, was the one the owner chose by ear. Its words come from Cohere Transcribe.
    { id: 'itts', title: 'IndexTTS 2.5', pack: 'voice-itts', extra: ['asr'], note: 'Says your line again in the chosen voice and accent, your recording guiding its feeling. English, Chinese, Japanese, Spanish and Arabic.' }
];
/**
 * How much of the recording's delivery the accent changer follows (IndexTTS's emotion_alpha). Less lets more of the
 * voice sample's accent through: Half was the owner's pick on a real Japanese speaker's sample (2026-12-16).
 */
const VO_ITTS_DELIVERY = [[1, 'Full'], [0.5, 'Half'], [0.25, 'A little'], [0, 'None']];
/**
 * Real accented speakers (the voice-accents pack): a man and a woman per accent, beside OmniVoice's voices (whose
 * foreign accents measured as native English, 2026-12-16; they stay offered, owner: choices are not taken away).
 */
const VO_REAL_ACCENTS = [['russian', 'Russian'], ['japanese', 'Japanese'], ['mandarin', 'Chinese'], ['korean', 'Korean'], ['hindi', 'Indian'], ['spanish', 'Spanish'],
    ['portuguese', 'Portuguese'], ['german', 'German'], ['french', 'French'], ['arabic', 'Arabic'], ['italian', 'Italian'], ['vietnamese', 'Vietnamese']];
function voCleanReal(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return { accent: VO_REAL_ACCENTS.some(([id]) => id === r.accent) ? r.accent : 'russian', gender: r.gender === 'male' ? 'male' : 'female' };
}
/** The languages IndexTTS 2.5 speaks, by the code it is told. */
const VO_ITTS_LANGUAGES = { en: 'English', zh: 'Chinese', ja: 'Japanese', es: 'Spanish', ar: 'Arabic' };
/**
 * The language of heard words, for IndexTTS (which takes anything in Latin letters for English unless told): by
 * script, and Spanish from its letters and commonest words. '' for a language IndexTTS does not speak.
 */
function voGuessLanguage(text) {
    const s = String(text || '');
    if (/[\u3040-\u30ff]/.test(s)) return 'ja';
    if (/[\u4e00-\u9fff]/.test(s)) return 'zh';
    if (/[\u0600-\u06ff]/.test(s)) return 'ar';
    const latin = s.match(/[A-Za-z\u00c0-\u024f]+/g) || [];
    if (!latin.length || (s.match(/[^\sA-Za-z\u00c0-\u024f\d.,;:!?¿¡'"()\-…]/g) || []).length > latin.length) return '';
    const words = latin.map(w => w.toLowerCase());
    const spanish = words.filter(w => /[ñáéíóú]/.test(w) || ['que', 'de', 'el', 'la', 'los', 'las', 'por', 'para', 'con', 'una', 'es', 'muy', 'pero', 'como', 'yo', 'mi', 'me', 'te', 'se', 'del', 'al', 'y', 'no', 'si', 'está', 'esto'].includes(w)).length;
    const english = words.filter(w => ['the', 'and', 'to', 'of', 'a', 'is', 'it', 'you', 'i', 'my', 'we', 'what', 'with', 'this', 'that', 'in', 'on', 'for', 'be', 'see', 'are', 'was'].includes(w)).length;
    return /[¿¡ñ]/.test(s) || spanish > english ? 'es' : 'en';
}
/** The speakers of text to speech (Kokoro v1.0's 54 voices), by language, best first within each group. A voice's first letter is its language. */
const VO_SPEAKERS = [
    { group: 'American English · Female', voices: [['af_heart', 'Heart'], ['af_bella', 'Bella'], ['af_nicole', 'Nicole'], ['af_aoede', 'Aoede'], ['af_kore', 'Kore'], ['af_sarah', 'Sarah'], ['af_nova', 'Nova'], ['af_alloy', 'Alloy'], ['af_sky', 'Sky'], ['af_jessica', 'Jessica'], ['af_river', 'River']] },
    { group: 'American English · Male', voices: [['am_michael', 'Michael'], ['am_fenrir', 'Fenrir'], ['am_puck', 'Puck'], ['am_echo', 'Echo'], ['am_eric', 'Eric'], ['am_liam', 'Liam'], ['am_onyx', 'Onyx'], ['am_santa', 'Santa'], ['am_adam', 'Adam']] },
    { group: 'British English · Female', voices: [['bf_emma', 'Emma'], ['bf_isabella', 'Isabella'], ['bf_alice', 'Alice'], ['bf_lily', 'Lily']] },
    { group: 'British English · Male', voices: [['bm_george', 'George'], ['bm_fable', 'Fable'], ['bm_lewis', 'Lewis'], ['bm_daniel', 'Daniel']] },
    { group: 'Spanish · Female', voices: [['ef_dora', 'Dora']] },
    { group: 'Spanish · Male', voices: [['em_alex', 'Alex'], ['em_santa', 'Santa']] },
    { group: 'French · Female', voices: [['ff_siwis', 'Siwis']] },
    { group: 'Italian · Female', voices: [['if_sara', 'Sara']] },
    { group: 'Italian · Male', voices: [['im_nicola', 'Nicola']] },
    { group: 'Brazilian Portuguese · Female', voices: [['pf_dora', 'Dora']] },
    { group: 'Brazilian Portuguese · Male', voices: [['pm_alex', 'Alex'], ['pm_santa', 'Santa']] },
    { group: 'Hindi · Female', voices: [['hf_alpha', 'Alpha'], ['hf_beta', 'Beta']] },
    { group: 'Hindi · Male', voices: [['hm_omega', 'Omega'], ['hm_psi', 'Psi']] },
    { group: 'Japanese · Female', voices: [['jf_alpha', 'Alpha'], ['jf_gongitsune', 'Gongitsune'], ['jf_tebukuro', 'Tebukuro'], ['jf_nezumi', 'Nezumi']] },
    { group: 'Japanese · Male', voices: [['jm_kumo', 'Kumo']] },
    { group: 'Mandarin Chinese · Female', voices: [['zf_xiaobei', 'Xiaobei'], ['zf_xiaoni', 'Xiaoni'], ['zf_xiaoxiao', 'Xiaoxiao'], ['zf_xiaoyi', 'Xiaoyi']] },
    { group: 'Mandarin Chinese · Male', voices: [['zm_yunjian', 'Yunjian'], ['zm_yunxi', 'Yunxi'], ['zm_yunxia', 'Yunxia'], ['zm_yunyang', 'Yunyang']] }
];
/** The group a speaker is listed under ('Spanish · Female'): shown beside the list, which names only the speaker. */
function voSpeakerGroup(id) {
    const group = VO_SPEAKERS.find(g => g.voices.some(v => v[0] === id));
    return group ? group.group : '';
}
/** The colour each emotion is drawn in on the take. */
const VO_EMOTION_COLOURS = { happy: '#f2c94c', excited: '#f2994a', calm: '#56ccf2', sad: '#5b8def', angry: '#eb5757', scared: '#b07cf0', whisper: '#b8c0cc', shout: '#ff5fa2' };
/** Seconds as 0:01.2. */
function voTime(seconds) {
    const s = Math.max(0, seconds || 0), m = Math.floor(s / 60);
    return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}
/** A voice's language (its first letter), by name. */
const VO_LANGUAGES = { a: 'American English', b: 'British English', e: 'Spanish', f: 'French', h: 'Hindi', i: 'Italian', p: 'Brazilian Portuguese', j: 'Japanese', z: 'Mandarin Chinese' };
/** Scripts text to speech can be handed, and the voices (by language letter) that read each. */
const VO_SCRIPTS = [
    { re: /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/, readers: 'j', language: 'Japanese' },
    { re: /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/, readers: 'jz', language: 'Mandarin Chinese' },
    { re: /[\u0900-\u097f]/, readers: 'h', language: 'Hindi' },
    { re: /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u0370-\u03ff\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u0e00-\u0e7f]/, readers: '', language: '' }
];
const VO_SPEAKER_IDS = new Set(VO_SPEAKERS.flatMap(g => g.voices.map(v => v[0])));
/** The sliders, by section: [key, label]. Ranges are RRVoiceDSP.SETTINGS'. */
const VO_SECTIONS = [
    { title: 'Voice', keys: [['pitch', 'Pitch (semitones)'], ['size', 'Size (bigger is lower)'], ['speed', 'Speed'], ['expression', 'Expression'], ['wobble', 'Wobble'], ['wobbleRate', 'Wobble rate (Hz)']] },
    { title: 'Character', keys: [['breath', 'Breath'], ['growl', 'Growl'], ['grit', 'Grit'], ['metal', 'Metal'], ['metalTone', 'Metal tone (Hz)']] },
    { title: 'Tone', keys: [['bass', 'Bass (dB)'], ['presence', 'Presence (dB)'], ['air', 'Air (dB)'], ['radio', 'Radio']] },
    { title: 'Space', keys: [['chorus', 'Chorus'], ['echo', 'Echo'], ['echoTime', 'Echo time (s)'], ['room', 'Room'], ['roomSize', 'Room size (s)']] },
    { title: 'Output', keys: [['volume', 'Volume (dB)']] }
];
const VO_MAP = { pitch: [-24, 24], size: [-12, 12] };

/**
 * OmniVoice (k2-fsa, run in the Forge's audio engine): a voice described in its own words, in any of 600+ languages,
 * read from the text. These are the words it knows (audio.cpp's prompt_builder.cpp); '' leaves one to the model.
 */
const VO_OMNI = {
    gender: [['', 'Any'], ['male', 'Male'], ['female', 'Female']],
    age: [['', 'Any'], ['child', 'Child'], ['teenager', 'Teenager'], ['young adult', 'Young adult'], ['middle-aged', 'Middle-aged'], ['elderly', 'Elderly']],
    pitch: [['', 'Any'], ['very low pitch', 'Very low'], ['low pitch', 'Low'], ['moderate pitch', 'Moderate'], ['high pitch', 'High'], ['very high pitch', 'Very high']],
    accent: [['', 'Any'], ['american accent', 'American'], ['british accent', 'British'], ['australian accent', 'Australian'], ['canadian accent', 'Canadian'], ['indian accent', 'Indian'],
        ['chinese accent', 'Chinese'], ['japanese accent', 'Japanese'], ['korean accent', 'Korean'], ['portuguese accent', 'Portuguese'], ['russian accent', 'Russian']]
};
/** Ready-made characters (the owner heard these on 2026-12-12 and liked them, the whisper most). */
const VO_OMNI_CHARACTERS = [
    { id: 'hero', name: 'Hero', voice: { gender: 'male', age: 'young adult', pitch: 'moderate pitch', accent: 'american accent' } },
    { id: 'heroine', name: 'Heroine', voice: { gender: 'female', age: 'young adult', pitch: 'moderate pitch', accent: 'american accent' } },
    { id: 'elder-wizard', name: 'Elder Wizard', voice: { gender: 'male', age: 'elderly', pitch: 'low pitch', accent: 'british accent' } },
    { id: 'villain', name: 'Villain', voice: { gender: 'male', age: 'middle-aged', pitch: 'very low pitch', accent: 'british accent' } },
    { id: 'queen', name: 'Queen', voice: { gender: 'female', age: 'middle-aged', pitch: 'low pitch', accent: 'british accent' } },
    { id: 'narrator', name: 'Narrator', voice: { gender: 'female', age: 'middle-aged', pitch: 'moderate pitch', accent: 'british accent' } },
    { id: 'shopkeeper', name: 'Shopkeeper', voice: { gender: 'male', age: 'middle-aged', pitch: 'moderate pitch', accent: 'american accent' } },
    { id: 'child', name: 'Child', voice: { gender: 'female', age: 'child', pitch: 'high pitch' } },
    { id: 'teen-rogue', name: 'Teen Rogue', voice: { gender: 'male', age: 'teenager', pitch: 'high pitch', accent: 'australian accent' } },
    { id: 'spy', name: 'Spy (whisper)', voice: { gender: 'female', age: 'young adult', whisper: true } }
];
/** Sounds OmniVoice makes itself when they are written in the line (audio.cpp docs/models/omnivoice.md, Tags). */
const VO_OMNI_TAGS = new Set(['laughter', 'sigh', 'confirmation-en', 'question-en', 'question-ah', 'question-oh', 'question-ei', 'question-yi',
    'surprise-ah', 'surprise-oh', 'surprise-wa', 'surprise-yo', 'dissatisfaction-hnn']);
/** An OmniVoice voice made safe: each word one it knows, a whole seed. */
function voCleanOmni(raw) {
    const source = raw && typeof raw === 'object' ? raw : {}, pick = (key) => (VO_OMNI[key].some(([id]) => id === source[key]) ? source[key] : '');
    return {
        character: VO_OMNI_CHARACTERS.some(c => c.id === source.character) ? source.character : (source.character === 'custom' ? 'custom' : 'hero'),
        gender: pick('gender'), age: pick('age'), pitch: pick('pitch'), accent: pick('accent'), whisper: source.whisper === true,
        seed: Number.isInteger(source.seed) && source.seed >= 0 && source.seed < 4294967296 ? source.seed : 1
    };
}
/** The words OmniVoice is given for a voice: "female, young adult, whisper". */
function voOmniInstruct(omni) {
    return [omni.gender, omni.age, omni.pitch, omni.accent, omni.whisper ? 'whisper' : ''].filter(Boolean).join(', ');
}
/**
 * Whether OmniVoice's answer for a piece came out broken: drifted off zero (half a second averaging over 0.05) or
 * mostly silent (under a third of its 50 ms frames with speech in them). Short exclamations failed so ("Now run! We
 * made it." with 3 voice numbers of 5 tries; 12 of 12 ordinary sentences were fine; measured 2026-12-12).
 */
function voOmniBroken(samples, rate) {
    const half = Math.round(rate / 2), frame = Math.round(rate * 0.05);
    for (let at = 0; at + 100 < samples.length; at += half) {
        let sum = 0; const end = Math.min(samples.length, at + half);
        for (let i = at; i < end; i++) sum += samples[i];
        if (Math.abs(sum / (end - at)) > 0.05) return true;
    }
    let frames = 0, spoken = 0;
    for (let at = 0; at + frame <= samples.length; at += frame) {
        let mean = 0; for (let i = at; i < at + frame; i++) mean += samples[i]; mean /= frame;
        let e = 0, d = 0; for (let i = at; i < at + frame; i++) { const v = samples[i] - mean; e += v * v; if (i > at) { const w = v - (samples[i - 1] - mean); d += w * w; } }
        frames++;
        // Speech: loud enough, and more than a rumble (some energy in the changes from sample to sample).
        if (Math.sqrt(e / frame) > 0.02 && d > e * 0.01) spoken++;
    }
    return frames > 4 && spoken / frames < 0.35;
}
/** Drift taken out of a piece (a gentle 20 Hz high-pass). */
function voNoDrift(samples, rate) {
    const k = Math.exp(-2 * Math.PI * 20 / rate), out = new Float32Array(samples.length);
    let prevIn = samples[0] || 0, prevOut = 0;
    for (let i = 0; i < samples.length; i++) { const v = samples[i]; prevOut = k * (prevOut + v - prevIn); prevIn = v; out[i] = prevOut; }
    return out;
}
/** A WAV file's samples (16-bit or 32-bit float PCM, first channel) and rate. */
function voReadWav(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 12, format = null, data = null;
    while (at + 8 <= view.byteLength) {
        const id = String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3)), size = view.getUint32(at + 4, true);
        if (id === 'fmt ') format = { code: view.getUint16(at + 8, true), channels: view.getUint16(at + 10, true), rate: view.getUint32(at + 12, true), bits: view.getUint16(at + 22, true) };
        if (id === 'data') data = { at: at + 8, size: Math.min(size, view.byteLength - at - 8) };
        at += 8 + size + (size & 1);
    }
    if (!format || !data) throw new Error('not a WAV file');
    const step = format.channels * format.bits / 8, n = Math.floor(data.size / step), out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const o = data.at + i * step;
        out[i] = format.bits === 16 ? view.getInt16(o, true) / 32768 : format.bits === 32 && format.code === 3 ? view.getFloat32(o, true) : format.bits === 32 ? view.getInt32(o, true) / 2147483648 : 0;
    }
    return { samples: out, rate: format.rate };
}

/** A voice recipe from anywhere (another author's) made safe: its settings in range, its script and speaker plain. */
function voCleanRecipe(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
        settings: RRVoiceDSP.clean(source.settings),
        script: typeof source.script === 'string' ? source.script.slice(0, 4000) : '',
        speaker: VO_SPEAKER_IDS.has(source.speaker) ? source.speaker : 'am_michael',
        speakerSpeed: Math.min(2, Math.max(0.5, Number(source.speakerSpeed) || 1)),
        language: Object.prototype.hasOwnProperty.call(VO_LANGUAGES, source.language) ? source.language : '',
        engine: source.engine === 'omni' || source.engine === 'kokoro' ? source.engine : undefined,
        omni: voCleanOmni(source.omni)
    };
}

/** A WAV file (16-bit mono) of `samples` at `rate`, and back. */
function voWav(samples, rate) {
    const data = new DataView(new ArrayBuffer(44 + samples.length * 2)), text = (at, s) => { for (let i = 0; i < s.length; i++) data.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); data.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE'); text(12, 'fmt '); data.setUint32(16, 16, true);
    data.setUint16(20, 1, true); data.setUint16(22, 1, true); data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true);
    data.setUint16(32, 2, true); data.setUint16(34, 16, true); text(36, 'data'); data.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return new Uint8Array(data.buffer);
}

/**
 * A time ruler for a waveform `width` pixels wide showing `seconds`: a numbered tick every `label` seconds, at least
 * 60 px apart whatever the length (a 7-minute take had its numbers on top of each other), a small one every `step`,
 * and `text(s)` for a number (seconds, or minutes:seconds from a minute up). Shared with the Music Generator.
 */
function rrWaveRuler(seconds, width) {
    const labels = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
    const label = labels.find(l => (l / Math.max(seconds, 1e-6)) * width >= 60) || labels[labels.length - 1];
    const ticks = { 0.25: 5, 0.5: 5, 1: 5, 2: 4, 5: 5, 10: 5, 15: 3, 30: 3, 60: 4, 120: 4, 300: 5, 600: 5, 1800: 3 }; // round small ticks
    const step = label / ticks[label];
    const text = s => (label >= 60 || seconds >= 120) ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${+s.toFixed(2)}s`;
    return { step, label, text };
}
if (typeof window !== 'undefined') window.rrWaveRuler = rrWaveRuler;

class VoiceoverStudio {
    constructor() {
        this.settings = RRVoiceDSP.clean({});
        this.take = null;          // { samples: Float32Array, rate }
        this.result = null;        // AudioBuffer of the take as the voice
        this.script = '';
        this.speaker = 'am_michael';
        this.speakerSpeed = 1;
        this.language = '';        // the line's language, a Kokoro letter; '' reads it from the line and the speaker
        this.engine = undefined;   // text to speech: 'omni' (OmniVoice) or 'kokoro'; unset: OmniVoice where it runs well
        this.omni = voCleanOmni({ character: 'hero', ...VO_OMNI_CHARACTERS[0].voice });
        this.moments = [];         // emotions on parts of the take: [{ start, end (take seconds), emotion, strength }]
        this._selection = null;    // a part of the take dragged across: { start, end } (seconds)
        this._picked = -1;         // the moment chosen on the take
        this._head = { take: 0, voice: 0 }; // where each waveform's playhead stands (seconds)
        this.source = 'speech';    // speech | record | file
        this.name = '';
        this.folder = 'se';
        this.format = 'ogg';
        this.quality = 6;
        this.trim = true;
        this.presetId = 'natural';
        this.designGroup = '';
        this._openedDesign = null;
        this._renderToken = 0;
        // The voice changer (Record, Sound File): the voice the take becomes, its timing and feeling kept. `target`:
        // '' (the speaker's own), 'omni' (a sample OmniVoice speaks in the voice `omni` describes, set as Text to
        // Speech's are, apart from them), or 'file' (`file`, a sample the user chose, kept as revoice/ref-file.wav).
        // `_converted`: { key, samples, rate } for the take.
        this.revoice = { changer: 'mio', language: '', delivery: 0.5, real: voCleanReal(null), target: '', omni: voCleanOmni({ character: 'heroine', ...VO_OMNI_CHARACTERS[1].voice }), file: '' };
        // The accent changer's words for the take: { serial, text, language }, heard from it and corrected by the user.
        this._words = null;
        this._converted = null;
        this._takeSerial = 0;
    }

    _t(text, params) {
        let out = window.I18n ? window.I18n.tText(text) : text;
        if (params) for (const k in params) out = out.split('{' + k + '}').join(params[k]);
        return out;
    }
    _dialogTitle() { return window.I18n ? window.I18n.t('menu.voiceoverStudio') : 'Voiceover Studio'; }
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
    _dir(...parts) { const p = this._syncProjectPath(); return p ? require('path').join(p, 'forge', 'voiceover_studio', ...parts) : null; }
    _designsDir() { return this._dir('designs'); }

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
            const fresh = new VoiceoverStudio();
            for (const key of ['settings', 'take', 'result', 'script', 'speaker', 'speakerSpeed', 'language', 'engine', 'omni', 'moments', '_selection', '_picked', '_head', 'source', 'name', 'folder', 'format', 'quality', 'trim', 'presetId', 'designGroup', '_openedDesign']) this[key] = fresh[key];
            this._loadedProjectPath = this.projectPath;
            this._loadConfig();
            this._loadTake();
        }
        this._render();
        // A take changed into another voice is changed again as the studio opens (a second or two), then drawn.
        if (this.take && !this.result) this._renderVoice();
    }

    detach() {
        this._shown = false;
        this._stop();
        this._stopRecording(true);
        if (this._closeGallery) this._closeGallery();
        if (this._wiring) { this._wiring.abort(); this._wiring = null; }
        clearTimeout(this._renderTimer);
        // The speech workers hold the model (one copy each): let it go with the studio.
        if (this._speech) { this._speech.close(); this._speech = null; this._speechReady = false; this._warming = null; }
        if (this._processor) { this._processor.close(); this._processor = null; }
        // OmniVoice's engine holds its model on the graphics card: let it go too.
        if (window.RRAudioEngine) RRAudioEngine.stop();
    }

    _loadConfig() {
        try {
            const cfg = JSON.parse(require('fs').readFileSync(this._dir('config.json'), 'utf8'));
            const recipe = voCleanRecipe(cfg);
            Object.assign(this, { settings: recipe.settings, script: recipe.script, speaker: recipe.speaker, speakerSpeed: recipe.speakerSpeed, language: recipe.language, engine: recipe.engine });
            if (cfg.omni) this.omni = recipe.omni;
            if (['speech', 'record', 'file'].includes(cfg.source)) this.source = cfg.source;
            if (typeof cfg.name === 'string') this.name = sfxSafeFileName(cfg.name) || '';
            if (VO_FOLDERS.some(f => f.id === cfg.folder)) this.folder = cfg.folder;
            if (['ogg', 'wav', 'flac', 'mp3'].includes(cfg.format)) this.format = cfg.format;
            if (Number.isInteger(cfg.quality) && cfg.quality >= 1 && cfg.quality <= 10) this.quality = cfg.quality;
            this.trim = cfg.trim !== false;
            if (typeof cfg.presetId === 'string') this.presetId = cfg.presetId;
            this.moments = RRVoiceDSP.cleanMoments(cfg.moments);
            const rv = cfg.revoice && typeof cfg.revoice === 'object' ? cfg.revoice : {};
            // (The first build kept a character in the target: 'omni:heroine', 'omni:custom'.)
            const old = typeof rv.target === 'string' && rv.target.startsWith('omni:') ? rv.target.slice(5) : null, character = old && VO_OMNI_CHARACTERS.find(c => c.id === old);
            this.revoice = {
                changer: VO_CHANGERS.some(c => c.id === rv.changer) ? rv.changer : 'mio',
                language: VO_ITTS_LANGUAGES[rv.language] ? rv.language : '',
                delivery: VO_ITTS_DELIVERY.some(([v]) => v === rv.delivery) ? rv.delivery : 0.5,
                real: voCleanReal(rv.real),
                target: old ? 'omni' : VoiceoverStudio.revoiceTargets().includes(rv.target) ? rv.target : '',
                omni: rv.omni ? voCleanOmni(rv.omni) : character ? voCleanOmni({ ...character.voice, character: character.id }) : old === 'custom' ? voCleanOmni({ ...this.omni, character: 'custom' }) : this.revoice.omni,
                file: typeof rv.file === 'string' ? rv.file.slice(0, 260) : ''
            };
        } catch (e) { /* first run */ }
    }
    _saveConfig() {
        const fs = require('fs'), file = this._dir('config.json');
        if (!file) return;
        try {
            fs.mkdirSync(this._dir(), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({ settings: this.settings, script: this.script, speaker: this.speaker, speakerSpeed: this.speakerSpeed, language: this.language,
                engine: this.engine, omni: this.omni, source: this.source, name: this.name, folder: this.folder, format: this.format, quality: this.quality, trim: this.trim, presetId: this.presetId,
                moments: this.moments, revoice: this.revoice }, null, 2));
        } catch (e) { console.error('VoiceoverStudio: save config', e); }
    }
    _loadTake() {
        try {
            const bytes = require('fs').readFileSync(this._dir('take.wav'));
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), rate = view.getUint32(24, true), n = (bytes.length - 44) >> 1;
            const samples = new Float32Array(n);
            for (let i = 0; i < n; i++) samples[i] = view.getInt16(44 + i * 2, true) / 32768;
            if (rate > 0 && n > 0) this.take = { samples, rate };
        } catch (e) { /* none kept */ }
    }
    _keepTake() {
        if (!this.take) return;
        try {
            require('fs').mkdirSync(this._dir(), { recursive: true });
            sfxWriteFileAtomicSync(require('fs'), this._dir('take.wav'), Buffer.from(voWav(this.take.samples, this.take.rate)));
        } catch (e) { console.error('VoiceoverStudio: keep take', e); }
    }

    // ── The page ──────────────────────────────────────────────────────────────
    _render() {
        if (this._closeGallery) this._closeGallery();
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), on = flag => (flag ? ' is-on' : '');
        const formats = (window.RRAudioExport ? window.RRAudioExport.FORMATS : [{ id: 'wav', label: 'WAV (lossless)' }]).filter(f => window.RPGReactorHost?.mode !== 'web' || f.id !== 'mp3');
        const omniOn = this._engine() === 'omni';
        const speakerOptions = VO_SPEAKERS.map(g => `<optgroup label="${t(g.group)}">${g.voices.map(([id, name]) => `<option value="${id}"${id === this.speaker ? ' selected' : ''}>${esc(name)}</option>`).join('')}</optgroup>`).join('');
        this.root.innerHTML = `
            <div class="rr-gen rr-gen-sfx rr-vo" tabindex="-1">
                <div class="rr-sfx-toolbar rr-vo-toolbar">
                    <button class="rr-sfx-play rr-btn-chip rr-sfx-primary rr-vo-play" title="${t('Play the finished line from the playhead (Space)')}">${SFX_ICONS.play} ${t('Play')}</button>
                    <button class="rr-sfx-stop rr-btn-chip rr-vo-stop">${SFX_ICONS.stop} ${t('Stop')}</button>
                    <label class="rr-sfx-check" title="${t('Cut the quiet before and after the line')}"><input type="checkbox" class="rr-vo-trim"${this.trim ? ' checked' : ''}> ${t('Trim silence')}</label>
                    <button class="rr-sfx-reset rr-btn-chip rr-vo-reset" title="${t('Back to the natural voice')}">${SFX_ICONS.reset} ${t('Reset')}</button>
                    <button class="rr-btn-chip rr-vo-open">${t('Open')}</button>
                    <label class="rr-c3d-name rr-c3d-group-pick"><span>${t('Group')}</span><select class="rr-select rr-vo-design-group" title="${t('Where Save Voice keeps this voice')}"></select></label>
                    <button class="rr-btn-chip rr-vo-keep" title="${t('Keep this voice (its settings, script and speaker) in the Forge to use again and share. No audio file is made.')}">${t('Save Voice')}</button>
                </div>
                <div class="rr-sfx-body rr-vo-body">
                    <div class="rr-sfx-archetypes rr-accent-scrollbar rr-vo-presets">${this._renderPresets()}</div>
                    <div class="rr-sfx-center rr-vo-center rr-accent-scrollbar">
                        <div class="rr-sfx-seg rr-vo-sources" role="tablist">
                            <button class="rr-sfx-mode-btn${on(this.source === 'speech')}" data-source="speech" role="tab">${t('Text to Speech')}</button>
                            <button class="rr-sfx-mode-btn${on(this.source === 'record')}" data-source="record" role="tab">${t('Record')}</button>
                            <button class="rr-sfx-mode-btn${on(this.source === 'file')}" data-source="file" role="tab">${t('Sound File')}</button>
                        </div>
                        <div class="rr-vo-source" data-pane="speech"${this.source === 'speech' ? '' : ' hidden'}>
                            <div class="rr-vo-engine-box" title="${t('The model Text to Speech speaks with')}"><span class="rr-vo-engine-label">${t('Voice model')}</span><div class="rr-mg-picker rr-vo-engine-picker">${this._renderEnginePicker()}</div></div>
                            <div class="rr-vo-model" hidden>
                                <span class="rr-vo-model-text"></span>
                                <button class="rr-btn-chip rr-sfx-primary rr-vo-model-get">${t('Download')}</button>
                                <div class="rr-vo-meter rr-vo-model-bar" hidden><span></span></div>
                            </div>
                            <textarea class="rr-input rr-vo-script" rows="4" placeholder="${t('Type the line to speak…')}">${esc(this.script)}</textarea>
                            <div class="rr-vo-row">
                                <label class="rr-vo-omni-only"${omniOn ? '' : ' hidden'}>${t('Character')}<select class="rr-select rr-vo-omni-character">${VO_OMNI_CHARACTERS.map(c => `<option value="${c.id}"${c.id === this.omni.character ? ' selected' : ''}>${rrEscapeHtml(this._t(c.name))}</option>`).join('')}<option value="custom"${this.omni.character === 'custom' ? ' selected' : ''}>${t('Custom')}</option></select></label>
                                <label class="rr-vo-kokoro-only"${omniOn ? ' hidden' : ''}><span>${t('Speaker')} <span class="rr-vo-speaker-group">${esc(t(voSpeakerGroup(this.speaker)))}</span></span><select class="rr-select rr-vo-speaker">${speakerOptions}</select></label>
                                <label class="rr-vo-kokoro-only"${omniOn ? ' hidden' : ''}>${t('Language')}<select class="rr-select rr-vo-language" title="${t('The language the line is read in. Any speaker reads any of them, in its own accent.')}"><option value="">${t('Automatic')}</option>${Object.entries(VO_LANGUAGES).map(([id, name]) => `<option value="${id}"${id === this.language ? ' selected' : ''}>${esc(t(name))}</option>`).join('')}</select></label>
                                <label>${t('Speaking speed')}<input type="number" class="rr-input rr-vo-speaker-speed" min="0.5" max="2" step="0.05" value="${this.speakerSpeed}"></label>
                                <button class="rr-btn-chip rr-sfx-primary rr-vo-speak" title="${t('Make the take from the text (Play then plays it)')}">${t('Generate')}</button>
                            </div>
                            <div class="rr-vo-row rr-vo-omni-voice rr-vo-omni-only"${omniOn ? '' : ' hidden'}>
                                ${['gender', 'age', 'pitch', 'accent'].map(key => `<label>${t({ gender: 'Gender', age: 'Age', pitch: 'Pitch', accent: 'Accent' }[key])}<select class="rr-select" data-omni="${key}">${VO_OMNI[key].map(([id, name]) => `<option value="${esc(id)}"${id === this.omni[key] ? ' selected' : ''}>${t(name)}</option>`).join('')}</select></label>`).join('')}
                                <label class="rr-sfx-check rr-vo-omni-whisper"><input type="checkbox" data-omni="whisper"${this.omni.whisper ? ' checked' : ''}> ${t('Whisper')}</label>
                                <label title="${t('Each number is a different person who fits the description. Change it and Generate to hear another; keep it, and the character sounds the same in every line.')}">${t('Voice number')}<input type="number" class="rr-input rr-vo-omni-seed" min="0" step="1" value="${this.omni.seed}"></label>
                            </div>
                            <div class="rr-sfx-hint rr-vo-marks-hint">${this._marksHint()}</div>
                            <div class="rr-sfx-hint rr-vo-speech-status">${this._speechNote()}</div>
                        </div>
                        <div class="rr-vo-wave-head rr-vo-line-head"${this.source === 'speech' ? ' hidden' : ''}><span class="rr-vo-wave-label">${t('Your line')}</span></div>
                        <div class="rr-vo-source" data-pane="record"${this.source === 'record' ? '' : ' hidden'}>
                            <div class="rr-vo-row">
                                <label>${t('Microphone')}<select class="rr-select rr-vo-mic"><option value="">${t('Default microphone')}</option></select></label>
                                <button class="rr-btn-chip rr-sfx-primary rr-vo-record">${t('Record')}</button>
                                <span class="rr-vo-record-time"></span>
                            </div>
                            <div class="rr-vo-meter" aria-hidden="true"><span></span></div>
                            <div class="rr-sfx-hint">${t('Press Record, speak the line, press Stop. The take is kept until the next one.')}</div>
                        </div>
                        <div class="rr-vo-source" data-pane="file"${this.source === 'file' ? '' : ' hidden'}>
                            <div class="rr-vo-row"><button class="rr-btn-chip rr-sfx-primary rr-vo-import">${t('Open Sound File…')}</button></div>
                            <div class="rr-sfx-hint">${t('WAV, OGG, MP3 or any sound the editor can play. Only its first channel is used.')}</div>
                        </div>
                        <div class="rr-vo-revoice"${this.source === 'speech' ? ' hidden' : ''}>
                            <div class="rr-vo-wave-head"><span class="rr-vo-wave-label">${t('New voice')}</span><span class="rr-vo-wave-note">${t('your line, said by someone else')}</span></div>
                            <div class="rr-vo-engine-box" title="${t('Your line in another voice, your timing and feeling kept: the voice changer runs on this computer.')}"><span class="rr-vo-engine-label">${t('Voice changer')}</span><div class="rr-mg-picker rr-vo-changer-picker">${this._renderChangerPicker()}</div></div>
                            <div class="rr-vo-model rr-vo-revoice-model" hidden>
                                <span class="rr-vo-revoice-model-text"></span>
                                <button class="rr-btn-chip rr-sfx-primary rr-vo-revoice-get">${t('Download')}</button>
                                <div class="rr-vo-meter rr-vo-revoice-bar" hidden><span></span></div>
                            </div>
                            <div class="rr-vo-grid rr-vo-revoice-voice">
                                <label>${t('Change into')}<select class="rr-select rr-vo-revoice-target">${[['', 'My own voice'], ['omni', 'An OmniVoice voice'], ['real', 'A real accented voice'], ['file', 'A voice from a sound file']].map(([v, n]) => `<option value="${v}"${v === this.revoice.target ? ' selected' : ''}>${t(n)}</option>`).join('')}</select></label>
                                <label class="rr-vo-revoice-omni-only"${this.revoice.target === 'omni' ? '' : ' hidden'}>${t('Character')}<select class="rr-select rr-vo-revoice-character">${VO_OMNI_CHARACTERS.map(c => `<option value="${c.id}"${c.id === this.revoice.omni.character ? ' selected' : ''}>${rrEscapeHtml(this._t(c.name))}</option>`).join('')}<option value="custom"${this.revoice.omni.character === 'custom' ? ' selected' : ''}>${t('Custom')}</option></select></label>
                                ${['gender', 'age', 'pitch', 'accent'].map(key => `<label class="rr-vo-revoice-omni-only"${this.revoice.target === 'omni' ? '' : ' hidden'}>${t({ gender: 'Gender', age: 'Age', pitch: 'Pitch', accent: 'Accent' }[key])}<select class="rr-select" data-revoice-omni="${key}">${VO_OMNI[key].map(([id, name]) => `<option value="${esc(id)}"${id === this.revoice.omni[key] ? ' selected' : ''}>${t(name)}</option>`).join('')}</select></label>`).join('')}
                                <label class="rr-vo-revoice-omni-only"${this.revoice.target === 'omni' ? '' : ' hidden'} title="${t('Each number is a different person who fits the description; keep it, and the character sounds the same in every line.')}">${t('Voice number')}<input type="number" class="rr-input rr-vo-revoice-seed" min="0" step="1" value="${this.revoice.omni.seed}" style="width: 100%"></label>
                                <label class="rr-sfx-check rr-vo-grid-check rr-vo-revoice-omni-only"${this.revoice.target === 'omni' ? '' : ' hidden'}><input type="checkbox" data-revoice-omni="whisper"${this.revoice.omni.whisper ? ' checked' : ''}> ${t('Whisper')}</label>
                                <label class="rr-vo-revoice-real-only"${this.revoice.target === 'real' ? '' : ' hidden'}>${t('Accent')}<select class="rr-select" data-revoice-real="accent">${VO_REAL_ACCENTS.map(([id, name]) => `<option value="${id}"${id === this.revoice.real.accent ? ' selected' : ''}>${t(name)}</option>`).join('')}</select></label>
                                <label class="rr-vo-revoice-real-only"${this.revoice.target === 'real' ? '' : ' hidden'}>${t('Gender')}<select class="rr-select" data-revoice-real="gender">${[['female', 'Female'], ['male', 'Male']].map(([id, name]) => `<option value="${id}"${id === this.revoice.real.gender ? ' selected' : ''}>${t(name)}</option>`).join('')}</select></label>
                                <span class="rr-vo-revoice-real-only rr-vo-revoice-real-from"${this.revoice.target === 'real' ? '' : ' hidden'}></span>
                                <label class="rr-vo-revoice-itts-only" hidden title="${t('How closely the new voice follows your own delivery: less lets more of the voice\'s accent through')}">${t('Your delivery')}<select class="rr-select rr-vo-revoice-delivery">${VO_ITTS_DELIVERY.map(([v, n]) => `<option value="${v}"${v === this.revoice.delivery ? ' selected' : ''}>${t(n)}</option>`).join('')}</select></label>
                                <label class="rr-vo-revoice-itts-only" hidden>${t('Language')}<select class="rr-select rr-vo-revoice-language" title="${t('The language the line is spoken in: Automatic goes by the words')}"><option value="">${t('Automatic')}</option>${Object.entries(VO_ITTS_LANGUAGES).map(([id, name]) => `<option value="${id}"${id === this.revoice.language ? ' selected' : ''}>${t(name)}</option>`).join('')}</select></label>
                                <div class="rr-vo-grid-wide rr-vo-revoice-file-only"${this.revoice.target === 'file' ? '' : ' hidden'}>
                                    <button class="rr-btn-chip rr-vo-revoice-pick" title="${t('A few seconds of the voice to become, spoken clearly')}">${t('Choose Voice Sample…')}</button>
                                    <span class="rr-vo-revoice-file-name">${esc(this.revoice.file || '')}</span>
                                </div>
                                <label class="rr-vo-grid-wide rr-vo-revoice-itts-only" hidden>${t('Spoken words')}<textarea class="rr-input rr-vo-revoice-words" rows="2" spellcheck="true" title="${t('What your line says, heard from your recording: correct any word, then Change Voice')}"></textarea></label>
                            </div>
                            <div class="rr-vo-revoice-actions">
                                <button class="rr-btn-chip rr-sfx-primary rr-vo-revoice-go" title="${t('Make your line in the voice set above')}">${t('Change Voice')}</button>
                                <button class="rr-btn-chip rr-vo-revoice-again rr-vo-revoice-itts-only" hidden title="${t('Make a new take of the same line, voice and settings: each comes out a little differently, the accent too. Keep the one you like.')}">${t('Try Another Take')}</button>
                                <button class="rr-btn-chip rr-vo-revoice-hear"${this.revoice.target ? '' : ' hidden'} title="${t('Play the voice your line becomes, to copy its accent and manner as you record')}">${SFX_ICONS.play} ${t('Hear the Voice')}</button>
                                <span class="rr-vo-revoice-state"></span>
                            </div>
                            <div class="rr-sfx-hint rr-vo-revoice-note"></div>
                        </div>
                        <div class="rr-vo-wave-head">
                            <span class="rr-vo-wave-label">${t('Take')}</span><span class="rr-vo-wave-note">${t('as spoken, recorded or opened')}</span>
                            <span class="rr-vo-time" data-wave="take"></span>
                            <button class="rr-btn-chip rr-vo-play-take" title="${t('Play the take as it came, before the voice changes')}">${SFX_ICONS.play} ${t('Play Original')}</button>
                        </div>
                        <canvas class="rr-vo-wave rr-vo-wave-take" data-wave="take" width="900" height="80" title="${t('Click to play the original from there')}"></canvas>
                        <div class="rr-vo-wave-head">
                            <span class="rr-vo-wave-label">${t('Voice')}</span><span class="rr-vo-wave-note">${t('the finished line, as saved')}</span>
                            <span class="rr-vo-time" data-wave="voice"></span>
                        </div>
                        <canvas class="rr-vo-wave rr-vo-wave-voice" data-wave="voice" width="900" height="110" tabindex="0" title="${t('Click to play from there. Drag across a part to give it an emotion.')}"></canvas>
                        <div class="rr-vo-emotions">
                            <span class="rr-vo-emotions-label">${t('Emotion')}</span>
                            ${RRVoiceDSP.EMOTIONS.map(e => `<button class="rr-btn-chip rr-vo-emotion" data-emotion="${e.id}"><span class="rr-vo-emotion-dot" style="background: ${VO_EMOTION_COLOURS[e.id]}"></span>${t(e.name)}</button>`).join('')}
                            <label class="rr-vo-strength">${t('Strength')}<input type="range" min="0.1" max="${RRVoiceDSP.EMOTION_MAX}" step="0.05" value="1"><output></output></label>
                            <button class="rr-btn-chip rr-vo-emotion-remove">${t('Remove')}</button>
                        </div>
                        <div class="rr-sfx-hint rr-vo-emotion-hint"></div>
                    </div>
                    <div class="rr-sfx-params rr-accent-scrollbar rr-vo-params">
                        <div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t('Voice Map')}</span></div>
                        <canvas class="rr-vo-map" width="300" height="230" tabindex="0" title="${t('Drag across for pitch, up and down for size. A dot is a voice to start from.')}"></canvas>
                        ${VO_SECTIONS.map(section => `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t(section.title)}</span></div>` + section.keys.map(([key, label]) => {
                            const r = RRVoiceDSP.SETTINGS[key];
                            return `<label class="rr-vo-slider"><span>${t(label)}</span><input type="range" data-key="${key}" min="${r.min}" max="${r.max}" step="${r.step}" value="${this.settings[key]}"><output data-for="${key}">${this._show(key)}</output></label>`;
                        }).join('')).join('')}
                    </div>
                    <div class="rr-c3d-gallery" hidden style="z-index: 2;"></div>
                </div>
                <div class="rr-sfx-footer">
                    <label>${t('Name:')}</label>
                    <input type="text" class="rr-sfx-name rr-input rr-vo-name" placeholder="${t('MyLine')}" value="${rrEscapeHtml(this.name)}" style="width: 200px; padding: 4px 8px; font-size: 12px;">
                    <label>${t('Folder:')}</label>
                    <select class="rr-input rr-vo-folder" style="padding: 4px 6px; font-size: 12px;" title="${t('The project audio folder Save to Project writes into')}">${VO_FOLDERS.map(f => `<option value="${f.id}"${f.id === this.folder ? ' selected' : ''}>${f.label}</option>`).join('')}</select>
                    <label>${t('Format:')}</label>
                    <select class="rr-input rr-vo-format" style="padding: 4px 6px; font-size: 12px;">${formats.map(f => `<option value="${f.id}"${f.id === this.format ? ' selected' : ''}>${esc(this._t(f.label))}</option>`).join('')}</select>
                    <label class="rr-sfx-quality-row rr-vo-quality-row"${this._lossless() ? ' hidden' : ''} title="${t('Higher is closer to the original and a bigger file. WAV and FLAC are lossless and need none.')}">${t('Quality:')}<input type="range" class="rr-vo-quality" min="1" max="10" step="1" value="${this.quality}"><span class="rr-sfx-quality-label rr-vo-quality-label">${this._qualityLabel()}</span></label>
                    <div class="rr-sfx-save-status"></div>
                    <button class="rr-btn-chip rr-vo-save-as" style="margin-left: auto;" title="${t('Save the voice to any folder on this computer')}">${t('Save As…')}</button>
                    <button class="rr-sfx-save rr-btn-chip rr-sfx-primary rr-vo-save">${t('Save to Project')}</button>
                </div>
            </div>`;
        RRForgeDesigns.renderGroups(this.root.querySelector('.rr-vo-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
        this._wire();
        this._drawMap();
        this._drawWaves();
        this._showEmotionRow();
        this._listMicrophones();
        this._showModel();
        this._showRevoice();
        this._warmSpeech();
    }
    /**
     * Whether this copy of the editor has the speech pack (shipped, or downloaded before). The web editor has no files
     * of its own and fetches the model from rpgreactor.org when it speaks.
     */
    _modelStatus() {
        if (typeof require !== 'function' || !window.RRForgeModels) return { installed: true };
        if (this._engine() === 'omni') {
            try { const needs = RRAudioEngine.needs('omni'); return { installed: !needs.packs.length, missingBytes: needs.missingBytes, packs: needs.packs }; }
            catch (error) { console.warn('[VoiceoverStudio] OmniVoice pack', error); return { installed: false, missingBytes: 0, packs: [] }; }
        }
        try { return RRForgeModels.status(RRForgeModels.pack('speech')); } catch (error) { console.warn('[VoiceoverStudio] speech pack', error); return { installed: true }; }
    }
    /**
     * Where a voice model stands here: { runs, missing (bytes to download, its engine's included), onDisk (bytes),
     * removable (downloaded to this user's models folder) }. Neither comes with the editor: each is downloaded from
     * the picker when wanted (owner, 2026-12-16: "rather than bloating the filesize").
     */
    _engineState(id) {
        const state = { runs: true, missing: 0, onDisk: 0, removable: false };
        if (typeof require !== 'function' || !window.RRForgeModels) return state;
        try {
            const pack = RRForgeModels.pack(VO_ENGINES.find(e => e.id === id).pack);
            if (id === 'omni') {
                state.runs = !!window.RRAudioEngine && RRAudioEngine.supported('omni');
                if (state.runs) state.missing = RRAudioEngine.needs('omni').missingBytes;
            } else state.missing = RRForgeModels.status(pack).missingBytes;
            state.removable = RRForgeModels.removable(pack);
            if (!state.missing) state.onDisk = RRForgeModels.bytes(pack);
        } catch (error) { console.warn('[VoiceoverStudio] model state', error); }
        return state;
    }
    /** The voice model, chosen from a list as the Music Generator's are: what each is good for, its size, Download or Delete. */
    _renderEnginePicker() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), mb = b => (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB');
        const on = this._engine(), current = VO_ENGINES.find(e => e.id === on), now = this._engineState(on);
        const badge = e => e.id === VO_RECOMMENDED ? ` <span class="rr-mg-recommended" title="${t('Our pick: the most natural voices, in any language')}">${t('Recommended')}</span>` : '';
        const option = e => {
            const st = this._engineState(e.id);
            const right = !st.runs ? `<span class="rr-mg-ready">${t('Not on this computer yet')}</span>`
                : st.missing ? `<button class="rr-btn-chip rr-mg-get" data-vo-get="${e.id}" title="${t('Download it to this computer, once')}">${t('Download')} (${mb(st.missing)})</button>`
                : `<span class="rr-mg-ready">${st.onDisk ? mb(st.onDisk) : ''}</span>${st.removable ? `<button class="rr-btn-chip rr-mg-delete" data-vo-delete="${e.id}" title="${t('Delete it from this computer to free the space (it can be downloaded again)')}">${t('Delete')}</button>` : ''}`;
            return `<div class="rr-mg-option${e.id === on ? ' is-on' : ''}" role="option" aria-selected="${e.id === on}" data-vo-engine="${e.id}" tabindex="-1">
                <div class="rr-mg-option-text"><span class="rr-mg-model-name">${esc(e.title)}${badge(e)}</span><span class="rr-mg-model-note">${t(e.note)}</span></div>
                <div class="rr-mg-option-state">${right}</div></div>`;
        };
        const label = !now.runs ? t('Not on this computer yet') : now.missing ? `${t('Not downloaded')} (${mb(now.missing)})` : '';
        return `<div class="rr-mg-pick-wrap"><button class="rr-input rr-mg-pick" aria-haspopup="listbox" aria-expanded="false"><span class="rr-mg-model-name">${esc(current.title)}${badge(current)}</span>${label ? `<span class="rr-mg-pick-state">${label}</span>` : ''}<span class="rr-mg-pick-arrow">▾</span></button>
            <div class="rr-mg-menu" role="listbox" aria-label="${t('Voice model')}" hidden>${VO_ENGINES.map(option).join('')}</div></div>`;
    }
    _refreshEngines() {
        const box = this.root && this.root.querySelector('.rr-vo-engine-picker'); if (!box) return;
        const open = !box.querySelector('.rr-mg-menu')?.hidden;
        box.innerHTML = this._renderEnginePicker();
        if (open) this._openEnginePicker(true);
    }
    _openEnginePicker(open) {
        const box = this.root && this.root.querySelector('.rr-vo-engine-picker'), menu = box && box.querySelector('.rr-mg-menu'), button = box && box.querySelector('.rr-mg-pick'); if (!menu || !button) return;
        menu.hidden = !open; button.setAttribute('aria-expanded', String(open));
        if (open) (menu.querySelector('.is-on') || menu.firstElementChild)?.focus();
    }
    /** The voice model in use from now on: the panes it has (a character for OmniVoice, a speaker for Kokoro) follow. */
    _setEngine(id) {
        this.engine = id === 'omni' ? 'omni' : 'kokoro';
        if (this._engine() !== this.engine) this._status(this._t('OmniVoice does not run on this computer yet: Kokoro speaks instead.'));
        const omni = this._engine() === 'omni';
        for (const el of this.root.querySelectorAll('.rr-vo-omni-only')) el.hidden = !omni;
        for (const el of this.root.querySelectorAll('.rr-vo-kokoro-only')) el.hidden = omni;
        const note = this.root.querySelector('.rr-vo-speech-status'); if (note) note.textContent = this._speechNote();
        const hint = this.root.querySelector('.rr-vo-marks-hint'); if (hint) hint.textContent = this._marksHint();
        this._speechReady = false; this._saveConfig(); this._showModel(); this._refreshEngines(); this._warmSpeech();
    }
    /** A downloaded voice model taken off this computer, after asking. */
    async _deleteEngine(id) {
        const engine = VO_ENGINES.find(e => e.id === id), pack = RRForgeModels.pack(engine.pack), mb = Math.round(RRForgeModels.bytes(pack) / 1048576);
        if (!(await RRDialog.confirm(this._t('Delete {name} from this computer? It frees {mb} MB; you can download it again whenever you want it.', { name: engine.title, mb }), { title: this._dialogTitle(), ok: this._t('Delete'), kind: 'warning' }))) return;
        if (id === 'omni' && window.RRAudioEngine) RRAudioEngine.stop(); // the engine may hold the file open
        if (id === 'kokoro' && this._speech) { this._speech.close(); this._speech = null; this._warming = null; }
        this._speechReady = false;
        try {
            const freed = RRForgeModels.remove(pack);
            this._status(this._t('{name} deleted: {mb} MB freed.', { name: engine.title, mb: Math.round(freed / 1048576) }));
        } catch (error) { this._status(this._t('Could not delete it: {error}', { error: error.message })); }
        this._showModel(); this._refreshEngines();
    }
    /**
     * The text-to-speech engine in use: the one chosen, else OmniVoice where its native engine runs (it reads any
     * language and sounds more natural; on the desktop's RTX 5070 a line takes about a second), else Kokoro.
     */
    _engine() {
        const omniRuns = !!window.RRAudioEngine && RRAudioEngine.supported('omni');
        if (this.engine === 'omni' && omniRuns) return 'omni';
        if (this.engine === 'kokoro') return 'kokoro';
        return omniRuns && RRAudioEngine.nativeAvailable() ? 'omni' : 'kokoro';
    }
    _marksHint() {
        return this._t(this._engine() === 'omni'
            ? 'In the text: [whisper] before words whispers them; [sad], [angry] and the other emotions work too; OmniVoice also makes [laughter] and [sigh].'
            : 'Emotions work in the text too: [sad] or [angry] before the words.');
    }
    _speechNote() {
        return this._t(this._engine() === 'omni'
            ? 'Spoken on this computer by OmniVoice, in the language the line is written in (600+ languages), in the voice described.'
            : 'Spoken on this computer. Any speaker reads English, Spanish, French, Italian, Brazilian Portuguese, Hindi, Japanese or Mandarin Chinese, in its own accent.');
    }
    /** The download box over the line: shown, with the pack's size, when this package left the speech pack out. */
    _showModel() {
        const box = this.root && this.root.querySelector('[data-pane="speech"] .rr-vo-model'); if (!box) return;
        const status = this._modelStatus(), speak = this.root.querySelector('.rr-vo-speak');
        box.hidden = status.installed;
        if (speak) speak.disabled = !status.installed || !!this._gettingModel;
        if (!status.installed && !this._gettingModel) box.querySelector('.rr-vo-model-text').textContent = this._engine() === 'omni'
            ? this._t('OmniVoice needs its model ({mb} MB), downloaded once.', { mb: Math.round(status.missingBytes / 1048576) })
            : this._t('Text to speech needs its speech model ({mb} MB), downloaded once.', { mb: Math.round(status.missingBytes / 1048576) });
    }
    async _getModel() {
        if (this._gettingModel) return;
        const box = this.root.querySelector('[data-pane="speech"] .rr-vo-model'), bar = box.querySelector('.rr-vo-model-bar'), button = box.querySelector('.rr-vo-model-get'), text = box.querySelector('.rr-vo-model-text');
        this._gettingModel = true; button.disabled = true; bar.hidden = false;
        try {
            const packs = this._engine() === 'omni' ? this._modelStatus().packs : [RRForgeModels.pack('speech')];
            const total = packs.reduce((s, pack) => s + RRForgeModels.status(pack).missingBytes, 0);
            let before = 0;
            for (const pack of packs) {
                const size = RRForgeModels.status(pack).missingBytes;
                await RRForgeModels.download(pack, {
                    onProgress: p => {
                        const done = before + p.done;
                        bar.querySelector('span').style.width = (100 * done / Math.max(1, total)).toFixed(1) + '%';
                        text.textContent = this._t('Downloading the speech model: {a} of {b} MB', { a: Math.round(done / 1048576), b: Math.round(total / 1048576) });
                    }
                });
                before += size;
            }
            this._gettingModel = false;
            this._showModel();
            this._refreshEngines();
            this._status(this._t('The speech model is ready.'));
            this._warmSpeech();
        } catch (error) {
            this._gettingModel = false; button.disabled = false; bar.hidden = true;
            text.textContent = this._t('The speech model could not be downloaded: {error}', { error: error.message });
        }
    }
    /** With Text to Speech showing, the speech model is loaded at once, so the first Generate does not wait for it. */
    _warmSpeech() {
        if (this.source !== 'speech' || this._speechReady || this._warming || !this._modelStatus().installed) return;
        if (this._engine() === 'omni') {
            // The engine loads OmniVoice on its first line (a few seconds): a word now, not on the first Generate.
            this._warming = RRAudioEngine.run('omni', { text: 'Ready.', seed: 1, options: { instruct: 'female' } }).then(() => { this._speechReady = true; }).catch(e => console.warn('[VoiceoverStudio] OmniVoice warm-up', e)).finally(() => { this._warming = null; });
            return;
        }
        this._warming = this._worker().ask({ type: 'load' }).then(() => { this._speechReady = true; }).catch(() => {}).finally(() => { this._warming = null; });
    }

    _renderPresets() {
        const esc = rrEscapeHtml;
        return `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${esc(this._t('Voices'))}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${RRVoiceDSP.PRESETS.length}</span></div>`
            + RRVoiceDSP.PRESETS.map(p => `<div class="rr-sfx-arch${p.id === this.presetId ? ' is-active' : ''}" data-preset="${p.id}"><span class="rr-sfx-arch-name">${esc(this._t(p.name))}</span></div>`).join('');
    }

    /** A setting as its slider shows it. */
    _show(key) {
        const v = this.settings[key];
        if (['pitch', 'size', 'bass', 'presence', 'air', 'volume'].includes(key)) return (v > 0 ? '+' : '') + v;
        if (key === 'speed') return v.toFixed(2) + '×';
        if (['metalTone', 'wobbleRate'].includes(key)) return String(v);
        if (['echoTime', 'roomSize'].includes(key)) return v.toFixed(2);
        return Math.round(v * 100) + '%';
    }

    _wire() {
        if (this._wiring) this._wiring.abort();
        this._wiring = new AbortController();
        const signal = this._wiring.signal, q = s => this.root.querySelector(s);
        const click = (s, fn) => q(s)?.addEventListener('click', fn, { signal });
        click('.rr-vo-play', () => this._play('voice'));
        click('.rr-vo-play-take', () => this._play('take'));
        click('.rr-vo-stop', () => { this._stop(); this._stopRecording(); });
        click('.rr-vo-reset', () => this._applySettings({}, 'natural'));
        click('.rr-vo-open', () => this._showGallery());
        click('.rr-vo-keep', () => this.saveDesign());
        click('.rr-vo-speak', () => this._speak());
        click('.rr-vo-model-get', () => this._getModel());
        click('.rr-vo-record', () => (this._recording ? this._stopRecording() : this._record()));
        click('.rr-vo-import', () => this._importFile());
        click('.rr-vo-revoice-get', () => this._getRevoiceModel());
        click('.rr-vo-revoice-pick', () => this._pickRevoiceSample());
        click('.rr-vo-revoice-hear', () => this._hearRevoiceSample());
        q('.rr-vo-revoice-target')?.addEventListener('change', e => this._setRevoiceTarget(e.target.value), { signal });
        // The voice to become, described as Text to Speech's is (its own settings): a character, or each part of one.
        q('.rr-vo-revoice-character')?.addEventListener('change', e => {
            const character = VO_OMNI_CHARACTERS.find(c => c.id === e.target.value);
            this.revoice.omni = voCleanOmni({ ...(character ? character.voice : this.revoice.omni), character: e.target.value, seed: this.revoice.omni.seed });
            for (const el of this.root.querySelectorAll('[data-revoice-omni]')) { if (el.type === 'checkbox') el.checked = this.revoice.omni.whisper; else el.value = this.revoice.omni[el.dataset.revoiceOmni]; }
            this._revoiceChanged();
        }, { signal });
        q('.rr-vo-revoice-voice')?.addEventListener('change', e => {
            const key = e.target.dataset && e.target.dataset.revoiceOmni;
            if (key) {
                this.revoice.omni = voCleanOmni({ ...this.revoice.omni, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value, character: 'custom' });
                this.root.querySelector('.rr-vo-revoice-character').value = 'custom';
            } else if (e.target.dataset && e.target.dataset.revoiceReal) {
                this.revoice.real = voCleanReal({ ...this.revoice.real, [e.target.dataset.revoiceReal]: e.target.value });
            } else if (e.target.classList.contains('rr-vo-revoice-seed')) {
                this.revoice.omni = voCleanOmni({ ...this.revoice.omni, seed: Math.floor(Number(e.target.value)) });
                e.target.value = this.revoice.omni.seed;
            } else return;
            this._revoiceChanged();
        }, { signal });
        const changer = q('.rr-vo-changer-picker');
        changer?.addEventListener('click', e => {
            if (e.target.closest('.rr-mg-pick')) { this._openChangerPicker(changer.querySelector('.rr-mg-menu').hidden); return; }
            const get = e.target.closest('[data-vo-changer-get]'); if (get) { e.stopPropagation(); this._openChangerPicker(false); this._getRevoiceModel(); return; }
            const del = e.target.closest('[data-vo-changer-delete]'); if (del) { e.stopPropagation(); this._deleteChanger(del.dataset.voChangerDelete); return; }
            const pick = e.target.closest('[data-vo-changer]');
            if (pick) { this._openChangerPicker(false); changer.querySelector('.rr-mg-pick')?.focus(); this._setChanger(pick.dataset.voChanger); }
        }, { signal });
        changer?.addEventListener('keydown', e => {
            const menu = changer.querySelector('.rr-mg-menu'); if (!menu) return;
            if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); this._openChangerPicker(false); changer.querySelector('.rr-mg-pick')?.focus(); }
        }, { signal });
        this.root.ownerDocument.addEventListener('pointerdown', e => { const menu = changer && changer.querySelector('.rr-mg-menu'); if (menu && !menu.hidden && !e.target.closest('.rr-vo-changer-picker')) this._openChangerPicker(false); }, { signal });
        q('.rr-vo-revoice-delivery')?.addEventListener('change', e => {
            const v = Number(e.target.value); this.revoice.delivery = VO_ITTS_DELIVERY.some(([d]) => d === v) ? v : 0.5;
            this._revoiceChanged();
        }, { signal });
        q('.rr-vo-revoice-language')?.addEventListener('change', e => {
            this.revoice.language = VO_ITTS_LANGUAGES[e.target.value] ? e.target.value : '';
            this._revoiceChanged();
        }, { signal });
        q('.rr-vo-revoice-words')?.addEventListener('change', e => {
            const text = e.target.value.trim();
            this._words = { serial: this._takeSerial, text, language: voGuessLanguage(text) };
            this._revoiceChanged();
        }, { signal });
        click('.rr-vo-revoice-go', () => this._revoiceAndPlay());
        // IndexTTS takes differ (on a Russian speaker, how accented from 0.77 to 0.99 English by a language-ID meter,
        // 2026-12-16): another take, kept if liked.
        click('.rr-vo-revoice-again', () => { this._ittsTake = (this._ittsTake || 1) + 1; this._revoiceAndPlay(); });
        click('.rr-vo-save', () => this._save(false));
        click('.rr-vo-save-as', () => this._save(true));
        q('.rr-vo-sources').addEventListener('click', e => {
            const b = e.target.closest('[data-source]'); if (!b) return;
            this.source = b.dataset.source;
            for (const tab of this.root.querySelectorAll('[data-source]')) tab.classList.toggle('is-on', tab === b);
            for (const pane of this.root.querySelectorAll('[data-pane]')) pane.hidden = pane.dataset.pane !== this.source;
            for (const el of this.root.querySelectorAll('.rr-vo-revoice, .rr-vo-line-head')) el.hidden = this.source === 'speech';
            this._saveConfig();
            this._warmSpeech();
            // The voice changer belongs to a recorded or opened line: the voice follows the source shown.
            if (this.take) this._renderVoice();
        }, { signal });
        q('.rr-vo-presets').addEventListener('click', e => {
            const row = e.target.closest('[data-preset]'); if (!row) return;
            const preset = RRVoiceDSP.PRESETS.find(p => p.id === row.dataset.preset);
            if (preset) this._applySettings(preset.settings, preset.id);
        }, { signal });
        q('.rr-vo-params').addEventListener('input', e => {
            const key = e.target.dataset && e.target.dataset.key; if (!key) return;
            this.settings[key] = RRVoiceDSP.clean({ ...this.settings, [key]: Number(e.target.value) })[key];
            const out = this.root.querySelector(`output[data-for="${key}"]`); if (out) out.textContent = this._show(key);
            this._changed();
        }, { signal });
        q('.rr-vo-trim').addEventListener('change', e => { this.trim = e.target.checked; this._changed(); }, { signal });
        q('.rr-vo-script').addEventListener('input', e => { this.script = e.target.value; this._saveConfigSoon(); }, { signal });
        q('.rr-vo-speaker').addEventListener('change', e => {
            this.speaker = e.target.value;
            const group = this.root.querySelector('.rr-vo-speaker-group'); if (group) group.textContent = this._t(voSpeakerGroup(this.speaker));
            this._saveConfig();
        }, { signal });
        q('.rr-vo-engine-picker').addEventListener('click', e => {
            if (e.target.closest('.rr-mg-pick')) { this._openEnginePicker(q('.rr-vo-engine-picker .rr-mg-menu').hidden); return; }
            const get = e.target.closest('[data-vo-get]'); if (get) { e.stopPropagation(); this._openEnginePicker(false); this._setEngine(get.dataset.voGet); this._getModel(); return; }
            const del = e.target.closest('[data-vo-delete]'); if (del) { e.stopPropagation(); this._deleteEngine(del.dataset.voDelete); return; }
            const row = e.target.closest('[data-vo-engine]'); if (!row) return;
            this._openEnginePicker(false);
            this._setEngine(row.dataset.voEngine);
            q('.rr-vo-engine-picker .rr-mg-pick')?.focus();
        }, { signal });
        q('.rr-vo-engine-picker').addEventListener('keydown', e => {
            const menu = q('.rr-vo-engine-picker .rr-mg-menu'); if (!menu) return;
            if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); this._openEnginePicker(false); q('.rr-vo-engine-picker .rr-mg-pick')?.focus(); return; }
            const rows = [...menu.querySelectorAll('[data-vo-engine]')], at = rows.indexOf(document.activeElement && document.activeElement.closest ? document.activeElement.closest('[data-vo-engine]') : null);
            if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !menu.hidden) { e.preventDefault(); rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus(); }
            if ((e.key === 'Enter' || e.key === ' ') && at >= 0 && e.target === rows[at]) { e.preventDefault(); rows[at].click(); }
        }, { signal });
        // A click outside the open list closes it.
        this.root.ownerDocument.addEventListener('pointerdown', e => { const menu = q('.rr-vo-engine-picker .rr-mg-menu'); if (menu && !menu.hidden && !e.target.closest('.rr-vo-engine-picker')) this._openEnginePicker(false); }, { signal });
        q('.rr-vo-omni-character').addEventListener('change', e => {
            const character = VO_OMNI_CHARACTERS.find(c => c.id === e.target.value);
            this.omni = voCleanOmni({ ...(character ? character.voice : this.omni), character: e.target.value, seed: this.omni.seed });
            for (const el of this.root.querySelectorAll('[data-omni]')) { if (el.type === 'checkbox') el.checked = this.omni.whisper; else el.value = this.omni[el.dataset.omni]; }
            this._saveConfig();
        }, { signal });
        q('.rr-vo-omni-voice').addEventListener('change', e => {
            const key = e.target.dataset && e.target.dataset.omni;
            if (key) {
                this.omni = voCleanOmni({ ...this.omni, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value, character: 'custom' });
                this.root.querySelector('.rr-vo-omni-character').value = 'custom';
            } else if (e.target.classList.contains('rr-vo-omni-seed')) {
                this.omni = voCleanOmni({ ...this.omni, seed: Math.floor(Number(e.target.value)) });
                e.target.value = this.omni.seed;
            }
            this._saveConfig();
        }, { signal });
        q('.rr-vo-language').addEventListener('change', e => { this.language = Object.prototype.hasOwnProperty.call(VO_LANGUAGES, e.target.value) ? e.target.value : ''; this._saveConfig(); }, { signal });
        q('.rr-vo-speaker-speed').addEventListener('change', e => { this.speakerSpeed = Math.min(2, Math.max(0.5, Number(e.target.value) || 1)); e.target.value = this.speakerSpeed; this._saveConfig(); }, { signal });
        q('.rr-vo-name').addEventListener('change', e => { this.name = sfxSafeFileName(e.target.value) || ''; e.target.value = this.name; this._saveConfig(); }, { signal });
        q('.rr-vo-folder').addEventListener('change', e => { this.folder = e.target.value; this._saveConfig(); }, { signal });
        const showQuality = () => { const row = this.root.querySelector('.rr-vo-quality-row'); if (row) row.hidden = this._lossless(); const label = this.root.querySelector('.rr-vo-quality-label'); if (label) label.textContent = this._qualityLabel(); };
        q('.rr-vo-format').addEventListener('change', e => { this.format = e.target.value; showQuality(); this._saveConfig(); }, { signal });
        q('.rr-vo-quality').addEventListener('input', e => { this.quality = Math.min(10, Math.max(1, Math.round(Number(e.target.value)))); showQuality(); this._saveConfigSoon(); }, { signal });
        q('.rr-vo-design-group').addEventListener('change', async e => {
            this.designGroup = await RRForgeDesigns.chooseGroup(e.target.value, this.designGroup, (text, v) => this._t(text, v));
            RRForgeDesigns.renderGroups(this.root.querySelector('.rr-vo-design-group'), this._designsDir(), this.designGroup, text => this._t(text));
        }, { signal });
        this.root.querySelector('.rr-gen').addEventListener('keydown', e => {
            if (e.key === ' ' && !e.target.closest('textarea, input, select, button')) { e.preventDefault(); if (this._playing) this._stop(); else this._play('voice'); }
            if ((e.key === 'Delete' || e.key === 'Backspace') && this._picked >= 0 && !e.target.closest('textarea, input, select')) { e.preventDefault(); this._removeMoment(); }
        }, { signal });
        this._wireMap(signal);
        this._wireWaves(signal);
        q('.rr-vo-emotions').addEventListener('click', e => {
            const chip = e.target.closest('[data-emotion]'); if (chip) this._setEmotion(chip.dataset.emotion);
            if (e.target.closest('.rr-vo-emotion-remove')) this._removeMoment();
        }, { signal });
        const strength = q('.rr-vo-strength input');
        strength.addEventListener('input', () => {
            const m = this.moments[this._picked]; if (!m) return;
            m.strength = Number(strength.value);
            this._showEmotionRow(); this._drawOverlay('voice');
            this._changed();
        }, { signal });
    }

    _saveConfigSoon() { clearTimeout(this._configTimer); this._configTimer = setTimeout(() => this._saveConfig(), 400); }

    /** A preset or a recipe's settings over the natural voice. */
    _applySettings(settings, presetId) {
        this.settings = RRVoiceDSP.clean(settings);
        this.presetId = presetId || '';
        for (const input of this.root.querySelectorAll('input[data-key]')) {
            input.value = this.settings[input.dataset.key];
            const out = this.root.querySelector(`output[data-for="${input.dataset.key}"]`); if (out) out.textContent = this._show(input.dataset.key);
        }
        for (const row of this.root.querySelectorAll('[data-preset]')) row.classList.toggle('is-active', row.dataset.preset === this.presetId);
        this._changed(true);
    }

    /** Something about the voice changed: drawn now, heard once it settles. */
    _changed(playAfter = false) {
        this._drawMap();
        this._saveConfigSoon();
        clearTimeout(this._renderTimer);
        // Played again after a change: from the part just changed, else from where the playhead was (an
        // emotion's edit used to start the line over from 0:00).
        const from = this._playFromTake !== null && this._playFromTake !== undefined ? this._playFromTake : this._toTake(this._head.voice || 0);
        this._playFromTake = null;
        this._renderTimer = setTimeout(() => this._renderVoice().then(() => {
            if (!playAfter) return;
            const at = this._toVoice(from), length = this.result ? this.result.duration : 0;
            this._play('voice', at > 0 && at < length - 0.05 ? at : 0);
        }), 180);
    }

    // ── Voice Map ─────────────────────────────────────────────────────────────
    _mapGeo(canvas) {
        const pad = 26, w = canvas.width, h = canvas.height;
        return {
            x: pitch => pad + (pitch - VO_MAP.pitch[0]) / (VO_MAP.pitch[1] - VO_MAP.pitch[0]) * (w - 2 * pad),
            y: size => pad + (size - VO_MAP.size[0]) / (VO_MAP.size[1] - VO_MAP.size[0]) * (h - 2 * pad),
            pitch: x => VO_MAP.pitch[0] + (x - pad) / (w - 2 * pad) * (VO_MAP.pitch[1] - VO_MAP.pitch[0]),
            size: y => VO_MAP.size[0] + (y - pad) / (h - 2 * pad) * (VO_MAP.size[1] - VO_MAP.size[0]),
            pad, w, h
        };
    }
    _drawMap() {
        const canvas = this.root && this.root.querySelector('.rr-vo-map'); if (!canvas) return;
        const g = canvas.getContext('2d'), geo = this._mapGeo(canvas), css = getComputedStyle(this.root);
        const accent = css.getPropertyValue('--color-accent').trim() || '#d4af37', text = css.getPropertyValue('--color-text-muted').trim() || '#999';
        const line = css.getPropertyValue('--color-border').trim() || '#444';
        g.clearRect(0, 0, geo.w, geo.h);
        g.strokeStyle = line; g.lineWidth = 1;
        g.strokeRect(geo.pad, geo.pad, geo.w - 2 * geo.pad, geo.h - 2 * geo.pad);
        g.beginPath(); g.moveTo(geo.x(0), geo.pad); g.lineTo(geo.x(0), geo.h - geo.pad); g.moveTo(geo.pad, geo.y(0)); g.lineTo(geo.w - geo.pad, geo.y(0)); g.stroke();
        g.fillStyle = text; g.font = '10px sans-serif';
        g.textAlign = 'left'; g.fillText(this._t('Lower'), geo.pad, geo.h - 8);
        g.textAlign = 'right'; g.fillText(this._t('Higher'), geo.w - geo.pad, geo.h - 8);
        g.textAlign = 'center'; g.fillText(this._t('Smaller'), geo.w / 2, 14);
        g.fillText(this._t('Bigger'), geo.w / 2, geo.h - 8);
        // The voices that sit somewhere of their own (a voice that only changes character stays at the middle, in the
        // list); a name that would run into one already written is left to its dot.
        const taken = [];
        for (const p of RRVoiceDSP.PRESETS) {
            const s = RRVoiceDSP.clean(p.settings);
            if (p.id !== 'natural' && s.pitch === 0 && s.size === 0) continue;
            const x = geo.x(s.pitch), y = geo.y(s.size), label = this._t(p.name), width = g.measureText(label).width;
            g.fillStyle = text; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
            const box = { x: Math.min(x + 5, geo.w - width - 2), y: y - 14, w: width, h: 12 };
            if (taken.some(b => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h)) continue;
            taken.push(box);
            g.textAlign = 'left'; g.fillText(label, box.x, y - 4);
        }
        const x = geo.x(this.settings.pitch), y = geo.y(this.settings.size);
        g.fillStyle = accent; g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#000'; g.lineWidth = 1.5; g.stroke();
    }
    _wireMap(signal) {
        const canvas = this.root.querySelector('.rr-vo-map'); if (!canvas) return;
        const at = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; };
        const set = e => {
            const geo = this._mapGeo(canvas), p = at(e), step = v => Math.round(v * 2) / 2;
            this.settings.pitch = RRVoiceDSP.clean({ pitch: step(geo.pitch(p.x)) }).pitch;
            this.settings.size = RRVoiceDSP.clean({ size: step(geo.size(p.y)) }).size;
            for (const key of ['pitch', 'size']) {
                const input = this.root.querySelector(`input[data-key="${key}"]`), out = this.root.querySelector(`output[data-for="${key}"]`);
                if (input) input.value = this.settings[key]; if (out) out.textContent = this._show(key);
            }
            this._drawMap();
        };
        let dragging = false;
        canvas.addEventListener('pointerdown', e => { dragging = true; canvas.setPointerCapture(e.pointerId); set(e); }, { signal });
        canvas.addEventListener('pointermove', e => { if (dragging) set(e); }, { signal });
        canvas.addEventListener('pointerup', () => { if (!dragging) return; dragging = false; this._changed(true); }, { signal });
        canvas.addEventListener('keydown', e => {
            const d = { ArrowLeft: ['pitch', -1], ArrowRight: ['pitch', 1], ArrowUp: ['size', -1], ArrowDown: ['size', 1] }[e.key]; if (!d) return;
            e.preventDefault();
            this.settings[d[0]] = RRVoiceDSP.clean({ ...this.settings, [d[0]]: this.settings[d[0]] + d[1] * (e.shiftKey ? 3 : 0.5) })[d[0]];
            const input = this.root.querySelector(`input[data-key="${d[0]}"]`), out = this.root.querySelector(`output[data-for="${d[0]}"]`);
            if (input) input.value = this.settings[d[0]]; if (out) out.textContent = this._show(d[0]);
            this._changed();
        }, { signal });
    }

    // ── Waveforms and the timeline ────────────────────────────────────────────
    _waveSamples(wave) {
        if (wave === 'take') return this.take ? { samples: this.take.samples, rate: this.take.rate } : null;
        return this.result ? { samples: this.result.getChannelData(0), rate: this.result.sampleRate } : null;
    }
    _waveSeconds(wave) { const w = this._waveSamples(wave); return w ? w.samples.length / w.rate : 0; }
    /** A second of the take as a second of the voice, and back (straight through until the voice is made). */
    _toVoice(sec) { return this._timeMap ? this._timeMap.toVoice(sec) : sec; }
    _toTake(sec) { return this._timeMap ? this._timeMap.toTake(sec) : sec; }
    /** A waveform with its time ruler, drawn once into a canvas of its own; the playhead and marks go over it. */
    _drawWave(canvas, wave) {
        if (!canvas) return;
        // Drawn at the size it is shown, in screen pixels, so its text and ruler stay readable at any width.
        const box = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
        const w = Math.max(120, Math.round(box.width || 900)), h = Math.max(60, Math.round(box.height || 110));
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
        const css = getComputedStyle(this.root), ruler = 16, mid = (h - ruler) / 2;
        const cache = document.createElement('canvas'); cache.width = canvas.width; cache.height = canvas.height;
        const g = cache.getContext('2d'), source = this._waveSamples(wave);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = css.getPropertyValue('--color-surface-sunken').trim() || 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, w, h);
        const muted = css.getPropertyValue('--color-text-muted').trim() || '#888';
        if (!source || !source.samples.length) {
            g.fillStyle = muted; g.font = '12px sans-serif'; g.textAlign = 'center';
            g.fillText(this._t('No take yet'), w / 2, h / 2 + 4);
        } else {
            const samples = source.samples, per = samples.length / (w * dpr);
            g.fillStyle = css.getPropertyValue('--color-accent').trim() || '#d4af37';
            for (let x = 0; x < w * dpr; x++) {
                let lo = 0, hi = 0;
                for (let i = Math.floor(x * per), end = Math.min(samples.length, Math.floor((x + 1) * per) + 1); i < end; i++) { const v = samples[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
                g.fillRect(x / dpr, mid - hi * mid, 1 / dpr, Math.max(1 / dpr, (hi - lo) * mid));
            }
            // The ruler: a tick every step, a number every label.
            const seconds = samples.length / source.rate;
            const { step, label, text } = rrWaveRuler(seconds, w);
            g.fillStyle = css.getPropertyValue('--color-bg-panel').trim() || '#222'; g.fillRect(0, h - ruler, w, ruler);
            g.strokeStyle = muted; g.fillStyle = muted; g.font = '10px sans-serif'; g.textAlign = 'left'; g.lineWidth = 1;
            for (let k = 0; k * step <= seconds + 1e-6; k++) {
                const s = k * step, x = Math.round(s / seconds * (w - 1)) + 0.5, major = Math.abs(s / label - Math.round(s / label)) < 1e-6;
                g.beginPath(); g.moveTo(x, h - ruler); g.lineTo(x, h - ruler + (major ? 7 : 4)); g.stroke();
                if (major && x < w - 30) g.fillText(text(s), x + 2, h - 3);
            }
        }
        (this._waveCache = this._waveCache || {})[wave] = { canvas: cache, w, h, dpr };
        this._drawOverlay(wave);
    }
    /** The waveform with the take's emotions, the part dragged across and the playhead over it; and the time shown. */
    _drawOverlay(wave) {
        const canvas = this.root && this.root.querySelector(`.rr-vo-wave-${wave}`), cache = this._waveCache && this._waveCache[wave];
        if (!canvas || !cache) return;
        const g = canvas.getContext('2d'), { w, h, dpr } = cache, ruler = 16, seconds = this._waveSeconds(wave);
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.drawImage(cache.canvas, 0, 0);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        const css = getComputedStyle(this.root), x = s => s / seconds * w;
        if (seconds > 0 && wave === 'voice') {
            const x = s => Math.min(w, Math.max(0, this._toVoice(s) / seconds * w));
            // Each moment a bar of its own colour in a row at the top (overlapping ones in rows below), over a tint.
            const rows = [], bars = [];
            this.moments.forEach((m, i) => {
                let row = rows.findIndex(end => end <= m.start + 1e-6);
                if (row < 0) { row = rows.length; rows.push(0); }
                rows[row] = m.end;
                bars.push({ index: i, x0: x(m.start), x1: Math.max(x(m.start) + 4, x(Math.min(seconds, m.end))), y0: 2 + row * 16, y1: 2 + row * 16 + 14 });
            });
            this._bars = bars;
            for (const bar of bars) {
                const m = this.moments[bar.index], colour = VO_EMOTION_COLOURS[m.emotion] || '#888';
                g.globalAlpha = Math.min(0.4, 0.08 + 0.12 * m.strength); g.fillStyle = colour; g.fillRect(bar.x0, 0, bar.x1 - bar.x0, h - ruler);
                g.globalAlpha = 0.9; g.fillRect(bar.x0, bar.y0, bar.x1 - bar.x0, bar.y1 - bar.y0); g.globalAlpha = 1;
                const emotion = RRVoiceDSP.EMOTIONS.find(e => e.id === m.emotion);
                g.font = 'bold 10px sans-serif'; g.textAlign = 'left'; g.fillStyle = '#111';
                if (emotion && bar.x1 - bar.x0 > 26) g.fillText(this._t(emotion.name) + (m.strength !== 1 ? ` ${Math.round(m.strength * 100)}%` : ''), bar.x0 + 4, bar.y1 - 3, bar.x1 - bar.x0 - 8);
            }
            const pickedBar = bars.find(bar => bar.index === this._picked);
            if (pickedBar) {
                // The chosen one outlined, with a grip at each edge to drag.
                const colour = VO_EMOTION_COLOURS[this.moments[this._picked].emotion] || '#888';
                g.strokeStyle = colour; g.lineWidth = 2; g.strokeRect(pickedBar.x0 + 1, 1, pickedBar.x1 - pickedBar.x0 - 2, h - ruler - 2);
                g.fillStyle = colour;
                for (const edge of [pickedBar.x0, pickedBar.x1]) g.fillRect(edge - 3, (h - ruler) / 2 - 12, 6, 24);
            }
            if (this._selection) {
                const a = x(this._selection.start), b = x(this._selection.end); // take seconds, shown on the voice
                g.fillStyle = css.getPropertyValue('--color-text').trim() || '#fff'; g.globalAlpha = 0.16; g.fillRect(a, 0, b - a, h - ruler); g.globalAlpha = 1;
                g.strokeStyle = g.fillStyle; g.setLineDash([4, 3]); g.lineWidth = 1; g.strokeRect(a + 0.5, 0.5, b - a - 1, h - ruler - 1); g.setLineDash([]);
            }
        }
        if (seconds > 0) {
            const at = Math.min(seconds, this._head[wave] || 0), px = Math.round(x(at)) + 0.5;
            g.strokeStyle = css.getPropertyValue('--color-accent-bright').trim() || '#fff'; g.lineWidth = 2;
            g.beginPath(); g.moveTo(px, 0); g.lineTo(px, h - ruler); g.stroke();
            g.fillStyle = g.strokeStyle; g.beginPath(); g.moveTo(px - 5, 0); g.lineTo(px + 5, 0); g.lineTo(px, 6); g.fill();
        }
        const time = this.root.querySelector(`.rr-vo-time[data-wave="${wave}"]`);
        if (time) time.textContent = seconds > 0 ? `${voTime(this._head[wave])} / ${voTime(seconds)}` : '';
    }
    _drawWaves() {
        if (!this.root) return;
        this._drawWave(this.root.querySelector('.rr-vo-wave-take'), 'take');
        this._drawWave(this.root.querySelector('.rr-vo-wave-voice'), 'voice');
    }
    /** Click a waveform to play it from there; drag across the take to choose a part, or across the voice to look for a place. */
    _wireWaves(signal) {
        // Redrawn when shown at another size. A size check twice a second: the page lives in the Forge's own window
        // while this code runs in the editor's, and neither a ResizeObserver nor that window's resize event reached
        // it there (measured: the canvas stayed 1034 px wide, shown at 410).
        const sizes = setInterval(() => {
            if (!this.root || !this.root.isConnected) return;
            for (const wave of ['take', 'voice']) {
                const canvas = this.root.querySelector(`.rr-vo-wave-${wave}`), cache = this._waveCache && this._waveCache[wave];
                if (!canvas || !cache) continue;
                const box = canvas.getBoundingClientRect();
                if (box.width > 0 && (Math.abs(box.width - cache.w) > 1 || Math.abs(box.height - cache.h) > 1)) { this._drawWaves(); break; }
            }
        }, 500);
        signal.addEventListener('abort', () => clearInterval(sizes));
        for (const canvas of this.root.querySelectorAll('.rr-vo-wave')) {
            const wave = canvas.dataset.wave;
            const secondsAt = e => { const r = canvas.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * this._waveSeconds(wave); };
            let down = null;
            const xAt = e => { const r = canvas.getBoundingClientRect(); return e.clientX - r.left; };
            const yAt = e => { const r = canvas.getBoundingClientRect(); return e.clientY - r.top; };
            /** What is under the pointer on the voice: a moment's edge or bar ({index, part: 'start'|'end'|'body'}), or nothing. */
            const hit = e => {
                if (wave !== 'voice' || !this._bars) return null;
                const px = xAt(e), py = yAt(e), picked = this._bars.find(b => b.index === this._picked);
                if (picked) for (const [part, edge] of [['start', picked.x0], ['end', picked.x1]]) if (Math.abs(px - edge) <= 6) return { index: picked.index, part };
                const bar = [...this._bars].reverse().find(b => py >= b.y0 && py <= b.y1 && px >= b.x0 - 4 && px <= b.x1 + 4);
                if (!bar) return null;
                return { index: bar.index, part: Math.abs(px - bar.x0) <= 5 ? 'start' : Math.abs(px - bar.x1) <= 5 ? 'end' : 'body' };
            };
            // Moments are kept in the take's seconds; on the voice they are dragged in its own and turned back.
            canvas.addEventListener('pointerdown', e => {
                if (!this._waveSeconds(wave)) return;
                const on = hit(e);
                down = { x: e.clientX, at: secondsAt(e), dragged: false, on };
                if (on) {
                    const m = this.moments[on.index];
                    down.moment = m; down.from = { start: this._toVoice(m.start), end: this._toVoice(m.end) };
                    this._picked = on.index; this._selection = null; this._showEmotionRow(); this._drawOverlay('voice');
                }
                try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* a pointer the page no longer has */ }
            }, { signal });
            canvas.addEventListener('pointermove', e => {
                if (!down) {
                    const on = hit(e);
                    canvas.style.cursor = !on ? '' : on.part === 'body' ? 'grab' : 'ew-resize';
                    return;
                }
                if (Math.abs(e.clientX - down.x) > 4) down.dragged = true;
                if (!down.dragged || wave !== 'voice') return;
                const at = secondsAt(e), length = this._waveSeconds(wave);
                if (down.moment) {
                    const m = down.moment, d = at - down.at, min = 0.05;
                    let start = down.from.start, end = down.from.end;
                    if (down.on.part === 'body') { const span = end - start; start = Math.min(length - span, Math.max(0, start + d)); end = start + span; }
                    else if (down.on.part === 'start') start = Math.min(end - min, Math.max(0, start + d));
                    else end = Math.max(start + min, Math.min(length, end + d));
                    m.start = Math.max(0, this._toTake(start)); m.end = Math.max(m.start + min, this._toTake(end));
                    this._picked = this.moments.indexOf(m);
                } else {
                    const a = Math.min(down.at, at), b = Math.max(down.at, at);
                    this._selection = { start: Math.max(0, this._toTake(a)), end: this._toTake(b) };
                    this._picked = -1; this._showEmotionRow();
                }
                this._drawOverlay('voice');
            }, { signal });
            canvas.addEventListener('pointerup', e => {
                if (!down) return;
                const { dragged, at, moment } = down; down = null;
                if (moment) {
                    // Resized or moved: heard again. Clicked: chosen, and the playhead put there.
                    this.moments.sort((a, b) => a.start - b.start);
                    this._picked = this.moments.indexOf(moment);
                    if (dragged) this._momentsChanged(); else { this._stop(); this._head.voice = at; this._showEmotionRow(); this._drawOverlay('voice'); }
                    return;
                }
                if (dragged && wave === 'voice') { if (!this._selection || this._selection.end - this._selection.start < 0.05) this._selection = null; this._showEmotionRow(); this._drawOverlay('voice'); return; }
                if (wave === 'voice') { this._selection = null; this._picked = -1; this._showEmotionRow(); }
                this._play(wave, at);
            }, { signal });
        }
    }
    /** The Emotion row as the take's choice stands: the picked moment's emotion lit, its strength, Remove, and a hint. */
    _showEmotionRow() {
        if (!this.root) return;
        const m = this.moments[this._picked];
        for (const chip of this.root.querySelectorAll('.rr-vo-emotion')) chip.classList.toggle('is-on', !!m && chip.dataset.emotion === m.emotion);
        const strength = this.root.querySelector('.rr-vo-strength'), remove = this.root.querySelector('.rr-vo-emotion-remove');
        if (strength) {
            strength.querySelector('input').disabled = !m; strength.classList.toggle('is-off', !m);
            strength.querySelector('input').value = m ? m.strength : 1;
            strength.querySelector('output').textContent = m ? Math.round(m.strength * 100) + '%' : '';
        }
        if (remove) remove.disabled = !m;
        const hint = this.root.querySelector('.rr-vo-emotion-hint');
        if (hint) hint.textContent = this._t(m ? 'Drag its edges to resize it, or its bar to move it.'
            : this._selection ? 'Pick an emotion for {a} to {b}.' : 'Drag across the voice, then pick an emotion.',
        this._selection ? { a: voTime(this._toVoice(this._selection.start)), b: voTime(this._toVoice(this._selection.end)) } : undefined);
    }
    /** An emotion for the part chosen (laid over whatever is there: emotions may overlap), the moment picked, or the whole take. */
    _setEmotion(emotion) {
        if (!this.take) { this._status(this._t('Speak, record or open a line first.')); return; }
        const picked = this.moments[this._picked];
        if (picked && !this._selection) picked.emotion = emotion;
        else {
            const part = this._selection || { start: 0, end: this._waveSeconds('take') };
            const made = { start: part.start, end: part.end, emotion, strength: 1 };
            this.moments.push(made);
            this.moments.sort((a, b) => a.start - b.start);
            this._picked = this.moments.indexOf(made);
            this._selection = null;
        }
        this._momentsChanged();
    }
    _removeMoment() {
        if (this._picked < 0) return;
        this.moments.splice(this._picked, 1);
        this._picked = -1;
        this._momentsChanged();
    }
    _momentsChanged() {
        this._showEmotionRow();
        this._drawOverlay('voice');
        // Heard from just before the part changed (in the take's seconds; placed in the new voice once it is made).
        const picked = this.moments[this._picked];
        this._playFromTake = picked ? Math.max(0, picked.start - 0.4) : null;
        this._changed(true);
    }

    // ── Making the voice ──────────────────────────────────────────────────────
    /** The take as the voice, with tone and space: an AudioBuffer (`this.result`). */
    async _renderVoice() {
        if (!this.take) { this.result = null; this._drawWaves(); return null; }
        // Changed into another voice (the voice changer), the voice is made from that: the same line in the same time.
        const base = this._revoiceWanted() && this._converted && this._converted.serial === this._takeSerial ? this._converted : this.take;
        const token = ++this._renderToken, s = this.settings, rate = base.rate;
        // Trimming moves the take's start: the moments move with it.
        const [cut, end] = this.trim ? RRVoiceDSP.trimRange(base.samples, rate) : [0, base.samples.length];
        let samples = cut === 0 && end === base.samples.length ? base.samples : base.samples.slice(cut, end);
        const moments = this.moments.map(m => ({ ...m, start: m.start - cut / rate, end: m.end - cut / rate }));
        const timing = {};
        samples = RRVoiceDSP.transform(samples, rate, s, moments, timing);
        const buffer = await VoiceoverStudio.renderEffects(samples, rate, s);
        if (token !== this._renderToken) return null;
        let out = buffer.getChannelData(0), cut2 = 0;
        if (this.trim) { const [a, b] = RRVoiceDSP.trimRange(out, rate, 0.004, 0.08); cut2 = a; out = out.slice(a, b); }
        // Where the take's moments land in the voice, and back: for drawing and dragging the emotions on the voice.
        const before = cut / rate, after = cut2 / rate;
        this._timeMap = { toVoice: sec => timing.toOut(sec - before) - after, toTake: sec => timing.toIn(sec + after) + before };
        out = RRVoiceDSP.level(out, s.volume);
        const result = new AudioBuffer({ length: out.length, sampleRate: rate, numberOfChannels: 1 });
        result.copyToChannel(out, 0);
        this.result = result;
        if (this.root) this._drawWaves();
        return result;
    }

    /** Tone (bass, presence, air, radio) and space (chorus, echo, room) on the Web Audio graph, offline. */
    static async renderEffects(samples, rate, s) {
        const tail = (s.echo > 0 ? Math.min(3, s.echoTime * 6) : 0) + (s.room > 0 ? s.roomSize : 0) + 0.1;
        const ctx = new OfflineAudioContext(1, samples.length + Math.ceil(tail * rate), rate);
        const input = ctx.createBuffer(1, samples.length, rate); input.copyToChannel(samples, 0);
        const src = ctx.createBufferSource(); src.buffer = input;
        const filter = (type, frequency, gain, Q) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; if (gain !== undefined) f.gain.value = gain; if (Q) f.Q.value = Q; return f; };
        const bass = filter('lowshelf', 220, s.bass), presence = filter('peaking', 2600, s.presence, 0.9), air = filter('highshelf', 7000, s.air);
        src.connect(bass); bass.connect(presence); presence.connect(air);
        const voice = ctx.createGain(); // the voice after tone: radio blended in
        const dry = ctx.createGain(); dry.gain.value = 1 - s.radio; air.connect(dry); dry.connect(voice);
        if (s.radio > 0) {
            const hp = filter('highpass', 380), lp = filter('lowpass', 3200), shaper = ctx.createWaveShaper(), wet = ctx.createGain();
            const curve = new Float32Array(1024); for (let i = 0; i < curve.length; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(x * 3) / Math.tanh(3); }
            shaper.curve = curve; wet.gain.value = s.radio * 1.2;
            air.connect(hp); hp.connect(lp); lp.connect(shaper); shaper.connect(wet); wet.connect(voice);
        }
        const out = ctx.createGain(); voice.connect(out);
        if (s.chorus > 0) {
            // Three more of the same voice, each a few milliseconds late and drifting: one speaker heard as several.
            [[0.019, 0.45, 0.0035], [0.027, 0.83, 0.0042], [0.034, 1.21, 0.0031]].forEach(([delay, speed, depth]) => {
                const d = ctx.createDelay(0.1), lfo = ctx.createOscillator(), amount = ctx.createGain(), g = ctx.createGain();
                d.delayTime.value = delay; lfo.frequency.value = speed; amount.gain.value = depth; g.gain.value = s.chorus * 0.55;
                lfo.connect(amount); amount.connect(d.delayTime); lfo.start();
                voice.connect(d); d.connect(g); g.connect(out);
            });
        }
        if (s.echo > 0) {
            const d = ctx.createDelay(1), feedback = ctx.createGain(), wet = ctx.createGain(), soft = filter('lowpass', 4500);
            d.delayTime.value = s.echoTime; feedback.gain.value = 0.25 + 0.4 * s.echo; wet.gain.value = 0.6 * s.echo;
            voice.connect(d); d.connect(soft); soft.connect(feedback); feedback.connect(d); soft.connect(wet); wet.connect(out);
        }
        if (s.room > 0) {
            const length = Math.max(1, Math.floor(s.roomSize * rate)), impulse = ctx.createBuffer(2, length, rate);
            let seed = 12345; const rand = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
            for (let c = 0; c < 2; c++) { const data = impulse.getChannelData(c); for (let i = 0; i < length; i++) data[i] = (rand() * 2 - 1) * Math.pow(1 - i / length, 2.6); }
            const conv = ctx.createConvolver(), wet = ctx.createGain(); conv.buffer = impulse; wet.gain.value = 0.55 * s.room;
            voice.connect(conv); conv.connect(wet); wet.connect(out);
        }
        out.connect(ctx.destination);
        src.start();
        return ctx.startRendering();
    }

    // ── Playing ───────────────────────────────────────────────────────────────
    /** Plays the take ('take', as it came) or the voice ('voice', the finished line) from `from` seconds, or from its playhead. */
    async _play(wave = 'voice', from) {
        // Only the latest request plays (owner, 2026-12-16: Play pressed while a voice was being made played both,
        // one over the other): each waits for its buffer, and one asked after it wins.
        const ticket = this._playTicket = (this._playTicket || 0) + 1;
        this._stop();
        let buffer;
        if (wave === 'take') {
            if (!this.take) return;
            buffer = new AudioBuffer({ length: this.take.samples.length, sampleRate: this.take.rate, numberOfChannels: 1 });
            buffer.copyToChannel(this.take.samples, 0);
        } else {
            buffer = this.result || await this._renderVoice();
        }
        if (ticket !== this._playTicket) return;
        if (!buffer) { this._status(this._t('Speak, record or open a line first.')); return; }
        let offset = from === undefined ? this._head[wave] || 0 : from;
        if (offset >= buffer.duration - 0.02) offset = 0;
        this._audio = this._audio || new AudioContext();
        if (this._audio.state === 'suspended') await this._audio.resume().catch(() => {});
        // A take finished, or a voice made, after the tool was left: not played over the next tool.
        if (!this._shown || ticket !== this._playTicket) return;
        this._stop();
        const node = this._audio.createBufferSource(); node.buffer = buffer; node.connect(this._audio.destination);
        const playing = { node, wave, offset, startedAt: this._audio.currentTime, duration: buffer.duration };
        node.onended = () => {
            if (this._playing !== playing) return;
            this._playing = null; this._head[wave] = 0;
            this._drawOverlay(wave);
        };
        node.start(0, offset);
        this._playing = playing;
        this._head[wave] = offset;
        const tick = () => {
            if (this._playing !== playing) return;
            this._head[wave] = Math.min(playing.duration, playing.offset + this._audio.currentTime - playing.startedAt);
            this._drawOverlay(wave);
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }
    /** Stops playing; the playhead stays where it got to, and Play goes on from there. */
    _stop() {
        if (this._sampleNode) { try { this._sampleNode.stop(); } catch (_) {} this._sampleNode = null; }
        const playing = this._playing; this._playing = null;
        if (!playing) return;
        try { playing.node.stop(); } catch (e) {}
        if (this._audio) this._head[playing.wave] = Math.min(playing.duration, playing.offset + this._audio.currentTime - playing.startedAt);
        this._drawOverlay(playing.wave);
    }

    /** A new take: kept on disk, drawn, and heard as the voice. */
    async _setTake(samples, rate, moments = []) {
        this.take = { samples, rate };
        this._takeSerial++; this._converted = null; this._ittsTake = 1;
        this.moments = RRVoiceDSP.cleanMoments(moments);
        this._selection = null; this._picked = -1; this._head = { take: 0, voice: 0 }; this._spokenKey = null;
        this._keepTake();
        this._saveConfig();
        this.result = null;
        this._drawWaves();
        this._showEmotionRow();
        const run = this._revoiceRun = (this._revoiceRun || 0) + 1;
        if (this._revoiceWanted()) { this._revoiceBusy = true; this._showRevoiceState(); try { await this._convert(); } finally { if (run === this._revoiceRun) { this._revoiceBusy = false; this._showRevoiceState(); } } }
        if (run !== this._revoiceRun) return;
        await this._renderVoice();
        if (run === this._revoiceRun) this._play('voice', 0);
    }

    // ── Sources ───────────────────────────────────────────────────────────────
    /**
     * How many speech workers to run side by side, and threads each: more on a bigger computer, one on a small one
     * (each worker holds its own copy of the model). Measured on 36.9 s of speech (32-thread desktop): one worker on one
     * thread 44.8 s, on four 26.6 s; two on two threads each 19.4 s; three 14.0 s.
     */
    static speechPlan(cores = 2, memoryGb = 8) {
        const workers = Math.max(1, Math.min(3, Math.floor(cores / 4), memoryGb >= 8 ? 3 : memoryGb >= 4 ? 2 : 1));
        return { workers, threads: Math.max(1, Math.min(2, Math.floor(cores / (2 * workers)) || 1)) };
    }
    /** A line as sentences, the way the speech worker splits one (. ! ? … and their full-width forms, the Devanagari stop). */
    static sentences(text) {
        return (String(text).match(/[^.!?…。！？।\n]+(?:[.!?…。！？।]+["'”’」』)）]*|\n|$)/g) || []).map(s => s.trim()).filter(Boolean);
    }
    /**
     * A sentence in pieces of at most `limit` characters, cut after a comma, semicolon, colon or dash where it can
     * be, else between words. On the graphics card, sentences of 190-225 characters (14-15 s of speech) came out as
     * noise or NaN, and fine on the processor (2026-12-12): the card is given shorter pieces.
     */
    static shortPieces(sentence, limit = 140) {
        const pieces = [];
        let rest = sentence.trim();
        while (rest.length > limit) {
            const head = rest.slice(0, limit + 1);
            let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '), head.lastIndexOf(' - '), head.lastIndexOf('、'), head.lastIndexOf('，'));
            if (cut < limit * 0.4) cut = head.lastIndexOf(' ');
            if (cut <= 0) cut = limit;
            pieces.push(rest.slice(0, cut + 1).trim());
            rest = rest.slice(cut + 1).trim();
        }
        if (rest) pieces.push(rest);
        return pieces;
    }
    /**
     * Whether speech can run on the graphics card: WebGPU with a real adapter (not a fallback or Chrome's software
     * SwiftShader). On the desktop's RTX 5070, 37.1 s of speech took 2.6 s against 14 s on three CPU workers. It
     * needs the full-precision model (onnx/model.onnx, 326 MB): the half-size one gave NaN on the card.
     */
    static async speechGpu() {
        try {
            const adapter = navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
            if (!adapter || adapter.isFallbackAdapter) return false;
            const info = adapter.info || {};
            return !/swiftshader/i.test(`${info.architecture || ''} ${info.description || ''} ${info.vendor === 'google' ? 'swiftshader' : ''}`);
        } catch (e) { return false; }
    }
    /**
     * The speech workers, as one: on the graphics card when it can (one worker in the editor where WebGPU has a real
     * adapter; on Linux, one in the speech helper process), else side by side on the processor (speechPlan), and back
     * to the processor if the card fails to load the model. `ask({type:'load'})` loads them; `ask({type:'speak',
     * parts, ...})` deals the parts' sentences out and puts the audio back in order with `bounds`.
     */
    _worker() {
        if (this._speech) return this._speech;
        const cpu = { ...VoiceoverStudio.speechPlan(navigator.hardwareConcurrency || 2, navigator.deviceMemory || 8), device: 'wasm', dtype: 'fp32' };
        const ready = (async () => {
            const gpuPlans = [];
            if (!this._gpuFailed && await VoiceoverStudio.speechGpu()) gpuPlans.push({ workers: 1, threads: 2, device: 'webgpu', dtype: 'fp32' });
            else if (!this._gpuFailed && VoiceoverStudio.helperPossible()) gpuPlans.push({ workers: 1, threads: 2, device: 'webgpu', dtype: 'fp32', helper: true });
            for (const plan of gpuPlans) {
                const gpu = this._speechPool(plan);
                try {
                    await gpu.ask({ type: 'load' });
                    // The card builds its programs on the first line spoken (1.7 s measured): a word now, not on the first Generate.
                    await gpu.ask({ type: 'speak', parts: ['Ready.'], voice: 'af_heart', speed: 1, language: 'a' });
                    this._speechDevice = 'gpu';
                    return gpu;
                } catch (error) {
                    console.warn('[VoiceoverStudio] speech on the graphics card failed; on the processor instead:', error);
                    gpu.close(); this._gpuFailed = true;
                }
            }
            this._speechDevice = 'cpu';
            return this._speechPool(cpu);
        })();
        this._speech = { ask: async message => (await ready).ask(message), close: () => { ready.then(pool => pool.close()); } };
        return this._speech;
    }
    /** One speech worker on the processor, made when the card first gets a sentence wrong, kept for later ones. */
    _processorSpeech() {
        if (this._processor) return this._processor;
        const cores = navigator.hardwareConcurrency || 2;
        this._processor = this._speechPool({ workers: 1, threads: Math.max(1, Math.min(4, Math.floor(cores / 2))), device: 'wasm', dtype: 'fp32' });
        return this._processor;
    }
    /** Whether a speech helper process could run here: Linux, with Node and an X display (XWayland on a Wayland desktop). */
    static helperPossible() {
        return typeof require === 'function' && typeof process !== 'undefined' && process.platform === 'linux' && !!process.env.DISPLAY && !process.env.RR_NO_SPEECH_HELPER;
    }
    /**
     * `plan.workers` speech workers on `plan.threads` threads each, on `plan.device` with the `plan.dtype` model; in
     * the speech helper process when `plan.helper`.
     */
    _speechPool(plan) {
        let done = 0, broken = false;
        const hooks = {
            sentence: () => this._status(this._t('Speaking… {n} sentences done', { n: ++done }), true),
            progress: m => { if (m.total > 0 && /\.onnx$/.test(m.file || '')) this._status(this._t('Downloading the speech model: {a} of {b} MB', { a: (m.loaded / 1e6).toFixed(0), b: (m.total / 1e6).toFixed(0) }), true); },
            failed: () => { broken = true; this._speech = null; this._speechReady = false; for (const other of workers) other.close(); }
        };
        const query = `threads=${plan.threads}&device=${plan.device}&dtype=${plan.dtype}${VoiceoverStudio.workerQuery || ''}`;
        const workers = Array.from({ length: plan.workers }, () => (plan.helper ? this._helperWorker(query, hooks) : this._localWorker(query, hooks)));
        const speak = async message => {
            done = 0;
            const items = [];
            (message.parts || [message.text || '']).forEach((text, part) => VoiceoverStudio.sentences(text).forEach(sentence => {
                for (const piece of plan.device === 'webgpu' ? VoiceoverStudio.shortPieces(sentence) : [sentence]) items.push({ part, sentence: piece });
            }));
            const shares = workers.map((_, k) => items.filter((_, i) => i % workers.length === k));
            const answers = await Promise.all(workers.map((w, k) => (shares[k].length ? w.ask({ ...message, parts: shares[k].map(item => item.sentence), text: undefined }) : null)));
            let rate = 24000, length = 0;
            for (const a of answers) if (a) { rate = a.rate || rate; length += a.data.length; }
            const pieces = items.map((item, i) => { const k = i % workers.length, j = Math.floor(i / workers.length), a = answers[k]; return a.data.subarray(a.bounds[j], a.bounds[j + 1]); });
            // A sentence the card got wrong (noise or NaN): spoken again on the processor.
            const broken = items.map((_, i) => i).filter(i => RRVoiceDSP.broken(pieces[i]));
            if (broken.length && plan.device === 'webgpu') {
                console.warn(`[VoiceoverStudio] ${broken.length} sentence(s) came out broken on the graphics card; spoken again on the processor`);
                try {
                    const again = await this._processorSpeech().ask({ ...message, parts: broken.map(i => items[i].sentence), text: undefined });
                    broken.forEach((i, n) => { pieces[i] = again.data.subarray(again.bounds[n], again.bounds[n + 1]); });
                } catch (error) { console.warn('[VoiceoverStudio] the processor could not speak them either', error); }
            }
            for (let i = 0; i < pieces.length; i++) pieces[i] = RRVoiceDSP.sanitize(pieces[i]);
            length = pieces.reduce((s, p) => s + p.length, 0);
            const data = new Float32Array(length), partCount = (message.parts || [0]).length, bounds = new Array(partCount + 1).fill(-1);
            let at = 0;
            items.forEach((item, i) => {
                const piece = pieces[i];
                if (bounds[item.part] < 0) bounds[item.part] = at;
                data.set(piece, at); at += piece.length;
            });
            bounds[partCount] = at;
            for (let p = partCount - 1; p >= 0; p--) if (bounds[p] < 0) bounds[p] = bounds[p + 1]; // a part with nothing to say
            return { type: 'spoken', rate, data, bounds };
        };
        return {
            close: () => { broken = true; for (const w of workers) w.close(); },
            ask: message => {
                if (broken) return Promise.reject(new Error('speech worker failed'));
                if (message.type === 'speak') return speak(message);
                return Promise.all(workers.map(w => w.ask(message))).then(all => all[0]);
            }
        };
    }
    /** A speech worker in this window: `{ ask(message) -> Promise, close() }`. */
    _localWorker(query, hooks) {
        const worker = new Worker(`src/forge/VoiceoverStudio/SpeechWorker.js?${query}`, { type: 'module' }), waiting = new Map();
        let next = 1;
        worker.onmessage = e => {
            const m = e.data || {};
            if (m.type === 'file') {
                // A model file the package does not ship: the copy downloaded into the user's models folder, if any.
                let data = null;
                try {
                    const found = window.RRForgeModels && typeof require === 'function' && RRForgeModels.locate(RRForgeModels.pack('speech'), m.path);
                    if (found) { const bytes = require('fs').readFileSync(found); data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }
                } catch (error) { console.warn('[VoiceoverStudio] model file', m.path, error); }
                worker.postMessage({ type: 'file', ask: m.ask, data }, data ? [data] : []);
                return;
            }
            if (m.type === 'progress') { hooks.progress(m); return; }
            if (m.type === 'sentence') { hooks.sentence(); return; }
            const w = waiting.get(m.id); if (!w) return;
            waiting.delete(m.id);
            if (m.type === 'error') w.reject(new Error(m.error)); else w.resolve(m);
        };
        worker.onerror = e => {
            for (const w of waiting.values()) w.reject(new Error(e.message || 'speech worker failed'));
            waiting.clear(); hooks.failed();
        };
        return {
            close: () => worker.terminate(),
            ask: message => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); worker.postMessage({ ...message, id }); })
        };
    }
    /**
     * A speech worker in the speech helper process (speech-helper.html): a second NW.js, windowless, on X11 with WebGPU
     * and Vulkan switched on, so the graphics card can speak on a Wayland desktop. It lives as long as this studio's
     * speech does: `{ ask(message) -> Promise, close() }`.
     */
    _helperWorker(query, hooks) {
        const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), crypto = require('crypto'), { spawn } = require('child_process');
        const base = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'rpg-reactor', 'speech-helper');
        const app = path.join(base, 'app'), profile = path.join(base, `profile-${process.pid}`), socketPath = path.join(base, `speech-${process.pid}.sock`);
        const editor = RRForgeModels.editorRoot();
        // The helper app: its own manifest (no window), the page, and links to the editor's src/ and libs/.
        fs.mkdirSync(app, { recursive: true });
        // Profiles and sockets an editor that has since closed left behind (it may close before its helper's tidy-up).
        for (const name of fs.readdirSync(base)) {
            const owner = Number((/^(?:profile-|speech-)(\d+)/.exec(name) || [])[1]);
            if (!owner || owner === process.pid) continue;
            let alive = true; try { process.kill(owner, 0); } catch (_) { alive = false; }
            if (!alive) fs.rmSync(path.join(base, name), { recursive: true, force: true });
        }
        fs.writeFileSync(path.join(app, 'package.json'), '{"name":"rpg-reactor-speech-helper","main":"index.html","window":{"show":false}}');
        fs.copyFileSync(path.join(editor, 'src', 'forge', 'VoiceoverStudio', 'speech-helper.html'), path.join(app, 'index.html'));
        for (const dir of ['src', 'libs']) {
            const link = path.join(app, dir), target = path.join(editor, dir);
            let current = null; try { current = fs.readlinkSync(link); } catch (_) { /* none yet */ }
            if (current !== target) { fs.rmSync(link, { recursive: true, force: true }); fs.symlinkSync(target, link); }
        }
        fs.rmSync(socketPath, { force: true });
        const token = crypto.randomBytes(16).toString('hex'), waiting = new Map();
        let next = 1, child = null, peer = null, pending = '', closed = false;
        const failAll = error => { for (const w of waiting.values()) w.reject(error); waiting.clear(); };
        const connected = new Promise((resolve, reject) => {
            const server = net.createServer(s => {
                s.on('data', chunk => {
                    pending += chunk.toString('utf8');
                    let line;
                    while ((line = pending.indexOf('\n')) >= 0) {
                        const text = pending.slice(0, line); pending = pending.slice(line + 1);
                        let m; try { m = JSON.parse(text); } catch (_) { continue; }
                        if (!peer) { if (m.type === 'hello' && m.token === token) { peer = s; resolve(); } else s.destroy(); continue; }
                        if (m.type === 'helper-error') { failAll(new Error(m.error)); continue; }
                        if (m.type === 'progress') { hooks.progress(m); continue; }
                        if (m.type === 'sentence') { hooks.sentence(); continue; }
                        if (m.data && m.data.f32) { const b = Buffer.from(m.data.f32, 'base64'); m.data = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }
                        const w = waiting.get(m.id); if (!w) continue;
                        waiting.delete(m.id);
                        if (m.type === 'error') w.reject(new Error(m.error)); else w.resolve(m);
                    }
                });
                s.on('close', () => { if (s === peer && !closed) { failAll(new Error('the speech helper stopped')); hooks.failed(); } });
            });
            server.listen(socketPath, () => {
                try { fs.chmodSync(socketPath, 0o600); } catch (_) { /* best effort */ }
                child = spawn(process.execPath, [`--user-data-dir=${profile}`, '--ozone-platform=x11', '--enable-unsafe-webgpu', '--enable-features=Vulkan', app], {
                    env: { ...process.env, RR_HELPER_SOCKET: socketPath, RR_HELPER_TOKEN: token, RR_HELPER_QUERY: query }, stdio: 'ignore'
                });
                child.on('exit', () => { if (!peer) reject(new Error('the speech helper did not start')); });
            });
            setTimeout(() => reject(new Error('the speech helper did not answer')), 30000);
            this._helperServers = (this._helperServers || []).concat(server);
        });
        const close = () => {
            closed = true;
            try { if (peer) peer.destroy(); } catch (_) { /* gone */ }
            try { if (child) child.kill(); } catch (_) { /* gone */ }
            for (const server of this._helperServers || []) try { server.close(); } catch (_) { /* closed */ }
            this._helperServers = [];
            fs.rmSync(socketPath, { force: true });
            setTimeout(() => fs.rmSync(profile, { recursive: true, force: true }), 3000);
        };
        return {
            close,
            ask: async message => {
                await connected;
                return new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); peer.write(JSON.stringify({ ...message, id }) + '\n'); });
            }
        };
    }
    async _speak() {
        const marks = VoiceoverStudio.parseMarks(this.script, s => this._t(s), this._engine() === 'omni' ? VO_OMNI_TAGS : null);
        const text = marks.parts.map(p => p.text).join(' ').trim();
        if (!text) { this._status(this._t('Type the line to speak first.')); return; }
        if (this._engine() === 'omni') { await this._speakOmni(marks); return; }
        const read = VoiceoverStudio.resolveLanguage(text, this.speaker, this.language);
        if (read.phrase) {
            const values = read.values && { other: this._t(read.values.other) };
            this._status(this._t(read.phrase, values));
            return;
        }
        // The same line, speaker, speed and language as the take already made: played again, not spoken again.
        const key = JSON.stringify([marks.parts, this.speaker, this.speakerSpeed, read.language]);
        if (this.take && this._spokenKey === key) { this._play('voice', 0); this._status(this._t('Unchanged since it was spoken: played again.')); return; }
        const button = this.root.querySelector('.rr-vo-speak'); if (button) button.disabled = true;
        this._status(this._t(!this._speechReady ? 'Getting the speech model ready…' : this._speechDevice === 'gpu' ? 'Speaking on the graphics card…' : 'Speaking…'), true);
        try {
            const spoken = await this._worker().ask({ type: 'speak', parts: marks.parts.map(p => p.text), voice: this.speaker, speed: this.speakerSpeed, language: read.language });
            this._speechReady = true;
            // Each marked part becomes a moment over the stretch of speech it made.
            const bounds = spoken.bounds || [0, spoken.data.length];
            const moments = marks.parts.map((p, i) => p.emotion && { start: bounds[i] / spoken.rate, end: bounds[i + 1] / spoken.rate, emotion: p.emotion, strength: 1 }).filter(Boolean);
            let note = this._t('Spoken in {language}.', { language: this._t(VO_LANGUAGES[read.language]) });
            if (marks.unknown.length) note += ' ' + this._t('Left out, not an emotion: {marks}.', { marks: marks.unknown.map(m => `[${m}]`).join(' ') });
            await this._setTake(spoken.data, spoken.rate, moments);
            this._spokenKey = key;
            this._status(note);
        } catch (error) {
            console.error('[VoiceoverStudio] speak', error);
            this._status(this._t('Could not speak: {error}', { error: error.message }));
        } finally { if (button && button.isConnected) button.disabled = false; }
    }
    /**
     * The line spoken by OmniVoice in the Forge's audio engine, in the voice described (`this.omni`). Each marked part,
     * in pieces of a few sentences, is one request; the same seed keeps one voice across them. Progress shows per piece.
     */
    async _speakOmni(marks) {
        const instruct = voOmniInstruct(this.omni), speed = this.speakerSpeed;
        const key = JSON.stringify(['omni', marks.parts, instruct, this.omni.seed, speed]);
        if (this.take && this._spokenKey === key) { this._play('voice', 0); this._status(this._t('Unchanged since it was spoken: played again.')); return; }
        if (!this._modelStatus().installed) { this._status(this._t('Download OmniVoice first (above the line).')); return; }
        const pieces = [];
        marks.parts.forEach((part, index) => {
            let group = '';
            for (const sentence of VoiceoverStudio.sentences(part.text)) {
                if (group && group.length + sentence.length > 400) { pieces.push({ index, text: group }); group = ''; }
                group = group ? `${group} ${sentence}` : sentence;
            }
            if (group) pieces.push({ index, text: group });
        });
        const button = this.root.querySelector('.rr-vo-speak'); if (button) button.disabled = true;
        const started = performance.now();
        try {
            const out = [], bounds = new Array(marks.parts.length + 1).fill(-1), failed = [];
            let rate = 24000, length = 0, backend = '';
            for (const [n, piece] of pieces.entries()) {
                this._status(this._t(!this._speechReady && n === 0 ? 'Getting the speech model ready…' : 'Speaking… {n} of {total}', { n: n + 1, total: pieces.length }), true);
                const fields = { text: piece.text, seed: this.omni.seed, options: { speed: String(speed) } };
                // A [whisper] part is whispered by the model itself (a real whisper, the same voice), not by the effect.
                const words = marks.parts[piece.index].emotion === 'whisper' ? voOmniInstruct({ ...this.omni, whisper: true }) : instruct;
                if (words) fields.options.instruct = words;
                // A broken answer is asked for again with more decoding steps: same voice number, so the same voice
                // (48 steps mended two of three broken short lines).
                let wav = null;
                for (const steps of [null, '48', '64']) {
                    const ask = steps ? { ...fields, options: { ...fields.options, num_inference_steps: steps } } : fields;
                    const result = await RRAudioEngine.run('omni', ask);
                    this._speechReady = true; backend = result.backend;
                    wav = voReadWav(new Uint8Array(result.wav.buffer, result.wav.byteOffset, result.wav.byteLength));
                    if (!voOmniBroken(wav.samples, wav.rate)) break;
                    if (steps === '64') failed.push(piece.text);
                }
                wav.samples = voNoDrift(wav.samples, wav.rate);
                rate = wav.rate;
                if (bounds[piece.index] < 0) bounds[piece.index] = length;
                // A short breath of silence between pieces, as between sentences.
                const gap = out.length ? new Float32Array(Math.round(rate * 0.15)) : null;
                if (gap) { out.push(gap); length += gap.length; }
                out.push(RRVoiceDSP.sanitize(wav.samples)); length += wav.samples.length;
            }
            bounds[marks.parts.length] = length;
            for (let p = marks.parts.length - 1; p >= 0; p--) if (bounds[p] < 0) bounds[p] = bounds[p + 1];
            const data = new Float32Array(length); let at = 0, peak = 0; for (const piece of out) { data.set(piece, at); at += piece.length; }
            // OmniVoice hands its audio back at half scale (every take peaked at 0.50, 2026-12-12): one gain for the
            // whole take brings it to Kokoro's level, the pieces kept level with each other.
            for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
            if (peak > 0.01 && peak < 0.9) { const gain = 0.9 / peak; for (let i = 0; i < data.length; i++) data[i] *= gain; }
            const moments = marks.parts.map((p, i) => p.emotion && p.emotion !== 'whisper' && { start: bounds[i] / rate, end: bounds[i + 1] / rate, emotion: p.emotion, strength: 1 }).filter(Boolean);
            await this._setTake(data, rate, moments);
            this._spokenKey = key;
            let note = this._t('Spoken by OmniVoice in {t} s on the {where}.', { t: ((performance.now() - started) / 1000).toFixed(1), where: this._t(backend === 'cpu' ? 'processor' : 'graphics card') });
            if (marks.unknown.length) note += ' ' + this._t('Left out, not an emotion: {marks}.', { marks: marks.unknown.map(m => `[${m}]`).join(' ') });
            if (failed.length) note += ' ' + this._t('OmniVoice could not say “{words}” cleanly: reword it, join it to the next sentence, or try another Variation.', { words: failed.join(' / ') });
            this._status(note);
        } catch (error) {
            console.error('[VoiceoverStudio] OmniVoice', error);
            this._status(this._t('Could not speak: {error}', { error: error.message }));
        } finally { if (button && button.isConnected) button.disabled = false; }
    }

    /**
     * A line with emotion marks ([sad] words [angry] more words [normal] calm again) as parts to speak in turn:
     * `{ parts: [{ text, emotion|null }], unknown: [mark] }`. A mark is an emotion's id or its name in the editor's
     * language; [normal] (or [neutral], [none]) ends one. Unknown marks are left out of the speech.
     */
    static parseMarks(script, translate = s => s, keep = null) {
        const names = new Map();
        for (const e of RRVoiceDSP.EMOTIONS) { names.set(e.id, e.id); names.set(String(translate(e.name)).toLowerCase(), e.id); }
        const ends = new Set(['normal', 'neutral', 'none', String(translate('Normal')).toLowerCase()]);
        const parts = [], unknown = [], source = String(script || '');
        let emotion = null, at = 0;
        const add = text => { if (text.trim()) parts.push({ text: text.trim(), emotion }); };
        for (const match of source.matchAll(/\[([^\]\n]{1,30})\]/g)) {
            const key = match[1].trim().toLowerCase();
            // A tag the engine reads itself ([laughter], [sigh]…): left in the words, which run on past it.
            if (keep && keep.has(key)) continue;
            add(source.slice(at, match.index));
            if (names.has(key)) emotion = names.get(key);
            else if (ends.has(key)) emotion = null;
            else unknown.push(match[1].trim());
            at = match.index + match[0].length;
        }
        add(source.slice(at));
        return { parts, unknown };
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
        const box = this.root && (this.root.querySelector('.rr-vo-speech-status:not([hidden])') && this.source === 'speech' ? this.root.querySelector('.rr-vo-speech-status') : null);
        if (box) box.textContent = text;
        this._showSaveStatus(text, keep);
    }

    async _listMicrophones() {
        const select = this.root.querySelector('.rr-vo-mic'); if (!select || !navigator.mediaDevices?.enumerateDevices) return;
        try {
            const devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default');
            for (const d of devices) { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || this._t('Microphone {n}', { n: select.options.length }); if (d.deviceId === this._micId) o.selected = true; select.appendChild(o); }
            select.onchange = () => { this._micId = select.value; };
        } catch (e) { /* none listed: the default is used */ }
    }
    // ── The voice changer ─────────────────────────────────────────────────────
    /**
     * What OmniVoice says as a voice's sample: calm sentences with every kind of sound in them, about nine seconds (the
     * first build's one sentence was about five; more of the voice gives the changer more of its sound to take).
     */
    static REVOICE_SAMPLE = 'The morning light came slowly over the hills, and one by one the windows of the village began to glow. '
        + 'Somewhere a dog was barking, a kettle whistled, and the baker pushed open his heavy wooden door.';
    /** The voices a line can become: its own (''), one OmniVoice speaks a sample of ('omni'), or a sample's ('file'). */
    static revoiceTargets() { return ['', 'omni', 'real', 'file']; }
    /** The OmniVoice description of the voice to become, and its voice number. */
    _revoiceOmni() { return { instruct: voOmniInstruct(this.revoice.omni), seed: this.revoice.omni.seed }; }
    /** What the take becomes now: the target and its sample, so a new one is made only when one of them changes. */
    _revoiceKey() {
        const target = this.revoice.target;
        const words = this.revoice.changer === 'itts' && this._words && this._words.serial === this._takeSerial ? [this._words.text, this.revoice.language, this.revoice.delivery] : null;
        return JSON.stringify([this._takeSerial, this._ittsTake || 1, this.revoice.changer, target, target === 'omni' ? this._revoiceOmni() : null, target === 'file' ? this.revoice.file : '', target === 'real' ? this.revoice.real : null, words]);
    }
    /** Whether the changer's model (and the engine it runs in) is on this computer. */
    _revoiceReady() {
        if (typeof require !== 'function' || !window.RRAudioEngine || !window.RRForgeModels) return false;
        const id = this.revoice.changer;
        try { return RRAudioEngine.supported(id) && RRAudioEngine.builds(id) && !this._changerMissing(id).length; } catch (_) { return false; }
    }
    /** The packs a changer still needs here (the engine, its model, and the models it asks first: the accent changer's speech to text). */
    _changerMissing(id) {
        const changer = VO_CHANGERS.find(c => c.id === id), packs = [];
        for (const model of [id, ...(changer.extra || [])]) for (const pack of RRAudioEngine.needs(model).packs) if (!packs.some(p => p.id === pack.id)) packs.push(pack);
        if (this.revoice.target === 'real') { const voices = RRForgeModels.pack('voice-accents'); if (!RRForgeModels.status(voices).installed) packs.push(voices); }
        return packs;
    }
    async _setChanger(id) {
        if (!VO_CHANGERS.some(c => c.id === id) || id === this.revoice.changer) return;
        this.revoice.changer = id;
        this._showRevoice(); this._revoiceChanged();
    }
    _revoiceWanted() { return this.source !== 'speech' && !!this.revoice.target && this._revoiceReady(); }
    /** Where a voice changer stands here (as `_engineState` for the voice models). */
    _changerState(id) {
        const state = { runs: false, missing: 0, onDisk: 0, removable: false };
        if (typeof require !== 'function' || !window.RRForgeModels || !window.RRAudioEngine) return state;
        try {
            const changer = VO_CHANGERS.find(c => c.id === id), pack = RRForgeModels.pack(changer.pack);
            state.runs = RRAudioEngine.supported(id); state.built = RRAudioEngine.builds(id);
            if (state.runs && state.built) state.missing = this._changerMissing(id).reduce((n, p) => n + RRForgeModels.status(p).missingBytes, 0);
            state.removable = RRForgeModels.removable(pack);
            if (!state.missing) state.onDisk = RRForgeModels.bytes(pack) + (changer.extra || []).reduce((n, m) => n + RRForgeModels.bytes(RRForgeModels.pack(RRAudioEngine.MODELS[m].pack)), 0);
        } catch (error) { console.warn('[VoiceoverStudio] voice changer state', error); }
        return state;
    }
    /** The voice changer, chosen from a list as the voice model is: what it does, its size, Download or Delete. */
    _renderChangerPicker() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), mb = b => (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB');
        const current = VO_CHANGERS.find(c => c.id === this.revoice.changer) || VO_CHANGERS[0], now = this._changerState(current.id);
        const badgeOf = c => c.id === 'mio' ? ` <span class="rr-mg-recommended" title="${t('Our pick: quick, and keeps the feeling of the line')}">${t('Recommended')}</span>` : '';
        const option = c => {
            const st = this._changerState(c.id);
            const right = !st.runs ? `<span class="rr-mg-ready">${t('Desktop editor only')}</span>`
                : !st.built ? `<span class="rr-mg-ready">${t('Needs a newer audio engine')}</span>`
                : st.missing ? `<button class="rr-btn-chip rr-mg-get" data-vo-changer-get="${c.id}" title="${t('Download it to this computer, once')}">${t('Download')} (${mb(st.missing)})</button>`
                : `<span class="rr-mg-ready">${st.onDisk ? mb(st.onDisk) : ''}</span>${st.removable ? `<button class="rr-btn-chip rr-mg-delete" data-vo-changer-delete="${c.id}" title="${t('Delete it from this computer to free the space (it can be downloaded again)')}">${t('Delete')}</button>` : ''}`;
            return `<div class="rr-mg-option${c === current ? ' is-on' : ''}" role="option" aria-selected="${c === current}" data-vo-changer="${c.id}" tabindex="-1">
                <div class="rr-mg-option-text"><span class="rr-mg-model-name">${esc(c.title)}${badgeOf(c)}</span><span class="rr-mg-model-note">${t(c.note)}</span></div>
                <div class="rr-mg-option-state">${right}</div></div>`;
        };
        const label = this._gettingRevoice ? esc(this._t('Downloading… {p}%', { p: this._gettingRevoice.pct || 0 })) : !now.runs ? t('Desktop editor only') : !now.built ? t('Needs a newer audio engine') : now.missing ? `${t('Not downloaded')} (${mb(now.missing)})` : '';
        return `<div class="rr-mg-pick-wrap"><button class="rr-input rr-mg-pick" aria-haspopup="listbox" aria-expanded="false"><span class="rr-mg-model-name">${esc(current.title)}${badgeOf(current)}</span>${label ? `<span class="rr-mg-pick-state">${label}</span>` : ''}<span class="rr-mg-pick-arrow">▾</span></button>
            <div class="rr-mg-menu" role="listbox" aria-label="${t('Voice changer')}" hidden>${VO_CHANGERS.map(option).join('')}</div></div>`;
    }
    _refreshChanger() {
        const box = this.root && this.root.querySelector('.rr-vo-changer-picker'); if (!box) return;
        const open = !box.querySelector('.rr-mg-menu')?.hidden;
        box.innerHTML = this._renderChangerPicker();
        if (open) this._openChangerPicker(true);
    }
    _openChangerPicker(open) {
        const box = this.root && this.root.querySelector('.rr-vo-changer-picker'), menu = box && box.querySelector('.rr-mg-menu'), button = box && box.querySelector('.rr-mg-pick'); if (!menu || !button) return;
        menu.hidden = !open; button.setAttribute('aria-expanded', String(open));
        if (open) (menu.querySelector('.is-on') || menu.firstElementChild)?.focus();
    }
    async _deleteChanger(id) {
        const changer = VO_CHANGERS.find(c => c.id === id), pack = RRForgeModels.pack(changer.pack), mb = Math.round(RRForgeModels.bytes(pack) / 1048576);
        if (!(await RRDialog.confirm(this._t('Delete {name} from this computer? It frees {mb} MB; you can download it again whenever you want it.', { name: changer.title, mb }), { title: this._dialogTitle(), ok: this._t('Delete'), kind: 'warning' }))) return;
        if (window.RRAudioEngine) RRAudioEngine.stop(); // the engine may hold the file open
        try {
            const freed = RRForgeModels.remove(pack);
            this._status(this._t('{name} deleted: {mb} MB freed.', { name: changer.title, mb: Math.round(freed / 1048576) }));
        } catch (error) { this._status(this._t('Could not delete it: {error}', { error: error.message })); }
        this._converted = null;
        this._showRevoice();
        if (this.take) this._renderVoice();
    }
    _showRevoice() {
        const box = this.root && this.root.querySelector('.rr-vo-revoice'); if (!box) return;
        const target = this.revoice.target;
        for (const el of box.querySelectorAll('.rr-vo-revoice-omni-only')) el.hidden = target !== 'omni';
        for (const el of box.querySelectorAll('.rr-vo-revoice-file-only')) el.hidden = target !== 'file';
        for (const el of box.querySelectorAll('.rr-vo-revoice-real-only')) el.hidden = target !== 'real';
        // The selects show the settings as they are (a setting changed in code, or a loaded voice, included).
        const sync = (sel, value) => { const el = box.querySelector(sel); if (el && el.value !== String(value)) el.value = String(value); };
        sync('.rr-vo-revoice-target', target); sync('.rr-vo-revoice-delivery', this.revoice.delivery); sync('.rr-vo-revoice-language', this.revoice.language);
        sync('[data-revoice-real="accent"]', this.revoice.real.accent); sync('[data-revoice-real="gender"]', this.revoice.real.gender);
        const from = box.querySelector('.rr-vo-revoice-real-from'), speaker = target === 'real' ? this._realVoice() : null;
        if (from) from.textContent = speaker && speaker.from ? this._t('From {place}', { place: speaker.from }) : '';
        const hear = box.querySelector('.rr-vo-revoice-hear'); if (hear) hear.hidden = !target || (target === 'file' && !this.revoice.file);
        const name = box.querySelector('.rr-vo-revoice-file-name'); if (name) name.textContent = this.revoice.file || '';
        const accent = this.revoice.changer === 'itts';
        for (const el of box.querySelectorAll('.rr-vo-revoice-itts-only')) el.hidden = !accent || !target;
        const words = box.querySelector('.rr-vo-revoice-words');
        if (words && document.activeElement !== words) words.value = this._words && this._words.serial === this._takeSerial ? this._words.text : '';
        this._refreshChanger();
        // As Text to Speech's: a notice under the picker while the changer is not on this computer.
        const model = box.querySelector('.rr-vo-revoice-model'), note = box.querySelector('.rr-vo-revoice-note');
        const st = this._changerState(this.revoice.changer), ready = this._revoiceReady();
        model.hidden = ready || !st.runs || !st.built;
        if (!model.hidden && !this._gettingRevoice) model.querySelector('.rr-vo-revoice-model-text').textContent = accent
            ? this._t('The accent changer needs its models ({mb} MB), downloaded once.', { mb: Math.round(st.missing / 1048576) })
            : this._t('The voice changer needs its model ({mb} MB), downloaded once.', { mb: Math.round(st.missing / 1048576) });
        let omniMissing = false;
        try { omniMissing = !RRForgeModels.status(RRForgeModels.pack('voice-omni')).installed; } catch (_) { /* no packs here */ }
        let text = '';
        if (!st.runs) text = this._t('The voice changer needs the desktop editor\'s audio engine.');
        else if (!st.built) text = this._t('IndexTTS needs a newer audio engine than this computer has: it comes with the next update.');
        else if (!target) text = this._t('Pick a voice to become: your line keeps its timing and feeling, in that voice. The voices on the left work on it as before.');
        else if (target === 'omni' && omniMissing) text = this._t('OmniVoice voices need OmniVoice: download it from Text to Speech › Voice model, or choose a sound file of the voice.');
        else if (target === 'file' && !this.revoice.file) text = this._t('Choose a sound file of the voice: a few seconds of clear speech.');
        else if (target === 'real' && !accent) text = this._t('Your line takes on this speaker\'s voice. MioCodec keeps your own pronunciation: for the speaker\'s accent too, pick IndexTTS 2.5 in Voice changer.');
        else if (accent && target) text = this._t('Your line is spoken again in this voice and accent, your recording guiding its feeling. It says the Spoken words above: correct any, then Change Voice.');
        else if (target === 'omni') text = this._t('Your line keeps your words, timing and feeling, and takes on this voice. It also keeps your pronunciation: for an accent, say the line in it yourself (Hear the Voice plays it to copy).');
        else if (ready) text = this._t('Your line plays in the chosen voice; Play Original plays it as you said it.');
        if (note) note.textContent = text;
        this._showRevoiceState();
    }
    /**
     * The voice the line becomes, played: OmniVoice's sample of it, or the chosen file's. Changing a voice keeps the
     * speaker's pronunciation (owner, 2026-12-16: every accent "sounds American, just like me"), so an accent is the
     * speaker's to perform, and this is the voice to copy. A second press stops it.
     */
    async _hearRevoiceSample() {
        if (this._sampleNode) { this._stop(); return; }
        const ticket = this._playTicket = (this._playTicket || 0) + 1;
        try {
            if (this.revoice.target === 'omni' && !RRAudioEngine.supported('omni')) throw new Error(this._t('The voice changer needs the desktop editor\'s audio engine.'));
            const file = await this._revoiceSample();
            const bytes = require('fs').readFileSync(file);
            this._audio = this._audio || new AudioContext();
            const buffer = await this._audio.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
            if (ticket !== this._playTicket) return;
            this._stop();
            const node = this._audio.createBufferSource(); node.buffer = buffer; node.connect(this._audio.destination);
            node.onended = () => { if (this._sampleNode === node) this._sampleNode = null; };
            this._sampleNode = node; node.start();
            this._status(this._t('Playing the voice to become.'));
        } catch (error) { this._status(this._t('The voice could not be played: {error}', { error: error.message })); }
    }
    async _setRevoiceTarget(target) {
        this.revoice.target = VoiceoverStudio.revoiceTargets().includes(target) ? target : '';
        this._saveConfig();
        this._showRevoice();
        if (target === 'file' && !this.revoice.file) { this._pickRevoiceSample(); return; }
        this._revoiceChanged();
    }
    async _revoiceAndPlay() {
        if (!this.take || this.source === 'speech') return;
        const run = this._revoiceRun = (this._revoiceRun || 0) + 1;
        this._revoiceBusy = true; this._showRevoiceState();
        try { if (this._revoiceWanted()) await this._convert(); }
        finally { if (run === this._revoiceRun) { this._revoiceBusy = false; this._showRevoiceState(); } }
        if (run !== this._revoiceRun) return; // a later request plays its own voice
        await this._renderVoice();
        if (run === this._revoiceRun) this._play('voice', 0);
    }
    /** A voice setting changed: kept, and the voice shown marked out of date until Change Voice (owner, 2026-12-16: a change quietly remade the voice, with no button to say how). */
    _revoiceChanged() {
        this._saveConfig();
        this._showRevoiceState();
        if (this.take && this.source !== 'speech' && !this._revoiceWanted()) this._renderVoice(); // My own voice: nothing to make
    }
    /** The line under Change Voice: what pressing it would do, or that the voice below is current. */
    _showRevoiceState() {
        const box = this.root && this.root.querySelector('.rr-vo-revoice'); if (!box) return;
        const go = box.querySelector('.rr-vo-revoice-go'), state = box.querySelector('.rr-vo-revoice-state');
        const ready = this._revoiceReady(), target = this.revoice.target, made = this._converted && this._converted.serial === this._takeSerial;
        let text = '';
        if (this._revoiceBusy) text = this._t('Working…');
        else if (!target) text = '';
        else if (!ready) text = '';
        else if (!this.take) text = this._t('Record or open a line first.');
        else if (made && this._converted.key === this._revoiceKey()) text = this._t('The voice below is made with these settings.');
        else if (made) text = this._t('Settings changed: press Change Voice to hear them.');
        else text = this._t('Press Change Voice to make your line in this voice.');
        if (go) go.disabled = !!this._revoiceBusy || !target || !ready || !this.take;
        const again = box.querySelector('.rr-vo-revoice-again');
        if (again) { again.hidden = this.revoice.changer !== 'itts' || !target; again.disabled = !!this._revoiceBusy || !made || !ready; }
        if (state) { state.textContent = text; state.classList.toggle('is-stale', !!made && !this._revoiceBusy && this._converted.key !== this._revoiceKey()); }
    }
    /** A sound file of the voice to become: its first ten seconds kept as the changer's sample. */
    _pickRevoiceSample() {
        const picker = document.createElement('input');
        picker.type = 'file'; picker.accept = 'audio/*,.ogg,.wav,.mp3,.m4a,.flac'; picker.style.display = 'none';
        picker.addEventListener('change', async () => {
            const file = picker.files && picker.files[0]; picker.remove(); if (!file) return;
            try {
                this._audio = this._audio || new AudioContext();
                const decoded = await this._audio.decodeAudioData(await file.arrayBuffer());
                const samples = decoded.getChannelData(0).slice(0, Math.round(decoded.sampleRate * 10));
                const fs = require('fs'); fs.mkdirSync(this._dir('revoice'), { recursive: true });
                fs.writeFileSync(this._dir('revoice', 'ref-file.wav'), voWav(samples, decoded.sampleRate));
                this.revoice = { ...this.revoice, target: 'file', file: file.name };
                this._saveConfig();
                const select = this.root.querySelector('.rr-vo-revoice-target'); if (select) select.value = 'file';
                this._showRevoice(); this._revoiceChanged();
            } catch (error) { this._status(this._t('{name} could not be read: {error}', { name: file.name, error: error.message })); }
        });
        picker.addEventListener('cancel', () => { picker.remove(); if (!this.revoice.file) { this.revoice.target = ''; this._saveConfig(); const s = this.root.querySelector('.rr-vo-revoice-target'); if (s) s.value = ''; this._showRevoice(); } });
        document.body.appendChild(picker); picker.click();
    }
    /** The sample of the voice to become, as a WAV path: the chosen file's, or one OmniVoice speaks once and keeps. */
    /** The chosen real speaker from the voice-accents pack's voices.json, or null when the pack is not here. */
    _realVoice() {
        try {
            const pack = RRForgeModels.pack('voice-accents'), list = RRForgeModels.locate(pack, 'voices.json'); if (!list) return null;
            const voices = (this._realVoices = this._realVoices || JSON.parse(require('fs').readFileSync(list, 'utf8')).voices);
            return voices.find(v => v.id === this.revoice.real.accent && v.gender === this.revoice.real.gender) || null;
        } catch (_) { return null; }
    }
    async _revoiceSample() {
        const fs = require('fs'), path = require('path');
        fs.mkdirSync(this._dir('revoice'), { recursive: true });
        if (this.revoice.target === 'real') {
            const voice = this._realVoice(), source = voice && RRForgeModels.locate(RRForgeModels.pack('voice-accents'), voice.file);
            if (!source) throw new Error(this._t('The accent voices are not downloaded yet.'));
            const file = this._dir('revoice', `ref-real-${voice.id}-${voice.gender}.wav`);
            if (fs.existsSync(file)) return file;
            const bytes = fs.readFileSync(source);
            this._audio = this._audio || new AudioContext();
            const decoded = await this._audio.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
            fs.writeFileSync(file, voWav(decoded.getChannelData(0), decoded.sampleRate));
            return file;
        }
        if (this.revoice.target === 'file') {
            const file = this._dir('revoice', 'ref-file.wav');
            if (!fs.existsSync(file)) throw new Error(this._t('Choose a sound file of the voice first.'));
            return file;
        }
        const omni = this._revoiceOmni();
        const name = 'ref-' + require('crypto').createHash('sha1').update(JSON.stringify([VoiceoverStudio.REVOICE_SAMPLE, omni])).digest('hex').slice(0, 16) + '.wav';
        const file = path.join(this._dir('revoice'), name);
        if (fs.existsSync(file)) return file;
        if (RRAudioEngine.needs('omni').packs.length) throw new Error(this._t('OmniVoice voices need OmniVoice: download it from Text to Speech › Voice model, or choose a sound file of the voice.'));
        this._status(this._t('Making a sample of the voice…'), true);
        // A few calm sentences in the voice: what the changer takes its sound from.
        const result = await RRAudioEngine.run('omni', { text: VoiceoverStudio.REVOICE_SAMPLE, seed: omni.seed, options: { instruct: omni.instruct } });
        const wav = voReadWav(new Uint8Array(result.wav.buffer, result.wav.byteOffset, result.wav.byteLength));
        const samples = voNoDrift(wav.samples, wav.rate);
        let peak = 0; for (const v of samples) peak = Math.max(peak, Math.abs(v));
        if (peak > 0.01 && peak < 0.9) for (let i = 0; i < samples.length; i++) samples[i] *= 0.9 / peak;
        fs.writeFileSync(file, voWav(samples, wav.rate));
        return file;
    }
    /**
     * The take changed into the chosen voice (kept for it until the take or the voice changes). One at a time: the
     * engine holds one model, and two asked at once (a download ending as a line came in) failed with "every loaded
     * model is busy" (measured 2026-12-16). A request queued behind one that already made its voice does nothing.
     */
    async _convert() {
        const run = (this._converting || Promise.resolve()).catch(() => {}).then(() => this._convertNow());
        this._converting = run;
        try { return await run; } finally { if (this._converting === run) this._converting = null; }
    }
    async _convertNow() {
        if (!this.take || !this._revoiceWanted()) return false;
        let key = this._revoiceKey();
        if (this._converted && this._converted.key === key) return true;
        const started = performance.now(), accent = this.revoice.changer === 'itts';
        try {
            const sample = await this._revoiceSample();
            const fs = require('fs'), line = this._dir('revoice', 'line.wav');
            fs.writeFileSync(line, voWav(this.take.samples, this.take.rate));
            let result;
            if (accent) {
                // What the line says, heard once per take (the user corrects it in Words), then said again.
                if (!this._words || this._words.serial !== this._takeSerial) {
                    this._status(this._t('Listening to the words…'), true);
                    const heard = await RRAudioEngine.run('asr', { audio: line, options: { audio_chunk_mode: 'none' } }), text = String(heard.text || '').trim();
                    this._words = { serial: this._takeSerial, text, language: voGuessLanguage(text) };
                    this._showRevoice();
                    key = this._revoiceKey();
                }
                if (!this._words.text) throw new Error(this._t('no words were heard in the line'));
                const language = this.revoice.language || this._words.language;
                if (!VO_ITTS_LANGUAGES[language]) throw new Error(this._t('IndexTTS speaks English, Chinese, Japanese, Spanish and Arabic; this line sounds like another language'));
                this._status(this._t('Speaking it in the new voice…'), true);
                result = await RRAudioEngine.run('itts', { text: this._words.text, voice_ref: sample, audio: line, seed: this._ittsTake || 1, options: { language, emotion_alpha: String(this.revoice.delivery) } });
            } else {
                this._status(this._t('Changing the voice…'), true);
                result = await RRAudioEngine.run('mio', { audio: line, voice_ref: sample });
            }
            const wav = voReadWav(new Uint8Array(result.wav.buffer, result.wav.byteOffset, result.wav.byteLength));
            this._converted = { key, serial: this._takeSerial, samples: RRVoiceDSP.sanitize(wav.samples), rate: wav.rate };
            this._status(this._t('Changed into the chosen voice in {t} s on the {where}.', { t: ((performance.now() - started) / 1000).toFixed(1), where: this._t(result.backend === 'cpu' ? 'processor' : 'graphics card') }));
            return true;
        } catch (error) {
            console.error('[VoiceoverStudio] voice changer', error);
            this._converted = null;
            this._status(this._t('The voice could not be changed: {error}', { error: error.message }));
            return false;
        }
    }
    async _getRevoiceModel() {
        if (this._gettingRevoice) return;
        const box = this.root.querySelector('.rr-vo-revoice-model'), bar = box.querySelector('.rr-vo-revoice-bar'), button = box.querySelector('.rr-vo-revoice-get'), text = box.querySelector('.rr-vo-revoice-model-text');
        this._gettingRevoice = { pct: 0 }; button.disabled = true; bar.hidden = false; this._refreshChanger();
        try {
            const packs = this._changerMissing(this.revoice.changer), total = packs.reduce((n, pack) => n + RRForgeModels.status(pack).missingBytes, 0);
            let before = 0;
            for (const pack of packs) {
                const size = RRForgeModels.status(pack).missingBytes;
                await RRForgeModels.download(pack, { onProgress: p => {
                    const done = before + p.done;
                    bar.querySelector('span').style.width = (100 * done / Math.max(1, total)).toFixed(1) + '%';
                    text.textContent = this._t('Downloading the voice changer: {a} of {b} MB', { a: Math.round(done / 1048576), b: Math.round(total / 1048576) });
                    const pct = Math.floor(100 * done / Math.max(1, total)); if (pct !== this._gettingRevoice.pct) { this._gettingRevoice.pct = pct; this._refreshChanger(); }
                } });
                before += size;
            }
            this._gettingRevoice = false; bar.hidden = true; button.disabled = false;
            this._showRevoice();
            this._status(this._t('The voice changer is ready.'));
            this._revoiceChanged();
        } catch (error) {
            this._gettingRevoice = false; button.disabled = false; bar.hidden = true; this._refreshChanger();
            text.textContent = this._t('The voice changer could not be downloaded: {error}', { error: error.message });
        }
    }

    async _record() {
        if (!navigator.mediaDevices?.getUserMedia) { this._status(this._t('This computer offers no microphone.')); return; }
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: this._micId ? { exact: this._micId } : undefined, echoCancellation: false, autoGainControl: false, noiseSuppression: true } });
        } catch (error) { this._status(this._t('The microphone could not be opened: {error}', { error: error.message })); return; }
        this._stop();
        const chunks = [], recorder = new MediaRecorder(stream), started = performance.now();
        this._audio = this._audio || new AudioContext();
        const analyser = this._audio.createAnalyser(), input = this._audio.createMediaStreamSource(stream); analyser.fftSize = 1024; input.connect(analyser);
        const levels = new Float32Array(analyser.fftSize), meter = this.root.querySelector('.rr-vo-meter span'), time = this.root.querySelector('.rr-vo-record-time');
        const button = this.root.querySelector('.rr-vo-record');
        const tick = () => {
            if (!this._recording) return;
            analyser.getFloatTimeDomainData(levels); let peak = 0; for (const v of levels) peak = Math.max(peak, Math.abs(v));
            if (meter) meter.style.width = Math.min(100, peak * 140) + '%';
            if (time) time.textContent = ((performance.now() - started) / 1000).toFixed(1) + ' s';
            this._recording.raf = requestAnimationFrame(tick);
        };
        recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
        recorder.onstop = async () => {
            stream.getTracks().forEach(track => track.stop()); input.disconnect();
            if (meter) meter.style.width = '0';
            if (this._recording?.discard || !chunks.length) { this._recording = null; return; }
            this._recording = null;
            try {
                const decoded = await this._audio.decodeAudioData(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
                await this._setTake(Float32Array.from(decoded.getChannelData(0)), decoded.sampleRate);
                this._status(this._t('Recorded.'));
            } catch (error) { this._status(this._t('The recording could not be read: {error}', { error: error.message })); }
        };
        this._recording = { recorder, discard: false, raf: 0 };
        if (button) { button.textContent = this._t('Stop'); button.classList.add('is-recording'); }
        recorder.start();
        tick();
    }
    _stopRecording(discard = false) {
        const r = this._recording; if (!r) return;
        r.discard = discard; cancelAnimationFrame(r.raf);
        try { r.recorder.state !== 'inactive' && r.recorder.stop(); } catch (e) {}
        const button = this.root && this.root.querySelector('.rr-vo-record');
        if (button) { button.textContent = this._t('Record'); button.classList.remove('is-recording'); }
    }
    _importFile() {
        const picker = document.createElement('input');
        picker.type = 'file'; picker.accept = 'audio/*,.ogg,.wav,.mp3,.m4a,.flac'; picker.style.display = 'none';
        picker.addEventListener('change', async () => {
            const file = picker.files && picker.files[0]; picker.remove(); if (!file) return;
            try {
                this._audio = this._audio || new AudioContext();
                const decoded = await this._audio.decodeAudioData(await file.arrayBuffer());
                if (!this.name) { this.name = sfxSafeFileName(file.name.replace(/\.[^.]+$/, '')) || ''; const n = this.root.querySelector('.rr-vo-name'); if (n) n.value = this.name; }
                await this._setTake(Float32Array.from(decoded.getChannelData(0)), decoded.sampleRate);
                this._status(this._t('Opened {name}.', { name: file.name }));
            } catch (error) { this._status(this._t('{name} could not be read: {error}', { name: file.name, error: error.message })); }
        });
        picker.addEventListener('cancel', () => picker.remove());
        document.body.appendChild(picker); picker.click();
    }

    // ── Saving ────────────────────────────────────────────────────────────────
    /** The voice as a file: into the project's audio folder, or (`anywhere`) wherever the save dialog points. */
    async _save(anywhere) {
        const projectPath = this._requireProjectPath(); if (!projectPath) return;
        const buffer = this.result || await this._renderVoice();
        if (!buffer) { this._status(this._t('Speak, record or open a line first.')); return; }
        const name = sfxSafeFileName(this.name) || sfxSafeFileName(this.script.trim().split(/\s+/).slice(0, 4).join('_')) || 'Voice';
        const exporter = window.RRAudioExport;
        let format = (exporter ? exporter.FORMATS : []).find(f => f.id === this.format) || { id: 'wav', extension: '.wav' }, data;
        try {
            let lame = null;
            if (format.id === 'mp3') lame = exporter.loadLame(typeof require === 'function' ? require : null);
            try { data = exporter ? await exporter.encode(buffer, format.id, this.quality, lame) : voWav(buffer.getChannelData(0), buffer.sampleRate); }
            catch (e) { if (format.id !== 'ogg') throw e; format = exporter.FORMATS.find(f => f.id === 'wav'); data = await exporter.encode(buffer, 'wav', this.quality, null); }
        } catch (error) { RRDialog.alert(`${this._t('Failed to encode:')} ${error.message}`, { title: this._dialogTitle(), kind: 'error' }); return; }
        const fs = require('fs'), path = require('path'), file = name + format.extension, dir = path.join(projectPath, 'audio', this.folder);
        const write = target => {
            try {
                fs.mkdirSync(path.dirname(target), { recursive: true });
                sfxWriteFileAtomicSync(fs, target, Buffer.from(data));
                const inProject = path.relative(projectPath, target);
                this._status(`${this._t('Saved:')} ${inProject.startsWith('..') ? target : inProject.split(path.sep).join('/')}`);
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

    // ── Voices kept in the Forge ──────────────────────────────────────────────
    static cleanRecipe(raw) { return voCleanRecipe(raw); }
    /**
     * The language a line is read in, as a Kokoro letter ({language}), or why it cannot be ({phrase, values}, English
     * for _t). A voice is only how it sounds: any speaker reads any language, with its own accent. `chosen` is the
     * Language list's pick; '' (Automatic) goes by the line's script: kana is Japanese, hanzi Mandarin (Japanese for a
     * Japanese speaker), Devanagari Hindi, and Latin letters the speaker's own language (English for a speaker whose
     * language is not written in them).
     */
    static resolveLanguage(text, voice, chosen = '') {
        const own = String(voice || '').charAt(0);
        const found = VO_SCRIPTS.filter(script => script.re.test(text));
        if (found.some(script => !script.readers)) return { phrase: 'Text to speech reads English, Spanish, French, Italian, Brazilian Portuguese, Hindi, Japanese and Mandarin Chinese. Record this line instead, or type it in one of those.' };
        if (chosen) {
            const unread = found.find(script => !script.readers.includes(chosen));
            return unread ? { phrase: 'This line is in {other}. Pick {other} as its language, or Automatic.', values: { other: unread.language } } : { language: chosen };
        }
        if (found.some(script => script.readers === 'j')) return { language: 'j' };
        if (found.some(script => script.readers === 'jz')) return { language: own === 'j' ? 'j' : 'z' };
        if (found.some(script => script.readers === 'h')) return { language: 'h' };
        return { language: 'abefip'.includes(own) && own ? own : 'a' };
    }    designRecipe() { return voCleanRecipe({ settings: this.settings, script: this.script, speaker: this.speaker, speakerSpeed: this.speakerSpeed, language: this.language, engine: this._engine(), omni: this.omni }); }

    /** The voice's picture: its place on the Voice Map, with the last voice's waveform under it. */
    _designPicture() {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = VO_PICTURE_SIZE;
        const g = canvas.getContext('2d');
        g.fillStyle = '#15171c'; g.fillRect(0, 0, VO_PICTURE_SIZE, VO_PICTURE_SIZE);
        if (this.result) { const pic = document.createElement('canvas'); pic.width = pic.height = VO_PICTURE_SIZE; sfxDrawPicture(pic.getContext('2d'), this.result.getChannelData(0)); g.globalAlpha = 0.55; g.drawImage(pic, 0, 0); g.globalAlpha = 1; }
        const x = 20 + (this.settings.pitch - VO_MAP.pitch[0]) / 48 * (VO_PICTURE_SIZE - 40), y = 20 + (this.settings.size - VO_MAP.size[0]) / 24 * (VO_PICTURE_SIZE - 40);
        g.strokeStyle = 'rgba(255,255,255,0.25)'; g.strokeRect(20, 20, VO_PICTURE_SIZE - 40, VO_PICTURE_SIZE - 40);
        g.fillStyle = '#d4af37'; g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2); g.fill();
        return Buffer.from(canvas.toDataURL('image/png').split(',')[1], 'base64');
    }

    async saveDesign() {
        if (!this._requireProjectPath()) return false;
        const t = (s, v) => this._t(s, v);
        let name = RRForgeDesigns.folderName(this.name);
        if (!name) {
            name = RRForgeDesigns.folderName(await RRDialog.prompt(this._t('Name this voice:'), { title: this._t('Save Voice'), value: this._t('MyVoice') }));
            if (!name) return false;
            this.name = name; const input = this.root && this.root.querySelector('.rr-vo-name'); if (input) input.value = name;
        }
        const group = this.designGroup || '';
        try {
            let picture = null; try { picture = this._designPicture(); } catch (e) { console.warn('[VoiceoverStudio] picture', e); }
            const kept = await RRForgeDesigns.save(this._designsDir(), group, name, { builder: 'voice', version: VO_DESIGN_VERSION, recipe: this.designRecipe() }, picture, this._openedDesign, t);
            if (!kept) return false;
            this._openedDesign = { group, name };
            RRForgeDesigns.renderGroups(this.root.querySelector('.rr-vo-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
            this._status(this._t('Voice {name} saved.', { name }));
            return true;
        } catch (error) { console.error('[VoiceoverStudio] save voice', error); this._status(this._t('{name} could not be saved.', { name })); return false; }
    }

    /** Open the voice `name` of `group` ('' for none). Public: the Workshop calls it. Answers whether it opened. */
    openDesign(group, name) {
        group = typeof group === 'string' ? group : '';
        const plain = v => typeof v === 'string' && v === RRForgeDesigns.folderName(v) && v !== '.' && v !== '..';
        try {
            const dir = this._designsDir();
            if (!dir || (group && !plain(group)) || !plain(name) || !name) throw new Error('no such voice');
            const data = RRForgeDesigns.read(dir, group, name);
            if (!data || typeof data !== 'object' || data.builder !== 'voice') throw new Error('not a voice');
            const recipe = voCleanRecipe(data.recipe);
            Object.assign(this, { script: recipe.script, speaker: recipe.speaker, speakerSpeed: recipe.speakerSpeed, language: recipe.language, name, designGroup: group, _openedDesign: { group, name } });
            if (recipe.engine) { this.engine = recipe.engine; this.omni = recipe.omni; }
            this.settings = recipe.settings; this.presetId = '';
            if (this.root && this.root.querySelector('.rr-vo')) { this._render(); this._changed(true); } else this._saveConfig();
            this._status(this._t('Opened {name}.', { name }));
            return true;
        } catch (error) { console.error('[VoiceoverStudio] open voice', error); this._status(this._t('{name} could not be opened.', { name: String(name || '') })); return false; }
    }

    _showGallery() {
        const box = this.root && this.root.querySelector('.rr-c3d-gallery');
        if (!box || !this._requireProjectPath()) return;
        const t = (s, v) => this._t(s, v);
        box.innerHTML = `<div class="rr-c3d-gallery-head"><span>${this._t('Open a saved voice')}</span><button class="rr-c3d-remove" data-close title="${this._t('Close')}">✕</button></div>
            <div class="rr-c3d-gallery-scroll">${RRForgeDesigns.gallery(this._designsDir(), null, { noDesigns: this._t('No voices yet. Save Voice keeps a voice here to use again.') }, t)}</div>`;
        box.hidden = false;
        if (this._closeGallery) this._closeGallery();
        const close = () => { box.hidden = true; document.removeEventListener('keydown', onKey, true); if (this._closeGallery === close) this._closeGallery = null; };
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        document.addEventListener('keydown', onKey, true);
        this._closeGallery = close;
        box.onclick = e => {
            if (e.target.closest('[data-close]')) { close(); return; }
            const remove = e.target.closest('[data-delete]');
            if (remove) { RRForgeDesigns.remove(this._designsDir(), remove.dataset.group || '', remove.dataset.delete, t).then(done => { if (done) this._showGallery(); }); return; }
            const card = e.target.closest('.rr-c3d-saved');
            if (!card || card.dataset.kind !== 'design') return;
            close();
            this.openDesign(card.dataset.group || '', card.dataset.name);
        };
    }

    _showSaveStatus(msg, keep) {
        const footer = this.root && this.root.querySelector('.rr-sfx-save-status'); if (!footer) return;
        footer.textContent = msg; footer.style.opacity = '1';
        clearTimeout(this._saveStatusTimer);
        if (!keep) this._saveStatusTimer = setTimeout(() => { footer.style.opacity = '0'; }, 5000);
    }
}

window.VoiceoverStudio = VoiceoverStudio;
