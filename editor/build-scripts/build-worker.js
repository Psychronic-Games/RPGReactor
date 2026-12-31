/**
 * Build worker — runs in a worker_threads Worker.
 * Does NOT use nw-builder (ESM import hangs in NW.js worker threads).
 * Instead, builds manually: copy NW.js runtime + game files + rename.
 */
const { workerData, parentPort, threadId } = require('worker_threads');
const fs = require('fs');
const path = require('path');
// Asked for by name: an NW.js worker thread has no global `URL` (a runtime download that was redirected threw on it).
const { URL } = require('url');
const os = require('os');
const https = require('https');
const iconHelpers = require('./icon-helpers');
const nwRuntime = require('./nw-runtime-utils');
const nwCodec = require('./nw-codec-utils');
const webFileIndex = require('./web-file-index.cjs');
const webPack = require('./web-pack.cjs');
const assetOptimizer = require('./asset-optimizer');
const appImage = require('./appimage-utils');
const nativeDownload = require('./native-download');
const gameIdentity = require('./game-identity');
const assetEncryption = require('./asset-encryption');
const vaultEncryption = require('./vault-encryption');
const unusedAssets = require('./unused-assets.cjs');
const { phrase, isPhrase, render, pick } = require('./build-phrases.cjs');

// ── Logging ──────────────────────────────────────────────────────────
const onlineDeploy = require('./online-deploy.cjs');
const onlineSync = require('./online-sync.cjs');
const webRemote = require('./web-remote.cjs');

/** The runtime revision of a staged game, for the server's own record. */
function runtimeRevision(root) {
    try {
        return /RPG_REACTOR_RUNTIME_REVISION = "([^"]+)"/.exec(fs.readFileSync(path.join(root, 'js', 'reactor_main.js'), 'utf8'))?.[1] || '';
    } catch {
        return '';
    }
}

// A line is plain text (data alone: a path, a URL) or a phrase the editor translates (build-phrases.cjs).
// `message` and `status` are always the English; `phrase` and `statusPhrase` go with them when there is one.
// The level helpers also take (english, phrase), the way the modules' callbacks hand a line on.
function log(msg, color)  {
    const line = { type: 'log', message: render(msg), color: color || '#cccccc' };
    if (isPhrase(msg)) line.phrase = msg;
    parentPort.postMessage(line);
}
function logInfo(msg, carried)  { log(pick(msg, carried), '#cccccc'); }
function logGood(msg, carried)  { log(pick(msg, carried), '#00ff00'); }
function logWarn(msg, carried)  { log(pick(msg, carried), '#ffaa00'); }
function logError(msg, carried) { log(pick(msg, carried), '#ff6b6b'); }
function logDim(msg, carried)   { log(pick(msg, carried), '#999');    }
function logBlue(msg, carried)  { log(pick(msg, carried), '#007acc'); }

function progress(percent, status) {
    const update = { type: 'progress', percent, status: status == null ? status : render(status) };
    if (isPhrase(status)) update.statusPhrase = status;
    parentPort.postMessage(update);
}

/** A setting's state word in a log line, itself a phrase. */
const enabledWord = on => phrase(on ? 'enabled' : 'disabled');
const onWord = on => phrase(on ? 'on' : 'off');

function reportDownloadProgress(destPath, downloaded, total, state, attempt) {
    parentPort.postMessage({
        type: 'download-progress',
        id: destPath,
        label: path.basename(destPath),
        downloaded,
        total,
        state,
        attempt,
        maxAttempts: DOWNLOAD_MAX_ATTEMPTS,
    });
}

// ── Config from main thread ─────────────────────────────────────────
const {
    projectPath,
    projectName,
    platforms,
    outputDir,
    nwVersion: requestedNwVersion,
    nwVersionPolicy = 'exact',
    editorNwVersion = requestedNwVersion,
    runtimeSource,   // 'bundled' or 'download'
    appRoot,         // editor app root for cache directory
    editorExecPath,
    includeProprietaryCodecs = false,
    runtimeLocales = null,
    assetOptimization = { png: false, ogg: false, oggQuality: 5 },
    assetEncryption: encryption = { images: false, audio: false, files: false, keyText: '' },
    createLinuxAppImage = false,
    packWebFiles = false,   // a Web build's files go into a few archives (web-pack.cjs)
    webRemoteUrl = '',      // a Web build that is one page showing the game from this address (web-remote.cjs)
    online = null,          // Build › Online Server: { folder, address }
    unusedFiles = 'off',    // leave out files nothing uses: 'off' or 'all' (unused-assets.cjs)
    appImageToolPath,
    appImageRuntimePath,
    releaseBuild = false,
    releaseHashManifestPath,
} = workerData;
let nwVersion = requestedNwVersion;
let nwVersionResolved = false;

// Bundled NW.js directories (ship with RPG Reactor, include proprietary codecs)
const bundledDirs = {
    linux: [path.join(appRoot, 'nwjs-linux'), path.join(appRoot, '..', 'nwjs-linux')].find(candidate => fs.existsSync(candidate)),
    win:   [path.join(appRoot, 'nwjs-win'), path.join(appRoot, '..', 'nwjs-win')].find(candidate => fs.existsSync(candidate)),
    osx:   [path.join(appRoot, 'nwjs-mac'), path.join(appRoot, '..', 'nwjs-mac')].find(candidate => fs.existsSync(candidate)),
};

const cacheCandidates = nwRuntime.cacheDirectories(appRoot);
const codecCacheCandidates = nwCodec.cacheDirectories(appRoot);
let releaseHashManifest = null;

function getReleaseHashManifest(required = false) {
    if (!releaseBuild && !required) return null;
    if (!releaseHashManifest) {
        const manifestPath = releaseHashManifestPath || process.env.RPG_REACTOR_RELEASE_HASH_MANIFEST ||
            path.join(appRoot, 'build-scripts', 'release-hashes.json');
        releaseHashManifest = nwRuntime.loadReleaseHashManifest(manifestPath);
    }
    return releaseHashManifest;
}

function bundledRuntimeVersion(platform, bundledDir, packagedDir) {
    if (packagedDir) return nwRuntime.normalizeVersion(editorNwVersion);
    if (!bundledDir) return null;
    try {
        const marker = JSON.parse(fs.readFileSync(path.join(bundledDir, '.rpg-reactor-nw-runtime.json'), 'utf8'));
        if (marker.platform === platform && marker.arch === 'x64') return nwRuntime.normalizeVersion(marker.version);
    } catch {}
    const hostPlatform = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'osx' : 'linux';
    return platform === hostPlatform ? nwRuntime.normalizeVersion(editorNwVersion) : null;
}

