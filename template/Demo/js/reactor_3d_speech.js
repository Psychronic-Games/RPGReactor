/* Waveform-driven 3D speech. PCM is reduced once per decoded chunk; each tick
 * reads an envelope sample and changes a jaw or morph weight. No vertex loops
 * or audio sample scans run in the frame loop. */
(function(root) {
    "use strict";
    // An extension of Reactor3D (reactor_3d.js), booted right after the core.
    // Node alone takes the core from require; the NW.js page and the browser
    // find it on the global object. The game classes it hooks load later, so
    // install() runs again from reactor_sprites.js once they exist.
    const node = typeof process !== "undefined" && process.versions && process.versions.node
        && !process.versions.nw && typeof require === "function";
    const R = node ? require("./reactor_3d.js") : root.Reactor3D;
    if (!R) return;
    const active = new Map(), drivers = new WeakMap(), envelopes = new WeakMap();
    const trackedBuffers = new WeakMap();
    let serial = 0;
    const RATE = 60;

    function envelope(chunk) {
        let cached = envelopes.get(chunk);
        if (cached) return cached;
        const channels = [];
        for (let c = 0; c < chunk.numberOfChannels; c++) channels.push(chunk.getChannelData(c));
        const samples = new Float32Array(Math.max(1, Math.ceil(chunk.duration * RATE)));
        let previous = 0;
        for (let b = 0; b < samples.length; b++) {
            const start = Math.floor(b * chunk.sampleRate / RATE);
            const end = Math.min(chunk.length, Math.floor((b + 1) * chunk.sampleRate / RATE));
            let energy = 0, count = 0;
            for (const channel of channels) for (let i = start; i < end; i++) { energy += channel[i] * channel[i]; count++; }
            const rms = count ? Math.sqrt(energy / count) : 0;
            previous = rms < 0.004 ? 0 : Math.min(1, rms * 6) * 0.7 + previous * 0.3;
            samples[b] = previous;
        }
        envelopes.set(chunk, samples);
        return samples;
    }

    function levelAt(buffer, seconds) {
        if (!(seconds >= 0)) return 0;
        for (const chunk of buffer._buffers || []) {
            if (seconds >= chunk.duration) { seconds -= chunk.duration; continue; }
            const values = envelopes.get(chunk);
            if (!values) return 0;
            const at = seconds * RATE, index = Math.floor(at);
            const a = values[index] || 0, b = values[Math.min(index + 1, values.length - 1)] || 0;
            return a + (b - a) * (at - index);
        }
        return 0;
    }

    // Split the authored lip line once. Both copies coincide at rest; the GPU
    // morph separates them during speech, instead of stretching bridging faces.
    // `signedAt(point)` is a model-space point's height above the lip line (a
    // plane for three points, a curve for an outline); `influence(point)` is
    // above zero where the mouth moves.
    function splitLipSeam(original, modelPoints, signedAt, influence, vertexMatrix) {
        const position = original.getAttribute("position"), count = position.count;
        const index = original.getIndex(), total = index ? index.count : count;
        if (original.drawRange.start !== 0 || original.drawRange.count < total) return null;
        const extra = [], triangles = [], seams = [], groups = [];
        const point = i => new THREE.Vector3().fromArray(modelPoints, i * 3);
        const signed = i => signedAt(point(i));
        const epsilon = 1e-8;
        for (let at = 0; at + 2 < total; at += 3) {
            const ids = [0, 1, 2].map(j => index ? index.getX(at + j) : at + j);
            const distances = ids.map(signed), crossings = [], cache = new Map();
            for (let j = 0; j < 3; j++) {
                const k = (j + 1) % 3, a = distances[j], b = distances[k];
                if (Math.abs(a) <= epsilon) crossings.push({ a: ids[j], b: ids[j], t: 0 });
                else if (a * b < 0 && Math.abs(b) > epsilon) crossings.push({ a: ids[j], b: ids[k], t: a / (a - b) });
            }
            const cutPoint = cut => point(cut.a).lerp(point(cut.b), cut.t);
            const crosses = distances.some(d => d > epsilon) && distances.some(d => d < -epsilon);
            const affected = crossings.length === 2 && (influence(cutPoint(crossings[0])) > 0
                || influence(cutPoint(crossings[1])) > 0 || influence(cutPoint(crossings[0]).lerp(cutPoint(crossings[1]), 0.5)) > 0);
            const group = original.groups.find(g => at >= g.start && at < g.start + g.count);
            const materialIndex = group ? group.materialIndex : 0;
            const start = triangles.length;
            if (!crosses || !affected) triangles.push(...ids);
            else {
                const append = (cut, side) => {
                    const key = `${cut.a}:${cut.b}:${side}`;
                    if (!cache.has(key)) { cache.set(key, count + extra.length); extra.push({ ...cut, side }); }
                    return cache.get(key);
                };
                for (const side of [1, -1]) {
                    const polygon = [];
                    for (let j = 0; j < 3; j++) {
                        const k = (j + 1) % 3, d = distances[j], next = distances[k];
                        if (d * side >= -epsilon) polygon.push(Math.abs(d) <= epsilon
                            ? append({ a: ids[j], b: ids[j], t: 0 }, side) : ids[j]);
                        if (d * next < 0 && Math.abs(d) > epsilon && Math.abs(next) > epsilon) {
                            const cut = crossings.find(c => c.a === ids[j] && c.b === ids[k]);
                            polygon.push(append(cut, side));
                        }
                    }
                    for (let j = 1; j + 1 < polygon.length; j++) triangles.push(polygon[0], polygon[j], polygon[j + 1]);
                }
                seams.push([append(crossings[0], 1), append(crossings[1], 1), append(crossings[0], -1), append(crossings[1], -1)]);
            }
            const previous = groups[groups.length - 1];
            if (previous && previous.materialIndex === materialIndex) previous.count += triangles.length - start;
            else groups.push({ start, count: triangles.length - start, materialIndex });
        }
        if (!seams.length) return null;
        const geometry = original.clone(), size = count + extra.length;
        const expand = attribute => {
            const result = new THREE.BufferAttribute(new attribute.array.constructor(size * attribute.itemSize), attribute.itemSize, attribute.normalized);
            for (let i = 0; i < count; i++) for (let c = 0; c < attribute.itemSize; c++) result.setComponent(i, c, attribute.getComponent(i, c));
            extra.forEach((v, j) => { for (let c = 0; c < attribute.itemSize; c++) result.setComponent(count + j, c,
                attribute.getComponent(v.a, c) * (1 - v.t) + attribute.getComponent(v.b, c) * v.t); });
            return result;
        };
        for (const [name, attribute] of Object.entries(original.attributes)) geometry.setAttribute(name, expand(attribute));
        for (const [name, attributes] of Object.entries(original.morphAttributes)) geometry.morphAttributes[name] = attributes.map(expand);
        const skinIndex = geometry.getAttribute("skinIndex"), skinWeight = geometry.getAttribute("skinWeight");
        if (skinIndex && skinWeight) extra.forEach((v, j) => {
            const weights = new Map();
            for (const [i, factor] of [[v.a, 1 - v.t], [v.b, v.t]]) for (let c = 0; c < 4; c++) {
                const bone = skinIndex.getComponent(i, c), w = skinWeight.getComponent(i, c) * factor;
                weights.set(bone, (weights.get(bone) || 0) + w);
            }
            const best = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = best.reduce((n, p) => n + p[1], 0) || 1;
            for (let c = 0; c < 4; c++) { skinIndex.setComponent(count + j, c, best[c]?.[0] || 0); skinWeight.setComponent(count + j, c, (best[c]?.[1] || 0) / sum); }
        });
        // Interpolated bone weights need a corresponding rest-space position.
        // Otherwise vertices influenced by different bones pull the new seam apart.
        extra.forEach((v, j) => {
            const p = point(v.a).lerp(point(v.b), v.t), matrix = vertexMatrix(geometry, count + j).invert();
            p.applyMatrix4(matrix); geometry.attributes.position.setXYZ(count + j, p.x, p.y, p.z);
        });
        geometry.setIndex(triangles); geometry.clearGroups();
        if (original.groups.length) for (const g of groups) geometry.addGroup(g.start, g.count, g.materialIndex);
        geometry.computeBoundingBox(); geometry.computeBoundingSphere();
        return { geometry, seams, extra, originalCount: count };
    }

    function makeMouthInterior(mesh, geometry, morphIndex, seams, vertexMatrix, forward, insetAt, color) {
        const vertices = [], targets = [], indices = [], boneIndices = [], boneWeights = [];
        const position = geometry.attributes.position, target = geometry.morphAttributes.position[morphIndex];
        const si = geometry.attributes.skinIndex, sw = geometry.attributes.skinWeight;
        const relative = geometry.morphTargetsRelative;
        for (const seam of seams) {
            const start = vertices.length / 3;
            for (let j = 0; j < 6; j++) {
                const i = seam[j < 4 ? j : j - 4];
                const rest = new THREE.Vector3().fromBufferAttribute(position, i);
                const open = new THREE.Vector3().fromBufferAttribute(target, i);
                if (relative) open.add(rest);
                if (j >= 4) {
                    const lower = new THREE.Vector3().fromBufferAttribute(target, seam[j - 2]);
                    if (relative) lower.add(new THREE.Vector3().fromBufferAttribute(position, seam[j - 2]));
                    open.lerp(lower, 0.5);
                    const matrix = vertexMatrix(geometry, i), model = rest.clone().applyMatrix4(matrix);
                    const inset = forward.clone().multiplyScalar(-insetAt(model))
                        .applyMatrix3(new THREE.Matrix3().setFromMatrix4(matrix.invert()));
                    rest.add(inset); open.add(inset);
                }
                rest.toArray(vertices, vertices.length); open.sub(rest).toArray(targets, targets.length);
                if (si && sw) for (let c = 0; c < 4; c++) { boneIndices.push(si.getComponent(i, c)); boneWeights.push(sw.getComponent(i, c)); }
            }
            for (const i of [0,1,5,0,5,4,4,5,3,4,3,2]) indices.push(start + i);
        }
        const lining = new THREE.BufferGeometry();
        lining.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
        lining.morphTargetsRelative = true;
        lining.morphAttributes.position = [new THREE.Float32BufferAttribute(targets, 3)];
        lining.setIndex(indices);
        const material = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
        const cavity = mesh.isSkinnedMesh ? new THREE.SkinnedMesh(lining, material) : new THREE.Mesh(lining, material);
        cavity.name = "Reactor mouth interior";
        cavity.userData.__reactorOverlay = true; // Never a new collision or landmark target.
        cavity.frustumCulled = false; cavity.visible = false;
        if (mesh.isSkinnedMesh && si && sw) {
            lining.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(boneIndices, 4));
            lining.setAttribute("skinWeight", new THREE.Float32BufferAttribute(boneWeights, 4));
            cavity.bindMode = mesh.bindMode; cavity.bind(mesh.skeleton, mesh.bindMatrix);
        }
        mesh.add(cavity);
        return cavity;
    }

    /**
     * The mouth three points give (Mouth, Upper lip, Lower lip): an ellipsoid of
     * influence round the mouth point sized from the lip-to-lip distance, cut by
     * the plane through it. Kept exactly as it was, for models saved without an
     * outline.
     */
    function pointsShape(points, height) {
        const center = points.mouth;
        const lipSpan = points.upperLip && points.lowerLip ? points.upperLip.distanceTo(points.lowerLip) : 0;
        const up = lipSpan > 0 ? points.upperLip.clone().sub(points.lowerLip).normalize() : new THREE.Vector3(0, 1, 0);
        const forward = new THREE.Vector3(0, 0, 1).addScaledVector(up, -up.z).normalize();
        if (!forward.lengthSq()) forward.set(1, 0, 0);
        const right = new THREE.Vector3().crossVectors(up, forward).normalize();
        const radiusX = lipSpan ? Math.max(height * 0.025, Math.min(height * 0.065, lipSpan * 2.4)) : height * 0.06;
        const radiusY = lipSpan ? Math.max(height * 0.012, lipSpan * 1.25) : height * 0.045;
        const radiusZ = lipSpan ? Math.max(height * 0.015, lipSpan * 1.4) : height * 0.065;
        const opening = lipSpan ? Math.min(height * 0.035, lipSpan * 0.9) : height * 0.035;
        const scratch = new THREE.Vector3();
        const influence = point => {
            scratch.copy(point).sub(center);
            const distance = Math.pow(scratch.dot(right) / radiusX, 2)
                + Math.pow(scratch.dot(up) / radiusY, 2) + Math.pow(scratch.dot(forward) / radiusZ, 2);
            return Math.pow(Math.max(0, 1 - distance), 2);
        };
        const signed = new THREE.Vector3();
        return {
            kind: "points", up, forward, right, radiusX, radiusY, radiusZ, opening,
            split: lipSpan > height * 0.001,
            weight: influence,
            signedAt: point => signed.copy(point).sub(center).dot(up),
            // The lower side opens down by the opening; the upper lifts a quarter of it.
            displace: (point, side, weight) => opening * (side >= 0 ? 0.25 : -1) * weight,
            insetAt: point => opening * 0.6 * influence(point)
        };
    }

    /** A polyline of [u, v] points as a height over u: straight between points, held flat past its ends. */
    function heightOver(points) {
        const sorted = points.slice().sort((a, b) => a[0] - b[0]);
        return u => {
            if (u <= sorted[0][0]) return sorted[0][1];
            for (let i = 1; i < sorted.length; i++) {
                const a = sorted[i - 1], b = sorted[i];
                if (u <= b[0]) return b[0] - a[0] > 1e-12 ? a[1] + (b[1] - a[1]) * (u - a[0]) / (b[0] - a[0]) : Math.max(a[1], b[1]);
            }
            return sorted[sorted.length - 1][1];
        };
    }

    /** How much of a lip a mouth takes up as it opens (at `open` 1), and the most it may (at `open` 2). */
    const OPEN_SHARE = 0.45, OPEN_SHARE_MAX = 0.9;

    /**
     * The mouth a ring of eight points draws (`ring` in MOUTH_OUTLINE_KEYS order,
     * rest space): its own frame (forward out of the face along
     * `options.outward`, across from the right corner to the left as seen from
     * there, up square to both), the
     * lip line from corner to corner through the middle of each upper and lower
     * pair, and inside the ring a movement that is whole at the lip line and
     * nothing at the ring. Nothing outside the ring as seen from the front
     * moves, nor anything far in front of or behind the surface the ring lies
     * on. `options.open` scales the opening (1 unless said, 0 to 2).
     */
    function outlineShape(ring, options = {}) {
        if (!Array.isArray(ring) || ring.length !== 8 || ring.some(p => !p)) return null;
        let [cornerL, upperL, upperM, upperR, cornerR, lowerR, lowerM, lowerL] = ring;
        const origin = new THREE.Vector3();
        for (const point of ring) origin.addScaledVector(point, 1 / 8);
        const out = options.outward && options.outward.lengthSq() > 0 ? options.outward.clone().normalize() : null;
        let across = cornerL.clone().sub(cornerR);
        // The mouth as it looks from the model's front: a corner or a lip set
        // deeper than its twin neither turns nor leans it.
        const flat = out ? across.clone().addScaledVector(out, -across.dot(out)) : null;
        const facing = !!flat && flat.lengthSq() > 1e-18;
        if (facing) across = flat;
        const width = across.length();
        if (!(width > 1e-9)) return null;
        across.multiplyScalar(1 / width);
        const span = upperM.clone().sub(lowerM);
        const forward = new THREE.Vector3(), up = new THREE.Vector3();
        if (facing) {
            forward.copy(out);
            up.crossVectors(forward, across).normalize();
            // A ring drawn with its corners the other way round still has its upper lip on top.
            if (up.dot(span) < 0) {
                across.negate(); up.negate();
                [cornerL, upperL, upperR, cornerR, lowerR, lowerL] = [cornerR, upperR, upperL, cornerL, lowerL, lowerR];
            }
        } else {
            up.copy(span).addScaledVector(across, -span.dot(across));
            if (!(up.lengthSq() > 1e-18)) up.set(0, 1, 0).addScaledVector(across, -across.y);
            up.normalize();
            forward.crossVectors(across, up).normalize();
        }
        const scratch = new THREE.Vector3();
        const uv = point => { scratch.copy(point).sub(origin); return [scratch.dot(across), scratch.dot(up)]; };
        const top = [cornerR, upperR, upperM, upperL, cornerL].map(uv), bottom = [cornerR, lowerR, lowerM, lowerL, cornerL].map(uv);
        const lipLine = top.map((p, i) => (i === 0 || i === 4 ? p : [(p[0] + bottom[i][0]) / 2, (p[1] + bottom[i][1]) / 2]));
        const topAt = heightOver(top), bottomAt = heightOver(bottom), seamAt = heightOver(lipLine);
        // How far forward the face lies under the ring: across it from the upper edge to the lower.
        const uw = point => { scratch.copy(point).sub(origin); return [scratch.dot(across), scratch.dot(forward)]; };
        const topDepth = heightOver([cornerR, upperR, upperM, upperL, cornerL].map(uw));
        const bottomDepth = heightOver([cornerR, lowerR, lowerM, lowerL, cornerL].map(uw));
        const depthAt = (u, v) => {
            const high = topAt(u), low = bottomAt(u);
            const t = high - low > 1e-12 ? Math.max(0, Math.min(1, (v - low) / (high - low))) : 0.5;
            return bottomDepth(u) + (topDepth(u) - bottomDepth(u)) * t;
        };
        const uMin = Math.min(top[0][0], top[4][0]), uMax = Math.max(top[0][0], top[4][0]);
        let tall = 0;
        for (let i = 0; i <= 32; i++) { const u = uMin + (uMax - uMin) * i / 32; tall = Math.max(tall, topAt(u) - bottomAt(u)); }
        if (!(tall > 1e-9)) return null;
        const share = Math.min(OPEN_SHARE_MAX, OPEN_SHARE * (Number.isFinite(options.open) ? Math.max(0, options.open) : 1));
        // Within a third of the mouth's width of the face under the ring the movement is whole; past six tenths it is none.
        const near = width * 0.35, far = width * 0.6;
        const smooth = t => t * t * (3 - 2 * t);
        // From the lip line to the ring the movement falls away smoothly. A wide
        // opening straightens the fall just enough that the lip squashes and never folds over itself.
        const straight = share > 0 ? Math.max(0, Math.min(1, (1.5 - 0.95 / share) / 0.5)) : 0;
        const fall = t => straight * t + (1 - straight) * smooth(t);
        const local = point => { scratch.copy(point).sub(origin); return [scratch.dot(across), scratch.dot(up), scratch.dot(forward)]; };
        const upperRoom = u => Math.max(0, topAt(u) - seamAt(u)), lowerRoom = u => Math.max(0, seamAt(u) - bottomAt(u));
        const drop = u => share * lowerRoom(u), rise = u => Math.min(0.25 * drop(u), share * upperRoom(u));
        const clampU = u => Math.max(uMin, Math.min(uMax, u));
        const weight = point => {
            const [u, v, w] = local(point);
            if (u <= uMin || u >= uMax) return 0;
            const depth = Math.abs(w - depthAt(u, v));
            if (depth >= far) return 0;
            const s = v - seamAt(u), room = s >= 0 ? upperRoom(u) : lowerRoom(u);
            if (!(room > 1e-12)) return 0;
            const t = Math.abs(s) / room;
            if (t >= 1) return 0;
            return (1 - fall(t)) * (depth <= near ? 1 : 1 - smooth((depth - near) / (far - near)));
        };
        return {
            kind: "outline", origin, across, up, forward, width, tall, share, near, far, uMin, uMax,
            split: true, local, topAt, bottomAt, seamAt, depthAt, drop, rise,
            weight,
            signedAt: point => { const [u, v] = local(point); return v - seamAt(clampU(u)); },
            displace: (point, side, w) => { const u = local(point)[0]; return (side >= 0 ? rise(u) : -drop(u)) * w; },
            // The lining sits as far back as the mouth opens there.
            insetAt: point => { const [u, v, w] = local(point); const depth = Math.abs(w - depthAt(u, v)); return depth >= far || u <= uMin || u >= uMax ? 0 : 0.8 * (drop(u) + rise(u)); }
        };
    }

    /**
     * The ring three points imply, for a model saved before outlines: upright
     * and even about the mouth point (the old points were often set a little
     * askew), so the lip line stays at the mouth point: corners where the old
     * rule's movement had all but faded, the upper and lower middles on the
     * lips' outer edges (as far from the mouth as the two lip points are
     * apart, which sat on the lips), and the four between. In ring order.
     */
    function outlineFromPoints(points, height) {
        if (!points || !points.mouth) return null;
        height = Math.max(0.0001, height || 1);
        const center = points.mouth, half = pointsShape(points, height).radiusX * 0.8;
        // Up the face without the lean to one side; across is the model's own left.
        const lean = points.upperLip && points.lowerLip ? points.upperLip.clone().sub(points.lowerLip) : new THREE.Vector3(0, 1, 0);
        lean.x = 0;
        const up = lean.lengthSq() > 1e-18 ? lean.normalize() : new THREE.Vector3(0, 1, 0);
        const across = new THREE.Vector3(1, 0, 0);
        const reach = (point, least) => Math.max(least, point ? 2 * Math.abs(point.clone().sub(center).dot(up)) : 0);
        const lift = (reach(points.upperLip, height * 0.012) + reach(points.lowerLip, height * 0.012)) / 2, sink = lift;
        const at = (side, rise) => center.clone().addScaledVector(across, side * half).addScaledVector(up, rise);
        return [at(1, 0), at(0.5, lift * 0.85), at(0, lift), at(-0.5, lift * 0.85), at(-1, 0), at(-0.5, -sink * 0.85), at(0, -sink), at(0.5, -sink * 0.85)];
    }

    /** What the three old points are once there is a ring: the lip line's middle, and the upper and lower middles. */
    function outlineMiddles(ring) {
        if (!Array.isArray(ring) || ring.length !== 8) return null;
        return { mouth: ring[2].clone().add(ring[6]).multiplyScalar(0.5), upperLip: ring[2].clone(), lowerLip: ring[6].clone() };
    }

    function prepare(object) {
        if (!object || typeof THREE === "undefined") return null;
        if (drivers.has(object)) return drivers.get(object);
        const morphs = [], owned = [];
        let jaw = null;
        object.traverse(node => {
            const dictionary = node.morphTargetDictionary;
            const name = dictionary && Object.keys(dictionary).find(key => /^(jaw[_ -]?open|mouth[_ -]?open|viseme[_ -]?(aa|a))$/i.test(key));
            if (name && node.morphTargetInfluences) morphs.push({ mesh: node, index: dictionary[name], base: 0 });
            const bones = node.skeleton && node.skeleton.bones;
            if (!jaw && bones) jaw = bones.find(bone => /^(.*[:_])?(jaw|lowerjaw)$/i.test(bone.name)) || null;
        });
        // A rig's authored jaw/open-mouth shape wins. Otherwise use a small,
        // smooth lip morph around the designated mouth and lip points.
        const rest = object.__reactorLandmarkRest;
        const height = Math.max(0.0001, object.userData.glbSize?.y || 1);
        // The ring when the model has one, else the three points as before.
        const shape = !morphs.length && !jaw && rest && rest.points.mouth
            ? (rest.outline && outlineShape(rest.outline, { open: rest.open, outward: new THREE.Vector3(0, 0, 1) })) || pointsShape(rest.points, height) : null;
        if (shape) {
            const up = shape.up, forward = shape.forward;
            for (const entry of rest.meshes) {
                const mesh = entry.mesh;
                // Always build synthetic lip morphs from the un-decimated source geometry (never a coarse GeometryDetail LOD!),
                // and clear LOD tracking so GeometryDetail never swaps a speaking mesh back to an un-morphed LOD!
                const original = (mesh.userData && mesh.userData.__rrLodSrc) || mesh.geometry;
                if (!original || !original.getAttribute("position")) continue;
                if (mesh.userData && mesh.userData.__rrLodSrc) {
                    mesh.geometry = original;
                    mesh.userData.__rrLodSrc = null;
                    mesh.userData.__rrLodIdx = -1;
                }
                const blended = new THREE.Matrix4(), vertexToModel = new THREE.Matrix4();
                const vertexMatrix = (geometry, i) => {
                    const indices = geometry.getAttribute("skinIndex"), weights = geometry.getAttribute("skinWeight");
                    const skin = entry.skin && indices && weights ? entry.skin : null;
                    if (!skin) return vertexToModel.copy(entry.matrix);
                    blended.elements.fill(0);
                    for (let j = 0; j < 4; j++) {
                        const weight = weights.getComponent(i, j), matrix = skin.matrices[indices.getComponent(i, j)];
                        if (matrix && weight) for (let k = 0; k < 16; k++) blended.elements[k] += matrix.elements[k] * weight;
                    }
                    return vertexToModel.copy(entry.matrix).multiply(skin.inverse).multiply(blended).multiply(skin.bind);
                };
                const originalPosition = original.getAttribute("position"), modelPoints = new Float32Array(originalPosition.count * 3);
                const local = new THREE.Vector3(), model = new THREE.Vector3(), delta = new THREE.Vector3();
                for (let i = 0; i < originalPosition.count; i++) {
                    model.fromBufferAttribute(originalPosition, i).applyMatrix4(vertexMatrix(original, i)).toArray(modelPoints, i * 3);
                }
                const split = shape.split ? splitLipSeam(original, modelPoints, shape.signedAt, shape.weight, vertexMatrix) : null;
                const geometry = split ? split.geometry : original.clone(), position = geometry.getAttribute("position");
                const values = new Float32Array(position.count * 3), directionInverse = new THREE.Matrix3();
                let affected = 0;
                for (let i = 0; i < position.count; i++) {
                    local.fromBufferAttribute(position, i);
                    const matrix = vertexMatrix(geometry, i);
                    model.copy(local).applyMatrix4(matrix);
                    const weight = shape.weight(model);
                    const forcedSide = split && i >= split.originalCount ? split.extra[i - split.originalCount].side : 0;
                    const side = forcedSide || Math.sign(shape.signedAt(model));
                    delta.copy(up).multiplyScalar(shape.displace(model, side, weight))
                        .applyMatrix3(directionInverse.setFromMatrix4(matrix.invert()));
                    if (weight > 0.001) affected++;
                    if (!geometry.morphTargetsRelative) delta.add(local);
                    delta.toArray(values, i * 3);
                }
                if (!affected) { geometry.dispose(); continue; }
                geometry.morphAttributes.position = (geometry.morphAttributes.position || []).slice();
                const index = geometry.morphAttributes.position.length;
                geometry.morphAttributes.position.push(new THREE.BufferAttribute(values, 3));
                for (const kind of Object.keys(geometry.morphAttributes)) {
                    if (kind === "position" || !geometry.morphAttributes[kind].length) continue;
                    const base = geometry.getAttribute(kind);
                    if (base) geometry.morphAttributes[kind].push(geometry.morphTargetsRelative
                        ? new THREE.BufferAttribute(new Float32Array(base.count * base.itemSize), base.itemSize) : base.clone());
                }
                const oldWeights = mesh.morphTargetInfluences, oldNames = mesh.morphTargetDictionary;
                if (Reactor3D.isWebGPU && Reactor3D.isWebGPU() && geometry.attributes && geometry.attributes.tangent) {
                    geometry.deleteAttribute("tangent");
                }
                geometry.__rrMorphActive = true;
                mesh.__rrNoWaitPipe = true;
                mesh.geometry = geometry; mesh.updateMorphTargets();
                if (oldWeights) oldWeights.forEach((value, i) => { mesh.morphTargetInfluences[i] = value; });
                const cavity = split && rest.interior !== "none" ? makeMouthInterior(mesh, geometry, index,
                    split.seams, vertexMatrix, forward, shape.insetAt, rest.interiorColor || "#080808") : null;
                if (cavity) {
                    cavity.__rrNoWaitPipe = true;
                    if (cavity.geometry) cavity.geometry.__rrMorphActive = true;
                }
                if (object) {
                    object.__rrBundleDirty = true;
                    object.version = ((object.version | 0) + 1) | 0;
                }
                owned.push({ mesh, original, geometry, oldWeights, oldNames, cavity });
                morphs.push({ mesh, index, base: 0 });
                if (cavity) morphs.push({ mesh: cavity, index: 0, base: 0 });
            }
        }
        const rotation = jaw ? new THREE.Quaternion() : null;
        let applied = false;
        const driver = {
            kind: morphs.length ? (owned.length ? "lipMorph" : "morph") : jaw ? "jaw" : "none",
            // Which mouth the fallback was built from: "outline" or "points".
            shape: owned.length && shape ? shape.kind : null,
            restore() {
                if (!applied) return;
                if (morphs.length) for (const entry of morphs) entry.mesh.morphTargetInfluences[entry.index] = entry.base;
                else if (jaw) jaw.quaternion.copy(rotation);
                for (const entry of owned) if (entry.cavity) entry.cavity.visible = false;
                if (object && object.userData) object.userData.__rrSpeaking = false;
                applied = false;
            },
            apply(value) {
                this.restore();
                if (object && object.userData) object.userData.__rrSpeaking = value > 1e-4;
                if (morphs.length) for (const entry of morphs) {
                    entry.base = entry.mesh.morphTargetInfluences[entry.index] || 0;
                    const nextVal = Math.min(1, entry.base + value);
                    entry.mesh.morphTargetInfluences[entry.index] = nextVal;
                    if (nextVal > 1e-4 && entry.mesh.geometry && entry.mesh.geometry.__rrStashedMorphs
                        && Reactor3D.WebGPU && typeof Reactor3D.WebGPU.syncMorphGuard === "function") {
                        Reactor3D.WebGPU.syncMorphGuard(entry.mesh, entry.mesh.geometry);
                    }
                } else if (jaw) { rotation.copy(jaw.quaternion); jaw.rotation.x += value * 0.28; }
                for (const entry of owned) if (entry.cavity) entry.cavity.visible = value > 0.0001;
                applied = true;
            },
            dispose() {
                this.restore();
                for (const entry of owned) {
                    entry.mesh.geometry = entry.original;
                    entry.mesh.morphTargetInfluences = entry.oldWeights;
                    entry.mesh.morphTargetDictionary = entry.oldNames;
                    entry.geometry.dispose();
                    if (entry.cavity) { entry.cavity.removeFromParent(); entry.cavity.geometry.dispose(); entry.cavity.material.dispose(); }
                }
                if (object) {
                    if (object.userData) object.userData.__rrSpeaking = false;
                    object.__rrBundleDirty = true;
                    object.version = ((object.version | 0) + 1) | 0;
                }
                drivers.delete(object);
            }
        };
        drivers.set(object, driver);
        return driver;
    }

    function stop(character) {
        const state = active.get(character);
        if (!state) return;
        active.delete(character);
        trackedBuffers.set(state.buffer, Math.max(0, (trackedBuffers.get(state.buffer) || 1) - 1));
        state.driver?.restore();
        if (state.owned) { state.buffer.stop(); state.buffer.destroy(); }
    }

    /** Attach a voice system's existing WebAudio buffer without taking ownership. */
    function attach(character, buffer, owned = false) {
        stop(character);
        if (!character || !buffer) return 0;
        const state = { token: ++serial, buffer, owned, object: null, driver: null };
        active.set(character, state);
        trackedBuffers.set(buffer, (trackedBuffers.get(buffer) || 0) + 1);
        // Loading already-ready clips must also populate the cache immediately.
        const cache = () => { for (const chunk of buffer._buffers || []) envelope(chunk); };
        cache(); buffer.addLoadListener?.(cache);
        buffer.addStopListener?.(() => { if (active.get(character) === state) stop(character); });
        return state.token;
    }

    function play(character, audio) {
        if (!character || !audio?.name || typeof AudioManager === "undefined") { stop(character); return 0; }
        const buffer = AudioManager.createBuffer("se/", audio.name);
        AudioManager.updateSeParameters(buffer, { volume: 90, pitch: 100, pan: 0, ...audio });
        const token = attach(character, buffer, true);
        const holder = R.modelHolderFor(character);
        if (holder?.object) prepare(holder.object);
        buffer.play(false);
        return token;
    }

    function tick(scene) {
        tickTalk(scene);
        for (const [character, state] of active) {
            const buffer = state.buffer;
            if (buffer.isError?.() || !buffer.isPlaying()) { stop(character); continue; }
            const holder = scene._modelInstances?.get(R.modelInstanceKey(character));
            if (!holder?.object) { state.driver?.restore(); continue; }
            // A model with mouth shapes of its own is moved by its talk (below), the voice opening it.
            if (talk.character === character && talk.rig) continue;
            if (state.object !== holder.object) {
                state.driver?.restore(); state.object = holder.object; state.driver = prepare(holder.object);
            }
            // AudioContext time includes suspension and playback pitch; display
            // FPS and the text window's typewriter speed cannot desynchronize it.
            const seconds = typeof WebAudio !== "undefined" && Number.isFinite(buffer._startTime)
                ? (WebAudio._currentTime() - buffer._startTime) * buffer._pitch : buffer.seek();
            state.driver?.apply(levelAt(buffer, seconds));
        }
    }

    function target(interpreter, value) {
        const id = Number(value) || 0;
        return id < -1 && typeof $gamePlayer !== "undefined"
            ? $gamePlayer.followers().follower(-id - 2) : interpreter.character(id);
    }

    let subtitle = null, subtitleOverlay = null;

    function subtitlePlaying(state) {
        return state && (state.token
            ? active.get(state.character)?.token === state.token
            : performance.now() < state.until);
    }

    /**
     * A line as Show Text reads it: the window's own codes put in (variables, names, party, currency, and whatever a
     * plugin adds there), then runs of text and icons: [{ text, color, size }] or [{ icon }], sizes in the game's own
     * pixels. Colors (\\C), sizes (\\{ \\} \\FS) and icons (\\I) show; waits and places, which a caption has none of, go.
     */
    function subtitleRuns(line, base) {
        let text = String(line);
        if (typeof Window_Base !== "undefined") text = Window_Base.prototype.convertEscapeCharacters.call(Object.create(Window_Base.prototype), text);
        const runs = [], code = /\x1b(?:([A-Z]+)(?:\[([^\]\n]*)\])?|([{}$.|!><^]))/gi;
        let color = "", size = base, from = 0;
        const put = part => { if (part) runs.push({ text: part, color, size }); };
        for (let found; (found = code.exec(text)); from = code.lastIndex) {
            put(text.slice(from, found.index));
            const name = (found[1] || found[3]).toUpperCase(), value = parseInt(found[2], 10) || 0;
            if (name === "C") color = value && typeof ColorManager !== "undefined" ? ColorManager.textColor(value) : "";
            else if (name === "I") runs.push({ icon: value });
            else if (name === "FS" && value > 0) size = value;
            else if (name === "{" && size <= 96) size += 12;
            else if (name === "}" && size >= 24) size -= 12;
        }
        put(text.slice(from).replace(/\x1b/g, ""));
        return runs;
    }

    /** An icon of the project's own sheet, drawn once the sheet is in (decrypted, in a deployed game). */
    function subtitleIcon(index, base) {
        const w = ImageManager.iconWidth || 32, h = ImageManager.iconHeight || 32, node = document.createElement("canvas"), sheet = ImageManager.loadSystem("IconSet");
        node.width = w; node.height = h;
        Object.assign(node.style, { width: w / base + "em", height: h / base + "em", verticalAlign: "middle", margin: "0 0.1em" });
        sheet.addLoadListener(() => node.getContext("2d").drawImage(sheet.canvas, index % 16 * w, Math.floor(index / 16) * h, w, h, 0, 0, w, h));
        return node;
    }

    function clearSubtitle() {
        subtitle = null;
        subtitleOverlay?.remove();
        subtitleOverlay = null;
    }

    function renderSubtitle() {
        if (!subtitlePlaying(subtitle)) { if (subtitle) clearSubtitle(); return; }
        const canvas = typeof Graphics !== "undefined" && Graphics._canvas;
        if (!canvas || typeof document === "undefined") return;
        if (!subtitleOverlay) {
            subtitleOverlay = document.createElement("div");
            const text = document.createElement("div");
            subtitleOverlay.appendChild(text);
            Object.assign(subtitleOverlay.style, {
                position: "fixed", display: "flex", pointerEvents: "none", zIndex: "10",
                padding: "3%", boxSizing: "border-box", color: "#fff"
            });
            Object.assign(text.style, {
                maxWidth: "85%", whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: "1.3",
                textShadow: "0 1px 3px #000, 0 0 5px #000", background: "#0009",
                padding: "0.2em 0.5em", borderRadius: "0.2em"
            });
            document.body.appendChild(subtitleOverlay);
        }
        const rect = canvas.getBoundingClientRect();
        const [vertical, horizontal] = subtitle.anchor.split("-");
        const text = subtitleOverlay.firstChild;
        if (subtitle.shown !== text) {
            subtitle.shown = text;
            text.textContent = "";
            for (const run of subtitle.runs) {
                const node = run.icon !== undefined ? subtitleIcon(run.icon, subtitle.size) : document.createElement("span");
                if (run.icon === undefined) {
                    node.textContent = run.text;
                    if (run.color) node.style.color = run.color;
                    if (run.size !== subtitle.size) node.style.fontSize = run.size / subtitle.size + "em";
                }
                text.appendChild(node);
            }
        }
        text.style.textAlign = horizontal === "middle" ? "center" : horizontal;
        Object.assign(subtitleOverlay.style, {
            left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px",
            // In the project's own font (Database > System 2), at the size the message window shows it.
            fontFamily: subtitle.font, fontSize: Math.max(12, subtitle.size * rect.height / (Graphics.height || 624)) + "px",
            alignItems: vertical === "top" ? "flex-start" : vertical === "middle" ? "center" : "flex-end",
            justifyContent: horizontal === "left" ? "flex-start" : horizontal === "middle" ? "center" : "flex-end"
        });
    }

    function startCommand(interpreter, args) {
        const character = target(interpreter, args.target);
        if (args.operation === "stop") {
            stop(character);
            if (subtitle?.character === character) clearSubtitle();
            return;
        }
        if (subtitle?.character === character) clearSubtitle();
        const token = play(character, { name: String(args.audio || ""), volume: Number(args.volume ?? 90),
            pitch: Number(args.pitch ?? 100), pan: Number(args.pan || 0) });
        const text = String(args.subtitle || "").trim();
        let subtitleId = 0;
        if (text) {
            const anchor = /^(top|middle|bottom)-(left|middle|right)$/.test(args.subtitleAnchor)
                ? args.subtitleAnchor : "bottom-middle";
            const system = typeof $gameSystem !== "undefined" && $gameSystem, size = system && system.mainFontSize ? system.mainFontSize() : 26;
            const runs = subtitleRuns(text, size), read = runs.reduce((sum, run) => sum + (run.text ? Array.from(run.text).length : 1), 0);
            // Unvoiced lines stay up long enough to read, then advance on their own.
            const until = token ? 0 : performance.now() + Math.min(12000, Math.max(2500, read * 55));
            subtitleId = ++serial;
            subtitle = { id: subtitleId, character, token, runs, size, font: system && system.mainFontFace ? system.mainFontFace() : "sans-serif", anchor, until };
            renderSubtitle();
        }
        interpreter._reactorSpeechWait = String(args.wait) !== "false" && (token || subtitleId)
            ? { target: args.target, token, subtitleId } : null;
        if (interpreter._reactorSpeechWait) interpreter.setWaitMode("reactorSpeech3D");
    }

    function install() {
        installTalk();
        if (typeof WebAudio !== "undefined" && WebAudio.prototype._onDecode
            && !WebAudio.prototype._onDecode.__reactorSpeech3D) {
            const decode = WebAudio.prototype._onDecode;
            WebAudio.prototype._onDecode = function(chunk) {
                if (trackedBuffers.get(this)) envelope(chunk);
                return decode.apply(this, arguments);
            };
            WebAudio.prototype._onDecode.__reactorSpeech3D = true;
        }
        if (typeof Game_Interpreter !== "undefined" && !Game_Interpreter.prototype.updateWaitMode.__reactorSpeech3D) {
            const previous = Game_Interpreter.prototype.updateWaitMode;
            Game_Interpreter.prototype.updateWaitMode = function() {
                if (this._waitMode !== "reactorSpeech3D") return previous.apply(this, arguments);
                const wait = this._reactorSpeechWait;
                const character = wait && target(this, wait.target);
                let state = character && active.get(character);
                if (state && (state.buffer.isError?.() || !state.buffer.isPlaying())) { stop(character); state = null; }
                if (wait && state && state.token === wait.token) return true;
                if (wait?.subtitleId && subtitle?.id === wait.subtitleId && subtitlePlaying(subtitle)) return true;
                this._reactorSpeechWait = null; this._waitMode = ""; return false;
            };
            Game_Interpreter.prototype.updateWaitMode.__reactorSpeech3D = true;
        }
        if (typeof PluginManager !== "undefined" && typeof PluginManager.registerCommand === "function" && !install.__command) {
            install.__command = true;
            PluginManager.registerCommand("RPGReactor", "SpeakModel3D", function(args) {
                startCommand(this, args);
            });
        }
        if (typeof Scene_Map !== "undefined" && !Scene_Map.prototype.update.__reactorSpeech3D) {
            const update = Scene_Map.prototype.update;
            Scene_Map.prototype.update = function() {
                for (const [character, state] of active) {
                    if (state.buffer.isError?.() || !state.buffer.isPlaying()) stop(character);
                }
                const result = update.apply(this, arguments);
                renderSubtitle();
                return result;
            };
            Scene_Map.prototype.update.__reactorSpeech3D = true;
            const terminate = Scene_Map.prototype.terminate;
            Scene_Map.prototype.terminate = function() {
                clearSubtitle();
                for (const character of Array.from(active.keys())) stop(character);
                return terminate.apply(this, arguments);
            };
            if (typeof Scene_Map.prototype.stopAudioOnBattleStart === "function" && !Scene_Map.prototype.stopAudioOnBattleStart.__reactorSpeech3D) {
                const stopBattleAudio = Scene_Map.prototype.stopAudioOnBattleStart;
                Scene_Map.prototype.stopAudioOnBattleStart = function() {
                    clearSubtitle();
                    for (const character of Array.from(active.keys())) stop(character);
                    return stopBattleAudio.apply(this, arguments);
                };
                Scene_Map.prototype.stopAudioOnBattleStart.__reactorSpeech3D = true;
            }
        }
    }

    //-------------------------------------------------------------------------
    // Lip sync on models with mouth shapes (morph targets viseme_<id>, as the
    // Character Builder saves them). The speaker of a Show Text is found as
    // its face is (ReactorSpeakerFace's rules: the speaker name's actor or
    // event, else the event that runs it). Each frame the letters the message
    // window printed choose the shape (held a few frames, eased in and out), so
    // the mouth keeps the window's own text speed and shuts when the text waits,
    // pauses for input or ends; a voice playing for the speaker (SpeakModel3D)
    // opens it by its loudness instead. The eyes blink while it talks. Only the
    // speaking model's weights are written, into arrays made once per model.

    /** Mouth shapes by letter (lower case; digraphs first). The Character Builder holds the same table. */
    const VISEMES = ["aa", "ee", "ih", "oh", "ou", "fv", "mbp", "l", "th", "ch", "s"];
    const LETTER_VISEMES = {
        digraphs: { th: "th", sh: "ch", ch: "ch", oo: "ou", ee: "ee", ph: "fv", wh: "ou", ng: "ih", qu: "ou" },
        letters: {
            a: "aa", e: "ee", i: "ih", o: "oh", u: "ou", y: "ih", w: "ou", r: "ou", l: "l", f: "fv", v: "fv", m: "mbp", b: "mbp", p: "mbp",
            s: "s", z: "s", c: "s", x: "s", t: "s", d: "s", n: "s", k: "ih", g: "ih", h: "aa", j: "ch", q: "ou"
        }
    };
    /** How open each shape is (a voice's loudness scales the shape the text gives). */
    const TALK = { HOLD: 3, ATTACK: 0.045, RELEASE: 0.075, STRENGTH: 0.9, BLINK_MIN: 2.2, BLINK_MAX: 5.2, BLINK_TIME: 0.16 };

    /**
     * The shape of each character of a message's text (-1: none, a space,
     * punctuation, an escape code such as \x1bC[2]). Letters beyond
     * a-z (accents) take their base letter's shape; other scripts open and
     * close on every printed glyph.
     */
    function lineVisemes(text) {
        const s = String(text || "");
        const out = new Int8Array(s.length).fill(-1);
        for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            if (ch === "\x1b") {
                // An escape: its letters and a bracketed parameter (\x1bC[2]), or one sign (\x1b. \x1b|).
                let j = i + 1;
                if (/[A-Za-z]/.test(s[j] || "")) {
                    while (j < s.length && /[A-Za-z]/.test(s[j])) j++;
                    if (s[j] === "[") { const end = s.indexOf("]", j); j = end >= 0 ? end + 1 : j; }
                } else j++;
                i = j - 1;
                continue;
            }
            const lower = ch.toLowerCase().normalize("NFD")[0];
            const two = (lower + (s[i + 1] || "")).toLowerCase();
            const di = LETTER_VISEMES.digraphs[two];
            if (di) { out[i] = out[i + 1] = VISEMES.indexOf(di); i++; continue; }
            const v = LETTER_VISEMES.letters[lower];
            if (v) out[i] = VISEMES.indexOf(v);
            else if (/[\p{L}\p{N}]/u.test(ch)) out[i] = (i % 3 === 0 ? 0 : i % 3 === 1 ? 2 : 3);
        }
        return out;
    }

    const rigs = new WeakMap();

    /** A model's mouth shapes: every mesh's morph index for each viseme and the blink, or null when it has none. */
    function talkRig(object) {
        if (!object) return null;
        if (rigs.has(object)) return rigs.get(object);
        const meshes = [];
        object.traverse(node => {
            const d = node.morphTargetDictionary;
            if (!d || !node.morphTargetInfluences || d.viseme_aa == null) return;
            const index = new Int16Array(VISEMES.length + 1).fill(-1);
            VISEMES.forEach((v, k) => { if (d["viseme_" + v] != null) index[k] = d["viseme_" + v]; });
            if (d.blink != null) index[VISEMES.length] = d.blink;
            meshes.push({ mesh: node, influences: node.morphTargetInfluences, index });
        });
        let rig = meshes.length ? { meshes } : null;
        // No mouth shapes but a jaw (a Character Builder creature, or any rig with one): the letters turn it instead.
        if (!rig) object.traverse(node => { if (!rig && node.isBone && /^(.*[:_])?(jaw|lowerjaw)$/i.test(node.name)) rig = { meshes: [], jaw: node, rest: node.rotation.x }; });
        rigs.set(object, rig);
        return rig;
    }

    /** The one talk at a time: who speaks, the window printing it, and the shape weights (made once). */
    const talk = {
        character: null, window: null, object: null, rig: null, shapes: null, printed: -1, hold: 0, last: -1,
        target: new Float32Array(VISEMES.length), weight: new Float32Array(VISEMES.length + 1),
        blinkIn: 3, blinkAt: -1, ending: false, time: 0
    };

    /** A Show Text began: its speaker, if a model of theirs has mouth shapes, talks with it. */
    function startTalk(window, character) {
        endTalk(true);
        if (!character) return;
        talk.character = character; talk.window = window; talk.object = null; talk.rig = null;
        talk.printed = -1; talk.hold = 0; talk.last = -1; talk.ending = false; talk.time = 0;
        talk.text = null; talk.shapes = null;
        talk.blinkIn = 0.6 + Math.random() * 1.5; talk.blinkAt = -1;
    }

    /** The message is gone: the mouth eases shut, then the talk lets go. `now`: at once. */
    function endTalk(now) {
        if (!talk.character) return;
        if (!now) { talk.ending = true; return; }
        if (talk.rig) restRig(talk.rig);
        talk.weight.fill(0); talk.target.fill(0);
        talk.character = null; talk.window = null; talk.object = null; talk.rig = null; talk.shapes = null; talk.text = null;
    }

    /**
     * One frame of the talk: the newest printed letter's shape is the target
     * (held HOLD frames, then rest), a voice's loudness scales it, and the
     * weights ease toward it. `printed` is the window's text index (-1 when it
     * prints nothing), `level` a voice's 0..1 loudness or null, `dt` seconds.
     */
    function stepTalk(t, text, printed, level, dt) {
        if (text !== t.text) { t.text = text; t.shapes = text != null ? lineVisemes(text) : null; t.printed = -1; t.last = -1; }
        t.target.fill(0);
        let shape = -1;
        if (t.shapes && printed > t.printed && !t.ending) {
            // The most open of the letters printed since the last frame.
            for (let i = Math.max(0, t.printed); i < Math.min(printed, t.shapes.length); i++) if (t.shapes[i] >= 0) shape = shape < 0 || t.shapes[i] === 0 ? t.shapes[i] : shape;
            t.printed = printed;
            if (shape >= 0) { t.last = shape; t.hold = TALK.HOLD; }
            else t.hold = Math.min(t.hold, 1);
        } else if (t.hold > 0) t.hold--;
        if (t.hold > 0 && t.last >= 0) t.target[t.last] = TALK.STRENGTH;
        if (level != null && !t.ending) {
            // A voice: its loudness opens the mouth, in the text's shape while it prints, else wide.
            if (t.hold > 0 && t.last >= 0) t.target[t.last] = Math.min(1, level * 1.4);
            else t.target[0] = Math.min(1, level * 1.4);
        }
        const up = 1 - Math.exp(-dt / TALK.ATTACK), down = 1 - Math.exp(-dt / TALK.RELEASE);
        let open = 0;
        for (let k = 0; k < VISEMES.length; k++) {
            const w = t.weight[k], to = t.target[k];
            t.weight[k] = w + (to - w) * (to > w ? up : down);
            if (t.weight[k] < 1e-3 && to === 0) t.weight[k] = 0;
            open += t.weight[k];
        }
        // A blink every few seconds while talking.
        t.time += dt;
        const b = VISEMES.length;
        if (t.blinkAt < 0 && t.time >= t.blinkIn && !t.ending) t.blinkAt = t.time;
        if (t.blinkAt >= 0) {
            const p = (t.time - t.blinkAt) / TALK.BLINK_TIME;
            t.weight[b] = p >= 1 ? 0 : p < 0.4 ? p / 0.4 : 1 - (p - 0.4) / 0.6;
            if (p >= 1) { t.blinkAt = -1; t.blinkIn = t.time + TALK.BLINK_MIN + Math.random() * (TALK.BLINK_MAX - TALK.BLINK_MIN); }
        }
        return open + t.weight[b];
    }

    /** How far each mouth shape opens a jaw, in VISEMES' order. */
    const JAW_OPEN = [1, 0.55, 0.5, 0.85, 0.6, 0.15, 0.04, 0.4, 0.3, 0.35, 0.25];

    /** Lets a rig go: its morphs at rest, its jaw shut. */
    function restRig(rig) {
        for (const m of rig.meshes) for (let k = 0; k < m.index.length; k++) if (m.index[k] >= 0) m.influences[m.index[k]] = 0;
        if (rig.jaw) rig.jaw.rotation.x = rig.rest;
        if (talk.object && talk.object.userData) talk.object.userData.__rrSpeaking = false;
    }

    /** Writes the talk's weights into its model's morph influences, or turns its jaw. */
    function writeTalk(t) {
        let anyOpen = false;
        if (t.rig.jaw) {
            let open = 0;
            for (let k = 0; k < VISEMES.length; k++) open += t.weight[k] * JAW_OPEN[k];
            if (open > 1e-4) anyOpen = true;
            t.rig.jaw.rotation.x = t.rig.rest + Math.min(1, open) * 0.28;
        }
        for (const m of t.rig.meshes) {
            let meshActive = false;
            for (let k = 0; k < m.index.length; k++) {
                if (m.index[k] >= 0) {
                    const w = t.weight[k];
                    m.influences[m.index[k]] = w;
                    if (w > 1e-4) { meshActive = true; anyOpen = true; }
                }
            }
            if (meshActive && m.mesh && m.mesh.geometry && m.mesh.geometry.__rrStashedMorphs
                && Reactor3D.WebGPU && typeof Reactor3D.WebGPU.syncMorphGuard === "function") {
                Reactor3D.WebGPU.syncMorphGuard(m.mesh, m.mesh.geometry);
            }
        }
        if (t.object && t.object.userData) t.object.userData.__rrSpeaking = anyOpen;
    }

    function tickTalk(scene) {
        if (!talk.character) return;
        const holder = scene._modelInstances?.get(R.modelInstanceKey(talk.character));
        const object = holder?.object || null;
        if (object !== talk.object) {
            if (talk.rig) restRig(talk.rig);
            talk.object = object; talk.rig = talkRig(object);
        }
        if (!talk.rig) { if (talk.ending) endTalk(true); return; }
        const w = talk.window, state = w && w._textState;
        const voice = active.get(talk.character);
        let level = null;
        if (voice && voice.buffer.isPlaying && voice.buffer.isPlaying()) {
            const seconds = typeof WebAudio !== "undefined" && Number.isFinite(voice.buffer._startTime)
                ? (WebAudio._currentTime() - voice.buffer._startTime) * voice.buffer._pitch : voice.buffer.seek();
            level = levelAt(voice.buffer, seconds);
        }
        const printing = state && !(w.pause || w._waitCount > 0);
        const moving = stepTalk(talk, state ? state.text : talk.text, printing ? state.index : -1, level, 1 / 60);
        writeTalk(talk);
        if (talk.ending && moving <= 0) endTalk(true);
    }

    /** Who a Show Text's speaker is on the map: an actor's character, an event, or the event that runs it. */
    function speakerCharacter() {
        if (typeof $gameMessage === "undefined" || typeof $gameMap === "undefined" || !$gameMap) return null;
        const S = root.ReactorSpeakerFace, name = $gameMessage.speakerName ? $gameMessage.speakerName() : "";
        const running = $gameMap._interpreter && $gameMap._interpreter.isRunning() ? $gameMap._interpreter.eventId() : 0;
        if (S && S.whoSpeaks) {
            const actors = [];
            for (let id = 1; typeof $dataActors !== "undefined" && id < $dataActors.length; id++) if ($dataActors[id]) actors.push({ id, name: $gameActors.actor(id) ? $gameActors.actor(id).name() : $dataActors[id].name });
            const events = $gameMap.events().map(e => ({ id: e.eventId(), name: (e.event() && e.event().name) || "" }));
            const party = $gameParty && $gameParty.allMembers ? $gameParty.allMembers().map(a => a.actorId()) : [];
            const lookup = { actorName: id => ($gameActors.actor(id) ? $gameActors.actor(id).name() : ""), partyMemberName: n => { const a = $gameParty.members()[n - 1]; return a ? a.name() : ""; }, variable: n => $gameVariables.value(n), currency: "" };
            const who = S.whoSpeaks(name, { actors, party, events, runningEventId: running, lookup });
            if (who.kind === "event") return $gameMap.event(who.id) || null;
            if (who.kind === "actor") {
                const leader = $gameParty.leader && $gameParty.leader();
                if (leader && leader.actorId() === who.id) return $gamePlayer;
                for (const f of $gamePlayer.followers()._data || []) if (f.actor && f.actor() && f.actor().actorId() === who.id) return f;
                return null;
            }
            // A name several events share: the first of them speaks, not whichever event runs the command.
            if (who.kind === "events") return (Array.isArray(who.ids) && who.ids.length ? $gameMap.event(who.ids[0]) : null) || null;
            if (who.kind === "none" && name) return null;
        }
        return running > 0 ? $gameMap.event(running) || null : null;
    }

    function installTalk() {
        if (typeof Window_Message === "undefined") return;
        installTalk.done = true;
        if (Window_Message.prototype.startMessage.__reactorTalk) return;
        const start = Window_Message.prototype.startMessage;
        Window_Message.prototype.startMessage = function() {
            const result = start.apply(this, arguments);
            let who = null;
            try { who = speakerCharacter(); } catch (_) { who = null; }
            startTalk(this, who);
            return result;
        };
        Window_Message.prototype.startMessage.__reactorTalk = true;
        const terminate = Window_Message.prototype.terminateMessage;
        Window_Message.prototype.terminateMessage = function() {
            if (talk.window === this) endTalk(false);
            return terminate.apply(this, arguments);
        };
    }

    const sync = R.MapScene.prototype.syncCharacterModels;
    R.MapScene.prototype.syncCharacterModels = function() {
        // A neighbor map's scene holds its own events under the same keys: looked up there, the speaker was
        // missing or another character, and the real speaker's mouth was shut.
        if (this._rrBody) return sync.apply(this, arguments);
        // The message window's class loads after this file: the talk takes its hook once it exists.
        if (!installTalk.done) installTalk();
        for (const state of active.values()) state.driver?.restore();
        const result = sync.apply(this, arguments); tick(this); return result;
    };
    const clear = R.MapScene.prototype.clear;
    R.MapScene.prototype.clear = function() {
        // Only when the played map's scene goes. A neighbor map's world is made and let go beside it all the time
        // (each passes through here): that cut every voice short and let a waiting Show Text run on early.
        if (!this._rrBody) {
            for (const character of Array.from(active.keys())) stop(character);
            endTalk(true);
        }
        for (const holder of this._modelInstances?.values() || []) drivers.get(holder.object)?.dispose();
        return clear.apply(this, arguments);
    };
    R.Speech = { RATE, envelope, levelAt, prepare, attach, play, stop, tick, active, install,
        VISEMES, LETTER_VISEMES, TALK, lineVisemes, talkRig, talk, startTalk, endTalk, stepTalk, tickTalk, restRig, writeTalk, speakerCharacter,
        pointsShape, outlineShape, outlineFromPoints, outlineMiddles, heightOver, OPEN_SHARE, OPEN_SHARE_MAX };
    install();
    if (typeof module !== "undefined" && module.exports) module.exports = R;
})(typeof globalThis !== "undefined" ? globalThis : this);
