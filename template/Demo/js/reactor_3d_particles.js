//=============================================================================
// reactor_3d_particles.js — RPG Reactor 3D particles placed on a map
//=============================================================================
/*
 * An extension of Reactor3D (reactor_3d.js): in the game from scriptUrls, in
 * the editor from Reactor3D.EXTENSIONS, and in Node by the core's own tail.
 *
 * The particles a 3D map carries itself (fireflies, smoke, fire, rain, falling
 * leaves, a picture of the author's own...), placed with the editor's Particles
 * tool and stored in the map's sidecar as `reactor3d.particles`:
 *
 *   { "id": "particles1", "type": "fireflies", "x": 12.5, "y": 8, "height": 0.4,
 *     "amount": 30, "size": 0.4, "area": 3, "rise": 1.5, "speed": 1,
 *     "color": "#d8ff6a", "opacity": 1, "on": true }
 *
 * `x` and `y` are tiles, read as a model's are (a whole number is a tile's
 * middle); `height` is tiles over the ground there; `area` is how far the
 * particles spread to each side and `rise` how high they reach (or fall from),
 * in tiles. A field left out has its type's value (TYPES over BASE, below).
 * `image` is a picture under img/particles drawn in place of the type's own
 * shape, cut into `columns` by `rows` frames.
 *
 * Where a particle is depends only on its emitter, its number and the time
 * (`sample`), so nothing is stepped, nothing is saved, and the editor shows
 * what the game shows. Each emitter is one mesh of camera-facing quads whose
 * corners are written each frame, under the stock basic material: WebGL and
 * WebGPU both draw it with no shader of its own.
 */
