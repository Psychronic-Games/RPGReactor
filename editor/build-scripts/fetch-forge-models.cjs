#!/usr/bin/env node
'use strict';
/**
 * Puts the Forge's model packs (src/forge/ForgeModels.js: the speech model now) into the editor's libs/ so a package
 * ships them. The packs are not in git; a file already there with the right size is kept, a new one is checked against
 * its pack's manifest. A package built without a pack leaves its folder out, and the tool offers the download.
 *
 * Usage: node editor/build-scripts/fetch-forge-models.cjs [pack ...] [--check]
 */
const path = require('path');
const Models = require('../src/forge/ForgeModels.js');

const ROOT = path.join(__dirname, '..');

async function fetchForgeModels(ids = Models.PACKS.filter(p => p.ship !== false).map(p => p.id), { log = console.log } = {}) {
    let files = 0, bytes = 0;
    for (const id of ids) {
        const pack = Models.pack(id);
        if (!pack) throw new Error(`No model pack "${id}"`);
        const got = await Models.download(pack, { dir: Models.shippedDir(pack, ROOT), root: ROOT, log,
            onProgress: (() => { let shown = -1; return p => { const tenth = Math.floor(10 * p.done / Math.max(1, p.total)); if (tenth !== shown) { shown = tenth; log(`${pack.name}: ${tenth * 10}%`); } }; })() });
        files += got.files; bytes += got.bytes;
    }
    return { files, bytes };
}

module.exports = { fetchForgeModels };

if (require.main === module) {
    const args = process.argv.slice(2), ids = args.filter(a => !a.startsWith('--'));
    const chosen = ids.length ? ids : Models.PACKS.filter(p => p.ship !== false).map(p => p.id);
    if (args.includes('--check')) {
        let bad = 0;
        for (const id of chosen) {
            const pack = Models.pack(id), shipped = Models.shippedDir(pack, ROOT), manifest = Models.manifest(pack, ROOT);
            const missing = manifest.files.filter(f => { try { return require('fs').statSync(path.join(shipped, f.path)).size !== f.size; } catch (_) { return true; } });
            console.log(missing.length ? `${pack.name}: ${missing.length} files missing` : `${pack.name}: complete (${manifest.files.length} files)`);
            bad += missing.length;
        }
        process.exit(bad ? 1 : 0);
    }
    fetchForgeModels(chosen).then(r => console.log(r.files ? `Downloaded ${r.files} files (${(r.bytes / 1048576).toFixed(1)} MB)` : 'All model packs complete.'))
        .catch(e => { console.error(e.message); process.exit(1); });
}
