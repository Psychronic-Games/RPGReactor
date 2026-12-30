/**
 * RRGlbOptimizer - shrink a GLB at import time without changing how it looks.
 *
 * AI-generated and photogrammetry models routinely ship data the runtime never
 * reads or reads at far more precision than a screen can show:
 *
 *   - TANGENT streams (VEC4 float32, ~25MB on a 3M-triangle export). The
 *     runtime's GLB reader never binds them; three.js shades normal maps from
 *     screen-space derivatives instead. Dropping them is free.
 *   - float32 skin weights. 16-bit normalized weights give 65,535 steps per
 *     bone influence - far below any visible threshold - at half the bytes.
 *     The runtime reader already normalizes integer weights.
 *   - Oversized textures. An 8K color map on a prop that covers 300px of
 *     screen decodes to the same pixels as a 2K one.
 *   - Pictures the runtime never samples: it draws a material's base color
 *     map only, so normal, metal-roughness, occlusion and emissive maps are
 *     bytes shipped and loaded for nothing.
 *   - Duplicate vertices. Exports split vertices per-face for flat shading or
 *     UV islands; welding the coincident ones (position, UV and normal all
 *     agreeing) reindexes the same triangles over far fewer vertices.
 *
 * Everything runs on plain DataView/Uint8Array so the module works in the
 * editor page and under node tests alike. Texture re-encoding needs a canvas,
 * so it is injected: pass `encodeImage` (see `canvasEncoder`) or textures are
 * left alone.
 *
 *   - Triangles a texture's seams hold. A model cut into thousands of texture
 *     islands cannot be reduced while its picture is kept, so a part can be
 *     rebuilt instead: reduced freely, with its picture painted again on a
 *     new layout (the `rebuild` preset, SurfaceRebake.js).
 *
 * Structural invariant: bufferView and accessor INDICES are preserved - data
 * and definitions are substituted in place (a rebuild adds views, a picture, a
 * texture and a material at the end) - except in the tangent-drop pass,
 * which garbage-collects and remaps every reference (primitives, morph
 * targets, animation samplers, skin bind matrices, images). Animations and
 * skins therefore survive untouched by construction everywhere else.
 */
