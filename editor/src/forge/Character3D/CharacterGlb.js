/**
 * RRCharacterGlb - a built character (RRHumanBody.build) as a skinned GLB.
 *
 * The skeleton's bones carry Mixamo's humanoid names, so the 3D Models Rig
 * tool reads every marker, fingers included, from the bones. Bones rest
 * unrotated at their joints; the inverse bind matrices are plain
 * translations. Pictures a part names are embedded from `images`
 * ({fileName: Uint8Array of PNG}).
 *
 * A part: { name, positions, normals, uvs, index, joints, weights } and
 * optionally `colors` (linear RGB per vertex), `color` (hex, when no
 * colors), `roughness`, `metalness`, `doubleSided`, `opacity` (below 1 is
 * blended), `cutout` and `texture` (a name in `images`).
 *
 * A cloth's repeating tiles (RRCharacterFabric) ride a second set of
 * coordinates: `uvs1` is written as TEXCOORD_1, and `normalTexCoord`,
 * `metallicRoughnessTexCoord`, `occlusionTexCoord` say which set a map is
 * on; `occlusionTexture` (`occlusionStrength`) is usually the same picture
 * as the metal-roughness one (red occlusion, green roughness, blue metal).
 * `sheen` ({ strength, roughness, texture, color }) is KHR_materials_sheen,
 * its color the part's own picture (`texture`) times `strength`.
 *
 * Parts that share their geometry (hair's blended twin of its cut-out core)
 * share its accessors: identical vertex and index data is written once.
 */
