const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const { Worker } = require('node:worker_threads');

const editorRoot = path.resolve(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(editorRoot, relativePath), 'utf8');
const appVersion = JSON.parse(read('package.json')).version;

function webMenuRule(styles) {
    const match = styles.match(/html\.rr-web #html-menu-bar\s*\{([^}]*)\}/);
    assert.ok(match, 'web menu-bar rule is present');
    return match[1];
}

function runWebDistribution(outputDir) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(path.join(editorRoot, 'build-scripts', 'dist-editor-worker.js'), {
            workerData: {
                appRoot: editorRoot,
                platforms: [],
                packageType: 'web',
                edition: 'normal',
                // The pinned version: the build refuses one older than the newest ever shipped.
                nwVersion: require('../build-scripts/release-config.cjs').NW_VERSION,
                outputDir,
            }
        });
        worker.on('message', message => {
            if (message.type === 'done') resolve(message);
        });
        worker.on('error', reject);
        worker.on('exit', code => {
            if (code !== 0) reject(new Error(`distribution worker exited with code ${code}`));
        });
    });
}

test('Deploy Editor exposes a provider-neutral Web package', () => {
    const manager = read('src/DistEditorManager.js');
    const worker = read('build-scripts/dist-editor-worker.js');

    assert.match(manager, /value="web"/);
    assert.match(manager, />\$\{tt\('Web'\)\}<\/div>/);
    assert.match(worker, /packageType === 'web'/);
    assert.match(worker, /RPGReactor-v\$\{appVersion\}-web\.zip/);
    assert.match(worker, /prepareBundledStarter\(stageRoot\)/);
    assert.match(worker, /refreshStarterRuntime\(path\.join\(stageRoot, 'runtime'\)/);
    assert.match(worker, /path\.join\('template', 'Demo'\)/);
    assert.doesNotMatch(worker, /execSync\(/);
    assert.doesNotMatch(`${manager}\n${worker}`, /itch\.io|web-demo|Web Demo/i);
});

test('web distribution uses the bundled Demo, staged runtime, and current artifact checksums', async () => {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-reactor-web-editor-'));
    const staleArchive = path.join(outputDir, 'stale-from-previous-run.zip');
    fs.writeFileSync(staleArchive, 'stale');
    try {
        const result = await runWebDistribution(outputDir);
        assert.equal(result.success, true);

        const archive = path.join(outputDir, `RPGReactor-v${appVersion}-web.zip`);
        const firstHash = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
        // Every file readable by all: a web server answers 403 for one only its owner may read (0.99.8.3's MonitorArm FBX).
        const unreadable = execFileSync('zipinfo', [archive], { encoding: 'utf8', maxBuffer: 64 * 1048576 }).split('\n')
            .filter(line => /^-/.test(line) && line[7] !== 'r').map(line => line.split(/\s+/).slice(8).join(' '));
        assert.deepEqual(unreadable, [], 'files in the web zip that only their owner may read');
        const archivedManagers = execFileSync('unzip', ['-p', archive, 'project/js/reactor_managers.js']);
        assert.deepEqual(archivedManagers, fs.readFileSync(path.resolve(editorRoot, '..', 'runtime', 'reactor_managers.js')));
        const archived3D = execFileSync('unzip', ['-p', archive, 'project/js/reactor_3d.js']);
        assert.deepEqual(archived3D, fs.readFileSync(path.resolve(editorRoot, '..', 'runtime', 'reactor_3d.js')));
        const archivedThree = execFileSync(
            'unzip', ['-p', archive, 'project/js/libs/three.js'], { maxBuffer: 4 * 1024 * 1024 });
        assert.deepEqual(archivedThree, fs.readFileSync(path.resolve(editorRoot, '..', 'runtime', 'libs', 'three.js')));
        const plugins = execFileSync('unzip', ['-p', archive, 'project/js/reactor_plugins.js'], { encoding: 'utf8' });
        assert.equal(plugins, fs.readFileSync(path.resolve(
            editorRoot, '..', 'template', 'Demo', 'js', 'reactor_plugins.js'), 'utf8'));
        const metadata = JSON.parse(execFileSync('unzip', ['-p', archive, 'project/project.rpgreactor'], { encoding: 'utf8' }));
        assert.equal(metadata.name, 'Reactor One');
        // Music the Demo plays ships (its title theme); library tracks nothing plays stay out (unused-assets.cjs).
        assert.ok(execFileSync(
            'unzip',
            ['-p', archive, 'project/audio/bgm/Psychronic - Forest Trek.ogg'],
            { maxBuffer: 16 * 1024 * 1024 }
        ).length > 0);
        assert.ok(!execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
            .split('\n').includes('project/audio/bgm/Psychronic - Acoustic Circuits.ogg'), 'a track nothing plays is left out');
        // Some browser-game storefronts cap uploads at 1000 files. The
        // build never blocks on the count — it reports it and warns past
        // 1000 — while the trim keeps dead library weight out of the zip.
        const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
            .split('\n').filter(line => line && !line.endsWith('/'));
        assert.ok(entries.length > 0, 'archive is not empty');
        const workerSource = read(path.join('build-scripts', 'dist-editor-worker.js'));
        assert.match(workerSource, /outputFiles\.length > 1000/, 'over-1000 warning exists');
        assert.match(workerSource, /warn, never block/i, 'file count warns instead of blocking');
        assert.ok(entries.some(line => line === 'project/img/battlehud/Face_1.png'),
            'faces for defined actors survive the trim');
        // The runtime's interface portraits build Face_{id} names, so every Face_ picture is kept (unused-assets.cjs):
        // which numbers a built name reaches is not known before the game runs.
        assert.ok(!entries.some(line => /^project\/img\/battlehud\/[^/]+\.psd$/i.test(line)), 'working files of art programs are trimmed');
        // Tileset pictures no tileset names, and plugin files the plugin list does not name, stay out too.
        const demoRoot = path.resolve(editorRoot, '..', 'template', 'Demo');
        const tilesetNames = new Set(JSON.parse(fs.readFileSync(path.join(demoRoot, 'data', 'Tilesets.json'), 'utf8'))
            .flatMap(tileset => (tileset && tileset.tilesetNames) || []).filter(Boolean));
        const shippedTilesets = entries.filter(line => line.startsWith('project/img/tilesets/')).map(line => path.parse(line).name);
        assert.ok(shippedTilesets.length > 0 && shippedTilesets.every(name => tilesetNames.has(name)), 'only tileset pictures a tileset names ship');
        for (const name of tilesetNames) {
            if (fs.existsSync(path.join(demoRoot, 'img', 'tilesets', name + '.png'))) assert.ok(shippedTilesets.includes(name), name + ' is named by a tileset and ships');
        }
        const pluginList = fs.readFileSync(path.join(demoRoot, 'js', 'reactor_plugins.js'), 'utf8');
        const shippedPlugins = entries.filter(line => /^project\/js\/plugins\/[^/]+\.js$/.test(line)).map(line => path.parse(line).name);
        assert.ok(shippedPlugins.length > 0 && shippedPlugins.every(name => pluginList.includes('"' + name + '"')), 'only plugins the plugin list names ship, switched on or off');
        assert.ok(entries.some(line => line.startsWith('project/3d/Vehicles/kawashaki_ninja_h2/')),
            'models the maps place survive the trim, inside their folders');
        assert.ok(!entries.some(line => line.startsWith('project/3d/sas blue/')),
            'models no map places are trimmed');
        const bundleSource = execFileSync('unzip', ['-p', archive, 'web/editor.bundle.js'],
            { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        assert.ok(!bundleSource.includes('forge/CharacterGenerator/'),
            'the retired 2D Character Generator is not in the web bundle');
        assert.ok(!entries.some(line => line.includes('.rpgreactor.lock')),
            'no project lock ships');
        const notices = execFileSync('unzip', ['-p', archive, 'THIRD_PARTY_NOTICES.md'], { encoding: 'utf8' });
        assert.match(notices, /stb_vorbis Basis/);
        assert.match(notices, /Vitaly Puzrin and Andrei Tuputcyn/);
        assert.match(notices, /ALTERNATIVE B - Public Domain/);
        const webHtml = execFileSync('unzip', ['-p', archive, 'index.html'], { encoding: 'utf8' });
        const webStyles = execFileSync('unzip', ['-p', archive, 'css/styles.css'], { encoding: 'utf8' });
        assert.match(webHtml, /id="html-menu-bar"/);
        assert.match(webHtml, /id="submenu-file"/);
        assert.doesNotMatch(webHtml, /<script[^>]+three\.js/, 'three.js remains lazy in the Web editor');
        assert.match(webMenuRule(webStyles), /overflow:\s*visible/);
        assert.match(webMenuRule(webStyles), /flex-wrap:\s*wrap/);

        const sums = fs.readFileSync(path.join(outputDir, 'SHA256SUMS.txt'), 'utf8');
        assert.ok(sums.includes(path.basename(archive)));
        assert.doesNotMatch(sums, /stale-from-previous-run/);
        assert.equal(fs.existsSync(staleArchive), true, 'unrelated old output is not deleted or checksummed');

        assert.equal((await runWebDistribution(outputDir)).success, true);
        const secondHash = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
        assert.equal(secondHash, firstHash, 'web archive is reproducible from tracked staged inputs');
    } finally {
        fs.rmSync(outputDir, { recursive: true, force: true });
    }
});

test('Web package and browser host use a root-scoped saved-file overlay', () => {
    const worker = read('build-scripts/dist-editor-worker.js');
    const host = read('src/web/WebHost.js');
    const bootstrap = read('src/web/WebBootstrap.js');
    const serviceWorker = read('src/web/service-worker.js');

    assert.match(worker, /path\.join\(webRoot, 'service-worker\.js'\)/);
    assert.match(worker, /patchWebProject\(path\.join\(webRoot, 'project'\)\)/);
    assert.doesNotMatch(worker, /CharacterGenerator/, 'the 2D Character Generator was retired on 2026-11-12');
    assert.match(host, /mode: 'web'/);
    assert.match(host, /register\('service-worker\.js', \{ scope: '\.\/' \}\)/);
    assert.match(host, /openPlaytest/);
    assert.match(host, /resetProject/);
    assert.match(host, /installFileUrlBridge\(this\)/);
    assert.match(host, /new Proxy\(NativeAudio/);
    assert.match(host, /async saveFile\(/);
    assert.match(host, /async saveFiles\(/);
    assert.match(host, /showSaveFilePicker/);
    assert.match(host, /showDirectoryPicker/);
    assert.match(host, /for \(const item of written\.reverse\(\)\)/);
    assert.match(host, /The export contains duplicate target paths/);
    assert.match(host, /sameBlobBytes/);
    assert.match(host, /changed before rollback could restore it/);
    assert.match(host, /rmdirSync\(dirPath\)/);
    assert.match(host, /restoreBundledFileSync/);
    assert.match(host, /item\.snapshot = new Blob/,
        'rollback retains independent original bytes rather than invalidatable File snapshots');
    assert.match(host, /item\.handle\.isSameEntry/,
        'rollback verifies export-created directories before removing them');
    assert.match(host, /writeDirectoryFile\([\s\S]{0,160}?destination = null/,
        'directory exports write through the file handle that was just validated');
    assert.match(host, /beforeWrite\s*\n\s*\}\);/);
    assert.match(host, /rr-web-sw-reload/);
    assert.match(serviceWorker, /\/project\//);
    assert.match(serviceWorker, /indexedDB\.open\(DB_NAME, DB_VERSION\)/);
    assert.equal(host.match(/const DB_NAME = '([^']+)'/)[1], serviceWorker.match(/const DB_NAME = '([^']+)'/)[1]);

    assert.doesNotThrow(() => new Function(host));
    assert.doesNotThrow(() => new Function(bootstrap));
    assert.doesNotThrow(() => new Function(serviceWorker));
});

test('Web editor applies responsive layout without changing desktop sizing', () => {
    const host = read('src/web/WebHost.js');
    const styles = read('css/styles.css');

    assert.match(host, /document\.documentElement\.classList\.add\('rr-web'\)/);
    assert.match(host, /banner\.className = 'rr-web-save-banner'/);
    assert.match(styles, /html\.rr-web #sidebar/);
    assert.match(styles, /@media \(max-width: 900px\)/);
    assert.match(styles, /@media \(max-width: 600px\)/);
    assert.match(styles, /@media \(max-height: 650px\)/);
    assert.doesNotMatch(styles, /(?<!rr-web )#editor-ui\s*\{\s*flex-direction:\s*column/);
    const menuRule = webMenuRule(styles);
    assert.match(menuRule, /overflow:\s*visible/);
    assert.match(menuRule, /flex-wrap:\s*wrap/);
    assert.doesNotMatch(menuRule, /overflow-[xy]:/);
});

test('the web host is spared the desktop runtime-refresh probes', () => {
    // refreshReactorRuntime probes project files with synchronous reads the
    // browser host only allows for preloaded files; the web guard must come
    // BEFORE the first read, or auto-load dies uncaught on the splash.
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'ProjectManager.js'), 'utf8');
    const fn = source.slice(source.indexOf('async refreshReactorRuntime('));
    const guard = fn.indexOf("RPGReactorHost?.mode === 'web'");
    const firstRead = fn.indexOf('readFileSync');
    assert.ok(guard > 0 && firstRead > 0 && guard < firstRead,
        'web guard precedes the first synchronous read');
});

test('the web zip stays under a storefront\'s entry cap: no folder entries, no playtest leftovers, no dead icons', () => {
    const worker = fs.readFileSync(path.join(__dirname, '..', 'build-scripts', 'dist-editor-worker.js'), 'utf8');
    assert.match(worker, /createFlatZip\(webRoot, outputPath\);/, 'the web archive is written flat');
    assert.match(worker, /execFileSync\('zip', \['-qXD', destPath, '-@'\]/, 'zip -D: itch counted 88 folder entries against its 1000');
    assert.match(worker, /return files\.filter\(file => !project\(file\)\)\.concat\(files\.filter\(project\)\);/, 'the page\'s own files before the project: an Extract cut short loses project files, not css/ or libs/');
    assert.match(worker, /'--no-recursion', '-T', list\]/, 'and on Windows only the listed files');
    assert.match(worker, /if \(\/\^Test_\.\*\\\.json\$\/i\.test\(file\)\) fs\.rmSync/, 'a playtest\'s Test_ data is written afresh before each test');
    for (const name of ['icon-undo.png', 'icon-L1.png', 'icon-database.png']) {
        assert.equal(fs.existsSync(path.join(__dirname, '..', 'images', name)), false, name + ': the editor draws the SVG');
    }
});

test('a new upload is used at once by a browser that had been there: files checked with the server, dated by their commit', () => {
    const fs = require('node:fs'), path = require('node:path');
    const worker = fs.readFileSync(path.join(__dirname, '../src/web/service-worker.js'), 'utf8');
    assert.match(worker, /return fetch\(request, \{ cache: 'no-cache' \}\);/, 'the server is asked first, never the old copy');
    assert.match(worker, /if \(request\.mode === 'navigate'\) return fetch\(request\.url, \{ cache: 'no-cache'/, 'the page too');
    assert.match(worker, /url\.pathname\.startsWith\(scope\.pathname\)\) event\.respondWith\(fresh\(event\.request\)\);/, 'and the editor\'s own files, not only the project\'s');
    const dist = fs.readFileSync(path.join(__dirname, '../build-scripts/dist-editor-worker.js'), 'utf8');
    assert.match(dist, /fs\.writeFileSync\(path\.join\(webRoot, '\.htaccess'\)/, 'an Apache host sends no-cache');
    assert.match(dist, /normalizeArchiveEntries\(sourceDir, webPackageTime\(\)\);/, 'the web package is dated by its commit, not 2000-01-01');
});

test('WebHost provides fs.promises and EventPreviewModels loads 3D models without falling back to green cubes', async () => {
    const vm = require('node:vm');
    const hostSource = read('src/web/WebHost.js');
    assert.match(hostSource, /fs\.promises\s*=\s*\{/, 'WebHost defines fs.promises');
    assert.match(hostSource, /readFile:\s*\(filePath,\s*options\)\s*=>\s*fs\.readFileAsync\(filePath,\s*options\)/, 'fs.promises.readFile delegates to readFileAsync');

    // Run EventPreviewModels.templateFor against a WebHost-style fs (async-only binary reads + fs.promises)
    const epSource = read('src/utils/EventPreviewModels.js');
    assert.doesNotMatch(epSource, /\bmapEditor\?\./, 'uses mapEditor3D parameter, not undefined mapEditor');
    let renderRequested = 0;
    const files = new Map([
        ['/project/3d/Props/Crate/Crate.glb', new Uint8Array([0x67, 0x6c, 0x54, 0x46, 1, 2, 3, 4])],
        ['/project/3d/Props/Crate/model.json', JSON.stringify({ lods: ['Crate.lod1.glb'], scale: 1.5 })],
        ['/project/3d/Props/Crate/Crate.lod1.glb', new Uint8Array([0x67, 0x6c, 0x54, 0x46, 9, 9, 9, 9])]
    ]);
    const webFs = {
        existsSync: p => files.has(p),
        readFileSync: () => { throw new Error('Web project file is not preloaded for synchronous access'); },
        async readFileAsync(p, enc) {
            const val = files.get(p);
            if (!val) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
            return enc ? (typeof val === 'string' ? val : new TextDecoder().decode(val)) : val;
        },
        promises: {
            readFile(p, enc) { return webFs.readFileAsync(p, enc); }
        }
    };
    let lodAttached = 0;
    const loadedTemplate = { userData: { animated: false } };
    const sandbox = {
        window: { THREE: {}, Reactor3D: { extensionsLoaded: () => true } },
        Reactor3D: {
            readModelAsync: async () => loadedTemplate,
            readModelTransform: sc => ({ scale: sc.scale }),
            attachLodLevels: (_tpl, _k, bufs) => { lodAttached = bufs.length; }
        },
        require: mod => mod === 'fs' ? webFs : mod === 'path' ? path.posix : null,
        console,
        Promise, Map, Set, Uint8Array, Array, Object, Date, Math, JSON, Error, TextDecoder
    };
    vm.runInNewContext(epSource, sandbox);
    const tpl = await sandbox.RREventPreviewModels.templateFor(
        { path: '/project' },
        { name: 'Props/Crate', file: 'Crate', ext: '.glb' },
        { requestRender: () => { renderRequested++; } }
    );
    assert.equal(tpl, loadedTemplate, '3D model template loads in WebHost instead of returning null (green cube)');
    assert.deepEqual(tpl.userData.reactorTransform, { scale: 1.5 }, 'model.json sidecar read via fs.promises');
    // Let background LOD attach microtasks settle
    await new Promise(r => setTimeout(r, 20));
    assert.equal(lodAttached, 1, 'LOD GLB read asynchronously via fs.promises');
    assert.equal(renderRequested, 1, 'mapEditor3D.requestRender called when LOD attaches');
});