// ── Exclusions for staging ──────────────────────────────────────────
const EXCLUDED = new Set([
    'reactor-builder', // a playtest's copy of the Forge; a game that builds characters is given a fresh one
    'Backup',
    'BACKUP',
    'backup',
    'Screenshots',
    'save',
    'project.rpgreactor',
    'game.rmmzproject',
    'Game.rpgproject',
    'game.rpgproject',
    path.join('js', 'REACTOR_CORE_DUMP_MIDDEV'),
    path.join('js', 'RMMZ_Corescript'),
    path.join('data', 'Database.names.json'),
    path.join('data', 'Database.folders.json'),
    path.join('data', 'nul'),
    // The editor's own files: the open project's lock, and what an import of an older
    // engine's game leaves for its author (the report and the original scripts).
    '.rpgreactor.lock',
    'import-report.json',
    path.join('legacy', 'Scripts'),
    // Plugins' TypeScript, its settings and the runtime's types (PluginTypes.js): the game loads the JavaScript built from them.
    'ts',
    'tsconfig.json',
    path.join('js', 'types'),
    // The Forge tools' own project data (generator settings, character part sources): the game never reads it.
    'forge',
    // Unused files: the project's Always include list and what its playtests loaded (unused-assets.cjs).
    'deploy.rpgreactor.json',
    'asset-usage.rpgreactor.json',
]);