(function(root) {
    'use strict';

    const srgbToLinear = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const hexColor = hex => {
        const n = parseInt(String(hex || '#ffffff').slice(1), 16);
        return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255), 1];
    };

    const axisAngle = (x, y, z, angle) => { const s = Math.sin(angle / 2); return [x * s, y * s, z * s, Math.cos(angle / 2)]; };
    const multiply = (a, b) => [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
    ];

    /** The Character Builder's material choices, shared by its studio and GLB export. */
    function materialLook(part, weak = false) {
        const kind = part.kind || (part.metalness > 0.5 ? 'metal' : 'prop');
        const look = { roughness: part.roughness ?? 0.6, metalness: part.metalness ?? 0,
            alphaTest: part.cutout ? (part.alphaCutoff ?? 0.5) : 0 };
        if (kind === 'hair') {
            look.roughness = Math.max(0.78, look.roughness); look.metalness = 0;
            look.envMapIntensity = part.onSkin ? 0.85 : 0.55;
            if (part.cutout) look.alphaTest = Math.min(look.alphaTest, 0.3);
        }
        if (weak) {
            if ((kind === 'eye' && !part.facetSurface) || kind === 'glass') look.roughness = 0.08;
        } else if (kind === 'skin') {
            Object.assign(look, { roughness: Math.max(0.52, look.roughness), sheen: 0.3,
                sheenRoughness: 0.55, sheenColor: [0.9, 0.7, 0.62], specularIntensity: 0.4 });
        } else if (kind === 'cloth' && part.fabric) {
            if (part.sheen) Object.assign(look, { sheen: part.sheen.strength ?? 0.5,
                sheenColor: part.sheen.color || [1, 1, 1], sheenRoughness: part.sheen.roughness ?? 0.5 });
            look.specularIntensity = look.roughness > 0.8 ? 0.45 : 0.75;
        } else if (kind === 'cloth') {
            Object.assign(look, { roughness: Math.max(look.roughness, 0.8), sheen: part.sheen?.strength ?? 0.3,
                sheenRoughness: part.sheen?.roughness ?? 0.85, sheenColor: part.sheen?.color || [0.8, 0.8, 0.8], specularIntensity: 0.12 });
        } else if (kind === 'metal') {
            Object.assign(look, { metalness: Math.max(0.85, look.metalness), roughness: Math.min(0.4, look.roughness), clearcoat: 0.3 });
        } else if (kind === 'hair') {
            const own = part.colors ? Array.from(part.colors.slice(0, 3)) : hexColor('#444444').slice(0, 3);
            // Head hair uses tinted anisotropic sheen across the strand direction (KHR_materials_anisotropy)
            // so highlights form a silky hair halo without creating harsh white slivers on dark hair.
            const head = !part.onSkin && (part.name === 'Hair' || part.name === 'Hair soft');
            const gloss = Math.max(0, Math.min(1, Number.isFinite(+part.hairGloss) ? +part.hairGloss : 0.45));
            const white = head ? 0.22 : 0.35;
            look.specularIntensity = part.envMapIntensity < 0.2 ? 0.025 : head ? (0.12 + 0.22 * gloss) : 0.2;
            look.specularColor = own.map(c => c + (1 - c) * white);
            if (head) {
                look.roughness = 0.68 - 0.28 * gloss;
                look.anisotropy = 0.30 + 0.48 * gloss;
                look.anisotropyRotation = Math.PI / 2;
            }
        } else if (kind === 'eye' && part.facetSurface) {
            Object.assign(look, { roughness: Math.max(0.38, look.roughness * 0.75), clearcoat: 0.35,
                clearcoatRoughness: 0.35, envMapIntensity: 0.55 });
        } else if (kind === 'eye') {
            // (A head's eyeballs fill its lid openings: a mirror-sharp coat on one that size lays whole shards of the room over the iris.)
            Object.assign(look, part.softGloss ? { roughness: 0.18, clearcoat: 0.9, clearcoatRoughness: 0.08, envMapIntensity: 0.45 } : { roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03 });
        } else if (kind === 'glass') {
            Object.assign(look, { roughness: 0.02, metalness: 0, clearcoat: 1, envMapIntensity: 2 });
        }
        if (kind === 'skin' && part.skinFinish) {
            look.roughness = part.skinFinish.roughness;
            if (!weak) Object.assign(look, part.skinFinish);
        }
        if (part.envMapIntensity != null) look.envMapIntensity = part.envMapIntensity;
        return look;
    }

    /**
     * A breathing idle, three seconds round: the arms come down from the
     * modeling A-pose to `armAngle` off vertical (radians) and sway a little,
     * the chest rises and the head settles. Carrying an animation also keeps
     * the skeleton live in the game's model reader, so rig motions drive the
     * file's own bones.
     */
    function idleClip(bones, options) {
        const index = name => bones.findIndex(b => b.name === name);
        const arm = index('LeftArm'), fore = index('LeftForeArm');
        if (arm < 0 || fore < 0) return null;
        const a = bones[arm].head, f = bones[fore].head;
        const current = Math.atan2(Math.abs(f[0] - a[0]), a[1] - f[1]);
        const lower = current - (options.armAngle ?? 0.2);
        const steps = 13, period = 3;
        const times = new Float32Array(steps);
        for (let i = 0; i < steps; i++) times[i] = (period * i) / (steps - 1);
        const tracks = [];
        const track = (name, at) => {
            const bone = index(name);
            if (bone < 0) return;
            const values = new Float32Array(steps * 4);
            for (let i = 0; i < steps; i++) values.set(at(Math.sin((2 * Math.PI * i) / (steps - 1))), i * 4);
            tracks.push({ bone, values });
        };
        // Character's left is +x: lowering the left arm turns it about -z.
        track('LeftArm', w => multiply(axisAngle(0, 0, 1, -lower - 0.015 * w), axisAngle(1, 0, 0, -0.05)));
        track('RightArm', w => multiply(axisAngle(0, 0, 1, lower + 0.015 * w), axisAngle(1, 0, 0, -0.05)));
        // Elbows a little bent, the hands relaxed at the sides: the bend about each elbow's own hinge (square
        // to the arm's rest plane), the rest pose's own bend (hands well forward) taken off.
        for (const side of ['Left', 'Right']) {
            const u0 = bones[index(side + 'Arm')], u1 = bones[index(side + 'ForeArm')], u2 = bones[index(side + 'Hand')];
            if (!u0 || !u1) continue;
            const u = [0, 1, 2].map(k => u1.head[k] - u0.head[k]), f = u2 ? [0, 1, 2].map(k => u2.head[k] - u1.head[k]) : u;
            let ax = [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]], l = Math.hypot(ax[0], ax[1], ax[2]);
            const rest = l > 1e-6 ? Math.atan2(l, u[0] * f[0] + u[1] * f[1] + u[2] * f[2]) : 0;
            if (l < 1e-6) { ax = [u[1], -u[0], 0]; l = Math.hypot(ax[0], ax[1]) || 1; }
            track(side + 'ForeArm', () => axisAngle(ax[0] / l, ax[1] / l, ax[2] / l, 0.35 - rest));
        }
        track('Spine1', w => axisAngle(1, 0, 0, -0.012 * w));
        track('Spine2', w => axisAngle(1, 0, 0, -0.018 * w));
        track('Head', w => axisAngle(1, 0, 0, 0.012 * w));
        return { times, tracks };
    }

    /** A part with only the points its triangles use, and the old index of each point to its new one (null: all used). */
    function usedOnly(part) {
        const n = part.positions.length / 3, I = part.index, remap = new Int32Array(n).fill(-1);
        for (let t = 0; t < I.length; t++) remap[I[t]] = 1;
        let m = 0; for (let v = 0; v < n; v++) if (remap[v] > 0) remap[v] = m++; else remap[v] = -1;
        // (Only where many go unused, a tenth or more: a body under a head of its own leaves 30%; a few left over
        // elsewhere are not worth renumbering a part for.)
        if (m === n || m > n * 0.9) return { part, remap: null };
        const out = Object.assign({}, part, { index: Uint32Array.from(I, v => remap[v]) });
        for (const key of ['positions', 'normals', 'uvs', 'uvs1', 'joints', 'weights', 'colors', 'alphas']) {
            const A = part[key]; if (!A || !A.length || A.length % n) continue;
            const k = A.length / n, B = new A.constructor(m * k);
            for (let v = 0; v < n; v++) if (remap[v] >= 0) for (let c = 0; c < k; c++) B[remap[v] * k + c] = A[v * k + c];
            out[key] = B;
        }
        return { part: out, remap };
    }
    /** A morph entry (sparse: indices, deltas) on the points kept. */
    function remapEntry(entry, remap) {
        const idx = [], d = [];
        for (let i = 0; i < entry.indices.length; i++) { const v = remap[entry.indices[i]]; if (v < 0) continue; idx.push(v); d.push(entry.deltas[i * 3], entry.deltas[i * 3 + 1], entry.deltas[i * 3 + 2]); }
        return Object.assign({}, entry, { indices: idx, deltas: d });
    }

    function toGlb(built, options) {
        const settings = options || {};
        const images = settings.images || {};
        const json = {
            asset: { version: '2.0', generator: 'RPG Reactor Character Builder' },
            scene: 0, scenes: [{ name: settings.name || 'Character', nodes: [] }],
            nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [], skins: []
        };
        const blobs = [];
        let length = 0;
        const view = (typed, target) => {
            const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
            const pad = (4 - (length % 4)) % 4;
            if (pad) { blobs.push(new Uint8Array(pad)); length += pad; }
            json.bufferViews.push(Object.assign({ buffer: 0, byteOffset: length, byteLength: bytes.length }, target ? { target } : {}));
            blobs.push(bytes); length += bytes.length;
            return json.bufferViews.length - 1;
        };
        const accessor = (typed, type, componentType, target, extra) => {
            json.accessors.push(Object.assign({ bufferView: view(typed, target), componentType, count: typed.length / ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]), type }, extra || {}));
            return json.accessors.length - 1;
        };
        // A mesh's vertex and index data, written once however many meshes carry the very same bytes.
        const shared = new Map();
        const sameBytes = (a, b) => {
            if (a.length !== b.length) return false;
            for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
            return true;
        };
        const meshAccessor = (typed, type, componentType, target, extra) => {
            const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
            let h = 0x811c9dc5;
            const step = Math.max(1, Math.floor(bytes.length / 4096));
            for (let i = 0; i < bytes.length; i += step) h = Math.imul(h ^ bytes[i], 16777619);
            const key = [type, componentType, target, bytes.length, h >>> 0].join(':');
            const list = shared.get(key) || [];
            for (const seen of list) if (sameBytes(seen.bytes, bytes)) return seen.index;
            const index = accessor(typed, type, componentType, target, extra);
            list.push({ bytes, index }); shared.set(key, list);
            return index;
        };
        const bounds = positions => {
            const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) {
                min[k] = Math.min(min[k], positions[i + k]); max[k] = Math.max(max[k], positions[i + k]);
            }
            return { min, max };
        };

        // Bones first: node i is bone i.
        const bones = built.bones;
        bones.forEach((bone, i) => {
            const parent = bone.parent >= 0 ? bones[bone.parent].head : [0, 0, 0];
            const node = {
                name: bone.name,
                translation: bone.localTranslation ? bone.localTranslation.slice(0, 3) : [0, 1, 2].map(k => bone.head[k] - parent[k])
            };
            if (bone.localRotation) node.rotation = bone.localRotation.slice(0, 4);
            if (bone.localScale) node.scale = bone.localScale.slice(0, 3);
            json.nodes.push(node);
            if (bone.parent >= 0) (json.nodes[bone.parent].children = json.nodes[bone.parent].children || []).push(i);
        });
        const inverseBind = new Float32Array(bones.length * 16);
        bones.forEach((bone, i) => {
            const m = i * 16;
            if (bone.ibm && bone.ibm.length === 16) {
                for (let k = 0; k < 16; k++) inverseBind[m + k] = bone.ibm[k];
            } else {
                inverseBind[m] = inverseBind[m + 5] = inverseBind[m + 10] = inverseBind[m + 15] = 1;
                inverseBind[m + 12] = -bone.head[0]; inverseBind[m + 13] = -bone.head[1]; inverseBind[m + 14] = -bone.head[2];
            }
        });
        json.skins.push({ name: 'Skeleton', skeleton: 0, joints: bones.map((_, i) => i), inverseBindMatrices: accessor(inverseBind, 'MAT4', 5126) });
        bones.forEach((bone, i) => { if (bone.parent < 0) json.scenes[0].nodes.push(i); });

        const imageIndex = new Map();
        const textureFor = name => {
            if (!images[name]) return null;
            if (!imageIndex.has(name)) {
                json.images = json.images || []; json.textures = json.textures || []; json.samplers = json.samplers || [{ magFilter: 9729, minFilter: 9987 }];
                json.images.push({ name, mimeType: 'image/png', bufferView: view(images[name]) });
                // (A picture that tiles says so: a file that says nothing holds its edge pixels.)
                let sampler = 0;
                if (options && options.repeat && options.repeat.has(name)) {
                    sampler = json.samplers.findIndex(s => s.wrapS === 10497);
                    if (sampler < 0) sampler = json.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }) - 1;
                }
                json.textures.push({ sampler, source: json.images.length - 1 });
                imageIndex.set(name, json.textures.length - 1);
            }
            return imageIndex.get(name);
        };

        let quantized = false;
        for (const whole of built.parts) {
            // Only the points the part's triangles use (a body under a head of its own, RRCharacterHeadSwap, keeps its
            // hidden face's points, 4,400 of them, each written with its weights and morph deltas), in their order.
            const partIndex = built.parts.indexOf(whole);
            const { part, remap } = usedOnly(whole);
            const look = settings.characterMaterials ? materialLook(part) : null;
            const texture = part.texture ? textureFor(part.texture) : null;
            const base = part.texture || part.colors ? [1, 1, 1, 1] : hexColor(part.color);
            if (part.opacity != null && part.opacity < 1) base[3] = part.opacity;
            const material = {
                name: part.name,
                pbrMetallicRoughness: { baseColorFactor: base, metallicFactor: look ? look.metalness : part.metalness ?? 0, roughnessFactor: look ? look.roughness : part.roughness ?? 0.6 }
            };
            if (texture !== null) material.pbrMetallicRoughness.baseColorTexture = { index: texture };
            // A map on the second coordinates says so; only where the part has them.
            const second = !!(part.uvs1 && part.uvs1.length === part.positions.length / 3 * 2);
            const onSet = set => (set > 0 && second ? { texCoord: set } : {});
            const surface = part.metallicRoughnessTexture ? textureFor(part.metallicRoughnessTexture) : null;
            if(surface !== null) material.pbrMetallicRoughness.metallicRoughnessTexture = Object.assign({index:surface}, onSet(part.metallicRoughnessTexCoord));
            const occlusion = part.occlusionTexture ? textureFor(part.occlusionTexture) : null;
            if (occlusion !== null) material.occlusionTexture = Object.assign({ index: occlusion }, onSet(part.occlusionTexCoord), part.occlusionStrength != null ? { strength: part.occlusionStrength } : {});
            // Cloth's soft sheen at grazing angles, in its own colors.
            const sheen = look && look.sheen ? { color: look.sheenColor, strength: look.sheen, roughness: look.sheenRoughness, texture: part.sheen?.texture || part.texture } : part.sheen;
            if (sheen) {
                const tint = sheen.color || [1, 1, 1], k = sheen.strength ?? 0.5;
                const extension = { sheenColorFactor: tint.map(c => c * k), sheenRoughnessFactor: sheen.roughness ?? 0.5 };
                const sheenMap = sheen.texture ? textureFor(sheen.texture) : null;
                if (sheenMap !== null) extension.sheenColorTexture = { index: sheenMap };
                material.extensions = Object.assign(material.extensions || {}, { KHR_materials_sheen: extension });
                if (!json.extensionsUsed?.includes('KHR_materials_sheen')) (json.extensionsUsed ||= []).push('KHR_materials_sheen');
            }
            const extension = (id, value) => {
                (material.extensions ||= {})[id] = value;
                if (!json.extensionsUsed?.includes(id)) (json.extensionsUsed ||= []).push(id);
            };
            if (look && (look.specularIntensity != null || look.specularColor)) extension('KHR_materials_specular', {
                specularFactor: look.specularIntensity ?? 1, specularColorFactor: look.specularColor || [1, 1, 1]
            });
            const coat = look && look.clearcoat ? look : part.clearcoat ? part : null;
            if (coat) extension('KHR_materials_clearcoat', {
                clearcoatFactor: coat.clearcoat, clearcoatRoughnessFactor: coat.clearcoatRoughness ?? 0
            });
            if (look && look.anisotropy > 0) extension('KHR_materials_anisotropy', {
                anisotropyStrength: look.anisotropy, anisotropyRotation: look.anisotropyRotation ?? 0
            });
            if(part.iridescence){
                const extension={iridescenceFactor:part.iridescence,iridescenceIor:part.iridescenceIOR ?? 1.3,
                    iridescenceThicknessMinimum:part.iridescenceThicknessRange?.[0] ?? 100,
                    iridescenceThicknessMaximum:part.iridescenceThicknessRange?.[1] ?? 400};
                const thickness=part.iridescenceThicknessTexture ? textureFor(part.iridescenceThicknessTexture) : null;
                if(thickness !== null)extension.iridescenceThicknessTexture={index:thickness};
                material.extensions=Object.assign(material.extensions||{},{KHR_materials_iridescence:extension});
                if(!json.extensionsUsed?.includes('KHR_materials_iridescence'))(json.extensionsUsed ||= []).push('KHR_materials_iridescence');
            }
            if (part.cutout) { material.alphaMode = 'MASK'; material.alphaCutoff = look ? look.alphaTest : part.alphaCutoff ?? 0.5; }
            // `blend`: blended by its picture's own alpha (Slimefolk goo).
            else if (base[3] < 1 || part.blend) material.alphaMode = 'BLEND';
            if (part.doubleSided) material.doubleSided = true;
            // A relief picture (`normalTexture`, a name in `images`), at `normalScale`.
            const normal = part.normalTexture ? textureFor(part.normalTexture) : null;
            if (normal !== null) material.normalTexture = Object.assign({ index: normal }, onSet(part.normalTexCoord), part.normalScale != null ? { scale: part.normalScale } : {});
            // A part that shines in its own light: `emissive` (hex), `emissiveTexture` (a name in `images`).
            if (part.emissive) {
                const intensity = Number.isFinite(part.emissiveIntensity) ? Math.max(0,part.emissiveIntensity) : 1;
                material.emissiveFactor = hexColor(part.emissive).slice(0, 3).map(c => c * Math.min(1, intensity));
                if (intensity > 1) extension('KHR_materials_emissive_strength', { emissiveStrength: intensity });
                const glow = part.emissiveTexture ? textureFor(part.emissiveTexture) : null;
                if (glow !== null) material.emissiveTexture = { index: glow };
            }
            json.materials.push(material);
            const b = bounds(part.positions);
            const big = part.positions.length / 3 > 65535;
            const wideJoints = bones.length > 255;
            const primitive = {
                attributes: {
                    POSITION: meshAccessor(Float32Array.from(part.positions), 'VEC3', 5126, 34962, b),
                    NORMAL: meshAccessor(Float32Array.from(part.normals), 'VEC3', 5126, 34962),
                    TEXCOORD_0: meshAccessor(Float32Array.from(part.uvs || new Float32Array(part.positions.length / 3 * 2)), 'VEC2', 5126, 34962),
                    JOINTS_0: meshAccessor(wideJoints ? Uint16Array.from(part.joints) : Uint8Array.from(part.joints), 'VEC4', wideJoints ? 5123 : 5121, 34962),
                    WEIGHTS_0: meshAccessor(Float32Array.from(part.weights), 'VEC4', 5126, 34962)
                },
                indices: meshAccessor(big ? Uint32Array.from(part.index) : Uint16Array.from(part.index), 'SCALAR', big ? 5125 : 5123, 34963),
                material: json.materials.length - 1
            };
            if (second) primitive.attributes.TEXCOORD_1 = meshAccessor(Float32Array.from(part.uvs1), 'VEC2', 5126, 34962);
            if (part.bodyUV) primitive.extras = { rrBodyUV: part.bodyUV };
            // (`alphas`, one a point, thin a picture's cutout point by point: plush, whose layers are one mesh.)
            if (part.colors && part.alphas) primitive.attributes.COLOR_0 = meshAccessor(Float32Array.from({ length: part.alphas.length * 4 }, (_, i) => i % 4 === 3 ? part.alphas[i >> 2] : part.colors[(i >> 2) * 3 + i % 4]), 'VEC4', 5126, 34962);
            else if (part.colors) primitive.attributes.COLOR_0 = meshAccessor(Float32Array.from(part.colors), 'VEC3', 5126, 34962);
            const mesh = { name: part.name, primitives: [primitive] };
            // Expressions hook: the face's named morph targets (built.morphs, RRCharacterExpressions.morphTargets) as
            // sparse position deltas; each mesh carries the targets that move it, named in its extras.targetNames.
            const own = [];
            for (const t of built.morphs || []) { const found = t.parts.find(e => e.part === partIndex); const entry = found && remap ? remapEntry(found, remap) : found; if (entry && entry.indices.length) own.push({ name: t.name, entry }); }
            if (own.length) {
                const count = part.positions.length / 3;
                primitive.targets = own.map(({ entry }) => {
                    const min = [0, 0, 0], max = [0, 0, 0];
                    for (let i = 0; i < entry.deltas.length; i++) { min[i % 3] = Math.min(min[i % 3], entry.deltas[i]); max[i % 3] = Math.max(max[i % 3], entry.deltas[i]); }
                    // Deltas as normalized shorts (KHR_mesh_quantization): a step of 1/32767 m, far under what shows.
                    const small = count <= 65535, values = new Int16Array(entry.deltas.length);
                    for (let i = 0; i < values.length; i++) values[i] = Math.round(Math.max(-1, Math.min(1, entry.deltas[i])) * 32767);
                    for (let k = 0; k < 3; k++) { min[k] = Math.max(-1, Math.round(min[k] * 32767) / 32767); max[k] = Math.min(1, Math.round(max[k] * 32767) / 32767); }
                    json.accessors.push({
                        componentType: 5122, normalized: true, count, type: 'VEC3', min, max,
                        sparse: { count: entry.indices.length, indices: { bufferView: view(small ? Uint16Array.from(entry.indices) : Uint32Array.from(entry.indices)), componentType: small ? 5123 : 5125 }, values: { bufferView: view(values) } }
                    });
                    quantized = true;
                    return { POSITION: json.accessors.length - 1 };
                });
                mesh.weights = own.map(() => 0);
                mesh.extras = { targetNames: own.map(t => t.name) };
            }
            json.meshes.push(mesh);
            json.nodes.push({ name: part.name, mesh: json.meshes.length - 1, skin: 0 });
            json.scenes[0].nodes.push(json.nodes.length - 1);
        }
        // Clips: `clips` ([{ name, times, tracks: [{ bone, values, path? }] }]) as given, else the humanoid Idle. A track's
        // values are quaternions, or with path 'translation' positions (relative to the bone's parent), or with path 'scale' scales.
        const clips = settings.clips || [idleClip(bones, settings.idle || {})].filter(Boolean).map(c => Object.assign({ name: 'Idle' }, c));
        for (const clip of clips) {
            const times = clip.times && clip.times.length
                ? accessor(Float32Array.from(clip.times), 'SCALAR', 5126, null, { min: [clip.times[0]], max: [clip.times[clip.times.length - 1]] })
                : null;
            const animation = { name: clip.name, channels: [], samplers: [] };
            // A track may carry its own `times` (cloth keys or imported GLB clips); tracks sharing one array share its accessor.
            const ownTimes = new Map();
            for (const track of clip.tracks) {
                const moves = track.path === 'translation' || track.path === 'scale';
                const input = !track.times ? times : ownTimes.get(track.times) ?? ownTimes.set(track.times, accessor(Float32Array.from(track.times), 'SCALAR', 5126, null, { min: [track.times[0]], max: [track.times[track.times.length - 1]] })).get(track.times);
                if (input == null) continue;
                animation.samplers.push({ input, output: accessor(Float32Array.from(track.values), moves ? 'VEC3' : 'VEC4', 5126), interpolation: 'LINEAR' });
                animation.channels.push({ sampler: animation.samplers.length - 1, target: { node: track.bone, path: moves ? track.path : 'rotation' } });
            }
            if (animation.channels.length) (json.animations = json.animations || []).push(animation);
        }
        json.buffers.push({ byteLength: length });
        if (quantized) { (json.extensionsUsed ||= []).push('KHR_mesh_quantization'); json.extensionsRequired = ['KHR_mesh_quantization']; }

        const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
        const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
        const binPad = (4 - (length % 4)) % 4;
        const total = 12 + 8 + jsonBytes.length + jsonPad + 8 + length + binPad;
        const out = new Uint8Array(total);
        const dv = new DataView(out.buffer);
        dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
        dv.setUint32(12, jsonBytes.length + jsonPad, true); dv.setUint32(16, 0x4E4F534A, true);
        out.set(jsonBytes, 20);
        for (let i = 0; i < jsonPad; i++) out[20 + jsonBytes.length + i] = 0x20;
        let cursor = 20 + jsonBytes.length + jsonPad;
        dv.setUint32(cursor, length + binPad, true); dv.setUint32(cursor + 4, 0x004E4942, true);
        cursor += 8;
        for (const blob of blobs) { out.set(blob, cursor); cursor += blob.length; }
        return out;
    }

    /**
     * A built character's triangles as its file holds them: { total, drawn,
     * outfit, hair, body }. A part that only draws another's geometry again
     * (hair's blended twin, `soft`) shares its data and is counted once;
     * `drawn` counts every draw. Outfit is cloth and metal parts, hair is hair.
     */
    function triangles(parts) {
        const out = { total: 0, drawn: 0, outfit: 0, hair: 0, body: 0 };
        for (const p of parts || []) {
            const n = Math.round((p.index ? p.index.length : 0) / 3);
            out.drawn += n;
            const twin = p.soft && parts.some(q => q !== p && !q.soft && q.index && q.index.length === p.index.length && q.positions.length === p.positions.length);
            if (twin) continue;
            out.total += n;
            if (p.kind === 'hair') out.hair += n;
            else if (p.kind === 'cloth' || p.kind === 'metal') out.outfit += n;
            else out.body += n;
        }
        return out;
    }

    const api = { toGlb, hexColor, materialLook, idleClip, axisAngle, multiply, triangles };
    root.RRCharacterGlb = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
