//=============================================================================
// reactor_target_flash.js
//=============================================================================
// Target flash modes: how a flash on an animation's target changes its
// colours. A flash timing's scope says what is flashed (the target, the
// screen); its mode says how. A timing without `advancedFlash` is the stock
// flash, a fade towards one colour, and never reaches this file.
//
// `advancedFlash` on a flash timing (an Effekseer animation's flashTimings, or
// a sheet animation's timings), every field but `version` and `mode` left out
// at its default:
//
//   version    1
//   mode       "normal"       towards the flash colour, as the stock flash
//              "additive"     the flash colour added
//              "screen"       lightened by the flash colour
//              "invert"       a negative
//              "tintedInvert" a negative in the flash colour
//              "contrast"     light and dark pushed apart, in the flash colour
//              "ramp"         each colour replaced by the ramp's colour for its
//                             brightness
//              "cycle"        dark to light, the colours become a ring of twelve,
//                             which turns one step at a time, or the blend of
//                             two colours, which slides smoothly
//   envelope   "linear" fades to the end (default), "constant" holds and stops,
//              "smooth" eases out and in, "steps" fades in four steps
//   fadeIn     frames it takes to reach full strength (default 0)
//   pulse      { period, minimum, waveform, count }: the strength falls to
//              `minimum` (0..1) and back every `period` frames, as a "sine",
//              "triangle" or "square"; `count` pulses, then steady (0: always)
//   ramp       [[brightness 0..1, r, g, b], ...] 2 to 8 stops (mode "ramp")
//   cycle      { colors, step } (mode "cycle"): the ring, "physical" or "ice"
//              (measured from Chrono Trigger), "negative" (the target's own
//              colours as a negative, its light and dark turning), "mono" (a
//              negative in greys) or "flash" (white down to the flash
//              colour), and the frames it stays on each step (default 3;
//              0: the ring stands still).
//              { colors: "two", dark, light, speed, weight }: dark to light,
//              the colours become the blend from `dark` to `light` ([r, g, b]
//              each), which slides `speed` times a second (default 2; 0: not
//              at all, below 0: the other way). `weight` (default 1, to 4) is
//              how far each colour goes towards its new one: past 1 it goes
//              beyond it, which is harsher
//   retrigger  what the flash does when one is still running on the target:
//              "restart" takes its place (default), "extend" adds its duration
//              to it, "maximum" leaves the stronger of the two
//
// The timing's own colour keeps its meaning: r, g, b the flash colour, and its
// fourth number the full strength, so a reader that knows no modes (RPG Maker,
// an older runtime) plays the stock flash in that colour.
//
// The same record, { color: [r, g, b, strength], duration, advancedFlash },
// says what two other things flash, on the battle screen:
//
//   System.json  rrEnemyActFlash: an enemy about to act, in place of the stock
//                white flash (absent: the stock one)
//   States.json  rrFlash (no duration): a battler, for as long as it has the
//                state; of several, the state of the highest priority. Any other
//                flash shows over it and gives way to it again
//
// Frames here are in the timing's own unit: game frames for an Effekseer
// animation, animation frames for a sheet animation (four game frames each).
//
// The first half of this file is pure and is shared, byte for byte, with the
// editor's animation preview (editor/src/utils/TargetFlash.js), so the two
// work out every flash the same way. The second half gives sprites their
// flash in the running game.
//=============================================================================

