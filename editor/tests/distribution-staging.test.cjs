const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Worker } = require('node:worker_threads');

const editorRoot = path.resolve(__dirname, '..');

async function stageEditor(appRoot, outputDir) {
    let stageRoot = null;
    const result = await new Promise((resolve, reject) => {
        const worker = new Worker(path.join(editorRoot, 'build-scripts', 'dist-editor-worker.js'), {
            workerData: {
                appRoot,
                platforms: [],
                packageType: 'minimal',
                edition: 'normal',
                nwVersion: '0.92.0',
                outputDir,
                stageOnly: true,
                includeTemplate: false
            }
        });

        worker.on('message', (message) => {
            if (message.type === 'staged') stageRoot = message.stageRoot;
            if (message.type === 'done') resolve(message);
        });
        worker.on('error', reject);
        worker.on('exit', (code) => {
            if (code !== 0) reject(new Error(`distribution worker exited with code ${code}`));
        });
    });
    assert.equal(result.success, true);
    assert.ok(stageRoot, 'worker reports its stage-only output');
    return stageRoot;
}

// Build tools run from a source checkout with devDependencies. Packaged editors
// load the already-vendored libraries and never regenerate them with esbuild.
const PACKAGING_ONLY = new Set([
    'build-scripts/build.js', 'build-scripts/convert-icon.js',
    'build-scripts/vendor-three.js', 'build-scripts/vendor-pixi.cjs', 'build-scripts/vendor-onnx.cjs',
    'build-scripts/plugin-types.cjs'
]);

function unresolvedPackages(stageRoot) {
    const builtins = new Set(require('node:module').builtinModules);
    const missing = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
                continue;
            }
            const relative = path.relative(stageRoot, full).split(path.sep).join('/');
            if (!/\.c?js$/.test(entry.name) || PACKAGING_ONLY.has(relative)) continue;
            const source = fs.readFileSync(full, 'utf8');
            for (const match of source.matchAll(/\brequire\(\s*['"]([^'"\s]+)['"]\s*\)/g)) {
                const name = match[1].replace(/^node:/, '');
                // nw.gui and electron come from the host, not from node_modules.
                if (name.startsWith('.') || name.startsWith('/') || name.startsWith('nw.') || name === 'electron') continue;
                const parts = name.split('/');
                const packageName = name.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
                if (builtins.has(packageName)) continue;
                if (!fs.existsSync(path.join(stageRoot, 'node_modules', packageName, 'package.json'))) {
                    missing.push(`${relative} requires ${packageName}`);
                }
            }
        }
    };
    walk(path.join(stageRoot, 'src'));
    walk(path.join(stageRoot, 'build-scripts'));
    return missing;
}

