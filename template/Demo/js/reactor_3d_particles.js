//=============================================================================
// reactor_3d_particles.js — RPG Reactor 3D particles placed on a map
//=============================================================================
/*
 * An extension of Reactor3D (reactor_3d.js): in the game from scriptUrls, in
 * the editor from Reactor3D.EXTENSIONS, and in Node by the core's own tail.
 *
 * Fireflies and smoke a 3D map carries itself, placed with the editor's
 * Particles tool and stored in the map's sidecar as `reactor3d.particles`:
 *
 *   { "id": "particles1", "type": "fireflies", "x": 12.5, "y": 8, "height": 0.4,
 *     "amount": 30, "size": 0.4, "area": 3, "rise": 1.5, "speed": 1,
 *     "color": "#d8ff6a", "opacity": 1, "on": true }
 *
 * `x` and `y` are tiles, read as a model's are (a whole number is a tile's
 * middle); `height` is tiles over the ground there; `area` is how far the
 * particles spread to each side and `rise` how high they reach, in tiles.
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

    /** Each type's starting values and the most particles one emitter may have. */
    P.TYPES = {
        fireflies: { amount: 30, max: 200, size: 0.4, area: 3, rise: 1.5, speed: 1, color: "#d8ff6a", opacity: 1, height: 0.3 },
        smoke: { amount: 30, max: 100, size: 0.9, area: 0.7, rise: 4, speed: 1, color: "#9a9a9a", opacity: 0.45, height: 0 }
    };
    /** Past this many tiles from the camera an emitter is not drawn. */
    P.CULL = 70;
    /** Seconds one puff of smoke lives at speed 1. */
    P.SMOKE_LIFE = 6;

    const TAU = Math.PI * 2;
    const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
    const number = (value, fallback, low, high) => {
        const n = value === null || value === "" ? NaN : Number(value);
        return Number.isFinite(n) ? clamp(n, low, high) : fallback;
    };
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    /** 0 to 1, the same for the same two numbers every time. */
    const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7 + 74.7) * 43758.5453; return s - Math.floor(s); };

    /** One emitter with every field bounded; null for a type this version does not know. */
    P.normalize = function(entry, fallbackId) {
        if (!entry || typeof entry !== "object") return null;
        const own = Object.prototype.hasOwnProperty.call(P.TYPES, entry.type) ? P.TYPES[entry.type] : null;
        if (!own) return null;
        return {
            id: entry.id ? String(entry.id) : String(fallbackId || "particles"),
            type: entry.type,
            x: number(entry.x, 0, -10000, 10000),
            y: number(entry.y, 0, -10000, 10000),
            height: number(entry.height, own.height, -64, 512),
            amount: Math.round(number(entry.amount, own.amount, 1, own.max)),
            size: number(entry.size, own.size, 0.02, 10),
            area: number(entry.area, own.area, 0, 50),
            rise: number(entry.rise, own.rise, 0, 50),
            speed: number(entry.speed, own.speed, 0, 5),
            color: /^#[0-9a-f]{6}$/i.test(String(entry.color)) ? String(entry.color).toLowerCase() : own.color,
            opacity: number(entry.opacity, own.opacity, 0, 1),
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
     * Particle `i` of an emitter at `seconds`: `out` gets x, y, z (tiles from
     * the emitter, y up), size (tiles across), alpha (0 to 1) and turn (radians).
     */
    P.sample = function(emitter, i, seconds, out) {
        const t = seconds * emitter.speed;
        if (emitter.type === "fireflies") {
            const a = hash(i, 1), b = hash(i, 2), c = hash(i, 3), d = hash(i, 4), e = hash(i, 5);
            // A place of its own, and a slow wander about it that never quite repeats.
            const reach = Math.sqrt(b) * emitter.area, stray = Math.min(0.9, emitter.area * 0.35);
            out.x = Math.cos(a * TAU) * reach * 0.8 + stray * (Math.sin(t * (0.35 + c * 0.3) + d * TAU) * 0.65 + Math.sin(t * (0.9 + a * 0.4) + e * TAU) * 0.35);
            out.z = Math.sin(a * TAU) * reach * 0.8 + stray * (Math.cos(t * (0.3 + d * 0.3) + c * TAU) * 0.65 + Math.sin(t * (0.8 + b * 0.5) + a * TAU) * 0.35);
            const bob = Math.sin(t * (0.5 + e * 0.4) + b * TAU) * 0.5 + 0.5;
            out.y = emitter.rise * (c * 0.7 + bob * 0.3);
            // Dark, a quick glow, a slower fade: each to its own beat.
            const beat = t * (0.16 + d * 0.14) + e, phase = beat - Math.floor(beat);
            out.alpha = emitter.opacity * smooth(0, 0.14, phase) * (1 - smooth(0.26, 0.62, phase));
            out.size = emitter.size * (0.75 + a * 0.5);
            out.turn = 0;
            return out;
        }
        // Smoke: a steady stream, each puff starting as the one before it has moved on.
        const life = t / P.SMOKE_LIFE + (i + hash(i, 6) * 0.6) / emitter.amount;
        const turn = Math.floor(life), age = life - turn;
        const a = hash(i + turn * 13, 7), b = hash(i + turn * 13, 8), c = hash(i + turn * 13, 9);
        const spread = emitter.area * (0.12 + 0.88 * age) * Math.sqrt(b);
        const sway = emitter.area * 0.35 * age;
        out.x = Math.cos(a * TAU) * spread + Math.sin(t * 0.5 + age * 2.5) * sway;
        out.z = Math.sin(a * TAU) * spread + Math.cos(t * 0.37 + age * 2) * sway;
        // Fast out of the source, slowing as it thins.
        out.y = emitter.rise * (1 - (1 - age) * (1 - age) * 0.6 - (1 - age) * 0.4);
        out.alpha = emitter.opacity * smooth(0, 0.1, age) * (1 - smooth(0.4, 1, age));
        out.size = emitter.size * (0.35 + 1.05 * age) * (0.8 + c * 0.4);
        out.turn = a * TAU + (c - 0.5) * age * 2;
        return out;
    };

    /** The bare ground under an emitter: its cell's elevation and the terrain's rise, pieces left out. */
    P.groundAt = function(mapData, x, y) {
        const wx = x + 0.5, wz = y + 0.5;
        return R.elevationAt(mapData, Math.floor(wx), Math.floor(wz)) + (R.terrainHeightAt ? R.terrainHeightAt(mapData, wx, wz) : 0);
    };

    /**
     * How lit smoke is at a world point, 0 to 1 for each of red, green and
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
            // A beam or a cone lights only where it points; smoke takes the lights that shine all round.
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
    /** White with the shape in its alpha: a small bright core in a wide glow, or a lumpy soft puff. */
    P.picture = function(type) {
        const data = new Uint8Array(SIDE * SIDE * 4);
        for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
            const u = (x + 0.5) / SIDE * 2 - 1, v = (y + 0.5) / SIDE * 2 - 1, r = Math.sqrt(u * u + v * v);
            let alpha;
            if (type === "fireflies") {
                const rim = clamp(1 - r, 0, 1);
                alpha = clamp(rim * rim * 0.45 + (1 - smooth(0.06, 0.22, r)), 0, 1);
            } else {
                const lumps = Math.sin(u * 5.1 + 1.3) * Math.cos(v * 4.7 - 0.6) * 0.16 + Math.sin(u * 9.3 - v * 7.9) * 0.08;
                alpha = 1 - smooth(0.15, 0.95, r + lumps * (1 - r * r * 0.6));
                alpha *= 1 - smooth(0.85, 1, r);
            }
            const at = (y * SIDE + x) * 4;
            data[at] = data[at + 1] = data[at + 2] = 255;
            data[at + 3] = Math.round(clamp(alpha, 0, 1) * 255);
        }
        return data;
    };

    P.material = function(type) {
        const texture = new THREE.DataTexture(P.picture(type), SIDE, SIDE, THREE.RGBAFormat);
        texture.magFilter = texture.minFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        const glow = type === "fireflies";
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
        geometry.setIndex(new THREE.BufferAttribute(index, 1));
        geometry.boundingSphere = new THREE.Sphere();
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = "particles:" + emitter.id;
        mesh.renderOrder = 9;
        mesh.userData.rrParticles = emitter.id;
        return mesh;
    };

    const spot = { x: 0, y: 0, z: 0, size: 0, alpha: 0, turn: 0 }, lit = [1, 1, 1];

    /** Write an emitter's quads for this moment, facing along `right` and `up` (world vectors). */
    P.write = function(mesh, emitter, ground, seconds, right, up) {
        const position = mesh.geometry.attributes.position, colour = mesh.geometry.attributes.color;
        const at = position.array, tint = colour.array;
        const base = mesh.userData.rrColour || (mesh.userData.rrColour = new THREE.Color());
        if (mesh.userData.rrHex !== emitter.color) { mesh.userData.rrHex = emitter.color; base.set(emitter.color); }
        const y0 = ground + emitter.height;
        mesh.position.set(emitter.x + 0.5, y0, emitter.y + 0.5);
        if (emitter.type === "smoke") P.lightAt(mesh.position.x, y0 + emitter.rise * 0.3, mesh.position.z, lit);
        else lit[0] = lit[1] = lit[2] = 1;
        const red = base.r * lit[0], green = base.g * lit[1], blue = base.b * lit[2];
        for (let i = 0; i < emitter.amount; i++) {
            P.sample(emitter, i, seconds, spot);
            const half = spot.size / 2, c = Math.cos(spot.turn) * half, s = Math.sin(spot.turn) * half;
            for (let k = 0; k < 4; k++) {
                const u = k === 1 || k === 2 ? 1 : -1, v = k > 1 ? 1 : -1;
                const across = u * c - v * s, tall = u * s + v * c;
                const p = (i * 4 + k) * 3, q = (i * 4 + k) * 4;
                at[p] = spot.x + right.x * across + up.x * tall;
                at[p + 1] = spot.y + right.y * across + up.y * tall;
                at[p + 2] = spot.z + right.z * across + up.z * tall;
                tint[q] = red; tint[q + 1] = green; tint[q + 2] = blue; tint[q + 3] = spot.alpha;
            }
        }
        position.needsUpdate = true;
        colour.needsUpdate = true;
        const sphere = mesh.geometry.boundingSphere;
        sphere.center.set(0, emitter.rise / 2, 0);
        sphere.radius = emitter.rise / 2 + emitter.area * 1.5 + emitter.size * 1.5 + 1;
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
            store = this._particles = { group: new THREE.Group(), meshes: new Map(), materials: {}, right: new THREE.Vector3(), up: new THREE.Vector3() };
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
            const shape = emitter.type + ":" + emitter.amount;
            if (mesh && mesh.userData.rrShape !== shape) { drop(mesh); store.meshes.delete(emitter.id); mesh = null; }
            const away = Math.hypot(eye[12] - emitter.x - 0.5, eye[14] - emitter.y - 0.5) - emitter.area;
            if (!emitter.on || away > reach) { if (mesh) mesh.visible = false; continue; }
            if (!mesh) {
                const material = store.materials[emitter.type] || (store.materials[emitter.type] = P.material(emitter.type));
                mesh = P.mesh(emitter, material);
                mesh.userData.rrShape = shape;
                store.meshes.set(emitter.id, mesh);
                store.group.add(mesh);
            }
            mesh.visible = true;
            P.write(mesh, emitter, P.groundAt(mapData, emitter.x, emitter.y), frame / 60, store.right, store.up);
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
