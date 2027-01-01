/**
 * SoundEffectGenerator - Forge tool for procedural SFX (sfxr-style + Web Audio).
 *
 * A sound is one to four layers played together, each with its own params, seed and start delay. One layer's
 * synthesis graph (built fresh per render; Play plays the rendered buffer, the same one Bake & Save writes):
 *
 *   main source (osc | pulse | noise white/pink/brown | karplus-strong)
 *        ▲ vibratoLFO  ▲ FM modulator      ┃
 *                              subOsc (sine, optional)   noise mix
 *                                      ┃
 *                                   mixer
 *                                      ┃
 *                                 highpass
 *                                      ┃
 *                              lowpass (Q, sweep)
 *                                      ┃
 *                        distortion shaper → bit crusher
 *                                      ┃
 *                              env gain (ADSR)
 *                                      ┃
 *                 tremoloGain ← tremoloLFO (sine/triangle/square/saw)
 *                                      ┃
 *                              echo (delay ⟲ feedback)
 *                              ┌───────┴───────┐
 *                           dryGain        convolver → wetGain
 *                              └───────┬───────┘
 *                                 destination
 *
 * The mix is brought to the loudness its Volume asks for (sfxLevel), and Loop cuts a seamless loop from the first layer's
 * sustain (sfxMakeLoop).
 */

// ─── Seeded randomness ──────────────────────────────────────────────────────
// Noise, the pluck's excitation and the reverb's impulse are drawn from one
// stream seeded by the sound's seed (mulberry32), so a sound plays, exports and
// opens from a saved design the same every time. A new seed is rolled by Randomize.
function sfxRandom(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function sfxNewSeed() { return Math.floor(Math.random() * 4294967296) >>> 0; }

// ─── Karplus-Strong string synthesis ────────────────────────────────────────
// Pre-generates the KS output into an AudioBuffer. Pitch envelope and slide
// are applied via BufferSource.playbackRate so the frequency stays correct.
function generateKarplusStrong(ctx, p, noiseDuration, rand = Math.random) {
    const sampleRate = ctx.sampleRate;
    const freq = Math.max(20, Math.min(4000, p.baseFreq));
    // Upward pitch slides / peaks play the buffer faster than 1x: scale allocation so the string doesn't cut out early.
    const peakRate = Math.max(
        1,
        Math.pow(2, Math.max(0, p.pitchPeak || 0) / 12),
        Math.pow(2, Math.max(0, p.freqSlide || 0))
    ) + ((p.vibratoDepth || 0) > 0.1 ? (p.vibratoDepth / Math.max(1, freq)) * 0.5 : 0);
    const needed = peakRate > 1 ? Math.min(noiseDuration * peakRate + 0.5, 30) : Math.min(noiseDuration + 0.5, 10);
    const bufSize = Math.ceil(sampleRate * needed);
    const delayLen = Math.max(2, Math.round(sampleRate / freq));
    const dampening = Math.max(0.9, Math.min(0.9999, p.ksDampening !== undefined ? p.ksDampening : 0.995));
    const hardness = Math.max(0, Math.min(1, p.distortion || 0));

    // Excitation: noise buffer, smoothed for mellow pluck or raw for bright/clicky.
    const ring = new Float32Array(delayLen);
    for (let i = 0; i < delayLen; i++) ring[i] = rand() * 2 - 1;
    const smoothPasses = Math.round((1 - hardness) * 4);
    for (let pass = 0; pass < smoothPasses; pass++) {
        for (let i = 1; i < delayLen; i++) ring[i] = (ring[i] + ring[i - 1]) * 0.5;
    }

    const audioBuf = ctx.createBuffer(1, bufSize, sampleRate);
    const data = audioBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
        const idx = i % delayLen;
        const nextIdx = (i + 1) % delayLen;
        data[i] = ring[idx];
        ring[idx] = (ring[idx] + ring[nextIdx]) * 0.5 * dampening;
    }
    return audioBuf;
}