(function(root) {
    'use strict';

    const COMPONENT_ARRAYS = {
        5120: Int8Array, 5121: Uint8Array, 5122: Int16Array,
        5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array
    };
    const TYPE_COMPONENTS = {
        SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16
    };

    /**
     * How far apart two vertices may sit and still be treated as the same
     * point, as a fraction of the model's largest dimension.
     *
     * Measured on a generated 1.9M-triangle prop that arrives with 64,446 open
     * edges: 0.0002 closes 8% of them, 0.0005 closes 71% while moving 8% of
     * the vertices, 0.001 closes 92% but moves 38%, and 0.002 moves 61%. Past
     * about 0.0005 the tolerance reaches the model's own triangle size, so it
     * stops closing cracks and starts flattening detail - which is the mistake
     * the weld grid used to make. Half a thousandth is the balance: on a
     * two-metre prop, a millimetre.
     */
    const DEFAULT_WELD_TOLERANCE = 0.0005;

    /**
     * Import-dialog presets. `meshRatio` is the share of triangles to keep by
     * edge collapse (0 = skip); `meshCells` is the fallback cluster grid
     * across the model's largest axis, used only for primitives the collapse
     * refuses (0 = leave geometry alone).
     *
     * `buildLods` is off. A distance level is a second and third copy of the
     * geometry written beside the model, which grows a project faster than the
     * reduction shrinks it - a 54 MB prop pays another 15 MB for levels it may
     * never be far enough away to use, and every copy ships. Reducing the model
     * itself is the cheaper trade: it costs nothing on disk and applies at
     * every distance. `lods()` is still here for anyone who wants the files.
     */
    const PRESETS = {
        optimize: { textureSize: 2048, textureQuality: 0.85, dropTangents: true, dropUnsampledImages: true, quantizeWeights: true, meshRatio: 0.6, meshCells: 1600, cacheOrder: true, buildLods: false, weldTolerance: DEFAULT_WELD_TOLERANCE },
        aggressive: { textureSize: 2048, textureQuality: 0.85, dropTangents: true, dropUnsampledImages: true, quantizeWeights: true, meshRatio: 0.25, meshCells: 700, cacheOrder: true, buildLods: false, weldTolerance: DEFAULT_WELD_TOLERANCE },
        // `rebuild`: each opaque, rigid, textured part is reduced freely and its picture painted again on a new
        // layout (SurfaceRebake.js): the way down for a model whose texture seams hold the collapse (a generated prop of
        // 488,186 triangles stops at 347,945 under "aggressive" and reaches any target here). The model is taken to
        // `rebuildShare` of its triangles, no lower than `rebuildMin` and no higher than `rebuildMax`; parts it
        // cannot take (cut-outs, skins, shape keys, a normal or glow map) are reduced as "aggressive" reduces them.
        rebuild: { textureSize: 2048, textureQuality: 0.85, dropTangents: true, dropUnsampledImages: true, quantizeWeights: true, meshRatio: 0.25, meshCells: 700, cacheOrder: true, buildLods: false, weldTolerance: DEFAULT_WELD_TOLERANCE,
            rebuild: true, rebuildShare: 0.1, rebuildMin: 12000, rebuildMax: 60000, rebuildTextureSize: 2048 }
    };

    /** A part under this many triangles is not rebuilt: there is nothing worth a new picture in it. */
    const REBUILD_MIN_PART = 2000;

    /**
     * Distance levels generated beside an imported model: geometry-only GLBs
     * at coarser weld grids, swapped in by the runtime as a model recedes.
     * Measured on a 1.9M-triangle prop: 300 cells keeps a quarter of the
     * triangles, 120 about a twentieth. Skipped below `minTriangles`, where
     * the full mesh is already cheap.
     */
    const LOD_LEVELS = [
        { suffix: 'lod1', ratio: 0.25, meshCells: 300 },
        { suffix: 'lod2', ratio: 0.05, meshCells: 120 }
    ];
    const LOD_MIN_TRIANGLES = 20000;

    function vertexCacheOrder() {
        if (root.RRVertexCacheOrder) return root.RRVertexCacheOrder;
        if (typeof require === 'function') {
            try { return require('./VertexCacheOrder.js'); } catch (error) { return null; }
        }
        return null;
    }

    function quadricDecimator() {
        if (root.RRQuadricDecimator) return root.RRQuadricDecimator;
        if (typeof require === 'function') {
            try { return require('./QuadricDecimator.js'); } catch (error) { return null; }
        }
        return null;
    }

    function meshRepair() {
        if (root.RRMeshRepair) return root.RRMeshRepair;
        if (typeof require === 'function') {
            try { return require('./MeshRepair.js'); } catch (error) { return null; }
        }
        return null;
    }

    function surfaceRebake() {
        if (root.RRSurfaceRebake) return root.RRSurfaceRebake;
        if (typeof require === 'function') {
            try { return require('./SurfaceRebake.js'); } catch (error) { return null; }
        }
        return null;
    }

    function parseGlb(bytes) {
        const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        if (data.length < 20) return null;
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        if (view.getUint32(0, true) !== 0x46546C67) return null;
        const jsonLength = view.getUint32(12, true);
        if (view.getUint32(16, true) !== 0x4E4F534A) return null;
        let json;
        try {
            json = JSON.parse(new TextDecoder().decode(data.subarray(20, 20 + jsonLength)));
        } catch (error) {
            return null;
        }
        let bin = new Uint8Array(0);
        const binHeader = 20 + jsonLength;
        if (data.length >= binHeader + 8 && view.getUint32(binHeader + 4, true) === 0x004E4942) {
            const binLength = view.getUint32(binHeader, true);
            bin = data.subarray(binHeader + 8, binHeader + 8 + binLength);
        }
        return { json, bin };
    }

    function accessorByteLength(accessor) {
        const comps = TYPE_COMPONENTS[accessor.type] || 0;
        const Ctor = COMPONENT_ARRAYS[accessor.componentType];
        return Ctor ? accessor.count * comps * Ctor.BYTES_PER_ELEMENT : 0;
    }

    function imageDimensions(data, mimeType) {
        try {
            const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
            if (mimeType === 'image/png' && data.length > 26) {
                return { width: view.getUint32(16), height: view.getUint32(20), hasAlpha: data[25] === 4 || data[25] === 6 };
            }
            if (mimeType === 'image/jpeg') {
                let at = 2;
                while (at < data.length - 9) {
                    if (data[at] !== 0xFF) { at++; continue; }
                    const marker = data[at + 1];
                    if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
                        return { width: view.getUint16(at + 7), height: view.getUint16(at + 5), hasAlpha: false };
                    }
                    at += 2 + view.getUint16(at + 2);
                }
            }
        } catch (error) {
            // Unreadable header: report no dimensions rather than fail the import.
        }
        return { width: 0, height: 0, hasAlpha: false };
    }

    function imageData(json, bin, image) {
        if (image.bufferView == null) return null;
        const view = json.bufferViews[image.bufferView];
        return bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    }

    /** What is on the table, for the import dialog. Null when the bytes are not a GLB this module can read. */
    function analyze(bytes) {
        const parsed = parseGlb(bytes);
        if (!parsed) return null;
        const { json, bin } = parsed;
        // A file this optimizer cannot rewrite (a required extension, such as the Character Builder's quantized
        // vertices, or sparse morph data) is still counted: the 3D Models page showed "cost could not be read"
        // for every Character Builder model (owner, 2026-12-06). `optimize` leaves such a file as it is.
        // Compressed geometry (Draco, meshopt) is still declined: its counts are not to be trusted from the accessors.
        const required = Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
        if (required.some(name => name !== 'KHR_mesh_quantization')) return null;
        const rewritable = !required.length && !(json.accessors || []).some(a => a.sparse);
        const result = {
            rewritable,
            bytes: bytes.length,
            images: [],
            tangentBytes: 0,
            floatWeightBytes: 0,
            triangles: 0,
            vertices: 0,
            animated: (json.animations || []).length > 0,
            // What the frame actually pays, beyond triangles: one primitive is
            // one draw call, and a skinned mesh is posed on the CPU every
            // frame and carries no distance levels.
            primitives: 0,
            meshes: (json.meshes || []).length,
            materials: (json.materials || []).length,
            animations: (json.animations || []).length,
            skinned: (json.skins || []).length > 0,
            bones: (json.skins || []).reduce((most, skin) =>
                Math.max(most, (skin.joints || []).length), 0)
        };
        for (const image of json.images || []) {
            const data = imageData(json, bin, image);
            if (!data) continue;
            const dims = imageDimensions(data, image.mimeType);
            result.images.push({ mimeType: image.mimeType, bytes: data.length, width: dims.width, height: dims.height, hasAlpha: dims.hasAlpha });
        }
        const counted = new Set();
        const tally = index => {
            if (index == null || counted.has(index)) return 0;
            counted.add(index);
            return accessorByteLength(json.accessors[index]);
        };
        for (const mesh of json.meshes || []) {
            for (const prim of mesh.primitives || []) {
                const attrs = prim.attributes || {};
                result.primitives++;
                result.tangentBytes += tally(attrs.TANGENT);
                const weights = attrs.WEIGHTS_0 != null ? json.accessors[attrs.WEIGHTS_0] : null;
                if (weights && weights.componentType === 5126) result.floatWeightBytes += tally(attrs.WEIGHTS_0);
                if (attrs.POSITION != null) result.vertices += json.accessors[attrs.POSITION].count;
                result.triangles += Math.floor((prim.indices != null
                    ? json.accessors[prim.indices].count
                    : (attrs.POSITION != null ? json.accessors[attrs.POSITION].count : 0)) / 3);
                for (const target of prim.targets || []) {
                    result.tangentBytes += tally(target.TANGENT);
                }
            }
        }
        return result;
    }

    /** Typed-array view over an accessor's current data (replacement buffer if one is staged, the original bin otherwise). */
    function accessorArray(json, bin, replacements, index) {
        const accessor = json.accessors[index];
        const Ctor = COMPONENT_ARRAYS[accessor.componentType];
        const comps = TYPE_COMPONENTS[accessor.type];
        const staged = replacements.get(accessor.bufferView);
        if (staged) {
            return new Ctor(staged.buffer, staged.byteOffset + (accessor.byteOffset || 0), accessor.count * comps);
        }
        const view = json.bufferViews[accessor.bufferView];
        return new Ctor(bin.buffer, bin.byteOffset + (view.byteOffset || 0) + (accessor.byteOffset || 0), accessor.count * comps);
    }

    /** True when the accessor is the sole tenant of an unstrided bufferView, so its data can be swapped wholesale. */
    function ownsView(json, index) {
        const accessor = json.accessors[index];
        if ((accessor.byteOffset || 0) !== 0) return false;
        if (json.bufferViews[accessor.bufferView].byteStride) return false;
        return !json.accessors.some((other, at) => at !== index && other.bufferView === accessor.bufferView);
    }

    /**
     * Close hairline cracks by snapping near-coincident vertices onto one
     * position. Generated and scanned models arrive stitched only
     * approximately: two sides of a join sit a ten-thousandth apart, which
     * reads as a hole in the surface and, worse, as a mesh boundary to
     * anything that reduces the model - so the crack is preserved and widened
     * rather than closed. Positions move, nothing merges: each vertex keeps
     * its own index, its own UV and its own skin weights, so a texture seam is
     * not smeared. Once snapped, the two sides are exactly coincident, which
     * means seamVertices() below pins them and the reduction holds them shut.
     *
     * `epsilon` is a distance in model units. Returns how many moved.
     */
    function weldNearby(positions, count, epsilon) {
        if (!(epsilon > 0) || count < 2) return 0;
        const cell = epsilon;
        const limit = epsilon * epsilon;
        // An integer spatial hash, not a string key: this runs 27 lookups per
        // vertex and a million-vertex mesh would spend minutes building the
        // keys alone. Two cells can collide onto one bucket, which costs a few
        // extra distance checks and nothing else - every candidate is measured
        // before it is accepted.
        const buckets = new Map();
        const hash = (cx, cy, cz) => (((cx * 73856093) ^ (cy * 19349663) ^ (cz * 83492791)) >>> 0);
        let moved = 0;
        for (let i = 0; i < count; i++) {
            const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
            const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
            // A match can sit in any touching cell: two points a hair apart
            // very often straddle a cell boundary.
            let found = -1;
            for (let dx = -1; dx <= 1 && found < 0; dx++) {
                for (let dy = -1; dy <= 1 && found < 0; dy++) {
                    for (let dz = -1; dz <= 1 && found < 0; dz++) {
                        const list = buckets.get(hash(cx + dx, cy + dy, cz + dz));
                        if (!list) continue;
                        for (let k = 0; k < list.length; k++) {
                            const j = list[k];
                            const ddx = positions[j * 3] - x;
                            const ddy = positions[j * 3 + 1] - y;
                            const ddz = positions[j * 3 + 2] - z;
                            if (ddx * ddx + ddy * ddy + ddz * ddz <= limit) { found = j; break; }
                        }
                    }
                }
            }
            if (found >= 0) {
                if (positions[i * 3] !== positions[found * 3]
                    || positions[i * 3 + 1] !== positions[found * 3 + 1]
                    || positions[i * 3 + 2] !== positions[found * 3 + 2]) {
                    positions[i * 3] = positions[found * 3];
                    positions[i * 3 + 1] = positions[found * 3 + 1];
                    positions[i * 3 + 2] = positions[found * 3 + 2];
                    moved++;
                }
            } else {
                const key = hash(cx, cy, cz);
                const list = buckets.get(key);
                if (list) list.push(i); else buckets.set(key, [i]);
            }
        }
        return moved;
    }

    /** Every primitive in declaration order: how a part's mesh index counts. */
    function flatPrimitives(json) {
        const out = [];
        for (const mesh of json.meshes || []) {
            for (const prim of mesh.primitives || []) out.push(prim);
        }
        return out;
    }

    /**
     * Give every primitive data of its own. Parts of one shape may point at the same accessors (the Assembly Builder
     * writes a repeated part once); reduced in turn, the second was read from what the first had left behind and the
     * file came out broken. The copies are only taken when geometry is about to be rewritten.
     */
    function ownParts(json, bin, replacements) {
        const taken = new Set();
        const own = index => {
            const accessor = json.accessors[index];
            if (!taken.has(index)) { taken.add(index); return index; }
            if (accessor.bufferView == null || json.bufferViews[accessor.bufferView].byteStride) return index;
            const copy = Object.assign({}, accessor, { bufferView: addView(json, replacements, accessorArray(json, bin, replacements, index).slice()), byteOffset: 0 });
            json.accessors.push(copy);
            taken.add(json.accessors.length - 1);
            return json.accessors.length - 1;
        };
        for (const prim of flatPrimitives(json)) {
            for (const name of Object.keys(prim.attributes || {})) prim.attributes[name] = own(prim.attributes[name]);
            if (prim.indices != null) prim.indices = own(prim.indices);
        }
    }

    /** Triangle centres of a primitive, as a flat array of x,y,z. */
    function triangleCentroids(json, bin, prim) {
        const attrs = prim.attributes || {};
        if (attrs.POSITION == null) return null;
        const pos = accessorArray(json, bin, new Map(), attrs.POSITION);
        let idx = null;
        if (prim.indices != null) idx = accessorArray(json, bin, new Map(), prim.indices);
        const count = Math.floor((idx ? idx.length : pos.length / 3) / 3);
        const out = new Float32Array(count * 3);
        for (let t = 0; t < count; t++) {
            const a = idx ? idx[t * 3] : t * 3;
            const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
            const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
            for (let k = 0; k < 3; k++) {
                out[t * 3 + k] = (pos[a * 3 + k] + pos[b * 3 + k] + pos[c * 3 + k]) / 3;
            }
        }
        return out;
    }

    /** Boolean membership per triangle, from a part's [start, count] runs. */
    function runsToFlags(runs, count) {
        const flags = new Uint8Array(count);
        for (const [start, length] of runs || []) {
            for (let t = start; t < start + length && t < count; t++) flags[t] = 1;
        }
        return flags;
    }

    /** Membership back to the compact [start, count] runs the sidecar stores. */
    function flagsToRuns(flags) {
        const runs = [];
        let start = -1;
        for (let t = 0; t <= flags.length; t++) {
            if (t < flags.length && flags[t]) { if (start < 0) start = t; }
            else if (start >= 0) { runs.push([start, t - start]); start = -1; }
        }
        return runs;
    }

    /**
     * Re-derive carved parts across a reduction.
     *
     * A part is stored as runs of triangle indices, and a reduction destroys
     * those outright: the triangles they name no longer exist. But an index is
     * only how the part is written down - a part is really a *region of the
     * surface*, and that survives. Each surviving triangle takes the
     * membership of the original triangle nearest its centre, so the region
     * comes back where it was. Its boundary can shift by a triangle, which is
     * the same tolerance the reduction already applies to the silhouette.
     *
     * `parts` is the sidecar's array. Returns a new array, or null if the
     * models cannot be paired (different primitive counts), in which case the
     * caller should leave the geometry alone rather than write a broken part.
     */
    function remapParts(originalBytes, resultBytes, parts) {
        if (!Array.isArray(parts) || !parts.length) return parts || [];
        const before = parseGlb(originalBytes);
        const after = parseGlb(resultBytes);
        if (!before || !after) return null;
        const oldPrims = flatPrimitives(before.json);
        const newPrims = flatPrimitives(after.json);
        if (!oldPrims.length || oldPrims.length !== newPrims.length) return null;

        const mapped = parts.map(part => ({
            name: part.name, pivot: part.pivot, meshes: {}
        }));
        // Which primitives any part actually mentions; the rest cost nothing.
        const wanted = new Set();
        for (const part of parts) {
            for (const key of Object.keys(part.meshes || {})) wanted.add(Number(key));
        }

        for (const index of wanted) {
            if (!(index >= 0) || index >= oldPrims.length) return null;
            const oldCentroids = triangleCentroids(before.json, before.bin, oldPrims[index]);
            const newCentroids = triangleCentroids(after.json, after.bin, newPrims[index]);
            if (!oldCentroids || !newCentroids) return null;
            const oldCount = oldCentroids.length / 3;
            const newCount = newCentroids.length / 3;
            if (!oldCount || !newCount) return null;

            const flagsPerPart = parts.map(part =>
                runsToFlags((part.meshes || {})[index], oldCount));

            // A grid over the original centres, sized so a cell holds a
            // handful of triangles: dense enough to keep the search local,
            // coarse enough that a neighbour is nearly always in reach.
            const extent = positionExtent(oldCentroids, oldCount) || 1;
            const cell = extent / Math.max(8, Math.cbrt(oldCount) * 2);
            const hash = (cx, cy, cz) => (((cx * 73856093) ^ (cy * 19349663) ^ (cz * 83492791)) >>> 0);
            const grid = new Map();
            for (let t = 0; t < oldCount; t++) {
                const key = hash(
                    Math.floor(oldCentroids[t * 3] / cell),
                    Math.floor(oldCentroids[t * 3 + 1] / cell),
                    Math.floor(oldCentroids[t * 3 + 2] / cell));
                const list = grid.get(key);
                if (list) list.push(t); else grid.set(key, [t]);
            }

            const newFlags = parts.map(() => new Uint8Array(newCount));
            for (let t = 0; t < newCount; t++) {
                const x = newCentroids[t * 3], y = newCentroids[t * 3 + 1], z = newCentroids[t * 3 + 2];
                const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
                let best = -1, bestDistance = Infinity;
                // Widen the search until something is found: a reduced
                // triangle can sit a little away from any original centre.
                for (let ring = 1; ring <= 4 && best < 0; ring++) {
                    for (let dx = -ring; dx <= ring; dx++) {
                        for (let dy = -ring; dy <= ring; dy++) {
                            for (let dz = -ring; dz <= ring; dz++) {
                                // Only the shell of each ring after the first.
                                if (ring > 1 && Math.abs(dx) !== ring && Math.abs(dy) !== ring && Math.abs(dz) !== ring) continue;
                                const list = grid.get(hash(cx + dx, cy + dy, cz + dz));
                                if (!list) continue;
                                for (let k = 0; k < list.length; k++) {
                                    const o = list[k];
                                    const ddx = oldCentroids[o * 3] - x;
                                    const ddy = oldCentroids[o * 3 + 1] - y;
                                    const ddz = oldCentroids[o * 3 + 2] - z;
                                    const d = ddx * ddx + ddy * ddy + ddz * ddz;
                                    if (d < bestDistance) { bestDistance = d; best = o; }
                                }
                            }
                        }
                    }
                }
                if (best < 0) continue;
                for (let p = 0; p < parts.length; p++) {
                    if (flagsPerPart[p][best]) newFlags[p][t] = 1;
                }
            }

            for (let p = 0; p < parts.length; p++) {
                if (!(parts[p].meshes || {})[index]) continue;
                const runs = flagsToRuns(newFlags[p]);
                if (runs.length) mapped[p].meshes[index] = runs;
            }
        }

        // A part that came back empty would silently stop animating; say so by
        // refusing the whole remap rather than writing a part that selects
        // nothing.
        for (let p = 0; p < parts.length; p++) {
            if (Object.keys(parts[p].meshes || {}).length && !Object.keys(mapped[p].meshes).length) return null;
        }
        return mapped;
    }

    /** glTF requires min/max on POSITION, and rewritten positions need new ones. */
    function setPositionBounds(json, index, positions) {
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < positions.length; i += 3) {
            for (let k = 0; k < 3; k++) {
                if (positions[i + k] < min[k]) min[k] = positions[i + k];
                if (positions[i + k] > max[k]) max[k] = positions[i + k];
            }
        }
        json.accessors[index].min = min;
        json.accessors[index].max = max;
    }

    /** The largest span of a set of positions, used to scale a tolerance. */
    function positionExtent(positions, count) {
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let i = 0; i < count; i++) {
            const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
            if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        }
        return Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0);
    }

    /**
     * Flag every vertex whose exact position is shared by another vertex.
     * Those are the UV/normal seam duplicates: one point in space stored
     * twice so each island can carry its own texture coordinate. They read as
     * mesh boundaries in index space even though the surface is continuous
     * there, so a decimator left to itself collapses the two copies in
     * different directions and cracks the model open along every seam.
     */
    function seamVertices(positions, count) {
        const seen = new Map();
        const locked = new Uint8Array(count);
        for (let i = 0; i < count; i++) {
            const key = positions[i * 3].toFixed(5) + ',' + positions[i * 3 + 1].toFixed(5) + ',' + positions[i * 3 + 2].toFixed(5);
            const first = seen.get(key);
            if (first === undefined) seen.set(key, i);
            else { locked[first] = 1; locked[i] = 1; }
        }
        return locked;
    }

    /** Triangles across every primitive, counting unindexed ones by vertex. */
    function triangleCount(json) {
        let total = 0;
        for (const mesh of json.meshes || []) {
            for (const prim of mesh.primitives || []) {
                if (prim.indices != null) total += json.accessors[prim.indices].count / 3;
                else if (prim.attributes && prim.attributes.POSITION != null) total += json.accessors[prim.attributes.POSITION].count / 3;
            }
        }
        return Math.floor(total);
    }

    function substitute(json, replacements, index, array, type, componentType, extra) {
        const accessor = json.accessors[index];
        replacements.set(accessor.bufferView, new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
        accessor.count = array.length / TYPE_COMPONENTS[type];
        accessor.componentType = componentType;
        accessor.type = type;
        accessor.byteOffset = 0;
        delete accessor.min;
        delete accessor.max;
        Object.assign(accessor, extra || {});
    }

    /**
     * Weld a primitive's vertices by position cell. Verts merge only when their
     * UVs sit within about a cell of each other on the atlas AND their normals
     * agree, so texture seams keep their border and hair cards / thin shells
     * keep both faces. Skin joints and weights ride along verbatim from each
     * cluster's first vertex - never blended across different bone sets.
     */
    function clusterPrimitive(json, bin, replacements, prim, cells, notes) {
        const attrs = prim.attributes || {};
        const needed = ['POSITION', 'NORMAL', 'TEXCOORD_0'];
        if (prim.indices == null || needed.some(name => attrs[name] == null)) return;
        if (prim.mode != null && prim.mode !== 4) return;
        if (prim.targets && prim.targets.length) return;
        // Any attribute this pass does not rewrite (COLOR_0, TEXCOORD_1, a kept
        // TANGENT...) would keep the old vertex count and corrupt the mesh.
        const handled = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0'];
        if (Object.keys(attrs).some(name => handled.indexOf(name) < 0)) {
            notes.push('extra vertex attributes present; geometry left alone');
            return;
        }
        const owned = Object.values(attrs).concat([prim.indices]);
        if (owned.some(index => !ownsView(json, index))) { notes.push('mesh attributes share buffer views; geometry left alone'); return; }

        const pos = accessorArray(json, bin, replacements, attrs.POSITION);
        const nor = accessorArray(json, bin, replacements, attrs.NORMAL);
        const uv = accessorArray(json, bin, replacements, attrs.TEXCOORD_0);
        const idx = accessorArray(json, bin, replacements, prim.indices);
        const joints = attrs.JOINTS_0 != null ? accessorArray(json, bin, replacements, attrs.JOINTS_0) : null;
        const weights = attrs.WEIGHTS_0 != null ? accessorArray(json, bin, replacements, attrs.WEIGHTS_0) : null;
        const count = json.accessors[attrs.POSITION].count;

        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < count; i++) {
            for (let k = 0; k < 3; k++) {
                const value = pos[i * 3 + k];
                if (value < min[k]) min[k] = value;
                if (value > max[k]) max[k] = value;
            }
        }
        const span = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-9);
        const cell = span / cells;
        const uvTolerance = 1.2 / cells;

        const buckets = new Map();
        const remap = new Uint32Array(count);
        let next = 0;
        const oPos = [], oNor = [], oUv = [], oJoints = [], oWeights = [], merged = [];
        for (let i = 0; i < count; i++) {
            const key = Math.round((pos[i * 3] - min[0]) / cell) + ':'
                + Math.round((pos[i * 3 + 1] - min[1]) / cell) + ':'
                + Math.round((pos[i * 3 + 2] - min[2]) / cell);
            let bucket = buckets.get(key);
            if (!bucket) { bucket = []; buckets.set(key, bucket); }
            let at = -1;
            for (const candidate of bucket) {
                if (Math.abs(uv[i * 2] - oUv[candidate * 2]) >= uvTolerance
                    || Math.abs(uv[i * 2 + 1] - oUv[candidate * 2 + 1]) >= uvTolerance) continue;
                const length = Math.hypot(oNor[candidate * 3], oNor[candidate * 3 + 1], oNor[candidate * 3 + 2]) || 1;
                const dot = (nor[i * 3] * oNor[candidate * 3]
                    + nor[i * 3 + 1] * oNor[candidate * 3 + 1]
                    + nor[i * 3 + 2] * oNor[candidate * 3 + 2]) / length;
                if (dot > 0.35) { at = candidate; break; }
            }
            if (at < 0) {
                at = next++;
                bucket.push(at);
                oPos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
                oNor.push(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]);
                oUv.push(uv[i * 2], uv[i * 2 + 1]);
                if (joints) {
                    for (let k = 0; k < 4; k++) { oJoints.push(joints[i * 4 + k]); oWeights.push(weights[i * 4 + k]); }
                }
                merged.push(1);
            } else {
                const seen = merged[at]++;
                for (let k = 0; k < 3; k++) {
                    oPos[at * 3 + k] += (pos[i * 3 + k] - oPos[at * 3 + k]) / (seen + 1);
                    oNor[at * 3 + k] += (nor[i * 3 + k] - oNor[at * 3 + k]) / (seen + 1);
                }
            }
            remap[i] = at;
        }
        if (next >= count) return;
        for (let i = 0; i < next; i++) {
            const x = oNor[i * 3], y = oNor[i * 3 + 1], z = oNor[i * 3 + 2];
            const length = Math.hypot(x, y, z) || 1;
            oNor[i * 3] = x / length; oNor[i * 3 + 1] = y / length; oNor[i * 3 + 2] = z / length;
        }
        const oIdx = [];
        for (let at = 0; at < idx.length; at += 3) {
            const a = remap[idx[at]], b = remap[idx[at + 1]], c = remap[idx[at + 2]];
            if (a !== b && b !== c && a !== c) oIdx.push(a, b, c);
        }

        const posArray = new Float32Array(oPos);
        const newMin = [Infinity, Infinity, Infinity], newMax = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < next; i++) {
            for (let k = 0; k < 3; k++) {
                const value = posArray[i * 3 + k];
                if (value < newMin[k]) newMin[k] = value;
                if (value > newMax[k]) newMax[k] = value;
            }
        }
        substitute(json, replacements, attrs.POSITION, posArray, 'VEC3', 5126, { min: newMin, max: newMax });
        substitute(json, replacements, attrs.NORMAL, new Float32Array(oNor), 'VEC3', 5126);
        substitute(json, replacements, attrs.TEXCOORD_0, new Float32Array(oUv), 'VEC2', 5126);
        if (joints) {
            const JointsCtor = joints.constructor;
            const jointsType = json.accessors[attrs.JOINTS_0].componentType;
            substitute(json, replacements, attrs.JOINTS_0, JointsCtor.from(oJoints), 'VEC4', jointsType);
            const WeightsCtor = weights.constructor;
            const weightsAccessor = json.accessors[attrs.WEIGHTS_0];
            substitute(json, replacements, attrs.WEIGHTS_0, WeightsCtor.from(oWeights), 'VEC4',
                weightsAccessor.componentType, weightsAccessor.normalized ? { normalized: true } : {});
        }
        const IndexCtor = next < 65536 ? Uint16Array : Uint32Array;
        substitute(json, replacements, prim.indices, IndexCtor.from(oIdx), 'SCALAR', next < 65536 ? 5123 : 5125);
        notes.push(`mesh ${count} -> ${next} vertices, ${Math.floor(idx.length / 3)} -> ${Math.floor(oIdx.length / 3)} triangles`);
    }

    /** float32 skin weights -> 16-bit normalized, each vertex's four weights pinned to sum exactly 1. */
    function quantizeWeights(json, bin, replacements, notes) {
        const handled = new Set();
        for (const mesh of json.meshes || []) {
            for (const prim of mesh.primitives || []) {
                const index = prim.attributes && prim.attributes.WEIGHTS_0;
                if (index == null || handled.has(index)) continue;
                handled.add(index);
                const accessor = json.accessors[index];
                if (accessor.componentType !== 5126 || accessor.type !== 'VEC4') continue;
                if (!ownsView(json, index)) { notes.push('skin weights share a buffer view; left as float'); continue; }
                const floats = accessorArray(json, bin, replacements, index);
                const packed = new Uint16Array(accessor.count * 4);
                for (let i = 0; i < accessor.count; i++) {
                    let sum = 0, top = 0;
                    for (let k = 0; k < 4; k++) {
                        const value = Math.min(65535, Math.max(0, Math.round(floats[i * 4 + k] * 65535)));
                        packed[i * 4 + k] = value;
                        sum += value;
                        if (value > packed[i * 4 + top]) top = k;
                    }
                    if (sum > 0) packed[i * 4 + top] += 65535 - sum;
                }
                substitute(json, replacements, index, packed, 'VEC4', 5123, { normalized: true });
                notes.push(`skin weights float32 -> uint16 (${(accessor.count * 8 / 1048576).toFixed(1)}MB saved)`);
            }
        }
    }

    /**
     * Remove TANGENT attributes, then garbage-collect: accessors nothing
     * references any more are dropped and every accessor index in the document
     * (primitives, morph targets, animation samplers, skin bind matrices) is
     * remapped, as are bufferView indices (accessors and images).
     */
    function dropTangents(json, replacements, notes) {
        let removed = 0;
        for (const mesh of json.meshes || []) {
            for (const prim of mesh.primitives || []) {
                if (prim.attributes && prim.attributes.TANGENT != null) { delete prim.attributes.TANGENT; removed++; }
                for (const target of prim.targets || []) {
                    if (target.TANGENT != null) { delete target.TANGENT; removed++; }
                }
            }
        }
        if (!removed) return;
        collectGarbage(json, replacements);
        notes.push('dropped unused tangent data');
    }

    /**
     * The material slots the runtime draws with: the base color (a
     * specular-glossiness material's diffuse), and a normal or emissive map
     * beside a base color map on the same coordinates (`keepsBeside`).
     * Metal-roughness, occlusion and every extension's maps are never sampled.
     */
    function sampledTexture(material) {
        const pbr = material.pbrMetallicRoughness || {};
        const specgloss = material.extensions && material.extensions.KHR_materials_pbrSpecularGlossiness;
        return pbr.baseColorTexture || (specgloss && specgloss.diffuseTexture) || null;
    }

    /**
     * Whether the runtime draws a map in this slot (`normalTexture`,
     * `emissiveTexture`): one on the base color map's own coordinates, or a
     * normal map on the second coordinates (a Character Builder cloth's
     * repeating weave), which the runtime draws on its own.
     */
    function keepsBeside(material, slot) {
        const base = sampledTexture(material), info = material[slot];
        if (slot === 'normalTexture' && info && info.texCoord === 1) return true;
        return !!(base && info && !(info.texCoord > 0) && !(base.texCoord > 0));
    }

    /**
     * Remove every picture the runtime never samples: each material keeps its
     * base color map and loses its other texture slots (an emissive map goes
     * with its factor, so another viewer does not light the whole surface);
     * textures, samplers and images nothing names any more are dropped and
     * the rest renumbered, then their buffer views collected. Returns the
     * bytes of picture data removed.
     */
    function dropUnsampledImages(json, replacements, notes) {
        const basisuOf = texture => texture.extensions && texture.extensions.KHR_texture_basisu;
        const before = (json.images || []).reduce((sum, image) => sum + (image.bufferView != null ? json.bufferViews[image.bufferView].byteLength : 0), 0);
        let slots = 0;
        for (const material of json.materials || []) {
            const keep = sampledTexture(material);
            const pbr = material.pbrMetallicRoughness;
            if (pbr && pbr.metallicRoughnessTexture) { delete pbr.metallicRoughnessTexture; slots++; }
            if (material.normalTexture && !keepsBeside(material, 'normalTexture')) { delete material.normalTexture; slots++; }
            if (material.occlusionTexture) { delete material.occlusionTexture; slots++; }
            if (material.emissiveTexture && !keepsBeside(material, 'emissiveTexture')) { delete material.emissiveTexture; delete material.emissiveFactor; slots++; }
            const extensions = material.extensions || {};
            for (const name of Object.keys(extensions)) {
                const extension = extensions[name];
                if (!extension || typeof extension !== 'object') continue;
                for (const key of Object.keys(extension)) {
                    const info = extension[key];
                    if (info && typeof info === 'object' && typeof info.index === 'number' && /Texture$/.test(key) && info !== keep) { delete extension[key]; slots++; }
                }
            }
        }
        // Textures still named by a material, then the images and samplers they name.
        const usedTextures = new Set();
        const eachTextureRef = visit => {
            for (const material of json.materials || []) {
                const walk = object => {
                    for (const key of Object.keys(object)) {
                        const value = object[key];
                        if (!value || typeof value !== 'object') continue;
                        if (/Texture$/.test(key) && typeof value.index === 'number') value.index = visit(value.index);
                        else walk(value);
                    }
                };
                walk(material);
            }
        };
        eachTextureRef(index => { usedTextures.add(index); return index; });
        const textureRemap = new Map();
        const textures = (json.textures || []).filter((texture, index) => {
            if (!usedTextures.has(index)) return false;
            textureRemap.set(index, textureRemap.size);
            return true;
        });
        if (textures.length === (json.textures || []).length && (json.images || []).every((image, index) => textures.some(t => t.source === index || (basisuOf(t) && basisuOf(t).source === index)))) {
            if (slots) notes.push('dropped texture slots the game never draws');
            return 0;
        }
        eachTextureRef(index => textureRemap.get(index));
        const usedImages = new Set(textures.flatMap(t => [t.source, basisuOf(t) && basisuOf(t).source]).filter(s => s != null));
        const usedSamplers = new Set(textures.map(t => t.sampler).filter(s => s != null));
        const imageRemap = new Map(), samplerRemap = new Map();
        const images = (json.images || []).filter((image, index) => { if (!usedImages.has(index)) return false; imageRemap.set(index, imageRemap.size); return true; });
        const samplers = (json.samplers || []).filter((sampler, index) => { if (!usedSamplers.has(index)) return false; samplerRemap.set(index, samplerRemap.size); return true; });
        for (const texture of textures) {
            if (texture.source != null) texture.source = imageRemap.get(texture.source);
            if (texture.sampler != null) texture.sampler = samplerRemap.get(texture.sampler);
            if (basisuOf(texture) && basisuOf(texture).source != null) basisuOf(texture).source = imageRemap.get(basisuOf(texture).source);
        }
        const set = (key, list) => { if (list.length) json[key] = list; else delete json[key]; };
        set('textures', textures);
        set('images', images);
        set('samplers', samplers);
        collectGarbage(json, replacements);
        const after = (json.images || []).reduce((sum, image) => sum + (image.bufferView != null ? json.bufferViews[image.bufferView].byteLength : 0), 0);
        const removed = before - after;
        if (removed > 0 || slots) notes.push(`dropped pictures the game never draws (${(removed / 1048576).toFixed(1)}MB)`);
        return removed;
    }

    /**
     * Drop every accessor nothing references and every bufferView nothing
     * uses, remapping all references (primitives, morph targets, animation
     * samplers, skin bind matrices, images) and any staged replacements.
     */
    function collectGarbage(json, replacements) {
        const usedAccessors = new Set();
        const eachAccessorRef = visit => {
            for (const mesh of json.meshes || []) {
                for (const prim of mesh.primitives || []) {
                    for (const name of Object.keys(prim.attributes || {})) prim.attributes[name] = visit(prim.attributes[name]);
                    if (prim.indices != null) prim.indices = visit(prim.indices);
                    for (const target of prim.targets || []) {
                        for (const name of Object.keys(target)) target[name] = visit(target[name]);
                    }
                }
            }
            for (const animation of json.animations || []) {
                for (const sampler of animation.samplers || []) {
                    sampler.input = visit(sampler.input);
                    sampler.output = visit(sampler.output);
                }
            }
            for (const skin of json.skins || []) {
                if (skin.inverseBindMatrices != null) skin.inverseBindMatrices = visit(skin.inverseBindMatrices);
            }
        };
        eachAccessorRef(index => { usedAccessors.add(index); return index; });
        const accessorRemap = new Map();
        json.accessors = (json.accessors || []).filter((accessor, index) => {
            if (!usedAccessors.has(index)) return false;
            accessorRemap.set(index, accessorRemap.size);
            return true;
        });
        eachAccessorRef(index => accessorRemap.get(index));

        const usedViews = new Set();
        for (const accessor of json.accessors) if (accessor.bufferView != null) usedViews.add(accessor.bufferView);
        for (const image of json.images || []) if (image.bufferView != null) usedViews.add(image.bufferView);
        const viewRemap = new Map();
        json.bufferViews = (json.bufferViews || []).filter((view, index) => {
            if (!usedViews.has(index)) return false;
            viewRemap.set(index, viewRemap.size);
            return true;
        });
        // Into a new table, then back: renumbered in place, an entry moved to a number another still held was
        // overwritten and then deleted with it, and a distance level was written with the wrong view's data.
        const renumbered = new Map();
        for (const [oldIndex, staged] of replacements) if (viewRemap.has(oldIndex)) renumbered.set(viewRemap.get(oldIndex), staged);
        replacements.clear();
        for (const [index, staged] of renumbered) replacements.set(index, staged);
        for (const accessor of json.accessors) if (accessor.bufferView != null) accessor.bufferView = viewRemap.get(accessor.bufferView);
        for (const image of json.images || []) if (image.bufferView != null) image.bufferView = viewRemap.get(image.bufferView);
    }

    /**
     * Reorder every triangle list for the GPU's vertex cache (Tipsify, see
     * VertexCacheOrder.js). Lossless: the same triangles in a friendlier
     * order. An AI or scan export shades each vertex two to three times;
     * reordered it shades it well under once per triangle.
     */
    function reorderForCache(json, bin, replacements, notes) {
        const order = vertexCacheOrder();
        if (!order) return;
        let reordered = 0;
        const handled = new Set();
        for (const mesh of json.meshes || []) {
            for (const prim of mesh.primitives || []) {
                if (prim.indices == null || handled.has(prim.indices)) continue;
                if (prim.mode != null && prim.mode !== 4) continue;
                if (!prim.attributes || prim.attributes.POSITION == null) continue;
                if (!ownsView(json, prim.indices)) continue;
                handled.add(prim.indices);
                const indices = accessorArray(json, bin, replacements, prim.indices);
                if (indices.length < 3 * 64) continue;
                const vertexCount = json.accessors[prim.attributes.POSITION].count;
                const before = order.acmr(indices);
                if (before < 0.75) continue;   // already well ordered
                const sorted = order.tipsify(indices, vertexCount);
                const accessor = json.accessors[prim.indices];
                substitute(json, replacements, prim.indices, sorted, 'SCALAR', accessor.componentType);
                reordered++;
            }
        }
        if (reordered) notes.push(`reordered ${reordered} triangle list${reordered === 1 ? '' : 's'} for the vertex cache`);
    }

    /**
     * Collapse a primitive's edges under the quadric error metric down to
     * `target` triangles (see QuadricDecimator.js). Same guards as the weld.
     * Returns true when the geometry was rewritten.
     */
    function decimatePrimitive(json, bin, replacements, prim, target, notes, tolerance) {
        const decimator = quadricDecimator();
        if (!decimator) return false;
        const weldTolerance = tolerance === undefined ? DEFAULT_WELD_TOLERANCE : tolerance;
        const attrs = prim.attributes || {};
        if (prim.indices == null || attrs.POSITION == null) return false;
        if (prim.mode != null && prim.mode !== 4) return false;
        if (prim.targets && prim.targets.length) return false;
        const handled = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0'];
        if (Object.keys(attrs).some(name => handled.indexOf(name) < 0)) {
            notes.push('extra vertex attributes present; geometry left alone');
            return false;
        }
        const owned = Object.values(attrs).concat([prim.indices]);
        if (owned.some(index => !ownsView(json, index))) { notes.push('mesh attributes share buffer views; geometry left alone'); return false; }
        const positions = accessorArray(json, bin, replacements, attrs.POSITION);
        const normals = attrs.NORMAL != null ? accessorArray(json, bin, replacements, attrs.NORMAL) : null;
        const uvs = attrs.TEXCOORD_0 != null ? accessorArray(json, bin, replacements, attrs.TEXCOORD_0) : null;
        const joints = attrs.JOINTS_0 != null ? accessorArray(json, bin, replacements, attrs.JOINTS_0) : null;
        const weights = attrs.WEIGHTS_0 != null ? accessorArray(json, bin, replacements, attrs.WEIGHTS_0) : null;
        const indices = accessorArray(json, bin, replacements, prim.indices);
        const before = Math.floor(indices.length / 3);
        const vertexCount = Math.floor(positions.length / 3);
        // Repair before reducing. A crack left in the surface is a boundary as
        // far as the collapse is concerned, so it would be carefully preserved
        // and then widened as the triangles around it grew.
        const weldDistance = weldTolerance > 0 ? weldTolerance * positionExtent(positions, vertexCount) : 0;
        const closed = weldNearby(positions, vertexCount, weldDistance);
        if (closed) notes.push(`closed ${closed} cracked vertices before reducing`);
        if (before <= target) {
            // Nothing to reduce, but the repair is still worth keeping.
            if (!closed) return false;
            substitute(json, replacements, attrs.POSITION, positions, 'VEC3', 5126);
            setPositionBounds(json, attrs.POSITION, positions);
            return true;
        }
        const locked = seamVertices(positions, vertexCount);
        const result = decimator.decimate({ positions, normals, uvs, joints, weights, indices, locked }, target);
        if (!result || !result.triangles || result.triangles >= before) return false;
        // Pinned seams put a floor under the reduction; say so rather than
        // letting a level silently miss its budget.
        if (result.stopped !== 'target') {
            notes.push('seam-limited: reached ' + result.triangles + ' of ' + target + ' triangles with seams held');
        }
        substitute(json, replacements, attrs.POSITION, result.positions, 'VEC3', 5126);
        if (normals && result.normals) substitute(json, replacements, attrs.NORMAL, result.normals, 'VEC3', 5126);
        if (uvs && result.uvs) substitute(json, replacements, attrs.TEXCOORD_0, result.uvs, 'VEC2', 5126);
        // Skin channels keep the component type they arrived with: joints are
        // integer bone indices and weights are often normalized bytes/shorts,
        // so writing either as float would break the accessor's contract.
        if (joints && result.joints) {
            substitute(json, replacements, attrs.JOINTS_0, result.joints, 'VEC4', json.accessors[attrs.JOINTS_0].componentType);
        }
        if (weights && result.weights) {
            substitute(json, replacements, attrs.WEIGHTS_0, result.weights, 'VEC4', json.accessors[attrs.WEIGHTS_0].componentType);
        }
        substitute(json, replacements, prim.indices, result.indices, 'SCALAR', result.indices instanceof Uint16Array ? 5123 : 5125);
        // Bounds are required on POSITION; the compacted set has new ones.
        setPositionBounds(json, attrs.POSITION, result.positions);
        notes.push(`mesh ${before} -> ${result.triangles} triangles (quadric collapse)`);
        return true;
    }

    /**
     * Fill the holes of one primitive (MeshRepair.fillHoles): hairline cracks are snapped shut first, as the
     * reduction does, then each hole gets a patch. The patch's vertices are copies of rim vertices, every
     * attribute carried, with the patch's own position, normal and UV. Cut-out materials (their holes are
     * meant), morph targets and shared or interleaved buffers are left alone. Adds to `tally`.
     */
    function repairPrimitive(json, bin, replacements, prim, notes, tally, weldTolerance) {
        const repair = meshRepair();
        const attrs = prim.attributes || {};
        if (!repair || prim.indices == null || attrs.POSITION == null) return false;
        if (prim.mode != null && prim.mode !== 4) return false;
        const material = prim.material != null && json.materials ? json.materials[prim.material] : null;
        if (material && (material.alphaMode === 'MASK' || material.alphaMode === 'BLEND')) { tally.cutout++; return false; }
        if (prim.targets && prim.targets.length) { tally.skipped++; return false; }
        const owned = Object.values(attrs).concat([prim.indices]);
        if (owned.some(index => !ownsView(json, index))) { tally.skipped++; return false; }
        if (json.accessors[attrs.POSITION].componentType !== 5126) { tally.skipped++; return false; }
        const positions = Float32Array.from(accessorArray(json, bin, replacements, attrs.POSITION));
        const vertexCount = positions.length / 3;
        const tolerance = weldTolerance === undefined ? DEFAULT_WELD_TOLERANCE : weldTolerance;
        const closed = tolerance > 0 ? weldNearby(positions, vertexCount, tolerance * positionExtent(positions, vertexCount)) : 0;
        const uvAccessor = attrs.TEXCOORD_0 != null ? json.accessors[attrs.TEXCOORD_0] : null;
        const uvs = uvAccessor && uvAccessor.componentType === 5126 ? accessorArray(json, bin, replacements, attrs.TEXCOORD_0) : null;
        const indices = Uint32Array.from(accessorArray(json, bin, replacements, prim.indices));
        const result = repair.fillHoles({ positions, indices, uvs, count: vertexCount });
        const report = result.report;
        for (const key of ['openEdges', 'holes', 'filled', 'sheets', 'tooLong', 'failed', 'duplicate', 'added', 'openEdgesAfter']) tally[key] += report[key] || 0;
        tally.closed += closed;
        if (!report.filled && !report.duplicate && !report.degenerate && !closed) return false;
        const added = result.copies.length;
        for (const [name, index] of Object.entries(attrs)) {
            const accessor = json.accessors[index];
            const comps = TYPE_COMPONENTS[accessor.type];
            const old = name === 'POSITION' ? positions : accessorArray(json, bin, replacements, index);
            const grown = new (COMPONENT_ARRAYS[accessor.componentType])((vertexCount + added) * comps);
            grown.set(old.subarray(0, vertexCount * comps));
            const own = name === 'POSITION' ? result.position : name === 'NORMAL' && accessor.componentType === 5126 ? result.normal
                : name === 'TEXCOORD_0' && uvs && result.uv ? result.uv : null;
            for (let j = 0; j < added; j++) {
                const to = (vertexCount + j) * comps;
                if (own) grown.set(own.subarray(j * comps, j * comps + comps), to);
                else grown.set(old.subarray(result.copies[j] * comps, result.copies[j] * comps + comps), to);
            }
            substitute(json, replacements, index, grown, accessor.type, accessor.componentType, accessor.normalized ? { normalized: true } : null);
            if (name === 'POSITION') setPositionBounds(json, index, grown);
        }
        const total = vertexCount + added;
        const list = total > 65535 ? result.indices : Uint16Array.from(result.indices);
        substitute(json, replacements, prim.indices, list, 'SCALAR', list instanceof Uint16Array ? 5123 : 5125);
        return true;
    }

    /** The repair's tally across a model's primitives, all counts at zero. */
    function repairTally() {
        return { openEdges: 0, holes: 0, filled: 0, sheets: 0, tooLong: 0, failed: 0, duplicate: 0, added: 0, openEdgesAfter: 0, closed: 0, cutout: 0, skipped: 0 };
    }

    /** One line for the notes from a repair's tally. */
    function repairNote(tally) {
        return `holes ${tally.filled} of ${tally.holes} filled (+${tally.added} triangles), open edges ${tally.openEdges} -> ${tally.openEdgesAfter}`
            + (tally.sheets ? `, ${tally.sheets} flat sheet edge(s) left` : '') + (tally.duplicate ? `, ${tally.duplicate} duplicate triangle(s) removed` : '');
    }

    /**
     * Fill the holes of every primitive of a GLB, changing nothing else. Returns { bytes, notes, repair }:
     * `repair` is the tally (holes, filled, openEdges, openEdgesAfter...); bytes are the input's when nothing changed.
     */
    function repairHoles(bytes, options) {
        const settings = options || {};
        const parsed = parseGlb(bytes);
        if (!parsed) return { bytes, notes: ['not a readable GLB'], repair: repairTally() };
        const { json, bin } = parsed;
        const tally = repairTally();
        if ((Array.isArray(json.extensionsRequired) && json.extensionsRequired.length) || (json.accessors || []).some(a => a.sparse)) {
            return { bytes, notes: ['uses glTF features the repair does not rewrite'], repair: tally };
        }
        const replacements = new Map();
        ownParts(json, bin, replacements);
        let changed = false;
        for (const prim of flatPrimitives(json)) if (repairPrimitive(json, bin, replacements, prim, [], tally, settings.weldTolerance)) changed = true;
        if (!changed) return { bytes, notes: ['no holes to fill'], repair: tally };
        return { bytes: rebuildGlb(json, bin, replacements), notes: [repairNote(tally)], repair: tally };
    }

    /** How many holes a GLB's meshes have (MeshRepair.survey on each primitive), for the Optimize dialog. */
    function holeCount(bytes) {
        const repair = meshRepair();
        const parsed = repair && parseGlb(bytes);
        if (!parsed) return null;
        const { json, bin } = parsed;
        const replacements = new Map();
        let holes = 0, openEdges = 0;
        for (const prim of flatPrimitives(json)) {
            const attrs = prim.attributes || {};
            if (prim.indices == null || attrs.POSITION == null || (prim.mode != null && prim.mode !== 4)) continue;
            if (json.accessors[attrs.POSITION].componentType !== 5126) continue;
            const material = prim.material != null && json.materials ? json.materials[prim.material] : null;
            if (material && (material.alphaMode === 'MASK' || material.alphaMode === 'BLEND')) continue;
            const positions = accessorArray(json, bin, replacements, attrs.POSITION);
            const found = repair.survey(positions, accessorArray(json, bin, replacements, prim.indices), positions.length / 3);
            holes += found.holes;
            openEdges += found.openEdges;
        }
        return { holes, openEdges };
    }

    /** A new buffer view holding `bytes`; its number. */
    function addView(json, replacements, bytes) {
        json.bufferViews = json.bufferViews || [];
        json.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: bytes.byteLength });
        replacements.set(json.bufferViews.length - 1, new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
        return json.bufferViews.length - 1;
    }

    /** Why a part cannot be rebuilt with a new picture, or '' when it can. */
    function rebuildRefusal(json, prim) {
        const attrs = prim.attributes || {};
        if (prim.indices == null || attrs.POSITION == null) return 'no triangle list';
        if (prim.mode != null && prim.mode !== 4) return 'not a triangle list';
        if (attrs.TEXCOORD_0 == null) return 'no texture coordinates';
        if (attrs.JOINTS_0 != null || attrs.WEIGHTS_0 != null) return 'skinned';
        if (prim.targets && prim.targets.length) return 'has shape keys';
        if (Object.keys(attrs).some(name => ['POSITION', 'NORMAL', 'TEXCOORD_0'].indexOf(name) < 0)) return 'extra vertex attributes';
        const material = prim.material != null && json.materials ? json.materials[prim.material] : null;
        if (!material) return 'no material';
        // A cut-out or see-through part is its picture's alpha on flat triangles: reduced freely it is gone.
        if (material.alphaMode && material.alphaMode !== 'OPAQUE') return 'cut-out or see-through';
        const pbr = material.pbrMetallicRoughness || {};
        const base = pbr.baseColorTexture;
        if (!base) return 'no colour picture';
        if (base.texCoord > 0 || (base.extensions && base.extensions.KHR_texture_transform)) return 'its picture is placed by a transform';
        if (Array.isArray(pbr.baseColorFactor) && pbr.baseColorFactor[3] < 1) return 'see-through';
        // These ride the old layout; a normal map is in the old triangles' own frame and cannot be painted across.
        if (keepsBeside(material, 'normalTexture')) return 'has a normal map';
        if (keepsBeside(material, 'emissiveTexture')) return 'has a glow map';
        const texture = json.textures ? json.textures[base.index] : null;
        const image = texture && texture.source != null && json.images ? json.images[texture.source] : null;
        if (!image || image.bufferView == null || !/^image\/(png|jpeg|webp)$/.test(image.mimeType || '')) return 'its picture is not inside the file';
        const owned = [attrs.POSITION, attrs.TEXCOORD_0, prim.indices].concat(attrs.NORMAL != null ? [attrs.NORMAL] : []);
        if (owned.some(index => !ownsView(json, index))) return 'mesh attributes share buffer views';
        return '';
    }

    /**
     * One part reduced to `target` triangles with a new picture of `size` texels a side (SurfaceRebake.js).
     * `pictures` keeps each decoded picture for the parts that share it. Resolves to true when the part was rewritten.
     */
    async function rebuildPrimitive(json, bin, replacements, prim, target, size, settings, notes, pictures) {
        const rebaker = surfaceRebake();
        if (!rebaker || typeof settings.decodeImage !== 'function' || typeof settings.encodePixels !== 'function') return false;
        const refusal = rebuildRefusal(json, prim);
        if (refusal) { notes.push('a part is not rebuilt (' + refusal + ')'); return false; }
        const attrs = prim.attributes;
        const material = json.materials[prim.material];
        const base = material.pbrMetallicRoughness.baseColorTexture;
        const texture = json.textures[base.index];
        let picture = pictures.get(texture.source);
        if (picture === undefined) {
            const image = json.images[texture.source];
            try { picture = await settings.decodeImage(imageData(json, bin, image), image.mimeType); } catch (error) { picture = null; }
            pictures.set(texture.source, picture || null);
        }
        if (!picture || !picture.data || !picture.width) { notes.push('a part is not rebuilt (its picture could not be read)'); return false; }
        const positions = Float32Array.from(accessorArray(json, bin, replacements, attrs.POSITION));
        const before = Math.floor(json.accessors[prim.indices].count / 3);
        const weldTolerance = settings.weldTolerance === undefined ? DEFAULT_WELD_TOLERANCE : settings.weldTolerance;
        // Cracks are closed first, as for the collapse: the welded shape then has no false borders.
        if (weldTolerance > 0) weldNearby(positions, positions.length / 3, weldTolerance * positionExtent(positions, positions.length / 3));
        const mesh = {
            positions,
            uvs: Float32Array.from(accessorArray(json, bin, replacements, attrs.TEXCOORD_0)),
            normals: attrs.NORMAL != null ? Float32Array.from(accessorArray(json, bin, replacements, attrs.NORMAL)) : null,
            indices: Uint32Array.from(accessorArray(json, bin, replacements, prim.indices))
        };
        const options = { triangles: target, textureSize: size, onProgress: settings.onProgress };
        let result = null;
        try { result = await (typeof settings.rebake === 'function' ? settings.rebake(mesh, picture, options) : rebaker.rebake(mesh, picture, options)); }
        catch (error) { notes.push('a part could not be rebuilt: ' + (error && error.message || error)); return false; }
        if (!result || !result.triangles || result.triangles >= before * 0.9) return false;
        let encoded = null;
        try { encoded = await settings.encodePixels(result.image.data, result.image.width, result.image.height, settings.textureQuality || 0.85); } catch (error) { encoded = null; }
        if (!encoded || !encoded.data || !encoded.data.length) { notes.push('a part is not rebuilt (its new picture could not be written)'); return false; }

        substitute(json, replacements, attrs.POSITION, result.positions, 'VEC3', 5126);
        setPositionBounds(json, attrs.POSITION, result.positions);
        substitute(json, replacements, attrs.TEXCOORD_0, result.uvs, 'VEC2', 5126);
        if (attrs.NORMAL != null) substitute(json, replacements, attrs.NORMAL, result.normals, 'VEC3', 5126);
        else {
            json.accessors.push({ bufferView: addView(json, replacements, result.normals), componentType: 5126, count: result.normals.length / 3, type: 'VEC3' });
            attrs.NORMAL = json.accessors.length - 1;
        }
        substitute(json, replacements, prim.indices, result.indices, 'SCALAR', result.indices instanceof Uint16Array ? 5123 : 5125);
        // Its own picture, texture and material: another part may still wear the old ones.
        const data = encoded.data instanceof Uint8Array ? encoded.data : new Uint8Array(encoded.data);
        json.images.push({ mimeType: encoded.mimeType || 'image/png', bufferView: addView(json, replacements, data) });
        const fresh = { source: json.images.length - 1 };
        if (texture.sampler != null) fresh.sampler = texture.sampler;
        json.textures.push(fresh);
        const copy = JSON.parse(JSON.stringify(material));
        copy.pbrMetallicRoughness.baseColorTexture = { index: json.textures.length - 1 };
        json.materials.push(copy);
        prim.material = json.materials.length - 1;
        notes.push(`mesh ${before} -> ${result.triangles} triangles, rebuilt with a new ${result.image.width}x${result.image.height} picture (${result.charts} charts)`);
        return true;
    }

    /** Materials no part wears any more go, and the parts' numbers follow. */
    function dropUnusedMaterials(json) {
        const used = new Set();
        for (const mesh of json.meshes || []) for (const prim of mesh.primitives || []) if (prim.material != null) used.add(prim.material);
        const remap = new Map();
        const kept = (json.materials || []).filter((material, index) => { if (!used.has(index)) return false; remap.set(index, remap.size); return true; });
        if (kept.length === (json.materials || []).length) return;
        for (const mesh of json.meshes || []) for (const prim of mesh.primitives || []) if (prim.material != null) prim.material = remap.get(prim.material);
        json.materials = kept;
    }

    /** The triangles a rebuild takes a model of `total` to, or 0 when it is too light to be worth one. */
    function rebuildTarget(total, settings) {
        const share = settings.rebuildShare > 0 ? settings.rebuildShare : 0.1;
        const least = settings.rebuildMin > 0 ? settings.rebuildMin : 12000, most = settings.rebuildMax > 0 ? settings.rebuildMax : 60000;
        const target = settings.rebuildTriangles > 0 ? Math.round(settings.rebuildTriangles) : Math.max(least, Math.min(most, Math.round(total * share)));
        return total > target * 1.5 ? target : 0;
    }

    /**
     * Geometry-only copies at reduced detail, for distance swapping. Each
     * level keeps the node hierarchy, mesh order and primitive count of the
     * source, so the runtime can pair meshes by position and swap only
     * their geometry — textures, materials and recentring stay the base
     * model's. Detail is reduced by quadric edge collapse to a `ratio` of
     * the source's triangles (each level built from the one above it, which
     * is far quicker than from the source), falling back to the weld grid
     * (`meshCells`) for a primitive the collapse cannot take. Skinned or
     * animated models get no levels (their skeleton is the cost, not their
     * triangles), nor do models already under `LOD_MIN_TRIANGLES`. Returns
     * [{ suffix, ratio, meshCells, triangles, bytes }].
     */
    async function lods(bytes, options) {
        const settings = options || {};
        const levels = settings.levels || LOD_LEVELS;
        const probe = parseGlb(bytes);
        if (!probe) return [];
        if (Array.isArray(probe.json.extensionsRequired) && probe.json.extensionsRequired.length) return [];
        if ((probe.json.accessors || []).some(a => a.sparse)) return [];
        if ((probe.json.animations || []).length || (probe.json.skins || []).length) return [];
        const minTriangles = settings.minTriangles === undefined ? LOD_MIN_TRIANGLES : settings.minTriangles;
        const baseTriangles = triangleCount(probe.json);
        if (baseTriangles < minTriangles) return [];
        const out = [];
        let previous = baseTriangles;
        let current = bytes;
        for (const level of levels) {
            const { json, bin } = parseGlb(current);
            const replacements = new Map();
            const notes = [];
            ownParts(json, bin, replacements);
            dropTangents(json, replacements, notes);
            // Each primitive's share of the level's triangle budget.
            const currentTriangles = triangleCount(json);
            const budget = level.ratio > 0 ? Math.max(4, Math.round(baseTriangles * level.ratio)) : 0;
            for (const mesh of json.meshes || []) {
                for (const prim of mesh.primitives || []) {
                    let done = false;
                    if (budget > 0 && prim.indices != null) {
                        const share = json.accessors[prim.indices].count / 3 / Math.max(1, currentTriangles);
                        done = decimatePrimitive(json, bin, replacements, prim, Math.max(4, Math.round(budget * share)), notes, settings.weldTolerance);
                    }
                    if (!done && level.meshCells > 0) clusterPrimitive(json, bin, replacements, prim, level.meshCells, notes);
                    delete prim.material;
                }
            }
            // Geometry only: the base model's textures and materials serve.
            delete json.images;
            delete json.textures;
            delete json.materials;
            delete json.samplers;
            delete json.animations;
            delete json.skins;
            collectGarbage(json, replacements);
            reorderForCache(json, bin, replacements, notes);
            const triangles = triangleCount(json);
            const built = rebuildGlb(json, bin, replacements);
            // A level that barely reduces the one above it is not worth a file.
            if (triangles > previous * 0.7) continue;
            previous = triangles;
            current = built;
            out.push({ suffix: level.suffix, ratio: level.ratio, meshCells: level.meshCells, triangles, bytes: built });
        }
        return out;
    }

    function rebuildGlb(json, bin, replacements) {
        const views = json.bufferViews || [];
        const parts = [];
        let offset = 0;
        for (let i = 0; i < views.length; i++) {
            const data = replacements.get(i)
                || bin.subarray(views[i].byteOffset || 0, (views[i].byteOffset || 0) + views[i].byteLength);
            const pad = (4 - (offset % 4)) % 4;
            if (pad) { parts.push(new Uint8Array(pad)); offset += pad; }
            const kept = { buffer: 0, byteOffset: offset, byteLength: data.length };
            if (views[i].byteStride && !replacements.has(i)) kept.byteStride = views[i].byteStride;
            if (views[i].target) kept.target = views[i].target;
            views[i] = kept;
            parts.push(data);
            offset += data.length;
        }
        json.buffers = [{ byteLength: offset }];
        let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
        const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
        if (jsonPad) {
            const padded = new Uint8Array(jsonBytes.length + jsonPad).fill(0x20);
            padded.set(jsonBytes);
            jsonBytes = padded;
        }
        const binPad = (4 - (offset % 4)) % 4;
        if (binPad) { parts.push(new Uint8Array(binPad)); offset += binPad; }
        const total = 12 + 8 + jsonBytes.length + 8 + offset;
        const out = new Uint8Array(total);
        const header = new DataView(out.buffer);
        header.setUint32(0, 0x46546C67, true);
        header.setUint32(4, 2, true);
        header.setUint32(8, total, true);
        header.setUint32(12, jsonBytes.length, true);
        header.setUint32(16, 0x4E4F534A, true);
        out.set(jsonBytes, 20);
        header.setUint32(20 + jsonBytes.length, offset, true);
        header.setUint32(24 + jsonBytes.length, 0x004E4942, true);
        let cursor = 28 + jsonBytes.length;
        for (const part of parts) { out.set(part, cursor); cursor += part.length; }
        return out;
    }

    /**
     * A GLB built from a mesh in the shape the runtime's readers give (FBX,
     * OBJ, STL…): {positions, uvs, indices, groups:[{name, material, start,
     * count}], materials:[{name, color, opacity, texture, alpha, embedded}]}.
     * Each named part becomes a node and mesh, each material run a primitive
     * with its own welded vertices, and every picture a material names is
     * embedded from `images` ({fileName: {bytes, mimeType}}) or the bytes the
     * file carried, so the result stands alone. A mesh without materials gets
     * one, wearing `options.texture` when that picture is given.
     */
    function fromMesh(mesh, images, options) {
        const settings = options || {};
        const pictures = images || {};
        // The file's own normals (where it is smooth and where an edge is hard) go with it when it has them.
        const positions = mesh.positions, uvs = mesh.uvs, normals = mesh.normals && mesh.normals.length === positions.length ? mesh.normals : null;
        const json = { asset: { version: '2.0', generator: 'RPG Reactor' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };
        const replacements = new Map();
        const view = (data, target) => {
            const index = json.bufferViews.length;
            json.bufferViews.push(Object.assign({ buffer: 0, byteOffset: 0, byteLength: data.byteLength }, target ? { target } : {}));
            replacements.set(index, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
            return index;
        };
        // Pictures once each, by file name.
        const imageIndex = new Map();
        const textureFor = (name, embedded) => {
            if (!name && !embedded) return null;
            const key = name || ('embedded:' + imageIndex.size);
            if (imageIndex.has(key)) return imageIndex.get(key);
            const picture = embedded ? { bytes: embedded, mimeType: name && /\.jpe?g$/i.test(name) ? 'image/jpeg' : name && /\.webp$/i.test(name) ? 'image/webp' : 'image/png' } : pictures[name];
            if (!picture || !picture.bytes || !picture.bytes.length) return null;
            json.images = json.images || [];
            json.textures = json.textures || [];
            json.images.push({ name, mimeType: picture.mimeType || 'image/png', bufferView: view(picture.bytes) });
            json.textures.push({ source: json.images.length - 1 });
            imageIndex.set(key, json.textures.length - 1);
            return json.textures.length - 1;
        };
        const defs = mesh.materials && mesh.materials.length ? mesh.materials : [{ name: '', color: [0.53, 0.53, 0.53], opacity: 1, texture: settings.texture || '', alpha: '', embedded: null }];
        for (const def of defs) {
            // Both sides, as the game draws the file it came from (FBX, OBJ… cannot say a surface is one-sided).
            const material = { name: def.name || '', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 }, doubleSided: true };
            const texture = textureFor(def.texture, def.embedded);
            // Its own colour picture cuts it out by its alpha; a separate alpha picture stands in as the colour picture, tinted by the material's colour.
            const alpha = texture == null && def.alpha ? textureFor(def.alpha, null) : null;
            const opacity = Number.isFinite(def.opacity) ? Math.max(0, Math.min(1, def.opacity)) : 1;
            const color = def.color || [1, 1, 1];
            material.pbrMetallicRoughness.baseColorFactor = texture != null ? [1, 1, 1, opacity] : [color[0], color[1], color[2], opacity];
            if (texture != null) material.pbrMetallicRoughness.baseColorTexture = { index: texture };
            else if (alpha != null) material.pbrMetallicRoughness.baseColorTexture = { index: alpha };
            // Its normal map, and its roughness and metal packed as glTF keeps them (green and blue of one picture,
            // `def.surface`, made by the caller): read on the colour map's coordinates, as the game reads a GLB's.
            const normal = texture != null && def.normal ? textureFor(def.normal.file || '', def.normal.embedded || null) : null;
            if (normal != null) material.normalTexture = { index: normal };
            const surface = texture != null && def.surface ? textureFor(def.surface, null) : null;
            if (surface != null) {
                material.pbrMetallicRoughness.metallicRoughnessTexture = { index: surface };
                material.pbrMetallicRoughness.metallicFactor = def.metalness ? 1 : 0;
            }
            if (def.alpha || opacity < 1) material.alphaMode = 'BLEND';
            json.materials.push(material);
        }
        // One node and mesh per part, one primitive per material run, each with its own welded vertices.
        const runs = mesh.groups && mesh.groups.length ? mesh.groups : [{ name: '', material: 0, start: 0, count: mesh.indices ? mesh.indices.length : positions.length / 3 }];
        const byName = new Map();
        for (const run of runs) { const list = byName.get(run.name || '') || []; list.push(run); byName.set(run.name || '', list); }
        for (const [name, list] of byName) {
            const primitives = [];
            for (const run of list) {
                const welded = new Map(), outPos = [], outUv = [], outNrm = [], outIdx = [];
                for (let i = 0; i < run.count; i++) {
                    const source = mesh.indices ? mesh.indices[run.start + i] : run.start + i;
                    const x = positions[source * 3], y = positions[source * 3 + 1], z = positions[source * 3 + 2];
                    const u = uvs ? uvs[source * 2] : 0, v = uvs ? uvs[source * 2 + 1] : 0;
                    const nx = normals ? normals[source * 3] : 0, ny = normals ? normals[source * 3 + 1] : 0, nz = normals ? normals[source * 3 + 2] : 0;
                    const key = x + ',' + y + ',' + z + ',' + u + ',' + v + (normals ? ',' + nx + ',' + ny + ',' + nz : '');
                    let index = welded.get(key);
                    if (index === undefined) {
                        index = outPos.length / 3; welded.set(key, index); outPos.push(x, y, z);
                        if (uvs) outUv.push(u, 1 - v);
                        if (normals) { const length = Math.hypot(nx, ny, nz) || 1; outNrm.push(nx / length, ny / length, nz / length); }
                    }
                    outIdx.push(index);
                }
                if (outIdx.length < 3) continue;
                const pos = new Float32Array(outPos);
                const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
                for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { if (pos[i + k] < min[k]) min[k] = pos[i + k]; if (pos[i + k] > max[k]) max[k] = pos[i + k]; }
                const attributes = {};
                json.accessors.push({ bufferView: view(pos, 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max });
                attributes.POSITION = json.accessors.length - 1;
                if (uvs) {
                    const uv = new Float32Array(outUv);
                    json.accessors.push({ bufferView: view(uv, 34962), componentType: 5126, count: uv.length / 2, type: 'VEC2' });
                    attributes.TEXCOORD_0 = json.accessors.length - 1;
                }
                if (normals) {
                    const nrm = new Float32Array(outNrm);
                    json.accessors.push({ bufferView: view(nrm, 34962), componentType: 5126, count: nrm.length / 3, type: 'VEC3' });
                    attributes.NORMAL = json.accessors.length - 1;
                }
                const wide = outPos.length / 3 > 65535;
                const idx = wide ? new Uint32Array(outIdx) : new Uint16Array(outIdx);
                json.accessors.push({ bufferView: view(idx, 34963), componentType: wide ? 5125 : 5123, count: idx.length, type: 'SCALAR' });
                primitives.push({ attributes, indices: json.accessors.length - 1, material: Math.min(json.materials.length - 1, Math.max(0, run.material || 0)), mode: 4 });
            }
            if (!primitives.length) continue;
            json.meshes.push({ name: name || settings.name || 'model', primitives });
            json.nodes.push({ name: name || settings.name || 'model', mesh: json.meshes.length - 1 });
            json.scenes[0].nodes.push(json.nodes.length - 1);
        }
        if (!json.meshes.length) throw new Error('the model has no triangles');
        return rebuildGlb(json, new Uint8Array(0), replacements);
    }

    /**
     * Apply the requested reductions and return new GLB bytes. Options match a
     * PRESETS entry plus an optional async `encodeImage(data, mimeType, maxSize,
     * quality, hasAlpha) -> {data, mimeType} | null` hook (null keeps the
     * original image). Returns { bytes, notes }; input bytes come back
     * unchanged when the file is not a GLB this module can safely rewrite.
     */
    async function optimize(bytes, options) {
        const settings = options || {};
        const parsed = parseGlb(bytes);
        if (!parsed) return { bytes, notes: ['not a readable GLB; imported unchanged'] };
        const { json, bin } = parsed;
        if (Array.isArray(json.extensionsRequired) && json.extensionsRequired.length) {
            return { bytes, notes: ['uses required glTF extensions; imported unchanged'] };
        }
        if ((json.accessors || []).some(a => a.sparse)) {
            return { bytes, notes: ['uses sparse accessors; imported unchanged'] };
        }
        const notes = [];
        const replacements = new Map();
        if (settings.repairHoles || settings.rebuild || settings.meshRatio > 0 || settings.meshCells > 0) ownParts(json, bin, replacements);
        // Holes are filled before anything is reduced: a hole's rim is a border the collapse holds, and the patch
        // is reduced with the rest. `repair` is the tally, for the caller to report.
        let repair = null;
        if (settings.repairHoles) {
            repair = repairTally();
            let changed = false;
            for (const prim of flatPrimitives(json)) if (repairPrimitive(json, bin, replacements, prim, notes, repair, settings.weldTolerance)) changed = true;
            if (changed) notes.push(repairNote(repair));
        }
        // Tangents go first so the vertex-weld pass sees a clean attribute set.
        if (settings.dropTangents) dropTangents(json, replacements, notes);
        // Pictures the game never samples go before anything is re-encoded.
        if (settings.dropUnsampledImages) dropUnsampledImages(json, replacements, notes);
        // Edge collapse first when a ratio is asked for: it cannot open a hole,
        // because a collapse removes an edge's two triangles and rewires their
        // neighbours. The weld grid merges by proximity with no regard for
        // connectivity, so it tears the surface into pinholes. The weld stays
        // as the fallback for primitives the collapse refuses (a shared buffer
        // view, morph targets, an attribute set it does not rewrite).
        // Parts rebuilt with a new picture first; what that leaves is reduced by the collapse below.
        const rebuilt = new Set();
        if (settings.rebuild) {
            // In the editor page the pictures go through a canvas and the work through a worker, unless the caller says otherwise.
            if (typeof document !== 'undefined') {
                const pixels = canvasPixels();
                if (typeof settings.decodeImage !== 'function') settings.decodeImage = pixels.decode;
                if (typeof settings.encodePixels !== 'function') settings.encodePixels = pixels.encode;
                if (typeof settings.rebake !== 'function') settings.rebake = rebakeAsync;
            }
            const total = triangleCount(json), target = rebuildTarget(total, settings);
            if (target > 0) {
                const pictures = new Map();
                const parts = flatPrimitives(json).filter(prim => prim.indices != null && json.accessors[prim.indices].count / 3 >= REBUILD_MIN_PART);
                const large = parts.reduce((most, prim) => Math.max(most, json.accessors[prim.indices].count), 1);
                const side = settings.rebuildTextureSize > 0 ? settings.rebuildTextureSize : 2048;
                for (const prim of parts) {
                    const own = json.accessors[prim.indices].count / 3;
                    const goal = Math.max(64, Math.round(target * own / total));
                    if (goal >= own * 0.8) continue;
                    // The largest part takes the whole size; a smaller one a power of two by its share of the surface.
                    const size = Math.max(256, Math.min(side, Math.pow(2, Math.round(Math.log2(side * Math.sqrt(json.accessors[prim.indices].count / large))))));
                    if (await rebuildPrimitive(json, bin, replacements, prim, goal, size, settings, notes, pictures)) rebuilt.add(prim);
                }
                if (rebuilt.size) {
                    dropUnusedMaterials(json);
                    // The pictures the rebuilt parts wore, where no other part wears them.
                    dropUnsampledImages(json, replacements, notes);
                }
            }
        }
        if (settings.meshRatio > 0 || settings.meshCells > 0) {
            const baseTriangles = triangleCount(json);
            const budget = settings.meshRatio > 0 ? Math.max(4, Math.round(baseTriangles * settings.meshRatio)) : 0;
            for (const mesh of json.meshes || []) {
                for (const prim of mesh.primitives || []) {
                    if (rebuilt.has(prim)) continue;
                    let done = false;
                    if (budget > 0 && prim.indices != null) {
                        const share = json.accessors[prim.indices].count / 3 / Math.max(1, baseTriangles);
                        done = decimatePrimitive(json, bin, replacements, prim, Math.max(4, Math.round(budget * share)), notes, settings.weldTolerance);
                    }
                    if (!done && settings.meshCells > 0) {
                        clusterPrimitive(json, bin, replacements, prim, settings.meshCells, notes);
                    }
                }
            }
        }
        if (settings.quantizeWeights) quantizeWeights(json, bin, replacements, notes);
        if (settings.cacheOrder) reorderForCache(json, bin, replacements, notes);
        if (settings.textureSize > 0 && typeof settings.encodeImage === 'function') {
            for (const image of json.images || []) {
                const data = imageData(json, bin, image);
                // A block-compressed copy is not a picture the canvas re-encodes.
                if (!data || !ownsImageView(json, image) || image.mimeType === 'image/ktx2') continue;
                const dims = imageDimensions(data, image.mimeType);
                let encoded = null;
                try {
                    encoded = await settings.encodeImage(data, image.mimeType, settings.textureSize,
                        settings.textureQuality || 0.85, dims.hasAlpha);
                } catch (error) {
                    notes.push('texture re-encode failed; original kept');
                }
                if (encoded && encoded.data && encoded.data.length < data.length) {
                    replacements.set(image.bufferView, encoded.data instanceof Uint8Array
                        ? encoded.data : new Uint8Array(encoded.data));
                    image.mimeType = encoded.mimeType;
                    notes.push(`texture ${(data.length / 1048576).toFixed(1)}MB -> ${(encoded.data.length / 1048576).toFixed(1)}MB`);
                }
            }
        }
        if (!notes.length) return { bytes, notes: ['nothing to reduce'], repair };
        return { bytes: rebuildGlb(json, bin, replacements), notes, repair };
    }

    /**
     * Add a block-compressed copy (KTX2, Basis Universal) of every base color
     * picture the game draws, beside the picture itself (glTF's
     * KHR_texture_basisu, listed as used, not required: another viewer draws
     * the picture). The runtime transcodes the copy for the GPU and keeps
     * the picture as its fallback. Pictures the file samples with nearest
     * filtering (pixel art), pictures whose sides are not multiples of four,
     * external pictures and pictures already compressed are left alone.
     * `options.encodeImage(bytes, mimeType)` returns the KTX2 bytes (or null);
     * `options.onProgress(done, total)` is told as each picture finishes.
     * Returns { bytes, notes, compressed }.
     */
    async function compressTextures(bytes, options) {
        const settings = options || {};
        const parsed = parseGlb(bytes);
        if (!parsed) return { bytes, notes: ['not a readable GLB; left as it is'], compressed: 0 };
        const { json, bin } = parsed;
        if (Array.isArray(json.extensionsRequired) && json.extensionsRequired.length) return { bytes, notes: ['uses required glTF extensions; left as it is'], compressed: 0 };
        if (typeof settings.encodeImage !== 'function') return { bytes, notes: ['no texture encoder'], compressed: 0 };
        const notes = [], groups = new Map();
        for (const material of json.materials || []) {
            const info = sampledTexture(material);
            const texture = info && json.textures ? json.textures[info.index] : null;
            if (!texture || texture.source == null || (texture.extensions && texture.extensions.KHR_texture_basisu)) continue;
            const sampler = texture.sampler != null && json.samplers ? json.samplers[texture.sampler] : null;
            if (sampler && (sampler.magFilter === 9728 || sampler.minFilter === 9728 || sampler.minFilter === 9984 || sampler.minFilter === 9986)) { notes.push('a pixel-art picture (nearest filtering) is left as it is'); continue; }
            const image = json.images[texture.source];
            if (!image || image.uri || image.bufferView == null || !/^image\/(png|jpeg)$/.test(image.mimeType || '')) continue;
            if (!groups.has(texture.source)) groups.set(texture.source, new Set());
            groups.get(texture.source).add(texture);
        }
        const replacements = new Map(), total = groups.size;
        let done = 0, compressed = 0;
        if (typeof settings.onProgress === 'function') settings.onProgress(0, total);
        for (const [source, users] of groups) {
            const image = json.images[source], data = imageData(json, bin, image);
            const dims = imageDimensions(data, image.mimeType);
            let ktx2 = null;
            if (!dims.width || dims.width % 4 || dims.height % 4) notes.push(`a ${dims.width}x${dims.height} picture is left as it is (sides must be multiples of four)`);
            else {
                try { ktx2 = await settings.encodeImage(data, image.mimeType); } catch (error) { notes.push('a picture could not be compressed: ' + (error && error.message || error)); }
            }
            done++;
            if (typeof settings.onProgress === 'function') settings.onProgress(done, total);
            if (!ktx2 || !ktx2.length) continue;
            const bytesOut = ktx2 instanceof Uint8Array ? ktx2 : new Uint8Array(ktx2);
            json.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: bytesOut.length });
            replacements.set(json.bufferViews.length - 1, bytesOut);
            json.images.push({ bufferView: json.bufferViews.length - 1, mimeType: 'image/ktx2' });
            for (const texture of users) texture.extensions = Object.assign({}, texture.extensions, { KHR_texture_basisu: { source: json.images.length - 1 } });
            notes.push(`texture ${(data.length / 1048576).toFixed(1)}MB -> compressed copy ${(bytesOut.length / 1048576).toFixed(1)}MB`);
            compressed++;
        }
        if (!compressed) return { bytes, notes: notes.length ? notes : ['no picture to compress'], compressed: 0 };
        json.extensionsUsed = Array.from(new Set((json.extensionsUsed || []).concat(['KHR_texture_basisu'])));
        return { bytes: rebuildGlb(json, bin, replacements), notes, compressed };
    }

    /** True when no accessor also reads the image's bufferView (never the case in practice, but never corrupt one). */
    function ownsImageView(json, image) {
        if (image.bufferView == null) return false;
        return !(json.accessors || []).some(accessor => accessor.bufferView === image.bufferView);
    }

    /**
     * Browser-side encodeImage hook: decode, cap the long edge at maxSize, and
     * re-encode - JPEG for opaque images, PNG when the source carries alpha.
     * Returns null (keep the original) when nothing would shrink.
     */
    function canvasEncoder() {
        return async (data, mimeType, maxSize, quality, hasAlpha) => {
            const copy = new Uint8Array(data.length);
            copy.set(data);
            const blob = new Blob([copy.buffer], { type: mimeType });
            const url = URL.createObjectURL(blob);
            let element;
            try {
                element = await new Promise((accept, reject) => {
                    const img = new Image();
                    img.onload = () => accept(img);
                    img.onerror = () => reject(new Error('image decode failed'));
                    img.src = url;
                });
            } finally {
                URL.revokeObjectURL(url);
            }
            const scale = Math.min(1, maxSize / Math.max(element.width, element.height, 1));
            if (scale === 1 && mimeType === 'image/jpeg') return null;
            const width = Math.max(1, Math.round(element.width * scale));
            const height = Math.max(1, Math.round(element.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            canvas.getContext('2d').drawImage(element, 0, 0, width, height);
            const out = await new Promise(accept => canvas.toBlob(accept,
                hasAlpha ? 'image/png' : 'image/jpeg', quality));
            if (!out || out.size >= data.length) return null;
            return { data: new Uint8Array(await out.arrayBuffer()), mimeType: hasAlpha ? 'image/png' : 'image/jpeg' };
        };
    }

    /**
     * Browser-side hooks for a rebuild: `decode(bytes, mimeType)` gives a picture's pixels ({data, width, height},
     * RGBA, row 0 at the top) and `encode(pixels, width, height, quality)` writes pixels as a JPEG.
     */
    function canvasPixels() {
        return {
            decode: async (data, mimeType) => {
                const copy = new Uint8Array(data.length);
                copy.set(data);
                const url = URL.createObjectURL(new Blob([copy.buffer], { type: mimeType }));
                let element;
                try {
                    element = await new Promise((accept, reject) => {
                        const img = new Image();
                        img.onload = () => accept(img);
                        img.onerror = () => reject(new Error('image decode failed'));
                        img.src = url;
                    });
                } finally { URL.revokeObjectURL(url); }
                const canvas = document.createElement('canvas');
                canvas.width = element.width; canvas.height = element.height;
                const context = canvas.getContext('2d', { willReadFrequently: true });
                context.drawImage(element, 0, 0);
                const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
                return { data: pixels.data, width: pixels.width, height: pixels.height };
            },
            encode: async (pixels, width, height, quality) => {
                const canvas = document.createElement('canvas');
                canvas.width = width; canvas.height = height;
                const clamped = pixels instanceof Uint8ClampedArray ? pixels : new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength);
                canvas.getContext('2d').putImageData(new ImageData(clamped, width, height), 0, 0);
                const out = await new Promise(accept => canvas.toBlob(accept, 'image/jpeg', quality || 0.85));
                return out ? { data: new Uint8Array(await out.arrayBuffer()), mimeType: 'image/jpeg' } : null;
            }
        };
    }

    /**
     * RRSurfaceRebake.rebake off the main thread when the page can spawn a worker (several seconds on a
     * half-million-triangle part), assembled from the script files this page loaded, as `lodsAsync` is. Falls back
     * to the main thread when a worker cannot be built.
     */
    function rebakeAsync(mesh, picture, options) {
        const rebaker = surfaceRebake();
        const plain = () => rebaker.rebake(mesh, picture, options);
        const canWorker = typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined'
            && typeof document !== 'undefined' && typeof fetch === 'function';
        if (!canWorker) return Promise.resolve(plain());
        const urls = ['QuadricDecimator.js', 'SurfaceRebake.js'].map(name => {
            const tag = Array.from(document.scripts).find(script => script.src && script.src.endsWith('/' + name));
            return tag ? tag.src : null;
        });
        if (urls.some(url => !url)) return Promise.resolve(plain());
        const onProgress = options && typeof options.onProgress === 'function' ? options.onProgress : null;
        const sent = Object.assign({}, options); delete sent.onProgress;
        return Promise.all(urls.map(url => fetch(url).then(response => (response.ok ? response.text() : Promise.reject(new Error(url))))))
            .then(sources => new Promise((resolve, reject) => {
                const body = sources.join('\n;\n') + '\nself.onmessage = function(event) {\n'
                    + '\ttry {\n'
                    + '\t\tvar options = event.data.options || {};\n'
                    + '\t\toptions.onProgress = function(share, stage) { self.postMessage({ progress: share, stage: stage }); };\n'
                    + '\t\tvar result = RRSurfaceRebake.rebake(event.data.mesh, event.data.picture, options);\n'
                    + '\t\tself.postMessage({ result: result });\n'
                    + '\t} catch (error) { self.postMessage({ error: String(error && error.message || error) }); }\n'
                    + '};\n';
                const blobUrl = URL.createObjectURL(new Blob([body], { type: 'text/javascript' }));
                let worker;
                try { worker = new Worker(blobUrl); } catch (error) { URL.revokeObjectURL(blobUrl); reject(error); return; }
                const finish = () => { worker.terminate(); URL.revokeObjectURL(blobUrl); };
                worker.onmessage = event => {
                    const message = event.data || {};
                    if (message.progress !== undefined) { if (onProgress) onProgress(message.progress, message.stage); return; }
                    finish();
                    if (message.error) reject(new Error(message.error)); else resolve(message.result || null);
                };
                worker.onerror = event => { finish(); reject(new Error(event.message || 'rebuild worker failed')); };
                // Copies: the caller's arrays stay its own.
                worker.postMessage({ mesh, picture: { data: picture.data, width: picture.width, height: picture.height }, options: sent });
            }))
            .catch(() => plain());
    }

    /**
     * `lods` off the main thread when the page can spawn a worker: the
     * quadric collapse takes ten seconds and more on a million-triangle
     * model, which is not a freeze an import dialog should own. The worker
     * is assembled from the same three script files this page loaded
     * (found by their tags), so it runs exactly this code. Falls back to
     * the main thread when a worker cannot be built, and rejects only when
     * the work itself fails.
     */
    function lodsAsync(bytes, options) {
        const canWorker = typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined'
            && typeof document !== 'undefined' && typeof fetch === 'function';
        if (!canWorker) return lods(bytes, options);
        const names = ['VertexCacheOrder.js', 'QuadricDecimator.js', 'GlbOptimizer.js'];
        const urls = names.map(name => {
            const tag = Array.from(document.scripts).find(script => script.src && script.src.endsWith('/' + name));
            return tag ? tag.src : null;
        });
        if (urls.some(url => !url)) return lods(bytes, options);
        return Promise.all(urls.map(url => fetch(url).then(response => (response.ok ? response.text() : Promise.reject(new Error(url))))))
            .then(sources => new Promise((resolve, reject) => {
                const body = sources.join('\n;\n') + '\nself.onmessage = function(event) {\n'
                    + '\tRRGlbOptimizer.lods(event.data.bytes, event.data.options).then(function(levels) {\n'
                    + '\t\tself.postMessage({ levels: levels }, levels.map(function(level) { return level.bytes.buffer; }));\n'
                    + '\t}, function(error) { self.postMessage({ error: String(error && error.message || error) }); });\n'
                    + '};\n';
                const blobUrl = URL.createObjectURL(new Blob([body], { type: 'text/javascript' }));
                let worker;
                try { worker = new Worker(blobUrl); } catch (error) { URL.revokeObjectURL(blobUrl); reject(error); return; }
                const finish = () => { worker.terminate(); URL.revokeObjectURL(blobUrl); };
                worker.onmessage = event => {
                    finish();
                    if (event.data && event.data.error) reject(new Error(event.data.error));
                    else resolve((event.data && event.data.levels) || []);
                };
                worker.onerror = event => { finish(); reject(new Error(event.message || 'LOD worker failed')); };
                const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes).slice();
                worker.postMessage({ bytes: copy, options: options || null }, [copy.buffer]);
            }))
            .catch(() => lods(bytes, options));
    }

    /**
     * Triangles before and after an optimization, and the share kept (whole percent).
     * Texture seams can hold a reduced model near its source, so callers report this.
     */
    function triangleResult(beforeBytes, afterBytes) {
        const before = (analyze(beforeBytes) || {}).triangles || 0;
        const after = afterBytes === beforeBytes ? before : ((analyze(afterBytes) || {}).triangles || 0);
        if (!before) return null;
        return { before, after, percent: Math.round(after / before * 100) };
    }

    const api = { PRESETS, LOD_LEVELS, LOD_MIN_TRIANGLES, REBUILD_MIN_PART, analyze, optimize, repairHoles, holeCount, triangleResult, rebuildTarget, rebuildRefusal, canvasPixels, rebakeAsync, dropUnsampledImages, compressTextures, lods, lodsAsync, canvasEncoder, parseGlb, remapParts, imageDimensions, fromMesh };

    root.RRGlbOptimizer = api;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
