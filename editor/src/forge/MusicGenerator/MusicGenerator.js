/**
 * Forge › Music Generator: game music from a description, made on this computer by an open music model run in the
 * Forge's audio engine (src/forge/AudioEngine.js). The user picks the model: each is a pack of gigabytes, downloaded
 * here when chosen and never put in a package (owner, 2026-12-12). Each generation is a take; takes are compared, played
 * from any point, made to loop, and saved into the project's audio (BGM by default) or anywhere.
 *
 * Project storage, in forge/music_generator/: config.json (the settings), styles.json (the user's own styles) and
 * takes/ (each take as FLAC organized in real subfolders with readable #N names, takes.json listing folders and takes),
 * designs/ (pieces kept with Save Music, RRForgeDesigns: the settings, its take named by `audio`; the Steam Workshop's
 * "Music" kind) and audio/ (the FLAC of each kept piece, so a piece opens with its music and is shared with it).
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
/** Categories for built-in styles in the sidebar (display order). */
const MG_STYLE_CATEGORIES = [
    'Combat & Action',
    'Towns & Exploration',
    'Dungeons & Atmosphere',
    'Sci-Fi & Retro',
    'Story & Fanfares'
];
/** Starting points: a description, a tempo and a length. `name` and `category` are shown (translated); the description stays English (the models read English). */
const MG_STYLES = [
    // Combat & Action
    { id: 'battle', category: 'Combat & Action', name: 'Battle', prompt: 'epic orchestral battle, heroic brass fanfare, fast spiccato strings, driving taiko drums, cinematic percussion, urgent, energetic, rich orchestral mix', bpm: 140, seconds: 60 },
    { id: 'boss', category: 'Combat & Action', name: 'Boss Battle', prompt: 'intense orchestral boss battle, epic dark choir, thundering war drums, aggressive low brass, frantic ostinato strings, heavy timpani, dramatic, towering, cinematic production', bpm: 150, seconds: 60 },
    { id: 'scifi-battle', category: 'Combat & Action', name: 'Sci-Fi Battle', prompt: 'dark synthwave, heavy metal, aggressive distorted electric guitars, driving analog synth bass, fast arpeggiated synths, punchy double-kick drums, futuristic, intense, crisp modern mix', bpm: 150, seconds: 60 },
    { id: 'chase', category: 'Combat & Action', name: 'Chase', prompt: 'frantic cinematic chase, relentless driving percussion, sharp staccato strings, pulsing bass ostinato, urgent brass hits, breathless, high-adrenaline, tight punchy mix', bpm: 165, seconds: 45 },
    { id: 'stealth', category: 'Combat & Action', name: 'Stealth', prompt: 'tense stealth infiltration, muted pulsing synth bass, hushed rimshot percussion, sneaking pizzicato cellos, subtle dark pads, covert, suspenseful, tight dry mix', bpm: 108, seconds: 60 },
    // Towns & Exploration
    { id: 'overworld', category: 'Towns & Exploration', name: 'Overworld', prompt: 'adventurous orchestral overworld, soaring sweeping strings, noble french horns, bright woodwinds, rhythmic light percussion, uplifting, majestic, lush cinematic mix', bpm: 110, seconds: 60 },
    { id: 'town', category: 'Towns & Exploration', name: 'Town', prompt: 'cheerful medieval folk, nimble acoustic lute, bright wooden recorder, warm acoustic guitar, light tambourine percussion, lively, welcoming, crisp acoustic mix', bpm: 100, seconds: 60 },
    { id: 'village', category: 'Towns & Exploration', name: 'Peaceful Village', prompt: 'peaceful pastoral folk, fingerpicked acoustic guitar, warm solo flute, delicate Celtic harp, soft legato strings, gentle, serene, intimate acoustic mix', bpm: 85, seconds: 60 },
    { id: 'tavern', category: 'Towns & Exploration', name: 'Tavern', prompt: 'lively medieval tavern folk, spirited fiddle, bouncy accordion, strummed lute, rhythmic bodhran drum, warm handclaps, jovial, rustic, cozy acoustic mix', bpm: 118, seconds: 60 },
    { id: 'forest', category: 'Towns & Exploration', name: 'Forest', prompt: 'mystical fantasy forest, airy orchestral woodwinds, shimmering harp arpeggios, soft celesta, subtle wind chimes, warm ambient pads, enchanting, tranquil, lush reverb', bpm: 80, seconds: 60 },
    { id: 'desert', category: 'Towns & Exploration', name: 'Desert', prompt: 'middle eastern desert adventure, expressive acoustic oud, rhythmic darbuka hand drums, haunting ney flute, sweeping exotic strings, sun-drenched, mysterious, warm spacious mix', bpm: 96, seconds: 60 },
    { id: 'snow', category: 'Towns & Exploration', name: 'Snow & Tundra', prompt: 'winter orchestral ambient, sparkling celesta, delicate glockenspiel, shimmering harp, sustained airy strings, frosty glass pads, serene, wintry, crystalline reverb', bpm: 78, seconds: 60 },
    { id: 'ocean', category: 'Towns & Exploration', name: 'Ocean Voyage', prompt: 'seafaring folk adventure, lively accordion, soaring violin melody, rhythmic acoustic guitar, rolling low tom drums, brass swells, windswept, bold, rich acoustic mix', bpm: 112, seconds: 60 },
    { id: 'castle', category: 'Towns & Exploration', name: 'Castle', prompt: 'baroque orchestral royal court, ornate harpsichord, stately string ensemble, noble brass fanfare, subtle timpani, regal, dignified, grand hall acoustics', bpm: 95, seconds: 60 },
    { id: 'eastern', category: 'Towns & Exploration', name: 'Eastern Temple', prompt: 'traditional Japanese instrumental, expressive shakuhachi bamboo flute, crisp shamisen, delicate plucked koto, resonant taiko drums, poised, serene, natural acoustic reverb', bpm: 104, seconds: 60 },
    { id: 'sacred', category: 'Towns & Exploration', name: 'Sacred Shrine', prompt: 'reverent cathedral orchestral, resonant pipe organ, ethereal angelic choir, warm sustained strings, soft tubular bells, sacred, peaceful, spacious hall reverb', bpm: 72, seconds: 60 },
    // Dungeons & Atmosphere
    { id: 'dungeon', category: 'Dungeons & Atmosphere', name: 'Dungeon', prompt: 'dark orchestral dungeon exploration, brooding low cellos, ominous brass swells, sparse metallic percussion, eerie tremolo strings, deep sub drone, tense, suspenseful, spacious dark reverb', bpm: 75, seconds: 60 },
    { id: 'cave', category: 'Dungeons & Atmosphere', name: 'Cave', prompt: 'subterranean ambient, deep resonant synth pads, echoing crystal chimes, distant cavern bells, subtle water drop textures, low rumbling drone, mysterious, atmospheric, wide cavernous reverb', bpm: 70, seconds: 60 },
    { id: 'ruins', category: 'Dungeons & Atmosphere', name: 'Ancient Ruins', prompt: 'mysterious ancient ruins ambient, hollow wooden flute, resonant stone percussion, plucked harp harmonics, brooding low pads, forgotten, enigmatic, expansive stone reverb', bpm: 76, seconds: 60 },
    { id: 'volcano', category: 'Dungeons & Atmosphere', name: 'Volcano', prompt: 'fiery volcanic orchestral industrial, pounding anvil percussion, rumbling low brass, searing distorted bass, smoldering dark string swells, fierce, oppressive, massive cinematic mix', bpm: 128, seconds: 60 },
    { id: 'mystery', category: 'Dungeons & Atmosphere', name: 'Mystery', prompt: 'noir mystery investigation, sneaking pizzicato strings, muted felt piano, smoky low clarinet, subtle brushed snare, upright bass, intriguing, stealthy, intimate mix', bpm: 90, seconds: 60 },
    { id: 'horror', category: 'Dungeons & Atmosphere', name: 'Horror', prompt: 'psychological horror dark ambient, dissonant bowed strings, unsettling detuned music box, deep sub-bass rumble, eerie metallic scrapes, chilling, creeping dread, cavernous reverb', bpm: 60, seconds: 60 },
    // Sci-Fi & Retro
    { id: 'space', category: 'Sci-Fi & Retro', name: 'Space Station', prompt: 'sci-fi ambient electronic, lush analog synth pads, slow crystalline arpeggios, gentle sub-bass pulse, shimmering glassy textures, calm, weightless, clean wide stereo mix', bpm: 90, seconds: 60 },
    { id: 'cyber', category: 'Sci-Fi & Retro', name: 'Cyberpunk City', prompt: 'cyberpunk darksynth, pulsing analog bassline, punchy gated reverb drums, shimmering neon synth leads, rain-soaked atmospheric pads, gritty, nocturnal, crisp electronic mix', bpm: 105, seconds: 60 },
    { id: 'steampunk', category: 'Sci-Fi & Retro', name: 'Steampunk', prompt: 'steampunk orchestral adventure, driving cello ostinato, brass horns, ticking clockwork percussion, lively accordion, buoyant violin, inventive, spirited, crisp dynamic mix', bpm: 122, seconds: 60 },
    { id: 'chiptune', category: 'Sci-Fi & Retro', name: 'Chiptune (8-Bit)', prompt: 'classic 8-bit chiptune, bright square wave lead melody, punchy triangle bassline, rapid chip arpeggios, crisp noise channel drums, upbeat, nostalgic, clean retro sound', bpm: 138, seconds: 60 },
    { id: 'retro-16bit', category: 'Sci-Fi & Retro', name: 'Retro RPG (16-Bit)', prompt: '16-bit SNES JRPG soundtrack, warm synth strings, bright brass lead, funky slap synth bass, crisp retro drum kit, heroic, catchy, nostalgic console mix', bpm: 126, seconds: 60 },
    { id: 'lofi', category: 'Sci-Fi & Retro', name: 'Lo-Fi Chill', prompt: 'mellow lo-fi hip-hop instrumental, warm Rhodes electric piano, jazzy seventh chords, soft boom-bap drums, gentle muted bass, subtle vinyl warmth, relaxed, cozy', bpm: 82, seconds: 60 },
    // Story & Fanfares
    { id: 'sad', category: 'Story & Fanfares', name: 'Sad Scene', prompt: 'emotional cinematic ballad, expressive solo grand piano, weeping solo cello, warm swelling legato strings, slow, tender, bittersweet, intimate concert hall reverb', bpm: 65, seconds: 60 },
    { id: 'campfire', category: 'Story & Fanfares', name: 'Campfire Rest', prompt: 'intimate acoustic folk ballad, warm fingerstyle acoustic guitar, gentle solo violin, soft felt piano chords, mellow upright bass, comforting, nostalgic, close warm recording', bpm: 76, seconds: 60 },
    { id: 'shop', category: 'Story & Fanfares', name: 'Shop', prompt: 'playful upbeat jazz-folk, bouncy wooden marimba, snappy pizzicato strings, cheerful clarinet, walking upright bass, brushed drums, quirky, cozy, clean bright mix', bpm: 115, seconds: 45 },
    { id: 'carnival', category: 'Story & Fanfares', name: 'Carnival', prompt: 'whimsical festival waltz-polka, jaunty accordion, bright xylophone, bouncy tuba bass, upbeat snare and bells, cheerful, playful, vibrant acoustic mix', bpm: 132, seconds: 45 },
    { id: 'title', category: 'Story & Fanfares', name: 'Title Theme', prompt: 'grand symphonic overture, sweeping full orchestra, soaring lyrical horn melody, lush strings, majestic choir harmonies, dramatic swells, awe-inspiring, cinematic master', bpm: 100, seconds: 90 },
    { id: 'ending', category: 'Story & Fanfares', name: 'Ending', prompt: 'emotional orchestral finale, warm grand piano, swelling lush strings, gentle acoustic guitar, soft french horns, nostalgic, bittersweet, hopeful, rich cinematic mix', bpm: 80, seconds: 90 },
    { id: 'victory', category: 'Story & Fanfares', name: 'Victory Fanfare', prompt: 'triumphant orchestral victory fanfare, bright trumpets, soaring horns, crisp snare roll, booming timpani, joyful cymbal crash, celebratory, heroic, bright brassy mix', bpm: 120, seconds: 12 },
    { id: 'gameover', category: 'Story & Fanfares', name: 'Game Over', prompt: 'solemn orchestral game over stinger, melancholic descending grand piano, somber low strings, muted French horn cadence, reflective, brief, gentle hall reverb', bpm: 68, seconds: 15 }
];
const MG_FOLDERS = [{ id: 'bgm', label: 'BGM' }, { id: 'bgs', label: 'BGS' }, { id: 'me', label: 'ME' }, { id: 'se', label: 'SE' }];
/** Maximum decoded AudioBuffers kept in memory at once; takes on disk are unlimited until deleted. */
const MG_BUFFER_CACHE_MAX = 12;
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
/** Read duration in seconds from a FLAC STREAMINFO or WAV header without decoding PCM. */
function mgAudioHeaderDuration(bytes) {
    if (!bytes || bytes.length < 26) return 0;
    // FLAC: "fLaC" magic + STREAMINFO block (type 0), 20-bit sampleRate + 36-bit totalSamples at bytes 18..25.
    if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43 && (bytes[4] & 0x7f) === 0) {
        const rate = (bytes[18] << 12) | (bytes[19] << 4) | (bytes[20] >> 4);
        const samples = (bytes[21] & 0x0f) * 4294967296 + (((bytes[22] << 24) >>> 0) | (bytes[23] << 16) | (bytes[24] << 8) | bytes[25]);
        return rate > 0 && samples > 0 ? samples / rate : 0;
    }
    // WAV: "RIFF"..."WAVE", byteRate at 28..31, scan chunks for "data" size.
    if (bytes.length >= 44 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const byteRate = view.getUint32(28, true);
        if (byteRate > 0) {
            let off = 12;
            while (off + 8 <= bytes.length) {
                const sz = view.getUint32(off + 4, true);
                if (bytes[off] === 0x64 && bytes[off + 1] === 0x61 && bytes[off + 2] === 0x74 && bytes[off + 3] === 0x61) return sz / byteRate;
                off += 8 + sz + (sz & 1);
            }
        }
    }
    return 0;
}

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
        this.takes = [];           // [{ id, num, file, name, folder, buffer: AudioBuffer|null, model, prompt, seed, seconds, ms, backend, createdAt }], newest first
        this.takeFolders = [];     // user-created folders/subfolders inside takes/ (sorted unique strings, e.g. 'Act 1/Bosses')
        this.takeFolder = '__all__'; // '__all__' | '' (Unsorted) | folder name
        this._takeSearch = '';
        this._bufferClock = 0;
        this.picked = -1;
        this.head = 0;
        this.name = '';
        this.folder = 'bgm';
        this.format = 'ogg';
        this.designGroup = '';     // where Save Music keeps a piece
        this._openedDesign = null; // { group, name } of the piece opened, saved over without asking
        this.quality = 8; // music: Opus 128 kbps, MP3 192 kbps (6, 80 kbps Opus, was thin for busy tracks)
        this.mix = this._cleanMix({});
        this.mixOpen = false;
    }
    _cleanMix(raw) {
        return window.RRMusicDSP ? RRMusicDSP.clean(raw) : { volume: 0, normalize: false, speed: 1, bass: 0, mid: 0, treble: 0, lowpass: 0, highpass: 0, reverb: 0, reverbSize: 45, width: 100, fadeIn: 0, fadeOut: 0 };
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
            if (typeof cfg.takeFolder === 'string') this.takeFolder = cfg.takeFolder === '__all__' ? '__all__' : this._cleanTakeFolder(cfg.takeFolder);
            if (['ogg', 'wav', 'flac', 'mp3'].includes(cfg.format)) this.format = cfg.format;
            if (Number.isInteger(cfg.quality) && cfg.quality >= 1 && cfg.quality <= 10) this.quality = cfg.quality;
            if (cfg.mix && typeof cfg.mix === 'object') this.mix = this._cleanMix(cfg.mix);
            if (typeof cfg.mixOpen === 'boolean') this.mixOpen = cfg.mixOpen;
        } catch (e) { /* first run */ }
    }
    _saveConfig() {
        const fs = require('fs'), file = this._dir('config.json'); if (!file) return;
        try {
            fs.mkdirSync(this._dir(), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({ model: this.model, styleId: this.styleId, prompt: this.prompt, lyrics: this.lyrics, instrumental: this.instrumental, seconds: this.seconds,
                bpm: this.bpm === '' ? null : this.bpm, keyscale: this.keyscale, seed: this.seed === '' ? null : this.seed, loopMode: this.loopMode, repeat: this.repeat,
                tune: this.tune, vocals: this.vocals, name: this.name, folder: this.folder, takeFolder: this.takeFolder, format: this.format, quality: this.quality,
                mix: this.mix, mixOpen: this.mixOpen }, null, 2));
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

    // ── Saved takes & folders (real subfolders inside forge/music_generator/takes/) ─
    _takesDir(...parts) { return this._dir('takes', ...parts); }
    _nwShell() {
        if (typeof nw !== 'undefined' && nw && nw.Shell) return nw.Shell;
        if (typeof window !== 'undefined' && window.nw && window.nw.Shell) return window.nw.Shell;
        const win = this.root && this.root.ownerDocument && this.root.ownerDocument.defaultView;
        return (win && win.nw && win.nw.Shell) || null;
    }
    /** Normalize a user folder/subfolder name (e.g. 'Act 1/Bosses'), '' for Unsorted. */
    _cleanTakeFolder(raw) {
        return String(raw || '').replace(/\\/g, '/').split('/').map(s => s.trim().replace(/[<>:"|?*\x00-\x1f]/g, '')).filter(s => s && s !== '.' && s !== '..').join('/').slice(0, 80);
    }
    /** Validate a take's stored relative audio path inside takes/ (supports real subfolders). */
    _cleanTakeFile(raw, extRe = /\.(flac|wav)$/i) {
        const parts = String(raw || '').replace(/\\/g, '/').split('/').filter(Boolean);
        if (!parts.length) return '';
        const base = parts.pop().trim();
        if (!base || base === '.' || base === '..' || !extRe.test(base) || /[\x00-\x1f\\/:*?"<>|]/.test(base)) return '';
        const dir = this._cleanTakeFolder(parts.join('/'));
        return dir ? `${dir}/${base}` : base;
    }
    /** Validate a take's stored relative album-art path inside takes/. */
    _cleanTakeCoverFile(raw) { return this._cleanTakeFile(raw, /\.jpe?g$/i); }
    _takeTitle(take) {
        if (!take) return '';
        return take.name || take.prompt || this._t('Take {n}', { n: take.num || 1 });
    }
    /** Build a readable, OS-safe filename stem (max 48 chars, word-boundary truncated) from take #num and name/prompt. */
    _takeFileStem(take) {
        const num = take && take.num ? take.num : 1;
        const fallback = `Take ${num}`;
        const desc = String((take && (take.name || take.prompt)) || '').trim();
        if (!desc) return fallback;
        let stem = `#${num} ` + desc
            .replace(/[\x00-\x1f\\/:*?"<>|]+/g, ' ')
            .replace(/[.,!?;:()[\]{}…]+/g, ' ')
            .replace(/\s+/g, ' ')
            .replace(/^[.\s-]+|[.\s-]+$/g, '');
        if (stem.length > 48) {
            stem = stem.slice(0, 48);
            const cut = stem.lastIndexOf(' ');
            if (cut >= 24) stem = stem.slice(0, cut);
            stem = stem.replace(/[.\s-]+$/g, '');
        }
        if (stem === `#${num}` || !stem) stem = fallback;
        return stem;
    }
    /** Choose a unique relative audio path in `folder` for `stem`, avoiding collisions with other takes and files on disk. */
    _uniqueTakeRelFile(folder, stem, ext = '.flac', ignoreId = '') {
        const fs = require('fs'), path = require('path');
        const cleanFolder = this._cleanTakeFolder(folder);
        const dir = this._takesDir();
        const used = new Set(this.takes.filter(t => t.id !== ignoreId).map(t => this._cleanTakeFile(t.file).toLowerCase()).filter(Boolean));
        const current = ignoreId ? this.takes.find(t => t.id === ignoreId) : null;
        const currentRelLower = current ? this._cleanTakeFile(current.file).toLowerCase() : '';
        for (let n = 1; n < 10000; n++) {
            const base = n === 1 ? `${stem}${ext}` : `${stem} (${n})${ext}`;
            const rel = cleanFolder ? `${cleanFolder}/${base}` : base;
            const relLower = rel.toLowerCase();
            if (used.has(relLower)) continue;
            if (dir && relLower !== currentRelLower && fs.existsSync(path.join(dir, ...rel.split('/')))) continue;
            return rel;
        }
        const fallback = `${stem} ${Date.now().toString(36)}${ext}`;
        return cleanFolder ? `${cleanFolder}/${fallback}` : fallback;
    }
    /** Absolute path for a take entry (or relative file) inside forge/music_generator/takes/. */
    _takeFilePath(takeOrFile) {
        const rel = this._cleanTakeFile(typeof takeOrFile === 'string' ? takeOrFile : takeOrFile && takeOrFile.file);
        if (!rel) return '';
        return this._takesDir(...rel.split('/'));
    }
    /** Absolute path for a take's album art inside forge/music_generator/takes/. */
    _takeCoverPath(take) {
        const rel = this._cleanTakeCoverFile(take && take.cover && take.cover.file);
        if (!rel) return '';
        return this._takesDir(...rel.split('/'));
    }
    /** Ensure a takes folder (or root takes dir) exists on disk and return its absolute path. */
    _ensureTakeFolderDir(folder = '') {
        const clean = this._cleanTakeFolder(folder);
        const target = clean ? this._takesDir(...clean.split('/')) : this._takesDir();
        if (!target) return '';
        try { require('fs').mkdirSync(target, { recursive: true }); } catch (e) { console.error('MusicGenerator: create takes folder', e); }
        return target;
    }
    /** Rename and/or move a take's audio file (and companion album art) on disk to match its title and target folder. */
    _syncTakeFile(take, targetFolder = take.folder) {
        const fs = require('fs'), path = require('path');
        const cleanFolder = this._cleanTakeFolder(targetFolder);
        const dir = this._takesDir();
        const oldRel = this._cleanTakeFile(take.file);
        const ext = oldRel && /\.wav$/i.test(oldRel) ? '.wav' : '.flac';
        const oldPath = oldRel && dir ? path.join(dir, ...oldRel.split('/')) : '';
        const nextRel = this._uniqueTakeRelFile(cleanFolder, this._takeFileStem(take), ext, take.id);
        const moveFile = (from, to) => {
            if (!from || from === to || !fs.existsSync(from)) return false;
            fs.mkdirSync(path.dirname(to), { recursive: true });
            try { fs.renameSync(from, to); }
            catch (_) { fs.copyFileSync(from, to); fs.rmSync(from, { force: true }); }
            return true;
        };
        if (dir && nextRel !== oldRel) {
            const nextPath = path.join(dir, ...nextRel.split('/'));
            try {
                if (oldPath && fs.existsSync(oldPath)) moveFile(oldPath, nextPath);
                else fs.mkdirSync(path.dirname(nextPath), { recursive: true });
                take.file = nextRel;
            } catch (e) { console.error('MusicGenerator: rename/move take audio', e); }
        } else if (!oldRel) {
            take.file = nextRel;
        }
        if (dir && take.cover && take.cover.file) {
            const oldCoverRel = this._cleanTakeCoverFile(take.cover.file);
            const nextCoverRel = take.file ? take.file.replace(/\.(flac|wav)$/i, '.jpg') : '';
            if (oldCoverRel && nextCoverRel && nextCoverRel !== oldCoverRel) {
                try {
                    moveFile(path.join(dir, ...oldCoverRel.split('/')), path.join(dir, ...nextCoverRel.split('/')));
                    take.cover.file = nextCoverRel;
                } catch (e) { console.error('MusicGenerator: rename/move take cover', e); }
            }
        }
        take.folder = cleanFolder;
        if (cleanFolder && !this.takeFolders.includes(cleanFolder)) this.takeFolders.push(cleanFolder);
    }
    /** Sorted unique folder names across explicitly created folders and all takes. */
    _allTakeFolders() {
        const set = new Set();
        for (const f of this.takeFolders || []) { const c = this._cleanTakeFolder(f); if (c) set.add(c); }
        for (const t of this.takes || []) { const c = this._cleanTakeFolder(t.folder); if (c) set.add(c); }
        return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    }
    /** Open the OS file manager (Explorer, Dolphin, Finder) on a take's file or the selected folder. */
    _openTakeFolder(takeId = '') {
        const fs = require('fs'), path = require('path'), shell = this._nwShell();
        if (!shell) return '';
        const reveal = filePath => {
            if (filePath && fs.existsSync(filePath)) {
                if (typeof shell.showItemInFolder === 'function') { shell.showItemInFolder(filePath); return filePath; }
                const parent = path.dirname(filePath);
                if (typeof shell.openItem === 'function') { shell.openItem(parent); return parent; }
            }
            return '';
        };
        if (takeId) {
            const take = this.takes.find(t => t.id === takeId);
            if (!take) return '';
            const shown = reveal(this._takeFilePath(take));
            if (shown) return shown;
            const fallback = this._ensureTakeFolderDir(take.folder);
            if (fallback && typeof shell.openItem === 'function') shell.openItem(fallback);
            return fallback;
        }
        if (this.takeFolder && this.takeFolder !== '__all__') {
            const folderDir = this._ensureTakeFolderDir(this.takeFolder);
            if (folderDir && typeof shell.openItem === 'function') shell.openItem(folderDir);
            return folderDir;
        }
        if (this.takeFolder === '__all__') {
            const picked = this.takes[this.picked];
            if (picked) {
                const shown = reveal(this._takeFilePath(picked));
                if (shown) return shown;
            }
        }
        const rootDir = this._ensureTakeFolderDir('');
        if (rootDir && typeof shell.openItem === 'function') shell.openItem(rootDir);
        return rootDir;
    }
    /** Evict least-recently-used decoded AudioBuffers beyond MG_BUFFER_CACHE_MAX so unlimited takes stay light in RAM. */
    _evictOldBuffers() {
        const activeTake = this.takes[this.picked] || null;
        const playingBuf = this._playing && this._playing.looped && this._playing.looped.buffer;
        const loaded = this.takes.filter(t => t.buffer && t.stored);
        if (loaded.length <= MG_BUFFER_CACHE_MAX) return;
        loaded.sort((a, b) => (a._usedAt || 0) - (b._usedAt || 0));
        let over = loaded.length - MG_BUFFER_CACHE_MAX;
        for (const t of loaded) {
            if (over <= 0) break;
            if (t === activeTake || (playingBuf && (t.buffer === playingBuf || (t.looped && t.looped.buffer === playingBuf)))) continue;
            t.buffer = null; t.looped = null; t.loopedKey = null;
            over--;
        }
    }
    /** Decode a saved take's FLAC/WAV on demand (with LRU caching). */
    async _ensureTakeBuffer(take) {
        if (!take) return null;
        if (take.buffer) { take._usedAt = ++this._bufferClock; return take.buffer; }
        if (take._decoding) return take._decoding;
        const filePath = this._takeFilePath(take);
        if (!filePath) return null;
        take._decoding = (async () => {
            try {
                const fs = require('fs');
                const bytes = fs.readFileSync(filePath);
                this._audio = this._audio || new AudioContext();
                const buffer = await this._audio.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
                take.buffer = buffer;
                take.seconds = buffer.duration;
                take._usedAt = ++this._bufferClock;
                this._evictOldBuffers();
                return buffer;
            } catch (e) {
                console.warn('MusicGenerator: could not decode take', take.file, e);
                return null;
            } finally {
                take._decoding = null;
            }
        })();
        return take._decoding;
    }

    /**
     * The takes kept from earlier sessions (takes/takes.json and FLAC files in real subfolders), newest first.
     * Supports both legacy flat array takes.json and { folders, items } format, migrating legacy take-*.flac into
     * readable #N filenames inside their real folders without dropping older takes.
     */
    async _loadTakes() {
        const fs = require('fs'), path = require('path'), project = this.projectPath, dir = this._takesDir();
        if (!dir) return;
        let raw = null;
        try { raw = JSON.parse(fs.readFileSync(this._dir('takes', 'takes.json'), 'utf8')); } catch (e) { raw = null; }
        let list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
        const savedFolders = Array.isArray(raw?.folders) ? raw.folders.map(f => this._cleanTakeFolder(f)).filter(Boolean) : [];
        const old = this._dir('take.wav');
        if (!list.length && fs.existsSync(old)) {
            try {
                const id = 'take-' + Date.now().toString(36);
                fs.mkdirSync(dir, { recursive: true });
                fs.renameSync(old, path.join(dir, id + '.wav'));
                list = [{ id, num: 1, file: id + '.wav', name: '', folder: '', model: this.model, prompt: this.prompt, seed: null, ms: 0, backend: '', createdAt: Date.now() }];
                fs.writeFileSync(this._dir('takes', 'takes.json'), JSON.stringify({ folders: savedFolders, items: list }, null, 2));
            } catch (e) { console.warn('MusicGenerator: the old take', e); }
        }
        const takes = [];
        const missingNum = [];
        for (const entry of list) {
            const relFile = entry && this._cleanTakeFile(entry.file);
            if (!relFile) continue;
            const fullPath = path.join(dir, ...relFile.split('/'));
            if (!fs.existsSync(fullPath)) continue;
            let seconds = Number.isFinite(entry.seconds) && entry.seconds > 0 ? entry.seconds : 0;
            let createdAt = Number.isFinite(entry.createdAt) ? entry.createdAt : 0;
            if (!seconds || !createdAt) {
                try {
                    const st = fs.statSync(fullPath);
                    if (!createdAt) createdAt = Math.round(st.mtimeMs || 0);
                    if (!seconds) {
                        const fd = fs.openSync(fullPath, 'r');
                        try {
                            const head = Buffer.alloc(Math.min(256, st.size));
                            fs.readSync(fd, head, 0, head.length, 0);
                            seconds = mgAudioHeaderDuration(head);
                        } finally { fs.closeSync(fd); }
                    }
                } catch (_) {}
            }
            const take = {
                id: String(entry.id || path.basename(relFile, path.extname(relFile))),
                num: Number.isInteger(entry.num) && entry.num > 0 ? entry.num : 0,
                file: relFile,
                name: typeof entry.name === 'string' ? entry.name.trim().slice(0, 120) : '',
                folder: this._cleanTakeFolder(entry.folder),
                buffer: null,
                model: MG_MODELS.some(m => m.id === entry.model) ? entry.model : 'sa3',
                prompt: String(entry.prompt || ''),
                seed: Number.isInteger(entry.seed) ? entry.seed : null,
                seconds,
                ms: Number(entry.ms) || 0,
                backend: String(entry.backend || ''),
                createdAt,
                stored: true,
                finished: mgCleanTrack(entry.finished)
            };
            if (!take.num) missingNum.push(take);
            const c = entry.cover, coverRel = c && this._cleanTakeCoverFile(c.file);
            if (coverRel) {
                const coverFull = path.join(dir, ...coverRel.split('/'));
                if (fs.existsSync(coverFull)) {
                    try { this._showCover(take, { file: coverRel, width: c.width | 0, height: c.height | 0 }, fs.readFileSync(coverFull)); } catch (_) {}
                }
            }
            takes.push(take);
        }
        // Assign chronological #N numbers to legacy entries that lacked one (oldest = 1, newest = N).
        if (missingNum.length) {
            let nextNum = takes.reduce((m, t) => Math.max(m, t.num || 0), 0);
            for (let i = missingNum.length - 1; i >= 0; i--) missingNum[i].num = ++nextNum;
        }
        if (this.projectPath !== project || this.takes.length) return; // another project opened, or a take made meanwhile
        this.takes = takes;
        this.takeFolders = [...new Set(savedFolders)];
        const allFolders = this._allTakeFolders();
        for (const f of allFolders) this._ensureTakeFolderDir(f);
        // Reconcile any legacy flat take-*.flac or misplaced files into their real OS subfolder with readable #N names.
        let migrated = missingNum.length > 0 || Array.isArray(raw);
        for (const take of this.takes) {
            const parts = take.file.split('/');
            const base = parts.pop();
            const currentDir = parts.join('/');
            if (currentDir !== (take.folder || '') || /^take-[\w-]+\.(flac|wav)$/i.test(base)) {
                const before = take.file;
                this._syncTakeFile(take, take.folder);
                if (take.file !== before) migrated = true;
            }
        }
        if (migrated && (this.takes.length || this.takeFolders.length)) this._writeTakeList();
        if (this.takeFolder !== '__all__' && this.takeFolder !== '' && !allFolders.includes(this.takeFolder)) this.takeFolder = '__all__';
        const visible = this._filteredTakes('');
        this.picked = visible.length ? this.takes.indexOf(visible[0]) : (this.takes.length ? 0 : -1);
        if (this.root) { this._renderTakes(); this._drawWave(); }
        if (this.picked >= 0) {
            const pickedTake = this.takes[this.picked];
            await this._ensureTakeBuffer(pickedTake);
            if (this.projectPath === project && this.takes[this.picked] === pickedTake && this.root) {
                this._renderTakes();
                this._drawWave();
            }
        }
    }
    /** The takes list and folders as kept on disk; orphaned legacy take-* files are removed. */
    _writeTakeList() {
        const fs = require('fs'), path = require('path'), dir = this._dir('takes'); if (!dir) return;
        try {
            fs.mkdirSync(dir, { recursive: true });
            const folders = this._allTakeFolders();
            this.takeFolders = folders;
            const listed = this.takes.filter(t => t.stored);
            const payload = {
                folders,
                items: listed.map(t => ({
                    id: t.id, num: t.num, file: t.file, name: t.name || '', folder: t.folder || '',
                    model: t.model, prompt: t.prompt, seed: t.seed, seconds: t.seconds || 0,
                    ms: t.ms, backend: t.backend, createdAt: t.createdAt || 0,
                    cover: t.cover ? { file: t.cover.file, width: t.cover.width, height: t.cover.height } : undefined,
                    finished: t.finished || undefined
                }))
            };
            sfxWriteFileAtomicSync(fs, this._dir('takes', 'takes.json'), Buffer.from(JSON.stringify(payload, null, 2)));
            const keep = new Set(listed.map(t => this._cleanTakeFile(t.file)).concat(listed.filter(t => t.cover).map(t => this._cleanTakeCoverFile(t.cover.file)), 'takes.json').filter(Boolean));
            const sweep = (cur, relPrefix) => {
                for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
                    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
                    const full = path.join(cur, ent.name);
                    if (ent.isDirectory()) sweep(full, rel);
                    else if (!keep.has(rel) && /^take-[\w-]+\.(flac|wav|jpg)$/.test(ent.name)) fs.rmSync(full, { force: true });
                }
            };
            sweep(dir, '');
        } catch (e) { console.error('MusicGenerator: keep takes', e); }
    }
    /** A new take, written as FLAC (on a worker thread) into its real folder with a readable #N name and listed. */
    async _storeTake(take) {
        if (!window.RRAudioExport || !this._dir()) return;
        try {
            const bytes = await RRAudioExport.encodeOffThread(take.buffer, 'flac');
            if (!this.takes.includes(take)) return; // removed meanwhile
            const fs = require('fs'), path = require('path'), dir = this._takesDir();
            const folder = this._cleanTakeFolder(take.folder);
            take.folder = folder;
            if (!take.num) take.num = this.takes.reduce((m, t) => Math.max(m, t.num || 0), 0) + 1;
            take.file = this._uniqueTakeRelFile(folder, this._takeFileStem(take), '.flac', take.id);
            const fullPath = path.join(dir, ...take.file.split('/'));
            fs.mkdirSync(path.dirname(fullPath), { recursive: true });
            sfxWriteFileAtomicSync(fs, fullPath, Buffer.from(bytes));
            take.stored = true;
            if (take.cover && take.cover.file) this._syncTakeFile(take, take.folder);
            this._writeTakeList();
            this._evictOldBuffers();
            if (this.root) this._renderTakes();
        } catch (e) { console.error('MusicGenerator: keep take', e); }
    }
    /** Takes matching the active folder filter and optional search query (newest first). */
    _filteredTakes(query = this._takeSearch) {
        const q = String(query || '').trim().toLowerCase();
        return this.takes.filter(take => {
            if (this.takeFolder !== '__all__' && (take.folder || '') !== this.takeFolder) return false;
            if (!q) return true;
            const modelTitle = this._modelInfo(take.model).title;
            const hay = `#${take.num || ''} ${take.name || ''} ${take.prompt || ''} ${take.folder || ''} ${modelTitle} ${take.seed ?? ''} ${this._t('Take {n}', { n: take.num || 1 })}`.toLowerCase();
            return hay.includes(q);
        });
    }
    async _chooseTakeFolder(value) {
        if (value === '__new__') {
            const raw = await RRDialog.prompt(this._t('Folder name:'), { title: this._dialogTitle(), value: '' });
            const created = this._cleanTakeFolder(raw);
            if (created) {
                if (!this.takeFolders.includes(created)) this.takeFolders.push(created);
                this.takeFolder = created;
                this._ensureTakeFolderDir(created);
                this._writeTakeList();
                this._saveConfig();
            }
            this._renderTakes();
            return;
        }
        this.takeFolder = value === '__all__' ? '__all__' : this._cleanTakeFolder(value);
        this._saveConfig();
        this._renderTakes();
    }
    async _renameTake(id) {
        const take = this.takes.find(t => t.id === id); if (!take) return;
        const next = await RRDialog.prompt(this._t('Name this take:'), { title: this._dialogTitle(), value: take.name || '' });
        if (next === null || next === undefined) return;
        take.name = String(next).trim().slice(0, 120);
        if (take.stored) this._syncTakeFile(take);
        this._writeTakeList();
        this._renderTakes();
    }
    /** Modal picker to move a take to an existing folder, Unsorted, or a newly named folder. */
    _pickMoveFolder(take) {
        const doc = (this.root && this.root.ownerDocument) || document;
        const folders = this._allTakeFolders();
        const current = this._cleanTakeFolder(take.folder);
        if (current && !folders.includes(current)) folders.push(current);
        folders.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        const esc = rrEscapeHtml, t = s => esc(this._t(s));
        return new Promise(resolve => {
            const overlay = doc.createElement('div');
            overlay.className = 'rr-modal-overlay rr-dialog-overlay rr-vo-move-overlay';
            const opts = [`<option value=""${!current ? ' selected' : ''}>${t('Unsorted')}</option>`]
                .concat(folders.map(f => `<option value="${esc(f)}"${f === current ? ' selected' : ''}>${esc(f)}</option>`))
                .concat(`<option value="__new__">+ ${t('New folder…')}</option>`);
            overlay.innerHTML = `<div class="rr-modal rr-dialog rr-dialog-info" role="dialog" aria-modal="true" aria-label="${t('Move to folder')}">
                <div class="rr-modal-header">
                    <div class="rr-modal-title">${t('Move to folder')}</div>
                    <button type="button" class="rr-modal-close" aria-label="${t('Cancel')}">×</button>
                </div>
                <div class="rr-modal-body">
                    <div class="rr-dialog-text">
                        <label class="rr-dialog-message" for="rr-mg-move-select">${t('Move take to folder:')}</label>
                        <select id="rr-mg-move-select" class="rr-select rr-dialog-input rr-vo-move-select">${opts.join('')}</select>
                        <input type="text" class="rr-input rr-dialog-input rr-vo-move-new" placeholder="Act 1/Bosses" autocomplete="off" spellcheck="false" hidden>
                        <div class="rr-dialog-problem" role="alert"></div>
                    </div>
                </div>
                <div class="rr-modal-footer">
                    <button type="button" class="rr-btn-secondary rr-vo-move-cancel">${t('Cancel')}</button>
                    <button type="button" class="rr-button-primary rr-vo-move-ok">${t('Move')}</button>
                </div>
            </div>`;
            doc.body.appendChild(overlay);
            const sel = overlay.querySelector('.rr-vo-move-select');
            const input = overlay.querySelector('.rr-vo-move-new');
            const err = overlay.querySelector('.rr-dialog-problem');
            let settled = false;
            const finish = val => {
                if (settled) return;
                settled = true;
                doc.removeEventListener('keydown', onKey, true);
                overlay.remove();
                resolve(val);
            };
            const submit = () => {
                if (sel.value === '__new__') {
                    const created = this._cleanTakeFolder(input.value);
                    if (!created) {
                        err.textContent = this._t('Enter a folder name.');
                        input.setAttribute('aria-invalid', 'true');
                        input.focus();
                        return;
                    }
                    finish(created);
                    return;
                }
                finish(this._cleanTakeFolder(sel.value));
            };
            const onKey = e => {
                if (e.key === 'Escape') {
                    if (doc.querySelector('.rr-shim-popup')) return;
                    e.preventDefault(); e.stopPropagation(); finish(null);
                } else if (e.key === 'Enter' && (e.target === input || e.target === sel)) {
                    e.preventDefault(); e.stopPropagation(); submit();
                }
            };
            doc.addEventListener('keydown', onKey, true);
            sel.addEventListener('change', () => {
                err.textContent = '';
                const isNew = sel.value === '__new__';
                input.hidden = !isNew;
                if (isNew) { input.value = ''; input.focus(); }
            });
            input.addEventListener('input', () => { err.textContent = ''; input.setAttribute('aria-invalid', 'false'); });
            overlay.querySelector('.rr-modal-close').addEventListener('click', () => finish(null));
            overlay.querySelector('.rr-vo-move-cancel').addEventListener('click', () => finish(null));
            overlay.querySelector('.rr-vo-move-ok').addEventListener('click', submit);
            // Close deliberately via Cancel, Escape, or the close button (not backdrop click).
            sel.focus();
        });
    }
    /** Relocate a take's audio (and cover) file into the target subfolder on disk and update its metadata. */
    _applyTakeFolder(take, folder) {
        if (take.stored) this._syncTakeFile(take, folder);
        else {
            take.folder = this._cleanTakeFolder(folder);
            if (take.folder) {
                if (!this.takeFolders.includes(take.folder)) this.takeFolders.push(take.folder);
                this._ensureTakeFolderDir(take.folder);
            }
        }
    }
    async _moveTake(id) {
        const take = this.takes.find(t => t.id === id); if (!take) return;
        const next = await this._pickMoveFolder(take);
        if (next === null || next === undefined) return;
        this._applyTakeFolder(take, next);
        this._writeTakeList();
        this._renderTakes();
    }
    async _deleteTake(id) {
        const index = this.takes.findIndex(t => t.id === id); if (index < 0) return;
        if (!(await RRDialog.confirm(this._t('Delete this take? This cannot be undone.'), { title: this._dialogTitle(), ok: this._t('Delete'), kind: 'warning' }))) return;
        const wasPicked = index === this.picked;
        const [removed] = this.takes.splice(index, 1);
        const fs = require('fs');
        const audioPath = this._takeFilePath(removed);
        if (audioPath) { try { fs.rmSync(audioPath, { force: true }); } catch (_) {} }
        const coverPath = this._takeCoverPath(removed);
        if (coverPath) { try { fs.rmSync(coverPath, { force: true }); } catch (_) {} }
        if (removed.cover && removed.cover.url) URL.revokeObjectURL(removed.cover.url);
        if (wasPicked) {
            this._stop();
            const visible = this._filteredTakes(this._takeSearch);
            this.picked = visible.length ? this.takes.indexOf(visible[0]) : (this.takes.length ? Math.min(index, this.takes.length - 1) : -1);
            this.head = 0;
        } else if (index < this.picked) {
            this.picked--;
        }
        this._writeTakeList();
        this._renderTakes();
        this._drawWave();
        if (wasPicked && this.picked >= 0) {
            await this._ensureTakeBuffer(this.takes[this.picked]);
            this._drawWave();
        }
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
                            <div class="rr-sfx-cat lit-section-header rr-gen-cat rr-mg-head"><span>${t('Track¦music')}</span></div>
                            <div class="rr-mg-section-body">
                                <div class="rr-vo-row rr-mg-row">
                                    <label class="rr-mg-seconds-box"${this._modelInfo().noLength ? ' hidden' : ''}>${t('Length (s)')}<input type="number" class="rr-input rr-mg-seconds" min="5" max="${this._modelInfo().maxSeconds}" step="1" value="${this.seconds}"></label>
                                    <label>${t('Tempo (BPM)')}<input type="number" class="rr-input rr-mg-bpm" min="30" max="240" step="1" value="${this.bpm}" placeholder="${t('Any')}"></label>
                                    <label class="rr-mg-key-box"${this._modelInfo().keyscale ? '' : ' hidden'}>${t('Key¦music')}<input type="text" class="rr-input rr-mg-key" value="${esc(this.keyscale)}" placeholder="${t('e.g. D minor')}"></label>
                                    <label title="${t('A seamless loop is cut from the take where its end leads back into its start the way the music itself goes on, so a player never hears it restart. With intro, the opening plays once first.')}">${t('Loop')}<select class="rr-input rr-mg-loop">${MG_LOOPS.map(l => `<option value="${l.id}"${l.id === this.loopMode ? ' selected' : ''}>${rrEscapeHtml(this._t(l.name))}</option>`).join('')}</select></label>
                                    <label>${t('Seed')}<input type="number" class="rr-input rr-mg-seed" min="0" step="1" value="${this.seed}" placeholder="${t('Random')}" title="${t('Empty: a new track each time. A number: the same track again, for the same description and settings (each take shows its seed).')}"></label>
                                    <button class="rr-btn-chip rr-sfx-primary rr-mg-action rr-mg-generate"${supported ? '' : ' disabled'}>${t('Generate')}</button>
                                </div>
                                <div class="rr-mg-progress" hidden><div class="rr-vo-meter rr-mg-progress-bar"><span></span></div></div>
                                <div class="rr-mg-status" role="status"></div>
                            </div>
                        </section>
                        ${this._renderMixSection()}
                        <section class="rr-mg-section rr-mg-takes-section">
                            <div class="rr-sfx-cat lit-section-header rr-gen-cat rr-mg-head"><span>${t('Takes')}</span><span class="rr-gen-head-meta rr-mg-takes-count"></span><span class="rr-vo-time rr-mg-time"></span></div>
                            <div class="rr-mg-section-body">
                                <canvas class="rr-vo-wave rr-mg-wave" width="900" height="110" title="${t('Click to play from there')}"></canvas>
                                <div class="rr-mg-takes-bar">
                                    <label class="rr-mg-take-folder-wrap"><span>${t('Folder')}</span><select class="rr-select rr-mg-take-folder"></select></label>
                                    <label class="rr-mg-take-search-wrap"><span>${t('Search')}</span><input type="search" class="rr-input rr-mg-take-search" placeholder="${t('Search takes…')}" value="${esc(this._takeSearch)}" aria-label="${t('Search takes…')}"></label>
                                    <button type="button" class="rr-btn-chip rr-mg-take-open-folder" title="${t('Open takes folder')}" aria-label="${t('Open takes folder')}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><polyline points="12 11 16 11 16 15"/><line x1="10" y1="17" x2="16" y2="11"/></svg></button>
                                </div>
                                <div class="rr-mg-takes rr-accent-scrollbar"></div>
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

    /** The styles list, the user's own first, then built-in categories, filtered by the search (name, category or description). */
    _renderStyles() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), q = this.search.trim().toLowerCase();
        const hits = s => !q || this._t(s.name).toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || (s.category && (this._t(s.category).toLowerCase().includes(q) || s.category.toLowerCase().includes(q))) || s.prompt.toLowerCase().includes(q);
        const mine = this.myStyles.filter(hits), stock = MG_STYLES.filter(hits);
        const row = (s, own) => `<div class="rr-sfx-arch${s.id === this.styleId ? ' is-active' : ''}" data-style="${esc(s.id)}" title="${esc(s.prompt)}"><span class="rr-sfx-arch-name">${own ? esc(s.name) : t(s.name)}</span>${own ? `<button class="rr-mg-style-remove" data-remove-style="${esc(s.id)}" title="${t('Remove this style')}" aria-label="${t('Remove this style')}">×</button>` : ''}</div>`;
        let html = '';
        if (this.myStyles.length && (!q || mine.length)) html += `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t('My Styles')}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${mine.length}</span></div>${mine.map(s => row(s, true)).join('')}`;
        for (const cat of MG_STYLE_CATEGORIES) {
            const list = stock.filter(s => s.category === cat);
            if (!list.length) continue;
            html += `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t(cat)}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${list.length}</span></div>${list.map(s => row(s, false)).join('')}`;
        }
        const other = stock.filter(s => !MG_STYLE_CATEGORIES.includes(s.category));
        if (other.length) html += `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t('Styles')}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${other.length}</span></div>${other.map(s => row(s, false)).join('')}`;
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
    /** Format a Mix & Effects slider value cleanly for display. */
    _mixValueLabel(key) {
        const v = this.mix[key];
        const fmtHz = hz => (hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${hz} Hz`);
        if (key === 'volume' || key === 'bass' || key === 'mid' || key === 'treble') {
            if (Math.abs(v) < 0.05) return '0 dB';
            return `${v > 0 ? '+' : ''}${Number(v.toFixed(1))} dB`;
        }
        if (key === 'speed') {
            const st = window.RRMusicDSP ? RRMusicDSP.semitonesForSpeed(v) : 12 * Math.log2(v || 1);
            if (Math.abs(v - 1) < 0.005) return '1.00×';
            return `${v.toFixed(2)}× (${st > 0 ? '+' : ''}${st.toFixed(1)} st)`;
        }
        if (key === 'width') return v === 0 ? `0% (${this._t('Mono')})` : `${Math.round(v)}%`;
        if (key === 'lowpass') return v <= 0 ? this._t('Off') : fmtHz(window.RRMusicDSP ? RRMusicDSP.lowpassHz(v) : 20000);
        if (key === 'highpass') return v <= 0 ? this._t('Off') : fmtHz(window.RRMusicDSP ? RRMusicDSP.highpassHz(v) : 20);
        if (key === 'reverb') return v <= 0 ? this._t('Off') : `${Math.round(v)}%`;
        if (key === 'reverbSize') return `${(0.6 + (v / 100) * 3.2).toFixed(1)} s`;
        if (key === 'fadeIn' || key === 'fadeOut') return v <= 0 ? this._t('Off') : `${v.toFixed(1)} s`;
        return String(v);
    }
    _mixIsNeutral() {
        return window.RRMusicDSP ? RRMusicDSP.isNeutral(this.mix, this.loopMode !== 'off') : true;
    }
    _mixBadgeText() {
        const dsp = window.RRMusicDSP;
        const presetId = dsp ? dsp.matchPreset(this.mix) : 'original';
        if (presetId !== 'custom') {
            const p = dsp && dsp.PRESETS.find(x => x.id === presetId);
            if (p) return this._t(p.name);
        }
        const parts = [];
        if (this.mix.normalize) parts.push(this._t('Auto-Level'));
        if (Math.abs(this.mix.speed - 1) >= 0.01) parts.push(`${this.mix.speed.toFixed(2)}×`);
        if (Math.abs(this.mix.volume) >= 0.1) parts.push(`${this.mix.volume > 0 ? '+' : ''}${this.mix.volume.toFixed(1)} dB`);
        if (this.mix.lowpass > 0) parts.push(`${this._t('Muffle')} ${Math.round(this.mix.lowpass)}%`);
        if (this.mix.reverb > 0) parts.push(`${this._t('Reverb')} ${Math.round(this.mix.reverb)}%`);
        return parts.length ? parts.slice(0, 3).join(' · ') : this._t('Custom');
    }
    /** Collapsible Mix & Effects panel: live Web Audio preview + baked into saved exports. */
    _renderMixSection() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s));
        const dsp = window.RRMusicDSP;
        const presets = dsp ? dsp.PRESETS : [{ id: 'original', name: 'Original', mix: {} }];
        const activePreset = dsp ? dsp.matchPreset(this.mix) : 'original';
        const neutral = this._mixIsNeutral();
        const looping = this.loopMode !== 'off';
        const controls = [
            ['volume',     'Volume',          -18,  12,   0.5,  'Output level in dB (double-click to reset)'],
            ['speed',      'Speed / Pitch',   0.65, 1.40, 0.01, 'Tape-style speed and pitch shift: zero artifacts on full music (double-click to reset)'],
            ['width',      'Stereo Width',    0,    200,  5,    '0% is mono, 100% is original stereo, up to 200% for extra width (double-click to reset)'],
            ['bass',       'Bass',            -12,  12,   0.5,  'Low-shelf EQ at 160 Hz (double-click to reset)'],
            ['mid',        'Mid',             -12,  12,   0.5,  'Midrange EQ at 1.2 kHz (double-click to reset)'],
            ['treble',     'Treble',          -12,  12,   0.5,  'High-shelf EQ at 5 kHz (double-click to reset)'],
            ['lowpass',    'Muffle',          0,    100,  1,    'Low-pass filter for underwater, pause menu, or behind-a-door music (double-click to reset)'],
            ['highpass',   'Thin¦audio',            0,    100,  1,    'High-pass filter to trim bass or create old radio / lo-fi sound (double-click to reset)'],
            ['reverb',     'Reverb',          0,    100,  1,    'Room/hall reverb mix: wraps seamlessly when looping (double-click to reset)'],
            ['reverbSize', 'Room Size',       0,    100,  1,    'Decay length of the reverb space, from a tight room to a cavern (double-click to reset)'],
            ['fadeIn',     'Fade In',         0,    8,    0.2,  'Smooth fade-in applied when saving (double-click to reset)'],
            ['fadeOut',    'Fade Out',        0,    8,    0.2,  'Smooth fade-out applied when saving with Loop set to No loop (double-click to reset)']
        ];
        const sliderHtml = ([key, label, min, max, step, tip]) => {
            const dim = (key === 'reverbSize' && this.mix.reverb <= 0) || (key === 'fadeOut' && looping);
            return `<div class="rr-mg-mix-ctrl${dim ? ' is-dim' : ''}" data-mix-wrap="${key}" title="${t(tip)}">
                <div class="rr-mg-tune-top"><span class="rr-mg-tune-name">${t(label)}</span><output class="rr-mg-tune-value" data-mix-out="${key}">${esc(this._mixValueLabel(key))}</output></div>
                <input type="range" data-mix="${key}" min="${min}" max="${max}" step="${step}" value="${this.mix[key]}" aria-label="${t(label)}">
            </div>`;
        };
        return `<section class="rr-mg-section rr-mg-mix-section">
            <div class="rr-sfx-cat lit-section-header rr-gen-cat rr-mg-head rr-mg-mix-head">
                <button type="button" class="rr-mg-mix-toggle" aria-expanded="${this.mixOpen}">${t('Mix & Effects')}</button>
                <span class="rr-mg-chip rr-mg-mix-badge${neutral ? '' : ' is-active'}">${esc(this._mixBadgeText())}</span>
                <button type="button" class="rr-btn-chip rr-mg-mix-reset" title="${t('Reset Mix & Effects to Original')}"${neutral ? ' hidden' : ''}>${t('Reset')}</button>
            </div>
            <div class="rr-mg-section-body rr-mg-mix-body"${this.mixOpen ? '' : ' hidden'}>
                <div class="rr-mg-mix-top">
                    <label class="rr-mg-mix-preset-wrap"><span>${t('Mix preset')}</span><select class="rr-select rr-mg-mix-preset">
                        ${presets.map(p => `<option value="${esc(p.id)}"${p.id === activePreset ? ' selected' : ''}>${t(p.name)}</option>`).join('')}
                        <option value="custom"${activePreset === 'custom' ? ' selected' : ''}>${t('Custom')}</option>
                    </select></label>
                    <label class="rr-sfx-check rr-mg-mix-norm-wrap" title="${t('Level the track to a consistent game BGM loudness so all your music plays at an even volume')}"><input type="checkbox" class="rr-mg-mix-normalize"${this.mix.normalize ? ' checked' : ''}> ${t('Auto-Level (BGM)')}</label>
                </div>
                <div class="rr-mg-mix-grid">${controls.map(sliderHtml).join('')}</div>
                <div class="rr-sfx-hint rr-mg-mix-hint">${t('Applied live while playing and baked when saving. Your saved takes stay untouched.')}</div>
            </div>
        </section>`;
    }
    /** Update live Web Audio nodes without restarting playback whenever Mix & Effects controls change. */
    _updateLiveMix() {
        const p = this._playing;
        if (!p) return;
        const speed = this.mix.speed || 1;
        if (Math.abs((p.speed || 1) - speed) > 1e-4) {
            const cur = this._headAt(p);
            p.offset = cur;
            p.startedAt = this._audio.currentTime;
            p.speed = speed;
            try { p.node.playbackRate.setTargetAtTime(speed, this._audio.currentTime, 0.015); } catch (_) { p.node.playbackRate.value = speed; }
        }
        if (p.graph) p.graph.update(this.mix, p.autoGain);
    }
    /** Sync Mix & Effects DOM readouts, preset selector, badge and live audio graph. */
    _syncMixUi(syncInputs = false) {
        this._updateLiveMix();
        if (!this.root) return;
        const sec = this.root.querySelector('.rr-mg-mix-section');
        if (!sec) return;
        const neutral = this._mixIsNeutral(), looping = this.loopMode !== 'off';
        const badge = sec.querySelector('.rr-mg-mix-badge');
        if (badge) { badge.textContent = this._mixBadgeText(); badge.classList.toggle('is-active', !neutral); }
        const reset = sec.querySelector('.rr-mg-mix-reset');
        if (reset) reset.hidden = neutral;
        const presetSel = sec.querySelector('.rr-mg-mix-preset');
        if (presetSel && window.RRMusicDSP) presetSel.value = RRMusicDSP.matchPreset(this.mix);
        const norm = sec.querySelector('.rr-mg-mix-normalize');
        if (norm) norm.checked = !!this.mix.normalize;
        for (const out of sec.querySelectorAll('[data-mix-out]')) out.textContent = this._mixValueLabel(out.dataset.mixOut);
        if (syncInputs) {
            for (const inp of sec.querySelectorAll('input[data-mix]')) inp.value = this.mix[inp.dataset.mix];
        }
        const sizeWrap = sec.querySelector('[data-mix-wrap="reverbSize"]');
        if (sizeWrap) sizeWrap.classList.toggle('is-dim', this.mix.reverb <= 0);
        const fadeWrap = sec.querySelector('[data-mix-wrap="fadeOut"]');
        if (fadeWrap) fadeWrap.classList.toggle('is-dim', looping);
    }
    _applyMixPreset(presetId) {
        const dsp = window.RRMusicDSP;
        const preset = dsp && dsp.PRESETS.find(p => p.id === presetId);
        if (!preset) return;
        this.mix = this._cleanMix(preset.mix);
        this._syncMixUi(true);
        this._saveConfig();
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
        const dl = this._downloading && typeof this._downloading === 'object' ? this._downloading : null;
        const option = o => {
            const st = this._modelState(o);
            const active = dl && dl.id === o.id;
            const dlBar = `<div class="rr-mg-mini-wrap" data-dl-bar="${o.id}"${active ? '' : ' hidden'}><div class="rr-mg-mini-bar"><span style="width:${active ? dl.pct.toFixed(1) : 0}%"></span></div><span class="rr-mg-mini-text">${active ? `${dl.doneMb} / ${dl.totalMb} MB · ${Math.round(dl.pct)}%` : ''}</span></div>`;
            const right = !st.runs ? `<span class="rr-mg-ready">${t('Not on this computer yet')}</span>`
                : st.missing ? `<div class="rr-mg-dl-stack"><button class="rr-btn-chip rr-mg-get" data-get="${o.id}"${active ? ' disabled' : ''} title="${t('Download it to this computer, once')}">${t('Download')} (${gb(st.missing)} GB)</button>${dlBar}</div>`
                : `<span class="rr-mg-ready">${gb(st.onDisk)} GB</span>${st.removable ? `<button class="rr-btn-chip rr-mg-delete" data-delete="${o.id}" title="${t('Delete it from this computer to free the space (it can be downloaded again)')}">${t('Delete')}</button>` : ''}`;
            return `<div class="rr-mg-option${o.id === this.model ? ' is-on' : ''}" role="option" aria-selected="${o.id === this.model}" data-model="${o.id}" tabindex="-1">
                <div class="rr-mg-option-text"><span class="rr-mg-model-name">${esc(o.title)}${badge(o)}</span><span class="rr-mg-model-note">${t(o.note)}</span></div>
                <div class="rr-mg-option-state">${right}</div></div>`;
        };
        const label = dl && dl.id === m.id ? esc(this._t('Downloading… {p}%', { p: Math.round(dl.pct) })) : !now.runs ? t('Not on this computer yet') : now.missing ? `${t('Not downloaded')} (${gb(now.missing)} GB)` : '';
        return `<div class="rr-mg-pick-wrap"><button class="rr-input rr-mg-pick" aria-haspopup="listbox" aria-expanded="false"><span class="rr-mg-model-name">${esc(m.title)}${badge(m)}</span>${label ? `<span class="rr-mg-pick-state">${label}</span>` : ''}<span class="rr-mg-pick-arrow">▾</span></button>
            <div class="rr-mg-menu" role="listbox" aria-label="${t('Model')}" hidden>${MG_MODELS.map(option).join('')}</div></div>
            <div class="rr-mg-model-note rr-mg-pick-note">${t(m.note)}</div>
            <div class="rr-vo-meter rr-mg-model-bar"${dl ? '' : ' hidden'}><span style="width:${dl ? dl.pct.toFixed(1) : 0}%"></span></div>`;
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
        on('.rr-mg-loop', 'change', e => { const playing = !!this._playing; this._stop(); this.loopMode = e.target.value; this._saveConfig(); this._syncMixUi(false); this._drawWave(); if (playing) this._play(); });
        on('.rr-mg-mix-toggle', 'click', () => {
            this.mixOpen = !this.mixOpen;
            const body = q('.rr-mg-mix-body'), toggle = q('.rr-mg-mix-toggle');
            if (body) body.hidden = !this.mixOpen;
            if (toggle) toggle.setAttribute('aria-expanded', String(this.mixOpen));
            this._saveConfig();
        });
        on('.rr-mg-mix-reset', 'click', e => { e.stopPropagation(); this._applyMixPreset('original'); });
        on('.rr-mg-mix-preset', 'change', e => { if (e.target.value !== 'custom') this._applyMixPreset(e.target.value); });
        on('.rr-mg-mix-normalize', 'change', e => { this.mix = this._cleanMix({ ...this.mix, normalize: e.target.checked }); this._syncMixUi(false); this._saveConfig(); });
        on('.rr-mg-mix-grid', 'input', e => {
            const key = e.target.dataset && e.target.dataset.mix; if (!key) return;
            this.mix = this._cleanMix({ ...this.mix, [key]: Number(e.target.value) });
            this._syncMixUi(false);
            this._saveConfigSoon();
        });
        on('.rr-mg-mix-grid', 'dblclick', e => {
            const key = e.target.dataset && e.target.dataset.mix; if (!key) return;
            const def = window.RRMusicDSP ? RRMusicDSP.DEFAULTS[key] : 0;
            this.mix = this._cleanMix({ ...this.mix, [key]: def });
            e.target.value = this.mix[key];
            this._syncMixUi(false);
            this._saveConfig();
        });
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
        on('.rr-mg-take-folder', 'change', e => this._chooseTakeFolder(e.target.value));
        on('.rr-mg-take-search', 'input', e => { this._takeSearch = e.target.value; this._renderTakeRows(); });
        on('.rr-mg-take-open-folder', 'click', () => this._openTakeFolder());
        on('.rr-mg-takes', 'click', async e => {
            const openBtn = e.target.closest('[data-take-open]');
            if (openBtn) { e.stopPropagation(); this._openTakeFolder(openBtn.dataset.takeOpen); return; }
            const renBtn = e.target.closest('[data-take-rename]');
            if (renBtn) { e.stopPropagation(); this._renameTake(renBtn.dataset.takeRename); return; }
            const moveBtn = e.target.closest('[data-take-move]');
            if (moveBtn) { e.stopPropagation(); this._moveTake(moveBtn.dataset.takeMove); return; }
            const delBtn = e.target.closest('[data-take-delete], .rr-mg-take-remove');
            if (delBtn) {
                e.stopPropagation();
                const row = delBtn.closest('[data-take]');
                const id = delBtn.dataset.takeDelete || (row && row.dataset.takeId) || (row && this.takes[Number(row.dataset.take)]?.id);
                if (id) this._deleteTake(id);
                return;
            }
            const row = e.target.closest('[data-take]'); if (!row) return;
            const index = Number(row.dataset.take);
            if (e.target.closest('.rr-mg-take-cover-clear')) { this._setCover(this.takes[index], null); return; }
            if (e.target.closest('.rr-mg-take-cover')) { this._chooseCover(this.takes[index]); return; }
            await this._pick(index);
            if (this.picked === index) this._play(0);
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
        // Click or drag to seek accurately to any point on the track, with a live hover line and timestamp.
        const secondsAt = e => {
            const looped = this._loopedTake(); if (!looped) return null;
            const r = wave.getBoundingClientRect();
            const left = r.left + (wave.clientLeft || 0);
            const width = wave.clientWidth || r.width;
            if (!width) return 0;
            return Math.min(1, Math.max(0, (e.clientX - left) / width)) * looped.buffer.duration;
        };
        let scrub = null;
        wave.addEventListener('pointerdown', e => {
            if (e.button !== 0) return;
            const at = secondsAt(e); if (at === null) return;
            scrub = { x: e.clientX, at, dragged: false };
            this._hoverSec = at;
            try { wave.setPointerCapture(e.pointerId); } catch (_) {}
            this._play(at);
        }, { signal });
        wave.addEventListener('pointermove', e => {
            const at = secondsAt(e);
            if (at === null) return;
            this._hoverSec = at;
            if (scrub) {
                if (!scrub.dragged && Math.abs(e.clientX - scrub.x) > 3) {
                    scrub.dragged = true;
                    wave.classList.add('is-scrubbing');
                    this._stop();
                }
                scrub.at = at;
                if (scrub.dragged) this.head = at;
            }
            this._drawOverlay();
        }, { signal });
        const endScrub = e => {
            if (!scrub) return;
            const { dragged, at } = scrub;
            scrub = null;
            wave.classList.remove('is-scrubbing');
            if (dragged) {
                const finalAt = secondsAt(e);
                this._play(finalAt !== null ? finalAt : at);
            }
        };
        wave.addEventListener('pointerup', endScrub, { signal });
        wave.addEventListener('pointercancel', () => { scrub = null; wave.classList.remove('is-scrubbing'); this._drawOverlay(); }, { signal });
        wave.addEventListener('pointerleave', () => { if (!scrub && this._hoverSec !== null) { this._hoverSec = null; this._drawOverlay(); } }, { signal });
        this.root.querySelector('.rr-gen').addEventListener('keydown', e => {
            if (e.key === ' ' && !e.target.closest('textarea, input, select, button')) { e.preventDefault(); if (this._playing) this._stop(); else this._play(); }
        }, { signal });
        const sizes = setInterval(() => {
            if (!this.root || !this.root.isConnected) return;
            const curW = wave.clientWidth || wave.getBoundingClientRect().width;
            const curDpr = (wave.ownerDocument.defaultView || window).devicePixelRatio || 1;
            if (curW > 0 && (Math.abs(curW - (this._waveSize || 0)) > 1 || (this._waveCache && this._waveCache.dpr !== curDpr))) this._drawWave();
        }, 500);
        signal.addEventListener('abort', () => clearInterval(sizes));
    }

    // ── Models ────────────────────────────────────────────────────────────────
    _syncDownloadBar(modelId, done, total) {
        const pct = Math.min(100, Math.max(0, 100 * done / Math.max(1, total)));
        const doneMb = Math.round(done / 1048576), totalMb = Math.max(1, Math.round(total / 1048576));
        if (this._downloading && typeof this._downloading === 'object') Object.assign(this._downloading, { pct, doneMb, totalMb });
        const bar = this.root?.querySelector('.rr-mg-model-bar');
        if (bar) { bar.hidden = false; const span = bar.querySelector('span'); if (span) span.style.width = pct.toFixed(1) + '%'; }
        const mini = this.root?.querySelector(`[data-dl-bar="${modelId}"]`);
        if (mini) {
            mini.hidden = false;
            const fill = mini.querySelector('.rr-mg-mini-bar > span'), txt = mini.querySelector('.rr-mg-mini-text');
            if (fill) fill.style.width = pct.toFixed(1) + '%';
            if (txt) txt.textContent = `${doneMb} / ${totalMb} MB · ${Math.round(pct)}%`;
        }
        if (this.model === modelId) {
            const pickState = this.root?.querySelector('.rr-mg-picker .rr-mg-pick-state');
            if (pickState) pickState.textContent = this._t('Downloading… {p}%', { p: Math.round(pct) });
        }
    }
    async _download(modelId) {
        if (this._downloading) return;
        const button = this.root.querySelector(`[data-get="${modelId}"]`);
        const { packs } = RRAudioEngine.needs(modelId);
        const total = packs.reduce((s, p) => s + RRForgeModels.status(p).missingBytes, 0);
        this._downloading = { id: modelId, pct: 0, doneMb: 0, totalMb: Math.max(1, Math.round(total / 1048576)) };
        if (button) button.disabled = true;
        this._syncDownloadBar(modelId, 0, total);
        try {
            let before = 0;
            for (const pack of packs) {
                const size = RRForgeModels.status(pack).missingBytes;
                await RRForgeModels.download(pack, {
                    onProgress: p => {
                        const done = before + p.done;
                        this._syncDownloadBar(modelId, done, total);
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
            const num = this.takes.reduce((m, t) => Math.max(m, t.num || 0), 0) + 1;
            const folder = this.takeFolder && this.takeFolder !== '__all__' ? this._cleanTakeFolder(this.takeFolder) : '';
            const take = { id: 'take-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), num, file: '', name: '', folder, buffer, model: this.model, prompt: this.prompt.trim(), seed, seconds: buffer.duration, ms, backend, createdAt: Date.now(), _usedAt: ++this._bufferClock };
            this.takes.unshift(take);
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
    async _pick(index) {
        this.picked = index; this.head = 0;
        const take = this.takes[index];
        this._renderTakeRows(); this._drawWave();
        if (take && !take.buffer) {
            await this._ensureTakeBuffer(take);
            if (this.takes[this.picked] === take) { this._renderTakeRows(); this._drawWave(); }
        }
    }
    _renderTakeRows() {
        const box = this.root && this.root.querySelector('.rr-mg-takes'); if (!box) return;
        const esc = rrEscapeHtml, t = s => esc(this._t(s));
        const items = this._filteredTakes(this._takeSearch);
        const count = this.root.querySelector('.rr-mg-takes-count');
        if (count) count.textContent = this.takes.length ? (this.takeFolder === '__all__' && !this._takeSearch.trim() ? String(this.takes.length) : `${items.length}/${this.takes.length}`) : '';
        if (!items.length) {
            box.innerHTML = `<div class="rr-mg-empty">${t(this.takes.length ? 'No takes match.' : 'Pick a style or describe the music, then Generate.')}</div>`;
            return;
        }
        const chip = (text, cls = '') => `<span class="rr-mg-chip${cls}">${esc(text)}</span>`;
        const fmtDate = ms => {
            if (!ms) return '';
            const d = new Date(ms), now = new Date();
            const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
            return sameDay ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
        };
        const showFolder = this.takeFolder === '__all__';
        box.innerHTML = items.map(take => {
            const i = this.takes.indexOf(take);
            const title = this._takeTitle(take);
            const sub = take.name && take.prompt && take.prompt !== take.name ? take.prompt : '';
            const when = fmtDate(take.createdAt);
            return `<div class="rr-mg-take${i === this.picked ? ' is-on' : ''}" data-take="${i}" data-take-id="${esc(take.id)}">
                <span class="rr-mg-take-play" aria-hidden="true">${SFX_ICONS.play}</span>
                ${take.num ? `<span class="rr-vo-rec-num rr-mg-take-num">#${take.num}</span>` : ''}
                <div class="rr-mg-take-main">
                    <div class="rr-mg-take-text">${esc(title)}</div>
                    ${sub ? `<div class="rr-mg-take-sub" title="${esc(sub)}">${esc(sub)}</div>` : ''}
                    <div class="rr-mg-take-meta">${showFolder && take.folder ? chip(take.folder, ' rr-vo-rec-folder-chip') : ''}${chip(this._modelInfo(take.model).title, ' is-model')}${take.seconds ? chip(mgTime(take.seconds)) : ''}${take.seed !== null ? chip(`${this._t('seed')} ${take.seed}`) : ''}${take.ms ? chip(`${(take.ms / 1000).toFixed(1)} s`) : ''}${when ? chip(when) : ''}</div>
                </div>
                <span class="rr-mg-take-cover${take.cover ? ' has-art' : ''}" role="button" tabindex="0" title="${t(take.cover ? 'Album art: click to choose another picture, or drop one here' : 'Add album art: click to choose a picture (PNG, JPEG or WebP), or drop one here. OGG, FLAC and MP3 files carry it.')}">${take.cover ? `<img src="${take.cover.url}" alt="">` : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>'}${take.cover ? `<button class="rr-mg-take-cover-clear" title="${t('Remove the album art')}" aria-label="${t('Remove the album art')}"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : ''}</span>
                <div class="rr-mg-take-btns">
                    <button class="rr-mg-take-act" data-take-open="${esc(take.id)}" title="${t('Show in folder')}" aria-label="${t('Show in folder')}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></button>
                    <button class="rr-mg-take-act" data-take-rename="${esc(take.id)}" title="${t('Rename take')}" aria-label="${t('Rename take')}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
                    <button class="rr-mg-take-act" data-take-move="${esc(take.id)}" title="${t('Move to folder')}" aria-label="${t('Move to folder')}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></button>
                    <button class="rr-mg-take-remove" data-take-delete="${esc(take.id)}" title="${t('Remove this take')}" aria-label="${t('Remove this take')}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
                </div>
            </div>`;
        }).join('');
    }
    _renderTakes() {
        const folderSel = this.root && this.root.querySelector('.rr-mg-take-folder');
        if (folderSel) {
            const esc = rrEscapeHtml, t = s => esc(this._t(s));
            const folders = this._allTakeFolders();
            const inFolderCount = f => this.takes.filter(take => (take.folder || '') === f).length;
            const unsortedCount = inFolderCount('');
            const opts = [`<option value="__all__"${this.takeFolder === '__all__' ? ' selected' : ''}>${t('All folders')} (${this.takes.length})</option>`];
            if (unsortedCount || folders.length) opts.push(`<option value=""${this.takeFolder === '' ? ' selected' : ''}>${t('Unsorted')} (${unsortedCount})</option>`);
            for (const f of folders) opts.push(`<option value="${esc(f)}"${this.takeFolder === f ? ' selected' : ''}>${esc(f)} (${inFolderCount(f)})</option>`);
            opts.push(`<option value="__new__">+ ${t('New folder…')}</option>`);
            folderSel.innerHTML = opts.join('');
        }
        this._renderTakeRows();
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
        const take = this.takes[this.picked]; if (!take || !take.buffer) return null;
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
        const ticket = this._playTicket = (this._playTicket || 0) + 1;
        this._stop();
        const active = this.takes[this.picked];
        if (active && !active.buffer) {
            await this._ensureTakeBuffer(active);
            if (!this._shown || ticket !== this._playTicket) return;
        }
        const looped = this._loopedTake(); if (!looped) { this._status(this._t('Generate a take first.')); return; }
        const buffer = looped.buffer;
        this._audio = this._audio || new AudioContext();
        if (this._audio.state === 'suspended') await this._audio.resume().catch(() => {});
        if (!this._shown || ticket !== this._playTicket) return;
        let offset = from === undefined ? this.head : from;
        const limit = this.repeat && looped.loops ? looped.end : buffer.duration;
        if (!Number.isFinite(offset) || offset < 0) offset = 0;
        if (offset >= limit - 0.02) offset = this.repeat && looped.loops ? looped.start : 0;
        const node = this._audio.createBufferSource(); node.buffer = buffer;
        const speed = this.mix.speed || 1;
        node.playbackRate.value = speed;
        const autoGain = window.RRMusicDSP ? RRMusicDSP.autoLevelGain(buffer) : 1;
        const graph = window.RRMusicDSP ? RRMusicDSP.createLiveGraph(this._audio, this.mix, autoGain) : null;
        if (graph) { node.connect(graph.input); graph.output.connect(this._audio.destination); }
        else node.connect(this._audio.destination);
        // Repeat: a looping track goes round its loop (the intro once); any other, round the whole take.
        if (this.repeat) { node.loop = true; if (looped.loops) { node.loopStart = looped.start; node.loopEnd = looped.end; } }
        const playing = { node, graph, autoGain, speed, offset, startedAt: this._audio.currentTime, duration: buffer.duration, looped };
        node.onended = () => { if (this._playing === playing) { if (playing.graph) playing.graph.dispose(); this._playing = null; this.head = 0; this._drawOverlay(); } };
        node.start(0, offset);
        this._playing = playing;
        this.head = offset;
        this._drawOverlay();
        const raf = fn => ((this.root && this.root.ownerDocument && this.root.ownerDocument.defaultView) || window).requestAnimationFrame(fn);
        const tick = () => {
            if (this._playing !== playing) return;
            this.head = this._headAt(playing);
            this._drawOverlay();
            raf(tick);
        };
        raf(tick);
    }
    _stop() {
        const playing = this._playing; this._playing = null;
        if (!playing) return;
        try { playing.node.stop(); } catch (e) { /* stopped */ }
        if (playing.graph) playing.graph.dispose();
        this.head = this._headAt(playing);
        this._drawOverlay();
    }
    /** Where in the take a playing source is: accounts for live speed/pitch and loop wrap. */
    _headAt(playing) {
        const t = playing.offset + (this._audio.currentTime - playing.startedAt) * (playing.speed || 1), { looped } = playing;
        if (!playing.node.loop) return Math.min(playing.duration, t);
        if (!looped.loops) return t % playing.duration;
        if (t < looped.end) return t;
        return looped.start + (t - looped.start) % (looped.end - looped.start);
    }

    // ── The waveform ──────────────────────────────────────────────────────────
    _drawWave() {
        const canvas = this.root && this.root.querySelector('.rr-mg-wave'); if (!canvas) return;
        const view = (canvas.ownerDocument && canvas.ownerDocument.defaultView) || window;
        const box = canvas.getBoundingClientRect(), dpr = view.devicePixelRatio || 1;
        const cw = canvas.clientWidth || box.width, ch = canvas.clientHeight || box.height;
        const w = Math.max(120, Math.round(cw || 900)), h = Math.max(60, Math.round(ch || 110));
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); this._waveSize = cw;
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
        this._waveCache = { canvas: cache, w, h, dpr, buffer };
        this._drawOverlay();
    }
    _drawOverlay() {
        const canvas = this.root && this.root.querySelector('.rr-mg-wave'), cache = this._waveCache; if (!canvas || !cache) return;
        const buffer = this._playBuffer();
        if (cache.buffer !== buffer) { this._drawWave(); return; }
        const g = canvas.getContext('2d');
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.drawImage(cache.canvas, 0, 0);
        const time = this.root.querySelector('.rr-mg-time');
        if (!buffer) { if (time) time.textContent = ''; return; }
        g.setTransform(cache.dpr, 0, 0, cache.dpr, 0, 0);
        const css = getComputedStyle(this.root);
        if (this.loopMode === 'intro' && this._loopedTake().start > 0) {
            // The loop point: the opening before it plays once, shaded.
            const from = this._loopedTake().start;
            const lx = Math.round(from / buffer.duration * (cache.w - 1)) + 0.5;
            g.fillStyle = 'rgba(0, 0, 0, 0.35)'; g.fillRect(0, 0, lx, cache.h - 16);
            g.strokeStyle = css.getPropertyValue('--color-success').trim() || '#5c5'; g.lineWidth = 2; g.setLineDash([5, 3]);
            g.beginPath(); g.moveTo(lx, 0); g.lineTo(lx, cache.h - 16); g.stroke(); g.setLineDash([]);
            g.fillStyle = g.strokeStyle; g.beginPath(); g.moveTo(lx - 6, 0); g.lineTo(lx + 6, 0); g.lineTo(lx, 8); g.closePath(); g.fill();
            const label = this._t('Loop from here'); g.font = '11px sans-serif'; g.textAlign = 'left';
            const tw = g.measureText(label).width, tx = Math.min(lx + 8, cache.w - tw - 12);
            g.fillStyle = css.getPropertyValue('--color-bg-panel').trim() || '#222'; g.fillRect(tx - 4, 2, tw + 8, 16);
            g.fillStyle = css.getPropertyValue('--color-text').trim() || '#eee'; g.fillText(label, tx, 14);
        }
        if (typeof this._hoverSec === 'number' && Number.isFinite(this._hoverSec)) {
            const hx = Math.round(Math.min(1, Math.max(0, this._hoverSec / buffer.duration)) * (cache.w - 1)) + 0.5;
            g.save();
            g.strokeStyle = css.getPropertyValue('--color-text-muted').trim() || '#aaa';
            g.globalAlpha = 0.65; g.lineWidth = 1; g.setLineDash([3, 3]);
            g.beginPath(); g.moveTo(hx, 0); g.lineTo(hx, cache.h - 16); g.stroke();
            g.setLineDash([]);
            const label = mgTime(this._hoverSec);
            g.font = '10px sans-serif';
            const tw = g.measureText(label).width, bx = Math.min(Math.max(2, hx + 4), cache.w - tw - 8);
            g.globalAlpha = 0.88;
            g.fillStyle = css.getPropertyValue('--color-bg-panel').trim() || '#222'; g.fillRect(bx - 3, cache.h - 32, tw + 6, 14);
            g.fillStyle = css.getPropertyValue('--color-text').trim() || '#eee'; g.textAlign = 'left'; g.fillText(label, bx, cache.h - 22);
            g.restore();
        }
        const px = Math.round(Math.min(1, Math.max(0, this.head / buffer.duration)) * (cache.w - 1)) + 0.5;
        g.strokeStyle = css.getPropertyValue('--color-accent-bright').trim() || '#fff'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(px, 0); g.lineTo(px, cache.h - 16); g.stroke();
        if (time) time.textContent = `${mgTime(this.head)} / ${mgTime(buffer.duration)}`;
    }

    // ── Saving ────────────────────────────────────────────────────────────────
    async _save(anywhere) {
        const projectPath = this._requireProjectPath(); if (!projectPath) return;
        const take = this.takes[this.picked];
        if (take && !take.buffer) await this._ensureTakeBuffer(take);
        const rawLooped = this._loopedTake(); if (!rawLooped) { this._status(this._t('Generate a take first.')); return; }
        const looped = window.RRMusicDSP ? await RRMusicDSP.render(rawLooped, this.mix) : rawLooped;
        const buffer = looped.buffer, style = this._style(this.styleId);
        // The loop where the game reads it (FLAC and OGG comments, a WAV sampler chunk, MP3 TXXX frames). A loop from
        // the start needs none, but MP3 and OGG are made to meet themselves without a gap (`seamless`: AudioExport).
        const loop = looped.loops && looped.startSample > 0 ? { start: looped.startSample, length: looped.endSample - looped.startSample } : null;
        const name = sfxSafeFileName(this.name) || sfxSafeFileName(take && take.name) || sfxSafeFileName(style ? style.name : '') || 'Music';
        const exporter = window.RRAudioExport;
        let format = (exporter ? exporter.FORMATS : []).find(f => f.id === this.format) || { id: 'wav', extension: '.wav' }, data;
        try {
            let lame = null;
            if (format.id === 'mp3') lame = exporter.loadLame(typeof require === 'function' ? require : null);
            const cover = this._coverBytes(this.takes[this.picked]);
            try { data = await exporter.encode(buffer, format.id, this.quality, lame, loop, cover, { seamless: !!looped.loops }); }
            catch (e) { if (format.id !== 'ogg') throw e; format = exporter.FORMATS.find(f => f.id === 'wav'); data = await exporter.encode(buffer, 'wav', this.quality, null, loop); }
        } catch (error) { RRDialog.alert(`${this._t('Failed to encode:')} ${error.message}`, { title: this._dialogTitle(), kind: 'error' }); return; }
        const fs = require('fs'), path = require('path'), file = name + format.extension, dir = path.join(projectPath, 'audio', this.folder);
        const write = target => {
            try {
                fs.mkdirSync(path.dirname(target), { recursive: true });
                sfxWriteFileAtomicSync(fs, target, Buffer.from(data));
                const inProject = path.relative(projectPath, target);
                this._status(`${this._t('Saved:')} ${inProject.startsWith('..') ? target : inProject.split(path.sep).join('/')}`);
                window.RRAchievements?.earn('FORGE_MUSIC');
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
        const coverPath = this._takeCoverPath(take);
        if (!coverPath) return null;
        try { return { bytes: new Uint8Array(require('fs').readFileSync(coverPath)), mime: 'image/jpeg', width: take.cover.width, height: take.cover.height }; }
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
     * kept beside the take in its takes/ folder, and written into what Save to Project and Save As make (OGG, FLAC, MP3).
     */
    async _setCover(take, file) {
        if (!take) return;
        const fs = require('fs'), path = require('path');
        const oldPath = this._takeCoverPath(take);
        if (!file) {
            if (oldPath) { try { fs.rmSync(oldPath, { force: true }); } catch (_) {} }
            this._showCover(take, null); this._writeTakeList(); this._renderTakes(); this._status(this._t('Album art removed.')); return;
        }
        try {
            const bitmap = await createImageBitmap(file);
            const scale = Math.min(1, MG_COVER_MAX / Math.max(bitmap.width, bitmap.height));
            const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
            const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
            const g = canvas.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, width, height); g.drawImage(bitmap, 0, 0, width, height);
            bitmap.close && bitmap.close();
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const cleanAudio = this._cleanTakeFile(take.file);
            const relCover = cleanAudio ? cleanAudio.replace(/\.(flac|wav)$/i, '.jpg') : (take.id + '.jpg');
            const targetPath = this._takesDir(...relCover.split('/'));
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            sfxWriteFileAtomicSync(fs, targetPath, Buffer.from(bytes));
            if (oldPath && oldPath !== targetPath) { try { fs.rmSync(oldPath, { force: true }); } catch (_) {} }
            this._showCover(take, { file: relCover, width, height }, bytes);
            this._writeTakeList(); this._renderTakes();
            this._status(this._t('Album art set ({w} × {h}). Saved OGG, FLAC and MP3 files carry it; WAV has no place for it.', { w: width, h: height }));
        } catch (error) { console.error('[MusicGenerator] album art', error); this._status(this._t('That picture could not be read: {error}', { error: error.message })); }
    }

    // ── Kept pieces (Save Music, Open; the Steam Workshop's Music) ─────────────
    /** The chosen take's settings as a piece keeps them; `audio` names its FLAC in audio/. */
    designRecipe(take = this.takes[this.picked]) {
        const model = take ? take.model : this.model;
        const coverName = take && take.cover ? (MG_COVER_NAME.test(take.cover.file) ? take.cover.file : take.id + '.jpg') : '';
        return mgCleanRecipe({ model, prompt: take ? take.prompt : this.prompt, lyrics: this.lyrics, instrumental: this.instrumental, vocals: this.vocals,
            seconds: this.seconds, bpm: this.bpm === '' ? null : this.bpm, keyscale: this.keyscale, seed: take ? take.seed : null, loopMode: this.loopMode,
            tune: this.tune[model] || {}, audio: take ? take.id + '.flac' : '', cover: coverName,
            coverSize: take && take.cover ? { width: take.cover.width, height: take.cover.height } : null });
    }
    /** The piece's picture: the take's waveform, the accent's note over it. */
    async _designPicture(take) {
        const size = 256, canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
        const g = canvas.getContext('2d');
        const coverPath = this._takeCoverPath(take);
        if (take.cover && coverPath) {
            // The album art, filling the square (cut to its middle).
            const bitmap = await createImageBitmap(new Blob([require('fs').readFileSync(coverPath)], { type: 'image/jpeg' }));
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
        if (!take.buffer) await this._ensureTakeBuffer(take);
        if (!take.buffer) { this._status(this._t('Generate a take first.')); return false; }
        const t = (s, v) => this._t(s, v), fs = require('fs'), path = require('path');
        let name = RRForgeDesigns.folderName(this.name);
        if (!name) {
            const style = this._style(this.styleId);
            name = RRForgeDesigns.folderName(await RRDialog.prompt(this._t('Name this music:'), { title: this._t('Save Music'), value: take.name || (style ? this._t(style.name) : this._t('MyTrack')) }));
            if (!name) return false;
            this.name = name; const input = this.root && this.root.querySelector('.rr-mg-name'); if (input) input.value = name;
            this._saveConfig();
        }
        const group = this.designGroup || '', recipe = this.designRecipe(take);
        try {
            // The track as Save to Project makes it (the loop cut, Mix & Effects baked in, loop points and album art written in),
            // lossless, under a name of its own: what is kept never changes, and a piece saved again gets a new file.
            const rawLooped = this._loopedTake();
            const looped = window.RRMusicDSP ? await RRMusicDSP.render(rawLooped, this.mix) : rawLooped;
            const stem = take.id.slice(0, 26) + '-' + Date.now().toString(36);
            recipe.audio = stem + '.flac';
            recipe.track = looped.loops ? { loops: true, start: looped.startSample, end: looped.endSample } : { loops: false, start: 0, end: looped.buffer.length };
            const loop = looped.loops && looped.startSample > 0 ? { start: looped.startSample, length: looped.endSample - looped.startSample } : null;
            const bytes = Buffer.from(await RRAudioExport.encodeOffThread(looped.buffer, 'flac', loop, this._coverBytes(take)));
            fs.mkdirSync(this._dir('audio'), { recursive: true });
            sfxWriteFileAtomicSync(fs, this._dir('audio', recipe.audio), bytes);
            const coverSrc = this._takeCoverPath(take);
            if (recipe.cover && coverSrc && fs.existsSync(coverSrc)) { recipe.cover = stem + '.jpg'; fs.copyFileSync(coverSrc, this._dir('audio', recipe.cover)); }
            else recipe.cover = '';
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
                if (r.track) {
                    this.mix = this._cleanMix({});
                    note += ' ' + this._t('This is the track as it was made. Generate makes a new one from the same description.');
                }
                let index = this.takes.findIndex(take => take.id === id);
                if (index < 0) {
                    const bytes = fs.readFileSync(file);
                    this._audio = this._audio || new AudioContext();
                    const buffer = await this._audio.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
                    const num = this.takes.reduce((m, t) => Math.max(m, t.num || 0), 0) + 1;
                    const take = { id, num, file: '', name, folder: '', buffer, model: r.model || this.model, prompt: r.prompt, seed: r.seed, seconds: buffer.duration, ms: 0, backend: '', createdAt: Date.now(), finished: r.track, _usedAt: ++this._bufferClock };
                    const art = r.cover && this._dir('audio', r.cover);
                    if (art && fs.existsSync(art)) {
                        const cover = id + '.jpg', artBytes = fs.readFileSync(art);
                        fs.mkdirSync(this._dir('takes'), { recursive: true }); fs.writeFileSync(this._dir('takes', cover), artBytes);
                        this._showCover(take, { file: cover, width: r.coverSize ? r.coverSize.width : 0, height: r.coverSize ? r.coverSize.height : 0 }, artBytes);
                    }
                    this.takes.unshift(take);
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