// ─── Archetype seeds ─────────────────────────────────────────────────────────
// lockedParams: params the Randomize button will NOT jitter for this archetype.
const ARCHETYPES = [
    {
        id: 'custom', name: 'Custom', category: 'Starter',
        description: 'Blank slate — every slider at neutral position.',
        lockedParams: [],
        params: {
            waveform: 'square',
            attack: 0.01, decay: 0.05, sustain: 0.10, release: 0.10, sustainLevel: 0.7,
            baseFreq: 440, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 8000, lowpassEnd: 8000, lowpassQ: 1, highpassFreq: 0,
            distortion: 0, volume: 0.5,
            noiseMix: 0, reverb: 0.15, reverbDecay: 1.5
        }
    },
    {
        id: 'pickup', name: 'Pickup', category: 'Pickups & Rewards',
        description: 'Bright coin-grab. Quick, high, with a pitch lift.',
        lockedParams: ['waveform', 'attack', 'decay'],
        params: {
            waveform: 'square',
            attack: 0.002, decay: 0.04, sustain: 0.05, release: 0.10, sustainLevel: 0.6,
            baseFreq: 880, freqSlide: 0.6,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 6,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 10000, lowpassEnd: 10000, lowpassQ: 1, highpassFreq: 200,
            distortion: 0, volume: 0.45,
            noiseMix: 0, reverb: 0.1, reverbDecay: 1.0
        }
    },
    {
        id: 'laser', name: 'Laser/Shoot', category: 'Weapons & Sci-Fi',
        description: 'Sawtooth zap with downward pitch slide.',
        lockedParams: ['waveform'],
        params: {
            waveform: 'sawtooth',
            attack: 0.002, decay: 0.03, sustain: 0.05, release: 0.08, sustainLevel: 0.5,
            baseFreq: 1200, freqSlide: -0.7,
            pitchPeak: 6, pitchDecayTime: 0.03,
            vibratoDepth: 0, vibratoRate: 6,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 8000, lowpassEnd: 3000, lowpassQ: 3, highpassFreq: 200,
            distortion: 0.1, volume: 0.4,
            noiseMix: 0.05, reverb: 0.1, reverbDecay: 0.8
        }
    },
    {
        id: 'explosion', name: 'Explosion', category: 'Combat',
        description: 'Noise burst with a slow filter sweep down.',
        lockedParams: ['waveform', 'highpassFreq'],
        params: {
            waveform: 'noise',
            attack: 0.005, decay: 0.1, sustain: 0.2, release: 0.5, sustainLevel: 0.5,
            baseFreq: 100, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 4000, lowpassEnd: 400, lowpassQ: 1, highpassFreq: 30,
            distortion: 0.3, volume: 0.55,
            noiseMix: 0, reverb: 0.3, reverbDecay: 2.0
        }
    },
    {
        id: 'powerup', name: 'Powerup', category: 'Pickups & Rewards',
        description: 'Bright rising chirp.',
        lockedParams: ['waveform'],
        params: {
            waveform: 'square',
            attack: 0.005, decay: 0.05, sustain: 0.15, release: 0.15, sustainLevel: 0.7,
            baseFreq: 440, freqSlide: 0.8,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 4, vibratoRate: 12,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0.2, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 10000, lowpassEnd: 10000, lowpassQ: 1, highpassFreq: 200,
            distortion: 0, volume: 0.45,
            noiseMix: 0, reverb: 0.2, reverbDecay: 1.2
        }
    },
    {
        id: 'hit', name: 'Hit/Hurt', category: 'Combat',
        description: 'Short noisy thump with a sharp pitch drop.',
        lockedParams: ['waveform', 'attack'],
        params: {
            waveform: 'noise',
            attack: 0.001, decay: 0.02, sustain: 0.02, release: 0.08, sustainLevel: 0.6,
            baseFreq: 300, freqSlide: -0.3,
            pitchPeak: 8, pitchDecayTime: 0.04,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0.3, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 3000, lowpassEnd: 800, lowpassQ: 1, highpassFreq: 80,
            distortion: 0.2, volume: 0.5,
            noiseMix: 0, reverb: 0.1, reverbDecay: 0.8
        }
    },
    {
        id: 'jump', name: 'Jump', category: 'Movement',
        description: 'Quick square chirp with upward pitch.',
        lockedParams: ['waveform'],
        params: {
            waveform: 'square',
            attack: 0.005, decay: 0.04, sustain: 0.08, release: 0.10, sustainLevel: 0.6,
            baseFreq: 220, freqSlide: 0.5,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 6,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.35,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 6000, lowpassEnd: 6000, lowpassQ: 1, highpassFreq: 100,
            distortion: 0, volume: 0.4,
            noiseMix: 0, reverb: 0.08, reverbDecay: 0.8
        }
    },
    {
        id: 'blip', name: 'Blip/Select', category: 'Interface',
        description: 'Short menu beep.',
        lockedParams: ['waveform', 'attack', 'decay'],
        params: {
            waveform: 'sine',
            attack: 0.002, decay: 0.02, sustain: 0.03, release: 0.05, sustainLevel: 0.7,
            baseFreq: 660, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 10000, lowpassEnd: 10000, lowpassQ: 1, highpassFreq: 100,
            distortion: 0, volume: 0.4,
            noiseMix: 0, reverb: 0.08, reverbDecay: 0.6
        }
    },
        {
        id: 'sword-swing', name: 'Sword Swing', category: 'Combat',
        description: 'Whoosh slash through air.',
        lockedParams: ['waveform', 'highpassFreq'],
        params: {
            waveform: 'noise',
            attack: 0.005, decay: 0.06, sustain: 0.08, release: 0.18, sustainLevel: 0.35,
            baseFreq: 800, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0.15, tremoloRate: 20,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 5000, lowpassEnd: 600, lowpassQ: 1, highpassFreq: 200,
            distortion: 0.05, volume: 0.5,
            noiseMix: 0, reverb: 0.05, reverbDecay: 0.6
        }
    },
    {
        id: 'sword-hit', name: 'Sword Hit', category: 'Combat',
        description: 'Metallic impact clang.',
        lockedParams: ['waveform', 'attack'],
        params: {
            waveform: 'square',
            attack: 0.001, decay: 0.04, sustain: 0.0, release: 0.35, sustainLevel: 0.15,
            baseFreq: 280, freqSlide: -0.2,
            pitchPeak: 5, pitchDecayTime: 0.04,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0.2, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 3500, lowpassEnd: 700, lowpassQ: 3.5, highpassFreq: 80,
            distortion: 0.45, volume: 0.55,
            noiseMix: 0.35, reverb: 0.15, reverbDecay: 1.0
        }
    },
    {
        id: 'footstep', name: 'Footstep', category: 'Movement',
        description: 'Soft low thud on the ground.',
        lockedParams: ['waveform', 'attack', 'highpassFreq'],
        params: {
            waveform: 'noise',
            attack: 0.001, decay: 0.04, sustain: 0.01, release: 0.10, sustainLevel: 0.3,
            baseFreq: 120, freqSlide: -0.2,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0.5, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 800, lowpassEnd: 250, lowpassQ: 1, highpassFreq: 20,
            distortion: 0.05, volume: 0.4,
            noiseMix: 0, reverb: 0.05, reverbDecay: 0.5
        }
    },
    {
        id: 'door', name: 'Door Open', category: 'Doors & Machines',
        description: 'Creaky door with a low rumble.',
        lockedParams: ['waveform'],
        params: {
            waveform: 'noise',
            attack: 0.04, decay: 0.12, sustain: 0.3, release: 0.25, sustainLevel: 0.3,
            baseFreq: 180, freqSlide: 0.25,
            pitchPeak: -4, pitchDecayTime: 0.2,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0.25, tremoloRate: 9,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 1500, lowpassEnd: 400, lowpassQ: 2, highpassFreq: 60,
            distortion: 0.15, volume: 0.4,
            noiseMix: 0, reverb: 0.2, reverbDecay: 1.2
        }
    },
    {
        id: 'level-up', name: 'Level Up', category: 'Pickups & Rewards',
        description: 'Triumphant ascending chirp.',
        lockedParams: ['waveform', 'attack'],
        params: {
            waveform: 'square',
            attack: 0.005, decay: 0.07, sustain: 0.2, release: 0.4, sustainLevel: 0.65,
            baseFreq: 330, freqSlide: 0.9,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 4, vibratoRate: 11,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0.3, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 10000, lowpassEnd: 10000, lowpassQ: 1, highpassFreq: 100,
            distortion: 0.05, volume: 0.5,
            noiseMix: 0, reverb: 0.35, reverbDecay: 2.0
        }
    },
    {
        id: 'chest-open', name: 'Chest Open', category: 'Pickups & Rewards',
        description: 'Magical sparkle and shimmer.',
        lockedParams: ['waveform', 'attack'],
        params: {
            waveform: 'sine',
            attack: 0.005, decay: 0.14, sustain: 0.12, release: 0.55, sustainLevel: 0.4,
            baseFreq: 660, freqSlide: 0.5,
            pitchPeak: 5, pitchDecayTime: 0.1,
            vibratoDepth: 5, vibratoRate: 12,
            tremoloDepth: 0.2, tremoloRate: 16,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: 12, ksDampening: 0.995,
            lowpassFreq: 10000, lowpassEnd: 8000, lowpassQ: 1, highpassFreq: 200,
            distortion: 0, volume: 0.42,
            noiseMix: 0.1, reverb: 0.4, reverbDecay: 1.8
        }
    },
    {
        id: 'menu-open', name: 'Menu Open', category: 'Interface',
        description: 'Soft UI panel whoosh.',
        lockedParams: ['waveform', 'attack', 'decay'],
        params: {
            waveform: 'sine',
            attack: 0.008, decay: 0.05, sustain: 0.05, release: 0.18, sustainLevel: 0.5,
            baseFreq: 880, freqSlide: -0.25,
            pitchPeak: 9, pitchDecayTime: 0.07,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 8000, lowpassEnd: 3500, lowpassQ: 1, highpassFreq: 250,
            distortion: 0, volume: 0.35,
            noiseMix: 0.05, reverb: 0.15, reverbDecay: 0.8
        }
    },
    {
        id: 'cursor', name: 'Cursor Move', category: 'Interface',
        description: 'Tiny tick for menu navigation.',
        lockedParams: ['waveform', 'attack', 'decay', 'sustain', 'release'],
        params: {
            waveform: 'square',
            attack: 0.001, decay: 0.01, sustain: 0.01, release: 0.03, sustainLevel: 0.5,
            baseFreq: 800, freqSlide: 0.1,
            pitchPeak: 2, pitchDecayTime: 0.02,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 6000, lowpassEnd: 6000, lowpassQ: 1, highpassFreq: 300,
            distortion: 0.05, volume: 0.3,
            noiseMix: 0, reverb: 0.05, reverbDecay: 0.5
        }
    },
    {
        id: 'magic-fire', name: 'Magic Fire', category: 'Magic',
        description: 'Fiery crackle burst.',
        lockedParams: ['waveform'],
        params: {
            waveform: 'noise',
            attack: 0.008, decay: 0.1, sustain: 0.2, release: 0.45, sustainLevel: 0.5,
            baseFreq: 300, freqSlide: -0.25,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0.3, tremoloRate: 16,
            squareDuty: 0.5,
            subOscLevel: 0.2, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 3000, lowpassEnd: 700, lowpassQ: 1.5, highpassFreq: 80,
            distortion: 0.35, volume: 0.5,
            noiseMix: 0, reverb: 0.2, reverbDecay: 1.0
        }
    },
    {
        id: 'magic-ice', name: 'Magic Ice', category: 'Magic',
        description: 'Crystalline frozen shimmer.',
        lockedParams: ['waveform', 'distortion'],
        params: {
            waveform: 'sine',
            attack: 0.005, decay: 0.15, sustain: 0.12, release: 0.65, sustainLevel: 0.3,
            baseFreq: 1200, freqSlide: 0.1,
            pitchPeak: 4, pitchDecayTime: 0.12,
            vibratoDepth: 2, vibratoRate: 15,
            tremoloDepth: 0.1, tremoloRate: 8,
            squareDuty: 0.5,
            subOscLevel: 0.2, subOscDetune: 12, ksDampening: 0.995,
            lowpassFreq: 8000, lowpassEnd: 2500, lowpassQ: 5, highpassFreq: 350,
            distortion: 0, volume: 0.4,
            noiseMix: 0.15, reverb: 0.5, reverbDecay: 2.5
        }
    },
    {
        id: 'magic-thunder', name: 'Magic Thunder', category: 'Magic',
        description: 'Sharp electric crack and rumble.',
        lockedParams: ['waveform', 'attack'],
        params: {
            waveform: 'noise',
            attack: 0.001, decay: 0.05, sustain: 0.1, release: 0.55, sustainLevel: 0.4,
            baseFreq: 400, freqSlide: -0.55,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0.4, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 8000, lowpassEnd: 900, lowpassQ: 1, highpassFreq: 150,
            distortion: 0.5, volume: 0.6,
            noiseMix: 0, reverb: 0.3, reverbDecay: 1.5
        }
    },
    {
        id: 'magic-heal', name: 'Magic Heal', category: 'Magic',
        description: 'Warm, gentle sparkle.',
        lockedParams: ['waveform', 'distortion'],
        params: {
            waveform: 'sine',
            attack: 0.05, decay: 0.2, sustain: 0.3, release: 0.85, sustainLevel: 0.5,
            baseFreq: 528, freqSlide: 0.2,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 3, vibratoRate: 5,
            tremoloDepth: 0.12, tremoloRate: 3,
            squareDuty: 0.5,
            subOscLevel: 0.3, subOscDetune: 12, ksDampening: 0.995,
            lowpassFreq: 6000, lowpassEnd: 2800, lowpassQ: 2, highpassFreq: 80,
            distortion: 0, volume: 0.4,
            noiseMix: 0.05, reverb: 0.6, reverbDecay: 3.0
        }
    },
    {
        id: 'error', name: 'Error / Buzzer', category: 'Interface',
        description: 'Harsh buzz for invalid action.',
        lockedParams: ['waveform', 'sustain', 'sustainLevel'],
        params: {
            waveform: 'square',
            attack: 0.001, decay: 0.02, sustain: 0.18, release: 0.08, sustainLevel: 0.85,
            baseFreq: 180, freqSlide: -0.08,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0.55, tremoloRate: 22,
            squareDuty: 0.2,
            subOscLevel: 0.3, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 1500, lowpassEnd: 900, lowpassQ: 1, highpassFreq: 60,
            distortion: 0.5, volume: 0.5,
            noiseMix: 0, reverb: 0.05, reverbDecay: 0.5
        }
    },
    // ── Instruments ───────────────────────────────────────────────────────────
    {
        id: 'inst-piano', name: 'Piano', category: 'Instrument',
        description: 'Soft sine with gentle decay + filter close.',
        lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak'],
        params: {
            waveform: 'sine',
            attack: 0.005, decay: 0.25, sustain: 0.05, release: 0.4, sustainLevel: 0.4,
            baseFreq: 261.63, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0.1, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 4000, lowpassEnd: 1200, lowpassQ: 1, highpassFreq: 40,
            distortion: 0.05, volume: 0.4,
            noiseMix: 0.1, reverb: 0.25, reverbDecay: 1.8
        }
    },
    {
        id: 'inst-bass', name: 'Bass', category: 'Instrument',
        description: 'Sawtooth with tight lowpass + slight grit.',
        lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak'],
        params: {
            waveform: 'sawtooth',
            attack: 0.005, decay: 0.05, sustain: 0.25, release: 0.15, sustainLevel: 0.7,
            baseFreq: 87.31, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 600, lowpassEnd: 350, lowpassQ: 1, highpassFreq: 30,
            distortion: 0.15, volume: 0.5,
            noiseMix: 0.05, reverb: 0.1, reverbDecay: 0.8
        }
    },
    {
        id: 'inst-pluck', name: 'Pluck', category: 'Instrument',
        description: 'Sharp transient + fast decay (harp / guitar).',
        lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak'],
        params: {
            waveform: 'triangle',
            attack: 0.002, decay: 0.12, sustain: 0.04, release: 0.15, sustainLevel: 0.25,
            baseFreq: 220, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 4,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 6000, lowpassEnd: 2000, lowpassQ: 1, highpassFreq: 80,
            distortion: 0.1, volume: 0.45,
            noiseMix: 0.15, reverb: 0.2, reverbDecay: 1.2
        }
    },
    {
        id: 'inst-ks-pluck', name: 'KS Pluck', category: 'Instrument',
        description: 'Physically modelled plucked string (Karplus-Strong).',
        lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak', 'subOscLevel'],
        params: {
            waveform: 'karplus',
            attack: 0.001, decay: 0.1, sustain: 0.02, release: 0.3, sustainLevel: 0.2,
            baseFreq: 220, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.997,
            lowpassFreq: 8000, lowpassEnd: 4000, lowpassQ: 1, highpassFreq: 60,
            distortion: 0.1, volume: 0.5,
            noiseMix: 0, reverb: 0.2, reverbDecay: 1.5
        }
    },
    {
        id: 'inst-pad', name: 'Pad', category: 'Instrument',
        description: 'Slow attack, lush reverb — atmospheric backdrop.',
        lockedParams: ['waveform', 'baseFreq'],
        params: {
            waveform: 'triangle',
            attack: 0.3, decay: 0.3, sustain: 0.4, release: 1.0, sustainLevel: 0.5,
            baseFreq: 220, freqSlide: 0.03,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 1.5, vibratoRate: 3,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0.2, subOscDetune: 7, ksDampening: 0.995,
            lowpassFreq: 3000, lowpassEnd: 4500, lowpassQ: 1, highpassFreq: 100,
            distortion: 0, volume: 0.35,
            noiseMix: 0.05, reverb: 0.6, reverbDecay: 3.5
        }
    },
    {
        id: 'inst-bell', name: 'Bell', category: 'Instrument',
        description: 'Pure sine, immediate attack, long ringing decay.',
        lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak'],
        params: {
            waveform: 'sine',
            attack: 0.001, decay: 0.5, sustain: 0.1, release: 0.8, sustainLevel: 0.2,
            baseFreq: 523.25, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 0, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 6000, lowpassEnd: 1500, lowpassQ: 1, highpassFreq: 100,
            distortion: 0, volume: 0.4,
            noiseMix: 0, reverb: 0.5, reverbDecay: 2.5
        }
    },
    {
        id: 'inst-strings', name: 'Strings', category: 'Instrument',
        description: 'Sawtooth with slow attack, vibrato, reverb — string section.',
        lockedParams: ['waveform', 'baseFreq'],
        params: {
            waveform: 'sawtooth',
            attack: 0.15, decay: 0.1, sustain: 0.4, release: 0.5, sustainLevel: 0.7,
            baseFreq: 220, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.1,
            vibratoDepth: 4, vibratoRate: 6,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.5,
            subOscLevel: 0, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 2500, lowpassEnd: 3500, lowpassQ: 1, highpassFreq: 80,
            distortion: 0, volume: 0.4,
            noiseMix: 0.05, reverb: 0.45, reverbDecay: 2.2
        }
    },
    {
        id: 'inst-brass', name: 'Brass', category: 'Instrument',
        description: 'Square with medium attack + filter sweep open.',
        lockedParams: ['waveform', 'baseFreq'],
        params: {
            waveform: 'square',
            attack: 0.04, decay: 0.1, sustain: 0.3, release: 0.2, sustainLevel: 0.7,
            baseFreq: 220, freqSlide: 0,
            pitchPeak: 0, pitchDecayTime: 0.05,
            vibratoDepth: 2, vibratoRate: 5,
            tremoloDepth: 0, tremoloRate: 5,
            squareDuty: 0.4,
            subOscLevel: 0.1, subOscDetune: -12, ksDampening: 0.995,
            lowpassFreq: 1500, lowpassEnd: 3500, lowpassQ: 1, highpassFreq: 100,
            distortion: 0.1, volume: 0.4,
            noiseMix: 0.05, reverb: 0.3, reverbDecay: 1.5
        }
    },
    // ── The sounds added with layers, FM, noise colours, echo and loops ───────
    // Each lists only what differs from SFX_BASE; `layers` are further sounds played with the first one (their
    // `delay` is when each starts), and `loop` bakes a seamless loop of the first layer's sustain.

    // Interface
    { id: 'ui-confirm', name: 'Confirm', category: 'Interface',
        params: { waveform: 'sine', baseFreq: 660, attack: 0.002, decay: 0.03, sustain: 0.03, release: 0.08, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 150, reverb: 0.1, volume: 0.4 },
        layers: [{ waveform: 'sine', baseFreq: 990, delay: 0.07, attack: 0.002, decay: 0.03, sustain: 0.03, release: 0.18, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 150, reverb: 0.1, volume: 0.4 }] },
    { id: 'ui-cancel', name: 'Cancel', category: 'Interface',
        params: { waveform: 'sine', baseFreq: 520, attack: 0.002, decay: 0.03, sustain: 0.03, release: 0.08, lowpassFreq: 7000, lowpassEnd: 7000, highpassFreq: 150, reverb: 0.1, volume: 0.4 },
        layers: [{ waveform: 'sine', baseFreq: 390, delay: 0.07, attack: 0.002, decay: 0.03, sustain: 0.03, release: 0.18, lowpassFreq: 7000, lowpassEnd: 5000, highpassFreq: 150, reverb: 0.1, volume: 0.4 }] },
    { id: 'ui-menu-close', name: 'Menu Close', category: 'Interface',
        params: { waveform: 'sine', baseFreq: 520, freqSlide: -0.5, pitchPeak: 5, pitchDecayTime: 0.05, attack: 0.005, decay: 0.05, sustain: 0.03, release: 0.14, sustainLevel: 0.5, lowpassFreq: 6000, lowpassEnd: 2000, highpassFreq: 200, noiseMix: 0.05, reverb: 0.12, reverbDecay: 0.8, volume: 0.35 } },
    { id: 'ui-click', name: 'Click', category: 'Interface',
        params: { waveform: 'noise', attack: 0.001, decay: 0.008, sustain: 0, release: 0.02, sustainLevel: 0.3, lowpassFreq: 9000, lowpassEnd: 5000, highpassFreq: 1800, reverb: 0, volume: 0.45 } },
    { id: 'ui-toggle', name: 'Switch Toggle', category: 'Interface',
        params: { waveform: 'square', baseFreq: 1400, pitchPeak: -12, pitchDecayTime: 0.02, attack: 0.001, decay: 0.012, sustain: 0.005, release: 0.03, sustainLevel: 0.5, lowpassFreq: 7000, lowpassEnd: 7000, highpassFreq: 400, reverb: 0.05, reverbDecay: 0.4, volume: 0.3 } },
    { id: 'ui-text', name: 'Text Blip', category: 'Interface',
        params: { waveform: 'square', baseFreq: 1050, squareDuty: 0.3, attack: 0.001, decay: 0.012, sustain: 0.008, release: 0.02, sustainLevel: 0.6, lowpassFreq: 5000, lowpassEnd: 5000, highpassFreq: 300, reverb: 0, volume: 0.25 } },
    { id: 'ui-notify', name: 'Notification', category: 'Interface',
        params: { waveform: 'sine', baseFreq: 880, fmDepth: 1.5, fmRatio: 3.5, attack: 0.002, decay: 0.2, sustain: 0.02, release: 0.5, sustainLevel: 0.25, lowpassFreq: 9000, lowpassEnd: 4000, highpassFreq: 200, reverb: 0.35, reverbDecay: 1.6, volume: 0.35 },
        layers: [{ waveform: 'sine', baseFreq: 1175, delay: 0.14, fmDepth: 1.5, fmRatio: 3.5, attack: 0.002, decay: 0.2, sustain: 0.02, release: 0.6, sustainLevel: 0.25, lowpassFreq: 9000, lowpassEnd: 4000, highpassFreq: 200, reverb: 0.35, reverbDecay: 1.6, volume: 0.35 }] },
    { id: 'ui-save', name: 'Save Chime', category: 'Interface',
        params: { waveform: 'triangle', baseFreq: 523.25, attack: 0.003, decay: 0.08, sustain: 0.03, release: 0.3, sustainLevel: 0.4, lowpassFreq: 8000, lowpassEnd: 5000, highpassFreq: 150, reverb: 0.35, reverbDecay: 1.5, volume: 0.35 },
        layers: [
            { waveform: 'triangle', baseFreq: 659.25, delay: 0.09, attack: 0.003, decay: 0.08, sustain: 0.03, release: 0.3, sustainLevel: 0.4, lowpassFreq: 8000, lowpassEnd: 5000, highpassFreq: 150, reverb: 0.35, reverbDecay: 1.5, volume: 0.35 },
            { waveform: 'triangle', baseFreq: 783.99, delay: 0.18, attack: 0.003, decay: 0.1, sustain: 0.05, release: 0.55, sustainLevel: 0.4, lowpassFreq: 8000, lowpassEnd: 5000, highpassFreq: 150, reverb: 0.35, reverbDecay: 1.5, volume: 0.35 }
        ] },

    // Pickups & Rewards
    { id: 'coin', name: 'Coin', category: 'Pickups & Rewards',
        params: { waveform: 'square', baseFreq: 988, attack: 0.001, decay: 0.03, sustain: 0.03, release: 0.05, sustainLevel: 0.6, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 300, reverb: 0.1, reverbDecay: 0.8, volume: 0.3 },
        layers: [{ waveform: 'square', baseFreq: 1319, delay: 0.07, attack: 0.001, decay: 0.05, sustain: 0.04, release: 0.32, sustainLevel: 0.5, lowpassFreq: 9000, lowpassEnd: 6000, highpassFreq: 300, reverb: 0.1, reverbDecay: 0.8, volume: 0.3 }] },
    { id: 'gem', name: 'Gem', category: 'Pickups & Rewards',
        params: { waveform: 'sine', baseFreq: 1568, pitchPeak: 12, pitchDecayTime: 0.04, fmDepth: 2, fmRatio: 2.76, attack: 0.002, decay: 0.15, sustain: 0.03, release: 0.6, sustainLevel: 0.25, tremoloDepth: 0.2, tremoloRate: 18, lowpassFreq: 12000, lowpassEnd: 6000, highpassFreq: 400, echoMix: 0.25, echoTime: 0.11, echoFeedback: 0.4, reverb: 0.5, reverbDecay: 2, volume: 0.35 } },
    { id: 'key', name: 'Key Jingle', category: 'Pickups & Rewards',
        params: { waveform: 'square', baseFreq: 2400, fmDepth: 1.2, fmRatio: 1.41, attack: 0.001, decay: 0.04, sustain: 0, release: 0.12, sustainLevel: 0.3, lowpassFreq: 12000, lowpassEnd: 7000, highpassFreq: 1500, reverb: 0.2, reverbDecay: 1, volume: 0.25 },
        layers: [
            { waveform: 'square', baseFreq: 3100, delay: 0.06, fmDepth: 1.2, fmRatio: 1.41, attack: 0.001, decay: 0.04, sustain: 0, release: 0.12, sustainLevel: 0.3, lowpassFreq: 12000, lowpassEnd: 7000, highpassFreq: 1500, reverb: 0.2, reverbDecay: 1, volume: 0.25 },
            { waveform: 'square', baseFreq: 2700, delay: 0.13, fmDepth: 1.2, fmRatio: 1.41, attack: 0.001, decay: 0.05, sustain: 0, release: 0.2, sustainLevel: 0.3, lowpassFreq: 12000, lowpassEnd: 7000, highpassFreq: 1500, reverb: 0.2, reverbDecay: 1, volume: 0.25 }
        ] },
    { id: 'item-get', name: 'Item Get', category: 'Pickups & Rewards',
        params: { waveform: 'triangle', baseFreq: 523.25, attack: 0.003, decay: 0.05, sustain: 0.03, release: 0.12, sustainLevel: 0.6, subOscLevel: 0.2, lowpassFreq: 8000, lowpassEnd: 8000, highpassFreq: 120, reverb: 0.3, reverbDecay: 1.4, volume: 0.35 },
        layers: [
            { waveform: 'triangle', baseFreq: 659.25, delay: 0.08, attack: 0.003, decay: 0.05, sustain: 0.03, release: 0.12, sustainLevel: 0.6, subOscLevel: 0.2, lowpassFreq: 8000, lowpassEnd: 8000, highpassFreq: 120, reverb: 0.3, reverbDecay: 1.4, volume: 0.35 },
            { waveform: 'triangle', baseFreq: 783.99, delay: 0.16, attack: 0.003, decay: 0.05, sustain: 0.03, release: 0.12, sustainLevel: 0.6, subOscLevel: 0.2, lowpassFreq: 8000, lowpassEnd: 8000, highpassFreq: 120, reverb: 0.3, reverbDecay: 1.4, volume: 0.35 },
            { waveform: 'triangle', baseFreq: 1046.5, delay: 0.24, attack: 0.003, decay: 0.1, sustain: 0.15, release: 0.55, sustainLevel: 0.6, subOscLevel: 0.2, vibratoDepth: 5, vibratoRate: 6, lowpassFreq: 8000, lowpassEnd: 6000, highpassFreq: 120, reverb: 0.3, reverbDecay: 1.4, volume: 0.38 }
        ] },
    { id: 'health', name: 'Health Pickup', category: 'Pickups & Rewards',
        params: { waveform: 'sine', baseFreq: 440, freqSlide: 0.6, attack: 0.01, decay: 0.08, sustain: 0.08, release: 0.25, sustainLevel: 0.6, vibratoDepth: 6, vibratoRate: 9, subOscLevel: 0.3, subOscDetune: 12, lowpassFreq: 8000, lowpassEnd: 8000, highpassFreq: 150, reverb: 0.3, reverbDecay: 1.4, volume: 0.4 } },
    { id: 'quest', name: 'Quest Complete', category: 'Pickups & Rewards',
        params: { waveform: 'sawtooth', baseFreq: 392, attack: 0.02, decay: 0.15, sustain: 0.5, release: 0.7, sustainLevel: 0.7, vibratoDepth: 3, vibratoRate: 5.5, lowpassFreq: 2500, lowpassEnd: 4000, highpassFreq: 100, reverb: 0.45, reverbDecay: 2.2, volume: 0.25 },
        layers: [
            { waveform: 'sawtooth', baseFreq: 493.88, attack: 0.02, decay: 0.15, sustain: 0.5, release: 0.7, sustainLevel: 0.7, vibratoDepth: 3, vibratoRate: 5.5, lowpassFreq: 2500, lowpassEnd: 4000, highpassFreq: 100, reverb: 0.45, reverbDecay: 2.2, volume: 0.25 },
            { waveform: 'sawtooth', baseFreq: 587.33, attack: 0.02, decay: 0.15, sustain: 0.5, release: 0.7, sustainLevel: 0.7, vibratoDepth: 3, vibratoRate: 5.5, lowpassFreq: 2500, lowpassEnd: 4000, highpassFreq: 100, reverb: 0.45, reverbDecay: 2.2, volume: 0.25 },
            { waveform: 'triangle', baseFreq: 783.99, delay: 0.12, attack: 0.01, decay: 0.15, sustain: 0.4, release: 0.7, sustainLevel: 0.7, vibratoDepth: 4, vibratoRate: 5.5, lowpassFreq: 6000, lowpassEnd: 6000, highpassFreq: 100, reverb: 0.45, reverbDecay: 2.2, volume: 0.3 }
        ] },
    { id: 'secret', name: 'Secret Found', category: 'Pickups & Rewards',
        params: { waveform: 'sine', baseFreq: 1046.5, pitchPeak: -12, pitchDecayTime: 0.25, fmDepth: 0.8, fmRatio: 2, attack: 0.005, decay: 0.2, sustain: 0.1, release: 0.5, sustainLevel: 0.4, lowpassFreq: 9000, lowpassEnd: 5000, highpassFreq: 200, echoMix: 0.5, echoTime: 0.13, echoFeedback: 0.55, reverb: 0.4, reverbDecay: 2, volume: 0.35 } },

    // Combat
    { id: 'punch', name: 'Punch', category: 'Combat', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'sine', baseFreq: 140, pitchPeak: 14, pitchDecayTime: 0.04, attack: 0.001, decay: 0.05, sustain: 0.01, release: 0.1, sustainLevel: 0.4, noiseMix: 0.5, noiseColor: 'brown', lowpassFreq: 1400, lowpassEnd: 300, highpassFreq: 30, distortion: 0.35, reverb: 0.05, reverbDecay: 0.5, volume: 0.65 } },
    { id: 'slam', name: 'Heavy Slam', category: 'Combat', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'sine', baseFreq: 55, pitchPeak: 18, pitchDecayTime: 0.09, attack: 0.001, decay: 0.15, sustain: 0.05, release: 0.5, sustainLevel: 0.5, distortion: 0.4, lowpassFreq: 500, lowpassEnd: 120, highpassFreq: 20, reverb: 0.3, reverbDecay: 1.8, volume: 0.8 },
        layers: [{ waveform: 'noise', noiseColor: 'brown', attack: 0.001, decay: 0.1, sustain: 0.05, release: 0.6, sustainLevel: 0.4, distortion: 0.4, lowpassFreq: 2500, lowpassEnd: 200, highpassFreq: 30, reverb: 0.3, reverbDecay: 1.8, volume: 0.6 }] },
    { id: 'block', name: 'Block / Parry', category: 'Combat', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'triangle', baseFreq: 620, fmDepth: 3, fmRatio: 3.37, attack: 0.001, decay: 0.05, sustain: 0, release: 0.3, sustainLevel: 0.2, noiseMix: 0.3, lowpassFreq: 7000, lowpassEnd: 2500, lowpassQ: 3, highpassFreq: 400, distortion: 0.3, reverb: 0.2, reverbDecay: 1, volume: 0.45 } },
    { id: 'crit', name: 'Critical Hit', category: 'Combat', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'noise', attack: 0.001, decay: 0.03, sustain: 0.02, release: 0.15, sustainLevel: 0.5, lowpassFreq: 6000, lowpassEnd: 700, highpassFreq: 80, distortion: 0.45, reverb: 0.2, reverbDecay: 1, volume: 0.6 },
        layers: [
            { waveform: 'sawtooth', baseFreq: 900, freqSlide: -1.5, attack: 0.001, decay: 0.05, sustain: 0.02, release: 0.2, sustainLevel: 0.5, lowpassFreq: 6000, lowpassEnd: 800, lowpassQ: 5, highpassFreq: 150, distortion: 0.4, echoMix: 0.2, echoTime: 0.09, echoFeedback: 0.3, reverb: 0.2, reverbDecay: 1, volume: 0.35 },
            { waveform: 'sine', baseFreq: 70, pitchPeak: 16, pitchDecayTime: 0.05, attack: 0.001, decay: 0.08, sustain: 0.02, release: 0.2, sustainLevel: 0.4, distortion: 0.3, lowpassFreq: 600, lowpassEnd: 150, highpassFreq: 20, reverb: 0.1, volume: 0.7 }
        ] },
    { id: 'bow', name: 'Bow Shot', category: 'Combat',
        params: { waveform: 'karplus', baseFreq: 180, ksDampening: 0.97, distortion: 0.6, attack: 0.001, decay: 0.05, sustain: 0.02, release: 0.15, sustainLevel: 0.3, lowpassFreq: 5000, lowpassEnd: 1500, highpassFreq: 100, reverb: 0.1, reverbDecay: 0.6, volume: 0.6 },
        layers: [{ waveform: 'noise', delay: 0.02, attack: 0.02, decay: 0.05, sustain: 0.03, release: 0.18, sustainLevel: 0.4, lowpassFreq: 7000, lowpassEnd: 2500, highpassFreq: 1500, reverb: 0.1, reverbDecay: 0.6, volume: 0.3 }] },
    { id: 'whiff', name: 'Miss / Whiff', category: 'Combat',
        params: { waveform: 'noise', attack: 0.03, decay: 0.04, sustain: 0.02, release: 0.12, sustainLevel: 0.4, lowpassFreq: 5000, lowpassEnd: 1500, lowpassQ: 2, highpassFreq: 900, reverb: 0.05, reverbDecay: 0.5, volume: 0.3 } },
    { id: 'defeat', name: 'Enemy Defeated', category: 'Combat',
        params: { waveform: 'sawtooth', baseFreq: 320, freqSlide: -2.2, attack: 0.005, decay: 0.1, sustain: 0.15, release: 0.5, sustainLevel: 0.6, tremoloDepth: 0.5, tremoloRate: 24, tremoloShape: 'square', lowpassFreq: 4000, lowpassEnd: 300, lowpassQ: 3, highpassFreq: 60, distortion: 0.3, bitCrush: 0.4, noiseMix: 0.2, reverb: 0.2, reverbDecay: 1.2, volume: 0.4 } },
    { id: 'shield', name: 'Shield Up', category: 'Combat',
        params: { waveform: 'sine', baseFreq: 220, freqSlide: 1, fmDepth: 1.5, fmRatio: 2, attack: 0.05, decay: 0.1, sustain: 0.2, release: 0.4, sustainLevel: 0.7, tremoloDepth: 0.3, tremoloRate: 14, lowpassFreq: 2000, lowpassEnd: 7000, lowpassQ: 6, highpassFreq: 100, reverb: 0.4, reverbDecay: 1.8, volume: 0.4 } },

    // Breaking & Debris (owner, 2026-12-13: a digital shatter for the battle transition, and nothing could break):
    // a strike, then its Fragments (Scatter) for the pieces.
    { id: 'glass-shatter', name: 'Glass Shatter', category: 'Breaking & Debris', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'noise', attack: 0.001, decay: 0.025, sustain: 0, release: 0.12, sustainLevel: 0.3, lowpassFreq: 14000, lowpassEnd: 6000, highpassFreq: 1800, distortion: 0.25, reverb: 0.25, reverbDecay: 1.2, volume: 0.8 },
        layers: [
            { waveform: 'sine', baseFreq: 3400, fmDepth: 1.6, fmRatio: 2.76, attack: 0.001, decay: 0.05, sustain: 0, release: 0.14, sustainLevel: 0.15, lowpassFreq: 12000, lowpassEnd: 8000, highpassFreq: 1200, reverb: 0.3, reverbDecay: 1.2, scatterCount: 30, scatterTime: 0.9, scatterPitch: 10, scatterFade: 0.75, volume: 0.45 },
            { waveform: 'noise', attack: 0.001, decay: 0.008, sustain: 0, release: 0.02, sustainLevel: 0.2, lowpassFreq: 12000, lowpassEnd: 9000, highpassFreq: 4000, reverb: 0.15, scatterCount: 24, scatterTime: 0.5, scatterPitch: 8, scatterFade: 0.6, volume: 0.5 },
            { waveform: 'sine', baseFreq: 180, pitchPeak: 10, pitchDecayTime: 0.03, attack: 0.001, decay: 0.05, sustain: 0, release: 0.08, sustainLevel: 0.3, noiseMix: 0.3, lowpassFreq: 1500, lowpassEnd: 400, highpassFreq: 60, reverb: 0.1, volume: 0.5 }
        ] },
    { id: 'digital-shatter', name: 'Digital Shatter', category: 'Breaking & Debris', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'noise', attack: 0.001, decay: 0.03, sustain: 0.02, release: 0.2, sustainLevel: 0.4, bitCrush: 0.65, distortion: 0.3, lowpassFreq: 12000, lowpassEnd: 3000, highpassFreq: 900, reverb: 0.2, reverbDecay: 1, volume: 0.8 },
        layers: [
            { waveform: 'square', baseFreq: 2200, squareDuty: 0.25, bitCrush: 0.45, attack: 0.001, decay: 0.03, sustain: 0, release: 0.06, sustainLevel: 0.2, lowpassFreq: 10000, lowpassEnd: 10000, highpassFreq: 600, echoMix: 0.2, echoTime: 0.07, echoFeedback: 0.3, scatterCount: 32, scatterTime: 0.8, scatterPitch: 14, scatterFade: 0.7, reverb: 0.1, volume: 0.4 },
            { waveform: 'sawtooth', baseFreq: 1400, freqSlide: -3, bitCrush: 0.5, attack: 0.001, decay: 0.1, sustain: 0.1, release: 0.3, sustainLevel: 0.5, tremoloDepth: 0.6, tremoloRate: 30, tremoloShape: 'square', lowpassFreq: 8000, lowpassEnd: 1500, highpassFreq: 100, reverb: 0.15, volume: 0.45 },
            { waveform: 'sine', baseFreq: 1600, fmDepth: 3, fmRatio: 3.5, attack: 0.001, decay: 0.08, sustain: 0, release: 0.2, sustainLevel: 0.1, lowpassFreq: 9000, lowpassEnd: 5000, highpassFreq: 300, scatterCount: 10, scatterTime: 0.6, scatterPitch: 12, scatterFade: 0.6, reverb: 0.4, reverbDecay: 1.2, volume: 0.3 }
        ] },
    { id: 'crack', name: 'Crack', category: 'Breaking & Debris', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.001, decay: 0.01, sustain: 0, release: 0.04, sustainLevel: 0.2, distortion: 0.4, lowpassFreq: 9000, lowpassEnd: 4000, highpassFreq: 600, scatterCount: 7, scatterTime: 0.15, scatterPitch: 5, scatterFade: 0.4, reverb: 0.15, reverbDecay: 0.8, volume: 0.8 },
        layers: [{ waveform: 'sine', baseFreq: 220, pitchPeak: 8, pitchDecayTime: 0.02, attack: 0.001, decay: 0.04, sustain: 0, release: 0.08, sustainLevel: 0.3, noiseMix: 0.4, noiseColor: 'brown', lowpassFreq: 2000, lowpassEnd: 600, highpassFreq: 60, reverb: 0.1, volume: 0.5 }] },
    { id: 'crumble', name: 'Crumble', category: 'Breaking & Debris', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'brown', attack: 0.002, decay: 0.03, sustain: 0, release: 0.06, sustainLevel: 0.3, distortion: 0.3, lowpassFreq: 2500, lowpassEnd: 1200, highpassFreq: 80, scatterCount: 36, scatterTime: 1.4, scatterPitch: 9, scatterFade: 0.7, reverb: 0.2, reverbDecay: 1.2, volume: 0.7 },
        layers: [
            { waveform: 'noise', noiseColor: 'brown', attack: 0.02, decay: 0.3, sustain: 0.3, release: 0.8, sustainLevel: 0.5, lowpassFreq: 600, lowpassEnd: 200, highpassFreq: 30, reverb: 0.2, volume: 0.5 },
            { waveform: 'sine', baseFreq: 70, pitchPeak: 14, pitchDecayTime: 0.06, attack: 0.001, decay: 0.1, sustain: 0, release: 0.3, sustainLevel: 0.4, distortion: 0.3, lowpassFreq: 700, lowpassEnd: 150, highpassFreq: 25, reverb: 0.15, volume: 0.6 }
        ] },
    { id: 'wood-splinter', name: 'Wood Splinter', category: 'Breaking & Debris',
        params: { waveform: 'karplus', baseFreq: 260, ksDampening: 0.96, distortion: 0.7, attack: 0.001, decay: 0.03, sustain: 0, release: 0.1, sustainLevel: 0.3, lowpassFreq: 6000, lowpassEnd: 2500, highpassFreq: 150, scatterCount: 8, scatterTime: 0.25, scatterPitch: 7, scatterFade: 0.5, reverb: 0.15, reverbDecay: 0.8, volume: 0.7 },
        layers: [{ waveform: 'noise', noiseColor: 'pink', attack: 0.001, decay: 0.015, sustain: 0, release: 0.05, sustainLevel: 0.2, distortion: 0.3, lowpassFreq: 7000, lowpassEnd: 3000, highpassFreq: 500, scatterCount: 5, scatterTime: 0.2, scatterPitch: 4, scatterFade: 0.5, reverb: 0.1, volume: 0.6 }] },

    // Weapons & Sci-Fi
    { id: 'gunshot', name: 'Gunshot', category: 'Weapons & Sci-Fi', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'noise', attack: 0.001, decay: 0.03, sustain: 0.01, release: 0.25, sustainLevel: 0.35, lowpassFreq: 9000, lowpassEnd: 900, highpassFreq: 150, distortion: 0.6, reverb: 0.3, reverbDecay: 1.2, volume: 0.7 },
        layers: [{ waveform: 'sine', baseFreq: 110, pitchPeak: 20, pitchDecayTime: 0.03, attack: 0.001, decay: 0.06, sustain: 0, release: 0.12, sustainLevel: 0.3, distortion: 0.5, lowpassFreq: 1200, lowpassEnd: 200, highpassFreq: 20, reverb: 0.1, volume: 0.6 }] },
    { id: 'blaster', name: 'Blaster', category: 'Weapons & Sci-Fi', lockedParams: ['waveform'],
        params: { waveform: 'square', baseFreq: 1600, squareDuty: 0.25, freqSlide: -2, pitchPeak: 4, pitchDecayTime: 0.02, fmDepth: 0.5, fmRatio: 0.5, attack: 0.001, decay: 0.04, sustain: 0.03, release: 0.12, sustainLevel: 0.5, lowpassFreq: 9000, lowpassEnd: 1500, lowpassQ: 5, highpassFreq: 200, distortion: 0.2, echoMix: 0.15, echoTime: 0.07, echoFeedback: 0.3, reverb: 0.1, reverbDecay: 0.8, volume: 0.35 } },
    { id: 'cannon', name: 'Heavy Cannon', category: 'Weapons & Sci-Fi', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'sine', baseFreq: 70, pitchPeak: 24, pitchDecayTime: 0.12, attack: 0.001, decay: 0.2, sustain: 0.1, release: 0.8, sustainLevel: 0.5, distortion: 0.5, lowpassFreq: 900, lowpassEnd: 100, highpassFreq: 20, reverb: 0.4, reverbDecay: 2.5, volume: 0.8 },
        layers: [{ waveform: 'noise', noiseColor: 'pink', attack: 0.001, decay: 0.15, sustain: 0.1, release: 1, sustainLevel: 0.4, distortion: 0.5, lowpassFreq: 6000, lowpassEnd: 300, highpassFreq: 40, reverb: 0.4, reverbDecay: 2.5, volume: 0.6 }] },
    { id: 'machine-gun', name: 'Machine Gun', category: 'Weapons & Sci-Fi', lockedParams: ['waveform', 'tremoloRate'],
        params: { waveform: 'noise', attack: 0.001, decay: 0.05, sustain: 0.5, release: 0.1, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 14, tremoloShape: 'sawtooth', lowpassFreq: 7000, lowpassEnd: 5000, highpassFreq: 200, distortion: 0.6, reverb: 0.15, reverbDecay: 0.8, volume: 0.5 },
        layers: [{ waveform: 'square', baseFreq: 120, attack: 0.001, decay: 0.05, sustain: 0.5, release: 0.1, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 14, tremoloShape: 'sawtooth', lowpassFreq: 800, lowpassEnd: 800, highpassFreq: 40, distortion: 0.5, reverb: 0.1, volume: 0.35 }] },
    { id: 'charge', name: 'Charge Up', category: 'Weapons & Sci-Fi', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 110, freqSlide: 2.5, fmDepth: 1, fmRatio: 2, attack: 0.8, decay: 0.1, sustain: 0.2, release: 0.1, sustainLevel: 1, vibratoDepth: 8, vibratoRate: 14, tremoloDepth: 0.3, tremoloRate: 18, lowpassFreq: 800, lowpassEnd: 9000, lowpassQ: 6, highpassFreq: 60, reverb: 0.2, reverbDecay: 1.2, volume: 0.4 } },
    { id: 'plasma', name: 'Plasma Shot', category: 'Weapons & Sci-Fi', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 700, freqSlide: -1.6, fmDepth: 4, fmRatio: 0.5, attack: 0.003, decay: 0.08, sustain: 0.08, release: 0.3, sustainLevel: 0.6, noiseMix: 0.15, lowpassFreq: 8000, lowpassEnd: 1200, lowpassQ: 4, highpassFreq: 100, echoMix: 0.25, echoTime: 0.09, echoFeedback: 0.4, reverb: 0.2, reverbDecay: 1.2, volume: 0.4 } },
    { id: 'force-field', name: 'Force Field', category: 'Weapons & Sci-Fi', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sine', baseFreq: 110, fmDepth: 2, fmRatio: 3, attack: 0.1, decay: 0.1, sustain: 2, release: 0.2, sustainLevel: 0.9, vibratoDepth: 3, vibratoRate: 6, tremoloDepth: 0.35, tremoloRate: 50, tremoloShape: 'triangle', subOscLevel: 0.4, subOscDetune: 12, noiseMix: 0.08, lowpassFreq: 2400, lowpassEnd: 2400, lowpassQ: 5, highpassFreq: 60, reverb: 0.2, reverbDecay: 1.2, volume: 0.35 } },
    { id: 'teleport', name: 'Teleport', category: 'Weapons & Sci-Fi', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 300, freqSlide: 2.5, fmDepth: 1.5, fmRatio: 2.5, attack: 0.15, decay: 0.1, sustain: 0.25, release: 0.5, sustainLevel: 0.7, vibratoDepth: 40, vibratoRate: 22, tremoloDepth: 0.4, tremoloRate: 28, lowpassFreq: 3000, lowpassEnd: 12000, lowpassQ: 4, highpassFreq: 150, echoMix: 0.4, echoTime: 0.08, echoFeedback: 0.6, reverb: 0.5, reverbDecay: 2.2, volume: 0.35 } },
    { id: 'scanner', name: 'Scanner', category: 'Weapons & Sci-Fi', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 1800, attack: 0.005, decay: 0.02, sustain: 0.6, release: 0.05, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 9, tremoloShape: 'square', lowpassFreq: 6000, lowpassEnd: 6000, highpassFreq: 500, echoMix: 0.2, echoTime: 0.11, echoFeedback: 0.3, reverb: 0.15, reverbDecay: 1, volume: 0.25 } },
    { id: 'robot', name: 'Robot Voice', category: 'Weapons & Sci-Fi', lockedParams: ['waveform'],
        params: { waveform: 'square', baseFreq: 180, squareDuty: 0.3, fmDepth: 3, fmRatio: 1.5, attack: 0.01, decay: 0.05, sustain: 0.3, release: 0.08, sustainLevel: 0.8, vibratoDepth: 30, vibratoRate: 11, tremoloDepth: 0.6, tremoloRate: 17, tremoloShape: 'square', lowpassFreq: 2500, lowpassEnd: 2500, lowpassQ: 6, highpassFreq: 150, bitCrush: 0.5, reverb: 0.1, reverbDecay: 0.6, volume: 0.35 } },
    { id: 'emp', name: 'EMP Pulse', category: 'Weapons & Sci-Fi', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 1200, freqSlide: -3, attack: 0.002, decay: 0.2, sustain: 0.1, release: 0.6, sustainLevel: 0.6, tremoloDepth: 0.5, tremoloRate: 40, tremoloShape: 'sawtooth', noiseMix: 0.3, bitCrush: 0.6, lowpassFreq: 9000, lowpassEnd: 200, lowpassQ: 8, highpassFreq: 40, reverb: 0.4, reverbDecay: 2, volume: 0.45 } },
    { id: 'energy-blade', name: 'Energy Blade', category: 'Weapons & Sci-Fi', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sawtooth', baseFreq: 92, fmDepth: 0.6, fmRatio: 1.5, attack: 0.08, decay: 0.1, sustain: 2, release: 0.2, sustainLevel: 0.9, vibratoDepth: 2, vibratoRate: 4, tremoloDepth: 0.2, tremoloRate: 46, subOscLevel: 0.5, subOscDetune: 12, lowpassFreq: 900, lowpassEnd: 900, lowpassQ: 4, highpassFreq: 50, distortion: 0.2, reverb: 0.15, reverbDecay: 1, volume: 0.4 } },

    // Magic
    { id: 'magic-dark', name: 'Dark Curse', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 110, freqSlide: -1, fmDepth: 2, fmRatio: 1.41, attack: 0.15, decay: 0.2, sustain: 0.3, release: 0.8, sustainLevel: 0.7, vibratoDepth: 6, vibratoRate: 4, tremoloDepth: 0.4, tremoloRate: 7, subOscLevel: 0.5, lowpassFreq: 1800, lowpassEnd: 400, lowpassQ: 5, highpassFreq: 40, distortion: 0.3, echoMix: 0.2, echoTime: 0.2, echoFeedback: 0.4, reverb: 0.6, reverbDecay: 3, volume: 0.45 } },
    { id: 'magic-wind', name: 'Wind Gust', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.25, decay: 0.2, sustain: 0.2, release: 0.6, sustainLevel: 0.6, tremoloDepth: 0.25, tremoloRate: 5, lowpassFreq: 900, lowpassEnd: 3500, lowpassQ: 6, highpassFreq: 200, reverb: 0.3, reverbDecay: 1.6, volume: 0.45 } },
    { id: 'magic-water', name: 'Water Splash', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.005, decay: 0.08, sustain: 0.05, release: 0.45, sustainLevel: 0.5, tremoloDepth: 0.5, tremoloRate: 22, lowpassFreq: 2500, lowpassEnd: 6000, lowpassQ: 5, highpassFreq: 300, reverb: 0.25, reverbDecay: 1.2, volume: 0.45 },
        layers: [{ waveform: 'sine', baseFreq: 500, freqSlide: 1.2, attack: 0.01, decay: 0.1, sustain: 0.02, release: 0.2, sustainLevel: 0.4, vibratoDepth: 80, vibratoRate: 25, lowpassFreq: 5000, lowpassEnd: 5000, highpassFreq: 200, reverb: 0.25, reverbDecay: 1.2, volume: 0.15 }] },
    { id: 'magic-earth', name: 'Earth Rumble', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'brown', attack: 0.1, decay: 0.3, sustain: 0.6, release: 0.9, sustainLevel: 0.8, tremoloDepth: 0.5, tremoloRate: 13, tremoloShape: 'sawtooth', lowpassFreq: 500, lowpassEnd: 200, highpassFreq: 20, distortion: 0.5, reverb: 0.3, reverbDecay: 1.8, volume: 0.7 },
        layers: [{ waveform: 'sine', baseFreq: 45, attack: 0.1, decay: 0.3, sustain: 0.6, release: 0.9, sustainLevel: 0.8, tremoloDepth: 0.5, tremoloRate: 13, tremoloShape: 'sawtooth', distortion: 0.4, lowpassFreq: 400, lowpassEnd: 200, highpassFreq: 20, reverb: 0.2, volume: 0.6 }] },
    { id: 'magic-poison', name: 'Poison Bubble', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 260, pitchPeak: -12, pitchDecayTime: 0.08, freqSlide: 0.8, attack: 0.01, decay: 0.1, sustain: 0.35, release: 0.25, sustainLevel: 0.7, vibratoDepth: 20, vibratoRate: 13, tremoloDepth: 0.8, tremoloRate: 13, noiseMix: 0.15, lowpassFreq: 1800, lowpassEnd: 1800, lowpassQ: 8, highpassFreq: 80, reverb: 0.2, reverbDecay: 1, volume: 0.4 } },
    { id: 'magic-buff', name: 'Buff', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'triangle', baseFreq: 392, freqSlide: 1, attack: 0.02, decay: 0.1, sustain: 0.25, release: 0.4, sustainLevel: 0.7, vibratoDepth: 5, vibratoRate: 10, tremoloDepth: 0.3, tremoloRate: 12, subOscLevel: 0.3, subOscDetune: 7, lowpassFreq: 3000, lowpassEnd: 9000, highpassFreq: 120, echoMix: 0.3, echoTime: 0.1, echoFeedback: 0.45, reverb: 0.4, reverbDecay: 1.8, volume: 0.4 } },
    { id: 'magic-debuff', name: 'Debuff', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'triangle', baseFreq: 440, freqSlide: -1.2, attack: 0.02, decay: 0.1, sustain: 0.3, release: 0.45, sustainLevel: 0.7, vibratoDepth: 12, vibratoRate: 7, tremoloDepth: 0.4, tremoloRate: 9, subOscLevel: 0.3, subOscDetune: -5, bitCrush: 0.2, lowpassFreq: 5000, lowpassEnd: 800, highpassFreq: 80, echoMix: 0.3, echoTime: 0.14, echoFeedback: 0.45, reverb: 0.4, reverbDecay: 1.8, volume: 0.4 } },
    { id: 'magic-summon', name: 'Summon', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 80, freqSlide: 1.5, fmDepth: 3, fmRatio: 2, attack: 0.6, decay: 0.2, sustain: 0.3, release: 0.8, sustainLevel: 0.8, lowpassFreq: 600, lowpassEnd: 6000, lowpassQ: 6, highpassFreq: 40, reverb: 0.6, reverbDecay: 3.5, volume: 0.4 },
        layers: [
            { waveform: 'noise', noiseColor: 'pink', attack: 0.7, decay: 0.1, sustain: 0.2, release: 0.9, sustainLevel: 0.8, tremoloDepth: 0.4, tremoloRate: 16, lowpassFreq: 400, lowpassEnd: 8000, highpassFreq: 300, reverb: 0.5, reverbDecay: 3, volume: 0.3 },
            { waveform: 'sine', baseFreq: 880, delay: 1, fmDepth: 2, fmRatio: 3.5, attack: 0.002, decay: 0.3, sustain: 0.02, release: 1, sustainLevel: 0.2, lowpassFreq: 9000, lowpassEnd: 3000, highpassFreq: 200, reverb: 0.6, reverbDecay: 3, volume: 0.35 }
        ] },
    { id: 'magic-holy', name: 'Holy Light', category: 'Magic', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 523.25, attack: 0.2, decay: 0.3, sustain: 0.5, release: 1.2, sustainLevel: 0.8, vibratoDepth: 3, vibratoRate: 5, tremoloDepth: 0.15, tremoloRate: 6, subOscLevel: 0.3, subOscDetune: 12, lowpassFreq: 5000, lowpassEnd: 9000, highpassFreq: 150, reverb: 0.7, reverbDecay: 3.5, volume: 0.28 },
        layers: [
            { waveform: 'sine', baseFreq: 659.25, attack: 0.25, decay: 0.3, sustain: 0.5, release: 1.2, sustainLevel: 0.8, vibratoDepth: 3, vibratoRate: 5.3, tremoloDepth: 0.15, tremoloRate: 6, lowpassFreq: 5000, lowpassEnd: 9000, highpassFreq: 150, reverb: 0.7, reverbDecay: 3.5, volume: 0.26 },
            { waveform: 'sine', baseFreq: 783.99, attack: 0.3, decay: 0.3, sustain: 0.5, release: 1.2, sustainLevel: 0.8, vibratoDepth: 3, vibratoRate: 4.7, tremoloDepth: 0.15, tremoloRate: 6, lowpassFreq: 5000, lowpassEnd: 9000, highpassFreq: 150, reverb: 0.7, reverbDecay: 3.5, volume: 0.24 }
        ] },

    // Movement
    { id: 'land', name: 'Landing', category: 'Movement', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'sine', baseFreq: 120, pitchPeak: 10, pitchDecayTime: 0.05, attack: 0.001, decay: 0.06, sustain: 0.01, release: 0.12, sustainLevel: 0.4, noiseMix: 0.5, noiseColor: 'brown', lowpassFreq: 900, lowpassEnd: 200, highpassFreq: 20, distortion: 0.1, reverb: 0.05, reverbDecay: 0.5, volume: 0.6 } },
    { id: 'dash', name: 'Dash', category: 'Movement', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.01, decay: 0.05, sustain: 0.04, release: 0.18, sustainLevel: 0.6, lowpassFreq: 2000, lowpassEnd: 8000, lowpassQ: 3, highpassFreq: 600, reverb: 0.05, reverbDecay: 0.5, volume: 0.35 } },
    { id: 'splash', name: 'Splash', category: 'Movement', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.003, decay: 0.1, sustain: 0.05, release: 0.5, sustainLevel: 0.5, tremoloDepth: 0.35, tremoloRate: 26, lowpassFreq: 7000, lowpassEnd: 1200, lowpassQ: 2, highpassFreq: 250, reverb: 0.2, reverbDecay: 1, volume: 0.5 } },
    { id: 'step-grass', name: 'Footstep (Grass)', category: 'Movement', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.008, decay: 0.05, sustain: 0.02, release: 0.12, sustainLevel: 0.5, lowpassFreq: 5000, lowpassEnd: 2500, highpassFreq: 700, reverb: 0.03, reverbDecay: 0.4, volume: 0.35 } },
    { id: 'step-metal', name: 'Footstep (Metal)', category: 'Movement', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'triangle', baseFreq: 330, fmDepth: 2.5, fmRatio: 2.6, attack: 0.001, decay: 0.04, sustain: 0, release: 0.18, sustainLevel: 0.15, noiseMix: 0.4, lowpassFreq: 5000, lowpassEnd: 1500, lowpassQ: 3, highpassFreq: 150, reverb: 0.25, reverbDecay: 1, volume: 0.4 } },
    { id: 'fall', name: 'Falling', category: 'Movement', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 1400, freqSlide: -2.6, attack: 0.02, decay: 0.1, sustain: 0.7, release: 0.2, sustainLevel: 0.9, vibratoDepth: 10, vibratoRate: 7, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 100, reverb: 0.15, reverbDecay: 1, volume: 0.3 } },

    // Doors & Machines
    { id: 'door-close', name: 'Door Close', category: 'Doors & Machines', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'sine', baseFreq: 90, pitchPeak: 12, pitchDecayTime: 0.04, attack: 0.001, decay: 0.08, sustain: 0.01, release: 0.2, sustainLevel: 0.4, noiseMix: 0.5, noiseColor: 'brown', lowpassFreq: 900, lowpassEnd: 200, highpassFreq: 20, distortion: 0.25, reverb: 0.2, reverbDecay: 1, volume: 0.7 },
        layers: [{ waveform: 'noise', attack: 0.001, decay: 0.01, sustain: 0, release: 0.03, sustainLevel: 0.3, lowpassFreq: 8000, lowpassEnd: 4000, highpassFreq: 1500, reverb: 0.2, reverbDecay: 1, volume: 0.3 }] },
    { id: 'door-slide', name: 'Sliding Door', category: 'Doors & Machines', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.05, decay: 0.1, sustain: 0.25, release: 0.2, sustainLevel: 0.8, lowpassFreq: 1200, lowpassEnd: 5000, lowpassQ: 6, highpassFreq: 300, reverb: 0.15, reverbDecay: 0.8, volume: 0.4 },
        layers: [
            { waveform: 'sine', baseFreq: 220, freqSlide: 0.8, attack: 0.05, decay: 0.1, sustain: 0.25, release: 0.2, sustainLevel: 0.8, vibratoDepth: 3, vibratoRate: 12, lowpassFreq: 3000, lowpassEnd: 3000, highpassFreq: 100, reverb: 0.15, reverbDecay: 0.8, volume: 0.12 },
            { waveform: 'noise', noiseColor: 'brown', delay: 0.55, attack: 0.001, decay: 0.04, sustain: 0, release: 0.12, sustainLevel: 0.3, lowpassFreq: 800, lowpassEnd: 200, highpassFreq: 20, distortion: 0.2, reverb: 0.2, reverbDecay: 0.8, volume: 0.6 }
        ] },
    { id: 'lock', name: 'Lock Click', category: 'Doors & Machines', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'square', baseFreq: 2200, fmDepth: 1, fmRatio: 1.41, attack: 0.001, decay: 0.015, sustain: 0, release: 0.03, sustainLevel: 0.3, lowpassFreq: 9000, lowpassEnd: 5000, highpassFreq: 1200, reverb: 0.1, reverbDecay: 0.5, volume: 0.3 },
        layers: [{ waveform: 'noise', delay: 0.09, attack: 0.001, decay: 0.02, sustain: 0, release: 0.05, sustainLevel: 0.3, lowpassFreq: 3000, lowpassEnd: 1200, highpassFreq: 400, distortion: 0.2, reverb: 0.1, reverbDecay: 0.5, volume: 0.45 }] },
    { id: 'lever', name: 'Lever', category: 'Doors & Machines', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.001, decay: 0.03, sustain: 0.01, release: 0.06, sustainLevel: 0.4, lowpassFreq: 2500, lowpassEnd: 800, highpassFreq: 150, distortion: 0.3, reverb: 0.1, reverbDecay: 0.6, volume: 0.5 },
        layers: [{ waveform: 'sine', baseFreq: 110, delay: 0.12, pitchPeak: 10, pitchDecayTime: 0.03, attack: 0.001, decay: 0.05, sustain: 0, release: 0.12, sustainLevel: 0.3, noiseMix: 0.4, lowpassFreq: 1200, lowpassEnd: 300, highpassFreq: 20, reverb: 0.1, reverbDecay: 0.6, volume: 0.6 }] },
    { id: 'elevator', name: 'Elevator Ding', category: 'Doors & Machines', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'sine', baseFreq: 1320, fmDepth: 1.2, fmRatio: 3.01, attack: 0.001, decay: 0.3, sustain: 0.05, release: 1.2, sustainLevel: 0.25, lowpassFreq: 9000, lowpassEnd: 4000, highpassFreq: 200, reverb: 0.45, reverbDecay: 2.2, volume: 0.35 } },
    { id: 'machine', name: 'Machine Hum', category: 'Doors & Machines', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sawtooth', baseFreq: 60, fmDepth: 0.3, fmRatio: 2, attack: 0.08, decay: 0.1, sustain: 2, release: 0.2, sustainLevel: 0.9, tremoloDepth: 0.2, tremoloRate: 25, subOscLevel: 0.6, subOscDetune: 12, noiseMix: 0.15, noiseColor: 'brown', lowpassFreq: 500, lowpassEnd: 500, lowpassQ: 3, highpassFreq: 30, distortion: 0.2, reverb: 0.1, reverbDecay: 1, volume: 0.45 } },
    { id: 'gears', name: 'Gears / Ratchet', category: 'Doors & Machines', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.01, decay: 0.05, sustain: 0.6, release: 0.1, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 16, tremoloShape: 'sawtooth', lowpassFreq: 3500, lowpassEnd: 3500, lowpassQ: 4, highpassFreq: 500, distortion: 0.3, reverb: 0.1, reverbDecay: 0.6, volume: 0.4 },
        layers: [{ waveform: 'square', baseFreq: 150, attack: 0.01, decay: 0.05, sustain: 0.6, release: 0.1, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 16, tremoloShape: 'sawtooth', lowpassFreq: 900, lowpassEnd: 900, highpassFreq: 60, reverb: 0.1, volume: 0.2 }] },
    { id: 'steam', name: 'Steam Hiss', category: 'Doors & Machines', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.02, decay: 0.15, sustain: 0.4, release: 0.6, sustainLevel: 0.6, lowpassFreq: 12000, lowpassEnd: 7000, highpassFreq: 3000, reverb: 0.15, reverbDecay: 1, volume: 0.35 } },
    { id: 'plate', name: 'Pressure Plate', category: 'Doors & Machines', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 160, pitchPeak: -8, pitchDecayTime: 0.06, attack: 0.002, decay: 0.06, sustain: 0.02, release: 0.15, sustainLevel: 0.5, noiseMix: 0.3, noiseColor: 'brown', lowpassFreq: 1200, lowpassEnd: 400, highpassFreq: 30, reverb: 0.1, reverbDecay: 0.6, volume: 0.5 } },
    { id: 'drill', name: 'Drill', category: 'Doors & Machines', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 220, freqSlide: 0.3, fmDepth: 1, fmRatio: 3, attack: 0.08, decay: 0.05, sustain: 0.8, release: 0.25, sustainLevel: 0.9, tremoloDepth: 0.5, tremoloRate: 55, tremoloShape: 'sawtooth', noiseMix: 0.2, lowpassFreq: 3000, lowpassEnd: 3000, lowpassQ: 4, highpassFreq: 150, distortion: 0.5, reverb: 0.1, reverbDecay: 0.6, volume: 0.35 } },

    // Vehicles
    { id: 'veh-engine-idle', name: 'Engine Idle', category: 'Vehicles', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sawtooth', baseFreq: 48, attack: 0.05, decay: 0.1, sustain: 2, release: 0.15, sustainLevel: 0.9, tremoloDepth: 0.55, tremoloRate: 16, tremoloShape: 'sawtooth', subOscLevel: 0.5, subOscDetune: 12, noiseMix: 0.25, noiseColor: 'brown', lowpassFreq: 420, lowpassEnd: 420, lowpassQ: 2, highpassFreq: 20, distortion: 0.45, reverb: 0.05, reverbDecay: 0.6, volume: 0.5 } },
    { id: 'veh-engine-start', name: 'Engine Start', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 34, freqSlide: 0.9, attack: 0.02, decay: 0.1, sustain: 0.7, release: 0.3, sustainLevel: 0.9, tremoloDepth: 0.8, tremoloRate: 11, tremoloShape: 'square', subOscLevel: 0.5, subOscDetune: 12, noiseMix: 0.3, noiseColor: 'brown', lowpassFreq: 500, lowpassEnd: 900, lowpassQ: 2, highpassFreq: 20, distortion: 0.5, reverb: 0.05, reverbDecay: 0.6, volume: 0.5 } },
    { id: 'veh-engine-rev', name: 'Engine Rev', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 55, freqSlide: 1.2, attack: 0.08, decay: 0.1, sustain: 1, release: 0.5, sustainLevel: 0.9, tremoloDepth: 0.5, tremoloRate: 28, tremoloShape: 'sawtooth', subOscLevel: 0.4, subOscDetune: 12, noiseMix: 0.2, noiseColor: 'brown', lowpassFreq: 500, lowpassEnd: 2200, lowpassQ: 2, highpassFreq: 20, distortion: 0.5, reverb: 0.05, reverbDecay: 0.6, volume: 0.5 } },
    { id: 'veh-engine-stop', name: 'Engine Shutdown', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 110, freqSlide: -2.5, fmDepth: 0.6, fmRatio: 2, attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.9, sustainLevel: 0.8, tremoloDepth: 0.3, tremoloRate: 20, lowpassFreq: 2500, lowpassEnd: 200, lowpassQ: 3, highpassFreq: 20, distortion: 0.2, reverb: 0.2, reverbDecay: 1.2, volume: 0.45 } },
    { id: 'veh-car-pass', name: 'Car Pass-By', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.7, decay: 0.1, sustain: 0.1, release: 1, sustainLevel: 0.9, lowpassFreq: 2500, lowpassEnd: 500, highpassFreq: 80, reverb: 0.1, reverbDecay: 1, volume: 0.5 },
        layers: [{ waveform: 'sawtooth', baseFreq: 110, freqSlide: -0.35, attack: 0.7, decay: 0.1, sustain: 0.1, release: 1, sustainLevel: 0.9, tremoloDepth: 0.3, tremoloRate: 30, tremoloShape: 'sawtooth', lowpassFreq: 900, lowpassEnd: 500, highpassFreq: 40, distortion: 0.3, reverb: 0.1, reverbDecay: 1, volume: 0.3 }] },
    { id: 'veh-motorcycle', name: 'Motorcycle', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 85, freqSlide: 0.5, attack: 0.05, decay: 0.1, sustain: 1.2, release: 0.4, sustainLevel: 0.9, tremoloDepth: 0.7, tremoloRate: 34, tremoloShape: 'square', subOscLevel: 0.3, noiseMix: 0.15, lowpassFreq: 1400, lowpassEnd: 1800, lowpassQ: 4, highpassFreq: 40, distortion: 0.65, reverb: 0.05, reverbDecay: 0.6, volume: 0.4 } },
    { id: 'veh-truck', name: 'Heavy Truck', category: 'Vehicles', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sawtooth', baseFreq: 34, attack: 0.05, decay: 0.1, sustain: 2.4, release: 0.2, sustainLevel: 0.9, tremoloDepth: 0.6, tremoloRate: 9, tremoloShape: 'sawtooth', subOscLevel: 0.7, subOscDetune: 12, noiseMix: 0.45, noiseColor: 'brown', lowpassFreq: 260, lowpassEnd: 260, lowpassQ: 2, highpassFreq: 20, distortion: 0.5, reverb: 0.05, reverbDecay: 0.6, volume: 0.6 } },
    { id: 'veh-horn', name: 'Car Horn', category: 'Vehicles', lockedParams: ['waveform', 'baseFreq'],
        params: { waveform: 'square', baseFreq: 415, squareDuty: 0.35, attack: 0.01, decay: 0.03, sustain: 0.5, release: 0.06, sustainLevel: 0.9, lowpassFreq: 2600, lowpassEnd: 2600, lowpassQ: 1.5, highpassFreq: 200, distortion: 0.2, reverb: 0.1, reverbDecay: 0.8, volume: 0.32 },
        layers: [{ waveform: 'square', baseFreq: 520, squareDuty: 0.35, attack: 0.01, decay: 0.03, sustain: 0.5, release: 0.06, sustainLevel: 0.9, lowpassFreq: 2600, lowpassEnd: 2600, lowpassQ: 1.5, highpassFreq: 200, distortion: 0.2, reverb: 0.1, reverbDecay: 0.8, volume: 0.32 }] },
    { id: 'veh-skid', name: 'Tire Screech', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.03, decay: 0.1, sustain: 0.55, release: 0.25, sustainLevel: 0.8, tremoloDepth: 0.15, tremoloRate: 40, lowpassFreq: 3200, lowpassEnd: 2400, lowpassQ: 14, highpassFreq: 1400, distortion: 0.3, reverb: 0.1, reverbDecay: 0.8, volume: 0.4 },
        layers: [{ waveform: 'triangle', baseFreq: 2100, freqSlide: -0.2, attack: 0.03, decay: 0.1, sustain: 0.55, release: 0.25, sustainLevel: 0.8, vibratoDepth: 60, vibratoRate: 9, lowpassFreq: 5000, lowpassEnd: 5000, highpassFreq: 800, reverb: 0.1, reverbDecay: 0.8, volume: 0.12 }] },
    { id: 'veh-airbrake', name: 'Air Brake', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.005, decay: 0.08, sustain: 0.12, release: 0.5, sustainLevel: 0.6, lowpassFreq: 11000, lowpassEnd: 6000, highpassFreq: 2500, reverb: 0.1, reverbDecay: 0.8, volume: 0.4 } },
    { id: 'veh-train', name: 'Steam Train', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.05, decay: 0.1, sustain: 2, release: 0.4, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 4.5, tremoloShape: 'sawtooth', lowpassFreq: 2400, lowpassEnd: 1800, highpassFreq: 200, distortion: 0.2, reverb: 0.15, reverbDecay: 1.2, volume: 0.5 } },
    { id: 'veh-boat', name: 'Boat Motor', category: 'Vehicles', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sawtooth', baseFreq: 42, attack: 0.05, decay: 0.1, sustain: 2, release: 0.2, sustainLevel: 0.9, tremoloDepth: 0.7, tremoloRate: 19, tremoloShape: 'square', subOscLevel: 0.6, subOscDetune: 12, noiseMix: 0.4, noiseColor: 'brown', lowpassFreq: 380, lowpassEnd: 380, lowpassQ: 2, highpassFreq: 20, distortion: 0.5, reverb: 0.05, reverbDecay: 0.6, volume: 0.55 } },
    { id: 'veh-propeller', name: 'Propeller Plane', category: 'Vehicles', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sawtooth', baseFreq: 92, attack: 0.05, decay: 0.1, sustain: 2, release: 0.2, sustainLevel: 0.9, tremoloDepth: 0.6, tremoloRate: 46, tremoloShape: 'sawtooth', subOscLevel: 0.4, noiseMix: 0.25, noiseColor: 'pink', lowpassFreq: 1300, lowpassEnd: 1300, lowpassQ: 2, highpassFreq: 40, distortion: 0.4, reverb: 0.1, reverbDecay: 1, volume: 0.4 } },
    { id: 'veh-helicopter', name: 'Helicopter', category: 'Vehicles', loop: true, lockedParams: ['waveform', 'sustain', 'tremoloRate'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.05, decay: 0.1, sustain: 2, release: 0.2, sustainLevel: 0.9, tremoloDepth: 0.95, tremoloRate: 12, tremoloShape: 'sawtooth', lowpassFreq: 1100, lowpassEnd: 1100, highpassFreq: 40, distortion: 0.25, reverb: 0.1, reverbDecay: 1, volume: 0.55 },
        layers: [{ waveform: 'sine', baseFreq: 52, attack: 0.05, decay: 0.1, sustain: 2, release: 0.2, sustainLevel: 0.9, tremoloDepth: 0.9, tremoloRate: 12, tremoloShape: 'sawtooth', distortion: 0.3, lowpassFreq: 300, lowpassEnd: 300, highpassFreq: 20, reverb: 0.05, volume: 0.5 }] },
    { id: 'veh-hover', name: 'Hover Engine', category: 'Vehicles', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'triangle', baseFreq: 96, fmDepth: 1.2, fmRatio: 2, attack: 0.1, decay: 0.1, sustain: 2, release: 0.2, sustainLevel: 0.9, vibratoDepth: 2, vibratoRate: 5, tremoloDepth: 0.25, tremoloRate: 9, subOscLevel: 0.5, subOscDetune: 12, noiseMix: 0.1, noiseColor: 'pink', lowpassFreq: 1500, lowpassEnd: 1500, lowpassQ: 3, highpassFreq: 40, reverb: 0.1, reverbDecay: 1, volume: 0.4 } },
    { id: 'veh-ship-engine', name: 'Spaceship Engine', category: 'Vehicles', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'noise', noiseColor: 'brown', attack: 0.1, decay: 0.1, sustain: 2.4, release: 0.2, sustainLevel: 0.9, tremoloDepth: 0.2, tremoloRate: 7, lowpassFreq: 380, lowpassEnd: 380, highpassFreq: 20, distortion: 0.3, reverb: 0.15, reverbDecay: 1.4, volume: 0.55 },
        layers: [{ waveform: 'sawtooth', baseFreq: 62, fmDepth: 0.8, fmRatio: 1.5, attack: 0.1, decay: 0.1, sustain: 2.4, release: 0.2, sustainLevel: 0.9, tremoloDepth: 0.3, tremoloRate: 22, tremoloShape: 'sawtooth', subOscLevel: 0.5, subOscDetune: 12, lowpassFreq: 700, lowpassEnd: 700, lowpassQ: 5, highpassFreq: 30, reverb: 0.15, reverbDecay: 1.4, volume: 0.35 }] },
    { id: 'veh-takeoff', name: 'Spaceship Takeoff', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 1.6, decay: 0.2, sustain: 0.8, release: 1.2, sustainLevel: 0.8, lowpassFreq: 300, lowpassEnd: 7000, highpassFreq: 40, distortion: 0.35, reverb: 0.25, reverbDecay: 2.5, volume: 0.55 },
        layers: [{ waveform: 'sawtooth', baseFreq: 48, freqSlide: 2.2, fmDepth: 1, fmRatio: 2, attack: 1.2, decay: 0.2, sustain: 1, release: 1.4, sustainLevel: 0.8, tremoloDepth: 0.3, tremoloRate: 26, tremoloShape: 'sawtooth', lowpassFreq: 400, lowpassEnd: 4000, lowpassQ: 4, highpassFreq: 30, reverb: 0.25, reverbDecay: 2.5, volume: 0.3 }] },
    { id: 'veh-landing', name: 'Spaceship Landing', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.2, decay: 0.3, sustain: 1.2, release: 1.3, sustainLevel: 0.7, lowpassFreq: 6000, lowpassEnd: 250, highpassFreq: 40, distortion: 0.3, reverb: 0.25, reverbDecay: 2, volume: 0.5 },
        layers: [
            { waveform: 'sawtooth', baseFreq: 220, freqSlide: -2.2, fmDepth: 1, fmRatio: 2, attack: 0.2, decay: 0.3, sustain: 1.2, release: 1.3, sustainLevel: 0.7, tremoloDepth: 0.3, tremoloRate: 24, tremoloShape: 'sawtooth', lowpassFreq: 3500, lowpassEnd: 400, lowpassQ: 4, highpassFreq: 30, reverb: 0.25, reverbDecay: 2, volume: 0.28 },
            { waveform: 'sine', baseFreq: 70, delay: 2.7, pitchPeak: 14, pitchDecayTime: 0.08, attack: 0.002, decay: 0.2, sustain: 0.05, release: 0.5, sustainLevel: 0.3, noiseMix: 0.4, noiseColor: 'brown', distortion: 0.3, lowpassFreq: 600, lowpassEnd: 150, highpassFreq: 20, reverb: 0.3, reverbDecay: 1.6, volume: 0.7 }
        ] },
    { id: 'veh-thruster', name: 'Thruster Burst', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.01, decay: 0.1, sustain: 0.3, release: 0.45, sustainLevel: 0.7, tremoloDepth: 0.2, tremoloRate: 45, lowpassFreq: 7000, lowpassEnd: 700, highpassFreq: 120, distortion: 0.45, reverb: 0.15, reverbDecay: 1.2, volume: 0.55 } },
    { id: 'veh-warp', name: 'Warp Jump', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 90, freqSlide: 3, fmDepth: 2.5, fmRatio: 3, attack: 0.9, decay: 0.1, sustain: 0.1, release: 0.25, sustainLevel: 1, subOscLevel: 0.4, noiseMix: 0.25, lowpassFreq: 1200, lowpassEnd: 14000, lowpassQ: 6, highpassFreq: 40, echoMix: 0.4, echoTime: 0.12, echoFeedback: 0.5, reverb: 0.5, reverbDecay: 3, volume: 0.45 },
        layers: [{ waveform: 'noise', delay: 0.95, attack: 0.002, decay: 0.15, sustain: 0, release: 0.9, sustainLevel: 0.4, lowpassFreq: 9000, lowpassEnd: 300, highpassFreq: 40, distortion: 0.3, reverb: 0.5, reverbDecay: 3, volume: 0.6 }] },
    { id: 'veh-hatch', name: 'Hatch / Bay Door', category: 'Vehicles', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.1, decay: 0.1, sustain: 0.6, release: 0.3, sustainLevel: 0.8, tremoloDepth: 0.2, tremoloRate: 14, lowpassFreq: 1200, lowpassEnd: 2600, lowpassQ: 5, highpassFreq: 200, reverb: 0.25, reverbDecay: 1.4, volume: 0.4 },
        layers: [
            { waveform: 'square', baseFreq: 70, attack: 0.1, decay: 0.1, sustain: 0.6, release: 0.3, sustainLevel: 0.8, tremoloDepth: 0.5, tremoloRate: 30, tremoloShape: 'square', lowpassFreq: 500, lowpassEnd: 500, highpassFreq: 30, reverb: 0.2, reverbDecay: 1.4, volume: 0.25 },
            { waveform: 'noise', noiseColor: 'brown', delay: 1, attack: 0.001, decay: 0.05, sustain: 0, release: 0.2, sustainLevel: 0.3, lowpassFreq: 900, lowpassEnd: 200, highpassFreq: 20, distortion: 0.3, reverb: 0.25, reverbDecay: 1.4, volume: 0.7 }
        ] },

    // Nature & Ambience
    { id: 'wind', name: 'Wind', category: 'Nature & Ambience', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 0.2, decay: 0.1, sustain: 3, release: 0.3, sustainLevel: 0.9, tremoloDepth: 0.3, tremoloRate: 0.7, lowpassFreq: 700, lowpassEnd: 700, lowpassQ: 5, highpassFreq: 120, reverb: 0.15, reverbDecay: 1.5, volume: 0.5 } },
    { id: 'rain', name: 'Rain', category: 'Nature & Ambience', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'noise', attack: 0.1, decay: 0.1, sustain: 2.5, release: 0.3, sustainLevel: 0.9, tremoloDepth: 0.15, tremoloRate: 27, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 1800, reverb: 0.1, reverbDecay: 1, volume: 0.3 },
        layers: [{ waveform: 'noise', noiseColor: 'brown', attack: 0.1, decay: 0.1, sustain: 2.5, release: 0.3, sustainLevel: 0.9, lowpassFreq: 500, lowpassEnd: 500, highpassFreq: 40, reverb: 0.1, reverbDecay: 1, volume: 0.25 }] },
    { id: 'ocean', name: 'Ocean Wave', category: 'Nature & Ambience', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'pink', attack: 1.2, decay: 0.3, sustain: 0.3, release: 1.8, sustainLevel: 0.8, lowpassFreq: 500, lowpassEnd: 3500, highpassFreq: 80, reverb: 0.2, reverbDecay: 1.6, volume: 0.5 } },
    { id: 'campfire', name: 'Campfire', category: 'Nature & Ambience', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'noise', noiseColor: 'brown', attack: 0.1, decay: 0.1, sustain: 2.5, release: 0.3, sustainLevel: 0.9, tremoloDepth: 0.6, tremoloRate: 21, tremoloShape: 'sawtooth', lowpassFreq: 1800, lowpassEnd: 1800, highpassFreq: 150, distortion: 0.6, reverb: 0.05, reverbDecay: 0.6, volume: 0.5 },
        layers: [{ waveform: 'noise', attack: 0.1, decay: 0.1, sustain: 2.5, release: 0.3, sustainLevel: 0.9, tremoloDepth: 0.9, tremoloRate: 37, tremoloShape: 'square', bitCrush: 0.7, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 2500, reverb: 0.05, volume: 0.12 }] },
    { id: 'drip', name: 'Water Drip', category: 'Nature & Ambience', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 900, pitchPeak: -14, pitchDecayTime: 0.03, freqSlide: 0.9, attack: 0.001, decay: 0.03, sustain: 0.01, release: 0.08, sustainLevel: 0.5, lowpassFreq: 5000, lowpassEnd: 5000, lowpassQ: 6, highpassFreq: 200, echoMix: 0.3, echoTime: 0.16, echoFeedback: 0.4, reverb: 0.5, reverbDecay: 2, volume: 0.4 } },
    { id: 'thunder', name: 'Thunder', category: 'Nature & Ambience', lockedParams: ['waveform'],
        params: { waveform: 'noise', noiseColor: 'brown', attack: 0.01, decay: 0.4, sustain: 0.5, release: 2.2, sustainLevel: 0.6, tremoloDepth: 0.4, tremoloRate: 6, tremoloShape: 'sawtooth', lowpassFreq: 3000, lowpassEnd: 150, highpassFreq: 20, distortion: 0.5, reverb: 0.6, reverbDecay: 3.5, volume: 0.8 },
        layers: [{ waveform: 'noise', attack: 0.001, decay: 0.05, sustain: 0, release: 0.2, sustainLevel: 0.3, lowpassFreq: 9000, lowpassEnd: 1500, highpassFreq: 200, distortion: 0.6, reverb: 0.5, reverbDecay: 3, volume: 0.6 }] },
    { id: 'bubbles', name: 'Bubbles', category: 'Nature & Ambience', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 400, freqSlide: 1.5, attack: 0.01, decay: 0.05, sustain: 0.8, release: 0.15, sustainLevel: 0.9, vibratoDepth: 60, vibratoRate: 11, tremoloDepth: 1, tremoloRate: 11, tremoloShape: 'sawtooth', lowpassFreq: 2500, lowpassEnd: 2500, lowpassQ: 5, highpassFreq: 150, reverb: 0.2, reverbDecay: 1, volume: 0.35 } },
    { id: 'cave', name: 'Cave Drone', category: 'Nature & Ambience', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sine', baseFreq: 55, fmDepth: 1.2, fmRatio: 1.5, attack: 0.4, decay: 0.2, sustain: 3.5, release: 0.4, sustainLevel: 0.9, vibratoDepth: 1, vibratoRate: 0.6, tremoloDepth: 0.2, tremoloRate: 0.9, subOscLevel: 0.5, subOscDetune: 7, noiseMix: 0.15, noiseColor: 'brown', lowpassFreq: 500, lowpassEnd: 500, lowpassQ: 4, highpassFreq: 20, reverb: 0.7, reverbDecay: 4, volume: 0.45 } },
    { id: 'crickets', name: 'Crickets', category: 'Nature & Ambience', loop: true, lockedParams: ['waveform', 'sustain'],
        params: { waveform: 'sine', baseFreq: 4000, attack: 0.01, decay: 0.05, sustain: 1.6, release: 0.1, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 28, tremoloShape: 'square', lowpassFreq: 12000, lowpassEnd: 12000, highpassFreq: 3000, reverb: 0.1, reverbDecay: 1, volume: 0.15 },
        layers: [{ waveform: 'sine', baseFreq: 3700, attack: 0.01, decay: 0.05, sustain: 1.6, release: 0.1, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 23, tremoloShape: 'square', lowpassFreq: 12000, lowpassEnd: 12000, highpassFreq: 3000, reverb: 0.1, reverbDecay: 1, volume: 0.12 }] },

    // Creatures & Voices
    { id: 'growl', name: 'Growl', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 75, freqSlide: -0.3, fmDepth: 1.5, fmRatio: 0.5, attack: 0.08, decay: 0.1, sustain: 0.6, release: 0.35, sustainLevel: 0.9, vibratoDepth: 6, vibratoRate: 8, tremoloDepth: 0.7, tremoloRate: 27, tremoloShape: 'sawtooth', subOscLevel: 0.3, noiseMix: 0.25, noiseColor: 'pink', lowpassFreq: 900, lowpassEnd: 600, lowpassQ: 4, highpassFreq: 40, distortion: 0.55, reverb: 0.15, reverbDecay: 1, volume: 0.5 } },
    { id: 'roar', name: 'Monster Roar', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 110, pitchPeak: 7, pitchDecayTime: 0.25, freqSlide: -1, fmDepth: 2, fmRatio: 0.5, attack: 0.05, decay: 0.2, sustain: 0.7, release: 0.7, sustainLevel: 0.8, tremoloDepth: 0.6, tremoloRate: 33, tremoloShape: 'sawtooth', noiseMix: 0.3, lowpassFreq: 2200, lowpassEnd: 500, lowpassQ: 3, highpassFreq: 50, distortion: 0.7, reverb: 0.4, reverbDecay: 2.2, volume: 0.5 },
        layers: [{ waveform: 'noise', noiseColor: 'pink', attack: 0.05, decay: 0.2, sustain: 0.7, release: 0.7, sustainLevel: 0.8, tremoloDepth: 0.5, tremoloRate: 33, tremoloShape: 'sawtooth', lowpassFreq: 3500, lowpassEnd: 700, highpassFreq: 300, distortion: 0.5, reverb: 0.4, reverbDecay: 2.2, volume: 0.35 }] },
    { id: 'chirp', name: 'Bird Chirp', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 3200, pitchPeak: -9, pitchDecayTime: 0.04, freqSlide: 0.5, attack: 0.005, decay: 0.03, sustain: 0.05, release: 0.05, sustainLevel: 0.7, vibratoDepth: 150, vibratoRate: 28, lowpassFreq: 12000, lowpassEnd: 12000, highpassFreq: 1500, reverb: 0.15, reverbDecay: 1, volume: 0.25 },
        layers: [{ waveform: 'sine', baseFreq: 3600, delay: 0.16, pitchPeak: -9, pitchDecayTime: 0.04, freqSlide: 0.5, attack: 0.005, decay: 0.03, sustain: 0.05, release: 0.05, sustainLevel: 0.7, vibratoDepth: 150, vibratoRate: 28, lowpassFreq: 12000, lowpassEnd: 12000, highpassFreq: 1500, reverb: 0.15, reverbDecay: 1, volume: 0.25 }] },
    { id: 'squeak', name: 'Squeak', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 1900, pitchPeak: 7, pitchDecayTime: 0.05, freqSlide: -0.5, fmDepth: 0.6, fmRatio: 2, attack: 0.005, decay: 0.04, sustain: 0.03, release: 0.06, sustainLevel: 0.6, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 800, reverb: 0.08, reverbDecay: 0.6, volume: 0.3 } },
    { id: 'buzz', name: 'Insect Buzz', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 190, attack: 0.05, decay: 0.05, sustain: 1.2, release: 0.2, sustainLevel: 0.9, vibratoDepth: 14, vibratoRate: 19, tremoloDepth: 0.5, tremoloRate: 60, tremoloShape: 'sawtooth', lowpassFreq: 2600, lowpassEnd: 2600, lowpassQ: 3, highpassFreq: 300, distortion: 0.3, reverb: 0.05, reverbDecay: 0.6, volume: 0.25 } },
    { id: 'ghost', name: 'Ghost Wail', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 520, pitchPeak: -7, pitchDecayTime: 0.5, freqSlide: -0.6, attack: 0.4, decay: 0.3, sustain: 0.6, release: 1, sustainLevel: 0.8, vibratoDepth: 16, vibratoRate: 5, tremoloDepth: 0.3, tremoloRate: 4, subOscLevel: 0.2, subOscDetune: 7, noiseMix: 0.08, lowpassFreq: 3500, lowpassEnd: 3500, highpassFreq: 150, echoMix: 0.35, echoTime: 0.25, echoFeedback: 0.5, reverb: 0.7, reverbDecay: 3.5, volume: 0.35 } },
    { id: 'slime', name: 'Slime', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 180, pitchPeak: 12, pitchDecayTime: 0.12, freqSlide: -0.8, attack: 0.01, decay: 0.1, sustain: 0.12, release: 0.2, sustainLevel: 0.6, vibratoDepth: 25, vibratoRate: 15, tremoloDepth: 0.6, tremoloRate: 15, noiseMix: 0.2, lowpassFreq: 1200, lowpassEnd: 1200, lowpassQ: 9, highpassFreq: 50, reverb: 0.1, reverbDecay: 0.6, volume: 0.5 } },
    { id: 'creature-hurt', name: 'Creature Hurt', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'square', baseFreq: 420, squareDuty: 0.3, pitchPeak: 6, pitchDecayTime: 0.05, freqSlide: -1.1, attack: 0.003, decay: 0.05, sustain: 0.08, release: 0.15, sustainLevel: 0.6, vibratoDepth: 25, vibratoRate: 30, noiseMix: 0.15, lowpassFreq: 4000, lowpassEnd: 1200, lowpassQ: 3, highpassFreq: 120, distortion: 0.4, reverb: 0.1, reverbDecay: 0.6, volume: 0.4 } },
    { id: 'bark', name: 'Bark', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 260, pitchPeak: 8, pitchDecayTime: 0.04, freqSlide: -0.7, fmDepth: 1, fmRatio: 0.5, attack: 0.003, decay: 0.04, sustain: 0.04, release: 0.09, sustainLevel: 0.6, noiseMix: 0.3, lowpassFreq: 2600, lowpassEnd: 900, lowpassQ: 4, highpassFreq: 100, distortion: 0.5, reverb: 0.1, reverbDecay: 0.6, volume: 0.5 } },
    { id: 'hiss', name: 'Hiss', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'noise', attack: 0.03, decay: 0.1, sustain: 0.4, release: 0.3, sustainLevel: 0.8, tremoloDepth: 0.2, tremoloRate: 33, lowpassFreq: 12000, lowpassEnd: 9000, highpassFreq: 3500, reverb: 0.08, reverbDecay: 0.6, volume: 0.3 } },
    { id: 'evil-laugh', name: 'Evil Laugh', category: 'Creatures & Voices', lockedParams: ['waveform'],
        params: { waveform: 'sawtooth', baseFreq: 170, freqSlide: -0.5, fmDepth: 1, fmRatio: 0.5, attack: 0.01, decay: 0.05, sustain: 0.9, release: 0.3, sustainLevel: 0.9, vibratoDepth: 10, vibratoRate: 7, tremoloDepth: 1, tremoloRate: 7, tremoloShape: 'sawtooth', lowpassFreq: 1800, lowpassEnd: 1800, lowpassQ: 5, highpassFreq: 80, distortion: 0.4, reverb: 0.4, reverbDecay: 2, volume: 0.4 } },

    // Alarms & Signals
    { id: 'siren', name: 'Siren', category: 'Alarms & Signals', loop: true, lockedParams: ['waveform', 'sustain', 'vibratoRate'],
        params: { waveform: 'sawtooth', baseFreq: 760, attack: 0.05, decay: 0.05, sustain: 3.33, release: 0.1, sustainLevel: 0.9, vibratoDepth: 190, vibratoRate: 0.6, lowpassFreq: 3500, lowpassEnd: 3500, lowpassQ: 2, highpassFreq: 300, distortion: 0.15, reverb: 0.15, reverbDecay: 1.2, volume: 0.3 } },
    { id: 'alarm', name: 'Alarm', category: 'Alarms & Signals', loop: true, lockedParams: ['waveform', 'sustain', 'tremoloRate'],
        params: { waveform: 'square', baseFreq: 520, squareDuty: 0.4, attack: 0.005, decay: 0.02, sustain: 1.6, release: 0.05, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 2.5, tremoloShape: 'square', subOscLevel: 0.3, lowpassFreq: 2600, lowpassEnd: 2600, lowpassQ: 2, highpassFreq: 150, distortion: 0.3, reverb: 0.15, reverbDecay: 1, volume: 0.35 } },
    { id: 'beep', name: 'Timer Beep', category: 'Alarms & Signals', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 1000, attack: 0.002, decay: 0.01, sustain: 0.09, release: 0.02, sustainLevel: 1, lowpassFreq: 8000, lowpassEnd: 8000, highpassFreq: 200, reverb: 0.05, reverbDecay: 0.5, volume: 0.3 } },
    { id: 'countdown', name: 'Countdown', category: 'Alarms & Signals', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 800, attack: 0.002, decay: 0.01, sustain: 0.1, release: 0.03, sustainLevel: 1, lowpassFreq: 8000, lowpassEnd: 8000, highpassFreq: 200, reverb: 0.1, reverbDecay: 0.8, volume: 0.3 },
        layers: [
            { waveform: 'sine', baseFreq: 800, delay: 0.4, attack: 0.002, decay: 0.01, sustain: 0.1, release: 0.03, sustainLevel: 1, lowpassFreq: 8000, lowpassEnd: 8000, highpassFreq: 200, reverb: 0.1, reverbDecay: 0.8, volume: 0.3 },
            { waveform: 'sine', baseFreq: 1200, delay: 0.8, attack: 0.002, decay: 0.01, sustain: 0.4, release: 0.08, sustainLevel: 1, lowpassFreq: 8000, lowpassEnd: 8000, highpassFreq: 200, reverb: 0.1, reverbDecay: 0.8, volume: 0.3 }
        ] },
    { id: 'ping', name: 'Radar Ping', category: 'Alarms & Signals', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 1500, attack: 0.002, decay: 0.08, sustain: 0.01, release: 0.5, sustainLevel: 0.3, lowpassFreq: 9000, lowpassEnd: 5000, highpassFreq: 600, echoMix: 0.5, echoTime: 0.3, echoFeedback: 0.55, reverb: 0.5, reverbDecay: 2.5, volume: 0.35 } },
    { id: 'bell-toll', name: 'Bell Toll', category: 'Alarms & Signals', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'sine', baseFreq: 196, fmDepth: 2.2, fmRatio: 3.51, attack: 0.002, decay: 0.8, sustain: 0.2, release: 2.4, sustainLevel: 0.35, tremoloDepth: 0.1, tremoloRate: 3, subOscLevel: 0.3, subOscDetune: 12, lowpassFreq: 5000, lowpassEnd: 1200, highpassFreq: 60, reverb: 0.6, reverbDecay: 3.5, volume: 0.45 } },
    { id: 'gong', name: 'Gong', category: 'Alarms & Signals', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'sine', baseFreq: 110, fmDepth: 3.5, fmRatio: 1.47, attack: 0.005, decay: 1, sustain: 0.3, release: 2.6, sustainLevel: 0.4, noiseMix: 0.1, lowpassFreq: 4000, lowpassEnd: 700, highpassFreq: 40, reverb: 0.6, reverbDecay: 3.5, volume: 0.5 } },
    { id: 'whistle', name: 'Whistle', category: 'Alarms & Signals', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 2100, pitchPeak: -3, pitchDecayTime: 0.05, attack: 0.01, decay: 0.03, sustain: 0.35, release: 0.08, sustainLevel: 0.9, vibratoDepth: 30, vibratoRate: 30, noiseMix: 0.12, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 1200, reverb: 0.15, reverbDecay: 1, volume: 0.3 } },
    { id: 'comm', name: 'Comm Signal', category: 'Alarms & Signals', lockedParams: ['waveform'],
        params: { waveform: 'sine', baseFreq: 1400, attack: 0.005, decay: 0.02, sustain: 0.5, release: 0.03, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 22, tremoloShape: 'square', lowpassFreq: 7000, lowpassEnd: 7000, highpassFreq: 400, reverb: 0.08, reverbDecay: 0.6, volume: 0.2 },
        layers: [{ waveform: 'sine', baseFreq: 1750, attack: 0.005, decay: 0.02, sustain: 0.5, release: 0.03, sustainLevel: 0.9, tremoloDepth: 1, tremoloRate: 22, tremoloShape: 'square', lowpassFreq: 7000, lowpassEnd: 7000, highpassFreq: 400, reverb: 0.08, reverbDecay: 0.6, volume: 0.2 }] },

    // Instruments for the Pattern grid
    { id: 'inst-kick', name: 'Kick Drum', category: 'Instrument', lockedParams: ['waveform', 'baseFreq', 'attack'],
        params: { waveform: 'sine', baseFreq: 55, pitchPeak: 24, pitchDecayTime: 0.05, attack: 0.001, decay: 0.12, sustain: 0.01, release: 0.15, sustainLevel: 0.3, distortion: 0.25, lowpassFreq: 2000, lowpassEnd: 300, highpassFreq: 20, reverb: 0.05, reverbDecay: 0.5, volume: 0.8 } },
    { id: 'inst-snare', name: 'Snare Drum', category: 'Instrument', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'noise', attack: 0.001, decay: 0.08, sustain: 0, release: 0.12, sustainLevel: 0.2, lowpassFreq: 9000, lowpassEnd: 4000, highpassFreq: 600, reverb: 0.1, reverbDecay: 0.6, volume: 0.5 },
        layers: [{ waveform: 'triangle', baseFreq: 190, pitchPeak: 8, pitchDecayTime: 0.03, attack: 0.001, decay: 0.06, sustain: 0, release: 0.08, sustainLevel: 0.2, lowpassFreq: 3000, lowpassEnd: 800, highpassFreq: 80, reverb: 0.1, reverbDecay: 0.6, volume: 0.5 }] },
    { id: 'inst-hat', name: 'Hi-Hat', category: 'Instrument', lockedParams: ['waveform', 'attack'],
        params: { waveform: 'noise', attack: 0.001, decay: 0.02, sustain: 0, release: 0.04, sustainLevel: 0.2, lowpassFreq: 14000, lowpassEnd: 10000, highpassFreq: 6000, reverb: 0.03, reverbDecay: 0.3, volume: 0.3 } },
    { id: 'inst-flute', name: 'Flute', category: 'Instrument', lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak'],
        params: { waveform: 'sine', baseFreq: 523.25, attack: 0.06, decay: 0.05, sustain: 0.35, release: 0.15, sustainLevel: 0.85, vibratoDepth: 5, vibratoRate: 5.5, subOscLevel: 0.1, subOscDetune: 12, noiseMix: 0.08, lowpassFreq: 4500, lowpassEnd: 4500, highpassFreq: 300, reverb: 0.3, reverbDecay: 1.6, volume: 0.4 } },
    { id: 'inst-organ', name: 'Organ', category: 'Instrument', lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak'],
        params: { waveform: 'square', baseFreq: 261.63, attack: 0.01, decay: 0.02, sustain: 0.4, release: 0.08, sustainLevel: 0.9, tremoloDepth: 0.15, tremoloRate: 6.5, subOscLevel: 0.6, subOscDetune: 12, lowpassFreq: 2800, lowpassEnd: 2800, highpassFreq: 60, reverb: 0.35, reverbDecay: 1.8, volume: 0.3 } },
    { id: 'inst-chip', name: 'Chip Lead', category: 'Instrument', lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak'],
        params: { waveform: 'square', baseFreq: 440, squareDuty: 0.25, attack: 0.002, decay: 0.03, sustain: 0.15, release: 0.05, sustainLevel: 0.7, vibratoDepth: 6, vibratoRate: 7, bitCrush: 0.3, lowpassFreq: 9000, lowpassEnd: 9000, highpassFreq: 100, reverb: 0, volume: 0.3 } },
    { id: 'inst-marimba', name: 'Marimba', category: 'Instrument', lockedParams: ['waveform', 'baseFreq', 'freqSlide', 'pitchPeak'],
        params: { waveform: 'sine', baseFreq: 392, fmDepth: 1.5, fmRatio: 4, attack: 0.001, decay: 0.12, sustain: 0, release: 0.25, sustainLevel: 0.15, lowpassFreq: 6000, lowpassEnd: 1500, highpassFreq: 80, reverb: 0.2, reverbDecay: 1.2, volume: 0.45 } }
];