test('editor distribution staging includes runtime asset dependencies', async () => {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-reactor-dist-stage-output-'));
    let stageRoot = null;
    let secondStageRoot = null;

    try {
        stageRoot = await stageEditor(editorRoot, outputDir);

        const required = [
            'libs/gif.js',
            'libs/gif.worker.js',
            'node_modules/gif.js/dist/gif.js',
            'node_modules/gifuct-js/lib/index.js',
            'node_modules/js-binary-schema-parser/lib/index.js',
            'node_modules/@jsquash/oxipng/optimise.js',
            'node_modules/@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm',
            'node_modules/wasm-feature-detect/dist/umd/index.js',
            'node_modules/pngjs/lib/png.js',
            'build-scripts/legacy-import-worker.js',
            'src/legacy/skeleton/data/System.json',
            'src/legacy/skeleton-shared.json',
            'build-scripts/appimage-utils.js',
            'build-scripts/appimage-runtime-LICENSE.txt',
            'build-scripts/native-download.js',
            'build-scripts/release-hashes.json',
            'THIRD_PARTY_NOTICES.md',
            'runtime/reactor_main.js',
            'runtime/reactor_picture_extensions.js',
            'runtime/reactor_screen_fx.js',
            'runtime/reactor_media_surfaces.js',
            'runtime/reactor_mv_compat.js',
            'runtime/libs/pixi.js',
            'runtime/libs/pixi_compat.js',
            'runtime/libs/pako.min.js',
            'runtime/libs/lz-string.js',
            'runtime/libs/localforage.min.js',
            'runtime/libs/effekseer.min.js',
            'runtime/libs/effekseer.wasm',
            'runtime/libs/vorbisdecoder.js',
            'template/Demo/project.rpgreactor',
            'template/Demo/data/System.json',
            'template/Demo/js/reactor_main.js',
            'template/Demo/js/reactor_media_surfaces.js',
            'template/Demo/js/reactor_plugins.js',
            'src/event/commands/MediaSurfaceEditor.js',
            'types/reactor.d.ts',
            'template/Demo/audio/bgm/Psychronic - Acoustic Circuits.ogg',
            'template/Demo/effects/RR-Absorb.efkefc',
            'template/Demo/img/system/Window.png'
        ];
        for (const relativePath of required) {
            assert.equal(fs.existsSync(path.join(stageRoot, relativePath)), true, `${relativePath} is staged`);
        }

        assert.equal(fs.existsSync(path.join(stageRoot, 'node_modules', 'nw-builder')), false);
        assert.equal(fs.existsSync(path.join(stageRoot, 'node_modules', 'pixi.js')), false);

        const packageJson = JSON.parse(fs.readFileSync(path.join(stageRoot, 'package.json'), 'utf8'));
        const pinnedPixi = JSON.parse(fs.readFileSync(path.join(editorRoot, 'package.json'), 'utf8')).dependencies['pixi.js'];
        assert.equal(packageJson.dependencies['pixi.js'], pinnedPixi);
        const canonicalPixi = fs.readFileSync(path.resolve(editorRoot, '../runtime/libs/pixi.js'));
        for (const relativePath of ['runtime/libs/pixi.js', 'template/Demo/js/libs/pixi.js']) {
            assert.ok(fs.readFileSync(path.join(stageRoot, relativePath)).equals(canonicalPixi), `${relativePath} ships the pinned offline PixiJS bundle`);
        }
        assert.equal(packageJson.dependencies['gif.js'], '^0.2.0');
        assert.equal(packageJson.dependencies['gifuct-js'], '^2.1.2');
        assert.equal(packageJson.dependencies['@jsquash/oxipng'], '2.3.0');

        // The stage carries no full node_modules tree, so every package the
        // shipped code requires must have been staged by name.
        assert.deepEqual(unresolvedPackages(stageRoot), []);

        // A packaged editor imports old projects from its own folder: its
        // package.json, runtime and import skeleton are all inside the stage.
        const stagedPaths = require(path.join(stageRoot, 'src', 'legacy', 'EditorPaths.js'));
        assert.equal(stagedPaths.editorPackage().version, packageJson.version);
        assert.equal(stagedPaths.runtime(), path.join(stageRoot, 'runtime'));
        for (const [relativePath, file] of stagedPaths.skeletonFiles()) {
            assert.equal(path.relative(stageRoot, file).startsWith('..'), false, `${relativePath} comes from inside the stage`);
        }
        require(path.join(stageRoot, 'src', 'legacy', 'LegacyImporter.js'));

        const starterRoot = path.join(stageRoot, 'template', 'Demo');
        const starterMetadata = JSON.parse(fs.readFileSync(path.join(starterRoot, 'project.rpgreactor'), 'utf8'));
        assert.deepEqual(starterMetadata, JSON.parse(fs.readFileSync(
            path.resolve(editorRoot, '..', 'template', 'Demo', 'project.rpgreactor'), 'utf8')));
        assert.ok(JSON.parse(fs.readFileSync(path.join(starterRoot, 'data', 'Actors.json'), 'utf8')).length > 1);
        assert.ok(fs.readdirSync(path.join(starterRoot, 'js', 'plugins')).length > 0);
        for (const entry of fs.readdirSync(path.join(stageRoot, 'runtime'), { withFileTypes: true })) {
            if (entry.isFile() && entry.name !== 'reactor_plugins.js') {
                assert.deepEqual(
                    fs.readFileSync(path.join(starterRoot, 'js', entry.name)),
                    fs.readFileSync(path.join(stageRoot, 'runtime', entry.name)),
                    `${entry.name} is refreshed from staged runtime`
                );
            }
        }

        secondStageRoot = await stageEditor(stageRoot, outputDir);
        assert.equal(fs.existsSync(path.join(secondStageRoot, 'libs', 'gif.js')), true);
        assert.equal(fs.existsSync(path.join(secondStageRoot, 'runtime', 'reactor_main.js')), true);

        // Transient playtest/cache directories inside template/Demo must never ship in the editor package.
        const stagedDemo = path.join(stageRoot, 'template', 'Demo');
        assert.equal(fs.existsSync(path.join(stagedDemo, 'reactor-builder')), false, 'reactor-builder left out');
        assert.equal(fs.existsSync(path.join(stagedDemo, 'forge', 'voiceover_studio', 'revoice')), false, 'voiceover revoice cache left out');
        assert.equal(fs.existsSync(path.join(stagedDemo, 'save')), false, 'playtest saves left out');
        assert.equal(fs.existsSync(path.join(stagedDemo, '.rpgreactor.lock')), false, 'project lock left out');
        assert.equal(fs.readdirSync(path.join(stagedDemo, 'data')).some(n => /^Test_.*\.json$/.test(n)), false, 'Battle Test snapshots left out');

        // Re-staging a Demo copy that contains those transient files still strips every one of them.
        fs.mkdirSync(path.join(stageRoot, 'template', 'Demo', 'reactor-builder'), { recursive: true });
        fs.writeFileSync(path.join(stageRoot, 'template', 'Demo', 'reactor-builder', 'dummy.js'), 'x');
        fs.mkdirSync(path.join(stageRoot, 'template', 'Demo', 'forge', 'voiceover_studio', 'revoice'), { recursive: true });
        fs.writeFileSync(path.join(stageRoot, 'template', 'Demo', 'forge', 'voiceover_studio', 'revoice', 'ref-real-british-female-01.wav'), 'RIFF');
        fs.writeFileSync(path.join(stageRoot, 'template', 'Demo', 'data', 'Test_Actors.json'), '[]');
        const thirdStageRoot = await stageEditor(stageRoot, outputDir);
        try {
            const thirdDemo = path.join(thirdStageRoot, 'template', 'Demo');
            assert.equal(fs.existsSync(path.join(thirdDemo, 'reactor-builder')), false, 're-stage strips reactor-builder');
            assert.equal(fs.existsSync(path.join(thirdDemo, 'forge', 'voiceover_studio', 'revoice')), false, 're-stage strips revoice cache');
            assert.equal(fs.existsSync(path.join(thirdDemo, 'data', 'Test_Actors.json')), false, 're-stage strips Test_*.json');
        } finally {
            fs.rmSync(path.dirname(thirdStageRoot), { recursive: true, force: true });
        }
    } finally {
        if (secondStageRoot) fs.rmSync(path.dirname(secondStageRoot), { recursive: true, force: true });
        if (stageRoot) fs.rmSync(path.dirname(stageRoot), { recursive: true, force: true });
        fs.rmSync(outputDir, { recursive: true, force: true });
    }
});