(function(root) {
    "use strict";

    const TF = {};
    TF.VERSION = 1;
    TF.MODES = ["normal", "additive", "screen", "invert", "tintedInvert", "contrast", "ramp", "cycle"];
    TF.ENVELOPES = ["linear", "constant", "smooth", "steps"];
    TF.WAVEFORMS = ["sine", "triangle", "square"];
    TF.RETRIGGERS = ["restart", "extend", "maximum"];
    TF.MAX_STOPS = 8;
    TF.CONTRAST = 3;
    TF.STEPS = 4;
    /** Brightness as the ramp reads it. */
    TF.LUMA = [0.299, 0.587, 0.114];
    const fiveBit = colors => colors.map(color => color.map(value => Math.round(value * 255 / 31)));
    /**
     * What a hit does to an enemy in Chrono Trigger: its twelve palette colours
     * become these twelve, and the ring turns while the flash lasts. Read off
     * captures of two imps, where it gives every pixel its exact colour. Both
     * are white, ten steps down to the darkest, and one pale step back.
     */
    TF.RINGS = {
        physical: fiveBit([[31, 31, 31], [30, 30, 26], [30, 29, 23], [29, 29, 21], [28, 28, 16], [28, 27, 13],
            [25, 22, 11], [22, 18, 9], [20, 14, 6], [17, 10, 4], [13, 4, 2], [30, 30, 26]]),
        ice: fiveBit([[31, 31, 31], [29, 30, 31], [27, 27, 31], [25, 26, 31], [24, 25, 30], [22, 23, 30],
            [21, 22, 29], [20, 21, 29], [19, 19, 28], [17, 17, 28], [15, 15, 27], [27, 28, 31]])
    };
    // White to black: standing still, dark and light have changed places.
    TF.RINGS.negative = TF.RINGS.mono = Array.from({ length: 12 }, (_, i) => new Array(3).fill(Math.round(255 * (1 - i / 11))));
    TF.CYCLE_COLORS = ["physical", "ice", "negative", "mono", "flash", "two"];
    /** Brightness as a blend of two colours reads it: a little under 1 for white, so a still one never wraps. */
    TF.TWO_LUMA = [0.22, 0.707, 0.071];
    TF.MAX_WEIGHT = 4;
    TF.MAX_SPEED = 30;
    TF.FRAME_RATE = 60;
    /** Where a new blend of two colours starts: the Fire Cycle preset's. */
    TF.TWO_COLORS = { dark: [255, 183, 0], light: [72, 11, 0], speed: 2, weight: 1.5 };
    TF.RING_SIZE = 12;
    /**
     * The ring step the darkest colours begin on. Artwork has no palette order,
     * so a colour's brightness places it; on the imps that puts 98% of the
     * pixels within a step of where the game has them.
     */
    TF.RING_START = 2;
    /** The turn a ring that stands still shows: dark goes white, light goes dark. */
    TF.RING_STILL = 10;
    /** Where a new ramp starts: one moment of the physical ring, held still. */
    TF.RETRO_RAMP = [
        [0, 252, 241, 206], [0.1, 255, 252, 237], [0.33, 245, 232, 172],
        [0.54, 181, 153, 82], [0.75, 133, 89, 30], [0.88, 99, 45, 8]
    ];

    const number = (value, fallback) => Number.isFinite(Number(value)) && value !== null && value !== "" ? Number(value) : fallback;
    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
    const oneOf = (value, list) => list.includes(value) ? value : list[0];

    TF.normalizeRamp = function(ramp) {
        const stops = (Array.isArray(ramp) ? ramp : [])
            .filter(stop => Array.isArray(stop) && stop.length >= 4 && stop.every(value => Number.isFinite(Number(value))))
            .slice(0, TF.MAX_STOPS)
            .map(stop => [clamp(Number(stop[0]), 0, 1), ...stop.slice(1, 4).map(value => clamp(Math.round(Number(value)), 0, 255))])
            .sort((a, b) => a[0] - b[0]);
        return stops.length >= 2 ? stops : TF.RETRO_RAMP.map(stop => stop.slice());
    };

    TF.normalizeCycle = function(cycle) {
        const colors = oneOf(cycle?.colors, TF.CYCLE_COLORS);
        if (colors === "two") {
            const color = (value, fallback) => fallback.map((part, i) => clamp(Math.round(number(value?.[i], part)), 0, 255));
            return {
                colors, dark: color(cycle.dark, TF.TWO_COLORS.dark), light: color(cycle.light, TF.TWO_COLORS.light),
                speed: clamp(number(cycle.speed, 2), -TF.MAX_SPEED, TF.MAX_SPEED), weight: clamp(number(cycle.weight, 1), 0, TF.MAX_WEIGHT)
            };
        }
        const step = number(cycle?.step, 3);
        return { colors, step: step > 0 ? Math.max(1, step) : 0 };
    };

    /** The twelve colours of a cycle, or null for a blend of two; `color` is the flash colour. */
    TF.ring = function(colors, color) {
        if (colors === "two") return null;
        if (TF.RINGS[colors]) return TF.RINGS[colors];
        const towards = part => [0, 1, 2].map(i => 255 + (clamp(number(color?.[i], 0), 0, 255) - 255) * part);
        return Array.from({ length: TF.RING_SIZE }, (_, i) => towards(i < 11 ? i / 10 : 0.25));
    };

    /** Every field filled in, whatever was stored. */
    TF.normalize = function(raw) {
        const source = raw && typeof raw === "object" ? raw : {};
        const pulse = source.pulse && typeof source.pulse === "object" ? source.pulse : null;
        return {
            mode: oneOf(source.mode, TF.MODES),
            envelope: oneOf(source.envelope, TF.ENVELOPES),
            fadeIn: Math.max(0, number(source.fadeIn, 0)),
            pulse: pulse ? {
                period: Math.max(2, number(pulse.period, 6)),
                minimum: clamp(number(pulse.minimum, 0.3), 0, 1),
                waveform: oneOf(pulse.waveform, TF.WAVEFORMS),
                count: Math.max(0, Math.round(number(pulse.count, 0)))
            } : null,
            ramp: source.mode === "ramp" ? TF.normalizeRamp(source.ramp) : null,
            cycle: source.mode === "cycle" ? TF.normalizeCycle(source.cycle) : null,
            retrigger: oneOf(source.retrigger, TF.RETRIGGERS)
        };
    };

    /** What to store for these settings, or null when they are the stock flash. */
    TF.pack = function(raw) {
        const settings = TF.normalize(raw);
        const out = { version: TF.VERSION, mode: settings.mode };
        if (settings.envelope !== "linear") out.envelope = settings.envelope;
        if (settings.fadeIn > 0) out.fadeIn = settings.fadeIn;
        if (settings.pulse) {
            out.pulse = { period: settings.pulse.period, minimum: settings.pulse.minimum, waveform: settings.pulse.waveform };
            if (settings.pulse.count > 0) out.pulse.count = settings.pulse.count;
        }
        if (settings.ramp) out.ramp = settings.ramp;
        if (settings.cycle) out.cycle = settings.cycle;
        if (settings.retrigger !== "restart") out.retrigger = settings.retrigger;
        return out.mode === "normal" && Object.keys(out).length === 2 ? null : out;
    };

    /**
     * The flash's strength (0..1) `age` frames after it began, out of
     * `duration`. Linear is the stock flash's own fade: (duration - age) /
     * duration after its age'th update, nothing at the last.
     */
    TF.strengthAt = function(settings, age, duration) {
        if (!(duration > 0) || age >= duration || age < 0) return 0;
        const t = age / duration;
        let strength = 1 - t;
        if (settings.envelope === "constant") strength = 1;
        else if (settings.envelope === "smooth") strength = 1 - t * t * (3 - 2 * t);
        else if (settings.envelope === "steps") strength = Math.ceil((1 - t) * TF.STEPS) / TF.STEPS;
        if (settings.fadeIn > 0) strength *= Math.min(1, age / settings.fadeIn);
        const pulse = settings.pulse;
        if (pulse && (pulse.count === 0 || age < pulse.count * pulse.period)) {
            const phase = (age / pulse.period) % 1;
            const wave = pulse.waveform === "square" ? (phase < 0.5 ? 1 : 0)
                : pulse.waveform === "triangle" ? Math.abs(1 - 2 * phase)
                : 0.5 + 0.5 * Math.cos(2 * Math.PI * phase);
            strength *= pulse.minimum + (1 - pulse.minimum) * wave;
        }
        return clamp(strength, 0, 1);
    };

    /** Whether the flash looks each colour up by its brightness. */
    TF.looksUp = function(flash) {
        return flash.mode === "ramp" || flash.mode === "cycle";
    };

    /**
     * The colour change as a 5x4 colour matrix (colours 0..1, rows r, g, b, a,
     * the fifth number an offset), or null for a ramp or a cycle, which no
     * matrix can be. flash: { mode, color: [r, g, b], strength, ramp, ring, two, turn, keepHue }.
     */
    TF.matrix = function(flash) {
        if (TF.looksUp(flash)) return null;
        const s = clamp(flash.strength, 0, 1), m = new Array(20).fill(0);
        for (let row = 0; row < 3; row++) {
            const f = clamp(number(flash.color[row], 0), 0, 255) / 255;
            let scale = 0, offset = f;
            if (flash.mode === "additive") scale = 1;
            else if (flash.mode === "screen") scale = 1 - f;
            else if (flash.mode === "invert") { scale = -1; offset = 1; }
            else if (flash.mode === "tintedInvert") scale = -f;
            else if (flash.mode === "contrast") { scale = f * TF.CONTRAST; offset = f * (0.5 - 0.5 * TF.CONTRAST); }
            m[row * 5 + row] = 1 - s + s * scale;
            m[row * 5 + 4] = s * offset;
        }
        m[18] = 1;
        return m;
    };

    /** The ramp's colour (0..255) for a brightness 0..1. */
    TF.rampColor = function(ramp, brightness) {
        const out = [ramp[0][1], ramp[0][2], ramp[0][3]];
        for (let i = 1; i < ramp.length; i++) {
            const from = ramp[i - 1], to = ramp[i];
            const t = clamp((brightness - from[0]) / Math.max(to[0] - from[0], 1e-5), 0, 1);
            for (let c = 0; c < 3; c++) out[c] += (to[c + 1] - out[c]) * t;
        }
        return out;
    };

    /** The ring's colour (0..255) for a brightness 0..1, `turn` steps on. */
    TF.ringColor = function(ring, turn, brightness) {
        // The hundredth keeps a brightness right on an edge on the same side here and in the shader.
        const band = clamp(Math.floor(brightness * TF.RING_SIZE + 0.01), 0, TF.RING_SIZE - 1);
        return ring[(band + TF.RING_START + turn) % TF.RING_SIZE];
    };

    /** A colour (0..255) under a blend of two, slid `turn` (0..1) of the way round. */
    TF.twoColor = function(color, two, turn, strength) {
        const light = (color[0] * TF.TWO_LUMA[0] + color[1] * TF.TWO_LUMA[1] + color[2] * TF.TWO_LUMA[2]) / 255 + turn;
        const t = light - Math.floor(light), amount = clamp(strength, 0, 1) * two.weight;
        return [0, 1, 2].map(i => color[i] + (two.dark[i] + (two.light[i] - two.dark[i]) * t - color[i]) * amount);
    };

    /** Whether a cycle's ring is only the light of the target's own negative. */
    TF.keepsHue = function(colors) {
        return colors === "negative";
    };

    /** One colour (0..255, not multiplied by its alpha) under the flash. */
    TF.applyToColor = function(color, flash) {
        const [r, g, b] = color;
        let out;
        if (flash.two) out = TF.twoColor(color, flash.two, flash.turn, flash.strength);
        else if (TF.looksUp(flash)) {
            const s = clamp(flash.strength, 0, 1), brightness = (r * TF.LUMA[0] + g * TF.LUMA[1] + b * TF.LUMA[2]) / 255;
            let to = flash.mode === "ramp" ? TF.rampColor(flash.ramp, brightness) : TF.ringColor(flash.ring, flash.turn, brightness);
            if (flash.keepHue) {
                // The negative of the colour, as light as the ring says.
                const lift = to[0] - 255 * (1 - brightness);
                to = [r, g, b].map(value => clamp(255 - value + lift, 0, 255));
            }
            out = [r + (to[0] - r) * s, g + (to[1] - g) * s, b + (to[2] - b) * s];
        } else {
            const m = TF.matrix(flash);
            out = [r * m[0] + m[4] * 255, g * m[6] + m[9] * 255, b * m[12] + m[14] * 255];
        }
        return out.map(value => clamp(Math.round(value), 0, 255));
    };

    /** The flash over canvas pixels (ImageData.data); alpha is left alone. */
    TF.applyToPixels = function(data, flash) {
        const m = TF.matrix(flash);
        for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] === 0) continue;
            if (m) {
                // A canvas's pixels round and clamp themselves.
                data[i] = data[i] * m[0] + m[4] * 255;
                data[i + 1] = data[i + 1] * m[6] + m[9] * 255;
                data[i + 2] = data[i + 2] * m[12] + m[14] * 255;
            } else {
                const out = TF.applyToColor([data[i], data[i + 1], data[i + 2]], flash);
                data[i] = out[0]; data[i + 1] = out[1]; data[i + 2] = out[2];
            }
        }
        return data;
    };

    /**
     * A running flash. `duration` counts down to 0 as the stock flash's does,
     * so what waits for a flash to end reads either the same way. `scale` is
     * the game frames in one of the timing's own frames.
     */
    TF.start = function(color, duration, advanced, scale = 1) {
        const settings = TF.normalize(advanced);
        settings.fadeIn *= scale;
        if (settings.pulse) settings.pulse.period *= scale;
        if (settings.cycle?.step) settings.cycle.step *= scale;
        const total = Math.max(0, number(duration, 0)) * scale;
        const rgb = [0, 1, 2].map(i => clamp(number(color?.[i], 0), 0, 255));
        return {
            settings, age: 0, total, duration: total, color: rgb,
            alpha: clamp(number(color?.[3], 0), 0, 255) / 255,
            ring: settings.cycle ? TF.ring(settings.cycle.colors, rgb) : null
        };
    };

    /** The running flash as it is now: what a sprite or the preview is shown. */
    TF.current = function(player) {
        const flash = {
            mode: player.settings.mode, color: player.color, ramp: player.settings.ramp,
            strength: player.alpha * TF.strengthAt(player.settings, player.age, player.total)
        };
        if (player.lasting) flash.lasting = true;
        const cycle = player.settings.cycle, seen = Math.max(0, player.age - 1);
        if (cycle && !player.ring) {
            // Game frames, whatever the timing's own are: the speed is in seconds.
            const turn = seen / TF.FRAME_RATE * cycle.speed;
            flash.two = cycle;
            flash.turn = turn - Math.floor(turn);
        } else if (cycle) {
            // A flash is first seen at age 1, so every step lasts as long as the others.
            flash.ring = player.ring;
            flash.keepHue = TF.keepsHue(cycle.colors);
            const step = cycle.step;
            flash.turn = step > 0 ? Math.floor(seen / step) % TF.RING_SIZE : TF.RING_STILL;
        }
        return flash;
    };

    /** One frame on, and the flash as it then is. */
    TF.step = function(player) {
        if (player.duration > 0) {
            player.age++;
            player.duration = Math.max(0, player.total - player.age);
        }
        return TF.current(player);
    };

    /** Whether two flashes show the same colours, so that one can carry the other on. */
    TF.sameColors = function(a, b) {
        const key = settings => [settings.mode, settings.cycle?.colors, settings.cycle?.dark, settings.cycle?.light].join("/");
        return key(a) === key(b);
    };

    /**
     * The flash to run when `next` begins while `running` is (or is not) on
     * the target, by next's retrigger rule: one of the two, changed in place.
     */
    TF.retrigger = function(running, next) {
        if (!running || !(running.duration > 0)) return next;
        if (next.settings.retrigger === "extend" && TF.sameColors(running.settings, next.settings)) {
            running.total += next.total;
            running.duration += next.duration;
            return running;
        }
        if (next.settings.retrigger === "maximum" && TF.current(running).strength > next.alpha) return running;
        return next;
    };

    /** A stored record, { color, duration, advancedFlash }, as setHitFlash's options; null without one. */
    TF.options = function(record) {
        if (!record || typeof record !== "object" || !Array.isArray(record.color)) return null;
        const { color, duration, advancedFlash } = record;
        return { ...TF.normalize(advancedFlash), color: color.slice(0, 3), intensity: clamp(number(color[3], 255), 0, 255) / 255, duration: Math.max(0, number(duration, 0)) };
    };

    /** The stock blend colour nearest a flash, for what can only blend. A lasting one leaves half of what is under it to be seen. */
    TF.blendColor = function(flash) {
        return [flash.color[0], flash.color[1], flash.color[2], 255 * clamp(flash.strength, 0, 1) * (flash.lasting ? 0.5 : 1)];
    };

    const pulse = (period, minimum, waveform = "sine") => ({ period, minimum, waveform });
    const two = (dark, light, speed, weight, more) => ({ mode: "cycle", cycle: { colors: "two", dark, light, speed, weight }, envelope: "constant", ...more });
    /** Starting points for the editor; everything in them can be changed after. Durations are in game frames. */
    TF.PRESETS = [
        // The colours and the way they turn are Chrono Trigger's; how long a step and the flash last is not measured.
        { id: "retroPhysical", label: "Retro Physical", color: [255, 244, 214, 255], duration: 36, advanced: { mode: "cycle", cycle: { colors: "physical", step: 3 }, envelope: "constant" } },
        { id: "retroIce", label: "Retro Ice", color: [200, 210, 255, 255], duration: 36, advanced: { mode: "cycle", cycle: { colors: "ice", step: 3 }, envelope: "constant" } },
        { id: "graded", label: "Graded Flash", color: [255, 244, 214, 255], duration: 20, advanced: { mode: "cycle", cycle: { colors: "physical", step: 0 }, envelope: "smooth" } },
        { id: "negative", label: "Negative", color: [255, 255, 255, 255], duration: 12, advanced: { mode: "invert", envelope: "constant" } },
        { id: "negativeCycle", label: "Negative Cycle", color: [255, 255, 255, 255], duration: 36, advanced: { mode: "cycle", cycle: { colors: "negative", step: 3 }, envelope: "constant" } },
        // The colours, speeds, weights and lengths Final Fantasy VI's Pixel Remaster has for these.
        { id: "fireCycle", label: "Fire Cycle", color: [255, 183, 0, 255], duration: 60, advanced: two([255, 183, 0], [72, 11, 0], 2, 1.5) },
        { id: "blizzardCycle", label: "Blizzard Cycle", color: [162, 227, 250, 255], duration: 30, advanced: two([162, 227, 250], [0, 31, 99], 2, 1.5) },
        { id: "thunderCycle", label: "Thunder Cycle", color: [226, 177, 52, 255], duration: 60, advanced: two([226, 177, 52], [60, 44, 0], 2, 2) },
        { id: "poisonCycle", label: "Poison Cycle", color: [30, 190, 28, 255], duration: 80, advanced: two([0, 0, 0], [30, 190, 28], -2, 1) },
        // There a frozen target stays this way; here as long as the flash is made to last.
        { id: "frozen", label: "Frozen", color: [40, 40, 200, 255], duration: 60, advanced: two([40, 40, 200], [226, 221, 208], 0, 1) },
        { id: "aboutToAct", label: "About to Act", color: [255, 255, 255, 255], duration: 24, advanced: two([255, 255, 255], [0, 0, 0], 0, 1, { pulse: pulse(12, 0, "square") }) },
        { id: "fire", label: "Fire Impact", color: [255, 140, 40, 220], duration: 24, advanced: { mode: "additive" } },
        { id: "frost", label: "Frost Impact", color: [170, 235, 255, 230], duration: 28, advanced: { mode: "screen", envelope: "smooth" } },
        { id: "lightning", label: "Lightning Impact", color: [255, 255, 190, 255], duration: 20, advanced: { mode: "additive", pulse: pulse(4, 0.1, "square") } },
        { id: "holy", label: "Holy Impact", color: [255, 236, 170, 240], duration: 32, advanced: { mode: "screen", envelope: "smooth", fadeIn: 4 } },
        { id: "dark", label: "Dark Impact", color: [190, 110, 255, 240], duration: 24, advanced: { mode: "tintedInvert" } },
        { id: "temporal", label: "Temporal Negative", color: [255, 255, 255, 255], duration: 32, advanced: { mode: "invert", envelope: "steps" } },
        { id: "shadow", label: "Shadow Impact", color: [120, 110, 150, 235], duration: 24, advanced: { mode: "contrast" } }
    ];

    root.ReactorTargetFlash = TF;
    if (typeof module !== "undefined" && module.exports) module.exports = TF;

    //=========================================================================
    // In the running game. An owner is whoever flashes a sprite: the animation
    // playing on it, or a name a script gives. Each has a flash of its own, the
    // newest is the one drawn, and ending one leaves the others as they are.

    /** Show `flash` on a target for `owner`; a target that can only blend gets the stock colour. */
    TF.show = function(target, flash, owner) {
        if (!target || target.destroyed) return;
        if (target.setHitFlash) target.setHitFlash(flash, owner);
        else if (target.setBlendColor) target.setBlendColor(TF.blendColor(flash));
    };
    TF.clear = function(target, owner) {
        if (!target || target.destroyed) return;
        if (target.clearHitFlash) target.clearHitFlash(owner);
        else if (target.setBlendColor) target.setBlendColor([0, 0, 0, 0]);
    };

    // Stock colours share one blend channel. Only undo the last writer, and
    // leave a subsequent change by a battler effect or plugin alone. What the
    // target reports right after the write is what is compared: a target that
    // passes its colour on (the anchor of a battle on the map, a plugin's
    // battler) need not report the colour it was given.
    const stock = new WeakMap(), hides = new WeakMap();
    TF.stockFrame = function(animation) {
        for (const target of animation._targets) {
            if (!target || target.destroyed) continue;
            const other = stock.get(target);
            if (!(animation._flashDuration > 0)) {
                if (other && other.owner !== animation) continue;
                stock.delete(target);
                target.setBlendColor(animation._flashColor);
                continue;
            }
            target.setBlendColor(animation._flashColor);
            stock.set(target, { owner: animation, shown: target.getBlendColor?.() });
        }
    };
    TF.clearStock = function(animation) {
        for (const target of animation._targets || []) {
            const last = stock.get(target);
            if (last?.owner !== animation) continue;
            stock.delete(target);
            if (target.destroyed) continue;
            const color = target.getBlendColor?.();
            if (!color || !last.shown || color.every((v, i) => v === last.shown[i])) target.setBlendColor([0, 0, 0, 0]);
        }
    };
    /** Whether the colour a target shows is a stock flash's, which goes with its animation. */
    TF.showsStock = function(target) {
        const last = stock.get(target), color = last && target.getBlendColor?.();
        return !!color && !!last.shown && color.every((v, i) => v === last.shown[i]);
    };
    TF.hideTargets = function(animation) {
        for (const target of animation._targets) {
            if (!target?.hide || target.destroyed) continue;
            let state = hides.get(target);
            if (!state) hides.set(target, state = { hidden: !!target._hidden, owners: new Set() });
            // Hidden before, and shown by whoever hid it while this one runs: it is shown afterwards.
            else if (target._hidden === false) state.hidden = false;
            state.owners.add(animation);
            target.hide();
        }
    };
    TF.restoreTargets = function(animation) {
        for (const target of animation._targets || []) {
            const state = hides.get(target);
            if (!state || !state.owners.delete(animation) || state.owners.size) continue;
            hides.delete(target);
            if (!target.destroyed && !state.hidden) target.show?.();
        }
    };
    TF.finishTargets = function(animation) {
        if (animation._targetFlash) TF.endAnimation(animation);
        else if (animation._flashDuration > 0) TF.clearStock(animation);
        if (animation._reactorHideDuration > 0 || animation._hidingDuration > 0) TF.restoreTargets(animation);
    };

    /**
     * An animation sprite's flash timing with a mode begins. The animation's
     * _flashColor and _flashDuration keep following it, as for a stock flash.
     */
    TF.beginAnimation = function(animation, color, duration, advanced, scale = 1) {
        const next = TF.start(color, duration, advanced, scale);
        const targets = animation._targets || [];
        // A stock flash of this animation's, still fading, would be left on the target as it is.
        if (!animation._targetFlash && animation._flashDuration > 0) {
            TF.clearStock(animation);
        }
        let holder = animation;
        if (!(animation._targetFlash?.duration > 0) && next.settings.retrigger !== "restart") {
            // The flash still running may be another animation's, the last hit of a chain on the same targets.
            const other = targets[0]?.hitFlashOwner?.();
            if (other?._targetFlash && other._targets?.length === targets.length && targets.every(target => other._targets.includes(target))) holder = other;
        }
        const running = holder._targetFlash;
        if (running && TF.retrigger(running, next) === running) {
            // A sheet ends with its last cell, regardless of remaining flash
            // time. Move the running player to the longer sheet, or to an
            // Effekseer animation, which lasts as long as its flash does. It
            // keeps its phase, and a sheet its original wait length.
            if (holder !== animation && next.settings.retrigger === "extend" &&
                holder._animation?.frames && (!animation._animation?.frames || animation._duration > holder._duration)) {
                TF.endAnimation(holder);
                animation._targetFlash = running;
                // The old sheet may already have advanced this player on this tick.
                running.handoffFrame = running.lastFrame;
                animation._flashColor = [...running.color, running.alpha * 255];
                animation._flashDuration = running.duration;
                return;
            }
            holder._flashDuration = running.duration;
            if (holder !== animation) animation._flashDuration = 0;
            return;
        }
        TF.endAnimation(animation);
        animation._targetFlash = next;
        animation._flashColor = [...next.color, next.alpha * 255];
        animation._flashDuration = next.duration;
    };

    /** One frame of it. */
    TF.updateAnimation = function(animation) {
        const player = animation._targetFlash, frame = root.Graphics?.frameCount;
        const flash = frame !== undefined && player.handoffFrame === frame ? TF.current(player) : TF.step(player);
        player.handoffFrame = undefined;
        player.lastFrame = frame;
        animation._flashDuration = player.duration;
        animation._flashColor[3] = flash.strength * 255;
        if (player.duration > 0) for (const target of animation._targets) TF.show(target, flash, animation);
        else TF.endAnimation(animation);
    };

    /** It ended, was replaced, or went with its animation: only its own flash goes. */
    TF.endAnimation = function(animation) {
        if (!animation._targetFlash) return;
        animation._targetFlash = null;
        animation._flashDuration = 0;
        for (const target of animation._targets || []) TF.clear(target, animation);
    };

    /** What an enemy about to act flashes in place of the stock white, as setHitFlash's options, or null. */
    TF.enemyActFlash = function() {
        const options = TF.options(root.$dataSystem?.rrEnemyActFlash);
        return options && options.duration > 0 ? options : null;
    };

    /** The flash of the state a battler has that comes first, a States.json rrFlash, or null. */
    let flashing = null, flashingOf = null;
    TF.stateFlash = function(battler) {
        const states = root.$dataStates;
        if (!states || !battler?.states) return null;
        // Most games have no such state: then no battler's states are gone through.
        if (flashingOf !== states) {
            flashingOf = states;
            flashing = states.some(state => TF.options(state?.rrFlash));
        }
        if (!flashing) return null;
        let first = null;
        for (const state of battler.states()) if (TF.options(state?.rrFlash) && !(first && first.priority >= state.priority)) first = state;
        return first ? first.rrFlash : null;
    };

    /** Keep a battler's sprite in the flash of its state. */
    TF.updateState = function(sprite) {
        const flash = TF.stateFlash(sprite._battler);
        if (sprite._stateFlash === flash && (!flash || sprite._hitFlashes?.some(item => item.owner === "state"))) return;
        sprite._stateFlash = flash;
        sprite.clearHitFlash?.("state");
        if (flash) sprite.setHitFlash?.({ ...TF.options(flash), duration: 0, lasting: true }, "state");
    };

    const PIXI = root.PIXI, Sprite = root.Sprite;
    if (!PIXI || typeof Sprite !== "function" || !Sprite.prototype._updateColorFilter) return;

    /**
     * Flash the sprite. Options: { mode, color: [r, g, b], intensity: 0..1,
     * duration, envelope, fadeIn, pulse, ramp, cycle }, as a flash timing's
     * advancedFlash. With a duration (game frames) the sprite plays it and
     * ends it; without one it holds until clearHitFlash, still pulsing or
     * turning. With `lasting` it stays under every other flash. The blend
     * colour (setBlendColor) is separate and is not touched. `owner` keeps
     * one caller's flash from replacing or clearing another's.
     */
    Sprite.prototype.setHitFlash = function(options, owner = "script") {
        const flashes = this._hitFlashes || (this._hitFlashes = []);
        let entry = flashes.find(item => item.owner === owner);
        if (!entry) {
            entry = { owner, flash: null, player: null };
            if (options.lasting) flashes.unshift(entry); else flashes.push(entry);
        }
        if (options.strength !== undefined) {
            // Worked out already: an animation's, frame by frame.
            entry.flash = options;
            entry.player = null;
        } else {
            const color = options.color || [255, 255, 255];
            const held = !(Number(options.duration) > 0);
            const player = TF.start([color[0], color[1], color[2], clamp(number(options.intensity, 1), 0, 1) * 255], held ? 1 : options.duration, options);
            const { cycle, pulse, fadeIn } = player.settings, still = held && !cycle && !pulse && !fadeIn && !options.lasting;
            if (held && !still) {
                // Held, and still turning or pulsing.
                player.total = player.duration = Infinity;
                player.settings.envelope = "constant";
            }
            if (options.lasting) player.lasting = true;
            entry.player = still ? null : player;
            entry.flash = still ? { mode: player.settings.mode, color: player.color, ramp: player.settings.ramp, strength: player.alpha } : TF.current(player);
        }
        this._refreshHitFlash();
    };

    /** The flash the sprite shows now, { mode, color, strength } and its ramp, or ring or two colours and turn; or null. */
    Sprite.prototype.getHitFlash = function() {
        const flashes = this._hitFlashes;
        return flashes ? flashes[flashes.length - 1].flash : null;
    };
    Sprite.prototype.hitFlashOwner = function() {
        const flashes = this._hitFlashes;
        return flashes ? flashes[flashes.length - 1].owner : null;
    };

    /** End `owner`'s flash; every flash with owner null. */
    Sprite.prototype.clearHitFlash = function(owner = "script") {
        if (!this._hitFlashes) return;
        const left = owner === null ? [] : this._hitFlashes.filter(item => item.owner !== owner);
        if (left.length === this._hitFlashes.length) return;
        this._hitFlashes = left.length ? left : null;
        this._refreshHitFlash();
    };

    /** The flash as the stock blend colour, for what draws the sprite's look another way (a battle room's figure); null without one. */
    Sprite.prototype.hitFlashBlendColor = function() {
        const flash = this.getHitFlash(), first = this._hitFlashes?.[0].flash;
        if (!flash) return null;
        // One colour is all there is: the stronger of the moment's and a state's.
        const color = TF.blendColor(flash), lasting = first?.lasting ? TF.blendColor(first) : color;
        return color[3] >= lasting[3] ? color : lasting;
    };

    Sprite.prototype._updateHitFlash = function() {
        let played = false;
        for (const entry of this._hitFlashes.slice()) {
            if (!entry.player) continue;
            played = true;
            entry.flash = TF.step(entry.player);
            if (!(entry.player.duration > 0)) this.clearHitFlash(entry.owner);
        }
        if (played) this._refreshHitFlash();
    };

    /**
     * What carries a sprite's colours: the sprite, or the inner sprite a
     * plugin moved them to, as VisuStella's battlers do to keep their shadow
     * and icons out of a flash.
     */
    const colorHost = function(sprite) {
        const inner = sprite._distortionSprite;
        if (sprite._colorFilter || !inner) return sprite;
        if (!inner._colorFilter) sprite._updateColorFilter();
        return !sprite._colorFilter && inner._colorFilter ? inner : sprite;
    };

    /** A lookup's own pass, kept on the sprite under `name`; null for a flash that needs none. */
    const lookupPass = function(sprite, name, flash) {
        if (!flash || !TF.looksUp(flash)) return null;
        const filter = sprite[name] || (sprite[name] = TF.createLookupFilter());
        if (filter) TF.setLookupFilter(filter, flash);
        return filter;
    };
    // What a flash without a pass of its own adds to a colour pass: everything but a lookup, and
    // a lookup where there are no shaders, as the stock flash in its colour.
    const matrixOf = (flash, pass) => flash && !pass ? TF.matrix(flash) || TF.matrix({ ...flash, mode: "normal" }) : null;

    /**
     * The sprite's passes, in order: its own colours (hue, tone, blend colour
     * and a flash that joins them); a lasting flash; over that one the blend
     * colour and the flash of the moment, so that a hit shows on a frozen
     * target as on any other.
     */
    Sprite.prototype._refreshHitFlash = function() {
        const flashes = this._hitFlashes || [], host = colorHost(this), visible = flash => flash && flash.strength > 0 ? flash : null;
        const lasts = !!flashes[0]?.flash?.lasting;
        const under = visible(lasts ? flashes[0].flash : null), over = visible(flashes.length > (lasts ? 1 : 0) ? flashes[flashes.length - 1].flash : null);
        const underPass = lookupPass(this, "_stateFlashFilter", under), overPass = lookupPass(this, "_hitFlashFilter", over);
        const matrix = lasts ? matrixOf(under, underPass) : matrixOf(over, overPass);
        host._flashedOver = lasts ? this : null;
        if (matrix && !host._colorFilter) host._createColorFilter();
        const own = host._colorFilter;
        if (own) {
            own.setHitFlash(matrix);
            own.setBlendMoved?.(lasts ? this._moveBlend || (this._moveBlend = () => this._refreshHitFlash()) : null);
        }
        let between = null;
        if (lasts) {
            const blend = own?._blendColor, change = matrixOf(over, overPass);
            if (change || blend?.[3] > 0) {
                between = this._overStateFilter || (this._overStateFilter = new root.ColorFilter());
                between.setBlendColor(blend || [0, 0, 0, 0]);
                between.setHitFlash(change);
            }
        }
        const passes = [underPass, between, overPass].filter(Boolean), filters = host.filters || [];
        // Last in line, a pass is what puts the sprite on the screen: with the sprite's own blend.
        for (const pass of passes) if (pass.blendMode !== host.blendMode) pass.blendMode = host.blendMode;
        const ours = [this._stateFlashFilter, this._overStateFilter, this._hitFlashFilter];
        if (!passes.length && !filters.some(item => ours.includes(item))) return;
        // Right after the sprite's own colours, before a plugin's glow or outline.
        const list = filters.filter(item => !ours.includes(item));
        list.splice(list.indexOf(own) + 1, 0, ...passes);
        if (list.length !== filters.length || list.some((item, i) => item !== filters[i])) host.filters = list;
    };

    // A colour pass made while a state's flash lasts goes before it.
    const _Sprite_createColorFilter = Sprite.prototype._createColorFilter;
    Sprite.prototype._createColorFilter = function() {
        _Sprite_createColorFilter.apply(this, arguments);
        if (this._flashedOver) this._flashedOver._refreshHitFlash();
    };

    const _Sprite_update = Sprite.prototype.update;
    Sprite.prototype.update = function() {
        _Sprite_update.call(this);
        if (this._hitFlashes) this._updateHitFlash();
    };

    const LOOKUP_FRAGMENT = `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uStops[${TF.RING_SIZE}]; // a ramp's stops (colour, brightness), a ring from the darkest colour on, or two colours, the turn with the first
uniform float uCount;                 // the ramp's stops; 0 for a ring, -1 for two colours
uniform float uAmount;
uniform float uKeepHue;               // 1: the ring is the light of the colour's own negative
void main() {
    vec4 c = texture(uTexture, vTextureCoord);
    if (c.a <= 0.0) { finalColor = vec4(0.0); return; }
    vec3 rgb = c.rgb / c.a;
    float l = dot(rgb, vec3(${TF.LUMA.join(", ")}));
    vec3 to = uStops[0].rgb;
    if (uCount < 0.0) {
        to = mix(uStops[0].rgb, uStops[1].rgb, fract(dot(rgb, vec3(${TF.TWO_LUMA.join(", ")})) + uStops[0].a));
    } else if (uCount < 1.0) {
        // Found in a loop: Pixi's shaders may index a uniform array by nothing else.
        float band = floor(l * ${TF.RING_SIZE}.0 + 0.01);
        for (int i = 1; i < ${TF.RING_SIZE}; i++) if (float(i) <= band) to = uStops[i].rgb;
    } else for (int i = 1; i < ${TF.MAX_STOPS}; i++) {
        if (float(i) >= uCount) break;
        to = mix(to, uStops[i].rgb, clamp((l - uStops[i - 1].a) / max(uStops[i].a - uStops[i - 1].a, 0.00001), 0.0, 1.0));
    }
    if (uKeepHue > 0.5) to = clamp(vec3(to.r + l) - rgb, 0.0, 1.0);
    finalColor = vec4(clamp(mix(rgb, to, uAmount), 0.0, 1.0) * c.a, c.a);
}`;

    TF.createLookupFilter = function() {
        if (!PIXI.GlProgram || !PIXI.Filter || !PIXI.defaultFilterVert) return null;
        try {
            const glProgram = PIXI.GlProgram.from({ vertex: PIXI.defaultFilterVert, fragment: LOOKUP_FRAGMENT, name: "rr-flash-lookup" });
            return new PIXI.Filter({ glProgram, resources: { rrFlash: {
                uStops: { value: new Float32Array(TF.RING_SIZE * 4), type: "vec4<f32>", size: TF.RING_SIZE },
                uCount: { value: 0, type: "f32" },
                uAmount: { value: 0, type: "f32" },
                uKeepHue: { value: 0, type: "f32" }
            } } });
        } catch (e) { console.error("Target flash: color ramps and cycles are unavailable", e); return null; }
    };
    TF.setLookupFilter = function(filter, flash) {
        const group = filter.resources.rrFlash, uniforms = group.uniforms, ramp = flash.mode === "ramp" ? flash.ramp : null, two = flash.two;
        for (let i = 0; i < (ramp ? ramp.length : two ? 2 : TF.RING_SIZE); i++) {
            const color = ramp ? ramp[i].slice(1) : two ? (i ? two.light : two.dark) : flash.ring[(i + TF.RING_START + flash.turn) % TF.RING_SIZE];
            for (let c = 0; c < 3; c++) uniforms.uStops[i * 4 + c] = color[c] / 255;
            uniforms.uStops[i * 4 + 3] = ramp ? ramp[i][0] : two ? flash.turn : 0;
        }
        uniforms.uCount = ramp ? ramp.length : two ? -1 : 0;
        uniforms.uAmount = flash.strength * (two ? two.weight : 1);
        uniforms.uKeepHue = flash.keepHue ? 1 : 0;
        group.update?.();
    };
})(typeof globalThis !== "undefined" ? globalThis : this);