// What every sound starts from: the Custom archetype's values, and the newer parameters at "off".
const SFX_BASE = Object.freeze({
    ...ARCHETYPES[0].params,
    delay: 0, bitCrush: 0, fmDepth: 0, fmRatio: 2, tremoloShape: 'sine', noiseColor: 'white',
    echoMix: 0, echoTime: 0.18, echoFeedback: 0.35, endLevel: 0,
    scatterCount: 0, scatterTime: 0.6, scatterPitch: 7, scatterFade: 0.6
});
// The most sounds one design layers together.
const SFX_MAX_LAYERS = 4;
// The list's sections, in the order shown.
const SFX_CATEGORIES = ['Starter', 'Interface', 'Pickups & Rewards', 'Combat', 'Breaking & Debris', 'Weapons & Sci-Fi', 'Magic', 'Movement',
    'Doors & Machines', 'Vehicles', 'Nature & Ambience', 'Creatures & Voices', 'Alarms & Signals', 'Instrument'];
for (const a of ARCHETYPES) {
    a.params = { ...SFX_BASE, ...a.params };
    a.layers = (a.layers || []).slice(0, SFX_MAX_LAYERS - 1).map(layer => ({ ...SFX_BASE, ...layer }));
    // Every sound starts at full volume: its loudest layer at 1, the others keeping their balance beside it. (The
    // volumes written above are that balance; the finished sound's loudness is the Volume slider's, see sfxLevel.)
    const loudest = Math.max(a.params.volume, ...a.layers.map(layer => layer.volume));
    if (loudest > 0) for (const params of [a.params, ...a.layers]) params.volume = +(params.volume / loudest).toFixed(2);
    a.lockedParams = a.lockedParams || ['waveform'];
    a.loop = !!a.loop;
}