(function(root) {
    const node = typeof process !== "undefined" && process.versions && process.versions.node
        && !process.versions.nw && typeof require === "function";
    const R = node ? require("./reactor_3d.js") : root.Reactor3D;
    if (!R) return;

    const P = R.Particles = { file: "reactor_3d_particles.js" };

    /** What a type starts with where it says nothing itself; `max` is the most particles one emitter may have. */
    P.BASE = {
        max: 300, size: 0.5, stretch: 1, sizeStart: 1, sizeEnd: 1, vary: 0.4, shape: "circle", speed: 1, motion: "up", sway: 0, spin: 0, tilt: false,
        twinkle: 0, windX: 0, windY: 0, colorEnd: "", opacity: 1, glow: false, lit: true, height: 0, image: "", columns: 1, rows: 1, frameRate: 8, pixel: false
    };
    /** Each type's own starting values. */
    P.TYPES = {
        fireflies: { amount: 30, max: 200, size: 0.4, vary: 0.5, area: 3, rise: 1.5, life: 4.5, motion: "float", sway: 0.9, color: "#d8ff6a", glow: true, lit: false, height: 0.3 },
        smoke: { amount: 30, max: 100, size: 0.9, sizeStart: 0.35, sizeEnd: 1.4, area: 0.7, rise: 4, life: 6, sway: 50, tilt: true, color: "#9a9a9a", opacity: 0.45 },
        steam: { amount: 24, max: 100, size: 0.6, sizeStart: 0.3, sizeEnd: 1.6, area: 0.5, rise: 2.5, life: 3, sway: 50, tilt: true, color: "#ffffff", opacity: 0.3 },
        fire: { amount: 50, size: 0.9, sizeEnd: 0.25, area: 0.4, rise: 1.8, life: 1.1, sway: 0.1, tilt: true, color: "#ffb545", colorEnd: "#ff2a00", opacity: 0.55, glow: true, lit: false },
        embers: { amount: 40, size: 0.15, sizeEnd: 0.5, area: 0.8, rise: 4, life: 3.5, sway: 0.5, twinkle: 0.5, color: "#ffb060", colorEnd: "#ff3a10", glow: true, lit: false },
        sparkles: { amount: 30, size: 0.4, vary: 0.8, area: 1.2, rise: 2, life: 2, motion: "float", sway: 0.3, twinkle: 0.5, color: "#fff2b0", glow: true, lit: false, height: 0.2 },
        dust: { amount: 60, size: 0.1, vary: 0.8, area: 4, rise: 2.5, life: 9, motion: "float", sway: 0.9, color: "#fff1d0", opacity: 0.5, height: 0.2 },
        rain: { amount: 300, max: 1500, size: 0.05, stretch: 12, vary: 0.2, area: 8, shape: "square", rise: 9, life: 0.8, motion: "down", color: "#b9d4ee", opacity: 0.5 },
        snow: { amount: 200, max: 1000, size: 0.15, vary: 0.8, area: 8, shape: "square", rise: 7, life: 8, motion: "down", sway: 0.4, color: "#ffffff", opacity: 0.9 },
        leaves: { amount: 25, size: 0.35, area: 4, rise: 5, life: 7, motion: "down", sway: 0.8, spin: 0.25, tilt: true, color: "#d98a2b" },
        petals: { amount: 40, size: 0.2, area: 4, rise: 5, life: 8, motion: "down", sway: 0.8, spin: 0.2, tilt: true, color: "#ffb7d0" },
        bubbles: { amount: 20, size: 0.35, sizeStart: 0.4, vary: 0.8, area: 1, rise: 3, life: 5, sway: 0.3, color: "#cfeeff", opacity: 0.8 },
        picture: { amount: 15, size: 0.6, area: 2, rise: 2.5, life: 5, sway: 0.3, color: "#ffffff", lit: false }
    };
    for (const type of Object.keys(P.TYPES)) P.TYPES[type] = Object.assign({}, P.BASE, P.TYPES[type]);
    /** Where particles start across the emitter, and which way they go. */
    const SHAPES = P.SHAPES = ["circle", "square", "ring"], MOTIONS = P.MOTIONS = ["up", "down", "float"];
    /** Past this many tiles from the camera an emitter is not drawn. */
    P.CULL = 70;

    const TAU = Math.PI * 2;
    const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
    const number = (value, fallback, low, high) => {
        const n = value === null || value === "" ? NaN : Number(value);
        return Number.isFinite(n) ? clamp(n, low, high) : fallback;
    };
    const flag = (value, fallback) => (typeof value === "boolean" ? value : fallback);
    const one = (value, all, fallback) => (all.includes(value) ? value : fallback);
    const colour = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(String(value)) ? String(value).toLowerCase() : fallback);
    /** A picture's name under img/particles, never a path out of it; "" for none. */
    const picture = value => {
        const name = typeof value === "string" ? value.trim() : "";
        return name.length > 200 || /[\\:*?"<>|\0-\x1f]/.test(name) || name.split("/").some(part => !part || part === "." || part === "..") ? "" : name;
    };
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    /** 0 to 1, the same for the same two numbers every time. */
    const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7 + 74.7) * 43758.5453; return s - Math.floor(s); };

    /** One emitter with every field bounded; null for a type this version does not know. */
    P.normalize = function(entry, fallbackId) {
        if (!entry || typeof entry !== "object") return null;
        const own = Object.prototype.hasOwnProperty.call(P.TYPES, entry.type) ? P.TYPES[entry.type] : null;
        if (!own) return null;
        const area = number(entry.area, own.area, 0, 50);
        return {
            id: entry.id ? String(entry.id) : String(fallbackId || "particles"),
            type: entry.type,
            x: number(entry.x, 0, -10000, 10000),
            y: number(entry.y, 0, -10000, 10000),
            height: number(entry.height, own.height, -64, 512),
            image: picture(entry.image),
            columns: Math.round(number(entry.columns, own.columns, 1, 16)),
            rows: Math.round(number(entry.rows, own.rows, 1, 16)),
            frameRate: number(entry.frameRate, own.frameRate, 0, 60),
            pixel: flag(entry.pixel, own.pixel),
            amount: Math.round(number(entry.amount, own.amount, 1, own.max)),
            size: number(entry.size, own.size, 0.02, 10),
            stretch: number(entry.stretch, own.stretch, 0.1, 30),
            sizeStart: number(entry.sizeStart, own.sizeStart, 0, 5),
            sizeEnd: number(entry.sizeEnd, own.sizeEnd, 0, 5),
            vary: number(entry.vary, own.vary, 0, 1),
            area,
            shape: one(entry.shape, SHAPES, own.shape),
            rise: number(entry.rise, own.rise, 0, 50),
            speed: number(entry.speed, own.speed, 0, 5),
            life: number(entry.life, own.life, 0.2, 60),
            motion: one(entry.motion, MOTIONS, own.motion),
            // A narrow emitter starts with less of it: a third of its spread at most.
            sway: number(entry.sway, Math.round(Math.min(own.sway, area * 0.35) * 1000) / 1000, 0, 5),
            spin: number(entry.spin, own.spin, 0, 5),
            tilt: flag(entry.tilt, own.tilt),
            twinkle: number(entry.twinkle, own.twinkle, 0, 1),
            windX: number(entry.windX, own.windX, -30, 30),
            windY: number(entry.windY, own.windY, -30, 30),
            color: colour(entry.color, own.color),
            colorEnd: entry.colorEnd === "" ? "" : colour(entry.colorEnd, own.colorEnd),
            opacity: number(entry.opacity, own.opacity, 0, 1),
            glow: flag(entry.glow, own.glow),
            lit: flag(entry.lit, own.lit),
            on: entry.on !== false
        };
    };

    /** The map's emitters as authored, bounded; read again only for an entry that was replaced. */
    const known = new WeakMap();
    P.read = function(mapData) {
        const raw = mapData && mapData.reactor3d && mapData.reactor3d.particles;
        const list = [];
        if (!Array.isArray(raw)) return list;
        for (let i = 0; i < raw.length; i++) {
            const entry = raw[i];
            if (!entry || typeof entry !== "object") continue;
            let read = known.get(entry);
            if (read === undefined) known.set(entry, read = P.normalize(entry, "particles" + (i + 1)));
            if (read) list.push(read);
        }
        return list;
    };

    /**
     * How a type moves, which its settings do not say. Shares of a life: `fadeIn` ends, `fadeOut` begins and ends.
     * `from` and `to`: how much of the spread it has at its start and its end. `ease`: how fast it leaves the source
     * and slows (0 steady). `together`: the whole stream sways as one, as smoke does. `flutter`: it turns over as it falls.
     */
    const WAY = { fadeIn: 0.1, fadeOut: [0.7, 1], from: 1, to: 1, ease: 0, together: false, flutter: false };
    const WAYS = {
        fireflies: { fadeIn: 0.14, fadeOut: [0.26, 0.62] },
        smoke: { fadeOut: [0.4, 1], from: 0.12, ease: 0.6, together: true },
        steam: { fadeOut: [0.3, 1], from: 0.12, ease: 0.6, together: true },
        fire: { fadeIn: 0.15, fadeOut: [0.35, 1], to: 0.35 },
        embers: { fadeOut: [0.5, 1], from: 0.4, to: 1.2, ease: 0.3 },
        sparkles: { fadeIn: 0.25, fadeOut: [0.45, 1] },
        dust: { fadeIn: 0.3 },
        rain: { fadeIn: 0.05, fadeOut: [0.95, 1] },
        snow: { fadeOut: [0.9, 1] },
        leaves: { fadeOut: [0.92, 1], flutter: true },
        petals: { fadeOut: [0.92, 1], flutter: true },
        bubbles: { fadeOut: [0.92, 1], from: 0.5 }
    };
    for (const type of Object.keys(P.TYPES)) WAYS[type] = Object.assign({}, WAY, WAYS[type]);

    /** A particle's place across its emitter, from two chances: `out.x` and `out.z`, 1 at the edge. */
    const scatter = (shape, a, b, out) => {
        if (shape === "square") { out.x = a * 2 - 1; out.z = b * 2 - 1; return; }
        const reach = shape === "ring" ? 0.9 + b * 0.1 : Math.sqrt(b);
        out.x = Math.cos(a * TAU) * reach;
        out.z = Math.sin(a * TAU) * reach;
    };

    /**
     * Particle `i` of an emitter at `seconds`: `out` gets x, y, z (tiles from
     * the emitter, y up), size (tiles across), alpha (0 to 1), turn (radians),
     * flat (its width's share, as it turns over), age (0 to 1 of its life) and
     * frame (which of a sheet's).
     */
    P.sample = function(emitter, i, seconds, out) {
        const t = seconds * emitter.speed, way = WAYS[emitter.type], frames = emitter.columns * emitter.rows;
        let age, seed, big;
        if (emitter.motion === "float") {
            const a = hash(i, 1), b = hash(i, 2), c = hash(i, 3), d = hash(i, 4), e = hash(i, 5), stray = emitter.sway;
            // A place of its own, and a slow wander about it that never quite repeats.
            scatter(emitter.shape, a, b, out);
            out.x = out.x * emitter.area * 0.8 + stray * (Math.sin(t * (0.35 + c * 0.3) + d * TAU) * 0.65 + Math.sin(t * (0.9 + a * 0.4) + e * TAU) * 0.35);
            out.z = out.z * emitter.area * 0.8 + stray * (Math.cos(t * (0.3 + d * 0.3) + c * TAU) * 0.65 + Math.sin(t * (0.8 + b * 0.5) + a * TAU) * 0.35);
            const bob = Math.sin(t * (0.5 + e * 0.4) + b * TAU) * 0.5 + 0.5;
            out.y = emitter.rise * (c * 0.7 + bob * 0.3);
            // It comes and goes where it is, each to its own beat.
            const beat = t * (0.72 + d * 0.63) / emitter.life + e;
            seed = i; big = a;
            age = beat - Math.floor(beat);
            out.turn = emitter.tilt ? a * TAU : 0;
        } else {
            // A steady stream, each particle starting as the one before it has moved on.
            const life = t / emitter.life + (i + hash(i, 6) * 0.6) / emitter.amount, turn = Math.floor(life);
            age = life - turn; seed = i + turn * 13;
            const a = hash(seed, 7), b = hash(seed, 8), c = big = hash(seed, 9);
            scatter(emitter.shape, a, b, out);
            const spread = emitter.area * (way.from + (way.to - way.from) * age);
            if (way.together) {
                out.x = out.x * spread + Math.sin(t * 0.5 + age * 2.5) * emitter.sway * age;
                out.z = out.z * spread + Math.cos(t * 0.37 + age * 2) * emitter.sway * age;
            } else {
                const phase = age * emitter.life * 1.4 + c * TAU;
                out.x = out.x * spread + Math.sin(phase) * emitter.sway;
                out.z = out.z * spread + Math.cos(phase * 0.8 + a * TAU) * emitter.sway;
            }
            out.y = emitter.rise * (emitter.motion === "down" ? 1 - age : 1 - (1 - age) * (1 - age) * way.ease - (1 - age) * (1 - way.ease));
            out.turn = emitter.tilt ? a * TAU + (c - 0.5) * age * 2 : 0;
        }
        out.x += emitter.windX * age;
        out.z += emitter.windY * age;
        // Half of them turn one way, half the other.
        if (emitter.spin) out.turn += emitter.spin * TAU * t * (hash(i, 11) < 0.5 ? -1 : 1);
        out.age = age;
        out.alpha = emitter.opacity * smooth(0, way.fadeIn, age) * (1 - smooth(way.fadeOut[0], way.fadeOut[1], age));
        if (emitter.twinkle) out.alpha *= 1 - emitter.twinkle * (0.5 + 0.5 * Math.sin(t * (7 + hash(i, 12) * 6) + i * 2.4));
        out.size = emitter.size * (emitter.sizeStart + (emitter.sizeEnd - emitter.sizeStart) * age) * (1 + (big - 0.5) * emitter.vary);
        out.flat = way.flutter && !emitter.image ? 0.25 + 0.75 * Math.abs(Math.cos(t * (1.2 + big) + i)) : 1;
        // Played through at the sheet's own rate, or one of them kept for good.
        out.frame = frames > 1 ? Math.floor(hash(emitter.frameRate ? i : seed, 10) * frames + seconds * emitter.frameRate) % frames : 0;
        return out;
    };

    /** The bare ground under an emitter: its cell's elevation and the terrain's rise, pieces left out. */
    P.groundAt = function(mapData, x, y) {
        const wx = x + 0.5, wz = y + 0.5;
        return R.elevationAt(mapData, Math.floor(wx), Math.floor(wz)) + (R.terrainHeightAt ? R.terrainHeightAt(mapData, wx, wz) : 0);
    };

    /**
     * How lit a particle is at a world point, 0 to 1 for each of red, green and
     * blue: the map's ambient, its sun and the point lights in reach, so it does not shine
     * at night. White on a map with no lighting.
     */
    P.lightAt = function(x, y, z, out) {
        const ambient = R.ambient ? R.ambient() : null;
        out[0] = out[1] = out[2] = 1;
        if (!ambient) return out;
        const tint = (colour, strength, add) => {
            const c = Number(colour);
            const hex = Number.isFinite(c) && colour !== null && colour !== undefined ? c : 0xffffff;
            for (let k = 0; k < 3; k++) out[k] = (add ? out[k] : 0) + ((hex >> (16 - k * 8)) & 255) / 255 * strength;
        };
        tint(ambient.colour, number(ambient.intensity, 1, 0, 1), false);
        for (const light of (R.lights && R.lights()) || []) {
            if (!light) continue;
            if (light.type === "sun") { tint(light.colour, (Number(light.intensity) || 0) * 0.6, true); continue; }
            // A beam or a cone lights only where it points; particles take the lights that shine all round.
            if (light.type !== "point" || !(light.radius > 0)) continue;
            const dx = light.x + 0.5 - x, dy = (Number(light.height) || 0) - y, dz = light.y + 1 - z;
            const far = Math.sqrt(dx * dx + dy * dy + dz * dz) / light.radius;
            if (far < 1) tint(light.colour, (1 - far) * (1 - far) * (Number(light.intensity) || 0), true);
        }
        for (let k = 0; k < 3; k++) out[k] = Math.min(1, out[k]);
        return out;
    };

    //-------------------------------------------------------------------------
    // Drawing

    const SIDE = 64;
    const bump = (r, soft) => 1 - smooth(soft, 1, r);
    /** Each type's own shape: how solid, and how bright, at u, v (-1 to 1, v up) and r from the middle. */
    const DRAWN = {
        // A small bright core in a wide glow.
        fireflies: (u, v, r) => { const rim = clamp(1 - r, 0, 1); return rim * rim * 0.45 + (1 - smooth(0.06, 0.22, r)); },
        // A lumpy soft puff.
        smoke: (u, v, r) => {
            const lumps = Math.sin(u * 5.1 + 1.3) * Math.cos(v * 4.7 - 0.6) * 0.16 + Math.sin(u * 9.3 - v * 7.9) * 0.08;
            return (1 - smooth(0.15, 0.95, r + lumps * (1 - r * r * 0.6))) * (1 - smooth(0.85, 1, r));
        },
        embers: (u, v, r) => bump(r, 0.35),
        // Four long points.
        sparkles: (u, v, r) => {
            const ray = (along, across) => clamp(1 - Math.abs(along), 0, 1) ** 2 * (1 - smooth(0, 0.16 * (1 - Math.abs(along)) + 0.01, Math.abs(across)));
            return Math.max(ray(u, v), ray(v, u), (1 - smooth(0, 0.45, r)) * 0.9);
        },
        dust: (u, v, r) => bump(r, 0.1),
        // A streak, thinning upwards.
        rain: (u, v) => (1 - smooth(0.2, 1, Math.abs(u))) * smooth(1, -0.4, v) * smooth(-1, -0.85, v),
        snow: (u, v, r) => bump(r, 0.3),
        // Pointed at both ends, with a darker vein.
        leaves: (u, v, r, out) => {
            const edge = 0.5 * (1 - v * v) * (1 - v * 0.25);
            out.light = 1 - 0.35 * (1 - smooth(0.02, 0.07, Math.abs(u))) - 0.12 * (0.5 + 0.5 * Math.sin((v + Math.abs(u) * 1.2) * 16));
            return Math.abs(v) < 1 ? 1 - smooth(edge - 0.05, edge + 0.02, Math.abs(u)) : 0;
        },
        // Narrow where it grew, round and notched at the tip.
        petals: (u, v, r, out) => {
            const edge = 0.62 * Math.sqrt(clamp((v + 1) / 1.5, 0, 1)) * Math.sqrt(clamp((1 - v) * 2.2, 0, 1));
            out.light = 0.82 + 0.18 * smooth(-1, 0.3, v);
            return (1 - smooth(edge - 0.06, edge + 0.02, Math.abs(u))) * smooth(0, 0.08, 1 - v - 0.22 * (1 - smooth(0, 0.3, Math.abs(u))));
        },
        // A thin skin and a glint.
        bubbles: (u, v, r) => {
            const skin = smooth(0.55, 0.88, r) * (1 - smooth(0.9, 0.98, r));
            return Math.max(skin * 0.85, (1 - smooth(0.05, 0.2, Math.hypot(u + 0.38, v - 0.42))) * 0.95, r < 0.92 ? 0.08 : 0);
        }
    };
    DRAWN.steam = DRAWN.smoke;
    DRAWN.fire = (u, v, r) => bump(r, 0) * bump(r, 0.2);
    DRAWN.picture = DRAWN.snow;
    /** A type's own picture, its shape in its alpha, for the emitter's colour to tint. */
    P.picture = function(type) {
        const data = new Uint8Array(SIDE * SIDE * 4), out = { light: 1 }, drawn = DRAWN[type] || DRAWN.snow;
        for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
            const u = (x + 0.5) / SIDE * 2 - 1, v = (y + 0.5) / SIDE * 2 - 1, at = (y * SIDE + x) * 4;
            out.light = 1;
            const alpha = drawn(u, v, Math.sqrt(u * u + v * v), out);
            data[at] = data[at + 1] = data[at + 2] = Math.round(out.light * 255);
            data[at + 3] = Math.round(clamp(alpha, 0, 1) * 255);
        }
        return data;
    };

    /** Set by the editor, which has no ImageManager: a picture's address from its name ("" when there is none). */
    P.imageUrl = null;
    /** Called when a picture has arrived, for an editor view that is standing still. */
    P.onImage = null;
    /** The largest side a picture keeps on the card. */
    P.IMAGE_SIDE = 2048;

    /**
     * A picture under img/particles, loading: `state` is "loading", then
     * "ready" (with `canvas`, this emitter's own copy, which outlives the
     * game's image cache) or "missing". One that is not there is no reason to
     * stop a game: the type's own shape is drawn instead.
     */
    P.loadImage = function(name) {
        const held = { state: "loading", canvas: null, check: null };
        const settle = source => {
            if (held.state !== "loading") return;
            const wide = source ? source.naturalWidth || source.width : 0, tall = source ? source.naturalHeight || source.height : 0;
            held.state = "missing";
            held.check = null;
            if (wide > 0 && tall > 0) {
                try {
                    const fit = Math.min(1, P.IMAGE_SIDE / Math.max(wide, tall)), canvas = document.createElement("canvas");
                    canvas.width = Math.max(1, Math.round(wide * fit));
                    canvas.height = Math.max(1, Math.round(tall * fit));
                    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
                    held.canvas = canvas;
                    held.state = "ready";
                } catch (error) { held.canvas = null; }
            }
            if (held.state === "missing") console.warn("Particles: img/particles/" + name + " could not be loaded; drawing the type's own shape.");
            if (P.onImage) P.onImage(name);
        };
        try {
            if (P.imageUrl) {
                const url = P.imageUrl(name), image = url ? new Image() : null;
                if (!image) { settle(null); return held; }
                image.onload = () => settle(image);
                image.onerror = () => settle(null);
                image.src = url;
            } else if (typeof Bitmap !== "undefined" && typeof Bitmap.load === "function" && typeof Utils !== "undefined") {
                // The game's own loader (it decrypts), past ImageManager, whose queue stops the game for a missing file.
                const kinds = typeof ImageManager !== "undefined" && ImageManager._imageExtensions || [".png"], path = "img/particles/" + Utils.encodeURI(name);
                const bitmap = Bitmap.load(kinds.some(kind => path.toLowerCase().endsWith(kind)) ? path : path + ".png");
                held.check = () => {
                    if (bitmap.isError()) settle(null);
                    else if (bitmap.isReady()) settle(bitmap.image || bitmap.canvas);
                };
                held.check();
            } else settle(null);
        } catch (error) { settle(null); }
        return held;
    };

    /** The material for an emitter's look: its type's shape, or `canvas`, the author's picture. */
    P.material = function(type, glow = !!(P.TYPES[type] && P.TYPES[type].glow), canvas = null, pixel = false, sheet = false) {
        let texture;
        if (canvas) {
            texture = new THREE.CanvasTexture(canvas);
            if (THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
            texture.magFilter = pixel ? THREE.NearestFilter : THREE.LinearFilter;
            // A sheet's frames would run into each other in its smaller copies.
            texture.generateMipmaps = !sheet && !pixel;
            texture.minFilter = texture.generateMipmaps ? THREE.LinearMipmapLinearFilter : texture.magFilter;
        } else {
            texture = new THREE.DataTexture(P.picture(type), SIDE, SIDE, THREE.RGBAFormat);
            texture.magFilter = texture.minFilter = THREE.LinearFilter;
        }
        texture.needsUpdate = true;
        const material = new THREE.MeshBasicMaterial({
            map: texture, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
            blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending, forceSinglePass: true
        });
        // An added glow fades out in fog; it must not add the fog's own colour.
        if (glow && R.applyAdditiveFog) material.onBeforeCompile = shader => R.applyAdditiveFog(shader);
        if (glow) material.customProgramCacheKey = () => "rr-particles-glow";
        return material;
    };

    P.mesh = function(emitter, material) {
        const n = emitter.amount, geometry = new THREE.BufferGeometry();
        const uv = new Float32Array(n * 8), index = new Uint16Array(n * 6);
        for (let i = 0; i < n; i++) {
            uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
            const v = i * 4;
            index.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
        }
        const live = (size) => {
            const attribute = new THREE.BufferAttribute(new Float32Array(n * 4 * size), size);
            attribute.setUsage(THREE.DynamicDrawUsage);
            return attribute;
        };
        geometry.setAttribute("position", live(3));
        geometry.setAttribute("color", live(4));
        geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        geometry.attributes.uv.setUsage(THREE.DynamicDrawUsage);
        geometry.setIndex(new THREE.BufferAttribute(index, 1));
        geometry.boundingSphere = new THREE.Sphere();
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = "particles:" + emitter.id;
        mesh.renderOrder = 9;
        mesh.userData.rrParticles = emitter.id;
        return mesh;
    };

    const spot = { x: 0, y: 0, z: 0, size: 0, alpha: 0, turn: 0, flat: 1, age: 0, frame: 0 }, lit = [1, 1, 1];

    /**
     * Write an emitter's quads for this moment, facing along `right` and `up` (world vectors).
     * `canvas`: the picture it wears, if it wears one, whose proportions its frames keep.
     */
    P.write = function(mesh, emitter, ground, seconds, right, up, canvas = null) {
        const position = mesh.geometry.attributes.position, colour = mesh.geometry.attributes.color, uv = mesh.geometry.attributes.uv;
        const at = position.array, tint = colour.array, data = mesh.userData;
        if (!data.rrColour) { data.rrColour = new THREE.Color(); data.rrColourEnd = new THREE.Color(); }
        const base = data.rrColour, last = data.rrColourEnd, end = emitter.colorEnd || emitter.color;
        if (data.rrHex !== emitter.color) { data.rrHex = emitter.color; base.set(emitter.color); }
        if (data.rrHexEnd !== end) { data.rrHexEnd = end; last.set(end); }
        const y0 = ground + emitter.height;
        mesh.position.set(emitter.x + 0.5, y0, emitter.y + 0.5);
        if (emitter.lit) P.lightAt(mesh.position.x, y0 + emitter.rise * 0.3, mesh.position.z, lit);
        else lit[0] = lit[1] = lit[2] = 1;
        const columns = canvas ? emitter.columns : 1, rows = canvas ? emitter.rows : 1, sheet = columns * rows > 1;
        // The longer side of a frame is the particle's size.
        const shape = canvas ? (canvas.width / columns) / (canvas.height / rows) : 1;
        const wide = Math.min(1, shape) / 2, tall = Math.min(1, 1 / shape) / 2 * emitter.stretch;
        // Something long lies along its way, seen from here: rain slants with its wind.
        let lean = 0;
        if (emitter.stretch > 1 && emitter.motion !== "float" && !emitter.tilt && !emitter.spin) {
            const fall = emitter.motion === "down" ? -emitter.rise : emitter.rise;
            const across = emitter.windX * right.x + fall * right.y + emitter.windY * right.z, along = emitter.windX * up.x + fall * up.y + emitter.windY * up.z;
            if (across || along) lean = along < 0 ? Math.atan2(across, -along) : Math.atan2(-across, along);
        }
        for (let i = 0; i < emitter.amount; i++) {
            P.sample(emitter, i, seconds, spot);
            const turn = spot.turn + lean, c = Math.cos(turn), s = Math.sin(turn), w = spot.size * wide * spot.flat, h = spot.size * tall;
            const red = (base.r + (last.r - base.r) * spot.age) * lit[0], green = (base.g + (last.g - base.g) * spot.age) * lit[1], blue = (base.b + (last.b - base.b) * spot.age) * lit[2];
            for (let k = 0; k < 4; k++) {
                const u = k === 1 || k === 2 ? w : -w, v = k > 1 ? h : -h;
                const across = u * c - v * s, high = u * s + v * c;
                const p = (i * 4 + k) * 3, q = (i * 4 + k) * 4;
                at[p] = spot.x + right.x * across + up.x * high;
                at[p + 1] = spot.y + right.y * across + up.y * high;
                at[p + 2] = spot.z + right.z * across + up.z * high;
                tint[q] = red; tint[q + 1] = green; tint[q + 2] = blue; tint[q + 3] = spot.alpha;
            }
            if (sheet) {
                // Half a pixel in from a frame's sides, so its neighbours do not show.
                const inU = 0.5 / canvas.width, inV = 0.5 / canvas.height, column = spot.frame % columns, row = Math.floor(spot.frame / columns);
                const left = column / columns + inU, far = (column + 1) / columns - inU, top = 1 - row / rows - inV, low = 1 - (row + 1) / rows + inV, o = i * 8;
                uv.array[o] = uv.array[o + 6] = left; uv.array[o + 2] = uv.array[o + 4] = far;
                uv.array[o + 1] = uv.array[o + 3] = low; uv.array[o + 5] = uv.array[o + 7] = top;
            }
        }
        if (!sheet && data.rrSheet) for (let i = 0; i < emitter.amount; i++) uv.array.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
        if (sheet || data.rrSheet) uv.needsUpdate = true;
        data.rrSheet = sheet;
        position.needsUpdate = true;
        colour.needsUpdate = true;
        const sphere = mesh.geometry.boundingSphere;
        sphere.center.set(0, emitter.rise / 2, 0);
        sphere.radius = emitter.rise / 2 + emitter.area * 1.5 + emitter.sway * 1.5 + Math.hypot(emitter.windX, emitter.windY)
            + emitter.size * Math.max(1, emitter.stretch) * Math.max(1, emitter.sizeStart, emitter.sizeEnd) * 1.5 + 1;
    };

    const drop = mesh => { if (mesh.parent) mesh.parent.remove(mesh); mesh.geometry.dispose(); };

    /**
     * Each drawn frame, in the game and in the editor: the map's emitters as
     * they are now (one added, changed or taken away follows at once), moved
     * to `frame` (sixty to a second) and turned to `camera`. One farther than
     * `reach` tiles is not drawn: the editor, which looks at a whole map from
     * above, asks for all of them.
     */
    R.MapScene.prototype.updateParticles = function(mapData, camera, frame, reach = P.CULL) {
        const list = P.read(mapData);
        let store = this._particles;
        if (!list.length && !store) return;
        if (!camera || !this._scene || !Number.isFinite(frame)) return;
        if (!store) {
            store = this._particles = { group: new THREE.Group(), meshes: new Map(), materials: {}, images: {}, right: new THREE.Vector3(), up: new THREE.Vector3() };
            store.group.name = "particles";
            // Added after a pass was chosen, it follows the ground's (setPass, below, keeps it so).
            store.group.visible = !this._belowGroup || this._belowGroup.visible;
        }
        if (store.group.parent !== this._scene) this._scene.add(store.group);
        camera.updateMatrixWorld();
        store.right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
        store.up.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
        const eye = camera.matrixWorld.elements, seen = new Set();
        for (const emitter of list) {
            if (seen.has(emitter.id)) continue;
            seen.add(emitter.id);
            let mesh = store.meshes.get(emitter.id);
            const shape = emitter.amount;
            if (mesh && mesh.userData.rrShape !== shape) { drop(mesh); store.meshes.delete(emitter.id); mesh = null; }
            const away = Math.hypot(eye[12] - emitter.x - 0.5, eye[14] - emitter.y - 0.5) - emitter.area;
            if (!emitter.on || away > reach) { if (mesh) mesh.visible = false; continue; }
            let canvas = null;
            if (emitter.image) {
                const held = store.images[emitter.image] || (store.images[emitter.image] = P.loadImage(emitter.image));
                if (held.check) held.check();
                // Nothing until it is here, rather than another shape for a moment.
                if (held.state === "loading") { if (mesh) mesh.visible = false; continue; }
                canvas = held.canvas;
            }
            const sheet = !!canvas && emitter.columns * emitter.rows > 1;
            const look = (canvas ? "image " + (emitter.pixel ? "pixel " : "") + (sheet ? "sheet " : "") + emitter.image : emitter.type) + (emitter.glow ? " glow" : "");
            const material = store.materials[look] || (store.materials[look] = P.material(emitter.type, emitter.glow, canvas, emitter.pixel, sheet));
            if (mesh) mesh.material = material;
            else {
                mesh = P.mesh(emitter, material);
                mesh.userData.rrShape = shape;
                store.meshes.set(emitter.id, mesh);
                store.group.add(mesh);
            }
            mesh.visible = true;
            P.write(mesh, emitter, P.groundAt(mapData, emitter.x, emitter.y), frame / 60, store.right, store.up, canvas);
        }
        for (const [id, mesh] of store.meshes) if (!seen.has(id)) { drop(mesh); store.meshes.delete(id); }
    };

    /** Whether any emitter is on screen terms alive: the editor keeps drawing while one is. */
    P.moving = function(scene) {
        const store = scene && scene._particles;
        if (!store) return false;
        for (const mesh of store.meshes.values()) if (mesh.visible) return true;
        return false;
    };

    R.MapScene.prototype.removeParticles = function() {
        const store = this._particles;
        if (!store) return;
        this._particles = null;
        for (const mesh of store.meshes.values()) drop(mesh);
        for (const material of Object.values(store.materials)) { if (material.map) material.map.dispose(); material.dispose(); }
        if (store.group.parent) store.group.parent.remove(store.group);
    };

    const setPass = R.MapScene.prototype.setPass;
    if (typeof setPass === "function" && !setPass.__rrParticles) {
        // Particles stand in the world: they are drawn with the ground's pass, as models are.
        R.MapScene.prototype.setPass = function(which) {
            const result = setPass.apply(this, arguments);
            if (this._particles) this._particles.group.visible = which === "all" || which === "world" || which === "below";
            return result;
        };
        Object.assign(R.MapScene.prototype.setPass, setPass);
        R.MapScene.prototype.setPass.__rrParticles = true;
    }
    const clear = R.MapScene.prototype.clear;
    if (typeof clear === "function" && !clear.__rrParticles) {
        R.MapScene.prototype.clear = function() {
            R.MapScene.prototype.removeParticles.call(this);
            return clear.apply(this, arguments);
        };
        Object.assign(R.MapScene.prototype.clear, clear);
        R.MapScene.prototype.clear.__rrParticles = true;
    }

    if (typeof module !== "undefined" && module.exports) module.exports = R;
})(typeof globalThis !== "undefined" ? globalThis : this);
