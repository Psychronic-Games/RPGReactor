/**
 * Where a model's files are. A model is a folder under 3d/ (3d/Map-Objects/Reactor/), named by its path there; its
 * model file, the pictures an OBJ or FBX reads, model.json, thumbnail.png and the rest lie side by side in it.
 * Projects made before 2026-12-05 keep the model file in a source/ folder and its pictures in a textures/ folder
 * inside the model's folder: every reader here takes both, every writer writes the model's folder itself, and
 * `flatten` moves an old folder over. The game reads both the same way (Reactor3D.modelUrls, pictureUrls).
 */
(function (root) {
    'use strict';

    const MODEL_EXTS = ['.glb', '.obj', '.fbx', '.stl', '.usdz', '.3mf', '.dxf', '.blend'];
    const PICTURE = /\.(png|jpe?g|webp)$/i;
    // Files of a model's folder that are never one of its pictures.
    const OWN_PICTURES = new Set(['thumbnail.png']);
    const OLD = ['source', 'textures'];

    const fs = () => require('fs');
    const path = () => require('path');
    const isDir = at => { try { return fs().statSync(at).isDirectory(); } catch (error) { return false; } };
    const filesIn = dir => { try { return fs().readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name); } catch (error) { return []; } };
    const extOf = file => { const match = /\.[^.]+$/.exec(String(file || '').toLowerCase()); return match ? match[0] : ''; };

    /** A model file (any format the editor lists), not a distance level (.lod1.glb) or a backup (.glb.old). */
    function isModelFile(file) {
        return MODEL_EXTS.includes(extOf(file)) && !/\.lod\d+\.[^.]+$/i.test(file);
    }

    /** A model's folder: 3d/<name> under the project, the name's slashes as folders. */
    function folder(projectPath, name) {
        return path().join(projectPath, '3d', ...String(name || '').split('/').filter(Boolean));
    }

    /** Whether a folder is a model's (holds a model file, or an old source/ folder), not one that only groups models. */
    function isModelFolder(dir) {
        if (OLD.includes(path().basename(dir))) return false;
        return filesIn(dir).some(isModelFile) || isDir(path().join(dir, 'source'));
    }

    /**
     * The folder a model's file lies in: the model's folder, or its source/ when only that holds one (an old
     * project). Writers put a model file here only when replacing one that is there; new files go in `folder`.
     */
    function sourceDir(projectPath, name) {
        return sourceDirOf(folder(projectPath, name));
    }

    function sourceDirOf(dir) {
        const old = path().join(dir, 'source');
        if (!filesIn(dir).some(isModelFile) && filesIn(old).some(isModelFile)) return old;
        return dir;
    }

    /** The folders a model's pictures may lie in: its folder first, then an old textures/ beside it. */
    function pictureDirs(projectPath, name) {
        const dir = folder(projectPath, name), old = path().join(dir, 'textures');
        return isDir(old) ? [dir, old] : [dir];
    }

    /**
     * The pictures a model can wear, by file name (sorted, each once): the model's folder and an old textures/,
     * never its thumbnail or a picture its settings make for themselves.
     */
    function pictures(projectPath, name) {
        const seen = new Set(), out = [];
        for (const dir of pictureDirs(projectPath, name)) {
            for (const file of filesIn(dir)) {
                if (!PICTURE.test(file) || OWN_PICTURES.has(file.toLowerCase()) || seen.has(file)) continue;
                seen.add(file);
                out.push(file);
            }
        }
        return out.sort();
    }

    /** Where a model's picture is (the first folder holding it), else where a new one goes: the model's folder. */
    function picturePath(projectPath, name, file) {
        for (const dir of pictureDirs(projectPath, name)) {
            const at = path().join(dir, file);
            if (fs().existsSync(at)) return at;
        }
        return path().join(folder(projectPath, name), file);
    }

    /**
     * An old model folder moved over: the files of source/ and textures/ into the folder itself, the emptied
     * folders taken away. A file whose name is already taken in the folder stays where it is (reported in `kept`).
     * Returns `{ moved, kept }` (paths relative to the folder).
     */
    function flatten(dir) {
        const moved = [], kept = [];
        for (const sub of OLD) {
            const from = path().join(dir, sub);
            if (!isDir(from)) continue;
            for (const entry of fs().readdirSync(from, { withFileTypes: true })) {
                const to = path().join(dir, entry.name);
                if (!entry.isFile() || fs().existsSync(to)) { kept.push(sub + '/' + entry.name); continue; }
                fs().renameSync(path().join(from, entry.name), to);
                moved.push(sub + '/' + entry.name);
            }
            if (!fs().readdirSync(from).length) fs().rmdirSync(from);
        }
        return { moved, kept };
    }

    /** Every model folder under a project's 3d/ (walks group folders; old source/ and textures/ are never models). */
    function modelFolders(projectPath) {
        const out = [];
        const walk = (dir, depth) => {
            if (depth > 8) return;
            let entries = [];
            try { entries = fs().readdirSync(dir, { withFileTypes: true }); } catch (error) { return; }
            for (const entry of entries) {
                if (!entry.isDirectory() || OLD.includes(entry.name)) continue;
                const child = path().join(dir, entry.name);
                if (isModelFolder(child)) out.push(child);
                walk(child, depth + 1);
            }
        };
        walk(path().join(projectPath, '3d'), 0);
        return out;
    }

    const api = { MODEL_EXTS, OWN_PICTURES, isModelFile, folder, isModelFolder, sourceDir, sourceDirOf, pictureDirs, pictures, picturePath, flatten, modelFolders };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.RRModelFolders = api;
})(typeof window !== 'undefined' ? window : globalThis);