// ─── Param schema ─────────────────────────────────────────────────────────────
// A slider: min, max, step; `scale` is how the slider's travel maps to the value ('log' and 'pow' give the low end
// most of the travel, where the ear tells values apart); `unit` is shown after the number; `lo` and `hi` say in a
// word what each end sounds like; `amount` marks an effect that is off at its minimum (Randomize leaves most of
// those off); `jitter` scales how far Randomize moves it.
const PARAM_SCHEMA = [
    { key: 'waveform', label: 'Waveform', type: 'select', group: 'Source',
        options: [
            { value: 'sine',     label: 'Sine' },
            { value: 'square',   label: 'Square¦wave' },
            { value: 'sawtooth', label: 'Sawtooth' },
            { value: 'triangle', label: 'Triangle' },
            { value: 'noise',    label: 'Noise' },
            { value: 'karplus',  label: 'Karplus (Pluck)' }
        ],
        description: 'Source type. Karplus synthesises a plucked string via physical modelling.'
    },
    { key: 'volume',       label: 'Volume',         type: 'slider', group: 'Source', min: 0,    max: 1,      step: 0.01,   lo: 'quiet', hi: 'loud', description: 'How loud the finished sound is. With layers, how loud each is beside the others.' },
    { key: 'squareDuty',   label: 'Square Duty',    type: 'slider', group: 'Source', min: 0.05, max: 0.95,   step: 0.01,   lo: 'narrow', hi: 'wide', description: 'Duty cycle of the square wave (0.5 = symmetric). Ignored for other waveforms.' },
    { key: 'distortion',   label: 'Distortion',     type: 'slider', group: 'Source', min: 0,    max: 1,      step: 0.01,   lo: 'clean', hi: 'harsh', amount: true, description: 'Waveshaper distortion amount. For Karplus: pluck hardness (0 = mellow, 1 = bright/clicky).' },
    { key: 'bitCrush',     label: 'Bit Crush',      type: 'slider', group: 'Source', min: 0,    max: 1,      step: 0.01,   lo: 'clean', hi: 'crunchy', amount: true, description: 'Cuts the sound into coarse steps, like an old game console or a broken speaker.' },
    { key: 'subOscLevel',  label: 'Sub-Osc Level',  type: 'slider', group: 'Source', min: 0,    max: 1,      step: 0.01,   lo: 'off', hi: 'full', amount: true, description: 'Level of a second sine oscillator layered with the main source (adds low-end weight to Noise too). Not available for Karplus.' },
    { key: 'subOscDetune', label: 'Sub-Osc Detune', type: 'slider', group: 'Source', min: -24,  max: 24,     step: 0.5,    unit: 'st', lo: 'lower', hi: 'higher', jitter: 0.3, description: 'Sub-oscillator detune in semitones. -12 = one octave down (adds bass weight). Positive = chorus.' },
    { key: 'fmDepth',      label: 'FM Amount',      type: 'slider', group: 'Source', min: 0,    max: 8,      step: 0.05,   scale: 'pow', lo: 'pure', hi: 'metallic', amount: true, description: 'A second pitch shakes the first very fast. A little gives bells and glass, a lot gives metal, engines and robots. Not available for Noise or Karplus.' },
    { key: 'fmRatio',      label: 'FM Ratio',       type: 'slider', group: 'Source', min: 0.25, max: 8,      step: 0.01,   scale: 'log', unit: '×', lo: 'growl', hi: 'bell', description: 'The shaking pitch as a multiple of the main one. Whole numbers ring in tune; in-between values clang.' },
    { key: 'ksDampening',  label: 'KS Dampening',   type: 'slider', group: 'Source', min: 0.9,  max: 0.9999, step: 0.0001, lo: 'short', hi: 'ringing', jitter: 0.3, description: 'Karplus-Strong string dampening. Higher = longer ringing decay. Only affects Karplus waveform.' },

    { key: 'delay',        label: 'Start Delay',   type: 'slider', group: 'Envelope', min: 0, max: 3, step: 0.001,  scale: 'pow', unit: 's', lo: 'at once', hi: 'later', description: 'When this layer starts after the first one. Only matters with more than one layer.' },
    { key: 'attack',       label: 'Attack',        type: 'slider', group: 'Envelope', min: 0, max: 2, step: 0.001, scale: 'pow', unit: 's', lo: 'snappy', hi: 'swelling', description: 'Time (s) from silence to peak volume.' },
    { key: 'decay',        label: 'Decay',         type: 'slider', group: 'Envelope', min: 0, max: 2, step: 0.001, scale: 'pow', unit: 's', lo: 'short', hi: 'long', description: 'Time (s) from peak to sustain level.' },
    { key: 'sustainLevel', label: 'Sustain Level', type: 'slider', group: 'Envelope', min: 0, max: 1, step: 0.01,  lo: 'drops away', hi: 'holds', description: 'Relative gain during sustain (fraction of peak).' },
    { key: 'sustain',      label: 'Sustain Time',  type: 'slider', group: 'Envelope', min: 0, max: 6, step: 0.001,  scale: 'pow', unit: 's', lo: 'short', hi: 'long', description: 'Time (s) at sustain level.' },
    { key: 'release',      label: 'Release',       type: 'slider', group: 'Envelope', min: 0, max: 4, step: 0.001,  scale: 'pow', unit: 's', lo: 'cut off', hi: 'fades out', description: 'Time (s) from sustain back to silence.' },

    { key: 'endLevel',     label: 'End Level',     type: 'slider', group: 'Envelope', min: 0, max: 1, step: 0.01,  lo: 'fades out', hi: 'cut off', amount: true, description: 'How loud the sound still is at its very end, as a share of its peak. Above 0 it stops short instead of fading to silence.' },

    { key: 'baseFreq',       label: 'Base Frequency', type: 'slider', group: 'Pitch', min: 20,  max: 4000, step: 0.01, scale: 'log', unit: 'Hz', lo: 'deep', hi: 'shrill', jitter: 0.5, description: 'Pitch at the stable point of the sound (Hz). For Karplus this sets the string length.' },
    { key: 'freqSlide',      label: 'Pitch Slide',    type: 'slider', group: 'Pitch', min: -3,  max: 3,    step: 0.01, unit: 'oct', lo: 'falls', hi: 'rises', jitter: 0.35, description: 'Octave change over the full duration. +1 = one octave up, -1 = down.' },
    { key: 'pitchPeak',      label: 'Pitch Peak',     type: 'slider', group: 'Pitch', min: -24, max: 24,   step: 0.5,  unit: 'st', lo: 'starts low', hi: 'starts high', jitter: 0.5, description: 'Semitone offset at the very start. Bends to base frequency over Pitch Decay time. Positive = starts sharp (coin blip), negative = starts flat (drop).' },
    { key: 'pitchDecayTime', label: 'Pitch Decay',    type: 'slider', group: 'Pitch', min: 0,   max: 1,    step: 0.001, scale: 'pow', unit: 's', lo: 'snaps', hi: 'bends slowly', description: 'Time (s) for pitch to return from peak to base frequency. 0 = instant snap, 1 = very slow bend.' },
    { key: 'vibratoDepth',   label: 'Vibrato Depth',  type: 'slider', group: 'Pitch', min: 0,   max: 200,  step: 0.5,  scale: 'pow', unit: 'Hz', lo: 'steady', hi: 'warbling', amount: true, description: 'Pitch wobble amount (Hz).' },
    { key: 'vibratoRate',    label: 'Vibrato Rate',   type: 'slider', group: 'Pitch', min: 0.5, max: 30,   step: 0.1,  scale: 'log', unit: 'Hz', lo: 'slow', hi: 'fast', description: 'Pitch wobble speed (Hz).' },

    { key: 'tremoloDepth', label: 'Tremolo Depth', type: 'slider', group: 'Modulation', min: 0,   max: 1,  step: 0.01, lo: 'steady', hi: 'pulsing', amount: true, description: 'Volume wobble depth. 0 = none, 1 = amplitude oscillates fully (0 to peak). Creates "wa-wa" or alarm effects.' },
    { key: 'tremoloRate',  label: 'Tremolo Rate',  type: 'slider', group: 'Modulation', min: 0.5, max: 60, step: 0.1,  scale: 'log', unit: 'Hz', lo: 'slow swell', hi: 'buzz', description: 'Volume wobble speed (Hz). Low = slow swell, high = motorboat / buzzer.' },
    { key: 'tremoloShape', label: 'Tremolo Shape', type: 'select', group: 'Modulation',
        options: [
            { value: 'sine',     label: 'Sine' },
            { value: 'triangle', label: 'Triangle' },
            { value: 'square',   label: 'Square¦wave' },
            { value: 'sawtooth', label: 'Sawtooth' }
        ],
        description: 'How the volume wobbles: Sine swells smoothly, Square switches on and off (alarms, rotor blades), Sawtooth chugs (engines, gears).'
    },

    { key: 'lowpassFreq',  label: 'Lowpass Start',    type: 'slider', group: 'Filter', min: 100, max: 22050, step: 1,   scale: 'log', unit: 'Hz', lo: 'muffled', hi: 'bright', jitter: 0.6, description: 'Lowpass cutoff at the START. Sweeps to Lowpass End over the duration.' },
    { key: 'lowpassEnd',   label: 'Lowpass End',      type: 'slider', group: 'Filter', min: 100, max: 22050, step: 1,   scale: 'log', unit: 'Hz', lo: 'muffled', hi: 'bright', jitter: 0.6, description: 'Lowpass cutoff at the END. Different from Start = filter sweep.' },
    { key: 'lowpassQ',     label: 'Lowpass Resonance',type: 'slider', group: 'Filter', min: 0.1, max: 20,    step: 0.1, scale: 'log', lo: 'smooth', hi: 'whistling', jitter: 0.5, description: 'Q at the lowpass cutoff. Higher = sharper resonant peak (synth laser). 1 = flat rolloff.' },
    { key: 'highpassFreq', label: 'Highpass Cutoff',  type: 'slider', group: 'Filter', min: 0,   max: 8000,  step: 1,   scale: 'pow', unit: 'Hz', lo: 'full', hi: 'thin', jitter: 0.5, description: 'Filter out frequencies below this (Hz). Higher = thinner/brighter tone.' },

    { key: 'noiseMix',     label: 'Noise Mix',     type: 'slider', group: 'Texture', min: 0,    max: 1,   step: 0.01, lo: 'pure', hi: 'gritty', amount: true, description: 'Mix white noise into the signal for grit. 0 = pure oscillator, 1 = full noise overlay.' },
    { key: 'noiseColor',   label: 'Noise Colour',  type: 'select', group: 'Texture',
        options: [
            { value: 'white', label: 'White (hiss)' },
            { value: 'pink',  label: 'Pink (rush)' },
            { value: 'brown', label: 'Brown (rumble)' }
        ],
        description: 'What the noise is made of: White hisses like steam, Pink rushes like wind or surf, Brown rumbles like an engine or thunder.'
    },
    { key: 'reverb',       label: 'Reverb Amount', type: 'slider', group: 'Texture', min: 0,    max: 1,   step: 0.01, lo: 'dry', hi: 'cavern', description: 'Spatial decay tail (wet mix). 0 = dry, 1 = mostly wet.' },
    { key: 'reverbDecay',  label: 'Reverb Decay',  type: 'slider', group: 'Texture', min: 0.1,  max: 4,   step: 0.05, unit: 's', lo: 'small room', hi: 'huge hall', description: 'How long the reverb tail lasts (seconds).' },
    { key: 'echoMix',      label: 'Echo Amount',   type: 'slider', group: 'Texture', min: 0,    max: 1,   step: 0.01, lo: 'none', hi: 'loud repeats', amount: true, description: 'Repeats of the sound after it, like a shout in a canyon.' },
    { key: 'echoTime',     label: 'Echo Time',     type: 'slider', group: 'Texture', min: 0.02, max: 0.6, step: 0.01, scale: 'log', unit: 's', lo: 'tight', hi: 'far apart', description: 'The gap between one repeat and the next (seconds).' },
    { key: 'echoFeedback', label: 'Echo Repeats',  type: 'slider', group: 'Texture', min: 0,    max: 0.9, step: 0.01, lo: 'one', hi: 'many', description: 'How much of each repeat feeds the next: higher gives more repeats.' },

    // Scatter (owner, 2026-12-13: nothing in the generator could break, shatter or crack): the layer played again as
    // many fragments at random times and pitches after its first strike, for glass, debris, crackle and sparks.
    { key: 'scatterCount', label: 'Fragments',      type: 'slider', group: 'Scatter', min: 0,    max: 48,  step: 1,    lo: 'one', hi: 'a shower', amount: true, description: 'How many more times the layer sounds after its first strike, at random times and pitches: shards of glass, falling debris, crackle, sparks.' },
    { key: 'scatterTime',  label: 'Scatter Time',   type: 'slider', group: 'Scatter', min: 0.02, max: 3,   step: 0.01, scale: 'log', unit: 's', lo: 'one burst', hi: 'a long trickle', description: 'How long the fragments keep coming (seconds). Most fall early, fewer later, as debris settles.' },
    { key: 'scatterPitch', label: 'Pitch Spread',   type: 'slider', group: 'Scatter', min: 0,    max: 24,  step: 0.5,  unit: 'st', lo: 'all alike', hi: 'all different', description: 'How far each fragment\'s pitch and brightness may stray from the layer\'s, up or down (semitones).' },
    { key: 'scatterFade',  label: 'Fragment Fade',  type: 'slider', group: 'Scatter', min: 0,    max: 1,   step: 0.01, lo: 'even', hi: 'dies away', description: 'How much quieter the later fragments are than the first.' }
];
const SFX_SCHEMA = new Map(PARAM_SCHEMA.map(schema => [schema.key, schema]));

/** `value` held to a slider's limits and set on its step. */
function sfxSnap(schema, value) {
    const stepped = Math.round((value - schema.min) / schema.step) * schema.step + schema.min;
    return +Math.max(schema.min, Math.min(schema.max, stepped)).toFixed(6);
}

/** Where a value sits along its slider's travel, 0 to 1. */
function sfxToPos(schema, value) {
    const v = Math.max(schema.min, Math.min(schema.max, value)), span = schema.max - schema.min;
    if (schema.scale === 'log') return Math.log(v / schema.min) / Math.log(schema.max / schema.min);
    if (schema.scale === 'pow') return Math.cbrt((v - schema.min) / span);
    return (v - schema.min) / span;
}

/** The value at a point of a slider's travel (0 to 1), on its step. */
function sfxFromPos(schema, pos) {
    const t = Math.max(0, Math.min(1, pos)), span = schema.max - schema.min;
    if (schema.scale === 'log') return sfxSnap(schema, schema.min * Math.pow(schema.max / schema.min, t));
    if (schema.scale === 'pow') return sfxSnap(schema, schema.min + span * t * t * t);
    return sfxSnap(schema, schema.min + span * t);
}

/** How many decimals a slider's number shows. */
function sfxDigits(schema) {
    return schema.step >= 1 ? 0 : schema.step >= 0.1 ? 1 : schema.step >= 0.01 ? 2 : schema.step >= 0.001 ? 3 : 4;
}

/** Whether a parameter does nothing for this sound as it stands (the other waveform's, an effect that is off, or unused in Pattern mode). */
function sfxUnused(key, p, layerCount, mode = 'sound') {
    const wave = p.waveform, oscillator = wave !== 'noise' && wave !== 'karplus';
    const hasSub = wave !== 'karplus' && (p.subOscLevel || 0) > 0.001;
    const pitchedNoise = wave === 'noise' && hasSub;
    switch (key) {
        case 'squareDuty': return wave !== 'square';
        case 'ksDampening': return wave !== 'karplus';
        case 'subOscLevel': return wave === 'karplus' || (wave === 'noise' && !hasSub);
        case 'subOscDetune': return !hasSub;
        case 'fmDepth': return !oscillator;
        case 'fmRatio': return !oscillator || !(p.fmDepth > 0.01);
        case 'freqSlide': return mode === 'pattern' || (wave === 'noise' && !pitchedNoise);
        case 'baseFreq': case 'pitchPeak': return wave === 'noise' && !pitchedNoise;
        case 'vibratoDepth': return wave === 'noise';
        case 'pitchDecayTime': return (wave === 'noise' && !pitchedNoise) || !(Math.abs(p.pitchPeak) > 0.1);
        case 'vibratoRate': return wave === 'noise' || !(p.vibratoDepth > 0.1);
        case 'tremoloRate': case 'tremoloShape': return !(p.tremoloDepth > 0.01);
        case 'noiseMix': return wave === 'noise';
        case 'noiseColor': return wave !== 'noise' && !(p.noiseMix > 0.005);
        case 'reverbDecay': return !(p.reverb > 0.005);
        case 'echoTime': case 'echoFeedback': return !(p.echoMix > 0.005);
        case 'delay': return layerCount < 2;
        case 'scatterTime': case 'scatterPitch': case 'scatterFade': return !(p.scatterCount >= 1);
        default: return false;
    }
}

/** `params` moved at random by up to `strength` of each slider's travel; `locked` keys and the choices stay. */
function sfxJitter(params, strength, locked, rand = Math.random) {
    const out = { ...params };
    for (const schema of PARAM_SCHEMA) {
        // When a layer starts and how loud it is are the user's: Randomize leaves both where they were set.
        if (schema.type !== 'slider' || schema.key === 'delay' || schema.key === 'volume' || (locked && locked.has(schema.key))) continue;
        // An effect that is off mostly stays off: every sound gaining echo, crush and FM at once is a mess.
        if (schema.amount && out[schema.key] <= schema.min + 1e-9 && rand() > (strength > 0.5 ? 0.25 : 0.08)) continue;
        const moved = sfxToPos(schema, out[schema.key]) + (rand() - 0.5) * 2 * strength * (schema.jitter || 1);
        out[schema.key] = sfxFromPos(schema, moved);
    }
    return out;
}

// ─── Synth ────────────────────────────────────────────────────────────────────
function makeDistortionCurve(amount) {
    const k = amount * 100;
    const n = 256;
    const curve = new Float32Array(n);
    const deg = Math.PI / 180;
    for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
    }
    return curve;
}

/** A staircase for the bit crusher: 64 steps at the lightest, 2 at the heaviest. */
function makeCrushCurve(amount) {
    const half = Math.max(2, Math.round(2 + Math.pow(1 - amount, 2) * 62)) / 2, n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) curve[i] = Math.round(((i * 2) / (n - 1) - 1) * half) / half;
    return curve;
}

/** A pulse wave of the given duty (the built-in square is always half on, half off). */
function sfxPulseWave(ctx, duty) {
    const n = 64, real = new Float32Array(n), imag = new Float32Array(n);
    for (let k = 1; k < n; k++) real[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
    return ctx.createPeriodicWave(real, imag);
}

/** Noise of a colour from the seeded stream, one draw a sample whatever the colour. */
function sfxFillNoise(data, color, rand) {
    if (color === 'pink') {
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < data.length; i++) {
            const w = rand() * 2 - 1;
            b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.96900 * b2 + w * 0.1538520;
            b3 = 0.86650 * b3 + w * 0.3104856; b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
            data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
            b6 = w * 0.115926;
        }
    } else if (color === 'brown') {
        let last = 0;
        for (let i = 0; i < data.length; i++) { last = (last + 0.02 * (rand() * 2 - 1)) / 1.02; data[i] = last * 3.5; }
    } else {
        for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;
    }
}

/** A sound's own length (s), without what rings on after it. */
function sfxDuration(p) { return p.attack + p.decay + p.sustain + p.release; }

/** How much later than its first strike a layer's last fragment may start (s): Scatter Time when it has fragments. */
function sfxScatterSpan(p) { return p.scatterCount >= 1 ? (p.scatterTime || 0) : 0; }

/** How long a sound rings on after its envelope closes (s): the reverb's tail and the echo's repeats. */
function sfxTail(p) {
    const reverb = p.reverb > 0 ? p.reverbDecay : 0;
    const feedback = Math.max(0.05, Math.min(0.9, p.echoFeedback || 0));
    const echo = p.echoMix > 0.005 ? Math.min(3, (p.echoTime || 0.18) * Math.ceil(Math.log(0.02) / Math.log(feedback))) : 0;
    return reverb + echo;
}

/**
 * The layers that sound and when each starts (s): muted ones are left out, and the earliest starts at 0 whatever
 * its Start Delay, so a sound never begins with silence.
 */
function sfxStarts(layers) {
    const playing = layers.filter(layer => layer && !layer.muted);
    const first = playing.reduce((min, layer) => Math.min(min, layer.params.delay || 0), Infinity);
    return playing.map(layer => ({ layer, start: (layer.params.delay || 0) - first }));
}

/** A pattern's notes in a fixed order (by step, then row), so one seed gives every note the same noise each time. */
function sfxPatternOrder(pattern) {
    const key = cell => cell.split(',').map(Number);
    return Array.from(pattern).sort((a, b) => { const [ra, sa] = key(a), [rb, sb] = key(b); return sa - sb || ra - rb; });
}

/** `(params, seed)` or a list of layers, as a list of layers. */
function sfxAsLayers(layers, seed) {
    return Array.isArray(layers) ? layers : [{ params: layers, seed }];
}

const SFX_MAX_MAKEUP_GAIN = 32;