// Battle Test writes a full Test_-prefixed copy of every database file into
// data/ and never removes it. Those files are regenerated on the next battle
// test and are never read outside btest mode, so shipping them only bloats the
// release (13-15 MB on a mature project) and leaks the developer's test party.
// A project kept under version control, or opened in an IDE, holds these: none is the game's, and `.git` in a web
// or server build put the project's whole history (and, with encryption on, its plain originals) up for download.
const NEVER_SHIPPED = new Set(['.git', '.svn', '.hg', '.vscode', '.idea', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
function isStagingExcluded(relPath) {
    if (EXCLUDED.has(relPath)) return true;
    const parts = relPath.split(path.sep);
    // The editor's own plugins for this project (EditorPlugins.js), beside the game's in js/: never part of the game.
    if (parts[0] === 'js' && (parts[1] === 'editor-plugins' || parts[1] === 'reactor_editor_plugins.js')) return true;
    // A 2D structure's phantom map draws its other layers into pictures of its own while it is open: never the game's.
    if (parts[0] === 'img' && parts[1] === 'parallaxes' && parts[2] === 'structures' && parts[3] === '_workshop') return true;
    if (NEVER_SHIPPED.has(parts[0]) || NEVER_SHIPPED.has(parts[parts.length - 1])) return true;
    // The editor's own half-written files (a save or import interrupted).
    if (/\.tmp-rr-|\.partial-/.test(parts[parts.length - 1])) return true;
    if (/^rpgmaker-runtime-backup(-\d+)?\.zip$/.test(relPath)) return true;
    // The Character Generator's recipe beside each sheet it saved: the editor's, not the game's.
    if (relPath.startsWith('img' + path.sep) && /\.character\.json$/i.test(relPath)) return true;
    return relPath === path.join('data', path.basename(relPath))
        && /^Test_.*\.json$/.test(path.basename(relPath));
}

/** The files left out, each with its size and why, beside the builds (never inside one). */
function writeUnusedReport(analysis, folderName) {
    const lines = [`Unused files left out of ${folderName}: ${analysis.unused.length} (${(analysis.unusedBytes / 1048576).toFixed(1)} MB).`,
        'Add a line to Deployment > Unused Files > Always include to ship one anyway.', ''];
    for (const file of analysis.unused) lines.push(`${file.path}\t${(file.size / 1024).toFixed(0)} KB\t${file.reason}`);
    try {
        fs.mkdirSync(outputDir, { recursive: true });
        const report = path.join(outputDir, `${folderName}-unused-files.txt`);
        fs.writeFileSync(report, lines.join('\n') + '\n');
        logInfo(phrase('The list of files left out: {path}', { path: report }));
    } catch (error) {
        logWarn(phrase('Could not write the list of unused files: {error}', { error: error.message }));
    }
}

function copyDirFiltered(src, dest, relBase) {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(src, { withFileTypes: true });
    for (const entry of entries) {
        const relPath = path.join(relBase, entry.name);
        if (isStagingExcluded(relPath)) {
            logDim(phrase('  [skip] {path}', { path: relPath }));
            continue;
        }
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDirFiltered(srcPath, destPath, relPath);
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

/**
 * Plugins the Demo ships (and every project made from it inherits) that reach for Node while the
 * page loads, which stops a browser build at boot. The web copy gets the same fallback the web
 * editor's own bundle applies (dist-editor-worker.js patchWebProject); the project is not touched.
 * Returns the plugins it changed.
 */
function applyBrowserFallbacks(webRoot) {
    const changed = [];
    const pluginPath = path.join(webRoot, 'js', 'plugins', 'PSYCHRONIC_MegaSkillTreesMZ.js');
    if (fs.existsSync(pluginPath)) {
        const source = fs.readFileSync(pluginPath, 'utf8');
        const marker = '    function loadSkillTreesData() {\n';
        const guard = "        if (typeof require !== 'function') {";
        if (source.includes(marker) && !source.includes(marker + guard)) {
            fs.writeFileSync(pluginPath, source.replace(marker, [
                marker.trimEnd(),
                guard,
                '            skillTreesData = [];',
                '            return;',
                '        }',
            ].join('\n') + '\n'));
            changed.push('PSYCHRONIC_MegaSkillTreesMZ');
        }
    }
    return changed;
}

function copyDirRecursive(src, dest) {
    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(src, { withFileTypes: true });
    for (const entry of entries) {
        const s = path.join(src, entry.name);
        const d = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDirRecursive(s, d);
        } else if (entry.isSymbolicLink()) {
            fs.symlinkSync(fs.readlinkSync(s), d);
        } else {
            fs.copyFileSync(s, d);
        }
    }
}

/**
 * A desktop game whose project uses Steam (data/ReactorSteam.json: enabled, an App ID) gets steamworks.js in its
 * package: the module and the one system's native files, from the editor's own node_modules. Answers
 * { appId } when it was added, else null. runtime/reactor_steam.js loads it.
 */
function steamworksForGame(gameRoot, appDest, nwPlatform) {
    let settings = null;
    try { settings = JSON.parse(fs.readFileSync(path.join(gameRoot, 'data', 'ReactorSteam.json'), 'utf8')); } catch { return null; }
    const appId = Math.floor(Number(settings && settings.appId));
    if (!settings || settings.enabled !== true || !(appId > 0)) return null;
    let source = null;
    for (const root of [path.join(__dirname, '..'), path.join(__dirname, '..', '..')]) {
        const dir = path.join(root, 'node_modules', 'steamworks.js');
        if (fs.existsSync(path.join(dir, 'package.json'))) { source = dir; break; }
    }
    if (!source) throw new Error('This game uses Steam (Database > Steam), but the editor has no steamworks.js to put in it.');
    const system = { win: 'win64', linux: 'linux64', osx: 'osx' }[nwPlatform];
    if (!system) return null;
    const dest = path.join(appDest, 'node_modules', 'steamworks.js');
    fs.mkdirSync(path.join(dest, 'dist'), { recursive: true });
    for (const file of ['index.js', 'package.json', 'LICENSE', 'README.md']) {
        if (fs.existsSync(path.join(source, file))) fs.copyFileSync(path.join(source, file), path.join(dest, file));
    }
    copyDirRecursive(path.join(source, 'dist', system), path.join(dest, 'dist', system));
    fs.rmSync(path.join(dest, 'dist', system, 'steam_api64.lib'), { force: true });
    // The npm Windows addon stops NW.js the moment it loads; ours finds Node-API in node.dll (build-scripts/steamworks-nw).
    if (system === 'win64') fs.copyFileSync(path.join(__dirname, 'steamworks-nw', 'steamworksjs.win32-x64-msvc.node'), path.join(dest, 'dist', system, 'steamworksjs.win32-x64-msvc.node'));
    return { appId };
}

function validateProjectRuntime(root) {
    const required = [
        'reactor_main.js', 'reactor_json.js', 'reactor_core.js', 'reactor_core_display.js', 'reactor_core_io.js', 'reactor_target_flash.js', 'reactor_features.js', 'reactor_3d.js', 'reactor_3d_lighting.js', 'reactor_3d_models.js', 'reactor_3d_effects.js', 'reactor_3d_world.js', 'reactor_3d_speech.js', 'reactor_3d_foliage.js', 'reactor_3d_doors.js', 'reactor_3d_surround.js', 'reactor_3d_vehicles.js', 'reactor_3d_rider.js', 'reactor_3d_particles.js', 'reactor_3d_webgpu.js', 'reactor_managers.js', 'reactor_text.js',
        'reactor_objects.js', 'reactor_objects_actions.js', 'reactor_objects_battlers.js', 'reactor_objects_map.js', 'reactor_objects_interpreter.js', 'reactor_objects_followers.js', 'reactor_objects_legacy.js',
        'reactor_hdr_overlay.js', 'reactor_scenes.js', 'reactor_sprites.js', 'reactor_picture_extensions.js', 'reactor_screen_fx.js',
        'reactor_media_surfaces.js', 'reactor_quests.js', 'reactor_steam.js', 'reactor_image_layers.js', 'reactor_controls.js', 'reactor_physics.js', 'reactor_rig_motions.js',
            'reactor_battle_data.js', 'reactor_battle_room.js', 'reactor_battle_presentation.js', 'reactor_battle_events.js', 'reactor_enemy_foresight.js', 'reactor_hit_animations.js', 'reactor_hit_frames.js', 'reactor_fight_look.js', 'reactor_fight.js', 'reactor_fight_flow.js', 'reactor_fight_tactical.js', 'reactor_fight_stage.js', 'reactor_fight_camera.js', 'reactor_fight_action.js', 'reactor_fight_menu.js', 'reactor_fight_classic.js', 'reactor_speaker_face.js', 'reactor_character_creator.js', 'reactor_online.js', 'reactor_online_ui.js', 'reactor_online_voice.js', 'reactor_online_party.js', 'reactor_online_battle.js', 'reactor_online_classic.js', 'reactor_online_action.js', 'reactor_vehicles.js', 'reactor_vehicles_drive.js', 'reactor_vehicles_feel.js', 'reactor_vehicles_mount.js', 'reactor_vehicles_combat.js',
        'reactor_windows.js', 'reactor_ui_victory.js', 'reactor_ui_fight.js', 'reactor_ui_action.js', 'reactor_ui.js', 'reactor_mv_compat.js', 'reactor_plugins.js',
        path.join('libs', 'pixi.js'), path.join('libs', 'pixi_compat.js'),
        path.join('libs', 'pako.min.js'), path.join('libs', 'lz-string.js'), path.join('libs', 'localforage.min.js'),
        path.join('libs', 'effekseer.min.js'), path.join('libs', 'effekseer.wasm'),
        path.join('libs', 'vorbisdecoder.js'),
    ];
    const jsRoot = path.join(root, 'js');
    // What index.html boots is the ground truth: imported RPG Maker projects
    // ship their own corescript and need none of the Reactor files.
    let usesReactorRuntime = null;
    try {
        usesReactorRuntime = /js\/reactor_main\.js/.test(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
    } catch {}
    if (usesReactorRuntime === null) {
        const metadataPath = path.join(root, 'project.rpgreactor');
        let metadataRequiresReactor = false;
        if (fs.existsSync(metadataPath)) {
            try {
                metadataRequiresReactor = JSON.parse(fs.readFileSync(metadataPath, 'utf8')).imported !== true;
            } catch {
                metadataRequiresReactor = true;
            }
        }
        usesReactorRuntime = metadataRequiresReactor
            || required.some(file => file !== 'reactor_main.js' && fs.existsSync(path.join(jsRoot, file)));
    }
    if (!usesReactorRuntime) return false;
    const missing = required.filter(file => !fs.existsSync(path.join(jsRoot, file)));
    if (missing.length) {
        throw new Error(`Project runtime is incomplete: missing ${missing.map(file => path.join('js', file)).join(', ')}. `
            + 'Use "Install Reactor Runtime" in the editor\'s Build menu to copy the engine runtime into the project.');
    }
    return true;
}

function slugifyPackageName(value) {
    const slug = String(value || 'game')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug || 'game';
}

function normalizeStagedPackage(stagingDir, gameTitle, bundledNwVersion) {
    const stagedPackagePath = path.join(stagingDir, 'package.json');
    if (!fs.existsSync(stagedPackagePath)) return;

    const stagedPackage = JSON.parse(fs.readFileSync(stagedPackagePath, 'utf8'));
    const titleSlug = slugifyPackageName(gameTitle);
    const currentName = slugifyPackageName(stagedPackage.name);
    const baseName = currentName === 'rmmz-game'
        ? `rpg-reactor-${titleSlug}`
        : currentName;
    // NW.js keys the Chromium profile on this name, and Chromium never
    // migrates a profile backwards: a game update shipping an older runtime
    // than the player has already run dies on a fatal CHECK during profile
    // init - exit 0, no window. Scope the profile to the bundled runtime so
    // every runtime change starts a fresh, compatible profile. Desktop
    // saves and config are files in the game folder; players lose nothing.
    const profileKey = 'nw' + String(bundledNwVersion || '').split('.').slice(0, 2).join('');
    stagedPackage.name = profileKey === 'nw' ? baseName : `${baseName}-${profileKey}`;

    fs.writeFileSync(stagedPackagePath, JSON.stringify(stagedPackage, null, 2));
}

// ── Download helper ─────────────────────────────────────────────────
const DOWNLOAD_IDLE_TIMEOUT_MS = 180000;
const DOWNLOAD_MAX_ATTEMPTS = 3;

function downloadFile(url, destPath, progressBase, progressSpan, reportProgress = true, requestOptions = {}) {
    if (nativeDownload.isAvailable()) {
        logDim(phrase('  Using native curl download transport.'));
        return nativeDownload.download({
            url,
            destPath,
            headers: requestOptions.headers,
            idleTimeoutMs: DOWNLOAD_IDLE_TIMEOUT_MS,
            maxAttempts: DOWNLOAD_MAX_ATTEMPTS,
            onTelemetry: update => reportDownloadProgress(
                destPath, update.downloaded, update.total, update.state, update.attempt),
            onRetry: (error, attempt, maxAttempts) => {
                logWarn(phrase('  Download interrupted ({error}). Retrying {attempt}/{max}...', { error: error.message, attempt, max: maxAttempts }));
                progress(progressBase, phrase('Download retry {attempt}/{max}...', { attempt, max: maxAttempts }));
            },
        });
    }
    return new Promise((resolve, reject) => {
        const attemptDownload = (attempt) => {
            let settled = false;
            let partPath = null;
            let file = null;
            let downloaded = 0;
            let total = 0;
            let lastReportAt = 0;
            reportDownloadProgress(destPath, 0, 0, attempt === 1 ? 'starting' : 'retrying', attempt);

            const fail = (error) => {
                if (settled) return;
                settled = true;
                if (file) file.destroy();
                if (partPath) {
                    try { fs.rmSync(partPath, { force: true }); } catch {}
                }
                if (attempt < DOWNLOAD_MAX_ATTEMPTS) {
                    reportDownloadProgress(destPath, downloaded, total, 'retrying', attempt + 1);
                    logWarn(phrase('  Download interrupted ({error}). Retrying {attempt}/{max}...', { error: error.message, attempt: attempt + 1, max: DOWNLOAD_MAX_ATTEMPTS }));
                    progress(progressBase, phrase('Download retry {attempt}/{max}...', { attempt: attempt + 1, max: DOWNLOAD_MAX_ATTEMPTS }));
                    setTimeout(() => attemptDownload(attempt + 1), attempt * 1000);
                } else {
                    reportDownloadProgress(destPath, downloaded, total, 'failed', attempt);
                    reject(error);
                }
            };

            const doGet = (target, redirects = 0) => {
                if (redirects > 10) {
                    fail(new Error(`Too many redirects downloading ${url}`));
                    return;
                }
                const req = https.get(target, requestOptions, (res) => {
                    if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
                        const location = res.headers.location;
                        res.resume();
                        if (!location) {
                            fail(new Error(`Redirect without a location downloading ${target}`));
                            return;
                        }
                        doGet(new URL(location, target).toString(), redirects + 1);
                        return;
                    }
                    if (res.statusCode !== 200) {
                        res.resume();
                        fail(new Error(`HTTP ${res.statusCode} for ${target}`));
                        return;
                    }
                    total = parseInt(res.headers['content-length'], 10) || 0;
                    let lastPct = -1;
                    res.on('data', (chunk) => {
                        downloaded += chunk.length;
                        const now = Date.now();
                        if (now - lastReportAt >= 100 || (total > 0 && downloaded >= total)) {
                            reportDownloadProgress(destPath, downloaded, total, 'downloading', attempt);
                            lastReportAt = now;
                        }
                        if (reportProgress && total > 0) {
                            const pct = Math.floor((downloaded / total) * 100);
                            if (pct !== lastPct && pct % 5 === 0) {
                                logDim(`  ${pct}% (${(downloaded / 1048576).toFixed(1)} MB)`);
                                progress(
                                    Math.round(progressBase + (pct / 100) * progressSpan),
                                    phrase('Downloading... {percent}%', { percent: pct })
                                );
                                lastPct = pct;
                            }
                        }
                    });
                    partPath = `${destPath}.${process.pid}.${threadId}.${Date.now()}.part`;
                    file = fs.createWriteStream(partPath);
                    res.on('error', fail);
                    res.pipe(file);
                    file.on('finish', () => file.close(() => {
                        if (settled) return;
                        try {
                            fs.renameSync(partPath, destPath);
                            settled = true;
                            reportDownloadProgress(destPath, downloaded, total || downloaded, 'complete', attempt);
                            resolve();
                        } catch (error) {
                            fail(error);
                        }
                    }));
                    file.on('error', fail);
                });
                req.on('error', fail);
                req.setTimeout(DOWNLOAD_IDLE_TIMEOUT_MS, () => {
                    req.destroy(new Error(`Download stalled for ${DOWNLOAD_IDLE_TIMEOUT_MS / 1000} seconds: ${target}`));
                });
            };
            doGet(url);
        };
        attemptDownload(1);
    });
}

function fetchJson(url) {
    return new Promise((resolve, reject) => {
        const request = (target) => {
            const headers = { 'User-Agent': 'RPG-Reactor', Accept: 'application/vnd.github+json, application/json' };
            const isGithubApi = new URL(target).hostname === 'api.github.com';
            const githubToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
            if (isGithubApi && githubToken) headers.Authorization = `Bearer ${githubToken}`;
            const req = https.get(target, { headers }, (res) => {
            if (res.statusCode === 301 || res.statusCode === 302) {
                const redirect = new URL(res.headers.location, target).toString();
                res.resume();
                request(redirect);
                return;
            }
            if (res.statusCode !== 200) {
                const rateLimited = isGithubApi && !githubToken && (res.statusCode === 403 || res.statusCode === 429);
                reject(new Error(`HTTP ${res.statusCode} for ${target}${rateLimited
                    ? ' (unauthenticated GitHub API rate limit — set GITHUB_TOKEN to raise it)' : ''}`));
                res.resume();
                return;
            }
            let body = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => {
                try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
            });
            }).on('error', reject);
            req.setTimeout(30000, () => req.destroy(new Error(`Timed out requesting ${target}`)));
        };
        request(url);
    });
}

async function ensureNwVersion() {
    if (nwVersionResolved) return nwVersion;
    nwVersion = await nwRuntime.resolveVersion({
        policy: nwVersionPolicy,
        exactVersion: requestedNwVersion,
        editorVersion: editorNwVersion,
        cacheDirectories: cacheCandidates,
        fetchManifest: fetchJson,
        onWarning: logWarn,
    });
    nwVersionResolved = true;
    logInfo(phrase('Resolved NW.js version: {version}', { version: nwVersion }));
    return nwVersion;
}

/**
 * Where a build stages its copy of the project and unpacks NW.js: beside its output, not the system's temp folder,
 * which on many Linux systems is memory (a large game's whole copy held in RAM), and where a cancelled build's copy
 * stayed until a restart. Cleared when a build starts (one build runs at a time) and by each build's own cleanup. An
 * output folder inside the project keeps the system's temp folder: the project is copied, and must not copy its own
 * staging (audit, 2026-12-06).
 */
let workRoot = null;
function buildWorkRoot() {
    if (workRoot) return workRoot;
    const out = path.resolve(outputDir), project = path.resolve(projectPath);
    const inside = out === project || out.startsWith(project + path.sep);
    if (inside) return (workRoot = os.tmpdir());
    workRoot = path.join(out, '.rpgreactor-build');
    try { fs.rmSync(workRoot, { recursive: true, force: true }); } catch {}
    fs.mkdirSync(workRoot, { recursive: true });
    return workRoot;
}
function removeBuildWorkRoot() {
    if (workRoot && workRoot !== os.tmpdir()) { try { fs.rmSync(workRoot, { recursive: true, force: true }); } catch {} }
}

async function installProprietaryCodec(platform, runtimeRoot, runtimeVersion, progressBase, progressSpan) {
    logInfo(phrase('Installing third-party FFmpeg codec for NW.js {version} ({platform}-x64)...', { version: runtimeVersion, platform }));
    const acquired = await nwCodec.acquireArchive({
        version: runtimeVersion,
        platform,
        arch: 'x64',
        cacheDirectories: codecCacheCandidates,
        download: (url, destination) => downloadFile(url, destination, progressBase, progressSpan),
        onWarning: logWarn,
        releaseBuild: true,
        hashManifest: getReleaseHashManifest(true),
    });
    const temp = path.join(buildWorkRoot(), `rpgreactor-codec-${process.pid}-${threadId}-${Date.now()}`);
    try {
        const binary = nwCodec.extractBinary(acquired.archivePath, platform, temp, acquired.expectedHash);
        const destination = nwCodec.installBinary(binary, runtimeRoot, platform, acquired);
        logGood(phrase('Proprietary codec installed: {path}', { path: destination }));
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

// ── Main build ──────────────────────────────────────────────────────
(async () => {
    logBlue('========================================');
    logBlue(phrase('RPG Reactor — Game Build'));
    logBlue('========================================');
    progress(0, phrase('Starting build...'));

    // Read game package.json
    const pkgPath = path.join(projectPath, 'package.json');
    if (!fs.existsSync(pkgPath)) {
        throw new Error('No package.json found in project directory.');
    }
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

    // Read System.json for game title (used for output folder name)
    let gameTitle = 'Game';
    const systemPath = path.join(projectPath, 'data', 'System.json');
    if (fs.existsSync(systemPath)) {
        try {
            const system = JSON.parse(fs.readFileSync(systemPath, 'utf8'));
            if (system.gameTitle) {
                gameTitle = system.gameTitle;
            }
        } catch (e) {
            logWarn(phrase('Could not read System.json gameTitle, using "{title}"', { title: gameTitle }));
        }
    }
    const safeFolderName = gameTitle.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '').trim() || 'Game';

    logInfo(phrase('Game title: {title}', { title: gameTitle }));
    logInfo(phrase('Project: {path}', { path: projectPath }));
    logInfo(phrase('Platform(s): {platforms}', { platforms: platforms.join(', ') }));
    logInfo(phrase('Output: {path}', { path: outputDir }));
    logInfo(nwVersionPolicy === 'exact'
        ? phrase('NW.js version policy: {policy} ({version})', { policy: nwVersionPolicy, version: requestedNwVersion })
        : phrase('NW.js version policy: {policy}', { policy: nwVersionPolicy }));
    logInfo(phrase('Runtime source: {source}', { source: runtimeSource }));
    logInfo(phrase('Third-party proprietary codec: {state}', { state: enabledWord(includeProprietaryCodecs) }));
    logInfo(phrase('NW.js runtime locales: {locales}', { locales: runtimeLocales ? runtimeLocales.join(', ') : phrase('all') }));
    logInfo(phrase('Asset optimization: PNG {png}, audio {audio}', {
        png: enabledWord(assetOptimization.png),
        audio: assetOptimization.audio ? phrase('quality {quality}', { quality: assetOptimization.audioQuality }) : enabledWord(false),
    }));
    logInfo(phrase('Linux AppImage: {state}', { state: enabledWord(createLinuxAppImage) }));
    logInfo(phrase('Encryption: images {images}, audio {audio}', { images: onWord(encryption.images), audio: onWord(encryption.audio) }));
    logInfo(phrase('Encryption: data, 3D models and effects {state}', { state: onWord(encryption.files) }));
    logInfo(phrase('Unused files: {state}', { state: phrase(unusedFiles === 'all' ? 'left out of every build' : 'shipped') }));
    logInfo('');

    if (createLinuxAppImage && (!platforms.includes('linux') || !appImage.supportsHost())) {
        throw new Error('Linux AppImage requires Linux output on a Linux x86_64 build host.');
    }

    // ── Progress math ────────────────────────────────────────────────
    // Steps: staging (10%) + per-platform (remaining 90% split evenly)
    const platformShare = 90 / platforms.length;

    // ── Stage project files ─────────────────────────────────────────
    const stagingNonce = `${process.pid}-${threadId}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const stagingDir = path.join(buildWorkRoot(), `rpgreactor-build-${stagingNonce}`);
    try {
    logInfo(phrase('Staging game files...'));
    progress(2, phrase('Staging game files...'));
    validateProjectRuntime(projectPath);
    copyDirFiltered(projectPath, stagingDir, '');
    // Worked out once from the project itself; each build that leaves them out removes the same files.
    const unusedAnalysis = unusedFiles === 'all' ? unusedAssets.analyze(projectPath) : null;
    if (unusedAnalysis) {
        logInfo(unusedAssets.describePhrase(unusedAnalysis));
        writeUnusedReport(unusedAnalysis, safeFolderName);
        // Before optimization and encryption, which then only work on what ships.
        logGood(phrase('Left out {count} unused files.', { count: unusedAssets.prune(stagingDir, unusedAnalysis) }));
    }
    await ensureNwVersion();
    normalizeStagedPackage(stagingDir, gameTitle, nwVersion);
    if (assetOptimization.png || assetOptimization.audio) {
        logInfo(phrase('Optimizing staged assets...'));
        progress(6, phrase('Optimizing staged assets...'));
        const summary = await assetOptimizer.optimizeStagedAssets(stagingDir, assetOptimization, {
            appRoot,
            download: (url, destination, detail) => downloadFile(url, destination, 6, 2, detail.reportProgress),
            onWarning: logWarn,
            onStatus: logInfo,
            onFile: (type, filePath, index, total) => {
                const relativePath = path.relative(stagingDir, filePath);
                logDim(`  [${type} ${index}/${total}] ${relativePath}`);
                progress(8, `${type} ${index}/${total}: ${path.basename(filePath)}`);
            },
            onProgress: (type, completed, total) => {
                if (!total) return;
                const percent = Math.round((completed / total) * 100);
                progress(8 + Math.round((completed / total) * 2), type === 'Audio'
                    ? phrase('Audio optimization {percent}%', { percent })
                    : phrase('{type} optimization {percent}%', { type, percent }));
            },
        });
        const saved = Math.max(0, summary.before - summary.after);
        const optimized = { png: summary.png, audio: summary.audio, converted: summary.converted, mb: (saved / 1024 / 1024).toFixed(2) };
        logGood(summary.converted
            ? phrase('Asset optimization complete: {png} PNG, {audio} audio updated ({converted} converted to OGG); {mb} MiB saved.', optimized)
            : phrase('Asset optimization complete: {png} PNG, {audio} audio updated; {mb} MiB saved.', optimized));
    }
    if (online) logInfo(phrase('Online: this game connects to {url}', { url: onlineDeploy.stampOnlineClient(stagingDir, online.address, online.settings, online.characters).url }));
    // After optimization, which reads the plain files.
    if (encryption.images || encryption.audio) {
        logInfo(phrase('Encrypting assets...'));
        progress(9, phrase('Encrypting assets...'));
        const encrypted = assetEncryption.encryptStagedAssets(stagingDir, {
            images: !!encryption.images, audio: !!encryption.audio, keyText: encryption.keyText || '', gameTitle,
        }, (kind, filePath, index, total) => {
            if (index === total || index % 200 === 0) {
                progress(9, kind === 'images' ? phrase('Encrypting images {index}/{total}', { index, total })
                    : kind === 'audio' ? phrase('Encrypting audio {index}/{total}', { index, total })
                        : phrase('Encrypting {kind} {index}/{total}', { kind, index, total }));
            }
        });
        logGood(phrase('Encrypted {images} image and {audio} audio files (key in data/System.json).', { images: encrypted.images, audio: encrypted.audio }));
    }
    if (onlineDeploy.stageCharacterBuilder(stagingDir, appRoot)) logInfo(phrase('Character Creation: the Forge ships with this game.'));
    logGood(phrase('Staging complete.'));
    progress(10, phrase('Staging complete'));
    logInfo('');

    // Ensure output exists. NW.js caches are created lazily for desktop misses.
    fs.mkdirSync(outputDir, { recursive: true });

        // An Online Server reads the game's data itself, so it is written before the shared copy is encrypted.
        const buildOrder = encryption.files ? [...platforms].sort((a, b) => (b === 'online') - (a === 'online')) : platforms;
        let filesEncrypted = false;
        for (let i = 0; i < buildOrder.length; i++) {
            const platform = buildOrder[i];
            if (encryption.files && platform === 'online') logWarn(phrase('Data, 3D models and effects are not encrypted on an Online Server.'));
            if (encryption.files && platform !== 'online' && !filesEncrypted) {
                filesEncrypted = true;
                logInfo(phrase('Encrypting data, 3D models and effects...'));
                const system = JSON.parse(fs.readFileSync(path.join(stagingDir, 'data', 'System.json'), 'utf8'));
                const count = vaultEncryption.encryptStagedFiles(stagingDir, assetEncryption.resolveKey({ keyText: encryption.keyText, system, gameTitle }));
                logGood(phrase('Encrypted {count} data, 3D model and effect files.', { count }));
            }
            const nwPlatform = platform === 'mac' ? 'osx' : platform;
            const browserGame = platform === 'web' || platform === 'online';
            const label = phrase(platform === 'online' ? 'Online Server' : platform === 'mac' ? 'macOS' : platform === 'win' ? 'Windows' : platform === 'web' ? 'Web (HTML5)' : 'Linux');

            // Progress offsets for this platform
            const pBase = 10 + i * platformShare;
            const pRuntime = pBase;                          // 0-60% of platform share
            const pCopy = pBase + platformShare * 0.6;       // 60-85% of platform share
            const pRename = pBase + platformShare * 0.85;    // 85-100% of platform share

            logBlue(phrase('--- Building for {platform} ---', { platform: label }));
            logInfo('');
            progress(Math.round(pBase), phrase('Building for {platform}...', { platform: label }));

            // Web builds use a different output folder name
            const platformOutDir = platform === 'online'
                ? online.folder
                : platform === 'web'
                ? path.join(outputDir, `${safeFolderName}-web`)
                : path.join(outputDir, `${safeFolderName}-${nwPlatform}-x64`);

            // Clean previous output. Never the Online Server's folder: it can be a live
            // web root, with other files beside the game and players' data.
            if (platform !== 'online' && fs.existsSync(platformOutDir)) {
                fs.rmSync(platformOutDir, { recursive: true, force: true });
            }

            if (platform === 'web' && webRemoteUrl) {
                // ── Web, played from a server: one page, none of the game's files ─────────
                progress(Math.round(pCopy), phrase('Writing the page...'));
                const made = webRemote.writeRemoteBuild(platformOutDir, { url: webRemoteUrl, title: gameTitle, zip: path.join(outputDir, `${safeFolderName}-web.zip`) });
                logGood(phrase('One page written ({bytes} bytes): it shows the game from {address}', { bytes: made.bytes, address: made.address }));
                logGood(phrase('Created: {file} (ready to upload to a store page)', { file: path.basename(made.zip) }));
                logInfo(phrase('The game itself is not in it: players get it from that address, so a deploy there is what they see.'));
                if (/^http:\/\//i.test(made.address)) logWarn(phrase('This address is not https. A store page served over https will refuse to show it.'));
                progress(Math.round(pRename), phrase('Finalizing...'));
            } else if (browserGame) {
                // ── Web deployment — no NW.js runtime needed ─────────
                logInfo(phrase('Web deployment — no NW.js runtime needed'));
                logInfo(phrase('Copying game files...'));
                progress(Math.round(pCopy), phrase('Copying game files...'));
                if (platform === 'online') fs.mkdirSync(platformOutDir, { recursive: true });
                // Packing swaps a folder's files for archives, so an Online Server packs its own
                // copy of the game and never the web folder, which can hold other things.
                const packOnline = platform === 'online' && online.pack;
                const browserDir = packOnline ? path.join(stagingDir, '..', `${path.basename(stagingDir)}-online`) : platformOutDir;
                // An Online Server's folder gets only what changed since the deploy before (online-sync.cjs).
                if (platform === 'online' && !packOnline) logGood(onlineSync.describePhrase(onlineSync.syncFolder(stagingDir, browserDir, { full: !!online.full, trustExisting: !!online.trustExisting })));
                else copyDirRecursive(stagingDir, browserDir);
                logGood(phrase('Game files copied.'));
                // The server's folder is never cleared: packs left by an earlier deploy would still be what a
                // returning player's pack worker serves, in place of the files just copied.
                if (platform === 'online' && !packOnline && webPack.retirePacks(platformOutDir)) {
                    logInfo(phrase('An earlier deploy packed this folder: its archives were removed, and returning players\' browsers drop the pack reader on their next visit.'));
                }
                for (const name of applyBrowserFallbacks(browserDir)) logInfo(phrase('Browser fallback applied to {plugin} (it reads files with Node at load).', { plugin: name }));
                // A browser cannot list its files; the runtime corrects filename casing from this index.
                const indexed = webFileIndex.writeWebFileIndex(browserDir);
                logInfo(phrase('File index written: {count} files (filename casing is corrected from it in the browser).', { count: indexed }));
                if ((packWebFiles && platform === 'web') || packOnline) {
                    logInfo(phrase('Packing files into archives...'));
                    const packed = webPack.packGame(browserDir);
                    if (packed) {
                        logGood(webPack.describePhrase(packed));
                        logInfo(phrase('The build is now {count} files. It needs a browser that allows service workers (any current one, outside private windows).', { count: webFileIndex.listFiles(browserDir).length }));
                    }
                }
                if (platform !== 'online') for (const warning of webFileIndex.storefrontWarningPhrases(platformOutDir)) logWarn(warning);
                if (packOnline) {
                    logGood(onlineSync.describePhrase(onlineSync.syncFolder(browserDir, platformOutDir, { full: !!online.full, trustExisting: !!online.trustExisting })));
                    fs.rmSync(browserDir, { recursive: true, force: true });
                }
                if (platform === 'online') {
                    const written = onlineDeploy.writeOnlineServer(platformOutDir, {
                        appRoot, project: safeFolderName, title: gameTitle, runtime: runtimeRevision(stagingDir), maxPlayers: online.maxPlayers,
                        rules: onlineDeploy.readData(stagingDir, 'ReactorCharacters.json').rules,
                        settings: onlineDeploy.readData(stagingDir, 'ReactorOnline.json'),
                        dataFolder: path.join(stagingDir, 'data'),
                        // The admin page in the colours the author works in (online-theme.cjs).
                        theme: online.theme || '',
                    });
                    logGood(phrase(written.newSecret ? 'Online server written, with a new secret.' : 'Online server updated; players stay signed in.'));
                    if (written.grids) logGood(phrase('Walls of {count} maps given to the server.', { count: written.grids }));
                    if (online.address) logGood(phrase('Players can open {address}', { address: online.address }));
                    if (written.adminKey) {
                        logBlue(phrase('Server admin page: {page}  Password: {password}  (saved only on the server, in reactor-online/config.php)',
                            { page: `${online.address || ''}/reactor-online/admin.php`, password: written.adminKey }));
                    }
                    if (/^http:\/\//i.test(online.address || '')) logWarn(phrase('This address is not https, so passwords would travel unprotected. Use https before opening accounts.'));
                }
                progress(Math.round(pRename), phrase('Finalizing...'));
            } else {
                // ── Get NW.js runtime ───────────────────────────────
                const bundledDir = bundledDirs[nwPlatform];
                const packagedDir = nwRuntime.packagedFlatRuntime(editorExecPath, nwPlatform);
                const localRuntimeVersion = bundledRuntimeVersion(nwPlatform, bundledDir, bundledDir ? null : packagedDir);
                const localRuntimeRoot = bundledDir || packagedDir;
                const localRuntimeArch = localRuntimeRoot
                    ? nwRuntime.detectRuntimeArchitecture(localRuntimeRoot, nwPlatform)
                    : null;
                const hasBundledRuntime = Boolean(localRuntimeRoot &&
                    (localRuntimeArch === 'x64' || localRuntimeArch === 'universal'));
                if (localRuntimeRoot && !hasBundledRuntime) {
                    logWarn(phrase('Ignoring local {platform} runtime: expected x64 executable, detected {arch}.', { platform: label, arch: localRuntimeArch || phrase('unknown') }));
                }
                const requiresSelectedVersion = nwVersionPolicy === 'exact' || nwVersionPolicy === 'editor';
                if (requiresSelectedVersion) await ensureNwVersion();
                const localVersionMatches = !requiresSelectedVersion ||
                    (localRuntimeVersion && localRuntimeVersion === nwVersion);
                // A packaged or local runtime may already contain a codec overlay. For an
                // unchecked build, use a clean official runtime rather than guessing whether
                // its native codec is stock.
                // The editor may run on the SDK build (DevTools, chromedriver, nwjc); a game ships the normal one.
                const localIsSdk = hasBundledRuntime && nwRuntime.isSdkRuntime(localRuntimeRoot);
                const canUseBundled = hasBundledRuntime && !localIsSdk && localVersionMatches &&
                    includeProprietaryCodecs && localRuntimeVersion;
                if (runtimeSource === 'bundled' && canUseBundled) {
                    // Copy the local NW.js runtime before applying optional codec overlays.
                    const sourceDir = bundledDir || packagedDir;
                    logInfo(phrase('Copying bundled NW.js runtime ({path})...', { path: sourceDir }));
                    progress(Math.round(pRuntime + platformShare * 0.1), phrase('Copying NW.js runtime...'));
                    if (bundledDir) copyDirRecursive(bundledDir, platformOutDir);
                    else nwRuntime.copyPackagedFlatRuntime(packagedDir, platformOutDir);
                    if (localRuntimeVersion) {
                        nwRuntime.writeRuntimeMarker(platformOutDir, {
                            version: localRuntimeVersion, edition: 'normal', platform: nwPlatform, arch: 'x64',
                        });
                    }
                    logGood(phrase('NW.js runtime copied.'));
                    progress(Math.round(pCopy), phrase('NW.js runtime copied'));
                    if (includeProprietaryCodecs) {
                        await installProprietaryCodec(nwPlatform, platformOutDir, localRuntimeVersion,
                            Math.round(pCopy), 0);
                    }
                } else {
                    if (runtimeSource === 'bundled') {
                        if (localIsSdk) logInfo(phrase('Bundled NW.js for {platform} is the SDK build; a game ships the normal build, from the cache or dl.nwjs.io.', { platform: label }));
                        else logWarn(hasBundledRuntime
                            ? phrase('Bundled NW.js cannot satisfy the selected version/codec policy for {platform}; using the exact official runtime/cache.', { platform: label })
                            : phrase('Bundled NW.js not found for {platform} — falling back to download', { platform: label }));
                    }
                    // Download NW.js for the target platform
                    await ensureNwVersion();
                    const archiveName = nwRuntime.archiveName(nwVersion, nwPlatform, 'normal');
                    const trustedHash = releaseBuild
                        ? nwRuntime.trustedArchiveHash(getReleaseHashManifest(), 'nwjs', archiveName)
                        : null;
                    let archivePath = trustedHash
                        ? nwRuntime.findVerifiedCachedFile(cacheCandidates, archiveName, trustedHash, logWarn)
                        : nwRuntime.findCachedFile(cacheCandidates, archiveName);
                    if (!releaseBuild) {
                        logWarn(phrase('Developer build: {file} is not authenticated by a trusted hash manifest.', { file: archiveName }));
                    }

                    if (!archivePath) {
                        const downloadCacheDir = nwRuntime.writableCacheDirectory(cacheCandidates);
                        archivePath = path.join(downloadCacheDir, archiveName);
                        const url = `https://dl.nwjs.io/v${nwVersion}/${archiveName}`;
                        logInfo(phrase('Downloading NW.js for {platform}...', { platform: label }));
                        logDim(`  ${url}`);
                        // Download gets pRuntime → pCopy range for progress
                        await downloadFile(url, archivePath, Math.round(pRuntime), Math.round(platformShare * 0.5));
                        if (trustedHash) {
                            try {
                                nwRuntime.verifyArchiveHash(archivePath, trustedHash, `NW.js runtime ${archiveName}`);
                            } catch (error) {
                                fs.rmSync(archivePath, { force: true });
                                throw error;
                            }
                        }
                        logGood(phrase('Download complete.'));
                    } else {
                        logInfo(phrase('Using cached NW.js: {path}', { path: archivePath }));
                    }

                    // Extract
                    logInfo(phrase('Extracting NW.js...'));
                    progress(Math.round(pRuntime + platformShare * 0.5), phrase('Extracting NW.js...'));
                    const extractDir = path.join(buildWorkRoot(), `rpgreactor-nw-extract-${process.pid}-${threadId}-${Date.now()}`);
                    fs.mkdirSync(extractDir, { recursive: true });

                    try {
                        nwRuntime.extractArchive(archivePath, extractDir);

                        // The archive extracts to a subdirectory like nwjs-v0.92.0-linux-x64/
                        const extracted = fs.readdirSync(extractDir);
                        const innerDir = extracted.length === 1
                            ? path.join(extractDir, extracted[0])
                            : extractDir;

                        nwRuntime.assertRuntimeArchitecture(innerDir, nwPlatform, 'x64');
                        copyDirRecursive(innerDir, platformOutDir);
                        nwRuntime.writeRuntimeMarker(platformOutDir, {
                            version: nwVersion, edition: 'normal', platform: nwPlatform, arch: 'x64',
                        });
                        logGood(phrase('Extraction complete.'));
                        progress(Math.round(pCopy), phrase('Extraction complete'));
                    } finally {
                        fs.rmSync(extractDir, { recursive: true, force: true });
                    }
                    if (includeProprietaryCodecs) {
                        await installProprietaryCodec(nwPlatform, platformOutDir, nwVersion,
                            Math.round(pCopy), 0);
                    }
                }

                if (runtimeLocales) {
                    const localeResult = nwRuntime.pruneDesktopLocales(
                        platformOutDir, nwPlatform, runtimeLocales, logWarn);
                    if (localeResult.filtered) {
                        logGood(phrase('Runtime locales filtered ({count} files/directories removed).', { count: localeResult.removed }));
                    }
                }

                // ── Copy game files to package.nw ───────────────────
                let appDest;
                if (nwPlatform === 'osx') {
                    // macOS: app.nw inside the .app bundle
                    const appBundle = fs.readdirSync(platformOutDir).find(f => f.endsWith('.app'));
                    appDest = path.join(platformOutDir, appBundle || 'nwjs.app', 'Contents', 'Resources', 'app.nw');
                } else {
                    appDest = path.join(platformOutDir, 'package.nw');
                }

                logInfo(phrase('Copying game files...'));
                progress(Math.round(pCopy), phrase('Copying game files...'));
                copyDirRecursive(stagingDir, appDest);
                logGood(phrase('Game files copied.'));
                // ── Steam (Database > Steam) ────────────────────────
                const steamAdded = steamworksForGame(stagingDir, appDest, nwPlatform);
                if (steamAdded) logGood(phrase('Steam: steamworks.js for {platform} added (App ID {appId}).', { platform: label, appId: steamAdded.appId }));
                progress(Math.round(pRename), phrase('Finalizing...'));

                // ── Rename executable ───────────────────────────────
                logInfo(phrase('Renaming executable...'));
                if (nwPlatform === 'linux') {
                    const oldExe = path.join(platformOutDir, 'nw');
                    const newExe = path.join(platformOutDir, 'Game');
                    if (fs.existsSync(oldExe)) {
                        fs.renameSync(oldExe, newExe);
                        fs.chmodSync(newExe, '755');
                        logInfo(phrase('  Executable: {file}', { file: 'Game' }));
                    }

                    // Create simple launcher script
                    const launcherPath = path.join(platformOutDir, 'Game.sh');
                    fs.writeFileSync(launcherPath, [
                        '#!/bin/bash',
                        'cd "$(dirname "${BASH_SOURCE[0]}")"',
                        './Game',
                        '',
                    ].join('\n'));
                    fs.chmodSync(launcherPath, '755');
                    logInfo(phrase('  Launcher: {file}', { file: 'Game.sh' }));
                } else if (nwPlatform === 'win') {
                    const oldExe = path.join(platformOutDir, 'nw.exe');
                    const newExe = path.join(platformOutDir, 'Game.exe');
                    if (fs.existsSync(oldExe)) {
                        fs.renameSync(oldExe, newExe);
                        logInfo(phrase('  Executable: {file}', { file: 'Game.exe' }));
                    }
                } else if (nwPlatform === 'osx') {
                    const oldApp = path.join(platformOutDir, 'nwjs.app');
                    const newApp = path.join(platformOutDir, 'Game.app');
                    if (fs.existsSync(oldApp)) {
                        fs.renameSync(oldApp, newApp);
                        logInfo(phrase('  App bundle: {file}', { file: 'Game.app' }));
                    }
                    const bundleId = gameIdentity.macBundleId(pkg.name, gameTitle);
                    if (gameIdentity.applyMacGameIdentity(newApp, { name: gameTitle, bundleId, version: pkg.version })) {
                        logInfo(phrase('  Bundle: {title} ({bundleId})', { title: gameTitle, bundleId }));
                    }
                }

                // ── Replace icon ────────────────────────────────
                const iconPngPath = path.join(stagingDir, 'icon', 'icon.png');
                if (fs.existsSync(iconPngPath)) {
                    const iconPng = fs.readFileSync(iconPngPath);

                    if (nwPlatform === 'osx') {
                        const appBundle = path.join(platformOutDir, 'Game.app');
                        if (fs.existsSync(appBundle)) {
                            iconHelpers.replaceAppIcon(appBundle, iconPng, logInfo);
                        }
                    } else if (nwPlatform === 'win') {
                        const exePath = path.join(platformOutDir, 'Game.exe');
                        if (fs.existsSync(exePath)) {
                            const icoPath = path.join(stagingDir, 'icon', 'icon.ico');
                            let icoBuf;
                            if (fs.existsSync(icoPath)) {
                                icoBuf = fs.readFileSync(icoPath);
                                logInfo(phrase('  [icon] Using existing icon.ico'));
                            } else {
                                icoBuf = iconHelpers.createIcoFromPng(iconPng);
                                logInfo(phrase('  [icon] Generated icon.ico from icon.png'));
                            }
                            iconHelpers.embedExeIcon(exePath, icoBuf, logInfo);
                        }
                    }
                } else {
                    logDim(phrase('  No icon/icon.png found — using default NW.js icon'));
                }

                if (nwPlatform === 'linux' && createLinuxAppImage) {
                    const fallbackIcon = path.join(appRoot, 'images', 'icon.png');
                    const appImageIcon = fs.existsSync(iconPngPath) ? iconPngPath : fallbackIcon;
                    const outputPath = path.join(outputDir, `${safeFolderName}-linux-x64.AppImage`);
                    logInfo(phrase('Creating Linux AppImage...'));
                    progress(Math.round(pRename), phrase('Creating Linux AppImage...'));
                    const result = await appImage.createAppImage({
                        sourceDir: platformOutDir,
                        outputPath,
                        executable: 'Game',
                        displayName: gameTitle,
                        appId: `rpg-reactor-${gameIdentity.gameSlug(pkg.name, gameTitle)}`,
                        iconPath: appImageIcon,
                        version: pkg.version || '1.0.0',
                        comment: pkg.description || `${gameTitle} game`,
                        categories: 'Game;',
                        startupWMClass: slugifyPackageName(pkg.name || gameTitle),
                        cacheDirectories: appImage.cacheDirectories(appRoot),
                        download: (url, destination, detail) => downloadFile(
                            url,
                            destination,
                            Math.round(pRename),
                            Math.max(1, Math.round(platformShare * 0.1)),
                            true,
                            detail),
                        onWarning: logWarn,
                        toolPath: appImageToolPath,
                        runtimePath: appImageRuntimePath,
                    });
                    logGood(phrase('Created: {file}', { file: path.basename(result.outputPath) }));
                    logDim(`  SHA-256: ${result.sha256}`);
                }
            }

            const pEnd = pBase + platformShare;
            progress(Math.round(pEnd), phrase('{platform} build complete', { platform: label }));
            logGood(phrase('Build for {platform} complete!', { platform: label }));
            logInfo(`  ${platformOutDir}`);
            logInfo('');
        }

        progress(100, phrase('Build complete!'));
        logBlue('========================================');
        logGood(phrase('All builds completed successfully!'));
        logBlue('========================================');

    } finally {
        // Clean up staging
        logDim(phrase('Cleaning up staging...'));
        try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
        removeBuildWorkRoot();
        logDim(phrase('Done.'));
    }

})().then(() => {
    parentPort.postMessage({ type: 'done', success: true });
}).catch((err) => {
    logError('');
    logError('========================================');
    logError(phrase('Build failed!'));
    logError('========================================');
    logError(String(err.message || err));
    if (err.stack) logError(err.stack);
    parentPort.postMessage({ type: 'done', success: false });
});