test('a package without the Demo, and a Minimal one without NW.js: what the archive holds, and the importer still works', async () => {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-reactor-dist-nodemo-'));
    const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-reactor-dist-nodemo-unpacked-'));
    try {
        const logs = [];
        const result = await new Promise((resolve, reject) => {
            const worker = new Worker(path.join(editorRoot, 'build-scripts', 'dist-editor-worker.js'), { workerData: {
                appRoot: editorRoot, platforms: [], packageType: 'minimal', edition: 'normal',
                nwVersion: '0.122.0', nwVersionPolicy: 'exact', editorNwVersion: '0.122.0', outputDir,
                unusedFiles: 'off', includeDemo: false, downloadNwOnLaunch: false,
            } });
            worker.on('message', message => { if (message.type === 'log') logs.push(message.message); if (message.type === 'done') resolve(message); });
            worker.on('error', reject);
        });
        assert.equal(result.success, true, logs.join('\n'));
        const archive = path.join(outputDir, 'RPGReactor-v' + require(path.join(editorRoot, 'package.json')).version + '-no-nwjs-no-demo.zip');
        assert.ok(fs.existsSync(archive), 'the archive says what it leaves out');
        require('node:child_process').execFileSync('unzip', ['-q', archive, '-d', unpacked]);
        const app = path.join(unpacked, 'RPGReactor');

        // No Demo: only the files the MV/MZ importer takes from it, and the editor's new projects start blank.
        assert.deepEqual(fs.readdirSync(path.join(app, 'template')), ['ImportFiles']);
        const shared = JSON.parse(fs.readFileSync(path.join(editorRoot, 'src', 'legacy', 'skeleton-shared.json'), 'utf8')).demo;
        const paths = require(path.join(app, 'src', 'legacy', 'EditorPaths.js'));
        for (const rel of shared) assert.equal(paths.skeletonFile(rel), path.join(app, 'template', 'ImportFiles', ...rel.split('/')), rel);

        // No NW.js and nothing that downloads it: the launchers start the NW.js put beside them, and say what to get.
        assert.equal(fs.readdirSync(app).some(name => name.startsWith('nwjs')), false);
        const note = fs.readFileSync(path.join(app, 'NWJS.txt'), 'utf8');
        assert.match(note, /https:\/\/dl\.nwjs\.io\/v0\.122\.0\/nwjs-v0\.122\.0-win-x64\.zip/);
        assert.match(note, /nwjs-linux/);
        for (const launcher of ['RPGReactor.sh', 'RPGReactor.bat', 'RPGReactor.command']) {
            const text = fs.readFileSync(path.join(app, launcher), 'utf8');
            assert.doesNotMatch(text, /curl|wget|Invoke-WebRequest/, `${launcher} downloads nothing`);
            assert.match(text, /NWJS\.txt has the steps/, `${launcher} says what to do without NW.js`);
        }
        const run = require('node:child_process').spawnSync('bash', [path.join(app, 'RPGReactor.sh')], { encoding: 'utf8' });
        assert.equal(run.status, 1);
        assert.match(run.stdout, /NW\.js was not found in nwjs-linux\.\nDownload NW\.js 0\.122\.0 from https:\/\/dl\.nwjs\.io\/v0\.122\.0\/nwjs-v0\.122\.0-linux-x64\.tar\.gz/);
    } finally {
        fs.rmSync(outputDir, { recursive: true, force: true });
        fs.rmSync(unpacked, { recursive: true, force: true });
    }
});

test('the Web package plays the Demo and refuses to leave it out', async () => {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-reactor-dist-web-nodemo-'));
    try {
        const logs = [];
        const result = await new Promise((resolve, reject) => {
            const worker = new Worker(path.join(editorRoot, 'build-scripts', 'dist-editor-worker.js'), { workerData: {
                appRoot: editorRoot, platforms: [], packageType: 'web', edition: 'normal', nwVersion: '0.122.0', outputDir, includeDemo: false,
            } });
            worker.on('message', message => { if (message.type === 'log') logs.push(message.message); if (message.type === 'done') resolve(message); });
            worker.on('error', reject);
        });
        assert.equal(result.success, false);
        assert.ok(logs.some(line => /cannot leave it out/.test(line)));
    } finally {
        fs.rmSync(outputDir, { recursive: true, force: true });
    }
});