/** Turn a rendered sound down so its loudest sample fits (never up); answers the peak it had. */
function sfxLimit(buffer, ceiling = 0.98) {
    const channels = [];
    for (let c = 0; c < (buffer.numberOfChannels || 1); c++) channels.push(buffer.getChannelData(c));
    let peak = 0;
    for (const data of channels) {
        for (let i = 0; i < data.length; i++) {
            const raw = data[i];
            if (!Number.isFinite(raw)) { data[i] = 0; continue; }
            const v = Math.abs(raw);
            if (v > peak) peak = v;
        }
    }
    if (peak > ceiling) { const gain = ceiling / peak; for (const data of channels) for (let i = 0; i < data.length; i++) data[i] *= gain; }
    return peak;
}

/**
 * A rendered sound brought to the loudness its Volume asks for: its loudest sample at the loudest playing layer's
 * Volume (1 is as loud as a file holds), with the layers' balance kept. Filters and effects take
 * loudness away unevenly, so without this one sound bakes at a quarter of another's level. Answers the peak it has now.
 */
function sfxLevel(buffer, layers) {
    const loudest = sfxStarts(layers).reduce((max, { layer }) => Math.max(max, layer.params.volume || 0), 0);
    const target = Math.min(0.98, loudest);
    const channels = [];
    for (let c = 0; c < (buffer.numberOfChannels || 1); c++) channels.push(buffer.getChannelData(c));
    let peak = 0;
    for (const data of channels) {
        for (let i = 0; i < data.length; i++) {
            const raw = data[i];
            if (!Number.isFinite(raw)) { data[i] = 0; continue; }
            const v = Math.abs(raw);
            if (v > peak) peak = v;
        }
    }
    if (peak < 1e-5 || !(target > 0)) return peak;
    const gain = Math.min(target / peak, SFX_MAX_MAKEUP_GAIN);
    for (const data of channels) for (let i = 0; i < data.length; i++) data[i] *= gain;
    return Math.min(target, peak * gain);
}

/**
 * Extra sustain time (s) rendered past the first layer's sustain when Loop is on, so sfxMakeLoop's
 * crossfade tail overlaps the start without shortening the loop body below `sustain` (preserving integer LFO cycles).
 */
function sfxLoopPad(layers) {
    const first = sfxStarts(layers)[0];
    const sustain = first ? (first.layer.params.sustain || 0) : 0;
    if (sustain < 0.1) return 0;
    return Math.min(0.3, sustain * 3 / 7);
}

/**
 * A seamless loop cut from `buffer`: `length` seconds from `start`, whose last part is faded into its first so the
 * end runs into the beginning without a click. Null when the stretch is too short to loop.
 */
function sfxMakeLoop(buffer, start, length, makeBuffer) {
    const rate = buffer.sampleRate, from = Math.max(0, Math.floor(start * rate));
    const region = Math.min(Math.floor(length * rate), buffer.length - from);
    const fade = Math.floor(Math.min(region * 0.3, 0.3 * rate)), out = region - fade;
    if (fade < 64 || out < rate * 0.1) return null;
    const channels = buffer.numberOfChannels || 1, loop = makeBuffer(channels, out, rate);
    for (let c = 0; c < channels; c++) {
        const source = buffer.getChannelData(c), target = loop.getChannelData(c);
        for (let i = 0; i < out; i++) {
            if (i >= fade) { target[i] = source[from + i]; continue; }
            const t = (i / fade) * Math.PI / 2;
            target[i] = source[from + i] * Math.sin(t) + source[from + out + i] * Math.cos(t);
        }
    }
    return loop;
}

class SfxSynth {
    constructor() {
        this.liveCtx = null;
        this._activeNodes = [];
        this._voice = null;
    }

    _ensureLive() {
        if (!this.liveCtx) this.liveCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (this.liveCtx.state === 'suspended') this.liveCtx.resume();
    }

    stop() {
        for (const n of this._activeNodes) {
            try { if (n.stop) n.stop(); } catch (e) {}
            try { n.disconnect(); } catch (e) {}
        }
        this._activeNodes = [];
        this._voice = null;
    }

    /** Stop playback and release the live AudioContext so slots do not leak on detach. */
    close() {
        this.stop();
        const ctx = this.liveCtx;
        this.liveCtx = null;
        if (ctx && typeof ctx.close === 'function') {
            try {
                const res = ctx.close();
                if (res && typeof res.catch === 'function') res.catch(() => {});
            } catch (e) {}
        }
    }

    /** The random stream for one play or render: seeded when a seed is given, else Math.random. */
    _rand(seed) { return Number.isInteger(seed) ? sfxRandom(seed) : Math.random; }

    /** Play a rendered sound now: what is heard is the very buffer Bake & Save writes. `loop` repeats it. */
    playBuffer(buffer, { loop = false, rate = 1 } = {}) {
        this._ensureLive();
        this.stop();
        const ctx = this.liveCtx, source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = !!loop;
        source.playbackRate.value = rate;
        source.connect(ctx.destination);
        source.start(ctx.currentTime + 0.01);
        this._activeNodes = [source];
        this._voice = source;
        source.onended = () => { if (this._voice === source) { this._voice = null; this._activeNodes = []; } };
    }

    /** Speed the playing sound up or down (a looped engine as a vehicle revs it). */
    setRate(rate) {
        if (this._voice) this._voice.playbackRate.value = rate;
    }

    get playing() { return !!this._voice; }

    /** A pattern's notes, each every layer at its note's pitch. */
    async renderPatternOffline(pattern, layers, bpm, seed) {
        layers = sfxAsLayers(layers, seed);
        const starts = sfxStarts(layers);
        const stepDur = 60 / bpm / 4;
        let lastStep = 0;
        for (const cell of pattern) {
            const step = parseInt(cell.split(',')[1]);
            if (step > lastStep) lastStep = step;
        }
        const longest = starts.reduce((max, { layer, start }) => Math.max(max, start + sfxScatterSpan(layer.params) + sfxDuration(layer.params) + sfxTail(layer.params)), 0);
        const total = (lastStep + 1) * stepDur + longest + 0.05;
        const sampleRate = 44100;
        const offline = new OfflineAudioContext(2, Math.ceil(total * sampleRate), sampleRate);
        const streams = starts.map(({ layer }) => this._rand(layer.seed));
        for (const cell of sfxPatternOrder(pattern)) {
            const [row, step] = cell.split(',').map(Number);
            const ratio = Math.pow(2, ((PATTERN_ROWS - 1) - row) / 12);
            starts.forEach(({ layer, start }, i) => {
                const noteParams = { ...layer.params, baseFreq: layer.params.baseFreq * ratio, freqSlide: 0 };
                this._buildLayer(offline, noteParams, step * stepDur + start, offline.destination, streams[i]);
            });
        }
        return await offline.startRendering();
    }

    /** The sound as audio: every layer that is not muted, each from its own seed, mixed. */
    async renderOffline(layers, seed) {
        const starts = sfxStarts(sfxAsLayers(layers, seed));
        const total = starts.reduce((max, { layer, start }) => Math.max(max, start + sfxScatterSpan(layer.params) + sfxDuration(layer.params) + sfxTail(layer.params)), 0) + 0.05;
        const sampleRate = 44100;
        const offline = new OfflineAudioContext(2, Math.ceil(total * sampleRate), sampleRate);
        for (const { layer, start } of starts) this._buildLayer(offline, layer.params, start, offline.destination, this._rand(layer.seed));
        return await offline.startRendering();
    }

    /**
     * One layer: its sound at `t0`, then its Fragments, each the same sound at a random time within Scatter Time
     * (most early: the time is the square of a random share), its pitch and filters moved together by up to Pitch
     * Spread either way, a random loudness under a fade over the scatter. The fragments draw from the layer's own
     * seeded stream after the first strike, so a layer with none sounds exactly as before and a seed repeats a shower.
     */
    _buildLayer(ctx, p, t0, dest, rand = Math.random) {
        this._buildGraph(ctx, p, t0, dest, rand);
        const count = Math.round(p.scatterCount || 0), span = Math.max(0, p.scatterTime || 0);
        if (count < 1) return;
        const fade = Math.max(0, Math.min(1, p.scatterFade || 0)), spread = Math.max(0, p.scatterPitch || 0);
        const clamp = (key, v) => { const schema = SFX_SCHEMA.get(key); return Math.max(schema.min, Math.min(schema.max, v)); };
        const bus = ctx.createGain();
        for (let i = 0; i < count; i++) {
            const share = rand(), at = span * share * share;
            const ratio = Math.pow(2, (rand() * 2 - 1) * spread / 12);
            const loud = (1 - fade * (at / Math.max(0.001, span))) * (0.35 + 0.65 * rand());
            this._buildGraph(ctx, {
                ...p,
                baseFreq: clamp('baseFreq', p.baseFreq * ratio),
                lowpassFreq: clamp('lowpassFreq', p.lowpassFreq * ratio),
                lowpassEnd: clamp('lowpassEnd', (p.lowpassEnd !== undefined ? p.lowpassEnd : p.lowpassFreq) * ratio),
                highpassFreq: clamp('highpassFreq', (p.highpassFreq || 0) * ratio),
                volume: Math.max(0.0001, p.volume * loud),
                reverb: 0, echoMix: 0
            }, t0 + at, bus, rand);
        }
        this._effects(ctx, p, bus, dest, rand);
    }

    _makeImpulse(ctx, duration, decayPower, rand = Math.random) {
        const sampleRate = ctx.sampleRate;
        const length = Math.max(1, Math.ceil(sampleRate * duration));
        const buffer = ctx.createBuffer(2, length, sampleRate);
        for (let ch = 0; ch < 2; ch++) {
            const data = buffer.getChannelData(ch);
            for (let i = 0; i < length; i++) {
                data[i] = (rand() * 2 - 1) * Math.pow(1 - i / length, decayPower);
            }
        }
        return buffer;
    }

    /**
     * The layer's echo and reverb after `signalOut`, into `dest`; answers the nodes made. Both act on a mix as on each
     * of its parts, so a layer's Fragments go through them once, together (_buildLayer).
     */
    _effects(ctx, p, signalOut, dest, rand = Math.random) {
        const nodes = [];
        const reverbAmount = p.reverb !== undefined ? p.reverb : 0;
        const reverbDecay = p.reverbDecay !== undefined ? p.reverbDecay : 1.5;
        // ── Echo (a delay line feeding itself) ────────────────────────────────
        if ((p.echoMix || 0) > 0.005 && ctx.createDelay) {
            const line = ctx.createDelay(1);
            line.delayTime.value = Math.max(0.02, Math.min(0.6, p.echoTime || 0.18));
            const feedback = ctx.createGain();
            feedback.gain.value = Math.max(0, Math.min(0.9, p.echoFeedback || 0));
            const repeats = ctx.createGain();
            repeats.gain.value = p.echoMix;
            const sum = ctx.createGain();
            signalOut.connect(sum);
            signalOut.connect(line);
            line.connect(feedback);
            feedback.connect(line);
            line.connect(repeats);
            repeats.connect(sum);
            nodes.push(line, feedback, repeats, sum);
            signalOut = sum;
        }

        // ── Reverb / dry output ───────────────────────────────────────────────
        if (reverbAmount > 0.005) {
            const conv = ctx.createConvolver();
            conv.buffer = this._makeImpulse(ctx, reverbDecay, 2, rand);
            const wetGain = ctx.createGain();
            wetGain.gain.value = reverbAmount;
            const dryGain = ctx.createGain();
            dryGain.gain.value = 1 - reverbAmount * 0.4;
            signalOut.connect(dryGain).connect(dest);
            signalOut.connect(conv).connect(wetGain).connect(dest);
            nodes.push(conv, wetGain, dryGain);
        } else {
            signalOut.connect(dest);
        }

        return nodes;
    }

    _buildGraph(ctx, p, t0, dest, rand = Math.random) {
        const duration = sfxDuration(p);
        const nodes = [];
        const lpEnd = p.lowpassEnd !== undefined ? p.lowpassEnd : p.lowpassFreq;
        const noiseMix = p.noiseMix !== undefined ? p.noiseMix : 0;
        const noiseDuration = duration + 0.05;
        const pitchPeak = p.pitchPeak || 0;
        const pitchDecayTime = p.pitchDecayTime || 0;
        const slides = Math.abs(p.freqSlide || 0) > 0.001;

        // The pitch's path on a node's parameter, where `unit` is that parameter at the base pitch: the peak's
        // offset at the start, the base after Pitch Decay, the slide's end when the sound ends.
        const endDur = Math.max(0.001, duration);
        const pitchDur = Math.min(endDur, Math.max(0.001, pitchDecayTime));
        const bend = (param, unit, floor) => {
            const held = v => Math.max(floor, v);
            if (Math.abs(pitchPeak) > 0.1) {
                param.setValueAtTime(held(unit * Math.pow(2, pitchPeak / 12)), t0);
                param.exponentialRampToValueAtTime(held(unit), t0 + pitchDur);
            } else {
                param.setValueAtTime(held(unit), t0);
            }
            if (slides && (Math.abs(pitchPeak) <= 0.1 || endDur > pitchDur)) {
                param.exponentialRampToValueAtTime(held(unit * Math.pow(2, p.freqSlide)), t0 + endDur);
            }
        };

        // ── Source ────────────────────────────────────────────────────────────
        const sources = [];
        let mainSource;
        let vibLfo = null;

        if (p.waveform === 'karplus') {
            // Karplus-Strong: pre-generate buffer, use playbackRate for pitch.
            const ksBuf = generateKarplusStrong(ctx, p, noiseDuration, rand);
            mainSource = ctx.createBufferSource();
            mainSource.buffer = ksBuf;
            bend(mainSource.playbackRate, 1, 0.01);
            // Vibrato via playbackRate (depth as ratio of freq).
            if ((p.vibratoDepth || 0) > 0.1) {
                const lfo = ctx.createOscillator();
                lfo.frequency.value = p.vibratoRate || 5;
                const lfoGain = ctx.createGain();
                lfoGain.gain.value = (p.vibratoDepth / Math.max(1, p.baseFreq)) * 0.5;
                lfo.connect(lfoGain);
                lfoGain.connect(mainSource.playbackRate);
                lfo.start(t0); lfo.stop(t0 + duration);
                nodes.push(lfo, lfoGain);
            }
        } else if (p.waveform === 'noise') {
            const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * noiseDuration), ctx.sampleRate);
            sfxFillNoise(buf.getChannelData(0), p.noiseColor, rand);
            mainSource = ctx.createBufferSource();
            mainSource.buffer = buf;
        } else {
            // Standard oscillator; a square off its even duty is a pulse wave of its own.
            mainSource = ctx.createOscillator();
            const duty = p.squareDuty !== undefined ? p.squareDuty : 0.5;
            if (p.waveform === 'square' && Math.abs(duty - 0.5) > 0.01 && ctx.createPeriodicWave) mainSource.setPeriodicWave(sfxPulseWave(ctx, duty));
            else mainSource.type = p.waveform;

            // Pitch envelope: start at peak offset, decay to baseFreq, then slide.
            bend(mainSource.frequency, p.baseFreq, 20);

            // Vibrato LFO on frequency.
            if ((p.vibratoDepth || 0) > 0.1) {
                const lfo = ctx.createOscillator();
                lfo.frequency.value = p.vibratoRate || 5;
                const lfoGain = ctx.createGain();
                lfoGain.gain.value = p.vibratoDepth;
                lfo.connect(lfoGain);
                lfoGain.connect(mainSource.frequency);
                lfo.start(t0); lfo.stop(t0 + duration);
                nodes.push(lfo, lfoGain);
                vibLfo = lfo;
            }

            // FM: a second oscillator at a multiple of the pitch shakes the first one's frequency.
            if ((p.fmDepth || 0) > 0.01) {
                const ratio = p.fmRatio || 2;
                const modulator = ctx.createOscillator();
                modulator.type = 'sine';
                bend(modulator.frequency, p.baseFreq * ratio, 1);
                const index = ctx.createGain();
                index.gain.value = p.fmDepth * p.baseFreq * ratio;
                modulator.connect(index);
                index.connect(mainSource.frequency);
                modulator.start(t0); modulator.stop(t0 + noiseDuration);
                nodes.push(modulator, index);
            }
        }

        // Main source gain (reduced proportionally when noise mix is present).
        const mainGain = ctx.createGain();
        mainGain.gain.value = (p.waveform === 'noise') ? 1.0 : (1 - 0.5 * noiseMix);
        mainSource.connect(mainGain);
        sources.push(mainSource);
        nodes.push(mainGain);

        // Mixer where all sources meet before the filter chain.
        const mixer = ctx.createGain();
        mixer.gain.value = 1.0;
        mainGain.connect(mixer);

        // Noise-layer mix (only when waveform is not already noise and noiseMix > 0).
        if (p.waveform !== 'noise' && noiseMix > 0.005) {
            const noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * noiseDuration), ctx.sampleRate);
            sfxFillNoise(noiseBuf.getChannelData(0), p.noiseColor, rand);
            const noiseSrc = ctx.createBufferSource();
            noiseSrc.buffer = noiseBuf;
            const noiseGain = ctx.createGain();
            noiseGain.gain.value = noiseMix * 0.6;
            noiseSrc.connect(noiseGain).connect(mixer);
            sources.push(noiseSrc);
            nodes.push(noiseGain);
        }

        // Sub-oscillator (sine at detuned interval, supported on oscillators and noise; not for karplus).
        const subLevel = p.subOscLevel || 0;
        if (p.waveform !== 'karplus' && subLevel > 0.001) {
            const subDetune = Number.isFinite(p.subOscDetune) ? p.subOscDetune : -12;
            const subRatio = Math.pow(2, subDetune / 12);
            const subOsc = ctx.createOscillator();
            subOsc.type = 'sine';
            bend(subOsc.frequency, p.baseFreq * subRatio, 20);
            if (vibLfo && (p.vibratoDepth || 0) > 0.1) {
                const subVibGain = ctx.createGain();
                subVibGain.gain.value = p.vibratoDepth * subRatio;
                vibLfo.connect(subVibGain);
                subVibGain.connect(subOsc.frequency);
                nodes.push(subVibGain);
            }
            const subGain = ctx.createGain();
            subGain.gain.value = p.waveform === 'noise' ? subLevel : subLevel * (1 - 0.5 * noiseMix);
            subOsc.connect(subGain).connect(mixer);
            sources.push(subOsc);
            nodes.push(subGain);
        }

        // ── Filter chain ──────────────────────────────────────────────────────
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = Math.max(1, p.highpassFreq || 0);

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = Math.max(0.1, p.lowpassQ || 1);
        const lpStartHz = Math.max(20, p.lowpassFreq);
        const lpEndHz = Math.max(20, lpEnd);
        lp.frequency.setValueAtTime(lpStartHz, t0);
        if (Math.abs(lpEndHz - lpStartHz) > 1) {
            lp.frequency.exponentialRampToValueAtTime(lpEndHz, t0 + duration);
        }

        // Distortion shaper (skip for karplus — hardness is baked into the buffer).
        const shaper = ctx.createWaveShaper();
        if (p.waveform !== 'karplus' && (p.distortion || 0) > 0.01) {
            shaper.curve = makeDistortionCurve(p.distortion);
            shaper.oversample = '2x';
        }

        // ── Amplitude envelope (ADSR) ─────────────────────────────────────────
        const env = ctx.createGain();
        const peak = Math.max(0.0001, p.volume);
        const sus = Math.max(0.0001, peak * p.sustainLevel);
        const endTime = t0 + Math.max(0.001, duration);
        const atkEnd = Math.min(endTime, t0 + Math.max(0.001, p.attack));
        const decEnd = Math.min(endTime, Math.max(atkEnd, t0 + p.attack + Math.max(0.001, p.decay)));
        const susEnd = Math.min(endTime, Math.max(decEnd, t0 + p.attack + p.decay + p.sustain));
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(peak, atkEnd);
        env.gain.linearRampToValueAtTime(sus, decEnd);
        if (susEnd > decEnd) env.gain.setValueAtTime(sus, susEnd);
        const last = Math.max(0.0001, peak * (p.endLevel || 0));
        const relEnd = endTime > susEnd ? endTime : susEnd + 0.001;
        env.gain.linearRampToValueAtTime(last, relEnd);
        // An end above silence is a cut: closed over three thousandths of a second, so it stops without a click.
        if (last > 0.0001) env.gain.linearRampToValueAtTime(0.0001, relEnd + 0.003);

        // Dry chain up to env: mixer → hp → lp → shaper → (crusher) → env
        mixer.connect(hp);
        hp.connect(lp);
        lp.connect(shaper);
        if ((p.bitCrush || 0) > 0.01) {
            // Crushed at full level, before the envelope: the steps stay coarse as the sound fades.
            const crusher = ctx.createWaveShaper();
            crusher.curve = makeCrushCurve(p.bitCrush);
            shaper.connect(crusher);
            crusher.connect(env);
            nodes.push(crusher);
        } else {
            shaper.connect(env);
        }

        // ── Tremolo (amplitude LFO after env) ─────────────────────────────────
        const tremoloDepth = p.tremoloDepth || 0;
        let signalOut = env;
        if (tremoloDepth > 0.01) {
            const tremoloGain = ctx.createGain();
            // Base gain = 1 - depth*0.5 so at full depth gain swings 0→1.
            tremoloGain.gain.setValueAtTime(1 - tremoloDepth * 0.5, t0);
            const tremoloLFO = ctx.createOscillator();
            tremoloLFO.type = p.tremoloShape || 'sine';
            tremoloLFO.frequency.value = Math.max(0.1, p.tremoloRate || 5);
            const tremoloMod = ctx.createGain();
            tremoloMod.gain.value = tremoloDepth * 0.5;
            tremoloLFO.connect(tremoloMod);
            tremoloMod.connect(tremoloGain.gain);
            env.connect(tremoloGain);
            tremoloLFO.start(t0); tremoloLFO.stop(t0 + noiseDuration);
            nodes.push(tremoloGain, tremoloLFO, tremoloMod);
            signalOut = tremoloGain;
        }

        nodes.push(...this._effects(ctx, p, signalOut, dest, rand));

        nodes.push(mixer, hp, lp, shaper, env, ...sources);

        // Start + stop all sources.
        for (const s of sources) {
            s.start(t0);
            if (s.stop) s.stop(t0 + noiseDuration);
        }

        return nodes;
    }
}

// ─── WAV encoder (16-bit PCM, mono) ──────────────────────────────────────────
function audioBufferToWav(buffer) {
    const numChannels = 1;
    const sampleRate = buffer.sampleRate;
    const numSamples = buffer.length;
    const bytesPerSample = 2;
    const blockAlign = numChannels * bytesPerSample;
    const dataSize = numSamples * blockAlign;
    const headerSize = 44;
    const totalSize = headerSize + dataSize;

    const ab = new ArrayBuffer(totalSize);
    const view = new DataView(ab);
    let offset = 0;
    const writeStr = (s) => { for (let i = 0; i < s.length; i++) view.setUint8(offset++, s.charCodeAt(i)); };

    writeStr('RIFF');
    view.setUint32(offset, totalSize - 8, true); offset += 4;
    writeStr('WAVE');
    writeStr('fmt ');
    view.setUint32(offset, 16, true); offset += 4;
    view.setUint16(offset, 1, true); offset += 2;
    view.setUint16(offset, numChannels, true); offset += 2;
    view.setUint32(offset, sampleRate, true); offset += 4;
    view.setUint32(offset, sampleRate * blockAlign, true); offset += 4;
    view.setUint16(offset, blockAlign, true); offset += 2;
    view.setUint16(offset, 16, true); offset += 2;
    writeStr('data');
    view.setUint32(offset, dataSize, true); offset += 4;

    const ch = buffer.getChannelData(0);
    for (let i = 0; i < numSamples; i++) {
        const v = Math.max(-1, Math.min(1, ch[i]));
        view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7FFF, true);
        offset += 2;
    }
    return ab;
}

// ─── Tool ─────────────────────────────────────────────────────────────────────
const NOTE_LABELS = ['B', 'A#', 'A', 'G#', 'G', 'F#', 'F', 'E', 'D#', 'D', 'C#', 'C'];
const PATTERN_ROWS = NOTE_LABELS.length;
const PATTERN_STEPS = 16;

const JITTER_STRENGTHS = { mild: 0.15, medium: 0.30, wild: 0.55 };

// ─── Designs (Save Design / Open) ────────────────────────────────────────────
// A design is the sound's recipe, no audio: { builder: 'sound', version: 1, recipe }, kept with a picture of its
// waveform under forge/sound_effect_generator/designs/ (RRForgeDesigns). A recipe may come from another author
// (the Workshop), so everything read from one is checked: unknown fields dropped, numbers held to the sliders'
// limits, choices to the tool's own.
const SFX_DESIGN_VERSION = 1;
const SFX_BPM = { min: 40, max: 300, fallback: 120 };
const SFX_PICTURE_SIZE = 256;

/**
 * A design's picture: the sound's waveform, gold on dark, `size` pixels square (the gallery's cards are square).
 * The colours are fixed, not the theme's: the picture travels with the design to other people's editors.
 */
function sfxDrawPicture(g, data, size = SFX_PICTURE_SIZE) {
    const mid = size / 2, half = size * 0.42;
    g.fillStyle = '#15171c';
    g.fillRect(0, 0, size, size);
    g.strokeStyle = '#3a3d46';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, mid + 0.5); g.lineTo(size, mid + 0.5); g.stroke();
    const n = data ? data.length : 0;
    if (!n) return;
    let peak = 0;
    for (let i = 0; i < n; i++) { const v = Math.abs(data[i]); if (v > peak) peak = v; }
    // Quiet sounds are drawn to fill the picture; loud ones are never drawn past it.
    const scale = peak > 1e-6 ? half / Math.max(peak, 0.05) : 0;
    const per = n / size, lo = new Float32Array(size), hi = new Float32Array(size);
    for (let x = 0; x < size; x++) {
        const s = Math.floor(x * per), e = Math.max(s + 1, Math.floor((x + 1) * per));
        let max = -Infinity, min = Infinity;
        for (let i = s; i < e && i < n; i++) { const v = data[i]; if (v > max) max = v; if (v < min) min = v; }
        if (max === -Infinity) { max = 0; min = 0; }
        hi[x] = mid - Math.min(half, max * scale);
        lo[x] = mid - Math.max(-half, min * scale);
    }
    g.fillStyle = 'rgba(255, 215, 0, 0.22)';
    g.beginPath();
    g.moveTo(0, hi[0]);
    for (let x = 1; x < size; x++) g.lineTo(x, hi[x]);
    for (let x = size - 1; x >= 0; x--) g.lineTo(x, lo[x]);
    g.closePath(); g.fill();
    g.strokeStyle = '#ffd700';
    g.beginPath();
    for (let x = 0; x < size; x++) { g.moveTo(x + 0.5, hi[x]); g.lineTo(x + 0.5, Math.max(lo[x], hi[x] + 1)); }
    g.stroke();
}

/** A param's value when a recipe lacks it: its archetype's (or that archetype's layer's), else the neutral one. */
function sfxFallbackParam(schema, own) {
    return own && own[schema.key] !== undefined ? own[schema.key] : SFX_BASE[schema.key];
}

/** A set of params made safe: every param in the schema, numbers held to the sliders' limits, the rest dropped. */
function sfxCleanParams(raw, own) {
    const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const params = {};
    for (const schema of PARAM_SCHEMA) {
        const value = Object.prototype.hasOwnProperty.call(given, schema.key) ? given[schema.key] : undefined;
        if (schema.type === 'select') {
            params[schema.key] = schema.options.some(o => o.value === value) ? value : sfxFallbackParam(schema, own);
        } else {
            const n = typeof value === 'number' && Number.isFinite(value) ? value : sfxFallbackParam(schema, own);
            params[schema.key] = Math.max(schema.min, Math.min(schema.max, n));
        }
    }
    return params;
}

function sfxCleanSeed(value, fallback = 1) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.floor(Math.abs(value)) % 4294967296 : fallback;
}

/** Pattern cells validated to the grid and in a fixed order. */
function sfxCleanPattern(raw) {
    const pattern = [];
    if (Array.isArray(raw)) {
        for (const cell of raw) {
            const m = typeof cell === 'string' && /^(\d{1,2}),(\d{1,2})$/.exec(cell);
            if (!m) continue;
            const row = +m[1], step = +m[2], key = `${row},${step}`;
            if (row < PATTERN_ROWS && step < PATTERN_STEPS && !pattern.includes(key)) pattern.push(key);
        }
    }
    return sfxPatternOrder(pattern);
}

/** BPM clamped to the tool's limits with a safe fallback. */
function sfxCleanBpm(value) {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.round(Math.max(SFX_BPM.min, Math.min(SFX_BPM.max, value)))
        : SFX_BPM.fallback;
}

