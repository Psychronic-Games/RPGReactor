//=============================================================================
// reactor_3d_lighting.js — RPG Reactor 3D lighting and shadows
//=============================================================================
/*
 * An extension of Reactor3D (reactor_3d.js): the lights of a 3D map and the
 * shadows they cast. Loaded right after the core, in the game from
 * scriptUrls, in the editor from Reactor3D.EXTENSIONS, and in Node by the
 * core's own tail so require("./reactor_3d.js") returns the whole API.
 *
 * Four parts, in order: the light model and its shader (light kinds, the
 * light grid, the lit-material shader injection, the cutaway and dissolve
 * that share it, GPU tiering); the shadow atlas; the shims that read a 2D
 * lighting plugin's lights; and the native lights a map carries in its
 * sidecar, with the event commands that switch and move them.
 */

(function(root) {
    // Node alone takes the core from require; the NW.js page and the browser
    // find it on the global object, booted from scriptUrls.
    const node = typeof process !== "undefined" && process.versions && process.versions.node
        && !process.versions.nw && typeof require === "function";
    const Reactor3D = node ? require("./reactor_3d.js") : root.Reactor3D;
    if (!Reactor3D) return;

//-----------------------------------------------------------------------------
// Lighting
//
// A 2D lighting plugin draws circles and cones onto the screen, which on a 3D
// map is a picture of light rather than light: it lands flat over the world
// instead of pooling on the ground and climbing walls. The geometry is here to
// be lit, so it is lit.
//
// Reactor cannot read a plugin's lights directly without binding itself to one
// plugin's internals, so it publishes a shape and a shim translates. Positions
// are map cells — the same coordinates everything else in this file uses — so a
// shim never has to know about the camera.

Reactor3D.LIGHT_POINT = "point";
Reactor3D.LIGHT_SPOT = "spot";
// A laser: a constant-width cylinder of light `radius` tiles long and
// `width` tiles across, aimed by yaw and pitch exactly as a spot is.
Reactor3D.LIGHT_BEAM = "beam";
// A sun: high over the map, lighting the ground under it to its radius
// whatever its height (its reach is measured across the ground), casting
// from where it really is.
Reactor3D.LIGHT_SUN = "sun";
Reactor3D.DEFAULT_BEAM_LENGTH = 8;
// A beam's full thickness in tiles: the shader and the body take half.
Reactor3D.DEFAULT_BEAM_WIDTH = 0.08;
// Where a beam lands: the dot's size and the little light's reach, as
// multiples of the beam's width, and how much brighter than the beam.
Reactor3D.BEAM_DOT_SIZE = 4;
Reactor3D.BEAM_DOT_REACH = 8;
Reactor3D.BEAM_DOT_GAIN = 1.5;
// The size the 3D database previews every model at: its longest side in
// tiles. A light effect's reach and width are authored against that, and
// grow with the placed instance.
Reactor3D.EFFECT_PREVIEW_SPAN = 1.6;

/** Whether a light has a direction to aim: a cone or a beam. */
Reactor3D.lightIsAimed = function(light) {
    return !!light && (light.type === this.LIGHT_SPOT || light.type === this.LIGHT_BEAM);
};

/** The spread of a cone whose plugin does not say, in degrees. */
Reactor3D.DEFAULT_CONE_ANGLE = 70;

/** And how far it reaches, in tiles, when that is not known either. */
Reactor3D.DEFAULT_CONE_LENGTH = 6;

/*
 * Lights are drawn, not simulated.
 *
 * The obvious implementation — one `THREE.PointLight` per light — does not
 * survive contact with a real map. three.js sizes its light uniform arrays to
 * the number of lights in the scene and compiles that count into *every*
 * material's shader, so a city with a lantern on every corner overruns the
 * fragment shader's uniform budget, the program fails to link, and the map
 * draws nothing at all. Capping the count to fit is not a fix either: twelve
 * lights on a street of a hundred is not lighting.
 *
 * But a 2D lighting plugin never simulated anything. Its light *is* a shape: a
 * radius, a colour, an alpha — a soft disc it stamps on the screen. That shape
 * is what has to end up on the ground in 3D, and a shape can simply be drawn.
 *
 * So every light becomes a quad lying on the ground, sized to its own radius,
 * tinted by its own colour, added to what is already there. All of them share
 * one geometry and one material, so a hundred lights is one draw call and no
 * shader uniforms whatsoever. The only real light in the scene is a single
 * ambient one, which is the darkness the lights are read against.
 */

/** How many light quads the pool can hold. Far past any real map. */
Reactor3D.MAX_LIGHTS = 512;

/*
 * Lights in volume.
 *
 * The ground quads above are a picture of a pool of light: a disc on the
 * floor, a wedge along it, drawn in a pass of their own and added over the
 * frame. Seen from a ground camera the disc is a slice, a wall beside a lamp
 * stays dark, a lamp on a ceiling lights nothing, and the light's own height
 * has nowhere to go. "Volume" mode makes the light a field instead: every map
 * material — tiles, cut-outs, room walls, models, characters — takes the
 * map's lights as shader uniforms and lights each pixel by its distance from
 * every source, in three dimensions. A point light is a sphere of reach that
 * falls on the floor below it, the wall beside it and the ceiling above; a
 * spotlight is a cone with a yaw *and a pitch*. The source itself is shown
 * as a faint glowing body (a sphere, or the cone) that walls hide, because it
 * is geometry in the world like everything else.
 *
 * The uniform-budget argument against `THREE.PointLight` still holds, so the
 * list is capped per shader: the nearest `SHADER_LIGHTS` to the focus are
 * uploaded each frame, once, into value objects every lit material shares.
 * A map can keep the flat quads with `lighting.mode = "flat"` in its sidecar,
 * and `Reactor3D.LIGHT_MODE = "flat"` restores them everywhere.
 */
Reactor3D.LIGHT_MODE = "volume";

/** How many lights one material's shader loops over. */
Reactor3D.SHADER_LIGHTS = 32;

/**
 * The flat quads were added to the frame twice (see `lightPool`), so an
 * authored intensity of one brought a channel to full from nothing. A field
 * that multiplies a texel adds `colour * intensity * gain` to the ambient it
 * is read against; two keeps the Demo's rig at about the brightness it was
 * tuned to.
 */
Reactor3D.VOLUME_LIGHT_GAIN = 2;

/**
 * Models are lit by which way each face points: a light lands at its full
 * strength on a face turned to it, wrapped round the edge by
 * MODEL_FACING_WRAP (0 is plain Lambert), and a face turned away keeps
 * MODEL_FACING_FLOOR of it, so the shaded side of a figure reads as form and
 * never as a black cut-out. The ambient takes MODEL_SKY_FALLOFF less on a face
 * turned straight down. Map tiles, pieces and terrain keep their own shading.
 * False lights every model by distance alone, as before (read when a
 * material compiles).
 */
Reactor3D.MODEL_FACING = true;
Reactor3D.MODEL_FACING_WRAP = 0.5;
Reactor3D.MODEL_FACING_FLOOR = 0.3;
Reactor3D.MODEL_SKY_FALLOFF = 0.12;

/** How strongly a light's own body glows, before its intensity. */
Reactor3D.VOLUME_GLOW = 0.55;
/** The largest glow ball a point light's body grows to, in tiles. */
Reactor3D.LIGHT_HAZE_MAX = 10;

/** A plugin light says nothing about height: carried at waist level. */
Reactor3D.PLUGIN_LIGHT_HEIGHT = 0.5;

Reactor3D.lightModeFor = function(mapData) {
    const map = mapData || (typeof $dataMap !== "undefined" ? $dataMap : null);
    const lighting = map && map.reactor3d && map.reactor3d.lighting;
    if (lighting && lighting.mode === "flat") return "flat";
    return this.LIGHT_MODE === "flat" ? "flat" : "volume";
};

/**
 * The uniform values every lit material shares. One set of typed arrays,
 * written once a frame by `syncVolumeLights`; three uploads them per program.
 * Plain arrays rather than THREE vectors so they exist before three loads.
 */
/**
 * Conservative cells of light indices. This only rejects lights whose sphere,
 * cone or beam cannot touch a cell; the fragment keeps the authored falloff and
 * shadow calculation. Outside this small window the original loop is used.
 * Packing stays synchronous: yesterday's mask would lose moving lights.
 */
Reactor3D.LightGrid = {
    enabled: true,
    // 64 x 64 x 64 world units around the focus, from 8 below the ground:
    // tall enough for a room's ceiling and upper walls. A fragment outside the
    // grid is lit only by the lights that reach out of it (`spill`).
    size: [16, 16, 16],
    step: 4,
    ensure(uniforms) {
        if (!uniforms.rrLightGrid) {
            uniforms.rrLightGrid = { value: null };
            uniforms.rrLightGridEnabled = { value: 0 };
            uniforms.rrLightGridOrigin = { value: new Float32Array(3) };
        }
        if (!uniforms.rrLightGridSpill) uniforms.rrLightGridSpill = { value: 0 };
        if (!uniforms.rrLightGrid.value && typeof THREE !== "undefined" && THREE.Data3DTexture) {
            const [nx, ny, nz] = this.size;
            const texture = new THREE.Data3DTexture(new Uint32Array(nx * ny * nz), nx, ny, nz);
            texture.format = THREE.RedIntegerFormat;
            texture.type = THREE.UnsignedIntType;
            texture.minFilter = texture.magFilter = THREE.NearestFilter;
            texture.generateMipmaps = false;
            texture.needsUpdate = true;
            uniforms.rrLightGrid.value = texture;
        }
        return uniforms.rrLightGrid.value;
    },
    /**
     * Pure array packer, also used by geometry/light-intersection regressions. `slack` (optional, two numbers a
     * light: a distance, then an angle in radians) packs each light as if it reached that much further and its
     * cone or beam were turned by up to that angle: what `updateCached` keeps while a light moves within it.
     */
    fill(data, origin, count, pos, color, aim, slot = -1, cells = null, slack = null) {
        const [nx, ny, nz] = this.size, step = this.step, half = step / 2;
        const cellRadius = Math.sqrt(3) * half;
        if (data) data.fill(0);
        if (cells) cells.length = 0;
        const begin = slot < 0 ? 0 : slot, end = slot < 0 ? count : slot + 1;
        for (let i = begin; i < end; i++) {
            const a = i * 4, x = pos[a], y = pos[a + 1], z = pos[a + 2];
            const grow = slack ? slack[i * 2] : 0, turn = slack ? slack[i * 2 + 1] : 0;
            // Padding covers Float32 shader arithmetic at cell/cone boundaries.
            const pad = 0.002 + (Math.abs(x) + Math.abs(y) + Math.abs(z) + Math.abs(pos[a + 3])) * 0.000002;
            const radius = Math.max(pos[a + 3], 0.001) + pad + grow;
            const r2 = radius * radius, sr = cellRadius + pad + grow, bit = (1 << i) >>> 0;
            const x0 = Math.max(0, Math.floor((x - radius - origin[0]) / step));
            const x1 = Math.min(nx - 1, Math.floor((x + radius - origin[0]) / step));
            const kind = color[a + 3];
            // A sun covers the whole column under it, however high it hangs.
            const column = kind > 2.5;
            const y0 = column ? 0 : Math.max(0, Math.floor((y - radius - origin[1]) / step));
            const y1 = column ? ny - 1 : Math.min(ny - 1, Math.floor((y + radius - origin[1]) / step));
            const z0 = Math.max(0, Math.floor((z - radius - origin[2]) / step));
            const z1 = Math.min(nz - 1, Math.floor((z + radius - origin[2]) / step));
            const ax = aim[a], ay = aim[a + 1], az = aim[a + 2];
            const length = Math.hypot(ax, ay, az);
            const shaped = kind > 0.5 && kind < 2.5 && Math.abs(length - 1) < 0.0001;
            let cosine = aim[a + 3] / length;
            // A cone turned by up to `turn` stays inside the same cone widened by it.
            if (turn > 0 && kind < 1.5) cosine = cosine >= 1 ? Math.cos(turn) : Math.cos(Math.acos(Math.max(-1, cosine)) + turn);
            const sine = Math.sqrt(Math.max(0, 1 - cosine * cosine));
            for (let iz = z0; iz <= z1; iz++) {
                const dz = origin[2] + (iz + 0.5) * step - z;
                const bz = Math.max(Math.abs(dz) - half, 0);
                for (let iy = y0; iy <= y1; iy++) {
                    const dy = origin[1] + (iy + 0.5) * step - y;
                    const by = column ? 0 : Math.max(Math.abs(dy) - half, 0), yz2 = by * by + bz * bz;
                    if (yz2 > r2) continue;
                    const row = (iz * ny + iy) * nx;
                    for (let ix = x0; ix <= x1; ix++) {
                        const dx = origin[0] + (ix + 0.5) * step - x;
                        const bx = Math.max(Math.abs(dx) - half, 0);
                        if (bx * bx + yz2 > r2) continue;
                        if (shaped) {
                            const along = (dx * ax + dy * ay + dz * az) / length;
                            const perp = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
                            if (kind > 1.5) {
                                // A tiny aim-length error must not narrow the shader's beam.
                                // A beam turned by up to `turn` sweeps its far end sideways by up to its length times it.
                                const beamPad = sr + radius * Math.abs(length - 1) * 2 + radius * turn;
                                if (along + beamPad < 0 || along - beamPad > radius || perp - beamPad > aim[a + 3]) continue;
                            } else if (cosine > 0 && cosine < 1 && perp * cosine - along * sine > sr) continue;
                        }
                        if (cells) cells.push(row + ix);
                        else data[row + ix] |= bit;
                    }
                }
            }
        }
    },
    /**
     * The lights that can reach a point outside the grid's box, as a mask.
     * Every kind but the sun is cut off at its enclosing cube, so a light
     * whose cube lies inside the box never lights anything outside it; a sun
     * lights whole columns, so it always spills. A fragment outside the grid
     * (the ceiling of a tall room, the far side of a big map) loops over these
     * alone instead of every light, which on a 1080p frame of the Demo was
     * most of what the lights cost. The kill switch spills every light.
     */
    spill(origin, count, pos, color) {
        const all = count >= 32 ? 0xffffffff : ((1 << count) - 1) >>> 0;
        if (!this.spillEnabled) return all;
        const [nx, ny, nz] = this.size, step = this.step, margin = 0.05;
        const max = [origin[0] + nx * step, origin[1] + ny * step, origin[2] + nz * step];
        let mask = 0;
        for (let i = 0; i < count; i++) {
            const a = i * 4, r = Math.max(pos[a + 3], 0.001) + margin;
            let out = color[a + 3] > 2.5;
            for (let k = 0; !out && k < 3; k++) out = pos[a + k] - r < origin[k] || pos[a + k] + r > max[k];
            if (out) mask |= 1 << i;
        }
        return mask >>> 0;
    },
    update(uniforms, focus) {
        if (this.cacheEnabled) return this.updateCached(uniforms, focus);
        const texture = this.ensure(uniforms);
        if (texture) this._cells.delete(texture);
        uniforms.rrLightGridEnabled.value = 0;
        const count = uniforms.rrLightCount.value;
        if (!this.enabled || !texture || count < 8) return;
        const origin = uniforms.rrLightGridOrigin.value;
        origin[0] = Math.floor(((focus?.x || 0) - 32) / 8) * 8;
        origin[1] = Math.floor(((focus?.groundY || 0) - 4) / 8) * 8;
        origin[2] = Math.floor(((focus?.y || 0) - 32) / 8) * 8;
        this.fill(texture.image.data, origin, count, uniforms.rrLightPos.value, uniforms.rrLightColor.value, uniforms.rrLightAim.value);
        texture.needsUpdate = true;
        uniforms.rrLightGridEnabled.value = 1;
        uniforms.rrLightGridSpill.value = this.spill(origin, count, uniforms.rrLightPos.value, uniforms.rrLightColor.value);
    },
    glsl(source) {
        const out = this.gridGlsl(source);
        return Reactor3D.LightVolume ? Reactor3D.LightVolume.glsl(out) : out;
    },
    gridGlsl(source) {
        return "uniform highp usampler3D rrLightGrid;\nuniform int rrLightGridEnabled;\nuniform uint rrLightGridSpill;\nuniform vec3 rrLightGridOrigin;\n" + source
            .replace("vec3 sum = rrAmbient;", "vec3 sum = rrAmbient;\n"
                + "\tivec3 cell = ivec3(floor((p - rrLightGridOrigin) * " + (1 / this.step).toFixed(6) + "));\n"
                + "\tbool grid = rrLightGridEnabled != 0 && all(greaterThanEqual(cell, ivec3(0))) && all(lessThan(cell, ivec3(" + this.size.join(", ") + ")));\n"
                + "\tuint mask = grid ? texelFetch(rrLightGrid, cell, 0).r : 0u;\n"
                // Outside the grid: only the lights that reach out of it.
                + "\tif (!grid && rrLightGridEnabled != 0) { grid = true; mask = rrLightGridSpill; }\n")
            .replace("for (int i = 0; i < 32; i++) {\n\t\tif (i >= rrLightCount) break;",
                "for (int j = 0; j < 32; j++) {\n\t\tint i = j;\n"
                + "\t\tif (grid) {\n\t\t\tif (mask == 0u) break;\n"
                // A power of two is represented exactly, including bit 31.
                // log2 avoids scanning all the zero bits between nearby lights.
                + "\t\t\tuint bit = mask & (~mask + 1u);\n"
                + "\t\t\ti = int(log2(float(bit)) + 0.5);\n\t\t\tmask ^= bit;\n\t\t}\n"
                + "\t\tif (i >= rrLightCount) break;");
    }
};



/** Repack only lights whose exact intersection inputs changed. */
Reactor3D.LightGrid.cacheEnabled = true;
Reactor3D.LightGrid._cells = new WeakMap();
/** Update only cells entered or left by a light; intersection maths is shared with fill(). */
Reactor3D.LightGrid.updateCached = function(uniforms, focus) {
    const texture = this.ensure(uniforms), count = uniforms.rrLightCount.value;
    uniforms.rrLightGridEnabled.value = 0;
    if (!this.enabled || !texture || count < 8) { if (texture) this._cells.delete(texture); return; }
    const origin = uniforms.rrLightGridOrigin.value;
    origin[0] = Math.floor(((focus?.x || 0) - 32) / 8) * 8;
    origin[1] = Math.floor(((focus?.groundY || 0) - 4) / 8) * 8;
    origin[2] = Math.floor(((focus?.y || 0) - 32) / 8) * 8;
    const data = texture.image.data, rawPos = uniforms.rrLightPos.value, color = uniforms.rrLightColor.value, aim = uniforms.rrLightAim.value;
    const maxReach = uniforms.__rrHasGridReach && uniforms.__rrGridReach ? uniforms.__rrGridReach : null;
    let pos = rawPos;
    if (maxReach) {
        const gp = uniforms.__rrGridPosScratch && uniforms.__rrGridPosScratch.length >= rawPos.length
            ? uniforms.__rrGridPosScratch
            : (uniforms.__rrGridPosScratch = new Float32Array(rawPos.length));
        gp.set(rawPos);
        for (let i = 0; i < count; i++) {
            if (maxReach[i] > gp[i * 4 + 3]) gp[i * 4 + 3] = maxReach[i];
        }
        pos = gp;
    }
    let state = this._cells.get(texture), changed = false;
    const slackOn = !!this.slackEnabled;
    if (!state || !state.cellLists || state.data !== data || state.step !== this.step || state.slackOn !== slackOn
        || state.size.some((value, i) => value !== this.size[i]) || state.origin.some((value, i) => value !== origin[i])) {
        state = { cellLists: true, data, origin: origin.slice(), step: this.step, size: this.size.slice(), entries: [], scratch: [], generation: 0, mask: new Uint32Array(data.length), dirty: [],
            slackOn, slack: slackOn ? new Float64Array(64) : null };
        this._cells.set(texture, state); data.fill(0); changed = true;
    }
    const dirty = state.dirty; dirty.length = 0;
    for (let i = 0; i < count; i++) {
        const at = i * 4;
        let entry = state.entries[i], key = entry?.key;
        if (key && key[0] === pos[at] && key[1] === pos[at+1] && key[2] === pos[at+2] && key[3] === pos[at+3]
            && key[4] === color[at+3] && key[5] === aim[at] && key[6] === aim[at+1] && key[7] === aim[at+2] && key[8] === aim[at+3]) continue;
        // Still inside the reach it was packed with (`slackEnabled`): its cells stand.
        if (key && slackOn && this.withinSlack(key, state.slack, i, pos, color, aim)) continue;
        if (!entry) { entry = state.entries[i] = { key: new Float64Array(9), cells: [], generation: state.generation }; key = entry.key; }
        dirty.push(i);
    }
    const pack = i => {
        const at = i * 4, key = state.entries[i].key;
        key[0] = pos[at]; key[1] = pos[at+1]; key[2] = pos[at+2]; key[3] = pos[at+3]; key[4] = color[at+3];
        key[5] = aim[at]; key[6] = aim[at+1]; key[7] = aim[at+2]; key[8] = aim[at+3];
        if (state.slack) { state.slack[i * 2] = Math.min(this.SLACK_MAX, Math.max(this.SLACK_MIN, Math.abs(pos[at+3]) * this.SLACK_SHARE)); state.slack[i * 2 + 1] = this.SLACK_TURN; }
    };
    if (dirty.length > count * 0.75) {
        // Every light packed afresh from where it stands now.
        for (let i = 0; i < count; i++) {
            if (!state.entries[i]) state.entries[i] = { key: new Float64Array(9), cells: [], generation: state.generation };
            pack(i);
        }
        this.fill(state.mask, origin, count, pos, color, aim, -1, null, state.slack);
        for (let cell = 0; cell < data.length; cell++) if (data[cell] !== state.mask[cell]) { data[cell] = state.mask[cell]; changed = true; }
        state.generation++;
    } else for (const i of dirty) {
        const entry = state.entries[i], cells = state.scratch, previous = entry.cells, bit = 1 << i;
        // After a bulk rebuild, reconstruct only a changed light's old cells.
        if (entry.generation !== state.generation) {
            previous.length = 0;
            for (let cell = 0; cell < data.length; cell++) if (data[cell] & bit) previous.push(cell);
            entry.generation = state.generation;
        }
        pack(i);
        this.fill(null, origin, count, pos, color, aim, i, cells, state.slack);
        let same = cells.length === previous.length;
        for (let j = 0; same && j < cells.length; j++) if (cells[j] !== previous[j]) same = false;
        if (same) continue;
        for (const cell of previous) data[cell] &= ~bit;
        for (const cell of cells) data[cell] |= bit;
        entry.cells = cells; state.scratch = previous; changed = true;
    }
    if (count < state.entries.length) {
        const valid = count === 32 ? 0xffffffff : (1 << count) - 1;
        for (let cell = 0; cell < data.length; cell++) { const value = (data[cell] & valid) >>> 0; if (data[cell] !== value) { data[cell] = value; changed = true; } }
    }
    state.entries.length = count;
    if (changed) texture.needsUpdate = true;
    uniforms.rrLightGridEnabled.value = 1;
    if (changed || dirty.length > 0 || state.lastSpillCount !== count) {
        state.lastSpillCount = count;
        uniforms.rrLightGridSpill.value = this.spill(origin, count, pos, color);
    }
};
/** The kill switch for the out-of-grid mask (see `spill`): false spills every light. */
Reactor3D.LightGrid.spillEnabled = true;

/**
 * A light's cells packed with room to move: a tenth of its reach (a quarter of a unit to one unit) and two degrees
 * of turn. A flickering lamp or a sweeping searchlight stays inside that for several frames, and its cells are not
 * worked out again until it leaves: the Reactor Room's seven searchlights and seven flickering lamps were packed
 * afresh every frame, 0.5 to 0.6 ms of the laptop's frame (i5-1145G7, 2026-11-08). The mask only ever holds a
 * light in a few more cells than it reaches, which the shader's own falloff and cone test then light as nothing.
 * false packs every light exactly where it stands, every time it moves.
 */
Reactor3D.LightGrid.slackEnabled = true;
Reactor3D.LightGrid.SLACK_SHARE = 0.1;
Reactor3D.LightGrid.SLACK_MIN = 0.25;
Reactor3D.LightGrid.SLACK_MAX = 1;
Reactor3D.LightGrid.SLACK_TURN = 0.035;
/** Whether light `i` as it stands now lies inside what it was packed with (`key`, and its two slacks). */
Reactor3D.LightGrid.withinSlack = function(key, slack, i, pos, color, aim) {
    const at = i * 4, grow = slack[i * 2], turn = slack[i * 2 + 1], kind = color[at + 3];
    if (kind !== key[4]) return false;
    // Its sphere (centre moved, reach grown) inside the packed one.
    const moved = Math.hypot(pos[at] - key[0], pos[at + 1] - key[1], pos[at + 2] - key[2]);
    if (moved + Math.max(0, pos[at + 3] - key[3]) > grow) return false;
    // Nor shrunk by more than the slack: a light gone small is packed small again.
    if (pos[at + 3] < key[3] - grow) return false;
    const shapedOf = (k, x, y, z) => k > 0.5 && k < 2.5 && Math.abs(Math.hypot(x, y, z) - 1) < 0.0001;
    // Packed as a whole sphere: any aim is inside it.
    if (!shapedOf(key[4], key[5], key[6], key[7])) return true;
    if (!shapedOf(kind, aim[at], aim[at + 1], aim[at + 2])) return false;
    const was = Math.hypot(key[5], key[6], key[7]), now = Math.hypot(aim[at], aim[at + 1], aim[at + 2]);
    const swing = Math.acos(Math.max(-1, Math.min(1, (key[5] * aim[at] + key[6] * aim[at + 1] + key[7] * aim[at + 2]) / (was * now))));
    if (kind > 1.5) return aim[at + 3] === key[8] && swing <= turn;
    // A spot: turned, plus widened, within the turn it was packed with.
    const angle = c => Math.acos(Math.max(-1, Math.min(1, c)));
    return swing + Math.max(0, angle(aim[at + 3] / now) - angle(key[8] / was)) <= turn;
};


Reactor3D.lightUniforms = function() {
    if (this._lightUniforms) return this._lightUniforms;
    const n = this.SHADER_LIGHTS;
    this._lightUniforms = {
        rrLightCount: { value: 0 },
        rrLightPos: { value: new Float32Array(n * 4) },     // x, y, z, reach
        rrLightColor: { value: new Float32Array(n * 4) },   // r, g, b (× intensity × gain), spot flag
        rrLightAim: { value: new Float32Array(n * 4) },     // aim x, y, z, cos(half angle)
        rrAmbient: { value: new Float32Array([1, 1, 1]) },
        // The light a material's relief is shaded against: the map's sun where it stands (w 1),
        // else a direction from above (w 0).
        rrKeyLight: { value: new Float32Array(Reactor3D.KEY_LIGHT_DEFAULT) },
        // The key light's color when it is a sun (what shiny surfaces take a highlight from), else black.
        rrKeyColor: { value: new Float32Array(3) },
        // Which shadow tile each light samples, -1 for none.
        rrLightShadow: { value: new Float32Array(n).fill(-1) },
        // Per tile: near, far, its dynamic tile (-1 for none), softness (in face units).
        rrShadowInfo: { value: new Float32Array(this.SHADOW_SLOTS * 4).fill(-1) },
        // Per tile: where the strip was rendered from (a floor light's is lifted).
        rrShadowPos: { value: new Float32Array(this.SHADOW_SLOTS * 4) },
        rrShadowBias: { value: this.SHADOW_BIAS },
        // The static atlas and the dynamic atlas: every casting light's six
        // faces live in one texture each, so a program carries two samplers
        // however many lights cast.
        rrShadowAtlas: { value: null },
        rrShadowDynAtlas: { value: null },
        // 1/faces across, 1/rows in the static atlas, 1/rows in the dynamic
        // one, and one texel in face units.
        rrShadowGrid: { value: new Float32Array([1 / 6, 1, 1, 1 / 512]) },
        // The sun's cascades (Reactor3D.SUN_SHADOW_MAP): world to each cascade's clip space.
        rrSunShadowMatrix: { value: new Float32Array(32) },
        // One texel of a cascade, the filter's spread in texels, the cascades whose moving casters are drawn
        // (bit per cascade), the cascades drawn at all (bit per cascade).
        rrSunShadowInfo: { value: new Float32Array([1 / 512, 1, 0, 0]) },
        // Where the cascades' band starts and how tall it is, in the static atlas, then in the dynamic one.
        rrSunShadowBand: { value: new Float32Array([0, 1, 0, 1]) },
        // Each cascade's compare offset in depth, and one cascade's width across either atlas.
        rrSunShadowBias: { value: new Float32Array([0, 0, 0.5, 0]) },
        // The share of the ambient the sun's shadow takes away (Reactor3D.SUN_SHADE).
        rrSunShade: { value: 0 },
        rrSunShadowDir: { value: new Float32Array([0, 1, 0, 0]) },
        rrSunShadowTexel: { value: new Float32Array([0.03, 0.12, 0.1, 0]) },
        rrSunDynBounds: { value: new Float32Array([0, 0, 1, 1]) }
    };
    return this._lightUniforms;
};

/**
 * The shadow term, when a program carries one. Every casting light owns a
 * row of the atlas: six 90-degree faces side by side, rendered from the
 * light (see `Reactor3D.Shadows`) and sampled with hardware depth
 * comparison. A light with a tile multiplies its falloff by the visibility
 * of the fragment from the source: the static atlas holds the props and
 * the map's models, the dynamic one whoever moved this frame, and the
 * darker of the two wins. The face is chosen from the major axis of the
 * light-to-fragment vector exactly as a cube map would choose it, then
 * projected onto that face and offset into the row.
 */
/** Omit unused map features (level cuts, water volume, light grid/volume, point cubemap shadows) from compiled lit shaders so GPUs avoid register spilling. */
Reactor3D.SHADER_SPECIALIZE = true;
/** Skip per-vertex 32-light rrVertexFaceLight loop when the fragment shader never reads vRRFaceLight (full tier) or uses key-light facing on sunlit outdoor maps. */
Reactor3D.SKIP_UNUSED_VERTEX_FACE = true;
/** On weak GPUs, use single-tap hardware-filtered bilinear PCF on the near sun cascade as well as the far cascade (4x fewer depth fetches). */
Reactor3D.WEAK_SUN_ONE_TAP = true;
/** On weak GPUs, sunlit outdoor maps with few local lights compile a sun-only shadow shader (omitting 6-face cubemap rrShadowAt register overhead). */
Reactor3D.WEAK_SUN_ONLY_OUTDOOR = true;
Reactor3D.mapShaderFeatures = function(material) {
    const all = { levelCut: true, waterVol: true, lightGrid: true, lightVolume: true, sunOnlyShadow: false, needVertexFace: !this.SKIP_UNUSED_VERTEX_FACE || !this.facesPerLight() };
    if (!this.SHADER_SPECIALIZE || typeof $dataMap === "undefined" || !$dataMap || !$dataMap.reactor3d) return all;
    const r3 = $dataMap.reactor3d;
    let cached = this._mapShaderMeta;
    if (!cached || cached.r3 !== r3) {
        const lights = Array.isArray(r3.lights) ? r3.lights : [];
        let hasSun = false, localLights = 0;
        for (let i = 0; i < lights.length; i++) {
            const l = lights[i];
            if (!l) continue;
            if (l.type === "sun") hasSun = true;
            else localLights++;
        }
        const water = Array.isArray(r3.water) ? r3.water : [];
        let hasGlowingWater = false;
        for (let i = 0; i < water.length; i++) if (water[i] && water[i].glow > 0) { hasGlowingWater = true; break; }
        const sur = r3.surround;
        const lvl = sur && sur.levels;
        const nbr = sur && sur.neighbors;
        const hasLevels = !!(lvl && (lvl.above || lvl.below));
        const hasNeighbors = !!(nbr && (nbr.north || nbr.east || nbr.south || nbr.west));
        const hasOpenings = !!(sur && Array.isArray(sur.openings) && sur.openings.length > 0);
        cached = this._mapShaderMeta = {
            r3,
            hasLevels,
            hasConnected: hasLevels || hasNeighbors || hasOpenings,
            hasWater: water.length > 0,
            hasSun,
            localLights,
            hasGlowingWater
        };
    }
    const weak = !!(this.isWeakGpu && this.isWeakGpu());
    // Full-tier GPUs and connected maps (seamless borders, vertical levels, portal openings) share one canonical
    // shader feature set so any transition (walk, drive, ladder, portal, warp, battle return) keeps 100% shader
    // cache identity with 0 synchronous recompiles. Weak GPUs still specialize standalone maps for extra GPU headroom.
    if (!weak || cached.hasConnected) return all;
    const lvlU = this.Levels && this.Levels.cutUniforms ? this.Levels.cutUniforms() : null;
    const watU = this.waterVolumeUniforms ? this.waterVolumeUniforms() : null;
    const lightVolume = !weak || cached.hasGlowingWater || cached.localLights >= 8;
    // LightVolume.glsl anchors onto LightGrid.gridGlsl declarations (rrLightGridSpill, grid, mask) and MODEL_SPECULAR_GLSL
    // reads rrLightGrid on full tier, so lightGrid must stay enabled whenever lightVolume is enabled.
    const lightGrid = lightVolume || cached.localLights >= 7;
    return {
        levelCut: cached.hasLevels || !!(lvlU && lvlU.rrLvlCount.value > 0) || !!(material && material.__rrLvlClip && material.__rrLvlClip.value[2] !== 0),
        waterVol: cached.hasWater || !!(watU && watU.rrWaterCount.value > 0),
        lightGrid,
        lightVolume,
        sunOnlyShadow: !!(weak && this.WEAK_SUN_ONLY_OUTDOOR !== false && cached.hasSun && cached.localLights <= 8),
        needVertexFace: !this.SKIP_UNUSED_VERTEX_FACE || (!this.facesPerLight() && (cached.hasGlowingWater || cached.localLights >= 8 || !cached.hasSun))
    };
};

Reactor3D.shadowGlsl = function(taps, sunOnly) {
    const slots = this.SHADOW_SLOTS;
    const oneTapNear = !!(taps <= 1 && this.WEAK_SUN_ONE_TAP !== false && this.isWeakGpu && this.isWeakGpu());
    const lines = [
        "#define RR_SHADOW_TAPS " + (taps > 1 ? 5 : 1),
        "uniform float rrLightShadow[" + this.SHADER_LIGHTS + "];",
        sunOnly ? "" : "uniform vec4 rrShadowInfo[" + slots + "];",
        sunOnly ? "" : "uniform vec4 rrShadowPos[" + slots + "];",
        sunOnly ? "" : "uniform float rrShadowBias;",
        "uniform sampler2DShadow rrShadowAtlas;",
        "uniform sampler2DShadow rrShadowDynAtlas;",
        sunOnly ? "" : "uniform vec4 rrShadowGrid;",
        taps > 1 ? "float rrShadowNoise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }" : "",
        taps > 1 ? "const vec2 rrVogel[5] = vec2[5](vec2(0.31622777, 0.0), vec2(-0.40387100, 0.37000180), vec2(0.06196452, -0.70438654), vec2(0.51713831, 0.65770019), vec2(-0.92229622, -0.22219290));" : "",
        taps > 1 ? "vec2 rrShadowTap(int i, float phi) {" : "",
        taps > 1 ? "\tfloat cp = cos(phi), sp = sin(phi);" : "",
        taps > 1 ? "\tvec2 v = rrVogel[i];" : "",
        taps > 1 ? "\treturn vec2(v.x * cp - v.y * sp, v.x * sp + v.y * cp);" : "",
        taps > 1 ? "}" : "",
        // The stored depth is the face camera's projected depth (a 90-degree
        // frustum per face), so the compare value is rebuilt the same way
        // from the major axis of the light-to-fragment vector. The face's
        // right and up match the cameras in Reactor3D.SHADOW_FACES.
        // One face, one projection, two samples: the static atlas and, where
        // the slot has one, the dynamic atlas share everything but the row.
        // Computed once instead of once per atlas: inlined twice into the
        // light loop, the whole lookup made every lit pixel slower, shadowed
        // or not (a fifth of a 1080p frame on an integrated GPU).
        ...(sunOnly ? [] : [
        "float rrShadowAt(int slot, vec3 p) {",
        "\tvec4 info = rrShadowInfo[slot];",
        "\tvec3 d = p - rrShadowPos[slot].xyz;",
        "\tvec3 a = abs(d);",
        "\tfloat z = max(max(a.x, a.y), a.z);",
        "\tif (z < info.x || z > info.y) return 1.0;",
        "\tfloat dp = (info.y * (z - info.x)) / (z * (info.y - info.x)) + rrShadowBias;",
        "\tfloat face;",
        "\tvec2 uv;",
        "\tif (a.x >= a.y && a.x >= a.z) { face = d.x > 0.0 ? 0.0 : 1.0; uv = vec2(d.z * sign(d.x), d.y); }",
        "\telse if (a.y >= a.z) { face = d.y > 0.0 ? 2.0 : 3.0; uv = vec2(d.x, d.z * sign(d.y)); }",
        "\telse { face = d.z > 0.0 ? 4.0 : 5.0; uv = vec2(-d.x * sign(d.z), d.y); }",
        "\tuv = uv / z * 0.5 + 0.5;",
        "\tbool dynamic = info.z >= 0.0;",
        "\tvec2 base = vec2(face * rrShadowGrid.x, float(slot) * rrShadowGrid.y);",
        "\tvec2 scale = vec2(rrShadowGrid.x, rrShadowGrid.y);",
        "\tvec2 dynBase = vec2(face * rrShadowGrid.x, info.z * rrShadowGrid.z);",
        "\tvec2 dynScale = vec2(rrShadowGrid.x, rrShadowGrid.z);",
        // A tap never leaves its face: the filter's footprint would read the
        // neighbouring face's depth as this one's.
        "\tfloat pad = rrShadowGrid.w;",
        "#if RR_SHADOW_TAPS > 1",
        "\tfloat phi = rrShadowNoise(gl_FragCoord.xy) * 6.283185307179586;",
        "\tfloat s = 0.0, sd = 0.0;",
        "\tfor (int i = 0; i < 5; i++) {",
        "\t\tvec2 q = clamp(uv + rrShadowTap(i, phi) * info.w, pad, 1.0 - pad);",
        "\t\ts += texture(rrShadowAtlas, vec3(base + q * scale, dp));",
        "\t\tif (dynamic) sd += texture(rrShadowDynAtlas, vec3(dynBase + q * dynScale, dp));",
        "\t}",
        "\treturn dynamic ? min(s * 0.2, sd * 0.2) : s * 0.2;",
        "#else",
        "\tvec2 q = clamp(uv, pad, 1.0 - pad);",
        "\tfloat s = texture(rrShadowAtlas, vec3(base + q * scale, dp));",
        "\tif (dynamic) s = min(s, texture(rrShadowDynAtlas, vec3(dynBase + q * dynScale, dp)));",
        "\treturn s;",
        "#endif",
        "}" ]),
        // The sun: the nearest cascade whose square holds the point, its
        // static casters in the band under the static atlas's rows and its
        // moving ones in the same place under the dynamic atlas's. Depth is
        // the orthographic camera's, linear, so one offset holds at any range.
        "uniform mat4 rrSunShadowMatrix[2];",
        "uniform vec4 rrSunShadowInfo;",
        "uniform vec4 rrSunShadowBand;",
        "uniform vec4 rrSunShadowBias;",
        // The way toward the sun (xyz), and each cascade's texel in tiles (x, y) with the near cascade's blend band (z, in its uv).
        "uniform vec4 rrSunShadowDir;",
        "uniform vec4 rrSunShadowTexel;",
        "uniform vec4 rrSunDynBounds;",
        // How much of the ambient a point in the sun's shadow loses, and how shaded this point is.
        "uniform float rrSunShade;",
        "float rrSunShaded = 0.0;",
        // The surface's own facing, from rrLight's derivatives (taken where every pixel runs them).
        "vec3 rrSunNormal = vec3(0.0);",
        // Smooth outward world normal for facesLight models (RR_SUN_SMOOTH_BACK): prevents inward-flipped dFdx/dFdy flicker on character backs.
        "vec3 rrSunSmoothN = vec3(0.0);",
        "float rrSunCascade(int c, vec3 s) {",
        "\tfloat ref = s.z - (c == 0 ? rrSunShadowBias.x : rrSunShadowBias.y);",
        "\tbool dyn = mod(floor(rrSunShadowInfo.z / (c == 0 ? 1.0 : 2.0)), 2.0) > 0.5;",
        "\tfloat u0 = float(c) * rrSunShadowBias.z;",
        "#if RR_SHADOW_TAPS > 1",
        "\tfloat phi = rrShadowNoise(gl_FragCoord.xy) * 6.283185307179586;",
        "\tfloat a = 0.0, b = 0.0;",
        "\tfor (int i = 0; i < 5; i++) {",
        "\t\tvec2 q = s.xy + rrShadowTap(i, phi) * (rrSunShadowInfo.x * rrSunShadowInfo.y);",
        "\t\tfloat u = u0 + q.x * rrSunShadowBias.z;",
        "\t\ta += texture(rrShadowAtlas, vec3(u, rrSunShadowBand.x + q.y * rrSunShadowBand.y, ref));",
        "\t\tif (dyn) b += texture(rrShadowDynAtlas, vec3(u, rrSunShadowBand.z + q.y * rrSunShadowBand.w, ref));",
        "\t}",
        "\treturn dyn ? min(a, b) * 0.2 : a * 0.2;",
        "#else",
        // Hardware-filtered bilinear PCF (1 tap on weak GPUs when WEAK_SUN_ONE_TAP is active;
        // sampler2DShadow with LinearFilter already executes 2x2 hardware bilinear PCF per tap).
        ...(oneTapNear ? [
        "\tfloat u = u0 + s.x * rrSunShadowBias.z;",
        "\tfloat a = texture(rrShadowAtlas, vec3(u, rrSunShadowBand.x + s.y * rrSunShadowBand.y, ref));",
        "\tif (!(dyn && a > 0.0 && (c > 0 || (s.x >= rrSunDynBounds.x && s.x <= rrSunDynBounds.z && s.y >= rrSunDynBounds.y && s.y <= rrSunDynBounds.w)))) return a;",
        "\treturn min(a, texture(rrShadowDynAtlas, vec3(u, rrSunShadowBand.z + s.y * rrSunShadowBand.w, ref)));"
        ] : [
        "\tif (c > 0) {",
        "\t\tfloat u = u0 + s.x * rrSunShadowBias.z;",
        "\t\tfloat a = texture(rrShadowAtlas, vec3(u, rrSunShadowBand.x + s.y * rrSunShadowBand.y, ref));",
        "\t\treturn (dyn && a > 0.0) ? min(a, texture(rrShadowDynAtlas, vec3(u, rrSunShadowBand.z + s.y * rrSunShadowBand.w, ref))) : a;",
        "\t}",
        "\tfloat h = 0.5 * rrSunShadowInfo.x, a = 0.0, b = 0.0;",
        "\tfor (int i = 0; i < 4; i++) {",
        "\t\tvec2 q = clamp(s.xy + vec2(i == 0 || i == 2 ? -h : h, i < 2 ? -h : h), vec2(0.002), vec2(0.998));",
        "\t\tfloat u = u0 + q.x * rrSunShadowBias.z;",
        "\t\ta += texture(rrShadowAtlas, vec3(u, rrSunShadowBand.x + q.y * rrSunShadowBand.y, ref));",
        "\t}",
        "\tif (!(dyn && a > 0.0 && (c > 0 || (s.x >= rrSunDynBounds.x && s.x <= rrSunDynBounds.z && s.y >= rrSunDynBounds.y && s.y <= rrSunDynBounds.w)))) return a * 0.25;",
        "\tb = texture(rrShadowDynAtlas, vec3(u0 + s.x * rrSunShadowBias.z, rrSunShadowBand.z + s.y * rrSunShadowBand.w, ref));",
        "\treturn min(a * 0.25, b);"
        ]),
        "#endif",
        "}",
        "float rrSunShadowAt(vec3 p) {",
        "\tfloat edge = rrSunShadowInfo.x * (rrSunShadowInfo.y + 1.0);",
        // Off the surface along its facing, turned toward the sun, by a texel and a half of each
        // cascade: a surface never reads its own depth, at any angle to the sun.
        "\tfloat nl = length(rrSunNormal);",
        "\tvec3 n = nl > 0.0 ? rrSunNormal / nl : vec3(0.0);",
        "\tif (dot(n, rrSunShadowDir.xyz) < 0.0) n = -n;",
        "#ifdef RR_SUN_SMOOTH_BACK",
        "\tfloat rrBack = 1.0;",
        "\tif (dot(rrSunSmoothN, rrSunSmoothN) > 0.25) {",
        "\t\tfloat rrNdl = dot(rrSunSmoothN, rrSunShadowDir.xyz);",
        "\t\trrBack = smoothstep(0.0, 0.14, rrNdl);",
        "\t\tif (rrBack <= 0.0) return 0.0;",
        "\t\tn = rrSunSmoothN;",
        "\t}",
        "#endif",
        "\tfloat sum = 0.0, left = 1.0;",
        "\tfor (int c = 0; c < 2; c++) {",
        "\t\tif (mod(floor(rrSunShadowInfo.w / (c == 0 ? 1.0 : 2.0)), 2.0) < 0.5) continue;",
        "\t\tvec3 q = p + n * ((c == 0 ? rrSunShadowTexel.x : rrSunShadowTexel.y) * " + (this.SUN_SHADOW_NORMAL_OFFSET || 1.5).toFixed(2) + ");",
        "\t\tvec3 s = (rrSunShadowMatrix[c] * vec4(q, 1.0)).xyz * 0.5 + 0.5;",
        "\t\tfloat inside = min(min(s.x, s.y), min(1.0 - s.x, 1.0 - s.y)) - edge;",
        "\t\tif (inside <= 0.0) continue;",
        "\t\tfloat v = s.z >= 1.0 || s.z <= 0.0 ? 1.0 : rrSunCascade(c, s);",
        "#ifdef RR_SUN_SMOOTH_BACK",
        "\t\tv *= rrBack;",
        "#endif",
        // The near cascade hands over to the far one across its last band, so sharpness never steps.
        "\t\tfloat w = c == 0 ? clamp(inside / rrSunShadowTexel.z, 0.0, 1.0) : 1.0;",
        "\t\tsum += left * w * v;",
        "\t\tleft *= 1.0 - w;",
        "\t\tif (left <= 0.0) return sum;",
        "\t}",
        "\treturn sum + left;",
        "}"
    ];
    return lines.filter(l => l !== "").join("\n") + "\n";
};

/** The light term, with or without the shadow lookup inside its loop. */
Reactor3D.lightGlsl = function(shadows, taps, sunOnly) {
    return (shadows ? this.shadowGlsl(taps, sunOnly) : "") + [
        "uniform int rrLightCount;",
        "uniform vec4 rrLightPos[" + this.SHADER_LIGHTS + "];",
        "uniform vec4 rrLightColor[" + this.SHADER_LIGHTS + "];",
        "uniform vec4 rrLightAim[" + this.SHADER_LIGHTS + "];",
        "uniform vec3 rrAmbient;",
        "uniform vec4 rrKeyLight;",
        "uniform float rrSelfLit;",
        "varying vec3 vRRWorldPos;",
        // A model's facing (Reactor3D.MODEL_FACING): its normal and how much it counts, set
        // by the material before it asks for the light; 0 everywhere else, as before.
        "vec3 rrFaceN = vec3(0.0, 1.0, 0.0);",
        "float rrFace = 0.0;",
        "uniform vec3 rrKeyColor;",
        // The light direction and strength interpolated from the model's vertices. This
        // keeps local-light facing in the quarter-size path without another pixel light loop.
        "#ifdef RR_VERTEX_FACE",
        "varying vec4 vRRFaceLight;",
        "float rrFaceShare(vec3 n) {",
        "\tfloat k = vRRFaceLight.w, a = dot(rrAmbient, vec3(0.333));",
        "\tfloat w = k / max(k + a, 1e-4);",
        "\tfloat nl = dot(n, vRRFaceLight.xyz) / max(k, 1e-4);",
        "\tfloat t = " + (this.MODEL_FACING_FLOOR || 0).toFixed(3) + " + " + (1 - (this.MODEL_FACING_FLOOR || 0)).toFixed(3) + " * clamp((nl + " + (this.MODEL_FACING_WRAP || 0).toFixed(3) + ") / " + (1 + (this.MODEL_FACING_WRAP || 0)).toFixed(3) + ", 0.0, 1.0);",
        "\treturn (1.0 - w) * (1.0 - " + (this.MODEL_SKY_FALLOFF || 0).toFixed(3) + " * (1.0 - n.y)) + w * t;",
        "}",
        "#else",
        "float rrFaceShare(vec3 n) {",
        "\tfloat k = dot(rrKeyColor, vec3(0.333)), a = dot(rrAmbient, vec3(0.333));",
        "\tfloat w = rrKeyLight.w < 0.5 ? k / max(k + a, 1e-4) : 0.0;",
        "\tfloat t = " + (this.MODEL_FACING_FLOOR || 0).toFixed(3) + " + " + (1 - (this.MODEL_FACING_FLOOR || 0)).toFixed(3) + " * clamp((dot(n, normalize(rrKeyLight.xyz)) + " + (this.MODEL_FACING_WRAP || 0).toFixed(3) + ") / " + (1 + (this.MODEL_FACING_WRAP || 0)).toFixed(3) + ", 0.0, 1.0);",
        "\treturn (1.0 - w) * (1.0 - " + (this.MODEL_SKY_FALLOFF || 0).toFixed(3) + " * (1.0 - n.y)) + w * t;",
        "}",
        "#endif",
        // About the light the quarter-size combine will multiply a surface by: what a glow or a
        // sheen added before it is divided by, so it comes out near its own strength.
        "float rrLightGuess() { return max(dot(rrAmbient + rrKeyColor, vec3(0.333)), 0.25); }",
        "vec3 rrLight(vec3 p) {",
        "\tvec3 sum = rrAmbient;",
        shadows ? "\trrSunShaded = 0.0;\n\trrSunNormal = cross(dFdx(p), dFdy(p));" : "",
        "\tfor (int i = 0; i < " + this.SHADER_LIGHTS + "; i++) {",
        "\t\tif (i >= rrLightCount) break;",
        "\t\tvec4 lp = rrLightPos[i];",
        "\t\tvec3 d = p - lp.xyz;",
        "\t\tvec4 lc = rrLightColor[i];",
        "\t\tfloat fall;",
        // A sun: full over the middle of the ground it covers, fading at its
        // edge, measured across the ground so its height never dims it.
        "\t\tif (lc.w > 2.5) {",
        "\t\t\tfall = smoothstep(lp.w, lp.w * 0.6, length(d.xz));",
        "\t\t\tif (fall <= 0.0) continue;",
        "\t\t} else {",
        // Outside the sphere the spherical falloff is already zero.
        // Reject via squared distance before sqrt/division; retain the exact falloff inside.
        "\t\tfloat r = max(lp.w, 0.001);",
        "\t\tfloat d2 = dot(d, d);",
        "\t\tif (d2 >= r * r) continue;",
        "\t\tfloat dist = sqrt(d2);",
        // The same falloff the flat pool's picture carries: (1 - d/r)^2.
        "\t\tfall = 1.0 - dist / r;",
        "\t\tif (fall <= 0.0) continue;",
        "\t\tfall *= fall;",
        "\t\tif (lc.w > 1.5) {",
        // A beam: how far along the axis the point sits and how far off it.
        // Inside the width it is lit at full, out to the length, with only a
        // gentle fade along — a laser stays bright to its end.
        "\t\t\tvec4 aim = rrLightAim[i];",
        "\t\t\tfloat t = dot(d, aim.xyz);",
        "\t\t\tif (t < 0.0 || t > lp.w) continue;",
        "\t\t\tfloat perp = length(d - aim.xyz * t);",
        "\t\t\tfall = smoothstep(aim.w, aim.w * 0.35, perp) * sqrt(max(0.0, 1.0 - t / max(lp.w, 0.001)));",
        "\t\t\tif (fall <= 0.0) continue;",
        "\t\t} else if (lc.w > 0.5) {",
        "\t\t\tvec4 aim = rrLightAim[i];",
        "\t\t\tfloat c = dot(d / max(dist, 0.0001), aim.xyz);",
        // Soft at the rim rather than a cut-out cone: full inside the inner
        // third of the spread, fading to nothing at the authored edge.
        "\t\t\tfall *= smoothstep(aim.w, mix(aim.w, 1.0, 0.35), c);",
        // Outside the cone the contribution is exactly zero; avoid fetching
        // both shadow atlases for a light that cannot affect this fragment.
        "\t\t\tif (fall <= 0.0) continue;",
        "\t\t}",
        "\t\t}",
        // A casting sun lights the side of a face turned to it only (Reactor3D.SUN_FACING): the side
        // turned away is in the face's own shade, which the map cannot be trusted to hold — a
        // building's shade there is stored from those very faces. A point with no face (the light
        // volume's air) takes it all.
        shadows ? "\t\tfloat sh = rrLightShadow[i];\n\t\tif (sh > " + ((this.SUN_SHADOW_ROW || 64) - 0.5).toFixed(1) + ") { float rrSF = 1.0;\n"
            + "#ifdef RR_SUN_FACING\n"
            + "\t\t\tvec3 rrSN = rrSunNormal; float rrSL = dot(rrSN, rrSN);"
            + " if (rrSL > 0.0) { if (dot(rrSN, cameraPosition - p) < 0.0) rrSN = -rrSN;"
            + " rrSF = smoothstep(0.0, " + (this.SUN_FACING || 0.1).toFixed(3) + ", dot(rrSN, rrLightAim[i].xyz) * inversesqrt(rrSL * max(dot(rrLightAim[i].xyz, rrLightAim[i].xyz), 1e-8))); }\n"
            + "#endif\n"
            + "\t\t\tfloat sv = rrSF > 0.0 ? rrSF * rrSunShadowAt(p) : 0.0; rrSunShaded = fall * (1.0 - sv); fall *= sv; }"
            + (sunOnly ? "" : "\n\t\telse if (sh >= 0.0) fall *= rrShadowAt(int(sh + 0.5), p);") : "",
        // Toward the light (a sun's direction is its aim): the side facing away keeps a floor of it.
        "\t\tif (rrFace > 0.0) {",
        "\t\t\tvec3 rrDL = lc.w > 2.5 ? rrLightAim[i].xyz : -d;",
        "\t\t\tfloat rrNL = dot(rrFaceN, rrDL) * inversesqrt(max(dot(rrDL, rrDL), 1e-8));",
        "\t\t\tfall *= mix(1.0, " + (this.MODEL_FACING_FLOOR || 0).toFixed(3) + " + " + (1 - (this.MODEL_FACING_FLOOR || 0)).toFixed(3) + " * clamp((rrNL + " + (this.MODEL_FACING_WRAP || 0).toFixed(3) + ") / " + (1 + (this.MODEL_FACING_WRAP || 0)).toFixed(3) + ", 0.0, 1.0), rrFace);",
        "\t\t}",
        "\t\tsum += lc.rgb * fall;",
        "\t}",
        // What stands between a point and the sun also hides part of the sky.
        shadows ? "\tsum -= rrAmbient * (rrSunShade * rrSunShaded);" : "",
        // The sky's light comes from above: a face turned down takes less of the ambient.
        "\tif (rrFace > 0.0) sum -= rrAmbient * (rrFace * " + (this.MODEL_SKY_FALLOFF || 0).toFixed(3) + " * (1.0 - rrFaceN.y));",
        "\treturn sum;",
        "}"
    ].filter(line => line !== "").join("\n") + "\n";
};

Reactor3D.LIGHT_GLSL = Reactor3D.lightGlsl(false);

/**
 * Teach a compiled program about the map's lights: the world position of
 * every fragment, and the diffuse colour multiplied by ambient plus every
 * light in reach — before the texel, so `texel * base * (ambient + lights)`.
 */
/**
 * Pack compositor lights straight into the shared uniforms: no map, no
 * facades, no view culling. What a preview outside a MapScene needs — the
 * 3D database lights a model with the game's own shader this way. Lights
 * are placed by the scene packer's rule (x + 0.5, ground + height, y + 1),
 * with `groundY` absolute. An optional private uniform set lets retained
 * previews pack lights without changing another viewport. Returns how many
 * were packed; shared-uniform callers restore their previous state as needed.
 * `shadows`, when given, is `{ candidates: [], focus }` (focus a world point):
 * each light that may cast is added to `candidates` for `Shadows`.
 */
Reactor3D.packLightUniforms = function(lights, ambient, uniforms = this.lightUniforms(), shadows = null) {
    if (uniforms.rrLightGridEnabled) uniforms.rrLightGridEnabled.value = 0;
    // The map's light volume holds the map's lights, not these; nor does the map's glowing water light a preview.
    if (uniforms.rrVolumeOn) uniforms.rrVolumeOn.value = 0;
    if (uniforms.rrDynOn) uniforms.rrDynOn.value = 0;
    if (uniforms.rrWaterFarEdge) uniforms.rrWaterFarEdge.value = 0;
    const pos = uniforms.rrLightPos.value;
    const col = uniforms.rrLightColor.value;
    const aim = uniforms.rrLightAim.value;
    uniforms.rrLightShadow.value.fill(-1);
    const level = ambient && ambient.intensity !== undefined ? ambient.intensity : 1;
    const colour = ambient && ambient.colour !== undefined ? ambient.colour : 0xffffff;
    const shared = uniforms.rrAmbient.value;
    shared[0] = (((colour >> 16) & 255) / 255) * level;
    shared[1] = (((colour >> 8) & 255) / 255) * level;
    shared[2] = ((colour & 255) / 255) * level;
    let count = 0;
    for (const light of Array.isArray(lights) ? lights : []) {
        if (!light || !(light.radius > 0) || count >= this.SHADER_LIGHTS) continue;
        const spot = light.type === this.LIGHT_SPOT;
        const beam = light.type === this.LIGHT_BEAM;
        const x = light.x + 0.5;
        const y = (light.groundY || 0) + (light.height || 0);
        const z = light.y + 1;
        const rgb = light.colour === undefined ? 0xffffff : light.colour;
        const gain = (light.intensity === undefined ? 1 : light.intensity) * this.LIGHT_GAIN * this.VOLUME_LIGHT_GAIN;
        let ax = 0, ay = -1, az = 0, shape = -1;
        const sunDir = light.type === this.LIGHT_SUN
            ? (light.sunDir || this.sunDirection(-(light.yaw || 0), light.pitch, light.daylight === "fixed" ? null : this.daylight(ambient || null), light.daylight === "fixed")) : null;
        if (sunDir) { ax = sunDir[0]; ay = sunDir[1]; az = sunDir[2]; }
        if (spot || beam) {
            const yaw = ((light.yaw || 0) * Math.PI) / 180;
            const pitch = ((light.pitch || 0) * Math.PI) / 180;
            ax = Math.sin(yaw) * Math.cos(pitch);
            ay = Math.sin(pitch);
            az = Math.cos(yaw) * Math.cos(pitch);
            shape = beam
                ? (light.width === undefined ? this.DEFAULT_BEAM_WIDTH : light.width) * 0.5
                : Math.cos((Math.min(light.angle === undefined ? this.DEFAULT_CONE_ANGLE : light.angle, 178) * Math.PI) / 360);
        }
        const at = count * 4;
        pos[at] = x; pos[at + 1] = y; pos[at + 2] = z; pos[at + 3] = light.radius;
        col[at] = (((rgb >> 16) & 255) / 255) * gain;
        col[at + 1] = (((rgb >> 8) & 255) / 255) * gain;
        col[at + 2] = ((rgb & 255) / 255) * gain;
        col[at + 3] = light.type === this.LIGHT_SUN ? 3 : beam ? 2 : spot ? 1 : 0;
        aim[at] = ax; aim[at + 1] = ay; aim[at + 2] = az; aim[at + 3] = shape;
        if (shadows && shadows.seen) shadows.seen.push(light, count);
        if (shadows && shadows.candidates && light.shadow !== false) {
            const sun = light.type === this.LIGHT_SUN;
            const height = light.height || 0;
            const castReach = sun ? Math.hypot(light.radius, height) : light.radius;
            const focus = shadows.focus;
            shadows.candidates.push({
                index: count,
                id: light.id !== undefined && light.id !== null ? String(light.id) : "#" + count,
                x, y: y + Math.max(0, this.SHADOW_LIFT - height), z, radius: castReach,
                gap: focus ? Math.hypot(x - focus.x, z - focus.z) - light.radius : 0,
                lightY: y, spot: spot || beam, beam, sun, dir: sunDir, ax, ay, az, cosHalf: spot ? shape : -1,
                width: beam ? shape * 2 : 0,
                priorityRadius: sun ? castReach : light.radius,
                strength: (light.intensity === undefined ? 1 : light.intensity) * (((rgb >> 16) & 255) + ((rgb >> 8) & 255) + (rgb & 255)) / 765,
                carrier: light.carrier || null
            });
        }
        count++;
    }
    uniforms.rrLightCount.value = count;
    this.setKeyLight(uniforms, count);
    return count;
};

/** From above and a little from +x and +z, as the pieces' facing shade is lit, when no sun is packed. */
Reactor3D.KEY_LIGHT_DEFAULT = [0.35, 1, 0.3, 0];
/** The key light from the packed lights: the first sun's place, else the default direction. */
Reactor3D.setKeyLight = function(uniforms, count) {
    const key = uniforms.rrKeyLight && uniforms.rrKeyLight.value;
    if (!key) return;
    const pos = uniforms.rrLightPos.value, col = uniforms.rrLightColor.value;
    const aim = uniforms.rrLightAim && uniforms.rrLightAim.value;
    const tint = uniforms.rrKeyColor && uniforms.rrKeyColor.value;
    if (tint) tint.fill(0);
    for (let i = 0; i < count; i++) {
        if (col[i * 4 + 3] <= 2.5) continue;
        if (tint) { tint[0] = col[i * 4]; tint[1] = col[i * 4 + 1]; tint[2] = col[i * 4 + 2]; }
        // A sun is directional: the way toward it, as its aim holds it.
        if (aim && aim[i * 4 + 1] > 0) { key[0] = aim[i * 4]; key[1] = aim[i * 4 + 1]; key[2] = aim[i * 4 + 2]; key[3] = 0; return; }
        key[0] = pos[i * 4]; key[1] = pos[i * 4 + 1]; key[2] = pos[i * 4 + 2]; key[3] = 1; return;
    }
    key.set(this.KEY_LIGHT_DEFAULT);
};

/**
 * three.js skips a plain uniform whose value is what the program already
 * holds, but sends a uniform ARRAY every time a material is bound: every
 * lit material re-sent all the lights (three arrays of SHADER_LIGHTS vec4s,
 * the shadow tables) on every switch, most of a frame's CPU on a map of many
 * materials. Each program's number arrays get the same rule here: kept per
 * program (GL holds uniform values per program), compared with the last
 * values sent, sent only when they differ. Sampler arrays are left alone
 * (their texture units are handed out afresh each draw). Programs compiled
 * since the last call are taken on the next; call once a frame per renderer.
 */
/** The kill switch: false sends every array on every bind again, as three does. */
Reactor3D.uniformArrayCache = true;
/**
 * A cached array uniform's `setValue` (the uniform is `this`; what three's own
 * sends with and the last values sent are kept on it). One function for every
 * uniform of every program: a closure apiece ran hundreds of cold copies of
 * the compare, each boxing every number it read.
 */
Reactor3D.sendUniformArray = function(gl, v, textures) {
    // Only flat number arrays are compared (three also takes arrays of vectors, sent as they come).
    if (Reactor3D.uniformArrayCache !== false && v && typeof v.length === "number" && (ArrayBuffer.isView(v) || typeof v[0] === "number")) {
        if (v.__rrStamp > 0) {
            if (this.__rrStamp === v.__rrStamp && this.__rrRef === v) return;
            this.__rrStamp = v.__rrStamp;
            this.__rrRef = v;
            this.__rrSend(gl, v, textures);
            return;
        }
        const last = this.__rrLast;
        if (last && last.length === v.length) {
            // Each kind of array through a loop of its own: one loop reading all three kinds
            // read every number through the slow path, which makes a number object per read.
            if (v instanceof Float32Array ? Reactor3D.sameAsFloat32(last, v) : Array.isArray(v) ? Reactor3D.sameAsArray(last, v) : Reactor3D.sameAsOther(last, v)) return;
            last.set(v);
        } else this.__rrLast = v instanceof Float32Array ? new Float32Array(v) : Float64Array.from(v);
    } else this.__rrLast = null;
    this.__rrSend(gl, v, textures);
};
Reactor3D.sameAsFloat32 = function(last, v) { for (let i = 0; i < v.length; i++) if (last[i] !== v[i]) return false; return true; };
Reactor3D.sameAsArray = function(last, v) { for (let i = 0; i < v.length; i++) if (last[i] !== v[i]) return false; return true; };
Reactor3D.sameAsOther = function(last, v) { for (let i = 0; i < v.length; i++) if (last[i] !== v[i]) return false; return true; };
Reactor3D.CACHED_UNIFORM_TYPES = new Set([0x1406, 0x8B50, 0x8B51, 0x8B52, 0x1404, 0x8B53, 0x8B54, 0x8B55, 0x8B5A, 0x8B5B, 0x8B5C]);
Reactor3D.cacheUniformArrays = function(renderer, lazyOnly) {
    const programs = renderer && renderer.info && renderer.info.programs;
    if (!programs || renderer.__rrCachedPrograms === programs.length && programs.every(program => program.__rrArraysCached || program.__rrArraysLazy)) return;
    if (!lazyOnly) renderer.__rrCachedPrograms = programs.length;
    const wrap = uniform => {
        if (uniform.__rrCached || typeof uniform.setValue !== "function" || !this.CACHED_UNIFORM_TYPES.has(uniform.type)) return;
        uniform.__rrCached = true;
        uniform.__rrSend = uniform.setValue;
        uniform.__rrLast = null;
        uniform.setValue = Reactor3D.sendUniformArray;
    };
    const visit = list => { for (const uniform of list || []) { if (uniform.seq) visit(uniform.seq); else if (uniform.size !== undefined) wrap(uniform); } };
    for (const program of programs) {
        if (program.__rrArraysCached || program.__rrArraysLazy) continue;
        // Taken in when three first reads the program's uniforms (its first
        // draw), or when ShaderWarmup reads them between frames: reading them
        // here was a wait on the GPU process for every new program at once,
        // behind every upload and compile queued ahead (79 ms in one frame of
        // North Haven's arrival on the Radeon).
        if (this.lazyUniformArrays !== false && typeof program.getUniforms === "function" && !program.__rrUniformsRead) {
            program.__rrArraysLazy = true;
            const read = program.getUniforms;
            program.getUniforms = function() {
                const uniforms = read.apply(this, arguments);
                program.getUniforms = read;
                program.__rrUniformsRead = true;
                if (!program.__rrArraysCached) {
                    program.__rrArraysCached = true;
                    try { visit(uniforms && uniforms.seq); } catch (error) { /* a program that failed to link has none */ }
                    try { Reactor3D.PinnedSamplers.apply(uniforms, renderer); } catch (error) { /* left to three's own units */ }
                }
                return uniforms;
            };
            continue;
        }
        if (lazyOnly) continue;
        // A program still compiling on the driver's threads, or while another compile is in flight under lazy mode,
        // waits for a quiet frame so we never read uniforms synchronously during active shader compilation.
        if ((typeof program.isReady === "function" && !program.isReady())
            || (this.lazyUniformArrays !== false && Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.quiet && !Reactor3D.ShaderWarmup.quiet())) {
            renderer.__rrCachedPrograms = -1;
            continue;
        }
        program.__rrArraysCached = true;
        try {
            const uniforms = program.getUniforms();
            visit(uniforms && uniforms.seq);
            Reactor3D.PinnedSamplers.apply(uniforms, renderer);
        } catch (error) { /* a program that failed to link has none */ }
    }
};
/** False reads every linked program's uniforms as the draw begins (a wait on the GPU process per new program). */
Reactor3D.lazyUniformArrays = true;

/**
 * The scene's own textures (the shadow atlases, the light grid, the light volume's three, the dynamic atlas, the
 * far water) at texture units of their own, the top eight, in every lit program. three hands units out afresh at
 * each bind, in the order a program declares its samplers, after a skinned body's bones and morphs: the light
 * grid sat at unit 2 in a prop's program and at unit 7 in a layered body's, and each change of program between
 * the two bound the same eight textures over again. In the Reactor Room that was 300 texture binds a frame for
 * 139 draws (laptop, i5-1145G7 with Iris Xe through ANGLE, where each GL call costs the main thread a few
 * microseconds; 2026-11-08). Held at fixed units they stay bound from one program to the next; only a program's
 * own textures (its map, bones, layers, mirrors) move. A program with more samplers than fit below the eight
 * keeps three's units. `enabled = false` goes back to three's units everywhere, from the next bind.
 *
 * The eight sit at the top of the context's units, which number MAX_COMBINED_TEXTURE_IMAGE_UNITS (32 on most
 * desktops), not three's `capabilities.maxTextures`: that is the fragment stage's own limit (16), a count of
 * the samplers one stage may read, not a bound on unit numbers. Placed under 16, the eight left a skinned body
 * (bones, environment, four mirrors, surface, normal and its map: nine of its own) no room, so its program
 * kept three's units, bound the eight afresh at each draw, and had three warn "Trying to use 17 texture units"
 * at every draw of it: legal, since its fragment stage reads 16 and the vertex stage the bones.
 */
Reactor3D.textureUnitCount = function(renderer) {
    if (!renderer) return 0;
    if (renderer.__rrTextureUnits) return renderer.__rrTextureUnits;
    let units = 0;
    try {
        const gl = typeof renderer.getContext === "function" ? renderer.getContext() : null;
        units = gl ? Number(gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)) || 0 : 0;
    } catch (error) { units = 0; }
    if (!units) units = renderer.capabilities ? Number(renderer.capabilities.maxTextures) || 0 : 0;
    if (units) renderer.__rrTextureUnits = units;
    return units;
};
Reactor3D.PinnedSamplers = {
    enabled: true,
    NAMES: ["rrShadowAtlas", "rrShadowDynAtlas", "rrLightGrid", "rrVolumeStatic", "rrVolumeFlicker", "rrVolumePulse", "rrDynAtlas", "rrWaterFar"],
    SAMPLER_TYPES: new Set([0x8B5E, 0x8B5F, 0x8B60, 0x8B62, 0x8DC1, 0x8DC4, 0x8DC5, 0x8DCA, 0x8DCB, 0x8DCC, 0x8DCF, 0x8DD2, 0x8DD3, 0x8DD4, 0x8DD7]),
    /** Pins `uniforms`' (a program's WebGLUniforms) scene samplers; whether any were. Once per program. */
    apply(uniforms, renderer) {
        if (!this.enabled || !uniforms || !Array.isArray(uniforms.seq) || uniforms.__rrPinned !== undefined) return false;
        uniforms.__rrPinned = false;
        const max = Reactor3D.textureUnitCount(renderer);
        if (!(max >= this.NAMES.length * 2)) return false;
        const base = max - this.NAMES.length, pins = [];
        let units = 0;
        const count = list => {
            for (const u of list) {
                if (u.seq) { count(u.seq); continue; }
                if (!this.SAMPLER_TYPES.has(u.type)) continue;
                const k = u.size === undefined && list === uniforms.seq ? this.NAMES.indexOf(u.id) : -1;
                if (k >= 0) pins.push(u, base + k);
                else units += u.size === undefined ? 1 : u.size;
            }
        };
        count(uniforms.seq);
        // Three's own units run from 0 up to one under what it hands out; they must stay under the pinned ones.
        if (!pins.length || units > base) return false;
        for (let i = 0; i < pins.length; i += 2) {
            const u = pins[i], unit = pins[i + 1], set = u.setValue, fixed = () => unit;
            if (typeof set !== "function") continue;
            u.setValue = function(gl, v, textures) {
                if (!Reactor3D.PinnedSamplers.enabled) return set.call(this, gl, v, textures);
                const allocate = textures.allocateTextureUnit;
                textures.allocateTextureUnit = fixed;
                try { set.call(this, gl, v, textures); } finally { textures.allocateTextureUnit = allocate; }
            };
        }
        uniforms.__rrPinned = true;
        return true;
    }
};

/**
 * The scene's values in one uniform buffer (a WebGL2 uniform block). A lit
 * material carries the map's lights, shadow tables, light grid and volume,
 * the cutaway and the water volumes: about sixty uniforms of the scene's
 * beside a handful of its own, and three walks every one of them each time
 * a material is bound (three arrays of 32 lights compared number by number
 * in `sendUniformArray`), and sends each changed one to every program again,
 * since GL keeps uniform values per program. In a block they are packed
 * here into one buffer when `renderer.render` begins, uploaded only where
 * they changed, and every program reads that one buffer: a bind walks only
 * the material's own uniforms and its samplers. Samplers stay plain
 * uniforms (a block holds none).
 *
 * On since 20261105.16: in North Haven's square on the laptop, 8.3 -> 7.5 ms of main thread a frame and
 * 115 -> 126 fps, the frame the same as without it to the pixels that differ between two frames anyway (two
 * characters seemed to vanish when it was switched on: they were hidden while their programs compiled).
 * The checks below stay: the GLSL cannot be compiled outside the game,
 * and the runtime turns three's shader checks off, so a broken block would
 * draw nothing without a word. On, the first program to use the block on
 * each renderer is held against the layout packed here (the driver's own
 * offsets), and a program that fails to link turns it off again with the
 * reason in the console and in `failed`. `set(true)` turns it on and
 * recompiles the map's lit materials; the program key differs (KEY), so the
 * two kinds never share a program.
 *
 * What it does not cover: a material holding values of its own for these
 * names (the battle room's lights) keeps the loose uniforms, and so do the
 * single-draw passes (the quarter-size light, the volume's bake), which
 * bind once a frame anyway.
 */
Reactor3D.SceneUniformBlock = {
    enabled: true,
    /** Why the block turned itself off, or null. */
    failed: null,
    NAME: "RRScene",
    KEY: "|scene-block",
    /** A loose declaration of one of the block's names: type, name, array length. */
    DECLARATION: /\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(rr\w+)\s*(?:\[\s*(\d+)\s*\])?\s*;/g,
    TYPES: {
        float: { comps: 1, kind: "f" }, int: { comps: 1, kind: "i" }, uint: { comps: 1, kind: "u" },
        vec2: { comps: 2, kind: "f" }, vec3: { comps: 3, kind: "f" }, vec4: { comps: 4, kind: "f" }, mat4: { comps: 16, kind: "f" }
    },
    _layout: null,
    /** The renderer whose `render` is running (innermost), for values published from inside a draw (`touch`). */
    _current: null,

    /**
     * Every member: [name, GLSL type, array length (0 for none), the shared set it is read from].
     * The arrays first, then each vec3 with a scalar in its fourth place, so std140 pads little.
     * The types and lengths are the ones the loose declarations carry (lightGlsl, shadowGlsl,
     * LightGrid.gridGlsl, LightVolume.glsl, injectCutaway, WATER_VOLUME_GLSL); a declaration that
     * differs leaves its material on the loose uniforms (`rewrite`).
     */
    members() {
        const R = Reactor3D, n = R.SHADER_LIGHTS, slots = R.SHADOW_SLOTS || 8, volume = R.LightVolume;
        const flicker = volume ? volume.FLICKER_SLOTS : 4, pulse = volume ? volume.PULSE_SLOTS : 4;
        const water = R.WATER_VOLUME_MAX || 4;
        return [
            ["rrLightPos", "vec4", n, "light"],
            ["rrLightColor", "vec4", n, "light"],
            ["rrLightAim", "vec4", n, "light"],
            ["rrLightShadow", "float", n, "light"],
            ["rrShadowInfo", "vec4", slots, "light"],
            ["rrShadowPos", "vec4", slots, "light"],
            ["rrSunShadowMatrix", "mat4", 2, "light"],
            ["rrVolumeFlickerColor", "vec3", flicker, "light"],
            ["rrVolumePulseColor", "vec3", pulse, "light"],
            ["rrVolumePulseRadius", "float", pulse, "light"],
            ["rrCutFoci", "vec3", R.CUTAWAY_FOCI || 8, "cut"],
            ["rrOpenBox", "vec4", R.CUTAWAY_OPENINGS || 24, "cut"],
            ["rrOpenTop", "float", R.CUTAWAY_OPENINGS || 24, "cut"],
            ["rrWaterBox", "vec4", water, "water"],
            ["rrWaterLevel", "float", water, "water"],
            ["rrWaterFog", "vec4", water, "water"],
            ["rrKeyLight", "vec4", 0, "light"],
            ["rrShadowGrid", "vec4", 0, "light"],
            ["rrSunShadowInfo", "vec4", 0, "light"],
            ["rrSunShadowBand", "vec4", 0, "light"],
            ["rrSunShadowBias", "vec4", 0, "light"],
            ["rrSunShadowDir", "vec4", 0, "light"],
            ["rrSunShadowTexel", "vec4", 0, "light"],
            ["rrSunDynBounds", "vec4", 0, "light"],
            ["rrWaterFarMap", "vec4", 0, "light"],
            ["rrWaterFarBox", "vec4", 0, "light"],
            ["rrCutBox", "vec4", 0, "cut"],
            ["rrCutGround", "vec4", 0, "cut"],
            ["rrOpenAll", "vec4", 0, "cut"],
            ["rrAmbient", "vec3", 0, "light"], ["rrLightCount", "int", 0, "light"],
            ["rrKeyColor", "vec3", 0, "light"], ["rrShadowBias", "float", 0, "light"],
            ["rrLightGridOrigin", "vec3", 0, "light"], ["rrLightGridEnabled", "int", 0, "light"],
            ["rrVolumeOrigin", "vec3", 0, "light"], ["rrVolumeOn", "int", 0, "light"],
            ["rrVolumeInvSize", "vec3", 0, "light"], ["rrVolumeOffset", "float", 0, "light"],
            ["rrDynOrigin", "vec3", 0, "light"], ["rrDynVoxel", "float", 0, "light"],
            ["rrDynCells", "vec3", 0, "light"], ["rrDynOn", "int", 0, "light"],
            ["rrCutEye", "vec3", 0, "cut"], ["rrCutTop", "float", 0, "cut"],
            ["rrCutFocus", "vec3", 0, "cut"], ["rrCutRadius", "float", 0, "cut"],
            ["rrDynTiles", "vec2", 0, "light"], ["rrDynAtlasSize", "vec2", 0, "light"],
            ["rrSunShade", "float", 0, "light"],
            ["rrLightGridSpill", "uint", 0, "light"],
            ["rrLightCached", "uint", 0, "light"],
            ["rrLightAll", "uint", 0, "light"],
            ["rrLightDynamic", "uint", 0, "light"],
            ["rrWaterFarEdge", "float", 0, "light"],
            ["rrWaterSheen", "float", 0, "light"],
            ["rrVolumeMask", "int", 0, "light"],
            ["rrCutFocusCount", "int", 0, "cut"],
            ["rrOpenCount", "int", 0, "cut"],
            ["rrOpenFeet", "int", 0, "cut"],
            ["rrOpenLow", "float", 0, "cut"],
            ["rrCutBattle", "float", 0, "cut"],
            ["rrGhostWidth", "float", 0, "cut"],
            ["rrWaterCount", "int", 0, "water"]
        ];
    },

    /**
     * Where each member lies, by std140: a scalar on 4 bytes, a vec2 on 8, a
     * vec3 or vec4 on 16 (a vec3 leaves its fourth place to what follows), an
     * array element or a matrix column every 16 bytes whatever its size. In
     * 4-byte words. Built once, when first asked (every count is known by then).
     */
    layout() {
        if (this._layout) return this._layout;
        let at = 0;
        const members = [], byName = Object.create(null);
        for (const [name, type, count, set] of this.members()) {
            const t = this.TYPES[type];
            let align, size, stride = 0;
            if (count > 0 || type === "mat4") {
                stride = type === "mat4" ? 16 : 4;
                align = 4;
                size = stride * Math.max(count, 1);
            } else {
                align = t.comps === 3 ? 4 : t.comps;
                size = t.comps;
            }
            at = Math.ceil(at / align) * align;
            const member = { name, type, count, set, comps: t.comps, kind: t.kind, offset: at, stride };
            members.push(member);
            byName[name] = member;
            at += size;
        }
        const words = Math.ceil(at / 4) * 4;
        const buffer = new ArrayBuffer(words * 4);
        const glsl = "layout(std140) uniform " + this.NAME + " {\n"
            + members.map(m => "\thighp " + m.type + " " + m.name + (m.count ? "[" + m.count + "]" : "") + ";").join("\n") + "\n};\n";
        this._layout = { members, byName, words, bytes: words * 4, glsl,
            f32: new Float32Array(buffer), i32: new Int32Array(buffer), u32: new Uint32Array(buffer) };
        return this._layout;
    },

    /** The shared sets as they stand (none is made here). */
    sets() {
        const sets = this._sets || (this._sets = { light: null, cut: null, water: null });
        sets.light = Reactor3D._lightUniforms || null;
        sets.cut = Reactor3D._cutawayUniforms || null;
        sets.water = Reactor3D._waterVolumeUniforms || null;
        return sets;
    },

    /** One vector (or a lone matrix) from an array, a three vector, a Color or a Matrix4. */
    writeVector(f, at, v, comps) {
        if (v instanceof Float32Array) { for (let c = 0; c < comps && c < v.length; c++) f[at + c] = v[c]; }
        else if (typeof v[0] === "number" || ArrayBuffer.isView(v)) { for (let c = 0; c < comps && c < v.length; c++) f[at + c] = v[c]; }
        else if (v.elements) { for (let c = 0; c < comps; c++) f[at + c] = v.elements[c]; }
        else if (v.x !== undefined) { f[at] = v.x; if (comps > 1) f[at + 1] = v.y; if (comps > 2) f[at + 2] = v.z; if (comps > 3) f[at + 3] = v.w; }
        else if (v.r !== undefined) { f[at] = v.r; f[at + 1] = v.g; f[at + 2] = v.b; }
    },

    /**
     * Every member's value as the shared sets hold it now, into the layout's
     * buffer. Read from `.value` each time: a portrait swaps a value for its
     * own and back (reactor_speaker_face.js), and a preview packs its lights
     * into the shared set between the map's draws. A value missing from its
     * set keeps what was packed before, as GL keeps a uniform never sent.
     */
    pack() {
        const L = this.layout(), f = L.f32, i32 = L.i32, u32 = L.u32, sets = this.sets(), members = L.members;
        for (let k = 0; k < members.length; k++) {
            // Each member's uniform object, kept while its set is the same: a set gains names, never swaps one.
            const m = members[k], set = sets[m.set];
            let u = m.from === set ? m.u : null;
            if (!u) { u = m.u = set ? set[m.name] || null : null; m.from = set; }
            if (!u) continue;
            const v = u.value;
            // An array laid out as the block lays it (vec4s, matrices) goes across whole: a 32-light table was a
            // number at a time most of the pack's cost.
            if (m.count > 0 && m.comps === m.stride && v instanceof Float32Array) {
                const n = m.count * m.comps;
                f.set(v.length > n ? v.subarray(0, n) : v, m.offset);
                continue;
            }
            if (m.count === 0 && m.comps === 1) {
                // As WebGL converts what three hands it: a number for a float, ToInt32 and ToUint32 for the integers.
                if (m.kind === "f") f[m.offset] = +v;
                else if (m.kind === "i") i32[m.offset] = v | 0;
                else u32[m.offset] = v >>> 0;
                continue;
            }
            if (v === null || v === undefined) continue;
            if (m.count === 0) { this.writeVector(f, m.offset, v, m.comps); continue; }
            // Flat numbers, element e's components at e * stride: each kind of array through a loop of its own
            // (one loop reading both read every number through the slow path, as in sendUniformArray).
            if (v instanceof Float32Array) this.strideFloat32(f, m, v);
            else if (typeof v[0] === "number" || ArrayBuffer.isView(v)) this.strideOther(f, m, v);
            else {
                // One object per element (the water boxes are Vector4s).
                for (let e = 0; e < m.count && e < v.length; e++) if (v[e]) this.writeVector(f, m.offset + e * m.stride, v[e], m.comps);
            }
        }
        return L;
    },
    strideFloat32(f, m, v) {
        const comps = m.comps, stride = m.stride, length = v.length, count = m.count;
        for (let e = 0, src = 0; e < count && src < length; e++) {
            const at = m.offset + e * stride;
            for (let c = 0; c < comps && src < length; c++, src++) f[at + c] = v[src];
        }
    },
    strideOther(f, m, v) {
        const comps = m.comps, stride = m.stride, length = v.length, count = m.count;
        for (let e = 0, src = 0; e < count && src < length; e++) {
            const at = m.offset + e * stride;
            for (let c = 0; c < comps && src < length; c++, src++) f[at + c] = v[src];
        }
    },

    /** The program key's part: the block for a material that reads the shared values, when on. */
    programKey(material) {
        return this.wants(material) ? this.KEY : "";
    },
    wants(material) {
        // The battle room hands its materials lights of their own after they compile (reactor_battle_room.js).
        return !!(this.enabled && material && !material.__battleRoomLight);
    },

    /**
     * A shader with its loose declarations of the block's names taken out and
     * the block declared in their place, or null when a declaration differs
     * from the block's (its type or length): that material keeps the loose
     * uniforms. `found` lists the names taken out.
     */
    rewrite(source) {
        if (typeof source !== "string") return null;
        const L = this.layout(), found = [];
        let bad = false;
        const out = source.replace(this.DECLARATION, (all, type, name, size) => {
            const m = L.byName[name];
            if (!m) return all;
            if (type !== m.type || (size === undefined ? 0 : Number(size)) !== m.count) { bad = true; return all; }
            found.push(name);
            return "";
        });
        if (bad) return null;
        const declared = out.indexOf("uniform " + this.NAME + " {") >= 0;
        return { source: found.length && !declared ? L.glsl + out : out, found };
    },

    /**
     * Last in a lit material's onBeforeCompile (litMaterial): both stages read
     * the block. `shader.uniforms` keeps every shared value as it was: three
     * keeps a material's uniforms from its first compile of each key, and a
     * set without them, met again after the switch was turned off and on,
     * would leave the loose program unlit. The block program's own table
     * drops them instead (`strip`). Returns whether the block is used.
     */
    apply(material, shader, renderer) {
        if (!this.wants(material) || !shader || !shader.uniforms || !renderer || typeof renderer.getContext !== "function") return false;
        const vertex = this.rewrite(shader.vertexShader), fragment = this.rewrite(shader.fragmentShader);
        if (!vertex || !fragment || (!vertex.found.length && !fragment.found.length)) return false;
        // Only the shared values: a material holding one of its own keeps the loose uniforms.
        const L = this.layout(), sets = this.sets();
        for (const name of vertex.found.concat(fragment.found)) {
            const own = shader.uniforms[name], set = sets[L.byName[name].set];
            if (own !== undefined && (!set || own !== set[name])) return false;
        }
        if (!this.install(renderer)) return false;
        shader.vertexShader = vertex.source;
        shader.fragmentShader = fragment.source;
        return true;
    },

    /**
     * A renderer that draws the block: its `render` packs and binds first,
     * and every program it links from now on is watched (`watchProgram`).
     * The buffer is made and bound at once, since the program being compiled
     * now draws within this very render.
     */
    install(renderer) {
        if (renderer.__rrSceneBlock) return renderer.__rrSceneBlock;
        const gl = renderer.getContext();
        if (!gl || typeof gl.bindBufferBase !== "function") return null;
        const st = { buffer: null, last: null, point: -1, programs: null, verified: false, uploads: 0, prepares: 0, bound: 0 };
        renderer.__rrSceneBlock = st;
        const block = this, render = renderer.render;
        renderer.render = function() {
            const previous = block._current;
            block._current = this;
            if (!block._skip) {
                if (block._batched > 0 && st.buffer && st.point >= 0) {
                    const glNow = this.getContext();
                    if (glNow && typeof glNow.bindBufferBase === "function") glNow.bindBufferBase(glNow.UNIFORM_BUFFER, st.point, st.buffer);
                } else {
                    try { block.prepare(this); } catch (error) { block.fail("the upload failed: " + (error && error.message || error)); }
                }
            }
            try { return render.apply(this, arguments); } finally { block._current = previous; }
        };
        this.hookShadows();
        this.prepare(renderer);
        return st;
    },

    /** Skip `prepare()` around passes whose shaders never declare `RRScene` (shadow depth, LightVolume bakes, blur quads). */
    _skip: 0,
    skip(fn) {
        this._skip++;
        try { return fn(); } finally { this._skip--; }
    },

    /** Pack `RRScene` once across a multi-pass frame (`Reflections`, `Mirrors`, `Openings`, `MainPass`); `touch()` still re-packs if shadow tables change mid-frame. */
    _batched: 0,
    batch(renderer, fn) {
        if (!renderer || !renderer.__rrSceneBlock) return fn();
        try { this.prepare(renderer); } catch (error) { this.fail("the upload failed: " + (error && error.message || error)); }
        this._batched++;
        try { return fn(); } finally { this._batched--; }
    },

    /**
     * Pack, upload what changed, bind. At the start of each `render`: values
     * change between draws of the scene (a portrait, a preview, a capture
     * from a mirror's eye), never within one but for the shadow tables
     * (`touch`).
     */
    prepare(renderer) {
        const st = renderer && renderer.__rrSceneBlock;
        if (!st) return;
        const gl = renderer.getContext();
        if (!gl || (typeof gl.isContextLost === "function" && gl.isContextLost())) return;
        const programs = renderer.info && renderer.info.programs;
        if (programs && st.programs !== programs) {
            // three rebuilds its programs on a restored context, and the buffer went with the old one.
            if (st.programs) { st.buffer = null; st.verified = false; }
            st.programs = programs;
            this.hookPrograms(renderer, st, programs);
        }
        const L = this.pack(), now = L.i32;
        st.prepares++;
        if (!st.buffer) {
            st.point = Math.max(0, (gl.getParameter(gl.MAX_UNIFORM_BUFFER_BINDINGS) | 0) - 1);
            st.buffer = gl.createBuffer();
            gl.bindBufferBase(gl.UNIFORM_BUFFER, st.point, st.buffer);
            gl.bufferData(gl.UNIFORM_BUFFER, L.u32, gl.DYNAMIC_DRAW);
            st.last = new Int32Array(now);
            st.uploads++;
            return;
        }
        // The highest binding point: PIXI hands its own blocks points from the bottom (and forgets its
        // cache of this one in Viewport._resetPixi), three uses none here.
        gl.bindBufferBase(gl.UNIFORM_BUFFER, st.point, st.buffer);
        // Compared as bits, so a NaN is the same NaN; only the stretch that changed is sent.
        const last = st.last, words = now.length;
        let first = 0;
        while (first < words && now[first] === last[first]) first++;
        if (first === words) return;
        let end = words - 1;
        while (now[end] === last[end]) end--;
        gl.bufferSubData(gl.UNIFORM_BUFFER, first * 4, L.u32, first, end - first + 1);
        for (let k = first; k <= end; k++) last[k] = now[k];
        st.uploads++;
    },

    /** Shared values changed from inside a draw: sent before the draws after it read them. */
    touch() {
        if (!this._current) return;
        try { this.prepare(this._current); } catch (error) { this.fail("the upload failed: " + (error && error.message || error)); }
    },

    /**
     * The shadow rows are drawn from inside the frame's draw (the sentinel's
     * onBeforeRender), and the tables they publish are read by the draws after
     * it in that same render: three sent them at the next bind, the block
     * sends them as they are published.
     */
    hookShadows() {
        const shadows = Reactor3D.Shadows;
        if (!shadows || shadows.__rrSceneBlockHooked || typeof shadows._publish !== "function") return;
        shadows.__rrSceneBlockHooked = true;
        const publish = shadows._publish, block = this;
        shadows._publish = function() {
            const result = publish.apply(this, arguments);
            block.touch();
            return result;
        };
    },

    /** three's list of a renderer's programs: each one pushed from now on is watched before it draws. */
    hookPrograms(renderer, st, programs) {
        if (!programs || programs.__rrSceneBlockHook) return;
        for (let i = 0; i < programs.length; i++) this.watchProgram(renderer, st, programs[i]);
        const block = this, push = programs.push;
        Object.defineProperty(programs, "push", { configurable: true, writable: true, enumerable: false, value: function() {
            for (let i = 0; i < arguments.length; i++) block.watchProgram(renderer, st, arguments[i]);
            return push.apply(this, arguments);
        } });
        Object.defineProperty(programs, "__rrSceneBlockHook", { configurable: true, value: true, enumerable: false });
    },

    /**
     * A program with the block: on its first `getUniforms` (three's, before
     * its first draw, or ShaderWarmup's between frames) the block is pointed
     * at the buffer's binding and its members leave the program's table.
     */
    watchProgram(renderer, st, program) {
        if (!program || program.__rrSceneBlockWatched || typeof program.getUniforms !== "function") return;
        program.__rrSceneBlockWatched = true;
        if (typeof program.cacheKey !== "string" || program.cacheKey.indexOf(this.KEY) < 0) return;
        const block = this, read = program.getUniforms;
        const first = function() {
            const uniforms = read.apply(this, arguments);
            // Gone again after its first call (cacheUniformArrays may hand it back once more).
            if (program.getUniforms === first) program.getUniforms = read;
            if (!program.__rrSceneBlockBound) {
                program.__rrSceneBlockBound = true;
                try { block.bindProgram(renderer, st, program, uniforms); } catch (error) { block.fail("binding a program failed: " + (error && error.message || error)); }
            }
            return uniforms;
        };
        program.getUniforms = first;
    },

    bindProgram(renderer, st, program, uniforms) {
        const gl = renderer.getContext(), p = program.program;
        if (!gl || !p) return;
        this.strip(uniforms);
        const index = gl.getUniformBlockIndex(p, this.NAME);
        if (index === gl.INVALID_INDEX || index === 0xffffffff || index === -1) {
            if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
                const logs = [gl.getProgramInfoLog(p), program.vertexShader && gl.getShaderInfoLog(program.vertexShader),
                    program.fragmentShader && gl.getShaderInfoLog(program.fragmentShader)].filter(Boolean).join("\n");
                this.fail("a program with the block did not link (" + (program.name || "?") + "):\n" + logs);
            }
            return;
        }
        gl.uniformBlockBinding(p, index, st.point);
        st.bound++;
        if (!st.verified) {
            st.verified = true;
            const problem = this.verify(gl, p, index);
            if (problem) this.fail(problem);
        }
    },

    /** The block's members out of a program's own table: they have no location, and a bind would walk them for nothing. */
    strip(uniforms) {
        if (!uniforms || !Array.isArray(uniforms.seq)) return;
        const byName = this.layout().byName, seq = uniforms.seq;
        let kept = 0;
        for (let i = 0; i < seq.length; i++) {
            const u = seq[i];
            if (byName[u.id] && !u.addr) { if (uniforms.map) delete uniforms.map[u.id]; continue; }
            seq[kept++] = u;
        }
        seq.length = kept;
    },

    /** The driver's offsets against the packed layout, once a renderer: null when they agree. */
    verify(gl, p, index) {
        const L = this.layout();
        const size = gl.getActiveUniformBlockParameter(p, index, gl.UNIFORM_BLOCK_DATA_SIZE);
        if (size > L.bytes) return "the block takes " + size + " bytes and " + L.bytes + " are packed";
        const names = L.members.map(m => m.count ? m.name + "[0]" : m.name);
        const indices = gl.getUniformIndices(p, names) || [];
        const valid = [], which = [];
        for (let k = 0; k < indices.length; k++) if (indices[k] !== gl.INVALID_INDEX && indices[k] !== 0xffffffff) { valid.push(indices[k]); which.push(L.members[k]); }
        if (!valid.length) return null;
        const offsets = gl.getActiveUniforms(p, valid, gl.UNIFORM_OFFSET) || [];
        const strides = gl.getActiveUniforms(p, valid, gl.UNIFORM_ARRAY_STRIDE) || [];
        const wrong = [];
        for (let k = 0; k < which.length; k++) {
            const m = which[k];
            if (offsets[k] !== m.offset * 4 || (m.count > 0 && strides[k] !== m.stride * 4)) wrong.push(m.name + " at " + offsets[k] + "/" + strides[k] + ", packed at " + m.offset * 4 + "/" + m.stride * 4);
        }
        return wrong.length ? "the driver lays the block out otherwise: " + wrong.join("; ") : null;
    },

    /** Off again, with the reason: the map's lit materials go back to the loose uniforms. */
    fail(reason) {
        this.failed = String(reason);
        this.enabled = false;
        if (typeof console !== "undefined") console.warn("Reactor3D: the scene uniform block is off: " + this.failed);
        this.refresh();
    },

    /** On or off, and the map's lit materials recompiled to match. */
    set(on) {
        this.enabled = !!on;
        if (on) this.failed = null;
        this.refresh();
        return this.enabled;
    },
    refresh() {
        const viewport = Reactor3D._viewport, scene = viewport && typeof viewport.scene === "function" ? viewport.scene() : null;
        if (scene && Reactor3D.Shadows && typeof Reactor3D.Shadows.refreshMaterials === "function") Reactor3D.Shadows.refreshMaterials(scene);
    },

    /** PIXI caches which buffer it left on each binding point: this one is forgotten, so it binds its own again. */
    releaseTo(pixi, renderer) {
        const st = renderer && renderer.__rrSceneBlock, buffers = pixi && pixi.buffer;
        const bound = buffers && (buffers._boundBuffers || buffers._boundBufferBases); // PIXI 8.23 renamed the list
        if (st && st.point >= 0 && bound) bound[st.point] = null;
    },

    /** What a renderer's block has done: renders packed, uploads sent, programs bound. */
    stats(renderer) {
        const st = renderer && renderer.__rrSceneBlock;
        return st ? { prepares: st.prepares, uploads: st.uploads, bound: st.bound, point: st.point, bytes: this.layout().bytes, verified: st.verified } : null;
    }
};

/**
 * Where a vertex stands in the world, for three's own shaders: after `project_vertex`, into `name`. A mesh drawn once for
 * many places (Reactor3D.StillInstances) has each place in `instanceMatrix`, which `transformed` does not hold: without it
 * every shared prop was lit, cut and tinted by the lake as if it stood in the map's corner.
 */
Reactor3D.worldPositionGlsl = function(name) {
    return "#include <project_vertex>\n\t" + name + " = (modelMatrix * vec4(transformed, 1.0)).xyz;"
        + "\n#ifdef USE_INSTANCING\n\t" + name + " = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n#endif";
};

/** The world-space normal a lit material's fragment reads (`vRRWorldNormal`), declared once whoever asks first. */
Reactor3D.WORLD_NORMAL_VARYING = "#ifndef RR_WORLD_NORMAL\n#define RR_WORLD_NORMAL\nvarying vec3 vRRWorldNormal;\n#endif\n";
Reactor3D.injectWorldNormal = function(shader) {
    if (shader.vertexShader.indexOf("vRRWorldNormal = ") >= 0) return;
    shader.vertexShader = this.WORLD_NORMAL_VARYING + shader.vertexShader.replace(
        "#include <project_vertex>",
        [
            "#include <project_vertex>",
            "{",
            "#ifdef USE_SKINNING",
            "\tvec3 rrObjN = objectNormal;",
            "#else",
            "\tvec3 rrObjN = normal;",
            "#endif",
            "#ifdef USE_INSTANCING",
            "\trrObjN = mat3(instanceMatrix) * rrObjN;",
            "#endif",
            "\tvRRWorldNormal = normalize(mat3(modelMatrix) * rrObjN);",
            "}"
        ].join("\n")
    );
    if (shader.fragmentShader.indexOf("RR_WORLD_NORMAL") < 0) shader.fragmentShader = this.WORLD_NORMAL_VARYING + shader.fragmentShader;
};

/** Whether each light in the loop is weighed by a model's facing: on every tier but the weak one. */
Reactor3D.facesPerLight = function() {
    return this.tier() !== "weak";
};

/** Whether a material is lit by which way its faces point (a model's, see MODEL_FACING). */
Reactor3D.facesLight = function(material) {
    return !!(this.MODEL_FACING && material && material.__reactorModel && !material.__reactorSelfLit && !material.userData?.rrInspectionPbr);
};

/**
 * The GLSL that sets a model's facing before its light is asked for: its
 * normal, turned toward the eye (a double-sided leaf or cloth lights from the
 * side seen), bent by its normal map where it has one.
 */
Reactor3D.faceGlsl = function(normalMap, uv1) {
    return [
        // A mesh without normals lights as before. No branch: the normal map's derivatives need every pixel.
        "{",
        "\tfloat rrFL = dot(vRRWorldNormal, vRRWorldNormal);",
        "\tvec3 rrFN = rrFL > 1e-8 ? vRRWorldNormal * inversesqrt(rrFL) : vec3(0.0, 1.0, 0.0);",
        "\tif (dot(rrFN, cameraPosition - vRRWorldPos) < 0.0) rrFN = -rrFN;",
        normalMap ? (uv1 ? "\trrFN = rrPerturbNormal(vRRWorldPos, rrFN, texture2D(rrNormalMap, vRRUv1).xyz * 2.0 - 1.0, vRRUv1);"
            : "\trrFN = rrPerturbNormal(vRRWorldPos, rrFN, texture2D(rrNormalMap, vMapUv).xyz * 2.0 - 1.0, vMapUv);") : "",
        "\trrFaceN = rrFN;",
        "\trrFace = rrFL > 1e-8 ? 1.0 : 0.0;",
        "}"
    ].filter(Boolean).join("\n\t") + "\n\t";
};

/** Whether a model material's normal map rides the second coordinates (TEXCOORD_1, geometry attribute uv1). */
Reactor3D.normalOnUv1 = function(material) {
    const data = material && material.userData;
    return !!(data && data.rrNormalUv1 && data.rrNormalMap && data.rrNormalMap.isTexture);
};

/** The second coordinates handed to the fragment shader as vRRUv1 (three declares uv1 only when a map of its own uses it). */
Reactor3D.injectUv1 = function(shader) {
    if (shader.vertexShader.includes("varying vec2 vRRUv1;")) return;
    shader.vertexShader = "#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\nvarying vec2 vRRUv1;\n"
        + shader.vertexShader.replace(/}\s*$/, "\tvRRUv1 = uv1;\n}");
    shader.fragmentShader = "varying vec2 vRRUv1;\n" + shader.fragmentShader;
};

/** A normal map's normal on a surface with no tangents: the frame from the screen derivatives of place and uv. */
Reactor3D.PERTURB_NORMAL_GLSL = [
    "uniform sampler2D rrNormalMap;",
    "uniform vec2 rrNormalScale;",
    "vec3 rrPerturbNormal(vec3 pos, vec3 n, vec3 m, vec2 uv) {",
    "\tvec3 q0 = dFdx(pos), q1 = dFdy(pos);",
    "\tvec2 st0 = dFdx(uv), st1 = dFdy(uv);",
    "\tvec3 q1p = cross(q1, n), q0p = cross(n, q0);",
    "\tvec3 t = q1p * st0.x + q0p * st1.x, b = q1p * st0.y + q0p * st1.y;",
    "\tfloat det = max(dot(t, t), dot(b, b));",
    "\tfloat k = det == 0.0 ? 0.0 : inversesqrt(det);",
    "\tm.xy *= rrNormalScale;",
    "\treturn normalize(t * (m.x * k) + b * (m.y * k) + n * m.z);",
    "}"
].join("\n") + "\n";

/** Local light moments at vertices: all packed lights count, with no shadow or pixel light loop. */
Reactor3D.injectVertexFacing = function(shader) {
    if (shader.vertexShader.includes("varying vec4 vRRFaceLight;")) return;
    const declarations = [
        "uniform int rrLightCount;",
        "uniform vec4 rrLightPos[" + this.SHADER_LIGHTS + "];",
        "uniform vec4 rrLightColor[" + this.SHADER_LIGHTS + "];",
        "uniform vec4 rrLightAim[" + this.SHADER_LIGHTS + "];",
        "varying vec4 vRRFaceLight;",
        "vec4 rrVertexFaceLight(vec3 p) {",
        "\tvec4 sum = vec4(0.0);",
        "\tif (rrLightCount <= 0) return sum;",
        "\tfor (int i = 0; i < " + this.SHADER_LIGHTS + "; i++) {",
        "\t\tif (i >= rrLightCount) break;",
        "\t\tvec4 lp = rrLightPos[i], lc = rrLightColor[i];",
        "\t\tvec3 d = p - lp.xyz;",
        "\t\tfloat fall, dist = 0.0;",
        "\t\tvec3 toward;",
        "\t\tif (lc.w > 2.5) {",
        "\t\t\tfall = smoothstep(lp.w, lp.w * 0.6, length(d.xz));",
        "\t\t\ttoward = rrLightAim[i].xyz;",
        "\t\t} else {",
        "\t\t\tfloat rMax = max(lp.w, 0.001);",
        "\t\t\tif (max(max(abs(d.x), abs(d.y)), abs(d.z)) >= rMax) continue;",
        "\t\t\tfloat d2 = dot(d, d);",
        "\t\t\tif (d2 >= rMax * rMax) continue;",
        "\t\t\tdist = sqrt(d2);",
        "\t\t\tfall = max(0.0, 1.0 - dist / rMax); fall *= fall;",
        "\t\t\tvec4 aim = rrLightAim[i];",
        "\t\t\tif (lc.w > 1.5) {",
        "\t\t\t\tfloat along = dot(d, aim.xyz);",
        "\t\t\t\tif (along < 0.0 || along > lp.w) continue;",
        "\t\t\t\tfall = smoothstep(aim.w, aim.w * 0.35, length(d - aim.xyz * along)) * sqrt(max(0.0, 1.0 - along / max(lp.w, 0.001)));",
        "\t\t\t} else if (lc.w > 0.5) {",
        "\t\t\t\tfloat cone = dot(d / max(dist, 0.0001), aim.xyz);",
        "\t\t\t\tfall *= smoothstep(aim.w, mix(aim.w, 1.0, 0.35), cone);",
        "\t\t\t}",
        "\t\t\ttoward = -d;",
        "\t\t}",
        "\t\tfloat energy = dot(lc.rgb, vec3(0.333)) * fall;",
        "\t\tsum.xyz += toward * inversesqrt(max(dot(toward, toward), 1e-8)) * energy;",
        "\t\tsum.w += energy;",
        "\t}",
        "\treturn sum;",
        "}"
    ].join("\n") + "\n";
    shader.vertexShader = declarations + shader.vertexShader.replace(/}\s*$/, "\tvRRFaceLight = rrVertexFaceLight(vRRWorldPos);\n}");
};

Reactor3D.injectLightShader = function(shader, renderer, material) {
    const uniforms = this.lightUniforms();
    this.LightGrid.ensure(uniforms);
    if (this.LightVolume) this.LightVolume.uniforms();
    for (const key of Object.keys(uniforms)) shader.uniforms[key] = uniforms[key];
    // The colour pictures' mip bias while the view draws smaller than the screen (Reactor3D.MipBias).
    if (this.MipBias) shader.uniforms.rrMipBias = this.MipBias.uniform;
    // After projection, where `transformed` is final: skinned, billboarded,
    // or plain. (Anchored on the include, which every three material has;
    // the billboard's own patch keeps the include inside its replacement.)
    shader.vertexShader = "varying vec3 vRRWorldPos;\n"
        + shader.vertexShader.replace(
            "#include <project_vertex>",
            this.worldPositionGlsl("vRRWorldPos")
        );
    // Only the renderer that owns the maps takes the shadow variant. The
    // editor draws the same lit materials from several renderers - the map
    // view, the 3D database preview, the model pickers - and a depth cube
    // belongs to the context that rendered it: another renderer handed the
    // same texture object uploads it afresh as an empty colour cube, which a
    // shadow sampler cannot be bound to, and every draw there is dropped.
    const shadows = this.Shadows.appliesTo(renderer);
    const feat = this.mapShaderFeatures(material);
    let glsl = shadows ? this.lightGlsl(true, this.Shadows.quality().taps, feat.sunOnlyShadow) : this.LIGHT_GLSL;
    if (feat.lightGrid || feat.lightVolume) glsl = this.LightGrid.gridGlsl(glsl);
    if (feat.lightVolume && this.LightVolume) glsl = this.LightVolume.glsl(glsl);
    // The light term multiplies the colour AFTER every discard (the alpha
    // test, the zero-alpha skip, dissolve, the cutaway), not where the colour
    // is first set: a fragment about to be thrown away never pays for the
    // light loop. The product is the same, taken in another order. A
    // self-lit material (a Glow) skips the loop outright: its term is 1.
    // A model: lit by which way its faces point (and its normal map, where it has one beside its picture).
    const faces = this.facesLight(material);
    // A normal map on the second coordinates (rrNormalUv1, a cloth's tile) needs no picture beside it.
    const normalUv1 = faces && Reactor3D.normalOnUv1(material);
    const normalMap = faces && !!(material.userData && material.userData.rrNormalMap && material.userData.rrNormalMap.isTexture) && (!!material.map || normalUv1);
    let face = "", faceDecl = "";
    // A building's pieces take a casting sun on the side turned to it only (SUN_FACING): flat walls and roofs. Not
    // the terrain, foliage or water: a hillside's triangles straddle the turn and cut it into teeth (2026-11-07).
    if (material.__reactorPieces && !material.__reactorRock && this.SUN_FACING > 0) faceDecl += "#define RR_SUN_FACING\n";
    if (faces) {
        this.injectWorldNormal(shader);
        if (feat.needVertexFace !== false) {
            this.injectVertexFacing(shader);
            faceDecl += "#define RR_VERTEX_FACE\n";
        }
        if (shadows && this.SUN_SHADOW_SMOOTH_BACK !== false) faceDecl += "#define RR_SUN_SMOOTH_BACK\n";
        face = this.faceGlsl(normalMap, normalUv1);
        if (shadows && this.SUN_SHADOW_SMOOTH_BACK !== false) face += "rrSunSmoothN = rrFaceN;\n\t";
        if (normalMap && normalUv1) this.injectUv1(shader);
        // On the weak tier the loop does not weigh each light: the whole light takes the direct light's and the
        // sky's share of the facing (rrFaceShare), as a model lit in the quarter-size pass does.
        if (!this.facesPerLight()) face += "float rrFaceKeep = rrFace;\n\trrFace = 0.0;\n\t";
        if (normalMap) {
            faceDecl += this.PERTURB_NORMAL_GLSL;
            shader.uniforms.rrNormalMap = { value: material.userData.rrNormalMap };
            shader.uniforms.rrNormalScale = { value: material.userData.rrNormalScale || new THREE.Vector2(1, 1) };
        }
    }
    if (this.lateLighting !== false && shader.fragmentShader.indexOf("#include <alphahash_fragment>") >= 0
        && shader.fragmentShader.indexOf("vec4 diffuseColor = vec4( diffuse, opacity );") >= 0) {
        shader.fragmentShader = faceDecl + glsl + shader.fragmentShader.replace(
            "#include <alphahash_fragment>",
            "#include <alphahash_fragment>\n\t" + face + "if (rrSelfLit < 1.0) diffuseColor.rgb *= mix(rrLight(vRRWorldPos), vec3(1.0), rrSelfLit);\n\t"
                + (faces && !this.facesPerLight() ? "if (rrFaceKeep > 0.0 && rrSelfLit < 1.0) diffuseColor.rgb *= rrFaceShare(rrFaceN);\n\t" : "") + this.LIT_MARK
        );
        return;
    }
    shader.fragmentShader = faceDecl + glsl + shader.fragmentShader.replace(
        "vec4 diffuseColor = vec4( diffuse, opacity );",
        face + "vec3 rrLightTerm = mix(rrLight(vRRWorldPos), vec3(1.0), rrSelfLit);\n\t"
            + (faces && !this.facesPerLight() ? "if (rrFaceKeep > 0.0) rrLightTerm *= rrFaceShare(rrFaceN);\n\t" : "") + "vec4 diffuseColor = vec4( diffuse * rrLightTerm, opacity );"
    );
};
/** Where the lit colour is final, for what blends over it (see injectBlendColor). */
Reactor3D.LIT_MARK = "/* rr:lit */";
/** The kill switch: false lights the colour where it is first set, before the discards. */
Reactor3D.lateLighting = true;

/**
 * A blend colour on a lit material, the way a sprite's colour filter blends
 * one over its pixels: a damage flash, an animation's flash on its targets,
 * the red of a collapse. `material.userData.rrBlend.value` is {x,y,z,w} in
 * 0..1 (w the strength), created here or by whoever sets it first; a plain
 * object so a material cloned through JSON still owns one the shader reads.
 */
Reactor3D.injectBlendColor = function(material, shader) {
    if (!material || !shader) return;
    material.userData = material.userData || {};
    const blend = material.userData.rrBlend || (material.userData.rrBlend = { value: { x: 0, y: 0, z: 0, w: 0 } });
    shader.uniforms.rrBlend = blend;
    if (shader.fragmentShader.indexOf("uniform vec4 rrBlend;") >= 0) return;
    // Over a colour lit late (injectLightShader), after the light: the flash
    // stays unlit, and takes the vertex colour as it did when mixed before it.
    if (shader.fragmentShader.indexOf(Reactor3D.LIT_MARK) >= 0) {
        shader.fragmentShader = "uniform vec4 rrBlend;\n" + shader.fragmentShader.replace(Reactor3D.LIT_MARK, [
            Reactor3D.LIT_MARK,
            "if (rrBlend.a > 0.0) {",
            "\tvec3 rrBlendRgb = rrBlend.rgb;",
            "\t#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )",
            "\t\trrBlendRgb *= vColor.rgb;",
            "\t#endif",
            "\tdiffuseColor.rgb = mix(diffuseColor.rgb, rrBlendRgb, rrBlend.a);",
            "}"
        ].join("\n\t"));
        return;
    }
    shader.fragmentShader = "uniform vec4 rrBlend;\n" + shader.fragmentShader.replace(
        "#include <map_fragment>",
        "#include <map_fragment>\n\tdiffuseColor.rgb = mix(diffuseColor.rgb, rrBlend.rgb, rrBlend.a);"
    );
};

/**
 * A dissolve threshold on a lit material: pixels whose world height lies
 * below `material.userData.rrDissolve.value` are discarded, so a model can
 * be eaten from the feet up while shards stream off it (an Ash or Ember
 * collapse in a battle room). A plain {value} object in userData, as the
 * blend colour is, so a cloned material owns one and the shader reads it.
 */
/**
 * The cutaway: what a player inside a building must not have in the way.
 * Two cuts, both in the pieces' fragment shader so a merged wall mesh
 * needs no splitting: everything above `rrCutTop` (the storey the player
 * stands in, so the roof and the floors above go), and everything inside
 * a tube of `rrCutRadius` around the line from the eye to the player, so
 * a wall the camera looks through is opened where it hides the party.
 * One set of values for every piece material, written once a frame by
 * `updateCutaway`; 1e9 and 0 mean no cut, which is what the editor shows.
 */
/**
 * How character visibility behind solid scenery is handled during 3D gameplay:
 *   - "silhouette": Spring-Arm camera collision in third-person + stencil-masked X-Ray character silhouette
 *                   behind obstacles (leaves walls, pillars, trees, and props 100% solid and intact).
 *   - "cutaway":    Legacy sight-line hole/dither cutout through models and walls.
 */
Reactor3D.OCCLUSION_STYLE = "silhouette";

Reactor3D.cutawayUniforms = function() {
    if (!this._cutawayUniforms) {
        this._cutawayUniforms = {
            rrCutTop: { value: 1e9 },
            rrCutEye: { value: [0, 0, 0] },
            rrCutFocus: { value: [0, 0, 0] },
            // Everyone a wall must not hide: the player, the followers, the nearest events; x, y, z each.
            rrCutFoci: { value: new Float32Array(3 * Reactor3D.CUTAWAY_FOCI) },
            rrCutFocusCount: { value: 0 },
            rrCutRadius: { value: 0 },
            // 1 while a battle runs on the map: only then is a character's own model a body the fades pass by.
            rrCutBattle: { value: 0 },
            // The footprint the top cut reaches: x0, z0, x1, z1 in world tiles.
            rrCutBox: { value: [0, 0, 0, 0] },
            // Optional terrain-following roof cut (editor "Open Roof"): [1/W, 1/H, minY, spanY]; spanY <= 0 is off.
            rrCutGround: { value: [0, 0, 0, 0] },
            rrCutGroundTex: { value: typeof THREE !== "undefined" && THREE.DataTexture ? (() => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); t.needsUpdate = true; return t; })() : null },
            // Half the width of the see-through corridor: the party's own width and a little.
            rrGhostWidth: { value: Reactor3D.GHOST_WIDTH },
            // A battle's ground nothing may hide (reactor_fight_tactical.js): its box in world tiles
            // (x0, z0, x1, z1; empty is off), the ground it lies on and the height a wall keeps over it.
            rrFightBox: { value: [0, 0, 0, 0] },
            rrFightLevel: { value: [0, 0] },
            // What a Tactical battle has opened to show its units: boxes of the map in world tiles (x0, z0, x1, z1
            // each) and the height everything built inside each is cut away above. A count of 0 opens nothing.
            // `rrOpenAll` is the one box they all lie in and `rrOpenLow` the lowest of the heights: a piece
            // outside the one or under the other asks about no box at all. The first `rrOpenFeet` boxes are the
            // buildings' footprints and every other box lies inside one of them: a piece in no footprint asks
            // about none of the rest.
            rrOpenBox: { value: new Float32Array(4 * Reactor3D.CUTAWAY_OPENINGS) },
            rrOpenTop: { value: new Float32Array(Reactor3D.CUTAWAY_OPENINGS) },
            rrOpenCount: { value: 0 },
            rrOpenFeet: { value: 0 },
            rrOpenAll: { value: [-1e9, -1e9, 1e9, 1e9] },
            rrOpenLow: { value: -1e9 }
        };
    }
    return this._cutawayUniforms;
};
/**
 * How many boxes a battle's openings may be made of (a house is its footprint and each run of wall cut low). A
 * piece asks only as many as are in use, and none outside `rrOpenAll` or under `rrOpenLow`.
 */
Reactor3D.CUTAWAY_OPENINGS = 24;

/**
 * Half the width of the see-through corridor at the party: the body and a
 * little. The corridor narrows to nothing at the camera, so it holds only
 * what the party is hidden behind; a wall beside the line, however near
 * the party, is not in it.
 */
Reactor3D.GHOST_WIDTH = 0.6;

/** How many characters the see-through corridor follows at once. */
Reactor3D.CUTAWAY_FOCI = 8;
/** How far from the player, in tiles, an event is still kept in sight through a wall. */
Reactor3D.CUTAWAY_COMPANY_REACH = 12;
/** How far below the player, in tiles, an event is no longer kept in sight: under the floor or the roof the player stands on. */
Reactor3D.CUTAWAY_COMPANY_BELOW = 3;

Reactor3D.injectCutaway = function(material, shader) {
    // Pieces take both cuts; a placed model (a tree in front of the door)
    // only thins in the sight line, since it has no storey to cut above.
    if (!material || !shader || !(material.__reactorPieces || material.__reactorModel) || shader.fragmentShader.indexOf("vRRWorldPos") < 0) return;
    const shared = this.cutawayUniforms();
    for (const name of Object.keys(shared)) shader.uniforms[name] = shared[name];
    if (shader.fragmentShader.indexOf("uniform float rrCutTop;") >= 0) return;
    shader.uniforms.rrGhost = { value: material.__reactorGhost ? 1 : 0 };
    // Scenery in the way of a Tactical battle's units (a tree, a prop) is cut off at a height, whole above it and
    // gone over it: one height per material, a model's materials being its own. A unit's own model never is.
    material.userData = material.userData || {};
    shader.uniforms.rrFightStump = material.userData.rrFightStump || (material.userData.rrFightStump = { value: 1e9 });
    // A character's own model (who fights, who walks with the player, who stands by) fades neither in the sight line
    // nor over a battle's ground: characters are not cover, and one cut part-way showed the inside of its model.
    shader.uniforms.rrCutBody = material.userData.rrCutBody || (material.userData.rrCutBody = { value: 0 });
    const openings = Reactor3D.CUTAWAY_OPENINGS;
    shader.fragmentShader = "uniform float rrFightStump;\nuniform float rrCutBody;\nuniform float rrCutBattle;\nuniform float rrCutTop;\nuniform vec3 rrCutEye;\nuniform vec3 rrCutFocus;\nuniform float rrCutRadius;\nuniform vec4 rrCutBox;\nuniform vec4 rrCutGround;\nuniform sampler2D rrCutGroundTex;\nuniform float rrGhost;\nuniform float rrGhostWidth;\nuniform vec3 rrCutFoci[" + Reactor3D.CUTAWAY_FOCI + "];\nuniform int rrCutFocusCount;\n"
        + (material.__reactorPieces ? "uniform vec4 rrOpenBox[" + openings + "];\nuniform float rrOpenTop[" + openings + "];\nuniform int rrOpenCount;\nuniform int rrOpenFeet;\nuniform vec4 rrOpenAll;\nuniform float rrOpenLow;\n" : "") + shader.fragmentShader.replace(
        "#include <map_fragment>",
        [
            material.__reactorPieces ? "if (vRRWorldPos.x >= rrCutBox.x && vRRWorldPos.z >= rrCutBox.y && vRRWorldPos.x <= rrCutBox.z && vRRWorldPos.z <= rrCutBox.w) { float rrCutLim = rrCutTop; if (rrCutGround.w > 0.0) { vec2 rrCg = texture2D(rrCutGroundTex, clamp(vRRWorldPos.xz * rrCutGround.xy, 0.0, 1.0)).rg; rrCutLim += rrCutGround.z + (rrCg.r + rrCg.g / 255.0) * rrCutGround.w; } if (vRRWorldPos.y > rrCutLim) discard; }" : "",
            // A wall in the way is seen through, not cut: the columns of pieces
            // within a corridor the party's width from the camera to the
            // player, where the sight line at that column is low enough to
            // pass through a storey standing there, leave the solid pass and
            // are drawn by the translucent ghost pass instead (the same chunk
            // again with `rrGhost`), so the wall is still there to see. A
            // wall beside the party is not in the way, however near. Never a
            // floor. A placed model fades in the sight line with an ordered
            // dither, which needs no blending.
            // One corridor per character the wall must not hide: the player,
            // the followers and the nearest events (rrCutFoci).
            material.__reactorPieces ? [
                "bool rrInWay = false;",
                // Nothing walked on is in the way: a ramp or floor seen between the eye and the feet
                // was ghosted, a hole in the ground at the party's feet. Its facing from the screen.
                "vec3 rrFaceN = normalize(cross(dFdx(vRRWorldPos), dFdy(vRRWorldPos)));",
                "if (rrCutRadius > 0.0) {",
                "\tfor (int rrI = 0; rrI < " + Reactor3D.CUTAWAY_FOCI + "; rrI++) {",
                "\t\tif (rrI >= rrCutFocusCount) break;",
                "\t\tvec3 rrF = rrCutFoci[rrI];",
                "\t\tif (vRRWorldPos.y <= rrF.y - 1.4) continue;",
                // Ground about the character's own height (it faces up) is walked on, never in the way.
                "\t\tif (abs(rrFaceN.y) >= 0.55 && vRRWorldPos.y <= rrF.y + 0.5) continue;",
                "\t\tvec2 rrSight2 = rrF.xz - rrCutEye.xz;",
                "\t\tfloat rrSight2Length = length(rrSight2);",
                "\t\tif (rrSight2Length <= 0.001) continue;",
                "\t\tvec2 rrSight2Dir = rrSight2 / rrSight2Length;",
                "\t\tvec2 rrToHere2 = vRRWorldPos.xz - rrCutEye.xz;",
                "\t\tfloat rrAlong2 = dot(rrToHere2, rrSight2Dir);",
                "\t\tif (rrAlong2 <= 0.0 || rrAlong2 >= rrSight2Length - 0.3) continue;",
                "\t\tfloat rrOff2 = length(rrToHere2 - rrSight2Dir * rrAlong2);",
                "\t\tfloat rrLineY = rrCutEye.y + (rrF.y - rrCutEye.y) * (rrAlong2 / rrSight2Length);",
                "\t\tif (rrOff2 < rrGhostWidth * (rrAlong2 / rrSight2Length) && rrLineY - 1.0 < rrF.y + 3.5) { rrInWay = true; break; }",
                "\t}",
                "}",
                // What a Tactical battle has opened is cut at a level, whole under it and gone over it: the storey
                // above its floor over a house, a wall in the way down to its foot. A face is asked a hair inside
                // the cell it belongs to, so a wall's own face on a box's edge goes with its wall. What lies under
                // the lowest cut, or outside the one box everything open lies in, asks about no box: a floor, the
                // rest of the map. The buildings' footprints are asked first, and the walls cut low only by what
                // lies in one: a building that is not open asks about a handful of boxes, not all of them.
                "if (rrOpenCount > 0 && vRRWorldPos.y > rrOpenLow) {",
                "\tvec2 rrOpenAt = vRRWorldPos.xz - rrFaceN.xz * 0.02;",
                "\tif (rrOpenAt.x >= rrOpenAll.x && rrOpenAt.y >= rrOpenAll.y && rrOpenAt.x <= rrOpenAll.z && rrOpenAt.y <= rrOpenAll.w) {",
                "\t\tfloat rrOpenCut = 1e9;",
                "\t\tfor (int rrJ = 0; rrJ < " + openings + "; rrJ++) {",
                "\t\t\tif (rrJ >= rrOpenFeet) break;",
                "\t\t\tvec4 rrOpen = rrOpenBox[rrJ];",
                "\t\t\tif (rrOpenAt.x >= rrOpen.x && rrOpenAt.y >= rrOpen.y && rrOpenAt.x <= rrOpen.z && rrOpenAt.y <= rrOpen.w) rrOpenCut = min(rrOpenCut, rrOpenTop[rrJ]);",
                "\t\t}",
                "\t\tif (rrOpenCut < 1e8) {",
                "\t\t\tfor (int rrJ = 0; rrJ < " + openings + "; rrJ++) {",
                "\t\t\t\tif (rrJ >= rrOpenCount) break;",
                "\t\t\t\tif (rrJ < rrOpenFeet) continue;",
                "\t\t\t\tvec4 rrOpen = rrOpenBox[rrJ];",
                "\t\t\t\tif (rrOpenAt.x >= rrOpen.x && rrOpenAt.y >= rrOpen.y && rrOpenAt.x <= rrOpen.z && rrOpenAt.y <= rrOpen.w) rrOpenCut = min(rrOpenCut, rrOpenTop[rrJ]);",
                "\t\t\t}",
                "\t\t\tif (vRRWorldPos.y > rrOpenCut) discard;",
                "\t\t}",
                "\t}",
                "}",
                "if (rrGhost > 0.5) { if (!rrInWay) discard; } else if (rrInWay) discard;"
            ].join("\n\t")
                // Scenery in the way of a battle's units is cut off above its foot; a body never is.
                : "if (rrCutBody < 0.5 && vRRWorldPos.y > rrFightStump) discard;",
            "if (rrCutRadius > 0.0 && rrCutBody < 0.5 && vRRWorldPos.y > rrCutFocus.y - 0.85) {",
            material.__reactorPieces ? "\tif (false) {" : "\tvec3 rrModelFaceN = normalize(cross(dFdx(vRRWorldPos), dFdy(vRRWorldPos)));\n\tif (!(abs(rrModelFaceN.y) >= 0.55 && vRRWorldPos.y <= rrCutFocus.y + 0.5)) {",
            "\tvec3 rrSight = rrCutFocus - rrCutEye;",
            "\tfloat rrSightLength = length(rrSight);",
            "\tif (rrSightLength > 0.001) {",
            "\t\tvec3 rrSightDir = rrSight / rrSightLength;",
            "\t\tvec3 rrToHere = vRRWorldPos - rrCutEye;",
            "\t\tfloat rrAlong = dot(rrToHere, rrSightDir);",
            // A model stops well short of the party: the party's own models
            // stand around the focus and must never thin. In a battle (party
            // marked as bodies), stop closer without shifting rrCutFocus.y
            // downward into the floor or roof underneath the character.
            "\t\tfloat rrStop = rrCutBattle > 0.5 ? " + (Reactor3D.CUTAWAY_BATTLE_ROOM || 0.6).toFixed(1) + " : " + (Reactor3D.CUTAWAY_PARTY_ROOM || 3.5).toFixed(1) + ";",
            "\t\tfloat rrLineY = rrCutEye.y + rrSightDir.y * rrAlong;",
            "\t\tif (rrAlong > 0.0 && rrAlong < rrSightLength - rrStop && vRRWorldPos.y >= rrLineY - 0.6) {",
            "\t\t\tfloat rrOff = length(rrToHere - rrSightDir * rrAlong);",
            "\t\t\tfloat rrThin = (1.0 - smoothstep(rrCutRadius * 0.6, rrCutRadius, rrOff)) * 0.92;",
            "\t\t\tif (rrThin > 0.0) {",
            "\t\t\t\tvec2 rrPx = floor(gl_FragCoord.xy);",
            "\t\t\t\tfloat rrA = mod(rrPx.x, 2.0), rrB = mod(rrPx.y, 2.0);",
            "\t\t\t\tfloat rrC = mod(floor(rrPx.x * 0.5), 2.0), rrD = mod(floor(rrPx.y * 0.5), 2.0);",
            "\t\t\t\tfloat rrBayer = (4.0 * (2.0 * rrA + rrB * (3.0 - 4.0 * rrA)) + (2.0 * rrC + rrD * (3.0 - 4.0 * rrC)) + 0.5) / 16.0;",
            "\t\t\t\tif (rrBayer < rrThin) discard;",
            "\t\t\t}",
            "\t\t}",
            "\t}",
            "\t}",
            "}",
            "#include <map_fragment>",
            ""
        ].join("\n\t")
    );
};

/**
 * What stands over a character's head on its cell — a roof, a floor above —
 * as the footprint the cut should reach: the building it belongs to, or
 * a stretch of map around the cell for pieces laid by hand. Null in the open.
 */
Reactor3D.pieceCoverAt = function(mapData, wx, wz, near) {
    const index = this.pieceIndex(mapData);
    if (!index) return null;
    const x = Math.floor(wx), y = Math.floor(wz);
    const stack = index.cells.get(y * 65536 + x);
    if (!stack) return null;
    const base = this.elevationAt(mapData, x, y) + this.terrainHeightAt(mapData, wx, wz);
    const head = (Number.isFinite(near) ? near : 0) - base + this.PIECE_STOREY - 0.5;
    // A ladder going up past a climber is not a roof over it.
    const cover = stack.find(piece => piece.z >= head - 1e-6 && piece.kind !== "doorway" && piece.kind !== "ladder" && !this.unseenPiece(piece));
    if (!cover) return null;
    const box = cover.group ? index.groups.get(cover.group) : null;
    // A hair past the outer faces: a face on the box's own edge interpolates
    // a whisker outside it and escaped the cut (the whole upper west wall,
    // seen from the west, dithered into a mess).
    // A stamped building opens only its own footprint. Expanding it by the
    // hand-laid fallback radius also exposed the neighboring closed houses.
    const m = this.CUTAWAY_MARGIN, r = this.CUTAWAY_REACH;
    return box ? { x0: box.x0 - m, y0: box.y0 - m, x1: box.x1 + 1 + m, y1: box.y1 + 1 + m }
        : { x0: x - r, y0: y - r, x1: x + r + 1, y1: y + r + 1 };
};
Reactor3D.CUTAWAY_MARGIN = 0.05;
/**
 * A sphere round what a change of the cut changes: the boxes it left and entered, from the lower cut plane up
 * (CUTAWAY_REGION_HEIGHT tiles of storeys above it). Null when neither is known.
 */
Reactor3D.CUTAWAY_REGION_HEIGHT = 12;
Reactor3D.cutRegion = function(was, now) {
    const boxes = [was, now].filter(Boolean);
    if (!boxes.length) return null;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, top = Infinity;
    for (const c of boxes) { x0 = Math.min(x0, c.box[0]); z0 = Math.min(z0, c.box[1]); x1 = Math.max(x1, c.box[2]); z1 = Math.max(z1, c.box[3]); top = Math.min(top, c.top); }
    if (!(x1 >= x0 && z1 >= z0 && Number.isFinite(top))) return null;
    const h = this.CUTAWAY_REGION_HEIGHT;
    return { x: (x0 + x1) / 2, y: top + h / 2, z: (z0 + z1) / 2, r: Math.hypot((x1 - x0) / 2, (z1 - z0) / 2, h / 2) };
};
/** How far under the storey's top the cut plane sits: under a doorway's header. */
Reactor3D.CUTAWAY_DROP = 0.65;
/** How far, in tiles, the top cut reaches around a player under hand-laid pieces. */
Reactor3D.CUTAWAY_REACH = 24;

/**
 * Each frame in the game: the cut follows the player and the camera. A
 * player under a roof loses everything above the storey they stand in,
 * but only while the camera looks in from above that cut: a camera that
 * is itself under the ceiling (first person, a low third-person orbit)
 * has nothing overhead in its way, and cutting the ceiling from it would
 * show the sky through the room. A wall between the camera and the
 * player is seen through while the player is inside a building; walking
 * outside, buildings stay whole.
 */
/**
 * `others`: the characters beside the player a wall must not hide either
 * (followers, the nearest events), up to CUTAWAY_FOCI in all.
 */
Reactor3D.MapScene.prototype.updateCutaway = function(camera, mapData, character, others) {
    const shared = Reactor3D.cutawayUniforms();
    const frame = (this._cutFrame = (this._cutFrame || 0) + 1);
    Reactor3D._cutFrameNow = frame;
    // A placed model thins where it stands near the line from the eye to the player (a bough, a cart), and over a
    // tactical battle's ground. Characters stand along that line too (followers behind the player, a battle's
    // units), and one thinned part-way showed the inside of its model: characters are not cover. Theirs are marked
    // as bodies on the first frame, when a battle begins, and a few times a second after, and the fades pass them
    // by. (Before anything returns: a map with nothing built has bodies too.)
    const battle = !!camera && Reactor3D.cutawayInBattle();
    if (!this._cutBodiesMarked || (battle && !shared.rrCutBattle.value) || frame % Reactor3D.CUTAWAY_BODY_FRAMES === 1) {
        Reactor3D.cutawayMarkBodies(character);
        this._cutBodiesMarked = true;
    }
    shared.rrCutBattle.value = battle ? 1 : 0;
    // (Nothing built but ladders: no inside, no wall, nothing to thin for. Reactor3D.hasCover.)
    if (!camera || !mapData || !character || !Reactor3D.hasCover(mapData)) {
        shared.rrCutTop.value = 1e9;
        shared.rrCutRadius.value = 0;
        if (this._cutLook) this.setCutLook(false);
        return;
    }
    const x = (Number.isFinite(character._realX) ? character._realX : character.x || 0) + 0.5;
    const z = (Number.isFinite(character._realY) ? character._realY : character.y || 0) + 0.5;
    // Where the character is, not the ground under it: in a jump, a fall, on a
    // ladder or diving, the ground is far below, and a corridor aimed there ran
    // through the character itself (its model dithered away) and down through
    // whatever stood below (a whole building's face seen through).
    const standing = c => Reactor3D.characterGround(mapData, c) + (Number(c._reactorAir) || 0);
    const ground = standing(character);
    const covered = Reactor3D.pieceCoverAt(mapData, x, z, ground);
    const eye = camera.getWorldPosition(Reactor3D._cutEye || (Reactor3D._cutEye = new THREE.Vector3()));
    // Below a doorway's header (the top 0.6 of the storey), which a cut through it left as a floating sliver.
    const cutTop = covered ? Math.floor(ground + 1e-6) + Reactor3D.PIECE_STOREY - Reactor3D.CUTAWAY_DROP : 1e9;
    // (Nor is a ceiling higher than the camera in its way: a hangar, a hall or a tall tunnel stays whole round the party.)
    const P = eye.y > cutTop && typeof ReactorPhysics !== "undefined" ? ReactorPhysics : null;
    const clear = !!(P && P.ceilingAbove) && eye.y < P.ceilingAbove(mapData, Math.floor(x), Math.floor(z), ground) - 0.3;
    shared.rrCutTop.value = eye.y > cutTop && !clear ? cutTop : 1e9;
    if (covered) { shared.rrCutBox.value[0] = covered.x0; shared.rrCutBox.value[1] = covered.y0; shared.rrCutBox.value[2] = covered.x1; shared.rrCutBox.value[3] = covered.y1; }
    // The see-through pass is live whenever the corridor is: a wall between
    // the camera and the party is seen through while the player is inside a building.
    if (!this._cutLook) this.setCutLook(true);
    const cutState = shared.rrCutTop.value === 1e9 ? "none" : shared.rrCutTop.value + ":" + shared.rrCutBox.value.join(",");
    if (cutState !== this._cutState) {
        this._cutState = cutState;
        const S = Reactor3D.Shadows;
        // The boxes the cut left and entered, from the lower plane up.
        const now = shared.rrCutTop.value === 1e9 ? null : { top: shared.rrCutTop.value, box: Array.from(shared.rrCutBox.value) };
        const was = this._cutWas || null;
        this._cutWas = now;
        const region = Reactor3D.cutRegion(was, now);
        if (S) { if (S.cutChanged) S.cutChanged(region); else if (S.invalidate) S.invalidate(); }
        if (this.updateCutCaps) this.updateCutCaps(mapData, shared.rrCutTop.value, cutState === "none" ? null : shared.rrCutBox.value);
    }
    shared.rrCutEye.value[0] = eye.x; shared.rrCutEye.value[1] = eye.y; shared.rrCutEye.value[2] = eye.z;
    shared.rrCutFocus.value[0] = x; shared.rrCutFocus.value[1] = ground + 1.5; shared.rrCutFocus.value[2] = z;
    const foci = shared.rrCutFoci.value;
    const wantCutHole = battle || Reactor3D.OCCLUSION_STYLE === "cutaway";
    if (!wantCutHole) {
        shared.rrCutFocusCount.value = 0;
        shared.rrCutRadius.value = 0;
        this.cullCutGhosts(eye, foci, 0, shared.rrGhostWidth.value);
        return;
    }
    // A corridor only for who something built really hides: a rim, a bench or a counter the eye sees over is not
    // cover, and a corridor through it was a box cut out of it at the character's feet. Only for a player inside a
    // building: walking outside, a building between the camera and the party stays whole.
    let count = 0;
    const opens = !!covered;
    if (opens && Reactor3D.cutawayHides(mapData, eye, character, x, ground, z, true, frame)) { foci[0] = x; foci[1] = ground + 1.5; foci[2] = z; count = 1; }
    let slot = 0;
    for (const other of opens ? others || [] : []) {
        if (count >= Reactor3D.CUTAWAY_FOCI) break;
        if (!other) continue;
        slot++;
        const ox = (Number.isFinite(other._realX) ? other._realX : other.x || 0) + 0.5;
        const oz = (Number.isFinite(other._realY) ? other._realY : other.y || 0) + 0.5;
        const og = standing(other);
        // One of the company is looked at afresh each frame, in turn; the rest keep their last answer.
        if (!Reactor3D.cutawayHides(mapData, eye, other, ox, og, oz, slot % Reactor3D.CUTAWAY_FOCI === frame % Reactor3D.CUTAWAY_FOCI, frame)) continue;
        foci[count * 3] = ox; foci[count * 3 + 1] = og + 1.5; foci[count * 3 + 2] = oz;
        count++;
    }
    shared.rrCutFocusCount.value = count;
    shared.rrCutRadius.value = Reactor3D.CUTAWAY_RADIUS;
    this.cullCutGhosts(eye, foci, count, shared.rrGhostWidth.value);
};

/** The kill switch: false shows every ghost while the cut is on, as before. */
Reactor3D.CUT_GHOST_CULL = true;
/**
 * The ghosts this frame draws: those whose chunk a corridor crosses. A ghost
 * shows only inside a corridor (its shader discards the rest), and with every
 * ghost shown the whole of the pieces was drawn a second time each frame to be
 * thrown away, corridor or none. Nobody hidden shows none.
 */
Reactor3D.MapScene.prototype.cullCutGhosts = function(eye, foci, count, width) {
    const ghosts = this._pieceGhosts || [];
    if (Reactor3D.CUT_GHOST_CULL === false) {
        if (this._cutGhostsCulled) { this._cutGhostsCulled = false; this._cutGhostsHidden = null; for (const ghost of ghosts) ghost.visible = true; }
        return;
    }
    this._cutGhostsCulled = true;
    if (!(count > 0)) {
        // Hidden once, and again when chunks were laid since.
        if (this._cutGhostsHidden !== ghosts || this._cutGhostsHiddenCount !== ghosts.length) {
            for (const ghost of ghosts) ghost.visible = false;
            this._cutGhostsHidden = ghosts;
            this._cutGhostsHiddenCount = ghosts.length;
        }
        return;
    }
    this._cutGhostsHidden = null;
    const reach = (Number(width) || 0) + 0.1;
    for (const ghost of ghosts) {
        // The chunk's footprint in the world, measured once (a chunk laid again is a new mesh).
        const geometry = ghost.geometry;
        // One that cannot be measured stays shown.
        if (!geometry || !ghost.userData) { ghost.visible = true; continue; }
        let box = ghost.userData.rrGhostBox;
        if (!box) {
            if (!geometry.boundingBox) geometry.computeBoundingBox();
            ghost.updateWorldMatrix(true, false);
            const bounds = Reactor3D._ghostBounds || (Reactor3D._ghostBounds = new THREE.Box3());
            bounds.copy(geometry.boundingBox).applyMatrix4(ghost.matrixWorld);
            box = ghost.userData.rrGhostBox = [bounds.min.x, bounds.min.z, bounds.max.x, bounds.max.z];
        }
        let crossed = false;
        for (let i = 0; i < count && !crossed; i++) {
            crossed = Reactor3D.segmentCrossesRect(eye.x, eye.z, foci[i * 3], foci[i * 3 + 2], box[0] - reach, box[1] - reach, box[2] + reach, box[3] + reach);
        }
        ghost.visible = crossed;
    }
};

/** Whether the segment (ax, ay) to (bx, by) touches the rectangle (x0, y0) to (x1, y1). */
Reactor3D.segmentCrossesRect = function(ax, ay, bx, by, x0, y0, x1, y1) {
    if (!(x0 <= x1) || !(y0 <= y1)) return false;
    const dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1;
    if (dx === 0) { if (ax < x0 || ax > x1) return false; }
    else {
        let a = (x0 - ax) / dx, b = (x1 - ax) / dx;
        if (a > b) { const swap = a; a = b; b = swap; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) return false;
    }
    if (dy === 0) { if (ay < y0 || ay > y1) return false; }
    else {
        let a = (y0 - ay) / dy, b = (y1 - ay) / dy;
        if (a > b) { const swap = a; a = b; b = swap; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) return false;
    }
    return true;
};

/** Whether a battle runs on the map being played (never in the editor, which has no game). */
Reactor3D.cutawayInBattle = function() {
    const fight = typeof $gameFight !== "undefined" ? $gameFight : null;
    return !!(fight && typeof fight.isHere === "function" && fight.isHere());
};
/** How often, in frames, a battle's characters are looked over for models not yet marked as bodies. */
Reactor3D.CUTAWAY_BODY_FRAMES = 30;
/** How far short of the player the model fade stops, in tiles: the shader's own number, and a battle's. */
Reactor3D.CUTAWAY_PARTY_ROOM = 3.5;
Reactor3D.CUTAWAY_BATTLE_ROOM = 0.6;

/**
 * Marks the models of every character as bodies the fades leave whole: the player, the followers, a battle's units,
 * and every other character on the map (scenery, the placed models, is not one). A model instance is marked once;
 * one that arrives later is found on a later look.
 */
Reactor3D.cutawayMarkBodies = function(player) {
    this.cutawayMarkBody(player);
    if (typeof $gamePlayer !== "undefined" && $gamePlayer) {
        // A tactical view follows the unit whose turn it is: the player is a body whoever that is.
        if ($gamePlayer !== player) this.cutawayMarkBody($gamePlayer);
        if ($gamePlayer.followers) for (const follower of $gamePlayer.followers().visibleFollowers()) this.cutawayMarkBody(follower);
    }
    if (typeof $gameMap === "undefined" || !$gameMap || !$gameMap.events) return;
    const scenery = this.PROP_EVENT_BASE || 10000;
    for (const event of $gameMap.events()) {
        if (event && typeof event.eventId === "function" && event.eventId() < scenery) this.cutawayMarkBody(event);
    }
};
Reactor3D.cutawayMarkBody = function(character) {
    const holder = character && this.modelHolderFor ? this.modelHolderFor(character) : null;
    const object = holder && holder.object;
    if (!object || typeof object.traverse !== "function") return false;
    // What the character holds is part of its body: a weapon comes to the hand after the body was marked.
    const held = this.MapHeld && this.MapHeld.count ? this.MapHeld.states.get(this.modelInstanceKey(character)) : null;
    const thing = held && held.character === character && held.record ? held.record.object : null;
    if (thing && !thing.__rrCutBody && typeof thing.traverse === "function") { thing.__rrCutBody = true; this.cutawayMarkMaterials(thing); }
    if (object.__rrCutBody) return false;
    object.__rrCutBody = true;
    this.cutawayMarkMaterials(object);
    return true;
};
/**
 * A ridden vehicle is its rider's body, battle or none (`on`), and scenery again when it is left: the fades that
 * thin what stands between the eye and the party pass it by, however far behind its rider it reaches. Instances of
 * one model share their materials, so each material counts who rides.
 */
Reactor3D.cutawayMarkRide = function(object, on) {
    if (!object || typeof object.traverse !== "function" || !!object.__rrCutRide === !!on) return false;
    object.__rrCutRide = !!on;
    object.traverse(node => {
        const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : null;
        if (!materials) return;
        for (const material of materials) {
            material.userData = material.userData || {};
            const mark = material.userData.rrCutBody || (material.userData.rrCutBody = { value: 0 });
            const rides = material.userData.rrCutRides = Math.max(0, (material.userData.rrCutRides || 0) + (on ? 1 : -1));
            // (2: a ridden vehicle, a body while ridden. 1: a character's body, as it was marked.)
            if (rides > 0) { if (mark.value < 2) { material.userData.rrCutWas = mark.value; mark.value = 2; } }
            else if (mark.value >= 2) mark.value = material.userData.rrCutWas || 0;
            Reactor3D.touchMaterial(material);
        }
    });
    return true;
};
/**
 * A model instance takes its own copy of a material it shared (Reactor3D.ownModelMaterials, for a hit's flash): the
 * copy is marked as the instance is, a body or a ride, and the shared one counts that ride no more. The copy is made
 * from the model's unmarked source, and the instance's own flags (`__rrCutRide`, `__rrCutBody`) say it is marked
 * already, so nothing would mark it again: a Shuttle hit in a battle was scenery to the fades from then on, its back
 * half thinned away between the eye and its rider (owner, 2026-12-07).
 */
Reactor3D.cutawayHandOver = function(object, shared, own) {
    if (!object || !own || (!object.__rrCutRide && !object.__rrCutBody)) return;
    const d = own.userData = own.userData || {}, body = object.__rrCutBody ? 1 : 0;
    if (object.__rrCutRide) { d.rrCutRides = 1; d.rrCutWas = body; d.rrCutBody = { value: 2 }; }
    else { delete d.rrCutRides; delete d.rrCutWas; d.rrCutBody = { value: 1 }; }
    const s = object.__rrCutRide && shared && shared.userData;
    if (s && s.rrCutRides > 0 && --s.rrCutRides === 0 && s.rrCutBody && s.rrCutBody.value >= 2) {
        s.rrCutBody.value = s.rrCutWas || 0;
        this.touchMaterial(shared);
    }
};
/** Every material of a model is told it is a body's. */
Reactor3D.cutawayMarkMaterials = function(object) {
    object.traverse(node => {
        const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : null;
        if (!materials) return;
        for (const material of materials) {
            material.userData = material.userData || {};
            // (A ridden vehicle's is a body already, and stays one when the battle is over.)
            if (material.userData.rrCutBody) { if (material.userData.rrCutBody.value < 2) material.userData.rrCutBody.value = 1; else material.userData.rrCutWas = 1; }
            else material.userData.rrCutBody = { value: 1 };
            Reactor3D.touchMaterial(material);
        }
    });
    return true;
};

/**
 * Whether something built stands between the eye and a character: on the line to its chest or to its head. The
 * answer is kept per character and looked at again when `fresh`, or when it is `CUTAWAY_FOCI` frames old.
 */
Reactor3D.cutawayHides = function(mapData, eye, character, x, ground, z, fresh, frame) {
    const memo = this._cutHides || (this._cutHides = new WeakMap());
    let kept = memo.get(character);
    if (!kept) memo.set(character, kept = { frame: -1e9, hides: false, last: -1e9, open: -1e9 });
    else if (!fresh && frame - kept.frame < this.CUTAWAY_FOCI && frame >= kept.frame) { if (kept.hides) kept.open = frame; return kept.hides; }
    if (frame < kept.last) kept.last = -1e9;
    kept.frame = frame;
    const to = this._cutTo || (this._cutTo = { x: 0, y: 0, z: 0 });
    to.x = x; to.z = z;
    let hides = false;
    for (let i = 0; i < 2 && !hides; i++) {
        to.y = ground + (i ? this.CUTAWAY_HEAD : 1.5);
        const length = Math.hypot(to.x - eye.x, to.y - eye.y, to.z - eye.z);
        // Up to the character itself: what it stands against (a wall at its back) hides nothing of it.
        hides = length > 0.6 && this.sightBuilt(mapData, eye, to, length - 0.5);
    }
    if (hides) kept.last = frame;
    // A corridor stays open a moment after its wall was last met: a line that grazes a corner does not flicker.
    kept.hides = hides || frame - kept.last < this.CUTAWAY_HOLD;
    if (kept.hides) kept.open = frame;
    return kept.hides;
};

/**
 * Whether what is built is opened for a character standing at a point of the map: a corridor is being held open
 * to it, or it stands on a battle's ground, which nothing built may hide (reactor_fight_tactical.js). Who the
 * picture shows through a wall is in plain view: a number or an animation on it is shown too.
 */
Reactor3D.cutawayShows = function(character, wx, wz) {
    const shared = this._cutawayUniforms;
    if (!shared) return false;
    const box = shared.rrFightBox.value;
    if (box[2] > box[0] && wx >= box[0] && wz >= box[1] && wx <= box[2] && wz <= box[3]) return true;
    if (!(shared.rrCutRadius.value > 0) || !character || !this._cutHides) return false;
    const kept = this._cutHides.get(character), age = kept ? this._cutFrameNow - kept.open : -1;
    return age >= 0 && age <= 1;
};
/** How high over its feet a character's head is taken to be when asking whether a wall hides it, in tiles. */
Reactor3D.CUTAWAY_HEAD = 2.6;
/** Frames a corridor stays open after the last frame something was found in the way. */
Reactor3D.CUTAWAY_HOLD = 20;

/** Whether a piece stands on the first `reach` tiles of the line from one point to another (posts and rails aside). */
Reactor3D.sightBuilt = function(mapData, from, to, reach) {
    if (!this.hasPieces(mapData)) return false;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const length = Math.hypot(dx, dy, dz);
    if (!(length > 1e-6) || !(reach > 0)) return false;
    const end = Math.min(reach, length), thin = this.CAMERA_ARM_THIN;
    for (let d = 0.15; d < end; d += 0.3) {
        const t = d / length;
        if (this.pieceSolidAt(mapData, from.x + dx * t, from.y + dy * t, from.z + dz * t, null, thin)) return true;
    }
    return false;
};
Reactor3D.MapScene.prototype.setCutLook = function(on) {
    if (this._pieceGhostGroup) this._pieceGhostGroup.visible = on;
    for (const ghost of this._pieceGhosts || []) ghost.visible = on;
    this._cutLook = on;
    this._cutGhostsHidden = null;
};

/**
 * Whether a world point is inside something built. A wall, block, window,
 * pane or pillar fills its cell to its height (a floor is open; a stair or
 * ramp counts under its slope); a doorway is open under its lintel; a shape
 * is its own outline at its own height (a lamp post is its post, not its
 * cell; a cone narrows to its point; a slab laid at a tilt is where it
 * lies); a rock is solid up to its surface; a door is solid while its leaf
 * stands shut. Pieces the cutaway has removed (above `cut.top` inside
 * `cut.box`) are not solid: the camera may sit where a roof was. With
 * `thin`, what is narrower than that many tiles (a post, a rail, a pillar)
 * is let through: a camera does not come in for it. `doors` says how a
 * way through counts: `DOORS_OPEN`, a doorway and a door are open air at
 * every height, lintel and all (the map's own camera trails its player
 * through them); `DOORS_CLOSING`, a door on its way shut is shut already.
 */
Reactor3D.DOORS_OPEN = 1;
Reactor3D.DOORS_CLOSING = 2;
Reactor3D.pieceSolidAt = function(mapData, wx, wy, wz, cut, thin, doors) {
    const index = this.pieceIndex(mapData);
    if (!index) return false;
    const x = Math.floor(wx), y = Math.floor(wz);
    const stack = index.cells.get(y * 65536 + x);
    if (!stack) return false;
    if (cut && wy > cut.top && wx >= cut.box[0] && wz >= cut.box[1] && wx <= cut.box[2] && wz <= cut.box[3]) return false;
    const base = this.pieceBaseAt(mapData, x, y);
    const h = wy - base;
    const u = wx - x, v = wz - y;
    const slim = thin > 0 ? thin : 0;
    for (const piece of stack) {
        const kind = piece.kind;
        if (kind === "floor") continue;
        if (kind === "doorway") {
            if (doors !== 1 && h >= piece.z + this.PIECE_STOREY - this.DOORWAY_LINTEL && h <= piece.z + this.PIECE_STOREY) return true;
            continue;
        }
        if (kind === "door") { if (doors !== 1 && this.doorSolidAt(piece, h, doors === 2)) return true; continue; }
        if (Number.isFinite(piece.rockTop)) { if (h >= piece.z && h <= piece.rockTop) return true; continue; }
        if (this.isShapeKind(kind)) { if (this.shapeHolds(mapData, piece, wx, wy, wz, base, slim)) return true; continue; }
        // A ladder is rails and rungs on one side of its tile, never a solid: taken for one (its whole tile, as
        // tall as it stands), a camera turning round a party beside a ladder 3 wide and 27 tall was pulled in
        // to the player each time it passed through those tiles and let out again, a tug at every turn (owner,
        // 2026-11-14: "it feels like it's chopping or fighting me as I try to rotate").
        if (kind === "ladder") continue;
        if (slim && (kind === "pillar" || kind === "fence")) continue;
        if (h < piece.z || h > piece.z + this.pieceHeight(kind, piece)) continue;
        if (kind === "stair" || kind === "ramp") { if (h > this.pieceTop(piece, u, v)) continue; }
        return true;
    }
    return false;
};
/** How deep a doorway's lintel hangs under the top of its storey, in tiles (the band `pieceShapes` draws). */
Reactor3D.DOORWAY_LINTEL = 0.6;

/**
 * Whether a height over a door's cell is in the door: the wall over its
 * leaves always, and the leaves themselves while they stand across the
 * doorway (`doorShut`: what stops a shot or a look stops a camera). A gate
 * has nothing over it. With `closing`, leaves on their way shut count from
 * the moment they begin to swing: a camera starts in before they meet.
 */
Reactor3D.doorSolidAt = function(piece, h, closing) {
    if (h < piece.z) return false;
    const leaf = this.doorLeafHeight ? this.doorLeafHeight(piece) : 3.6;
    if (h > piece.z + leaf) return piece.style !== "gate" && h <= piece.z + this.PIECE_STOREY;
    if (closing && this.doorClosing(piece)) return true;
    return !!this.doorShut && this.doorShut(piece);
};
/** Whether a door is shut or swinging shut (the game's doors only: nothing swings in the editor). */
Reactor3D.doorClosing = function(piece) {
    const state = this._doorStates && piece ? this._doorStates.get(piece.id) : null;
    return !!state && !state.open;
};

/**
 * A shape's own frame, kept per piece: its middle, its size, the turn that
 * takes a world offset into it, and for one laid at a tilt or a roll how
 * high its middle stands over its foot.
 */
Reactor3D.shapeFrame = function(piece) {
    const memo = this._shapeFrameMemo || (this._shapeFrameMemo = new WeakMap());
    let frame = memo.get(piece);
    if (frame) return frame;
    const [w, h, d] = this.shapeSize(piece);
    const [cx, cz] = this.shapeCentre(piece);
    const rad = deg => (Number(deg) || 0) * Math.PI / 180;
    const yaw = rad((Number(piece.angle) || 0) + (Number(piece.rot) || 0) * 90), tilt = rad(piece.tilt), roll = rad(piece.roll);
    const params = this.shapeParams(piece);
    frame = { w, h, d, cx, cz, cos: Math.cos(yaw), sin: Math.sin(yaw), turned: this.shapeTurned(piece), lift: 0,
        ct: Math.cos(tilt), st: Math.sin(tilt), cr: Math.cos(roll), sr: Math.sin(roll),
        sweep: params.sweep, thick: params.thick, taper: params.taper === undefined ? 1 : params.taper, style: params.style || "round", turn: params.turn || "ccw", narrow: Math.max(w, d) };
    if (frame.turned) {
        // Its lowest corner rests at its height (`shapePlacer`): its middle stands this far over that.
        frame.lift = this.shapePlacer(piece, 0)(0.5, 0.5, 0.5)[1] - (Number(piece.z) || 0);
        // A post lying down is still a post: the two lesser sides say how thin it is.
        frame.narrow = [w, h, d].sort((a, b) => a - b)[1];
    }
    memo.set(piece, frame);
    return frame;
};

/** Whether a world point is inside a shape (see `pieceSolidAt`). `cellBase` is the ground of the cell the point is in. */
Reactor3D.shapeHolds = function(mapData, piece, wx, wy, wz, cellBase, slim) {
    const f = this.shapeFrame(piece);
    if (slim && f.narrow < slim) return false;
    // A shape is drawn from the ground of the cell it stands on, whichever of its cells the point is over.
    const base = Array.isArray(piece.anchor) ? this.pieceBaseAt(mapData, piece.anchor[0], piece.anchor[1]) : cellBase;
    const px = wx - f.cx, pz = wz - f.cz;
    let lx = px * f.cos + pz * f.sin, lz = -px * f.sin + pz * f.cos;
    const hw = f.w / 2, hd = f.d / 2, kind = piece.kind;
    if (f.turned) {
        // Back through the tilt and the roll, about its middle.
        const qy = wy - base - (Number(piece.z) || 0) - f.lift;
        const y1 = qy * f.ct + lz * f.st;
        lz = -qy * f.st + lz * f.ct;
        const x0 = lx * f.cr + y1 * f.sr, y0 = -lx * f.sr + y1 * f.cr;
        if (Math.abs(y0) > f.h / 2) return false;
        return this.shapeSolidAt(kind, x0, lz, hw, hd, 0, f.sweep, f.thick, f.style, f.turn);
    }
    const t = (wy - base - (Number(piece.z) || 0)) / f.h;
    if (!(t >= 0 && t <= 1)) return false;
    // How much of its outline is left at this height.
    let k = 1;
    switch (kind) {
        case "cone": case "pyramid": k = 1 - t; break;
        case "hull": case "spike": k = 1 + (f.taper - 1) * t; break;
        case "dome": k = Math.sqrt(Math.max(0, 1 - t * t)); break;
        case "sphere": k = Math.sqrt(Math.max(0, 1 - (2 * t - 1) * (2 * t - 1))); break;
        case "wedge": return Math.abs(lx) <= hw && Math.abs(lz) <= hd && t <= lz / f.d + 0.5;
        case "prism": return Math.abs(lx) <= hw && Math.abs(lz) <= hd && t <= 1 - Math.abs(2 * lz / f.d);
        case "arch": case "tunnel": {
            if (Math.abs(lx) > hw || Math.abs(lz) > hd) return false;
            // The opening `pieceShapes` cuts: 0.7 of the width, crowned by `f.style` (round, angular, pointed, or flat).
            const du = lx / f.w;
            const roof = this.archRoofAt ? this.archRoofAt(du, f.style) : (0.5 + Math.sqrt(Math.max(0, 0.1225 - du * du)));
            return !(Math.abs(du) < 0.35 && t < roof);
        }
        case "spiral": {
            if (!this.shapeSolidAt(kind, lx, lz, hw, hd, 0, f.sweep, f.thick, f.style, f.turn)) return false;
            const top = this.spiralTopAt ? this.spiralTopAt(piece, wx, wz, wy - base) : (Number(piece.z) || 0) + f.h;
            return wy <= base + top;
        }
        default: break;
    }
    if (!(k > 0)) return false;
    return this.shapeSolidAt(kind, lx, lz, hw * k, hd * k, 0, f.sweep, f.thick, f.style, f.turn);
};

/**
 * How far a camera may stand from what it looks at. The way out from
 * `focus` toward `to` is walked in short steps (shorter where something is
 * built), and the first point under the ground or inside a piece ends it:
 * the answer is the distance to that point less a margin, never under
 * `least`, or the whole way when nothing is met. Posts and rails are
 * walked past (`CAMERA_ARM_THIN`): a camera that came in for each lamp
 * post would jump as it passed one. `Reactor3D.cameraArmHit` says whether
 * the last answer was cut short. `how`: "ground", only the ground counts
 * (what is built has been opened for what is looked at); "closing", a door
 * on its way shut counts as shut.
 */
Reactor3D.CAMERA_ARM_STEP = 0.2;
Reactor3D.CAMERA_ARM_MARGIN = 0.3;
Reactor3D.CAMERA_ARM_THIN = 0.8;
Reactor3D.cameraArmHit = false;
Reactor3D.cameraArm = function(mapData, focus, to, least, margin, step, how) {
    this.cameraArmHit = false;
    const dx = to.x - focus.x, dy = to.y - focus.y, dz = to.z - focus.z;
    const length = Math.hypot(dx, dy, dz);
    if (!mapData || !(length > 1e-6)) return length || 0;
    const built = how !== "ground" && this.hasPieces(mapData), thin = this.CAMERA_ARM_THIN, doors = how === "closing" ? this.DOORS_CLOSING : 0;
    const shared = this._cutawayUniforms;
    const cut = built && shared && shared.rrCutRadius.value > 0 ? this._armCut || (this._armCut = { top: 0, box: null }) : null;
    if (cut) { cut.top = shared.rrCutTop.value; cut.box = shared.rrCutBox.value; }
    const stride = step > 0 ? step : this.CAMERA_ARM_STEP;
    let clear = 0, d = Math.min(stride, length);
    for (;;) {
        if (this.cameraArmBlocked(mapData, focus, dx, dy, dz, d / length, built, cut, thin, doors)) {
            // Between the last clear point and this one, to a hair: a camera sliding along a wall does not step.
            let lo = clear, hi = d;
            for (let i = 0; i < 5; i++) {
                const mid = (lo + hi) / 2;
                if (this.cameraArmBlocked(mapData, focus, dx, dy, dz, mid / length, built, cut, thin, doors)) hi = mid; else lo = mid;
            }
            this.cameraArmHit = true;
            return Math.max(least || 0, lo - (margin >= 0 ? margin : this.CAMERA_ARM_MARGIN));
        }
        if (d >= length) return length;
        clear = d;
        // Half the stride where something is built: a slab a fifth of a tile thick is not stepped over.
        const here = built ? this.piecesAt(mapData, Math.floor(focus.x + dx * d / length), Math.floor(focus.z + dz * d / length)) : null;
        d = Math.min(length, d + (here ? stride / 2 : stride));
    }
};
/**
 * One point of `cameraArm`'s way: under the ground (and a margin over it), or inside a piece. Past the
 * map's edge, the neighboring map whose world stands there answers (`Neighbors.solidAt`).
 */
Reactor3D.cameraArmBlocked = function(mapData, focus, dx, dy, dz, t, built, cut, thin, doors) {
    const x = focus.x + dx * t, y = focus.y + dy * t, z = focus.z + dz * t;
    if (!(x >= 0 && z >= 0 && x < mapData.width && z < mapData.height)) return !!(this.Neighbors && this.Neighbors.solidAt && this.Neighbors.solidAt(mapData, x, y, z, thin, doors));
    if (this.terrainHeightAt && this.elevationAt
        && y < this.elevationAt(mapData, Math.floor(x), Math.floor(z)) + this.terrainHeightAt(mapData, x, z) + this.CAMERA_GROUND_MARGIN) return true;
    return built && this.pieceSolidAt(mapData, x, y, z, cut, thin, doors);
};

/**
 * Keep a camera out of the walls. A wall *between* the camera and the
 * player is left alone: the sight-line fade sees through it, and a camera
 * shoved in against every interior wall was a close-up of the player's
 * back. Only a camera that would stand *inside* a solid piece moves: it
 * comes in along its own line of sight until it is out of that solid,
 * plus a margin. A doorway and a door are no solid to it, lintel and all:
 * a camera trailing its player out of a house passes over the door, and
 * coming in for that one cell was a jump. Nothing happens on a map without
 * pieces.
 */
Reactor3D.clearCameraPath = function(camera, focus, mapData) {
    if (!camera || !focus || !mapData) return false;
    const to = camera.position, own = this.hasPieces(mapData);
    // Past the map's edge the pieces of the neighboring map standing there (Neighbors.solidAt).
    const past = (x, z) => !(x >= 0 && z >= 0 && x < mapData.width && z < mapData.height) && !!(this.Neighbors && this.Neighbors.solidAt);
    if (!own && !past(to.x, to.z)) return false;
    const shared = this._cutawayUniforms;
    const cut = shared && shared.rrCutRadius.value > 0 ? { top: shared.rrCutTop.value, box: shared.rrCutBox.value } : null;
    const solid = (x, y, z) => past(x, z) ? this.Neighbors.solidAt(mapData, x, y, z, 0, this.DOORS_OPEN, "pieces")
        : own && this.pieceSolidAt(mapData, x, y, z, cut, 0, this.DOORS_OPEN);
    if (!solid(to.x, to.y, to.z)) return false;
    const from = focus;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.5) return false;
    const step = 0.2;
    let free = 0.5;
    for (let d = length - step; d >= 0.5; d -= step) {
        const t = d / length;
        if (!solid(from.x + dx * t, from.y + dy * t, from.z + dz * t)) { free = Math.max(0.5, d - 0.3); break; }
    }
    const t = free / length;
    camera.position.set(from.x + dx * t, from.y + dy * t, from.z + dz * t);
    camera.updateMatrixWorld();
    return true;
};

/**
 * Keep a camera out of the ground. The terrain is drawn one-sided, so a
 * camera below its surface (a third-person camera swung behind a pond's
 * bank while its swimmer dives) sees through it: the sky, the underside of
 * the map. It comes in along its line of sight to where the line leaves the
 * ground, plus a margin. Pieces are `clearCameraPath`'s.
 */
Reactor3D.CAMERA_GROUND_MARGIN = 0.35;
Reactor3D.clearCameraGround = function(camera, focus, mapData) {
    if (!camera || !focus || !mapData || !this.terrainHeightAt || !this.elevationAt) return false;
    const ground = (x, z) => this.elevationAt(mapData, Math.floor(x), Math.floor(z)) + this.terrainHeightAt(mapData, x, z);
    // Past the map's edge, the ground of the neighboring map standing there (Neighbors.solidAt).
    const inside = (x, y, z) => x >= 0 && z >= 0 && x < mapData.width && z < mapData.height ? y < ground(x, z) + this.CAMERA_GROUND_MARGIN
        : !!(this.Neighbors && this.Neighbors.solidAt && this.Neighbors.solidAt(mapData, x, y, z, 0, 0, "ground"));
    const to = camera.position;
    if (!inside(to.x, to.y, to.z)) return false;
    const dx = to.x - focus.x, dy = to.y - focus.y, dz = to.z - focus.z;
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.5) return false;
    // The first point out from the focus that is in the ground: the camera stops short of it.
    let free = length;
    for (let d = 0.2; d <= length; d += 0.1) {
        const t = d / length;
        if (inside(focus.x + dx * t, focus.y + dy * t, focus.z + dz * t)) { free = Math.max(0.3, d - 0.2); break; }
    }
    const t = free / length;
    camera.position.set(focus.x + dx * t, focus.y + dy * t, focus.z + dz * t);
    camera.updateMatrixWorld();
    return true;
};

/**
 * Keep a camera over the roof its player stands on. A roof is a shell: under its tiles there is
 * nothing solid, so a camera behind a player coming down a pitch sank through them and looked at the
 * roof from inside. The surface is followed out from the player's feet toward the camera (up the
 * pitch, over the ridge, down the far side; a wall standing over the roof is not part of it), and
 * the camera is lifted until its whole line to the player clears that surface, still looking where
 * it looked. Only for a body on built pieces under the open sky, and never an eye in the head.
 */
Reactor3D.CAMERA_ROOF_MARGIN = 0.6;
Reactor3D.CAMERA_ROOF_LIFT = 10;
Reactor3D.clearCameraRoof = function(camera, focus, mapData, feet) {
    if (!camera || !focus || !mapData || !Number.isFinite(feet) || !this.hasPieces(mapData)) return false;
    const to = camera.position;
    const dx = to.x - focus.x, dy = to.y - focus.y, dz = to.z - focus.z;
    const length = Math.hypot(dx, dy, dz);
    if (length < 1.5) return false;
    // On something built, with nothing over it.
    if (feet - this.pieceBaseAt(mapData, Math.floor(focus.x), Math.floor(focus.z)) < 0.5) return false;
    if (this.pieceCoverAt(mapData, focus.x, focus.z, feet)) return false;
    let surface = feet, lift = 0;
    const step = 0.25;
    for (let d = step; d <= length + 1e-6; d += step) {
        const t = Math.min(1, d / length);
        const x = focus.x + dx * t, z = focus.z + dz * t;
        if (x < 0 || z < 0 || x >= mapData.width || z >= mapData.height) break;
        const here = this.groundHeightAt(mapData, x, z, surface);
        // More than a roof's pitch up in one stride is a wall over the roof: clearCameraPath's.
        if (here - surface > step * this.ROOF_SLOPE_LIMIT + 0.6) break;
        surface = here;
        const short = surface + this.CAMERA_ROOF_MARGIN - (focus.y + dy * t);
        if (short > 0) lift = Math.max(lift, short / t);
    }
    if (!(lift > 0.01)) return false;
    lift = Math.min(lift, this.CAMERA_ROOF_LIFT);
    // What it looked at, it looks at still.
    const ahead = camera.getWorldDirection(this._roofAhead || (this._roofAhead = new THREE.Vector3()));
    const ax = to.x + ahead.x * length, ay = to.y + ahead.y * length, az = to.z + ahead.z * length;
    camera.position.set(to.x, to.y + lift, to.z);
    camera.lookAt(ax, ay, az);
    camera.updateMatrixWorld();
    return true;
};

/**
 * Whether a world point is in the hollow of a roof: under its tiles (a ramp, a slab laid at a tilt,
 * the ridge's strip of floor) and over the ceiling below them, where nothing is solid and a camera
 * would look at the roof from inside. A room is not one, up to its ceiling: that is a storey over
 * its floor. Nor is the open air under an eave, which has only the ground below it.
 */
Reactor3D.inRoofVoid = function(mapData, wx, wy, wz) {
    const index = this.pieceIndex(mapData);
    if (!index) return false;
    const x = Math.floor(wx), y = Math.floor(wz);
    const stack = index.cells.get(y * 65536 + x);
    if (!stack) return false;
    const base = this.pieceBaseAt(mapData, x, y), h = wy - base, u = wx - x, v = wz - y;
    // What is built under the point: the ceiling a hollow lies on.
    let under = 0;
    for (const piece of stack) {
        if (piece.kind === "ladder" || piece.kind === "doorway" || piece.kind === "door") continue;
        const slab = piece.kind === "box" && this.shapeTurned(piece);
        let top = this.pieceTop(piece, u, v);
        if (slab && Array.isArray(piece.anchor)) top += this.pieceBaseAt(mapData, piece.anchor[0], piece.anchor[1]) - base;
        if (top <= h + 0.05) { under = Math.max(under, top); continue; }
        // The first thing over the point, from the ground up.
        if (under <= 0.5) return false;
        if (piece.kind === "ramp" || slab) return true;
        return piece.kind === "floor" && piece.z > h && piece.z - under < this.PIECE_STOREY - 0.5;
    }
    return false;
};

/**
 * Keep a camera out of a roof's hollow, wherever its player is: it rises over the tiles above it,
 * still looking where it looked. A roof the cutaway has taken off (the player is under it) is left.
 */
Reactor3D.clearCameraAttic = function(camera, focus, mapData) {
    if (!camera || !focus || !mapData || !this.hasPieces(mapData)) return false;
    const to = camera.position;
    const shared = this._cutawayUniforms;
    if (shared && shared.rrCutRadius.value > 0 && to.y > shared.rrCutTop.value) {
        const box = shared.rrCutBox.value;
        if (to.x >= box[0] && to.z >= box[1] && to.x <= box[2] && to.z <= box[3]) return false;
    }
    if (!this.inRoofVoid(mapData, to.x, to.y, to.z)) return false;
    const over = this.groundHeightAt(mapData, to.x, to.z, 1e6) + this.CAMERA_ROOF_MARGIN;
    if (!(over > to.y) || over - to.y > this.CAMERA_ROOF_LIFT) return false;
    const length = Math.hypot(to.x - focus.x, to.y - focus.y, to.z - focus.z);
    const ahead = camera.getWorldDirection(this._roofAhead || (this._roofAhead = new THREE.Vector3()));
    const ax = to.x + ahead.x * length, ay = to.y + ahead.y * length, az = to.z + ahead.z * length;
    camera.position.set(to.x, over, to.z);
    camera.lookAt(ax, ay, az);
    camera.updateMatrixWorld();
    return true;
};

/** How wide the opening in a wall between the camera and the player is, in tiles. */
Reactor3D.CUTAWAY_RADIUS = 4.5;

/**
 * The openings between a map and the map under or over it (Reactor3D.Levels): inside each box, what faces up
 * within the upper map's ground band and what faces down at the lower map's ceiling is not drawn, so the other
 * map is seen through. One set of values for every lit material, written once a frame; a count of 0 cuts nothing.
 * (A surface with no normal of its own is taken for either.)
 */
Reactor3D.injectLevelCut = function(material, shader) {
    const levels = Reactor3D.Levels;
    if (!levels || !material || !shader || shader.fragmentShader.indexOf("vRRWorldPos") < 0) return;
    const shared = levels.cutUniforms();
    for (const name of Object.keys(shared)) shader.uniforms[name] = shared[name];
    // Stored directly on the material (not userData) so Material.clone()'s JSON copy cannot corrupt the Float32Array.
    // `rrLvlClip` = (floor, top, mode): mode 0 off, 1 above body, -1 below body, 2 shared by both.
    const clip = material.__rrLvlClip || (material.__rrLvlClip = { value: new Float32Array(3) });
    shader.uniforms.rrLvlClip = clip;
    if (shader.fragmentShader.indexOf("uniform int rrLvlCount;") >= 0) return;
    this.injectWorldNormal(shader);
    const n = levels.CUTS;
    shader.fragmentShader = "uniform vec4 rrLvlBox[" + n + "];\nuniform vec4 rrLvlBand[" + n + "];\nuniform int rrLvlCount;\nuniform vec2 rrLvlOver;\nuniform vec4 rrLvlRoom;\nuniform vec2 rrLvlRock;\nuniform vec3 rrLvlClip;\n" + shader.fragmentShader.replace(
        "#include <map_fragment>",
        [
            // (A room played under a map: past its walls, up to its ceiling, is ground. Levels.rock.)
            "if (vRRWorldPos.y > rrLvlRock.x && vRRWorldPos.y < rrLvlRock.y && (vRRWorldPos.x < rrLvlRoom.x || vRRWorldPos.z < rrLvlRoom.y || vRRWorldPos.x > rrLvlRoom.z || vRRWorldPos.z > rrLvlRoom.w)) discard;",
            // (A level body of a closed room: never pokes into the room outside openings, and past the floor or ceiling
            // is seen only along sightlines that pass through an opening.)
            "if (rrLvlClip.z != 0.0) {",
            "\tbool rrLclipIn = (rrLvlClip.z > 1.5 && vRRWorldPos.y >= rrLvlClip.x && vRRWorldPos.y <= rrLvlClip.y) || (rrLvlClip.z > 0.5 && rrLvlClip.z < 1.5 && vRRWorldPos.y <= rrLvlClip.y) || (rrLvlClip.z < -0.5 && vRRWorldPos.y >= rrLvlClip.x);",
            "\tif (rrLclipIn) {",
            "\t\tbool rrLopen = false;",
            "\t\tfor (int rrLi = 0; rrLi < " + n + "; rrLi++) {",
            "\t\t\tif (rrLi >= rrLvlCount) break;",
            "\t\t\tvec4 rrLb = rrLvlBox[rrLi];",
            "\t\t\tif (vRRWorldPos.x > rrLb.x && vRRWorldPos.z > rrLb.y && vRRWorldPos.x < rrLb.z && vRRWorldPos.z < rrLb.w) { rrLopen = true; break; }",
            "\t\t}",
            "\t\tif (!rrLopen) discard;",
            "\t}",
            "\tif (rrLvlClip.z < -0.5 || rrLvlClip.z > 1.5) {",
            "\t\tif (cameraPosition.y > rrLvlClip.x && vRRWorldPos.y < rrLvlClip.x) {",
            "\t\t\tfloat rrWt = (rrLvlClip.x - cameraPosition.y) / (vRRWorldPos.y - cameraPosition.y);",
            "\t\t\tvec2 rrWh = cameraPosition.xz + (vRRWorldPos.xz - cameraPosition.xz) * rrWt;",
            "\t\t\tbool rrWok = false;",
            "\t\t\tfor (int rrLi = 0; rrLi < " + n + "; rrLi++) {",
            "\t\t\t\tif (rrLi >= rrLvlCount) break;",
            "\t\t\t\tvec4 rrLb = rrLvlBox[rrLi];",
            "\t\t\t\tif (rrWh.x > rrLb.x - 0.08 && rrWh.y > rrLb.y - 0.08 && rrWh.x < rrLb.z + 0.08 && rrWh.y < rrLb.w + 0.08) { rrWok = true; break; }",
            "\t\t\t}",
            "\t\t\tif (!rrWok) discard;",
            "\t\t}",
            "\t}",
            "\tif (rrLvlClip.z > 0.5) {",
            "\t\tif (cameraPosition.y < rrLvlClip.y && vRRWorldPos.y > rrLvlClip.y) {",
            "\t\t\tfloat rrWt = (rrLvlClip.y - cameraPosition.y) / (vRRWorldPos.y - cameraPosition.y);",
            "\t\t\tvec2 rrWh = cameraPosition.xz + (vRRWorldPos.xz - cameraPosition.xz) * rrWt;",
            "\t\t\tbool rrWok = false;",
            "\t\t\tfor (int rrLi = 0; rrLi < " + n + "; rrLi++) {",
            "\t\t\t\tif (rrLi >= rrLvlCount) break;",
            "\t\t\t\tvec4 rrLb = rrLvlBox[rrLi];",
            "\t\t\t\tif (rrWh.x > rrLb.x - 0.08 && rrWh.y > rrLb.y - 0.08 && rrWh.x < rrLb.z + 0.08 && rrWh.y < rrLb.w + 0.08) { rrWok = true; break; }",
            "\t\t\t}",
            "\t\t\tif (!rrWok) discard;",
            "\t\t}",
            "\t}",
            "}",
            "if (rrLvlCount > 0) {",
            "\tfor (int rrLi = 0; rrLi < " + n + "; rrLi++) {",
            "\t\tif (rrLi >= rrLvlCount) break;",
            "\t\tvec4 rrLb = rrLvlBox[rrLi];",
            "\t\tif (vRRWorldPos.x > rrLb.x && vRRWorldPos.z > rrLb.y && vRRWorldPos.x < rrLb.z && vRRWorldPos.z < rrLb.w) {",
            "\t\t\tvec4 rrLd = rrLvlBand[rrLi];",
            // (Whatever lies flat there: the ground, and the underside of a slab laid on it, which closed the opening seen from below.)
            "\t\t\tif (vRRWorldPos.y > rrLd.x && vRRWorldPos.y < rrLd.y && !(abs(vRRWorldNormal.y) < 0.5)) discard;",
            // (A ceiling is laid facing up or down, as its maker laid it: whatever lies flat at its height.)
            "\t\t\tif (vRRWorldPos.y > rrLd.z && vRRWorldPos.y < rrLd.w && !(abs(vRRWorldNormal.y) < 0.5)) discard;",
            "\t\t}",
            "\t}",
            "\tif (vRRWorldPos.y > rrLvlOver.x) {",
            "\t\tbool rrLnear = false;",
            "\t\tfor (int rrLi = 0; rrLi < " + n + "; rrLi++) {",
            "\t\t\tif (rrLi >= rrLvlCount) break;",
            "\t\t\tvec4 rrLb = rrLvlBox[rrLi];",
            "\t\t\tif (vRRWorldPos.x > rrLb.x - rrLvlOver.y && vRRWorldPos.z > rrLb.y - rrLvlOver.y && vRRWorldPos.x < rrLb.z + rrLvlOver.y && vRRWorldPos.z < rrLb.w + rrLvlOver.y) rrLnear = true;",
            "\t\t}",
            "\t\tif (!rrLnear) discard;",
            "\t}",
            "}",
            "\t#include <map_fragment>"
        ].join("\n")
    );
};

Reactor3D.levelsCutWanted = function(material) {
    const levels = Reactor3D.Levels;
    if (!levels || !levels.enabled) return false;
    if (material && material.__rrLvlClip && material.__rrLvlClip.value && material.__rrLvlClip.value[2] !== 0) return true;
    const cut = levels.cut;
    if (cut && (cut.rrLvlCount.value > 0 || (cut.rrLvlRock && cut.rrLvlRock.value[1] > cut.rrLvlRock.value[0]))) return true;
    if (typeof $dataMap === "undefined" || !$dataMap) return true;
    const lv = this.levelsOf ? this.levelsOf($dataMap) : null;
    return !!(lv && lv !== this.NO_LEVELS && (lv.above || lv.below));
};

Reactor3D.injectDissolve = function(material, shader) {
    if (!material || !shader || shader.fragmentShader.indexOf("vRRWorldPos") < 0) return;
    material.userData = material.userData || {};
    const dissolve = material.userData.rrDissolve || (material.userData.rrDissolve = { value: -1e9 });
    shader.uniforms.rrDissolve = dissolve;
    // Skip emitting `discard` on non-dissolving materials so GPU hardware Early-Z / Hi-Z stays active.
    if (!material.__rrDissolving && !(dissolve.value > -1e8)) return;
    if (shader.fragmentShader.indexOf("uniform float rrDissolve;") >= 0) return;
    shader.fragmentShader = "uniform float rrDissolve;\n" + shader.fragmentShader.replace(
        "#include <map_fragment>",
        "if (vRRWorldPos.y < rrDissolve) discard;\n\t#include <map_fragment>"
    );
};

/**
 * Make a map material take the lights. Composes with whatever the material
 * already injects (UV clamps, billboard quads, straightened depth), and
 * extends its program cache key so a lit program is never shared with an
 * unlit one. A lit material's `color` stays its base colour: ambient reaches
 * it through the uniform, not through `syncLights`'s multiply.
 */
/** Zero-alpha blended tile pixels cannot affect colour or depth. */
Reactor3D.TransparentPixels = {
    enabled: true,
    install(material) {
        if (!material || material.__rrInvisiblePixels) return material;
        const flag = { value: 0 };
        material.__rrInvisiblePixels = flag;
        const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
        const before = material.onBeforeRender;
        material.onBeforeRender = function(...args) {
            before.apply(this, args);
            flag.value = Reactor3D.TransparentPixels.enabled && this.transparent && !this.depthWrite
                && !this.stencilWrite && !this.alphaToCoverage && this.blending === THREE.NormalBlending ? 1 : 0;
        };
        material.onBeforeCompile = function(shader, renderer) {
            compile.call(this, shader, renderer);
            shader.uniforms.rrInvisiblePixels = flag;
            shader.fragmentShader = 'uniform int rrInvisiblePixels;\n' + shader.fragmentShader.replace(
                '#include <alphatest_fragment>',
                '#include <alphatest_fragment>\nif (rrInvisiblePixels != 0 && diffuseColor.a == 0.0) discard;');
        };
        material.customProgramCacheKey = function() { return key.call(this) + '|invisible-pixels'; };
        material.needsUpdate = true;
        return material;
    }
};

/**
 * Water as a volume, not a sheet: whatever is seen through water fades to
 * the water's colour by how much water lies between it and the eye. From
 * above, a pond's floor dims with depth; with the eye under the surface,
 * everything hazes with distance, the world above included. Each sheet has
 * its own colour and thickness (`fog`: the liquid's colour, how clear it is,
 * its glow lighting it from within; plain water its blue-green), so a dive
 * into a purple lake is purple. Up to four sheets (their box, level and
 * fog), per scene: `renderScene` loads the values a MapScene left in
 * `scene.userData.rrWater`, and a scene without any (a model preview)
 * clears them.
 */
Reactor3D.WATER_VOLUME_MAX = 4;
Reactor3D.waterVolumeUniforms = function() {
    if (!this._waterVolumeUniforms) {
        const max = this.WATER_VOLUME_MAX;
        this._waterVolumeUniforms = {
            rrWaterCount: { value: 0 },
            rrWaterBox: { value: Array.from({ length: max }, () => new THREE.Vector4()) },
            rrWaterLevel: { value: new Array(max).fill(-1e9) },
            // Per sheet: r, g, b and density. One flat array, so a frame that changes nothing sends nothing.
            rrWaterFog: { value: new Float32Array(max * 4) }
        };
    }
    return this._waterVolumeUniforms;
};

/**
 * Load a scene's water into the shared uniforms before it draws. The shader
 * lays the volumes on in the order they are loaded, and that order is the
 * same whatever order the map lists its sheets in: the larger boxes first
 * (where two boxes claim the same stretch of a line of sight, the smaller,
 * a pond in the corner of a lake's box, is laid over the larger), and the
 * sheet `camera`'s eye is in (waterEyeSheet) last of all, its colour being
 * the one nearest the eye. With the eye in a sheet, another sheet's volume
 * whose box holds the eye is left out: the eye is in one body of water, and
 * what is round it is that body's (the lake whose box takes in the pond
 * being dived in is not round the diver; where a river runs into a lake the
 * swimmer and all that is near are in the one the eye is in, not both).
 */
Reactor3D.useSceneWater = function(scene, camera) {
    if (typeof THREE === "undefined") return;
    const uniforms = this.waterVolumeUniforms();
    const water = scene && scene.userData && scene.userData.rrWater;
    const count = water ? Math.min(this.WATER_VOLUME_MAX, water.length) : 0;
    const eye = count > 1 && camera ? this.waterEyeSheet(water, count, camera) : null;
    const order = this._waterOrder || (this._waterOrder = new Int8Array(this.WATER_VOLUME_MAX));
    const ranks = this._waterRanks || (this._waterRanks = new Float64Array(this.WATER_VOLUME_MAX));
    let loaded = 0;
    for (let i = 0; i < count; i++) {
        const entry = water[i], own = eye !== null && entry.region === eye;
        if (eye !== null && !own && entry._rrAside) continue;
        const rank = own ? -1 : (entry.x1 - entry.x0) * (entry.z1 - entry.z0);
        let at = loaded++;
        for (; at > 0 && ranks[at - 1] < rank; at--) { order[at] = order[at - 1]; ranks[at] = ranks[at - 1]; }
        order[at] = i; ranks[at] = rank;
    }
    uniforms.rrWaterCount.value = loaded;
    // A volume that names no fog of its own is plain water (Reactor3D.WATER_FOG).
    const fogs = uniforms.rrWaterFog.value, plain = this.WATER_FOG;
    for (let slot = 0; slot < loaded; slot++) {
        const entry = water[order[slot]], fog = entry.fog;
        uniforms.rrWaterBox.value[slot].set(entry.x0, entry.z0, entry.x1, entry.z1);
        uniforms.rrWaterLevel.value[slot] = entry.level;
        fogs[slot * 4] = fog ? fog.x : plain[0]; fogs[slot * 4 + 1] = fog ? fog.y : plain[1]; fogs[slot * 4 + 2] = fog ? fog.z : plain[2]; fogs[slot * 4 + 3] = fog ? fog.w : plain[3];
    }
};

/**
 * The sheet the camera's eye is in, of the first `count` volumes: the one
 * whose water covers the eye's own cell with its surface above the eye. A
 * volume's box holds dry land too (a lake's box takes in its banks and
 * whatever pond lies in a corner of it), so the sheet is asked, not the box.
 * Where two sheets cover the cell (a river running into a lake) the higher
 * surface wins: it is the one a swimmer is at and the one seen from above.
 * Null when the eye is in none. Each volume is marked `_rrAside` when its
 * box holds the eye under its level.
 */
Reactor3D.waterEyeSheet = function(water, count, camera) {
    const world = this._waterEyeWorld || (this._waterEyeWorld = new THREE.Vector3());
    const point = this._waterEyePoint || (this._waterEyePoint = new THREE.Vector3());
    // A camera with no parent stands where its position says (its world matrix is written as it draws).
    if (camera.parent) world.setFromMatrixPosition(camera.matrixWorld); else world.copy(camera.position);
    let best = null, top = -Infinity;
    for (let i = 0; i < count; i++) {
        const entry = water[i], region = entry.region;
        entry._rrAside = world.y < entry.level && world.x >= entry.x0 && world.x <= entry.x1 && world.z >= entry.z0 && world.z <= entry.z1;
        if (!region || !entry.inverse) continue;
        point.copy(world).applyMatrix4(entry.inverse);
        const x = Math.floor(point.x), y = Math.floor(point.z);
        if (!this.waterCovers(region, x, y)) continue;
        const level = region.path ? this.riverCellLevel(region, x, y) : region.level;
        if (point.y < level && level > top) { best = region; top = level; }
    }
    return best;
};

/** Whether a world point is under one of the scene's water sheets (the eye, for the underwater wash). */
Reactor3D.underWaterAt = function(scene, x, y, z) {
    const water = scene && scene.userData && scene.userData.rrWater;
    if (!water) return null;
    for (const sheet of water) if (y < sheet.level && x >= sheet.x0 && x <= sheet.x1 && z >= sheet.z0 && z <= sheet.z1) return sheet;
    return null;
};

Reactor3D.WATER_VOLUME_GLSL = [
    "uniform int rrWaterCount;",
    "uniform vec4 rrWaterBox[" + 4 + "];",
    "uniform float rrWaterLevel[" + 4 + "];",
    "uniform vec4 rrWaterFog[" + 4 + "];",
    "varying vec3 vRRWaterPos;",
    // The map under this one (Reactor3D.Levels) is not in this map's water: what lies under its top, over its
    // own tiles (`rrLvlFoot`: x0, z0, x1, z1), keeps its colour. A lake beside a hill laid its haze over the
    // room inside the hill, seen down the opening (owner, 2026-11-13).
    "uniform vec4 rrLvlFoot;",
    "uniform float rrLvlTop;",
    "vec3 rrWaterTint(vec3 color) {",
    "	if (rrWaterCount == 0) return color;",
    "	vec3 P = vRRWaterPos, C = cameraPosition;",
    "	if (P.y < rrLvlTop && P.x > rrLvlFoot.x && P.z > rrLvlFoot.y && P.x < rrLvlFoot.z && P.z < rrLvlFoot.w) return color;",
    // In the order loaded (useSceneWater): the sheet the eye is in comes last, so its colour is the one seen.
    "	for (int i = 0; i < 4; i++) {",
    "		if (i >= rrWaterCount) break;",
    "		float yc = C.y - rrWaterLevel[i], yp = P.y - rrWaterLevel[i];",
    "		if (yc >= 0.0 && yp >= 0.0) continue;",
    // A to B: the stretch of the line of sight under this sheet's level.
    "		vec3 A = C, B = P;",
    "		if (yc >= 0.0) A = mix(C, P, yc / (yc - yp));",
    "		else if (yp >= 0.0) B = mix(C, P, yc / (yc - yp));",
    // Of that, only what lies over the sheet's own box is in its water: another sheet's water beside it is not.
    "		vec4 b = rrWaterBox[i];",
    "		vec2 d = B.xz - A.xz;",
    "		d = mix(d, vec2(1e-5), step(abs(d), vec2(1e-5)));",
    "		vec2 lo = (b.xy - A.xz) / d, hi = (b.zw - A.xz) / d;",
    "		vec2 rrIn = min(lo, hi), rrOut = max(lo, hi);",
    "		float span = min(min(rrOut.x, rrOut.y), 1.0) - max(max(rrIn.x, rrIn.y), 0.0);",
    "		if (span <= 0.0) continue;",
    "		vec4 rrFog = rrWaterFog[i];",
    "		color = mix(color, rrFog.rgb, 1.0 - exp(-length(B - A) * span * rrFog.a));",
    "	}",
    "	return color;",
    "}"
].join("\n");

/** The water volume on a material: its fragments dim through the water in front of them. The water sheet itself is exempt. */
Reactor3D.injectWaterVolume = function(material, shader) {
    if (!shader || (material && material.__reactorWater) || shader.fragmentShader.indexOf("#include <opaque_fragment>") < 0) return;
    const uniforms = this.waterVolumeUniforms();
    for (const key of Object.keys(uniforms)) shader.uniforms[key] = uniforms[key];
    const under = this.Levels && this.Levels.cutUniforms ? this.Levels.cutUniforms() : null;
    shader.uniforms.rrLvlFoot = under ? under.rrLvlFoot : { value: new Float32Array(4) };
    shader.uniforms.rrLvlTop = under ? under.rrLvlTop : { value: -1e9 };
    shader.vertexShader = "varying vec3 vRRWaterPos;\n" + shader.vertexShader.replace(
        "#include <project_vertex>",
        this.worldPositionGlsl("vRRWaterPos"));
    // A lit surface also takes glowing water's sheen (its program has the light's own reading of that water), under the water's tint.
    const sheen = this.WaterLight && shader.fragmentShader.indexOf("vec3 rrWaterShone") >= 0 ? this.WaterLight.SHEEN_GLSL + "\n" : "";
    shader.fragmentShader = this.WATER_VOLUME_GLSL + "\n" + shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        sheen + "outgoingLight = rrWaterTint(outgoingLight);\n#include <opaque_fragment>");
};

/**
 * A material whose surface is not drawn inside the map under this one (Reactor3D.Levels: `rrLvlFoot`, `rrLvlTop`):
 * a water sheet is laid over its whole box at its level, under a hill too, and showed inside the room in the hill.
 */
Reactor3D.keepOutOfLevel = function(material) {
    if (!material || material.__reactorOutOfLevel) return material;
    material.__reactorOutOfLevel = true;
    const earlier = material.onBeforeCompile, ownKey = Object.prototype.hasOwnProperty.call(material, "customProgramCacheKey") ? material.customProgramCacheKey : null;
    const said = typeof earlier === "function" ? earlier.toString() : "";
    material.onBeforeCompile = function(shader, renderer) {
        if (typeof earlier === "function") earlier.call(this, shader, renderer);
        const under = Reactor3D.Levels && Reactor3D.Levels.cutUniforms ? Reactor3D.Levels.cutUniforms() : null;
        if (!under || shader.fragmentShader.indexOf("vRRUnderPos") >= 0 || shader.fragmentShader.indexOf("void main() {") < 0) return;
        if (!shader.uniforms.rrLvlFoot) { shader.uniforms.rrLvlFoot = under.rrLvlFoot; shader.uniforms.rrLvlTop = under.rrLvlTop; }
        const declared = shader.fragmentShader.indexOf("uniform vec4 rrLvlFoot;") >= 0;
        shader.vertexShader = "varying vec3 vRRUnderPos;\n" + shader.vertexShader.replace("#include <project_vertex>", Reactor3D.worldPositionGlsl("vRRUnderPos"));
        shader.fragmentShader = "varying vec3 vRRUnderPos;\n" + (declared ? "" : "uniform vec4 rrLvlFoot;\nuniform float rrLvlTop;\n") + shader.fragmentShader.replace("void main() {",
            "void main() {\n\tif (vRRUnderPos.y < rrLvlTop && vRRUnderPos.x > rrLvlFoot.x && vRRUnderPos.z > rrLvlFoot.y && vRRUnderPos.x < rrLvlFoot.z && vRRUnderPos.z < rrLvlFoot.w) discard;");
    };
    material.customProgramCacheKey = function() { return (ownKey ? ownKey.call(this) : said) + "|out-of-level"; };
    return material;
};

/** The water volume on a material that is not lit (the sky). */
Reactor3D.waterVolumeMaterial = function(material) {
    if (!material || material.__reactorWaterVolume) return material;
    material.__reactorWaterVolume = true;
    const earlier = material.onBeforeCompile;
    material.onBeforeCompile = function(shader, renderer) {
        if (typeof earlier === "function") earlier.call(this, shader, renderer);
        Reactor3D.injectWaterVolume(this, shader);
    };
    const earlierKey = material.customProgramCacheKey;
    material.customProgramCacheKey = function() { return (typeof earlierKey === "function" ? earlierKey.call(this) : "") + "|water-volume"; };
    return material;
};

//-----------------------------------------------------------------------------
// Reflections
//
// A shiny surface (chrome, polished metal, glossy paint, mercury water)
// mirrors the world around it. The world is captured into a small cube
// map, one face a frame so the cost is spread thin: from inside the nearest
// mirror-bright model when there is one (so it shows what stands before
// it, the party too), else from the camera. The face that looks back toward
// the camera, the one a mirror shows, is taken every other frame; the rest
// in turn between. While a face is drawn, anything shiny in it reads the
// fixed studio gradient, so no draw reads the cube it is writing. Rougher
// surfaces read a blurrier mip level. Until the first capture completes, and
// on a weak GPU always, the studio gradient stands in.

/** The cube capture's face size: sharp enough to read a room in chrome (half on a middling GPU, see `reflectionSize`). */
Reactor3D.REFLECTION_SIZE = 512;
Reactor3D.reflectionSize = function() { return this.tier() === "full" ? this.REFLECTION_SIZE : this.REFLECTION_SIZE / 2; };
/** The brightest a shiny surface's sun highlight gets, times the sun's color. */
Reactor3D.SHINE_HIGHLIGHT_MAX = 4;
/** The sharpest mip a shiny surface reads from the live capture: 2 is a 128-texel face at 512. */
Reactor3D.REFLECTION_MIN_LOD = 2;

Reactor3D.Reflections = {
    _target: null,
    _camera: null,
    _face: 0,
    _tick: 0,
    _uniforms: null,
    _capturing: false,
    /** Set when something shiny is in the scene; a scene with none never captures. */
    wanted: false,
    // Frames counted by the capture's step, and the last one whose main draw showed anything shiny.
    _frame: 0,
    _shownFrame: -1,

    uniforms() {
        if (!this._uniforms) {
            // rrEnvProbe: where the live capture stood (xyz) and how far off its world is taken
            // to lie (w, 0 for infinitely far: the studio, or a capture from the camera).
            // rrSkyLight: the studio gradient's tint at the map's time of day (a live capture sees the dome itself).
            this._uniforms = { rrEnvMap: { value: null }, rrEnvMaxLod: { value: 0 }, rrEnvFlip: { value: -1 }, rrEnvProbe: { value: new THREE.Vector4(0, 0, 0, 0) }, rrEnvProbeReach: { value: 0 }, rrSkyLight: { value: new THREE.Vector3(1, 1, 1) } };
        }
        if (!this._uniforms.rrEnvMap.value && Reactor3D.studioEnvMap) {
            this._uniforms.rrEnvMap.value = Reactor3D.studioEnvMap();
            this._uniforms.rrEnvFlip.value = -1;
            this._uniforms.rrEnvMaxLod.value = 0;
        }
        return this._uniforms;
    },

    /** On weak GPUs, capture the 6 cube faces once per map at WEAK_SIZE and reuse statically (0 ms/frame steady state). */
    WEAK_STATIC_CAPTURE: true,
    WEAK_SIZE: 64,

    _captureSize() {
        if (this.WEAK_STATIC_CAPTURE && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu()) return this.WEAK_SIZE || 64;
        return Reactor3D.reflectionSize();
    },

    enabled() {
        const weak = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        return this.wanted && typeof THREE !== "undefined" && (!weak || this.WEAK_STATIC_CAPTURE);
    },

    _ensure() {
        if (this._target) return;
        this._target = new THREE.WebGLCubeRenderTarget(this._captureSize(), {
            generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter
        });
        Reactor3D.sharePassOutput(this._target);
        this._camera = new THREE.CubeCamera(0.1, 400, this._target);
    },

    /** The cube face (three's order: +x, -x, +y, -y, +z, -z) that looks along `d`. */
    faceToward(d) {
        const ax = Math.abs(d.x), ay = Math.abs(d.y), az = Math.abs(d.z);
        if (ax >= ay && ax >= az) return d.x >= 0 ? 0 : 1;
        if (ay >= az) return d.y >= 0 ? 2 : 3;
        return d.z >= 0 ? 4 : 5;
    },

    /**
     * One face of the capture from `position`. `hidden` stays out of it (the
     * model the capture stands in, or the characters when it stands at the
     * camera) along with the shadow pass's sentinel: drawing it here ran the
     * shadow maps mid-face and lost which face was bound (the old flicker).
     * `toward`, a point (the camera), picks the face taken every other frame.
     * `radius`, when given, is how far off the captured world is taken to lie
     * (the party's distance from a mirror), so a flat mirror shows it in place.
     */
    update(renderer, scene, position, hidden, toward, radius, reach) {
        if (!this.enabled() || !renderer || !scene || !position) return;
        this._ensure();
        const cube = this._camera;
        // three turns a cube camera's six faces only inside its own update(), which this
        // capture does not call (it draws one face a frame): turned here, or all six look one way.
        if (cube.coordinateSystem !== renderer.coordinateSystem && cube.updateCoordinateSystem) {
            cube.coordinateSystem = renderer.coordinateSystem;
            cube.updateCoordinateSystem();
        }
        cube.position.set(position.x, position.y, position.z);
        cube.updateMatrixWorld(true);
        // No sky behind the world (no background, no dome): its shiny surfaces reflect the dark while it is captured (`bind`).
        const dome = scene.userData && scene.userData.rrSkyDome;
        this._skyless = !scene.background && !(dome && dome.parent && dome.visible !== false);
        // Another renderer (the battle room after the map): its copy of the cube starts empty.
        if (this._renderer && this._renderer !== renderer) { this._ready = false; this._tick = 0; this._face = 0; }
        this._tick++;
        let face;
        if (toward && this._ready && this._tick % 2 === 0) {
            face = this.faceToward({ x: toward.x - position.x, y: toward.y - position.y, z: toward.z - position.z });
        } else {
            face = this._face;
            this._face = (this._face + 1) % 6;
        }
        const camera = cube.children[face];
        const previous = renderer.getRenderTarget();
        const autoClear = renderer.autoClear;
        renderer.autoClear = true;
        const shadowSentinel = Reactor3D.Shadows && Reactor3D.Shadows._sentinel;
        const hide = (hidden || []).concat(shadowSentinel ? [shadowSentinel] : []).filter(object => object && object.visible);
        for (const object of hide) object.visible = false;
        this._capturing = true;
        try {
            // A deferred face follows the main draw, which left the live
            // cube in the shared sampler. Water with reflect=0 still has
            // that sampler in its shader, but no reflective-material hook
            // to change it. Bind the safe inputs for the entire capture
            // before any mesh can read the cube it is being drawn into.
            this.bind(renderer);
            renderer.setRenderTarget(this._target, face);
            const walk = Reactor3D.SceneWalk && Reactor3D.SceneWalk.hold ? Reactor3D.SceneWalk.hold(scene, true) : null;
            const detail = Reactor3D.GeometryDetail;
            const swaps = detail && !detail._active ? detail.begin(scene, camera, this._captureSize()) : null;
            if (swaps) detail._active = swaps;
            const fCull = Reactor3D.FrustumCullHolders ? Reactor3D.FrustumCullHolders.begin(scene, camera) : null;
            const iCull = Reactor3D.InstanceCull ? Reactor3D.InstanceCull.hide(scene, camera) : null;
            const warming = Reactor3D.ShaderWarmup ? Reactor3D.ShaderWarmup.passHide(renderer, scene, camera, "cube") : null;
            const bones = Reactor3D.SkeletonUpdates;
            const draw = () => Reactor3D.withSkyAt(scene, position, () => renderer.render(scene, camera));
            try { if (bones && bones.still) bones.still(draw); else draw(); }
            finally {
                if (warming) Reactor3D.ShaderWarmup.show(warming);
                if (iCull) Reactor3D.InstanceCull.show(iCull);
                if (fCull) Reactor3D.FrustumCullHolders.end(fCull);
                if (swaps) { detail.end(swaps); detail._active = null; }
                if (walk) Reactor3D.SceneWalk.release(walk);
            }
        } finally {
            this._capturing = false;
            for (const object of hide) object.visible = true;
            renderer.setRenderTarget(previous);
            renderer.autoClear = autoClear;
        }
        this._renderer = renderer;
        this._probe = this._probe || new THREE.Vector4();
        this._probe.set(position.x, position.y, position.z, Number(radius) > 0 ? Number(radius) : 0);
        // How far from the capture the correction holds: the model it stands in. Beyond, direction only.
        this._probeReach = Number(reach) > 0 ? Number(reach) : 0;
        if (this._face === 0 && !this._ready && this._tick >= 6) this._ready = true;
    },

    /**
     * What a shiny material reflects in the renderer about to draw it: the
     * capture in the renderer that made it, the studio gradient anywhere else
     * (a preview, a battle room). A cube drawn in one context is nothing in another.
     */
    bind(renderer) {
        const uniforms = this.uniforms();
        if (Reactor3D.daylight && Reactor3D._skyFollows) { const sky = Reactor3D.daylight().skyLinear; uniforms.rrSkyLight.value.set(sky[0], sky[1], sky[2]); }
        else uniforms.rrSkyLight.value.set(1, 1, 1);
        // Something shiny is on screen this frame (its own draw, not a capture or a mirror picture).
        if (!this._capturing && !(Reactor3D.Mirrors && Reactor3D.Mirrors._rendering)) this._shownFrame = this._frame;
        // While a face is being drawn the cube is the target: whatever shines in that face reads the studio.
        const live = this._ready && this._target && renderer === this._renderer && !this._capturing;
        // The capture of a map with no sky: what shines in it reflects the dark, not the studio's sky (`darkEnvMap`).
        const dark = !live && this._capturing && this._skyless && Reactor3D.darkEnvMap ? Reactor3D.darkEnvMap() : null;
        const texture = live ? this._target.texture : dark || (Reactor3D.studioEnvMap ? Reactor3D.studioEnvMap() : null);
        if (live && this._probe) uniforms.rrEnvProbe.value.copy(this._probe); else uniforms.rrEnvProbe.value.set(0, 0, 0, 0);
        // Negative: no live capture (the studio), direction only. Else the capture's own model within
        // its reach uses the measured radius, and everything else a sphere past itself.
        uniforms.rrEnvProbeReach.value = live ? (this._probeReach || 0) : -1;
        // The mirror pictures: the main draw of the renderer that made them only (a mirror's own
        // draws set their slots themselves; a capture and any other renderer see none).
        const mirrors = Reactor3D.Mirrors;
        // A capture sees the mirrors at their whole pictures (`applyCapture`): with none, its mirror walls reflected only
        // the capture itself, so a room of mirrors held nothing but sky, and every edge of a mirror showed it.
        if (mirrors && !mirrors._rendering) {
            if (this._capturing && renderer === mirrors._renderer) mirrors.applyCapture(this._probe);
            else mirrors.apply(renderer === mirrors._renderer && !this._capturing);
        }
        if (uniforms.rrEnvMap.value === texture) return;
        uniforms.rrEnvMap.value = texture;
        uniforms.rrEnvFlip.value = live ? 1 : -1;
        uniforms.rrEnvMaxLod.value = live ? Math.log2(this._captureSize()) : 0;
    },

    /**
     * Once the cube is whole, an update's face is drawn on the next refresh
     * with no update, or with the next update when none came between
     * (`Reactor3D.prepareReflections`); false draws it in its own update.
     */
    SPARE_REFRESH: true,
    /** Updates per face drawn once the cube is whole (`prepareReflections`); 1 draws a face every update, as before. */
    UPDATES_PER_FACE: 2,
    /** The face the last update left to a spare refresh: what it was drawn with, or null. */
    _owed: null,

    /** On a refresh with no update: the face owed, from where the camera stands now. */
    takeOwed(renderer, mapScene, scene) {
        const owed = this._owed;
        if (!owed || owed.renderer !== renderer || owed.mapScene !== mapScene || owed.scene !== scene) return;
        this._owed = null;
        if (!this.enabled() || !mapScene.reflectionProbe) return;
        const probe = mapScene.reflectionProbe(owed.camera);
        if (!probe) return;
        renderer.resetState();
        this.update(renderer, scene, probe.position, probe.hidden, probe.toward, probe.radius, probe.reach);
    },

    /**
     * Whether this frame's capture can wait: once the cube is whole, a frame
     * after one that showed nothing shiny takes no face (the capture was most
     * of the reflection cost on a map whose chrome is off screen). The frame
     * something shiny shows, the capture goes on.
     */
    idle() {
        if (this._ready && this.WEAK_STATIC_CAPTURE && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu()) return true;
        if (this._ready && typeof SceneManager !== "undefined" && SceneManager && SceneManager._scene && SceneManager._scene._spriteset && typeof Graphics !== "undefined" && Graphics) {
            const adopted = SceneManager._scene._spriteset._reactor3dAdoptedAt || 0;
            if (adopted > 0) { const age = Graphics.frameCount - adopted; if (age >= 0 && age <= 4) return true; }
        }
        return !!this._ready && this._shownFrame < this._frame - 1;
    },

    /** A material that reads the reflections picks them per renderer as it draws. */
    hook(material) {
        if (!material || material.__reactorReflects) return;
        material.__reactorReflects = true;
        const before = material.onBeforeRender;
        material.onBeforeRender = function(renderer) {
            if (typeof before === "function") before.apply(this, arguments);
            Reactor3D.Reflections.bind(renderer);
        };
    },

    /**
     * A border crossed without a break (`Neighbors.adopt`): the world drawn is
     * the same, now counted from the map entered, whose first tile stood at
     * `offset` (x, z). The capture goes on as it was: where it was taken moves
     * with the world, and what shines still shines. Only the face owed from
     * the map left is dropped (it names that map's scene).
     */
    shift(offset) {
        if (this._probe && offset) { this._probe.x -= Number(offset.x) || 0; this._probe.z -= Number(offset.z) || 0; }
        this._owed = null;
        const record = this._owedRecord;
        if (record) record.renderer = record.mapScene = record.scene = record.camera = null;
    },

    /** A new map: no capture carries over, and nothing is known to shine yet. */
    reset() {
        this.wanted = false;
        this._face = 0;
        this._tick = 0;
        this._frame = 0;
        this._shownFrame = -1;
        this._ready = false;
        this._owed = null;
        // The record the owed face reuses lets the last map's scene go.
        const record = this._owedRecord;
        if (record) record.renderer = record.mapScene = record.scene = record.camera = null;
        if (this._uniforms) this._uniforms.rrEnvMap.value = null;
        if (Reactor3D.Mirrors) Reactor3D.Mirrors.reset();
    }
};

//-----------------------------------------------------------------------------
// Mirrors
//
// A mirror finish (a model reflecting fully and perfectly smooth) shows the
// world as a mirror does, sharp and in place, the party included: the flat
// panel of it that faces the camera is a plane, the scene is drawn again
// from the camera reflected in that plane (clipped at the plane, so nothing
// behind the panel shows), and the panel's fragments read that picture at
// their own place on screen. Two mirror models facing each other reflect
// each other, and each other's reflections, MIRROR_DEPTH times over (a
// house of mirrors), each level at half the size of the last. Surfaces off
// the panel keep the cube capture. Only near the camera, never on a weak GPU.

/**
 * Draw with the sky dome around `position` (a mirror's or the capture's eye), then put it back:
 * the dome follows the main camera, and a reflected eye stood outside it looking at nothing.
 */
Reactor3D._waterCutSuppressed = 0;
Reactor3D.withoutWaterOrCut = function(fn) {
    if (this._waterCutSuppressed++ > 0) {
        try { return fn(); } finally { this._waterCutSuppressed--; }
    }
    const volume = this.waterVolumeUniforms ? this.waterVolumeUniforms() : null;
    const count = volume ? volume.rrWaterCount.value : 0;
    if (volume) volume.rrWaterCount.value = 0;
    const cut = this._cutawayUniforms || null;
    const cutTop = cut ? cut.rrCutTop.value : 0, cutRadius = cut ? cut.rrCutRadius.value : 0;
    if (cut) { cut.rrCutTop.value = 1e9; cut.rrCutRadius.value = 0; }
    try { return fn(); }
    finally {
        this._waterCutSuppressed--;
        if (volume) volume.rrWaterCount.value = count;
        if (cut) { cut.rrCutTop.value = cutTop; cut.rrCutRadius.value = cutRadius; }
    }
};

Reactor3D.withSkyAt = function(scene, position, draw) {
    const run = () => {
        const dome = scene && scene.userData && scene.userData.rrSkyDome;
        if (!dome || !dome.parent || !position) return draw();
        const saved = this._skySavedPos || (this._skySavedPos = new THREE.Vector3());
        const sx = dome.position.x, sy = dome.position.y, sz = dome.position.z;
        saved.set(sx, sy, sz);
        dome.position.set(position.x, position.y, position.z);
        dome.updateMatrix(); dome.updateMatrixWorld(true);
        try { return draw(); }
        finally { dome.position.set(sx, sy, sz); dome.updateMatrix(); dome.updateMatrixWorld(true); }
    };
    return this._waterCutSuppressed > 0 ? run() : this.withoutWaterOrCut(run);
};

/** How many reflections inside the first a mirror's picture goes (each level another draw of the scene, `Mirrors.plan`). */
Reactor3D.MIRROR_DEPTH = 4;
/**
 * How many mirror pictures a frame draws, largest on screen first (`Mirrors.plan`): on a full GPU, and a middling one.
 * Against a wall of the Mirror Room the third reflection (the near wall again, through the far one) fills half the
 * view: three levels and twelve draws left what it shows to the whole pictures, blurred and out of place (owner,
 * 2026-11-25).
 */
Reactor3D.MIRROR_DRAWS = 16;
Reactor3D.MIRROR_DRAWS_MIDDLING = 5;
/**
 * Each level's picture size, a share of the view's: the mirror on screen, the one seen in it, the next. Every
 * picture lies on the view's own pixels and only its part of them is drawn, so a level at full size costs no more
 * than what it covers. Each level was half the last: the second reflection was blurred (owner, 2026-11-25).
 */
Reactor3D.MIRROR_LEVEL_SCALE = [1, 1, 0.75, 0.5, 0.5];
/**
 * How much more a reflection drawn last refresh weighs when the frame's draws are shared out (`Mirrors.plan`): two
 * of nearly one size took turns refresh by refresh as the head bobbed, and the one left out showed the mirror's
 * whole picture, another angle of another place, every other frame (owner, 2026-11-25). 1: no preference.
 */
Reactor3D.MIRROR_KEEP = 1.5;
/** What a mirror seen straight from the eye adds to its weight (`Mirrors.plan`): enough to come before every reflection. */
Reactor3D.MIRROR_DIRECT_FIRST = 100;
/** How far off a mirror wall's glass (tiles) a character's eyes stay in the mirror pictures (`Mirrors.clearOfGlass`): a face's depth. */
Reactor3D.MIRROR_GLASS_CLEAR = 0.15;
/** How far past its part of the view a mirror's picture is drawn (the view is 2 across): a view turned since reads past it. */
Reactor3D.MIRROR_AREA_MARGIN = 0.08;
/**
 * Past the pictures the frame draws, a mirror seen in a mirror shows that plane's whole picture (`Mirrors._last`,
 * `renderCovers`) instead of the cube capture: it holds that mirror's own reflections at the last frame's, so each
 * frame adds a reflection, and two facing mirrors repeat without end, as they do in life, for one small draw a
 * mirror. The capture had stood there: in a room walled with mirrors it holds nothing but the sky (its walls
 * reflect only the capture itself), and a point capture bends what is near (the Demo's Mirror Room: sky past the
 * second reflection and the ceiling bent into arches, owner, 2026-11-17). False: the capture.
 */
Reactor3D.MIRROR_FEEDBACK = true;
/**
 * What a mirror keeps of the light at each reflection inside a reflection (the main view's own mirror keeps all of
 * its picture): a silvered glass returns about nine parts in ten, and the far reflections of two facing mirrors
 * fade into the dark as they do in life rather than ending at a seam.
 */
Reactor3D.MIRROR_BOUNCE_GAIN = 0.88;
/** The share of the frame's size water's mirror picture is drawn at (1: the frame's). */
Reactor3D.MIRROR_WATER_SCALE = 1;
/** How far off a panel's plane (tiles) a fragment still takes the mirror picture. */
Reactor3D.MIRROR_TOLERANCE = 0.3;
/** The roughest surface that reads it: a brushed wall a mirror hangs on showed a face, sharp, beside the glass. */
Reactor3D.MIRROR_ROUGHEST = 0.24;
/**
 * A picture the world is drawn into for a surface to reflect (a mirror's,
 * the reflection cube) is written as the main passes are: sRGB, in plain
 * RGBA8 (see `Viewport.createTarget`). Output colour space is part of a
 * program's identity, and a pass drawn linear made three look every
 * material's program up again on each change of pass. The shaders reading
 * these pictures decode them (`SRGB_DECODE_GLSL`); the studio cube, an sRGB
 * image the GPU decodes itself, is read as it is.
 */
Reactor3D.sharePassOutput = function(target) {
    target.texture.colorSpace = THREE.SRGBColorSpace;
    target.texture.internalFormat = "RGBA8";
    target.isXRRenderTarget = true;
    return target;
};
/** sRGB bytes to linear light, declared once however many snippets ask for it. */
Reactor3D.SRGB_DECODE_GLSL = [
    "#ifndef RR_SRGB_DECODE",
    "#define RR_SRGB_DECODE",
    "vec3 rrSRGBToLinear(vec3 c) { return mix(c * 0.0773993808, pow(c * 0.9478672986 + vec3(0.0521327014), vec3(2.4)), vec3(greaterThan(c, vec3(0.04045)))); }",
    "#endif"
].join("\n");

/** The mirror slots' uniforms, declared for a fragment shader. */
Reactor3D.mirrorUniformDeclarations = function() {
    const lines = [this.SRGB_DECODE_GLSL];
    for (let slot = 0; slot < this.MIRROR_SLOTS; slot++) lines.push("uniform float rrMirrorOn" + slot + ";", "uniform vec4 rrMirrorPlane" + slot + ";", "uniform mat4 rrMirrorMatrix" + slot + ";", "uniform sampler2D rrMirrorMap" + slot + ";", "uniform vec4 rrMirrorArea" + slot + ";");
    return lines.join("\n");
};

/** How far past a mirror picture's drawn area a lookup still reads its edge, in picture widths (`mirrorLookup`). */
Reactor3D.MIRROR_EDGE_REACH = 0.1;

/**
 * The fragment code that takes the first mirror slot this fragment lies on
 * (`on(slot)` says whether it does) and writes its picture into `target`,
 * the lookup nudged by `offset` (water's ripple) and scaled by `scale`.
 */
Reactor3D.mirrorLookup = function(target, on, offset, scale) {
    const lines = [];
    for (let slot = 0; slot < this.MIRROR_SLOTS; slot++) {
        lines.push((slot ? "\t} else if (" : "\tif (") + "rrMirrorOn" + slot + " > 0.5 && " + on(slot) + ") {",
            "\t\tvec4 rrMC = rrMirrorMatrix" + slot + " * vec4(vRRWorldPos, 1.0); vec2 rrMU = rrMC.xy / rrMC.w" + (offset ? " + " + offset : "") + ";",
            // A lookup a little past the drawn area reads the area's edge. The picture is drawn for the camera of the
            // last update and read by every refresh until the next: a view turned since has water at its side
            // that the picture's area ends short of, and that strip fell back to the capture (a straight edge down
            // a lake, growing and snapping back as the view turned; owner, 2026-11-14). Far past it (water just
            // come into sight, no picture yet) the capture still stands in.
            "\t\tvec2 rrMA = clamp(rrMU, rrMirrorArea" + slot + ".xy, rrMirrorArea" + slot + ".zw);",
            // A slot at 2 holds the last frame's picture (Mirrors.feedback), drawn for another eye: read only where it
            // was drawn (its edge stretched across the gap read as dark wedges), and dark past it, the far end of a
            // tunnel of mirrors, rather than the capture's sky.
            "\t\tfloat rrMR = rrMirrorOn" + slot + " > 1.5 ? 0.0001 : " + Reactor3D.MIRROR_EDGE_REACH.toFixed(3) + ";",
            "\t\tif (rrMC.w > 0.0 && rrMirrorArea" + slot + ".z > rrMirrorArea" + slot + ".x && all(lessThan(abs(rrMU - rrMA), vec2(rrMR)))) " + target + " = rrSRGBToLinear(textureLod(rrMirrorMap" + slot + ", rrMA, 0.0).rgb) * " + scale + ";",
            "\t\telse if (rrMirrorOn" + slot + " > 1.5) " + target + " = vec3(0.0);");
    }
    lines.push("\t}");
    return lines.join("\n");
};

/** A model with a flat face this share of its surface or more can be a planar mirror (see `mirrorPanels`). */
Reactor3D.MIRROR_FLAT_SHARE = 0.15;
/** How close (tiles) a mirror must stand to the camera: off screen (the one another reflects), and in view. */
Reactor3D.MIRROR_PLANE_REACH = 60;
Reactor3D.MIRROR_VIEW_REACH = 250;
/** How many mirror pictures one draw reads (the shader's slots): the view's mirrors, or those a mirror's picture shows. */
Reactor3D.MIRROR_SLOTS = 4;
/**
 * How many mirror planes a frame takes on a full GPU (a middling one, two): each draw gives its slots to those it
 * shows. Four, the slots, had gone to a room's four walls, and the jambs of its door (thin mirror faces across the
 * doorway) never had a picture: the capture's blur (Mirror Room, owner, 2026-11-25).
 */
Reactor3D.MIRROR_PLANES = 8;
/** Mirror pictures at the view's render scale; false draws them at the screen's size whatever the view is drawn at. */
Reactor3D.MIRROR_AT_VIEW_SCALE = true;

/**
 * Whether a water sheet put a pixel on screen in the game's own draw, from an
 * occlusion query round each sheet's draw. A sheet's mirror picture is another
 * draw of the whole scene, and a lake behind a hill or a house took one on
 * every frame its bounds touched the view (North Haven's village square, no
 * water in sight: three pictures a frame, half the frame's CPU). The answer
 * comes a frame or two after the draw, so a sheet keeps its picture for HOLD
 * frames after its last pixel. Only in a game: the editor draws a frame when
 * something changes, and an answer would wait for the next one.
 *
 * A built mirror (a piece with a mirror finish) is asked the same way: a washroom's mirrors rooms away behind
 * walls were drawn every frame anywhere they fell inside the view's cone (2026-12-31). It is drawn after the
 * other solid pieces, so the walls in front of it are already there when it is asked about.
 */
Reactor3D.WaterSight = {
    /** The kill switch: false gives every sheet in the view its picture, as before. */
    enabled: true,
    HOLD: 30,
    _frame: 0,
    _camera: null,

    active() {
        return this.enabled !== false && typeof Graphics !== "undefined" && typeof SceneManager !== "undefined";
    },

    /** A frame's reflections begin: `camera` is the one whose draws are asked about. */
    begin(camera) {
        this._frame++;
        this._camera = camera;
    },

    /** The sheet's draws ask from now on; it counts as seen until the first answers are in. */
    watch(mesh) {
        const sight = this;
        // Every sheet, for the mirror's screen area (Mirrors.waterArea): a sheet at a mirror's level reads its picture.
        if (mesh.userData.pieceChunk === undefined) (this.sheets || (this.sheets = new Set())).add(mesh);
        mesh.userData.rrSight = { seen: this._frame, query: null, open: null, gl: null, generation: -1 };
        mesh.onBeforeRender = function(renderer, scene, camera) { sight._before(this, renderer, camera); };
        mesh.onAfterRender = function() { sight._after(this); };
    },

    /**
     * A sheet taken away (its water laid again, its map cleared): it leaves the set, which held every sheet ever
     * watched with its geometry and material until a mirror next weighed its water, and its last question is deleted.
     */
    forget(mesh) {
        if (this.sheets) this.sheets.delete(mesh);
        const state = mesh.userData && mesh.userData.rrSight;
        if (!state) return;
        // (A query belongs to the context that made it: one from a context since lost went with it.)
        if (state.query && state.gl && state.generation === Reactor3D.contextGeneration && !state.gl.isContextLost()) state.gl.deleteQuery(state.query);
        mesh.userData.rrSight = null;
        delete mesh.onBeforeRender;
        delete mesh.onAfterRender;
    },

    /** Whether the sheet showed within the last HOLD frames. */
    seen(mesh) {
        const state = mesh && mesh.userData && mesh.userData.rrSight;
        return !state || !this.active() || this._frame - state.seen <= this.HOLD;
    },

    _before(mesh, renderer, camera) {
        const state = mesh.userData.rrSight;
        if (!state || camera !== this._camera || !this.active()) return;
        // On the weak tier nobody reads the answer (`Mirrors.update` draws no mirror there), so nothing is asked;
        // the sheet counts as seen, as one just laid does, for when the tier changes.
        if (Reactor3D.isWeakGpu && Reactor3D.isWeakGpu()) { state.seen = this._frame; return; }
        // The frame's own draw only: a mirror's eye and the capture's see other things.
        if (Reactor3D.Mirrors._rendering || (Reactor3D.Reflections && Reactor3D.Reflections._capturing)) return;
        const gl = renderer.getContext();
        if (!gl || typeof gl.beginQuery !== "function" || gl.isContextLost()) return;
        // A query belongs to the context that made it (and a restored context made none of these).
        if (state.gl !== gl || state.generation !== Reactor3D.contextGeneration) { state.query = null; state.gl = gl; state.generation = Reactor3D.contextGeneration; }
        if (state.query) {
            // One question at a time: the next is asked when this one is answered.
            if (!gl.getQueryParameter(state.query, gl.QUERY_RESULT_AVAILABLE)) return;
            if (gl.getQueryParameter(state.query, gl.QUERY_RESULT)) state.seen = this._frame;
            gl.deleteQuery(state.query);
        }
        state.query = gl.createQuery();
        gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, state.query);
        state.open = gl;
    },

    _after(mesh) {
        const state = mesh.userData.rrSight;
        if (!state || !state.open) return;
        const gl = state.open;
        state.open = null;
        gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
    }
};

/** Whether a model is a mirror finish: some lit material reflecting fully and nearly perfectly smooth. */
Reactor3D.isMirrorFinish = function(object) {
    let mirror = false;
    object.traverse(node => {
        if (mirror || !node.isMesh || !node.material) return;
        for (const material of [].concat(node.material)) {
            const shine = this.shineOf(material);
            // Gloss 0.85 and up (gold's 0.85 is 1 - 0.85 = 0.15000000000000002 rough, so the
            // bound leaves room), reflecting nearly fully, keeping little of its paint.
            if (shine && shine.vector.x >= 0.85 && shine.vector.y <= 0.2 && (shine.vector.w || 0) <= 0.5) { mirror = true; break; }
        }
    });
    return mirror;
};

/**
 * A model's flat panels, largest first, in its own frame: `{ normal, d, area }`
 * with the plane dot(x, normal) = d. Worked out once from its triangles
 * (normals and offsets gathered into bins), kept on the model. Models made
 * of the same geometry (three motorcycles of one file) share one answer: each
 * weighs every triangle, a tenth of a second for a detailed vehicle.
 */
Reactor3D._mirrorPanelsOf = new WeakMap();
Reactor3D.mirrorPanels = function(object) {
    if (object.userData.__rrPanels) return object.userData.__rrPanels;
    const meshes = [];
    object.traverse(node => { if (node.isMesh && !node.isSkinnedMesh && node.geometry && node.geometry.attributes.position) meshes.push(node); });
    if (!meshes.length) return [];
    // (Told by its first geometry and every part's size: a vehicle's carved parts are geometry of each model's own.)
    const made = meshes.map(mesh => mesh.geometry.attributes.position.count).join("|"), shared = this._mirrorPanelsOf.get(meshes[0].geometry);
    if (shared && shared.made === made) return (object.userData.__rrPanels = shared.panels);
    object.updateMatrixWorld(true);
    const toLocal = new THREE.Matrix4().copy(object.matrixWorld).invert();
    const box = new THREE.Box3();
    const bins = new Map();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    for (const mesh of meshes) { mesh.geometry.computeBoundingBox?.(); const bb = mesh.geometry.boundingBox; if (bb) box.union(bb.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld))); }
    const step = Math.max(1e-4, box.getSize(new THREE.Vector3()).length() * 0.004);
    for (const mesh of meshes) {
        const m = new THREE.Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld);
        const me = m.elements;
        const pos = mesh.geometry.attributes.position, index = mesh.geometry.index;
        const pa = pos.array, itemSize = pos.itemSize || 3;
        const ia = index ? index.array : null;
        const count = index ? index.count : pos.count;
        const invStep = 1 / step;
        for (let i = 0; i + 2 < count; i += 3) {
            const i0 = (ia ? ia[i] : i) * itemSize, i1 = (ia ? ia[i + 1] : i + 1) * itemSize, i2 = (ia ? ia[i + 2] : i + 2) * itemSize;
            const x0 = pa[i0], y0 = pa[i0 + 1], z0 = pa[i0 + 2];
            const ax = me[0] * x0 + me[4] * y0 + me[8] * z0 + me[12];
            const ay = me[1] * x0 + me[5] * y0 + me[9] * z0 + me[13];
            const az = me[2] * x0 + me[6] * y0 + me[10] * z0 + me[14];
            const x1 = pa[i1], y1 = pa[i1 + 1], z1 = pa[i1 + 2];
            const bx = me[0] * x1 + me[4] * y1 + me[8] * z1 + me[12];
            const by = me[1] * x1 + me[5] * y1 + me[9] * z1 + me[13];
            const bz = me[2] * x1 + me[6] * y1 + me[10] * z1 + me[14];
            const x2 = pa[i2], y2 = pa[i2 + 1], z2 = pa[i2 + 2];
            const cx = me[0] * x2 + me[4] * y2 + me[8] * z2 + me[12];
            const cy = me[1] * x2 + me[5] * y2 + me[9] * z2 + me[13];
            const cz = me[2] * x2 + me[6] * y2 + me[10] * z2 + me[14];
            const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
            const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
            let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
            const twice = Math.sqrt(nx * nx + ny * ny + nz * nz);
            if (twice < 1e-12) continue;
            const invTwice = 1 / twice;
            nx *= invTwice; ny *= invTwice; nz *= invTwice;
            const d = nx * ax + ny * ay + nz * az;
            const knx = Math.round(nx * 20) + 32, kny = Math.round(ny * 20) + 32, knz = Math.round(nz * 20) + 32;
            const kd = Math.round(d * invStep);
            const key = (((knx * 64 + kny) * 64 + knz) * 16777216) + (kd + 8388608);
            let bin = bins.get(key);
            if (!bin) bins.set(key, bin = { nx: 0, ny: 0, nz: 0, d: 0, area: 0, minX: ax, minY: ay, minZ: az, maxX: ax, maxY: ay, maxZ: az });
            const area = twice * 0.5;
            bin.nx += nx * area; bin.ny += ny * area; bin.nz += nz * area; bin.d += d * area; bin.area += area;
            if (ax < bin.minX) bin.minX = ax; if (ax > bin.maxX) bin.maxX = ax;
            if (ay < bin.minY) bin.minY = ay; if (ay > bin.maxY) bin.maxY = ay;
            if (az < bin.minZ) bin.minZ = az; if (az > bin.maxZ) bin.maxZ = az;
            if (bx < bin.minX) bin.minX = bx; if (bx > bin.maxX) bin.maxX = bx;
            if (by < bin.minY) bin.minY = by; if (by > bin.maxY) bin.maxY = by;
            if (bz < bin.minZ) bin.minZ = bz; if (bz > bin.maxZ) bin.maxZ = bz;
            if (cx < bin.minX) bin.minX = cx; if (cx > bin.maxX) bin.maxX = cx;
            if (cy < bin.minY) bin.minY = cy; if (cy > bin.maxY) bin.maxY = cy;
            if (cz < bin.minZ) bin.minZ = cz; if (cz > bin.maxZ) bin.maxZ = cz;
        }
    }
    // Each panel keeps where it lies (its box in the model's frame), so a mirror can pick the one your reflection falls in.
    let total = 0;
    for (const bin of bins.values()) total += bin.area;
    const pad = step * 2;
    const panels = [...bins.values()].sort((p, q) => q.area - p.area).slice(0, 48).map(bin => {
        const normal = new THREE.Vector3(bin.nx, bin.ny, bin.nz).normalize();
        const box = new THREE.Box3(
            new THREE.Vector3(bin.minX - pad, bin.minY - pad, bin.minZ - pad),
            new THREE.Vector3(bin.maxX + pad, bin.maxY + pad, bin.maxZ + pad)
        );
        return { normal, d: bin.d / bin.area, area: bin.area, box };
    });
    // How much of the whole surface its largest flat panel is: a mirror wall is nearly all panel,
    // a faceted hull (a tank) none worth a planar mirror.
    panels.flatShare = total > 0 && panels.length ? panels[0].area / total : 0;
    object.userData.__rrPanels = panels;
    this._mirrorPanelsOf.set(meshes[0].geometry, { made, panels });
    return panels;
};

Reactor3D.Mirrors = {
    /** A flat face narrower than this (of its model's units) is an edge, not a mirror: the room's capture does for it. */
    THIN: 0.2,
    /** But one this many tiles long is a mirror strip of its own. */
    THIN_LONGEST: 8,
    _targets: new Map(),
    _dummy: null,
    _uniforms: null,
    active: false,

    uniforms() {
        if (!this._uniforms) {
            this._uniforms = {};
            for (let slot = 0; slot < Reactor3D.MIRROR_SLOTS; slot++) {
                this._uniforms["rrMirrorOn" + slot] = { value: 0 };
                this._uniforms["rrMirrorPlane" + slot] = { value: new THREE.Vector4(0, 1, 0, -1e6) };
                this._uniforms["rrMirrorMatrix" + slot] = { value: new THREE.Matrix4() };
                this._uniforms["rrMirrorMap" + slot] = { value: this.dummy() };
                // The part of the picture that was drawn (u0, v0, u1, v1): a lookup outside it keeps the capture.
                this._uniforms["rrMirrorArea" + slot] = { value: new THREE.Vector4(0, 0, 1, 1) };
            }
            this._uniforms.rrMirrorTolerance = { value: Reactor3D.MIRROR_TOLERANCE };
            // A mirror finish's share of its picture: 1 in the main view, MIRROR_BOUNCE_GAIN in a mirror's own picture.
            this._uniforms.rrMirrorGain = { value: 1 };
        }
        return this._uniforms;
    },

    dummy() {
        if (!this._dummy) { this._dummy = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); this._dummy.needsUpdate = true; }
        return this._dummy;
    },

    /** A new map: the pictures' targets let go (a full-size colour and depth buffer each), nothing kept from the last map's planes. */
    reset() {
        for (const target of this._targets.values()) target.dispose();
        this._targets.clear();
        this._live = null;
        this._last = null;
        this._chosen = null;
        this._drawnKeys = null;
        this._applied = null;
        this.active = false;
        if (this._uniforms) this.clear();
    },

    /** Every slot off: nothing reads a mirror picture (a preview, a capture, the edge of the recursion). */
    clear() {
        const u = this.uniforms();
        for (let slot = 0; slot < Reactor3D.MIRROR_SLOTS; slot++) { u["rrMirrorOn" + slot].value = 0; u["rrMirrorMap" + slot].value = this.dummy(); u["rrMirrorArea" + slot].value.set(0, 0, 1, 1); }
        u.rrMirrorGain.value = 1;
    },

    target(slot, level, width, height) {
        const key = slot + ":" + level;
        let target = this._targets.get(key);
        if (!target) {
            target = new THREE.WebGLRenderTarget(width, height, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
            Reactor3D.sharePassOutput(target);
            this._targets.set(key, target);
        } else if (target.width !== width || target.height !== height) target.setSize(width, height);
        return target;
    },

    /**
     * The camera `camera` reflected in the plane (normal n, point p), with its near plane on the mirror, and the
     * picture's lookup matrix; false when the camera is behind it. The oblique near plane is made from the plain
     * projection (`camera.userData.rrPlainProjection`, kept on every reflected eye), never from a parent's own
     * oblique one. Worked from that, the near plane still lay on the glass but the depth row came out scaled down:
     * at the second reflection the whole Mirror Room took 0.025 of the depth range (0.7 now), less again at each
     * level after, and a wall's face and its back a tile behind drew in each other's place. The pictures past the
     * first showed walls and floor where the room's reflections should be, read as blurred, oversized stand-ins
     * (owner, 2026-11-25).
     */
    reflect(camera, n, p, out, matrix) {
        // Worked in kept vectors (none outlives this call): eight objects a plane a level a frame otherwise.
        const S = this._reflectScratch || (this._reflectScratch = { camPos: new THREE.Vector3(), view: new THREE.Vector3(), look: new THREE.Vector3(), target: new THREE.Vector3(),
            rotation: new THREE.Matrix4(), plane: new THREE.Plane(), clip: new THREE.Vector4(), q: new THREE.Vector4() });
        const camPos = S.camPos.setFromMatrixPosition(camera.matrixWorld);
        const view = S.view.subVectors(p, camPos);
        if (view.dot(n) > 0) return false;
        view.reflect(n).negate().add(p);
        const rotation = S.rotation.extractRotation(camera.matrixWorld);
        const look = S.look.set(0, 0, -1).applyMatrix4(rotation).add(camPos);
        const target = S.target.subVectors(p, look).reflect(n).negate().add(p);
        out.position.copy(view);
        out.up.set(0, 1, 0).applyMatrix4(rotation).reflect(n);
        out.lookAt(target);
        out.near = camera.near; out.far = camera.far;
        out.updateMatrixWorld(true);
        const plain = (camera.userData && camera.userData.rrPlainProjection) || camera.projectionMatrix;
        out.projectionMatrix.copy(plain);
        (out.userData.rrPlainProjection || (out.userData.rrPlainProjection = new THREE.Matrix4())).copy(plain);
        matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(out.projectionMatrix).multiply(out.matrixWorldInverse);
        // An oblique near plane on the mirror: what stands behind the glass is not drawn.
        const plane = S.plane.setFromNormalAndCoplanarPoint(n, p).applyMatrix4(out.matrixWorldInverse);
        const clip = S.clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
        const e = out.projectionMatrix.elements;
        const q = S.q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
        clip.multiplyScalar(2 / clip.dot(q));
        e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.003; e[14] = clip.w;
        out.projectionMatrixInverse.copy(out.projectionMatrix).invert();
        return true;
    },

    /**
     * Water's picture is drawn only where water at its level can be on
     * screen (`waterArea`), at the same pixels as the whole picture; false
     * draws it whole. A fountain in a corner of the view had the whole
     * reflected world drawn for it every frame.
     */
    WATER_AREA: true,
    /** The frame's own camera, whose pictures `waterArea` narrows (a reflected eye's are drawn whole). */
    _eye: null,

    /**
     * Where, in `camera`'s view (x0, y0, x1, y1 from -1 to 1), a water plane's
     * picture can be read: the part in view of every sheet at its level
     * (any sheet near the plane's level reads the slot: other lakes and the
     * neighbor maps' too), widened by how far a ripple moves a lookup. Null
     * for the whole picture (not water, or the switch off); an empty area
     * when no such water is in view.
     */
    waterArea(plane, camera) {
        const object = plane.object, sheets = Reactor3D.WaterSight && Reactor3D.WaterSight.sheets;
        if (!this.WATER_AREA || !sheets || !camera.isPerspectiveCamera || !object || !object.userData || !object.userData.water || !(plane.normal.y > 0.9)) return null;
        const frustum = this._frustum || (this._frustum = new THREE.Frustum());
        const viewProjection = this._viewProjection || (this._viewProjection = new THREE.Matrix4());
        frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const area = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        // The shader takes water within 0.4 of the plane (the boxes stand a tile off their water for waves).
        const top = plane.d + 0.4, bottom = plane.d - 0.4;
        let reach = 0;
        for (const sheet of sheets) {
            if (!sheet.parent) { sheets.delete(sheet); continue; }
            if (!this.drawn(sheet)) continue;
            const blocks = this.sheetBlocks(sheet);
            if (!blocks.length || blocks.minY > top || blocks.maxY < bottom) continue;
            let inView = false;
            const part = this._part || (this._part = { x0: 0, y0: 0, x1: 0, y1: 0 });
            for (let i = 0; i < blocks.length; i++) {
                const block = blocks[i];
                if (block.min.y > top || block.max.y < bottom || !frustum.intersectsBox(block)) continue;
                inView = true;
                part.x0 = part.y0 = Infinity; part.x1 = part.y1 = -Infinity;
                this.spread(part, block, camera);
                // A block near the eye spreads far past what its water covers: taken tile by tile.
                if ((part.x1 - part.x0) * (part.y1 - part.y0) > this.REFINE_AREA) {
                    for (let j = 0; j < block.tiles.length; j++) { const tile = block.tiles[j]; if (tile.min.y <= top && tile.max.y >= bottom && frustum.intersectsBox(tile)) this.spread(area, tile, camera); }
                } else this.join(area, part);
            }
            // A lookup moves by the wave normal's level part (at most 1) times 0.035 + 0.1 of the sheet's roughness.
            const look = sheet.material && sheet.material.userData && sheet.material.userData.rrWaterLook;
            if (inView) reach = Math.max(reach, 0.035 + 0.1 * (look && Number.isFinite(look.y) ? Math.max(0, look.y) : 1));
        }
        if (!(area.x1 > area.x0 && area.y1 > area.y0)) return { x0: 0, y0: 0, x1: 0, y1: 0 };
        // In picture widths; the view's coordinates span two.
        const margin = 2 * reach;
        return { x0: Math.max(-1, area.x0 - margin), y0: Math.max(-1, area.y0 - margin), x1: Math.min(1, area.x1 + margin), y1: Math.min(1, area.y1 + margin) };
    },

    /** A block covering more of the view than this (of 4, the whole view) is measured by its tiles. */
    REFINE_AREA: 0.1,

    join(area, part) {
        if (!(part.x1 >= part.x0 && part.y1 >= part.y0)) return;
        if (part.x0 < area.x0) area.x0 = part.x0; if (part.x1 > area.x1) area.x1 = part.x1;
        if (part.y0 < area.y0) area.y0 = part.y0; if (part.y1 > area.y1) area.y1 = part.y1;
    },

    /** Whether the object and every parent are shown. */
    drawn(object) {
        for (let node = object; node; node = node.parent) if (!node.visible) return false;
        return true;
    },

    /**
     * A sheet's world boxes, one per 8-tile block its triangles touch, with
     * their lowest and highest level: worked out again when the sheet's
     * geometry or place changes.
     */
    sheetBlocks(sheet) {
        const g = sheet.geometry, position = g && g.attributes && g.attributes.position;
        const e = sheet.matrixWorld.elements, cache = sheet.userData.__rrBlocks;
        if (cache && cache.geometry === g && cache.version === (position ? position.version : -1)) {
            let same = true;
            for (let i = 0; i < 16; i++) if (cache.matrix[i] !== e[i]) { same = false; break; }
            if (same) return cache.blocks;
        }
        const blocks = [];
        blocks.minY = Infinity; blocks.maxY = -Infinity;
        if (position) {
            const byKey = new Map(), byTile = new Map(), point = new THREE.Vector3();
            for (let i = 0; i < position.count; i++) {
                point.fromBufferAttribute(position, i).applyMatrix4(sheet.matrixWorld);
                const key = Math.floor(point.x / 8) + "," + Math.floor(point.z / 8);
                let box = byKey.get(key);
                if (!box) { box = new THREE.Box3(); box.tiles = []; byKey.set(key, box); blocks.push(box); }
                box.expandByPoint(point);
                const tileKey = Math.floor(point.x) + "," + Math.floor(point.z);
                let tile = byTile.get(tileKey);
                if (!tile) { tile = new THREE.Box3(); byTile.set(tileKey, tile); box.tiles.push(tile); }
                tile.expandByPoint(point);
                if (point.y < blocks.minY) blocks.minY = point.y;
                if (point.y > blocks.maxY) blocks.maxY = point.y;
            }
            // A corner is kept by the tile it starts: each box reaches the next corner on, and waves stand a tile off the sheet.
            const grow = box => { box.max.x += 1; box.max.z += 1; box.min.y -= 1; box.max.y += 1; };
            for (const box of blocks) { grow(box); box.tiles.forEach(grow); }
        }
        sheet.userData.__rrBlocks = { geometry: g, version: position ? position.version : -1, matrix: Array.from(e), blocks };
        return blocks;
    },

    /** `area` grown by the box's part in front of `camera`, projected (the corners, and where its edges cross the near plane). */
    spread(area, box, camera) {
        const corners = this._corners || (this._corners = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new THREE.Vector3()));
        const point = this._point || (this._point = new THREE.Vector3());
        const near = -camera.near;
        for (let i = 0; i < 8; i++) corners[i].set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(camera.matrixWorldInverse);
        const add = p => {
            point.copy(p).applyMatrix4(camera.projectionMatrix);
            if (point.x < area.x0) area.x0 = point.x; if (point.x > area.x1) area.x1 = point.x;
            if (point.y < area.y0) area.y0 = point.y; if (point.y > area.y1) area.y1 = point.y;
        };
        for (let i = 0; i < 8; i++) {
            const a = corners[i], front = a.z <= near;
            if (front) add(a);
            for (let bit = 1; bit < 8; bit <<= 1) {
                if (i & bit) continue;
                const b = corners[i | bit];
                if (front === (b.z <= near)) continue;
                const t = (near - a.z) / (b.z - a.z);
                add(point.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, near));
            }
        }
    },

    /**
     * An area of the view as whole pixels of a `width` x `height` picture, a
     * pixel to spare each side, and the part of the picture a lookup may read
     * (`uv`, half a texel in from the drawn edge so filtering stays inside).
     * Null when it is the whole picture.
     */
    pixelArea(area, width, height) {
        if (!(area.x1 > area.x0 && area.y1 > area.y0)) return { x: 0, y: 0, w: 0, h: 0, uv: new THREE.Vector4(0, 0, 0, 0) };
        const x = Math.max(0, Math.floor((area.x0 + 1) * 0.5 * width) - 1), y = Math.max(0, Math.floor((area.y0 + 1) * 0.5 * height) - 1);
        const x1 = Math.min(width, Math.ceil((area.x1 + 1) * 0.5 * width) + 1), y1 = Math.min(height, Math.ceil((area.y1 + 1) * 0.5 * height) + 1);
        if (x === 0 && y === 0 && x1 === width && y1 === height) return null;
        return { x, y, w: x1 - x, h: y1 - y, uv: new THREE.Vector4((x + 0.5) / width, (y + 0.5) / height, (x1 - 0.5) / width, (y1 - 0.5) / height) };
    },

    /**
     * The reflected eye draws only the pixels in `area`: its projection's x
     * and y rows scaled about them (every point lands on the same pixel as in
     * the whole picture, and what falls outside is culled), the target's
     * viewport and scissor on them. `widen` puts both back.
     */
    narrow(camera, target, area, width, height) {
        const whole = this._wholeProjection || (this._wholeProjection = new THREE.Matrix4());
        whole.copy(camera.projectionMatrix);
        const e = camera.projectionMatrix.elements;
        const cx = (2 * area.x + area.w) / width - 1, cy = (2 * area.y + area.h) / height - 1, sx = width / area.w, sy = height / area.h;
        for (let c = 0; c < 16; c += 4) { e[c] = (e[c] - cx * e[c + 3]) * sx; e[c + 1] = (e[c + 1] - cy * e[c + 3]) * sy; }
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        target.viewport.set(area.x, area.y, area.w, area.h);
        target.scissor.set(area.x, area.y, area.w, area.h);
        target.scissorTest = true;
    },

    widen(camera, target, width, height) {
        camera.projectionMatrix.copy(this._wholeProjection);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        target.viewport.set(0, 0, width, height);
        target.scissor.set(0, 0, width, height);
        target.scissorTest = false;
    },

    /**
     * A picture's free slots given the last frame's pictures of planes it draws nothing new for (MIRROR_FEEDBACK):
     * each a plane `eye` stands in front of, never `own` (the plane being drawn, behind its own eye), never one
     * already in a slot, and never the texture being drawn into (WebGL refuses a texture read and written in one draw).
     * The last frame's lookup matrix maps the glass to that picture as the main view saw it: from another eye the
     * deeper reflections stand a little off, and each is MIRROR_BOUNCE_GAIN darker, so they fade before it shows.
     * Only a plane whose glass `eye` can see (`entry.box` in its frustum) takes a slot: the slots are few, and a wall
     * behind the eye had taken the one a door's jamb in view needed (Mirror Room, owner, 2026-11-25).
     */
    feedback(target, own, eye) {
        const last = this._last;
        if (!Reactor3D.MIRROR_FEEDBACK || !last || !last.length) return 0;
        const u = this.uniforms(), at = (this._feedEye || (this._feedEye = new THREE.Vector3())).setFromMatrixPosition(eye.matrixWorld);
        const same = (n, d, x, y, z, w) => n.x * x + n.y * y + n.z * z > 0.999 && Math.abs(d - w) < 0.05;
        const frustum = this._feedFrustum || (this._feedFrustum = new THREE.Frustum());
        // (From the plain projection: an oblique one's far plane is tilted through the room.)
        const projection = (eye.userData && eye.userData.rrPlainProjection) || eye.projectionMatrix;
        frustum.setFromProjectionMatrix((this._feedMatrix || (this._feedMatrix = new THREE.Matrix4())).multiplyMatrices(projection, eye.matrixWorldInverse));
        let slot = 0, given = 0;
        for (const entry of last) {
            if (!entry.texture || (target && entry.texture === target.texture)) continue;
            if (own && same(entry.normal, entry.d, own.normal.x, own.normal.y, own.normal.z, own.d)) continue;
            if (at.dot(entry.normal) - entry.d <= 0.01) continue;
            if (entry.box && !frustum.intersectsBox(entry.box)) continue;
            // (Nor one the picture's own glass cuts away: `beyond`.)
            if (own && entry.box && !this.beyond(entry.box, own)) continue;
            let held = false;
            for (let s = 0; s < Reactor3D.MIRROR_SLOTS && !held; s++) {
                const p = u["rrMirrorPlane" + s].value;
                held = u["rrMirrorOn" + s].value > 0.5 && same(entry.normal, entry.d, p.x, p.y, p.z, p.w);
            }
            if (held) continue;
            while (slot < Reactor3D.MIRROR_SLOTS && u["rrMirrorOn" + slot].value > 0.5) slot++;
            if (slot >= Reactor3D.MIRROR_SLOTS) break;
            // 2: a picture from the last frame (mirrorLookup reads it only where it was drawn).
            u["rrMirrorOn" + slot].value = 2;
            u["rrMirrorPlane" + slot].value.set(entry.normal.x, entry.normal.y, entry.normal.z, entry.d);
            u["rrMirrorMatrix" + slot].value.copy(entry.matrix);
            u["rrMirrorMap" + slot].value = entry.texture;
            if (entry.uv) u["rrMirrorArea" + slot].value.copy(entry.uv); else u["rrMirrorArea" + slot].value.set(0, 0, 1, 1);
            given++;
        }
        return given;
    },

    /** Glass under this many tiles across, one way along it, is thin (`thinGlass`). */
    THIN_GLASS: 2,
    /** Whether a mirror's glass (`box`, the plane facing `n` along an axis) is under THIN_GLASS across one way. */
    thinGlass(box, n) {
        if (!box) return false;
        const sx = box.max.x - box.min.x, sy = box.max.y - box.min.y, sz = box.max.z - box.min.z;
        const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
        const across = ax > 0.9 ? Math.min(sy, sz) : ay > 0.9 ? Math.min(sx, sz) : az > 0.9 ? Math.min(sx, sy) : Infinity;
        return across < this.THIN_GLASS;
    },

    /** The side of a mirror's whole picture (MIRROR_FEEDBACK's), in pixels: read only by reflections inside reflections. */
    COVER_SIZE: 512,

    /**
     * A camera at `camera`'s eye reflected in `plane`, looking straight through the glass, its view fitted to all of
     * the mirror (`plane.coverBox`) and starting at the glass, and the lookup matrix of its picture; false when the eye
     * is behind the glass. Returns the picture's size, `COVER_SIZE` squared in pixels shaped like the mirror. The
     * frame's own pictures are drawn for the view, and a reflection seen from another eye (a house of mirrors' deeper
     * ones) reads parts of a mirror they never drew: as dark walls where the room's reflection should be (owner,
     * 2026-11-17). Every point of the glass lies at one depth from this eye, so the picture holds the whole wall at
     * even detail however close the eye stands. It had been aimed at the wall's middle, at most 160 degrees wide: from
     * near a wall its far ends, the room's corners, fell outside, and a black wedge stood in the next wall's reflection
     * of each corner, moving from wall to wall as the view turned (Mirror Room, owner, 2026-11-25).
     */
    coverCamera(camera, plane, cam, matrix) {
        const box = plane.coverBox || plane.box;
        if (!box) return false;
        const n = plane.normal, S = this._coverScratch || (this._coverScratch = { eye: new THREE.Vector3(), through: new THREE.Vector3(), corner: new THREE.Vector3(), size: { width: 0, height: 0 } });
        const eye = S.eye.setFromMatrixPosition(camera.matrixWorld), from = eye.dot(n) - plane.d;
        if (from <= 0.01) return false;
        // Read only by reflections inside reflections, whose eyes stand a room or more behind the glass: drawn from
        // at least half the mirror's size off it, before its own glass, not from the eye. From the eye right up against
        // the glass (a tenth of a tile), the room was squeezed into a point and read from those far eyes as a radial
        // smear that flickered with every move of the head (Mirror Room, owner, 2026-11-25).
        const span = S.corner.subVectors(box.max, box.min);
        span.addScaledVector(n, -span.dot(n));
        // As far off as the reflections that read it stand: past the tree's levels, a room's depth (to the mirror
        // facing this one, `plane.across`) for each. Drawn from half the wall's size off, it was read from four and
        // five rooms off as a magnified, blurred room (owner, 2026-11-25).
        const ahead = Math.max(from, 0.5 * span.length(), plane.across > 0 ? plane.across * Reactor3D.MIRROR_DEPTH : 0);
        // Thin glass (a door's jamb, a tile across) keeps the eye's place along it: it is only ever seen from the side,
        // and looked through square-on from in front of its slit, it held what stands in line with the slit,
        // stretched up its height, read as tall red streaks beside every reflected doorway (owner, 2026-11-25).
        if (!this.thinGlass(box, n)) eye.clamp(box.min, box.max);
        eye.addScaledVector(n, plane.d - eye.dot(n) - ahead);
        cam.position.copy(eye);
        if (Math.abs(n.y) > 0.9) cam.up.set(0, 0, 1); else cam.up.set(0, 1, 0);
        cam.lookAt(S.through.copy(eye).add(n));
        cam.updateMatrixWorld(true);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < 8; i++) {
            const c = S.corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
            c.addScaledVector(n, plane.d - c.dot(n)).applyMatrix4(cam.matrixWorldInverse);
            if (c.x < x0) x0 = c.x; if (c.x > x1) x1 = c.x;
            if (c.y < y0) y0 = c.y; if (c.y > y1) y1 = c.y;
        }
        if (!(x1 > x0) || !(y1 > y0)) return false;
        // Shaped like the mirror (a long wall gets a long picture), as many pixels as a square COVER_SIZE across.
        const shape = Math.sqrt((x1 - x0) / (y1 - y0)), most = 4 * this.COVER_SIZE;
        const size = S.size;
        size.width = Math.max(16, Math.min(most, Math.round(this.COVER_SIZE * shape)));
        size.height = Math.max(16, Math.min(most, Math.round(this.COVER_SIZE / shape)));
        // A pixel to spare each side, so filtering at the mirror's edge stays inside.
        const padX = (x1 - x0) / size.width, padY = (y1 - y0) / size.height;
        x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
        // The near plane a hair past the glass: what stands behind it (the wall's own back, the next room) is not drawn.
        const near = ahead + 0.002, k = near / ahead;
        cam.near = near; cam.far = Math.max(camera.far, near * 2);
        cam.aspect = (x1 - x0) / (y1 - y0);
        cam.fov = 2 * Math.atan(Math.max(Math.abs(y0), Math.abs(y1)) / ahead) * 180 / Math.PI;
        cam.projectionMatrix.makePerspective(x0 * k, x1 * k, y1 * k, y0 * k, near, cam.far);
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
        matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
        return size;
    },

    /**
     * Each mirror finish's whole picture (`coverCamera`), small, its own mirrors at the last frame's: what the next
     * frame's reflections inside reflections read (MIRROR_FEEDBACK). One draw a mirror a frame.
     */
    renderCovers(renderer, scene, camera, planes, hidden) {
        const covers = [], u = this.uniforms();
        for (let i = 0; i < planes.length; i++) {
            const plane = planes[i];
            if (!plane.box || (plane.object && plane.object.userData && plane.object.userData.rrMirrorPlane)) continue;
            const cam = (this._coverCameras || (this._coverCameras = []))[i] || (this._coverCameras[i] = new THREE.PerspectiveCamera());
            const matrix = new THREE.Matrix4();
            const size = this.coverCamera(camera, plane, cam, matrix);
            if (!size) continue;
            const target = this.target("cover:" + size.width + "x" + size.height + ":" + i, 0, size.width, size.height), previous = renderer.getRenderTarget();
            this.clear();
            this.feedback(target, plane, cam);
            u.rrMirrorGain.value = Reactor3D.MIRROR_BOUNCE_GAIN;
            for (const object of hidden) object.visible = false;
            const walk = Reactor3D.SceneWalk && Reactor3D.SceneWalk.hold ? Reactor3D.SceneWalk.hold(scene, true) : null;
            const detail = Reactor3D.GeometryDetail;
            const swaps = detail && !detail._active ? detail.begin(scene, cam, size.height) : null;
            if (swaps) detail._active = swaps;
            const fCull = Reactor3D.FrustumCullHolders ? Reactor3D.FrustumCullHolders.begin(scene, cam) : null;
            const iCull = Reactor3D.InstanceCull ? Reactor3D.InstanceCull.hide(scene, cam) : null;
            renderer.setRenderTarget(target);
            const warming = Reactor3D.ShaderWarmup ? Reactor3D.ShaderWarmup.passHide(renderer, scene, cam, "mirror") : null;
            const autoUpdate = scene.matrixWorldAutoUpdate;
            scene.matrixWorldAutoUpdate = false;
            try { Reactor3D.withSkyAt(scene, cam.position, () => renderer.render(scene, cam)); }
            finally {
                scene.matrixWorldAutoUpdate = autoUpdate;
                u.rrMirrorGain.value = 1;
                if (warming) Reactor3D.ShaderWarmup.show(warming);
                if (iCull) Reactor3D.InstanceCull.show(iCull);
                if (fCull) Reactor3D.FrustumCullHolders.end(fCull);
                if (swaps) { detail.end(swaps); detail._active = null; }
                if (walk) Reactor3D.SceneWalk.release(walk);
                for (const object of hidden) object.visible = true;
                renderer.setRenderTarget(previous);
            }
            covers.push({ normal: plane.normal, d: plane.d, texture: target.texture, matrix, uv: null, box: plane.coverBox || plane.box });
        }
        return covers;
    },

    /**
     * The characters (`bodies`, their models) whose eyes come nearer a mirror wall's glass than MIRROR_GLASS_CLEAR,
     * moved back off it for the mirror pictures only (`restoreBodies` puts them back). A run leans the head well
     * forward, and a body run along a mirror wall put its face through the glass: each picture is cut at the glass,
     * and the mirror showed the inside of the head (Mirror Room, first person, owner, 2026-11-25). Returns what moved.
     */
    clearOfGlass(planes, bodies) {
        const moved = this._clearMoved || (this._clearMoved = []);
        moved.length = 0;
        if (!bodies || !bodies.length || !Reactor3D.modelLandmarkWorld) return moved;
        const S = this._clearScratch || (this._clearScratch = { eyes: new THREE.Vector3(), shift: new THREE.Vector3(), at: new THREE.Vector3() });
        const clear = Reactor3D.MIRROR_GLASS_CLEAR;
        for (const object of bodies) {
            if (!object || !object.visible || !object.parent || !Reactor3D.modelLandmarkWorld(object, "eyes", S.eyes)) continue;
            object.getWorldPosition(S.at);
            S.shift.set(0, 0, 0);
            for (const plane of planes) {
                const n = plane.normal, box = plane.coverBox || plane.box;
                // Walls only, and only where the glass is (a tile's leeway past its edges).
                if (!box || Math.abs(n.y) > 0.5) continue;
                if (S.eyes.x < box.min.x - 1 || S.eyes.x > box.max.x + 1 || S.eyes.y < box.min.y - 1 || S.eyes.y > box.max.y + 1 || S.eyes.z < box.min.z - 1 || S.eyes.z > box.max.z + 1) continue;
                if (S.at.dot(n) - plane.d <= 0) continue;
                const gap = S.eyes.dot(n) - plane.d - clear;
                if (gap < 0) S.shift.addScaledVector(n, -gap);
            }
            if (S.shift.lengthSq() === 0) continue;
            moved.push(object, object.position.x, object.position.y, object.position.z);
            // (In the parent's frame: the map's groups stand unturned.)
            object.position.add(S.shift);
            object.updateMatrixWorld(true);
        }
        return moved;
    },

    restoreBodies(moved) {
        for (let i = 0; i < moved.length; i += 4) {
            const object = moved[i];
            object.position.set(moved[i + 1], moved[i + 2], moved[i + 3]);
            object.updateMatrixWorld(true);
        }
        moved.length = 0;
    },

    /** The `count` planes of `planes` with the most glass (`coverBox`), largest first; water and the rest after. */
    largest(planes, count) {
        if (planes.length <= count) return planes;
        const area = plane => {
            const box = plane.coverBox || plane.box;
            if (!box) return 0;
            const size = box.getSize(this._largestSize || (this._largestSize = new THREE.Vector3()));
            return size.x * size.y + size.y * size.z + size.x * size.z;
        };
        return planes.slice().sort((a, b) => area(b) - area(a)).slice(0, count);
    },

    /** Whether a plane's world box, reflected in `mirror`'s plane, lies in `frustum`: seen in that mirror from the eye. */
    seenIn(mirror, box, frustum) {
        const n = mirror.normal, corner = this._seenCorner || (this._seenCorner = new THREE.Vector3());
        const image = this._seenBox || (this._seenBox = new THREE.Box3());
        image.makeEmpty();
        for (let i = 0; i < 8; i++) {
            corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
            corner.addScaledVector(n, -2 * (corner.dot(n) - mirror.d));
            image.expandByPoint(corner);
        }
        return frustum.intersectsBox(image);
    },

    /** The whole view, in a picture's coordinates (from -1 to 1 across). */
    SCREEN: Object.freeze({ x0: -1, y0: -1, x1: 1, y1: 1 }),

    /**
     * Where a plane's picture is read, in the coordinates of the picture drawn from its reflected eye: the part of
     * `area` (in the picture of `eye`) its glass covers, widened by MIRROR_AREA_MARGIN, then turned left for right.
     * A reflected eye keeps the view's projection and sees each point of the glass where the eye before it did, the
     * other way round, so every picture of a house of mirrors lies on the view's own pixels. Null when the eye is
     * behind the glass or none of it is in `area`. Water has no box: where its sheets lie (`waterArea`, from the
     * frame's own eye), else all of `area`.
     */
    /**
     * Whether any of a mirror's glass (`box`) lies past `plane`'s glass, in the room it reflects, by more than
     * BEYOND_SLACK (a panel's box stands a little off its glass): what a picture of `plane` can show. A door's jambs,
     * set in the wall's own thickness, never show in that wall's picture, and they had taken the wall's slots and
     * draws while the far wall it did show read its whole picture from four rooms off (Mirror Room, owner,
     * 2026-11-25). A plane with no box (water) is always taken.
     */
    beyond(box, plane) {
        if (!box || !plane) return true;
        const n = plane.normal;
        const most = (n.x > 0 ? box.max.x : box.min.x) * n.x + (n.y > 0 ? box.max.y : box.min.y) * n.y + (n.z > 0 ? box.max.z : box.min.z) * n.z;
        return most - plane.d > this.BEYOND_SLACK;
    },
    BEYOND_SLACK: 0.35,

    footprint(eye, plane, area, main) {
        const S = this._footScratch || (this._footScratch = { at: new THREE.Vector3(), part: { x0: 0, y0: 0, x1: 0, y1: 0 } });
        const at = S.at.setFromMatrixPosition(eye.matrixWorld);
        if (at.dot(plane.normal) - plane.d <= 0.01) return null;
        const part = S.part, box = plane.coverBox || plane.box, margin = Reactor3D.MIRROR_AREA_MARGIN;
        if (box) {
            part.x0 = part.y0 = Infinity; part.x1 = part.y1 = -Infinity;
            this.spread(part, box, eye);
        } else if (main && plane.area) {
            part.x0 = plane.area.x0; part.y0 = plane.area.y0; part.x1 = plane.area.x1; part.y1 = plane.area.y1;
        } else { part.x0 = part.y0 = -2; part.x1 = part.y1 = 2; }
        const x0 = Math.max(area.x0, part.x0 - margin), x1 = Math.min(area.x1, part.x1 + margin);
        const y0 = Math.max(area.y0, part.y0 - margin), y1 = Math.min(area.y1, part.y1 + margin);
        if (!(x1 > x0 && y1 > y0)) return null;
        return { x0: -x1, y0, x1: -x0, y1 };
    },

    /**
     * Which mirror pictures this frame draws: a tree, each node a plane seen from its parent's reflected eye (the
     * frame's own camera for the first level) and the part of the view it covers (`footprint`). Nodes are taken
     * largest first, each weighed by the share of the view it covers and MIRROR_BOUNCE_GAIN a level, until `budget`
     * draws or `deepest` levels. A reflection left out reads the mirror's whole picture (`feedback`). Before, the
     * first two planes went MIRROR_DEPTH deep and every other one a level at half size: facing a corner of the
     * Mirror Room, a wall filling half the view was drawn at half size with nothing inside it drawn anew, while a
     * full-size picture went to the wall behind the eye, which the view never shows (owner, 2026-11-25).
     */
    plan(camera, planes, budget, deepest) {
        const pool = this._nodes || (this._nodes = []);
        let made = 0;
        const waiting = [], top = [];
        const kept = this._drawnKeys, drawnKeys = this._drawnKeysNext || (this._drawnKeysNext = new Set());
        drawnKeys.clear();
        const offer = (parent, eye, area, depth) => {
            if (depth > deepest) return;
            for (let i = 0; i < planes.length; i++) {
                if (parent && parent.index === i) continue;
                // Never one wholly on the eye's side of the parent's glass, which cuts it from the picture (`beyond`).
                if (parent && !this.beyond(planes[i].coverBox || planes[i].box, parent.plane)) continue;
                const foot = this.footprint(eye, planes[i], area, !parent);
                if (!foot) continue;
                const node = pool[made] || (pool[made] = { camera: new THREE.PerspectiveCamera(), matrix: new THREE.Matrix4(), children: [] });
                made++;
                node.parent = parent; node.index = i; node.plane = planes[i]; node.area = foot; node.depth = depth;
                node.children.length = 0; node.texture = null; node.uv = null;
                // Its path (the planes from the view down), to know it again next refresh.
                node.key = parent ? parent.key * 16 + i + 1 : i + 1;
                node.weight = (foot.x1 - foot.x0) * (foot.y1 - foot.y0) * Math.pow(Reactor3D.MIRROR_BOUNCE_GAIN, depth - 1);
                // A mirror seen straight from the eye is drawn before any reflection inside one: its whole picture
                // stands out most there. Weighed by area alone, the side walls seen askew lost to their own images
                // inside the wall ahead, and were shown from four rooms off (Mirror Room's door, owner, 2026-11-25).
                if (!parent) node.weight += Reactor3D.MIRROR_DIRECT_FIRST;
                // One drawn last refresh keeps its place unless another clearly wins (MIRROR_KEEP).
                if (kept && kept.has(node.key)) node.weight *= Reactor3D.MIRROR_KEEP;
                waiting.push(node);
            }
        };
        offer(null, camera, this.SCREEN, 1);
        let drawn = 0;
        while (waiting.length && drawn < budget) {
            let best = 0;
            for (let i = 1; i < waiting.length; i++) if (waiting[i].weight > waiting[best].weight) best = i;
            const node = waiting[best];
            waiting[best] = waiting[waiting.length - 1]; waiting.pop();
            // A draw reads at most MIRROR_SLOTS pictures: past them, the rest of what it shows reads whole pictures.
            const siblings = node.parent ? node.parent.children : top;
            if (siblings.length >= Reactor3D.MIRROR_SLOTS) continue;
            if (!this.reflect(node.parent ? node.parent.camera : camera, node.plane.normal, node.plane.point, node.camera, node.matrix)) continue;
            drawn++;
            drawnKeys.add(node.key);
            node.slot = siblings.length;
            siblings.push(node);
            offer(node, node.camera, node.area, node.depth + 1);
        }
        // This refresh's, kept for the next; the set before goes back to be filled next time.
        this._drawnKeysNext = kept || new Set();
        this._drawnKeys = drawnKeys;
        return top;
    },

    /**
     * A node's picture (`plan`), its children's first: each in the slot of its plane, the mirrors past them at their
     * whole pictures (`feedback`), only the part of the view it covers drawn. A target is kept per plane and level:
     * drawn children first, a picture is read by its parent before any other of its plane and level is drawn.
     */
    renderNode(renderer, scene, node, sizes, hidden) {
        for (const child of node.children) this.renderNode(renderer, scene, child, sizes, hidden);
        const size = sizes[Math.min(node.depth, sizes.length) - 1], width = size.width, height = size.height;
        const plane = node.plane, out = node.camera, u = this.uniforms();
        this.clear();
        for (const child of node.children) {
            const slot = child.slot, other = child.plane;
            u["rrMirrorOn" + slot].value = 1;
            u["rrMirrorPlane" + slot].value.set(other.normal.x, other.normal.y, other.normal.z, other.d);
            u["rrMirrorMatrix" + slot].value.copy(child.matrix);
            u["rrMirrorMap" + slot].value = child.texture;
            if (child.uv) u["rrMirrorArea" + slot].value.copy(child.uv);
        }
        const target = this.target(node.slot, node.depth, width, height);
        // The mirrors this picture shows that have none drawn for it: their whole pictures (MIRROR_FEEDBACK).
        this.feedback(target, plane, out);
        // Each reflection inside a reflection keeps MIRROR_BOUNCE_GAIN of the light.
        u.rrMirrorGain.value = Reactor3D.MIRROR_BOUNCE_GAIN;
        // Only the part of the picture its parent reads is drawn; the rest of the target is never looked up.
        const area = this.pixelArea(node.area, width, height);
        node.texture = target.texture;
        node.uv = area ? area.uv : null;
        if (area && area.w <= 0) return;
        const previous = renderer.getRenderTarget();
        // A lake is left out of its own picture: its wave crests stand above the level the glass
        // clips at, and their undersides showed in the reflection as a grid of dark blots.
        const own = plane.object && plane.object.userData && plane.object.userData.water && plane.object.visible ? [plane.object] : [];
        for (const object of own) object.visible = false;
        for (const object of hidden) object.visible = false;
        // The distance levels the frame's own draw uses, chosen from this camera at the picture's size
        // (before `narrow` crops the view). Without them the mirror drew every character at full
        // detail: 8.7M triangles in North Haven's raid, four times the frame's own draw.
        const walk = Reactor3D.SceneWalk && Reactor3D.SceneWalk.hold ? Reactor3D.SceneWalk.hold(scene, true) : null;
        const detail = Reactor3D.GeometryDetail;
        const swaps = detail && !detail._active ? detail.begin(scene, out, height, null, renderer) : null;
        if (swaps) detail._active = swaps;
        if (area) this.narrow(out, target, area, width, height);
        const fCull = Reactor3D.FrustumCullHolders ? Reactor3D.FrustumCullHolders.begin(scene, out) : null;
        const iCull = Reactor3D.InstanceCull ? Reactor3D.InstanceCull.hide(scene, out) : null;
        renderer.setRenderTarget(target);
        const warming = Reactor3D.ShaderWarmup ? Reactor3D.ShaderWarmup.passHide(renderer, scene, out, "mirror") : null;
        const autoUpdate = scene.matrixWorldAutoUpdate;
        scene.matrixWorldAutoUpdate = false;
        try { Reactor3D.withSkyAt(scene, out.position, () => renderer.render(scene, out)); }
        finally {
            scene.matrixWorldAutoUpdate = autoUpdate;
            u.rrMirrorGain.value = 1;
            if (warming) Reactor3D.ShaderWarmup.show(warming);
            if (iCull) Reactor3D.InstanceCull.show(iCull);
            if (fCull) Reactor3D.FrustumCullHolders.end(fCull);
            if (swaps) { detail.end(swaps); detail._active = null; }
            if (walk) Reactor3D.SceneWalk.release(walk);
            for (const object of hidden) object.visible = true; for (const object of own) object.visible = true;
            if (area) this.widen(out, target, width, height);
            renderer.setRenderTarget(previous);
        }
    },

    /** What the last frame with a mirror weighed (the best eight planes), written when read: a look from the console. */
    get lastChoice() {
        const w = this._weighed;
        if (!w) return undefined;
        return { candidates: w.candidates, scored: w.scored.slice(0, 8).map(p => ({ n: [p.normal.x, p.normal.y, p.normal.z].map(v => Math.round(v * 100) / 100), d: Math.round(p.d * 10) / 10, score: Math.round(p.score), primary: p.primary })) };
    },
    /**
     * This frame's mirrors, before the main draw: the planes of the mirror finishes near `camera` (`candidates`,
     * their objects) facing it, up to MIRROR_SLOTS (`_chosen`), each one's whole picture (`renderCovers`), then the
     * pictures of those on screen and of those seen in them (`plan`). With none, every slot off.
     */
    /** Allow single-bounce (no nested recursion) low-res planar mirrors on weak GPUs. */
    WEAK_SINGLE_BOUNCE: true,
    WEAK_MAX_PLANES_LOW: 1,
    WEAK_MAX_PLANES_MED: 2,
    WEAK_SCALE: 0.75,
    /** Keep rippled water on the zero-cost static cube map on weak GPUs (real mirror walls still get live single-bounce planar reflections). */
    WEAK_WATER_MIRRORS: false,

    /**
     * The mirror planes a frame takes, best first, of `candidates` (objects with a mirror finish near `camera`), or null:
     * those that show the party (`subject`), then those filling most of the view, last frame's kept unless clearly
     * beaten, then what they reflect. `behind(object, panel, box)` says a pane is out of sight behind a wall (water: -1).
     * Shared with the WebGPU view (WGPU.PlanarMirror), which draws them its own way.
     */
    choose(camera, candidates, subject, weak, maxPlanes, behind) {
        camera.updateMatrixWorld(true);
        // The weighing's working values, kept: each is done with before the next statement that names it, and none
        // is held past the weighing (a plane that is scored takes copies of its normal and point). Made new, they
        // were some dozens of objects a panel every frame a mirror or a lake was near.
        const S = this._scratch || (this._scratch = { camPos: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(),
            normal: new THREE.Vector3(), point: new THREE.Vector3(), corner: new THREE.Vector3(), toLocal: new THREE.Matrix4(), viewProjection: new THREE.Matrix4(),
            frustum: new THREE.Frustum(), box: new THREE.Box3(), normalMatrix: new THREE.Matrix3(), size: new THREE.Vector2() });
        const camPos = S.camPos.setFromMatrixPosition(camera.matrixWorld);
        // Every panel of every candidate facing the camera, scored: first by how much of the party
        // its mirror shows on screen, then by how much of it is in view (area and facing).
        const scored = [], edgeOn = [];
        const toLocal = S.toLocal;
        const onScreen = point => { const v = S.a.copy(point).project(camera); return v.z < 1 && v.z > -1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1; };
        // In view is any of it in the camera's frustum (a long wall's middle can be off screen while it fills the view).
        const frustum = S.frustum.setFromProjectionMatrix(S.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        // How much of the screen a box covers, 0..1: its projected corners' rectangle, clipped to the view.
        // (A distance falloff had judged a wall 150 tiles off, plain on screen, as filling nothing.)
        const corner = S.corner;
        const cover = box => {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (let i = 0; i < 8; i++) {
                corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
                corner.applyMatrix4(camera.matrixWorldInverse);
                if (corner.z > -camera.near) return 1; // reaches behind the eye: all about it
                corner.applyMatrix4(camera.projectionMatrix);
                x0 = Math.min(x0, corner.x); x1 = Math.max(x1, corner.x); y0 = Math.min(y0, corner.y); y1 = Math.max(y1, corner.y);
            }
            const w = Math.min(1, x1) - Math.max(-1, x0), h = Math.min(1, y1) - Math.max(-1, y0);
            return w > 0 && h > 0 ? (w * h) / 4 : 0;
        };
        for (const object of candidates || []) {
            // A water sheet names its own plane: level, facing up.
            const own = object.userData && object.userData.rrMirrorPlane;
            if (own) {
                if (weak && !this.WEAK_WATER_MIRRORS) continue;
                // A sheet with no pixel on screen has nothing to show a picture in.
                if (Reactor3D.WaterSight && !Reactor3D.WaterSight.seen(object)) continue;
                if (S.a.copy(camPos).sub(own.point).dot(own.normal) > 0.05) {
                    // Water competes on what it fills of the view, like any mirror.
                    let bounds = object.userData.__rrWaterBox;
                    if (!bounds) bounds = object.userData.__rrWaterBox = new THREE.Box3().setFromObject(object);
                    const inView = frustum.intersectsBox(bounds);
                    if (inView && behind && behind(object, -1, bounds)) continue;
                    const share = 1000 * cover(bounds);
                    scored.push({ normal: own.normal.clone(), point: own.point.clone(), d: own.normal.dot(own.point), score: (inView ? 1e3 : 0) + share, share: inView ? share : 0, primary: inView, object });
                }
                continue;
            }
            const panels = Reactor3D.mirrorPanels(object);
            if (!panels.length) continue;
            // A model is a planar mirror only when it has a real flat face; else its cube reflection
            // stands alone (a faceted hull's facets flicker as the chosen plane jumps between them).
            if (object.userData.pieceChunk === undefined && panels.flatShare < Reactor3D.MIRROR_FLAT_SHARE) continue;
            const normalMatrix = S.normalMatrix.getNormalMatrix(object.matrixWorld);
            toLocal.copy(object.matrixWorld).invert();
            // Behind walls it shows nothing itself, but a mirror in sight may still reflect it.
            const shown = !Reactor3D.WaterSight || Reactor3D.WaterSight.seen(object);
            for (let index = 0; index < panels.length; index++) {
                const panel = panels[index];
                const worldBox = S.box.copy(panel.box).applyMatrix4(object.matrixWorld);
                // The thin edge of a pane (a washroom mirror's sides, 8 hundredths of a tile) took a picture of its own.
                if (panel.area < this.THIN * panel.box.getSize(S.d).length() && worldBox.getSize(S.d).length() < this.THIN_LONGEST) continue;
                const normal = S.normal.copy(panel.normal).applyMatrix3(normalMatrix).normalize();
                const point = S.point.copy(panel.normal).multiplyScalar(panel.d).applyMatrix4(object.matrixWorld);
                // Facing is judged from the panel's part nearest the eye (a plane's point at the origin can lie
                // tiles away, where the panel looks edge-on). Judged from its middle, a wall the eye stood right
                // against faced it edge-on (half a tile off it, the middle eight tiles along and up): no mirror,
                // and the capture's sky filled the view.
                const side = S.c.copy(camPos).sub(point).dot(normal);
                if (side <= 0) continue;
                const along = S.b.copy(camPos).clamp(worldBox.min, worldBox.max).sub(camPos);
                along.addScaledVector(normal, -along.dot(normal));
                const facing = side / Math.sqrt(side * side + along.lengthSq());
                // Seen edge-on it is no mirror of its own, but it is still part of its wall's whole picture (`coverBox`).
                if (facing <= 0.15) { edgeOn.push({ normal: normal.clone(), d: normal.dot(point), box: worldBox.clone() }); continue; }
                // (Only a pane in the view is asked about: one off screen shows no pixel, and turning to it found it "hidden".)
                const ahead = frustum.intersectsBox(worldBox), sighted = shown && !(ahead && behind && behind(object, index, worldBox));
                const inView = sighted && ahead;
                let shows = 0;
                if (sighted) for (const s of subject || []) {
                    const side = S.b.copy(s).sub(point).dot(normal);
                    if (side <= 0) continue;
                    // (b: the subject's image in the glass, then the plane's point from the eye; c: the eye's ray to the image.)
                    const ray = S.c.copy(S.b.copy(s).addScaledVector(normal, -2 * side)).sub(camPos);
                    const along = normal.dot(ray);
                    if (Math.abs(along) < 1e-6) continue;
                    const t = normal.dot(S.b.copy(point).sub(camPos)) / along;
                    if (t <= 0 || t >= 1) continue;
                    const cross = S.d.copy(camPos).addScaledVector(ray, t);
                    if (onScreen(cross) && panel.box.containsPoint(S.b.copy(cross).applyMatrix4(toLocal))) shows++;
                }
                // Off screen and showing nothing it can still be the second mirror: the one the first reflects.
                // How much of the view it fills (per mille of the screen), as squarely as it faces.
                const share = 1000 * cover(worldBox) * facing;
                // (Its own normal and point: a scored plane is kept, as this frame's mirror and to weigh the next.)
                scored.push({ normal: normal.clone(), point: point.clone(), d: normal.dot(point), score: shows * 1e6 + (inView ? 1e3 : 0) + share, share: inView ? share : 0, primary: shows > 0 || inView, object, box: worldBox.clone() });
            }
        }
        // The mirror kept last frame stays unless another clearly wins: no flicker between near equals.
        for (const entry of scored) {
            if ((this._chosen || []).some(kept => kept.object === entry.object && kept.normal.dot(entry.normal) > 0.999 && Math.abs(kept.d - entry.d) < 0.05)) entry.score *= 1.5;
        }
        scored.sort((a, b) => b.score - a.score);
        // What this frame weighed, for a look from the console (Reactor3D.Mirrors.lastChoice, which writes its report when read).
        this._weighed = { candidates: (candidates || []).length, scored };
        const planes = [];
        // The first is the best plane in view (something off screen can only be the second: the one it reflects).
        const first = scored.find(p => p.primary);
        if (first) {
            planes.push(first);
            if (maxPlanes > 1) {
                // The second: one facing the first (a house of mirrors) before any other.
                const facingFirst = !weak && scored.find(p => p !== first && p.normal.dot(first.normal) < -0.9 && Math.abs(p.d + first.d) > 0.2);
                // Never the first plane again from another chunk (one long wall is one mirror: the shader
                // takes every fragment on the plane, whichever chunk drew it).
                const samePlane = p => p.normal.dot(first.normal) > 0.999 && Math.abs(p.d - first.d) < 0.05;
                const next = facingFirst || scored.find(p => p !== first && p.primary && !samePlane(p) && (p.object !== first.object || Math.abs(p.normal.dot(first.normal)) < 0.9));
                if (next) planes.push(next);
                // Then the next largest in view, each plane once (a long wall is one mirror whatever its chunks).
                const known = p => planes.some(q => p.normal.dot(q.normal) > 0.999 && Math.abs(p.d - q.d) < 0.05);
                for (const p of scored) {
                    if (planes.length >= maxPlanes) break;
                    if (p.primary && !known(p) && p.share >= 5) planes.push(p);
                }
                if (!weak) {
                    for (const p of scored) {
                        if (planes.length >= maxPlanes) break;
                        if (!known(p) && p.box && planes.some(q => this.seenIn(q, p.box, frustum))) planes.push(p);
                    }
                    const glass = box => { const s = box.getSize(S.d); return Math.max(s.x * s.y, s.y * s.z, s.x * s.z); };
                    for (const p of scored) {
                        if (planes.length >= maxPlanes) break;
                        if (!known(p) && p.box && glass(p.box) >= 1) planes.push(p);
                    }
                    for (const p of edgeOn) {
                        if (planes.length >= maxPlanes) break;
                        if (!known(p) && glass(p.box) >= 1) planes.push({ normal: p.normal, point: p.normal.clone().multiplyScalar(p.d), d: p.d, box: p.box, score: 0, share: 0, primary: false, object: null });
                    }
                }
            }
        }
        if (!planes.length) return null;
        // A wall of several chunks is one mirror (the shader takes every fragment on its plane): its whole picture
        // (`coverCamera`) spans every chunk's panel on that plane, those seen edge-on from here too (a reflection
        // can see them squarely), or the other chunks read past it, dark.
        for (const plane of planes) {
            if (!plane.box) continue;
            plane.coverBox = plane.box.clone();
            for (const list of [scored, edgeOn]) {
                for (const p of list) if (p !== plane && p.box && p.normal.dot(plane.normal) > 0.999 && Math.abs(p.d - plane.d) < 0.05) plane.coverBox.union(p.box);
            }
        }
        // How far each mirror stands from one facing it (a room's depth between them), for its whole picture's eye.
        for (const plane of planes) {
            plane.across = 0;
            for (const other of planes) if (other !== plane && other.normal.dot(plane.normal) < -0.99) {
                const gap = -(plane.d + other.d);
                if (gap > 0 && (!plane.across || gap < plane.across)) plane.across = gap;
            }
        }
        return planes;
    },

    update(renderer, scene, camera, candidates, hidden, subject, scale, bodies) {
        this.clear();
        this._applied = null;
        this.active = false;
        const weak = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        if (!renderer || !scene || !camera || !camera.isPerspectiveCamera || (weak && !this.WEAK_SINGLE_BOUNCE)) return;
        // Nothing mirrors here (most maps, every frame): nothing to weigh, and no earlier plane held on to.
        if (!candidates || !candidates.length) { this._live = null; this._last = null; this._chosen = null; return; }
        const weakLow = weak && !!(Reactor3D.Quality && Reactor3D.Quality.g >= 4);
        const maxPlanes = weak ? (weakLow ? (this.WEAK_MAX_PLANES_LOW || 1) : (this.WEAK_MAX_PLANES_MED || 2))
            : (Reactor3D.tier() === "full" ? Reactor3D.MIRROR_PLANES : 2);
        const planes = this.choose(camera, candidates, subject, weak, maxPlanes);
        if (!planes) { this._live = null; this._last = null; this._chosen = null; return; }
        const size = renderer.getDrawingBufferSize(this._scratch.size);
        // At the size the frame itself is drawn at (`scale`: the view's render scale): its fragments
        // read the picture at their own place on screen, and more texels than fragments are never read.
        // Water's picture is drawn smaller (MIRROR_WATER_SCALE): its ripples bend the reflection more than a texel,
        // and in North Haven's square it was 6 ms and 600 draws a frame of a crowd. A real mirror keeps its size.
        const water = planes.every(p => p.object && p.object.userData && p.object.userData.rrMirrorPlane);
        const waterScale = water && Reactor3D.MIRROR_WATER_SCALE > 0 ? Math.min(1, Reactor3D.MIRROR_WATER_SCALE) : 1;
        const weakScale = weak && this.WEAK_SCALE > 0 && this.WEAK_SCALE < 1 ? this.WEAK_SCALE : 1;
        const height = Math.max(16, Math.round(Math.min(1080, size.y) * (Reactor3D.MIRROR_AT_VIEW_SCALE !== false && scale > 0 && scale < 1 ? scale : 1) * waterScale * weakScale)), width = Math.round(height * (camera.aspect || size.x / size.y));
        const shadowSentinel = Reactor3D.Shadows && Reactor3D.Shadows._sentinel;
        const hide = (hidden || []).concat(shadowSentinel ? [shadowSentinel] : []).filter(object => object && object.visible);
        this._eye = camera;
        for (const plane of planes) plane.area = this.waterArea(plane, camera);
        this._chosen = planes;
        // Each level's picture size, a share of the view's (MIRROR_LEVEL_SCALE). Weak GPUs draw 1 bounce only (no nested reflections).
        const sizes = this._sizes || (this._sizes = []), scales = Reactor3D.MIRROR_LEVEL_SCALE, deepest = weak ? 1 : Reactor3D.MIRROR_DEPTH + 1;
        sizes.length = deepest;
        for (let level = 0; level < deepest; level++) {
            const share = scales[Math.min(level, scales.length - 1)] || 1, entry = sizes[level] || (sizes[level] = { width: 0, height: 0 });
            entry.width = Math.max(16, Math.round(width * share)); entry.height = Math.max(16, Math.round(height * share));
        }
        this._rendering = true;
        let top = [], moved = null;
        try {
            if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
            moved = this.clearOfGlass(planes, bodies);
            if (moved && moved.length) for (const entry of moved) if (entry && entry.body) entry.body.updateMatrixWorld(true);
            const runMirrors = () => Reactor3D.withoutWaterOrCut(() => {
                const budget = weak ? maxPlanes : (Reactor3D.tier() === "full" ? Reactor3D.MIRROR_DRAWS : Reactor3D.MIRROR_DRAWS_MIDDLING);
                top = this.plan(camera, planes, budget, deepest);
                const needsCovers = !weak && Reactor3D.MIRROR_FEEDBACK && (planes.length > 1 || (Reactor3D.Reflections && !Reactor3D.Reflections.idle()));
                this._last = needsCovers ? this.renderCovers(renderer, scene, camera, this.largest(planes, Reactor3D.MIRROR_PLANES), hide) : null;
                for (const node of top) this.renderNode(renderer, scene, node, sizes, hide);
            });
            const bones = Reactor3D.SkeletonUpdates;
            if (bones && bones.still) bones.still(runMirrors); else runMirrors();
        } finally {
            this._rendering = false;
            if (moved) {
                this.restoreBodies(moved);
                if (moved.length) {
                    for (const entry of moved) if (entry && entry.body) entry.body.updateMatrixWorld(true);
                    const sk = Reactor3D.SkeletonUpdates;
                    if (sk && sk.epoch) sk.epoch = ++sk._epochs;
                }
            }
        }
        // The frame's tree, for a look from the console; the pictures the view itself reads: the mirrors on screen.
        this._tree = top;
        this._live = top.map(node => ({ slot: node.slot, plane: node.plane, texture: node.texture, matrix: node.matrix, uv: node.uv }));
        this._renderer = renderer;
        this.active = this._live.length > 0;
        this._applied = null;
        this.apply(true);
    },

    /**
     * A reflection capture's draw: the mirrors at their whole pictures (`renderCovers`, MIRROR_FEEDBACK), each one
     * the capture's eye (`at`, its probe) stands in front of, a bounce darker. Off without them, as before.
     */
    applyCapture(at) {
        if (this._applied === "capture") return;
        this._applied = "capture";
        this.clear();
        const last = this._last;
        if (!Reactor3D.MIRROR_FEEDBACK || !last || !last.length || !at) return;
        const u = this.uniforms();
        let slot = 0;
        for (const entry of last) {
            if (slot >= Reactor3D.MIRROR_SLOTS) break;
            if (at.x * entry.normal.x + at.y * entry.normal.y + at.z * entry.normal.z - entry.d <= 0.01) continue;
            u["rrMirrorOn" + slot].value = 2;
            u["rrMirrorPlane" + slot].value.set(entry.normal.x, entry.normal.y, entry.normal.z, entry.d);
            u["rrMirrorMatrix" + slot].value.copy(entry.matrix);
            u["rrMirrorMap" + slot].value = entry.texture;
            slot++;
        }
        if (slot) u.rrMirrorGain.value = Reactor3D.MIRROR_BOUNCE_GAIN;
    },

    /**
     * The main draw's pictures into the slots (on), or every slot off (a capture, another renderer). The slots the
     * tree leaves free take the whole pictures of the mirrors in view (`feedback` from the frame's eye), as a picture
     * inside the tree does: a mirror on screen with no picture drawn for it had read the capture.
     */
    apply(on) {
        const want = on && this.active;
        if (this._applied === want) return;
        this._applied = want;
        this.clear();
        if (!want) return;
        const u = this.uniforms();
        for (const entry of this._live || []) {
            const plane = entry.plane;
            u["rrMirrorOn" + entry.slot].value = 1;
            u["rrMirrorPlane" + entry.slot].value.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.d);
            u["rrMirrorMatrix" + entry.slot].value.copy(entry.matrix);
            u["rrMirrorMap" + entry.slot].value = entry.texture;
            if (entry.uv) u["rrMirrorArea" + entry.slot].value.copy(entry.uv);
        }
        if (this._eye) this.feedback(null, null, this._eye);
    }
};

/**
 * How a material shines: its `rrShine` of `{ vector: (reflect, roughness,
 * metal, texture kept), tint }`, or null for a plain surface. Set by
 * `applyModelSurface` (a model's own settings, or its file's metal).
 */
Reactor3D.shineOf = function(material) {
    const shine = material && material.userData && material.userData.rrShine;
    if (!shine || !shine.vector) return null;
    // A cloned material copies its userData through JSON: the vector and the
    // colour arrive as plain objects, and a uniform needs the real things.
    if (!shine.vector.isVector4 && typeof THREE !== "undefined") {
        const v = shine.vector, t = shine.tint || {};
        shine.vector = new THREE.Vector4(Number(v.x) || 0, Number(v.y) || 0, Number(v.z) || 0, Number(v.w) || 0);
        shine.tint = new THREE.Color(Number.isFinite(t.r) ? t.r : 1, Number.isFinite(t.g) ? t.g : 1, Number.isFinite(t.b) ? t.b : 1);
    }
    return shine.vector.x > 0 ? shine : null;
};

/** On weak GPUs, compute direct metallic specular from the key sun light instead of running a second 32-light + shadow loop. */
Reactor3D.WEAK_SIMPLE_SPECULAR = true;
/** Direct specular for authored metal, including lamps whose diffuse light is baked into the volume. */
Reactor3D.MODEL_SPECULAR_WEAK_GLSL = [
    "vec3 rrModelAmbient(vec3 reflected, float roughness) {",
    "\tfloat width = max(0.08, roughness * 0.6);",
    "\tfloat horizon = exp2(-reflected.y * reflected.y / (width * width));",
    "\treturn rrAmbient * (0.25 + 0.75 * max(reflected.y, 0.0) + 3.0 * horizon);",
    "}",
    "float rrModelLobe(float nv, float nl, float nh, float roughness) {",
    "\tfloat a = roughness * roughness, a2 = a * a, denom = nh * nh * (a2 - 1.0) + 1.0;",
    "\tfloat distribution = a2 / max(3.14159265 * denom * denom, 1e-8);",
    "\tfloat visibility = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-5);",
    "\treturn min(distribution * visibility * nl, 4.0);",
    "}",
    "vec3 rrModelSpecular(vec3 p, vec3 n, vec3 v, float roughness, vec3 f0) {",
    "\tif (dot(rrKeyColor, rrKeyColor) <= 0.0) return vec3(0.0);",
    "\tvec3 l = rrKeyLight.w > 0.5 ? normalize(rrKeyLight.xyz - p) : normalize(rrKeyLight.xyz);",
    "\tfloat nl = max(dot(n, l), 0.0);",
    "\tif (nl <= 0.0) return vec3(0.0);",
    "\tfloat fall = 1.0;",
    "#ifdef RR_SHADOW_TAPS",
    "\tif (rrKeyLight.w < 0.5) fall *= 1.0 - clamp(rrSunShaded, 0.0, 1.0);",
    "#endif",
    "\tif (fall <= 0.0) return vec3(0.0);",
    "\tfloat nv = max(dot(n, v), 0.0001);",
    "\tvec3 h = normalize(l + v); float nh = max(dot(n, h), 0.0), vh = max(dot(v, h), 0.0);",
    "\tfloat f5 = pow(1.0 - vh, 5.0);",
    "\tvec3 fresnel = f0 + (1.0 - f0) * f5;",
    "\tvec3 response = fresnel * rrModelLobe(nv, nl, nh, roughness);",
    "\tif (rrModelCoat.x > 0.0) {",
    "\t\tfloat coatF = 0.04 + 0.96 * f5;",
    "\t\tresponse = response * (1.0 - rrModelCoat.x * coatF) + rrModelCoat.x * coatF * rrModelLobe(nv, nl, nh, max(rrModelCoat.y, 0.0525));",
    "\t}",
    "\treturn rrKeyColor * fall * response;",
    "}"
].join("\n");

Reactor3D.MODEL_SPECULAR_GLSL = [
    "vec3 rrModelAmbient(vec3 reflected, float roughness) {",
    "\tfloat width = max(0.08, roughness * 0.6);",
    "\tfloat horizon = exp2(-reflected.y * reflected.y / (width * width));",
    "\treturn rrAmbient * (0.25 + 0.75 * max(reflected.y, 0.0) + 3.0 * horizon);",
    "}",
    "float rrModelLobe(float nv, float nl, float nh, float roughness) {",
    "\tfloat a = roughness * roughness, a2 = a * a, denom = nh * nh * (a2 - 1.0) + 1.0;",
    "\tfloat distribution = a2 / max(3.14159265 * denom * denom, 1e-8);",
    "\tfloat visibility = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-5);",
    "\treturn min(distribution * visibility * nl, 4.0);",
    "}",
    "vec3 rrModelSpecular(vec3 p, vec3 n, vec3 v, float roughness, vec3 f0) {",
    "\tvec3 sum = vec3(0.0);",
    "\tfloat nv = max(dot(n, v), 0.0001);",
    "\tivec3 cell = ivec3(floor((p - rrLightGridOrigin) * " + (1 / Reactor3D.LightGrid.step).toFixed(6) + "));",
    "\tbool grid = rrLightGridEnabled != 0 && all(greaterThanEqual(cell, ivec3(0))) && all(lessThan(cell, ivec3(" + Reactor3D.LightGrid.size.join(", ") + ")));",
    "\tuint mask = grid ? texelFetch(rrLightGrid, cell, 0).r : 0u;",
    "\tif (!grid && rrLightGridEnabled != 0) { grid = true; mask = rrLightGridSpill; }",
    "\tfor (int step = 0; step < " + Reactor3D.SHADER_LIGHTS + "; step++) {",
    "\t\tint i = step;",
    "\t\tif (grid) {",
    "\t\t\tif (mask == 0u) break;",
    "\t\t\tuint bit = mask & (~mask + 1u);",
    "\t\t\ti = int(log2(float(bit)) + 0.5);",
    "\t\t\tmask ^= bit;",
    "\t\t}",
    "\t\tif (i >= rrLightCount) break;",
    "\t\tvec4 lp = rrLightPos[i], lc = rrLightColor[i], aim = rrLightAim[i];",
    "\t\tvec3 d = p - lp.xyz, l; float fall;",
    "\t\tif (lc.w > 2.5) {",
    "\t\t\tfall = smoothstep(lp.w, lp.w * 0.6, length(d.xz)); l = normalize(aim.xyz);",
    "\t\t} else {",
    "\t\t\tfloat r = max(lp.w, 0.001);",
    "\t\t\tfloat d2 = dot(d, d);",
    "\t\t\tif (d2 >= r * r) continue;",
    "\t\t\tfloat dist = sqrt(d2); l = -d / max(dist, 0.0001);",
    "\t\t\tfall = 1.0 - dist / r; fall *= fall;",
    "\t\t\tif (lc.w > 1.5) {",
    "\t\t\t\tfloat along = dot(d, aim.xyz); if (along < 0.0 || along > lp.w) continue;",
    "\t\t\t\tfall = smoothstep(aim.w, aim.w * 0.35, length(d - aim.xyz * along)) * sqrt(max(0.0, 1.0 - along / r));",
    "\t\t\t} else if (lc.w > 0.5) fall *= smoothstep(aim.w, mix(aim.w, 1.0, 0.35), dot(-l, aim.xyz));",
    "\t\t}",
    "\t\tfloat nl = max(dot(n, l), 0.0); if (fall <= 0.0 || nl <= 0.0) continue;",
    "#ifdef RR_SHADOW_TAPS",
    "\t\tfloat row = rrLightShadow[i];",
    "\t\tif (row > " + ((Reactor3D.SUN_SHADOW_ROW || 64) - 0.5).toFixed(1) + ") fall *= clamp(1.0 - rrSunShaded / max(fall, 1e-6), 0.0, 1.0);",
    "\t\telse if (row >= 0.0) fall *= rrShadowAt(int(row + 0.5), p);",
    "#endif",
    "\t\tvec3 h = normalize(l + v); float nh = max(dot(n, h), 0.0), vh = max(dot(v, h), 0.0);",
    "\t\tvec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);",
    "\t\tvec3 response = fresnel * rrModelLobe(nv, nl, nh, roughness);",
    "\t\tif (rrModelCoat.x > 0.0) {",
    "\t\t\tfloat coatF = 0.04 + 0.96 * pow(1.0 - vh, 5.0);",
    "\t\t\tresponse = response * (1.0 - rrModelCoat.x * coatF) + rrModelCoat.x * coatF * rrModelLobe(nv, nl, nh, max(rrModelCoat.y, 0.0525));",
    "\t\t}",
    "\t\tsum += lc.rgb * fall * response;",
    "\t}",
    "\treturn sum;",
    "}"
].join("\n");

/**
 * The reflection term for a shiny lit material: the world in the capture,
 * mirrored about the surface normal, blurred by roughness, stronger at a
 * glancing angle (fresnel) unless it is metal, which reflects as strongly
 * face on, in the surface's tint (white chrome, yellow gold). A mirror-bright
 * metal is almost all reflection.
 */
Reactor3D.injectShine = function(material, shader) {
    const shine = this.shineOf(material);
    if (!shine) return;
    const surface = material.userData?.rrSurfaceMap;
    const surfaceUv1 = !!material.userData?.rrSurfaceUv1;
    const surfaceMap = !!(surface?.isTexture && (surfaceUv1 || material.map));
    if (surfaceMap) {
        shader.uniforms.rrSurfaceMap = { value: surface };
        if (surfaceUv1) this.injectUv1(shader);
        shader.fragmentShader = "uniform sampler2D rrSurfaceMap;\n" + shader.fragmentShader;
    }
    const env = this.Reflections.uniforms();
    shader.uniforms.rrEnvMap = env.rrEnvMap;
    shader.uniforms.rrEnvMaxLod = env.rrEnvMaxLod;
    shader.uniforms.rrEnvFlip = env.rrEnvFlip;
    shader.uniforms.rrEnvProbe = env.rrEnvProbe;
    shader.uniforms.rrEnvProbeReach = env.rrEnvProbeReach;
    shader.uniforms.rrSkyLight = env.rrSkyLight;
    const mirror = this.Mirrors.uniforms();
    for (const name of Object.keys(mirror)) shader.uniforms[name] = mirror[name];
    shader.uniforms.rrShine = { value: shine.vector };
    shader.uniforms.rrShineTint = { value: shine.tint };
    // 1: the reflection takes the surface's own colour as well (its picture and vertex colours), as a
    // metal does in PBR and in the Builders; a model's Surface keeps it white unless its tint says.
    if (!shine.albedo || typeof shine.albedo !== "object") shine.albedo = { value: 0 };
    shader.uniforms.rrShineAlbedo = shine.albedo;
    const coat = material.userData?.rrClearcoat;
    const hasCoat = !!(coat && coat.factor > 0);
    shader.uniforms.rrModelCoat = { value: new THREE.Vector2(coat?.factor || 0, coat?.roughness || 0) };
    this.injectWorldNormal(shader);
    const simpleSpec = (this.WEAK_SIMPLE_SPECULAR && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu())
        || shader.fragmentShader.indexOf("rrLightGridOrigin") < 0;
    shader.fragmentShader = shader.fragmentShader.replace("void main()", (simpleSpec ? this.MODEL_SPECULAR_WEAK_GLSL : this.MODEL_SPECULAR_GLSL) + "\nvoid main()");
    // The surface's colour before any light is laid on it (Reactor3D.litMaterial lights diffuseColor there).
    shader.fragmentShader = shader.fragmentShader.replace("#include <alphahash_fragment>", "vec3 rrAlbedo = diffuseColor.rgb;\n\t#include <alphahash_fragment>");
    shader.fragmentShader = [
        "uniform samplerCube rrEnvMap;",
        "uniform float rrEnvMaxLod;",
        "uniform float rrEnvFlip;",
        "uniform vec4 rrEnvProbe;",
        "uniform float rrEnvProbeReach;",
        "uniform vec3 rrSkyLight;",
        Reactor3D.mirrorUniformDeclarations(),
        "uniform float rrMirrorTolerance;",
        "uniform float rrMirrorGain;",
        "uniform vec4 rrShine;",
        "uniform vec3 rrShineTint;",
        "uniform float rrShineAlbedo;",
        "uniform vec2 rrModelCoat;",
        this.WORLD_NORMAL_VARYING
    ].join("\n") + "\n" + shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        [
            "{",
            this.facesLight(material) ? "\tvec3 rrN = rrFaceN;" : "\tvec3 rrN = normalize(vRRWorldNormal);",
            "\tvec4 rrFinish = rrShine;",
            surfaceMap ? "\tvec3 rrSurface = texture2D(rrSurfaceMap, " + (surfaceUv1 ? "vRRUv1" : "vMapUv") + ").rgb; rrFinish.y = clamp(rrFinish.y * rrSurface.g, 0.02, 1.0); rrFinish.z *= rrSurface.b;" : "",
            "\tvec3 rrV = normalize(cameraPosition - vRRWorldPos);",
            // Toward the eye whichever way the file wound it: an inward normal
            // reads as grazing everywhere and glazes the whole surface over.
            "\trrN = dot(rrN, rrV) < 0.0 ? -rrN : rrN;",
            "\tvec3 rrR = reflect(-rrV, rrN);",
            // A capture taken close by (inside a mirror-bright model): its world is taken to lie on
            // a sphere about it, and the lookup aims where the reflected ray meets that sphere, so each
            // point of a flat panel sees its own part of the room and the party stands where a mirror
            // would show them. Far captures (w = 0) look up by direction alone.
            // Only on the model the capture stands in: anything else shiny, far off, reflects by direction
            // (bent around another model's sphere, it came out magnified and blurred).
            // Any live capture: a flat surface looked up by direction alone sampled one patch of the cube
            // and blew it up (zoomed and blurred); on a sphere past it, each point sees its own part.
            "\tif (rrEnvProbeReach >= 0.0) {",
            "\t\tvec3 rrL = vRRWorldPos - rrEnvProbe.xyz;",
            "\t\tfloat rrRadius = rrEnvProbe.w > 0.0 && length(rrL) < rrEnvProbeReach ? rrEnvProbe.w : length(rrL) + 15.0;",
            "\t\tfloat rrB = dot(rrL, rrR);",
            "\t\tfloat rrH = rrB * rrB - (dot(rrL, rrL) - rrRadius * rrRadius);",
            "\t\tif (rrH > 0.0) rrR = normalize(rrL + rrR * (-rrB + sqrt(rrH)));",
            "\t}",
            "\trrR.x *= rrEnvFlip;",
            // The capture's mips are box filtered: a lobe as wide as roughness spreads it
            // reads the level whose texel covers it (sigma = pi r^2 / (1 + r) of the face),
            // and never finer than REFLECTION_MIN_LOD, past which a point capture's near
            // detail (grass a tile below) only speckles a curved surface. The studio has one level.
            "\tfloat rrLod = rrEnvMaxLod > 0.0 ? clamp(rrEnvMaxLod + log2(max(3.14159265 * rrFinish.y * rrFinish.y / (1.0 + rrFinish.y), 1e-6)), "
                + (Reactor3D.REFLECTION_MIN_LOD || 0).toFixed(2) + ", rrEnvMaxLod) : 0.0;",
            "\tvec3 rrEnv = textureLod(rrEnvMap, rrR, rrLod).rgb;",
            // A live capture holds sRGB (flip 1); the studio cube is decoded by the GPU (flip -1).
            "\tif (rrEnvFlip > 0.0) rrEnv = rrSRGBToLinear(rrEnv);",
            // The studio is a noon sky: dimmed and tinted to the map's time of day.
            "\telse rrEnv *= rrSkyLight;",
            // On a mirror panel (facing the plane's way and lying on it) the mirror picture, sharp, at this
            // fragment's own place in the reflected view.
            Reactor3D.mirrorLookup("rrEnv", slot => "rrFinish.y < " + Reactor3D.MIRROR_ROUGHEST.toFixed(3) + " && dot(rrN, rrMirrorPlane" + slot + ".xyz) > 0.92 && abs(dot(vRRWorldPos, rrMirrorPlane" + slot + ".xyz) - rrMirrorPlane" + slot + ".w) < rrMirrorTolerance", "", "rrMirrorGain"),
            "\tfloat rrF0 = mix(0.04, 1.0, rrFinish.z);",
            "\tfloat rrFres = rrF0 + (1.0 - rrF0) * pow(1.0 - clamp(dot(rrN, rrV), 0.0, 1.0), 5.0);",
            // Builder metal uses its authored metallic/roughness response, rather than a lacquer over diffuse paint.
            "\tif (rrShineAlbedo > 0.5) {",
            // The map's ambient represents unresolved surrounding light, which
            // the LDR world capture cannot reconstruct. Give metal that light
            // as a hemisphere reflection, rather than a diffuse paint floor.
            "\t\tvec3 rrDxy = max(abs(dFdx(rrN)), abs(dFdy(rrN)));",
            "\t\tfloat rrRough = clamp(rrFinish.y + max(max(rrDxy.x, rrDxy.y), rrDxy.z), 0.0525, 1.0);",
            "\t\trrEnv = max(rrEnv, rrModelAmbient(rrR, rrRough));",
            "\t\tvec3 rrMetalF0 = mix(vec3(0.04), rrAlbedo, rrFinish.z) * rrShineTint;",
            // Integrated GGX environment response; the rough reflection retains its energy instead of being cubed away.
            "\t\tvec4 rrDfg = rrRough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);",
            "\t\tfloat rrA004 = min(rrDfg.x * rrDfg.x, exp2(-9.28 * max(dot(rrN, rrV), 0.0))) * rrDfg.x + rrDfg.y;",
            "\t\tvec2 rrFab = vec2(-1.04, 1.04) * rrA004 + rrDfg.zw;",
            ...(hasCoat ? [
            "\t\tfloat rrCoatF = rrModelCoat.x * (0.04 + 0.96 * pow(1.0 - max(dot(rrN, rrV), 0.0), 5.0));",
            "\t\tvec3 rrCoatEnv = rrEnv;",
            "\t\tif (rrModelCoat.x > 0.0 && rrEnvMaxLod > 0.0) {",
            "\t\t\tfloat rrCoatLod = clamp(rrEnvMaxLod + log2(max(3.14159265 * rrModelCoat.y * rrModelCoat.y / (1.0 + rrModelCoat.y), 1e-6)), " + (Reactor3D.REFLECTION_MIN_LOD || 0).toFixed(2) + ", rrEnvMaxLod);",
            "\t\t\trrCoatEnv = textureLod(rrEnvMap, rrR, rrCoatLod).rgb;",
            "\t\t\tif (rrEnvFlip > 0.0) rrCoatEnv = rrSRGBToLinear(rrCoatEnv); else rrCoatEnv *= rrSkyLight;",
            "\t\t\trrCoatEnv = max(rrCoatEnv, rrModelAmbient(rrR, rrModelCoat.y));",
            "\t\t}",
            "\t\toutgoingLight = (outgoingLight * (1.0 - rrFinish.z) + rrEnv * (rrMetalF0 * rrFab.x + rrFab.y)) * (1.0 - rrCoatF) + rrCoatEnv * rrCoatF",
            "\t\t\t+ rrModelSpecular(vRRWorldPos, rrN, rrV, rrRough, rrMetalF0);"
            ] : [
            "\t\toutgoingLight = outgoingLight * (1.0 - rrFinish.z) + rrEnv * (rrMetalF0 * rrFab.x + rrFab.y)",
            "\t\t\t+ rrModelSpecular(vRRWorldPos, rrN, rrV, rrRough, rrMetalF0);"
            ]),
            "\t} else {",
            // How much of the texture stays (w): the rest is mirrored over, and what stays
            // takes the reflection as a glaze (a screen blend) of its bright parts only
            // (cubed): crisp highlights over the paint, never a milky wash.
            "\tvec3 rrTint = rrShineTint * mix(vec3(1.0), rrAlbedo, rrShineAlbedo);",
            "\tvec3 rrRefl = rrEnv * rrTint;",
            "\tfloat rrA = clamp(rrShine.x * rrFres, 0.0, 1.0);",
            "\tvec3 rrMirror = mix(outgoingLight, rrRefl, rrA * (1.0 - rrShine.w));",
            "\tvec3 rrGlaze = clamp(rrRefl * rrRefl * rrRefl * 1.6 * rrA * rrShine.w, 0.0, 1.0);",
            "\toutgoingLight = rrMirror + rrGlaze - rrMirror * rrGlaze;",
            // The sun's highlight: a GGX lobe as wide as the roughness, in the reflection's
            // tint, gone where the sun is shadowed. What gives a metal its shape and its
            // color under an open sky; a mirror's is a small bright point.
            "\tif (rrKeyLight.w < 0.5 && dot(rrKeyColor, rrKeyColor) > 0.0) {",
            "\t\tvec3 rrKL = normalize(rrKeyLight.xyz), rrKH = normalize(rrKL + rrV);",
            "\t\tfloat rrKNL = max(dot(rrN, rrKL), 0.0), rrKNH = max(dot(rrN, rrKH), 0.0);",
            "\t\tfloat rrKA = max(rrFinish.y * rrFinish.y, 0.002), rrKA2 = rrKA * rrKA, rrKD = rrKNH * rrKNH * (rrKA2 - 1.0) + 1.0;",
            "\t\tfloat rrKGGX = min(rrKA2 / (3.14159265 * rrKD * rrKD) * rrKNL * 0.25, " + (Reactor3D.SHINE_HIGHLIGHT_MAX || 4).toFixed(2) + ");",
            "#ifdef RR_SHADOW_TAPS",
            "\t\trrKGGX *= 1.0 - clamp(rrSunShaded, 0.0, 1.0);",
            "#endif",
            "\t\toutgoingLight += rrKeyColor * rrTint * (rrKGGX * rrShine.x * rrF0);",
            "\t}",
            "\t}",
            "}",
            "#include <opaque_fragment>"
        ].join("\n")
    );
};

/**
 * A model's glTF emissive (`emissiveFactor`, times `KHR_materials_emissive_strength`,
 * times its `emissiveTexture` where it shares the picture's coordinates):
 * `material.userData.rrEmissive`, a THREE.Color changed in place to animate it,
 * and `rrEmissiveMap`. Added over the lit colour, so no shade, shadow or
 * darkness dims it.
 *
 * Hair (a model material named Hair or Beard,
 * `userData.rrHair`) takes a two-lobe strand sheen (Kajiya-Kay) from the key
 * light: a narrow pale one shifted toward the tip and a broad one in the
 * hair's own colour shifted toward the root, the strand running the way its
 * picture's v runs (root to tip on the builder's cards). Lit by the sun where
 * there is one, else by a share of the ambient from above.
 */
Reactor3D.HAIR_SHEEN = { primary: 0.06, secondary: 0.3, sharp: 110, soft: 24, shift: 0.14 };
Reactor3D.glowKey = function(material) {
    const data = material && material.userData;
    if (!data) return "";
    const emit = data.rrEmissive && (data.rrEmissive.r > 0 || data.rrEmissive.g > 0 || data.rrEmissive.b > 0);
    return (emit ? (data.rrEmissiveMap && data.rrEmissiveMap.isTexture && material.map ? "|emit-map" : "|emit") : "") + (data.rrHair && material.map ? "|hair" : "") + (data.rrSoftCard ? "|soft" : "");
};
Reactor3D.injectSurfaceGlow = function(material, shader) {
    const key = this.glowKey(material);
    if (!key || !shader || shader.fragmentShader.indexOf("#include <opaque_fragment>") < 0) return;
    const data = material.userData, lines = [], decl = [];
    if (/\|emit/.test(key)) {
        shader.uniforms.rrEmissive = { value: data.rrEmissive };
        decl.push("uniform vec3 rrEmissive;");
        if (/emit-map/.test(key)) {
            shader.uniforms.rrEmissiveMap = { value: data.rrEmissiveMap };
            decl.push("uniform sampler2D rrEmissiveMap;");
            lines.push("\toutgoingLight += rrEmissive * texture2D(rrEmissiveMap, vMapUv).rgb;");
        } else lines.push("\toutgoingLight += rrEmissive;");
    }
    if (/\|hair/.test(key)) {
        this.injectWorldNormal(shader);
        // The strand direction the loader worked out (Reactor3D.hairStrandDirections), skinned with the hair.
        if (shader.vertexShader.indexOf("rrHairDir") < 0) {
            shader.vertexShader = "attribute vec3 rrHairDir;\nvarying vec3 vRRHairDir;\n" + shader.vertexShader.replace("#include <project_vertex>", [
                "#include <project_vertex>",
                "{",
                "\tvec3 rrHD = rrHairDir;",
                "#ifdef USE_SKINNING",
                "\trrHD = (skinMatrix * vec4(rrHD, 0.0)).xyz;",
                "#endif",
                "\tvRRHairDir = mat3(modelMatrix) * rrHD;",
                "}"
            ].join("\n"));
            decl.push("varying vec3 vRRHairDir;");
        }
        const h = this.HAIR_SHEEN, f = v => Number(v).toFixed(3);
        lines.push(
            "\t{",
            "\t\tvec3 rrHN = normalize(vRRWorldNormal), rrHV = normalize(cameraPosition - vRRWorldPos);",
            "\t\tif (dot(rrHN, rrHV) < 0.0) rrHN = -rrHN;",
            // The strand: the way the picture's v runs on the surface, from the screen derivatives (taken before any branch).
            "\t\tvec3 rrQ0 = dFdx(vRRWorldPos), rrQ1 = dFdy(vRRWorldPos);",
            "\t\tvec2 rrS0 = dFdx(vMapUv), rrS1 = dFdy(vMapUv);",
            "\t\tfloat rrHD = rrS0.x * rrS1.y - rrS1.x * rrS0.y;",
            "\t\tvec3 rrHT = dot(vRRHairDir, vRRHairDir) > 1e-8 ? vRRHairDir : (rrQ1 * rrS0.x - rrQ0 * rrS1.x) * (rrHD < 0.0 ? -1.0 : 1.0);",
            "\t\trrHT -= rrHN * dot(rrHT, rrHN);",
            "\t\tfloat rrHTL = dot(rrHT, rrHT);",
            "\t\tvec3 rrHL = normalize(rrKeyLight.w < 0.5 ? rrKeyLight.xyz : rrKeyLight.xyz - vRRWorldPos);",
            "\t\tvec3 rrHC = rrKeyLight.w < 0.5 && dot(rrKeyColor, rrKeyColor) > 0.0 ? rrKeyColor : rrAmbient * 0.6;",
            "#ifdef RR_SHADOW_TAPS",
            "\t\trrHC *= 1.0 - clamp(rrSunShaded, 0.0, 1.0);",
            "#endif",
            "\t\tif (rrHTL > 1e-14) {",
            "\t\t\trrHT *= inversesqrt(rrHTL);",
            "\t\t\tvec3 rrHH = normalize(rrHL + rrHV);",
            "\t\t\tvec3 rrT1 = normalize(rrHT + rrHN * " + f(h.shift) + "), rrT2 = normalize(rrHT - rrHN * " + f(h.shift) + ");",
            "\t\t\tfloat rrD1 = dot(rrT1, rrHH), rrD2 = dot(rrT2, rrHH);",
            "\t\t\tfloat rrP = pow(sqrt(max(0.0, 1.0 - rrD1 * rrD1)), " + f(h.sharp) + "), rrSec = pow(sqrt(max(0.0, 1.0 - rrD2 * rrD2)), " + f(h.soft) + ");",
            "\t\t\tfloat rrHNL = clamp(dot(rrHN, rrHL) * 0.5 + 0.5, 0.0, 1.0);",
            "\t\t\toutgoingLight += rrHC * rrHNL * (" + f(h.primary) + " * rrP * mix(vec3(1.0), diffuseColor.rgb, 0.5) + " + f(h.secondary) + " * rrSec * diffuseColor.rgb);",
            "\t\t}",
            "\t}"
        );
    }
    if (/\|soft/.test(key)) {
        // A soft card (a cloud bank's): faded as it is seen edge on, by its own face's facing (from the screen
        // derivatives: its normals are the bank's, for the light). Face on it is whole; past about 25 degrees off its
        // plane it is fully there, and along it nothing.
        this.injectWorldNormal(shader);
        lines.push(
            "\t{",
            "\t\tvec3 rrCF = normalize(cross(dFdx(vRRWorldPos), dFdy(vRRWorldPos)));",
            "\t\tfloat rrCA = abs(dot(rrCF, normalize(cameraPosition - vRRWorldPos)));",
            "\t\tdiffuseColor.a *= smoothstep(0.06, 0.42, rrCA);",
            "\t}"
        );
    }
    shader.fragmentShader = decl.join("\n") + "\n" + shader.fragmentShader.replace("#include <opaque_fragment>", lines.join("\n") + "\n#include <opaque_fragment>");
};

/**
 * Clothes on the Character Builder's people (`userData.rrCloth`, 0.2 to 0.5: how smooth the cloth is). A map's ambient
 * falls on every side alike, so a plain dark coat drew as one flat shape wherever no lamp or sun reached it, with its
 * folds and weave loaded and unseen. Here the ambient's share of the light is shaped as from over the viewer's
 * shoulder (`low` on what turns away, `low + range` on what faces it); the weave is drawn by its own relief
 * (`relief`, light on one side of a ridge and dark on the other, `bend` for the highlight), its cavities (`cavity`) and
 * its patches, the smooth ones lighter and the rough ones darker than the whole (`patches`: they show from as far as the game is played, ridges
 * do not; full from `far` tiles off, 0.3 of it close by);
 * and a small highlight (`glint`, `gloss` more of it where the surface picture is smooth) runs along the ridges.
 * It uses the normal and the cavity picture the light already read, and that picture's one-pixel mip level for its
 * mean: no lamp loop and no draw is added.
 * Skin, faces and hair never have it. CLOTH_LIGHT = false lights clothes as before (read when a material compiles).
 */
Reactor3D.CLOTH_LIGHT = true;
Reactor3D.CLOTH = { low: 0.6, range: 0.6, relief: 3.5, bend: 2, cavity: 0.5, patches: 3.5, far: 8, glint: 0.06, gloss: 4, edge: 0.03 };
Reactor3D.clothKey = function(material) {
    const d = material && material.userData;
    return this.CLOTH_LIGHT && d && d.rrCloth > 0 && this.facesLight(material) ? "|cloth" : "";
};
/** After injectSurfaceOcclusion, whose reading of the surface picture (rrCavity: cavity, roughness) it shares. */
Reactor3D.injectCloth = function(material, shader) {
    if (!this.clothKey(material) || !shader || shader.fragmentShader.indexOf("#include <opaque_fragment>") < 0) return;
    const c = this.CLOTH, f = v => Number(v).toFixed(3);
    const map = shader.fragmentShader.indexOf("vec2 rrCavity =") >= 0 ? "rrCavity" : "vec2(1.0)";
    shader.uniforms.rrCloth = { value: material.userData.rrCloth };
    shader.fragmentShader = "uniform float rrCloth;\n" + shader.fragmentShader.replace("#include <opaque_fragment>", [
        "if (rrCloth > 0.0) {",
        "\tvec3 rrCV = cameraPosition - vRRWorldPos;",
        "\tfloat rrCF = inversesqrt(max(dot(rrCV, rrCV), 1e-8)), rrCP = clamp(" + f(1 / c.far) + " / rrCF, 0.3, 1.0);",
        "\trrCV *= rrCF;",
        "\tvec3 rrCSun = rrKeyLight.w < 0.5 ? rrKeyColor : vec3(0.0);",
        "#ifdef RR_SHADOW_TAPS",
        "\trrCSun *= 1.0 - clamp(rrSunShaded, 0.0, 1.0);",
        "#endif",
        "\tvec3 rrCL = normalize(rrCV + vec3(0.45, 0.8, 0.0)), rrCS = vRRWorldNormal * inversesqrt(max(dot(vRRWorldNormal, vRRWorldNormal), 1e-8));",
        "\tif (dot(rrCS, rrCV) < 0.0) rrCS = -rrCS;",
        "\tvec2 rrCM = " + map + ";",
        "\tfloat rrCB = dot(rrFaceN - rrCS, rrCL), rrCD = clamp(dot(rrCS, rrCL), 0.0, 1.0), rrCE = 1.0 - clamp(dot(rrCS, rrCV), 0.0, 1.0);",
        "\tfloat rrCG = clamp(rrCD + " + f(c.bend) + " * rrCB, 0.0, 1.0), rrCA = dot(rrAmbient, vec3(0.333));",
        "\trrCG *= rrCG; rrCG *= rrCG; rrCG *= rrCG; rrCG *= rrCG;",
        "\toutgoingLight *= mix(1.0, " + f(c.low) + " + " + f(c.range) + " * rrCD * rrCD, rrCA / max(rrCA + dot(rrCSun, vec3(0.333)), 1e-4))",
        "\t\t* clamp(1.0 + " + f(c.relief) + " * rrCB, 0.3, 2.2) * mix(1.0, rrCM.r, " + f(c.cavity) + ") * (1.0 + " + f(c.patches) + " * rrCP * (" + (map === "rrCavity" ? "rrCavityMean" : "1.0") + " - rrCM.g));",
        "\toutgoingLight += (rrAmbient + rrCSun) * (rrCloth * " + f(c.glint) + " * (1.0 + " + f(c.gloss) + " * (1.0 - rrCM.g)) * rrCM.r * rrCG + " + f(c.edge) + " * rrCE * rrCE * rrCE);",
        "}",
        "#include <opaque_fragment>"
    ].join("\n"));
};

Reactor3D.surfaceMapsKey = function(material) {
    const d = material?.userData;
    if (!d || d.rrInspectionPbr) return "";
    const sampled = (map, uv1) => map?.isTexture && (uv1 || material.map);
    return (sampled(d.rrSurfaceMap, d.rrSurfaceUv1) ? "|surface" + (d.rrSurfaceUv1 ? "1" : "0") : "")
        + (sampled(d.rrOcclusionMap, d.rrOcclusionUv1) ? "|occlusion" + (d.rrOcclusionUv1 ? "1" : "0") : "");
};

/** Surface cavities shade the base before reflections and glow are added. */
Reactor3D.injectSurfaceOcclusion = function(material, shader) {
    const d = material?.userData;
    if (!d || d.rrInspectionPbr || !d.rrOcclusionMap?.isTexture || !(d.rrOcclusionUv1 || material.map)) return;
    shader.uniforms.rrOcclusionMap = { value: d.rrOcclusionMap };
    shader.uniforms.rrOcclusionStrength = { value: d.rrOcclusionStrength ?? 1 };
    if (d.rrOcclusionUv1) this.injectUv1(shader);
    shader.fragmentShader = "uniform sampler2D rrOcclusionMap;\nuniform float rrOcclusionStrength;\n" + shader.fragmentShader.replace(
        "#include <opaque_fragment>", "vec2 rrCavity = texture2D(rrOcclusionMap, " + (d.rrOcclusionUv1 ? "vRRUv1" : "vMapUv") + ").rg;\n"
            // The whole picture's roughness, off its smallest mip level (injectCloth).
            + (this.clothKey(material) ? "float rrCavityMean = textureLod(rrOcclusionMap, " + (d.rrOcclusionUv1 ? "vRRUv1" : "vMapUv") + ", 12.0).g;\n" : "")
            + "outgoingLight *= mix(1.0, rrCavity.r, rrOcclusionStrength);\n#include <opaque_fragment>");
};

/**
 * Stylized character/model shading (`model.json` -> `shading: "toon" | "ps2"`):
 *   1 = Anime Toon (2-band cel shading, cool-shifted cel shadows, Fresnel rim highlight,
 *       and zero-draw-call grazing silhouette ink contour).
 *   2 = PS2 Retro (crisp 4-step quantized lighting, 4x4 Bayer ordered color dithering,
 *       and subtle cool retro rim glint).
 * Zero cost on standard PBR materials (`rrShading === 0`).
 */
Reactor3D.injectStylizedShading = function(material, shader) {
    const code = material && material.userData ? (material.userData.rrShading | 0) : 0;
    if (!(code > 0) || !shader || !shader.fragmentShader) return;
    if (shader.fragmentShader.indexOf("#include <opaque_fragment>") < 0) return;
    shader.uniforms.rrShadingStyle = { value: code };
    const hasNorm = shader.fragmentShader.indexOf("vRRWorldNormal") >= 0;
    const normExpr = hasNorm
        ? "normalize(dot(vRRWorldNormal, vRRWorldNormal) > 1e-6 ? vRRWorldNormal : vec3(0.0, 1.0, 0.0))"
        : "normalize(cross(dFdx(vRRWorldPos), dFdy(vRRWorldPos)))";
    const decl = [
        "uniform float rrShadingStyle;",
        "float rrStylizeBayer4(vec2 p) {",
        "\tvec2 q = mod(floor(p), 4.0);",
        "\tvec2 a = mod(q, 2.0);",
        "\tvec2 b = floor(q * 0.5);",
        "\tfloat c1 = a.x * 2.0 + a.y * (3.0 - a.x * 4.0);",
        "\tfloat c2 = b.x * 2.0 + b.y * (3.0 - b.x * 4.0);",
        "\treturn (c1 * 4.0 + c2 + 0.5) / 16.0 - 0.5;",
        "}",
        "vec3 rrApplyStylizedShading(vec3 lit, vec3 worldPos, vec3 nrm, float mode) {",
        "\tvec3 viewDir = normalize(cameraPosition - worldPos);",
        "\tfloat ndv = clamp(abs(dot(nrm, viewDir)), 0.0, 1.0);",
        "\tfloat lum = dot(lit, vec3(0.299, 0.587, 0.114));",
        "\tvec3 keyN = dot(rrKeyAt.xyz, rrKeyAt.xyz) > 1e-6 ? normalize(rrKeyAt.w > 0.5 ? (rrKeyAt.xyz - worldPos) : rrKeyAt.xyz) : vec3(0.3, 0.85, 0.4);",
        "\tfloat ndl = dot(nrm, keyN) * 0.5 + 0.5;",
        "\tif (mode < 1.5) {",
        "\t\tfloat band = smoothstep(0.42, 0.52, ndl);",
        "\t\tfloat hi = smoothstep(0.84, 0.91, ndl) * 0.11;",
        "\t\tfloat gain = mix(0.62, 1.14, band) + hi;",
        "\t\tvec3 shadeTint = mix(vec3(0.85, 0.88, 1.09), vec3(1.0), band);",
        "\t\tvec3 cel = lit * gain * shadeTint;",
        "\t\tfloat rim = pow(1.0 - ndv, 3.2) * smoothstep(0.30, 0.65, ndl) * 0.32;",
        "\t\tcel += vec3(rim) * max(lum, 0.25);",
        "\t\tfloat ink = smoothstep(0.11, 0.26, ndv);",
        "\t\treturn cel * mix(0.18, 1.0, ink);",
        "\t}",
        "\tfloat qBand = floor(clamp(ndl, 0.0, 1.0) * 3.5 + 0.5) / 3.5;",
        "\tvec3 retro = lit * mix(1.0, mix(0.58, 1.18, qBand), 0.65);",
        "\tfloat rim2 = pow(1.0 - ndv, 3.5) * 0.14;",
        "\tretro += vec3(0.75, 0.88, 1.05) * rim2 * max(lum, 0.2);",
        "\tfloat dither = rrStylizeBayer4(gl_FragCoord.xy) / 26.0;",
        "\treturn clamp(retro + vec3(dither), 0.0, 2.0);",
        "}"
    ].join("\n") + "\n";
    shader.fragmentShader = decl + shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        "outgoingLight = rrApplyStylizedShading(outgoingLight, vRRWorldPos, " + normExpr + ", rrShadingStyle);\n#include <opaque_fragment>"
    );
};

Reactor3D.litMaterial = function(material) {
    if (!material || material.__reactorLit) return material;
    if (Reactor3D.MipBias) Reactor3D.MipBias.install();
    material.__reactorLit = true;
    const earlier = material.onBeforeCompile;
    material.onBeforeCompile = function(shader, renderer) {
        if (typeof earlier === "function") earlier.call(this, shader, renderer);
        Reactor3D.injectLightShader(shader, renderer, this);
        Reactor3D.injectSurfaceOcclusion(this, shader);
        Reactor3D.injectCloth(this, shader);
        if (Reactor3D.injectMaterialDetail) Reactor3D.injectMaterialDetail(this, shader);
        // A self-lit material (a Glow) ignores the lights: its own uniform, one per material.
        shader.uniforms.rrSelfLit = { value: this.__reactorSelfLit ? 1 : 0 };
        Reactor3D.injectBlendColor(this, shader);
        Reactor3D.injectDissolve(this, shader);
        const feat = Reactor3D.mapShaderFeatures(this);
        if (feat.levelCut) Reactor3D.injectLevelCut(this, shader);
        else {
            // Preserve level-cut uniform refs on materialProperties.uniforms so returning to a cached
            // levelCut program on a later map crossing never leaves its GPU uniforms unset (0).
            const lc = Reactor3D.Levels && typeof Reactor3D.Levels.cutUniforms === "function" ? Reactor3D.Levels.cutUniforms() : null;
            if (lc) for (const name in lc) shader.uniforms[name] = lc[name];
            if (this.__rrLvlClip) shader.uniforms.rrLvlClip = this.__rrLvlClip;
        }
        const ud = this.userData;
        const cb = ud && ud.rrCutBody ? ud.rrCutBody.value : 0;
        const permanentBody = !!(Reactor3D.SHADER_SPECIALIZE && this.__reactorModel && !this.__reactorPieces && (cb === 1 || (cb >= 2 && ud.rrCutWas === 1)));
        if (!permanentBody) Reactor3D.injectCutaway(this, shader);
        else {
            // Always attach cutaway uniform holders even on |body programs so switching back to a cached
            // |sightline program never leaves rrFightStump/rrCutBody at 0 (which discards all y > 0 pixels).
            const d = this.userData || (this.userData = {});
            shader.uniforms.rrFightStump = d.rrFightStump || (d.rrFightStump = { value: 1e9 });
            shader.uniforms.rrCutBody = d.rrCutBody || (d.rrCutBody = { value: cb });
            const cut = Reactor3D._cutawayUniforms;
            if (cut) for (const name in cut) shader.uniforms[name] = cut[name];
        }
        if (feat.waterVol) Reactor3D.injectWaterVolume(this, shader);
        else if (Reactor3D._waterVolumeUniforms) {
            const wv = Reactor3D._waterVolumeUniforms;
            for (const name in wv) shader.uniforms[name] = wv[name];
        }
        Reactor3D.injectShine(this, shader);
        Reactor3D.injectStylizedShading(this, shader);
        // A model variant's color adjustment, last: the texel is adjusted before anything above mixes over it.
        if (Reactor3D.injectLook) Reactor3D.injectLook(this, shader);
        // What a surface gives off over its light, last: its glow and a hair strand's sheen.
        Reactor3D.injectSurfaceGlow(this, shader);
        // A character's merged parts: every map above taken from each part's own layer (Reactor3D.LayeredParts).
        if (Reactor3D.LayeredParts) Reactor3D.LayeredParts.inject(this, shader);
        // Last, over everything declared above: the scene's values from one uniform block, when on.
        Reactor3D.SceneUniformBlock.apply(this, shader, renderer);
    };
    const earlierKey = material.customProgramCacheKey;
    material.customProgramCacheKey = function() {
        const feat = Reactor3D.mapShaderFeatures(this);
        const ud = this.userData;
        const cb = ud && ud.rrCutBody ? ud.rrCutBody.value : 0;
        const permanentBody = !!(Reactor3D.SHADER_SPECIALIZE && this.__reactorModel && !this.__reactorPieces && (cb === 1 || (cb >= 2 && ud.rrCutWas === 1)));
        return (typeof earlierKey === "function" ? earlierKey.call(this) : "") + "|reactor3d-lit"
            + (this.__reactorPieces ? (this.__reactorRock ? "|cutaway|rock" : "|cutaway") : (this.__reactorModel ? (permanentBody ? "|body" : "|sightline") : ""))
            + (this.__reactorGhost ? "|ghost" : "")
            + (this.__rrDissolving || (this.userData && this.userData.rrDissolve && this.userData.rrDissolve.value > -1e8) ? "|dissolve" : "")
            + (Reactor3D.Shadows.active() ? "|shadows" + Reactor3D.Shadows.quality().taps + (feat.sunOnlyShadow ? "|sunonly" : "") : "")
            + (feat.levelCut ? "" : "|nolvlcut")
            + (feat.waterVol ? "" : "|nowatervol")
            + (feat.lightGrid ? "" : "|nolg")
            + (feat.lightVolume ? "" : "|nolv")
            + (Reactor3D.shineOf(this) ? (this.userData && this.userData.rrClearcoat && this.userData.rrClearcoat.factor > 0 ? "|shine|coat" : "|shine") : "")
            + (this.userData && this.userData.rrShading > 0 ? "|shade" + this.userData.rrShading : "")
            + Reactor3D.surfaceMapsKey(this) + Reactor3D.clothKey(this)
            + (Reactor3D.facesLight(this) ? (Reactor3D.normalOnUv1(this) ? "|face-nmap1" : this.userData && this.userData.rrNormalMap && this.userData.rrNormalMap.isTexture && this.map ? "|face-nmap" : "|face") + (Reactor3D.facesPerLight() ? "" : "-share") + (feat.needVertexFace === false ? "-novf" : "") : "")
            + (Reactor3D.glowKey ? Reactor3D.glowKey(this) : "")
            + (Reactor3D.lookOf && Reactor3D.lookOf(this) ? "|look" : "")
            + (Reactor3D.detailProgramKey ? Reactor3D.detailProgramKey(this) : "")
            + (Reactor3D.LayeredParts ? Reactor3D.LayeredParts.programKey(this) : "")
            + Reactor3D.SceneUniformBlock.programKey(this);
    };
    return material;
};

//-----------------------------------------------------------------------------
// Shadows
//
// Every casting light renders six 90-degree faces of depth from where it
// stands into a row of a shared atlas, and the lit materials sample that
// atlas with hardware depth comparison inside their light loop. Two
// atlases: a STATIC one, holding the props and placed models, whose rows
// are rendered only when a light arrives or moves or a prop in its reach
// does, at the coarsest distance level a model has; and a smaller DYNAMIC
// one, holding the characters, whose rows are rendered only when a
// character in that light's reach has moved. A program carries two
// samplers however many lights cast, so the atlas — not the sampler limit
// — says how many may: eight rows at 512 with five taps on a capable GPU,
// four at 256 with one tap on a weak one. Lights with nothing in reach
// need no row at all. The work is spread: a few rows a frame, nearest to
// the player first, and a row keeps its last rendering until the new one
// is drawn.

/**
 * The GPU's class as the 3D code sees it.
 *
 * `Graphics.gpuTier` is the game's answer, read once from the renderer
 * string when the app starts — but the editor's 3D map view loads
 * `reactor_3d.js` on its own, with no `reactor_core.js` and so no
 * `Graphics` at all. Every tier-aware choice in here would quietly take the
 * full-power branch there: the editor's own viewport would run four shadow
 * slots at 512 with five taps on the same laptop the game had just been
 * tuned down to two at 256. So the tier is asked for through here, and the
 * editor sets `gpuTierOverride` from its own renderer once it has one.
 */
Reactor3D.gpuTierOverride = null;

/** Renderers that want the cheap path. `Graphics` owns the canonical pair. */
Reactor3D.WEAK_GPU_PATTERN = /\b(Intel|UHD|Iris|HD Graphics|Mali|Adreno|PowerVR|VideoCore|SwiftShader|llvmpipe|Software|Microsoft Basic Render|Mesa)\b/i;
Reactor3D.WEAK_AMD_PATTERN = /\bRadeon(?:\s*\(TM\))?(?:\s+(?:RX\s+)?Vega\s*\d*)?\s+Graphics\b|\bVega\s*\d+\s+Graphics\b|\bAMD Custom GPU\b|\bRadeon\(TM\)\s+R[2-7]\b|\bRyzen\b[^()]*\bProcessor\b/i;

/** "weak", "full" or "unknown" for a renderer description. */
Reactor3D.classifyGpu = function(description) {
    if (!description) return "unknown";
    // A project may have replaced the patterns on Graphics; honour that.
    const weak = (typeof Graphics !== "undefined" && Graphics.weakGpuPattern) || this.WEAK_GPU_PATTERN;
    const amd = (typeof Graphics !== "undefined" && Graphics.weakAmdPattern) || this.WEAK_AMD_PATTERN;
    return weak.test(description) || amd.test(description) ? "weak" : "full";
};

/** Read the renderer's own name out of a live context, or "" if it will not say. */
Reactor3D.rendererDescription = function(gl) {
    try {
        if (!gl) return "";
        const info = gl.getExtension("WEBGL_debug_renderer_info");
        return String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || "");
    } catch (e) {
        return "";
    }
};

/**
 * The tier every cost decision in this file asks for: an explicit override
 * first, then the game's, and "full" when nobody knows — an unknown GPU is
 * left sharp rather than quietly demoted.
 */
Reactor3D.tier = function() {
    if (this.gpuTierOverride) return this.gpuTierOverride;
    if (typeof Graphics !== "undefined" && Graphics.gpuTier && Graphics.gpuTier !== "unknown") {
        return Graphics.gpuTier;
    }
    return "full";
};

Reactor3D.isWeakGpu = function() {
    return this.tier() === "weak";
};

/**
 * Whether a weak GPU still shades every pixel quickly: Intel's Xe generation (Iris Xe, Mesa's "Intel(R) Xe
 * Graphics", Arc). The weak tier's quarter-size light (HalfLight) and its depth-first pass were tuned on a
 * UHD 630 and an integrated Radeon, where each saved 3 to 8 ms of the GPU. On an Iris Xe laptop (i5-1145G7,
 * 1080p, 2026-11-08) they saved it nothing (Reactor Room 24.0 / 23.6 ms of GPU with and without the split,
 * North Haven 25.0 / 24.7 with neither) and cost the main thread 1.6 to 2.5 ms a frame: 37 -> 40 fps in North
 * Haven with both off, every pixel lit at full size. Such a GPU skips both. `fastShadingOverride` pins it.
 */
Reactor3D.fastShadingOverride = null;
Reactor3D.FAST_SHADING_GPU_PATTERN = /\bIntel\b.*\b(?:Xe|Arc)\b/i;
Reactor3D.fastShading = function() {
    if (this.fastShadingOverride !== null) return !!this.fastShadingOverride;
    const description = (typeof Graphics !== "undefined" && Graphics.gpuDescription)
        ? String(Graphics.gpuDescription)
        : (this.gpuDescription ? String(this.gpuDescription) : "");
    if (this._fastShadingFor !== description) {
        this._fastShadingFor = description;
        this._fastShading = !!description && this.FAST_SHADING_GPU_PATTERN.test(description);
    }
    return this._fastShading;
};

/**
 * The camera the frame is being drawn from, for anything that culls.
 *
 * A host without a `Reactor3D.Viewport` — the editor's map view, which
 * builds its own renderer and camera — sets `cullCamera` instead. Reaching
 * straight for the viewport is the mistake that has now been made three
 * times in this file; go through here.
 */
Reactor3D.cullCamera = null;

Reactor3D.activeCamera = function() {
    if (this.cullCamera) return this.cullCamera;
    try {
        const viewport = this.viewport ? this.viewport() : null;
        return viewport && viewport.camera ? viewport.camera() : null;
    } catch (e) {
        return null;
    }
};

/**
 * The view frustum, rebuilt at most once a frame.
 *
 * A light whose sphere of reach does not touch the frustum cannot light a
 * single fragment anyone can see — every visible fragment is inside the
 * frustum by definition — so dropping it changes no pixel. On the Demo's
 * start map **nine of the ten lights are off screen at any moment**, and
 * every lit pixel was running the distance and falloff maths for all ten.
 * Null when there is no camera to ask, in which case nothing is culled.
 */
Reactor3D.viewFrustum = function() {
    if (typeof THREE === "undefined") return null;
    const camera = this.activeCamera();
    if (!camera) return null;
    // The game stamps frames with Graphics; the editor has no Graphics and
    // counts its own drawn frames in `cullFrame`. Without either the frustum
    // was built once for the first camera pose and every light was culled
    // against it for the rest of the session.
    const stamp = (typeof Graphics !== "undefined" && Graphics.frameCount) || this.cullFrame || 0;
    if (this._frustumAt === stamp && this._frustumCamera === camera && this._frustum) {
        return this._frustum;
    }
    const frustum = this._frustum || (this._frustum = new THREE.Frustum());
    const matrix = this._frustumMatrix || (this._frustumMatrix = new THREE.Matrix4());
    camera.updateMatrixWorld();
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    this._frustumAt = stamp;
    this._frustumCamera = camera;
    return frustum;
};

/** Where the drawing camera stands, in world units, or null with no viewport. */
Reactor3D.viewEye = function() {
    const viewport = this.viewport();
    const camera = viewport && viewport.camera ? viewport.camera() : null;
    if (!camera || typeof THREE === "undefined") return null;
    return camera.getWorldPosition(this._viewEye || (this._viewEye = new THREE.Vector3()));
};

/** Whether a sphere of `radius` at (x, y, z) can reach anything on screen. */
Reactor3D.sphereInView = function(x, y, z, radius) {
    const frustum = this.viewFrustum();
    if (!frustum) return true;
    const sphere = this._cullSphere || (this._cullSphere = new THREE.Sphere());
    sphere.center.set(x, y, z);
    sphere.radius = radius;
    if (frustum.intersectsSphere(sphere)) return true;
    // Or on a picture of the world drawn this frame from elsewhere: the far side of a custom opening (Openings.prepareViews).
    const extra = this.extraViewFrustums;
    for (let i = 0; extra && i < extra.length; i++) if (extra[i].intersectsSphere(sphere)) return true;
    return false;
};
/**
 * Frustums of pictures of the world drawn from other cameras (the views through custom openings), set by whoever
 * draws them: a light that reaches only into one of them is not culled (the floor by a far end came out unlit, black
 * in the Reactor room). Empty when there are none.
 */
Reactor3D.extraViewFrustums = [];

/** "auto" follows the GPU tier; "off" draws none anywhere. */
Reactor3D.SHADOWS = "auto";
/**
 * The most rows either atlas may hold: the uniform arrays are declared this
 * long, and a tier uses up to this many.
 */
Reactor3D.SHADOW_SLOTS = 8;
/**
 * `slots` is the static atlas's rows — how many lights may cast at once —
 * and `dynamicSlots` the dynamic atlas's, how many of those may also carry
 * moving characters. `staticPerFrame` and `dynamicPerFrame` cap how many
 * rows are rendered in one frame; the rest wait, nearest to the player
 * first, and keep their last rendering meanwhile.
 *
 * `dynamicTriangles` is the ceiling on the geometry the moving casters may
 * put into ONE row, and `dynamicInterval` the fewest frames between two
 * renderings of the same row. The ceiling is real: a character is drawn
 * once per face it stands in, per row it stands in, every time it moves.
 * When the cube maps redrew every character six faces a frame into every
 * slot, ten casters totalling 1.93M triangles cost 289 ms of a 392 ms
 * frame on an integrated Radeon, and that GPU set the old budget of 30k.
 * A row now redraws only the faces a caster occupies (one or two), only
 * when it has moved, one row a frame on that tier, at half rate: the same
 * GPU draws a reduced character (about 150k, what the import optimizer
 * makes of one) in a few milliseconds on the frames it moves. The weak
 * budget takes one such character, the full tier a party of them.
 */
// The full tier redraws every dynamic row a frame (`dynamicPerFrame` = `dynamicSlots`). With two of three, a
// player walking where three lights cast (North Haven's square: the sun and two lanterns) had one light's
// shadow of them a frame or two old on every refresh, a different light each time: a shadow flickering
// behind them as they ran, settled once they stopped (63 of 66 refreshes while walking, 2026-11-04).
/**
 * A moving caster's parts as few draws in its shadow rows. In a row a part is drawn with its depth material
 * (Shadows.casterMaterialFor): every part not cut out shares one per side, and a cut-out (hair cards, an eye,
 * stitching) its own. A character made in the game is 17 to 39 parts, each a draw in every face and cascade it
 * stands in, against the Demo actor's one; parts with one depth material and one skeleton draw the same depth as
 * one mesh, so they are merged into a stand-in (position, skin and, for a cut-out, uv), bound to the same skeleton.
 * A skin bound "attached" (three's default) lands where its bones and bind matrix put it, whatever node holds the
 * part, so each part's positions are taken through its bind matrix and the stand-in is bound at the identity.
 * Lossless by construction:
 *  - a part that changes shape (expressions, speech: morph targets) joins its stand-in only on frames all its
 *    shapes rest at zero; otherwise those parts draw themselves as before, and their stand-in waits;
 *  - a part drawn at a distance level in rows (GeometryDetail) keeps its own draw, and so its level;
 *  - a stand-in is on the moving-caster layer only, hidden but in these passes, out of the model's own tree
 *    (code that walks a model's parts never meets it), and hides with its character in a face that cannot see it.
 * Built once a character casts, again when its parts change (an outfit, a look); `enabled` false: as before.
 */
Reactor3D.CasterMerge = {
    enabled: true,
    // Fewer parts than this in a group are left alone: nothing to save.
    MIN_PARTS: 2,
    // Rigid parts on one anchor merge too (a vehicle's pieces, a worn gauntlet's); false: skinned parts only, as before.
    rigid: true,
    // A rigid part seen moving against its anchor in this many passes draws itself from then on (a wheel, a turret).
    MOVES_VOLATILE: 1,
    // Most vertices a single rigid stand-in may merge: copying 600K+ vertices (~15 MB) on the main thread costs
    // far more than drawing the parts already resident on the GPU.
    MAX_RIGID_VERTICES: 120000,
    group(scene) {
        let group = scene.userData.rrCasterStandIns;
        if (!group || group.parent !== scene) {
            group = new THREE.Group();
            group.name = "caster-stand-ins";
            group.matrixAutoUpdate = false;
            group.matrixWorldAutoUpdate = false;
            // Kept by Shadows._hideNonCasters, which gathers before the stand-ins are shown.
            group.userData.rrCasterGroup = true;
            scene.add(group);
            scene.userData.rrCasterStandIns = group;
        }
        return group;
    },
    /**
     * What the parts of `root` are now, in one walk: its meshes into `scan.meshes` in the walk's order (the pass's
     * other loops over the caster read that list, `_swapCasters` and `CasterCrowd.begin`), and whether any mesh, its
     * material or its geometry is another than at the last scan: a stand-in made for other parts is made again.
     * Three numbers a mesh compared in place; this was a string built for every caster in every pass.
     */
    scan(root, scan) {
        scan.at = 0;
        scan.changed = false;
        this._scanInto(root, scan);
        if (scan.at !== scan.count) scan.changed = true;
        scan.count = scan.meshes.length = scan.at;
        scan.round = this._round;
        return scan.changed;
    },
    _scanInto(node, scan) {
        // Not their visibility, which a pass may change for a frame (warming, a split): a part hidden now sits its group out.
        if (node.isMesh) {
            const i = scan.at++, o = i * 3, material = node.material, geometry = node.geometry;
            if (scan.ids.length < o + 3) { const grown = new Int32Array(scan.ids.length * 2); grown.set(scan.ids); scan.ids = grown; }
            const ids = scan.ids;
            // (-1: none; -2: one with no id of its own, a list of materials; 0x20000000: GeometryDetail levels ready.)
            const detail = Reactor3D.GeometryDetail;
            const st = detail && geometry && detail._states ? detail._states.get(geometry) : null;
            const m = material ? (typeof material.id === "number" ? material.id : -2) : -1;
            const g = geometry ? ((typeof geometry.id === "number" ? geometry.id : -2) ^ (st && detail.simplified(st) ? 0x20000000 : 0)) : -1;
            if (i >= scan.count || ids[o] !== node.id || ids[o + 1] !== m || ids[o + 2] !== g) {
                scan.changed = true;
                ids[o] = node.id; ids[o + 1] = m; ids[o + 2] = g;
            }
            scan.meshes[i] = node;
        }
        const children = node.children;
        for (let i = 0; i < children.length; i++) this._scanInto(children[i], scan);
    },
    /** The meshes under `root` as this pass's scan found them, or null when it was not scanned this pass. */
    scanned(root) {
        const record = root.userData.rrCasterStandIns, scan = record && record.scan;
        return this.enabled && scan && scan.round === this._round ? scan.meshes : null;
    },
    _round: 0,
    /** Whether `part` and every node above it up to `root` is shown: a rigid part hidden by a parent (a stowed weapon) draws nothing. */
    shown(part, root) {
        for (let node = part; node; node = node.parent) {
            if (!node.visible) return false;
            if (node === root) return true;
        }
        return false;
    },
    /** What a rigid part rides: the nearest bone above it, else the caster's root. */
    anchorOf(part, root) {
        for (let node = part.parent; node; node = node.parent) {
            if (node.isBone || node === root) return node;
        }
        return root;
    },
    /** `part`'s place in `anchor`'s frame now, into `out` (16 numbers from `at`). */
    relative(part, inverse, out, at) {
        const a = inverse.elements, b = part.matrixWorld.elements;
        for (let c = 0; c < 4; c++) {
            const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
            out[at + c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
            out[at + c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
            out[at + c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
            out[at + c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
        }
    },
    /**
     * Rigid parts that draw alike in a row, grouped by depth material and what they ride (`anchorOf`): a vehicle's
     * dozens of pieces on its root, a worn gauntlet's pieces on the hand's bone. Parts once seen moving against their
     * anchor (`volatile`: a wheel, a turret) are left out, and draw themselves.
     */
    rigidGroups(root, shadows, volatile) {
        const detail = Reactor3D.GeometryDetail, groups = new Map();
        root.traverse(child => {
            if (!child.isMesh || child.isSkinnedMesh || child.isInstancedMesh || child.isBatchedMesh || !child.castShadow || Array.isArray(child.material)) return;
            if (child.userData && child.userData.rrCasterStandIn) return;
            if (volatile && volatile.has(child)) return;
            const g = child.geometry, position = g && g.attributes.position;
            if (!position || g.groups.length || this.hasShapes(child)) return;
            const count = g.index ? g.index.count : position.count;
            if (g.drawRange.start !== 0 || g.drawRange.count < count) return;
            const state = detail && detail._states && detail._states.get(g);
            if (state && detail.simplified(state)) return;
            const own = child.customDepthMaterial && child.customDepthMaterial.__rrCaster ? child.customDepthMaterial : null;
            const caster = own && (own.__rrCutout || !own.__rrPooled) ? own : shadows.casterMaterialFor(child.material, false);
            if (caster.__rrCutout && !g.attributes.uv) return;
            const anchor = this.anchorOf(child, root);
            const key = caster.id + "|" + anchor.uuid;
            let entry = groups.get(key);
            if (!entry) groups.set(key, entry = { caster, anchor, parts: [], vertices: 0 });
            entry.parts.push(child);
            entry.vertices += position.count;
        });
        return [...groups.values()].filter(entry => entry.parts.length >= this.MIN_PARTS
            && !(this.MAX_RIGID_VERTICES > 0 && entry.vertices > this.MAX_RIGID_VERTICES));
    },
    /** One rigid geometry of the parts, in their anchor's frame as they stand now; `rel` keeps each part's place there. */
    mergeRigid(parts, anchor, withUv) {
        let vertices = 0, indices = 0;
        for (const part of parts) {
            const g = part.geometry, n = g.attributes.position.count;
            vertices += n; indices += g.index ? g.index.count : n;
        }
        const position = new Float32Array(vertices * 3), uv = withUv ? new Float32Array(vertices * 2) : null;
        const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
        const inverse = new THREE.Matrix4().copy(anchor.matrixWorld).invert();
        const rel = new Float64Array(parts.length * 16), m = new THREE.Matrix4(), at = new THREE.Vector3();
        let v = 0, k = 0;
        parts.forEach((part, j) => {
            this.relative(part, inverse, rel, j * 16);
            m.fromArray(rel, j * 16);
            const g = part.geometry, p = g.attributes.position, t = g.attributes.uv, n = p.count;
            const me = m.elements;
            const m0 = me[0], m1 = me[1], m2 = me[2], m4 = me[4], m5 = me[5], m6 = me[6], m8 = me[8], m9 = me[9], m10 = me[10], m12 = me[12], m13 = me[13], m14 = me[14];
            if (!p.isInterleavedBufferAttribute && !p.normalized && p.itemSize === 3 && p.array) {
                const pa = p.array;
                for (let i = 0, s3 = 0, d3 = v * 3; i < n; i++, s3 += 3, d3 += 3) {
                    const x = pa[s3], y = pa[s3 + 1], z = pa[s3 + 2];
                    position[d3] = m0 * x + m4 * y + m8 * z + m12;
                    position[d3 + 1] = m1 * x + m5 * y + m9 * z + m13;
                    position[d3 + 2] = m2 * x + m6 * y + m10 * z + m14;
                }
            } else {
                for (let i = 0; i < n; i++) {
                    const o = v + i;
                    at.set(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(m);
                    position[o * 3] = at.x; position[o * 3 + 1] = at.y; position[o * 3 + 2] = at.z;
                }
            }
            if (uv) {
                if (!t.isInterleavedBufferAttribute && !t.normalized && t.itemSize === 2 && t.array) {
                    uv.set(t.array.length === n * 2 ? t.array : t.array.subarray(0, n * 2), v * 2);
                } else {
                    for (let i = 0; i < n; i++) { const o = (v + i) * 2; uv[o] = t.getX(i); uv[o + 1] = t.getY(i); }
                }
            }
            if (g.index) {
                const src = g.index, sa = src.array, cnt = src.count;
                if (sa) for (let i = 0; i < cnt; i++) index[k++] = sa[i] + v;
                else for (let i = 0; i < cnt; i++) index[k++] = src.getX(i) + v;
            } else for (let i = 0; i < n; i++) index[k++] = v + i;
            v += n;
        });
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
        if (uv) geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        geometry.setIndex(new THREE.BufferAttribute(index, 1));
        geometry.computeBoundingSphere();
        geometry.userData.rrCasterStandIn = true;
        return { geometry, rel };
    },
    /** Whether every part still stands where its stand-in was made (to a hundred-thousandth); the parts that moved go into `moved`. */
    held(entry, moved) {
        const inverse = this._inverse || (this._inverse = new THREE.Matrix4());
        const now = this._now || (this._now = new Float64Array(16));
        inverse.copy(entry.anchor.matrixWorld).invert();
        let ok = true;
        for (let j = 0; j < entry.parts.length; j++) {
            this.relative(entry.parts[j], inverse, now, 0);
            const rel = entry.rel, base = j * 16;
            for (let i = 0; i < 16; i++) {
                const d = now[i] - rel[base + i];
                if (d > 1e-5 || d < -1e-5) { ok = false; moved.push(entry.parts[j]); break; }
            }
        }
        return ok;
    },
    hasShapes(mesh) {
        const morph = mesh.geometry && mesh.geometry.morphAttributes;
        return !!(morph && morph.position && morph.position.length);
    },
    resting(mesh) {
        const w = mesh.morphTargetInfluences;
        if (w) for (let i = 0; i < w.length; i++) if (w[i] !== 0) return false;
        return true;
    },
    isIdentity(m) {
        const e = m.elements;
        for (let i = 0; i < 16; i++) if (e[i] !== (i % 5 === 0 ? 1 : 0)) return false;
        return true;
    },
    /** The parts of `root` that may be merged, grouped by what they are drawn with in a row. */
    groups(root, shadows) {
        const detail = Reactor3D.GeometryDetail, groups = new Map();
        root.traverse(child => {
            if (!child.isSkinnedMesh || !child.castShadow || Array.isArray(child.material)) return;
            const g = child.geometry, position = g && g.attributes.position;
            if (!position || !g.attributes.skinIndex || !g.attributes.skinWeight || g.groups.length) return;
            const count = g.index ? g.index.count : position.count;
            if (g.drawRange.start !== 0 || g.drawRange.count < count) return;
            // One drawn at a distance level in rows keeps its own draw.
            const state = detail && detail._states && detail._states.get(g);
            if (state && detail.simplified(state)) return;
            const own = child.customDepthMaterial && child.customDepthMaterial.__rrCaster ? child.customDepthMaterial : null;
            const caster = own && (own.__rrCutout || !own.__rrPooled) ? own : shadows.casterMaterialFor(child.material, true);
            if (caster.__rrCutout && !g.attributes.uv) return;
            if (child.bindMode !== THREE.AttachedBindMode || !child.skeleton) return;
            const shapes = this.hasShapes(child);
            const key = caster.id + "|" + child.skeleton.uuid + "|" + (shapes ? "s" : "r");
            let entry = groups.get(key);
            if (!entry) groups.set(key, entry = { caster, skeleton: child.skeleton, parts: [], shapes });
            entry.parts.push(child);
        });
        return [...groups.values()].filter(entry => entry.parts.length >= this.MIN_PARTS);
    },
    /** One geometry of the parts: their positions, skins and (a cut-out's) uvs, one after another. */
    merge(parts, withUv) {
        let vertices = 0, indices = 0;
        for (const part of parts) {
            const g = part.geometry, n = g.attributes.position.count;
            vertices += n; indices += g.index ? g.index.count : n;
        }
        const position = new Float32Array(vertices * 3), skinIndex = new Uint16Array(vertices * 4), skinWeight = new Float32Array(vertices * 4);
        const uv = withUv ? new Float32Array(vertices * 2) : null, index = new Uint32Array(indices);
        const at = new THREE.Vector3();
        let v = 0, k = 0;
        for (const part of parts) {
            const g = part.geometry, p = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, t = g.attributes.uv, n = p.count;
            // Through its bind matrix: what its bones are given, so the stand-in is bound at the identity.
            const bind = part.bindMatrix, identity = this.isIdentity(bind);
            if (!p.isInterleavedBufferAttribute && !p.normalized && p.itemSize === 3 && p.array) {
                const pa = p.array;
                if (identity) {
                    position.set(pa.length === n * 3 ? pa : pa.subarray(0, n * 3), v * 3);
                } else {
                    const me = bind.elements;
                    const m0 = me[0], m1 = me[1], m2 = me[2], m4 = me[4], m5 = me[5], m6 = me[6], m8 = me[8], m9 = me[9], m10 = me[10], m12 = me[12], m13 = me[13], m14 = me[14];
                    for (let i = 0, s3 = 0, d3 = v * 3; i < n; i++, s3 += 3, d3 += 3) {
                        const x = pa[s3], y = pa[s3 + 1], z = pa[s3 + 2];
                        position[d3] = m0 * x + m4 * y + m8 * z + m12;
                        position[d3 + 1] = m1 * x + m5 * y + m9 * z + m13;
                        position[d3 + 2] = m2 * x + m6 * y + m10 * z + m14;
                    }
                }
            } else {
                for (let i = 0; i < n; i++) {
                    const o = (v + i) * 3;
                    at.set(p.getX(i), p.getY(i), p.getZ(i));
                    if (!identity) at.applyMatrix4(bind);
                    position[o] = at.x; position[o + 1] = at.y; position[o + 2] = at.z;
                }
            }
            if (!si.isInterleavedBufferAttribute && !si.normalized && si.itemSize === 4 && si.array) {
                skinIndex.set(si.array.length === n * 4 ? si.array : si.array.subarray(0, n * 4), v * 4);
            } else {
                for (let i = 0; i < n; i++) {
                    const o = (v + i) * 4;
                    skinIndex[o] = si.getX(i); skinIndex[o + 1] = si.getY(i); skinIndex[o + 2] = si.getZ(i); skinIndex[o + 3] = si.getW(i);
                }
            }
            if (!sw.isInterleavedBufferAttribute && !sw.normalized && sw.itemSize === 4 && sw.array) {
                skinWeight.set(sw.array.length === n * 4 ? sw.array : sw.array.subarray(0, n * 4), v * 4);
            } else {
                for (let i = 0; i < n; i++) {
                    const o = (v + i) * 4;
                    skinWeight[o] = sw.getX(i); skinWeight[o + 1] = sw.getY(i); skinWeight[o + 2] = sw.getZ(i); skinWeight[o + 3] = sw.getW(i);
                }
            }
            if (uv) {
                if (!t.isInterleavedBufferAttribute && !t.normalized && t.itemSize === 2 && t.array) {
                    uv.set(t.array.length === n * 2 ? t.array : t.array.subarray(0, n * 2), v * 2);
                } else {
                    for (let i = 0; i < n; i++) { const o = (v + i) * 2; uv[o] = t.getX(i); uv[o + 1] = t.getY(i); }
                }
            }
            if (g.index) {
                const src = g.index, sa = src.array, cnt = src.count;
                if (sa) for (let i = 0; i < cnt; i++) index[k++] = sa[i] + v;
                else for (let i = 0; i < cnt; i++) index[k++] = src.getX(i) + v;
            } else for (let i = 0; i < n; i++) index[k++] = v + i;
            v += n;
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
        geometry.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
        geometry.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
        if (uv) geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        geometry.setIndex(new THREE.BufferAttribute(index, 1));
        geometry.userData.rrCasterStandIn = true;
        return geometry;
    },
    build(root, shadows, volatile) {
        const scene = (() => { let o = root; while (o.parent) o = o.parent; return o; })();
        const list = [];
        for (const entry of this.groups(root, shadows)) {
            const mesh = new THREE.SkinnedMesh(this.merge(entry.parts, !!entry.caster.__rrCutout), entry.caster);
            mesh.name = "caster-stand-in";
            // Bound at the identity, its positions already in bind space; given the matrix outright, so three never
            // recalculates the skeleton's inverses from the pose it stands in (bind with none does).
            mesh.bindMode = THREE.AttachedBindMode;
            mesh.bind(entry.skeleton, new THREE.Matrix4());
            mesh.matrixAutoUpdate = false;
            mesh.matrixWorldAutoUpdate = false;
            mesh.frustumCulled = false;
            mesh.castShadow = true;
            mesh.layers.set(Reactor3D.SHADOW_LAYER_DYNAMIC);
            mesh.visible = false;
            mesh.customDepthMaterial = entry.caster;
            mesh.userData.rrStandInFor = root;
            this.group(scene).add(mesh);
            list.push({ mesh, parts: entry.parts, shapes: entry.shapes });
        }
        if (this.rigid) list.push(...this.buildRigid(root, shadows, volatile, scene));
        return list;
    },
    /** The rigid stand-ins of `root` (rigidGroups), leaving out `volatile` parts. */
    buildRigid(root, shadows, volatile, scene) {
        const list = [];
        for (const entry of this.rigidGroups(root, shadows, volatile)) {
            const made = this.mergeRigid(entry.parts, entry.anchor, !!entry.caster.__rrCutout);
            const mesh = new THREE.Mesh(made.geometry, entry.caster);
            mesh.name = "caster-stand-in";
            // Placed at its anchor each pass; culled per face by its bounds like any part.
            mesh.matrixAutoUpdate = false;
            mesh.matrixWorldAutoUpdate = false;
            mesh.castShadow = true;
            mesh.layers.set(Reactor3D.SHADOW_LAYER_DYNAMIC);
            mesh.visible = false;
            mesh.customDepthMaterial = entry.caster;
            mesh.userData.rrStandInFor = root;
            this.group(scene).add(mesh);
            list.push({ mesh, parts: entry.parts, shapes: false, anchor: entry.anchor, rel: made.rel });
        }
        return list;
    },
    release(record) {
        if (!record) return;
        for (const entry of record.list) { if (entry.mesh.parent) entry.mesh.parent.remove(entry.mesh); entry.mesh.geometry.dispose(); }
    },
    /**
     * This pass's stand-ins for `root`, shown and placed where their parts are; returns the parts they draw for
     * (the pass leaves those alone), or null. The stand-ins shown are added to `live` for `done`.
     */
    use(root, shadows, live) {
        let record = root.userData.rrCasterStandIns;
        const scan = record && record.scan ? record.scan : { ids: new Int32Array(48), meshes: [], count: 0, at: 0, changed: false, round: -1 };
        if (this.scan(root, scan) || !record) {
            this.release(record);
            // A part seen moving against its anchor (MOVES_VOLATILE passes) stays out of the rigid merge while the parts are these.
            const volatile = new Set();
            record = root.userData.rrCasterStandIns = { scan, list: this.build(root, shadows, volatile), parts: new Set(), volatile, moves: new Map(), stale: false };
        } else if (record.stale) {
            // Only the rigid stand-ins are made again, where their parts stand now; the skinned ones did not change.
            const kept = [];
            for (const entry of record.list) {
                if (entry.anchor) { if (entry.mesh.parent) entry.mesh.parent.remove(entry.mesh); entry.mesh.geometry.dispose(); }
                else kept.push(entry);
            }
            let scene = root; while (scene.parent) scene = scene.parent;
            record.list = this.rigid ? kept.concat(this.buildRigid(root, shadows, record.volatile, scene)) : kept;
            record.stale = false;
        }
        if (!record.list.length) return null;
        // If this character was carried across a border or level into a new scene (Neighbors.carryParty),
        // re-parent its existing stand-ins into the new scene's group rather than losing them to sweep/rebuild.
        let curScene = root; while (curScene.parent) curScene = curScene.parent;
        const targetGroup = curScene ? this.group(curScene) : null;
        if (targetGroup) {
            for (const entry of record.list) {
                if (entry.mesh && entry.mesh.parent !== targetGroup) targetGroup.add(entry.mesh);
            }
        }
        const merged = record.parts;
        merged.clear();
        const bit = 1 << Reactor3D.SHADOW_LAYER_DYNAMIC;
        let moved = null;
        for (const entry of record.list) {
            // Parts that change shape join only while every shape rests; else they draw themselves. A group with a part
            // hidden or not casting now (a pass's warming, the caster budget) sits this pass out the same way.
            if (entry.shapes && !entry.parts.every(part => this.resting(part))) continue;
            const mesh = entry.mesh;
            if (entry.anchor) {
                // Rigid: every part shown (its parents too) and casting, and still where the stand-in was made.
                if (!entry.parts.every(part => (part.layers.mask & bit) && this.shown(part, root))) continue;
                if (!this.held(entry, moved || (moved = []))) continue;
                mesh.matrixWorld.copy(entry.anchor.matrixWorld);
            } else {
                if (!entry.parts.every(part => part.visible && part.parent && (part.layers.mask & bit))) continue;
                // At the identity, world and bind both: an attached skin's own place cancels, so its bones alone place it.
                mesh.matrixWorld.identity();
                mesh.bindMatrixInverse.identity();
            }
            mesh.visible = true;
            live.push(mesh);
            // Its parts are drawn by it this pass, not by themselves.
            for (const part of entry.parts) { merged.add(part); part.visible = false; (live.parts || (live.parts = [])).push(part); }
        }
        // Rigid parts that moved drew themselves this pass; the next makes their groups again where they stand now,
        // and leaves out any that keeps moving.
        if (moved && moved.length) {
            for (const part of moved) {
                const n = (record.moves.get(part) || 0) + 1;
                record.moves.set(part, n);
                if (n >= this.MOVES_VOLATILE) record.volatile.add(part);
            }
            record.stale = true;
        }
        return merged.size ? merged : null;
    },
    done(live) {
        for (const mesh of live) mesh.visible = false;
        live.length = 0;
        if (live.parts) { for (const part of live.parts) part.visible = true; live.parts.length = 0; }
    },
    /** Stand-ins of characters gone from the scene go too (now and then: a map's crowd comes and goes). */
    sweep(scene) {
        const group = scene && scene.userData && scene.userData.rrCasterStandIns;
        if (!group || (this._swept = (this._swept || 0) + 1) % 120) return;
        for (const mesh of group.children.slice()) {
            const root = mesh.userData.rrStandInFor;
            // The crowd's pools share the group and belong to no one character (CasterCrowd keeps them): dropping
            // one here disposed its buffers every 120 passes, and the next pass sent all of it again (68-125 MB,
            // a 40-150 ms frame every two seconds on the owner's laptop, 2026-11-05).
            if (!root) continue;
            let attached = root; while (attached && attached.parent) attached = attached.parent;
            if (attached === scene) continue;
            group.remove(mesh);
            mesh.geometry.dispose();
            if (root && root.userData) delete root.userData.rrCasterStandIns;
        }
    },
    /** In one face: the stand-ins of characters the face hid go with them. */
    follow(live) {
        let hidden = null;
        for (const mesh of live) {
            const root = mesh.userData.rrStandInFor;
            if (mesh.visible && root && !root.visible) { mesh.visible = false; (hidden || (hidden = [])).push(mesh); }
        }
        return hidden;
    },
    unfollow(hidden) {
        for (const mesh of hidden) mesh.visible = true;
    }
};

/**
 * Every moving caster in one draw per shadow face. Each part a face draws costs the main thread the same
 * whatever its size (three's per-object work, then WebGL's checks and, on Windows, ANGLE's translation: about
 * 19 us a draw on the owner's laptop), and a moving shadow row draws every caster in every face it stands in:
 * a party of seven with worn gauntlets was 170-350 shadow draws a frame. Here the casters' shapes live in one
 * vertex pool per depth material, bound to one skeleton made of their own bones (each with its own bind
 * inverse, so every vertex lands where its own skin put it), and a face draws the characters it can see as
 * ranges of that pool in one multi-draw call (WEBGL_multi_draw; without it, one plain draw per range under
 * the one program setup). Taken in:
 *  - CasterMerge's skinned stand-ins drawn with the plain shared depth material;
 *  - its rigid stand-ins that ride a bone of a character's skeleton (a worn gauntlet), skinned to that bone;
 *  - a lone skinned part with no group, at the level a shadow face draws a skin at (the coarsest, as
 *    GeometryDetail.silhouetteShadows has it) or whole when it has none.
 * Everything else draws itself as before: cut-outs, parts mid-expression (CasterMerge leaves them out),
 * parts of a vehicle on its root, anything not yet in the pool (one character's shapes go in per pass, so a
 * crowd arriving costs no frame). Lossless by construction: the same triangles, skins and depth material.
 */
Reactor3D.CasterCrowd = {
    enabled: true,
    // The most vertices taken into a pool in one pass; the rest wait (and draw themselves) for later passes.
    APPEND_VERTICES: 16000,
    // Passes an entry may go unused before its room is given back (to the next entry that fits in it).
    UNUSED_PASSES: 240,
    // A pool's first room, in vertices (and three indices a vertex).
    START_VERTICES: 16384,
    // How often (passes) a pool in use looks for entries gone.
    SWEEP_EVERY: 60,
    // The most indices/vertices one shape may bring (a huge prop/actor draws itself: copying it into the pool costs far more than the 1 draw it saves).
    MAX_ENTRY_INDICES: 120000,
    MAX_ENTRY_VERTICES: 45000,
    // Hard ceiling per pool so no scene ever reallocates/re-uploads tens of megabytes mid-frame via gl.bufferData.
    MAX_POOL_VERTICES: 262144,
    MAX_POOL_INDICES: 786432,
    _pools: new Map(),
    _active: null,
    _pending: null,

    /** The context's draw call, taught to draw the pending ranges instead (once per context). */
    install(gl) {
        if (!gl || gl.__rrCrowdDraw) return;
        const crowd = this, ext = gl.getExtension("WEBGL_multi_draw");
        const draw = gl.drawElements;
        gl.__rrCrowdDraw = true;
        gl.drawElements = function(mode, count, type, offset) {
            const ranges = crowd._pending;
            if (!ranges) return draw.call(this, mode, count, type, offset);
            crowd._pending = null;
            if (ext) ext.multiDrawElementsWEBGL(mode, ranges.counts, 0, type, ranges.offsets, 0, ranges.n);
            else for (let i = 0; i < ranges.n; i++) draw.call(this, mode, ranges.counts[i], type, ranges.offsets[i]);
        };
    },

    /** The pool for one depth material: its mesh, skeleton and the entries in it. */
    pool(material, scene) {
        let pool = this._pools.get(material);
        if (pool && pool.scene !== scene) { this.dispose(pool); pool = null; }
        if (pool) return pool;
        pool = { material, scene, entries: new Map(), vertices: 0, indices: 0, holes: 0, capV: 0, capI: 0, free: [],
            geometry: null, mesh: null, bones: [], inverses: [], slots: new Map(), uses: new Map(), freeSlots: [], skeleton: null, dirtyBones: false,
            ranges: { offsets: new Int32Array(64), counts: new Int32Array(64), n: 0 } };
        this._pools.set(material, pool);
        return pool;
    },
    dispose(pool) {
        if (pool.mesh && pool.mesh.parent) pool.mesh.parent.remove(pool.mesh);
        if (pool.geometry) pool.geometry.dispose();
        if (pool.skeleton) pool.skeleton.dispose();
        this._pools.delete(pool.material);
    },
    /** The pool's slot for bone `k` of `skeleton` (the same bone in two skeletons keeps each one's inverse). */
    slot(pool, skeleton, k) {
        let map = pool.slots.get(skeleton);
        if (!map) pool.slots.set(skeleton, map = new Map());
        let s = map.get(k);
        if (s === undefined) {
            // A slot given back by a skeleton whose last entry went (`sweep`) before a new one at the end.
            s = pool.freeSlots.length ? pool.freeSlots.pop() : pool.bones.length;
            pool.bones[s] = skeleton.bones[k];
            pool.inverses[s] = skeleton.boneInverses[k].clone();
            map.set(k, s);
            pool.dirtyBones = true;
        }
        return s;
    },
    /** Room for `v` vertices and `i` indices more: a pool outgrown is made again at twice the size (all of it sent once). */
    reserve(pool, v, i) {
        if (pool.vertices + v <= pool.capV && pool.indices + i <= pool.capI) return true;
        if ((this.MAX_POOL_VERTICES > 0 && pool.vertices + v > this.MAX_POOL_VERTICES)
            || (this.MAX_POOL_INDICES > 0 && pool.indices + i > this.MAX_POOL_INDICES)) return false;
        // Room enough at first that a party goes in without the pool being made again (each time is one upload of all of it).
        let capV = Math.max(this.START_VERTICES, pool.capV, (pool.vertices + v) * 2);
        let capI = Math.max(this.START_VERTICES * 3, pool.capI, (pool.indices + i) * 2);
        if (this.MAX_POOL_VERTICES > 0) capV = Math.min(this.MAX_POOL_VERTICES, Math.max(capV, pool.vertices + v));
        if (this.MAX_POOL_INDICES > 0) capI = Math.min(this.MAX_POOL_INDICES, Math.max(capI, pool.indices + i));
        const old = pool.geometry, g = new THREE.BufferGeometry();
        const position = new Float32Array(capV * 3), skinIndex = new Uint16Array(capV * 4), skinWeight = new Float32Array(capV * 4), index = new Uint32Array(capI);
        if (old) {
            position.set(old.attributes.position.array.subarray(0, pool.vertices * 3));
            skinIndex.set(old.attributes.skinIndex.array.subarray(0, pool.vertices * 4));
            skinWeight.set(old.attributes.skinWeight.array.subarray(0, pool.vertices * 4));
            index.set(old.index.array.subarray(0, pool.indices));
        }
        g.setAttribute("position", new THREE.BufferAttribute(position, 3));
        g.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
        g.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
        g.setIndex(new THREE.BufferAttribute(index, 1));
        g.userData.rrCasterStandIn = true;
        // A new buffer goes to the GPU whole on its first draw; ranges are only asked for once it has (`sent`).
        pool.geometry = g; pool.capV = capV; pool.capI = capI; pool.sent = false;
        if (pool.mesh) pool.mesh.geometry = g;
        if (old) old.dispose();
        return true;
    },
    /**
     * One entry's shape into the pool. `source` is a geometry in its skin's bind space at the identity (a stand-in, or
     * a part taken through its bind matrix), `skeleton` its skin, or, for a rigid piece, `bone` names the one bone of
     * `skeleton` all its vertices follow and `toBind` takes its positions there.
     */
    append(pool, key, root, source, skeleton, bone, toBind) {
        const p = source.attributes.position, idx = source.index, m = idx ? idx.count : p.count;
        if ((this.MAX_ENTRY_INDICES > 0 && m > this.MAX_ENTRY_INDICES) || (this.MAX_ENTRY_VERTICES > 0 && !idx && p.count > this.MAX_ENTRY_VERTICES)) return null;
        // Refused before, with the pool as full as it is now: known without counting its vertices again (a dogfight's
        // twenty jets and a full pool: 1.5 ms of every frame went to counting shapes there was no room for, 2026-12-23).
        const refused = pool.refused || (pool.refused = new WeakMap()), known = refused.get(source);
        if (known && known.room === (pool.roomed || 0) && known.m === m) return null;
        const refuse = () => { refused.set(source, { room: pool.roomed || 0, m }); return null; };
        // A distance level is an index list over its model's whole buffer: only the vertices it uses are taken.
        let used = null, n = p.count;
        if (idx) {
            const map = new Int32Array(p.count).fill(-1);
            n = 0;
            for (let j = 0; j < m; j++) { const k = idx.getX(j); if (map[k] < 0) map[k] = n++; }
            if (this.MAX_ENTRY_VERTICES > 0 && n > this.MAX_ENTRY_VERTICES) return null;
            used = map;
        }
        let v0, i0, room = null;
        for (let r = 0; r < pool.free.length; r++) {
            const block = pool.free[r];
            if (block.vCount < n || block.iCount < m) continue;
            room = block; pool.free.splice(r, 1);
            v0 = block.vStart; i0 = block.iStart;
            // What is left of the room stays free.
            if (block.vCount > n || block.iCount > m) pool.free.push({ vStart: v0 + n, vCount: block.vCount - n, iStart: i0 + m, iCount: block.iCount - m });
            pool.holes -= n;
            break;
        }
        if (!room) {
            if (!this.reserve(pool, n, m)) return refuse();
            v0 = pool.vertices; i0 = pool.indices;
        }
        const g = pool.geometry;
        const position = g.attributes.position.array, skinIndex = g.attributes.skinIndex.array, skinWeight = g.attributes.skinWeight.array, index = g.index.array;
        const si = source.attributes.skinIndex, sw = source.attributes.skinWeight;
        const at = this._at || (this._at = new THREE.Vector3());
        const local = new Int32Array(Math.max(1, skeleton.bones.length)).fill(-1);
        const slotOf = k => local[k] >= 0 ? local[k] : (local[k] = this.slot(pool, skeleton, k));
        const rigidSlot = bone >= 0 ? slotOf(bone) : -1;
        for (let src = 0; src < p.count; src++) {
            const j = used ? used[src] : src;
            if (j < 0) continue;
            const o = v0 + j;
            at.set(p.getX(src), p.getY(src), p.getZ(src));
            if (toBind) at.applyMatrix4(toBind);
            position[o * 3] = at.x; position[o * 3 + 1] = at.y; position[o * 3 + 2] = at.z;
            if (rigidSlot >= 0) {
                skinIndex[o * 4] = rigidSlot; skinIndex[o * 4 + 1] = 0; skinIndex[o * 4 + 2] = 0; skinIndex[o * 4 + 3] = 0;
                skinWeight[o * 4] = 1; skinWeight[o * 4 + 1] = 0; skinWeight[o * 4 + 2] = 0; skinWeight[o * 4 + 3] = 0;
            } else {
                for (let c = 0; c < 4; c++) {
                    const w = sw.getComponent(src, c);
                    skinWeight[o * 4 + c] = w;
                    skinIndex[o * 4 + c] = w > 0 ? slotOf(si.getComponent(src, c)) : 0;
                }
            }
        }
        if (idx) for (let j = 0; j < m; j++) index[i0 + j] = used[idx.getX(j)] + v0;
        else for (let j = 0; j < m; j++) index[i0 + j] = v0 + j;
        if (pool.sent) {
            for (const name of ["position", "skinIndex", "skinWeight"]) {
                const a = g.attributes[name];
                a.addUpdateRange(v0 * a.itemSize, n * a.itemSize);
                a.needsUpdate = true;
            }
            g.index.addUpdateRange(i0, m);
            g.index.needsUpdate = true;
        }
        if (!room) { pool.vertices += n; pool.indices += m; }
        const entry = { key, root, skeleton, vStart: v0, vCount: n, iStart: i0, iCount: m, seen: this._pass };
        pool.entries.set(key, entry);
        // How many entries read this skeleton's slots: the last one gone gives them back (`sweep`).
        pool.uses.set(skeleton, (pool.uses.get(skeleton) || 0) + 1);
        return entry;
    },
    /** The pool's mesh and skeleton, made again when bones joined. */
    ready(pool) {
        if (!pool.mesh) {
            const mesh = new THREE.SkinnedMesh(pool.geometry, pool.material);
            mesh.name = "caster-crowd";
            mesh.matrixAutoUpdate = false;
            mesh.matrixWorldAutoUpdate = false;
            mesh.frustumCulled = false;
            mesh.castShadow = true;
            mesh.layers.set(Reactor3D.SHADOW_LAYER_DYNAMIC);
            mesh.visible = false;
            mesh.customDepthMaterial = pool.material;
            const crowd = this;
            mesh.onBeforeRender = function() { crowd._pending = mesh.userData.rrRanges && mesh.userData.rrRanges.n ? mesh.userData.rrRanges : null; };
            mesh.onAfterRender = function() { crowd._pending = null; pool.sent = true; };
            pool.mesh = mesh;
        }
        if (pool.mesh.parent !== Reactor3D.CasterMerge.group(pool.scene)) Reactor3D.CasterMerge.group(pool.scene).add(pool.mesh);
        if (pool.dirtyBones || !pool.skeleton) {
            const old = pool.skeleton;
            pool.skeleton = new THREE.Skeleton(pool.bones.slice(), pool.inverses.map(m => m.clone()));
            if (Reactor3D.SkeletonUpdates && Reactor3D.SkeletonUpdates.install) Reactor3D.SkeletonUpdates.install(pool.skeleton);
            pool.mesh.bindMode = THREE.AttachedBindMode;
            pool.mesh.bind(pool.skeleton, new THREE.Matrix4());
            pool.dirtyBones = false;
            if (old) old.dispose();
        }
        pool.mesh.matrixWorld.identity();
        pool.mesh.bindMatrixInverse.identity();
        return pool.mesh;
    },
    /** Rooms of entries gone this long go back; a pool mostly holes is packed again from what is left. */
    sweep(pool) {
        for (const [key, entry] of pool.entries) {
            if (this._pass - entry.seen <= this.UNUSED_PASSES) continue;
            pool.entries.delete(key);
            pool.holes += entry.vCount;
            // Its room is drawn by no range from now on; the next entry that fits takes it.
            pool.free.push({ vStart: entry.vStart, vCount: entry.vCount, iStart: entry.iStart, iCount: entry.iCount });
            pool.roomed = (pool.roomed || 0) + 1;
            // Its skeleton's bones go back with the skeleton's last entry: only vertices in freed rooms name those
            // slots, and no range draws them. Kept, every character that ever cast was multiplied each frame the
            // pool drew, and its model was held for as long as the pool lived.
            const left = (pool.uses.get(entry.skeleton) || 0) - 1;
            if (left > 0) { pool.uses.set(entry.skeleton, left); continue; }
            pool.uses.delete(entry.skeleton);
            const slots = pool.slots.get(entry.skeleton);
            if (!slots) continue;
            for (const s of slots.values()) { pool.bones[s] = this.restBone(); pool.freeSlots.push(s); }
            pool.slots.delete(entry.skeleton);
            pool.dirtyBones = true;
        }
        if (!pool.entries.size) { this.dispose(pool); return false; }
        return true;
    },
    /** What stands in a slot nobody reads: one bone that never moves. */
    restBone() {
        return this._restBone || (this._restBone = new THREE.Bone());
    },

    /**
     * Before a pass's moving rows: takes in what it can of `live` (CasterMerge's stand-ins shown this pass) and of
     * the roots' lone skinned parts, hides what the pools draw, and shows the pools. Returns what `end` puts back.
     */
    begin(scene, live, roots, shadows, renderer) {
        if (!this.enabled || !scene || typeof THREE === "undefined") return null;
        const gl = renderer && renderer.getContext ? renderer.getContext() : null;
        if (!gl || typeof gl.drawElements !== "function") return null;
        this.install(gl);
        this._pass = (this._pass || 0) + 1;
        const state = { hidden: [], used: new Map(), budget: this.APPEND_VERTICES, pools: [] };
        const use = (pool, entry, hide) => {
            entry.seen = this._pass;
            let list = state.used.get(pool);
            if (!list) state.used.set(pool, list = []);
            list.push(entry);
            hide.visible = false;
            state.hidden.push(hide);
        };
        const take = (material, key, root, hide, make, under) => {
            const pool = this.pool(material, scene);
            let entry = pool.entries.get(key);
            if (!entry) {
                if (state.budget <= 0) return;
                entry = make(pool);
                if (!entry) return;
                state.budget -= entry.vCount;
            }
            entry.under = under || hide;
            use(pool, entry, hide);
        };
        const bit = 1 << Reactor3D.SHADOW_LAYER_DYNAMIC;
        for (const mesh of live || []) {
            if (!mesh.visible) continue;
            const root = mesh.userData.rrStandInFor, caster = mesh.material;
            if (!root || !caster || !caster.__rrPooled) continue;
            if (mesh.isSkinnedMesh) {
                take(caster, mesh, root, mesh, pool => this.append(pool, mesh, root, mesh.geometry, mesh.skeleton, -1, null), root);
            } else {
                // A rigid stand-in: its positions are in its anchor's frame, so the anchor is its one bone, at the identity.
                const record = root.userData.rrCasterStandIns, entry = record && record.list.find(e => e.mesh === mesh);
                const anchor = entry && entry.anchor;
                if (!anchor) continue;
                take(this.skinnedTwin(caster, shadows), mesh, root, mesh, pool => this.append(pool, mesh, root, mesh.geometry, this.selfSkin(anchor), 0, null), anchor);
            }
        }
        // Lone skinned parts (a Database character drawn as one skin) at the level their shadow takes.
        const merged = Reactor3D.CasterMerge, detail = Reactor3D.GeometryDetail;
        for (const root of roots || []) {
            if (!root || !root.parent || !root.visible || root.userData.rrShadowCasts === false) continue;
            const record = root.userData.rrCasterStandIns, joined = record && record.parts;
            const each = part => {
                if (!part.isMesh || part.isInstancedMesh || part.isBatchedMesh || !part.visible || !part.castShadow || (joined && joined.has(part)) || !(part.layers.mask & bit)) return;
                if (part.userData.rrCasterStandIn || !merged.shown(part, root)) return;
                const caster = part.customDepthMaterial;
                if (!caster || !caster.__rrPooled || Array.isArray(part.material)) return;
                if (!part.isSkinnedMesh) {
                    // A rigid part (a piece that moves on its own, a lone prop part): its own bone, its positions its own.
                    const g = part.geometry, position = g && g.attributes.position;
                    if (!position || g.groups.length || merged.hasShapes(part)) return;
                    const count = g.index ? g.index.count : position.count;
                    if (g.drawRange.start !== 0 || g.drawRange.count < count) return;
                    const state1 = detail && detail._states && detail._states.get(g);
                    if (state1 && detail.simplified(state1)) return;   // its level is picked per face
                    take(this.skinnedTwin(caster, shadows), part, root, part, pool => this.append(pool, part, root, g, this.selfSkin(part), 0, null));
                    return;
                }
                // Expression shapes join while they rest, as CasterMerge's groups do: the shape then is the base one.
                if (merged.hasShapes(part) && !merged.resting(part)) return;
                if (part.bindMode !== THREE.AttachedBindMode || !part.skeleton) return;
                let g = part.geometry;
                const state0 = detail && detail._states && detail._states.get(g);
                if (state0 && detail.simplified(state0)) {
                    // Drawn at a level in the faces: only the coarsest (a skin's silhouette), and only once it is made.
                    if (!detail.silhouetteShadows || !detail.skinned || part.userData.rrNoDetail || !detail.fresh(state0)) return;
                    g = state0.levels[state0.levels.length - 1].geometry;
                }
                const position = g.attributes.position;
                if (!position || !g.attributes.skinIndex || !g.attributes.skinWeight || g.groups.length) return;
                // A very large shape draws itself: copying it into the pool costs more than the draw it saves.
                if ((g.index ? g.index.count : position.count) > this.MAX_ENTRY_INDICES) return;
                const count = g.index ? g.index.count : position.count;
                if (g.drawRange.start !== 0 || g.drawRange.count < count) return;
                const keys = part.userData.rrCrowdKeys || (part.userData.rrCrowdKeys = new Map());
                let key = keys.get(g);
                if (!key) keys.set(g, key = { part, geometry: g });
                const identity = merged.isIdentity(part.bindMatrix);
                // A part with shapes casts with its layout's material; the pool's copy has none, so it takes the plain one.
                take(merged.hasShapes(part) ? shadows.casterMaterialFor(part.material, true) : caster, key, root, part,
                    pool => this.append(pool, key, root, g, part.skeleton, -1, identity ? null : part.bindMatrix));
            };
            // Its meshes as this pass's scan walked them (the same ones in the same order), else walked here.
            const meshes = merged.scanned(root);
            if (meshes) for (let i = 0; i < meshes.length; i++) each(meshes[i]);
            else root.traverse(each);
        }
        for (const [pool, entries] of state.used) {
            if (!entries.length) continue;
            const mesh = this.ready(pool);
            mesh.visible = true;
            pool.used = entries.length > 1 ? entries.sort((a, b) => a.iStart - b.iStart) : entries;
            this.ranges(pool, pool.used, null);
            state.pools.push(pool);
        }
        // Pools not drawn this pass stay hidden; every SWEEP_EVERY passes each pool of the scene gives back the rooms of
        // entries long unused (after this pass marked what it used).
        const sweeping = this._pass % this.SWEEP_EVERY === 0;
        for (const pool of [...this._pools.values()]) {
            const used = state.used.has(pool) && pool.scene === scene;
            if (!used && pool.mesh) pool.mesh.visible = false;
            if (pool.scene === scene && (sweeping || !used)) this.sweep(pool);
        }
        this._active = state;
        return state;
    },
    /** The pools' ranges for one face: the entries whose characters the face did not cull (all, with `hidden` null). */
    face() {
        const state = this._active;
        if (!state) return null;
        let off = null;
        for (const pool of state.pools) {
            const n = this.ranges(pool, pool.used, true);
            if (!n && pool.mesh.visible) { pool.mesh.visible = false; (off || (off = [])).push(pool.mesh); }
        }
        return off;
    },
    unface(off) {
        if (off) for (const mesh of off) mesh.visible = true;
    },
    ranges(pool, sorted, culled) {
        let r = pool.ranges;
        if (r.offsets.length < sorted.length) r = pool.ranges = { offsets: new Int32Array(sorted.length * 2), counts: new Int32Array(sorted.length * 2), n: 0 };
        let n = 0, end = -1;
        const carrier = culled ? Reactor3D.Shadows._carrierHidden : null;
        for (const e of sorted) {
            if (culled && !e.root.visible) continue;
            if (carrier && this.under(e.under, carrier)) continue;
            // Next to the last range: one longer range.
            if (n && e.iStart === end) { r.counts[n - 1] += e.iCount; end += e.iCount; continue; }
            r.offsets[n] = e.iStart * 4; r.counts[n] = e.iCount; n++;
            end = e.iStart + e.iCount;
        }
        r.n = n;
        pool.mesh.userData.rrRanges = r;
        return n;
    },
    /** After the pass: what the pools drew is shown again, and the pools hide. */
    end(state) {
        if (!state) return;
        for (const object of state.hidden) object.visible = true;
        for (const pool of state.pools) if (pool.mesh) pool.mesh.visible = false;
        this._active = null;
        this._pending = null;
    },
    /** A rigid object as a skin of one bone, itself, at the identity: three's skinning reads only a bone's world matrix. */
    selfSkin(object) {
        return object.userData.rrCrowdSkin || (object.userData.rrCrowdSkin = { bones: [object], boneInverses: [new THREE.Matrix4()] });
    },
    /** The skinned depth material of the same side as a rigid one (the pools draw everything as skin). */
    skinnedTwin(caster, shadows) {
        const side = caster.side === THREE.BackSide ? THREE.FrontSide : caster.side === THREE.FrontSide ? THREE.BackSide : caster.side;
        return shadows.casterMaterialFor({ side }, true);
    },
    /** Whether `object` is `ancestor` or under it. */
    under(object, ancestor) {
        for (let node = object; node; node = node.parent) if (node === ancestor) return true;
        return false;
    }
};

Reactor3D.SHADOW_QUALITY = {
    // One moving-caster row on the full tier (owner, 2026-11-05: "shadows just have to be roughly plausible, performance is
    // more important"): characters cast moving shadows from the light that matters most to the player; every light keeps
    // its static row. Three rows were ~10 faces and ~1.9 ms a frame while walking North Haven's square on the laptop (one:
    // 14.1 -> 11.6 ms a frame); a single row drawn every frame cannot show the stale-row flicker that two of three did.
    full: { slots: 8, dynamicSlots: 1, size: 512, taps: 5, dynamicTriangles: 600000, staticPerFrame: 2, dynamicPerFrame: 1, dynamicInterval: 1, sunSize: 1024, sunSpans: [24, 96], dynamicRowsWithSun: true },
    weak: { slots: 4, dynamicSlots: 1, size: 256, taps: 1, dynamicTriangles: 140000, staticPerFrame: 1, dynamicPerFrame: 1, dynamicInterval: 2, sunSize: 512, sunSpans: [16, 64], dynamicRowsWithSun: false }
};
// A CPU-limited Auto profile retains character shadows. Keep the atlas and
// shader layout, but spend less on casters and redraw moving rows less often.
Reactor3D.SHADOW_QUALITY.fullCpu = Object.assign({}, Reactor3D.SHADOW_QUALITY.full, {
    dynamicTriangles: 300000, staticPerFrame: 1, dynamicPerFrame: 1, dynamicInterval: 2
});
// The Quality levels' "lite" shadows on the weak tier: the same atlas and shader, moving casters redrawn every
// third frame and fewer of them (Reactor3D.Quality.shadowMode).
Reactor3D.SHADOW_QUALITY.weakLite = Object.assign({}, Reactor3D.SHADOW_QUALITY.weak, {
    dynamicTriangles: 120000, dynamicInterval: 3
});
/**
 * A sun casts along one direction through an orthographic map that follows
 * the focus, not through six cube faces from where it hangs: a cube face
 * from 150 tiles up spreads one texel over a tile or more of ground, and its
 * perspective depth spends the compare offset on tens of tiles, so every
 * caster shaded its own lit side and nothing under it kept a shape.
 *
 * `sunSize` is one cascade's side in texels and `sunSpans` the ground each
 * cascade covers, in tiles, nearest first: two square cascades sit side by
 * side in a band under the rows of both atlases (static casters in the
 * static atlas, moving ones in the dynamic atlas), so a lit program keeps
 * its two shadow samplers. False draws the sun through a cube row, as before.
 *
 * `dynamicRowsWithSun` false (the weak tier): while the sun's cascades cast,
 * the characters cast through them alone, and the lamps' rows hold only the
 * props and buildings. Redrawing a walking party into a lamp's cube faces
 * every other frame cost more than every other shadow together.
 */
Reactor3D.SUN_SHADOW_MAP = true;
/** Where the sun reads in `rrLightShadow`: any value above the cube rows. */
Reactor3D.SUN_SHADOW_ROW = 64;
/** A cascade is laid again round the focus once it strays this share of the cascade's span from its centre. */
Reactor3D.SUN_SHADOW_RECENTER = 0.125;
/** The sun's direction is taken again once it turns this far from the one the cascades hold, in radians. */
Reactor3D.SUN_SHADOW_TURN = 0.0175;
/** How far the cascade's box reaches toward the sun and away from it from the focus, in tiles. */
Reactor3D.SUN_SHADOW_REACH = 64;
/**
 * Under a high open sky (a map whose room is taller than SUN_SHADOW_REACH), or while the eye is more than `from` tiles
 * over the ground (until it is under `to` again), the far cascade covers the whole map and is laid once: no edge of it is
 * ever in view. A jet crossed the usual square in two seconds, and whole towers' shadows came and went as it was laid
 * again (Ironwing Airfield, 2026-12-23). The near cascade is `near` times its span on such a map, `high` times from high up,
 * and then laid again only past `recenter` of it. What moves is drawn into the far one every `every` updates more.
 */
Reactor3D.SUN_SHADOW_WIDE = { from: 30, to: 14, near: 2, high: 5, recenter: 0.25, every: 3 };
/** How far ahead of the eye each cascade is laid, as a share of its span (turns of up to about 35 degrees lay none again). */
Reactor3D.SUN_SHADOW_AHEAD = 0.2;
/**
 * The compare offset toward the sun: this many texels of the cascade, and
 * never less than `SUN_SHADOW_BIAS_MIN` tiles. The receiver also steps off
 * its surface along its facing by SUN_SHADOW_NORMAL_OFFSET texels, and the
 * casters are drawn back faces first with a slope-scaled offset
 * (SHADOW_SLOPE_BIAS), so the depth offset itself stays small and shadows
 * stay under what casts them.
 */
/**
 * How far a face must turn toward a casting sun, as the cosine of its angle to
 * it, before the sun reaches it in full; turned away, it takes none. Without
 * this the side of a building away from the sun was lit except where the
 * shadow map happened to cover it: a band under a gable's roof edge, lit
 * plaster above it (2026-11-07).
 */
Reactor3D.SUN_FACING = 0.1; // building pieces only (RR_SUN_FACING); 0 turns it off
/**
 * The side the sun draws building pieces from, for its cascades only: both, so
 * what is stored is the face nearest the sun and an overhang's shade starts at
 * the wall it overhangs. Faces turned away from the sun take none of it
 * (SUN_FACING), so they need no back-face trick against shading themselves.
 * null keeps the lamps' rule (back faces).
 */
Reactor3D.SUN_CASTER_SIDE = 2; // THREE.DoubleSide
Reactor3D.SUN_SHADOW_BIAS_TEXELS = 0.75;
Reactor3D.SUN_SHADOW_BIAS_MIN = 0.02;
Reactor3D.SUN_SHADOW_NORMAL_OFFSET = 1.5;
/** Smooth self-shadow terminator + outward smooth normal offset on facesLight models to prevent back-of-character shadow flicker. */
Reactor3D.SUN_SHADOW_SMOOTH_BACK = true;
/** The share of the near cascade, at its edge, over which it hands over to the far one. */
Reactor3D.SUN_SHADOW_BLEND = 0.12;
/** The filter's spread, in texels of a cascade. */
Reactor3D.SUN_SHADOW_SOFTNESS = 1.25;
/**
 * How much of the ambient the sun's shadow also takes away, at a sun two
 * thirds as bright as the ambient or brighter (a dimmer sun takes its share). The
 * ambient is the sky's light, and what blocks the sun blocks part of the
 * sky: without it a day map's shade, lit by an ambient of one under a sun of
 * a fraction of that, was nearly as bright as the sunlit ground. Lit ground
 * is unchanged; shade never falls below the rest of the ambient.
 */
Reactor3D.SUN_SHADE = 0.6;
/**
 * The six faces of a row, in atlas order: the direction each camera looks
 * and its up. `shadowGlsl` picks the face from the major axis of the
 * light-to-fragment vector and projects with the matching right and up, so
 * the two tables must agree (right = cross(dir, up), as three's lookAt has it).
 */
Reactor3D.SHADOW_FACES = [
    { dir: [1, 0, 0], up: [0, 1, 0] }, { dir: [-1, 0, 0], up: [0, 1, 0] },
    { dir: [0, 1, 0], up: [0, 0, 1] }, { dir: [0, -1, 0], up: [0, 0, -1] },
    { dir: [0, 0, 1], up: [0, 1, 0] }, { dir: [0, 0, -1], up: [0, 1, 0] }
];
/** The cube camera's near plane, in tiles; far is the light's reach. */
Reactor3D.SHADOW_NEAR = 0.1;
/**
 * How far a casting light may drift before its maps are rendered again
 * from the new place, in tiles. A light riding an animated part (a screen
 * glow on a monitor arm that keeps extending) moves a hair every frame,
 * and a map keyed on the exact position redrew the reactor and three
 * consoles six faces each, every frame, for a shadow nobody could tell
 * from the last one. The maps hold, and are read from where they were
 * rendered, until the light has moved this far.
 */
Reactor3D.SHADOW_STATIC_MOVE = 0.25;
/**
 * The fewest frames between two renderings of the same row while it still
 * shows something. Bounds what a drifting light costs: a torch in the
 * player's hand, or a screen glow on an arm that keeps extending, redraws
 * the props around it at most this often, and is read from its last
 * rendering meanwhile.
 */
Reactor3D.SHADOW_STATIC_INTERVAL = 10;
/** A challenger must beat a held row's priority by this fraction to replace it. */
Reactor3D.SHADOW_PRIORITY_HYSTERESIS = 0.25;
/**
 * And must keep beating it for this many frames. A screen swinging on an
 * arm sweeps its cone over the focus and back in under a second; rows
 * that chased every sweep traded shadows constantly between lights of
 * near-equal claim, and every model under them blinked. A light that has
 * left reach altogether still loses its row at once.
 */
Reactor3D.SHADOW_ROW_DWELL = 90;
/**
 * How much of each frame's incident light moves a candidate's ranked
 * value: an exponential average about two seconds long. The cone of a
 * screen on a swinging arm lands on the focus tenfold brighter for a
 * moment and then not at all; ranked on the moment, rows chased it.
 */
Reactor3D.SHADOW_RANK_SMOOTHING = 0.01;
/** A challenger this many times stronger than a held row takes it without waiting out the dwell. */
Reactor3D.SHADOW_ROW_TAKEOVER = 2;
/**
 * A spot aimed away from the focus keeps this much of its claim on a row,
 * so where a light stands decides the row and where it points only tips
 * the balance. At 0.8 the aim is worth a quarter at most — exactly the
 * hysteresis a held row enjoys — so a sweep alone can never trade a row
 * between two lights of equal standing.
 */
Reactor3D.SHADOW_AIM_FLOOR = 0.8;
/**
 * How far a casting character, or one of its bones, must move before the
 * rows it stands in are drawn again, in tiles. An idle animation breathes
 * a hand's width and back; redrawing every frame for that was the whole
 * per-frame cost of shadows on a still map.
 */
Reactor3D.SHADOW_DYNAMIC_MOVE = 0.03;
/** Added to the compare depth, over and above the slope offset below. */
Reactor3D.SHADOW_BIAS = 0.0004;
/**
 * Casters are drawn into the maps with a slope-scaled depth offset (factor,
 * units), so a surface at a grazing angle to its light does not shade
 * itself into acne, and a light a hand's width from a console still lights
 * the face it looks at.
 */
Reactor3D.SHADOW_SLOPE_BIAS = [2, 4];
/** The filter's spread, in texels of the map. */
Reactor3D.SHADOW_SOFTNESS = 1.5;
/**
 * The lowest a shadow source hangs above where its light stands, in tiles.
 * A light in the floor plane puts the foot of everything on the cube map's
 * equator, where the floor's own compare comes out half lit; lifted a
 * little, a lamp on the ground throws whoever walks past it in a long
 * streak across the floor, which is what a lamp on the ground does. The
 * light itself stays where it was authored.
 */
Reactor3D.SHADOW_LIFT = 0.25;

/**
 * Where a light that stands still shines from: its own place (null), or, for one set just inside something solid (a fire
 * in a hearth built as one block, a lamp in its housing), outside the nearest side of it that opens on air. From inside,
 * the block shut its light in where lights cast shadows (WebGL2), and where they do not (WebGPU) its own face stayed
 * dark. Kept per light until it, or what is built, changes.
 */
Reactor3D.LIGHT_WAY_OUT = 1.5;
Reactor3D.lightWayOut = function(mapData, light, x, y, z) {
    const index = mapData && !light.attached && !light.carrier && light.type !== this.LIGHT_SUN && light.id != null ? this.pieceIndex(mapData) : null;
    if (!index) return null;
    const all = index.lightWays || (index.lightWays = new Map());
    let way = all.get(light.id);
    if (way && way.x === x && way.y === y && way.z === z) return way.out;
    way = { x, y, z, out: null };
    all.set(light.id, way);
    const solid = (px, pz) => this.pieceSolidAt(mapData, px, y, pz, null, 0, this.DOORS_OPEN);
    if (!solid(x, z)) return null;
    const step = 0.05, margin = 0.15;
    for (let d = step; d <= this.LIGHT_WAY_OUT; d += step) {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (solid(x + dx * d, z + dz * d) || solid(x + dx * (d + margin), z + dz * (d + margin))) continue;
            way.out = { x: x + dx * (d + margin), z: z + dz * (d + margin) };
            return way.out;
        }
    }
    return null;
};
/**
 * How far past `dynamicTriangles` the single nearest caster may go before it
 * is refused outright. Multiplied by the tier's budget, so it scales with
 * the machine rather than naming a number twice.
 */
Reactor3D.SHADOW_DYNAMIC_CEILING = 4;
/** How far off a light is taken to be when a caster's cost is counted with no light known, in tiles. */
Reactor3D.SHADOW_BUDGET_DISTANCE = 3;
Reactor3D.SHADOW_LAYER_STATIC = 1;
Reactor3D.SHADOW_LAYER_DYNAMIC = 2;
/** Bumped by every distance-level swap, so a cached map follows the geometry. */
Reactor3D._lodSwaps = 0;

/** Whether this map wants shadows at all: the engine switch, the mode, the sidecar. */
Reactor3D.shadowsWanted = function(mapData) {
    if (this.SHADOWS === "off" || (this.Quality && !this.Quality.shadows())) return false;
    return this.shadowsBuilt(mapData);
};

/**
 * Whether this map's lit programs carry the shadow lookup: the engine switch, the mode and the sidecar, but not the
 * Quality levels. Auto's levels turn shadows off and on as a machine falls short or recovers; when that changed the
 * programs, every lit one was built again at the step, on the machine least able to afford it: on the Iris Xe laptop
 * (OpenGL, programs kept from the run before) 32 programs and 12 s of frames of 0.7 to 2.4 s as the first room
 * stepped from GPU 4 to GPU 5 (2026-11-18). A level without shadows now keeps the programs and only stops drawing
 * and reading the rows (`Shadows.render`, `held`): no light reads a row, which the shader skips before any lookup.
 */
Reactor3D.shadowsBuilt = function(mapData) {
    if (this.SHADOWS === "off") return false;
    if (this.lightModeFor(mapData) !== "volume") return false;
    const map = mapData || (typeof $dataMap !== "undefined" ? $dataMap : null);
    const lighting = map && map.reactor3d && map.reactor3d.lighting;
    if (lighting && lighting.shadows === false) return false;
    return true;
};

/**
 * Whether `renderer` may draw the shared shadow rows this frame: they hold
 * one renderer's depth at a time. The map takes them whenever it draws; a
 * second owner (a battle room, or its preview in the editor) only once no
 * other renderer has drawn them for a moment.
 */
Reactor3D.SHADOW_CLAIM_IDLE_MS = 400;
Reactor3D.claimShadows = function(renderer) {
    const shadows = this.Shadows;
    if (!shadows || !renderer) return false;
    if (!shadows._renderer || shadows._renderer === renderer) return true;
    // The map draws them only while its scene runs: once a battle or any other
    // scene has the stage they are free at once, so a room compiles its lit
    // programs once, shadowed, instead of again when the idle time runs out.
    if (this.mapRowsIdle(shadows._renderer)) return true;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    return now - (shadows.lastRenderAt || 0) > this.SHADOW_CLAIM_IDLE_MS;
};

/** Whether `owner` is the game map's renderer while a scene other than the map runs (it draws nothing then). */
Reactor3D.mapRowsIdle = function(owner) {
    if (typeof SceneManager === "undefined" || typeof Scene_Map === "undefined") return false;
    const scene = SceneManager._scene;
    if (!scene || scene instanceof Scene_Map) return false;
    const viewport = this._viewport;
    const mapRenderer = viewport && (typeof viewport.renderer === "function" ? viewport.renderer() : viewport._renderer);
    return !!mapRenderer && mapRenderer === owner;
};

Reactor3D.Shadows = {
    _active: false,
    _renderer: null,
    _atlas: null,
    _dynAtlas: null,
    _tiles: null,
    _dynTiles: null,
    _sentinel: null,
    _pending: null,
    _quality: null,
    _camera: null,
    _static: new Set(),
    _dynamic: new Set(),
    /** Optional: where the eye rests, for an owner whose camera is not the point of interest. */
    focus: null,
    _candidates: [],
    _generation: 0,
    _seenGeneration: NaN,
    _seenLodSwaps: NaN,
    _casting: null,
    _castChanges: [],
    _frame: 0,
    /** The light set an owner with its own lights passed to `render`, else null (the shared one). */
    _lightSet: null,
    /** When `render` last ran, for owners taking turns (`Reactor3D.claimShadows`). */
    lastRenderAt: 0,
    backlog: 0,
    /** Whether a Quality level without shadows holds them (`render`): the programs kept, no row drawn or read. */
    held: false,
    /** On Low quality (`Quality.shadows() === false`), keep cached static shadows (buildings/trees/sun) and skip dynamic caster rows (paired with BlobShadows). */
    STATIC_ONLY_ON_LOW: true,
    /** Wider static sun-cascade recenter margin in static-only Low mode so walking rarely re-bakes static sun cascades. */
    STATIC_LOW_RECENTER: 0.35,
    /** Single wide cached sun cascade span (tiles) in static-only Low mode so walking town never re-bakes a tight 16-tile cascade; 0 uses quality.sunSpans. */
    STATIC_LOW_SUN_SPAN: 48,
    /** True while running in static-only Low mode (dynamic character shadow maps off, static baked shadows on). */
    staticOnly: false,
    /** The kill switch: false builds every lit program again without shadows when a Quality level turns them off, as before. */
    keepPrograms: true,

    quality() {
        if (this._quality) return this._quality;
        const Q = Reactor3D.Quality, lite = !!(Q && Q.shadowMode && Q.shadowMode() === "lite");
        if (Reactor3D.isWeakGpu()) return Reactor3D.SHADOW_QUALITY[lite ? "weakLite" : "weak"];
        return Reactor3D.SHADOW_QUALITY[lite ? "fullCpu" : "full"];
    },

    active() {
        return this._active;
    },

    /**
     * Whether a program compiled for `renderer` should carry the shadow
     * samplers: only while shadows are on, and only in the renderer whose
     * context the atlas was rendered in. Programs are cached per renderer,
     * so the same material compiles plain elsewhere under the same key.
     */
    appliesTo(renderer) {
        return this._active && (renderer == null || renderer === this._renderer);
    },

    /**
     * Something static changed and its shadow must be drawn again. Named (an object, a point `{ x, y, z, r }`, or a
     * list of them), only the rows and the sun's cascades that reach it are; unnamed, every one. While the party
     * rode, the plants and batches laid as it went asked for every one, every frame: the near cascade was drawn
     * again each time and the far one waited, so trees ahead had no shadow until they were near (2026-11-07).
     */
    invalidate(what) {
        if (!what) { this._generation++; return; }
        const list = this._invalidPoints || (this._invalidPoints = []);
        const add = item => { const point = this.pointOf(item); if (point) list.push(point); else this._generation++; };
        if (Array.isArray(what)) for (const item of what) add(item); else add(what);
    },

    /** Where an object or a point stands, as the change lists keep places: `{ x, y, z, r }`; null when it cannot be told. */
    pointOf(item) {
        if (!item) return null;
        if (item.isObject3D) {
            if (item.updateMatrixWorld) item.updateMatrixWorld(false);
            const geometry = item.geometry, e = item.matrixWorld.elements;
            // The whole of it: an instanced chunk's own box (set to its plants' reach) or an instanced mesh's
            // sphere, never the one template plant's.
            let sphere = null;
            if (item.isInstancedMesh) { if (!item.boundingSphere && item.computeBoundingSphere) item.computeBoundingSphere(); sphere = item.boundingSphere || null; }
            else if (geometry && geometry.boundingBox && !geometry.boundingBox.isEmpty()) sphere = geometry.boundingBox.getBoundingSphere(this._pointSphere || (this._pointSphere = new THREE.Sphere()));
            else if (geometry && !geometry.isInstancedBufferGeometry) {
                if (!geometry.boundingSphere && geometry.computeBoundingSphere) geometry.computeBoundingSphere();
                sphere = geometry.boundingSphere;
            }
            if (sphere && Number.isFinite(sphere.radius)) {
                const c = sphere.center, x = c.x, y = c.y, z = c.z;
                const scale = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
                return { x: e[0] * x + e[4] * y + e[8] * z + e[12], y: e[1] * x + e[5] * y + e[9] * z + e[13], z: e[2] * x + e[6] * y + e[10] * z + e[14], r: sphere.radius * scale };
            }
            return null;
        }
        if (Number.isFinite(item.x) && Number.isFinite(item.z)) return { x: item.x, y: Number(item.y) || 0, z: item.z, r: Number(item.r) || 0 };
        return null;
    },

    /**
     * The storey cut changed (a roof taken away over the player, or put back; a storey picked in the
     * editor): every static row and the sun's cascades are drawn again on the next frame, all of
     * them, so a roof cut away casts no shadow for even a frame and one put back casts at once. A
     * frame with the cut unchanged draws nothing more.
     */
    cutChanged(region) {
        // A change with a region is drawn at the rows' own pace when `CUT_RUSH` is false (a roof's shadow may outlast it a few
        // frames: walking about North Haven's square passed under cover about once a second, each a frame of up to 48 faces).
        if (!region || !this.localCut || this.CUT_RUSH) this._rush = true;
        // Where the cut changed (the boxes it left and entered, from its plane up): only the rows and cascades that reach
        // it are drawn again, at once, and only the lights that reach it change what they hold. Walking about North
        // Haven's square the player passed under cover about once a second, and every static row (up to 48 faces) was
        // drawn again in one frame and the baked light volume thrown away (2026-11-05). Without one, all of them, as before.
        if (region && this.localCut) {
            (this._cutPoints || (this._cutPoints = [])).push(region);
            const cut = this._cutSerials || (this._cutSerials = new Map());
            const touched = new Set();
            const touch = (id, x, y, z, radius) => {
                const reach = (radius || 0) + region.r, dx = x - region.x, dy = y - region.y, dz = z - region.z;
                if (!touched.has(id) && dx * dx + dy * dy + dz * dz <= reach * reach) { touched.add(id); cut.set(id, (cut.get(id) || 0) + 1); }
            };
            for (const c of this._candidates || []) touch(c.id, c.x, c.y, c.z, c.radius);
            // And every light the volume caches, packed this frame or not.
            const records = Reactor3D.LightVolume && Reactor3D.LightVolume._records;
            if (records) for (const [id, r] of records) if (r.packed) touch(id, r.packed.pos[0], r.packed.pos[1], r.packed.pos[2], r.packed.pos[3]);
            return;
        }
        this._generation++;
        this._cutEpoch = (this._cutEpoch || 0) + 1;
    },
    // The kill switch: false draws every static row again on any change of the cut, as before.
    localCut: true,
    // True draws the rows a local cut reaches in the frame it changes (no shadow of a cut roof for even a frame).
    CUT_RUSH: false,
    /** How often the cut changed within a light's reach (and anywhere, for a change with no region). */
    cutSerial(id) {
        return (this._cutEpoch || 0) + "." + ((this._cutSerials && this._cutSerials.get(id)) || 0);
    },

    /**
     * What a light's static shadow holds, for whatever caches its light (LightVolume): its origin and reach (the
     * row's key), how often it was drawn again there, and the storey cut. Not which row holds it nor when that
     * row was drawn: in North Haven's square 21 lamps share 8 rows, a lamp moves between rows as the player walks
     * (33 times in 6 s, 2026-11-05), and each move threw the baked light volume away.
     */
    noteStaticDrawn(id, key, redrawn) {
        const drawn = this._staticDrawn || (this._staticDrawn = new Map());
        const last = drawn.get(id);
        const serial = last ? (last.key === key ? last.serial + (redrawn ? 1 : 0) : last.serial + 1) : 0;
        drawn.set(id, { key, serial });
    },
    staticContentKey(id, tile) {
        const d = this._staticDrawn && this._staticDrawn.get(id);
        const serial = d && d.key === tile.key ? d.serial : 0, epoch = this._cutEpoch || 0, cut = (this._cutSerials && this._cutSerials.get(id)) || 0;
        // The text is kept on the row while what it is made of stands (asked for every held light every frame).
        const kept = tile.contentKey;
        if (kept && kept.id === id && kept.key === tile.key && kept.serial === serial && kept.epoch === epoch && kept.cut === cut) return kept.text;
        const text = "lit:" + tile.key + ":" + serial + ":" + this.cutSerial(id);
        tile.contentKey = { id, key: tile.key, serial, epoch, cut, text };
        return text;
    },

    /**
     * The casters under `scene` leave the lists: a map scene going away keeps its
     * groups' children attached, so no later draw finds them parentless and drops
     * them, and each list would hold that map's models (their geometry and pictures).
     */
    forgetScene(scene) {
        if (!scene) return 0;
        const under = root => { for (let node = root; node; node = node.parent) if (node === scene) return true; return false; };
        let dropped = 0;
        for (const list of [this._static, this._dynamic, this._casting]) {
            if (!list) continue;
            for (const root of list) if (under(root)) { list.delete(root); dropped++; }
        }
        if (dropped) this._generation++;
        if (this._sun && this._sun.scene === scene) this._sun = null;
        return dropped;
    },

    /**
     * Make an object cast. Dynamic casters are the characters — anything
     * that moves by itself each frame; everything else is static and cached.
     */
    /** Skip duplicate soft-hair fringe overlays and sub-pixel mouth/stitching micro-trims in shadow depth maps. */
    TRIM_SHADOW_SUBPARTS: true,

    markCaster(root, dynamic, deferInvalidate) {
        if (!root || typeof THREE === "undefined") return root;
        const layer = dynamic ? Reactor3D.SHADOW_LAYER_DYNAMIC : Reactor3D.SHADOW_LAYER_STATIC;
        const other = dynamic ? Reactor3D.SHADOW_LAYER_STATIC : Reactor3D.SHADOW_LAYER_DYNAMIC;
        const fp = this.TRIM_SHADOW_SUBPARTS && Reactor3D.FarParts && Reactor3D.FarParts.enabled ? Reactor3D.FarParts : null;
        let meshCount = 0;
        if (fp && root.children && root.children.length > 1) {
            root.traverse(child => { if (child.isMesh) meshCount++; });
        }
        const canTrim = fp && meshCount > 1;
        let castCount = 0;
        root.traverse(child => {
            if (!child.isMesh) return;
            if (canTrim && child !== root) {
                const mat = Array.isArray(child.material) ? child.material[0] : child.material;
                const names = (child.name || "") + " " + (mat && mat.name ? mat.name : "");
                const softOrMicro = fp.namedSoft(child, root) || fp.PATTERN.test(names)
                    || !!(mat && mat.transparent && mat.depthWrite === false && !(mat.alphaTest > 0));
                if (softOrMicro) {
                    child.castShadow = false;
                    child.layers.disable(layer);
                    child.layers.disable(other);
                    return;
                }
            }
            castCount++;
            child.castShadow = true;
            child.layers.enable(layer);
            child.layers.disable(other);
            child.customDepthMaterial = this.casterMaterialFor(child.material, !!child.isSkinnedMesh, child.geometry);
        });
        if (canTrim && castCount === 0) {
            root.traverse(child => {
                if (!child.isMesh) return;
                child.castShadow = true;
                child.layers.enable(layer);
                child.layers.disable(other);
                child.customDepthMaterial = this.casterMaterialFor(child.material, !!child.isSkinnedMesh, child.geometry);
            });
        }
        // Its layers are on now, whatever the budget last asked of it: `_setCasts` must set them again. Without a new
        // `_generation` (a "local" mark) a parked prop starting to move stayed on the layer refused, its lit material
        // drawn into the atlas that material reads: a feedback loop, every draw of it an error.
        root.userData.rrShadowCastsAt = undefined;
        const wasStatic = root.userData.reactorShadowCaster === "static";
        root.userData.reactorShadowCaster = dynamic ? "dynamic" : "static";
        (dynamic ? this._dynamic : this._static).add(root);
        (dynamic ? this._static : this._dynamic).delete(root);
        if (deferInvalidate === "local") {
            // Localized invalidation on resting-event demotion/promotion: redraw only cascades/rows covering this root
            // instead of bumping _generation (which wiped all static rows & whole-map cascades across 512x512 maps).
            if (wasStatic !== !dynamic) {
                const e = root.matrixWorld && root.matrixWorld.elements;
                if (e) this.invalidate({ x: e[12], y: e[13], z: e[14], r: Reactor3D.instanceSpan ? Reactor3D.instanceSpan(root) : 2 });
                this._staticWithinCache = null;
            }
        } else if (!deferInvalidate && !this._deferStaticGen) {
            this._generation++;
        }
        return root;
    },

    /**
     * What a caster is drawn with into a row: a depth material with the
     * slope offset and no colour write. Plain surfaces share one per side
     * (and skinned meshes their own, so a program is never re-fetched as a
     * shared material alternates between skinned and rigid draws); a
     * cut-out gets its own, because the map is part of its program, and
     * follows the source's map as it animates. Front faces are drawn from
     * the back, as three's shadow pass draws them, so a surface does not
     * shade itself into acne.
     */
    casterMaterialFor(material, skinned, geometry) {
        const first = Array.isArray(material) ? material[0] : material;
        const side = first && first.side !== undefined ? first.side : THREE.FrontSide;
        const flipped = side === THREE.FrontSide ? THREE.BackSide : side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide;
        const make = () => {
            const depth = new THREE.MeshDepthMaterial();
            depth.polygonOffset = true;
            depth.polygonOffsetFactor = Reactor3D.SHADOW_SLOPE_BIAS[0];
            depth.polygonOffsetUnits = Reactor3D.SHADOW_SLOPE_BIAS[1];
            depth.colorWrite = false;
            depth.side = flipped;
            depth.__rrCaster = true;
            return depth;
        };
        if (first && first.__reactorPieces) {
            // Pieces: the storey cut applies in the shadow pass too, else a roof the
            // player stands under, gone from the picture, still darkens the room.
            const pool = this._casterMaterials || (this._casterMaterials = {});
            const key = "pieces" + flipped;
            if (!pool[key]) {
                const depth = make();
                const shared = Reactor3D.cutawayUniforms();
                depth.onBeforeCompile = function(shader) {
                    for (const name of ["rrCutTop", "rrCutBox"]) shader.uniforms[name] = shared[name];
                    shader.vertexShader = "varying vec3 vRRCutPos;\n" + shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n\tvRRCutPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
                    shader.fragmentShader = "uniform float rrCutTop;\nuniform vec4 rrCutBox;\nvarying vec3 vRRCutPos;\n" + shader.fragmentShader.replace("#include <alphatest_fragment>",
                        "if (vRRCutPos.y > rrCutTop && vRRCutPos.x >= rrCutBox.x && vRRCutPos.z >= rrCutBox.y && vRRCutPos.x <= rrCutBox.z && vRRCutPos.z <= rrCutBox.w) discard;\n\t#include <alphatest_fragment>");
                };
                depth.customProgramCacheKey = function() { return "reactor3d-caster-pieces"; };
                pool[key] = depth;
            }
            return pool[key];
        }
        // A merged character's cut-out parts (Reactor3D.LayeredParts) cast whole: their pictures are layers the depth
        // material cannot read, and they are seams, stitching and frayed edges lying on the garment they cast onto.
        if (first && first.alphaTest > 0 && !(first.userData && first.userData.rrLayers)) {
            if (!first.__reactorCasterMaterial) {
                const cutout = make();
                cutout.__rrCutout = true;
                cutout.map = first.map || null;
                cutout.alphaTest = first.alphaTest;
                first.__reactorCasterMaterial = cutout;
            }
            return first.__reactorCasterMaterial;
        }
        // Keyed by the geometry's morph layout too: three works a material's program out again whenever the draw before
        // it had another morph count (a face with expression shapes, then a part without), and a shared depth material
        // alternated that way on most draws of a row. A merged stand-in (no shapes) takes the plain one.
        const morph = geometry && geometry.morphAttributes, shapes = morph && (morph.position || morph.normal || morph.color);
        const layout = shapes && shapes.length ? "|m" + shapes.length + (morph.position ? "p" : "") + (morph.normal ? "n" : "") + (morph.color ? "c" : "") : "";
        const pool = this._casterMaterials || (this._casterMaterials = {});
        const key = (skinned ? "skinned" : "rigid") + flipped + layout;
        if (!pool[key]) { pool[key] = make(); pool[key].__rrPooled = true; }
        return pool[key];
    },

    /** This frame's lights that may cast, from `syncVolumeLights`. */
    setCandidates(list) {
        this._candidates = Array.isArray(list) ? list : [];
    },

    /**
     * Which candidate takes which row: the best-ranked `count` (nearest to
     * the focus, by `gap` when nothing ranked them), each kept in the row
     * it already had so its rendering survives. An incumbent gets a small
     * priority margin: flicker and near ties must not trade shadows each frame.
     */
    assign(candidates, count, previous, scope) {
        const held = new Set((previous || []).slice(0, count).filter(Boolean).map(p => p.id));
        const rankOf = c => {
            const rank = c.rank !== undefined ? c.rank : c.gap;
            return held.has(c.id) ? rank - Math.max(Math.abs(rank), 0.001) * Reactor3D.SHADOW_PRIORITY_HYSTERESIS : rank;
        };
        const chosen = (candidates || []).slice().sort((a, b) => rankOf(a) - rankOf(b)
            || String(a.id).localeCompare(String(b.id))).slice(0, count);
        // Dwell: an incumbent outranked but still wanting a row keeps it
        // until the challenge has lasted SHADOW_ROW_DWELL frames, taking
        // back the seat of the newest arrival. One that no longer wants a
        // row (nothing in reach) goes at once.
        const dwell = Reactor3D.SHADOW_ROW_DWELL;
        if (held.size && dwell > 0) {
            const losing = (this._losing || (this._losing = {}))[scope || "rows"] || (this._losing[scope || "rows"] = {});
            const wants = new Map((candidates || []).map(c => [c.id, c]));
            const seated = new Set(chosen.map(c => c.id));
            const plain = c => (c.rank !== undefined ? c.rank : c.gap);
            const takeover = Reactor3D.SHADOW_ROW_TAKEOVER;
            // A challenger materially stronger than the incumbent — landing
            // that many times more light on the focus — is not a sweep.
            const outclasses = (challenger, incumbent) => {
                const a = plain(challenger), b = plain(incumbent);
                if (a >= 0) return false;
                return b >= 0 || a <= b * takeover;
            };
            for (const id of held) {
                if (seated.has(id) || !wants.has(id)) { delete losing[id]; continue; }
                if (losing[id] === undefined) losing[id] = this._frame;
                if (this._frame - losing[id] >= dwell) { delete losing[id]; continue; }
                for (let k = chosen.length - 1; k >= 0; k--) {
                    if (held.has(chosen[k].id) || outclasses(chosen[k], wants.get(id))) continue;
                    seated.delete(chosen[k].id);
                    chosen[k] = wants.get(id);
                    seated.add(id);
                    break;
                }
                if (!seated.has(id)) delete losing[id];
            }
            for (const id of Object.keys(losing)) if (!held.has(id)) delete losing[id];
        }
        const result = [];
        for (let k = 0; k < count; k++) result.push(null);
        const pending = [];
        for (const candidate of chosen) {
            const at = previous ? previous.findIndex(p => p && p.id === candidate.id) : -1;
            if (at >= 0 && at < count && !result[at]) result[at] = candidate;
            else pending.push(candidate);
        }
        for (const candidate of pending) {
            const free = result.indexOf(null);
            if (free >= 0) result[free] = candidate;
        }
        return result;
    },

    /**
     * The far plane a row is rendered to. A light's reach breathes with
     * flicker and pulse, and a row rendered to one far plane is read
     * against that same plane, so the row keeps a plane a little past the
     * reach and moves it only when the reach leaves the band — otherwise a
     * candle would re-render every prop in the room sixty times a second.
     */
    farFor(radius, previous) {
        if (previous > 0 && radius <= previous && radius >= previous * 0.6) return previous;
        return Math.ceil((radius * 1.15) / 0.5) * 0.5;
    },

    /**
     * An atlas: `rows` strips of six `size`-pixel faces, a depth texture in
     * compare mode (what a `sampler2DShadow` must be bound to) behind a
     * one-byte colour attachment nothing writes to. Cleared once here, so
     * every row reads as fully lit until it is rendered, and so the depth
     * texture exists before any program names it — a shadow sampler bound
     * to three's empty fallback texture fails the draw outright. `band` is
     * the height of the strip under the rows that holds the sun's cascades.
     */
    _makeAtlas(renderer, size, rows, band = 0) {
        const width = size * 6;
        const height = size * rows + band;
        const target = new THREE.WebGLRenderTarget(width, height, {
            format: THREE.RedFormat,
            type: THREE.UnsignedByteType,
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter,
            generateMipmaps: false,
            depthBuffer: true,
            stencilBuffer: false
        });
        target.texture.name = "shadow-atlas";
        const depth = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
        depth.format = THREE.DepthFormat;
        depth.compareFunction = THREE.LessEqualCompare;
        depth.minFilter = THREE.LinearFilter;
        depth.magFilter = THREE.LinearFilter;
        depth.generateMipmaps = false;
        depth.name = "shadow-atlas-depth";
        target.depthTexture = depth;
        const was = renderer.getRenderTarget();
        target.scissorTest = false;
        target.viewport.set(0, 0, width, height);
        renderer.setRenderTarget(target);
        renderer.clear(true, true, false);
        renderer.setRenderTarget(was);
        return { target, size, rows, band, width, height };
    },

    /**
     * The sentinel is drawn first in every pass and draws nothing: its
     * `onBeforeRender` is the one hook three fires with a render in
     * progress, which is when the rows are rendered — after every group's
     * visibility for the frame is settled, before the first lit draw reads
     * the atlas.
     */
    _makeSentinel() {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(0), 3));
        const material = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });
        // Every shadow waits on this one draw: its program is not queued behind the map's (ShaderWarmup.readNow).
        material.__rrUrgent = true;
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = "shadow-sentinel";
        mesh.frustumCulled = false;
        mesh.renderOrder = -1e9;
        mesh.matrixAutoUpdate = false;
        mesh.onBeforeRender = () => this._flush();
        return mesh;
    },

    _makeTile() {
        // `origin`, `far` and `key` describe what the row holds (or, before
        // its first render, what was asked for); `want` a newer request the
        // row has not been rendered to yet, while the old rendering is
        // still read from where it was made.
        return { id: null, key: "", far: 0, origin: null, want: null, candidate: null, gap: 0, dirty: false, valid: false, stamp: 0, tile: -1 };
    },

    /**
     * The two atlases, the rows that book them, and the camera that draws
     * them, for this renderer. The row count bends to the context's largest
     * texture; a face never does, so a cramped GPU gets fewer lights, not
     * blurrier shadows.
     */
    _ensureAtlas(renderer) {
        if (this._atlas && this._renderer === renderer) return;
        this.disposeSlots();
        this._renderer = renderer;
        const quality = this.quality();
        const max = (renderer.capabilities && renderer.capabilities.maxTextureSize) || 4096;
        let size = quality.size;
        while (size * 6 > max && size > 64) size >>= 1;
        // Two cascades side by side across the six faces' width.
        const band = Reactor3D.SUN_SHADOW_MAP ? Math.min(quality.sunSize || size * 2, size * 3, max) : 0;
        const rows = Math.max(1, Math.min(quality.slots, Reactor3D.SHADOW_SLOTS, Math.floor((max - band) / size)));
        const dynRows = Math.max(1, Math.min(quality.dynamicSlots, Reactor3D.SHADOW_SLOTS, Math.floor((max - band) / size)));
        this._atlas = this._makeAtlas(renderer, size, rows, band);
        this._dynAtlas = this._makeAtlas(renderer, size, dynRows, band);
        this._sun = null;
        this._tiles = [];
        for (let k = 0; k < rows; k++) this._tiles.push(this._makeTile());
        this._dynTiles = [];
        for (let j = 0; j < dynRows; j++) this._dynTiles.push(this._makeTile());
        this._camera = new THREE.PerspectiveCamera(90, 1, Reactor3D.SHADOW_NEAR, 1);
        this._sentinel = this._makeSentinel();
        this._frame = 0;
        this._seenGeneration = NaN;
        this._seenLodSwaps = NaN;
        this._bindMaps(Reactor3D.lightUniforms());
    },

    disposeSlots() {
        for (const atlas of [this._atlas, this._dynAtlas]) {
            if (!atlas) continue;
            if (atlas.target.depthTexture) atlas.target.depthTexture.dispose();
            atlas.target.dispose();
        }
        if (this._sentinel) {
            if (this._sentinel.parent) this._sentinel.parent.remove(this._sentinel);
            this._sentinel.geometry.dispose();
            this._sentinel.material.dispose();
        }
        this._atlas = null;
        this._dynAtlas = null;
        this._tiles = null;
        this._dynTiles = null;
        this._camera = null;
        this._sun = null;
        this._sunCamera = null;
        this._sentinel = null;
        this._pending = null;
        this._renderer = null;
        // The rows are gone, so nothing may be judged unchanged against them.
        this._seenGeneration = NaN;
        this._seenLodSwaps = NaN;
        for (const root of this._static) delete root.userData.rrShadowHash;
        for (const root of this._dynamic) { delete root.userData.rrShadowHash; delete root.userData.rrShadowPose; }
        const uniforms = Reactor3D.lightUniforms();
        uniforms.rrShadowAtlas.value = null;
        uniforms.rrShadowDynAtlas.value = null;
        uniforms.rrShadowInfo.value.fill(-1);
        uniforms.rrSunShadowInfo.value[2] = uniforms.rrSunShadowInfo.value[3] = 0;
    },

    dispose() {
        this.disposeSlots();
        this._static.clear();
        this._dynamic.clear();
        this._casting = null;
        this._castChanges = [];
        this._candidates = [];
        this._active = false;
        this.backlog = 0;
        Reactor3D.lightUniforms().rrLightShadow.value.fill(-1);
    },

    /**
     * Every lit program recompiles into the other variant. Shadows switch on
     * inside a pass, while HalfLight has its unlit twins in the scene: the
     * original is the one refreshed (its twin follows its version), or the
     * original kept its program without the shadow lookup.
     */
    refreshMaterials(scene) {
        if (!scene) return;
        scene.traverse(object => {
            const mats = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : [];
            for (const mat of mats) if (mat && mat.__reactorLit) (mat.__rrTwinOf || mat).needsUpdate = true;
        });
    },

    /**
     * Whether a casting character has moved or animated since its rows were
     * last told so. Root transforms alone are not enough: a character
     * animating on the spot never moves its root, and freezing its shadow
     * while it moved would be the very artefact the dynamic row exists to
     * avoid — so a skinned caster also watches two of its bones. Each point
     * must travel SHADOW_DYNAMIC_MOVE from where it was last reported: an
     * idle animation sways less than that and back, and never adds up.
     */
    _dynamicMoved(root) {
        const data = root.userData;
        const e = root.matrixWorld.elements;
        const vis = root.visible ? 1 : 0;
        const pose = data.rrShadowPose && data.rrShadowPose.length === 15
            ? data.rrShadowPose : (data.rrShadowPose = new Float32Array(15).fill(NaN));
        if (root.__rrHeld && pose[14] === vis
            && Math.abs(e[12] - pose[0]) < 1e-4 && Math.abs(e[13] - pose[1]) < 1e-4 && Math.abs(e[14] - pose[2]) < 1e-4
            && Math.abs(e[0] - pose[12]) < 1e-4 && Math.abs(e[2] - pose[13]) < 1e-4) {
            return false;
        }
        const points = this._posePoints;
        points[0] = e[12]; points[1] = e[13]; points[2] = e[14];
        const skeleton = data.rrShadowSkeleton !== undefined
            ? data.rrShadowSkeleton
            : (data.rrShadowSkeleton = this._firstSkeleton(root));
        const bones = skeleton && skeleton.bones.length ? skeleton.bones : null;
        const bLen = bones ? bones.length : 0;
        const b0 = bones ? bones[0].matrixWorld.elements : e;
        const b1 = bones ? bones[bLen >> 2].matrixWorld.elements : e;
        const b2 = bones ? bones[bLen >> 1].matrixWorld.elements : e;
        points[3] = b0[12]; points[4] = b0[13]; points[5] = b0[14];
        points[6] = b1[12]; points[7] = b1[13]; points[8] = b1[14];
        points[9] = b2[12]; points[10] = b2[13]; points[11] = b2[14];
        points[12] = e[0]; points[13] = e[2];
        points[14] = root.visible ? 1 : 0;
        const limit = Reactor3D.SHADOW_DYNAMIC_MOVE * Reactor3D.SHADOW_DYNAMIC_MOVE;
        let moved = pose[14] !== points[14]
            || Math.abs(points[12] - pose[12]) > 0.04 || Math.abs(points[13] - pose[13]) > 0.04;
        for (let i = 0; i < 12 && !moved; i += 3) {
            const dx = points[i] - pose[i];
            const dy = points[i + 1] - pose[i + 1];
            const dz = points[i + 2] - pose[i + 2];
            const d = dx * dx + dy * dy + dz * dz;
            if (!(d <= limit)) moved = true;
        }
        if (moved) pose.set(points);
        return moved;
    },
    _posePoints: new Float32Array(15),

    /**
     * Which roots of a set changed since the last look, as the places they
     * were and the places they are, each with the root's span — so a row
     * can tell whether the change was in its reach. A root that left the
     * scene reports where it stood. `all` says every row is stale: a
     * caster was added or re-marked, or a model swapped its distance level.
     */
    _changedRoots(set, dynamic) {
        const points = dynamic ? (this._dynChangePts || (this._dynChangePts = [])) : (this._statChangePts || (this._statChangePts = []));
        points.length = 0;
        for (const root of set) {
            if (!root.parent) {
                set.delete(root);
                if (dynamic && this._casting) this._casting.delete(root);
                if (root.userData.rrShadowAt) points.push(root.userData.rrShadowAt);
                delete root.userData.rrShadowHash;
                delete root.userData.rrShadowPose;
                continue;
            }
            if (dynamic && root.userData.rrShadowCasts === false) continue;
            if (dynamic) {
                if (!this._dynamicMoved(root)) continue;
            } else {
                const vis = root.visible;
                if (root.__rrHeld && vis) {
                    const p = root.parent;
                    const stamp = root.__rrHeldStamp | 0;
                    if (root.userData.rrShadowHeldOk === stamp && p && p === root.__rrHeldParent && p.__rrStill && (p.__rrWorldGen | 0) === root.__rrHeldGen) continue;
                }
                const m = root.matrixWorld.elements;
                const hash = vis ? m[12] * 1.7 + m[13] * 2.3 + m[14] * 3.1 + m[0] * 0.7 + m[5] * 1.1 + m[10] * 1.3 + m[1] * 0.3 + m[8] * 0.5 + 1 : 0.11;
                let box = root.userData.rrShadowHash;
                if (box instanceof Float64Array && box[0] === hash) {
                    if (root.__rrHeld && vis) root.userData.rrShadowHeldOk = root.__rrHeldStamp | 0;
                    continue;
                }
                if (!(box instanceof Float64Array)) box = root.userData.rrShadowHash = new Float64Array(1);
                box[0] = hash;
                if (root.__rrHeld && vis) root.userData.rrShadowHeldOk = root.__rrHeldStamp | 0;
                else root.userData.rrShadowHeldOk = -1;
            }
            const e = root.matrixWorld.elements;
            const prev = root.userData.rrShadowAt;
            if (prev) {
                const prevCopy = root.userData.rrShadowPrev || (root.userData.rrShadowPrev = { x: 0, y: 0, z: 0, r: 0 });
                prevCopy.x = prev.x; prevCopy.y = prev.y; prevCopy.z = prev.z; prevCopy.r = prev.r;
                points.push(prevCopy);
                prev.x = e[12]; prev.y = e[13]; prev.z = e[14]; prev.r = Reactor3D.instanceSpan(root);
                points.push(prev);
            } else {
                const now = { x: e[12], y: e[13], z: e[14], r: Reactor3D.instanceSpan(root) };
                root.userData.rrShadowAt = now;
                points.push(now);
            }
        }
        return points;
    },

    _changedStatics() {
        const points = this._changedRoots(this._static, false);
        if (this._cutPoints && this._cutPoints.length) { for (const p of this._cutPoints) points.push(p); this._cutPoints.length = 0; }
        if (this._invalidPoints && this._invalidPoints.length) { for (const p of this._invalidPoints) points.push(p); this._invalidPoints.length = 0; }
        // A distance-level swap in the view is not a change here: static rows
        // are always drawn at each model's coarsest level (`withOriginal`),
        // whatever level the view shows. Counting swaps re-rendered every
        // static row about once a frame while the party walked past props.
        const all = this._generation !== this._seenGeneration
            || (this.lodSwapsDirtyStatic && Reactor3D._lodSwaps !== this._seenLodSwaps);
        this._seenGeneration = this._generation;
        this._seenLodSwaps = Reactor3D._lodSwaps;
        return { all, points };
    },

    _changedDynamics() {
        const points = this._changedRoots(this._dynamic, true);
        for (const at of this._castChanges) points.push(at);
        this._castChanges.length = 0;
        return { all: false, points };
    },

    /**
     * How much of a light lands on a point: its brightness through its
     * falloff, and for a spot or a beam, whether the point is inside the
     * cone or the beam at all (a little outside still counts for a tenth,
     * so a character on the edge of a screen's glow is not forgotten).
     * Measured a little above the feet, where a character's body is.
     */
    _incident(candidate, focus) {
        if (!focus) return 0;
        const dx = focus.x - candidate.x;
        const dy = focus.y + 0.7 - (candidate.lightY !== undefined ? candidate.lightY : candidate.y);
        const dz = focus.z - candidate.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const radius = Math.max(0, candidate.priorityRadius === undefined ? candidate.radius : candidate.priorityRadius);
        let fall = 1 - dist / Math.max(radius, 0.001);
        if (fall <= 0) return 0;
        fall *= fall;
        if (candidate.spot && dist > 0.001) {
            const along = (dx * candidate.ax + dy * candidate.ay + dz * candidate.az);
            let inside;
            if (candidate.beam) {
                const off = Math.sqrt(Math.max(0, dist * dist - along * along));
                inside = along > 0 && off <= (candidate.width || 0.08) + 0.5;
                if (!inside) fall *= 0.1;
            } else {
                // Match the cone's soft edge in the priority too. The old
                // inside/outside test jumped tenfold at a single angle.
                // The aim counts for less than the distance: a screen on
                // a swinging arm sweeps its cone over the focus and away
                // every few seconds, and rows that followed the aim
                // traded between near-equal screens on every sweep, each
                // trade blinking every shadow under them.
                const edge = candidate.cosHalf === undefined ? -1 : candidate.cosHalf;
                const inner = edge + (1 - edge) * 0.35;
                const t = Math.max(0, Math.min(1, (along / dist - (edge - 0.08)) / (inner - edge + 0.08)));
                fall *= Reactor3D.SHADOW_AIM_FLOOR + (1 - Reactor3D.SHADOW_AIM_FLOOR) * t * t * (3 - 2 * t);
            }
        }
        return fall * (candidate.strength === undefined ? 1 : candidate.strength);
    },

    /**
     * A row's priority, lower first: the lights that land on the player,
     * brightest first — the screen shining on them before the torch in
     * their hand lighting the floor — then the ones that reach the player
     * without landing, nearest first, then the rest by how far they stop
     * short.
     */
    _rankFor(candidate, focus, incident) {
        if (incident === undefined) incident = this._incident(candidate, focus);
        if (incident > 0) return -incident;
        return candidate.gap <= 0 ? 1e4 + candidate.gap + candidate.radius : 2e4 + candidate.gap;
    },

    /**
     * The incident light a candidate is ranked on: this frame's, eased
     * towards over SHADOW_RANK_SMOOTHING, kept per light id and dropped
     * for a light that stops being offered.
     */
    _smoothedIncident(candidate, focus) {
        const now = this._incident(candidate, focus);
        const rate = Reactor3D.SHADOW_RANK_SMOOTHING;
        if (!(rate > 0) || rate >= 1) return now;
        const store = this._smooth || (this._smooth = new Map());
        const entry = store.get(candidate.id);
        const value = entry === undefined ? now : entry.value + (now - entry.value) * rate;
        // (Its record is written in place: one was made for every light on offer every frame.)
        if (entry === undefined) store.set(candidate.id, { value, frame: this._frame });
        else { entry.value = value; entry.frame = this._frame; }
        if (store.size > this._candidates.length * 2 + 8) {
            for (const [id, kept] of store) if (kept.frame !== this._frame) store.delete(id);
        }
        return value;
    },

    /** Whether any of the reported places lies within a row's reach. */
    _touches(points, origin, far) {
        for (const p of points) {
            const reach = far + (p.r || 0);
            const dx = p.x - origin.x;
            const dy = p.y - origin.y;
            const dz = p.z - origin.z;
            if (dx * dx + dy * dy + dz * dz <= reach * reach) return true;
        }
        return false;
    },

    /** Something in the static rows changed since the last look. */
    _staticChanged() {
        const change = this._changedStatics();
        return change.all || change.points.length > 0;
    },

    /**
     * Where the budget measures "near" from: the eye, because the shadow a
     * player notices is the one in front of them. Falls back to the first
     * casting light, and finally to nothing — in which case `_budgetDynamic`
     * lets everything cast, exactly as it did before the budget existed.
     */
    _focusPoint(scene) {
        // The player's own model first: in third person the camera stands
        // behind the party, so a follower is nearer the eye than the player
        // and a budget measured from the eye spends itself on the follower
        // and refuses the one shadow the player is actually looking at.
        for (const root of this._dynamic) {
            if (!root.userData || !root.userData.reactorPlayer || !root.parent) continue;
            const e = root.matrixWorld.elements;
            return { x: e[12], y: e[13], z: e[14] };
        }
        // An owner with a better idea of where the eye rests — the editor's
        // orbit target — says so here; its camera itself hangs well above
        // and behind that point.
        if (typeof this.focus === "function") {
            try {
                const point = this.focus();
                if (point && Number.isFinite(point.x)) return point;
            } catch (e) {
                // The candidates below still stand.
            }
        }
        try {
            // The camera actually drawing this frame: the editor registers
            // its own (`cullCamera`), and the game's viewport answers.
            // Asking the viewport alone found nothing in the editor, so the
            // rows went to the first light in the list, wherever it stood.
            const camera = Reactor3D.activeCamera ? Reactor3D.activeCamera() : null;
            if (camera && camera.position) return camera.position;
        } catch (e) {
            // Fall through to the light below.
        }
        const first = this._candidates && this._candidates[0];
        return first ? { x: first.x, y: first.y, z: first.z } : null;
    },

    /** Whether a caster is a skinned character (whose shadow is its outline). */
    _isCharacter(root) {
        const data = root.userData || (root.userData = {});
        if (data.rrShadowCharacter === undefined) {
            let skinned = false;
            root.traverse(child => { if (child.isSkinnedMesh) skinned = true; });
            data.rrShadowCharacter = skinned;
        }
        return data.rrShadowCharacter;
    },

    /**
     * What a caster costs a row: the triangles it draws into a face. Shadow
     * faces draw each caster at the simplified level their resolution
     * allows (`GeometryDetail.shadowLevel`), so that level is counted, seen
     * from the nearest light that may cast (`distance`, whole tiles), not
     * the full model: counted whole, a 149k-triangle party filled the weak
     * tier's budget with its leader, and the followers cast no shadow. Kept
     * on the root against its own distance level, so a model that swapped
     * its level is counted again.
     */
    _casterTriangles(root, distance = Reactor3D.SHADOW_BUDGET_DISTANCE) {
        const data = root.userData || (root.userData = {});
        // Kept by this root's own level (pickLod's `lodLevel`), not by the count of every model's swaps: with that, one
        // body changing its level anywhere had every caster's tree walked again, in a crowd every frame (120 bodies:
        // 2.3 ms of each frame, 2026-11-10).
        // (Three numbers compared in place; as one text they were a string made for every caster ranked, every frame.)
        const detail = Reactor3D.GeometryDetail, lod = data.lodLevel || 0, ready = detail ? detail.levelsReady : 0;
        const distKey = this.silhouetteShadows && data.rrShadowTrisSkinned ? -1 : distance;
        if (data.rrShadowTris !== undefined && data.rrShadowTrisLod === lod && data.rrShadowTrisReady === ready && data.rrShadowTrisAt === distKey) return data.rrShadowTris;
        let total = 0, anySkinned = false;
        if (detail && detail.shadowTriangles) {
            total = detail.shadowTriangles(root, this.quality().size, distance, Reactor3D.SHADOW_NEAR);
            anySkinned = !!data.rrShadowTrisSkinned;
        }
        else root.traverse(child => {
            if (!child.isMesh || !child.geometry) return;
            if (child.isSkinnedMesh) anySkinned = true;
            const geometry = child.geometry;
            const index = geometry.index;
            const position = geometry.attributes && geometry.attributes.position;
            total += (index ? index.count : (position ? position.count : 0)) / 3;
        });
        data.rrShadowTris = total;
        data.rrShadowTrisSkinned = anySkinned;
        data.rrShadowTrisLod = lod; data.rrShadowTrisReady = ready; data.rrShadowTrisAt = this.silhouetteShadows && anySkinned ? -1 : distance;
        return total;
    },

    /**
     * Which characters may cast this frame: nearest the focus first, until
     * the tier's triangle budget is spent. Returns what it decided, or null
     * when there was nothing to decide.
     */
    _budgetDynamic(focus) {
        const budget = this.quality().dynamicTriangles;
        const casting = this._casting || (this._casting = new Set());
        if (!focus || !(budget > 0)) {
            // No budget: everything casts again. `_casting` must still list
            // them, because it is what the dynamic rows draw.
            const all = new Set();
            for (const root of this._dynamic) {
                if (!root.parent) { this._dynamic.delete(root); continue; }
                if (!casting.has(root)) this._setCasts(root, true);
                all.add(root);
            }
            this._casting = all;
            return null;
        }
        const ranked = this._rankedPool || (this._rankedPool = []);
        const entries = this._rankedEntries || (this._rankedEntries = []);
        let rLen = 0;
        const cands = this._candidates, cLen = cands.length;
        for (const root of this._dynamic) {
            if (!root.parent) { this._dynamic.delete(root); casting.delete(root); continue; }
            if (!root.visible) continue;
            const e = root.matrixWorld.elements;
            const rx = e[12], ry = e[13], rz = e[14];
            const dx = rx - focus.x, dy = ry - focus.y, dz = rz - focus.z;
            const bias = casting.has(root) ? 0.75 : 1;
            let nearSq = Infinity;
            for (let ci = 0; ci < cLen; ci++) {
                const c = cands[ci], r = c.radius;
                const cx = c.x - rx, cy = c.y - ry, cz = c.z - rz;
                const d2 = cx * cx + cy * cy + cz * cz;
                if (d2 < r * r && d2 < nearSq) nearSq = d2;
            }
            let item = entries[rLen];
            if (!item) item = entries[rLen] = { root: null, gap: 0, light: 0, primary: false, character: false };
            item.root = root;
            item.gap = (dx * dx + dy * dy + dz * dz) * bias;
            item.light = nearSq < Infinity ? Math.max(1, Math.floor(Math.sqrt(nearSq))) : Reactor3D.SHADOW_BUDGET_DISTANCE;
            item.primary = !!(root.userData.reactorPlayer || root.userData.reactorRidden);
            item.character = this._isCharacter(root);
            ranked[rLen++] = item;
        }
        ranked.length = rLen;
        // Characters first (their shadows are outlines, and cheap), then props, nearest first.
        ranked.sort((a, b) => (b.primary - a.primary) || (b.character - a.character) || (a.gap - b.gap));

        // The nearest caster is allowed past the budget, because a rule that
        // could refuse the only shadow on screen is worse than one frame of
        // honest cost — but only so far past it. A row is six faces, so a
        // caster costs six times its triangles every time its row is redrawn:
        // an unreduced 595k-triangle character is 3.6M a redraw, and no
        // shadow is worth that on an integrated GPU. Past the ceiling it
        // casts nothing and the model wants reducing instead.
        const ceiling = budget * Reactor3D.SHADOW_DYNAMIC_CEILING;
        let spent = 0;
        const wanted = new Set();
        for (const entry of ranked) {
            const tris = this._casterTriangles(entry.root, entry.light);
            // The rider and ridden vehicle form the controlled subject. Reserve
            // both silhouettes before NPCs, within the existing hard ceiling.
            if (entry.primary && spent + tris <= ceiling) {
                wanted.add(entry.root); spent += tris;
                continue;
            }
            if (!wanted.size) {
                if (tris <= ceiling) { wanted.add(entry.root); spent += tris; }
                continue;
            }
            if (spent + tris > budget) continue;
            wanted.add(entry.root);
            spent += tris;
        }
        // Every considered root, not just the ones casting last frame:
        // `markCaster` enables the layer as it registers a caster, so a
        // model that appears mid-frame would otherwise cast straight past
        // the budget until it happened to be chosen once.
        for (const entry of ranked) if (!wanted.has(entry.root)) this._setCasts(entry.root, false);
        for (const root of wanted) if (!casting.has(root)) this._setCasts(root, true);
        this._casting = wanted;
        return { casters: wanted.size, considered: ranked.length, triangles: Math.round(spent) };
    },

    /**
     * Put a root's meshes on or off the dynamic depth layer. Either way is
     * a change the rows in its reach must see: a character refused by the
     * budget leaves a shadow behind otherwise, and one admitted has none.
     */
    _setCasts(root, on) {
        const layer = Reactor3D.SHADOW_LAYER_DYNAMIC;
        const was = root.userData.rrShadowCasts;
        // Already as asked, and no caster marked since (markCaster turns the layer on as it registers one, and clears
        // `rrShadowCastsAt`): its meshes' layers stand. Every root the budget refused was walked again each frame.
        if (was === on && root.userData.rrShadowCastsAt === this._generation) return;
        root.userData.rrShadowCastsAt = this._generation;
        root.traverse(child => {
            if (!child.isMesh) return;
            if (on) child.layers.enable(layer);
            else child.layers.disable(layer);
        });
        root.userData.rrShadowCasts = on;
        if (on && root.__rrInnerHeld && root.__rrInnerHeld.__rrPoseHeld) {
            const inner = root.__rrInnerHeld;
            inner.__rrPoseHeld = false;
            root.__rrInnerHeld = null;
            inner.updateMatrixWorld(true);
        }
        if (was === on || (was === undefined && on)) return;
        const e = root.matrixWorld ? root.matrixWorld.elements : null;
        if (e) this._castChanges.push({ x: e[12], y: e[13], z: e[14], r: Reactor3D.instanceSpan(root) });
        delete root.userData.rrShadowHash;
        delete root.userData.rrShadowPose;
    },

    _firstSkeleton(root) {
        let found = null;
        root.traverse(child => {
            if (!found && child.isSkinnedMesh && child.skeleton) found = child.skeleton;
        });
        return found;
    },

    /** Whether any casting character stands within a light's reach. */
    _dynamicWithin(candidate, far) {
        const reachBase = far || candidate.radius;
        for (const root of this._dynamic) {
            if (!root.parent) { this._dynamic.delete(root); continue; }
            if (!root.visible || root.userData.rrShadowCasts === false || root === candidate.carrier) continue;
            const e = root.matrixWorld.elements;
            const span = Reactor3D.instanceSpan(root) || 1;
            const reach = reachBase + span;
            const dx = e[12] - candidate.x;
            const dy = e[13] - candidate.y;
            const dz = e[14] - candidate.z;
            if (dx * dx + dy * dy + dz * dz <= reach * reach) return true;
        }
        return false;
    },

    /** Whether any prop stands within a light's reach (cached per static generation). */
    _staticWithin(candidate, far) {
        const reachBase = far || candidate.radius;
        const gen = this._generation;
        let cache = this._staticWithinCache;
        if (!cache || this._staticWithinGen !== gen) {
            cache = this._staticWithinCache = new Map();
            this._staticWithinGen = gen;
        }
        const key = candidate.id + "|" + Math.round(candidate.x * 16) + "," + Math.round(candidate.y * 16) + "," + Math.round(candidate.z * 16) + "|" + Math.round(reachBase * 16);
        const hit = cache.get(key);
        if (hit !== undefined) return hit;
        let found = false;
        for (const root of this._static) {
            if (!root.parent) { this._static.delete(root); continue; }
            if (!root.visible || root === candidate.carrier) continue;
            const e = root.matrixWorld.elements;
            const reach = reachBase + (Reactor3D.instanceSpan(root) || 1);
            const dx = e[12] - candidate.x;
            const dy = e[13] - candidate.y;
            const dz = e[14] - candidate.z;
            if (dx * dx + dy * dy + dz * dz <= reach * reach) { found = true; break; }
        }
        cache.set(key, found);
        return found;
    },

    /**
     * Whether a light has anything to shadow at all. One with nothing in
     * reach takes no row: its falloff already says everything.
     */
    _castersWithin(candidate, far) {
        return this._staticWithin(candidate, far) || this._dynamicWithin(candidate, far);
    },

    /** Static casters at their coarsest level for the duration of `fn`. */
    _atCoarsestLod(fn) {
        return Reactor3D.GeometryDetail.withOriginal(() => this._atAuthoredCoarsestLod(fn));
    },

    _atAuthoredCoarsestLod(fn) {
        const swapped = [];
        const cache = Reactor3D._lodCache;
        if (cache) {
            for (const root of this._static) {
                const key = root.userData && root.userData.lodKey;
                const entry = key && cache[key];
                if (!entry || !entry.levels || entry.levels.length < 2) continue;
                const coarse = entry.levels[entry.levels.length - 1];
                const current = entry.levels[root.userData.lodLevel || 0];
                if (coarse === current) continue;
                root.traverse(child => {
                    if (!child.isMesh || child.userData.lodIndex === undefined) return;
                    const geometry = coarse[child.userData.lodIndex];
                    if (geometry && child.geometry !== geometry) {
                        swapped.push([child, child.geometry]);
                        child.geometry = geometry;
                    }
                });
            }
        }
        try {
            fn();
        } finally {
            for (const [child, geometry] of swapped) child.geometry = geometry;
        }
    },

    /**
     * The frame's shadow work, decided before the first pass: which light
     * takes which row, which rows need rendering, and the uniforms that
     * say so. The rendering itself waits for the sentinel, inside the pass.
     */
    /**
     * `options` is for an owner with its own light set (the battle room):
     * `lights`, the uniforms whose `rrLightShadow` says which light reads
     * which row, and `focus`, the world point the rows go to first.
     */
    render(renderer, scene, mapData, options) {
        if (typeof THREE === "undefined" || !renderer || !scene || typeof renderer.setRenderTarget !== "function") return;
        const uniforms = Reactor3D.lightUniforms();
        this._lightSet = options && options.lights || null;
        this.lastRenderAt = typeof performance !== "undefined" ? performance.now() : Date.now();
        // A Quality level without shadows keeps the shadow programs (`Reactor3D.shadowsBuilt`) and stops here, below.
        const keep = this.keepPrograms !== false;
        const want = keep ? Reactor3D.shadowsBuilt(mapData) : Reactor3D.shadowsWanted(mapData);
        if (!want) {
            this._sun = null;
            if (this._active) {
                this._active = false;
                (this._lightSet || uniforms).rrLightShadow.value.fill(-1);
                this.refreshMaterials(scene);
            }
            if (this._sentinel && this._sentinel.parent) this._sentinel.parent.remove(this._sentinel);
            return;
        }
        const fresh = !this._atlas || this._renderer !== renderer;
        this._ensureAtlas(renderer);
        if (this._sentinel.parent !== scene) scene.add(this._sentinel);
        // Shadows come on here, before the pass, with the atlas made and bound (`_ensureAtlas`), and not at the
        // first rows' draw inside it (`activate`).
        this.activate(scene);
        // Held by the Quality levels: in static-only mode (STATIC_ONLY_ON_LOW) static building/tree/sun shadows stay
        // baked and cached (0 ms/frame steady CPU) while all dynamic character shadow rows are skipped in favor of
        // instanced BlobShadows. With STATIC_ONLY_ON_LOW false, all shadows are held off as before.
        const qualityOff = !!(keep && Reactor3D.Quality && !Reactor3D.Quality.shadows());
        if (qualityOff && !this.STATIC_ONLY_ON_LOW) {
            if (!this.held) { this.held = true; this._sun = null; }
            this.staticOnly = false;
            (this._lightSet || uniforms).rrLightShadow.value.fill(-1);
            if (this._sentinel.parent) this._sentinel.parent.remove(this._sentinel);
            return;
        }
        const staticOnly = qualityOff;
        this.staticOnly = staticOnly;
        if (this.held) { this.held = false; this._generation++; }
        if (scene.matrixWorldAutoUpdate !== false) scene.updateMatrixWorld();
        const quality = this.quality();
        const tiles = this._tiles;
        const dynTiles = this._dynTiles;
        this._frame++;
        const staticChange = this._changedStatics();
        // A cut changed since the last frame (`cutChanged`): what it touches is drawn now, past the pacing.
        const rush = !!this._rush;
        this._rush = false;
        // Which characters can afford to cast, and whether any of them has
        // moved or animated since the rows were drawn. Skipped completely in static-only Low mode.
        const focus = (options && options.focus) || this._focusPoint(scene);
        this.lastBudget = staticOnly ? null : this._budgetDynamic(focus);
        const dynamicChange = staticOnly ? { all: false, points: [] } : this._changedDynamics();

        // Only a light with something in reach wants a row, and the rows go
        // first to the lights that actually land on the player.
        // The brightest sun casts through its own cascades and takes no row.
        const sun = Reactor3D.SUN_SHADOW_MAP && this._atlas.band > 0 ? this._pickSun() : null;
        const sunJobs = this._planSun(sun, focus, scene, staticChange, dynamicChange, quality, rush);
        const sunOnly = !!(sunJobs && Reactor3D.SHADER_SPECIALIZE && Reactor3D.mapShaderFeatures().sunOnlyShadow);
        const maxPointDist = Reactor3D.SHADOW_POINT_MAX_DIST !== undefined ? Reactor3D.SHADOW_POINT_MAX_DIST : 90;
        const wanted = this._wantedScratch || (this._wantedScratch = []);
        wanted.length = 0;
        if (!sunOnly) {
            for (let ci = 0, cn = this._candidates.length; ci < cn; ci++) {
                const candidate = this._candidates[ci];
                if (sunJobs && candidate === sun) continue;
                if (maxPointDist > 0 && focus && !candidate.sun) {
                    const md = maxPointDist + (candidate.radius || 0);
                    const dx = candidate.x - focus.x, dy = candidate.y - focus.y, dz = candidate.z - focus.z;
                    if (dx * dx + dy * dy + dz * dz > md * md) continue;
                }
                let prevFar = 0;
                for (let ti = 0; ti < tiles.length; ti++) if (tiles[ti].id === candidate.id) { prevFar = tiles[ti].far; break; }
                candidate.far = this.farFor(candidate.radius, prevFar);
                candidate.rank = this._rankFor(candidate, focus, this._smoothedIncident(candidate, focus));
                if (this._castersWithin(candidate, candidate.far)) wanted.push(candidate);
            }
        }
        const curSlots = this._curSlotsScratch || (this._curSlotsScratch = []);
        curSlots.length = tiles.length;
        for (let ti = 0; ti < tiles.length; ti++) curSlots[ti] = tiles[ti].id === null ? null : tiles[ti];
        const assigned = this.assign(wanted, tiles.length, curSlots, "static");
        const dynWanted = this._dynWantedScratch || (this._dynWantedScratch = []);
        dynWanted.length = 0;
        for (let k = 0; k < tiles.length; k++) {
            const tile = tiles[k];
            const candidate = assigned[k] || null;
            if (!candidate) {
                tile.id = null;
                tile.key = "";
                tile.candidate = null;
                tile.valid = false;
                tile.dirty = false;
                continue;
            }
            const far = candidate.far;
            const keyFor = (origin, plane) => candidate.id + "|" + origin.x.toFixed(3) + "," + origin.y.toFixed(3) + ","
                + origin.z.toFixed(3) + "|" + plane;
            tile.candidate = candidate;
            tile.gap = candidate.gap;
            if (tile.id !== candidate.id || fresh) {
                // Another light's rendering, or none: this light casts
                // nothing until its own row is drawn.
                tile.id = candidate.id;
                tile.origin = { x: candidate.x, y: candidate.y, z: candidate.z };
                tile.far = far;
                tile.key = keyFor(tile.origin, far);
                tile.want = null;
                tile.valid = false;
                tile.dirty = true;
            } else {
                // The row is rendered from, and read from, one origin: it
                // follows the light only once the light has drifted past
                // SHADOW_STATIC_MOVE or the reach band moved — and even
                // then the old rendering is read from its own origin until
                // the new one lands, rather than the light losing its
                // shadows for the frames in between.
                const held = tile.far === far
                    && Math.hypot(candidate.x - tile.origin.x, candidate.y - tile.origin.y, candidate.z - tile.origin.z) <= Reactor3D.SHADOW_STATIC_MOVE;
                if (held) {
                    tile.want = null;
                } else {
                    const origin = { x: candidate.x, y: candidate.y, z: candidate.z };
                    tile.want = { origin, far, key: keyFor(origin, far) };
                    tile.dirty = true;
                }
                if (staticChange.all || this._touches(staticChange.points, tile.origin, tile.far)) tile.dirty = true;
            }
            if (!staticOnly) {
                if ((!sunJobs || quality.dynamicRowsWithSun !== false) && this._dynamicWithin(candidate, far)) dynWanted.push({ id: candidate.id, gap: candidate.gap, rank: candidate.rank, tile: k });
            }
        }
        // The dynamic rows go to the best-ranked of those lights with a
        // character in reach, and follow their light's static row.
        const curDyn = this._curDynScratch || (this._curDynScratch = []);
        curDyn.length = dynTiles.length;
        for (let di = 0; di < dynTiles.length; di++) curDyn[di] = dynTiles[di].id === null ? null : dynTiles[di];
        const dynAssigned = this.assign(dynWanted, dynTiles.length, curDyn, "dynamic");
        for (let j = 0; j < dynTiles.length; j++) {
            const row = dynTiles[j];
            const chosen = dynAssigned[j] || null;
            if (!chosen) {
                row.id = null;
                row.key = "";
                row.tile = -1;
                row.valid = false;
                row.dirty = false;
                continue;
            }
            const tile = tiles[chosen.tile];
            row.tile = chosen.tile;
            if (row.id !== chosen.id || row.key !== tile.key) {
                row.id = chosen.id;
                row.key = tile.key;
                row.valid = false;
                row.dirty = true;
            } else if (dynamicChange.points.length && this._touches(dynamicChange.points, tile.origin, tile.far)) {
                row.dirty = true;
            }
        }
        // This frame's share of the work: rows with nothing to show yet
        // first, then the nearest; dynamic rows the longest unrefreshed
        // first. A row that already shows something is redrawn no more
        // often than SHADOW_STATIC_INTERVAL allows, so a light riding an
        // animated part, or a torch in the player's hand, redraws the props
        // around it a few times a second rather than every frame.
        const interval = Reactor3D.SHADOW_STATIC_INTERVAL;
        const staticJobs = this._staticJobsScratch || (this._staticJobsScratch = []);
        staticJobs.length = 0;
        let dirtyStaticCount = 0;
        for (let ti = 0; ti < tiles.length; ti++) {
            const t = tiles[ti];
            if (t.id !== null && t.dirty) {
                dirtyStaticCount++;
                if (rush || !t.valid || this._frame - t.stamp >= interval) staticJobs.push(t);
            }
        }
        if (staticJobs.length > 1) staticJobs.sort((a, b) => (a.valid - b.valid) || (a.gap - b.gap));
        const maxStatic = rush ? tiles.length : quality.staticPerFrame || 1;
        if (staticJobs.length > maxStatic) staticJobs.length = maxStatic;
        // A new origin/far plane changes how BOTH atlases are sampled. Queue
        // its dynamic partner too, even if the characters stood still.
        for (let ri = 0; ri < dynTiles.length; ri++) {
            const row = dynTiles[ri];
            const tile = tiles[row.tile];
            if (row.id !== null && tile && tile.id === row.id && tile.want && staticJobs.indexOf(tile) >= 0) row.dirty = true;
        }
        const dynInterval = quality.dynamicInterval || 1;
        const dynJobs = this._dynJobsScratch || (this._dynJobsScratch = []);
        dynJobs.length = 0;
        let dirtyDynCount = 0;
        for (let ri = 0; ri < dynTiles.length; ri++) {
            const d = dynTiles[ri];
            if (d.id !== null && d.dirty) {
                dirtyDynCount++;
                if (rush || !d.valid || this._frame - d.stamp >= dynInterval) dynJobs.push(d);
            }
        }
        if (dynJobs.length > 1) dynJobs.sort((a, b) => (a.valid - b.valid) || (a.stamp - b.stamp));
        const maxDyn = rush ? dynTiles.length : quality.dynamicPerFrame || 1;
        if (dynJobs.length > maxDyn) dynJobs.length = maxDyn;
        // Keep the old, matching pair until both rows fit this frame's
        // budgets. Publishing just the new static origin would hide the old
        // dynamic shadow for a frame (or longer on the weak tier).
        for (let si = staticJobs.length - 1; si >= 0; si--) {
            const tile = staticJobs[si];
            if (!tile.want) continue;
            let blocked = false;
            for (let ri = 0; ri < dynTiles.length; ri++) {
                const row = dynTiles[ri];
                if (row.id === tile.id && row.valid && dynJobs.indexOf(row) < 0) { blocked = true; break; }
            }
            if (blocked) staticJobs.splice(si, 1);
        }
        this.backlog = (dirtyStaticCount - staticJobs.length) + (dirtyDynCount - dynJobs.length);
        const hasWork = staticJobs.length > 0 || dynJobs.length > 0 || !!(sunJobs && (sunJobs.statics.length > 0 || sunJobs.dynamics.length > 0));
        if (hasWork) {
            this._publish(uniforms);
            this._pending = { renderer, scene, statics: staticJobs.slice(), dynamics: dynJobs.slice(), sun: sunJobs };
        } else {
            this._bindMaps(uniforms);
            this._publish(uniforms);
            this._pending = null;
        }
        this.lastFrame = {
            statics: staticJobs.length, dynamics: dynJobs.length,
            sunStatics: sunJobs ? sunJobs.statics.length : 0, sunDynamics: sunJobs ? sunJobs.dynamics.length : 0,
            slots: assigned.filter(Boolean).length, dynamicSlots: dynAssigned.filter(Boolean).length,
            candidates: this._candidates.length, wanted: wanted.length, backlog: this.backlog
        };
        if (!this._reported) {
            // Once, so a "why does X cast no shadow" report carries the tier,
            // the row counts and the moving-caster budget it was made under.
            this._reported = true;
            console.info("RPG Reactor shadows: " + Reactor3D.tier() + " tier, " + tiles.length + " casting light row(s), "
                + dynTiles.length + " moving-caster row(s), " + quality.dynamicTriangles + " moving-caster triangles per row, faces "
                + this._atlas.size + "px" + (this._atlas.band > 0 ? ", sun cascades " + this._atlas.band + "px over "
                + (quality.sunSpans || []).join(" and ") + " tiles" : ""));
        }
    },

    /**
     * The uniforms that say which light reads which row: only a row whose
     * rendering matches its light is offered, and a dynamic row only while
     * its static row is.
     */
    _publish(uniforms) {
        const shadowOf = (this._lightSet || uniforms).rrLightShadow.value;
        const info = uniforms.rrShadowInfo.value;
        const pos = uniforms.rrShadowPos.value;
        shadowOf.fill(-1);
        const tiles = this._tiles || [];
        const dynTiles = this._dynTiles || [];
        const size = this._atlas ? this._atlas.size : 512;
        for (let k = 0; k < tiles.length; k++) {
            const tile = tiles[k];
            const at = k * 4;
            info[at + 2] = -1;
            if (tile.id === null || !tile.candidate) continue;
            pos[at] = tile.origin.x;
            pos[at + 1] = tile.origin.y;
            pos[at + 2] = tile.origin.z;
            info[at] = Reactor3D.SHADOW_NEAR;
            info[at + 1] = tile.far;
            info[at + 3] = Reactor3D.SHADOW_SOFTNESS / size;
            if (tile.valid) shadowOf[tile.candidate.index] = k;
        }
        for (let j = 0; j < dynTiles.length; j++) {
            const row = dynTiles[j];
            if (row.id === null || !row.valid || row.tile < 0) continue;
            const tile = tiles[row.tile];
            if (!tile || !tile.valid || tile.id !== row.id || tile.key !== row.key) continue;
            info[row.tile * 4 + 2] = j;
        }
        // The sun reads every cascade drawn so far, each from where it was drawn.
        const sun = this._sun, sunInfo = uniforms.rrSunShadowInfo.value;
        let drawn = 0, moving = 0;
        if (sun && sun.candidate) {
            const matrices = uniforms.rrSunShadowMatrix.value, bias = uniforms.rrSunShadowBias.value;
            for (let k = 0; k < sun.cascades.length; k++) {
                const cascade = sun.cascades[k];
                if (!cascade.valid) continue;
                drawn |= 1 << k;
                if (cascade.dynValid && cascade.hasDyn) moving |= 1 << k;
                matrices.set(cascade.matrix, k * 16);
                bias[k] = cascade.bias;
            }
            if (drawn) shadowOf[sun.candidate.index] = Reactor3D.SUN_SHADOW_ROW;
        }
        sunInfo[2] = moving;
        sunInfo[3] = drawn;
        uniforms.rrSunShade.value = drawn ? this.sunShade(this._lightSet || uniforms, sun.candidate.index) : 0;
        if (drawn) {
            const dir = uniforms.rrSunShadowDir.value, texel = uniforms.rrSunShadowTexel.value, band = this._atlas ? this._atlas.band : 512;
            const pose = sun.cascades[0].pose || (sun.cascades[1] && sun.cascades[1].pose);
            if (pose) { dir[0] = pose.dir[0]; dir[1] = pose.dir[1]; dir[2] = pose.dir[2]; }
            texel[0] = sun.cascades[0].span / band;
            texel[1] = (sun.cascades[1] ? sun.cascades[1].span : sun.cascades[0].span) / band;
            texel[2] = Reactor3D.SUN_SHADOW_BLEND;
            if (uniforms.rrSunDynBounds) {
                const db = sun.cascades[0].dynBounds, outDb = uniforms.rrSunDynBounds.value;
                if (db && (moving & 1)) { outDb[0] = db[0]; outDb[1] = db[1]; outDb[2] = db[2]; outDb[3] = db[3]; }
                else { outDb[0] = 0; outDb[1] = 0; outDb[2] = 1; outDb[3] = 1; }
            }
        }
    },

    /** The share of the ambient the sun's shadow takes (SUN_SHADE), from the light set's sun and ambient as packed. */
    sunShade(set, index) {
        const col = set && set.rrLightColor && set.rrLightColor.value, amb = set && set.rrAmbient && set.rrAmbient.value;
        if (!col || !amb || !(Reactor3D.SUN_SHADE > 0)) return 0;
        const sun = (col[index * 4] + col[index * 4 + 1] + col[index * 4 + 2]) / 3;
        const ambient = (amb[0] + amb[1] + amb[2]) / 3;
        if (!(sun > 0) || !(ambient > 0)) return 0;
        return Reactor3D.SUN_SHADE * Math.min(1, (1.5 * sun) / ambient);
    },

    /** The sun that casts through the cascades: the brightest of this frame's suns. */
    _pickSun() {
        let best = null;
        for (const candidate of this._candidates) {
            if (!candidate.sun) continue;
            if (!best || (candidate.strength || 0) > (best.strength || 0)) best = candidate;
        }
        return best;
    },

    /** Whether the sun's cascades still have drawing to do (the editor draws until they are done). */
    sunPending() {
        const sun = this._sun;
        if (!sun) return false;
        for (const cascade of sun.cascades) if (!cascade.valid || cascade.dirty || cascade.dynDirty) return true;
        return false;
    },

    /**
     * Which of the sun's cascades are drawn this frame. Each cascade is a
     * square of ground round the focus, seen straight down the sun's
     * direction, centred on whole texels: it is laid again only once the
     * focus strays past SUN_SHADOW_RECENTER of its span, the sun turns past
     * SUN_SHADOW_TURN, or a caster in it changes, so a still view and a short
     * walk draw nothing. The static half of a cascade is drawn no more than
     * one cascade a frame, and its moving half with it, so the two always
     * share a pose; the moving half alone follows the characters in it,
     * the far cascade at half the near one's rate. Null when no sun casts.
     */
    _planSun(sun, focus, scene, staticChange, dynamicChange, quality, rush = false) {
        if (!sun || !focus || !Number.isFinite(focus.x)) { this._sun = null; return null; }
        const staticOnly = !!this.staticOnly, high = this._sunHigh();
        // Directional: its own direction when it has one, else from the focus toward where it stands.
        const lx = sun.dir ? sun.dir[0] : sun.x - focus.x, ly = sun.dir ? sun.dir[1] : (sun.lightY !== undefined ? sun.lightY : sun.y) - focus.y;
        const lz = sun.dir ? sun.dir[2] : sun.z - focus.z;
        const length = Math.sqrt(lx * lx + ly * ly + lz * lz);
        // A sun at or under the focus's own level lights it from the side or below: nothing to cast down.
        if (!(length > 0.001) || ly <= 0) { this._sun = null; return null; }
        let state = this._sun;
        const spans = (staticOnly && this.STATIC_LOW_SUN_SPAN > 0)
            ? [this.STATIC_LOW_SUN_SPAN]
            : (quality.sunSpans || [24, 96]).slice(0, 2);
        if (!state || state.id !== sun.id || state.scene !== scene || state.cascades.length !== spans.length) {
            state = this._sun = { id: sun.id, scene, candidate: sun, dir: null, cascades: spans.map(span => ({
                span, valid: false, dynValid: false, hasDyn: false, dirty: true, dynDirty: true, want: null,
                pose: null, matrix: new Float32Array(16), bias: 0, stamp: -1e9, dynStamp: -1e9, dynBounds: [0, 0, 1, 1]
            })) };
        }
        state.candidate = sun;        state.candidate = sun;
        const dx = lx / length, dy = ly / length, dz = lz / length;
        const held = state.dir;
        if (!held || held[0] * dx + held[1] * dy + held[2] * dz < Math.cos(Reactor3D.SUN_SHADOW_TURN)) {
            // Right and up across the sun's view, as an orthographic camera looking down it has them.
            const ref = Math.abs(dz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
            let rx = ref[1] * dz - ref[2] * dy, ry = ref[2] * dx - ref[0] * dz, rz = ref[0] * dy - ref[1] * dx;
            const rl = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
            rx /= rl; ry /= rl; rz /= rl;
            state.dir = [dx, dy, dz];
            state.right = [rx, ry, rz];
            state.up = [dy * rz - dz * ry, dz * rx - dx * rz, dx * ry - dy * rx];
        }
        const D = state.dir, R = state.right, U = state.up, band = this._atlas.band;
        // Each cascade is laid a share of its span ahead of the eye along the ground (SUN_SHADOW_AHEAD), not round
        // the party: the half behind the camera was shadows nobody looked at, and trees ahead lacked them.
        const ahead = this._sunAhead();
        const recenter = staticOnly && this.STATIC_LOW_RECENTER > 0 ? Math.max(Reactor3D.SUN_SHADOW_RECENTER, this.STATIC_LOW_RECENTER) : Reactor3D.SUN_SHADOW_RECENTER;
        // Under a high sky, or from high up: the far cascade is the whole map (SUN_SHADOW_WIDE).
        const sky = this._sunSky(), tall = sky > Reactor3D.SUN_SHADOW_REACH, wide = !staticOnly && spans.length > 1 && (tall || high);
        const whole = wide ? this._sunWhole(R, U, D, Math.max(sky, Reactor3D.SUN_SHADOW_REACH)) : null;
        const near = !wide ? 1 : high ? Reactor3D.SUN_SHADOW_WIDE.high : Reactor3D.SUN_SHADOW_WIDE.near;
        // Shift existing valid sun cascades seamlessly with a border-crossing coordinate shift (`Neighbors.adopt`).
        const flying = !!(typeof $gamePlayer !== "undefined" && $gamePlayer && $gamePlayer._rrDrive && $gamePlayer._rrDrive.fly > 0);
        const stray = flying ? Math.max(recenter, 0.35) : (wide && high ? Math.max(recenter, Reactor3D.SUN_SHADOW_WIDE.recenter) : recenter);
        // Kept on the state: read by this frame's flush, filled again by the next frame's plan.
        const jobs = state.jobs || (state.jobs = { statics: [], dynamics: [] });
        jobs.statics.length = 0;
        jobs.dynamics.length = 0;
        for (let k = 0; k < state.cascades.length; k++) {
            const cascade = state.cascades[k], all = k > 0 ? whole : null, span = all ? all.span : k ? spans[k] : spans[k] * near;
            const reach = all ? all.reach : tall ? Math.min(260, sky * 1.2) : Reactor3D.SUN_SHADOW_REACH;
            if (cascade.span !== span || cascade.reach !== reach) { cascade.resized = cascade.span !== span || cascade.reach !== undefined; cascade.span = span; cascade.reach = reach; }
            const texel = cascade.span / band, pose = cascade.pose;
            const shift = ahead ? Reactor3D.SUN_SHADOW_AHEAD * cascade.span : 0;
            const px = focus.x + (ahead ? ahead[0] * shift : 0), pz = focus.z + (ahead ? ahead[1] * shift : 0);
            const fa = all ? all.a : px * R[0] + focus.y * R[1] + pz * R[2];
            const fb = all ? all.b : px * U[0] + focus.y * U[1] + pz * U[2];
            const fc = all ? all.c : px * D[0] + focus.y * D[1] + pz * D[2];
            const strayed = !cascade.valid || cascade.resized || !pose || pose.dir !== D || Math.abs(fa - pose.a) > cascade.span * stray
                || Math.abs(fb - pose.b) > cascade.span * stray || Math.abs(fc - pose.c) > reach * 0.25;
            if (strayed) {
                const want = cascade.want;
                if (!want || want.dir !== D || want.reach !== reach || Math.abs(fa - want.a) > texel || Math.abs(fb - want.b) > texel || Math.abs(fc - want.c) > texel) {
                    cascade.want = { dir: D, right: R, up: U, a: Math.round(fa / texel) * texel, b: Math.round(fb / texel) * texel, c: fc, reach };
                }
                cascade.dirty = true;
            } else cascade.want = null;
            const at = cascade.want || pose;
            if (staticChange.all || this._sunTouches(staticChange.points, cascade, at)) cascade.dirty = true;
            if (dynamicChange.points.length && this._sunTouches(dynamicChange.points, cascade, at)) cascade.dynDirty = true;
        }
        const interval = flying ? Math.max(Reactor3D.SHADOW_STATIC_INTERVAL, 12) : Reactor3D.SHADOW_STATIC_INTERVAL, dynInterval = quality.dynamicInterval || 1;
        // Nothing yet first, then the nearest cascade.
        let chosen = null;
        for (const cascade of state.cascades) {
            if (staticOnly) { cascade.dynValid = false; cascade.hasDyn = false; cascade.dynDirty = false; }
            // (A cut just changed: every cascade it left stale, this frame.)
            if (rush && cascade.dirty) { jobs.statics.push(cascade); if (!staticOnly) jobs.dynamics.push(cascade); continue; }
            if (!cascade.dirty || (cascade.valid && this._frame - cascade.stamp < interval && !cascade.want)) continue;
            // An undrawn one first, then the one drawn longest ago: the nearest first every time starved the far
            // cascade while the near one strayed and changes came in as the party rode.
            if (!chosen || (chosen.valid && !cascade.valid) || (chosen.valid === cascade.valid && cascade.stamp < chosen.stamp)) chosen = cascade;
        }
        if (chosen && !rush) {
            jobs.statics.push(chosen);
            if (!staticOnly) jobs.dynamics.push(chosen);
        }
        if (!staticOnly) {
            for (let k = 0; k < state.cascades.length; k++) {
                const cascade = state.cascades[k];
                if (cascade === chosen || jobs.statics.includes(cascade) || !cascade.valid || !cascade.dynDirty) continue;
                // Keep near sun cascade (k === 0) current every moving frame so walking characters never self-shadow against a stale 1-2 frame old silhouette; far cascades (>24 tiles) update every >=3 frames.
                const minGap = k === 0 ? (wide && high ? 2 : 1) : Math.max(3, dynInterval * (k + 1)) * (wide ? Reactor3D.SUN_SHADOW_WIDE.every : 1);
                if (this._frame - cascade.dynStamp < minGap) continue;
                jobs.dynamics.push(cascade);
            }
        }
        return jobs;
    },

    /** Whether the eye is high over the ground now (SUN_SHADOW_WIDE). */
    _sunHigh() {
        const H = Reactor3D.SUN_SHADOW_WIDE, view = Reactor3D._viewport, camera = view && typeof view.camera === "function" ? view.camera() : null, data = typeof $dataMap !== "undefined" ? $dataMap : null;
        if (!H || !camera || !camera.isPerspectiveCamera || !data || !(data.width > 0) || !Reactor3D.terrainHeightAt) return (this._sunIsHigh = false);
        const x = Math.max(0, Math.min(data.width - 0.01, camera.position.x)), z = Math.max(0, Math.min(data.height - 0.01, camera.position.z));
        const over = camera.position.y - Reactor3D.elevationAt(data, Math.floor(x), Math.floor(z)) - Reactor3D.terrainHeightAt(data, x, z);
        return (this._sunIsHigh = over > (this._sunIsHigh ? H.to : H.from));
    },
    /** How high the map's open space is, in tiles (0: no map). */
    _sunSky() {
        const data = typeof $dataMap !== "undefined" ? $dataMap : null, room = data && data.reactor3d ? data.reactor3d.room : null;
        return room && room.height > 0 ? room.height : 0;
    },
    /** The whole map as the sun sees it, along `R`, `U` and `D`: its middle, the square that holds it and the depth it takes. */
    _sunWhole(R, U, D, top) {
        const data = $dataMap, key = data.width + "," + data.height + "," + top, was = this._sunWholeOf;
        if (was && was.data === data && was.key === key && was.D === D) return was;
        const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) {
            const A = k === 0 ? R : k === 1 ? U : D, v = (i & 1 ? data.width : 0) * A[0] + (i & 2 ? top : 0) * A[1] + (i & 4 ? data.height : 0) * A[2];
            if (v < lo[k]) lo[k] = v;
            if (v > hi[k]) hi[k] = v;
        }
        return (this._sunWholeOf = { data, key, D, a: (lo[0] + hi[0]) / 2, b: (lo[1] + hi[1]) / 2, c: (lo[2] + hi[2]) / 2, span: Math.ceil(Math.max(hi[0] - lo[0], hi[1] - lo[1])) + 4, reach: (hi[2] - lo[2]) / 2 + 4 });
    },

    /** Where the eye looks along the ground, as a unit [x, z]; null for a view straight down or none. */
    _sunAhead() {
        if (!Reactor3D.SUN_SHADOW_AHEAD) return null;
        const view = Reactor3D._viewport, camera = view && typeof view.camera === "function" ? view.camera() : null;
        if (!camera || !camera.matrixWorld) return null;
        const e = camera.matrixWorld.elements, x = -e[8], z = -e[10], length = Math.hypot(x, z);
        return length > 0.3 ? [x / length, z / length] : null;
    },

    /**
     * Shift valid sun shadow cascades into the entered map's coordinate frame on a seamless border crossing
     * (`Neighbors.adopt`), preserving existing world shadows with zero blink or rebuild hitch at the border.
     */
    shift(offset, newScene) {
        const sun = this._sun;
        if (!sun || !offset) return;
        const ox = offset.x || 0, oy = offset.y || 0, oz = offset.z || 0;
        if (newScene) sun.scene = newScene;
        for (const cascade of sun.cascades) {
            if (!cascade.valid || !cascade.pose) continue;
            const p = cascade.pose, R = p.right, U = p.up, D = p.dir;
            p.a -= ox * R[0] + oy * R[1] + oz * R[2];
            p.b -= ox * U[0] + oy * U[1] + oz * U[2];
            p.c -= ox * D[0] + oy * D[1] + oz * D[2];
            const m = cascade.matrix;
            for (let row = 0; row < 4; row++) {
                m[12 + row] += m[row] * ox + m[4 + row] * oy + m[8 + row] * oz;
            }
            cascade.want = null;
        }
    },

    /** Whether any reported place lies over a cascade's square, as posed at `pose`. */
    _sunTouches(points, cascade, pose) {
        if (!pose || !points.length) return false;
        const R = pose.right, U = pose.up, half = cascade.span * 0.5;
        for (const p of points) {
            const r = (p.r || 0) + 1;
            const a = p.x * R[0] + p.y * R[1] + p.z * R[2] - pose.a;
            const b = p.x * U[0] + p.y * U[1] + p.z * U[2] - pose.b;
            if (Math.abs(a) <= half + r && Math.abs(b) <= half + r) return true;
        }
        return false;
    },

    /** The orthographic camera of one cascade at `pose`, its layers set to `layer`. */
    _aimSun(pose, span, layer) {
        const camera = this._sunCamera || (this._sunCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
        const half = span * 0.5, reach = pose.reach || Reactor3D.SUN_SHADOW_REACH, D = pose.dir, R = pose.right, U = pose.up;
        camera.left = -half; camera.right = half; camera.top = half; camera.bottom = -half;
        camera.near = 0; camera.far = reach * 2;
        camera.updateProjectionMatrix();
        const cx = R[0] * pose.a + U[0] * pose.b + D[0] * pose.c;
        const cy = R[1] * pose.a + U[1] * pose.b + D[1] * pose.c;
        const cz = R[2] * pose.a + U[2] * pose.b + D[2] * pose.c;
        camera.position.set(cx + D[0] * reach, cy + D[1] * reach, cz + D[2] * reach);
        camera.up.set(U[0], U[1], U[2]);
        camera.lookAt(cx, cy, cz);
        camera.updateMatrixWorld(true);
        camera.layers.set(layer);
        return camera;
    },

    /**
     * One half of a cascade: its square of the band cleared and the casters
     * on `layer` drawn into it from the sun, each at the level of detail a
     * texel of the cascade allows. `dynamic` picks the dynamic atlas's band.
     */
    _renderSunCascade(renderer, scene, k, cascade, pose, layer, roots, dynamic) {
        const atlas = dynamic ? this._dynAtlas : this._atlas, band = atlas.band, target = atlas.target;
        target.viewport.set(k * band, atlas.size * atlas.rows, band, band);
        target.scissor.copy(target.viewport);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
        renderer.clear(false, true, false);
        const camera = this._aimSun(pose, cascade.span, layer);
        const R = pose.right, U = pose.up, half = cascade.span * 0.5;
        let culled = null;
        if (roots) {
            const minFarSpan = !dynamic && k > 0 ? 1.2 : 0;
            for (const root of roots) {
                if (!root || !root.visible || !root.parent || !root.matrixWorld) continue;
                const e = root.matrixWorld.elements;
                let wx, wy, wz, span, r;
                if (dynamic || (root.userData && root.userData.glbSize)) {
                    wx = e[12]; wy = e[13]; wz = e[14];
                    span = Reactor3D.instanceSpan(root) || 1;
                    r = span + 1;
                } else if (root.isMesh && root.geometry) {
                    const g = root.geometry;
                    if (!g.boundingSphere) g.computeBoundingSphere();
                    const sp = g.boundingSphere;
                    if (!sp || !(sp.radius > 0)) continue;
                    const cx = sp.center.x, cy = sp.center.y, cz = sp.center.z;
                    wx = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
                    wy = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
                    wz = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
                    const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
                    const sc = Math.max(sx, sy, sz, 1);
                    r = sp.radius * sc + 1;
                    span = sp.radius * sc * 2;
                } else {
                    continue;
                }
                const a = wx * R[0] + wy * R[1] + wz * R[2] - pose.a;
                const b = wx * U[0] + wy * U[1] + wz * U[2] - pose.b;
                if ((minFarSpan > 0 && span < minFarSpan) || Math.abs(a) > half + r || Math.abs(b) > half + r) {
                    root.visible = false;
                    (culled || (culled = [])).push(root);
                }
            }
        }
        const detail = Reactor3D.GeometryDetail, swapped = [];
        if (detail && detail.shadowLevel && detail.enabled && !detail._failed && typeof Worker !== "undefined") {
            // A texel of the cascade, as the cube faces' test takes it: focal over distance.
            const perUnit = band / cascade.span, far = 1000;
            for (const root of roots) {
                if (!root || !root.visible || !root.parent) continue;
                // Dynamic casters already pooled in CasterCrowd have their meshes hidden and draw from pre-simplified pools.
                if (dynamic && Reactor3D.CasterCrowd._active && root.userData && root.userData.rrCasterStandIns) continue;
                // Skip glbSize-bearing props wholly outside this cascade's orthographic square.
                if (!dynamic && root.userData && root.userData.glbSize && root.matrixWorld) {
                    const e = root.matrixWorld.elements, span = Reactor3D.instanceSpan(root) || 1;
                    const a = e[12] * R[0] + e[13] * R[1] + e[14] * R[2] - pose.a;
                    const b = e[12] * U[0] + e[13] * U[1] + e[14] * U[2] - pose.b;
                    if (Math.abs(a) > half + span + 1 || Math.abs(b) > half + span + 1) continue;
                }
                root.traverseVisible(object => {
                    const selected = detail.shadowLevel(object, perUnit * far, Reactor3D.SHADOW_NEAR, null, far);
                    if (!selected || selected === object.geometry) return;
                    swapped.push([object, object.geometry]);
                    object.geometry = selected;
                });
            }
        }
        // A building's pieces cast from the face nearest the sun (Reactor3D.SUN_CASTER_SIDE): drawn from the back, a
        // roof's overhang stored its underside, and the wall right under it read lit within the compare offset.
        const pieces = this.sunPieceCasters(), sides = pieces.map(m => m.side);
        for (const m of pieces) m.side = Reactor3D.SUN_CASTER_SIDE;
        try {
            this.renderFace(renderer, scene, camera);
        } finally {
            pieces.forEach((m, i) => { m.side = sides[i]; });
            if (swapped.length) detail.end(swapped);
            if (culled) for (let i = 0; i < culled.length; i++) culled[i].visible = true;
        }
        return camera;
    },

    /** The building pieces' caster materials (Shadows.casterMaterialFor), which the sun draws from another side. */
    sunPieceCasters() {
        const pool = this._casterMaterials, list = this._sunPieceList || (this._sunPieceList = []);
        list.length = 0;
        if (pool && Reactor3D.SUN_CASTER_SIDE !== null) for (const key in pool) if (key.startsWith("pieces")) list.push(pool[key]);
        return list;
    },

    /** Whether a casting character stands over a cascade's square at `pose` (also records conservative UV AABB on `cascade.dynBounds`). */
    _sunHasMoving(cascade, pose) {
        const R = pose.right, U = pose.up, span = cascade.span, half = span * 0.5;
        let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity, any = false;
        for (const root of this._casting || this._dynamic) {
            if (!root.parent || !root.visible || root.userData.rrShadowCasts === false) continue;
            const e = root.matrixWorld.elements, r = (Reactor3D.instanceSpan(root) || 1) + 1.5;
            const a = e[12] * R[0] + e[13] * R[1] + e[14] * R[2] - pose.a;
            const b = e[12] * U[0] + e[13] * U[1] + e[14] * U[2] - pose.b;
            if (Math.abs(a) <= half + r && Math.abs(b) <= half + r) {
                any = true;
                if (a - r < minA) minA = a - r;
                if (a + r > maxA) maxA = a + r;
                if (b - r < minB) minB = b - r;
                if (b + r > maxB) maxB = b + r;
            }
        }
        const db = cascade.dynBounds || (cascade.dynBounds = [0, 0, 1, 1]);
        if (any && span > 0) {
            const pad = 2 / Math.max(64, (this._dynAtlas && this._dynAtlas.band) || (this._atlas && this._atlas.band) || 512);
            db[0] = Math.max(0, 0.5 + minA / span - pad);
            db[1] = Math.max(0, 0.5 + minB / span - pad);
            db[2] = Math.min(1, 0.5 + maxA / span + pad);
            db[3] = Math.min(1, 0.5 + maxB / span + pad);
        } else {
            db[0] = 2; db[1] = 2; db[2] = -1; db[3] = -1;
        }
        return any;
    },

    /**
     * Which of a row's six faces have any caster in them: a face looking at
     * the ceiling over a lamp has nothing to draw, and a strip of empty
     * faces is most of what a light standing among a few props renders.
     * The test is the caster's centre against the face's 90-degree frustum
     * with the caster's span as slack.
     */
    _faceMask(origin, far, roots, exclude) {
        let mask = 0;
        const p = [0, 0, 0];
        for (const root of roots) {
            if (!root.parent || !root.visible || root.userData.rrShadowCasts === false || root === exclude) continue;
            const e = root.matrixWorld.elements;
            const r = Reactor3D.instanceSpan(root) || 1;
            p[0] = e[12] - origin.x;
            p[1] = e[13] - origin.y;
            p[2] = e[14] - origin.z;
            const d = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
            if (d - r > far) continue;
            if (d <= r) return 63;
            for (let axis = 0; axis < 3; axis++) {
                const o1 = Math.abs(p[(axis + 1) % 3]) - r;
                const o2 = Math.abs(p[(axis + 2) % 3]) - r;
                const forward = p[axis] + r;
                if (forward > 0 && o1 <= forward && o2 <= forward) mask |= 1 << (axis * 2);
                const back = -p[axis] + r;
                if (back > 0 && o1 <= back && o2 <= back) mask |= 1 << (axis * 2 + 1);
            }
            if (mask === 63) return mask;
        }
        return mask;
    },

    /**
     * Casters drawn with their depth materials instead of their own, for
     * the duration of a pass; returns what to hand `_unswap`. A cut-out's
     * caster follows the source's map, which a sprite sheet swaps as it
     * animates.
     */
    _swapCasters(roots, dynamic, renderer, scene) {
        const swapped = [];
        const live = this._liveStandIns || (this._liveStandIns = []);
        live.length = 0;
        const merge = Reactor3D.CasterMerge;
        // A new round of scans: a list of meshes read by this pass is one this pass made (`CasterMerge.scanned`).
        if (dynamic) merge._round = (merge._round || 0) + 1;
        for (const root of roots) {
            if (!root.parent || !root.visible) continue;
            // A moving caster's parts that draw alike in depth draw as one (CasterMerge): the same pixels, fewer draws.
            const merged = dynamic && merge.enabled ? merge.use(root, this, live) : null;
            // Its meshes as `use` just walked them, in the walk's order; a still caster is walked here.
            const meshes = dynamic ? merge.scanned(root) : null;
            if (meshes) for (let i = 0; i < meshes.length; i++) this._swapCaster(meshes[i], merged, swapped, dynamic, renderer, scene);
            else root.traverse(child => { if (child.isMesh) this._swapCaster(child, merged, swapped, dynamic, renderer, scene); });
        }
        return swapped;
    },
    /** One mesh of a caster for `_swapCasters`. */
    _swapCaster(child, merged, swapped, dynamic, renderer, scene) {
        if (merged && merged.has(child)) return;
        let caster = child.customDepthMaterial;
        if (!caster || !caster.__rrCaster) {
            const layers = (1 << Reactor3D.SHADOW_LAYER_STATIC) | (1 << Reactor3D.SHADOW_LAYER_DYNAMIC);
            if (!(child.layers.mask & layers)) return;
            // A held model can join after its character was registered.
            // Clones keep the casting layer but not customDepthMaterial;
            // drawing their lit shader here reads the atlas being written.
            caster = child.customDepthMaterial = this.casterMaterialFor(child.material, !!child.isSkinnedMesh, child.geometry);
        }
        const source = child.material;
        if (caster.__rrCutout && source && !Array.isArray(source)) {
            const map = source.map || null;
            if (caster.map !== map) {
                caster.map = map;
                caster.needsUpdate = true;
            }
            caster.alphaTest = source.alphaTest;
        }
        // A moving caster whose depth program is not built yet sits out of this frame's rows (`casterReady`).
        if (dynamic && renderer && child.visible && !this.casterReady(renderer, scene, caster, child)) {
            child.visible = false;
            (swapped.waiting || (swapped.waiting = [])).push(child);
            return;
        }
        child.material = caster;
        swapped.push(child, source);
    },

    /**
     * Whether a moving caster's depth program is built for the kind of mesh that wears it; begun on the driver's
     * threads when not, and the mesh casts nothing until it is (its rows are drawn every frame: it joins the next
     * one). Drawn at once, the shadow pass built the program on the spot and waited for it: 0.44 s for the first
     * skinned caster of a first visit to North Haven (2026-11-10). A record per kind of mesh (skinned, its shapes):
     * three builds a program for each. The warm-up's own timeout; `waitForDepth = false` draws at once, as before.
     * The still casters' rows are kept once drawn, so those are drawn as before.
     */
    waitForDepth: true,
    /**
     * Warm static-caster depth shaders before baking static shadow rows / sun cascades so enabling shadows
     * mid-play does not synchronously compile 20+ depth programs in one frame (1.0-1.1 s freeze on Intel OpenGL).
     * Static rows remain dirty until all static depth programs are ready, so the baked shadow row is always whole.
     */
    warmStaticDepth: true,
    STATIC_DEPTH_COMPILES_PER_FRAME: 2,
    depthWaits: 0,
    casterReady(renderer, scene, caster, child, budget, nowOpt) {
        const W = Reactor3D.ShaderWarmup;
        if (!this.waitForDepth || !W || !W.enabled || !W.supported(renderer) || !W.compileGuarded) return true;
        const morph = child.geometry && child.geometry.morphAttributes, shapes = morph && (morph.position || morph.normal || morph.color);
        const sideKey = (caster.side | 0) & 3;
        const kind = (child.isSkinnedMesh ? 1 : 0) + (child.isInstancedMesh ? 2 : 0) + (child.isBatchedMesh ? 4 : 0) + (sideKey << 3) + (shapes ? shapes.length * 32 : 0);
        const records = caster.__rrDepthReady || (caster.__rrDepthReady = new Map());
        let record = records.get(kind);
        if (record && record.version === caster.version && record.ready) return true;
        const now = nowOpt !== undefined ? nowOpt : (typeof performance !== "undefined" ? performance.now() : Date.now());
        if (!record || record.version !== caster.version) { records.set(kind, record = { version: caster.version, ready: false, begun: false, started: now }); this.depthWaits++; }
        if (now - record.started > W.TIMEOUT_MS) { record.ready = true; return true; }
        if (record.begun) return false;
        if (budget && budget.left <= 0) return false;
        if (!W.canStart(renderer, { priority: "secondary", allowWhileHidden: true, started: 0, liveCap: 2, unseenCap: 8, now })) return false;
        record.begun = true;
        if (budget) budget.left--;
        // Compiled for this mesh alone (not what hangs under it), with a picture bound as the rows are.
        const stand = Object.create(child);
        stand.children = [];
        stand.material = caster;
        const camera = this._depthCamera || (this._depthCamera = new THREE.Camera()), before = renderer.getRenderTarget();
        const done = () => { record.ready = true; };
        try {
            renderer.setRenderTarget(Reactor3D.LightVolume.compileTarget());
            W.compileGuarded(renderer, stand, camera, scene).then(done, done);
            // One another kind of mesh already draws with: nothing to wait for.
            if (W.linked(renderer, caster) && W.wasRead(renderer, caster)) record.ready = true;
        } catch (error) { record.ready = true; }
        finally { renderer.setRenderTarget(before); }
        return record.ready;
    },
    /** True once every visible static caster in `swapped` has its depth shader ready; starts a few compiles per frame when not. */
    _staticCastersReady(renderer, scene, swapped, includeSunSide) {
        const W = Reactor3D.ShaderWarmup;
        if (!this.warmStaticDepth || !this.waitForDepth || !W || !W.enabled || !W.supported(renderer) || !W.compileGuarded) return true;
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        const unseen = now < (W.unseenUntil || 0);
        const limit = unseen ? Math.max(8, this.STATIC_DEPTH_COMPILES_PER_FRAME) : (W.serial && W.serial(renderer) ? 1 : this.STATIC_DEPTH_COMPILES_PER_FRAME);
        const budget = { left: limit };
        let allReady = true;
        // Deduplicate (caster, kind) within a pass so 5,000 meshes sharing 6 depth materials only check each once.
        const seen = this._staticSeen || (this._staticSeen = new Map());
        const checkAll = onlySet => {
            seen.clear();
            for (let i = 0, n = swapped.length; i < n; i += 2) {
                const child = swapped[i];
                if (!child || !child.visible) continue;
                const caster = child.material;
                if (!caster || !caster.__rrCaster) continue;
                if (onlySet && !onlySet.has(caster)) continue;
                const morph = child.geometry && child.geometry.morphAttributes, shapes = morph && (morph.position || morph.normal || morph.color);
                const sideKey = (caster.side | 0) & 3;
                const kind = (child.isSkinnedMesh ? 1 : 0) + (child.isInstancedMesh ? 2 : 0) + (child.isBatchedMesh ? 4 : 0) + (sideKey << 3) + (shapes ? shapes.length * 32 : 0);
                let mask = seen.get(caster);
                if (kind < 31 && mask !== undefined && (mask & (1 << kind))) continue;
                if (!this.casterReady(renderer, scene, caster, child, budget, now)) allReady = false;
                if (kind < 31) seen.set(caster, (mask || 0) | (1 << kind));
            }
        };
        checkAll(null);
        if (includeSunSide && Reactor3D.SUN_CASTER_SIDE !== null) {
            const pieces = this.sunPieceCasters();
            if (pieces.length) {
                const sides = pieces.map(m => m.side), pieceSet = new Set(pieces);
                for (let i = 0; i < pieces.length; i++) pieces[i].side = Reactor3D.SUN_CASTER_SIDE;
                try { checkAll(pieceSet); } finally { for (let i = 0; i < pieces.length; i++) pieces[i].side = sides[i]; }
            }
        }
        return allReady;
    },

    _unswap(swapped) {
        for (let i = 0; i < swapped.length; i += 2) swapped[i].material = swapped[i + 1];
        if (swapped.waiting) for (const child of swapped.waiting) child.visible = true;
        if (this._liveStandIns && this._liveStandIns.length) Reactor3D.CasterMerge.done(this._liveStandIns);
    },

    /**
     * Before one kind of row is drawn, every subtree of the scene with
     * nothing on that kind's layer is hidden, the largest it can be, until
     * `_showAgain`. Each face is three's walk of the whole scene, whose layer
     * test turned everything else away object by object, six faces a row: a
     * moving caster's row walked every piece and plant of the map to draw
     * the party. Nothing hidden here would pass that test, so each face draws
     * what it drew. Read from the pass's walk when it is held (the rows are
     * drawn from inside the pass's draw: Reactor3D.SceneWalk), else walked
     * once here for every face of the kind. `casterOnly = false` walks
     * everything in every face, as before.
     */
    casterOnly: true,
    _hideNonCasters(scene, layer) {
        if (!this.casterOnly || !scene) return null;
        // Fast path for dynamic shadow passes when SceneWalk is not held (e.g. lifted outside frustum cull):
        // hide known static-only groups and static props at their root without traversing thousands of static meshes.
        const bit = 1 << layer;
        if (layer === Reactor3D.SHADOW_LAYER_DYNAMIC && this._lifted) {
            const hidden = [];
            const hideDyn = node => {
                if (!node || node.visible === false) return false;
                if (node.userData && node.userData.rrCasterGroup) return true;
                if (node.__rrStillStatic) { node.visible = false; hidden.push(node); return false; }
                const nm = node.name;
                if (nm === "foliage" || nm === "pieces" || nm === "still-crowd" || nm === "light-bodies" || nm === "sky" || nm === "water" || nm === "shadow-sentinel") {
                    node.visible = false; hidden.push(node); return false;
                }
                if (nm === "character-models") {
                    let any = false;
                    const ch = node.children;
                    for (let i = 0, n = ch.length; i < n; i++) {
                        const c = ch[i];
                        if (!c || c.visible === false) continue;
                        const ud = c.userData;
                        if (ud && (ud.rrStillPartsFor || ud.reactorShadowCaster === "static" || ud.rrShadowCasts === false)) {
                            c.visible = false; hidden.push(c); continue;
                        }
                        if (hideDyn(c)) any = true;
                    }
                    if (!any) { node.visible = false; hidden.push(node); }
                    return any;
                }
                if (node.isMesh || node.isLine || node.isPoints || node.isSprite) {
                    const layers = node.layers;
                    if (layers && (layers.mask & bit) !== 0) return true;
                    if (!node.children || !node.children.length) { node.visible = false; hidden.push(node); return false; }
                }
                const ch = node.children;
                let any = (node.isMesh || node.isLine || node.isPoints || node.isSprite) && node.layers && (node.layers.mask & bit) !== 0;
                if (ch && ch.length) {
                    for (let i = 0, n = ch.length; i < n; i++) if (hideDyn(ch[i])) any = true;
                }
                if (!any && node !== scene) { node.visible = false; hidden.push(node); }
                return any;
            };
            const top = scene.children;
            if (top && top.length) for (let i = 0, n = top.length; i < n; i++) hideDyn(top[i]);
            return hidden;
        }
        // (The pass's own walk leaves out what its view does: not read while that stands there again.)
        const walk = Reactor3D.SceneWalk, held = this._lifted ? null : walk.list(scene);
        const list = held || (this._casterList = walk.gather(scene, this._casterList));
        const { nodes, ends, parents, count } = list;
        if (!this._casterFlags || this._casterFlags.length < count) this._casterFlags = new Uint8Array(count * 2);
        const flags = this._casterFlags, CASTS = 1, GONE = 2, hidden = [];
        try {
            for (let i = 0; i < count;) {
                const object = nodes[i];
                // Hidden already (a half of the split, a mesh still compiling): left as it is.
                if (object.visible === false) { flags[i] = GONE; i = ends[i]; continue; }
                const layers = object.layers;
                // The casters' stand-ins (CasterMerge) are shown after this list was gathered: their group stays.
                flags[i] = (layers && (layers.mask & bit) !== 0 && (object.isMesh || object.isLine || object.isPoints || object.isSprite)) || (object.userData && object.userData.rrCasterGroup) ? CASTS : 0;
                i++;
            }
            for (let i = count - 1; i > 0; i--) if (!(flags[i] & GONE)) flags[parents[i]] |= flags[i];
            for (let i = 1; i < count;) {
                const f = flags[i];
                if (f & (GONE | CASTS)) { i = f & GONE ? ends[i] : i + 1; continue; }
                nodes[i].visible = false;
                hidden.push(nodes[i]);
                i = ends[i];
            }
        } finally {
            if (!held) { list.nodes.fill(null, 0, list.count); list.count = 0; }
        }
        return hidden;
    },

    _showAgain(hidden) {
        if (hidden) for (const object of hidden) object.visible = true;
    },

    /**
     * One row: six faces of depth from `origin`, each cleared and, when a
     * caster stands in it, drawn through three's ordinary render with the
     * camera's layers set to the casters' layer — so it culls to the face,
     * skins, and honours cut-outs as the main pass does. The scene's world
     * matrices are already this frame's; the nested renders must not walk
     * them six times over. `exclude` is the light's own carrier: a model
     * whose surface the light sits on would otherwise shadow the whole
     * room from a hand's width away.
     */
    _renderTile(renderer, scene, atlas, row, origin, far, layer, roots, exclude) {
        const size = atlas.size;
        const target = atlas.target;
        const camera = this._camera;
        camera.layers.set(layer);
        camera.near = Reactor3D.SHADOW_NEAR;
        camera.far = far;
        camera.updateProjectionMatrix();
        camera.position.set(origin.x, origin.y, origin.z);
        const mask = this._faceMask(origin, far, roots, exclude);
        const hide = exclude && exclude.parent && exclude.visible ? exclude : null;
        if (hide) hide.visible = false;
        // The crowd's pools draw the carrier's parts too: they leave them out of these faces (CasterCrowd.ranges).
        this._carrierHidden = hide;
        const detail = Reactor3D.GeometryDetail, swapped = mask && detail && detail.forShadow ? detail.forShadow(roots, origin, size, camera.near, far) : null;
        try {
            this._renderFaces(renderer, scene, target, size, row, origin, camera, mask);
        } finally {
            if (swapped) detail.end(swapped);
            if (hide) hide.visible = true;
            this._carrierHidden = null;
        }
    },

    rowClearEnabled: true,
    // The kill switch: true re-renders every static row on any distance-level swap, as before.
    lodSwapsDirtyStatic: false,
    _renderFaces(renderer, scene, target, size, row, origin, camera, mask) {
        if (!this.rowClearEnabled) return this._renderFacesOriginal(renderer, scene, target, size, row, origin, camera, mask);
        target.viewport.set(0, row * size, size * 6, size);
        target.scissor.copy(target.viewport);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
        // Disjoint faces share one depth clear; excluded faces still become empty.
        renderer.clear(false, true, false);
        for (let face = 0; face < 6; face++) {
            if (!(mask & (1 << face))) continue;
            target.viewport.set(face * size, row * size, size, size);
            target.scissor.copy(target.viewport);
            renderer.setRenderTarget(target);
            const spec = Reactor3D.SHADOW_FACES[face];
            camera.up.set(spec.up[0], spec.up[1], spec.up[2]);
            camera.lookAt(origin.x + spec.dir[0], origin.y + spec.dir[1], origin.z + spec.dir[2]);
            camera.updateMatrixWorld(true);
            Reactor3D.Shadows.renderFace(renderer, scene, camera);
        }
    },

    /** One face of a row: characters the face cannot see are not skinned into it (InstanceCull). */
    renderFace(renderer, scene, camera) {
        const cull = Reactor3D.InstanceCull, hidden = cull ? cull.hide(scene, camera) : null;
        const standIns = hidden && this._liveStandIns && this._liveStandIns.length ? Reactor3D.CasterMerge.follow(this._liveStandIns) : null;
        // The crowd's ranges for this face: the characters it did not cull.
        const crowdOff = Reactor3D.CasterCrowd._active ? Reactor3D.CasterCrowd.face() : null;
        // A face holds depth only, the same whatever order it is drawn in: three's sort of the face's
        // list (and the garbage it makes) is skipped. `sortFaces = true` sorts them as before.
        const sorted = renderer.sortObjects;
        if (!this.sortFaces) renderer.sortObjects = false;
        try { renderer.render(scene, camera); } finally { renderer.sortObjects = sorted; if (hidden) cull.show(hidden); if (standIns) Reactor3D.CasterMerge.unfollow(standIns); if (crowdOff) Reactor3D.CasterCrowd.unface(crowdOff); }
    },
    sortFaces: false,

    _renderFacesOriginal(renderer, scene, target, size, row, origin, camera, mask) {
        for (let face = 0; face < 6; face++) {
            target.viewport.set(face * size, row * size, size, size);
            target.scissor.set(face * size, row * size, size, size);
            target.scissorTest = true;
            renderer.setRenderTarget(target);
            renderer.clear(false, true, false);
            if (!(mask & (1 << face))) continue;
            const spec = Reactor3D.SHADOW_FACES[face];
            camera.up.set(spec.up[0], spec.up[1], spec.up[2]);
            camera.lookAt(origin.x + spec.dir[0], origin.y + spec.dir[1], origin.z + spec.dir[2]);
            camera.updateMatrixWorld(true);
            Reactor3D.Shadows.renderFace(renderer, scene, camera);
        }
    },

    /**
     * The depth passes, from the sentinel's hook. The atlas is bound before
     * any program declares a sampler for it (`activate`, before the pass) — a
     * shadow sampler bound to no depth texture fails the draw outright.
     * Drawn from the scene whole: the hook runs inside the first half of a
     * split pass (HalfLight.whole), and the casters lit at full size wait
     * in the second.
     */
    _flush() {
        if (!this._pending && !(this._flushOriginal && this._flushOriginal.mock)) return;
        const half = Reactor3D.HalfLight;
        return Reactor3D.GeometryDetail.withOriginal(() => half && half.whole ? half.whole(() => this._flushOriginal()) : this._flushOriginal());
    },

    _flushOriginal() {
        if (!this._pending) return;
        const bones = Reactor3D.SkeletonUpdates, view = Reactor3D.FrustumCullHolders;
        // (Rows that are kept are drawn with everything that casts, in this view's picture or not. The moving ones, drawn
        // again in a frame or two, take what the view has: twenty jets out of sight were a tenth of a dogfight's frame.)
        const p = this._pending, kept = !!p.statics.length || !!(p.sun && p.sun.statics.length);
        const rows = () => { if (!kept || !view || !view.lifted) return this._flushRows(); this._lifted = true; try { return view.lifted(() => this._flushRows()); } finally { this._lifted = false; } };
        return bones && bones.still ? bones.still(rows) : rows();
    },

    _flushRows() {
        const pending = this._pending;
        if (!pending) return;
        this._pending = null;
        const { renderer, scene, statics, dynamics } = pending;
        const sunJobs = pending.sun && this._sun ? pending.sun : null;
        const sunStatics = sunJobs ? sunJobs.statics : [], sunDynamics = sunJobs ? sunJobs.dynamics : [];
        if (statics.length || dynamics.length || sunStatics.length || sunDynamics.length) {
            const target = renderer.getRenderTarget();
            const autoClear = renderer.autoClear;
            const autoUpdate = scene.matrixWorldAutoUpdate;
            const background = scene.background;
            renderer.autoClear = false;
            scene.matrixWorldAutoUpdate = false;
            scene.background = null;
            const block = Reactor3D.SceneUniformBlock;
            if (block) block._skip++;
            try {
                if (statics.length || sunStatics.length) {
                    const W = Reactor3D.ShaderWarmup;
                    const unseenNow = !!(W && W.unseenUntil && (typeof performance !== "undefined" ? performance.now() : Date.now()) < W.unseenUntil);
                    const skipStaticPoll = !unseenNow && this._staticReadyWait > 0;
                    if (skipStaticPoll) {
                        this._staticReadyWait--;
                    } else {
                        let staticDrawn = false;
                        const swapped = this._swapCasters(this._static);
                        try {
                            this._atCoarsestLod(() => {
                                if (!this._staticCastersReady(renderer, scene, swapped, sunStatics.length > 0)) return;
                                const others = this._hideNonCasters(scene, Reactor3D.SHADOW_LAYER_STATIC);
                                try {
                                    for (const tile of statics) {
                                        const to = tile.want || tile;
                                        this._renderTile(renderer, scene, this._atlas, this._tiles.indexOf(tile), to.origin, to.far,
                                            Reactor3D.SHADOW_LAYER_STATIC, this._static, tile.candidate && tile.candidate.carrier);
                                    }
                                    for (const cascade of sunStatics) {
                                        const camera = this._renderSunCascade(renderer, scene, this._sun.cascades.indexOf(cascade), cascade,
                                            cascade.want || cascade.pose, Reactor3D.SHADOW_LAYER_STATIC, this._static, false);
                                        cascade.drawnMatrix = (cascade.drawnStore || (cascade.drawnStore = new THREE.Matrix4()))
                                            .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
                                    }
                                } finally {
                                    this._showAgain(others);
                                }
                                staticDrawn = true;
                            });
                        } finally {
                            this._unswap(swapped);
                        }
                        if (!staticDrawn) {
                            // Back off a few frames while background depth shaders compile instead of swapping/traversing 300+ casters every frame.
                            this._staticReadyWait = 4;
                        } else {
                            this._staticReadyWait = 0;
                            for (const tile of statics) {
                                // Drawn again where it was already valid at the same key: what it shadows changed (a static
                                // change, a storey cut). A light taking a row afresh draws what it drew before.
                                const redrawn = tile.valid && !tile.want;
                                if (tile.want) {
                                    tile.origin = tile.want.origin;
                                    tile.far = tile.want.far;
                                    tile.key = tile.want.key;
                                    tile.want = null;
                                }
                                tile.valid = true;
                                tile.dirty = false;
                                tile.stamp = this._frame;
                                this.noteStaticDrawn(tile.id, tile.key, redrawn);
                            }
                        }
                    }
                }
                if (dynamics.length || sunDynamics.length) {
                    const roots = this._casting || this._dynamic;
                    if (Reactor3D.CasterMerge.enabled) Reactor3D.CasterMerge.sweep(scene);
                    const swapped = this._swapCasters(roots, true, renderer, scene);
                    let others = null, crowd = null;
                    try {
                        others = this._hideNonCasters(scene, Reactor3D.SHADOW_LAYER_DYNAMIC);
                        // Every caster the pools hold in one draw per face (CasterCrowd), shown after the walk above.
                        crowd = Reactor3D.CasterCrowd.begin(scene, this._liveStandIns, roots, this, renderer);
                        for (const row of dynamics) {
                            const tile = this._tiles[row.tile];
                            if (!tile || tile.id !== row.id) continue;
                            this._renderTile(renderer, scene, this._dynAtlas, this._dynTiles.indexOf(row), tile.origin, tile.far,
                                Reactor3D.SHADOW_LAYER_DYNAMIC, roots, tile.candidate && tile.candidate.carrier);
                        }
                        for (const cascade of sunDynamics) {
                            const pose = sunStatics.includes(cascade) ? cascade.want || cascade.pose : cascade.pose;
                            if (!pose) continue;
                            cascade.hasDyn = this._sunHasMoving(cascade, pose);
                            // An empty square needs one clear, and is not read after it.
                            if (cascade.hasDyn || cascade.dynValid) this._renderSunCascade(renderer, scene, this._sun.cascades.indexOf(cascade), cascade,
                                pose, Reactor3D.SHADOW_LAYER_DYNAMIC, roots, true);
                            cascade.dynDone = true;
                        }
                    } finally {
                        Reactor3D.CasterCrowd.end(crowd);
                        this._showAgain(others);
                        this._unswap(swapped);
                    }
                    for (const row of dynamics) {
                        const tile = this._tiles[row.tile];
                        if (tile) row.key = tile.key;
                        row.valid = true;
                        row.dirty = false;
                        row.stamp = this._frame;
                    }
                }
                // A cascade's two halves land together, under the pose they were drawn at.
                const band = this._atlas.band;
                for (const cascade of sunStatics) {
                    if (!cascade.drawnMatrix) continue;
                    if (cascade.want) cascade.pose = cascade.want;
                    cascade.want = null;
                    cascade.resized = false;
                    cascade.matrix.set(cascade.drawnMatrix.elements);
                    cascade.drawnMatrix = null;
                    const texel = cascade.span / band, reach = cascade.pose && cascade.pose.reach || Reactor3D.SUN_SHADOW_REACH;
                    cascade.bias = Math.max(Reactor3D.SUN_SHADOW_BIAS_MIN, Reactor3D.SUN_SHADOW_BIAS_TEXELS * texel) / (reach * 2);
                    cascade.valid = true;
                    cascade.dirty = false;
                    cascade.stamp = this._frame;
                }
                for (const cascade of sunDynamics) {
                    if (!cascade.dynDone) continue;
                    cascade.dynDone = false;
                    cascade.dynValid = cascade.valid;
                    cascade.dynDirty = false;
                    cascade.dynStamp = this._frame;
                }
            } finally {
                if (block) block._skip--;
                renderer.setRenderTarget(target);
                renderer.autoClear = autoClear;
                scene.matrixWorldAutoUpdate = autoUpdate;
                scene.background = background;
            }
        }
        const uniforms = Reactor3D.lightUniforms();
        this._bindMaps(uniforms);
        this._publish(uniforms);
    },

    /**
     * Shadows on: every lit program from here on is the shadow variant, and the lit materials of `scene` built
     * without it are asked to change (`refreshMaterials`). Called between draws, with the atlas made and bound
     * (`_ensureAtlas`: both depth textures exist, cleared, and no light reads a row until one is drawn), so a
     * shadow sampler always has its depth texture.
     *
     * It was done at the first rows' draw, from the sentinel's hook inside a pass. Two things went wrong with that
     * on a machine that builds programs slowly (the Iris Xe laptop on Direct3D 11, a browser profile with no
     * programs kept, 2026-11-15). The sentinel is a mesh like any other and waited for its own program behind the
     * whole map's (ShaderWarmup): 14 s on the first map of a session, so the map's programs were all built once
     * without shadows first. And when it drew at last, the 232 lit materials of the first Reactor room were marked
     * changed in the middle of the draw, after the warm-up had looked at them: three built each one's shadow
     * program on the spot and waited for it, 23 programs one after another, one frame of 12 to 17 s (22 s in the
     * owner's playtest). Here the change is seen by the warm-up before the next draw: a material on screen keeps
     * its program until the next is built (`ShaderWarmup.recompile`), one not yet seen waits for it unseen.
     */
    activate(scene) {
        if (this._active) return false;
        this._active = true;
        this.refreshMaterials(scene);
        return true;
    },

    /**
     * A map that wants shadows has them on before its first lit program is built (`activate` at the first frame
     * came after the models readied for the map had built theirs without, 20 programs in the first Reactor room).
     * `renderer` is the one that will draw the map; the atlas is made for it now. Returns whether they are on.
     */
    prime(renderer, scene, mapData) {
        if (typeof THREE === "undefined" || !renderer || typeof renderer.setRenderTarget !== "function") return false;
        if (!(this.keepPrograms !== false ? Reactor3D.shadowsBuilt(mapData) : Reactor3D.shadowsWanted(mapData))) return false;
        // Another renderer's rows (a battle room's, an editor preview's) are theirs until the map claims them by drawing.
        if (this._renderer && this._renderer !== renderer && !(Reactor3D.claimShadows && Reactor3D.claimShadows(renderer))) return false;
        this._ensureAtlas(renderer);
        this.activate(scene || null);
        return true;
    },

    /**
     * Take the atlases off every 2D texture unit of a context another
     * library is about to draw through (see `Viewport._resetPixi`). Nothing
     * to do while no atlas exists. Every unit of the context, as far up as
     * `PinnedSamplers` places them.
     */
    unbindFrom(renderer) {
        if (!this._atlas || !renderer || this._renderer !== renderer || typeof renderer.getContext !== "function") return;
        const gl = renderer.getContext();
        const maxFrag = (renderer.capabilities && renderer.capabilities.maxTextures) || 16;
        const total = Reactor3D.textureUnitCount(renderer) || 16;
        const low = Math.min(total, maxFrag);
        for (let unit = 0; unit < low; unit++) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, null);
        }
        const pinned = Reactor3D.PinnedSamplers;
        if (pinned && pinned.enabled) {
            const base = total - pinned.NAMES.length;
            for (let k = 0; k < 2; k++) {
                const unit = base + k;
                if (unit >= low && unit < total) {
                    gl.activeTexture(gl.TEXTURE0 + unit);
                    gl.bindTexture(gl.TEXTURE_2D, null);
                }
            }
        }
        gl.activeTexture(gl.TEXTURE0);
    },

    _bindMaps(uniforms) {
        const atlas = this._atlas;
        const dyn = this._dynAtlas;
        uniforms.rrShadowAtlas.value = atlas ? atlas.target.depthTexture : null;
        uniforms.rrShadowDynAtlas.value = dyn ? dyn.target.depthTexture : null;
        const grid = uniforms.rrShadowGrid.value;
        grid[0] = 1 / 6;
        // One row's share of each atlas's height: the sun's band sits under the rows.
        grid[1] = atlas ? atlas.size / atlas.height : 1;
        grid[2] = dyn ? dyn.size / dyn.height : 1;
        grid[3] = atlas ? 1 / atlas.size : 1 / 512;
        const band = uniforms.rrSunShadowBand.value;
        if (atlas && dyn && atlas.band > 0) {
            band[0] = (atlas.size * atlas.rows) / atlas.height; band[1] = atlas.band / atlas.height;
            band[2] = (dyn.size * dyn.rows) / dyn.height; band[3] = dyn.band / dyn.height;
            uniforms.rrSunShadowInfo.value[0] = 1 / atlas.band;
            uniforms.rrSunShadowInfo.value[1] = Reactor3D.SUN_SHADOW_SOFTNESS;
            uniforms.rrSunShadowBias.value[2] = atlas.band / atlas.width;
        }
    }
};

/**
 * How strongly a light reads, over and above the alpha the plugin gave it.
 *
 * One by default, and raising it is not free: the quads are added, so a channel
 * pushed past full clamps while the others carry on climbing, and an amber lamp
 * turns white from the middle outwards. The colour is normalised below to hold
 * its hue, but brightness is better found by *darkening* — the ambient level in
 * the map's sidecar — than by pushing light past what a channel can hold.
 */
Reactor3D.LIGHT_GAIN = 1;

Reactor3D._lights = [];
Reactor3D._ambient = null;

/**
 * Declare the lights on the map this frame.
 *
 * Each entry: `{ type, x, y, height, radius, colour, intensity, angle, yaw }`.
 * `x`/`y` are map cells and `radius` is in tiles; `angle` and `yaw` are degrees
 * and only mean anything for a spot. Everything but a position has a sensible
 * default, so the smallest useful light is `{ x, y, radius }`.
 *
 * Called every frame by a shim. Cheap to call: the descriptors are compared
 * against what is already in the scene, and only a change of count or kind
 * rebuilds anything.
 */
Reactor3D.setLights = function(lights) {
    this._lights = Array.isArray(lights) ? lights : [];
};

Reactor3D.lights = function() {
    return this._lights;
};

/**
 * The light everything gets regardless.
 *
 * A lighting plugin's darkness is the absence of its lights, so without an
 * ambient floor an unlit corner of a 3D map is pure black rather than dim.
 * `null` means "no lighting at all" — the unlit look, which is what a map with
 * no lighting plugin should keep.
 */
Reactor3D.setAmbient = function(ambient) {
    this._ambient = ambient || null;
};

Reactor3D.ambient = function() {
    return this._ambient;
};

//-----------------------------------------------------------------------------
// Time of day
//
// The map's ambient says what time it is: bright and white is day, middling
// and warm is dusk (or dawn), low and cool is night. A sun follows it unless
// it says `daylight: "fixed"`: full at day, low and amber at dusk, and at
// night a dim pale-blue moon that still casts. On a map with a sky image the
// dome and the studio reflection follow too, so a lake does not mirror a noon
// sky at midnight. A map with neither a sun nor a sky (indoors) is unchanged;
// an indoor map lit by the Indoor preset with a sun overhead should fix that sun.

/** The night sun's share of its authored brightness, and its colour. */
Reactor3D.MOONLIGHT = 0.07;
Reactor3D.MOON_COLOUR = 0xa9bde6;
/** A twilight sun's share of its brightness, and the amber it turns. */
Reactor3D.DUSK_SUN = 0.5;
Reactor3D.DUSK_SUN_COLOUR = 0xffa964;
/** The sky dome's tint at night, at a warm dusk and at a grey (cool or neutral) twilight, as seen (sRGB). */
Reactor3D.NIGHT_SKY = [0.14, 0.18, 0.33];
Reactor3D.DUSK_SKY = [1.0, 0.74, 0.56];
Reactor3D.GREY_SKY = [0.62, 0.64, 0.7];

/**
 * The time of day an ambient `{ intensity, colour }` stands for, written into
 * `out` (made once when absent): `day`, `twilight` and `night` (weights summing
 * to 1), `warm` (0-1, how amber the twilight is), `sun` (a following sun's
 * brightness factor), `sunMix`/`amberMix`/`moonMix` (how its colour is made:
 * authored, amber, moon), `sky` ([r, g, b] as seen) and `skyLinear` (the same in
 * light, what the dome and the studio reflection are multiplied by). No ambient
 * (an unlit map) is full day.
 */
Reactor3D.daylightOf = function(ambient, out) {
    out = out || { sky: [1, 1, 1], skyLinear: [1, 1, 1] };
    const level = ambient && Number.isFinite(ambient.intensity) ? Math.max(0, ambient.intensity) : 1;
    const colour = ambient && ambient.colour !== undefined ? ambient.colour : 0xffffff;
    const r = ((colour >> 16) & 255) / 255, b = (colour & 255) / 255;
    const step = (lo, hi, v) => { const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo))); return t * t * (3 - 2 * t); };
    const night = ambient ? 1 - step(0.15, 0.5, level) : 0;
    const bright = ambient ? step(0.35, 1.0, level) : 1;
    const day = (1 - night) * bright, twilight = (1 - night) * (1 - bright);
    const warm = Math.max(0, Math.min(1, (r - b) / 0.35));
    out.day = day; out.twilight = twilight; out.night = night; out.warm = warm;
    out.sun = day + twilight * this.DUSK_SUN + night * this.MOONLIGHT;
    out.amberMix = twilight * warm;
    out.moonMix = night;
    out.sunMix = Math.max(0, 1 - out.amberMix - out.moonMix);
    const sky = out.sky || (out.sky = [1, 1, 1]), linear = out.skyLinear || (out.skyLinear = [1, 1, 1]);
    for (let i = 0; i < 3; i++) {
        sky[i] = day + twilight * (warm * this.DUSK_SKY[i] + (1 - warm) * this.GREY_SKY[i]) + night * this.NIGHT_SKY[i];
        linear[i] = Math.pow(sky[i], 2.2);
    }
    return out;
};

/** The time of day of the current ambient (`setAmbient`), worked out again only when it changes. */
Reactor3D.daylight = function(ambient = this._ambient) {
    const cache = this._daylightCache || (this._daylightCache = { level: NaN, colour: NaN, unlit: null, value: { sky: [1, 1, 1], skyLinear: [1, 1, 1] } });
    const unlit = !ambient;
    const level = ambient ? ambient.intensity : 1, colour = ambient ? ambient.colour : 0xffffff;
    if (cache.unlit !== unlit || cache.level !== level || cache.colour !== colour) {
        cache.unlit = unlit; cache.level = level; cache.colour = colour;
        this.daylightOf(ambient || null, cache.value);
    }
    return cache.value;
};

/**
 * A sun's colour and brightness at this time of day (`day` from `daylight`),
 * into `out`: as authored for a fixed sun or anything that is not a sun.
 */
/**
 * Where a sun's light comes from. A sun is directional: it shines the way its
 * yaw and pitch aim it, as a spotlight is aimed (yaw 0 shines south, and a
 * pitch below level shines down at that angle). A sun left level (pitch 0,
 * as the Sun preset makes it) stands at SUN_ELEVATION, and one left at yaw 0
 * as well shines along SUN_BEARING (degrees from south toward east): mostly
 * east, so shadows fall to the side of what casts them in a view facing north
 * or south, the way most maps are seen. One that follows the
 * time of day sinks to SUN_TWILIGHT_ELEVATION as day turns to twilight; the
 * moon stands as high as the sun. Where the sun stands on the map says only
 * how far its light reaches.
 */
Reactor3D.SUN_ELEVATION = 50;
Reactor3D.SUN_BEARING = 70;
Reactor3D.SUN_TWILIGHT_ELEVATION = 18;
/**
 * The unit vector toward a sun, into `out`, from its authored `yaw` and
 * `pitch` in degrees (as the sidecar holds them) and the time of day `day`
 * (from `daylight`; null or a fixed sun keeps its elevation).
 */
Reactor3D.sunDirection = function(yaw, pitch, day, fixed, out) {
    out = out || [0, 1, 0];
    const authoredPitch = Number(pitch) || 0, authoredYaw = Number(yaw) || 0;
    let elevation = authoredPitch < 0 ? Math.min(90, -authoredPitch) : this.SUN_ELEVATION;
    const bearing = authoredPitch < 0 || authoredYaw !== 0 ? authoredYaw : -this.SUN_BEARING;
    if (day && !fixed) elevation = elevation * (day.day + day.night) + this.SUN_TWILIGHT_ELEVATION * day.twilight;
    const e = (Math.max(1, elevation) * Math.PI) / 180, b = (-bearing * Math.PI) / 180;
    // The light travels along (sin b, -, cos b) as a spot's aim does; the sun lies the other way.
    out[0] = -Math.sin(b) * Math.cos(e);
    out[1] = Math.sin(e);
    out[2] = -Math.cos(b) * Math.cos(e);
    return out;
};

Reactor3D.sunAtDaylight = function(light, colour, intensity, day, out) {
    out = out || {};
    out.colour = colour; out.intensity = intensity;
    if (!light || light.type !== this.LIGHT_SUN || light.daylight === "fixed" || !day) return out;
    const c = colour === undefined || colour === null ? 0xffffff : colour;
    const channel = shift => Math.round(Math.min(255,
        ((c >> shift) & 255) * day.sunMix + ((this.DUSK_SUN_COLOUR >> shift) & 255) * day.amberMix + ((this.MOON_COLOUR >> shift) & 255) * day.moonMix));
    out.colour = (channel(16) << 16) | (channel(8) << 8) | channel(0);
    out.intensity = (intensity === undefined ? 1 : intensity) * day.sun;
    return out;
};

/**
 * The lights worth carrying, nearest a point first.
 *
 * A light is only worth a slot if it can be seen from where the camera is
 * looking, so the budget goes to the closest — and a light whose radius does
 * not reach the focus at all is dropped before the sort, which on a city map
 * removes most of them for nothing.
 */
Reactor3D.nearestLights = function(lights, focus) {
    if (!Array.isArray(lights)) return [];
    if (lights.length <= this.MAX_LIGHTS) return lights;
    if (!focus) return lights.slice(0, this.MAX_LIGHTS);

    const reach = [];
    for (const light of lights) {
        const dx = (light.x || 0) - focus.x;
        const dy = (light.y || 0) - focus.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        // Its own radius plus a screenful: a lantern well off the side of the
        // view lights nothing that can be seen, however bright it is.
        if (distance > (light.radius || 0) + this.LIGHT_CULL_MARGIN) continue;
        reach.push({ light, distance });
    }
    reach.sort((a, b) => a.distance - b.distance);
    return reach.slice(0, this.MAX_LIGHTS).map(entry => entry.light);
};

/** How far past its own reach a light is still considered, in tiles. */
Reactor3D.LIGHT_CULL_MARGIN = 20;

/*
 * What a wall hides.
 *
 * The light quads deliberately draw with depth-testing off — light falls on
 * sprites, and a doorpost must not slice a bite out of its own lamp's pool.
 * The price was that nothing hid them at all: a lamp in the next room glowed
 * through the wall, and a torch aimed at a wall painted its full beam up the
 * wall's face. So what a wall should hide is decided here instead, with a
 * height-aware march over map cells — no triangles, no raycasts, cheap enough
 * for a lantern on every corner.
 */
Reactor3D.LIGHT_OCCLUSION = true;

/**
 * Whether the camera stands in the walkable interior, where hiding a lamp
 * behind a wall means something. Outside the grid, or embedded in a cell the
 * solid grid calls wall (a room's unpainted shell), the eye is a cinematic
 * viewpoint: it sees the interior the renderer draws regardless, so its
 * sight-lines must not be marched through the shell.
 */
Reactor3D.lightEyeInterior = function(eye) {
    const mapData = typeof $dataMap !== "undefined" ? $dataMap : null;
    if (!mapData || !eye) return false;
    const x = Math.round(eye.x - 0.5);
    const y = Math.round(eye.z - 1);
    if (x < 0 || y < 0 || x >= mapData.width || y >= mapData.height) return false;
    return eye.y >= this.lightBlockHeightAt(x, y);
};

/** Where a room map has no floor tile at all it is wall, cached per map. */
Reactor3D.lightSolidGrid = function() {
    if (typeof $gameMap === "undefined" || !$gameMap || !$gameMap.width) return this._lightSolid || null;
    const map = typeof $dataMap !== "undefined" ? $dataMap : null;
    const width = $gameMap.width();
    const height = $gameMap.height();
    if (!(width > 0) || !(height > 0)) return null;
    // Asked once per sample of every light's march, so the cache is matched
    // on its numbers; the string key is only for reading in a console.
    const mapId = $gameMap._mapId || 0;
    const known = this._lightSolid;
    if (known && known.mapId === mapId && known.width === width && known.height === height) return known;
    const key = mapId + ":" + width + "x" + height;
    const room = this.roomFor(map);
    const grid = new Uint8Array(width * height);
    if (room) {
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (!$gameMap.allTiles(x, y).some(tile => tile > 0)) grid[y * width + x] = 1;
            }
        }
    }
    this._lightSolid = { key, mapId, width, height, grid, room: !!room, roomHeight: room && room.height > 0 ? room.height : 25 };
    return this._lightSolid;
};

/** How high the world stands at a cell, as far as light is concerned. */
Reactor3D._defaultLightBlockHeightAt = Reactor3D.lightBlockHeightAt = function(x, y) {
    const solid = this.lightSolidGrid ? this.lightSolidGrid() : null;
    const cx = Math.round(x);
    const cy = Math.round(y);
    if (solid) {
        if (cx < 0 || cy < 0 || cx >= solid.width || cy >= solid.height) {
            return solid.room ? solid.roomHeight : 0;
        }
        if (solid.room && solid.grid[cy * solid.width + cx]) return solid.roomHeight;
    }
    const map = typeof $dataMap !== "undefined" ? $dataMap : null;
    return this.surfaceHeightAt(map, cx, cy);
};

/**
 * Whether a straight line between two heighted points crosses something
 * taller than itself. Neither endpoint's own cell may block: the wall a lamp
 * hangs on is not between the lamp and anything.
 */
Reactor3D.lightSegmentBlocked = function(x0, y0, h0, x1, y1, h1) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const span = Math.hypot(dx, dy);
    if (!(span > 1.5)) return false;
    const steps = Math.ceil(span * 2);
    const fast = this.lightBlockHeightAt === this._defaultLightBlockHeightAt;
    const solid = fast && this.lightSolidGrid ? this.lightSolidGrid() : null;
    const map = fast && typeof $dataMap !== "undefined" ? $dataMap : null;
    let prevCx = 1e9, prevCy = 1e9, blockH = 0;
    for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const d = t * span;
        if (d < 0.75 || span - d < 0.75) continue;
        const height = h0 + (h1 - h0) * t;
        const px = x0 + dx * t, py = y0 + dy * t;
        if (fast) {
            const cx = Math.round(px), cy = Math.round(py);
            if (cx !== prevCx || cy !== prevCy) {
                prevCx = cx; prevCy = cy;
                if (solid && (cx < 0 || cy < 0 || cx >= solid.width || cy >= solid.height)) blockH = solid.room ? solid.roomHeight : 0;
                else if (solid && solid.room && solid.grid[cy * solid.width + cx]) blockH = solid.roomHeight;
                else blockH = this.surfaceHeightAt(map, cx, cy);
            }
            if (blockH > height + 0.3) return true;
        } else if (this.lightBlockHeightAt(px, py) > height + 0.3) return true;
    }
    return false;
};

/**
 * Where a laser lands: how far along its aim the first surface stops it,
 * in tiles, or null when nothing within reach does. The ground, roofs, a
 * room's shell and its walls are the map's light-block heights, marched a
 * sixth of a tile at a time in three dimensions; placed models are their
 * world bounds, and a model the beam starts inside (the one carrying it)
 * never stops its own beam. `x, y` are the packer's tile coordinates, `h`
 * the world height the beam leaves from, `length` its reach.
 */
Reactor3D.BEAM_MARCH_STEP = 1 / 6;
/** How many frames a model standing where it stood keeps the bounds a beam last measured it at. */
Reactor3D.BEAM_BOX_FRAMES = 30;
Reactor3D.frameStamp = function() {
    return typeof Graphics !== "undefined" && Number.isFinite(Graphics.frameCount) ? Graphics.frameCount : (this._editorRefreshCount || 0);
};
Reactor3D.sameMatrix = function(a, b) {
    for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
    return true;
};
Reactor3D.beamHit = function(x, y, h, ax, ay, az, length, scene, bounds) {
    let best = null;
    const step = this.BEAM_MARCH_STEP;
    if (this.lightBlockHeightAt === this._defaultLightBlockHeightAt) {
        const solid = this.lightSolidGrid ? this.lightSolidGrid() : null;
        const map = typeof $dataMap !== "undefined" ? $dataMap : null;
        let prevCx = 1e9, prevCy = 1e9, blockH = 0;
        for (let d = step; d <= length; d += step) {
            const cx = Math.round(x + ax * d), cy = Math.round(y + az * d);
            if (cx !== prevCx || cy !== prevCy) {
                prevCx = cx; prevCy = cy;
                if (solid && (cx < 0 || cy < 0 || cx >= solid.width || cy >= solid.height)) blockH = solid.room ? solid.roomHeight : 0;
                else if (solid && solid.room && solid.grid[cy * solid.width + cx]) blockH = solid.roomHeight;
                else blockH = this.surfaceHeightAt(map, cx, cy);
            }
            if (h + ay * d <= blockH) { best = d; break; }
        }
    } else {
        for (let d = step; d <= length; d += step) {
            const py = h + ay * d;
            if (py <= this.lightBlockHeightAt(x + ax * d, y + az * d)) { best = d; break; }
        }
    }
    const instances = scene && scene._modelInstances;
    if (instances && typeof THREE !== "undefined") {
        const ray = this._beamRay || (this._beamRay = new THREE.Ray());
        const box = this._beamBox || (this._beamBox = new THREE.Box3());
        const hit = this._beamPoint || (this._beamPoint = new THREE.Vector3());
        ray.origin.set(x + 0.5, h, y + 1);
        ray.direction.set(ax, ay, az).normalize();
        const ox = ray.origin.x, oy = ray.origin.y, oz = ray.origin.z;
        const rdx = ray.direction.x, rdy = ray.direction.y, rdz = ray.direction.z;
        const stamp = this.frameStamp();
        for (const holder of instances.values()) {
            const object = holder && holder.object;
            if (!object || !object.visible) continue;
            // Fast O(1) ray-vs-bounding-sphere pre-reject before any Box3.setFromObject traversal:
            // models nowhere near the beam segment can never stop it.
            if (object.matrixWorld && object.matrixWorld.elements) {
                const me = object.matrixWorld.elements;
                const span = this.instanceSpan ? Math.max(2, this.instanceSpan(object) * 1.5 + 1.5) : 12;
                const vx = me[12] - ox, vy = me[13] + span * 0.35 - oy, vz = me[14] - oz;
                const proj = vx * rdx + vy * rdy + vz * rdz;
                if (proj < -span || proj > length + span) continue;
                const tClamped = proj < 0 ? 0 : (proj > length ? length : proj);
                const cx = vx - rdx * tClamped, cy = vy - rdy * tClamped, cz = vz - rdz * tClamped;
                if (cx * cx + cy * cy + cz * cz > span * span) continue;
            }
            let worldBox = bounds && bounds.get(object);
            // A body held still (Reactor3D.holdModelMatrices) has the bounds it had: measured again, it was a walk of every bone of a crowd each frame.
            if (!worldBox && holder.matricesHeld && holder.heldBox && holder.heldBoxOf === object) worldBox = holder.heldBox;
            // In a light update (`bounds`), any other model keeps the box it was last measured at while it stands
            // where it stood (static stillNow props keep it as long as their matrix is unchanged; animated/moving
            // models refresh every BEAM_BOX_FRAMES): measuring every model each frame was 0.95 ms on the Iris Xe.
            const kept = !worldBox && bounds && holder.beamBox;
            if (kept && kept.of === object && kept.geometry === object.geometry && (holder.stillNow || stamp - kept.at < this.BEAM_BOX_FRAMES)) {
                object.updateWorldMatrix(false, false);
                if (this.sameMatrix(kept.matrix, object.matrixWorld.elements)) { worldBox = kept.box; bounds.set(object, worldBox); }
            }
            if (!worldBox) {
                worldBox = bounds ? new THREE.Box3() : box;
                worldBox.setFromObject(object);
                if (bounds) bounds.set(object, worldBox);
                if (holder.matricesHeld) { holder.heldBox = (holder.heldBox || new THREE.Box3()).copy(worldBox); holder.heldBoxOf = object; }
                const record = holder.beamBox || (holder.beamBox = { box: new THREE.Box3(), matrix: new Float64Array(16), at: 0, of: null, geometry: null });
                record.box.copy(worldBox); record.matrix.set(object.matrixWorld.elements); record.at = stamp; record.of = object; record.geometry = object.geometry;
            }
            if (worldBox.isEmpty() || worldBox.containsPoint(ray.origin)) continue;
            if (!ray.intersectBox(worldBox, hit)) continue;
            const d = hit.distanceTo(ray.origin);
            if (d > 0.05 && d < length && (best === null || d < best)) best = d;
        }
    }
    return best;
};

/** How far a beam gets before the first wall in its way, in tiles. */
Reactor3D.clampConeReach = function(x, y, h, ax, az, radius) {
    if (this.lightBlockHeightAt === this._defaultLightBlockHeightAt) {
        const solid = this.lightSolidGrid ? this.lightSolidGrid() : null;
        const map = typeof $dataMap !== "undefined" ? $dataMap : null;
        let prevCx = 1e9, prevCy = 1e9, blockH = 0;
        for (let d = 0.75; d < radius; d += 0.5) {
            const cx = Math.round(x + ax * d), cy = Math.round(y + az * d);
            if (cx !== prevCx || cy !== prevCy) {
                prevCx = cx; prevCy = cy;
                if (solid && (cx < 0 || cy < 0 || cx >= solid.width || cy >= solid.height)) blockH = solid.room ? solid.roomHeight : 0;
                else if (solid && solid.room && solid.grid[cy * solid.width + cx]) blockH = solid.roomHeight;
                else blockH = this.surfaceHeightAt(map, cx, cy);
            }
            if (blockH > h + 0.75) return Math.max(0.5, d);
        }
        return radius;
    }
    for (let d = 0.75; d < radius; d += 0.5) {
        if (this.lightBlockHeightAt(x + ax * d, y + az * d) > h + 0.75) return Math.max(0.5, d);
    }
    return radius;
};

/** Whether anything has asked for lighting on this map. */
Reactor3D.isLit = function() {
    return !!this._ambient || this._lights.length > 0;
};

//-----------------------------------------------------------------------------
// Lighting shims
//
// A lighting plugin owns its lights and knows nothing about a third dimension.
// Reading its internals is the only way to reach them, so that reading is
// quarantined here: one small function per plugin, each free to fail, and the
// plugin itself is never modified. A project running neither is untouched.

Reactor3D.LightShims = {};

/**
 * MVNovaLighting.
 *
 * Its manager hands out the lights on the current map, each already carrying a
 * map-cell position, a radius in pixels, a tint and an alpha. `flashlight` is
 * its cone; `fire` is a point that flickers, which three.js gives for free
 * because the plugin animates the values this reads.
 */
Reactor3D.LightShims.nova = function() {
    const nova = typeof Anisoft !== "undefined" && Anisoft.Nova;
    const manager = nova && nova.LightManager;
    if (!manager || typeof manager.currentMapLights !== "function") return null;

    const tile = typeof $gameMap !== "undefined" && $gameMap.tileWidth
        ? $gameMap.tileWidth() : 48;
    const lights = [];
    for (const light of manager.currentMapLights()) {
        if (!light || light.active === false) continue;
        const at = light.position;
        if (!at) continue;

        const spot = light.type === "flashlight";
        let radius, angle;
        if (spot) {
            // A flashlight's size is neither its scale nor its bitmap alone.
            // `Sprite_Light.refresh` draws the cone at
            //
            //     scale.set(data.scale.x / bitmap.resolution)
            //
            // so what reaches the screen is the bitmap times that factor.
            // Reading `scale` on its own gave a ten-tile beam built out of the
            // 512 fallback Nova leaves in `radius` for cones; reading the
            // bitmap on its own dropped the 8x factor and gave a needle. Both
            // together are the beam the player actually sees.
            const bitmap = light.bitmap;
            const scale = light.scale && light.scale.x !== undefined
                ? light.scale.x : light.scale;
            const resolution = bitmap && bitmap.resolution ? bitmap.resolution : 1;
            const factor = (Number(scale) || 0) / resolution;
            const length = bitmap && bitmap.height ? (bitmap.height * factor) / tile : 0;
            const across = bitmap && bitmap.width ? (bitmap.width * factor) / tile : 0;
            radius = length > 0 ? length : Reactor3D.DEFAULT_CONE_LENGTH;
            angle = across > 0 && length > 0
                ? (Math.atan2(across / 2, length) * 360) / Math.PI
                : Reactor3D.DEFAULT_CONE_ANGLE;
        } else {
            // A round light's scale *is* its radius, in pixels.
            const scale = light.scale && light.scale.x !== undefined ? light.scale.x : light.scale;
            radius = (Number(scale) || 0) / tile;
        }
        if (!(radius > 0)) continue;

        lights.push({
            type: spot ? Reactor3D.LIGHT_SPOT : Reactor3D.LIGHT_POINT,
            x: at.x, y: at.y,
            radius,
            angle,
            colour: light.tint === undefined ? 0xffffff : light.tint,
            intensity: light.alpha === undefined ? 1 : light.alpha,
            // Nova's rotation is clockwise from south, which is the direction
            // a character faces; the scene's yaw is measured the same way.
            yaw: light.rotation === undefined ? 0 : (-light.rotation * 180) / Math.PI
        });
    }
    return lights;
};

/**
 * PSYCHRONIC_RaveLighting.
 *
 * A light belongs to a *character*, as a parsed config on `_lights`, and that
 * is the only place it certainly exists. The plugin also builds additive glow
 * sprites from those configs into the spriteset's `_lightContainer`, and
 * reading those instead is a mistake: they are pooled, created lazily, left
 * invisible when unused, and skipped entirely on a map whose overlay pass
 * returns early — so a fully lit map can present an empty container and Reactor
 * would find no lights at all while the plugin drew a dozen.
 *
 * The character also answers the question a sprite cannot. A sprite's x/y are
 * screen pixels, which mean nothing once the ground is projected; the character
 * knows which cell it is standing in.
 */
Reactor3D.LightShims.rave = function() {
    if (typeof $gameMap === "undefined" || !$gameMap) return null;
    const characters = Reactor3D.litCharacters();
    if (!characters.length) return null;

    const tile = $gameMap.tileWidth ? $gameMap.tileWidth() : 48;
    const on = typeof $gameSystem !== "undefined" && $gameSystem
        && typeof $gameSystem.isLightOn === "function"
        ? (id) => $gameSystem.isLightOn(id)
        : () => true;

    const lights = [];
    for (const character of characters) {
        for (const cfg of character._lights) {
            if (!cfg || !on(cfg._lightId)) continue;
            const cone = cfg._lightType === "flashlight" || cfg._lightType === "beam";
            // Each shape keeps its reach in its own field, and pulsate's radius
            // is the one it is currently at rather than the one it reaches.
            let pixels;
            if (cfg._lightType === "beam") {
                pixels = Number(cfg._beamLength) || Number(cfg._coneLengthPx) || 0;
            } else if (cone) {
                pixels = Number(cfg._coneLengthPx) || 0;
            } else if (cfg._lightType === "pulsate") {
                pixels = Math.max(Number(cfg._lightRadius) || 0,
                    Number(cfg._pulsateMaxRadius) || 0);
            } else {
                pixels = Number(cfg._lightRadius) || 0;
            }
            const radius = pixels / tile;
            if (!(radius > 0)) continue;

            const offset = Reactor3D.raveOffset(cfg);
            const width = Number(cfg._coneWidthPx) || Number(cfg._beamWidth) || 0;
            lights.push({
                type: cone ? Reactor3D.LIGHT_SPOT : Reactor3D.LIGHT_POINT,
                x: character._realX + offset.x / tile,
                y: character._realY + offset.y / tile,
                radius,
                colour: Reactor3D.parseColour(cfg._lightColor),
                intensity: 1,
                // A cone's spread is authored as a width at its far end, which
                // is the angle it subtends from where it stands.
                angle: cone && width
                    ? (Math.atan2((width / tile) / 2, radius) * 360) / Math.PI
                    : undefined,
                yaw: Reactor3D.raveYaw(cfg, character)
            });
        }
    }
    return lights;
};

/** Every character on the map that carries a RaveLighting config. */
Reactor3D.litCharacters = function() {
    const found = [];
    const consider = (character) => {
        if (character && character._lights && character._lights.length) {
            found.push(character);
        }
    };
    if (typeof $gamePlayer !== "undefined" && $gamePlayer) {
        consider($gamePlayer);
        const followers = $gamePlayer.followers && $gamePlayer.followers();
        if (followers && followers._data) followers._data.forEach(consider);
    }
    if ($gameMap.events) $gameMap.events().forEach(consider);
    if ($gameMap.vehicles) $gameMap.vehicles().forEach(consider);
    return found;
};

/** Where a light sits relative to its character, in pixels. Per shape. */
Reactor3D.raveOffset = function(cfg) {
    const at = (x, y) => ({ x: Number(x) || 0, y: Number(y) || 0 });
    switch (cfg._lightType) {
        case "fire": return at(cfg._fireOffsetX, cfg._fireOffsetY);
        case "beam": return at(cfg._beamOffsetX, cfg._beamOffsetY);
        case "pulsate": return at(cfg._pulsateOffsetX, cfg._pulsateOffsetY);
        case "light": return at(cfg._lightOffsetX, cfg._lightOffsetY);
        case "flicker": return at(cfg._flickerOffsetX, cfg._flickerOffsetY);
        // A flashlight is lifted half a tile up the sprite in 2D, which is a
        // fact about where the art's hand is and not about the ground.
        case "flashlight": return at(cfg._offsetX, cfg._offsetY);
        default: return at(cfg._offsetX, cfg._offsetY);
    }
};

/** Which way a cone points, in degrees, with south at zero. */
Reactor3D.raveYaw = function(cfg, character) {
    // A flashlight turns smoothly and can track a target, so the plugin's own
    // running angle is the truthful answer where it has one. It is measured in
    // radians clockwise from south, which is this function's own convention.
    // Both are measured clockwise from south (PIXI screen rotation), and the
    // scene's aim is anticlockwise from south (east positive: sin/cos of the
    // yaw). Negated, exactly as the nova shim negates its rotation — passed
    // through raw, west and east swap and a flashlight lights what is beside
    // it instead of what it points at.
    if (cfg._lightType === "flashlight" && cfg._smoothFlashlightAngle != null) {
        return (-Number(cfg._smoothFlashlightAngle) * 180) / Math.PI;
    }
    return -Reactor3D.facingYaw(character.direction ? character.direction() : 2);
};

/** `#rrggbb` or a number, to a number. White for anything unreadable. */
Reactor3D.parseColour = function(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value !== "string") return 0xffffff;
    const hex = value.replace("#", "").trim();
    const parsed = parseInt(hex, 16);
    return Number.isFinite(parsed) && hex.length >= 3 ? parsed : 0xffffff;
};

/**
 * Record the heading a character's model is drawn at this frame, in scene
 * radians. Facing itself is discrete, but the mesh eases between compass
 * points over about a quarter second, and anything riding the character -
 * a carried spotlight above all - should swing with the mesh rather than
 * jump ahead of it.
 */
Reactor3D.noteModelFacing = function(character, radians) {
    if (!character || !Number.isFinite(radians)) return;
    character._reactorModelYaw = radians;
    character._reactorModelYawAt = typeof Graphics !== "undefined" && Graphics.frameCount
        ? Graphics.frameCount : 0;
};

/**
 * Which way a carrier is facing, in degrees, for a light that rides it.
 * The drawn model's heading when there is one and it is being kept up to
 * date; the discrete facing otherwise, which is all a character drawn as a
 * sprite has. A stale reading is refused so a model that stopped updating
 * cannot pin a light to a heading its owner left long ago.
 */
Reactor3D.CARRIER_FACING_STALE_FRAMES = 30;

Reactor3D.carrierFacingYaw = function(carrier) {
    const stamp = carrier._reactorModelYawAt;
    if (stamp != null && carrier._reactorModelYaw != null) {
        const now = typeof Graphics !== "undefined" && Graphics.frameCount ? Graphics.frameCount : 0;
        if (now - stamp <= this.CARRIER_FACING_STALE_FRAMES) {
            // Scene yaw is anticlockwise from south; this convention is
            // clockwise. Same negation the scene's own lights use.
            return (-carrier._reactorModelYaw * 180) / Math.PI;
        }
    }
    return this.facingYaw(carrier.direction ? carrier.direction() : 2);
};

/** RPG Maker's direction numbers as a yaw in degrees: 2 is south, 8 north. */
Reactor3D.facingYaw = function(direction) {
    switch (direction) {
        case 4: return 90;      // west
        case 6: return -90;     // east
        case 8: return 180;     // north
        default: return 0;      // south, and anything unrecognised
    }
};

/**
 * Hide a lighting plugin's own 2D overlay.
 *
 * Its lightmap is a picture of light drawn over the map. With real lights in
 * the scene the two would both apply — a dark wash from the plugin and a lit
 * world underneath it — so the plugin's is put away while 3D lighting is on.
 * Hidden, never modified: turning 3D lighting off brings it straight back.
 */
Reactor3D.LightShims.nova.suppress = function(hide) {
    const nova = typeof Anisoft !== "undefined" && Anisoft.Nova;
    const container = nova && nova.lightMapContainer;
    // `renderable`, for the same reason as the rave shim below: suppression is
    // re-applied every frame, and writing `visible` every frame would overrule
    // the plugin's own reasons for hiding its lightmap rather than merely
    // adding ours.
    if (container) container.renderable = !hide;
};

/*
 * RaveLighting draws in two parts and only one of them is the lights.
 *
 * `_lightContainer` holds additive glow sprites. `_toneSprite` is the darkness:
 * a full-screen bitmap filled with the screen tone, with light-shaped holes
 * punched through it. On a night or interior map the tone is [-255,-255,-255],
 * so that sprite is opaque black over the entire screen — including over a 3D
 * ground that has already been lit for real. Hiding only the container left the
 * black wash in place, which is a 3D map that renders perfectly and cannot be
 * seen: black, with the seams of the geometry seeping through the punched holes
 * and the lights apparently floating on top of nothing.
 *
 * `renderable` rather than `visible`, and *only* `renderable`. The plugin
 * rewrites `_lightContainer.visible` from the options setting on every single
 * frame of `Spriteset_Map.update`, so a one-shot `visible = false` is undone
 * before it is ever drawn — and writing `visible` back ourselves would be worse
 * than useless, because it would overrule the player turning lighting effects
 * off. `visible` is the plugin's to own and `renderable` is nobody's; taking
 * only the second suppresses the overlay without having an opinion about the
 * first, and restoring it gives back exactly what was there.
 */
Reactor3D.LightShims.rave.suppress = function(hide) {
    const scene = typeof SceneManager !== "undefined" && SceneManager._scene;
    const spriteset = scene && scene._spriteset;
    if (!spriteset) return;
    for (const part of [spriteset._lightContainer, spriteset._toneSprite]) {
        if (part) part.renderable = !hide;
    }
};

/** Put every plugin's 2D lightmap away, or bring them all back. */
Reactor3D.suppressFlatLighting = function(hide) {
    for (const name of Object.keys(this.LightShims)) {
        const shim = this.LightShims[name];
        if (typeof shim.suppress !== "function") continue;
        try {
            shim.suppress(hide);
        } catch (error) {
            /* A plugin that has moved on is not worth a broken frame. */
        }
    }
};

/**
 * Whether this map wants its lights in three dimensions.
 *
 * Off unless asked for. A project already lit to its author's satisfaction in
 * 2D should not have that quietly replaced by something that looks different,
 * so it is opted into per map with `<3d lights>` in the note, beside the `<3d>`
 * that made it a 3D map at all.
 */
Reactor3D.wantsLights3D = function(mapData) {
    if (this.authoredLights3D(mapData)) return true;
    // An AmbientLight command on an unlit map lights it, easing from its daylight (`ambientFor`);
    // a map whose sidecar turns lighting off stays off.
    return this.isMap3D(mapData) && this.mapLightingChoice(mapData) === null && this.ambientOverrideActive();
};

/** Whether the map lights itself in three dimensions, before any AmbientLight command. */
Reactor3D.authoredLights3D = function(mapData) {
    if (!this.isMap3D(mapData)) return false;
    const said = this.mapLightingChoice(mapData);
    if (said !== null) return said;
    const meta = this.mapMeta(mapData);
    if (meta && meta["3d lights"]) return true;
    // So is a placed model whose light effect is burning right now.
    return this.hasLiveEffectLights();
};

/** Whether an AmbientLight command holds this map's ambient. */
Reactor3D.ambientOverrideActive = function() {
    const override = this.ambientOverride();
    return !!override && override.mapId === this.currentLightMapId();
};

/**
 * What the map's sidecar says about lighting: `true` or `false`, or `null`
 * when it says nothing and the note or the placed models decide. The
 * `enabled` flag is final. Otherwise placed lights opt in (an author who put
 * a lamp somewhere wants to see it lit), and so does an ambient that darkens
 * or tints: an author who set the map to night wants night. Full white
 * daylight is the unlit look and asks for nothing.
 */
Reactor3D.mapLightingChoice = function(mapData) {
    const sidecar = mapData && mapData.reactor3d;
    const lighting = sidecar && sidecar.lighting;
    if (lighting && lighting.enabled !== undefined) return !!lighting.enabled;
    if (this.readMapLights(mapData).length) return true;
    if (lighting && (lighting.ambient !== undefined || lighting.ambientColour !== undefined)) {
        // Asked every frame by both renderers: worked out again only when the values change.
        const memo = this._ambientAskMemo || (this._ambientAskMemo = { ambient: NaN, colour: NaN, asks: false });
        if (memo.ambient !== lighting.ambient || memo.colour !== lighting.ambientColour) {
            const level = lighting.ambient === undefined ? 0.25 : Number(lighting.ambient);
            const colour = this.parseColour(lighting.ambientColour === undefined ? 0xffffff : lighting.ambientColour);
            memo.ambient = lighting.ambient;
            memo.colour = lighting.ambientColour;
            memo.asks = !(level >= 1) || (colour & 0xffffff) !== 0xffffff;
        }
        if (memo.asks) return true;
    }
    return null;
};

/**
 * The map's note tags: `meta` as the game's DataManager made it, or read from
 * the note the same way when the map came without one (the editor's maps).
 */
Reactor3D.mapMeta = function(mapData) {
    if (!mapData) return null;
    if (mapData.meta) return mapData.meta;
    const note = mapData.note;
    if (typeof note !== "string" || note.indexOf("<") < 0) return null;
    const cache = this._noteMetaCache || (this._noteMetaCache = { note: null, meta: null });
    if (cache.note !== note) {
        const meta = {};
        const pattern = /<([^<>:]+)(:?)([^>]*)>/g;
        let match;
        while ((match = pattern.exec(note))) meta[match[1]] = match[2] === ":" ? match[3] : true;
        cache.note = note;
        cache.meta = meta;
    }
    return cache.meta;
};

/** How dark an unlit corner of a lit map is. */
/** A map's ambient as its sidecar writes it, before any AmbientLight command. */
Reactor3D.authoredAmbient = function(mapData) {
    const sidecar = mapData && mapData.reactor3d;
    const lighting = (sidecar && sidecar.lighting) || {};
    // With no ambient written, a lit map's dark corners are at a quarter; an unlit map is in full daylight,
    // which is where an AmbientLight command on it eases from.
    const unset = lighting.ambient === undefined;
    return {
        intensity: !unset ? lighting.ambient
            : ((this.isMap3D(mapData) ? this.authoredLights3D(mapData) : this.authoredLighting(mapData)) ? 0.25 : 1),
        // The sidecar stores "#rrggbb"; the compositors bit-shift a number.
        // Passed through raw, the string shifted as NaN and the ambient
        // multiplied the whole world by black.
        colour: this.parseColour(
            lighting.ambientColour === undefined ? 0xffffff : lighting.ambientColour)
    };
};

Reactor3D.ambientFor = function(mapData) {
    const authored = this.authoredAmbient(mapData);
    // An AmbientLight command eases the map away from what it authored.
    const override = this.ambientOverride();
    if (!override || override.mapId !== this.currentLightMapId()) return authored;
    const frame = typeof Graphics !== "undefined" && Graphics.frameCount ? Graphics.frameCount : 0;
    const t = this.overrideProgress(override, frame);
    const from = override.from || {};
    const to = override.to || {};
    const fromI = from.intensity === undefined ? authored.intensity : from.intensity;
    const toI = to.intensity === undefined ? fromI : to.intensity;
    const fromC = from.colour === undefined ? authored.colour : from.colour;
    const toC = to.colour === undefined ? fromC : to.colour;
    return {
        intensity: fromI + (toI - fromI) * t,
        colour: this.mixColour(fromC, toC, t)
    };
};

//-----------------------------------------------------------------------------
// Lighting across a border
//
// Beside a neighboring map's world (Reactor3D.Neighbors) the light of the two
// maps meets: `_seamLight` (`Neighbors.lightBlend`, set by the spriteset each
// frame) says how far toward the neighbor's the lighting stands at the
// player's place, and the ambient (the time of day) and the sun are taken
// that far toward the neighbor's own. Halfway on the border, from either side,
// so the step over it changes nothing; this map's own outside the band.

/** The ambient `ambient` of the map played, taken toward the neighbor's as far as `_seamLight` says. */
Reactor3D.seamAmbient = function(ambient, mapData) {
    const seam = this._seamLight;
    if (!ambient || !seam || !(seam.weight > 0) || seam.home !== (mapData || (typeof $dataMap !== "undefined" ? $dataMap : null))) return ambient;
    const other = this.authoredAmbient(seam.map), w = seam.weight;
    return {
        intensity: ambient.intensity + (other.intensity - ambient.intensity) * w,
        colour: this.mixColour(ambient.colour, other.colour, w)
    };
};

/** The neighbor's sun, as `{ light, ground }` (its authored light and the ground under it), or null: read once per map. */
Reactor3D.seamSunOf = function(seam) {
    const cache = this._seamSuns || (this._seamSuns = new WeakMap());
    if (cache.has(seam.map)) return cache.get(seam.map);
    const light = this.readMapLights(seam.map).find(entry => entry.type === this.LIGHT_SUN && entry.on && !entry.attach) || null;
    let found = null;
    if (light) {
        const x = Math.round(light.x), y = Math.round(light.y), N = this.Neighbors;
        const ground = N && N.within ? N.within(seam.map, seam.globals || null, () => this.surfaceHeightAt(seam.map, x, y)) : 0;
        found = { light, ground: Number.isFinite(ground) ? ground : 0 };
    }
    cache.set(seam.map, found);
    return found;
};

/**
 * The map's lights (`out`, from `nativeLights`) with its sun taken toward the
 * neighbor's as far as `_seamLight` says: its place, the ground it stands
 * over, its height, reach, colour and brightness, both at the time of day
 * `day`. A sun only one of the two maps has fades toward none. It keeps its
 * id, so its shadow row stays its own.
 */
Reactor3D.blendSeamSun = function(out, map, day) {
    const seam = this._seamLight;
    if (!seam || seam.home !== map || !(seam.weight > 0)) return out;
    const w = seam.weight, mix = (a, b) => a + (b - a) * w;
    let own = null;
    for (const light of out) if (light.type === this.LIGHT_SUN) { own = light; break; }
    const found = this.seamSunOf(seam);
    if (!own && !found) return out;
    let other = null;
    if (found) {
        const light = found.light;
        const sun = light.daylight !== "fixed" && day ? this.sunAtDaylight(light, light.color, light.intensity, day, {}) : { colour: light.color, intensity: light.intensity };
        other = { x: light.x + seam.offset.x, y: light.y + seam.offset.z, ground: found.ground, height: light.height, radius: light.radius, colour: sun.colour, intensity: sun.intensity,
            sunDir: this.sunDirection(light.yaw, light.pitch, light.daylight !== "fixed" ? day : null, light.daylight === "fixed") };
    }
    if (own && other) {
        const ground = this.surfaceHeightAt(map, Math.round(own.x), Math.round(own.y));
        own.groundY = mix(Number.isFinite(ground) ? ground : 0, other.ground);
        own.x = mix(own.x, other.x);
        own.y = mix(own.y, other.y);
        own.height = mix(own.height, other.height);
        own.radius = mix(own.radius, other.radius);
        if (own.priorityRadius !== undefined) own.priorityRadius = mix(own.priorityRadius, other.radius);
        own.colour = this.mixColour(own.colour, other.colour, w);
        own.intensity = mix(own.intensity, other.intensity);
        // The direction too, so the shadows turn across the border rather than jump at it.
        if (own.sunDir && other.sunDir) {
            const d = own.sunDir, o = other.sunDir;
            const x = mix(d[0], o[0]), y = mix(d[1], o[1]), z = mix(d[2], o[2]), l = Math.hypot(x, y, z) || 1;
            own.sunDir = [x / l, y / l, z / l];
        }
        if (own.priorityIntensity !== undefined) own.priorityIntensity = mix(own.priorityIntensity, other.intensity);
    } else if (own) {
        own.intensity *= 1 - w;
        if (own.priorityIntensity !== undefined) own.priorityIntensity *= 1 - w;
    } else {
        const light = found.light;
        out.push({
            id: "seam:" + light.id, type: light.type, x: other.x, y: other.y, groundY: other.ground, height: other.height,
            radius: other.radius, colour: other.colour, intensity: other.intensity * w,
            priorityRadius: other.radius, priorityIntensity: other.intensity * w,
            angle: light.angle, width: light.width, yaw: -light.yaw, pitch: light.pitch, occlude: light.occlude,
            shadow: light.shadow, body: light.body, haze: light.haze, baseRadius: undefined, sunDir: other.sunDir
        });
    }
    return out;
};

/** Display-space ambient tint for the flat multiply overlay. */
Reactor3D.flatAmbientTint = function(ambient) {
    const level = Math.max(0, Number(ambient.intensity) || 0);
    const channel = shift => {
        const linear = Math.min(1, ((ambient.colour >> shift) & 255) / 255 * level);
        const display = linear <= 0.0031308 ? linear * 12.92 : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055;
        return Math.round(display * 255);
    };
    return (channel(16) << 16) | (channel(8) << 8) | channel(0);
};

/**
 * Collect this frame's lights from whichever lighting plugin is present.
 *
 * Each shim is tried and each may fail without taking the frame with it: a
 * plugin can be updated underneath this at any time, and a 3D map going black
 * because a shim threw would be a poor trade for lighting.
 */
Reactor3D.collectLights = function() {
    const found = [];
    // The map's own lights first: native, no plugin involved.
    try {
        const native = this.nativeLights();
        for (let i = 0; i < native.length; i++) found.push(native[i]);
    } catch (error) {
        if (!this._nativeWarned) {
            this._nativeWarned = true;
            console.warn("Reactor3D: the map's native lights failed to resolve.", error);
        }
    }
    // Then the lights placed models carry as effects, at their anchors.
    try {
        const carried = this.modelEffectLights();
        for (let i = 0; i < carried.length; i++) found.push(carried[i]);
    } catch (error) {
        if (!this._effectLightWarned) {
            this._effectLightWarned = true;
            console.warn("Reactor3D: a model's light effects failed to resolve.", error);
        }
    }
    // (Read in place, with no list of the names made each frame.)
    for (const name in this.LightShims) {
        if (!Object.prototype.hasOwnProperty.call(this.LightShims, name)) continue;
        try {
            const lights = this.LightShims[name]();
            if (lights && lights.length) for (let i = 0; i < lights.length; i++) found.push(lights[i]);
        } catch (error) {
            if (!this._shimWarned) this._shimWarned = {};
            if (!this._shimWarned[name]) {
                this._shimWarned[name] = true;
                console.warn(`Reactor3D: the ${name} lighting shim failed; `
                    + "its lights will not be in 3D.", error);
            }
        }
    }
    return found;
};

//-----------------------------------------------------------------------------
// Native lights
//
// The lights a map carries itself: placed visually in the editor, stored in
// the map's sidecar as `reactor3d.lights`, and fed to the same compositor the
// plugin shims feed — but first-class. No plugin, no note tags, one schema
// driving the 2D and 3D renderers both.
//
// An authored light:
//   { id, type: "point"|"spot", x, y,      // fractional tiles (offsets when attached)
//     height,                              // tiles off the ground
//     yaw,                                 // degrees clockwise from south (facingYaw's convention)
//     radius,                              // reach in tiles, for both shapes
//     angle,                               // spot spread in degrees
//     color, intensity, occlude, on, tag,
//     attach: null | { event: id } | { player: true },
//     followFacing,                        // attached cones aim where the carrier looks
//                                          // (yaw is then an offset); false keeps a bearing
//     body,                                // draw the source as a glowing shape in the
//                                          // world; defaults off for an attached light
//     flicker: 0..1,                       // candle jitter on intensity
//     pulse: { min, max, period } }        // radius breathing, period in frames

Reactor3D.readMapLights = function(mapData) {
    const sidecar = mapData && mapData.reactor3d;
    const raw = sidecar && Array.isArray(sidecar.lights) ? sidecar.lights : null;
    if (!raw || !raw.length) return [];
    if (this._nativeNorm && this._nativeNorm.source === raw) return this._nativeNorm.list;
    const number = (value, fallback, min, max) => {
        const n = Number(value);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    };
    const list = [];
    for (let i = 0; i < raw.length; i++) {
        const entry = raw[i];
        if (!entry || typeof entry !== "object") continue;
        list.push({
            id: entry.id ? String(entry.id) : "light" + (i + 1),
            type: entry.type === "spot" ? this.LIGHT_SPOT
                : entry.type === "beam" ? this.LIGHT_BEAM
                    : entry.type === "sun" ? this.LIGHT_SUN : this.LIGHT_POINT,
            x: number(entry.x, 0, -10000, 10000),
            y: number(entry.y, 0, -10000, 10000),
            height: number(entry.height, 0, 0, 512),
            yaw: number(entry.yaw, 0, -100000, 100000),
            // Degrees above level: a spot on a ceiling aims down at -90.
            pitch: number(entry.pitch, 0, -90, 90),
            radius: number(entry.radius,
                entry.type === "spot" ? this.DEFAULT_CONE_LENGTH
                    : entry.type === "beam" ? this.DEFAULT_BEAM_LENGTH : 3, 0.1, entry.type === "sun" ? 2000 : 200),
            angle: number(entry.angle, this.DEFAULT_CONE_ANGLE, 1, 179),
            // A beam's thickness in tiles; a cone and a sphere carry it unused.
            width: number(entry.width, this.DEFAULT_BEAM_WIDTH, 0.005, 5),
            color: this.parseColour(entry.color !== undefined ? entry.color : entry.colour),
            intensity: number(entry.intensity, 1, 0, 4),
            occlude: entry.occlude !== false,
            shadow: entry.shadow !== false,
            // A sun follows the map's time of day (its ambient) unless fixed.
            daylight: entry.daylight === "fixed" ? "fixed" : "auto",
            on: entry.on !== false,
            tag: entry.tag ? String(entry.tag) : "",
            // The tag as the commands' stores key it, made once (read for every light every frame).
            tagKey: entry.tag ? "#" + String(entry.tag) : "",
            attach: entry.attach && typeof entry.attach === "object"
                ? (entry.attach.player ? { player: true }
                    : Number(entry.attach.event) > 0
                        ? { event: Math.floor(Number(entry.attach.event)) } : null)
                : null,
            // A spot riding a character aims where that character is facing
            // unless it says otherwise, its own yaw read as an offset from
            // that. Off, it keeps a fixed compass bearing while it travels.
            followFacing: entry.followFacing !== false,
            // Whether the source is drawn as a glowing body in the world.
            // A lamp on a wall should be visible; a torch carried by a
            // character should not, because the character is what you are
            // meant to see holding it — drawn anyway it is a bright blob
            // sitting on the floor at their feet, which is what the Demo's
            // torch looked like. So an attached light defaults to no body
            // and anything standing on its own defaults to having one.
            body: entry.body !== undefined
                ? !!entry.body
                : !(entry.attach && typeof entry.attach === "object"
                    && (entry.attach.player || Number(entry.attach.event) > 0)),
            // How strongly its glow hangs in the air, apart from how brightly it lights things.
            haze: number(entry.haze, 1, 0, 4),
            flicker: number(entry.flicker, 0, 0, 1),
            pulse: entry.pulse && typeof entry.pulse === "object" ? {
                min: number(entry.pulse.min, 0.6, 0, 10),
                max: number(entry.pulse.max, 1, 0, 10),
                period: number(entry.pulse.period, 90, 2, 100000)
            } : null
        });
    }
    this._nativeNorm = { source: raw, list };
    return list;
};

/**
 * Whether this map has native lighting at all, in either renderer.
 *
 * The sidecar's word is final when it says anything; otherwise placed lights
 * or a darkened or tinted ambient mean yes (`mapLightingChoice`), and the map
 * notes can ask for it by hand.
 */
Reactor3D.lightingEnabled = function(mapData) {
    if (this.authoredLighting(mapData)) return true;
    // As in 3D (wantsLights3D): an AmbientLight command lights an unlit map.
    return this.mapLightingChoice(mapData) === null && this.ambientOverrideActive();
};

/** Whether the map lights itself, before any AmbientLight command. */
Reactor3D.authoredLighting = function(mapData) {
    const said = this.mapLightingChoice(mapData);
    if (said !== null) return said;
    const meta = this.mapMeta(mapData);
    return !!(meta && (meta["3d lights"] || meta.lighting)) || this.hasLiveEffectLights();
};

/**
 * Runtime on/off overrides, carried on Game_Map so a save keeps them.
 * Stored sparsely — only lights a command has touched appear here. Keys are
 * a light's id, or "#tag" to speak to every light sharing a tag, held in one
 * record per map id: every map numbers its lights light1, light2, …, so a
 * state must not reach the light of the same name on another map.
 *
 * A save from before the states were kept per map holds them flat (key to
 * true or false) with nothing to say which map each was made on. Those are
 * not read, and are taken out when the next state is written.
 */
Reactor3D.setLightOn = function(key, on) {
    if (typeof $gameMap === "undefined" || !$gameMap || !key) return;
    if (!$gameMap._reactorLightStates) $gameMap._reactorLightStates = {};
    const all = $gameMap._reactorLightStates;
    for (const name of Object.keys(all)) {
        if (!all[name] || typeof all[name] !== "object") delete all[name];
    }
    const mapId = this.currentLightMapId();
    if (!all[mapId]) all[mapId] = {};
    all[mapId][String(key)] = !!on;
    // The last command wins: a tag switched after one of its lights was switched by name takes that
    // light with it, where the light kept its own state and stayed deaf to its tag.
    if (String(key).charAt(0) === "#") {
        for (const light of this.lightsTargeted(key)) delete all[mapId][light.id];
    }
};

/**
 * Runtime overrides from the TransformLight and AmbientLight commands: a
 * light (by id or "#tag") or the map's ambient eased from where it was to
 * where the command sent it. Carried on Game_Map as plain objects so a save
 * keeps a half-finished ease; stamped with the map they were made on, so a
 * block from another map is ignored rather than applied to a light that
 * happens to share the id.
 */
Reactor3D.LIGHT_OVERRIDE_FIELDS = ["x", "y", "height", "yaw", "pitch", "radius", "angle", "width", "intensity", "color"];

Reactor3D.currentLightMapId = function() {
    return typeof $gameMap !== "undefined" && $gameMap && $gameMap.mapId ? $gameMap.mapId() : 0;
};

/**
 * This map's light overrides. Kept per map (`_reactorLightOverridesByMap[mapId]`), as the lights' on and off
 * states are: one set for the whole game lost a lamp dimmed in the castle once another map moved its own light1,
 * and every map numbers its lights from light1 (audit, 2026-12-06). A save from before, with one flat set, has
 * each record filed under the map it was stamped with.
 */
Reactor3D.currentLightOverrides = function() {
    if (typeof $gameMap === "undefined" || !$gameMap) return null;
    const all = this.lightOverrideStore();
    const mapId = this.currentLightMapId();
    if (!all[mapId]) all[mapId] = {};
    return all[mapId];
};

Reactor3D.lightOverrideStore = function() {
    if (!$gameMap._reactorLightOverridesByMap) $gameMap._reactorLightOverridesByMap = {};
    const all = $gameMap._reactorLightOverridesByMap, flat = $gameMap._reactorLightOverrides;
    if (flat && typeof flat === "object") {
        for (const key of Object.keys(flat)) {
            const record = flat[key], mapId = record && record.mapId;
            if (!mapId) continue;
            if (!all[mapId]) all[mapId] = {};
            if (!all[mapId][key]) all[mapId][key] = record;
        }
        delete $gameMap._reactorLightOverrides;
    }
    const ambient = $gameMap._reactorAmbientOverride;
    if (ambient && typeof ambient === "object") {
        if (!$gameMap._reactorAmbientByMap) $gameMap._reactorAmbientByMap = {};
        if (ambient.mapId && !$gameMap._reactorAmbientByMap[ambient.mapId]) $gameMap._reactorAmbientByMap[ambient.mapId] = ambient;
        delete $gameMap._reactorAmbientOverride;
    }
    return all;
};

/** This map's AmbientLight command (kept per map, as the light overrides are), or null. */
Reactor3D.ambientOverride = function() {
    if (typeof $gameMap === "undefined" || !$gameMap) return null;
    this.lightOverrideStore();
    const record = $gameMap._reactorAmbientByMap && $gameMap._reactorAmbientByMap[this.currentLightMapId()];
    return record && typeof record === "object" ? record : null;
};

Reactor3D.overrideProgress = function(block, frame) {
    if (!block) return 1;
    const duration = Number(block.duration) || 0;
    if (duration <= 0) return 1;
    return Math.max(0, Math.min(1, (frame - (Number(block.start) || 0)) / duration));
};

Reactor3D.mixColour = function(a, b, t) {
    if (t >= 1) return b;
    if (t <= 0) return a;
    const ch = shift => {
        const from = (a >> shift) & 255;
        const to = (b >> shift) & 255;
        return Math.round(from + (to - from) * t) & 255;
    };
    return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};

/** The override block a light reads: its own id first, then its tag's. */
Reactor3D.lightOverrideFor = function(light) {
    const overrides = this.currentLightOverrides();
    if (!overrides) return null;
    const mapId = this.currentLightMapId();
    const own = overrides[light.id];
    const tagged = light.tag ? overrides[light.tagKey || "#" + light.tag] : null;
    const ownOk = own && own.mapId === mapId ? own : null;
    const tagOk = tagged && tagged.mapId === mapId ? tagged : null;
    if (!ownOk && !tagOk) return null;
    return { own: ownOk, tag: tagOk };
};

/**
 * A light's overridden fields at this frame, eased; fields no command has
 * touched are absent. Colour eases per channel.
 */
Reactor3D.NO_LIVE_VALUES = Object.freeze({});
Reactor3D.liveLightValues = function(light, frame) {
    const blocks = this.lightOverrideFor(light);
    // (One kept empty record for a light no command has touched: most lights, every frame.)
    if (!blocks) return this.NO_LIVE_VALUES;
    const out = {};
    // The tag's values first, then the light's own on top: id wins per field.
    for (const block of [blocks.tag, blocks.own]) {
        if (!block) continue;
        const t = this.overrideProgress(block, frame);
        const from = block.from || {};
        const to = block.to || {};
        for (const key of this.LIGHT_OVERRIDE_FIELDS) {
            if (to[key] === undefined) continue;
            const start = from[key] === undefined ? light[key] : from[key];
            out[key] = key === "color"
                ? this.mixColour(start, to[key], t)
                : start + (to[key] - start) * t;
        }
    }
    return out;
};

/** Every authored light a command target names: one id, or all of a tag. */
Reactor3D.lightsTargeted = function(target) {
    const key = String(target || "").trim();
    if (!key) return [];
    const map = typeof $dataMap !== "undefined" ? $dataMap : null;
    const authored = this.readMapLights(map);
    if (key.charAt(0) === "#") {
        const tag = key.slice(1);
        return authored.filter(light => light.tag === tag);
    }
    return authored.filter(light => light.id === key);
};

/** Turn a light, or every light of a tag, on, off or over. */
Reactor3D.switchLight = function(target, state) {
    const key = String(target || "").trim();
    if (!key) return;
    const mode = String(state || "on").toLowerCase();
    if (mode === "toggle") {
        const first = this.lightsTargeted(key)[0];
        this.setLightOn(key, first ? !this.lightIsOn(first) : true);
        return;
    }
    this.setLightOn(key, mode !== "off");
};

/**
 * Ease a light, or every light of a tag, to new values over `duration`
 * frames. `values` holds any of LIGHT_OVERRIDE_FIELDS; a field left out is
 * left alone. Colour may be "#rrggbb" or a number. `values === null`
 * clears the target's overrides.
 */
Reactor3D.transformLight = function(target, values, duration) {
    const key = String(target || "").trim();
    const overrides = this.currentLightOverrides();
    if (!key || !overrides) return;
    if (values === null) {
        delete overrides[key];
        return;
    }
    const frame = typeof Graphics !== "undefined" && Graphics.frameCount ? Graphics.frameCount : 0;
    const previous = overrides[key] && overrides[key].mapId === this.currentLightMapId() ? overrides[key] : null;
    const byId = key.charAt(0) !== "#";
    const sample = byId ? this.lightsTargeted(key)[0] || null : null;
    const live = sample ? this.liveLightValues(sample, frame) : null;
    const from = {};
    const to = {};
    for (const field of this.LIGHT_OVERRIDE_FIELDS) {
        if (!values || values[field] === undefined || values[field] === null || values[field] === "") continue;
        const value = field === "color" ? this.parseColour(values[field]) : Number(values[field]);
        if (field !== "color" && !Number.isFinite(value)) continue;
        to[field] = value;
        // Where the ease starts. One light: exactly what it shows now, its
        // tag's override included. A tag: wherever this tag's previous ease
        // had reached, so a re-aimed ease continues rather than snaps; a
        // field no previous ease touched starts from each light's own
        // authored value, which `liveLightValues` reads when `from` is absent.
        if (live && live[field] !== undefined) {
            from[field] = live[field];
        } else if (previous && previous.to && previous.to[field] !== undefined) {
            const t = this.overrideProgress(previous, frame);
            const start = previous.from && previous.from[field] !== undefined ? previous.from[field] : undefined;
            if (start !== undefined) {
                from[field] = field === "color"
                    ? this.mixColour(start, previous.to[field], t)
                    : start + (previous.to[field] - start) * t;
            } else if (t >= 1) {
                from[field] = previous.to[field];
            }
        }
    }
    if (!Object.keys(to).length) return;
    // A field this command leaves out is left alone, and that includes what an earlier command set it
    // to: it goes on from where it has got to towards the same value, rather than back to the map's own.
    if (previous && previous.to) {
        const t = this.overrideProgress(previous, frame);
        for (const field of this.LIGHT_OVERRIDE_FIELDS) {
            if (to[field] !== undefined || previous.to[field] === undefined) continue;
            to[field] = previous.to[field];
            const start = previous.from && previous.from[field] !== undefined ? previous.from[field] : undefined;
            if (live && live[field] !== undefined) from[field] = live[field];
            else if (t >= 1) from[field] = previous.to[field];
            else if (start !== undefined) {
                from[field] = field === "color"
                    ? this.mixColour(start, previous.to[field], t)
                    : start + (previous.to[field] - start) * t;
            }
        }
    }
    overrides[key] = {
        mapId: this.currentLightMapId(),
        from, to, start: frame,
        duration: Math.max(0, Math.round(Number(duration) || 0))
    };
};

/** Ease the map's ambient light to a new level and colour; `values === null` restores the authored ambient. */
Reactor3D.setMapAmbient = function(values, duration) {
    if (typeof $gameMap === "undefined" || !$gameMap) return;
    this.lightOverrideStore();
    if (!$gameMap._reactorAmbientByMap) $gameMap._reactorAmbientByMap = {};
    if (values === null) {
        delete $gameMap._reactorAmbientByMap[this.currentLightMapId()];
        return;
    }
    const map = typeof $dataMap !== "undefined" ? $dataMap : null;
    const current = this.ambientFor(map);
    const frame = typeof Graphics !== "undefined" && Graphics.frameCount ? Graphics.frameCount : 0;
    const to = {};
    if (values && values.intensity !== undefined && values.intensity !== null && values.intensity !== "") {
        const n = Number(values.intensity);
        if (Number.isFinite(n)) to.intensity = Math.max(0, Math.min(1, n));
    }
    if (values && values.color !== undefined && values.color !== null && values.color !== "") {
        to.colour = this.parseColour(values.color);
    }
    if (!Object.keys(to).length) return;
    $gameMap._reactorAmbientByMap[this.currentLightMapId()] = {
        mapId: this.currentLightMapId(),
        from: { intensity: current.intensity, colour: current.colour },
        to, start: frame,
        duration: Math.max(0, Math.round(Number(duration) || 0))
    };
};

Reactor3D.lightIsOn = function(light) {
    const all = typeof $gameMap !== "undefined" && $gameMap
        && $gameMap._reactorLightStates;
    // This map's record only; a flat state from an older save is not an object and is passed over.
    const states = all ? all[this.currentLightMapId()] : null;
    if (states && typeof states === "object") {
        if (states[light.id] !== undefined) return states[light.id];
        const tagKey = light.tag ? light.tagKey || "#" + light.tag : "";
        if (tagKey && states[tagKey] !== undefined) return states[tagKey];
    }
    return light.on;
};

/**
 * A light's pulse and flicker for one frame: arithmetic on the frame
 * counter, deterministic, so a save replays identically and both the map's
 * lights and a model's anchored lights breathe the same way. Two
 * incommensurate sines beat irregularly enough to read as flame without a
 * random source. Returns the radius and intensity to draw.
 */
Reactor3D.animateLight = function(spec, frame, seedIndex, radius, intensity) {
    const scratch = this._animateLightScratch || (this._animateLightScratch = { radius: 0, intensity: 0 });
    if (spec.pulse) {
        const t = (frame % spec.pulse.period) / spec.pulse.period;
        const breathe = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
        radius *= spec.pulse.min + (spec.pulse.max - spec.pulse.min) * breathe;
    }
    // Flicker changes the light, not who owns a cached shadow row. Keep the
    // pre-flicker values for ranking; deliberate fades/pulses still apply.
    scratch.priorityRadius = radius;
    scratch.priorityIntensity = intensity;
    if (spec.flicker) {
        const seed = (seedIndex || 0) * 13.7;
        const jitter = Math.sin(frame * 0.31 + seed) * Math.sin(frame * 0.127 + seed * 1.7);
        intensity *= 1 - spec.flicker * (0.25 + 0.25 * jitter);
        radius *= 1 - spec.flicker * 0.06 * jitter;
    }
    scratch.radius = radius;
    scratch.intensity = intensity;
    return scratch;
};

/**
 * This frame's native lights, resolved into the compositor's shape.
 *
 * Animation is arithmetic on the frame counter — deterministic, allocation-
 * light, identical in both renderers. A light attached to an event or the
 * player rides its carrier, its x/y read as offsets in tiles. Yaw flips sign
 * on the way out because the scene aims anticlockwise from south while the
 * schema (and the screen) run clockwise — the same flip the shims make.
 */
Reactor3D.nativeLights = function(mapData) {
    const map = mapData || (typeof $dataMap !== "undefined" ? $dataMap : null);
    const authored = this.readMapLights(map);
    if (!authored.length && !(this._seamLight && this._seamLight.home === map)) return [];
    const out = [];
    const frame = typeof Graphics !== "undefined" && Graphics.frameCount
        ? Graphics.frameCount : 0;
    for (let i = 0; i < authored.length; i++) {
        const light = authored[i];
        if (!this.lightIsOn(light)) continue;
        let x = light.x;
        let y = light.y;
        // Extra yaw from the carrier this light rides, if it rides one, and the height it is carried at.
        let facing = 0, groundY;
        if (light.attach) {
            let carrier = null;
            if (light.attach.player) {
                carrier = typeof $gamePlayer !== "undefined" ? $gamePlayer : null;
            } else if (typeof $gameMap !== "undefined" && $gameMap && $gameMap.event) {
                carrier = $gameMap.event(light.attach.event);
            }
            if (!carrier) continue;
            // Offset 0,0 is the carrier's own place: the middle of its tile. The flat renderer draws a
            // light at its position, so there that is half a tile in on each axis. The 3D world stands a
            // light at x + 0.5, y + 1 of its position and a character at the middle of its tile, so there
            // it is the tile's own x and half a tile north: the flat half added to both put a torch half
            // a tile east and a whole tile south of whoever carried it.
            const world = !!this.shouldRender3D && this.shouldRender3D(map);
            x += carrier._realX + (world ? 0 : 0.5);
            y += carrier._realY + (world ? -0.5 : 0.5);
            // Its height is counted from where the carrier is drawn: up a ladder, on a roof or in a jump, not
            // the ground of the cell it is over (owner, 2026-12-16: the Reactor room's torch stayed at the foot
            // of the ladder while the player climbed).
            if (world && this.standingPlaceFor) groundY = this.standingPlaceFor(carrier, this._carrierStand || (this._carrierStand = {})).height;
            // A cone carried by a character points where that character is
            // looking. Attachment moved the light and stopped there, so a
            // torch on the player lit one fixed compass bearing however they
            // turned — a wedge on the floor that swung with nothing. The
            // authored yaw stays meaningful as an offset from the carrier's
            // facing (90 for a lamp held out to the left), and a light that
            // genuinely wants a fixed bearing while it travels sets
            // `followFacing: false`. Only cones care: a point light has no
            // direction to get wrong.
            if (this.lightIsAimed(light) && light.followFacing && carrier.direction) {
                facing = this.carrierFacingYaw(carrier);
            }
        }
        // An event command may have moved, turned, resized or recoloured
        // the light since it was authored; the override eases in over its
        // duration and the flicker and pulse ride on top of the result.
        const live = this.liveLightValues(light, frame);
        if (live.x !== undefined) x = live.x + (x - light.x);
        if (live.y !== undefined) y = live.y + (y - light.y);
        const height = live.height !== undefined ? live.height : light.height;
        const yaw = live.yaw !== undefined ? live.yaw : light.yaw;
        const pitch = live.pitch !== undefined ? live.pitch : light.pitch;
        const angle = live.angle !== undefined ? live.angle : light.angle;
        const width = live.width !== undefined ? live.width : light.width;
        const colour = live.color !== undefined ? live.color : light.color;
        let radius = live.radius !== undefined ? live.radius : light.radius;
        let intensity = live.intensity !== undefined ? live.intensity : light.intensity;
        // A pulse breathes the radius on a fixed cycle; the light volume keeps
        // the distance field and applies this frame's radius (baseRadius).
        const baseRadius = light.pulse ? radius : undefined;
        const maxRadius = light.pulse ? radius * Math.max(1, light.pulse.max || 1) * (1 + (light.flicker ? light.flicker * 0.06 : 0)) : undefined;
        const animated = this.animateLight(light, frame, i, radius, intensity);
        radius = animated.radius;
        intensity = animated.intensity;
        // A sun at the map's time of day (the flicker's base scaled alike, so it reads as no flicker).
        let lit = colour, priorityIntensity = animated.priorityIntensity, sunDir;
        if (light.type === this.LIGHT_SUN) {
            const fixed = light.daylight === "fixed";
            const day = fixed ? null : this.daylight(this.seamAmbient(this.ambientFor(map), map));
            if (!fixed) {
                const sun = this.sunAtDaylight(light, colour, intensity, day, this._sunScratch || (this._sunScratch = {}));
                lit = sun.colour; intensity = sun.intensity;
                if (priorityIntensity !== undefined) priorityIntensity *= day.sun;
            }
            sunDir = this.sunDirection(yaw, pitch, day, fixed);
        }
        out.push({
            id: light.id, type: light.type, x: x, y: y, height: height, groundY: groundY,
            radius: radius, colour: lit, intensity: intensity,
            priorityRadius: animated.priorityRadius, priorityIntensity: priorityIntensity,
            angle: angle, width: width, yaw: -(yaw + facing), pitch: pitch, occlude: light.occlude,
            shadow: light.shadow, body: light.body, haze: light.haze, baseRadius: baseRadius, maxRadius: maxRadius,
            attached: !!light.attach, sunDir
        });
    }
    // Beside a neighboring map's world the sun stands toward that map's own (`blendSeamSun`).
    const seam = this._seamLight;
    if (seam && seam.home === map && seam.weight > 0) this.blendSeamSun(out, map, this.daylight(this.seamAmbient(this.ambientFor(map), map)));
    return out;
};

//-----------------------------------------------------------------------------
// Light volume
//
// Lights that hold still are baked once into a 3D texture over the map and
// read back with one lookup, instead of being worked out again for every
// pixel of every frame; only lights that move stay in the per-pixel loop.
// The volume path lights by world position alone (no normals, no view), so a
// light's contribution to a point is a pure field of the point and can be
// kept. A flickering light keeps its shape and only its brightness changes,
// so it is baked unlit into one of four channels of a second volume and its
// colour times this frame's flicker is applied per pixel. A light is cached
// once its settings and its static shadow row have held for STABLE_FRAMES;
// a moving, pulsing, carried or beam light, or one with a moving-caster
// shadow row (the party's shadows), stays live and sharp. Shadows baked into
// the volume are as soft as its voxels (half a tile): approved as a trade.
//
// The bake runs on the GPU a few layers a frame into a back buffer and
// swaps in when whole; while a cached light changes, the volume is set
// aside (everything live) until the new one is ready.
Reactor3D.LightVolume = {
    enabled: true,
    VOXEL: 0.5,
    BELOW: 4,
    HEIGHT: 32,
    MAX_SIDE: 128,
    /**
     * How far, in tiles, the focus may stray from where the volume was
     * centred before it is laid again round it. It was laid again for every
     * tile walked (its key held its corner): a walk through North Haven
     * rebaked it without end, 24 draws a frame, and each rebake made three
     * new 8 MB targets and threw three away. The grid is the world's, so
     * holding it still shifts no sample. 0 follows tile by tile, as before.
     */
    REGION_STEP: 8,
    /** On weak GPUs, reuse the baked static light volume until focus moves this many tiles; 0 uses REGION_STEP. */
    REGION_STEP_WEAK: 16,
    STABLE_FRAMES: 30,
    LAYERS_PER_FRAME: 8,
    FLICKER_SLOTS: 4,
    // Pulsing point lights: the volume keeps each one's distance, and the
    // pixel applies this frame's radius with the loop's own falloff.
    PULSE_SLOTS: 4,
    // How far a lookup steps off the surface toward the viewer, so it reads
    // the air in front of a wall or prop and not its shadowed inside.
    OFFSET: 0.35,
    _records: new Map(),
    _front: null,
    _back: null,
    _frame: 0,
    _scene: null,
    _generation: -1,

    /** Skip unused flicker/pulse 3D texture fetches when the baked volume has no lights in those channels. */
    SKIP_EMPTY_CHANNELS: true,
    uniforms() {
        const u = Reactor3D.lightUniforms();
        if (!u.rrVolumeOn) {
            u.rrVolumeOn = { value: 0 };
            u.rrVolumeMask = { value: 3 };
            u.rrVolumeStatic = { value: null };
            u.rrVolumeFlicker = { value: null };
            u.rrVolumeOrigin = { value: new Float32Array(3) };
            u.rrVolumeInvSize = { value: new Float32Array([1, 1, 1]) };
            u.rrVolumeOffset = { value: this.OFFSET };
            u.rrVolumeFlickerColor = { value: new Float32Array(3 * this.FLICKER_SLOTS) };
            u.rrVolumePulse = { value: null };
            u.rrVolumePulseColor = { value: new Float32Array(3 * this.PULSE_SLOTS) };
            u.rrVolumePulseRadius = { value: new Float32Array(this.PULSE_SLOTS) };
            u.rrLightCached = { value: 0 };
            u.rrDynOn = { value: 0 };
            u.rrDynAtlas = { value: null };
            u.rrDynOrigin = { value: new Float32Array(3) };
            u.rrDynCells = { value: new Float32Array([1, 1, 1]) };
            u.rrDynTiles = { value: new Float32Array([1, 1]) };
            u.rrDynVoxel = { value: this.VOXEL };
            u.rrLightDynamic = { value: 0 };
            u.rrLightAll = { value: 0 };
            u.rrDynAtlasSize = { value: new Float32Array([1, 1]) };
            // Glowing water where the volume does not hold its light (WaterLight.loadFar): the water's picture,
            // the map's size and the reach over and under, the box the volume holds it whole in, and the tiles
            // it fades over past that box (0: no water glows).
            u.rrWaterFar = { value: null };
            u.rrWaterFarMap = { value: new Float32Array(4) };
            u.rrWaterFarBox = { value: new Float32Array(4) };
            u.rrWaterFarEdge = { value: 0 };
            // How much of that water's light a surface takes as a sheen in the water's own colour (WaterLight.SHEEN).
            u.rrWaterSheen = { value: 0 };
        }
        return u;
    },

    /** The GLSL the light loop gains: read the volume, drop the cached lights from the loop. */
    glsl(source) {
        const slots = this.FLICKER_SLOTS;
        const flick = [];
        for (let k = 0; k < slots; k++) flick.push("rrVolumeFlickerColor[" + k + "] * rrVF[" + k + "]");
        const pulse = [];
        for (let k = 0; k < this.PULSE_SLOTS; k++) pulse.push("\t\t\t{ float rrPF = max(0.0, 1.0 - rrVP[" + k + "] / max(rrVolumePulseRadius[" + k + "], 0.001)); sum += rrVolumePulseColor[" + k + "] * rrPF * rrPF; }\n");
        return source
            .replace("uniform uint rrLightGridSpill;", "uniform uint rrLightGridSpill;\n"
                + "uniform int rrVolumeOn;\nuniform int rrVolumeMask;\nuniform highp sampler3D rrVolumeStatic;\nuniform highp sampler3D rrVolumeFlicker;\n"
                + "uniform vec3 rrVolumeOrigin;\nuniform vec3 rrVolumeInvSize;\nuniform float rrVolumeOffset;\n"
                + "uniform vec3 rrVolumeFlickerColor[" + slots + "];\nuniform uint rrLightCached;\nuniform uint rrLightAll;\n"
                + "uniform highp sampler3D rrVolumePulse;\nuniform vec3 rrVolumePulseColor[" + this.PULSE_SLOTS + "];\nuniform float rrVolumePulseRadius[" + this.PULSE_SLOTS + "];\n"
                + "uniform int rrDynOn;\nuniform highp sampler2D rrDynAtlas;\nuniform vec3 rrDynOrigin;\nuniform vec3 rrDynCells;\nuniform vec2 rrDynTiles;\nuniform float rrDynVoxel;\nuniform uint rrLightDynamic;\n"
                + "uniform vec2 rrDynAtlasSize;\n"
                + "uniform highp sampler2D rrWaterFar;\nuniform vec4 rrWaterFarMap;\nuniform vec4 rrWaterFarBox;\nuniform float rrWaterFarEdge;\nuniform float rrWaterSheen;\n"
                // What the light came to at the last point asked, and the glowing water's part of it, for the
                // sheen a surface takes of that water's light (WaterLight.SHEEN_GLSL).
                + "vec3 rrLitBy = vec3(1.0);\nvec3 rrWaterShone = vec3(0.0);")
            .replace("\treturn sum;\n}", "\trrLitBy = sum;\n\treturn sum;\n}")
            .replace("vec3 sum = rrAmbient;\n", "vec3 sum = rrAmbient;\n"
                // Derivatives before any branch; the face's normal, turned to the eye (shared with rrSunNormal).
                + "\tvec3 rrVN = cross(dFdx(p), dFdy(p));\n")
            .replace("\trrSunNormal = cross(dFdx(p), dFdy(p));", "\trrSunNormal = rrVN;")
            .replace("if (!grid && rrLightGridEnabled != 0) { grid = true; mask = rrLightGridSpill; }\n",
                "if (!grid && rrLightGridEnabled != 0) { grid = true; mask = rrLightGridSpill; }\n"
                + "\tvec3 rrVP0 = p;\n"
                + "\tif (rrVolumeOn != 0 || rrWaterFarEdge > 0.0 || rrDynOn != 0) {\n"
                + "\t\tfloat rrVL = length(rrVN);\n"
                + "\t\tvec3 rrVNn = rrVL > 0.0 ? rrVN / rrVL : vec3(0.0);\n"
                + "\t\tif (dot(rrVNn, cameraPosition - p) < 0.0) rrVNn = -rrVNn;\n"
                + "\t\trrVP0 = p + rrVNn * rrVolumeOffset;\n"
                + "\t}\n"
                + "\tbool rrInVol = false;\n"
                + "\tif (rrVolumeOn != 0) {\n"
                + "\t\tvec3 rrQ = (rrVP0 - rrVolumeOrigin) * rrVolumeInvSize;\n"
                + "\t\tif (all(greaterThanEqual(rrQ, vec3(0.0))) && all(lessThanEqual(rrQ, vec3(1.0)))) {\n"
                + "\t\t\trrInVol = true;\n"
                + "\t\t\tsum += texture(rrVolumeStatic, rrQ).rgb;\n"
                + "\t\t\tif ((rrVolumeMask & 1) != 0) {\n"
                + "\t\t\t\tvec4 rrVF = texture(rrVolumeFlicker, rrQ);\n"
                + "\t\t\t\tsum += " + flick.join(" + ") + ";\n"
                + "\t\t\t}\n"
                + "\t\t\tif ((rrVolumeMask & 2) != 0) {\n"
                + "\t\t\t\tvec4 rrVP = texture(rrVolumePulse, rrQ);\n"
                + pulse.join("")
                + "\t\t\t}\n"
                + "\t\t\tif (grid) mask &= ~rrLightCached; else { grid = true; mask = rrLightAll & ~rrLightCached; }\n"
                + "\t\t}\n"
                + "\t}\n"
                // Glowing water's light where the volume does not hold it: past the volume's box on a map
                // larger than it (the far banks of a lake), over or under it, or with the volume set aside.
                // The volume's share (as its bake faded it toward its edge) and this one make one light.
                + "\tif (rrWaterFarEdge > 0.0) {\n"
                + "\t\tfloat rrWB = rrInVol ? clamp(1.0 + min(min(rrVP0.x - rrWaterFarBox.x, rrWaterFarBox.z - rrVP0.x), min(rrVP0.z - rrWaterFarBox.y, rrWaterFarBox.w - rrVP0.z)) / rrWaterFarEdge, 0.0, 1.0) : 0.0;\n"
                + "\t\tif (rrWB < 1.0 || rrWaterSheen > 0.0) {\n"
                + "\t\t\tvec2 rrWU = rrVP0.xz * rrWaterFarMap.xy;\n"
                // The picture is read wherever water glows on the map, the volume's box included: all of the water's
                // light at the point is kept for the sheen, and the share the volume does not hold joins the sum.
                + "\t\t\tif (all(greaterThanEqual(rrWU, vec2(0.0))) && all(lessThanEqual(rrWU, vec2(1.0)))) {\n"
                + "\t\t\t\tvec4 rrWL = textureLod(rrWaterFar, rrWU, 0.0);\n"
                + "\t\t\t\tfloat rrWY = rrVP0.y - rrWL.a;\n"
                + "\t\t\t\trrWaterShone = rrWL.rgb * pow(max(0.0, 1.0 - (rrWY >= 0.0 ? rrWY / rrWaterFarMap.z : -rrWY / rrWaterFarMap.w)), 1.5);\n"
                + "\t\t\t\tsum += rrWaterShone * (1.0 - rrWB);\n"
                + "\t\t\t}\n"
                + "\t\t}\n"
                + "\t}\n"
                // The moving lights, baked this frame into slices laid side by side:
                // two neighbouring slices, each filtered, blended by depth.
                + "\tif (rrDynOn != 0) {\n"
                + "\t\tvec3 rrC = (rrVP0 - rrDynOrigin) / rrDynVoxel;\n"
                + "\t\tif (all(greaterThanEqual(rrC, vec3(0.0))) && all(lessThanEqual(rrC, rrDynCells))) {\n"
                + "\t\t\tfloat rrZ = clamp(rrC.z - 0.5, 0.0, rrDynCells.z - 1.0), rrZ0 = floor(rrZ), rrZ1 = min(rrZ0 + 1.0, rrDynCells.z - 1.0);\n"
                + "\t\t\tvec2 rrXY = clamp(rrC.xy, vec2(0.5), rrDynCells.xy - 0.5), rrSize = rrDynAtlasSize;\n"
                + "\t\t\tvec2 rrT0 = vec2(mod(rrZ0, rrDynTiles.x), floor(rrZ0 / rrDynTiles.x)) * rrDynCells.xy;\n"
                + "\t\t\tvec2 rrT1 = vec2(mod(rrZ1, rrDynTiles.x), floor(rrZ1 / rrDynTiles.x)) * rrDynCells.xy;\n"
                + "\t\t\tsum += mix(texture(rrDynAtlas, (rrT0 + rrXY) / rrSize).rgb, texture(rrDynAtlas, (rrT1 + rrXY) / rrSize).rgb, rrZ - rrZ0);\n"
                + "\t\t\tif (grid) mask &= ~rrLightDynamic; else { grid = true; mask = rrLightAll & ~rrLightDynamic; }\n"
                + "\t\t}\n"
                + "\t}\n");
    },

    /**
     * What makes a light the same light from one frame to the next, before
     * view culling: its settings at base brightness and radius (a flicker's
     * jitter is not a change), and whether it may cast. Null: never cached.
     */
    /** Whether a light has a key (keyOf is not null): one with no id, a beam, or a character-attached light (e.g. player torch) are kept exact in the per-pixel loop. */
    keyed(light) {
        return !!light && light.id !== undefined && light.id !== null && light.type !== Reactor3D.LIGHT_BEAM && !light.attached;
    },
    /**
     * Whether `light`'s settings are those `record` last saw (keyOf's parts, compared in place; a
     * frame's string per light was garbage), the record taking them if not. A record's key is then a
     * number that changes when they do (`_keySerial`, never reused).
     */
    sameKey(record, light) {
        const parts = record.keyParts;
        const radius = light.baseRadius !== undefined ? light.baseRadius : light.priorityRadius !== undefined ? light.priorityRadius : light.radius;
        const intensity = light.priorityIntensity !== undefined ? light.priorityIntensity : light.intensity;
        let same = parts.length === 14;
        same = this._keyPart(parts, 0, light.type, same); same = this._keyPart(parts, 1, light.x, same); same = this._keyPart(parts, 2, light.y, same);
        same = this._keyPart(parts, 3, light.height, same); same = this._keyPart(parts, 4, light.groundY, same); same = this._keyPart(parts, 5, light.yaw, same);
        same = this._keyPart(parts, 6, light.pitch, same); same = this._keyPart(parts, 7, light.angle, same); same = this._keyPart(parts, 8, light.width, same);
        same = this._keyPart(parts, 9, light.colour, same); same = this._keyPart(parts, 10, radius, same); same = this._keyPart(parts, 11, intensity, same);
        same = this._keyPart(parts, 12, light.shadow, same); same = this._keyPart(parts, 13, light.occlude, same);
        return same;
    },
    /** One part compared as keyOf's text would have it (null and undefined alike, a number by its value), and kept. */
    _keyPart(parts, i, value, same) {
        const v = value === undefined || value === null ? "" : value;
        const was = parts[i];
        if (same && (was === v || (typeof was === "number" && typeof v === "number" && was !== was && v !== v) || String(was) === String(v))) return true;
        parts[i] = v;
        return false;
    },
    _keySerial: 0,
    keyOf(light) {
        // A carried light (a model's effect light) counts too: where it
        // stands and aims is in the key, so one on a model that holds still
        // is cached and one on a model that moves stays live.
        if (!light || light.id === undefined || light.id === null) return null;
        if (light.type === Reactor3D.LIGHT_BEAM || light.attached) return null;
        const radius = light.baseRadius !== undefined ? light.baseRadius : light.priorityRadius !== undefined ? light.priorityRadius : light.radius;
        const intensity = light.priorityIntensity !== undefined ? light.priorityIntensity : light.intensity;
        return [light.type, light.x, light.y, light.height, light.groundY, light.yaw, light.pitch, light.angle,
            light.width, light.colour, radius, intensity, light.shadow, light.occlude].join("|");
    },

    /**
     * Called by syncVolumeLights: every declared light (`list`) and the packed
     * index of those drawn this frame (`seen`: light, index pairs).
     */
    observe(list, seen, focus) {
        if (!this.enabled) return;
        this._focus = focus || null;
        const frame = ++this._frame;
        const u = Reactor3D.lightUniforms();
        const pos = u.rrLightPos.value, col = u.rrLightColor.value, aim = u.rrLightAim.value;
        for (const light of list) {
            if (!this.keyed(light)) continue;
            const id = String(light.id);
            let record = this._records.get(id);
            if (!record) {
                this._records.set(id, record = { id, key: 0, keyParts: [], since: frame, packed: null, packedKey: null, index: -1, present: -1, flicker: 1, flickers: false });
                this.sameKey(record, light);
                record.key = ++this._keySerial;
                this._settleUntil = frame + this.STABLE_FRAMES + 2;
            } else if (!this.sameKey(record, light)) {
                // A light that had held still and changed: the volume will bake again once it holds.
                if (frame - record.since >= this.STABLE_FRAMES) this._settleUntil = frame + this.STABLE_FRAMES + 2;
                record.key = ++this._keySerial; record.since = frame;
            }
            record.declared = frame;
            const base = light.priorityIntensity !== undefined ? light.priorityIntensity : light.intensity;
            const now = light.intensity === undefined ? 1 : light.intensity;
            record.flicker = base > 0 ? now / base : 1;
            if (record.flicker !== 1) record.flickers = true;
            record.pulses = light.baseRadius !== undefined;
            record.radius = light.radius;
        }
        let attachedMask = 0;
        for (let s = 0; s < seen.length; s += 2) {
            const light = seen[s], index = seen[s + 1];
            if (light && light.attached && index >= 0 && index < 32) attachedMask |= 1 << index;
            const record = light && light.id !== undefined && light.id !== null ? this._records.get(String(light.id)) : null;
            if (!record) continue;
            record.index = index;
            record.present = frame;
            if (record.packedKey !== record.key) {
                // Kept at base brightness: the flicker is this frame's multiplier.
                const at = index * 4, k = record.flicker > 0 ? 1 / record.flicker : 1;
                record.packed = {
                    pos: [pos[at], pos[at + 1], pos[at + 2], pos[at + 3]],
                    col: [col[at] * k, col[at + 1] * k, col[at + 2] * k, col[at + 3]],
                    aim: [aim[at], aim[at + 1], aim[at + 2], aim[at + 3]]
                };
                record.packedKey = record.key;
            }
        }
        this._attachedMask = attachedMask >>> 0;
        // Lights gone from the map are forgotten.
        for (const [id, record] of this._records) if (record.declared !== frame) this._records.delete(id);
    },

    /**
     * Whether the volume is waiting for new or changed lights to hold still,
     * or baking: a view that draws only when something changes (the
     * editor's) keeps drawing until it is done. A light that never holds
     * still does not keep it drawing.
     */
    _settleUntil: 0,
    /**
     * Whether the volume is used: where the graphics card is what the frame waits for. It trades the light loop's
     * work per pixel (17 ms for nine lights on an integrated GPU's start map) for bakes on the main thread, and on a
     * discrete card that trade runs the other way: in North Haven's square on the laptop's RTX 3060, off took the
     * main thread from 11.3 to 7.9 ms a frame and the GPU from 3.0 to 2.5 ms, the picture the same to a few dozen
     * pixels (the loop is exact; the volume samples it on a grid). On: a weak GPU, or once Auto has stepped the
     * graphics down for the GPU (Quality level 2 and up: below the whole picture and the plain one), or `ALWAYS`.
     */
    ALWAYS: false,
    on() {
        if (!this.enabled) return false;
        if (this.ALWAYS) return true;
        if (Reactor3D.isWeakGpu && Reactor3D.isWeakGpu()) return true;
        const Q = Reactor3D.Quality;
        return !!(Q && Q.g >= 2);
    },
    baking() {
        return this.on() && (!!this._back || this._frame < this._settleUntil);
    },

    /** A light's shadow state: its static row and when it was last drawn; null for a moving-caster row. */
    shadowKey(id) {
        const S = Reactor3D.Shadows, tiles = S._tiles || [], dyn = S._dynTiles || [];
        // The sun's cascades follow the focus: never baked.
        if (S._sun && S._sun.id === id) return null;
        for (const row of dyn) if (row && row.id === id && row.valid) return null;
        for (let k = 0; k < tiles.length; k++) {
            const tile = tiles[k];
            if (tile && tile.id === id && tile.valid) return S.staticContentKey ? S.staticContentKey(id, tile) : "row" + k + ":" + tile.stamp + ":" + tile.key;
        }
        return "none";
    },

    /**
     * A held light's shadow as baked, against what it is now: the same, or baked with its static shadow and its row
     * since given to another light. The shadow it baked is still the right one (the static world it shadows did
     * not change, or its key would have), so the volume keeps serving it rather than sitting out and baking again.
     */
    shadowServes(baked, now, id) {
        if (baked === now) return true;
        if (!this.KEEP_LIT_BAKE || typeof baked !== "string" || typeof now !== "string") return false;
        // Baked with no row and given one since: served as it was, without the new shadow, until the bake under way
        // (which has it) is ready: a fraction of a second. Without this every lamp the player walked toward started
        // the bake again and it never finished (41 starts and 3 finished in 6 s in North Haven's square).
        if (baked === "none" && now.startsWith("lit:")) return true;
        if (now !== "none" || !baked.startsWith("lit:")) return false;
        const S = Reactor3D.Shadows;
        return !S || !S.cutSerial || baked.endsWith(":" + S.cutSerial(id));
    },
    // The kill switch: false throws a bake away when a light it holds lit loses its row, as before.
    KEEP_LIT_BAKE: true,

    /** Whether a light the front serves without its shadow has one now: the one change a front that serves is baked again for. */
    gainedShadow(front, want) {
        const held = new Map();
        for (const name of ["statics", "flickers", "pulses"]) for (const r of front.want[name] || []) held.set(r.id, r.shadow);
        for (const name of ["statics", "flickers", "pulses"]) for (const r of want[name] || []) {
            const was = held.get(r.id);
            if (was === "none" && typeof r.shadow === "string" && r.shadow.startsWith("lit:")) return true;
        }
        return false;
    },

    /** Whether the front volume still holds what `want` asks for, but for lights it baked lit that have lost their rows. */
    stillServes(front, want, regionKey, water) {
        if (!this.KEEP_LIT_BAKE || !front || front.regionKey !== regionKey || !!front.water !== !!water) return false;
        if (water && front.water && front.water.signature !== water.signature) return false;
        const lists = ["statics", "flickers", "pulses"], held = new Map();
        for (const name of lists) for (const r of front.want[name] || []) held.set(r.id, { r, name });
        let found = 0;
        for (const name of lists) for (const r of want[name] || []) {
            const h = held.get(r.id);
            if (!h || h.name !== name || h.r.key !== r.key || !this.shadowServes(h.r.shadow, r.shadow, r.id)) return false;
            found++;
        }
        // A light the front holds that `want` left out (it lost its row and is settling): served while it is still that light.
        for (const [id, h] of held) {
            if ((want[h.name] || []).some(r => r.id === id)) continue;
            const now = this._records.get(id);
            if (!now || now.key !== h.r.key || !this.shadowServes(h.r.shadow, now.shadow, id)) return false;
        }
        return true;
    },

    /** The cached set this frame asks for, with its signature. */
    desired() {
        const frame = this._frame;
        // First where each light goes (0 left out, 1 still, 2 flickering, 3 pulsing), against where it went the last
        // time: on most frames nothing changed, and the lists, their snapshots and the signature made then are this
        // frame's too. They were all made again every frame the volume was on.
        let nFlickers = 0, nPulses = 0, count = 0, changed = false;
        for (const record of this._records.values()) {
            count++;
            // The shadow row is watched from the start, alongside the light.
            const shadow = this.shadowKey(record.id);
            if (record.shadow !== shadow) { record.shadow = shadow; record.shadowSince = frame; }
            let place = 0;
            if (!(shadow === null || !record.packed || record.packedKey !== record.key)) {
                // A light whose static row came or went is not unsettled by it: the volume serves it either way (shadowServes),
                // and leaving it out a while made it new to the next bake, which started again for it (38 of 46 starts).
                const shadowSettling = !(this.KEEP_LIT_BAKE && typeof shadow === "string") && frame - record.shadowSince < this.STABLE_FRAMES;
                if (!(frame - record.since < this.STABLE_FRAMES || shadowSettling)) {
                    if (record.pulses) {
                        // A point with no shadow row: its distance is all the volume keeps.
                        if (record.packed.col[3] === 0 && shadow === "none" && nPulses < this.PULSE_SLOTS) { place = 3; nPulses++; }
                    } else if (record.flickers) { if (nFlickers < this.FLICKER_SLOTS) { place = 2; nFlickers++; } }
                    else place = 1;
                }
            }
            if (record.wantPlace !== place || (place && (record.wantKey !== record.key || record.wantShadow !== shadow || record.wantPacked !== record.packed))) changed = true;
            record.wantPlace = place; record.wantKey = record.key; record.wantShadow = shadow; record.wantPacked = record.packed;
        }
        const last = this._desired;
        if (last && !changed && last.count === count) return last.want;
        const statics = [], flickers = [], pulses = [];
        for (const record of this._records.values()) {
            if (!record.wantPlace) continue;
            // A snapshot: what is baked is checked against what the light is later.
            const snap = { id: record.id, key: record.key, shadow: record.shadow, packed: record.packed };
            (record.wantPlace === 3 ? pulses : record.wantPlace === 2 ? flickers : statics).push(snap);
        }
        statics.sort((a, b) => (a.id < b.id ? -1 : 1));
        flickers.sort((a, b) => (a.id < b.id ? -1 : 1));
        pulses.sort((a, b) => (a.id < b.id ? -1 : 1));
        const list = records => records.map(r => r.id + "=" + r.key + "@" + r.shadow).join(";");
        const signature = list(statics) + "#" + list(flickers) + "#" + list(pulses);
        const want = { statics, flickers, pulses, signature };
        this._desired = { want, count };
        return want;
    },
    _desired: null,

    region(mapData, focus) {
        const v = this.VOXEL, side = this.MAX_SIDE * v;
        const w = mapData && mapData.width ? mapData.width : 64, h = mapData && mapData.height ? mapData.height : 64;
        const ground = focus && Number.isFinite(focus.groundY) ? focus.groundY : 0;
        const y0 = Math.floor((ground - this.BELOW) / 4) * 4;
        let x0 = 0, z0 = 0, sx = w, sz = h;
        if (w > side) { x0 = Math.max(0, Math.min(w - side, Math.floor(((focus && focus.x) || 0) - side / 2))); sx = side; }
        if (h > side) { z0 = Math.max(0, Math.min(h - side, Math.floor(((focus && focus.y) || 0) - side / 2))); sz = side; }
        return { origin: [x0, y0, z0], dims: [Math.ceil(sx / v), Math.ceil(this.HEIGHT / v), Math.ceil(sz / v)] };
    },

    supported(renderer) {
        if (this._supported !== undefined) return this._supported;
        const gl = renderer && renderer.getContext && renderer.getContext();
        this._supported = !!(gl && typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext
            && gl.getExtension("EXT_color_buffer_float") && THREE.WebGL3DRenderTarget);
        return this._supported;
    },

    /** Whether two regions are the same size and height and their corners within `step` tiles. */
    near(a, b, step) {
        return a.dims[0] === b.dims[0] && a.dims[1] === b.dims[1] && a.dims[2] === b.dims[2] && a.origin[1] === b.origin[1]
            && Math.abs(a.origin[0] - b.origin[0]) < step && Math.abs(a.origin[2] - b.origin[2]) < step;
    },

    /** A volume no longer shown: its targets kept for the next one of its size (`makeVolume`), the last kept let go of. */
    retire(volume) {
        if (!volume) return;
        if (this._spare) this.dispose(this._spare);
        this._spare = volume;
    },
    _spare: null,

    _dummy3D: null,
    dummy3D() {
        if (this._dummy3D) return this._dummy3D;
        if (typeof THREE === "undefined" || !THREE.Data3DTexture) return null;
        const tex = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
        tex.minFilter = tex.magFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        return (this._dummy3D = tex);
    },

    _makeTarget(nx, ny, nz) {
        const target = new THREE.WebGL3DRenderTarget(nx, ny, nz, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false });
        target.texture.minFilter = target.texture.magFilter = THREE.LinearFilter;
        target.texture.generateMipmaps = false;
        target.texture.wrapS = target.texture.wrapT = target.texture.wrapR = THREE.ClampToEdgeWrapping;
        return target;
    },

    /** A volume being filled or shown: its 3D targets (flicker/pulse allocated lazily when needed), its region and the lights it holds. */
    makeVolume(region, want) {
        const [nx, ny, nz] = region.dims;
        const needFlicker = !!(want && want.flickers && want.flickers.length);
        const needPulse = !!(want && want.pulses && want.pulses.length);
        // The targets of one retired at this size, filled again layer by layer (each layer is drawn whole).
        const spare = this._spare;
        if (spare && spare.static.width === nx && spare.static.height === ny && spare.static.depth === nz) {
            this._spare = null;
            return {
                static: spare.static,
                flicker: spare.flicker || (needFlicker ? this._makeTarget(nx, ny, nz) : null),
                pulse: spare.pulse || (needPulse ? this._makeTarget(nx, ny, nz) : null),
                region, want, layer: 0, ready: false
            };
        }
        return {
            static: this._makeTarget(nx, ny, nz),
            flicker: needFlicker ? this._makeTarget(nx, ny, nz) : null,
            pulse: needPulse ? this._makeTarget(nx, ny, nz) : null,
            region, want, layer: 0, ready: false
        };
    },

    dispose(volume) {
        if (!volume) return;
        volume.static.dispose();
        if (volume.flicker) volume.flicker.dispose();
        if (volume.pulse) volume.pulse.dispose();
    },

    reset(keepTargets) {
        if (keepTargets) {
            this.retire(this._back);
            this.retire(this._front);
            this._front = this._back = null;
            this._dynSig = null; this._dynAtlasBaked = null;
        } else {
            this.dispose(this._front); this.dispose(this._back); this.dispose(this._spare);
            this._spare = null;
            if (this._dynAtlas) { this._dynAtlas.dispose(); this._dynAtlas = null; }
            this._dynSig = null; this._dynAtlasBaked = null;
            this._front = this._back = null;
        }
        this._records.clear();
        this._desired = null;
        this._attachedMask = 0;
        const u = this.uniforms();
        u.rrVolumeOn.value = 0;
        u.rrVolumeStatic.value = u.rrVolumeFlicker.value = u.rrVolumePulse.value = null;
        u.rrDynOn.value = 0; u.rrDynAtlas.value = null;
        u.rrWaterFarEdge.value = 0;
    },

    /** The bake: one full-screen draw per layer, the cached lights at each voxel's centre. */
    bakeMaterial(shadows) {
        const cache = this._bakes || (this._bakes = {});
        if (cache[shadows ? 1 : 0]) return cache[shadows ? 1 : 0];
        const n = Reactor3D.SHADER_LIGHTS, slots = this.FLICKER_SLOTS;
        const light = Reactor3D.lightGlsl(!!shadows, 1);
        const start = light.indexOf("vec4 lp = rrLightPos[i];"), end = light.indexOf("sum += lc.rgb * fall;");
        if (start < 0 || end < 0) return null;
        const body = light.slice(start, end)
            .replace(/rrLightPos\[i\]/g, "rrBakePos[i]").replace(/rrLightColor\[i\]/g, "rrBakeColor[i]")
            .replace(/rrLightAim\[i\]/g, "rrBakeAim[i]").replace(/rrLightShadow\[i\]/g, "rrBakeShadow[i]");
        const shadowPart = shadows ? Reactor3D.shadowGlsl(1).replace("uniform float rrLightShadow[" + n + "];", "") : "";
        const fragment = [
            shadowPart,
            // The bake lights air, not a face.
            "vec3 rrFaceN = vec3(0.0, 1.0, 0.0);",
            "float rrFace = 0.0;",
            "uniform vec4 rrBakePos[" + n + "];",
            "uniform vec4 rrBakeColor[" + n + "];",
            "uniform vec4 rrBakeAim[" + n + "];",
            "uniform float rrBakeShadow[" + n + "];",
            "uniform int rrBakeCount;",
            "uniform int rrBakeFlick[" + slots + "];",
            "uniform int rrBakePulse[" + this.PULSE_SLOTS + "];",
            "uniform int rrBakeMode;",
            "uniform vec3 rrBakeOrigin;",
            "uniform float rrBakeVoxel;",
            "uniform float rrBakeLayer;",
            "uniform vec3 rrBakeCells;",
            "uniform vec2 rrBakeTiles;",
            Reactor3D.WaterLight.BAKE_GLSL,
            // `continue` inside the light's own code leaves this one-pass loop: no light.
            "float rrBakeScalar(int i, vec3 p) {",
            "\tfloat result = 0.0;",
            "\tfor (int once = 0; once < 1; once++) {",
            "\t\t" + body,
            "\t\tresult = fall;",
            "\t}",
            "\treturn result;",
            "}",
            "void main() {",
            "\tvec3 p = rrBakeOrigin + (vec3(floor(gl_FragCoord.xy), rrBakeLayer) + 0.5) * rrBakeVoxel;",
            // Mode 3: the whole volume in one draw, its slices laid out as tiles.
            "\tif (rrBakeMode == 3) {",
            "\t\tvec2 fc = floor(gl_FragCoord.xy), tile = floor(fc / rrBakeCells.xy), local = fc - tile * rrBakeCells.xy;",
            "\t\tfloat z = tile.y * rrBakeTiles.x + tile.x;",
            "\t\tif (z >= rrBakeCells.z) { gl_FragColor = vec4(0.0); return; }",
            "\t\tp = rrBakeOrigin + (vec3(local, z) + 0.5) * rrBakeVoxel;",
            "\t}",
            "\tif (rrBakeMode == 0 || rrBakeMode == 3) {",
            "\t\tvec3 s = vec3(0.0);",
            "\t\tfor (int i = 0; i < " + n + "; i++) { if (i >= rrBakeCount) break; s += rrBakeColor[i].rgb * rrBakeScalar(i, p); }",
            // The glowing water's light, in the still lights' volume only.
            "\t\tif (rrBakeMode == 0 && rrBakeWaterEdge > 0.0) s += rrBakeWaterLight(p);",
            "\t\tgl_FragColor = vec4(s, 1.0);",
            "\t} else if (rrBakeMode == 2) {",
            "\t\tvec4 d = vec4(0.0);",
            ...Array.from({ length: this.PULSE_SLOTS }, (_, k) => "\t\tif (rrBakePulse[" + k + "] >= 0) d[" + k + "] = length(p - rrBakePos[rrBakePulse[" + k + "]].xyz);"),
            "\t\tgl_FragColor = d;",
            "\t} else {",
            "\t\tvec4 f = vec4(0.0);",
            ...Array.from({ length: slots }, (_, k) => "\t\tif (rrBakeFlick[" + k + "] >= 0) f[" + k + "] = rrBakeScalar(rrBakeFlick[" + k + "], p);"),
            "\t\tgl_FragColor = f;",
            "\t}",
            "}"
        ].join("\n");
        const shared = Reactor3D.lightUniforms();
        const uniforms = {
            rrBakePos: { value: new Float32Array(n * 4) }, rrBakeColor: { value: new Float32Array(n * 4) },
            rrBakeAim: { value: new Float32Array(n * 4) }, rrBakeShadow: { value: new Float32Array(n).fill(-1) },
            rrBakeCount: { value: 0 }, rrBakeFlick: { value: new Int32Array(slots).fill(-1) }, rrBakeMode: { value: 0 },
            rrBakePulse: { value: new Int32Array(this.PULSE_SLOTS).fill(-1) },
            rrBakeOrigin: { value: new Float32Array(3) }, rrBakeVoxel: { value: this.VOXEL }, rrBakeLayer: { value: 0 },
            rrBakeCells: { value: new Float32Array(3) }, rrBakeTiles: { value: new Float32Array(2) }
        };
        Object.assign(uniforms, Reactor3D.WaterLight.bakeUniforms());
        if (shadows) for (const key of ["rrShadowInfo", "rrShadowPos", "rrShadowBias", "rrShadowAtlas", "rrShadowDynAtlas", "rrShadowGrid",
            "rrSunShadowMatrix", "rrSunShadowInfo", "rrSunShadowBand", "rrSunShadowBias", "rrSunShade",
            "rrSunShadowDir", "rrSunShadowTexel"]) uniforms[key] = shared[key];
        if (shadows && shared.rrSunDynBounds) uniforms.rrSunDynBounds = shared.rrSunDynBounds;
        const material = new THREE.ShaderMaterial({
            uniforms, fragmentShader: fragment,
            vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
            depthTest: false, depthWrite: false, blending: THREE.NoBlending
        });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
        mesh.frustumCulled = false;
        const scene = new THREE.Scene();
        scene.add(mesh);
        cache[shadows ? 1 : 0] = { material, scene, camera: new THREE.Camera(), uniforms };
        return cache[shadows ? 1 : 0];
    },

    /** Load a volume's lights into the bake's own arrays (they need not be in view). */
    loadBake(bake, volume) {
        const u = bake.uniforms, all = volume.want.statics.concat(volume.want.flickers, volume.want.pulses || []);
        const shadowOf = id => {
            const tiles = Reactor3D.Shadows._tiles || [];
            for (let k = 0; k < tiles.length; k++) if (tiles[k] && tiles[k].id === id && tiles[k].valid) return k;
            return -1;
        };
        bake.lostShadow = false;
        for (let i = 0; i < all.length; i++) {
            const p = all[i].packed;
            u.rrBakePos.value.set(p.pos, i * 4); u.rrBakeColor.value.set(p.col, i * 4); u.rrBakeAim.value.set(p.aim, i * 4);
            u.rrBakeShadow.value[i] = shadowOf(all[i].id);
            if (u.rrBakeShadow.value[i] < 0 && typeof all[i].shadow === "string" && all[i].shadow.startsWith("lit:")) bake.lostShadow = true;
        }
        u.rrBakeCount.value = volume.want.statics.length;
        u.rrBakeFlick.value.fill(-1);
        for (let k = 0; k < volume.want.flickers.length; k++) u.rrBakeFlick.value[k] = volume.want.statics.length + k;
        u.rrBakePulse.value.fill(-1);
        for (let k = 0; k < (volume.want.pulses || []).length; k++) u.rrBakePulse.value[k] = volume.want.statics.length + volume.want.flickers.length + k;
        u.rrBakeOrigin.value.set(volume.region.origin);
        // The moving lights' bake shares these uniforms on its own, coarser grid.
        u.rrBakeVoxel.value = this.VOXEL;
        Reactor3D.WaterLight.loadBake(u, volume);
    },

    /** Bake a few more layers of the back volume; true when it is whole. */
    bakeSome(renderer, volume) {
        const S = Reactor3D.Shadows, bake = this.bakeMaterial(!!(S && S.appliesTo && S.appliesTo(renderer) && S.active && S.active()));
        if (!bake) return false;
        // The bake's own program compiles on the driver's threads first:
        // its first draw would otherwise wait for it (a second, measured).
        if (!bake.compiled && renderer.compileAsync && renderer.extensions && renderer.extensions.has("KHR_parallel_shader_compile")) {
            if (!bake.compiling) {
                const previous = renderer.getRenderTarget();
                renderer.setRenderTarget(volume.static, 0);
                try { bake.compiling = renderer.compileAsync(bake.scene, bake.camera).then(() => { bake.compiled = true; }, () => { bake.compiled = true; }); if (Reactor3D.ShaderWarmup.track) Reactor3D.ShaderWarmup.track(bake.compiling); }
                catch (error) { bake.compiled = true; }
                finally { renderer.setRenderTarget(previous); }
            }
            if (!bake.compiled) return false;
        }
        this.loadBake(bake, volume);
        // A light baked with its shadow whose row went elsewhere part-way: the layers left would have it unshadowed.
        // Laid again from the first layer, with what the lights are now (`frameStatic` makes it again).
        if (bake.lostShadow) { volume.lost = true; return false; }
        const previous = renderer.getRenderTarget(), nz = volume.region.dims[2];
        const autoClear = renderer.autoClear;
        const hasFlicker = !!(volume.want.flickers && volume.want.flickers.length);
        const hasPulse = !!(volume.want.pulses && volume.want.pulses.length);
        if (hasFlicker && !volume.flicker) volume.flicker = this._makeTarget(volume.region.dims[0], volume.region.dims[1], nz);
        if (hasPulse && !volume.pulse) volume.pulse = this._makeTarget(volume.region.dims[0], volume.region.dims[1], nz);
        this._ensureReset(renderer);
        renderer.autoClear = false;
        const block = Reactor3D.SceneUniformBlock;
        if (block) block._skip++;
        try {
            for (let n = 0; n < this.LAYERS_PER_FRAME && volume.layer < nz; n++, volume.layer++) {
                bake.uniforms.rrBakeLayer.value = volume.layer;
                bake.uniforms.rrBakeMode.value = 0;
                renderer.setRenderTarget(volume.static, volume.layer);
                renderer.render(bake.scene, bake.camera);
                if (hasFlicker) {
                    bake.uniforms.rrBakeMode.value = 1;
                    renderer.setRenderTarget(volume.flicker, volume.layer);
                    renderer.render(bake.scene, bake.camera);
                }
                if (hasPulse) {
                    bake.uniforms.rrBakeMode.value = 2;
                    renderer.setRenderTarget(volume.pulse, volume.layer);
                    renderer.render(bake.scene, bake.camera);
                }
            }
        } finally {
            if (block) block._skip--;
            renderer.autoClear = autoClear;
            renderer.setRenderTarget(previous);
        }
        return volume.layer >= nz;
    },

    _needsReset: false,
    _ensureReset(renderer) {
        if (!this._needsReset) return;
        this._needsReset = false;
        if (renderer && typeof renderer.resetState === "function") renderer.resetState();
    },

    /**
     * Once a frame from prepareWorldFrame, after the shadow rows are chosen:
     * keep, bake or set aside the volume, then say to the shader which
     * lights it holds this frame.
     */
    frame(renderer, mapScene, mapData, focus = this._focus) {
        // Defer renderer.resetState() until an actual bake draw occurs (95%+ of frames skip it).
        this._needsReset = !!(this.on() && renderer && typeof renderer.resetState === "function");
        try {
            this.frameStatic(renderer, mapScene, mapData, focus);
            Reactor3D.WaterLight.loadFar(this.uniforms(), mapData, this);
            this.frameDynamic(renderer, mapData, focus);
        } finally {
            this._needsReset = false;
        }
    },

    /**
     * The lights that are not cached (moving, or not yet still long enough),
     * baked every frame into their own volume in one draw: the whole volume's
     * cells are fewer than the screen's pixels and most of them leave each
     * cone at once, so a swinging searchlight's reach costs a fraction of
     * working it out per pixel (the start map: 3.5 ms for nine lights that
     * cost 17 ms per pixel on an integrated GPU). A beam (it stops where it
     * lands) stays in the loop. A light holding a moving-caster shadow row
     * (the party's shadows) has only its reach baked, into a channel of its
     * own, and each pixel multiplies it by the loop's own shadow lookup, so
     * every shadow stays as sharp as the loop drew it.
     *
     * Only what the camera sees is baked: the box of the visible meshes,
     * cut to the frustum's footprint on it, on the volume's own voxel grid
     * (a region that follows the view never shifts a sample). The start
     * map's whole volume was 128 by 64 by 128 voxels, most of it air above
     * the room or out of view. Nothing moved, nothing is baked: at a frame
     * rate above the game's, most frames reuse the last.
     */
    dynamicEnabled: true,
    /**
     * On a weak GPU, while only the moving lights have moved (the same region of the view, the same lights, the
     * same atlas), their bake is kept for this many frames: the Reactor Room's seven searchlights turn under a
     * degree a frame and their light is a tile-sized grid, and the bake was a millisecond of the laptop's GPU
     * every frame (Iris Xe, 2026-11-08). A view that moves to another region, a light that comes or goes and any
     * other GPU bake as soon as asked. 1 bakes every frame.
     */
    DYNAMIC_EVERY: 2,
    frameDynamic(renderer, mapData, focus) {
        const u = this.uniforms();
        u.rrDynOn.value = 0;
        u.rrLightDynamic.value = 0;
        if (!this.on() || !this.dynamicEnabled || !this._scene || !this.supported(renderer)) return;
        const count = u.rrLightCount.value, cached = (u.rrLightCached.value | (this._attachedMask || 0)) >>> 0;
        const pos = u.rrLightPos.value, col = u.rrLightColor.value, aim = u.rrLightAim.value, shadowOf = u.rrLightShadow.value, info = u.rrShadowInfo.value;
        const S = Reactor3D.Shadows, shadows = !!(S && S.appliesTo && S.appliesTo(renderer) && S.active && S.active());
        const bake = this.bakeMaterial(shadows);
        if (!bake || (!bake.compiled && !this.bakeReady(renderer, bake))) return;
        const b = bake.uniforms;
        let n = 0, mask = 0;
        const v = this.DYNAMIC_VOXEL;
        for (let i = 0; i < count && n < Reactor3D.SHADER_LIGHTS; i++) {
            if (cached & (1 << i)) continue;
            const kind = col[i * 4 + 3];
            if (kind > 1.5) continue;
            const slot = shadowOf[i];
            if (slot >= 0 && (info[slot * 4 + 2] >= 0 || !this.dynamicShadowRows)) continue;
            // A light a few voxels across would be smeared: the loop draws it.
            if (pos[i * 4 + 3] < this.DYNAMIC_MIN_VOXELS * v) continue;
            b.rrBakePos.value.set(pos.subarray(i * 4, i * 4 + 4), n * 4);
            b.rrBakeColor.value.set(col.subarray(i * 4, i * 4 + 4), n * 4);
            b.rrBakeAim.value.set(aim.subarray(i * 4, i * 4 + 4), n * 4);
            b.rrBakeShadow.value[n] = shadows ? slot : -1;
            mask |= 1 << i;
            n++;
        }
        if (!n) return;
        const region = this.dynamicRegion(this._front ? this._front.region : this.region(mapData, focus), v);
        if (!region) return;
        const [nx, ny, nz] = region.dims, tx = Math.ceil(Math.sqrt(nz)), ty = Math.ceil(nz / tx), w = nx * tx, h = ny * ty;
        // Grown, never shrunk: a region that follows the view changes size every frame.
        const grow = target => {
            if (target && target.width >= w && target.height >= h) return target;
            const width = Math.max(w, target ? target.width : 0, Math.ceil(w / 128) * 128), height = Math.max(h, target ? target.height : 0, Math.ceil(h / 128) * 128);
            if (target) target.dispose();
            const made = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false });
            made.texture.minFilter = made.texture.magFilter = THREE.LinearFilter;
            made.texture.generateMipmaps = false;
            return made;
        };
        const atlas = this._dynAtlas = grow(this._dynAtlas);
        // What this bake depends on; the same as last time, the atlas holds it.
        const S2 = Reactor3D.Shadows, tiles = (S2 && S2._tiles) || [];
        const sig = this._dynSigNext || (this._dynSigNext = []);
        sig.length = 0;
        sig.push(region.origin[0], region.origin[1], region.origin[2], nx, ny, nz, n, atlas.width, atlas.height, v);
        for (let k = 0; k < n; k++) {
            for (let j = 0; j < 4; j++) sig.push(b.rrBakePos.value[k * 4 + j], b.rrBakeColor.value[k * 4 + j], b.rrBakeAim.value[k * 4 + j]);
            const slot = b.rrBakeShadow.value[k], tile = slot >= 0 ? tiles[slot] : null;
            sig.push(slot, tile ? tile.stamp : -1);
        }
        const last = this._dynSig;
        let same = !!last && last.length === sig.length && this._dynAtlasBaked === atlas;
        for (let k = 0; same && k < sig.length; k++) if (last[k] !== sig[k]) same = false;
        // Only the lights moved (the same region, lights and atlas): a weak GPU keeps the last bake for a frame.
        const refresh = typeof Graphics !== "undefined" && Number.isFinite(Graphics.refreshCount) ? Graphics.refreshCount : (Reactor3D._editorRefreshCount || 0);
        const held = this._dynHeld, Q = Reactor3D.Quality;
        const every = Math.max(Reactor3D.tier() === "weak" ? this.DYNAMIC_EVERY : 1, Q && Q.volumeEvery ? Q.volumeEvery() : 1);
        if (!same && held && every > 1 && refresh > 0 && refresh - held.refresh < every && held.atlas === atlas && held.mask === (mask >>> 0)
            && last && last.length === sig.length) {
            let sameRegion = true;
            for (let k = 0; sameRegion && k < 10; k++) if (last[k] !== sig[k]) sameRegion = false;
            if (sameRegion) {
                u.rrDynAtlas.value = atlas.texture;
                u.rrDynAtlasSize.value[0] = atlas.width; u.rrDynAtlasSize.value[1] = atlas.height;
                u.rrDynOrigin.value.set(held.origin);
                u.rrDynCells.value[0] = nx; u.rrDynCells.value[1] = ny; u.rrDynCells.value[2] = nz;
                u.rrDynTiles.value[0] = tx; u.rrDynTiles.value[1] = ty;
                u.rrDynVoxel.value = v;
                u.rrLightAll.value = (count >= 32 ? 0xffffffff : (1 << count) - 1) >>> 0;
                u.rrLightDynamic.value = held.mask;
                u.rrDynOn.value = 1;
                this.dynamicHeld = (this.dynamicHeld || 0) + 1;
                return;
            }
        }
        if (!same) {
            this._dynSigNext = last || [];
            this._dynSig = sig;
            b.rrBakeCount.value = n; b.rrBakeMode.value = 3;
            b.rrBakeOrigin.value.set(region.origin); b.rrBakeVoxel.value = v;
            b.rrBakeCells.value[0] = nx; b.rrBakeCells.value[1] = ny; b.rrBakeCells.value[2] = nz;
            b.rrBakeTiles.value[0] = tx; b.rrBakeTiles.value[1] = ty;
            this._ensureReset(renderer);
            const previous = renderer.getRenderTarget(), autoClear = renderer.autoClear;
            renderer.autoClear = false;
            const block = Reactor3D.SceneUniformBlock;
            if (block) block._skip++;
            try {
                atlas.viewport.set(0, 0, w, h);
                renderer.setRenderTarget(atlas); renderer.render(bake.scene, bake.camera);
            } finally { if (block) block._skip--; renderer.autoClear = autoClear; renderer.setRenderTarget(previous); }
            this._dynAtlasBaked = atlas;
            this.dynamicBakes = (this.dynamicBakes || 0) + 1;
            const kept = this._dynHeld || (this._dynHeld = { refresh: 0, atlas: null, mask: 0, origin: [0, 0, 0] });
            kept.refresh = refresh; kept.atlas = atlas; kept.mask = mask >>> 0;
            kept.origin[0] = region.origin[0]; kept.origin[1] = region.origin[1]; kept.origin[2] = region.origin[2];
        }
        u.rrDynAtlas.value = atlas.texture;
        u.rrDynAtlasSize.value[0] = atlas.width; u.rrDynAtlasSize.value[1] = atlas.height;
        u.rrDynOrigin.value.set(region.origin);
        u.rrDynCells.value[0] = nx; u.rrDynCells.value[1] = ny; u.rrDynCells.value[2] = nz;
        u.rrDynTiles.value[0] = tx; u.rrDynTiles.value[1] = ty;
        u.rrDynVoxel.value = v;
        u.rrLightAll.value = (count >= 32 ? 0xffffffff : (1 << count) - 1) >>> 0;
        u.rrLightDynamic.value = mask >>> 0;
        u.rrDynOn.value = 1;
    },

    /**
     * The part of `base` the camera can see, on base's voxel grid: the
     * height of the visible meshes, and across, where the frustum meets
     * that slab (and the visible meshes reach). A voxel of margin all round
     * for the filter. Null when nothing is in view; `base` without a camera.
     */
    DYNAMIC_MARGIN: 2,
    /**
     * The moving lights' own grid, in tiles. A light without a shadow row
     * falls off smoothly over its whole reach (the start map's swinging
     * screen glows reach 75 tiles), so a tile a voxel draws it as the loop
     * does, for an eighth of the half-tile grid's work. A light with a
     * static shadow row stays in the loop (its shadow edges are sharp), as
     * does one a few voxels across.
     */
    DYNAMIC_VOXEL: 1,
    DYNAMIC_MIN_VOXELS: 4,
    dynamicShadowRows: false,
    dynamicRegion(base, voxel = this.VOXEL) {
        const camera = Reactor3D.activeCamera(), frustum = Reactor3D.viewFrustum();
        const scene = this._scene && this._scene.scene ? this._scene.scene() : null;
        // (Not narrowed to the view while a picture from elsewhere is drawn too: Reactor3D.extraViewFrustums.)
        const elsewhere = Reactor3D.extraViewFrustums && Reactor3D.extraViewFrustums.length > 0;
        if (!camera || !frustum || !scene || elsewhere || typeof THREE === "undefined") return voxel === this.VOXEL ? base : { origin: base.origin.slice(), dims: base.dims.map(d => Math.ceil(d * this.VOXEL / voxel)) };
        const v = voxel, [bx, by, bz] = base.origin;
        // The base's extent, counted in this grid's voxels.
        const bnx = Math.ceil(base.dims[0] * this.VOXEL / v), bny = Math.ceil(base.dims[1] * this.VOXEL / v), bnz = Math.ceil(base.dims[2] * this.VOXEL / v);
        const box = this._viewBox || (this._viewBox = { sphere: new THREE.Sphere(), a: new THREE.Vector3(), c: new THREE.Vector3() });
        // The lit meshes' box is kept for REGION_FRAMES (walking every mesh's
        // bounds each frame was a traversal of its own); the frustum is taken
        // every frame. A view the box once covered but a mesh has since left
        // bakes a little more than it needs to, not less.
        const kept = this._regionBox;
        if (kept && kept.scene === scene && this._frame - kept.frame < this.REGION_FRAMES && kept.children === scene.children.length) {
            return this.dynamicClip(base, kept.box, camera, voxel);
        }
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        const sphere = box.sphere;
        // Only what the lights reach: a lit material that is not self-lit
        // (a light's own glowing body is neither).
        const lit = material => { if (Array.isArray(material)) { for (const m of material) if (m && m.__reactorLit && !m.__reactorSelfLit) return true; return false; }
            return !!(material && material.__reactorLit && !material.__reactorSelfLit); };
        const visit = object => {
            if (!object.visible) return;
            const g = object.geometry;
            if (object.isMesh && g && g.boundingSphere && lit(object.material)) {
                {
                    // Its box, not its sphere: a floor or a wall is flat.
                    if (!g.boundingBox) g.computeBoundingBox();
                    const bb = g.boundingBox, e = object.matrixWorld.elements;
                    const cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2, cz = (bb.min.z + bb.max.z) / 2;
                    const hx = (bb.max.x - bb.min.x) / 2, hy = (bb.max.y - bb.min.y) / 2, hz = (bb.max.z - bb.min.z) / 2;
                    const wx = e[0] * cx + e[4] * cy + e[8] * cz + e[12], wy = e[1] * cx + e[5] * cy + e[9] * cz + e[13], wz = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
                    const ex = Math.abs(e[0]) * hx + Math.abs(e[4]) * hy + Math.abs(e[8]) * hz;
                    const ey = Math.abs(e[1]) * hx + Math.abs(e[5]) * hy + Math.abs(e[9]) * hz;
                    const ez = Math.abs(e[2]) * hx + Math.abs(e[6]) * hy + Math.abs(e[10]) * hz;
                    if (wx - ex < x0) x0 = wx - ex; if (wx + ex > x1) x1 = wx + ex;
                    if (wy - ey < y0) y0 = wy - ey; if (wy + ey > y1) y1 = wy + ey;
                    if (wz - ez < z0) z0 = wz - ez; if (wz + ez > z1) z1 = wz + ez;
                }
            }
            const children = object.children;
            for (let i = 0; i < children.length; i++) visit(children[i]);
        };
        visit(scene);
        const union = [x0, y0, z0, x1, y1, z1];
        this._regionBox = { scene, frame: this._frame, children: scene.children.length, box: union };
        return this.dynamicClip(base, union, camera, voxel);
    },
    REGION_FRAMES: 30,

    /** The lit meshes' box (`lit`), cut to where the frustum meets its slab, on base's grid of `voxel`. */
    dynamicClip(base, lit, camera, voxel) {
        let [x0, y0, z0, x1, y1, z1] = lit;
        const v = voxel, [bx, by, bz] = base.origin;
        const bnx = Math.ceil(base.dims[0] * this.VOXEL / v), bny = Math.ceil(base.dims[1] * this.VOXEL / v), bnz = Math.ceil(base.dims[2] * this.VOXEL / v);
        const box = this._viewBox;
        if (!(x1 > x0)) return null;
        y0 = Math.max(y0, by); y1 = Math.min(y1, by + bny * v);
        if (!(y1 > y0)) return null;
        // Where the frustum's four edges cross the slab.
        let fx0 = Infinity, fz0 = Infinity, fx1 = -Infinity, fz1 = -Infinity;
        const a = box.a, c = box.c, take = (x, z) => { if (x < fx0) fx0 = x; if (x > fx1) fx1 = x; if (z < fz0) fz0 = z; if (z > fz1) fz1 = z; };
        for (let k = 0; k < 4; k++) {
            const nxd = k & 1 ? 1 : -1, nyd = k & 2 ? 1 : -1;
            a.set(nxd, nyd, -1).unproject(camera); c.set(nxd, nyd, 1).unproject(camera);
            if (a.y >= y0 && a.y <= y1) take(a.x, a.z);
            if (c.y >= y0 && c.y <= y1) take(c.x, c.z);
            const dy = c.y - a.y;
            if (dy !== 0) for (const plane of [y0, y1]) {
                const t = (plane - a.y) / dy;
                if (t >= 0 && t <= 1) take(a.x + (c.x - a.x) * t, a.z + (c.z - a.z) * t);
            }
        }
        if (fx1 >= fx0) { x0 = Math.max(x0, fx0); x1 = Math.min(x1, fx1); z0 = Math.max(z0, fz0); z1 = Math.min(z1, fz1); }
        const m = this.DYNAMIC_MARGIN;
        const lo = (value, origin, count) => Math.max(0, Math.min(count, Math.floor((value - origin) / v) - m));
        const hi = (value, origin, count) => Math.max(0, Math.min(count, Math.ceil((value - origin) / v) + m));
        const i0 = lo(x0, bx, bnx), i1 = hi(x1, bx, bnx), j0 = lo(y0, by, bny), j1 = hi(y1, by, bny), k0 = lo(z0, bz, bnz), k1 = hi(z1, bz, bnz);
        if (i1 <= i0 || j1 <= j0 || k1 <= k0) return null;
        return { origin: [bx + i0 * v, by + j0 * v, bz + k0 * v], dims: [i1 - i0, j1 - j0, k1 - k0] };
    },

    /** Whether a bake program is compiled, starting its compile on the driver's threads if not. */
    bakeReady(renderer, bake) {
        if (bake.compiled) return true;
        if (!(renderer.compileAsync && renderer.extensions && renderer.extensions.has("KHR_parallel_shader_compile"))) { bake.compiled = true; return true; }
        if (!bake.compiling) {
            // With a picture of its own bound, as its draws have: the program three builds depends on what it
            // draws into. Compiled with whatever was bound (the screen, after the shadow rows), it was the screen's,
            // and the bake's first draw built its own on the spot (2.4 s of a first visit to North Haven, 2026-11-10).
            const previous = renderer.getRenderTarget();
            renderer.setRenderTarget(this._dynAtlas || this.compileTarget());
            try { bake.compiling = renderer.compileAsync(bake.scene, bake.camera).then(() => { bake.compiled = true; }, () => { bake.compiled = true; }); if (Reactor3D.ShaderWarmup.track) Reactor3D.ShaderWarmup.track(bake.compiling); }
            catch (error) { bake.compiled = true; }
            finally { renderer.setRenderTarget(previous); }
        }
        return !!bake.compiled;
    },
    /** A one-pixel picture to compile the bake against before its own exist. */
    compileTarget() {
        return this._compileTarget || (this._compileTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false }));
    },
    /** Pre-compile both shadowed and unshadowed volume bake programs during unseen arrival so the first baked light mid-walk never stalls ~95 ms. */
    warmAhead(renderer) {
        if (!this.on() || !renderer || !this.supported(renderer)) return;
        const b1 = this.bakeMaterial(true);
        if (b1) this.bakeReady(renderer, b1);
        const b0 = this.bakeMaterial(false);
        if (b0) this.bakeReady(renderer, b0);
    },

    frameStatic(renderer, mapScene, mapData, focus) {
        const u = this.uniforms();
        u.rrVolumeOn.value = 0;
        u.rrLightCached.value = 0;
        if (!this.on() || !renderer || !mapScene || !this.supported(renderer)) return;
        if (Reactor3D.SHADER_SPECIALIZE && !Reactor3D.mapShaderFeatures().lightVolume) return;
        if (this._scene !== mapScene || this._generation !== Reactor3D.contextGeneration) {
            this.reset(this._generation === Reactor3D.contextGeneration);
            this._scene = mapScene;
            this._generation = Reactor3D.contextGeneration;
            return;
        }
        const want = this.desired();
        // Glowing water is light this volume holds too: the volume then stands where that water can be in it.
        const water = Reactor3D.WaterLight.describe(mapData);
        if (water) focus = Reactor3D.WaterLight.focus(focus, mapData);
        let region = this.region(mapData, focus);
        if (water) Reactor3D.WaterLight.fit(region, water, focus);
        // The volume shown (or being laid) stays where it is while the focus is near where it was laid.
        const laid = this._back ? this._back.region : this._front ? this._front.region : null;
        if (laid && this.REGION_STEP > 0 && this.near(laid, region, this.REGION_STEP)) region = laid;
        else if (laid && this.REGION_STEP_WEAK > 0 && Reactor3D.tier && Reactor3D.tier() === "weak" && this.near(laid, region, this.REGION_STEP_WEAK)) region = laid;
        // (Kept on the region: one laid stays the same object, and nothing moves a region once its key is read.)
        const regionKey = region.key || (region.key = region.origin.join(",") + "/" + region.dims.join(","));
        const base = want.signature + "/" + regionKey;
        let signature = base + (water ? "/" + water.signature : "");
        // A bake under way for an earlier look of the water is let finish (a slider being dragged changes the
        // look every frame, and a bake started again every frame would never show): the next one takes the newest.
        if (this._back && this._back.base === base && this._back.water && water && this._back.signature !== signature) signature = this._back.signature;
        const regionHasLight = () => {
            const o = region.origin, d = region.dims, v = this.VOXEL;
            const x0 = o[0], y0 = o[1], z0 = o[2], x1 = x0 + d[0] * v, y1 = y0 + d[1] * v, z1 = z0 + d[2] * v;
            const lists = [want.statics, want.flickers, want.pulses];
            for (let li = 0; li < 3; li++) {
                const list = lists[li];
                if (!list) continue;
                for (let k = 0; k < list.length; k++) {
                    const p = list[k] && list[k].packed && list[k].packed.pos;
                    if (!p) return true;
                    const lx = p[0], ly = p[1], lz = p[2], lr = p[3] || 0;
                    const cx = lx < x0 ? x0 : (lx > x1 ? x1 : lx);
                    const cy = ly < y0 ? y0 : (ly > y1 ? y1 : ly);
                    const cz = lz < z0 ? z0 : (lz > z1 ? z1 : lz);
                    const dx = lx - cx, dy = ly - cy, dz = lz - cz;
                    if (dx * dx + dy * dy + dz * dz <= lr * lr) return true;
                }
            }
            return false;
        };
        const hasLights = !!water || ((want.statics.length + want.flickers.length + (want.pulses || []).length > 0) && (this.SKIP_EMPTY_REGION === false || regionHasLight()));
        const serves = this._front && (this._front.signature === signature || this.stillServes(this._front, want, regionKey, water));
        // Lights it serves as they are: a bake started for a row's coming and going is not needed.
        if (this._back && (this._back.lost || (serves && this._back.layer === 0 && this._back.signature !== signature))) { this.retire(this._back); this._back = null; }
        // The front serving but not what is wanted (a lamp gained its shadow): a bake of what is wanted is started.
        if (serves && !this._back && hasLights && this._front.signature !== signature && this.KEEP_LIT_BAKE && this.gainedShadow(this._front, want)) {
            this._back = this.makeVolume(region, want);
            Object.assign(this._back, { signature, base, water, waterMap: water ? mapData : null, regionKey });
        }
        // A bake under way while the front still serves is let finish; the next takes the newest look.
        const finishing = serves && this._back && this.KEEP_LIT_BAKE;
        if (finishing) {
            if (this.bakeSome(renderer, this._back)) { this.retire(this._front); this._front = this._back; this._back = null; }
        } else if (!serves && hasLights) {
            if (!this._back || this._back.signature !== signature) {
                this.retire(this._back);
                this._back = this.makeVolume(region, want);
                this._back.signature = signature;
                this._back.base = base;
                this._back.water = water;
                this._back.waterMap = water ? mapData : null;
                this._back.regionKey = regionKey;
            }
            if (this.bakeSome(renderer, this._back)) {
                this.retire(this._front);
                this._front = this._back;
                this._back = null;
            }
        }
        const front = this._front;
        if (!front) return;
        const wantCount = want.statics.length + want.flickers.length + (want.pulses ? want.pulses.length : 0);
        if (!hasLights && (wantCount > 0 || (front.regionKey && front.regionKey !== regionKey))) return;
        // Water that glowed when the front was baked and glows no longer: its light goes with the volume.
        if (front.water && !water) return;
        // Every light the front holds must still be what was baked; else the
        // volume sits out (all lights live) until the new one is ready.
        const count = u.rrLightCount.value;
        let cached = 0;
        for (let n = 0; n < 3; n++) {
            const held = n === 0 ? front.want.statics : n === 1 ? front.want.flickers : front.want.pulses;
            if (!held) continue;
            for (let k = 0; k < held.length; k++) {
                const record = held[k], now = this._records.get(record.id);
                if (!now || now.key !== record.key || !this.shadowServes(record.shadow, now.shadow, record.id)) return;
                if (now.present === this._frame && now.index >= 0 && now.index < count) cached |= 1 << now.index;
            }
        }
        const colours = u.rrVolumeFlickerColor.value;
        colours.fill(0);
        for (let k = 0; k < front.want.flickers.length; k++) {
            const record = front.want.flickers[k], now = this._records.get(record.id), c = record.packed.col, f = now ? now.flicker : 1;
            colours[k * 3] = c[0] * f; colours[k * 3 + 1] = c[1] * f; colours[k * 3 + 2] = c[2] * f;
        }
        const pulseColours = u.rrVolumePulseColor.value, radii = u.rrVolumePulseRadius.value;
        pulseColours.fill(0); radii.fill(0);
        const pulses = front.want.pulses || [];
        for (let k = 0; k < pulses.length; k++) {
            const now = this._records.get(pulses[k].id), c = pulses[k].packed.col, f = now ? now.flicker : 1;
            pulseColours[k * 3] = c[0] * f; pulseColours[k * 3 + 1] = c[1] * f; pulseColours[k * 3 + 2] = c[2] * f;
            radii[k] = now && now.radius > 0 ? now.radius : 0;
        }
        const [ox, oy, oz] = front.region.origin, [nx, ny, nz] = front.region.dims, v = this.VOXEL;
        u.rrVolumeOrigin.value[0] = ox; u.rrVolumeOrigin.value[1] = oy; u.rrVolumeOrigin.value[2] = oz;
        u.rrVolumeInvSize.value[0] = 1 / (nx * v); u.rrVolumeInvSize.value[1] = 1 / (ny * v); u.rrVolumeInvSize.value[2] = 1 / (nz * v);
        u.rrVolumeStatic.value = front.static.texture;
        u.rrVolumeFlicker.value = front.flicker ? front.flicker.texture : this.dummy3D();
        u.rrVolumePulse.value = front.pulse ? front.pulse.texture : this.dummy3D();
        u.rrLightCached.value = cached >>> 0;
        u.rrLightAll.value = (count >= 32 ? 0xffffffff : (1 << count) - 1) >>> 0;
        if (u.rrVolumeMask) u.rrVolumeMask.value = this.SKIP_EMPTY_CHANNELS ? ((front.want.flickers && front.want.flickers.length ? 1 : 0) | (pulses.length ? 2 : 0)) : 3;
        u.rrVolumeOn.value = 1;
    }
};

//-----------------------------------------------------------------------------
// The water's light
//
// A sheet that glows lights what stands round it: the shore, the ground,
// walls, pieces, plants and whoever walks by take its colour, less with
// distance. It is not a ring of lamps. The glowing water of a map is laid
// out as one small picture of the map (a texel a tile): each glowing sheet's
// wet cells spread outward a few tiles and coloured by the sheet, with the
// water's height beside it. The light volume's bake reads that picture at
// every voxel and fades it with height over (and under) the water, so the
// light stands in the same baked volume as the still lamps: a frame pays
// nothing for it once it is baked, it casts no shadows, and it is baked
// again only when a sheet's look, shape or level changes. However many
// sheets glow, the bake reads one texel.
Reactor3D.WaterLight = {
    enabled: true,
    /** How far the light spreads from the water's edge: three passes of a box this many tiles each way. */
    SPREAD: 3,
    /**
     * A thin sheet (a well, a crack of lava, a stream) has little water under
     * so wide a spread and would light nothing. Spread as widely, the most
     * water any cell of it has round it tells how thin it is: under THIN[0]
     * the box is one tile each way, under THIN[1] two, and what is found is
     * raised until its middle has as much as SHORE (a little under a
     * straight shore's half), never more than GAIN times. So a small pool
     * lights its rim about as a lake lights its bank, but only a few tiles
     * out: the reach goes with the size.
     */
    THIN: [0.08, 0.3],
    SHORE: 0.4,
    GAIN: 8,
    /**
     * A wide sheet (a lake) lights further than a pond: its water is spread
     * with a wider box, up to this many tiles each way a pass, for as long as
     * its middle still has water all round it at that width.
     */
    WIDE: 5,
    /**
     * The share of the water's light a surface takes as a sheen in the
     * water's own colour, whatever colour the surface is. Light falls on a
     * surface through the surface's colour: under a purple lake's light green
     * grass (which has no purple in it) only goes grey, and nothing on the
     * bank looks lit by the lake. A lighter surface takes more of it, a
     * black one a quarter.
     */
    SHEEN: 0.3,
    /** The sheen, before `#include <opaque_fragment>` of a lit material (injectWaterVolume): `rrLitBy` and `rrWaterShone` are what `rrLight` left. */
    SHEEN_GLSL: [
        "{",
        // How light the surface is: what it shows over the light that fell on it, by its strongest channel.
        "\tvec3 rrOwn = outgoingLight / max(rrLitBy, vec3(0.001));",
        "\toutgoingLight += rrWaterShone * (rrWaterSheen * (0.25 + 0.75 * clamp(max(rrOwn.r, max(rrOwn.g, rrOwn.b)), 0.0, 1.0)));",
        "}"
    ].join("\n"),
    /** How far over and under the surface it reaches, in tiles (a basin's slopes and a cave's roof take it). */
    ABOVE: 14,
    BELOW: 14,
    /** How many tiles from the volume's edge it fades out over, on a map larger than the volume. */
    EDGE: 6,
    /** The most sheets a map's light is made of: the brightest, then the largest. */
    MAX_SHEETS: 32,
    _memo: new WeakMap(),
    _spreads: new Map(),
    _serial: 0,
    _signatures: new Map(),

    /** What a sheet's spread depends on: where its water lies. */
    shapeKey(region) {
        return region.x0 + "," + region.y0 + "," + region.x1 + "," + region.y1 + "," + region.level + "," + (region.mask || "")
            + (region.path ? "," + JSON.stringify(region.path) : "");
    },

    /**
     * The glowing sheets of a map, or null when none glows: `{ signature, sheets,
     * width, height }`, each sheet `{ region, shade, low }` (`low` its lowest
     * surface). Worked out once per stored water list (an edit writes a new
     * list); the signature changes only when what the light depends on does.
     */
    describe(mapData) {
        if (!this.enabled) return null;
        const raw = mapData && mapData.reactor3d && mapData.reactor3d.water;
        if (!Array.isArray(raw) || !raw.length || typeof Reactor3D.waterOf !== "function" || typeof Reactor3D.waterShade !== "function") return null;
        if (this._memo.has(raw)) return this._memo.get(raw);
        const sheets = [];
        for (const region of Reactor3D.waterOf(mapData)) {
            if (!(region.glow > 0)) continue;
            const shade = Reactor3D.waterShade(region);
            if (!(shade.light > 0)) continue;
            let low = region.level;
            if (region.path) for (const point of region.path) low = Math.min(low, point[2]);
            sheets.push({ region, shade, low, cells: (region.x1 - region.x0 + 1) * (region.y1 - region.y0 + 1) });
        }
        let info = null;
        if (sheets.length) {
            sheets.sort((a, b) => b.shade.light - a.shade.light || b.cells - a.cells);
            sheets.length = Math.min(sheets.length, this.MAX_SHEETS);
            const key = mapData.width + "x" + mapData.height + ";" + sheets.map(sheet => this.shapeKey(sheet.region) + "|" + sheet.region.glow + "|" + (sheet.region.colour || "")).join(";");
            // One signature per look of the water, kept: a map entered again over a border (a new copy of
            // its data) finds its picture made already instead of making it in the crossing frame.
            let signature = this._signatures.get(key);
            if (!signature) {
                if (this._signatures.size >= 64) this._signatures.clear();
                signature = "water" + (++this._serial);
                this._signatures.set(key, signature);
            }
            info = { signature, sheets, width: mapData.width, height: mapData.height };
        }
        this._memo.set(raw, info);
        return info;
    },

    /** A running box of half-width `r` along the rows (`stride` 1) or the columns (`stride` w) of a w x h field, in place; past the field counts as dry. */
    box(field, w, h, stride, r, scratch) {
        const rows = stride === 1, lines = rows ? h : w, length = rows ? w : h, span = 2 * r + 1;
        for (let line = 0; line < lines; line++) {
            const start = rows ? line * w : line;
            let sum = 0;
            for (let i = 0; i < length; i++) scratch[i] = field[start + i * stride];
            for (let i = 0; i <= r && i < length; i++) sum += scratch[i];
            for (let i = 0; i < length; i++) {
                field[start + i * stride] = sum / span;
                if (i + r + 1 < length) sum += scratch[i + r + 1];
                if (i - r >= 0) sum -= scratch[i - r];
            }
        }
    },

    /**
     * How much of a sheet's water lies round each cell (`cover`, 1 well inside
     * it, a half at a straight shore, nothing a few tiles off), and the height
     * of that water as seen from the cell (`level`: a river's runs downhill),
     * over the sheet's box grown by the spread and cut to the map. A thin
     * sheet is spread less far and raised (THIN, SHORE, GAIN; `reach` and
     * `gain` say how). Kept per shape: a look that changes does not spread
     * the water again.
     */
    spread(region, mapData) {
        const key = this.shapeKey(region) + "@" + mapData.width + "x" + mapData.height;
        const known = this._spreads.get(key);
        if (known) return known;
        const pad = Math.max(this.SPREAD, this.WIDE) * 3 + 1;
        const x0 = Math.max(0, region.x0 - pad), y0 = Math.max(0, region.y0 - pad);
        const x1 = Math.min(mapData.width - 1, region.x1 + pad), y1 = Math.min(mapData.height - 1, region.y1 + pad);
        const w = x1 - x0 + 1, h = y1 - y0 + 1;
        const cover = new Float32Array(w * h), level = new Float32Array(w * h), scratch = new Float32Array(Math.max(w, h));
        const isRiver = !!(region.path && Reactor3D.riverCellLevel);
        // `level` holds each wet cell's height; spread like the cover, their ratio is the height seen from a cell.
        // For non-river water, level is constant everywhere so blurring it yields identical region.level after division.
        const layCover = reach => {
            cover.fill(0);
            for (let y = Math.max(y0, region.y0); y <= Math.min(y1, region.y1); y++) for (let x = Math.max(x0, region.x0); x <= Math.min(x1, region.x1); x++) {
                if (!Reactor3D.waterCovers(region, x, y)) continue;
                cover[(y - y0) * w + (x - x0)] = 1;
            }
            for (let pass = 0; pass < 3; pass++) { this.box(cover, w, h, 1, reach, scratch); this.box(cover, w, h, w, reach, scratch); }
            let most = 0;
            for (let i = 0; i < cover.length; i++) if (cover[i] > most) most = cover[i];
            return most;
        };
        let reach = this.SPREAD, most = layCover(reach);
        if (most > 0 && most < this.THIN[1]) { reach = most < this.THIN[0] ? 1 : 2; most = layCover(reach); }
        // A wide sheet reaches further, a tile at a time, while its middle is still whole.
        else while (most > 0.98 && reach < this.WIDE) {
            const wider = layCover(reach + 1);
            if (wider <= 0.98) { most = layCover(reach); break; }
            reach++; most = wider;
        }
        const gain = most > 0 ? Math.max(1, Math.min(this.GAIN, this.SHORE / most)) : 1;
        if (isRiver) {
            level.fill(0);
            for (let y = Math.max(y0, region.y0); y <= Math.min(y1, region.y1); y++) for (let x = Math.max(x0, region.x0); x <= Math.min(x1, region.x1); x++) {
                if (!Reactor3D.waterCovers(region, x, y)) continue;
                level[(y - y0) * w + (x - x0)] = Reactor3D.riverCellLevel(region, x, y);
            }
            for (let pass = 0; pass < 3; pass++) { this.box(level, w, h, 1, reach, scratch); this.box(level, w, h, w, reach, scratch); }
            for (let i = 0; i < cover.length; i++) {
                level[i] = cover[i] > 1e-5 ? level[i] / cover[i] : region.level;
                cover[i] = Math.min(1, cover[i] * gain);
            }
        } else {
            level.fill(region.level);
            for (let i = 0; i < cover.length; i++) cover[i] = Math.min(1, cover[i] * gain);
        }
        const made = { x0, y0, w, h, cover, level, reach, gain };
        if (this._spreads.size >= 48) this._spreads.clear();
        this._spreads.set(key, made);
        return made;
    },

    /**
     * The map's glowing water as a picture, a texel a tile, into `out` when it
     * fits: r, g, b the light the water gives a point at its own height
     * there, a the height of that water.
     */
    build(mapData, info, out) {
        const W = info.width, H = info.height, n = W * H;
        const data = out && out.length === n * 4 ? out : new Float32Array(n * 4);
        data.fill(0);
        const weight = this._weights && this._weights.length === n ? this._weights : (this._weights = new Float32Array(n));
        weight.fill(0);
        for (const sheet of info.sheets) {
            const s = this.spread(sheet.region, mapData), shade = sheet.shade;
            const r = shade.neon[0] * shade.light, g = shade.neon[1] * shade.light, b = shade.neon[2] * shade.light;
            for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
                const cover = s.cover[y * s.w + x];
                if (cover <= 1e-4) continue;
                // A faint glow stays close to its water; a strong one reaches out.
                const f = Math.pow(cover, shade.shape), at = (s.y0 + y) * W + s.x0 + x;
                data[at * 4] += r * f; data[at * 4 + 1] += g * f; data[at * 4 + 2] += b * f;
                data[at * 4 + 3] += s.level[y * s.w + x] * f;
                weight[at] += f;
            }
        }
        for (let i = 0; i < n; i++) if (weight[i] > 0) data[i * 4 + 3] /= weight[i];
        return data;
    },

    /** The picture as the texture the bake reads (half floats, filtered), written again only for another `info`. */
    texture(mapData, info) {
        if (typeof THREE === "undefined") return null;
        let held = this._texture;
        if (held && held.signature === info.signature && held.width === info.width && held.height === info.height) return held.texture;
        const data = this._field = this.build(mapData, info, this._field);
        const n = info.width * info.height * 4;
        if (!held || held.width !== info.width || held.height !== info.height) {
            if (held) held.texture.dispose();
            const texture = new THREE.DataTexture(new Uint16Array(n), info.width, info.height, THREE.RGBAFormat, THREE.HalfFloatType);
            texture.minFilter = texture.magFilter = THREE.LinearFilter;
            texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
            texture.generateMipmaps = false;
            held = this._texture = { texture, width: info.width, height: info.height, signature: "" };
        }
        const half = held.texture.image.data;
        for (let i = 0; i < n; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
        held.texture.needsUpdate = true;
        held.signature = info.signature;
        return held.texture;
    },

    /**
     * The picture of a map beside the one played (past a border), made in idle time while the map
     * played has no glowing water of its own using the picture: crossing into it then makes nothing
     * (7 ms of the crossing frame into North Haven on an integrated GPU).
     */
    prepare(mapData, played) {
        if (this._preparing || !mapData || this.describe(played)) return;
        const info = this.describe(mapData), held = this._texture;
        if (!info || (held && held.signature === info.signature && held.width === info.width && held.height === info.height)) return;
        this._preparing = true;
        const later = typeof requestIdleCallback === "function" ? fn => requestIdleCallback(fn, { timeout: 1000 }) : fn => setTimeout(fn, 0);
        later(() => {
            this._preparing = false;
            const now = typeof $dataMap !== "undefined" ? $dataMap : null, again = this.describe(mapData);
            if (again && !this.describe(now)) this.texture(mapData, again);
        });
    },

    /** How high the focus may stand before the volume is raised with it: under this the volume stays where every map's does. */
    RISE: 12,

    /**
     * Where the volume is centred on a map whose water glows: the view's own
     * focus when its owner names one (the editor's orbit target, in steps of
     * eight tiles so a pan does not bake at every tile), else the focus given
     * (the player). `standY` is the height of the ground there. `groundY`,
     * which the volume is hung from, is 0 (where a map without glowing water
     * hangs it, so its lamps are cached the same) until the focus stands more
     * than RISE over that: the water's light exists only in the volume, and
     * high ground would otherwise be out of the top of it.
     */
    focus(given, mapData) {
        const out = this._focus || (this._focus = { x: 0, y: 0, groundY: 0, standY: 0 });
        const S = Reactor3D.Shadows;
        let point = null;
        if (S && typeof S.focus === "function") { try { point = S.focus(); } catch (error) { point = null; } }
        if (point && Number.isFinite(point.x) && Number.isFinite(point.z)) {
            out.x = Math.round(point.x / 8) * 8; out.y = Math.round(point.z / 8) * 8;
            out.standY = Number.isFinite(point.y) ? point.y : 0;
        } else {
            if (!given) return given;
            out.x = given.x; out.y = given.y;
            out.standY = Number.isFinite(given.groundY) ? given.groundY
                : typeof Reactor3D.terrainHeightAt === "function" && mapData ? Reactor3D.terrainHeightAt(mapData, (given.x || 0) + 0.5, (given.y || 0) + 0.5) || 0 : 0;
        }
        out.groundY = Math.max(0, out.standY - this.RISE);
        return out;
    },

    /**
     * Lower a volume's floor so the glowing sheets inside its box are in it
     * (a lake in a basin lies under the ground the volume is hung from),
     * never so far that the focus's own ground and a storey over it leave
     * the top.
     */
    fit(region, info, focus) {
        const v = Reactor3D.LightVolume.VOXEL, x0 = region.origin[0], z0 = region.origin[2];
        const x1 = x0 + region.dims[0] * v, z1 = z0 + region.dims[2] * v;
        let low = Infinity;
        for (const sheet of info.sheets) {
            const r = sheet.region;
            if (r.x1 + 1 < x0 || r.x0 > x1 || r.y1 + 1 < z0 || r.y0 > z1) continue;
            if (sheet.low < low) low = sheet.low;
        }
        if (low === Infinity) return region;
        const ground = focus && Number.isFinite(focus.standY) ? focus.standY : focus && Number.isFinite(focus.groundY) ? focus.groundY : 0;
        const floor = Math.floor((low - 2) / 4) * 4, least = Math.ceil((ground + 12 - region.dims[1] * v) / 4) * 4;
        region.origin[1] = Math.max(least, Math.min(region.origin[1], floor));
        return region;
    },

    /** The bake's uniforms for the water: the picture, the map's size and the reach over and under, the box the light is whole in, and the tiles it fades out over past that box (0: no water glows). */
    bakeUniforms() {
        return { rrBakeWater: { value: null }, rrBakeWaterMap: { value: new Float32Array(4) }, rrBakeWaterBox: { value: new Float32Array(4) }, rrBakeWaterEdge: { value: 0 } };
    },

    BAKE_GLSL: [
        "uniform highp sampler2D rrBakeWater;",
        "uniform vec4 rrBakeWaterMap;",
        "uniform vec4 rrBakeWaterBox;",
        "uniform float rrBakeWaterEdge;",
        "vec3 rrBakeWaterLight(vec3 p) {",
        "\tvec4 e = texture2D(rrBakeWater, p.xz * rrBakeWaterMap.xy);",
        "\tfloat dy = p.y - e.a;",
        "\tfloat f = pow(max(0.0, 1.0 - (dy >= 0.0 ? dy / rrBakeWaterMap.z : -dy / rrBakeWaterMap.w)), 1.5);",
        // Toward the edge of a volume that does not hold the whole map the light fades out rather than stop at a line.
        "\tfloat edge = min(min(p.x - rrBakeWaterBox.x, rrBakeWaterBox.z - p.x), min(p.z - rrBakeWaterBox.y, rrBakeWaterBox.w - p.z));",
        "\treturn e.rgb * (f * clamp(1.0 + edge / rrBakeWaterEdge, 0.0, 1.0));",
        "}"
    ].join("\n"),

    /** Before a volume's layers are baked: its water (`volume.water`, from describe) into the bake's uniforms. */
    loadBake(uniforms, volume) {
        const info = volume && volume.water, texture = info ? this.texture(volume.waterMap, info) : null;
        uniforms.rrBakeWaterEdge.value = texture ? this.EDGE : 0;
        if (!texture) return;
        uniforms.rrBakeWater.value = texture;
        const map = uniforms.rrBakeWaterMap.value;
        map[0] = 1 / info.width; map[1] = 1 / info.height; map[2] = this.ABOVE; map[3] = this.BELOW;
        this.wholeBox(volume.region, info, uniforms.rrBakeWaterBox.value);
    },

    /**
     * The box of the map (x0, z0, x1, z1) a volume holds the water's light
     * whole in, into `box`: its own box drawn in by EDGE on each side that
     * does not lie on the map's edge. Past it the bake fades the light out
     * over EDGE tiles, and the lit shader fades the far light in the same.
     */
    wholeBox(region, info, box) {
        const v = Reactor3D.LightVolume.VOXEL, x0 = region.origin[0], z0 = region.origin[2];
        const x1 = x0 + region.dims[0] * v, z1 = z0 + region.dims[2] * v;
        box[0] = x0 > 0 ? x0 + this.EDGE : -1e6; box[1] = z0 > 0 ? z0 + this.EDGE : -1e6;
        box[2] = x1 < info.width ? x1 - this.EDGE : 1e6; box[3] = z1 < info.height ? z1 - this.EDGE : 1e6;
        return box;
    },

    /**
     * Each frame, after the volume shown is settled: the water's light for
     * the lit shader to read where that volume does not hold it. The volume
     * is a box round the focus (64 tiles on a larger map), and a glowing lake
     * is seen from much further: past the box, over or under it, and while
     * the volume is set aside or cannot be made on this renderer, a surface
     * reads the same picture the bake does, one texel, with the bake's own
     * falloff. `uniforms` are the light's, `volumes` the LightVolume. The
     * picture is the one the newest bake reads; it is made here only when no
     * bake is there to make it (a bake keeps the picture it began with).
     */
    loadFar(uniforms, mapData, volumes) {
        const info = this.describe(mapData);
        if (!info) { uniforms.rrWaterFarEdge.value = 0; return; }
        let held = this._texture;
        let fits = !!held && held.width === info.width && held.height === info.height;
        if (!volumes._back && !(fits && held.signature === info.signature)) {
            this.texture(mapData, info);
            held = this._texture;
            fits = !!held && held.width === info.width && held.height === info.height;
        }
        if (!fits) { uniforms.rrWaterFarEdge.value = 0; return; }
        uniforms.rrWaterFar.value = held.texture;
        if (uniforms.rrWaterSheen) uniforms.rrWaterSheen.value = this.SHEEN;
        const map = uniforms.rrWaterFarMap.value, box = uniforms.rrWaterFarBox.value;
        map[0] = 1 / info.width; map[1] = 1 / info.height; map[2] = this.ABOVE; map[3] = this.BELOW;
        uniforms.rrWaterFarEdge.value = this.EDGE;
        // Where the volume shown holds the light whole; nowhere when it is off or was baked before the water glowed.
        const front = volumes._front;
        if (uniforms.rrVolumeOn.value && front && front.water) this.wholeBox(front.region, front.water, box);
        else { box[0] = box[1] = 1e6; box[2] = box[3] = -1e6; }
    }
};

//-----------------------------------------------------------------------------
// The halo
//
// A thing that shines brightly bleeds light into the picture round it: the
// rim of a glowing lake lies over its bank, over the reeds and over whoever
// stands in front of it. Only what feeds the halo is drawn for it, so the
// rest of the picture is left exactly as it was: each feeder is a mesh of a
// shining surface (`feed`), drawn alone into a target a quarter the pass's
// size each way, in the colour and strength it gives, behind whatever the
// pass's depth has in front of it (the haze's own test). That small picture
// is halved LEVELS times and gathered back up, each size a wider and softer
// copy, and the sum is laid over the pass as a screen: a dark bank takes all
// of it, a sunlit one a little, nothing goes past white, and a pixel the sum
// does not reach is not written. Drawn with the lights' haze
// (`HalfHaze.take` / `draw`), so it is in the game's passes and the
// editor's view alike and off wherever the haze's quarter-size pass is. A
// map where nothing feeds it draws no pass and holds no target.
//
// Glowing liquids feed it (MapScene.addWaterHaze; the strength is
// waterShade's `halo`). Anything else that shines can: make a mesh of its
// surface with `surfaceMaterial({ colour, strength })`, or with any material
// built through `HalfHaze.shader` that writes the light it gives, hand it to
// `feed` with the scene's light bodies group, and show it while it shines.
Reactor3D.Halo = {
    /** A quality switch, with the lights' others (HalfHaze, HalfLight, SHADOWS): false draws no halo and keeps no target. */
    enabled: true,
    /** The most the halo adds where a feeder at full strength fills the view (as drawn, 0-1), before the screen. */
    STRENGTH: 0.9,
    /** How many times the quarter-size picture is halved; the widest copy spreads about a tenth of the picture's height. */
    LEVELS: 4,
    /** Each size's share of the halo, tightest first (one per level; they sum to 1). */
    SHARES: [0.2, 0.25, 0.27, 0.28],
    /** Frames without a feeder before the targets are let go. */
    IDLE_FRAMES: 120,
    _targets: null,
    _idle: 0,
    _passes: 0,
    _draws: 0,

    /**
     * A mesh of `geometry` standing at `matrix` (world) that feeds the halo,
     * kept with `bodies` (a scene's light bodies group) in a group of its own
     * that no draw of the scene shows: only `draw` does. Returns the mesh;
     * its `visible` says whether it shines now.
     */
    feed(bodies, geometry, material, matrix) {
        let group = bodies.userData.rrHalo;
        if (!group) {
            group = bodies.userData.rrHalo = new THREE.Group();
            group.name = "halo-feeders";
            group.visible = false;
            bodies.add(group);
        }
        const mesh = new THREE.Mesh(geometry, material);
        if (matrix) mesh.matrix.copy(matrix);
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
        return mesh;
    },

    /**
     * A shining surface as the halo takes it: one flat colour times its
     * strength (`shared`: `{ colour: { value: Color }, strength: { value } }`,
     * the owner's live values), gone where the surface meets the shore (a
     * sheet's `rrDepth`; a surface without one gives everywhere).
     */
    surfaceMaterial(shared) {
        const haze = Reactor3D.HalfHaze.uniforms();
        const material = new THREE.ShaderMaterial({
            uniforms: {
                rrHazeDepth: haze.rrHazeDepth, rrHazeDepthScale: haze.rrHazeDepthScale, rrHazeDepthPick: haze.rrHazeDepthPick, rrHazeDepthOn: haze.rrHazeDepthOn,
                colour: shared.colour, strength: shared.strength
            },
            vertexShader: [
                "attribute float rrDepth;",
                "varying float vRRDepth;",
                "void main() {",
                "\tvRRDepth = rrDepth;",
                "\tgl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
                "}"
            ].join("\n"),
            fragmentShader: Reactor3D.HalfHaze.shader([
                "uniform vec3 colour;",
                "uniform float strength;",
                "varying float vRRDepth;",
                "void main() {",
                "\tgl_FragColor = vec4(colour * (strength * smoothstep(0.0, 0.3, vRRDepth)), 1.0);",
                "}"
            ].join("\n")),
            blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false,
            side: THREE.DoubleSide, forceSinglePass: true, fog: false
        });
        Reactor3D.HalfHaze.enableMapFog(material);
        // A surface with no depth of its own under it (no `rrDepth`) gives everywhere.
        material.defaultAttributeValues = { rrDepth: [1] };
        return material;
    },

    /**
     * What feeds the halo from a scene's light bodies this frame: the
     * feeders' group when the halo is on and one of them shines, else null.
     * Asked once a pass; after IDLE_FRAMES passes with nothing, the targets go.
     */
    sources(bodies) {
        // A Quality level may set the halo aside (Reactor3D.Quality.halo).
        const Q = Reactor3D.Quality, wanted = this.enabled && !(Q && Q.halo && !Q.halo());
        const group = wanted && bodies ? bodies.userData.rrHalo : null;
        if (group) {
            const list = group.children;
            for (let i = 0; i < list.length; i++) if (list[i].visible) { this._idle = 0; return group; }
        }
        if (this._targets && ++this._idle > this.IDLE_FRAMES) this.dispose();
        return null;
    },

    /** The quarter-size picture and its halvings, made for the size asked. */
    targets(w, h) {
        let list = this._targets;
        if (list && list[0].width === w && list[0].height === h && list.length === this.LEVELS + 1) return list;
        this.dispose();
        list = this._targets = [];
        for (let i = 0; i <= this.LEVELS; i++) {
            const target = new THREE.WebGLRenderTarget(Math.max(1, Math.ceil(w / (1 << i))), Math.max(1, Math.ceil(h / (1 << i))), {
                type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
                minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
            list.push(target);
        }
        return list;
    },

    dispose() {
        for (const target of this._targets || []) target.dispose();
        this._targets = null;
        this._idle = 0;
    },

    /** What it holds and did last, for a test or a measurement. */
    state() {
        return { enabled: this.enabled, targets: this._targets ? this._targets.length : 0, size: this._targets ? [this._targets[0].width, this._targets[0].height] : null,
            passes: this._passes, draws: this._draws };
    },

    /** The full-screen programs: halve, gather up (added to what a size already holds), the last gather (written), and the screen onto the pass. */
    quads() {
        if (this._quads) return this._quads;
        const vertex = "varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";
        const quad = (fragment, uniforms, blend) => {
            const material = new THREE.ShaderMaterial(Object.assign({ uniforms, vertexShader: vertex, fragmentShader: fragment, depthTest: false, depthWrite: false }, blend));
            const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
            mesh.frustumCulled = false;
            const scene = new THREE.Scene();
            scene.add(mesh);
            return { material, scene, uniforms };
        };
        // Halved: the texel under each pixel and its four diagonal neighbours (each a filtered four), so a thin feeder does not flicker.
        const down = [
            "uniform sampler2D map;",
            "uniform vec2 texel;",
            "varying vec2 vUv;",
            "void main() {",
            "\tvec3 c = texture2D(map, vUv).rgb * 4.0 + texture2D(map, vUv + texel).rgb + texture2D(map, vUv - texel).rgb",
            "\t\t+ texture2D(map, vUv + vec2(texel.x, -texel.y)).rgb + texture2D(map, vUv - vec2(texel.x, -texel.y)).rgb;",
            "\tgl_FragColor = vec4(c * 0.125, 1.0);",
            "}"
        ].join("\n");
        // Gathered up: a tent over the smaller size, so no texel of it shows as a block.
        const up = [
            "uniform sampler2D map;",
            "uniform vec2 texel;",
            "uniform float weight;",
            "varying vec2 vUv;",
            "void main() {",
            "\tvec3 c = texture2D(map, vUv + vec2(-2.0, 0.0) * texel).rgb + texture2D(map, vUv + vec2(2.0, 0.0) * texel).rgb",
            "\t\t+ texture2D(map, vUv + vec2(0.0, -2.0) * texel).rgb + texture2D(map, vUv + vec2(0.0, 2.0) * texel).rgb",
            "\t\t+ 2.0 * (texture2D(map, vUv + vec2(-1.0, -1.0) * texel).rgb + texture2D(map, vUv + vec2(1.0, -1.0) * texel).rgb",
            "\t\t+ texture2D(map, vUv + vec2(-1.0, 1.0) * texel).rgb + texture2D(map, vUv + vec2(1.0, 1.0) * texel).rgb);",
            "\tgl_FragColor = vec4(c * (weight / 12.0), 1.0);",
            "}"
        ].join("\n");
        // Onto the pass: nothing where the halo does not reach (the pixel is not written), a grain under one
        // step of the screen elsewhere so a wide dim halo over a dark bank does not band.
        const screen = [
            "uniform sampler2D map;",
            "uniform float strength;",
            "varying vec2 vUv;",
            "void main() {",
            "\tvec3 h = min(texture2D(map, vUv).rgb * strength, vec3(1.0));",
            "\tif (max(h.r, max(h.g, h.b)) < 0.002) discard;",
            "\tfloat grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;",
            "\tgl_FragColor = vec4(max(h + grain / 255.0, vec3(0.0)), 0.0);",
            "}"
        ].join("\n");
        const added = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
            blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true };
        const sample = () => ({ map: { value: null }, texel: { value: new THREE.Vector2() }, weight: { value: 1 } });
        this._quads = {
            camera: new THREE.Camera(),
            down: quad(down, sample(), { blending: THREE.NoBlending }),
            up: quad(up, sample(), added),
            last: quad(up, sample(), { blending: THREE.NoBlending }),
            // A screen: what is there plus the halo's share of what is left to white; the pass's alpha as it was.
            screen: quad(screen, { map: { value: null }, strength: { value: this.STRENGTH } }, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
                blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, transparent: true })
        };
        return this._quads;
    },

    /**
     * The halo of `feeders` (from `sources`) onto `target`, the pass just
     * drawn: called by `HalfHaze.draw` while the haze's depth uniforms hold
     * the pass's depth at `w` by `h`, its own size.
     */
    draw(renderer, target, camera, feeders, w, h, fog) {
        const levels = this.targets(w, h), quads = this.quads(), shares = this.SHARES, n = this.LEVELS;
        const autoClear = renderer.autoClear, clearColour = renderer.getClearColor(this._clear || (this._clear = new THREE.Color())), clearAlpha = renderer.getClearAlpha();
        let passes = 0;
        try {
            renderer.setRenderTarget(levels[0]);
            renderer.setClearColor(0x000000, 0);
            renderer.clear(true, false, false);
            renderer.autoClear = false;
            const rInfo = renderer.info && renderer.info.render;
            const autoReset = !renderer.info || renderer.info.autoReset !== false;
            const callsBefore = rInfo ? rInfo.calls : -1;
            let mapFog = fog;
            if (mapFog === undefined) {
                let root = feeders;
                while (root && !root.isScene) root = root.parent;
                mapFog = root && root.fog ? root.fog : null;
            }
            feeders.visible = true;
            try {
                if (mapFog) {
                    const fogScene = this._fogScene || (this._fogScene = new THREE.Scene());
                    fogScene.fog = mapFog;
                    fogScene.matrixWorldAutoUpdate = false;
                    feeders.updateMatrixWorld();
                    fogScene.children.push(feeders);
                    try { renderer.render(fogScene, camera); } finally { fogScene.children.length = 0; fogScene.fog = null; }
                } else {
                    renderer.render(feeders, camera);
                }
            } finally { feeders.visible = false; }
            if (rInfo && (autoReset ? rInfo.calls === 0 : rInfo.calls <= callsBefore)) { renderer.setRenderTarget(target); return; }
            const block = Reactor3D.SceneUniformBlock;
            if (block) block._skip++;
            try {
                for (let i = 1; i <= n; i++) {
                    const from = levels[i - 1], u = quads.down.uniforms;
                    u.map.value = from.texture; u.texel.value.set(1 / from.width, 1 / from.height);
                    renderer.setRenderTarget(levels[i]);
                    renderer.render(quads.down.scene, quads.camera); passes++;
                }
                // Each size takes the wider ones, weighted so the sizes end with their shares.
                for (let i = n - 1; i >= 1; i--) {
                    const from = levels[i + 1], u = quads.up.uniforms;
                    u.map.value = from.texture; u.texel.value.set(0.5 / from.width, 0.5 / from.height); u.weight.value = shares[i] / shares[i - 1];
                    renderer.setRenderTarget(levels[i]);
                    renderer.render(quads.up.scene, quads.camera); passes++;
                }
                const first = levels[1], lu = quads.last.uniforms;
                lu.map.value = first.texture; lu.texel.value.set(0.5 / first.width, 0.5 / first.height); lu.weight.value = shares[0];
                renderer.setRenderTarget(levels[0]);
                renderer.render(quads.last.scene, quads.camera); passes++;
                quads.screen.uniforms.map.value = levels[0].texture;
                quads.screen.uniforms.strength.value = this.STRENGTH;
                renderer.setRenderTarget(target);
                renderer.render(quads.screen.scene, quads.camera); passes++;
            } finally {
                if (block) block._skip--;
            }
        } finally {
            renderer.autoClear = autoClear;
            renderer.setClearColor(clearColour, clearAlpha);
            this._passes = passes;
            this._draws++;
        }
    }
};

//-----------------------------------------------------------------------------
// Half-size lighting
//
// The light a surface takes is a function of where it stands (the loop, the
// volumes, the shadow rows: `rrLight(p)`), with no texture in it, so it can
// be worked out on a coarser grid than the picture without anyone seeing the
// seams, and once per pixel rather than once per surface drawn over it. The
// map's pass is drawn in two: first every surface whose colour is simply
// its picture times that light, unlit (`twin`); then the light,
// from the depth those surfaces left, at a quarter size each way; then
// the pass multiplied by it; then everything else, lit as before (a
// reflective finish, a flash, a glow, glass and haze, anything that does
// not write depth). A tree's leaves lie six deep on the start map: the loop
// ran for all six.
//
// The unlit surfaces go to a target of their own sharing the pass's depth
// (`albedoFor`); the pass stores sRGB bytes, so the combine takes each
// back to linear, multiplies, and encodes again into the pass, as the lit
// program did. The light is a quarter of the size each way: at the edge of
// a model it is filtered from its neighbours.
//
// Water lays its tint over the lit colour (injectWaterVolume), and glowing
// water a sheen in its own colour that goes with how light the surface is
// (WaterLight.SHEEN_GLSL): neither multiplies, so the twin draws without
// them and the combine lays both on after the light, in the lit program's
// order, at the point the pass's depth gives. The sheen's share of the
// glowing water's light is worked out with the light, into a second target
// of its size, and filtered up with the same weights.

// A pixel of the pass, back to the world point its depth holds.
const HALF_LIGHT_WORLD = [
    "uniform highp sampler2D rrLightDepth;",
    "uniform mat4 rrLightInvViewProj;",
    "vec3 rrLightWorld(ivec2 texel, ivec2 size) {",
    "\tvec2 uv = (vec2(texel) + 0.5) / vec2(size);",
    "\tvec4 world = rrLightInvViewProj * vec4(uv * 2.0 - 1.0, texelFetch(rrLightDepth, texel, 0).r * 2.0 - 1.0, 1.0);",
    "\treturn world.xyz / world.w;",
    "}"
];
// What a subtree holds for the split (HalfLight.begin).
const SPLIT_DEFERRED = 1, SPLIT_FORWARD = 2, SPLIT_KEEP = 4, SPLIT_GONE = 8;
const HALF_LIGHT_SRGB = [
    "vec3 rrToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }",
    "vec3 rrToSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }"
].join("\n");
// Exact-to-8-bit (<0.13 LSB max error across [0,1]) branchless sRGB conversion without transcendental pow().
const HALF_LIGHT_SRGB_FAST = [
    "vec3 rrToLinear(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }",
    "vec3 rrToSrgb(vec3 c) { vec3 s1 = sqrt(c); vec3 s2 = sqrt(s1); vec3 s3 = sqrt(s2); return max(vec3(0.0), 0.662002687 * s1 + 0.684122060 * s2 - 0.323583601 * s3 - 0.022541147 * c); }"
].join("\n");
Reactor3D.HalfLight = {
    enabled: true,
    /**
     * Only where the light's cost is the GPU's: an integrated GPU (the weak
     * tier), where the split saves 3 to 8 ms a frame. A discrete GPU draws the
     * light per pixel faster than the split's bookkeeping costs the CPU (its
     * second walk and draw of the scene, the twins): North Haven at 144 Hz on
     * an RTX 3060 laptop, 12.3 to 10.3 ms a refresh with an update, frame
     * median 13.8 to 6.9 ms, the GPU 3 to about 4 ms. False splits on every tier.
     */
    WEAK_ONLY: true,
    // Not on a weak GPU that shades fast (Intel Xe): no GPU saved there, 1.6-2 ms of CPU spent (Reactor3D.fastShading).
    SKIP_ON_FAST_SHADING: true,
    /** Minimum active non-sun local lights before HalfLight's multi-pass deferred overhead pays off over Direct Forward. 0 always splits. */
    MIN_LOCAL_LIGHTS: 4,
    // A quarter each way: measured beside the full-size light, only the rim
    // of a model against a much brighter or darker ground tells them apart.
    SCALE: 0.25,
    _programs: {},
    _twinId: 1e9,

    /** Whether a material's colour is its picture times the light, so it can take the light afterwards. */
    deferrable(material) {
        if (!material || !material.__reactorLit || material.__reactorSelfLit || !material.visible) return false;
        // Foliage with a glowing tip adds its own colour over the light (reactor_3d_foliage.js).
        if (material.colorWrite === false || material.__reactorGhost || material.__reactorWater || material.__reactorGlowTip) return false;
        if (material.blending !== THREE.NormalBlending) return false;
        // Translucent surfaces that do not write depth sit over what is behind them.
        if (material.transparent && !material.depthWrite) return false;
        if (Reactor3D.shineOf(material)) return false;
        const blend = material.userData && material.userData.rrBlend;
        if (blend && blend.value && blend.value.w > 0) return false;
        return true;
    },

    /**
     * The same material without the light: a program of its own (a uniform
     * switch left the whole loop's cost in the program, measured), sharing
     * everything else by inheritance: its picture, colour, flags, version
     * (so it recompiles with the original), its per-material uniforms.
     */
    twin(material) {
        const known = material.__rrUnlitTwin;
        if (known && known.__rrTwinOf === material) return known;
        const twin = Object.create(material);
        Object.defineProperty(twin, "id", { value: this._twinId++ });
        // The original's version, read and written through: `needsUpdate` on
        // the twin (`this.version++`) would otherwise give it a version of its
        // own, and it would stop recompiling with the original.
        Object.defineProperty(twin, "version", { get() { return material.version; }, set(value) { material.version = value; } });
        twin.uuid = THREE.MathUtils.generateUUID();
        twin._listeners = {};
        twin.__rrTwinOf = material;
        // Map fog runs post-lighting in HalfLight.finish (`finishGlsl`), not pre-lighting in the albedo pass.
        twin.fog = false;
        // Its own program, so its own warmup record (Reactor3D.ShaderWarmup): one read through from the original
        // (warmed in a pass that draws it lit) let the twin skip the warmup and compile inside its first draw.
        twin.__rrWarm = undefined;
        twin.__rrWarmMap = undefined;
        twin.__rrSeen = 0;
        twin.customProgramCacheKey = function() {
            const base = material.customProgramCacheKey.call(this);
            return base.replace(/\|shadows\d+/g, "") + "|unlit";
        };
        twin.onBeforeCompile = function(shader, renderer) {
            material.onBeforeCompile.call(this, shader, renderer);
            // The water's sheen and tint go over the lit colour: the combine lays them on (`finishGlsl`).
            // A model keeps its facing: the quarter-size light knows no normals, so its picture takes
            // the local lights' and the sky's share of it (rrFaceShare) and the combine multiplies the rest.
            shader.fragmentShader = shader.fragmentShader
                .replace("if (rrSelfLit < 1.0) diffuseColor.rgb *= mix(rrLight(vRRWorldPos), vec3(1.0), rrSelfLit);",
                    Reactor3D.facesLight(this) ? "if (rrFace > 0.0 && rrSelfLit < 1.0) diffuseColor.rgb *= rrFaceShare(rrFaceN);" : "")
                .replace("vec3 rrLightTerm = mix(rrLight(vRRWorldPos), vec3(1.0), rrSelfLit);", "vec3 rrLightTerm = vec3(1.0);")
                // A glow and a sheen go in before the combine multiplies by the light: divided by about that light.
                .replace(/outgoingLight \+= rrEmissive/g, "outgoingLight += (1.0 / rrLightGuess()) * rrEmissive")
                .replace("outgoingLight += (rrAmbient + rrCSun)", "outgoingLight += (1.0 / rrLightGuess()) * (rrAmbient + rrCSun)")
                .replace("outgoingLight += rrHC * rrHNL", "outgoingLight += (1.0 / rrLightGuess()) * rrHC * rrHNL")
                .replace(Reactor3D.WaterLight.SHEEN_GLSL + "\n", "")
                .replace("outgoingLight = rrWaterTint(outgoingLight);", "");
        };
        material.__rrUnlitTwin = twin;
        return twin;
    },

    /**
     * Before the pass's draw: the surfaces that will take the light
     * afterwards are drawn alone and unlit. Returns the split, or null to
     * draw the pass as it was.
     *
     * Read from the scene's one walk (Reactor3D.SceneWalk). Each half hides
     * what has no part in it as whole subtrees, the largest it can (a
     * model's whole tree, the foliage, the doors), not object by object:
     * three walks every visible object of each half, and every reader of
     * the walk after this one passes a hidden subtree over in one step.
     */
    begin(renderer, scene, target) {
        if (!this.enabled || (this.WEAK_ONLY && Reactor3D.tier() !== "weak") || !target || !target.depthTexture || target.samples > 0 || !scene || !scene.isScene) return null;
        // A scene lit from uniforms of its own (a battle room's) has no part in the split: the light worked out
        // afterwards is the map's (`Reactor3D.lightUniforms`, the volume), not that scene's.
        if (scene.userData && scene.userData.rrOwnLights) return null;
        // A GPU that lights every pixel as fast as the split does (Reactor3D.fastShading) is spared the split's CPU,
        // unless it was tried here and bought frames (Trial).
        if (this.SKIP_ON_FAST_SHADING && Reactor3D.fastShading && Reactor3D.fastShading() && !(this.Trial && this.Trial.use())) return null;
        if (this.MIN_LOCAL_LIGHTS > 0 && typeof $dataMap !== "undefined" && $dataMap && Reactor3D.lightUniforms) {
            const u = Reactor3D.lightUniforms(), n = u && u.rrLightCount ? u.rrLightCount.value : 0, col = u && u.rrLightColor ? u.rrLightColor.value : null;
            if (col) {
                let local = 0;
                for (let i = 0; i < n; i++) if (col[i * 4 + 3] <= 2.5) local++;
                if (local < this.MIN_LOCAL_LIGHTS) return null;
            }
        }
        if (!Reactor3D.LightVolume || !Reactor3D.LightVolume.supported(renderer)) return null;
        const walk = Reactor3D.SceneWalk, held = walk.hold(scene);
        try {
            const list = walk.list(scene) || walk.gather(scene, null);
            const { nodes, ends, parents, count } = list;
            if (!this._flags || this._flags.length < count) { this._flags = new Uint8Array(count * 2); this._subtrees = new Uint8Array(count * 2); }
            const own = this._flags, sub = this._subtrees;
            // Only materials shown now are hidden and shown again: one a pass hid
            // (setPass) must stay hidden when the rest of the pass is drawn.
            const split = this.splitRecord(), sentinel = Reactor3D.Shadows && Reactor3D.Shadows._sentinel;
            const deferred = split.deferred, forward = split.forward, swapped = split.swapped;
            // Each material taken this pass carries its stamp (negative in the forward half); one the last pass took and this one did not leaves the sets after the walk.
            const stamp = this._stamp = (this._stamp + 1) % 1e9 || 1;
            split.sentinel = sentinel;
            let swaps = 0;
            for (let i = 0; i < count;) {
                const object = nodes[i];
                // Hidden since the walk (the haze waiting for its own pass): neither half's.
                if (object.visible === false) { own[i] = SPLIT_GONE; i = ends[i]; continue; }
                let flag = 0;
                const material = object.material;
                // The sentinel draws the shadow rows from the first half; a light and a level-of-detail
                // switch are read by three's own walk: none is ever hidden with a subtree.
                if (object === sentinel || object.isLight || object.isLOD) flag = SPLIT_KEEP;
                else if (Array.isArray(material)) {
                    let twins = null;
                    for (let k = 0; k < material.length; k++) {
                        const m = material[k];
                        if (!m) continue;
                        if (this.deferrable(m)) {
                            if (m.__rrSplitStamp !== stamp) { m.__rrSplitStamp = stamp; deferred.add(m); }
                            if (!twins) twins = this.twinList(material);
                            twins[k] = this.twin(m);
                            flag |= SPLIT_DEFERRED;
                        } else if (m.visible) {
                            if (m.__rrSplitStamp !== -stamp) { m.__rrSplitStamp = -stamp; forward.add(m); }
                            flag |= SPLIT_FORWARD;
                        }
                    }
                    if (twins) { swapped[swaps++] = object; swapped[swaps++] = material; object.material = twins; }
                } else if (material) {
                    if (this.deferrable(material)) {
                        if (material.__rrSplitStamp !== stamp) { material.__rrSplitStamp = stamp; deferred.add(material); }
                        swapped[swaps++] = object; swapped[swaps++] = material;
                        object.material = this.twin(material);
                        flag = SPLIT_DEFERRED;
                    } else if (material.visible) {
                        if (material.__rrSplitStamp !== -stamp) { material.__rrSplitStamp = -stamp; forward.add(material); }
                        flag = SPLIT_FORWARD;
                    }
                }
                own[i] = flag;
                i++;
            }
            split.swaps = swaps;
            for (const m of deferred) if (m.__rrSplitStamp !== stamp) deferred.delete(m);
            for (const m of forward) if (m.__rrSplitStamp !== -stamp) forward.delete(m);
            if (!deferred.size) { this.unswap(split); return null; }
            split.phase = "albedo";
            // What each subtree holds, children into parents.
            sub.set(own.subarray(0, count));
            for (let i = count - 1; i > 0; i--) if (!(sub[i] & SPLIT_GONE)) sub[parents[i]] |= sub[i];
            // The largest subtrees with something of one half and nothing of the other, below the scene.
            this.collect(list, sub, SPLIT_FORWARD, SPLIT_DEFERRED | SPLIT_KEEP, split.albedoHide);
            this.collect(list, sub, SPLIT_DEFERRED, SPLIT_FORWARD | SPLIT_KEEP, split.forwardHide);
            for (const m of forward) m.visible = false;
            for (const object of split.albedoHide) object.visible = false;
            split.albedo = this.albedoFor(target);
            this._split = split;
            return split;
        } finally {
            walk.release(held);
        }
    },

    /**
     * `fn` with the whole pass shown, the half being drawn and the other:
     * the shadow rows are drawn from inside the first half's draw (the
     * sentinel), and a caster drawn lit at full size (a character, a prop
     * with a finish) is in the other half.
     */
    whole(fn) {
        const split = this._split;
        if (!split || (split.phase !== "albedo" && split.phase !== "forward")) return fn();
        const albedo = split.phase === "albedo";
        const materials = albedo ? split.forward : split.deferred, objects = albedo ? split.albedoHide : split.forwardHide;
        for (const m of materials) m.visible = true;
        for (const object of objects) object.visible = true;
        try { return fn(); }
        finally {
            for (const m of materials) m.visible = false;
            for (const object of objects) object.visible = false;
        }
    },

    /**
     * Where the unlit surfaces are drawn: a target of the pass's size and
     * format sharing the pass's depth, so the combine writes the pass from
     * it (no copy of the pass) and the rest of the pass draws against the
     * depth it left. The caller draws into it (`Viewport.renderInto`).
     *
     * One for each depth, the last MAX_ALBEDOS of them: a map of sprites with
     * star tiles draws two passes a picture (below and above the characters),
     * and with a single one kept each pass threw the other's away, two
     * screen-size targets made and deleted a picture. One goes with its pass.
     */
    MAX_ALBEDOS: 2,
    _albedos: new Map(),
    releaseAlbedo(depth) {
        const albedo = this._albedos.get(depth);
        if (!albedo) return;
        this._albedos.delete(depth);
        // The depth is the pass's to dispose, not this target's.
        albedo.depthTexture = null;
        albedo.dispose();
    },
    albedoFor(target) {
        const depth = target.depthTexture;
        let albedo = this._albedos.get(depth);
        if (albedo && (albedo.width !== target.width || albedo.height !== target.height)) { this.releaseAlbedo(depth); albedo = null; }
        if (albedo) {
            // The last used stands last: the first goes when there are too many.
            if (this._albedos.size > 1) { this._albedos.delete(depth); this._albedos.set(depth, albedo); }
        } else {
            while (this._albedos.size >= this.MAX_ALBEDOS) this.releaseAlbedo(this._albedos.keys().next().value);
            albedo = new THREE.WebGLRenderTarget(target.width, target.height, {
                depthBuffer: true, stencilBuffer: false, depthTexture: target.depthTexture,
                colorSpace: THREE.SRGBColorSpace, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false
            });
            // Encoded in the shader and stored as bytes, as the pass is (Viewport.createTarget).
            albedo.isXRRenderTarget = true;
            albedo.texture.internalFormat = "RGBA8";
            this._albedos.set(depth, albedo);
            target.addEventListener?.("dispose", function gone() {
                target.removeEventListener("dispose", gone);
                if (Reactor3D.HalfLight._albedos.get(depth) === albedo) Reactor3D.HalfLight.releaseAlbedo(depth);
            });
        }
        return albedo;
    },

    unswap(split) {
        // The list keeps its length between passes (a length set to 0 lets its storage go,
        // and the next pass grows it again): `swaps` says how much of it is this pass's.
        const list = split.swapped, swaps = split.swaps;
        for (let i = 0; i < swaps; i += 2) { list[i].material = list[i + 1]; list[i] = null; list[i + 1] = null; }
        split.swaps = 0;
    },

    /**
     * The split, made once and filled again each pass: the walk takes a
     * mesh in two of every three, and building its lists afresh was
     * 40 KB of garbage a pass on North Haven. A pass drawn inside another
     * pass's draw gets one of its own.
     */
    splitRecord() {
        const kept = this._kept;
        if (kept && kept.phase === "done") return kept;
        const split = { deferred: new Set(), forward: new Set(), swapped: [], swaps: 0, sentinel: null, albedo: null, albedoHide: [], forwardHide: [], phase: "done", light: null };
        if (!kept) this._kept = split;
        return split;
    },
    _stamp: 0,

    /** The twins standing in for a mesh's materials: one list per material list, its entries refilled each pass. */
    twinList(materials) {
        let twins = materials.__rrTwins;
        if (!twins || twins.length !== materials.length) {
            twins = materials.slice();
            Object.defineProperty(materials, "__rrTwins", { value: twins, writable: true, configurable: true, enumerable: false });
        }
        for (let k = 0; k < materials.length; k++) twins[k] = materials[k];
        return twins;
    },

    /** The largest subtrees below the scene with something of `has` and nothing of `without`, into `out` (refilled). */
    collect(list, sub, has, without, out) {
        const { nodes, ends, count } = list;
        let n = 0;
        for (let i = 1; i < count;) {
            const f = sub[i];
            if (f & SPLIT_GONE) { i = ends[i]; continue; }
            if ((f & has) && !(f & without)) { out[n++] = nodes[i]; i = ends[i]; } else i++;
        }
        // Shortened, not emptied: a length set to 0 gives the storage up.
        if (n) out.length = n;
        else if (out.length) out.length = 0;
    },

    /**
     * What the combine lays over the light in this scene: `wet` when it has
     * water volumes (their tint), `sheen` while glowing water lights the map
     * (WaterLight.loadFar).
     */
    finishing(scene) {
        const water = scene && scene.userData && scene.userData.rrWater;
        const u = Reactor3D.lightUniforms();
        const out = this._finishingOut || (this._finishingOut = { wet: false, sheen: false });
        out.wet = !!(water && water.length);
        out.sheen = !!(u.rrWaterFarEdge && u.rrWaterFarEdge.value > 0 && u.rrWaterSheen && u.rrWaterSheen.value > 0);
        return out;
    },
    hasFog(scene) {
        const f = scene && scene.fog;
        return !!(f && (f.isFog || (f.isFogExp2 && f.density > 0)));
    },

    /**
     * A map about to become the one played (the map past a border) is drawn with whichever combine
     * its water and its glowing water ask for, which only the scene it is drawn in knows (the
     * water of every world standing in it): each of the four is compiled ahead by `warmAhead`.
     */
    _expected: null,
    expect() {
        if (!this._expected) this._expected = [false, true].flatMap(wet => [false, true].map(sheen => ({ wet, sheen })));
    },

    /**
     * One expected full-screen program of `kind` ("light", "upsample" or "combine") not yet built
     * starts compiling on the driver's threads, from inside the pass that draws that kind, so its
     * target (and the output it decides) is the one its draw will have. The first draw after a
     * border crossing then finds it linked: built in that draw, it stopped the frame on the
     * driver's answer (48 ms on an integrated Radeon). Without parallel compiling it is built ahead
     * too and waited for at its read, one a frame, before the crossing (ShaderWarmup.SERIAL).
     */
    warmAhead(renderer, kind, fog) {
        const W = Reactor3D.ShaderWarmup;
        if (!this._expected || !W || !W.enabled || !W.supported(renderer)) return;
        const realRenderer = !!(renderer && renderer.info && renderer.info.programs);
        if (!W.canStart(renderer, { priority: "secondary", allowWhileHidden: !realRenderer, maxInFlight: realRenderer ? W.MAX_IN_FLIGHT : 0, started: 0, liveCap: 1, unseenCap: 2 })) return;
        const useFog = !!fog;
        if (kind === "light") {
            for (let s = 0; s < 2; s++) {
                const quad = this.program(renderer, s === 1);
                if (quad.warmed === renderer) continue;
                quad.warmed = renderer;
                if (renderer.properties.get(quad.material).currentProgram) continue;
                try { W.compileGuarded(renderer, quad.scene, quad.camera, quad.scene); } catch (error) { /* built in its first draw */ }
                return;
            }
            return;
        }
        for (const { wet, sheen } of this._expected) {
            const quad = kind === "upsample" ? this.upsampleProgram(renderer, wet, sheen, useFog) : this.combineQuad(wet, sheen, useFog);
            if (quad.warmed === renderer) continue;
            quad.warmed = renderer;
            if (renderer.properties.get(quad.material).currentProgram) continue;
            try { W.compileGuarded(renderer, quad.scene, quad.camera, quad.scene); } catch (error) { /* built in its first draw */ }
            return;
        }
    },

    /** After the unlit draw: the light, the combine, then the rest of the pass. */
    finish(renderer, scene, target, camera, split) {
        this.unswap(split);
        for (const m of split.forward) m.visible = true;
        for (const object of split.albedoHide) object.visible = true;
        split.phase = "between";
        const w = Math.max(1, Math.ceil(target.width * this.SCALE)), h = Math.max(1, Math.ceil(target.height * this.SCALE));
        const { wet, sheen } = this.finishing(scene);
        const fog = this.hasFog(scene);
        // With the sheen, a second target beside the light holds the glowing water's share of it.
        const slot = sheen ? "_sheenTarget" : "_target";
        let light = this[slot];
        if (!light || light.width !== w || light.height !== h) {
            if (light) light.dispose();
            light = this[slot] = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
                minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, count: sheen ? 2 : 1 });
        }
        const shone = sheen ? light.textures[1] : null;
        const pass = this.program(renderer, sheen);
        const autoClear = renderer.autoClear;
        try {
            renderer.autoClear = false;
            const pu = pass.material.uniforms;
            pu.rrLightDepth.value = target.depthTexture;
            pu.rrLightInvViewProj.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
            pu.rrLightStep.value.set(target.width / w, target.height / h);
            pu.rrLightView.value.copy(camera.matrixWorldInverse);
            // The light faces each surface toward the eye (the volume's step
            // off the face reads cameraPosition): the full-screen camera
            // stands where the pass's does, or every face turned toward the
            // world's origin and read the volume from its far side.
            camera.getWorldPosition(pass.camera.position);
            renderer.setRenderTarget(light);
            renderer.render(pass.scene, pass.camera);
            this.warmAhead(renderer, "light");
            split.light = light;
            // Every pixel of the pass written: the unlit colour, lit. Matched
            // to the surfaces the light falls on, the pass's depth is read,
            // so the colour is written through a target without it.
            const view = this.matchSurfaces ? Reactor3D.colourOnly(renderer, target) : null;
            const pi = camera.projectionMatrixInverse.elements;
            if (view) {
                const up = this.upsampleProgram(renderer, wet, sheen, fog), uu = up.material.uniforms;
                uu.unlit.value = split.albedo.texture;
                uu.light.value = light.texture;
                if (shone) uu.shone.value = shone;
                uu.rrLightDepth.value = target.depthTexture;
                if (uu.rrLightInvViewProj) uu.rrLightInvViewProj.value.copy(pu.rrLightInvViewProj.value);
                uu.rrLightStep.value.copy(pu.rrLightStep.value);
                if (uu.rrLightView) uu.rrLightView.value.copy(pu.rrLightView.value);
                // The view distance from a depth: the z and w rows of the inverse projection.
                uu.rrLightZ.value.set(pi[10], pi[14], pi[11], pi[15]);
                uu.rrSameSurface.value = this.SAME_SURFACE;
                uu.rrExactBelow.value = this.EXACT_BELOW;
                uu.rrPlainSpread.value = this.PLAIN_SPREAD;
                uu.rrPlainBend.value = this.PLAIN_BEND;
                if (uu.rrExactMaxDist) uu.rrExactMaxDist.value = this.EXACT_MAX_DIST > 0 ? this.EXACT_MAX_DIST : 1e9;
                if (fog) this._setFogUniforms(uu, scene);
                up.camera.position.copy(pass.camera.position);
                renderer.setRenderTarget(view);
                renderer.render(up.scene, up.camera);
                this.warmAhead(renderer, "upsample");
                renderer.setRenderTarget(target);
            } else {
                renderer.setRenderTarget(target);
                const combine = this.combineQuad(wet, sheen, fog), cu = combine.material.uniforms;
                cu.unlit.value = split.albedo.texture;
                cu.light.value = light.texture;
                if (shone) cu.shone.value = shone;
                if (wet || fog) cu.rrLightDepth.value = target.depthTexture;
                if (wet) {
                    cu.rrLightInvViewProj.value.copy(pu.rrLightInvViewProj.value);
                    combine.camera.position.copy(pass.camera.position);
                }
                if (fog) {
                    cu.rrLightZ.value.set(pi[10], pi[14], pi[11], pi[15]);
                    this._setFogUniforms(cu, scene);
                }
                renderer.render(combine.scene, combine.camera);
                this.warmAhead(renderer, "combine");
            }
            // Everything else, lit as it always was, over the lit surfaces.
            for (const m of split.deferred) m.visible = false;
            for (const object of split.forwardHide) object.visible = false;
            split.phase = "forward";
            const sentinelMaterial = split.sentinel && split.sentinel.material;
            if (sentinelMaterial) sentinelMaterial.visible = false;
            // A background colour makes three clear the target whatever
            // autoClear says (the editor's view has one): it was drawn with
            // the unlit surfaces already.
            const background = scene.background;
            scene.background = null;
            try { Reactor3D.renderScene(renderer, scene, camera); }
            finally { if (sentinelMaterial) sentinelMaterial.visible = true; scene.background = background; }
            // Shown again before the player's outline (XRaySilhouette), which found the player hidden and drew nothing.
            for (const object of split.forwardHide) object.visible = true;
            split.forwardHide.length = 0;
        } finally {
            renderer.autoClear = autoClear;
        }
    },

    restore(split) {
        this.unswap(split);
        for (const m of split.forward) m.visible = true;
        for (const m of split.deferred) m.visible = true;
        for (const object of split.albedoHide) object.visible = true;
        for (const object of split.forwardHide) object.visible = true;
        if (split.sentinel && split.sentinel.material) split.sentinel.material.visible = true;
        split.phase = "done";
        if (this._split === split) this._split = null;
    },

    /** The light's GLSL and uniforms for a full-screen program: shadows as the renderer has them, the light at any pixel of the pass. */
    _lightKey(renderer) {
        const S = Reactor3D.Shadows;
        return S && S.appliesTo(renderer) ? "s" + S.quality().taps : "n";
    },

    _lightSource(renderer) {
        const key = this._lightKey(renderer), shadows = key !== "n", taps = shadows ? Number(key.slice(1)) : 0;
        // The face a point lies on comes from the full-size depth around it:
        // derivatives across a half-size grid step over leaves and edges.
        const glsl = Reactor3D.LightGrid.glsl(shadows ? Reactor3D.lightGlsl(true, taps) : Reactor3D.LIGHT_GLSL)
            .replace("varying vec3 vRRWorldPos;", "vec3 rrPassNormal;")
            .replace("vec3 rrVN = cross(dFdx(p), dFdy(p));", "vec3 rrVN = rrPassNormal;")
            .replace("rrSunNormal = cross(dFdx(p), dFdy(p));", "rrSunNormal = rrPassNormal;") + "\n" + [
            ...HALF_LIGHT_WORLD.slice(0, 2),
            "uniform vec2 rrLightStep;",
            "uniform mat4 rrLightView;",
            ...HALF_LIGHT_WORLD.slice(2),
            // Each way, the step to the nearer neighbour: the one on the same surface.
            "vec3 rrLightStepTo(vec3 p, ivec2 a, ivec2 b, ivec2 size) {",
            "\tvec3 pa = rrLightWorld(clamp(a, ivec2(0), size - 1), size) - p;",
            "\tvec3 pb = p - rrLightWorld(clamp(b, ivec2(0), size - 1), size);",
            "\treturn dot(pa, pa) < dot(pb, pb) ? pa : pb;",
            "}",
            // The light at one pixel of the pass, standing at p.
            "vec3 rrLightAtTexel(vec3 p, ivec2 texel, ivec2 size) {",
            "\trrPassNormal = cross(rrLightStepTo(p, texel + ivec2(1, 0), texel - ivec2(1, 0), size), rrLightStepTo(p, texel + ivec2(0, 1), texel - ivec2(0, 1), size));",
            "\treturn max(rrLight(p), vec3(0.0));",
            "}"
        ].join("\n");
        Reactor3D.LightGrid.ensure(Reactor3D.lightUniforms());
        if (Reactor3D.LightVolume) Reactor3D.LightVolume.uniforms();
        const uniforms = {};
        const shared = Reactor3D.lightUniforms();
        for (const name of Object.keys(shared)) uniforms[name] = shared[name];
        uniforms.rrSelfLit = { value: 0 };
        uniforms.rrLightDepth = { value: null };
        uniforms.rrLightInvViewProj = { value: new THREE.Matrix4() };
        uniforms.rrLightStep = { value: new THREE.Vector2(2, 2) };
        uniforms.rrLightView = { value: new THREE.Matrix4() };
        return { key, glsl, uniforms };
    },

    _fullScreen(material) {
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
        mesh.frustumCulled = false;
        const scene = new THREE.Scene();
        scene.add(mesh);
        return { material, scene, camera: new THREE.Camera() };
    },

    /**
     * The light at half size: each texel's world point from the pass's
     * depth, lit as a surface there would be. With `sheen`, the glowing
     * water's share of that light (`rrWaterShone`) goes to a second target.
     */
    program(renderer, sheen) {
        const key = this._lightKey(renderer) + (sheen ? "+sheen" : "");
        const cached = this._programs[key];
        if (cached) return cached;
        const source = this._lightSource(renderer);
        const material = new THREE.ShaderMaterial({
            uniforms: source.uniforms,
            vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
            fragmentShader: source.glsl + "\n" + [
                sheen ? "layout(location = 1) out highp vec4 rrShoneOut;" : null,
                "void main() {",
                // One of the pixels this texel covers, and where it stands.
                "\tivec2 size = textureSize(rrLightDepth, 0);",
                "\tivec2 texel = min(ivec2(floor(gl_FragCoord.xy * rrLightStep)), size - 1);",
                "\tfloat depth = texelFetch(rrLightDepth, texel, 0).r;",
                // Nothing drawn here: the combine leaves the pixel as it is.
                "\tif (depth >= 1.0) { gl_FragColor = vec4(1.0, 1.0, 1.0, 60000.0);" + (sheen ? " rrShoneOut = vec4(0.0);" : "") + " return; }",
                "\tvec3 p = rrLightWorld(texel, size);",
                // Alpha: the distance from the eye, for the combine and the haze (Reactor3D.HalfHaze).
                "\tgl_FragColor = vec4(rrLightAtTexel(p, texel, size), -(rrLightView * vec4(p, 1.0)).z);",
                sheen ? "\trrShoneOut = vec4(rrWaterShone, 0.0);" : null,
                "}"
            ].filter(line => line !== null).join("\n"),
            depthTest: false, depthWrite: false, blending: THREE.NoBlending
        });
        return (this._programs[key] = this._fullScreen(material));
    },

    /**
     * What the lit program lays over its colour after the light, for the
     * combine: the glowing water's sheen (WaterLight.SHEEN_GLSL, over `l`,
     * the light, and `shone`, its glowing water's share), then the water's
     * tint (injectWaterVolume) at the world point of the pixel's depth; a
     * pixel with nothing drawn takes no tint. `rrFinish(c, l, shone, px)`
     * on linear colour. Needs `rrLightWorld` and `rrLightDepth` declared
     * before it when `wet`, and `rrWaterSheen` when `sheen`.
     */
    finishGlsl(wet, sheen, fog) {
        const lines = [];
        if (wet) lines.push(Reactor3D.WATER_VOLUME_GLSL.replace("varying vec3 vRRWaterPos;", "vec3 vRRWaterPos;"));
        if (fog) lines.push("uniform vec3 rrFogColor;", "uniform vec4 rrFogParams;");
        lines.push("vec3 rrFinish(vec3 c, vec3 l, vec3 shone, ivec2 px) {");
        if (sheen) lines.push(Reactor3D.WaterLight.SHEEN_GLSL.replace(/outgoingLight/g, "c").replace("rrLitBy", "l").replace("rrWaterShone", "shone"));
        if (wet) {
            lines.push("\tif (rrWaterCount > 0 && texelFetch(rrLightDepth, px, 0).r < 1.0) {",
                "\t\tvRRWaterPos = rrLightWorld(px, textureSize(rrLightDepth, 0));",
                "\t\tc = rrWaterTint(c);",
                "\t}");
        }
        if (fog) {
            lines.push("\tif (rrFogParams.x > 0.5) {",
                "\t\tfloat rrFogRaw = texelFetch(rrLightDepth, px, 0).r;",
                "\t\tif (rrFogRaw < 1.0) {",
                "\t\t\tfloat rrFogZ = rrFogRaw * 2.0 - 1.0;",
                "\t\t\tfloat rrFogDist = -(rrLightZ.x * rrFogZ + rrLightZ.y) / (rrLightZ.z * rrFogZ + rrLightZ.w);",
                "\t\t\tfloat rrFogF = rrFogParams.x > 1.5 ? 1.0 - exp(-rrFogParams.w * rrFogParams.w * rrFogDist * rrFogDist) : smoothstep(rrFogParams.y, rrFogParams.z, rrFogDist);",
                "\t\t\tc = mix(c, rrFogColor, clamp(rrFogF, 0.0, 1.0));",
                "\t\t}",
                "\t}");
        }
        lines.push("\treturn c;", "}");
        return lines.join("\n");
    },

    /** A full-screen program's uniforms for what `finishGlsl` reads. */
    _finishUniforms(uniforms, wet, sheen, fog) {
        if (wet) Object.assign(uniforms, Reactor3D.waterVolumeUniforms());
        if (sheen) uniforms.shone = { value: null };
        if (fog) {
            uniforms.rrFogColor = { value: new THREE.Color() };
            uniforms.rrFogParams = { value: new THREE.Vector4() };
        }
        return uniforms;
    },

    _setFogUniforms(uniforms, scene) {
        const f = scene && scene.fog;
        if (!f || !uniforms.rrFogParams) return;
        uniforms.rrFogColor.value.copy(f.color);
        if (f.isFogExp2) uniforms.rrFogParams.value.set(2, 0, 0, f.density);
        else if (f.isFog) uniforms.rrFogParams.value.set(1, f.near, f.far, 0);
        else uniforms.rrFogParams.value.set(0, 0, 0, 0);
    },

    /**
     * How near, as a fraction of a pixel's distance from the eye, a sample
     * of the small light must stand to the pixel's surface carried on to
     * where the sample was taken, to light it. Across a silhouette the
     * samples behind belong to another surface; filtered in plainly, they
     * left a blocky rim of the ground's light on every model.
     */
    SAME_SURFACE: 0.01,
    /** Off: the small light filtered up plainly, one full-size pass fewer, a blocky rim of the ground's light on models. */
    matchSurfaces: true,
    /** Below this match no sample stands on the pixel's surface: its light is worked out at full size. */
    EXACT_BELOW: 0.3,
    /** Beyond this distance (tiles) from camera, silhouette mismatches use nearest-depth bilateral sample instead of full per-pixel lighting + shadows. 0 disables. */
    EXACT_MAX_DIST: 36,
    /** On weak GPUs, skip full-resolution per-pixel light fallback on depth edges (uses depth-aware 4-tap bilateral upsample only, avoiding 6ms SIMD8 register spill). */
    WEAK_EXACT_EDGES: false,
    /** Use exact-to-8-bit (<0.13 LSB) polynomial/sqrt sRGB conversion in HalfLight upsample/combine to eliminate 6 pow() ops/pixel. */
    FAST_SRGB: true,
    /**
     * Four samples whose distances differ by less than this fraction, and
     * lie in a plane within PLAIN_BEND, are one surface: the pixels between
     * them take the light plainly filtered and skip reading the depth (most
     * of the frame). Zero sends every pixel through the match.
     */
    PLAIN_SPREAD: 0.02,
    PLAIN_BEND: 0.002,

    /**
     * The light at full size, filtered up from the four nearest samples
     * that stand on the pixel's own surface (each sample keeps its distance
     * from the eye in alpha); where none does (the rim of a model, a thin
     * part) the pixel is lit at full size, as the lit program would. A
     * target of its own: the pass's depth is read here, and the pass itself
     * holds that depth.
     */
    upsampleProgram(renderer, wet, sheen, fog) {
        const known = this._upsamples || (this._upsamples = {});
        const debugMagenta = this.exactEdges === false;
        const useExact = !debugMagenta && (this.WEAK_EXACT_EDGES !== false || !(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu()));
        const fastSrgb = this.FAST_SRGB !== false;
        const key = (useExact ? this._lightKey(renderer) : (debugMagenta ? "dbg" : "bi")) + (fastSrgb ? "+fs" : "") + (wet ? "+wet" : "") + (sheen ? "+sheen" : "") + (fog ? "+fog" : "");
        const cached = known[key];
        if (cached) return cached;
        let headerGlsl, baseUniforms;
        if (useExact) {
            const source = this._lightSource(renderer);
            headerGlsl = source.glsl;
            baseUniforms = source.uniforms;
        } else {
            // Bilateral-only upsample omits LightGrid/Shadows/LightVolume/32-light GLSL & uniforms completely,
            // dramatically reducing shader register pressure and texture bindings on fullscreen 1440x810 upsample.
            headerGlsl = [
                wet ? HALF_LIGHT_WORLD.join("\n") : "uniform highp sampler2D rrLightDepth;",
                "uniform vec2 rrLightStep;",
                sheen ? "uniform float rrWaterSheen;" : null
            ].filter(Boolean).join("\n");
            baseUniforms = {
                rrLightDepth: { value: null },
                rrLightStep: { value: new THREE.Vector2(2, 2) }
            };
            if (wet) baseUniforms.rrLightInvViewProj = { value: new THREE.Matrix4() };
            if (sheen) baseUniforms.rrWaterSheen = Reactor3D.lightUniforms().rrWaterSheen;
        }
        const uniforms = this._finishUniforms(baseUniforms, wet, sheen, fog);
        // The colour as the lit program leaves it: lit, then what it lays over the light (finishGlsl).
        const finished = wet || sheen || fog;
        const lit = (light, shone) => finished ? "rrLitFinished(px, " + light + ", " + (sheen ? shone : "vec3(0.0)") + ")" : "rrLit(px, " + light + ")";
        const blend = (texel, weights, over) => "(" + ["i0", "i1", "i2", "i3"].map((i, k) => texel(i, k) + " * " + weights + "." + "xyzw"[k]).join(" + ") + ")" + (over ? " / " + over : "");
        const shoneAt = (i) => "texelFetch(shone, " + i + ", 0).rgb";
        uniforms.unlit = { value: null };
        uniforms.light = { value: null };
        uniforms.rrLightZ = { value: new THREE.Vector4() };
        uniforms.rrSameSurface = { value: this.SAME_SURFACE };
        uniforms.rrExactBelow = { value: this.EXACT_BELOW };
        uniforms.rrPlainSpread = { value: this.PLAIN_SPREAD };
        uniforms.rrPlainBend = { value: this.PLAIN_BEND };
        uniforms.rrExactMaxDist = { value: this.EXACT_MAX_DIST > 0 ? this.EXACT_MAX_DIST : 1e9 };
        const material = new THREE.ShaderMaterial({
            uniforms,
            vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
            fragmentShader: headerGlsl + "\n" + [
                "uniform sampler2D unlit;",
                "uniform highp sampler2D light;",
                "uniform float rrSameSurface;",
                "uniform float rrExactBelow;",
                "uniform float rrExactMaxDist;",
                "uniform vec4 rrLightZ;",
                "uniform float rrPlainSpread;",
                "uniform float rrPlainBend;",
                sheen ? "uniform highp sampler2D shone;" : null,
                fastSrgb ? HALF_LIGHT_SRGB_FAST : HALF_LIGHT_SRGB,
                // The unlit colour (sRGB bytes) back to linear, times the light, encoded again: the lit program's arithmetic, in its order.
                "vec4 rrLit(ivec2 px, vec3 l) { vec4 s = texelFetch(unlit, px, 0); return vec4(rrToSrgb(clamp(rrToLinear(s.rgb) * l, 0.0, 1.0)), s.a); }",
                finished ? this.finishGlsl(wet, sheen, fog) : null,
                finished ? "vec4 rrLitFinished(ivec2 px, vec3 l, vec3 shone) { vec4 s = texelFetch(unlit, px, 0); return vec4(rrToSrgb(clamp(rrFinish(rrToLinear(s.rgb) * l, l, shone, px), 0.0, 1.0)), s.a); }" : null,
                // A pixel's distance from the eye, from the depth alone.
                "float rrDist(ivec2 t, ivec2 size) { float z = texelFetch(rrLightDepth, clamp(t, ivec2(0), size - 1), 0).r * 2.0 - 1.0; return -(rrLightZ.x * z + rrLightZ.y) / (rrLightZ.z * z + rrLightZ.w); }",
                // Each way, the change of distance per pixel toward the nearer neighbour: the pixel's own surface.
                "float rrSlope(float d, float a, float b) { return abs(a - d) < abs(d - b) ? a - d : d - b; }",
                "void main() {",
                "\tivec2 px = ivec2(gl_FragCoord.xy);",
                // Light texel i was taken at pixel floor((i + 0.5) * step).
                "\tivec2 lightDim = textureSize(light, 0);",
                "\tivec2 top = lightDim - 1;",
                "\tvec2 at = vec2(px) / rrLightStep - 0.5, base = floor(at), f = at - base;",
                "\tivec2 b = ivec2(base);",
                "\tivec2 i0 = clamp(b, ivec2(0), top), i1 = clamp(b + ivec2(1, 0), ivec2(0), top), i2 = clamp(b + ivec2(0, 1), ivec2(0), top), i3 = clamp(b + ivec2(1, 1), ivec2(0), top);",
                "\tvec4 a = texelFetch(light, i0, 0), c = texelFetch(light, i1, 0), e = texelFetch(light, i2, 0), g = texelFetch(light, i3, 0);",
                "\tvec4 bilinear = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);",
                // The four samples on one flat surface (close together, and in a plane): the pixel between them
                // is on it too, bar something thinner than their spacing. Filtered plainly, the depth unread.
                "\tvec4 dist = vec4(a.a, c.a, e.a, g.a);",
                "\tfloat lo = min(min(dist.x, dist.y), min(dist.z, dist.w)), hi = max(max(dist.x, dist.y), max(dist.z, dist.w));",
                // Pure sky pixels: unlit already holds final sRGB sky, skip sRGB conversions, depth reads, and fog.
                "\tif (lo >= 59000.0) { gl_FragColor = texelFetch(unlit, px, 0); return; }",
                "\tif (hi - lo < lo * rrPlainSpread && abs(dist.x + dist.w - dist.y - dist.z) < lo * rrPlainBend) {",
                sheen ? "\t\tvec2 linUv = (clamp(at, vec2(0.0), vec2(top)) + 0.5) / vec2(lightDim);" : null,
                "\t\tgl_FragColor = " + lit("a.rgb * bilinear.x + c.rgb * bilinear.y + e.rgb * bilinear.z + g.rgb * bilinear.w", "texture2D(shone, linUv).rgb") + ";",
                "\t\treturn;",
                "\t}",
                "\tivec2 size = textureSize(rrLightDepth, 0);",
                "\tif (texelFetch(rrLightDepth, px, 0).r >= 1.0) { gl_FragColor = texelFetch(unlit, px, 0); return; }",
                "\tfloat d = rrDist(px, size);",
                "\tvec2 slope = vec2(rrSlope(d, rrDist(px + ivec2(1, 0), size), rrDist(px - ivec2(1, 0), size)), rrSlope(d, rrDist(px + ivec2(0, 1), size), rrDist(px - ivec2(0, 1), size)));",
                // Where the pixel's surface would stand at each sample: a sample nowhere near it lies on something else.
                "\tvec2 o0 = floor((vec2(i0) + 0.5) * rrLightStep) - vec2(px), o1 = floor((vec2(i1) + 0.5) * rrLightStep) - vec2(px);",
                "\tvec2 o2 = floor((vec2(i2) + 0.5) * rrLightStep) - vec2(px), o3 = floor((vec2(i3) + 0.5) * rrLightStep) - vec2(px);",
                "\tvec4 r = (dist - (d + vec4(dot(slope, o0), dot(slope, o1), dot(slope, o2), dot(slope, o3)))) / (d * rrSameSurface);",
                "\tvec4 same = max(exp(-r * r), 1e-5);",
                // No sample on the pixel's surface (the rim of a model, a thin part): lit at full size up close,
                // or nearest-depth bilateral sample at long range / weak bilateral mode to avoid full-res shadow/lighting storms.
                "\tfloat bestSame = max(max(same.x, same.y), max(same.z, same.w));",
                "\tif (bestSame < rrExactBelow) {",
                useExact
                    ? "\t\tif (d <= rrExactMaxDist) { vec3 l = rrLightAtTexel(rrLightWorld(px, size), px, size); gl_FragColor = " + lit("l", "rrWaterShone") + "; return; }"
                    : (debugMagenta ? "\t\tif (d <= rrExactMaxDist) { gl_FragColor = rrLit(px, vec3(1.0, 0.0, 1.0)); return; }" : null),
                "\t\tsame = step(vec4(bestSame * 0.999), same);",
                "\t}",
                "\tvec4 w = (bilinear + 0.001) * same;",
                "\tgl_FragColor = " + lit("(a.rgb * w.x + c.rgb * w.y + e.rgb * w.z + g.rgb * w.w) / (w.x + w.y + w.z + w.w)", blend(shoneAt, "w", "(w.x + w.y + w.z + w.w)")) + ";",
                "}"
            ].filter(line => line !== null).join("\n"),
            depthTest: false, depthWrite: false, blending: THREE.NoBlending
        });
        return (known[key] = this._fullScreen(material));
    },

    /**
     * The combine: each unlit pixel (sRGB bytes, as the pass stores them)
     * back to linear, times the full-size light, and encoded again; its
     * alpha as it was. The same arithmetic as the lit program's, in its
     * order, with what it lays over the light (`finishGlsl`).
     */
    combineQuad(wet, sheen, fog) {
        const known = this._combines || (this._combines = {});
        const fastSrgb = this.FAST_SRGB !== false;
        const key = (wet ? "wet" : "") + (sheen ? "sheen" : "") + (fog ? "fog" : "") + (fastSrgb ? "+fs" : "");
        if (known[key]) return known[key];
        const uniforms = this._finishUniforms({ unlit: { value: null }, light: { value: null } }, wet, sheen, fog);
        if (wet || fog) uniforms.rrLightDepth = { value: null };
        if (wet) uniforms.rrLightInvViewProj = { value: new THREE.Matrix4() };
        if (fog) uniforms.rrLightZ = { value: new THREE.Vector4() };
        if (sheen) uniforms.rrWaterSheen = Reactor3D.lightUniforms().rrWaterSheen;
        const finished = wet || sheen || fog;
        const material = new THREE.ShaderMaterial({
            uniforms,
            vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
            fragmentShader: [
                "uniform sampler2D unlit;",
                "uniform sampler2D light;",
                sheen ? "uniform sampler2D shone;\nuniform float rrWaterSheen;" : null,
                wet ? HALF_LIGHT_WORLD.join("\n") : (fog ? "uniform highp sampler2D rrLightDepth;" : null),
                fog ? "uniform vec4 rrLightZ;" : null,
                fastSrgb ? HALF_LIGHT_SRGB_FAST : HALF_LIGHT_SRGB,
                finished ? this.finishGlsl(wet, sheen, fog) : null,
                "void main() {",
                "\tivec2 px = ivec2(gl_FragCoord.xy);",
                "\tvec4 s = texelFetch(unlit, px, 0);",
                "\tvec3 l = texture2D(light, gl_FragCoord.xy / vec2(textureSize(unlit, 0))).rgb;",
                finished
                    ? "\tgl_FragColor = vec4(rrToSrgb(clamp(rrFinish(rrToLinear(s.rgb) * l, l, " + (sheen ? "texture2D(shone, gl_FragCoord.xy / vec2(textureSize(unlit, 0))).rgb" : "vec3(0.0)") + ", px), 0.0, 1.0)), s.a);"
                    : "\tgl_FragColor = vec4(rrToSrgb(clamp(rrToLinear(s.rgb) * l, 0.0, 1.0)), s.a);",
                "}"
            ].filter(line => line !== null).join("\n"),
            depthTest: false, depthWrite: false, blending: THREE.NoBlending
        });
        return (known[key] = this._fullScreen(material));
    }
};

/**
 * Whether a card that "shades fast" by its name draws the light split after all, found by trying it.
 *
 * The name's rule came from one measurement: the Iris Xe on Direct3D 11, where the split saved the card nothing and
 * cost the main thread 1.6 to 2.5 ms (2026-11-08). The same laptop on OpenGL, eight days and the light volume later:
 * the first room walked at 39.9 and 38.9 frames a second with the split against 32.1 and 33.9 without, North Haven
 * at 39.7, 39.9 and 40.0 against 36.1, 35.1 and 35.9, the full picture each time (2026-11-16). What a card gains is
 * the backend's and the map's business as much as its name's, so the machine says: when Auto first finds a window
 * of play short of its frames on such a card, and before it gives a level up, the split is drawn for a window and
 * left out for one, turn about (the window after each change not counted: its programs are being built), and it
 * is kept if its best window beat the best without it by GAIN. Auto holds its levels meanwhile (`note` returns
 * true): about sixteen seconds, once for a card and backend, kept with the browser's own storage for the game.
 * A machine that holds its rate is never tried, and loses nothing; a fixed setting (High, Medium, Low) judges no
 * windows and keeps what was found, or the name's rule. The depth laid first (DepthFirst) stays by the name: tried
 * the same day it bought nothing in three runs.
 */
Reactor3D.HalfLight.Trial = {
    enabled: true,
    /** Windows judged of each kind, and the share of frames the split must add. */
    PAIRS: 2,
    GAIN: 0.04,
    KEY: "rr.lightSplit.1",
    _card: null, _use: null, _run: null,
    card() {
        return typeof Graphics !== "undefined" && Graphics.gpuDescription ? String(Graphics.gpuDescription) : "";
    },
    /** What was found for `card` (true, false), or null. */
    read(card) {
        try { const kept = JSON.parse(localStorage.getItem(this.KEY) || "{}"); return typeof kept[card] === "boolean" ? kept[card] : null; }
        catch (error) { return null; }
    },
    write(card, value) {
        try { const kept = JSON.parse(localStorage.getItem(this.KEY) || "{}"); kept[card] = value; localStorage.setItem(this.KEY, JSON.stringify(kept)); }
        catch (error) { /* found again next session */ }
    },
    /** Whether the split is drawn on this card: what is being tried now, else what was found (asked by every pass). */
    use() {
        if (!this.enabled) return false;
        const card = this.card();
        if (this._card !== card) { this._card = card; this._use = card ? this.read(card) : null; this._run = null; }
        return this._run ? this._run.on : this._use === true;
    },
    /** Whether this card is one the name leaves out and nothing is found for yet. */
    open() {
        const H = Reactor3D.HalfLight;
        if (!this.enabled || !H.enabled || !H.SKIP_ON_FAST_SHADING || (H.WEAK_ONLY && Reactor3D.tier() !== "weak")) return false;
        if (!(Reactor3D.fastShading && Reactor3D.fastShading())) return false;
        this.use();
        return !!this._card && this._use === null;
    },
    /**
     * One of Auto's windows of play, `perSecond` frames drawn in it, `short` of its frames or not. True while a
     * trial is under way: Auto then leaves its levels as they are.
     */
    note(perSecond, short) {
        let run = this._run;
        if (!run) {
            if (!short || !this.open()) return false;
            this._run = { on: true, skip: true, with: [], without: [] };
            return true;
        }
        if (run.skip) { run.skip = false; return true; }
        (run.on ? run.with : run.without).push(perSecond);
        if (run.with.length >= this.PAIRS && run.without.length >= this.PAIRS) {
            const best = list => Math.max(...list);
            this._use = best(run.with) >= best(run.without) * (1 + this.GAIN);
            this.last = { with: run.with, without: run.without, use: this._use };
            this._run = null;
            this.write(this._card, this._use);
            return true;
        }
        run.on = !run.on; run.skip = true;
        return true;
    },
    /** What was found is forgotten for this card: tried again at the next short window. */
    reset() {
        this._run = null; this._use = null;
        try { const kept = JSON.parse(localStorage.getItem(this.KEY) || "{}"); delete kept[this.card()]; localStorage.setItem(this.KEY, JSON.stringify(kept)); } catch (error) { /* none kept */ }
    }
};
// (the end of HalfLight.Trial)

Reactor3D.Lighting = { file: "reactor_3d_lighting.js" };
})(typeof globalThis !== "undefined" ? globalThis : this);
