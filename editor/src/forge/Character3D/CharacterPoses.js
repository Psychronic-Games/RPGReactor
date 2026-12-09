/**
 * RRCharacterPoses - the 3D Character Builder's poses and motions: the
 * shared motion library (runtime/reactor_3d_motions.js, the same one the
 * game plays rigged humanoids with), loaded here from the runtime, and what
 * a saved character carries of it (savedModel).
 *
 *   RRCharacterPoses.*           the library (POSES, clip, gameClips, ...)
 *   RRCharacterPoses.savedModel(result, set)   { clips, sidecar, rigBinary } for Save to Project
 */
(function (root) {
    'use strict';

    /** The runtime folder: beside the editor in a checkout, inside it in a release. */
    function runtimeFolder() {
        const path = require('path'), fs = require('fs');
        const bases = [typeof __dirname === 'string' ? path.join(__dirname, '..', '..', '..', '..') : null, process.cwd(), path.join(process.cwd(), '..')].filter(Boolean);
        for (const base of bases) { const folder = path.join(base, 'runtime'); if (fs.existsSync(path.join(folder, 'reactor_3d_motions.js'))) return folder; }
        return null;
    }
    let Library = root.RRMotionLibrary || null;
    if (!Library && typeof require === 'function') {
        const folder = runtimeFolder();
        if (folder) {
            const path = require('path'), file = path.join(folder, 'reactor_3d_motions.js');
            if (typeof document !== 'undefined' && typeof window !== 'undefined') {
                // On the page itself, so its arrays are the page's own.
                const script = document.createElement('script');
                script.textContent = require('fs').readFileSync(file, 'utf8') + '\n//# sourceURL=' + file;
                document.head.appendChild(script);
                script.remove();
                Library = root.RRMotionLibrary;
            } else Library = require(file);
            if (Library) Library.dataPath = path.join(folder, 'reactor_3d_motions.bin');
        }
    }
    if (!Library) return;

    const need = (name, file) => root[name] || (typeof require === 'function' ? (() => { try { return require(file); } catch (e) { return null; } })() : null);

    /** How far (meters) a saved soft-tissue key may be left to interpolation: well under the 8 mm the default bounce reaches. */
    const SOFT_KEY_TOLERANCE = 0.0005;

    /**
     * A saved clip's soft tissue on the keys its motion needs. The bake keys
     * every joint 60 times a second, and on most joints most keys lie on the
     * line between their neighbors; a joint that barely moves needs two.
     */
    function leanSoftTissue(bones, clip) {
        const shared = new Map();
        const tracks = clip.tracks.map(t => {
            if (!bones[t.bone]?.softTissue || !t.times) return t;
            const { times, values } = t, keep = [0];
            const fits = (a, b) => {
                for (let i = a + 1; i < b; i++) {
                    const u = (times[i] - times[a]) / (times[b] - times[a]);
                    for (let k = 0; k < 3; k++) if (Math.abs(values[a * 3 + k] + (values[b * 3 + k] - values[a * 3 + k]) * u - values[i * 3 + k]) > SOFT_KEY_TOLERANCE) return false;
                }
                return true;
            };
            let a = 0;
            for (let b = 2; b < times.length; b++) if (!fits(a, b)) { keep.push(b - 1); a = b - 1; }
            keep.push(times.length - 1);
            const lean = new Float32Array(keep.length * 3), key = keep.join(',');
            keep.forEach((i, j) => lean.set(values.subarray(i * 3, i * 3 + 3), j * 3));
            if (!shared.has(key)) shared.set(key, Float32Array.from(keep, i => times[i]));
            return { ...t, times: shared.get(key), values: lean };
        });
        return { ...clip, tracks };
    }

    /**
     * A humanoid rig for a saved character, as Database › 3D Models' Rig
     * tool binds one to a model with a skeleton of its own: every marker on
     * the bone of its name, in the frame the editor shows the model in (its
     * box centred across and deep, its feet on the floor), the rig's joints
     * mapped onto the file's bones and no vertex weighted. { rig, binary }
     * or null without the rig modules.
     */
    function humanoidRig(bones, parts) {
        const Rigger = need('ModelRigger', '../../database/ModelRigger.js'), Auto = need('ModelAutoRig', '../../database/ModelAutoRig.js');
        if (!Rigger || !Auto) return null;
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (const p of parts || []) for (let i = 0; i < p.positions.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p.positions[i + k]); max[k] = Math.max(max[k], p.positions[i + k]); }
        if (!Number.isFinite(min[0])) return null;
        const shift = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2];
        const joints = bones.map(b => ({ name: b.name, parent: b.parent, position: [b.head[0] - shift[0], b.head[1] - shift[1], b.head[2] - shift[2]] }));
        const read = Auto.markersFromSkeleton(joints);
        if (!read.humanoid) return null;
        const size = { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] };
        const markers = Rigger.completeMarkers(read.markers, 'humanoid', size);
        const built = Rigger.buildRigBinary(markers, Rigger.bonesFromMarkers(markers, 'humanoid'), [], 'humanoid');
        return { rig: built.rig, binary: built.binary };
    }

    /**
     * Everything a saved humanoid carries beyond its mesh: its clips
     * (gameClips), and its model.json's rig and animations, so it is
     * rigged in Database › 3D Models and plays its own motions in the game
     * the moment it is saved. { clips, sidecar, rigBinary } or null for a
     * body that is not a humanoid's.
     */
    function savedModel(result, set) {
        if (!result || result.plan === 'slime' || !result.bones || !result.bones.some(b => b.name === 'LeftArm')) return null;
        const body = (result.parts || []).find(p => p.name === 'Body');
        // Centaur hook (RRCharacterCentaur): the horse stands under the humanoid motions; its own gaits are the build's clips.
        // Looked up when called (CharacterModel has loaded it by the time a centaur is built), so load order does not matter.
        const Centaur = result.recipe && result.recipe.species === 'centaur' ? root.RRCharacterCentaur || null : null;
        const clips = Centaur ? Centaur.adaptClips(result.bones, api.gameClips(result.bones, body, set)).map(c => leanSoftTissue(result.bones, Library.withSoftTissueMotion(result.bones, { ...c, softTissueProfile: null }))) : api.gameClips(result.bones, body, set);
        const names = new Set(['Idle'].concat(clips.map(c => c.name)));
        const animations = Library.SLOTS.filter(([, , clip]) => names.has(clip)).map(([name, trigger, clip]) => ({ name, type: 'clip', trigger, clip }));
        // Exercises and authored motions are actions outside the battle set.
        for (const motion of Library.GAME_CLIPS) if (names.has(motion.name) && Library.POSES.some(p => p.id === motion.id && (p.group === 'exercise' || p.exportAction))) {
            animations.push({ name: motion.id, type: 'clip', trigger: 'action', clip: motion.name });
        }
        if (result.recipe && result.recipe.species === 'merfolk' && (result.clips || []).some(c => c.name === 'Tread')) {
            const tread = animations.find(a => a.trigger === 'treading');
            if (tread) tread.clip = 'Tread';
            else animations.push({ name: 'Tread Water', type: 'clip', trigger: 'treading', clip: 'Tread' });
        }
        const rigged = Centaur ? null : humanoidRig(result.bones, result.parts);
        const sidecar = { animations };
        if (rigged) sidecar.rig = rigged.rig;
        return { clips, sidecar, rigBinary: rigged ? rigged.binary : null };
    }


    const api = Object.assign(Object.create(null), Library, { savedModel, humanoidRig });
    const follow = (bones, clip) => Library.withSoftTissueMotion(bones, need('RRCharacterSpecies', './CharacterSpecies.js')?.followMotion(bones, clip) || clip);
    api.clip = (bones, ...args) => follow(bones, Library.clip(bones, ...args));
    api.gameClips = (bones, ...args) => Library.gameClips(bones, ...args).map(clip => leanSoftTissue(bones, follow(bones, clip)));
    // The library itself keeps its own state (its data); the builder reaches it through this one name.
    for (const key of Object.keys(Library)) if (typeof Library[key] !== 'function') Object.defineProperty(api, key, { get: () => Library[key], set: v => { Library[key] = v; }, enumerable: true });
    root.RRCharacterPoses = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