/** Sanitize a sound file base name: strip audio extensions, path traversal, and illegal characters. */
function sfxSafeFileName(raw) {
    return String(raw || '').trim()
        .replace(/\.(wav|ogg|mp3)$/i, '')
        .replace(/\.\.+/g, '')
        .replace(/[/\\<>:"|?*\x00-\x1f]+/g, '')
        .replace(/^[\s.]+|[\s.]+$/g, '');
}

/** Ensure a desktop save path uses the lowercase extension matching the encoded audio format. */
function sfxNormalizeSavePath(filePath, extension) {
    const ext = String(extension || '.wav').toLowerCase();
    return String(filePath).replace(/\.(wav|ogg|mp3)$/i, '') + ext;
}

/** Atomic synchronous file write using RRWriteFileAtomicSync when present, else temp+rename fallback. */
function sfxWriteFileAtomicSync(fs, targetPath, data) {
    if (typeof window !== 'undefined' && typeof window.RRWriteFileAtomicSync === 'function') {
        return window.RRWriteFileAtomicSync(fs, targetPath, data);
    }
    const tmpPath = `${targetPath}.tmp-rr-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
    try {
        fs.writeFileSync(tmpPath, data);
        fs.renameSync(tmpPath, targetPath);
    } catch (err) {
        try { fs.unlinkSync(tmpPath); } catch (e) {}
        throw err;
    }
}

/** The layers after the first, made safe: at most three, each a set of params, a seed, and muted state. */
function sfxCleanLayers(raw, archetype) {
    const out = [];
    if (!Array.isArray(raw)) return out;
    for (const layer of raw) {
        if (out.length >= SFX_MAX_LAYERS - 1) break;
        if (!layer || typeof layer !== 'object' || Array.isArray(layer)) continue;
        const entry = { params: sfxCleanParams(layer.params, archetype.layers[out.length]), seed: sfxCleanSeed(layer.seed) };
        if (layer.muted === true) entry.muted = true;
        out.push(entry);
    }
    return out;
}

/** A recipe made safe to open: every param in the schema, numbers clamped, the rest dropped. */
function sfxCleanRecipe(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const archetype = ARCHETYPES.find(a => a.id === r.archetype) || ARCHETYPES[0];
    const recipe = {
        archetype: archetype.id, params: sfxCleanParams(r.params, archetype.params), seed: sfxCleanSeed(r.seed),
        layers: sfxCleanLayers(r.layers, archetype), loop: r.loop === true,
        mode: r.mode === 'pattern' ? 'pattern' : 'sound', pattern: sfxCleanPattern(r.pattern), bpm: sfxCleanBpm(r.bpm)
    };
    if (r.muted === true) recipe.muted = true;
    return recipe;
}

function sfxNewLayer(params, seed, muted = false) {
    return { params: { ...params }, seed, muted: !!muted };
}

// ─── Pictures of a sound ─────────────────────────────────────────────────────
/** A sound's waveform at its true loudness (full height is the loudest a file can hold), in the given colours. */
function sfxDrawWave(g, data, w, h, colors) {
    const mid = h / 2;
    g.fillStyle = colors.back;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = colors.dim;
    g.globalAlpha = 0.3;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, mid + 0.5); g.lineTo(w, mid + 0.5); g.stroke();
    g.globalAlpha = 1;
    const n = data ? data.length : 0;
    if (!n) return;
    const per = n / w, lo = new Float32Array(w), hi = new Float32Array(w);
    for (let x = 0; x < w; x++) {
        const s = Math.floor(x * per), e = Math.max(s + 1, Math.floor((x + 1) * per));
        let max = -Infinity, min = Infinity;
        for (let i = s; i < e && i < n; i++) { const v = data[i]; if (v > max) max = v; if (v < min) min = v; }
        if (max === -Infinity) { max = 0; min = 0; }
        hi[x] = mid - Math.max(-1, Math.min(1, max)) * (mid - 1);
        lo[x] = mid - Math.max(-1, Math.min(1, min)) * (mid - 1);
    }
    g.fillStyle = colors.accent;
    g.globalAlpha = 0.22;
    g.beginPath();
    g.moveTo(0, hi[0]);
    for (let x = 1; x < w; x++) g.lineTo(x, hi[x]);
    for (let x = w - 1; x >= 0; x--) g.lineTo(x, lo[x]);
    g.closePath(); g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = colors.accent;
    g.beginPath();
    for (let x = 0; x < w; x++) { g.moveTo(x + 0.5, hi[x]); g.lineTo(x + 0.5, Math.max(lo[x], hi[x] + 1)); }
    g.stroke();
}

/** In-place radix-2 FFT of `re` and `im` (a power of two long). */
function sfxFFT(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { const tr = re[i]; re[i] = re[j]; re[j] = tr; const ti = im[i]; im[i] = im[j]; im[j] = ti; }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const angle = -2 * Math.PI / len, wr = Math.cos(angle), wi = Math.sin(angle), half = len >> 1;
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < half; k++) {
                const a = i + k, b = a + half;
                const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
                re[b] = re[a] - vr; im[b] = im[a] - vi;
                re[a] += vr; im[a] += vi;
                const next = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = next;
            }
        }
    }
}

const SFX_SPECTRUM = { size: 2048, low: 40, high: 18000, floor: -72 };

/**
 * How loud each pitch is through a sound: `cols` moments by `rows` pitches (row 0 the lowest, spaced by octave from
 * 40 Hz to 18 kHz), each 0 (silent) to 1 (full).
 */
function sfxSpectrogram(data, sampleRate, cols, rows) {
    const out = new Float32Array(cols * rows), n = data.length, size = SFX_SPECTRUM.size;
    if (!n) return out;
    const window = new Float32Array(size);
    for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1));
    const high = Math.min(SFX_SPECTRUM.high, sampleRate / 2 * 0.98), ratio = high / SFX_SPECTRUM.low;
    const edges = new Float32Array(rows + 1);
    for (let r = 0; r <= rows; r++) edges[r] = SFX_SPECTRUM.low * Math.pow(ratio, r / rows) * size / sampleRate;
    const re = new Float32Array(size), im = new Float32Array(size), mag = new Float32Array(size / 2);
    for (let c = 0; c < cols; c++) {
        const start = Math.floor((c + 0.5) / cols * n) - size / 2;
        for (let i = 0; i < size; i++) { const at = start + i; re[i] = at >= 0 && at < n ? data[at] * window[i] : 0; im[i] = 0; }
        sfxFFT(re, im);
        for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i]) / (size / 4);
        for (let r = 0; r < rows; r++) {
            const from = Math.max(1, Math.floor(edges[r])), to = Math.min(size / 2 - 1, Math.max(from, Math.ceil(edges[r + 1]) - 1));
            let peak = 0;
            for (let i = from; i <= to; i++) if (mag[i] > peak) peak = mag[i];
            const db = 20 * Math.log10(peak + 1e-9);
            out[c * rows + r] = Math.max(0, Math.min(1, 1 - db / SFX_SPECTRUM.floor));
        }
    }
    return out;
}

/** A CSS colour (#rgb, #rrggbb or rgb()) as [r, g, b]. */
function sfxRgb(color, fallback) {
    const text = String(color || '').trim();
    let m = /^#([0-9a-f]{3})$/i.exec(text);
    if (m) return m[1].split('').map(c => parseInt(c + c, 16));
    m = /^#([0-9a-f]{6})/i.exec(text);
    if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
    if (m) return [+m[1], +m[2], +m[3]];
    return fallback;
}

// ─── Icons and Quick Shape ───────────────────────────────────────────────────
const sfxIcon = (body, filled) => `<svg width="12" height="12" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex: 0 0 auto;">${body}</svg>`;
const SFX_ICONS = {
    play: sfxIcon('<polygon points="6,4 20,12 6,20"/>', true),
    stop: sfxIcon('<rect x="5" y="5" width="14" height="14" rx="1"/>', true),
    dice: sfxIcon('<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1" fill="currentColor"/>'),
    reset: sfxIcon('<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>'),
    undo: sfxIcon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
    redo: sfxIcon('<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>'),
    loop: sfxIcon('<path d="m17 2 4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="m7 22-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>'),
    sound: sfxIcon('<path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6"/>'),
    muted: sfxIcon('<path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor"/><path d="m16 9 5 6M21 9l-5 6"/>'),
    copy: sfxIcon('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
    close: sfxIcon('<path d="M6 6l12 12M18 6 6 18"/>'),
    caret: sfxIcon('<path d="m6 9 6 6 6-6"/>')
};

/** A slider's value times `factor`, moved by at least one step so a tiny value is not stuck. */
function sfxScale(p, key, factor) {
    const schema = SFX_SCHEMA.get(key), from = p[key];
    const to = factor > 1 ? Math.max(from * factor, from + schema.step) : Math.min(from * factor, from - schema.step);
    p[key] = sfxSnap(schema, to);
}

/** A slider's value plus `by`. */
function sfxShift(p, key, by) {
    p[key] = sfxSnap(SFX_SCHEMA.get(key), p[key] + by);
}

// Quick Shape: plain-word nudges that each move several sliders at once. `apply(params, direction)` changes one
// layer's params in place; direction is +1 for `more`, -1 for `less`.
const SFX_QUICK = [
    { id: 'length', label: 'Length', less: 'Shorter', more: 'Longer', apply(p, d) {
        for (const key of ['attack', 'decay', 'sustain', 'release', 'pitchDecayTime', 'delay']) if (p[key] > 0 || key === 'release') sfxScale(p, key, d > 0 ? 1.25 : 0.8);
    } },
    { id: 'pitch', label: 'Pitch', less: 'Lower', more: 'Higher', apply(p, d) { sfxScale(p, 'baseFreq', Math.pow(2, d * 2 / 12)); } },
    { id: 'tone', label: 'Tone', less: 'Darker', more: 'Brighter', apply(p, d) {
        sfxScale(p, 'lowpassFreq', d > 0 ? 1.35 : 1 / 1.35); sfxScale(p, 'lowpassEnd', d > 0 ? 1.35 : 1 / 1.35);
    } },
    { id: 'body', label: 'Body', less: 'Thinner', more: 'Fuller¦sound', apply(p, d) {
        if (d > 0) sfxScale(p, 'highpassFreq', 0.7); else sfxShift(p, 'highpassFreq', p.highpassFreq * 0.4 + 25);
        if (p.waveform !== 'karplus') sfxShift(p, 'subOscLevel', d * 0.1);
    } },
    { id: 'punch', label: 'Punch', less: 'Softer', more: 'Punchier', apply(p, d) {
        if (d > 0) { sfxScale(p, 'attack', 0.5); sfxScale(p, 'decay', 0.85); sfxScale(p, 'sustainLevel', 0.9); }
        else { sfxShift(p, 'attack', p.attack + 0.005); sfxScale(p, 'sustainLevel', 1.1); }
        if (p.waveform !== 'noise') {
            if (d > 0) { sfxShift(p, 'pitchPeak', 2); if (p.pitchDecayTime < 0.02) p.pitchDecayTime = 0.04; }
            else sfxShift(p, 'pitchPeak', -Math.sign(p.pitchPeak) * Math.min(2, Math.abs(p.pitchPeak)));
        }
    } },
    { id: 'grit', label: 'Grit', less: 'Cleaner', more: 'Grittier', apply(p, d) {
        sfxShift(p, 'distortion', d * 0.1);
        if (p.waveform !== 'noise') sfxShift(p, 'noiseMix', d * 0.05);
    } },
    { id: 'wobble', label: 'Wobble', less: 'Steadier', more: 'Wobblier', apply(p, d) {
        sfxShift(p, 'tremoloDepth', d * 0.12);
        if (p.waveform !== 'noise') sfxShift(p, 'vibratoDepth', d > 0 ? Math.max(2, p.vibratoDepth * 0.5) : -Math.max(2, p.vibratoDepth / 3));
    } },
    { id: 'sweep', label: 'Sweep', less: 'Falling', more: 'Rising', apply(p, d) { sfxShift(p, 'freqSlide', d * 0.2); } },
    { id: 'space', label: 'Space', less: 'Drier', more: 'Roomier', apply(p, d) {
        sfxShift(p, 'reverb', d * 0.1);
        sfxScale(p, 'reverbDecay', d > 0 ? 1.2 : 0.85);
    } }
];

const SFX_AUDIO_FOLDERS = [
    { id: 'se', label: 'SE' },
    { id: 'bgs', label: 'BGS' },
    { id: 'me', label: 'ME' },
    { id: 'bgm', label: 'BGM' }
];

class SoundEffectGenerator {
    constructor() {
        this.root = null;
        this.synth = new SfxSynth();
        this.projectController = null;
        this.projectPath = null;
        this.activeArchetypeId = 'custom';
        // The sound is one to four layers played together; the panel on the right edits the active one. Each has
        // its params, the seed its noise is drawn from (sfxRandom: kept with the sound so it plays the same), and
        // whether it is muted while listening.
        this.layers = [sfxNewLayer(ARCHETYPES[0].params, sfxNewSeed())];
        this.activeLayer = 0;
        this.mode = 'sound';
        this.pattern = new Set();
        this.bpm = 120;
        this.jitterStrength = 'medium';
        // How a baked sound is written: the game plays OGG, WAV and MP3; the quality step sets the lossy bitrate.
        // OGG unless the format was chosen here (`_formatChosen`): a config from before OGG was the default
        // carries the old default, not a choice.
        this.saveFormat = 'ogg';
        this.saveQuality = 7;
        this._formatChosen = false;
        // Web mode audio folder target (`audio/se`, `audio/bgs`, `audio/me`, `audio/bgm`): defaults to bgs when Loop is on unless chosen.
        this.saveFolder = 'se';
        this._folderChosen = false;
        // Bake a seamless loop of the first layer's sustain (an engine, wind, a hum), and play it looping.
        this.loop = false;
        // Play the sound whenever a change to it is finished.
        this.autoPlay = true;
        // The sound's name: Bake & Save's file name and Save Design's design name.
        this.name = '';
        // Save Design's group, and the design last opened or saved ({ group, name }) so saving it again asks nothing.
        this.designGroup = '';
        this._openedDesign = null;
        this._docMouseUpHandler = null;
        this._collapsed = new Set();
        this._search = '';
        // Undo: the sound as it stood after each finished change (_snapshot), and the one showing now.
        this._undo = [];
        this._redo = [];
        this._committed = undefined;
        this._variations = [];
        this.revRate = 1;
    }

    /** The active layer's params and seed: what the sliders edit. */
    get params() { return this._layer().params; }
    set params(value) { this._layer().params = value; }
    get seed() { return this._layer().seed; }
    set seed(value) { this._layer().seed = value; }
    _layer() { return this.layers[this.activeLayer] || this.layers[0]; }

    _t(text, params) {
        let out = window.I18n ? window.I18n.tText(text) : text;
        if (params) for (const k in params) out = out.split('{' + k + '}').join(params[k]);
        return out;
    }

    /** The title this tool's dialogs carry. */
    _dialogTitle() {
        return window.I18n ? window.I18n.t('menu.soundEffectGenerator') : 'Sound Effect Generator';
    }

    renderInto(containerEl, projectController) {
        this.projectController = projectController;
        this.root = containerEl;
        if (!this._syncProjectPath()) {
            this.root.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--color-text-muted); font-size: 12px;">${this._t('Open a project to use Forge tools.')}</div>`;
            return;
        }
        // Another project starts from the defaults: a project without a config (or an older one missing
        // fields) kept the previous project's sound, which the next change saved into it.
        if (this._loadedProjectPath !== this.projectPath) {
            this._playToken = (this._playToken || 0) + 1;
            this._varyToken = (this._varyToken || 0) + 1;
            this._vizToken = (this._vizToken || 0) + 1;
            this.synth.stop();
            const fresh = new SoundEffectGenerator();
            for (const key of ['activeArchetypeId', 'layers', 'activeLayer', 'mode', 'pattern', 'bpm', 'jitterStrength', 'saveFormat', 'saveQuality',
                '_formatChosen', 'saveFolder', '_folderChosen', 'loop', 'autoPlay', 'name', 'designGroup', '_openedDesign', '_collapsed', '_search', '_undo', '_redo', '_variations']) {
                this[key] = fresh[key];
            }
            this._sound = null;
            this._loadedProjectPath = this.projectPath;
        }
        this._ensureFolders();
        this._loadConfig();
        this._committed = this._snapshot();
        this._render();
    }

    _syncProjectPath() {
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        const next = project?.path || null;
        if (!next) {
            this.projectPath = null;
            return null;
        }
        this.projectPath = next;
        return this.projectPath;
    }

    _requireProjectPath() {
        const p = this._syncProjectPath();
        if (!p) {
            RRDialog.alert(this._t('Open a project to use Forge tools.'), { title: this._dialogTitle(), kind: 'warning' });
            return null;
        }
        return p;
    }

    detach() {
        this._playToken = (this._playToken || 0) + 1;
        this._varyToken = (this._varyToken || 0) + 1;
        this._vizToken = (this._vizToken || 0) + 1;
        this.synth.close();
        this._stopPlayhead();
        if (this._vizTimer) { clearTimeout(this._vizTimer); this._vizTimer = null; }
        if (this._closeGallery) this._closeGallery();
        if (this._wiring) { this._wiring.abort(); this._wiring = null; }
        if (this._docMouseUpHandler) {
            document.removeEventListener('mouseup', this._docMouseUpHandler);
            this._docMouseUpHandler = null;
        }
    }

    // ── Filesystem ────────────────────────────────────────────────────────────
    _ensureFolders() {
        const projectPath = this._syncProjectPath();
        if (!projectPath) return;
        const fs = require('fs');
        const path = require('path');
        const root = path.join(projectPath, 'forge', 'sound_effect_generator');
        try {
            fs.mkdirSync(root, { recursive: true });
            const readme = path.join(root, 'README.txt');
            if (!fs.existsSync(readme)) {
                fs.writeFileSync(readme,
                    'Sound Effect Generator\n======================\n\n' +
                    'Procedural SFX synth. Pick a sound, shape it, Play to preview,\n' +
                    'Bake & Save to write it to audio/se/.\n'
                );
            }
            fs.mkdirSync(path.join(projectPath, 'audio', 'se'), { recursive: true });
        } catch (e) { console.error('SoundEffectGenerator: ensure folders:', e); }
    }

    _configPath() {
        const projectPath = this._syncProjectPath();
        if (!projectPath) return null;
        const path = require('path');
        return path.join(projectPath, 'forge', 'sound_effect_generator', 'config.json');
    }

    _loadConfig() {
        const fs = require('fs');
        let cfg = null;
        try { cfg = JSON.parse(fs.readFileSync(this._configPath(), 'utf8')); } catch (e) { /* first run */ }
        if (!cfg || typeof cfg !== 'object') return;
        if (ARCHETYPES.some(a => a.id === cfg.activeArchetypeId)) this.activeArchetypeId = cfg.activeArchetypeId;
        const archetype = this._archetype();
        // A config from an older version lacks the newer params: each is filled in from the archetype, else "off".
        const seed = Number.isInteger(cfg.seed) && cfg.seed >= 0 && cfg.seed < 4294967296 ? cfg.seed : this.seed;
        const first = sfxNewLayer(sfxCleanParams(cfg.params, cfg.params ? archetype.params : this.params), seed, cfg.muted === true);
        this.layers = [first, ...sfxCleanLayers(cfg.layers, archetype).map(layer => sfxNewLayer(layer.params, layer.seed, layer.muted))];
        this.activeLayer = 0;
        if (cfg.mode === 'pattern' || cfg.mode === 'sound') this.mode = cfg.mode;
        if (Array.isArray(cfg.pattern)) this.pattern = new Set(sfxCleanPattern(cfg.pattern));
        if (cfg.bpm !== undefined) this.bpm = sfxCleanBpm(cfg.bpm);
        if (cfg.jitterStrength && JITTER_STRENGTHS[cfg.jitterStrength]) this.jitterStrength = cfg.jitterStrength;
        if (cfg.formatChosen === true && ['wav', 'ogg', 'mp3'].includes(cfg.saveFormat)) { this.saveFormat = cfg.saveFormat; this._formatChosen = true; }
        if (window.RPGReactorHost?.mode === 'web' && this.saveFormat === 'mp3') { this.saveFormat = 'ogg'; this._formatChosen = false; }
        if (cfg.folderChosen === true && SFX_AUDIO_FOLDERS.some(f => f.id === cfg.saveFolder)) { this.saveFolder = cfg.saveFolder; this._folderChosen = true; }
        if (Number.isInteger(cfg.saveQuality) && cfg.saveQuality >= 1 && cfg.saveQuality <= 10) this.saveQuality = cfg.saveQuality;
        this.loop = cfg.loop === true;
        this.autoPlay = cfg.autoPlay !== false;
        if (Array.isArray(cfg.collapsed)) this._collapsed = new Set(cfg.collapsed.filter(name => typeof name === 'string'));
    }

    /** Formats offered in the current runtime (Web mode cannot require lamejs for MP3). */
    _availableFormats() {
        const all = window.RRAudioExport ? window.RRAudioExport.FORMATS : [{ id: 'wav', label: 'WAV (lossless)', extension: '.wav', mimeType: 'audio/wav', lossy: false }];
        return window.RPGReactorHost?.mode === 'web' ? all.filter(f => f.id !== 'mp3') : all;
    }

    /** The project audio folder Save to Project writes into: the user's choice if set, else bgs when Loop is on and se otherwise. */
    _effectiveSaveFolder() {
        if (this._folderChosen && SFX_AUDIO_FOLDERS.some(f => f.id === this.saveFolder)) return this.saveFolder;
        return this.loop ? 'bgs' : 'se';
    }

    /** What the quality step means for the chosen format, for the label beside the slider. */
    _qualityLabel() {
        const exporter = window.RRAudioExport;
        if (!exporter || this.saveFormat === 'wav') return this._t('lossless');
        return `${this.saveQuality}/10 · ${exporter.bitrateFor(this.saveFormat, this.saveQuality)} kbps`;
    }

    _saveConfig() {
        const fs = require('fs');
        try {
            fs.writeFileSync(this._configPath(), JSON.stringify({
                activeArchetypeId: this.activeArchetypeId,
                params: this.layers[0].params,
                seed: this.layers[0].seed,
                muted: !!this.layers[0].muted,
                layers: this.layers.slice(1).map(layer => ({ params: layer.params, seed: layer.seed, muted: !!layer.muted })),
                mode: this.mode,
                pattern: Array.from(this.pattern),
                bpm: this.bpm,
                jitterStrength: this.jitterStrength,
                saveFormat: this.saveFormat,
                formatChosen: this._formatChosen,
                saveFolder: this.saveFolder,
                folderChosen: this._folderChosen,
                saveQuality: this.saveQuality,
                loop: this.loop,
                autoPlay: this.autoPlay,
                collapsed: Array.from(this._collapsed)
            }, null, 2));
        } catch (e) { console.error('SoundEffectGenerator: save config:', e); }
    }

    // ── The sound's state, and undo ───────────────────────────────────────────
    /** Everything Undo brings back, as text. */
    _snapshot() {
        return JSON.stringify({
            a: this.activeArchetypeId, i: this.activeLayer, m: this.mode, p: sfxPatternOrder(this.pattern), b: this.bpm, o: this.loop,
            l: this.layers.map(layer => ({ params: layer.params, seed: layer.seed, muted: !!layer.muted }))
        });
    }

    _restore(text) {
        const s = JSON.parse(text);
        this.activeArchetypeId = s.a;
        this.layers = s.l.map(layer => ({ params: { ...layer.params }, seed: layer.seed, muted: !!layer.muted }));
        this.activeLayer = Math.max(0, Math.min(this.layers.length - 1, s.i));
        this.mode = s.m;
        this.pattern = new Set(s.p);
        this.bpm = s.b;
        this.loop = !!s.o;
    }

    /**
     * A change to the sound is finished: remember what it was for Undo, keep it as the project's current sound,
     * show it, and play it when Play on change is on. `render` draws the whole page again (the layers or the list's
     * highlight changed); otherwise only the controls and pictures are brought up to date.
     */
    _commit({ play = true, render = false } = {}) {
        const now = this._snapshot();
        if (this._committed !== undefined && now !== this._committed) {
            this._undo.push(this._committed);
            if (this._undo.length > 60) this._undo.shift();
            this._redo.length = 0;
        }
        this._committed = now;
        this._saveConfig();
        if (render) this._render();
        else { this._syncControls(); this._refreshVisualizers(); }
        if (play && this.autoPlay) this._play();
    }

    /** Undo (-1) or redo (+1) one finished change. */
    _undoStep(direction) {
        const from = direction < 0 ? this._undo : this._redo, to = direction < 0 ? this._redo : this._undo;
        if (!from.length) return;
        to.push(this._snapshot());
        this._restore(from.pop());
        this._committed = this._snapshot();
        this._saveConfig();
        this._render();
        if (this.autoPlay) this._play();
    }

    // ── Archetype + Randomize ─────────────────────────────────────────────────
    _archetype() {
        return ARCHETYPES.find(a => a.id === this.activeArchetypeId) || ARCHETYPES[0];
    }

    /** An archetype's sound as layers; the first keeps `seed`, the rest take seeds that follow from it. */
    _archetypeLayers(a, seed) {
        return [a.params, ...a.layers].map((params, i) => sfxNewLayer(sfxCleanParams(params, params), (seed + i * 7919) >>> 0));
    }

    _seedFromArchetype(id) {
        const a = ARCHETYPES.find(x => x.id === id);
        if (!a) return;
        const seed = this.seed;
        this._varyToken = (this._varyToken || 0) + 1;
        this._variations = [];
        this.activeArchetypeId = id;
        this.layers = this._archetypeLayers(a, seed);
        this.activeLayer = 0;
        this.loop = a.loop;
        this._commit({ render: true });
    }

    /** An archetype's sound added on top of the current one, as far as four layers go. */
    _addArchetypeLayers(id) {
        const a = ARCHETYPES.find(x => x.id === id);
        const room = SFX_MAX_LAYERS - this.layers.length;
        if (!a || room <= 0) { this._showSaveStatus(this._t('A sound has at most {count} layers.', { count: SFX_MAX_LAYERS })); return; }
        const added = this._archetypeLayers(a, sfxNewSeed()).slice(0, room);
        this.activeLayer = this.layers.length;
        this.layers.push(...added);
        this._commit({ render: true });
    }

    /** What Randomize leaves alone: the archetype's own choice, when each layer starts, and loop sustain when Loop is on. */
    _locked() {
        const keys = [...(this._archetype().lockedParams || ['waveform']), 'delay'];
        if (this.loop) keys.push('sustain');
        return new Set(keys);
    }

    _randomizeFromArchetype() {
        const a = this._archetype(), bases = [a.params, ...a.layers];
        const locked = this._locked();
        const jitter = JITTER_STRENGTHS[this.jitterStrength] || 0.30;
        this.layers = this.layers.map((layer, i) => {
            // From the archetype's sound each time, keeping the volume and start delay this layer is set to now.
            const base = { ...sfxCleanParams(bases[i] || layer.params, layer.params), volume: layer.params.volume, delay: layer.params.delay };
            if (this.loop) base.sustain = Math.max(0.2, layer.params.sustain);
            return {
                params: sfxJitter(base, jitter, locked),
                seed: sfxNewSeed(), muted: layer.muted
            };
        });
        this._commit({ render: true });
    }

    // ── Layers ────────────────────────────────────────────────────────────────
    _pickLayer(index) {
        if (index === this.activeLayer || !this.layers[index]) return;
        this.activeLayer = index;
        this._committed = this._snapshot();
        this._saveConfig();
        this._render();
    }

    _toggleMute(index) {
        const layer = this.layers[index];
        if (!layer) return;
        layer.muted = !layer.muted;
        this._commit({ render: true });
    }

    _removeLayer(index) {
        if (this.layers.length < 2 || !this.layers[index]) return;
        this.layers.splice(index, 1);
        this.activeLayer = Math.min(this.activeLayer > index ? this.activeLayer - 1 : this.activeLayer, this.layers.length - 1);
        this._commit({ render: true });
    }

    _duplicateLayer() {
        if (this.layers.length >= SFX_MAX_LAYERS) { this._showSaveStatus(this._t('A sound has at most {count} layers.', { count: SFX_MAX_LAYERS })); return; }
        const copy = sfxNewLayer(this.params, sfxNewSeed());
        this.layers.push(copy);
        this.activeLayer = this.layers.length - 1;
        this._commit({ render: true });
    }

    /** A Quick Shape button: the same nudge on every layer, so a layered sound keeps its balance. */
    _nudge(id, direction) {
        const quick = SFX_QUICK.find(q => q.id === id);
        if (!quick) return;
        for (const layer of this.layers) quick.apply(layer.params, direction);
        this._commit();
    }

    // ── Layout ────────────────────────────────────────────────────────────────
    _render() {
        // The gallery's Escape listener goes with the page it was drawn on.
        if (this._closeGallery) this._closeGallery();
        // Preserve scroll positions across full re-renders.
        const scrollOf = selector => this.root.querySelector(selector)?.scrollTop || 0;
        const archetypeScroll = scrollOf('.rr-sfx-archetypes'), paramScroll = scrollOf('.rr-sfx-params'), centerScroll = scrollOf('.rr-sfx-center');
        const hadFocus = !!this.root.ownerDocument && this.root.contains(this.root.ownerDocument.activeElement);

        // Clean up any previous document-level mouseup listener before re-rendering.
        if (this._docMouseUpHandler) {
            document.removeEventListener('mouseup', this._docMouseUpHandler);
            this._docMouseUpHandler = null;
        }
        this._stop();
        this.revRate = 1;
        const formats = this._availableFormats();
        if (!formats.some(f => f.id === this.saveFormat)) {
            this.saveFormat = formats.some(f => f.id === 'ogg') ? 'ogg' : formats[0].id;
            this._formatChosen = false;
        }

        const esc = rrEscapeHtml;
        const on = flag => (flag ? ' is-on' : '');
        const inPattern = this.mode === 'pattern';
        const saveFolder = this._effectiveSaveFolder();
        const folderPicker = `<label>${this._t('Folder:')}</label><select class="rr-sfx-folder rr-input" style="padding: 4px 6px; font-size: 12px;" title="${esc(this._t('Project audio folder to save into'))}">${SFX_AUDIO_FOLDERS.map(f => `<option value="${f.id}"${f.id === saveFolder ? ' selected' : ''}>${f.label}</option>`).join('')}</select>`;
        const footerHint = this._t('saves to {path} in your project').replace('{path}', `audio/${saveFolder}/`);
        const jitterBtns = Object.keys(JITTER_STRENGTHS).map(k =>
            `<button class="rr-sfx-jitter-btn${on(this.jitterStrength === k)}" data-strength="${k}" title="${esc(this._t('How far Randomize moves the sound'))}" style="text-transform: capitalize;">${this._t(k)}</button>`
        ).join('');

        this.root.innerHTML = `
            <div class="rr-gen rr-gen-sfx" tabindex="-1">
                <div class="rr-sfx-toolbar">
                    <div class="rr-sfx-seg">
                        <button class="rr-sfx-mode-btn${on(this.mode === 'sound')}" data-mode="sound">${this._t('Sound')}</button>
                        <button class="rr-sfx-mode-btn${on(this.mode === 'pattern')}" data-mode="pattern">${this._t('Pattern')}</button>
                    </div>
                    <button class="rr-sfx-play rr-btn-chip rr-sfx-primary" title="${esc(this._t('Play (Space)'))}">${SFX_ICONS.play} ${this._t('Play')}</button>
                    <button class="rr-sfx-stop rr-btn-chip">${SFX_ICONS.stop} ${this._t('Stop')}</button>
                    <label class="rr-sfx-check" title="${esc(this._t('Play the sound each time you finish changing it'))}"><input type="checkbox" class="rr-sfx-autoplay"${this.autoPlay ? ' checked' : ''}>${this._t('Play on change')}</label>
                    <label class="rr-sfx-check${inPattern ? ' is-off' : ''}"${inPattern ? ' style="opacity: 0.42; cursor: default;"' : ''} title="${esc(this._t(inPattern ? 'Loop is only available in Sound mode.' : 'Bake a seamless loop of the held part of the sound, for an engine, wind or a hum. Lengthen Sustain Time for a longer loop.'))}"><input type="checkbox" class="rr-sfx-loop"${this.loop ? ' checked' : ''}${inPattern ? ' disabled' : ''}>${SFX_ICONS.loop} ${this._t('Loop')}</label>
                    ${this.loop && this.mode === 'sound' ? `<label class="rr-sfx-check" title="${esc(this._t('Hear the loop slowed down and sped up, the way a vehicle plays its engine sound as it gains speed. Not saved with the sound.'))}">${this._t('Rev')}<input type="range" class="rr-sfx-rev rr-range" min="0.5" max="2" step="0.01" value="1" style="width: 80px;"><span class="rr-sfx-rev-val">1.00×</span></label>` : ''}
                    <div class="rr-sfx-seg">
                        <button class="rr-sfx-rand" title="${esc(this._t('A new sound of the same kind'))}">${SFX_ICONS.dice} ${this._t('Randomize')}</button>
                        ${jitterBtns}
                    </div>
                    <button class="rr-sfx-reset rr-btn-chip">${SFX_ICONS.reset} ${this._t('Reset')}</button>
                    <button class="rr-sfx-undo rr-btn-chip" title="${esc(this._t('Undo'))} (Ctrl+Z)"${this._undo.length ? '' : ' disabled'}>${SFX_ICONS.undo}</button>
                    <button class="rr-sfx-redo rr-btn-chip" title="${esc(this._t('Redo'))} (Ctrl+Y)"${this._redo.length ? '' : ' disabled'}>${SFX_ICONS.redo}</button>
                    <button class="rr-sfx-open rr-btn-chip">${this._t('Open')}</button>
                    <label class="rr-c3d-name rr-c3d-group-pick"><span>${this._t('Group')}</span><select class="rr-select rr-sfx-design-group" title="${esc(this._t('Where Save Design keeps this sound'))}"></select></label>
                    <button class="rr-sfx-keep rr-btn-chip" title="${esc(this._t('Keep this sound\'s settings in the Forge to open and change later. No audio file is made.'))}">${this._t('Save Design')}</button>
                    ${this.mode === 'pattern' ? `
                        <label class="rr-sfx-check">BPM<input type="number" class="rr-sfx-bpm rr-input" value="${this.bpm}" min="40" max="300" style="width: 60px; padding: 3px 6px; font-size: 11px;"></label>
                        <button class="rr-sfx-pattern-clear rr-btn-chip">${this._t('Clear Pattern')}</button>
                    ` : ''}
                    <div class="rr-sfx-info"><span class="rr-sfx-duration">${this._t('Duration:')} 0.00s</span><span class="rr-sfx-peak"></span></div>
                </div>

                <div class="rr-sfx-body">
                    <div class="rr-sfx-archetypes rr-accent-scrollbar">${this._renderSidebar()}</div>
                    ${this._renderCenter()}
                    <div class="rr-sfx-params rr-accent-scrollbar">${this._renderParamControls()}</div>
                    <div class="rr-c3d-gallery" hidden style="z-index: 2;"></div>
                </div>

                <div class="rr-sfx-footer">
                    <label>${this._t('Default name:')}</label>
                    <input type="text" class="rr-sfx-name rr-input" placeholder="${esc(this._t('MySFX'))}" value="${rrEscapeHtml(this.name)}" style="width: 200px; padding: 4px 8px; font-size: 12px;">
                    ${folderPicker}
                    <label>${this._t('Format:')}</label>
                    <select class="rr-sfx-format rr-input" style="padding: 4px 6px; font-size: 12px;">${formats.map(f => `<option value="${f.id}"${f.id === this.saveFormat ? ' selected' : ''}>${this._t(f.label)}</option>`).join('')}</select>
                    <label class="rr-sfx-quality-row" style="display: ${this.saveFormat === 'wav' ? 'none' : 'inline-flex'}; align-items: center; gap: 6px;">${this._t('Quality:')}<input type="range" class="rr-sfx-quality" min="1" max="10" step="1" value="${this.saveQuality}" style="width: 90px;"><span class="rr-sfx-quality-label" style="font-variant-numeric: tabular-nums; min-width: 60px;">${this._qualityLabel()}</span></label>
                    <div class="rr-sfx-hint rr-sfx-save-hint">${footerHint}</div>
                    <div class="rr-sfx-save-status"></div>
                    <button class="rr-sfx-save-as rr-btn-chip" style="margin-left: auto;" title="${esc(this._t('Save the sound to any folder on this computer'))}">${this._t('Save As…')}</button>
                    <button class="rr-sfx-save rr-btn-chip rr-sfx-primary" title="${esc(this._t('The project audio folder Save to Project writes into'))}">${this._t('Save to Project')}</button>
                </div>
            </div>
        `;
        this._wireEvents();
        this._filterSidebar();
        this._drawGraphs();
        this._drawVariations();
        this._refreshVisualizers();

        // Restore scroll positions, and the keyboard to the tool it was in.
        const restore = (selector, top) => { const el = this.root.querySelector(selector); if (el) el.scrollTop = top; };
        restore('.rr-sfx-archetypes', archetypeScroll);
        restore('.rr-sfx-params', paramScroll);
        restore('.rr-sfx-center', centerScroll);
        if (hadFocus) this.root.querySelector('.rr-gen-sfx')?.focus({ preventScroll: true });
    }

    /** The list of sounds to start from: a search, then each section under the app's section header. */
    _renderSidebar() {
        const esc = rrEscapeHtml;
        const groups = new Map(SFX_CATEGORIES.map(category => [category, []]));
        for (const a of ARCHETYPES) {
            const cat = a.category || 'Other';
            if (!groups.has(cat)) groups.set(cat, []);
            groups.get(cat).push(a);
        }
        let html = `<div class="rr-sfx-search-box"><input type="search" class="rr-sfx-search rr-input rr-gen-search" placeholder="${esc(this._t('Search sounds…'))}" value="${esc(this._search)}"></div>`;
        const addTitle = esc(this._t('Add to the current sound as another layer'));
        for (const [cat, list] of groups) {
            if (!list.length) continue;
            html += `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${this._t(cat)}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${list.length}</span></div>`;
            for (const a of list) {
                const marks = (a.loop ? `<span class="rr-sfx-arch-mark" title="${esc(this._t('Loop'))}">${SFX_ICONS.loop}</span>` : '')
                    + (a.layers.length ? `<span class="rr-sfx-arch-mark" title="${esc(this._t('Layers'))}">${a.layers.length + 1}</span>` : '');
                html += `<div class="rr-sfx-arch${a.id === this.activeArchetypeId ? ' is-active' : ''}" data-id="${a.id}"${a.description ? ` title="${esc(this._t(a.description))}"` : ''}>`
                    + `<span class="rr-sfx-arch-name">${this._t(a.name)}${marks}</span>`
                    + `<button class="rr-sfx-arch-add rr-btn-chip" data-add="${a.id}" title="${addTitle}">＋</button></div>`;
            }
        }
        return html + `<div class="rr-sfx-none" hidden>${this._t('No sound matches.')}</div>`;
    }

    /** Hide the sounds (and the sections left empty) that the search does not match. */
    _filterSidebar() {
        const sidebar = this.root.querySelector('.rr-sfx-archetypes');
        if (!sidebar) return;
        const term = (this._search || '').trim().toLowerCase();
        let section = null, sectionName = '', shown = 0, total = 0;
        const close = () => { if (section) section.style.display = shown ? '' : 'none'; };
        for (const el of sidebar.querySelectorAll('.rr-sfx-cat, .rr-sfx-arch')) {
            if (el.classList.contains('rr-sfx-cat')) {
                close();
                section = el; shown = 0;
                sectionName = (el.firstElementChild?.textContent || '').toLowerCase();
            } else {
                const match = !term || sectionName.includes(term) || el.textContent.toLowerCase().includes(term) || (el.title || '').toLowerCase().includes(term);
                el.style.display = match ? '' : 'none';
                if (match) { shown++; total++; }
            }
        }
        close();
        const none = sidebar.querySelector('.rr-sfx-none');
        if (none) none.hidden = total > 0;
    }

    /** The layers the sound is made of: pick one to edit, mute it to hear the rest, remove it. */
    _renderLayers() {
        const esc = rrEscapeHtml;
        const waveform = SFX_SCHEMA.get('waveform');
        const chips = this.layers.map((layer, i) => {
            const option = waveform.options.find(o => o.value === layer.params.waveform) || waveform.options[0];
            return `<div class="rr-sfx-layer${i === this.activeLayer ? ' is-active' : ''}${layer.muted ? ' is-muted' : ''}">`
                + `<button class="rr-sfx-layer-pick" data-layer="${i}" title="${esc(this._t('Edit this layer'))}">${i + 1} · ${this._t(option.label)}</button>`
                + `<button class="rr-sfx-layer-mute" data-mute="${i}" title="${esc(this._t(layer.muted ? 'Unmute' : 'Mute'))}">${layer.muted ? SFX_ICONS.muted : SFX_ICONS.sound}</button>`
                + (this.layers.length > 1 ? `<button class="rr-sfx-layer-del" data-remove="${i}" title="${esc(this._t('Remove this layer'))}">${SFX_ICONS.close}</button>` : '')
                + '</div>';
        }).join('');
        const full = this.layers.length >= SFX_MAX_LAYERS;
        return `<div class="rr-sfx-layers"><span class="rr-sfx-layers-label">${this._t('Layers')}</span>${chips}`
            + `<button class="rr-sfx-layer-add rr-btn-chip"${full ? ' disabled' : ''} title="${esc(this._t('A copy of this layer to change: detune it, delay it, or give it another waveform'))}">${SFX_ICONS.copy} ${this._t('Duplicate layer')}</button>`
            + `<span class="rr-sfx-hint">${this._t('＋ beside a sound in the list adds it as a layer.')}</span></div>`;
    }

    _patternStatusText() {
        return `${this._t('Notes placed:')} ${this.pattern.size}. ${this._t('Pattern length:')} ${(PATTERN_STEPS * 60 / this.bpm / 4).toFixed(2)}s ${this._t('at')} ${this.bpm} BPM.`;
    }

    _renderCenter() {
        if (this.mode !== 'sound') {
            return `
                <div class="rr-sfx-center rr-dark-surface rr-accent-scrollbar">
                    ${this._renderLayers()}
                    <div class="rr-sfx-hint">${this._t('Pattern Editor - click or drag cells to place/erase notes. Rows = pitch (top = high), columns = time (16th notes at BPM).')}</div>
                    ${this._renderPatternGrid()}
                    <div class="rr-sfx-hint rr-sfx-pattern-status">${this._patternStatusText()}</div>
                </div>`;
        }
        const card = (title, meta, body, extra = '') => `<div class="rr-sfx-card"><div class="lit-section-header rr-gen-head"><span>${this._t(title)}</span>${extra || `<span class="rr-gen-head-meta" style="margin-left: auto;">${meta ? this._t(meta) : ''}</span>`}</div>${body}</div>`;
        const graph = cls => `<canvas class="${cls} rr-sfx-drag" width="480" height="140"></canvas>`;
        return `
            <div class="rr-sfx-center rr-dark-surface rr-accent-scrollbar">
                ${this._renderLayers()}
                ${card('Waveform', 'loudness over time · click to play', '<div class="rr-sfx-wrap"><canvas class="rr-sfx-waveform" width="960" height="130"></canvas><div class="rr-sfx-playhead"></div></div>')}
                ${card('Tone over time', 'low notes at the bottom, high at the top', '<div class="rr-sfx-wrap"><canvas class="rr-sfx-spectrum" width="960" height="120"></canvas><div class="rr-sfx-playhead"></div></div>')}
                <div class="rr-sfx-graphs">
                    ${card('Envelope (ADSR)', 'drag the dots', graph('rr-sfx-envelope'))}
                    ${card('Pitch Curve', 'drag the dots', graph('rr-sfx-pitch'))}
                    ${card('Filter', 'drag the dots', graph('rr-sfx-filter'))}
                </div>
                ${card('Variations', '', '<div class="rr-sfx-vars"></div>', `<button class="rr-sfx-vary rr-btn-chip" style="margin-left: auto;" title="${rrEscapeHtml(this._t('Eight sounds near this one to listen to. The strength beside Randomize sets how far they stray.'))}">${SFX_ICONS.dice} ${this._t('Make variations')}</button>`)}
            </div>`;
    }

    _renderPatternGrid() {
        const cellSize = 28;
        const labelCol = 32;
        let html = `<div class="rr-sfx-grid" style="display: inline-grid; grid-template-columns: ${labelCol}px repeat(${PATTERN_STEPS}, ${cellSize}px); gap: 1px; background: var(--color-border-subtle); padding: 1px; border-radius: 3px; user-select: none;">`;
        for (let row = 0; row < PATTERN_ROWS; row++) {
            const isSharp = NOTE_LABELS[row].includes('#');
            html += `<div style="background: ${isSharp ? 'var(--color-bg-input-alt)' : 'var(--color-bg-input)'}; color: var(--color-text); font-size: 10px; text-align: center; line-height: ${cellSize}px; font-family: var(--font-mono); font-weight: 600;">${NOTE_LABELS[row]}</div>`;
            for (let col = 0; col < PATTERN_STEPS; col++) {
                const key = `${row},${col}`;
                const active = this.pattern.has(key);
                const beatLine = (col % 4 === 0) && !active;
                html += `<div class="rr-sfx-cell" data-key="${key}" style="background: ${active ? 'var(--color-accent-bright)' : (beatLine ? 'var(--color-bg-input-alt)' : 'var(--color-bg-deep)')}; cursor: pointer; height: ${cellSize}px;"></div>`;
            }
        }
        html += '</div>';
        return html;
    }

    /** The right panel: Quick Shape, then every parameter of the active layer under its section's header. */
    _renderParamControls() {
        const esc = rrEscapeHtml;
        const p = this.params, count = this.layers.length;
        const head = (group, title, meta = '') => `<div class="lit-section-header rr-gen-head rr-sfx-head${this._collapsed.has(group) ? ' is-collapsed' : ''}" data-group="${esc(group)}" tabindex="0"><span class="rr-sfx-caret">${SFX_ICONS.caret}</span><span>${title}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${meta}</span></div>`;
        const body = (group, cls) => `<div class="rr-sfx-group${cls ? ' ' + cls : ''}${this._collapsed.has(group) ? ' is-collapsed' : ''}" data-group="${esc(group)}">`;

        let html = head('quick', this._t('Quick Shape'), count > 1 ? this._t('all layers') : '') + body('quick', 'rr-sfx-quick');
        for (const quick of SFX_QUICK) {
            html += `<span>${this._t(quick.label)}</span>`
                + `<button class="rr-btn-chip" data-quick="${quick.id}" data-dir="-1">${this._t(quick.less)}</button>`
                + `<button class="rr-btn-chip" data-quick="${quick.id}" data-dir="1">${this._t(quick.more)}</button>`;
        }
        html += '</div>';

        const groups = new Map();
        for (const schema of PARAM_SCHEMA) {
            const g = schema.group || 'Other';
            if (!groups.has(g)) groups.set(g, []);
            groups.get(g).push(schema);
        }
        const typeHint = esc(this._t('Type a value, then Enter'));
        for (const [groupName, schemas] of groups) {
            html += head(groupName, this._t(groupName), count > 1 ? `${this._t('Layer')} ${this.activeLayer + 1}` : '') + body(groupName);
            for (const s of schemas) {
                const val = p[s.key], off = sfxUnused(s.key, p, count, this.mode) ? ' is-off' : '';
                const patDisabled = this.mode === 'pattern' && s.key === 'freqSlide' ? ' disabled' : '';
                if (s.type === 'select') {
                    html += `
                        <div class="rr-gen-param rr-sfx-p${off}" data-key="${s.key}" title="${esc(this._t(s.description))}">
                            <div class="rr-gen-param-row" style="margin-bottom: 0;">
                                <span class="rr-gen-param-label">${this._t(s.label)}</span>
                                <select class="rr-sfx-param rr-select" data-key="${s.key}">${s.options.map(o => `<option value="${o.value}"${o.value === val ? ' selected' : ''}>${this._t(o.label)}</option>`).join('')}</select>
                            </div>
                        </div>`;
                } else {
                    html += `
                        <div class="rr-gen-param rr-sfx-p${off}" data-key="${s.key}" title="${esc(this._t(s.description))}">
                            <div class="rr-gen-param-row">
                                <span class="rr-gen-param-label">${this._t(s.label)}</span>
                                <span class="rr-sfx-num"><input type="number" class="rr-gen-param-val rr-slider-num rr-sfx-val" data-key="${s.key}" data-no-stepper min="${s.min}" max="${s.max}" step="any" value="${(+val).toFixed(sfxDigits(s))}" title="${typeHint}"${patDisabled}>${s.unit ? `<span class="rr-sfx-unit">${s.unit}</span>` : ''}</span>
                            </div>
                            <input type="range" class="rr-sfx-param rr-range" data-key="${s.key}" min="0" max="1000" step="1" value="${Math.round(sfxToPos(s, val) * 1000)}"${patDisabled}>
                            <div class="rr-sfx-ends"><span>${this._t(s.lo)}</span><span>${this._t(s.hi)}</span></div>
                        </div>`;
                }
            }
            html += '</div>';
        }
        return html;
    }

    /** The controls brought up to the sound without drawing the page again: sliders, numbers, what is greyed out. */
    _syncControls() {
        const root = this.root;
        if (!root || typeof root.querySelectorAll !== 'function') return;
        const p = this.params, count = this.layers.length;
        for (const row of root.querySelectorAll('.rr-sfx-p')) {
            const schema = SFX_SCHEMA.get(row.dataset.key);
            if (!schema) continue;
            row.classList.toggle('is-off', sfxUnused(schema.key, p, count, this.mode));
            const control = row.querySelector('.rr-sfx-param');
            if (schema.type === 'select') { if (control) control.value = p[schema.key]; continue; }
            const patDisabled = this.mode === 'pattern' && schema.key === 'freqSlide';
            if (control) { control.value = String(Math.round(sfxToPos(schema, p[schema.key]) * 1000)); control.disabled = patDisabled; }
            const box = row.querySelector('.rr-sfx-val');
            if (box) {
                box.disabled = patDisabled;
                if (box.ownerDocument?.activeElement !== box) box.value = (+p[schema.key]).toFixed(sfxDigits(schema));
            }
        }
        const waveform = SFX_SCHEMA.get('waveform');
        root.querySelectorAll('.rr-sfx-layer-pick').forEach(button => {
            const layer = this.layers[+button.dataset.layer];
            const option = layer && waveform.options.find(o => o.value === layer.params.waveform);
            if (option) button.textContent = `${+button.dataset.layer + 1} · ${this._t(option.label)}`;
        });
        const undo = root.querySelector('.rr-sfx-undo'), redo = root.querySelector('.rr-sfx-redo');
        if (undo) undo.disabled = !this._undo.length;
        if (redo) redo.disabled = !this._redo.length;
        const patStatus = root.querySelector('.rr-sfx-pattern-status');
        if (patStatus) patStatus.textContent = this._patternStatusText();
        this._drawGraphs();
    }

    // ── The sound as audio ────────────────────────────────────────────────────
    /** Render `layers`, level them, and splice a seamless sustain loop when `wantLoop` is true. */
    async _renderLayersSound(layers, wantLoop) {
        const loopPad = (wantLoop && typeof AudioBuffer !== 'undefined') ? sfxLoopPad(layers) : 0;
        const pad = loopPad > 0 ? loopPad + 1e-6 : 0;
        const renderLayers = pad > 0
            ? layers.map(layer => ({ ...layer, params: { ...layer.params, sustain: layer.params.sustain + pad } }))
            : null;
        let buffer = renderLayers
            ? await this.synth.renderOffline(renderLayers)
            : await this.synth.renderOffline(layers);
        let peak = sfxLevel(buffer, layers);
        let looped = false;
        if (wantLoop && typeof AudioBuffer !== 'undefined') {
            const first = sfxStarts(layers)[0];
            const made = first && sfxMakeLoop(buffer, first.start + first.layer.params.attack + first.layer.params.decay, first.layer.params.sustain + pad,
                (numberOfChannels, length, sampleRate) => new AudioBuffer({ numberOfChannels, length, sampleRate }));
            if (made) { buffer = made; looped = true; peak = Math.min(peak, sfxLimit(buffer)); }
        }
        return { buffer, peak, looped };
    }

    /**
     * What Play plays and Bake & Save writes: the pattern when there is one, else the layers mixed; brought to the
     * loudness its Volume asks for (sfxLevel); and cut to a seamless loop of the first layer's sustain when Loop is on.
     */
    async _renderSound() {
        const pattern = this.mode === 'pattern' && this.pattern.size > 0;
        if (pattern) {
            const buffer = await this.synth.renderPatternOffline(this.pattern, this.layers, this.bpm);
            const peak = sfxLevel(buffer, this.layers);
            return { buffer, peak, looped: false };
        }
        return this._renderLayersSound(this.layers, this.loop);
    }

    /** The current sound rendered once, until it changes. */
    async _currentSound() {
        const key = `${this._snapshot()}|${this.mode}`;
        if (!this._sound || this._sound.key !== key) {
            const entry = { key, made: null };
            entry.made = this._renderSound().catch(err => {
                if (this._sound === entry) this._sound = null;
                throw err;
            });
            this._sound = entry;
        }
        return this._sound.made;
    }

    async _play() {
        if (!this.root || typeof this.root.querySelector !== 'function' || !this.root.querySelector('.rr-sfx-play')) return;
        if (this.mode === 'pattern' && this.pattern.size === 0) {
            this._stop();
            this._showSaveStatus(this._t('Place at least one note in the pattern first.'));
            return;
        }
        const token = this._playToken = (this._playToken || 0) + 1;
        try {
            const sound = await this._currentSound();
            if (token !== this._playToken) return;
            this.synth.playBuffer(sound.buffer, { loop: sound.looped, rate: sound.looped ? this.revRate : 1 });
            this._runPlayhead(sound.buffer.duration, sound.looped);
            if (this.loop && !sound.looped && this.mode === 'sound') this._showSaveStatus(this._t('Too short to loop: lengthen Sustain Time.'));
        } catch (e) {
            console.warn('SoundEffectGenerator play:', e);
        }
    }

    _stop() {
        this._playToken = (this._playToken || 0) + 1;
        this.synth.stop();
        this._stopPlayhead();
    }

    /** A line across the waveform and the tone picture at what is being heard. */
    _runPlayhead(duration, loop) {
        this._stopPlayhead();
        const heads = this.root.querySelectorAll('.rr-sfx-playhead');
        if (!heads.length || !(duration > 0) || typeof requestAnimationFrame !== 'function') return;
        let at = 0, last = performance.now();
        const tick = now => {
            at += (now - last) / 1000 * (loop ? this.revRate : 1);
            last = now;
            if (!this.synth.playing || (!loop && at >= duration)) { this._stopPlayhead(); return; }
            if (loop) at %= duration;
            for (const head of heads) { head.style.opacity = '0.85'; head.style.left = `${at / duration * 100}%`; }
            this._playheadFrame = requestAnimationFrame(tick);
        };
        this._playheadFrame = requestAnimationFrame(tick);
    }

    _stopPlayhead() {
        if (this._playheadFrame) { cancelAnimationFrame(this._playheadFrame); this._playheadFrame = null; }
        if (this.root && typeof this.root.querySelectorAll === 'function') this.root.querySelectorAll('.rr-sfx-playhead').forEach(head => { head.style.opacity = '0'; });
    }

    // ── Visualizers ───────────────────────────────────────────────────────────
    _colors() {
        return {
            back: ThemeColors.resolve('--color-bg-deep', '#000'),
            dim: ThemeColors.resolve('--color-text-dim', '#666'),
            muted: ThemeColors.resolve('--color-text-muted', '#999'),
            strong: ThemeColors.resolve('--color-text-strong', '#fff'),
            accent: ThemeColors.resolve('--color-accent-bright', '#ffd700')
        };
    }

    /** The pictures of the whole sound (waveform, tone over time, length, peak), a moment after the last change. */
    _refreshVisualizers() {
        if (this._vizTimer) clearTimeout(this._vizTimer);
        const token = this._vizToken = (this._vizToken || 0) + 1;
        if (!this.root || typeof this.root.querySelector !== 'function' || !this.root.querySelector('.rr-sfx-toolbar')) return;
        this._vizTimer = setTimeout(async () => {
            this._vizTimer = null;
            if (token !== this._vizToken) return;
            if (this.mode === 'pattern' && this.pattern.size === 0) {
                const dur = this.root.querySelector('.rr-sfx-duration');
                if (dur) dur.textContent = `${this._t('Duration:')} 0.00s`;
                const peak = this.root.querySelector('.rr-sfx-peak');
                if (peak) peak.textContent = '';
                return;
            }
            try {
                const sound = await this._currentSound();
                if (token !== this._vizToken || !this.root || !this.root.querySelector('.rr-sfx-toolbar')) return;
                this._drawWaveform(sound.buffer);
                this._drawSpectrum(sound.buffer);
                const dur = this.root.querySelector('.rr-sfx-duration');
                if (dur) dur.textContent = `${this._t('Duration:')} ${(sound.buffer.length / sound.buffer.sampleRate).toFixed(2)}s`;
                const peak = this.root.querySelector('.rr-sfx-peak');
                if (peak) peak.textContent = sound.peak > 0 ? `${this._t('Peak:')} ${(20 * Math.log10(sound.peak)).toFixed(1)} dB` : '';
            } catch (e) {
                if (token === this._vizToken) console.warn('Visualizer render failed:', e);
            }
        }, 80);
    }

    _drawWaveform(buffer) {
        const canvas = this.root.querySelector('.rr-sfx-waveform');
        if (!canvas) return;
        sfxDrawWave(canvas.getContext('2d'), buffer.getChannelData(0), canvas.width, canvas.height, this._colors());
    }

    /** Tone over time: each column a moment, low pitches at the bottom; the brighter, the louder. */
    _drawSpectrum(buffer) {
        const canvas = this.root.querySelector('.rr-sfx-spectrum');
        if (!canvas) return;
        const g = canvas.getContext('2d'), w = canvas.width, h = canvas.height, colors = this._colors();
        const cols = Math.floor(w / 3), rows = Math.floor(h / 2);
        const levels = sfxSpectrogram(buffer.getChannelData(0), buffer.sampleRate, cols, rows);
        const back = sfxRgb(colors.back, [0, 0, 0]), accent = sfxRgb(colors.accent, [255, 215, 0]);
        const image = g.createImageData(w, h), px = image.data;
        for (let y = 0; y < h; y++) {
            const row = Math.min(rows - 1, Math.floor((h - 1 - y) / h * rows));
            for (let x = 0; x < w; x++) {
                const v = levels[Math.min(cols - 1, Math.floor(x / w * cols)) * rows + row];
                // Quiet is the background, loud the accent, the very loudest toward white.
                const a = Math.min(1, v * v / 0.56), white = Math.max(0, (v - 0.8) / 0.2) * 0.6, at = (y * w + x) * 4;
                for (let c = 0; c < 3; c++) {
                    const tone = back[c] + (accent[c] - back[c]) * a;
                    px[at + c] = tone + (255 - tone) * white;
                }
                px[at + 3] = 255;
            }
        }
        g.putImageData(image, 0, 0);
        g.fillStyle = colors.muted;
        g.font = '10px sans-serif';
        g.textAlign = 'left';
        const high = Math.min(SFX_SPECTRUM.high, buffer.sampleRate / 2 * 0.98);
        for (const hz of [100, 1000, 10000]) {
            const y = h - Math.log(hz / SFX_SPECTRUM.low) / Math.log(high / SFX_SPECTRUM.low) * h;
            g.fillText(hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`, 4, y + 3);
        }
    }

    /** The active layer's three shapes, each with dots to drag. */
    _drawGraphs() {
        if (!this.root || typeof this.root.querySelector !== 'function') return;
        this._drawEnvelope();
        this._drawPitch();
        this._drawFilter();
    }

    _dots(g, handles, colors) {
        for (const handle of handles) {
            g.beginPath();
            g.arc(handle.x, handle.y, 6, 0, Math.PI * 2);
            g.fillStyle = colors.back;
            g.fill();
            g.lineWidth = 2.5;
            g.strokeStyle = colors.accent;
            g.stroke();
        }
    }

    /** Where the envelope's corners are on its canvas, and the way back from a point to a time and a level. */
    _envGeo(canvas) {
        const p = this.params, w = canvas.width, h = canvas.height, pad = 14, top = 16, base = h - 22;
        const total = Math.max(0.001, sfxDuration(p));
        // The time across the picture holds still while a dot is dragged (the dot stays under the pointer), and
        // between drags changes only when the sound no longer fits it or has become a small corner of it.
        if (this._graphDrag !== '.rr-sfx-envelope' && (!this._envSpan || total > this._envSpan * 1.001 || total < this._envSpan * 0.25)) this._envSpan = Math.max(0.05, total * 1.3);
        const span = this._envSpan;
        const x = t => pad + (w - pad * 2) * Math.min(1, t / span), y = level => base - (base - top) * level;
        const a = p.attack, d = a + p.decay, s = d + p.sustain;
        return {
            p, w, h, pad, top, base, total, x, y,
            time: px => Math.max(0, Math.min(1, (px - pad) / (w - pad * 2))) * span,
            level: py => Math.max(0, Math.min(1, (base - py) / (base - top))),
            handles: [
                { id: 'attack', x: x(a), y: y(1) }, { id: 'decay', x: x(d), y: y(p.sustainLevel) },
                { id: 'sustain', x: x(s), y: y(p.sustainLevel) }, { id: 'release', x: x(total), y: y(p.endLevel || 0) }
            ]
        };
    }

    _drawEnvelope() {
        const canvas = this.root.querySelector('.rr-sfx-envelope');
        if (!canvas) return;
        const g = canvas.getContext('2d'), geo = this._envGeo(canvas), colors = this._colors(), hs = geo.handles;
        g.fillStyle = colors.back;
        g.fillRect(0, 0, geo.w, geo.h);
        const path = () => { g.beginPath(); g.moveTo(geo.x(0), geo.base); for (const hd of hs) g.lineTo(hd.x, hd.y); };
        g.fillStyle = colors.accent;
        g.globalAlpha = 0.18;
        path(); g.lineTo(hs[3].x, geo.base); g.closePath(); g.fill();
        g.globalAlpha = 1;
        g.strokeStyle = colors.accent; g.lineWidth = 2;
        path(); g.lineTo(hs[3].x, geo.base); g.stroke();
        g.fillStyle = colors.muted;
        g.font = '11px sans-serif'; g.textAlign = 'center';
        const marks = [['A', geo.x(0), hs[0].x], ['D', hs[0].x, hs[1].x], ['S', hs[1].x, hs[2].x], ['R', hs[2].x, hs[3].x]];
        for (const [letter, from, to] of marks) if (to - from > 10) g.fillText(letter, (from + to) / 2, geo.h - 6);
        g.textAlign = 'right';
        g.fillText(`${geo.total.toFixed(2)} s`, geo.w - 6, 12);
        this._dots(g, hs, colors);
    }

    _envMove(id, px, py, geo) {
        // Pulled against the right edge, the picture makes room a little at a time.
        if (px > geo.w - geo.pad) this._envSpan *= 1.03;
        const p = this.params, t = geo.time(px);
        const set = (key, value) => { p[key] = sfxSnap(SFX_SCHEMA.get(key), value); };
        if (id === 'attack') set('attack', t);
        else if (id === 'decay') { set('decay', t - p.attack); set('sustainLevel', geo.level(py)); }
        else if (id === 'sustain') { set('sustain', t - p.attack - p.decay); set('sustainLevel', geo.level(py)); }
        else {
            set('release', t - p.attack - p.decay - p.sustain);
            // The end dot also moves up: a sound that stops short. Near the floor it is silence.
            const level = geo.level(py);
            set('endLevel', level < 0.04 ? 0 : level);
        }
    }

    /** The pitch through the sound (Hz) at a fraction of its length, as the synth schedules it; no vibrato. */
    _pitchAt(p, fraction) {
        const total = Math.max(0.001, sfxDuration(p)), t = fraction * total;
        const peaked = Math.abs(p.pitchPeak || 0) > 0.1;
        const from = peaked ? Math.min(total, Math.max(0.001, p.pitchDecayTime || 0)) : 0;
        if (peaked && t < from) return Math.max(20, p.baseFreq * Math.pow(2, (p.pitchPeak / 12) * (1 - t / from)));
        if (peaked && total <= from) return Math.max(20, p.baseFreq);
        const slid = total > from ? Math.min(1, (t - from) / (total - from)) : 1;
        return Math.max(20, p.baseFreq * Math.pow(2, (p.freqSlide || 0) * slid));
    }

    _pitchGeo(canvas) {
        const p = this.params, w = canvas.width, h = canvas.height, pad = 14, top = 18, base = h - 16;
        let low = Infinity, high = 0;
        for (let i = 0; i <= 60; i++) { const f = this._pitchAt(p, i / 60); if (f < low) low = f; if (f > high) high = f; }
        const depth = p.vibratoDepth > 0.1 ? p.vibratoDepth : 0;
        const need = [Math.max(15, low - depth), Math.min(22000, high + depth)];
        // As the envelope's: still through a drag, refitted between drags only when the curve leaves it or is lost in it.
        const kept = this._pitchRange;
        if (this._graphDrag !== '.rr-sfx-pitch' && (!kept || need[0] < kept[0] * 1.1 || need[1] > kept[1] / 1.1 || kept[1] / kept[0] > (need[1] / need[0]) * 12)) {
            this._pitchRange = [Math.max(12, need[0] / 2), Math.min(24000, need[1] * 2)];
        }
        const range = this._pitchRange;
        const span = Math.log(range[1] / range[0]);
        const x = fraction => pad + (w - pad * 2) * fraction, y = f => base - (base - top) * Math.log(Math.max(range[0], Math.min(range[1], f)) / range[0]) / span;
        return {
            p, w, h, pad, top, base, x, y, low, high,
            freq: py => range[0] * Math.exp(Math.max(0, Math.min(1, (base - py) / (base - top))) * span),
            handles: [
                { id: 'start', x: x(0), y: y(this._pitchAt(p, 0)) }, { id: 'base', x: x(0.5), y: y(this._pitchAt(p, 0.5)) },
                { id: 'end', x: x(1), y: y(this._pitchAt(p, 1)) }
            ]
        };
    }

    _drawPitch() {
        const canvas = this.root.querySelector('.rr-sfx-pitch');
        if (!canvas) return;
        const g = canvas.getContext('2d'), colors = this._colors(), p = this.params, w = canvas.width, h = canvas.height;
        g.fillStyle = colors.back;
        g.fillRect(0, 0, w, h);
        const noPitch = p.waveform === 'noise' && !((p.subOscLevel || 0) > 0.001);
        canvas.classList.toggle('is-idle', noPitch);
        if (noPitch) {
            g.fillStyle = colors.muted;
            g.font = '12px sans-serif'; g.textAlign = 'center';
            g.fillText(this._t('Noise - no pitch curve'), w / 2, h / 2 + 4);
            return;
        }
        const geo = this._pitchGeo(canvas), total = Math.max(0.001, sfxDuration(p)), wobble = p.vibratoDepth > 0.1;
        g.strokeStyle = colors.accent; g.lineWidth = 2;
        g.beginPath();
        for (let i = 0; i <= 240; i++) {
            const fraction = i / 240;
            const f = this._pitchAt(p, fraction) + (wobble ? Math.sin(fraction * total * Math.PI * 2 * (p.vibratoRate || 5)) * p.vibratoDepth : 0);
            if (i === 0) g.moveTo(geo.x(fraction), geo.y(f)); else g.lineTo(geo.x(fraction), geo.y(f));
        }
        g.stroke();
        g.fillStyle = colors.muted;
        g.font = '11px sans-serif';
        g.textAlign = 'left';
        g.fillText(`${Math.round(this._pitchAt(p, 0))} Hz`, 6, 12);
        g.textAlign = 'right';
        g.fillText(`${Math.round(this._pitchAt(p, 1))} Hz`, w - 6, 12);
        this._dots(g, geo.handles, colors);
    }

    _pitchMove(id, px, py, geo) {
        if (py < geo.top) this._pitchRange[1] = Math.min(24000, this._pitchRange[1] * 1.03);
        else if (py > geo.base) this._pitchRange[0] = Math.max(12, this._pitchRange[0] / 1.03);
        const p = this.params, f = geo.freq(py);
        const set = (key, value) => { p[key] = sfxSnap(SFX_SCHEMA.get(key), value); };
        if (id === 'base') {
            set('baseFreq', f / (this._pitchAt(p, 0.5) / p.baseFreq));
        } else if (id === 'start') {
            set('pitchPeak', 12 * Math.log2(f / p.baseFreq));
            // A peak with no time to fall is not heard: give it a moment.
            if (Math.abs(p.pitchPeak) > 0.1 && p.pitchDecayTime < 0.02) set('pitchDecayTime', Math.min(0.1, sfxDuration(p) / 3));
        } else {
            set('freqSlide', Math.log2(f / p.baseFreq));
        }
    }

    _filterGeo(canvas) {
        const p = this.params, w = canvas.width, h = canvas.height, pad = 14, top = 10, base = h - 8, low = 20, high = 22050;
        const span = Math.log(high / low);
        const x = fraction => pad + (w - pad * 2) * fraction, y = f => base - (base - top) * Math.log(Math.max(low, Math.min(high, f)) / low) / span;
        return {
            p, w, h, pad, top, base, x, y,
            freq: py => low * Math.exp(Math.max(0, Math.min(1, (base - py) / (base - top))) * span),
            handles: [
                { id: 'lowpassFreq', x: x(0), y: y(p.lowpassFreq) }, { id: 'highpassFreq', x: x(0.5), y: y(p.highpassFreq) },
                { id: 'lowpassEnd', x: x(1), y: y(p.lowpassEnd) }
            ]
        };
    }

    /** What the filters let through: the band between the highpass (below) and the lowpass's sweep (above). */
    _drawFilter() {
        const canvas = this.root.querySelector('.rr-sfx-filter');
        if (!canvas) return;
        const g = canvas.getContext('2d'), colors = this._colors(), geo = this._filterGeo(canvas), p = geo.p, hs = geo.handles;
        g.fillStyle = colors.back;
        g.fillRect(0, 0, geo.w, geo.h);
        const floor = Math.min(hs[1].y, geo.base);
        g.fillStyle = colors.accent;
        g.globalAlpha = 0.18;
        g.beginPath();
        g.moveTo(hs[0].x, Math.min(hs[0].y, floor)); g.lineTo(hs[2].x, Math.min(hs[2].y, floor));
        g.lineTo(hs[2].x, floor); g.lineTo(hs[0].x, floor);
        g.closePath(); g.fill();
        g.globalAlpha = 1;
        g.strokeStyle = colors.accent;
        g.lineWidth = 1.5 + Math.min(3, (p.lowpassQ || 1) / 4);
        g.beginPath(); g.moveTo(hs[0].x, hs[0].y); g.lineTo(hs[2].x, hs[2].y); g.stroke();
        g.lineWidth = 1.5;
        g.setLineDash([5, 4]);
        g.beginPath(); g.moveTo(hs[0].x, hs[1].y); g.lineTo(hs[2].x, hs[1].y); g.stroke();
        g.setLineDash([]);
        g.fillStyle = colors.muted;
        g.font = '11px sans-serif';
        const hz = f => (f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`);
        const above = handle => (handle.y > 24 ? handle.y - 10 : handle.y + 18);
        g.textAlign = 'left';
        g.fillText(hz(p.lowpassFreq), hs[0].x + 10, above(hs[0]));
        g.textAlign = 'right';
        g.fillText(hz(p.lowpassEnd), hs[2].x - 10, above(hs[2]));
        g.textAlign = 'center';
        if (p.highpassFreq >= 20) g.fillText(hz(p.highpassFreq), hs[1].x, hs[1].y - 10);
        this._dots(g, hs, colors);
    }

    _filterMove(id, px, py, geo) {
        const f = geo.freq(py);
        this.params[id] = sfxSnap(SFX_SCHEMA.get(id), id === 'highpassFreq' && f < 22 ? 0 : f);
    }

    /**
     * Dots on a graph that drag: `geo(canvas)` gives the dots, `move(id, x, y, geo)` sets the sound from where one
     * is dragged to; `begin` and `end` hold the graph's scale still for the length of a drag.
     */
    _wireGraph(selector, geo, move, begin, end) {
        const canvas = this.root.querySelector(selector);
        if (!canvas) return;
        const point = e => {
            const rect = canvas.getBoundingClientRect();
            return { x: (e.clientX - rect.left) * canvas.width / rect.width, y: (e.clientY - rect.top) * canvas.height / rect.height, reach: 16 * canvas.width / Math.max(1, rect.width) };
        };
        const pick = pt => {
            let found = null, best = pt.reach;
            for (const handle of geo(canvas).handles) {
                const d = Math.hypot(handle.x - pt.x, handle.y - pt.y);
                // Two dots on one spot (no sustain time): the later one when pulled to the right.
                if (d < best - 0.5 || (found && Math.abs(d - best) <= 0.5 && pt.x >= handle.x)) { found = handle.id; best = d; }
            }
            return found;
        };
        let dragging = null;
        canvas.addEventListener('pointerdown', e => {
            if (canvas.classList.contains('is-idle')) return;
            const id = pick(point(e));
            if (!id) return;
            e.preventDefault();
            dragging = id;
            this._graphDrag = selector;
            try { canvas.setPointerCapture(e.pointerId); } catch (error) { /* a pointer that cannot be captured still drags inside the graph */ }
            if (begin) begin(canvas);
            this._drawGraphs();
        });
        canvas.addEventListener('pointermove', e => {
            const pt = point(e);
            if (!dragging) { canvas.style.cursor = !canvas.classList.contains('is-idle') && pick(pt) ? 'grab' : 'default'; return; }
            move(dragging, pt.x, pt.y, geo(canvas));
            this._syncControls();
            this._refreshVisualizers();
        });
        const release = () => {
            if (!dragging) return;
            dragging = null;
            this._graphDrag = null;
            if (end) end();
            this._commit();
        };
        canvas.addEventListener('pointerup', release);
        canvas.addEventListener('pointercancel', release);
    }

    // ── Variations ────────────────────────────────────────────────────────────
    /** Eight sounds near this one, rendered to listen to; Use takes one as the sound. */
    async _makeVariations() {
        const token = this._varyToken = (this._varyToken || 0) + 1;
        const strength = JITTER_STRENGTHS[this.jitterStrength] || 0.30, locked = this._locked();
        const wantLoop = !!this.loop;
        const box = this.root && this.root.querySelector('.rr-sfx-vars');
        if (box) box.innerHTML = `<div class="rr-sfx-hint">${this._t('Making variations…')}</div>`;
        const made = [];
        for (let i = 0; i < 8; i++) {
            const layers = this.layers.map(layer => ({ params: sfxJitter(layer.params, strength, locked), seed: sfxNewSeed(), muted: layer.muted }));
            try {
                const { buffer, looped } = await this._renderLayersSound(layers, wantLoop);
                made.push({ layers, buffer, looped });
            } catch (e) { console.warn('SoundEffectGenerator variation:', e); }
            if (token !== this._varyToken) return;
        }
        this._variations = made;
        if (this.root && this.root.querySelector('.rr-sfx-vars')) this._drawVariations();
    }

    _drawVariations() {
        const box = this.root.querySelector('.rr-sfx-vars');
        if (!box) return;
        if (!this._variations.length) {
            box.innerHTML = `<div class="rr-sfx-hint">${this._t('Make variations to hear eight sounds near this one. Click one to listen, and Use to take it.')}</div>`;
            return;
        }
        const esc = rrEscapeHtml, listen = esc(this._t('Click to listen'));
        box.innerHTML = this._variations.map((v, i) =>
            `<div class="rr-sfx-var" data-var="${i}" title="${listen}"><canvas width="240" height="72"></canvas><button class="rr-sfx-var-use rr-btn-chip" data-use="${i}">${this._t('Use')}</button></div>`
        ).join('');
        const colors = this._colors();
        box.querySelectorAll('.rr-sfx-var').forEach((tile, i) => {
            const canvas = tile.querySelector('canvas');
            sfxDrawWave(canvas.getContext('2d'), this._variations[i].buffer.getChannelData(0), canvas.width, canvas.height, colors);
        });
    }

    _playVariation(index) {
        const variation = this._variations[index];
        if (!variation) return;
        this._playToken = (this._playToken || 0) + 1;
        this._stopPlayhead();
        const looped = !!(this.loop && variation.looped !== false);
        this.synth.playBuffer(variation.buffer, { loop: looped, rate: looped ? this.revRate : 1 });
    }

    _useVariation(index) {
        const variation = this._variations[index];
        if (!variation) return;
        this.layers = variation.layers.map(layer => ({ params: { ...layer.params }, seed: layer.seed, muted: !!layer.muted }));
        this.activeLayer = Math.min(this.activeLayer, this.layers.length - 1);
        this._commit({ render: true });
    }

    // ── Pattern cell paint helpers ────────────────────────────────────────────
    _paintCell(cell, key, active) {
        const col = parseInt(key.split(',')[1]);
        if (active) {
            this.pattern.add(key);
            cell.style.background = 'var(--color-accent-bright)';
        } else {
            this.pattern.delete(key);
            cell.style.background = (col % 4 === 0) ? 'var(--color-bg-input-alt)' : 'var(--color-bg-deep)';
        }
        const patStatus = this.root && this.root.querySelector('.rr-sfx-pattern-status');
        if (patStatus) patStatus.textContent = this._patternStatusText();
    }

    // ── Event wiring ──────────────────────────────────────────────────────────
    _wireEvents() {
        const root = this.root;
        // Every render wires the same root element: the previous render's listeners must go with it, or one click
        // acts once per render so far.
        if (this._wiring) this._wiring.abort();
        this._wiring = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const wired = this._wiring ? { signal: this._wiring.signal } : undefined;
        const design = cls => root.querySelector(cls);

        root.addEventListener('click', e => {
            const hit = selector => e.target.closest(selector);
            let el;
            if (hit('.rr-c3d-gallery')) return;
            if (hit('.rr-sfx-play') || hit('.rr-sfx-waveform') || hit('.rr-sfx-spectrum')) this._play();
            else if (hit('.rr-sfx-stop')) this._stop();
            else if (hit('.rr-sfx-rand')) this._randomizeFromArchetype();
            else if (hit('.rr-sfx-reset')) this._seedFromArchetype(this.activeArchetypeId);
            else if (hit('.rr-sfx-undo')) this._undoStep(-1);
            else if (hit('.rr-sfx-redo')) this._undoStep(1);
            else if (hit('.rr-sfx-save-as')) this._saveSfx(true);
            else if (hit('.rr-sfx-save')) this._saveSfx(false);
            else if (hit('.rr-sfx-open')) this._showGallery();
            else if (hit('.rr-sfx-keep')) this.saveDesign();
            else if (hit('.rr-sfx-vary')) this._makeVariations();
            else if ((el = hit('.rr-sfx-var-use'))) this._useVariation(+el.dataset.use);
            else if ((el = hit('.rr-sfx-var'))) this._playVariation(+el.dataset.var);
            else if ((el = hit('.rr-sfx-jitter-btn'))) {
                this.jitterStrength = el.dataset.strength;
                this._saveConfig();
                root.querySelectorAll('.rr-sfx-jitter-btn').forEach(b => b.classList.toggle('is-on', b.dataset.strength === this.jitterStrength));
            } else if ((el = hit('.rr-sfx-mode-btn'))) {
                if (this.mode === el.dataset.mode) return;
                this.mode = el.dataset.mode;
                this._stop();
                this._commit({ render: true, play: false });
            } else if ((el = hit('.rr-sfx-arch-add'))) this._addArchetypeLayers(el.dataset.add);
            else if ((el = hit('.rr-sfx-arch'))) this._seedFromArchetype(el.dataset.id);
            else if ((el = hit('.rr-sfx-layer-pick'))) this._pickLayer(+el.dataset.layer);
            else if ((el = hit('.rr-sfx-layer-mute'))) this._toggleMute(+el.dataset.mute);
            else if ((el = hit('.rr-sfx-layer-del'))) this._removeLayer(+el.dataset.remove);
            else if (hit('.rr-sfx-layer-add')) this._duplicateLayer();
            else if ((el = hit('[data-quick]'))) this._nudge(el.dataset.quick, +el.dataset.dir);
            else if ((el = hit('.rr-sfx-head'))) this._toggleGroup(el.dataset.group);
            else if (hit('.rr-sfx-pattern-clear')) {
                this.pattern.clear();
                this._commit({ render: true, play: false });
            }
        }, wired);

        root.addEventListener('input', e => {
            const el = e.target;
            if (!el || !el.classList) return;
            if (el.classList.contains('rr-sfx-param') && el.type === 'range') {
                // A slider's travel is 0 to 1000; its value is where that falls on the param's own scale.
                const schema = SFX_SCHEMA.get(el.dataset.key);
                this.params[schema.key] = sfxFromPos(schema, el.value / 1000);
                const box = el.parentElement.querySelector('.rr-sfx-val');
                if (box) box.value = this.params[schema.key].toFixed(sfxDigits(schema));
                this._refreshOff();
                this._drawGraphs();
                this._refreshVisualizers();
            } else if (el.classList.contains('rr-sfx-search')) {
                this._search = el.value;
                this._filterSidebar();
            } else if (el.classList.contains('rr-sfx-name')) {
                this.name = el.value;
            } else if (el.classList.contains('rr-sfx-quality')) {
                this.saveQuality = Math.max(1, Math.min(10, parseInt(el.value, 10) || 7));
                const label = design('.rr-sfx-quality-label');
                if (label) label.textContent = this._qualityLabel();
                this._saveConfig();
            } else if (el.classList.contains('rr-sfx-rev')) {
                this.revRate = Math.max(0.5, Math.min(2, parseFloat(el.value) || 1));
                const label = design('.rr-sfx-rev-val');
                if (label) label.textContent = `${this.revRate.toFixed(2)}×`;
                this.synth.setRate(this.revRate);
            }
        }, wired);

        root.addEventListener('change', async e => {
            const el = e.target;
            if (!el || !el.classList) return;
            if (el.classList.contains('rr-sfx-param')) {
                if (el.type !== 'range') this.params[el.dataset.key] = el.value;
                this._commit();
            } else if (el.classList.contains('rr-sfx-val')) {
                // A typed value: held to the slider's limits and its step, like a drag to that point.
                const schema = SFX_SCHEMA.get(el.dataset.key), typed = el.value.trim() === '' ? NaN : Number(el.value);
                if (Number.isFinite(typed)) this.params[schema.key] = sfxSnap(schema, typed);
                el.value = this.params[schema.key].toFixed(sfxDigits(schema));
                this._commit();
            } else if (el.classList.contains('rr-sfx-autoplay')) {
                this.autoPlay = el.checked;
                this._saveConfig();
            } else if (el.classList.contains('rr-sfx-loop')) {
                if (this.mode === 'pattern') return;
                this.loop = el.checked;
                this._commit({ render: true });
            } else if (el.classList.contains('rr-sfx-folder')) {
                if (SFX_AUDIO_FOLDERS.some(f => f.id === el.value)) {
                    this.saveFolder = el.value;
                    this._folderChosen = true;
                    const hint = design('.rr-sfx-save-hint');
                    if (hint) hint.textContent = this._t('saves to {path} in your project').replace('{path}', `audio/${this.saveFolder}/`);
                    this._saveConfig();
                }
            } else if (el.classList.contains('rr-sfx-format')) {
                this.saveFormat = el.value;
                this._formatChosen = true;
                const row = design('.rr-sfx-quality-row');
                if (row) row.style.display = this.saveFormat === 'wav' ? 'none' : 'inline-flex';
                const label = design('.rr-sfx-quality-label');
                if (label) label.textContent = this._qualityLabel();
                this._saveConfig();
            } else if (el.classList.contains('rr-sfx-bpm')) {
                this.bpm = Math.max(40, Math.min(300, parseInt(el.value) || 120));
                this._commit({ render: true, play: false });
            } else if (el.classList.contains('rr-sfx-design-group')) {
                this.designGroup = await RRForgeDesigns.chooseGroup(el.value, this.designGroup, (s, v) => this._t(s, v));
                this._renderDesignGroups();
            }
        }, wired);

        root.addEventListener('keydown', e => {
            const el = e.target, tag = el && el.tagName;
            if (el && el.classList && el.classList.contains('rr-sfx-val')) {
                if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
                else if (e.key === 'Escape') {
                    const schema = SFX_SCHEMA.get(el.dataset.key);
                    el.value = this.params[schema.key].toFixed(sfxDigits(schema));
                    el.blur();
                }
                e.stopPropagation();
                return;
            }
            if (el && el.classList && el.classList.contains('rr-sfx-head') && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault(); e.stopPropagation();
                this._toggleGroup(el.dataset.group);
                return;
            }
            if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && el.type !== 'range' && el.type !== 'checkbox')) return;
            const command = (e.ctrlKey || e.metaKey) && !e.altKey, key = (e.key || '').toLowerCase();
            if (e.code === 'Space' && tag !== 'BUTTON' && !command) {
                e.preventDefault(); e.stopPropagation();
                this._play();
            } else if (command && key === 'z') {
                e.preventDefault(); e.stopPropagation();
                this._undoStep(e.shiftKey ? 1 : -1);
            } else if (command && key === 'y') {
                e.preventDefault(); e.stopPropagation();
                this._undoStep(1);
            }
        }, wired);

        this._renderDesignGroups();

        this._wireGraph('.rr-sfx-envelope', c => this._envGeo(c), (id, x, y, geo) => this._envMove(id, x, y, geo));
        this._wireGraph('.rr-sfx-pitch', c => this._pitchGeo(c), (id, x, y, geo) => this._pitchMove(id, x, y, geo));
        this._wireGraph('.rr-sfx-filter', c => this._filterGeo(c), (id, x, y, geo) => this._filterMove(id, x, y, geo));

        // Pattern grid: drag-to-paint (mousedown starts, mousemove continues, mouseup ends).
        if (this.mode === 'pattern') {
            let painting = false;
            let paintValue = null;

            root.addEventListener('mousedown', (e) => {
                const cell = e.target.closest('.rr-sfx-cell');
                if (!cell) return;
                e.preventDefault();
                painting = true;
                const key = cell.dataset.key;
                paintValue = !this.pattern.has(key);
                this._paintCell(cell, key, paintValue);
            }, wired);

            root.addEventListener('mousemove', (e) => {
                if (!painting) return;
                const cell = e.target.closest('.rr-sfx-cell');
                if (!cell) return;
                const key = cell.dataset.key;
                const isFilled = this.pattern.has(key);
                if (paintValue && !isFilled) this._paintCell(cell, key, true);
                else if (!paintValue && isFilled) this._paintCell(cell, key, false);
            }, wired);

            const stopPaint = () => {
                if (!painting) return;
                painting = false;
                this._commit({ play: false });
            };
            root.addEventListener('mouseup', stopPaint, wired);
            // Also catch mouseup outside the component (e.g. released over sidebar).
            this._docMouseUpHandler = stopPaint;
            document.addEventListener('mouseup', stopPaint);
        }
    }

    /** Fold a section of the right panel away, or open it again. */
    _toggleGroup(group) {
        if (this._collapsed.has(group)) this._collapsed.delete(group); else this._collapsed.add(group);
        const folded = this._collapsed.has(group);
        this.root.querySelectorAll('.rr-sfx-head, .rr-sfx-group').forEach(el => { if (el.dataset.group === group) el.classList.toggle('is-collapsed', folded); });
        this._saveConfig();
    }

    /** Grey out the parameters that do nothing for the sound as it stands. */
    _refreshOff() {
        const p = this.params, count = this.layers.length;
        this.root.querySelectorAll('.rr-sfx-p').forEach(row => row.classList.toggle('is-off', sfxUnused(row.dataset.key, p, count, this.mode)));
    }

    /** Save to Project (`anywhere` false: into the project's audio folder) or Save As (true: anywhere on this computer). */
    async _saveSfx(anywhere = false) {
        const webHost = window.RPGReactorHost?.mode === 'web' ? window.RPGReactorHost : null;
        const projectPath = this._syncProjectPath();
        if (!projectPath && !webHost && !this._requireProjectPath()) return;
        if (this.mode === 'pattern' && this.pattern.size === 0) {
            this._showSaveStatus(this._t('Place at least one note in the pattern first.'));
            return;
        }
        const nameInput = this.root.querySelector('.rr-sfx-name');
        const rawName = sfxSafeFileName(nameInput ? nameInput.value : this.name);
        if (!rawName) { RRDialog.alert(this._t('Enter a name for the sound effect.'), { title: this._dialogTitle(), kind: 'warning' }); return; }

        let buffer;
        try {
            buffer = (await this._renderSound()).buffer;
        } catch (e) {
            console.error('SoundEffectGenerator render:', e);
            RRDialog.alert(`${this._t('Failed to render:')} ${e.message}`, { title: this._dialogTitle(), kind: 'error' });
            return;
        }
        // The chosen format: WAV as is, MP3 through lamejs, OGG through the browser's Opus encoder.
        const exporter = window.RRAudioExport, wavFormat = { id: 'wav', extension: '.wav', mimeType: 'audio/wav' };
        const formats = this._availableFormats();
        let format = formats.find(f => f.id === this.saveFormat) || formats.find(f => f.id === 'ogg') || formats[0] || wavFormat;
        let wav, note = '';
        try {
            let lame = null;
            if (format.id === 'mp3') {
                try { lame = exporter.loadLame(typeof require === 'function' ? require : null); } catch (e) { throw new Error(this._t('The MP3 encoder is not installed in this build.')); }
                if (!lame) throw new Error(this._t('The MP3 encoder is not installed in this build.'));
            }
            try {
                // A baked loop (an engine, wind) meets itself without a gap in MP3 and OGG too (AudioExport, `seamless`).
                wav = exporter ? await exporter.encode(buffer, format.id, this.saveQuality, lame, null, null, { seamless: !!this.loop }) : audioBufferToWav(buffer);
            } catch (e) {
                // OGG is the default, and not every browser can make it: the sound is saved as WAV there, and says so.
                if (format.id !== 'ogg' || this._formatChosen) throw e;
                console.warn('SoundEffectGenerator: OGG is not available here, saving WAV:', e);
                format = exporter.FORMATS.find(f => f.id === 'wav') || wavFormat;
                wav = await exporter.encode(buffer, 'wav', this.saveQuality, null);
                note = ` (${this._t('WAV: this browser cannot make OGG')})`;
            }
        } catch (e) {
            console.error('SoundEffectGenerator encode:', e);
            RRDialog.alert(`${this._t('Failed to encode:')} ${e.message}`, { title: this._dialogTitle(), kind: 'error' });
            return;
        }
        const extension = format.extension;

        const path = require('path');
        const folder = this._effectiveSaveFolder(), file = `${rawName}${extension}`;
        const defaultDir = projectPath ? path.join(projectPath, 'audio', folder) : null;
        const confirmOverwrite = async exists => !exists || await RRDialog.confirm(
            this._t('Overwrite existing file {name}?', { name: file }),
            { title: this._dialogTitle(), ok: this._t('Overwrite'), kind: 'warning' });
        if (webHost) {
            // Save to Project writes into the project's audio folder; Save As lets the browser ask where.
            const targetPath = !anywhere && projectPath ? path.join(defaultDir, file) : null;
            if (targetPath) {
                let exists = false;
                try {
                    const hostFs = webHost.fs || (typeof require === 'function' ? require('fs') : null);
                    exists = !!(hostFs && typeof hostFs.existsSync === 'function' && hostFs.existsSync(targetPath));
                } catch (e) {}
                if (!(await confirmOverwrite(exists))) return;
            }
            try {
                const result = await webHost.saveFile({ data: wav, projectPath: targetPath, suggestedName: file, mimeType: format.mimeType });
                if (result) window.RRAchievements?.earn('FORGE_SOUND');
                if (result) this._showSaveStatus((result.project ? `${this._t('Saved:')} audio/${folder}/${file}` : `${this._t('Saved:')} ${result.path}`) + note);
            } catch (err) {
                console.error('SoundEffectGenerator save:', err);
                RRDialog.alert(`${this._t('Failed to save:')} ${err.message}`, { title: this._dialogTitle(), kind: 'error' });
            }
            return;
        }

        const fs = require('fs');
        const write = target => {
            try {
                fs.mkdirSync(path.dirname(target), { recursive: true });
                sfxWriteFileAtomicSync(fs, target, Buffer.from(wav));
                window.RRAchievements?.earn('FORGE_SOUND');
                const inProject = path.relative(projectPath, target);
                this._showSaveStatus(`${this._t('Saved:')} ${inProject.startsWith('..') || path.isAbsolute(inProject) ? target : inProject.split(path.sep).join('/')}${note}`);
            } catch (err) {
                console.error('SoundEffectGenerator save:', err);
                RRDialog.alert(`${this._t('Failed to save:')} ${err.message}`, { title: this._dialogTitle(), kind: 'error' });
            }
        };
        // Save to Project: straight into audio/<folder>/ under the name, asking only before overwriting a file.
        if (!anywhere) {
            const target = path.join(defaultDir, file);
            if (!(await confirmOverwrite(fs.existsSync(target)))) return;
            write(target);
            return;
        }
        // Save As: the system's save dialog, anywhere on this computer, starting where the last one went.
        const start = this._lastSaveDir || defaultDir;
        try { fs.mkdirSync(defaultDir, { recursive: true }); } catch (e) {}
        const picked = target => { const chosen = sfxNormalizeSavePath(target, extension); this._lastSaveDir = path.dirname(chosen); write(chosen); };
        if (window.RRForgeSaveAs) { window.RRForgeSaveAs.pick(file, start, extension, picked); return; }
        const picker = document.createElement('input');
        picker.type = 'file';
        picker.style.display = 'none';
        picker.setAttribute('nwsaveas', file);
        picker.setAttribute('nwworkingdir', start);
        picker.accept = extension;
        picker.addEventListener('change', e => { const chosen = e.target.files && e.target.files[0]; picker.remove(); if (chosen && chosen.path) picked(chosen.path); });
        // Dismissing the dialog fires `cancel`, not `change`.
        picker.addEventListener('cancel', () => picker.remove());
        document.body.appendChild(picker);
        picker.click();
    }

    // ── Designs (Save Design / Open) ──────────────────────────────────────────
    /** A recipe from anywhere (another author's design) made safe to open; see sfxCleanRecipe. */
    static cleanRecipe(raw) { return sfxCleanRecipe(raw); }

    /** Designs kept in the Forge (RRForgeDesigns): a sound's recipe and its waveform's picture, no audio file. */
    _designsDir() {
        const projectPath = this._syncProjectPath();
        return projectPath ? require('path').join(projectPath, 'forge', 'sound_effect_generator', 'designs') : null;
    }

    _renderDesignGroups() {
        RRForgeDesigns.renderGroups(this.root && this.root.querySelector('.rr-sfx-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
    }

    /** Everything that makes this sound: archetype, every layer's params and noise seed, whether it loops, and the pattern with its tempo. */
    designRecipe() {
        const raw = {
            archetype: this.activeArchetypeId, params: this.layers[0].params, seed: this.layers[0].seed,
            layers: this.layers.slice(1).map(layer => (layer.muted ? { params: layer.params, seed: layer.seed, muted: true } : { params: layer.params, seed: layer.seed })),
            loop: this.loop,
            mode: this.mode, pattern: Array.from(this.pattern), bpm: this.bpm
        };
        if (this.layers[0].muted) raw.muted = true;
        return sfxCleanRecipe(raw);
    }

    /** The tool set to a recipe (cleaned first), kept as the project's current sound. */
    _applyRecipe(raw) {
        const recipe = sfxCleanRecipe(raw);
        this._varyToken = (this._varyToken || 0) + 1;
        this._variations = [];
        this.activeArchetypeId = recipe.archetype;
        this.layers = [sfxNewLayer(recipe.params, recipe.seed, recipe.muted === true), ...recipe.layers.map(layer => sfxNewLayer(layer.params, layer.seed, layer.muted === true))];
        this.activeLayer = 0;
        this.loop = recipe.loop;
        this.mode = recipe.mode;
        this.pattern = new Set(recipe.pattern);
        this.bpm = recipe.bpm;
        this.synth.stop();
        // Drawn only when this tool's page is the one showing: otherwise the next renderInto reads it from the config.
        const showing = !!(this.root && this.root.querySelector('.rr-sfx-params'));
        this._commit({ render: showing, play: showing });
    }

    /** Synthesize a saved sound recipe into an AudioBuffer without mounting UI (used by Workshop auditioning). */
    static async renderRecipeBuffer(raw) {
        const tmp = new SoundEffectGenerator();
        const recipe = sfxCleanRecipe(raw);
        tmp.activeArchetypeId = recipe.archetype;
        tmp.layers = [sfxNewLayer(recipe.params, recipe.seed, recipe.muted === true), ...recipe.layers.map(layer => sfxNewLayer(layer.params, layer.seed, layer.muted === true))];
        tmp.loop = recipe.loop;
        tmp.mode = recipe.mode;
        tmp.pattern = new Set(recipe.pattern);
        tmp.bpm = recipe.bpm;
        const { buffer } = await tmp._renderSound();
        return buffer;
    }

    /** The waveform's picture as a PNG Buffer: the pattern when the pattern is what Bake & Save would make. */
    async _designPicture() {
        const { buffer } = await this._renderSound();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = SFX_PICTURE_SIZE;
        sfxDrawPicture(canvas.getContext('2d'), buffer.getChannelData(0));
        return Buffer.from(canvas.toDataURL('image/png').split(',')[1], 'base64');
    }

    /** Keep the sound's recipe in the Forge under its name, in the chosen group: opened again from Open, no audio made. */
    async saveDesign() {
        if (!this._requireProjectPath()) return false;
        const t = (s, v) => this._t(s, v);
        let name = RRForgeDesigns.folderName(this.name);
        if (!name) {
            name = RRForgeDesigns.folderName(await RRDialog.prompt(this._t('Name this sound:'), { title: this._t('Save Design'), value: this._t('MySFX') }));
            if (!name) return false;
            this.name = name;
            const input = this.root && this.root.querySelector('.rr-sfx-name');
            if (input) input.value = name;
        }
        const group = this.designGroup || '';
        try {
            let picture = null;
            try { picture = await this._designPicture(); } catch (e) { console.warn('[SoundEffectGenerator] design picture', e); }
            const kept = await RRForgeDesigns.save(this._designsDir(), group, name,
                { builder: 'sound', version: SFX_DESIGN_VERSION, recipe: this.designRecipe() }, picture, this._openedDesign, t);
            if (!kept) return false;
            this._openedDesign = { group, name };
            this._renderDesignGroups();
            this._showSaveStatus(this._t('Design {name} saved.', { name }));
            return true;
        } catch (error) {
            console.error('[SoundEffectGenerator] save design', error);
            this._showSaveStatus(this._t('{name} could not be saved.', { name }));
            return false;
        }
    }

    /**
     * Open the design `name` of `group` ('' for none) into the tool: its sound, name and group. Public: the Workshop
     * calls it on the tool's instance once the Forge has opened the tool. Answers whether it opened.
     */
    openDesign(group, name) {
        group = typeof group === 'string' ? group : '';
        const plain = v => typeof v === 'string' && v === RRForgeDesigns.folderName(v) && v !== '.' && v !== '..';
        const dir = this._designsDir();
        try {
            if (!dir || (group && !plain(group)) || !plain(name) || !name) throw new Error('no such design');
            const data = RRForgeDesigns.read(dir, group, name);
            if (!data || typeof data !== 'object' || (data.builder !== undefined && data.builder !== 'sound')) throw new Error('not a sound design');
            this.name = name;
            this._openedDesign = { group, name };
            this.designGroup = group;
            this._applyRecipe(data.recipe);
            this._showSaveStatus(this._t('Opened {name}.', { name }));
            return true;
        } catch (error) {
            console.error('[SoundEffectGenerator] open design', error);
            this._showSaveStatus(this._t('{name} could not be opened.', { name: String(name || '') }));
            return false;
        }
    }

    /** The designs kept in the Forge as pictures to pick from, by group; Escape or ✕ closes it. */
    _showGallery() {
        const box = this.root && this.root.querySelector('.rr-c3d-gallery');
        if (!box || !this._requireProjectPath()) return;
        const t = (s, v) => this._t(s, v);
        box.innerHTML = `<div class="rr-c3d-gallery-head"><span>${this._t('Open a saved sound')}</span><button class="rr-c3d-remove" data-close title="${this._t('Close')}">✕</button></div>
            <div class="rr-c3d-gallery-scroll">${RRForgeDesigns.gallery(this._designsDir(), null, {
                noDesigns: this._t('No designs yet. Save Design keeps a sound here without making an audio file.')
            }, t)}</div>`;
        box.hidden = false;
        // One Escape listener at a time: drawing the gallery again (after a delete, or Open pressed twice) drops the one before.
        if (this._closeGallery) this._closeGallery();
        const close = () => { box.hidden = true; document.removeEventListener('keydown', onKey, true); if (this._closeGallery === close) this._closeGallery = null; };
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        document.addEventListener('keydown', onKey, true);
        this._closeGallery = close;
        box.onclick = e => {
            if (e.target.closest('[data-close]')) { close(); return; }
            const remove = e.target.closest('[data-delete]');
            if (remove) {
                const group = remove.dataset.group || '', name = remove.dataset.delete;
                RRForgeDesigns.remove(this._designsDir(), group, name, t).then(done => {
                    if (!done) return;
                    if (this._openedDesign && this._openedDesign.group === group && this._openedDesign.name === name) this._openedDesign = null;
                    if (group && this.designGroup === group && !RRForgeDesigns.groups(this._designsDir()).includes(group)) {
                        this.designGroup = '';
                    }
                    this._renderDesignGroups();
                    this._showGallery();
                });
                return;
            }
            const card = e.target.closest('.rr-c3d-saved');
            if (!card || card.dataset.kind !== 'design') return;
            close();
            this.openDesign(card.dataset.group || '', card.dataset.name);
        };
    }

    _showSaveStatus(msg) {
        const footer = this.root && this.root.querySelector('.rr-sfx-save-status');
        if (!footer) return;
        footer.textContent = msg;
        footer.style.opacity = '1';
        clearTimeout(this._saveStatusTimer);
        this._saveStatusTimer = setTimeout(() => { footer.style.opacity = '0'; }, 4000);
    }
}

if (typeof window !== 'undefined') window.SoundEffectGenerator = SoundEffectGenerator;
